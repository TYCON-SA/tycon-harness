#!/usr/bin/env node
'use strict';
// finished-open-notice.js — SessionStart: lo terminado sin cerrar de esta máquina, de cualquier sesión. Una ejecución
// con todos sus pasos hechos que sigue abierta, o un camino corto con su pedido abierto o su rama ya en main
// (skills/tycon-pipeline/scripts/lib/finished-open.js decide qué es eso). Además, las carpetas de trabajo con cambios
// sin commitear y ninguna sesión viva adentro: el código que quedó tirado al cerrarse su sesión.
//
// Muestra hasta cinco y «y N más». Cada renglón dice la story (o el motivo del camino corto), la sesión y cómo se cierra:
// si la sesión vive, la cierra ella (sin comando); si murió, `marker.js clear-session <sesión>` (o `adhoc clear-orphan`
// para un camino corto); si su ejecución está perdida, `clear-session <sesión> --lost`, que firma una persona; si no se sabe
// si vive (Codex no deja registro de sesión), lo dice y no da comando. Nada se cierra solo: el aviso sólo mira.
//
// Todo el recorrido tiene un tope de 5 s (lo que no se llegó a mirar se dice como no medido) y la consulta del pedido de
// un camino corto, una foto de 10 minutos. Los caminos cortos de sesiones que ya no están, sin tocarse hace más de 7
// días, sólo se cuentan, con el comando para cerrarlos. También dice la deuda de evidencia en vivo vencida
// (`debtNotice` de unclosed-runs-notice.js): es lo único que escribe, el cierre de una deuda ya pagada en `gates.log`.
// Con lo que ya miró deja la foto de lo que espera la revisión de la persona (scripts/lib/review-load.js,
// `review-load.json` de la carpeta de estado), que leen los avisos de la coordinadora y /wip: nadie decide con ella.
//
// El arranque no espera la mirada (F19: era el gancho más lento del arranque, 5 s en cada sesión). Dice la foto que dejó
// la mirada anterior, con su edad, y lanza de fondo la de ahora (`--background`, una a la vez por máquina y a lo sumo
// una por minuto, con un tope de 30 s en vez de 5: mira más), que deja la foto para el arranque siguiente. Sin una foto
// vigente (la primera vez, de más de 3 h, ilegible, con hora adelantada, o una vuelta lanzada hace más de 2 minutos que
// no la renovó) mira en línea como antes y la deja. Lo que se avisaba se sigue avisando: a lo sumo con la demora de un
// arranque, y dicha. La deuda vencida nunca va en la foto: se dice en línea, porque su sello es de una vez por día.
// Nunca rompe el arranque: sale 0 siempre. Off: TYCON_FINISHED_OPEN_NOTICE=0 (todo) o TYCON_UNSAVED_FOLDERS=0 (las carpetas).
// Siempre en línea, sin foto: TYCON_FINISHED_OPEN_BACKGROUND=0. TYCON_FINISHED_OPEN_NOW fija la hora (pruebas).
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'finished-open.js');
const MARKER_JS = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'marker.js');
// la foto de la mirada anterior: cuánto vale, desde cuándo no hace falta otra, y el tope de la mirada de fondo
const FOTO = 'finished-open-notice.json';
const FOTO_VIGENTE_MS = 3 * 3600 * 1000;
const FOTO_RECIENTE_MS = 60 * 1000;
const TOPE_DE_FONDO_MS = 30 * 1000;
// cuándo se lanzó la última vuelta de fondo: si pasaron 2 minutos y la foto no es más nueva, la vuelta no entregó
const INTENTO = 'finished-open-notice.attempt';
const SIN_ENTREGAR_MS = 2 * 60 * 1000;
// una vuelta de fondo a la vez: el candado de un proceso que ya no vive, o de más de 5 minutos, se toma
const CANDADO = 'finished-open-notice.lock';
const CANDADO_VENCE_MS = 5 * 60 * 1000;

async function main({ env = process.env, home = os.homedir(), write = (t) => process.stdout.write(t), topeMs, deuda = true } = {}) {
  // las corridas del banco lanzan `claude -p`: un aviso acá se leería como parte del caso
  if (env.TYCON_EVAL_SANDBOX === '1' || env.TYCON_FINISHED_OPEN_NOTICE === '0') return;
  try { fs.readFileSync(0, 'utf8'); } catch { /* el evento no hace falta: el aviso es de toda la máquina */ }
  const tope = topeMs ? { topeMs } : {};
  const fijo = Date.parse(env.TYCON_FINISHED_OPEN_NOW || '');
  const now = Number.isFinite(fijo) ? fijo : Date.now();
  const stateDir = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(home);
  // si lo de las corridas falla, se dice y los avisos que siguen salen igual: la deuda vencida no espera a otro día
  let lines = [];
  let terminados = null;
  try { terminados = require(LIB).machine({ home, stateDir, now, markerJs: MARKER_JS, ...tope }); ({ lines } = terminados); } catch (e) {
    write(`🔔 terminado sin cerrar: no pude mirar (${String((e && e.message) || e).split('\n')[0]})\n`);
  }
  if (lines.length) write(`🔔 terminado sin cerrar en esta máquina (nada se cierra solo; cerralo después del último push y del último pedido):\n${lines.map((l) => `  · ${l}`).join('\n')}\n`);
  // la deuda de evidencia en vivo vencida: este gancho se instala siempre, el de las corridas sin cerrar sólo con el buzón
  if (deuda) avisarDeuda({ env, home, write });
  let carpetas = null;
  if (env.TYCON_UNSAVED_FOLDERS !== '0') {
    carpetas = await require(LIB).unsavedFolderItems({ home, now, env, ...tope });
    const sueltas = require(LIB).unsavedFolderLines(carpetas);
    if (sueltas.length) write(`🔔 carpetas de trabajo con cambios sin commitear y sin sesión (no toco nada; commitealos y empujalos a su rama, o descartalos a conciencia):\n${sueltas.map((l) => `  · ${l}`).join('\n')}\n`);
  }
  await dejarFoto({ env, home, stateDir, now, terminados, carpetas });
}

/** La foto de lo que espera revisión, con lo que el arranque ya miró. Si algo falla, no rompe el arranque. */
async function dejarFoto({ env, home, stateDir, now, terminados, carpetas }) {
  try {
    const RL = require(path.join(ROOT, 'scripts', 'lib', 'review-load.js'));
    const r = await RL.reviewLoad({ home, stateDir, ahora: now, env, deps: {
      machine: () => { if (!terminados) throw new Error('el arranque no los pudo mirar'); return terminados; },
      folderItems: async () => { if (!carpetas) throw new Error('TYCON_UNSAVED_FOLDERS=0: el arranque no las miró'); return carpetas; },
    } });
    RL.escribirFoto(stateDir, r, now);
  } catch (_) { /* la foto es para avisar: sin ella, los avisos dicen que no la hay */ }
}

function avisarDeuda({ env, home, write }) {
  require(path.join(__dirname, 'unclosed-runs-notice.js')).debtNotice({ env, home, write: (t) => write(`${t}\n`) });
}

/** Lo que va en la foto (todo menos la deuda), en un texto; un error queda dicho como «no pude mirar», no como «nada abierto». */
async function mirar(opciones) {
  let salida = '';
  try { await main({ ...opciones, deuda: false, write: (t) => { salida += t; } }); } catch (e) {
    salida += `🔔 terminado sin cerrar: no pude mirar (${String((e && e.message) || e).split('\n')[0]})\n`;
  }
  return salida;
}

/**
 * La foto vigente `{ ts, salida }`, o null: no está, no se lee, es de más de 3 h, tiene la hora adelantada, o la vuelta
 * de fondo que se lanzó después de ella pasó los 2 minutos sin renovarla (una vuelta que falla no deja la foto vieja).
 */
function fotoVigente(stateDir, ahora) {
  let f;
  try { f = JSON.parse(fs.readFileSync(path.join(stateDir, FOTO), 'utf8')); } catch { return null; }
  if (!f || typeof f.salida !== 'string' || !Number.isFinite(f.ts)) return null;
  const edad = ahora - f.ts;
  if (edad < 0 || edad > FOTO_VIGENTE_MS) return null;
  let intento = null;
  try { intento = JSON.parse(fs.readFileSync(path.join(stateDir, INTENTO), 'utf8')).ts; } catch { intento = null; }
  const pendiente = Number.isFinite(intento) && intento > f.ts;
  if (pendiente && ahora - intento > SIN_ENTREGAR_MS) return null;
  return { ...f, pendiente };
}

/** Deja la foto de una vez (un archivo aparte y un cambio de nombre): quien la lee nunca ve una a medias. */
function guardarFoto(stateDir, salida) {
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    const tmp = path.join(stateDir, `${FOTO}.${process.pid}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, ts: Date.now(), salida }));
    fs.renameSync(tmp, path.join(stateDir, FOTO));
  } catch { /* sin foto, el próximo arranque mira en línea */ }
}

const edadDicha = (ms) => (ms < 90 * 60 * 1000 ? `${Math.max(1, Math.round(ms / 60000))} min` : `${Math.round(ms / 3600000)} h`);

/** El gancho de arranque: la foto vigente y la vuelta de fondo, o la mirada en línea si no hay foto. */
async function arranque({ env = process.env, home = os.homedir(), write = (t) => process.stdout.write(t), lanzar = lanzarDeFondo } = {}) {
  if (env.TYCON_EVAL_SANDBOX === '1' || env.TYCON_FINISHED_OPEN_NOTICE === '0') return;
  if (env.TYCON_FINISHED_OPEN_BACKGROUND === '0') { write(await mirar({ env, home })); avisarDeuda({ env, home, write }); return; }
  const stateDir = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(home);
  const ahora = Date.now();
  const foto = fotoVigente(stateDir, ahora);
  if (!foto) {
    const salida = await mirar({ env, home });
    write(salida);
    guardarFoto(stateDir, salida);
  } else {
    try { fs.readFileSync(0, 'utf8'); } catch { /* el evento no hace falta */ }
    // la edad primero: quien lee sabe de cuándo es antes de leer un comando
    if (foto.salida) write(`ℹ️ terminado sin cerrar: lo de abajo es lo que se vio hace ${edadDicha(ahora - foto.ts)}; lo de ahora se mira de fondo y sale en el próximo arranque.\n${foto.salida}`);
    // con una vuelta en camino no se lanza otra: su intento no se pisa, y si no entrega a los 2 minutos se nota
    if (ahora - foto.ts > FOTO_RECIENTE_MS && !foto.pendiente) lanzar(stateDir);
  }
  // la deuda vencida se dice una vez por día con su sello: va en línea, nunca en una foto que se puede pisar
  avisarDeuda({ env, home, write });
}

function lanzarDeFondo(stateDir) {
  try {
    fs.writeFileSync(path.join(stateDir, INTENTO), JSON.stringify({ ts: Date.now() }));
    const { spawn } = require('child_process');
    // desde la carpeta del estado: en Windows, una carpeta de trabajo tomada no se deja borrar mientras dura la vuelta
    const hijo = spawn(process.execPath, [__filename, '--background'], { cwd: stateDir, detached: true, stdio: 'ignore', windowsHide: true });
    hijo.on('error', () => { /* sin la vuelta de fondo, la foto envejece y un arranque mira en línea */ });
    hijo.unref();
  } catch { /* idem */ }
}

/**
 * El candado de la vuelta de fondo: true si lo tomó. Se toma el de un proceso muerto o uno de más de 5 minutos; uno sin
 * pid y reciente es de otro que lo está creando, y no se toca.
 */
function tomarCandado(stateDir) {
  const ruta = path.join(stateDir, CANDADO);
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
        const reciente = Date.now() - fs.statSync(ruta).mtimeMs < CANDADO_VENCE_MS;
        if (reciente && !/^[0-9]+$/.test(texto)) vivo = true;
        else if (reciente && Number.isInteger(pid) && pid > 0) { try { process.kill(pid, 0); vivo = true; } catch (k) { vivo = k.code === 'EPERM'; } }
      } catch { vivo = false; }
      if (vivo) return false;
      try { fs.rmSync(ruta, { force: true }); } catch { return false; }
    }
  }
  return false;
}

/** La vuelta de fondo: mira con el tope largo y deja la foto. Nunca escribe en la consola. */
async function deFondo({ env = process.env, home = os.homedir() } = {}) {
  if (env.TYCON_EVAL_SANDBOX === '1' || env.TYCON_FINISHED_OPEN_NOTICE === '0') return;
  const stateDir = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(home);
  if (!tomarCandado(stateDir)) return;
  try { guardarFoto(stateDir, await mirar({ env, home, topeMs: TOPE_DE_FONDO_MS })); } finally { soltarCandado(stateDir); }
}

/** Suelta el candado sólo si es el propio: si venció y lo tomó otro, es de ese otro. */
function soltarCandado(stateDir) {
  try {
    const ruta = path.join(stateDir, CANDADO);
    if (fs.readFileSync(ruta, 'utf8').trim() === String(process.pid)) fs.rmSync(ruta, { force: true });
  } catch { /* vence a los 5 minutos */ }
}

if (require.main === module) {
  const correr = process.argv.includes('--background') ? deFondo : arranque;
  // en una sesión, lo terminado sin cerrar y las carpetas sin commitear salen sólo en la coordinadora viva (o en cualquiera,
  // sin ella), una vez por día; «no pude mirar» y la deuda vencida, en todas (scripts/lib/startup-audience.js, T-1028)
  if (correr === arranque) {
    try { require('../lib/startup-audience.js').install({ name: 'finished-open-notice', script: __filename, classify: (h) => (/terminado sin cerrar en esta máquina|carpetas de trabajo con cambios sin commitear/.test(h) ? 'machine' : 'all') }); } catch { /* sin la pieza, el aviso sale entero */ }
  }
  // un error no rompe el arranque, pero no se calla como «nada abierto»
  correr().catch((e) => {
    if (correr === deFondo) return;
    try { process.stdout.write(`🔔 terminado sin cerrar: no pude mirar (${String((e && e.message) || e).split('\n')[0]})\n`); } catch { /* nada */ }
  }).finally(() => process.exit(0));
}

module.exports = { main, arranque, deFondo, soltarCandado };
