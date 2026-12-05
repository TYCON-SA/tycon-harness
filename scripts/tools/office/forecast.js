'use strict';
/*
 * forecast.js — el pronóstico de pendientes del tablero de la oficina: a qué ritmo baja o crece lo que queda y, si baja,
 * cuándo se vacía. No lee archivos: recibe las fotos diarias (`{ "AAAA-MM-DD": { filas, tareas, altas?, cierres?, hora } }`,
 * las de esta máquina o las del sitio, con la misma forma), la fecha de arranque (`meta.pronosticoDesde`), las filas del
 * tablero y la hora. La cuenta es la misma con el tablero en el sitio y sin él.
 *
 * La ventana son los últimos 14 días con foto válida desde la fecha de arranque; con menos de 7, «sin dato». Un día sin
 * foto no se rellena: la recta usa la fecha real de cada foto. El ritmo es la pendiente de la recta que mejor ajusta
 * (mínimos cuadrados), en pendientes por semana. Lo que espera una fecha de afuera (una fila `espera` con una fecha en
 * `termina`) se cuenta aparte, en el tablero de ahora: las fotos guardan sólo totales.
 *
 * Casos: scripts/tests/office-board-forecast.test.js (historia 8.339)
 */

const WINDOW = 14;
const MIN_DAYS = 7;
const FAR_DAYS = 90;
const GROWING_STREAK = 7;
const DAY_FORM = /^\d{4}-\d\d-\d\d$/;
const DAY_MS = 24 * 3600 * 1000;

const pad = (n) => String(n).padStart(2, '0');
const localDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
// un día como número de días corridos, sin la hora ni el cambio de hora
const dayNumber = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / DAY_MS; };
const dayOfNumber = (n) => { const t = new Date(n * DAY_MS); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
function validDay(s) {
  if (typeof s !== 'string' || !DAY_FORM.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
const count = (v) => Number.isInteger(v) && v >= 0;

/** ¿Este `termina` trae una fecha que existe? `dd/mm`, `dd/mm/aaaa` o `AAAA-MM-DD`, en cualquier parte del texto. */
function hasDate(text) {
  const s = typeof text === 'string' ? text : '';
  for (const m of s.matchAll(/(?:^|[^\d-])(\d{4})-(\d\d)-(\d\d)(?![\d-])/g)) if (validDay(`${m[1]}-${m[2]}-${m[3]}`)) return true;
  for (const m of s.matchAll(/(?:^|[^\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?![\d/])/g)) {
    // sin año, uno bisiesto: el 29/02 existe
    if (validDay(`${m[3] || '2028'}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`)) return true;
  }
  return false;
}

/** Cuántas filas esperan una fecha de afuera: estado `espera` con una fecha en `termina`. */
const waitingForDate = (rows) => (Array.isArray(rows) ? rows : []).filter((r) => r && r.estado === 'espera' && hasDate(r.termina)).length;

/** La pendiente de mínimos cuadrados, por día, y el último día con foto. */
function fit(points) {
  const xs = points.map((p) => dayNumber(p.dia));
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = points.reduce((a, p) => a + p.tareas, 0) / n;
  let sxy = 0;
  let sxx = 0;
  points.forEach((p, i) => { sxy += (xs[i] - mx) * (p.tareas - my); sxx += (xs[i] - mx) ** 2; });
  const slope = sxx ? sxy / sxx : 0;
  return { slope, lastDay: xs[n - 1] };
}

/**
 * El pronóstico. `fotos`: el mapa de fotos; `error`: el motivo si no se pudieron leer; `desde`: la fecha de arranque;
 * `rows`: las filas del tablero de ahora (para lo que espera una fecha); `hoy`: la cuenta de ahora (`{ filas, tareas,
 * altas?, cierres? }`), que reemplaza la foto de hoy; `origen`: `'maquina-en-compartido'` cuando la oficina está en modo
 * compartido y las fotos son de esta máquina.
 * Devuelve `{ estado, linea, ritmoSemana, vaciaEl, esperanFecha, puntos, dias, saltadas, semana, aviso, motivo }`.
 */
function forecast({ fotos = {}, error = null, desde = null, rows = [], hoy = null, now = Date.now(), origen = 'maquina' } = {}) {
  const esperanFecha = waitingForDate(rows);
  const base = { ritmoSemana: null, vaciaEl: null, esperanFecha, puntos: [], dias: 0, saltadas: 0, semana: null, aviso: null, motivo: null };
  const tail = [];
  if (esperanFecha) tail.push(`${esperanFecha} ${esperanFecha === 1 ? 'espera' : 'esperan'} una fecha de afuera`);
  if (origen === 'maquina-en-compartido') tail.push('con las fotos de esta máquina');
  if (error || !fotos || typeof fotos !== 'object' || Array.isArray(fotos)) {
    const motivo = error || 'no pude leer las fotos del tablero (no son un mapa por día)';
    return { ...base, estado: 'sin-dato', linea: ['sin dato: no pude leer las fotos del tablero', ...tail].join(' · '), motivo };
  }
  const today = localDay(now);
  const startOk = desde == null || desde === '' || validDay(desde);
  if (!startOk) tail.push('la fecha de arranque del pronóstico no vale: cuento todo');
  const from = startOk && desde ? desde : null;
  let saltadas = 0;
  const valid = [];
  for (const [dia, p] of Object.entries(fotos)) {
    const ok = validDay(dia) && p && typeof p === 'object' && count(p.filas) && count(p.tareas)
      && (p.altas == null || count(p.altas)) && (p.cierres == null || count(p.cierres));
    if (!ok) { saltadas += 1; continue; }
    if (dia > today || (from && dia < from) || (hoy && dia === today)) continue;
    valid.push({ dia, tareas: p.tareas, ...(p.altas != null ? { altas: p.altas } : {}), ...(p.cierres != null ? { cierres: p.cierres } : {}) });
  }
  if (hoy && count(hoy.tareas) && (!from || today >= from)) {
    valid.push({ dia: today, tareas: hoy.tareas, ...(count(hoy.altas) ? { altas: hoy.altas } : {}), ...(count(hoy.cierres) ? { cierres: hoy.cierres } : {}) });
  }
  valid.sort((a, b) => (a.dia < b.dia ? -1 : 1));
  if (saltadas) tail.push(`${saltadas} ${saltadas === 1 ? 'foto rota no cuenta' : 'fotos rotas no cuentan'}`);

  // el aviso: subidas seguidas al final, contando fotos (un día sin foto no corta la racha)
  let streak = 0;
  for (let i = valid.length - 1; i > 0 && valid[i].tareas > valid[i - 1].tareas; i--) streak += 1;
  const aviso = streak >= GROWING_STREAK ? `el tablero crece hace ${streak} días seguidos` : null;

  const puntos = valid.slice(-WINDOW);
  const withMoves = puntos.filter((p) => p.altas != null || p.cierres != null);
  const lastNum = puntos.length ? dayNumber(puntos[puntos.length - 1].dia) : null;
  const week = withMoves.filter((p) => dayNumber(p.dia) > lastNum - 7);
  const semana = week.length ? { altas: week.reduce((n, p) => n + (p.altas || 0), 0), cierres: week.reduce((n, p) => n + (p.cierres || 0), 0) } : null;
  const out = { ...base, puntos, dias: puntos.length, saltadas, semana, aviso };
  if (puntos.length < MIN_DAYS) return { ...out, estado: 'sin-dato', linea: [`sin dato: ${puntos.length} de ${MIN_DAYS} días`, ...tail].join(' · ') };

  const { slope, lastDay } = fit(puntos);
  const perWeek = slope * 7;
  // una milésima de tolerancia: 1 por semana justo no es «estable» por un redondeo
  if (Math.abs(perWeek) < 1 - 1e-9) return { ...out, estado: 'estable', ritmoSemana: 0, linea: ['estable', ...tail].join(' · ') };
  const ritmoSemana = Math.max(1, Math.round(Math.abs(perWeek)));
  if (slope > 0) return { ...out, estado: 'crece', ritmoSemana, linea: [`crece ${ritmoSemana} por semana`, ...tail].join(' · ') };
  // la fecha sale de lo que queda de verdad el último día, no del valor de la recta: con pocos pendientes la recta
  // puede quedar en cero o debajo, y «se vacía hoy» con pendientes abiertos sería falso
  const left = puntos[puntos.length - 1].tareas;
  const daysLeft = Math.max(0, Math.ceil(left / -slope - 1e-9));
  if (daysLeft > FAR_DAYS) return { ...out, estado: 'baja', ritmoSemana, linea: [`baja ${ritmoSemana} por semana`, ...tail].join(' · ') };
  const vaciaEl = dayOfNumber(lastDay + daysLeft);
  return { ...out, estado: 'baja', ritmoSemana, vaciaEl, linea: [`a este ritmo se vacía el ${vaciaEl.slice(8, 10)}/${vaciaEl.slice(5, 7)}`, ...tail].join(' · ') };
}

module.exports = { forecast, hasDate, waitingForDate, WINDOW, MIN_DAYS };
