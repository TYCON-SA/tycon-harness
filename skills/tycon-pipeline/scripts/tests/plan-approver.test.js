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
const { fakeHomeEnv } = require('./lib/fake-home.js');
const { PLACE_NAME, LEGACY_PLACE_NAME } = require('../lib/harness-path.js');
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

// 🔴 Falla con: la regla de la organización pide que una persona apruebe el plan, y el plan lo aprueba la revisión.
test('T6g ApproverOf_ReglaPropia_PideUnaPersona @story-9.17', () => {
  const WR = require(path.join(RAIZ, 'scripts', 'lib', 'work-rules.js'));
  const R = repo({ declara: ['src/a.js'] });
  const at = (name) => ({ platform: 'github', org: 'acme', repo: name });
  const rule = { version: 1, id: 'codigo', name: 'Código', topic: 'folder', params: [{ repo: path.basename(R.dir), glob: 'src/**' }], modes: 'all', adds: ['human-plan'], skippable: false, state: 'applied', source: 'org' };
  const tree = fs.mkdtempSync(path.join(LAB.dir, 'perfil-'));
  fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify({ version: 1, public: at('harness'), profile: at('team-profile'), operations: at('team-operations'),
    work_rules: Object.fromEntries([...WR.FACTORY_RULES, rule].map((r) => [r.id, r])), work_rules_factory_baseline: [...WR.FACTORY_IDS] }));
  const m = conCasilla(marcador('new-feature', { repoPath: R.dir, storyPath: R.story }), 'by_person', false);
  const approver = (evaluar) => PR.approverOf(base(m, { storyFile: R.story, planText: '', evaluar }));
  assert.equal(approver((o) => RC.evaluate(o)).quien, 'revision', 'sin la regla, el modo lo deja a la revisión');
  const own = approver((o) => RC.evaluate({ ...o, tree }));
  assert.deepEqual([own.quien, own.fuente], ['persona', 'regla:codigo']);
  assert.match(own.motivo, /lo exige la regla Código \(src\/a\.js\)/);
  // salteada en este cambio por una persona, tampoco pide el plan; en otro, sí
  const home = path.join(LAB.dir, 'casa-salteo');
  const at17 = (en) => PR.approverOf(base({ ...m, workMode: { ...m.workMode, en } }, { storyFile: R.story, planText: '', evaluar: (o) => {
    const real = WR.ownHits;
    WR.ownHits = (h) => real({ ...h, home });
    try { return RC.evaluate({ ...o, tree }); } finally { WR.ownHits = real; }
  } })).quien;
  WR.saveSkip({ en: '2027-01-02T10:00:00.000Z', huella_modo: m.workMode.huella_modo }, { id: 'codigo', adds: ['human-plan'] }, { home });
  assert.deepEqual([at17('2027-01-02T10:00:00.000Z'), at17('2027-01-02T10:00:00.001Z')], ['revision', 'persona']);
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
  // 1: sin «Revisar el plan» (Mejora): sin regla, una persona por el modo; con una regla, o sin medir, una persona por la
  // regla, y la regla le suma la revisión informativa
  const mejora = PR.approverOf(base(marcador('improvement'), { evaluar: sinReglas }));
  assert.deepEqual([mejora.quien, mejora.fuente, mejora.sumaRevision], ['persona', 'sin-revisar-el-plan', undefined]);
  const mejoraConRegla = PR.approverOf(base(marcador('improvement'), { evaluar: () => ({ ...sinReglas(), hits: [hit('pagos', ['reviewers', 'human-plan'], 'src/pagos/Cobro.cs')] }) }));
  assert.deepEqual([mejoraConRegla.fuente, mejoraConRegla.sumaRevision], ['regla:pagos', { regla: 'pagos', nombre: 'pagos', archivo: 'src/pagos/Cobro.cs', por: 'prueba' }]);
  const mejoraSinMedir = PR.approverOf(base(marcador('improvement'), { evaluar: () => { throw new Error('no se mide'); } }));
  assert.deepEqual([mejoraSinMedir.fuente, mejoraSinMedir.sumaRevision.por], ['no-medido', 'no pude saber: no se mide']);
  // las nueve de fábrica la suman: hoy, sin modos, cada una hace delicada la historia y la delicada trae la revisión
  const WR = require(path.join(RAIZ, 'scripts', 'lib', 'work-rules.js'));
  assert.strictEqual(WR.FACTORY_RULES.length, 9);
  for (const r of WR.FACTORY_RULES) {
    const ap = PR.approverOf(base(marcador('improvement'), { evaluar: () => ({ ...sinReglas(), hits: [hit(r.id, [...r.adds], 'a.txt')] }) }));
    assert.deepEqual([ap.fuente, ap.sumaRevision && ap.sumaRevision.regla], [`regla:${r.id}`, r.id], r.id);
  }
  // con «Revisar el plan» en el modo, no hay nada que sumar
  const nfConRegla = PR.approverOf(base(marcador('new-feature'), { evaluar: () => ({ ...sinReglas(), hits: [hit('pagos', ['human-plan'])] }) }));
  assert.strictEqual(nfConRegla.sumaRevision, undefined);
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
  // la organización que pide siempre una persona (plan_review.routine_approval: person) manda sobre el modo que deja la
  // revisión: con modo no se pide menos que hoy
  const deLaOrg = PR.approverOf(base(conCasilla(nf, 'by_person', false), { evaluar: sinReglas, config: { plan_review: { routine_approval: 'person' } } }));
  assert.deepEqual([deLaOrg.quien, deLaOrg.fuente], ['persona', 'organizacion']);
  const sinModoDeLaOrg = PR.approverOf({ ...base({ storyId: '1.1' }, { config: { plan_review: { routine_approval: 'person' } } }), delicate: { value: false } });
  assert.deepEqual([sinModoDeLaOrg.quien, sinModoDeLaOrg.fuente], ['persona', 'organizacion'], 'hoy, sin modos');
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

test('T44 ApproverOf_ConModo_LasOpcionesDeLaOrganizacion_NoPidenMenosQueHoy @story-9.10 @ac-6', () => {
  // cada opción de plan_review de la organización, en una rutina sin reglas, con un modo que deja el plan a la revisión,
  // contra lo de hoy sin modos (persona sin decir): la misma decisión, y si hoy aprueba una persona, con modo también
  const modo = conCasilla(marcador('new-feature'), 'by_person', false);
  const casos = [
    ['de fábrica', {}],
    ['routine_approval: person', { routine_approval: 'person' }],
    ['su nombre viejo, coordinator_approves: false', { coordinator_approves: false }],
    ['routine: always', { routine: 'always' }],
    ['routine: never', { routine: 'never' }],
    ['routine_owner_away: wait', { routine_owner_away: 'wait' }],
    ['routine_owner_away: skip', { routine_owner_away: 'skip' }],
    ['delicate: ask', { delicate: 'ask' }],
  ];
  for (const [nombre, plan_review] of casos) {
    const cfg = RP.normalize({ plan_review }).values;
    const ap = PR.approverOf(base(modo, { evaluar: sinReglas, config: { plan_review } }));
    for (const coordinator of [true, false]) {
      for (const ownerAway of [false, true]) {
        const hoy = RP.planReview({ delicate: false, coordinator, ownerAway, config: cfg });
        const conModo = RP.planReview({ delicate: false, coordinator, ownerAway, config: cfg, persona: ap.quien === 'persona' });
        const donde = `${nombre}, coordinadora ${coordinator}, ausente ${ownerAway}`;
        assert.strictEqual(conModo.decision, hoy.decision, donde);
        if (hoy.approves === 'owner') assert.strictEqual(conModo.approves, 'owner', donde);
      }
    }
  }
  // y la de la organización dice por qué
  const org = PR.approverOf(base(modo, { evaluar: sinReglas, config: { plan_review: { coordinator_approves: false } } }));
  assert.deepEqual([org.quien, org.fuente], ['persona', 'organizacion']);
});

test('T45 ApproverOf_ConModo_LaOrganizacionSacaUnaRegla_HoyNoCambiaNada @story-9.10 @ac-6', () => {
  // las reglas que la organización saca o limita todavía no deciden: quién aprueba mide con las de fábrica. Con
  // base de datos sacada en el perfil, un archivo de migraciones sigue llevando el plan a una persona
  const WR = require(path.join(RAIZ, 'scripts', 'lib', 'work-rules.js'));
  const tree = tmp('pa-perfil-');
  const work_rules = Object.fromEntries(WR.FACTORY_RULES.map((r) => [r.id, { ...JSON.parse(JSON.stringify(r)), ...(r.id === 'base-de-datos' ? { state: 'removed' } : {}) }]));
  fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify({ version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-profile' },
    operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-operations' }, work_rules, work_rules_factory_baseline: WR.FACTORY_RULES.map((r) => r.id) }, null, 2));
  const leidas = WR.readRules({ tree });
  assert.deepEqual([leidas.removed.map((r) => r.id), leidas.problems], [['base-de-datos'], []], 'el perfil de prueba se lee y la saca');
  const repo = tmp('pa-repo-');
  spawnSync('git', ['init', '-q', '-b', 'main', repo], { env: ENV_GIT });
  const medir = () => PR.approverOf(base(marcador('new-feature'), {
    evaluar: (args) => RC.evaluate({ ...args, story: null, files: ['database/migrations/001_agregar_columna.sql'], repo }),
  }));
  const antes = process.env.TYCON_GUIDES_DIR;
  const sinPerfil = medir();
  try { process.env.TYCON_GUIDES_DIR = tree; var conPerfil = medir(); } finally { if (antes === undefined) delete process.env.TYCON_GUIDES_DIR; else process.env.TYCON_GUIDES_DIR = antes; }
  assert.deepEqual([sinPerfil.quien, sinPerfil.fuente], ['persona', 'regla:base-de-datos']);
  assert.deepEqual([conPerfil.quien, conPerfil.fuente], [sinPerfil.quien, sinPerfil.fuente]);
});

test('T46 ApproverOf_ConModo_LaConfiguracionDeLaOrganizacionRota_UnaPersona @story-9.10 @ac-6', () => {
  // si no se sabe qué pide la organización, el plan no queda a la revisión: una persona, «no medido»
  const modo = conCasilla(marcador('new-feature'), 'by_person', false);
  const malEscrita = PR.approverOf(base(modo, { evaluar: sinReglas, config: { plan_review: { routine_approval: 'cualquiera' } } }));
  assert.deepEqual([malEscrita.quien, malEscrita.fuente], ['persona', 'no-medido']);
  // el archivo que no se lee va por el mismo control (problemaDelAprobador, el de antesDeAprobar): el motivo lo nombra
  assert.match(malEscrita.motivo, /plan_review\.routine_approval/);
  // y si leerla tira, tampoco se sabe: una persona, con lo que dijo la falla
  // 🔴 mutación: sacar el `catch` de esa lectura → la falla corta la medida en vez de dejar el plan a una persona
  const tira = PR.approverOf(base(modo, { evaluar: sinReglas, config: { get plan_review() { throw new Error('la configuración no se deja leer'); } } }));
  assert.deepEqual([tira.quien, tira.fuente], ['persona', 'no-medido']);
  assert.match(tira.motivo, /no pude saber si la organización pide una persona \(la configuración no se deja leer\)/);
});

// ── la organización pide siempre una persona: lo dicen el arnés que corre y el instalado ───────────────────────────

const PERSONA = { routine_approval: 'person' };
const REVISION = { routine_approval: 'review' };
/** `team-repos.json` en `d` con la sección plan_review `org`; un texto va tal cual (roto) y null no escribe nada. */
function conOrganizacion(d, org) {
  if (org === null) return d;
  const repoDe = (r) => ({ platform: 'github', org: 'acme', repo: r });
  fs.writeFileSync(path.join(d, 'team-repos.json'), typeof org === 'string' ? org
    : JSON.stringify({ version: 1, public: repoDe('harness'), profile: repoDe('team-profile'), operations: repoDe('team-operations'), plan_review: org }));
  return d;
}
/** Un arnés de juguete, con el instalador: sin él no cuenta como un arnés y la prueba no miraría nada. */
function arnesDeJuguete(org) {
  const d = tmp('pa-arnes-');
  fs.mkdirSync(path.join(d, 'scripts'));
  fs.writeFileSync(path.join(d, 'scripts', 'install-tycon-hooks.sh'), '#!/bin/bash\n');
  return conOrganizacion(d, org);
}
/** El arnés que corre: este mismo código, por enlaces, con su configuración o sin ella (una copia de trabajo). */
function arnesQueCorre(org) {
  const d = tmp('pa-corre-');
  for (const c of ['scripts', 'skills']) fs.symlinkSync(path.join(RAIZ, c), path.join(d, c), 'junction');
  return conOrganizacion(d, org);
}
/**
 * Quién aprueba un plan de rutina en cada caso, sin modo y con uno que lo deja a la revisión, y uno delicado sin modo.
 * Los mide un solo proceso, que carga el código desde el arnés que corre de cada caso y le cambia la casa y las variables.
 */
function quienAprueba(casos) {
  const corren = new Map();
  const pedidos = casos.map(({ caso, corre, instalado, nombre = PLACE_NAME, variables = {} }) => {
    const clave = JSON.stringify(corre);
    if (!corren.has(clave)) corren.set(clave, arnesQueCorre(corre));
    const casa = tmp('pa-casa-');
    fs.mkdirSync(path.join(casa, '.claude'));
    if (instalado) fs.symlinkSync(instalado, path.join(casa, '.claude', nombre), 'junction');
    return { caso, lib: path.join(corren.get(clave), 'skills', 'tycon-pipeline', 'scripts', 'lib', 'plan-review.js'), env: { ...fakeHomeEnv(casa), ...variables } };
  });
  const guion = `const pedidos = JSON.parse(require('fs').readFileSync(0, 'utf8'));
    const nada = { hits: [], adds: [], noAplica: [], unmeasured: [], sombra: [] };
    const out = pedidos.casos.map(({ caso, lib, env }) => {
      for (const k of ['TYCON_GUIDES_DIR', 'TCG']) delete process.env[k];
      Object.assign(process.env, env);
      const PR = require(lib);
      const sin = PR.approverOf({ marker: { storyId: '1.1' }, delicate: { value: false } });
      const con = PR.approverOf({ marker: pedidos.conModo, storyFile: 'historia.md', planText: 'plan', evaluar: () => nada });
      const delicada = PR.approverOf({ marker: { storyId: '1.1' }, storyFile: pedidos.historia, planText: 'plan', delicate: { value: true, reason: 'x' } });
      return { caso, sin: sin.quien, con: con.quien, delicada: [delicada.quien, delicada.fuente], fuentes: [sin.fuente, con.fuente], problema: PR.problemaDelAprobador() };
    });
    process.stdout.write(JSON.stringify(out));`;
  const conModo = conCasilla(marcador('new-feature'), 'by_person', false);
  const r = spawnSync(process.execPath, ['--preserve-symlinks', '-e', guion], { encoding: 'utf8', env: LAB.env, input: JSON.stringify({ conModo, historia: __filename, casos: pedidos }), windowsHide: true, timeout: 120000 });
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  return JSON.parse(r.stdout);
}
/** Cada caso sin variable y con cada una de las dos que nombran un arnés que deja el plan a la revisión. */
function conYSinVariable(casos) {
  const otro = arnesDeJuguete(REVISION);
  return [{}, { TYCON_GUIDES_DIR: otro }, { TCG: otro }].flatMap((variables) => casos.map((c) => ({ ...c, variables, caso: `${c.caso} · ${Object.keys(variables)[0] || 'sin variable'}` })));
}

// 🔴 mutaciones: leer sólo el arnés que corre (se pierde lo que pide el instalado), leer sólo el instalado, o dejar que
// decida la carpeta que nombra una variable
test('T48 ApproverOf_LaOrganizacionPideUnaPersona_LoDiceElQueCorreOElInstalado', () => {
  const piden = quienAprueba(conYSinVariable([
    { caso: 'una copia de trabajo sin configuración, y el instalado pide', corre: null, instalado: arnesDeJuguete(PERSONA) },
    { caso: 'el que corre dice la revisión, y el instalado pide', corre: REVISION, instalado: arnesDeJuguete(PERSONA) },
    { caso: 'el que corre pide, y el instalado no', corre: PERSONA, instalado: arnesDeJuguete(REVISION) },
    { caso: 'el que corre pide, sin instalado', corre: PERSONA, instalado: null },
    { caso: 'el instalado pide con el nombre viejo de la llave', corre: null, instalado: arnesDeJuguete({ coordinator_approves: false }) },
    { caso: 'el instalado está en el nombre viejo del lugar', corre: null, instalado: arnesDeJuguete(PERSONA), nombre: LEGACY_PLACE_NAME },
  ]));
  assert.deepEqual(piden.filter((r) => r.sin !== 'persona' || r.con !== 'persona' || r.fuentes.some((f) => f !== 'organizacion')), []);
  // nadie pide una persona: la revisión, como siempre
  const revision = quienAprueba([...conYSinVariable([
    { caso: 'sin instalado', corre: null, instalado: null },
    { caso: 'el instalado sin configuración', corre: REVISION, instalado: arnesDeJuguete(null) },
    { caso: 'los dos dicen la revisión', corre: REVISION, instalado: arnesDeJuguete(REVISION) },
  // la carpeta de la variable tampoco cuenta para pedir: para apretar en una máquina está TYCON_PLAN_ROUTINE_APPROVAL
  ]), { caso: 'sólo pide el de la variable', corre: null, instalado: arnesDeJuguete(REVISION), variables: { TYCON_GUIDES_DIR: arnesDeJuguete(PERSONA) } }]);
  assert.deepEqual(revision.filter((r) => r.sin !== 'revision' || r.con !== 'revision' || r.problema), []);
});

// 🔴 mutación: con la clave de lo delicado, mirar sólo el arnés que corre
test('T48b ApproverOf_LoDelicadoASuRevision_ElInstaladoPideUnaPersona', () => {
  const deja = { ...REVISION, delicate_approval: 'review' };
  const r = quienAprueba(conYSinVariable([
    { caso: 'pide', corre: deja, instalado: arnesDeJuguete(PERSONA) },
    { caso: 'no pide', corre: deja, instalado: arnesDeJuguete(REVISION) },
  ]));
  assert.equal(r.length, 6);
  for (const x of r) assert.deepEqual(x.delicada, [x.caso.startsWith('pide') ? 'persona' : 'revision', 'organizacion'], x.caso);
});

// 🔴 mutación: tomar por «la revisión» una configuración que no se pudo leer
test('T49 ApproverOf_NoSeSabeQuePideLaOrganizacion_UnaPersona', () => {
  const r = quienAprueba(conYSinVariable([
    { caso: 'el instalado no se lee', corre: REVISION, instalado: arnesDeJuguete('{ roto') },
    { caso: 'el que corre no se lee', corre: '{ roto', instalado: arnesDeJuguete(REVISION) },
    { caso: 'el instalado trae un valor malo', corre: null, instalado: arnesDeJuguete({ routine_approval: 'quizas' }) },
    { caso: 'el instalado apunta a algo que no está', corre: null, instalado: path.join(tmp('pa-colgado-'), 'no-existe') },
    { caso: 'el nombre viejo del lugar apunta a algo que no está', corre: REVISION, instalado: path.join(tmp('pa-colgado-'), 'no-existe'), nombre: LEGACY_PLACE_NAME },
    { caso: 'el instalado tiene la configuración y no el instalador', corre: null, instalado: conOrganizacion(tmp('pa-sin-instalador-'), PERSONA) },
  ]));
  // con modo, una persona; sin modo el plan espera por el problema, que mira antesDeAprobar
  assert.deepEqual(r.filter((x) => x.con !== 'persona' || !x.problema), []);
});

test('T47 AccionDelPlan_DiceSiLaRevisionCorrio @story-9.10 @ac-13', () => {
  // sin una revisión de este plan: no corrió
  const { estado, m } = corrida('ses-c');
  const sin = PR.accionDelPlan({ estado, sesion: 'ses-c', marker: m, config: CONFIG, home: LAB.home });
  assert.strictEqual(sin.corrio, false, JSON.stringify(sin));
  // sin poder leer el registro: no se sabe
  const roto = corrida('ses-d');
  fs.mkdirSync(path.join(roto.estado, 'gates.log'), { recursive: true });
  const noSe = PR.accionDelPlan({ estado: roto.estado, sesion: 'ses-d', marker: roto.m, config: CONFIG, home: LAB.home });
  assert.strictEqual(noSe.corrio, null, JSON.stringify(noSe));
  // con una revisión de este mismo plan: corrió
  const con = corrida('ses-e');
  const deEsta = () => PR.accionDelPlan({ estado: con.estado, sesion: 'ses-e', marker: con.m, config: CONFIG, home: LAB.home });
  const pedida = PR.preparar({ lanza: 'ses-e', estado: con.estado, config: CONFIG, home: LAB.home });
  assert.strictEqual(pedida.codigo, 0, JSON.stringify(pedida));
  const anotada = PR.anotar({ lanza: 'ses-e', estado: con.estado, modelo: 'opus', proveedor: 'anthropic',
    resultado: { modo: 'plan', medido: true, confirmed: [], hallazgos_sin_veredicto: 0, a_verificar_aparte: 0, lentes_sin_medir: [], pedido: pedida.args.pedido } });
  assert.strictEqual(anotada.veredicto, 'aprobado', JSON.stringify(anotada));
  const si = deEsta();
  assert.deepStrictEqual([si.corrio, si.revisado], [true, 'aprobado'], JSON.stringify(si));
  // con el plan cambiado después, esa revisión es de otra versión: sobre éste no corrió
  // 🔴 mutación: dar por corrida cualquier revisión de la sesión → el plan cambiado sale con «corrió»
  fs.appendFileSync(PR.planDe(con.m).file,'2. Sumar un renglón que nadie revisó.\n');
  assert.strictEqual(deEsta().corrio, false);
});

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

/** Cada caso de quién aprueba: sin modo y con cada modo de fábrica, delicada o no, con regla, sin medir y con la organización que pide una persona. */
function casosDeQuienAprueba(planReview) {
  const sinModo = { storyId: '1.1', repoPath: path.join(LAB.dir, 'repo'), storyPath: path.join(LAB.dir, 'repo', 's.md') };
  const medidas = { nada: sinReglas, regla: () => ({ ...sinReglas(), hits: [hit('base-de-datos', ['human-plan'], 'db/1.sql')] }), rota: () => { throw new Error('no se mide'); } };
  const out = {};
  for (const routine of ['review', 'person']) {
    const config = { plan_review: { routine_approval: routine, ...planReview } };
    for (const value of [true, false]) {
      // la historia, un archivo que se lee: sin eso no hay qué aprobar
      out[`sin modo · ${value ? 'delicada' : 'rutina'} · ${routine}`] = PR.approverOf(base(sinModo, { config, storyFile: __filename, delicate: { value, reason: 'porton-instalador-migracion: db/1.sql' } }));
    }
    for (const id of WM.FACTORY_MODES.map((m) => m.id)) {
      for (const [k, evaluar] of Object.entries(medidas)) out[`${id} · ${k} · ${routine}`] = PR.approverOf(base(marcador(id), { config, evaluar }));
    }
  }
  return out;
}

test('T7d ApproverOf_LoDelicadoASuRevision_ApagadoNoCambiaNada', () => {
  const hoy = casosDeQuienAprueba({});
  assert.ok(Object.keys(hoy).length >= 28, `${Object.keys(hoy).length} casos`);
  assert.deepEqual([hoy['sin modo · delicada · review'].quien, hoy['sin modo · rutina · review'].quien], ['persona', 'revision']);
  assert.deepEqual(casosDeQuienAprueba({ delicate_approval: 'person' }), hoy, 'en person, lo mismo que sin la clave');
  // con un valor malo, nadie aprueba sin una persona donde hoy hace falta
  const mala = casosDeQuienAprueba({ delicate_approval: 'quizas' });
  for (const [k, r] of Object.entries(hoy)) if (r.quien === 'persona') assert.equal(mala[k].quien, 'persona', k);
});

test('T7e ApproverOf_LoDelicadoASuRevision_SoloSinModo', () => {
  const hoy = casosDeQuienAprueba({});
  const con = casosDeQuienAprueba({ delicate_approval: 'review' });
  const cambian = Object.keys(hoy).filter((k) => JSON.stringify(hoy[k]) !== JSON.stringify(con[k]));
  assert.deepEqual(cambian, ['sin modo · delicada · review'], 'con un modo elegido, o con la organización que pide una persona, no cambia nada');
  const r = con['sin modo · delicada · review'];
  assert.deepEqual([r.quien, r.fuente], ['revision', 'organizacion']);
  assert.match(r.motivo, /db\/1\.sql.*plan_review\.delicate_approval: review/, 'el motivo dice por qué es delicada y qué clave lo deja');
  const config = { plan_review: { delicate_approval: 'review' } };
  const marker = { storyId: '1.1', repoPath: LAB.dir, storyPath: path.join(LAB.dir, 's.md') };
  const con1 = (extra) => PR.approverOf(base(marker, { config, storyFile: __filename, delicate: { value: true, reason: 'x' }, ...extra }));
  // sin poder saber si es delicada, tampoco espera a una persona: la revisión lo aprueba y el motivo queda dicho
  const sinMedir = con1({ delicate: { value: true, rule: 'no-pude-saber', reason: 'no pude saber: falta un repo compañero' } });
  assert.deepEqual([sinMedir.quien, sinMedir.fuente], ['revision', 'organizacion']);
  assert.match(sinMedir.motivo, /falta un repo compañero/);
  // y sin la clave, una persona, como siempre
  const sinClave = con1({ config: {}, delicate: { value: true, rule: 'no-pude-saber', reason: 'no pude saber: falta un repo compañero' } });
  assert.deepEqual([sinClave.quien, sinClave.motivo], ['persona', 'no pude saber: falta un repo compañero']);
  // una historia o un plan que no se leen no son «delicado»: no hay qué aprobar
  for (const falta of [{ planText: null }, { storyFile: null }, { storyFile: path.join(LAB.dir, 'no-esta.md') }]) {
    const x = con1(falta);
    assert.deepEqual([x.quien, x.fuente, x.porque], ['persona', 'delicada', 'no pude leer la historia o el plan: no hay qué aprobar'], JSON.stringify(falta));
  }
  // la organización la prendió y otra clave mal escrita la anula: una persona, y el motivo dice cuál
  const motivoCon = (plan_review) => con1({ config: { plan_review } }).motivo;
  assert.match(motivoCon({ delicate_approval: 'review', owner_away_minutes: 'veinte' }), /^x — la configuración está mal escrita y plan_review\.delicate_approval no se usó: plan_review\.owner_away_minutes /);
  assert.match(motivoCon({ delicate_approval: 'Review' }), /^x — la configuración está mal escrita y plan_review\.delicate_approval no se usó: plan_review\.delicate_approval /);
  // quien no la escribió ve el motivo de siempre, también con otra clave mal escrita
  assert.equal(motivoCon({ owner_away_minutes: 'veinte' }), 'x');
  assert.equal(motivoCon({ delicate_approval: 'person' }), 'x');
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

// ── de punta a punta: la corrida abierta con el modo, la revisión, el cierre del paso y el renglón del pedido ─────────
// 🔴 Falla con: el cierre de «Aprobar el plan» que no le pregunta a approverOf (un modo que pide una persona se aprueba
// solo, o una migración se aprueba con la revisión), o el registro que no dice quién aprobó ni por qué.
test('T40 CierreDeAprobarElPlan_DePuntaAPunta @story-9.10 @ac-6 @ac-13 @ac-14', () => {
  const MR = require('./lib/mode-run.js');
  const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
  const PIPE = require(path.join(SCRIPTS, 'pipeline.js'));
  const VENTANA = path.join(RAIZ, 'scripts', 'tests', 'lib', 'window-passed.js');
  const MIGRACION = 'database/migrations/001_agregar_columna.sql';
  const APROBADO = { modo: 'plan', medido: true, confirmed: [], hallazgos_sin_veredicto: 0, a_verificar_aparte: 0, lentes_sin_medir: [] };
  const PLAN_E2E = '# Plan\n\n## Qué hace\n\nCambia el valor que exporta src/a.js y suma su prueba.\n\n## Archivos\n\n- src/a.js\n\n## Pasos\n\n'
    + '1. Cambiar el valor de src/a.js.\n2. Agregar la prueba del valor nuevo.\n';
  const salida = (r) => `[${r.status}] ${r.stdout}${r.stderr}`;
  // `conModo` en false, la corrida de hoy, sin modo
  // `callado`: la historia declara esa ruta y el plan, con su «## Archivos», no la nombra
  const caso = ({ persona = false, migracion = false, conModo = true, callado = null }) => {
    const copia = MR.modo('new-feature', 'modo-e2e', 'Modo de prueba');
    copia.steps['approve-plan'].checks = { ...copia.steps['approve-plan'].checks, by_person: persona };
    const E = conModo ? MR.entorno({ modos: { 'modo-e2e': copia }, nombre: 'Modo de prueba' }) : MR.entorno();
    // la llave de los modos prendida sólo en los guiones de este laboratorio, y sólo con modo
    MR.llave({ dir: E.casa, prendida: conModo });
    const sid = 's-e2e';
    const conLlave = `${E.env(sid).NODE_OPTIONS} --require ${path.join(E.casa, `llave-de-los-modos-${conModo ? 'prendida' : 'apagada'}.js`)}`;
    const correr = (script, args, extra = {}) => E.correr(script, args, sid, { env: { NODE_OPTIONS: conLlave, ...extra } });
    const declara = migracion ? MIGRACION : callado;
    if (declara) fs.writeFileSync(E.story, fs.readFileSync(E.story, 'utf8').replace('  - src/a.js', `  - src/a.js\n  - ${declara}`));
    const inicio = correr('pipeline.js', ['start', '--story', E.story, '--repo', E.dir, '--brief', '--no-autonomous']);
    assert.strictEqual(inicio.status, 0, salida(inicio));
    const m = E.leer(sid);
    if (conModo) assert.strictEqual(m.workMode.checks.by_person, persona, 'el modo de la corrida sale del registro');
    else assert.strictEqual(m.workMode, undefined, 'sin modo');
    E.escribir(sid, { ...m, stepsCompleted: [...m.stepsCompleted, 'validate-story', 'plan'], stepsPending: m.stepsPending.filter((s) => !['validate-story', 'plan'].includes(s)) });
    const planFile = path.join(PIPE.resolveRunDir(E.dir, '9.9', true, E.story), 'step-02-bmad-plan.md');
    fs.mkdirSync(path.dirname(planFile), { recursive: true });
    // el plan nombra la migración en su «## Archivos», como el de una historia que la declara
    fs.writeFileSync(planFile, migracion ? `${PLAN_E2E.replace('- src/a.js', `- src/a.js\n- ${MIGRACION}`)}3. Agregar la migración que suma la columna.\n` : PLAN_E2E);
    // la revisión del plan, como la lanza la propia sesión: preparar, el resultado donde lo nombró, anotar
    const preparada = correr('marker.js', ['plan-review']);
    assert.strictEqual(preparada.status, 0, salida(preparada));
    const resultado = path.join(E.estado(), 'plan-review', sid, `${sid}.resultado.json`);
    fs.writeFileSync(resultado, JSON.stringify({ ...APROBADO, pedido: JSON.parse(preparada.stdout).args.pedido }));
    const anotada = correr('marker.js', ['plan-review', '--result', resultado, '--model', 'opus']);
    assert.strictEqual(anotada.status, 0, salida(anotada));
    const solo = correr('marker.js', ['complete-step', 'approve-plan']);
    // el click de la persona en la ventana de permiso; la ventana de prueba se carga antes que la casa de prueba de la cuenta
    const click = () => correr('marker.js', ['complete-step', 'approve-plan', '--approved', 'dale, seguí'], { NODE_OPTIONS: `--require ${VENTANA} ${conLlave}`, WINDOW_PASSED_VIA: 'click' });
    const aprobaciones = () => fs.readFileSync(path.join(E.estado(), 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
      .filter((l) => l.name === 'plan-approval' && l.status === 'ok');
    // el renglón del pedido, con la llave prendida sólo mientras se arma
    const delPedido = () => MR.withModes(() => WMC.prLine({ repo: E.dir, casa: E.casa }).lines);
    // la corrida escribe `rel` y quiere guardar: el freno del cierre (el mismo que corren el commit y «Preparar el pull
    // request») con la casa y la llave de este laboratorio
    const guardar = (rel) => {
      fs.mkdirSync(path.dirname(path.join(E.dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(E.dir, rel), '-- cambio de la corrida\n');
      const codigo = `const r = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'batch-scope.js'))}).frenoDelCierre({ markerPath: ${JSON.stringify(E.activo(sid))}, `
        + `estado: ${JSON.stringify(E.estado())}, sid: ${JSON.stringify(sid)} }); process.stdout.write(JSON.stringify(r));`;
      const r = spawnSync(process.execPath, ['-e', codigo], { encoding: 'utf8', env: E.env(sid, { env: { NODE_OPTIONS: conLlave } }), cwd: E.dir, windowsHide: true, timeout: 120000 });
      assert.strictEqual(r.status, 0, salida(r));
      return JSON.parse(r.stdout);
    };
    return { preparada, anotada, solo, click, aprobaciones, delPedido, guardar, marcador: () => E.leer(sid), correr };
  };
  try {
    // el modo pide una persona: la revisión informa y el paso espera el click
    const A = caso({ persona: true, migracion: false });
    assert.ok(A.preparada.stderr.includes('ℹ️  revisión informativa: informa, y el plan lo firma una persona — el modo Modo de prueba pide una persona.'), A.preparada.stderr);
    assert.match(salida(A.anotada), /informativa\): aprobado\nEs informativa: el plan lo firma una persona\./);
    assert.notStrictEqual(A.solo.status, 0, salida(A.solo));
    assert.match(A.solo.stderr, /No se aprueba sin click: el plan lo aprueba una persona: el modo Modo de prueba pide una persona/);
    const ac = A.click();
    assert.strictEqual(ac.status, 0, salida(ac));
    assert.match(ac.stderr, /✓ Aprobar el plan — aprobado por /);
    assert.deepStrictEqual(A.aprobaciones().map((l) => [l.aprobador, l.fuente]), [['persona', 'modo']]);
    assert.ok(A.delPedido().includes('Aprobó el plan: una persona · el modo pide una persona'), A.delPedido().join('\n'));
    // el modo deja la revisión: aprueba ella sola
    const B = caso({ persona: false, migracion: false });
    assert.strictEqual(B.solo.status, 0, salida(B.solo));
    assert.match(B.solo.stderr, /✓ Aprobar el plan — aprobado por la revisión automática/);
    assert.deepStrictEqual(B.aprobaciones().map((l) => [l.aprobador, l.fuente]), [['revision', 'modo']]);
    assert.ok(B.delPedido().includes('Aprobó el plan: la revisión automática (aprobado) · lo elige el modo'), B.delPedido().join('\n'));
    assert.ok(B.delPedido().includes('Qué miró la revisión del plan: mirada: suposición falsa, mirada: demasiado complicado'), B.delPedido().join('\n'));
    assert.ok(!B.delPedido().some((l) => /no pide una persona/.test(l)), B.delPedido().join('\n'));
    // con una migración, una persona en los dos modos: la revisión informa y la regla lo dice
    for (const persona of [true, false]) {
      const C = caso({ persona, migracion: true });
      assert.ok(C.preparada.stderr.includes(`ℹ️  revisión informativa: informa, y el plan lo firma una persona — lo exige la regla Base de datos (${MIGRACION}).`), salida(C.preparada));
      assert.notStrictEqual(C.solo.status, 0, salida(C.solo));
      assert.ok(C.solo.stderr.includes(`No se aprueba sin click: el plan lo aprueba una persona: lo exige la regla Base de datos (${MIGRACION})`), C.solo.stderr);
      const cc = C.click();
      assert.strictEqual(cc.status, 0, salida(cc));
      assert.deepStrictEqual(C.aprobaciones().map((l) => [l.aprobador, l.fuente]), [['persona', 'regla:base-de-datos']]);
      const pedido = C.delPedido();
      assert.ok(pedido.includes(`Aprobó el plan: una persona · lo exige la regla Base de datos (${MIGRACION})`), pedido.join('\n'));
      // el modo que no pide una persona lo dice en su renglón, con la regla que sí la pidió
      const noLaPide = `Este modo no pide una persona para aprobar el plan; acá la pide la regla Base de datos (${MIGRACION})`;
      assert.strictEqual(pedido.includes(noLaPide), !persona, pedido.join('\n'));
      assert.ok(!pedido.some((l) => l.startsWith('Controles que este modo no tiene:') && l.includes('lo aprueba una persona')), pedido.join('\n'));
    }
    // la historia declara lo de las tres que nadie apaga y el plan, con su lista, no lo nombra: el plan se aprueba solo,
    // pero cuando la corrida lo escribe, el freno del cierre no guarda y el plan vuelve a una persona
    for (const callado of [MIGRACION, 'src/auth/permisos.js', '.tycon/production.json']) {
      const S = caso({ callado });
      assert.strictEqual(S.solo.status, 0, `${callado}: ${salida(S.solo)}`);
      assert.strictEqual(S.marcador().planApproval.mode, 'revision', callado);
      const freno = S.guardar(callado);
      assert.ok(freno && /el diff entero sale delicado/.test(freno.texto), `${callado}: ${JSON.stringify(freno)}`);
      assert.ok(freno.texto.includes(callado), `${callado}: ${freno.texto}`);
      const m = S.marcador();
      assert.ok(!m.planApproval, `${callado}: la aprobación por la revisión sigue en pie`);
      assert.ok((m.stepsPending || []).includes('approve-plan'), `${callado}: ${JSON.stringify(m.stepsPending)}`);
      // repetir el guardado no lo saltea, y la misma revisión ya no cierra «Aprobar el plan»: espera a una persona
      assert.match(S.guardar(callado).texto, /volvió a una persona/, callado);
      const otraVez = S.correr('marker.js', ['complete-step', 'approve-plan']);
      assert.notStrictEqual(otraVez.status, 0, `${callado}: ${salida(otraVez)}`);
      assert.match(salida(otraVez), /diff entero salió delicado al guardar/, callado);
      assert.ok(!(S.marcador().stepsCompleted || []).map(String).includes('approve-plan'), `${callado}: el paso figura aprobado sin persona`);
      assert.match(S.guardar(callado).texto, /volvió a una persona/, callado);
      // un solo click, como hoy: con él pasan el paso y el guardado
      const conClick = S.click();
      assert.strictEqual(conClick.status, 0, `${callado}: ${salida(conClick)}`);
      assert.ok((S.marcador().stepsCompleted || []).map(String).includes('approve-plan'), `${callado}: ${JSON.stringify(S.marcador().stepsCompleted)}`);
      assert.strictEqual(S.guardar(callado), null, callado);
      // y el pedido dice por qué aprobó una persona: el plan volvió a ella al guardar, no «aprobó sin esperar»
      assert.deepStrictEqual(S.aprobaciones().map((l) => [l.aprobador, l.fuente]).slice(-1), [['persona', 'cierre']], callado);
      assert.ok(S.delPedido().includes('Aprobó el plan: una persona · el diff entero salió delicado al guardar'), `${callado}: ${S.delPedido().join('\n')}`);
    }
    // sin modo: el aviso de hoy, letra por letra
    const H = caso({ migracion: true, conModo: false });
    assert.ok(H.preparada.stderr.includes('ℹ️  revisión informativa (la story es delicada o la organización pide el click): informa, y el plan lo firma una persona.'), H.preparada.stderr);
  } finally { MR.limpiar(); }
});

// 🔴 Falla con: «Mejora» (sin «Revisar el plan») con un archivo de una de las reglas que no pide lo mismo que hoy, sin
// modos: el aviso al pedir la aprobación no dice lanzar la revisión, la revisión no se puede preparar, el click sin ella se
// frena, o el pedido dice «el modo no revisa el plan» y no nombra la regla. O una sin regla que la lanza o la pregunta.
test('T43 Mejora_UnaReglaSumaLaRevisionInformativa_ComoHoySinModos @story-9.10 @ac-13 @ac-15', () => {
  const MR = require('./lib/mode-run.js');
  const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
  const PIPE = require(path.join(SCRIPTS, 'pipeline.js'));
  const VENTANA = path.join(RAIZ, 'scripts', 'tests', 'lib', 'window-passed.js');
  const PLAN_E2E = '# Plan\n\n## Qué hace\n\nCambia el valor que exporta src/a.js y suma su prueba.\n\n## Archivos\n\n- src/a.js\n\n## Pasos\n\n'
    + '1. Cambiar el valor de src/a.js.\n2. Agregar la prueba del valor nuevo.\n';
  const APROBADO = { modo: 'plan', medido: true, confirmed: [], hallazgos_sin_veredicto: 0, a_verificar_aparte: 0, lentes_sin_medir: [] };
  const salida = (r) => `[${r.status}] ${r.stdout}${r.stderr}`;
  // `archivo`: la historia lo declara y el plan lo nombra · `revisar`: la sesión lanza la revisión antes de pedir el click
  const caso = ({ conModo = true, archivo = null, revisar = false }) => {
    const E = conModo ? MR.entorno({ modos: { 'modo-mejora': MR.modo('improvement', 'modo-mejora', 'Mejora de prueba') }, nombre: 'Mejora de prueba' }) : MR.entorno();
    MR.llave({ dir: E.casa, prendida: conModo });
    const sid = 's-mejora';
    const conLlave = `${E.env(sid).NODE_OPTIONS} --require ${path.join(E.casa, `llave-de-los-modos-${conModo ? 'prendida' : 'apagada'}.js`)}`;
    const correr = (script, args, extra = {}) => E.correr(script, args, sid, { env: { NODE_OPTIONS: conLlave, ...extra } });
    if (archivo) fs.writeFileSync(E.story, fs.readFileSync(E.story, 'utf8').replace('  - src/a.js', `  - src/a.js\n  - ${archivo}`));
    const inicio = correr('pipeline.js', ['start', '--story', E.story, '--repo', E.dir, '--brief', '--no-autonomous']);
    assert.strictEqual(inicio.status, 0, salida(inicio));
    const m = E.leer(sid);
    E.escribir(sid, { ...m, stepsCompleted: [...m.stepsCompleted, 'validate-story', 'plan'], stepsPending: m.stepsPending.filter((s) => !['validate-story', 'plan'].includes(s)) });
    const planFile = path.join(PIPE.resolveRunDir(E.dir, '9.9', true, E.story), 'step-02-bmad-plan.md');
    fs.mkdirSync(path.dirname(planFile), { recursive: true });
    fs.writeFileSync(planFile, archivo ? `${PLAN_E2E.replace('- src/a.js', `- src/a.js\n- ${archivo}`)}3. Agregar ${archivo}.\n` : PLAN_E2E);
    const preparada = correr('marker.js', ['plan-review']);
    if (revisar) {
      assert.strictEqual(preparada.status, 0, salida(preparada));
      const resultado = path.join(E.estado(), 'plan-review', sid, `${sid}.resultado.json`);
      fs.writeFileSync(resultado, JSON.stringify({ ...APROBADO, pedido: JSON.parse(preparada.stdout).args.pedido }));
      const anotada = correr('marker.js', ['plan-review', '--result', resultado, '--model', 'opus']);
      assert.strictEqual(anotada.status, 0, salida(anotada));
    }
    // pedir la aprobación sin --approved: el aviso de qué toca con la revisión y el pedido del click
    const solo = correr('marker.js', ['complete-step', 'approve-plan']);
    const click = () => correr('marker.js', ['complete-step', 'approve-plan', '--approved', 'dale, seguí'], { NODE_OPTIONS: `--require ${VENTANA} ${conLlave}`, WINDOW_PASSED_VIA: 'click' });
    const delPedido = () => MR.withModes(() => WMC.prLine({ repo: E.dir, casa: E.casa }).lines);
    return { preparada, solo, click, delPedido };
  };
  // lo que dice el aviso al pedir la aprobación: run, ask o skip
  const aviso = (r) => ((r.stderr || '').match(/ℹ️ {2}revisión del plan: (\w+)/) || [null, null])[1];
  try {
    for (const [archivo, regla] of [['database/migrations/001_agregar_columna.sql', 'Base de datos'], ['src/auth/permisos.js', 'Permisos'],
      ['.tycon/production.json', 'Producción']]) {
      // hoy, sin modos: la historia es delicada, el aviso dice lanzar la revisión y el click sin ella pasa
      const H = caso({ conModo: false, archivo });
      assert.strictEqual(H.preparada.status, 0, `${archivo}: ${salida(H.preparada)}`);
      assert.notStrictEqual(H.solo.status, 0, salida(H.solo));
      const hc = H.click();
      assert.strictEqual(hc.status, 0, `${archivo}: ${salida(hc)}`);
      assert.strictEqual(aviso(hc), 'run', `${archivo}: ${salida(hc)}`);
      // «Mejora» pide lo mismo: el mismo aviso, la revisión se puede preparar (informa) y un solo click sin ella pasa
      const M = caso({ archivo });
      assert.strictEqual(M.preparada.status, 0, `${archivo}: ${salida(M.preparada)}`);
      assert.ok(M.preparada.stderr.includes(`informa, y el plan lo firma una persona — lo exige la regla ${regla} (${archivo}).`), salida(M.preparada));
      assert.deepStrictEqual(JSON.parse(M.preparada.stdout).args.lenses, JSON.parse(H.preparada.stdout).args.lenses, `${archivo}: las miradas de hoy`);
      assert.notStrictEqual(M.solo.status, 0, salida(M.solo));
      assert.ok(M.solo.stderr.includes('falta la aprobación del plan') && H.solo.stderr.includes('falta la aprobación del plan'), `${salida(M.solo)}\n${salida(H.solo)}`);
      const mc = M.click();
      assert.strictEqual(mc.status, 0, `${archivo}: ${salida(mc)}`);
      assert.strictEqual(aviso(mc), aviso(hc), `${archivo}: ${salida(mc)}`);
      // el pedido nombra la regla, también como lo que sumó, y no dice que el modo no revisa el plan
      const pedido = M.delPedido();
      assert.ok(pedido.includes(`Aprobó el plan: una persona · lo exige la regla ${regla} (${archivo})`), pedido.join('\n'));
      // la persona aprobó sin lanzarla: el pedido no hace creer que hubo una revisión
      assert.ok(pedido.includes(`Se sumó: Revisar el plan — lo pide la regla ${regla}, por ${archivo} · no corrió`), pedido.join('\n'));
      assert.ok(!pedido.some((l) => /el modo no revisa el plan/.test(l)), pedido.join('\n'));
      assert.ok(!pedido.some((l) => l.startsWith('Pasos que este modo no tiene') && l.includes('Revisar el plan')), pedido.join('\n'));
    }
    // sin ninguna regla, el aviso respeta el modo: ni lanzar ni preguntar, y la revisión no se prepara
    const T = caso({});
    assert.notStrictEqual(T.preparada.status, 0, salida(T.preparada));
    assert.match(salida(T.preparada), /no tiene Revisar el plan/);
    const tc = T.click();
    assert.strictEqual(tc.status, 0, salida(tc));
    assert.ok(!['run', 'ask'].includes(aviso(tc)), salida(tc));
    assert.ok(T.delPedido().includes('Aprobó el plan: una persona · el modo no revisa el plan'), T.delPedido().join('\n'));
    // con la revisión lanzada y aprobada, el click igual: informa
    const R = caso({ archivo: 'database/migrations/001_agregar_columna.sql', revisar: true });
    const rc = R.click();
    assert.strictEqual(rc.status, 0, salida(rc));
    // y el pedido la nombra sin «no corrió», junto con lo demás que sumó la misma regla
    const conRevision = R.delPedido().filter((l) => l.startsWith('Se sumó: ') && l.includes('Revisar el plan'));
    assert.strictEqual(conRevision.length, 1, R.delPedido().join('\n'));
    assert.ok(conRevision[0].endsWith('lo pide la regla Base de datos, por database/migrations/001_agregar_columna.sql'), conRevision[0]);
  } finally { MR.limpiar(); }
});

// ── el viaje de versión: nueva, la anterior y nueva otra vez, con un control que sumó una regla ────────────────────────
// 🔴 Falla con: un arnés viejo en el medio de la corrida que le hace perder al pedido qué regla sumó el control y por qué
// archivo (el renglón sale de gates.log, nunca del marcador), o un renglón que el portón de la CI no acepta.
const VERSION_ANTERIOR = 'v2026.12.27.3';
test('T41 ViajeDeVersion_ElPedidoSigueNombrandoLaRegla @story-9.10 @ac-13', (t) => {
  const tiene = spawnSync('git', ['-C', RAIZ, 'cat-file', '-e', `${VERSION_ANTERIOR}^{commit}`], { encoding: 'utf8', windowsHide: true, env: ENV_GIT });
  if (tiene.status !== 0) { t.skip(`NO MEDIDO: ${VERSION_ANTERIOR} no está en la historia de este clon`); return; }
  const vieja = tmp('pa-vieja-');
  // `tar` corre en la carpeta de destino, sin recibirla como argumento (el tar de Git Bash toma `C:` por una máquina)
  const archivo = spawnSync('git', ['-C', RAIZ, 'archive', VERSION_ANTERIOR], { maxBuffer: 512 * 1024 * 1024, windowsHide: true, env: ENV_GIT });
  assert.strictEqual(archivo.status, 0, String(archivo.stderr));
  const tar = spawnSync('tar', ['-x'], { cwd: vieja, input: archivo.stdout, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  assert.strictEqual(tar.status, 0, tar.stderr);
  const MR = require('./lib/mode-run.js');
  const MIGRACION = 'db/migrations/0042-alta.sql';
  // el paso, con el nombre que le dan las pantallas (steps.js), no con otro escrito acá
  const PASO = S.byId('adversarial-pass').name;
  const RENGLON = `Se sumó: ${PASO} — lo pide la regla Base de datos, por ${MIGRACION}`;
  const salida = (r) => `[${r.status}] ${r.stdout}${r.stderr}`;
  try {
    const E = MR.entorno({ modos: { 'modo-viaje': MR.modo('improvement', 'modo-viaje', 'Modo del viaje') }, nombre: 'Modo del viaje' });
    MR.llave({ dir: E.casa, prendida: true });
    const sid = 's-viaje';
    const conLlave = `${E.env(sid).NODE_OPTIONS} --require ${path.join(E.casa, 'llave-de-los-modos-prendida.js')}`;
    const env = E.env(sid, { env: { NODE_OPTIONS: conLlave } });
    const nueva = (script, args) => E.correr(script, args, sid, { env: { NODE_OPTIONS: conLlave } });
    // la versión anterior, con sus propios guiones y la misma casa
    const anterior = (args) => spawnSync(process.execPath, [path.join(vieja, 'skills', 'tycon-pipeline', 'scripts', 'marker.js'), ...args],
      { encoding: 'utf8', env, input: '', cwd: E.dir, timeout: 120000, windowsHide: true });
    fs.writeFileSync(E.story, fs.readFileSync(E.story, 'utf8').replace('  - src/a.js', `  - src/a.js\n  - ${MIGRACION}`));
    // 1. la nueva abre la corrida: al cerrar el arranque, la regla suma el pase por la migración declarada
    const inicio = nueva('pipeline.js', ['start', '--story', E.story, '--repo', E.dir, '--brief', '--no-autonomous']);
    assert.strictEqual(inicio.status, 0, salida(inicio));
    const sumados = (E.leer(sid).workMode || {}).sumados || [];
    assert.deepEqual(sumados.map((s) => [s.paso, s.regla, s.archivo]), [['adversarial-pass', 'base-de-datos', MIGRACION]], JSON.stringify(E.leer(sid).workMode));
    // 2. la anterior sigue la corrida y reescribe el marcador
    const vieja1 = anterior(['complete-step', 'validate-story', '--out-of-order']);
    assert.strictEqual(vieja1.status, 0, salida(vieja1));
    assert.ok(E.leer(sid).stepsCompleted.map(String).includes('validate-story'), 'la anterior cerró su paso');
    // la anterior no conoce lo que sumaron las reglas: al reescribir el marcador lo pierde, y el pedido igual lo dice
    assert.strictEqual((E.leer(sid).workMode || {}).sumados, undefined, JSON.stringify(E.leer(sid).workMode));
    // 3. la nueva otra vez
    const nueva2 = nueva('marker.js', ['complete-step', 'plan', '--out-of-order']);
    assert.strictEqual(nueva2.status, 0, salida(nueva2));
    // el renglón del pedido sale de gates.log: sigue diciendo qué regla lo pidió y por qué archivo
    // como función, en la casa de la prueba: la llave ya cargó work-mode-choice.js y, cargado, no corre como comando
    const deLinea = `const r = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'))}).prLine({ repo: ${JSON.stringify(E.dir)}, base: 'origin/main' }); `
      + 'process.stdout.write(JSON.stringify(r));';
    const linea = spawnSync(process.execPath, ['-e', deLinea], { encoding: 'utf8', env, cwd: E.dir, windowsHide: true, timeout: 120000 });
    assert.strictEqual(linea.status, 0, salida(linea));
    const pr = JSON.parse(linea.stdout);
    assert.strictEqual(pr.code, 0, linea.stdout);
    const lineas = pr.lines;
    assert.ok(lineas.includes(RENGLON), salida(linea));
    assert.strictEqual(lineas.filter((l) => l.startsWith('Se sumó:')).length, 1, lineas.join('\n'));
    // el modo no lo trae, pero la corrida lo sumó: no se dice primero que no está
    assert.ok(!lineas.some((l) => l.startsWith('Pasos que este modo no tiene') && l.includes(PASO)), lineas.join('\n'));
    // el portón de la CI acepta el pedido con ese texto: el registro del modo va en la rama y el renglón coincide
    git(E.dir, 'add', '.tycon/work-mode-choices');
    git(E.dir, 'commit', '-q', '-m', 'el modo de la corrida');
    const cuerpo = path.join(tmp('pa-cuerpo-'), 'cuerpo.md');
    fs.writeFileSync(cuerpo, `${lineas.join('\n')}\n\nEl resto del pedido.\n`);
    const base = git(E.dir, 'rev-parse', 'origin/main').trim();
    const codigo = `const r = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'work-mode-gate.js'))}).revisarModo({ repo: ${JSON.stringify(E.dir)}, `
      + `base: ${JSON.stringify(base)}, staged: false, fase: 'freno', prBody: ${JSON.stringify(cuerpo)} }); process.stdout.write(JSON.stringify({ hallazgos: r.hallazgos, linea: r.modo.linea }));`;
    const porton = spawnSync(process.execPath, ['-e', codigo], { encoding: 'utf8', env, cwd: E.dir, windowsHide: true, timeout: 120000 });
    assert.strictEqual(porton.status, 0, salida(porton));
    const res = JSON.parse(porton.stdout);
    assert.deepEqual(res.hallazgos, [], porton.stdout);
    assert.strictEqual(res.linea, 'igual', porton.stdout);
  } finally { MR.limpiar(); }
});

// ── una corrida con el modo que nadie eligió: el predeterminado, puesto sin la persona ───────────────────────────────
// 🔴 Falla con: «quién aprueba el plan» que no lee el modo de esa corrida (lo trata como sin modo, o pide una persona por
// no saber), o un pedido que no dice que ese modo no lo eligió nadie.
test('T42 ModoQueNadieEligio_QuienApruebaLeeElModoYElPedidoLoDice @story-9.10 @ac-6 @ac-14', () => {
  const MR = require('./lib/mode-run.js');
  const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
  const PIPE = require(path.join(SCRIPTS, 'pipeline.js'));
  const salida = (r) => `[${r.status}] ${r.stdout}${r.stderr}`;
  const PLAN_SIN = '# Plan\n\n## Qué hace\n\nCambia el valor que exporta src/a.js.\n\n## Archivos\n\n- src/a.js\n\n## Pasos\n\n1. Cambiar el valor de src/a.js.\n';
  try {
    const E = MR.entorno({ modos: { 'modo-otro': MR.modo('improvement', 'modo-otro', 'Otro modo') } });
    MR.llave({ dir: E.casa, prendida: true });
    const def = WM.FACTORY_MODES.find((m) => m.default);
    // el registro sin persona, como lo deja un proceso que arranca sin nadie que conteste el cuadro
    const r = WMC.record({ live: true, casa: E.casa, tree: E.tree, sesion: 's-nadie', cambio: E.rama, tanda: null, historia: '9.9', repo: E.dir, presencia: { causa: 'proceso' } });
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual([r.registro.como, r.registro.nombre], ['sin-persona', def.name]);
    const sid = 's-nadie';
    const conLlave = `${E.env(sid).NODE_OPTIONS} --require ${path.join(E.casa, 'llave-de-los-modos-prendida.js')}`;
    const env = E.env(sid, { env: { NODE_OPTIONS: conLlave } });
    const inicio = E.correr('pipeline.js', ['start', '--story', E.story, '--repo', E.dir, '--brief', '--no-autonomous'], sid, { env: { NODE_OPTIONS: conLlave } });
    assert.strictEqual(inicio.status, 0, salida(inicio));
    const m = E.leer(sid);
    assert.strictEqual(m.workMode && m.workMode.id, def.id, JSON.stringify(m.workMode));
    // quién aprueba el plan lee el modo de la corrida: lo que dice el predeterminado, con su nombre
    const planFile = path.join(PIPE.resolveRunDir(E.dir, '9.9', true, E.story), 'step-02-bmad-plan.md');
    fs.mkdirSync(path.dirname(planFile), { recursive: true });
    fs.writeFileSync(planFile, PLAN_SIN);
    const ap = PR.approverOf({ marker: m, storyFile: E.story, planText: PLAN_SIN, config: CONFIG });
    const pidePersona = def.steps['approve-plan'].checks.by_person !== false;
    assert.deepEqual([ap.quien, ap.fuente], [pidePersona ? 'persona' : 'revision', 'modo'], JSON.stringify(ap));
    assert.ok(ap.motivo.includes(def.name), ap.motivo);
    // el pedido dice que ese modo no lo eligió nadie
    const deLinea = `const r = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'))}).prLine({ repo: ${JSON.stringify(E.dir)}, base: 'origin/main' }); `
      + 'process.stdout.write(JSON.stringify(r));';
    const linea = spawnSync(process.execPath, ['-e', deLinea], { encoding: 'utf8', env, cwd: E.dir, windowsHide: true, timeout: 120000 });
    assert.strictEqual(linea.status, 0, salida(linea));
    const pr = JSON.parse(linea.stdout);
    assert.match(pr.lines[0], new RegExp(`^Modo de trabajo: ${def.name} · predeterminado, sin persona presente \\(proceso\\) · `), pr.lines.join('\n'));
  } finally { MR.limpiar(); }
});

// ── en la nube de Claude, lo delicado a la revisión también con un modo (T-2776) ─────────────────────────────────────

const A_LA_REVISION = { plan_review: { delicate_approval: 'review', routine_approval: 'review' } };
/** Corre `fn` como en la nube de Claude, o con otra plataforma u otro valor de su variable (null, sin ella). */
function enLaNube(fn, { platform = 'linux', remote = 'true' } = {}) {
  const antes = [PR.PLATFORM, process.env.CLAUDE_CODE_REMOTE];
  const poner = (v) => { if (v == null) delete process.env.CLAUDE_CODE_REMOTE; else process.env.CLAUDE_CODE_REMOTE = v; };
  PR.PLATFORM = platform;
  poner(remote);
  try { return fn(); } finally { PR.PLATFORM = antes[0]; poner(antes[1]); }
}
const SIN_MEDIR = { regla: null, nombre: 'no medido', archivo: null, por: 'no pude saber: git falló', adds: ['human-plan'] };
const MEDIDAS = {
  'sin reglas': sinReglas, rota: () => { throw new Error('no se mide'); }, 'sin medir': () => ({ ...sinReglas(), hits: [SIN_MEDIR] }),
  ...Object.fromEntries([...PR.SIEMPRE_UNA_PERSONA.map((r) => [r, ['reviewers']]), ['propia', ['human-plan']]]
    .map(([r, adds]) => [r, () => ({ ...sinReglas(), hits: [hit(r, adds, 'x.sql')] })])),
};
/** Quién aprueba con cada modo de fábrica y cada medida, para la historia de `R`. */
function quienConModo(R, extra = {}) {
  const out = {};
  for (const id of WM.FACTORY_MODES.map((m) => m.id)) {
    const m = marcador(id, { repoPath: R.dir, storyPath: R.story });
    for (const [k, evaluar] of Object.entries(MEDIDAS)) out[`${id} · ${k}`] = PR.approverOf(base(m, { storyFile: R.story, config: A_LA_REVISION, evaluar, ...extra }));
  }
  return out;
}

// 🔴 Falla con: una Mac, Windows o un Linux cualquiera donde la revisión pasa a aprobar lo que hoy aprueba una persona.
test('Nube_AfueraDeLaNube_ConLaOpcionPrendida_TodoIgualQueHoy', () => {
  const R = repo({ declara: ['src/a.js'] });
  const hoy = quienConModo(R, { config: { plan_review: { routine_approval: 'review' } } });
  assert.equal(hoy['improvement · sin reglas'].quien, 'persona');
  assert.equal(hoy['new-feature · permisos'].quien, 'persona');
  const afuera = { 'una Mac con la variable': { platform: 'darwin' }, 'Windows con la variable': { platform: 'win32' }, 'Linux sin la variable': { remote: null },
    'Linux con otro valor': { remote: '1' }, 'Linux con «false»': { remote: 'false' } };
  const m = marcador('new-feature', { repoPath: R.dir, storyPath: R.story });
  for (const [donde, o] of Object.entries(afuera)) {
    enLaNube(() => {
      assert.deepEqual(quienConModo(R), hoy, donde);
      assert.equal(PR.delicadaPorSuRevision(m, { config: A_LA_REVISION }), false, donde);
    }, o);
  }
  // la plataforma es la del proceso: ninguna variable la cambia
  const r = spawnSync(process.execPath, ['-p', `require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'plan-review.js'))}).PLATFORM`],
    { encoding: 'utf8', windowsHide: true, env: { ...process.env, PLATFORM: 'otra', CLAUDE_CODE_REMOTE: 'true' } });
  assert.equal(r.stdout.trim(), process.platform, r.stderr);
});

test('Nube_ConLaOpcion_ApruebaLaRevision_YSeSumaSiElModoNoLaTrae', () => {
  const R = repo({ declara: ['src/a.js'] });
  enLaNube(() => {
    for (const [k, r] of Object.entries(quienConModo(R))) {
      assert.deepEqual([r.quien, r.fuente], ['revision', 'cloud'], k);
      // una persona siempre puede: queda dicho que la dejaba la organización, no el modo
      for (const aprobo of ['revision', 'persona']) assert.deepEqual(PR.fuenteDeLoAprobado(r, aprobo), { fuente: 'cloud', por: null }, `${k} ${aprobo}`);
      assert.match(r.motivo, /plan_review\.delicate_approval: review/, k);
      // «Funcionalidad nueva» ya trae «Revisar el plan»; los otros tres no
      assert.equal(Boolean(r.sumaRevision), !k.startsWith('new-feature'), k);
    }
    // el motivo dice si es delicado, y por qué
    const motivo = (delicate) => PR.approverOf(base(marcador('new-feature', { repoPath: R.dir, storyPath: R.story }), { storyFile: R.story, config: A_LA_REVISION, evaluar: sinReglas, delicate })).motivo;
    assert.match(motivo({ value: true, reason: 'porton: db/1.sql' }), /^plan delicado \(porton: db\/1\.sql\): en la nube/);
    assert.match(motivo({ value: false }), /^plan de una historia sin pantalla: en la nube/);
    const prendida = conCasilla(marcador('new-feature', { repoPath: R.dir, storyPath: R.story }), 'by_person', true);
    assert.equal(PR.approverOf(base(prendida, { storyFile: R.story, config: A_LA_REVISION, evaluar: sinReglas })).quien, 'revision', 'también con la casilla prendida');
  });
});

test('Nube_LoQueSigueSiendoDeUnaPersona', () => {
  const R = repo({ declara: ['src/a.js'] });
  const quien = (extra, id = 'new-feature') => PR.approverOf(base(marcador(id, { repoPath: R.dir, storyPath: R.story }),
    { storyFile: R.story, config: A_LA_REVISION, evaluar: MEDIDAS.permisos, ...extra }));
  const con = (plan_review) => ({ config: { plan_review } });
  enLaNube(() => {
    const casos = { 'sin la opción': con({ routine_approval: 'review' }), 'la opción en person': con({ delicate_approval: 'person' }),
      'la organización pide siempre una persona': con({ delicate_approval: 'review', routine_approval: 'person' }),
      'sin la historia': { storyFile: null }, 'una historia que no está': { storyFile: `${R.story}.no` }, 'sin el plan': { planText: null } };
    for (const [k, o] of Object.entries(casos)) for (const id of ['new-feature', 'improvement']) assert.equal(quien(o, id).quien, 'persona', `${k} · ${id}`);
    // una clave mal escrita la anula, y el motivo dice cuál: no «el modo pide una persona»
    for (const id of ['new-feature', 'improvement']) {
      const mala = quien(con({ delicate_approval: 'review', owner_away_minutes: 'veinte' }), id);
      assert.equal(mala.quien, 'persona', id);
      assert.match(mala.motivo, /plan_review\.delicate_approval no se usó: plan_review\.owner_away_minutes/, id);
      // y no pierde la revisión que la regla le suma hoy a un modo que no la trae
      assert.equal(Boolean(mala.sumaRevision), id === 'improvement', id);
    }
  });
});

// 🔴 Falla con: el arnés instalado que pide una persona, y la nube que mira sólo el que corre o el que nombra una variable.
test('Nube_ElArnesInstaladoPideUnaPersona_Manda', () => {
  const R = repo({ declara: ['src/a.js'] });
  const deja = A_LA_REVISION.plan_review;
  const casos = [deja, { ...deja, routine_approval: 'person' }, { routine_approval: 'quizas' }].map((instalado) => {
    const casa = tmp('pa-casa-');
    fs.mkdirSync(path.join(casa, '.claude'));
    fs.symlinkSync(arnesDeJuguete(instalado), path.join(casa, '.claude', PLACE_NAME), 'junction');
    // una variable que nombra otro arnés no cuenta
    return { ...fakeHomeEnv(casa), CLAUDE_CODE_REMOTE: 'true', TYCON_GUIDES_DIR: arnesDeJuguete(deja) };
  });
  const guion = `const { lib, casos, pedido } = JSON.parse(require('fs').readFileSync(0, 'utf8'));
    const PR = require(lib);
    PR.PLATFORM = 'linux';
    const evaluar = () => ({ hits: [], adds: [], noAplica: [], unmeasured: [], sombra: [] });
    process.stdout.write(JSON.stringify(casos.map((env) => {
      Object.assign(process.env, env);
      const r = PR.approverOf({ ...pedido, evaluar });
      return [r.quien, r.fuente];
    })));`;
  const input = JSON.stringify({ casos, lib: path.join(arnesQueCorre(deja), 'skills', 'tycon-pipeline', 'scripts', 'lib', 'plan-review.js'),
    pedido: { marker: marcador('new-feature', { repoPath: R.dir, storyPath: R.story }), storyFile: R.story, planText: PLAN } });
  const r = spawnSync(process.execPath, ['--preserve-symlinks', '-e', guion], { encoding: 'utf8', env: LAB.env, input, windowsHide: true, timeout: 120000 });
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.deepEqual(JSON.parse(r.stdout), [['revision', 'cloud'], ['persona', 'organizacion'], ['persona', 'no-medido']]);
});

// 🔴 Falla con: una maqueta que en la nube queda aprobada sin una persona, o el cierre que deja de mirar esas historias.
test('Nube_UnaHistoriaConPantalla_IgualQueHoyEnTodo', () => {
  const R = repo({ declara: ['src/pages/Inicio.tsx'] });
  // la misma respuesta que la detección con que se pide la maqueta, con pantalla y sin ella
  for (const declara of [['src/pages/Inicio.tsx'], ['src/components/Boton.vue'], ['src/a.js'], ['README.md'], []]) {
    const S1 = repo({ declara });
    const { screen } = require(path.join(SCRIPTS, 'mockup.js')).screenStory(S1.story);
    assert.equal(screen, /\.(tsx|vue)$/.test(String(declara)), String(declara));
    const m1 = marcador('new-feature', { repoPath: S1.dir, storyPath: S1.story });
    assert.equal(enLaNube(() => PR.delicadaPorSuRevision(m1, { config: A_LA_REVISION })), !screen, String(declara));
  }
  // con la pantalla sumada después de aprobar: sólo el plan delicado que ya aprobó su revisión sigue como estaba
  const despues = (planApproval) => enLaNube(() => PR.delicadaPorSuRevision({ ...marcador('new-feature', { repoPath: R.dir, storyPath: R.story }), planApproval }, { config: A_LA_REVISION }));
  for (const [mode, delicada, sigue] of [['revision', true, true], ['revision', false, false], ['approved', true, false], ['delegada', true, false]]) {
    assert.equal(despues({ mode, delicada }), sigue, `${mode} ${delicada}`);
  }
  // también una pantalla que se reconoce sólo porque el repo la declara
  const D = repo({ declara: ['mostrador/caja.ts'] });
  const deD = () => enLaNube(() => PR.delicadaPorSuRevision(marcador('new-feature', { repoPath: D.dir, storyPath: D.story }), { config: A_LA_REVISION }));
  assert.equal(deD(), true, 'sin declararla no es una pantalla');
  fs.mkdirSync(path.join(D.dir, '.tycon'));
  fs.writeFileSync(path.join(D.dir, '.tycon', 'advisors.yaml'), 'evidence:\n  fe_paths:\n    - mostrador\n');
  assert.equal(require(path.join(SCRIPTS, 'mockup.js')).screenStory(D.story).screen, true);
  assert.equal(deD(), false);
  const hoy = quienConModo(R);
  const m = marcador('new-feature', { repoPath: R.dir, storyPath: R.story });
  enLaNube(() => {
    assert.deepEqual(quienConModo(R), hoy);
    assert.equal(PR.delicadaPorSuRevision(m, { config: A_LA_REVISION }), false, 'el cierre pregunta por acá');
    // sin poder leer la historia no se sabe si tiene pantalla
    for (const storyPath of [`${R.story}.no`, null]) assert.equal(PR.delicadaPorSuRevision({ ...m, storyPath }, { config: A_LA_REVISION }), false, String(storyPath));
    // un encabezado que no se reconoce es no saber, no «sin pantalla», y el motivo lo dice
    const texto = fs.readFileSync(R.story, 'utf8');
    for (const [que, t] of Object.entries({ 'una marca invisible': `\ufeff${texto}`, 'un espacio': texto.replace('---\n', '--- \n'), 'sin encabezado': '# Story\n' })) {
      fs.writeFileSync(R.story, t);
      assert.equal(PR.delicadaPorSuRevision(m, { config: A_LA_REVISION }), false, que);
      const r = PR.approverOf(base(marcador('improvement', { repoPath: R.dir, storyPath: R.story }), { storyFile: R.story, config: A_LA_REVISION, evaluar: sinReglas }));
      assert.equal(r.quien, 'persona', que);
      assert.match(r.motivo, /no pude saber si la historia cambia una pantalla \(no reconozco su encabezado\)/, que);
      // y el texto del pedido queda como antes: la regla sola
      const conRegla = PR.approverOf(base(m, { storyFile: R.story, config: A_LA_REVISION, evaluar: MEDIDAS.permisos }));
      assert.deepEqual(PR.fuenteDeLoAprobado(conRegla, 'persona'), { fuente: 'regla:permisos', por: 'lo exige la regla permisos (x.sql)' }, que);
    }
  });
});

// La corrida entera, con los guiones de verdad. 🔴 Falla con: un pedido que se corta esperando a una persona, el cierre que
// devuelve el plan, o la nota de qué tocó el cambio con partes que no tocó.
test('Nube_LaCorridaDePuntaAPunta', () => {
  const MR = require('./lib/mode-run.js');
  const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
  const PIPE = require(path.join(SCRIPTS, 'pipeline.js'));
  const MIGRACION = 'database/migrations/001_agregar_columna.sql';
  const lugar = (r) => ({ platform: 'github', org: 'acme', repo: r });
  const EQUIPO = JSON.stringify({ version: 1, public: lugar('h'), profile: lugar('p'), operations: lugar('o'), ...A_LA_REVISION });
  const salida = (r) => `[${r.status}] ${r.stdout}${r.stderr}`;
  const corrida = ({ modo = 'improvement', declara = 'src/a.js', plataforma = 'linux', escribe = declara }) => {
    const E = modo ? MR.entorno({ modos: { propio: MR.modo(modo, 'propio', 'Modo propio') }, nombre: 'Modo propio' }) : MR.entorno();
    const sid = 's-nube';
    // la configuración de la organización y la plataforma, sólo adentro de los guiones de este laboratorio: los datos, en un archivo al lado
    const pre = path.join(E.casa, 'nube.js');
    fs.writeFileSync(path.join(E.casa, 'nube.json'), JSON.stringify({ archivo: path.join(RAIZ, 'team-repos.json'), equipo: EQUIPO, lib: path.join(SCRIPTS, 'lib', 'plan-review.js'), plataforma }));
    fs.writeFileSync(pre, [MR.datesCode(Boolean(modo)), "const fs = require('fs'); const path = require('path');",
      "const D = JSON.parse(fs.readFileSync(path.join(__dirname, 'nube.json'), 'utf8'));",
      "const suyo = (p) => typeof p === 'string' && path.resolve(p) === D.archivo;", 'const { readFileSync, existsSync } = fs;',
      'fs.readFileSync = function (p, ...a) { return suyo(p) ? D.equipo : readFileSync.call(fs, p, ...a); };',
      'fs.existsSync = (p) => suyo(p) || existsSync(p);', 'require(D.lib).PLATFORM = D.plataforma;', ''].join('\n'));
    const env = { NODE_OPTIONS: `${E.env(sid).NODE_OPTIONS} --require ${pre}`, CLAUDE_CODE_REMOTE: 'true' };
    const correr = (script, args) => E.correr(script, args, sid, { env });
    fs.writeFileSync(E.story, fs.readFileSync(E.story, 'utf8').replace('  - src/a.js', `  - ${declara}`));
    const inicio = correr('pipeline.js', ['start', '--story', E.story, '--repo', E.dir, '--brief', '--no-autonomous']);
    assert.strictEqual(inicio.status, 0, salida(inicio));
    const m = E.leer(sid);
    E.escribir(sid, { ...m, stepsCompleted: [...m.stepsCompleted, 'validate-story', 'plan'], stepsPending: m.stepsPending.filter((s) => !['validate-story', 'plan'].includes(s)) });
    const plan = path.join(PIPE.resolveRunDir(E.dir, '9.9', true, E.story), 'step-02-bmad-plan.md');
    fs.mkdirSync(path.dirname(plan), { recursive: true });
    fs.writeFileSync(plan, `# Plan\n\n## Qué hace\n\nCambia ${declara}.\n\n## Archivos\n\n- ${declara}\n`);
    const sinRevisar = correr('marker.js', ['complete-step', 'approve-plan']);
    const preparada = correr('marker.js', ['plan-review']);
    if (preparada.status === 0) {
      const resultado = path.join(E.estado(), 'plan-review', sid, `${sid}.resultado.json`);
      fs.writeFileSync(resultado, JSON.stringify({ modo: 'plan', medido: true, confirmed: [], hallazgos_sin_veredicto: 0, a_verificar_aparte: 0, lentes_sin_medir: [], pedido: JSON.parse(preparada.stdout).args.pedido }));
      const anotada = correr('marker.js', ['plan-review', '--result', resultado, '--model', 'opus']);
      assert.strictEqual(anotada.status, 0, salida(anotada));
    }
    const aprobar = correr('marker.js', ['complete-step', 'approve-plan']);
    const guardar = () => {
      fs.mkdirSync(path.dirname(path.join(E.dir, escribe)), { recursive: true });
      fs.writeFileSync(path.join(E.dir, escribe), '-- cambio de la corrida\n');
      const codigo = `process.stdout.write(JSON.stringify(require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'batch-scope.js'))}).frenoDelCierre({ `
        + `markerPath: ${JSON.stringify(E.activo(sid))}, estado: ${JSON.stringify(E.estado())}, sid: '${sid}' })));`;
      const r = spawnSync(process.execPath, ['-e', codigo], { encoding: 'utf8', env: E.env(sid, { env }), cwd: E.dir, windowsHide: true, timeout: 120000 });
      assert.strictEqual(r.status, 0, salida(r));
      const notas = fs.readFileSync(path.join(E.estado(), 'gates.log'), 'utf8').split('\n').filter((l) => l.includes('"delicate-to-look-at"')).map((l) => JSON.parse(l));
      return { freno: JSON.parse(r.stdout), nota: notas[notas.length - 1], notas: notas.length };
    };
    // lo que contesta una función de plan-review.js en un guion de este laboratorio
    const preguntar = (que) => {
      const r = spawnSync(process.execPath, ['-e', `const PR = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'plan-review.js'))}); process.stdout.write(JSON.stringify(${que}));`],
        { encoding: 'utf8', env: E.env(sid, { env }), cwd: E.dir, windowsHide: true, timeout: 120000 });
      assert.strictEqual(r.status, 0, salida(r));
      return JSON.parse(r.stdout);
    };
    // ¿el plan puede ir a la coordinadora? null si sí
    const delegar = () => preguntar(`PR.planParaDelegar({ estado: ${JSON.stringify(E.estado())}, destino: '${sid}' })`);
    const quien = () => preguntar(`PR.aprobadorDe(${JSON.stringify(E.leer(sid))}).quien`);
    return { story: E.story, sinRevisar, preparada, aprobar, guardar, delegar, quien, pedido: () => MR.withModes(() => WMC.prLine({ repo: E.dir, casa: E.casa }).lines) };
  };
  try {
    // «Mejora» con una migración, en la nube: la revisión sola, y sin ella no
    const N = corrida({ declara: MIGRACION });
    assert.notStrictEqual(N.sinRevisar.status, 0, 'sin la revisión no se aprueba');
    assert.strictEqual(N.preparada.status, 0, salida(N.preparada));
    assert.doesNotMatch(N.preparada.stderr, /lo firma una persona|lo aprueba el dev/);
    assert.strictEqual(N.aprobar.status, 0, salida(N.aprobar));
    assert.match(N.aprobar.stderr, /aprobado por la revisión automática/);
    const n = N.guardar();
    assert.strictEqual(n.freno, null, 'el cierre no devuelve el plan');
    // si la historia suma una pantalla después, o su encabezado deja de reconocerse, la nota sale igual
    const historia = fs.readFileSync(N.story, 'utf8');
    for (const [que, t] of Object.entries({ 'suma una pantalla': historia.replace(`  - ${MIGRACION}`, `  - ${MIGRACION}\n  - src/pages/Inicio.tsx`), 'una marca invisible': `\ufeff${historia}` })) {
      fs.writeFileSync(N.story, t);
      const d = N.guardar();
      assert.deepStrictEqual([d.freno, d.notas, d.nota.toca], [null, n.notas + 1, n.nota.toca], que);
      // y el plan ya no lo aprueba la revisión: con una pantalla, una persona
      assert.strictEqual(N.quien(), 'persona', que);
      fs.writeFileSync(N.story, historia);
      n.notas = d.notas;
    }
    // la nota de qué tocó, la misma que sin modo
    const sinModo = corrida({ modo: null, declara: MIGRACION });
    assert.strictEqual(sinModo.aprobar.status, 0, salida(sinModo.aprobar));
    const s = sinModo.guardar();
    assert.ok(s.nota.toca.length > 0, JSON.stringify(s.nota));
    assert.deepStrictEqual([n.nota.toca, n.nota.reason], [s.nota.toca, s.nota.reason]);
    assert.ok(N.pedido().includes('Aprobó el plan: la revisión automática (aprobado) · en la nube, la organización lo deja a la revisión'), N.pedido().join('\n'));
    assert.ok(N.pedido().includes('Se sumó: Revisar el plan — en la nube la suma la organización, y el modo no la trae'), N.pedido().join('\n'));
    // lo mismo en una Mac: una persona, como hoy
    const M = corrida({ declara: MIGRACION, plataforma: 'darwin' });
    assert.notStrictEqual(M.aprobar.status, 0, salida(M.aprobar));
    assert.match(M.aprobar.stderr, /lo exige la regla Base de datos/);
    assert.match((M.delegar() || {}).motivo || '', /lo aprueba una persona/);
    assert.strictEqual(N.delegar(), null, 'en la nube la coordinadora también lo puede firmar');
    // un plan de rutina que aprueba el modo, y una migración que aparece en el cambio: en la Mac el cierre lo devuelve
    const Z = corrida({ modo: 'new-feature', escribe: MIGRACION, plataforma: 'darwin' });
    assert.strictEqual(Z.aprobar.status, 0, salida(Z.aprobar));
    assert.match((Z.guardar().freno || {}).texto || '', /el diff entero sale delicado/);
    // con pantalla, en la nube, una persona
    const P = corrida({ modo: 'new-feature', declara: 'src/pages/Inicio.tsx' });
    assert.notStrictEqual(P.aprobar.status, 0, salida(P.aprobar));
    assert.match(P.aprobar.stderr, /la maqueta la aprueba una persona/);
    // «Mejora» con pantalla: lo mismo que en la Mac, también para delegarla
    const [enNube, enMac] = ['linux', 'darwin'].map((plataforma) => corrida({ declara: 'src/pages/Inicio.tsx', plataforma }));
    assert.deepStrictEqual([enNube.aprobar.stderr, enNube.delegar()], [enMac.aprobar.stderr, enMac.delegar()]);
    assert.match(enNube.delegar().motivo, /lo aprueba una persona/);
  } finally { MR.limpiar(); }
});
