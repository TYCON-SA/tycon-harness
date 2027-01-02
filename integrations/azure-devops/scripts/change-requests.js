'use strict';
// change-requests.js — los pedidos de cambio de un repo de Azure DevOps: abrir uno que entra solo (`change-request.open`),
// uno por su número (`change-request.read`) y los activos (`change-request.list`), con lo que hace falta para saber si uno
// está trabado: borrador, auto-completar, si choca con su destino, la punta de su rama y quién lo abrió.
//
// Abrir, con las mismas banderas que usaba el paso del merge (la organización sale de la identidad del repo; `update`
// y `show` corren dentro del clon, `repoDir`):
//   az repos pr list --org <org> --project <proyecto> --repository <repo> --source-branch <rama> --target-branch <destino>
//     --status active -o json
//   az repos pr create --org <org> --project <proyecto> --repository <repo> --source-branch <rama> --target-branch <destino>
//     --title <título> --description <texto> --auto-complete true --delete-source-branch <true|false> --squash false -o json
//   az repos pr update --id <n> [--title <título> --description <texto>] --merge-commit-message "Merged PR <n>: <asunto>"
//     --auto-complete true --squash false --delete-source-branch <true|false> -o json
//   az repos pr show --id <n> --query "{ac:autoCompleteSetBy.id, msg:completionOptions.mergeCommitMessage}" -o json
// Con `draft: true` (lo pone la capa en un repo que entra sólo con el sí del dueño) el create lleva `--draft true` en vez
// de `--auto-complete true`, el update `--draft true --auto-complete false`, y `show` verifica además `isDraft`: el pedido
// queda en borrador y sin auto-completar (`modo: borrador`), o es un «no» con su número.
// El update lleva las cuatro opciones juntas: el create de `az` no manda `completionOptions` si ninguna opción es
// verdadera ni hay mensaje (medido con un pedido de prueba: `completionOptions: null` después del create), así que el
// `--squash false` del create no viaja; el que lo fija es el update.
// Con uno activo para el mismo par de ramas se actualiza, no se crea otro. Uno retenido por su título («No encolar») no se
// toca: es un «no» con su número; con `draft: true` vuelve a borrador y pierde el auto-completar igual, con su título y su
// texto como estaban. El de una copia ajena (fork) con la misma rama no cuenta (`forkSource`), y si no se sabe de qué repo
// sale es un «no». El asunto es la primera línea sin el prefijo
// `merge: <rama> -> <destino> — ` y sin marcadores de salteo de CI: un merge con uno deja a la destino sin construir.
// Si `show` no ve el auto-completar puesto, el pedido quedaría abierto para siempre: es un «no» con su número.
// En Windows `az` pasa por la consola: el título, el texto y el mensaje van como `@archivo`, y `show` sin `--query`.
//
// Azure devuelve los pedidos de TODO el proyecto aunque la ruta nombre el repo (medido: 35 pedidos de 4 repos con
// `repositoryId` en la ruta y en `searchCriteria.repositoryId`): se lista el proyecto y se filtra por el nombre del
// repo, sin distinguir mayúsculas. Con `deadlineMs`, la lista de cada organización y proyecto se recuerda en el
// proceso: varios repos del mismo proyecto se leen con un solo `az`.
//
// El comando, por página (`$top=100` + `$skip`, hasta una página incompleta; tope de páginas, que es no_medido):
//   az devops invoke --area git --resource pullRequests --route-parameters project=<proyecto>
//     --query-parameters searchCriteria.status=active $top=100 $skip=<n> --api-version 7.1 --org <org> -o json
// Las páginas se pisan en un pedido (`$skip` avanza de a 99): la lista está viva, y si entre una página y la otra se
// cierra un pedido más nuevo, todo corre un lugar y el del borde no aparece en ninguna. Con el pisado, la página
// siguiente tiene que empezar por uno ya visto; si no, la lista cambió y la lectura es no_medido.
// Con `sourceBranch`, sólo los de esa rama: la búsqueda suma `searchCriteria.sourceRefName=refs/heads/<rama>` y lo que
// vuelve se filtra igual por la rama. Sin él, las llamadas de siempre.
// Una lectura que no terminó es no_medido: nunca una lista vacía ni una cortada.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const POR_PAGINA = 100;
const MAX_PAGINAS = 50;
const ESTADO = { succeeded: 'clean', conflicts: 'conflict', queued: 'pending' };
const recordadas = new Map();

const no = (reason, detail) => ({ ok: false, reason, detail });

// sin az en la máquina, el «no» dice qué falta y cómo se instala: un código de error no le dice a nadie qué hacer. Sin
// dirección web: la capa las borra del detalle. En Windows az corre por la consola, y lo que no está lo contesta ella,
// en el idioma de Windows
const missingAz = (cmd) => `falta ${path.basename(cmd)} en esta máquina: se instala con «brew install azure-cli» (Mac), `
  + '«winget install -e --id Microsoft.AzureCLI» (Windows) o con el paquete azure-cli de Microsoft (Linux)';
// lo que dice la consola cuando no encuentra ESE programa, con su nombre adelante (otro que falte, como el python de un
// az instalado con pip, es otra cosa). Una consola en otro idioma cae en «az salió …»
const consoleLacks = (cmd, t) => {
  const name = path.basename(cmd).replace(/\.[^.]*$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`['"]${name}['"] (?:is not recognized as an internal or external command|no se reconoce como un comando interno o externo)`, 'i').test(t);
};

// En Windows `az` es az.cmd, que node sólo corre por la consola: cada argumento entre comillas, y sólo con caracteres
// que la consola no interpreta adentro de ellas. Una barra invertida al final escaparía la comilla de cierre. Un doble
// con ruta (TYCON_ADO_CMD) se corre directo; si es un `.js`, con Node, que lo corre igual en Windows.
const seguroEnConsola = (args) => args.every((a) => /^[\p{L}\p{N}_ .:/=$@~\\-]+$/u.test(a) && !a.endsWith('\\'));
function llamadaAz(cmd, args, plataforma = process.platform) {
  if (/\.[cm]?js$/i.test(cmd)) return { file: process.execPath, args: [cmd, ...args], shell: false };
  if (plataforma !== 'win32' || cmd !== 'az') return { file: cmd, args, shell: false };
  if (!seguroEnConsola(args)) return { problem: 'az: argumentos con caracteres no seguros para la consola' };
  return { file: cmd, args: args.map((a) => `"${a}"`), shell: true };
}

/**
 * Corre az y deja su salida en JSON: `{value}` o `{problem}` con el motivo de la capa. `vacio`: lo que vale una salida
 * vacía con salida 0 (la línea de tiempo de una corrida cancelada antes de correr nada vuelve así); sin él, es «no JSON».
 */
function correrAz(ctx, args, { timeout = 120000, cwd, vacio } = {}) {
  const cmd = ctx.env.TYCON_ADO_CMD || 'az';
  const llamada = llamadaAz(cmd, args);
  if (llamada.problem) return { problem: no('no_medido', llamada.problem) };
  const r = spawnSync(llamada.file, llamada.args, { env: ctx.env, cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout, killSignal: 'SIGKILL', shell: llamada.shell, windowsHide: true });
  return salidaDeAz(cmd, r, { cwd, vacio });
}

/**
 * Mata un az lanzado sin esperar, con lo que lanzó: el az de Homebrew es un guion que corre Python sin reemplazarse, y
 * matar sólo al guion deja vivo a Python con la salida abierta (Node no sale hasta que termina). En Windows, el árbol
 * entero del `cmd` que lo lanzó.
 */
function matarAz(hijo) {
  try { hijo.stdout.destroy(); hijo.stderr.destroy(); } catch (_) { /* ya cerradas */ }
  if (process.platform === 'win32') {
    try { spawnSync('taskkill', ['/pid', String(hijo.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch (_) { /* ya salió */ }
    return;
  }
  try { process.kill(-hijo.pid, 'SIGKILL'); } catch (_) { try { hijo.kill('SIGKILL'); } catch (__) { /* ya salió */ } }
}

/**
 * Lo mismo que correrAz, sin esperar a que termine: varias lecturas a la vez. Cada az tarda un par de segundos en
 * arrancar, y una tras otra no entran en el tope de quien lee. `vivos` (un Map) junta los que siguen corriendo, para
 * cortarlos todos con `cortarAz` cuando uno falla.
 */
function correrAzSinEsperar(ctx, args, { timeout = 120000, vivos = null } = {}) {
  const cmd = ctx.env.TYCON_ADO_CMD || 'az';
  const llamada = llamadaAz(cmd, args);
  if (llamada.problem) return Promise.resolve({ problem: no('no_medido', llamada.problem) });
  return new Promise((resolve) => {
    let listo = false;
    let hijo;
    let reloj = null;
    const fin = (r) => {
      if (listo) return;
      listo = true;
      clearTimeout(reloj);
      if (vivos && hijo) vivos.delete(hijo);
      resolve(salidaDeAz(cmd, r));
    };
    let stdout = '';
    let stderr = '';
    try {
      // en su propio grupo, para poder matar lo que lance
      hijo = spawn(llamada.file, llamada.args, { env: ctx.env, shell: llamada.shell, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      fin({ error: e });
      return;
    }
    if (vivos) vivos.set(hijo, fin);
    reloj = setTimeout(() => { matarAz(hijo); fin({ error: Object.assign(new Error('tope'), { code: 'ETIMEDOUT' }) }); }, Math.max(1, Math.floor(timeout)));
    hijo.stdout.setEncoding('utf8');
    hijo.stderr.setEncoding('utf8');
    hijo.stdout.on('data', (d) => { stdout += d; });
    hijo.stderr.on('data', (d) => { stderr += d; });
    hijo.on('error', (e) => fin({ error: e }));
    hijo.on('close', (status, signal) => fin({ status, signal, stdout, stderr }));
  });
}

/** Corta los az que siguen corriendo en `vivos`: su lectura sale como un problema. */
function cortarAz(vivos) {
  for (const [hijo, fin] of [...vivos]) {
    matarAz(hijo);
    fin({ error: Object.assign(new Error('cortado: falló otra lectura del mismo pedido'), { code: 'CORTADO' }) });
  }
}

/** La salida de un az ya corrido, en JSON: `{value}` o `{problem}`, como la devuelve correrAz. */
function salidaDeAz(cmd, r, { cwd, vacio } = {}) {
  if (r.error && r.error.code === 'ETIMEDOUT') return { problem: no('no_medido', `tope: ${cmd} tardó más de lo que había`) };
  // una carpeta del repo que no existe también da ENOENT, y no es que falte az
  if (r.error && r.error.code === 'ENOENT' && cwd && !fs.existsSync(cwd)) return { problem: no('no_medido', `la carpeta del repo no existe: ${cwd}`) };
  if (r.error && r.error.code === 'ENOENT') return { problem: no('no_medido', missingAz(cmd)) };
  if (r.error) return { problem: no('no_medido', `${cmd} no se pudo ejecutar (${r.error.code || r.error.message})`) };
  if (r.status !== 0) {
    const t = `${r.stderr || ''} ${r.stdout || ''}`.trim().replace(/\s+/g, ' ').slice(0, 500);
    if (consoleLacks(cmd, t)) return { problem: no('no_medido', missingAz(cmd)) };
    if (/please run 'az login'|TF400813|\b(401|403) (Client Error|Unauthorized|Forbidden)\b|\bUnauthorized\b|not authorized/i.test(t)) return { problem: no('sin_credencial', `Azure DevOps no aceptó la sesión de az de esta máquina (az login, o AZURE_DEVOPS_EXT_PAT): ${t}`) };
    if (/ENOTFOUND|ETIMEDOUT|ECONNREFUSED|ECONNRESET|getaddrinfo|Failed to establish a new connection|Max retries exceeded|timed out/i.test(t)) return { problem: no('red', t) };
    return { problem: no('no_medido', `az salió ${r.status}: ${t || 'sin salida'}`) };
  }
  if (vacio !== undefined && !String(r.stdout || '').trim()) return { value: vacio };
  try { return { value: JSON.parse(r.stdout) }; } catch (_) { return { problem: no('no_medido', 'az contestó algo que no es JSON') }; }
}

function pagina(ctx, org, project, skip, deadlineMs, rama) {
  const timeout = deadlineMs ? deadlineMs - Date.now() : 120000;
  if (timeout <= 0) return { problem: no('no_medido', 'tope: se acabó el tiempo antes de leer los pedidos') };
  const r = correrAz(ctx, ['devops', 'invoke', '--area', 'git', '--resource', 'pullRequests', '--route-parameters', `project=${project}`,
    '--query-parameters', 'searchCriteria.status=active', ...(rama ? [`searchCriteria.sourceRefName=refs/heads/${rama}`] : []), `$top=${POR_PAGINA}`, `$skip=${skip}`,
    '--api-version', '7.1', '--org', org, '-o', 'json'], { timeout });
  if (r.problem) return r;
  if (!r.value || !Array.isArray(r.value.value)) return { problem: no('no_medido', 'la respuesta no trae la lista de pedidos (value)') };
  return { value: r.value.value };
}

/** Todos los pedidos activos del proyecto: `{value}` o `{problem}`. */
function delProyecto(ctx, org, project, maxPaginas, deadlineMs, rama) {
  const todos = [];
  const vistos = new Set();
  for (let i = 0; i < maxPaginas; i++) {
    const p = pagina(ctx, org, project, i * (POR_PAGINA - 1), deadlineMs, rama);
    if (p.problem) return p;
    if (i > 0 && !(p.value[0] && vistos.has(p.value[0].pullRequestId))) {
      return { problem: no('no_medido', 'la lista de pedidos cambió mientras se leía (se cerró uno entre dos páginas)') };
    }
    for (const x of p.value) if (x) vistos.add(x.pullRequestId);
    todos.push(...p.value);
    if (p.value.length < POR_PAGINA) return { value: todos };
  }
  return { problem: no('no_medido', `tope de ${maxPaginas} páginas (unos ${maxPaginas * (POR_PAGINA - 1)} pedidos activos): la lista no se leyó entera`) };
}

function normalizar(p, org) {
  return {
    number: Number(p.pullRequestId),
    draft: p.isDraft === true,
    autoComplete: Boolean(p.autoCompleteSetBy),
    mergeState: ESTADO[p.mergeStatus] || 'unknown',
    sourceBranch: String(p.sourceRefName || '').replace(/^refs\/heads\//, ''),
    sourceCommit: String((p.lastMergeSourceCommit && p.lastMergeSourceCommit.commitId) || ''),
    createdAt: String(p.creationDate || ''),
    title: String(p.title || ''),
    author: p.createdBy && p.createdBy.uniqueName ? String(p.createdBy.uniqueName).toLowerCase() : null,
    // el pedido no dice si su validación está corriendo: no se inventa
    ciRunning: null,
    // cómo ponerle auto-completar, para el aviso del que nadie va a completar (scripts/hooks/stuck-pr-notice.js)
    autoCompleteCommand: `az repos pr update --id ${Number(p.pullRequestId)} --auto-complete true --org ${org}`,
  };
}

/** La organización (como dirección) del repo, o el «no» si su identidad no alcanza. */
function orgDe(repo) {
  // la organización y el proyecto salen de la identidad del repo (team-repos.json): un nombre, nunca una dirección
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(String(repo.org || ''))) return { problem: no('rechazado', 'el repo no trae una organización de Azure DevOps válida (un nombre)') };
  if (!repo.project || !repo.repo) return { problem: no('rechazado', 'el repo de Azure DevOps no trae su proyecto y su nombre (team-repos.json)') };
  if (/^-/.test(String(repo.project)) || /^-/.test(String(repo.repo))) return { problem: no('rechazado', 'el proyecto o el repo de Azure DevOps empieza con «-» (team-repos.json): az lo tomaría como una opción') };
  return { value: `https://dev.azure.com/${repo.org}` };
}

function listarPedidos(args, ctx) {
  const repo = ctx.repo || {};
  const o = orgDe(repo);
  if (o.problem) return o.problem;
  const org = o.value;
  const maxPaginas = Number.isInteger(args.maxPages) && args.maxPages > 0 ? args.maxPages : MAX_PAGINAS;
  const deadlineMs = Number.isFinite(args.deadlineMs) ? args.deadlineMs : null;
  const rama = args.sourceBranch ? String(args.sourceBranch) : null;
  const clave = deadlineMs ? `${ctx.env.TYCON_ADO_CMD || 'az'}|${org}|${String(repo.project).toLowerCase()}|${deadlineMs}|${maxPaginas}|${rama || ''}` : null;
  let leido = clave && recordadas.get(clave);
  if (!leido) {
    leido = delProyecto(ctx, org, repo.project, maxPaginas, deadlineMs, rama);
    if (clave) recordadas.set(clave, leido);
  }
  if (leido.problem) return leido.problem;
  const nombre = String(repo.repo).toLowerCase();
  const vistos = new Set();
  const value = [];
  for (const p of leido.value) {
    if (!p || String((p.repository && p.repository.name) || '').toLowerCase() !== nombre) continue;
    if (rama && p.sourceRefName !== `refs/heads/${rama}`) continue;
    // el pedido del pisado viene en dos páginas, y uno nuevo puede correr la lista hacia abajo
    if (vistos.has(p.pullRequestId)) continue;
    vistos.add(p.pullRequestId);
    value.push(normalizar(p, org));
  }
  return { ok: true, value };
}

// los marcadores con que Azure (y GitHub) saltean la CI de un commit: en el asunto de un merge dejan a la destino sin construir
const SALTEOS = [/\[(skip ci|ci skip|skip azurepipelines|azurepipelines skip|skip azpipelines|azpipelines skip|skip azp|azp skip)\]/gi, /skip-checks: ?true/gi, /\*\*\*NO_CI\*\*\*/gi];

/** El asunto del commit de merge: la primera línea, sin el prefijo de un merge entre ramas y sin marcadores de salteo. */
function asunto(texto) {
  let l = String(texto || '').split('\n', 1)[0].replace(/^merge: \S+ -> \S+ — /, '');
  // hasta que no quede ninguno: sacar uno puede armar otro con lo que lo rodeaba («[sk[skip ci]ip ci]»)
  for (let antes = null; antes !== l;) { antes = l; for (const re of SALTEOS) l = l.replace(re, ''); }
  return l.replace(/ {2,}/g, ' ').trim();
}

/** Un texto para un argumento de az: en Windows, `@archivo` con el texto (la consola no lo toca); si no, el texto. */
function textoParaAz(valor, dir, nombre, plataforma = process.platform) {
  if (plataforma !== 'win32') return valor;
  const archivo = path.join(dir, `${nombre}.txt`);
  fs.writeFileSync(archivo, valor);
  return `@${archivo}`;
}

/**
 * De qué repo sale un pedido: 'propio', 'ajeno' (una copia, fork) o null si no se sabe. Azure describe `forkSource` como
 * lo que trae el que sale de una copia, con su repo; `repository` es el repo al que va.
 */
function saleDe(p) {
  if (p.forkSource === undefined || p.forkSource === null) return 'propio';
  const origen = p.forkSource.repository && p.forkSource.repository.id;
  const destino = p.repository && p.repository.id;
  if (!origen || !destino) return null;
  return origen === destino ? 'propio' : 'ajeno';
}

function abrirPedido(args, ctx) {
  const repo = ctx.repo || {};
  const o = orgDe(repo);
  if (o.problem) return o.problem;
  const cwd = args.repoDir || undefined;
  const texto = String(args.text).replace(/\n+$/, '');
  const titulo = args.title || texto.split('\n', 1)[0];
  const borrar = args.deleteSourceBranch ? 'true' : 'false';
  // `draft`: lo pone la capa para un repo que entra sólo con el sí del dueño (se abre en borrador, sin auto-completar)
  const borrador = args.draft === true;
  const dir = process.platform === 'win32' ? fs.mkdtempSync(path.join(os.tmpdir(), 'pedido-')) : null;
  try {
    const t = (v, n) => textoParaAz(v, dir, n);
    const lista = correrAz(ctx, ['repos', 'pr', 'list', '--org', o.value, '--project', repo.project, '--repository', repo.repo,
      '--source-branch', args.sourceBranch, '--target-branch', args.targetBranch, '--status', 'active', '-o', 'json'], { cwd });
    if (lista.problem) return lista.problem;
    if (!Array.isArray(lista.value)) return no('no_medido', 'az no devolvió la lista de pedidos abiertos');
    const previo = lista.value.find((p) => p && saleDe(p) === 'propio');
    const dudoso = !previo && lista.value.find((p) => p && saleDe(p) === null);
    if (dudoso) return no('no_medido', `pedido #${dudoso.pullRequestId}: Azure DevOps no dijo de qué repo sale, y puede ser de una copia ajena (fork) con la misma rama: no lo toqué, sigue abierto`);
    const retenido = previo && ctx.retenidoPorTitulo(previo);
    // en un repo que entra sólo con el sí del dueño sigue: vuelve a borrador y sin auto-completar, sin tocarle título ni texto
    if (retenido && !borrador) return no('rechazado', `pedido #${previo.pullRequestId}: ${retenido.texto}: no lo toqué, sigue abierto`);
    let id;
    let url = '';
    if (previo) {
      id = Number(previo.pullRequestId);
      url = String(previo.url || '');
    } else {
      const c = correrAz(ctx, ['repos', 'pr', 'create', '--org', o.value, '--project', repo.project, '--repository', repo.repo,
        '--source-branch', args.sourceBranch, '--target-branch', args.targetBranch, '--title', t(titulo, 'titulo'), '--description', t(texto, 'descripcion'),
        ...(borrador ? ['--draft', 'true'] : ['--auto-complete', 'true']), '--delete-source-branch', borrar, '--squash', 'false', '-o', 'json'], { cwd });
      if (c.problem) return c.problem;
      id = Number(c.value && c.value.pullRequestId);
      url = String((c.value && c.value.url) || '');
    }
    if (!Number.isInteger(id) || id <= 0) return no('no_medido', 'az no devolvió el número del pedido');
    // el asunto sale del mensaje aprobado, no de un título propio del pedido
    const mensaje = `Merged PR ${id}: ${asunto(texto)}`;
    // el auto-completar va también en el update: uno abierto a mano, o con el auto-completar apagado, no lo tiene
    // en borrador, el update lo deja en borrador y le saca el auto-completar a uno que ya estaba abierto y publicado
    const u = correrAz(ctx, ['repos', 'pr', 'update', '--id', String(id),
      ...(previo && !retenido ? ['--title', t(titulo, 'titulo'), '--description', t(texto, 'descripcion')] : []),
      '--merge-commit-message', t(mensaje, 'mensaje'), ...(borrador ? ['--draft', 'true', '--auto-complete', 'false'] : ['--auto-complete', 'true']),
      '--squash', 'false', '--delete-source-branch', borrar, '-o', 'json'], { cwd });
    const consulta = `{ac:autoCompleteSetBy.id, msg:completionOptions.mergeCommitMessage${borrador ? ', draft:isDraft' : ''}}`;
    const s = correrAz(ctx, ['repos', 'pr', 'show', '--id', String(id),
      ...(process.platform === 'win32' ? [] : ['--query', consulta]), '-o', 'json'], { cwd });
    if (s.problem) return no(s.problem.reason, `pedido #${id}: no pude verificar ${borrador ? 'que quedó en borrador' : 'el auto-completar'} (${s.problem.detail})`);
    const v = s.value || {};
    const acCrudo = 'ac' in v ? v.ac : v.autoCompleteSetBy && v.autoCompleteSetBy.id;
    // Azure marca un auto-completar sacado con la identidad vacía
    const ac = acCrudo && !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(String(acCrudo)) ? acCrudo : null;
    const msg = 'msg' in v ? v.msg : v.completionOptions && v.completionOptions.mergeCommitMessage;
    const enBorrador = 'draft' in v ? v.draft === true : v.isDraft === true;
    if (borrador && (!enBorrador || ac)) {
      return no('rechazado', `pedido #${id}: tenía que quedar en borrador y sin auto-completar, y quedó ${enBorrador ? 'en borrador' : 'publicado'}${ac ? ' con auto-completar' : ''}${u.problem ? ` (${u.problem.detail})` : ''}`);
    }
    if (!borrador && !ac) return no('rechazado', `pedido #${id}: quedó abierto sin auto-completar${u.problem ? ` (${u.problem.detail})` : ''}`);
    const value = borrador ? { id, url, modo: 'borrador', draft: true, reused: Boolean(previo) } : { id, url, modo: 'auto', reused: Boolean(previo) };
    if (previo && previo.mergeStatus === 'conflicts') value.conflict = true;
    // sin el mensaje el pedido entra igual, pero el merge se titula «Merge pull request N»: se dice
    if (msg !== mensaje) value.warnings = [`pedido #${id}: quedó sin mensaje de merge (entra como «Merge pull request ${id}»)`];
    return { ok: true, value };
  } finally {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Un pedido por su número, activo o cerrado: `{ number, state: open|merged|closed, draft, autoComplete, mergedAt, mergeCommit,
 * title }`,
 * sin `inQueue`: Azure DevOps no tiene cola aparte, y lo que lo hace entrar solo es el auto-completar. Sus números son de
 * toda la organización: uno de otro repo no es éste. Uno que no existe es no_encontrado, nunca «entró».
 *   az repos pr show --id <n> --org <org> -o json
 */
// los commits de un pedido, por página, y los mensajes enteros de a uno: la lista los da cortados. Azure no tiene una
// llamada que los dé enteros todos juntos (la de lotes, `commitsBatch`, también los corta)
const TOPE_COMMITS = 250;
const TOPE_ENTEROS = 30;
// cuántos enteros se leen a la vez: cada az tarda un par de segundos en arrancar, y ocho uno tras otro pasan los 15 s
// que la oficina le da a la lectura de un pedido. Pocos, porque la oficina lee varios pedidos a la vez y cada az es un
// Python entero
const A_LA_VEZ = 4;

/**
 * Los mensajes enteros de los commits de un pedido que entró (ya no cambian): ahí se lee qué fichas declara («Cierra:
 * T-n»). La lista de Azure corta el mensaje de todo commit con cuerpo (`commentTruncated`): cada uno cortado se lee
 * entero por su id, hasta A_LA_VEZ a la vez. null si no se leyeron todos enteros (una llamada que falla, más de
 * TOPE_COMMITS commits, más de TOPE_ENTEROS cortados, o sin tiempo): quien lee no lo toma por «no declara nada».
 */
async function commitsDelPedido(ctx, org, repository, n, deadlineMs) {
  const proyecto = repository && repository.project && repository.project.name;
  const repoId = repository && repository.id;
  if (!proyecto || !repoId) return null;
  const queda = () => (Number.isFinite(deadlineMs) ? Math.floor(deadlineMs - Date.now()) : 120000);
  const invocacion = (recurso, ruta, consulta = []) => ['devops', 'invoke', '--area', 'git', '--resource', recurso, '--route-parameters', `project=${proyecto}`, `repositoryId=${repoId}`, ...ruta,
    ...(consulta.length ? ['--query-parameters', ...consulta] : []), '--api-version', '7.1', '--org', org, '-o', 'json'];
  const invocar = (recurso, ruta, consulta = []) => {
    const t = queda();
    if (t <= 0) return null;
    const r = correrAz(ctx, invocacion(recurso, ruta, consulta), { timeout: t });
    return r.problem ? null : r.value;
  };
  const l = invocar('pullRequestCommits', [`pullRequestId=${n}`], [`$top=${TOPE_COMMITS}`]);
  const lista = l && Array.isArray(l.value) ? l.value : null;
  // una página llena puede tener más detrás: no se sabe si se leyó entera
  if (!lista || lista.length >= TOPE_COMMITS) return null;
  const cortados = lista.filter((x) => x && x.commentTruncated);
  if (cortados.length > TOPE_ENTEROS) return null;
  if (cortados.some((x) => !/^[0-9a-f]{40}$/i.test(String(x.commitId || '')))) return null;
  // los enteros, de a A_LA_VEZ: el primero que falla corta la lectura entera, también los que están en vuelo
  const enteros = new Map();
  const pendientes = [...cortados];
  const vivos = new Map();
  let fallo = false;
  const fallar = () => { fallo = true; cortarAz(vivos); };
  const leerUno = async () => {
    while (pendientes.length && !fallo) {
      const x = pendientes.shift();
      const t = queda();
      if (t <= 0) { fallar(); return; }
      const r = await correrAzSinEsperar(ctx, invocacion('commits', [`commitId=${x.commitId}`]), { timeout: t, vivos });
      const c = r.problem ? null : r.value;
      if (!c || typeof c.comment !== 'string' || c.commentTruncated) { fallar(); return; }
      enteros.set(x.commitId, c.comment);
    }
  };
  await Promise.all(Array.from({ length: Math.min(A_LA_VEZ, cortados.length) }, leerUno));
  if (fallo) return null;
  return lista.map((x) => (x && x.commentTruncated ? enteros.get(x.commitId) : String((x && x.comment) || '')));
}

async function leerPedido(args, ctx) {
  const repo = ctx.repo || {};
  // `byOrganization`: el pedido se lee por la organización y el número, sin repo. En Azure DevOps el número es de toda la
  // organización: nombra un solo pedido, el mismo que toca un comando que lo nombra por número con esa organización escrita.
  // La organización llega por su nombre: quien lee el comando la lleva antes a su nombre (orgName del lector de comandos,
  // el único lugar que lee sus formas). Se acepta también `https://dev.azure.com/<nombre>`, con o sin barra al final.
  // Otra forma no se lee. El conector no usa el lector de comandos: puede vivir en una carpeta aparte del arnés.
  const porOrganizacion = Boolean(args && args.byOrganization);
  const escrita = String(repo.org || '').trim().replace(/\/+$/, '');
  const nombre = (/^https:\/\/dev\.azure\.com\/([A-Za-z0-9][A-Za-z0-9._-]*)$/i.exec(escrita) || /^([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(escrita) || [])[1];
  const o = porOrganizacion
    ? (nombre ? { value: `https://dev.azure.com/${nombre}` } : { problem: no('rechazado', `la organización del comando (${escrita}) no se lee como una de Azure DevOps`) })
    : orgDe(repo);
  if (o.problem) return o.problem;
  const n = Number(args && args.number);
  if (!Number.isInteger(n) || n <= 0) return no('rechazado', `el número del pedido no se puede leer: ${JSON.stringify(args && args.number)}`);
  // en milisegundos enteros: una hora límite con fracción (performance.now) no la acepta spawnSync
  const timeout = Number.isFinite(args.deadlineMs) ? Math.floor(args.deadlineMs - Date.now()) : 120000;
  if (timeout <= 0) return no('no_medido', 'tope: se acabó el tiempo antes de leer el pedido');
  const r = correrAz(ctx, ['repos', 'pr', 'show', '--id', String(n), '--org', o.value, '-o', 'json'], { timeout });
  if (r.problem) return /TF401180|was not found|could not be found/i.test(r.problem.detail) ? no('no_encontrado', `el pedido !${n} no existe`) : r.problem;
  const p = r.value;
  if (!p || typeof p !== 'object' || Number(p.pullRequestId) !== n) return no('no_medido', `az contestó el pedido !${n} sin forma`);
  if (!porOrganizacion) {
    if (String((p.repository && p.repository.name) || '').toLowerCase() !== String(repo.repo).toLowerCase()) return no('no_encontrado', `el pedido !${n} no es de ${repo.repo}`);
    // el número es de toda la organización: un repo con el mismo nombre en otro proyecto no es éste
    const proyecto = p.repository && p.repository.project && p.repository.project.name;
    if (repo.project && String(proyecto || '').toLowerCase() !== String(repo.project).toLowerCase()) return no('no_encontrado', `el pedido !${n} no es del proyecto ${repo.project}`);
  }
  const entro = p.status === 'completed';
  // el commit que la fusión dejó en la rama destino; con el pedido abierto o abandonado, el de prueba no sirve
  const fusion = String((p.lastMergeCommit && p.lastMergeCommit.commitId) || '');
  const commits = entro ? await commitsDelPedido(ctx, o.value, p.repository, n, args.deadlineMs) : null;
  return {
    ok: true,
    value: {
      number: n,
      state: p.status === 'active' ? 'open' : entro ? 'merged' : 'closed',
      draft: p.isDraft === true,
      autoComplete: Boolean(p.autoCompleteSetBy),
      mergedAt: entro && p.closedDate ? String(p.closedDate) : null,
      mergeCommit: entro && /^[0-9a-f]{40}$/i.test(fusion) ? fusion.toLowerCase() : null,
      title: String(p.title || ''),
      // la descripción y el último commit de la rama: lo que firma quien publica un pedido del repo que entra sólo con su sí
      description: String(p.description || ''),
      headCommit: (p.lastMergeSourceCommit && p.lastMergeSourceCommit.commitId) || null,
      commitMessages: commits,
      // la rama de origen sin `refs/heads/`; null si Azure no la dio (quien la lee no la toma por ninguna)
      sourceBranch: /^refs\/heads\/./.test(String(p.sourceRefName || '')) ? String(p.sourceRefName).slice('refs/heads/'.length) : null,
      // el repo del pedido (`{ org, project, repo }`), para quien decide por el repo: el freno de pedidos, que no deja
      // publicar uno del repo que entra sólo con el sí del dueño. null si Azure no lo dio
      repository: p.repository && p.repository.name ? {
        org: o.value.split('/').pop().toLowerCase(),
        project: p.repository.project && p.repository.project.name ? String(p.repository.project.name) : null,
        repo: String(p.repository.name),
      } : null,
    },
  };
}

/** El comentario vivo de la ejecución en el pedido (T-521): un hilo cerrado, status-comments.js. */
function comentarioDeLaEjecucion(args, ctx) {
  const repo = ctx.repo || {};
  const o = orgDe(repo);
  if (o.problem) return o.problem;
  return require('./status-comments.js').upsertThread(ctx, { org: o.value, repo, args, correrAz, no });
}

module.exports = { 'change-request.open': abrirPedido, 'change-request.list': listarPedidos, 'change-request.read': leerPedido, 'change-request.status-comment': comentarioDeLaEjecucion };
// para las pruebas; no enumerables, así el conector no las toma por operaciones
for (const [k, v] of Object.entries({ llamadaAz, asunto, textoParaAz, correrAz, orgDe })) Object.defineProperty(module.exports, k, { value: v, enumerable: false });
