'use strict';
/**
 * harness-state-json.test.js — `readJson` de `scripts/setup/harness/state.js`, el lector de datos común del arnés.
 *
 * 🔴 Rojo si: tira con un archivo que no está o está roto, si no devuelve el respaldo pedido, o si toma por falla un
 *    contenido válido que es falso (`null`, `0`, `false`).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readJson } = require('../setup/harness/state.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'state-json-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const put = (name, text) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };

test('ReadJson_Valid_ReturnsContent — lo que dice el archivo, también si es un valor falso', () => {
  assert.deepStrictEqual(readJson(put('ok.json', '{"a":[1,"ñ"]}')), { a: [1, 'ñ'] });
  for (const v of [null, 0, false, '']) assert.strictEqual(readJson(put('falso.json', JSON.stringify(v)), 'respaldo'), v);
});

test('ReadJson_MissingOrBroken_ReturnsFallback — sin archivo, roto, vacío o una carpeta: el respaldo, y null si no se pide otro', () => {
  const fallback = {};
  for (const f of [path.join(dir, 'no-esta.json'), put('roto.json', '{"a":'), put('vacio.json', ''), dir]) {
    assert.strictEqual(readJson(f), null);
    assert.strictEqual(readJson(f, fallback), fallback);
  }
});
