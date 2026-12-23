'use strict';
/**
 * resumed-sessions.js — el registro de retomadas: qué sesión retomó a cuál.
 *
 * `coordination.js relaunch` relanza una sesión parada; retomada con otro modelo, Claude Code le da otro número. Con un
 * renglón `{ ts, de, a, por, cwd }` en `coordination/resumed.jsonl` de la carpeta del estado, la nueva se queda con el
 * trabajo de la vieja (su camino corto, su reserva del turno) sin adoptar ni traspasar nada a mano. El registro sólo crece:
 * lo escribe `relaunch`, y nada más.
 *
 * Una sesión retomada por dos (dos renglones con el mismo `de` y distinto `a`) es ambigua: la cadena no se sigue, y quien
 * la lee lo dice. Un ciclo se corta. El lector mira sólo la cola del archivo, porque el portón de edición lo consulta en
 * cada edición de una sesión sin camino corto propio.
 */

const fs = require('fs');
const path = require('path');

const COLA_BYTES = 256 * 1024;

const archivoDe = (stateDir) => path.join(stateDir, 'coordination', 'resumed.jsonl');

/** Anota que `a` es la retomada de `de`. `{ ok: true }` o `{ ok: false, motivo }`; nunca tira. */
function anotarRetomada(stateDir, { de, a, por = null, cwd = null } = {}) {
  if (!de || !a) return { ok: false, motivo: 'falta la sesión vieja o la nueva' };
  if (String(de) === String(a)) return { ok: false, motivo: 'una sesión no se retoma a sí misma' };
  try {
    const f = archivoDe(stateDir);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, `${JSON.stringify({ ts: new Date().toISOString(), de: String(de), a: String(a), por: por || null, cwd: cwd || null })}\n`, 'utf8');
    return { ok: true };
  } catch (e) {
    return { ok: false, motivo: `no pude escribir el registro de retomadas (${e.code || e.message})` };
  }
}

/**
 * Los renglones legibles de la cola del registro, en orden. Sin archivo, ninguno. Un archivo que está y no se puede leer
 * (permisos, disco) no es «no hubo retomadas»: la lista vuelve vacía con `problema`, y quien la lee lo dice. Con
 * `entero`, el archivo entero y no sólo la cola: lo pide quien decide con el registro (el click que pasa a la retomada),
 * para que una retomada vieja no quede fuera de la cuenta; ahí un renglón roto también vuelve con `problema`.
 */
function leer(stateDir, { entero = false } = {}) {
  const f = archivoDe(stateDir);
  let txt = '';
  try {
    // una carpeta con el nombre del registro es un registro que no se puede leer, no uno vacío: en Windows se abre sin
    // error y mide 0 bytes. Se mira lo que se abrió antes de leer; sin bloquear, así una tubería no deja esperando
    const fd = fs.openSync(f, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile()) throw Object.assign(new Error('no es un archivo común'), { code: st.isDirectory() ? 'EISDIR' : 'ENOTREG' });
      const { size } = st;
      const n = entero ? size : Math.min(size, COLA_BYTES);
      // con la cola cortada se lee también el byte de antes: si es un salto de línea, la primera línea está entera
      const extra = n < size ? 1 : 0;
      const buf = Buffer.alloc(n + extra);
      fs.readSync(fd, buf, 0, n + extra, size - n - extra);
      txt = buf.toString('utf8', extra);
      // cortada por la mitad, la primera línea no se entiende: se descarta
      if (extra && buf[0] !== 0x0a) txt = txt.slice(txt.indexOf('\n') + 1);
    } finally { fs.closeSync(fd); }
  } catch (e) {
    if (e && e.code === 'ENOENT') return [];
    return Object.assign([], { problema: `no pude leer el registro de retomadas (${(e && (e.code || e.message)) || e})` });
  }
  const filas = [];
  let rotos = 0;
  for (const linea of txt.split('\n')) {
    if (!linea.trim()) continue;
    try {
      const r = JSON.parse(linea);
      if (r && typeof r.de === 'string' && typeof r.a === 'string' && r.de && r.a) filas.push(r);
    } catch (_) { rotos++; /* un renglón roto no tumba el registro */ }
  }
  // quien lee el registro entero decide con él: un renglón roto puede ser una retomada que no se ve, y no se sigue
  if (entero && rotos) return Object.assign([], { problema: `el registro de retomadas tiene ${rotos} renglón(es) que no se entienden, y uno puede ser una retomada que no veo` });
  return filas;
}

/** La sesión que `sid` retomó (la anterior en la cadena), o null. Con dos, la más reciente. */
function retomadaDe(stateDir, sid, filas = leer(stateDir)) {
  const de = filas.filter((r) => r.a === String(sid)).pop();
  return de ? de.de : null;
}

/** Las sesiones anteriores de `sid`, de la más cercana a la más vieja (S3 → [S2, S1]). Corta los ciclos. */
function anteriores(stateDir, sid, filas = leer(stateDir)) {
  const vistas = new Set([String(sid)]);
  const out = [];
  for (let s = retomadaDe(stateDir, sid, filas); s && !vistas.has(s); s = retomadaDe(stateDir, s, filas)) {
    vistas.add(s);
    out.push(s);
  }
  return out;
}

/**
 * La última sesión de la cadena que arranca en `sid`: `{ vigente }`, o `{ vigente: null, ambigua }` si una sesión de la
 * cadena fue retomada por dos, o `{ vigente: null, ciclo }` si la cadena vuelve sobre sí misma.
 */
function vigenteDe(stateDir, sid, filas = leer(stateDir)) {
  const vistas = new Set();
  let s = String(sid);
  for (;;) {
    if (vistas.has(s)) return { vigente: null, ciclo: `la cadena de retomadas de ${sid} vuelve sobre ${s}` };
    vistas.add(s);
    const siguientes = [...new Set(filas.filter((r) => r.de === s).map((r) => r.a))];
    if (!siguientes.length) return { vigente: s };
    if (siguientes.length > 1) return { vigente: null, ambigua: `${s} figura retomada por ${siguientes.join(' y por ')}` };
    [s] = siguientes;
  }
}

module.exports = { anotarRetomada, leer, retomadaDe, anteriores, vigenteDe, archivoDe };
