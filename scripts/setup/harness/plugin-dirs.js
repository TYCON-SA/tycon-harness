'use strict';
// plugin-dirs.js — la carpeta de los mods del arnés dentro de CLAUDE_CODE_PLUGIN_DIRS.
//
// Claude Code carga como plugin cada carpeta de esa variable (del entorno, o del `env` de ~/.claude/settings.json),
// separadas por el separador de listas de la plataforma (`:` en Mac y Linux, `;` en Windows). El dev puede tener las
// suyas: el arnés SUMA la propia, sin duplicar ni reordenar, y al desinstalar saca sólo la propia.
//
// La única entrada ajena que se saca es la del mod del cartel instalado por fuera del arnés (la carpeta
// `tycon-mods/tablero-corrida` dentro de la de Claude Code), y sólo si no existe: una carpeta que no existe no carga
// nada.
//
// Vive en scripts/setup/harness/ porque la desinstalación corre desde la copia fija del programa, que sólo trae esa
// carpeta. La usan: scripts/setup/harness/shared.js (escribir y reconocer la pieza), scripts/setup/apply-hooks.js (el
// camino suelto), scripts/setup/harness.js (el plan), scripts/setup/harness/managed.js (¿está en su lugar?) y
// scripts/setup/harness/remove.js (desinstalar).

const fs = require('fs');
const path = require('path');

const PLUGIN_DIRS_KEY = 'CLAUDE_CODE_PLUGIN_DIRS';
const PLUGIN_DIRS_ID = `env.${PLUGIN_DIRS_KEY}`;
// la carpeta del mod viejo, relativa a la carpeta de Claude Code (que da tycon-home.js: el techo de rutas no sube)
const OLD_MOD = path.join('tycon-mods', 'tablero-corrida');
const claudeDir = (home) => require('./tycon-home.js').claudeDir(home);

/** La carpeta del plugin de los mods del arnés, por la ruta canónica del arnés instalado (la arma sólo place.js). */
function ourDir(home) {
  return path.join(require('./place.js').placePath(home), 'mods', 'harness-mods');
}

/** El separador de la variable en la plataforma (`win32` como `process.platform`, o `windows` como el aplicador). */
function separator(platform = process.platform) {
  return platform === 'win32' || platform === 'windows' ? ';' : ':';
}

const expand = (entry, home) => (entry === '~' ? home : /^~[\\/]/.test(entry) ? path.join(home, entry.slice(2)) : entry);
const norm = (entry, home) => path.normalize(expand(entry, home)).replace(/[\\/]+$/, '');
const split = (value, sep) => (typeof value === 'string' ? value.split(sep).map((x) => x.trim()).filter(Boolean) : []);

/**
 * La carpeta propia pegada con «:» al final de una entrada, como la dejaba en Windows el aplicador de consola cuando
 * separaba con «:» y sumaba al final: «C:\\…:C:\\…» o «D:\\mios:C:\\…:C:\\…». Para «;» es una sola entrada que no
 * coincide con la carpeta. Devuelve `{ rest }` (lo que queda del dev, '' si era sólo la propia) o null. Sólo con «;»: en
 * Windows una ruta válida no lleva «:» después de la letra de unidad, así que la cola no puede ser de una carpeta del dev.
 */
function unglue(entry, dir, { sep, home }) {
  if (sep !== ';') return null;
  for (const [e, d] of [[entry, dir], [norm(entry, home), norm(dir, home)]]) {
    const tail = `:${d}`;
    let rest = e;
    while (rest.endsWith(tail)) rest = rest.slice(0, -tail.length);
    if (rest === e) continue;
    return { rest: rest === d ? '' : rest };
  }
  return null;
}
const isOurs = (entry, dir, o) => norm(entry, o.home) === norm(dir, o.home) || Boolean(unglue(entry, dir, o));

/** ¿La lista tiene `dir`? (compara con `~` expandido y sin la barra final). */
function hasDir(value, dir, { sep = separator(), home }) {
  return split(value, sep).some((e) => isOurs(e, dir, { sep, home }));
}

/**
 * Suma `dir` a la lista. Devuelve `{ value, changed, dropped }`: `dropped` son las entradas del mod viejo que se sacaron.
 * `inherited`: la variable como la tiene exportada la terminal del dev. Si settings.json no la trae, se parte de esa:
 * la del `env` de settings.json le gana a la de la terminal, y escribir sólo la del arnés le haría perder sus carpetas
 * `exists(path)` se puede pasar para probar; por defecto mira el disco.
 * Si la carpeta ya está y no sale nada, el valor queda tal cual (aunque traiga espacios o separadores de más).
 */
function addDir(value, dir, { sep = separator(), home, exists = fs.existsSync, inherited = undefined }) {
  const base = typeof value === 'string' && value.trim() !== '' ? value : typeof inherited === 'string' ? inherited : value;
  const old = norm(path.join(claudeDir(home), OLD_MOD), home);
  const dropped = [];
  let healed = false;
  let kept = split(base, sep).filter((e) => {
    if (norm(e, home) === old && !exists(expand(e, home))) { dropped.push(e); return false; }
    return true;
  }).flatMap((e) => {
    const u = unglue(e, dir, { sep, home });
    if (!u) return [e];
    healed = true;
    return u.rest ? [u.rest, dir] : [dir];
  });
  // la carpeta pegada se cura: queda una vez, en el lugar de la primera
  if (healed) kept = kept.filter((e, i, all) => norm(e, home) !== norm(dir, home) || all.findIndex((x) => norm(x, home) === norm(dir, home)) === i);
  const has = kept.some((e) => norm(e, home) === norm(dir, home));
  if (has && !dropped.length && !healed && base === value) return { value, changed: false, dropped };
  const next = (has ? kept : [...kept, dir]).join(sep);
  return { value: next, changed: next !== (typeof value === 'string' ? value : ''), dropped };
}

/** Saca `dir` de la lista. `value: null` = no queda nada (borrar la clave). */
function removeDir(value, dir, { sep = separator(), home }) {
  const before = split(value, sep);
  const after = before.flatMap((e) => {
    if (norm(e, home) === norm(dir, home)) return [];
    const u = unglue(e, dir, { sep, home });
    return u ? (u.rest ? [u.rest] : []) : [e];
  });
  return { value: after.length ? after.join(sep) : null, changed: after.join(sep) !== before.join(sep) };
}

module.exports = { PLUGIN_DIRS_KEY, PLUGIN_DIRS_ID, ourDir, separator, hasDir, addDir, removeDir };
