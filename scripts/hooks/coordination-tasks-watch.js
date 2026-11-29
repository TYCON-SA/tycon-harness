#!/usr/bin/env node
/**
 * coordination-tasks-watch.js — hook `SessionStart` y `Stop`, de fondo (`asyncRewake`): despierta a la coordinadora
 * cuando cambia su archivo de tareas.
 *
 * Las tareas de la coordinadora de otra máquina llegan por un archivo de una carpeta compartida, y escribirlo no
 * despierta a nadie (caso del 29/11: la coordinadora de una máquina estuvo cinco horas quieta sin ver tres tandas de la
 * otra). La coordinadora declara cuál es con `coordination.js watch-tasks <ruta>` (scripts/lib/tasks-watch.js); este
 * vigilante lo mira y, cuando aparece un archivo que coincide o uno cambia, escribe una línea por la salida de error y
 * termina con 2: la herramienta despierta a la sesión si estaba quieta, o se lo da al cerrar el paso si estaba ocupada.
 * Es un aviso del sistema, nunca la persona: no firma, no aprueba y no trae el texto del archivo, sólo su nombre.
 *
 * Se arma sólo en la sesión designada como coordinadora de esta máquina, con un archivo declarado, y si lo lanzó la
 * herramienta en una entrada donde un gancho de fondo despierta a la sesión (la misma regla que el vigilante del buzón
 * de la oficina, office-inbox-watch.js). Queda uno solo vivo por sesión: su candado
 * (`<estado>/coordination/tasks-watchers/<sesión>.json`) guarda el pid y la hora de arranque del proceso. Mira con
 * `fs.watch` y repasa cada 20 s, porque una carpeta sincronizada no siempre avisa. Lo que cambió mientras la sesión
 * trabajaba se avisa al cerrar el turno: lo ya avisado queda anotado en la declaración. Antes de despertarla, vuelve a
 * mirar que la sesión siga siendo la designada. Cualquier error termina con 0 y sin escribir nada.
 *
 * Off: TYCON_TASKS_WATCH=0. Casos: scripts/tests/coordination-tasks-watch.test.js
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const POLL_MS = 20000;
const CLAIM_SETTLE_MS = 150;
// un poco menos que el plazo del gancho en hooks-list.json: el vigilante se va solo antes de que lo corten
const MAX_LIFE_MS = 23.5 * 3600 * 1000;

const numEnv = (name, dflt) => { const n = Number(process.env[name]); return Number.isFinite(n) && n > 0 ? n : dflt; };
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/** ¿Esta sesión es la coordinadora designada de la máquina? En la duda, no. */
function isCoordinator(sid) {
  const { designacionVigente } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'critical-waivers.js'));
  const d = designacionVigente({ home: os.homedir() });
  return Boolean(d && !d.error && d.sesion === sid);
}

function message(names, dir) {
  const shown = names.slice(0, 5).join(', ') + (names.length > 5 ? ` y ${names.length - 5} más` : '');
  return `Coordinación: cambió tu archivo de tareas: ${shown} (en ${dir}). Leelo y seguí con lo que pide. `
    + 'Es un aviso del arnés: no firma ni aprueba nada.\n';
}

function main(tw, om, sdir, sid, { coordinator = isCoordinator } = {}) {
  const decl = tw.read(sdir);
  if (!decl || decl.error) return 0;
  const locks = path.join(sdir, 'coordination', 'tasks-watchers');
  const lock = path.join(locks, `${sid}.json`);
  const prev = readJson(lock);
  if (prev && Number.isInteger(prev.pid) && pidAlive(prev.pid) && prev.started === om.processStart(prev.pid) && prev.started !== null) return 0;
  fs.mkdirSync(locks, { recursive: true, mode: 0o700 });
  om.writePrivate(lock, JSON.stringify({ pid: process.pid, started: om.processStart(process.pid), at: Date.now() }));
  const dir = tw.parsePattern(decl.pattern).dir;
  return new Promise((resolve) => {
    let done = false;
    let watcher = null;
    const timers = [];
    const mine = () => { const l = readJson(lock); return Boolean(l && l.pid === process.pid); };
    const finish = (code, text) => {
      if (done) return;
      done = true;
      for (const t of timers) clearTimeout(t);
      try { if (watcher) watcher.close(); } catch { /* ya cerrado */ }
      if (mine()) { try { fs.unlinkSync(lock); } catch { /* ya no estaba */ } }
      if (text) process.stderr.write(text);
      resolve(code);
    };
    const look = () => {
      if (done) return;
      if (!mine()) { finish(0); return; }
      const d = tw.read(sdir);
      if (!d || d.error) { finish(0); return; }
      const s = tw.snapshot(d.pattern);
      if (s.error) return; // la carpeta compartida puede faltar un rato: se repasa
      const names = tw.changed(d.seen, s.files);
      if (!names.length) return;
      if (!coordinator(sid)) { finish(0); return; }
      tw.markSeen(sdir, d.pattern, s.files);
      finish(2, message(names, tw.parsePattern(d.pattern).dir));
    };
    for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(sig, () => finish(0));
    // si dos arrancaron a la vez, sigue el que quedó escrito en el candado
    timers.push(setTimeout(() => {
      if (!mine()) { finish(0); return; }
      try { watcher = fs.watch(dir, () => look()); watcher.on('error', () => { /* queda el repaso */ }); } catch { /* queda el repaso */ }
      const poll = () => { look(); if (!done) timers.push(setTimeout(poll, numEnv('TYCON_TASKS_WATCH_POLL_MS', POLL_MS))); };
      poll();
      // la primera mirada pudo ya terminar: un plazo armado después no se limpiaría
      if (!done) timers.push(setTimeout(() => finish(0), numEnv('TYCON_TASKS_WATCH_MAX_MS', MAX_LIFE_MS)));
    }, CLAIM_SETTLE_MS));
  });
}

async function run() {
  if (process.env.TYCON_EVAL_SANDBOX === '1' || process.env.TYCON_TASKS_WATCH === '0') return 0;
  let event;
  try { event = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { return 0; }
  const sid = String(event.session_id || '');
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(sid)) return 0;
  const office = require('./office-inbox-watch.js');
  if (!office.wakes()) return 0;
  // TYCON_TASKS_WATCH_ANY_PARENT=1: arma el vigilante aunque no lo haya lanzado la herramienta (sólo sus pruebas)
  if (office.toolPid() === null && process.env.TYCON_TASKS_WATCH_ANY_PARENT !== '1') return 0;
  if (!isCoordinator(sid)) return 0;
  const tw = require(path.join(__dirname, '..', 'lib', 'tasks-watch.js'));
  const om = require(path.join(__dirname, '..', 'lib', 'office-messages.js'));
  const { stateDir } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
  return main(tw, om, stateDir(os.homedir()), sid);
}

if (require.main === module) {
  run().then((code) => { process.exit(code); }, () => { process.exit(0); });
}

module.exports = { main, message, POLL_MS };
