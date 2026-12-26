'use strict';
// finished-open.js — lo terminado sin cerrar: una ejecución con todos sus pasos hechos que sigue abierta, o un camino
// corto cuyo pedido está abierto o cuya rama ya entró a main. Lo usan el cierre de turno (on-stop-dod-gate.js, la sesión
// propia), el gancho de arranque (scripts/hooks/finished-open-notice.js, toda la máquina), /wip y la oficina.
//
// Nada se cierra acá: sólo se mira y se dice con qué se cierra; un cierre de más pierde la ejecución. Lo que no se pudo medir se
// dice como tal, nunca como «nada abierto».
//
// El pedido de un camino corto: la capa de plataforma sólo lista pedidos abiertos (`change-request list` con la rama),
// con un tope de 5 s; la respuesta, o su falla, queda 10 minutos en `finished-open-prs.json` de la carpeta de estado.
// «Ya entró a main» lo dice git, sin red: la rama tiene algo propio desde la base del carril y su punta está en
// origin/main. Que no se pudo ver el pedido se dice una vez por sesión y por día (`finished-open-said.json`).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFile } = require('child_process');
const STEPS = require('./steps.js');
const { stateDir: stateDirOf } = require('./state-dir.js');
const { liveness } = require('./session-liveness.js');

const TOPE_MS = 5000;
const FOTO_MS = 10 * 60000;
const MAX_LINEAS = 5;
const POOL = 8;
// un camino corto de una sesión que ya no está, sin tocarse hace más de esto, sólo se cuenta: mirarlo cuesta git
const VIEJO_DIAS = 7;
const sinTiempo = (ms) => `se acabó el tope de ${ms / 1000} s`;
const SIN_TIEMPO = sinTiempo(TOPE_MS);
const RAMAS_PRINCIPALES = ['main', 'master'];
const PREFIJO = '🔔 [tycon-pipeline] ';
const { nativeRecord } = require('./path-resolver.js');
const RAIZ = path.join(__dirname, '..', '..', '..', '..');
const PLATFORM = path.join(RAIZ, 'scripts', 'lib', 'platform', 'platform.js');
const WIP = path.join(RAIZ, 'scripts', 'tools', 'work-in-progress.js');
// Un id que va en un comando para copiar: sin nada que la consola expanda, y sin un guion adelante (se leería como opción)
const SID_SEGURO = /^[A-Za-z0-9_][\w.-]*$/;
// Lo que viene de un nombre de archivo o de un marcador, en una línea y sin caracteres de control
const legible = (s) => String(s).replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ');
// El motivo de una falla que viene de disco o de git (un mensaje de JSON.parse trae un trozo del archivo): legible y corto
const causa = (s) => legible(s).replace(/\s+/g, ' ').trim().slice(0, 160);
// La base de un carril que se le pasa a git: sólo un sha, para que nada del archivo se lea como opción
const SHA = /^[0-9a-f]{7,64}$/;
// Una ruta en un comando para copiar: entre comillas simples si tiene algo más que letras, números y separadores
const rutaParaLaConsola = (p) => (/^[\w./~-]+$/.test(String(p)) ? String(p) : `'${String(p).replace(/'/g, `'\\''`)}'`);

const corto = (sid) => String(sid).slice(0, 8);
const dia = (ms) => new Date(ms).toISOString().slice(0, 10);

/** «1 h 30 min», «45 min», «3 días»: cuánto pasó desde `desde`. */
function hace(desde, now) {
  const min = Math.max(0, Math.floor((now - desde) / 60000));
  if (min < 60) return `${min} min`;
  if (min < 48 * 60) return min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${Math.floor(min / 60)} h`;
  return `${Math.floor(min / 1440)} días`;
}

/** Un JSON del disco, con sus rutas en la forma nativa: { data }, { ausente: true } o { error: '<motivo>' }. */
function leer(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return e.code === 'ENOENT' ? { ausente: true } : { error: causa(e.code || e.message) }; }
  try { return { data: nativeRecord(JSON.parse(text)) }; } catch (e) { return { error: causa(`JSON roto: ${e.message}`) }; }
}
function escribir(file, data) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, file);
  } catch { /* la foto es un ahorro: sin ella se vuelve a preguntar */ }
}

/**
 * La ejecución de un marcador, si terminó: null si le quedan pasos o no cerró «Preparar el pull request». Si no, `{ storyId,
 * desde, revisar, archivos }`: `desde` es el cierre de «Preparar el pull request» (sin él, la última vez que se tocó);
 * `revisar`, si cambió código después de los revisores o los revisores cerraron después del último paso.
 */
function runState(marker) {
  if (!marker || typeof marker !== 'object' || !Array.isArray(marker.stepsPending) || marker.stepsPending.length) return null;
  if (!STEPS.isDone(marker, 'prepare-commit')) return null;
  const vuelta = STEPS.reviewersRound(marker);
  const t = (marker.stepTimings || {})['prepare-commit'] || {};
  const desde = [t.completedAt, marker.lastTouch].map((v) => Date.parse(v || '')).find(Number.isFinite);
  return {
    storyId: marker.storyId ? String(marker.storyId) : '?',
    desde: desde === undefined ? null : desde,
    revisar: Boolean(vuelta) || STEPS.prepareCommitStale(marker),
    archivos: vuelta ? vuelta.archivos : [],
  };
}

const git = (repo, args) => require('./path-resolver.js').runGit(repo, args, { timeout: TOPE_MS, maxBuffer: 1024 * 1024 });

/** El pedido abierto de una rama, por la capa de plataforma: { prs: [números] } o { error }. */
function pedirPedidos(repo, rama, { env = process.env, topeMs = TOPE_MS } = {}) {
  if (!fs.existsSync(PLATFORM) || !fs.existsSync(WIP)) return { error: 'la capa de plataforma no está en esta instalación' };
  const origin = git(repo, ['remote', 'get-url', 'origin']);
  if (origin.status !== 0 || !origin.out) return { error: 'el repo no tiene origin' };
  const w = require(WIP);
  const q = w.parseRemote(origin.out);
  if (!q.kind) return { error: `no sé consultar pedidos en ${q.host}` };
  if (topeMs <= 0) return { error: SIN_TIEMPO, sinTiempo: true };
  const r = spawnSync(process.execPath, [PLATFORM, 'change-request', 'list', '--repo', JSON.stringify(w.identityOf(q)),
    '--args', JSON.stringify({ sourceBranch: rama, checks: false, deadlineMs: Date.now() + topeMs })], { encoding: 'utf8', env, timeout: topeMs, windowsHide: true });
  // con el tope recortado por las consultas de antes, vencerlo es falta de tiempo, no una falla de la plataforma
  if (r.error) return r.error.code === 'ETIMEDOUT' && topeMs < TOPE_MS ? { error: SIN_TIEMPO, sinTiempo: true }
    : { error: r.error.code === 'ETIMEDOUT' ? `se pasó del tope de ${TOPE_MS / 1000} s` : r.error.message };
  let v;
  try { v = JSON.parse(r.stdout); } catch { return { error: `respuesta ilegible (${String(r.stderr || r.stdout).split('\n')[0].slice(0, 160) || `salió ${r.status}`})` }; }
  if (!v || v.ok !== true) return { error: `${(v && v.reason) || 'no_medido'}: ${String((v && v.detail) || 'sin detalle').split('\n')[0].slice(0, 160)}` };
  if (!Array.isArray(v.value)) return { error: 'respuesta ilegible (no es una lista)' };
  return { prs: v.value.map((p) => p && p.number).filter(Number.isInteger) };
}

// cuánto después de lo último del carril puede ser el primer commit de la rama y seguir siendo suyo. Con guardados
// anotados, el commit de un guardado sale segundos después de su constancia; sin ellos, lo último es la última edición, y
// entre ella y el commit pueden correr las pruebas y los revisores
const DESPUES_MS = 10 * 60000;
const DESPUES_SIN_GUARDADOS_MS = 6 * 3600000;

/**
 * ¿La rama de la carpeta es de otra sesión (un puesto reusado)? Sí cuando el carril nunca guardó en ella y el primer
 * commit propio de la rama (por fecha de autor, que un rebase no cambia) es posterior a lo último del carril (su último
 * guardado o su último toque) por más de 10 minutos si guardó en otras ramas, o de 6 horas si no tiene guardados
 * anotados. La rama anotada es la de antes del comando: un `git switch -c x && git commit` anota la de antes, y su
 * commit sale segundos después. Sin commits propios (una rama que ya entró) o sin poder leerlos, no se afirma.
 */
function deOtraSesion(adhoc, repo, rama, guardados) {
  if (guardados.ramas.has(rama)) return false;
  const margen = guardados.ramas.size ? DESPUES_MS : DESPUES_SIN_GUARDADOS_MS;
  const tocado = [adhoc && adhoc.lastTouch, adhoc && adhoc.declaredAt].map((v) => Date.parse(v || '')).filter(Number.isFinite);
  const ultimo = Math.max(guardados.ultimo === null ? -Infinity : guardados.ultimo, ...tocado);
  if (!Number.isFinite(ultimo)) return false;
  const hayMain = git(repo, ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main']).status === 0;
  if (!hayMain) return false;
  const propios = git(repo, ['log', '--format=%at', '--reverse', 'origin/main..HEAD']);
  const primero = propios.status === 0 ? Number(propios.out.split('\n')[0]) : NaN;
  return Number.isFinite(primero) && primero > 0 && primero * 1000 > ultimo + margen;
}

/**
 * Lo que dice un camino corto de sus repos: `{ pedido, entro }` si tiene un pedido abierto o su rama ya entró a main,
 * `{ error }` si no se pudo ver el pedido, o null si no hay nada de eso. `ctx`: { foto, now, env, until }.
 */
function adhocState(adhoc, ctx) {
  const { reposDelCarril, ramasDelCarril } = require('./adhoc-base.js');
  const bases = (adhoc && adhoc.bases) || {};
  // lo que no se pudo mirar se dice: nunca se lee como «nada abierto»
  let falla = null;
  let sinTiempo = false;
  const anotar = (motivo) => { falla = falla || causa(motivo); };
  for (const repo of reposDelCarril(adhoc, { ubicados: ctx && ctx.ubicados })) {
    if (!fs.existsSync(repo)) { anotar(`la carpeta ${repo} ya no está`); continue; }
    const head = git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (head.status !== 0) { anotar(`no pude leer la rama de ${repo}: ${head.err.split('\n')[0]}`); continue; }
    const rama = head.out;
    if (!rama || rama === 'HEAD' || RAMAS_PRINCIPALES.includes(rama)) continue;
    if (deOtraSesion(adhoc, repo, rama, ramasDelCarril({ adhoc, repo, dir: ctx.sdir }))) continue;
    // ya entró: la punta está en origin/main (1 = no es ancestro; otra salida, falla), es distinta de la base del carril y
    // no está en la línea propia de main desde la base. Una rama que sólo trajo main tiene la punta en esa línea: no
    // entró; una que entró con su merge la tiene del otro lado del merge. Una que entró sin merge (por avance rápido) no
    // se distingue de la que sólo trajo main, y no se afirma
    const base = bases[repo] && SHA.test(String(bases[repo].sha)) ? bases[repo].sha : null;
    // sin main remoto no hay con qué comparar: como sin base, no se afirma (no es una falla)
    const hayMain = git(repo, ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main']).status === 0;
    if (base && hayMain) {
      const punta = git(repo, ['rev-parse', 'HEAD']);
      const entro = git(repo, ['merge-base', '--is-ancestor', 'HEAD', 'origin/main']);
      if (punta.status !== 0) anotar(`no pude leer la punta de ${repo}: ${punta.err.split('\n')[0]}`);
      else if (entro.status === 0 && !punta.out.startsWith(base) && !base.startsWith(punta.out)) {
        const linea = git(repo, ['rev-list', '--first-parent', `${base}..origin/main`]);
        if (linea.status !== 0) anotar(`no pude leer la línea de main de ${repo}: ${linea.err.split('\n')[0]}`);
        else if (!linea.out.split('\n').includes(punta.out)) return { entro: true };
      } else if (entro.status !== 0 && entro.status !== 1) anotar(`no pude ver si ${repo} entró a main: ${entro.err.split('\n')[0]}`);
    }
    const clave = `${repo}|${rama}`;
    let r = ctx.foto[clave];
    if (!r || !(ctx.now - r.at <= FOTO_MS) || r.at > ctx.now) {
      r = { at: ctx.now, ...pedirPedidos(repo, rama, { env: ctx.env, topeMs: Math.min(TOPE_MS, ctx.until - Date.now()) }) };
      // lo que no se preguntó por falta de tiempo no se guarda: el próximo lo pregunta
      if (!r.sinTiempo) { ctx.foto[clave] = r; ctx.cambio = true; }
    }
    if (r.sinTiempo) sinTiempo = true;
    if (r.error) { anotar(r.error); continue; }
    if (r.prs && r.prs.length) return { pedido: r.prs[0] };
  }
  return falla ? { error: falla, ...(sinTiempo ? { sinTiempo: true } : {}) } : null;
}

function contexto({ home, stateDir, now, env, topeMs = TOPE_MS }) {
  const sdir = stateDir || stateDirOf(home);
  const fotoFile = path.join(sdir, 'finished-open-prs.json');
  const f = leer(fotoFile);
  // `ubicados`: la carpeta de cada ruta de los caminos cortos, preguntada a git una sola vez en todo el recorrido (muchos
  // caminos cortos viejos anotan rutas de carpetas que ya no existen, bajo la misma carpeta temporal)
  return { sdir, fotoFile, foto: f.data && typeof f.data === 'object' ? f.data : {}, now, env: env || process.env, until: Date.now() + topeMs, cambio: false, ubicados: new Map() };
}

/** Lo ya dicho, por sesión, día y caso: true si hay que decirlo ahora (y lo anota). */
function decirUnaVez(sdir, sid, now, caso) {
  const file = path.join(sdir, 'finished-open-said.json');
  const r = leer(file);
  const said = r.data && typeof r.data === 'object' ? r.data : {};
  const hoy = dia(now);
  const clave = `${sid}|${hoy}|${caso}`;
  if (said[clave]) return false;
  for (const k of Object.keys(said)) if (!k.includes(`|${hoy}|`)) delete said[k];
  said[clave] = true;
  escribir(file, said);
  return true;
}

const lineaEjecucion = (e, now) => (e.revisar
  ? `la ejecución de la story ${e.storyId} tiene código cambiado después de los revisores${e.archivos.length ? ` (${e.archivos.slice(0, 5).join(', ')}${e.archivos.length > 5 ? ` y ${e.archivos.length - 5} más` : ''})` : ''}: falta revisarlo; \`pipeline.js next\` dice cómo`
  : `la ejecución de la story ${e.storyId} terminó${e.desde === null ? '' : ` hace ${hace(e.desde, now)}`} y sigue abierta: cerrala con \`marker.js clear\` después del último push y del último pedido`);
const queTiene = (a) => (a.entro ? 'su rama ya en main' : `su pedido ${a.pedido} abierto`);
const motivo = (adhoc) => legible((adhoc && adhoc.reason) || '(sin motivo)').replace(/\s+/g, ' ').slice(0, 80);

/**
 * Las líneas de la sesión `sid` para el cierre de turno: su ejecución terminada y su camino corto con pedido. Vacía si no
 * hay nada. `env` reemplaza el entorno de la consulta a la plataforma (las pruebas).
 */
function stopLines({ sid, home = os.homedir(), stateDir, now = Date.now(), env } = {}) {
  const ctx = contexto({ home, stateDir, now, env });
  const lines = [];
  const safe = String(sid || '_nosession').replace(/[/\\]/g, '_');
  const m = leer(path.join(ctx.sdir, 'active', `${safe}.json`));
  if (m.error) lines.push(`no pude leer la ejecución de la sesión ${legible(sid)} (${m.error})`);
  else if (m.data) { const e = runState(m.data); if (e) lines.push(lineaEjecucion(e, now)); }
  // cada camino corto que lleva la sesión (uno por copia), del almacén; los que no se leen se dicen
  const { carriles, ilegibles } = require('./story-gate-io.js').carrilesQueLleva(ctx.sdir, safe, { todos: true });
  for (const f of ilegibles) lines.push(`no pude leer el camino corto de la sesión ${legible(sid)} (${leer(f).error || 'carpeta ilegible'})`);
  for (const { carril } of carriles) {
    const s = adhocState(carril, ctx);
    if (s && s.error) {
      if (decirUnaVez(ctx.sdir, sid, now, 'pedido')) lines.push(`no pude ver si el pedido del camino corto está abierto (${s.error})`);
    } else if (s) lines.push(`el camino corto «${motivo(carril)}» tiene ${queTiene(s)} y sigue abierto: cerralo con \`marker.js adhoc clear\``);
  }
  if (ctx.cambio) escribir(ctx.fotoFile, ctx.foto);
  return lines.map((l) => PREFIJO + l);
}

/** Cómo se cierra lo de otra sesión, según viva o no (ninguno si vive: la cierra ella). */
function comoSeCierra(vida, comando) {
  if (vida.unknown) return { vive: null, de: 'persona', texto: `no sé si la sesión vive (${causa(vida.unknown)}): no doy comando` };
  if (vida.sinRegistro) return { vive: null, texto: 'no sé si la sesión vive (no tiene registro de sesión: puede ser de Codex, o estar cerrada): no doy comando' };
  if (vida.alive) return { vive: true, texto: 'la cierra su sesión' };
  return { vive: false, texto: `su sesión ya no está: ${comando}` };
}

/**
 * De quién es cerrar un terminado (`de`), para el tope de lo que espera a la persona: `su-sesion` si su sesión vive (la
 * cierra ella, también con su pedido abierto: lo trabado cuenta aparte, en los pedidos), `persona` si la salida la firma
 * una persona, el id es raro o no se pudo ver si la sesión vive, y `coordinadora` si la sesión ya no está o no tiene
 * registro (lo limpia la coordinadora con el comando del renglón).
 */
const deQuien = (cierre) => cierre.de || (cierre.vive === true ? 'su-sesion' : 'coordinadora');

/**
 * Lo que se perdió del trabajo de un camino corto de una sesión que terminó: su copia ya no está, o su rama cambió (la
 * clave guardada no es la de su carpeta). null si sigue, si la sesión vive o no se sabe, o si git no contestó.
 */
function trabajoPerdido(adhoc, vida) {
  if (!vida || vida.alive || vida.unknown || !adhoc.cwd) return null;
  if (!fs.existsSync(adhoc.cwd)) return `su copia (${legible(adhoc.cwd)}) ya no está`;
  const guardada = adhoc.trabajo && adhoc.trabajo.clave;
  if (!guardada) return null;
  const t = require('./work-id.js').trabajoDe(adhoc.cwd);
  if (t.noMedido || t.clave === guardada) return null;
  return `su rama ${legible(adhoc.trabajo.rama || '(sin nombre)')} ya no está en ${legible(adhoc.cwd)}`;
}

/** La última vez que se tocó un camino corto, como lo cuenta `adhoc clear-orphan`: lastTouch, declaredAt o la del archivo. */
function tocadoDe(adhoc, file) {
  const t = [adhoc && adhoc.lastTouch, adhoc && adhoc.declaredAt].map((v) => Date.parse(v || '')).find(Number.isFinite);
  if (t !== undefined) return t;
  try { return fs.statSync(file).mtimeMs; } catch { return null; }
}

/**
 * Lo de toda la máquina, para el arranque: `{ items, lines }`. Cada item: { sid, tipo, texto, de? } (`de`: ver deQuien). `lines`: hasta cinco
 * y «y N más», más lo que sólo se contó. `markerJs`: la ruta con que se nombran los comandos.
 *
 * Todo el recorrido tiene un tope (`topeMs`, 5 s): lo que no se llegó a mirar se cuenta como no medido. Los caminos cortos
 * de sesiones que ya no están, sin tocarse hace más de 7 días, no se miran uno por uno: se cuentan, y su lista queda en
 * `finished-open-viejos.txt` de la carpeta de estado para cerrarlos con un comando.
 */
// las dos formas de la salida perdida, con la ruta estable: las mismas que el cartel de los frenos (open-runs.js)
function salidaPerdida(sid, home) {
  const { salidas } = require('./open-runs.js').formasDeSalida({ sesion: sid }, { home });
  // la terminal, sólo en Codex (que no tiene cuadro) o con una carpeta personal que no se puede citar, donde la ventana no
  // firma (decisión 285)
  const forma = (x) => (x.sinCitar
    ? `${x.terminal || require('./home-command.js').SIN_SESION_TERMINAL} (sólo va en la terminal: la carpeta personal no se puede citar)`
    : `${x.ventana} (en la ventana de permiso${x.terminal ? `; en Codex, en su terminal: ${x.terminal}` : ''})`);
  return salidas.map((x) => `${forma(x)} — ${x.que}`).join('; o ');
}

function machine({ home = os.homedir(), stateDir, now = Date.now(), env, markerJs = 'marker.js', isAlive, topeMs = TOPE_MS } = {}) {
  const ctx = contexto({ home, stateDir, now, env, topeMs });
  const items = [];
  const sinMirar = { ejecuciones: 0, caminos: 0 };
  const viejos = [];
  const tarde = () => Date.now() >= ctx.until;
  // una carpeta que no existe es «nada»; una que no se puede leer se dice
  const nombres = (dir, que) => {
    try { return fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort(); } catch (e) {
      if (e.code !== 'ENOENT') items.push({ sid: null, tipo: 'ilegible', texto: `no pude leer ${que} de la máquina (${causa(e.code || e.message)})` });
      return [];
    }
  };
  const vidaDe = (sid) => liveness(sid, { home, ...(isAlive ? { isAlive } : {}) });
  const node = `node ${rutaParaLaConsola(markerJs)}`;
  // un renglón que falla no tumba a los demás: se dice cuál
  const cadaUno = (n, que, hacer) => {
    try { hacer(); } catch (e) { items.push({ sid: null, tipo: 'ilegible', texto: `no pude mirar ${que} ${legible(n)} (${causa(String(e.message || e).split('\n')[0])})` }); }
  };
  for (const n of nombres(path.join(ctx.sdir, 'active'), 'las ejecuciones')) cadaUno(n, 'la ejecución', () => {
    if (tarde()) { sinMirar.ejecuciones += 1; return; }
    const sid = path.basename(n, '.json');
    const m = leer(path.join(ctx.sdir, 'active', n));
    if (m.error) { items.push({ sid, tipo: 'ilegible', texto: `no pude leer la ejecución de la sesión ${legible(sid)} (${m.error})` }); return; }
    const e = m.data && runState(m.data);
    if (!e) return;
    const quien = `story ${legible(e.storyId)} (sesión ${legible(corto(sid))})`;
    // código sin revisar: lo resuelve su sesión si vive; si no, una persona (cerrarla lo tiraría)
    if (e.revisar) { items.push({ sid, tipo: 'ejecucion', nombre: quien, de: SID_SEGURO.test(sid) && vidaDe(sid).alive === true ? 'su-sesion' : 'persona', texto: `${quien}: cambió código después de los revisores; falta revisarlo (\`pipeline.js next\` en su sesión)` }); return; }
    let cierre;
    if (!SID_SEGURO.test(sid)) cierre = { de: 'persona', texto: 'id de sesión raro: no doy comando' };
    else {
      let perdida = null;
      let noSe = null;
      try { perdida = require('./open-runs.js').perdida({ sid, cwd: m.data.repoPath, home }); } catch (err) { noSe = causa(String(err.message || err).split('\n')[0]); }
      cierre = noSe ? { de: 'persona', texto: `no pude ver si su ejecución está perdida (${noSe}): no doy comando` }
        : perdida ? { de: 'persona', texto: `su ejecución está perdida; la salida la firma una persona: ${salidaPerdida(sid, home)}` }
          : comoSeCierra(vidaDe(sid), `${node} clear-session ${sid}`);
    }
    items.push({ sid, tipo: 'ejecucion', nombre: quien, de: deQuien(cierre), texto: `${quien}: terminó${e.desde === null ? '' : ` hace ${hace(e.desde, now)}`} y sigue abierta; ${cierre.texto}` });
  });
  // los caminos cortos de la máquina, del almacén (una sesión puede llevar dos, uno por copia: cada uno se cierra con su
  // número); lo que no se lee se dice
  const todos = require('./story-gate-io.js').todosLosCarriles(ctx.sdir);
  if (todos.problema) items.push({ sid: null, tipo: 'ilegible', texto: `no pude leer los caminos cortos de la máquina (${causa(todos.problema)})` });
  for (const f of todos.ilegibles) {
    if (!f.endsWith('.json')) continue;
    items.push({ sid: null, tipo: 'ilegible', texto: `no pude leer el camino corto ${legible(f)} (${leer(f).error || 'no es un objeto'})` });
  }
  for (const { sesion: sid, numero, archivo: file, carril } of todos.carriles) cadaUno(numero, 'el camino corto', () => {
    // viejo y de una sesión que ya no está (o sin registro, como Codex): se cuenta sin mirar sus repos. Si no se sabe si
    // vive, se mira como siempre. Se cierra por su número: el de la sesión para el primero, `<sesión>~<copia>` para otro
    const tocado = tocadoDe(carril, file);
    if (tocado !== null && now - tocado > VIEJO_DIAS * 86400000 && SID_SEGURO.test(sid)) {
      const vida = vidaDe(sid);
      if (!vida.unknown && !vida.alive) { viejos.push(numero); return; }
    }
    if (tarde()) { sinMirar.caminos += 1; return; }
    // de una sesión que terminó, con su rama o su copia que ya no están: nadie lo toma por la clave de su trabajo
    // (@story-10.34), y queda nombrado hasta que se cierra
    const perdido = SID_SEGURO.test(sid) && trabajoPerdido(carril, vidaDe(sid));
    if (perdido) {
      const quien = `camino corto «${motivo(carril)}» (sesión ${legible(corto(sid))})`;
      const cierre = comoSeCierra(vidaDe(sid), `${node} adhoc clear-orphan ${numero} --only`);
      items.push({ sid, tipo: 'camino-corto', nombre: quien, de: deQuien(cierre), texto: `${quien}: ${perdido}, y nadie lo toma por su trabajo; ${cierre.texto}` });
      return;
    }
    const s = adhocState(carril, ctx);
    if (!s) return;
    const quien = `camino corto «${motivo(carril)}» (sesión ${legible(corto(sid))})`;
    if (s.error) { items.push({ sid, tipo: 'sin-medir', texto: `${quien}: no pude ver si su pedido está abierto (${s.error})` }); return; }
    const cierre = SID_SEGURO.test(sid) ? comoSeCierra(vidaDe(sid), `${node} adhoc clear-orphan ${numero} --only`) : { de: 'persona', texto: 'id de sesión raro: no doy comando' };
    items.push({ sid, tipo: 'camino-corto', nombre: quien, de: deQuien(cierre), texto: `${quien}: tiene ${queTiene(s)} y sigue abierto; ${cierre.texto}` });
  });
  if (ctx.cambio) escribir(ctx.fotoFile, ctx.foto);
  const lines = items.slice(0, MAX_LINEAS).map((i) => i.texto);
  if (items.length > MAX_LINEAS) lines.push(`y ${items.length - MAX_LINEAS} más`);
  // lo que sólo se contó va siempre, fuera del tope de cinco: callarlo sería decir «nada abierto»
  const contados = [];
  if (viejos.length) {
    const quienes = `${viejos.length} camino${viejos.length === 1 ? '' : 's'} corto${viejos.length === 1 ? '' : 's'} de sesiones que ya no están, sin tocar hace más de ${VIEJO_DIAS} días (no los miro uno por uno)`;
    if (viejos.length === 1) contados.push({ sid: viejos[0], tipo: 'viejos', texto: `${quienes}: ${node} adhoc clear-orphan ${viejos[0]} --only` });
    else {
      const lista = path.join(ctx.sdir, 'finished-open-viejos.txt');
      let guardada = null;
      try { fs.writeFileSync(lista, viejos.join('\n') + '\n', 'utf8'); } catch (e) { guardada = causa(e.code || e.message); }
      contados.push({ sid: null, tipo: 'viejos', texto: guardada
        ? `${quienes}: no pude guardar su lista (${guardada}); de a uno con ${node} adhoc clear-orphan <número> --only`
        : `${quienes}: xargs -n1 ${node} adhoc clear-orphan --only < ${rutaParaLaConsola(lista)}` });
    }
  }
  if (sinMirar.ejecuciones || sinMirar.caminos) {
    const que = [sinMirar.caminos && `${sinMirar.caminos} camino${sinMirar.caminos === 1 ? '' : 's'} corto${sinMirar.caminos === 1 ? '' : 's'}`,
      sinMirar.ejecuciones && `${sinMirar.ejecuciones} ejecuci${sinMirar.ejecuciones === 1 ? 'ón' : 'ones'}`].filter(Boolean).join(' y ');
    contados.push({ sid: null, tipo: 'sin-medir', texto: `no medido: ${que} (${sinTiempo(topeMs)})` });
  }
  return { items: [...items, ...contados], lines: [...lines, ...contados.map((i) => i.texto)] };
}

/**
 * Las carpetas de trabajo (los worktrees de los repos del arnés y de la raíz de repos) con cambios sin commitear y sin
 * ninguna sesión viva adentro, como datos: `{ carpetas, problemas, sinMirar, topeMs, vivasDesconocidas, ilegibles,
 * sinRaiz, renglones }`. Cada carpeta trae `dir`, `rama`, `archivos` (cuántos) y `sinTocarDesde` (el cambio más nuevo, en ms, o
 * null) y el `texto` de su renglón; `problemas`, el renglón de una carpeta o un repo que no se pudo leer. `topeMs`: el
 * tope de tiempo, con varias consultas a git a la vez (de fábrica 5 s); lo que no se llegó a mirar va a `sinMirar`.
 * `repos`: los repos principales a mirar; sin él, el clon del arnés, agent-skills y los de la raíz de repos (hasta dos
 * niveles). No toca nada: sólo `git worktree list` y `git status`.
 */
async function unsavedFolderItems({ home = os.homedir(), now = Date.now(), env = process.env, repos, isAlive, topeMs = TOPE_MS } = {}) {
  const until = Date.now() + topeMs;
  const { idiomaFijo, sinGitDelPadre } = require(path.join(RAIZ, 'scripts', 'lib', 'clean-git-env.js'));
  const gitEnv = idiomaFijo(sinGitDelPadre(env), { GIT_OPTIONAL_LOCKS: '0' });
  const gitRaw = (dir, args) => new Promise((resolve) => {
    const ms = until - Date.now();
    if (ms <= 0) { resolve({ tarde: true }); return; }
    execFile('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: ms, maxBuffer: 16 * 1024 * 1024, windowsHide: true, env: gitEnv },
      (err, out) => resolve(err ? (err.killed ? { tarde: true } : { error: true }) : { out: String(out) }));
  });
  // de a POOL consultas a la vez, en el orden dado (los del arnés primero)
  const enTanda = async (lista, hacer) => {
    const res = new Array(lista.length);
    let sig = 0;
    await Promise.all(Array.from({ length: Math.min(POOL, lista.length) }, async () => {
      while (sig < lista.length) { const i = sig++; res[i] = await hacer(lista[i]); }
    }));
    return res;
  };
  const vivas = require('./session-liveness.js').liveCwds({ home, ...(isAlive ? { isAlive } : {}) });
  if (vivas.unknown) return { carpetas: [], problemas: [], renglones: [], sinMirar: 0, topeMs, vivasDesconocidas: causa(vivas.unknown), ilegibles: 0, sinRaiz: null };
  // la ruta real del ancestro que existe, más lo que falta: una sesión puede estar en una subcarpeta ya borrada
  const real = (p) => {
    const abs = path.resolve(p);
    for (let d = abs; ; d = path.dirname(d)) {
      try { return path.join(fs.realpathSync(d), path.relative(d, abs)); } catch { if (path.dirname(d) === d) return abs; }
    }
  };
  const dentro = (hijo, padre) => hijo === padre || hijo.startsWith(padre.endsWith(path.sep) ? padre : padre + path.sep);
  const ocupadas = vivas.cwds.map(real);
  let sinRaiz = null;
  if (!repos) {
    repos = [RAIZ, path.join(require('./state-dir.js').claudeDir(home), 'agent-skills')];
    let roots = [];
    try { roots = require(path.join(RAIZ, 'scripts', 'lib', 'repos-root.js')).resolveReposRoot(undefined, { env, home }).roots || []; } catch (e) { sinRaiz = causa(String(e.message || e).split('\n')[0]); }
    const hijos = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map((e) => path.join(d, e.name)); } catch { return []; } };
    for (const r of roots) for (const a of hijos(r)) { repos.push(a); for (const b of hijos(a)) repos.push(b); }
  }
  // sólo un repo principal (`.git` carpeta): sus worktrees salen de su lista, estén donde estén
  const principales = [...new Set(repos.filter((r) => { try { return fs.statSync(path.join(r, '.git')).isDirectory(); } catch { return false; } }).map(real))];
  let sinMirar = 0;
  const items = [];
  const carpetas = new Map();
  for (const [i, l] of (await enTanda(principales, (r) => gitRaw(r, ['worktree', 'list', '--porcelain']))).entries()) {
    if (l.tarde) { sinMirar += 1; continue; }
    if (l.error) { items.push({ problema: true, cuando: -1, texto: `${legible(principales[i])}: no pude listar sus carpetas de trabajo` }); continue; }
    for (const b of l.out.split(/\n\n+/).map((x) => x.split('\n')).slice(1)) {   // el primero es el checkout principal
      const dir = (b.find((x) => x.startsWith('worktree ')) || '').slice(9);
      if (!dir || b.some((x) => x.startsWith('prunable')) || !fs.existsSync(dir)) continue;
      const rdir = real(dir);
      if (carpetas.has(rdir) || ocupadas.some((c) => dentro(c, rdir))) continue;
      const rama = (b.find((x) => x.startsWith('branch ')) || '').replace(/^branch (refs\/heads\/)?/, '');
      carpetas.set(rdir, { dir, rama, orden: i });
    }
  }
  const lista = [...carpetas.values()];
  const estados = await enTanda(lista, (c) => gitRaw(c.dir, ['status', '--porcelain', '-z', '--untracked-files=normal']));
  lista.forEach((c, k) => {
    const st = estados[k];
    if (st.tarde) { sinMirar += 1; return; }
    if (st.error) { items.push({ problema: true, cuando: -1, texto: `${legible(c.dir)}: no pude ver si tiene cambios sin commitear` }); return; }
    const entradas = st.out.split('\0');
    const archivos = [];
    for (let i = 0; i < entradas.length; i += 1) {
      const e = entradas[i];
      if (!e.trim()) continue;
      archivos.push(e.slice(3));
      if (/[RC]/.test(e.slice(0, 2))) i += 1;   // un renombre o una copia traen su origen en la entrada siguiente
    }
    if (!archivos.length) return;
    const fechas = archivos.map((f) => { try { return fs.lstatSync(path.join(c.dir, f)).mtimeMs; } catch { return NaN; } }).filter(Number.isFinite);
    const desde = fechas.length ? Math.max(...fechas) : null;
    items.push({ dir: c.dir, rama: c.rama || null, archivos: archivos.length, sinTocarDesde: desde, cuando: desde === null ? -1 : desde,
      texto: `${legible(c.dir)} (${c.rama ? `rama ${legible(c.rama)}` : 'sin rama'}): ${archivos.length} archivo${archivos.length === 1 ? '' : 's'} sin commitear${desde !== null ? `, sin tocar hace ${hace(desde, now)}` : ''}; ninguna sesión viva trabaja ahí` });
  });
  return { carpetas: items.filter((i) => !i.problema), problemas: items.filter((i) => i.problema), renglones: items, sinMirar, topeMs,
    vivasDesconocidas: null, ilegibles: vivas.ilegibles || 0, sinRaiz };
}

/**
 * Las mismas carpetas (`unsavedFolderItems`) como renglones del aviso de arranque: una por carpeta, con su rama, cuántos
 * archivos y desde cuándo nadie los toca. Hasta cinco y «y N más», lo tocado más recién primero.
 */
async function unsavedFolders(opts = {}) {
  return unsavedFolderLines(await unsavedFolderItems(opts));
}
/** Los renglones del aviso armados con lo que devolvió `unsavedFolderItems`: así quien ya tiene los datos no lee dos veces. */
function unsavedFolderLines(r) {
  if (r.vivasDesconocidas) return [`no sé qué sesiones viven (${r.vivasDesconocidas}): no miro las carpetas sin commitear`];
  const items = [...r.renglones];
  // lo tocado más recién primero: lo que se acaba de perder pesa más que lo que lleva semanas así
  const lines = items.sort((a, b) => b.cuando - a.cuando).slice(0, MAX_LINEAS).map((i) => i.texto);
  if (items.length > MAX_LINEAS) lines.push(`y ${items.length - MAX_LINEAS} más`);
  if (r.sinMirar) lines.push(`${r.sinMirar} sin mirar: ${sinTiempo(r.topeMs)}`);
  if (lines.length && r.ilegibles) lines.push(`${r.ilegibles} registro(s) de sesión que no pude leer: alguna de estas carpetas puede tener una sesión viva`);
  if (r.sinRaiz) lines.push(`no pude saber dónde está la raíz de repos (${r.sinRaiz}): sólo miré los del arnés`);
  return lines;
}

/**
 * Lo que /wip y la oficina saben de un camino corto sin salir a la red: de la foto vigente, { pedido } o { entro }; la
 * falla que la foto guardó, o la de git, como { error }; null sin foto (lo único que faltó fue preguntar) o sin pedido.
 * La rama ya en main sí se mira con git.
 */
function adhocFromPhoto(adhoc, { home = os.homedir(), stateDir, now = Date.now() } = {}) {
  const ctx = contexto({ home, stateDir, now });
  const s = adhocState(adhoc, { ...ctx, until: 0 });
  if (s && s.error && s.sinTiempo && s.error === SIN_TIEMPO) return null;
  return s ? (s.error ? { error: s.error } : s) : null;
}

module.exports = { runState, adhocState, stopLines, machine, unsavedFolders, unsavedFolderItems, unsavedFolderLines, adhocFromPhoto, hace, TOPE_MS, FOTO_MS, PREFIJO };
