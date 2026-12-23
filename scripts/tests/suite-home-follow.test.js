'use strict';
/**
 * suite-home-follow.test.js — en Windows, una prueba que cambia sólo `HOME` no lee ni escribe la carpeta personal de verdad.
 * casa-de-prueba: cambia HOME sola a propósito, que es lo que se mide; toda carpeta es de mkdtemp.
 *
 * Windows se imita desde cualquier sistema: un `--require` hace que `os.homedir()` lea `USERPROFILE`, como allá, y
 * `entornoDeSuite` recibe `plataforma: 'win32'`. La carpeta «real» es una de juguete. No imita los permisos ni los
 * programas de Windows.
 *
 * 🔴 REGLA DE ADMISIÓN: cada caso trae escrita la mutación que lo pone en rojo.
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { partialSuites } = require('../ci/windows-pr.js');
const { findGitBash } = require('../lib/git-bash.js');

const RAIZ = path.join(__dirname, '..', '..');
const LAB = require(path.join(RAIZ, 'scripts', 'lib', 'lab-home.js'));
const PIEZA = path.join(RAIZ, 'scripts', 'lib', 'suite-home-follow.js');

// con espacios: la ruta de `--require` y las casas los llevan
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sigue la casa-')));
after(() => fs.rmSync(BASE, { recursive: true, force: true }));
const carpeta = (n) => { const d = path.join(BASE, n); fs.mkdirSync(d, { recursive: true }); return d; };
const REAL = carpeta('casa real');
const CASA_A = carpeta('casa a');
const CASA_B = carpeta('casa b');

const IMITA = path.join(BASE, 'imita windows.js');
fs.writeFileSync(IMITA, "const os = require('os');\nos.homedir = () => process.env.USERPROFILE;\nrequire('module').syncBuiltinESMExports();\n");
const pide = (f) => `--require "${f.replace(/\\/g, '/')}"`;

/** El ambiente que el corredor le da a una suite en Windows, con la casa de quien corre en las dos variables. */
function enWindows(nombre, extra = {}, lab = LAB) {
  const dir = path.join(carpeta(nombre), 'tmp');
  fs.mkdirSync(dir, { recursive: true });
  const env = lab.entornoDeSuite({ PATH: process.env.PATH, HOME: REAL, USERPROFILE: REAL, NODE_OPTIONS: pide(IMITA), ...extra }, dir, { plataforma: 'win32' });
  return { env, dir };
}
function correr(codigo, env) {
  const r = spawnSync(process.execPath, ['-e', codigo], { env, encoding: 'utf8', timeout: 30000 });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stderr, '', 'la pieza no escribe en la salida que una prueba compara');
  return r.stdout.trim().split('\n');
}
const DICE = "console.log(require('os').homedir());";

// 🔴 mutación: no cargar la pieza en `entornoDeSuite` → el programa escribe en la casa real.
test('HomeCambiada_ElProgramaEscribeEnLaDeJuguete_NoEnLaReal', () => {
  const { env } = enWindows('escribe');
  correr("require('fs').writeFileSync(require('path').join(require('os').homedir(), 'marca.txt'), 'x');", { ...env, HOME: CASA_A });
  assert.ok(!fs.existsSync(path.join(REAL, 'marca.txt')), 'escribió en la carpeta personal de quien corre');
  assert.ok(fs.existsSync(path.join(CASA_A, 'marca.txt')));
  // 🔴 mutación: no seguirla al arrancar → el que lee la variable, o lanza un programa que no es Node, ve la real
  assert.deepStrictEqual(correr('console.log(process.env.USERPROFILE);', { ...env, HOME: CASA_A }), [CASA_A]);
});

// 🔴 mutación: dejar fija la referencia (no mover SUITE_HOME_SEEN y SUITE_PROFILE_SEEN) → el segundo cambio no se sigue.
test('HomeCambiadaVariasVeces_SigueCadaCambio — en otro proceso, en el mismo, y la vuelta', () => {
  const { env } = enWindows('varias');
  const vistas = correr(`${DICE}
    process.stdout.write(require('child_process').execFileSync(process.execPath, ['-e', ${JSON.stringify(DICE)}], { env: { ...process.env, HOME: ${JSON.stringify(CASA_B)} }, encoding: 'utf8' }));
    const antes = process.env.HOME;
    process.env.HOME = ${JSON.stringify(CASA_B)}; ${DICE}
    process.env.HOME = antes; ${DICE}`, { ...env, HOME: CASA_A });
  assert.deepStrictEqual(vistas, [CASA_A, CASA_B, CASA_B, CASA_A]);
  // 🔴 mutación: no mover SUITE_HOME_SEEN → al volver a la primera, USERPROFILE queda en la de juguete
  assert.deepStrictEqual(correr(`process.env.HOME = ${JSON.stringify(CASA_A)}; ${DICE} process.env.HOME = ${JSON.stringify(REAL)}; ${DICE}`, env), [CASA_A, REAL]);
});

// 🔴 mutación: comparar las rutas sólo como texto → la misma carpeta escrita de otra forma parece puesta por la prueba.
test('MismaCarpetaConOtroNombre_CuentaComoLaMisma — como el nombre corto de Windows, acá con un enlace', () => {
  const { env } = enWindows('otro-nombre');
  const enlace = path.join(BASE, 'enlace');
  fs.symlinkSync(REAL, enlace, 'junction');
  assert.deepStrictEqual(correr(DICE, { ...env, HOME: CASA_A, USERPROFILE: enlace }), [CASA_A]);
  // y la misma HOME escrita de otra forma no es un cambio
  const distintas = enWindows('otro-nombre-distintas', { HOME: CASA_B });
  const enlaceB = path.join(BASE, 'enlace b');
  fs.symlinkSync(CASA_B, enlaceB, 'junction');
  assert.deepStrictEqual(correr(DICE, { ...distintas.env, HOME: enlaceB }), [REAL]);
});

// 🔴 mutación: copiar HOME siempre que difiere de USERPROFILE → pisa la que puso la prueba, o la de una máquina que ya
//    las trae distintas.
test('UserprofilePropia_NoSePisa — la que puso la prueba, y la máquina con las dos distintas de antes', () => {
  const { env, dir } = enWindows('propia');
  assert.deepStrictEqual(correr(DICE, { ...env, HOME: CASA_A, USERPROFILE: CASA_B }), [CASA_B]);
  const distintas = enWindows('distintas', { HOME: CASA_B });
  assert.deepStrictEqual(correr(DICE, distintas.env), [REAL], 'nadie cambió HOME');
  assert.deepStrictEqual(correr(DICE, { ...distintas.env, HOME: CASA_A }), [CASA_A], 'y si la prueba la cambia, la sigue');
  assert.deepStrictEqual(correr(DICE, env), [REAL], 'sin cambios, la de siempre');
  assert.deepStrictEqual(LAB.casasSeguidas(dir, 'tests/x.test.js'), [], 'lo que no hizo no se anota');
});

// 🔴 mutación: seguir a HOME sólo al arrancar y no en cada `homedir()` → el módulo que la cambia adentro lee la casa real.
test('ImportDeModulo_TambienLaSigue', () => {
  const { env } = enWindows('modulo');
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', "import { homedir } from 'os'; console.log(homedir());"], { env: { ...env, HOME: CASA_A }, encoding: 'utf8' });
  assert.strictEqual(r.stdout.trim(), CASA_A, r.stderr);
  // el cambio hecho adentro del módulo, después de cargarlo
  const adentro = spawnSync(process.execPath, ['--input-type=module', '-e', `import { homedir } from 'os'; process.env.HOME = ${JSON.stringify(CASA_A)}; console.log(homedir());`], { env, encoding: 'utf8' });
  assert.strictEqual(adentro.stdout.trim(), CASA_A, adentro.stderr);
});

// 🔴 mutación: no traducir la forma de Git Bash → USERPROFILE queda en `/c/…`, que Windows no entiende.
test('RutaDeGitBash_QuedaEnLaFormaDeWindows', () => {
  // la regla de rutas mira el sistema: acá la pieza se carga con el nombre de Windows
  const plataforma = path.join(BASE, 'dice windows.js');
  fs.writeFileSync(plataforma, "Object.defineProperty(process, 'platform', { value: 'win32' });\n");
  const { env } = enWindows('gitbash', { NODE_OPTIONS: `${pide(IMITA)} ${pide(plataforma)}` });
  assert.deepStrictEqual(correr(DICE, { ...env, HOME: '/c/juguete/casa' }), ['C:\\juguete\\casa']);
});

// 🔴 mutación: no anotar, anotar en la carpeta de la suite (saldría roja por dejar algo), o mostrarlo sin la palabra fija
//    que se busca en el registro de la CI.
test('CadaVezQueActua_LoAnota — programa, casa anterior y nueva, en un renglón que se busca con una palabra', () => {
  const { env, dir } = enWindows('anota');
  const programa = path.join(BASE, 'programa.js');
  fs.writeFileSync(programa, DICE);
  for (const HOME of [CASA_A, CASA_B]) assert.strictEqual(spawnSync(process.execPath, [programa], { env: { ...env, HOME }, encoding: 'utf8' }).stdout.trim(), HOME);
  // con `-e`, lo que sigue al código es un argumento, no el nombre del programa
  assert.strictEqual(spawnSync(process.execPath, ['-e', DICE, 'un-argumento'], { env: { ...env, HOME: CASA_A }, encoding: 'utf8' }).stdout.trim(), CASA_A);
  assert.deepStrictEqual(fs.readdirSync(dir), [], 'la carpeta de la suite queda como estaba');
  const notas = fs.readFileSync(env.SUITE_HOME_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepStrictEqual(notas[1], { program: 'programa.js', from: REAL, to: CASA_B });
  const renglones = LAB.casasSeguidas(dir, 'tests/x.test.js');
  assert.deepStrictEqual(renglones, [
    `HOME-SIN-USERPROFILE tests/x.test.js · programa.js · 2 veces · la primera, de ${REAL} a ${CASA_A}`,
    `HOME-SIN-USERPROFILE tests/x.test.js · node -e · 1 vez · la primera, de ${REAL} a ${CASA_A}`,
  ]);
});

// 🔴 mutación: que un corredor no muestre lo anotado → la lista se borra con la carpeta de la corrida y nadie la ve.
test('LosCorredores_MuestranLoAnotado', () => {
  // el de las portables se mide corriéndolo (RegistroDeLaCIDeWindows_LoTrae); en los otros dos, que lo pedido se imprima
  const imprime = {
    'scripts/lib/quick-suite-run.js': /for \(const renglon of LAB\.casasSeguidas\(.*\)\) logLine\(stateDir, renglon\);/,
    'skills/tycon-pipeline/scripts/lib/run-suites-json.js': /for \(const renglon of .*LAB\.casasSeguidas\(.*\) console\.log\(renglon\);/,
  };
  for (const [f, forma] of Object.entries(imprime)) assert.match(fs.readFileSync(path.join(RAIZ, f), 'utf8'), forma, f);
});

// 🔴 mutación: imprimirlo sin sangría, sin «ℹ» o, en una roja, después de una línea vacía de su salida → queda en un registro que se borra con la
//    máquina, y en el de la CI de Windows la búsqueda da vacío.
test('RegistroDeLaCIDeWindows_LoTrae — de una suite verde y de una roja', () => {
  const root = carpeta('corredor');
  for (const f of ['scripts/tests/portable-suites.test.sh', 'scripts/lib/lab-home.js', 'scripts/lib/git-bash.js']) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.copyFileSync(path.join(RAIZ, f), path.join(root, f));
  }
  // cada suite deja lo que anotaría la pieza, que sólo se carga en Windows
  const suite = (sale) => `require('fs').writeFileSync(process.env.TMPDIR + '.home-follow.jsonl', JSON.stringify({ program: 'x.js', from: 'a', to: 'b' }) + '\\n');\nconsole.log('✅ bien\\n\\nfin');\nprocess.exit(${sale});\n`;
  const nombres = { 'verde.js': 0, 'roja.js': 1 };
  for (const [n, sale] of Object.entries(nombres)) fs.writeFileSync(path.join(root, 'scripts', 'tests', n), suite(sale));
  fs.writeFileSync(path.join(root, 'scripts', 'tests', 'suites.json'), JSON.stringify({ diarias: Object.keys(nombres).map((n) => ({ raiz: 'arnes', ruta: `tests/${n}`, requiere: [] })), semanales: [] }));
  const env = { ...process.env, HOME: carpeta('casa del corredor'), USERPROFILE: carpeta('casa del corredor'), TYCON_PORTABLE_HOME: path.join(root, 'casa'), TYCON_SUITE_TIMES: 'off' };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_PORTABLE_ONLY', 'TYCON_PORTABLE_SHARD', 'TYCON_PORTABLE_SKIP', 'TYCON_PUBLIC_CI_OUT', 'SUITE_HOME_LOG']) delete env[k];
  const r = spawnSync(findGitBash().path || 'bash', [path.join(root, 'scripts', 'tests', 'portable-suites.test.sh').replace(/\\/g, '/')], { env, encoding: 'utf8', timeout: 120000 });
  const vistas = partialSuites(r.stdout);
  const citado = `${r.stdout}${r.stderr}`.replace(/^/gm, '| ');
  const busca = (bloque) => bloque.filter((l) => l.includes('HOME-SIN-USERPROFILE'));
  assert.ok(vistas.measured.some((x) => x.name === 'verde.js' && busca(x.lines).length === 1), citado);
  assert.ok(vistas.red.some((x) => x.name === 'roja.js' && busca(x.block).length === 1), citado);
});

// 🔴 mutación: cargar la pieza dos veces (una casa de prueba dentro de una suite), o perder el registro del corredor.
test('CasaDentroDeUnaSuite_UnaSolaCargaYElMismoRegistro', () => {
  const { env, dir } = enWindows('afuera', { NODE_OPTIONS: `${pide(IMITA)} --max-old-space-size=512` });
  const adentro = LAB.entornoDeSuite({ ...env, HOME: CASA_A, USERPROFILE: CASA_A }, carpeta('adentro/tmp'), { plataforma: 'win32' });
  assert.strictEqual(adentro.NODE_OPTIONS, env.NODE_OPTIONS);
  assert.match(adentro.NODE_OPTIONS, /--max-old-space-size=512/, 'lo que traía sigue');
  assert.strictEqual(adentro.SUITE_HOME_LOG, env.SUITE_HOME_LOG);
  assert.deepStrictEqual(correr(DICE, { ...adentro, HOME: CASA_B }), [CASA_B]);
  assert.strictEqual(LAB.casasSeguidas(dir, 'tests/x.test.js').length, 1);
});

// 🔴 mutación: pedirla sin mirar si está → en una copia de lab-home.js sola, ningún Node arranca. Y pasar una ruta de
//    Windows con `\`, que NODE_OPTIONS toma por un escape.
test('SinLaPieza_LaSuiteCorreIgual — y la ruta va entre comillas y con barras de un solo tipo', () => {
  const { env } = enWindows('ruta');
  assert.ok(env.NODE_OPTIONS.endsWith(` ${pide(PIEZA)}`), env.NODE_OPTIONS);
  const copia = path.join(carpeta('copia con espacios/scripts/lib'), 'lab-home.js');
  fs.copyFileSync(path.join(RAIZ, 'scripts', 'lib', 'lab-home.js'), copia);
  const sola = enWindows('sola', {}, require(copia));
  assert.strictEqual(sola.env.NODE_OPTIONS, pide(IMITA));
  assert.deepStrictEqual(correr(DICE, sola.env), [REAL]);
  // 🔴 mutación: mirar sólo la pieza → sin la regla de rutas que ella carga, ningún Node arranca
  fs.copyFileSync(PIEZA, path.join(path.dirname(copia), 'suite-home-follow.js'));
  assert.strictEqual(enWindows('sin-regla', {}, require(copia)).env.NODE_OPTIONS, pide(IMITA));
  // con las dos, la pieza se carga desde una ruta con espacios
  const reglas = 'skills/tycon-pipeline/scripts/lib';
  for (const f of ['path-resolver.js', 'path-shape.js']) fs.copyFileSync(path.join(RAIZ, reglas, f), path.join(carpeta(`copia con espacios/${reglas}`), f));
  assert.deepStrictEqual(correr(DICE, { ...enWindows('al-lado', {}, require(copia)).env, HOME: CASA_A }), [CASA_A]);
});

// 🔴 mutación: activarla fuera de Windows.
test('MacYLinux_NadaCambia — ni una variable, ni lo que lee Node', () => {
  for (const plataforma of ['darwin', 'linux']) {
    const dir = path.join(carpeta(`otra-${plataforma}`), 'tmp');
    fs.mkdirSync(dir);
    const env = LAB.entornoDeSuite({ PATH: '/bin', HOME: REAL, USERPROFILE: REAL }, dir, { plataforma });
    assert.deepStrictEqual(Object.keys(env).sort(), ['HOME', 'NODE_DISABLE_COMPILE_CACHE', 'PATH', 'TEMP', 'TMP', 'TMPDIR', 'USERPROFILE'], plataforma);
    assert.deepStrictEqual(LAB.casasSeguidas(dir, 'tests/x.test.js'), []);
  }
});
