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
  // las dos piezas que el corredor carga del árbol: la que le da a cada suite su carpeta temporal y, en Windows, la que
  // encuentra el bash de Git. Sin ellas no corre ninguna suite
  fs.mkdirSync(path.join(root, 'scripts', 'lib'), { recursive: true });
  for (const n of ['lab-home.js', 'git-bash.js']) fs.copyFileSync(path.join(ROOT, 'scripts', 'lib', n), path.join(root, 'scripts', 'lib', n));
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

// `extra`: variables de más; sin ellas, la corrida es la de una persona aunque la prueba corra en la CI (las de la CI se
// sacan), así el veredicto de un caso pendiente no depende de dónde corre la prueba
function correr(root, extra = {}) {
  const env = { ...process.env };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_PORTABLE_ONLY', 'TYCON_PORTABLE_SHARD', 'TYCON_PORTABLE_WEIGHT_SET', 'TYCON_PORTABLE_SKIP', 'TYCON_PUBLIC_CI_OUT', 'CI', 'TF_BUILD', 'GITHUB_ACTIONS']) delete env[k];
  Object.assign(env, { HOME: path.join(root, 'casa-real'), TYCON_PORTABLE_HOME: path.join(root, 'casa'), TYCON_SUITE_TIMES: 'off' }, extra);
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

// una suite de node verde con dos casos pendientes: uno que no midió (le falta una herramienta) y uno por hacer
const NODE_PENDIENTE = [
  "const { test } = require('node:test');",
  "test('T1 Verde', () => {});",
  "test('T2 SinHerramienta', (t) => { t.todo('no medido: falta la-herramienta en el PATH'); });",
  "test('T3 PorHacer', { todo: 'falta la pantalla' }, () => {});",
  '',
].join('\n');
// una suite verde con un solo pendiente, por hacer: no dice que no midió
const VERDE_SIN_MEDIDAS = ["const { test } = require('node:test');", "test('uno', () => {});", ''].join('\n');
const NODE_POR_HACER = ["const { test } = require('node:test');", "test('T1 Verde', () => {});", "test('T2 PorHacer', { todo: 'falta la pantalla' }, () => {});", ''].join('\n');

test('T6 @fix-T-1598 PendientesFueraDeLaCI_VerdeConLosCasosNombrados — la suite sale verde, pero sus casos pendientes se nombran con su motivo', () => {
  // 🔴 mutación: no leer «ℹ todo N» del resumen de node:test (la suite sale verde como cualquier otra y nadie ve los
  //    pendientes), o no listar sus casos en el resumen final.
  const root = juguete({ 'pend.test.js': NODE_PENDIENTE });
  try {
    const r = correr(root);
    const salida = `${r.stdout}${r.stderr}`;
    const aviso = citar(salida);
    assert.strictEqual(r.status, 0, aviso);
    assert.ok(/✅ pend\.test\.js \(\d+s\) — 2 caso\(s\) pendiente\(s\), no medidos/.test(salida), `el renglón de la suite no dice sus pendientes:\n${aviso}`);
    assert.ok(/1 verdes \(1 con casos pendientes\)/.test(salida), `el conteo final no los separa:\n${aviso}`);
    const lista = salida.slice(salida.indexOf('⏳ verdes con casos pendientes'));
    assert.ok(/· tests\/pend\.test\.js: 2 pendiente\(s\) — T2 SinHerramienta # no medido: falta la-herramienta en el PATH · T3 PorHacer # falta la pantalla/.test(lista), `la lista no nombra los casos:\n${aviso}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('T7 @fix-T-1598 PendienteNoMedidoEnLaCI_EsRojo — en la CI, un caso que dice «no medido» pone la suite en rojo; uno por hacer, no', () => {
  // 🔴 mutación: contar como verde una suite que sale 0 aunque en la CI traiga casos que no midieron, o poner en rojo
  //    cualquier pendiente (la suite con un caso por hacer saldría roja).
  const root = juguete({ 'pend.test.js': NODE_PENDIENTE, 'porhacer.test.js': NODE_POR_HACER });
  try {
    const r = correr(root, { CI: 'true' });
    const salida = `${r.stdout}${r.stderr}`;
    const aviso = citar(salida);
    assert.strictEqual(r.status, 1, aviso);
    const resumen = salida.slice(salida.lastIndexOf('NO dieron verde'));
    assert.ok(/· tests\/pend\.test\.js \(en la CI, 1 caso\(s\) pendiente\(s\) que no midieron\) — T2 SinHerramienta # no medido: falta la-herramienta/.test(resumen), `el resumen no la da roja con su caso:\n${aviso}`);
    assert.ok(!/porhacer\.test\.js/.test(resumen), `la suite con un caso por hacer salió roja:\n${aviso}`);
    assert.ok(/✅ porhacer\.test\.js \(\d+s\) — 1 caso\(s\) pendiente\(s\)/.test(salida), `la suite con un caso por hacer no sale verde con su pendiente:\n${aviso}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('T8 @fix-T-1598 PendienteQueNoSeLeeEnLaCI_EsRojo — un pendiente que el resumen cuenta y no se puede leer no pasa callado en la CI', () => {
  // 🔴 mutación: mirar sólo los casos leídos (un pendiente con otro formato, acá un reporter TAP impreso a mano sin
  //    «# TODO», cuenta en el resumen y la suite sale verde en la CI).
  const cuerpo = ["console.log('ok 1 - un caso raro');", "console.log('# tests 1');", "console.log('# todo 1');", ''].join('\n');
  const root = juguete({ 'rara.test.js': cuerpo });
  try {
    const r = correr(root, { CI: 'true' });
    const salida = `${r.stdout}${r.stderr}`;
    const aviso = citar(salida);
    assert.strictEqual(r.status, 1, aviso);
    const resumen = salida.slice(salida.lastIndexOf('NO dieron verde'));
    assert.ok(/· tests\/rara\.test\.js \(en la CI, 1 caso\(s\) pendiente\(s\) que no midieron\) — 1 caso\(s\) pendiente\(s\) # no medido: no pude leer su renglón/.test(resumen), aviso);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('T9 @fix-T-1598 PendienteDeVariosRenglonesOQueFalla_SeLeeUnaVez — un nombre partido se lee, y el que falla no se cuenta dos veces', () => {
  // 🔴 mutación: leer el renglón de a uno (el nombre de varios renglones no se lee y en la CI sale rojo «no pude leer»)
  //    o leer también la lista «failing tests» del final (el pendiente que falla se cuenta dos veces).
  const cuerpo = [
    "const { test } = require('node:test');",
    "test('T1 Varios\\nrenglones', { todo: 'falta la pantalla' }, () => {});",
    "test('T2 Falla', { todo: 'no medido: falta la-herramienta' }, () => { throw new Error('x'); });",
    '',
  ].join('\n');
  const root = juguete({ 'partido.test.js': cuerpo });
  try {
    const r = correr(root, { CI: 'true' });
    const salida = `${r.stdout}${r.stderr}`;
    const aviso = citar(salida);
    assert.strictEqual(r.status, 1, aviso);
    const resumen = salida.slice(salida.lastIndexOf('NO dieron verde'));
    assert.ok(/· tests\/partido\.test\.js \(en la CI, 1 caso\(s\) pendiente\(s\) que no midieron\) — T2 Falla # no medido: falta la-herramienta/.test(resumen), aviso);
    assert.ok(!/no pude leer su renglón/.test(salida), `el nombre de varios renglones no se leyó:\n${aviso}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ── La carpeta temporal de cada suite ──
// 🔴 mutación: no sumar a las rojas la que deja algo, o no escribirlo como un caso (el juez de los rojos heredados no lo ve).
test('T10 SuiteQueDejaAlgo_Roja @story-10.33 @ac-2 — dice cuántas entradas y cuáles; la limpia queda verde', () => {
  const root = juguete({
    'deja.sh': 'echo x > "$TMPDIR/quedo.txt"\nexit 0\n',
    'doble.sh': 'echo "❌ doble: caso viejo"\necho x > "$TMPDIR/quedo.txt"\nexit 1\n',
    'limpia.sh': 'echo x > "$TMPDIR/a"; rm "$TMPDIR/a"\nexit 0\n',
  });
  const rojasA = path.join(root, 'rojas.jsonl');
  try {
    const r = correr(root, { TYCON_PORTABLE_REDS_FILE: rojasA });
    const aviso = citar(`${r.stdout}${r.stderr}`);
    assert.strictEqual(r.status, 1, aviso);
    assert.ok(/❌ deja\.sh — .*dejó 1 entradas en su carpeta temporal: quedo\.txt/.test(r.stdout), aviso);
    assert.ok(/❌ doble\.sh — exit 1; además .*dejó 1 entradas en su carpeta temporal: quedo\.txt/.test(r.stdout), aviso);
    assert.ok(/✅ limpia\.sh/.test(r.stdout), aviso);
    // el renglón con lo que dejó cada una: con él se arma la lista en una sola corrida de la CI
    const cuentas = /^LEFTOVER-TMP (.*)$/m.exec(r.stdout);
    assert.deepStrictEqual(cuentas && JSON.parse(cuentas[1]), { 'tests/deja.sh': 1, 'tests/doble.sh': 1 }, aviso);
    const rojas = new Map(fs.readFileSync(rojasA, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).map((x) => [x.ruta, x.salida]));
    assert.deepStrictEqual([...rojas.keys()].sort(), ['tests/deja.sh', 'tests/doble.sh']);
    for (const salida of rojas.values()) assert.ok(/^❌ deja algo en su carpeta temporal$/m.test(salida), citar(salida));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// 🔴 mutación: mirar primero si la suite midió → una que se declara no medida deja archivos y nadie lo ve.
test('T10b NoMedidaQueDejaAlgo_Roja @story-10.33 @ac-2 — no medir no tapa lo que dejó; la no medida limpia sigue no medida', () => {
  const root = juguete({
    'nm-deja.sh': 'echo x > "$TMPDIR/quedo.txt"\necho "⏭ nm: NO MEDIDO — falta algo"\nexit 0\n',
    'nm-limpia.sh': 'echo "⏭ nm: NO MEDIDO — falta algo"\nexit 0\n',
    'verde.sh': 'exit 0\n',
  });
  try {
    const r = correr(root, {});
    const aviso = citar(`${r.stdout}${r.stderr}`);
    assert.strictEqual(r.status, 1, aviso);
    assert.ok(/❌ nm-deja\.sh — .*dejó 1 entradas en su carpeta temporal: quedo\.txt/.test(r.stdout), aviso);
    assert.ok(/⏭ nm-limpia\.sh — NO MEDIDA/.test(r.stdout), aviso);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// 🔴 mutación: no mirar las que quedaron sin carpeta al cerrar, o no cerrar cuando no se lanzó ninguna → la CI termina
//    verde con suites que no corrieron.
test('T11 SuiteSinCarpetaTemporal_LaCorridaNoEsVerde @story-10.33 @ac-10 — todas, y sólo algunas', () => {
  const todas = juguete({ 'a.sh': 'exit 0\n', 'b.sh': 'echo "❌ rota de verdad"\nexit 1\n' });
  fs.rmSync(path.join(todas, 'scripts', 'lib', 'lab-home.js'));
  try {
    const r = correr(todas);
    const aviso = citar(`${r.stdout}${r.stderr}`);
    assert.strictEqual(r.status, 1, aviso);
    assert.ok(/0 corridas · 0 verdes · 0 rojas · 2 no medidas/.test(r.stdout), aviso);
    assert.ok(/no se corrió ninguna/.test(r.stdout), aviso);
  } finally { fs.rmSync(todas, { recursive: true, force: true }); }
  // la primera, verde, cambia la carpeta de las temporales por un archivo: la segunda ya no puede tener la suya
  const algunas = juguete({ 'a.sh': 'd="$(dirname "$TMPDIR")"; rm -rf "$d"; echo x > "$d"\nexit 0\n', 'b.sh': 'echo "❌ rota de verdad"\nexit 1\n' });
  try {
    const r = correr(algunas, { TYCON_PORTABLE_PARALLEL: '1' });
    const aviso = citar(`${r.stdout}${r.stderr}`);
    assert.ok(/⏭ b\.sh — NO MEDIDA/.test(r.stdout), aviso);
    assert.strictEqual(r.status, 1, aviso);
    assert.ok(/❌ suites-portables: 1 sin su carpeta temporal.*tests\/b\.sh/.test(r.stdout), aviso);
    assert.ok(!/portables dan verde/.test(r.stdout), aviso);
  } finally { fs.rmSync(algunas, { recursive: true, force: true }); }
});

// 🔴 mutación: pasarle a quien juzga sólo los primeros diez casos → el caso nuevo que viene después no se ve.
test('T12 SuiteRoja_SuSalidaEnteraParaQuienJuzga @story-10.33 @ac-8 — los dieciséis casos, no los primeros diez', () => {
  const root = juguete({ 'muchas.sh': 'for i in $(seq 1 16); do echo "❌ caso $i"; done\nexit 1\n' });
  const rojasA = path.join(root, 'rojas.jsonl');
  try {
    const r = correr(root, { TYCON_PORTABLE_REDS_FILE: rojasA });
    assert.strictEqual(r.status, 1);
    const [x] = fs.readFileSync(rojasA, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.strictEqual(x.ruta, 'tests/muchas.sh');
    assert.strictEqual(x.salida.split('\n').filter((l) => /^❌ caso/.test(l)).length, 16);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// 🔴 mutación: imprimir sólo los primeros diez (en el registro no se sabe cuáles son los otros), o cortar la lista sin
//    decir de cuáles va el motivo.
test('T12b @ficha-T-2163 SuiteRoja_NombraTodosSusCasos — doce casos rojos, los doce; el motivo, de los primeros diez', () => {
  const cuerpo = ["const { test } = require('node:test');", "for (let i = 1; i <= 12; i++) test(`caso ${i}`, () => { throw new Error(`motivo ${i}`); });", ''].join('\n');
  const root = juguete({ 'doce.test.js': cuerpo });
  try {
    const r = correr(root);
    const aviso = citar(`${r.stdout}${r.stderr}`);
    assert.strictEqual(r.status, 1, aviso);
    const desde = r.stdout.indexOf('     lo que falló (12; el motivo, de los primeros 10):\n');
    assert.ok(desde !== -1, aviso);
    const bloque = r.stdout.slice(desde, r.stdout.indexOf('     el final de su salida:', desde));
    const casos = [...bloque.matchAll(/^ {7}✖ caso (\d+)\b/gm)].map((m) => Number(m[1]));
    assert.deepStrictEqual(casos, Array.from({ length: 12 }, (_, i) => i + 1), aviso);
    assert.deepStrictEqual([/motivo 10\b/.test(bloque), /motivo 11\b/.test(bloque)], [true, false], aviso);
    // windows-pr.js corta el bloque en la primera línea vacía
    assert.ok(!/^\s*$/m.test(bloque.trimEnd()), aviso);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ── Con qué juego de pesos se reparte una parte (T-2163) ──
// 🔴 mutación: repartir siempre con `github` (la noche de Windows queda despareja y sus partes se cortan), o seguir con
//    `github` cuando el juego pedido no está.
test('T12c @ficha-T-2163 ParteConSuJuegoDePesos_ReparteConEse — sin pedirlo, github; uno que no existe, rojo', () => {
  const corre = (extra) => {
    const root = juguete(Object.fromEntries(['a', 'b', 'c'].map((n) => [`${n}.sh`, 'exit 0\n'])));
    fs.mkdirSync(path.join(root, 'scripts', 'ci'));
    fs.copyFileSync(path.join(ROOT, 'scripts', 'ci', 'suites-shard.js'), path.join(root, 'scripts', 'ci', 'suites-shard.js'));
    fs.writeFileSync(path.join(root, 'scripts', 'ci', 'suites-weights.json'), JSON.stringify({
      default: 1, weights: {}, github: { default: 1, weights: { 'a.sh': 50 } }, windows: { default: 1, weights: { 'c.sh': 50 } },
    }));
    try {
      const r = correr(root, { TYCON_PORTABLE_SHARD: '1/2', ...extra });
      return { status: r.status, solas: [...r.stdout.matchAll(/^✅ ([abc])\.sh /gm)].map((m) => m[1]), stdout: r.stdout };
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  };
  // la que pesa 50 queda sola en la primera parte
  const deSiempre = corre({});
  assert.deepStrictEqual([deSiempre.status, deSiempre.solas], [0, ['a']], citar(deSiempre.stdout));
  const deWindows = corre({ TYCON_PORTABLE_WEIGHT_SET: 'windows' });
  assert.deepStrictEqual([deWindows.status, deWindows.solas], [0, ['c']], citar(deWindows.stdout));
  assert.ok(/juego windows\)/.test(deWindows.stdout), citar(deWindows.stdout));
  // y la otra parte corre las que faltan: entre las dos, todas y una sola vez
  const laOtra = corre({ TYCON_PORTABLE_WEIGHT_SET: 'windows', TYCON_PORTABLE_SHARD: '2/2' });
  assert.deepStrictEqual([laOtra.status, laOtra.solas.sort()], [0, ['a', 'b']], citar(laOtra.stdout));
  const noEsta = corre({ TYCON_PORTABLE_WEIGHT_SET: 'otro' });
  assert.deepStrictEqual([noEsta.status, noEsta.solas], [1, []], citar(noEsta.stdout));
  assert.ok(/❌ suites-portables: no pude repartir .*«otro»/.test(noEsta.stdout), citar(noEsta.stdout));
});

// ── Una roja con más de un motivo los dice todos (T-1744) ──
// 🔴 mutación: en la no medida que dejó algo, decir sólo lo que dejó (el resumen y quien juzga los rojos heredados no
//    ven que además no midió).
test('T13 @ficha-T-1744 NoMedidaQueDejaAlgo_DiceLosDosMotivos — en el resumen y en la salida para quien juzga', () => {
  const root = juguete({ 'nm-deja.sh': 'echo x > "$TMPDIR/quedo.txt"\necho "⏭ nm: NO MEDIDO — falta la-herramienta"\nexit 0\n' });
  const rojasA = path.join(root, 'rojas.jsonl');
  try {
    const r = correr(root, { TYCON_PORTABLE_REDS_FILE: rojasA });
    const aviso = citar(`${r.stdout}${r.stderr}`);
    assert.strictEqual(r.status, 1, aviso);
    const resumen = r.stdout.slice(r.stdout.lastIndexOf('NO dieron verde'));
    assert.ok(/· tests\/nm-deja\.sh \(.*dejó 1 entradas.*no medida: salió 0 con la marca de no medida \(⏭ nm: NO MEDIDO — falta la-herramienta\)/.test(resumen), aviso);
    assert.ok(/❌ nm-deja\.sh — .*dejó 1 entradas.*no medida/.test(r.stdout), aviso);
    const [x] = fs.readFileSync(rojasA, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(/^❌ deja algo en su carpeta temporal$/m.test(x.salida), citar(x.salida));
    assert.ok(/^❌ no midió$/m.test(x.salida) && /falta la-herramienta/.test(x.salida), citar(x.salida));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// 🔴 mutación: en la CI, la que sale 0 con pendientes que no midieron y además dejó algo dice sólo lo de los pendientes,
//    y no anota su salida entera para quien juzga.
test('T14 @ficha-T-1744 PendientesNoMedidosEnLaCIQueDejaAlgo_DiceLosDosMotivos — y anota su salida entera', () => {
  const cuerpo = `${NODE_PENDIENTE}require('fs').writeFileSync(require('path').join(process.env.TMPDIR, 'quedo.txt'), 'x');\n`;
  const root = juguete({ 'pend-deja.test.js': cuerpo });
  const rojasA = path.join(root, 'rojas.jsonl');
  try {
    const r = correr(root, { CI: 'true', TYCON_PORTABLE_REDS_FILE: rojasA });
    const aviso = citar(`${r.stdout}${r.stderr}`);
    assert.strictEqual(r.status, 1, aviso);
    const resumen = r.stdout.slice(r.stdout.lastIndexOf('NO dieron verde'));
    assert.ok(/· tests\/pend-deja\.test\.js \(en la CI, 1 caso\(s\) pendiente\(s\) que no midieron; además dejó 1 entradas en su carpeta temporal: quedo\.txt\)/.test(resumen), aviso);
    assert.ok(/❌ pend-deja\.test\.js — salió 0, pero en la CI .*; además dejó 1 entradas/.test(r.stdout), aviso);
    assert.ok(fs.existsSync(rojasA), `no anotó la salida entera:\n${aviso}`);
    const [x] = fs.readFileSync(rojasA, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.strictEqual(x.ruta, 'tests/pend-deja.test.js');
    assert.ok(/^❌ deja algo en su carpeta temporal$/m.test(x.salida), citar(x.salida));
    assert.ok(/^❌ casos pendientes que no midieron en la CI$/m.test(x.salida) && /T2 SinHerramienta # no medido/.test(x.salida), citar(x.salida));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// 🔴 mutación: pedir que se saque de la lista de lo que dejan las suites a una que no midió (no corrió nada: no dejar
//    nada no prueba que dejó de dejarlo).
test('T15 @ficha-T-1744 NoMedidaEnLaListaDeLoQueDeja_NoPideSacarla — la que midió y ya no deja nada, sí', () => {
  const root = juguete({
    'nm.sh': 'echo "⏭ nm: NO MEDIDO — falta la-herramienta"\nexit 0\n',
    // sale 0 sin ejecutar ninguna prueba: tampoco corrió nada
    'salteada.test.js': "const { test } = require('node:test');\ntest('uno', { skip: 'no aplica' }, () => {});\n",
    'limpia.sh': 'exit 0\n',
  });
  fs.mkdirSync(path.join(root, 'scripts', 'tests', 'fixtures'), { recursive: true });
  fs.writeFileSync(path.join(root, 'scripts', 'tests', 'fixtures', 'leftover-tmp-baseline.json'), JSON.stringify({ suites: { 'tests/nm.sh': 1, 'tests/salteada.test.js': 1, 'tests/limpia.sh': 1 } }));
  try {
    const r = correr(root);
    const aviso = citar(`${r.stdout}${r.stderr}`);
    assert.ok(/⏭ nm\.sh — NO MEDIDA/.test(r.stdout), aviso);
    assert.ok(!/tests\/nm\.sh ya no deja nada/.test(r.stdout), `pidió sacar de la lista a una que no midió:\n${aviso}`);
    assert.ok(!/tests\/salteada\.test\.js ya no deja nada/.test(r.stdout), `pidió sacar de la lista a una que no ejecutó ninguna prueba:\n${aviso}`);
    assert.ok(/tests\/limpia\.sh ya no deja nada en su carpeta temporal: sacala/.test(r.stdout), aviso);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ── Lo que midió una verde (T-1739) ──
// 🔴 mutación: dejar de una verde sólo el nombre y los segundos (la medida que se acerca al tope no se ve hasta el
//    rojo), repetir los renglones del resumen de node:test, o no poner tope a cuántos se repiten.
test('T16 @ficha-T-1739 VerdeConMedidas_LasRepiteDebajo — con tope, y sin el resumen de node:test', () => {
  const mide = [
    "const { test } = require('node:test');",
    "test('T25 PeorComando', (t) => { t.diagnostic('peor comando: 412 ms de un tope de 1000'); });",
    "test('T26 Crece', (t) => { t.diagnostic('al duplicar tarda 1.30× (tope 2×)'); });",
    "test('T27 Nada', () => {});",
    '',
  ].join('\n');
  const muchas = ["const { test } = require('node:test');", "test('varias', (t) => { for (let i = 1; i <= 8; i++) t.diagnostic(`medida ${i}`); });", ''].join('\n');
  const root = juguete({ 'mide.test.js': mide, 'muchas.test.js': muchas, 'muda.test.js': VERDE_SIN_MEDIDAS });
  try {
    const r = correr(root);
    const aviso = citar(`${r.stdout}${r.stderr}`);
    assert.strictEqual(r.status, 0, aviso);
    assert.ok(/^✅ mide\.test\.js \(\d+s\)\n {5}ℹ peor comando: 412 ms de un tope de 1000\n {5}ℹ al duplicar tarda 1\.30× \(tope 2×\)$/m.test(r.stdout), aviso);
    const bloque = r.stdout.slice(r.stdout.indexOf('✅ muchas.test.js')).split('\n').slice(1, 8);
    assert.deepStrictEqual(bloque.slice(0, 6), ['     ℹ medida 1', '     ℹ medida 2', '     ℹ medida 3', '     ℹ medida 4', '     ℹ medida 5', '     ℹ … y 3 renglón(es) más de lo que midió'], aviso);
    assert.ok(/^✅ muda\.test\.js \(\d+s\)$/m.test(r.stdout), aviso);
    const trasMuda = r.stdout.slice(r.stdout.indexOf('✅ muda.test.js')).split('\n')[1] || '';
    assert.ok(!/^\s+ℹ/.test(trasMuda), `la verde sin medidas repitió algo (¿el resumen?):\n${aviso}`);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
