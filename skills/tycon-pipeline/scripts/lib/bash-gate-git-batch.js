'use strict';

/**
 * bash-gate-git-batch.js — ¿un guion es del árbol de este freno y está como en main? Lee lo versionado, lo cambiado y
 * lo propio de ese árbol con unas pocas llamadas a git por llamada del freno, no dos por archivo. Parte del freno de
 * escrituras: bash-gate-words.js lo vuelve a exportar.
 */

const fs = require('fs');
const path = require('path');

// isInsideReal vive en bash-gate-words.js, que carga este módulo: se pide al usarla, no al cargar
const isInsideReal = (dir, p) => require('./bash-gate-words.js').isInsideReal(dir, p);

/**
 * ¿`real` es un guion del árbol de este freno, y ese árbol es el arnés y no un repo donde se trabaja? Sin git (una
 * versión bajada) es el arnés. En un clon de trabajo, el de quien lo mantiene, cuenta sólo lo versionado, sin cambios
 * y como está en main del servidor: un guion nuevo, cambiado ahí o que sólo trae otra rama no es del arnés. Si git no
 * responde, tampoco.
 *
 * `memo` (de una sola llamada del freno) guarda la respuesta por ruta, la rama principal y si HEAD tiene commits que
 * ella no tiene: sin ninguno, ningún archivo tiene uno propio y no se pregunta archivo por archivo.
 */
function versionadoEnElArbolPropio(real, memo = { porRuta: new Map() }) {
  if (memo.porRuta.has(real)) return memo.porRuta.get(real);
  const r = versionadoSinMemo(real, memo);
  memo.porRuta.set(real, r);
  return r;
}

/**
 * Lo versionado y lo cambiado del árbol del freno, con tres llamadas a git en vez de dos por archivo: cada ruta del
 * índice con sus marcas de `ls-files -v` (una por entrada), y las rutas que `status` muestra cambiadas (las dos de un
 * renombre). Sólo si el árbol es la raíz de su repo, para que las rutas de las dos lecturas sean las mismas. null si no
 * se pudo: entonces se pregunta archivo por archivo, como antes. Queda en `memo` (una llamada del freno).
 */
function loteDelArbol(arbol, git, memo) {
  if (memo.lote && memo.lote.raiz === arbol) return memo.lote.datos;
  let datos = null;
  try {
    const prefijo = git(['rev-parse', '--show-prefix']);
    const indice = prefijo.status === 0 && prefijo.stdout.trim() === '' ? git(['ls-files', '-v', '-z']) : null;
    // sin los no versionados (`-uno`): sólo se pregunta por archivos que el índice ya tiene
    const estado = indice && indice.status === 0 ? git(['status', '--porcelain', '-z', '-uno']) : null;
    if (estado && estado.status === 0) {
      const marcas = new Map();
      for (const e of indice.stdout.split('\0').filter(Boolean)) {
        const i = e.indexOf(' ');
        if (i < 1) throw new Error('una entrada de ls-files sin marca');
        const ruta = e.slice(i + 1);
        if (!marcas.has(ruta)) marcas.set(ruta, []);
        marcas.get(ruta).push(e.slice(0, i));
      }
      const cambiados = new Set();
      const partes = estado.stdout.split('\0');
      for (let k = 0; k < partes.length; k++) {
        const e = partes[k];
        if (!e) continue;
        if (e.length < 4 || e[2] !== ' ') throw new Error('una entrada de status que no se sabe leer');
        cambiados.add(e.slice(3));
        // un renombre o una copia traen la ruta de origen en la entrada siguiente
        if (/[RC]/.test(e.slice(0, 2))) { k += 1; if (partes[k]) cambiados.add(partes[k]); }
      }
      datos = { marcas, cambiados };
    }
  } catch { datos = null; }
  memo.lote = { raiz: arbol, datos };
  return datos;
}

/**
 * Con commits propios (en HEAD y no en main): las rutas que tocan, y el objeto de cada ruta en HEAD y en main. Es lo
 * mismo que preguntar por archivo con `rev-list --full-history HEAD --not <main> -- <ruta>`, que cuenta un merge si su
 * ruta difiere de alguno de sus padres: `log -m` lista el cambio contra cada padre, y se juntan todos. `--root`: un commit
 * propio sin padre cambia todas sus rutas. null si no se pudo: se pregunta por archivo. Queda en `memo`.
 */
function lotePropios(arbol, git, memo, main) {
  if (memo.propios && memo.propios.raiz === arbol && memo.propios.main === main) return memo.propios.datos;
  let datos = null;
  try {
    // con el formato vacío salen sólo las rutas, separadas por NUL: ningún encabezado que se pueda confundir con una
    const log = git(['log', '-m', '--root', '--no-renames', '--name-only', '-z', '--format=', 'HEAD', '--not', main]);
    const head = log.status === 0 ? git(['ls-tree', '-r', '-z', '--full-tree', 'HEAD']) : null;
    const enMain = head && head.status === 0 ? git(['ls-tree', '-r', '-z', '--full-tree', main]) : null;
    if (enMain && enMain.status === 0) {
      const tocados = new Set(log.stdout.split('\0').filter(Boolean));
      const objetos = (salida) => {
        const m = new Map();
        for (const e of salida.split('\0').filter(Boolean)) {
          const tab = e.indexOf('\t');
          if (tab < 0) throw new Error('una entrada de ls-tree que no se sabe leer');
          m.set(e.slice(tab + 1), e.slice(0, tab).split(' ')[2]);
        }
        return m;
      };
      datos = { tocados, enHead: objetos(head.stdout), enMain: objetos(enMain.stdout) };
    }
  } catch { datos = null; }
  memo.propios = { raiz: arbol, main, datos };
  return datos;
}

function versionadoSinMemo(real, memo) {
  const arbol = (() => { try { return fs.realpathSync.native(path.resolve(__dirname, '..', '..', '..', '..')); } catch { return null; } })();
  if (!arbol || !isInsideReal(arbol, real)) return false;
  const conGit = (() => {
    for (let d = arbol; ; d = path.dirname(d)) {
      if (fs.existsSync(path.join(d, '.git'))) return true;
      if (path.dirname(d) === d) return false;
    }
  })();
  if (!conGit) return true;
  const rel = path.relative(arbol, real);
  const { spawnSync } = require('child_process');
  // sin el repo de quien llama: un GIT_DIR heredado haría contestar a otro repo; la ruta, literal: `orq-[x].js` no
  // es un patrón que encuentre a `orq-x.js`. Sin los reemplazos de objetos: `refs/replace/<punta de main>` haría pasar
  // otro commit por main
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_LITERAL_PATHSPECS: '1', GIT_NO_REPLACE_OBJECTS: '1' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[k];
  // sin el programa que el clon configure para vigilar archivos: lo correría el freno, y puede mostrar limpio un guion
  // editado. Sin el índice de archivos tocados por commit: si lo reescriben, esconde el commit local que tocó el guion
  const git = (args) => spawnSync('git', ['-C', arbol, '-c', 'core.fsmonitor=false', '-c', 'commitGraph.readChangedPaths=false', ...args], { windowsHide: true, encoding: 'utf8', timeout: 3000, env, maxBuffer: 64 * 1024 * 1024 });
  // lo versionado y lo cambiado del árbol entero, leído una vez por llamada del freno: un guion carga a veces más de cien
  // archivos, y dos git por archivo pasan el tope del freno. Si no se pudo leer así, se pregunta archivo por archivo
  const lote = loteDelArbol(arbol, git, memo);
  if (lote) {
    const relGit = rel.split(path.sep).join('/');
    // una sola entrada en el índice y marcada `H`: la minúscula o la `S` son lo que git dejó de mirar
    // (`--assume-unchanged`, `--skip-worktree`); más de una, un archivo con conflicto
    const marcas = lote.marcas.get(relGit);
    if (!marcas || marcas.length !== 1 || marcas[0] !== 'H') return false;
    if (lote.cambiados.has(relGit)) return false;
  } else {
    // `-v` marca con minúscula o con `S` lo que git dejó de mirar (`--assume-unchanged`, `--skip-worktree`)
    const versionado = git(['ls-files', '-v', '--error-unmatch', '--', rel]);
    if (versionado.status !== 0) return false;
    const lineas = versionado.stdout.split('\n').filter(Boolean);
    if (lineas.length !== 1 || lineas[0] !== `H ${rel.split(path.sep).join('/')}`) return false;
    const cambios = git(['status', '--porcelain', '--', rel]);
    if (cambios.status !== 0 || cambios.stdout.trim() !== '') return false;
  }
  // un commit que no está en main del servidor y toca el guion no cuenta: lo pudo escribir quien llama, y empujarlo a
  // otra rama del servidor no lo hace revisado. Los que tocan otros archivos no cambian este guion. Sin main, no cuenta
  if (!memo.arbol || memo.arbol.raiz !== arbol) {
    const principal = ['refs/remotes/origin/main', 'refs/remotes/origin/master']
      .find((ref) => git(['rev-parse', '--verify', '-q', `${ref}^{commit}`]).status === 0);
    // sin commits propios en todo HEAD, tampoco los hay para un archivo; si git no contesta, se pregunta por archivo
    const propios = principal ? git(['rev-list', '-n1', 'HEAD', '--not', principal]) : null;
    memo.arbol = { raiz: arbol, main: principal, sinPropios: !!propios && propios.status === 0 && propios.stdout.trim() === '' };
  }
  const main = memo.arbol.main;
  if (!main) return false;
  if (memo.arbol.sinPropios) return true;
  // con commits propios: lo que tocan, y cada archivo en HEAD y en main, leído una vez para el árbol entero
  const propios = lote ? lotePropios(arbol, git, memo, main) : null;
  if (propios) {
    const relGit = rel.split(path.sep).join('/');
    if (!propios.tocados.has(relGit)) return true;
    if (/[\n\r]/.test(relGit)) return false;
    const enHead = propios.enHead.get(relGit);
    return !!enHead && enHead === propios.enMain.get(relGit);
  }
  const locales = git(['rev-list', '-n1', '--full-history', 'HEAD', '--not', main, '--', rel]);
  if (locales.status !== 0) return false;
  if (locales.stdout.trim() === '') return true;
  // salvo que lo deje igual a la punta de main. Igual a una versión vieja o a otra rama no cuenta
  const relGit = rel.split(path.sep).join('/');
  if (/[\n\r]/.test(relGit)) return false;
  const propio = git(['rev-parse', '--verify', '-q', `HEAD:${relGit}`]);
  const enMain = git(['rev-parse', '--verify', '-q', `${main}:${relGit}`]);
  return propio.status === 0 && enMain.status === 0 && propio.stdout.trim() === enMain.stdout.trim();
}

/**
 * Los archivos que `git merge-file <actual> <base> <otro>` puede escribir (sus argumentos, sin opciones), o [] si deja el
 * resultado en la salida (`-p`, `--stdout`) o en la base de objetos (`--object-id`). Escribe sobre <actual>, pero cuenta
 * cualquiera de la lista: una opción abreviada con valor (`--marker 9`) corre las posiciones, y ante la duda el freno de
 * constancias frena (T-511).
 */
function archivosDeMergeFile(args) {
  const archivos = [];
  for (let k = 0; k < args.length; k++) {
    const w = args[k];
    if (w === '--') { archivos.push(...args.slice(k + 1)); break; }
    if (w === '-L' || w === '--diff-algorithm' || w === '--marker-size') { k++; continue; }
    if (w === '--stdout' || w === '--object-id' || (/^-[A-Za-z]*p[A-Za-z]*$/.test(w) && !w.startsWith('-L'))) return [];
    if (!w.startsWith('-')) archivos.push(w);
  }
  return archivos;
}

module.exports = { versionadoEnElArbolPropio, versionadoSinMemo, loteDelArbol, lotePropios, archivosDeMergeFile };
