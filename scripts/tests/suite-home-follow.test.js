'use strict';
/**
 * suite-home-follow.test.js — en Windows, una prueba que cambia sólo `HOME` no lee ni escribe la carpeta personal de verdad.
 * casa-de-prueba: cambia HOME sola a propósito, que es lo que se mide; toda carpeta es de mkdtemp.
 *
 * Windows se imita desde cualquier sistema: un `--require` hace que `os.homedir()` lea `USERPROFILE`, como allá, y
 * `entornoDeSuite` recibe `plataforma: 'win32'`. La carpeta «real» es una de juguete. No imita los permisos ni los
 * programas de Windows.
 *
 * Y la otra pieza que el corredor carga en Windows: la limpieza de una prueba espera a que suelten sus archivos, y el
 * borrado que hace el código del arnés no (lib/cleanup-retry.js).
 *
 * 🔴 REGLA DE ADMISIÓN: cada caso trae escrita la mutación que lo pone en rojo.
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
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
  // la casa de la cuenta que le arma el entorno a toda suite no es algo que anotó la pieza
  assert.deepStrictEqual(fs.readdirSync(dir).filter((n) => n !== LAB.CUENTA_DE_LA_SUITE), [], 'la carpeta de la suite queda como estaba');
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
  for (const f of ['scripts/tests/portable-suites.test.sh', 'scripts/lib/lab-home.js', 'scripts/lib/git-bash.js', 'scripts/tests/lib/cleanup-retry.js',
    'skills/tycon-pipeline/scripts/lib/path-resolver.js', 'skills/tycon-pipeline/scripts/lib/path-shape.js']) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.copyFileSync(path.join(RAIZ, f), path.join(root, f));
  }
  // cada suite deja lo que anotaría la pieza, que sólo se carga en Windows
  // y, donde el corredor carga la que reintenta la limpieza, lo que anotaría ella
  const suite = (sale) => `require('fs').writeFileSync(process.env.TMPDIR + '.home-follow.jsonl', JSON.stringify({ program: 'x.js', from: 'a', to: 'b' }) + '\\n');
if (Object.keys(require.cache).some((k) => k.endsWith('cleanup-retry.js'))) require('fs').appendFileSync(process.env.SUITE_CLEANUP_LOG, JSON.stringify({ test: 'x.test.js', target: 'caja', code: 'EPERM', attempts: 3, ok: true }) + '\\n');
console.log('✅ bien\\n\\nfin');\nprocess.exit(${sale});\n`;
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
  // 🔴 mutación: no cargar cleanup-retry.js en Windows, o cargarla en otro sistema
  const reintentos = (bloque) => bloque.filter((l) => l.includes('BORRADO-REINTENTADO x.test.js · caja · EPERM · se borró en el intento 3')).length;
  const espera = process.platform === 'win32' ? 1 : 0;
  assert.strictEqual(reintentos(vistas.measured.find((x) => x.name === 'verde.js').lines), espera, citado);
  assert.strictEqual(reintentos(vistas.red.find((x) => x.name === 'roja.js').block), espera, citado);
});

// ── La limpieza de una prueba espera a que suelten sus archivos (lib/cleanup-retry.js) ───────────────────────────────
const LIMPIEZA_JS = path.join(RAIZ, 'scripts', 'tests', 'lib', 'cleanup-retry.js');
const LIMPIEZA = require(LIMPIEZA_JS);
const DE_UNA_PRUEBA = path.join(RAIZ, 'scripts', 'tests', 'de-mentira.test.js');
const DEL_ARNES = path.join(RAIZ, 'scripts', 'lib', 'de-mentira.js');
/** El mismo código, como si estuviera escrito en `archivo`: la pila lo nombra a él. */
const escritoEn = (archivo, codigo) => vm.runInThisContext(codigo, { filename: archivo });

/**
 * Un `fs` de mentira que falla con `errores` en orden y después borra; `pedir` borra desde un archivo dado. Se llama con
 * `setImmediate`, para que en la pila esté sólo ese archivo.
 */
function fsDeMentira(nombre, errores) {
  const log = path.join(carpeta(nombre), 'registro.jsonl');
  const cuenta = { intentos: 0, esperas: 0 };
  const borrar = () => { const code = errores[cuenta.intentos++]; if (code) throw Object.assign(new Error(`${code}: de mentira`), { code }); };
  const falso = { rmSync: borrar, rmdirSync: borrar, unlinkSync: borrar, promises: { rm: async () => borrar() } };
  LIMPIEZA.install(falso, { tmp: BASE, root: RAIZ, log, pause: () => { cuenta.esperas++; }, pausePromise: async () => { cuenta.esperas++; } });
  const pedir = (archivo, { que = path.join(BASE, 'caja'), metodo = 'rmSync' } = {}) => new Promise((ok) => {
    const llama = metodo === 'promises.rm' ? 'async (f, p, ok) => { try { await f.promises.rm(p); ok(null); } catch (e) { ok(e.code); } }'
      : `(f, p, ok) => { try { f.${metodo}(p); ok(null); } catch (e) { ok(e.code); } }`;
    setImmediate(escritoEn(archivo, llama), falso, que, ok);
  });
  return { cuenta, pedir, notas: () => LIMPIEZA.notes(log) };
}
const METODOS = ['rmSync', 'rmdirSync', 'unlinkSync', 'promises.rm'];

// 🔴 mutación: no reintentar, o no anotarlo.
test('Limpieza_TomadaYSoltada_Borra — y queda anotado cuántos intentos llevó', async () => {
  for (const metodo of METODOS) {
    const f = fsDeMentira(`soltada ${metodo}`, ['EPERM', 'EBUSY', 'ENOTEMPTY']);
    assert.strictEqual(await f.pedir(DE_UNA_PRUEBA, { metodo }), null, metodo);
    assert.deepStrictEqual(f.cuenta, { intentos: 4, esperas: 3 }, metodo);
    assert.deepStrictEqual(f.notas(), ['BORRADO-REINTENTADO de-mentira.test.js · caja · EPERM · se borró en el intento 4'], metodo);
  }
  const yaNoEsta = fsDeMentira('ya no está', ['EPERM', 'ENOENT']);
  assert.strictEqual(await yaNoEsta.pedir(DE_UNA_PRUEBA), null, 'lo que faltaba se terminó de borrar');
});

// 🔴 mutación: no mirar la pila, mirar sólo el primero o el último archivo, o que alcance con que uno sea de una prueba.
test('BorradoDelArnes_FallaAlPrimerIntento — también adentro del proceso de una prueba', async () => {
  for (const metodo of METODOS) {
    const f = fsDeMentira(`del arnés ${metodo}`, ['EPERM']);
    assert.strictEqual(await f.pedir(DEL_ARNES, { metodo }), 'EPERM', metodo);
    assert.deepStrictEqual([f.cuenta, f.notas()], [{ intentos: 1, esperas: 0 }, []], metodo);
  }
  // la prueba llama al arnés, que borra; el arnés llama a una función de la prueba, que borra; y la prueba llama a código
  // armado con `new Function`, que no dice de qué archivo es
  for (const [afuera, adentro] of [[DE_UNA_PRUEBA, DEL_ARNES], [DEL_ARNES, DE_UNA_PRUEBA], [DE_UNA_PRUEBA, 'new Function']]) {
    const f = fsDeMentira(`mezcla ${path.basename(afuera)}`, []);
    const falso = { rmSync: () => { f.cuenta.intentos++; throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); }, promises: {} };
    falso.rmdirSync = falso.unlinkSync = falso.promises.rm = falso.rmSync;
    LIMPIEZA.install(falso, { tmp: BASE, root: RAIZ, log: path.join(BASE, 'mezcla.jsonl'), pause: () => {} });
    const borra = adentro === 'new Function' ? new Function('f', 'p', 'return f.rmSync(p)') : escritoEn(adentro, '(f, p) => f.rmSync(p)');
    const code = await new Promise((ok) => { setImmediate(escritoEn(afuera, '(borra, f, p, ok) => { try { borra(f, p); ok(null); } catch (e) { ok(e.code); } }'), borra, falso, path.join(BASE, 'caja'), ok); });
    assert.deepStrictEqual([code, f.cuenta.intentos], ['EPERM', 1], `${path.basename(afuera)} llama a ${path.basename(adentro)}`);
  }
});

// 🔴 mutación: sacar cualquiera de las otras condiciones: el error, la carpeta temporal, el repo, un archivo de verdad.
test('LoQueNoEsLimpieza_FallaAlPrimerIntento — otro error, otra carpeta, otro repo, `node -e`', async () => {
  const casos = {
    'otro error': { errores: ['EACCES'], archivo: DE_UNA_PRUEBA },
    'afuera de la temporal': { archivo: DE_UNA_PRUEBA, que: path.join(RAIZ, 'no-existe') },
    'la temporal entera': { archivo: DE_UNA_PRUEBA, que: BASE },
    'una prueba de otro repo': { archivo: path.join(BASE, 'scripts', 'tests', 'x.test.js') },
    'node -e': { archivo: '[eval]' },
    // un nombre suelto no es una ruta, aunque desde la carpeta en la que corre dé la de una prueba
    'un nombre que no es una ruta': { archivo: path.relative(process.cwd(), DE_UNA_PRUEBA) },
  };
  for (const [nombre, { errores = ['EPERM'], archivo, que }] of Object.entries(casos)) {
    const f = fsDeMentira(nombre, errores);
    assert.strictEqual(await f.pedir(archivo, { que }), errores[0], nombre);
    assert.deepStrictEqual([f.cuenta, f.notas()], [{ intentos: 1, esperas: 0 }, []], nombre);
  }
  // otro error en un reintento también sale, y no el primero
  const cambia = fsDeMentira('cambia', ['EPERM', 'EACCES']);
  assert.strictEqual(await cambia.pedir(DE_UNA_PRUEBA), 'EACCES');
});

// 🔴 mutación: dar por borrado lo que sigue tomado, o esperar sin tope.
test('LoQueNadieSuelta_SigueSaliendoRojo — con el error original y anotado', async () => {
  for (const metodo of ['rmSync', 'promises.rm']) {
    const f = fsDeMentira(`tomada siempre ${metodo}`, Array(LIMPIEZA.ATTEMPTS + 5).fill('EBUSY'));
    assert.strictEqual(await f.pedir(DE_UNA_PRUEBA, { metodo }), 'EBUSY');
    assert.strictEqual(f.cuenta.intentos, LIMPIEZA.ATTEMPTS);
    assert.deepStrictEqual(f.notas(), [`BORRADO-REINTENTADO de-mentira.test.js · caja · EBUSY · seguía tomado después de ${LIMPIEZA.ATTEMPTS} intentos`]);
  }
});

// Con la pieza cargada como la carga el corredor y una carpeta tomada de verdad por otro proceso. En Windows el error lo da
// el sistema; en los demás, que dejan borrar igual, se imita mientras ese proceso vive.
// 🔴 mutación: no cargar la pieza al arrancar, o que no cambie el `fs` que importa un módulo.
test('CarpetaTomadaPorOtroProceso_LaPruebaEspera_ElArnesNo', () => {
  const mira = path.join(BASE, 'mira.js');
  fs.writeFileSync(mira, `const fs = require('fs'); const real = fs.rmSync; globalThis.intentos = 0;
fs.rmSync = (...a) => {
  globalThis.intentos++;
  try {
    if (process.platform !== 'win32' && globalThis.tomado.signalCode === null && !globalThis.tomado.killed) throw Object.assign(new Error('EPERM: imitado'), { code: 'EPERM' });
    return real(...a);
  } catch (e) { if (process.env.RELEASE === '1') globalThis.tomado.kill(); throw e; }
};\n`);
  const programa = `import fs, { rmSync } from 'fs'; import vm from 'vm'; import { spawn } from 'child_process';
const { FOLDER, CALLER } = process.env;
globalThis.tomado = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000); console.log(1)'], { cwd: FOLDER, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, NODE_OPTIONS: '' } });
const borra = vm.runInThisContext('(rmSync, p, dice) => { let code = null; try { rmSync(p, { recursive: true, force: true }); } catch (e) { code = e.code; } dice(code); }', { filename: CALLER });
// la carpeta queda tomada cuando el otro proceso ya arrancó, no cuando se lo lanza
globalThis.tomado.stdout.once('data', () => setImmediate(borra, rmSync, FOLDER, (code) => { const queda = fs.existsSync(FOLDER); globalThis.tomado.kill(); console.log(JSON.stringify({ code, queda, intentos: globalThis.intentos })); }));`;
  const correrla = (nombre, CALLER, RELEASE) => {
    const FOLDER = carpeta(`${nombre}/caja`);
    const log = path.join(BASE, nombre, 'registro.jsonl');
    const env = { ...process.env, TMPDIR: BASE, TEMP: BASE, TMP: BASE, NODE_OPTIONS: `${pide(mira)} ${pide(LIMPIEZA_JS)}`, [LIMPIEZA.LOG_VAR]: log, FOLDER, CALLER, RELEASE };
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', programa], { env, encoding: 'utf8', timeout: 60000 });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stderr, '', 'la pieza no escribe en la salida que una prueba compara');
    return { ...JSON.parse(r.stdout), notas: LIMPIEZA.notes(log) };
  };
  const dePrueba = correrla('la prueba espera', DE_UNA_PRUEBA, '1');
  assert.deepStrictEqual([dePrueba.code, dePrueba.queda, dePrueba.notas.length], [null, false, 1], JSON.stringify(dePrueba));
  assert.ok(dePrueba.intentos > 1, JSON.stringify(dePrueba));
  const delArnes = correrla('el arnés no', DEL_ARNES, '0');
  assert.ok(['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(delArnes.code), JSON.stringify(delArnes));
  assert.deepStrictEqual([delArnes.queda, delArnes.intentos, delArnes.notas], [true, 1, []], JSON.stringify(delArnes));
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
    // NODE_OPTIONS y TYCON_TEST_ACCOUNT_HOME son la casa de la cuenta de la suite, en todo sistema (test-isolation.test.js);
    // la pieza que sigue a HOME no va
    assert.deepStrictEqual(Object.keys(env).sort(), ['HOME', 'NODE_DISABLE_COMPILE_CACHE', 'NODE_OPTIONS', 'PATH', 'TEMP', 'TMP', 'TMPDIR', 'TYCON_TEST_ACCOUNT_HOME', 'USERPROFILE'], plataforma);
    assert.doesNotMatch(env.NODE_OPTIONS, /suite-home-follow/, plataforma);
    assert.deepStrictEqual(LAB.casasSeguidas(dir, 'tests/x.test.js'), []);
  }
});
