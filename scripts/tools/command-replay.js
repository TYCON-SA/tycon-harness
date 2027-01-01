#!/usr/bin/env node
/**
 * command-replay.js — pasa cada comando de un corpus real por la decisión del freno de hoy y por la del freno nuevo,
 * sin ejecutar ningún comando, y dice dónde deciden distinto.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * Varios frenos van a pasar a un lector común de comandos. Un freno pasa a decidir con el lector nuevo sólo si no decide
 * peor que hoy en ningún comando real. Las pruebas de cada freno cubren los casos que alguien pensó; el corpus
 * (command-corpus.js) trae los que de verdad se corrieron en la máquina. Esto los compara uno por uno.
 *
 * ── QUÉ HACE ─────────────────────────────────────────────────────────────────────────────────────────────────────
 * Lee el corpus y le pregunta a los dos frenos por cada comando distinto. Cada freno se da de una de dos formas:
 *   module:<archivo.js>  un módulo que exporta `decide(command, { cwd })` (puede ser asíncrona) y, si quiere, `name`.
 *                        Devuelve 'pasa', 'pregunta' o 'frena' (o allow, ask, deny), o `{ verdict, rule }`. Es la forma
 *                        de comparar el lector de hoy con el nuevo adentro de un mismo freno.
 *   hook:<guion>         el guion de un freno de consola que sólo decide (los que consulta why-blocked.js check): recibe
 *                        el evento que la herramienta le pasa antes de un comando, como al correr de verdad. Corre en una
 *                        casa de juguete (una carpeta temporal como HOME, sin las variables de la sesión) que se borra al
 *                        terminar y que sabe dónde está instalado el arnés, como la de why-blocked.js check. Un gancho que además hace trabajo (correr controles al commitear, exportar memoria) no
 *                        se acepta: al ver un commit lo ejecutaría.
 *   deciders:<raíz>      los frenos que sólo deciden, todos, cada uno suelto como hook: (la raíz es la de un clon del
 *                        arnés: de ahí salen sus archivos, por la lista de ganchos). Frena si alguno frena, pregunta si
 *                        alguno pregunta; si uno no pudo decidir, el comando queda «sin decidir» con su nombre.
 *   group:<raíz>         la entrada única de los frenos de consola (scripts/hooks/pre-bash.js) con esos mismos frenos,
 *                        como la escribe el instalador. Con deciders: del otro lado, dice si el grupo decide lo mismo que
 *                        los frenos sueltos.
 * Informa tres grupos: el nuevo frena donde el de hoy no; el nuevo deja pasar donde el de hoy frenaba; los dos igual.
 * «Pregunta» cuenta entre «pasa» y «frena». Si uno de los dos no pudo decidir (un error, un plazo vencido), el comando
 * va aparte: no se lo cuenta como igual. Cada diferencia sale con su comando, tapado lo que parezca un secreto (los
 * valores de los secretos de esta máquina, las claves con forma de proveedor, lo que sigue a un nombre de credencial,
 * el usuario y la clave de una dirección), y con lo que dijo el freno que frenó o preguntó (sus primeras líneas, tapadas
 * igual): una diferencia sin su motivo no se puede investigar. Cada diferencia se pregunta otra vez antes de contarla:
 * si uno de los dos cambia de respuesta, va aparte («no se repiten»), con las dos respuestas.
 * Cada comando se pregunta en su carpeta. Si era una copia de trabajo que ya se borró, en la misma carpeta del repo
 * vivo; si no hay una así, va aparte («no medidos»): en otra carpeta sus rutas relativas caen en otro lado.
 *
 * 🔴 NO EJECUTA NINGÚN COMANDO DEL CORPUS. Sólo pregunta a los frenos qué harían.
 *
 * Uso:
 *   node scripts/tools/command-replay.js --old <freno> --new <freno> [--corpus <archivo>]... [--show N|all] [--limit N]
 *                                        [--jobs N] [--timeout S] [--open-run] [--json]
 *     --corpus  el corpus (por omisión, el que deja command-corpus.js en la carpeta del estado). Repetido, repite cada
 *               conjunto en la misma ejecución, con un solo turno, y da un informe por conjunto (con --json, `{ sets }`):
 *               los conjuntos repetidos de a uno volvían a la fila del turno entre uno y otro
 *     --show    cuántos comandos mostrar por grupo (20 por omisión; all, todos)
 *     --limit   repetir sólo los primeros N comandos del corpus (para una prueba rápida; con varios, de cada uno)
 *     --jobs    cuántos frenos a la vez: el tope es la mitad de los núcleos (mínimo 1), como el de las pruebas, y esta
 *               opción sólo lo baja (un número más alto queda en el tope, y se dice)
 *     --timeout cuántos segundos espera la respuesta de un freno a un comando (20 por omisión); vencido, «sin decidir»
 *     --open-run  pregunta con una ejecución del pipeline abierta en el repo de cada comando. Sin ella se pregunta como en
 *               una sesión sin ejecución, y lo que un freno sólo mira durante una (borrar o deshacer código, tocar un
 *               manifiesto, escribir a una ruta armada) da «pasa» de los dos lados: un cambio que lo rompe no se ve. Un
 *               cambio en el freno de escrituras se repite de las dos formas. No va con module:, que no ve esa ejecución
 * Un freno que se rompe (sale con otro código que 0 o 2 sin decidir) o que no contesta a tiempo va a «sin decidir»: una
 * comparación que no comparó no sale verde. El freno de publicación, en hook:, mira los remotos reales de cada empuje
 * del corpus (no empuja nada): es lento.
 * Es una ejecución pesada: cada comando arranca dos frenos, y el corpus entero tarda minutos. En una máquina con
 * coordinadora pide el turno de tarea pesada (scripts/tools/heavy-turn.js) antes de arrancar y lo suelta al terminar,
 * también si falla; sin turno no repite nada, dice quién lo tiene y sale 77. Sin coordinadora corre como siempre. Mientras
 * corre dice cuánto lleva (hecho / total) por la salida de errores, cada décima parte del corpus.
 * Salida (con varios conjuntos, la peor): 0 deciden igual en todo · 1 hay diferencias o comandos sin decidir o sin medir · 2 no pude (uso, corpus vacío, freno) ·
 * 77 no hubo turno de tarea pesada.
 * Red: scripts/tests/command-replay.test.js.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const CORPUS = require(path.join(ROOT, 'scripts', 'tools', 'command-corpus.js'));
const WHY = require(path.join(ROOT, 'scripts', 'tools', 'why-blocked.js'));
const KS = require(path.join(ROOT, 'scripts', 'lib', 'known-secrets.js'));
const { redactShapes } = require(path.join(ROOT, 'scripts', 'lib', 'provider-secret-shapes.js'));
const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));

// la sesión con la que se le pregunta a cada freno
const SESSION = 'command-replay';
const DECIDE_TIMEOUT_MS = 20000;
const OUTPUT_MAX = 256 * 1024;
const DEFAULT_SHOW = 20;
const BUSY_EXIT = 77;
const COMMAND_MAX = 300;
const HIDDEN = KS.COVERED;
const RANK = { pasa: 0, pregunta: 1, frena: 2 };
const SYNONYMS = { allow: 'pasa', ask: 'pregunta', deny: 'frena', block: 'frena' };
// del motivo de un freno se guardan sus primeras líneas, cortadas
const SAID_LINES = 3;
const SAID_MAX = 300;

function usage(msg) {
  if (msg) process.stderr.write(`command-replay.js: ${msg}\n`);
  process.stderr.write('uso: command-replay.js --old <module:archivo.js|hook:guion|deciders:raíz|group:raíz> --new <…> [--corpus <archivo>]... [--show N|all] [--limit N] [--jobs N] [--timeout S] [--open-run] [--json]\n');
  return 2;
}

function parseArgs(argv) {
  const o = {};
  const withValue = ['--old', '--new', '--corpus', '--show', '--limit', '--jobs', '--timeout'];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (withValue.includes(a)) {
      if (i + 1 >= argv.length) return { error: `${a} necesita un valor` };
      // --corpus se repite: cada uno es un conjunto más de la misma ejecución
      if (a === '--corpus') (o.corpora = o.corpora || []).push(argv[++i]);
      else o[a.slice(2)] = argv[++i];
    } else if (a === '--json') o.json = true;
    else if (a === '--open-run') o.openRun = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else return { error: `no entiendo «${a}»` };
  }
  return o;
}

// ── tapar secretos ────────────────────────────────────────────────────────────────────────────────────────────────

// los nombres que anuncian una credencial, al final del nombre: `DB_PASS`, `AZURE_PAT`, `client_secret`, `Cookie`…
const CREDENTIAL_NAMES = '(?:[A-Za-z_][\\w-]*?)?(?:token|password|passwd|pass|pwd|secret|pat|apikey|api_key|api-key|key|sig|signature|credentials?|cookie|authorization|auth)';
// lo que sigue a un nombre de credencial: `PASSWORD=…`, `export AZURE_PAT=…`, `"token": "…"`, `Cookie: session=…`
const NAMED = new RegExp(`(["']?)\\b(${CREDENTIAL_NAMES})\\1(\\s*[=:]\\s*)('[^']*'|"[^"]*"|[^\\s&'";|]+)`, 'gi');
// lo mismo adentro de un JSON con las comillas escapadas: `-d "{\"password\":\"…\"}"`
const NAMED_ESCAPED = new RegExp(`(\\\\["'])(${CREDENTIAL_NAMES})\\1(\\s*:\\s*)(\\\\["'])(?:(?!\\4).)*\\4`, 'gi');
// un parámetro de una dirección que es una clave de un solo uso: `?code=…`
const URL_CODE = /([?&](?:code|state)=)[^\s&'"#]+/gi;
// una opción que lleva la clave como valor: `--password x`, `--token=x`, y la `-P` de sqlcmd
const FLAG = /(\s--(?:password|passwd|pass|token|secret|api-key|apikey|pat|client-secret)(?:=|\s+)|\s-P\s*)('[^']*'|"[^"]*"|[^\s;|&]+)/gi;
// usuario y clave de curl: `-u admin:clave`, `--user=admin:clave` (el usuario queda)
const USER_FLAG = /(\s(?:-u|--user)(?:=|\s+))(['"]?)([^\s:'"]+):([^\s'"]+)\2/g;
// lo que hay antes de la arroba en una dirección: `usuario:clave@` o un permiso solo (`https://<permiso>@servidor`)
const URL_USER = /(:\/\/)[^\s/@'"]+@/g;
// una tira larga con letras Y números que no es parte de una ruta: un permiso suelto
const LONG_RUN = /(?<![/.\w+-])(?=[A-Za-z0-9_+-]*\d)(?=[A-Za-z0-9_+-]*[A-Za-z])[A-Za-z0-9_+-]{32,}={0,2}(?![/.\w+=-])/g;
// base64 con barras: 40 o más, con un `+` adentro o un `=` al final (una ruta no los tiene), que no empieza con barra
const BASE64 = /(?<![\w/+.=-])(?=[A-Za-z0-9+/]*\d)(?=[A-Za-z0-9+/]*[A-Za-z])[A-Za-z0-9+][A-Za-z0-9+/]{39,}={0,2}(?![\w/+=.-])/g;
// la huella de un commit o de un archivo (sha1, sha256): no es un secreto, y sirve para leer el comando
const HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

const coverValue = (value) => (/^["']/.test(value) ? value[0] + HIDDEN + value[0] : HIDDEN);

/** El texto con lo que parezca un secreto tapado. `known` son los secretos de esta máquina (known-secrets.js). */
function maskSecrets(text, known = []) {
  let t = String(text == null ? '' : text);
  if (known.length) t = KS.coverIn(t, known).value;
  t = t
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, HIDDEN)
    .replace(URL_USER, `$1${HIDDEN}@`)
    .replace(USER_FLAG, `$1$2$3:${HIDDEN}$2`)
    .replace(/\b(Bearer|Basic)\s+[^\s'"]+/gi, `$1 ${HIDDEN}`)
    .replace(/\beyJ[\w-]*\.[\w-]*\.[\w-]*/g, HIDDEN)
    .replace(NAMED_ESCAPED, (m, q, name, sep, vq) => `${q}${name}${q}${sep}${vq}${HIDDEN}${vq}`)
    .replace(NAMED, (m, q, name, sep, value) => (value.includes(HIDDEN) ? m : `${q}${name}${q}${sep}${coverValue(value)}`))
    .replace(URL_CODE, `$1${HIDDEN}`)
    .replace(FLAG, (m, flag, value) => (value.includes(HIDDEN) ? m : `${flag}${coverValue(value)}`))
    .replace(LONG_RUN, (m) => (HASH.test(m) ? m : HIDDEN))
    .replace(BASE64, (m) => (/\+|=$/.test(m) ? HIDDEN : m));
  return redactShapes(t);
}

/** Un comando en una línea, tapado y cortado. */
function shown(command, known) {
  const t = maskSecrets(String(command).replace(/\s+/g, ' ').trim(), known);
  return t.length > COMMAND_MAX ? `${t.slice(0, COMMAND_MAX - 1)}…` : t;
}

// ── los frenos ────────────────────────────────────────────────────────────────────────────────────────────────────

/** `{ verdict, rule }` de lo que devolvió un `decide`; `verdict: 'no-pude'` si no se entiende. */
function normalize(answer) {
  const raw = answer && typeof answer === 'object' ? answer.verdict : answer;
  const v = SYNONYMS[String(raw)] || String(raw);
  if (!(v in RANK)) return { verdict: 'no-pude', rule: null, problem: `respuesta que no entiendo: ${String(raw).slice(0, 40)}` };
  const obj = answer && typeof answer === 'object' ? answer : {};
  return { verdict: v, rule: obj.rule ? String(obj.rule) : null, ...(v !== 'pasa' && (obj.message || obj.reason) ? { said: saidLines(obj.message || obj.reason) } : {}) };
}

/** Lo que el freno dijo al frenar o preguntar: sus primeras líneas con texto. Se corta al informe, ya tapado. */
function saidLines(message) {
  return String(message || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, SAID_LINES).join(' / ');
}

/** Lo dicho, cortado después de tapar: un corte antes partiría un secreto y quedaría a la vista la mitad. */
function saidShown(said, known) {
  const t = maskSecrets(said, known);
  return t.length > SAID_MAX ? `${t.slice(0, SAID_MAX)}…` : t;
}

/**
 * Corre el guion de un freno con el evento por la entrada; `{ status, stdout, stderr, error }` como spawnSync. Corre en
 * su propio grupo de procesos: al vencer el plazo se corta el grupo entero, no sólo el intérprete (un `sleep` o un `git`
 * hijo que quedara vivo dejaría la herramienta esperando). También se corta cuando el freno ya contestó: el de seguridad
 * deja un reloj de fondo de 50 s por consulta, y en un corpus entero se juntan hasta agotar los procesos de la máquina.
 * En Windows no hay grupos: ahí esos relojes terminan solos. La salida se guarda hasta un tope.
 */
function runHook(script, payload, cwd, env, timeoutMs, args = []) {
  return new Promise((resolve) => {
    const interpreter = script.endsWith('.sh') ? 'bash' : process.execPath;
    const ownGroup = process.platform !== 'win32';
    let child;
    try { child = spawn(interpreter, [script, ...args], { cwd, env, detached: ownGroup, windowsHide: true }); } catch (error) { resolve({ status: null, stdout: '', stderr: '', error }); return; }
    let stdout = '';
    let stderr = '';
    let done = false;
    const keep = (acc, d) => (acc.length >= OUTPUT_MAX ? acc : acc + String(d).slice(0, OUTPUT_MAX - acc.length));
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const killGroup = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* no quedó ninguno */ } };
    const timer = setTimeout(() => {
      if (ownGroup) killGroup(); else { try { child.kill('SIGKILL'); } catch { /* ya terminó */ } }
      for (const s of [child.stdin, child.stdout, child.stderr]) { try { s.destroy(); } catch { /* cerrado */ } }
      finish({ status: null, stdout, stderr, error: null, timedOut: true });
    }, timeoutMs);
    child.stdout.on('data', (d) => { stdout = keep(stdout, d); });
    child.stderr.on('data', (d) => { stderr = keep(stderr, d); });
    child.on('error', (error) => finish({ status: null, stdout, stderr, error }));
    child.on('close', (status) => {
      if (ownGroup && !done) killGroup();
      finish({ status, stdout, stderr, error: null });
    });
    child.stdin.on('error', () => { /* el freno no leyó la entrada entera */ });
    child.stdin.end(payload);
  });
}

/** La respuesta de un guion de freno. Uno que sale con otro código que 0 o 2 sin decir nada se rompió: no «pasa». */
function hookVerdict(r) {
  if (r.timedOut) return { verdict: 'no-pude', rule: null, problem: 'no terminó a tiempo' };
  const v = WHY.verdictOf(r);
  if (v.verdict === 'no-pude') return { verdict: 'no-pude', rule: null, problem: v.message };
  if (v.verdict === 'pasa' && r.status !== 0) return { verdict: 'no-pude', rule: null, problem: `el guion salió con ${r.status}: ${String(r.stderr || '').trim().split('\n')[0].slice(0, 120)}` };
  if (v.verdict === 'pasa') return { verdict: 'pasa', rule: null };
  return { verdict: v.verdict, rule: WHY.ruleOf(v.message), said: saidLines(v.message) };
}

/** La promesa, o «no pude» si no contesta en el plazo. */
function withTimeout(promise, timeoutMs) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve({ verdict: 'no-pude', rule: null, problem: 'no contestó a tiempo' }), timeoutMs); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * Una casa de juguete que sabe dónde está instalado el arnés, como la de why-blocked.js check: sin eso, un freno corrido
 * desde una copia frena los guiones del arnés instalado (`pending.js take`, `marker.js doing`), que el instalado no lee
 * porque son suyos, y la comparación «instalado contra mi copia» muestra frenados nuevos que no vienen del cambio.
 */
function toyHome(home) {
  const toy = fs.mkdtempSync(path.join(os.tmpdir(), 'command-replay-'));
  try { WHY.mirrorMachine(home, toy); } catch { /* sin espejo: la comparación sigue, con menos parecido */ }
  return toy;
}
const dropToy = (toy) => { try { fs.rmSync(toy, { recursive: true, force: true }); } catch { /* temporal */ } };

/** Abre en la casa de juguete una ejecución del pipeline, con la sesión de la pregunta y el repo de `folder`. */
function openRunIn(toy, folder) {
  const repo = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-discovery.js')).findRepoRoot(folder);
  const dir = path.join(TH.stateDir(toy), 'active');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${SESSION}.json`), JSON.stringify({
    storyId: SESSION, repoPath: repo || folder, sessionId: SESSION, stepsCompleted: ['start', 'approve-plan'], stepsPending: ['implement'],
  }));
}

/**
 * Quien le pregunta a los guiones de los frenos: `{ ask(file, entry, args), close() }`. Todas las preguntas comparten una
 * casa de juguete, salvo con `openRun`: ahí cada una tiene la suya, porque un freno mira también las ejecuciones de las
 * otras sesiones, y en una casa compartida su respuesta dependería de qué otro comando se pregunta a la vez.
 */
function hookAsker({ env, home, timeoutMs, openRun }) {
  const shared = openRun ? null : toyHome(home);
  return {
    async ask(file, entry, args) {
      if (shared) return askHook(file, entry, shared, WHY.toyEnv(shared, env), timeoutMs, args);
      let toy = null;
      try {
        toy = toyHome(home);
        openRunIn(toy, entry.cwd || toy);
        return await askHook(file, entry, toy, WHY.toyEnv(toy, env), timeoutMs, args);
      } catch (e) {
        // sin la ejecución abierta la respuesta sería la de otra pregunta: queda sin decidir, no «pasa»
        return { verdict: 'no-pude', rule: null, problem: `no pude preguntarle con una ejecución abierta (${String(e.code || e.message).slice(0, 120)})` };
      } finally { if (toy) dropToy(toy); }
    },
    close() { if (shared) dropToy(shared); },
  };
}

/**
 * Un freno de la línea de comandos: `{ name, decide(entry) → Promise<{ verdict, rule, problem? }>, close() }`.
 * Tira con un motivo en castellano si no se puede usar.
 */
function loadDecider(spec, { env = process.env, home = os.homedir(), timeoutMs = DECIDE_TIMEOUT_MS, openRun = false } = {}) {
  const m = /^(module|hook|deciders|group):(.+)$/.exec(String(spec || ''));
  if (!m) throw new Error(`«${spec}» no es un freno: va module:<archivo.js>, hook:<guion>, deciders:<raíz> o group:<raíz>`);
  const file = path.resolve(m[2]);
  if (!fs.existsSync(file)) throw new Error(`no existe ${file}`);
  const how = { env, home, timeoutMs, openRun };
  if (m[1] === 'deciders' || m[1] === 'group') return loadSet(m[1], file, how);
  if (m[1] === 'module') {
    if (openRun) throw new Error(`--open-run no va con un freno module: (${file}): decide por su cuenta y no ve la ejecución abierta`);
    let mod;
    try { mod = require(file); } catch (e) { throw new Error(`no pude cargar ${file} (${e.code || e.message})`); }
    if (!mod || typeof mod.decide !== 'function') throw new Error(`${file} no exporta decide(command, { cwd })`);
    return {
      name: typeof mod.name === 'string' && mod.name ? mod.name : path.basename(file),
      async decide(entry) {
        const asked = (async () => normalize(await mod.decide(entry.command, { cwd: entry.cwd })))()
          .catch((e) => ({ verdict: 'no-pude', rule: null, problem: `falló: ${String(e && e.message).slice(0, 120)}` }));
        return withTimeout(asked, timeoutMs);
      },
      close() {},
    };
  }
  const base = path.basename(file);
  if (!WHY.DECIDERS[base]) {
    throw new Error(`${base} no es un freno que sólo decide (${Object.keys(WHY.DECIDERS).join(', ')}): repetirlo podría ejecutar trabajo. Para otro freno, escribí un module: con su decide`);
  }
  const asker = hookAsker(how);
  return { name: `${WHY.DECIDERS[base]} (${file})`, decide: (entry) => asker.ask(file, entry), close: asker.close };
}

/** Le pregunta al guion de un freno por un comando del corpus, con el evento que la herramienta le pasa antes de correrlo. */
async function askHook(file, entry, toy, toyRun, timeoutMs, args = []) {
  // sin carpeta anotada, la casa de juguete; con una que dejó de existir, no se pregunta en otro lado
  const cwd = entry.cwd || toy;
  if (entry.cwd && !isDir(entry.cwd)) return { verdict: 'no-pude', rule: null, problem: 'su carpeta ya no existe' };
  const payload = JSON.stringify({
    session_id: SESSION, transcript_path: '', cwd, hook_event_name: 'PreToolUse', permission_mode: 'default',
    tool_name: 'Bash', tool_input: { command: entry.command, description: 'repetición de command-replay.js: no se corre' },
  });
  return hookVerdict(await runHook(file, payload, cwd, toyRun, timeoutMs, args));
}

/**
 * Los frenos que sólo deciden (`DECIDERS` de why-blocked.js) en un clon del arnés: su archivo y el matcher con que la
 * lista de ganchos los registra para la consola. Tira si falta alguno: comparar con un freno de menos no compara.
 */
function decidersIn(root) {
  let list;
  try { list = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'setup', 'hooks-list.json'), 'utf8')); } catch (e) {
    throw new Error(`no pude leer la lista de ganchos de ${root} (${e.code || e.message})`);
  }
  const forBash = (h) => { try { return new RegExp(`^(?:${h.matcher || '.*'})$`).test('Bash'); } catch { return false; } };
  return Object.keys(WHY.DECIDERS).map((base) => {
    const h = (list.hooks || []).find((x) => x.event === 'PreToolUse' && forBash(x)
      && path.basename(String(x.spec || '').replace(/^@tcg:/, '')) === base);
    if (!h) throw new Error(`${base} no está registrado para la consola en la lista de ganchos de ${root}`);
    const file = h.spec.startsWith('@tcg:') ? path.join(root, 'scripts', 'hooks', h.spec.slice(5)) : path.join(root, 'skills', h.spec);
    if (!fs.existsSync(file)) throw new Error(`no existe ${file}`);
    return { base, file, matcher: h.matcher };
  });
}

/**
 * deciders: los frenos que sólo deciden, cada uno suelto (el más fuerte gana, como al juntar la herramienta sus
 * respuestas); group: la entrada única de los frenos de consola con esos mismos, como la escribe el instalador.
 */
function loadSet(kind, root, how) {
  const members = decidersIn(root);
  const group = path.join(root, 'scripts', 'hooks', 'pre-bash.js');
  if (kind === 'group' && !fs.existsSync(group)) throw new Error(`no existe ${group}: ese clon no trae la entrada única`);
  const asker = hookAsker(how);
  if (kind === 'group') {
    const args = members.flatMap((d) => ['--member', d.file, d.matcher]);
    return { name: `la entrada única con los ${members.length} frenos que sólo deciden (${group})`, decide: (entry) => asker.ask(group, entry, args), close: asker.close };
  }
  return {
    name: `los ${members.length} frenos que sólo deciden, sueltos (${root})`,
    async decide(entry) {
      const each = [];
      for (const d of members) each.push(await asker.ask(d.file, entry));
      const lost = each.findIndex((v) => v.verdict === 'no-pude');
      if (lost >= 0) return { ...each[lost], problem: `${members[lost].base}: ${each[lost].problem}` };
      return each.reduce((top, v) => (RANK[v.verdict] > RANK[top.verdict] ? v : top));
    },
    close: asker.close,
  };
}

/** El tope de frenos a la vez: la mitad de los núcleos, mínimo 1 (el mismo de las pruebas). */
function jobsCap(cpus = (os.availableParallelism ? os.availableParallelism() : os.cpus().length)) {
  return Math.max(1, Math.floor(Number(cpus) / 2) || 0);
}

async function pool(items, jobs, fn, onDone) {
  const out = new Array(items.length);
  let next = 0;
  let done = 0;
  // con un trabajador caído, los demás no toman el siguiente: el que llama ya soltó el turno y borró las casas de juguete
  let stopped = false;
  const worker = async () => {
    while (!stopped && next < items.length) {
      const k = next++;
      try {
        out[k] = await fn(items[k]);
        done += 1;
        if (onDone) onDone(done, items.length);
      } catch (e) { stopped = true; throw e; }
    }
  };
  const workers = [];
  for (let i = Math.max(1, Math.min(jobs, items.length)); i > 0; i--) workers.push(worker());
  await Promise.all(workers);
  return out;
}

// ── la comparación ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * El renglón de avance: uno cada décima parte del corpus (y el último), para saber cuánto falta en una repetición que
 * dura minutos. Un corpus chico, de menos de diez, sale en cada comando.
 */
function progressLine(err) {
  let shown = 0;
  return (done, total) => {
    const step = Math.max(1, Math.ceil(total / 10));
    if (done !== total && Math.floor(done / step) === Math.floor(shown / step)) return;
    shown = done;
    err.write(`command-replay.js: ${done} / ${total} comando(s) repetidos\n`);
  };
}

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

/**
 * La carpeta viva donde se pregunta por un comando del corpus: la suya, si existe. Si era una copia de trabajo que ya se
 * borró (`<repo>/<carpeta>/worktrees/<copia>/…`), la misma subcarpeta del repo, que sigue vivo. Si no hay una así, null:
 * en una carpeta de juguete sus rutas relativas caen en otro lado, y la respuesta de los frenos no compara nada.
 */
function liveFolder(cwd) {
  if (isDir(cwd)) return cwd;
  const s = String(cwd);
  // cada tramo `<carpeta>/worktrees/<copia>`; lo que sigue al último es la subcarpeta dentro del repo
  const seg = /[\\/][^\\/]+[\\/]worktrees[\\/][^\\/]+/g;
  const starts = [];
  let end = -1;
  for (let m = seg.exec(s); m; m = seg.exec(s)) { starts.push(m.index); end = m.index + m[0].length; }
  const rest = end < 0 ? '' : s.slice(end).replace(/^[\\/]+/, '');
  // una copia dentro de otra: primero la más de adentro que siga viva, después la de afuera
  for (let i = starts.length - 1; i >= 0; i--) {
    const repo = s.slice(0, starts[i]);
    if (!isDir(repo) || !fs.existsSync(path.join(repo, '.git'))) continue;
    const moved = path.resolve(repo, rest || '.');
    if (!isDir(moved)) continue;
    // la subcarpeta queda dentro del repo, también por su ruta real: ni un «..» ni un enlace la llevan a otro lado
    let realRepo, realMoved;
    try { realRepo = fs.realpathSync(repo); realMoved = fs.realpathSync(moved); } catch { continue; }
    if (realMoved !== realRepo && !realMoved.startsWith(realRepo + path.sep)) continue;
    return moved;
  }
  return null;
}

/**
 * Los tres grupos, los que no se pudieron decidir y los que no se midieron (su carpeta no existe y no hay una viva del
 * mismo repo). Cada comando con sus dos respuestas, preguntadas en su carpeta viva. Los dos frenos se preguntan uno
 * después del otro: así `jobs` es la cantidad de frenos que corren a la vez, no la mitad.
 */
async function replay(all, oldDecider, newDecider, { jobs = jobsCap(), onDone = null } = {}) {
  const entries = [];
  const unmeasured = [];
  // varias copias borradas llevadas a la misma carpeta viva son un solo comando, con sus pedidos sumados
  const byPlace = new Map();
  let moved = 0;
  for (const e of all) {
    // sin carpeta anotada (una muestra armada a mano) se pregunta como siempre, en la casa de juguete
    if (!e.cwd) { entries.push(e); continue; }
    const live = liveFolder(e.cwd);
    if (!live) { unmeasured.push({ entry: e }); continue; }
    if (live !== e.cwd) moved += 1;
    const key = `${live}\n${e.command}`;
    const seen = byPlace.get(key);
    if (seen) { seen.count = (seen.count || 1) + (e.count || 1); continue; }
    const one = { ...e, cwd: live };
    byPlace.set(key, one);
    entries.push(one);
  }
  const results = await pool(entries, jobs, async (e) => {
    const before = await oldDecider.decide(e);
    const after = await newDecider.decide(e);
    return { entry: e, before, after };
  }, onDone);
  const groups = { stricter: [], looser: [], same: 0, failed: [], unstable: [], unmeasured, moved };
  const differ = [];
  for (const r of results) {
    if (r.before.verdict === 'no-pude' || r.after.verdict === 'no-pude') groups.failed.push(r);
    else if (RANK[r.after.verdict] !== RANK[r.before.verdict]) differ.push(r);
    else groups.same += 1;
  }
  // cada diferencia se pregunta otra vez antes de contarla: una que no da lo mismo (un freno que frenó una vez por una
  // falla pasajera) va aparte, con las dos respuestas
  const again = await pool(differ, jobs, async (r) => ({ before: await oldDecider.decide(r.entry), after: await newDecider.decide(r.entry) }));
  differ.forEach((r, k) => {
    if (again[k].before.verdict !== r.before.verdict || again[k].after.verdict !== r.after.verdict) groups.unstable.push({ ...r, again: again[k] });
    else (RANK[r.after.verdict] > RANK[r.before.verdict] ? groups.stricter : groups.looser).push(r);
  });
  // primero los que más se repitieron: son los que más se notan
  for (const g of [groups.stricter, groups.looser, groups.failed, groups.unstable, groups.unmeasured]) g.sort((a, b) => (b.entry.count || 1) - (a.entry.count || 1));
  return groups;
}

// el motivo de un «no pude» puede traer el comando crudo (un lector que dice qué no entendió): va tapado como el comando
// (lo mismo el motivo de un freno, que puede citar el comando)
const side = (d, known) => ({ verdict: d.verdict, rule: d.rule || null, ...(d.said ? { said: saidShown(d.said, known) } : {}),
  ...(d.problem ? { problem: maskSecrets(d.problem, known) } : {}) });

function report(groups, { corpus, oldName, newName, openRun, total, requests, show, known }) {
  const item = (r) => ({ command: shown(r.entry.command, known), cwd: maskSecrets(r.entry.cwd, known), count: r.entry.count, old: side(r.before, known), new: side(r.after, known),
    ...(r.again ? { again: { old: side(r.again.before, known), new: side(r.again.after, known) } } : {}) });
  return {
    corpus, old: oldName, new: newName, openRun, commands: total, requests,
    stricter: groups.stricter.map(item), looser: groups.looser.map(item), same: groups.same, failed: groups.failed.map(item),
    unstable: (groups.unstable || []).map(item),
    unmeasured: (groups.unmeasured || []).map((r) => ({ command: shown(r.entry.command, known), cwd: maskSecrets(r.entry.cwd, known), count: r.entry.count })),
    moved: groups.moved || 0,
    show,
  };
}

function text(r) {
  const L = [`Repetición de ${r.commands} comando(s) distinto(s) del corpus (${r.requests} pedido(s) en total). No se ejecutó ninguno.`,
    `Freno de hoy: ${r.old}`, `Freno nuevo: ${r.new}`, ...(r.openRun ? ['Preguntado con una ejecución abierta en el repo de cada comando.'] : []), '',
    `· El nuevo frena donde el de hoy no: ${r.stricter.length}`,
    `· El nuevo deja pasar donde el de hoy frenaba: ${r.looser.length}`,
    `· Los dos igual: ${r.same}`];
  if (r.failed.length) L.push(`· Sin decidir (uno de los dos falló; no cuentan como iguales): ${r.failed.length}`);
  const unstable = r.unstable || [];
  if (unstable.length) L.push(`· No se repiten (preguntados otra vez, uno de los dos cambió de respuesta): ${unstable.length}`);
  const unmeasured = r.unmeasured || [];
  if (r.moved) L.push(`· Llevados a la misma carpeta del repo vivo: ${r.moved} (su copia de trabajo ya no existe)`);
  if (unmeasured.length) L.push(`· No medidos (su carpeta ya no existe y no hay una viva del mismo repo; no cuentan como iguales): ${unmeasured.length}`);
  const rule = (d) => `${d.verdict}${d.rule ? ` [${d.rule}]` : ''}${d.problem ? ` (${d.problem})` : ''}`;
  // lo que dijo cada freno que frenó o preguntó: con eso se ve por qué
  const said = (x) => [['hoy', x.old], ['nuevo', x.new], ['hoy, la otra vez', x.again && x.again.old], ['nuevo, la otra vez', x.again && x.again.new]]
    .filter(([, d]) => d && d.said).map(([quien, d]) => `      ${quien} dijo: ${d.said}`);
  const block = (title, list) => {
    if (!list.length) return;
    L.push('', `${title} (${list.length}):`);
    const cut = r.show === Infinity ? list : list.slice(0, r.show);
    for (const x of cut) {
      L.push(`  · ${rule(x.old)} → ${rule(x.new)}${x.again ? `; la otra vez ${rule(x.again.old)} → ${rule(x.again.new)}` : ''}${x.count > 1 ? ` · ${x.count} veces` : ''}`,
        `    ${x.command}`, ...said(x));
    }
    if (cut.length < list.length) L.push(`  … y ${list.length - cut.length} más (--show all para verlos todos).`);
  };
  block('El nuevo frena donde el de hoy no', r.stricter);
  block('El nuevo deja pasar donde el de hoy frenaba', r.looser);
  block('No se repiten', unstable);
  block('Sin decidir', r.failed);
  block('No medidos', unmeasured.map((x) => ({ ...x, old: { verdict: 'sin medir' }, new: { verdict: 'sin medir' } })));
  L.push('', r.stricter.length || r.looser.length || r.failed.length || unstable.length || unmeasured.length
    ? 'Los comandos van tapados donde parecía haber un secreto. Cada diferencia es para mirar: puede ser un arreglo (una falla vieja que el nuevo acierta) o una regresión.'
    : 'Deciden igual en todo el corpus.');
  return `${L.join('\n')}\n`;
}

/**
 * El turno de tarea pesada de la máquina (heavy-turn.js): `{ ok, release(), message }`. Sin coordinadora no hay turno que
 * pedir y corre. Sin poder pedirlo (una copia sin el guion del turno, un error al leerlo) corre igual y lo dice: es la
 * herramienta de quien prueba un freno, y frenarla por eso la dejaría sin uso.
 */
function takeTurn({ home, env, what, err, turn }) {
  let ht = turn;
  if (!ht) {
    try { ht = require(path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js')); } catch (e) {
      err.write(`command-replay.js: no pude cargar el turno de tarea pesada (${String(e.code || e.message).split('\n')[0]}): corro sin turno\n`);
      return { ok: true, release() {} };
    }
  }
  let t;
  try { t = ht.take({ home, env, what }); } catch (e) {
    err.write(`command-replay.js: no pude pedir el turno de tarea pesada (${String(e.message).split('\n')[0]}): corro sin turno\n`);
    return { ok: true, release() {} };
  }
  if (!t || !t.ok) return { ok: false, message: (t && t.message) || 'no hubo turno de tarea pesada', release() {} };
  return { ok: true, release() { if (t.taken) { try { ht.release({ home }); } catch { /* el de un proceso que terminó se libera solo */ } } } };
}

async function main(argv, { env = process.env, home = os.homedir(), out = process.stdout, err = process.stderr, cpus, turn } = {}) {
  const o = parseArgs(argv);
  if (o.error) return usage(o.error);
  if (o.help) { usage(); return 0; }
  if (!o.old || !o.new) return usage('faltan los dos frenos: --old y --new');
  let show = DEFAULT_SHOW;
  if (o.show !== undefined) {
    show = o.show === 'all' ? Infinity : Number(o.show);
    if (show !== Infinity && (!Number.isInteger(show) || show < 0)) return usage('--show va con un número entero o all');
  }
  const limit = o.limit === undefined ? Infinity : Number(o.limit);
  if (limit !== Infinity && (!Number.isInteger(limit) || limit < 1)) return usage('--limit va con un número entero mayor que 0');
  const cap = jobsCap(cpus);
  let jobs = o.jobs === undefined ? cap : Number(o.jobs);
  if (!Number.isInteger(jobs) || jobs < 1) return usage('--jobs va con un número entero mayor que 0');
  if (jobs > cap) {
    err.write(`command-replay.js: --jobs ${jobs} pasa el tope de esta máquina (la mitad de los núcleos): corro con ${cap}\n`);
    jobs = cap;
  }
  const timeoutMs = o.timeout === undefined ? DECIDE_TIMEOUT_MS : Number(o.timeout) * 1000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return usage('--timeout va con un número de segundos mayor que 0');
  const openRun = Boolean(o.openRun);
  // todos los conjuntos se leen antes de pedir el turno: uno que falta o está vacío no deja repetir los otros a medias
  const sets = [];
  for (const one of o.corpora || [CORPUS.defaultOut(home)]) {
    const corpus = path.resolve(one);
    let entries;
    try { entries = CORPUS.readCorpus(corpus); } catch (e) {
      // sin corpus no se comparó nada: se dice «no medido», que no es lo mismo que «deciden igual»
      process.stderr.write(`command-replay.js: no medido: no pude leer el corpus ${corpus} (${e.code || e.message}). Sacalo con command-corpus.js.\n`);
      return 2;
    }
    if (limit !== Infinity) entries = entries.slice(0, limit);
    if (!entries.length) {
      process.stderr.write(`command-replay.js: no medido: el corpus ${corpus} está vacío: no hay nada que comparar. Sacalo de nuevo con command-corpus.js (¿el período era el correcto?).\n`);
      return 2;
    }
    sets.push({ corpus, entries });
  }
  const total = sets.reduce((s, x) => s + x.entries.length, 0);
  const deciders = [];
  try {
    for (const spec of [o.old, o.new]) deciders.push(loadDecider(spec, { env, home, timeoutMs, openRun }));
  } catch (e) {
    for (const d of deciders) d.close();
    process.stderr.write(`command-replay.js: ${e.message}\n`);
    return 2;
  }
  const held = takeTurn({ home, env, what: `command-replay: ${sets.length > 1 ? `${sets.length} conjuntos, ` : ''}${total} comando(s)`, err, turn });
  if (!held.ok) {
    for (const d of deciders) d.close();
    const sid = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || '<tu sesión>';
    err.write(`${held.message}\ncommand-replay.js: no repetí nada. Corré de nuevo cuando tengas el turno de tarea pesada (pedíselo a la coordinadora). Varios conjuntos van en una sola ejecución, con --corpus repetido; para varias ejecuciones seguidas, pedile el turno de sesión: heavy-turn.js grant --to ${sid} --session-wide --hours 1.\n`);
    return BUSY_EXIT;
  }
  const done = [];
  try {
    for (const set of sets) {
      if (sets.length > 1) err.write(`command-replay.js: conjunto ${done.length + 1} de ${sets.length}: ${set.corpus}\n`);
      done.push({ ...set, groups: await replay(set.entries, deciders[0], deciders[1], { jobs, onDone: progressLine(err) }) });
    }
  } finally {
    for (const d of deciders) d.close();
    held.release();
  }
  let known = [];
  try { known = KS.readKnownSecrets({ home, env }).secrets; } catch { /* sin los de la máquina: quedan las formas */ }
  const reports = done.map((x) => report(x.groups, { corpus: x.corpus, oldName: deciders[0].name, newName: deciders[1].name, openRun, total: x.entries.length, requests: x.entries.reduce((s, e) => s + e.count, 0), show, known }));
  const json = (r) => ({ ...r, show: undefined });
  if (o.json) out.write(`${JSON.stringify(reports.length > 1 ? { sets: reports.map(json) } : json(reports[0]), null, 2)}\n`);
  else out.write(reports.length > 1 ? reports.map((r, i) => `=== Conjunto ${i + 1} de ${reports.length}: ${r.corpus}\n${text(r)}`).join('\n') : text(reports[0]));
  // con varios conjuntos sale la peor: una diferencia en cualquiera no da verde
  return reports.some((r) => r.stricter.length || r.looser.length || r.failed.length || r.unstable.length || r.unmeasured.length) ? 1 : 0;
}

module.exports = { maskSecrets, normalize, loadDecider, replay, jobsCap, main, BUSY_EXIT };

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
    process.stderr.write(`command-replay.js: no pude (${e && (e.code || e.message)})\n`);
    process.exitCode = 2;
  });
}
