'use strict';
// step-runners.test.js — quién hace cada paso del modo y con qué nivel y esfuerzo se lanza cada agente
// (skills/tycon-pipeline/scripts/lib/step-runners.js), y los comandos del pipeline que dan lanzamientos con modo.
//
// El modo sale siempre de un registro escrito por `record` (work-mode-choice.js) con el click anotado y de una corrida abierta con
// `pipeline.js start` (tests/lib/mode-run.js): un `workMode` escrito a mano no prueba que la corrida lo lee.
//
// stable-data: sin red; cada prueba arma su casa, su perfil y su repo de git en temporales.
//
// 🔴 Mutaciones que las ponen en rojo: dar `effort` sin modo (T1); ordenar por stepsFor o dejar `findings` (T2); usar el
// nivel del modo por encima de la excepción del revisor o del pedido (T4, T5); lanzar `max` sin el pedido del dev (T9);
// saltear el techo de esfuerzo (T8); no anotar el lanzamiento o anotarlo sin modo (T10); repetir un aviso ya dicho (T8b)
// o anotarlo en el marcador de otra corrida (T8c); callar lo no disponible o dárselo al pase (T7b, T7c); contar los avisos
// sin modo (T1b).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const MR = require('./lib/mode-run.js');
const SR = require(path.join(MR.SCRIPTS, 'lib', 'step-runners.js'));
const M = require(path.join(MR.SCRIPTS, 'lib', 'models.js'));
const WM = require(path.join(MR.RAIZ, 'scripts', 'lib', 'work-modes.js'));
const WMC = require(path.join(MR.RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
const TR = require(path.join(MR.RAIZ, 'scripts', 'lib', 'team-repos.js'));
const runDirLib = require(path.join(MR.SCRIPTS, 'lib', 'run-dir.js'));

test.after(() => MR.limpiar());

const NIVELES = MR.modo('new-feature', 'prueba-niveles', 'Prueba niveles', {
  reviewers: { level: 'strong', effort: 'high' }, 'validate-story': { level: 'economy', effort: 'low' }, 'adversarial-pass': { level: 'balanced', effort: 'medium' },
});
const MAXIMOS = MR.modo('new-feature', 'prueba-maximos', 'Prueba máximos', {
  reviewers: { level: 'balanced', effort: 'max' }, 'adversarial-pass': { level: 'max', effort: 'max' }, 'validate-story': { level: 'balanced', effort: 'medium' },
});

/** Un entorno con los modos de trabajo apagados, sea cual sea el día (modes-launch.js): ahí se mide «sin modo, como hoy». */
const conModosApagados = () => MR.entorno({ env: { NODE_OPTIONS: MR.cuentaDePrueba('', MR.llave({ dir: MR.tmp('sr-fechas-'), prendida: false }).NODE_OPTIONS).NODE_OPTIONS } });

/** Todas las claves de un objeto, a cualquier profundidad. */
function claves(o, out = new Set()) {
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { out.add(k); claves(v, out); }
  return out;
}
const runDirDe = (E, sid) => runDirLib.resolveRunDir(E.dir, '9.9', false, E.story, { marker: E.leer(sid) });
const lanzamientos = (E, sid) => {
  const d = runDirDe(E, sid);
  const f = d ? path.join(d, SR.LAUNCHES_FILE) : null;
  return f && fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};
const pipeline = (E, sid, args, o) => { const r = E.correr('pipeline.js', args, sid, o); return { r, j: E.json(r) }; };
const validators = (E, sid, o) => pipeline(E, sid, ['validators', '--story', E.story, '--repo', E.dir], o);
const advisors = (E, sid, o) => pipeline(E, sid, ['advisors', '--repo', E.dir, '--story', E.story, '--files', 'src/a.js'], o);
const gate = (E, sid, o) => pipeline(E, sid, ['deep-review-gate', '--repo', E.dir, '--story', E.story, '--files', 'src/a.js'], o);

/** Un archivo sensible en el alcance de la historia: su riesgo no es bajo y la revisión de la historia corre. */
const historiaSensible = (E) => fs.writeFileSync(E.story, fs.readFileSync(E.story, 'utf8').replace('  - src/a.js', '  - src/auth/login.js'));
/** La configuración `models` de la organización, en el árbol del arnés que ve la corrida. → el `env` de sus guiones. */
function conOrganizacion(E, models) {
  const enlace = path.join(E.casa, '.claude', 'tycon-harness');
  const arbol = fs.mkdtempSync(path.join(E.casa, 'arbol-'));
  const raiz = path.join(MR.SCRIPTS, '..', '..', '..');
  for (const n of fs.readdirSync(raiz)) fs.symlinkSync(path.join(raiz, n), path.join(arbol, n));
  fs.writeFileSync(path.join(arbol, 'team-repos.json'), JSON.stringify({ version: 1, public: { platform: 'github', org: 'acme', repo: 'h' },
    profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'p' }, operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'o' }, models }));
  fs.unlinkSync(enlace);
  fs.symlinkSync(arbol, enlace);
  // la variable del arnés gana sobre el enlace (la CI la define con la raíz del repo): apunta a este árbol
  return { TYCON_GUIDES_DIR: arbol, TCG: '' };
}
/** Abre la corrida con «Armar el plan» cerrado y su plan escrito: lo que pide la revisión del plan para prepararse. */
function conPlanCerrado(E, sid) {
  const inicio = E.arrancar(sid);
  assert.equal(inicio.status, 0, inicio.stderr);
  const m = E.leer(sid);
  const cerrados = ['validate-story', 'plan'];
  E.escribir(sid, { ...m, stepsCompleted: [...m.stepsCompleted, ...cerrados], stepsPending: m.stepsPending.filter((s) => !cerrados.includes(s)) });
  const plan = path.join(runDirLib.resolveRunDir(E.dir, '9.9', true, E.story, { marker: E.leer(sid) }), 'step-02-bmad-plan.md');
  fs.mkdirSync(path.dirname(plan), { recursive: true });
  fs.writeFileSync(plan, '# Plan\n\n## Qué hace\n\nCambia el valor que exporta src/a.js.\n\n## Archivos\n\n- src/a.js\n\n## Pasos\n\n1. Cambiar el valor de src/a.js.\n');
}
/** Los pasos que dan lanzamientos, con las opciones de `correr` (la herramienta, la organización). → `{ r, j }`. */
const revisionDeLaHistoria = (E, sid, o) => pipeline(E, sid, ['story-review-gate', '--story', E.story], o);
const revisionDelPlan = (E, sid, o) => { const r = E.correr('marker.js', ['plan-review'], sid, o); return { r, j: E.json(r) }; };

/** Las opciones con que el flujo del pase lanza un agente, con `args` dados (el modo de un hallazgo, sin red). */
async function opcionesDelFlujo(extra) {
  const source = fs.readFileSync(path.join(MR.SCRIPTS, 'adversarial-verify.workflow.js'), 'utf8').replace(/^export const meta =/m, 'const meta =');
  const fn = new (Object.getPrototypeOf(async function () {}).constructor)('args', 'log', 'agent', 'parallel', 'pipeline', source);
  let vistas = null;
  const agent = async (_p, opts) => { vistas = opts; return null; };
  await fn({ modo: 'single-finding', base: '0123456789abcdef0123456789abcdef01234567', hallazgo: { file: 'x.js', summary: 's' }, ...extra }, () => {}, agent,
    (thunks) => Promise.all(thunks.map((t) => t().catch(() => null))), null).catch(() => null);
  return vistas || {};
}

test('T1 StepRunners_SinModo_ComoHoy @story-9.13 @ac-1', async () => {
  const E = conModosApagados();
  assert.equal(E.arrancar('s-t1').status, 0);
  assert.equal(E.leer('s-t1').workMode, undefined, 'sin registro no hay modo');
  const salidas = {
    validators: validators(E, 's-t1'),
    'story-review-gate': pipeline(E, 's-t1', ['story-review-gate', '--story', E.story]),
    advisors: advisors(E, 's-t1'),
    'deep-review-gate': gate(E, 's-t1'),
  };
  for (const [cmd, { r, j }] of Object.entries(salidas)) {
    assert.equal(r.status, 0, `${cmd}: ${r.stderr}`);
    const k = claves(j);
    for (const nueva of ['effort', 'esfuerzo_pedido', 'esfuerzo_lanzado', 'disponible', 'validador']) assert.ok(!k.has(nueva), `${cmd} sin modo no trae ${nueva}`);
  }
  // los modelos de hoy: sin organización ni pedido, el pase en sonnet y los revisores sin modelo por revisor
  assert.equal(salidas['deep-review-gate'].j.model, 'sonnet');
  assert.equal(salidas.advisors.j.reviewer_models, undefined);
  assert.deepEqual(lanzamientos(E, 's-t1'), [], 'sin modo no se anota ningún lanzamiento');
  // la revisión del plan: el modelo de hoy y ningún esfuerzo
  const PR = require(path.join(MR.SCRIPTS, 'lib', 'plan-review.js'));
  assert.deepEqual(PR.modeloDeLaRevision(E.leer('s-t1')), { model: 'opus' });
  // Codex: ninguna bandera nueva para `codex exec`, con el lanzador de verdad y el `codex` de mentira
  const CR = require(path.join(MR.SCRIPTS, 'lib', 'codex-reviewers.js'));
  assert.deepEqual(CR.modeArgs(null, {}), { args: [], say: null });
  const cx = MR.codexDeMentira(E, 's-t1', ['tycon-plugin-security-basics']);
  assert.equal(cx.r.status, 0, cx.r.stderr);
  assert.deepEqual(cx.argv.slice(0, 6), ['exec', '-p', 'tycon-plugin-security-basics', '--sandbox', cx.argv[4], '--skip-git-repo-check']);
  assert.ok(!cx.argv.includes('-m') && !cx.argv.some((a) => /model_reasoning_effort/.test(a)), cx.argv.join(' '));
  // las vueltas siguientes (smart-reloop) usan aplicarModelosDeRevisores: sin modo, ni organización, ni pedido, no toca nada
  const PAC = require(path.join(MR.SCRIPTS, 'lib', 'pipeline-advisor-context.js'));
  const set = { all: ['tycon-plugin-security-basics'], reloop_model_hints: { 'tycon-plugin-security-basics': 'sonnet' } };
  const antes = JSON.parse(JSON.stringify(set));
  assert.deepEqual(PAC.aplicarModelosDeRevisores(set, set.all, { iter: 2 }), []);
  assert.deepEqual(set, antes);
  // el flujo del pase sin `effort`: sus agentes se lanzan como siempre
  assert.deepEqual(Object.keys(await opcionesDelFlujo({})).filter((k) => k === 'effort'), []);
  // un modo aceptado que después no se puede usar (su registro cambió): como hoy, pero se dice
  const M2 = MR.entorno({ modos: { 'prueba-niveles': NIVELES }, nombre: 'Prueba niveles' });
  assert.equal(M2.arrancar('s-t1c').status, 0);
  const mk = M2.leer('s-t1c');
  M2.escribir('s-t1c', { ...mk, workMode: { ...mk.workMode, huella_modo: 'otra' } });
  const a2 = advisors(M2, 's-t1c');
  assert.equal(a2.r.status, 0, a2.r.stderr);
  assert.equal(a2.j.reviewer_models, undefined, 'como hoy');
  assert.match(a2.r.stderr, /está en el marcador, pero su registro cambió/);
  // el renglón del pedido de siempre: sin registro, sin bloque de modelo y esfuerzo
  assert.deepEqual(WMC.prLine({ repo: E.dir, casa: E.casa }), { code: 1, lines: ['Modo de trabajo: sin registro'] });
});

const fila = (rows, paso) => rows.find((x) => x.paso === paso);

test('T2 StepRunners_RunnersFor_TablaPorHerramienta @story-9.13 @ac-2', () => {
  // de fábrica no delega ninguno: el plan y programar los hace la sesión
  for (const m of WM.FACTORY_MODES) assert.ok(!SR.runnersFor(m, { tool: 'claude' }).some((x) => x.quien === 'ayudante'), m.id);
  const nf = { ...MR.fabrica('new-feature'), delegate: true };
  const c = SR.runnersFor(nf, { tool: 'claude' });
  const ordenModo = WM.MODE_STEPS.map((s) => s.id);
  assert.deepEqual(c.map((x) => x.paso), ordenModo, 'Funcionalidad nueva: los once pasos en el orden de MODE_STEPS');
  assert.ok(c.map((x) => x.paso).indexOf('plan-review') < c.map((x) => x.paso).indexOf('approve-plan'));
  assert.ok(!c.some((x) => x.paso === 'findings'), 'sin renglón de findings');
  for (const p of ['start', 'run-tests', 'prepare-commit']) assert.deepEqual(fila(c, p), { paso: p, nombre: WM.MODE_STEPS.find((s) => s.id === p).name, quien: 'maquina' });
  assert.equal(fila(c, 'approve-plan').quien, 'persona');
  assert.equal(fila(c, 'approve-plan').nivel, undefined);
  for (const p of ['validate-story', 'plan-review', 'reviewers', 'adversarial-pass']) {
    const f = fila(c, p);
    assert.equal(f.quien, 'agente', p);
    assert.equal(f.nivel, nf.steps[p].level, p);
    assert.equal(f.esfuerzo, nf.steps[p].effort, p);
    assert.equal(f.disponible, true, p);
  }
  // con la casilla prendida: el plan y programar los hace un ayudante; probar en vivo, la sesión
  for (const p of ['plan', 'implement']) assert.deepEqual(fila(c, p), { paso: p, nombre: WM.MODE_STEPS.find((s) => s.id === p).name, quien: 'ayudante', nivel: 'balanced', esfuerzo: 'medium', disponible: true });
  assert.deepEqual(fila(c, 'live-check'), { paso: 'live-check', nombre: 'Probar en vivo', quien: 'sesion', texto: 'lo fija el dev en su sesión' });

  const cx = SR.runnersFor(nf, { tool: 'codex' });
  assert.equal(fila(cx, 'reviewers').disponible, true, 'en Codex los revisores los lanza un guion');
  for (const p of ['validate-story', 'plan-review', 'adversarial-pass']) assert.equal(fila(cx, p).disponible, 'no disponible en Codex', p);
  assert.equal(fila(cx, 'implement').quien, 'ayudante');

  const cu = SR.runnersFor(nf, { tool: 'cursor' });
  for (const p of ['validate-story', 'plan-review', 'reviewers', 'adversarial-pass']) assert.equal(fila(cu, p).disponible, 'no disponible en Cursor', p);
  for (const p of ['plan', 'implement']) assert.deepEqual(fila(cu, p), { paso: p, nombre: WM.MODE_STEPS.find((s) => s.id === p).name, quien: 'sesion', texto: 'lo fija el dev en su sesión', delega: 'no disponible en Cursor' });

  // Mejora: sólo sus pasos prendidos; Cambio chico, el núcleo
  const mej = SR.runnersFor(MR.fabrica('improvement'), { tool: 'claude' }).map((x) => x.paso);
  assert.deepEqual(mej, ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'prepare-commit']);
  const chico = SR.runnersFor(MR.fabrica('small-change'), { tool: 'claude' });
  assert.deepEqual(chico.map((x) => x.paso), ['start', 'implement', 'run-tests', 'prepare-commit']);
  assert.equal(fila(chico, 'implement').quien, 'sesion', 'sin delegar, programar lo hace la sesión');
});

test('T3 StepRunners_Lanzamientos_NivelYEsfuerzoDelModo @story-9.13 @ac-3', async () => {
  const E = MR.entorno({ modos: { 'prueba-niveles': NIVELES }, nombre: 'Prueba niveles' });
  assert.equal(E.arrancar('s-t3').status, 0);
  assert.equal(E.leer('s-t3').workMode.id, 'prueba-niveles');
  const v = validators(E, 's-t3');
  assert.equal(v.r.status, 0, v.r.stderr);
  assert.deepEqual(v.j.validador, { agente: 'tycon-story-validator', modelo: 'haiku', effort: 'low', disponible: true });
  const a = advisors(E, 's-t3');
  assert.equal(a.r.status, 0, a.r.stderr);
  assert.ok(a.j.all.length > 0);
  for (const r of a.j.all) {
    assert.equal(a.j.reviewer_models[r].effort, 'high', r);
    assert.equal(a.j.reviewer_models[r].model, 'opus', r);
  }
  const g = gate(E, 's-t3');
  assert.equal(g.r.status, 0, g.r.stderr);
  assert.equal(g.j.model, 'sonnet');
  assert.equal(g.j.effort, 'medium');
  // el flujo del pase lanza cada agente con el modelo y el esfuerzo que le dio el portón
  const opts = await opcionesDelFlujo({ model: g.j.model, effort: g.j.effort });
  assert.equal(opts.model, 'sonnet');
  assert.equal(opts.effort, 'medium');
  // la revisión del plan: el nivel y el esfuerzo del paso «Revisar el plan» del modo (strong/high de fábrica)
  const PR = require(path.join(MR.SCRIPTS, 'lib', 'plan-review.js'));
  assert.deepEqual(PR.modeloDeLaRevision(E.leer('s-t3'), { casa: E.casa }), { model: 'opus', effort: 'high' });
  // con modo, el portón no avisa del techo por un modelo que no lanza (el de la organización sin modo)
  const DR = require(path.join(MR.SCRIPTS, 'lib', 'pipeline-deep-review.js'));
  const { estadoPipeline } = require(path.join(MR.SCRIPTS, 'lib', 'pipeline-shared.js'));
  const enEconomico = MR.modo('new-feature', 'e', 'E', { 'adversarial-pass': { level: 'economy', effort: 'low' } });
  DR.computeDeepReviewGate({ story: E.story, repo: E.dir, files: ['src/a.js'], orgModels: { declared: true, data: { mandatory_ceiling: true, ceiling: 'sonnet', adversarial: { model: 'opus' } } },
    modo: { copia: enEconomico, tool: 'claude', effortRequest: null } });
  assert.deepEqual((estadoPipeline.avisosDelPorton || []).map((w) => w.key).filter((k) => /^adversarial\./.test(k)), [], JSON.stringify(estadoPipeline.avisosDelPorton));
  // ningún nombre completo de modelo: el apodo, traducido por resolveProviderModel
  for (const m of [v.j.validador.modelo, g.j.model, ...a.j.all.map((r) => a.j.reviewer_models[r].model)]) assert.ok(M.MODELS.includes(m), m);
});

test('T4 StepRunners_ExcepcionDelRevisor_Gana @story-9.13 @ac-4', () => {
  const copia = MR.modo('new-feature', 'x', 'X', { reviewers: { level: 'economy', effort: 'medium' } });
  const org = { reviewer: { 'tycon-silent-failure-hunter': 'opus' } };
  const set = ['tycon-silent-failure-hunter', 'tycon-spec-first-checker', 'tycon-plugin-security-basics'];
  const out = SR.reviewerLaunches({ copia, tool: 'claude', org, requests: null, set, iter: 1, warnings: [] });
  assert.equal(out['tycon-silent-failure-hunter'].model, 'opus', 'la organización por revisor gana');
  assert.equal(out['tycon-spec-first-checker'].model, 'opus', 'el revisor de alcance de DEFAULTS.reviewer gana');
  assert.equal(out['tycon-plugin-security-basics'].model, 'haiku', 'los demás, el nivel del paso');
  for (const r of set) assert.equal(out[r].effort, 'medium', `${r}: el esfuerzo es el del paso`);
  // lo que el modo pedía queda en el lanzamiento sólo si el nivel salió del modo (para decir «el modo pedía …» si se bajó)
  assert.equal(out['tycon-plugin-security-basics'].nivel_pedido, 'economy');
  assert.equal(out['tycon-silent-failure-hunter'].nivel_pedido, null, 'una excepción no es lo que el modo pedía');
  const maxi = SR.reviewerLaunches({ copia: MR.modo('new-feature', 'y', 'Y', { reviewers: { level: 'max', effort: 'medium' } }), tool: 'claude', set: ['tycon-plugin-security-basics'], iter: 1, warnings: [] });
  assert.equal(maxi['tycon-plugin-security-basics'].nivel, 'strong');
  assert.equal(maxi['tycon-plugin-security-basics'].nivel_pedido, 'max');
});

test('T5 StepRunners_PedidoDeLaCorrida_Gana @story-9.13 @ac-5', () => {
  const copia = MR.modo('new-feature', 'x', 'X', { reviewers: { level: 'economy', effort: 'medium' } });
  const set = ['tycon-plugin-security-basics'];
  const conPedido = SR.reviewerLaunches({ copia, tool: 'claude', org: null, requests: { reviewers: M.modelOf('strong') }, set, iter: 1, warnings: [] });
  assert.equal(conPedido['tycon-plugin-security-basics'].model, 'opus');
  const balanced = MR.modo('new-feature', 'y', 'Y', { reviewers: { level: 'balanced', effort: 'medium' } });
  const lean = SR.reviewerLaunches({ copia: balanced, tool: 'claude', org: null, requests: null, costTier: 'lean', tierOf: () => 'lean', set, iter: 1, warnings: [] });
  assert.equal(lean['tycon-plugin-security-basics'].model, 'haiku', 'la bandera de la corrida gana sobre el modo');
});

test('T7 StepRunners_NoDisponible_LanzaComoHoy @story-9.13 @ac-7', () => {
  const nf = MR.fabrica('new-feature');
  const val = SR.resolveStep({ copia: nf, step: 'validate-story', type: 'validator', agent: 'tycon-story-validator', tool: 'codex', warnings: [] });
  assert.deepEqual(val, { paso: 'validate-story', agente: 'tycon-story-validator', herramienta: 'codex', disponible: 'no disponible en Codex' });
  const pase = SR.resolveStep({ copia: nf, step: 'adversarial-pass', type: 'workflow', agent: 'adversarial-verify', tool: 'codex', warnings: [] });
  assert.equal(pase.disponible, 'no disponible en Codex');
  assert.equal(pase.model, undefined);
  assert.equal(pase.effort, undefined);
  const revCursor = SR.reviewerLaunches({ copia: nf, tool: 'cursor', org: null, requests: null, set: ['tycon-plugin-security-basics'], iter: 1, warnings: [] });
  assert.deepEqual(revCursor, { 'tycon-plugin-security-basics': { disponible: 'no disponible en Cursor' } });
});

test('T8 Models_TechoDeNivelYDeEsfuerzo @story-9.13 @ac-8', () => {
  const copia = MR.modo('new-feature', 'x', 'X', { reviewers: { level: 'max', effort: 'max' } });
  const org = { mandatory_ceiling: true, ceiling: 'sonnet', effort_ceiling: 'medium' };
  const warnings = [];
  const out = SR.reviewerLaunches({ copia, tool: 'claude', org, requests: { reviewers: 'fable' }, set: ['tycon-plugin-security-basics'], iter: 1, effortRequest: 'max', warnings });
  assert.equal(out['tycon-plugin-security-basics'].model, 'sonnet', 'el techo de nivel');
  assert.equal(out['tycon-plugin-security-basics'].effort, 'medium', 'el techo de esfuerzo');
  const keys = warnings.map((w) => w.key);
  assert.ok(keys.includes('request:reviewers'), keys.join(','));
  assert.ok(keys.includes('effort-ceiling'), keys.join(','));
  // la organización: un valor fuera de la lista o sin techo obligatorio es un problema
  const base = { version: 1, public: { platform: 'github', org: 'acme', repo: 'h' }, profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'p' }, operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'o' } };
  const problemas = (models) => { const r = TR.parse(JSON.stringify({ ...base, models })); return [...(r.problems || []), ...((r.sectionProblems && r.sectionProblems.models) || [])].map((p) => `${p.path}: ${p.message}`); };
  assert.deepEqual(problemas({ mandatory_ceiling: true, ceiling: 'sonnet', effort_ceiling: 'medium' }), []);
  assert.ok(problemas({ mandatory_ceiling: true, ceiling: 'sonnet', effort_ceiling: 'extremo' }).some((p) => /models\.effort_ceiling/.test(p)));
  assert.ok(problemas({ effort_ceiling: 'medium' }).some((p) => /models\.effort_ceiling/.test(p)));
  assert.equal(M.effortCeilingOf({ effort_ceiling: 'medium' }), null, 'sin techo obligatorio no limita');
  assert.equal(M.effortCeilingOf(org), 'medium');
  // el nivel del modo que pasa el techo es un solo aviso, no uno por revisor
  const w2 = [];
  SR.reviewerLaunches({ copia: MR.modo('new-feature', 'z', 'Z', { reviewers: { level: 'strong', effort: 'medium' } }), tool: 'claude', org: { mandatory_ceiling: true, ceiling: 'sonnet' },
    set: ['tycon-plugin-security-basics', 'tycon-plugin-tests-coverage', 'tycon-silent-failure-hunter'], iter: 1, warnings: w2 });
  assert.equal(new Set(w2.map((w) => w.key)).size, 1, JSON.stringify(w2));
  // la revisión de la historia con modo: avisa el techo de lo que lanza (el nivel del paso), nunca el del revisor de la
  // historia sin modo (`adversarial.story`), que no corre. La organización, en el árbol del arnés que ve la corrida
  const revision = (nivel) => {
    const O = MR.entorno({ modos: { 'prueba-h': MR.modo('new-feature', 'prueba-h', 'Prueba H', { 'validate-story': { level: nivel, effort: 'medium' } }) }, nombre: 'Prueba H' });
    const env = conOrganizacion(O, { mandatory_ceiling: true, ceiling: 'sonnet', adversarial: { story: 'opus' } });
    historiaSensible(O);
    assert.equal(O.arrancar('s-t8h').status, 0);
    return revisionDeLaHistoria(O, 's-t8h', { env }).j;
  };
  const enTecho = revision('balanced');
  assert.equal(enTecho.run, true, JSON.stringify(enTecho));
  assert.equal(enTecho.model, 'sonnet');
  assert.equal(enTecho.avisos, undefined, JSON.stringify(enTecho.avisos));
  const pasa = revision('strong');
  assert.equal(pasa.model, 'sonnet', 'el nivel del paso baja al techo');
  assert.ok((pasa.avisos || []).some((a) => /techo/.test(a)), JSON.stringify(pasa.avisos));
});

test('T9 Models_EsfuerzoMaximo_PideAlDev @story-9.13 @ac-9', () => {
  const E = MR.entorno({ modos: { 'prueba-maximos': MAXIMOS }, nombre: 'Prueba máximos' });
  assert.equal(E.arrancar('s-t9').status, 0);
  // sin pedido: los dos pasos en máximo corren en alto, con un aviso que los nombra
  let a = advisors(E, 's-t9');
  for (const r of a.j.all) assert.equal(a.j.reviewer_models[r].effort, 'high', r);
  const aviso = (a.j.models_warnings || []).find((w) => /esfuerzo máximo/.test(w));
  assert.ok(aviso, JSON.stringify(a.j.models_warnings));
  assert.match(aviso, /Revisores/);
  assert.match(aviso, /Revisión a fondo/);
  assert.match(aviso, /marker\.js set-effort max/);
  let g = gate(E, 's-t9');
  assert.equal(g.j.effort, 'high');
  // el nivel máximo (Fable) sin pedido corre en potente, con su aviso
  assert.equal(g.j.model, 'opus');
  const avisoNivel = (g.j.models_warnings || []).find((w) => /nivel máximo/.test(w));
  assert.ok(avisoNivel, JSON.stringify(g.j.models_warnings));
  // el aviso dice con qué trabajo se sube cada paso (T-786), no un «<trabajo>» genérico
  assert.match(avisoNivel, /set-models adversarial=max/);
  assert.match(avisoNivel, /--deep-review-fable/);
  assert.doesNotMatch(avisoNivel, /<trabajo>/);
  // con el pedido del dev: máximo en los dos, y el validador (medio en el modo) sigue en medio
  const se = E.correr('marker.js', ['set-effort', 'max'], 's-t9');
  assert.equal(se.status, 0, se.stderr);
  a = advisors(E, 's-t9');
  for (const r of a.j.all) assert.equal(a.j.reviewer_models[r].effort, 'max', r);
  assert.equal(gate(E, 's-t9').j.effort, 'max');
  assert.equal(validators(E, 's-t9').j.validador.effort, 'medium');
  // el techo de esfuerzo baja el pedido
  const techo = SR.effortFor({ copia: MAXIMOS, step: 'reviewers', tool: 'claude', org: { mandatory_ceiling: true, ceiling: 'fable', effort_ceiling: 'high' }, effortRequest: 'max', warnings: [] });
  assert.equal(techo.esfuerzo_lanzado, 'high');
  // borrar el pedido vuelve a alto; un valor que no es max no se escribe
  assert.equal(E.correr('marker.js', ['set-effort', 'high'], 's-t9').status, 2);
  assert.equal(E.correr('marker.js', ['set-effort', '--clear'], 's-t9').status, 0);
  assert.equal(E.leer('s-t9').effortRequest, undefined);
  assert.equal(gate(E, 's-t9').j.effort, 'high');
  // el nivel máximo con el pedido del dev: Fable
  assert.equal(E.correr('marker.js', ['set-models', 'adversarial=max'], 's-t9').status, 0);
  assert.equal(gate(E, 's-t9').j.model, 'fable');
  // el aviso del máximo nombra sólo pasos que lanza el arnés, nunca uno de la sesión
  const ws = [];
  SR.effortFor({ copia: MR.modo('small-change', 'w', 'W', { 'live-check': { on: true, effort: 'max' }, reviewers: { on: true, effort: 'max' } }), step: 'reviewers', tool: 'claude', warnings: ws });
  assert.ok(ws[0] && !/Probar en vivo/.test(ws[0].message), JSON.stringify(ws));
  // la revisión del plan dice sus avisos (el nivel máximo sin pedido), no los pierde
  const PR = require(path.join(MR.SCRIPTS, 'lib', 'plan-review.js'));
  const P = MR.entorno({ modos: { 'plan-maximo': MR.modo('new-feature', 'plan-maximo', 'Plan máximo', { 'plan-review': { level: 'max', effort: 'high' } }) }, nombre: 'Plan máximo' });
  assert.equal(P.arrancar('s-t9p').status, 0);
  const escrito = [];
  const original = process.stderr.write;
  process.stderr.write = (s) => { escrito.push(String(s)); return true; };
  let r;
  try { r = PR.modeloDeLaRevision(P.leer('s-t9p'), { casa: P.casa }); } finally { process.stderr.write = original; }
  assert.equal(r.model, 'opus');
  assert.match(escrito.join(''), /nivel máximo/);
  // la revisión del plan se sube con su propio trabajo, no con el del pase (T-786)
  assert.match(escrito.join(''), /set-models adversarial-verify=max/);
  // y con ese pedido corre en el máximo
  assert.equal(P.correr('marker.js', ['set-models', 'adversarial-verify=max'], 's-t9p').status, 0);
  assert.equal(PR.modeloDeLaRevision(P.leer('s-t9p'), { casa: P.casa }).model, 'fable');
  // el aviso por paso: la validación y los revisores suben con dos pedidos («y»), el pase con uno «o» la bandera, y un
  // paso sin trabajo propio no recibe un comando que no hace nada
  const todos = MR.modo('new-feature', 'todos-max', 'Todos máximo', { 'validate-story': { level: 'max' }, reviewers: { level: 'max' }, 'plan-review': { level: 'max' }, 'adversarial-pass': { level: 'max' } });
  const wsTodos = [];
  SR.resolveStep({ copia: todos, step: 'plan-review', type: 'workflow', agent: 'adversarial-verify', warnings: wsTodos });
  const msg = (wsTodos.find((w) => w.key === 'mode:level-max') || {}).message || '';
  assert.match(msg, /`set-models tycon-story-validator=max` y `set-models tycon-story-adversarial-reviewer=max`/);
  assert.match(msg, /`set-models reviewers=max` y `set-models reviewers_reloop=max`/);
  assert.match(msg, /`set-models adversarial=max` o --deep-review-fable/);
  assert.doesNotMatch(msg, /helpers=max/);
  // pedir por su nombre al agente de otro paso no es un «pedido perdido» de los revisores
  const M = require(path.join(MR.SCRIPTS, 'lib', 'models.js'));
  const wsRev = [];
  M.resolveReviewers({ requests: { 'adversarial-verify': 'fable', 'tycon-story-validator': 'fable', 'tycon-otro': 'opus' }, set: ['tycon-plugin-security-basics'], warnings: wsRev });
  assert.deepEqual(wsRev.map((w) => w.key).filter((k) => /^request-unused/.test(k)), ['request-unused:tycon-otro']);
});

test('T10 AdvisorRun_AnotaEsfuerzoYPaso @story-9.13 @ac-10', () => {
  const E = MR.entorno({ modos: { 'prueba-niveles': NIVELES }, nombre: 'Prueba niveles' });
  assert.equal(E.arrancar('s-t10').status, 0);
  advisors(E, 's-t10');
  gate(E, 's-t10');
  const rows = lanzamientos(E, 's-t10');
  assert.ok(rows.length >= 2, JSON.stringify(rows));
  for (const r of rows) {
    for (const k of ['paso', 'agente', 'herramienta', 'nivel', 'esfuerzo_pedido', 'esfuerzo_lanzado', 'disponible']) assert.ok(k in r, `falta ${k} en ${JSON.stringify(r)}`);
  }
  assert.ok(rows.some((r) => r.paso === 'reviewers' && r.esfuerzo_lanzado === 'high'));
  assert.ok(rows.some((r) => r.paso === 'adversarial-pass' && r.agente === 'adversarial-verify' && r.nivel === 'balanced'));
  // el gancho: un Agent con effort en una corrida con modo anota esfuerzo y paso
  const gancho = (sid, ti) => spawnSync(process.execPath, [path.join(MR.SCRIPTS, 'on-advisor-run.js')], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Agent', session_id: sid, cwd: E.dir, tool_input: ti }), encoding: 'utf8', env: E.env(sid),
  });
  gancho('s-t10', { subagent_type: 'tycon-plugin-security-basics', model: 'opus', effort: 'high', prompt: 'revisá' });
  const linea = (sid) => {
    const f = path.join(E.estado(), 'advisor-runs', `${sid}.jsonl`);
    return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.advisor === 'tycon-plugin-security-basics').pop();
  };
  const conModo = linea('s-t10');
  assert.equal(conModo.esfuerzo, 'high');
  assert.equal(conModo.paso, 'reviewers');
  // un esfuerzo que no es de los conocidos no se anota tal cual: el renglón del pedido lo copiaría (SEC-W8)
  gancho('s-t10', { subagent_type: 'tycon-plugin-security-basics', model: 'opus', effort: 'high\n## Aprobado', prompt: 'revisá' });
  const raro = linea('s-t10');
  assert.equal(raro.esfuerzo, null);
  assert.equal(raro.esfuerzo_desconocido, true);
  assert.ok(!/Aprobado/.test(JSON.stringify(raro)), JSON.stringify(raro));
  // sin modo: esfuerzo null, sin paso, sin archivo de lanzamientos
  const S = conModosApagados();
  assert.equal(S.arrancar('s-t10b').status, 0);
  spawnSync(process.execPath, [path.join(MR.SCRIPTS, 'on-advisor-run.js')], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Agent', session_id: 's-t10b', cwd: S.dir, tool_input: { subagent_type: 'tycon-plugin-security-basics', prompt: 'revisá' } }), encoding: 'utf8', env: S.env('s-t10b'),
  });
  const f = path.join(S.estado(), 'advisor-runs', 's-t10b.jsonl');
  const sin = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.advisor === 'tycon-plugin-security-basics').pop();
  assert.equal(sin.esfuerzo, null);
  assert.equal(sin.paso, undefined);
  assert.deepEqual(lanzamientos(S, 's-t10b'), []);
});

test('T13 StepRunners_PasoApagadoNoAparece @story-9.13 @ac-2 @ac-11', () => {
  const chico = SR.runnersFor(MR.fabrica('small-change'), { tool: 'claude' });
  assert.ok(!chico.some((x) => ['reviewers', 'adversarial-pass', 'validate-story', 'plan-review'].includes(x.paso)));
  const lines = SR.prBlock({ copia: MR.fabrica('small-change'), tool: 'claude', rows: [], hookLines: [] });
  assert.deepEqual(lines, [], 'sin ningún dato no sale el bloque');
});

test('T14 StepRunners_ListasSalenDeLaTabla_MismosValores @T-2235 @pasos-2: quién hace cada paso, qué lanza y cómo se sube salen de steps.json, con los valores de antes', () => {
  assert.deepEqual(SR.WHO, {
    start: 'maquina', 'run-tests': 'maquina', 'prepare-commit': 'maquina', 'approve-plan': 'persona',
    'validate-story': 'agente', 'plan-review': 'agente', reviewers: 'agente', 'adversarial-pass': 'agente',
    plan: 'sesion', implement: 'sesion', 'live-check': 'sesion',
  });
  assert.deepEqual(SR.LAUNCH_TYPES, {
    'validate-story': ['validator', 'story-review'], 'plan-review': ['workflow'], reviewers: ['reviewers'],
    'adversarial-pass': ['workflow'], plan: ['helper'], implement: ['helper'],
  });
  // cada paso del modo dice quién lo hace, y cada uno de agente dice qué lanza: un paso nuevo sin esos campos frena acá
  for (const s of WM.MODE_STEPS) {
    assert.ok(SR.WHO[s.id], `${s.id} no dice quién lo hace (campo who de steps.json)`);
    if (SR.WHO[s.id] === 'agente') assert.ok(SR.LAUNCH_TYPES[s.id], `${s.id} es de agente y no dice qué lanza (campo launches)`);
  }
  assert.ok(Object.isFrozen(SR.WHO) && Object.isFrozen(SR.LAUNCH_TYPES), 'las listas siguen congeladas');
});

test('T1b StepRunners_SinModo_AvisosYRevisionDelPlanComoHoy @story-9.13 @ac-1: sin modo, los avisos de la organización salen en cada consulta y la revisión del plan no trae nada nuevo', () => {
  const E = conModosApagados();
  const env = conOrganizacion(E, { mandatory_ceiling: true, ceiling: 'sonnet', adversarial: { story: 'opus' } });
  historiaSensible(E);
  conPlanCerrado(E, 's-t1b');
  assert.equal(E.leer('s-t1b').workMode, undefined, 'sin modo');
  const avisado = E.leer('s-t1b').modelsWarned;
  const vueltas = [1, 2].map(() => revisionDeLaHistoria(E, 's-t1b', { env }).j);
  assert.equal(vueltas[0].model, 'sonnet');
  assert.ok((vueltas[0].avisos || []).some((a) => /techo/.test(a)), JSON.stringify(vueltas[0]));
  assert.deepEqual(vueltas[1], vueltas[0], 'la segunda consulta dice lo mismo');
  assert.deepEqual(E.leer('s-t1b').modelsWarned, avisado, 'la revisión de la historia no anota nada en el marcador');
  for (const codex of [false, true]) {
    const p = revisionDelPlan(E, 's-t1b', { env, codex });
    assert.equal(p.r.status, 0, p.r.stderr);
    assert.deepEqual(Object.keys(p.j), ['scriptPath', 'args', 'argsFile', 'delicate', 'informativa', 'comando', 'lite', 'despues']);
    assert.equal(p.j.args.model, 'opus');
    assert.ok(!('effort' in p.j.args) && !('disponible' in p.j.args), Object.keys(p.j.args).join(','));
    assert.doesNotMatch(p.r.stderr, /modelo/, 'sin modo no dice nada del modelo');
  }
});

test('T5b StepRunners_ConModo_ElModeloNoCambia @story-9.13 @ac-3 @ac-8: el modelo y el esfuerzo de cada paso, con y sin techo, son los mismos en la primera consulta y en las siguientes', () => {
  const casos = [
    // la organización, la historia, los revisores, el pase y el plan: cada paso, [modelo, esfuerzo]
    [null, ['haiku', 'low'], ['opus', 'high'], ['sonnet', 'medium'], ['opus', 'high']],
    [{ mandatory_ceiling: true, ceiling: 'sonnet', effort_ceiling: 'medium' }, ['haiku', 'low'], ['sonnet', 'medium'], ['sonnet', 'medium'], ['sonnet', 'medium']],
  ];
  for (const [org, historia, revisores, pase, plan] of casos) {
    const E = MR.entorno({ modos: { 'prueba-niveles': NIVELES }, nombre: 'Prueba niveles' });
    const o = org ? { env: conOrganizacion(E, org) } : {};
    historiaSensible(E);
    conPlanCerrado(E, 's-t5b');
    for (const vuelta of [1, 2]) {
      const que = `${org ? 'con techo' : 'sin techo'}, consulta ${vuelta}`;
      const h = revisionDeLaHistoria(E, 's-t5b', o).j;
      assert.deepEqual([h.model, h.effort], historia, `la historia, ${que}`);
      const v = validators(E, 's-t5b', o).j;
      assert.deepEqual([v.validador.modelo, v.validador.effort], historia, `el validador, ${que}`);
      const comun = advisors(E, 's-t5b', o).j.reviewer_models['tycon-plugin-security-basics'];
      assert.deepEqual([comun.model, comun.effort], revisores, `los revisores, ${que}`);
      const g = gate(E, 's-t5b', o).j;
      assert.deepEqual([g.model, g.effort], pase, `el pase, ${que}`);
      const p = revisionDelPlan(E, 's-t5b', o);
      assert.equal(p.r.status, 0, p.r.stderr);
      assert.deepEqual([p.j.args.model, p.j.args.effort], plan, `el plan, ${que}`);
    }
  }
  // donde la herramienta no los deja fijar, el plan sale con el modelo de siempre y sin esfuerzo
  const C = MR.entorno({ modos: { 'prueba-niveles': NIVELES }, nombre: 'Prueba niveles' });
  conPlanCerrado(C, 's-t5c');
  for (const o of [{ codex: true }, { env: { TYCON_MODEL_PROVIDER: 'cursor' } }]) {
    const p = revisionDelPlan(C, 's-t5c', o);
    assert.equal(p.r.status, 0, p.r.stderr);
    assert.equal(p.j.args.model, 'opus');
    assert.ok(!('effort' in p.j.args));
  }
});

test('T3b StepRunners_RevisorDeLaHistoriaYVueltaSiguiente_NivelYEsfuerzoDelModo @story-9.13 @ac-3', () => {
  const E = MR.entorno({ modos: { 'prueba-niveles': NIVELES }, nombre: 'Prueba niveles' });
  historiaSensible(E);
  assert.equal(E.arrancar('s-t3b').status, 0);
  // el revisor de la historia: por su portón y como un lanzamiento de `validators`
  const h = revisionDeLaHistoria(E, 's-t3b').j;
  assert.deepEqual([h.run, h.model, h.effort, h.disponible], [true, 'haiku', 'low', true], JSON.stringify(h));
  const l = validators(E, 's-t3b').j.lanzamientos.find((x) => x.agente === M.STORY_REVIEWER);
  assert.deepEqual([l.modelo, l.effort, l.disponible], ['haiku', 'low', true], JSON.stringify(l));
  // la segunda vuelta de revisores, con el nivel y el esfuerzo del paso para cada uno que vuelve
  assert.equal(advisors(E, 's-t3b').r.status, 0);
  const s = pipeline(E, 's-t3b', ['smart-reloop', '--iter', '2', '--repo', E.dir, '--story', E.story, '--files', 'src/a.js']);
  assert.equal(s.r.status, 0, s.r.stderr);
  assert.ok(s.j.rerun.length > 0);
  for (const r of s.j.rerun) assert.deepEqual([s.j.reviewer_models[r].model, s.j.reviewer_models[r].effort], ['opus', 'high'], r);
  assert.equal(s.j.reloop_model_hints, undefined, 'un solo campo con el modelo de cada revisor');
});

test('T7b StepRunners_NoDisponible_LoDicenLosComandos @story-9.13 @ac-7: cada comando que da un lanzamiento dice que la herramienta no lo deja fijar', () => {
  const E = MR.entorno({ modos: { 'prueba-niveles': NIVELES }, nombre: 'Prueba niveles' });
  historiaSensible(E);
  conPlanCerrado(E, 's-t7b');
  const codex = { codex: true };
  const nd = 'no disponible en Codex';
  const v = validators(E, 's-t7b', codex).j;
  assert.deepEqual(v.validador, { agente: 'tycon-story-validator', disponible: nd });
  const l = v.lanzamientos.find((x) => x.agente === M.STORY_REVIEWER);
  assert.deepEqual([l.disponible, l.effort], [nd, undefined], JSON.stringify(l));
  const h = revisionDeLaHistoria(E, 's-t7b', codex).j;
  assert.deepEqual([h.disponible, h.effort], [nd, undefined], JSON.stringify(h));
  const g = gate(E, 's-t7b', codex).j;
  assert.deepEqual([g.disponible, g.effort], [nd, undefined], JSON.stringify(g));
  // la revisión del plan: en su salida y en un renglón, y nunca en lo que recibe el pase
  const plan = (o, texto, en) => {
    const p = revisionDelPlan(E, 's-t7b', o);
    assert.equal(p.r.status, 0, p.r.stderr);
    assert.equal(p.j.disponible, texto);
    assert.ok(!('disponible' in p.j.args) && !('disponible' in JSON.parse(fs.readFileSync(p.j.argsFile, 'utf8'))), 'el pase no lo recibe');
    assert.ok(p.r.stderr.split('\n').includes(`ℹ️  Revisión del plan: ${en} no se puede elegir el modelo ni el esfuerzo que pide el modo. Sale igual, con el modelo de siempre (opus).`), p.r.stderr);
  };
  plan(codex, nd, 'en Codex');
  const cursor = { env: { TYCON_MODEL_PROVIDER: 'cursor' } };
  plan(cursor, 'no disponible en Cursor', 'en Cursor');
  const a = advisors(E, 's-t7b', cursor).j;
  assert.equal(a.disponible, 'no disponible en Cursor');
  assert.equal(a.reviewer_models, undefined, 'los revisores salen como hoy');
  // en Claude Code se puede fijar: ni el campo ni el renglón
  const c = revisionDelPlan(E, 's-t7b');
  assert.equal(c.j.disponible, undefined);
  assert.doesNotMatch(c.r.stderr, /no se puede elegir/);
});

test('T7c StepRunners_NoDisponible_CambioSinHistoria @story-9.13 @ac-7: la revisión del plan de un camino corto también lo dice, y el pase no lo recibe', () => {
  const E = MR.entorno({ modos: { 'prueba-niveles': NIVELES }, nombre: 'Prueba niveles' });
  assert.equal(E.arrancar('s-t7c').status, 0);
  const modo = E.leer('s-t7c').workMode;
  // el camino corto con su modo y su plan, como lo lee storyless-plan.js; la sesión que lanza no tiene corrida
  const sh = { numero: '1', repo: E.dir, modo, firma: '2020-01-01T00:00:00.000Z', motivo: 'prueba', plan: { file: path.join(E.casa, 'plan', 'plan.md'), texto: '# Plan\n', runDir: path.join(E.casa, 'plan') } };
  const preparar = (o) => {
    const r = spawnSync(process.execPath, ['-e', `const L = ${JSON.stringify(path.join(MR.SCRIPTS, 'lib'))};
      require(L + '/storyless-plan.js').planParaRevisar = () => (${JSON.stringify(sh)});
      process.stdout.write(JSON.stringify(require(L + '/plan-review.js').preparar({ lanza: 's-carril', estado: ${JSON.stringify(E.estado())} })));`],
    { encoding: 'utf8', env: E.env('s-carril', o), cwd: E.dir });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const enCodex = preparar({ codex: true });
  assert.deepEqual([enCodex.sinHistoria, enCodex.disponible, enCodex.args.model], [true, 'no disponible en Codex', 'opus'], JSON.stringify(enCodex));
  assert.ok(!('disponible' in enCodex.args) && !('effort' in enCodex.args));
  const enClaude = preparar({});
  assert.deepEqual([enClaude.disponible, enClaude.args.model, enClaude.args.effort], [undefined, 'opus', 'high']);
});

test('T8b StepRunners_AvisosDelTechoYDelMaximo_UnaVezPorCorrida @story-9.13 @ac-8 @ac-9: la revisión de la historia y la del plan no repiten lo ya dicho', () => {
  const alto = { level: 'strong', effort: 'high' };
  const maximo = { level: 'max', effort: 'max' };
  const pasos = (x) => ({ 'validate-story': x, 'plan-review': x, reviewers: { level: 'balanced', effort: x.effort } });
  const dichos = ({ r, j }) => [...(j.models_warnings || []), ...(j.avisos || []), ...r.stderr.split('\n').filter((l) => /⚠️/.test(l)).map((l) => l.replace(/^⚠️\s+(revisión del plan: )?/, ''))];
  const h = revisionDeLaHistoria;
  const p = revisionDelPlan;
  // cada comando que avisa va primero en uno: `validators` consulta por dentro el portón de la historia, que no muestra
  // sus avisos y no los puede dar por dichos
  for (const orden of [[h, validators, h, p, p, advisors], [validators, h, p], [p, validators]]) {
    for (const [nombre, cambios, models, cuentas] of [
      ['el máximo sin pedido', pasos(maximo), null, [[/nivel máximo/, 1], [/esfuerzo máximo/, 1]]],
      // el techo de modelo da un aviso por paso, que nombra el suyo; el de esfuerzo, uno solo
      ['el techo', pasos(alto), { mandatory_ceiling: true, ceiling: 'sonnet', effort_ceiling: 'medium' }, [[/techo de esfuerzo/, 1], [/Revisar el plan en opus/, 1], [/Validar la historia en opus/, 1]]],
    ]) {
      const E = MR.entorno({ modos: { 'prueba-avisos': MR.modo('new-feature', 'prueba-avisos', 'Prueba avisos', cambios) }, nombre: 'Prueba avisos' });
      const o = models ? { env: conOrganizacion(E, models) } : {};
      historiaSensible(E);
      conPlanCerrado(E, 's-t8b');
      const todos = orden.flatMap((paso) => dichos(paso(E, 's-t8b', o)));
      for (const [re, n] of cuentas) assert.equal(todos.filter((x) => re.test(x)).length, n, `${nombre}, ${re}: ${JSON.stringify(todos, null, 1)}`);
      assert.equal(new Set(todos).size, todos.length, `${nombre}: ninguno sale dos veces: ${JSON.stringify(todos, null, 1)}`);
    }
  }
});

test('T8c StepRunners_AvisosDeOtraSesion_NoTocanSuMarcador @story-9.13 @ac-8: la revisión del plan de otra sesión respeta lo ya avisado y no escribe en ningún marcador', () => {
  const E = MR.entorno({ modos: { 'prueba-avisos': MR.modo('new-feature', 'prueba-avisos', 'Prueba avisos', { 'plan-review': { level: 'max', effort: 'high' } }) }, nombre: 'Prueba avisos' });
  assert.equal(E.arrancar('s-trabaja').status, 0);
  const ajena = E.leer('s-trabaja');
  const lanzar = () => spawnSync(process.execPath, ['-e', `const PR = require(${JSON.stringify(path.join(MR.SCRIPTS, 'lib', 'plan-review.js'))});
    process.stdout.write(JSON.stringify(PR.modeloDeLaRevision(JSON.parse(require('fs').readFileSync(${JSON.stringify(E.activo('s-trabaja'))}, 'utf8')))));`],
  { encoding: 'utf8', env: E.env('s-lanza'), cwd: E.dir });
  // la que lanza tiene su propia corrida: de otra historia, o de la misma abierta en otro momento
  for (const propia of [{ storyId: '8.8' }, { startedAt: '2020-01-01T00:00:00.000Z' }]) {
    E.escribir('s-lanza', { ...ajena, sessionId: 's-lanza', modelsWarned: ['mode:otra'], ...propia });
    const antes = ['s-trabaja', 's-lanza'].map((s) => fs.readFileSync(E.activo(s), 'utf8'));
    const r = lanzar();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).model, 'opus');
    assert.match(r.stderr, /nivel máximo/, 'lo que la otra no dijo todavía se dice');
    assert.deepEqual(['s-trabaja', 's-lanza'].map((s) => fs.readFileSync(E.activo(s), 'utf8')), antes, `ningún marcador cambió (${JSON.stringify(propia)})`);
  }
  E.escribir('s-trabaja', { ...ajena, modelsWarned: ['mode:level-max'] });
  assert.doesNotMatch(lanzar().stderr, /nivel máximo/, 'lo que la otra ya dijo no se repite');
});

test('T10b StepRunners_LanzamientosDeLaHistoriaYDelPlan_QuedanAnotados @story-9.13 @ac-10', () => {
  const E = MR.entorno({ modos: { 'prueba-niveles': NIVELES }, nombre: 'Prueba niveles' });
  historiaSensible(E);
  conPlanCerrado(E, 's-t10c');
  validators(E, 's-t10c');
  assert.equal(revisionDelPlan(E, 's-t10c').r.status, 0);
  const fila10 = (paso, agente, resto) => ({ paso, agente, herramienta: 'claude', disponible: true, ...resto });
  const sinHora = () => lanzamientos(E, 's-t10c').map(({ ts, ...r }) => { assert.ok(Number.isFinite(Date.parse(ts)), ts); return r; });
  const bajo = { nivel: 'economy', nivel_pedido: 'economy', modelo: 'haiku', esfuerzo_pedido: 'low', esfuerzo_lanzado: 'low' };
  assert.deepEqual(sinHora(), [
    fila10('validate-story', 'tycon-story-validator', bajo),
    fila10('validate-story', M.STORY_REVIEWER, bajo),
    fila10('plan-review', 'adversarial-verify', { nivel: 'strong', nivel_pedido: 'strong', modelo: 'opus', esfuerzo_pedido: 'high', esfuerzo_lanzado: 'high' }),
  ]);
  // donde no se deja fijar, el renglón queda igual y lo dice
  assert.equal(revisionDelPlan(E, 's-t10c', { codex: true }).r.status, 0);
  assert.deepEqual(sinHora().pop(), { paso: 'plan-review', agente: 'adversarial-verify', herramienta: 'codex', nivel: null, nivel_pedido: null, modelo: null,
    esfuerzo_pedido: null, esfuerzo_lanzado: null, disponible: 'no disponible en Codex' });
});
