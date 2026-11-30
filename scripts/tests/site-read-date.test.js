'use strict';
// site-read-date.test.js — una fuente sin momento de generación dice cuándo la leyó el sitio, no «de la noche del».
//
// 🔴 Falla con: en Inicio, los datos declarados por vencer «de la noche del 15 oct 2026» y las máquinas sin confirmar
// (sin la hora de lectura del sitio) igual: ese día es el día en que el sitio leyó el archivo o el buzón, no el de una
// noche. Esas dos fuentes no traen el momento en que se generó su dato: dicen «leído …», con la hora en que el sitio lo
// leyó o, sin ella, «leído el <día>», con el formato del sitio.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const H = require('./lib/site-harness.js');
const sources = require(path.join(H.SITE, 'sources.js'));
const views = require(path.join(H.SITE, 'views.js'));
const W = require(path.join(H.SITE, 'when.js'));

const HOY = '2026-10-15';
const T0 = Date.parse(`${HOY}T12:00:00Z`);

function modelo() {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'site-leido-'));
  const clon = path.join(raiz, 'operaciones');
  try {
    for (const [rel, c] of Object.entries(H.archivosDeOperaciones())) {
      fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true });
      fs.writeFileSync(path.join(clon, rel), typeof c === 'string' ? c : JSON.stringify(c));
    }
    return sources.construirDesdeClon(clon, { ahora: T0, log: () => {} });
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
}

test('L1 Declarados_DicenCuandoSeLeyeron — con la hora de lectura del sitio, nunca «de la noche del»', () => {
  const m = modelo();
  assert.ok(m.declarados && m.declarados.estado === 'medido', 'los datos declarados, leídos');
  const fila = views.inicioJson({ quien: { rol: 'maintainer' }, modelo: m, ahora: T0, idioma: 'es' }).filas.find((f) => f.clave === 'declarados_por_vencer');
  assert.ok(fila && fila.estado === 'medido');
  assert.strictEqual(fila.leido, m.generado, 'el momento en que el sitio los leyó');
  assert.ok(!fila.fecha, 'sin el día, que se leía como «de la noche del»');
});

test('L2 SinHoraDeLectura_LeidoElDia — sin la hora del sitio, «leído el <día>» con el formato del sitio', () => {
  const m = { ...modelo(), generado: undefined };
  const filas = views.inicioJson({ quien: { rol: 'maintainer' }, modelo: m, ahora: T0, idioma: 'es' }).filas;
  const dec = filas.find((f) => f.clave === 'declarados_por_vencer');
  assert.strictEqual(dec.leidoDia, m.declarados.fecha);
  const html = W.conMomentos(views.paginaInicio({ modelo: m, quien: { rol: 'maintainer' }, ahora: T0, idioma: 'es' }));
  assert.ok(html.includes('leído el 15 oct 2026'), 'la ficha dice «leído el 15 oct 2026»');
  // en inglés
  const en = W.conMomentos(views.paginaInicio({ modelo: m, quien: { rol: 'maintainer' }, ahora: T0, idioma: 'en' }));
  assert.ok(en.includes('read on Oct 15, 2026'), 'y en inglés');
  // las máquinas sin confirmar (el buzón, leído el 15) tampoco dicen «de la noche del»
  const conBuzon = { ...m, corridas: { estado: 'medido', codigo: null, fecha: HOY, lista: [] }, maquinasSinConfirmar: 2 };
  const maq = views.inicioJson({ quien: { rol: 'maintainer' }, modelo: conBuzon, ahora: T0, idioma: 'es' }).filas.find((f) => f.clave === 'maquinas_sin_confirmar');
  assert.ok(maq && maq.estado === 'medido', JSON.stringify(maq));
  assert.ok(!maq.fecha, 'sin «de la noche del»');
  assert.strictEqual(maq.leidoDia, HOY);
});

test('L3 LecturaVieja_ConElDia — «leído» lleva el día cuando la lectura no es de las últimas horas', () => {
  const m = modelo();
  const reciente = views.inicioJson({ quien: { rol: 'maintainer' }, modelo: { ...m, generado: T0 - 3600000 }, ahora: T0, idioma: 'es' }).filas.find((f) => f.clave === 'declarados_por_vencer');
  assert.ok(!reciente.leidoConDia, 'de hace una hora: la hora sola');
  const vieja = views.inicioJson({ quien: { rol: 'maintainer' }, modelo: { ...m, generado: T0 - 30 * 3600000 }, ahora: T0, idioma: 'es' }).filas.find((f) => f.clave === 'declarados_por_vencer');
  assert.strictEqual(vieja.leidoConDia, true, 'de hace 30 horas: con el día');
  const html = views.paginaInicio({ modelo: { ...m, generado: T0 - 30 * 3600000 }, quien: { rol: 'maintainer' }, ahora: T0, idioma: 'es' });
  assert.match(html, /leído <time[^>]*data-forma="fechaHora"/, 'la ficha lleva la fecha y la hora');
});

// A270 — la ficha de máquinas dice cuándo se leyó el buzón, no cuándo se armó el modelo.
// 🔴 Falla con: «leído <ahora>» sobre una lectura del buzón de hace 30 horas (la bajada falló o se salteó).
test('L4 Maquinas_LeidoDelBuzon_NoDelArmado — la hora de la lectura del buzón, con el día si es vieja', () => {
  const m = modelo();
  const leido = T0 - 30 * 3600000;
  const conBuzon = { ...m, generado: T0, corridas: { estado: 'medido', codigo: null, fecha: '2026-10-14', leido, lista: [] }, maquinasSinConfirmar: 1 };
  const maq = views.inicioJson({ quien: { rol: 'maintainer' }, modelo: conBuzon, ahora: T0, idioma: 'es' }).filas.find((f) => f.clave === 'maquinas_sin_confirmar');
  assert.ok(maq && maq.estado === 'medido', JSON.stringify(maq));
  assert.strictEqual(maq.leido, leido, 'el momento de la lectura del buzón');
  assert.strictEqual(maq.leidoConDia, true, 'de hace 30 horas: con el día');
  // los declarados, que se leen en cada armado, siguen con el momento del modelo
  const dec = views.inicioJson({ quien: { rol: 'maintainer' }, modelo: conBuzon, ahora: T0, idioma: 'es' }).filas.find((f) => f.clave === 'declarados_por_vencer');
  assert.strictEqual(dec.leido, T0);
});

// 🔴 Falla con: una lectura del buzón que no guardó su momento (de antes de que lo guardara) diciendo «leído <ahora>»,
// con el momento del último armado del modelo. Sin ese momento la ficha no sabe la hora: dice el día de la lectura,
// «leído el <día>», y sin día no dice cuándo. Los declarados, que se leen en cada armado, siguen con el del modelo.
test('L5 Maquinas_LecturaSinMomento_NoDiceAhora — sin la hora de la lectura del buzón, su día; nunca la del armado', () => {
  const m = modelo();
  const vieja = '2026-10-13';
  const sinMomento = { ...m, generado: T0, corridas: { estado: 'medido', codigo: null, fecha: vieja, lista: [] }, maquinasSinConfirmar: 1 };
  const filas = views.inicioJson({ quien: { rol: 'maintainer' }, modelo: sinMomento, ahora: T0, idioma: 'es' }).filas;
  const maq = filas.find((f) => f.clave === 'maquinas_sin_confirmar');
  assert.ok(maq && maq.estado === 'medido', JSON.stringify(maq));
  assert.ok(!Number.isFinite(maq.leido), `sin la hora del armado del modelo: ${JSON.stringify(maq)}`);
  assert.strictEqual(maq.leidoDia, vieja, 'el día de esa lectura');
  const html = W.conMomentos(views.paginaInicio({ modelo: sinMomento, quien: { rol: 'maintainer' }, ahora: T0, idioma: 'es' }));
  assert.ok(html.includes('leído el 13 oct 2026'), 'la ficha dice «leído el 13 oct 2026»');
  // sin día tampoco: la ficha no dice cuándo, nunca «ahora»
  const sinDia = views.inicioJson({ quien: { rol: 'maintainer' }, modelo: { ...sinMomento, corridas: { estado: 'medido', codigo: null, lista: [] } }, ahora: T0, idioma: 'es' }).filas.find((f) => f.clave === 'maquinas_sin_confirmar');
  assert.ok(!Number.isFinite(sinDia.leido) && !sinDia.leidoDia, JSON.stringify(sinDia));
  // los declarados siguen con el momento del modelo
  assert.strictEqual(filas.find((f) => f.clave === 'declarados_por_vencer').leido, T0);
});
