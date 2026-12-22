'use strict';
/**
 * real-shell.js — la consola con la que una prueba de Node corre un guion de bash, y un PATH al que le faltan programas.
 *
 * En Mac y Linux la consola es `/bin/bash`. En Windows esa ruta no existe para Node (ENOENT) y la consola es el bash de
 * Git, que encuentra scripts/lib/git-bash.js. Ese bash viene dos veces en la misma instalación: `bin\bash.exe` es un
 * lanzador que agrega al PATH las carpetas de Git, y `usr\bin\bash.exe` es el bash. Acá va el segundo: con el lanzador,
 * un PATH sin `git` o sin `ps` los vuelve a tener y la prueba mide otra cosa.
 *
 *   const { systemBash, bashArgv, fullPath, setPath, pathWithout } = require('<raíz>/scripts/tests/lib/real-shell.js');
 *   systemBash()                       la ruta de la consola; en Windows sin el bash de Git tira con el motivo
 *   bashArgv(guion, ...args)           el arranque entero, con cada ruta absoluta de Windows escrita con `/`
 *   fullPath()                         el PATH de la máquina; en Windows, con la carpeta de los programas de Git (`cat`,
 *                                      `grep`, `sed`…) adelante: `find` y `sort` de System32 son otros programas
 *   setPath(env, valor)                pone el PATH en `env`; en Windows saca antes sus otras escrituras (`Path`)
 *   pathWithout(dir, faltan, programas)  un PATH con `programas` y sin `faltan`; `dir` es una carpeta de la prueba, que
 *                                      va primera: lo que la prueba escriba ahí gana
 *
 * pathWithout en Mac y Linux es `dir` sola, con un enlace por programa. En Windows un `.exe` de Git enlazado a otra
 * carpeta no encuentra sus bibliotecas, así que es el PATH de la máquina menos cada carpeta que trae algo de `faltan`, y
 * en `dir` va un guion por cada programa que se perdió con esas carpetas. Esos guiones los encuentra bash, no Node.
 */
const fs = require('fs');
const path = require('path');
const { findGitBash } = require('../../lib/git-bash.js');
const { samePath } = require('./path-forms.js');
const { shellPath } = require('./shell-path.js');

const WIN = process.platform === 'win32';
const EXTENSIONS = ['.exe', '.cmd', '.bat', '.com', ''];
// los que los guiones usan sólo en Windows: van siempre con los pedidos (`gawk`, por si `awk` lo llama)
const ONLY_WINDOWS = ['cygpath', 'gawk'];

function isFile(p) { try { return fs.statSync(p).isFile(); } catch (_) { return false; } }
// el alias de la tienda de Windows (`python3.exe` en WindowsApps) no se deja seguir, pero está
function isThere(p) { try { return !fs.lstatSync(p).isDirectory(); } catch (_) { return false; } }
function isProgram(p) { try { fs.accessSync(p, fs.constants.X_OK); return isFile(p); } catch (_) { return false; } }

/** El bash de verdad de la instalación a la que pertenece `launcher`; si no está, `launcher`. */
function innerBash(launcher, exists = isFile) {
  const inner = path.win32.join(path.win32.dirname(path.win32.dirname(launcher)), 'usr', 'bin', 'bash.exe');
  return exists(inner) ? inner : launcher;
}

let windowsBash = null;
function systemBash() {
  if (!WIN) return '/bin/bash';
  if (!windowsBash) {
    const found = findGitBash();
    if (!found.path) throw new Error(`real-shell: sin el bash de Git (${found.reason})`);
    windowsBash = innerBash(found.path);
  }
  return windowsBash;
}

function bashArgv(...args) { return [systemBash(), ...args.map((a) => shellPath(a))]; }

const splitPath = (value, delimiter) => String(value || '').split(delimiter).filter(Boolean);

function fullPath() {
  const own = process.env.PATH || '';
  if (!WIN) return own;
  const tools = path.dirname(systemBash());
  return [tools, ...splitPath(own, ';').filter((d) => !samePath(d, tools))].join(';');
}

function setPath(env, value) {
  if (WIN) for (const k of Object.keys(env)) if (k.toUpperCase() === 'PATH') delete env[k];
  env.PATH = value;
  return env;
}

/**
 * Qué queda de `dirs` sin los programas `missing`, y de dónde se repone lo perdido: `{ keep, replaced }`, con `replaced`
 * por nombre. Un programa se repone si la primera carpeta que lo trae se saca: si no, lo tomaría de una de más atrás (el
 * `find` y el `bash` de System32 son otros programas).
 *
 * El bash de Git lee `<Git>\bin` como `/bin`, que es su `usr\bin`: aunque en el disco esa carpeta trae sólo tres
 * lanzadores, para él tiene todos los programas de la otra. Por eso una carpeta `bin` vale también por el `usr\bin` de al
 * lado, y lo que se repone sale de ahí y no del lanzador.
 */
function planWithout(dirs, missing, programs, exists = isThere) {
  const real = (d) => (/^bin$/i.test(path.win32.basename(d)) ? [path.win32.join(path.win32.dirname(d), 'usr', 'bin'), d] : [d]);
  const inDir = (d, name) => real(d).flatMap((r) => EXTENSIONS.map((e) => path.win32.join(r, `${name}${e}`))).find((f) => exists(f)) || null;
  const keep = dirs.filter((d) => !missing.some((m) => inDir(d, m)));
  const replaced = {};
  for (const name of programs) {
    if (missing.includes(name)) continue;
    const first = dirs.find((d) => inDir(d, name));
    if (first && !keep.includes(first)) replaced[name] = inDir(first, name);
  }
  return { keep, replaced };
}

function pathWithout(dir, missing, programs) {
  const gone = [].concat(missing || []);
  fs.mkdirSync(dir, { recursive: true });
  if (WIN) {
    const { keep, replaced } = planWithout(splitPath(fullPath(), ';'), gone, [...programs, ...ONLY_WINDOWS]);
    for (const [name, file] of Object.entries(replaced)) {
      const script = path.join(dir, name);
      if (!fs.existsSync(script)) fs.writeFileSync(script, `#!/bin/sh\nexec "${shellPath(file)}" "$@"\n`);
    }
    return [dir, ...keep].join(';');
  }
  const dirs = splitPath(process.env.PATH, ':');
  for (const name of programs) {
    if (gone.includes(name) || fs.existsSync(path.join(dir, name))) continue;
    const found = dirs.map((d) => path.join(d, name)).find(isProgram);
    if (found) fs.symlinkSync(found, path.join(dir, name));
  }
  return dir;
}

module.exports = { systemBash, bashArgv, fullPath, setPath, pathWithout, planWithout, innerBash };
