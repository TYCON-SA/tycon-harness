'use strict';
// runs-retry-503.test.js — un 503 a los textos de una ejecución: el navegador dice lo que contestó el sitio y lo vuelve a
// pedir solo cuando el sitio dice cuándo.
//
// 🔴 Falla con: «no se pudo abrir el cambio: el sitio contestó 503» en vez del texto que manda el sitio («hay muchos
// cambios de ejecuciones bajándose ahora: probá de nuevo en un rato»), y sin volver a pedirlo aunque el sitio diga en
// cuántos segundos (Retry-After). Corre el guion del navegador de Ejecuciones con un documento mínimo y un fetch falso.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const runs = require(path.join(__dirname, '..', 'nightly', 'dashboard', 'runs.js'));
const OCUPADO = 'hay muchos cambios de ejecuciones bajándose ahora: probá de nuevo en un rato';

// una respuesta como la de fetch: estado, cabeceras y cuerpo
function respuesta(status, cuerpo, cabeceras = {}) {
  const h = Object.fromEntries(Object.entries(cabeceras).map(([k, v]) => [k.toLowerCase(), v]));
  return { ok: status === 200, status, headers: { get: (k) => (Object.prototype.hasOwnProperty.call(h, k.toLowerCase()) ? h[k.toLowerCase()] : null) },
    text: async () => (typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)), json: async () => (typeof cuerpo === 'string' ? JSON.parse(cuerpo) : cuerpo) };
}

// corre el guion con la lista de una ejecución; `contestar(url)` da la respuesta de cada pedido después de la lista
async function cliente(contestar) {
  const nodos = {};
  const el = () => ({ innerHTML: '', textContent: '', hidden: false, dataset: {}, style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, getAttribute: () => null, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], appendChild() {} });
  nodos['fuente-corridas'] = { dataset: { api: '/api/corridas' } };
  const documento = { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], body: el(), createElement: el, getElementById: (id) => (nodos[id] = nodos[id] || el()) };
  const relojes = [];
  const w = { location: { search: '', hash: '', reload() {} } };
  w.window = w; w.parent = w;
  const pedidos = [];
  const lista = { generado: 'x', corridas: [{ id: 'a1', story: '1.1' }] };
  const fetchFalso = async (url) => { pedidos.push(url); return url === '/api/corridas' ? respuesta(200, lista) : contestar(url); };
  const ctx = { window: w, document: documento, location: w.location, fetch: fetchFalso, setTimeout: (fn, ms) => { relojes.push({ fn, ms }); return relojes.length; }, console: { error() {}, log() {} } };
  new Function(...Object.keys(ctx), runs.CLIENTE)(...Object.values(ctx));
  for (let i = 0; i < 20 && !w.__fuente; i++) await new Promise((r) => setImmediate(r));
  return { w, pedidos, relojes };
}

test('R1 Textos503_DiceLoDelSitio — el texto del sitio y en cuántos segundos volver a pedir', async () => {
  const { w } = await cliente(() => respuesta(503, OCUPADO, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '30' }));
  assert.ok(w.__fuente && typeof w.__fuente.texto === 'function', 'la fuente de la red, a la vista de la prueba');
  const err = await w.__fuente.texto('cz', 0).then(() => null, (e) => e);
  assert.ok(err, 'el 503 es una falla');
  assert.strictEqual(err.message, OCUPADO, 'lo que contestó el sitio, no «el sitio contestó 503»');
  assert.strictEqual(err.reintentarEn, 30);
  // sin texto (o con una página entera) dice el estado, como antes
  const { w: w2 } = await cliente(() => respuesta(503, '', { 'Retry-After': '10' }));
  const e2 = await w2.__fuente.texto('cz', 0).then(() => null, (e) => e);
  assert.match(e2.message, /503/);
  assert.strictEqual(e2.reintentarEn, 10);
  const { w: w3 } = await cliente(() => respuesta(500, '<html>…</html>', { 'Content-Type': 'text/html' }));
  const e3 = await w3.__fuente.texto('cz', 0).then(() => null, (e) => e);
  assert.match(e3.message, /500/);
  assert.strictEqual(e3.reintentarEn, 0, 'sólo un 503 con Retry-After se vuelve a pedir');
});

test('R2 Textos503_LoVuelveAPedirSolo — dice que lo vuelve a pedir, y lo pide; hasta cinco veces', async () => {
  const { w, relojes } = await cliente(() => respuesta(503, OCUPADO, { 'Content-Type': 'text/plain', 'Retry-After': '30' }));
  assert.strictEqual(typeof w.__alFallarElTexto, 'function');
  const caja = { innerHTML: '' };
  let repetidos = 0;
  const err = Object.assign(new Error(OCUPADO), { reintentarEn: 30 });
  w.__alFallarElTexto(caja, err, () => { repetidos++; }, 0);
  assert.match(caja.innerHTML, /hay muchos cambios de ejecuciones bajándose ahora/);
  assert.match(caja.innerHTML, /lo vuelvo a pedir solo en 30 s/);
  assert.strictEqual(relojes.length, 1);
  assert.strictEqual(relojes[0].ms, 30000);
  relojes[0].fn();
  assert.strictEqual(repetidos, 1, 'y lo pide');
  // a la quinta, ya no: dice lo del sitio y no promete volver
  const caja5 = { innerHTML: '' };
  w.__alFallarElTexto(caja5, err, () => { repetidos++; }, 5);
  assert.doesNotMatch(caja5.innerHTML, /lo vuelvo a pedir/);
  assert.strictEqual(relojes.length, 1);
  // los dos lugares que muestran los cambios usan lo mismo
  assert.strictEqual((runs.CLIENTE.match(/alFallarElCambio\(det, caja, err, pintar(Git|Cambio)\)/g) || []).length, 2);
  assert.strictEqual((runs.CLIENTE.match(/ {4}alPintarElCambio\(det, esReintento\);/g) || []).length, 2);
});

test('R3 Cambio503_LosIntentos — el reintento pinta el cambio de nuevo; cerrado, no pide ni suma; abrirlo reinicia la cuenta y no deja dos relojes', async () => {
  const { w, relojes } = await cliente(() => respuesta(503, OCUPADO, { 'Content-Type': 'text/plain', 'Retry-After': '30' }));
  const err = Object.assign(new Error(OCUPADO), { reintentarEn: 30 });
  const det = { dataset: {}, open: true, isConnected: true };
  const caja = { innerHTML: '' };
  const pintadas = [];
  const pintar = (d, esReintento) => { pintadas.push(esReintento === true); w.__alPintarElCambio(d, esReintento); };
  // la persona lo abre y falla: un reloj
  pintar(det); w.__alFallarElCambio(det, caja, err, pintar);
  assert.strictEqual(relojes.length, 1);
  assert.strictEqual(det.dataset.intentos, '0');
  // el reloj vuelve a pintarlo como reintento, y suma un intento
  relojes[0].fn();
  assert.deepStrictEqual(pintadas, [false, true]);
  assert.strictEqual(det.dataset.intentos, '1');
  // falla de nuevo y la persona lo cierra: el reloj no pide ni suma
  w.__alFallarElCambio(det, caja, err, pintar);
  det.open = false;
  relojes[1].fn();
  assert.deepStrictEqual(pintadas, [false, true], 'cerrado, no se vuelve a pedir');
  assert.strictEqual(det.dataset.intentos, '1');
  // abrirlo de nuevo: la cuenta vuelve a cero
  det.open = true; pintar(det);
  assert.strictEqual(det.dataset.intentos, '0');
  // cerrar y reabrir con un reloj pendiente: el viejo se cancela (no quedan dos)
  w.__alFallarElCambio(det, caja, err, pintar);
  const pendiente = det._reloj;
  assert.ok(pendiente, 'un reloj pendiente');
  pintar(det);
  assert.strictEqual(det._reloj, null, 'el reloj viejo se cancela al volver a pintarlo');
});
