'use strict';
/**
 * trash-folder.test.js — una carpeta va a la Papelera del sistema sin perder nada (scripts/lib/trash-folder.js, T-1905).
 *
 * Cada caso arma su casa de prueba en la carpeta temporal y pide la Papelera de cada sistema por su nombre: no depende
 * de en qué sistema corre la prueba (salvo el mover, que es siempre en el mismo disco). Sin red.
 *
 * Correr: node --test scripts/tests/trash-folder.test.js
 *
 * stable-data: la hora va fija en cada llamada (`now`); ninguna aserción mira el reloj de la máquina.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { trash, trashDir } = require(path.join(__dirname, '..', 'lib', 'trash-folder.js'));

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trash-folder-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const NOW = Date.parse('2026-12-21T15:00:00.000Z');
let n = 0;

/** Una casa nueva y una carpeta de trabajo con un archivo y algo que git ignoraría. */
function lugar() {
  const base = path.join(tmp, `l${++n}`);
  const home = path.join(base, 'home');
  const dir = path.join(base, 'repos', 'producto--wt-x');
  fs.mkdirSync(path.join(dir, '.advisors'), { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  fs.writeFileSync(path.join(dir, '.advisors', 'e.md'), 'evidencia\n');
  return { base, home, dir };
}

test('T-1905 Papelera_Mac_MueveEntera @ficha-T-1905 — en macOS va a ~/.Trash con todo lo de adentro', () => {
  const L = lugar();
  const r = trash(L.dir, { home: L.home, platform: 'darwin', now: NOW });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.dest, path.join(L.home, '.Trash', 'producto--wt-x'));
  assert.ok(!fs.existsSync(L.dir));
  assert.strictEqual(fs.readFileSync(path.join(r.dest, '.advisors', 'e.md'), 'utf8'), 'evidencia\n');
});

test('T-1905 Papelera_Linux_ConSuFichaDeRestaurar @ficha-T-1905 — en Linux va a la Papelera de freedesktop con su .trashinfo', () => {
  const L = lugar();
  const xdg = path.join(L.home, 'datos');
  const r = trash(L.dir, { home: L.home, platform: 'linux', env: { XDG_DATA_HOME: xdg }, now: NOW });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.dest, path.join(xdg, 'Trash', 'files', 'producto--wt-x'));
  const info = fs.readFileSync(path.join(xdg, 'Trash', 'info', 'producto--wt-x.trashinfo'), 'utf8');
  assert.match(info, /^\[Trash Info\]\nPath=.*producto--wt-x\nDeletionDate=2026-12-21T15:00:00\n$/);
  // sin XDG_DATA_HOME, la de fábrica
  assert.strictEqual(trashDir({ home: L.home, platform: 'linux', env: {} }).files, path.join(L.home, '.local', 'share', 'Trash', 'files'));
});

test('T-1905 Papelera_Windows_EnLaCarpetaDelEstado @ficha-T-1905 — en Windows va a la carpeta papelera del estado del arnés', () => {
  const L = lugar();
  const sdir = path.join(L.home, 'estado');
  const r = trash(L.dir, { home: L.home, platform: 'win32', stateDir: sdir, now: NOW });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.dest, path.join(sdir, 'papelera', 'producto--wt-x'));
});

test('T-1905 Papelera_NombreRepetido_NoPisa @ficha-T-1905 — si ya hay una con el mismo nombre, la nueva lleva la hora y la vieja queda', () => {
  const L = lugar();
  fs.mkdirSync(path.join(L.home, '.Trash', 'producto--wt-x'), { recursive: true });
  fs.writeFileSync(path.join(L.home, '.Trash', 'producto--wt-x', 'vieja.txt'), 'v\n');
  const r = trash(L.dir, { home: L.home, platform: 'darwin', now: NOW });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(path.basename(r.dest), 'producto--wt-x-20261221T150000');
  assert.ok(fs.existsSync(path.join(L.home, '.Trash', 'producto--wt-x', 'vieja.txt')), 'pisó la que ya estaba en la Papelera');
});

test('T-1905 Papelera_NuncaLaCasaNiLaRaiz @ficha-T-1905 — la casa, una carpeta que la contiene, la raíz o una que no está: no mueve nada y dice por qué', () => {
  const L = lugar();
  assert.match(trash(L.home, { home: L.home, platform: 'darwin' }).why, /no muevo la casa/);
  assert.match(trash(L.base, { home: L.home, platform: 'darwin' }).why, /no muevo la casa/);
  assert.match(trash(path.parse(L.base).root, { home: L.home, platform: 'darwin' }).why, /no muevo la raíz|no muevo la casa/);
  assert.match(trash(path.join(L.base, 'no-esta'), { home: L.home, platform: 'darwin' }).why, /ya no está/);
  assert.ok(fs.existsSync(L.home) && fs.existsSync(L.dir));
});
