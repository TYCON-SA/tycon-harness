'use strict';
/**
 * quality-on-touch.test.js — el termómetro de la calidad al tocar (scripts/metrics/quality-on-touch.js).
 *
 * Cada prueba arma su árbol de juguete en una carpeta temporal propia; la del repo real (T4) compara la medida de este
 * repo con su línea de base, que sólo baja. Los repos de juguete con git usan fecha fija y el mantenimiento apagado.
 */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { sinGitDelPadre } = require('../lib/clean-git-env.js');
const { casaDePrueba } = require('../lib/lab-home.js');

const RAIZ = path.resolve(__dirname, '..', '..');
const GUION = path.join(RAIZ, 'scripts', 'metrics', 'quality-on-touch.js');
const q = require(GUION);

const COORD = 'scripts/tools/coordination.js';
const HARNESS = 'scripts/setup/harness.js';
const RUNS = 'scripts/nightly/dashboard/runs.js';
const SEAL = 'scripts/nightly/dashboard/seal.js';
const FINDINGS = 'scripts/site/tabs/findings.js';
const ORG = 'scripts/lib/org-config.js';
const BASE_JUGUETE = 'scripts/metrics/quality-on-touch.json';

const renglones = (n) => Array.from({ length: n }, (_, i) => `// renglón ${i + 1}`).join('\n') + '\n';
// los otros tres de la lista fija de T-1440, sin código de navegador: sin ellos T-1440 sale «no medido» (T3)
const RESTO_DE_LA_LISTA = { [SEAL]: '1;\n', [FINDINGS]: '1;\n', [ORG]: '1;\n' };

/** Un árbol con los archivos dados (`ruta → texto`), en una carpeta temporal que se borra al terminar. */
function arbol(t, archivos) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'quality-on-touch-'));
  t.after(() => fs.rmSync(r, { recursive: true, force: true }));
  for (const [rel, texto] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(r, rel)), { recursive: true });
    fs.writeFileSync(path.join(r, rel), texto);
  }
  return r;
}

// git con fecha fija y sin el mantenimiento automático: el commit de una prueba no depende de la hora ni lanza un gc
const FECHA = '2026-12-19T10:00:00Z';
const git = (r, ...args) => execFileSync('git', ['-C', r, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0',
  '-c', 'user.name=prueba', '-c', 'user.email=prueba@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: sinGitDelPadre({ GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA }),
});
/** Un repo de juguete con un primer commit de los archivos dados; devuelve la ruta y el sha de ese commit. */
function repo(t, archivos) {
  const r = arbol(t, archivos);
  git(r, 'init', '-q', '-b', 'main');
  git(r, 'add', '-A');
  git(r, 'commit', '-q', '-m', 'base');
  return { r, base: git(r, 'rev-parse', 'HEAD').trim() };
}
/** Cambia los archivos dados y commitea con el mensaje dado. */
function commitear(r, archivos, mensaje) {
  for (const [rel, texto] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(r, rel)), { recursive: true });
    fs.writeFileSync(path.join(r, rel), texto);
  }
  git(r, 'add', '-A');
  git(r, 'commit', '-q', '-m', mensaje);
}
const correr = (r, ...args) => spawnSync(process.execPath, [GUION, ...args, '--root', r], {
  encoding: 'utf8', env: sinGitDelPadre(), windowsHide: true,
});
const avisos = (salida) => salida.split('\n').filter((l) => l.startsWith('⚠️ quality-notice: '));

// una línea de base de juguete: metas chicas para que los árboles de juguete puedan estar arriba o en la meta
const baseJuguete = (medidas) => JSON.stringify({ fecha: '2026-12-19', medidas }, null, 2);

test('T1 QualityOnTouch_Medir_CuatroNumeros @story-10.36 @ac-1', (t) => {
  const r = arbol(t, {
    ...RESTO_DE_LA_LISTA,
    [COORD]: renglones(10),
    [HARNESS]: renglones(5),
    [RUNS]: 'const pagina = `<html><script>uno()</script><p>x</p><script type="module">dos()</script></html>`;\n',
    'scripts/site/views.js': "const v = '<script>tres()</script>';\n",
    'scripts/tools/otro.js': [
      'const a = process.env.TYCON_A;',
      'const a2 = process.env.TYCON_A;',
      "const b = process.env['TYCON_B'];",
      'const { TYCON_C, TYCON_D: d } = process.env;',
      'const nombre = "TYCON_X"; const x = process.env[nombre];',
      '',
    ].join('\n'),
  });
  const m = q.medir(r);
  assert.strictEqual(m['T-1438'].valor, 10, 'renglones de coordination.js');
  assert.strictEqual(m['T-1439'].valor, 5, 'renglones de harness.js');
  assert.strictEqual(m['T-1440'].valor, 2, 'los dos guiones de código de runs.js, de la lista fija');
  assert.deepStrictEqual(m['T-1440'].porArchivo, { [RUNS]: 2 }, 'con su archivo');
  assert.strictEqual(m.total.valor, 3, 'el total de todos, aparte: suma el de views.js');
  assert.strictEqual(m['T-1441'].valor, 4, 'TYCON_A (repetido), TYCON_B, TYCON_C y TYCON_D desestructurados; el armado al correr no entra');
  for (const f of ['T-1438', 'T-1439', 'T-1440', 'T-1441']) assert.strictEqual(m[f].ficha, f, `cada número con su ficha (${f})`);
});

test('T2 QualityOnTouch_GuionesEnCadenas_SoloLosDeVerdad @story-10.36 @ac-1', (t) => {
  const r = arbol(t, {
    ...RESTO_DE_LA_LISTA,
    [COORD]: renglones(1),
    [HARNESS]: renglones(1),
    [RUNS]: [
      'const conSrc = `<script src="/a.js"></script>`;',
      '// <script>enUnComentario()</script>',
      'const re = /<script>enUnaExpresion<\\/script>/;',
      "const datos = '<script type=\"application/json\">{}</script>';",
      "const texto = '<script type=\"text/plain\">hola</script>';",
      'const X = `(function () { document.title = "x"; })()`;',
      'const pagina = `<html><script>${X}</script></html>`;',
      'const anidada = `<p>${ `document.body.append(1)` }</p>`;',
      'const enLaExpresion = `<b>${document.title}</b>`;',
      '',
    ].join('\n'),
    'scripts/tests/fixture.js': "const p = '<script>enPruebas()</script>';\n",
    'scripts/tools/vendor/lib.min.js': "var a='<script>deTerceros()</script>';\n",
  });
  const m = q.medir(r);
  assert.deepStrictEqual(m['T-1440'].porArchivo, { [RUNS]: 2 },
    'sólo cuentan la plantilla X (usa el navegador, sin <script>) y la anidada; src, comentario, expresión, datos, envoltorio y la expresión ${…} no');
  assert.strictEqual(m.total.valor, 2, 'tests/ y vendor/ no se miden');
});

test('T3 QualityOnTouch_ArchivoQueFalta_NoMedido @story-10.36 @ac-2', (t) => {
  const r = arbol(t, { [COORD]: renglones(3), [RUNS]: 'const a = 1;\n', 'scripts/tools/x.js': 'process.env.TYCON_Z;\n' });
  const m = q.medir(r);
  assert.ok(m['T-1439'].noMedido, 'sin harness.js: no medido');
  assert.strictEqual(m['T-1439'].valor, undefined, 'nunca 0');
  assert.match(m['T-1439'].noMedido, /scripts\/setup\/harness\.js/, 'con el motivo, que nombra el archivo');
  assert.strictEqual(m['T-1438'].valor, 3, 'las demás se miden igual');
  assert.ok(m['T-1440'].noMedido, 'los de la lista fija que faltan tampoco son 0');
  assert.strictEqual(m['T-1441'].valor, 1);
  const salida = correr(r, 'measure');
  assert.strictEqual(salida.status, 0, `measure sale 0 aunque algo no se mida: ${salida.stderr}`);
  assert.match(salida.stdout, /T-1439: no medido/);

  // un .js que está y no se deja leer: T-1441 y el total no se cuentan de menos, salen «no medido» con el motivo
  const original = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (p, ...resto) => {
    if (String(p).endsWith(path.join('scripts', 'tools', 'x.js'))) throw Object.assign(new Error('permiso'), { code: 'EACCES' });
    return original.call(fs, p, ...resto);
  });
  const ilegible = q.medir(r);
  t.mock.restoreAll();
  assert.strictEqual(ilegible['T-1441'].valor, undefined, 'nunca un número de menos');
  assert.match(ilegible['T-1441'].noMedido, /scripts\/tools\/x\.js \(EACCES\)/);
  assert.match(ilegible.total.noMedido, /scripts\/tools\/x\.js/);
  assert.strictEqual(ilegible['T-1438'].valor, 3, 'las de un archivo propio se miden igual');
});

test('T4 QualityOnTouch_LineaDeBase_SoloBaja @story-10.36 @ac-3', (t) => {
  // el repo real contra su línea de base: ningún número con meta por encima (bajar o subir uno sin meta sólo avisa)
  const medida = q.medir(RAIZ);
  const base = q.leerBase(RAIZ);
  const filas = q.comparar(medida, base);
  const malas = filas.filter(q.frena);
  assert.deepStrictEqual(malas.map(q.mensajeDe), [], 'ningún número del repo con meta está por encima de scripts/metrics/quality-on-touch.json');
  if (medida.armado) assert.strictEqual(filas.find((f) => f.ficha === 'T-1441').estado, 'noComparado', 'en el árbol armado, T-1441 no se compara');

  // medidas armadas a partir de la base: un renglón más, un guion menos y una sin meta
  const de = (cambios) => {
    const m = {};
    for (const [f, b] of Object.entries(base.medidas)) m[f] = { ficha: f, valor: b.base + (cambios[f] || 0) };
    return m;
  };
  const sube = q.comparar(de({ 'T-1438': 1 }), base).find((f) => f.ficha === 'T-1438');
  assert.strictEqual(sube.estado, 'subio');
  assert.strictEqual(q.frena(sube), true, 'un número con meta que sube da rojo');
  assert.match(q.mensajeDe(sube), new RegExp(`${base.medidas['T-1438'].base + 1}.*${base.medidas['T-1438'].base}.*\\+1`), 'con la medida, la base y la diferencia');
  const baja = q.comparar(de({ 'T-1440': -1 }), base).find((f) => f.ficha === 'T-1440');
  assert.strictEqual(baja.estado, 'bajo');
  assert.strictEqual(q.frena(baja), false, 'uno que baja no da rojo: un pedido ajeno que achica el archivo no se cae');
  assert.match(q.mensajeDe(baja), new RegExp(`"base": ${base.medidas['T-1440'].base - 1}`), 'dice el número nuevo de la base');
  const sinMeta = q.comparar(de({ 'T-1441': 1 }), base).find((f) => f.ficha === 'T-1441');
  assert.strictEqual(base.medidas['T-1441'].meta, null, 'T-1441 sin meta hasta que el dueño la fije');
  for (const f of ['T-1438', 'T-1439', 'T-1440']) {
    assert.strictEqual(typeof base.medidas[f].meta, 'number', `${f} tiene meta: sacársela la haría «sin meta» y su subida dejaría de dar rojo`);
  }
  assert.strictEqual(sinMeta.sinMeta, true);
  assert.strictEqual(sinMeta.estado, 'subio');
  assert.strictEqual(q.frena(sinMeta), false, 'uno sin meta que sube no da rojo: una variable de entorno nueva sólo avisa');
  assert.match(q.mensajeDe(sinMeta), /sin meta/);
  assert.strictEqual(q.frena({ ficha: 'T-1439', estado: 'noMedido', motivo: 'x' }), true, 'lo que no se pudo medir en el repo sigue en rojo');

  // el aviso del pedido dice lo que no frena: el que bajó con el número a escribir y el sin meta que subió
  const medidasJuguete = { 'T-1438': { base: 5, meta: 3 }, 'T-1439': { base: 2, meta: 3 }, 'T-1440': { base: 0, meta: 0 }, 'T-1441': { base: 0, meta: null } };
  const { r, base: sha } = repo(t, { ...RESTO_DE_LA_LISTA, [RUNS]: '1;\n', [COORD]: renglones(5), [HARNESS]: renglones(2), [BASE_JUGUETE]: baseJuguete(medidasJuguete) });
  commitear(r, { [COORD]: renglones(4), 'scripts/x.js': 'process.env.TYCON_Q;\n' }, 'achico coordination.js (T-1438) y sumo una variable');
  const s = correr(r, 'notice', '--range', `${sha}...HEAD`);
  assert.strictEqual(s.status, 0, 'el aviso sale 0 siempre');
  const a = avisos(s.stdout);
  assert.strictEqual(a.length, 2, `el que bajó y el sin meta que subió: ${s.stdout}`);
  assert.match(a.find((l) => l.includes('T-1438')) || '', /bajó: mide 4 y la base es 5.*"base": 4/, 'con el número que hay que escribir');
  assert.match(a.find((l) => l.includes('T-1441')) || '', /subió.*sin meta.*No frena/);
});

test('T6 QualityOnTouch_Aviso_TocaSinNombrarLaFicha @story-10.36 @ac-5', (t) => {
  const { r, base } = repo(t, { [COORD]: renglones(2), [HARNESS]: renglones(2), [BASE_JUGUETE]: baseJuguete({}) });
  commitear(r, { [HARNESS]: renglones(3) }, 'cambio el instalador');
  const sin = correr(r, 'notice', '--range', `${base}...HEAD`);
  assert.strictEqual(sin.status, 0);
  const a = avisos(sin.stdout);
  assert.strictEqual(a.length, 1, `un aviso: ${sin.stdout}`);
  assert.match(a[0], /scripts\/setup\/harness\.js/);
  assert.match(a[0], /T-1439/);
  assert.match(a[0], /sacá primero a una función o archivo con nombre el bloque que tocás/);

  commitear(r, { [HARNESS]: renglones(4) }, 'saco la parte de volver atrás (T-1439)');
  const con = correr(r, 'notice', '--range', `${base}...HEAD`);
  assert.deepStrictEqual(avisos(con.stdout), [], 'un commit del rango nombra la ficha: no avisa');
});

test('T7 QualityOnTouch_Aviso_CierraAntesDeLaMeta @story-10.36 @ac-6', (t) => {
  const medidas = { 'T-1438': { base: 10, meta: 3 }, 'T-1439': { base: 2, meta: 3 }, 'T-1440': { base: 0, meta: 0 }, 'T-1441': { base: 1, meta: null } };
  const { r, base } = repo(t, { [COORD]: renglones(10), [HARNESS]: renglones(2), [BASE_JUGUETE]: baseJuguete(medidas), 'scripts/x.js': 'process.env.TYCON_Q;\n' });
  commitear(r, { 'scripts/y.js': '1;\n' }, 'algo\n\nCierra: T-1438');
  const arriba = avisos(correr(r, 'notice', '--range', `${base}...HEAD`).stdout);
  assert.strictEqual(arriba.length, 1, `avisa: ${arriba}`);
  assert.match(arriba[0], /T-1438/);
  assert.match(arriba[0], /se cierra cuando su número llega a la meta/);

  // los árboles de juguete miden igual que su base, para que el aviso de la base (T4) no se mezcle con el del cierre
  const { r: r2, base: b2 } = repo(t, { [COORD]: renglones(10), [HARNESS]: renglones(2), [BASE_JUGUETE]: baseJuguete(medidas), 'scripts/x.js': 'process.env.TYCON_Q;\n' });
  commitear(r2, { 'scripts/y.js': '1;\n' }, 'algo\n\nCierra: T-1439');
  assert.deepStrictEqual(avisos(correr(r2, 'notice', '--range', `${b2}...HEAD`).stdout), [], 'en la meta: no avisa');

  const medidas3 = { ...medidas, 'T-1438': { base: 1, meta: 3 }, 'T-1439': { base: 1, meta: 3 } };
  const { r: r3, base: b3 } = repo(t, { [COORD]: renglones(1), [HARNESS]: renglones(1), [BASE_JUGUETE]: baseJuguete(medidas3), 'scripts/x.js': 'process.env.TYCON_Q;\n' });
  commitear(r3, { 'scripts/y.js': '1;\n' }, 'algo\n\nCierra: T-1441');
  const sinMeta = avisos(correr(r3, 'notice', '--range', `${b3}...HEAD`).stdout);
  assert.strictEqual(sinMeta.length, 1, 'T-1441 no tiene meta: avisa igual');
  assert.match(sinMeta[0], /T-1441/);
});

test('T8 QualityOnTouch_Aviso_NuncaFrena_NoMedido @story-10.36 @ac-7', (t) => {
  const { r } = repo(t, { [COORD]: renglones(1) });
  const s = correr(r, 'notice', '--range', 'no-existe...tampoco');
  assert.strictEqual(s.status, 0, 'sale 0 siempre');
  const a = avisos(s.stdout);
  assert.strictEqual(a.length, 1, s.stdout);
  assert.match(a[0], /^⚠️ quality-notice: no medido: .+/, 'dice «no medido» con el motivo');
  assert.ok(!s.stdout.includes('::'), 'el aviso no escribe «::»: el prefijo lo pone public-ci.sh');
});

test('T10 Tanda_A_NoTocaLoQueMide @story-10.36 @ac-8', (t) => {
  const medidos = { [COORD]: renglones(4), [HARNESS]: renglones(4), [RUNS]: 'const a = `<script>x()</script>`;\n', [SEAL]: '1;\n', [FINDINGS]: '1;\n', [ORG]: '1;\n', '.github/workflows/ci.yml': 'on: push\n' };
  const { r, base } = repo(t, { ...medidos, [BASE_JUGUETE]: baseJuguete({}) });
  commitear(r, { [COORD]: renglones(5) }, 'toca coordination.js\n\nCierra: T-1438');
  const huellas = () => {
    const out = {};
    const recorrer = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.name === '.git') continue;
        if (e.isDirectory()) recorrer(p);
        else out[path.relative(r, p)] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
      }
    };
    recorrer(r);
    return out;
  };
  const antes = huellas();
  const casa = casaDePrueba('quality-on-touch');
  t.after(casa.limpiar);
  for (const args of [['measure', '--json'], ['notice', '--range', `${base}...HEAD`]]) {
    const s = spawnSync(process.execPath, [GUION, ...args, '--root', r], { encoding: 'utf8', env: casa.env, windowsHide: true });
    assert.strictEqual(s.status, 0, `${args[0]}: ${s.stderr}`);
  }
  assert.deepStrictEqual(huellas(), antes, 'measure y notice no cambian ningún archivo');
  assert.deepStrictEqual(fs.readdirSync(casa.home), [], 'ni escriben en la casa (el tablero y la carpeta del estado)');
});
