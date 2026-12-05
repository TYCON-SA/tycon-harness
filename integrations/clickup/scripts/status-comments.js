'use strict';
/**
 * status-comments.js — el comentario vivo de una ejecución en la tarea de ClickUp de la historia (T-539).
 *
 * ClickUp guarda el comentario como texto plano (`comment_text`): un comentario HTML no se oculta, se vería escrito tal
 * cual. Por eso la marca de la ejecución va A LA VISTA (`statusToken` del contrato, en su propio renglón al pie), en
 * lugar de la oculta, y el comentario se encuentra por ella. Busca el suyo por la marca y por la persona del token:
 * nunca edita uno ajeno aunque traiga la marca. Si está y dice lo mismo, no lo toca; si dice otra cosa, lo edita; si no
 * está, lo crea sin avisar a nadie (`notify_all: false`). Una lista que no se leyó entera es `no_medido`: con ella
 * crearía un segundo comentario.
 *
 * La API devuelve los comentarios de a 25, del más nuevo al más viejo; la página siguiente se pide con la fecha y el id
 * del más viejo de la anterior (`start`, `start_id`).
 *
 *   persona: GET /user
 *   listar:  GET /task/<id>/comment[?start=<fecha>&start_id=<comentario>]
 *   crear:   POST /task/<id>/comment   { comment_text, notify_all: false }
 *   editar:  PUT /comment/<comentario> { comment_text }
 */
const path = require('path');

const POR_PAGINA = 25;
const MAX_PAGINAS = 40;
const no = (reason, detail) => ({ ok: false, reason, detail });

/** El texto con la marca de la ejecución a la vista, en lugar del comentario HTML que la oculta. */
function conMarcaALaVista(ctx, args) {
  const { statusMarker, statusToken } = require(path.join(ctx.root, 'scripts', 'lib', 'platform', 'contract.js'));
  return args.text.split(statusMarker(args.key)).join(statusToken(args.key));
}

/** Los comentarios de la tarea, enteros: `{ ok: true, value }` o el «no» de la lectura. */
async function comentarios(api, id) {
  const out = [];
  let desde = null;
  for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
    const q = desde ? `?start=${encodeURIComponent(desde.date)}&start_id=${encodeURIComponent(desde.id)}` : '';
    const g = await api.pedir('GET', `/task/${id}/comment${q}`, undefined, `los comentarios de la tarea ${id}`);
    if (!g.ok) return pagina === 1 ? g : no('no_medido', `los comentarios de la tarea ${id} no se leyeron enteros: ${g.detail}`);
    const lista = g.body && Array.isArray(g.body.comments) ? g.body.comments : null;
    if (!lista) return no('no_medido', `ClickUp contestó los comentarios de la tarea ${id} sin la lista`);
    out.push(...lista);
    if (lista.length < POR_PAGINA) return { ok: true, value: out };
    const viejo = lista[lista.length - 1];
    // sin fecha o id del más viejo, o la misma página otra vez, no hay cómo pedir la siguiente
    if (!viejo || viejo.id === undefined || viejo.date === undefined || (desde && String(desde.id) === String(viejo.id))) {
      return no('no_medido', `ClickUp no dio cómo seguir leyendo los comentarios de la tarea ${id}`);
    }
    desde = { id: viejo.id, date: viejo.date };
  }
  return no('no_medido', `tope de ${MAX_PAGINAS} páginas: los comentarios de la tarea ${id} no se leyeron enteros`);
}

/** Crea o edita el comentario vivo de `args.key` en la tarea `id`, con el cliente de la API `api`. */
async function upsert(ctx, api, id, args) {
  const { hasStatusMark } = require(path.join(ctx.root, 'scripts', 'lib', 'platform', 'contract.js'));
  const texto = conMarcaALaVista(ctx, args);
  const u = await api.pedir('GET', '/user', undefined, 'la persona del token');
  if (!u.ok) return u;
  const yo = u.body && u.body.user && u.body.user.id !== undefined && u.body.user.id !== null ? String(u.body.user.id) : null;
  if (!yo) return no('no_medido', 'ClickUp no dijo de quién es el token');
  const l = await comentarios(api, id);
  if (!l.ok) return l;
  const mio = l.value.find((k) => k && k.id !== undefined && k.id !== null && hasStatusMark(k.comment_text, args.key) && k.user && String(k.user.id) === yo);
  if (mio && mio.comment_text === texto) return { ok: true, value: { id: String(mio.id), created: false, unchanged: true } };
  if (mio) {
    const e = await api.pedir('PUT', `/comment/${encodeURIComponent(String(mio.id))}`, { comment_text: texto }, `el comentario ${mio.id} de la tarea ${id}`);
    if (!e.ok) return e;
    return { ok: true, value: { id: String(mio.id), created: false } };
  }
  const c = await api.pedir('POST', `/task/${id}/comment`, { comment_text: texto, notify_all: false }, `la tarea ${id}`);
  if (!c.ok) return c;
  const nuevo = c.body && c.body.id;
  return nuevo !== undefined && nuevo !== null ? { ok: true, value: { id: String(nuevo), created: true } } : no('no_medido', 'ClickUp creó el comentario sin decir su número');
}

module.exports = { upsert, conMarcaALaVista };
