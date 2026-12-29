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
 *
 * El registro del modo y la corrida son de verdad (tests/lib/mode-run.js).
 *
 * stable-data: sin red; cada caso arma su casa, su perfil y su repo de git en temporales. El reloj es el de la máquina
 * porque el click del modo se mira contra él; ninguna aserción compara contra una fecha.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/plan-approval-by-mode.test.js < /dev/null
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const MR = require('./lib/mode-run.js');

const { RAIZ, SCRIPTS, git, modo } = MR;
const approvals = require(path.join(SCRIPTS, 'lib', 'approvals.js'));
const RM = require(path.join(SCRIPTS, 'lib', 'run-mode.js'));
const S = require(path.join(SCRIPTS, 'lib', 'steps.js'));
const pipeline = require(path.join(SCRIPTS, 'pipeline.js'));
const gate = require(path.join(RAIZ, 'scripts', 'ci', 'tycon-ci-gate.js'));
test.after(() => MR.limpiar());

const SIN_REGISTRO = 'sin-registro-de-aprobaciones';
const SIN_PLAN = 'sin-aprobacion-del-plan';
const INVALIDO = 'registro-de-aprobaciones-invalido';

const APAGADO = { plan: { on: false }, 'approve-plan': { on: false, checks: { by_person: false } } };
const MODOS = {
  'chico-con-historia': { ...modo('small-change', 'chico-con-historia', 'Chico con historia'), story: 'short' },
  'mejora-sin-plan': modo('improvement', 'mejora-sin-plan', 'Mejora sin plan', APAGADO),
};

const linea = (que) => `${JSON.stringify({ que, cuando: '2026-12-06T12:00:00Z', tipo: 'manual', quien: 'ana@example.com', via: 'prueba' })}\n`;
const ROSTER = { version: 1, story: '9.9', implementer: { kind: 'sesion-principal', session_id: 's1' },
  reviewers: [{ agent: 'tycon-plugin-security-basics', kind: 'subagente', model: 'opus' }], iterations: 1, registro_aprobaciones: 1 };

/** El entorno de una corrida sin modo: con las fechas de los modos apagadas, porque prendidas el arranque pide elegir uno. */
const sinModos = () => ({ NODE_OPTIONS: MR.cuentaDePrueba('', MR.llave({ dir: MR.tmp('pm-fechas-'), prendida: false }).NODE_OPTIONS).NODE_OPTIONS });
/** Una corrida abierta en el modo `nombre` (o sin modo), que llegó a los revisores: su carpeta y su lista de revisores. */
function corrida(sid, nombre) {
  const E = MR.entorno({ modos: MODOS, nombre, env: nombre ? {} : sinModos() });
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
