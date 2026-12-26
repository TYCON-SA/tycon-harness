'use strict';

/**
 * export.test.js — los lectores que quedan en scripts/publishing/export.js.
 *
 * El exportador ya no clasifica ni arma copias: quedan los lectores que usan la verificación diaria (mirror.js), el
 * pedido de su token (github-app-token.js) y los frenos de nombres. Lo que no se puede perder:
 *   · que el contenido de muchos objetos se lea entero, por tandas, sin dar por leído un objeto que no está;
 *   · que el nombre del repo público y sus excepciones se lean de un solo lugar, y que lo roto tire en vez de seguir;
 *   · que corrido a mano salga 2 sin hacer nada;
 *   · que una máquina con una versión de antes, que lo carga al actualizarse, siga usando su propia clasificación.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const EXPORTAR = path.join(RAIZ, 'scripts', 'publishing', 'export.js');

test('PublicNameExceptions_Reader_EveryEntryWithPathAndWhy_NoDuplicates', () => {
  // las excepciones de la dirección del repo público: cada archivo con su motivo, una sola vez
  const ex = require(EXPORTAR);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'excepciones-nombre-'));
  try {
    const leer = (datos) => { const f = path.join(dir, 'x.json'); fs.writeFileSync(f, typeof datos === 'string' ? datos : JSON.stringify(datos)); return ex.readPublicNameExceptions(f); };
    assert.deepStrictEqual(leer({ files: [{ path: 'a.js', why: ' una etiqueta ' }, { path: 'carpeta/', why: 'datos' }] }), [{ path: 'a.js', why: 'una etiqueta' }, { path: 'carpeta/', why: 'datos' }]);
    for (const [que, datos, re] of [
      ['sin lista', {}, /no traen "files"/],
      ['sin motivo', { files: [{ path: 'a.js', why: '  ' }] }, /a\.js no trae "why"/],
      ['sin ruta', { files: [{ why: 'x' }] }, /no trae "path"/],
      ['repetida', { files: [{ path: 'a.js', why: 'x' }, { path: 'a.js', why: 'y' }] }, /a\.js está dos veces/],
      ['JSON roto', '{ "files": ', /./],
    ]) assert.throws(() => leer(datos), re, que);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('PublicRepo_Reader_BrokenThrows_NamingTheFile', () => {
  // el nombre del repo público: las dos claves, con caracteres de nombre; lo roto tira nombrando el archivo
  const ex = require(EXPORTAR);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nombre-publico-'));
  try {
    const f = path.join(dir, 'public-repos.json');
    const leer = (texto) => { fs.writeFileSync(f, texto); return ex.readPublicRepo(f); };
    assert.deepStrictEqual(leer('{ "org": "example-org", "repo": "example-harness" }\n'), { org: 'example-org', repo: 'example-harness' });
    for (const [que, texto, re] of [
      ['JSON roto', '{ "org": ', /no es JSON válido/],
      ['sin repo', '{ "org": "example-org" }\n', /falta "repo"/],
      ['carácter inválido', '{ "org": "example org", "repo": "x" }\n', /fuera de \[A-Za-z0-9\._-\]/],
      ['una lista', '[]\n', /no es un objeto/],
    ]) assert.throws(() => leer(texto), (e) => e instanceof ex.NoPudo && re.test(e.message) && e.message.includes(f), que);
    assert.throws(() => ex.readPublicRepo(path.join(dir, 'no-esta.json')), (e) => e instanceof ex.NoPudo && /no pude leer/.test(e.message), 'sin el archivo');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Export_ReadObjects_InBatchesUnderTheCap', () => {
  const exp = require(EXPORTAR);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-tandas-'));
  try {
    const g = (...args) => spawnSync('git', ['-C', dir, '-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.com', ...args], { encoding: 'utf8' });
    assert.strictEqual(g('init', '-q').status, 0);
    const files = {
      'vacio.txt': Buffer.alloc(0),
      'corto.txt': Buffer.from('hola\n'),
      'binario.bin': Buffer.from([0, 10, 255, 10, 0]),
      'grande.txt': Buffer.from('x'.repeat(40)),
      'otro.txt': Buffer.from('chau\nchau\n'),
    };
    for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), data);
    assert.strictEqual(g('add', '.').status, 0);
    assert.strictEqual(g('commit', '-q', '-m', 'archivos').status, 0);
    const objs = Object.fromEntries(g('ls-tree', 'HEAD').stdout.trim().split('\n').map((l) => [l.split('\t')[1], l.split(' ')[2].split('\t')[0]]));
    // el árbol del commit, con la forma que esperan quienes lo leen
    const arbol = exp.listarArbol({ dir }, 'HEAD');
    assert.deepStrictEqual(arbol.map((e) => e.ruta).sort(), Object.keys(files).sort());
    for (const e of arbol) assert.deepStrictEqual([e.tipo, e.obj], ['blob', objs[e.ruta]], e.ruta);
    const read = exp.leerObjetos({ dir }, Object.values(objs), { tope: 12 });
    for (const [name, data] of Object.entries(files)) assert.ok(Buffer.from(read.get(objs[name])).equals(data), name);
    assert.throws(() => exp.leerObjetos({ dir }, ['0'.repeat(40)], { tope: 12 }), /no devolvió el objeto/, 'un objeto que no está no se da por leído');
    // lo ya leído no se vuelve a pedir: sin el repo, la segunda lectura sale igual
    fs.rmSync(path.join(dir, '.git'), { recursive: true, force: true });
    const again = exp.leerObjetos({ dir }, Object.values(objs), { tope: 12 });
    for (const [name, data] of Object.entries(files)) assert.ok(Buffer.from(again.get(objs[name])).equals(data), `${name}, de lo ya leído`);
    // las tandas: en orden, ninguna pasa el tope salvo la de un objeto solo, y ninguna vacía
    assert.deepStrictEqual(exp.partirEnTandas(['a', 'b', 'c', 'd', 'e'], [5, 0, 5, 40, 10], 12), [['a', 'b', 'c'], ['d'], ['e']]);
    assert.deepStrictEqual(exp.partirEnTandas(['a', 'b'], [40, 1], 12), [['a'], ['b']], 'el grande primero va solo');
    assert.deepStrictEqual(exp.partirEnTandas(['a', 'b'], [6, 6], 12), [['a', 'b']], 'justo el tope entra');
    assert.deepStrictEqual(exp.partirEnTandas([], [], 12), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 🔴 Falla con: que export.js vuelva a ofrecer `whatShips` y use una función que el programa de antes no trae.
test('Exporter_LoadedByAnOlderInstalledProgram_WithoutSpawnGit_LeavesTheClassifyingToIt', () => {
  // Una máquina con una versión anterior a la 2026.12.23.36 y la capa interna registrada, al actualizarse, carga el
  // export.js de la versión nueva con SU clean-git-env.js, que todavía no trae spawnGit. Si este archivo le ofrece
  // `whatShips`, lo llama y el cambio se corta con «spawnGit is not a function»; si no se lo ofrece, usa el suyo.
  const deHoy = require(path.join(RAIZ, 'scripts', 'lib', 'clean-git-env.js'));
  const deAntes = Object.fromEntries(['sinGitDelPadre', 'DEL_PADRE', 'idiomaFijo', 'IDIOMA_DE_GIT', 'conConfigDeGit', 'gitCoreLast', 'objetosDeVerdad', 'useRealObjects']
    .map((n) => [n, deHoy[n]]));
  const m = new Module(EXPORTAR, module);
  m.filename = EXPORTAR;
  m.paths = Module._nodeModulePaths(path.dirname(EXPORTAR));
  m.require = (id) => (path.posix.basename(id) === 'clean-git-env.js' ? deAntes : Module.prototype.require.call(m, id));
  m._compile(fs.readFileSync(EXPORTAR, 'utf8'), EXPORTAR);
  // el control de la prueba: cargado así, le falta la función, como en la máquina de antes
  assert.throws(() => m.exports.salidaGit(RAIZ, ['version']), /spawnGit is not a function/);
  assert.strictEqual(typeof m.exports.whatShips, 'undefined', 'el programa de antes usaría esta clasificación y la máquina no se actualizaría');
});

test('T36 Exporter_ReadersOnly — corrido a mano sale 2 sin hacer nada; quedan sólo los lectores', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-a-mano-'));
  try {
    for (const args of [[], ['--package', 'core', '--output', path.join(dir, 'copia')], ['--explain', '--json']]) {
      const r = spawnSync(process.execPath, [EXPORTAR, ...args], { cwd: dir, encoding: 'utf8', windowsHide: true });
      assert.strictEqual(r.status, 2, `${args.join(' ') || '(sin opciones)'}: sale 2\n${r.stderr}${r.stdout}`);
      assert.match(r.stderr, /ya no clasifica ni arma copias/, args.join(' '));
    }
    assert.deepStrictEqual(fs.readdirSync(dir), [], 'no escribió nada');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const ex = require(EXPORTAR);
  // lo que usan la verificación diaria, el pedido del token y los frenos de nombres
  for (const f of ['git', 'salidaGit', 'listarArbol', 'leerObjetos', 'partirEnTandas', 'readPublicRepo', 'readPublicNameExceptions']) {
    assert.strictEqual(typeof ex[f], 'function', `el exportador sigue trayendo ${f}`);
  }
  assert.ok(ex.NoPudo.prototype instanceof Error);
  // la clasificación se fue entera: un llamador que la pida se entera al cargar, no con una copia a medias
  for (const f of ['whatShips', 'coincide', 'validarLista', 'primerNivel', 'installPrefixes', 'nombresPegados']) {
    assert.strictEqual(ex[f], undefined, `ya no trae ${f}`);
  }
});
