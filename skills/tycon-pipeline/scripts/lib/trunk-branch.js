'use strict';
/**
 * trunk-branch.js — la rama troncal del repo: la rama a la que entran las historias y de la que salen las ramas de trabajo.
 *
 * Cada repo la declara en `.tycon/advisors.yaml` con una llave de primer nivel:
 *
 *     trunk_branch: staging
 *
 * El valor es el nombre de la rama, sin el remoto. Sin la llave, la troncal es `main`.
 *
 * Los controles que descuentan «lo que entró por la troncal» (los cambios sin declarar del cierre, la lista de archivos
 * tocados) la leen de acá. Con un nombre fijo, un repo cuya troncal es otra no descuenta nada y el cierre frena con todo
 * lo que trajo un merge de su troncal.
 *
 * La declaración se lee de lo COMMITEADO (`config-source.js`): nombrar una troncal hace que un control descuente
 * archivos, y aflojar un control pide commit. Un yaml escrito sólo en la carpeta no la cambia.
 *
 * Un valor que no es un nombre de rama (vacío, nulo, con espacios, con `..`, que empieza con `-`) no se usa: la troncal
 * queda sin nombre, con el problema dicho, y quien la lee no descuenta nada. No se cae a `main`: el repo dijo que su
 * troncal es otra.
 */
const { textoParaFreno } = require('./config-source.js');

const KEY = 'trunk_branch';
const DEFAULT = 'main';

/** El valor de un escalar de yaml de una línea: sin el comentario y sin las comillas. */
function escalar(crudo) {
  let v = String(crudo).trim();
  const comillas = /^(["'])(.*?)\1\s*(#.*)?$/.exec(v);
  if (comillas) return comillas[2].trim();
  v = v.replace(/(^|\s)#.*$/, '').trim();
  return v;
}

/**
 * ¿Es un nombre de rama que git acepta y que se puede pasar como argumento sin que se lea como otra cosa? Las reglas de
 * `git check-ref-format`, sin preguntarle a git: letras, números, `.`, `_`, `-` y `/` entre tramos, sin `..`, sin tramo
 * vacío ni que empiece con `.` o `-`, sin terminar en `.lock`, `.` o `/`.
 */
function esNombreDeRama(nombre) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(nombre) || /^null$/i.test(nombre)) return false;
  if (nombre.includes('..') || nombre.endsWith('/') || nombre.endsWith('.')) return false;
  return nombre.split('/').every((t) => t && !t.startsWith('.') && !t.startsWith('-') && !t.endsWith('.lock'));
}

/** La llave en el texto del yaml: `{ present, value }`. Sólo cuenta en el primer nivel (sin sangría). */
function declaredIn(txt) {
  for (const linea of String(txt || '').replace(/^﻿/, '').split(/\r?\n/)) {
    const m = new RegExp(`^${KEY}\\s*:(.*)$`).exec(linea);
    if (m) return { present: true, value: escalar(m[1]) };
  }
  return { present: false, value: null };
}

/**
 * La troncal del repo.
 *
 * @param {string} repo  la carpeta del repo (o una subcarpeta suya)
 * @returns {{name: string|null, declared: boolean, ref: string|null, short: string|null, problem: string|null}}
 *   `ref` es la referencia entera de la copia del remoto (`refs/remotes/origin/<nombre>`) y `short` cómo se le nombra a
 *   una persona (`origin/<nombre>`). Con `problem`, la declaración no se pudo usar y los tres van en null.
 */
function trunkOf(repo) {
  const d = declaredIn(textoParaFreno(repo));
  if (!d.present) return armar(DEFAULT, false);
  if (!esNombreDeRama(d.value)) {
    const dicho = d.value ? `«${d.value}»` : 'vacío';
    return { name: null, declared: true, ref: null, short: null,
      problem: `\`${KEY}\` en .tycon/advisors.yaml no es un nombre de rama (${dicho}): va el nombre solo, sin el remoto, como \`${KEY}: staging\`` };
  }
  return armar(d.value, true);
}

function armar(name, declared) {
  return { name, declared, ref: `refs/remotes/origin/${name}`, short: `origin/${name}`, problem: null };
}

module.exports = { trunkOf, declaredIn, KEY, DEFAULT };
