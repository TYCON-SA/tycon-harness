'use strict';
/**
 * Cuándo un `git remote add origin` no cambia a dónde apunta el origin de un repo de verdad: el repo no tenía
 * origin, o es uno de juguete que el mismo comando acaba de crear. Lo usa `constanciasDeOtraRama`
 * (lib/bash-gate-expansions.js), que frena todo lo demás que cambie origin.
 */
const fs = require('fs');
const path = require('path');

/**
 * ¿El repo de `carpeta` ya tiene, o tuvo, un remoto `origin`? true o false; null si git no contestó. Lo tuvo si quedan
 * sus copias (`refs/remotes/origin/…`): sacado editando .git/config a mano, `add` lo pondría a apuntar a otro lado. Una
 * carpeta que no existe o que todavía no es un repo (el `git init` del mismo comando) no lo tiene.
 */
function yaHayOrigin(carpeta) {
  if (!fs.existsSync(carpeta)) return false;
  // git en inglés: su error se reconoce por el texto. Sin la biblioteca no se sabe, y el freno frena
  let env;
  try { env = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js')).idiomaFijo(); } catch (_) { return null; }
  const git = (argv) => require('child_process').spawnSync('git', ['-C', carpeta, ...argv], {
    windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000, env,
  });
  const r = git(['remote']);
  if (r.error || r.status !== 0) return !r.error && /not a git repository/i.test(String(r.stderr)) ? false : null;
  if (String(r.stdout).split(/\r?\n/).includes('origin')) return true;
  const copias = git(['for-each-ref', '--count=1', '--format=%(refname)', 'refs/remotes/origin/']);
  if (copias.error || copias.status !== 0) return null;
  return String(copias.stdout).trim() !== '';
}

/**
 * ¿El `git remote add origin` del tramo corre en un repo de juguete que el mismo comando acaba de crear? Las formas de
 * los laboratorios de los guiones de prueba. `previos`: los tramos de antes, en orden, como los parte el freno.
 *   · `cd "$CARPETA" && git init [opciones] [.] && git remote add origin …`, con la carpeta en una variable (que el freno
 *     no resuelve: sin esto se miraba el origin del repo de la sesión y frenaba);
 *   · `git init [opciones] X && … && cd X && … && git remote add origin …`: el último `cd` antes del tramo entra a la
 *     carpeta que un `git init` de antes creó con ese mismo nombre (`cd ..` o `cd .` no cuentan);
 *   · `git init [opciones] X && git -C X remote add origin …`, con la carpeta escrita igual en los dos.
 * Es seguro sólo para `add`: en un repo que ya tiene origin, `git remote add origin` falla y no cambia nada (aunque el
 * `git init` haya sido sobre un repo que ya existía); uno sin origin pero con sus copias lo sacaron editando .git a mano,
 * y eso queda fuera de alcance. `set-url`, `remove` y `rename` cambian un origin que existe: frenan siempre.
 */
const CARPETA = String.raw`("[^"\n]*"|[^\s;&|()'"]+)`;
const INIT = new RegExp(String.raw`^\(?\s*git\s+init((?:\s+(?:-q|--quiet|--bare|-b\s+[\w./-]+|--initial-branch=[\w./-]+))*)(?:\s+${CARPETA})?$`);
const CD = new RegExp(String.raw`^\(?\s*cd\s+${CARPETA}$`);
const sinComillas = (x) => String(x).replace(/^"(.*)"$/, '$1');
// la carpeta que crea un `git init` del tramo (`.` si no nombra ninguna), o null si el tramo no es un `git init`
function carpetaDelInit(s) {
  const m = INIT.exec(s);
  return m ? sinComillas(m[2] || '.') : null;
}

function recienIniciado(previos, tramo) {
  const t = String(tramo || '');
  if (/(?:^|\s)(?:--git-dir|--work-tree)(?:[\s=]|$)/.test(t)) return false;
  const lista = (previos || []).map((x) => String(x).trim());
  const n = lista.length;
  const creadaAntes = (dir, hasta = n) => dir !== '.' && dir !== '..' && lista.slice(0, hasta).some((s) => carpetaDelInit(s) === dir);
  const conC = new RegExp(String.raw`(?:^|\s)-C\s+${CARPETA}`).exec(t);
  if (conC) return creadaAntes(sinComillas(conC[1]));
  if (n >= 2) {
    const cd = CD.exec(lista[n - 2]);
    if (cd && /\$/.test(cd[1]) && carpetaDelInit(lista[n - 1]) === '.') return true;
  }
  for (let i = n - 1; i >= 0; i--) {
    const cd = CD.exec(lista[i]);
    if (cd) return creadaAntes(sinComillas(cd[1]), i);
  }
  return false;
}

// la dirección de un cambio de origin a la vista: sin nada que la terminal interprete (variables, comillas, comodines,
// operadores), así la que muestra el cuadro es la que queda
const URL_A_LA_VISTA = /^[A-Za-z0-9@%+=:,./~_-]+$/;

/**
 * La dirección de un cambio de origin escrito a la vista, o null: el comando entero es `git remote set-url origin <url>`,
 * solo, sin opciones, envolturas ni otro comando al lado. Es la única forma que la firma «cambiar a dónde apunta origin»
 * (`escape:origin-change`, regla GIT-C8) deja pasar, y vale para esa dirección: el cuadro la muestra (T-546). Cualquier
 * otra forma de cambiar origin la sigue frenando el freno de escrituras por consola.
 */
function cambioDeOriginALaVista(comando) {
  const m = /^git[ \t]+remote[ \t]+set-url[ \t]+origin[ \t]+(\S+)[ \t]*$/.exec(String(comando == null ? '' : comando).trim());
  return m && URL_A_LA_VISTA.test(m[1]) ? m[1] : null;
}

// las acciones de `git config` que cambian la configuración, en su forma de opción
const ACCIONES_QUE_ESCRIBEN_CONFIG = /^--(?:add|replace-all|unset|unset-all|remove-section|rename-section|edit)$|^-e$/;

/**
 * Cómo se usa `git config`, de sus argumentos: `{ sueltos, sub, clave, lee, quita }`. `sueltos` son las palabras sin las
 * opciones ni sus valores (`--file .git/config`); `sub`, el subcomando si lo hay (`get`, `set`, `remove-section`…);
 * `lee`, si es `get`/`list`, `--get*`/`--list` o una clave sola sin acción; `quita`, si es `unset`.
 */
// las opciones con las que `git config <clave>` sigue siendo una lectura: dónde mira, cómo muestra y el tipo. Escritas
// enteras: cualquier otra (una abreviada, `--`, una que no conozco) deja la clave sola sin contar como lectura
const LECTURA_DE_CONFIG = /^(?:--(?:global|system|local|worktree|includes|no-includes|show-origin|show-scope|null|name-only|bool|int|bool-or-int|path|expiry-date|no-type)|-z|(?:--file|--blob|--type|--default)=.*)$/;
const LECTURA_CON_VALOR = /^(?:-f|--file|--blob|-t|--type|--default)$/;
function opcionesDeLectura(args) {
  for (let i = 0; i < args.length; i++) {
    if (LECTURA_CON_VALOR.test(args[i])) { i++; continue; }
    if (args[i].startsWith('-') && !LECTURA_DE_CONFIG.test(args[i])) return false;
  }
  return true;
}
// ¿Hay una opción que no es de lectura ni una acción escrita entera? (`--unset-a`, `--remove-sec`, `--`): git acepta la
// abreviada, y con una clave de origin no se sabe si la cambia
const OPCION_CONOCIDA = /^--(?:get|get-all|get-regexp|get-urlmatch|list|replace-all)$|^-l$/;
function opcionDesconocida(args) {
  for (let i = 0; i < args.length; i++) {
    if (LECTURA_CON_VALOR.test(args[i])) { i++; continue; }
    if (args[i].startsWith('-') && !LECTURA_DE_CONFIG.test(args[i]) && !ACCIONES_QUE_ESCRIBEN_CONFIG.test(args[i]) && !OPCION_CONOCIDA.test(args[i])) return true;
  }
  return false;
}

function formaDeGitConfig(args) {
  const sueltos = [];
  for (let i = 0; i < args.length; i++) {
    if (/^(?:-f|--file|--blob|-t|--type|--default|--comment|--value)$/.test(args[i])) { i++; continue; }
    if (!args[i].startsWith('-')) sueltos.push(args[i]);
  }
  // la forma con subcomando (`git config set|unset|remove-section|rename-section <clave>`) y la de opciones
  const sub = /^(?:get|list|set|unset|remove-section|rename-section|edit)$/.test(sueltos[0] || '') ? sueltos[0] : null;
  const clave = sub ? sueltos[1] : sueltos[0];
  // sin subcomando, una clave sola es su lectura (`git config remote.origin.url`, T-1338); con valor, la escribe. Sólo
  // con opciones de LECTURA_DE_CONFIG: git acepta una opción abreviada (`--unset-a` es `--unset-all`) y `--` corta
  const lee = sub ? /^(?:get|list)$/.test(sub) : args.some((w) => /^--(?:get|get-all|get-regexp|list)$|^-l$/.test(w))
    || (sueltos.length === 1 && opcionesDeLectura(args));
  const quita = sub ? sub === 'unset' : args.some((w) => /^--(?:unset|unset-all)$/.test(w));
  return { sueltos, sub, clave, lee, quita };
}

module.exports = { yaHayOrigin, recienIniciado, cambioDeOriginALaVista, ACCIONES_QUE_ESCRIBEN_CONFIG, formaDeGitConfig, opcionDesconocida };
