'use strict';
/**
 * mode-cost.js — cuánto gastan los trabajos de cada modo, para la página «Modos de trabajo». Sale de las ejecuciones que ya
 * lee la pestaña Ejecuciones, con su mismo filtro: acá no se lee ningún volcado.
 *
 * Cuentan los trabajos con ese modo que terminaron, de los últimos 30 días. El número es la mediana: uno solo muy grande
 * no la mueve. Con menos de `MIN` no hay número, y lo que no se midió no cuenta como cero. Son tokens nuevos de la
 * conversación principal (lo que entra por primera vez y lo que escribe), la misma cuenta que Ejecuciones; los revisores
 * van aparte, porque informan otro total.
 *
 *   costOf(runs, id, now)            { runs, measured, tokens, reviewers, reviewed, steps: [{ id, tokens, runs }] }
 *   costHtml(read, mode, lang, now)  el bloque de un modo. `read`: { runs, partial }; null = no se pudieron leer las
 *                                    ejecuciones, o todavía no. Con `partial`, avisa que puede faltar alguna
 */
const WM = require('../lib/work-modes.js');
const TX = require('./texts.js');

const DAYS = 30;
const MIN = 10;
// los pasos de una ejecución, en su orden: los del modo que los hace todos
const STEPS = WM.stepsOf({ steps: Object.fromEntries(WM.STEP_IDS.map((id) => [id, { on: true }])) });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const median = (list) => { const x = [...list].sort((a, b) => a - b); const h = x.length >> 1; return x.length % 2 ? x[h] : (x[h - 1] + x[h]) / 2; };
const ofMany = (list) => (list.length < MIN ? null : median(list));

function costOf(runs, id, now = Date.now()) {
  const done = runs.filter((c) => c.modo && c.modo.id === id && c.llego_al_final && !c.lab && now - Date.parse(c.inicio) <= DAYS * 86400000);
  const measured = done.filter((c) => c.consumo && c.consumo.estado === 'medido');
  // con un revisor sin medir, la suma es de menos: ese trabajo no cuenta para los revisores
  const reviewed = done.map((c) => c.revisores).filter((r) => r && r.tokens_medidos && Number.isFinite(r.tokens_medidos.total) && r.tokens_medidos.n === r.lanzamientos).map((r) => r.tokens_medidos.total);
  const steps = STEPS.map((step) => {
    // si el paso quedó pegado a otro en una ejecución, su parte no se sabe: esa no cuenta para él
    const alone = measured.map((c) => c.modo.gasto).filter((g) => !Object.keys(g).some((k) => k !== step && k.split('+').includes(step))).map((g) => g[step]).filter(Number.isFinite);
    return { id: step, tokens: ofMany(alone), runs: alone.length };
  }).filter((s) => measured.some((c) => Object.keys(c.modo.gasto).some((k) => k.split('+').includes(s.id))));
  return { runs: done.length, measured: measured.length, tokens: ofMany(measured.map((c) => c.consumo.tokens.in + c.consumo.tokens.out + c.consumo.tokens.cache_new)), reviewers: ofMany(reviewed), reviewed: reviewed.length, steps };
}

function costHtml(read, mode, lang, now) {
  const T = (k, v) => esc(TX.t(lang, `gastoModos.${k}`, v));
  const n = (x) => new Intl.NumberFormat(lang, { notation: 'compact', compactDisplay: 'long', maximumFractionDigits: x < 1e6 ? 0 : 1 }).format(x);
  const note = (text) => `<p class="wm-nota">${text}</p>`;
  const block = (body) => `<div class="wm-cost"><h3>${T('titulo')}</h3>${body}</div>`;
  if (!read) return block(note(T('leyendo')));
  const c = costOf(read.runs, mode.id, now);
  if (!c.runs && mode.story === 'none') return block(note(T('sinHistoria')));
  const partial = read.partial ? note(T('parcial')) : '';
  if (!c.runs) return block(note(T('ninguno', { dias: DAYS })) + partial);
  const unmeasured = c.runs > c.measured ? ` ${T('sinMedir', { n: c.runs - c.measured })}` : '';
  if (c.tokens === null) return block(note(T('pocos', { n: c.measured, min: MIN }) + unmeasured) + partial);
  const top = Math.max(...c.steps.map((s) => s.tokens || 0));
  return block(`<p>${T('normal', { n: n(c.tokens) })}</p><p>${c.reviewers === null ? T('revisoresPocos', { n: c.reviewed }) : T('revisores', { n: n(c.reviewers), trabajos: c.reviewed })}</p>${note(T('cuantos', { n: c.measured, dias: DAYS }) + unmeasured)}${partial}`
    + `<ul>${c.steps.map((s) => `<li${s.tokens === null ? ' class="no"' : ''}><span>${esc(TX.t(lang, `paso.${s.id}`))}</span><b>${s.tokens === null ? T('pocosPaso', { n: s.runs }) : esc(n(s.tokens))}</b><i style="width:${s.tokens ? Math.max(1, Math.round((100 * s.tokens) / top)) : 0}%"></i></li>`).join('')}</ul>`
    + note(T('queEs')));
}

module.exports = { costOf, costHtml };
