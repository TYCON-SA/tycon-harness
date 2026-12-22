'use strict';
// deferred-notice.js — los avisos de arranque lentos, mirados de fondo: el arranque no los espera.
//
// Por qué existe: al abrir una sesión corren ~40 ganchos a la vez y la sesión espera al más lento. Los avisos de abajo
// lanzan decenas de git o esperan la red: solos tardan 1-2 s y, con la máquina cargada, de 4 a 9 s cada uno.
// Los enganchados: el del banco, el del freno de producción, el de dependencias, el de pedidos trabados, el de
// ejecuciones sin cerrar y el de pendientes fuera de la puerta.
//
// Qué hace, con la misma mecánica que el aviso de retrospectivas y el de lo terminado sin cerrar: el arranque dice lo
// que dejó la mirada ANTERIOR, con su edad, y lanza la de ahora de fondo, que deja su texto para el arranque siguiente.
// El aviso en sí no cambia: la vuelta de fondo corre el mismo programa con el mismo evento, en la carpeta de la sesión,
// y guarda lo que imprimió.
//
// Dos formas de entregar el texto guardado, según el aviso:
//   · `repeat: true`, para el que habla en cada arranque (el banco en rojo, las dependencias): todo arranque dice el
//     último texto, también dos sesiones que abren juntas; la vuelta siguiente lo reemplaza, y si no tiene nada que
//     decir deja un texto vacío, que calla.
//   · sin `repeat`, para el que dice cada cosa una vez (las ejecuciones sin cerrar, los pendientes fuera de la puerta):
//     el arranque que lo toma lo saca del disco con un renombre, así sale una sola vez, un arranque más tarde. Sale
//     aunque sea viejo, con su edad: la vuelta ya anotó que lo dijo y no lo vuelve a decir.
//     Si nadie lo tomó todavía, la vuelta siguiente suma su texto al guardado, y una vacía no lo borra.
// Una vuelta a la vez por aviso (y por carpeta, en los que dependen de ella): el candado vence a los 3 min; la vuelta
// tiene un tope de 2 min y, si se pasa o sale con error, lo deja dicho para el próximo arranque.
//
// Cuándo NO difiere y el aviso corre como siempre, en línea:
//   · fuera de un gancho de Claude Code (sin CLAUDE_PROJECT_DIR, que la herramienta sólo pone a sus ganchos): las
//     pruebas, Codex, una corrida a mano;
//   · con un modo pedido (cualquier argumento), adentro de la vuelta de fondo (TYCON_DEFERRED_RUN=1), en un hilo del
//     gancho único de arranque (que ya entrega tarde lo que tarda) o en el banco (TYCON_EVAL_SANDBOX=1);
//   · con TYCON_DEFERRED_NOTICES=0;
//   · en la revisión de salud del arnés o con un evento que no es de arranque: ahí corre en línea, en un proceso hijo
//     con el mismo evento, y sale con su código.
//
// Uso, en la primera línea útil del aviso:
//   if (require.main === module) try { if (require('../lib/deferred-notice.js').deferred({ name: 'bench-notice', script: __filename })) return; } catch { /* sin la pieza, en línea */ }
// `repeat: true` (arriba). `perFolder: true` para un aviso que depende de la carpeta de la sesión: guarda un texto por carpeta.
// `backgroundEnv`: variables de más para la vuelta de fondo (un tope más largo: de fondo nadie espera).
// Nunca rompe el arranque: lo que falla después de leer el evento cae a correr el aviso en línea con ese evento.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const LOCK_STALE_MS = 3 * 60 * 1000;
const RUN_TIMEOUT_MS = 2 * 60 * 1000;
const HEALTH_SESSION = 'tycon-harness-health';

/** La carpeta de los textos guardados, en la carpeta del estado (la sabe tycon-home.js; sin ella, tira y el aviso corre en línea). */
function folderOf(home) {
  return path.join(require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).stateDir(home), 'deferred-notices');
}

function nowOf(env) {
  const fijo = Date.parse(env.TYCON_DEFERRED_NOW || '');
  return Number.isFinite(fijo) ? fijo : Date.now();
}

function ageText(ms) {
  if (ms < 60 * 1000) return 'menos de un minuto';
  if (ms < 90 * 60 * 1000) return `${Math.round(ms / 60000)} min`;
  if (ms < 48 * 3600 * 1000) return `${Math.round(ms / 3600000)} h`;
  return `${Math.round(ms / 86400000)} días`;
}

/** Los nombres de archivo de un aviso: el texto guardado, el candado y el evento de la vuelta. */
function filesOf({ home, name, perFolder, cwd }) {
  const dir = folderOf(home);
  const key = perFolder ? `${name}-${crypto.createHash('sha1').update(path.resolve(cwd)).digest('hex').slice(0, 12)}` : name;
  return { dir, photo: path.join(dir, `${key}.json`), lock: path.join(dir, `${key}.lock`), event: path.join(dir, `${key}.event`) };
}

/** ¿Este proceso es un gancho de arranque de Claude Code que puede diferir? */
function shouldDefer({ env = process.env, argv = process.argv } = {}) {
  if (argv.length > 2) return false;
  if (env.TYCON_DEFERRED_RUN === '1' || env.TYCON_DEFERRED_NOTICES === '0' || env.TYCON_EVAL_SANDBOX === '1') return false;
  if (!String(env.CLAUDE_PROJECT_DIR || '').trim()) return false;
  try { if (!require('worker_threads').isMainThread) return false; } catch (_) { /* sin hilos: proceso propio */ }
  return true;
}

/** Corre el aviso acá mismo, en un hijo con el evento, y sale con su código. */
function runInline(script, input, cwd, env) {
  const r = spawnSync(process.execPath, [script], { input, cwd, env: { ...env, TYCON_DEFERRED_RUN: '1' }, stdio: ['pipe', 'inherit', 'inherit'], windowsHide: true });
  process.exitCode = typeof r.status === 'number' ? r.status : 0;
}

/** Toma el texto guardado, si hay, y lo saca del disco. null si no hay o no se pudo tomar (lo tomó otra sesión). */
function takePhoto(photo) {
  const taken = `${photo}.${process.pid}.taken`;
  try { fs.renameSync(photo, taken); } catch (_) { return null; }
  try { return JSON.parse(fs.readFileSync(taken, 'utf8')); } catch (_) { return null; } finally { try { fs.unlinkSync(taken); } catch (_) { /* ya no está */ } }
}

/** El texto guardado, sin sacarlo del disco (los avisos que hablan en cada arranque). null si no hay o no se lee. */
function readPhoto(photo) {
  try { return JSON.parse(fs.readFileSync(photo, 'utf8')); } catch (_) { return null; }
}

/** El candado de la vuelta: true si lo tomó. Uno de más de LOCK_STALE_MS se pisa. */
function takeLock(lock, now) {
  const write = () => { const fd = fs.openSync(lock, 'wx'); try { fs.writeSync(fd, JSON.stringify({ pid: process.pid, ts: now })); } finally { fs.closeSync(fd); } };
  try { write(); return true; } catch (e) { if (!e || e.code !== 'EEXIST') return false; }
  let ts = NaN;
  try { ts = Number(JSON.parse(fs.readFileSync(lock, 'utf8')).ts); } catch (_) { /* ilegible: se pisa */ }
  if (Number.isFinite(ts) && now - ts < LOCK_STALE_MS && ts <= now + 60 * 1000) return false;
  try { fs.unlinkSync(lock); write(); return true; } catch (_) { return false; }
}

/** Escribe un archivo entero o nada: al lado y renombrado. */
function writeWhole(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

/** Lo que imprime el arranque con el texto guardado: la edad delante, adentro del recordatorio si viene en uno. */
function sayPhoto(name, photo, now) {
  const salida = String(photo.salida || '');
  if (!salida.trim()) return '';
  const head = `ℹ️ ${name}: esto se miró hace ${ageText(Math.max(0, now - Number(photo.ts)))}; lo de ahora se mira de fondo y sale en el próximo arranque.\n`;
  return salida.startsWith('<system-reminder>\n') ? salida.replace(/^<system-reminder>\n/, `<system-reminder>\n${head}`) : head + salida;
}

/**
 * La entrada de cada aviso. Devuelve false si el aviso tiene que seguir como siempre (no se leyó nada de la entrada) y
 * true si ya está resuelto (dijo lo guardado y lanzó la vuelta, o corrió en línea en un hijo): el aviso termina ahí.
 */
function deferred({ name, script, perFolder = false, repeat = false, backgroundEnv = {}, env = process.env, argv = process.argv, home = os.homedir(), write = (t) => process.stdout.write(t) }) {
  if (!shouldDefer({ env, argv })) return false;
  let input = '';
  try { input = fs.readFileSync(0, 'utf8'); } catch (_) { input = ''; }
  let event = {};
  try { event = JSON.parse(input) || {}; } catch (_) { event = {}; }
  let cwd = process.cwd();
  try { if (typeof event.cwd === 'string' && event.cwd && fs.statSync(event.cwd).isDirectory()) cwd = event.cwd; } catch (_) { /* la del proceso */ }
  if (event.session_id === HEALTH_SESSION || (event.hook_event_name && event.hook_event_name !== 'SessionStart')) { runInline(script, input, cwd, env); return true; }
  try {
    const now = nowOf(env);
    const f = filesOf({ home, name, perFolder, cwd });
    fs.mkdirSync(f.dir, { recursive: true });
    const photo = repeat ? readPhoto(f.photo) : takePhoto(f.photo);
    if (photo && Number.isFinite(Number(photo.ts))) write(sayPhoto(name, photo, now));
    if (takeLock(f.lock, now)) {
      try {
        writeWhole(f.event, input);
        const child = spawn(process.execPath, [__filename, '--run', name, script, f.photo, f.lock, f.event, repeat ? 'repeat' : 'once'], { cwd, env: { ...env, ...backgroundEnv }, detached: true, stdio: 'ignore', windowsHide: true });
        child.on('error', () => { try { fs.unlinkSync(f.lock); } catch (_) { /* ya no está */ } });
        child.unref();
      } catch (_) { try { fs.unlinkSync(f.lock); } catch (_e) { /* ya no está */ } }
    }
  } catch (_) {
    runInline(script, input, cwd, env);
  }
  return true;
}

/** La vuelta de fondo: corre el aviso con el evento guardado y deja lo que imprimió para el próximo arranque. */
function runInBackground([name, script, photo, lock, eventFile, mode], env = process.env) {
  const start = nowOf(env);
  try {
    let input = '';
    try { input = fs.readFileSync(eventFile, 'utf8'); } catch (_) { input = ''; }
    const r = spawnSync(process.execPath, [script], { input, encoding: 'utf8', env: { ...env, TYCON_DEFERRED_RUN: '1' }, timeout: RUN_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
    let salida = r.stdout || '';
    if (r.error && r.error.code === 'ETIMEDOUT') salida += `🟠 ${name}: la mirada de fondo no terminó en ${RUN_TIMEOUT_MS / 60000} min y la corté; el próximo arranque la vuelve a lanzar.\n`;
    else if (r.error) salida += `🟠 ${name}: no pude correr la mirada de fondo (${r.error.code || r.error.message}).\n`;
    else if (r.status !== 0) salida += `🟠 ${name}: la mirada de fondo salió ${r.status === null ? r.signal : r.status}.\n`;
    if (mode === 'repeat') {
      // también vacío: un aviso que dejó de tener algo que decir calla en el próximo arranque
      writeWhole(photo, JSON.stringify({ ts: start, salida }));
    } else {
      // lo de una vez que nadie tomó todavía no se pisa: se suma, con la edad de lo más viejo
      const previo = readPhoto(photo);
      const antes = previo && String(previo.salida || '').trim() ? previo : null;
      if (antes || salida.trim()) writeWhole(photo, JSON.stringify(antes ? { ts: Number(antes.ts) || start, salida: String(antes.salida) + salida } : { ts: start, salida }));
    }
  } catch (_) { /* el próximo arranque lo vuelve a lanzar */ } finally {
    try { fs.unlinkSync(eventFile); } catch (_) { /* ya no está */ }
    try { fs.unlinkSync(lock); } catch (_) { /* ya no está */ }
  }
}

// ── La foto de una mirada lenta que el aviso mismo maneja ─────────────────────────────────────────────────────────
// Para el aviso que decide por su cuenta cuándo una foto vale y cuándo hace falta otra (scripts/hooks/finished-open-notice.js,
// scripts/hooks/engram-drift-notice.js), en vez de diferirse entero con `deferred`. Todo en la carpeta del estado y con
// el nombre de quien lo usa:
//   · `<nombre>.json`: la foto, escrita de una vez (un archivo aparte y un cambio de nombre): quien la lee nunca ve una
//     a medias. Lleva `ts` (cuándo se miró) y lo que guarde quien la usa.
//   · `<nombre>.attempt`: cuándo se lanzó la última vuelta de fondo. Una vuelta lanzada que no renovó la foto en un rato
//     se nota: quien la usa decide cuánto espera.
//   · `<nombre>.lock`: una vuelta de fondo a la vez por máquina. El candado de un proceso que ya no vive, o uno vencido,
//     se toma; uno sin número de proceso y reciente es de otro que lo está creando, y no se toca.
// La vuelta de fondo es otro proceso, separado del que lo lanzó (no muere con su padre), sin consola ni ventana (también
// en Windows), y corre desde la carpeta del estado: en Windows, una carpeta de trabajo tomada no se deja borrar.
// Nada de esto rompe el arranque: un error deja la foto como estaba y lo dice quien la usa.
const archivoDeFoto = (stateDir, nombre, ext) => path.join(stateDir, `${nombre}.${ext}`);

/** La foto guardada, o null si no está o no se lee. Sin `ts` numérico no es una foto. */
function leerFoto(stateDir, nombre) {
  try {
    const f = JSON.parse(fs.readFileSync(archivoDeFoto(stateDir, nombre, 'json'), 'utf8'));
    return f && typeof f === 'object' && Number.isFinite(f.ts) ? f : null;
  } catch { return null; }
}

/** Deja la foto de una vez, con `ts` de ahora (o el que traiga `datos`). true si quedó. */
function guardarFoto(stateDir, nombre, datos) {
  const tmp = path.join(stateDir, `${nombre}.json.${process.pid}.tmp`);
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, ts: Date.now(), ...datos }));
    fs.renameSync(tmp, archivoDeFoto(stateDir, nombre, 'json'));
    return true;
  } catch {
    try { fs.rmSync(tmp, { force: true }); } catch { /* queda el temporal */ }
    return false;
  }
}

/** Cuándo se lanzó la última vuelta de fondo, o null. */
function ultimoIntento(stateDir, nombre) {
  try {
    const ts = JSON.parse(fs.readFileSync(archivoDeFoto(stateDir, nombre, 'attempt'), 'utf8')).ts;
    return Number.isFinite(ts) ? ts : null;
  } catch { return null; }
}

/** Anota el intento y lanza `script` con `args` de fondo. Sin poder lanzarla, la foto envejece y lo nota quien la usa. */
function lanzarDeFondo(stateDir, nombre, script, args = ['--background']) {
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(archivoDeFoto(stateDir, nombre, 'attempt'), JSON.stringify({ ts: Date.now() }));
    const hijo = spawn(process.execPath, [script, ...args], { cwd: stateDir, detached: true, stdio: 'ignore', windowsHide: true });
    hijo.on('error', () => { /* idem */ });
    hijo.unref();
  } catch { /* idem */ }
}

/** El candado de la vuelta de fondo: true si lo tomó. */
function tomarCandado(stateDir, nombre, venceMs) {
  const ruta = archivoDeFoto(stateDir, nombre, 'lock');
  for (let intento = 0; intento < 2; intento++) {
    try {
      fs.mkdirSync(stateDir, { recursive: true });
      fs.writeFileSync(ruta, String(process.pid), { flag: 'wx' });
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') return false;
      let vivo = false;
      try {
        const texto = fs.readFileSync(ruta, 'utf8').trim();
        const pid = Number(texto);
        const reciente = Date.now() - fs.statSync(ruta).mtimeMs < venceMs;
        if (reciente && !/^[0-9]+$/.test(texto)) vivo = true;
        else if (reciente && Number.isInteger(pid) && pid > 0) { try { process.kill(pid, 0); vivo = true; } catch (k) { vivo = k.code === 'EPERM'; } }
      } catch { vivo = false; }
      if (vivo) return false;
      try { fs.rmSync(ruta, { force: true }); } catch { return false; }
    }
  }
  return false;
}

/** Suelta el candado sólo si es el propio: si venció y lo tomó otro, es de ese otro. */
function soltarCandado(stateDir, nombre) {
  try {
    const ruta = archivoDeFoto(stateDir, nombre, 'lock');
    if (fs.readFileSync(ruta, 'utf8').trim() === String(process.pid)) fs.rmSync(ruta, { force: true });
  } catch { /* vence solo */ }
}

if (require.main === module && process.argv[2] === '--run') runInBackground(process.argv.slice(3));

module.exports = { deferred, shouldDefer, sayPhoto, ageText, filesOf, folderOf, LOCK_STALE_MS, RUN_TIMEOUT_MS,
  snapshot: { leerFoto, guardarFoto, ultimoIntento, lanzarDeFondo, tomarCandado, soltarCandado } };
