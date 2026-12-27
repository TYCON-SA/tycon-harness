#!/usr/bin/env node
'use strict';
// run-facts.test.js — «la corrida leída» (lib/run-facts.js): lo que se lee de una corrida sin decidir nada. steps.js,
// run-mode.js y work-modes.js devuelven los mismos objetos, run-facts.js no carga ningún otro archivo de código, y
// `checkOn` pide dónde anotar: la de run-mode.js sigue anotando en `gates.log` cuando no se lo dicen.
//
// stable-data: sin red ni disco; la carga se mira en un proceso aparte, en una casa de prueba, contando sólo lo que se pide
// desde que empieza a cargar run-facts.js.
// Correr: node --test skills/tycon-pipeline/scripts/tests/run-facts.test.js < /dev/null

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const LIB = path.join(SCRIPTS, 'lib');
const { casaDePrueba } = require(path.join(RAIZ, 'scripts', 'lib', 'lab-home.js'));
const RF = require(path.join(LIB, 'run-facts.js'));
const S = require(path.join(LIB, 'steps.js'));
const RM = require(path.join(LIB, 'run-mode.js'));
const WM = require(path.join(RAIZ, 'scripts', 'lib', 'work-modes.js'));

const conModo = (extra) => ({ stepScheme: 2, stepsCompleted: [], stepsPending: [], repoPath: '/r', ...extra });

test('T1 RunFacts_LosQueReenvian_DevuelvenElMismoObjeto', () => {
  const pares = {
    'steps.SCHEME': [S.SCHEME, RF.SCHEME], 'steps.STEPS': [S.STEPS, RF.STEPS], 'steps.CLOSE_STEP': [S.CLOSE_STEP, RF.CLOSE_STEP],
    'steps.OLD_IDS': [S.OLD_IDS, RF.OLD_IDS], 'steps.byId': [S.byId, RF.byId], 'steps.schemeOf': [S.schemeOf, RF.schemeOf],
    'steps.isDone': [S.isDone, RF.isDone], 'steps.isPending': [S.isPending, RF.isPending],
    'steps.pendingSteps': [S.pendingSteps, RF.pendingSteps], 'steps.reviewersClose': [S.reviewersClose, RF.reviewersClose],
    'run-mode.has': [RM.has, RF.has], 'run-mode.capOf': [RM.capOf, RF.capOf], 'work-modes.MODE_CHECKS': [WM.MODE_CHECKS, RF.MODE_CHECKS],
  };
  for (const [nombre, [a, b]] of Object.entries(pares)) assert.ok(a !== undefined && a === b, `${nombre} no es el de run-facts.js`);
});

test('T2 RunFacts_NoCargaOtroArchivoDeCodigo', () => {
  const casa = casaDePrueba('run-facts');
  try {
    // Cuenta sólo lo que se pide desde que empieza a cargar run-facts.js: lo que el proceso ya traía antes no es suyo (en
    // Windows, el corredor de suites le suma por el entorno la pieza que sigue la casa de prueba, con las suyas). Se
    // anota cada pedido, no lo que queda en la caché: un archivo que ya venía cargado y run-facts.js pide también cuenta.
    const guion = [
      "const Module = require('module');",
      'const requested = new Set();',
      'const load = Module._load;',
      'Module._load = function (request, parent, ...rest) {',
      '  if (!Module.isBuiltin(request)) requested.add(Module._resolveFilename(request, parent));',
      '  return load.call(this, request, parent, ...rest);',
      '};',
      `require(${JSON.stringify(path.join(LIB, 'run-facts.js'))});`,
      'process.stdout.write(JSON.stringify([...requested]));',
    ].join('\n');
    const r = spawnSync(process.execPath, ['-e', guion], { encoding: 'utf8', env: casa.env, windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    const cargados = JSON.parse(r.stdout).map((f) => path.basename(f)).sort();
    assert.deepEqual(cargados, ['run-facts.js', 'steps.json']);
  } finally {
    casa.limpiar();
  }
});

test('T3 CheckOn_SinDondeAnotar_EsUnErrorDeQuienLlama', () => {
  assert.throws(() => RF.checkOn(conModo({ workMode: { id: 'm', pasos: ['run-tests'] } }), 'coverage_min'), /necesita `log`/);
  assert.throws(() => RF.checkOn(null, 'coverage_min'), /necesita `log`/);
});

test('T4 CheckOn_RunModeYRunFacts_LaMismaRespuestaYElMismoAviso', () => {
  const marcadores = [
    null,
    conModo({}),
    conModo({ workMode: { id: 'm', pasos: ['run-tests'] } }),
    conModo({ workMode: { id: 'm', pasos: ['run-tests'], checks: { coverage_min: true } } }),
    conModo({ workMode: { id: 'm', pasos: ['run-tests'], checks: { coverage_min: false } } }),
    conModo({ workMode: { id: 'm', pasos: ['implement'], checks: { coverage_min: true } } }),
    conModo({ workMode: { id: 'm', pasos: ['run-tests'], checks: { coverage_min: 'si' } } }),
    conModo({ workMode: { id: 'm', pasos: ['run-tests'], checks: [] } }),
  ];
  for (const m of marcadores) {
    for (const c of RF.MODE_CHECKS.map((x) => x.id)) {
      const avisosRM = [];
      const avisosRF = [];
      assert.equal(RM.checkOn(m, c, { log: (o) => avisosRM.push(o) }), RF.checkOn(m, c, { log: (o) => avisosRF.push(o) }), `${c} con ${JSON.stringify(m)}`);
      assert.deepEqual(avisosRM, avisosRF);
    }
  }
});

test('T5 CheckOn_CasillaQueNoExiste_FrenaEnLosDos', () => {
  const m = conModo({ workMode: { id: 'm', pasos: ['run-tests'], checks: { coverage_min: true } } });
  assert.throws(() => RF.checkOn(m, 'no-existe', { log: () => {} }), /no es una casilla de MODE_CHECKS/);
  assert.throws(() => RM.checkOn(m, 'no-existe', { log: () => {} }), /no es una casilla de MODE_CHECKS/);
  // con la casilla en regla, run-mode.js no pide dónde anotar: no hay nada que anotar
  assert.equal(RM.checkOn(m, 'coverage_min'), true);
});
