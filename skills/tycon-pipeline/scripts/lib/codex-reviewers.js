'use strict';
/**
 * codex-reviewers.js — bajo Codex, los revisores los lanza el pipeline, no el modelo (`pipeline.js reviewers-run`).
 *
 * Con Claude Code el paso «Revisores» lanza cada revisor con `Agent(...)` y el gancho `on-advisor-run.js` lo anota. Con
 * Codex, pedirle al modelo que lance agentes depende de que el modelo use esa herramienta: uno que no la usa no lanza
 * ninguno y `check-count` no tiene qué contar. Acá cada revisor del set corre como un proceso `codex exec -p <revisor>`
 * aparte, con la entrada cerrada (con ella abierta `codex exec` espera para siempre), y al terminar deja la misma
 * constancia que el gancho (`recordLaunch`), más `launcher`, `exit` y `report`.
 *
 * - El set, el contexto y la vuelta salen de la última marca `step5-start` del registro de la sesión: lo que fijó
 *   `pipeline.js advisors` (o `smart-reloop`). Sin esa marca no se lanza nada.
 * - Ventana de a lo sumo 4 vivos; 2 con el pase adversarial en vuelo (lanzado y sin cerrar en el marcador).
 * - El modelo: el de la sesión de Codex del marcador (`start --codex-session`) o, sin ella, el del perfil. Con modo de
 *   trabajo, el del nivel del paso «Revisores» (`-m` de su equivalencia) y su esfuerzo (`-c
 *   model_reasoning_effort`, `max` como `xhigh`); sin equivalencia o con proveedor local, sin `-m`, y se dice.
 * - Tope por revisor: `TYCON_REVIEWER_TIMEOUT_MS` (15 minutos por defecto); pasado, se corta y queda `exit: "timeout"`.
 * - Relanzado: corta los procesos de una corrida anterior que siguen vivos (`reviewers-run.pids.json` de la carpeta de
 *   la ejecución) y saltea los revisores que ya tienen su reporte y salida 0 en esta vuelta.
 * - Sin `codex` o sin el perfil de algún revisor en `$CODEX_HOME`, sale antes de lanzar nada, nombrando cuál y por qué.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const { stateDir: stateDirOf } = require('./state-dir.js');
const { sessionIdFileKey } = require('./session-id.js');

const WINDOW = 4;
const WINDOW_WITH_ADVERSARIAL = 2;
const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;
const PIDS_FILE = 'reviewers-run.pids.json';
// Lo que escribe `codex exec --oss` cuando no llega al servidor de Ollama.
const OLLAMA_INALCANZABLE = /No running Ollama server detected/;

/** El aviso de la caja de arena sin red: la causa y las dos salidas, con lo que cuesta cada una. */
function sinRed(pending) {
  return `no lancé ninguno de los ${pending.length} revisores (${pending.join(', ')}): este comando corre en la caja de arena ` +
    'de Codex sin red, y los revisores la heredan: sin red no llegan al modelo (ni a Ollama ni a la nube). Dos salidas:\n' +
    '  1. Correr este mismo comando fuera de la caja de arena, con la aprobación de la persona (Codex pide permiso para ' +
    'escalar un comando cuando su política de aprobación lo deja). La red queda abierta sólo para los revisores.\n' +
    '  2. Bajo `codex exec` sin aprobaciones no hay a quién pedir: habilitar `sandbox_workspace_write.network_access = true` ' +
    'en el perfil de la sesión. Eso le da red a todo comando que corra el modelo, no sólo a los revisores: lo decide la persona.\n' +
    'Volver a correr check-count no cambia nada: primero tienen que correr los revisores.';
}
const REPORTS_DIR = 'step-05-advisor-reports';

// La composición del pedido es la del examen de revisores: el preámbulo que obliga a usar las herramientas MCP del
// perfil y el sandbox que declara el perfil. Sin el examen al lado (un clon de skills aparte), pedido sin preámbulo y
// sandbox de sólo lectura, y se dice.
function benchHelpers() {
  try {
    return require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'controls-bench', 'advisor-runner.js'));
  } catch (e) {
    return { missing: (e && e.message) || String(e) };
  }
}

function readLines(file) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

/** El ejecutable de Codex: `TYCON_CODEX_BIN` o el primero del PATH; null si no hay. */
function findCodex(env = process.env) {
  if (env.TYCON_CODEX_BIN) return fs.existsSync(env.TYCON_CODEX_BIN) ? env.TYCON_CODEX_BIN : null;
  // en Windows el .exe primero: el .cmd de npm no se puede lanzar sin shell
  const names = process.platform === 'win32' ? ['codex.exe', 'codex.cmd', 'codex'] : ['codex'];
  for (const dir of String(env.PATH || '').split(path.delimiter)) {
    for (const n of names) {
      const p = path.join(dir, n);
      try { if (fs.statSync(p).isFile()) return p; } catch { /* sigue */ }
    }
  }
  return null;
}

const codexHomeOf = (env = process.env) => env.CODEX_HOME || path.join(os.homedir(), '.codex');

/** El modelo que declara el perfil desplegado, o null. */
function profileModel(codexHome, advisor) {
  try {
    const m = fs.readFileSync(path.join(codexHome, `${advisor}.config.toml`), 'utf8').match(/^model\s*=\s*"([^"]+)"/m);
    return m ? m[1] : null;
  } catch { return null; }
}

/** Los argumentos de la sesión de Codex del marcador: proveedor local, modelo y opciones `-c`. */
function sessionArgs(codexSession) {
  const s = codexSession || {};
  const out = [];
  if (s.oss) out.push('--oss');
  if (s.oss && s.provider) out.push('--local-provider', s.provider);
  for (const c of Array.isArray(s.config) ? s.config : []) out.push('-c', c);
  if (s.model) out.push('-m', s.model);
  return out;
}

/**
 * Los argumentos del modo de trabajo para un revisor:`-m <equivalencia de Codex>` y `-c
 * model_reasoning_effort=<x>`. `launch` = `{ model, effort }` (el apodo de Claude y el esfuerzo ya resuelto, `xhigh`
 * en lugar de `max`), o null sin modo. Sin equivalencia, o con un proveedor local (`--oss`, donde el modelo de OpenAI no
 * existe), sin `-m`, y `say` lo dice. → `{ args, say }`.
 */
function modeArgs(launch, { equivalences = {}, session = null, org = null } = {}) {
  if (!launch || !launch.model) return { args: [], say: null };
  const args = [];
  let say = null;
  if (session && session.oss) say = `con proveedor local (--oss) el modelo del modo no se pasa: ${launch.model} no es un modelo de ese proveedor`;
  // la organización pidió el modelo de cada máquina (su config.toml puede ser de otro proveedor): no se pisa con -m
  else if (org && org.codex_reviewers === 'inherit') say = 'la organización pide el modelo de cada máquina (codex_reviewers: inherit): el modelo del modo no se pasa';
  else {
    const r = require('./models.js').resolveProviderModel({ org, provider: 'openai', model: launch.model, equivalences });
    if (r.model && r.model !== 'inherit') args.push('-m', r.model);
    else say = `${launch.model} sin equivalencia en Codex: lanzo sin -m (el modelo del perfil)`;
  }
  if (launch.effort) args.push('-c', `model_reasoning_effort=${launch.effort}`);
  return { args, say };
}

/**
 * Con modo de trabajo, por revisor: `{ args, codexModel, effort, esfuerzo_pedido, esfuerzo_lanzado }`. Sin modo, `{}`.
 * Son los lanzamientos que `advisors` o `smart-reloop` le dieron al set y dejaron en su línea (`lanzamientos_del_modo`):
 * no se recalculan, así el pedido de la corrida (`--cost-tier`, `set-models`) y lo anotado son lo mismo que se lanza.
 * Un set con modo que no los trae se lanza como siempre, y se dice.
 */
function lanzamientosDelModo({ marker, start, expected, say }) {
  try {
    if (!marker || !marker.workMode) return {};
    const lanz = start && start.lanzamientos_del_modo && typeof start.lanzamientos_del_modo === 'object' ? start.lanzamientos_del_modo : null;
    if (!lanz) {
      say('reviewers-run: la ejecución tiene modo de trabajo, pero el set de la vuelta no trae sus lanzamientos (lo arma `pipeline.js advisors` o `smart-reloop`): lanzo como siempre.');
      return {};
    }
    const org = require('./pipeline-models.js').orgModels().data;
    let equivalences = {};
    try { equivalences = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'build', 'equivalences.json'), 'utf8')).models || {}; } catch { equivalences = {}; }
    const out = {};
    const dichos = new Set();
    for (const a of expected) {
      const l = lanz[a];
      if (!l || !l.model) continue;
      const m = modeArgs(l, { equivalences, session: marker.codexSession || null, org });
      if (m.say && !dichos.has(m.say)) { dichos.add(m.say); say(`reviewers-run: ${m.say}.`); }
      const i = m.args.indexOf('-m');
      out[a] = { args: m.args, codexModel: i >= 0 ? m.args[i + 1] : null, effort: l.effort, esfuerzo_pedido: l.esfuerzo_pedido, esfuerzo_lanzado: l.esfuerzo_lanzado };
    }
    return out;
  } catch (e) {
    say(`reviewers-run: no pude leer el modo de la ejecución (${(e && e.message) || e}): lanzo como siempre.`);
    return {};
  }
}

/** Los argumentos de la sesión sin su `-m` (cuando el modo da el modelo). */
function sinModelo(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) { if (args[i] === '-m') { i++; continue; } out.push(args[i]); }
  return out;
}

function adversarialInFlight(marker) {
  return !!(marker && marker.adversarial && marker.adversarial.launchedAt && marker.deepReviewDone !== true);
}

/**
 * Corta un revisor con todo lo que lanzó. El `codex` que instala npm es un envoltorio de node que lanza el binario
 * nativo: matar sólo al envoltorio deja al binario corriendo y con la salida de errores abierta. Cada revisor corre en
 * su propio grupo de procesos (`detached`), y se corta el grupo; en Windows, el árbol con `taskkill /T`.
 */
function killTree(pid) {
  if (!Number.isInteger(pid)) return;
  if (process.platform === 'win32') {
    require('child_process').spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 10000 });
    return;
  }
  try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch { /* ya no está */ } }
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e && e.code === 'EPERM'; }
}

/** La línea de comando de un proceso vivo, o null si no se puede saber (sin `ps`, en Windows). */
function commandOf(pid) {
  if (process.platform === 'win32') return null;
  const r = require('child_process').spawnSync('ps', ['-p', String(pid), '-o', 'command='], { windowsHide: true, encoding: 'utf8', timeout: 5000 });
  return r.status === 0 ? String(r.stdout || '').trim() : null;
}

/** ¿La línea de comando es la de ese revisor? El bash de Git de Windows cita cada argumento (`"exec" "-p" "<revisor>"`). */
function isReviewerCommand(cmd, advisor) {
  const plain = ` ${String(cmd).replace(/"/g, '')} `;
  return plain.includes(' exec ') && plain.includes(` ${advisor} `);
}

/** Los procesos de la ayuda común del candado (`liveChildrenOfDeadPid`), o null sin el módulo al lado. */
function lockLib() {
  try { return require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'setup', 'harness', 'lock.js')); } catch { return null; }
}

/**
 * Corta lo que una corrida anterior dejó vivo, sólo si el proceso sigue siendo ese revisor (`exec -p <revisor>` en su
 * línea de comando): un pid que el sistema ya reusó para otra cosa no se toca. En Windows, el revisor anotado muere con
 * el lanzador y lo que sigue vivo es lo que él lanzó, con su número como padre: se cortan esos, con la misma prueba de
 * la línea de comando (`liveChildrenOfDeadPid`). Devuelve los cortados y los que no se pudieron mirar.
 */
function killLeftovers(pidsFile, { liveChildren = null } = {}) {
  const cut = [];
  const unchecked = [];
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(pidsFile, 'utf8')); } catch { return { cut, unchecked }; }
  for (const [advisor, info] of Object.entries((prev && prev.procs) || {})) {
    const pid = info && info.pid;
    if (!Number.isInteger(pid)) continue;
    if (!alive(pid)) {
      const read = liveChildren || (lockLib() || {}).liveChildrenOfDeadPid;
      // sin la ayuda al lado, en Windows no se sabe si quedó algo: sin mirar, y se avisa
      const left = read ? read(pid, { startedAt: info.startedAt }) : process.platform === 'win32' ? null : [];
      if (left === null) { unchecked.push(advisor); continue; }
      const own = left.filter((p) => isReviewerCommand(p.comando || '', advisor));
      for (const p of own) killTree(p.pid);
      if (own.length) cut.push(advisor);
      // uno vivo al que no se le pudo leer la línea de comando no se corta (puede no ser suyo), pero se avisa
      if (left.some((p) => !p.comando)) unchecked.push(advisor);
      continue;
    }
    const cmd = commandOf(pid);
    if (cmd === null) { unchecked.push(advisor); continue; }
    if (!isReviewerCommand(cmd, advisor)) continue;
    killTree(pid);
    cut.push(advisor);
  }
  return { cut, unchecked };
}

function validReport(report) {
  try { return fs.statSync(report).size > 0; } catch { return false; }
}

function promptFor({ advisor, contextFile, storyPath, repo, preamble, previous }) {
  return (preamble || '') +
    `context_file: ${contextFile}\n` +
    `story_path: ${storyPath}\nrepo_path: ${repo}\nphase: post-implementation\n\n` +
    `Revisá según tu procedimiento (${advisor}) lo que dice el context_file: la story y los archivos tocados. ` +
    'Devolvé el reporte con tu formato, cada hallazgo con su regla entre corchetes, y cerrá con el renglón de veredicto, ' +
    'solo, con la regla de cada hallazgo una vez por hallazgo: «Veredicto: limpio» o «Veredicto: hallazgos (SEC-C1, SEC-C1, SEC-W2) · bloquea: sí».' +
    ' Si un hallazgo ya estaba antes del cambio (el diff no lo introdujo), sumá al renglón su regla en «preexistentes (…)», una vez por ' +
    'hallazgo: va a seguimiento y no abre otra vuelta. Ante la duda, no es preexistente: «Veredicto: hallazgos (SEC-C1, SEC-W2) · bloquea: sí · preexistentes (SEC-W2)».' +
    (previous
      ? `\n\nTu reporte de la vuelta anterior está en ${previous}. Sumá al renglón los críticos de esa vuelta que confirmás `
        + 'arreglados, una vez por hallazgo, aunque hoy reportes otro con el mismo código: «Veredicto: hallazgos (SEC-C1) · bloquea: sí · '
        + 'resueltos (SEC-C1)» o «Veredicto: limpio · resueltos (SEC-C1)».'
      : '');
}

/**
 * Corre los revisores de la vuelta. `o`: { repo, story (ruta), env?, stateDir?, sessionId?, log? }.
 * Devuelve { code, launched, skipped, results, error? }: code 0 todos bien, 1 alguno falló o se cortó, 2 no se lanzó
 * nada (falta algo para lanzar).
 */
async function run(o) {
  const env = o.env || process.env;
  const say = o.log || ((l) => process.stderr.write(l + '\n'));
  const stateDir = o.stateDir || stateDirOf(os.homedir());
  const sessionId = o.sessionId || sessionIdFileKey();
  const logPath = path.join(stateDir, 'advisor-runs', `${sessionId}.jsonl`);
  const fail = (msg) => { say(`reviewers-run: ${msg}`); return { code: 2, launched: [], skipped: [], results: [], error: msg }; };

  const lines = readLines(logPath);
  const startIdx = require('./advisor-round.js').inicioDeLaRonda(lines);
  if (startIdx === -1) return fail('no hay set de esta vuelta: corré primero `pipeline.js advisors` (o `smart-reloop`) y después reviewers-run.');
  const start = lines[startIdx];
  const expected = Array.isArray(start.expected) ? start.expected.filter((a) => typeof a === 'string') : [];
  if (!expected.length) return { code: 0, launched: [], skipped: [], results: [] };

  const marker = require('./repo-attrib.js').readMarkerFile(sessionId) || {};
  const repo = path.resolve(o.repo || marker.repoPath || process.cwd());
  const storyPath = o.story ? path.resolve(o.story) : marker.storyPath;
  const storyId = marker.storyId ? String(marker.storyId) : null;
  const { resolveRunDir } = require('../pipeline.js');
  const runDir = storyId ? resolveRunDir(repo, storyId, true, storyPath || undefined) : null;
  if (!runDir) return fail('no encuentro la carpeta de la ejecución (sin marcador con la story de esta sesión).');
  const reportsDir = path.join(runDir, REPORTS_DIR);
  fs.mkdirSync(reportsDir, { recursive: true });

  // las huellas de los informes que dejó el arnés en esta ejecución: un informe sin la suya no cuenta como hecho ni como
  // vuelta anterior
  const huellas = require('./reported-criticals.js');
  const prints = huellas.reportPrints(stateDir, runDir);
  if (prints.error) say(`reviewers-run: no pude leer el registro de críticos (${prints.error}): ningún informe anterior vale, y relanzo todos los revisores sin la vuelta anterior.`);
  const delArnes = (f, nombres) => huellas.reportFileStatus({ file: f, nombres, prints }).ok;
  // lo ya hecho en esta vuelta: salida 0 con su reporte
  const done = new Set();
  const noValen = new Map();
  for (const e of lines.slice(startIdx + 1)) {
    if (!(e && e.launcher === 'pipeline' && e.exit === 0 && validReport(e.report))) continue;
    const st = huellas.reportFileStatus({ file: e.report, prints });
    if (st.ok) { done.add(e.advisor); noValen.delete(e.advisor); } else noValen.set(e.advisor, st.motivo);
  }
  for (const [a, motivo] of noValen) if (!done.has(a)) say(`reviewers-run: el informe de ${a} no vale (${motivo}): lo vuelvo a lanzar.`);
  const pending = expected.filter((a) => !done.has(a));

  // Codex marca así la terminal de una sesión con la caja de arena sin red; los `codex exec` hijos la heredan y no
  // llegan al modelo. Se dice antes de lanzar: la red la decide la persona, no el lanzador.
  if (pending.length && String(env.CODEX_SANDBOX_NETWORK_DISABLED || '') === '1') return fail(sinRed(pending));

  const codex = findCodex(env);
  if (pending.length && !codex) return fail(`no encuentro \`codex\` en el PATH: no lancé ninguno de los ${pending.length} revisores (${pending.join(', ')}).`);
  const codexHome = codexHomeOf(env);
  const sinPerfil = pending.filter((a) => !fs.existsSync(path.join(codexHome, `${a}.config.toml`)));
  if (sinPerfil.length) {
    return fail(`falta el perfil de Codex de ${sinPerfil.join(', ')} en ${codexHome} (${sinPerfil.map((a) => `${a}.config.toml`).join(', ')}); ` +
      'se despliega con `node build/generate.js --deploy`. No lancé ninguno.');
  }

  const pidsFile = path.join(runDir, PIDS_FILE);
  const { cut, unchecked } = killLeftovers(pidsFile);
  if (cut.length) say(`reviewers-run: corté lo que quedó vivo de la corrida anterior: ${cut.join(', ')}.`);
  if (unchecked.length) say(`reviewers-run: no pude mirar si siguen vivos los procesos anteriores de ${unchecked.join(', ')} (no pude leer su línea de comando): no los corté; si quedaron, cortalos a mano.`);

  const helpers = benchHelpers();
  if (helpers.missing) say(`reviewers-run: sin el examen de revisores al lado (${helpers.missing}): pedido sin preámbulo de MCP y sandbox de sólo lectura.`);
  const window = adversarialInFlight(marker) ? WINDOW_WITH_ADVERSARIAL : WINDOW;
  const timeoutMs = Number.parseInt(env.TYCON_REVIEWER_TIMEOUT_MS || '', 10) > 0 ? Number.parseInt(env.TYCON_REVIEWER_TIMEOUT_MS, 10) : DEFAULT_TIMEOUT_MS;
  const session = marker.codexSession || null;
  // con modo de trabajo: el modelo y el esfuerzo del paso «Revisores» para cada revisor (lib/step-runners.js)
  const delModo = lanzamientosDelModo({ marker, start, expected, say });
  // lo que sale sin -m (sin equivalencia, --oss o el modelo de cada máquina): el renglón que dejó `advisors` da un nivel
  // que no corre; éste lo corrige para el renglón del pedido (step-runners.js prBlock)
  const sinM = pending.filter((a) => delModo[a] && !delModo[a].codexModel).map((a) => ({ paso: 'reviewers', agente: a, herramienta: 'codex',
    nivel: null, nivel_pedido: null, modelo: null, esfuerzo_pedido: delModo[a].esfuerzo_pedido || null, esfuerzo_lanzado: delModo[a].esfuerzo_lanzado || null,
    disponible: true, lanzado_sin_modelo: true }));
  if (sinM.length) {
    const err = require('./step-runners.js').writeLaunches(runDir, sinM);
    if (err) say(`reviewers-run: no pude anotar los revisores lanzados sin -m (${err}): el pedido puede decir un nivel que no corrió.`);
  }
  const modelOf = (a) => (delModo[a] && delModo[a].codexModel) || (session && session.model) || profileModel(codexHome, a);
  const overrides = start.context_file_overrides || {};

  say(`reviewers-run: lanzo ${pending.length} revisor(es) como procesos de Codex, de a ${window} a la vez` +
    `${window === WINDOW_WITH_ADVERSARIAL ? ' (el pase adversarial está en vuelo)' : ''}: ` +
    pending.map((a) => `${a} (${modelOf(a) || 'el modelo del perfil'})`).join(', ') +
    (done.size ? `. Ya hechos en esta vuelta: ${[...done].join(', ')}` : '') + '.');

  const { recordLaunch } = require('../on-advisor-run.js');
  // El registro de críticos reportados: el lanzamiento al lanzar, y lo que dejó el revisor al cerrar su proceso, leído en
  // ese momento (después, el archivo de la carpeta de la corrida lo puede tocar cualquiera). Un registro que no se puede
  // escribir no corta la vuelta: queda dicho, y el cierre dice «no pude leer lo que reportó».
  const rc = require('./reported-criticals.js');
  const runName = path.basename(runDir);
  const anotar = (fn, que) => {
    try { return fn(); } catch (e) { say(`reviewers-run: no pude anotar ${que} en el registro de críticos (${e.message || e}).`); return null; }
  };
  const procs = {};
  // la hora del primer arranque de cada revisor: si se lo corre de nuevo, lo que vio primero es lo que menos vio
  const primerArranque = {};
  const writePids = () => {
    try { fs.writeFileSync(pidsFile, JSON.stringify({ iter: start.iter ?? null, procs }, null, 2)); } catch { /* el relanzado sólo pierde el corte */ }
  };
  const children = new Set();
  // los revisores corren en su propio grupo: un Ctrl-C de la terminal no les llega solo, se cortan acá
  const onSignal = (sig) => { for (const c of children) killTree(c.pid); process.exit(sig === 'SIGINT' ? 130 : 143); };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  const results = [];
  // Una corrida de `codex exec`: `{ exit, tail }`, con `exit` el código, 'timeout' o -1 (no arrancó). El tope y el corte del
  // árbol de procesos valen para cada corrida.
  const correr = (advisor, args) => new Promise((resolve) => {
    let tail = '';
    // Un `.cmd` sin shell no arranca en Windows (Node tira EINVAL al lanzar, no como evento): se cierra como falla con su
    // motivo, nunca rompe la corrida entera.
    let ch = null;
    let spawnError = null;
    try {
      ch = spawn(codex, args, { windowsHide: true, cwd: repo, env, stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32' });
    } catch (e) { spawnError = e; }
    if (ch) {
      children.add(ch);
      procs[advisor] = { pid: ch.pid, startedAt: new Date().toISOString() };
      if (!primerArranque[advisor]) primerArranque[advisor] = procs[advisor].startedAt;
      writePids();
      ch.stderr.on('data', (d) => { tail = (tail + d).slice(-4000); });
    }
    let timedOut = false;
    const killer = setTimeout(() => { timedOut = true; if (ch) killTree(ch.pid); }, timeoutMs);
    // `error` (no arrancó) y `close` pueden llegar los dos: se cierra una sola vez
    let finished = false;
    const fin = (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(killer);
      children.delete(ch);
      delete procs[advisor];
      writePids();
      resolve({ exit: timedOut ? 'timeout' : code, tail });
    };
    if (spawnError) {
      tail += `\nno arrancó: ${spawnError.message || spawnError}` +
        (/\.(cmd|bat)$/i.test(codex) ? ' (en Windows un .cmd no se lanza sin shell: apuntá TYCON_CODEX_BIN a codex.exe)' : '') + '\n';
      fin(-1);
    } else {
      ch.on('error', (e) => { tail += `\nno arrancó: ${(e && e.message) || e}\n`; fin(-1); });
      ch.on('close', (code) => fin(code));
    }
  });
  const motivoDe = (exit, corrio, texto) => (corrio ? (texto ? null : 'no pude leer el reporte que dejó')
    : (exit === 'timeout' ? 'se cortó por el tope de tiempo' : exit === 0 ? 'terminó sin reporte' : `salió ${exit}`));
  const leer = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

  const launchOne = async (advisor) => {
    const report = path.join(reportsDir, `${advisor}.md`);
    const retryReport = path.join(reportsDir, `${advisor}.retry.md`);
    // el reporte de la vuelta anterior, si traía críticos: se guarda aparte para que el revisor confirme cuáles quedaron
    // arreglados («resueltos (…)» en su renglón de veredicto)
    const previousReport = path.join(reportsDir, `${advisor}.vuelta-anterior.md`);
    // el reporte válido de esa vuelta: el de la segunda corrida que pidió el renglón, si lo trae, o el primero
    const fuente = [retryReport, report].find((x) => !rc.unreadableReason(leer(x)) && delArnes(x));
    // uno legible que no vale no llega al revisor como vuelta anterior: sin él no confirma arreglos, y se dice por qué
    const sinHuella = fuente ? null : [retryReport, report].find((x) => !rc.unreadableReason(leer(x)));
    let conCriticos = Boolean(fuente) && rc.extractCriticals(leer(fuente)).length > 0;
    const marca = `${previousReport}.vuelta`;
    // la marca única de esta vuelta (la hora de su arranque): el número de vuelta lo declara el agente y se puede repetir
    const vuelta = String(start.ts ?? '');
    // relanzado en la misma vuelta después de una falla: la copia que se hizo al arrancar esta vuelta sigue valiendo, y el
    // reporte de esta vuelta no la pisa
    let mismaVuelta = false;
    // la copia vale con la huella del informe del que salió: una cambiada a mano no llega al revisor
    try {
      if (Boolean(vuelta) && fs.readFileSync(marca, 'utf8') === vuelta && fs.existsSync(previousReport)) {
        const st = huellas.reportFileStatus({ file: previousReport, nombres: [`${advisor}.md`, `${advisor}.retry.md`], prints });
        mismaVuelta = st.ok;
        if (!st.ok) say(`reviewers-run: la copia de la vuelta anterior de ${advisor} no vale (${st.motivo}): corre sin ella.`);
      }
    } catch { /* no hay copia */ }
    if (!mismaVuelta && sinHuella) {
      say(`reviewers-run: el informe anterior de ${advisor} no vale (${huellas.reportFileStatus({ file: sinHuella, prints }).motivo}): `
        + 'corre sin la vuelta anterior y no va a poder confirmar arreglos.');
    }
    if (mismaVuelta) conCriticos = true;
    else if (conCriticos) {
      try { fs.copyFileSync(fuente, previousReport); fs.writeFileSync(marca, vuelta); } catch { conCriticos = false; }
    }
    for (const f of [report, retryReport]) { try { fs.rmSync(f, { force: true }); } catch { /* no estaba */ } }
    const contextFile = overrides[advisor] || start.context_file || '(sin context_file: leé la story y el diff)';
    const preamble = helpers.codexInvokePreamble ? (() => { try { return helpers.codexInvokePreamble(advisor); } catch { return ''; } })() : '';
    const sandbox = helpers.codexSandbox ? helpers.codexSandbox(advisor) : 'read-only';
    const prompt = promptFor({ advisor, contextFile, storyPath, repo, preamble, previous: conCriticos && fs.existsSync(previousReport) ? previousReport : null });
    const modo = delModo[advisor] ? delModo[advisor].args : [];
    const deSesion = modo.includes('-m') ? sinModelo(sessionArgs(session)) : sessionArgs(session);
    const argsDe = (out, p) => ['exec', '-p', advisor, '--sandbox', sandbox, '--skip-git-repo-check', ...deSesion, ...modo, '-o', out, p];
    const errLog = path.join(reportsDir, `${advisor}.stderr.log`);
    const salida = anotar(() => rc.recordLaunched({ stateDir, sessionKey: sessionId, advisor, story: storyId, run: runName, launcher: 'pipeline' }),
      `el lanzamiento de ${advisor}`);
    const iter = salida ? salida.iter : null;
    const primera = await correr(advisor, argsDe(report, prompt));
    let { exit, tail } = primera;
    let corrio = exit === 0 && validReport(report);
    let texto = corrio ? leer(report) : '';
    anotar(() => rc.recordReport({
      stateDir, sessionKey: sessionId, advisor, iter, story: storyId, run: runName, source: 'reviewers-run', text: texto, error: motivoDe(exit, corrio, texto),
      file: texto ? path.basename(report) : null,
    }), `el reporte de ${advisor}`);
    // Salió bien, con reporte y sin su renglón de veredicto: una sola corrida más sobre el mismo contexto, con su propio
    // reporte (el primero no se pisa). Un revisor que falló, se cortó o no dejó reporte no se vuelve a correr.
    let reporteFinal = report;
    if (corrio && texto && rc.unreadableReason(texto)) {
      anotar(() => rc.recordVerdictRetry({ stateDir, sessionKey: sessionId, advisor, iter, story: storyId, run: runName }), `el pedido del renglón a ${advisor}`);
      const segunda = await correr(advisor, argsDe(retryReport, `${prompt}\n\n${rc.VERDICT_REQUEST}`));
      exit = segunda.exit;
      tail = `${tail}\n--- segunda corrida (el renglón de veredicto) ---\n${segunda.tail}`.slice(-4000);
      corrio = exit === 0 && validReport(retryReport);
      texto = corrio ? leer(retryReport) : '';
      anotar(() => rc.recordReport({
        stateDir, sessionKey: sessionId, advisor, iter, story: storyId, run: runName, source: 'reviewers-run', text: texto, error: motivoDe(exit, corrio, texto),
        file: texto ? path.basename(retryReport) : null,
      }), `el segundo reporte de ${advisor}`);
      reporteFinal = retryReport;
    }
    try { fs.writeFileSync(errLog, tail); } catch { /* informativo */ }
    return cerrar({ advisor, exit, corrio, report: reporteFinal, tail, errLog });
  };

  // la línea del revisor en el registro de lanzamientos, una sola por revisor: la del resultado final
  const cerrar = ({ advisor, exit, corrio, report, tail, errLog }) => {
    // Sólo un revisor que corrió pasa por la constancia común (cuenta para la ronda, la foto y el registro de autoría).
    // El que falló queda en su propia línea, sin `advisor`: `check-count` la nombra en el rojo y nada lo da por corrido.
    let rec = { ok: true };
    // con modo, la constancia dice el esfuerzo pedido y el lanzado (`xhigh` en lugar de `max`) y el paso
    const esf = delModo[advisor] ? { esfuerzo: delModo[advisor].effort || null, esfuerzo_pedido: delModo[advisor].esfuerzo_pedido || null, esfuerzo_lanzado: delModo[advisor].esfuerzo_lanzado || null, paso: 'reviewers' } : {};
    if (corrio) rec = recordLaunch({ sessionId, cwd: repo, advisor, model: modelOf(advisor), extra: { launcher: 'pipeline', lanzado_ts: primerArranque[advisor], exit, report, ...esf } });
    else {
      try {
        fs.appendFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), event: 'launch-failed', failed_advisor: advisor,
          model: modelOf(advisor), repo, story: storyId, launcher: 'pipeline', exit, report }) + '\n');
      } catch (e) { rec = { ok: false, error: e.message }; }
    }
    const r = { advisor, exit, report, model: modelOf(advisor), ok: corrio && rec.ok !== false };
    if (rec.ok === false) say(`reviewers-run: ${advisor} terminó, pero su línea no quedó en el registro (${rec.error}): check-count no lo va a contar.`);
    else if (!r.ok) {
      say(`reviewers-run: ${advisor} ${exit === 'timeout' ? `timeout (pasó ${Math.round(timeoutMs / 1000)} s)` : exit === 0 ? 'terminó sin reporte' : `salió ${exit}`}` +
        `${OLLAMA_INALCANZABLE.test(tail) ? '; no llegó a Ollama (la caja de arena sin red, u Ollama apagado)' : ''}; lo que dijo, en ${errLog}.`);
    }
    results.push(r);
    return r;
  };

  const queue = [...pending];
  const workers = Array.from({ length: Math.min(window, queue.length) }, async () => {
    while (queue.length) await launchOne(queue.shift());
  });
  await Promise.all(workers);
  process.removeListener('SIGINT', onSignal);
  process.removeListener('SIGTERM', onSignal);
  try { fs.rmSync(pidsFile, { force: true }); } catch { /* nada que limpiar */ }

  const bad = results.filter((r) => !r.ok);
  say(`reviewers-run: ${results.length - bad.length} de ${results.length} revisores con su reporte` +
    (bad.length ? `; sin reporte válido: ${bad.map((r) => `${r.advisor} (${r.exit === 'timeout' ? 'timeout' : `exit ${r.exit}`})`).join(', ')}` : '') + '.');
  return { code: bad.length ? 1 : 0, launched: pending, skipped: [...done], results, reports_dir: reportsDir };
}

module.exports = { run, promptFor, findCodex, sessionArgs, modeArgs, adversarialInFlight, killLeftovers, WINDOW, WINDOW_WITH_ADVERSARIAL, DEFAULT_TIMEOUT_MS };
