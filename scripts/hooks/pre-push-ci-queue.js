#!/usr/bin/env node
'use strict';
/**
 * pre-push-ci-queue.js — el freno de empujes: no se empuja una rama al repo del arnés si ya hay 3 pedidos con su CI
 * corriendo o esperando máquina.
 *
 * EL CASO. Las sesiones de una máquina empujan cada una cuando termina. La plataforma tiene una cantidad fija de máquinas
 * para la CI: con muchos empujes a la vez, las ejecuciones se apilan, la cola se queda quieta una hora y ningún pedido
 * termina (21/11, 23/11 y 7/12, con 24 esperando). Este freno es el turno: con menos de 3 el empuje sale; con 3 o más,
 * no, y el aviso dice cuántos y cuáles. El primero que vuelve a empujar cuando baja, entra.
 *
 * QUÉ CUENTA. Los pedidos abiertos del repo, distintos, que tienen alguna ejecución de la CI en cola o en curso (también
 * las que nombran el pedido y no la rama). No cuenta el pedido de la rama que se empuja (su ejecución nueva reemplaza la
 * vieja) ni la cola de merge, que tiene su propio tope. Un empuje de varias ramas suma cada una.
 *
 * QUÉ NO FRENA. Una rama cuyo pedido abierto está en borrador (su CI no corre). Una rama sin pedido sí: el empuje es el
 * turno del pedido que viene.
 *
 * LÍMITES DECLARADOS (decisión de la coordinadora, 7/12: el freno es contra muchos empujes a lo largo de una hora, no
 * contra una carrera de segundos). Dos sesiones que empujan en el mismo momento pueden pasar las dos: la ejecución nueva
 * aparece en la cola en segundos, y el empuje siguiente ya la cuenta. Abrir un pedido, sacarlo de borrador o relanzar la
 * CI desde la plataforma la arrancan sin pasar por un empuje, y eso este freno no lo ve.
 *
 * CÓMO PREGUNTA. Por la capa de plataforma (scripts/lib/platform/platform.js), con el conector del repo: la cola de la CI
 * (`queue.read`, con la rama, el pedido y si es de la cola de merge de cada ejecución) y los pedidos abiertos
 * (`change-request.list`, sin leer los controles de cada uno). El núcleo no nombra la plataforma. La pregunta corre en un
 * proceso aparte con tope de 15 segundos, y la respuesta se guarda 60 segundos en la carpeta del estado para que la
 * compartan las sesiones que reintentan.
 *
 * CUÁNDO MIRA. Sólo en un empuje de una rama al repo PÚBLICO que el arnés que corre declara suyo (el mismo criterio que
 * el freno de publicación: un arnés instalado no es un clon, y se reconoce por lo que declara), desde una máquina con el
 * perfil del equipo que lo mantiene: otra organización, otro repo, borrar una rama o empujar sólo una marca no lo tocan.
 * No hay variable que lo apague ni excepción: el freno mismo es el turno.
 *
 * SIN RESPUESTA. Si no se puede preguntar (el repo no está declarado, el conector no lee la cola, sin red, una respuesta
 * que no llega en 15 segundos), el empuje sale y lo dice en una línea, que queda también en `ci-queue.log` de la carpeta
 * del estado: no frena a ciegas.
 *
 * La llama el pre-push global (scripts/hooks/git-pre-push-global.sh) después del freno de publicación y antes de las
 * reglas del repo (es lo barato), con el nombre y la dirección del remoto como argumentos y la entrada de git. Sale 0
 * (sale el empuje) o 1 (no sale).
 * Casos: scripts/tests/pre-push-ci-queue.test.js
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
// el tope de pedidos con la CI en marcha; con éste o más, el empuje espera
const MAX_RUNNING = 3;
const ASK_TIMEOUT_MS = 15000;
const CACHE_MS = 60 * 1000;
const CACHE = 'ci-queue-cache.json';
const LOG = 'ci-queue.log';
const LOG_MAX = 32 * 1024;
const ZERO = /^0+$/;

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
function stateDirOf() {
  try { return require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(); } catch (_) { return null; }
}

/**
 * Las ramas que se empujan (no las que se borran ni las marcas), de la entrada de git. Cada renglón se lee desde el final
 * (sha remoto, ref remota, sha local): la ref local puede traer espacios (`HEAD@{1 minute ago}`).
 */
function pushedBranches(input) {
  const out = [];
  for (const line of String(input || '').split('\n')) {
    const f = line.trim().split(/\s+/);
    if (f.length < 4) continue;
    const localSha = f[f.length - 3];
    const remoteRef = f[f.length - 2];
    if (!/^[0-9a-f]{7,64}$/i.test(localSha) || ZERO.test(localSha)) continue;
    const m = /^refs\/heads\/(.+)$/.exec(remoteRef);
    if (m) out.push(m[1]);
  }
  return out;
}

/**
 * Los pedidos que cuentan: abiertos, distintos, con alguna ejecución en cola o en curso. `runs` es lo que devuelve
 * `queue.read` (`branch`, `changeRequest`, `mergeQueue`), `open` lo de `change-request.list` (`number`, `sourceBranch`),
 * `pushed` las ramas que se empujan. Devuelve `{ running: [{ number, branch }], unknown }`: `unknown` cuenta las
 * ejecuciones que no dicen de qué rama ni de qué pedido son.
 */
function countRunning({ runs, open, pushed }) {
  const byBranch = new Map(open.map((p) => [String(p.sourceBranch), Number(p.number)]));
  const branchOf = new Map(open.map((p) => [Number(p.number), String(p.sourceBranch)]));
  const found = new Map();
  let unknown = 0;
  for (const r of runs) {
    if (!r || r.mergeQueue === true) continue;
    if (r.changeRequest === undefined && r.branch === undefined) { unknown++; continue; }
    // una ejecución de `main` sin pedido (la de cada merge) no es de ningún pedido abierto: no lo encuentra y no cuenta
    const n = r.changeRequest !== undefined ? Number(r.changeRequest) : byBranch.get(r.branch);
    if (n === undefined || !branchOf.has(n) || pushed.includes(branchOf.get(n))) continue;
    if (!found.has(n)) found.set(n, { number: n, branch: branchOf.get(n) });
  }
  return { running: [...found.values()].sort((a, b) => a.number - b.number), unknown };
}

function logLine(stateDir, now, text) {
  if (!stateDir) return;
  const f = path.join(stateDir, LOG);
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.appendFileSync(f, `${new Date(now).toISOString()} ${text}\n`);
    if (fs.statSync(f).size > LOG_MAX) { const b = fs.readFileSync(f); const r = b.subarray(b.length - LOG_MAX / 2); const c = r.indexOf(10); fs.writeFileSync(f, c >= 0 ? r.subarray(c + 1) : r); }
  } catch (_) { /* sin registro */ }
}

/**
 * El repo del arnés, si el remoto es el repo PÚBLICO que el arnés que corre declara suyo: su identidad en la capa de
 * plataforma (o `{ undeclared }` si team-repos.json no lo declara); si no, null.
 */
function harnessRepo(remoteUrl, { H = require(path.join(ROOT, 'scripts', 'lib', 'harness-repo.js')), P = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js')), root = ROOT } = {}) {
  const id = H.identidadRemoto(remoteUrl);
  if (!id) return null;
  let publicas = [];
  try { publicas = H.declaradas().publicas || []; } catch (_) { return null; }
  if (!publicas.some((p) => H.mismaIdentidad(p, id))) return null;
  try { return P.identityByName(id.ruta, { tree: root }) || { undeclared: id.ruta }; } catch (_) { return { undeclared: id.ruta }; }
}

/** ¿La máquina tiene el perfil del equipo que mantiene el arnés? Lo mismo que el freno de publicación. */
function ownerMachine(top) {
  try { return require(path.join(__dirname, 'public-push-guard.js')).machineOrg(top) === 'owner'; } catch (_) { return false; }
}

/** Le pregunta a la plataforma del repo por la cola de la CI y los pedidos abiertos. `{ ok, runs, open, why }`. */
async function askPlatform(repo, { env = process.env, P = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js')), TR = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js')) } = {}) {
  const c = P.connector(TR.connectorOf(repo.platform), env);
  if (c.problem) return { ok: false, why: c.problem };
  const opts = { env, repo, tree: ROOT };
  const q = await P.call(c.manifest, 'queue.read', { repos: [P.nameOf(repo)] }, opts);
  if (!q.ok) return { ok: false, why: `la cola de la CI: ${q.detail || q.reason}` };
  const l = await P.run('change-request.list', { checks: false }, opts);
  if (!l.ok) return { ok: false, why: `los pedidos abiertos: ${l.detail || l.reason}` };
  if (!Array.isArray(q.value) || !Array.isArray(l.value)) return { ok: false, why: 'la plataforma contestó algo que no entiendo' };
  return { ok: true, runs: q.value, open: l.value.map((p) => ({ number: p.number, sourceBranch: p.sourceBranch, draft: p.draft === true })) };
}

/**
 * La pregunta con tope de tiempo y guardada 60 segundos: corre `askPlatform` en un proceso aparte (la capa espera a la
 * plataforma hasta dos minutos por llamada, sin forma de cortarla desde adentro).
 */
function askWithLimit(repo, { stateDir, now, run = spawnSync } = {}) {
  const cacheFile = stateDir ? path.join(stateDir, CACHE) : null;
  const key = JSON.stringify(repo);
  const c = cacheFile && readJson(cacheFile);
  if (c && c.key === key && Number.isFinite(c.at) && now - c.at >= 0 && now - c.at < CACHE_MS && c.value && c.value.ok) return c.value;
  const r = run(process.execPath, [__filename, '--ask', key], { encoding: 'utf8', windowsHide: true, timeout: ASK_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error) return { ok: false, why: r.error.code === 'ETIMEDOUT' ? `la plataforma no contestó en ${ASK_TIMEOUT_MS / 1000} segundos` : r.error.message };
  let value;
  try { value = JSON.parse(r.stdout); } catch (_) { return { ok: false, why: `la pregunta salió ${r.status} sin respuesta legible` }; }
  if (value && value.ok && cacheFile) { try { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify({ key, at: now, value }) + '\n'); } catch (_) { /* sin guardar */ } }
  return value && typeof value === 'object' ? value : { ok: false, why: 'la pregunta no devolvió nada' };
}

/** La decisión, con lo que toca la máquina inyectable: `{ code, lines }`. `code` 0 = sale, 1 = no sale. */
async function decide({ remoteUrl, input, top, now = Date.now(), stateDir = null, repoOf = harnessRepo, isOwner = ownerMachine, ask }) {
  const pushed = pushedBranches(input).filter((b) => b !== 'main');
  if (!pushed.length) return { code: 0, lines: [] };
  const repo = repoOf(remoteUrl);
  if (!repo || !isOwner(top)) return { code: 0, lines: [] };
  const warn = (why) => { logLine(stateDir, now, `no pude contar (${why}); salió ${pushed.join(', ')}`); return { code: 0, lines: [`⚠ no pude contar los pedidos con la CI en marcha (${why}): el empuje sale igual.`] }; };
  if (repo.undeclared) return warn(`el repo ${repo.undeclared} no está declarado en team-repos.json`);
  let g;
  try { g = await (ask || ((r) => askWithLimit(r, { stateDir, now })))(repo); } catch (e) { g = { ok: false, why: (e && e.message) || String(e) }; }
  if (!g || !g.ok) return warn((g && g.why) || 'sin respuesta');
  // una rama cuyo pedido abierto está en borrador no arranca la CI: si todas son así, sale
  const draftOf = new Map(g.open.map((p) => [String(p.sourceBranch), p.draft === true]));
  if (pushed.every((b) => draftOf.get(b) === true)) return { code: 0, lines: [] };
  const { running, unknown } = countRunning({ runs: g.runs, open: g.open, pushed });
  const nuevas = pushed.filter((b) => draftOf.get(b) !== true);
  const total = running.length;
  if (total + nuevas.length <= MAX_RUNNING) {
    return unknown ? warn(`${unknown} ejecución(es) no dicen de qué pedido son, y con ${total} no llega al tope`) : { code: 0, lines: [] };
  }
  const lista = running.map((p) => `#${p.number} (${p.branch})`).join(', ');
  logLine(stateDir, now, `frenado: ${pushed.join(', ')} con ${total} en marcha`);
  return {
    code: 1,
    lines: [
      `⛔ EMPUJE EN ESPERA — hay ${total} pedidos del arnés con su CI corriendo o esperando máquina, y el tope es ${MAX_RUNNING}${nuevas.length > 1 ? ` (este empuje suma ${nuevas.length})` : ''}: ${lista}.`,
      '   Con más, las ejecuciones se apilan y ninguna termina. Esperá el turno de la coordinadora y volvé a empujar en unos minutos, cuando baje: el primero que reintenta, entra.',
      '   Nada salió.',
    ],
  };
}

async function main(argv) {
  if (argv[0] === '--ask') {
    // el proceso aparte de askWithLimit: pregunta y escribe la respuesta
    let repo; try { repo = JSON.parse(argv[1]); } catch (_) { process.stdout.write(JSON.stringify({ ok: false, why: 'repo ilegible' })); return 0; }
    let r; try { r = await askPlatform(repo); } catch (e) { r = { ok: false, why: (e && e.message) || String(e) }; }
    process.stdout.write(JSON.stringify(r));
    return 0;
  }
  const remoteUrl = argv[1] || '';
  if (argv.includes('--input-unreadable')) return 0;   // sin saber qué se empuja, no se cuenta nada: decide el freno de publicación
  let input = '';
  try { input = fs.readFileSync(0, 'utf8'); } catch (_) { return 0; }
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true }).stdout;
  const d = await decide({ remoteUrl, input, top: String(top || '').trim() || null, stateDir: stateDirOf() });
  for (const l of d.lines) process.stderr.write(`${l}\n`);
  return d.code;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { process.stderr.write(`⚠ el freno de empujes no pudo correr (${(e && e.message) || e}): el empuje sale igual.\n`); process.exit(0); });

module.exports = {
  pushedBranches, countRunning, harnessRepo, askPlatform, askWithLimit, decide, MAX_RUNNING, CACHE_MS, CACHE, LOG,
};
