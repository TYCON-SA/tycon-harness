'use strict';
// pending.js — los pendientes del equipo en Azure DevOps: un pedido de trabajo (de fábrica, una Task, que tienen las
// cuatro plantillas de proceso) con la etiqueta `pendiente/<kind>` y la clave al principio del título («<clave> ·
// <título>»), igual que la fila del tablero. Dónde: `args.place` (`{ project, org?, type? }`), que la puerta
// (scripts/lib/pending/pending.js) lee del perfil del equipo; sin `org`, la organización de la máquina (`ado.org`).
// Habla con az por lo mismo que los pedidos de trabajo (work-items.js), comando por comando:
//
//   listar:  az devops invoke --organization <org> --area wit --resource wiql --route-parameters project=<proyecto> --http-method POST --in-file <consulta> --api-version 7.1 --output json
//            az devops invoke --organization <org> --area wit --resource workitemsbatch --http-method POST --in-file <ids y campos> --api-version 7.1 --output json   (de a 200)
//            az devops invoke --organization <org> --area wit --resource workItemTypeStates --route-parameters project=<proyecto> type=<tipo> --api-version 7.1 --output json
//   crear:   (listar) y az boards work-item create --organization <org> --project <proyecto> --type <tipo> --title <clave · título> --fields System.Tags=pendiente/<kind> [System.Description=@<archivo>] --output json
//   cerrar:  az boards work-item show --organization <org> --id <id> --output json   (y los estados de su tipo)
//            az boards work-item update --organization <org> --id <id> --state <estado> --discussion <motivo> --output json
//
// Abierto o cerrado sale de la categoría del estado en el proceso (Completed o Removed es cerrado), no de su nombre. Al
// cerrar, `hecho` va al primer estado Completed del tipo y `descartado` al primero Removed (Basic no tiene: va a
// Completed, con el motivo en el comentario). Una lectura que no se pudo hacer entera es `no_medido`, nunca una lista vacía.

const fs = require('fs');
const os = require('os');
const path = require('path');

const ETIQUETA = 'pendiente/';
const SEP = ' · ';
const TITULO_MAX = 255;
const TIPO = 'Task';
const LOTE = 200;
const CERRADAS = ['Completed', 'Removed'];

const W = () => require('./work-items.js').internos;
const no = (reason, detail) => ({ ok: false, reason, detail });
// la historia que crear dejó al final de la descripción (`Historia: <id>`), para devolverla al listar
const historiaDe = (ctx, texto) => require(path.join(ctx.root, 'scripts', 'lib', 'pending', 'pending.js')).historiaDeLaDescripcion(texto);
const kinds = (ctx) => require(path.join(ctx.root, 'scripts', 'lib', 'pending', 'pending.js')).KINDS;
const tagsDe = (f) => String((f && f['System.Tags']) || '').split(';').map((t) => t.trim().toLowerCase()).filter(Boolean);

/** La organización, el proyecto y el tipo de los pendientes: `{ org, project, type }` o `{ problem }`. */
function lugar(args, ctx) {
  const place = args && args.place && typeof args.place === 'object' ? args.place : {};
  const project = typeof place.project === 'string' ? place.project.trim() : '';
  if (!project) return { problem: no('sin_plataforma', 'el perfil no dice en qué proyecto de Azure DevOps viven los pendientes: integrations.platform.pending_place: { "project": "<proyecto>" }') };
  if (!W().proyectoConForma(project)) return { problem: no('rechazado', 'el proyecto de los pendientes no tiene forma de nombre de proyecto de Azure DevOps') };
  const type = place.type == null ? TIPO : String(place.type).trim();
  if (!W().tipoConForma(type)) return { problem: no('rechazado', 'el tipo de los pendientes no tiene forma de nombre de tipo') };
  let org = place.org;
  if (!org) {
    const rota = ctx.configProblem('ado');
    if (rota) return { problem: no('no_medido', `no pude leer la configuración de esta máquina: ${rota}`) };
    org = ctx.configValue('ado.org');
  }
  if (!org) return { problem: no('sin_credencial', 'falta la organización de Azure DevOps: org en integrations.platform.pending_place, o harness.js config set ado.org <organización>') };
  const o = W().orgDe(org);
  return o.problem ? { problem: o.problem } : { org: o.org, project, type };
}

/** Los estados del tipo con su categoría: `{ value: Map<nombre, categoría> }` o `{ problem }`. */
function estados(ctx, l) {
  const e = W().azJson(ctx, ['devops', 'invoke', '--organization', l.org, '--area', 'wit', '--resource', 'workItemTypeStates',
    '--route-parameters', `project=${l.project}`, `type=${l.type}`, '--api-version', '7.1', '--output', 'json']);
  if (e.problem) return { problem: no('no_medido', `no pude leer los estados de ${l.type} en ${l.project}: ${e.problem.detail}`) };
  const filas = (e.value && Array.isArray(e.value.value)) ? e.value.value : null;
  if (!filas || !filas.length) return { problem: no('no_medido', `Azure DevOps no devolvió los estados de ${l.type} en ${l.project}`) };
  return { value: new Map(filas.filter((x) => x && typeof x.name === 'string').map((x) => [x.name, x.category])) };
}

/** Un pedido como pendiente: `{ id, kind, key, title, state }`, o null si no es un pendiente o no trae la clave adelante. */
function comoPendiente(w, tipos, cats) {
  const f = (w && w.fields) || {};
  const tags = tagsDe(f);
  const kind = tipos.find((k) => tags.includes(`${ETIQUETA}${k}`.toLowerCase()));
  const t = typeof f['System.Title'] === 'string' ? f['System.Title'] : '';
  const i = t.indexOf(SEP);
  if (!kind || i <= 0 || !Number.isInteger(w.id)) return null;
  return { id: String(w.id), kind, key: t.slice(0, i), title: t.slice(i + SEP.length), state: CERRADAS.includes(cats.get(f['System.State'])) ? 'cerrado' : 'abierto' };
}

/** Los pendientes abiertos de esos tipos: `{ value }` o `{ problem }` (no_medido si no se leyeron enteros). */
function abiertos(ctx, l, tipos) {
  const cats = estados(ctx, l);
  if (cats.problem) return cats;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'az-pend-'));
  try {
    const consulta = path.join(dir, 'consulta.json');
    // sin [System.TeamProject] = @project la ruta del proyecto no acota: volverían pedidos de toda la organización
    // una etiqueta entera por tipo: CONTAINS sobre las etiquetas compara la etiqueta completa, no un prefijo. Los tipos son
    // los de la puerta (letras y guiones), así que entran a la consulta sin escapar
    const etiquetas = tipos.map((k) => `[System.Tags] CONTAINS '${ETIQUETA}${k}'`).join(' OR ');
    // sin los cerrados: si no, cada alta lee toda la historia, crece sin tope y pasado el límite de resultados de Azure la
    // lista queda «no medida». Los estados cerrados son los de categoría cerrada que ya se leyeron (con la comilla doblada)
    const cerrados = [...cats.value].filter(([, c]) => CERRADAS.includes(c)).map(([n]) => `'${String(n).replace(/'/g, "''")}'`);
    const sinCerrados = cerrados.length ? ` AND [System.State] NOT IN (${cerrados.join(', ')})` : '';
    fs.writeFileSync(consulta, JSON.stringify({ query: `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.WorkItemType] = '${l.type}' AND (${etiquetas})${sinCerrados}` }));
    const q = W().azJson(ctx, ['devops', 'invoke', '--organization', l.org, '--area', 'wit', '--resource', 'wiql', '--route-parameters', `project=${l.project}`,
      '--http-method', 'POST', '--in-file', consulta, '--api-version', '7.1', '--output', 'json']);
    if (q.problem) return { problem: no('no_medido', `no pude buscar los pendientes de ${l.project}: ${q.problem.detail}`) };
    const lista = q.value && q.value.workItems;
    if (!Array.isArray(lista)) return { problem: no('no_medido', 'la búsqueda no devolvió la lista de pedidos') };
    const ids = [...new Set(lista.map((w) => w && w.id).filter(Number.isInteger))];
    const out = [];
    for (let i = 0; i < ids.length; i += LOTE) {
      const parte = ids.slice(i, i + LOTE);
      const cuerpo = path.join(dir, `lote-${i}.json`);
      fs.writeFileSync(cuerpo, JSON.stringify({ ids: parte, fields: ['System.Id', 'System.Title', 'System.State', 'System.Tags', 'System.Description'] }));
      const b = W().azJson(ctx, ['devops', 'invoke', '--organization', l.org, '--area', 'wit', '--resource', 'workitemsbatch',
        '--http-method', 'POST', '--in-file', cuerpo, '--api-version', '7.1', '--output', 'json']);
      if (b.problem) return { problem: no('no_medido', `no pude leer los pendientes de ${l.project}: ${b.problem.detail}`) };
      const leidos = b.value && Array.isArray(b.value.value) ? b.value.value : null;
      if (!leidos) return { problem: no('no_medido', 'la lectura de los pendientes no devolvió la lista de pedidos') };
      // uno que falta (borrado entre la búsqueda y la lectura, o sin permiso) puede ser el de la clave: la lista no es entera
      if (leidos.length !== parte.length) return { problem: no('no_medido', `la lectura devolvió ${leidos.length} de ${parte.length} pendientes de ${l.project}`) };
      for (const w of leidos) {
        const p = comoPendiente(w, tipos, cats.value);
        const story = p && historiaDe(ctx, ((w && w.fields) || {})['System.Description']);
        if (p && p.state === 'abierto') out.push(story ? { ...p, story } : p);
      }
    }
    return { value: out };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** Los argumentos de az para crear el pendiente, y los archivos que hay que borrar después. */
function pedidoDeCrear(l, args) {
  const pares = [['System.Tags', `${ETIQUETA}${args.kind}`]];
  // Azure DevOps no acepta un título de más de 255 caracteres: se recorta el texto (nunca la clave) y va entero en la
  // descripción
  const entero = `${args.key}${SEP}${args.title}`;
  const recortado = [...entero].length > TITULO_MAX;
  const titulo = recortado ? `${[...entero].slice(0, TITULO_MAX - 1).join('')}…` : entero;
  const descripcion = [recortado ? args.title : null, args.detail, args.story ? `Historia: ${args.story}` : null].filter((x) => x && String(x).trim()).join('\n\n');
  if (descripcion) pares.push(['System.Description', descripcion]);
  const campos = W().camposConArchivos(pares, ['System.Description']);
  const v = W().valor;
  return { args: ['boards', 'work-item', 'create', '--organization', l.org, '--project', v(l.project), '--type', v(l.type), '--title', v(titulo),
    '--fields', ...campos.salida, '--output', 'json'], limpiar: campos.limpiar };
}

function create(args, ctx) {
  const l = lugar(args, ctx);
  if (l.problem) return l.problem;
  const hay = abiertos(ctx, l, [args.kind]);
  if (hay.problem) return hay.problem;
  const igual = hay.value.find((p) => p.key === args.key);
  if (igual) return { ok: true, value: { id: igual.id, created: false } };
  const pedido = pedidoDeCrear(l, args);
  let r;
  try { r = W().azJson(ctx, pedido.args); } finally { pedido.limpiar(); }
  if (r.problem) return r.problem;
  const id = r.value && r.value.id;
  if (!Number.isInteger(id)) return no('no_medido', 'az creó algo, pero la respuesta no trae el id');
  const value = { id: String(id), created: true, url: `${l.org}/${encodeURIComponent(l.project)}/_workitems/edit/${id}`, warnings: [] };
  if (!tagsDe(r.value.fields).includes(`${ETIQUETA}${args.kind}`)) value.warnings.push(`el pedido #${id} quedó sin la etiqueta ${ETIQUETA}${args.kind}: no se va a encontrar como pendiente; agregala a mano`);
  return { ok: true, value };
}

function list(args, ctx) {
  const l = lugar(args, ctx);
  if (l.problem) return l.problem;
  const hay = abiertos(ctx, l, args.kind ? [args.kind] : kinds(ctx));
  return hay.problem || { ok: true, value: hay.value };
}

function close(args, ctx) {
  const l = lugar(args, ctx);
  if (l.problem) return l.problem;
  const id = String(args.id == null ? '' : args.id).trim();
  if (!/^\d+$/.test(id)) return no('rechazado', `el id de un pendiente de Azure DevOps es el número del pedido: ${JSON.stringify(args.id)}`);
  const cats = estados(ctx, l);
  if (cats.problem) return cats.problem;
  const s = W().azJson(ctx, ['boards', 'work-item', 'show', '--organization', l.org, '--id', id, '--output', 'json']);
  if (s.problem) return s.problem;
  const f = (s.value && s.value.fields) || {};
  // Azure DevOps resuelve el proyecto y el tipo sin distinguir mayúsculas, y devuelve el nombre como está escrito allá
  const igual = (a, b) => typeof a === 'string' && a.toLowerCase() === String(b).toLowerCase();
  const p = igual(f['System.TeamProject'], l.project) && igual(f['System.WorkItemType'], l.type) ? comoPendiente(s.value, kinds(ctx), cats.value) : null;
  if (!p || p.state !== 'abierto') return no('no_encontrado', `no hay un pendiente abierto #${id} en ${l.project}`);
  const nombres = [...cats.value.entries()];
  const de = (cat) => (nombres.find(([, c]) => c === cat) || [])[0];
  const estado = args.outcome === 'descartado' ? (de('Removed') || de('Completed')) : de('Completed');
  if (!estado) return no('no_medido', `${l.type} en ${l.project} no tiene un estado cerrado`);
  const u = W().azJson(ctx, ['boards', 'work-item', 'update', '--organization', l.org, '--id', id, '--state', W().valor(estado),
    '--discussion', W().valor(`${args.outcome === 'hecho' ? 'Hecho' : 'Descartado'}: ${args.reason}`), '--output', 'json']);
  if (u.problem) return u.problem;
  return { ok: true, value: { id, outcome: args.outcome } };
}

module.exports = { 'pending.create': create, 'pending.list': list, 'pending.close': close };
Object.defineProperty(module.exports, 'pedidoDeCrear', { value: pedidoDeCrear, enumerable: false });
