#!/usr/bin/env node
'use strict';
// plan-approver.test.js — quién aprueba el plan (approverOf de lib/plan-review.js, @story-9.10, tanda b): sin modo, lo de
// hoy; con modo, la tabla de la historia (sin «Revisar el plan», una regla, la casilla «lo aprueba una persona», la
// máquina, la revisión). Producción, base de datos y permisos van a una persona aunque la regla diga otra cosa. Las
// miradas de «Revisar el plan» salen de las casillas del modo.
//
// stable-data: sin red; cada prueba arma su repo, su historia y su casa en temporales. El repo del arnés sólo se lee.
// Correr: node --test skills/tycon-pipeline/scripts/tests/plan-approver.test.js < /dev/null

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

// la casa de prueba, antes de cargar el arnés: el estado (gates.log) se escribe ahí y nunca en la casa real
const LAB = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'lab-home.js')).casaDePrueba('plan-approver');
for (const k of Object.keys(process.env)) if (!(k in LAB.env)) delete process.env[k];
Object.assign(process.env, LAB.env);
for (const v of ['TYCON_PRODUCTION_AUTOINSTALL', 'TYCON_GUARD_AUTO_UPDATE', 'TYCON_WORKTREE_SWEEP', 'TYCON_STUCK_PR_NOTICE', 'TYCON_OFFICE_LINK']) process.env[v] = '0';

const test = require('node:test');
const assert = require('node:assert/strict');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const PR = require(path.join(SCRIPTS, 'lib', 'plan-review.js'));
const RC = require(path.join(SCRIPTS, 'lib', 'rule-check.js'));
const RM = require(path.join(SCRIPTS, 'lib', 'run-mode.js'));
const RF = require(path.join(SCRIPTS, 'lib', 'run-facts.js'));
const RP = require(path.join(SCRIPTS, 'lib', 'review-policy.js'));
const S = require(path.join(SCRIPTS, 'lib', 'steps.js'));
const WM = require(path.join(RAIZ, 'scripts', 'lib', 'work-modes.js'));
const { sinGitDelPadre } = require(path.join(RAIZ, 'scripts', 'lib', 'clean-git-env.js'));

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); LAB.limpiar(); });
const tmp = (pre) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), pre))); temps.push(d); return d; };
const ENV_GIT = sinGitDelPadre();
const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { cwd, encoding: 'utf8', windowsHide: true, env: ENV_GIT });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const anotado = () => { const out = []; return Object.assign((o) => out.push(o), { out }); };
const PLAN = '# Plan\n\n1. Cambiar el título del README.\n';
const CONFIG = { plan_review: { routine_approval: 'review' } };

/** Un repo con su historia (`declara`: las rutas de files_to_modify) y su commit. */
function repo({ declara = [] } = {}) {
  const dir = tmp('pa-repo-');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Dev Uno');
  git(dir, 'config', 'user.email', 'dev@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.mkdirSync(path.join(dir, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'specs', 'story-1.1-prueba.md'), ['---', 'story: "1.1"', 'title: "prueba"', 'status: ready-for-dev',
    ...(declara.length ? ['files_to_modify:', ...declara.map((f) => `  - ${f}`)] : []), '---', '# Story 1.1', ''].join('\n'));
  fs.writeFileSync(path.join(dir, 'README.md'), '# prueba\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  return { dir, story: path.join(dir, 'specs', 'story-1.1-prueba.md') };
}

/** El marcador de una corrida con una copia del modo de fábrica `id`, con `cambiar(copia)` antes de leerla. */
function marcador(id, { repoPath = null, storyPath = null, cambiar = null } = {}) {
  const copia = JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === id)));
  if (cambiar) cambiar(copia);
  const wm = RM.workModeOf({ copia, modo: id, nombre: copia.name, huella_modo: crypto.createHash('sha256').update(id).digest('hex'), tanda: null });
  return { storyId: '1.1', stepScheme: S.SCHEME, stepsCompleted: ['start'], repoPath, storyPath, workMode: wm };
}
const conCasilla = (m, casilla, valor) => ({ ...m, workMode: { ...m.workMode, checks: { ...m.workMode.checks, [casilla]: valor } } });
const hit = (regla, adds, archivo = 'x') => ({ regla, nombre: regla, tema: null, archivo, por: 'prueba', adds });
const sinReglas = () => ({ hits: [], adds: [], noAplica: [], unmeasured: [], sombra: [] });
const base = (m, extra = {}) => ({ marker: m, storyFile: path.join(LAB.dir, 'historia-de-juguete.md'), planText: PLAN, config: CONFIG, ...extra });

// ── las tres que nadie apaga ───────────────────────────────────────────────────────────────────────────────────────

test('T6b ApproverOf_ProduccionBorrarDatosPermisos_SiempreUnaPersona @story-9.10 @ac-13', () => {
  const m = marcador('new-feature');
  assert.deepEqual([...PR.SIEMPRE_UNA_PERSONA].sort(), ['base-de-datos', 'permisos', 'produccion']);
  for (const regla of PR.SIEMPRE_UNA_PERSONA) {
    // la organización editó la regla para que sólo pida revisores: igual va a una persona, diga lo que diga el modo
    const r = PR.approverOf(base(conCasilla(m, 'by_person', false), { evaluar: () => ({ ...sinReglas(), hits: [hit(regla, ['reviewers'], 'db/0042.sql')] }) }));
    assert.equal(r.quien, 'persona', regla);
    assert.equal(r.fuente, `regla:${regla}`);
    assert.match(r.motivo, /lo exige la regla .+ \(db\/0042\.sql\)/);
  }
  // otra regla editada sin el plan de una persona no manda a una persona por la regla
  const otra = PR.approverOf(base(m, { evaluar: () => ({ ...sinReglas(), hits: [hit('dependencias', ['reviewers'])] }) }));
  assert.notEqual(otra.fuente, 'regla:dependencias');
});

test('T6c ApproverOf_ReglaDeLasTresGanaAOtra @story-9.10 @ac-13', () => {
  const r = PR.approverOf(base(marcador('new-feature'), { evaluar: () => ({ ...sinReglas(), hits: [hit('pagos', ['human-plan']), hit('produccion', ['reviewers'])] }) }));
  assert.equal(r.fuente, 'regla:produccion');
  assert.deepEqual(r.reglas, ['pagos', 'produccion']);
  // la misma regla por varios archivos: el primero y cuántos más, para que el renglón del pedido no crezca
  const varios = PR.approverOf(base(marcador('new-feature'), { evaluar: () => ({ ...sinReglas(),
    hits: [hit('produccion', ['reviewers'], 'deploy/a.yml'), hit('produccion', ['reviewers'], 'deploy/b.yml'), hit('produccion', ['reviewers'], 'deploy/c.yml')] }) }));
  assert.equal(varios.motivo, 'lo exige la regla produccion (deploy/a.yml y 2 más)');
});

// ── la tabla, con modo ─────────────────────────────────────────────────────────────────────────────────────────────

test('T6 ApproverOf_ConModo_LaTabla @story-9.10 @ac-6', () => {
  // 1: sin «Revisar el plan» (Mejora)
  const mejora = PR.approverOf(base(marcador('improvement'), { evaluar: () => { throw new Error('no se mide'); } }));
  assert.deepEqual([mejora.quien, mejora.fuente], ['persona', 'sin-revisar-el-plan']);
  // 2: una regla que pide el plan de una persona; una sin medir
  const nf = marcador('new-feature');
  const regla = PR.approverOf(base(nf, { evaluar: () => ({ ...sinReglas(), hits: [hit('pagos', ['reviewers', 'human-plan'], 'src/pagos/Cobro.cs')] }) }));
  assert.deepEqual([regla.quien, regla.fuente], ['persona', 'regla:pagos']);
  assert.match(regla.motivo, /pagos \(src\/pagos\/Cobro\.cs\)/);
  const sinMedir = PR.approverOf(base(nf, { evaluar: () => ({ ...sinReglas(), hits: [{ regla: null, nombre: 'no medido', archivo: null, por: 'no pude saber: git falló', adds: ['human-plan'] }] }) }));
  assert.deepEqual([sinMedir.quien, sinMedir.fuente], ['persona', 'no-medido']);
  const rota = PR.approverOf(base(nf, { evaluar: () => { throw new Error('se rompió'); } }));
  assert.deepEqual([rota.quien, rota.fuente], ['persona', 'no-medido']);
  // 3: la casilla prendida
  const prendida = PR.approverOf(base(conCasilla(nf, 'by_person', true), { evaluar: sinReglas }));
  assert.deepEqual([prendida.quien, prendida.fuente], ['persona', 'modo']);
  // 4: la máquina aprieta
  process.env.TYCON_PLAN_ROUTINE_APPROVAL = 'person';
  try {
    const maquina = PR.approverOf(base(conCasilla(nf, 'by_person', false), { evaluar: sinReglas }));
    assert.deepEqual([maquina.quien, maquina.fuente], ['persona', 'maquina']);
  } finally { delete process.env.TYCON_PLAN_ROUTINE_APPROVAL; }
  // 5: la revisión
  const revision = PR.approverOf(base(conCasilla(nf, 'by_person', false), { evaluar: sinReglas }));
  assert.deepEqual([revision.quien, revision.fuente], ['revision', 'modo']);
});

test('T6d ApproverOf_ConModo_SinMedir_UnaPersona @story-9.10 @ac-6', () => {
  const nf = marcador('new-feature');
  const sinHistoria = PR.approverOf(base(nf, { storyFile: null, evaluar: sinReglas }));
  assert.deepEqual([sinHistoria.quien, sinHistoria.fuente], ['persona', 'no-medido']);
  const sinPlan = PR.approverOf(base(nf, { planText: null, evaluar: sinReglas }));
  assert.deepEqual([sinPlan.quien, sinPlan.fuente], ['persona', 'no-medido']);
  // la casilla que falta en un marcador de antes cuenta como prendida y se anota
  const viejo = { ...nf, workMode: { ...nf.workMode, checks: Object.fromEntries(Object.entries(nf.workMode.checks).filter(([k]) => k !== 'by_person')) } };
  const log = anotado();
  const r = PR.approverOf(base(viejo, { evaluar: sinReglas, log }));
  assert.deepEqual([r.quien, r.fuente], ['persona', 'modo']);
  assert.ok(log.out.some((l) => l.name === 'mode-checks-missing' && l.casilla === 'by_person'));
});

test('T6e ApproverOf_ConModo_ReglaDeVerdad @story-9.10 @ac-13', () => {
  const R = repo({ declara: ['src/payment/Cobro.cs'] });
  const m = conCasilla(marcador('new-feature', { repoPath: R.dir, storyPath: R.story }), 'by_person', false);
  const r = PR.approverOf({ marker: m, storyFile: R.story, planText: PLAN, config: CONFIG });
  assert.deepEqual([r.quien, r.fuente], ['persona', 'regla:pagos']);
  assert.match(r.motivo, /src\/payment\/Cobro\.cs/);
  const rutina = repo({ declara: ['README.md'] });
  const mr = conCasilla(marcador('new-feature', { repoPath: rutina.dir, storyPath: rutina.story }), 'by_person', false);
  assert.equal(PR.approverOf({ marker: mr, storyFile: rutina.story, planText: PLAN, config: CONFIG }).quien, 'revision');
});

// ── sin modo, lo de hoy ────────────────────────────────────────────────────────────────────────────────────────────

test('T7 ApproverOf_SinModo_ComoHoy @story-9.10 @ac-7', () => {
  const m = { storyId: '1.1', repoPath: path.join(LAB.dir, 'repo'), storyPath: path.join(LAB.dir, 'repo', 's.md') };
  const delicada = PR.approverOf({ marker: m, config: CONFIG, delicate: { value: true, reason: 'riesgo-alto-por: seguridad' } });
  assert.deepEqual([delicada.quien, delicada.fuente], ['persona', 'delicada']);
  const rutina = PR.approverOf({ marker: m, config: CONFIG, delicate: { value: false } });
  assert.deepEqual([rutina.quien, rutina.fuente], ['revision', 'organizacion']);
  const org = PR.approverOf({ marker: m, config: { plan_review: { routine_approval: 'person' } }, delicate: { value: false } });
  assert.deepEqual([org.quien, org.fuente], ['persona', 'organizacion']);
  assert.match(org.motivo, /plan_review\.routine_approval: person/);
  // la variable de la máquina, sin configuración inyectada (la casa de prueba no trae la de la organización: es `review`)
  process.env.TYCON_PLAN_ROUTINE_APPROVAL = 'person';
  try {
    const maquina = PR.approverOf({ marker: m, delicate: { value: false } });
    assert.deepEqual([maquina.quien, maquina.fuente], ['persona', 'maquina']);
  } finally { delete process.env.TYCON_PLAN_ROUTINE_APPROVAL; }
});

test('T7b PlanReview_PersonaDeApproverOf_ManDaLaMatriz @story-9.10 @ac-15', () => {
  const cfg = RP.normalize(CONFIG).values;
  // sin `persona`, la matriz de hoy; con `persona`, manda lo que dijo approverOf
  assert.equal(RP.planReview({ delicate: false, coordinator: true, ownerAway: false, config: cfg }).approves, 'coordinator');
  assert.equal(RP.planReview({ delicate: false, coordinator: true, ownerAway: false, config: cfg, persona: true }).approves, 'owner');
  assert.equal(RP.planReview({ delicate: true, coordinator: false, ownerAway: false, config: cfg, persona: false }).approves, 'session');
  for (const delicate of [true, false]) {
    for (const ra of ['review', 'person']) {
      const c = RP.normalize({ plan_review: { routine_approval: ra } }).values;
      assert.equal(RP.planReview({ delicate, coordinator: true, ownerAway: false, config: c }).approves,
        RP.planReview({ delicate, coordinator: true, ownerAway: false, config: c, persona: delicate || ra !== 'review' }).approves);
    }
  }
});

/** Una corrida de juguete: el marcador en `estado/active/<sid>.json` y su plan escrito. */
function corrida(sid, { declara = ['README.md'], modo = null } = {}) {
  const R = repo({ declara });
  const estado = tmp('pa-estado-');
  // con «Armar el plan» cerrado: la revisión se prepara sobre el plan cerrado
  const m = { ...(modo ? marcador(modo, { repoPath: R.dir, storyPath: R.story }) : { storyId: '1.1', stepScheme: S.SCHEME, repoPath: R.dir, storyPath: R.story }),
    stepsCompleted: ['start', 'validate-story', 'plan'], startedAt: new Date().toISOString() };
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.writeFileSync(path.join(estado, 'active', `${sid}.json`), JSON.stringify(m));
  const runDir = require(path.join(SCRIPTS, 'pipeline.js')).resolveRunDir(R.dir, '1.1', true, R.story);
  fs.writeFileSync(path.join(runDir, 'step-02-bmad-plan.md'), PLAN);
  return { R, estado, m };
}

test('T7c PlanReview_LasCuatroLePreguntanAApproverOf @story-9.10 @ac-15', () => {
  const { estado, m } = corrida('ses-a');
  const original = PR.approverOf;
  const vistas = [];
  PR.approverOf = (o) => { vistas.push(o.marker.storyId); return { quien: 'persona', fuente: 'prueba', motivo: 'lo dice la prueba' }; };
  try {
    // con approverOf cambiado a mano, las cuatro cambian su respuesta: una rutina pasa a ser de una persona
    const a = PR.antesDeAprobar({ estado, firmante: 'ses-a', destino: 'ses-a', marker: m, config: CONFIG });
    assert.equal(a.codigo, 2);
    assert.match(a.motivo, /lo dice la prueba/);
    const acc = PR.accionDelPlan({ estado, sesion: 'ses-a', marker: m, config: CONFIG, home: LAB.home });
    assert.equal(acc.approves, 'owner');
    const conModo = corrida('ses-b', { modo: 'new-feature' });
    const d = PR.planParaDelegar({ estado: conModo.estado, destino: 'ses-b' });
    assert.ok(d && /lo dice la prueba/.test(d.motivo), JSON.stringify(d));
    const p = PR.preparar({ lanza: 'ses-a', estado, config: CONFIG, home: LAB.home });
    assert.equal(p.codigo, 0, JSON.stringify(p));
    assert.equal(p.informativa, true, 'la revisión de una persona sólo informa');
    assert.equal(p.aprobador.fuente, 'prueba');
    assert.ok(vistas.length >= 4, `approverOf se llamó ${vistas.length} veces`);
  } finally { PR.approverOf = original; }
  // sin el cambio, la misma rutina no la frena approverOf
  const otra = PR.antesDeAprobar({ estado, firmante: 'ses-a', destino: 'ses-a', marker: m, config: CONFIG });
  assert.doesNotMatch(otra.motivo || '', /lo dice la prueba/);
});

test('T11 PlanParaDelegar_ConModo_ElMotivoDeApproverOf @story-9.10 @ac-11', () => {
  const { estado } = corrida('ses-c', { modo: 'improvement' });
  const d = PR.planParaDelegar({ estado, destino: 'ses-c' });
  assert.ok(d, 'Mejora: el plan lo aprueba una persona');
  assert.match(d.motivo, /no tiene Revisar el plan/);
  // sin modo, una rutina va a la coordinadora como hoy
  const sinModo = corrida('ses-d');
  assert.equal(PR.planParaDelegar({ estado: sinModo.estado, destino: 'ses-d' }), null);
});

// ── las reglas y el modo ───────────────────────────────────────────────────────────────────────────────────────────

// ── el tope de rechazos de «Revisar el plan» ───────────────────────────────────────────────────────────────────────

test('T32 TopeDeRechazos_ConModo_ElRepoPrimero @story-9.10', () => {
  const cfg = { review: { max_rounds: 3 } };
  const topes = (copia) => { copia.steps['plan-review'].max_rounds = 2; copia.steps.reviewers.max_rounds = 5; };
  // sin el ajuste del repo, el del modo para «Revisar el plan» (no el de los revisores)
  const R = repo();
  assert.equal(PR.topeDeRechazos(cfg, R.dir, marcador('new-feature', { repoPath: R.dir, cambiar: topes })), 2);
  // con review.max_rounds commiteado en el repo, manda el repo, como en las vueltas de revisores
  fs.mkdirSync(path.join(R.dir, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(R.dir, '.tycon', 'advisors.yaml'), 'review:\n  max_rounds: 4\n');
  git(R.dir, 'add', '.');
  git(R.dir, 'commit', '-q', '-m', 'tope del repo');
  assert.equal(PR.topeDeRechazos(cfg, R.dir, marcador('new-feature', { repoPath: R.dir, cambiar: topes })), 4);
  // sin modo, como hoy: el repo y después la organización
  assert.equal(PR.topeDeRechazos(cfg, R.dir, { storyId: '1.1' }), 4);
  assert.equal(PR.topeDeRechazos(cfg, repo().dir, { storyId: '1.1' }), 3);
});

// ── las miradas de «Revisar el plan» ───────────────────────────────────────────────────────────────────────────────

test('T25 PlanReview_ConModo_LasMiradasDelModo @story-9.10 @ac-25', () => {
  const miradas = RF.MODE_CHECKS.filter((c) => c.step === 'plan-review' && c.lens);
  assert.deepEqual(miradas.map((c) => c.lens), RP.PLAN_LENSES, 'una casilla por mirada, en el orden de PLAN_LENSES');
  const nf = marcador('new-feature');
  assert.deepEqual(PR.miradasDelModo(nf), ['suposicion-falsa', 'demasiado-complicado'], 'de fábrica, las dos de hoy');
  const sola = Object.fromEntries(miradas.map((c) => [c.id, c.id === 'prueba_que_falta']));
  assert.deepEqual(PR.miradasDelModo({ ...nf, workMode: { ...nf.workMode, checks: { ...nf.workMode.checks, ...sola } } }), ['prueba-que-falta']);
  assert.equal(PR.miradasDelModo({ storyId: '1.1' }), null, 'sin modo, las de la organización');
});

test('T26 ApproverOf_ModoDeLaOrganizacionSinLasCasillas_UnaPersonaYLasCincoMiradas @story-9.10 @ac-6', () => {
  // un modo inventado por la organización, escrito antes de estas casillas: entran como «cuida», prendidas
  const copia = JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === 'new-feature')));
  copia.id = 'propio';
  copia.name = 'Propio';
  for (const c of RF.MODE_CHECKS.filter((x) => x.lens || x.id === 'by_person')) delete copia.steps[c.step].checks[c.id];
  const r = WM.completeMode(copia, { key: 'propio' });
  for (const c of RF.MODE_CHECKS.filter((x) => x.lens || x.id === 'by_person')) assert.equal(r.mode.steps[c.step].checks[c.id], true, `${c.id} prendida`);
  const wm = RM.workModeOf({ copia: r.mode, modo: 'propio', nombre: 'Propio', huella_modo: crypto.createHash('sha256').update('propio').digest('hex'), tanda: null });
  const m = { storyId: '1.1', stepScheme: S.SCHEME, stepsCompleted: ['start'], repoPath: null, storyPath: null, workMode: wm };
  const a = PR.approverOf(base(m, { evaluar: () => sinReglas() }));
  assert.deepEqual([a.quien, a.fuente], ['persona', 'modo']);
  assert.deepEqual(PR.miradasDelModo(m, { log: () => {} }), RP.PLAN_LENSES);
});

test('T14b FuenteDeLoAprobado_QuienAproboDeVerdad @story-9.10 @ac-14', () => {
  const revision = { quien: 'revision', fuente: 'modo', motivo: 'el modo deja que lo apruebe la revisión' };
  const regla = { quien: 'persona', fuente: 'regla:pagos', motivo: 'lo exige la regla Pagos (src/payment/Cobro.cs)' };
  const modo = { quien: 'persona', fuente: 'modo', motivo: 'el modo pide una persona' };
  // aprobó quien se pedía: la fuente de approverOf, con el motivo sólo para una regla
  assert.deepEqual(PR.fuenteDeLoAprobado(revision, 'revision'), { fuente: 'modo', por: null });
  assert.deepEqual(PR.fuenteDeLoAprobado(regla, 'persona'), { fuente: 'regla:pagos', por: regla.motivo });
  assert.deepEqual(PR.fuenteDeLoAprobado(modo, 'persona'), { fuente: 'modo', por: null });
  // una persona aprobó aunque el modo dejaba la revisión: no «el modo pide una persona»
  assert.deepEqual(PR.fuenteDeLoAprobado(revision, 'persona'), { fuente: 'persona-sin-esperar', por: null });
  assert.deepEqual(PR.fuenteDeLoAprobado({ quien: 'revision', fuente: 'maquina' }, 'persona'), { fuente: 'persona-sin-esperar', por: null });
  // la revisión aprobó lo que pedía una persona: lo dice, con el motivo
  assert.deepEqual(PR.fuenteDeLoAprobado(regla, 'revision'), { fuente: 'revision-sin-persona', por: regla.motivo });
});

test('T6f ApproverOf_LoQueNoSeLee_UnaPersona @story-9.10 @ac-6', () => {
  // la casilla «lo aprueba una persona» que no se deja leer: una persona, nunca la revisión
  const original = RM.checkOn;
  RM.checkOn = () => { throw new Error('casilla rota'); };
  try {
    const r = PR.approverOf(base(marcador('new-feature'), { evaluar: () => sinReglas() }));
    assert.deepEqual([r.quien, r.fuente], ['persona', 'no-medido']);
    assert.match(r.motivo, /casilla rota/);
    // y preparar no lanza el pase con miradas que no pudo leer: lo dice
    const { estado } = corrida('ses-f', { modo: 'new-feature' });
    const p = PR.preparar({ lanza: 'ses-f', estado, config: CONFIG, home: LAB.home });
    assert.notEqual(p.codigo, 0, JSON.stringify(p));
    assert.match(JSON.stringify(p), /no pude leer las miradas/);
  } finally { RM.checkOn = original; }
  // el plan que no se puede medir: una persona
  const sinMedir = PR.aprobadorDe(null);
  assert.deepEqual([sinMedir.quien, sinMedir.fuente], ['persona', 'no-medido']);
});
