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

// ── la configuración global de git (regla GIT-C9) ────────────────────────────────────────────────────────────────────

// `--global` y sus abreviaturas que git acepta (`--gl`, `--glo`…): `--g` choca con `--get`
const ES_GLOBAL = /^--gl(?:o(?:b(?:a(?:l)?)?)?)?$/;
// las opciones de `git config` que escriben, y las que sólo leen
const ESCRIBEN = /^(-e|--edit|--unset|--unset-all|--add|--replace-all|--rename-section|--remove-section)$/;
const LEEN = /^(-l|--list|--get(-[a-z]+)?)$/;
// los subcomandos de la forma nueva (`git config set …`, git 2.46): los que leen
const SUB_LEEN = new Set(['get', 'list']);
const SUB_ESCRIBEN = new Set(['set', 'unset', 'rename-section', 'remove-section', 'edit']);
/** ¿Las palabras que siguen a `config` escriben? Leer es `--get…`, `--list`, `get`, `list`, o nombrar sólo la clave. */
function escribeLaConfig(resto) {
  const args = resto.filter((a) => !String(a).startsWith('-'));
  if (SUB_ESCRIBEN.has(args[0])) return true;
  if (SUB_LEEN.has(args[0])) return false;
  if (resto.some((a) => ESCRIBEN.test(a))) return true;
  if (resto.some((a) => LEEN.test(a))) return false;
  return args.length > 1;
}
// una palabra a la vista: sin nada que la terminal interprete, o entre comillas sin variables ni sustituciones
const PALABRA_A_LA_VISTA = '(?:[A-Za-z0-9@%+=:,./~_-]+|"[^"$\\x60\\\\!]*"|\'[^\']*\')';
const CONFIG_A_LA_VISTA = new RegExp(String.raw`^git[ 	]+config((?:[ 	]+${PALABRA_A_LA_VISTA})+)[ 	]*$`);

/**
 * Lo que un comando hace con la configuración global de git: null si no la escribe (leerla, o escribir la del repo, no
 * cuenta); `{ firma: true, cambio }` si el comando entero es un `git config --global …` que escribe, solo y a la vista
 * (sin variables, sustituciones ni otro comando al lado): es la forma que pide la firma `escape:global-git-config` y que
 * muestra el cuadro; `{ escondido: true }` si la escribe de otra forma. Lee el comando como lo lee el freno de guardar;
 * lo que no se lee como un `git config` (una variable con el programa, un guion) no lo ve.
 */
function configGlobal(comando) {
  const texto = String(comando == null ? '' : comando).trim();
  if (!/config/.test(texto) || !/--gl/.test(texto)) return null;
  const gits = require('./save-brake.js').gitsDelShell(texto);
  const escribe = gits.some((g) => g.sub === 'config' && Array.isArray(g.resto) && g.resto.some((a) => ES_GLOBAL.test(a)) && escribeLaConfig(g.resto));
  if (!escribe) return null;
  const m = CONFIG_A_LA_VISTA.exec(texto);
  if (!m || gits.length !== 1) return { escondido: true };
  return { firma: true, cambio: `git config${m[1].replace(/[ \t]+/g, ' ')}` };
}

module.exports = { yaHayOrigin, recienIniciado, cambioDeOriginALaVista, configGlobal };
