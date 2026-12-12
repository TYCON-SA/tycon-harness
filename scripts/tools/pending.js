#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/*
 * pending.js — los pendientes del equipo desde la terminal: crear, listar y cerrar por la puerta
 * (scripts/lib/pending/pending.js). Es el camino de una persona, de un agente y de un guion para anotar una deuda o una
 * propuesta: ninguno las escribe en un archivo propio (`tasks/todo.md` quedó congelado).
 *
 *   node pending.js list   [--kind <kind>] [--story <id>] [--json]
 *   node pending.js create --kind <kind> --key <clave> --title <título> [--short <corto>] [--detail <texto> | --detail-file <archivo>]
 *                          [--story <id>] [--json]
 *   node pending.js close  --id <id> --outcome hecho|descartado --reason <texto> [--json]
 *   node pending.js take   --id <id> --session <nombre> [--json]
 *
 * `--short`: el pendiente en castellano llano, hasta 70 letras; es el que lee el dueño en su tabla. Sin él va el título, si
 * entra; si no, el tablero no lo anota y lo dice.
 * `kind`: deuda o propuesta-guia (las propuestas de instintos y las fichas tienen su ciclo propio). `--story` en `list`
 * deja sólo los de esa historia (por su campo, o porque su clave la nombra; el título no cuenta). Crear con una clave que
 * ya está abierta devuelve el mismo pendiente: se puede correr dos veces.
 * `take`: la ficha pasa a «en curso» con la sesión y el nombre de esta máquina, a la vista en el tablero y en `list`. Si ya
 * la tiene otra sesión (aunque sea en otra máquina) no la pisa: sale 1 y dice quién. Repetirlo con la misma sesión no
 * cambia nada. Sólo con los pendientes en el tablero.
 * Con `--json` imprime la respuesta de la puerta tal cual (`{ ok, value }` o `{ ok: false, reason, detail }`).
 * Salida: 0 hecho · 1 la puerta no pudo (no_medido, sin_plataforma, rechazado por el conector…) · 2 uso.
 */
const fs = require('fs');
const path = require('path');

const PD = require(path.join(__dirname, '..', 'lib', 'pending', 'pending.js'));
const USO = 'uso: pending.js list [--kind <kind>] [--story <id>] [--json] · create --kind <kind> --key <clave> --title <título> [--short <corto>] '
  + '[--detail <texto> | --detail-file <archivo>] [--story <id>] [--json] · close --id <id> --outcome hecho|descartado --reason <texto> [--json] '
  + '· take --id <id> --session <nombre> [--json]';
const CON_VALOR = new Set(['--kind', '--key', '--title', '--short', '--detail', '--detail-file', '--story', '--id', '--outcome', '--reason', '--session']);

/** Los argumentos: `{ cmd, o, json }` o `{ error }`. */
function leer(argv) {
  const [cmd, ...resto] = argv;
  if (!['list', 'create', 'close', 'take'].includes(cmd)) return { error: cmd ? `comando desconocido: ${cmd}` : 'falta el comando' };
  const o = {};
  let json = false;
  for (let i = 0; i < resto.length; i++) {
    const a = resto[i];
    if (a === '--json') { json = true; continue; }
    if (!CON_VALOR.has(a)) return { error: `opción desconocida: ${a}` };
    if (i + 1 >= resto.length) return { error: `${a} pide un valor` };
    o[a.slice(2)] = resto[++i];
  }
  return { cmd, o, json };
}

/** El nombre de esta máquina para el «quien» de una ficha: sin los paréntesis que separan la sesión de la máquina. */
const maquina = (n) => String(n || '').replace(/[()]/g, '').trim() || 'esta máquina';

/** Los argumentos de la puerta para el comando, o `{ error }`. */
function pedido(cmd, o) {
  if (cmd === 'list') return { op: 'pending.list', args: o.kind ? { kind: o.kind } : {} };
  if (cmd === 'close') return { op: 'pending.close', args: { id: o.id, outcome: o.outcome, reason: o.reason } };
  if (cmd === 'take') {
    if (!o.id || !o.session) return { error: 'take pide --id y --session' };
    return { op: 'pending.take', args: { id: o.id, session: o.session, machine: maquina(require('./coordination.js').machineName()) } };
  }
  let detail = o.detail;
  if (o['detail-file']) {
    if (o.detail) return { error: '--detail y --detail-file van por separado' };
    try { detail = fs.readFileSync(o['detail-file'], 'utf8').replace(/\s+$/, ''); } catch (e) { return { error: `no pude leer ${o['detail-file']} (${e.code || e.message})` }; }
  }
  const args = { kind: o.kind, key: o.key, title: o.title };
  if (detail) args.detail = detail;
  if (o.story) args.story = o.story;
  if (o.short) args.short = o.short;
  return { op: 'pending.create', args };
}

/** El renglón de las filas abiertas del tablero que la lista no muestra, o '' si no hay o no se sabe. */
function lasQueNoSalen(n) {
  if (!Number.isInteger(n) || n <= 0) return '';
  const una = n === 1;
  return `\nℹ️ el tablero tiene además ${n} ${una ? 'fila abierta que no es un pendiente' : 'filas abiertas que no son pendientes'} de la puerta (trabajo, o ${una ? 'cargada' : 'cargadas'} sin pending.js): no ${una ? 'sale' : 'salen'} acá y ${una ? 'se ve' : 'se ven'} en el tablero`;
}

function texto(cmd, r, o, ajenas) {
  if (!r.ok) return `⛔ pendientes: ${r.reason}: ${r.detail}`;
  const aviso = (r.aviso ? `\nℹ️ ${r.aviso}` : '') + (cmd === 'list' ? lasQueNoSalen(ajenas) : '');
  if (cmd === 'create') return `${r.value.created ? '✅ anotado' : 'ℹ️ ya estaba abierto'}: ${r.value.id}${aviso}`;
  if (cmd === 'close') return `✅ cerrado ${r.value.id} (${r.value.outcome})${aviso}`;
  if (cmd === 'take') return `✅ ${r.value.id} es de ${r.value.quien}${r.value.taken ? '' : ' (ya lo era)'}${aviso}`;
  if (!r.value.length) return `ningún pendiente abierto${o.kind ? ` de ${o.kind}` : ''}${o.story ? ` de la historia ${o.story}` : ''}${aviso}`;
  return r.value.map((p) => `${p.id}  ${p.kind}  ${p.key} · ${p.title}${p.story ? `  (historia ${p.story})` : ''}${p.quien ? ` · la tiene ${p.quien}` : ''}`).join('\n') + aviso;
}

async function main(argv = process.argv.slice(2)) {
  const a = leer(argv);
  if (a.error) { console.error(`pending.js: ${a.error}\n${USO}`); return 2; }
  const p = pedido(a.cmd, a.o);
  if (p.error) { console.error(`pending.js: ${p.error}\n${USO}`); return 2; }
  let r = await PD.run(p.op, p.args, { home: require('os').homedir() });
  if (r.ok && a.cmd === 'list' && a.o.story) r = { ...r, value: PD.deLaHistoria(r.value, a.o.story) };
  if (a.json) process.stdout.write(`${JSON.stringify(r)}\n`);
  else {
    // las filas del tablero que la lista no muestra se dicen a la persona; la respuesta de la puerta no las lleva
    let ajenas = null;
    if (r.ok && a.cmd === 'list' && r.connector === 'site') { try { ajenas = require(path.join(__dirname, '..', 'lib', 'pending', 'site-connector.js')).filasAjenasAbiertas({ home: require('os').homedir() }); } catch (_) { /* sin el número, la lista igual */ } }
    (r.ok ? console.log : console.error)(texto(a.cmd, r, a.o, ajenas));
  }
  if (!r.ok && r.reason === 'rechazado' && /^(kind|key|title|detail|story|id|outcome|reason|session|machine|operación)/.test(String(r.detail))) return 2;
  return r.ok ? 0 : 1;
}

if (require.main === module) main().then((c) => { process.exitCode = c; }, (e) => { console.error(`pending.js: ${(e && e.message) || e}`); process.exitCode = 1; });
module.exports = { leer, pedido, texto, main, maquina };
