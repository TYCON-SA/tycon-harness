'use strict';
/*
 * site-mode-cost.test.js — cuánto gasta un trabajo de cada modo, en la página «Modos de trabajo» (scripts/site/mode-cost.js).
 *
 * La cuenta sale de las ejecuciones que ya arma la pestaña Ejecuciones. Acá se prueba la cuenta, lo que dice la página
 * cuando no hay con qué contar, qué toma la vista de un volcado y dónde sale el bloque. Cómo llegan las ejecuciones a la
 * página se prueba en site-runs.test.js y en site-mode-log.test.js; el enganche de las dos en server.js no tiene prueba
 * propia. Nombres inventados.
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const COST = require(path.join(ROOT, 'scripts', 'site', 'mode-cost.js'));
const RUNS = require(path.join(ROOT, 'scripts', 'nightly', 'dashboard', 'runs.js'));
const PAGE = require(path.join(ROOT, 'scripts', 'site', 'tabs', 'work-modes-page.js'));
const TX = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));

const NOW = Date.parse('2027-01-20T12:00:00Z');
const DAY = 86400000;
/** Una ejecución como la deja la vista, terminada hace un día en «Mejora»; `over` cambia lo que haga falta. */
const run = (over = {}) => ({
  modo: { id: 'improvement', gasto: { implement: 400000, 'run-tests': 50000 } }, inicio: new Date(NOW - DAY).toISOString(), llego_al_final: true, lab: false,
  consumo: { estado: 'medido', tokens: { in: 1000, out: 299000, cache_new: 700000, cache_read: 9e9 } }, revisores: { lanzamientos: 3, tokens_medidos: { total: 2000000, n: 3 } }, ...over,
});
const many = (n, over) => Array.from({ length: n }, (_, i) => run(typeof over === 'function' ? over(i) : over));
const MODE = { id: 'improvement', story: 'short' };
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const T = (k, v, lang = 'es') => TX.t(lang, `gastoModos.${k}`, v);
const html = (runs, { mode = MODE, lang = 'es', partial = false } = {}) => COST.costHtml(runs && { runs, partial }, mode, lang, NOW);

test('GastoModos_LaCuenta @story-9.16 @ac-30 — lo normal es la mediana de lo nuevo, sin lo releído y con los revisores aparte', () => {
  // diez iguales y uno enorme: el promedio se iría a 10 millones
  const c = COST.costOf([...many(10), run({ consumo: { estado: 'medido', tokens: { in: 0, out: 1e8, cache_new: 0, cache_read: 0 } } })], 'improvement', NOW);
  assert.deepStrictEqual([c.runs, c.measured, c.tokens, c.reviewers], [11, 11, 1000000, 2000000]);
  // del 1 al 10, desordenados: lo del medio, no el más chico ni el más grande
  const spread = many(10, (i) => ({ consumo: { estado: 'medido', tokens: { in: 0, out: ((i * 7) % 10 + 1) * 100, cache_new: 0, cache_read: 0 } } }));
  assert.strictEqual(COST.costOf(spread, 'improvement', NOW).tokens, 550);
});

test('GastoModos_QuienCuenta @story-9.16 @ac-30 — sólo los de ese modo, terminados, de 30 días y que no son de laboratorio', () => {
  const out = [{ modo: undefined }, { modo: { id: 'new-feature', gasto: {} } }, { llego_al_final: false }, { lab: true }, { inicio: new Date(NOW - 31 * DAY).toISOString() }, { inicio: null }].map(run);
  assert.strictEqual(COST.costOf(out, 'improvement', NOW).runs, 0);
  assert.strictEqual(COST.costOf([...out, run({ inicio: new Date(NOW - 29 * DAY).toISOString() })], 'improvement', NOW).runs, 1);
});

test('GastoModos_LoQueNoSeMidio @story-9.16 @ac-31 — no cuenta como cero, y la página dice cuántos son', () => {
  const runs = [...many(10), ...many(3, { consumo: { estado: 'borrada' }, revisores: null, modo: { id: 'improvement', gasto: {} } })];
  const c = COST.costOf(runs, 'improvement', NOW);
  assert.deepStrictEqual([c.runs, c.measured, c.tokens], [13, 10, 1000000]);
  assert.ok(text(html(runs)).includes(T('sinMedir', { n: 3 })));
  assert.ok(text(html(runs.slice(1))).includes(`${T('pocos', { n: 9, min: 10 })} ${T('sinMedir', { n: 3 })}`), 'y también cuando no hay número');
});

test('GastoModos_RevisoresMedidosAMedias @story-9.16 @ac-31 — un trabajo con un revisor sin medir no cuenta para los revisores, y se dice cuántos cuentan', () => {
  const half = many(5, { revisores: { lanzamientos: 3, tokens_medidos: { total: 1, n: 1 } } });
  assert.strictEqual(COST.costOf([...many(9), ...half], 'improvement', NOW).reviewers, null, 'nueve enteros no alcanzan');
  assert.ok(text(html([...many(9), ...half])).includes(T('revisoresPocos', { n: 9 })), 'y se dice: el total no los incluye');
  assert.ok(text(html([...many(10), ...half])).includes(T('revisores', { n: '2 millones', trabajos: 10 })));
});

test('GastoModos_LecturaAMedias @story-9.16 @ac-31 — si puede faltar algún trabajo, lo dice al lado del número, y también sin número', () => {
  for (const runs of [[], many(3), many(10)]) {
    assert.ok(text(html(runs, { partial: true })).includes(T('parcial')), `${runs.length}`);
    assert.ok(!text(html(runs)).includes(T('parcial')), `${runs.length}, leídas enteras`);
  }
});

test('GastoModos_PorPaso @story-9.16 @ac-31 — cada paso en su orden; uno pegado a otro no cuenta para ninguno; con pocos, lo dice', () => {
  const runs = [...many(10), run({ modo: { id: 'improvement', gasto: { 'implement+run-tests': 9e9, 'live-check': 7 } } })];
  const { steps } = COST.costOf(runs, 'improvement', NOW);
  assert.deepStrictEqual(steps, [{ id: 'implement', tokens: 400000, runs: 10 }, { id: 'run-tests', tokens: 50000, runs: 10 }, { id: 'live-check', tokens: null, runs: 1 }]);
  const shown = html(runs);
  assert.ok(text(shown).includes(`${TX.t('es', 'paso.live-check')} ${T('pocosPaso', { n: 1 })}`));
  // la barra más larga es la del paso que más gasta
  assert.match(shown, /400 mil<\/b><i style="width:100%">/);
  assert.match(shown, /50 mil<\/b><i style="width:13%">/);
});

test('GastoModos_SinConQueContar @story-9.16 @ac-31 — cada motivo con su frase y ningún número: sin leer, sin trabajos, sin historia, pocos', () => {
  for (const lang of ['es', 'en']) {
    const says = (runs, mode, key, v) => {
      const shown = html(runs, { mode, lang });
      assert.ok(text(shown).includes(T(key, v, lang)), `${lang}: ${key}: ${text(shown)}`);
      assert.ok(!shown.includes('<ul>'), `${lang}: ${key}: sin la lista de pasos`);
    };
    says(null, MODE, 'leyendo');
    says([], MODE, 'ninguno', { dias: 30 });
    says([], { id: 'small-change', story: 'none' }, 'sinHistoria');
    says(many(9), MODE, 'pocos', { n: 9, min: 10 });
    assert.ok(html(many(10), { lang }).includes('<ul>'), `${lang}: con diez sale el número`);
  }
});

test('GastoModos_ElModoDeLaEjecucion @story-9.16 @ac-30 — la vista toma el modo y el gasto de cada paso del volcado, y nada que no sea un paso', () => {
  const dump = (marker, por_paso = {}) => ({ marker: { sessionId: 's', storyId: '1.1', startedAt: '2027-01-19T10:00:00Z', schemaVersion: 2, stepsCompleted: [], ...marker }, consumo: { estado: 'medido', tokens: { in: 1, out: 1, cache_new: 1, cache_read: 1 }, por_paso } });
  const modeOf = (...a) => RUNS.modeloDeCorrida(dump(...a), RUNS.nombresDePasos()).modo;
  assert.deepStrictEqual(modeOf({ workMode: { id: 'improvement' } }, { implement: 5, 'implement+run-tests': 7, '<b>x</b>': 9, plan: 'x' }), { id: 'improvement', gasto: { implement: 5, 'implement+run-tests': 7 } });
  for (const workMode of [undefined, null, {}, { id: 7 }, { id: '<b>x</b>' }, { id: '../x' }]) assert.strictEqual(modeOf({ workMode }), undefined, JSON.stringify(workMode));
});

test('GastoModos_EnElCostado @story-9.16 @ac-30 — sale en los datos del modo, no en la ficha de un paso ni editando', () => {
  const HIW = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'how-it-works.js'));
  const { modos } = HIW.buildModel({ treeDir: ROOT, profileDir: null, live: true });
  // stable-data: la página cuenta los 30 días hasta ahora, y estos trabajos son siempre de ayer
  const runs = { runs: many(10, { inicio: new Date(Date.now() - DAY).toISOString() }), partial: false };
  const page = (o) => PAGE.renderPage(modos, { idioma: 'es', live: true, runs, modo: 'improvement', ...o });
  const view = (html) => html.slice(html.indexOf('id="wm-vista"'), html.indexOf('id="wm-datos"'));
  assert.ok(text(view(page())).includes(T('normal', { n: '1 millón' })));
  assert.ok(!view(page({ paso: 'implement' })).includes('wm-cost'));
  assert.ok(text(view(page({ runs: null }))).includes(T('leyendo')), 'sin poder leerlas, lo dice');
  assert.ok(!page({ runs: undefined }).includes('wm-cost'), 'un sitio sin ejecuciones no muestra el bloque');
  // el navegador recibe lo de todos los modos ya dibujado: al elegir otro no le pide nada al sitio
  const data = JSON.parse(/id="wm-datos">(.*?)<\/script>/s.exec(page())[1]);
  assert.deepStrictEqual(Object.keys(data.cost).sort(), modos.list.map((m) => m.key).sort());
  assert.ok(text(data.cost['small-change']).includes(T('sinHistoria')));
  const t = (k, v) => (TX.TEXTOS[k] ? TX.t('es', k, v) : k);
  const mode = PAGE.vistaDe(modos.list.find((m) => m.key === 'improvement'));
  const draw = (o) => PAGE.drawMode(mode, { t, open: null, loops: PAGE.VUELTAS, base: PAGE.BASE, cost: data.cost.improvement, fields: () => '', whole: () => '', ...o });
  assert.ok(draw({ editable: false }).includes('wm-cost'));
  assert.ok(!draw({ editable: true }).includes('wm-cost'));
  assert.ok(PAGE.guion('es').includes('cost: (D.cost || {})[m.key]'), 'el guion lo vuelve a poner al elegir otro modo');
});
