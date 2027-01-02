#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard({ hook: true }); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
// ── red de arranque (8.159): un error que se le escapa a este freno (una pieza que falta, un módulo roto) no deja pasar
// callado. Queda en hook-errors.log, que el aviso de arranque de la sesión cuenta, y se le dice a la persona. Frenar o
// pasar no cambia: la salida 1 de antes también dejaba pasar, y un 2 ya decidido se respeta. Usa sólo módulos de Node,
// porque la pieza que falta puede ser cualquiera del arnés. El mismo texto en cada freno (hook-boot-net.test.js).
if (require.main === module) {
  process.on('uncaughtException', (e) => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const nombre = path.basename(__filename);
    const frena = process.exitCode === 2;
    const que = String((e && e.message) || e).split('\n')[0].replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').slice(0, 300);
    try {
      // la carpeta del estado la decide el arnés (tycon-home.js, buscado hacia arriba desde este guion); sin él no se anota
      // y queda el aviso. Nunca se crea: que exista la casa propia cambia qué estado usa la máquina
      let dir = null;
      try {
        for (let d = __dirname, i = 0; i < 6 && !dir; i++, d = path.dirname(d)) {
          const lib = path.join(d, 'scripts', 'setup', 'harness', 'tycon-home.js');
          if (fs.existsSync(lib)) dir = require(lib).stateDir(os.homedir());
        }
      } catch (_) { dir = null; }
      if (dir && fs.existsSync(dir)) {
        fs.appendFileSync(path.join(dir, 'hook-errors.log'),
          `[${new Date().toISOString()}] ${nombre} ${frena ? 'FAILED CLOSED' : 'FAILED OPEN'}: se cayó sin revisar (${que})\n`);
      }
    } catch (_) { /* sin dónde anotarlo, queda el aviso */ }
    const aviso = `⚠️ TYCON ${nombre} se cayó y ${frena ? 'frenó' : 'dejó pasar sin revisar'}: ${que}. `
      + 'Reparalo: /tycon-harness dice si el arnés quedó bien instalado.';
    const escribio = (process.stdout.bytesWritten || 0) + (process.stdout.writableLength || 0) > 0;
    try { if (!frena && !escribio) fs.writeSync(1, `${JSON.stringify({ systemMessage: aviso })}\n`); } catch (_) { /* queda la salida de errores */ }
    try { fs.writeSync(2, `${aviso}\n`); } catch (_) { /* no hay otro canal */ }
    process.exit(frena ? 2 : 0);
  });
}
// ── fin de la red de arranque
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
// unpushed-work-notice.js — "trabajo commiteado que no está en origin". Cubre el caso en que el commit del backend
// queda SOLO local (el push nunca se ejecuta) y el frontend que lo consume se promueve a main: el smoke da verde
// contra ese backend local, así que ningún control pregunta "¿esto existe en el remoto?".
//
// QUÉ HACE (un script, tres eventos + un modo CLI — patrón retro-pending.js):
//   record (PostToolUse Bash):
//     · un `git ... commit` deja constancia del repo tocado (incluye `git -C <path>`) en el
//       ledger de sesión — es lo que el Stop-check consulta (el mtime del cwd NO ve commits
//       hechos con -C ni en worktrees).
//     · un `git push` que menciona main/master en un repo bajo el arnés → escanea el GRUPO de
//       repos EN ESE MOMENTO y grita si un hermano tiene trabajo sin subir — caza la promoción
//       hecha a mano, sin pasar por /tycon-merge-to-main.
//   stop (Stop): si esta sesión commiteó en algún repo (ledger) y ese repo quedó con commits no
//       alcanzables desde origin → decision:block UNA vez por repo+rama por sesión ("quedó sin
//       subir — ¿es WIP a propósito?"). La segunda vez deja pasar: un WIP legítimo no come spam.
//       Si la sesión pusheó a main, el chequeo cubre el grupo entero, no solo el cwd.
//       Una rama cuya punta la persona eligió dejar local en el cuadro de guardar (lib/keep-local-choice.js) no retiene:
//       se dice una vez por ese commit. Un commit encima, otra rama u otro repo retienen como siempre.
//       🔴 ATRIBUCIÓN POR SHA: el ledger guarda el sha de cada commit hecho por la
//       sesión (solo si el asunto del commit aparece en el comando — un `git commit` que no
//       commiteó no adopta el HEAD ajeno) y los shas reescritos por rebase/pull/cherry-pick/merge
//       en repos donde ya commiteó; el `cd X && git …` se sigue por segmento. Un commit sin subir
//       que no es de la sesión se reporta como AJENO ("NO lo toques"), nunca como "esta sesión
//       commiteó"; si git no responde, "autoría indeterminada". Sin esto, el escaneo del grupo (tras
//       un push a main) puede encontrar el commit local de OTRA sesión y el agente lo revierte y pushea.
//       Casos: 23-unpushed-notice.json del banco.
//   notice (SessionStart): escanea el repo del cwd + su grupo. Lo NUEVO (repo+rama+tip nuevo) se
//       lista expandido; lo ya-gritado se comprime a UNA línea de conteo — la memoria de lo
//       avisado es por (repo,rama,sha): un commit NUEVO en una rama vieja re-grita SIEMPRE
//       (un throttle por rama taparía justo el aviso que importa). Silencio total en verde.
//   --scan <repo> [--json] (CLI): mismo análisis, para el primer paso de /tycon-merge-to-main y para
//       humanos. IGNORA el kill-switch a propósito (apagar el reminder ambiental no puede
//       apagar el control del merge en silencio); el JSON lleva `scanned:true` para que "verde"
//       sea distinguible de "no corrió".
//
// GRUPO DE REPOS: `.tycon/advisors.yaml → repo_group:` (lista, relativa al parent del repo o
// absoluta) manda. Fallback: hermanos (mismo parent, depth 1) que sean repos git con `.tycon/` o
// `.advisors/` — pero SOLO si el parent tiene ≤12 repos git (un contenedor general tipo
// una raíz de repos con ~70 repos acoplaría productos ajenos; una carpeta de ~9 repos agrupa bien).
// Lo descartado se lista con motivo: un repo excluido en silencio es invisible justo cuando
// importa. Se excluyen agent-skills y el arnés (drift permanente por diseño) y
// los worktrees duplicados (dedup por git-common-dir). Quién es un repo del arnés lo dice su remoto
// `origin`, no la carpeta (scripts/lib/harness-repo.js): por nombre de carpeta, un
// clon descartable del arnés NO quedaría excluido, y un repo de producto bajo una carpeta llamada
// como el arnés quedaría afuera de este aviso sin que nada lo dijera.
//
// CRITERIO "SIN SUBIR": commits alcanzables desde ramas locales pero NO desde ningún ref de
// `origin` (el remoto canónico — un push a un remoto secundario/backup NO cuenta como subido). Sin fetch (barato y offline): los refs remotos locales pueden estar viejos — para el
// aviso alcanza; el gate del merge corre después de un fetch. Repo sin remoto → quiet.
//
// LÍMITES HONESTOS (declarados, no silenciosos):
//   · Multi-máquina: un commit local en la máquina A es invisible desde la máquina B — este hook
//     solo protege donde el trabajo vive.
//   · Commits en detached HEAD / rebase a medias no aparecen (se enumeran ramas).
//   · Un repo que excede el timeout se reporta como "no escaneado" — nunca se omite mudo.
// CARRIL: cada commit registrado anota además POR QUÉ CARRIL entró — `pipeline` si la
// sesión tiene una corrida viva (active/<sesión>.json, con su story), `adhoc` si declaró un atajo
// (adhoc/<sesión>.json), `ninguno` si no hay ninguno de los dos — en el registro de la sesión y en una
// constancia DURABLE, `carriles.jsonl`, que sube al buzón. Esa línea lleva {ts, carril, story, modo} y nada más: ni ruta,
// ni sha, ni mensaje. `modo` es el identificador del modo de trabajo con que se hizo, o null sin modo; si no se pudo
// saber, la línea va sin ese dato. Un commit hecho fuera de toda sesión no pasa por
// acá: no se ve, y la página lo dice como «no medido», nunca como cero. Sólo se anota un commit que
// de verdad se creó (sha conocido): «el comando dijo commit» no alcanza — por eso un commit cuyo
// asunto no aparece en el comando (`-m "$VAR"`) tampoco se ve, y también es no medido; con `-F archivo` se lee el
// asunto del archivo.
// Un atajo vencido (6 h, como el portón) no es carril; un commit hasta 3 h después de CERRAR la
// corrida de la sesión sigue siendo de esa corrida («Preparar el pull request» cierra antes del commit).
// Off: TYCON_UNPUSHED_NOTICE=0 (solo modos hook; --scan lo ignora). Fail-open total.
const fs = require('fs');
const os = require('os');
const path = require('path');
// La carpeta del estado la sabe scripts/setup/harness/tycon-home.js. Se carga SI ESTÁ, por su ruta: este
// archivo viaja suelto (al banco, a laboratorios de pruebas); ahí vale la ruta de siempre, que es la misma (T5 de
// scripts/tests/tycon-home.test.js). Si está y no carga, tira.
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();
const { gitOrThrow } = require(path.join(__dirname, '..', 'lib', 'clean-git-env.js'));
// La regla de rutas del pipeline, si está: este archivo viaja suelto, y sin ella el evento y el registro quedan como
// vienen, como antes de usarla. Sólo la pieza que falta lleva a eso: un módulo que falta adentro de ella, u otra falla,
// sigue saliendo. Se carga acá, fuera de todo try: una regla presente pero rota se cae al cargar y lo dice la red de
// arranque, en vez de dejar el evento vacío en el try de quien la usa.
const formasDeRuta = (() => {
  try { return require('../../skills/tycon-pipeline/scripts/lib/path-shape.js'); } catch (e) {
    if (!e || e.code !== 'MODULE_NOT_FOUND' || !String(e.message).split('\n')[0].includes('path-shape.js')) throw e;
    return null;
  }
})();
const nativeEvent = (evento) => (formasDeRuta ? formasDeRuta.nativeEvent(evento) : evento);
const nativeRecord = (registro) => (formasDeRuta ? formasDeRuta.nativeRecord(registro) : registro);
// una ruta escrita adentro del comando: en Windows llega como la escribe el bash de Git (`/c/repo`, `/tmp/msg.txt`)
const rutaEscrita = (p) => (formasDeRuta ? formasDeRuta.montajeDeGitBash(p) || formasDeRuta.nativePath(p) : p);
// Criterio ÚNICO de "repo del arnés", compartido con retro-pending.js y el portón de carril.
// Copiado al sandbox del banco junto con el hook (setups).
const { esRepoDelArnes } = require(path.join(__dirname, '..', 'lib', 'harness-repo.js'));
// el tope de cierres seguidos (lib/stop-cap.js); sin la pieza (una copia parcial del freno), retiene como antes de tenerlo
const tope = (() => { try { return require(path.join(__dirname, '..', 'lib', 'stop-cap.js')); } catch (_) { return { otraVuelta: () => ({ retener: true, vuelta: 0 }), soltar: () => {} }; } })();
// «Solo dejarlo local» elegido en el cuadro de guardar (lib/keep-local-choice.js). Sin la pieza (una copia suelta del
// gancho), nadie eligió: retiene como siempre. Sólo la pieza que falta lleva a eso; otra falla sale al cargar.
const keepLocal = (() => {
  try { return require(path.join(__dirname, '..', 'lib', 'keep-local-choice.js')); } catch (e) {
    if (!e || e.code !== 'MODULE_NOT_FOUND' || !String(e.message).split('\n')[0].includes('keep-local-choice.js')) throw e;
    return null;
  }
})();
/**
 * Las elecciones anotadas, `{ lista, falla }`. Sin poder leerlas, ninguna: el cierre retiene como si nadie hubiera elegido,
 * y `falla` dice por qué, para que el aviso lo nombre en vez de insistir sin motivo a la vista.
 */
function eleccionesLocales() {
  if (!keepLocal) return { lista: [], falla: null };
  try { return { lista: keepLocal.elecciones({ casa: keepLocal.casaDeLasElecciones() }), falla: null }; } catch (e) {
    return { lista: [], falla: String((e && e.message) || e).split('\n')[0] };
  }
}
/** La elección que cubre la punta de esa rama (el mismo repo, la misma rama y su commit exacto), o null. */
function eleccionDeLaRama(repoPath, b, lista) {
  if (!lista.length || !lista.some((c) => c.rama === b.branch && String(c.sha).startsWith(String(b.tip)))) return null;
  const punta = gitSafe(repoPath, ['rev-parse', '--verify', '-q', `refs/heads/${b.branch}^{commit}`]);
  return punta ? keepLocal.eleccionPara({ repo: repoPath, rama: b.branch, sha: punta, lista }) : null;
}

const STATE_DIR = path.join(stateDirOf(os.homedir()));
const STATE_FILE = path.join(STATE_DIR, 'unpushed-notice.json');
const MAX_PARENT_REPOS = 12;
const MAX_GROUP = 10;
const MAX_BRANCH_LINES = 8;
const GIT_TIMEOUT_MS = 3000;
// lo que falta subir de todas las ramas va en un solo git: un remoto sin ramas traídas lo hace recorrer toda la historia
const PENDING_TIMEOUT_MS = 10000;
// el tope de salida por defecto es de 1 MB: con miles de commits sin subir se pasa, y no es «nada sin subir»
const GIT_MAX_BUFFER = 64 * 1024 * 1024;

function real(p) { try { return fs.realpathSync(p); } catch { return String(p); } }
function sessionIdOf(event) {
  return event.session_id || process.env.CLAUDE_CODE_SESSION_ID || process.env.TYCON_SESSION_ID || process.env.CODEX_SESSION_ID || '_nosession';
}
// `strict`: un git que sale con error también sube. Lo usan los tres git que deciden todas las ramas del repo: si uno
// falla, el repo sale «no escaneado», nunca «sin remoto» ni «nada sin subir».
function git(cwd, args, timeout = GIT_TIMEOUT_MS, { strict = false } = {}) {
  try { return gitOrThrow(cwd, args, { timeout, maxBuffer: GIT_MAX_BUFFER }).trim(); }
  catch (e) { if (strict || (e && (e.signal || /ETIMEDOUT/.test(String(e.message))))) throw e; return ''; }
}
function gitSafe(cwd, args) { try { return git(cwd, args); } catch { return ''; } }
function isGitRepo(p) { return gitSafe(p, ['rev-parse', '--show-toplevel']) !== ''; }
function underHarness(root) { return esRepoDelArnes(root); }
function underArnes(root) {
  return fs.existsSync(path.join(root, '.tycon')) || fs.existsSync(path.join(root, '.advisors'));
}
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) || {}; } catch { return {}; }
}
/** Guarda lo ya avisado; `false` si no pudo (el mismo aviso volvería en cada cierre). */
function saveState(s) {
  try { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(s)); return true; } catch { return false; }
}
const FORMA_STORY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,24}$/;
// Vencimientos: los MISMOS que usa el portón de carril (story-gate-io.js → STALE_HOURS) y la purga de
// marker.js. Si el portón da por vencido un atajo, para el carril tampoco existe.
const ADHOC_VENCE_H = 6;
const MARKER_VENCE_H = 24;
// Un commit que llega poco después de CERRAR una corrida es de esa corrida: «Preparar el pull request» cierra el marker
// antes de que el dev apruebe el commit.
const CIERRE_RECIENTE_H = 3;
const vencido = (o, horas) => {
  const t = Date.parse((o && (o.lastTouch || o.declaredAt)) || '');
  return Number.isFinite(t) && Date.now() - t > horas * 3600e3;
};
const storyValida = (x) => (typeof x === 'string' && FORMA_STORY.test(x) ? x : null);
/** El identificador del modo de trabajo de una ejecución o de un camino corto: null sin modo, undefined si no tiene su forma. */
function modoDe(x) {
  if (x.workMode == null) return null;
  const { id } = x.workMode;
  return typeof id === 'string' && /^[a-z0-9-]{1,40}$/.test(id) ? id : undefined;
}
/** La corrida de esta sesión que se cerró hace poco (del archivo de corridas), o null. Nunca tira. */
function corridaRecienCerrada(sid, key) {
  try {
    const dir = path.join(STATE_DIR, 'timing-history');
    const limite = Date.now() - CIERRE_RECIENTE_H * 3600e3;
    let mejor = null;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      const ruta = path.join(dir, f);
      let st; try { st = fs.statSync(ruta); } catch { continue; }
      if (st.mtimeMs < limite) continue;          // sólo los archivados hace poco: barato aunque haya cientos
      let d; try { d = JSON.parse(fs.readFileSync(ruta, 'utf8')); } catch { continue; }
      const m = d && d.marker;
      const t = Date.parse((d && d.archivedAt) || '');
      if (!m || (m.sessionId !== sid && String(m.sessionId || '').replace(/[/\\]/g, '_') !== key)) continue;
      if (!Number.isFinite(t) || t < limite) continue;
      if (!mejor || t > mejor.t) mejor = { t, story: storyValida(m.storyId), modo: modoDe(m) };
    }
    return mejor;
  } catch { return null; }
}
/** El carril de la sesión al momento del commit, hecho en `root`. Nunca tira. */
function carrilDeSesion(sid, root) {
  const key = String(sid).replace(/[/\\]/g, '_');
  // «No existe» y «existe pero no se pudo leer» NO son lo mismo: el segundo no dice nada del carril, y
  // contarlo como `ninguno` pondría un commit hecho en plena corrida del lado de «fuera del pipeline».
  const ILEGIBLE = Symbol('ilegible');
  const leer = (dir) => {
    let texto;
    try { texto = fs.readFileSync(path.join(STATE_DIR, dir, `${key}.json`), 'utf8'); }
    catch (e) { return e && e.code === 'ENOENT' ? null : ILEGIBLE; }
    try { return JSON.parse(texto); } catch { return ILEGIBLE; }
  };
  const m = leer('active');
  if (m === ILEGIBLE) return { carril: 'ilegible', story: null };
  if (m && m.storyId && !vencido(m, MARKER_VENCE_H)) return { carril: 'pipeline', story: storyValida(m.storyId), modo: modoDe(m) };
  // los carriles que lleva la sesión (uno por copia), del almacén del camino corto: el más nuevo de los que siguen
  let io;
  let lleva;
  try { io = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-gate-io.js')); lleva = io.carrilesQueLleva(STATE_DIR, key, { todos: true }); } catch { return { carril: 'ilegible', story: null }; }
  if (lleva.ilegibles.length) return { carril: 'ilegible', story: null };
  const hora = (c) => Date.parse(c.declaredAt || c.lastTouch || '') || 0;
  const siguen = lleva.carriles.filter(({ carril: c }) => c.reason && !vencido(c, ADHOC_VENCE_H)).sort((x, y) => hora(y.carril) - hora(x.carril));
  const atajo = siguen.length ? siguen[0].carril : null;
  const cerrada = corridaRecienCerrada(sid, key);
  // Si hay las dos cosas, gana la más nueva: un atajo declarado DESPUÉS del cierre es otro trabajo.
  if (cerrada && (!atajo || Date.parse(atajo.declaredAt || atajo.lastTouch || '') < cerrada.t)) {
    return { carril: 'pipeline', story: cerrada.story, modo: cerrada.modo };
  }
  if (atajo) {
    // el modo es el del camino corto de la copia donde se hizo el commit; si ninguno es de esa copia, no se sabe
    let suyo;
    try { [suyo] = io.losQueContienen(siguen, root); } catch { suyo = undefined; }
    return { carril: 'adhoc', story: null, modo: suyo && modoDe(suyo.carril) };
  }
  return { carril: 'ninguno', story: null, modo: null };
}
function ledgerFile(sid) { return path.join(STATE_DIR, `unpushed-commits-${String(sid).replace(/[/\\]/g, '_')}.jsonl`); }
function readJsonl(file) {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return nativeRecord(JSON.parse(l)); } catch { return null; } }).filter(Boolean); }
  catch { return []; }
}

// ── grupo de repos ─────────────────────────────────────────────────────────────────────────────
function parseRepoGroup(root) {
  // Parser mínimo de `repo_group:` en .tycon/advisors.yaml — lista inline o con guiones.
  let text = '';
  try { text = fs.readFileSync(path.join(root, '.tycon', 'advisors.yaml'), 'utf8'); } catch { return null; }
  const inline = text.match(/^repo_group:\s*\[([^\]]*)\]/m);
  if (inline) return inline[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  const block = text.match(/^repo_group:\s*\n((?:\s+-\s+.*\n?)+)/m);
  if (block) return block[1].split('\n').map((l) => (l.match(/-\s+(.*)/) || [])[1]).filter(Boolean).map((s) => s.trim().replace(/^['"]|['"]$/g, ''));
  return null;
}
function groupOf(root) {
  const parent = path.dirname(root);
  const group = [{ path: root, why: 'repo actual' }];
  const discarded = [];
  const seen = new Set([real(gitSafe(root, ['rev-parse', '--git-common-dir']) ? path.resolve(root, gitSafe(root, ['rev-parse', '--git-common-dir'])) : root)]);
  const declared = parseRepoGroup(root);
  let source;
  if (declared) {
    source = 'repo_group declarado';
    for (const entry of declared) {
      const p = path.isAbsolute(entry) ? entry : path.join(parent, entry);
      if (!fs.existsSync(p)) { discarded.push({ path: p, reason: 'declarado en repo_group pero no existe acá' }); continue; }
      if (!isGitRepo(p)) { discarded.push({ path: p, reason: 'no es repo git' }); continue; }
      addRepo(p, 'repo_group');
    }
  } else {
    let entries = [];
    try { entries = fs.readdirSync(parent, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(parent, d.name)); } catch { entries = []; }
    const gitSiblings = entries.filter((p) => fs.existsSync(path.join(p, '.git')));
    if (gitSiblings.length > MAX_PARENT_REPOS) {
      source = `sin repo_group y parent con ${gitSiblings.length} repos (>${MAX_PARENT_REPOS}) — solo el repo actual; declarar repo_group: en .tycon/advisors.yaml para agrupar`;
    } else {
      source = 'hermanos (mismo directorio padre)';
      for (const p of gitSiblings) {
        if (real(p) === real(root)) continue;
        if (underHarness(p)) { discarded.push({ path: p, reason: 'repo del arnés (excluido por diseño)' }); continue; }
        if (!underArnes(p)) { discarded.push({ path: p, reason: 'sin .tycon/ ni .advisors/ (no está bajo el arnés)' }); continue; }
        addRepo(p, 'hermano');
      }
    }
  }
  function addRepo(p, why) {
    if (group.length >= MAX_GROUP) { discarded.push({ path: p, reason: `cap de ${MAX_GROUP} repos` }); return; }
    const common = gitSafe(p, ['rev-parse', '--git-common-dir']);
    const key = real(common ? path.resolve(p, common) : p);
    if (seen.has(key)) { discarded.push({ path: p, reason: 'worktree del mismo repo (dedup)' }); return; }
    seen.add(key);
    group.push({ path: p, why });
  }
  return { source, repos: group, discarded };
}

// ── scan de un repo ────────────────────────────────────────────────────────────────────────────
// Los commits sin subir de cada rama del último escaneo, por `<repo real>|<rama>`: classifyBranch los usa sin volver a
// preguntarle a git rama por rama (el push a main escanea varios repos, y `main` se repite entre ellos).
const pendingByBranch = new Map();

// Tres git por repo, tenga las ramas que tenga: el remoto, lo que falta subir de TODAS las ramas con sus padres, y las
// puntas. Una rama tiene trabajo sin subir si su punta está entre lo que falta subir (si el remoto alcanzara la punta,
// alcanzaría todo lo de abajo); lo suyo son sus antecesores dentro de ese conjunto. Rama por rama eran dos git por rama:
// cientos en un repo con muchas ramas, en cada cierre de turno.
function scanRepo(repoPath) {
  const out = { path: repoPath, scanned: false, branches: [] };
  try {
    const remotes = git(repoPath, ['remote'], GIT_TIMEOUT_MS, { strict: true }).split('\n').filter(Boolean);
    if (!remotes.length) { out.scanned = true; out.noRemote = true; return out; }
    const remote = remotes.includes('origin') ? 'origin' : remotes[0];
    out.remote = remote;
    const parents = new Map();
    for (const line of git(repoPath, ['rev-list', '--parents', '--branches', '--not', `--remotes=${remote}`], PENDING_TIMEOUT_MS, { strict: true }).split('\n')) {
      const [sha, ...up] = line.split(' ').filter(Boolean);
      if (sha) parents.set(sha, up);
    }
    out.scanned = true;
    if (!parents.size) return out;
    const refs = git(repoPath, ['for-each-ref', 'refs/heads', '--format=%(refname:short)\t%(objectname)\t%(objectname:short)\t%(contents:subject)'], GIT_TIMEOUT_MS, { strict: true });
    for (const line of refs.split('\n').filter(Boolean)) {
      const [branch, full, tip, ...rest] = line.split('\t');
      if (!parents.has(full)) continue;
      const own = new Set();
      const stack = [full];
      while (stack.length) {
        const sha = stack.pop();
        if (own.has(sha) || !parents.has(sha)) continue;
        own.add(sha);
        stack.push(...parents.get(sha));
      }
      pendingByBranch.set(`${real(repoPath)}|${branch}`, [...own]);
      const subject = rest.join('\t');
      out.branches.push({ branch, tip, count: own.size || 1, subject: subject.slice(0, 90), wip: /\bwip\b|\bparked\b/i.test(subject + branch) });
    }
  } catch (e) {
    out.error = /ETIMEDOUT|SIGTERM/.test(String(e && e.message)) ? 'timeout' : 'error git';
  }
  return out;
}
function scanGroup(root) {
  const g = groupOf(root);
  return { scanned: true, groupSource: g.source, repos: g.repos.map((r) => Object.assign(scanRepo(r.path), { why: r.why })), discarded: g.discarded };
}

// ── render del aviso (con memoria de lo ya gritado: clave repo|rama|tipSha) ────────────────────
function renderNotice(scan, state, opts) {
  const reported = state.reported || {};
  const fresh = []; let known = 0; const problems = [];
  for (const repo of scan.repos) {
    if (repo.error) { problems.push(`⚠ ${short(repo.path)}: no escaneado (${repo.error}) — indistinguible de verde NO es (correr --scan a mano)`); continue; }
    if (repo.noRemote || !repo.branches) continue;
    // TODAS las ramas entran a la memoria (también las que exceden el cap de líneas) — si no,
    // la línea de overflow re-gritaba para siempre en repos con >8 ramas crónicas.
    const nuevas = [];
    for (const b of repo.branches) {
      const key = `${real(repo.path)}|${b.branch}|${b.tip}`;
      if (reported[key] && !opts.expandAll) { known++; continue; }
      nuevas.push(b);
      reported[key] = { ts: new Date().toISOString() };
    }
    for (const b of nuevas.slice(0, MAX_BRANCH_LINES))
      fresh.push(`  - ${short(repo.path)} → ${b.branch} @ ${b.tip}: ${b.count} commit(s) que NO están en ${repo.remote}${b.wip ? ' (wip)' : ''} — "${b.subject}"`);
    if (nuevas.length > MAX_BRANCH_LINES) fresh.push(`  - ${short(repo.path)}: +${nuevas.length - MAX_BRANCH_LINES} rama(s) nuevas más — ver --scan`);
  }
  state.reported = prune(reported);
  return { fresh, known, problems };
}
function prune(reported) {
  // Retención 90 días: una clave vieja cuyo tip cambió ya no matchea; la que no cambió no re-grita.
  const cutoff = Date.now() - 90 * 86400000;
  const out = {};
  for (const [k, v] of Object.entries(reported)) if ((Date.parse(v.ts) || 0) >= cutoff) out[k] = v;
  return out;
}
function short(p) { return path.basename(path.dirname(p)) + '/' + path.basename(p); }
function scanCmd() { return `node ${path.join(__dirname, 'unpushed-work-notice.js')} --scan <repo>`; }

// ── modos ──────────────────────────────────────────────────────────────────────────────────────
function notice(event) {
  const cwd = event.cwd || process.cwd();
  const root = gitSafe(cwd, ['rev-parse', '--show-toplevel']);
  if (!root || underHarness(root) || !underArnes(root)) return;
  const scan = scanGroup(root);
  const state = loadState();
  const { fresh, known, problems } = renderNotice(scan, state, { expandAll: false });
  saveState(state);
  if (!fresh.length && !problems.length) return; // silencio en verde (lo conocido no re-grita solo)
  const lines = [...fresh, ...problems];
  if (known) lines.push(`  (+${known} rama(s) ya avisadas antes siguen sin subir — \`${scanCmd()}\` para verlas)`);
  // ⚠️ Este aviso corre en SessionStart, donde stdout SÍ se inyecta al contexto — acá stdout es
  // EL canal correcto (la revisión adversarial lo marcó como inerte junto a los de PostToolUse y
  // el banco cazó el error: exit 2 en SessionStart rompería el arranque de la sesión).
  process.stdout.write(`<system-reminder>\n🔴 trabajo sin subir (commits locales que no están en el remoto) — grupo: ${scan.groupSource}:\n${lines.join('\n')}\nSi es WIP a propósito, seguí; si es una entrega, el push falta. Off: TYCON_UNPUSHED_NOTICE=0 (no afecta el chequeo del merge).\n</system-reminder>\n`);
}

// Parsea un comando compuesto en invocaciones git: por segmento (| ; &&), tokenizando las
// opciones globales de git para que `-C <path>` (repo target) no se confunda con el `-C <sha>`
// de `git commit` (reuse-message) ni `git config commit.x` cuente como commit.
// Además lleva el cwd EFECTIVO por segmento: `cd X && git commit` es el patrón más común de los
// agentes (el cwd se resetea entre llamadas) y resolverlo con el cwd del evento anotaría el sha
// del repo EQUIVOCADO.
function gitInvocations(cmd, baseCwd) {
  const out = [];
  let cur = baseCwd || process.cwd(); let prev = cur; const stack = [];
  const unq = (t) => String(t || '').replace(/^['"]|['"]$/g, '');
  for (const seg of String(cmd).split(/\|\||&&|[|;\n]/)) {
    const toks = seg.trim().match(/"[^"]*"|'[^']*'|\S+/g) || [];
    if (!toks.length) continue;
    if (toks[0] === 'cd' || toks[0] === 'pushd') {
      const arg = unq(toks[1]);
      let next;
      if (!arg || arg === '~') next = os.homedir();
      else if (arg === '-') next = prev;
      else next = path.resolve(cur, rutaEscrita(arg.replace(/^~(?=\/|$)/, os.homedir())));
      if (toks[0] === 'pushd') stack.push(cur);
      prev = cur; cur = next; continue;
    }
    if (toks[0] === 'popd') { if (stack.length) { prev = cur; cur = stack.pop(); } continue; }
    const gi = toks.findIndex((t) => t === 'git' || t.endsWith('/git'));
    if (gi < 0) continue;
    let i = gi + 1; let repoArg = null; let sub = null;
    while (i < toks.length) {
      const t = toks[i];
      if (t === '-C') { repoArg = unq(toks[i + 1]); i += 2; continue; }
      if (t === '-c' || t === '--exec-path' || t === '--git-dir' || t === '--work-tree') { i += 2; continue; }
      if (t.startsWith('-')) { i += 1; continue; }
      sub = t; break;
    }
    // la carpeta donde corre ese git: con `-C <repo>`, <repo> (también para un `-F` relativo)
    if (sub) out.push({ sub, seg, cwd: repoArg ? path.resolve(cur, rutaEscrita(repoArg)) : cur });
  }
  return out;
}

// ¿HEAD es un commit que ESTE comando acaba de crear? Sin estado previo ("HEAD antes") se decide
// por el CONTENIDO: el asunto del commit de HEAD tiene que aparecer en el comando (`-m "…"`,
// heredoc `$(cat <<'EOF' …)`), o la última entrada del reflog es un `commit (amend)` reciente.
// Un `git commit` que NO commiteó (nada que commitear, pre-commit rechazado, exit enmascarado por
// `| tail`) NO puede anotar el HEAD actual: puede ser un commit AJENO — y "reciente"
// no alcanza para distinguirlo.
// Con `-F <archivo>` (o `--file`) el asunto no está en el comando sino en el archivo: se lee el primer párrafo del
// archivo, como lo arma git (renglones juntos con un espacio, sin los comentarios), y se compara con el asunto de HEAD.
// Un archivo que ya no está, o `-F -` (el mensaje entra por la entrada estándar, que el comando ya trae escrita), no
// suma nada: queda la comparación con el comando.
function subjectFromFileArg(seg, segCwd) {
  const m = String(seg || '').match(/(?:^|\s)(?:-F|--file)(?:=|\s+)("[^"]*"|'[^']*'|[^\s;&|]+)/);
  if (!m) return null;
  const f = m[1].replace(/^['"]|['"]$/g, '');
  if (!f || f === '-') return null;
  try {
    const texto = fs.readFileSync(path.resolve(segCwd || process.cwd(), rutaEscrita(f)), 'utf8');
    const renglones = texto.split(/\r?\n/).filter((l) => !/^#/.test(l));
    while (renglones.length && !renglones[0].trim()) renglones.shift();
    const fin = renglones.findIndex((l) => !l.trim());
    const asunto = (fin < 0 ? renglones : renglones.slice(0, fin)).map((l) => l.trim()).join(' ').trim();
    return asunto || null;
  } catch { return null; }
}
function freshCommitSha(root, cmd, seg, segCwd) {
  try {
    const what = git(root, ['reflog', '-1', '--format=%gs']);
    if (!/^commit\b/.test(what)) return null;
    const ct = Number(git(root, ['log', '-1', '--format=%ct'])) || 0;
    const ageOk = Math.abs(Date.now() / 1000 - ct) <= 600;
    const subject = git(root, ['log', '-1', '--format=%s']).trim();
    const subjectInCmd = subject.length >= 3 && String(cmd).includes(subject);
    const fromFile = subjectFromFileArg(seg, segCwd);
    const subjectInFile = subject.length >= 3 && fromFile === subject;
    const amend = /^commit \(amend\)/.test(what) && ageOk;
    if (!subjectInCmd && !subjectInFile && !amend) return null;
    return git(root, ['rev-parse', 'HEAD']) || null;
  } catch { return null; }
}
// La carpeta git común del repo (en un worktree, la del repo principal), absoluta: con ella se miran los commits de una
// carpeta de trabajo que después se borró. null si git no la dice.
function carpetaComun(root) {
  const c = gitSafe(root, ['rev-parse', '--git-common-dir']);
  return c ? path.resolve(root, c) : null;
}

/**
 * Una carpeta del registro que ya no existe (un worktree borrado): la línea del aviso, o null si lo que la sesión
 * commiteó ahí no quedó pendiente. Se prueban todos los commits que el registro le anota (`commit` y `rewrite`) contra
 * su carpeta git común: uno queda pendiente si alguna rama local lo tiene y ninguna remota. Un commit reescrito ya no
 * está en ninguna rama con su sha viejo; uno que el repo ya no tiene, tampoco.
 */
function carpetaBorrada(repoPath, entries) {
  const deAca = entries.filter((e) => e.repo && real(e.repo) === real(repoPath));
  const shas = [...new Set(deAca.flatMap((e) => (e.kind === 'commit' ? [e.sha] : e.kind === 'rewrite' && Array.isArray(e.shas) ? e.shas : []))
    .filter((s) => typeof s === 'string' && /^[0-9a-f]{7,40}$/i.test(s)))];
  const common = deAca.map((e) => e.common).filter((c) => typeof c === 'string' && c).pop() || null;
  const cortos = (lista) => lista.map((s) => s.slice(0, 7)).join(', ');
  const linea = (por) => `  - ${short(repoPath)}: la carpeta ya no existe; ${por}`;
  if (!shas.length) return linea('el registro no tiene ningún commit suyo para mirar');
  if (!common || !fs.existsSync(common)) return linea(`no sé en qué repo vivía: no pude ver en el remoto ${cortos(shas)}`);
  try {
    git(common, ['rev-parse', '--git-dir'], GIT_TIMEOUT_MS, { strict: true });
    const pendientes = shas.filter((s) => {
      try { git(common, ['cat-file', '-e', `${s}^{commit}`], GIT_TIMEOUT_MS, { strict: true }); } catch (e) { if (e && e.signal) throw e; return false; }
      const en = (refs) => git(common, ['for-each-ref', '--contains', s, '--format=%(refname)', refs], PENDING_TIMEOUT_MS, { strict: true }) !== '';
      return en('refs/heads') && !en('refs/remotes');
    });
    return pendientes.length ? linea(`commit(s) en una rama local que no están en el remoto: ${cortos(pendientes)}`) : null;
  } catch {
    return linea(`git no contestó en ${short(common)}: no pude ver en el remoto ${cortos(shas)}`);
  }
}

function unpushedShas(root, remote, ref) {
  return git(root, ['rev-list', ref, '--not', `--remotes=${remote}`]).split('\n').filter(Boolean);
}
const REWRITE_SUBS = new Set(['rebase', 'pull', 'cherry-pick', 'merge']);

function record(event) {
  const cmd = String((event.tool_input && event.tool_input.command) || '');
  if (!/\bgit\b/.test(cmd)) return;
  const cwd = event.cwd || process.cwd();
  const sid = sessionIdOf(event);
  for (const inv of gitInvocations(cmd, cwd)) {
    if (inv.sub !== 'commit' && inv.sub !== 'push' && !REWRITE_SUBS.has(inv.sub)) continue;
    const root = gitSafe(inv.cwd, ['rev-parse', '--show-toplevel']);
    // Mismo gating que el notice: solo repos bajo el arnés (un Stop-block en un repo personal
    // que el arnés no mira en ningún otro lado sería ruido sin control que lo respalde).
    if (!root || underHarness(root) || !underArnes(root)) continue;
    if (inv.sub === 'commit') {
      try {
        fs.mkdirSync(STATE_DIR, { recursive: true });
        // El sha del commit recién hecho es lo que permite ATRIBUIR en el Stop: anotar solo el repo
        // haría que un commit local de OTRA sesión en el mismo grupo se reportara como "esta sesión
        // commiteó" y el agente lo revirtiera. `sha: null` = el comando dijo commit pero
        // no creó ninguno (distinto de una entrada legacy sin la clave, que se trata como propia).
        const ts = new Date().toISOString();
        const sha = freshCommitSha(root, cmd, inv.seg, inv.cwd);
        const { carril, story, modo } = carrilDeSesion(sid, root);
        fs.appendFileSync(ledgerFile(sid), JSON.stringify({ ts, repo: root, kind: 'commit', sha, carril, story, common: carpetaComun(root) }) + '\n');
        // La constancia durable, sin ruta ni sha: sube al buzón. Sólo si el commit existe.
        if (sha) fs.appendFileSync(path.join(STATE_DIR, 'carriles.jsonl'), JSON.stringify({ ts, carril, story, modo }) + '\n');
      } catch { /* fail-open: la constancia es ayuda, no evidencia */ }
      continue;
    }
    if (REWRITE_SUBS.has(inv.sub)) {
      // rebase/pull --rebase/cherry-pick/merge REESCRIBEN los shas: el commit propio pasaría a
      // "ajeno" justo antes del push. Solo si la sesión ya commiteó en ese repo, los
      // commits sin subir de HEAD siguen siendo suyos con otro sha.
      try {
        const mineHere = readJsonl(ledgerFile(sid)).some((e) => e.kind === 'commit' && real(e.repo) === real(root));
        if (!mineHere) continue;
        const remotes = git(root, ['remote']).split('\n').filter(Boolean);
        const remote = remotes.includes('origin') ? 'origin' : remotes[0];
        if (!remote) continue;
        const shas = unpushedShas(root, remote, 'HEAD');
        if (shas.length) fs.appendFileSync(ledgerFile(sid), JSON.stringify({ ts: new Date().toISOString(), repo: root, kind: 'rewrite', shas, common: carpetaComun(root) }) + '\n');
      } catch { /* fail-open */ }
      continue;
    }
    const branch = gitSafe(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const pushMain = /\bpush\b[^\n]*\b(main|master)\b/.test(inv.seg)
      || (/^(main|master)$/.test(branch) && !/\bpush\b[^\n]*\b(dev|develop|feat|feature|fix|hotfix|release)\b/.test(inv.seg));
    if (!pushMain) continue;
    try { fs.appendFileSync(ledgerFile(sid), JSON.stringify({ ts: new Date().toISOString(), repo: root, kind: 'push-main' }) + '\n'); } catch { /* fail-open */ }
    // Promoción en curso: escanear el grupo YA — es el momento en que una entrega a medias se puede frenar.
    const scan = scanGroup(root);
    const bad = scan.repos.filter((r) => (r.branches || []).length);
    const probs = scan.repos.filter((r) => r.error);
    if (!bad.length && !probs.length) continue;
    // Misma atribución que el Stop: este aviso llega ANTES y es el que el agente lee
    // mientras todavía opera — sin la marca, el commit ajeno se presenta como "de la entrega".
    const ctx = mineContext(sid);
    const lines = bad.flatMap((r) => r.branches.slice(0, MAX_BRANCH_LINES).map((b) => `  - ${short(r.path)} → ${b.branch} @ ${b.tip}: ${b.count} commit(s) solo locales${b.wip ? ' (wip)' : ''} ${ownerTag(classifyBranch(r.path, b.branch, r.remote, ctx))}`))
      .concat(probs.map((r) => `  - ⚠ ${short(r.path)}: no escaneado (${r.error})`));
    // stderr + exit 2, no stdout: en PostToolUse el stdout va SOLO al debug log y el agente
  // jamás lo vería. Canal documentado que sí llega al modelo: stderr con exit 2 (la
  // herramienta ya corrió; no bloquea nada, sólo hace visible el aviso).
  process.stderr.write(`🔴 estás promoviendo a main y hay trabajo SIN SUBIR en el grupo de repos (${scan.groupSource}) — ¿la entrega está completa? (pasó: se promovió el front con el backend sólo local):\n${lines.join('\n')}\nMostrale esto al dev ANTES de seguir.\nCómo seguir: decile al dev qué falta subir y esperá su respuesta.\n`);
    process.exit(2); // un aviso por comando alcanza — y por el único canal que el agente LEE
  }
}

function cleanOldLedgers() {
  try {
    const cutoff = Date.now() - 7 * 86400000;
    for (const f of fs.readdirSync(STATE_DIR)) {
      if (!/^unpushed-commits-.*\.jsonl$/.test(f)) continue;
      const fp = path.join(STATE_DIR, f);
      try { if (fs.statSync(fp).mtimeMs < cutoff) fs.unlinkSync(fp); } catch { /* fail-open */ }
    }
  } catch { /* fail-open */ }
}

function stop(event) {
  cleanOldLedgers();
  const sid = sessionIdOf(event);
  const entries = readJsonl(ledgerFile(sid));
  if (!entries.length) return;
  const repos = new Map();
  for (const e of entries) if (e.repo) repos.set(real(e.repo), e.repo);
  // Si la sesión pusheó a main, el chequeo cubre el grupo de ese repo (la sesión que solo mergea
  // no commitea).
  for (const e of entries.filter((x) => x.kind === 'push-main')) {
    for (const r of groupOf(e.repo).repos) repos.set(real(r.path), r.path);
  }
  // Atribución por sha: los commits que ESTA sesión hizo son los del ledger. Un
  // commit sin subir que no está ahí es de otra sesión (o anterior al ledger): se avisa con otras
  // palabras y con la prohibición explícita de tocarlo; decir "esta sesión commiteó" sobre un commit ajeno
  // llevaría al agente a revertirlo y pushearlo.
  const ctx = mineContext(sid);
  const state = loadState();
  const seen = state.stopSeen || {};
  const own = []; const foreign = []; const unknown = []; const problems = []; const gone = []; const locales = [];
  const { lista: elegidas, falla: fallaElecciones } = eleccionesLocales();
  const reported = state.reported || {};
  for (const repoPath of repos.values()) {
    // una carpeta borrada no se escanea: se prueban sus commits y, si hace falta, se avisa una sola vez por sesión
    if (!fs.existsSync(repoPath)) {
      const key = `${sid}|${real(repoPath)}|carpeta-borrada`;
      if (seen[key]) continue;
      const line = carpetaBorrada(repoPath, entries);
      if (!line) continue;
      seen[key] = { ts: new Date().toISOString() };
      gone.push(line);
      continue;
    }
    const scan = scanRepo(repoPath);
    if (scan.error) { problems.push(`  - ⚠ ${short(repoPath)}: no escaneado (${scan.error}) — no se pudo mirar; correr --scan a mano`); continue; }
    for (const b of scan.branches || []) {
      // la persona eligió dejar ESTE commit local: se dice una vez por commit, sin retener el cierre. Lo ya dicho entra
      // también en la memoria del aviso de arranque, que lo cuenta en un renglón en vez de gritarlo
      const elegida = eleccionDeLaRama(repoPath, b, elegidas);
      if (elegida) {
        const key = `${real(repoPath)}|${b.branch}|local|${elegida.sha}`;
        if (seen[key]) continue;
        seen[key] = { ts: new Date().toISOString() };
        reported[`${real(repoPath)}|${b.branch}|${b.tip}`] = { ts: new Date().toISOString() };
        locales.push(`  - ${short(repoPath)} → ${b.branch} @ ${b.tip}: ${b.count} commit(s) que NO están en ${scan.remote}`);
        continue;
      }
      const cls = classifyBranch(repoPath, b.branch, scan.remote, ctx);
      // 1 aviso por repo+rama+CLASE por sesión: un WIP legítimo no come spam, pero si
      // la rama pasa de "ajena" a "propia" (la sesión commiteó encima) el aviso propio SÍ sale.
      const key = `${sid}|${real(repoPath)}|${b.branch}|${cls}`;
      if (seen[key]) continue;
      seen[key] = { ts: new Date().toISOString() };
      const line = `  - ${short(repoPath)} → ${b.branch} @ ${b.tip}: ${b.count} commit(s) que NO están en ${scan.remote}${b.wip ? ' (wip)' : ''}${cls === 'own-rewritten' ? ' (shas reescritos por rebase/cherry-pick; la rama la commiteó esta sesión)' : ''}`;
      ({ own, 'own-rewritten': own, foreign, unknown })[cls].push(line);
    }
  }
  state.stopSeen = prune(seen);
  state.reported = prune(reported);
  const guardado = saveState(state);
  const local = locales.length ? `ℹ️ quedó sólo en local, como eligió la persona en el cuadro (este aviso sale una vez por commit):\n${locales.join('\n')}\nNo lo empujes ni vuelvas a preguntar por el empuje. Lo que queda en local se recuerda menos: /wip lo muestra hasta que se suba.` : null;
  if (!own.length && !foreign.length && !unknown.length && !problems.length && !gone.length) {
    tope.soltar({ freno: 'unpushed-work-notice', sesion: sid });
    if (local) process.stdout.write(JSON.stringify({ systemMessage: local }) + '\n');
    return;
  }
  const parts = [];
  if (own.length) parts.push(`⛔ trabajo sin subir: esta sesión commiteó y quedaron commits que NO están en el remoto:\n${own.join('\n')}\nSi es WIP a propósito, decíselo al dev en una línea y cerrá (este aviso no se repite para la misma rama). Si es una entrega, falta el push: decíselo al dev y pusheá sólo con su OK — pasó (2026-08-25): el backend quedó solo local y el front se promovió igual.\nCómo seguir: decile al dev qué quedó sin subir; pusheá sólo con su OK.`);
  if (foreign.length) parts.push(`⚠️ hay commits sin subir que esta sesión NO hizo (otra sesión de Claude/Codex, el dev desde la terminal, o commits anteriores a este registro):\n${foreign.join('\n')}\n🔴 NO los revertas, NO los pushees ni los toques: no son tuyos. Decíselo al dev en una línea y cerrá — si SABÉS que los hiciste vos (p. ej. con sha reescrito), decíselo igual y que decida él; no decidas solo. Caso 2026-08-31: un agente revirtió y pusheó el commit de prueba de otra sesión porque este aviso lo llamaba suyo.\nCómo seguir: decile al dev en una línea qué commits ajenos quedaron sin subir.`);
  if (unknown.length) parts.push(`⚠️ commits sin subir cuya autoría no se pudo determinar (git no respondió a tiempo):\n${unknown.join('\n')}\nNo los toques; decíselo al dev y que decida.`);
  if (problems.length) parts.push(`⚠️ repos que no se pudieron escanear (esto NO es verde):\n${problems.join('\n')}`);
  if (gone.length) parts.push(`⚠️ carpetas de trabajo que ya no existen (este aviso sale una sola vez por carpeta):\n${gone.join('\n')}\nSi esos commits ya entraron por otra rama, no hace falta nada; si no, decíselo al dev en una línea.`);
  if (local) parts.push(local);
  if (fallaElecciones) parts.push(`⚠️ no pude leer las elecciones de «Solo dejarlo local» (${fallaElecciones}): si la persona eligió dejarlo local, por eso insisto.`);
  // un repo que no se pudo mirar no queda en la memoria de lo avisado, y sin poder guardarla nada queda: los dos
  // volverían en cada cierre. El tope de cierres seguidos (lib/stop-cap.js) deja cerrar pasada la tercera, con el aviso
  if (problems.length || !guardado) {
    const v = tope.otraVuelta({ freno: 'unpushed-work-notice', sesion: sid, stopHookActive: event.stop_hook_active === true });
    if (!v.retener) {
      process.stdout.write(JSON.stringify({ systemMessage: `${parts.join('\n\n')}\n\n(No retengo más el cierre: ${v.motivo}${guardado ? '' : `; no pude guardar lo ya avisado en ${STATE_FILE}`}.)` }) + '\n');
      return;
    }
  }
  process.stdout.write(JSON.stringify({ decision: 'block', reason: parts.join('\n\n') }) + '\n');
}

// ── atribución propio/ajeno (compartida por el Stop y el aviso del push a main) ─────────────────
// ctx = { mine: Set<sha>, legacyRepos: Set<realpath>, committedRepos: Set<realpath> }
//   mine: shas anotados por esta sesión (commits + reescrituras).
//   legacyRepos: repos con entradas `commit` SIN la clave `sha` (formato anterior,
//     ledger vivo 7 días) → se tratan como propias: la transición no puede convertir "pusheá" en
//     "no pushees".
//   committedRepos: repos donde la sesión commiteó de verdad → criterio de respaldo para la rama
//     ACTUAL de ese repo cuando ningún sha matchea (rebase fuera de este registro).
function mineContext(sid) {
  const entries = readJsonl(ledgerFile(sid));
  const mine = new Set(); const legacyRepos = new Set(); const committedRepos = new Set();
  for (const e of entries) {
    if (e.kind === 'commit') {
      if (!('sha' in e)) { legacyRepos.add(real(e.repo)); committedRepos.add(real(e.repo)); }
      else if (e.sha) { mine.add(e.sha); committedRepos.add(real(e.repo)); }
    } else if (e.kind === 'rewrite') {
      for (const s of e.shas || []) mine.add(s);
    }
  }
  return { mine, legacyRepos, committedRepos };
}
// → 'own' | 'own-rewritten' | 'foreign' | 'unknown'
function classifyBranch(repoPath, branch, remote, ctx) {
  const rp = real(repoPath);
  if (ctx.legacyRepos.has(rp)) return 'own';
  if (ctx.mine.size) {
    // lo que el escaneo ya calculó para esta rama; sin eso (el escaneo falló), se le pregunta a git
    let shas = pendingByBranch.get(`${rp}|${branch}`);
    if (!shas) { try { shas = unpushedShas(repoPath, remote, branch); } catch { return 'unknown'; } }
    if (shas.some((s) => ctx.mine.has(s))) return 'own';
  }
  if (ctx.committedRepos.has(rp) && gitSafe(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD']) === branch) return 'own-rewritten';
  return 'foreign';
}
function ownerTag(cls) {
  return cls === 'foreign' ? '(NO es de esta sesión — no tocar)'
    : cls === 'unknown' ? '(autoría indeterminada — no tocar)'
      : cls === 'own-rewritten' ? '(propio, shas reescritos)' : '(propio)';
}

function scanCli(argv) {
  const i = argv.indexOf('--scan');
  const repoArg = argv[i + 1];
  const asJson = argv.includes('--json');
  const root = gitSafe(repoArg || process.cwd(), ['rev-parse', '--show-toplevel']);
  if (!root) {
    const msg = { scanned: false, error: `no es un repo git: ${repoArg || process.cwd()}` };
    process.stdout.write(asJson ? JSON.stringify(msg) + '\n' : `⚠ ${msg.error}\n`);
    process.exitCode = 2;
    return;
  }
  const scan = scanGroup(root);
  if (asJson) { process.stdout.write(JSON.stringify(scan, null, 1) + '\n'); return; }
  process.stdout.write(`grupo (${scan.groupSource}):\n`);
  for (const r of scan.repos) {
    if (r.error) { process.stdout.write(`  ⚠ ${r.path}: NO ESCANEADO (${r.error})\n`); continue; }
    if (r.noRemote) { process.stdout.write(`  - ${r.path}: sin remoto (local puro)\n`); continue; }
    if (!r.branches.length) { process.stdout.write(`  ✓ ${r.path}: todo en ${r.remote}\n`); continue; }
    process.stdout.write(`  🔴 ${r.path}:\n`);
    for (const b of r.branches) process.stdout.write(`      ${b.branch} @ ${b.tip}: ${b.count} commit(s) solo locales${b.wip ? ' (wip)' : ''} — "${b.subject}"\n`);
  }
  for (const d of scan.discarded) process.stdout.write(`  (descartado: ${d.path} — ${d.reason})\n`);
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--scan')) return scanCli(argv); // el CLI ignora el kill-switch a propósito
  if (process.env.TYCON_UNPUSHED_NOTICE === '0') return;
  let event = {};
  try { const s = fs.readFileSync(0, 'utf8'); event = s ? nativeEvent(JSON.parse(s)) : {}; } catch { event = {}; }
  const argMode = (argv.indexOf('--mode') >= 0) ? argv[argv.indexOf('--mode') + 1] : null;
  const evName = event.hook_event_name || '';
  const mode = argMode
    || (event.tool_name ? 'record' : null)
    || (evName === 'SessionStart' || event.source ? 'notice' : null)
    || (evName === 'Stop' || ('stop_hook_active' in event) ? 'stop' : null);
  if (mode === 'record') return record(event);
  if (mode === 'stop') return stop(event);
  if (mode === 'notice') return notice(event);
}
try { main(); } catch { /* fail-open: nunca rompe un push, un stop ni un arranque */ }
