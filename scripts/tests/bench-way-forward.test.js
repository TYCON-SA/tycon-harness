#!/usr/bin/env node
/**
 * bench-way-forward.test.js — el banco no deja pasar un freno que para sin decir cómo seguir.
 *
 * Un freno que para y no dice qué hacer deja al agente improvisando: reintenta por otro camino o esquiva el freno. El
 * banco clasifica el cartel de cada caso que frena (`comando`, `llano`, `callejon`) y un callejón es un rojo, salvo que
 * esté en la deuda de antes del requisito (`scripts/controls-bench/cases/way-forward-debt.json`), que sólo se achica.
 *
 * 🔴 Las mutaciones que más pesan: T1 (un callejón nuevo que pasa en verde), T3 (una deuda pagada que queda en la
 * lista y la deja crecer de nuevo en silencio), T6 (una deuda que nombra un caso que no existe o que no frena).
 *
 * Cada caso arma frenos de juguete en una carpeta temporal y le pasa al banco su propia lista de casos y su propia deuda
 * (TYCON_BENCH_CASES_DIR, TYCON_BENCH_WAY_FORWARD_DEBT): nunca corre los casos reales.
 *
 * Correr: node --test scripts/tests/bench-way-forward.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const RUNNER = path.join(ROOT, 'scripts', 'controls-bench', 'runner.js');

/** Un banco de juguete: un freno por cartel, la deuda dada, y el resultado de correrlo. */
function bench(t, carteles, debt, extraArgs = []) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-way-forward-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const casos = path.join(tmp, 'casos');
  fs.mkdirSync(casos);
  const hooks = Object.entries(carteles).map(([id, cartel]) => {
    const p = path.join(tmp, `${id}.sh`);
    const renglones = cartel.split('\n').map((l) => `printf '%s\\n' ${JSON.stringify(l)} >&2`).join('\n');
    fs.writeFileSync(p, `#!/usr/bin/env bash\ncat > /dev/null\n${renglones}\nexit 2\n`);
    fs.chmodSync(p, 0o755);
    return { hook: id, script: p, event: 'PreToolUse', cases: [{ id, type: 'must-block', stdin: { session_id: 'bench-wf', tool_name: 'Bash', tool_input: { command: 'true' } }, expect: { exit: 2 } }] };
  });
  fs.writeFileSync(path.join(casos, '99-salidas.json'), JSON.stringify({ hooks }, null, 2));
  const debtFile = path.join(tmp, 'deuda.json');
  if (typeof debt === 'string') fs.writeFileSync(debtFile, debt);
  else fs.writeFileSync(debtFile, JSON.stringify({ cases: debt }, null, 2));
  const informe = path.join(tmp, 'informe.json');
  const r = spawnSync(process.execPath, [RUNNER, '--tool', 'claude', '--json', informe, ...extraArgs], {
    env: { ...process.env, TYCON_BENCH_CASES_DIR: casos, TYCON_BENCH_WAY_FORWARD_DEBT: debtFile },
    encoding: 'utf8', timeout: 120000,
  });
  let rep = null;
  try { rep = JSON.parse(fs.readFileSync(informe, 'utf8')); } catch { rep = null; }
  return { status: r.status, out: `${r.stdout}${r.stderr}`, rep };
}

test('T1 NewDeadEnd_IsRed — un freno nuevo que para sin decir cómo seguir pone rojo el banco y dice qué falta', (t) => {
  const r = bench(t, { 'sin-salida': 'No se puede.' }, {});
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, /sin-salida — frena sin decir cómo seguir: sumale al cartel un renglón «Cómo seguir: …»/);
});

test('T2 DebtCovers_GreenAndNamed — el callejón de antes, declarado en la deuda, no es rojo y se nombra igual', (t) => {
  const r = bench(t, { 'sin-salida': 'No se puede.' }, { 'sin-salida.sh': ['sin-salida'] });
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.out, /callejón sin salida: 99-salidas\.json · sin-salida/);
  assert.match(r.out, /deuda sin salida: 1 \(vieja: 0\)/);
  assert.deepStrictEqual(r.rep && r.rep.wayForwardDebt, { declared: 1, stale: 0 });
});

test('T3 PaidDebt_IsRed — un caso de la deuda que ya dice cómo seguir es un rojo hasta que sale de la lista', (t) => {
  const r = bench(t, { 'ya-dice': 'Frenado.\nCómo seguir: pedile a la persona que lo apruebe.' }, { 'ya-dice.sh': ['ya-dice'] });
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, /DEUDA VIEJA: ya-dice\.sh::ya-dice ya dice cómo seguir — sacalo de way-forward-debt\.json/);
});

test('T4 DebtWithoutCase_IsRed_UnlessFilteredOut — una deuda de un caso que no existe es un rojo; un filtro que la deja afuera no la juzga', (t) => {
  const r = bench(t, { 'con-salida': 'Frenado.\nCómo seguir: corré sólo el archivo tocado.' }, { 'fantasma.sh': ['fantasma'] });
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, /DEUDA VIEJA: fantasma\.sh::fantasma no está en la lista de casos/);
  const f = bench(t, { 'con-salida': 'Frenado.\nCómo seguir: corré sólo el archivo tocado.' }, { 'fantasma.sh': ['fantasma'] }, ['--only', 'con-salida']);
  assert.strictEqual(f.status, 0, f.out);
  assert.doesNotMatch(f.out, /DEUDA VIEJA/);
});

test('T5 Classifier_ReadsTheWayForward — «Cómo seguir:», un guion seguido de una opción y un cartel en JSON cuentan; en mitad de una línea, no', () => {
  const { clasificarCartel } = require(RUNNER);
  assert.strictEqual(clasificarCartel('Frenado.\nCómo seguir: pedile la firma a la persona.'), 'llano');
  assert.strictEqual(clasificarCartel('Frenado.\n   Cómo seguir: volvé a correr el comando.'), 'llano');
  assert.strictEqual(clasificarCartel('{"decision":"block","reason":"Frenado.\\nCómo seguir: arreglá la prueba."}'), 'llano');
  assert.strictEqual(clasificarCartel('Antes de cerrar, corré: node "/h/a b/retro-heartbeat.js" --repo x'), 'comando');
  assert.strictEqual(clasificarCartel('Frenado. Cómo seguir: escrito en mitad de la línea.'), 'callejon');
  assert.strictEqual(clasificarCartel('No se puede.'), 'callejon');
});

test('T6 RealDebt_NamesOnlyRealBlockingCases — la deuda del banco nombra sólo casos que existen y frenan, sin repetidos', () => {
  const doc = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'controls-bench', 'cases', 'way-forward-debt.json'), 'utf8'));
  assert.ok(doc.cases && typeof doc.cases === 'object', 'trae «cases»');
  const env = { ...process.env };
  delete env.TYCON_BENCH_CASES_DIR;
  const r = spawnSync(process.execPath, [RUNNER, '--list'], { env, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stderr);
  const types = new Map(r.stdout.split('\n').map((l) => /^(\S+::\S+) \[([a-z-]+)\]/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
  const seen = new Set();
  for (const [hook, ids] of Object.entries(doc.cases)) {
    for (const id of ids) {
      const key = `${hook}::${id}`;
      assert.ok(!seen.has(key), `repetido: ${key}`);
      seen.add(key);
      assert.strictEqual(types.get(key), 'must-block', `${key}: ${types.has(key) ? 'no es un caso que frena' : 'no está en la lista de casos'}`);
    }
  }
});

test('T7 UnreadableDebt_CoversNothing — una deuda ilegible no tapa nada: lo dice y el callejón es rojo', (t) => {
  const r = bench(t, { 'sin-salida': 'No se puede.' }, '{ no es json');
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, /way-forward-debt\.json no se pudo leer/);
  assert.match(r.out, /frena sin decir cómo seguir/);
});
