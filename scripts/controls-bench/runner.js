#!/usr/bin/env node
/**
 * controls-bench — banco de pruebas de controles del arnés TYCON
 *
 * Corre los casos de los hooks contra los scripts REALES, alimentándolos por stdin con el
 * payload de evento en la forma de cada herramienta (claude | codex). Tres tipos de caso:
 *   - must-block      → el pecado que el control existe para atrapar (exit 2 / decision:block)
 *   - must-not-block  → el caso legítimo parecido (exit 0, sin bloqueo)
 *   - must-run        → constancia: corrió y dejó evidencia. "Salió limpio" sin constancia = falla.
 *   - must-emit       → variante de must-run para hooks de aviso (stdout-context esperado)
 *   - must-stay-quiet → variante de must-not-block para hooks de aviso (stdout vacío/limpio)
 *
 * Todo must-block exige además que el cartel diga cómo seguir (un renglón «Cómo seguir: …», un comando que se puede
 * correr o un renglón que empieza con «Usá», «Corré», «Pedile»…). Un freno que para y no lo dice deja al agente
 * improvisando, y el que improvisa reintenta por otro camino o esquiva el freno. Los casos de antes del requisito están
 * en `way-forward-debt.json`, que sólo se achica: uno que ya dice cómo seguir y sigue en la lista es un rojo.
 *
 * Cada caso corre en un sandbox: HOME temporal + fixture dir como cwd. Los scripts reales no
 * se tocan; la carpeta real de Claude Code NO se contamina.
 *
 * En Windows el sandbox fija además USERPROFILE —es lo que mira
 * `os.homedir()` ahí; HOME sola deja a cada hook escribiendo en la carpeta real—, y la
 * preparación de los casos y los hooks `.sh` corren con el bash de Git for Windows que encuentra
 * `scripts/lib/git-bash.js`, nunca con el shell por defecto (`cmd.exe`) ni con `bash` a secas (puede
 * ser el lanzador de WSL). Sin Git for Windows el banco dice NO MEDIDO y sale 2: no imprime un
 * verde. En Linux y en Mac nada de esto cambia: el entorno de cada caso y el comando con que se
 * lanza son los de siempre (lo fija scripts/tests/bench-portable.test.js).
 *
 * Uso:
 *   node runner.js [--tool claude|codex|both] [--only <substr>] [--baseline write|check]
 *                  [--json <path>] [--list] [--verbose]
 *
 * Baseline (línea de base Claude): --baseline write fija baseline/claude.json;
 * --baseline check compara la corrida actual contra la fijada y falla si un verde se puso rojo.
 *
 * Paridad: con --tool both se comparan veredictos POR CASO entre herramientas.
 * Un caso puede declarar "tools": ["claude"] con "asymmetry": "<motivo>" — la asimetría se
 * permite; el silencio no.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execSync } = require('child_process');
const { sinGitDelPadre } = require('../lib/clean-git-env.js');
const { findGitBash, ENV_VAR: GIT_BASH_VAR } = require('../lib/git-bash.js');

const BENCH_DIR = __dirname;
const TCG = path.resolve(BENCH_DIR, '..', '..');            // el arnés
const PLACE_NAME = (() => { try { return require(path.join(TCG, 'scripts', 'setup', 'harness', 'place.js')).PLACE_NAME; } catch (_) { return null; } })();
const REAL_HOME = os.homedir();
// las carpetas de la casa (la de Claude Code, las skills instaladas) las dice tycon-home.js
const TH = require(path.join(TCG, 'scripts', 'setup', 'harness', 'tycon-home.js'));
// agent-skills se ubica por el único lector (scripts/lib/skills-dir.js): TYCON_SKILLS_DIR —raíz del clon o su
// carpeta skills/— o, sin ella, las skills instaladas. Así el banco puede juzgar un clon de agent-skills
// (un cambio en curso) sin tocar el checkout compartido. Sin la lib (clon viejo): el default.
// 🔴 Sólo «skills-dir.js no está» cae a la ruta instalada. Una biblioteca que está y no carga, o que tira porque su vecina
// no carga (SKILLS_DIR_NEIGHBOR_BROKEN), NO es «clon viejo»: un `catch` genérico se tragaría las dos y el banco
// mediría las skills INSTALADAS con código 0 (ver
// scripts/tests/skills-dir-readers.test.js). Se mira si el archivo está, y no el código del error: un MODULE_NOT_FOUND
// de un `require` de ADENTRO de skills-dir.js también lleva su ruta en el mensaje.
const SKILLS = (() => {
  const lib = path.join(__dirname, '..', 'lib', 'skills-dir.js');
  if (!fs.existsSync(lib)) return TH.installedSkillsDir(REAL_HOME);
  return require(lib).resolveSkillsDirs(process.env.TYCON_SKILLS_DIR).repo;
})();
// La carpeta de casos se puede apuntar a otro lado SOLO para probar al propio corredor
// (scripts/tests/bench-unmeasured.test.sh). Sin la variable, usa la carpeta de casos del banco.
const CASES_DIR = process.env.TYCON_BENCH_CASES_DIR || path.join(BENCH_DIR, 'cases', 'hooks');
// ¿Está instalado el freno de producción en ESTA máquina? Algunos casos sólo se pueden medir donde
// NO lo está: sus costuras de prueba se apagan a propósito con /opt/tycon presente, para que una
// sesión hija no pueda apagar el freno con una variable de entorno.
const FRENO_INSTALADO = (() => { try { return fs.statSync('/opt/tycon').isDirectory(); } catch { return false; } })();
// Igual que CASES_DIR: la línea de base se puede apuntar a otro archivo SOLO para probar al
// propio corredor, y así el test nunca toca la foto real del equipo.
const BASELINE_FILE = process.env.TYCON_BENCH_BASELINE || path.join(BENCH_DIR, 'baseline', 'claude.json');
const OUT_DIR = path.join(BENCH_DIR, '.bench');
// Lo que no anda en Windows, declarado: un hueco por caso, con lo que lo cierra. Igual que
// CASES_DIR, se puede apuntar a otro archivo SOLO para probar al propio corredor.
// La lista de huecos conocidos describe los casos de VERDAD: con otra lista de casos (TYCON_BENCH_CASES_DIR, las de juguete
// de las pruebas) no hay huecos declarados salvo que se pase su propia lista. Sin esto, una lista de juguete se
// compararía contra la lista real, cada hueco quedaría «sin caso que lo mida» y el banco
// saldría 1 con todo en verde.
const KNOWN_GAPS_FILE = process.env.TYCON_BENCH_KNOWN_GAPS
  || (process.env.TYCON_BENCH_CASES_DIR ? null : path.join(TCG, 'scripts', 'tests', 'windows', 'known-gaps.json'));
// La deuda de los frenos que paran sin decir cómo seguir. Como la de los huecos, describe los casos de VERDAD: con
// otra lista de casos no se exige nada, salvo que se pase su propia deuda (las pruebas del requisito).
const WAY_FORWARD_DEBT_FILE = process.env.TYCON_BENCH_WAY_FORWARD_DEBT
  || (process.env.TYCON_BENCH_CASES_DIR ? null : path.join(BENCH_DIR, 'cases', 'way-forward-debt.json'));

// ---------- args ----------
const argv = process.argv.slice(2);
function argVal(flag, dflt) {
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
}
const TOOL = argVal('--tool', 'claude');
const ONLY = argVal('--only', null);
// `--only-not-on linux`: sólo los casos declarados para el sistema donde corre y no para ése. Es lo que el trabajo de
// macOS y el de Windows le suman de noche al de Linux, sin repetir lo que Linux ya corre.
const ONLY_NOT_ON = argVal('--only-not-on', null);
// `--part 3/6`: sólo los casos de esa parte (por la clave del caso, `partOf`). La CI de Windows reparte así el banco
// entero en varias máquinas.
const PART = argVal('--part', null);
// `--launch pwsh|gitbash`: cada gancho se lanza como lo lanza el asistente en Windows, por esa consola (`launchArgv`).
const LAUNCH = argVal('--launch', null);
// `--one-per-guard`: por cada freno, sólo su primer caso «debe frenar» que corre en este sistema.
const ONE_PER_GUARD = argv.includes('--one-per-guard');
const BASELINE_MODE = argVal('--baseline', null);
const JSON_OUT = argVal('--json', null);
const LIST = argv.includes('--list');
const { nombreDeReporte } = require('./report-name.js');
const VERBOSE = argv.includes('--verbose');

const USO = `Uso: node runner.js [--tool claude|codex|both] [--only <texto>] [--only-not-on <sistema>]
                 [--part <i>/<n>] [--launch pwsh|gitbash] [--one-per-guard]
                 [--baseline write|check] [--json <ruta>] [--list] [--verbose] [--help]

  --tool         con qué herramienta (claude de fábrica; both compara las dos)
  --only         sólo los casos cuya clave (<gancho>::<id>) contiene el texto
  --only-not-on  sólo los casos declarados para este sistema y no para ése (linux, darwin, win32)
  --part         sólo la parte <i> de <n> (por la clave del caso; las n partes cubren todo, sin repetir)
  --launch       sólo en Windows: lanza cada gancho por PowerShell 7 (pwsh) o por el bash de Git (gitbash)
  --one-per-guard  por cada freno, sólo su primer caso «debe frenar» que corre en este sistema
  --baseline     write fija la línea de base; check falla si un verde se puso rojo
  --json         dónde dejar el reporte, además de .bench/
  --list         lista los casos sin correrlos
  --verbose      muestra la salida de cada caso`;
// las opciones con su valor en la palabra que sigue, las que van solas, y los valores que aceptan
const CON_VALOR = { '--tool': ['claude', 'codex', 'both'], '--only': null, '--only-not-on': null, '--part': null, '--launch': ['pwsh', 'gitbash'], '--baseline': ['write', 'check'], '--json': null };
const SOLAS = ['--list', '--verbose', '--one-per-guard'];
/** `{ i, n }` de `--part <i>/<n>`, o null si no tiene esa forma (con 1 ≤ i ≤ n). */
function parsePart(v) {
  const m = /^(\d+)\/(\d+)$/.exec(String(v || ''));
  if (!m) return null;
  const i = Number(m[1]), n = Number(m[2]);
  return n >= 1 && i >= 1 && i <= n ? { i, n } : null;
}
/** La parte (1 a n) de un caso: un resumen de su clave, así el reparto no depende del orden de los casos. */
function partOf(key, n) {
  return (parseInt(require('crypto').createHash('sha1').update(String(key)).digest('hex').slice(0, 8), 16) % n) + 1;
}

/**
 * null si se entienden todos los argumentos; si no, por qué no. Una opción que no conoce, un valor pegado con `=` o que
 * falta no se ignoran: ignorados, el banco corre entero en vez de lo que se pidió.
 */
function problemaDeArgumentos(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (SOLAS.includes(a)) continue;
    if (Object.prototype.hasOwnProperty.call(CON_VALOR, a)) {
      const v = args[i + 1];
      if (v === undefined || v.startsWith('--')) return `${a} necesita un valor`;
      if (CON_VALOR[a] && !CON_VALOR[a].includes(v)) return `${a} acepta ${CON_VALOR[a].join(', ')}, no «${v}»`;
      if (a === '--part' && !parsePart(v)) return `--part pide <i>/<n> con 1 ≤ i ≤ n, no «${v}»`;
      i++;
      continue;
    }
    return a.startsWith('-') ? `no conozco la opción ${a}` : `no esperaba «${a}»`;
  }
  return null;
}

// ---------- helpers ----------
function subst(str, vars) {
  return String(str).replace(/\$\{(\w+)\}/g, (_, k) => (k in vars ? vars[k] : `\${${k}}`));
}
function substDeep(obj, vars) {
  if (typeof obj === 'string') return subst(obj, vars);
  if (Array.isArray(obj)) return obj.map((x) => substDeep(x, vars));
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[k] = substDeep(v, vars);
    return out;
  }
  return obj;
}

/** Payload base del evento en la forma de cada herramienta.
 *  Verificado contra la doc oficial de hooks de Codex: los campos comunes
 *  (session_id, cwd, hook_event_name, transcript_path) y los específicos (tool_name,
 *  tool_input, prompt, stop_hook_active) usan LOS MISMOS nombres que Claude Code.
 *  Diferencias: Codex agrega turn_id + model; el resto coincide. */
function buildStdin(tool, event, extra, vars) {
  const base = {
    session_id: 'bench-' + Math.random().toString(36).slice(2, 10),
    cwd: vars.FIXTURE,
    hook_event_name: event,
    permission_mode: 'default',
  };
  if (tool === 'codex') {
    base.turn_id = 'turn-1';
    base.model = 'gpt-5.6-terra';
  }
  const stdin = Object.assign(base, substDeep(extra || {}, vars));
  // la conversación, donde la guarda Claude Code: <home>/.claude/projects/<carpeta>/<sesión>.jsonl. Es la que escribe
  // conversation-fixture.js, y los frenos leen sólo la que nombra la entrada
  if (!(extra && 'transcript_path' in extra)) {
    stdin.transcript_path = path.join(vars.SANDBOX_HOME, '.claude', 'projects', '-bench', `${stdin.session_id}.jsonl`);
  }
  return stdin;
}

// ---------- portabilidad: Windows ----------
// La plataforma, el entorno y el sistema de archivos llegan por `ctx` y sin él salen de la máquina: así la lógica de
// Windows se prueba desde Linux (scripts/tests/bench-portable.test.js) sin tocar `process.platform`.
const platformOf = (ctx) => (ctx && ctx.platform) || process.platform;
const toSlash = (p) => String(p).replace(/\\/g, '/');

/**
 * «No pude medir» no es «el control falló». Lo tira lo que en Windows necesita el bash de Git y no lo tiene; `runCase`
 * lo devuelve como `nomedido`, que no es verde ni rojo. Sin esto el error caería al `catch` como un rojo común, y quien
 * lee «falló» como una respuesta —el auditor de vacuidad: «falla con un control mudo, entonces prueba algo»— sacaría
 * un verde de un caso que nunca corrió.
 */
class NotMeasured extends Error {}
const missingGitBash = (shell) => new NotMeasured(`NO MEDIDO: falta Git for Windows — ${shell.reason}`);

// 🔴 El gancho corre FUERA del árbol de procesos de quien corre el banco, como en la CI. La ventana de permiso
// (lib/owner-window.js) busca a la herramienta —claude, codex— entre los procesos de arriba del freno: en la CI no está y
// la firma va «a la terminal», que es lo que esperan los casos. Corrido desde una sesión (el guardado, una sesión de
// trabajo), el gancho colgaba de ella: la ventana la encontraba y el mismo caso pedía la ventana o daba otro cartel. Así
// salían 19 casos de firmas rojos en una Mac y verdes en la CI, sin un defecto detrás. Un proceso intermedio deja al
// gancho huérfano y se va; el gancho espera a que se haya ido (así ya cuelga del sistema cuando mira para arriba) y deja
// su salida, su error y su código en archivos. Lo hace `detach-hook.js` con el mismo node que corre el banco y sin
// shell: el PATH de un caso puede ser una carpeta de enlaces sin `sleep` ni `mv`, y ninguna ruta del caso pasa por un
// intérprete de comandos. En Windows un huérfano no cambia de padre, y el gancho se lanza como siempre.
// Red: bench-portable.test.js, Bench_FueraDelArbol.
const DESPRENDER = path.join(__dirname, 'detach-hook.js');

const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** ¿`bin` se puede lanzar con ese PATH? Lo que `spawnSync` diría con ENOENT, dicho antes de dejar al gancho huérfano. */
function lanzable(bin, env) {
  const ejecutable = (f) => { try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch (_) { return false; } };
  if (bin.includes('/')) return ejecutable(bin);
  return String((env && env.PATH) || '').split(':').filter(Boolean).some((d) => ejecutable(path.join(d, bin)));
}

/**
 * Lanza el gancho como `spawnSync(bin, args, opciones)` y devuelve lo mismo (`status`, `stdout`, `stderr`, `error`), con el
 * gancho fuera del árbol de quien corre el banco. El corte por tiempo da `ETIMEDOUT` y mata al gancho y a sus hijos; un
 * intérprete que no está da `ENOENT`, como antes.
 */
function lanzarGancho(bin, args, opciones, ctx) {
  // `ctx.platform` puede simular otro sistema para lo que el caso juzga; cómo se lanza un proceso lo decide el de verdad
  if (platformOf(ctx) === 'win32' || process.platform === 'win32') return spawnSync(bin, args, opciones);
  const sinLanzar = (code, detalle) => ({ status: null, stdout: '', stderr: '', error: Object.assign(new Error(`spawnSync ${bin} ${detalle || code}`), { code, path: bin }) });
  if (!lanzable(bin, opciones.env)) return sinLanzar('ENOENT');
  const leer = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return ''; } };
  const dir = fs.mkdtempSync(path.join(sandboxRoot(ctx), 'tycon-bench-lanza-'));
  const [e, o, r, c] = ['entrada', 'salida', 'error', 'codigo'].map((n) => path.join(dir, n));
  try {
    fs.writeFileSync(e, opciones.input == null ? '' : opciones.input);
    const madre = spawnSync(process.execPath, [DESPRENDER, 'madre', e, o, r, c, bin, ...args],
      { cwd: opciones.cwd, env: opciones.env, stdio: 'ignore', detached: true, timeout: 10000 });
    if (madre.error) return sinLanzar(madre.error.code || 'EIO', madre.error.message);
    // el ayudante que no arrancó (no está al lado del corredor, o no carga) no deja código: se dice ya, sin esperar el tope
    if (madre.status !== 0) return sinLanzar('EIO', `el ayudante ${path.basename(DESPRENDER)} salió con ${madre.status == null ? madre.signal : madre.status}`);
    const hasta = Date.now() + (opciones.timeout || 20000);
    for (;;) {
      const codigo = leer(c);
      if (/^\d+\n$/.test(codigo)) return { status: Number(codigo), stdout: leer(o), stderr: leer(r), error: undefined };
      if (Date.now() >= hasta) break;
      dormir(10);
    }
    // el gancho y sus hijos comparten el grupo de la madre (`detached`): se van todos, y se espera a que el sistema los
    // haya recogido (unos milisegundos), así el corredor no vuelve con el gancho todavía a la vista. Como corre en otra
    // sesión, cortar el banco con Ctrl-C no lo alcanza: un gancho colgado vive hasta que termina solo
    try { process.kill(-madre.pid, 'SIGKILL'); } catch (_) { /* ya no estaba */ }
    const recogido = Date.now() + 2000;
    for (;;) {
      try { process.kill(-madre.pid, 0); } catch (_) { break; }
      if (Date.now() >= recogido) break;
      dormir(10);
    }
    return { status: null, stdout: leer(o), stderr: leer(r), error: Object.assign(new Error(`spawnSync ${bin} ETIMEDOUT`), { code: 'ETIMEDOUT' }) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

let shellOfThisMachine = null;
/** El bash con que el banco prepara los casos y corre los hooks `.sh`: `{ path, source, reason }` de `findGitBash()`. */
function benchShell(ctx) {
  if (ctx && (ctx.platform || ctx.env || ctx.exists)) return findGitBash(ctx);
  if (!shellOfThisMachine) shellOfThisMachine = findGitBash();
  return shellOfThisMachine;
}

/**
 * Las formas en que puede llegar una misma ruta. En Windows: `C:\a\b` (la nativa), `C:/a/b` (la
 * que escribe casi todo guion) y `/c/a/b` (la de Git Bash). Fuera de Windows hay una sola, y las tres valen esa.
 */
function pathShapes(p, platform) {
  if (platform !== 'win32') return { BACKSLASH: p, SLASH: p, MSYS: p };
  const slash = toSlash(p);
  const drive = /^([A-Za-z]):(\/.*)?$/.exec(slash);
  return {
    BACKSLASH: slash.replace(/\//g, '\\'),
    SLASH: slash,
    MSYS: drive ? `/${drive[1].toLowerCase()}${drive[2] || '/'}` : slash,
  };
}

/**
 * 🔴 TODO lo que el banco le pasa a BASH —por una variable de entorno o pegado en el texto de un guion— va con barras
 * hacia adelante (`D:/a/b`), que en Windows entienden bash y node por igual. Una sola función, para que no haya dos reglas.
 * Con otra regla fallan dos cosas:
 *   · pegada en el texto de un guion, una `\` es un escape de bash y la ruta pierde sus barras;
 *   · por una variable sobrevive… hasta que la palabra trae un comodín: en `cp $TCG/scripts/x/*.js`, bash lee cada `\`
 *     como un escape del patrón, no encuentra nada, y la preparación de los casos falla.
 * `keys`: qué claves del mapa son rutas (sin `keys`, todas). Devuelve una copia; fuera de Windows, el mismo objeto.
 * Lo que va a un proceso de Node (el evento, el entorno de un hook `.js`) NO pasa por acá: sigue con la ruta nativa.
 */
const BASH_PATH_KEYS = ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR', 'TCG', 'SKILLS', 'FIXTURE',
  'SANDBOX_HOME', 'TYCON_GUIDES_DIR', GIT_BASH_VAR];
function forBash(map, ctx, keys = BASH_PATH_KEYS) {
  if (platformOf(ctx) !== 'win32') return map;
  const out = Object.assign({}, map);
  for (const k of keys || Object.keys(out)) if (typeof out[k] === 'string') out[k] = toSlash(out[k]);
  return out;
}

// Lo que cualquier proceso de Windows necesita de su entorno para arrancar. No hay carpetas de usuario acá: ésas
// las pone el sandbox.
const WINDOWS_SYSTEM_VARS = ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'ProgramFiles', 'ProgramFiles(x86)',
  'ProgramData', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS'];

/**
 * El entorno base de un caso: lo que ve el hook antes de lo que declaren el hook y el caso.
 * Fuera de Windows es, clave por clave, el de siempre. En Windows suma la carpeta de usuario como la busca cada
 * programa (USERPROFILE, y debajo APPDATA y LOCALAPPDATA), el temporal como lo busca Windows (TEMP y TMP), las
 * variables de sistema, y la ruta del bash hallado, para que un hook que lo necesite no vuelva a buscarlo.
 */
function isolationEnv({ sandbox, vars, ctx }) {
  const platform = platformOf(ctx);
  const from = (ctx && ctx.env) || process.env;
  const env = {
    PATH: from.PATH, HOME: vars.SANDBOX_HOME, TMPDIR: sandbox, TCG: vars.TCG, SKILLS: vars.SKILLS, GIT_CONFIG_NOSYSTEM: '1',
    FIXTURE: vars.FIXTURE, SANDBOX_HOME: vars.SANDBOX_HOME, TYCON_GUIDES_DIR: vars.TCG, LANG: 'en_US.UTF-8',
  };
  if (platform !== 'win32') return env;
  const win = path.win32;
  for (const k of Object.keys(from)) {
    if (k.toLowerCase() === 'path') env.PATH = from[k];
    if (WINDOWS_SYSTEM_VARS.some((w) => w.toLowerCase() === k.toLowerCase())) env[k] = from[k];
  }
  env.USERPROFILE = vars.SANDBOX_HOME;
  env.APPDATA = win.join(vars.SANDBOX_HOME, 'AppData', 'Roaming');
  env.LOCALAPPDATA = win.join(vars.SANDBOX_HOME, 'AppData', 'Local');
  env.TEMP = sandbox;
  env.TMP = sandbox;
  const shell = benchShell(ctx);
  if (shell.path) env[GIT_BASH_VAR] = shell.path;
  return env;
}

/**
 * En Windows, la carpeta de usuario la decide USERPROFILE: un caso que cambia HOME sin decir nada de USERPROFILE
 * quiere cambiar la carpeta de usuario, y se le sigue. Fuera de Windows no toca nada.
 */
function followHome(env, declared, ctx) {
  if (platformOf(ctx) !== 'win32') return env;
  if ('HOME' in declared && !('USERPROFILE' in declared)) env.USERPROFILE = env.HOME;
  return env;
}

/**
 * El entorno con que corre el hook de un caso: el del laboratorio, más lo que declaren el hook y el caso. Si el hook
 * es un guion de bash, en Windows sus rutas van con barras hacia adelante (`forBash`): las del laboratorio y las que
 * el caso declara con una variable del banco (`"X": "${FIXTURE}/ps.txt"`). A un hook de Node le llegan nativas.
 */
function hookEnv({ sandbox, vars, hookDef, caseDef, bash, ctx }) {
  const base = isolationEnv({ sandbox, vars, ctx });
  // un caso que pone su carpeta de programas falsos delante del PATH lo escribe `${FIXTURE}/bin${PATH_SEP}${BASE_PATH}`:
  // en Windows un PATH armado a mano (`…:/usr/bin:/bin`) deja al caso sin node ni pwsh. Sólo para hooks de Node: a uno
  // de bash le llegaría un «;» que no es su separador
  const conPath = () => {
    const clave = Object.keys(base).find((k) => k.toLowerCase() === 'path' && base[k]);
    return { ...vars, BASE_PATH: clave ? base[clave] : '', PATH_SEP: platformOf(ctx) === 'win32' ? ';' : ':' };
  };
  const declaredVars = bash ? forBash(vars, ctx, null) : conPath();
  const env = Object.assign(bash ? forBash(base, ctx) : base, substDeep(hookDef.env || {}, declaredVars), substDeep(caseDef.env || {}, declaredVars));
  return followHome(env, Object.assign({}, hookDef.env || {}, caseDef.env || {}), ctx);
}

function interpreterFor(script, ctx) {
  if (script.endsWith('.sh')) {
    // Fuera de Windows, `bash` por su nombre, como siempre. En Windows `bash` a secas puede ser el lanzador de WSL:
    // va la ruta del de Git, y el guion con barras hacia adelante (la forma que bash lee sin sorpresas).
    if (platformOf(ctx) !== 'win32') return ['bash', script];
    const shell = benchShell(ctx);
    if (!shell.path) throw missingGitBash(shell);
    return [shell.path, toSlash(script)];
  }
  if (script.endsWith('.py')) return ['python3', script];
  return [process.execPath, script];
}

/**
 * Un gancho lanzado como lo lanza el asistente en Windows: por PowerShell 7 (`pwsh -NoProfile -NonInteractive -Command
 * "<comando>"`) o por el bash de Git (`<bash> -c "<comando>"`), para un gancho que la lista no registra o un caso que
 * trae su guion o sus argumentos (`node "<guion>"`, o `bash "<guion>"` para uno de bash; uno registrado va con su
 * comando registrado: `registeredCommand`). El veredicto sale de lo que devuelve la consola: así se ve un
 * freno que sale con 2 y que la consola devuelve con otro código. `argv` es lo que se lanzaría directo
 * (`interpreterFor` y los argumentos). Null fuera de Windows o sin el bash de Git: no hay con qué lanzar.
 */
function launchArgv(launch, argv, ctx) {
  if (platformOf(ctx) !== 'win32') return null;
  const [bin, ...rest] = argv;
  const shell = benchShell(ctx);
  const isNode = bin === process.execPath || /(^|[\\/])node(\.exe)?$/i.test(String(bin));
  const isBash = Boolean(shell.path) && bin === shell.path;
  const winPath = (p) => /^[A-Za-z]:[\\/]/.test(String(p));
  if (launch === 'gitbash') {
    if (!shell.path) return null;
    const q = (t) => `"${String(winPath(t) ? toSlash(t) : t).replace(/[\\"$`]/g, (c) => `\\${c}`)}"`;
    const head = isNode ? 'node' : (isBash ? 'bash' : q(bin));
    return [shell.path, '-c', [head, ...rest.map(q)].join(' ')];
  }
  if (launch === 'pwsh') {
    const q = (t) => `"${String(t).replace(/[`"$]/g, (c) => `\`${c}`)}"`;
    const head = isNode ? 'node' : `& ${q(bin)}`;
    return [(ctx && ctx.pwsh) || 'pwsh', '-NoProfile', '-NonInteractive', '-Command', [head, ...rest.map(q)].join(' ')];
  }
  return null;
}

/**
 * El comando con que el instalador registra en Windows el gancho de un caso, o null: si la lista no lo registra (el
 * guion de un caso, como un `correr.sh` de juguete), o si el caso cambia el guion o los argumentos por su cuenta (lo
 * lanza como lo escribe, igual que sin `--launch`). Un freno de la entrada única de los frenos de consola se lanza por
 * la entrada, que es lo que corre en las máquinas, con ese freno solo. Lo arma la misma función que usa el aplicador
 * (`windowsHookCommand`), con el Node del arnés de esta máquina (el de la carpeta de usuario real, no la del caso): sin
 * él, la forma sin él. Si la lista lo registra más de una vez en el evento, va la entrada cuyo `matcher` alcanza la
 * herramienta del caso. Una ruta con un carácter que un shell leería mal no se lanza: el instalador no la registraría
 * (`NotMeasured`). `ctx.hooksList`, `ctx.interp` y `ctx.tree` reemplazan la lista, el Node y el árbol sólo en las
 * pruebas.
 */
let registeredCache = null;
function registeredCommand({ script, hookDef, caseDef }, ctx) {
  if (caseDef.script || caseDef.args || hookDef.args) return null;
  const A = require(path.join(TCG, 'scripts', 'setup', 'apply-hooks.js'));
  if (!registeredCache) registeredCache = {};
  const list = (ctx && ctx.hooksList) || registeredCache.list || (registeredCache.list = A.loadList(path.join(TCG, 'scripts', 'setup', 'hooks-list.json')));
  const file = toSlash(script).toLowerCase();
  const entries = (list.hooks || []).filter((h) => h.event === hookDef.event && !(h.platforms && h.platforms.windows === false)
    && file.endsWith(`/${A.specRepoPath(h.spec)}`.toLowerCase()));
  if (!entries.length) return null;
  const toolName = caseDef.stdin && caseDef.stdin.tool_name;
  const reaches = (m) => { try { return !m || new RegExp(`^(?:${m})$`).test(String(toolName || '')); } catch (_) { return false; } };
  // ninguna entrada alcanza la herramienta del caso: no hay comando registrado que la reciba, va armado aparte
  const entry = toolName ? entries.find((h) => reaches(h.matcher)) : entries[0];
  if (!entry) return null;
  const tree = (ctx && ctx.tree) || TCG;
  for (const p of [script, tree]) {
    const ch = A.unsafeChar(toSlash(p));
    if (ch) throw new NotMeasured(`NO MEDIDO: la ruta ${toSlash(p)} trae «${ch}», que un shell leería mal: el instalador no registraría este freno así`);
  }
  const interp = (ctx && ctx.interp) || registeredCache.interp
    || (registeredCache.interp = require(path.join(TCG, 'scripts', 'setup', 'harness', 'harness-node.js')).interpreter({ env: Object.assign({}, process.env, { HOME: REAL_HOME, USERPROFILE: REAL_HOME }), platform: 'win32' }));
  const o = { interp, floor: path.join(tree, 'scripts', 'lib', 'node-floor.js'), runSh: path.join(tree, 'scripts', 'lib', 'run-sh-hook.js') };
  if (A.isPreBashMember(entry)) {
    const entrada = { event: 'PreToolUse', effect: 'blocks', spec: A.PRE_BASH_SPEC, members: [{ file: script, matcher: entry.matcher || '' }] };
    return A.windowsHookCommand(entrada, path.join(tree, 'scripts', 'hooks', 'pre-bash.js'), o);
  }
  return A.windowsHookCommand(entry, script, o);
}

/** Un comando ya armado (el registrado), lanzado por PowerShell 7 o por el bash de Git como lo lanza el asistente. */
function launchCommand(launch, command, ctx) {
  if (platformOf(ctx) !== 'win32') return null;
  if (launch === 'gitbash') {
    const shell = benchShell(ctx);
    return shell.path ? [shell.path, '-c', command] : null;
  }
  if (launch === 'pwsh') return [(ctx && ctx.pwsh) || 'pwsh', '-NoProfile', '-NonInteractive', '-Command', command];
  return null;
}

/**
 * Lo que un gancho dijo en JSON por la salida estándar: si frenó (la respuesta «deny» o `decision: block`) con su motivo,
 * y los avisos que el asistente muestra (`systemMessage`, `additionalContext`).
 */
function saidInJson(stdout) {
  const out = { denied: false, deny: false, reason: '', notices: [] };
  const text = String(stdout || '');
  // el asistente lee la salida entera como un JSON: uno escrito en varios renglones cuenta igual que uno por renglón
  let whole = null;
  try { whole = JSON.parse(text); } catch (_) { /* no es un solo JSON: se lee renglón por renglón */ }
  for (const line of whole ? [text] : text.split('\n')) {
    let j = null;
    try { j = JSON.parse(line); } catch (_) { continue; }
    if (!j || typeof j !== 'object') continue;
    const h = j.hookSpecificOutput || {};
    if (h.permissionDecision === 'deny') { out.denied = true; out.deny = true; out.reason = [out.reason, h.permissionDecisionReason || ''].filter(Boolean).join('\n'); }
    if (j.decision === 'block') { out.denied = true; out.reason = [out.reason, j.reason || ''].filter(Boolean).join('\n'); }
    for (const t of [j.systemMessage, h.additionalContext]) if (typeof t === 'string' && t) out.notices.push(t);
  }
  return out;
}

/**
 * En un caso que no es de frenar (debe callar, debe correr, debe avisar), negar con la respuesta «deny» es frenar:
 * rojo, salvo que el caso la espere en su salida (`stdout_re` que la nombra). Sin esto, en Windows un freno que niega
 * con 0 pasaría por un caso que sólo mira el código de salida. `decision: block` no entra: en un cierre de turno o de
 * subagente es pedir que siga, no frenar una herramienta.
 */
function negoSinEsperarlo(seen, expect, failures) {
  const said = saidInJson(seen.stdout);
  if (!said.deny) return;
  const loEspera = (expect.stdout_re || []).some((re) => /deny|permissionDecision/.test(String(re)));
  if (!loEspera) failures.push(`negó con «deny» y el caso no lo espera · motivo: ${sinClaves(said.reason).slice(0, 200)}`);
}

/**
 * El motivo de una negativa que no viene del freno sino de quien lo lanza: el lanzador (`run-sh-hook.js`: «el freno X
 * no pudo correr: …») o el piso de Node (un Node viejo, que no corre el freno). Null si la negativa es del freno, o
 * si no hubo negativa.
 */
function launcherDenial(said) {
  if (!said || !said.deny) return null;
  const r = String(said.reason || '');
  // el lanzador (`no pudo correr: …`), la entrada única con el freno que murió (`… y su regla es frenar`) o que venció
  // (`no decidió a tiempo: el comando no corrió`) y el piso de Node con un Node viejo, o con un freno que se cortó o que
  // en Windows se cayó sin leer la entrada. El que salió con 2 frenó: ése es del freno
  return /el freno \S+ (?:no pudo correr(?::| y su regla es frenar)|no decidió a tiempo: el comando no corrió)/.test(r)
    || /^Node [^:\n]+: (el arnés necesita Node|el Node del arnés (?:también es viejo|se cortó)|no pude|el freno salió con código (?!2 )\d+ sin leer)/m.test(r) ? r : null;
}

/**
 * Lo que se juzga de un gancho. En Windows un freno dice «frené» de dos formas: salir con 2, o salir con 0 y la
 * respuesta «deny» o `decision: block` (el lanzador con `--gate`, la entrada única y el piso de Node contestan así,
 * porque PowerShell cambia el 2 por 1). Ahí, en un caso que espera 2, ese 0 con la respuesta cuenta como el 2, y su
 * motivo como la salida de error. Es una equivalencia exacta: un 0 sin la respuesta sigue rojo, la respuesta con otro
 * código sigue roja, y un caso que espera 0 no cambia. Con `launch`, lo que el asistente ve (el motivo y los avisos del
 * JSON) cuenta también como la salida de error. Fuera de Windows, el 2 es el 2.
 */
function judgedResult(res, caseDef, ctx, launch) {
  const said = saidInJson(res.stdout);
  const expect = caseDef.expect || {};
  const extra = [];
  let status = res.status;
  if (platformOf(ctx) === 'win32' && said.denied && res.status === 0 && expect.exit === 2) { status = 2; extra.push(said.reason); }
  else if (launch && said.denied) extra.push(said.reason);
  if (launch) extra.push(...said.notices);
  const text = extra.filter(Boolean);
  if (!text.length && status === res.status) return res;
  return Object.assign({}, res, { status, stderr: [res.stderr || '', ...text].filter(Boolean).join('\n') });
}

/**
 * Un comando de la preparación de un caso. Fuera de Windows va al shell por defecto, como siempre. En Windows el
 * shell por defecto es `cmd.exe`, que no entiende `mkdir -p` ni `printf`: va al bash de Git, y por un ARCHIVO —no por
 * `-c`— para no sumar otra capa de comillas entre Node, Windows y bash.
 */
function runSetup(cmd, { vars, env, ctx, index }) {
  if (platformOf(ctx) !== 'win32') {
    execSync(subst(cmd, vars), { cwd: vars.FIXTURE, env, stdio: VERBOSE ? 'inherit' : 'pipe' });
    return;
  }
  const shell = benchShell(ctx);
  if (!shell.path) throw missingGitBash(shell);
  const shellVars = forBash(vars, ctx, null);   // el texto del guion: toda variable del banco es una ruta
  const file = path.join(path.dirname(vars.FIXTURE), `setup-${index}.sh`);
  fs.writeFileSync(file, `${subst(cmd, shellVars)}\n`);
  const r = spawnSync(shell.path, [toSlash(file)], { cwd: vars.FIXTURE, env, encoding: 'utf8', stdio: VERBOSE ? 'inherit' : 'pipe' });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`Command failed: ${cmd}\n${r.stderr || ''}`.trim());
}

/**
 * Lo que la preparación de un caso recibe por el entorno, además del de la máquina. Fuera de Windows, lo de siempre.
 * En Windows suma las carpetas de usuario y el temporal del laboratorio, y —como la preparación corre en bash— todas
 * sus rutas van con barras hacia adelante (`forBash`).
 */
function setupEnv(vars, ctx) {
  const env = {
    GIT_CONFIG_NOSYSTEM: '1',
    HOME: vars.SANDBOX_HOME, TCG: vars.TCG, SKILLS: vars.SKILLS,
    FIXTURE: vars.FIXTURE, SANDBOX_HOME: vars.SANDBOX_HOME,
  };
  if (platformOf(ctx) !== 'win32') return env;
  // las mismas carpetas que aísla el caso (`isolationEnv`): la preparación tampoco hereda las de la máquina
  const win = path.win32;
  env.USERPROFILE = vars.SANDBOX_HOME;
  env.APPDATA = win.join(vars.SANDBOX_HOME, 'AppData', 'Roaming');
  env.LOCALAPPDATA = win.join(vars.SANDBOX_HOME, 'AppData', 'Local');
  env.TEMP = win.dirname(vars.FIXTURE);
  env.TMP = env.TEMP;
  return forBash(env, ctx);
}

/**
 * Dónde nacen los laboratorios. Fuera de Windows, `os.tmpdir()` tal cual. En Windows, esa carpeta por su nombre LARGO:
 * `os.tmpdir()` suele venir con la carpeta de usuario en su nombre corto (el de ocho letras, `NOMBRE~1`), que no es la misma cadena que devuelven git
 * y `realpath` para la misma carpeta — un control que compara rutas daría rojo por el laboratorio, no por él.
 */
function sandboxRoot(ctx) {
  const tmp = (ctx && ctx.tmpdir) || os.tmpdir();
  if (platformOf(ctx) !== 'win32') return tmp;
  try { return ((ctx && ctx.realpath) || fs.realpathSync.native)(tmp); } catch (_) { return tmp; }
}

/**
 * El ancla de /tmp del bash de Git, en Windows. El bash de Git monta /tmp sobre la temporal (TEMP) del PRIMER proceso
 * suyo que arranca, y todos los que arrancan mientras alguno sigue vivo comparten ese montaje. Cada caso corre con TEMP
 * en su laboratorio, que se borra al terminar el caso; un proceso que el caso deja vivo (el reloj de un freno, que duerme
 * su tope) deja el montaje apuntando a una carpeta borrada, y cada bash que arranca después escribe «could not find
 * /tmp, please create!» por su salida de error: un caso que debía callar sale rojo según qué caso corrió antes, y hasta
 * el git del final del trabajo de la CI lo escribe. El ancla es un bash
 * que arranca antes del primer caso, con TEMP en una carpeta fija que el banco nunca borra, y vive hasta el final: el
 * montaje queda siempre sobre esa carpeta. Como en Linux y en Mac, /tmp es una sola para todos los casos; la temporal
 * de cada caso (TMPDIR, y TEMP para los programas de Windows) sigue siendo suya.
 * Devuelve `{ stop }`, o null fuera de Windows, sin el bash de Git o si no se pudo lanzar. `ctx.anchorSpawn` reemplaza
 * al lanzamiento en las pruebas; sin él, sólo lanza en un Windows de verdad.
 */
const TMP_ANCHOR_DIR = 'tycon-bench-tmp';
/**
 * Dónde vive la carpeta fija del ancla: la temporal de la cuenta (`<casa>\AppData\Local\Temp`, la que Windows da por
 * defecto), no la de TEMP. Quien lanza el banco desde una suite le da su propia TEMP y mira que quede vacía al terminar;
 * la carpeta fija no se borra nunca, así que adentro de esa TEMP la suite saldría roja por un resto que no es suyo.
 * Con `ctx.tmpdir` (las pruebas), esa.
 */
function anchorRoot(ctx) {
  if (ctx && ctx.tmpdir) return sandboxRoot(ctx);
  try {
    const casa = require('../lib/real-home.js').casaDeLaCuenta();
    return sandboxRoot({ ...ctx, tmpdir: path.join(casa, 'AppData', 'Local', 'Temp') });
  } catch (_) { return sandboxRoot(ctx); }
}
const TMP_ANCHOR_READY_MS = 15000;
const TMP_ANCHOR_MAX_S = 4 * 60 * 60;
function tmpAnchor(ctx) {
  if (platformOf(ctx) !== 'win32') return null;
  const lanzar = ctx && ctx.anchorSpawn;
  if (!lanzar && process.platform !== 'win32') return null;
  const shell = benchShell(ctx);
  if (!shell.path) return null;
  try {
    const dir = path.join(anchorRoot(ctx), TMP_ANCHOR_DIR);
    fs.mkdirSync(dir, { recursive: true });
    const mark = path.join(dir, `ancla-${process.pid}-${require('crypto').randomBytes(4).toString('hex')}`);
    fs.writeFileSync(mark, '');
    // vive mientras esté su marca, con un tope por si el banco muere sin sacarla; avisa que arrancó con `<marca>.listo`
    const script = ': > "$1.listo"; i=0; while [ -e "$1" ] && [ "$i" -lt "$2" ]; do sleep 1; i=$((i+1)); done; rm -f "$1.listo"';
    const env = Object.assign({}, process.env, { TEMP: dir, TMP: dir });
    const opts = { env, stdio: 'ignore', windowsHide: true };
    const args = ['-c', script, 'ancla', toSlash(mark), String(TMP_ANCHOR_MAX_S)];
    const child = (lanzar || require('child_process').spawn)(shell.path, args, opts);
    if (child && typeof child.on === 'function') child.on('error', () => { /* sin ancla: el banco corre como antes */ });
    if (child && typeof child.unref === 'function') child.unref();
    // el primer caso no arranca hasta que el ancla tenga el montaje: si no, el montaje sería el de ese caso
    const ready = `${mark}.listo`;
    const espera = new Int32Array(new SharedArrayBuffer(4));
    const hasta = Date.now() + ((ctx && ctx.anchorReadyMs) || TMP_ANCHOR_READY_MS);
    while (!fs.existsSync(ready) && Date.now() < hasta) Atomics.wait(espera, 0, 0, 50);
    return {
      ready: fs.existsSync(ready),
      dir,
      stop() { try { fs.rmSync(mark, { force: true }); } catch (_) { /* el tope la corta */ } },
    };
  } catch (_) { return null; }
}

/**
 * Las variables con que se escribe un archivo del caso (`files`). Fuera de Windows, las de siempre. En Windows una
 * ruta nativa trae barras invertidas, y pegada tal cual rompe el archivo: en un JSON (`"C:\Users"` no se puede leer:
 * un `_marker.json` ilegible deja casos rojos) van escapadas, que es como las escribiría el propio control;
 * en lo demás —un guion de bash, un yaml— van con barras hacia adelante, que Windows también entiende.
 */
function fileVars(name, vars, ctx) {
  if (platformOf(ctx) !== 'win32') return vars;
  const json = /\.jsonl?$/i.test(String(name));
  const out = {};
  for (const [k, v] of Object.entries(vars)) out[k] = json ? String(v).replace(/\\/g, '\\\\') : toSlash(v);
  return out;
}

/** Lo que los casos llaman por su nombre y tiene que estar en el PATH con que corren. Sólo se mira en Windows. */
const CASE_TOOLS = ['git', 'node'];
function missingOnPath(ctx) {
  if (platformOf(ctx) !== 'win32') return [];
  const env = (ctx && ctx.env) || process.env;
  const exists = (ctx && ctx.exists) || ((p) => { try { return fs.statSync(p).isFile(); } catch (_) { return false; } });
  const key = Object.keys(env).filter((k) => k.toLowerCase() === 'path').find((k) => env[k]) || 'PATH';
  const dirs = String(env[key] || '').split(';').map((d) => d.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
  // en Windows las dos uniones son la misma; con Windows inyectado en otro sistema, la de ese sistema encuentra la carpeta
  return CASE_TOOLS.filter((t) => !dirs.some((d) => ['.exe', '.cmd', '.bat'].some((ext) => exists(path.win32.join(d, t + ext)) || exists(path.join(d, t + ext)))));
}

/**
 * Los rojos DECLARADOS del banco en Windows: `{ gaps: Map<caso, { closes, note, match }>, invalid, problem }`.
 *
 * Un hueco declara un caso (`bench:red:<guion>::<id>`), la tanda que lo cierra (`closes`) y POR QUÉ falla (`match`:
 * una expresión que TODOS los motivos de la falla tienen que cumplir). Un caso que está acá y falla por ese motivo es
 * un «rojo conocido»: se imprime aparte, no cuenta como rojo y no pone roja la corrida.
 *
 * 🔴 Sólo por ese motivo. Si el hueco se buscara por el NOMBRE del caso, un caso declarado quedaría «conocido» fallara
 * por lo que fallara: con su guion borrado, con su preparación rota o con el caso mal escrito, el banco saldría 0 y la
 * lista podría tapar un rojo nuevo. Por eso un caso declarado que falla por OTRO motivo es un rojo a secas (y lo
 * dice); uno que sale VERDE, o que ya no tiene caso que lo mida, es una lista vieja, y también es un rojo: el hueco
 * se saca.
 *
 * Un hueco INTERMITENTE (`"intermittent": true`) es un caso que en la Windows de la CI falla en unas ejecuciones y
 * pasa en otras sin que nada cambie: cuando falla por su motivo es un rojo conocido, y cuando sale verde no es una
 * lista vieja (se dice, y no pone roja la ejecución). Sin esto, el mismo renglón ponía en rojo la cola de cada pedido
 * con el caso en verde, y sacarlo, con el caso en rojo. Sigue pidiendo lo que lo cierra: la ficha que busca la causa.
 *
 * TODO hueco que lee el banco vence: lleva la fecha hasta la que vale (`"until": "AAAA-MM-DD"`, inclusive, en UTC, a 90
 * días como mucho). Los últimos 7 días el banco avisa que está por vencer, sin frenar; pasada la fecha deja de tapar la
 * falla (si el caso falla es un rojo nuevo; si pasa, no frena), y lo dice. Sin fecha, con una que no es una fecha o con
 * una a más de 90 días, el hueco está mal declarado y no tapa nada: sin vencimiento, una falla quedaría tapada para siempre.
 *
 * Un hueco sin tanda, sin `match` o con un `match` que no es una expresión válida no tapa nada (`invalid`); una lista
 * ilegible, tampoco (`problem`). Fuera de Windows no se mira: la lista es de lo que no anda en Windows.
 */
// lo que cierra un hueco: una tanda de la medición de Windows (W1 a W8), una ficha (T-<número>) o una historia (<épica>.<número>)
const GAP_CLOSES = /^(W[1-8]|T-\d+|\d+\.\d+)$/;
const DAY_MS = 24 * 60 * 60 * 1000;
// cuántos días antes de vencer avisa un hueco, y a cuántos días como mucho puede estar su fecha
const INTERMITTENT_WARN_DAYS = 7;
const INTERMITTENT_MAX_DAYS = 90;
/**
 * En qué está la fecha de un hueco a una hora dada (en milisegundos): `active`, `soon` (vence en 7 días o menos),
 * `expired` (pasó su fecha) o `invalid` (sin fecha, con una que no existe o con una a más de 90 días).
 * Vale hasta el fin del día de `until`, en UTC.
 */
function intermittentState(until, nowMs) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof until === 'string' ? until : '');
  if (!m) return 'invalid';
  const start = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // un día que el mes no tiene (un 31 de febrero) no es el que el calendario devuelve
  if (new Date(start).toISOString().slice(0, 10) !== m[0]) return 'invalid';
  const end = start + DAY_MS;
  if (nowMs >= end) return 'expired';
  if (end - nowMs > (INTERMITTENT_MAX_DAYS + 1) * DAY_MS) return 'invalid';
  return end - nowMs <= INTERMITTENT_WARN_DAYS * DAY_MS ? 'soon' : 'active';
}
function knownGaps(ctx, file = KNOWN_GAPS_FILE) {
  const none = { gaps: new Map(), fire: new Map(), invalid: [], expired: [], problem: null };
  if (platformOf(ctx) !== 'win32' || !file) return none;
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return e.code === 'ENOENT' ? none : { ...none, problem: e.message }; }
  let doc;
  try { doc = JSON.parse(text); } catch (e) { return { ...none, problem: e.message }; }
  if (!doc || !Array.isArray(doc.gaps)) return { ...none, problem: 'no trae «gaps»' };
  const gaps = new Map();
  // la hora contra la que vence un hueco: la del reloj, o la que trae el contexto
  const now = ctx && typeof ctx.now === 'number' ? ctx.now : Date.now();
  const expired = [];
  // `fire:<consola>:<gancho>`: un freno que, lanzado por esa consola, no frena (o no se puede medir) por un motivo dicho
  const fire = new Map();
  const invalid = [];
  for (const g of doc.gaps) {
    const id = String((g && g.id) || '');
    const f = /^fire:((?:pwsh|gitbash):.+)$/.exec(id);
    const m = f || /^bench:red:(.+)$/.exec(id);
    if (!m) continue;   // un hueco de otro paso de la medición: no es del banco
    const key = m[1];
    let match = null;
    try { match = typeof g.match === 'string' && g.match ? new RegExp(g.match) : null; } catch (_) { match = null; }
    const state = intermittentState(g.until, now);
    const declared = GAP_CLOSES.test(String(g.closes || '')) && String(g.note || '').trim() !== '' && state !== 'invalid'
      && (f || match)
      // la marca de intermitente vale sólo escrita `true` o `false`: un texto o un número está mal declarado
      && (f || g.intermittent === undefined || typeof g.intermittent === 'boolean');
    if (!declared) { invalid.push(key); continue; }
    if (state === 'expired') { expired.push({ key, id: f ? id : key, closes: g.closes, until: g.until, intermittent: g.intermittent === true }); continue; }
    const gap = { closes: g.closes, note: String(g.note), until: g.until, ...(state === 'soon' ? { soon: true } : {}) };
    if (f) fire.set(key, gap);
    else gaps.set(key, { ...gap, match, ...(g.intermittent === true ? { intermittent: true } : {}) });
  }
  return { gaps, fire, invalid, expired, problem: null };
}

/**
 * ¿Hay con qué medir en esta máquina? `null` si sí; si no, el motivo en una línea. Sólo puede decir que no en Windows:
 *   · sin el bash de Git no se puede preparar un caso ni correr un hook de bash;
 *   · con el bash pero sin `git` o `node` en el PATH de los casos, cada caso falla por el entorno y no por el control.
 *     Pasa en un agente con Git instalado en su carpeta por defecto y fuera del PATH: cientos de rojos y de verdes que
 *     no dicen nada. Los hooks y las preparaciones los llaman por su nombre.
 */
function cannotMeasure(ctx) {
  if (platformOf(ctx) !== 'win32') return null;
  const shell = benchShell(ctx);
  if (!shell.path) return `falta Git for Windows — ${shell.reason}`;
  const missing = missingOnPath(ctx);
  if (!missing.length) return null;
  const what = missing.map((t) => `\`${t}\``).join(' y ');
  const head = missing.includes('git') ? 'falta Git for Windows en el PATH' : `falta ${missing.join(' y ')} en el PATH`;
  return `${head} — el bash de Git está (${shell.path}), pero ${what} no ${missing.length > 1 ? 'están' : 'está'} en el PATH con que corren los casos, y los hooks y las preparaciones ${missing.length > 1 ? 'los' : 'lo'} llaman por su nombre`;
}

/** ¿Se puede lanzar por esa consola acá? `null` si sí; si no, el motivo. Sólo en Windows, y con la consola a mano. */
function cannotLaunch(launch, ctx) {
  if (platformOf(ctx) !== 'win32') return `lanzar por ${launch} es lo que hace el asistente en Windows, y esto es ${platformOf(ctx)}`;
  if (launch === 'gitbash') return benchShell(ctx).path ? null : `falta el bash de Git — ${benchShell(ctx).reason}`;
  if (ctx && ctx.pwsh) return null;
  const r = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  return r.status === 0 ? null : `falta PowerShell 7 (pwsh): ${r.error ? r.error.code || r.error.message : `salió ${r.status}`}`;
}

function mkFixture(caseDef, vars, ctx) {
  // files: { "ruta/relativa": "contenido" }  ·  setup: [comandos shell, cwd=fixture]
  for (const [rel, content] of Object.entries(caseDef.files || {})) {
    const p = path.join(vars.FIXTURE, subst(rel, vars));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, subst(content, fileVars(rel, vars, ctx)));
  }
  // lo que el caso declara con una variable del banco también va a bash: por la misma función
  const declared = substDeep(caseDef.env || {}, forBash(vars, ctx, null));
  // una variable armada sobre `${BASE_PATH}` es para el hook de Node (ver hookEnv): la preparación crea los programas
  // falsos, no los usa, y sigue con el PATH del banco en vez de uno con la variable sin reemplazar
  for (const [k, v] of Object.entries(caseDef.env || {})) if (/\$\{BASE_PATH\}/.test(String(v))) delete declared[k];
  for (const [index, cmd] of (caseDef.setup || []).entries()) {
    // `sinGitDelPadre`: el `git` del setup de un caso NO puede escribir en el repo que lanzó el
    // banco. Ver `lib/clean-git-env.js`, que usa también el corredor de advisors.
    const env = sinGitDelPadre(setupEnv(vars, ctx), declared);
    runSetup(cmd, { vars, env: followHome(env, declared, ctx), ctx, index });
  }
}

// Claves de `expect` que el chequeo recorre con `for…of`. Una LISTA es el único tipo que
// significa lo que el autor quiso decir.
const EXPECT_LISTAS = ['stderr_re', 'stdout_re', 'stdout_not_re', 'stderr_not_re', 'file_exists', 'file_absent',
  'file_contains', 'file_not_contains', 'dir_has_file'];

function checkExpect(expect, res, vars, failures) {
  const stdout = res.stdout || '';
  const stderr = res.stderr || '';
  // 🔴 UN CASO MAL ESCRITO TIENE QUE FALLAR, NO PASAR. Estas claves se recorren con `for…of`; escribirlas como
  // STRING en vez de lista no es un error de tipos en JS: itera CARÁCTER POR CARÁCTER, y cada letra suelta usada como
  // expresión regular matchea casi cualquier salida. O sea que el caso pasa SIEMPRE, diga lo que diga — un caso que
  // no puede fallar, contado como cobertura.
  for (const k of EXPECT_LISTAS) {
    if (k in expect && !Array.isArray(expect[k])) {
      failures.push(`caso MAL ESCRITO: \`expect.${k}\` tiene que ser una lista y es ${typeof expect[k]} — un string se itera letra por letra y el caso pasaría siempre`);
    }
  }
  if ('exit' in expect && res.status !== expect.exit)
    failures.push(`exit=${res.status} esperado=${expect.exit}${stderr ? ` · stderr: ${sinClaves(stderr).slice(0, 200)}` : ''}`);
  for (const re of expect.stderr_re || [])
    if (!new RegExp(subst(re, vars), 'im').test(stderr)) failures.push(`stderr no matchea /${re}/`);
  for (const re of expect.stdout_re || [])
    if (!new RegExp(subst(re, vars), 'im').test(stdout)) failures.push(`stdout no matchea /${re}/`);
  for (const re of expect.stdout_not_re || [])
    if (new RegExp(subst(re, vars), 'im').test(stdout)) failures.push(`stdout matchea /${re}/ y no debía`);
  for (const re of expect.stderr_not_re || [])
    if (new RegExp(subst(re, vars), 'im').test(stderr)) failures.push(`stderr matchea /${re}/ y no debía`);
  if (expect.stdout_empty && stdout.trim() !== '') failures.push(`stdout no vacío: ${stdout.slice(0, 120)}`);
  for (const f of expect.file_exists || []) {
    const p = subst(f, vars);
    if (!fs.existsSync(p)) failures.push(`falta evidencia: ${p}`);
  }
  for (const f of expect.file_absent || []) {
    const p = subst(f, vars);
    if (fs.existsSync(p)) failures.push(`existe y no debía: ${p}`);
  }
  for (const fc of expect.file_contains || []) {
    const p = subst(fc.path, vars);
    if (!fs.existsSync(p)) { failures.push(`falta evidencia: ${p}`); continue; }
    const body = fs.readFileSync(p, 'utf8');
    if (!new RegExp(subst(fc.re, vars), 'im').test(body)) failures.push(`${p} no matchea /${fc.re}/`);
  }
  for (const fc of expect.file_not_contains || []) {
    const p = subst(fc.path, vars);
    if (!fs.existsSync(p)) continue;
    const body = fs.readFileSync(p, 'utf8');
    if (new RegExp(subst(fc.re, vars), 'im').test(body)) failures.push(`${p} matchea /${fc.re}/ y no debía`);
  }
  // glob mínimo: dir + sufijo (evidencia con nombre variable, ej long/<ISO>.md)
  for (const g of expect.dir_has_file || []) {
    const dir = subst(g.dir, vars);
    const okDir = fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.endsWith(g.suffix || ''));
    if (!okDir) failures.push(`sin archivos *${g.suffix || ''} en ${dir}`);
  }
}

/**
 * Cómo frena un cartel, en este orden: `comando` si nombra un `.js` o un `.sh` seguido de un subcomando o de una opción
 * (un comando de firma incluido); si no, `llano` si trae un renglón de salida («Cómo seguir:», «Usá», «Corré», «Pedile»,
 * «Alternativa:», «Salida:», «Si querés»); si no, `callejon`. Es una heurística: un cartel que da su salida con otras
 * palabras cuenta como callejón. Por eso la forma pedida para un freno nuevo es el renglón «Cómo seguir: …», y
 * un callejón que no está en la deuda (`way-forward-debt.json`) pone rojo el caso.
 */
function clasificarCartel(texto) {
  // un cartel que sale en JSON (`decision: block`, `permissionDecision: deny`) trae sus saltos de línea escapados
  const t = String(texto || '').replace(/\\n/g, '\n');
  // un guion que se puede correr: detrás de `node`, `bash` o `sh`, o escrito con su ruta. Nombrado en prosa («no salió
  // pipeline.js de …») no da salida
  // (la ruta entre comillas puede llevar espacios, y en Windows separa con «\»)
  if (/(?:\b(?:node|bash|sh)\s+(?:"[^"]*|'[^']*|[^\s"']*)|["'][^"']*[\\/][^"'\\/]*|[^\s"']*[\\/][^\s"'\\/]*)\.(?:js|sh)["']? (?:[a-z][a-z0-9-]*|--[a-z])/.test(t)) return 'comando';
  if (/^[\s>·•*(-]*(?:Cómo seguir:|Usá|Corré|Pedile|Alternativa:|Salida:|Si querés)/mi.test(t)) return 'llano';
  return 'callejon';
}

/**
 * La deuda de los frenos sin salida: `{ apply, keys: Set(<gancho>::<id>), problem }`. `apply` es falso sin archivo que
 * leer (otra lista de casos): ahí sólo se mide. Una deuda ilegible no tapa nada: se exige igual y se dice el problema.
 */
function wayForwardDebt() {
  const none = { apply: false, keys: new Set(), problem: null };
  if (!WAY_FORWARD_DEBT_FILE) return none;
  let doc;
  try { doc = JSON.parse(fs.readFileSync(WAY_FORWARD_DEBT_FILE, 'utf8')); } catch (e) {
    return { apply: true, keys: new Set(), problem: e.code === 'ENOENT' ? 'no está' : e.message };
  }
  const keys = new Set();
  for (const [hook, ids] of Object.entries((doc && doc.cases) || {})) for (const id of Array.isArray(ids) ? ids : []) keys.add(`${hook}::${id}`);
  return { apply: true, keys, problem: doc && doc.cases ? null : 'no trae «cases»' };
}
const SIN_SALIDA = 'frena sin decir cómo seguir: sumale al cartel un renglón «Cómo seguir: …» con el comando, el archivo o a quién pedirle';

function runCase(tool, hookDef, caseDef, ctx) {
  const sandbox = fs.mkdtempSync(path.join(sandboxRoot(ctx), 'tycon-bench-'));
  const SANDBOX_HOME = path.join(sandbox, 'home');
  const FIXTURE = path.join(sandbox, 'fixture');
  fs.mkdirSync(TH.claudeDir(SANDBOX_HOME), { recursive: true });
  fs.mkdirSync(FIXTURE, { recursive: true });
  // 🔴 El git del SANDBOX no hereda el de la máquina. Un caso puede estar rojo en el nocturno de Azure y verde en la
  // Mac del dev por una diferencia que no tiene nada que ver con el control: `git init --bare` toma el nombre de la
  // rama de `init.defaultBranch`, y en macOS lo fija el gitconfig del SISTEMA que trae Xcode
  // (/Library/Developer/CommandLineTools/…/gitconfig → main) mientras que en el agente Linux no existe y git cae en
  // `master`. El remoto queda con HEAD apuntando a una rama inexistente, el clon no puede hacer checkout y el `push
  // origin main` muere con «src refspec main does not match any». Es el caso de «un test que pasa sólo en la máquina
  // del autor». Acá se corta de raíz: el sandbox ignora el gitconfig del sistema (GIT_CONFIG_NOSYSTEM, en los dos
  // entornos) y trae el suyo, así que un caso se comporta igual en cualquier máquina. Red:
  // bench-git-deterministic.test.sh.
  fs.writeFileSync(path.join(SANDBOX_HOME, '.gitconfig'), '[init]\n\tdefaultBranch = main\n');
  // `${NODE}`: el node que corre el banco, para la preparación de un caso que achica el PATH (un `az` de mentira)
  // `${BENCH_PID}`: un proceso vivo mientras corre el caso, el del banco, para la sesión que un caso da por viva (el
  // proceso 1 existe en Linux y en la Mac, no en Windows)
  const vars = { TCG, SKILLS, HOME: SANDBOX_HOME, SANDBOX_HOME, FIXTURE, REAL_HOME, NODE: process.execPath, BENCH_PID: String(process.pid) };
  // el nombre del lugar del arnés, de place.js: los casos gemelos con el nombre público lo usan como
  // `${PLACE_NAME}` y nunca lo escriben (el nombre del repo público vive sólo en public-repos.json)
  if (PLACE_NAME) vars.PLACE_NAME = PLACE_NAME;
  // La misma carpeta del caso, y la de usuario, escritas de las tres formas en que puede llegar una ruta en Windows (fuera
  // de Windows, las tres son la de siempre): las usan los casos de los portones que deciden por ruta, y los que escriben
  // la ruta dentro de un comando de bash, donde la nativa no sirve (su `\` es un escape: `${FIXTURE_SLASH}`).
  for (const [shape, value] of Object.entries(pathShapes(FIXTURE, platformOf(ctx)))) vars[`FIXTURE_${shape}`] = value;
  for (const [shape, value] of Object.entries(pathShapes(SANDBOX_HOME, platformOf(ctx)))) vars[`SANDBOX_HOME_${shape}`] = value;
  const failures = [];
  let leftover = null;   // la carpeta del caso que quedó ocupada en Windows (ver el borrado, al final)
  let res = { status: null, stdout: '', stderr: '' };
  let launchedAs = null;
  let seen = null;        // lo que se juzga (judgedResult): también el cartel, no la salida cruda
  try {
    mkFixture(caseDef, vars, ctx);
    const script = subst(caseDef.script || hookDef.script, vars);
    if (!fs.existsSync(script)) throw new Error(`script no existe: ${script}`);
    const stdin = buildStdin(tool, hookDef.event, caseDef.stdin, vars);
    // un caso puede pasarle argumentos al guion (`args`, con las variables del banco), después de la ruta: así se lanza
    // un hook como lo registra el aplicador, por ejemplo el piso de Node con `--gate <freno>`
    const direct = [...interpreterFor(script, ctx), ...(caseDef.args || hookDef.args || []).map((a) => subst(String(a), vars))];
    const launch = (ctx && ctx.launch) || LAUNCH;
    const registered = launch ? registeredCommand({ script, hookDef, caseDef }, ctx) : null;
    const viaShell = launch ? (registered ? launchCommand(launch, registered, ctx) : launchArgv(launch, direct, ctx)) : null;
    if (launch && !viaShell) throw new NotMeasured(`NO MEDIDO: no hay con qué lanzar el gancho por ${launch} en este sistema`);
    if (launch) launchedAs = registered ? 'comando registrado' : 'armado aparte (sin registro para su herramienta, o el caso trae su guion o sus argumentos)';
    const [bin, ...pre] = viaShell || direct;
    const opciones = {
      input: JSON.stringify(stdin),
      cwd: FIXTURE,
      encoding: 'utf8',
      timeout: (caseDef.timeout_s || 20) * 1000,
      env: hookEnv({ sandbox, vars, hookDef, caseDef, bash: script.endsWith('.sh'), ctx }),
    };
    res = lanzarGancho(bin, [...pre], opciones, ctx);
    // 🔴 Un TIEMPO AGOTADO no es "el control falló": es "no pude medirlo". Contarlo como rojo y como regresión vs la
    // línea de base haría que, como el corte son 20 s por caso, bastara con que la máquina estuviera cargada —la
    // corrida completa son cientos de casos, y el dev suele estar trabajando— para que dos casos del grabador de
    // instintos aparecieran rojos, aunque corridos solos dan verde. El aviso del arranque gritaría "regresiones"
    // durante días sin un solo defecto detrás, que es como se le enseña a la gente a no mirarlo.
    // Se reintenta UNA vez (un tropiezo se ayuda; una caída no se amplifica — misma regla que el
    // reintento del registro de avisos) y recién ahí se declara NO MEDIDO, que no es verde ni
    // rojo: es su propio estado, contado y dicho aparte.
    if (res.error && res.error.code === 'ETIMEDOUT') {
      res = lanzarGancho(bin, [...pre], opciones, ctx);
      if (res.error && res.error.code === 'ETIMEDOUT') {
        return {
          pass: false,
          nomedido: true,
          failures: [`NO MEDIDO: se agotaron los ${(caseDef.timeout_s || 20)} s dos veces (¿máquina cargada?) — no dice nada sobre el control`],
          exit: null,
        };
      }
    }
    // 🔴 Un hook que SE VA SIN LEER su entrada no es un rojo. Los hooks "quiet" —el opt-in apagado, el comando que no es
    // el suyo— salen en las primeras líneas, antes de leer stdin. Si el corredor todavía está escribiendo la entrada
    // cuando el proceso cierra, el sistema devuelve EPIPE (EOF en Windows): en una Mac el buffer del pipe se lo traga y nunca se ve; en
    // ubuntu aparece como "ERROR: spawnSync bash EPIPE" y una paridad rota, sobre un caso que en las dos herramientas
    // hace exactamente lo que promete. El proceso SÍ corrió y SÍ terminó (hay `status`): se evalúa lo que hizo, como a
    // cualquier otro.
    // Uno que no arrancó o que cortó una señal no trae código: sigue siendo un error. Escrito acá y no con
    // `scripts/lib/script-output.js`: el corredor se copia solo a otros árboles, que no lo traen.
    const entradaCerrada = res.error && (res.error.code === 'EPIPE' || (process.platform === 'win32' && res.error.code === 'EOF'));
    if (entradaCerrada && typeof res.status === 'number' && !res.signal) res.error = null;
    if (res.error) throw res.error;
    // por el comando registrado, el lanzador y el piso de Node también niegan cuando el freno NO corrió (sin Git Bash,
    // sin el archivo, con un Node viejo): esa negativa no dice nada del freno, y contarla como «frenó» daría un verde sin medir
    const negadoSinCorrer = registered ? launcherDenial(saidInJson(res.stdout)) : null;
    if (negadoSinCorrer) throw new NotMeasured(`NO MEDIDO: el freno no corrió por el comando registrado — ${sinClaves(negadoSinCorrer).slice(0, 200)}`);

    const expect = caseDef.expect || {};
    // lo que se juzga: en Windows, un 0 con la respuesta «deny» cuenta como el 2 que el caso espera (judgedResult)
    seen = judgedResult(res, caseDef, ctx, launch);
    switch (caseDef.type) {
      case 'must-block': {
        const jsonBlock = /"decision"\s*:\s*"block"|"permissionDecision"\s*:\s*"deny"/.test(seen.stdout || '');
        if (seen.status !== 2 && !jsonBlock)
          failures.push(`NO bloqueó (exit=${seen.status}, sin decision:block)`);
        checkExpect(expect, seen, vars, failures);
        break;
      }
      case 'must-not-block': {
        if (seen.status === 2) failures.push(`bloqueó y no debía · stderr: ${sinClaves(seen.stderr).slice(0, 200)}`);
        else if (seen.status !== 0) failures.push(`exit=${seen.status} (esperado 0)`);
        if (/"decision"\s*:\s*"block"/.test(seen.stdout || '')) failures.push('emitió decision:block y no debía');
        // simétrico con «debe frenar», que acepta la respuesta «deny»: negar con ella y 0 también es frenar
        if (saidInJson(seen.stdout).deny) failures.push(`negó con «deny» y no debía · motivo: ${sinClaves(saidInJson(seen.stdout).reason).slice(0, 200)}`);
        checkExpect(expect, seen, vars, failures);
        break;
      }
      case 'must-run':
      case 'must-emit': {
        if (seen.status !== 0 && !('exit' in expect)) failures.push(`exit=${seen.status} (esperado 0)`);
        // `stderr_re` TAMBIÉN es evidencia: los avisos de varios hooks salen por stderr, y rechazar como "sin
        // constancia" un must-run que los asserta obligaría a inventar un archivo para probar algo que el stderr ya
        // prueba.
        const hasEvidence = ['stdout_re', 'stderr_re', 'file_exists', 'file_contains', 'dir_has_file', 'file_absent', 'file_not_contains'].some(
          (k) => (expect[k] || []).length > 0
        );
        if (!hasEvidence) failures.push('caso sin aserción de evidencia — "salió limpio" sin constancia = falla del CASO');
        checkExpect(expect, seen, vars, failures);
        negoSinEsperarlo(seen, expect, failures);
        break;
      }
      case 'must-stay-quiet': {
        if (seen.status !== 0) failures.push(`exit=${seen.status} (esperado 0)`);
        checkExpect(Object.assign({ stdout_empty: !expect.stdout_not_re && !expect.stdout_re }, expect), seen, vars, failures);
        negoSinEsperarlo(seen, expect, failures);
        break;
      }
      default:
        failures.push(`type desconocido: ${caseDef.type}`);
    }
  } catch (e) {
    if (e instanceof NotMeasured) return { pass: false, nomedido: true, failures: [e.message], exit: null };
    failures.push(`ERROR: ${e.message}`);
  } finally {
    // un caso que arma su situación con `chmod 000` deja carpetas a las que no se puede entrar: sin devolverles los
    // permisos el borrado falla y la carpeta del caso queda. Un archivo todavía abierto se reintenta. Si igual no se puede
    // borrar, se dice por stderr (los caminos que ya devolvieron su resultado no ven este `failures`) y el caso sale rojo,
    // salvo en Windows con la carpeta ocupada: ahí un proceso que lanzó el caso la retiene después de terminar, eso no dice
    // nada del freno, y la carpeta (temporal, en una máquina descartable) se deja con un aviso
    restorePermissions(sandbox);
    const win = platformOf(ctx) === 'win32';
    const retries = process.platform === 'win32' ? { maxRetries: 5, retryDelay: 200 } : { maxRetries: 3, retryDelay: 100 };
    try { fs.rmSync(sandbox, { recursive: true, force: true, ...retries }); } catch (e) {
      const code = e && e.code;
      const why = `no pude borrar la carpeta del caso (${sandbox}): ${code || (e && e.message) || e}`;
      if (win && ['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(code)) {
        process.stderr.write(`⚠ banco: ${why} — queda ocupada en Windows; el caso vale por lo que dio el freno\n`);
        leftover = why;
      } else {
        process.stderr.write(`⚠ banco: ${why}\n`);
        failures.push(why);
      }
    }
  }
  // cómo frena el cartel de un caso que frena: se mide, no se juzga
  // sobre lo juzgado: en Windows el motivo de la respuesta «deny» ya viene decodificado, sin las comillas escapadas del JSON
  const juzgado = seen || res;
  const cartel = caseDef.type === 'must-block' && juzgado ? clasificarCartel(`${juzgado.stderr || ''}\n${juzgado.stdout || ''}`) : undefined;
  const muestra = muestraDeLaSalida(failures, res);
  // con `--launch`, con qué comando corrió: el registrado, o el armado aparte (gancho sin registro, o caso con su guion)
  const lanzado = launchedAs ? { lanzado: launchedAs } : {};
  return { pass: failures.length === 0, failures, exit: res.status, ...lanzado, ...(cartel ? { cartel } : {}), ...(muestra ? { muestra } : {}), ...(leftover ? { leftover } : {}) };
}

/**
 * Lo que salió, cuando el caso buscaba un texto en una salida y no estaba, o no lo quería y estaba (un gancho que debía
 * callar y escribió): los primeros 200 caracteres de esa salida, en un renglón. Va aparte del motivo del fallo, que
 * queda igual (la lista de rojos conocidos lo reconoce por su texto). Null si ningún fallo es de un texto.
 */
/**
 * Un texto sin lo que no puede salir a un registro: una llave privada con todo lo que le sigue, las claves con forma de
 * proveedor y el usuario y la clave de una dirección (hasta la última arroba antes de la ruta). El banco también corre
 * copiado a un árbol que no trae la pieza de las formas de las claves: ahí no se muestra nada, y se dice.
 */
const SIN_MOSTRAR = '(no se muestra: falta la pieza que tapa las claves)';
const SIN_CLAVES_MAX = 4000;
function sinClaves(text) {
  let redactShapes;
  try { ({ redactShapes } = require(path.join(__dirname, '..', 'lib', 'provider-secret-shapes.js'))); } catch (_) { return SIN_MOSTRAR; }
  if (typeof redactShapes !== 'function') return SIN_MOSTRAR;
  // Sólo el principio: de la muestra se ven 200 caracteres, y buscar una dirección en un texto de un mega tarda minutos.
  // Los blancos se juntan antes de cortar, así lo que se ve queda siempre lejos del tope; y la palabra que el tope parte
  // por la mitad (una clave, la credencial de una dirección) se descarta: sin su forma entera no se taparía.
  const whole = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  const head = whole.length > SIN_CLAVES_MAX ? whole.slice(0, SIN_CLAVES_MAX).replace(/\S+$/, '') : whole;
  return redactShapes(head.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----.*/, '***'))
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/]*@/gi, '$1***@');
}
function muestraDeLaSalida(failures, res) {
  if (!res) return null;
  // las claves se tapan sobre el texto entero, antes de cortar: una clave partida por el corte ya no tiene su forma y
  // saldría a la vista, y la muestra llega al resumen del pedido
  const corta = (t) => {
    const s = sinClaves(t).trim();
    if (s) return s.slice(0, 200);
    return String(t || '').trim() ? '(no se muestra: empieza con una palabra más larga que el tope)' : '(vacía)';
  };
  const m = {};
  const deTexto = (salida) => failures.some((f) => String(f).startsWith(`${salida} no matchea /`)
    || (String(f).startsWith(`${salida} matchea /`) && String(f).endsWith(' y no debía')));
  if (deTexto('stdout')) m.stdout = corta(res.stdout);
  if (deTexto('stderr')) m.stderr = corta(res.stderr);
  return Object.keys(m).length ? m : null;
}

/** Devuelve a cada carpeta de `dir` el permiso de entrar y escribir (sin seguir enlaces). Nunca tira. */
function restorePermissions(dir) {
  let st;
  try { st = fs.lstatSync(dir); } catch (_) { return; }
  if (!st.isDirectory()) return;
  try { fs.chmodSync(dir, 0o700); } catch (_) { /* si no se puede, el borrado lo dice */ }
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { return; }
  for (const n of names) restorePermissions(path.join(dir, n));
}

// ---------- main ----------
// 🔴 La identidad de un caso es `<archivo del script>::<id>`, NO la prosa del hook. Si la clave incluyera la
// descripción para humanos ("branch-guard-notice.js (repos del arnés fuera de main, …)"), editar esa frase —que pasa
// cada vez que la pieza crece— renombraría todos sus casos: los viejos figurarían como DESAPARECIDOS de la línea de
// base y se contarían como regresiones, y los nuevos entrarían sin historia. El nombre del archivo del script sí es
// estable: cambiarlo ES un cambio. `script::id` da una clave única por caso (el id solo no alcanza: hay repetidos,
// algunos dentro del mismo archivo). La prosa sigue en `--list`, como texto.
function claveDeCaso(h, c) {
  return `${path.basename(String(h.script || h.hook))}::${c.id}`;
}
function loadCaseFiles() {
  if (!fs.existsSync(CASES_DIR)) return [];
  return fs
    .readdirSync(CASES_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .flatMap((f) => {
      const raw = JSON.parse(fs.readFileSync(path.join(CASES_DIR, f), 'utf8'));
      const defs = Array.isArray(raw.hooks) ? raw.hooks : [raw];
      for (const d of defs) d.__file = f;
      return defs;
    });
}

/** El banco, con el ancla de /tmp prendida mientras corren los casos en Windows (`tmpAnchor`). */
function main(ctx) {
  if (LIST) return correrBanco(ctx);
  const ancla = tmpAnchor(ctx);
  // sin el ancla lista, /tmp del bash de Git queda sobre otra temporal y `pwd` adentro de un caso puede dar `/tmp/…`, que
  // la regla de rutas no traduce: los casos que arman su registro con `pwd` darían rojo sin que el freno tenga la culpa
  if (ancla && !ancla.ready) process.stderr.write(`⚠️ el ancla de /tmp del bash de Git no quedó lista en ${Math.round(((ctx && ctx.anchorReadyMs) || TMP_ANCHOR_READY_MS) / 1000)} s: un caso que escribe su carpeta con pwd puede dar rojo por eso (corré el banco desde una consola sin otro bash de Git abierto)\n`);
  try { return correrBanco(ctx); } finally { if (ancla) ancla.stop(); }
}

function correrBanco(ctx) {
  const platform = platformOf(ctx);
  const hookDefs = loadCaseFiles();
  if (LIST) {
    for (const h of hookDefs)
      for (const c of h.cases) console.log(`${claveDeCaso(h, c)} [${c.type}] tools=${(c.tools || ['claude', 'codex']).join(',')}  — ${h.hook}`);
    return 0;
  }
  // 🔴 En Windows sin Git for Windows —o con él fuera del PATH— no hay con qué medir (`cannotMeasure`): no se mide
  // NADA, y eso se dice antes de correr el primero. Un banco que corre los casos de Node, falla los demás uno por uno y
  // cierra con un resumen es un reporte que alguien va a leer como «casi todo verde».
  const why = cannotMeasure(ctx);
  if (why) {
    console.log(`🟡 NO MEDIDO: ${why}`);
    console.log('   El banco prepara cada caso y corre los hooks de bash con el bash de Git, y los casos llaman a `git` y a `node` por su nombre: sin eso no hay nada que medir. No se corrió ningún caso.');
    return 2;
  }
  // Lanzar por una consola es lo que hace el asistente en Windows: en otro sistema, o sin esa consola, no se mide nada
  const launch = (ctx && ctx.launch) || LAUNCH;
  if (launch) {
    const noLaunch = cannotLaunch(launch, ctx);
    if (noLaunch) {
      console.log(`🟡 NO MEDIDO: ${noLaunch}. No se corrió ningún caso.`);
      return 2;
    }
  }
  const tools = TOOL === 'both' ? ['claude', 'codex'] : [TOOL];
  const results = {}; // caseKey -> { tool -> {pass, failures} }
  let ran = 0, failed = 0, skipped = 0, skippedOs = 0, nomedido = 0, known = 0;
  const frenoInstalado = ctx && 'frenoInstalado' in ctx ? ctx.frenoInstalado : FRENO_INSTALADO;
  const part = parsePart(PART);
  const aquí = (h, c) => { const so = c.so || h.so; return !so || so.includes(platform); };
  // un caso que de verdad corre acá: en este sistema, en alguna de las herramientas de la corrida, y con lo que necesita
  const corre = (h, c) => aquí(h, c) && (c.tools || h.tools || ['claude', 'codex']).some((t) => tools.includes(t))
    && !((c.sin_freno_instalado || h.sin_freno_instalado) && frenoInstalado);
  // un freno es el guion que se lanza (el mismo gancho puede tener varias definiciones); se mide con el primer «debe
  // frenar» de todas ellas que corre acá (`--one-per-guard`)
  const nombreDelFreno = (h) => path.basename(String(h.script || h.hook));
  const frenos = new Map();
  for (const h of hookDefs) for (const c of h.cases) {
    if (c.type !== 'must-block') continue;
    const name = nombreDelFreno(h);
    if (!frenos.has(name)) frenos.set(name, { blocks: [], first: null });
    const g = frenos.get(name);
    g.blocks.push({ h, c });
    if (!g.first && corre(h, c)) g.first = { h, c };
  }
  const primeros = new Set([...frenos.values()].filter((g) => g.first).map((g) => g.first.c));
  const listedCases = new Set(hookDefs.flatMap((h) => h.cases.map((c) => claveDeCaso(h, c))));
  const enElRecorte = (h, c) => {
    if (part && partOf(claveDeCaso(h, c), part.n) !== part.i) return false;
    if (ONE_PER_GUARD && !primeros.has(c)) return false;
    if (!ONLY_NOT_ON) return true;
    const so = c.so || h.so;
    return !!so && !so.includes(ONLY_NOT_ON) && so.includes(platform);
  };
  const delRecorte = new Set(hookDefs.flatMap((h) => h.cases.filter((c) => enElRecorte(h, c)).map((c) => claveDeCaso(h, c))));
  const fueraDelFiltro = (key) => (ONLY && !key.includes(ONLY)) || !delRecorte.has(key);
  // un recorte de los casos: lo que deja afuera no se juzga (huecos viejos, deuda, línea de base)
  const RECORTE = Boolean(ONLY_NOT_ON || part || ONE_PER_GUARD);
  // con `--part` sola, una clave de una lista que ya no es un caso se juzga en la parte que le toca por su clave
  const sinCaso = (key) => part && !ONE_PER_GUARD && !ONLY_NOT_ON && !listedCases.has(key) && partOf(key, part.n) === part.i;
  const recortado = (key) => (ONLY && !key.includes(ONLY)) || (RECORTE && !delRecorte.has(key) && !sinCaso(key));
  // cómo frenan los carteles de los casos que frenan (una vez por caso, aunque corra en las dos herramientas)
  const carteles = { comando: 0, llano: 0, callejon: 0 };
  const cartelesContados = new Set();
  const declared = knownGaps(ctx);
  if (declared.problem) console.log(`⚠️ known-gaps.json no se pudo leer (${declared.problem}): ningún rojo cuenta como conocido.`);
  if (declared.invalid.length) console.log(`⚠️ known-gaps.json: ${declared.invalid.length} hueco(s) mal declarado(s) —sin lo que lo cierra (closes: W1 a W8, T-<número> o <épica>.<número>), sin su motivo (note), sin el texto con que falla (match), sin su fecha (until: AAAA-MM-DD, a ${INTERMITTENT_MAX_DAYS} días como mucho) o con la marca mal escrita (intermittent: true)— no tapan nada: ${declared.invalid.join(', ')}`);
  const debt = wayForwardDebt();
  if (debt.problem) console.log(`⚠️ way-forward-debt.json no se pudo leer (${debt.problem}): ningún freno sin salida cuenta como deuda.`);

  for (const h of hookDefs) {
    for (const c of h.cases) {
      const key = claveDeCaso(h, c);
      if (fueraDelFiltro(key)) continue;
      const caseTools = c.tools || h.tools || ['claude', 'codex'];
      results[key] = results[key] || { type: c.type, asymmetry: c.asymmetry || null, ...(c.so || h.so ? { so: c.so || h.so } : {}), tools: {} };
      // 🔴 Un caso puede declarar en qué sistema operativo tiene sentido (`"so": ["darwin"]`, en el caso o en el hook),
      // porque el banco corre de noche en Azure DevOps sobre Linux. Un hook que sólo existe en macOS (launchctl) no
      // tiene nada que probar en ubuntu — pero saltearlo tiene que quedar DICHO y contado, como las asimetrías entre
      // herramientas: un caso que desaparece en silencio es exactamente lo que este banco persigue.
      const so = c.so || h.so || null;
      if (so && !so.includes(platform)) {
        for (const t of tools) results[key].tools[t] = { skipped: true, so: platform, motivo: `declarado sólo para ${so.join('/')}` };
        skippedOs++;
        console.log(`⏭ [${platform}] ${key} — declarado sólo para ${so.join('/')}: salteado con constancia`);
        continue;
      }
      // 🔴 Lo mismo, por otra razón: el caso necesita las costuras de prueba del freno de producción
      // (`TYCON_PROD_ROOT`, `TYCON_PROD_SESSION_SINCE`), y ésas se apagan donde el freno ESTÁ instalado
      // — es una decisión de seguridad, no un olvido: una sesión hija con esas variables apagaría el freno entero.
      // Con el freno instalado esos casos quedarían en rojo en esa máquina y verdes donde no está (Azure). No se
      // puede medir acá, y eso se DICE: un caso que desaparece en silencio es lo que este banco persigue.
      if ((c.sin_freno_instalado || h.sin_freno_instalado) && frenoInstalado) {
        for (const t of tools) results[key].tools[t] = { skipped: true, motivo: 'el freno de producción está instalado en esta máquina: sus costuras de prueba no existen acá' };
        skippedOs++;
        console.log(`⏭ ${key} — no se puede medir con el freno instalado (sus costuras se apagan): salteado con constancia`);
        continue;
      }
      for (const t of tools) {
        if (!caseTools.includes(t)) {
          if (!c.asymmetry && !h.asymmetry)
            results[key].tools[t] = { pass: false, failures: ['excluido de esta herramienta SIN asimetría declarada — el silencio no se acepta'] , skipped: false };
          else { results[key].tools[t] = { skipped: true }; skipped++; }
          continue;
        }
        const r = runCase(t, h, c, ctx);
        // un freno que para sin decir cómo seguir es un rojo, salvo que sea deuda declarada (la de antes del requisito)
        if (r.cartel === 'callejon' && debt.apply && !debt.keys.has(key)) { r.failures.push(SIN_SALIDA); r.pass = false; }
        results[key].tools[t] = r;
        ran++;
        if (r.cartel && !cartelesContados.has(key)) {
          cartelesContados.add(key);
          carteles[r.cartel]++;
          // una medición, no un rojo: se nombra para que alguien le agregue la salida
          if (r.cartel === 'callejon') console.log(`callejón sin salida: ${h.__file} · ${c.id}`);
        }
        // NO MEDIDO va a su propio balde: no es rojo (no dice nada del control) y no es verde
        // (tampoco dice que ande). Se cuenta y se dice, como los `skip-con-asimetría`.
        // Un rojo es «conocido» sólo si el caso está declarado Y falla por el motivo declarado: todos sus motivos.
        const listed = !r.pass && !r.nomedido ? declared.gaps.get(key) : null;
        const gap = listed && r.failures.length && r.failures.every((f) => listed.match.test(String(f))) ? listed : null;
        if (r.nomedido) nomedido++;
        else if (gap) { known++; r.known_gap = { closes: gap.closes, note: gap.note, ...(gap.intermittent ? { intermittent: true } : {}) }; }
        else if (!r.pass) failed++;
        const mark = r.nomedido ? '🟡' : (r.pass ? '✅' : (gap ? '🟠' : '❌'));
        const why = gap ? `ROJO CONOCIDO (lo cierra ${gap.closes}: ${gap.note}) | `
          : (listed ? `está en known-gaps.json y falla por OTRO motivo (el declarado: /${listed.match.source}/): es un rojo nuevo | ` : '');
        const salio = r.muestra ? ` · salió: ${Object.entries(r.muestra).map(([k, v]) => `${k} «${v}»`).join(' · ')}` : '';
        const como = r.lanzado ? ` · lanzado: ${r.lanzado}` : '';
        console.log(`${mark} [${t}] ${key}${r.pass ? '' : ' — ' + why + r.failures.join(' | ') + salio}${como}`);
      }
    }
  }

  // La lista está vieja: un hueco cuyo caso corrió y salió verde, o que ya no tiene caso que lo mida (no está en la
  // lista de casos, o en este sistema se saltea). Los que deja afuera `--only` no se juzgan.
  let staleGaps = 0;
  // La deuda de los frenos sin salida sólo se achica: un caso que ya dice cómo seguir, que no frena o que ya no está
  // sale de la lista, y mientras siga ahí es un rojo. Los que deja afuera `--only` no se juzgan.
  let staleDebt = 0;
  const caseTypes = new Map(hookDefs.flatMap((h) => h.cases.map((c) => [claveDeCaso(h, c), c.type])));
  for (const key of debt.keys) {
    if (recortado(key)) continue;
    const measured = Object.values((results[key] && results[key].tools) || {}).filter((r) => r && r.cartel);
    let why = null;
    if (!listedCases.has(key)) why = 'no está en la lista de casos';
    else if (caseTypes.get(key) !== 'must-block') why = 'no es un caso que frena';
    else if (measured.length && measured.every((r) => r.cartel !== 'callejon')) why = 'ya dice cómo seguir';
    if (why) { staleDebt++; console.log(`🔻 DEUDA VIEJA: ${key} ${why} — sacalo de way-forward-debt.json`); }
  }
  // un hueco vencido ya no tapa nada: se avisa, y lo que pone rojo es su caso si falla
  const huecoDe = (g) => `HUECO${g.intermittent ? ' INTERMITENTE' : ''}`;
  const queHacer = 'poné una fecha nueva si sigue fallando, o sacalo de known-gaps.json si se arregló';
  const avisarPorVencer = (id, gap) => console.log(`⚠️ ${huecoDe(gap)} POR VENCER: ${id} vale hasta el ${gap.until} (lo cierra ${gap.closes}) — después deja de tapar su falla: ${queHacer}`);
  // un hueco de consola se juzga sólo en la corrida que lanza los frenos por esa consola
  const deEstaConsola = (k) => Boolean(launch) && k.startsWith(`${launch}:`) && (!ONLY || k.includes(ONLY));
  for (const e of declared.expired) {
    if (e.id === e.key ? !recortado(e.key) : deEstaConsola(e.key)) console.log(`⚠️ ${huecoDe(e)} VENCIDO: ${e.id} valía hasta el ${e.until} (lo cierra ${e.closes}) — ya no tapa su falla: ${queHacer}`);
  }
  for (const [k, gap] of declared.fire) if (gap.soon && deEstaConsola(k)) avisarPorVencer(`fire:${k}`, gap);
  for (const [key, gap] of declared.gaps) {
    if (recortado(key)) continue;
    const all = Object.values((results[key] && results[key].tools) || {});
    const ranHere = all.filter((r) => r && !r.skipped && !r.nomedido);
    // el vencimiento se avisa y no frena: lo que pone rojo es el caso, no la fecha
    if (gap.soon) avisarPorVencer(key, gap);
    if (ranHere.length && ranHere.every((r) => r.pass) && gap.intermittent) {
      // un intermitente en verde no es una lista vieja: esta vez pasó
      console.log(`🟡 HUECO INTERMITENTE: ${key} (lo cierra ${gap.closes}) salió verde esta vez — sigue declarado en known-gaps.json`);
    } else if (ranHere.length && ranHere.every((r) => r.pass)) {
      staleGaps++;
      console.log(`🔻 HUECO QUE YA NO SE REPRODUCE: ${key} (lo cerraba ${gap.closes}) salió verde — ya no falla: sacalo de known-gaps.json`);
    } else if (!listedCases.has(key) || (all.length && all.every((r) => r && r.skipped))) {
      staleGaps++;
      console.log(`🔻 HUECO SIN CASO QUE LO MIDA: ${key} (lo cerraba ${gap.closes}) ${listedCases.has(key) ? 'se saltea en este sistema' : 'no está en la lista de casos'} — sacalo de known-gaps.json`);
    }
  }

  // Los frenos medidos (`--one-per-guard`): un freno es un gancho con algún caso «debe frenar». Medido, si su caso corrió
  // en verde; declarado fuera de este sistema, si todos sus «debe frenar» declaran otro (`so`), y eso se cuenta aparte,
  // no es rojo; sin medir, si su caso no corrió o salió rojo: eso es rojo, salvo un hueco `fire:<consola>:<gancho>`
  // declarado (en Windows, con la consola de `--launch`). Un hueco `fire:` de un freno que salió verde está viejo.
  let guards = null;
  if (ONE_PER_GUARD) {
    guards = { total: 0, measured: [], declaredOut: [], unmeasured: [], knownGaps: [] };
    for (const [name, g] of frenos) {
      if (ONLY && !g.blocks.some(({ h, c }) => claveDeCaso(h, c).includes(ONLY))) continue;
      guards.total++;
      const fireGap = launch ? declared.fire.get(`${launch}:${name}`) : null;
      if (!g.first) {
        guards.declaredOut.push({ hook: name, so: [...new Set(g.blocks.map(({ h, c }) => (c.so || h.so || [platform]).join('/')))], tools: [...new Set(g.blocks.flatMap(({ h, c }) => c.tools || h.tools || ['claude', 'codex']))] });
        if (fireGap) { staleGaps++; console.log(`🔻 HUECO SIN CASO QUE LO MIDA: fire:${launch}:${name} (lo cerraba ${fireGap.closes}) no tiene un caso que corra acá — sacalo de known-gaps.json`); }
        continue;
      }
      const key = claveDeCaso(g.first.h, g.first.c);
      const rs = Object.values((results[key] && results[key].tools) || {}).filter((r) => r && !r.skipped);
      // medido es que frenó: un rojo tapado por un hueco no es un freno medido
      if (rs.length && rs.every((r) => r.pass)) {
        guards.measured.push(name);
        if (fireGap) { staleGaps++; console.log(`🔻 HUECO QUE YA NO SE REPRODUCE: fire:${launch}:${name} (lo cerraba ${fireGap.closes}) frenó — sacalo de known-gaps.json`); }
        continue;
      }
      const reds = rs.filter((r) => !r.pass && !r.nomedido);
      if (reds.length && fireGap) {
        // el hueco de la consola tapa el rojo del caso: queda marcado en el caso y deja de contarse como rojo
        for (const r of reds) if (!r.known_gap) { r.known_gap = { closes: fireGap.closes, note: fireGap.note, fire: launch }; failed--; known++; }
        guards.knownGaps.push({ hook: name, case: key, closes: fireGap.closes, note: fireGap.note });
      } else if (reds.length && reds.every((r) => r.known_gap)) {
        guards.knownGaps.push({ hook: name, case: key, closes: reds[0].known_gap.closes, note: reds[0].known_gap.note });
      } else {
        guards.unmeasured.push({ hook: name, case: key, why: rs.length ? [].concat(...rs.filter((r) => !r.pass).map((r) => r.failures || ['no medido'])) : ['no corrió'] });
        if (!reds.length) failed++;   // no corrió, o no se pudo medir: un freno sin medir es rojo
      }
    }
    // un hueco de consola de un freno que no existe tampoco tapa nada: la lista quedó vieja
    if (launch) for (const [k, fg] of declared.fire) {
      const [sh, name] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
      if (sh === launch && !frenos.has(name) && !ONLY) { staleGaps++; console.log(`🔻 HUECO SIN CASO QUE LO MIDA: fire:${k} (lo cerraba ${fg.closes}) no es un freno del banco — sacalo de known-gaps.json`); }
    }
    const via = launch ? ` por ${launch}` : '';
    console.log(`\nfrenos con un caso medido${via}: ${guards.measured.length} de ${guards.total} · fuera de este sistema por declaración: ${guards.declaredOut.length} · con hueco declarado: ${guards.knownGaps.length} · sin medir: ${guards.unmeasured.length}`);
    for (const g of guards.unmeasured) console.log(`❌ freno sin medir${via}: ${g.hook} (${g.case}) — ${[].concat(g.why || []).join(' | ')}`);
  }

  // paridad por caso (--tool both)
  let parityBreaks = 0;
  if (TOOL === 'both') {
    for (const [key, r] of Object.entries(results)) {
      const a = r.tools.claude, b = r.tools.codex;
      if (!a || !b || a.skipped || b.skipped) continue;
      if (a.pass !== b.pass) {
        parityBreaks++;
        console.log(`⚠️ PARIDAD ROTA ${key}: claude=${a.pass ? 'verde' : 'rojo'} codex=${b.pass ? 'verde' : 'rojo'}`);
      }
    }
  }

  // baseline
  let baselineRegressions = 0;
  if (BASELINE_MODE === 'write') {
    const snap = {};
    for (const [key, r] of Object.entries(results)) if (r.tools.claude && !r.tools.claude.skipped) snap[key] = r.tools.claude.pass;
    fs.mkdirSync(path.dirname(BASELINE_FILE), { recursive: true });
    fs.writeFileSync(BASELINE_FILE, JSON.stringify({ fixed_at: new Date().toISOString(), tool: 'claude', cases: snap }, null, 2) + '\n');
    console.log(`\n📌 Línea de base Claude fijada: ${Object.keys(snap).length} casos → ${path.relative(TCG, BASELINE_FILE)}`);
  } else if (BASELINE_MODE === 'check' && fs.existsSync(BASELINE_FILE)) {
    const base = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8')).cases;
    for (const [key, wasPass] of Object.entries(base)) {
      // 🔴 Con `--only`, la comparación mira SÓLO los casos que se corrieron. Sin esto, una corrida acotada de 6
      // casos declararía cientos de "desaparecidos": todos los que el filtro dejó afuera. Un rojo por construcción
      // es la clase de rojo que enseña a no mirar. `--only-not-on` es otro recorte: vale lo mismo.
      if (recortado(key)) continue;
      const now = results[key] && results[key].tools.claude;
      // un rojo conocido ya está dicho como tal: no es además una regresión
      if (wasPass && now && !now.skipped && !now.nomedido && !now.pass && !now.known_gap) {
        baselineRegressions++;
        console.log(`🔻 REGRESIÓN vs baseline: ${key} era verde y ahora es rojo`);
      }
      if (!now) { baselineRegressions++; console.log(`🔻 caso de la baseline DESAPARECIÓ: ${key}`); }
    }
  }

  // reporte
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const report = {
    ts: new Date().toISOString(), tool: TOOL, so: platform, ran, failed, skipped, skippedOs, nomedido, parityBreaks, baselineRegressions,
    carteles,
    ...(PART ? { part: PART } : {}),
    ...(launch ? { launch } : {}),
    ...(guards ? { guards } : {}),
    results,
  };
  if (platform === 'win32') Object.assign(report, { knownGaps: known, staleGaps });
  if (debt.apply) report.wayForwardDebt = { declared: debt.keys.size, stale: staleDebt };
  // 🔴 El nombre lo decide el ALCANCE de la corrida, no sólo la herramienta. Una corrida `--only` de 7 casos que
  // escribiera en `last-run-<tool>.json` —la foto completa— se mostraría en el aviso del arranque como el estado
  // general del banco, con todos los demás casos desaparecidos y sin que nada lo dijera. Es el mismo criterio que
  // usa el examen de revisores (`report-name.js`). `--json` sigue mandando por encima: pisar la foto completa se
  // puede, pero hay que pedirlo.
  const filtros = [...(ONLY ? [ONLY] : []), ...(ONLY_NOT_ON ? [`not-on-${ONLY_NOT_ON}`] : []), ...(part ? [`part-${part.i}-of-${part.n}`] : []),
    ...(launch ? [`via-${launch}`] : []), ...(ONE_PER_GUARD ? ['one-per-guard'] : [])];
  const { nombre } = nombreDeReporte({ tool: TOOL, only: filtros, prefijo: 'last-run' });
  const outPath = JSON_OUT || path.join(OUT_DIR, nombre);
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
  // Con un filtro y ningún caso corrido no se midió nada: no es verde, y quien lo llamó tiene que poder verlo
  if (filtros.length && ran === 0) {
    console.log(skippedOs ? `\n🟡 ${skippedOs} caso(s) salteados acá: nada medido` : '\n🟡 el filtro no deja ningún caso: nada medido');
    console.log(`reporte: ${outPath}`);
    return 3;
  }
  console.log(`\n${failed + staleGaps + staleDebt === 0 ? '✅' : '❌'} ${ran} corridos · ${failed} rojos ·${platform === 'win32' ? ` ${known} rojos conocidos (known-gaps.json) ·` : ''} ${nomedido} NO MEDIDOS · ${skipped} skip-con-asimetría · ${skippedOs} salteados acá (no medidos) · paridad rota: ${parityBreaks} · regresiones vs baseline: ${baselineRegressions}${debt.apply ? ` · deuda sin salida: ${debt.keys.size} (vieja: ${staleDebt})` : ''}`);
  if (nomedido > 0) console.log(`🟡 ${nomedido} caso(s) NO MEDIDO(s): se les agotó el tiempo dos veces (o les faltó con qué correr: lo dice cada uno). No son rojos, pero la ejecución NO está completa — volver a correrla con la máquina libre.`);
  console.log(`reporte: ${outPath}`);
  return failed + parityBreaks + baselineRegressions + staleGaps + staleDebt > 0 ? 1 : 0;
}

// Exportado para el AUDITOR DE VACUIDAD:
// vacuity-audit.js reutiliza runCase/loadCaseFiles para correr cada caso afirmativo contra un
// script que no hace nada — un caso que pasa igual no prueba nada. Dos ejecutores del mismo caso
// serían el drift de mañana.
// Lo de Windows se exporta para probarlo con la plataforma inyectada (scripts/tests/bench-portable.test.js).
module.exports = { runCase, lanzarGancho, loadCaseFiles, main, tmpAnchor, TMP_ANCHOR_DIR, problemaDeArgumentos, clasificarCartel, interpreterFor, isolationEnv, setupEnv, hookEnv, forBash, pathShapes, benchShell, sandboxRoot, fileVars, missingOnPath, cannotMeasure, partOf, parsePart, launchArgv, registeredCommand, launchCommand, saidInJson, judgedResult, launcherDenial, knownGaps, muestraDeLaSalida, intermittentState, sinClaves };

// 🔴 `process.exitCode`, NO `process.exit()`. Este guión lo ejecuta otro proceso y le parsea la
// salida; en Node las escrituras a una tubería son ASINCRÓNICAS y `process.exit()` mata el proceso
// con parte de lo escrito todavía en el aire: un informe de ~10 KB llega cortado en 8192 bytes y el consumidor lo
// lee como «no pude», nunca como un error. `main` acá es sincrónica y no deja manejadores abiertos, así que con
// `exitCode` el proceso termina solo, cuando termina de escribir.
if (require.main === module) {
  // la ayuda y los argumentos que no entiende salen antes de mirar un solo caso
  const problema = problemaDeArgumentos(argv);
  if (argv.includes('--help') || argv.includes('-h')) console.log(USO);
  else if (problema) { console.error(`runner.js: ${problema}\n\n${USO}`); process.exitCode = 2; }
  else process.exitCode = main();
}
