'use strict';
/**
 * status-comments.js — el comentario vivo de una ejecución en Azure DevOps: en el pedido (T-521) y en la tarjeta (T-539).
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
 * El comentario de la tarjeta (`work-item.status-comment`) es un comentario del pedido de trabajo, escrito en markdown.
 * Azure DevOps lo guarda como HTML saneado, y no está medido contra el servicio que el comentario HTML de la marca
 * oculta sobreviva: por eso en la tarjeta la marca va A LA VISTA (`statusToken` del contrato, un renglón chico al pie),
 * que es texto común y ningún saneador saca. Se encuentra por esa marca en el texto que Azure devuelve, sea el markdown
 * o el HTML. Igual que en el pedido: con el mismo texto no se toca, uno ajeno con la marca contesta `rechazado` al
 * editarlo, y una lista que no se leyó entera es `no_medido`.
 *
 *   listar:  az devops invoke --area wit --resource comments --route-parameters project=<p> workItemId=<id>
 *              --api-version 7.1-preview --organization <org> --output json [--query-parameters continuationToken=<t>]
 *   crear:   … --resource comments … --http-method POST --query-parameters format=markdown --in-file <cuerpo>
 *   editar:  … --resource comments … commentId=<c> --http-method PATCH --query-parameters format=markdown --in-file <cuerpo>
 *
 * La versión va sin el número de revisión («7.1-preview», no «7.1-preview.4»): la extensión azure-devops de az le saca
 * «-preview» y la convierte a número antes de llamar a la plataforma, y «7.1.4» no se lee (T-2269). Sin revisión,
 * Azure DevOps contesta con la que tenga para esa versión.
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

// las páginas de comentarios de una tarjeta que se leen antes de decir que la lista no se leyó entera (200 por página)
const MAX_PAGINAS = 20;

/** El texto con la marca de la ejecución a la vista, en un renglón chico, en lugar del comentario HTML que la oculta. */
function conMarcaALaVista(ctx, args) {
  const { statusMarker, statusToken } = require(path.join(ctx.root, 'scripts', 'lib', 'platform', 'contract.js'));
  return args.text.split(statusMarker(args.key)).join(`<sub>${statusToken(args.key)}</sub>`);
}

/**
 * Crea o edita el comentario vivo de `args.key` en la tarjeta `id`. `azJson(ctx, args)` → `{value}` o `{problem}`;
 * `org` la dirección de la organización; `project` el proyecto de la tarjeta.
 */
function upsertWorkItemComment(ctx, { org, project, id, args, azJson, no }) {
  const { hasStatusMark } = require(path.join(ctx.root, 'scripts', 'lib', 'platform', 'contract.js'));
  const texto = conMarcaALaVista(ctx, args);
  const base = ['devops', 'invoke', '--organization', org, '--area', 'wit', '--resource', 'comments', '--api-version', '7.1-preview', '--output', 'json'];
  const ruta = ['--route-parameters', `project=${project}`, `workItemId=${id}`];
  const todos = [];
  let token = null;
  for (let pagina = 1; ; pagina++) {
    if (pagina > MAX_PAGINAS) return no('no_medido', `tope de ${MAX_PAGINAS} páginas: los comentarios de la tarjeta #${id} no se leyeron enteros`);
    const l = azJson(ctx, [...base, ...ruta, ...(token ? ['--query-parameters', `continuationToken=${token}`] : [])]);
    if (l.problem) return pagina === 1 ? l.problem : no('no_medido', `los comentarios de la tarjeta #${id} no se leyeron enteros: ${l.problem.detail}`);
    const lista = l.value && Array.isArray(l.value.comments) ? l.value.comments : null;
    if (!lista) return no('no_medido', `la respuesta no trae la lista de comentarios de la tarjeta #${id} (comments)`);
    todos.push(...lista);
    token = typeof l.value.continuationToken === 'string' && l.value.continuationToken ? l.value.continuationToken : null;
    if (!token) break;
  }
  // la marca se busca en lo que Azure devuelve: el texto guardado y, si lo trae, el que muestra
  const mio = todos.find((k) => k && !k.isDeleted && Number.isInteger(k.id) && (hasStatusMark(k.text, args.key) || hasStatusMark(k.renderedText, args.key)));
  if (mio && mio.text === texto) return { ok: true, value: { id: mio.id, created: false, unchanged: true } };
  const escribir = (extra, metodo) => conCuerpo({ text: texto }, (archivo) => azJson(ctx, [...base, ...ruta, ...extra, '--http-method', metodo, '--query-parameters', 'format=markdown', '--in-file', archivo]));
  if (mio) {
    const e = escribir([`commentId=${mio.id}`], 'PATCH');
    if (e.problem) return e.problem;
    return { ok: true, value: { id: mio.id, created: false } };
  }
  const c = escribir([], 'POST');
  if (c.problem) return c.problem;
  const nuevo = c.value && c.value.id;
  return nuevo ? { ok: true, value: { id: nuevo, created: true } } : no('no_medido', 'Azure DevOps creó el comentario de la tarjeta sin decir su número');
}

module.exports = { upsertThread, upsertWorkItemComment, conMarcaALaVista };
