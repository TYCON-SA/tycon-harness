'use strict';
// export-brands.test.js — las marcas que la tabla de reemplazos no puede tocar las declara la lista de denegación de la
// organización (`marcas`), no el núcleo. Sale de la auditoría del 3/12 de lo de TYCON en el núcleo público (T-410, 8.1):
// el exportador queda en el público y la lista de marcas va con los datos privados de la organización.
// stable-data: ninguna prueba depende del día ni crea commits.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EXPORT = path.join(__dirname, '..', 'publishing', 'export.js');
const ex = require(EXPORT);

const par = (real, texto = real) => ({ real, categoria: 'cliente', formas: [{ texto, anonimo: 'Acme' }] });
const tabla = (...pares) => ({ pares });
const errores = (fn) => { try { fn(); return ''; } catch (e) { return String(e.message); } };

test('T1 Tabla_LasMarcasLasDiceLaLista @T-410 — con «acme» declarada, un real o una forma «Acme» no se reemplaza; sin lista, sí', () => {
  const msg = errores(() => ex.validarTabla(tabla(par('ACME')), 'tabla.json', ['cliente'], ['acme']));
  assert.match(msg, /ACME: es una marca/);
  assert.match(errores(() => ex.validarTabla(tabla(par('Otro', 'acme')), 'tabla.json', ['cliente'], ['acme'])), /la forma «acme» es una marca/);
  assert.strictEqual(errores(() => ex.validarTabla(tabla(par('Acme Corp', 'Acme Corp')), 'tabla.json', ['cliente'], [])), '', 'sin marcas declaradas no se rechaza nada por marca');
  assert.strictEqual(errores(() => ex.validarTabla(tabla(par('Acme Corp', 'Acme Corp')), 'tabla.json', ['cliente'])), '', 'y sin el argumento, tampoco');
});

test('T2 Denegados_LeeLasMarcas @T-410 — la lista de denegación declara sus marcas en «marcas»; sin la clave, ninguna', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marcas-'));
  const con = path.join(dir, 'con.json');
  fs.writeFileSync(con, JSON.stringify({ terminos: [{ patron: 'Cliente Uno', categoria: 'cliente' }], marcas: [' ACME ', 'Otra'] }));
  assert.deepStrictEqual(ex.cargarDenegados(con).marcas, ['acme', 'otra']);
  const sin = path.join(dir, 'sin.json');
  fs.writeFileSync(sin, JSON.stringify({ terminos: [{ patron: 'Cliente Uno', categoria: 'cliente' }] }));
  assert.deepStrictEqual(ex.cargarDenegados(sin).marcas, []);
});

test('T3 Nucleo_NoNombraMarcas @T-410 — el exportador no trae escrita la lista de marcas de una organización', () => {
  const src = fs.readFileSync(EXPORT, 'utf8');
  assert.doesNotMatch(src, /const MARCAS\b/);
  assert.doesNotMatch(src, /\['tycon',\s*'bizuit'\]/i);
  assert.doesNotMatch(src, /TYCON y Bizuit no se reemplazan/);
});
