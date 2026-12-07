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

module.exports = { yaHayOrigin, recienIniciado, cambioDeOriginALaVista };
