#!/usr/bin/env node
'use strict';
/**
 * pre-push-ci-queue.js — el freno de empujes: no se empuja una rama al repo del arnés si ya hay 3 pedidos con su CI
 * corriendo o esperando máquina (el tope; la organización lo cambia en su perfil, ver «EL TOPE»).
 *
 * EL CASO. Las sesiones de una máquina empujan cada una cuando termina. La plataforma tiene una cantidad fija de máquinas
 * para la CI: con muchos empujes a la vez, las ejecuciones se apilan, la cola se queda quieta una hora y ningún pedido
 * termina (21/11, 23/11 y 7/12, con 24 esperando). Este freno es el turno: con menos de 3 el empuje sale; con 3 o más,
 * no, y el aviso dice cuántos y cuáles. El primero que vuelve a empujar cuando baja, entra.
 *
 * EL TOPE. De fábrica, 3: lo que aguanta la CI de una organización en el plan gratis de la plataforma (unos 20 trabajos
 * a la vez, y cada empuje lanza unos 14). Una organización con más máquinas lo sube con `coordination.max_running_prs` en
 * el perfil del equipo, un entero de 1 a 50. Vale SÓLO desde el perfil del equipo: si la máquina o
 * una variable pudieran decirlo, el agente que espera turno se subiría el tope. Sin la clave, con un valor que el lector
 * rechaza o si la configuración no se puede leer, 3. Se lee recién cuando el freno va a contar, no en cada empuje.
 *
 * QUÉ CUENTA. Los pedidos abiertos del repo, distintos, que tienen alguna ejecución de la CI en cola o en curso (también
 * las que nombran el pedido y no la rama). El pedido de la rama que se empuja no suma una ejecución si su CI ya está en
 * marcha (la nueva reemplaza la vieja), pero sigue ocupando su lugar: en un empuje de varias ramas cuenta para las
 * demás. No cuentan la cola de merge, que tiene su propio tope, ni las ejecuciones de `main` que no nombran un pedido
 * (las de cada merge). La de un pedido en borrador cuenta sólo en curso: en cola no usa máquinas, y la que arrancó en
 * borrador saltea casi todo (22/12: una así ocupaba un lugar entero y dejó esperando dos veces un empuje listo). En curso
 * cuenta, porque pudo arrancar antes de pasar a borrador, y sin estado también. Un empuje de varias ramas suma cada una,
 * y uno con más ramas que el tope no sale nunca: se empuja de a menos.
 *
 * SÓLO SU CI. Un pedido ocupa lugar por una ejecución de su CI. Cuando la plataforma dice que una ejecución que nombra
 * el pedido no es su CI (`changeRequestCi: false`: un análisis que la plataforma lanza sola, una corrida a mano), ésa no
 * cuenta (22/12: con la CI de tres pedidos cortada, sus análisis de calidad en espera seguían ocupando tres lugares y un
 * empuje esperó 10 minutos). Si la plataforma no lo dice, cuenta como siempre.
 *
 * LAS COLGADAS. Una ejecución que lleva más de 2 horas en cola mientras la plataforma ya puso en curso otra más nueva
 * no cuenta: la plataforma reparte máquinas y a ésa la salteó (8/12: dos así, de dos pedidos, en cola desde el día
 * anterior y sin poder cancelarse, dejaron un solo lugar durante horas). Es como si no estuviera: su pedido no ocupa
 * lugar por ella, y si es el de la rama que se empuja, ese empuje arranca una ejecución nueva y suma. El aviso las
 * nombra «colgadas», y cuando el empuje sale gracias a no contar las de otros pedidos, lo dice y queda en el registro.
 * Ante la duda, cuenta: no se da por colgada una en curso, una que no dice desde cuándo espera ni de qué pedido es, ni
 * ninguna si no hay otra más nueva en curso (la plataforma puede estar trabada entera, y ahí el tope hace falta) o si
 * alguna ejecución trae una hora posterior a la de esta máquina (el reloj no es de fiar).
 *
 * QUÉ NO FRENA. Una rama cuyo pedido abierto está en borrador (su ejecución saltea casi todo y no suma: su ejecución en
 * curso, si la tiene, ya cuenta). Una rama sin pedido sí: el empuje es el
 * turno del pedido que viene.
 *
 * LÍMITES DECLARADOS (decisión de la coordinadora, 7/12: el freno es contra muchos empujes a lo largo de una hora, no
 * contra una carrera de segundos). Dos sesiones que empujan en el mismo momento pueden pasar las dos: la ejecución nueva
 * aparece en la cola en segundos, y el empuje siguiente ya la cuenta. Abrir un pedido, sacarlo de borrador o relanzar la
 * CI desde la plataforma la arrancan sin pasar por un empuje, y eso este freno no lo ve. El borrador y el pedido de una
 * rama se buscan por el nombre de la rama: un pedido abierto desde una copia ajena del repo (un fork) con el mismo nombre
 * se confunde con el propio. Un remoto escrito con un alias de ssh, o por otro puerto, no se reconoce como el repo del
 * arnés. Un clon del repo público usado como arnés no trae el perfil del equipo: desde ahí el freno no mira. La
 * plataforma no reparte las máquinas en orden estricto: con la cola muy cargada puede haber una ejecución en curso más
 * nueva que otra que espera hace más de 2 horas sin estar colgada, y esa otra deja de contar. Al revés, con la
 * plataforma ociosa (nada en curso) las colgadas cuentan: con 3 pedidos que sólo tienen colgadas, una rama nueva espera
 * hasta que algo arranque (empujar a una de esas ramas sale, y su ejecución en curso destraba a las demás). Un reloj de
 * la máquina adelantado acorta las 2 horas, y eso no se detecta. La plataforma no dice si una ejecución arrancó antes o
 * después de que su pedido pasara a borrador: una en cola de un pedido que pasó a borrador con su CI ya lanzada no
 * cuenta, aunque al arrancar corra entera; una en curso que arrancó en borrador cuenta, aunque sea chica. Un empuje
 * lanzado con una señal ignorada (`nohup`, o de fondo desde un guion) deja de ignorarla mientras dura la pregunta: si
 * llega, la pregunta se corta y el empuje sale con el aviso de que el freno no pudo correr.
 *
 * CÓMO PREGUNTA. Por la capa de plataforma (scripts/lib/platform/platform.js), con el conector del repo: la cola de la CI
 * (`queue.read`, con la rama, el pedido y si es de la cola de merge de cada ejecución) y los pedidos abiertos
 * (`change-request.list`, sin leer los controles de cada uno). El núcleo no nombra la plataforma. La pregunta corre en un
 * proceso aparte con tope de 15 segundos: al vencer, o si se corta el empuje (Ctrl-C, el cierre de la terminal; no un
 * corte duro, que no se puede atajar), se corta ese proceso y los que lanzó. La respuesta se guarda 60 segundos en la
 * carpeta del estado y sirve sólo para decir que no: las sesiones que reintentan con la cola llena la comparten, y si
 * con la cuenta guardada el empuje saldría, se pregunta de nuevo (el empuje anterior ya puede estar en la cola).
 *
 * CUÁNDO MIRA. Sólo en un empuje de una rama al repo PÚBLICO que el arnés que corre declara suyo (el mismo criterio que
 * el freno de publicación: un arnés instalado no es un clon, y se reconoce por lo que declara), desde una máquina con el
 * perfil del equipo que lo mantiene: otra organización, otro repo, borrar una rama o empujar sólo una marca no lo tocan.
 * No tiene un interruptor ni una excepción: el freno mismo es el turno.
 *
 * SIN RESPUESTA. Si no se puede preguntar (el repo no está declarado, el conector no lee la cola, sin red, una respuesta
 * que no llega en 15 segundos), el empuje sale y lo dice en una línea, que queda también en `ci-queue.log` de la carpeta
 * del estado: no frena a ciegas.
 *
 * La llama el pre-push global (scripts/hooks/git-pre-push-global.sh) después del freno de publicación y antes de las
 * reglas del repo (es lo barato), con el nombre y la dirección del remoto como argumentos y la entrada de git. Sale 0
 * (sale el empuje) o 75 (espera: no sale). Cualquier otro código es un error del propio freno: el pre-push global lo dice
 * y deja salir.
 * Casos: scripts/tests/pre-push-ci-queue.test.js
 */
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto

const ROOT = path.join(__dirname, '..', '..');
// el tope de fábrica de pedidos con la CI en marcha; con éste o más, el empuje espera (ver «EL TOPE»)
const MAX_RUNNING = 3;
// el código de «espera»: propio, para que un error del guion (que sale 1) no se lea como un «no», y uno que node no usa
// para sus propias fallas
const WAIT_EXIT = 75;
// un archivo de paso de la cuenta que quedó de un proceso cortado se borra pasado este tiempo
const STALE_TMP_MS = 5 * 60 * 1000;
const ASK_TIMEOUT_MS = 15000;
// lo que se espera a git para saber en qué carpeta está el repo: es una pregunta corta y sin red
const GIT_TIMEOUT_MS = 10000;
const CACHE_MS = 60 * 1000;
// una ejecución en cola hace más de esto, con otra más nueva ya en curso, está colgada: no cuenta
const STUCK_MS = 2 * 60 * 60 * 1000;
// cuánto puede adelantarse la hora de la plataforma a la de esta máquina sin que se desconfíe del reloj
const CLOCK_SLACK_MS = 5 * 60 * 1000;
const CACHE = 'ci-queue-cache.json';
const LOG = 'ci-queue.log';
const LOG_MAX = 32 * 1024;
const ZERO = /^0+$/;

// el rango de `coordination.max_running_prs`, el mismo que declara el vocabulario de la configuración
const MAX_RUNNING_RANGE = [1, 50];
/**
 * El tope de esta organización: `coordination.max_running_prs` del perfil del equipo del árbol del arnés, o MAX_RUNNING
 * sin la clave, con un valor fuera del rango o si la configuración no se lee. Volver a MAX_RUNNING frena más, no menos:
 * no se avisa en cada empuje, pero el motivo queda en `ci-queue.log` (quien ve que el tope no sube encuentra por qué).
 */
function maxRunning({ arnes = ROOT, home, env, stateDir = null, now = Date.now() } = {}) {
  const back = (why) => { logLine(stateDir, now, `tope de fábrica ${MAX_RUNNING}: ${why}`); return MAX_RUNNING; };
  try {
    const T = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
    const c = T.cargar({ arnes, ...(home ? { home } : {}), ...(env ? { env } : {}) });
    const err = (c.errores || []).find((e) => ['coordination', 'coordination.max_running_prs'].includes(String(e.clave || '')) || (e.clave === null && /team-profile|perfil-equipo/.test(String(e.archivo || ''))));
    const v = c.valores && c.valores.coordination ? c.valores.coordination.max_running_prs : null;
    if (Number.isInteger(v) && v >= MAX_RUNNING_RANGE[0] && v <= MAX_RUNNING_RANGE[1]) return v;
    if (err) return back(`${err.clave ? 'coordination.max_running_prs rechazada' : 'el perfil del equipo no se pudo leer'} (${String(err.motivo || '').split('\n')[0]})`);
    if (v !== null && v !== undefined) return back(`coordination.max_running_prs vale ${JSON.stringify(v)}, fuera de ${MAX_RUNNING_RANGE.join(' a ')}`);
    return MAX_RUNNING;
  } catch (e) { return back(`no se pudo leer la configuración (${String((e && e.message) || e).split('\n')[0]})`); }
}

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
 * `queue.read` (`branch`, `changeRequest`, `mergeQueue`, `state`), `open` lo de `change-request.list` (`number`,
 * `sourceBranch`, `draft`), `pushed` las ramas que se empujan. La de un pedido en borrador, en cola, no cuenta. Devuelve `{ running: [{ number, branch, since? }], mine, unknown }`: `since` es la
 * hora de su ejecución más vieja, si la plataforma la dio; `mine`, las ramas que se empujan cuyo pedido ya tiene la CI en
 * marcha; `unknown` cuenta las ejecuciones que no dicen de qué rama ni de qué pedido son. Una ejecución colgada (en cola,
 * `state: 'queued'`, hace más de 2 horas a la hora `now`, con otra más nueva ya en curso) no cuenta para nada de eso; si
 * hay pedidos que sólo tienen colgadas, van en `stuck: [{ number, branch, since }]` (la clave no viene si no hay
 * ninguno).
 */
function countRunning({ runs, open, pushed, now = Date.now() }) {
  const byBranch = new Map(open.map((p) => [String(p.sourceBranch), Number(p.number)]));
  const branchOf = new Map(open.map((p) => [Number(p.number), String(p.sourceBranch)]));
  const drafts = new Set(open.filter((p) => p.draft === true).map((p) => Number(p.number)));
  const found = new Map();
  const mine = new Set();
  const hung = new Map();
  let unknown = 0;
  const at = (r) => (r && typeof r.since === 'string' && Number.isFinite(Date.parse(r.since)) ? Date.parse(r.since) : null);
  // la prueba de que la plataforma reparte máquinas: la ejecución en curso más nueva, de cualquier clase (también las de
  // `main` y las de la cola de merge). Sin ninguna, o con una hora posterior a la de esta máquina, nada se da por colgado
  const times = runs.map(at).filter((t) => t !== null);
  const clockOk = times.every((t) => t <= now + CLOCK_SLACK_MS);
  const newestRunning = Math.max(-Infinity, ...runs.filter((r) => r && r.state === 'running').map(at).filter((t) => t !== null));
  const isStuck = (r) => clockOk && r.state === 'queued' && at(r) !== null && now - at(r) > STUCK_MS && newestRunning > at(r);
  for (const r of runs) {
    if (!r || r.mergeQueue === true) continue;
    if (r.changeRequest === undefined && r.branch === undefined) { unknown++; continue; }
    // una corrida que la plataforma dice que no es la CI del pedido (un análisis que la plataforma lanza sola, una a
    // mano) no le ocupa lugar. Si no lo dice, cuenta como siempre
    if (r.changeRequestCi === false) continue;
    // una ejecución de `main` que no nombra un pedido es la de un merge: no se le carga a un pedido abierto desde el
    // `main` de una copia ajena del repo
    if (r.changeRequest === undefined && r.branch === 'main') continue;
    const n = r.changeRequest !== undefined ? Number(r.changeRequest) : byBranch.get(r.branch);
    if (n === undefined || !branchOf.has(n)) continue;
    // la de un pedido en borrador cuenta sólo en curso: en cola no usa máquinas, y la de un borrador casi no las pide
    if (drafts.has(n) && r.state === 'queued') continue;
    const branch = branchOf.get(n);
    // la colgada no cuenta, tampoco para la rama que se empuja: ese empuje arranca una ejecución de verdad
    if (isStuck(r)) {
      const prev = hung.get(n);
      if (!prev || Date.parse(r.since) < Date.parse(prev.since)) hung.set(n, { number: n, branch, since: r.since });
      continue;
    }
    if (pushed.includes(branch)) { mine.add(branch); continue; }
    const since = typeof r.since === 'string' && Number.isFinite(Date.parse(r.since)) ? r.since : null;
    const prev = found.get(n);
    if (!prev) found.set(n, { number: n, branch, ...(since ? { since } : {}) });
    else if (since && (!prev.since || Date.parse(since) < Date.parse(prev.since))) prev.since = since;
  }
  // un pedido con otra ejecución viva cuenta por ésa: su colgada no hace falta nombrarla
  const stuck = [...hung.values()].filter((p) => !found.has(p.number) && !mine.has(p.branch)).sort((a, b) => a.number - b.number);
  return { running: [...found.values()].sort((a, b) => a.number - b.number), mine: pushed.filter((b) => mine.has(b)), unknown, ...(stuck.length ? { stuck } : {}) };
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
 * plataforma (o `{ undeclared }` si team-repos.json no lo declara, con `why` si la capa de plataforma falló); si no,
 * null.
 */
function harnessRepo(remoteUrl, { H = require(path.join(ROOT, 'scripts', 'lib', 'harness-repo.js')), P, root = ROOT } = {}) {
  const id = H.identidadRemoto(remoteUrl);
  if (!id) return null;
  let publicas = [];
  try { publicas = H.declaradas().publicas || []; } catch (_) { return null; }
  if (!publicas.some((p) => H.mismaIdentidad(p, id))) return null;
  // la capa de plataforma se carga recién acá: el empuje de cualquier otro repo no la paga, ni ve un aviso si no carga
  try { return (P || require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'))).identityByName(id.ruta, { tree: root }) || { undeclared: id.ruta }; } catch (e) { return { undeclared: id.ruta, why: String((e && e.message) || e).split("\n")[0] }; }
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
  // de cada ejecución y de cada pedido, sólo lo que se cuenta: la respuesta viaja por una tubería y se guarda
  const slim = (r) => (r && typeof r === 'object' ? {
    ...(r.branch !== undefined ? { branch: r.branch } : {}), ...(r.changeRequest !== undefined ? { changeRequest: r.changeRequest } : {}),
    ...(r.mergeQueue === true ? { mergeQueue: true } : {}), ...(r.since ? { since: r.since } : {}),
    // sólo el «no es su CI» dicho por la plataforma; cualquier otra cosa cuenta
    ...(r.changeRequestCi === false ? { changeRequestCi: false } : {}),
    // en cola o en curso: sólo una en cola puede estar colgada
    ...(r.state === 'queued' || r.state === 'running' ? { state: r.state } : {}),
  } : null);
  return { ok: true, runs: q.value.map(slim), open: l.value.map((p) => ({ number: p.number, sourceBranch: p.sourceBranch, draft: p.draft === true })) };
}

/** Corta un proceso y los que lanzó: el conector deja esperando a su programa, que si no quedaría vivo sin tope. */
function killTree(pid) {
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
    else process.kill(-pid, 'SIGKILL');
  } catch (_) { /* ya no está */ }
}

/**
 * Corre un proceso con tope de tiempo y junta su salida: `{ status, signal, stdout }` o `{ error }` (`ETIMEDOUT` al
 * vencer). En Mac y Linux lo lanza en su propio grupo, para cortar también a sus hijos; por eso el corte de la terminal
 * no le llega solo: si a este proceso lo cortan mientras espera, corta al otro y después termina como lo cortaron.
 */
function runWithLimit(file, args, { timeout = ASK_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let out = ''; let done = false; let timer = null; let child = null;
    // en Mac y Linux se corta el grupo, que puede seguir vivo con el primero ya terminado, y mientras existe su número
    // no se reusa; en Windows el corte va por número de proceso, que sí se reusa: sólo si el proceso sigue
    const cut = () => { if (process.platform !== 'win32' || (child.exitCode === null && child.signalCode === null)) killTree(child.pid); };
    const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
    const onSignal = (sig) => {
      cut();
      for (const s of SIGNALS) process.removeListener(s, onSignal);
      // Windows no deja reenviarse todas las señales: ahí se sale con un código
      try { process.kill(process.pid, sig); } catch (_) { process.exit(1); }
    };
    const end = (r) => { if (done) return; done = true; clearTimeout(timer); for (const s of SIGNALS) process.removeListener(s, onSignal); resolve(r); };
    // sin-tope: lo corta el reloj de abajo (`timer`), con los que lanzó
    try { child = spawn(file, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, detached: process.platform !== 'win32' }); } catch (e) { end({ error: e }); return; }
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', (e) => end({ error: e }));
    child.on('close', (status, signal) => end({ status, signal, stdout: out }));
    for (const s of SIGNALS) process.on(s, onSignal);
    timer = setTimeout(() => {
      cut();
      try { child.stdout.destroy(); child.unref(); } catch (_) { /* ya cerró */ }
      end({ error: Object.assign(new Error('tope de tiempo'), { code: 'ETIMEDOUT' }) });
    }, timeout);
  });
}

const answerShape = (v) => Boolean(v) && typeof v === 'object' && v.ok === true && Array.isArray(v.runs) && Array.isArray(v.open);

/**
 * La pregunta con tope de tiempo y guardada 60 segundos: corre `askPlatform` en un proceso aparte (la capa espera a la
 * plataforma hasta dos minutos por llamada, sin forma de cortarla desde adentro). Una respuesta que sale de lo guardado
 * lleva `cached: true`; con `fresh`, lo guardado no se lee. Sólo se guarda una respuesta entera: un «no pude contar» no
 * se comparte.
 */
async function askWithLimit(repo, { stateDir, now, fresh = false, run = runWithLimit } = {}) {
  const cacheFile = stateDir ? path.join(stateDir, CACHE) : null;
  const key = JSON.stringify(repo);
  if (!fresh && cacheFile) {
    const c = readJson(cacheFile);
    if (c && c.key === key && Number.isFinite(c.at) && now - c.at >= 0 && now - c.at < CACHE_MS && answerShape(c.value)) return { ...c.value, cached: true };
  }
  let r;
  try { r = await run(process.execPath, [__filename, '--ask', key], { timeout: ASK_TIMEOUT_MS }); } catch (e) { r = { error: e }; }
  if (!r || r.error) return { ok: false, why: r && r.error && r.error.code === 'ETIMEDOUT' ? `la plataforma no contestó en ${ASK_TIMEOUT_MS / 1000} segundos` : (r && r.error && r.error.message) || 'la pregunta no corrió' };
  let value;
  try { value = JSON.parse(r.stdout); } catch (_) { return { ok: false, why: r.status === null ? `la pregunta se cortó (${r.signal || 'sin código'}) sin respuesta legible` : `la pregunta salió ${r.status} sin respuesta legible` }; }
  if (!value || typeof value !== 'object') return { ok: false, why: 'la pregunta no devolvió nada' };
  if (value.ok && !answerShape(value)) return { ok: false, why: 'la pregunta devolvió algo que no entiendo' };
  if (value.ok && cacheFile) {
    // se escribe aparte y se renombra: otra sesión no lee un archivo a medias
    const tmp = `${cacheFile}.${process.pid}.tmp`;
    try { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(tmp, JSON.stringify({ key, at: now, value }) + '\n'); fs.renameSync(tmp, cacheFile); } catch (_) { try { fs.rmSync(tmp, { force: true }); } catch (__) { /* sin guardar */ } }
    // el de un proceso que murió entre escribir y renombrar no lo borra nadie más
    try {
      for (const n of fs.readdirSync(stateDir)) {
        if (!n.startsWith(`${CACHE}.`) || !n.endsWith('.tmp')) continue;
        const old = path.join(stateDir, n);
        if (Date.now() - fs.statSync(old).mtimeMs > STALE_TMP_MS) fs.rmSync(old, { force: true });
      }
    } catch (_) { /* sin limpiar */ }
  }
  return value;
}

/**
 * Qué dice una respuesta de la plataforma para las ramas que se empujan: `{ wait, tooMany, own, total, nuevas, running,
 * mine, unknown, stuck }`. `nuevas` son las ramas que arrancan una ejecución más: no las de un pedido en borrador (su
 * ejecución saltea casi todo) ni las de un pedido que ya tiene la CI en marcha (la reemplaza). `total` cuenta los pedidos con la CI en marcha,
 * también los de las ramas que se empujan (`mine`, con su número): esos siguen ocupando su lugar. `own` son las ramas
 * del empuje que van a quedar con la CI en marcha; `tooMany`: son más que el tope, y esperar no lo arregla.
 */
function verdict(g, pushed, now = Date.now(), max = MAX_RUNNING) {
  const draftOf = new Map(g.open.map((p) => [String(p.sourceBranch), p.draft === true]));
  // el pedido de una rama: si hay más de uno abierto con ese nombre (uno desde una copia ajena del repo), el que alguna
  // ejecución nombra; si ninguna lo dice, el último de la lista
  const named = new Set(g.runs.filter((r) => r && r.mergeQueue !== true && r.changeRequest !== undefined).map((r) => Number(r.changeRequest)));
  const numberOf = (branch) => { const all = g.open.filter((p) => String(p.sourceBranch) === branch).map((p) => Number(p.number)); return all.find((n) => named.has(n)) ?? all[all.length - 1]; };
  const counted = countRunning({ runs: g.runs, open: g.open, pushed, now });
  const mine = counted.mine.map((branch) => ({ number: numberOf(branch), branch, ...(draftOf.get(branch) === true ? { draft: true } : {}) }));
  const nuevas = pushed.filter((b) => draftOf.get(b) !== true && !counted.mine.includes(b));
  const total = counted.running.length + mine.length;
  // sin ninguna rama que arranque una ejecución, sale; con alguna, sale si entra en el tope
  const wait = nuevas.length > 0 && total + nuevas.length > max;
  // las ramas del empuje que van a tener la CI en marcha cuando las demás terminen: las nuevas y las propias que ya
  // corren, salvo las de un pedido en borrador (su ejecución termina y no vuelve a arrancar)
  const own = nuevas.length + mine.filter((m) => draftOf.get(m.branch) !== true).length;
  const tooMany = nuevas.length > 0 && own > max;
  // `stuck`: los pedidos que no ocupan lugar porque su única ejecución está colgada (ver «LAS COLGADAS», arriba)
  return { wait, tooMany, own, total, nuevas, running: counted.running, mine, unknown: nuevas.length ? counted.unknown : 0, stuck: counted.stuck || [] };
}

/**
 * La decisión, con lo que toca la máquina inyectable: `{ code, lines }`. `code` 0 = sale, 1 = no sale. `ask(repo,
 * { fresh })` devuelve la respuesta de la plataforma, con `cached: true` si salió de lo guardado. `maxOf()` devuelve el
 * tope; se llama sólo si el freno va a contar.
 */
async function decide({ remoteUrl, input, top, now = Date.now(), stateDir = null, repoOf = harnessRepo, isOwner = ownerMachine, ask, maxOf = () => MAX_RUNNING }) {
  const pushed = pushedBranches(input).filter((b) => b !== 'main');
  if (!pushed.length) return { code: 0, lines: [] };
  const repo = repoOf(remoteUrl);
  if (!repo || !isOwner(top)) return { code: 0, lines: [] };
  const warn = (why) => { logLine(stateDir, now, `no pude contar (${why}); salió ${pushed.join(', ')}`); return { code: 0, lines: [`⚠ no pude contar los pedidos con la CI en marcha (${why}): el empuje sale igual.`] }; };
  if (repo.undeclared) return warn(repo.why ? `la capa de plataforma falló: ${repo.why}` : `el repo ${repo.undeclared} no está declarado en team-repos.json`);
  const max = maxOf();
  const asker = ask || ((r, o) => askWithLimit(r, { stateDir, now, ...o }));
  const get = async (fresh) => {
    let g;
    try { g = await asker(repo, { fresh }); } catch (e) { return { ok: false, why: (e && e.message) || String(e) }; }
    if (g && g.ok && !answerShape(g)) return { ok: false, why: 'la respuesta no tiene la forma esperada' };
    return g;
  };
  let g = await get(false);
  if (!g || !g.ok) return warn((g && g.why) || 'sin respuesta');
  let v = verdict(g, pushed, now, max);
  // lo guardado sólo sirve para decir que no: si con eso el empuje saldría, se pregunta de nuevo, porque el empuje
  // anterior (de ésta o de otra sesión) ya puede estar en la cola
  if (g.cached && !v.wait) {
    g = await get(true);
    if (!g || !g.ok) return warn((g && g.why) || 'sin respuesta');
    v = verdict(g, pushed, now, max);
  }
  const horas = (since) => Math.floor((now - Date.parse(since)) / 3600000);
  const QUE_ES = 'más de 2 horas en cola, con otras más nuevas ya en curso';
  const colgada = (p) => `#${p.number} (${p.branch}, en cola hace ${horas(p.since)} h${pushed.includes(p.branch) ? '; es la de este empuje, que por eso pide un lugar' : ''})`;
  // las de otros pedidos: la de la rama que se empuja no le libera un lugar a nadie (ese empuje suma como nuevo)
  const ajenas = v.stuck.filter((p) => !pushed.includes(p.branch));
  if (!v.wait) {
    if (v.unknown) return warn(`${v.unknown} ejecución(es) no dicen de qué pedido son, y con ${v.total} no llega al tope`);
    // sale porque las colgadas de otros no cuentan: se dice y queda anotado, para que nadie crea que el tope se pasó
    if (v.nuevas.length && ajenas.length && v.total + ajenas.length + v.nuevas.length > max) {
      logLine(stateDir, now, `salió ${pushed.join(', ')} sin contar colgadas: ${ajenas.map(colgada).join(', ')}`);
      return { code: 0, lines: [`ℹ el freno de empujes no contó ${ajenas.length} pedido(s) con una ejecución que doy por colgada (${QUE_ES}): ${ajenas.map(colgada).join(', ')}. El empuje sale.`] };
    }
    return { code: 0, lines: [] };
  }
  logLine(stateDir, now, `frenado: ${pushed.join(', ')} con ${v.total} en marcha`);
  if (v.tooMany) {
    return {
      code: 1,
      lines: [
        `⛔ EMPUJE EN ESPERA — este empuje lleva ${v.own} ramas que arrancan su CI o ya la tienen en marcha, y el tope de pedidos con la CI en marcha es ${max}: así no sale nunca.`,
        `   Empujá de a menos ramas (ahora hay ${v.total} en marcha).`,
        '   Nada salió.',
      ],
    };
  }
  const hace = (since) => { const m = Math.round((now - Date.parse(since)) / 60000); return m >= 0 ? `, hace ${m} min` : ''; };
  const lista = [...v.running.map((p) => `#${p.number} (${p.branch}${p.since ? hace(p.since) : ''})`), ...v.mine.map((p) => `#${p.number} (${p.branch}, ${p.draft ? 'en borrador: su ejecución termina sola' : 'que este empuje reemplazaría'})`)].join(', ');
  return {
    code: 1,
    lines: [
      `⛔ EMPUJE EN ESPERA — hay ${v.total} pedidos del arnés con su CI corriendo o esperando máquina, y el tope es ${max}${v.nuevas.length > 1 ? ` (este empuje suma ${v.nuevas.length})` : ''}: ${lista}.`,
      '   Con más, las ejecuciones se apilan y ninguna termina. Esperá el turno de la coordinadora y volvé a empujar en unos minutos, cuando baje: el primero que reintenta, entra.',
      ...(v.stuck.length ? [`   No cuento ${v.stuck.length} con una ejecución que doy por colgada (${QUE_ES}): ${v.stuck.map(colgada).join(', ')}.`] : []),
      '   Nada salió.',
    ],
  };
}

async function main(argv) {
  if (argv[0] === '--ask') {
    // el proceso aparte de askWithLimit: pregunta y escribe la respuesta. Se sale cuando la escritura terminó: una
    // respuesta larga a una tubería se corta si el proceso sale antes
    let r;
    let repo = null; try { repo = JSON.parse(argv[1]); } catch (_) { r = { ok: false, why: 'repo ilegible' }; }
    if (!r) { try { r = await askPlatform(repo); } catch (e) { r = { ok: false, why: (e && e.message) || String(e) }; } }
    await new Promise((done) => process.stdout.write(JSON.stringify(r), done));
    return 0;
  }
  const remoteUrl = argv[1] || '';
  if (argv.includes('--input-unreadable')) return 0;   // sin saber qué se empuja, no se cuenta nada: decide el freno de publicación
  let input = '';
  try { input = fs.readFileSync(0, 'utf8'); } catch (_) { return 0; }
  const top = require('../lib/clean-git-env.js').spawnGit(null, ['rev-parse', '--show-toplevel'], { timeout: GIT_TIMEOUT_MS });
  const stateDir = stateDirOf();
  // esa carpeta sólo afina de qué equipo es la máquina: sin ella se cuenta igual, y se dice por qué se esperó
  if (top.error && top.error.code === 'ETIMEDOUT') {
    const why = `git no contestó en ${GIT_TIMEOUT_MS / 1000} s en qué carpeta está el repo`;
    logLine(stateDir, Date.now(), why);
    process.stderr.write(`⚠ freno de empujes: ${why}; cuento los pedidos sin ese dato.\n`);
  }
  const d = await decide({ remoteUrl, input, top: String(top.stdout || '').trim() || null, stateDir, maxOf: () => maxRunning({ stateDir }) });
  for (const l of d.lines) process.stderr.write(`${l}\n`);
  return d.code ? WAIT_EXIT : 0;
}

/** Un error que nadie atajó: queda en el registro y devuelve la línea de aviso. El empuje sale igual. */
function crashed(e, { stateDir, now }) {
  const why = String((e && e.message) || e).split('\n')[0];
  logLine(stateDir, now, `no pudo correr (${why})`);
  return `⚠ el freno de empujes no pudo correr (${why}): el empuje sale igual.`;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => {
    process.stderr.write(`${crashed(e, { stateDir: stateDirOf(), now: Date.now() })}\n`);
    process.exit(0);
  });
}

module.exports = {
  pushedBranches, countRunning, harnessRepo, ownerMachine, askPlatform, askWithLimit, runWithLimit, verdict, decide, crashed, maxRunning,
  MAX_RUNNING, WAIT_EXIT, ASK_TIMEOUT_MS, CACHE_MS, STUCK_MS, CACHE, LOG,
};
