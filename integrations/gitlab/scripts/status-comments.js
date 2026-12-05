'use strict';
/**
 * status-comments.js — el comentario vivo de una ejecución en GitLab (T-539): una nota del issue de la historia o del
 * pedido de cambio (merge request). Es el mismo mecanismo en los dos: cambia sólo la ruta de las notas.
 *
 * GitLab guarda la nota como markdown tal cual la recibe, así que la marca oculta de la ejecución (`statusMarker` del
 * contrato) vuelve entera. Busca su nota por esa marca y por la cuenta que comenta: nunca edita una ajena aunque traiga
 * la marca. Si está y dice lo mismo, no la toca; si dice otra cosa, la edita; si no está, la crea. Una lista de notas
 * que no se leyó entera es `no_medido`: con ella crearía una segunda nota.
 *
 *   cuenta:  glab api --hostname <servidor> --method GET user
 *   listar:  glab api --hostname <servidor> --method GET projects/<proyecto>/<issues|merge_requests>/<n>/notes?sort=asc&per_page=100&page=<p>
 *   crear:   glab api --hostname <servidor> --method POST projects/<proyecto>/<issues|merge_requests>/<n>/notes  (cuerpo: body)
 *   editar:  glab api --hostname <servidor> --method PUT projects/<proyecto>/<issues|merge_requests>/<n>/notes/<nota>  (cuerpo: body)
 */
const path = require('path');
const { glab, todas, no } = require('./glab-api.js');

/** La cuenta con que comenta glab en ese servidor: `{ value: username }` o `{ problem }`. */
function cuenta(ctx, host) {
  const u = glab(ctx, host, 'GET', 'user');
  if (u.problem) return u;
  const nombre = u.value && typeof u.value.username === 'string' ? u.value.username : null;
  return nombre ? { value: nombre } : { problem: no('no_medido', 'GitLab no dijo con qué cuenta comenta esta máquina') };
}

/**
 * Crea o edita el comentario vivo de `args.key` en las notas de `donde` (`projects/<p>/issues/<n>` o
 * `projects/<p>/merge_requests/<n>`) del servidor `host`.
 */
function upsert(ctx, host, donde, args) {
  const { statusMarker } = require(path.join(ctx.root, 'scripts', 'lib', 'platform', 'contract.js'));
  const marca = statusMarker(args.key);
  const yo = cuenta(ctx, host);
  if (yo.problem) return yo.problem;
  const l = todas(ctx, host, `${donde}/notes?sort=asc`);
  if (l.problem) return l.problem;
  // las notas del sistema (cambios de estado, etiquetas) no son de nadie: nunca se editan
  const mia = l.value.find((k) => k && !k.system && Number.isInteger(k.id) && typeof k.body === 'string' && k.body.includes(marca) && k.author && k.author.username === yo.value);
  if (mia && mia.body === args.text) return { ok: true, value: { id: mia.id, created: false, unchanged: true } };
  if (mia) {
    const e = glab(ctx, host, 'PUT', `${donde}/notes/${mia.id}`, { body: args.text });
    if (e.problem) return e.problem;
    return { ok: true, value: { id: mia.id, created: false } };
  }
  const c = glab(ctx, host, 'POST', `${donde}/notes`, { body: args.text });
  if (c.problem) return c.problem;
  const id = c.value && c.value.id;
  return id ? { ok: true, value: { id, created: true } } : no('no_medido', 'GitLab creó la nota sin decir su número');
}

module.exports = { upsert };
