#!/usr/bin/env node
/**
 * portable-suites-red.test.js — de una suite roja, el corredor de las portables dice qué caso falló (T-954).
 *
 * El registro de la CI mostraba de la suite roja su código de salida y sus últimas ocho líneas, que en una suite de mil
 * casos son casos verdes y el conteo. La salida entera quedaba en un grupo plegado al final del registro, y en la cola
 * se leía «exit 1» sin saber qué caso. Ahora salen sus renglones de falla, y el primero va también al resumen final.
 *
 * 🔴 REGLA DE ADMISIÓN: cada caso trae escrita la mutación que lo pone en rojo.
 *
 * T4 a T7 (T-1029): una suite de la lista de sensibles a la carga que sale roja se repite una vez, sola, al final.
 *
 * stable-data: no lee fechas ni el reloj.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const PORTABLES = path.join(ROOT, 'scripts', 'tests', 'portable-suites.test.sh');

/**
 * Una raíz de juguete con la copia del corredor y las suites dadas ({ nombre: cuerpo }), todas portables. Con `sensibles`
 * ({ nombre: ficha }) escribe además la lista de las sensibles a la carga (T-1029); sin ella, el juguete no la trae.
 */
function juguete(suites, sensibles = null) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'portable-suites-red-')));
  const tests = path.join(root, 'scripts', 'tests');
  fs.mkdirSync(tests, { recursive: true });
  fs.copyFileSync(PORTABLES, path.join(tests, 'portable-suites.test.sh'));
  fs.writeFileSync(path.join(tests, 'suites.json'), JSON.stringify({
    diarias: Object.keys(suites).map((n) => ({ raiz: 'arnes', ruta: `tests/${n}`, requiere: [] })), semanales: [],
  }));
  for (const [n, cuerpo] of Object.entries(suites)) fs.writeFileSync(path.join(tests, n), cuerpo);
  if (sensibles) {
    fs.writeFileSync(path.join(tests, 'load-sensitive-suites.json'), JSON.stringify({
      suites: Object.fromEntries(Object.entries(sensibles).map(([n, ticket]) => [`tests/${n}`, { ticket }])),
    }));
  }
  return root;
}

/**
 * La salida del corredor de juguete, para el mensaje de un assert: cada renglón con «| » adelante. Si esta prueba falla,
 * el aviso de la cola lee del registro de la CI los renglones «· tests/<x> (exit N)» como suites rojas de verdad.
 */
const citar = (s) => s.replace(/^/gm, '| ');
// por eso los textos se comparan con assert.ok: assert.match, al fallar, imprime además el texto entero sin citar

function correr(root, ciOut = null) {
  const env = { ...process.env };
  // sin GITHUB_STEP_SUMMARY: corriendo en la CI, el juguete escribiría sus repeticiones en el resumen del trabajo de verdad
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_PORTABLE_ONLY', 'TYCON_PORTABLE_SHARD', 'TYCON_PORTABLE_SKIP', 'TYCON_PUBLIC_CI_OUT', 'GITHUB_STEP_SUMMARY']) delete env[k];
  Object.assign(env, { HOME: path.join(root, 'casa-real'), TYCON_PORTABLE_HOME: path.join(root, 'casa'), TYCON_SUITE_TIMES: 'off' });
  if (ciOut) Object.assign(env, { TYCON_PUBLIC_CI_OUT: ciOut, GITHUB_STEP_SUMMARY: path.join(ciOut, 'summary.md') });
  fs.mkdirSync(env.HOME);
  return spawnSync('bash', [path.join(root, 'scripts', 'tests', 'portable-suites.test.sh')], { env, encoding: 'utf8', timeout: 120000 });
}

// una suite de muchos casos con uno rojo en el medio, que termina con su conteo, como prod-access-guard.test.sh
const ROJA = [
  'echo "✅ guarda: caso inicial"',
  'echo "❌ guarda: T25 PeorComando_MenosDeUnSegundo (rc=0 en 1039 ms)"',
  'for i in $(seq 1 30); do echo "✅ guarda: caso $i"; done',
  'echo "— guarda: 31 ok, 1 fallos —"',
  'exit 1',
  '',
].join('\n');

test('T1 SuiteRoja_DiceQueCasoFallo — el renglón de la falla sale en el bloque de la suite y en el resumen final', () => {
  // 🔴 mutación: imprimir sólo las últimas ocho líneas (el caso rojo queda afuera), o no sumar la primera falla al
  //    renglón de `rojas`.
  const root = juguete({ 'roja.sh': ROJA, 'verde.sh': 'echo "✅ todo bien"\nexit 0\n' });
  try {
    const r = correr(root);
    const salida = `${r.stdout}${r.stderr}`;
    const aviso = citar(salida);
    assert.strictEqual(r.status, 1, aviso);
    const bloque = salida.slice(salida.indexOf('❌ roja.sh'));
    assert.ok(/T25 PeorComando_MenosDeUnSegundo/.test(bloque.split('suites-portables:')[0]), `el bloque de la suite roja no nombra el caso:\n${aviso}`);
    const resumen = salida.slice(salida.lastIndexOf('NO dieron verde'));
    assert.ok(/· tests\/roja\.sh \(exit 1\) — ❌ guarda: T25 PeorComando_MenosDeUnSegundo/.test(resumen), `el resumen final no nombra el caso:\n${aviso}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('T2 SuiteRojaSinRenglonDeFalla_QuedaComoAntes — sin un renglón de falla reconocible, salen sus últimas líneas', () => {
  // 🔴 mutación: imprimir un bloque «lo que falló» vacío, o sacar la cola de la salida.
  const root = juguete({ 'muda.sh': 'echo "preparando"\necho "algo se rompió adentro"\nexit 3\n' });
  try {
    const r = correr(root);
    const salida = `${r.stdout}${r.stderr}`;
    const aviso = citar(salida);
    assert.strictEqual(r.status, 1, aviso);
    assert.ok(/❌ muda\.sh — exit 3[^\n]*\n {5}preparando\n {5}algo se rompió adentro/.test(salida), aviso);
    assert.ok(!/lo que falló/.test(salida), aviso);
    assert.ok(/· tests\/muda\.sh \(exit 3\)\n/.test(salida), aviso);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('T3 SuiteDeBashConMAL_NombraElCasoYNoElConteo — «MAL  —» es una falla, y el conteo final ❌ no sube al resumen', () => {
  // 66 suites de bash marcan cada caso rojo con «  MAL  — …» y cierran con «❌ <suite>: N fallo(s)».
  // 🔴 mutación: sacar «MAL\s+—» de la expresión del corredor (el resumen nombra el conteo en vez del caso).
  const cuerpo = ['echo "  ok   — caso uno"', 'echo "  MAL  — caso dos: esperaba 2, dio 3"',
    'for i in $(seq 1 20); do echo "  ok   — caso $i"; done', 'echo "❌ mal-juguete: 1 fallo(s)"', 'exit 1', ''].join('\n');
  const root = juguete({ 'mal.sh': cuerpo });
  try {
    const r = correr(root);
    const salida = `${r.stdout}${r.stderr}`;
    const aviso = citar(salida);
    assert.strictEqual(r.status, 1, aviso);
    const resumen = salida.slice(salida.lastIndexOf('NO dieron verde'));
    assert.ok(/· tests\/mal\.sh \(exit 1\) — MAL {2}— caso dos: esperaba 2, dio 3/.test(resumen), aviso);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// T-1029: una suite que cuenta sus corridas en un archivo de la raíz de juguete; `rojasAntes` es cuántas veces sale roja
// antes de dar verde (Infinity: roja siempre). La primera falla nombra un caso, como prod-access-guard.test.sh.
function contadora(root, nombre, rojasAntes) {
  const c = path.join(root, `${nombre}.count`);
  return [
    `C="${c}"; n=$(cat "$C" 2>/dev/null || echo 0); echo $((n+1)) > "$C"`,
    `if [ "$n" -lt ${Number.isFinite(rojasAntes) ? rojasAntes : 999999} ]; then echo "❌ guarda: T25 PeorComando_MenosDeUnSegundo"; exit 1; fi`,
    'echo "✅ todo bien"', 'exit 0', '',
  ].join('\n');
}
const vueltas = (root, nombre) => Number(fs.readFileSync(path.join(root, `${nombre}.count`), 'utf8').trim());

test('T4 SensibleQueFallaUnaVez_SeRepiteSolaYNoFrena — verde en la repetición, la corrida da verde y lo anota', () => {
  // 🔴 mutaciones: no repetir (la corrida sale 1 y la suite corre una vez); repetir en seguida, al lado de otra (el
  //    «repito» sale antes que el verde de la lenta); no escribir portable-retries.json, el renglón «repetida» ni el resumen.
  const r0 = juguete({ 'lenta.sh': 'sleep 2\necho "✅ lenta"\nexit 0\n', 'flaky.sh': '' }, { 'flaky.sh': 'T-9001' });
  fs.writeFileSync(path.join(r0, 'scripts', 'tests', 'flaky.sh'), contadora(r0, 'flaky', 1));
  const ci = path.join(r0, 'ci-out');
  fs.mkdirSync(ci);
  try {
    const r = correr(r0, ci);
    const salida = `${r.stdout}${r.stderr}`;
    const aviso = citar(salida);
    assert.strictEqual(r.status, 0, aviso);
    assert.strictEqual(vueltas(r0, 'flaky'), 2, aviso);
    assert.ok(/🟠 flaky\.sh — exit 1 [^\n]*en la 1ª pasada: está en la lista de sensibles a la carga \(T-9001\)/.test(salida), aviso);
    const repito = salida.indexOf('repito 1 sensible(s) a la carga');
    assert.ok(repito > salida.indexOf('✅ lenta.sh'), `la repetición arrancó con otra suite corriendo:\n${aviso}`);
    assert.ok(/🟠 suites-portables: repetida tests\/flaky\.sh \(T-9001\): roja en la 1ª pasada \(exit 1\), verde sola en la repetición — no frena/.test(salida), aviso);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(ci, 'portable-retries.json'), 'utf8')),
      [{ suite: 'tests/flaky.sh', ticket: 'T-9001', first: 'red', first_reason: 'exit 1', second: 'green' }]);
    assert.ok(fs.existsSync(path.join(ci, 'portable-flaky.sh.primera.log')), 'la salida de la primera pasada no quedó aparte');
    assert.ok(/^- 🟠 suites-portables: repetida tests\/flaky\.sh \(T-9001\): .* — no frena$/m.test(fs.readFileSync(path.join(ci, 'summary.md'), 'utf8')),
      'la repetición no quedó en el resumen del trabajo');
  } finally {
    fs.rmSync(r0, { recursive: true, force: true });
  }
});

test('T5 SensibleRojaDosVeces_Frena — roja otra vez en la repetición, frena como cualquiera y lo dice', () => {
  // 🔴 mutaciones: dar verde a una sensible por estar en la lista (sale 0); repetirla más de una vez (corre 3 veces).
  const r0 = juguete({ 'roja.sh': '' }, { 'roja.sh': 'T-9002' });
  fs.writeFileSync(path.join(r0, 'scripts', 'tests', 'roja.sh'), contadora(r0, 'roja', Infinity));
  try {
    const r = correr(r0);
    const salida = `${r.stdout}${r.stderr}`;
    const aviso = citar(salida);
    assert.strictEqual(r.status, 1, aviso);
    assert.strictEqual(vueltas(r0, 'roja'), 2, aviso);
    assert.ok(/🟠 suites-portables: repetida tests\/roja\.sh \(T-9002\): roja en la 1ª pasada \(exit 1\), roja otra vez, sola — frena/.test(salida), aviso);
    const resumen = salida.slice(salida.lastIndexOf('NO dieron verde'));
    assert.ok(/· tests\/roja\.sh \(exit 1\) — roja también en la repetición, sola: dos veces seguidas — ❌ guarda: T25/.test(resumen), aviso);
  } finally {
    fs.rmSync(r0, { recursive: true, force: true });
  }
});

test('T6 SuiteFueraDeLaLista_NoSeRepite — la que no está en la lista sale roja a la primera, como antes', () => {
  // 🔴 mutación: repetir cualquier suite roja, esté o no en la lista (corre 2 veces y sale 0).
  const r0 = juguete({ 'otra.sh': '', 'listada.sh': 'echo "✅ ok"\nexit 0\n' }, { 'listada.sh': 'T-9003' });
  fs.writeFileSync(path.join(r0, 'scripts', 'tests', 'otra.sh'), contadora(r0, 'otra', 1));
  try {
    const r = correr(r0);
    const salida = `${r.stdout}${r.stderr}`;
    const aviso = citar(salida);
    assert.strictEqual(r.status, 1, aviso);
    assert.strictEqual(vueltas(r0, 'otra'), 1, aviso);
    assert.ok(!/🟠|repito/.test(salida), aviso);
  } finally {
    fs.rmSync(r0, { recursive: true, force: true });
  }
});

test('T7 SinLista_NoRepiteNingunaYLoDice — sin el archivo de las sensibles, nadie se repite y se avisa', () => {
  // 🔴 mutación: tratar la falta de la lista como «repetir todas» (corre 2 veces), o callarla.
  const r0 = juguete({ 'flaky.sh': '' });
  fs.writeFileSync(path.join(r0, 'scripts', 'tests', 'flaky.sh'), contadora(r0, 'flaky', 1));
  try {
    const r = correr(r0);
    const salida = `${r.stdout}${r.stderr}`;
    const aviso = citar(salida);
    assert.strictEqual(r.status, 1, aviso);
    assert.strictEqual(vueltas(r0, 'flaky'), 1, aviso);
    assert.ok(/no pude leer la lista de sensibles a la carga \(ENOENT\): no repito ninguna/.test(salida), aviso);
  } finally {
    fs.rmSync(r0, { recursive: true, force: true });
  }
});

test('T8 ListaReal_CadaSensibleEsUnaPortableConSuFicha — una ruta mal escrita no repetiría nada, en silencio', () => {
  // 🔴 mutación: escribir mal una ruta de load-sensitive-suites.json, o dejar una sin `ticket`.
  const lista = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'tests', 'load-sensitive-suites.json'), 'utf8')).suites;
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'tests', 'suites.json'), 'utf8'));
  const todas = [...(cfg.diarias || []), ...(cfg.semanales || [])];
  assert.ok(Object.keys(lista).length > 0, 'la lista de sensibles está vacía');
  for (const [ruta, s] of Object.entries(lista)) {
    const e = todas.find((x) => x.ruta === ruta && x.raiz === (s.raiz || 'arnes'));
    assert.ok(e, `${ruta}: no está en suites.json con raíz ${s.raiz || 'arnes'}`);
    assert.deepStrictEqual(e.requiere, [], `${ruta}: no es portable, el corredor de las portables no la corre`);
    assert.ok(/^T-\d+$/.test(s.ticket || ''), `${ruta}: sin la ficha de su arreglo de fondo`);
  }
});

test('T9 SensibleQueNoLlegaARepetirse_Frena — si su archivo ya no está en la repetición, la corrida cierra en rojo', () => {
  // Hallazgo de la revisión de T-1029: la repetición salteada por «no existe en disco» dejaba la cola vacía sin ninguna
  // en curso, nadie llamaba al cierre y el corredor salía 0 sin resumen.
  // 🔴 mutación: no volver a mirar la cola después de lanzar la repetición (sale 0 y sin «NO dieron verde»).
  const r0 = juguete({ 'se-borra.sh': 'rm -f "$0"\necho "❌ guarda: caso que se lleva su archivo"\nexit 1\n' }, { 'se-borra.sh': 'T-9004' });
  try {
    const r = correr(r0);
    const salida = `${r.stdout}${r.stderr}`;
    const aviso = citar(salida);
    assert.strictEqual(r.status, 1, aviso);
    const resumen = salida.slice(salida.lastIndexOf('NO dieron verde'));
    assert.ok(salida.includes('NO dieron verde') && /· tests\/se-borra\.sh \(no existe en disco\)/.test(resumen), aviso);
  } finally {
    fs.rmSync(r0, { recursive: true, force: true });
  }
});
