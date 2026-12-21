'use strict';
/**
 * reference-shells.js — los shells contra los que se comparan los lectores del arnés: zsh y el /bin/bash 3.2 de las Mac
 * del equipo, que es lo que modelan el expansor (scripts/lib/shell-parse.js) y el lector de variables del freno de
 * escrituras (skills/tycon-pipeline/scripts/lib/command-vars.js).
 *
 * Dos preguntas, separadas:
 * - `shellsDeReferencia(env)`: cuáles hay y cómo se corren. Un shell que falta queda con `ok: false`.
 * - `enReferencia({ plataforma, versionBash })`: si esta máquina es la referencia. Fuera de ella (otro bash, Windows,
 *   Linux) no hay contra qué comparar y la prueba se saltea diciéndolo.
 *
 * `estadoDeLaMedicion` junta las dos: en la referencia, un shell que falta es «no medido» y nunca cuenta como verde.
 */
const fs = require('fs');
const { spawnSync } = require('child_process');
const { versionDeBash } = require('./bash-version.js');

const existe = (p) => { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } };
const buscar = (programa, env) => spawnSync('/bin/sh', ['-c', `command -v ${programa}`], { encoding: 'utf8', env }).stdout?.trim() || '';

/** Los shells de referencia, con cómo imprimir las palabras de un texto en cada uno. `env` da el PATH donde se buscan. */
function shellsDeReferencia(env = process.env) {
  const out = [];
  const zsh = buscar('zsh', env);
  out.push({ nombre: 'zsh -f', ok: !!zsh, bin: zsh, correr: (w) => spawnSync(zsh, ['-f', '-c', `setopt noglob; print -rl -- ${w}`], { encoding: 'utf8' }) });
  out.push({ nombre: 'zsh con las opciones del snapshot', ok: !!zsh, bin: zsh,
    correr: (w) => spawnSync(zsh, ['-f', '-c', `setopt noglob extendedglob kshglob globdots nobareglobqual; print -rl -- ${w}`], { encoding: 'utf8' }) });
  out.push({ nombre: '/bin/bash', ok: existe('/bin/bash'), bin: '/bin/bash', correr: (w) => spawnSync('/bin/bash', ['-c', `set -f; printf '%s\\n' ${w}`], { encoding: 'utf8' }) });
  const bashPath = buscar('bash', env);
  if (bashPath && existe('/bin/bash') && fs.realpathSync(bashPath) !== fs.realpathSync('/bin/bash')) {
    out.push({ nombre: `bash del PATH (${bashPath})`, ok: true, bin: bashPath, correr: (w) => spawnSync(bashPath, ['-c', `set -f; printf '%s\\n' ${w}`], { encoding: 'utf8' }) });
  }
  return out;
}

/** ¿Esta máquina es la referencia (una Mac con /bin/bash 3.2)? `{ ok, motivo }`, con el motivo para saltear. */
function enReferencia({ plataforma = process.platform, versionBash } = {}) {
  const v = versionBash === undefined ? versionDeBash() : versionBash;
  if (plataforma !== 'darwin') return { ok: false, motivo: `NO MEDIDO en ${plataforma}: la referencia son zsh y el bash 3.2 de las Mac del equipo` };
  if (v !== '3.2') return { ok: false, motivo: `no se mide acá: /bin/bash es ${v === null ? 'uno que no dice su versión' : v} y la referencia es zsh + bash 3.2 (las Mac del equipo)` };
  return { ok: true, motivo: null };
}

/**
 * Lo que puede decir una comparación contra los shells: `{ medir, motivo, noMedido, verde }`. Fuera de la referencia,
 * `medir: false` y el motivo para saltear; en ella, los shells que faltan van a `noMedido` y la medición no puede ser
 * verde (`verde: false`; con todos los shells, `verde` queda sin decidir hasta comparar).
 */
function estadoDeLaMedicion(shells, opciones = {}) {
  const ref = enReferencia(opciones);
  if (!ref.ok) return { medir: false, motivo: ref.motivo, noMedido: [], verde: null };
  const noMedido = shells.filter((s) => !s.ok).map((s) => s.nombre);
  return { medir: true, motivo: null, noMedido, verde: noMedido.length ? false : null };
}

module.exports = { shellsDeReferencia, enReferencia, estadoDeLaMedicion };
