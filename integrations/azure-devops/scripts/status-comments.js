'use strict';
/**
 * status-comments.js — el comentario vivo de una ejecución en el pedido de Azure DevOps (T-521).
 *
 * Un hilo del pedido con un solo comentario, que nace CERRADO: un hilo activo traba la entrada del pedido cuando la
 * rama pide resolver los comentarios, y éste no es una conversación. Se encuentra por la marca oculta de la ejecución
 * (`statusMarker` del contrato) en el primer comentario del hilo; si dice lo mismo no se toca, si dice otra cosa se
 * edita (Azure DevOps sólo deja editar un comentario a quien lo escribió: uno ajeno con la marca contesta `rechazado`),
 * y si no está se crea. Una lista de hilos que no se leyó es `no_medido`: con ella se crearía un segundo hilo.
 *
 *   listar:  az devops invoke --area git --resource pullRequestThreads --route-parameters project=<p> repositoryId=<repo>
 *              pullRequestId=<n> --api-version 7.1 --org <org> -o json
 *   crear:   … --resource pullRequestThreads … --http-method POST --in-file <cuerpo>
 *   editar:  … --resource pullRequestThreadComments … threadId=<t> commentId=<c> --http-method PATCH --in-file <cuerpo>
 *
 * El comentario de la tarjeta (`work-item.status-comment`) todavía no: el comentario de un pedido de trabajo se guarda
 * como HTML y no se midió que conserve la marca oculta; sin ella no se encontraría para editarlo y se crearía uno por vez.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

function conCuerpo(cuerpo, f) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'az-hilo-'));
  const archivo = path.join(dir, 'cuerpo.json');
  try {
    fs.writeFileSync(archivo, JSON.stringify(cuerpo));
    return f(archivo);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/**
 * Crea o edita el comentario vivo de `args.key` en el pedido `args.number`. `correrAz(ctx, args)` → `{value}` o
 * `{problem}`; `org` la dirección de la organización; `repo` la identidad (`project`, `repo`).
 */
function upsertThread(ctx, { org, repo, args, correrAz, no }) {
  const { statusMarker } = require(path.join(ctx.root, 'scripts', 'lib', 'platform', 'contract.js'));
  const marca = statusMarker(args.key);
  const ruta = [`project=${repo.project}`, `repositoryId=${repo.repo}`, `pullRequestId=${args.number}`];
  const base = ['devops', 'invoke', '--area', 'git', '--api-version', '7.1', '--org', org, '-o', 'json'];
  const l = correrAz(ctx, [...base, '--resource', 'pullRequestThreads', '--route-parameters', ...ruta]);
  if (l.problem) return l.problem;
  const hilos = l.value && Array.isArray(l.value.value) ? l.value.value : null;
  if (!hilos) return no('no_medido', 'la respuesta no trae la lista de hilos del pedido (value)');
  const hilo = hilos.find((h) => h && !h.isDeleted && Array.isArray(h.comments) && h.comments[0] && typeof h.comments[0].content === 'string' && h.comments[0].content.includes(marca));
  if (hilo && hilo.comments[0].content === args.text) return { ok: true, value: { id: hilo.id, created: false, unchanged: true } };
  if (hilo) {
    const e = conCuerpo({ content: args.text }, (archivo) => correrAz(ctx, [...base, '--resource', 'pullRequestThreadComments', '--route-parameters', ...ruta,
      `threadId=${hilo.id}`, `commentId=${hilo.comments[0].id}`, '--http-method', 'PATCH', '--in-file', archivo]));
    if (e.problem) return e.problem;
    return { ok: true, value: { id: hilo.id, created: false } };
  }
  const c = conCuerpo({ comments: [{ parentCommentId: 0, content: args.text, commentType: 1 }], status: 'closed' },
    (archivo) => correrAz(ctx, [...base, '--resource', 'pullRequestThreads', '--route-parameters', ...ruta, '--http-method', 'POST', '--in-file', archivo]));
  if (c.problem) return c.problem;
  const id = c.value && c.value.id;
  return id ? { ok: true, value: { id, created: true } } : no('no_medido', 'Azure DevOps creó el hilo sin decir su número');
}

module.exports = { upsertThread };
