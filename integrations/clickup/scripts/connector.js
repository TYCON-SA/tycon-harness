'use strict';
// connector.js — el conector de ClickUp: atiende las operaciones que declara su integration.json (las del pedido de
// trabajo, lo asignado y los pendientes del equipo, pending.js) y contesta siempre dentro del contrato de la capa. Las demás (los pedidos de cambio, la CI, la
// cola) son de la plataforma del código: contestan no_soportado.

const W = require('./work-items.js');

const no = (reason, detail) => ({ ok: false, reason, detail });

/**
 * Las tareas abiertas del workspace asignadas a la persona del token, de todas las páginas: una fila por tarea, con su
 * tipo según la lista donde está. Si no se sabe quién es la persona, o una página falla, es el «no» de esa falla: nunca
 * una lista vacía ni una cortada.
 */
async function asignados(args, ctx) {
  const p = W.preparar(args || {}, ctx, ['org']);
  if (p.problem) return p.problem;
  const { api, d } = p;
  const u = await api.pedir('GET', '/user', undefined, 'la persona del token');
  if (!u.ok) return u;
  const persona = u.body && u.body.user;
  if (!persona || !/^\d{1,20}$/.test(String(persona.id))) return no('no_medido', 'ClickUp no dijo quién es la persona del token');
  const l = await api.todas(`/team/${d.org}/task?assignees[]=${encodeURIComponent(String(persona.id))}&subtasks=true`, 'las tareas asignadas');
  if (!l.ok) return l;
  const asignado = W.cuentaDe(persona);
  const value = l.value
    .filter((t) => t && W.idValido(t.id) && !W.cerradoPorTipo(t))
    .map((t) => ({ tipo: W.tipoDeLista(t.list && t.list.id, d.lists), id: t.id, titulo: String(t.name || ''), estado: String((t.status && t.status.status) || ''), asignado, enlace: String(t.url || ''), etiquetas: W.etiquetasDe(t) || [] }));
  return { ok: true, value };
}

const OPERACIONES = { ...W, ...require('./pending.js'), 'assigned.list': asignados };

function run(operacion, args, ctx) {
  const f = OPERACIONES[operacion];
  return f ? f(args, ctx) : { ok: false, reason: 'no_soportado', detail: `ClickUp no atiende ${operacion}` };
}

module.exports = { run };
