'use strict';
/**
 * claude-versions.js — qué versión de Claude Code usa esta persona y si alcanza para que su click firme.
 *
 * El click en el cuadro de opciones vale sólo si la transcripción dice quién lo contestó (`permissionDecision`), y las
 * versiones viejas no lo escriben. La consola y la extensión de VS Code se actualizan por separado: `claude update` no
 * toca la extensión. Sin este módulo, la persona ve que el click no firmó y no sabe qué actualizar.
 *
 * Se mira sólo lo que esa sesión usa, según `CLAUDE_CODE_ENTRYPOINT`:
 * - `cli` (terminal y de fondo) y `sdk-cli` (`claude -p`): la consola. La extensión no se mira.
 * - `claude-vscode`: la extensión y la consola.
 * - `claude-desktop`: la app de escritorio, que trae su propia copia de Claude Code y la actualiza con la app; la consola
 *   de la terminal no es lo que corre, y `claude update` no toca la de la app.
 * - Sin esa variable (Codex, o fuera de una sesión): nada, y no se pide Claude instalado.
 *
 * La versión de lo que corre sale de `AI_AGENT`, no de lo instalado: una extensión actualizada sigue corriendo la versión
 * anterior hasta recargar la ventana, y leer lo instalado diría «bien» con el click roto. La consola de una sesión de
 * VS Code no es lo que corre: se le pregunta a `claude --version`.
 *
 * Lo que no se puede leer es «no sé», nunca «bien»: VS Code abierto desde el Dock puede no tener `claude` en su PATH, así
 * que no encontrarla no prueba que falte.
 *
 * Límite: una sesión lanzada desde otra de VS Code hereda `claude-vscode` y corre la consola, así que esta versión se
 * atribuye a la extensión. Pasa sólo en `claude -p`, donde nadie contesta un cuadro.
 *
 * Casos: scripts/tests/claude-versions.test.js.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

// Medido en las transcripciones: hasta 2.1.292 el dato nunca está, desde 2.1.296 sí. De 2.1.293 a 2.1.295 no hay datos.
const MIN_VERSION = '2.1.296';

const CONSOLE_VERSION_TIMEOUT_MS = 3000;

const NAMES = { console: 'consola de Claude', extension: 'extensión de VS Code', desktop: 'app de escritorio de Claude' };
const STEPS = {
  console: 'actualizala en una terminal con `claude update`',
  extension: 'actualizala en el panel de extensiones de VS Code (Claude Code → Actualizar) y recargá la ventana (Developer: Reload Window); `claude update` no la toca',
  desktop: 'actualizá la app de escritorio, que trae su propia copia de Claude Code; `claude update` no la toca',
};

const CONSOLE_ENTRYPOINTS = ['cli', 'sdk-cli'];
const VSCODE_ENTRYPOINT = 'claude-vscode';
const DESKTOP_ENTRYPOINT = 'claude-desktop';
// `claude -p` no tiene quien lea el aviso ni conteste un cuadro: al arrancar no se dice nada.
const STARTUP_ENTRYPOINTS = ['cli', VSCODE_ENTRYPOINT];
// El aviso de la versión vieja sale también en la app de escritorio. La medición del cuadro (`boxNotice`) no: en la app
// no se midió todavía cómo sale el cuadro ni cómo se anota el click.
const VERSION_NOTICE_ENTRYPOINTS = [...STARTUP_ENTRYPOINTS, DESKTOP_ENTRYPOINT];

const SHAPE = /^(\d+)\.(\d+)\.(\d+)$/;

/** ¿`version` es anterior a la mínima? Una versión que no se entiende no es vieja: es «no sé». */
function isOlder(version, floor = MIN_VERSION) {
  const a = SHAPE.exec(String(version || ''));
  const b = SHAPE.exec(floor);
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i += 1) {
    if (Number(a[i]) !== Number(b[i])) return Number(a[i]) < Number(b[i]);
  }
  return false;
}

/** La versión que corre esta sesión, de `AI_AGENT` (`claude-code_2-1-310_agent`), o null. */
function runningVersion(env = process.env) {
  const m = /^claude-code_(\d+)-(\d+)-(\d+)(?:_|$)/.exec(String(env.AI_AGENT || ''));
  return m ? `${m[1]}.${m[2]}.${m[3]}` : null;
}

/** La versión de la consola según ella misma, o null si no se pudo leer. */
function consoleVersion({ env = process.env, platform = process.platform, run = spawnSync } = {}) {
  // en Windows la consola puede ser `claude.cmd`, que sólo arranca con shell, y con shell el comando va entero en un texto.
  // `cmd` busca primero en la carpeta actual: esto corre al abrir una sesión, y un `claude.cmd` plantado en el repo se
  // ejecutaría. Por eso corre desde la carpeta de la persona, y con la variable que le saca a `cmd` esa búsqueda.
  const windows = platform === 'win32';
  const r = run(windows ? 'claude --version' : 'claude', windows ? [] : ['--version'], { encoding: 'utf8', cwd: os.homedir(), env: windows ? { ...env, NoDefaultCurrentDirectoryInExePath: '1' } : env, timeout: CONSOLE_VERSION_TIMEOUT_MS, windowsHide: true, shell: windows, stdio: ['ignore', 'pipe', 'ignore'] });
  if (!r || r.error || r.status !== 0) return null;
  const m = /^\s*(\d+\.\d+\.\d+)/.exec(String(r.stdout || ''));
  return m ? m[1] : null;
}

function reading(version) {
  if (!version) return { status: 'unknown', version: null };
  return { status: isOlder(version) ? 'old' : 'fine', version };
}

/**
 * Lo que usa esta sesión: `{ entrypoint, pieces }`, con `pieces.console` y `pieces.extension` en
 * `{ status: old | fine | unknown | unused, version }`. `pieces` es null sin una forma de entrar que se conozca.
 */
/** Por dónde entró esta sesión, como lo dice la herramienta: `cli` en la terminal y de fondo, `sdk-cli` bajo `claude -p`. */
const entrypointOf = (env = process.env) => String(env.CLAUDE_CODE_ENTRYPOINT || '');

function versionsInUse({ env = process.env, platform = process.platform, run = spawnSync } = {}) {
  const entrypoint = entrypointOf(env);
  const running = runningVersion(env);
  if (CONSOLE_ENTRYPOINTS.includes(entrypoint)) {
    return { entrypoint, pieces: { console: reading(running), extension: { status: 'unused', version: null } } };
  }
  if (entrypoint === VSCODE_ENTRYPOINT) {
    return { entrypoint, pieces: { console: reading(consoleVersion({ env, platform, run })), extension: reading(running) } };
  }
  if (entrypoint === DESKTOP_ENTRYPOINT) return { entrypoint, pieces: { desktop: reading(running) } };
  return { entrypoint, pieces: null };
}

// sólo las piezas que esa forma de entrar mira: la app de escritorio no aparece en la terminal ni en el editor
const piecesOf = (pieces) => Object.keys(NAMES).filter((key) => pieces[key]).map((key) => ({ key, ...pieces[key] }));
const lateText = (key, version) => `tu ${NAMES[key]} está en ${version}, y por debajo de ${MIN_VERSION} tu click en el cuadro no firma: ${STEPS[key]}`;

/** Las líneas del arranque: sólo lo que está por debajo de la mínima. No frena nada. Off: TYCON_CLAUDE_VERSION_NOTICE=0. */
function startupNotice({ env = process.env, platform = process.platform, run = spawnSync } = {}) {
  if (env.TYCON_CLAUDE_VERSION_NOTICE === '0') return [];
  if (!VERSION_NOTICE_ENTRYPOINTS.includes(String(env.CLAUDE_CODE_ENTRYPOINT || ''))) return [];
  const { pieces } = versionsInUse({ env, platform, run });
  return piecesOf(pieces).filter((p) => p.status === 'old').map((p) => `🔔 TYCON — decile a la persona en una línea: ${lateText(p.key, p.version)}. No frena el trabajo.`);
}

// Las versiones medidas por cada forma de entrar, en la carpeta del estado de la máquina.
const BOX_CHECK_FILE = 'claude-box-check.json';
// Cuántas versiones se recuerdan por forma de entrar: dos pueden convivir un tiempo (el daemon sigue con la anterior).
const BOX_CHECK_KEEP = 5;
// En Windows, cuántos arranques de una versión prueban de nuevo una lectura de procesos que no se pudo hacer: cada lectura
// tarda segundos, y una máquina cargada puede fallar una vez
const WINDOWS_TRIES = 3;
// Cuántos arranques de una versión pueden dar «corrido desde la consola de un agente» (`omit`) antes de dejar de medirla
// y avisar una vez: uno suelto es una corrida a mano; varios seguidos son una versión que lanza los ganchos con esa forma
const OMIT_LIMIT = 3;

// Qué mide un renglón del registro: 2 es el cuadro y el click; uno anotado antes (sin el campo, sólo el cuadro) no cuenta
// como medida y la versión se mide de nuevo
const MEASURES = 2;

/**
 * Si la firma con cuadro va a andar con lo que corre este gancho, que Claude Code lanzó como lanza todos: `{ ok, motivo,
 * forma, click }`. Mira dos cosas, porque una versión nueva puede romper cualquiera: que el cuadro salga (`saleElCuadro`,
 * la lectura del freno) y que el gancho que anota el click reconozca a quién lo lanza (`lanzadoPorLaMarca`, con
 * `click: true` si es eso lo que falla): este gancho recibe de Claude Code las mismas marcas que el del click. Con las
 * marcas, además, el número del proceso que dicen (`CLAUDE_PID`) tiene que ser el de la herramienta que encuentra el
 * freno: si no, el guion de la firma no encontraría el click. Sin ellas se mira la cadena de procesos, como el gancho
 * del click. Los procesos se leen una vez y sirven para todo (en Windows cada lectura tarda segundos). Límite: la consola
 * de un agente se decide por la cadena antes que por las marcas, porque hereda las marcas de su herramienta; una
 * versión cuya cadena parezca esa consola da «no medido» aunque el click se anote por las marcas. Lo que no se pudo leer es `ok: null`, nunca
 * «anda»; corrido a mano desde la consola de un agente no mide nada (`omit`). Límite: supone que Claude Code lanza los
 * ganchos de arranque y los de después de una herramienta por el mismo camino; si una versión los separa, esto daría
 * «anda» y el gancho del click lo avisaría al primer click.
 */
function diagnoseBox({ arbol, pid = process.pid, casa, plataforma = process.platform, env = process.env } = {}) {
  const lib = path.join(__dirname);
  const ow = require(path.join(lib, 'owner-window.js'));
  let leido = arbol;
  if (leido === undefined) {
    try { leido = ow.arbolDeLaPlataforma(undefined, plataforma, { pid, hijos: true }); } catch (_) { leido = null; }
  }
  if (!leido) return { ok: null, motivo: 'no pude leer los procesos de la máquina', forma: null };
  const cuadro = ow.saleElCuadro({ arbol: leido, pid, casa, plataforma });
  if (!cuadro || cuadro.ok !== true) return cuadro;
  const cuenta = casa || require(path.join(lib, 'real-home.js')).casaDeLaCuenta();
  const oa = require(path.join(lib, 'owner-approvals.js'));
  // la cadena ya está leída: dice si lo corrió a mano la consola de un agente, que hereda las marcas de su herramienta
  // (la comprobación de salud del instalador lanza los ganchos así)
  const porProcesos = oa.lanzadoPorLaHerramienta({ arbol: leido, pid, casa: cuenta, plataforma });
  if (porProcesos.aMano) return { ok: null, omit: true, motivo: 'corrido a mano desde la consola de un agente', forma: null };
  const h = oa.lanzadoPorLaMarca({ env, casa: cuenta, leerProcesos: () => porProcesos });
  if (h.ok && !h.sinMarca) {
    const tool = ow.padres(leido, pid).find(ow.esHerramienta);
    if (tool && tool.pid !== h.herramienta.pid) return { ok: false, click: true, motivo: `el número de proceso que Claude Code le pasa al gancho (CLAUDE_PID ${h.herramienta.pid}) no es el de la herramienta que ve el freno (${tool.pid}): la firma no encontraría el click`, forma: cuadro.forma };
  }
  if (h.ok) return cuadro;
  if (h.noLeida) return { ok: null, motivo: 'no pude leer los procesos para saber si el click en el cuadro se anota', forma: null };
  return { ok: false, click: true, motivo: `el gancho que lo anota no reconoce quién lo lanza (${h.motivo}; procesos: ${h.cadena || '?'})`, forma: cuadro.forma };
}

/**
 * Si el cuadro de las firmas va a salir con esta versión de Claude Code. La actualización automática queda prendida, y
 * una versión nueva puede cambiar los procesos que el freno de firmas reconoce (pasó con 2.1.337, sólo en las sesiones
 * de fondo): la primera sesión de cada versión, por forma de entrar y por forma de sesión (la de la terminal y la de
 * fondo), mide si el cuadro sale y si el click se anota (`diagnoseBox`) y avisa una vez si no anda, o si no lo pudo
 * medir. Lo anota en hook-errors.log. Con las dos formas medidas, la versión no se vuelve a leer; hasta entonces cada
 * arranque lee los procesos (unos 80 ms) para saber cuál es, también en una máquina que nunca abre sesiones de fondo: es
 * el costo de no perder la forma que se rompe. En Windows esa lectura tarda segundos, así que se mide una vez por
 * versión, y una lectura que falla se prueba en los arranques siguientes, hasta WINDOWS_TRIES (dos arranques a la vez
 * pueden contar el mismo intento). Un arranque que parece de la consola de un agente se cuenta en la entrada `omitida`,
 * sólo mientras la versión no tiene una medición real, y al OMIT_LIMIT avisa una vez «no medido» y deja de medirla; una
 * medición real borra la cuenta. Un `claude` abierto dentro de otro no puede dar el cuadro y cuenta como de fondo: avisa
 * una vez por versión, con los procesos en el motivo. Sin persona (`claude -p`), sin versión leída o con el aviso
 * apagado, ni mide ni anota.
 */
function boxNotice({ env = process.env, home = os.homedir(), platform = process.platform, diagnose, now = Date.now(), arbol, pid } = {}) {
  if (env.TYCON_CLAUDE_VERSION_NOTICE === '0') return [];
  const entrypoint = entrypointOf(env);
  if (!STARTUP_ENTRYPOINTS.includes(entrypoint)) return [];
  const version = runningVersion(env);
  if (!version) return [];
  const dir = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(home);
  const file = path.join(dir, BOX_CHECK_FILE);
  const isObject = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
  let checked = {};
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (isObject(j)) checked = j; } catch (_) { /* sin registro o roto: se mide */ }
  const versions = isObject(checked[entrypoint]) ? checked[entrypoint] : {};
  const seen = Object.fromEntries(Object.entries(isObject(versions[version]) ? versions[version] : {})
    .filter(([, f]) => isObject(f) && f.measures === MEASURES));
  const windows = platform === 'win32';
  // ya medida: en Windows, con una lectura que dio sí o no, o tras WINDOWS_TRIES lecturas fallidas; en VS Code, la sesión
  // del editor (las de fondo entran por la consola); si no, la terminal y la de fondo. Una lectura fallida no cuenta
  // como medida: se avisa una vez y se sigue probando
  const w = seen.windows;
  const windowsDone = Boolean(w) && (w.ok === true || w.ok === false || (Number(w.tries) || 1) >= WINDOWS_TRIES);
  if (windows ? windowsDone : entrypoint === VSCODE_ENTRYPOINT ? seen.frente : (seen.frente && seen.fondo)) return [];
  // una medición real (una forma que no es la de los omitidos y que dio sí o no) manda: los omitidos sólo cuentan sin ella
  const realMeasure = Object.entries(seen).some(([k, f]) => k !== 'omitida' && (f.ok === true || f.ok === false));
  if (!realMeasure && seen.omitida && (Number(seen.omitida.veces) || 0) >= OMIT_LIMIT) return [];
  let r;
  try {
    // la casa del diagnóstico es la de la cuenta, la misma que usa el freno, aunque HOME apunte a otro lado
    r = (diagnose || (() => diagnoseBox({ arbol, pid, plataforma: platform, env })))();
  } catch (e) { r = { ok: null, motivo: `el diagnóstico falló (${e.message})`, forma: null }; }
  // corrido desde la consola de un agente: no dice nada de la versión. Se cuenta, sin avisar; al OMIT_LIMIT, la versión
  // lanza sus ganchos con esa forma: se avisa una vez «no medido» y se deja de leer los procesos en cada arranque
  let omitidas = 0;
  if (r && r.omit) {
    // con una medición real de esta versión, una corrida a mano no cuenta: no hay nada que sospechar de la versión
    if (realMeasure) return [];
    omitidas = (Number(seen.omitida && seen.omitida.veces) || 0) + 1;
    r = { ok: null, motivo: `en ${omitidas} arranques los ganchos parecieron salir de la consola de un agente, y así no se puede saber si tu click se anota`, forma: null };
  }
  if (!r || (r.ok !== true && r.ok !== false)) r = { ok: null, motivo: (r && r.motivo) || 'el diagnóstico no dio respuesta', forma: (r && r.forma) || null };
  const key = omitidas ? 'omitida' : windows ? 'windows' : r.forma === 'frente' || r.forma === 'fondo' ? r.forma : r.ok === null ? 'sin-arbol' : 'desconocida';
  // en Windows, una lectura fallida anterior no tapa la de ahora: la que dio sí o no se anota y, si no anda, avisa; otra
  // fallida sólo suma el intento, sin repetir el aviso
  const retry = windows && Boolean(w) && w.ok === null;
  if (seen[key] && !retry && !omitidas) return [];
  const tries = retry && r.ok === null && !omitidas ? (Number(w.tries) || 1) + 1 : 1;
  const at = new Date(now).toISOString();
  // las versiones más recientes primero; las que pasan del tope se olvidan
  // una medición real borra la cuenta de omitidos: «seguidos» quiere decir sin una real en el medio
  const { omitida: _omitidas, ...realOnly } = seen;
  const kept = Object.entries({ ...versions, [version]: { ...(omitidas || r.ok === null ? seen : realOnly), [key]: { ok: r.ok, at, measures: MEASURES, ...(windows && r.ok === null && !omitidas ? { tries } : {}), ...(omitidas ? { veces: omitidas } : {}) } } })
    .map(([v, forms]) => [v, forms, Math.max(0, ...Object.values(isObject(forms) ? forms : {}).map((f) => Date.parse((f && f.at) || '') || 0))])
    .sort((x, y) => y[2] - x[2]).slice(0, BOX_CHECK_KEEP);
  // se anota antes de avisar y de una vez (archivo aparte y renombre): si no se puede escribir, el aviso sale de nuevo
  // en el próximo arranque, nunca se calla. Si el gancho se corta después de anotar, el aviso queda en hook-errors.log
  const tmp = `${file}.${process.pid}.tmp`;
  let written = false;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmp, `${JSON.stringify({ ...checked, [entrypoint]: Object.fromEntries(kept.map(([v, forms]) => [v, forms])) }, null, 2)}\n`);
    fs.renameSync(tmp, file);
    written = true;
  } catch (_) {
    // sin registro: se mide de nuevo la próxima
    try { fs.rmSync(tmp, { force: true }); } catch (_e) { /* nada que borrar */ }
  }
  // un reintento fallido calla sólo si quedó anotado: sin registro, el aviso sale de nuevo, nunca se calla
  if (r.ok === true || (tries > 1 && written) || (omitidas > 0 && omitidas < OMIT_LIMIT)) return [];
  const which = key === 'fondo' ? ' (sesión de fondo)' : key === 'frente' ? ' (sesión en la terminal o el editor)' : '';
  const text = r.ok === false && r.click
    ? `con Claude Code ${version} el cuadro de firma sale, pero tu click no se va a anotar${which}: ${r.motivo}`
    : r.ok === false
    ? `con Claude Code ${version} la firma con cuadro no va a salir${which}: ${r.motivo}`
    : omitidas
    ? `con Claude Code ${version} no medido si tu click se anota: ${r.motivo}`
    : `con Claude Code ${version} no medido si la firma con cuadro sale${which}: ${r.motivo}`;
  try { fs.appendFileSync(path.join(dir, 'hook-errors.log'), `[${at}] claude-versions: ${text}\n`); } catch (_) { /* el aviso sale igual */ }
  return [`🔔 TYCON — decile a la persona en una línea: ${text}. Las firmas siguen por la terminal; avisá a quien mantiene el arnés. (Sale una vez por versión.)`];
}

/** Las líneas de `harness.js doctor`: `{ level: ok | warn, text }`. Todas empiezan igual para que `/tycon-harness` las liste. */
function doctorItems({ env = process.env, platform = process.platform, run = spawnSync } = {}) {
  const { entrypoint, pieces } = versionsInUse({ env, platform, run });
  if (!pieces) {
    // esta línea la lee el modelo: de una variable que no es de las conocidas sólo se copia lo que parece un nombre
    if (entrypoint) return [{ level: 'warn', text: `Claude — no sé cuál usás: no conozco la forma de entrar «${/^[\w-]{1,40}$/.test(entrypoint) ? entrypoint : 'otra'}»` }];
    // en Codex, o en una terminal fuera de una sesión, no hay versión de Claude que juzgar: no es un «no sé» ni un «bien»
    return [{ level: 'ok', text: 'Claude — no aplica acá: esto no corrió dentro de una sesión de Claude, y no miré ninguna versión' }];
  }
  const items = piecesOf(pieces).map((p) => {
    if (p.status === 'unused') return { level: 'ok', text: `Claude — ${NAMES[p.key]}: no la usás` };
    if (p.status === 'unknown') return { level: 'warn', text: `Claude — ${NAMES[p.key]}: no sé qué versión es, no la pude leer` };
    if (p.status === 'old') return { level: 'warn', text: `Claude — ${lateText(p.key, p.version)}` };
    return { level: 'ok', text: `Claude — ${NAMES[p.key]}: ${p.version}` };
  });
  // en la app no se mide el cuadro (`boxNotice`): una versión al día no dice que la firma con cuadro ande ahí
  if (entrypoint === DESKTOP_ENTRYPOINT) items.push({ level: 'warn', text: `Claude — ${NAMES.desktop}: no medí si el cuadro de firma sale ni si tu click se anota; ahí aprobá escribiendo «aprobado», o firmá por la terminal` });
  return items;
}

/**
 * Qué decirle a la persona cuando su click no firmó porque falta el dato, según el renglón de la transcripción. Vacío si
 * ese renglón no trae versión o no es vieja: ahí actualizar no es la salida.
 */
function clickHint(record) {
  const version = record && record.version;
  if (!isOlder(version)) return '';
  const entrypoint = String(record.entrypoint || '');
  if (entrypoint === VSCODE_ENTRYPOINT) return `. ${lateText('extension', version)}`;
  if (entrypoint === DESKTOP_ENTRYPOINT) return `. ${lateText('desktop', version)}`;
  if (CONSOLE_ENTRYPOINTS.includes(entrypoint)) return `. ${lateText('console', version)}`;
  return `. Tu Claude Code está en ${version}, y por debajo de ${MIN_VERSION} tu click en el cuadro no firma: actualizalo`;
}

module.exports = { MIN_VERSION, isOlder, runningVersion, consoleVersion, versionsInUse, startupNotice, boxNotice, diagnoseBox, doctorItems, clickHint, entrypointOf };
