#!/usr/bin/env node
'use strict';
/**
 * adhoc-screen.test.js — la pantalla en el camino rápido: sin maqueta aprobada y captura posterior al último cambio, no
 * guarda; sin medir, tampoco.
 *
 * Laboratorio por prueba: una HOME vacía, un repo real con su `origin` local y un carril firmado como lo deja `marker.js
 * adhoc set`. El freno corre como lo llama el gancho (`decidir`) y una vez por el gancho entero.
 *
 * stable-data: las fechas de los archivos se fijan con utimes; ninguna se compara con el reloj.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/adhoc-screen.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
// las rutas se comparan con `/` también en Windows (lib/path-forms.js)
const { slashPath } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'path-forms.js'));
const { controlName } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'disk-names.js'));
// Sin arnés instalado (la HOME vacía del agente nocturno) packs.default no se puede leer y, con paquetes instalados en
// el árbol, el freno de paquetes frena todo lo que esta suite lanza. La suite fija el valor del perfil del equipo, en
// este proceso y en todo lo que lanza.
process.env.TYCON_PACKS_DEFAULT = 'all';
// el escenario tiene el paquete que cubre su código de juguete: sin él, el freno de datos lo da por «no medido»
require('./lib/core-signals-pack.js').instalar();
const { conVentana } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'window-passed.js'));
const brake = require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
const { fileTouchesUi } = require(path.join(SCRIPTS, 'lib', 'ui-signal.js'));
const { problemaDeLaCaptura, problemaDeLaMaqueta, revisar } = require(path.join(SCRIPTS, 'lib', 'adhoc-screen.js'));
const { mockupTexts } = require(path.join(SCRIPTS, 'mockup.js'));

const MARKER = path.join(SCRIPTS, 'marker.js');
const MOCKUP = path.join(SCRIPTS, 'mockup.js');
const SID = 'ses-pantalla';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const AYER = new Date('2026-10-01T10:00:00Z');
const HOY = new Date('2026-10-02T10:00:00Z');
const MANANA = new Date('2026-10-03T10:00:00Z');

const tmp = (t, pre) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), pre)));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function repo(t, nombre = 'repo') {
  const raiz = tmp(t, 'pantalla-');
  const d = path.join(raiz, nombre);
  execFileSync('git', ['init', '-q', '-b', 'main', d]);
  git(d, 'config', 'user.email', 'a@b');
  git(d, 'config', 'user.name', 'a');
  fs.writeFileSync(path.join(d, 'LEEME.md'), 'hola\n');
  git(d, 'add', '.');
  git(d, 'commit', '-qm', 'base');
  return d;
}
function escribir(dir, rel, contenido = 'x\n', fecha = HOY) {
  const f = path.join(dir, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, contenido);
  fs.utimesSync(f, fecha, fecha);
  return f;
}
function maqueta(dir, rel = 'maqueta.html') {
  const f = path.join(dir, rel);
  const r = spawnSync(process.execPath, [MOCKUP, 'demo', '--out', f], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return f;
}
const estado = (h) => path.join(h, '.claude', '.tycon-pipeline');
function home(t) {
  const h = tmp(t, 'pantalla-home-');
  fs.mkdirSync(path.join(estado(h), 'adhoc'), { recursive: true });
  return h;
}
/** El carril firmado de la prueba, con lo que se le agregue. */
function carril(h, extra = {}) {
  const ahora = new Date().toISOString();
  fs.writeFileSync(path.join(estado(h), 'adhoc', `${SID}.json`), JSON.stringify({
    reason: 'el combo muestra el nombre completo', maxFiles: 5, files: [], declaredAt: ahora, lastTouch: ahora, firmadaEn: ahora, ...extra,
  }));
  fs.appendFileSync(path.join(estado(h), 'gates.log'), `${JSON.stringify({ name: 'adhoc-lane-signed', status: 'ok', destino: SID, ts: ahora })}\n`);
}
const leerCarril = (h) => JSON.parse(fs.readFileSync(path.join(estado(h), 'adhoc', `${SID}.json`), 'utf8'));
const conMaqueta = (f) => ({ file: f, sha256: problemaDeLaMaqueta(f).sha256, approval: 'la aprobó Ana en el chat' });
// por defecto, un pedido: los frenos del carril lo miran como al commit, y es lo que pregunta (desde que la persona
// aprueba el pedido y no el commit, el commit del carril pasa sin pregunta)
const decidir = (h, cwd, command = 'gh pr create --fill') => brake.decidir({ command, cwd, sid: SID, home: h });
function cli(h, args, { ventana = false, cwd } = {}) {
  const env = { ...process.env, HOME: h, USERPROFILE: h, CLAUDE_CODE_SESSION_ID: SID };
  delete env.NODE_OPTIONS;
  return spawnSync(process.execPath, [MARKER, ...args], { encoding: 'utf8', env: ventana ? conVentana(env) : env, ...(cwd ? { cwd } : {}) });
}

// Un carril con su pantalla, su maqueta aprobada y su captura más nueva que el cambio.
function completo(t) {
  const r = repo(t);
  const h = home(t);
  const m = maqueta(r);
  const pantalla = escribir(r, 'src/Combo.tsx', conLosTextosDe(m));
  const c = escribir(r, 'captura.png', PNG, MANANA);
  carril(h, { files: [pantalla], mockup: conMaqueta(m), capture: { file: c } });
  return { r, h, pantalla, m, c };
}

// Una pantalla que dice todos los textos de la maqueta, salvo los de `sin`.
const textosDe = (m) => [...new Set(mockupTexts(fs.readFileSync(m, 'utf8')).filter((x) => x.kind !== 'title').map((x) => x.text))];
const conLosTextosDe = (m, sin = []) => textosDe(m).filter((x) => !sin.includes(x)).map((x) => `<p>${x}</p>`).join('\n') + '\n';
const delCarril = (h) => revisar(leerCarril(h), []);
const conTope = (ms, fn) => {
  const antes = process.env.TYCON_ADHOC_COMPARE_TIMEOUT_MS;
  process.env.TYCON_ADHOC_COMPARE_TIMEOUT_MS = String(ms);
  try { return fn(); } finally { if (antes === undefined) delete process.env.TYCON_ADHOC_COMPARE_TIMEOUT_MS; else process.env.TYCON_ADHOC_COMPARE_TIMEOUT_MS = antes; }
};

test('T33 AdhocScreen_TextoQueFalta_NoGuarda @story-8.181 @ac-16', (t) => {
  const { r, h, m, pantalla } = completo(t);
  const [uno] = textosDe(m);
  escribir(r, 'src/Combo.tsx', conLosTextosDe(m, [uno]));
  assert.ok(pantalla);
  const v = delCarril(h);
  assert.ok(v.faltan.some((f) => f.includes(`«${uno}»`)), JSON.stringify(v));
  assert.strictEqual(v.textosQueFaltan.total, 1);
  const todos = textosDe(m);
  escribir(r, 'src/Combo.tsx', '<p>otra cosa</p>\n');
  const muchos = delCarril(h);
  assert.strictEqual(muchos.textosQueFaltan.total, todos.length);
  assert.ok(muchos.faltan.length <= 5, 'nombra hasta 5');
});

test('T34 AdhocScreen_TextoEnOtraPantallaDelRepo_Pasa @story-8.181 @ac-17', (t) => {
  const { r, h, m } = completo(t);
  const [uno] = textosDe(m);
  escribir(r, 'src/Combo.tsx', conLosTextosDe(m, [uno]));
  escribir(r, 'src/Otra.tsx', `<p>${uno}</p>\n`);
  git(r, 'add', 'src/Otra.tsx');
  git(r, 'commit', '-qm', 'otra pantalla');
  const v = delCarril(h);
  assert.deepStrictEqual(v.faltan, [], JSON.stringify(v));
});

test('T35 AdhocScreen_PruebasDelRepo_NoCuentanComoPantalla @story-8.181 @ac-17', (t) => {
  const { r, h, m } = completo(t);
  const [uno] = textosDe(m);
  escribir(r, 'src/Combo.tsx', conLosTextosDe(m, [uno]));
  escribir(r, 'src/Combo.test.tsx', `<p>${uno}</p>\n`);
  git(r, 'add', 'src/Combo.test.tsx');
  git(r, 'commit', '-qm', 'prueba');
  assert.strictEqual(delCarril(h).textosQueFaltan.total, 1);
});

test('T36 AdhocScreen_DiferenciaDeclarada_PasaYSeMuestra @story-8.181 @ac-18', (t) => {
  const { r, h, m } = completo(t);
  const [uno] = textosDe(m);
  escribir(r, 'src/Combo.tsx', conLosTextosDe(m, [uno]));
  escribir(r, 'maqueta-diferencias.md', `- «${uno}» — differs: el cliente pidió otra palabra\n`);
  const v = delCarril(h);
  assert.deepStrictEqual(v.faltan, [], JSON.stringify(v));
  assert.ok(v.mostrar.includes(uno) && v.mostrar.includes('el cliente pidió otra palabra'), v.mostrar);
  assert.ok(v.registro.some((x) => x.includes('el cliente pidió otra palabra')));
});

test('T37 AdhocScreen_ComparacionImposibleDeclarada_PasaYSeMuestra @story-8.181 @ac-19', (t) => {
  const { r, h } = completo(t);
  escribir(r, 'src/Combo.tsx', '<p>otra cosa</p>\n');
  escribir(r, 'maqueta-diferencias.md', 'mockup-compare: no — la pantalla arma sus textos en el servidor\n');
  const v = delCarril(h);
  assert.deepStrictEqual(v.faltan, [], JSON.stringify(v));
  assert.ok(v.mostrar.includes('la pantalla arma sus textos en el servidor'), v.mostrar);
  assert.ok(v.registro.some((x) => x.includes('la pantalla arma sus textos en el servidor')));
});

// 🔴 Falla con: un doble de prueba que tiene el texto y hace pasar la comparación, sin que esté en la pantalla real.
test('AdhocScreen_DobleDePrueba_NoEsPantalla @story-8.181 @ac-17', (t) => {
  const { r, h, m } = completo(t);
  const [uno] = textosDe(m);
  escribir(r, 'src/Combo.tsx', conLosTextosDe(m, [uno]));
  // `src/comun/tests/` y `src/e2e/` ya no cuentan como pruebas: una carpeta así más adentro puede ser una pantalla de
  // verdad (8.190, AC 26), y la prueba de esas rutas está en adhoc-measure.test.js (T41)
  for (const rel of ['src/__mocks__/Combo.tsx', 'src/Combo.cy.tsx', 'cypress/Combo.tsx', 'playwright/Combo.tsx', 'spec/Combo.tsx', 'src/Combo.stories.tsx', 'src/__fixtures__/Combo.tsx']) escribir(r, rel, `<p>${uno}</p>\n`);
  git(r, 'add', '-A');
  const v = delCarril(h);
  assert.ok(v.faltan.some((f) => f.includes(`«${uno}»`)), JSON.stringify(v));
});

// 🔴 Falla con: la pantalla movida a una carpeta de pruebas, que deja de pedir maqueta y captura; borrarla sí las pide.
test('AdhocScreen_PantallaMovidaAPruebas_SigueSiendoPantalla @story-8.181 @ac-21', (t) => {
  const r = repo(t);
  const h = home(t);
  escribir(r, 'src/app/a/page.tsx', '<p>una pantalla con bastante contenido para reconocerla al moverla de lugar</p>\n');
  git(r, 'add', '-A');
  git(r, 'commit', '-qm', 'pantalla');
  fs.mkdirSync(path.join(r, 'tests'));
  git(r, 'mv', 'src/app/a/page.tsx', 'tests/page.tsx');
  carril(h);
  const v = revisar(leerCarril(h), [r]);
  assert.ok(v.pantallas.some((p) => slashPath(p).endsWith('src/app/a/page.tsx')), JSON.stringify(v));
  // también a una carpeta que suma al tope y no es pantalla
  git(r, 'mv', 'tests/page.tsx', 'src/app/a/page.tsx');
  fs.mkdirSync(path.join(r, 'cypress'));
  git(r, 'mv', 'src/app/a/page.tsx', 'cypress/page.tsx');
  const w = revisar(leerCarril(h), [r]);
  assert.ok(w.pantallas.some((p) => slashPath(p).endsWith('src/app/a/page.tsx')), JSON.stringify(w));
});

// 🔴 Falla con: mover una pantalla a una ruta que no es pantalla: el arreglo la saca de su lugar y el freno no la ve.
test('AdhocScreen_PantallaMovidaAUnaRutaQueNoEsPantalla_LaPide @story-8.181 @ac-21', (t) => {
  for (const destino of ['notas/Vieja.txt', 'src/lib/vieja.ts']) {
    const r = repo(t);
    const h = home(t);
    escribir(r, 'src/components/Vieja.tsx', '<p>una pantalla con bastante contenido para reconocerla al moverla de lugar</p>\n');
    git(r, 'add', '-A');
    git(r, 'commit', '-qm', 'pantalla');
    git(r, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    fs.mkdirSync(path.join(r, path.dirname(destino)), { recursive: true });
    git(r, 'mv', 'src/components/Vieja.tsx', destino);
    git(r, 'commit', '-qm', 'la muda');
    carril(h);
    const v = revisar(leerCarril(h), [r]);
    assert.ok(v.pantallas.some((p) => slashPath(p).endsWith('src/components/Vieja.tsx')), `${destino}: ${JSON.stringify(v)}`);
  }
});

// 🔴 Falla con: lo anotado que sigue igual a `main` contado como propio: una edición restaurada pide maqueta y captura.
test('AdhocScreen_PantallaAnotadaSinCambios_NoLaPide @story-8.181 @ac-21', (t) => {
  const r = repo(t);
  const h = home(t);
  const f = escribir(r, 'src/components/V.tsx', '<p>sin cambios</p>\n');
  git(r, 'add', '-A');
  git(r, 'commit', '-qm', 'pantalla');
  git(r, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  carril(h, { files: [f] });
  assert.deepStrictEqual(revisar(leerCarril(h), [r]).pantallas, []);
  // cambiada, sí
  fs.writeFileSync(f, '<p>con cambios</p>\n');
  assert.strictEqual(revisar(leerCarril(h), [r]).pantallas.length, 1);
});

// 🔴 Falla con: una carpeta `fixtures` a cualquier profundidad como prueba: la ruta `/fixtures` de una app es una pantalla.
test('AdhocScreen_RutaFixtures_SigueSiendoPantalla @story-8.181 @ac-17', (t) => {
  const r = repo(t);
  const h = home(t);
  carril(h, { files: [escribir(r, 'src/app/fixtures/page.tsx')] });
  assert.ok(decidir(h, r).texto);
});

// 🔴 Falla con: una ruta de `git ls-files` que no está en el disco, contada como pantalla ilegible en lugar de nombrar el texto.
test('AdhocScreen_PantallaQueNoEstaEnElDisco_NombraElTexto @story-8.181 @ac-16', (t) => {
  const { r, h, m } = completo(t);
  const [uno] = textosDe(m);
  escribir(r, 'src/Combo.tsx', conLosTextosDe(m, [uno]));
  escribir(r, 'src/Otra.tsx', '<p>otra</p>\n');
  git(r, 'add', '-A');
  git(r, 'commit', '-qm', 'otra pantalla');
  fs.rmSync(path.join(r, 'src', 'Otra.tsx'));
  // borrarla movió la fecha de la carpeta: la captura sigue siendo posterior
  fs.utimesSync(path.join(r, 'src'), HOY, HOY);
  const v = delCarril(h);
  assert.ok(!v.sinMedir, JSON.stringify(v));
  assert.ok(v.faltan.some((f) => f.includes(`«${uno}»`)), JSON.stringify(v));
});

// 🔴 Falla con: una carpeta anotada leída como pantalla: la lectura falla con EISDIR y no guarda con todos los textos.
test('AdhocScreen_CarpetaAnotada_NoEsPantalla @story-8.181 @ac-20', (t) => {
  const { r, h, pantalla, m, c } = completo(t);
  const anidado = path.join(r, 'src', 'components', 'anidado');
  fs.mkdirSync(anidado, { recursive: true });
  carril(h, { files: [pantalla, anidado], mockup: conMaqueta(m), capture: { file: c } });
  const v = delCarril(h);
  assert.ok(!v.sinMedir, JSON.stringify(v));
  assert.deepStrictEqual(v.faltan, [], JSON.stringify(v));
});

// 🔴 Falla con: el archivo de diferencias que cambia de sentido por el final de línea o el BOM de un editor de Windows.
test('AdhocScreen_DiferenciasConCrlfYBom_ValenIgual @story-8.181 @ac-18 @ac-19', (t) => {
  const { r, h, m } = completo(t);
  const [uno] = textosDe(m);
  escribir(r, 'src/Combo.tsx', conLosTextosDe(m, [uno]));
  escribir(r, 'maqueta-diferencias.md', `﻿- «${uno}» — differs: el cliente pidió otra palabra\r\n`);
  assert.deepStrictEqual(delCarril(h).faltan, [], 'la diferencia con CRLF y BOM');
  escribir(r, 'maqueta-diferencias.md', '﻿mockup-compare: no — la pantalla arma sus textos en el servidor\r\n');
  const v = delCarril(h);
  assert.deepStrictEqual(v.faltan, [], JSON.stringify(v));
  assert.ok(v.mostrar.includes('la pantalla arma sus textos en el servidor'), v.mostrar);
});

test('T38 AdhocScreen_PantallaIlegible_SinMedirNoGuarda @story-8.181 @ac-20', (t) => {
  if (process.platform === 'win32' || process.getuid() === 0) { console.log('⏭ pantalla sin permiso: NO MEDIDO — sin permisos de Unix'); return; }
  const { h, pantalla } = completo(t);
  fs.chmodSync(pantalla, 0o000);
  try {
    assert.match(delCarril(h).sinMedir || '', /no pude leer/);
    const d = decidir(h, path.dirname(path.dirname(pantalla)));
    assert.match(d.texto, /no pude comparar/i);
  } finally { fs.chmodSync(pantalla, 0o644); }
});

test('T39 AdhocScreen_TiempoAgotado_SinMedirNoGuarda @story-8.181 @ac-20', (t) => {
  const { r, h } = completo(t);
  const v = conTope(0, () => delCarril(h));
  assert.match(v.sinMedir || '', /segundos/);
  assert.match(v.sinMedir, /repetí el comando/);
  assert.match(v.sinMedir, /mockup-compare: no — <motivo>/);
  assert.match(conTope(0, () => decidir(h, r)).texto, /no pude comparar/i);
});

test('T40 AdhocScreen_ArchivosTraidosDeMain_NoPidenMaqueta @story-8.181 @ac-21', (t) => {
  const r = repo(t);
  const h = home(t);
  git(r, 'checkout', '-qb', 'arreglo');
  escribir(r, 'src/util.js');
  git(r, 'add', '-A');
  git(r, 'commit', '-qm', 'propio');
  git(r, 'checkout', '-q', 'main');
  escribir(r, 'src/DeOtro.tsx');
  git(r, 'add', '-A');
  git(r, 'commit', '-qm', 'de otro');
  git(r, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(r, 'checkout', '-q', 'arreglo');
  git(r, 'merge', '-q', '--no-edit', 'main');
  const antes = git(r, 'rev-parse', 'HEAD~1');
  carril(h, { files: [path.join(r, 'src', 'util.js')], bases: { [r]: { sha: antes, traida: true, origen: null } } });
  const v = delCarril(h);
  assert.deepStrictEqual(v.pantallas, [], JSON.stringify(v));
  assert.deepStrictEqual(v.faltan, []);
});

test('T41 AdhocScreen_SinPantalla_NoLeeLaMaqueta @story-8.181 @ac-22', (t) => {
  const r = repo(t);
  const h = home(t);
  const f = escribir(r, 'src/util.js');
  const rota = escribir(r, 'rota.html', 'esto no es una maqueta\n');
  carril(h, { files: [f], mockup: { file: rota, sha256: 'x', approval: 'a' } });
  const v = delCarril(h);
  assert.deepStrictEqual([v.pantallas, v.faltan, v.sinMedir], [[], [], undefined]);
});

// 🔴 Falla con: un criterio de pantalla propio del camino rápido, que deja de coincidir con el de una story.
test('fileTouchesUi: el mismo criterio que una story', (t) => {
  const r = repo(t);
  assert.strictEqual(fileTouchesUi('src/Combo.tsx', r), true, 'por la extensión');
  assert.strictEqual(fileTouchesUi('src/app/page.ts', r), true, 'por la carpeta');
  assert.strictEqual(fileTouchesUi('src/lib/precio.ts', r, 'ui', 'FrontEnd'), true, 'por el nombre del repo');
  assert.strictEqual(fileTouchesUi('scripts/deploy.sh', r, 'ui', 'FrontEnd'), false, 'un guion del repo del frente');
  assert.strictEqual(fileTouchesUi('Api/Precio.cs', r), false);
  assert.strictEqual(fileTouchesUi('LEEME.md', r, 'ui', 'FrontEnd'), false, 'un documento');
  assert.strictEqual(fileTouchesUi('src/Combo.tsx', r, 'off'), false, 'la organización no lo exige');
  assert.strictEqual(fileTouchesUi('src/Combo.svelte', r, 'react'), false, 'la organización sólo exige .tsx y .jsx');
});

// 🔴 Falla con: un archivo de texto con extensión de imagen que pasa por captura.
test('problemaDeLaCaptura: una imagen de verdad', (t) => {
  const d = tmp(t, 'capturas-');
  assert.strictEqual(problemaDeLaCaptura(escribir(d, 'a.png', PNG)), null);
  assert.strictEqual(problemaDeLaCaptura(escribir(d, 'a.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0]))), null);
  assert.strictEqual(problemaDeLaCaptura(escribir(d, 'a.webp', Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'))), null);
  assert.match(problemaDeLaCaptura(escribir(d, 'b.png', '')), /no es una imagen/, 'vacía');
  assert.match(problemaDeLaCaptura(escribir(d, 'c.png', 'hola')), /no es una imagen/, 'texto');
  assert.match(problemaDeLaCaptura(escribir(d, 'd.txt', 'hola')), /no es una imagen/, 'otra extensión');
  assert.match(problemaDeLaCaptura(path.join(d, 'no-esta.png')), /no pude leer/);
});

// 🔴 Falla con: un arreglo con pantalla que guarda sin nada anotado.
test('toca una pantalla y no tiene nada: no guarda, y dice qué falta y cómo se completa', (t) => {
  const r = repo(t);
  const h = home(t);
  carril(h, { files: [escribir(r, 'src/Combo.tsx')] });
  for (const cmd of ['git commit -m x', 'git push', 'gh pr create --fill']) {
    const d = decidir(h, r, cmd);
    assert.ok(d && d.texto, `«${cmd}» frena`);
    assert.ok(!d.pregunta, `«${cmd}» no pregunta`);
    assert.match(d.texto, /Combo\.tsx/);
    assert.match(d.texto, /la maqueta aprobada/);
    assert.match(d.texto, /la captura de lo construido/);
    assert.match(d.texto, /adhoc capture/);
    assert.match(d.texto, /mockupApproved/);
  }
});

// Un carril que cambia una pantalla ya guardada en main: `de` pasa a `a`.
const PANTALLA = 'export const Combo = ({ x }) => (\n  <div className="p-4">\n    <h1>Clientes</h1>\n    <button onClick={x}>Guardar</button>\n  </div>\n);\n';
function cambiada(t, de, a, extra = {}) {
  const r = repo(t);
  const h = home(t);
  escribir(r, 'src/Combo.tsx', PANTALLA);
  git(r, 'add', 'src');
  git(r, 'commit', '-qm', 'la pantalla');
  git(r, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(r, 'checkout', '-q', '-b', 'arreglo');
  const pantalla = escribir(r, 'src/Combo.tsx', PANTALLA.replace(de, a));
  carril(h, { files: [pantalla], ...extra });
  return { r, h, pantalla };
}

// 🔴 Falla con: un arreglo que sólo cambia un texto y no guarda hasta que alguien apruebe una maqueta.
test('sólo cambian textos o estilos: no pide la maqueta y sí la captura; con ella guarda, y la pregunta y el registro lo dicen', (t) => {
  const { r, h, pantalla } = cambiada(t, '<div className="p-4">\n    <h1>Clientes', '<div className="p-6">\n    <h1>Clientes activos');
  const sinCaptura = delCarril(h);
  assert.deepStrictEqual(sinCaptura.faltan, ['la captura de lo construido'], JSON.stringify(sinCaptura));
  assert.ok(decidir(h, r).texto, 'sin la captura no guarda');
  carril(h, { files: [pantalla], capture: { file: escribir(r, 'captura.png', PNG, MANANA) } });
  const d = decidir(h, r);
  assert.match(d.pregunta, /Maqueta: sin maqueta, porque sólo cambian textos, colores o estilos \(1 de texto, 1 de estilo\) · captura: .*captura\.png/);
  assert.match(fs.readFileSync(path.join(estado(h), 'gates.log'), 'utf8'), /pantalla sin maqueta, porque sólo cambian textos/);
});

// 🔴 Falla con: un cambio de la pantalla que se cuela como si fuera de texto.
test('cambia algo más que textos o estilos: pide la maqueta y dice dónde y qué cambió', (t) => {
  for (const [de, a, dicho] of [
    ['<h1>', '<h1 hidden>', /src\/Combo\.tsx, renglón 3: cambió algo que no es un texto ni un estilo/],
    ['Guardar', 'Borrar', /renglón 4: el texto «Guardar» pasó a «Borrar», y es de un botón/],
    ['p-4', 'p-4 hidden', /renglón 2: la clase «hidden»/],
  ]) {
    const { r, h } = cambiada(t, de, a);
    const v = delCarril(h);
    assert.match(v.faltan[0], dicho, JSON.stringify(v));
    assert.match(v.faltan[0], /^la maqueta aprobada: /);
    assert.match(decidir(h, r).texto, /la maqueta aprobada: cambió más que textos, colores o estilos/);
  }
});

// 🔴 Falla con: una hoja de estilos que esconde algo, fuera de las carpetas de pantallas, al lado de un texto cambiado.
test('un cambio de texto no tapa lo que otro archivo del carril le hace a la pantalla', (t) => {
  const { r, h, pantalla } = cambiada(t, 'Clientes', 'Clientes activos');
  carril(h, { files: [pantalla, escribir(r, 'estilos/global.css', '.a { display: none; }\n')] });
  assert.match(delCarril(h).faltan[0], /^la maqueta aprobada: .*estilos\/global\.css/);
  fs.rmSync(path.join(r, 'estilos', 'global.css'));
  carril(h, { files: [pantalla, escribir(r, 'Api/Precio.cs')] });
  assert.deepStrictEqual(delCarril(h).faltan, ['la captura de lo construido'], 'un archivo del servidor no es la pantalla');
});

test('sin saber contra qué comparar, o con la maqueta ya anotada, sigue como siempre', (t) => {
  const { r, h, pantalla } = cambiada(t, 'Clientes', 'Clientes activos');
  const m = maqueta(r);
  carril(h, { files: [pantalla], mockup: conMaqueta(m), capture: { file: escribir(r, 'captura.png', PNG, MANANA) } });
  assert.ok(delCarril(h).textosQueFaltan.total > 0, 'con una maqueta aprobada, lo construido se compara con ella');
  const s = repo(t);
  const h2 = home(t);
  carril(h2, { files: [escribir(s, 'src/Combo.tsx', PANTALLA)] });
  assert.match(delCarril(h2).faltan[0], /la maqueta aprobada: .*es un archivo nuevo/, 'una pantalla nueva la pide');
});

// El modo que lleva el carril, con la casilla de la maqueta prendida, apagada o sin escribir.
const enModo = (valor) => ({ workMode: { id: 'small-change', nombre: 'Cambio chico', pasos: ['start', 'implement', 'run-tests', 'prepare-commit'], checks: valor === undefined ? {} : { screen_mockup: valor } } });

// 🔴 Falla con: un arreglo sin historia que pide la maqueta aunque su modo no la pida, o que no la pide cuando sí.
test('el modo del carril dice si la maqueta se pide; la captura, siempre', (t) => {
  const pedido = (valor) => {
    const { r, h, pantalla } = cambiada(t, '<h1>', '<h1 hidden>', enModo(valor));
    return { r, h, pantalla, v: delCarril(h) };
  };
  for (const valor of [true, undefined]) {
    const { v } = pedido(valor);
    assert.match(v.faltan[0], /^la maqueta aprobada: /, `con ${valor}`);
    assert.strictEqual(v.faltan.length, 2);
    // un carril abierto antes de la casilla la pide; al guardar, el registro del freno dice que le faltaba
    const c = completo(t);
    carril(c.h, { ...leerCarril(c.h), ...enModo(valor) });
    assert.ok(decidir(c.h, c.r).pregunta);
    assert.strictEqual(/al modo le falta la casilla screen_mockup/.test(fs.readFileSync(path.join(estado(c.h), 'gates.log'), 'utf8')), valor === undefined);
  }
  const { r, h, pantalla, v } = pedido(false);
  assert.deepStrictEqual(v.faltan, ['la captura de lo construido (la maqueta no: el modo «Cambio chico» no la pide)']);
  assert.match(decidir(h, r).texto, /· la captura de lo construido \(la maqueta no: el modo «Cambio chico» no la pide\)/);
  carril(h, { files: [pantalla], capture: { file: escribir(r, 'captura.png', PNG, MANANA) }, ...enModo(false) });
  assert.match(decidir(h, r).pregunta, /Maqueta: sin maqueta, porque el modo «Cambio chico» no la pide · captura: .*captura\.png/);
  assert.match(fs.readFileSync(path.join(estado(h), 'gates.log'), 'utf8'), /pantalla sin maqueta, porque el modo «Cambio chico» no la pide/);
  // una maqueta anotada igual se compara con lo construido
  carril(h, { files: [pantalla], mockup: conMaqueta(maqueta(r)), capture: { file: escribir(r, 'captura.png', PNG, MANANA) }, ...enModo(false) });
  assert.ok(delCarril(h).textosQueFaltan.total > 0);
});

// 🔴 Falla con: un freno que le pide maqueta a un arreglo sin pantalla, o que cambia la pregunta de hoy.
test('sin pantalla: pregunta como siempre, sin nombrar maqueta ni captura', (t) => {
  const r = repo(t);
  const h = home(t);
  carril(h, { files: [escribir(r, 'Api/Precio.cs')] });
  const d = decidir(h, r);
  assert.match(d.pregunta, /¿GUARDO\?/);
  assert.doesNotMatch(d.pregunta, /Maqueta/);
});

// 🔴 Falla con: una prueba tomada por pantalla, que le pediría una maqueta a quien sólo agrega un caso.
test('una prueba de una pantalla no es una pantalla', (t) => {
  const r = repo(t);
  const h = home(t);
  carril(h, { files: [escribir(r, 'src/Combo.test.tsx')] });
  assert.ok(decidir(h, r).pregunta);
  for (const rel of ['src/__tests__/Combo.tsx', 'tests/e2e/flujo.spec.ts', 'e2e/Flujo.tsx']) {
    carril(h, { files: [escribir(r, rel)] });
    assert.ok(decidir(h, r).pregunta, rel);
  }
});

// 🔴 Falla con: una ruta `/test` o una carpeta `Test/` de componentes tomadas por pruebas: guardan sin maqueta.
test('una pantalla en una carpeta que se llama test sigue siendo una pantalla', (t) => {
  for (const rel of ['src/app/test/page.tsx', 'src/app/specs/page.tsx', 'src/components/Test/Quiz.tsx']) {
    const r = repo(t);
    const h = home(t);
    carril(h, { files: [escribir(r, rel)] });
    assert.ok(decidir(h, r).texto, rel);
  }
});

// 🔴 Falla con: la ventana sin las dos rutas juntas, o el commit sin pregunta que deja de mostrarlas.
test('con las tres: la ventana muestra la maqueta y la captura juntas', (t) => {
  const { r, h, m, c } = completo(t);
  const d = decidir(h, r, 'gh pr create --fill');
  assert.ok(d.pregunta, 'el pedido pregunta');
  assert.ok(d.pregunta.includes(`Maqueta: ${m} · captura: ${c}.`), d.pregunta);
  // el commit y el empuje de la rama de trabajo no preguntan: las rutas salen en el aviso de pantalla
  // el empuje nombra su rama: sin destino escrito ni rama de empuje configurada no se sabe adónde va y pregunta
  for (const cmd of ['git commit -m x', 'git push origin story/combo']) {
    const a = decidir(h, r, cmd);
    assert.ok(a && a.aviso && !a.pregunta && !a.texto, `«${cmd}»: ${JSON.stringify(a)}`);
    assert.ok(a.aviso.includes(`Maqueta: ${m} · captura: ${c}.`), a.aviso);
  }
});

// 🔴 Falla con: una captura vieja que sigue valiendo después de retocar el código.
test('un cambio después de la captura la vence', (t) => {
  const { r, h, pantalla, c } = completo(t);
  fs.utimesSync(c, AYER, AYER);
  const d = decidir(h, r);
  assert.match(d.texto, /una captura nueva/);
  assert.doesNotMatch(d.texto, /la maqueta aprobada/);
  // también lo que no es pantalla: el dato que llega a la pantalla puede venir de ahí
  fs.utimesSync(c, MANANA, MANANA);
  assert.ok(decidir(h, r).pregunta);
  const mas = new Date('2026-10-04T10:00:00Z');
  const a = leerCarril(h);
  carril(h, { ...a, files: [...a.files, escribir(r, 'src/precio.js', 'y\n', mas), pantalla] });
  assert.match(decidir(h, r).texto, /una captura nueva/);
});

// 🔴 Falla con: la maqueta o la captura contadas como pantalla o como último cambio: nunca se llegaría al verde.
test('la maqueta y la captura no cuentan como cambio del carril', (t) => {
  const { r, h, m, c } = completo(t);
  fs.utimesSync(m, new Date('2026-10-09T10:00:00Z'), new Date('2026-10-09T10:00:00Z'));
  fs.utimesSync(c, MANANA, MANANA);
  assert.ok(decidir(h, r).pregunta);
});

// 🔴 Falla con: una maqueta cambiada después de aprobada que sigue valiendo.
test('la maqueta que cambió o que no pasa el control no vale', (t) => {
  const { r, h, m } = completo(t);
  fs.appendFileSync(m, '<!-- otra -->\n');
  assert.match(decidir(h, r).texto, /cambió después de aprobada/);
  fs.writeFileSync(m, '<html>sin nada</html>');
  assert.match(decidir(h, r).texto, /no pasa mockup\.js check/);
  fs.rmSync(m);
  assert.match(decidir(h, r).texto, /no pude leer la maqueta/);
  const a = leerCarril(h);
  delete a.mockup.approval;
  carril(h, a);
  assert.match(decidir(h, r).texto, /la maqueta aprobada/);
});

// 🔴 Falla con: un freno que no lee la regla de la organización, o que no frena si leerla revienta.
test('la regla screen_test de la organización llega al freno', (t) => {
  const stack = require(path.join(SCRIPTS, 'lib', 'stack-config.js'));
  const original = stack.orgRules;
  t.after(() => { stack.orgRules = original; });
  const r = repo(t);
  const h = home(t);
  carril(h, { files: [escribir(r, 'src/Combo.svelte')] });
  const regla = (value) => { stack.orgRules = () => ({ rules: { screen_test: { value } } }); };
  regla('ui');
  assert.ok(decidir(h, r).texto, 'ui: frena');
  regla('off');
  assert.ok(decidir(h, r).pregunta, 'off: no la exige');
  regla('react');
  assert.ok(decidir(h, r).pregunta, 'react: un .svelte no');
  stack.orgRules = () => { throw new Error('regla rota'); };
  assert.match(decidir(h, r).texto, /no pude medir .*regla rota/);
});

// 🔴 Falla con: un archivo borrado que hace saltar el freno, o que deja de contar como pantalla.
test('una pantalla borrada también es un cambio de pantalla', (t) => {
  const r = repo(t);
  git(r, 'checkout', '-q', '-b', 'fix/y');
  const f = escribir(r, 'src/Vieja.tsx');
  git(r, 'add', '.');
  git(r, 'commit', '-qm', 'pantalla');
  fs.rmSync(f);
  const h = home(t);
  carril(h, { files: [f] });
  assert.match(decidir(h, r).texto, /Vieja\.tsx/);
  const c = escribir(r, 'captura.png', PNG, MANANA);
  const m = maqueta(r);
  carril(h, { ...leerCarril(h), mockup: conMaqueta(m), capture: { file: c } });
  // el borrado tiene la fecha de su carpeta: una captura anterior no vale, y una posterior sí
  const carpeta = path.join(r, 'src');
  fs.utimesSync(carpeta, new Date('2026-10-04T10:00:00Z'), new Date('2026-10-04T10:00:00Z'));
  assert.match(decidir(h, r).texto, /una captura nueva/);
  fs.utimesSync(carpeta, AYER, AYER);
  // sin ninguna pantalla que leer no se puede comparar: se declara, y queda a la vista
  assert.match(decidir(h, r).texto, /mockup-compare: no — <motivo>/);
  escribir(r, 'maqueta-diferencias.md', 'mockup-compare: no — la pantalla se borró\n');
  assert.ok(decidir(h, r).pregunta);
  // sin la carpeta tampoco queda sin fecha: vale la primera que sigue en pie
  fs.rmSync(carpeta, { recursive: true });
  fs.utimesSync(r, new Date('2026-10-04T10:00:00Z'), new Date('2026-10-04T10:00:00Z'));
  assert.match(decidir(h, r).texto, /una captura nueva/);
});

// 🔴 Falla con: una nota que vence la captura, una prueba cambiada que no, o una captura de la misma hora que vale.
test('qué vence la captura: el código y las pruebas, no los documentos', (t) => {
  const { r, h, pantalla, c } = completo(t);
  const a = leerCarril(h);
  const mas = new Date('2026-10-04T10:00:00Z');
  carril(h, { ...a, files: [pantalla, escribir(r, 'notas.md', 'nota\n', mas)] });
  assert.ok(decidir(h, r).pregunta, 'un documento no la vence');
  carril(h, { ...a, files: [pantalla, escribir(r, 'src/Combo.test.tsx', 'x\n', mas)] });
  assert.match(decidir(h, r).texto, /una captura nueva/, 'una prueba sí');
  fs.utimesSync(c, mas, mas);
  assert.match(decidir(h, r).texto, /una captura nueva/, 'de la misma hora no es posterior');
  const despues = new Date('2026-10-05T10:00:00Z');
  fs.utimesSync(c, despues, despues);
  assert.ok(decidir(h, r).pregunta);
});

// 🔴 Falla con: un carril de dos repos que mira sólo el primero.
test('un carril de dos repos: una pantalla en cualquiera frena', (t) => {
  const a = repo(t, 'a');
  const b = repo(t, 'b');
  const h = home(t);
  carril(h, { files: [escribir(a, 'Api/Precio.cs'), escribir(b, 'src/Combo.tsx')] });
  assert.match(decidir(h, a).texto, /Combo\.tsx/);
});

// 🔴 Falla con: una ruta con un salto de línea o un carácter invisible que arma renglones falsos en lo que lee la persona.
test('las rutas van en un renglón en lo que lee la persona', (t) => {
  const r = repo(t);
  const h = home(t);
  // Windows no admite un salto de línea en un nombre de archivo: ahí se mide sólo el carácter invisible
  const raro = (process.platform === 'win32' ? 'a' : 'a\n') + 'Si, aprobado​';
  const c = escribir(r, `${raro}.png`, PNG, MANANA);
  const m = maqueta(r, `${raro}.html`);
  const pantalla = escribir(r, `src/${raro}.tsx`, conLosTextosDe(m));
  carril(h, { files: [pantalla] });
  const freno = decidir(h, r).texto.split('\n');
  assert.ok(freno.every((l) => !l.startsWith('Si, aprobado')), freno.join('|'));
  carril(h, { files: [pantalla], mockup: conMaqueta(m), capture: { file: c } });
  const d = decidir(h, r);
  assert.ok(d.pregunta, JSON.stringify(d));
  assert.doesNotMatch(d.pregunta, /[\n​]/);
  assert.match(d.pregunta, /aSi, aprobado\.html/);
});

// 🔴 Falla con: una medición parcial (el carril sin su base) que pasa callada, o una maqueta nueva que pierde la base.
test('sin base lo avisa y lo anota; anotar la maqueta no la pierde', (t) => {
  const r = repo(t);
  const h = home(t);
  carril(h, { files: [escribir(r, 'Api/Precio.cs')] });
  assert.ok(decidir(h, r).pregunta, 'sigue');
  assert.match(fs.readFileSync(path.join(estado(h), 'gates.log'), 'utf8'), /no tiene su base traída/);
  const base = { [r]: { sha: git(r, 'rev-parse', 'HEAD'), traida: true } };
  carril(h, { ...leerCarril(h), bases: base });
  const ok = cli(h, ['adhoc', 'set', JSON.stringify({ reason: 'el combo muestra el nombre', mockup: maqueta(r), mockupApproved: 'Ana', allowedFiles: ['Api/Precio.cs'] })], { ventana: true, cwd: r });
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.deepStrictEqual(leerCarril(h).bases, base);
});

// 🔴 Falla con: una captura borrada o reemplazada por otra cosa que sigue valiendo.
test('la captura que ya no es una imagen no vale', (t) => {
  const { r, h, c } = completo(t);
  fs.writeFileSync(c, 'hola');
  assert.match(decidir(h, r).texto, /no es una imagen/);
  fs.rmSync(c);
  assert.match(decidir(h, r).texto, /no pude leer la captura/);
});

// 🔴 Falla con: «no pude medir» tomado por «no hay pantalla».
test('sin medir no guarda, y queda en el registro', (t) => {
  const r = repo(t);
  const h = home(t);
  const otra = tmp(t, 'repo-roto-');
  escribir(otra, '.git/HEAD', 'esto no es un HEAD\n');
  carril(h, { files: [escribir(r, 'Api/Precio.cs')], bases: { [otra]: { sha: null, traida: false } } });
  const d = decidir(h, r);
  assert.match(d.texto, /no pude medir/);
  assert.ok(!d.pregunta);
  assert.match(fs.readFileSync(path.join(estado(h), 'gates.log'), 'utf8'), /tope del carril sin medir/);
  // un worktree que ya se borró no traba el carril
  carril(h, { files: [path.join(r, 'Api/Precio.cs')], bases: { [path.join(otra, 'borrado')]: { sha: null, traida: false } } });
  assert.ok(decidir(h, r).pregunta);
  // una carpeta que no se puede mirar no es una que ya no está. Como root o en Windows el permiso no frena: no se mide, y se dice
  const puedeNegarse = process.platform !== 'win32' && process.getuid() !== 0;
  if (!puedeNegarse) { console.log('⏭ carpeta sin permiso: NO MEDIDO en este ambiente'); return; }
  const cerrada = tmp(t, 'sin-permiso-');
  fs.mkdirSync(path.join(cerrada, 'repo'));
  carril(h, { files: [path.join(r, 'Api/Precio.cs')], bases: { [path.join(cerrada, 'repo')]: { sha: null, traida: false } } });
  fs.chmodSync(cerrada, 0o000);
  try { assert.match(decidir(h, r).texto, /no pude medir/); } finally { fs.chmodSync(cerrada, 0o700); }
});

// 🔴 Falla con: el trabajo de otro repo frenado por la pantalla de este carril.
test('otro repo no es de este carril', (t) => {
  const a = repo(t, 'a');
  const b = repo(t, 'b');
  const h = home(t);
  carril(h, { files: [escribir(a, 'src/Combo.tsx')] });
  escribir(b, 'src/Otra.tsx');
  // el commit mide el repo de lo que guarda: el de otro repo pasa, el de este carril frena por su pantalla
  assert.strictEqual(decidir(h, b, 'git commit -m x'), null);
  assert.ok(decidir(h, a, 'git commit -m x').texto);
});

// 🔴 Falla con: un carril recién abierto, sin archivos anotados, que guarda una pantalla sin medirla.
test('sin archivos anotados se mide el repo de lo que se guarda', (t) => {
  const r = repo(t);
  const h = home(t);
  carril(h);
  escribir(r, 'src/Combo.tsx');
  assert.ok(decidir(h, r).texto);
});

// 🔴 Falla con: un worktree con otro nombre de carpeta, cuyo repo del frente deja de contar.
test('desde un worktree cuenta el nombre del repo, no el de la carpeta', (t) => {
  const r = repo(t, 'FrontEnd');
  const wt = path.join(path.dirname(r), 'puesto-3');
  git(r, 'worktree', 'add', '-q', '-b', 'fix/x', wt);
  const h = home(t);
  carril(h, { files: [escribir(wt, 'src/lib/precio.ts')] });
  assert.ok(decidir(h, wt).texto);
});

// 🔴 Falla con: el gancho que deja pasar el comando aunque el freno diga que no.
test('el gancho frena el commit', (t) => {
  const r = repo(t);
  const h = home(t);
  carril(h, { files: [escribir(r, 'src/Combo.tsx')] });
  const env = { ...process.env, HOME: h, USERPROFILE: h };
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'NODE_OPTIONS']) delete env[k];
  const g = spawnSync(process.execPath, [path.join(SCRIPTS, 'on-pre-commit.js')], {
    input: JSON.stringify({ session_id: SID, tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, cwd: r }), cwd: r, encoding: 'utf8', env, timeout: 60000,
  });
  assert.strictEqual(g.status, 2, g.stderr);
  assert.match(g.stderr, /toca una pantalla/);
});

// 🔴 Falla con: una captura que pide firma, o una que se anota sin ser una imagen.
test('adhoc capture: sin firma, y sólo una imagen de un carril abierto', (t) => {
  const r = repo(t);
  const h = home(t);
  const c = escribir(r, 'captura.png', PNG);
  assert.strictEqual(cli(h, ['adhoc', 'capture', c]).status, 1, 'sin carril');
  carril(h);
  assert.strictEqual(cli(h, ['adhoc', 'capture']).status, 2, 'sin ruta');
  assert.strictEqual(cli(h, ['adhoc', 'capture', escribir(r, 'nota.txt')]).status, 2, 'no es una imagen');
  assert.strictEqual(leerCarril(h).capture, undefined);
  const firmaAntes = leerCarril(h).firmadaEn;
  const ok = cli(h, ['adhoc', 'capture', c]);
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.strictEqual(leerCarril(h).capture.file, c);
  assert.strictEqual(leerCarril(h).firmadaEn, firmaAntes, 'no toca la firma');
});

// 🔴 Falla con: una maqueta inválida o sin aprobación que se anota, o una re-declaración que pierde lo anotado.
test('adhoc set: anota la maqueta con su aprobación y conserva lo anotado', (t) => {
  const r = repo(t);
  const h = home(t);
  const m = maqueta(r);
  const c = escribir(r, 'captura.png', PNG);
  const set = (o) => cli(h, ['adhoc', 'set', JSON.stringify({ reason: 'el combo muestra el nombre', datos: 'sin-cambio', allowedFiles: ['Api/Precio.cs'], ...o })], { ventana: true, cwd: r });
  assert.strictEqual(set({ mockup: m }).status, 2, 'sin aprobación');
  assert.strictEqual(set({ mockupApproved: 'Ana' }).status, 2, 'sin maqueta');
  assert.strictEqual(set({ mockup: m, mockupApproved: 'x'.repeat(201) }).status, 2, 'una aprobación que la ventana recortaría');
  assert.strictEqual(set({ mockup: escribir(r, 'otra.html', '<html></html>'), mockupApproved: 'Ana' }).status, 2, 'no pasa el control');
  assert.strictEqual(set({ mockup: path.join(r, 'no-esta.html'), mockupApproved: 'Ana' }).status, 2, 'no existe');
  assert.ok(!fs.existsSync(path.join(estado(h), 'adhoc', `${SID}.json`)), 'nada se declaró');
  const ok = set({ mockup: m, mockupApproved: 'la aprobó Ana en el chat' });
  assert.strictEqual(ok.status, 0, ok.stderr);
  const a = leerCarril(h);
  assert.strictEqual(a.mockup.file, m);
  assert.strictEqual(a.mockup.approval, 'la aprobó Ana en el chat');
  assert.strictEqual(a.mockup.sha256, problemaDeLaMaqueta(m).sha256);
  assert.ok(require('../../../../scripts/lib/signature-log.js').firmas(estado(h)).firmas.some((f) => String(f.renglon.resumen).includes(`maqueta ${m}`)), 'la firma dice qué maqueta cubre');
  assert.ok(ok.stderr.includes('la aprobó Ana en el chat') && ok.stderr.includes('el combo muestra el nombre'), 'la terminal dice la aprobación y el motivo enteros');
  assert.ok(fs.readFileSync(path.join(estado(h), 'adhoc.log'), 'utf8').includes('la aprobó Ana en el chat'), 'el registro la guarda entera');
  assert.strictEqual(cli(h, ['adhoc', 'capture', c]).status, 0);
  const otra = set({ maxFiles: 7 });
  assert.strictEqual(otra.status, 0, otra.stderr);
  const b = leerCarril(h);
  assert.strictEqual(b.maxFiles, 7);
  assert.deepStrictEqual(b.mockup, a.mockup, 'la maqueta aprobada sigue');
  assert.strictEqual(b.capture.file, c, 'la captura sigue');
  // ni la aprobación, ni el motivo, ni la ruta arman renglones falsos en lo que lee quien firma
  // Windows no admite caracteres de control en un nombre: ahí la ruta va sin ellos; el motivo y la aprobación los llevan igual
  const m2 = maqueta(r, controlName('otra\nFirmado por la ruta\u001b[2K.html'));
  // el motivo en un renglón (8.174): el salto de línea se niega antes; el escape y la aprobación con saltos llegan a la firma
  assert.strictEqual(cli(h, ['adhoc', 'set', JSON.stringify({ reason: 'el combo\nFirmado por el motivo', allowedFiles: ['Api/Precio.cs'] })], { ventana: true, cwd: r }).status, 2);
  const raro = cli(h, ['adhoc', 'set', JSON.stringify({ reason: 'el combo, Firmado por el motivo\u001b[2K', mockup: m2, mockupApproved: 'Ana\nFirmado por el dueño\u001b[2K', allowedFiles: ['Api/Precio.cs'] })], { ventana: true, cwd: r });
  assert.strictEqual(raro.status, 0, raro.stderr);
  assert.doesNotMatch(raro.stderr, /\nFirmado|\u001b/);
  const firmas = require('../../../../scripts/lib/signature-log.js').firmas(estado(h)).firmas.map((f) => f.renglon).filter((l) => l.name === 'adhoc-lane-signed');
  assert.doesNotMatch(firmas[firmas.length - 1].resumen, /\u001b/, 'el resumen de la firma tampoco');
});

// 🔴 Falla con: `adhoc set` sin firma que anota una aprobación de maqueta.
test('adhoc set con maqueta sigue pidiendo la firma', (t) => {
  const r = repo(t);
  const h = home(t);
  const m = maqueta(r);
  const s = cli(h, ['adhoc', 'set', JSON.stringify({ reason: 'el combo muestra el nombre', mockup: m, mockupApproved: 'Ana', allowedFiles: ['Api/Precio.cs'] })], { cwd: r });
  assert.notStrictEqual(s.status, 0);
  assert.ok(!fs.existsSync(path.join(estado(h), 'adhoc', `${SID}.json`)));
});

// 🔴 Falla con: un camino corto que toca una pantalla y se abre sin maqueta sin decirlo antes de la firma: el freno la
//    pedía recién al commit, y anotarla obligaba a firmar de nuevo (T-1218). Lo dice la ventana (el resumen que firma
//    la persona) y la terminal; con la maqueta anotada, o sin pantalla en la lista, no lo dice.
test('T-1218 adhoc set: abrir sobre una pantalla sin maqueta lo avisa antes de la firma', (t) => {
  const r = repo(t);
  const h = home(t);
  const m = maqueta(r);
  const set = (o, hh = h) => cli(hh, ['adhoc', 'set', JSON.stringify({ reason: 'el combo muestra el nombre', datos: 'sin-cambio', ...o })], { ventana: true, cwd: r });
  const firmas = (hh) => require('../../../../scripts/lib/signature-log.js').firmas(estado(hh)).firmas.map((f) => f.renglon).filter((l) => l.name === 'adhoc-lane-signed');
  const ultima = (hh) => firmas(hh)[firmas(hh).length - 1].resumen;
  const sin = set({ allowedFiles: ['src/Combo.tsx'] });
  assert.strictEqual(sin.status, 0, sin.stderr);
  assert.match(ultima(h), /, pantalla sin maqueta, .*: «el combo/, 'la ventana lo dice, antes del motivo');
  assert.match(sin.stderr, /El motivo, entero: «el combo muestra el nombre»/);
  assert.match(sin.stderr, /src[\\/]Combo\.tsx/);
  assert.match(sin.stderr, /mockupApproved/, 'la terminal dice cómo sumarla a la misma firma');
  const h2 = home(t);
  const con = set({ allowedFiles: ['src/Combo.tsx'], mockup: m, mockupApproved: 'la aprobó Ana en el chat' }, h2);
  assert.strictEqual(con.status, 0, con.stderr);
  assert.doesNotMatch(ultima(h2), /sin maqueta/);
  assert.doesNotMatch(con.stderr, /toca una pantalla/);
  const h3 = home(t);
  const api = set({ allowedFiles: ['Api/Precio.cs'] }, h3);
  assert.strictEqual(api.status, 0, api.stderr);
  assert.doesNotMatch(ultima(h3), /sin maqueta/);
  assert.doesNotMatch(api.stderr, /toca una pantalla/);
  // ampliar una lista que ya tiene su maqueta anotada no lo vuelve a decir
  const otra = set({ allowedFiles: ['src/Combo.tsx'], maxFiles: 6 }, h2);
  assert.strictEqual(otra.status, 0, otra.stderr);
  assert.doesNotMatch(otra.stderr, /toca una pantalla/);
  // en un modo que no pide la maqueta no hay qué avisar; en uno que la pide, sí
  for (const [valor, avisa] of [[false, false], [true, true]]) {
    const h4 = home(t);
    carril(h4, { files: [], allowedFiles: [path.join(r, 'src', 'Combo.tsx')], cwd: r, ...enModo(valor) });
    const mas = set({ allowedFiles: ['src/Combo.tsx', 'src/Lista.tsx'] }, h4);
    assert.strictEqual(mas.status, 0, mas.stderr);
    assert.strictEqual(/toca una pantalla/.test(mas.stderr), avisa, mas.stderr);
  }
});

// 🔴 Falla con: la evidencia del propio arnés (`.advisors/`, `.tycon/`, `.engram/`) tomada por una pantalla. En un repo
//    que se llama FrontEnd todo archivo cuenta como del frente, y una captura sin seguimiento en `.advisors/dod-runtime/`
//    frenaba el guardar de un carril que sólo tocaba tipos (A72).
test('AdhocScreen_EvidenciaDelArnes_NoEsPantalla (A72)', (t) => {
  const r = repo(t, 'FrontEnd');
  const h = home(t);
  const tipos = escribir(r, 'src/types/deuda.d.ts', 'export type Deuda = { id: number };\n');
  escribir(r, '.advisors/dod-runtime/merge-critical-main-captures-20261026T192213Z/pantalla.png', PNG);
  // con espacios en el nombre, como las que nombra el sistema
  escribir(r, '.advisors/dod-runtime/Captura de pantalla 2026-11-27 a las 17.30.12.png', PNG);
  escribir(r, '.tycon/estado.json', '{}\n');
  escribir(r, '.engram/manifest.json', '{}\n');
  carril(h, { files: [tipos] });
  const v = revisar(leerCarril(h), [r]);
  assert.deepStrictEqual(v.pantallas.filter((p) => /\.(advisors|tycon|engram)\//.test(slashPath(p))), [], `tomó la evidencia por pantalla: ${v.pantallas.join(', ')}`);
  // y un archivo de pantalla de verdad en ese repo sigue contando
  escribir(r, 'src/components/Combo.tsx', '<p>hola</p>\n');
  assert.ok(revisar(leerCarril(h), [r]).pantallas.some((p) => slashPath(p).endsWith('Combo.tsx')));
});

// 🔴 Falla con: un archivo que nunca dibuja nada tomado por pantalla en un repo de pantallas: las declaraciones de tipos
//    (.d.ts), la configuración de TypeScript (tsconfig*.json) y la de las herramientas (*.config.js|ts). package.json sí
//    cuenta: cambiar una librería puede cambiar lo que se ve. Una .tsx sigue contando (A72, decisión del dueño).
test('AdhocScreen_TiposYConfiguracion_NoSonPantalla_PackageJsonSi (A72)', (t) => {
  const r = repo(t, 'FrontEnd');
  const h = home(t);
  const noPantallas = ['web/src/types/voz.d.ts', 'web/tsconfig.json', 'web/tsconfig.app.json', 'web/vite.config.ts', 'web/tailwind.config.js'];
  const fs_ = noPantallas.map((rel) => escribir(r, rel, '{}\n'));
  carril(h, { files: fs_ });
  for (const rel of noPantallas) {
    assert.ok(!revisar(leerCarril(h), [r]).pantallas.some((p) => slashPath(p).endsWith(rel)), `${rel} no es una pantalla`);
  }
  // lo que sigue contando en ese repo: package.json, una .tsx, y lo que no es tipo ni configuración de herramientas, o
  // vive en una carpeta de la aplicación
  const siguen = ['web/package.json', 'web/src/components/Combo.tsx', 'web/src/styles/app.css', 'web/public/logo.png', 'web/src/utils/fecha.ts',
    'web/.storybook/preview.ts', 'web/src/components/Combo.d.ts', 'web/src/navigation/menu.config.ts', 'app/tipos.d.ts', 'app/layout.config.ts'];
  carril(h, { files: [...fs_, ...siguen.map((rel) => escribir(r, rel, '{}\n'))] });
  const ps = revisar(leerCarril(h), [r]).pantallas;
  for (const rel of siguen) assert.ok(ps.some((p) => slashPath(p).endsWith(rel)), `${rel} sigue contando: ${ps.join(', ')}`);
});

// 🔴 Falla con: la carpeta del arnés reconocida sólo en la raíz. En un repo con varias aplicaciones, cada una tiene su
//    `.advisors/` (gestion/.advisors/dod-runtime/…) y su captura frenaba el guardar de un carril sin pantalla
//    (seguimiento de la A72). Una .tsx dentro de esas carpetas sigue contando.
test('AdhocScreen_EvidenciaDelArnesAnidada_NoEsPantalla (A72b)', (t) => {
  const r = repo(t, 'FrontEnd');
  const h = home(t);
  const tipos = escribir(r, 'gestion/src/types/deuda.d.ts', 'export type Deuda = { id: number };\n');
  const anidadas = ['gestion/.advisors/dod-runtime/merge-critical-main-captures-20261026T192213Z/01-pantalla.png',
    'gestion/.advisors/dod-runtime/Captura de pantalla 2026-11-27 a las 17.30.12.png', 'gestion/.tycon/estado.json',
    'apps/panel/.engram/manifest.json'];
  for (const rel of anidadas) escribir(r, rel, rel.endsWith('.png') ? PNG : '{}\n');
  carril(h, { files: [tipos] });
  const ps = revisar(leerCarril(h), [r]).pantallas;
  assert.deepStrictEqual(ps.filter((p) => /\.(advisors|tycon|engram)\//.test(slashPath(p))), [], `tomó la evidencia anidada por pantalla: ${ps.join(', ')}`);
  escribir(r, 'gestion/.tycon/Raro.tsx', '<p>hola</p>\n');
  // sólo esas tres carpetas, con su punto y entera: una que se les parece sigue contando
  const parecidas = ['gestion/.advisorsX/vista.ts', 'gestion/x.tycon/vista.ts', 'gestion/tycon/vista.ts', 'gestion/.engram-viejo/vista.ts'];
  for (const rel of parecidas) escribir(r, rel, 'export const v = 1;\n');
  const despues = revisar(leerCarril(h), [r]).pantallas;
  assert.ok(despues.some((p) => slashPath(p).endsWith('Raro.tsx')), 'una .tsx sigue contando');
  for (const rel of parecidas) assert.ok(despues.some((p) => slashPath(p).endsWith(rel)), `${rel} sigue contando: ${despues.join(', ')}`);
});
