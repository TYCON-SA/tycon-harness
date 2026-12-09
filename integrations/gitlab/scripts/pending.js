'use strict';
// pending.js — los pendientes del equipo en GitLab (T-596): un pendiente es un issue con la etiqueta `pendiente/<kind>` y
// la clave al principio del título (`<clave> · <título>`), como la fila del tablero. Lo llama sólo la puerta
// (scripts/lib/pending/pending.js), que ya validó los argumentos y valida lo que vuelve.
//
// Dónde: el proyecto que el perfil del equipo elige en `integrations.platform.pending_place` y la puerta pasa en
// `args.place` (`{ project: 'grupo/subgrupo/proyecto' }`). El servidor es el de ese proyecto en team-repos.json, como
// los issues de una historia (glab-api.js servidorDe). Habla por `glab api`, igual que work-items.js.

const path = require('path');
const { glab, todas, no, servidorDe, projectPath } = require('./glab-api.js');

const ETIQUETA = 'pendiente/';
const SEP = ' · ';
// GitLab no acepta un título de más de 255 caracteres: se recorta el texto (nunca la clave) y va entero en la descripción
const TITULO_MAX = 255;
const idValido = (id) => /^\d+$/.test(String(id == null ? '' : id).trim());
const etiquetas = (issue) => ((issue && issue.labels) || []).map((l) => (typeof l === 'string' ? l : l && l.name)).filter(Boolean);

/** Las clases de pendiente, las de la puerta: un issue con otra etiqueta `pendiente/…` no es de la puerta. */
function clases(ctx) {
  return require(path.join(ctx.root, 'scripts', 'lib', 'pending', 'pending.js')).KINDS;
}

/** El proyecto de los pendientes: `{ host, p }` o `{ problem }`. */
function destino(args, ctx) {
  const lugar = args.place;
  const ruta = lugar && typeof lugar === 'object' && typeof lugar.project === 'string' ? lugar.project.trim().replace(/^\/+|\/+$/g, '') : '';
  if (!ruta) return { problem: no('sin_plataforma', 'el perfil no dice en qué proyecto de GitLab viven los pendientes: integrations.platform.pending_place: { "project": "grupo/proyecto" }') };
  const segmentos = ruta.split('/');
  const id = { namespace: segmentos.slice(0, -1).join('/'), repo: segmentos[segmentos.length - 1] };
  const p = projectPath(id);
  if (!p) return { problem: no('rechazado', `el proyecto de los pendientes no tiene forma de grupo/proyecto de GitLab: ${JSON.stringify(ruta)}`) };
  const s = servidorDe(ctx, id);
  if (s.problem) return { problem: s.problem };
  return { host: s.host, p };
}

/** La clase de un issue por su etiqueta, o null si no es un pendiente de la puerta. */
function claseDe(issue, kinds) {
  const l = etiquetas(issue).find((x) => x.toLowerCase().startsWith(ETIQUETA) && kinds.includes(x.slice(ETIQUETA.length)));
  return l ? l.slice(ETIQUETA.length) : null;
}

/** `{ key, title }` de un título `<clave> · <título>`; uno escrito a mano sin clave, con la clave vacía. */
function partir(titulo) {
  const t = String(titulo || '');
  const i = t.indexOf(SEP);
  return i > 0 && !/\s/.test(t.slice(0, i)) ? { key: t.slice(0, i), title: t.slice(i + SEP.length) } : { key: '', title: t };
}

/** Los issues abiertos de una clase, todas las páginas: `{ value }` o `{ problem }` (no_medido si la lista se cortó). */
function abiertos(ctx, d, kind) {
  const l = todas(ctx, d.host, `${d.p}/issues?labels=${encodeURIComponent(ETIQUETA + kind)}&state=opened`);
  if (l.problem) return ['sin_credencial', 'red'].includes(l.problem.reason) ? l : { problem: no('no_medido', `no pude leer los pendientes ${kind}: ${l.problem.detail}`) };
  return { value: l.value.filter((i) => i && Number.isInteger(i.iid) && (i.state || 'opened') === 'opened') };
}

// la historia que crear dejó al final de la descripción (`Historia: <id>`), para devolverla al listar
const historiaDe = (ctx, texto) => require(path.join(ctx.root, 'scripts', 'lib', 'pending', 'pending.js')).historiaDeLaDescripcion(texto);
const comoPendiente = (i, kind, ctx) => { const story = historiaDe(ctx, i.description); return { id: String(i.iid), kind, ...partir(i.title), state: 'abierto', ...(story ? { story } : {}) }; };

function create(args, ctx) {
  const d = destino(args, ctx);
  if (d.problem) return d.problem;
  // la misma clave abierta es el mismo pendiente: un proceso de la noche crea cada vez sin duplicar
  const a = abiertos(ctx, d, args.kind);
  if (a.problem) return a.problem;
  const ya = a.value.find((i) => partir(i.title).key === args.key);
  if (ya) return { ok: true, value: { id: String(ya.iid), created: false } };
  const entero = `${args.key}${SEP}${args.title}`;
  const recortado = [...entero].length > TITULO_MAX;
  const title = recortado ? `${[...entero].slice(0, TITULO_MAX - 1).join('')}…` : entero;
  const description = [recortado ? args.title : null, args.detail, args.story ? `Historia: ${args.story}` : null].filter((x) => x && String(x).trim()).join('\n\n');
  const r = glab(ctx, d.host, 'POST', `${d.p}/issues`, { title, description, labels: ETIQUETA + args.kind });
  if (r.problem) return r.problem;
  const iid = r.value && r.value.iid;
  if (!Number.isInteger(iid)) return no('no_medido', 'glab creó algo, pero la respuesta no trae el número');
  const value = { id: String(iid), created: true, warnings: [] };
  // sin la etiqueta (una cuenta con permiso bajo la descarta callada) el pendiente no se encuentra después, y el proceso de
  // la noche lo crearía otra vez cada noche
  const etiqueta = ETIQUETA + args.kind;
  const quedaron = ((r.value && r.value.labels) || []).map((x) => String((x && x.name) || x || '').toLowerCase());
  if (!quedaron.includes(etiqueta.toLowerCase())) value.warnings.push(`el issue #${iid} quedó sin la etiqueta ${etiqueta}: no se va a encontrar como pendiente; agregala a mano`);
  return { ok: true, value };
}

function list(args, ctx) {
  const d = destino(args, ctx);
  if (d.problem) return d.problem;
  const kinds = clases(ctx);
  const out = [];
  for (const kind of args.kind ? [args.kind] : kinds) {
    const a = abiertos(ctx, d, kind);
    if (a.problem) return a.problem;
    out.push(...a.value.map((i) => comoPendiente(i, kind, ctx)));
  }
  // un issue con dos etiquetas de pendiente sale una vez
  const vistos = new Set();
  return { ok: true, value: out.filter((x) => (vistos.has(x.id) ? false : vistos.add(x.id))) };
}

function close(args, ctx) {
  if (!idValido(args.id)) return no('rechazado', `el pendiente no es un número de issue: ${JSON.stringify(args.id)}`);
  const d = destino(args, ctx);
  if (d.problem) return d.problem;
  const id = Number(String(args.id).trim());
  const g = glab(ctx, d.host, 'GET', `${d.p}/issues/${id}`);
  if (g.problem) return g.problem;
  if (!g.value || typeof g.value.state !== 'string') return no('no_medido', `glab no devolvió el estado del issue #${id}`);
  // sólo se cierra lo que es un pendiente: el número de otro issue no lo cierra esta puerta
  if (!claseDe(g.value, clases(ctx))) return no('rechazado', `el issue #${id} no es un pendiente (no tiene la etiqueta ${ETIQUETA}<clase>): no lo cierro`);
  if (g.value.state === 'closed') return { ok: true, value: { id: String(id), outcome: args.outcome } };
  const k = glab(ctx, d.host, 'POST', `${d.p}/issues/${id}/notes`, { body: `Cerrado como ${args.outcome}: ${args.reason}` });
  if (k.problem) return k.problem;
  const p = glab(ctx, d.host, 'PUT', `${d.p}/issues/${id}`, { state_event: 'close' });
  if (p.problem) return no(p.problem.reason, `a medias: ya quedó el comentario en el issue #${id}; falló cerrarlo: ${p.problem.detail}`);
  return { ok: true, value: { id: String(id), outcome: args.outcome } };
}

module.exports = { 'pending.create': create, 'pending.list': list, 'pending.close': close };
