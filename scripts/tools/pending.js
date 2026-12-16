#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/*
 * pending.js — los pendientes del equipo desde la terminal: crear, listar, cerrar, tomar, soltar y anotar por la puerta
 * (scripts/lib/pending/pending.js). Es el camino de una persona, de un agente y de un guion para anotar una deuda o una
 * propuesta: ninguno las escribe en un archivo propio (`tasks/todo.md` quedó congelado).
 *
 *   node pending.js list   [--kind <kind>] [--story <id>] [--json]
 *   node pending.js create --kind <kind> --key <clave> --title <título> [--short <corto>] [--detail <texto> | --detail-file <archivo>]
 *                          [--story <id>] [--json]
 *   node pending.js close  --id <id> --outcome hecho|descartado --reason <texto> [--json]
 *   node pending.js take   --id <id> --session <nombre> [--replace] [--json]
 *   node pending.js release --id <id> [--session <nombre>] [--json]
 *   node pending.js note   --id <id> --session <nombre> --text <nota> [--json]
 *   node pending.js history --id <id> [--json]
 *
 * `--short`: el pendiente en castellano llano, hasta 70 letras; es el que lee el dueño en su tabla. Sin él va el título, si
 * entra; si no, el tablero no lo anota y lo dice.
 * `kind`: deuda o propuesta-guia (las propuestas de instintos y las fichas tienen su ciclo propio). `--story` en `list`
 * deja sólo los de esa historia (por su campo, o porque su clave la nombra; el título no cuenta). Crear con una clave que
 * ya está abierta devuelve el mismo pendiente: se puede correr dos veces.
 * `take`: la ficha pasa a «en curso» con la sesión y el nombre de esta máquina, a la vista en el tablero y en `list`. Si ya
 * la tiene otra sesión (aunque sea en otra máquina) no la pisa: sale 1 y dice quién. Repetirlo con la misma sesión no
 * cambia nada. Con `--replace` se la pasa a `--session` aunque la tenga otra: lo hace la coordinadora designada o una persona
 * en su terminal (otra sesión sale 1), y una nota en la ficha dice de quién era.
 * `release`: la ficha queda sin dueño. La suelta la sesión que la tiene (`--session`, con esta máquina) o, sin ser la
 * dueña, la coordinadora o una persona en su terminal: entonces una nota dice quién la tenía. Otra sesión sale 1.
 * `note`: suma una nota fechada y con el nombre de `--session` a una ficha abierta, la tenga o no; el título y el
 * detalle no cambian. `list --json` la devuelve en `notas`, y `list` en texto dice cuántas tiene. Una nota nunca se
 * rechaza por el tope de la ficha: las más viejas pasan al historial de esta máquina, y la ficha dice cuántas hay ahí.
 * `history`: lo que salió de la ficha en esta máquina (notas viejas, un detalle cortado, una nota que no subió sin red).
 * take, release y note: sólo con los pendientes en el tablero.
 * Con `--json` imprime la respuesta de la puerta tal cual (`{ ok, value }` o `{ ok: false, reason, detail }`).
 * Salida: 0 hecho · 1 la puerta no pudo (no_medido, sin_plataforma, ocupada, ajena, rechazado por el conector…) · 2 uso.
 */
const fs = require('fs');
const path = require('path');

const PD = require(path.join(__dirname, '..', 'lib', 'pending', 'pending.js'));
const USO = 'uso: pending.js list [--kind <kind>] [--story <id>] [--json] · create --kind <kind> --key <clave> --title <título> [--short <corto>] '
  + '[--detail <texto> | --detail-file <archivo>] [--story <id>] [--json] · close --id <id> --outcome hecho|descartado --reason <texto> [--json] '
  + '· take --id <id> --session <nombre> [--replace] [--json] · release --id <id> [--session <nombre>] [--json] '
  + '· note --id <id> --session <nombre> --text <nota> [--json] · history --id <id> [--json]';
const CON_VALOR = new Set(['--kind', '--key', '--title', '--short', '--detail', '--detail-file', '--story', '--id', '--outcome', '--reason', '--session', '--text']);
const COMANDOS = ['list', 'create', 'close', 'take', 'release', 'note', 'history'];

/** Los argumentos: `{ cmd, o, json }` o `{ error }`. */
function leer(argv) {
  const [cmd, ...resto] = argv;
  if (!COMANDOS.includes(cmd)) return { error: cmd ? `comando desconocido: ${cmd}` : 'falta el comando' };
  const o = {};
  let json = false;
  for (let i = 0; i < resto.length; i++) {
    const a = resto[i];
    if (a === '--json') { json = true; continue; }
    if (a === '--replace') { o.replace = true; continue; }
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
  if (cmd === 'history') return o.id ? { historial: o.id } : { error: 'history pide --id' };
  if (o.replace && cmd !== 'take') return { error: '--replace va sólo con take' };
  const estaMaquina = () => maquina(require('./coordination.js').machineName());
  if (cmd === 'take') {
    if (!o.id || !o.session) return { error: 'take pide --id y --session' };
    return { op: 'pending.take', args: { id: o.id, session: o.session, machine: estaMaquina(), ...(o.replace ? { replace: true } : {}) } };
  }
  if (cmd === 'release') {
    if (!o.id) return { error: 'release pide --id' };
    return { op: 'pending.release', args: { id: o.id, ...(o.session ? { session: o.session, machine: estaMaquina() } : {}) } };
  }
  if (cmd === 'note') {
    if (!o.id || !o.session || !o.text) return { error: 'note pide --id, --session y --text' };
    return { op: 'pending.note', args: { id: o.id, session: o.session, text: o.text } };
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
  if (cmd === 'take') return `✅ ${r.value.id} es de ${r.value.quien}${r.value.antes ? ` (era de ${r.value.antes})` : r.value.taken ? '' : ' (ya lo era)'}${aviso}`;
  if (cmd === 'release') return `${r.value.released ? `✅ ${r.value.id} quedó libre (era de ${r.value.antes})` : `ℹ️ ${r.value.id} ya estaba libre`}${aviso}`;
  if (cmd === 'note') return `✅ nota sumada a ${r.value.id}${aviso}`;
  if (!r.value.length) return `ningún pendiente abierto${o.kind ? ` de ${o.kind}` : ''}${o.story ? ` de la historia ${o.story}` : ''}${aviso}`;
  return r.value.map((p) => `${p.id}  ${p.kind}  ${p.key} · ${p.title}${p.story ? `  (historia ${p.story})` : ''}${p.quien ? ` · la tiene ${p.quien}` : ''}${p.notas && p.notas.length ? ` · ${p.notas.length} nota${p.notas.length === 1 ? '' : 's'}` : ''}`).join('\n') + aviso;
}

/** Lo que salió de una ficha en esta máquina: lo lee del historial, sin pasar por el tablero. */
function historial(id, json) {
  const SC = require(path.join(__dirname, '..', 'lib', 'pending', 'site-connector.js'));
  let h;
  try { h = SC.historial(id, { home: require('os').homedir() }); } catch (e) {
    const r = { ok: false, reason: 'no_medido', detail: `no pude leer el historial (${e.code || e.message})` };
    if (json) process.stdout.write(`${JSON.stringify(r)}\n`); else console.error(`⛔ pendientes: ${r.reason}: ${r.detail}`);
    return 1;
  }
  if (json) process.stdout.write(`${JSON.stringify({ ok: true, value: h })}\n`);
  else if (!h.length) console.log(`${id}: sin historial en esta máquina`);
  else {
    const por = { llena: 'salió de la ficha llena', 'sin-subir': 'no subió: el tablero no la anotó' };
    console.log(h.map((e) => `[${e.cuando}, ${e.autor}] ${e.texto}  (${por[e.motivo] || e.motivo})`).join('\n'));
  }
  return 0;
}

async function main(argv = process.argv.slice(2)) {
  const a = leer(argv);
  if (a.error) { console.error(`pending.js: ${a.error}\n${USO}`); return 2; }
  const p = pedido(a.cmd, a.o);
  if (p.error) { console.error(`pending.js: ${p.error}\n${USO}`); return 2; }
  if (p.historial) return historial(p.historial, a.json);
  let r = await PD.run(p.op, p.args, { home: require('os').homedir() });
  if (r.ok && a.cmd === 'list' && a.o.story) r = { ...r, value: PD.deLaHistoria(r.value, a.o.story) };
  if (a.json) process.stdout.write(`${JSON.stringify(r)}\n`);
  else {
    // las filas del tablero que la lista no muestra se dicen a la persona; la respuesta de la puerta no las lleva
    let ajenas = null;
    if (r.ok && a.cmd === 'list' && r.connector === 'site') { try { ajenas = require(path.join(__dirname, '..', 'lib', 'pending', 'site-connector.js')).filasAjenasAbiertas({ home: require('os').homedir() }); } catch (_) { /* sin el número, la lista igual */ } }
    (r.ok ? console.log : console.error)(texto(a.cmd, r, a.o, ajenas));
  }
  if (!r.ok && r.reason === 'rechazado' && /^(kind|key|title|detail|story|id|outcome|reason|session|machine|text|replace|operación)/.test(String(r.detail))) return 2;
  return r.ok ? 0 : 1;
}

if (require.main === module) main().then((c) => { process.exitCode = c; }, (e) => { console.error(`pending.js: ${(e && e.message) || e}`); process.exitCode = 1; });
module.exports = { leer, pedido, texto, main, maquina };
