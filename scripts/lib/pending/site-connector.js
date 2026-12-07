'use strict';
/*
 * site-connector.js — el conector de los pendientes por defecto: el tablero (board.js). board.js decide si escribe en
 * el sitio o en la máquina, y con el sitio sin red deja el cambio en su cola; acá no se decide nada de eso.
 *
 * Cómo queda un pendiente en el tablero, sólo con campos que el sitio ya acepta:
 *   titulo  «<clave> · <título>»       la clave adelante: así se encuentra el mismo pendiente y no se duplica
 *   tema    «pendiente/<kind>»          lo marca como pendiente; la oficina agrupa por tema, así quedan juntos por tipo
 *   estado  sin-empezar, grupo «Más adelante», nota = detail, historia = story
 * Cerrar con `hecho` es `close` (pasa por «hecho»); con `descartado` es `drop`, con el motivo en el registro de hechos.
 *
 * Contrato y motivos: scripts/lib/pending/pending.js. Casos: scripts/tests/pending-door.test.js
 */
const path = require('path');

const TEMA = 'pendiente/';
const SEP = ' · ';

const no = (reason, detail) => ({ ok: false, reason, detail });
const board = () => require(path.join(__dirname, '..', '..', 'tools', 'office', 'board.js'));
const sdirDe = (opts) => opts.stateDir || require(path.join(__dirname, '..', '..', 'setup', 'harness', 'tycon-home.js')).stateDir(opts.home);
const primera = (r) => String((r && r.lines && r.lines.find((l) => l && l.trim())) || `salió ${r && r.code}`);

/** Una fila del tablero como pendiente, o null si no es un pendiente. */
function comoPendiente(r) {
  if (!r || typeof r !== 'object' || typeof r.tema !== 'string' || !r.tema.startsWith(TEMA)) return null;
  const kind = r.tema.slice(TEMA.length);
  const t = typeof r.titulo === 'string' ? r.titulo : '';
  const i = t.indexOf(SEP);
  if (i <= 0 || typeof r.id !== 'string') return null;
  return { id: r.id, kind, key: t.slice(0, i), title: t.slice(i + SEP.length), state: r.estado === 'hecho' ? 'hecho' : 'abierto' };
}

/** Los pendientes abiertos del tablero, enteros. `{ ok, value }` o no_medido. */
function abiertos(sdir) {
  let read;
  try { read = board().readBoardRaw(sdir); } catch (e) { return no('no_medido', `no pude leer el tablero (${String((e && e.message) || e).split('\n')[0]})`); }
  // sin tablero todavía no hay pendientes; uno que está y no tiene la forma no es «ninguno»
  if (read.text === null) return { ok: true, value: [] };
  const filas = read.raw && Array.isArray(read.raw.pendientes) ? read.raw.pendientes : null;
  if (!filas) return no('no_medido', 'el tablero no tiene la forma de un tablero');
  return { ok: true, value: filas.map(comoPendiente).filter((p) => p && p.state === 'abierto') };
}

function crear(a, opts) {
  const sdir = sdirDe(opts);
  const hay = abiertos(sdir);
  if (!hay.ok) return hay;
  const igual = hay.value.find((p) => p.kind === a.kind && p.key === a.key);
  if (igual) return { ok: true, value: { id: igual.id, created: false } };
  const titulo = `${a.key}${SEP}${a.title}`;
  const pares = [`titulo=${titulo}`, 'estado=sin-empezar', 'grupo=Más adelante', `tema=${TEMA}${a.kind}`];
  if (a.detail) pares.push(`nota=${a.detail}`);
  if (a.story) pares.push(`historia=${a.story}`);
  const r = board().add(sdir, pares, { home: opts.home });
  if (r.code !== 0) return no('rechazado', `el tablero no lo sumó: ${primera(r)}`);
  // el número: de la salida, o del tablero (en el sitio sin red, la cola lo da como pendiente-n)
  const m = (r.lines || []).join('\n').match(/\b(T-\d+|pendiente-\d+)\b/);
  if (m) return { ok: true, value: { id: m[1], created: true } };
  const otra = abiertos(sdir);
  const fila = otra.ok ? otra.value.find((p) => p.kind === a.kind && p.key === a.key) : null;
  return fila ? { ok: true, value: { id: fila.id, created: true } } : no('no_medido', 'lo sumé al tablero pero no encontré su número');
}

function cerrar(a, opts) {
  const sdir = sdirDe(opts);
  const hay = abiertos(sdir);
  if (!hay.ok) return hay;
  // sólo se cierra un pendiente: una fila de trabajo del tablero no se toca por esta puerta
  if (!hay.value.some((p) => p.id === a.id)) return no('no_encontrado', `no hay un pendiente abierto ${a.id} en el tablero`);
  const B = board();
  const r = a.outcome === 'hecho' ? B.close(sdir, a.id, { home: opts.home }) : B.drop(sdir, a.id, a.reason, { home: opts.home });
  return r.code === 0 ? { ok: true, value: { id: a.id, outcome: a.outcome } } : no('rechazado', `el tablero no lo cerró: ${primera(r)}`);
}

function run(op, args, opts = {}) {
  if (op === 'pending.create') return crear(args, opts);
  if (op === 'pending.list') {
    const r = abiertos(sdirDe(opts));
    return r.ok && args.kind ? { ok: true, value: r.value.filter((p) => p.kind === args.kind) } : r;
  }
  if (op === 'pending.close') return cerrar(args, opts);
  return no('no_soportado', `el tablero no atiende ${op}`);
}

module.exports = { run, comoPendiente, TEMA, SEP };
