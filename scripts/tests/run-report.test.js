#!/usr/bin/env node
/**
 * run-report.test.js — red de `scripts/metrics/run-report.js` (T-525): el informe de una ejecución larga o trabada.
 *
 * Lo que fija, y por qué cada caso:
 *   · dónde se trabó: el paso que se llevó más tiempo va primero, y si es una espera de la persona lo dice;
 *   · qué le faltó a la historia: los rechazos del plan se cuentan de `gates.log` y sólo los de ESTA corrida (otra
 *     historia, u otra corrida de la misma, no suman); el tipo de hallazgo que más se repite y los archivos que nombra
 *     salen de los resultados de la revisión del plan;
 *   · qué habría que cambiar: con 3 o más rechazos por suposiciones falsas, pide que la historia describa los archivos
 *     que el plan supuso mal; con un freno que frenó varias veces, lo nombra; con más de 2 vueltas de revisores, lo dice;
 *   · sin datos de la revisión del plan dice «no medido», nunca 0 rechazos.
 *
 * Todo contra una carpeta de corrida y un estado de mentira en un tmpdir: no lee el estado real.
 *
 * Correr: node scripts/tests/run-report.test.js
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const MOD = path.resolve(__dirname, '..', 'metrics', 'run-report.js');

let n = 0;
function t(name, fn) {
  n++;
  try { fn(); console.log(`  ok ${n} - ${name}`); } catch (e) { console.error(`  FAIL ${n} - ${name}\n    ${e && e.message}`); process.exitCode = 1; }
}

const INICIO = '2026-12-04T10:00:00.000Z';
const CIERRE = '2026-12-05T20:00:00.000Z';
const H = 3600 * 1000;
const iso = (ms) => new Date(Date.parse(INICIO) + ms).toISOString();

function revision({ veredicto, ts, story = '9.1', corrida = INICIO }) {
  return JSON.stringify({ ts, name: 'plan-review', status: 'ok', story, veredicto, hallazgos: 1, corrida: { storyId: story, startedAt: corrida } });
}

function resultado(dir, sesion, ts, veredicto, hallazgos) {
  const sello = ts.replace(/:/g, '-').replace(/\.\d+Z$/, 'Z');
  fs.writeFileSync(path.join(dir, `${sesion}.${sello}.abcd.resultado.json`), JSON.stringify({ modo: 'plan', veredicto, confirmed: hallazgos }));
}

/** Una corrida como la 8.341: el plan rechazado 4 veces por suposiciones falsas, 4 vueltas de revisores, un freno que frenó 4 veces. */
function escenario({ conRevisiones = true } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'informe-corrida-'));
  const estado = path.join(tmp, 'estado');
  const runDir = path.join(tmp, 'repo', '.advisors', 'pipeline-runs', '9.1-20261204100000');
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(estado, { recursive: true });
  const frenos = [1, 2, 3, 4].map((i) => ({ ts: iso(26 * H + i * 60000), name: 'ledger-visible', status: 'blocked', storyId: '9.1' }));
  frenos.push({ ts: iso(26 * H), name: 'atdd-preedit', status: 'blocked', story: '9.1' });
  const dump = {
    archivedAt: CIERRE,
    marker: {
      storyId: '9.1',
      startedAt: INICIO,
      estimate_min: 120,
      sessionId: 'ses-2',
      sesiones: [{ id: 'ses-1' }, { id: 'ses-2' }],
      stepTimings: {
        start: { startedAt: iso(0), completedAt: iso(1000) },
        'validate-story': { startedAt: iso(2000), completedAt: iso(10 * 60000) },
        plan: { startedAt: iso(11 * 60000), completedAt: iso(15 * 60000) },
        'approve-plan': { startedAt: iso(16 * 60000), completedAt: iso(25 * H) },
        implement: { startedAt: iso(25 * H), completedAt: iso(26 * H) },
        'run-tests': { startedAt: iso(26 * H), completedAt: iso(28 * H) },
        reviewers: { startedAt: iso(28 * H), completedAt: iso(29 * H), rounds: 4 },
        'prepare-commit': { startedAt: iso(29 * H), completedAt: iso(30 * H) },
      },
    },
    gates: frenos,
  };
  fs.writeFileSync(path.join(runDir, 'timing-dump-2026-12-05T2000.json'), JSON.stringify(dump));
  if (!conRevisiones) return { tmp, estado, runDir };

  const lineas = [];
  // de otra historia y de una corrida anterior de la misma: no cuentan
  lineas.push(revision({ veredicto: 'rechazado', ts: iso(30 * 60000), story: '7.7' }));
  lineas.push(revision({ veredicto: 'rechazado', ts: iso(31 * 60000), corrida: '2026-12-01T10:00:00.000Z' }));
  const res = path.join(estado, 'plan-review', 'revisora', 'resultados');
  fs.mkdirSync(res, { recursive: true });
  const veredictos = ['rechazado', 'rechazado', 'rechazado', 'rechazado', 'aprobado-con-notas'];
  veredictos.forEach((v, i) => {
    const ts = iso((1 + i) * H);
    lineas.push(revision({ veredicto: v, ts }));
    const archivo = i % 2 ? 'scripts/site/shared-board.js' : 'scripts/tools/office/board-core.js';
    resultado(res, i < 3 ? 'ses-1' : 'ses-2', iso((1 + i) * H - 5000), v, [
      { severity: 'bug', file: archivo, summary: `el plan supone que ${archivo} devuelve las filas`, lens: 'suposicion-falsa' },
      { severity: 'robustness', adjusted_severity: 'nit', file: 'scripts/otro.js', summary: 'un detalle', lens: 'suposicion-falsa' },
    ]);
  });
  // de otra sesión que no es de la corrida: no cuenta
  resultado(res, 'ses-ajena', iso(2 * H), 'rechazado', [{ severity: 'bug', file: 'nada.js', summary: 'ajeno', lens: 'cambio-de-historia' }]);
  fs.writeFileSync(path.join(estado, 'gates.log'), `${lineas.join('\n')}\n`);
  return { tmp, estado, runDir };
}

const R = require(MOD);

t('dónde se trabó: la aprobación del plan va primero y se dice que es una espera', () => {
  const { estado, runDir } = escenario();
  const inf = R.informe({ runDir, stateDir: estado });
  assert.strictEqual(inf.historia, '9.1');
  assert.ok(inf.trabado.length >= 1, 'sin pasos trabados');
  assert.strictEqual(inf.trabado[0].paso, 'approve-plan');
  assert.strictEqual(inf.trabado[0].espera, true);
});

t('qué le faltó: cuenta sólo los rechazos del plan de esta corrida', () => {
  const { estado, runDir } = escenario();
  const inf = R.informe({ runDir, stateDir: estado });
  assert.strictEqual(inf.plan.medido, true);
  assert.strictEqual(inf.plan.revisiones, 5);
  assert.strictEqual(inf.plan.rechazos, 4);
  assert.strictEqual(inf.plan.aprobado, true);
  assert.strictEqual(inf.plan.mayor_pausa.ms, H, 'las revisiones van de a una por hora');
});

t('qué le faltó: el tipo de hallazgo que se repite y los archivos que el plan supuso mal (sin los detalles menores)', () => {
  const { estado, runDir } = escenario();
  const inf = R.informe({ runDir, stateDir: estado });
  assert.strictEqual(inf.plan.lente_principal, 'suposicion-falsa');
  const archivos = inf.plan.archivos.map(([a]) => a);
  assert.deepStrictEqual(archivos.slice(0, 2).sort(), ['scripts/site/shared-board.js', 'scripts/tools/office/board-core.js']);
  assert.ok(!archivos.includes('scripts/otro.js'), 'un hallazgo bajado a detalle menor no nombra su archivo');
  assert.ok(!archivos.includes('nada.js'), 'una sesión ajena a la corrida no suma');
});

t('qué habría que cambiar: la historia describe los archivos supuestos mal, el freno repetido y las vueltas de revisores', () => {
  const { estado, runDir } = escenario();
  const inf = R.informe({ runDir, stateDir: estado });
  const todo = inf.cambiar.join('\n');
  assert.match(todo, /shared-board\.js/);
  assert.match(todo, /ledger-visible.*4 veces/);
  assert.match(todo, /4 vueltas de revisores/);
  assert.ok(!/atdd-preedit/.test(todo), 'un freno que frenó una sola vez no es un patrón');
});

t('qué le faltó: un plan rechazado por demasiado complicado se nombra en palabras de la persona (T-2220)', () => {
  const { estado, runDir } = escenario();
  const res = path.join(estado, 'plan-review', 'revisora', 'resultados');
  for (const f of fs.readdirSync(res)) {
    const p = path.join(res, f);
    fs.writeFileSync(p, fs.readFileSync(p, 'utf8').split('suposicion-falsa').join('demasiado-complicado'));
  }
  const inf = R.informe({ runDir, stateDir: estado });
  assert.strictEqual(inf.plan.lente_principal, 'demasiado-complicado');
  assert.match(inf.falto.join('\n'), /lo que más se repitió: el plan era más grande que el problema/);
});

t('sin la revisión del plan registrada, dice «no medido» y no inventa cero rechazos', () => {
  const { estado, runDir } = escenario({ conRevisiones: false });
  const inf = R.informe({ runDir, stateDir: estado });
  assert.strictEqual(inf.plan.medido, false);
  assert.strictEqual(inf.plan.rechazos, null);
  assert.match(R.texto(inf), /no medid/);
});

t('el texto tiene las tres preguntas y la línea de comandos lo imprime', () => {
  const { estado, runDir } = escenario();
  const r = spawnSync(process.execPath, [MOD, runDir, '--state', estado], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dónde se trabó/);
  assert.match(r.stdout, /Qué le faltó a la historia/);
  assert.match(r.stdout, /Qué habría que cambiar/);
  const j = spawnSync(process.execPath, [MOD, runDir, '--state', estado, '--json'], { encoding: 'utf8' });
  assert.strictEqual(JSON.parse(j.stdout).plan.rechazos, 4);
});

t('sin carpeta, o una carpeta sin volcado, sale 2', () => {
  assert.strictEqual(spawnSync(process.execPath, [MOD], { encoding: 'utf8' }).status, 2);
  const vacia = fs.mkdtempSync(path.join(os.tmpdir(), 'informe-vacio-'));
  assert.strictEqual(spawnSync(process.execPath, [MOD, vacia], { encoding: 'utf8' }).status, 2);
});

console.log(`1..${n}`);
