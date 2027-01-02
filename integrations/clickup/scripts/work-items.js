'use strict';
// work-items.js — el pedido de trabajo de la historia en ClickUp: una tarea. El tipo lo da la lista donde nace (`lists:`
// de la configuración: `story`, `bug` y `epic`), el estado es el de la lista, la estimación va al tiempo estimado de la
// tarea y las horas al registro de tiempo. Lo que una tarea no recibe por este camino (la prioridad, un campo propio, una
// estimación en puntos) no se carga en silencio: vuelve en `unsupported` con su nombre y el motivo `no_soportado`.
//
// Dónde: `org` (el workspace) y `lists` en `.tycon/work-items.yaml` (scripts/lib/platform/work-items-config.js). El token
// es de cada persona (`clickup.token`, o TYCON_CLICKUP_TOKEN): sin él, ninguna operación llama a la API.

const path = require('path');
const { cliente } = require('./clickup-api.js');
const { htmlAMarkdown } = require('./html-to-markdown.js');

const no = (reason, detail) => ({ ok: false, reason, detail });
// un id de tarea de ClickUp: letras sin tilde y números (llega a la dirección de la API)
const ID = /^[A-Za-z0-9]{1,64}$/;
const idValido = (id) => ID.test(String(id == null ? '' : id).trim());
const CARGAR = 'harness.js config set clickup.token';
const noSoportado = (field, detail) => ({ field, reason: 'no_soportado', detail });
const camposPropios = (fields) => Object.keys(fields && typeof fields === 'object' ? fields : {}).map((k) => noSoportado(k, `el arnés no carga el campo ${k} en una tarea de ClickUp`));
const igual = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const cerradoPorTipo = (t) => Boolean(t && t.status && ['done', 'closed'].includes(String(t.status.type)));
const presente = (x) => x !== undefined && x !== null && String(x) !== '';

/** El token de la persona, sin llamar a la API: `{ token }` o `{ problem }` (sin_credencial con el comando para cargarlo). */
function credencial(ctx) {
  const s = ctx.secretState('clickup.token');
  const token = s.present ? ctx.readSecret('clickup.token') : null;
  if (!token) return { problem: no('sin_credencial', `falta tu token de ClickUp (${s.estado || 'falta'}): guardalo con ${CARGAR} (se pega en la terminal, sin eco)`) };
  return { token };
}

/**
 * La configuración del repo de historias: `{ c, org, lists, warnings }` o `{ problem }`. `necesita` nombra lo que la
 * operación no puede no tener (`org`). Si quien llama nombró el conector, el espacio de trabajo es el del pedido (`org`)
 * y la configuración de la carpeta no se mira.
 */
function destino(args, ctx, necesita = []) {
  if (ctx.named) {
    const suyo = presente(args.org) ? String(args.org).trim() : '';
    if (necesita.includes('org') && !/^\d{1,20}$/.test(suyo)) return { problem: no('sin_plataforma', 'falta el workspace de ClickUp en el pedido: org, con el número del workspace') };
    return { c: {}, org: suyo, lists: {}, warnings: [] };
  }
  const W = require(path.join(ctx.root, 'scripts', 'lib', 'platform', 'work-items-config.js'));
  const leido = W.read(args.repoDir || process.cwd());
  if (leido.problem) return { problem: no('no_medido', `no pude leer la configuración del pedido de trabajo: ${leido.problem}`) };
  const c = leido.config || {};
  const org = presente(c.org) ? String(c.org).trim() : '';
  if (necesita.includes('org') && !/^\d{1,20}$/.test(org)) return { problem: no('sin_plataforma', 'el repo no dice el workspace de ClickUp: org: <id del workspace> en .tycon/work-items.yaml') };
  const lists = {};
  const bloque = c.lists && typeof c.lists === 'object' ? c.lists : {};
  if (c.lists !== undefined && c.lists !== '' && !(c.lists && typeof c.lists === 'object')) return { problem: no('no_medido', 'lists en .tycon/work-items.yaml es un bloque con story, bug y epic (ids de lista)') };
  for (const [k, v] of Object.entries(bloque)) {
    if (!presente(v)) continue;
    if (!idValido(v)) return { problem: no('no_medido', `lists.${k} en .tycon/work-items.yaml no es un id de lista: ${JSON.stringify(v)}`) };
    lists[k] = String(v).trim();
  }
  const warnings = (leido.unknown || []).length ? [`${path.basename(leido.file)} trae claves que no conozco: ${leido.unknown.join(', ')}`] : [];
  return { c, org, lists, warnings };
}

/** Lo que toda operación pide antes de hablar con la API: el token y la configuración. `{ api, d }` o `{ problem }`. */
function preparar(args, ctx, necesita) {
  const k = credencial(ctx);
  if (k.problem) return k;
  const d = destino(args, ctx, necesita);
  if (d.problem) return d;
  return { api: cliente(k.token, ctx.env, ctx.deadlineMs), d };
}

/** La clave de `lists` de un tipo de pedido: el error y la épica tienen la suya; lo demás es una historia. */
function claveDeTipo(tipo) {
  const t = String(tipo || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  if (/^(bug|error|defecto)$/.test(t)) return 'bug';
  if (/^(epic|epica)$/.test(t)) return 'epic';
  return 'story';
}

/** El tipo de una tarea por la lista donde está, para lo asignado. */
function tipoDeLista(listId, lists) {
  const id = String(listId || '');
  if (id && id === lists.story) return 'historia';
  if (id && id === lists.bug) return 'error';
  if (id && id === lists.epic) return 'épica';
  return 'tarea';
}

// ── la estimación: el tiempo estimado de la tarea, en milisegundos ──
/** Las horas de una estimación, o null si su unidad no es tiempo y no trae sus horas. */
function horasDe(e) {
  if (typeof e.hours === 'number') return e.hours;
  if (e.unit === 'hours') return e.value;
  return null;
}

/** El tiempo estimado que va en el pedido (`{ time_estimate }`), o lo que no se pudo, en `value.unsupported`. */
function estimacion(e, value) {
  if (!e) return {};
  const h = horasDe(e);
  if (h === null) {
    value.unsupported = [...(value.unsupported || []), noSoportado('estimate', `ClickUp guarda tiempo, no puntos: la estimación en ${e.unit} sin sus horas no se cargó`)];
    return {};
  }
  Object.assign(value, { estimateAs: 'field', estimateField: 'el tiempo estimado' });
  return { time_estimate: Math.round(h * 3600 * 1000) };
}

/**
 * El épico de un pedido: `{ id, mapeado }`, con el id que traduce `epic_links` (mapeado true) o el que vino (false).
 * null si no vino ninguno.
 */
function epicoDe(args, c) {
  if (!presente(args.epic)) return null;
  const mapa = c.epic_links && typeof c.epic_links === 'object' ? c.epic_links : {};
  const traducido = mapa[String(args.epic).trim()];
  if (presente(traducido)) return { id: String(traducido).trim(), mapeado: true };
  return { id: String(args.epic).trim(), mapeado: false };
}

async function create(args, ctx) {
  const p = preparar(args, ctx);
  if (p.problem) return p.problem;
  if (typeof args.title !== 'string' || !args.title.trim()) return no('rechazado', 'falta el título del pedido de trabajo');
  const { api, d } = p;
  const { c } = d;
  const clave = claveDeTipo(args.type || c.type);
  const lista = d.lists[clave];
  if (!lista) return no('sin_plataforma', `el repo no dice en qué lista de ClickUp van los pedidos de tipo ${clave}: lists: con ${clave}: <id de lista> en .tycon/work-items.yaml`);
  const tags = [...new Set([...String(c.default_tags || '').split(/[;,]/), ...(Array.isArray(args.tags) ? args.tags : [])].map((t) => String(t).trim()).filter(Boolean))];
  // ClickUp no dibuja HTML en markdown_description: lo que llega en HTML se pasa a markdown
  const descripcion = [htmlAMarkdown(args.description), args.acceptance ? `## Criterios de aceptación\n\n${htmlAMarkdown(args.acceptance)}` : null].filter((x) => x && String(x).trim()).join('\n\n');
  const warnings = [...d.warnings];
  const value = { warnings, unsupported: [] };
  if (presente(args.priority)) value.unsupported.push(noSoportado('Prioridad', 'la prioridad de la historia no pasa a la tarea de ClickUp'));
  value.unsupported.push(...camposPropios(args.fields));
  const cuerpo = { name: args.title, markdown_description: descripcion, tags, ...estimacion(args.estimate, value) };
  const r = await api.pedir('POST', `/list/${lista}/task`, cuerpo, `la lista ${lista}`);
  // cortado después de mandarlo: la tarea pudo haberse creado, y reintentar la duplicaría
  if (!r.ok && r.incierto) return no(r.reason, `a medias: no sé si se creó la tarea en la lista ${lista} (${r.detail.replace(/^a medias: /, '')}): buscala por su etiqueta antes de reintentar, para no duplicarla`);
  if (!r.ok) return r;
  const id = r.body && typeof r.body.id === 'string' && idValido(r.body.id) ? r.body.id : null;
  if (!id) return no('no_medido', 'ClickUp creó algo, pero la respuesta no trae el id de la tarea');
  Object.assign(value, { id, url: String(r.body.url || '') });
  // la persona se asigna por su id de ClickUp, que el arnés no conoce: se dice, no se calla
  if (args.assignTo && (c.auto_assign === true || args.forNight === true)) {
    value.assigned = null;
    warnings.push(`la tarea #${id} quedó sin asignar a ${args.assignTo}: ClickUp asigna por el id de la persona y el arnés no lo conoce`);
  }
  const quedaron = ((r.body && r.body.tags) || []).map((t) => String((t && t.name) || t).toLowerCase());
  value.missingTags = tags.filter((t) => !quedaron.includes(t.toLowerCase()));
  // el épico: un enlace entre tareas. Si falla, la tarea ya existe y su id vuelve igual (reintentar la duplicaría)
  const e = epicoDe(args, c);
  const epico = e && e.id;
  // un número de épica que epic_links no traduce no es un id de tarea: buscarlo daría un aviso de permisos engañoso
  if (e && !e.mapeado && /^\d+$/.test(epico)) warnings.push(`la épica ${epico} no está en epic_links de .tycon/work-items.yaml: la tarea #${id} quedó suelta`);
  else if (e) {
    if (!idValido(epico)) warnings.push(`el épico «${epico}» no es un id de tarea de ClickUp: la tarea #${id} quedó sin enlazar`);
    else {
      const g = await api.pedir('GET', `/task/${epico}`, undefined, `la tarea del épico ${epico}`);
      if (!g.ok) warnings.push(`el épico «${epico}» no se encontró (${g.reason}: ${g.detail}): la tarea #${id} quedó sin enlazar`);
      else {
        const l = await api.pedir('POST', `/task/${id}/link/${epico}`, undefined, `el enlace de la tarea ${id} con ${epico}`);
        if (!l.ok) warnings.push(`la tarea #${id} se creó, pero el enlace con el épico «${epico}» falló (${l.reason}: ${l.detail})`);
      }
    }
  }
  return { ok: true, value };
}

/** Los estados de la lista de una tarea: `{ estados: [{ status, type }] }` o `{ problem }`. */
async function estadosDeLaLista(api, listId) {
  if (!idValido(listId)) return { problem: no('no_medido', 'ClickUp no dijo en qué lista está la tarea') };
  const l = await api.pedir('GET', `/list/${listId}`, undefined, `la lista ${listId}`);
  if (!l.ok) return { problem: l };
  const estados = Array.isArray(l.body && l.body.statuses) ? l.body.statuses.filter((s) => s && typeof s.status === 'string') : null;
  if (!estados) return { problem: no('no_medido', `ClickUp no devolvió los estados de la lista ${listId}`) };
  return { estados };
}

async function update(args, ctx) {
  const p = preparar(args, ctx);
  if (p.problem) return p.problem;
  if (!idValido(args.id)) return no('rechazado', `el id de la tarea no es un id de ClickUp: ${JSON.stringify(args.id)}`);
  const { api, d } = p;
  const { c } = d;
  const id = String(args.id).trim();
  const warnings = [...d.warnings];
  // con un comentario y sin estado, sólo se comenta: el estado no se lee ni se cambia
  if (typeof args.comment === 'string' && args.comment.trim() && !args.state) {
    const k = await api.pedir('POST', `/task/${id}/comment`, { comment_text: args.comment, notify_all: false }, `la tarea ${id}`);
    if (!k.ok) return k;
    const value = { id, changed: false, commented: true, warnings };
    const est = estimacion(args.estimate, value);
    if (est.time_estimate !== undefined) {
      const e = await api.pedir('PUT', `/task/${id}`, est, `la tarea ${id}`);
      if (!e.ok) { warnings.push(`la estimación no se cargó en la tarea #${id}: ${e.detail}`); delete value.estimateAs; delete value.estimateField; }
    }
    return { ok: true, value };
  }
  const g = await api.pedir('GET', `/task/${id}`, undefined, `la tarea ${id}`);
  if (!g.ok) return g;
  if (!g.body || !g.body.status || typeof g.body.status.status !== 'string') return no('no_medido', `ClickUp no devolvió el estado de la tarea #${id}`);
  const previo = g.body.status.status;
  const cerrado = cerradoPorTipo(g.body);
  const pedido = String(args.state || c.state_active || '').trim();
  if (!pedido) return no('rechazado', 'el pedido no dice a qué estado pasa la tarea, y la configuración no trae state_active');
  if (cerrado && args.reopen !== true) {
    warnings.push(`la tarea #${id} está cerrada (${previo}): reabrirla lo decide una persona (puede romper la trazabilidad)`);
    if (args.estimate) warnings.push('la estimación no se cargó: la tarea está cerrada');
    return { ok: true, value: { id, estado: previo, previo, changed: false, pideReabrir: true, warnings } };
  }
  const value = { id, previo, warnings, unsupported: [] };
  const est = estimacion(args.estimate, value);
  if (igual(previo, pedido) && !cerrado) {
    Object.assign(value, { estado: previo, changed: false });
    if (est.time_estimate !== undefined) {
      const e = await api.pedir('PUT', `/task/${id}`, est, `la tarea ${id}`);
      if (!e.ok) { warnings.push(`la estimación no se cargó en la tarea #${id}: ${e.detail}`); delete value.estimateAs; delete value.estimateField; }
    }
    return { ok: true, value };
  }
  // el estado tiene que existir en la lista de la tarea: uno que no está no llega a la API
  const l = await estadosDeLaLista(api, g.body.list && g.body.list.id);
  if (l.problem) return l.problem;
  const destinoEstado = l.estados.find((s) => igual(s.status, pedido));
  if (!destinoEstado) return no('rechazado', `el estado «${pedido}» no está en la lista de la tarea #${id} (sus estados: ${l.estados.map((s) => s.status).join(', ')}): la tarea no cambia`);
  const u = await api.pedir('PUT', `/task/${id}`, { status: destinoEstado.status, ...est }, `la tarea ${id}`);
  if (!u.ok) return u;
  Object.assign(value, { estado: destinoEstado.status, changed: true });
  return { ok: true, value };
}

/** Las horas del cierre: un número, null (sin horas) o NaN (no se leen). */
function horasDelCierre(args) {
  if (args.hours !== undefined && args.hours !== null && args.hours !== '') {
    return (typeof args.hours === 'number' || (typeof args.hours === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(args.hours))) ? Number(args.hours) : NaN;
  }
  if (Number.isInteger(args.seconds) && args.seconds >= 0) return Math.round((args.seconds / 3600) * 100) / 100;
  // segundos que no son un entero no se toman por «sin horas»
  if (args.seconds !== undefined && args.seconds !== null) return NaN;
  return null;
}

async function close(args, ctx) {
  const k = credencial(ctx);
  if (k.problem) return k.problem;
  if (!idValido(args.id)) return no('rechazado', `el id de la tarea no es un id de ClickUp: ${JSON.stringify(args.id)}`);
  const horas = horasDelCierre(args);
  if (horas !== null && !(Number.isFinite(horas) && horas >= 0)) return no('rechazado', `las horas no son un número: ${JSON.stringify(args.hours !== undefined ? args.hours : args.seconds)}`);
  const duracion = horas === null ? 0 : Math.round(horas * 3600 * 1000);
  const d = destino(args, ctx, duracion > 0 ? ['org'] : []);
  if (d.problem) return d.problem;
  const api = cliente(k.token, ctx.env);
  const { c } = d;
  const id = String(args.id).trim();
  const warnings = [...d.warnings];
  // lo que ya quedó hecho cuando algo falla después: un aviso, no un «no» (reintentar duplicaría las horas)
  const hecho = [];
  const fallo = (que, p) => (hecho.length ? (warnings.push(`quedó ${hecho.join(' y ')} en la tarea #${id}; ${que} falló (${p.reason}: ${p.detail})`), null) : p);
  // 1. las horas, como una entrada del registro de tiempo de la tarea (si falla, no se hace nada más)
  if (duracion > 0) {
    const t = await api.pedir('POST', `/team/${d.org}/time_entries`, { tid: id, start: Date.now() - duracion, duration: duracion }, `el registro de tiempo de la tarea ${id}`);
    if (!t.ok) return t;
    hecho.push(`la entrada de ${horas} h`);
  }
  // 2. el comentario
  if (typeof args.comment === 'string' && args.comment.trim()) {
    const m = await api.pedir('POST', `/task/${id}/comment`, { comment_text: args.comment, notify_all: false }, `la tarea ${id}`);
    if (!m.ok) { const r = fallo('el comentario', m); if (r) return r; } else hecho.push('el comentario');
  }
  // 3. el estado de cierre, sólo si la configuración lo declara: si no, lo mueve el equipo
  if (presente(c.state_closed)) {
    const s = await api.pedir('PUT', `/task/${id}`, { status: String(c.state_closed) }, `la tarea ${id}`);
    if (!s.ok) { const r = fallo(`el cambio a «${c.state_closed}»`, s); if (r) return r; }
  }
  return { ok: true, value: { id, hours: horas, hoursAs: 'field', hoursField: 'el registro de tiempo', unsupported: camposPropios(args.fields), warnings } };
}

/**
 * Las tareas del workspace con la etiqueta EXACTA, abiertas y cerradas, con sus subtareas, de todas las páginas. Una
 * búsqueda que no se pudo hacer entera es `no_medido`, nunca una lista vacía ni una cortada.
 */
async function find(args, ctx) {
  const p = preparar(args, ctx, ['org']);
  if (p.problem) return p.problem;
  // lo mismo que acepta la creación: cualquier texto sin caracteres de control ni los separadores de default_tags
  if (typeof args.tag !== 'string' || args.tag.trim() !== args.tag || !/^[^\x00-\x1f\x7f,;]{1,100}$/.test(args.tag)) return no('rechazado', `la etiqueta no es válida: ${JSON.stringify(args.tag)}`);
  const { api, d } = p;
  const l = await api.todas(`/team/${d.org}/task?tags[]=${encodeURIComponent(args.tag)}&include_closed=true&subtasks=true`, `la búsqueda de la etiqueta ${args.tag}`);
  if (!l.ok) return l;
  const ids = l.value.filter((t) => t && idValido(t.id) && (t.tags || []).some((x) => igual((x && x.name) || x, args.tag))).map((t) => t.id);
  return { ok: true, value: { tag: args.tag, ids: [...new Set(ids)].sort(), warnings: [...d.warnings] } };
}

/** Un campo que la plataforma manda en null está vacío; uno que no mandó queda sin poner, y la capa lo nombra. */
const vacioSiNull = (x) => (x === null ? '' : x);
/** La cuenta de una persona: su nombre de usuario o, si no tiene, su número. */
const cuentaDe = (persona) => String(persona.username || persona.id).toLowerCase();
/** Los nombres de las etiquetas de una tarea; sin la lista, undefined. */
const etiquetasDe = (t) => (Array.isArray(t.tags) ? t.tags.map((x) => x && x.name).filter(Boolean).map(String) : undefined);

/** Lo que una tarea trae además de su estado; si no vino el texto en markdown, vale el que no tiene formato. No tiene proyecto. */
function tarjetaDe(t) {
  return {
    titulo: vacioSiNull(t.name), descripcion: vacioSiNull(t.markdown_description === undefined ? t.description : t.markdown_description), enlace: t.url,
    asignados: Array.isArray(t.assignees) ? t.assignees.filter((a) => a && (a.username || a.id)).map(cuentaDe) : undefined, etiquetas: etiquetasDe(t), proyecto: null,
  };
}

/** La tarea: cerrada si el tipo de su estado es done o closed. */
async function read(args, ctx) {
  const p = preparar(args, ctx);
  if (p.problem) return p.problem;
  if (!idValido(args.id)) return no('rechazado', `el id de la tarea no es un id de ClickUp: ${JSON.stringify(args.id)}`);
  const { api, d } = p;
  const id = String(args.id).trim();
  const g = await api.pedir('GET', `/task/${id}?include_markdown_description=true`, undefined, `la tarea ${id}`);
  if (!g.ok) return g;
  if (!g.body || !g.body.status || typeof g.body.status.status !== 'string') return no('no_medido', `ClickUp no devolvió el estado de la tarea #${id}`);
  return { ok: true, value: { id, estado: g.body.status.status, cerrado: cerradoPorTipo(g.body), ...tarjetaDe(g.body), warnings: [...d.warnings] } };
}

/** El comentario vivo de la ejecución en la tarea de la historia (T-539): status-comments.js. */
async function statusComment(args, ctx) {
  const p = preparar(args, ctx);
  if (p.problem) return p.problem;
  if (!idValido(args.id)) return no('rechazado', `el id de la tarea no es un id de ClickUp: ${JSON.stringify(args.id)}`);
  return require('./status-comments.js').upsert(ctx, p.api, String(args.id).trim(), args);
}

module.exports = { 'work-item.create': create, 'work-item.update': update, 'work-item.close': close, 'work-item.find': find, 'work-item.read': read, 'work-item.status-comment': statusComment };
// los ayudantes que reusan lo asignado (connector.js) y los pendientes (pending.js), fuera del mapa de operaciones
for (const [k, v] of Object.entries({ preparar, credencial, tipoDeLista, cerradoPorTipo, idValido, cuentaDe, etiquetasDe })) Object.defineProperty(module.exports, k, { value: v, enumerable: false });
