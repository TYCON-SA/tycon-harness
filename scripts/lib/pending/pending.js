'use strict';
/*
 * pending.js — la puerta de los pendientes (T-596): el único camino para escribir, listar y cerrar un pendiente del
 * equipo (una deuda, una propuesta de guía o de instinto, un hallazgo del vigilante o de dependencias). Nadie escribe un
 * pendiente en un archivo propio: pasa por acá, y acá se elige dónde vive.
 *
 * Dónde vive: en el tablero del sitio (board.js, que decide sitio o máquina), salvo que el perfil del equipo elija otra
 * plataforma para el área `pending` (`integrations.platform.pending`). Entonces va por la capa de plataforma
 * (scripts/lib/platform/platform.js) a su conector, con las mismas tres operaciones. El valor por defecto del perfil no
 * cuenta: un equipo con GitHub para el código sigue con los pendientes en el tablero hasta que elija otra cosa.
 *
 * Además lee, sin copiar, lo que tiene otro dueño: el estado de las historias (su frontmatter), los pedidos abiertos de un
 * repo (su plataforma) y la lista de firmas (la escriben los frenos en la máquina).
 *
 * El contrato de las tres operaciones (lo cumple cada conector; los argumentos los valida esta puerta antes de llamarlo):
 *   pending.create { kind, key, title, detail?, story? }  → { id, created }   (con la misma clave abierta: la misma, created:false)
 *   pending.list   { kind? }                              → [{ id, kind, key, title, state: 'abierto' }]   (sólo los abiertos)
 *   pending.close  { id, outcome: 'hecho'|'descartado', reason } → { id, outcome }
 * Respuestas: `{ ok:true, value }` o `{ ok:false, reason, detail }` con los motivos de la capa. Una lista que no se pudo
 * leer entera es `no_medido`, nunca una lista vacía.
 *
 * Diseño para quien suma un conector: docs/pendientes-la-puerta.md. Casos: scripts/tests/pending-door.test.js
 */
const path = require('path');

const KINDS = Object.freeze(['deuda', 'propuesta-guia', 'propuesta-instinto', 'hallazgo-vigilante', 'hallazgo-dependencias']);
const OUTCOMES = Object.freeze(['hecho', 'descartado']);
const OPS = Object.freeze(['pending.create', 'pending.list', 'pending.close']);
// la clave identifica el pendiente en su origen (DEF-12, el id de un hallazgo): sin espacios ni separadores del título
const KEY = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/;
const TEXT_MAX = 2000;

const no = (reason, detail) => ({ ok: false, reason, detail });
const texto = (v, max = TEXT_MAX) => typeof v === 'string' && v.trim() !== '' && v.length <= max;

/** Si los argumentos de una operación tienen la forma del contrato. El problema en texto, o null. */
function argsProblem(op, a) {
  if (!OPS.includes(op)) return `operación desconocida: ${op} (van ${OPS.join(', ')})`;
  if (a === null || typeof a !== 'object' || Array.isArray(a)) return 'los argumentos no son un objeto';
  if (op === 'pending.create') {
    if (!KINDS.includes(a.kind)) return `kind tiene que ser uno de ${KINDS.join(', ')} (es ${JSON.stringify(a.kind)})`;
    if (!(typeof a.key === 'string' && KEY.test(a.key))) return `key es la clave del pendiente en su origen, sin espacios (es ${JSON.stringify(a.key)})`;
    if (!texto(a.title, 300) || /[\r\n]/.test(a.title)) return 'title es un texto de una línea, de hasta 300 caracteres';
    if (a.detail != null && !texto(a.detail)) return `detail, si viene, es un texto de hasta ${TEXT_MAX} caracteres`;
    if (a.story != null && !texto(a.story, 80)) return 'story, si viene, es el id de la historia';
    return null;
  }
  if (op === 'pending.list') return a.kind == null || KINDS.includes(a.kind) ? null : `kind, si viene, es uno de ${KINDS.join(', ')}`;
  if (!(typeof a.id === 'string' && a.id.trim())) return 'id es el del pendiente, como lo dio pending.create o pending.list';
  if (!OUTCOMES.includes(a.outcome)) return `outcome tiene que ser ${OUTCOMES.join(' o ')}`;
  return texto(a.reason, 500) ? null : 'reason dice por qué se cierra, en un texto de hasta 500 caracteres';
}

/** Si un resultado de un conector cumple lo que promete su operación. El problema en texto, o null. */
function valueProblem(op, v) {
  if (op === 'pending.create') return v && typeof v.id === 'string' && v.id && typeof v.created === 'boolean' ? null : 'create devuelve { id, created }';
  if (op === 'pending.close') return v && typeof v.id === 'string' && OUTCOMES.includes(v.outcome) ? null : 'close devuelve { id, outcome }';
  if (!Array.isArray(v)) return 'list devuelve una lista';
  const mala = v.find((x) => !(x && typeof x.id === 'string' && KINDS.includes(x.kind) && typeof x.key === 'string' && typeof x.title === 'string' && x.state === 'abierto'));
  return mala ? `list trae un pendiente sin la forma { id, kind, key, title, state: 'abierto' }: ${JSON.stringify(mala).slice(0, 120)}` : null;
}

/**
 * Dónde viven los pendientes: `{ connector: 'site' }`, `{ connector: <nombre> }` (lo eligió el perfil para el área
 * `pending`) o `{ problem }` si el perfil no se pudo leer: un perfil roto pudo haber elegido otra plataforma, y entonces
 * no se escribe en ninguna.
 */
function where(opts = {}) {
  if (opts.connector) return { connector: opts.connector };
  const p = require('../platform/platform.js').profileChoice(opts);
  if (p.problem) return { problem: p.problem };
  const elegida = p.value && typeof p.value === 'object' ? p.value.pending : null;
  return { connector: elegida || 'site' };
}

/**
 * La puerta: valida, elige el conector y le pasa el pedido. `opts`: los de la capa de plataforma (`env`, `home`, …) y,
 * para el sitio, `stateDir`; `connector` fuerza uno (las pruebas).
 */
async function run(op, args = {}, opts = {}) {
  const p = argsProblem(op, args);
  if (p) return no('rechazado', p);
  const w = where(opts);
  if (w.problem) return no('sin_plataforma', `no sé dónde viven los pendientes: ${w.problem}. No escribí ni leí nada`);
  let r;
  try {
    r = w.connector === 'site'
      ? await require('./site-connector.js').run(op, args, opts)
      : await require('../platform/platform.js').run(op, args, opts);
  } catch (e) {
    return no('no_medido', `el conector ${w.connector} falló (${String((e && e.message) || e).split('\n')[0]})`);
  }
  if (!r || (r.ok !== true && r.ok !== false)) return no('no_medido', `el conector ${w.connector} contestó sin la forma del contrato`);
  if (r.ok) {
    const vp = valueProblem(op, r.value);
    if (vp) return no('no_medido', `el conector ${w.connector} contestó fuera del contrato: ${vp}`);
  }
  return { ...r, connector: w.connector };
}

// ── Lo que el tablero lee y no copia ────────────────────────────────────────────────────────────────────────────────

/** Las historias de un repo, desde su frontmatter: `[{ id, title, status, rel }]`, o no_medido si el escaneo no fue entero. */
function readStories(repoDir) {
  let r;
  try { r = require(path.join(__dirname, '..', '..', 'tools', 'story-index.js')).collect(repoDir); } catch (e) {
    return no('no_medido', `no pude leer las historias de ${repoDir} (${String((e && e.message) || e).split('\n')[0]})`);
  }
  const incompleto = (r.problems || []).find((x) => /incompleto|no se puede leer la carpeta/.test(x));
  if (incompleto) return no('no_medido', incompleto);
  return { ok: true, value: (r.stories || []).map((s) => ({ id: String(s.id), title: s.title, status: s.status, rel: s.rel })) };
}

/** Los pedidos abiertos de un repo, de su plataforma (`change-request.list`). La respuesta de la capa, tal cual. */
function readOpenRequests(repo, opts = {}) {
  return require('../platform/platform.js').run('change-request.list', {}, { ...opts, repo });
}

/** Lo que espera la firma de la persona, de la lista que escriben los frenos en la máquina. `{ ok, value: { filas, problemas } }`. */
function readSignatures(home, opts = {}) {
  try { return { ok: true, value: require('../signature-list.js').abiertos(home, opts) }; } catch (e) {
    return no('no_medido', `no pude leer la lista de firmas (${String((e && e.message) || e).split('\n')[0]})`);
  }
}

module.exports = { KINDS, OUTCOMES, OPS, KEY, argsProblem, valueProblem, where, run, readStories, readOpenRequests, readSignatures };
