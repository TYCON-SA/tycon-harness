'use strict';
// site-source-moment.test.js — cada fuente dice el momento en que se generó su dato, en la hora de quien mira.
//
// 🔴 Falla con: el mismo tablero con dos fechas. Una fuente tomaba el día del nombre de su archivo, otra el día UTC de
// un instante, y las fichas cortaban el instante a sus diez primeros caracteres: generado a la noche en una zona al
// oeste de UTC, el dato salía «de mañana». Manda el momento en que se generó (lo que la foto trae como `generado`,
// `generated_at` o `ts`), dicho en la hora de quien mira; una foto que no lo trae dice su día, con el formato del sitio.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const H = require('./lib/site-harness.js');
const sources = require(path.join(H.SITE, 'sources.js'));
const views = require(path.join(H.SITE, 'views.js'));
const W = require(path.join(H.SITE, 'when.js'));
const C = require(path.join(H.SITE, 'tabs', 'cards.js'));

const HOY = '2026-10-15';
const T0 = Date.parse(`${HOY}T12:00:00Z`);
const NOCHE = `${HOY}T02:00:00.000Z`; // en Buenos Aires, el 14 a las 23:00

function conClon(fn) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'site-momento-'));
  const clon = path.join(raiz, 'operaciones');
  const escribir = (rel, c) => { fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true }); fs.writeFileSync(path.join(clon, rel), typeof c === 'string' ? c : JSON.stringify(c)); };
  try {
    for (const [rel, c] of Object.entries(H.archivosDeOperaciones())) escribir(rel, c);
    return fn(clon, escribir);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
}

test('F1 Fuente_ConSuMomento — el banco generado a la noche lleva su momento, y Arnés lo dice como <time>', () => conClon((clon, escribir) => {
  // la foto del banco de prueba, generada a la noche
  const rel = `.dashboard/controls-bench/banco-${HOY}.json`;
  const original = H.archivosDeOperaciones()[rel];
  escribir(rel, { ...(typeof original === 'string' ? JSON.parse(original) : original), ts: '2026-10-15T02:00:00Z' });
  const m = sources.construirDesdeClon(clon, { ahora: T0, log: () => {} });
  assert.strictEqual(m.banco.momento, NOCHE, 'la fuente del banco lleva el momento en que se generó');
  const banco = m.sources.lista.find((s) => s.id === 'banco');
  assert.ok(banco && banco.estado === 'medido', 'el banco, al día');
  assert.strictEqual(banco.momento, NOCHE, 'la lista de fuentes también');
  const linea = views.filasArnes(m, { ahora: T0 }).find((l) => l.clave === 'fuente:banco');
  assert.ok(linea, 'la línea del banco en Arnés');
  assert.strictEqual(W.conMomentos(linea.texto), `al día (del ${W.momento(NOCHE, { forma: 'fecha' })})`);
}));

test('F2 Fuente_SinMomento_DiceSuDia — con el formato del sitio, sin pasarlo de zona', () => conClon((clon) => {
  const m = sources.construirDesdeClon(clon, { ahora: T0, log: () => {} });
  const dep = m.sources.lista.find((s) => s.id === 'dependencias');
  assert.ok(dep && dep.estado === 'medido', 'dependencias, al día');
  assert.strictEqual(dep.momento || null, null, 'la foto de dependencias no trae su momento');
  const linea = views.filasArnes(m, { ahora: T0 }).find((l) => l.clave === 'fuente:dependencias');
  assert.strictEqual(linea.texto, 'al día (del 15 oct 2026)');
  assert.strictEqual(views.filasArnes(m, { ahora: T0, idioma: 'en' }).find((l) => l.clave === 'fuente:dependencias').texto, 'up to date (from Oct 15, 2026)');
}));

// 🔴 Falla con: la marca del momento cruda en la respuesta JSON de Inicio, que no pasa por layout()
test('F4 InicioJson_SinMarcas — cada momento como su texto en UTC', () => conClon((clon, escribir) => {
  const rel = `.dashboard/controls-bench/banco-${HOY}.json`;
  const original = H.archivosDeOperaciones()[rel];
  // el banco viejo: Inicio dice desde cuándo, con su momento
  escribir(rel, { ...(typeof original === 'string' ? JSON.parse(original) : original), ts: '2026-10-15T02:00:00Z' });
  const m = sources.construirDesdeClon(clon, { ahora: T0 + 30 * 86400000, log: () => {} });
  const json = JSON.stringify(views.inicioJson({ quien: { rol: 'maintainer' }, modelo: m, ahora: T0 + 30 * 86400000, idioma: 'es' }));
  assert.doesNotMatch(json, /\\u0001|\u0001/, 'ninguna marca cruda en el JSON');
  assert.strictEqual(W.sinMarcas(`del ${W.marca(NOCHE, 'fecha')}`), 'del 2026-10-15 UTC');
  assert.deepStrictEqual(W.sinMarcas({ a: [`x ${W.marca(NOCHE, 'hora')}`], n: 3 }), { a: ['x 02:00 UTC'], n: 3 });
  // una marca con un instante que no se lee (puede venir dentro de un título): se borra, nunca rompe la respuesta
  assert.strictEqual(W.sinMarcas('x \u0001zz|fecha\u0001'), 'x ');
}));

// 🔴 Falla con: la ficha de Inicio «de la noche del 15» y la lista de abajo «del 14» para quien mira desde el oeste de UTC
test('F5 Inicio_LaFichaLlevaElMomento — la fila de suites nuevas en rojo, con el momento de su foto', () => conClon((clon, escribir) => {
  const rel = `.dashboard/controls-bench/suites-${HOY}.json`;
  const original = H.archivosDeOperaciones()[rel];
  escribir(rel, { ...(typeof original === 'string' ? JSON.parse(original) : original), ts: '2026-10-15T02:00:00Z' });
  const m = sources.construirDesdeClon(clon, { ahora: T0, log: () => {} });
  const filas = views.inicioJson({ quien: { rol: 'maintainer' }, modelo: m, ahora: T0, idioma: 'es' }).filas;
  const fila = filas.find((f) => f.clave === 'suites_rojas_nuevas');
  assert.ok(fila && fila.estado === 'medido', 'la fila de suites nuevas en rojo');
  assert.strictEqual(fila.momento, NOCHE);
}));

test('F3 Ficha_ConElInstante_NoLoCorta — la ficha guarda el momento y lo dice en la hora de quien mira', () => {
  const def = { id: 'x', pregunta: 'p', pestana: 'ejecuciones', formato: 'pct' };
  const f = C.proyectar(def, { valor: null, motivo: 'sin_datos', fecha: NOCHE }, {});
  assert.strictEqual(f.momento, NOCHE, 'la ficha no corta el instante');
  const html = W.conMomentos(C.tile(f, 'es'));
  assert.ok(html.includes(`fuente del ${W.momento(NOCHE, { forma: 'fecha' })}`), html);
  // una métrica con un día solo dice ese día, con el formato del sitio
  const g = C.proyectar(def, { valor: null, motivo: 'sin_datos', fecha: HOY }, {});
  assert.ok(C.tile(g, 'es').includes('fuente del 15 oct 2026'));
});
