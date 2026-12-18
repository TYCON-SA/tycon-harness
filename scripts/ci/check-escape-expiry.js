#!/usr/bin/env node
'use strict';
/**
 * check-escape-expiry.js — los escapes del arnés vencen.
 *
 * Un escape es una declaración del repo que apaga o afloja un control: una variable de entorno que apaga un control (la
 * lista única de interruptores), un archivo de prueba que no corre por la lista de suites (la lista de las excluidas) o
 * un hueco declarado de Windows. Sin fecha, uno puede quedar puesto para siempre: una suite excluida «hasta elegir el
 * diseño» siguió excluida después del arreglo, y el freno que probaba quedó roto sin que nadie lo viera.
 *
 * La regla. Cada variable que apaga o afloja un control y cada suite excluida traen `until` (AAAA-MM-DD) y `task` (la
 * ficha del tablero que decide qué se hace con el escape, «T-n»). Las variables con fecha de corte (`enforce_from`) no la
 * llevan: su corte ya dice qué pasa ese día. Este control da:
 *   - rojo si falta `until` o `task`, o no tienen su forma;
 *   - aviso si vence en 14 días o menos;
 *   - rojo desde el día `until` (UTC) inclusive: se saca el escape, o se renueva con otra fecha (cambiar la lista lo
 *     aprueba el dueño del código);
 *   - con `--range`, rojo si un commit del rango declara «Cierra: T-n» y un escape sigue con esa ficha. Esto vale también
 *     para los huecos de Windows, con la ficha en `closes` o en `task`: esos no llevan fecha porque la corrida de Windows
 *     sale roja cuando un hueco deja de reproducirse.
 * En las máquinas no cambia nada: ningún lector de las variables mira estas fechas. Lo que vence es la declaración.
 *
 * Uso: node scripts/ci/check-escape-expiry.js [--root <carpeta>] [--range <base>...<punta>] [--today <AAAA-MM-DD>]
 * `--today` fija el día (UTC) contra el que vence; sin él, el de hoy.
 * Sale 0 sin rojos (los avisos salen como «⚠️ escape-expiry: …»), 1 con rojos y 2 si no pudo leer una lista o el rango.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const PR = require('../lib/pr-messages.js');
const ES = require('../lib/env-switches.js');

const SWITCHES = 'scripts/lib/env-switches.json';
const EXCLUDED = 'scripts/tests/suites-unlisted.json';
const GAPS = 'scripts/tests/windows/known-gaps.json';
const WARN_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
// una ficha como la escribe el tablero, sin ceros adelante: «T-012» no se emparejaría con el «Cierra: T-12» que lee
const TASK = /^T-[1-9]\d*$/;

/** ¿`s` es una fecha AAAA-MM-DD que existe? */
function isDay(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}

const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/**
 * Los escapes que llevan fecha, de las dos listas: `{ list, name, until, task }`. Una variable entra si su clase apaga o
 * afloja un control y no trae fecha de corte; una suite excluida entra siempre.
 */
function datedEscapes({ switches = [], excluded = {} }) {
  const out = [];
  for (const e of switches) {
    // con una fecha de corte válida, el corte ya decide; una que no es fecha no exime
    if (!e || !ES.APAGAN_UN_CONTROL.includes(e.clase) || isDay(e.enforce_from)) continue;
    out.push({ list: 'variable', name: e.nombre, until: e.until, task: e.task });
  }
  for (const [name, spec] of Object.entries(excluded || {})) out.push({ list: 'suite excluida', name, until: spec && spec.until, task: spec && spec.task });
  return out;
}

/** La ficha de un hueco de Windows: `task`, o `closes` cuando es una ficha (una tanda «W4» no lo es). */
const gapTask = (g) => [g && g.task, g && g.closes].find((x) => typeof x === 'string' && TASK.test(x)) || null;

/**
 * El veredicto: `{ red: [...], warnings: [...], dated }`, con renglones listos para imprimir.
 * `today` es AAAA-MM-DD (UTC); `closes`, las fichas que cierra el rango (vacío sin rango).
 */
function review({ switches = [], excluded = {}, gaps = [] }, { today, closes = [] }) {
  const red = [];
  const warnings = [];
  const escapes = datedEscapes({ switches, excluded });
  for (const x of escapes) {
    const who = `${x.list} ${x.name}`;
    const problems = [];
    if (!isDay(x.until)) problems.push(`no trae su fecha de vencimiento (\`until\`, AAAA-MM-DD)`);
    if (typeof x.task !== 'string' || !TASK.test(x.task)) problems.push(`no trae su ficha (\`task\`, T-n)`);
    if (problems.length) { red.push(`${who}: ${problems.join(' y ')}`); continue; }
    const left = daysBetween(today, x.until);
    if (left <= 0) red.push(`${who}: venció el ${x.until} (ficha ${x.task}): sacalo, o renovalo con otra fecha`);
    else if (left <= WARN_DAYS) warnings.push(`${who}: vence el ${x.until}, en ${left} día(s) (ficha ${x.task}): sacalo, o renovalo con otra fecha`);
    if (closes.includes(x.task)) red.push(`${who}: el pedido cierra su ficha ${x.task} y el escape sigue en la lista: sacalo en el mismo pedido, o no cierres la ficha`);
  }
  for (const g of gaps || []) {
    const t = gapTask(g);
    if (t && closes.includes(t)) red.push(`hueco de Windows ${g.id}: el pedido cierra su ficha ${t} y el hueco sigue en la lista: sacalo en el mismo pedido, o no cierres la ficha`);
  }
  return { red, warnings, dated: escapes.length };
}

/** Las tres listas del árbol `root`: `{ ok: true, lists }` o `{ ok: false, error }`. Una que falta es «no pude»: tomarla
 * por vacía dejaría de mirar sin decirlo. */
function readLists(root) {
  const sw = ES.leer({ ruta: path.join(root, SWITCHES) });
  if (!sw.ok) return { ok: false, error: `no pude leer ${SWITCHES}: ${sw.error}` };
  let excluded;
  try {
    excluded = JSON.parse(fs.readFileSync(path.join(root, EXCLUDED), 'utf8')).suites;
    if (!excluded || typeof excluded !== 'object' || Array.isArray(excluded)) throw new Error('no trae «suites»');
  } catch (e) {
    return { ok: false, error: `no pude leer ${EXCLUDED}: ${e.code || e.message}` };
  }
  let gaps;
  try {
    gaps = JSON.parse(fs.readFileSync(path.join(root, GAPS), 'utf8')).gaps;
    if (!Array.isArray(gaps)) throw new Error('no trae «gaps»');
  } catch (e) {
    return { ok: false, error: `no pude leer ${GAPS}: ${e.code || e.message}` };
  }
  return { ok: true, lists: { switches: sw.entradas, excluded, gaps } };
}

/**
 * Las fichas que declaran los commits del rango `<base>...<punta>`, también los de mezcla (el tablero cierra lo que
 * declare cualquiera de ellos): `{ ok: true, closes }` o `{ ok: false, error }`.
 */
function closesOfRange(root, range) {
  const m = /^(.+?)\.\.\.(.+)$/.exec(String(range || ''));
  if (!m) return { ok: false, error: `--range pide <base>...<punta> y recibió «${range}»` };
  const r = spawnSync('git', ['-C', root, 'log', PR.LOG_FORMAT, `${m[1]}..${m[2]}`], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) return { ok: false, error: `git log no listó el rango ${range}: ${String(r.stderr || r.error || '').trim().split('\n').pop()}` };
  return { ok: true, closes: PR.closesOf(PR.commitsOfLog(r.stdout).map((c) => c.message)) };
}

function main(argv) {
  let root = path.resolve(__dirname, '..', '..');
  let range = null;
  let today = new Date().toISOString().slice(0, 10);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root' && argv[i + 1]) root = path.resolve(argv[++i]);
    else if (argv[i] === '--range' && argv[i + 1]) range = argv[++i];
    else if (argv[i] === '--today' && isDay(argv[i + 1])) today = argv[++i];
    else { console.error(`escape-expiry: no entiendo «${argv[i]}». Uso: check-escape-expiry.js [--root <carpeta>] [--range <base>...<punta>] [--today <AAAA-MM-DD>]`); return 2; }
  }
  const read = readLists(root);
  if (!read.ok) { console.log(`escape-expiry: no pude correr: ${read.error}`); return 2; }
  let closes = [];
  if (range) {
    const c = closesOfRange(root, range);
    if (!c.ok) { console.log(`escape-expiry: no pude correr: ${c.error}`); return 2; }
    closes = c.closes;
  }
  const v = review(read.lists, { today, closes });
  for (const w of v.warnings) console.log(`⚠️ escape-expiry: ${w}`);
  for (const r of v.red) console.log(`❌ escape-expiry: ${r}`);
  console.log(`escape-expiry: ${v.dated} escapes con fecha; ${v.warnings.length} por vencer; ${v.red.length} en rojo${range ? `; fichas que cierra el rango: ${closes.join(', ') || 'ninguna'}` : ''}`);
  return v.red.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { WARN_DAYS, isDay, datedEscapes, review, readLists, closesOfRange };
