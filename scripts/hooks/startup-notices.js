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
// Uso: node startup-notices.js [--tool claude|codex] [--check]     (el evento por la entrada, como todo gancho)
// Sale 0 siempre, salvo la comprobación con algo roto (2).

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

function stateDir(env = process.env) {
  const home = env.HOME || env.USERPROFILE || os.homedir();
  try { return require(path.join(HOOKS_DIR, '..', 'setup', 'harness', 'tycon-home.js')).stateDir(home); }
  catch (_) { return path.join(home, '.claude', '.tycon-pipeline'); }
}
const runsRoot = (env) => path.join(stateDir(env), 'startup-notices');
const listPath = (tool, env) => path.join(stateDir(env), `startup-notices.${tool === 'codex' ? 'codex' : 'claude'}.json`);

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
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
function writeList(tool, entries, { env = process.env, file = listPath(tool, env) } = {}) {
  const clean = entries.map((e) => ({ name: e.name, matcher: e.matcher || '' }));
  writeAtomic(file, JSON.stringify({ tool, written_at: new Date().toISOString(), notices: clean }, null, 1) + '\n');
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
  if (j && Array.isArray(j.notices) && j.notices.every((n) => n && typeof n.name === 'string' && /^[A-Za-z0-9._-]+\.js$/.test(n.name))) {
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
Module._load(workerData.file, null, true);
`;

/**
 * Corre los avisos en hilos, de a `hilos`, y llama `onDone(name, meta)` al terminar cada uno. Al vencer `topeMs` corta lo
 * que sigue. Devuelve una promesa que resuelve cuando todos tienen su `meta`.
 * meta: `{ code, ms, error?, timedOut?, notStarted? }`.
 */
function runNotices(notices, { payload, outDir, hilos = HILOS, topeMs = TOPE_MS, onDone }) {
  const { Worker } = require('worker_threads');
  fs.mkdirSync(outDir, { recursive: true });
  return new Promise((resolve) => {
    const live = new Map();
    let next = 0;
    let finished = 0;
    let over = false;
    const done = (name, meta) => {
      if (live.has(name)) live.delete(name);
      try { onDone(name, meta); } catch (_) { /* la anotación de uno no traba a los demás */ }
      finished += 1;
      if (finished === notices.length) { clearTimeout(timer); resolve(); }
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
            workerData: { file, payload, out: path.join(outDir, `${n.name}.out`), err: path.join(outDir, `${n.name}.err`) },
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
        try { w.terminate(); } catch (_) {}
        done(name, { code: null, ms: topeMs, tope: topeMs, timedOut: true });
      }
      while (next < notices.length) done(notices[next++].name, { code: null, ms: 0, tope: topeMs, notStarted: true });
    }, topeMs);
    if (!notices.length) { clearTimeout(timer); resolve(); return; }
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

/** Junta lo de cada aviso terminado: `{ context: [], system: [] }`, y anota las fallas. */
function collect(names, dir, env, event) {
  const acc = { context: [], system: [], stderr: [] };
  for (const name of names) {
    const meta = readJson(path.join(dir, 'done', `${name}.json`)) || { code: null, error: 'no dejó su resultado' };
    const label = name.replace(/\.js$/, '');
    const o = parseOut(readText(path.join(dir, 'out', `${name}.out`)));
    acc.context.push(...o.context);
    acc.system.push(...o.system);
    const err = readText(path.join(dir, 'out', `${name}.err`)).trim();
    if (err) acc.stderr.push(`[${label}] ${err}`);
    if (meta.timedOut || meta.notStarted) {
      const what = meta.notStarted ? 'no llegó a arrancar' : 'no terminó';
      const tope = Math.round((meta.tope || TOPE_MS) / 1000);
      acc.system.push(`⚠️ aviso de arranque «${label}»: ${what} en ${tope} s (venció el tope del gancho de arranque); no sé qué iba a decir.`);
      logFailure(label, `${what}: venció el tope de ${tope} s (${event})`, env);
    } else if (meta.error || (meta.code !== 0 && meta.code !== null)) {
      const first = String(meta.error || err || 'sin mensaje').split('\n').find((l) => l.trim()) || 'sin mensaje';
      acc.system.push(`⚠️ aviso de arranque «${label}»: falló (salió ${meta.code === null ? '?' : meta.code}): ${first.slice(0, 300)}`);
      logFailure(label, `salió ${meta.code}: ${first}`, env);
    }
  }
  return acc;
}

function emit(event, acc, extraContext = []) {
  const context = [...acc.context, ...extraContext].filter(Boolean);
  if (acc.stderr.length) { try { process.stderr.write(acc.stderr.join('\n') + '\n'); } catch (_) {} }
  if (acc.system.length) {
    const o = { systemMessage: acc.system.join('\n\n') };
    if (context.length) o.hookSpecificOutput = { hookEventName: event, additionalContext: context.join('\n\n') };
    process.stdout.write(JSON.stringify(o) + '\n');
  } else if (context.length) {
    process.stdout.write(context.join('\n\n') + '\n');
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
  writeAtomic(path.join(dir, 'run.json'), JSON.stringify({ notices: run.map((n) => n.name), payload: raw, tool, started_at: new Date().toISOString() }));
  // el corredor va de fondo y sin las tuberías del gancho: si las heredara, la herramienta esperaría a que termine
  let inline = false;
  try {
    const { spawn } = require('child_process');
    const child = spawn(process.execPath, [__filename, '--runner', dir], { detached: true, stdio: 'ignore', windowsHide: true, env });
    child.on('error', () => {});
    if (!child.pid) inline = true;
    else { writeAtomic(path.join(dir, 'runner.json'), JSON.stringify({ pid: child.pid })); child.unref(); }
  } catch (_) { inline = true; }
  if (inline) {
    // sin corredor de fondo: los corro acá, con el plazo del arranque como tope; lo que no termina se dice
    extra.push('ℹ️ gancho de arranque: no pude lanzar el corredor de fondo; los avisos corrieron acá, con el plazo del arranque como tope.');
    await runner(dir, { topeMs: plazoMs, env });
  } else {
    const t0 = Date.now();
    while (Date.now() - t0 < plazoMs && doneNames(dir).length < run.length) await new Promise((r) => setTimeout(r, POLL_MS));
  }
  const ready = doneNames(dir);
  const names = run.map((n) => n.name).filter((n) => ready.includes(n));
  writeAtomic(path.join(dir, 'delivered.json'), JSON.stringify(names));
  const pending = run.map((n) => n.name).filter((n) => !ready.includes(n));
  if (pending.length) extra.push(`⏳ avisos de arranque que siguen corriendo de fondo (salen con tu próximo mensaje): ${pending.map((n) => n.replace(/\.js$/, '')).join(', ')}.`);
  const acc = collect(names, dir, env, event);
  if (!pending.length) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} }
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
  for (const d of dirs) {
    const dir = path.join(root, d);
    const run = readJson(path.join(dir, 'run.json'));
    if (!run || !Array.isArray(run.notices)) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} continue; }
    const delivered = readJson(path.join(dir, 'delivered.json')) || [];
    const ready = doneNames(dir);
    const fresh = run.notices.filter((n) => ready.includes(n) && !delivered.includes(n));
    const pending = run.notices.filter((n) => !ready.includes(n));
    const r = collect(fresh, dir, env, event);
    acc.context.push(...r.context); acc.system.push(...r.system); acc.stderr.push(...r.stderr);
    const nowDelivered = delivered.concat(fresh);
    const runnerInfo = readJson(path.join(dir, 'runner.json'));
    const runnerGone = fs.existsSync(path.join(dir, 'runner.done')) || !(runnerInfo && pidAlive(runnerInfo.pid));
    if (pending.length && runnerGone) {
      const labels = pending.map((n) => n.replace(/\.js$/, ''));
      acc.system.push(`⚠️ avisos de arranque que no terminaron (el corredor de fondo se cortó antes): ${labels.join(', ')}; no sé qué iban a decir.`);
      for (const l of labels) logFailure(l, 'el corredor de fondo se cortó antes de que terminara', env);
      nowDelivered.push(...pending);
    } else if (pending.length && !fs.existsSync(path.join(dir, 'told.json'))) {
      extra.push(`⏳ avisos de arranque que todavía corren de fondo: ${pending.map((n) => n.replace(/\.js$/, '')).join(', ')} (salen cuando terminen, con un próximo mensaje).`);
      try { writeAtomic(path.join(dir, 'told.json'), '[]'); } catch (_) {}
    }
    if (run.notices.every((n) => nowDelivered.includes(n))) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} }
    else { try { writeAtomic(path.join(dir, 'delivered.json'), JSON.stringify(nowDelivered)); } catch (_) {} }
  }
  emit(event, acc, extra);
}

async function runner(dir, { topeMs = TOPE_MS, env = process.env } = {}) {
  const run = readJson(path.join(dir, 'run.json'));
  if (!run || !Array.isArray(run.notices)) return;
  const notices = run.notices.map((name) => ({ name }));
  try {
    await runNotices(notices, {
      payload: run.payload || '{}',
      outDir: path.join(dir, 'out'),
      topeMs,
      onDone: (name, meta) => writeAtomic(path.join(dir, 'done', `${name}.json`), JSON.stringify(meta)),
    });
  } catch (e) {
    for (const n of notices) {
      if (!fs.existsSync(path.join(dir, 'done', `${n.name}.json`))) {
        try { writeAtomic(path.join(dir, 'done', `${n.name}.json`), JSON.stringify({ code: 1, ms: 0, error: `el corredor falló: ${e && e.message}` })); } catch (_) {}
      }
    }
  }
  try { writeAtomic(path.join(dir, 'runner.done'), new Date().toISOString()); } catch (_) {}
  void env;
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
    if (typeof name !== 'string' || !/^[A-Za-z0-9._-]+\.js$/.test(name)) { problems.push(`un aviso con un nombre que no vale: ${JSON.stringify(name)}`); continue; }
    const p = path.join(HOOKS_DIR, name);
    let src;
    try { src = fs.readFileSync(p, 'utf8'); } catch (e) { problems.push(`${name}: no está (${e.code || e.message})`); continue; }
    try { new vm.Script(Module.wrap(src.replace(/^#!.*/, '')), { filename: p }); } catch (e) { problems.push(`${name}: no compila (${e.message})`); }
  }
  return { ok: problems.length === 0, problems, file };
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const tool = argv.includes('--tool') && argv[argv.indexOf('--tool') + 1] === 'codex' ? 'codex' : 'claude';
  if (argv[0] === '--runner') {
    const dir = argv[1];
    // el tope del corredor, aunque algo se trabe: nunca queda un proceso colgado
    const killer = setTimeout(() => { try { writeAtomic(path.join(dir, 'runner.done'), 'tope'); } catch (_) {} process.exit(0); }, TOPE_MS + 5000);
    killer.unref();
    await runner(dir, { env });
    process.exit(0);
  }
  let raw = '';
  try { raw = fs.readFileSync(0, 'utf8'); } catch (_) { raw = ''; }
  let payload = {};
  try { payload = JSON.parse(raw.replace(/^﻿/, '') || '{}') || {}; } catch (_) { payload = {}; }
  if (argv.includes('--check') || payload.session_id === HEALTH_SESSION) {
    const r = check(tool, env);
    if (!r.ok) { process.stderr.write(`startup-notices: ${r.problems.join(' · ')}\n`); process.exitCode = 2; }
    return;
  }
  // sin el nombre del evento (una herramienta que no lo manda), el mensaje de la persona trae `prompt`
  const event = payload.hook_event_name || (typeof payload.prompt === 'string' ? 'UserPromptSubmit' : 'SessionStart');
  if (event === 'UserPromptSubmit') return onPrompt(payload, env);
  if (event === 'SessionStart') return onStart(raw || '{}', payload, tool, env);
}

if (require.main === module) {
  main().catch((e) => {
    // el gancho mismo falló: se dice, nunca se calla
    logFailure('startup-notices', e && (e.stack || e.message), process.env);
    try { process.stdout.write(JSON.stringify({ systemMessage: `⚠️ el gancho de los avisos de arranque falló (${e && e.message}): los avisos de esta sesión no corrieron. Para volver a registrarlos de a uno: TYCON_STARTUP_DISPATCH=0 y node harness.js startup --force.` }) + '\n'); } catch (_) {}
    process.exitCode = 0;
  });
}

module.exports = { dispatchable, writeList, removeList, loadNotices, listPath, runsRoot, parseOut, runNotices, check, matches, main, PLAZO_MS, TOPE_MS, HILOS };
