'use strict';
/**
 * run-status-comment-screens.test.js — T-522: el pedido de un cambio de interfaz muestra la pantalla antes y después.
 *
 * Quien aprueba el pedido de un cambio de pantalla hoy ve los pasos y los criterios, pero no la pantalla: para verla
 * tiene que bajar la rama y levantarla. El comentario vivo de la ejecución (T-521) suma una sección «Pantalla: antes y
 * después», una fila por pantalla, con la imagen de `main` y la de la rama una al lado de la otra.
 *
 * Mide el texto (run-status-comment.js `build`, con `screens`):
 *   - cada pantalla sale con su imagen de antes y de después;
 *   - lo que falta no se calla: «antes: no medido (motivo)», y una pantalla nueva dice «pantalla nueva», no un hueco;
 *   - sin pantallas (cambio sin interfaz) no aparece la sección, y el texto no cambia respecto de T-521;
 *   - una dirección que no es https no se dibuja (una imagen se carga sola al abrir el pedido);
 *   - el texto de cada pantalla no rompe la tabla;
 *   - con muchas pantallas, el tope del comentario se respeta y dice cuántas no entraron;
 *   - cambiar una imagen cambia la huella (el escritor vuelve a escribir).
 *
 * Lo que sigue pendiente (las pruebas `todo` de abajo): sacar la captura de `main` en la ejecución y darle a cada
 * imagen una dirección que la plataforma del pedido pueda mostrar. Las dos tocan la capa de plataforma o el portón de
 * navegador; el diseño está en la cabecera de run-status-comment.js.
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const SCRIPTS = path.resolve(__dirname, '..');
const C = require(path.join(SCRIPTS, 'lib', 'run-status-comment.js'));

const AHORA = '2026-12-05T15:00:00Z';
const BASE = { key: '9.9-20261205', storyId: '9.9', steps: [{ text: '✓ Implementar' }], now: AHORA };
const IMG = (n) => `https://example.test/capturas/${n}.png`;

test('T1 cada pantalla sale con su imagen de antes y de después @T-522', () => {
  const { text } = C.build({ ...BASE, screens: [
    { name: 'Listado de pedidos', before: { url: IMG('a1') }, after: { url: IMG('d1') } },
    { name: 'Detalle', before: { url: IMG('a2') }, after: { url: IMG('d2') } },
  ] });
  assert.match(text, /\*\*Pantalla: antes y después\*\*/);
  assert.match(text, /\| Pantalla \| Antes \| Después \|/);
  assert.ok(text.includes(`| Listado de pedidos | ![antes: Listado de pedidos](${IMG('a1')}) | ![después: Listado de pedidos](${IMG('d1')}) |`), text);
  assert.ok(text.includes(`| Detalle | ![antes: Detalle](${IMG('a2')}) | ![después: Detalle](${IMG('d2')}) |`), text);
});

test('T2 lo que falta se dice, y una pantalla nueva no es un hueco @T-522', () => {
  const { text } = C.build({ ...BASE, screens: [
    { name: 'Alta', before: { isNew: true }, after: { url: IMG('d1') } },
    { name: 'Baja', before: { unmeasured: 'main no levantó' }, after: { unmeasured: 'el portón no sacó captura' } },
    { name: 'Otra', before: null, after: undefined },
  ] });
  assert.ok(text.includes('| Alta | pantalla nueva |'), text);
  assert.ok(text.includes('| Baja | no medido (main no levantó) | no medido (el portón no sacó captura) |'), text);
  assert.ok(text.includes('| Otra | no medido | no medido |'), text);
});

test('T3 sin pantallas no hay sección, y el texto es el de siempre @T-522', () => {
  const sin = C.build({ ...BASE });
  const vacio = C.build({ ...BASE, screens: [] });
  assert.doesNotMatch(sin.text, /Pantalla/);
  assert.strictEqual(vacio.hash, sin.hash);
});

test('T4 una dirección que no es https no se dibuja @T-522', () => {
  const { text } = C.build({ ...BASE, screens: [
    { name: 'X', before: { url: 'http://interno/a.png' }, after: { url: 'javascript:alert(1)' } },
  ] });
  assert.doesNotMatch(text, /!\[/);
  assert.ok(text.includes('| X | no medido (la dirección de la imagen no es https) | no medido (la dirección de la imagen no es https) |'), text);
});

test('T5 el nombre de una pantalla no rompe la tabla @T-522', () => {
  const { text } = C.build({ ...BASE, screens: [
    { name: 'a | b ] (c)\nd', before: { url: IMG('a') }, after: { url: IMG('d') } },
  ] });
  const fila = text.split('\n').find((l) => l.includes(IMG('a')));
  assert.ok(fila, text);
  // cuatro barras sin escapar: tres celdas
  assert.strictEqual((fila.match(/(?<!\\)\|/g) || []).length, 4, fila);
  assert.doesNotMatch(fila, /!\[[^\]]*\][^(]/, 'el texto alternativo no cierra el corchete antes de tiempo');
});

test('T6 con muchas pantallas se respeta el tope y se dice cuántas no entraron @T-522', () => {
  const muchas = Array.from({ length: 2000 }, (_, i) => ({ name: `Pantalla ${i}`, before: { url: IMG(`a${i}-${'x'.repeat(20)}`) }, after: { url: IMG(`d${i}-${'x'.repeat(20)}`) } }));
  const { text } = C.build({ ...BASE, screens: muchas });
  assert.ok(text.length <= C.TOPE + 200, `largo ${text.length}`);
  assert.match(text, /\(\d+ pantallas más, sin mostrar por tamaño\)/);
  assert.match(text, /\| Pantalla 0 \|/, 'las primeras sí van');
});

test('T7 cambiar una imagen cambia la huella @T-522', () => {
  const a = C.build({ ...BASE, screens: [{ name: 'X', before: { url: IMG('a') }, after: { url: IMG('d1') } }] });
  const b = C.build({ ...BASE, screens: [{ name: 'X', before: { url: IMG('a') }, after: { url: IMG('d2') } }] });
  assert.notStrictEqual(a.hash, b.hash);
});

// ── lo que sigue (diseño en la cabecera de run-status-comment.js) ──────────────────────────────────────────
test('T8 la ejecución saca la captura de main de cada pantalla que captura la rama @T-522', { todo: 'portón de navegador contra main' }, () => {});
test('T9 el escritor le pide a la plataforma del pedido una dirección para cada imagen @T-522', { todo: 'operación de la capa de plataforma (firma del dueño)' }, () => {});
