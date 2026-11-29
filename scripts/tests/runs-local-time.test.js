'use strict';
// runs-local-time.test.js — Ejecuciones en la hora de quien mira, con el formato del resto del sitio.
//
// 🔴 Falla con: en la pestaña Ejecuciones, la tabla dice el día con el formato del navegador, el detalle el instante en
// UTC y cada firma «HH:MM UTC»: la misma ejecución en dos días según dónde se mire, y tres formatos.
// Y el rótulo de las semanas dice «semana ISO · 2026 → 2026» cuando todas son del mismo año. El guion del navegador usa
// el formateador del sitio (site.js) cuando está; sin él (la página de la noche) queda el texto de siempre, en UTC.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RUNS = require(path.join(__dirname, '..', 'nightly', 'dashboard', 'runs.js'));
const ISO = '2026-11-26T00:00:00.000Z'; // en Buenos Aires, el 25 a las 21:00

// el formateador de site.js, corrido sin navegador
function formateadorDelSitio() {
  const codigo = fs.readFileSync(path.join(__dirname, '..', 'site', 'static', 'site.js'), 'utf8');
  const ctx = { document: { documentElement: { setAttribute() {}, removeAttribute() {}, lang: 'es' }, addEventListener() {}, querySelectorAll: () => [] }, localStorage: { getItem: () => null }, Intl, Date };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(codigo, ctx);
  return (iso, forma, idioma) => ctx.horaLocalDelSitio(iso, forma, idioma, 'America/Argentina/Buenos_Aires');
}

test('R1 Momento_ConElFormateadorDelSitio — y sin él, el texto de siempre', () => {
  const f = formateadorDelSitio();
  assert.strictEqual(RUNS.enLaHoraDeQuienMira(ISO, 'fecha', '2026-11-26', f, 'es'), '25 nov 2026');
  assert.strictEqual(RUNS.enLaHoraDeQuienMira(ISO, 'fechaHora', '2026-11-26 00:00 UTC', f, 'es'), '25 nov 2026, 21:00');
  assert.strictEqual(RUNS.enLaHoraDeQuienMira(ISO, 'hora', '00:00 UTC', f, 'en'), '21:00');
  assert.strictEqual(RUNS.enLaHoraDeQuienMira(ISO, 'fecha', '2026-11-26', null, 'es'), '2026-11-26', 'sin el sitio, el texto de siempre');
  assert.strictEqual(RUNS.enLaHoraDeQuienMira('mañana', 'fecha', 'mañana', f, 'es'), 'mañana', 'un instante que no se lee queda como vino');
  // una ejecución sin hora de inicio: nunca el año 1970
  for (const vacio of [null, undefined, '']) assert.strictEqual(RUNS.enLaHoraDeQuienMira(vacio, 'fechaHora', ' UTC', f, 'es'), ' UTC', `sin instante (${String(vacio)}), el texto de siempre`);
});

test('R2 Semanas_ElAñoUnaSolaVez — «2026» si todas son del mismo año; «2025 → 2026» si no', () => {
  assert.strictEqual(RUNS.rotuloDeAnios('2026-S44', '2026-S48'), '2026');
  assert.strictEqual(RUNS.rotuloDeAnios('2025-S51', '2026-S02'), '2025 → 2026');
});

// 🔴 Falla con: el armado de la cabecera en UTC («Generado: … UTC»), al lado de fechas en la hora de quien mira
test('R4 Cabecera_ElArmadoEsUnMomento — un <time> que site.js pasa a la hora de quien mira', () => {
  const M = { corridas: [], generado: '2026-11-28T02:00:00.000Z', multi: false, registro: { estado: 'no_aplica' }, pasos: { fuente: 'skill', motivo: '' } };
  const html = RUNS.cabecera(M, { idioma: 'es' });
  assert.match(html, /<time datetime="2026-11-28T02:00:00\.000Z" data-forma="fechaHora">2026-11-28 02:00 UTC<\/time>/);
});

test('R3 Cliente_UsaLasDos — la tabla, el detalle, cada firma y el rótulo de las semanas', () => {
  const c = RUNS.CLIENTE;
  assert.ok(c.includes('function enLaHoraDeQuienMira('), 'el cliente trae la función');
  assert.ok(c.includes('function rotuloDeAnios('), 'el cliente trae el rótulo de los años');
  assert.doesNotMatch(c, /slice\(11, 16\)\) \+ ' UTC/, 'la hora de cada firma no se arma en UTC a mano');
  assert.doesNotMatch(c, /replace\('T', ' '\)\) \+ ' UTC · '/, 'el detalle no se arma en UTC a mano');
  assert.doesNotMatch(c, /' → ' \+ ks\[ks\.length - 1\]/, 'el rótulo de las semanas no repite el año');
  assert.match(c, /enLaHoraDeQuienMira\(iso, 'fecha'/, 'la fecha de la tabla, con el formato del sitio');
  // la semana bajo la fecha de la tabla sale del día de quien mira, como la fecha y el filtro (no del día UTC del servidor)
  assert.match(c, /querySelector\('small'\)[\s\S]{0,200}semanaLocal\(C\[fk\]\)[\s\S]{0,120}semanaVisible\(/, 'la semana de la tabla, del día de quien mira');
  // el guion sigue siendo un guion que se puede leer
  assert.doesNotThrow(() => new vm.Script(c));
});
