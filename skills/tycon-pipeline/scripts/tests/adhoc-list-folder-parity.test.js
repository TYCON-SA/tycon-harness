#!/usr/bin/env node
'use strict';
// adhoc-list-folder-parity.test.js — una sola función dice contra qué carpeta se resuelve la lista de un `adhoc set`
// (@story-10.34).
//
// Tres caminos la usan: el cuadro de la firma arma su sello (signature-sources.js `reposDelPedido`, por `delArreglo`),
// el guion abre el carril (marker-adhoc.js, la cuenta de `base`) y el cupo delegado mira la lista (owner-window.js
// `carpetaDelPedido`). Cuando cada uno decidía por su cuenta, el dueño firmaba unos archivos y el guion abría otros
// (T-1426, T-1570, T-1579). Acá se comparan los tres contra `carpetaDeLaLista` en cada forma del pedido, y se cuida que
// nadie vuelva a llamar a la lectura de la transcripción por su cuenta.
//
// Las carpetas de juguete NO son repos: así el guion nombra la carpeta donde resolvió («no caen dentro de ningún repo
// desde <carpeta>») y la huella del cuadro trae las rutas reales, y se puede ver qué carpeta usó cada uno.
//
// Correr: node --test skills/tycon-pipeline/scripts/tests/adhoc-list-folder-parity.test.js < /dev/null

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const MARKER = path.join(SCRIPTS, 'marker.js');
const LISTA = require(path.join(SCRIPTS, 'lib', 'adhoc-list.js'));
const ow = require(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'));
const fuentes = require(path.join(RAIZ, 'scripts', 'lib', 'signature-sources.js'));
const { fakeHomeEnv } = require('./lib/fake-home.js');

const TOPES = { delegado: 3, maximo: 5 };
const PEDIDO = JSON.stringify({ reason: 'arreglo del texto del botón', datos: 'sin-cambio', allowedFiles: ['a/b.js'] });

function entorno() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'adhoc-list-parity-')));
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.symlinkSync(RAIZ, path.join(home, '.claude', 'agent-skills'));
  fs.symlinkSync(RAIZ, path.join(home, '.claude', 'tycon-harness'));
  // cada carpeta tiene su a/b.js: ninguna es un repo
  const carpeta = (nombre) => {
    const d = path.join(base, nombre);
    fs.mkdirSync(path.join(d, 'a'), { recursive: true });
    fs.writeFileSync(path.join(d, 'a', 'b.js'), 'module.exports = 1;\n');
    return d;
  };
  const transcripcion = (sid, cwds, dir = `-dir-${sid}`) => {
    const d = path.join(home, '.claude', 'projects', dir);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, `${sid}.jsonl`), cwds.map((c) => JSON.stringify(c ? { type: 'user', cwd: c } : { type: 'assistant' })).join('\n') + '\n');
  };
  const env = (sid) => {
    const e = { ...process.env };
    for (const k of Object.keys(e)) if (/^TYCON_|^CODEX_SESSION_ID$|^CLAUDE_CODE_SESSION_ID$/.test(k)) delete e[k];
    Object.assign(e, { ...fakeHomeEnv(home), TYCON_LANE_LLM: '0', TYCON_TIME_TRACKING: 'none', TYCON_GUIDES_DIR: RAIZ, TYCON_SIGN_PRECHECK: '1' });
    if (sid) e.CLAUDE_CODE_SESSION_ID = sid;
    return e;
  };
  return { base, home, carpeta, transcripcion, env };
}

/**
 * Lo que decide cada camino para un pedido: `{ funcion, cupo, cuadro, guion }`, cada uno con la carpeta, o `problema`
 * con su texto. La carpeta del cuadro sale de su huella (las rutas reales de la lista); la del guion, del aviso «no caen
 * dentro de ningún repo desde <carpeta>».
 */
function losTres(E, { cwd, sesion, flags }) {
  const palabras = [MARKER, 'adhoc', 'set', PEDIDO, ...flags];
  const f = LISTA.carpetaDeLaLista({ palabras, sesion, cwd, casa: E.home });
  const funcion = f.carpeta ? { carpeta: f.carpeta } : { problema: f.problema };
  const c = ow.carpetaDelPedido({ palabras, cwd, casa: E.home, sesion });
  const cupo = c ? { carpeta: c } : { problema: 'sin carpeta' };
  const p = fuentes.partesDe({ firma: 'adhoc-lane', palabras, cwd, topes: TOPES, casa: E.home, sesion });
  let cuadro;
  if (p && p.error) cuadro = { problema: p.error };
  else {
    const linea = String((p && p.fuente) || '').split('\n').find((l) => /[\\/]a[\\/]b\.js$/.test(l));
    cuadro = linea ? { carpeta: path.dirname(path.dirname(linea)) } : { problema: `sin rutas reales en la huella: ${p && p.fuente}` };
  }
  const r = spawnSync(process.execPath, [MARKER, 'adhoc', 'set', PEDIDO, ...flags], { encoding: 'utf8', env: E.env(sesion), input: '', cwd });
  const m = /no caen dentro de ningún repo desde (.+?): /.exec(r.stderr);
  const guion = r.status === 0 && m ? { carpeta: m[1] } : { problema: `salió ${r.status}: ${r.stderr.trim().split('\n').pop()}`, status: r.status, stderr: r.stderr };
  return { funcion, cupo, cuadro, guion };
}

test('T1 CarpetaDeLaLista_CuadroGuionYCupo_IgualEnCadaCaso @story-10.34 @ac-1', () => {
  const E = entorno();
  const ajena = E.carpeta('coordinadora');
  const destino = E.carpeta('destino');
  const otra = E.carpeta('otra');
  E.transcripcion('ses-d', [ajena, null, destino]);
  const casos = [
    { nombre: '--repo absoluta', cwd: ajena, sesion: 'ses-coord', flags: ['--repo', otra], espera: otra },
    { nombre: '--repo relativa', cwd: ajena, sesion: 'ses-coord', flags: ['--repo', path.join('..', 'otra')], espera: otra },
    { nombre: 'otra sesión ubicada', cwd: ajena, sesion: 'ses-coord', flags: ['--for-session', 'ses-d'], espera: destino },
    { nombre: 'otra sesión sin ubicar', cwd: ajena, sesion: 'ses-coord', flags: ['--for-session', 'ses-nadie'], espera: null },
    { nombre: 'la propia con --for-session', cwd: destino, sesion: 'ses-d', flags: ['--for-session', 'ses-d'], espera: destino },
    { nombre: 'sin bandera', cwd: ajena, sesion: 'ses-coord', flags: [], espera: ajena },
    { nombre: '--repo sin carpeta', cwd: ajena, sesion: 'ses-coord', flags: ['--repo', ''], espera: null },
    // con unidad en Mac o Linux es relativa a la carpeta del pedido, no a la del proceso: no existe ahí
    ...(process.platform === 'win32' ? [] : [{ nombre: '--repo con unidad', cwd: ajena, sesion: 'ses-coord', flags: ['--repo', 'C:/otra'], espera: null }]),
  ];
  for (const k of casos) {
    const r = losTres(E, k);
    for (const camino of ['funcion', 'cupo', 'cuadro', 'guion']) {
      if (k.espera) assert.strictEqual(r[camino].carpeta, k.espera, `${k.nombre} · ${camino}: ${JSON.stringify(r[camino])}`);
      else assert.ok(r[camino].problema, `${k.nombre} · ${camino} no cae a ninguna carpeta: ${JSON.stringify(r[camino])}`);
    }
    if (!k.espera) assert.strictEqual(r.guion.status, 2, `${k.nombre}: el guion sale 2`);
  }
  // sin la carpeta del pedido, una relativa no se resuelve contra la del proceso; la entera sí
  assert.match(String(LISTA.carpetaDeLaLista({ repo: 'otra', casa: E.home }).problema), /es relativa y no sé contra qué carpeta/);
  assert.strictEqual(LISTA.carpetaDeLaLista({ repo: otra, casa: E.home }).carpeta, otra);
  // `~/…` en las palabras va contra la casa, con o sin la carpeta del pedido (la terminal la expande antes del guion)
  const deLaCasa = path.join(E.home, 'copia-de-casa');
  fs.mkdirSync(deLaCasa, { recursive: true });
  for (const c of [ajena, null]) {
    assert.strictEqual(LISTA.carpetaDeLaLista({ repo: '~/copia-de-casa', cwd: c, casa: E.home }).carpeta, deLaCasa, `~/ con cwd ${c}`);
  }
  if (process.platform !== 'win32') {
    const conUnidad = LISTA.carpetaDeLaLista({ repo: 'C:/otra', casa: E.home });
    assert.match(String(conUnidad.problema), /es relativa/, 'con unidad en Mac o Linux no es entera');
  }
  // en Windows, la unidad sin barra depende de la carpeta del proceso en esa unidad: se rechaza con o sin carpeta del pedido
  for (const c of [ajena, null]) {
    const sinBarra = LISTA.carpetaDeLaLista({ repo: 'C:otra', cwd: c, casa: E.home, plataforma: 'win32' });
    assert.match(String(sinBarra.problema), /tiene unidad pero no barra/, JSON.stringify(sinBarra));
  }
});

test('T2 ForSessionPropia_TranscripcionEnOtraCarpeta_SelloIgualAlGuion @story-10.34 @ac-2', () => {
  const E = entorno();
  const a = E.carpeta('a-de-la-transcripcion');
  const b = E.carpeta('b-del-proceso');
  // la última carpeta de la transcripción es A; el proceso corre en B y la sesión se nombra a sí misma
  E.transcripcion('ses-p', [b, a]);
  const r = losTres(E, { cwd: b, sesion: 'ses-p', flags: ['--for-session', 'ses-p'] });
  for (const camino of ['funcion', 'cupo', 'cuadro', 'guion']) assert.strictEqual(r[camino].carpeta, b, `${camino}: ${JSON.stringify(r[camino])}`);
  // los archivos del sello son los que abre el guion: la ruta real de la lista, en B
  const p = fuentes.partesDe({ firma: 'adhoc-lane', palabras: [MARKER, 'adhoc', 'set', PEDIDO, '--for-session', 'ses-p'], cwd: b, topes: TOPES, casa: E.home, sesion: 'ses-p' });
  assert.ok(String(p.fuente).split('\n').includes(path.join(b, 'a', 'b.js')), p.fuente);
  assert.ok(!String(p.fuente).includes(path.join(a, 'a', 'b.js')), 'nada de la carpeta de la transcripción');
});

test('T3 ForSessionAjena_SinCarpeta_NiCuadroNiGuion @story-10.34 @ac-3', () => {
  const E = entorno();
  const ajena = E.carpeta('coordinadora');
  const destino = E.carpeta('destino');
  // dos transcripciones con el mismo id
  E.transcripcion('ses-dos', [destino]);
  E.transcripcion('ses-dos', [destino], '-otra');
  // una cuya carpeta ya no existe
  const borrada = path.join(E.base, 'borrada');
  E.transcripcion('ses-borrada', [borrada]);
  for (const sid of ['ses-nadie', 'ses-dos', 'ses-borrada']) {
    const r = losTres(E, { cwd: ajena, sesion: 'ses-coord', flags: ['--for-session', sid] });
    assert.ok(r.funcion.problema && r.cupo.problema && r.cuadro.problema && r.guion.problema, `${sid}: ${JSON.stringify(r)}`);
    assert.strictEqual(r.guion.status, 2, sid);
    // el mismo motivo en el cuadro y en el guion, con la sesión y (si se sabe) la carpeta nombradas
    const motivo = LISTA.carpetaDeLaLista({ forSession: sid, sesion: 'ses-coord', cwd: ajena, casa: E.home }).problema;
    assert.match(motivo, new RegExp(`no sé la carpeta de la sesión ${sid}`));
    assert.ok(r.cuadro.problema.includes(motivo), `${sid} · cuadro: ${r.cuadro.problema}`);
    assert.ok(r.guion.stderr.includes(motivo), `${sid} · guion: ${r.guion.stderr}`);
    if (sid === 'ses-borrada') {
      assert.ok(motivo.includes(borrada), motivo);
      assert.strictEqual(LISTA.carpetaDeLaLista({ forSession: sid, sesion: 'ses-coord', cwd: ajena, casa: E.home }).carpetaQueNoEs, borrada);
    }
  }
});

/**
 * Los archivos del árbol `raiz` que importan adhoc-list.js y llaman a su `carpetaDeLaSesion` por su cuenta, fuera de
 * `carpetaDeLaLista` (y fuera de las pruebas). Se busca quién importa adhoc-list.js, no el nombre: compare-previous.js
 * tiene otra función homónima que no tiene que ver.
 */
function llamadasDirectas(raiz) {
  const fuera = [];
  const recorrer = (dir) => {
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      if (e.name === 'node_modules' || e.name === 'tests' || e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) recorrer(p);
      else if (e.isFile() && p.endsWith('.js')) {
        const texto = fs.readFileSync(p, 'utf8');
        const esLaLista = path.basename(p) === 'adhoc-list.js';
        if (!esLaLista && !/adhoc-list(?:\.js)?['"]/.test(texto)) continue;
        if (esLaLista) {
          // dentro de adhoc-list.js, sólo desde carpetaDeLaLista
          const ini = texto.indexOf('function carpetaDeLaLista(');
          const fin = ini >= 0 ? texto.indexOf('\n}\n', ini) : -1;
          const re = /carpetaDeLaSesion\(/g;
          let m;
          while ((m = re.exec(texto))) {
            if (texto.slice(Math.max(0, m.index - 9), m.index) === 'function ') continue;
            if (!(ini >= 0 && m.index > ini && m.index < fin)) { fuera.push(path.relative(raiz, p)); break; }
          }
        } else if (/carpetaDeLaSesion\(/.test(texto)) fuera.push(path.relative(raiz, p));
      }
    }
  };
  for (const d of ['scripts', 'skills']) recorrer(path.join(raiz, d));
  return fuera.map((f) => f.split(path.sep).join('/')).sort();
}

test('T4 CarpetaDeLaSesion_SoloDesdeLaFuncion @story-10.34 @ac-4', () => {
  assert.deepStrictEqual(llamadasDirectas(RAIZ), [], 'cada camino resuelve la carpeta con carpetaDeLaLista');
});

test('T5 ResolucionPropiaSembrada_DaRojo @story-10.34 @ac-4', () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'adhoc-list-sembrada-')));
  const lib = path.join(base, 'skills', 'tycon-pipeline', 'scripts', 'lib');
  fs.mkdirSync(lib, { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, 'lib', 'adhoc-list.js'), path.join(lib, 'adhoc-list.js'));
  fs.mkdirSync(path.join(base, 'scripts', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(base, 'scripts', 'lib', 'resuelve-solo.js'),
    "const L = require('../../skills/tycon-pipeline/scripts/lib/adhoc-list.js');\nmodule.exports = (s) => L.carpetaDeLaSesion({ sesion: s });\n");
  // la homónima de otro archivo, sin importar adhoc-list.js, no cuenta
  fs.writeFileSync(path.join(lib, 'homonima.js'), 'const carpetaDeLaSesion = (a, b) => a + b;\nmodule.exports = carpetaDeLaSesion(1, 2);\n');
  assert.deepStrictEqual(llamadasDirectas(base), ['scripts/lib/resuelve-solo.js']);
});

// --- la causa sin la carpeta y `~/…` contra la casa -------------------------------------------------------------------

// 🔴 Falla con: el cupo delegado y el ruteo de la delegación descartan el motivo de `carpetaDeLaLista` y dicen un texto
//    genérico («sin la carpeta del pedido no sé de qué repo es la lista»): no se sabe qué arreglar.
test('T27 CupoDelegado_SinCarpeta_DiceLaCausa @story-10.35 @ac-28', () => {
  const E = entorno();
  const ajena = E.carpeta('coordinadora');
  const casos = [
    { flags: ['--for-session', 'ses-nadie'], destino: 'ses-nadie' },
    { flags: ['--repo', path.join(E.base, 'no-existe')], destino: 'ses-d' },
  ];
  for (const k of casos) {
    const palabras = [MARKER, 'adhoc', 'set', PEDIDO, ...k.flags];
    const causa = LISTA.carpetaDeLaLista({ palabras, sesion: 'ses-coord', cwd: ajena, casa: E.home }).problema;
    assert.ok(causa, `${k.flags.join(' ')}: carpetaDeLaLista no da carpeta`);
    const cupo = ow.adhocDeUnaPersona({ palabras, cwd: ajena, casa: E.home, sesion: 'ses-coord', topes: TOPES, porDelegacion: true });
    // la causa, escrita como va adentro del JSON: una ruta de Windows lleva sus `\` duplicadas
    assert.ok(JSON.stringify(cupo).includes(JSON.stringify(causa).slice(1, -1)), `${k.flags.join(' ')} · cupo: ${JSON.stringify(cupo)}`);
    assert.deepStrictEqual(ow.carpetaYMotivoDelPedido({ palabras, cwd: ajena, casa: E.home, sesion: 'ses-coord' }), { carpeta: null, problema: causa });
  }
  // el ruteo de la delegación mide el comando que correría la coordinadora: la causa de su carpeta, no el texto genérico
  const ruteo = require(path.join(RAIZ, 'scripts', 'lib', 'delegation-routing.js'));
  const r = ruteo.deUnaPersona({ firma: 'adhoc-lane', casa: E.home, destino: 'ses-nadie', palabras: [MARKER, 'adhoc', 'set', PEDIDO], cwd: ajena, soloRiesgoBajo: false });
  assert.match(String(r), /no sé la carpeta de la sesión ses-nadie/, r);
});

// 🔴 Falla con: un cuadro del camino corto que ofrece firmar una lista que el guion no puede resolver.
test('T28 CuadroDelCaminoCorto_ListaMalFormada_ErrorConMotivo @story-10.35 @ac-28', () => {
  const E = entorno();
  const aca = E.carpeta('aca');
  const malas = {
    'una ruta absoluta': [path.join(aca, 'a', 'b.js')],
    'una ruta con ..': ['../afuera.js'],
    'un comodín': ['a/*.js'],
  };
  for (const [que, lista] of Object.entries(malas)) {
    const pedido = JSON.stringify({ reason: 'arreglo del texto del botón', datos: 'sin-cambio', allowedFiles: lista });
    const p = fuentes.partesDe({ firma: 'adhoc-lane', palabras: [MARKER, 'adhoc', 'set', pedido], cwd: aca, topes: TOPES, casa: E.home, sesion: 'ses-p' });
    assert.ok(p && p.error, `${que}: el cuadro no ofrece firmar (${JSON.stringify(p)})`);
    assert.ok(String(p.error).length > 20, `${que}: dice por qué (${p.error})`);
  }
});

// 🔴 Falla con: el cuadro resuelve `--repo ~/copia` contra la carpeta del pedido (`<cwd>/~/copia`) y el comando delegado
//    contra la casa: el dueño firma una carpeta y se abre otra. Y `~usuario` o `~+` caen callados en una carpeta equivocada.
test('T29 FormaCanonica_RepoConTilde_ContraLaCasa @story-10.35 @ac-29', () => {
  const E = entorno();
  const aca = E.carpeta('aca');
  // la casa de la prueba no es la de quien la corre: una expansión contra `HOME` da otra carpeta
  assert.notStrictEqual(E.home, require('os').homedir());
  const copia = path.join(E.home, 'copia');
  fs.mkdirSync(copia, { recursive: true });
  // una carpeta que es un enlace sigue dando su ruta real, como hoy
  const real = E.carpeta('real');
  fs.symlinkSync(real, path.join(E.home, 'enlace'));
  assert.strictEqual(ow.repoDelPedido('~/copia', { cwd: aca, casa: E.home }), copia);
  assert.strictEqual(ow.repoDelPedido('~/enlace', { cwd: aca, casa: E.home }), real);
  assert.strictEqual(ow.repoDelPedido('../real', { cwd: aca, casa: E.home }), real, 'una relativa, como hoy');
  const palabras = (repo) => [MARKER, 'adhoc', 'set', PEDIDO, '--repo', repo];
  // el cuadro y la lista de firmas: `~/copia` es el mismo pedido que la ruta entera
  const cuadro = (repo) => ow.cuadroPara({ firma: 'adhoc-lane', comando: palabras(repo).join(' '), palabras: palabras(repo), destino: 'ses-p', cwd: aca, casa: E.home, sesion: 'ses-p' });
  assert.strictEqual(cuadro('~/copia').texto, cuadro(copia).texto);
  const lista = require(path.join(RAIZ, 'scripts', 'lib', 'signature-list.js'));
  assert.strictEqual(lista.claveDe('adhoc-lane', 'ses-p', palabras('~/copia'), { cwd: aca, casa: E.home }), lista.claveDe('adhoc-lane', 'ses-p', palabras(copia), { cwd: aca, casa: E.home }));
  // las formas de `~` que sólo la terminal sabe expandir no dan una carpeta: sin forma canónica, y el ruteo lo dice
  const ruteo = require(path.join(RAIZ, 'scripts', 'lib', 'delegation-routing.js'));
  for (const raro of ['~otro/copia', '~+/copia']) {
    assert.strictEqual(ow.repoDelPedido(raro, { cwd: aca, casa: E.home }), null, raro);
    assert.strictEqual(ow.formaCanonica(palabras(raro), { repo: (v) => ow.repoDelPedido(v, { cwd: aca, casa: E.home }) }), null, `${raro}: sin forma canónica`);
    const r = ruteo.deUnaPersona({ firma: 'adhoc-lane', casa: E.home, destino: 'ses-d', palabras: palabras(raro), cwd: aca, soloRiesgoBajo: false });
    assert.match(String(r), /pasala entera/, `${raro}: ${r}`);
  }
});

// 🔴 Falla con: un lugar que, sin la casa del pedido, resuelve `~/…` contra la casa del proceso (puede ser otra que la de
//    la cuenta, con la que corre el guion), o que no pasa por la misma función que los demás.
test('T29b RutaDelRepo_SinCasa_LaDeLaCuenta_EnLosTresLugares @story-10.35 @ac-29', (t) => {
  const E = entorno();
  const aca = E.carpeta('aca');
  const copia = path.join(E.home, 'copia');
  fs.mkdirSync(copia, { recursive: true });
  const cuenta = () => E.home;
  const sinCuenta = () => { throw new Error('sin la casa de la cuenta'); };
  // sin la casa del pedido, `~/…` va contra la de la cuenta; si no se puede leer, es un problema, nunca otra carpeta
  assert.deepStrictEqual(ow.rutaDelRepoDeLaCuenta('~/copia', { cwd: aca, cuenta }), { ruta: copia });
  const sinLeer = ow.rutaDelRepoDeLaCuenta('~/copia', { cwd: aca, cuenta: sinCuenta });
  assert.strictEqual(sinLeer.ruta, undefined);
  assert.match(sinLeer.problema, /casa de la cuenta/);
  // una ruta que no empieza con `~` no usa la casa: no cambia aunque no se pueda leer
  assert.deepStrictEqual(ow.rutaDelRepoDeLaCuenta(copia, { cwd: aca, cuenta: sinCuenta }), { ruta: copia });
  // la casa del pedido manda sobre la de la cuenta
  assert.deepStrictEqual(ow.rutaDelRepoDeLaCuenta('~/copia', { cwd: aca, casa: E.home, cuenta: sinCuenta }), { ruta: copia });
  // la lista de firmas y la delegación pasan por esa función (el cuadro, `repoDelPedido`, la usa adentro: T29)
  const llamadas = [];
  const original = ow.rutaDelRepoDeLaCuenta;
  ow.rutaDelRepoDeLaCuenta = (d, o = {}) => { llamadas.push(d); return original(d, { ...o, cuenta }); };
  t.after(() => { ow.rutaDelRepoDeLaCuenta = original; });
  const lista = require(path.join(RAIZ, 'scripts', 'lib', 'signature-list.js'));
  assert.strictEqual(lista.carpetaDelRepo('~/copia', aca), copia, 'la lista de firmas, sin casa');
  const ruteo = require(path.join(RAIZ, 'scripts', 'lib', 'delegation-routing.js'));
  ruteo.deUnaPersona({ firma: 'adhoc-lane', destino: 'ses-d', palabras: [MARKER, 'adhoc', 'set', PEDIDO, '--repo', '~/copia'], cwd: aca, soloRiesgoBajo: false });
  assert.deepStrictEqual(llamadas, ['~/copia', '~/copia']);
  // el sello del cuadro, sin casa, también resuelve `~/…` contra la casa de la cuenta y no contra la del proceso
  const RH = require(path.join(RAIZ, 'scripts', 'lib', 'real-home.js'));
  const casaReal = RH.casaDeLaCuenta;
  const deLaCuenta = E.carpeta('de-la-cuenta');
  const nombre = path.basename(fs.mkdtempSync(path.join(deLaCuenta, 'copia-')));
  fs.mkdirSync(path.join(deLaCuenta, nombre, 'a'), { recursive: true });
  fs.writeFileSync(path.join(deLaCuenta, nombre, 'a', 'b.js'), 'module.exports = 1;\n');
  RH.casaDeLaCuenta = () => deLaCuenta;
  t.after(() => { RH.casaDeLaCuenta = casaReal; });
  const sello = fuentes.partesDe({ firma: 'adhoc-lane', palabras: [MARKER, 'adhoc', 'set', PEDIDO, '--repo', `~/${nombre}`], cwd: aca, topes: TOPES, sesion: 'ses-a' });
  assert.ok(String(sello.fuente).includes(path.join(deLaCuenta, nombre, 'a', 'b.js')), String(sello.fuente).slice(0, 300));
  // sin poder leer la casa de la cuenta, el cuadro no ofrece firmar: no cae a la del proceso
  RH.casaDeLaCuenta = sinCuenta;
  const sinSello = fuentes.partesDe({ firma: 'adhoc-lane', palabras: [MARKER, 'adhoc', 'set', PEDIDO, '--repo', `~/${nombre}`], cwd: aca, topes: TOPES, sesion: 'ses-a' });
  assert.ok(!String(sinSello.fuente).includes(path.join(deLaCuenta, nombre, 'a', 'b.js')), String(sinSello.fuente).slice(0, 300));
});

// 🔴 Falla con: el guion leía la carpeta de la otra sesión al armar la lista y otra vez al abrir; si la sesión se movía
// mientras el dueño miraba el cuadro, abría otros archivos que los firmados (T-1629)
test('T27 ForSessionAjena_CarpetaCambiaEntreFirmaYGuion_NoAbre @story-10.34 @ac-24', () => {
  const E = entorno();
  const ajena = E.carpeta('coordinadora');
  const a = E.carpeta('a-al-firmar');
  const b = E.carpeta('b-al-correr');
  const palabras = [MARKER, 'adhoc', 'set', PEDIDO, '--for-session', 'ses-m'];
  // firmado con la carpeta de la sesión en A; al correr, su transcripción dice B: los sellos no son iguales
  E.transcripcion('ses-m', [a]);
  const alFirmar = fuentes.partesDe({ firma: 'adhoc-lane', palabras, cwd: ajena, topes: TOPES, casa: E.home, sesion: 'ses-coord' });
  E.transcripcion('ses-m', [a, b]);
  const alCorrer = fuentes.partesDe({ firma: 'adhoc-lane', palabras, cwd: ajena, topes: TOPES, casa: E.home, sesion: 'ses-coord' });
  assert.ok(alFirmar.fuente.includes(path.join(a, 'a', 'b.js')) && alCorrer.fuente.includes(path.join(b, 'a', 'b.js')));
  assert.notStrictEqual(alFirmar.fuente, alCorrer.fuente, 'lo mostrado cambió: el click de A no vale para B');
  // la carpeta que cambia entre la resolución de la lista y la firma: el guion no abre, y lo dice
  const cambio = LISTA.carpetaQueSigue({ antes: a, forSession: 'ses-m', sesion: 'ses-coord', cwd: ajena, casa: E.home });
  assert.match(String(cambio.problema), /cambió entre la firma y la corrida/);
  assert.ok(cambio.problema.includes(a) && cambio.problema.includes(b), cambio.problema);
  assert.deepStrictEqual(LISTA.carpetaQueSigue({ antes: b, forSession: 'ses-m', sesion: 'ses-coord', cwd: ajena, casa: E.home }), { ok: true });
  // con --repo, o para la propia sesión, la carpeta no depende de otra sesión
  assert.deepStrictEqual(LISTA.carpetaQueSigue({ antes: a, repo: b, forSession: 'ses-m', sesion: 'ses-coord', cwd: ajena, casa: E.home }), { ok: true });
  assert.deepStrictEqual(LISTA.carpetaQueSigue({ antes: a, forSession: 'ses-m', sesion: 'ses-m', cwd: ajena, casa: E.home }), { ok: true });
  // el guion lo pregunta después de la firma
  const guion = fs.readFileSync(path.join(SCRIPTS, 'lib', 'marker-adhoc.js'), 'utf8');
  assert.ok(guion.indexOf('LISTA.carpetaQueSigue(') > guion.indexOf('r = ow.exigir({ firma: firmaDelPedido'), 'después de la firma');
});
