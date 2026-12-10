'use strict';
// pending.js — los pendientes del equipo en GitHub: un issue con la etiqueta `pendiente/<kind>` y la clave al principio
// del título («<clave> · <título>»), igual que la fila del tablero. Dónde: `args.place.repo` (`dueño/nombre`), que la
// puerta (scripts/lib/pending/pending.js) lee del perfil del equipo. Habla por gh-api.js, como los pedidos de trabajo.
//
// Listar trae sólo los abiertos, de todas las páginas; una lectura que no se pudo hacer entera es `no_medido`, nunca una
// lista vacía. Crear busca la clave entre los abiertos antes de crear: con la misma clave abierta devuelve ese issue.
// Cerrar sólo cierra un issue abierto con la etiqueta de un pendiente: un pedido de trabajo no se cierra por esta puerta.

const path = require('path');
const { gh, no, esRepoGithub } = require('./gh-api.js');

const ETIQUETA = 'pendiente/';
const SEP = ' · ';
const TITULO_MAX = 256;
// GitHub no pagina más allá de esto en la API de issues; más páginas no se leen y la lista no es entera
const PAGINAS_MAX = 100;

const kinds = (ctx) => require(path.join(ctx.root, 'scripts', 'lib', 'pending', 'pending.js')).KINDS;
const etiquetas = (issue) => ((issue && issue.labels) || []).map((l) => (typeof l === 'string' ? l : l && l.name)).filter(Boolean);
// la historia que crear dejó al final de la descripción (`Historia: <id>`), para devolverla al listar
const historiaDe = (ctx, texto) => require(path.join(ctx.root, 'scripts', 'lib', 'pending', 'pending.js')).historiaDeLaDescripcion(texto);
const deKind = (issue, kind) => etiquetas(issue).some((l) => l.toLowerCase() === `${ETIQUETA}${kind}`.toLowerCase());

/** El repo de los pendientes: `{ repo }` o `{ problem }`. Nunca el de la carpeta actual: lo elige el perfil. */
function repoDe(args) {
  const place = args && args.place && typeof args.place === 'object' ? args.place : {};
  const repo = String(place.repo || '').trim();
  if (esRepoGithub(repo)) return { repo };
  return { problem: no('sin_plataforma', 'el perfil no dice en qué repo de GitHub viven los pendientes: integrations.platform.pending_place: { "repo": "dueño/nombre" }') };
}

/** Un issue como pendiente de `kind`, o null si su título no trae la clave adelante. */
function comoPendiente(issue, kind) {
  const t = typeof issue.title === 'string' ? issue.title : '';
  const i = t.indexOf(SEP);
  if (i <= 0) return null;
  return { id: String(issue.number), kind, key: t.slice(0, i), title: t.slice(i + SEP.length), state: 'abierto' };
}

/** Los pendientes abiertos de esos tipos: `{ value }` o `{ problem }` (no_medido si no se leyeron enteros). */
function abiertos(ctx, repo, tipos) {
  const out = [];
  for (const kind of tipos) {
    for (let pagina = 1; ; pagina++) {
      if (pagina > PAGINAS_MAX) return { problem: no('no_medido', `los pendientes ${kind} pasan de ${PAGINAS_MAX} páginas: no los leí enteros`) };
      const g = gh(ctx, 'GET', `repos/${repo}/issues?labels=${encodeURIComponent(`${ETIQUETA}${kind}`)}&state=open&per_page=100&page=${pagina}`);
      if (g.problem) return { problem: no('no_medido', `no pude leer los pendientes ${kind} de ${repo}: ${g.problem.detail}`) };
      if (!Array.isArray(g.value)) return { problem: no('no_medido', 'la lectura de los pendientes no devolvió la lista de issues') };
      for (const i of g.value) {
        // un pull request no es un pendiente; la etiqueta se relee exacta y el estado también
        if (!i || i.pull_request || !Number.isInteger(i.number) || i.state !== 'open' || !deKind(i, kind)) continue;
        const p = comoPendiente(i, kind);
        const story = p && historiaDe(ctx, i.body);
        if (p && !out.some((x) => x.id === p.id)) out.push(story ? { ...p, story } : p);
      }
      if (g.value.length < 100) break;
    }
  }
  return { value: out };
}

function create(args, ctx) {
  const d = repoDe(args);
  if (d.problem) return d.problem;
  const hay = abiertos(ctx, d.repo, [args.kind]);
  if (hay.problem) return hay.problem;
  const igual = hay.value.find((p) => p.key === args.key);
  if (igual) return { ok: true, value: { id: igual.id, created: false } };
  // GitHub no acepta un título de más de 256 caracteres: se recorta el texto (nunca la clave) y va entero en la descripción
  const entero = `${args.key}${SEP}${args.title}`;
  const recortado = [...entero].length > TITULO_MAX;
  const title = recortado ? `${[...entero].slice(0, TITULO_MAX - 1).join('')}…` : entero;
  const body = [recortado ? args.title : null, args.detail, args.story ? `Historia: ${args.story}` : null].filter((x) => x && String(x).trim()).join('\n\n');
  const etiqueta = `${ETIQUETA}${args.kind}`;
  const r = gh(ctx, 'POST', `repos/${d.repo}/issues`, { title, body, labels: [etiqueta] });
  if (r.problem) return r.problem;
  const n = r.value && r.value.number;
  if (!Number.isInteger(n)) return no('no_medido', 'gh creó algo, pero la respuesta no trae el número');
  const value = { id: String(n), created: true, url: `https://github.com/${d.repo}/issues/${n}`, warnings: [] };
  // sin la etiqueta (la cuenta no puede crearla) el pendiente no se encuentra después, y se crearía otra vez
  if (!deKind(r.value, args.kind)) value.warnings.push(`el issue #${n} quedó sin la etiqueta ${etiqueta}: no se va a encontrar como pendiente; agregala a mano`);
  return { ok: true, value };
}

function list(args, ctx) {
  const d = repoDe(args);
  if (d.problem) return d.problem;
  const hay = abiertos(ctx, d.repo, args.kind ? [args.kind] : kinds(ctx));
  return hay.problem || { ok: true, value: hay.value };
}

function close(args, ctx) {
  const d = repoDe(args);
  if (d.problem) return d.problem;
  const id = String(args.id == null ? '' : args.id).trim();
  if (!/^\d+$/.test(id)) return no('rechazado', `el id de un pendiente de GitHub es el número del issue: ${JSON.stringify(args.id)}`);
  const g = gh(ctx, 'GET', `repos/${d.repo}/issues/${id}`);
  if (g.problem) return g.problem;
  const i = g.value || {};
  // el mismo criterio que la lista: abierto, con la etiqueta de un tipo y la clave adelante en el título
  if (i.pull_request || i.state !== 'open' || !kinds(ctx).some((k) => deKind(i, k) && comoPendiente(i, k))) return no('no_encontrado', `no hay un pendiente abierto #${id} en ${d.repo}`);
  const k = gh(ctx, 'POST', `repos/${d.repo}/issues/${id}/comments`, { body: `${args.outcome === 'hecho' ? 'Hecho' : 'Descartado'}: ${args.reason}` });
  if (k.problem) return k.problem;
  const p = gh(ctx, 'PATCH', `repos/${d.repo}/issues/${id}`, { state: 'closed', state_reason: args.outcome === 'hecho' ? 'completed' : 'not_planned' });
  // el motivo ya quedó comentado: el «no» lo dice, para que repetirlo no lo comente dos veces sin saberlo
  if (p.problem) return no(p.problem.reason, `a medias: el motivo ya quedó comentado en el issue #${id}; falló el cierre: ${p.problem.detail}`);
  return { ok: true, value: { id, outcome: args.outcome } };
}

module.exports = { 'pending.create': create, 'pending.list': list, 'pending.close': close };
