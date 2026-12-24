'use strict';
/**
 * harness-copy.test.js — la copia del arnés para las pruebas (lib/harness-copy.js) es la misma con molde y sin molde,
 * cada proceso recibe la suya y un cambio en el origen arma otra.
 *
 * Todo corre sobre un arnés de juguete (un repo con `skills/` y `scripts/`) y una carpeta de moldes propia de cada
 * prueba: no toca la carpeta de moldes de la máquina ni copia el arnés real.
 * stable-data: la fecha de los commits es fija; el reloj sólo fecha el sello de uso de un molde.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, spawn } = require('child_process');
const { deadPid } = require('./lib/dead-process.js');

const HC = path.join(__dirname, 'lib', 'harness-copy.js');
const { makeCopy, copyOrigin } = require(HC);

const ENV_GIT = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@acme.test',
  GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@acme.test', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete ENV_GIT[k];
const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...a],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: ENV_GIT });

function temporal(t, prefijo) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefijo)));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

// el arnés de juguete: versionados, uno ejecutable, uno sólo para el dueño, uno sin versionar, uno ignorado, uno
// versionado y borrado del disco, un enlace y un binario
function arnesDeJuguete(t) {
  const raiz = temporal(t, 'hc-origen-');
  const escribir = (rel, txt, modo) => {
    fs.mkdirSync(path.dirname(path.join(raiz, rel)), { recursive: true });
    fs.writeFileSync(path.join(raiz, rel), txt);
    if (modo) fs.chmodSync(path.join(raiz, rel), modo);
  };
  escribir('scripts/lib/a.js', 'module.exports = 1;\n');
  escribir('scripts/tools/run.sh', '#!/bin/sh\necho hola\n', 0o755);
  escribir('scripts/privado.txt', 'secreto\n', 0o600);
  escribir('skills/tycon-pipeline/scripts/marker.js', 'console.log("marker");\n');
  escribir('skills/tycon-pipeline/SKILL.md', '# skill\n');
  escribir('scripts/borrado.js', 'se va\n');
  escribir('.gitignore', '*.log\n');
  escribir('fuera/no-va.txt', 'fuera de skills y scripts\n');
  fs.writeFileSync(path.join(raiz, 'scripts', 'binario.bin'), crypto.randomBytes(4096));
  git(raiz, 'init', '-q');
  git(raiz, 'add', '-A');
  git(raiz, 'commit', '-q', '-m', 'origen');
  fs.rmSync(path.join(raiz, 'scripts', 'borrado.js'));
  escribir('scripts/nuevo-sin-versionar.js', 'nuevo\n');
  escribir('scripts/ruido.log', 'ignorado\n');
  escribir('skills/tycon-pipeline/SKILL.md', '# skill cambiado sin commitear\n');
  if (process.platform !== 'win32') fs.symlinkSync('a.js', path.join(raiz, 'scripts', 'lib', 'enlace.js'));
  return raiz;
}

// cada entrada de `base/rel` con su tipo, permisos y contenido (y la fecha, si `conFecha`), salvo las de `salvo`
function recorrer(base, rel, salvo, conFecha, lista = []) {
  for (const n of fs.readdirSync(path.join(base, rel)).sort()) {
    const r = path.join(rel, n);
    if (salvo.includes(r)) continue;
    const st = fs.lstatSync(path.join(base, r));
    if (st.isDirectory()) { lista.push([r, 'carpeta', st.mode]); recorrer(base, r, salvo, conFecha, lista); } else if (st.isSymbolicLink()) {
      lista.push([r, 'enlace', fs.readlinkSync(path.join(base, r))]);
    } else {
      lista.push([r, 'archivo', st.mode, conFecha ? st.mtimeMs : null, crypto.createHash('sha256').update(fs.readFileSync(path.join(base, r))).digest('hex')]);
    }
  }
  return lista;
}

// todo lo que una prueba puede ver de la copia: cada archivo con su tipo, permisos, fecha y contenido, lo que git dice
// y cada archivo de `.git` menos el índice (que guarda la identidad de cada archivo en el disco, distinta en cada copia)
function retrato(dir) {
  return {
    raiz: fs.statSync(dir).mode,
    archivos: recorrer(dir, '', ['.git'], true),
    git: recorrer(path.join(dir, '.git'), '', ['index'], false),
    head: git(dir, 'rev-parse', 'HEAD'),
    main: git(dir, 'rev-parse', 'refs/remotes/origin/main'),
    rama: git(dir, 'symbolic-ref', 'HEAD'),
    commit: git(dir, 'log', '-1', '--format=%T%n%an%n%ae%n%ad%n%cn%n%ce%n%cd%n%B'),
    indice: git(dir, 'ls-files', '-s'),
    estado: git(dir, 'status', '--porcelain=v1', '--untracked-files=all'),
    config: fs.readFileSync(path.join(dir, '.git', 'config'), 'utf8'),
    refs: git(dir, 'for-each-ref', '--format=%(refname) %(objectname)'),
  };
}

const moldesEn = (cache) => fs.readdirSync(cache).filter((n) => /^[0-9a-f]{64}$/.test(n));
const vinoDelMolde = (dir) => copyOrigin(dir) === 'molde';

test('con molde y sin molde la copia es la misma: archivos, permisos, fechas, commit e índice', (t) => {
  const origen = arnesDeJuguete(t);
  const cache = temporal(t, 'hc-moldes-');
  fs.chmodSync(cache, 0o700);
  const sin = makeCopy({ root: origen, cache: '0' });
  const primera = makeCopy({ root: origen, cache });
  assert.strictEqual(moldesEn(cache).length, 1, 'la primera copia deja su molde');
  const segunda = makeCopy({ root: origen, cache });
  assert.ok(!vinoDelMolde(sin) && !vinoDelMolde(primera), 'la primera se arma');
  assert.ok(vinoDelMolde(segunda), 'la segunda copia es un clon del molde');
  const esperado = retrato(sin);
  assert.ok(esperado.archivos.some(([r]) => r === path.join('scripts', 'nuevo-sin-versionar.js')), 'lo sin versionar va');
  assert.ok(!esperado.archivos.some(([r]) => /ruido\.log|borrado\.js|no-va\.txt/.test(r)), 'lo ignorado, lo borrado y lo de afuera no van');
  assert.strictEqual(esperado.estado, '', 'la copia queda limpia');
  assert.deepStrictEqual(retrato(primera), esperado);
  assert.deepStrictEqual(retrato(segunda), esperado);
  assert.notStrictEqual(segunda, primera);
});

test('cada proceso recibe su copia: lo que una prueba hace en la suya no llega a otra ni al molde', (t) => {
  const origen = arnesDeJuguete(t);
  const cache = temporal(t, 'hc-moldes-');
  fs.chmodSync(cache, 0o700);
  const esperado = retrato(makeCopy({ root: origen, cache: '0' }));
  makeCopy({ root: origen, cache });
  const a = makeCopy({ root: origen, cache });
  const b = makeCopy({ root: origen, cache });
  assert.ok(vinoDelMolde(a) && vinoDelMolde(b));
  fs.writeFileSync(path.join(a, 'scripts', 'lib', 'a.js'), 'roto\n');
  fs.writeFileSync(path.join(a, 'team-profile.json'), '{}');
  fs.chmodSync(path.join(a, 'scripts', 'tools', 'run.sh'), 0o644);
  git(a, 'add', '-A');
  git(a, 'commit', '-q', '-m', 'cambio de una prueba');
  git(a, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.deepStrictEqual(retrato(b), esperado, 'la otra copia no cambió');
  const c = makeCopy({ root: origen, cache });
  assert.ok(vinoDelMolde(c));
  assert.deepStrictEqual(retrato(c), esperado, 'el molde no cambió');
});

test('un cambio en el origen arma otra copia: contenido del mismo tamaño, permisos, un archivo nuevo y uno borrado', (t) => {
  const origen = arnesDeJuguete(t);
  const cache = temporal(t, 'hc-moldes-');
  fs.chmodSync(cache, 0o700);
  makeCopy({ root: origen, cache });
  const cambios = [
    ['contenido', () => fs.writeFileSync(path.join(origen, 'scripts', 'lib', 'a.js'), 'module.exports = 2;\n')],
    // en Windows el modo no tiene bit de ejecución: el único permiso que se ve en él es el de sólo lectura
    ['permisos', () => fs.chmodSync(path.join(origen, 'scripts', 'lib', 'a.js'), process.platform === 'win32' ? 0o444 : 0o755)],
    ['archivo nuevo', () => fs.writeFileSync(path.join(origen, 'skills', 'tycon-pipeline', 'otro.js'), 'x\n')],
    ['archivo borrado', () => fs.rmSync(path.join(origen, 'scripts', 'privado.txt'))],
  ];
  let moldes = 1;
  for (const [que, cambiar] of cambios) {
    cambiar();
    const esperado = retrato(makeCopy({ root: origen, cache: '0' }));
    const nueva = makeCopy({ root: origen, cache });
    assert.deepStrictEqual(retrato(nueva), esperado, `${que}: la copia trae el origen de ahora`);
    moldes += 1;
    assert.strictEqual(moldesEn(cache).length, moldes, `${que}: otro molde`);
    if (que !== 'contenido') continue;
    const deNuevo = makeCopy({ root: origen, cache });
    assert.ok(vinoDelMolde(deNuevo), `${que}: la siguiente sale del molde nuevo`);
    assert.deepStrictEqual(retrato(deNuevo), esperado, `${que}: y es la misma`);
  }
});

test('un molde dañado no se entrega: la copia se arma sin molde y el molde se arma de nuevo', (t) => {
  const origen = arnesDeJuguete(t);
  const cache = temporal(t, 'hc-moldes-');
  fs.chmodSync(cache, 0o700);
  const esperado = retrato(makeCopy({ root: origen, cache: '0' }));
  makeCopy({ root: origen, cache });
  const [clave] = moldesEn(cache);
  const molde = path.join(cache, clave);
  const danos = [
    ['un archivo cambiado', () => fs.writeFileSync(path.join(molde, 'scripts', 'lib', 'a.js'), 'module.exports = 9;\n')],
    ['un archivo de más', () => fs.writeFileSync(path.join(molde, 'scripts', 'intruso.js'), 'x\n')],
    ['un archivo de menos', () => fs.rmSync(path.join(molde, 'skills', 'tycon-pipeline', 'scripts', 'marker.js'))],
  ];
  for (const [que, danar] of danos) {
    danar();
    const copia = makeCopy({ root: origen, cache });
    assert.ok(!vinoDelMolde(copia), `${que}: no sale del molde`);
    assert.deepStrictEqual(retrato(copia), esperado, `${que}: la copia es la de siempre`);
    assert.deepStrictEqual(moldesEn(cache), [clave], `${que}: el molde se armó de nuevo`);
    const siguiente = makeCopy({ root: origen, cache });
    assert.ok(vinoDelMolde(siguiente), `${que}: la siguiente sale del molde nuevo`);
    assert.deepStrictEqual(retrato(siguiente), esperado, `${que}: y es la misma`);
  }
});

test('dos procesos a la vez con la carpeta de moldes vacía reciben la misma copia', async (t) => {
  const origen = arnesDeJuguete(t);
  const cache = temporal(t, 'hc-moldes-');
  fs.chmodSync(cache, 0o700);
  const esperado = retrato(makeCopy({ root: origen, cache: '0' }));
  // cada hijo deja su copia viva hasta que la prueba le cierra la entrada: al salir, la borra
  const hijo = `const { makeCopy } = require(${JSON.stringify(HC)}); const fs = require('fs');
    const copia = makeCopy({ root: ${JSON.stringify(origen)}, cache: ${JSON.stringify(cache)} });
    fs.writeFileSync(process.argv[1] + '.tmp', copia); fs.renameSync(process.argv[1] + '.tmp', process.argv[1]);
    process.stdin.resume(); process.stdin.on('end', () => process.exit(0));`;
  const salidas = [0, 1].map((i) => path.join(temporal(t, 'hc-hijo-'), 'copia'));
  const hijos = salidas.map((s) => spawn(process.execPath, ['-e', hijo, s], { stdio: ['pipe', 'ignore', 'ignore'] }));
  const fines = hijos.map((h) => new Promise((r) => h.on('exit', r)));
  t.after(async () => { hijos.forEach((h) => h.stdin.end()); await Promise.all(fines); });
  const hasta = Date.now() + 120000;
  while (!salidas.every((s) => fs.existsSync(s)) && Date.now() < hasta) await new Promise((r) => setTimeout(r, 100));
  const copias = salidas.map((s) => fs.readFileSync(s, 'utf8'));
  assert.notStrictEqual(copias[0], copias[1], 'cada proceso tiene su carpeta');
  for (const c of copias) assert.deepStrictEqual(retrato(c), esperado);
  assert.strictEqual(moldesEn(cache).length, 1, 'un solo molde');
});

test('una carpeta de moldes que otros pueden leer no se usa', { skip: process.platform === 'win32' }, (t) => {
  const origen = arnesDeJuguete(t);
  const cache = temporal(t, 'hc-moldes-');
  fs.chmodSync(cache, 0o755);
  const esperado = retrato(makeCopy({ root: origen, cache: '0' }));
  const copia = makeCopy({ root: origen, cache });
  assert.deepStrictEqual(retrato(copia), esperado);
  assert.strictEqual(moldesEn(cache).length, 0, 'no deja molde');
});

test('un candado de un proceso que ya no vive no hace esperar: se toma de nuevo y el molde se arma', (t) => {
  const origen = arnesDeJuguete(t);
  const cache = temporal(t, 'hc-moldes-');
  fs.chmodSync(cache, 0o700);
  const esperado = retrato(makeCopy({ root: origen, cache: '0' }));
  makeCopy({ root: origen, cache });
  const [clave] = moldesEn(cache);
  fs.rmSync(path.join(cache, clave), { recursive: true, force: true });
  // un número de proceso que no existe
  const muerto = deadPid();
  fs.mkdirSync(path.join(cache, `${clave}.candado`));
  fs.writeFileSync(path.join(cache, `${clave}.candado`, 'pid'), String(muerto));
  const desde = Date.now();
  const copia = makeCopy({ root: origen, cache });
  assert.ok(Date.now() - desde < 60000, `no esperó el tope: ${Date.now() - desde} ms`);
  assert.deepStrictEqual(retrato(copia), esperado);
  assert.deepStrictEqual(moldesEn(cache), [clave], 'el molde se armó');
  assert.ok(!fs.existsSync(path.join(cache, `${clave}.candado`)), 'el candado se soltó');
});

test('al armar una copia se borran los moldes viejos y quedan como mucho tres, aunque la copia salga del molde', (t) => {
  const origen = arnesDeJuguete(t);
  const cache = temporal(t, 'hc-moldes-');
  fs.chmodSync(cache, 0o700);
  makeCopy({ root: origen, cache });
  const [clave] = moldesEn(cache);
  // moldes de otros estados del árbol, con su último uso hace tantos minutos
  const otros = { viejo1: 120, viejo2: 180, medio10: 10, medio20: 20, medio30: 30 };
  const nombre = (k) => crypto.createHash('sha256').update(k).digest('hex');
  for (const [k, min] of Object.entries(otros)) {
    const d = path.join(cache, nombre(k));
    fs.mkdirSync(path.join(d, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(d, 'scripts', 'x.js'), 'x\n');
    fs.writeFileSync(`${d}.usado`, '');
    const cuando = new Date(Date.now() - min * 60000);
    for (const p of [path.join(d, 'scripts'), d, `${d}.usado`]) fs.utimesSync(p, cuando, cuando);
  }
  const copia = makeCopy({ root: origen, cache });
  assert.ok(vinoDelMolde(copia), 'la copia sale del molde');
  assert.deepStrictEqual(moldesEn(cache).sort(), [clave, nombre('medio10'), nombre('medio20')].sort());
  assert.ok(!fs.existsSync(path.join(cache, `${nombre('viejo1')}.usado`)), 'el sello del borrado también se va');
});
