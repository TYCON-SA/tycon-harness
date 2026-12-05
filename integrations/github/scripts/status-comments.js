'use strict';
/**
 * status-comments.js — el comentario vivo de una ejecución en GitHub (T-521): en el pedido de cambio y en el issue de
 * la historia es el mismo mecanismo, porque un pedido es un issue para los comentarios.
 *
 * Busca su comentario por la marca oculta de la ejecución (`statusMarker` del contrato) y por la cuenta que comenta:
 * nunca edita uno ajeno aunque traiga la marca. Si está y dice lo mismo, no lo toca; si dice otra cosa, lo edita (editar
 * no manda aviso); si no está, lo crea. Una lista que no se pudo leer entera es `no_medido`: con ella crearía un segundo
 * comentario.
 */
const path = require('path');
const { gh, no } = require('./gh-api.js');

const MAX_PAGINAS = 20;

/** La cuenta con que comenta gh en esta máquina: `{ value: login }` o `{ problem }`. */
function cuenta(ctx) {
  const u = gh(ctx, 'GET', 'user');
  if (u.problem) return u;
  const login = u.value && typeof u.value.login === 'string' ? u.value.login : null;
  return login ? { value: login } : { problem: no('no_medido', 'GitHub no dijo con qué cuenta comenta esta máquina') };
}

/** Los comentarios del issue o pedido `n`, enteros: `{ value }` o `{ problem }`. */
function comentarios(ctx, repo, n) {
  const out = [];
  for (let page = 1; page <= MAX_PAGINAS; page++) {
    const g = gh(ctx, 'GET', `repos/${repo}/issues/${n}/comments?per_page=100&page=${page}`);
    if (g.problem) return g;
    if (!Array.isArray(g.value)) return { problem: no('no_medido', 'GitHub contestó los comentarios sin forma') };
    out.push(...g.value);
    if (g.value.length < 100) return { value: out };
  }
  return { problem: no('no_medido', `tope de ${MAX_PAGINAS} páginas: los comentarios no se leyeron enteros`) };
}

/** Crea o edita el comentario vivo de `args.key` en el issue o pedido `n` de `repo`. */
function upsert(ctx, repo, n, args) {
  const { statusMarker } = require(path.join(ctx.root, 'scripts', 'lib', 'platform', 'contract.js'));
  const marca = statusMarker(args.key);
  const yo = cuenta(ctx);
  if (yo.problem) return yo.problem;
  const l = comentarios(ctx, repo, n);
  if (l.problem) return l.problem;
  const mio = l.value.find((k) => k && typeof k.body === 'string' && k.body.includes(marca) && k.user && k.user.login === yo.value);
  if (mio && mio.body === args.text) return { ok: true, value: { id: mio.id, created: false, unchanged: true } };
  if (mio) {
    const e = gh(ctx, 'PATCH', `repos/${repo}/issues/comments/${mio.id}`, { body: args.text });
    if (e.problem) return e.problem;
    return { ok: true, value: { id: mio.id, created: false } };
  }
  const c = gh(ctx, 'POST', `repos/${repo}/issues/${n}/comments`, { body: args.text });
  if (c.problem) return c.problem;
  const id = c.value && c.value.id;
  return id ? { ok: true, value: { id, created: true } } : no('no_medido', 'GitHub creó el comentario sin decir su número');
}

module.exports = { upsert };
