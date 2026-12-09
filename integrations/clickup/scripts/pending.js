'use strict';
// pending.js — los pendientes del equipo en ClickUp (T-596): un pendiente es una tarea con la etiqueta
// `pendiente/<kind>` y la clave al principio del nombre (`<clave> · <título>`), como la fila del tablero. Lo llama sólo la
// puerta (scripts/lib/pending/pending.js), que ya validó los argumentos y valida lo que vuelve.
//
// Dónde: la lista que el perfil del equipo elige en `integrations.platform.pending_place` y la puerta pasa en
// `args.place` (`{ list: '<id de lista>' }`). El token es el de la persona, como el de los pedidos de trabajo
// (work-items.js `credencial`). Cerrar pasa la tarea al estado cerrado de su lista, el que la lista declara de tipo
// `closed` (o `done`): no hace falta configurarlo.

const path = require('path');
const W = require('./work-items.js');
const { cliente } = require('./clickup-api.js');

const no = (reason, detail) => ({ ok: false, reason, detail });
const ETIQUETA = 'pendiente/';
const SEP = ' · ';
const ID = /^[A-Za-z0-9]{1,64}$/;
const nombres = (t) => ((t && t.tags) || []).map((x) => String((x && x.name) || x || '').toLowerCase()).filter(Boolean);

/** Las clases de pendiente, las de la puerta: una tarea con otra etiqueta `pendiente/…` no es de la puerta. */
// la historia que crear dejó al final de la descripción (`Historia: <id>`), para devolverla al listar
const historiaDe = (ctx, texto) => require(path.join(ctx.root, 'scripts', 'lib', 'pending', 'pending.js')).historiaDeLaDescripcion(texto);
const clases = (ctx) => require(path.join(ctx.root, 'scripts', 'lib', 'pending', 'pending.js')).KINDS;

/** La lista de los pendientes y el cliente con el token: `{ api, lista }` o `{ problem }`. */
function preparar(args, ctx) {
  const lugar = args.place;
  const lista = lugar && typeof lugar === 'object' && lugar.list !== undefined && lugar.list !== null ? String(lugar.list).trim() : '';
  if (!lista) return { problem: no('sin_plataforma', 'el perfil no dice en qué lista de ClickUp viven los pendientes: integrations.platform.pending_place: { "list": "<id de lista>" }') };
  if (!ID.test(lista)) return { problem: no('rechazado', `la lista de los pendientes no es un id de lista de ClickUp: ${JSON.stringify(lista)}`) };
  const k = W.credencial(ctx);
  if (k.problem) return k;
  return { api: cliente(k.token, ctx.env), lista };
}

/** La clase de una tarea por su etiqueta, o null si no es un pendiente de la puerta. */
function claseDe(t, kinds) {
  const l = nombres(t).find((x) => x.startsWith(ETIQUETA) && kinds.includes(x.slice(ETIQUETA.length)));
  return l ? l.slice(ETIQUETA.length) : null;
}

/** `{ key, title }` de un nombre `<clave> · <título>`; uno escrito a mano sin clave, con la clave vacía. */
function partir(nombre) {
  const t = String(nombre || '');
  const i = t.indexOf(SEP);
  return i > 0 && !/\s/.test(t.slice(0, i)) ? { key: t.slice(0, i), title: t.slice(i + SEP.length) } : { key: '', title: t };
}

/** Las tareas abiertas de una clase en la lista, de todas las páginas: `{ ok, value }` o el «no» (nunca a medias). */
async function abiertas(p, kind) {
  // con las subtareas y las tareas de otra lista agregadas a ésta: un pendiente que alguien movió ahí sigue abierto, y
  // no verlo duplicaría su clave al crear
  const l = await p.api.todas(`/list/${p.lista}/task?tags[]=${encodeURIComponent(ETIQUETA + kind)}&subtasks=true&include_timl=true&include_markdown_description=true`, `los pendientes ${kind}`);
  if (!l.ok) return l;
  return { ok: true, value: l.value.filter((t) => t && ID.test(String(t.id)) && !W.cerradoPorTipo(t) && nombres(t).includes(ETIQUETA + kind)) };
}

async function create(args, ctx) {
  const p = preparar(args, ctx);
  if (p.problem) return p.problem;
  // la misma clave abierta es el mismo pendiente: un proceso de la noche crea cada vez sin duplicar
  const a = await abiertas(p, args.kind);
  if (!a.ok) return a;
  const ya = a.value.find((t) => partir(t.name).key === args.key);
  if (ya) return { ok: true, value: { id: String(ya.id), created: false } };
  const descripcion = [args.detail, args.story ? `Historia: ${args.story}` : null].filter((x) => x && String(x).trim()).join('\n\n');
  const r = await p.api.pedir('POST', `/list/${p.lista}/task`, { name: `${args.key}${SEP}${args.title}`, markdown_description: descripcion, tags: [ETIQUETA + args.kind] }, `la lista ${p.lista}`);
  // cortado después de mandarlo: la tarea pudo haberse creado; el próximo create la encuentra por su clave
  if (!r.ok) return r;
  const id = r.body && typeof r.body.id === 'string' && ID.test(r.body.id) ? r.body.id : null;
  if (!id) return no('no_medido', 'ClickUp creó algo, pero la respuesta no trae el id de la tarea');
  const value = { id, created: true, warnings: [] };
  // sin la etiqueta el pendiente no se encuentra después, y el proceso de la noche lo crearía otra vez cada noche
  if (!nombres(r.body).includes(ETIQUETA + args.kind)) value.warnings.push(`la tarea ${id} quedó sin la etiqueta ${ETIQUETA + args.kind}: no se va a encontrar como pendiente; agregala a mano`);
  return { ok: true, value };
}

async function list(args, ctx) {
  const p = preparar(args, ctx);
  if (p.problem) return p.problem;
  const out = [];
  const vistos = new Set();
  for (const kind of args.kind ? [args.kind] : clases(ctx)) {
    const a = await abiertas(p, kind);
    if (!a.ok) return a;
    // una tarea con dos etiquetas de pendiente sale una vez
    for (const t of a.value) {
      if (vistos.has(t.id)) continue;
      vistos.add(t.id);
      // crear la escribe en markdown_description; sin ella (otra versión de la API), en el texto plano
      const story = historiaDe(ctx, t.markdown_description || t.text_content || t.description);
      out.push({ id: String(t.id), kind, ...partir(t.name), state: 'abierto', ...(story ? { story } : {}) });
    }
  }
  return { ok: true, value: out };
}

async function close(args, ctx) {
  const p = preparar(args, ctx);
  if (p.problem) return p.problem;
  const id = String(args.id == null ? '' : args.id).trim();
  if (!ID.test(id)) return no('rechazado', `el pendiente no es un id de tarea de ClickUp: ${JSON.stringify(args.id)}`);
  const g = await p.api.pedir('GET', `/task/${id}`, undefined, `la tarea ${id}`);
  if (!g.ok) return g;
  // sólo se cierra un pendiente de la lista de los pendientes: el id de otra tarea no lo cierra esta puerta. Cuenta la
  // tarea de otra lista agregada a ésta (sus `locations`): la lista la muestra, así que se tiene que poder cerrar
  const enLaLista = g.body && ((g.body.list && String(g.body.list.id) === p.lista)
    || (Array.isArray(g.body.locations) && g.body.locations.some((x) => x && String(x.id) === p.lista)));
  if (!g.body || !claseDe(g.body, clases(ctx)) || !enLaLista) {
    return no('rechazado', `la tarea ${id} no es un pendiente de la lista ${p.lista}: no la cierro`);
  }
  if (W.cerradoPorTipo(g.body)) return { ok: true, value: { id, outcome: args.outcome } };
  // el estado cerrado sale de la lista propia de la tarea: los estados son de cada lista, y una agregada sigue en la suya
  const propia = g.body.list && ID.test(String(g.body.list.id)) ? String(g.body.list.id) : p.lista;
  const l = await p.api.pedir('GET', `/list/${propia}`, undefined, `la lista ${propia}`);
  if (!l.ok) return l;
  const estados = (l.body && Array.isArray(l.body.statuses)) ? l.body.statuses : [];
  const cerrado = estados.find((s) => s && s.type === 'closed') || estados.find((s) => s && s.type === 'done');
  if (!cerrado || typeof cerrado.status !== 'string') return no('no_medido', `la lista ${propia} no tiene un estado cerrado: no sé a qué estado pasar el pendiente`);
  const k = await p.api.pedir('POST', `/task/${id}/comment`, { comment_text: `Cerrado como ${args.outcome}: ${args.reason}`, notify_all: false }, `la tarea ${id}`);
  if (!k.ok) return k;
  const s = await p.api.pedir('PUT', `/task/${id}`, { status: cerrado.status }, `la tarea ${id}`);
  if (!s.ok) return no(s.reason, `a medias: ya quedó el comentario en la tarea ${id}; falló cerrarla: ${s.detail}`);
  return { ok: true, value: { id, outcome: args.outcome } };
}

module.exports = { 'pending.create': create, 'pending.list': list, 'pending.close': close };
