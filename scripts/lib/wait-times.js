'use strict';
/**
 * wait-times.js — el lector único de los tiempos de espera del arnés.
 *
 * Cada guion trae su tiempo por omisión en el código y lo pide por una clave con su grupo delante
 * (`waitTime('office.idle_ms', 120000)`). Una sola variable los cambia a todos: `TYCON_WAIT_TIMES`, una lista de
 * `clave=valor` separados por coma (`office.idle_ms=500,office.max_ms=2000`). Si una clave se repite, vale la última.
 * La usan las pruebas para acortar los relojes; no apaga ni afloja ningún control.
 *
 * Un valor que no es un número mayor que 0 no cuenta y vuelve el de por omisión. Con `allowZero`, el 0 vale: lo usa
 * quien apaga su reloj con 0.
 *
 * `withWaitTimes(env, valores)` devuelve una copia del entorno con esos tiempos sumados a los que ya traía: las pruebas
 * lo usan para no pisar una lista con otra.
 */

// la variable se nombra entera donde se lee: la lista de variables del arnés encuentra su lector así
const VARIABLE = 'TYCON_WAIT_TIMES';
const KEY = /^[a-z0-9_]+(\.[a-z0-9_]+)+$/;

let cachedText = null;
let cachedMap = new Map();

/** La lista de la variable como mapa `clave → texto del valor`; las entradas sin forma de `clave=valor` no cuentan. */
function parse(text) {
  const map = new Map();
  for (const part of String(text || '').split(',')) {
    const eq = part.indexOf('=');
    if (eq < 1) continue;
    const key = part.slice(0, eq).trim();
    if (KEY.test(key)) map.set(key, part.slice(eq + 1).trim());
  }
  return map;
}

function mapOf(env) {
  const text = env && typeof env.TYCON_WAIT_TIMES === 'string' ? env.TYCON_WAIT_TIMES : '';
  if (text === cachedText) return cachedMap;
  cachedText = text;
  cachedMap = parse(text);
  return cachedMap;
}

/**
 * El tiempo de `key`: el de `TYCON_WAIT_TIMES` si es un número mayor que 0 (o 0 con `allowZero`), si no `fallback`.
 * `env` es el entorno donde buscarlo; por omisión, el del proceso.
 */
function waitTime(key, fallback, { env = process.env, allowZero = false } = {}) {
  const raw = mapOf(env).get(key);
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  if (n > 0 || (allowZero && n === 0)) return n;
  return fallback;
}

/** El texto de la variable para estos valores: `{ 'office.idle_ms': 500 }` → `office.idle_ms=500`. */
function format(values) {
  return Object.entries(values || {}).map(([k, v]) => `${k}=${v}`).join(',');
}

/** Una copia de `env` con `values` sumados a los tiempos que ya traía; los nuevos ganan. */
function withWaitTimes(env, values) {
  const base = env && typeof env.TYCON_WAIT_TIMES === 'string' ? env.TYCON_WAIT_TIMES : '';
  const added = format(values);
  const text = [base, added].filter(Boolean).join(',');
  return { ...env, TYCON_WAIT_TIMES: text };
}

module.exports = { VARIABLE, waitTime, parse, format, withWaitTimes };
