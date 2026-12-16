'use strict';
// steady-folder-watch.js — a stand-in for the system's folder notifications, for the tests of the live office.
//
// Con la máquina cargada, el servicio del sistema que avisa los cambios de una carpeta se satura: el aviso llega muchos
// segundos tarde o no llega, y la prueba que lo espera cae sin que la oficina tenga nada roto. Este archivo reemplaza
// `fs.watch` sólo para las carpetas: mira la carpeta cada pocos milisegundos y avisa lo mismo que avisaría el sistema
// (un nombre que aparece, desaparece o se reemplaza: `rename`; un archivo que cambia en el lugar: `change`). Un archivo
// suelto se sigue vigilando con el `fs.watch` de verdad, que no pasa por ese servicio. Lo que hace la oficina con cada
// aviso es su código de siempre: acá sólo cambia quién avisa.
//
// Se carga con `--require` en el proceso de la oficina, o con `require` en la prueba; al cargarse queda puesto.

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const systemWatch = fs.watch;
const SCAN_MS = 30;

const statOf = (target) => { try { return fs.lstatSync(target); } catch { return null; } };

// Lo que hay en la carpeta: por cada nombre, de qué archivo se trata y cómo está. `null` si la carpeta no está.
function entriesOf(dir) {
  let names;
  try { names = fs.readdirSync(dir); } catch { return null; }
  const entries = new Map();
  for (const name of names) {
    const st = statOf(path.join(dir, name));
    // lo que cambia adentro de una subcarpeta no es un cambio de esta
    if (st) entries.set(name, { ino: st.ino, state: st.isDirectory() ? '' : `${st.mtimeMs}:${st.ctimeMs}:${st.size}` });
  }
  return entries;
}

function steadyWatch(target, options, listener) {
  const onEvent = typeof options === 'function' ? options : listener;
  const first = statOf(target);
  const recursive = Boolean(options && typeof options === 'object' && options.recursive);
  // lo que no existe falla como falla el sistema; un archivo suelto y lo recursivo quedan con el sistema
  if (!first || !first.isDirectory() || recursive) return systemWatch.call(fs, target, options, listener);
  const watcher = new EventEmitter();
  if (onEvent) watcher.on('change', onEvent);
  let folderIno = first.ino;
  let seen = entriesOf(target) || new Map();
  let timer = null;
  let closed = false;
  let held = true;
  const tell = (event, name) => { if (!closed) watcher.emit('change', event, name); };
  const scan = () => {
    if (closed) return;
    const st = statOf(target);
    const ino = st && st.isDirectory() ? st.ino : null;
    if (ino !== folderIno) {
      // la carpeta misma se borró o se reemplazó
      folderIno = ino;
      tell('rename', path.basename(target));
    }
    const now = (ino != null && entriesOf(target)) || new Map();
    for (const name of new Set([...seen.keys(), ...now.keys()])) {
      const before = seen.get(name);
      const after = now.get(name);
      if (!before || !after || before.ino !== after.ino) tell('rename', name);
      else if (before.state !== after.state) tell('change', name);
    }
    seen = now;
    arm();
  };
  // cada vuelta arma la siguiente, y la que el dueño soltó (`unref`) sigue suelta
  function arm() {
    if (closed) return;
    timer = setTimeout(scan, SCAN_MS);
    if (!held) timer.unref();
  }
  arm();
  watcher.close = () => { closed = true; clearTimeout(timer); };
  watcher.ref = () => { held = true; if (timer) timer.ref(); return watcher; };
  watcher.unref = () => { held = false; if (timer) timer.unref(); return watcher; };
  return watcher;
}

fs.watch = steadyWatch;

module.exports = { steadyWatch, systemWatch, SCAN_MS };
