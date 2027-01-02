#!/usr/bin/env node
'use strict';
// rule-check.test.js — qué regla pide cada control (lib/rule-check.js, @story-9.9, tanda b, versión corta): lo de hoy
// sigue decidiendo y la regla le pone nombre; lo que los detectores ven de más va aparte y nunca suma; lo que suma una
// regla queda en `workMode.sumados` y en `pasos`, y un cambio de modo no lo pierde ni lo duplica.
//
// stable-data: sin red; cada prueba arma su repo, su historia y su casa en temporales. El repo del arnés sólo se lee.
// Correr: node --test skills/tycon-pipeline/scripts/tests/rule-check.test.js < /dev/null

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

// la casa de prueba, antes de cargar el arnés: el estado (gates.log, los registros) se escribe ahí y nunca en la casa real
const LAB = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'lab-home.js')).casaDePrueba('rule-check');
for (const k of Object.keys(process.env)) if (!(k in LAB.env)) delete process.env[k];
Object.assign(process.env, LAB.env);
for (const v of ['TYCON_PRODUCTION_AUTOINSTALL', 'TYCON_GUARD_AUTO_UPDATE', 'TYCON_WORKTREE_SWEEP', 'TYCON_STUCK_PR_NOTICE', 'TYCON_OFFICE_LINK']) process.env[v] = '0';

const test = require('node:test');
const assert = require('node:assert/strict');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const RC = require(path.join(SCRIPTS, 'lib', 'rule-check.js'));
const RM = require(path.join(SCRIPTS, 'lib', 'run-mode.js'));
const S = require(path.join(SCRIPTS, 'lib', 'steps.js'));
const RBC = require(path.join(SCRIPTS, 'lib', 'risk-by-content.js'));
const PR = require(path.join(SCRIPTS, 'lib', 'pipeline-risk.js'));
const RP = require(path.join(SCRIPTS, 'lib', 'risk-paths.js'));
const WM = require(path.join(RAIZ, 'scripts', 'lib', 'work-modes.js'));
const WR = require(path.join(RAIZ, 'scripts', 'lib', 'work-rules.js'));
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
const pasosDe = (id) => WM.stepsOf(WM.FACTORY_MODES.find((m) => m.id === id));
const sinRegistro = () => {};

/** Un repo con su historia (`declara`: las rutas de files_to_modify; `arriba`: renglones del frontmatter) y sus archivos. */
function repo({ declara = [], arriba = [], archivos = {}, yaml = null } = {}) {
  const dir = tmp('rc-repo-');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Dev Uno');
  git(dir, 'config', 'user.email', 'dev@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  const escribir = (rel, txt) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), txt); };
  escribir('specs/story-1.1-prueba.md', ['---', 'story: "1.1"', 'title: "prueba"', 'status: ready-for-dev', ...arriba,
    ...(declara.length ? ['files_to_modify:', ...declara.map((f) => `  - ${f}`)] : []), '---', '# Story 1.1', ''].join('\n'));
  escribir('README.md', '# prueba\n');
  if (yaml) escribir('.tycon/advisors.yaml', yaml);
  for (const [rel, txt] of Object.entries(archivos)) escribir(rel, txt);
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  return { dir, story: path.join(dir, 'specs', 'story-1.1-prueba.md') };
}

/** El marcador de una corrida con el modo de fábrica `id`. */
function marcador(id, { repoPath = null, storyPath = null, extra = {} } = {}) {
  const copia = JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === id)));
  const wm = RM.workModeOf({ copia, modo: id, nombre: copia.name, huella_modo: crypto.createHash('sha256').update(id).digest('hex'), tanda: null });
  return { storyId: '1.1', stepScheme: S.SCHEME, stepsCompleted: ['start'], repoPath, storyPath, workMode: wm,
    stepsPending: wm.pasos.filter((p) => !S.byId(p).flag && p !== 'start'), ...extra };
}

test('T14 RuleCheck_SumaSoloLoQueFalta @story-9.9 @ac-14', () => {
  const R = repo({ declara: ['db/migrations/0042-alta.sql'] });
  const fn = RC.evaluate({ story: R.story, repo: R.dir, pasos: pasosDe('new-feature') });
  assert.deepEqual(fn.hits.map((h) => [h.regla, h.archivo]), [['base-de-datos', 'db/migrations/0042-alta.sql']]);
  assert.deepEqual(fn.adds, ['human-plan'], 'Funcionalidad nueva ya tiene revisores y pase: sólo el plan de una persona');
  const mejora = RC.evaluate({ story: R.story, repo: R.dir, pasos: pasosDe('improvement') });
  assert.deepEqual(mejora.adds, ['adversarial-pass', 'human-plan'], 'Mejora no tiene el pase');
  const chico = RC.evaluate({ story: R.story, repo: R.dir, pasos: pasosDe('small-change') });
  assert.deepEqual(chico.adds, ['reviewers', 'adversarial-pass']);
  assert.deepEqual(chico.noAplica, [{ control: 'human-plan', motivo: 'no aplica: el modo no tiene plan' }]);
});

test('T15 RuleCheck_PlanSinPlan_NoAplica @story-9.9 @ac-15', () => {
  const R = repo({ declara: ['src/payment/Cobro.cs'] });
  const r = RC.evaluate({ story: R.story, repo: R.dir, pasos: pasosDe('urgent') });
  assert.deepEqual(r.hits.map((h) => h.regla), ['pagos']);
  assert.ok(!r.adds.includes('human-plan'), 'el plan no se pide después');
  assert.equal(r.noAplica[0].control, 'human-plan');
});

test('T17 RuleCheck_NoPudeSaber_Suma @story-9.9 @ac-17', () => {
  const R = repo();
  const r = RC.evaluate({ story: path.join(R.dir, 'specs', 'no-esta.md'), repo: R.dir, pasos: pasosDe('improvement') });
  assert.equal(r.hoy.rule, 'no-pude-saber');
  assert.deepEqual([r.hits[0].regla, r.hits[0].nombre], [null, 'no medido']);
  assert.equal(r.unmeasured.length, 1);
  assert.deepEqual(r.adds, ['adversarial-pass', 'human-plan'], 'sin medir no hay verde');
  assert.match(RC.renglon(r.hits[0], ['adversarial-pass']), /^pase: no medido \(no pude leer la story/);
});

test('T21 RuleCheck_HistoriaDeclara_Tema @story-9.9 @ac-21', () => {
  const casos = [
    [['riesgo_alto_por: [plata, dependencia-nueva]'], ['pagos', 'dependencias']],
    [['sensible: produccion'], ['produccion']],
    [['riesgo_alto_por: [clientes]'], ['declarada']],
    [['sensible: seguridad'], ['permisos']],
    [['sensible:', '  - personas', '  - plata'], ['declarada', 'pagos']],
  ];
  for (const [arriba, reglas] of casos) {
    const R = repo({ arriba, declara: ['README.md'] });
    const r = RC.evaluate({ story: R.story, repo: R.dir, pasos: pasosDe('new-feature') });
    assert.deepEqual(r.hits.map((h) => h.regla), reglas, arriba.join(' '));
    assert.ok(r.hits.every((h) => h.archivo === null), 'lo declarado no tiene archivo');
  }
});

test('T27 RuleCheck_SombraDelRiesgo_MideConModo @story-9.9 @ac-27', () => {
  const R = repo({ declara: ['src/auth/Login.cs'], archivos: { 'src/auth/Login.cs': 'class Login {}\n' } });
  const original = RBC.pedirJuicio;
  const pedidos = [];
  RBC.pedirJuicio = (p) => { pedidos.push(p); };
  try {
    const conModo = RC.evaluate({ story: R.story, repo: R.dir, pasos: pasosDe('improvement') });
    const deHoy = PR.computeDelicate({ story: R.story, repo: R.dir, planText: '' });
    assert.deepEqual(pedidos.map((p) => p.origen), ['historia', 'historia'], 'el juicio en sombra se pide una vez por medición, con su origen de hoy');
    assert.equal(conModo.hoy.value, deHoy.value);
    assert.deepEqual(conModo.hits.map((h) => h.regla), ['permisos']);
  } finally { RBC.pedirJuicio = original; }
});

test('T30 RuleCheck_NombraElMotivoDeHoy @story-9.9', () => {
  const R = repo();
  const casos = {
    'rutas-sensibles': { file: 'src/secret/Clave.cs' }, 'superficie-compartida': { file: 'src/Plugins/A.cs', reason: 'superficie-compartida: src/Plugins/A.cs (src/Plugins/**)' },
    produccion: { file: '.tycon/production.json' }, 'porton-instalador-migracion': { file: 'scripts/setup/x.sh' }, controles: { file: 'scripts/lib/signatures.js' },
    dependencias: { reason: 'dependencias: package.json (archivo de dependencias)' }, concurrencia: { reason: 'concurrencia: src/W.cs usa hilos, colas, candados o servicios de fondo (SemaphoreSlim)' },
    'riesgo-alto-por': { reason: 'riesgo-alto-por: la historia declara riesgo_alto_por: alcance' }, sensible: { reason: 'sensible: la story declara sensible: clientes' },
    'no-pude-saber': { reason: 'no pude saber: algo' },
  };
  assert.deepEqual(Object.keys(casos).sort(), [...RC.MOTIVOS].sort(), 'cada motivo de hoy tiene su caso');
  for (const [rule, x] of Object.entries(casos)) {
    const hits = RC.nombrar({ value: true, rule, file: x.file || null, reason: x.reason || `${rule}: ${x.file}` }, { repo: R.dir });
    assert.ok(hits.length, rule);
    for (const h of hits) {
      if (rule === 'no-pude-saber') { assert.equal(h.regla, null); continue; }
      assert.ok(WR.FACTORY_IDS.includes(h.regla) || /^superficie-/.test(h.regla), `${rule} → ${h.regla}`);
    }
  }
  assert.equal(RC.nombrar({ value: true, rule: 'porton-instalador-migracion', file: 'db/0042.sql', reason: 'x' })[0].regla, 'base-de-datos');
  assert.equal(RC.nombrar({ value: true, rule: 'porton-instalador-migracion', file: 'src/a.cs', reason: 'porton-instalador-migracion: src/a.cs empieza a nombrar db/x.sql: lo puede instalar' })[0].regla, 'base-de-datos');
  assert.equal(RC.nombrar({ value: false, rule: null, reason: 'ninguna' }).length, 0);
});

test('T32 RuleCheck_ArchivoDeBloqueo_SombraEnLosDosModos @story-9.9', () => {
  const R = repo({ declara: ['package-lock.json'], archivos: { 'package-lock.json': '{}\n', 'package.json': '{}\n' } });
  for (const r of [RC.evaluate({ story: R.story, repo: R.dir, pasos: pasosDe('improvement') }),
    RC.evaluate({ repo: R.dir, files: ['package-lock.json'], pasos: pasosDe('small-change') })]) {
    assert.deepEqual([r.hits, r.adds], [[], []], 'el archivo de bloqueo no suma');
    assert.deepEqual(r.sombra.map((s) => [s.regla, s.archivo]), [['dependencias', 'package-lock.json']]);
  }
  const conManifiesto = repo({ declara: ['package.json'], archivos: { 'package.json': '{}\n' } });
  assert.deepEqual(RC.evaluate({ story: conManifiesto.story, repo: conManifiesto.dir, pasos: pasosDe('new-feature') }).hits.map((h) => h.regla), ['dependencias']);
});

test('T33 RuleCheck_SinHistoria_ConcurrenciaEnSombra @story-9.9', () => {
  const R = repo({ archivos: { 'src/Worker.cs': 'class W { SemaphoreSlim s = new SemaphoreSlim(1); }\n' } });
  const r = RC.evaluate({ repo: R.dir, files: ['src/Worker.cs'], pasos: pasosDe('small-change') });
  assert.deepEqual([r.hits, r.adds], [[], []]);
  assert.deepEqual(r.sombra.map((s) => s.regla), ['concurrencia']);
});

test('T34 RuleCheck_SinHistoria_ControlesNoGraves_EnSombra @story-9.9', () => {
  const f = 'scripts/tools/coordination.js';
  assert.equal(RP.esControlGrave(f), false, 'el caso es un control que no es grave');
  const r = RC.evaluate({ repo: RAIZ, files: [f], pasos: pasosDe('small-change') });
  assert.deepEqual(r.hits, [], 'el camino corto de hoy no lo pide');
  assert.ok(r.sombra.some((s) => s.regla === 'controles-del-arnes' && s.archivo === f));
});

test('T35 RuleCheck_PermisosPorRuta_MarcaSinCubrir @story-9.9', () => {
  const R = repo({ declara: ['src/auth/Login.cs'], archivos: { 'src/App.csproj': '<Project />\n' } });
  const r = RC.evaluate({ story: R.story, repo: R.dir, pasos: pasosDe('new-feature') });
  assert.deepEqual(r.hits.map((h) => [h.regla, h.tema]), [['permisos', 'permissions']]);
});

test('T36 RuleCheck_SuperficieCompartida_SinConvertir @story-9.9', () => {
  const R = repo({ declara: ['src/Plugins/A.cs'], yaml: 'deep_review_always_paths:\n  - src/Plugins/**\n' });
  const r = RC.evaluate({ story: R.story, repo: R.dir, pasos: pasosDe('improvement') });
  assert.equal(r.hits.length, 1);
  assert.match(r.hits[0].regla, /^superficie-rc-repo-/);
  assert.deepEqual([r.hits[0].tema, r.hits[0].adds], ['folder', ['reviewers', 'adversarial-pass', 'human-plan']]);
});

test('T37 RuleCheck_IgualQueHoy_Arreglos @story-9.9', () => {
  const R = repo({ archivos: { 'src/Worker.cs': 'class W { Thread t; }\n', 'db/migrations/0001.sql': 'select 1;\n', 'src/a.cs': 'class A {}\n' } });
  const listas = [['src/a.cs'], ['db/migrations/0001.sql'], ['src/auth/Login.cs'], ['.tycon/production.json'], ['package-lock.json'], ['src/Worker.cs'], ['scripts/setup/x.sh']];
  for (const files of listas) {
    const hoy = RP.riesgoDeArchivos(files, { repo: R.dir, carril: 'corto' });
    const r = RC.evaluate({ repo: R.dir, files, pasos: pasosDe('small-change') });
    assert.equal(r.hits.length > 0, hoy.value, `sin historia, ${files}`);
    assert.deepEqual(r.adds, hoy.value ? ['reviewers', 'adversarial-pass'] : [], `pide lo mismo que hoy: ${files}`);
    const conHistoria = repo({ declara: files, archivos: { 'src/Worker.cs': 'class W { Thread t; }\n' } });
    const delicada = PR.computeDelicate({ story: conHistoria.story, repo: conHistoria.dir, planText: '' });
    const fn = RC.evaluate({ story: conHistoria.story, repo: conHistoria.dir, pasos: pasosDe('new-feature') });
    assert.equal(fn.hits.length > 0, delicada.value, `con historia, ${files}`);
    assert.deepEqual(fn.adds, delicada.value ? ['human-plan'] : [], `Funcionalidad nueva pide lo de hoy: ${files}`);
  }
});

test('T38 RuleCheck_Sumar_SoloLoDeHoy_LaSombraNunca @story-9.9 @ac-18', () => {
  const R = repo({ declara: ['db/migrations/0042-alta.sql', 'package-lock.json'], archivos: { 'package-lock.json': '{}\n' } });
  const res = RC.evaluate({ story: R.story, repo: R.dir, pasos: pasosDe('improvement') });
  assert.deepEqual(res.sombra.map((s) => s.regla), [], 'la base ya pide todo: lo del archivo de bloqueo no es de más');
  const chico = repo({ declara: ['package-lock.json'], archivos: { 'package-lock.json': '{}\n' } });
  const soloSombra = RC.evaluate({ story: chico.story, repo: chico.dir, pasos: pasosDe('improvement') });
  assert.equal(soloSombra.sombra.length, 1);
  const m = marcador('improvement', { repoPath: chico.dir, storyPath: chico.story });
  assert.equal(RC.sumar(m, soloSombra, { log: sinRegistro }), m, 'lo de más no suma ni un paso');
  const anotado = [];
  const s = RC.sumar(marcador('improvement', { repoPath: R.dir, storyPath: R.story }), res, { log: (x) => anotado.push(x), step: 'start' });
  assert.deepEqual(s.workMode.sumados.map((x) => [x.paso, x.regla, x.archivo]), [['adversarial-pass', 'base-de-datos', 'db/migrations/0042-alta.sql']]);
  assert.ok(s.workMode.pasos.includes('adversarial-pass'));
  assert.ok(!s.stepsPending.includes('adversarial-pass'), 'el pase es de bandera: lo pide su freno, no la lista de pendientes');
  assert.deepEqual(anotado.map((x) => [x.name, x.regla, x.renglon]), [['rule-added', 'base-de-datos', 'pase: lo pide la regla Base de datos, por db/migrations/0042-alta.sql']]);
  assert.deepEqual(RC.renglones(s), [{ paso: 'adversarial-pass', regla: 'base-de-datos', archivo: 'db/migrations/0042-alta.sql', texto: 'pase: lo pide la regla Base de datos, por db/migrations/0042-alta.sql' }]);
  assert.equal(RC.sumar(s, res, { log: sinRegistro }), s, 'sumar dos veces no duplica');
});

// 🔴 Falla con: al volver a una versión anterior, que rearma los pasos desde el modo y conserva sólo `nucleo`, lo que
//    sumó una regla se apaga; o el núcleo pisa `nucleo` y pierde lo sumado.
test('T54 RuleCheck_LoSumado_SobreviveALaVersionAnterior @story-9.9 @ac-18', () => {
  const R = repo({ declara: ['db/migrations/0042-alta.sql'] });
  const chico = marcador('small-change', { repoPath: R.dir, storyPath: R.story });
  const s = RC.sumar(chico, RC.evaluate({ story: R.story, repo: R.dir, pasos: chico.workMode.pasos }), { log: sinRegistro, step: 'start' });
  assert.deepEqual(s.workMode.nucleo, ['reviewers', 'findings', 'adversarial-pass'], 'lo sumado también vive en nucleo');
  // la corrida la lee el run-mode.js de v2026.12.27.3 de verdad, sacado de git. Sin ese commit en el clon, rojo: no medido
  const VIEJA = '2fb021835562c3b07be5c63a81b1d65d258e848e';
  const hay = spawnSync('git', ['-C', RAIZ, 'cat-file', '-e', `${VIEJA}^{commit}`], { encoding: 'utf8', env: sinGitDelPadre() });
  assert.equal(hay.status, 0, `NO MEDIDO: el commit ${VIEJA} (v2026.12.27.3) no está en la historia de este clon`);
  const arbol = tmp('rc-vieja-');
  const tar = spawnSync('git', ['-C', RAIZ, 'archive', VIEJA, 'scripts/lib', 'scripts/setup', 'skills/tycon-pipeline/scripts/lib'], { env: sinGitDelPadre(), maxBuffer: 1 << 30 });
  assert.equal(tar.status, 0, String(tar.stderr));
  const x = spawnSync('tar', ['-x'], { cwd: arbol, input: tar.stdout }); // sin `-C`: el tar de Git no abre `C:\…`
  assert.equal(x.status, 0, String(x.stderr));
  const RMV = require(path.join(arbol, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'run-mode.js'));
  const WMCV = require(path.join(arbol, 'scripts', 'lib', 'work-mode-choice.js'));
  const WMCN = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
  const copia = JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === 'small-change')));
  const registro = () => ({ aceptados: [{ modo: 'small-change', nombre: copia.name, huella_modo: 'h-chica', tanda: null, cambio: 'main', copia }] });
  const [leerV, leerN] = [WMCV.read, WMCN.read];
  try {
    WMCV.read = registro;
    WMCN.read = registro;
    // el viaje entero, con un `next` en cada versión (lo que corre `pipeline.js next`: sync, y el núcleo tras las pruebas)
    const next = (M, m) => M.nucleo(M.sync(m, { log: sinRegistro }).marker, { log: sinRegistro, step: 'pipeline.js next' });
    // «Preparar» ya cerrado y el pase lanzado sin resultado: el freno real de abrir el pedido (save-brake.js `preparado`)
    // de cada versión tiene que frenar en todo el viaje, sin esperar otro cierre
    const SBV = require(path.join(arbol, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'save-brake.js'));
    const SBN = require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
    const frenaElPedido = (B, m) => /el pase adversarial no tiene resultado/.test(((B.preparado(m)) || {}).texto || '');
    const lanzado = { stepsCompleted: ['run-tests', 'prepare-commit'], adversarial: { runId: 'wf_T54', launchedAt: '2026-12-28T10:00:00.000Z' }, adversarialPasses: [] };
    const nueva = next(RM, { ...s, ...lanzado });
    assert.ok(frenaElPedido(SBN, nueva), 'la nueva frena el pedido');
    const atras = next(RMV, nueva);
    assert.ok(frenaElPedido(SBV, atras), 'la versión anterior frena el pedido');
    // sin el paso en nucleo, la versión anterior lo dejaría salir: la prueba muerde
    const sinNucleo = next(RMV, { ...nueva, workMode: { ...nueva.workMode, nucleo: undefined } });
    assert.ok(!frenaElPedido(SBV, sinNucleo), 'sin nucleo, la versión anterior no lo frenaba');
    for (const paso of ['reviewers', 'findings', 'adversarial-pass']) assert.ok(atras.workMode.pasos.includes(paso), `la versión anterior sigue pidiendo ${paso}`);
    for (const paso of ['reviewers', 'findings']) assert.ok(atras.stepsPending.includes(paso), `${paso} sigue pendiente`);
    assert.equal(atras.workMode.sumados, undefined, 'la versión anterior no conoce sumados');
    // el núcleo de la versión anterior ve los revisores y no pisa `nucleo`
    assert.equal(RMV.addCore(atras, [{ id: 'borra-datos', strength: 'strong', repo: R.dir, file: 'db/x.sql' }], { log: sinRegistro }), atras);
    // y al adelantar otra vez, también
    const adelante = next(RM, atras);
    for (const paso of ['reviewers', 'findings', 'adversarial-pass']) assert.ok(adelante.workMode.pasos.includes(paso), `al adelantar sigue pidiendo ${paso}`);
    assert.ok(frenaElPedido(SBN, adelante), 'al volver a la nueva frena el pedido, sin esperar otro cierre');
    // sin su renglón, el motivo no se inventa
    assert.deepEqual(RC.renglones(adelante).map((x) => [x.paso, x.regla, x.texto]), [
      ['reviewers', null, 'revisores: sumado antes en la corrida; no se sabe qué lo pidió'],
      ['adversarial-pass', null, 'pase: sumado antes en la corrida; no se sabe qué lo pidió']]);
    // la regla sigue aplicando: al cerrar el paso vuelve a quedar anotada, sin repetir pasos
    const anotado = RC.alCerrar(adelante, { paso: 'start', log: sinRegistro });
    assert.deepEqual(anotado.workMode.sumados.map((x) => [x.paso, x.regla]), [['reviewers', 'base-de-datos'], ['findings', 'base-de-datos'], ['adversarial-pass', 'base-de-datos']]);
    assert.deepEqual(RC.renglones(anotado).map((x) => x.regla), ['base-de-datos', 'base-de-datos', 'base-de-datos']);
    for (const p of ['reviewers', 'findings', 'adversarial-pass']) assert.equal(anotado.workMode.pasos.filter((x) => x === p).length, 1, `${p} una sola vez`);
    // al cerrar «Preparar» (la misma llamada que hace marker-complete-step.js), sobre el diff real de la corrida: la
    // regla vuelve con su archivo, y el freno del pedido sigue frenando
    const base = git(R.dir, 'rev-parse', 'HEAD');
    fs.mkdirSync(path.join(R.dir, 'db', 'migrations'), { recursive: true });
    fs.writeFileSync(path.join(R.dir, 'db', 'migrations', '0042-alta.sql'), 'insert into t values (1);\n');
    const preparar = RC.alCerrar({ ...adelante, baseSha: base }, { paso: 'prepare-commit', log: sinRegistro });
    assert.deepEqual(preparar.workMode.sumados.map((x) => [x.paso, x.regla, x.archivo]), [['reviewers', 'base-de-datos', 'db/migrations/0042-alta.sql'],
      ['findings', 'base-de-datos', 'db/migrations/0042-alta.sql'], ['adversarial-pass', 'base-de-datos', 'db/migrations/0042-alta.sql']]);
    assert.ok(RC.renglones(preparar).every((x) => x.regla === 'base-de-datos'), 'ningún «no se sabe» después de medir «Preparar»');
    assert.ok(frenaElPedido(SBN, preparar), 'con la regla anotada, el pedido sigue esperando el pase');
    // la regla ya no aplica (la historia no declara la migración): el pase sigue, y el motivo sigue sin inventarse
    const sinRegla = repo({ declara: ['src/x.js'] });
    const otra = RC.alCerrar({ ...adelante, repoPath: sinRegla.dir, storyPath: sinRegla.story }, { paso: 'start', log: sinRegistro });
    assert.ok(otra.workMode.pasos.includes('adversarial-pass'), 'el pase no se apaga');
    assert.ok(RC.renglones(otra).every((x) => x.regla === null), JSON.stringify(RC.renglones(otra)));
  } finally { WMCV.read = leerV; WMCN.read = leerN; }
  // el núcleo une, no reemplaza: un modo con revisores apagados al que una regla le sumó sólo el pase
  const soloPase = { ...chico, workMode: { ...chico.workMode, nucleo: ['adversarial-pass'], pasos: [...chico.workMode.pasos, 'adversarial-pass'] } };
  const conNucleo = RM.addCore(soloPase, [{ id: 'borra-datos', strength: 'strong', repo: R.dir, file: 'db/x.sql' }], { log: sinRegistro });
  assert.deepEqual(conNucleo.workMode.nucleo, ['adversarial-pass', 'reviewers', 'findings']);
  // y una segunda regla une con lo que ya había
  assert.deepEqual(RC.sumar(s, RC.evaluate({ story: R.story, repo: R.dir, pasos: s.workMode.pasos }), { log: sinRegistro }).workMode.nucleo, s.workMode.nucleo);
});

test('T39 RuleCheck_CambioDeModo_NoPierdeNiDuplica @story-9.9 @ac-18', () => {
  const R = repo({ declara: ['db/migrations/0042-alta.sql'] });
  const chico = marcador('small-change', { repoPath: R.dir, storyPath: R.story });
  const s = RC.sumar(chico, RC.evaluate({ story: R.story, repo: R.dir, pasos: chico.workMode.pasos }), { log: sinRegistro, step: 'start' });
  assert.deepEqual(s.workMode.sumados.map((x) => x.paso), ['reviewers', 'findings', 'adversarial-pass']);
  assert.ok(s.stepsPending.includes('reviewers') && s.stepsPending.includes('findings'));
  // el núcleo (run-mode.js addCore) ve los revisores ya sumados y no los repite
  const conNucleo = RM.addCore(s, [{ id: 'borra-datos', strength: 'strong', repo: R.dir, file: 'db/x.sql' }], { log: sinRegistro });
  assert.equal(conNucleo, s);
  // la persona cambia de modo a mitad: `sync` relee el registro y conserva lo sumado, sin repetir pasos
  const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
  const original = WMC.read;
  const registro = (id, huella) => {
    const copia = JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((x) => x.id === id)));
    return { aceptados: [{ modo: id, nombre: copia.name, huella_modo: huella, tanda: null, cambio: 'main', copia }] };
  };
  try {
    WMC.read = () => registro('new-feature', 'h-nueva');
    const aNueva = RM.sync(s, { log: sinRegistro }).marker;
    assert.equal(aNueva.workMode.id, 'new-feature');
    assert.deepEqual(aNueva.workMode.sumados, s.workMode.sumados, 'lo sumado no se pierde callado');
    for (const p of ['reviewers', 'findings', 'adversarial-pass']) assert.equal(aNueva.workMode.pasos.filter((x) => x === p).length, 1, `${p} una sola vez`);
    WMC.read = () => registro('small-change', 'h-chica-otra');
    const deVuelta = RM.sync(aNueva, { log: sinRegistro }).marker;
    for (const p of ['reviewers', 'findings', 'adversarial-pass']) assert.ok(deVuelta.workMode.pasos.includes(p), `de vuelta en Cambio chico, ${p} sigue`);
    for (const p of ['reviewers', 'findings']) assert.ok(deVuelta.stepsPending.includes(p), `${p} sigue pendiente`);
  } finally { WMC.read = original; }
  // sin registro en la rama, la corrida vuelve a los pasos de hoy (todos): tampoco se pierde nada
  const rehecho = RM.sync(s, { log: sinRegistro }).marker;
  assert.ok(!rehecho.workMode);
  for (const p of ['reviewers', 'findings']) assert.ok(rehecho.stepsPending.includes(p), `${p} sigue pendiente`);
});

test('T40 RuleCheck_Delicada_NombraLaRegla @story-9.9 @ac-19', () => {
  const R = repo({ declara: ['db/migrations/0042-alta.sql'] });
  const args = { story: R.story, repo: R.dir, planText: '' };
  const hoy = PR.computeDelicate(args);
  assert.deepEqual(RC.delicada({ storyId: '1.1' }, args), hoy, 'sin modo, tal cual');
  const conModo = RC.delicada(marcador('improvement'), args);
  assert.equal(conModo.value, hoy.value);
  assert.equal(conModo.rule, hoy.rule);
  assert.equal(conModo.reason, 'el plan lo aprueba una persona: lo pide la regla Base de datos, por db/migrations/0042-alta.sql');
});

test('T41 RuleCheck_AlCerrar_DiffRealYSinBase @story-9.9 @ac-18 @ac-19', () => {
  const R = repo({ declara: ['README.md'] });
  const base = git(R.dir, 'rev-parse', 'HEAD');
  fs.mkdirSync(path.join(R.dir, 'db'), { recursive: true });
  fs.writeFileSync(path.join(R.dir, 'db', '0042.sql'), 'insert into t values (1);\n');
  const m = marcador('improvement', { repoPath: R.dir, storyPath: R.story, extra: { baseSha: base } });
  assert.equal(RC.alCerrar(m, { paso: 'start', log: sinRegistro }), m, 'lo declarado no toca la base');
  const cerrado = RC.alCerrar(m, { paso: 'prepare-commit', log: sinRegistro });
  assert.deepEqual(cerrado.workMode.sumados.map((x) => [x.paso, x.regla, x.archivo]), [['adversarial-pass', 'base-de-datos', 'db/0042.sql']]);
  const sinBase = RC.alCerrar(marcador('improvement', { repoPath: R.dir, storyPath: R.story }), { paso: 'prepare-commit', log: sinRegistro });
  assert.deepEqual(sinBase.workMode.sumados.map((x) => [x.paso, x.regla]), [['adversarial-pass', null]]);
  assert.match(sinBase.workMode.sumados[0].texto, /no medido \(la corrida no guardó su base/);
});

test('T42 RuleCheck_AlCerrar_SubcarpetaHistoriaYPapeleo @story-9.9 @ac-18', () => {
  // la corrida en una subcarpeta del repo: el diff se lee desde la raíz y el archivo guardado se mide igual
  const R = repo({ declara: ['app/README.md'], archivos: { 'app/README.md': '# app\n' } });
  const base = git(R.dir, 'rev-parse', 'HEAD');
  fs.mkdirSync(path.join(R.dir, 'app', 'src'), { recursive: true });
  fs.writeFileSync(path.join(R.dir, 'app', 'src', 'Worker.cs'), 'using System.Threading;\nclass W { SemaphoreSlim s = new SemaphoreSlim(1); }\n');
  git(R.dir, 'add', '.');
  git(R.dir, 'commit', '-q', '-m', 'worker');
  const m = marcador('small-change', { repoPath: path.join(R.dir, 'app'), storyPath: R.story, extra: { baseSha: base } });
  const sub = RC.alCerrar(m, { paso: 'prepare-commit', log: sinRegistro });
  assert.ok(sub.workMode.sumados && sub.workMode.sumados.some((x) => x.paso === 'reviewers' && x.regla === 'concurrencia' && /Worker\.cs$/.test(x.archivo)),
    JSON.stringify(sub.workMode.sumados));

  // la propia historia y el papeleo del arnés, tocados en la corrida, no suman (aunque su nombre diga «auth» o «security»)
  const H = repo({ declara: ['README.md'] });
  const otra = path.join(H.dir, 'specs', 'story-1.2-auth-texto.md');
  fs.writeFileSync(otra, fs.readFileSync(H.story, 'utf8').replace('story: "1.1"', 'story: "1.2"'));
  git(H.dir, 'add', '.');
  git(H.dir, 'commit', '-q', '-m', 'historia');
  const baseH = git(H.dir, 'rev-parse', 'HEAD');
  fs.appendFileSync(otra, '\nUn renglón más.\n');
  fs.mkdirSync(path.join(H.dir, '.advisors', 'pipeline-runs', 'r1'), { recursive: true });
  fs.writeFileSync(path.join(H.dir, '.advisors', 'pipeline-runs', 'r1', 'security-reviewer.json'), '{}\n');
  const mh = marcador('small-change', { repoPath: H.dir, storyPath: otra, extra: { baseSha: baseH } });
  assert.equal(RC.alCerrar(mh, { paso: 'prepare-commit', log: sinRegistro }), mh, 'ni la historia ni el papeleo suman');

  // el papeleo adentro de la subcarpeta de la corrida tampoco suma
  fs.mkdirSync(path.join(R.dir, 'app', '.advisors', 'pipeline-runs', 'r1'), { recursive: true });
  fs.writeFileSync(path.join(R.dir, 'app', '.advisors', 'pipeline-runs', 'r1', 'security-reviewer.json'), '{}\n');
  const baseApp = git(R.dir, 'rev-parse', 'HEAD');
  const mApp = marcador('small-change', { repoPath: path.join(R.dir, 'app'), storyPath: R.story, extra: { baseSha: baseApp } });
  assert.equal(RC.alCerrar(mApp, { paso: 'prepare-commit', log: sinRegistro }), mApp, 'el papeleo de la subcarpeta no suma');

  // la carpeta de la corrida nombrada por un enlace: las reglas que declara el repo disparan igual
  const E = repo({ declara: ['README.md'], yaml: 'deep_review_always_paths:\n  - src/Plugins/**\n' });
  const baseE = git(E.dir, 'rev-parse', 'HEAD');
  fs.mkdirSync(path.join(E.dir, 'src', 'Plugins'), { recursive: true });
  fs.writeFileSync(path.join(E.dir, 'src', 'Plugins', 'A.cs'), 'class A {}\n');
  const enlace = path.join(tmp('rc-enlace-'), 'repo');
  // en Windows, un enlace de carpeta sin permisos de administrador es un «junction»
  fs.symlinkSync(E.dir, enlace, process.platform === 'win32' ? 'junction' : 'dir');
  const me = marcador('small-change', { repoPath: enlace, storyPath: path.join(enlace, 'specs', 'story-1.1-prueba.md'), extra: { baseSha: baseE } });
  const porEnlace = RC.alCerrar(me, { paso: 'prepare-commit', log: sinRegistro });
  assert.ok(porEnlace.workMode.sumados && porEnlace.workMode.sumados.some((x) => x.paso === 'reviewers' && /^superficie-/.test(x.regla)),
    JSON.stringify(porEnlace.workMode.sumados || null));

  // sólo cambió la historia: lo que ahora declara se vuelve a leer
  const S2 = repo({ declara: ['README.md'] });
  const baseS = git(S2.dir, 'rev-parse', 'HEAD');
  fs.writeFileSync(S2.story, fs.readFileSync(S2.story, 'utf8').replace('status: ready-for-dev', 'status: ready-for-dev\nriesgo_alto_por: [plata]'));
  const ms = marcador('small-change', { repoPath: S2.dir, storyPath: S2.story, extra: { baseSha: baseS } });
  const soloHistoria = RC.alCerrar(ms, { paso: 'prepare-commit', log: sinRegistro });
  assert.ok(soloHistoria.workMode.sumados && soloHistoria.workMode.sumados.some((x) => x.paso === 'reviewers' && x.regla === 'pagos'),
    JSON.stringify(soloHistoria.workMode.sumados || null));

  // «concurrency_paths» en el nombre de un archivo no es la carpeta declarada: la regla de fábrica, con el pase
  const C = repo({ declara: ['src/concurrency_paths_reader.cs'], archivos: { 'src/concurrency_paths_reader.cs': 'using System.Threading;\nclass R { SemaphoreSlim s = new SemaphoreSlim(1); }\n' } });
  const c = RC.evaluate({ story: C.story, repo: C.dir, pasos: pasosDe('small-change') });
  assert.deepEqual(c.hits.map((h) => h.regla), ['concurrencia']);
  assert.ok(c.adds.includes('adversarial-pass'), 'la regla de fábrica pide el pase');
});

test('T43 RuleCheck_AlCerrar_SinMedirCuentaComoDisparado @story-9.9 @ac-18 @ac-19', () => {
  const R = repo({ declara: ['README.md'] });
  const noMedido = (m, motivo) => {
    const r = RC.alCerrar(m, { paso: 'prepare-commit', log: sinRegistro });
    const s = (r.workMode.sumados || []).find((x) => x.regla === null);
    assert.ok(s, `${motivo}: ${JSON.stringify(r.workMode.sumados || null)}`);
    assert.ok(r.workMode.pasos.includes('reviewers') && r.workMode.pasos.includes('adversarial-pass'), `${motivo}: suma revisores y pase`);
    return s.texto;
  };
  // una base que no existe, una que no tiene forma de commit, y una carpeta que no es un repo
  assert.match(noMedido(marcador('small-change', { repoPath: R.dir, storyPath: R.story, extra: { baseSha: 'a'.repeat(40) } }), 'base ajena'), /no es anterior a HEAD/);
  assert.match(noMedido(marcador('small-change', { repoPath: R.dir, storyPath: R.story, extra: { baseSha: '--output=x' } }), 'base con forma de opción'), /no es un commit/);
  const suelta = tmp('rc-suelta-');
  assert.match(noMedido(marcador('small-change', { repoPath: suelta, storyPath: R.story, extra: { baseSha: git(R.dir, 'rev-parse', 'HEAD') } }), 'fuera de un repo'), /no pude listar el diff/);

  // la historia borrada: lo declarado no se puede leer, y eso también suma
  const B = repo({ declara: ['README.md'], arriba: ['sensible: produccion'] });
  fs.rmSync(B.story);
  const borrada = RC.alCerrar(marcador('small-change', { repoPath: B.dir, storyPath: B.story }), { paso: 'start', log: sinRegistro });
  assert.ok((borrada.workMode.sumados || []).some((x) => x.regla === null && x.paso === 'reviewers'), JSON.stringify(borrada.workMode.sumados || null));
  // el monitor de archivos que declara el repo de la corrida (un programa) no corre al listar el diff
  if (process.platform !== 'win32') {
    const M = repo({ declara: ['README.md'] });
    const baseM = git(M.dir, 'rev-parse', 'HEAD');
    const testigo = path.join(tmp('rc-testigo-'), 'corrio');
    const monitor = path.join(tmp('rc-monitor-'), 'monitor.sh');
    fs.writeFileSync(monitor, `#!/bin/sh\ntouch "${testigo}"\n`, { mode: 0o755 });
    git(M.dir, 'config', 'core.fsmonitor', monitor);
    fs.writeFileSync(path.join(M.dir, 'README.md'), '# cambiado\n');
    RC.alCerrar(marcador('small-change', { repoPath: M.dir, storyPath: M.story, extra: { baseSha: baseM } }), { paso: 'prepare-commit', log: sinRegistro });
    assert.ok(!fs.existsSync(testigo), 'el monitor de archivos del repo no corre');
  }

  // y al cerrar «Preparar», con el diff real, la historia borrada tampoco da verde
  const B2 = repo({ declara: ['README.md'], arriba: ['sensible: produccion'] });
  const baseB2 = git(B2.dir, 'rev-parse', 'HEAD');
  fs.rmSync(B2.story);
  assert.match(noMedido(marcador('small-change', { repoPath: B2.dir, storyPath: B2.story, extra: { baseSha: baseB2 } }), 'historia borrada al preparar'), /no pude/);

  // la historia tocada y nombrada por un enlace: no cuenta como archivo, y lo que ahora declara se vuelve a leer
  const E = repo({ declara: ['README.md'] });
  const baseE = git(E.dir, 'rev-parse', 'HEAD');
  fs.writeFileSync(E.story, fs.readFileSync(E.story, 'utf8').replace('status: ready-for-dev', 'status: ready-for-dev\nriesgo_alto_por: [plata]'));
  const enlace = path.join(tmp('rc-enlace-h-'), 'repo');
  fs.symlinkSync(E.dir, enlace, process.platform === 'win32' ? 'junction' : 'dir');
  const porEnlace = RC.alCerrar(marcador('small-change', { repoPath: enlace, storyPath: path.join(enlace, 'specs', 'story-1.1-prueba.md'), extra: { baseSha: baseE } }),
    { paso: 'prepare-commit', log: sinRegistro });
  const sumados = porEnlace.workMode.sumados || [];
  assert.ok(sumados.some((x) => x.regla === 'pagos'), JSON.stringify(sumados));
  assert.ok(!sumados.some((x) => /story-1\.1/.test(String(x.archivo || ''))), 'la historia no es un archivo de la corrida');
});

test('T44 RuleCheck_NombreConParentesisYListaEnUnRenglon @story-9.9 @ac-30', () => {
  // con historia, el motivo de hoy empieza con la ruta: « (» o «: » en el nombre no cortan el archivo ni cambian la regla
  for (const [rel, regla] of [['db/migrations/0042 (copia).sql', 'base-de-datos'], ['src/my (auth).js', 'permisos']]) {
    const R = repo({ declara: [rel] });
    const r = RC.evaluate({ story: R.story, repo: R.dir, pasos: pasosDe('small-change') });
    assert.deepEqual(r.hits.map((h) => [h.regla, h.archivo]), [[regla, rel]], rel);
  }
  // una lista en un renglón no suma una regla «declarada» de más
  for (const [arriba, reglas] of [[['sensible: [produccion]'], ['produccion']], [['sensible: [seguridad, plata]'], ['permisos', 'pagos']],
    [['riesgo_alto_por: ["plata"]'], ['pagos']]]) {
    const R = repo({ declara: ['README.md'], arriba });
    const r = RC.evaluate({ story: R.story, repo: R.dir, pasos: pasosDe('small-change') });
    assert.deepEqual(r.hits.map((h) => h.regla).sort(), [...reglas].sort(), arriba[0]);
  }
});

// 🔴 Falla con: la revisión del plan que sumó una regla anotada dos veces, o que entra en `pasos` o en los pendientes (la
// revisión del plan es parte de «Aprobar el plan», no un paso), o un renglón sin la regla y el archivo.
test('T58 RuleCheck_SumarRevisionDelPlan_UnaVezYSinPaso @story-9.10 @ac-13', () => {
  const R = repo({ declara: ['README.md'] });
  const m = { ...marcador('improvement', { repoPath: R.dir, storyPath: R.story }), stepsPending: ['approve-plan'] };
  const anotado = [];
  const s = RC.sumarRevisionDelPlan(m, { regla: 'base-de-datos', nombre: 'Base de datos', archivo: 'db/0042.sql', por: 'prueba' }, { log: (x) => anotado.push(x) });
  assert.deepEqual(s.workMode.sumados.map((x) => [x.paso, x.regla, x.archivo, x.texto]),
    [['plan-review', 'base-de-datos', 'db/0042.sql', 'revisión del plan: lo pide la regla Base de datos, por db/0042.sql']]);
  assert.deepEqual(s.workMode.pasos, m.workMode.pasos, 'no entra en pasos');
  assert.deepEqual(s.stepsPending, ['approve-plan'], 'ni en los pendientes');
  assert.deepEqual(anotado.map((x) => [x.name, x.paso, x.regla, x.step, x.corrio]), [['rule-added', 'plan-review', 'base-de-datos', 'approve-plan', null]]);
  // si corrió o no, como lo dice quien llama: el pedido lo cuenta
  const deVuelta = [];
  RC.sumarRevisionDelPlan(m, { regla: 'pagos', nombre: 'Pagos', archivo: 'a.cs' }, { log: (x) => deVuelta.push(x), corrio: false });
  RC.sumarRevisionDelPlan(m, { regla: 'pagos', nombre: 'Pagos', archivo: 'a.cs' }, { log: (x) => deVuelta.push(x), corrio: true });
  assert.deepEqual(deVuelta.map((x) => x.corrio), [false, true]);
  // dos veces: ni otro renglón ni otro registro
  assert.equal(RC.sumarRevisionDelPlan(s, { regla: 'permisos', nombre: 'Permisos', archivo: 'a.js' }, { log: (x) => anotado.push(x) }), s);
  assert.equal(anotado.length, 1);
  // sin modo o sin lo que sumar, el marcador tal cual
  const sinModo = { storyId: '1.1' };
  assert.equal(RC.sumarRevisionDelPlan(sinModo, { regla: 'pagos' }, { log: sinRegistro }), sinModo);
  assert.equal(RC.sumarRevisionDelPlan(m, null, { log: sinRegistro }), m);
  // sin medir: el renglón dice por qué
  const noMedido = RC.sumarRevisionDelPlan(m, { regla: null, nombre: 'no medido', archivo: null, por: 'no pude saber: git falló' }, { log: sinRegistro });
  assert.equal(noMedido.workMode.sumados[0].texto, 'revisión del plan: no medido (git falló)');

});

test('T45 Sombra_DelCarril_ConSuHuella_YNuncaTira @story-9.9 @ac-27', () => {
  // un archivo de bloqueo solo: la sombra lo ve y nadie lo pide
  const R = repo({ archivos: { 'package-lock.json': '{}\n' } });
  const carril = { workMode: { pasos: pasosDe('small-change') } };
  const r = RC.delCarril(carril, { huella: 'h1', porRepo: { [R.dir]: ['package-lock.json'] } });
  assert.equal(r.huella, 'h1', 'va con la huella de lo probado');
  assert.deepEqual(r.sombra.map((x) => x.regla), ['dependencias']);
  assert.deepEqual(r.nombres, [], 'la sombra nunca entra en lo que se pide');
  // un carril sin nada de más: sombra vacía
  assert.deepEqual(RC.delCarril(carril, { porRepo: { [R.dir]: ['README.md'] } }).sombra, []);
  // sin la lista del carril, no medido: no es un carril limpio
  const sinLista = RC.delCarril(carril, { porRepo: {}, sinMedida: 'no pude listar' });
  assert.deepEqual(sinLista.sombra.map((x) => x.texto), ['no medido: no pude listar']);
  // con un carril que no se puede medir, `adhoc test` no se cae: devuelve algo, con la huella
  for (const raro of [{}, { allowedFiles: 'no-es-lista' }, null]) {
    const x = RC.alProbarElCarril(raro, { huella: 'h2' });
    assert.equal(x.huella, 'h2');
    assert.ok(Array.isArray(x.sombra) && Array.isArray(x.nombres));
  }
});

test('T48 Sombra_AlRegistro_UnaVezPorCarrilYPorRegla @story-9.9 @ac-27', () => {
  // las líneas de este freno en el registro de frenos de una casa de prueba
  const lineas = (home) => {
    const hallados = [];
    const recorrer = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) recorrer(p); else if (e.name === 'frenos.jsonl') hallados.push(p);
      }
    };
    recorrer(home);
    return hallados.flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))
      .filter((l) => l.freno === 'reglas-de-trabajo').map((l) => [l.regla, l.veredicto]);
  };
  const R = repo({ archivos: { 'package-lock.json': '{}\n' } });
  const carril = { workMode: { pasos: pasosDe('small-change') } };
  // dos `adhoc test` sobre lo mismo: una línea
  const home = tmp('rc-casa-');
  const primera = RC.delCarril(carril, { porRepo: { [R.dir]: ['package-lock.json'] }, home });
  RC.delCarril({ ...carril, reglas: primera }, { porRepo: { [R.dir]: ['package-lock.json'] }, home });
  assert.deepEqual(lineas(home), [['dependencias', 'sombra']], 'una vez por carril y por regla');
  // un carril sin nada de más también cuenta, una vez
  const limpio = tmp('rc-casa-');
  const l1 = RC.delCarril(carril, { porRepo: { [R.dir]: ['README.md'] }, home: limpio });
  RC.delCarril({ ...carril, reglas: l1 }, { porRepo: { [R.dir]: ['README.md'] }, home: limpio });
  assert.deepEqual(lineas(limpio), [['sin-hallazgo', 'paso']]);
  // sin la lista del carril: no medido, que no es un carril limpio
  const sinLista = tmp('rc-casa-');
  RC.delCarril(carril, { porRepo: {}, home: sinLista, sinMedida: 'no pude listar' });
  assert.deepEqual(lineas(sinLista), [['no-medido', 'sombra']]);
  // una regla de la organización es texto libre: lo que no tiene forma de id entra como «otra», sin renglones
  const libre = tmp('rc-casa-');
  const GR = require(path.join(RAIZ, 'scripts', 'lib', 'guard-record.js'));
  GR.anotar({ freno: 'reglas-de-trabajo', regla: 'Regla Nueva\ncon renglón', veredicto: 'sombra', cmd: 'x', home: libre });
  GR.anotar({ freno: 'reglas-de-trabajo', regla: `r${'x'.repeat(80)}`, veredicto: 'sombra', cmd: 'x', home: libre });
  assert.deepEqual(lineas(libre), [['otra', 'sombra'], ['otra', 'sombra']]);
});

// 🔴 Falla con: un carril cuyo repo no se pudo medir que queda anotado como limpio (la medida no tira: trae sus fallas).
test('T52 Sombra_LaMedidaConFallas_EsNoMedido @story-9.9 @ac-27', () => {
  // un repo con una base que no existe: la medida lo deja fuera, con su falla
  const R = repo({ archivos: { 'src/x.js': 'x\n' } });
  const carril = { allowedFiles: [path.join(R.dir, 'src', 'x.js')], workMode: { pasos: pasosDe('small-change') },
    bases: { [R.dir]: { sha: '0123456789abcdef0123456789abcdef01234567', traida: true } } };
  const r = RC.alProbarElCarril(carril, { huella: 'h3' });
  assert.equal(r.huella, 'h3');
  assert.ok(r.sombra.some((x) => /^no medido: /.test(x.texto)), `no medido, no limpio: ${JSON.stringify(r.sombra)}`);
  // por la falla que dejó la medida (la base que no existe), no por un error al medir
  assert.ok(r.sombra.some((x) => /^no medido: camino corto: .*\(0123456789ab\) no está en el repo/.test(x.texto)), JSON.stringify(r.sombra));
  assert.ok(!r.anotadas.includes('paso:sin-hallazgo'), JSON.stringify(r.anotadas));
});

// 🔴 Falla con: un carril sin ningún repo para medir se anota como «sin-hallazgo», un carril limpio.
test('T55 Sombra_SinNingunRepo_EsNoMedido @story-9.9 @ac-27', () => {
  const carril = { allowedFiles: [], workMode: { pasos: pasosDe('small-change') } };
  const vacio = RC.delCarril(carril, { huella: 'h5', porRepo: {} });
  assert.deepEqual(vacio.sombra.map((x) => x.texto), ['no medido: el carril no tiene ningún repo para medir']);
  assert.ok(!vacio.anotadas.includes('paso:sin-hallazgo'), JSON.stringify(vacio.anotadas));
  // un repo medido sin nada de más sí es limpio
  const R = repo({ archivos: { 'src/x.js': 'x\n' } });
  const limpio = RC.delCarril(carril, { huella: 'h5', porRepo: { [R.dir]: [] } });
  assert.deepEqual(limpio.sombra, []);
  assert.deepEqual(limpio.anotadas, ['paso:sin-hallazgo']);
  // un repo cuyo riesgo de hoy no se pudo medir tampoco es limpio
  const RP = require(path.join(SCRIPTS, 'lib', 'risk-paths.js'));
  const antes = RP.riesgoDeArchivos;
  RP.riesgoDeArchivos = () => { throw new Error('riesgo roto de prueba'); };
  let roto;
  try { roto = RC.delCarril(carril, { huella: 'h5', porRepo: { [R.dir]: ['src/x.js'] } }); } finally { RP.riesgoDeArchivos = antes; }
  assert.ok(roto.sombra.some((x) => x.texto === 'no medido: no pude saber: riesgo roto de prueba'), JSON.stringify(roto.sombra));
  assert.ok(!roto.anotadas.includes('paso:sin-hallazgo'), JSON.stringify(roto.anotadas));
});

// Sin modos, una corrida delicada pide las tres cosas: revisores, el pase (la matriz de la organización con
// `delicate: true`) y el plan aprobado por una persona. Es la vara: una regla nunca pide menos que eso.
const SIN_MODOS = ['reviewers', 'adversarial-pass', 'human-plan'];
const pideMenos = (h) => SIN_MODOS.filter((c) => !h.adds.includes(c));

// 🔴 Falla con: una historia que declara algo sin regla propia y que en «Cambio chico» no suma nada.
test('T49 Declarada_PideLoDeHoy_EnCambioChico @story-9.9 @ac-4 @ac-21', () => {
  const valores = [
    ['sensible: base de datos'], ['sensible: una-cosa-cualquiera'],
    ...['alcance', 'seguridad', 'dependencia-nueva', 'plata', 'clientes', 'personas'].map((v) => [`riesgo_alto_por: [${v}]`]),
  ];
  // la misma historia tocando una migración de verdad: lo que pide «Cambio chico» con la regla de base de datos
  const migracion = repo({ declara: ['db/migrations/0042-alta.sql'] });
  const deVerdad = RC.evaluate({ story: migracion.story, repo: migracion.dir, pasos: pasosDe('small-change') });
  assert.deepEqual(deVerdad.adds, ['reviewers', 'adversarial-pass']);
  for (const arriba of valores) {
    const R = repo({ arriba, declara: ['src/a.js'], archivos: { 'src/a.js': 'x\n' } });
    const r = RC.evaluate({ story: R.story, repo: R.dir, pasos: pasosDe('small-change') });
    assert.ok(r.hoy.value, `${arriba}: hoy es delicada`);
    for (const h of r.hits) assert.deepEqual(pideMenos(h), [], `${arriba}: la regla ${h.regla} pide lo de hoy`);
    assert.deepEqual(r.adds, deVerdad.adds, `${arriba}: «Cambio chico» suma lo mismo que con una migración`);
    // el camino corto no lee la historia: lo declarado no llega, ni hoy ni con las reglas
    const corto = RC.evaluate({ repo: R.dir, files: ['src/a.js'], pasos: pasosDe('small-change') });
    assert.deepEqual([corto.hoy.value, corto.hits], [false, []], `${arriba}: camino corto`);
  }
});

// 🔴 Falla con: la carpeta de concurrency_paths sin el pase, o la regla declarada de fábrica con sólo el plan.
test('T50 ConcurrenciaDeCarpeta_PideLoDeHoy @story-9.9 @ac-4 @ac-9', () => {
  const R = repo({ declara: ['src/colas/q.js'], archivos: { 'src/colas/q.js': 'x\n' }, yaml: 'concurrency_paths:\n  - src/colas/\n' });
  const r = RC.evaluate({ story: R.story, repo: R.dir, pasos: pasosDe('small-change') });
  assert.deepEqual(r.hits.map((h) => h.tema), ['folder']);
  assert.deepEqual(pideMenos(r.hits[0]), [], 'revisores, pase y plan, como hoy');
  assert.deepEqual(r.adds, ['reviewers', 'adversarial-pass']);
  assert.deepEqual(WR.FACTORY_RULES.find((x) => x.id === 'declarada').adds, SIN_MODOS);
});

// 🔴 Falla con: un motivo de hoy cuya regla pide menos que revisores, pase y plan, o un motivo nuevo sin su caso acá.
test('T51 LaVara_CadaMotivoDeHoy_NuncaPideMenos @story-9.9 @ac-4', () => {
  const si = (rule, extra) => ({ value: true, rule, ...extra });
  const casos = [
    si('rutas-sensibles', { file: 'src/auth/Login.cs' }), si('rutas-sensibles', { file: 'src/payment/Cobro.cs' }),
    si('rutas-sensibles', { file: 'config/secrets.json' }),
    si('superficie-compartida', { file: 'src/compartido/a.js' }),
    si('produccion', { file: 'deploy/produccion.yml' }),
    si('porton-instalador-migracion', { file: 'db/migrations/0042-alta.sql' }), si('porton-instalador-migracion', { file: 'install-tycon-hooks.sh' }),
    si('controles', { file: 'scripts/hooks/freno.js' }),
    si('dependencias', { file: 'package.json' }),
    si('concurrencia', { reason: 'concurrencia: src/q.js usa hilos, colas o candados' }),
    si('concurrencia', { reason: 'concurrencia: src/colas/q.js está en concurrency_paths de .tycon/advisors.yaml' }),
    ...['alcance', 'seguridad', 'dependencia-nueva', 'plata', 'clientes', 'personas']
      .map((v) => si('riesgo-alto-por', { reason: `riesgo-alto-por: la historia declara riesgo_alto_por: ${v}` })),
    ...['base de datos', 'seguridad', 'produccion', 'una-cosa-cualquiera']
      .map((v) => si('sensible', { reason: `sensible: la parte uno declara sensible: ${v}` })),
    si('no-pude-saber', { reason: 'no pude saber: la historia no se lee' }),
  ];
  assert.deepEqual(RC.MOTIVOS.filter((m) => !casos.some((c) => c.rule === m)), [], 'cada motivo de hoy tiene su caso');
  for (const hoy of casos) {
    const hits = RC.nombrar(hoy, { repo: '/r/uno' });
    const de = `${hoy.rule} ${hoy.file || hoy.reason}`;
    assert.ok(hits.length, `${de}: tiene regla`);
    for (const h of hits) assert.deepEqual(pideMenos(h), [], `${de}: ${h.regla || h.nombre} pide lo de hoy`);
  }
});

// ── las reglas propias de la organización ─────────────────────────────────────────────────────────────────────────

/** Una regla propia que suma `adds`; `extra` cambia lo demás. */
const ownRule = (id, topic, params, adds, extra = {}) => ({ version: 1, id, name: `Regla ${id}`, topic, params, modes: 'all', adds, skippable: false, state: 'applied', source: 'org', ...extra });
/** Un perfil del equipo con las reglas de fábrica y estas otras. */
function profile(...rules) {
  const dir = tmp('rc-profile-');
  const at = (name) => ({ platform: 'github', org: 'acme', repo: name });
  fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify({ version: 1, public: at('harness'), profile: at('team-profile'), operations: at('team-operations'),
    work_rules: Object.fromEntries([...WR.FACTORY_RULES, ...rules].map((r) => [r.id, r])), work_rules_factory_baseline: [...WR.FACTORY_IDS] }));
  return dir;
}
const byRule = (res) => res.hits.map((h) => [h.regla, h.archivo]);

// 🔴 Falla con: la regla que escribió la organización se lee «aplicada» y la ejecución no la mira: no suma nada.
test('T60 ReglaPropia_SumaPorCarpetaPantallaYTamano @story-9.17', () => {
  const R = repo({ declara: ['src/cobros/total.tsx', 'src/otra.js'] });
  const here = path.basename(R.dir);
  const measure = (rule, files) => RC.evaluate({ ...(files ? { files } : { story: R.story }), repo: R.dir, pasos: pasosDe('small-change'), modeId: 'small-change', tree: profile(rule) });
  const folder = ownRule('cobros', 'folder', [{ repo: here, glob: 'src/cobros/**' }], ['reviewers']);
  const screen = ownRule('pantalla', 'screen', {}, ['live-check']);
  const size = ownRule('grande', 'size', { maxFiles: 1 }, ['adversarial-pass']);
  for (const files of [null, ['src/cobros/total.tsx', 'src/otra.js']]) {
    const how = files ? 'sin historia' : 'con historia';
    let r = measure(folder, files);
    assert.deepEqual([byRule(r), r.adds], [[['cobros', 'src/cobros/total.tsx']], ['reviewers']], how);
    r = measure(screen, files);
    assert.deepEqual([byRule(r), r.adds], [[['pantalla', 'src/cobros/total.tsx']], ['live-check']], how);
    r = measure(size, files);
    assert.deepEqual([byRule(r), r.adds], [[['grande', null]], ['adversarial-pass']], how);
  }
  assert.deepEqual(measure(folder, ['src/otra.js']).hits, [], 'un cambio que no toca la carpeta no la dispara');
  assert.deepEqual(measure(size, ['src/otra.js']).hits, [], 'hasta el tope no dispara');
});

test('T61 ReglaPropia_NuncaPideMenosQueHoy @story-9.17', () => {
  const R = repo({ declara: ['db/migrations/0042-alta.sql', 'src/a.tsx'] });
  const args = { story: R.story, repo: R.dir, pasos: pasosDe('improvement') };
  const today = RC.evaluate(args);
  const own = RC.evaluate({ ...args, modeId: 'improvement', tree: profile(ownRule('pantalla', 'screen', {}, ['adversarial-pass'])) });
  assert.deepEqual(own.hits.slice(0, today.hits.length), today.hits, 'lo de hoy va igual y primero');
  for (const c of today.adds) assert.ok(own.adds.includes(c), `sigue pidiendo ${c}`);
  assert.deepEqual(own.sombra, today.sombra, 'la sombra no se achica por una regla propia');
  // el paso que piden las dos se anota con la de hoy
  const s = RC.sumar(marcador('improvement', { repoPath: R.dir, storyPath: R.story }), own, { log: sinRegistro });
  assert.deepEqual(s.workMode.sumados.map((x) => [x.paso, x.regla]), [['adversarial-pass', 'base-de-datos']]);
});

test('T62 ReglaPropia_SoloLaAplicadaDeLaOrganizacion_EnSuModo @story-9.17', () => {
  const R = repo({ declara: ['src/a.tsx'] });
  const hits = (rule, modeId = 'small-change') => byRule(RC.evaluate({ story: R.story, repo: R.dir, pasos: pasosDe('small-change'), modeId, tree: profile(rule) }));
  const rule = (extra) => ownRule('pantalla', 'screen', {}, ['reviewers'], extra);
  assert.equal(hits(rule()).length, 1);
  assert.deepEqual(hits(rule(), null), [], 'sin modo no pide nada');
  assert.deepEqual(hits(rule({ modes: ['new-feature'] })), [], 'vale sólo en los modos que nombra');
  assert.equal(hits(rule({ modes: ['small-change'] })).length, 1);
  assert.deepEqual(hits(rule({ state: 'removed' })), []);
  assert.deepEqual(hits(rule({ state: 'suggested' })), []);
  assert.deepEqual(hits(rule({ source: 'converted' })), [], 'una convertida la decide el riesgo de hoy: contarla acá pediría de más en el camino corto');
});

// 🔴 Falla con: la carpeta de una máquina tiene otro nombre que el repo y la regla no vale ahí sin decirlo; o dos proyectos
//    con un repo que se llama igual se pisan la regla.
test('T63 ReglaPropia_ElRepoSeReconocePorSuOrigen @story-9.17', () => {
  const R = repo({ declara: ['src/a.js'] });
  const measure = (name, dir = R.dir) => RC.evaluate({ files: ['src/a.js'], repo: dir, pasos: pasosDe('small-change'), modeId: 'small-change',
    tree: profile(ownRule('codigo', 'folder', [{ repo: name, glob: 'src/**' }], ['reviewers'])) });
  const unknown = measure('Proyecto Uno/Backend');
  assert.deepEqual(unknown.hits, []);
  assert.match(unknown.unmeasured.join(), /regla «codigo»: no pude saber de qué repo es/, 'sin origen no se calla');
  git(R.dir, 'remote', 'add', 'origin', 'https://dev.azure.com/acme/Proyecto%20Uno/_git/Backend');
  for (const name of ['Proyecto Uno/Backend', 'proyecto uno/backend', 'Backend', 'acme/Backend', path.basename(R.dir)]) assert.equal(measure(name).hits.length, 1, name);
  for (const name of ['Proyecto Dos/Backend', 'Frontend']) {
    const r = measure(name);
    assert.deepEqual([r.hits, r.unmeasured], [[], []], `${name}: es otro repo, y se sabe`);
  }
  // la corrida en una carpeta de adentro del repo: la regla la nombra a ella, o al repo con la ruta entera
  fs.mkdirSync(path.join(R.dir, 'api', 'src'), { recursive: true });
  const inside = path.join(R.dir, 'api');
  const at = (name, glob) => RC.evaluate({ files: ['src/a.js'], repo: inside, pasos: pasosDe('small-change'), modeId: 'small-change', tree: profile(ownRule('codigo', 'folder', [{ repo: name, glob }], ['reviewers'])) }).hits.length;
  assert.deepEqual([at('api', 'src/**'), at('Backend', 'api/src/**'), at('Backend', 'src/**')], [1, 1, 0]);
  // una copia de trabajo es el mismo repo, con el nombre de su carpeta principal
  const copyDir = path.join(tmp('rc-copy-'), 'otra-carpeta');
  git(R.dir, 'worktree', 'add', '-q', '-b', 'wt/otra', copyDir);
  assert.equal(measure(path.basename(R.dir), copyDir).hits.length, 1, 'la copia lleva el nombre de la principal');
  // con git sin contestar no se sabe en qué parte del repo está: si nada cayó en la carpeta, se dice
  const plain = tmp('rc-sin-git-');
  const { ownHits } = require(path.join(RAIZ, 'scripts', 'lib', 'work-rules.js'));
  const mute = (glob) => ownHits({ files: ['src/a.js'], repo: plain, modeId: 'small-change', tree: profile(ownRule('codigo', 'folder', [{ repo: path.basename(plain), glob }], ['reviewers'])) });
  assert.equal(mute('src/**').hits.length, 1);
  assert.match(mute('api/src/**').unmeasured.join(), /no pude saber de qué repo es/);
});

// 🔴 Falla con: el trabajo es en una carpeta de adentro del repo, el cambio toca otra, y la regla de esa otra no suma ni avisa.
test('T68 ReglaPropia_MiraTodoElRepo_YDiceLoDeAfuera @story-9.17', () => {
  const R = repo();
  const baseSha = git(R.dir, 'rev-parse', 'HEAD');
  const inside = path.join(R.dir, 'api');
  fs.mkdirSync(path.join(R.dir, 'src', 'cobros'), { recursive: true });
  fs.mkdirSync(inside);
  fs.writeFileSync(path.join(R.dir, 'src', 'cobros', 'total.js'), '1;\n');
  fs.writeFileSync(path.join(inside, 'b.js'), '1;\n');
  const own = (glob) => ownRule('cobros', 'folder', [{ repo: path.basename(R.dir), glob }], ['reviewers']);
  const close = (...rules) => RC.alCerrar(marcador('small-change', { repoPath: inside, storyPath: R.story, extra: { baseSha } }), { paso: 'prepare-commit', log: sinRegistro, tree: profile(...rules) });
  assert.deepEqual(close(own('src/cobros/**')).workMode.sumados.map((x) => [x.paso, x.regla, x.archivo]), [['reviewers', 'cobros', '../src/cobros/total.js'], ['findings', 'cobros', '../src/cobros/total.js']]);
  assert.ok((close(ownRule('grande', 'size', { maxFiles: 1 }, ['reviewers'])).workMode.sumados || []).length, 'el tamaño cuenta los dos archivos');
  // una carpeta escrita sin comodines alcanza lo de adentro, y no a la que empieza igual
  for (const [glob, n] of [['src/cobros/', 2], ['src/cobros', 2], ['src/cob', 0]]) assert.equal((close(own(glob)).workMode.sumados || []).length, n, glob);
  // lo de otro repo no se mira, y se dice
  const other = path.join(repo().dir, 'src', 'a.js');
  const measure = (files, ...rules) => RC.evaluate({ files, repo: R.dir, pasos: pasosDe('small-change'), modeId: 'small-change', tree: profile(...rules) });
  assert.match(measure(['src/a.js', '../Otro/src/a.js', other], own('src/**')).unmeasured.join(), /las reglas propias no miran \.\.\/Otro\/src\/a\.js y 1 más: queda afuera del repo de este trabajo/);
  assert.deepEqual(measure(['src/a.js', other]).unmeasured, [], 'sin reglas propias, nada que decir');
  // una regla que sólo pide el plan de una persona no suma en un modo sin plan
  const plan = ownRule('codigo', 'folder', [{ repo: path.basename(R.dir), glob: 'src/**' }], ['human-plan']);
  assert.match(measure(['src/a.js'], plan).unmeasured.join(), /regla «codigo»: no suma nada: pide que una persona apruebe el plan, y este modo no tiene plan/);
  const withPlan = RC.evaluate({ files: ['src/a.js'], repo: R.dir, pasos: pasosDe('new-feature'), modeId: 'new-feature', tree: profile(plan) });
  assert.deepEqual([withPlan.unmeasured, withPlan.adds], [[], ['human-plan']]);
});

// 🔴 Falla con: la regla de la organización suma un control, la constancia del modo no lo anota y la CI no lo pide.
test('T69 ReglaPropia_LoQueSumaQuedaEnLaConstanciaDelModo @story-9.17', () => {
  const R = repo({ declara: ['src/a.js'] });
  const { file } = RM.stampPath({ storyPath: R.story });
  const copia = JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === 'small-change')));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ registro: { modo: 'small-change', nombre: copia.name, huella_modo: 'h-chica', tanda: null, cambio: 'main', en: '2026-12-30T10:00:00.000Z', copia } }));
  const baseSha = git(R.dir, 'rev-parse', 'HEAD');
  fs.mkdirSync(path.join(R.dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(R.dir, 'src', 'a.js'), '1;\n');
  const close = (paso, ...rules) => {
    RC.alCerrar(marcador('small-change', { repoPath: R.dir, storyPath: R.story, extra: { baseSha } }), { paso, log: sinRegistro, tree: profile(...rules) });
    return JSON.parse(fs.readFileSync(file, 'utf8')).sumados;
  };
  // al arrancar, con lo que declara la historia; al cerrar «Preparar», con lo que cambió de verdad
  for (const paso of ['start', 'prepare-commit']) {
    assert.equal(close(paso), undefined, `${paso}: sin reglas propias, nada sumado`);
    assert.deepEqual(close(paso, ownRule('codigo', 'folder', [{ repo: path.basename(R.dir), glob: 'src/**' }], ['live-check'])), ['live-check'], paso);
  }
});

test('T64 ReglaPropia_AlCerrar_SumaElPasoYLoDice @story-9.17', () => {
  const R = repo({ declara: ['src/a.tsx'] });
  const baseSha = git(R.dir, 'rev-parse', 'HEAD');
  const tree = profile(ownRule('pantalla', 'screen', {}, ['live-check']), ownRule('cobros', 'folder', [{ repo: path.basename(R.dir), glob: 'src/cobros/**' }], ['reviewers']));
  const lines = [];
  const m = marcador('small-change', { repoPath: R.dir, storyPath: R.story, extra: { baseSha } });
  const start = RC.alCerrar(m, { paso: 'start', log: (l) => lines.push(l), tree });
  assert.deepEqual(start.workMode.sumados.map((x) => [x.paso, x.regla]), [['live-check', 'pantalla']]);
  assert.ok(RM.has(start, 'live-check'), 'los controles del cierre ven la prueba en vivo: la piden');
  assert.deepEqual(lines.map((l) => [l.name, l.renglon]), [['rule-added', 'probar en vivo: lo pide la regla Regla pantalla, por src/a.tsx']]);
  // al preparar el pull request se mira lo que cambió de verdad, aunque la historia no lo haya declarado
  fs.mkdirSync(path.join(R.dir, 'src', 'cobros'), { recursive: true });
  fs.writeFileSync(path.join(R.dir, 'src', 'cobros', 'total.js'), '1;\n');
  const end = RC.alCerrar(start, { paso: 'prepare-commit', log: sinRegistro, tree });
  assert.deepEqual(end.workMode.sumados.map((x) => [x.paso, x.regla]), [['live-check', 'pantalla'], ['reviewers', 'cobros'], ['findings', 'cobros']]);
  assert.ok(end.stepsPending.includes('reviewers'), 'el orden frena hasta que corran');
  // sin poder medir el diff, también cuentan las propias
  const blind = RC.alCerrar(marcador('small-change', { repoPath: R.dir, storyPath: R.story }), { paso: 'prepare-commit', log: sinRegistro, tree });
  assert.deepEqual(blind.workMode.sumados.map((x) => [x.paso, x.regla]), [['reviewers', null], ['findings', null], ['adversarial-pass', null], ['live-check', null]]);
  // y sin reglas propias, nada cambia
  assert.equal(RC.alCerrar(m, { paso: 'start', log: sinRegistro, tree: profile() }), m);
});

/** Lo que `fn` escribe en la salida de error. */
function stderrOf(fn) {
  const out = [];
  const write = process.stderr.write;
  process.stderr.write = (t) => { out.push(String(t)); return true; };
  try { fn(); } finally { process.stderr.write = write; }
  return out.join('');
}

// 🔴 Falla con: al cerrar «Preparar», la persona lee «paso pendiente» y no qué regla lo pidió ni por qué archivo.
test('T66 AlCerrarPreparar_DiceLaReglaYElArchivoDeLoQueFalta @story-9.9', () => {
  const R = repo({ declara: ['README.md'] });
  const baseSha = git(R.dir, 'rev-parse', 'HEAD');
  fs.mkdirSync(path.join(R.dir, 'db'), { recursive: true });
  fs.writeFileSync(path.join(R.dir, 'db', '0042.sql'), 'insert into t values (1);\n');
  const close = (extra) => {
    let out;
    const text = stderrOf(() => { out = RC.alCerrar(marcador('small-change', { repoPath: R.dir, storyPath: R.story, extra: { baseSha, ...extra } }), { paso: 'prepare-commit', log: sinRegistro, tree: profile() }); });
    return { out, text };
  };
  const missing = close({});
  assert.equal(missing.text.match(/falta hacer revisores: lo pide la regla Base de datos, por db\/0042\.sql/g).length, 1, 'una vez, aunque sume dos pasos');
  assert.match(missing.text, /falta hacer pase: lo pide la regla Base de datos, por db\/0042\.sql/);
  // con esos pasos hechos no hay nada que decir
  assert.equal(close({ stepsCompleted: ['start', 'reviewers', 'findings'], deepReviewDone: true }).text, '');
});

test('T65 ReglaPropia_LaQueNoSePuedeUsar_SeDiceAlArrancar @story-9.17', () => {
  const R = repo({ declara: ['src/a.js'] });
  const m = marcador('small-change', { repoPath: R.dir, storyPath: R.story });
  const said = (tree) => stderrOf(() => assert.equal(RC.alCerrar(m, { paso: 'start', log: sinRegistro, tree }), m, 'no suma nada'));
  assert.match(said(profile(ownRule('cobros', 'payments', {}, ['reviewers']))), /⚠️ {2}reglas de trabajo: regla «cobros»: no suma nada: .* no el tema «payments»/);
  assert.match(said(profile(ownRule('rota', 'folder', [], ['reviewers']))), /regla «rota» no se usa/);
  const undeclared = repo();
  assert.match(stderrOf(() => RC.alCerrar(marcador('small-change', { repoPath: undeclared.dir, storyPath: undeclared.story }), { paso: 'start', log: sinRegistro,
    tree: profile(ownRule('rota', 'folder', [], ['reviewers'])) })), /regla «rota» no se usa/, 'también con una historia que no declara archivos');
  // con el diff real también: la historia no declaró nada, y recién ahí se sabe que la regla no se puede medir
  const changed = marcador('small-change', { repoPath: undeclared.dir, storyPath: undeclared.story, extra: { baseSha: git(undeclared.dir, 'rev-parse', 'HEAD') } });
  fs.writeFileSync(path.join(undeclared.dir, 'nuevo.js'), '1;\n');
  assert.match(stderrOf(() => RC.alCerrar(changed, { paso: 'prepare-commit', log: sinRegistro, tree: profile(ownRule('ajena', 'folder', [{ repo: 'Otro', glob: 'src/**' }], ['reviewers'])) })),
    /regla «ajena»: no pude saber de qué repo es/);
  const unreadable = tmp('rc-profile-roto-');
  fs.writeFileSync(path.join(unreadable, 'team-repos.json'), '{');
  assert.match(said(unreadable), /team-repos\.json no se pudo leer/);
  assert.equal(said(profile()), '', 'sin nada que decir, callado');
  assert.equal(said(profile(ownRule('pagos', 'no-existe', {}, ['reviewers']))), '', 'una de fábrica rota no es una propia: la decide el riesgo de hoy');
});

// ── saltear una regla propia en un cambio, con el click de la persona ──────────────────────────────────────────────

/** Una ejecución con «Cambio chico» elegido por la persona y estas reglas en el perfil, también para los guiones que se lanzan. */
function withRun(t, ...rules) {
  const MR = require('./lib/mode-run.js');
  t.after(MR.limpiar);
  const E = MR.entorno({ modos: {}, nombre: 'Cambio chico' });
  const here = path.basename(E.dir);
  const tree = profile(...rules.map((r) => ({ ...r, params: r.topic === 'folder' ? r.params.map((glob) => ({ repo: here, glob })) : r.params })));
  const slash = (p) => p.replace(/\\/g, '/');
  const preload = path.join(tree, 'preload.js');
  fs.writeFileSync(preload, `const WR = require(${JSON.stringify(slash(path.join(RAIZ, 'scripts', 'lib', 'work-rules.js')))});\n`
    + `const { ownRules, ownHits } = WR;\nWR.ownRules = (id, o) => ownRules(id, { ...o, tree: __dirname });\nWR.ownHits = (o) => ownHits({ ...o, tree: __dirname });\n${MR.datesCode(true)}\n`);
  // con un detector de datos que cubre el código de juguete: sin él, «no medido» suma los revisores por su cuenta
  const before = process.env.TYCON_PACKS_DIR;
  const packs = require('./lib/core-signals-pack.js').instalar();
  if (before === undefined) delete process.env.TYCON_PACKS_DIR; else process.env.TYCON_PACKS_DIR = before;
  const env = { TYCON_PACKS_DIR: packs, TYCON_PACKS_DEFAULT: 'all', TYCON_GUIDES_DIR: RAIZ,
    NODE_OPTIONS: `--require "${slash(path.join(__dirname, 'lib', 'account-home-stub.js'))}" --require "${slash(preload)}"` };
  const run = (script, ...args) => E.correr(script, args, 'ses-salteo', { env });
  const started = run('pipeline.js', 'start', '--story', E.story, '--repo', E.dir, '--brief', '--no-autonomous');
  assert.equal(started.status, 0, started.stderr + started.stdout);
  const answer = (text) => {
    const asked = run('marker.js', 'skip-rule', rules[0].id);
    assert.equal(asked.status, 3, `${asked.stderr}${asked.stdout}`);
    const [q] = JSON.parse(asked.stdout).questions;
    // reloj: el click vence a los minutos y el guion lo mira contra la hora de la máquina; no mide cuánto tarda nada
    MR.clickear(E.casa, 'ses-salteo', q.question, text, Date.now() - 1000);
    return q;
  };
  const added = () => (E.leer('ses-salteo').workMode.sumados || []).map((s) => [s.paso, s.regla]);
  return { E, run, answer, added, marker: () => E.leer('ses-salteo') };
}
const SKIP = 'Saltear la regla en este cambio';

// 🔴 Falla con: la persona saltea la regla y la ejecución sigue pidiendo sus pasos; o se lleva puesto lo que pide otra regla.
test('T70 SaltearRegla_EnUnaEjecucion_SacaSoloLoSuyo @story-9.17', (t) => {
  const L = withRun(t, ownRule('codigo', 'folder', ['src/**'], ['reviewers', 'live-check']), ownRule('todo', 'folder', ['**'], ['live-check']));
  assert.deepEqual(L.added(), [['reviewers', 'codigo'], ['findings', 'codigo'], ['live-check', 'codigo']]);
  // sin el click no cambia nada, y el cuadro dice qué pide la regla y qué pasa al saltearla
  const q = L.answer('Correr los revisores y la prueba en vivo');
  assert.match(q.question, /^Este cambio toca src\/a\.js\. La regla «Regla codigo» de tu organización pide los revisores y la prueba en vivo, que el modo «Cambio chico» no trae\. ¿Qué hacemos\? \(modo de trabajo · sesión ses-salteo · código [0-9a-f]{12}\)$/);
  assert.deepEqual(q.options.map((o) => o.label), ['Correr los revisores y la prueba en vivo', SKIP]);
  assert.equal(q.options[1].description, 'En este cambio la regla no suma ningún control. En el pedido queda escrito que se salteó la regla «Regla codigo».');
  const kept = L.run('marker.js', 'skip-rule', 'codigo');
  assert.deepEqual([kept.status, L.added().length], [1, 3], kept.stderr);
  assert.match(kept.stderr, /la persona no la salteó: falta correr los revisores y la prueba en vivo/);
  // con el click, se va lo que pedía sólo esa regla; lo que también pide otra queda, con su nombre
  L.answer(SKIP);
  const done = L.run('marker.js', 'skip-rule', 'codigo');
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /salteada en este cambio la regla «Regla codigo»: ya no pide los revisores y la prueba en vivo/);
  assert.deepEqual(L.added(), [['live-check', 'todo']]);
  assert.equal(L.run('pipeline.js', 'next').status, 0);
  const m = L.marker();
  assert.deepEqual(['reviewers', 'findings', 'live-check'].map((p) => m.workMode.pasos.includes(p) || m.stepsPending.includes(p)), [false, false, true], 'la vuelta que sigue no los trae de la constancia');
  assert.ok(!RM.stampedSteps({ storyPath: L.E.story }).pasos.includes('reviewers'));
  assert.deepEqual(JSON.parse(fs.readFileSync(RM.stampPath({ storyPath: L.E.story }).file, 'utf8')).sumados, ['live-check'], 'la CI tampoco se los pide');
  // el pedido de la historia nombra la regla y qué pedía, y no dice que se sumaron los revisores; queda anotado
  const { lines } = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js')).prLine({ repo: L.E.dir, casa: L.E.casa });
  assert.ok(lines.some((l) => l.startsWith('Regla salteada en este cambio: «Regla codigo», que pedía los revisores y la prueba en vivo · ')), lines.join('\n'));
  assert.deepEqual(lines.filter((l) => l.startsWith('Se sumó:')), ['Se sumó: Probar en vivo — lo pide la regla Regla todo, por src/a.js'], lines.join('\n'));
  const noted = fs.readFileSync(path.join(L.E.estado(), 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.name === 'rule-skipped');
  assert.deepEqual(noted.map((l) => l.regla), ['codigo']);
  // con una que no pide nada, o de fábrica, no hay nada que saltear
  for (const [id, why] of [['no-existe', /no le pide a este trabajo ningún paso que falte/], ['base-de-datos', /la trae el arnés: en un cambio no se saltea/]]) {
    const r = L.run('marker.js', 'skip-rule', id);
    assert.deepEqual([r.status, r.stdout], [1, ''], id);
    assert.match(r.stderr, why);
  }
  // si la vez anterior se cortó con el salteo anotado y los pasos todavía en la ejecución, repetir el comando termina
  L.E.escribir('ses-salteo', { ...m, workMode: { ...m.workMode, pasos: [...m.workMode.pasos, 'reviewers'], nucleo: ['reviewers', 'live-check'],
    sumados: [...m.workMode.sumados, { paso: 'reviewers', regla: 'codigo', nombre: 'Regla codigo', archivo: 'src/a.js', por: 'start', texto: 'revisores' }] }, stepsPending: [...m.stepsPending, 'reviewers'] });
  const again = L.run('marker.js', 'skip-rule', 'codigo');
  assert.deepEqual([again.status, again.stdout], [0, 'la regla «codigo» ya está salteada en este cambio.\n'], again.stderr);
  assert.deepEqual([L.added(), L.marker().stepsPending.includes('reviewers')], [[['live-check', 'todo']], false]);
});

// 🔴 Falla con: la revisión del plan que sumó una regla, que no es un paso, cuenta como algo que falta: el aviso sale en cada
//    cierre y el cuadro pide nada; o se ofrece saltear el plan de una persona cuando también lo pide el modo.
test('T72 SaltearRegla_ElPlanDeUnaPersona @story-9.17', () => {
  const R = repo({ declara: ['src/a.js'] });
  const own = (...adds) => profile(ownRule('codigo', 'folder', [{ repo: path.basename(R.dir), glob: 'src/**' }], adds));
  const o = (tree) => ({ paso: 'start', log: sinRegistro, tree });
  // «Mejora» no revisa el plan: una regla que pide una persona le suma esa revisión, y el plan se aprueba
  const plan = own('human-plan');
  const reviewed = RC.sumarRevisionDelPlan(marcador('improvement', { repoPath: R.dir, storyPath: R.story, extra: { stepsCompleted: ['start', 'approve-plan'] } }),
    { regla: 'codigo', nombre: 'Regla codigo', archivo: 'src/a.js', por: 'x' }, { log: sinRegistro });
  assert.equal(stderrOf(() => RC.alCerrar(reviewed, o(plan))), '');
  assert.deepEqual(RC.addedBy(reviewed, 'codigo', { log: sinRegistro, tree: plan }).adds, []);
  // un modo que deja el plan a la revisión y no trae el pase: la regla pide las dos cosas, y el cuadro las dice
  const tree = own('adversarial-pass', 'human-plan');
  const asked = ({ by_person = false, done = ['start'], topes = {} } = {}) => {
    const m = marcador('new-feature', { repoPath: R.dir, storyPath: R.story, extra: { stepsCompleted: done } });
    const workMode = { ...m.workMode, pasos: m.workMode.pasos.filter((p) => p !== 'adversarial-pass'), checks: { ...m.workMode.checks, by_person }, topes: { ...m.workMode.topes, ...topes } };
    let out;
    assert.match(stderrOf(() => { out = RC.alCerrar({ ...m, workMode }, o(tree)); }), /skip-rule codigo/);
    return RC.addedBy(out, 'codigo', { log: sinRegistro, tree }).adds;
  };
  assert.deepEqual(asked(), ['adversarial-pass', 'human-plan']);
  for (const [why, c] of [['el modo ya pide una persona', { by_person: true }], ['el modo no revisa el plan', { topes: { 'plan-review': null } }], ['el plan ya está aprobado', { done: ['start', 'approve-plan'] }]]) {
    assert.deepEqual(asked(c), ['adversarial-pass'], why);
  }
});

// 🔴 Falla con: la regla se dispara recién al preparar el pull request, el paso frena sin guardar lo sumado, y no se puede
//    saltear; o al saltearla se va también lo que pide el riesgo del cambio.
test('T71 SaltearRegla_AlPrepararElPedido_YLoDelicadoQueda @story-9.17', (t) => {
  const L = withRun(t, ownRule('codigo', 'folder', ['lib/**', 'db/**'], ['reviewers', 'live-check']));
  assert.deepEqual(L.added(), [], 'la historia no declara esa carpeta');
  fs.mkdirSync(path.join(L.E.dir, 'lib'));
  fs.writeFileSync(path.join(L.E.dir, 'lib', 'b.js'), '1;\n');
  const before = L.marker();
  L.E.escribir('ses-salteo', { ...before, stepsCompleted: ['start', 'implement', 'run-tests'], stepsPending: ['prepare-commit'] });
  const blocked = L.run('marker.js', 'complete-step', 'prepare-commit');
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /la regla «Regla codigo» es de tu organización\. Si la persona no la quiere en este cambio: node .*marker\.js" skip-rule codigo/);
  assert.match(blocked.stderr, /reviewers/);
  L.answer(SKIP);
  const done = L.run('marker.js', 'skip-rule', 'codigo');
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual([L.added(), L.marker().stepsPending], [[], ['prepare-commit']]);
  assert.doesNotMatch(L.run('marker.js', 'complete-step', 'prepare-commit').stderr, /step\(s\)[^\n]*(reviewers|live-check)|skip-rule/, '«Preparar» ya no lo pide');
  // un cambio en la base de datos lo pide el arnés, con la regla salteada igual
  fs.mkdirSync(path.join(L.E.dir, 'db'));
  fs.writeFileSync(path.join(L.E.dir, 'db', '0042.sql'), 'insert into t values (1);\n');
  const risky = L.run('marker.js', 'complete-step', 'prepare-commit');
  assert.match(risky.stderr, /falta hacer revisores: lo pide la regla Base de datos, por db\/0042\.sql/);
  assert.doesNotMatch(risky.stderr, /skip-rule/, 'las de fábrica no se saltean así');
});

// 🔴 Falla con: la regla salteada vuelve a pedir lo suyo por un archivo de otro repositorio de la misma historia.
test('T73 SaltearRegla_TambienEnLosOtrosRepos @story-9.17', () => {
  const R = repo();
  const other = repo({ archivos: { 'src/b.js': '1;\n' } });
  const tree = profile(ownRule('codigo', 'folder', [{ repo: path.basename(other.dir), glob: 'src/**' }], ['live-check']));
  const m = marcador('improvement', { repoPath: R.dir, storyPath: R.story, extra: { baseSha: git(R.dir, 'rev-parse', 'HEAD').trim() } });
  m.workMode.en = '2027-01-01T12:00:00.000Z';
  const scope = require(path.join(SCRIPTS, 'lib', 'batch-scope.js'));
  const { cambiosDeLosOtros } = scope;
  const { userInfo } = os;
  const casa = tmp('rc-casa-');
  const added = () => {
    let out;
    stderrOf(() => { out = RC.alCerrar(m, { paso: 'prepare-commit', log: sinRegistro, tree }); });
    return (out.workMode.sumados || []).map((s) => [s.paso, s.regla, s.archivo]);
  };
  scope.cambiosDeLosOtros = () => [{ nombre: 'formularios', repo: other.dir, archivos: ['src/b.js'] }];
  os.userInfo = () => ({ ...userInfo(), homedir: casa });
  try {
    assert.deepEqual(added(), [['live-check', 'codigo', '(formularios) src/b.js']]);
    WR.saveSkip(m.workMode, { id: 'codigo', adds: ['live-check'] }, { home: casa });
    assert.deepEqual(added(), []);
  } finally { scope.cambiosDeLosOtros = cambiosDeLosOtros; os.userInfo = userInfo; }
});

// 🔴 Falla con: los revisores que sumó el núcleo por un hallazgo fuerte se le atribuyen después a una regla (renglón en
//    `sumados` y `rule-added` en el registro), o se dicen «no se sabe qué lo pidió». Lo puso el núcleo y lo dice el núcleo.
test('T57 RuleCheck_LoDelNucleo_NoSeLoAtribuyeAUnaRegla @story-9.9 @ac-18', () => {
  const base = { storyId: '1.1', stepsCompleted: ['start'], stepsPending: [], workMode: { pasos: ['start', 'prepare-commit'], sumados: [] } };
  const conNucleo = RM.addCore(base, [{ strength: 'strong', id: 'secretos', file: 'src/x.js' }], { log: sinRegistro });
  assert.ok(conNucleo.workMode.pasos.includes('reviewers'));
  const logs = [];
  const r = RC.sumar(conNucleo, { adds: ['reviewers'], hits: [{ regla: 'secretos', nombre: 'Secretos', archivo: 'src/x.js', adds: ['reviewers'] }] }, { log: (l) => logs.push(l) });
  assert.deepEqual(r.workMode.sumados || [], [], 'lo del núcleo no se vuelve a anotar como de una regla');
  assert.ok(!logs.some((l) => l && l.name === 'rule-added'), JSON.stringify(logs));
  assert.ok(!RC.renglones(conNucleo).some((x) => /no se sabe/.test(x.texto)), 'lo del núcleo no es «no se sabe»');
  // y lo que sumó una regla, perdido en la versión anterior, sigue volviendo a anotarse
  const deRegla = { ...base, workMode: { ...base.workMode, nucleo: ['adversarial-pass'], pasos: ['start', 'prepare-commit', 'adversarial-pass'] } };
  const otra = RC.sumar(deRegla, { adds: ['adversarial-pass'], hits: [{ regla: 'secretos', nombre: 'Secretos', archivo: 'src/x.js', adds: ['adversarial-pass'] }] }, { log: sinRegistro });
  assert.deepEqual(otra.workMode.sumados.map((s) => [s.paso, s.regla]), [['adversarial-pass', 'secretos']]);
  // un segundo hallazgo fuerte une con lo que ya había anotado el núcleo
  const dosVeces = RM.addCore({ ...conNucleo, workMode: { ...conNucleo.workMode, pasos: ['start', 'prepare-commit'], delNucleo: ['findings'] } },
    [{ strength: 'strong', id: 'otro', file: 'src/y.js' }], { log: sinRegistro });
  assert.deepEqual([...dosVeces.workMode.delNucleo].sort(), ['findings', 'reviewers']);
  // la persona cambia de modo: `sync` relee el registro y conserva lo que anotó el núcleo
  const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
  const original = WMC.read;
  try {
    // un modo sin revisores y con historia corta: uno sin historia es de un arreglo de la rama, y la historia no lo toma
    const copia = { ...JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((x) => x.id === 'small-change'))), story: 'short' };
    WMC.read = () => ({ aceptados: [{ modo: 'small-change', nombre: copia.name, huella_modo: 'h-chica-57', tanda: null, cambio: 'main', copia }] });
    const R = repo();
    const cambiado = RM.sync({ ...conNucleo, stepScheme: S.SCHEME, repoPath: R.dir }, { log: sinRegistro }).marker;
    assert.equal(cambiado.workMode.id, 'small-change', 'el cambio de modo corrió');
    assert.deepEqual(cambiado.workMode.delNucleo, conNucleo.workMode.delNucleo, 'el cambio de modo no borra lo del núcleo');
    assert.ok(!RC.renglones(cambiado).some((x) => /no se sabe/.test(x.texto)), 'después del cambio de modo tampoco es «no se sabe»');
  } finally { WMC.read = original; }
});
