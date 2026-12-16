#!/usr/bin/env node
'use strict';
/**
 * adhoc-harness-tests-ci.test.js — en el repo del arnés, el camino corto guarda sin la corrida local de pruebas: las
 * corre la CI del pedido, que no deja entrar nada a main sin su verde. Un repo de producto sigue pidiendo su corrida.
 * La opción es del perfil del equipo, `short_path.harness_tests`: `ci` (o sin valor) o `local`, que vuelve a pedir la
 * corrida en el arnés sin tocar código. El arnés se reconoce por la identidad del árbol del perfil (su `origin`).
 *
 *   T1 en el arnés, sin corrida local, el commit y el empuje de la rama de trabajo no frenan por las pruebas
 *   T2 en un repo de producto, sin corrida, sigue frenando con «faltan las pruebas»
 *   T3 con `short_path.harness_tests: local` en el perfil, el arnés vuelve a pedir las pruebas de lo tocado; la clave
 *      vale sólo desde el perfil
 *   T4 un perfil que no se lee, o un valor que no se entiende: el arnés pide la corrida, como antes
 *   T5 un carril con el arnés y un producto pide la corrida sólo del producto
 *   T6 un producto que la variable de identidades declara como arnés, o que vive en una carpeta con nombre del arnés,
 *      sigue pidiendo su corrida
 *
 * stable-data: crea repos de git y una casa en carpetas temporales; nunca toca el repo real ni la casa real.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/adhoc-harness-tests-ci.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
// como en adhoc-tests-and-branch.test.js: el valor del perfil del equipo para los paquetes, y el paquete que cubre el
// código de juguete, para que los otros frenos del carril no lo den por «no medido»
process.env.TYCON_PACKS_DEFAULT = 'all';
require('./lib/core-signals-pack.js').instalar();
const saveBrake = require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
const PROFILE_ONLY = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'profile-only.js'));

const URL_ARNES = 'https://dev.azure.com/org-de-prueba/arnes/_git/arnes-de-prueba';
const URL_PRODUCTO = 'https://dev.azure.com/org-de-prueba/producto/_git/producto-de-prueba';
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tmp = (t, p) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
  t.after(() => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* es temporal */ } });
  return d;
};

/** Un repo con su origen local y `main` empujada; el origen apunta a `remoto` (el del arnés o el de un producto). */
function repo(raiz, nombre, { remoto = URL_PRODUCTO } = {}) {
  const origen = path.join(raiz, `${nombre}-origen.git`);
  const dir = path.join(raiz, nombre);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen]);
  git(origen, 'remote', 'add', 'origin', remoto);
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  git(dir, 'remote', 'add', 'origin', origen);
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  git(dir, 'add', '.');
  git(dir, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'base');
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'remote', 'set-head', 'origin', 'main');
  // el arnés tiene su dirección en `origin`, como un clon de verdad (el carril sólo exime un origen anotado que es una
  // dirección); el producto queda con su origen local
  if (remoto === URL_ARNES) git(dir, 'remote', 'set-url', 'origin', URL_ARNES);
  return dir;
}
/** Un archivo de código preparado para el commit, en una rama de trabajo. */
function conCodigo(dir) {
  git(dir, 'switch', '-q', '-c', 'arreglo');
  const a = path.join(dir, 'src', 'a.js');
  fs.mkdirSync(path.dirname(a), { recursive: true });
  fs.writeFileSync(a, 'module.exports = 1;\n');
  git(dir, 'add', '.');
  return a;
}
/** El carril firmado de la sesión, con su lista y la base de cada repo. */
function conCarril(home, sid, dirs, archivos) {
  const state = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const ts = new Date().toISOString();
  const origenDe = (d) => { try { return git(d, 'remote', 'get-url', 'origin'); } catch (_) { return undefined; } };
  const bases = Object.fromEntries(dirs.map((d) => [d, { sha: git(d, 'rev-parse', 'main'), traida: true, origen: origenDe(d) }]));
  const a = { reason: 'arreglo chico', maxFiles: 5, files: archivos, allowedFiles: archivos, bases, declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio' };
  fs.writeFileSync(path.join(state, 'adhoc', `${sid}.json`), JSON.stringify(a));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid })}\n`);
}
/** El árbol del arnés: un clon con el remoto del arnés y su perfil del equipo (un objeto, un texto tal cual, o sin él). */
function arbolCon(t, perfil) {
  const d = tmp(t, 'arbol-');
  execFileSync('git', ['init', '-q', '-b', 'main', d]);
  git(d, 'remote', 'add', 'origin', URL_ARNES);
  if (perfil !== undefined) fs.writeFileSync(path.join(d, 'team-profile.json'), typeof perfil === 'string' ? perfil : JSON.stringify(perfil));
  return d;
}
/** La variable de identidades del arnés con `url`, sólo durante el caso. */
function conVariable(t, url) {
  const antes = process.env.TYCON_HARNESS_IDENTITIES;
  process.env.TYCON_HARNESS_IDENTITIES = url;
  t.after(() => { if (antes === undefined) delete process.env.TYCON_HARNESS_IDENTITIES; else process.env.TYCON_HARNESS_IDENTITIES = antes; });
}
const guardar = (dir, sid, home, arnes, command = 'git commit -m x') => saveBrake.decidir({ command, cwd: dir, sid, home, arnes });
const FALTAN = /faltan las pruebas/;
const textoDe = (g) => (g && g.texto) || '';

// 🔴 Falla con: el arnés que sigue pidiendo `adhoc test -- test-changed.js --lane` antes del commit o del empuje de la
// rama de trabajo, aunque la CI del pedido corre todas las pruebas.
test('T1 Arnes_SinCorridaLocal_GuardaYEmpuja @T-1239', (t) => {
  const raiz = tmp(t, 't1-');
  const h = tmp(t, 'casa-');
  const dir = repo(raiz, 'arnes', { remoto: URL_ARNES });
  const a = conCodigo(dir);
  conCarril(h, 's1', [dir], [a]);
  for (const arnes of [arbolCon(t), arbolCon(t, { short_path: { harness_tests: 'ci' } })]) {
    const g = guardar(dir, 's1', h, arnes);
    assert.doesNotMatch(textoDe(g), FALTAN, JSON.stringify(g));
    const p = guardar(dir, 's1', h, arnes, 'git push -u origin arreglo');
    assert.doesNotMatch(textoDe(p), FALTAN, JSON.stringify(p));
  }
  // queda anotado que esta regla no pidió la corrida, con su nombre propio y no como el veredicto del guardado
  const log = fs.readFileSync(path.join(h, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8');
  assert.match(log, /"name":"pruebas-del-arnes-en-la-ci"/);
});

// 🔴 Falla con: un producto que guarda sin su corrida de pruebas porque el arnés ya no la pide.
test('T2 Producto_SinCorrida_SigueFrenando @T-1239', (t) => {
  const raiz = tmp(t, 't2-');
  const h = tmp(t, 'casa-');
  const dir = repo(raiz, 'producto');
  const a = conCodigo(dir);
  conCarril(h, 's2', [dir], [a]);
  for (const arnes of [arbolCon(t), arbolCon(t, { short_path: { harness_tests: 'ci' } })]) {
    const g = guardar(dir, 's2', h, arnes);
    assert.match(textoDe(g), FALTAN, JSON.stringify(g));
    assert.doesNotMatch(textoDe(g), /test-changed/, 'a un producto no le nombra las pruebas del arnés');
  }
});

// 🔴 Falla con: un perfil que dice `local` y el arnés que igual guarda sin la corrida (no se puede volver atrás sin
// tocar código), o una máquina que podría decir la clave por su cuenta.
test('T3 PerfilLocal_ElArnesVuelveAPedirLaCorrida @T-1239', (t) => {
  const raiz = tmp(t, 't3-');
  const h = tmp(t, 'casa-');
  const dir = repo(raiz, 'arnes', { remoto: URL_ARNES });
  const a = conCodigo(dir);
  conCarril(h, 's3', [dir], [a]);
  // el archivo de la máquina dice `ci`: no le gana al perfil, que dice `local`
  const maquina = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'setup', 'harness', 'tycon-home.js')).configFile(h);
  fs.mkdirSync(path.dirname(maquina), { recursive: true });
  fs.writeFileSync(maquina, JSON.stringify({ short_path: { harness_tests: 'ci' } }));
  const g = guardar(dir, 's3', h, arbolCon(t, { short_path: { harness_tests: 'local' } }));
  assert.match(textoDe(g), FALTAN, JSON.stringify(g));
  assert.ok(PROFILE_ONLY.includes('short_path.harness_tests'), 'la clave vale sólo desde el perfil del equipo');
});

// 🔴 Falla con: un perfil roto o un valor mal escrito que se toma como «ci» y deja guardar sin pruebas.
test('T4 PerfilQueNoSeLee_PideLaCorrida @T-1239', (t) => {
  const raiz = tmp(t, 't4-');
  const h = tmp(t, 'casa-');
  const dir = repo(raiz, 'arnes', { remoto: URL_ARNES });
  const a = conCodigo(dir);
  conCarril(h, 's4', [dir], [a]);
  for (const perfil of ['{ no es json', { short_path: { harness_tests: 'nunca' } }, { short_path: 'ci' }]) {
    const g = guardar(dir, 's4', h, arbolCon(t, perfil));
    assert.match(textoDe(g), FALTAN, `${JSON.stringify(perfil)}: ${JSON.stringify(g)}`);
  }
  // el perfil como enlace a un archivo roto: la ruta se compara resuelta y sigue pidiendo la corrida
  const roto = path.join(tmp(t, 't4-roto-'), 'perfil.json');
  fs.writeFileSync(roto, '{ no es json');
  const enlazado = arbolCon(t);
  fs.symlinkSync(roto, path.join(enlazado, 'team-profile.json'));
  const g = guardar(dir, 's4', h, enlazado);
  assert.match(textoDe(g), FALTAN, JSON.stringify(g));
});

// 🔴 Falla con: un carril que mezcla el arnés y un producto y deja guardar el producto sin su corrida.
test('T5 CarrilMixto_PideSoloLaDelProducto @T-1239', (t) => {
  const raiz = tmp(t, 't5-');
  const h = tmp(t, 'casa-');
  const arnesDir = repo(raiz, 'arnes', { remoto: URL_ARNES });
  const producto = repo(raiz, 'producto');
  const a = conCodigo(arnesDir);
  const b = conCodigo(producto);
  conCarril(h, 's5', [arnesDir, producto], [a, b]);
  const g = guardar(producto, 's5', h, arbolCon(t));
  assert.match(textoDe(g), FALTAN, JSON.stringify(g));
  assert.match(textoDe(g), /de producto/, 'nombra el producto');
  assert.doesNotMatch(textoDe(g), /de arnes\b/, 'no le pide la corrida al arnés');
});

// 🔴 Falla con: un producto que guarda sin pruebas porque la variable de identidades (o la máquina) lo declara del
// arnés, o porque su carpeta se llama como el arnés y no tiene remoto: el agente puede poner cualquiera de las dos.
test('T6 ProductoDeclaradoPorLaMaquina_SigueFrenando @T-1239', (t) => {
  conVariable(t, URL_PRODUCTO);
  const raiz = tmp(t, 't6-');
  const h = tmp(t, 'casa-');
  const dir = repo(raiz, 'producto');
  const a = conCodigo(dir);
  conCarril(h, 's6', [dir], [a]);
  const g = guardar(dir, 's6', h, arbolCon(t));
  assert.match(textoDe(g), FALTAN, JSON.stringify(g));
  // sin remoto, en una carpeta con el nombre del arnés: decide la identidad, no el nombre
  const suelto = path.join(tmp(t, 't6b-'), 'agent-skills');
  execFileSync('git', ['init', '-q', '-b', 'main', suelto]);
  fs.writeFileSync(path.join(suelto, 'README.md'), 'x\n');
  git(suelto, 'add', '.');
  git(suelto, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'base');
  const b = conCodigo(suelto);
  const h2 = tmp(t, 'casa-');
  conCarril(h2, 's6b', [suelto], [b]);
  const g2 = guardar(suelto, 's6b', h2, arbolCon(t));
  assert.match(textoDe(g2), FALTAN, JSON.stringify(g2));
  // un producto cuyo `origin` se apunta al arnés después de firmar el carril: vale el origen anotado al firmar
  const otro = repo(tmp(t, 't6c-'), 'producto');
  const c = conCodigo(otro);
  const h3 = tmp(t, 'casa-');
  conCarril(h3, 's6c', [otro], [c]);
  git(otro, 'remote', 'set-url', 'origin', URL_ARNES);
  const g3 = guardar(otro, 's6c', h3, arbolCon(t));
  assert.match(textoDe(g3), FALTAN, JSON.stringify(g3));
  // un producto firmado con un origen local que después se reapunta al arnés: un origen anotado que es una carpeta no
  // exime, aunque esa carpeta diga ahora la dirección del arnés
  const local = repo(tmp(t, 't6e-'), 'producto');
  const e = conCodigo(local);
  const h4 = tmp(t, 'casa-');
  conCarril(h4, 's6e', [local], [e]);
  git(git(local, 'remote', 'get-url', 'origin'), 'remote', 'set-url', 'origin', URL_ARNES);
  const g4 = guardar(local, 's6e', h4, arbolCon(t));
  assert.match(textoDe(g4), FALTAN, JSON.stringify(g4));
  // un producto con `origin` del arnés pero que empuja a otro lado (`pushurl`): no exime
  const empuja = repo(tmp(t, 't6g-'), 'arnes', { remoto: URL_ARNES });
  const p = conCodigo(empuja);
  git(empuja, 'config', 'remote.origin.pushurl', URL_PRODUCTO);
  const h6 = tmp(t, 'casa-');
  conCarril(h6, 's6g', [empuja], [p]);
  const g6 = guardar(empuja, 's6g', h6, arbolCon(t));
  assert.match(textoDe(g6), FALTAN, JSON.stringify(g6));
  // el arnés con un carril que no anotó su origen al firmar (uno de antes): sin el origen anotado, pide la corrida
  const viejo = repo(tmp(t, 't6f-'), 'arnes', { remoto: URL_ARNES });
  const v = conCodigo(viejo);
  const h5 = tmp(t, 'casa-');
  conCarril(h5, 's6f', [viejo], [v]);
  const reg = path.join(h5, '.claude', '.tycon-pipeline', 'adhoc', 's6f.json');
  const sinOrigen = JSON.parse(fs.readFileSync(reg, 'utf8'));
  for (const b of Object.values(sinOrigen.bases)) delete b.origen;
  fs.writeFileSync(reg, JSON.stringify(sinOrigen));
  const g5 = guardar(viejo, 's6f', h5, arbolCon(t));
  assert.match(textoDe(g5), FALTAN, JSON.stringify(g5));
});

// 🔴 Falla con: el commit de una mezcla con main en el arnés que pide la corrida en verde, que sin ese commit no da verde
// (T-1246, el círculo de Tarantini-8), o que pide repetir la corrida entera porque la anotada salió roja por suites
// ajenas (T-1236). Un producto, con la misma mezcla, sigue pidiendo su corrida.
test('T7 MezclaConMain_ElArnesGuardaSinCorrida_ElProductoNo @T-1246 @T-1236', (t) => {
  const raiz = tmp(t, 't7-');
  const h = tmp(t, 'casa-');
  const arnes = arbolCon(t);
  const id = ['-c', 'user.email=a@b', '-c', 'user.name=a'];
  const mezclaConChoque = (dir) => {
    const a = conCodigo(dir);
    git(dir, ...id, 'commit', '-qm', 'arreglo');
    git(dir, 'switch', '-q', 'main');
    fs.mkdirSync(path.dirname(a), { recursive: true });
    fs.writeFileSync(a, 'module.exports = "main";\n');
    git(dir, 'add', '.');
    git(dir, ...id, 'commit', '-qm', 'main avanza');
    git(dir, 'switch', '-q', 'arreglo');
    try { git(dir, ...id, 'merge', '-q', 'main'); } catch (_) { /* choca: se resuelve a mano */ }
    assert.ok(fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD')), 'la mezcla quedó abierta, con el choque');
    fs.writeFileSync(a, 'module.exports = "resuelto";\n');
    git(dir, 'add', '.');
    return a;
  };
  const conCorridaRoja = (sid) => {
    const f = path.join(h, '.claude', '.tycon-pipeline', 'adhoc', `${sid}.json`);
    const a = JSON.parse(fs.readFileSync(f, 'utf8'));
    fs.writeFileSync(f, JSON.stringify({ ...a, pruebas: { comando: 'node scripts/tools/test-changed.js --lane', codigo: 1, cuantas: 273, huella: 'vieja', at: new Date().toISOString() } }));
  };
  const delArnes = repo(raiz, 'arnes', { remoto: URL_ARNES });
  const a = mezclaConChoque(delArnes);
  conCarril(h, 's7', [delArnes], [a]);
  conCorridaRoja('s7');
  const g = guardar(delArnes, 's7', h, arnes);
  assert.doesNotMatch(textoDe(g), FALTAN, JSON.stringify(g));
  const producto = repo(raiz, 'producto');
  const b = mezclaConChoque(producto);
  conCarril(h, 's7p', [producto], [b]);
  conCorridaRoja('s7p');
  assert.match(textoDe(guardar(producto, 's7p', h, arnes)), FALTAN);
});
