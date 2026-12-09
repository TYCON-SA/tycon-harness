'use strict';
// frozen-lists.js — una lista de pendientes congelada no se vuelve a escribir: los pendientes viven en el tablero.
//
// Una lista está congelada si su renglón 1 trae la marca `tycon:congelada`, se llame como se llame: así la que se
// congele mañana queda cubierta sin tocar el arnés. Tampoco se arma una lista nueva de pendientes en la carpeta de la
// coordinadora (`esListaNueva`). Lo usan el freno de Edit y Write
// (skills/tycon-pipeline/scripts/on-frozen-list-write.js) y la puerta de la consola (on-bash-write-gate.js, también
// PowerShell). Leerla sigue libre. El mensaje manda a `board.js add`.
//
// Es una regla de orden, no de seguridad: si algo no se puede leer, pasa y queda una línea en el registro de errores de
// ganchos. Se apaga con TYCON_FROZEN_LIST_GUARD=0.
const fs = require('fs');
const os = require('os');
const path = require('path');

const MARK = 'tycon:congelada';
// el renglón 1 alcanza con los primeros bytes: un título largo no pasa de esto
const HEAD_BYTES = 4096;
const BOARD_JS = path.join(__dirname, '..', 'tools', 'office', 'board.js');

const apagado = (env = process.env) => String(env.TYCON_FROZEN_LIST_GUARD || '').trim() === '0';

function stateDirOf(home) {
  return require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(home || os.homedir());
}

/** Una línea en el registro de errores de ganchos; si no se puede, nada. */
function anotar(stateDir, texto) {
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.appendFileSync(path.join(stateDir, 'hook-errors.log'), `[${new Date().toISOString()}] frozen-lists: ${texto}\n\n`, 'utf8');
  } catch { /* sin dónde anotarlo, pasa igual */ }
}

/**
 * ¿El renglón 1 del archivo trae la marca? Un archivo que no existe no está congelado, y una carpeta tampoco (un comando
 * nombra carpetas todo el tiempo: no son una lista ni una falla para el registro); otra falla al leer, tira.
 */
function isFrozen(file) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR' || e.code === 'EISDIR') return false; throw e; }
  try {
    const buf = Buffer.alloc(HEAD_BYTES);
    let n;
    try { n = fs.readSync(fd, buf, 0, HEAD_BYTES, 0); } catch (e) { if (e.code === 'EISDIR') return false; throw e; }
    return buf.subarray(0, n).toString('utf8').split('\n')[0].includes(MARK);
  } finally { fs.closeSync(fd); }
}

// Una lista NUEVA de pendientes en la carpeta de la coordinadora: un .md que todavía no existe, en una carpeta que se
// llama `coordinadora`, cuyo nombre dice lista, pendientes, triaje, barrido o unificado. Los pendientes van al tablero:
// una lista aparte vuelve a partirlos en dos lugares. Un encargo (`encargo-…`) no es una lista, diga lo que diga.
const NOMBRE_DE_LISTA = /(?:^|[-_.\s])(?:listas?|pendientes|triajes?|barridos?|unificad[ao]s?)(?=[-_.\s]|$)/i;
function esListaNueva(file) {
  const nombre = path.basename(String(file));
  if (!/\.md$/i.test(nombre) || /^encargo[-_]/i.test(nombre)) return false;
  if (path.basename(path.dirname(String(file))).toLowerCase() !== 'coordinadora') return false;
  if (!NOMBRE_DE_LISTA.test(nombre.replace(/\.md$/i, ''))) return false;
  try { fs.statSync(file); return false; } catch (e) { if (e.code === 'ENOENT') return true; throw e; }
}

function mensajeDeListaNueva(file) {
  return [
    `⛔ ${file} sería una lista nueva de pendientes en la carpeta de la coordinadora: los pendientes van al tablero de la oficina, como los de la lista congelada.`,
    `   Para sumar uno: node "${BOARD_JS}" add titulo="…" corto="…" estado=sin-empezar grupo="Esta semana" nota="…"`,
    '   Para cambiar uno: set T-41 campo=valor; para cerrarlo: close T-41. Un encargo (encargo-…) o una medición no son una lista: van con otro nombre.',
  ].join('\n');
}

function mensaje(file) {
  return [
    `⛔ ${file} es una lista congelada (su renglón 1 dice ${MARK}): los pendientes van al tablero de la oficina, no acá.`,
    `   Para sumar uno: node "${BOARD_JS}" add titulo="…" corto="…" estado=sin-empezar grupo="Esta semana" nota="…"`,
    '   Para cambiar uno: set T-41 campo=valor; para cerrarlo: close T-41. La lista queda como archivo histórico.',
  ].join('\n');
}

/**
 * `{ block }` si alguno de los archivos es una lista congelada; null si no. `files`: la lista o una función que la
 * arma (así lo que tarda en calcularse no corre con el freno apagado). Una falla deja pasar y se anota.
 */
function judge({ files, env = process.env, stateDir, home } = {}) {
  if (apagado(env)) return null;
  try {
    const lista = typeof files === 'function' ? files() : files;
    for (const f of lista || []) {
      try {
        if (isFrozen(f)) return { block: `${mensaje(f)}\n` };
        if (esListaNueva(f)) return { block: `${mensajeDeListaNueva(f)}\n` };
      } catch (e) { anotar(stateDir || stateDirOf(home), `no pude leer ${f} (${e.code || e.message}): pasa`); }
    }
  } catch (e) { anotar(stateDir || stateDirOf(home), `no pude armar la lista de archivos (${e.message}): pasa`); }
  return null;
}

module.exports = { MARK, isFrozen, esListaNueva, judge, apagado };
