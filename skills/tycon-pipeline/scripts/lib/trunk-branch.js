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
 * La declaración se lee de lo COMMITEADO: nombrar una troncal hace que un control descuente archivos, y aflojar un
 * control pide commit. Un yaml escrito sólo en la carpeta no la cambia. Los controles de una corrida la leen del commit
 * de ARRANQUE de la corrida (`base`), no de la punta: si no, declararla en un commit de la misma corrida le aflojaría el
 * control a esa misma corrida. Vale desde la corrida siguiente.
 *
 * Un valor que no es un nombre de rama (vacío, nulo, con espacios, con `..`, que empieza con `-`) no se usa: la troncal
 * queda sin nombre, con el problema dicho, y quien la lee no descuenta nada. No se cae a `main`: el repo dijo que su
 * troncal es otra. Tampoco se usan `HEAD` ni un nombre con el remoto o la referencia adelante (`origin/staging`,
 * `refs/heads/staging`): va el nombre solo.
 */
const { spawnSync } = require('child_process');
const { textoParaFreno, NOMBRES } = require('./config-source.js');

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
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(nombre) || /^(null|HEAD)$/i.test(nombre)) return false;
  // el nombre solo: `origin/staging` se leería como `refs/remotes/origin/origin/staging`
  if (/^(origin|refs)\//.test(nombre)) return false;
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

function git(repo, args) {
  return spawnSync('git', ['-C', repo, ...args], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
}

/**
 * El yaml del repo tal como está en el commit `base`: `{ texto }` (vacío si ese commit no tiene el archivo) o
 * `{ error }` si git no lo pudo leer.
 */
function textoEn(repo, base) {
  const ls = git(repo, ['ls-tree', '--full-tree', '--name-only', `${base}^{commit}`, '--', ...NOMBRES.map((n) => `.tycon/${n}`)]);
  if (ls.error || ls.status !== 0) return { error: `no pude leer .tycon/advisors.yaml del commit de arranque ${String(base).slice(0, 12)}` };
  const hay = new Set(String(ls.stdout).split(/\r?\n/).filter(Boolean));
  const nombre = NOMBRES.map((n) => `.tycon/${n}`).find((n) => hay.has(n));
  if (!nombre) return { texto: '' };
  const r = git(repo, ['show', `${base}^{commit}:${nombre}`]);
  if (r.error || r.status !== 0) return { error: `no pude leer ${nombre} del commit de arranque ${String(base).slice(0, 12)}` };
  return { texto: r.stdout };
}

/**
 * La troncal del repo.
 *
 * @param {string} repo  la carpeta del repo (o una subcarpeta suya)
 * @param {string} [base]  el commit de arranque de la corrida: la declaración se lee de ahí. Sin él, del último commit.
 * @returns {{name: string|null, declared: boolean, ref: string|null, short: string|null, problem: string|null}}
 *   `ref` es la referencia entera de la copia del remoto (`refs/remotes/origin/<nombre>`) y `short` cómo se le nombra a
 *   una persona (`origin/<nombre>`). Con `problem`, la declaración no se pudo usar y los tres van en null.
 */
function trunkOf(repo, base) {
  let texto;
  if (base) {
    const t = textoEn(repo, base);
    if (t.error) return { name: null, declared: true, ref: null, short: null, problem: t.error };
    texto = t.texto;
  } else {
    texto = textoParaFreno(repo);
  }
  const d = declaredIn(texto);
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
