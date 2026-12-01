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
 * ¿El `git remote add origin` del tramo corre en un repo de juguete que el mismo comando acaba de crear? Sólo en la forma
 * del laboratorio de un guion de prueba: `cd "$CARPETA" && git init [-q] [.] && git remote add origin …`, con la carpeta
 * en una variable (que el freno no resuelve: sin esto se miraba el origin del repo de la sesión y frenaba). `previos`:
 * los tramos de antes, en orden, como los parte el freno.
 * Es seguro sólo para `add`: en un repo que ya tiene origin, `git remote add origin` falla y no cambia nada; uno sin
 * origin pero con sus copias lo sacaron editando .git a mano, y eso queda fuera de alcance. `set-url`, `remove` y
 * `rename` cambian un origin que existe: frenan siempre, porque la carpeta de una variable puede ser la del repo de verdad.
 */
function recienIniciado(previos, tramo) {
  if (/(?:^|\s)(?:-C|--git-dir|--work-tree)(?:[\s=]|$)/.test(String(tramo || ''))) return false;
  const lista = (previos || []).map((x) => String(x).trim());
  const n = lista.length;
  if (n < 2) return false;
  const cd = /^\(?\s*cd\s+("[^"\n]*"|[^\s;&|()'"]+)$/.exec(lista[n - 2]);
  if (!cd || !/\$/.test(cd[1])) return false;
  return /^git\s+init(?:\s+(?:-q|--quiet|-b\s+[\w./-]+|--initial-branch=[\w./-]+))*(?:\s+\.)?$/.test(lista[n - 1]);
}

module.exports = { yaHayOrigin, recienIniciado };
