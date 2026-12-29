#!/usr/bin/env node
'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * plan-approval-by-mode.test.js — «Preparar el pull request» pide la aprobación del plan según el modo de trabajo de la
 * corrida (lib/pipeline-findings.js `aprobacionesEnElRepoDeLaStory`), con la misma tabla que el portón de la CI
 * (scripts/lib/work-mode-gate.js `PERDONES`).
 *
 *   T1   modo sin plan, con los revisores sumados: cierra
 *   T2   modo con plan que nadie aprobó: frena
 *   T3   sin modo: frena, con el texto de siempre
 *   T4   modo sin plan, con el plan sumado a la corrida: frena
 *   T5   modo sin plan y un registro ilegible: frena
 *   T6   modo sin plan y una corrida vieja sin su registro: frena por la vieja
 *   T7   el cierre y el portón contestan lo mismo sobre el mismo caso
 *   T8   modo sin plan y maqueta aprobada: su línea se pide igual
 *   T9   modo sin plan, con la historia en un repo y el código en otro: cierra
 *
 * Y quién aprueba el plan de una corrida con modo (lib/plan-review.js `approverOf`), hasta el cierre de «Aprobar el plan»:
 *
 *   T10  la propia sesión: rechazado o sin veredicto no cierra, aprobado con notas sí
 *   T11  lo mismo con la coordinadora por delegación, y el pedido dice quién aprobó y por qué
 *   T12  toca una persona: frena, y el perfil que delega no la reemplaza
 *   T13  la persona ausente: el plan espera en su lista, sin cuadro, y la otra corrida sigue
 *   T14  en el producto de prueba, el mismo aprobador con modo y sin él
 *
 * El registro del modo y la corrida son de verdad (tests/lib/mode-run.js).
 *
 * stable-data: sin red; cada caso arma su casa, su perfil y su repo de git en temporales. El reloj es el de la máquina
 * porque el click del modo y la marca de ausente se miran contra él; ninguna aserción compara contra una fecha.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/plan-approval-by-mode.test.js < /dev/null
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
// la casa de prueba, antes de cargar el arnés: lo que se mide en este proceso no lee la configuración ni el estado de quien
// la corre, y los guiones no heredan sus variables
const CASA = require('../../../../scripts/lib/lab-home.js').casaDePrueba('plan-approval-by-mode');
for (const k of Object.keys(process.env)) if (!(k in CASA.env)) delete process.env[k];
Object.assign(process.env, CASA.env);
const MR = require('./lib/mode-run.js');

const { RAIZ, SCRIPTS, git, modo } = MR;
const approvals = require(path.join(SCRIPTS, 'lib', 'approvals.js'));
const RM = require(path.join(SCRIPTS, 'lib', 'run-mode.js'));
const S = require(path.join(SCRIPTS, 'lib', 'steps.js'));
const pipeline = require(path.join(SCRIPTS, 'pipeline.js'));
const gate = require(path.join(RAIZ, 'scripts', 'ci', 'tycon-ci-gate.js'));
const PR = require(path.join(SCRIPTS, 'lib', 'plan-review.js'));
const { stateDir } = require(path.join(SCRIPTS, 'lib', 'state-dir.js'));
const LIB = path.join(RAIZ, 'scripts', 'lib');
const WMC = require(path.join(LIB, 'work-mode-choice.js'));
const DS = require(path.join(LIB, 'delegated-signing.js'));
const DR = require(path.join(LIB, 'delegation-routing.js'));
const OA = require(path.join(LIB, 'owner-approvals.js'));
const ow = require(path.join(LIB, 'owner-window.js'));
const sl = require(path.join(LIB, 'signature-list.js'));
const LAB = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'product-lab.js'));
const VENTANA = path.join(RAIZ, 'scripts', 'tests', 'lib', 'window-passed.js');
const { arbolDelFreno } = require(VENTANA);
test.after(() => { MR.limpiar(); CASA.limpiar(); });

const SIN_REGISTRO = 'sin-registro-de-aprobaciones';
const SIN_PLAN = 'sin-aprobacion-del-plan';
const INVALIDO = 'registro-de-aprobaciones-invalido';

const APAGADO = { plan: { on: false }, 'approve-plan': { on: false, checks: { by_person: false } } };
const MODOS = {
  'chico-con-historia': { ...modo('small-change', 'chico-con-historia', 'Chico con historia'), story: 'short' },
  'mejora-sin-plan': modo('improvement', 'mejora-sin-plan', 'Mejora sin plan', APAGADO),
  // «Funcionalidad nueva» de fábrica, y la misma con la casilla «lo aprueba una persona» prendida: las dos revisan el plan
  rutina: modo('new-feature', 'rutina', 'Rutina'),
  'rutina-con-persona': modo('new-feature', 'rutina-con-persona', 'Rutina con persona', { 'approve-plan': { checks: { by_person: true } } }),
};
const COORD = 's-coord';
const SIN_DELEGAR = process.platform === 'win32' && 'NO MEDIDO en Windows: en Windows no se delega (firman el click o el «aprobado»), y la lista mira el sistema en que corre';

const linea = (que) => `${JSON.stringify({ que, cuando: '2026-12-06T12:00:00Z', tipo: 'manual', quien: 'ana@example.com', via: 'prueba' })}\n`;
const ROSTER = { version: 1, story: '9.9', implementer: { kind: 'sesion-principal', session_id: 's1' },
  reviewers: [{ agent: 'tycon-plugin-security-basics', kind: 'subagente', model: 'opus' }], iterations: 1, registro_aprobaciones: 1 };

/** El entorno de una corrida sin modo: con las fechas de los modos apagadas, porque prendidas el arranque pide elegir uno. */
const sinModos = () => ({ NODE_OPTIONS: MR.cuentaDePrueba('', MR.llave({ dir: MR.tmp('pm-fechas-'), prendida: false }).NODE_OPTIONS).NODE_OPTIONS });
/**
 * Una corrida abierta en el modo `nombre` (o sin modo), que llegó a los revisores: su carpeta y su lista de revisores. Con
 * `historiaAparte`, la historia vive en otro repo que el código, donde quedan el registro del modo y la corrida.
 */
function corrida(sid, nombre, { historiaAparte = false } = {}) {
  const E = MR.entorno({ modos: MODOS, nombre, env: nombre ? {} : sinModos() });
  if (historiaAparte) {
    E.story = MR.repoDePrueba().story;
    E.arrancar = (s) => E.correr('pipeline.js', ['start', '--story', E.story, '--repo', E.dir, '--brief', '--no-autonomous'], s);
  }
  if (nombre) { git(E.dir, 'add', '.tycon'); git(E.dir, 'commit', '-q', '-m', 'el modo de la rama'); }
  const a = E.arrancar(sid);
  assert.equal(a.status, 0, a.stderr + a.stdout);
  const marker = E.leer(sid);
  assert.equal(Boolean(marker.workMode), Boolean(nombre), 'el modo del marcador sale del registro');
  const runDir = pipeline.resolveRunDir(E.dir, '9.9', true, E.story, { marker });
  fs.writeFileSync(path.join(runDir, 'review-roster.json'), JSON.stringify(ROSTER));
  const registro = (texto) => {
    const f = path.join(runDir, approvals.FILE);
    if (texto === null) fs.rmSync(f, { force: true }); else fs.writeFileSync(f, texto);
  };
  registro(null);
  return { E, sid, runDir, registro };
}

/** Lo que el cierre encuentra mal, sin lanzar el guion: `[{ corrida, regla, detalle, abierta }]`. */
function faltas(C, { marker = C.E.leer(C.sid), maquetaAprobada = false, runDir = C.runDir } = {}) {
  const r = pipeline.aprobacionesEnElRepoDeLaStory({ runDir, storyPath: C.E.story, storyId: '9.9', codeRepo: C.E.dir, maquetaAprobada, marker });
  assert.equal(r.medido, true, r.motivo);
  return r.faltas;
}
const reglas = (fs_) => fs_.map((f) => f.regla);

/** El marcador con todo hecho menos «Preparar el pull request»; `sumar`, los pasos que una regla le sumó a la corrida. */
function listaParaPreparar(C, { sumar = [] } = {}) {
  let m = C.E.leer(C.sid);
  if (m.workMode && sumar.length) {
    m = { ...m, workMode: { ...m.workMode, sumados: sumar.map((paso) => ({ paso, regla: 'x', nombre: 'x', archivo: null, por: 'start', texto: 'x' })) } };
    // la que rearma los pasos es `sync`, no la prueba
    m = RM.sync(m, { casa: C.E.casa, log: () => {} }).marker;
  }
  const pasos = m.workMode ? m.workMode.pasos : S.STEPS.map((s) => s.id);
  C.E.escribir(C.sid, { ...m, stepsCompleted: pasos.filter((id) => id !== 'prepare-commit' && !S.byId(id).flag), stepsPending: ['prepare-commit'],
    checks: { tests: 'green', advisors: 'green' }, stepTimings: { reviewers: { completedAt: new Date(Date.now() - 60000).toISOString(), rounds: 1 } } });
  const w = C.E.correr('pipeline.js', ['write-findings', '--story', C.E.story, '--findings', '-'], C.sid, { input: '[]' });
  assert.equal(w.status, 0, w.stderr + w.stdout);
  fs.writeFileSync(path.join(C.runDir, 'review-roster.json'), JSON.stringify(ROSTER));
}
/** Cierra «Preparar el pull request» con el guion de verdad: su salida y el renglón del control de las aprobaciones. */
function preparar(C) {
  const r = C.E.correr('marker.js', ['complete-step', 'prepare-commit'], C.sid);
  const f = path.join(C.E.estado(), 'gates.log');
  const freno = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.name === 'approvals-story-repo');
  assert.equal(freno.length, 1, `el control de las aprobaciones corrió una vez: ${r.stderr}`);
  return { status: r.status, stderr: r.stderr, freno: freno[0] };
}

test('T1 ModoSinPlan_ConRevisoresSumados_Cierra', () => {
  const C = corrida('s-pm1', 'Chico con historia');
  assert.ok(!C.E.leer('s-pm1').workMode.pasos.includes('reviewers'), 'el modo no trae revisores');
  listaParaPreparar(C, { sumar: ['reviewers', 'findings'] });
  const { pasos } = C.E.leer('s-pm1').workMode;
  assert.ok(pasos.includes('reviewers') && !pasos.includes('plan'), pasos.join(', '));
  const r = preparar(C);
  assert.equal(r.freno.status, 'ok', r.stderr);
  assert.deepEqual([r.freno.perdonadas, r.freno.modo], [[SIN_REGISTRO], 'chico-con-historia'], 'queda anotado qué no se pidió y por qué modo');
  assert.equal(r.status, 0, `cierra: ${r.stderr}`);
});

test('T2 ModoConPlan_SinAprobacion_Frena', () => {
  const C = corrida('s-pm2', 'Mejora');
  listaParaPreparar(C);
  const r = preparar(C);
  assert.equal(r.status, 2, r.stderr);
  assert.equal(r.freno.status, 'blocked');
  assert.match(r.stderr, new RegExp(`${path.basename(C.runDir)}: ${SIN_REGISTRO} — no trae \`approvals\\.jsonl\``));
  assert.match(r.stderr, /complete-step approve-plan --approved "<cita>" --out-of-order/);
  // con un registro que no trae el plan, la otra falta
  C.registro(linea('commit'));
  assert.deepEqual(reglas(faltas(C)), [SIN_PLAN]);
  C.registro(linea('plan'));
  assert.deepEqual(faltas(C), []);
});

test('T3 SinModo_FrenaConElTextoDeSiempre', () => {
  const C = corrida('s-pm3', null);
  const [f, ...mas] = faltas(C);
  assert.deepEqual(mas, []);
  assert.deepEqual([f.regla, f.detalle, f.abierta], [SIN_REGISTRO, 'no trae `approvals.jsonl`', true]);
  // sin el marcador es lo mismo que sin modo: nada se perdona
  assert.deepEqual(faltas(C, { marker: null }), [f]);
  C.registro(linea('commit'));
  assert.deepEqual(faltas(C).map((x) => [x.regla, x.detalle]), [[SIN_PLAN, 'no trae la aprobación del plan']]);
});

test('T4 ModoSinPlan_ConElPlanSumado_Frena', () => {
  const C = corrida('s-pm4', 'Mejora sin plan');
  listaParaPreparar(C, { sumar: ['plan', 'approve-plan'] });
  assert.ok(C.E.leer('s-pm4').workMode.pasos.includes('plan'), '`sync` cuenta lo sumado');
  const r = preparar(C);
  assert.equal(r.status, 2, r.stderr);
  assert.equal(r.freno.status, 'blocked');
  assert.match(r.stderr, new RegExp(SIN_REGISTRO));
});

test('T5 ModoSinPlan_RegistroIlegible_Frena', () => {
  const C = corrida('s-pm5', 'Mejora sin plan');
  C.registro('esto no es json\n');
  assert.deepEqual(reglas(faltas(C)), [INVALIDO]);
});

test('T6 ModoSinPlan_CorridaVieja_FrenaPorLaVieja', () => {
  const C = corrida('s-pm6', 'Mejora sin plan');
  assert.deepEqual(faltas(C), [], 'la abierta no frena');
  const vieja = path.join(path.dirname(C.runDir), path.basename(C.runDir).replace(/-\d+$/, '-20261201120000'));
  assert.notEqual(vieja, C.runDir);
  fs.mkdirSync(vieja);
  fs.writeFileSync(path.join(vieja, 'review-roster.json'), JSON.stringify(ROSTER));
  assert.deepEqual(faltas(C).map((f) => [f.corrida, f.regla, f.abierta]), [[path.basename(vieja), SIN_REGISTRO, false]]);
  // sin la carpeta de la abierta, la regla sin marcador da la vieja: no por eso se le perdona
  fs.rmSync(C.runDir, { recursive: true });
  const otra = pipeline.resolveRunDir(C.E.dir, '9.9', false, C.E.story, { marker: C.E.leer('s-pm6') });
  assert.equal(path.basename(otra), path.basename(vieja));
  assert.deepEqual(faltas(C, { runDir: otra }).map((f) => [f.corrida, f.regla]), [[path.basename(vieja), SIN_REGISTRO]]);
});

// 🔴 Falla con: una regla que afloja el portón y el cierre sigue pidiendo, o al revés.
test('T7 ElCierreYElPorton_ContestanLoMismo', () => {
  const DEL_PLAN = [SIN_REGISTRO, SIN_PLAN, INVALIDO];
  const REGISTROS = { 'sin registro': null, 'sin la línea del plan': linea('commit'), 'con el plan': linea('plan'), ilegible: 'esto no es json\n' };
  const PIDE = { 'sin registro': [SIN_REGISTRO], 'sin la línea del plan': [SIN_PLAN], 'con el plan': [], ilegible: [INVALIDO] };
  const NO_PIDE = { ...PIDE, 'sin registro': [], 'sin la línea del plan': [] };
  for (const [sid, nombre, espera] of [['s-pm7a', 'Mejora sin plan', NO_PIDE], ['s-pm7b', 'Chico con historia', NO_PIDE], ['s-pm7c', 'Mejora', PIDE], ['s-pm7d', null, PIDE]]) {
    const C = corrida(sid, nombre);
    // el pedido: la historia pasa a `done` con su corrida commiteada
    fs.writeFileSync(C.E.story, fs.readFileSync(C.E.story, 'utf8').replace(/^status: .*$/m, 'status: done'));
    git(C.E.dir, 'add', '-A');
    git(C.E.dir, 'commit', '-q', '-m', 'la historia');
    for (const [caso, texto] of Object.entries(REGISTROS)) {
      C.registro(texto);
      const cierre = reglas(faltas(C));
      const r = gate.revisar({ repo: C.E.dir, base: git(C.E.dir, 'rev-parse', 'origin/main'), modeGate: 'freno' });
      // sin esto, un portón que no miró la historia pasaría por uno que no pide nada
      assert.deepEqual(r.revisadas.map((x) => [x.story, x.a]), [['9.9', 'done']], r.error);
      assert.deepEqual(r.modo.vigentes.map((v) => v.nombre), nombre ? [nombre] : [], JSON.stringify(r.modo.rechazados));
      // el portón dice todas las faltas de la corrida; el cierre, la primera
      const porton = r.hallazgos.map((h) => h.regla).filter((x) => DEL_PLAN.includes(x)).slice(0, 1);
      const donde = `${nombre || 'sin modo'}, ${caso}`;
      assert.deepEqual(cierre, espera[caso], `el cierre: ${donde}`);
      assert.deepEqual(porton, espera[caso], `el portón: ${donde}`);
    }
  }
});

test('T8 ModoSinPlan_MaquetaAprobada_PideSuLinea', () => {
  const C = corrida('s-pm8', 'Mejora sin plan');
  assert.deepEqual(reglas(faltas(C, { maquetaAprobada: true })), ['sin-aprobacion-de-la-maqueta']);
  C.registro(linea('maqueta'));
  assert.deepEqual(faltas(C, { maquetaAprobada: true }), []);
});

// 🔴 Falla con: la carpeta de la corrida abierta se busca en el repo de la historia, o se compara con la copia que queda ahí:
// una historia sin plan de un producto con dos repos no se puede cerrar.
test('T9 ModoSinPlan_HistoriaYCodigoEnDosRepos_Cierra @T-2481', () => {
  const C = corrida('s-pm9', 'Chico con historia', { historiaAparte: true });
  const deLaHistoria = path.dirname(path.dirname(C.E.story));
  assert.notEqual(deLaHistoria, C.E.dir);
  listaParaPreparar(C, { sumar: ['reviewers', 'findings'] });
  const r = preparar(C);
  assert.equal(r.freno.status, 'ok', r.stderr);
  assert.deepEqual([r.freno.perdonadas, r.freno.modo], [[SIN_REGISTRO], 'chico-con-historia'], 'queda anotado qué no se pidió y por qué modo');
  assert.equal(r.status, 0, `cierra: ${r.stderr}`);
  // lo que se miró es la copia de la corrida en el repo de la historia, que tampoco trae el registro
  const copia = path.join(deLaHistoria, '.advisors', 'pipeline-runs', path.basename(C.runDir));
  assert.deepEqual([fs.existsSync(path.join(copia, 'review-roster.json')), fs.existsSync(path.join(copia, approvals.FILE))], [true, false]);
  // con los mismos dos repos, el modo que trae el plan lo sigue pidiendo
  const D = corrida('s-pm9b', 'Mejora', { historiaAparte: true });
  assert.deepEqual(faltas(D).map((f) => [f.corrida, f.regla, f.abierta]), [[path.basename(D.runDir), SIN_REGISTRO, true]]);
});

// ── Quién aprueba el plan de una corrida con modo ────────────────────────────────────────────────────────────────────

const APROBADO = { modo: 'plan', medido: true, confirmed: [], hallazgos_sin_veredicto: 0, a_verificar_aparte: 0, lentes_sin_medir: [] };
const HALLAZGO = { lens: 'suposicion-falsa', severity: 'bug', file: 'plan', summary: 'el archivo no exporta un valor', repro: 'leer src/a.js', confidence: 'high' };
const CON_NOTAS = { ...APROBADO, confirmed: [{ ...HALLAZGO, severity: 'robustness' }] };
const RECHAZADO = { ...APROBADO, confirmed: [HALLAZGO] };
const SIN_VEREDICTO = { ...APROBADO, medido: false, lentes_sin_medir: ['suposicion-falsa'] };
const PLAN = '# Plan\n\n## Qué hace\n\nCambia el valor que exporta src/a.js.\n\n## Archivos\n\n- src/a.js\n\n## Pasos\n\n1. Cambiar el valor de src/a.js.\n';

const ok = (r) => { assert.equal(r.status, 0, r.stderr + r.stdout); return r; };
/** El entorno con los modos prendidos y el registro de `nombre` en la rama, con la coordinadora designada y confirmada. */
function conCoordinadora(nombre) {
  const llave = MR.llave({ dir: MR.tmp('pm-llave-'), prendida: true }).NODE_OPTIONS;
  const E = MR.entorno({ modos: MODOS, nombre, env: { NODE_OPTIONS: MR.cuentaDePrueba('', llave).NODE_OPTIONS } });
  // la carpeta del estado es la que ya usó el registro del modo: con otra al lado, el arranque no encuentra ese click
  fs.mkdirSync(path.join(stateDir(E.casa), 'active'), { recursive: true });
  const d = { name: 'relay-designation', status: 'ok', ts: '2026-12-06T08:00:00.000Z', sesion: COORD, rol: 'coordinadora', quien: 'dueño', cita: 'Esta sesión es la coordinadora' };
  // se suma al registro, que ya trae el click del modo
  fs.appendFileSync(path.join(E.estado(), 'gates.log'), `${JSON.stringify(d)}\n${JSON.stringify(DS.confirmationRecord(d, '2026-12-06T08:01:00.000Z'))}\n`);
  return E;
}
/** La corrida de `sid` abierta en el modo `nombre` y con el plan armado: le falta aprobarlo. `R`: el repo y la historia. */
function conPlan(E, sid, nombre, R = E) {
  ok(E.correr('pipeline.js', ['start', '--story', R.story, '--repo', R.dir, '--brief', '--no-autonomous'], sid));
  const m = E.leer(sid);
  assert.equal(m.workMode.nombre, nombre, 'el modo del marcador sale del registro');
  const hechos = ['validate-story', 'plan'];
  E.escribir(sid, { ...m, stepsCompleted: [...m.stepsCompleted, ...hechos], stepsPending: m.stepsPending.filter((s) => !hechos.includes(s)) });
  const runDir = pipeline.resolveRunDir(R.dir, R.id || '9.9', true, R.story, { marker: m });
  fs.writeFileSync(path.join(runDir, 'step-02-bmad-plan.md'), PLAN);
}
/** La revisión del plan de `sid` que lanza `lanza`, con ese resultado: lo que contesta al prepararla y al anotarla. */
function revisar(E, lanza, sid, resultado) {
  const para = lanza === sid ? [] : ['--for-session', sid];
  const preparada = ok(E.correr('marker.js', ['plan-review', ...para], lanza));
  const f = path.join(E.estado(), 'plan-review', lanza, `${sid}.resultado.json`);
  fs.writeFileSync(f, JSON.stringify({ ...resultado, pedido: JSON.parse(preparada.stdout).args.pedido }));
  const anotada = ok(E.correr('marker.js', ['plan-review', ...para, '--result', f, '--model', 'opus'], lanza));
  return { informativa: /revisión informativa/.test(preparada.stderr), motivo: preparada.stderr, anotada: anotada.stdout + anotada.stderr };
}
/** El cierre de «Aprobar el plan» sin nadie delante: el de la propia sesión, o el de la coordinadora por delegación. */
function aprobar(E, firma, sid) {
  if (firma === sid) return E.correr('marker.js', ['complete-step', 'approve-plan'], sid);
  // la ventana de prueba se carga antes que el cambio de casa: si no, toma la casa de prueba por la de la cuenta
  const env = { NODE_OPTIONS: `--require "${VENTANA.replace(/\\/g, '/')}" ${E.env(firma).NODE_OPTIONS}`, WINDOW_PASSED_DELEGATED_BY: firma };
  return E.correr('marker.js', ['complete-step', 'approve-plan', '--for-session', sid, '--approved', 'revisión'], firma, { env });
}
/** Los planes aprobados que quedaron anotados: `[[aprobador, fuente]]`. */
const aprobados = (E) => fs.readFileSync(path.join(E.estado(), 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  .filter((l) => l.name === 'plan-approval' && l.status === 'ok').map((l) => [l.aprobador, l.fuente]);
const aprobado = (E, sid) => E.leer(sid).stepsCompleted.includes('approve-plan');
const lineasDelPedido = (E) => MR.withModes(() => WMC.prLine({ repo: E.dir, casa: E.casa }).lines);

// 🔴 Falla con: un plan que la revisión rechazó, o que no pudo juzgar, se aprueba solo porque el modo no pide una persona;
// la que aprueba con notas no alcanza; o el pedido no dice quién aprobó el plan, tampoco el que cerró la coordinadora.
function cierraSoloConElAprobado(sid, firma) {
  const E = conCoordinadora('Rutina');
  conPlan(E, sid, 'Rutina');
  for (const [resultado, veredicto] of [[RECHAZADO, 'rechazado'], [SIN_VEREDICTO, 'sin-veredicto']]) {
    revisar(E, firma, sid, resultado);
    const r = aprobar(E, firma, sid);
    assert.notEqual(r.status, 0, `${veredicto}: ${r.stderr}`);
    assert.match(r.stderr, new RegExp(`la revisión dijo ${veredicto}`));
    assert.deepEqual([aprobado(E, sid), aprobados(E)], [false, []], veredicto);
  }
  // la misma corrida, con una revisión que aprueba con notas: cierra, así que lo de arriba lo frenó el veredicto
  const rev = revisar(E, firma, sid, CON_NOTAS);
  assert.equal(rev.informativa, false, rev.motivo);
  assert.match(rev.anotada, /aprobado-con-notas/);
  ok(aprobar(E, firma, sid));
  assert.deepEqual([aprobado(E, sid), aprobados(E)], [true, [['revision', 'modo']]]);
  const { planApproval } = E.leer(sid);
  assert.match(JSON.stringify(planApproval), new RegExp(`aprobado-con-notas.*lanzada por la sesión ${firma}`));
  const lineas = lineasDelPedido(E);
  assert.ok(lineas.some((l) => l === 'Aprobó el plan: la revisión automática (aprobado) · lo elige el modo'), lineas.join('\n'));
}
test('T10 LaPropiaSesion_CierraSoloConElAprobadoDeLaRevision @story-9.10 @ac-9 @ac-10', () => cierraSoloConElAprobado('s-pm10', 's-pm10'));
test('T11 LaCoordinadora_CierraSoloConElAprobado_YElPedidoLoDice @story-9.10 @ac-9 @ac-10 @ac-14', () => cierraSoloConElAprobado('s-pm11', COORD));

const HUELLA = 'a1b2c3d4e5f60718';
/** El perfil que le delega a la coordinadora la aprobación del plan en esta máquina. */
const PERFIL = { relay_session: 'coordinadora', delegated_signing: ['plan-approval'], owner_only: [], delegated_machines: [{ id: HUELLA, label: 'Máquina de prueba' }] };
const delegacion = (o) => DS.delegaSinVentana({ ...o, perfil: () => PERFIL, huella: () => ({ huella: HUELLA }) });
const PEDIR = `node "${path.join(SCRIPTS, 'marker.js').replace(/\\/g, '/')}" complete-step approve-plan --approved revisado`;

/** Las sesiones abiertas (`{ <sesión>: <carpeta> }`) y la lista de firmas prendida. Devuelve el perfil que lee la lista. */
function conLista(E, sesiones) {
  fs.mkdirSync(path.join(E.casa, '.claude', 'sessions'), { recursive: true });
  for (const [sid, cwd] of Object.entries(sesiones)) {
    fs.writeFileSync(path.join(E.casa, '.claude', 'sessions', `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name: sid, status: 'idle', cwd }));
  }
  fs.writeFileSync(path.join(E.casa, '.claude', 'tycon.json'), JSON.stringify({ approvals: { signature_list: 'on' } }));
  const arnes = path.join(E.casa, 'perfil-del-equipo');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'team-profile.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  return { arnes, env: {} };
}
/** `fn` con la coordinadora confirmada por ese perfil, no por el del arnés que corre la prueba. */
function conPerfil(lista, fn) {
  const antes = OA.coordinadoraConfirmada;
  OA.coordinadoraConfirmada = (casa, o = {}) => antes(casa, { arnes: lista.arnes, ...o });
  try { return fn(); } finally { OA.coordinadoraConfirmada = antes; }
}

// 🔴 Falla con: el perfil que delega la aprobación del plan le gana al modo que pide una persona.
test('T12 TocaUnaPersona_FrenaYNoSeDelega @story-9.10 @ac-11', () => {
  const pideUna = (nombre) => `el modo ${nombre} pide una persona`;
  const CASOS = [['Rutina con persona', true, pideUna('Rutina con persona')], ['Mejora', false, 'el modo de esta corrida no tiene Revisar el plan (Mejora)'], ['Rutina', true, null]];
  for (const [nombre, conRevision, motivo] of CASOS) {
    const E = conCoordinadora(nombre);
    conPlan(E, 's-pm12', nombre);
    const lista = conLista(E, { 's-pm12': E.dir, [COORD]: E.casa });
    const seDelega = conPerfil(lista, () => DR.delegable({ firma: 'plan-approval', destino: 's-pm12', casa: E.casa, palabras: ow.canonica(PEDIR), cwd: E.dir, delegacion, plataforma: 'darwin', ...lista }));
    const dePersona = DR.deUnaPersona({ firma: 'plan-approval', casa: E.casa, destino: 's-pm12' });
    const paraDelegar = PR.planParaDelegar({ estado: E.estado(), destino: 's-pm12' });
    if (!motivo) {
      // el mismo perfil, con el modo que lo deja a la revisión, sí delega: lo de arriba lo frenó el modo
      assert.deepEqual([seDelega.ok, dePersona, paraDelegar], [true, null, null], JSON.stringify(seDelega));
      continue;
    }
    assert.ok(paraDelegar && paraDelegar.motivo.includes(motivo), `${nombre}: ${JSON.stringify(paraDelegar)}`);
    assert.equal(dePersona, paraDelegar.motivo);
    assert.deepEqual([seDelega.ok, seDelega.aLaPersona, seDelega.motivo], [false, true, paraDelegar.motivo]);
    if (conRevision) {
      const rev = revisar(E, 's-pm12', 's-pm12', APROBADO);
      assert.ok(rev.informativa && rev.motivo.includes(motivo), rev.motivo);
    }
    for (const firma of ['s-pm12', COORD]) {
      const r = aprobar(E, firma, 's-pm12');
      assert.notEqual(r.status, 0, `${nombre}, ${firma}`);
      assert.ok(r.stderr.includes(motivo), `${nombre}, ${firma}: ${r.stderr}`);
    }
    assert.equal(aprobado(E, 's-pm12'), false);
    assert.deepEqual(aprobados(E), []);
  }
});

// 🔴 Falla con: con la persona ausente, el plan que le toca no queda en su lista, o abre un cuadro que nadie contesta, o
// frena a la corrida de al lado, que no la necesita.
test('T13 PersonaAusente_EsperaEnSuLista_YLaOtraSigue @story-9.10 @ac-12', { skip: SIN_DELEGAR }, () => {
  const E = conCoordinadora('Rutina con persona');
  conPlan(E, 's-espera', 'Rutina con persona');
  // la otra corrida, con otra historia en otro repo de la misma máquina
  const R = MR.repoDePrueba({ historia: 'specs/story-9.8-otra.md' });
  fs.writeFileSync(R.story, fs.readFileSync(R.story, 'utf8').replaceAll('9.9', '9.8'));
  MR.elegir({ casa: E.casa, dir: R.dir, tree: E.tree, nombre: 'Rutina', historia: '9.8' });
  conPlan(E, 's-sigue', 'Rutina', { ...R, id: '9.8' });
  const lista = conLista(E, { 's-espera': E.dir, 's-sigue': R.dir, [COORD]: E.casa });
  fs.writeFileSync(path.join(E.estado(), 'owner-away.json'), JSON.stringify({ setAt: new Date().toISOString(), quien: 'prueba', frase: 'me voy' }));
  const motivo = 'el modo Rutina con persona pide una persona';

  revisar(E, 's-espera', 's-espera', APROBADO);
  const sola = aprobar(E, 's-espera', 's-espera');
  assert.notEqual(sola.status, 0);
  assert.ok(sola.stderr.includes(motivo), sola.stderr);
  // la sesión pide la firma: el freno no abre un cuadro, la anota para la persona
  const evento = { session_id: 's-espera', tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: PEDIR }, cwd: E.dir, permission_mode: 'default' };
  const { pedida, sigue } = conPerfil(lista, () => ({
    pedida: ow.decidir({ evento, escapes: [], arbol: arbolDelFreno(), plataforma: 'darwin', pid: 201, casa: E.casa, ahora: Date.now(), delegacion, clasificar: () => null, comprobar: () => null, aprobador: () => ({ label: 'Lo aprobás vos' }), lista }),
    sigue: sl.siguiente({ casa: E.casa, sesion: COORD, ahora: Date.now(), delegacion, ...lista }),
  }));
  assert.equal(pedida.decision, 'deny', pedida.texto);
  assert.match(pedida.texto, /ya quedó anotado en su lista/);
  assert.match(pedida.texto, /No muestres el cuadro/);
  assert.ok(pedida.texto.includes(motivo), pedida.texto);
  // lo que ve la coordinadora con owner-next: es de la persona, y no se le muestra a quien no está
  assert.deepEqual([sigue.tipo, sigue.firma, sigue.destino], ['firma', 'plan-approval', 's-espera'], JSON.stringify(sigue));
  // `owner-next` de verdad: lee solo que la persona no está. Lo corre la sesión del renglón, que también lo ve
  const pasada = ok(E.correr('../../../scripts/tools/coordination.js', ['owner-next'], 's-espera')).stdout;
  assert.ok(pasada.includes(`Renglón ${sigue.id}. El dueño está ausente`), `${sigue.id}: ${pasada}`);
  assert.doesNotMatch(pasada, /AskUserQuestion/);
  assert.equal(aprobado(E, 's-espera'), false);

  // la otra corrida, de rutina, la aprueba su revisión con la persona ausente
  revisar(E, 's-sigue', 's-sigue', APROBADO);
  ok(aprobar(E, 's-sigue', 's-sigue'));
  assert.deepEqual([aprobado(E, 's-sigue'), aprobado(E, 's-espera')], [true, false]);
  assert.deepEqual(aprobados(E), [['revision', 'modo']]);
});

// 🔴 Falla con: con el modo de fábrica de siempre, una historia de un producto cambia de aprobador, para un lado o el otro.
test('T14 ElMismoAprobador_ConYSinModo_EnElProductoDePrueba @story-9.10 @ac-16', () => {
  const MIGRACION = 'Lab-Backend/database/migrations/001_columna.sql';
  const CASOS = [
    { id: '7.1', archivo: 'Lab-Backend/src/Clientes/ClienteEndpoint.cs', espera: 'revision' },
    { id: '7.2', archivo: MIGRACION, espera: 'persona' },
    { id: '7.3', archivo: 'Lab-Backend/src/Clientes/ClienteEndpoint.cs', sensible: 'plata', espera: 'persona' },
    { id: '7.4', archivo: 'Lab-Backend/src/Clientes/ClienteEndpoint.cs', enElPlan: MIGRACION, espera: 'persona' },
    { id: '7.5', archivo: 'Lab-Formularios/forms/pedido/index.tsx', espera: 'revision' },
  ];
  LAB.conBase({ tmp: MR.tmp('pm-lab-') }, ({ repos }) => {
    const casa = MR.tmp('pm-casa-');
    const reg = WMC.record({ live: true, repo: repos['Lab-Backend'], casa, sesion: 'lab', presencia: { causa: 'proceso' } });
    assert.ok(reg.ok, reg.motivo);
    const workMode = RM.workModeOf(reg.registro);
    assert.equal(workMode.id, 'new-feature');
    for (const { id, archivo, sensible, enElPlan, espera } of CASOS) {
      const storyFile = path.join(repos['Lab-Historias'], 'specs', 'cobranza', 'stories', `${id.replace('.', '-')}-caso.md`);
      fs.writeFileSync(storyFile, ['---', `story: "${id}"`, 'title: "caso"', 'status: ready-for-dev', ...(sensible ? [`sensible: ${sensible}`] : []), 'files_to_modify:', `  - ${archivo}`, '---', '', `# Story ${id}`, ''].join('\n'));
      const planText = `# Plan\n\n## Archivos\n\n- ${archivo}\n${enElPlan ? `- ${enElPlan}\n` : ''}`;
      const marker = { storyId: id, storyPath: storyFile, repoPath: repos['Lab-Backend'], startedAt: '2026-12-06T12:00:00Z' };
      const quien = (m) => PR.approverOf({ marker: m, storyFile, planText });
      const sin = quien(marker);
      const con = quien({ ...marker, workMode });
      assert.deepEqual([sin.quien, con.quien], [espera, espera], `${id}: sin modo, ${sin.motivo}; con modo, ${con.motivo}`);
    }
  });
});
