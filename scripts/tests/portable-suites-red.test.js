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

/** Una raíz de juguete con la copia del corredor y las suites dadas ({ nombre: cuerpo }), todas portables. */
function juguete(suites) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'portable-suites-red-')));
  const tests = path.join(root, 'scripts', 'tests');
  fs.mkdirSync(tests, { recursive: true });
  fs.copyFileSync(PORTABLES, path.join(tests, 'portable-suites.test.sh'));
  fs.writeFileSync(path.join(tests, 'suites.json'), JSON.stringify({
    diarias: Object.keys(suites).map((n) => ({ raiz: 'arnes', ruta: `tests/${n}`, requiere: [] })), semanales: [],
  }));
  for (const [n, cuerpo] of Object.entries(suites)) fs.writeFileSync(path.join(tests, n), cuerpo);
  return root;
}

/**
 * La salida del corredor de juguete, para el mensaje de un assert: cada renglón con «| » adelante. Si esta prueba falla,
 * el aviso de la cola lee del registro de la CI los renglones «· tests/<x> (exit N)» como suites rojas de verdad.
 */
const citar = (s) => s.replace(/^/gm, '| ');
// por eso los textos se comparan con assert.ok: assert.match, al fallar, imprime además el texto entero sin citar

function correr(root) {
  const env = { ...process.env };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_PORTABLE_ONLY', 'TYCON_PORTABLE_SHARD', 'TYCON_PORTABLE_SKIP', 'TYCON_PUBLIC_CI_OUT']) delete env[k];
  Object.assign(env, { HOME: path.join(root, 'casa-real'), TYCON_PORTABLE_HOME: path.join(root, 'casa'), TYCON_SUITE_TIMES: 'off' });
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

// una suite de node con varios casos rojos: el informe de node:test los junta al final, bajo «✖ failing tests:», cada uno
// con su mensaje; la cola de ocho renglones trae sólo el `actual/expected` del último (T-1085: 98 rojas de Windows sin
// motivo legible por eso)
const NODE_ROJA = [
  "const { test } = require('node:test');",
  "const assert = require('node:assert');",
  "test('T1 PrimerCaso_Rompe', () => { assert.strictEqual('dio-esto', 'esperaba-aquello', 'el freno no salió para cp'); });",
  "test('T2 SegundoCaso_SinMensaje', () => { assert.strictEqual(128, 0); });",
  "test('T3 TercerCaso_Tira', () => { throw new Error('ENOENT: no such file or directory, open tercer-archivo'); });",
  "for (let i = 0; i < 12; i++) test(`verde ${i}`, () => {});",
  "test('T4 UltimoCaso', () => { assert.match('lo de siempre', /FUERA DE LA LISTA/); });",
  '',
].join('\n');

test('T4 SuiteDeNodeConVariosRojos_CadaCasoConSuMotivo — el mensaje y el actual/expected de cada caso, no sólo del último', () => {
  // 🔴 mutación: dejar en el bloque sólo los renglones «✖ <caso>» (sin leer «✖ failing tests:»), o cortar el motivo de
  //    cada caso al nombre: el primero y el segundo quedan sin su mensaje ni su actual/expected. O no sumar el error de
  //    la primera al resumen final.
  const root = juguete({ 'varias.test.js': NODE_ROJA });
  try {
    const r = correr(root);
    const salida = `${r.stdout}${r.stderr}`;
    const aviso = citar(salida);
    assert.strictEqual(r.status, 1, aviso);
    const bloque = salida.slice(salida.indexOf('❌ varias.test.js')).split('\nsuites-portables:')[0].split('\n❌ portables')[0];
    const caso = (nombre) => { const i = bloque.indexOf(`✖ ${nombre}`); return i < 0 ? '' : bloque.slice(i, i + 400); };
    assert.ok(/el freno no salió para cp/.test(caso('T1 PrimerCaso_Rompe')), `T1 sin su mensaje en el bloque:\n${aviso}`);
    assert.ok(/'dio-esto'/.test(caso('T1 PrimerCaso_Rompe')) && /'esperaba-aquello'/.test(caso('T1 PrimerCaso_Rompe')), `T1 sin actual/expected:\n${aviso}`);
    assert.ok(/128/.test(caso('T2 SegundoCaso_SinMensaje')) && /\b0\b/.test(caso('T2 SegundoCaso_SinMensaje')), `T2 sin actual/expected:\n${aviso}`);
    assert.ok(/ENOENT: no such file or directory, open tercer-archivo/.test(caso('T3 TercerCaso_Tira')), `T3 sin su error:\n${aviso}`);
    assert.ok(/FUERA DE LA LISTA/.test(caso('T4 UltimoCaso')), `T4 sin su motivo:\n${aviso}`);
    // y el resumen final lleva el error de la primera, no sólo su nombre
    const resumen = salida.slice(salida.lastIndexOf('NO dieron verde'));
    assert.ok(/· tests\/varias\.test\.js \(exit 1\) — ✖ T1 PrimerCaso_Rompe[^\n]* — AssertionError[^\n]*el freno no salió para cp/.test(resumen), `el resumen no trae el error de la primera:\n${aviso}`);
    // los motivos no llevan renglones vacíos, tampoco con sólo la sangría: windows-pr.js corta el bloque en el primero (la
    // cola de la salida sí los trae, y va última)
    const motivos = bloque.split('el final de su salida:')[0];
    assert.ok(motivos !== bloque && !/\n\s*\n/.test(motivos), `los motivos tienen un renglón vacío:\n${aviso}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

const NODE_ROJA_DE_VARIOS_RENGLONES = [
  "const { test } = require('node:test');",
  "const assert = require('node:assert');",
  "test('T1 CompararObjetos', () => { assert.deepStrictEqual({ a: { b: { c: { salida: 'dio-esto' } } } }, { a: { b: { c: { salida: 'esperaba-aquello' } } } }); });",
  "test('T2 MensajeConSalidaAjena', () => { assert.strictEqual(128, 0, 'la salida:\\nactual: de-otro-proceso\\n\\ncode: 7'); });",
  "test('T3 MensajeQueEmpiezaVacio', () => { assert.ok(false, '\\nla causa va en el segundo renglón'); });",
  "test('T4 UltimoCaso', () => { assert.ok(false, 'cierra'); });",
  '',
].join('\n');

test('T5 SuiteDeNodeConMensajesDeVariosRenglones — lo que difiere de un objeto se lee, y el mensaje no se confunde con actual/expected', () => {
  // 🔴 mutación: quedarse con el primer renglón del mensaje (T1 muestra sólo [Object] y T3 un error sin texto), o leer
  //    `actual:` y `code:` de cualquier renglón (T2 suma dos que son de la salida de otro proceso).
  const root = juguete({ 'renglones.test.js': NODE_ROJA_DE_VARIOS_RENGLONES });
  try {
    const r = correr(root);
    const salida = `${r.stdout}${r.stderr}`;
    const aviso = citar(salida);
    assert.strictEqual(r.status, 1, aviso);
    const motivos = salida.slice(salida.indexOf('❌ renglones.test.js')).split('el final de su salida:')[0];
    const caso = (nombre) => (motivos.split(`✖ ${nombre}`)[1] || '').split('✖ ')[0];
    assert.ok(/\+ .*dio-esto/.test(caso('T1 CompararObjetos')) && /- .*esperaba-aquello/.test(caso('T1 CompararObjetos')), `T1 sin lo que difiere:\n${aviso}`);
    const t2 = caso('T2 MensajeConSalidaAjena').split('\n').map((l) => l.trim()).filter(Boolean);
    assert.deepStrictEqual(t2.slice(-2), ['actual: 128', 'expected: 0'], `T2 no cierra con su actual/expected:\n${aviso}`);
    assert.strictEqual(t2.filter((l) => l === 'code: 7').length, 1, `T2 repite como propiedad un renglón de su mensaje:\n${aviso}`);
    assert.ok(/la causa va en el segundo renglón/.test(caso('T3 MensajeQueEmpiezaVacio')), `T3 sin su mensaje:\n${aviso}`);
    assert.ok(!/\n\s*\n/.test(motivos), `los motivos tienen un renglón vacío:\n${aviso}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
