#!/usr/bin/env node
'use strict';
// startup-notices.js — el gancho único de los avisos de arranque. Corre en UN proceso los avisos de node que la lista de
// ganchos marca `"dispatch": "startup"` (scripts/setup/hooks-list.json), en vez de un proceso de node por aviso.
//
// Por qué existe: al abrir una sesión corrían ~30 avisos a la vez, cada uno su proceso de node con sus git adentro. En
// Windows, Defender revisa cada proceso que arranca, y cada aviso tardaba de 7 a 21 s (medido en la VM el 8/12): los
// plazos de adentro (3 a 5 s) vencían porque el proceso ya llegaba tarde. Acá los avisos corren como hilos de un mismo
// proceso: arrancar un hilo no es arrancar un programa.
//
// Cómo corre cada aviso: en un hilo propio, cargado como programa principal (`require.main === module` da verdadero), con
// el evento en lo que lee de la entrada (`fs.readFileSync(0)` o `process.stdin`) y lo que escribe (`process.stdout`,
// `process.stderr`, `fs.writeSync(1|2)`, `console`) a un archivo propio, escrito en el momento: un `process.exit()` del
// aviso corta sólo su hilo y no pierde lo escrito. Cada hilo tiene su copia de `process.env`. El código de los avisos no
// cambia. Un aviso que necesita lo que un hilo no tiene (cambiar de carpeta, el proceso padre, quedarse escuchando) no se
// marca en la lista y sigue en su proceso, como antes.
//
// Los momentos:
//   · SessionStart: lanza de fondo el corredor (este mismo archivo con `--runner`), espera hasta PLAZO_MS y devuelve lo
//     que terminó. Lo que no terminó se nombra en un renglón y sale en el próximo mensaje.
//   · UserPromptSubmit: entrega lo que terminó después del arranque, una sola vez; dice lo que sigue corriendo (una vez) y
//     lo que no terminó. Sin nada pendiente de esta sesión no imprime nada.
//   · `--runner <carpeta>`: corre los avisos de a HILOS a la vez, con un tope total de TOPE_MS. Al vencer, corta lo que
//     sigue y lo anota como vencido; nunca queda colgado.
//   · `--check`, o el evento de la revisión de salud (`session_id: tycon-harness-health`): no corre ningún aviso;
//     comprueba que la lista se lee y que cada aviso existe y compila. Algo roto → sale 2 (la salud lo cuenta como falla y
//     la actualización vuelve atrás).
//
// Ningún aviso se calla: uno que falla (no carga, tira o sale distinto de 0) se dice con su error en la salida y deja su
// renglón `FAILED OPEN` en hook-errors.log, que lee hook-failures-notice.js; uno que no terminó se nombra.
//
// La lista de qué correr la escribe quien registra los ganchos: apply-hooks.js (Claude Code, con las mismas reglas de
// siempre: perfil, integraciones, plataforma) y build/deploy-codex-hooks.js (Codex), en `startup-notices.<tool>.json` de
// la carpeta del estado. Sin esa lista, corre los avisos que van siempre y nombra los que no pudo decidir.
//
// Nace prendido. Para registrar los avisos de a uno, como antes: TYCON_STARTUP_DISPATCH=0 en el entorno de la MÁQUINA,
// donde la ven todas las sesiones (en Windows, una variable de usuario; en Mac, un agente de inicio en ~/Library/LaunchAgents que corra `launchctl setenv` al entrar,
// además del perfil del shell (`launchctl setenv` solo se pierde al reiniciar); en Linux, el entorno de la sesión gráfica),
// y `node harness.js startup --force` para aplicar en el momento. El aplicador corre con el entorno de cada sesión: con la
// variable puesta sólo en el shell, una sesión abierta desde el editor no la ve y da vuelta el registro.
//
// Lo que entrega va en un solo texto por momento, y la herramienta corta cada texto de un gancho en 10.000 caracteres:
// lo juntado no pasa de TEXT_MAX, y un aviso que no entra sale entero con el próximo mensaje (el renglón lo dice).
// Cada aviso ve en `process.uptime()` el tiempo desde que arrancó él, no el corredor: así mide sus plazos como antes.
//
// Límites conocidos:
//   · el corredor vive en la carpeta de la sesión hasta que terminan los avisos (como mucho TOPE_MS). En Windows, borrar
//     esa carpeta en ese rato falla («en uso»): varios avisos leen `process.cwd()`, y un hilo no puede tener otra.
//   · bajar a una versión anterior a este gancho con la llave prendida deja el gancho registrado apuntando a un archivo
//     que no está (la versión vieja no lo conoce). Antes de bajar: TYCON_STARTUP_DISPATCH=0 y volver a aplicar los ganchos.
//     La vuelta atrás automática del actualizador no tiene este problema: restaura el registro de antes.
//   · lo que no terminó en PLAZO_MS sale con el próximo mensaje: en una sesión de un solo pedido (`claude -p`, una corrida
//     lanzada por otra) no hay próximo mensaje. Lo dice la próxima sesión que abra en la misma carpeta, con la hora en que
//     se midió (`rescue`); si en 24 horas no abre ninguna, se pierde. Los frenos no pasan por acá.
//     En Windows con Codex tampoco se rescata: no hay con qué saber si la otra sesión sigue abierta (`stillOpen`).
//   · al vencer el tope muere el hijo síncrono de un aviso; lo que ese hijo lanzó (una consola con su programa adentro)
//     sigue hasta su propio plazo, como antes con el plazo de cada aviso.
//
// Uso: node startup-notices.js [--tool claude|codex] [--check]     (el evento por la entrada, como todo gancho;
//      --check no la lee)
// Sale 0 siempre, salvo la comprobación con algo roto (2) y un caso raro: sin corredor de fondo y con un aviso trabado
// en algo que no vuelve, el gancho sale a la fuerza; lo que iba a decir sale entero con el próximo mensaje.

const fs = require('fs');
const os = require('os');
const path = require('path');

const HOOKS_DIR = __dirname;
const LIST_FILE = path.join(HOOKS_DIR, '..', 'setup', 'hooks-list.json');
const HEALTH_SESSION = 'tycon-harness-health';
// lo que espera el arranque y lo que puede durar el corredor de fondo, entero. Las variables existen para las pruebas y
// para medir en una máquina lenta; un valor que no es un número de milisegundos razonable se ignora
const msDe = (v, def, max) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n <= max ? n : def; };
const PLAZO_MS = msDe(process.env.TYCON_NOTICES_WAIT_MS, 8000, 60000);
const TOPE_MS = msDe(process.env.TYCON_NOTICES_MAX_MS, 90000, 600000);
const HILOS = 8;                      // avisos a la vez
const VIEJA_MS = 2 * 24 * 3600 * 1000; // una carpeta de corrida que nadie retiró en dos días se borra
const POLL_MS = 50;

// la casa: la del proceso es la de os.homedir(), como la usa el aplicador (en Windows de dominio, el HOME de Git Bash
// puede ser otra carpeta que USERPROFILE); un entorno armado aparte (las pruebas) trae la suya
function stateDir(env = process.env) {
  const home = env === process.env ? os.homedir() : (env.HOME || env.USERPROFILE || os.homedir());
  return require(path.join(HOOKS_DIR, '..', 'setup', 'harness', 'tycon-home.js')).stateDir(home);
}
const runsRoot = (env) => path.join(stateDir(env), 'startup-notices');
const listPath = (tool, env) => path.join(stateDir(env), `startup-notices.${tool === 'codex' ? 'codex' : 'claude'}.json`);

// En Windows un antivirus toma el archivo recién escrito y el `rename` falla un momento (EPERM, EACCES, EBUSY): se
// reintenta, como las otras escrituras del arnés. Lo que igual falla tira, y quien llama decide.
const RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const pause = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (_) { /* sin pausa */ } };
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text);
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, file); return; } catch (e) {
      if (i >= 3 || !RETRY_CODES.has(e && e.code)) { try { fs.unlinkSync(tmp); } catch (_) {} throw e; }
      pause(50 * (i + 1));
    }
  }
}
/** Borra una corrida: primero `run.json` (una carpeta sin él ya es resto), así un borrado a medias no se lee como corrida. */
function removeRun(dir) {
  // los reintentos de rmSync no esperan entre intento e intento con menos de 1 s: el bucle propio sí
  for (const [p, rec] of [[path.join(dir, 'run.json'), false], [dir, true]]) {
    let gone = false;
    for (let i = 0; i < 4 && !gone; i++) {
      try { fs.rmSync(p, { recursive: rec, force: true }); gone = true; } catch (e) {
        if (i === 3 || !RETRY_CODES.has(e && e.code) && (e && e.code) !== 'ENOTEMPTY') break;   // lo barre el próximo
        pause(100 * (i + 1));
      }
    }
    // sin poder sacar run.json, el resto se deja: una corrida sin sus entregas se leería como pendiente
    if (!gone) return;
  }
}
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; } };
const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (_) { return ''; } };

function logFailure(name, msg, env) {
  try {
    const file = path.join(stateDir(env), 'hook-errors.log');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `[${new Date().toISOString()}] handler "${name}" FAILED OPEN (gancho de arranque startup-notices.js): ${String(msg).split('\n')[0].slice(0, 300)}\n`);
  } catch (_) { /* el aviso igual sale en la respuesta */ }
}

// ── La lista ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Los avisos que la lista de ganchos marca para este gancho: `[{ name, matcher, when, windows }]`. */
function dispatchable(list) {
  return (list && Array.isArray(list.hooks) ? list.hooks : [])
    .filter((h) => h && h.event === 'SessionStart' && h.dispatch === 'startup' && typeof h.spec === 'string' && /^@tcg:[A-Za-z0-9._-]+\.js$/.test(h.spec))
    .map((h) => ({ name: h.spec.slice(5), matcher: h.matcher || '', when: h.when, windows: !(h.platforms && h.platforms.windows === false), codex: h.codex !== false }));
}

/** Escribe la lista decidida de una herramienta. `entries`: `[{ name, matcher }]`. La llaman apply-hooks y el despliegue de Codex. */
function writeList(tool, entries, { env = process.env, file = listPath(tool, env), shapes = null } = {}) {
  const clean = entries.map((e) => ({ name: e.name, matcher: e.matcher || '' }));
  // `shapes`: la forma de los grupos del registro cuando se prendió (el aplicador la usa al apagar, para que cada grupo
  // que se vació vuelva con su filtro y su orden de claves)
  const body = { tool, written_at: new Date().toISOString(), notices: clean };
  if (shapes && typeof shapes === 'object' && Object.keys(shapes).length) body.shapes = shapes;
  writeAtomic(file, JSON.stringify(body, null, 1) + '\n');
  return file;
}

/** Borra la lista de una herramienta (con el gancho apagado). */
function removeList(tool, { env = process.env, file = listPath(tool, env) } = {}) {
  try { fs.unlinkSync(file); return true; } catch (_) { return false; }
}

/**
 * Qué correr: `{ notices: [{ name, matcher }], problem }`. De la lista decidida; sin ella, los que van siempre según la
 * lista de ganchos, y `problem` nombra lo que no se pudo decidir.
 */
function loadNotices(tool, env = process.env) {
  const file = listPath(tool, env);
  const j = readJson(file);
  if (j && Array.isArray(j.notices) && j.notices.every((n) => n && validName(n.name))) {
    return { notices: j.notices.map((n) => ({ name: n.name, matcher: typeof n.matcher === 'string' ? n.matcher : '' })), problem: null };
  }
  const all = dispatchable(readJson(LIST_FILE));
  const win = process.platform === 'win32';
  const ok = all.filter((h) => h.when === 'always' && (!win || h.windows) && (tool !== 'codex' || h.codex));
  const left = all.filter((h) => !ok.includes(h) && (!win || h.windows) && (tool !== 'codex' || h.codex)).map((h) => h.name.replace(/\.js$/, ''));
  const why = fs.existsSync(file) ? `no se lee (${file})` : `no está (${file})`;
  return {
    notices: ok.map((h) => ({ name: h.name, matcher: tool === 'codex' ? '' : h.matcher })),
    problem: `la lista de avisos de arranque ${why}: corrí los que van siempre${left.length ? `; no corrieron ${left.join(', ')} (dependen de la configuración)` : ''}. Se repara al volver a aplicar los ganchos (harness.js startup --force).`,
  };
}

const NAME_RE = /^[A-Za-z0-9._-]+\.js$/;
const validName = (n) => typeof n === 'string' && NAME_RE.test(n);

const matches = (matcher, source) => !matcher || !source || matcher.split('|').map((s) => s.trim()).includes(String(source));

// ── Un aviso en un hilo ─────────────────────────────────────────────────────────────────────────────────────────────

// lo que corre adentro del hilo antes del aviso: entrada, salida y argumentos como si fuera su propio proceso
const SHIM = `
const { workerData } = require('worker_threads');
const fs = require('fs');
const Module = require('module');
const outFd = fs.openSync(workerData.out, 'a');
const errFd = fs.openSync(workerData.err, 'a');
const readFileSync = fs.readFileSync;
const writeSync = fs.writeSync;
fs.readFileSync = function (p, ...rest) {
  if (p === 0 || p === '/dev/stdin') {
    const o = rest[0];
    const enc = typeof o === 'string' ? o : (o && o.encoding);
    const b = Buffer.from(workerData.payload, 'utf8');
    return enc ? b.toString(enc) : b;
  }
  return readFileSync.call(this, p, ...rest);
};
fs.writeSync = function (fd, ...rest) { return writeSync.call(this, fd === 1 ? outFd : fd === 2 ? errFd : fd, ...rest); };
const to = (fd) => function (chunk, enc, cb) {
  try { writeSync(fd, typeof chunk === 'string' ? chunk : Buffer.from(chunk)); } catch (_) {}
  if (typeof enc === 'function') enc(); else if (typeof cb === 'function') cb();
  return true;
};
process.stdout.write = to(outFd);
process.stderr.write = to(errFd);
// la entrada como corriente: un aviso que la lee por eventos recibe el evento y su fin (un hilo sin esto no cierra nunca)
try {
  const { Readable } = require('stream');
  const input = Readable.from([Buffer.from(workerData.payload, 'utf8')]);
  Object.defineProperty(process, 'stdin', { configurable: true, enumerable: true, get: () => input });
} catch (_) {}
process.argv = [process.execPath, workerData.file];
// un hijo síncrono sin plazo (o con uno más largo que lo que queda del tope) traba el hilo: worker.terminate() no lo
// corta y el proceso no puede salir. Nace con el plazo que queda, y al vencer muere él (lo que él lanzó, como una
// consola con su programa adentro, sigue hasta su propio plazo: como antes, con el plazo de cada aviso)
try {
  const cp = require('child_process');
  for (const fn of ['spawnSync', 'execFileSync', 'execSync']) {
    const orig = cp[fn];
    if (typeof orig !== 'function') continue;
    cp[fn] = function (...args) {
      // el reloj del proceso, el mismo del tope: un salto del reloj de pared no mueve el plazo
      const left = Math.max(1, Math.round(Number(workerData.deadline - process.hrtime.bigint()) / 1e6));
      // las opciones que llegan sin valor (una función de ayuda con opciones opcionales) no esconden el lugar de las reales
      while (args.length > 1 && args[args.length - 1] == null) args.pop();   // undefined o null: «sin opciones»
      let i = -1;
      for (let k = 1; k < args.length; k++) if (args[k] && typeof args[k] === 'object' && !Array.isArray(args[k])) { i = k; break; }
      if (i < 0) { args.push({}); i = args.length - 1; }
      const o = Object.assign({}, args[i]);
      if (!(o.timeout > 0) || o.timeout > left) { o.timeout = left; o.killSignal = 'SIGKILL'; }
      args[i] = o;
      return orig.apply(this, args);
    };
  }
} catch (_) {}
// el reloj del proceso, desde que arrancó el aviso: un aviso que mide su plazo con process.uptime() lo mide desde su
// comienzo, como en su propio proceso, y no desde que arrancó el corredor
const t0 = process.hrtime.bigint();
process.uptime = () => Number(process.hrtime.bigint() - t0) / 1e9;
Module._load(workerData.file, null, true);
`;

/**
 * Corre los avisos en hilos, de a `hilos`, y llama `onDone(name, meta)` al terminar cada uno. Al vencer `topeMs` corta lo
 * que sigue. Devuelve una promesa que resuelve cuando todos tienen su `meta`, con las promesas de salida de los hilos
 * cortados (vacía si ninguno venció).
 * meta: `{ code, ms, error?, timedOut?, notStarted? }`.
 */
function runNotices(notices, { payload, outDir, hilos = HILOS, topeMs = TOPE_MS, onDone }) {
  const { Worker } = require('worker_threads');
  fs.mkdirSync(outDir, { recursive: true });
  const deadline = process.hrtime.bigint() + BigInt(topeMs) * 1000000n;
  const exits = [];   // los hilos cortados al vencer: quien llama espera que salgan antes de salir él
  return new Promise((resolve) => {
    const live = new Map();
    let next = 0;
    let finished = 0;
    let over = false;
    const done = (name, meta) => {
      if (live.has(name)) live.delete(name);
      try { onDone(name, meta); } catch (_) { /* la anotación de uno no traba a los demás */ }
      finished += 1;
      if (finished === notices.length) { clearTimeout(timer); resolve(exits); }
      else if (!over) launch();
    };
    const launch = () => {
      while (!over && live.size < hilos && next < notices.length) {
        const n = notices[next++];
        const file = path.join(HOOKS_DIR, n.name);
        const started = Date.now();
        let error = null;
        let worker;
        try {
          if (!fs.existsSync(file)) throw new Error(`no está el guion ${file}`);
          worker = new Worker(SHIM, {
            eval: true,
            workerData: { file, payload, deadline, out: path.join(outDir, `${n.name}.out`), err: path.join(outDir, `${n.name}.err`) },
            stdout: true, stderr: true,
          });
        } catch (e) { done(n.name, { code: 1, ms: 0, error: e.message }); continue; }
        // lo que algo escriba por fuera del reemplazo (la consola de un hilo armada antes) igual queda en su archivo
        worker.stdout.on('data', (d) => { try { fs.appendFileSync(path.join(outDir, `${n.name}.out`), d); } catch (_) {} });
        worker.stderr.on('data', (d) => { try { fs.appendFileSync(path.join(outDir, `${n.name}.err`), d); } catch (_) {} });
        live.set(n.name, worker);
        worker.on('error', (e) => { error = (e && e.message) || String(e); });
        worker.on('exit', (code) => {
          if (!live.has(n.name)) return;
          done(n.name, Object.assign({ code: error ? (code || 1) : code, ms: Date.now() - started }, error ? { error } : {}));
        });
      }
    };
    const timer = setTimeout(() => {
      over = true;
      for (const [name, w] of [...live]) {
        live.delete(name);
        try { exits.push(Promise.resolve(w.terminate()).catch(() => {})); } catch (_) {}
        done(name, { code: null, ms: topeMs, tope: topeMs, timedOut: true });
      }
      while (next < notices.length) done(notices[next++].name, { code: null, ms: 0, tope: topeMs, notStarted: true });
    }, topeMs);
    if (!notices.length) { clearTimeout(timer); resolve(exits); return; }
    launch();
  });
}

// ── Lo que devuelve cada aviso, junto ───────────────────────────────────────────────────────────────────────────────

/** Lee la salida de un aviso: `{ context: [], system: [] }`. Un JSON del gancho (systemMessage, additionalContext) se respeta. */
function parseOut(text) {
  const out = { context: [], system: [] };
  const t = String(text || '').trim();
  if (!t) return out;
  const tryJson = (s) => { try { const j = JSON.parse(s); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch (_) { return null; } };
  const take = (j) => {
    if (typeof j.systemMessage === 'string' && j.systemMessage.trim()) out.system.push(j.systemMessage.trim());
    const hso = j.hookSpecificOutput;
    if (hso && typeof hso.additionalContext === 'string' && hso.additionalContext.trim()) out.context.push(hso.additionalContext.trim());
    if (typeof j.additionalContext === 'string' && j.additionalContext.trim()) out.context.push(j.additionalContext.trim());
    return typeof j.systemMessage === 'string' || hso || typeof j.additionalContext === 'string';
  };
  const whole = tryJson(t);
  if (whole && take(whole)) return out;
  // renglones sueltos: los que son JSON del gancho se respetan, el resto es texto
  const plain = [];
  for (const line of t.split('\n')) {
    const j = line.trim().startsWith('{') ? tryJson(line.trim()) : null;
    if (!(j && take(j))) plain.push(line);
  }
  const p = plain.join('\n').trim();
  if (p) out.context.push(p);
  return out;
}

// Los avisos que sólo dan una lista de lo hecho: cortada en una línea no pierden nada. Los demás salen enteros, porque un
// aviso puede ser una instrucción para el agente (una regla del repo, cómo seguir) y cortada no se cumple
const LISTS = new Set(['worktree-sweep.js', 'temp-sweep.js']);

/**
 * Lo que un aviso le dice al agente. Se acorta (`brief`, de startup-audience.js) sólo si está en `LISTS` o si ya filtra lo
 * suyo con esa biblioteca y en esta sesión no lo hizo (en Codex). Lo acortado queda entero en un archivo al lado de las
 * corridas, que se borra a los dos días como ellas. Si algo falla, sale entero.
 */
function briefOf(text, name, dir) {
  try {
    const SA = require(path.join(HOOKS_DIR, '..', 'lib', 'startup-audience.js'));
    const filters = readText(path.join(HOOKS_DIR, name)).includes('startup-audience.js');
    if (filters ? SA.realSession() : !LISTS.has(name)) return text;
    const file = path.join(path.dirname(dir), `whole-${path.basename(dir)}-${name.replace(/\.js$/, '')}.txt`);
    const short = SA.brief(text, file);
    if (short.includes(file)) writeAtomic(file, `${text}\n`);
    return short;
  } catch (_) { return text; }
}

/** Lo que dejó un aviso terminado: `{ context, system, stderr, failure }`, sin anotar nada todavía. */
function readNotice(name, dir) {
  const meta = readJson(path.join(dir, 'done', `${name}.json`)) || { code: null, error: 'no dejó su resultado' };
  const label = name.replace(/\.js$/, '');
  const o = parseOut(readText(path.join(dir, 'out', `${name}.out`)));
  const r = { context: o.context.map((t) => briefOf(t, name, dir)).filter(Boolean), system: o.system, stderr: [], failure: null };
  const err = readText(path.join(dir, 'out', `${name}.err`)).trim();
  if (err) r.stderr.push(`[${label}] ${err}`);
  if (meta.timedOut || meta.notStarted) {
    const what = meta.notStarted ? 'no llegó a arrancar' : 'no terminó';
    const tope = Math.round((meta.tope || TOPE_MS) / 1000);
    r.system.push(`⚠️ aviso de arranque «${label}»: ${what} en ${tope} s (venció el tope del gancho de arranque); no sé qué iba a decir.`);
    r.failure = [label, `${what}: venció el tope de ${tope} s`];
  } else if (meta.error || (meta.code !== 0 && meta.code !== null)) {
    const first = String(meta.error || err || 'sin mensaje').split('\n').find((l) => l.trim()) || 'sin mensaje';
    r.system.push(`⚠️ aviso de arranque «${label}»: falló (salió ${meta.code === null ? '?' : meta.code}): ${first.slice(0, 300)}`);
    r.failure = [label, `salió ${meta.code}: ${first}`];
  }
  return r;
}

// La herramienta corta cada texto de un gancho (lo del modelo y lo de la persona, por separado) en 10.000 caracteres y
// deja el resto en un archivo con un adelanto. Cuando los avisos iban de a uno, cada uno tenía su tope; juntos, la suma
// no puede pasarlo: lo que no entra sale entero con el próximo mensaje.
const TEXT_MAX = 9000;
const textLength = (parts) => parts.reduce((n, t) => n + t.length + 2, 0);

/**
 * Junta lo de los avisos terminados, en orden, lo que entre en el tope de un texto. `acc` trae lo ya juntado (de otras
 * corridas o renglones propios); `reserve`, el largo de los renglones propios que van con lo del modelo. Devuelve los
 * nombres que entraron; los demás quedan para el próximo mensaje. Uno que solo ya pasa el tope sale igual, solo, en un
 * texto sin nada más: así salía cuando iba en su proceso.
 */
function collect(names, dir, env, event, acc = { context: [], system: [], stderr: [] }, reserve = 0, { log = true } = {}) {
  const taken = [];
  // lo de una sesión anterior: sin los renglones que ésta ya dijo, y con la hora en que se midió
  const label = dir.endsWith(RESCUED) ? `🕘 De una sesión anterior que no llegó a decirlo (medido el ${new Date((readJson(path.join(dir, 'run.json')) || {}).started_at).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' })}):` : '';
  for (const name of names) {
    const r = readNotice(name, dir);
    if (label) {
      const said = new Set(acc.context.concat(acc.system).flatMap((t) => t.split('\n').map((l) => l.trim())));
      for (const k of ['context', 'system']) r[k] = r[k].map((t) => t.split('\n').filter((l) => !said.has(l.trim())).join('\n').trim()).filter(Boolean).map((t) => `${label}\n${t}`);
    }
    const silent = !r.context.length && !r.system.length;
    const fits = silent || textLength(acc.context.concat(r.context)) + reserve <= TEXT_MAX && textLength(acc.system.concat(r.system)) <= TEXT_MAX;
    // uno que no entra queda para el próximo mensaje; los que siguen, si entran (los callados siempre), salen ahora
    if (!fits && (acc.context.length || acc.system.length)) continue;
    acc.context.push(...r.context);
    acc.system.push(...r.system);
    acc.stderr.push(...r.stderr);
    if (r.failure && log) logFailure(r.failure[0], `${r.failure[1]} (${event})`, env);
    taken.push(name);
  }
  return { acc, taken };
}

const LEFT_MSG = (n) => `ℹ️ ${n === 1 ? 'un aviso de arranque más sale' : `${n} avisos de arranque más salen`} con tu próximo mensaje (el texto de un gancho tiene tope).`;

// la salida, escrita en el momento: un gancho que después sale a la fuerza no la pierde
const out = (text) => { try { fs.writeSync(1, text); } catch (_) { try { process.stdout.write(text); } catch (__) { /* sin salida */ } } };

function emit(event, acc, extraContext = []) {
  // los renglones propios primero: si algo cortara el texto, lo que sigue corriendo y lo que falta se lee igual
  const context = [...extraContext, ...acc.context].filter(Boolean);
  if (acc.stderr.length) { try { process.stderr.write(acc.stderr.join('\n') + '\n'); } catch (_) {} }
  if (acc.system.length) {
    const o = { systemMessage: acc.system.join('\n\n') };
    if (context.length) o.hookSpecificOutput = { hookEventName: event, additionalContext: context.join('\n\n') };
    out(JSON.stringify(o) + '\n');
  } else if (context.length) {
    out(context.join('\n\n') + '\n');
  }
}

// ── La carpeta de una corrida ──────────────────────────────────────────────────────────────────────────────────────

const safeSession = (s) => String(s || 'sin-sesion').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
const doneNames = (dir) => { try { return fs.readdirSync(path.join(dir, 'done')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)); } catch (_) { return []; } };
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e && e.code === 'EPERM'; } };

function sweepOld(env) {
  const root = runsRoot(env);
  let dirs = [];
  try { dirs = fs.readdirSync(root); } catch (_) { return; }
  const now = Date.now();
  for (const d of dirs) {
    const p = path.join(root, d);
    try { if (now - fs.statSync(p).mtimeMs > VIEJA_MS) fs.rmSync(p, { recursive: true, force: true }); } catch (_) { /* la próxima */ }
  }
}

// ── Lo que una sesión anterior no llegó a decir ────────────────────────────────────────────────────────────────────
//
// Un aviso que se dice una vez por día se anota como dicho al escribir, antes de que alguien lo lea. Si su sesión terminó
// sin otro mensaje, la próxima lo entrega: toma la carpeta de la corrida cambiándole el nombre (la toma una sola, aunque
// abran dos juntas) y desde ahí es suya, así lo que no entra ahora sale con su próximo mensaje como cualquier otro.
const RESCUED = '-rescued';
const TAKEN = /^(.+)-(\d+)-(\d+)-\d+-rescued$/;   // quién la tomó y cuándo: sesión, proceso y hora, en el nombre, que cambia de una vez
const RESCUE_MS = 24 * 3600 * 1000;
const RESCUE_MAX = 5;   // corridas por arranque: con muchas juntas, el resto queda para el siguiente

/** Las sesiones de Claude Code que tienen proceso, por su registro; null si no se puede saber. */
function liveSessions() {
  try { return require(path.join(HOOKS_DIR, '..', 'lib', 'live-sessions.js')).procesos(require('os').homedir()).conProceso; } catch (_) { return null; }
}

/**
 * ¿Sigue abierta la sesión que juntó esta corrida? Lo dice ella con su próximo mensaje. En Mac y Linux, por el proceso que
 * lanzó su gancho: la herramienta (tras un /clear la sesión es otra, en el mismo proceso). En Windows el gancho corre detrás
 * de una consola que termina con él, así que lo dice el registro de sesiones; sin saberlo cuenta como abierta.
 */
function stillOpen(run, sessionId, { platform = process.platform, parent = process.ppid, live = liveSessions } = {}) {
  if (platform !== 'win32') return run.owner !== parent && pidAlive(run.owner);
  const ids = run.tool === 'claude' ? live() : null;
  return !ids || ids.has(sessionId);
}

/**
 * Toma las corridas que le tocan a esta sesión y suma lo suyo a `acc`; devuelve cuántos avisos no entraron. Le tocan las de
 * la misma carpeta y la misma herramienta. `machine`: si esta sesión recibe lo de la máquina (la coordinadora, o cualquiera
 * si no hay); lo que se juntó para quien lo recibe no va a otra.
 */
function rescue(payload, tool, env, machine, acc, extra) {
  if (typeof payload.cwd !== 'string') return 0;   // sin saber la carpeta de esta sesión, nada le corresponde
  const root = runsRoot(env);
  const mine = `${safeSession(payload.session_id)}-`;
  let left = 0;
  let took = 0;
  for (const d of fs.readdirSync(root)) {
    const dir = path.join(root, d);
    const has = (f) => fs.existsSync(path.join(dir, f));
    if (took >= RESCUE_MAX || d.startsWith(mine) || !has('run.json')) continue;   // sin run.json: el resto de una entregada
    const by = TAKEN.exec(d);
    // la está diciendo la sesión que la tomó: sigue abierta, o la tomó recién (dos con el mismo proceso, o sin registro)
    if (by && (Date.now() - by[3] < PLAZO_MS || stillOpen({ tool, owner: Number(by[2]) }, by[1]))) continue;
    let before = [];
    let run = null;
    let broken = false;
    try {
      run = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'));
      const from = JSON.parse(run.payload);
      const age = Math.abs(Date.now() - Date.parse(run.started_at));
      if (run.tool !== tool || !(age < RESCUE_MS) || run.machine !== false && !machine) continue;
      if (typeof from.cwd !== 'string' || path.relative(from.cwd, payload.cwd)) continue;   // de otra carpeta, o no dice de cuál
      if (stillOpen(run, from.session_id) || !has('runner.done') && age < TOPE_MS + 10000) continue;
      if (has('delivered.json')) before = JSON.parse(fs.readFileSync(path.join(dir, 'delivered.json'), 'utf8')).slice();
    } catch (e) { if (e.code) continue; broken = true; }   // con código, no se pudo abrir: otra vez será
    const to = path.join(root, `${mine}${process.ppid}-${Date.now()}-${took}${RESCUED}`);
    try { fs.renameSync(dir, to); } catch (_) { continue; }   // la tomó otra sesión
    took += 1;
    if (broken) { extra.push('⚠️ una sesión anterior dejó avisos de arranque que no se leen (archivo roto): los borré; no sé qué iban a decir.'); removeRun(to); continue; }
    const fresh = doneNames(to).filter((n) => validName(n) && !before.includes(n));
    // lo que su corredor no llegó a terminar no se sabe qué iba a decir: se nombra, no se borra callado
    const lost = run.notices.filter((n) => validName(n) && !before.includes(n) && !fresh.includes(n));
    if (lost.length) {
      const labels = lost.map((n) => n.replace(/\.js$/, ''));
      extra.push(`⚠️ avisos de arranque de una sesión anterior que no terminaron: ${labels.join(', ')}; no sé qué iban a decir.`);
      for (const l of labels) logFailure(l, 'no terminó en su sesión, y la siguiente no lo pudo decir', env);
    }
    const { taken } = collect(fresh, to, env, 'SessionStart', acc, textLength(extra) + textLength([LEFT_MSG(99)]));
    left += fresh.length - taken.length;
    if (taken.length === fresh.length) removeRun(to); else writeAtomic(path.join(to, 'delivered.json'), JSON.stringify(before.concat(taken, lost)));
  }
  return left;
}

// ── Los momentos ───────────────────────────────────────────────────────────────────────────────────────────────────

async function onStart(raw, payload, tool, env, { plazoMs = PLAZO_MS } = {}) {
  const event = 'SessionStart';
  const { notices, problem } = loadNotices(tool, env);
  const run = notices.filter((n) => matches(n.matcher, payload.source));
  const extra = problem ? [`⚠️ ${problem}`] : [];
  if (!run.length) { emit(event, { context: [], system: [], stderr: [] }, extra); return; }
  sweepOld(env);
  const dir = path.join(runsRoot(env), `${safeSession(payload.session_id)}-${process.pid}-${Date.now()}`);
  fs.mkdirSync(path.join(dir, 'done'), { recursive: true });
  let machine = null;   // no se sabe: nadie más lo entrega
  try { machine = require(path.join(HOOKS_DIR, '..', 'lib', 'startup-audience.js')).machineAudience({ sessionId: payload.session_id }).machine; } catch (_) { /* queda sin saber */ }
  writeAtomic(path.join(dir, 'run.json'), JSON.stringify({ notices: run.map((n) => n.name), payload: raw, tool, started_at: new Date().toISOString(), owner: process.ppid, machine }));
  // el corredor va de fondo y sin las tuberías del gancho: si las heredara, la herramienta esperaría a que termine
  let inline = false;
  let child = null;
  try {
    const { spawn } = require('child_process');
    child = spawn(process.execPath, [__filename, '--runner', dir], { detached: true, stdio: 'ignore', windowsHide: true, env });
    child.on('error', () => {});
    if (!child.pid) inline = true;
  } catch (_) { inline = true; }
  if (!inline) {
    child.unref();
    // el número del corredor, para saber después si sigue vivo; si no se pudo anotar, lo dice su latido
    try { writeAtomic(path.join(dir, 'runner.json'), JSON.stringify({ pid: child.pid })); } catch (e) { logFailure('startup-notices', `no pude anotar el corredor (${e.message})`, env); }
  }
  let inlineStuck = false;
  if (inline) {
    // sin corredor de fondo: los corro acá, con el plazo del arranque como tope; lo que no termina se dice
    extra.push('ℹ️ gancho de arranque: no pude lanzar el corredor de fondo; los avisos corrieron acá, con el plazo del arranque como tope.');
    // al vencer, los hijos síncronos mueren con su plazo (el reemplazo del hilo) y el gancho sale solo, con su salida
    inlineStuck = (await runner(dir, { topeMs: plazoMs, env })).stuck;
  } else {
    const t0 = process.hrtime.bigint();   // el reloj del proceso: un salto del de pared no estira la espera
    while (Number(process.hrtime.bigint() - t0) / 1e6 < plazoMs && doneNames(dir).length < run.length) await new Promise((r) => setTimeout(r, POLL_MS));
  }
  const ready = doneNames(dir);
  const names = run.map((n) => n.name).filter((n) => ready.includes(n));
  const pending = run.map((n) => n.name).filter((n) => !ready.includes(n));
  if (pending.length) extra.push(`⏳ avisos de arranque que siguen corriendo de fondo (salen con tu próximo mensaje): ${pending.map((n) => n.replace(/\.js$/, '')).join(', ')}.`);
  if (inlineStuck) {
    // trabado sin corredor, el gancho tiene que salir a la fuerza y la herramienta puede no tomar su salida: nada se anota
    // como entregado ni como falla, y los renglones propios quedan en la corrida; el próximo mensaje trae todo (repetido,
    // si la herramienta sí tomó esta salida)
    const { acc } = collect(names, dir, env, event, undefined, textLength(extra) + textLength([LEFT_MSG(99)]), { log: false });
    try { writeAtomic(path.join(dir, 'own-lines.json'), JSON.stringify(extra)); } catch (_) { /* van igual en esta salida */ }
    emit(event, acc, extra);
    hardKill();
    return;
  }
  const { acc, taken } = collect(names, dir, env, event, undefined, textLength(extra) + textLength([LEFT_MSG(99)]));
  let noted = true;
  try { writeAtomic(path.join(dir, 'delivered.json'), JSON.stringify(taken)); } catch (e) { noted = false; logFailure('startup-notices', `no pude anotar lo entregado al arrancar (${e.message}): puede repetirse con el próximo mensaje`, env); }
  let left = names.length - taken.length;
  if (!pending.length && taken.length === names.length) removeRun(dir);
  else if (!noted && !pending.length) removeRun(dir);   // sin la anotación, mejor no repetir: lo que no entró se dijo
  try { left += rescue(payload, tool, env, machine, acc, extra); } catch (e) { extra.push(`⚠️ no pude leer los avisos de arranque que dejó una sesión anterior (${e.message}).`); }
  if (left) extra.push(LEFT_MSG(left));
  emit(event, acc, extra);
}

function onPrompt(payload, env) {
  const event = 'UserPromptSubmit';
  const root = runsRoot(env);
  let dirs = [];
  try { dirs = fs.readdirSync(root).filter((d) => d.startsWith(`${safeSession(payload.session_id)}-`)); } catch (_) { return; }
  if (!dirs.length) return;
  const acc = { context: [], system: [], stderr: [] };
  const extra = [];
  let left = 0;
  for (const d of dirs) {
    const dir = path.join(root, d);
    const run = readJson(path.join(dir, 'run.json'));
    if (!run || !Array.isArray(run.notices)) { removeRun(dir); continue; }
    const startedAt = Date.parse(run.started_at) || 0;
    const delivered = readJson(path.join(dir, 'delivered.json'));
    // el arranque todavía no entregó lo suyo (sigue en su espera): lo de esta corrida lo entrega él
    // (en valor absoluto: un salto del reloj hacia atrás no la deja callada)
    if (!delivered && Math.abs(Date.now() - startedAt) < PLAZO_MS + 5000) continue;
    // los renglones del arranque que no pudo entregar (salió a la fuerza): van adelante, una vez
    if (!delivered) {
      const own = readJson(path.join(dir, 'own-lines.json'));
      if (Array.isArray(own)) extra.push(...own.filter((l) => typeof l === 'string'));
      try { fs.rmSync(path.join(dir, 'own-lines.json'), { force: true }); } catch (_) {}
    }
    // primero si el corredor terminó, después qué terminó: al revés, un aviso que termina en el medio se daría por perdido
    const runnerInfo = readJson(path.join(dir, 'runner.json'));
    // el latido del corredor (runner.alive, cada 5 s): un número de proceso que tomó otro no lo deja «corriendo» para
    // siempre, y un corredor vivo no se da por cortado por la hora (tras una suspensión sigue con su tope)
    // La hora va adentro del archivo (no la fecha del archivo: en una unidad de red la pone el servidor). Un latido viejo
    // con el proceso vivo (al despertar de una suspensión el corredor tarda unos segundos en latir) no se decide en un
    // mensaje: queda anotado, y se da por cortado si otro mensaje, 10 s después o más, lo encuentra igual
    const beat = Number(readText(path.join(dir, 'runner.alive')).trim()) || 0;
    const beatOld = Date.now() - (beat || startedAt) > 30000;
    const suspectFile = path.join(dir, 'runner.suspect');
    let stale = false;
    if (beatOld) {
      // la sospecha guarda el latido que se vio: se confirma sólo si 10 s después el latido es el mismo
      const [since, seen] = readText(suspectFile).trim().split(' ').map(Number);
      if (since && seen === beat && Date.now() - since >= 10000) stale = true;
      else if (!since || seen !== beat) { try { fs.writeFileSync(suspectFile, `${Date.now()} ${beat}`); } catch (_) {} }
    } else { try { fs.rmSync(suspectFile, { force: true }); } catch (_) {} }
    const runnerGone = fs.existsSync(path.join(dir, 'runner.done'))
      || (runnerInfo ? !pidAlive(runnerInfo.pid) || stale : stale);
    const ready = doneNames(dir);
    const names = run.notices.filter(validName);
    const bad = run.notices.filter((n) => !validName(n));
    const nowDelivered = (delivered || []).concat(bad);
    if (bad.length) acc.system.push(`⚠️ la ejecución de avisos de arranque nombra avisos que no valen (${bad.map((n) => JSON.stringify(n)).join(', ')}): no se entregan.`);
    const fresh = names.filter((n) => ready.includes(n) && !nowDelivered.includes(n));
    const pending = names.filter((n) => !ready.includes(n) && !nowDelivered.includes(n));   // lo ya nombrado no se repite
    if (pending.length && runnerGone) {
      const labels = pending.map((n) => n.replace(/\.js$/, ''));
      acc.system.push(`⚠️ avisos de arranque que no terminaron (el corredor de fondo se cortó antes): ${labels.join(', ')}; no sé qué iban a decir.`);
      for (const l of labels) logFailure(l, 'el corredor de fondo se cortó antes de que terminara', env);
      nowDelivered.push(...pending);
    } else if (pending.length && !fs.existsSync(path.join(dir, 'told.json'))) {
      extra.push(`⏳ avisos de arranque que todavía corren de fondo: ${pending.map((n) => n.replace(/\.js$/, '')).join(', ')} (salen cuando terminen, con un próximo mensaje).`);
      try { writeAtomic(path.join(dir, 'told.json'), '[]'); } catch (_) {}
    }
    const { taken } = collect(fresh, dir, env, event, acc, textLength(extra) + textLength([LEFT_MSG(99)]));
    left += fresh.length - taken.length;
    nowDelivered.push(...taken);
    // lo entregado se anota primero: un borrado que no se pudo no repite avisos en el mensaje siguiente
    try { writeAtomic(path.join(dir, 'delivered.json'), JSON.stringify(nowDelivered)); } catch (_) {}
    if (run.notices.every((n) => nowDelivered.includes(n))) removeRun(dir);
  }
  if (left) extra.push(LEFT_MSG(left));
  emit(event, acc, extra);
}

async function runner(dir, { topeMs = TOPE_MS, env = process.env } = {}) {
  const run = readJson(path.join(dir, 'run.json'));
  if (!run || !Array.isArray(run.notices)) return { timedOut: false, stuck: false };
  const beat = () => { try { fs.writeFileSync(path.join(dir, 'runner.alive'), String(Date.now())); } catch (_) { /* la entrega mira también el proceso */ } };
  beat();
  const beating = setInterval(beat, 5000);
  beating.unref();
  let timedOut = false;
  // sólo nombres de guion de la carpeta de los ganchos: lo demás no se carga (lo dice la entrega)
  const notices = run.notices.filter(validName).map((name) => ({ name }));
  let exits = [];
  try {
    exits = await runNotices(notices, {
      payload: run.payload || '{}',
      outDir: path.join(dir, 'out'),
      topeMs,
      onDone: (name, meta) => {
        if (meta.timedOut || meta.notStarted) timedOut = true;
        try { writeAtomic(path.join(dir, 'done', `${name}.json`), JSON.stringify(meta)); } catch (e) {
          logFailure(name.replace(/\.js$/, ''), `terminó, pero no pude anotar su resultado (${e.message})`, env);
        }
      },
    });
  } catch (e) {
    for (const n of notices) {
      if (!fs.existsSync(path.join(dir, 'done', `${n.name}.json`))) {
        try { writeAtomic(path.join(dir, 'done', `${n.name}.json`), JSON.stringify({ code: 1, ms: 0, error: `el corredor falló: ${e && e.message}` })); } catch (_) {}
      }
    }
  }
  clearInterval(beating);
  try { writeAtomic(path.join(dir, 'runner.done'), new Date().toISOString()); } catch (_) {}
  void env;
  // los hilos cortados salen en cuanto mueren sus hijos con plazo; uno que no sale en 3 s está trabado en otra cosa
  // (una lectura que no vuelve): con él, `process.exit` no termina nunca
  let stuck = false;
  if (Array.isArray(exits) && exits.length) {
    stuck = !(await Promise.race([Promise.all(exits).then(() => true), new Promise((r) => { const t = setTimeout(() => r(false), 3000); t.unref(); })]));
  }
  return { timedOut, stuck };
}

/** La comprobación de la salud: `{ ok, problems }`. No corre ningún aviso. */
function check(tool, env = process.env) {
  const problems = [];
  const vm = require('vm');
  const Module = require('module');
  const file = listPath(tool, env);
  const j = readJson(file);
  if (!j || !Array.isArray(j.notices)) problems.push(`la lista de avisos de arranque ${fs.existsSync(file) ? 'no se lee' : 'no está'}: ${file}`);
  const names = j && Array.isArray(j.notices) ? j.notices.map((n) => n && n.name) : [];
  for (const name of names) {
    if (!validName(name)) { problems.push(`un aviso con un nombre que no vale: ${JSON.stringify(name)}`); continue; }
    const p = path.join(HOOKS_DIR, name);
    let src;
    try { src = fs.readFileSync(p, 'utf8'); } catch (e) { problems.push(`${name}: no está (${e.code || e.message})`); continue; }
    try { new vm.Script(Module.wrap(src.replace(/^#!.*/, '')), { filename: p }); } catch (e) { problems.push(`${name}: no compila (${e.message})`); }
  }
  return { ok: problems.length === 0, problems, file };
}

/**
 * Último recurso (del corredor, o del gancho sin corredor): salir aunque algo quede trabado. Los hijos síncronos de los avisos nacen con el plazo del
 * tope (el reemplazo de child_process en el hilo), así que al vencer ya no hay nada que esperar; esto cubre lo que no se
 * previó. Mata sólo al corredor: lo que los avisos dejaron de fondo (la oficina, una puesta al día) sigue vivo, como
 * cuando cada aviso iba en su proceso.
 */
function hardKill() {
  try { process.kill(process.pid, 'SIGKILL'); } catch (_) { process.exit(0); }
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const tool = argv.includes('--tool') && argv[argv.indexOf('--tool') + 1] === 'codex' ? 'codex' : 'claude';
  if (argv[0] === '--runner') {
    const dir = argv[1];
    // el tope del corredor, aunque algo se trabe: nunca queda un proceso colgado
    // process.exit espera a un hilo trabado en un hijo síncrono (spawnSync sin plazo): al vencer, la salida es a la fuerza
    const killer = setTimeout(() => { try { writeAtomic(path.join(dir, 'runner.done'), 'tope'); } catch (_) {} hardKill(); }, TOPE_MS + 5000);
    killer.unref();
    const r = await runner(dir, { env });
    if (r.stuck) hardKill();   // un hilo trabado: process.exit lo esperaría para siempre
    process.exit(0);
  }
  const doCheck = () => {
    const r = check(tool, env);
    if (!r.ok) { process.stderr.write(`startup-notices: ${r.problems.join(' · ')}\n`); process.exitCode = 2; }
  };
  // `--check` no lee la entrada: corrido a mano desde una consola, la lectura esperaría a la persona (visita del 9/12)
  if (argv.includes('--check')) return doCheck();
  let raw = '';
  // sin la marca de orden de bytes: la entrada se guarda y se vuelve a leer, y con ella no es un JSON
  try { raw = fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, ''); } catch (_) { raw = ''; }
  let payload = {};
  try { payload = JSON.parse(raw || '{}') || {}; } catch (_) { payload = {}; }
  if (payload.session_id === HEALTH_SESSION) return doCheck();
  // sin el nombre del evento (una herramienta que no lo manda): el mensaje de la persona trae `prompt`, el arranque
  // `source`. Una entrada que no dice ninguno (vacía, ilegible) no se adivina: correr todo otra vez en un mensaje sería peor
  const event = payload.hook_event_name || (typeof payload.prompt === 'string' ? 'UserPromptSubmit' : typeof payload.source === 'string' ? 'SessionStart' : null);
  if (!event) {
    const why = `una entrada sin evento (${raw.trim() ? 'ilegible' : 'vacía'})`;
    logFailure('startup-notices', `${why}: no corrí nada`, env);
    out(JSON.stringify({ systemMessage: `⚠️ el gancho de los avisos de arranque recibió ${why}: no corrió los avisos. Si es al abrir la sesión, abrila de nuevo; si se repite, TYCON_STARTUP_DISPATCH=0 y node harness.js startup --force.` }) + '\n');
    return;
  }
  if (event === 'UserPromptSubmit') return onPrompt(payload, env);
  if (event === 'SessionStart') return onStart(raw || '{}', payload, tool, env);
}

if (require.main === module) {
  main().catch((e) => {
    // el gancho mismo falló: se dice, nunca se calla
    logFailure('startup-notices', e && (e.stack || e.message), process.env);
    try { out(JSON.stringify({ systemMessage: `⚠️ el gancho de los avisos de arranque falló (${e && e.message}): los avisos de esta sesión no corrieron. Para volver a registrarlos de a uno: TYCON_STARTUP_DISPATCH=0 y node harness.js startup --force.` }) + '\n'); } catch (_) {}
    process.exitCode = 0;
  });
}

module.exports = { dispatchable, writeList, removeList, loadNotices, listPath, runsRoot, parseOut, runNotices, check, matches, stillOpen, main, PLAZO_MS, TOPE_MS, HILOS };
