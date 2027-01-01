'use strict';
/**
 * own-tmp.test.js — la carpeta temporal propia de un archivo de prueba (lib/own-tmp.js): lo que el archivo y sus hijos
 * crean en la carpeta temporal queda adentro de ella, y al salir el proceso no queda nada. Y loose-tmp.js, que se la da a
 * una prueba corrida suelta por cargar un ayudante común, sin que la pida.
 *
 * Cada caso lanza un proceso aparte con una carpeta temporal de juguete como TMPDIR, y mira qué quedó en ella.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { once } = require('events');
const { spawn, spawnSync } = require('child_process');
const { deadPid } = require('../../../../scripts/tests/lib/dead-process.js');
// la carpeta que da el sh y la de node, comparadas como rutas y no como textos
const { slashPath, isInsidePath } = require('../../../../scripts/tests/lib/path-forms.js');
const { looksRandom } = require('../../../../scripts/hooks/temp-sweep.js');

const AYUDANTE = path.join(__dirname, 'lib', 'own-tmp.js');
// el equipo, el número de proceso y el sufijo de mkdtemp
const PROPIA = /^[0-9a-f]{6}p\d+-[A-Za-z0-9]{6}$/;

function correr(t, programa, { tmp } = {}) {
  const base = tmp || fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'own-tmp-base-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const env = { ...process.env, TMPDIR: base, TMP: base, TEMP: base };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['-e', programa, AYUDANTE], { encoding: 'utf8', env });
  return { base, r };
}

// 🔴 Falla con: el ayudante no apunta TMPDIR a su carpeta, o no la borra al salir.
test('T1 LoDelArchivo_NoQuedaAlSalir', (t) => {
  const programa = `
    const fs = require('fs'), os = require('os'), path = require('path');
    const { dir } = require(process.argv[1]);
    const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-'));
    fs.writeFileSync(path.join(lab, 'x'), 'x');
    console.log(JSON.stringify({ dir, lab, env: process.env.TMPDIR }));
  `;
  const { base, r } = correr(t, programa);
  assert.strictEqual(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  assert.ok(o.dir && o.dir.startsWith(base + path.sep), `la carpeta propia nace en la temporal de siempre: ${o.dir}`);
  assert.match(path.basename(o.dir), PROPIA);
  // con un sufijo fijo: de los que saca mkdtemp, el barrido deja afuera a propósito menos de dos en cien
  assert.ok(looksRandom(path.basename(o.dir).replace(/\w{6}$/, 'AbC123')), 'el barrido del arranque lo reconoce');
  assert.strictEqual(o.env, o.dir);
  assert.ok(o.lab.startsWith(o.dir + path.sep), 'lo que el archivo crea va adentro');
  assert.deepStrictEqual(fs.readdirSync(base), [], 'al salir no queda nada');
});

// 🔴 Falla con: un hijo lanzado con el ambiente del proceso escribe en la carpeta temporal de siempre.
test('T2 LoDeUnHijo_TambienSeBorra', (t) => {
  const programa = `
    const { spawnSync } = require('child_process');
    require(process.argv[1]);
    const r = spawnSync('sh', ['-c', 'd=$(mktemp -d "\${TMPDIR%/}/hijo.XXXXXX") && if command -v cygpath >/dev/null 2>&1; then cygpath -m "$d"; else echo "$d"; fi'], { encoding: 'utf8' });
    process.stdout.write(r.stdout);
  `;
  const { base, r } = correr(t, programa);
  assert.strictEqual(r.status, 0, r.stderr);
  // en Windows el sh da `/tmp/…`: cygpath la pasa a `C:/…` en el mismo sh; en Mac y Linux sale tal cual
  const childDir = slashPath(r.stdout.trim());
  assert.ok(isInsidePath(childDir, base) && PROPIA.test(path.posix.basename(path.posix.dirname(childDir))),
    `el hijo usó la carpeta propia: ${r.stdout}`);
  assert.deepStrictEqual(fs.readdirSync(base), []);
});

const QUE_ESPERA = `
    const { dir } = require(process.argv[1]);
    require('fs').writeFileSync(require('path').join(dir, 'x'), 'x');
    process.stdout.write(dir);
    setInterval(() => {}, 1000);
  `;
/** Un proceso que carga el ayudante (o el archivo de prueba de `args`), deja algo en su carpeta y queda esperando: `{ hijo, dir }`. */
async function enMarcha(t, base, args = ['-e', QUE_ESPERA, AYUDANTE]) {
  const hijo = spawn(process.execPath, args, { env: { ...process.env, TMPDIR: base, TMP: base, TEMP: base }, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  t.after(() => hijo.kill('SIGKILL'));
  const antes = once(hijo, 'exit').then(([codigo]) => { throw new Error(`el hijo salió (${codigo}) sin decir su carpeta`); });
  const [salida] = await Promise.race([once(hijo.stdout, 'data'), antes]);
  antes.catch(() => { /* salir después de decirla es lo esperado */ });
  return { hijo, dir: String(salida) };
}

// 🔴 Falla con: la carpeta de una corrida cortada queda, se borra la de una viva, o se borra una que no es de esta pieza.
test('T4 CorridaCortada_LaBorraLaProxima_YNadaMas', async (t) => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'own-tmp-base-')));
  const viva = await enMarcha(t, base);
  const cortada = await enMarcha(t, base);
  cortada.hijo.kill('SIGTERM');
  const [codigo, senal] = await once(cortada.hijo, 'exit');
  assert.deepStrictEqual([codigo, senal], [null, 'SIGTERM'], 'una prueba cortada muere por la señal, nunca con 0');
  assert.ok(fs.existsSync(cortada.dir), 'el corte deja la carpeta');

  // la cortada, con un número que no existe seguro: el sistema puede darle el suyo a otro proceso enseguida
  const nombre = path.basename(cortada.dir).replace(/p\d+-(\w+)$/, `p${deadPid()}-$1`);
  fs.renameSync(cortada.dir, path.join(base, nombre));
  // no son de esta pieza en este equipo; la última, de un proceso del sistema, por el que no hay permiso para preguntar
  const ajenas = ['prueba-vieja-AbC123', nombre.replace(/\w{6}p/, 'zzzzzzp'), `otra-${nombre}`, `${nombre}-mas`,
    nombre.replace(/p\d+-/, process.platform === 'win32' ? 'p4-' : 'p1-')];
  // con el nombre largo de antes, `prueba-<archivo>-` adelante: la de un proceso vivo queda y la del cortado se borra
  ajenas.push(`prueba-un-archivo-${path.basename(viva.dir)}`);
  const larga = `prueba-un-archivo-${nombre}`;
  assert.ok(looksRandom(larga.replace(/\w{6}$/, 'AbC123')), 'el barrido del arranque la reconoce');
  for (const n of [...ajenas, larga]) fs.mkdirSync(path.join(base, n));
  const archivo = nombre.replace(/\w{6}$/, 'AbC123');
  fs.writeFileSync(path.join(base, archivo), 'un archivo, no una carpeta');

  const { r } = correr(t, 'require(process.argv[1]);', { tmp: base });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(fs.readdirSync(base).sort(), [...ajenas, archivo, path.basename(viva.dir)].sort());
  assert.ok(fs.existsSync(path.join(viva.dir, 'x')), 'la de la corrida viva queda entera');
});

// 🔴 Falla con: no poder borrar se calla, o cambia el código de salida de la prueba.
test('T5 SinPoderBorrar_LoDiceYNoCambiaElResultado', (t) => {
  const { r } = correr(t, `
    require(process.argv[1]);
    require('fs').rmSync = () => { throw Object.assign(new Error('tomada'), { code: 'EBUSY' }); };
    process.exitCode = 3;
  `);
  assert.strictEqual(r.status, 3);
  assert.match(r.stderr, /no pude borrar .*[0-9a-f]{6}p\d+-\w{6} \(EBUSY\)/);
});

// En Windows, git no abre una ruta de más de 259 letras, y adentro de esta carpeta van repos enteros. Cuentan también las
// carpetas que git arma por un instante: al recibir un empuje suma 29 letras a la ruta de cada objeto
// (`./objects/tmp_objdir-incoming-XXXXXX/`).
const TOPE = 21;
// 🔴 Falla con: el nombre vuelve a llevar el del archivo de prueba, o cualquier otra cosa que lo alargue.
test('T6 ElNombre_NoPasaDelTope_ConElArchivoDePruebaMasLargo', (t) => {
  const carpetas = [__dirname, path.join(__dirname, '..', '..', '..', '..', 'scripts', 'tests')];
  const [archivo] = carpetas.flatMap((d) => fs.readdirSync(d)).filter((n) => n.endsWith('.test.js')).sort((a, b) => b.length - a.length);
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'own-tmp-base-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.writeFileSync(path.join(base, archivo), `process.stdout.write(JSON.stringify({ ...require(${JSON.stringify(AYUDANTE)}), pid: process.pid }));`);
  const env = { ...process.env, TMPDIR: base, TMP: base, TEMP: base };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, [path.join(base, archivo)], { encoding: 'utf8', env, windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
  const { dir, pid } = JSON.parse(r.stdout);
  // con el número de proceso más largo que da un sistema (7 cifras, en Linux), para que no dependa del que tocó
  const largo = path.basename(dir).length - String(pid).length + 7;
  assert.ok(largo <= TOPE, `el nombre de la carpeta mide ${largo} y el tope es ${TOPE}: ${path.basename(dir)}`);
});

// 🔴 Falla con: sin poder crear su carpeta, el ayudante tira o cambia TMPDIR igual.
test('T3 SinPoderCrearla_NoCambiaNada', (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'own-tmp-falta-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const falta = path.join(raiz, 'no-existe');
  const { r } = correr(t, 'const o = require(process.argv[1]); console.log(JSON.stringify({ dir: o.dir, env: process.env.TMPDIR }));', { tmp: falta });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout), { dir: null, env: falta });
});

// ── loose-tmp.js: la misma carpeta para una prueba corrida suelta, sin que la pida ──────────────────────────────────

const AYUDANTES = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'tests', 'lib');
const CON_LA_PIEZA = [
  ...['shell-path', 'window-passed', 'harness-copy', 'path-forms', 'office-fixtures'].map((n) => path.join(AYUDANTES, `${n}.js`)),
  ...['console-paths', 'public-copy'].map((n) => path.join(__dirname, 'lib', `${n}.js`)),
];

/** Una carpeta nueva que se borra al terminar el caso. */
function carpeta(t, prefijo) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefijo)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Un archivo que sólo carga `ayudante`, arma un laboratorio en la carpeta temporal, dice dónde está y corre `despues`. */
function archivoCon(t, ayudante, { nombre = 'una.test.js', despues = '' } = {}) {
  const archivo = path.join(carpeta(t, 'own-tmp-archivo-'), nombre);
  fs.writeFileSync(archivo, `
    require(${JSON.stringify(ayudante)});
    const fs = require('fs'), os = require('os'), path = require('path');
    const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-'));
    fs.writeFileSync(path.join(lab, 'x'), 'x');
    process.stdout.write(lab);
    ${despues}
  `);
  return archivo;
}

/** Corre el archivo con `base` de carpeta temporal y devuelve dónde quedó su laboratorio. */
function laboratorioDe(archivo, env) {
  const limpio = { ...env };
  delete limpio.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, [archivo], { encoding: 'utf8', env: limpio, windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
}
const conTemporal = (base) => ({ ...process.env, TMPDIR: base, TMP: base, TEMP: base });

// 🔴 Falla con: un ayudante de la lista deja de cargar loose-tmp.js, o loose-tmp.js no arma la carpeta.
test('T7 PruebaSuelta_ConUnAyudanteComun_NoDejaNada', (t) => {
  for (const ayudante of CON_LA_PIEZA) {
    const base = carpeta(t, 'own-tmp-base-');
    const lab = laboratorioDe(archivoCon(t, ayudante), conTemporal(base));
    assert.match(path.basename(path.dirname(lab)), PROPIA, `${path.basename(ayudante)}: el laboratorio va en la carpeta propia`);
    assert.deepStrictEqual(fs.readdirSync(base), [], `${path.basename(ayudante)}: al salir no queda nada`);
  }
});

// Un programa que lanza la prueba puede dejarle algo para después: borrarlo cuando el programa termina la rompería.
// 🔴 Falla con: la carpeta propia se arma en cualquier programa que carga un ayudante, y no sólo en una prueba.
test('T8 UnProgramaQueNoEsUnaPrueba_NoCambiaNada', (t) => {
  const base = carpeta(t, 'own-tmp-base-');
  const lab = laboratorioDe(archivoCon(t, CON_LA_PIEZA[0], { nombre: 'programa.js' }), conTemporal(base));
  assert.strictEqual(path.dirname(lab), base);
  assert.ok(fs.existsSync(path.join(lab, 'x')), 'lo que dejó sigue ahí');
});

// 🔴 Falla con: bajo un corredor se arma otra carpeta adentro de la de la suite, que alarga cada ruta y tapa lo que deja.
test('T9 BajoUnCorredor_NoCambiaNada', (t) => {
  const { entornoDeSuite } = require('../../../../scripts/lib/lab-home.js');
  const suite = path.join(carpeta(t, 'own-tmp-corredor-'), 'suite');
  fs.mkdirSync(suite);
  const env = { ...process.env };
  delete env.TYCON_TEST_ACCOUNT_HOME;
  const lab = laboratorioDe(archivoCon(t, CON_LA_PIEZA[0]), entornoDeSuite(env, suite));
  assert.strictEqual(path.dirname(lab), suite);
  assert.ok(fs.existsSync(path.join(lab, 'x')), 'el corredor mide lo que dejó la suite, y lo borra él');
});

// 🔴 Falla con: lo de una prueba cortada a la mitad queda para siempre, o la limpieza toca lo de otra que sigue corriendo.
test('T10 PruebaCortadaALaMitad_LaLimpiaOtraPrueba_YLaVivaQuedaEntera', async (t) => {
  const base = carpeta(t, 'own-tmp-base-');
  const queSigue = { despues: 'setInterval(() => {}, 1000);' };
  const cortada = await enMarcha(t, base, [archivoCon(t, CON_LA_PIEZA[0], { nombre: 'cortada.test.js', ...queSigue })]);
  const viva = await enMarcha(t, base, [archivoCon(t, CON_LA_PIEZA[1], { nombre: 'viva.test.js', ...queSigue })]);
  cortada.hijo.kill('SIGKILL');
  await once(cortada.hijo, 'exit');
  const suya = path.dirname(cortada.dir);
  assert.ok(fs.existsSync(path.join(cortada.dir, 'x')), 'el corte deja lo que la prueba tenía armado');
  // con un número que no existe seguro: el sistema puede darle el suyo a otro proceso enseguida
  fs.renameSync(suya, path.join(base, path.basename(suya).replace(/p\d+-(\w+)$/, `p${deadPid()}-$1`)));

  laboratorioDe(archivoCon(t, CON_LA_PIEZA[3], { nombre: 'otra.test.js' }), conTemporal(base));
  assert.deepStrictEqual(fs.readdirSync(base), [path.basename(path.dirname(viva.dir))], 'sólo queda la de la prueba viva');
  assert.ok(fs.existsSync(path.join(viva.dir, 'x')), 'y queda entera');
});
