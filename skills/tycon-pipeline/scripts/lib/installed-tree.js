'use strict';
// installed-tree.js — el árbol instalado del arnés y si una ruta cae adentro, por ruta real.
//
// En una máquina con instalación por versión, el arnés vive en la casa propia (`~/.tycon/harness`, con `team`,
// `third-party` y `previous` al lado) y se entra también por los enlaces de la carpeta de Claude Code. Ese árbol lo reemplaza entero
// cada actualización: el agente no lo escribe, y el arnés se cambia con un pedido a su repo. En modo automático Claude
// Code aprueba solo las escrituras fuera del proyecto, así que el que frena es el portón de escrituras.
//
// Una máquina cuyo arnés enlazado es un clon de trabajo no tiene árbol instalado: ese clon es de quien lo mantiene.
// Las rutas salen de scripts/setup/harness/tycon-home.js; en un clon de skills aparte (sin scripts/ al lado) no hay
// árbol que negar.
const fs = require('fs');
const os = require('os');
const path = require('path');

const TYCON_HOME_LIB = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'setup', 'harness', 'tycon-home.js');
const tyconHome = fs.existsSync(TYCON_HOME_LIB) ? require(TYCON_HOME_LIB) : null;

const SIBLINGS = ['team', 'third-party', 'previous'];

/**
 * La ruta real de `p`, como la resuelve el sistema al escribir: cada parte se sigue en orden, así que un `..` después
 * de un enlace sube desde el destino del enlace, y un enlace roto se sigue hasta su destino aunque todavía no exista.
 * Lo que no existe se agrega tal cual.
 */
// En Windows, la versión nativa: expande los nombres cortos (`TYCON~1` es `.tycon`) y da las mayúsculas reales. La de
// JavaScript los deja tal cual, y una escritura por `~/TYCON~1/state/…` no se veía adentro del estado
const real = process.platform === 'win32' ? fs.realpathSync.native : fs.realpathSync;

function realPath(p, depth = 0) {
  const s = String(p);
  const abs = path.isAbsolute(s) ? s : `${process.cwd()}${path.sep}${s}`;
  const corto = deUnaVez(abs);
  if (corto !== null) return corto;
  const root = path.parse(abs).root;
  let cur = root;
  try { cur = real(root); } catch (_) { /* la raíz queda como vino */ }
  for (const part of abs.slice(root.length).split(/[\\/]+/)) {
    if (!part || part === '.') continue;
    if (part === '..') { cur = path.dirname(cur); continue; }
    cur = follow(path.join(cur, part), depth);
  }
  return cur;
}

/**
 * Lo mismo que parte por parte, con menos consultas al disco: la parte que existe la resuelve el sistema de una vez, y
 * lo que falta se agrega tal cual. Da null (y se sigue parte por parte) con un `..` (sube desde el destino de un enlace,
 * y la de una vez lo resolvería antes de seguirlo), con una ruta escrita de otra forma que la normal (`.`, `//`, la
 * barra del final), cuando lo primero que falta es un enlace roto (se sigue hasta su destino) y ante otro error que
 * «no existe».
 */
const NO_EXISTE = ['ENOENT', 'ENOTDIR'];
function deUnaVez(abs) {
  if (/(^|[\\/])\.\.([\\/]|$)/.test(abs) || path.normalize(abs) !== abs || /[\\/]$/.test(abs)) return null;
  const faltan = [];
  for (let d = abs; ;) {
    let r = null;
    try { r = real(d); } catch (e) { if (!NO_EXISTE.includes(e && e.code)) return null; }
    if (r !== null) {
      if (!faltan.length) return r;
      try { fs.lstatSync(path.join(d, faltan[faltan.length - 1])); return null; } catch (e) { if (!NO_EXISTE.includes(e && e.code)) return null; }
      return path.join(r, ...faltan.reverse());
    }
    const arriba = path.dirname(d);
    if (arriba === d) return null;
    faltan.push(path.basename(d));
    d = arriba;
  }
}

function follow(p, depth) {
  try { return real(p); } catch (_) { /* no existe, o es un enlace roto */ }
  let st = null;
  try { st = fs.lstatSync(p); } catch (_) { return p; }
  if (!st.isSymbolicLink() || depth >= 40) return p;
  let target;
  try { target = fs.readlinkSync(p); } catch (_) { return p; }
  return realPath(path.isAbsolute(target) ? target : `${path.dirname(p)}${path.sep}${target}`, depth + 1);
}

/**
 * Las raíces reales del árbol instalado, o `[]` si la máquina no tiene instalación por versión. Sin tycon-home.js al
 * lado (un clon de skills aparte, de antes de la casa propia) tampoco hay instalación por versión: no hay árbol que negar.
 */
function roots({ home = os.homedir() } = {}) {
  if (!tyconHome || !tyconHome.isReleaseMachine(home)) return [];
  const out = [];
  const harness = tyconHome.harnessDir(home);
  if (harness) out.push(realPath(harness));
  const own = path.dirname(tyconHome.ownStateDir(home));   // `~/.tycon` o TYCON_HOME
  for (const d of SIBLINGS) {
    const p = path.join(own, d);
    if (fs.existsSync(p)) out.push(realPath(p));
  }
  return [...new Set(out)];
}

/** ¿`file` está adentro de `root`? Sin distinguir mayúsculas en ningún sistema. */
function isInside(root, file, platform) {
  return require('./path-resolver.js').insideOf(root, { platform, ignoreCase: true })(file);
}

/** ¿`file` (ruta cualquiera, o ya real con `{ real: true }`) cae bajo alguna de las raíces? */
function inside(rootList, file, { real = false } = {}) {
  if (!Array.isArray(rootList) || !rootList.length || !file) return false;
  const f = real ? file : realPath(file);
  return rootList.some((r) => isInside(r, f));
}

module.exports = { roots, inside, isInside, realPath };
