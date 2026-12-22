#!/usr/bin/env node
/**
 * portable-suites-skips.test.js — el corredor de las portables cuenta las pruebas que no corrieron (historia 10.6).
 *
 * Una suite con todas sus pruebas salteadas salía 0 y contaba verde; un guion que no pudo medir salía 0 con «NO MEDIDO»
 * y también. Ahora el corredor lee el resumen de cada suite de node: cero ejecutadas es rojo, un resumen que no se lee
 * no es verde, el total de salteadas de la plataforma se publica y, contra su línea de base, una suba sin tocarla es rojo.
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
const PLATAFORMA = process.platform;

/** Una raíz de juguete con la copia del corredor y las suites dadas ({ nombre: cuerpo }), todas portables. */
function juguete(suites, base) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'portable-suites-skips-')));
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
  if (base !== undefined) fs.writeFileSync(path.join(tests, 'skips-baseline.json'), typeof base === 'string' ? base : JSON.stringify(base));
  return root;
}

/** La salida del corredor de juguete, citada con «| » para que el aviso de la CI no la lea como suites rojas de verdad. */
const citar = (s) => s.replace(/^/gm, '| ');

// casa-de-prueba: el corredor arma una HOME vacía por suite; ésta, dentro de la raíz de juguete, sólo lo aparta de la real.
function correr(root, extra = {}, args = []) {
  const env = { ...process.env };
  // sin las marcas de la CI: en la CI un 77 es rojo (T11), y la prueba tiene que decir lo mismo en una máquina y en la CI
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_PORTABLE_ONLY', 'TYCON_PORTABLE_SHARD', 'TYCON_PORTABLE_SKIP', 'TYCON_PUBLIC_CI_OUT', 'CI', 'TF_BUILD', 'GITHUB_ACTIONS']) delete env[k];
  Object.assign(env, { HOME: path.join(root, 'casa-real'), TYCON_PORTABLE_HOME: path.join(root, 'casa'), TYCON_SUITE_TIMES: 'off' }, extra);
  fs.mkdirSync(env.HOME, { recursive: true });
  const r = spawnSync('bash', [path.join(root, 'scripts', 'tests', 'portable-suites.test.sh'), ...args], { env, encoding: 'utf8', timeout: 120000 });
  return { status: r.status, salida: `${r.stdout}${r.stderr}` };
}

function conJuguete(suites, base, fn) {
  const root = juguete(suites, base);
  try { fn(root); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

const VERDE = "const { test } = require('node:test');\ntest('uno', () => {});\n";
const TODAS_SALTEADAS = "const { test } = require('node:test');\ntest('uno', { skip: 'no aplica' }, () => {});\ntest('dos', { skip: 'no aplica' }, () => {});\n";
const DOS_DE_TRES = "const { test } = require('node:test');\ntest('uno', () => {});\ntest('dos', { skip: 'x' }, () => {});\ntest('tres', { todo: 'y' }, () => {});\n";

test('T1 TodasSalteadas_EsRoja — una suite de node que no ejecutó ninguna prueba da rojo y lo dice', () => {
  // 🔴 mutación: no leer el resumen de node:test (la suite sale 0 y cuenta verde), o no mirar `ejecutadas === 0`.
  conJuguete({ 'salteada.test.js': TODAS_SALTEADAS, 'verde.test.js': VERDE }, undefined, (root) => {
    const r = correr(root);
    assert.strictEqual(r.status, 1, citar(r.salida));
    assert.ok(/· tests\/salteada\.test\.js \(no ejecutó ninguna prueba \(2 en su resumen, 2 salteadas\)\)/.test(r.salida), `no dice que no ejecutó ninguna:\n${citar(r.salida)}`);
    assert.ok(/1 verdes · 1 rojas/.test(r.salida), citar(r.salida));
  });
});

test('T2 ResumenIlegible_NoEsVerde — una suite de node:test sin resumen, o con uno que no cuadra, no da verde', () => {
  // 🔴 mutación: juzgar por el código de salida cuando falta el resumen, o no sumar pass + fail + skipped contra tests.
  const sinResumen = "require('node:test');\nprocess.exit(0);\n";
  const noCuadra = "console.log('ℹ tests 3');\nconsole.log('ℹ pass 1');\nconsole.log('ℹ fail 0');\nconsole.log('ℹ skipped 0');\n";
  conJuguete({ 'sin-resumen.test.js': sinResumen, 'no-cuadra.test.js': noCuadra, 'verde.test.js': VERDE }, undefined, (root) => {
    const r = correr(root);
    assert.strictEqual(r.status, 1, citar(r.salida));
    assert.ok(/· tests\/sin-resumen\.test\.js \(usa node:test y no dejó su resumen/.test(r.salida), `la que no dejó resumen no salió roja:\n${citar(r.salida)}`);
    assert.ok(/· tests\/no-cuadra\.test\.js \(su resumen de node:test no cuadra \(3 pruebas, y pass \+ fail \+ cancelled \+ skipped \+ todo da 1\)/.test(r.salida), `la que no cuadra no salió roja:\n${citar(r.salida)}`);
    assert.ok(/1 verdes · 2 rojas/.test(r.salida), citar(r.salida));
  });
});

test('T3 GuionNoMedido_NoEsVerde — un guion que sale 77, o 0 con la marca de no medida, cuenta como no medido', () => {
  // 🔴 mutación: contar el 77 como rojo (como antes) o el exit 0 con «⏭ …: NO MEDIDO» como verde.
  const sale77 = 'echo "⏭ pwsh-a: NO MEDIDO — no hay pwsh en esta máquina"\nexit 77\n';
  const marca = 'echo "un caso"\necho "⏭ pwsh-b: NO MEDIDO — no hay pwsh en esta máquina"\nexit 0\n';
  conJuguete({ 'a.test.sh': sale77, 'b.test.sh': marca, 'verde.test.js': VERDE }, undefined, (root) => {
    const r = correr(root);
    assert.strictEqual(r.status, 0, citar(r.salida));
    assert.ok(/1 corridas · 1 verdes · 0 rojas · 2 no medidas/.test(r.salida), `no las cuenta como no medidas:\n${citar(r.salida)}`);
    assert.ok(/⏭ a\.test\.sh — NO MEDIDA: salió 77/.test(r.salida), citar(r.salida));
    assert.ok(/⏭ b\.test\.sh — NO MEDIDA: salió 0 con la marca de no medida/.test(r.salida), citar(r.salida));
  });
});

test('T4 SalteadasPublicadas — al terminar, publica el total de salteadas de la plataforma y las de cada suite', () => {
  // 🔴 mutación: no imprimir el total, o contar sólo skipped y no todo.
  conJuguete({ 'dos.test.js': DOS_DE_TRES, 'verde.test.js': VERDE }, undefined, (root) => {
    const r = correr(root);
    assert.strictEqual(r.status, 0, citar(r.salida));
    assert.ok(new RegExp(`salteadas en ${PLATAFORMA}: 2 prueba\\(s\\) en 1 suite\\(s\\), de 2 con resumen de node:test`).test(r.salida), `no publica el total:\n${citar(r.salida)}`);
    assert.ok(r.salida.includes(`salteadas por suite en ${PLATAFORMA}: {"tests/dos.test.js":2}`), citar(r.salida));
    assert.ok(/no tiene línea de base de .*no comparo/.test(r.salida), `sin línea de base no dice que no compara:\n${citar(r.salida)}`);
  });
});

test('T5 SubieronSinTocarLaBase_EsRojo — una suite que suma saltos sobre su línea de base da rojo y se nombra', () => {
  // 🔴 mutación: comparar el total en vez de cada suite, o no salir 1 cuando sube.
  const base = (n) => ({ plataformas: { [PLATAFORMA]: { salteadas: { 'tests/dos.test.js': n }, sin_ejecutar: [] } } });
  conJuguete({ 'dos.test.js': DOS_DE_TRES }, base(1), (root) => {
    const r = correr(root);
    assert.strictEqual(r.status, 1, citar(r.salida));
    assert.ok(/subieron las salteadas en .* y el pedido no tocó su línea de base/.test(r.salida), citar(r.salida));
    assert.ok(/· tests\/dos\.test\.js: 1 → 2/.test(r.salida), `no nombra la suite:\n${citar(r.salida)}`);
  });
  // con la línea de base tocada en el pedido (2), el mismo número es verde
  conJuguete({ 'dos.test.js': DOS_DE_TRES }, base(2), (root) => {
    const r = correr(root);
    assert.strictEqual(r.status, 0, citar(r.salida));
  });
});

test('T6 SinEjecutarDeclarada_NoEsRojaNiVerde — una suite declarada sin ejecutar en la plataforma cuenta aparte', () => {
  // 🔴 mutación: ignorar `sin_ejecutar` (sale roja) o contarla como verde.
  const base = { plataformas: { [PLATAFORMA]: { salteadas: { 'tests/salteada.test.js': 2 }, sin_ejecutar: ['tests/salteada.test.js'] } } };
  conJuguete({ 'salteada.test.js': TODAS_SALTEADAS, 'verde.test.js': VERDE }, base, (root) => {
    const r = correr(root);
    assert.strictEqual(r.status, 0, citar(r.salida));
    assert.ok(/1 corridas · 1 verdes · 0 rojas · 0 no medidas .* 1 sin ejecutar ninguna \(declaradas en la línea de base\)/.test(r.salida), citar(r.salida));
  });
});

test('T7 LineaDeBaseIlegible_EsRoja — una línea de base que no se deja leer no da verde', () => {
  // 🔴 mutación: tomar el archivo roto como «sin línea de base» y sólo publicar.
  conJuguete({ 'verde.test.js': VERDE }, '{ roto', (root) => {
    const r = correr(root);
    assert.strictEqual(r.status, 1, citar(r.salida));
    assert.ok(/la línea de base de salteadas \(scripts\/tests\/skips-baseline\.json\) no se deja leer/.test(r.salida), citar(r.salida));
  });
});

test('T8 EscribirLineaDeBase — con --write-skips-baseline anota lo medido de la plataforma', () => {
  // 🔴 mutación: no escribir el archivo, o escribir también las suites sin saltos.
  conJuguete({ 'dos.test.js': DOS_DE_TRES, 'salteada.test.js': TODAS_SALTEADAS, 'verde.test.js': VERDE }, undefined, (root) => {
    const r = correr(root, {}, ['--write-skips-baseline']);
    assert.strictEqual(r.status, 0, citar(r.salida));
    const doc = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'tests', 'skips-baseline.json'), 'utf8'));
    assert.deepStrictEqual(doc.plataformas[PLATAFORMA], { salteadas: { 'tests/dos.test.js': 2, 'tests/salteada.test.js': 2 }, sin_ejecutar: ['tests/salteada.test.js'] });
    // y con esa línea, la corrida siguiente es verde sin escribir
    const r2 = correr(root);
    assert.strictEqual(r2.status, 0, citar(r2.salida));
  });
});

test('T9 SoloSinEjecutar_NoCompara — una plataforma que declara sólo sus sin_ejecutar publica las salteadas sin compararlas', () => {
  // 🔴 mutación: tomar la falta de «salteadas» como cero para cada suite (toda suite con saltos saldría roja).
  const base = { plataformas: { [PLATAFORMA]: { sin_ejecutar: ['tests/salteada.test.js'] } } };
  conJuguete({ 'salteada.test.js': TODAS_SALTEADAS, 'dos.test.js': DOS_DE_TRES }, base, (root) => {
    const r = correr(root);
    assert.strictEqual(r.status, 0, citar(r.salida));
    assert.ok(/1 sin ejecutar ninguna \(declaradas en la línea de base\)/.test(r.salida), citar(r.salida));
    assert.ok(/no tiene línea de base de salteadas de .*no comparo/.test(r.salida), citar(r.salida));
  });
});

test('T10 SaltosNoMedidos_NoMedida — una suite que saltea todo diciendo «NO MEDIDO — …» es no medida, no roja ni verde', () => {
  // 🔴 mutación: no leer los motivos de los saltos (sale roja, como una salteada en silencio) o contarla verde.
  const noMedida = "const { test } = require('node:test');\nconst NO = 'NO MEDIDO — la copia pública no trae los pipelines';\ntest('uno', { skip: NO }, () => {});\ntest('dos', { skip: NO }, () => {});\n";
  const mezcla = "const { test } = require('node:test');\ntest('uno', { skip: 'NO MEDIDO — falta x' }, () => {});\ntest('dos', { skip: 'otra cosa' }, () => {});\n";
  conJuguete({ 'nm.test.js': noMedida, 'mezcla.test.js': mezcla, 'verde.test.js': VERDE }, undefined, (root) => {
    const r = correr(root);
    assert.strictEqual(r.status, 1, citar(r.salida));
    assert.ok(/⏭ nm\.test\.js — NO MEDIDA: sus 2 pruebas se saltean como no medidas \(NO MEDIDO — la copia pública/.test(r.salida), citar(r.salida));
    assert.ok(/· tests\/mezcla\.test\.js \(no ejecutó ninguna prueba/.test(r.salida), `la que mezcla motivos no salió roja:\n${citar(r.salida)}`);
    assert.ok(/2 corridas · 1 verdes · 1 rojas · 1 no medidas/.test(r.salida), citar(r.salida));
  });
});

test('T11 EnLaCI_77EsRojo — en la CI un guion que sale 77 sigue rojo; la marca con 0 sigue no medida', () => {
  // 🔴 mutación: contar el 77 como no medido también en la CI (la CI pública de Linux no lee las no medidas: sería verde).
  const sale77 = 'echo "⏭ pwsh-a: NO MEDIDO — no hay pwsh en esta máquina"\nexit 77\n';
  const marca = 'echo "⏭ pwsh-b: NO MEDIDO — no hay pwsh en esta máquina"\nexit 0\n';
  conJuguete({ 'a.test.sh': sale77, 'b.test.sh': marca, 'verde.test.js': VERDE }, undefined, (root) => {
    const r = correr(root, { CI: 'true' });
    assert.strictEqual(r.status, 1, citar(r.salida));
    assert.ok(/· tests\/a\.test\.sh \(salió 77 \(no medida\), y en la CI eso es rojo/.test(r.salida), citar(r.salida));
    assert.ok(/⏭ b\.test\.sh — NO MEDIDA: salió 0 con la marca de no medida/.test(r.salida), citar(r.salida));
  });
});

test('T12 LineaDeBase_SoloLoMedido — una no medida no se compara ni se escribe, y una roja no fija su número', () => {
  // 🔴 mutación: dejar en la cuenta de salteadas a la no medida (sube de 0 a 2 y sale roja) o escribir la roja.
  const noMedida = "const { test } = require('node:test');\nconst NO = 'NO MEDIDO — falta x';\ntest('uno', { skip: NO }, () => {});\ntest('dos', { skip: NO }, () => {});\n";
  const roja = "const { test } = require('node:test');\ntest('uno', () => { throw new Error('mal'); });\ntest('dos', { skip: 'y' }, () => {});\n";
  const base = { plataformas: { [PLATAFORMA]: { salteadas: {}, sin_ejecutar: [] } } };
  conJuguete({ 'nm.test.js': noMedida, 'verde.test.js': VERDE }, base, (root) => {
    const r = correr(root);
    assert.strictEqual(r.status, 0, citar(r.salida));
    assert.ok(!/subieron las salteadas/.test(r.salida), `comparó una no medida:\n${citar(r.salida)}`);
  });
  conJuguete({ 'nm.test.js': noMedida, 'roja.test.js': roja, 'verde.test.js': VERDE }, undefined, (root) => {
    correr(root, {}, ['--write-skips-baseline']);
    const doc = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'tests', 'skips-baseline.json'), 'utf8'));
    assert.deepStrictEqual(doc.plataformas[PLATAFORMA], { salteadas: {}, sin_ejecutar: [] });
  });
});

test('T13 NombreConLaMarca_NoCuenta — un «# NO MEDIDO» escrito en el nombre de un caso salteado sin motivo no es no medido', () => {
  // 🔴 mutación: aceptar la marca en cualquier lugar del renglón (el nombre del caso alcanza para no ser rojo).
  const enElNombre = "const { test } = require('node:test');\ntest('b # NO MEDIDO — raro', { skip: true }, () => {});\n";
  conJuguete({ 'nombre.test.js': enElNombre, 'verde.test.js': VERDE }, undefined, (root) => {
    const r = correr(root);
    assert.strictEqual(r.status, 1, citar(r.salida));
    assert.ok(/· tests\/nombre\.test\.js \(no ejecutó ninguna prueba/.test(r.salida), citar(r.salida));
  });
});

test('T14 SinMedirQueDejaAlgo_Roja @story-10.33 @ac-2 — declarada sin ejecutar, sin ejecutar ninguna o salida 77: lo que dejó se dice', () => {
  // 🔴 mutación: mirar `declarada` antes que lo que dejó (la declarada no sale roja), no sumar «además» a la que no ejecutó
  //    ninguna, o sacar `|| noMedida` de la rama de lo que dejó (la del 77 sale «exit 77» y no dice qué quedó).
  const deja = `require('fs').writeFileSync(require('path').join(process.env.TMPDIR, 'quedo.txt'), 'x');\n${TODAS_SALTEADAS}`;
  const base = { plataformas: { [PLATAFORMA]: {
    salteadas: { 'tests/declarada.test.js': 2, 'tests/ninguna.test.js': 2 }, sin_ejecutar: ['tests/declarada.test.js'],
  } } };
  const sale77 = 'echo x > "$TMPDIR/quedo.txt"\necho "⏭ a: NO MEDIDO — falta algo"\nexit 77\n';
  conJuguete({ 'declarada.test.js': deja, 'ninguna.test.js': deja, 'a.test.sh': sale77, 'verde.test.js': VERDE }, base, (root) => {
    const r = correr(root);
    assert.strictEqual(r.status, 1, citar(r.salida));
    assert.ok(/❌ declarada\.test\.js — .*dejó 1 entradas en su carpeta temporal: quedo\.txt/.test(r.salida), `la declarada:\n${citar(r.salida)}`);
    assert.ok(/no ejecutó ninguna prueba \(2 en su resumen, 2 salteadas\); además .*dejó 1 entradas/.test(r.salida), `la que no ejecutó ninguna:\n${citar(r.salida)}`);
    assert.ok(/❌ a\.test\.sh — (?!.*exit 77).*dejó 1 entradas en su carpeta temporal: quedo\.txt/.test(r.salida), `la del 77:\n${citar(r.salida)}`);
    assert.ok(/1 verdes · 3 rojas/.test(r.salida), citar(r.salida));
  });
});
