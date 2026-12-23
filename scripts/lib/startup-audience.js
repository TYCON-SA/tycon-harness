'use strict';
// startup-audience.js — a quién y cuántas veces se dice un aviso de arranque (T-1028).
//
// Un aviso de arranque se dice a quien tiene que mirarlo, y lo que está bien no se dice:
//   · lo que está en verde no se dice (el bloque que empieza con ✅);
//   · si lo que queda es sólo información (ℹ️), tampoco: no hay nada que mirar;
//   · lo de la máquina (lo terminado sin cerrar, las carpetas sin commitear, el clon de mantenimiento con cambios, una
//     foto que no se sabe de cuándo es) sale sólo en la coordinadora viva, o en cualquier sesión si no hay coordinadora
//     viva, y una vez por día;
//   · lo de los productos (dependencias, deudas vencidas) sale sólo en una sesión de un repo de producto o en la
//     coordinadora;
//   · un bloque largo sale en su primera línea, con el comando que da el detalle.
// Lo rojo o roto se sigue diciendo siempre, en cualquier sesión: sólo se acorta si es largo.
//
// Cómo: el gancho llama a `install()` antes de escribir nada. En una sesión de verdad junta lo que el gancho escribe y,
// al salir, escribe sólo lo que corresponde. Fuera de una sesión (las pruebas, el banco, una corrida a mano, la vuelta
// de fondo de un aviso diferido, Codex) no toca nada: el aviso entero sigue siendo lo que prueban el banco y las pruebas,
// y correr el gancho a mano es el comando del detalle. Una sesión de verdad es un gancho de Claude Code: la herramienta
// pone CLAUDE_PROJECT_DIR sólo a sus ganchos.
//
// Un bloque es un renglón que no empieza con espacio y los renglones con sangría que le siguen. El envoltorio
// `<system-reminder>` se respeta: si adentro no queda nada, no sale. Nunca rompe el arranque: si algo falla al filtrar,
// sale el texto entero. Apagado (sale todo, como antes): TYCON_STARTUP_FILTER=0.
const fs = require('fs');
const os = require('os');
const path = require('path');

// un bloque de más de esto sale en su primera línea, con el comando del detalle
const LARGO_MAX = 600;
// la primera línea de un bloque acortado, a lo sumo
const LINEA_MAX = 300;
const ONCE_FILE = 'startup-once.json';

/** ¿Corre como gancho de una sesión de verdad? Fuera de eso el aviso sale entero. */
function realSession(env = process.env) {
  return Boolean(env.CLAUDE_PROJECT_DIR) && env.TYCON_EVAL_SANDBOX !== '1' && env.TYCON_DEFERRED_RUN !== '1' && env.TYCON_STARTUP_FILTER !== '0';
}

/** Los bloques de un texto: `{ head, lines }`, con `lines` el bloque entero (la cabeza incluida). */
function blocks(text) {
  const out = [];
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    if (/^\s/.test(line) && out.length) out[out.length - 1].lines.push(line);
    else out.push({ head: line, lines: [line] });
  }
  return out;
}

const esVerde = (head) => /^\s*✅/.test(head);
const esInfo = (head) => /^\s*ℹ️?/.test(head);

/**
 * La primera línea de un bloque largo, cortada (el comando del detalle lo suma `filter`). Una cabeza que termina en «:» anuncia
 * una lista: lleva el primer renglón de la lista y cuántos más hay, para que la línea diga qué pasa.
 */
function acortar(b) {
  const resto = b.lines.slice(1).map((l) => l.trim()).filter(Boolean);
  let cab = b.head;
  if (/:\s*$/.test(cab) && resto.length) cab = `${cab.trimEnd()} ${resto[0]}${resto.length > 1 ? ` (y ${resto.length - 1} renglón(es) más)` : ''}`;
  if (cab.length > LINEA_MAX) cab = `${cab.slice(0, LINEA_MAX - 1).trimEnd()}…`;
  return cab;
}

/**
 * Lo que se dice de `text`. `classify(head)` da la clase de un bloque que no es verde ni información: 'machine',
 * 'product' o cualquier otra cosa (para todos). `ctx`: `{ machine, product }` (¿esta sesión recibe lo de la máquina y lo
 * de los productos?) y `detalle`, el comando que da el aviso entero. Lo de la máquina no se acorta: va a quien lo
 * resuelve. Pura: no lee ni escribe nada.
 */
function filter(text, { classify = () => 'all', ctx = {} } = {}) {
  let cuerpo = String(text);
  const envuelto = /^\s*<system-reminder>\s*\n([\s\S]*?)\n?\s*<\/system-reminder>\s*$/.exec(cuerpo);
  if (envuelto) cuerpo = envuelto[1];
  const quedan = [];
  for (const b of blocks(cuerpo)) {
    if (esVerde(b.head)) continue;
    const clase = esInfo(b.head) ? 'info' : classify(b.head);
    if (clase === 'machine' && !ctx.machine) continue;
    if (clase === 'product' && !ctx.product) continue;
    const largo = b.lines.join('\n').length > LARGO_MAX && clase !== 'machine';
    quedan.push({ clase, largo, texto: largo ? acortar(b) : b.lines.join('\n') });
  }
  if (!quedan.some((q) => q.clase !== 'info')) return '';
  // el comando del detalle, una vez: en el último bloque acortado
  const ultimo = quedan.map((q) => q.largo).lastIndexOf(true);
  if (ultimo >= 0 && ctx.detalle) quedan[ultimo].texto += ` · detalle: ${ctx.detalle}`;
  const salida = quedan.map((q) => q.texto).join('\n');
  return envuelto ? `<system-reminder>\n${salida}\n</system-reminder>\n` : `${salida}\n`;
}

// lo que no se acorta: lo rojo, y lo que le pide algo al agente (cortado, la instrucción se perdería)
const ENTERO = /🔴|🛑|❌|⛔|🚨|<system-reminder>|para el agente|\b(?:decile|avisale|ofrecele|preguntale|contale)\b/i;

/**
 * El parte de un aviso en el gancho único de arranque: sin lo verde, y cada bloque largo en una línea que nombra `file`, donde
 * quien llama deja el texto entero (volver a correr el aviso no sirve de detalle: el que habla una vez por día ya calló).
 * Sin nada que sacar ni acortar devuelve el mismo texto.
 */
function brief(text, file, env = process.env) {
  if (env.TYCON_STARTUP_FILTER === '0' || /<system-reminder>/.test(text)) return text;
  const todos = blocks(text);
  const largo = (b) => { const t = b.lines.join('\n'); return t.length > LARGO_MAX && !ENTERO.test(t); };
  if (!todos.some((b) => esVerde(b.head) || largo(b))) return text;
  return todos.filter((b) => !esVerde(b.head)).map((b) => (largo(b) ? `${acortar(b)} · entero en ${file}` : b.lines.join('\n'))).join('\n');
}

/**
 * La sesión que lanzó el gancho: la del evento, la que Claude Code pone en el entorno de sus ganchos
 * (CLAUDE_CODE_SESSION_ID: también llega a un hilo del gancho único de arranque, cuyo padre no es la herramienta) o,
 * sin ninguna, la del registro de Claude Code de su proceso padre.
 */
function sessionOf({ event, home = os.homedir(), ppid = process.ppid, env = process.env } = {}) {
  if (event && typeof event.session_id === 'string' && event.session_id) return event.session_id;
  if (typeof env.CLAUDE_CODE_SESSION_ID === 'string' && env.CLAUDE_CODE_SESSION_ID) return env.CLAUDE_CODE_SESSION_ID;
  try {
    const dir = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).claudeDir(home);
    const s = JSON.parse(fs.readFileSync(path.join(dir, 'sessions', `${ppid}.json`), 'utf8'));
    return typeof s.sessionId === 'string' && s.sessionId ? s.sessionId : null;
  } catch { return null; }
}

/**
 * ¿Esta sesión recibe lo de la máquina? Sí si es la coordinadora viva, o si no hay coordinadora viva (una máquina sin
 * coordinadora lo ve en cualquier sesión). Una sesión que no se sabe cuál es, con coordinadora viva, no.
 */
function machineAudience({ home = os.homedir(), sessionId, coordinator } = {}) {
  let viva = coordinator;
  if (viva === undefined) {
    try { viva = require(path.join(__dirname, 'signature-list.js')).coordinadoraViva(home); } catch { viva = null; }
  }
  return { machine: !viva || viva === sessionId, isCoordinator: Boolean(viva) && viva === sessionId };
}

/** ¿La carpeta de la sesión es un repo de producto (un repo git que no es del arnés)? */
function productSession(dir) {
  if (!dir) return false;
  try {
    const { execFileSync } = require('child_process');
    const raiz = execFileSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000, windowsHide: true }).trim();
    if (!raiz) return false;
    return !require(path.join(__dirname, 'harness-repo.js')).esRepoDelArnes(raiz);
  } catch { return false; }
}

const fechaLocal = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * ¿Toca decir hoy lo de `key`? La primera vez del día (fecha local) dice que sí y lo anota en la carpeta del estado; las
 * siguientes, que no. Sin poder leer ni anotar, dice que sí: mejor repetido que callado.
 */
function oncePerDay({ home = os.homedir(), key, now = Date.now(), stateDir } = {}) {
  let dir = stateDir;
  try { if (!dir) dir = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).stateDir(home); } catch { return true; }
  const file = path.join(dir, ONCE_FILE);
  const hoy = fechaLocal(now);
  let prev = {};
  try { prev = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { prev = {}; }
  if (typeof prev !== 'object' || Array.isArray(prev)) prev = {};
  if (prev[key] === hoy) return false;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ ...prev, [key]: hoy }));
    fs.renameSync(tmp, file);
  } catch { /* sin anotar, se repite en el próximo arranque */ }
  return true;
}

/**
 * Escribe todo `texto` en la salida: un caño no bloqueante puede tomar una parte, o ninguna por un momento (EAGAIN). Lo
 * reintenta hasta un tope corto; lo que no entra se pierde, nunca traba el arranque.
 */
function writeAll(texto, fd = 1) {
  const buf = Buffer.from(texto, 'utf8');
  let hecho = 0;
  let esperas = 0;
  while (hecho < buf.length) {
    try { hecho += fs.writeSync(fd, buf, hecho, buf.length - hecho); esperas = 0; } catch (e) {
      if (e.code !== 'EAGAIN' || ++esperas > 200) return;
      try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); } catch { /* sin espera, reintenta igual */ }
    }
  }
}

/**
 * Engancha el filtro a la salida del gancho, sólo en una sesión de verdad. `name` es la clave de la vez por día;
 * `classify` como en `filter`; `script` es el gancho y `detail` el comando que da el aviso entero (sin él, correr el
 * gancho a mano). Lo de la máquina sale en la audiencia de la máquina y una vez por día; con `wholeMachine`, el aviso
 * entero es de la máquina. Devuelve si quedó enganchado.
 */
function install({ name, script, detail, classify, wholeMachine = false, env = process.env, home = os.homedir() } = {}) {
  if (!realSession(env)) return false;
  const original = process.stdout.write.bind(process.stdout);
  let junto = '';
  process.stdout.write = (chunk, enc, cb) => {
    junto += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString(typeof enc === 'string' ? enc : 'utf8');
    if (typeof enc === 'function') enc();
    else if (typeof cb === 'function') cb();
    return true;
  };
  process.on('exit', () => {
    process.stdout.write = original;
    if (!junto.trim()) return;
    let salida;
    // una respuesta en JSON (la de otro evento del mismo gancho) no es un aviso de arranque: sale como vino
    if (junto.trimStart().startsWith('{')) { writeAll(junto); return; }
    try {
      const clase = wholeMachine ? () => 'machine' : (classify || (() => 'all'));
      const tieneDeMaquina = blocks(junto).some((b) => !esVerde(b.head) && !esInfo(b.head) && clase(b.head) === 'machine');
      const tieneDeProducto = blocks(junto).some((b) => !esVerde(b.head) && !esInfo(b.head) && clase(b.head) === 'product');
      const quien = tieneDeMaquina || tieneDeProducto ? machineAudience({ home, sessionId: sessionOf({ home, env }) }) : { machine: false, isCoordinator: false };
      const ctx = {
        machine: tieneDeMaquina && quien.machine && oncePerDay({ home, key: name }),
        product: tieneDeProducto && (quien.isCoordinator || productSession(env.CLAUDE_PROJECT_DIR)),
        detalle: detail || (script ? `node "${script}" < /dev/null` : null),
      };
      salida = filter(junto, { classify: clase, ctx });
    } catch { salida = junto; }
    if (salida) writeAll(salida);
  });
  return true;
}

module.exports = { realSession, blocks, filter, brief, sessionOf, machineAudience, productSession, oncePerDay, install, writeAll, LARGO_MAX };
