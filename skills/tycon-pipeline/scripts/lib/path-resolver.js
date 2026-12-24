'use strict';
/**
 * path-resolver.js — las preguntas de ruta, repo y copia de trabajo, contestadas en un solo lugar.
 *
 *   ¿Son la misma ruta?            pathKey · samePath y sameResolvedPath (sin disco) · sameFile (con los enlaces resueltos)
 *   ¿Está adentro de esta raíz?    isInside · relativeInside · insideOf (la raíz ya preparada, para muchas rutas)
 *   ¿Es el mismo nombre de repo?   nameKey · sameName
 *   ¿A qué repo y copia pertenece? gitIdentity · gitAnswer · gitCommonDir · mainCheckout · repoName · sameRepo ·
 *                                  sameCopy · nearestGitFolder · ownerOf
 *   ¿Qué archivo nombra la ruta que escribió una persona?  writtenPath · writtenPathKey · writtenNamesPath
 *
 * Antes cada pieza las contestaba a su manera (la matriz, la medida de riesgo de la tanda, el camino corto, los temas,
 * los repos hermanos, el grupo de repos y la ruta canónica del arnés) y la misma falla aparecía en dos lugares: atar por
 * el nombre corto del archivo, una mayúscula o un acento escrito en otra forma, la copia de trabajo equivocada. Esas
 * piezas le reenvían a este archivo; la tabla de casos de cada falla está en su prueba (path-resolver.test.js).
 *
 * Las reglas:
 * - Mac y Windows no distinguen mayúsculas en el disco; Linux sí. La forma de los acentos (NFC o NFD) no distingue en
 *   ningún sistema: Mac guarda una y git o una persona escriben la otra. En Linux dos carpetas que sólo difieren en la
 *   forma de un acento serían dos; se toman por una, a propósito: es el mismo nombre escrito de dos maneras.
 * - En Windows `C:\a`, `C:/a` y `/c/a` (la de Git Bash) son la misma ruta. Fuera de Windows una `\` es parte del nombre.
 *   La barra final no cambia la carpeta.
 * - La ruta real resuelve los enlaces (en Mac, /tmp es /private/tmp) y, en Mac y Windows, da las mayúsculas del disco.
 *   Una ruta que todavía no existe se resuelve hasta la carpeta más cercana que sí existe, y el resto queda como está.
 * - Una copia de trabajo es la raíz de git de una carpeta (`--show-toplevel`); un repo es su carpeta de git compartida
 *   (`--git-common-dir`): un worktree es otra copia del mismo repo.
 * - El nombre de un repo lo escribe una persona: se compara sin mayúsculas y con los acentos en una sola forma, en
 *   cualquier sistema.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const INSENSIBLES = new Set(['darwin', 'win32']);
const modulo = (platform) => (platform === 'win32' ? path.win32 : path.posix);

// En Windows la misma ruta llega escrita `C:\a`, `C:/a` o `/c/a`: se compara en su forma nativa. Las bibliotecas y los
// frenos le piden a este archivo las funciones de forma (nativePath, nativeEvent, nativeRecord, slashPath, driveSlashPath), no a
// path-shape.js: una instalación a medias, sin esa pieza, sigue cargando y trabaja con las barras dadas vuelta. Un freno
// que se cae al cargar no frena.
// Si la pieza está pero no carga (un archivo a medio copiar), se usa el mismo respaldo y se dice.
let shape;
try { shape = require('./path-shape.js'); } catch (e) {
  const falta = e && e.code === 'MODULE_NOT_FOUND' && String(e.message).includes('path-shape.js');
  if (!falta) process.stderr.write(`path-resolver: path-shape.js no cargó (${String((e && e.message) || e).split('\n')[0]}): las rutas se comparan con las barras dadas vuelta\n`);
  shape = {
    nativePath: (p, platform = process.platform) => (platform === 'win32' && typeof p === 'string' ? p.replace(/\//g, '\\') : p),
    nativeEvent: (event) => event,
    nativeRecord: (record) => record,
    slashPath: (p) => String(p || '').split('\\').join('/'),
    driveSlashPath: (p) => (typeof p === 'string' && /^[A-Za-z]:\\/.test(p) ? p.split('\\').join('/') : p),
  };
}
const { nativePath, nativeEvent, nativeRecord, slashPath, driveSlashPath } = shape;

// se carga al usarla: este archivo contesta también donde no está scripts/lib. Con las skills en un clon aparte, la del
// arnés instalado (harness-path.js); una que está al lado y no carga no se reemplaza
const CLEAN_GIT = path.join('scripts', 'lib', 'clean-git-env.js');
function cleanGit() {
  const beside = path.join(__dirname, '..', '..', '..', '..', CLEAN_GIT);
  return require(fs.existsSync(beside) ? beside : path.join(require('./harness-path.js').rutaArnes(), CLEAN_GIT));
}

/**
 * La función única de git del arnés (scripts/lib/clean-git-env.js, que dice qué devuelve cada una). Un archivo del
 * pipeline que sólo necesita llamar a git la pide acá, y no suma otro cruce a scripts/lib. Con las skills sueltas, sin
 * un arnés que harness-path.js encuentre, `spawnGit` y `gitOrThrow` lanzan git directo: la respuesta es la misma, y
 * quien lee lo commiteado sigue leyéndolo. Ahí valen las opciones de `directGit` y ninguna otra. `runGit` y `gitOut`
 * tiran. Un arnés que se encuentra y no carga tira en las cuatro.
 */
const runGit = (...args) => cleanGit().runGit(...args);
const gitOut = (...args) => cleanGit().gitOut(...args);
const gitOrThrow = (...args) => (withoutHarness() ? directGit(execFileSync, ...args) : cleanGit().gitOrThrow(...args));
const spawnGit = (...args) => (withoutHarness() ? directGit(spawnSync, ...args) : cleanGit().spawnGit(...args));

function withoutHarness() {
  try { cleanGit(); return false; } catch (e) {
    if (e && e.name === 'RutaArnesError') return true;
    throw e;
  }
}

function directGit(run, dir, args, { timeout = 120000, maxBuffer = 256 * 1024 * 1024, binary = false, input, env } = {}) {
  return run('git', [...(dir ? ['-C', dir] : []), ...args], {
    windowsHide: true, encoding: binary ? undefined : 'utf8', stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    timeout: timeout === 'none' ? undefined : timeout, maxBuffer, input, env,
  });
}

/**
 * El entorno de cada git que pregunta por una carpeta: sin el GIT_DIR, el GIT_WORK_TREE y compañía que llegan adentro
 * de un gancho de git o de un guion de otro repo (con ellos, `git -C <carpeta>` contesta por ese otro repo), y con el
 * idioma fijo, porque los errores se leen por su texto. Sin scripts/lib (las skills sueltas), se sacan igual las
 * variables que apuntan a otro repo.
 */
function gitEnv() {
  let cge;
  try { cge = cleanGit(); } catch (_) { cge = null; }
  if (cge) return cge.idiomaFijo(cge.sinGitDelPadre());
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_PREFIX', 'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES']) delete env[k];
  return env;
}

function git(dir, args, timeout = 15000) {
  return spawnSync('git', ['-C', dir, ...args], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout, env: gitEnv() });
}

/**
 * La ruta como se compara: los acentos en una sola forma (NFC), las barras de su sistema, sin `.`, `..` ni barra final,
 * y sin mayúsculas en Mac y Windows. No mira el disco: para eso, `sameFile`.
 */
function pathKey(p, platform = process.platform) {
  const P = modulo(platform);
  let s = String(p).normalize('NFC');
  s = P.normalize(nativePath(s, platform));
  while (s.length > 1 && s.endsWith(P.sep) && !(platform === 'win32' && /^[A-Za-z]:\\$/.test(s))) s = s.slice(0, -1);
  return INSENSIBLES.has(platform) ? s.toLowerCase() : s;
}

/**
 * ¿Una ruta de red (empieza con dos barras) que la forma nativa lee como una unidad de esta máquina? El recurso
 * administrativo de un equipo (`\\equipo\c$\…`, también tras `\\?\UNC\`, `.` o `..`) puede ser otro equipo: donde una ruta
 * igual gasta una aprobación, no se compara. `\\?\C:\…` y `\\.\C:\…` son de esta máquina. Se decide sobre la forma
 * nativa, no sobre el texto: cualquier escritura que termine en una unidad cuenta.
 */
function remoteAsLocal(p) {
  const s = String(p || '');
  if (!/^[\\/]{2}/.test(s) || /^[\\/]{2}[?.][\\/][A-Za-z]:/.test(s)) return false;
  return /^[A-Za-z]:/.test(String(nativePath(s, 'win32')));
}

/** Dos rutas escritas son la misma, como las compara el sistema (`pathKey`). Una vacía no es ninguna. */
function samePath(a, b, platform = process.platform) {
  return !!a && !!b && pathKey(a, platform) === pathKey(b, platform);
}

/**
 * `samePath` de dos rutas que pueden ser relativas: cada una se resuelve antes desde la carpeta del proceso. No mira el
 * disco.
 */
function sameResolvedPath(a, b, platform = process.platform) {
  if (!a || !b) return false;
  const P = modulo(platform);
  return samePath(P.resolve(nativePath(String(a), platform)), P.resolve(nativePath(String(b), platform)), platform);
}

/**
 * La ruta real: enlaces resueltos y, en Mac y Windows, las mayúsculas del disco. Si no existe (un archivo borrado, o uno
 * que todavía se va a crear), la real de la carpeta más cercana que sí existe, más el resto tal cual. Otro error que no
 * sea «no existe» (permisos) deja la ruta como está.
 */
function realPath(p) {
  let actual = path.resolve(nativePath(String(p), process.platform));
  const resto = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(actual), ...resto); } catch (e) {
      if (!e || (e.code !== 'ENOENT' && e.code !== 'ENOTDIR')) return path.join(actual, ...resto);
    }
    const padre = path.dirname(actual);
    if (padre === actual) return path.join(actual, ...resto);
    resto.unshift(path.basename(actual));
    actual = padre;
  }
}

/** Dos rutas nombran el mismo archivo o carpeta: la misma ruta real. */
function sameFile(a, b) {
  return !!a && !!b && samePath(realPath(a), realPath(b));
}

/** Los tramos de una ruta absoluta (el primero es la raíz: `''` en Unix, `C:` en Windows). */
function tramos(p, platform) {
  const P = modulo(platform);
  return P.resolve(nativePath(String(p), platform)).split(P.sep).filter((t, i) => t !== '' || i === 0);
}

/**
 * La pregunta «¿está adentro de esta raíz?» con la raíz ya preparada: devuelve la función que, para cada ruta, da su
 * tramo desde la raíz (`''` si es la misma) o null si está afuera.
 */
function desdeLaRaiz(root, platform, ignoreCase) {
  if (!root) return () => null;
  // una raíz con letra de unidad es de Windows en cualquier sistema: un registro escrito allá se puede leer en un Mac
  if (/^[A-Za-z]:[\\/]/.test(root)) platform = 'win32';
  const sinMayusculas = ignoreCase || INSENSIBLES.has(platform);
  const forma = (t) => { const s = t.normalize('NFC'); return sinMayusculas ? s.toLowerCase() : s; };
  const r = tramos(root, platform).map(forma);
  return (p) => {
    if (!p) return null;
    const x = tramos(p, platform);
    if (x.length < r.length) return null;
    for (let i = 0; i < r.length; i++) if (r[i] !== forma(x[i])) return null;
    return x.slice(r.length).join('/');
  };
}

/**
 * La ruta de `p` desde `root`, con `/`, si `p` está adentro (`''` si es la misma); null si está afuera. Compara cada
 * tramo como `pathKey` y devuelve los tramos de `p` como están escritos. No mira el disco: con enlaces, pasar las reales.
 * `ignoreCase`, como en `insideOf`.
 */
function relativeInside(root, p, platform = process.platform, { ignoreCase = false } = {}) {
  return desdeLaRaiz(root, platform, ignoreCase)(p);
}

/** `p` está adentro de `root`, o es `root`. Sin disco, como `relativeInside`. */
function isInside(p, root, platform = process.platform) {
  return relativeInside(root, p, platform) !== null;
}

/**
 * `isInside` con la raíz ya preparada, para preguntar por muchas rutas: devuelve la función `(p) => sí o no`. Con
 * `strict`, la raíz misma no cuenta como adentro. Con `ignoreCase` no distingue mayúsculas en ningún sistema: en un
 * Linux sobre un disco de Windows (WSL), `Repo/` y `repo/` son la misma carpeta.
 */
function insideOf(root, { platform = process.platform, strict = false, ignoreCase = false } = {}) {
  const desde = desdeLaRaiz(root, platform, ignoreCase);
  return (p) => { const rel = desde(p); return rel !== null && !(strict && rel === ''); };
}

/** El nombre de un repo como se compara: sin mayúsculas y con los acentos en una sola forma, en cualquier sistema. */
function nameKey(name) {
  return String(name).normalize('NFC').toLowerCase();
}
const sameName = (a, b) => a != null && b != null && nameKey(a) === nameKey(b);

/**
 * Lo que git contesta de una carpeta: `{ identity, known }`. `identity` es `{ common, root }` (la carpeta de git
 * compartida por el repo y sus copias, y la raíz de esta copia, las dos reales), o null. `known` es false si git no
 * contestó (no está, se agotó el tiempo, no conoce `--path-format`): esa respuesta puede cambiar en la próxima pregunta.
 * Una carpeta que no es un repo, o adentro de `.git`, es `{ identity: null, known: true }`.
 */
function gitAnswer(dir, { timeout = 15000 } = {}) {
  const r = git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel'], timeout);
  if (r.error || r.status !== 0) {
    const fuera = !r.error && /not a git repository|must be run in a work tree/i.test(String(r.stderr || ''));
    return { identity: null, known: fuera || (!r.error && r.status === 128) };
  }
  const [common, root] = String(r.stdout || '').trim().split('\n');
  // un git que no conoce `--path-format` la repite como texto y sale 0: eso no es una ruta, y dos repos parecerían uno
  if (!common || !root || !path.isAbsolute(common) || !path.isAbsolute(root)) return { identity: null, known: false };
  return { identity: { common: realPath(common), root: realPath(root) }, known: true };
}

/** `{ common, root }` de una carpeta (ver `gitAnswer`), o null si no es un repo o git no contestó. */
function gitIdentity(dir, opts) {
  return gitAnswer(dir, opts).identity;
}

/**
 * Sólo la carpeta de git compartida: `{ common, known }`, con `common` real o null y `known` como en `gitAnswer`. A
 * diferencia de `gitAnswer`, contesta también sin árbol de trabajo (un repo pelado, o adentro de `.git`).
 */
function gitCommonAnswer(dir, { timeout = 15000 } = {}) {
  const r = git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'], timeout);
  if (r.error || r.status !== 0) return { common: null, known: !r.error && r.status === 128 };
  const out = String(r.stdout || '').trim();
  return out && path.isAbsolute(out) ? { common: realPath(out), known: true } : { common: null, known: false };
}

/** La carpeta de git compartida de `dir` (real), o null (ver `gitCommonAnswer`). */
function gitCommonDir(dir, opts) {
  return gitCommonAnswer(dir, opts).common;
}

/** El checkout principal de una carpeta de git compartida: su padre si se llama `.git`; si no (un repo pelado), null. */
const checkoutDe = (comun) => (comun && path.basename(comun) === '.git' ? path.dirname(comun) : null);

/** El checkout principal del repo de `dir` (el padre de su carpeta `.git`), o null: sin repo, o con un repo sin carpeta. */
function mainCheckout(dir, opts) {
  return checkoutDe(gitCommonDir(dir, opts));
}

/** `{ main, known }`: el checkout principal de `dir` y si la respuesta se sabe (ver `gitAnswer`), para guardarla. */
function mainCheckoutAnswer(dir, opts) {
  const { common, known } = gitCommonAnswer(dir, opts);
  return { main: checkoutDe(common), known };
}

/**
 * El nombre de un repo, igual en su checkout principal y en sus copias: la carpeta que tiene `.git` (o la carpeta de
 * git, si es pelado). Sin enlaces resueltos: es un nombre que viaja, no una ruta. null si no es un repo.
 */
function repoName(dir) {
  const r = git(dir, ['rev-parse', '--git-common-dir']);
  if (r.error || r.status !== 0) return null;
  const comun = path.resolve(dir, String(r.stdout).trim());
  return path.basename(path.basename(comun) === '.git' ? path.dirname(comun) : comun);
}

/** Dos carpetas son del mismo repo (la misma carpeta de git compartida), sean la misma copia o no. */
function sameRepo(a, b) {
  const x = gitCommonDir(a);
  const y = x && gitCommonDir(b);
  return !!y && samePath(x, y);
}

/** Dos carpetas son la misma copia de trabajo (la misma raíz de git). */
function sameCopy(a, b) {
  const x = gitIdentity(a);
  const y = x && gitIdentity(b);
  return !!y && samePath(x.root, y.root);
}

/**
 * La carpeta más cercana, hacia arriba, que tiene una entrada `.git` (carpeta en un clon, archivo en un worktree), sin
 * llamar a git; null si no hay. Arranca desde la carpeta de `p` (o `p`, si es carpeta). `real: true` (el defecto) busca
 * desde la ruta real, como git; `levels` pone un tope de carpetas.
 */
function nearestGitFolder(p, { real = true, levels = Infinity } = {}) {
  if (!p) return null;
  let d = path.resolve(String(p));
  try { if (!fs.statSync(d).isDirectory()) d = path.dirname(d); } catch (_) { d = path.dirname(d); }
  if (real) d = realPath(d);
  for (let i = 0; i < levels; i++) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const arriba = path.dirname(d);
    if (arriba === d) return null;
    d = arriba;
  }
  return null;
}

/**
 * A qué repo y copia pertenece un archivo (relativo a `repo`, o absoluto): `{ root, rel, abs, propio }`. `root` es la
 * raíz de la copia que lo contiene (real); `rel`, su ruta desde ahí, con `/`. `propio`: cae dentro de la copia de
 * `repo` (aunque `repo` sea una subcarpeta). Afuera, la copia es la que lo contiene; sin ninguna, `root: null` y `rel`
 * como vino. Busca la copia por su entrada `.git`, hasta 12 carpetas arriba, sin llamar a git.
 */
function ownerOf(file, repo) {
  const abs = path.isAbsolute(file) ? file : path.resolve(repo, file);
  const desde = (p) => { const r = nearestGitFolder(p, { real: false, levels: 12 }); return r ? realPath(r) : null; };
  const raizRepo = desde(repo) || realPath(repo);
  const real = realPath(abs);
  const dentro = relativeInside(raizRepo, real);
  if (dentro !== null) return { root: raizRepo, rel: dentro, abs, propio: true };
  const root = desde(abs);
  if (!root) return { root: null, rel: file, abs, propio: false };
  const rel = relativeInside(root, real);
  return { root, rel: rel !== null ? rel : path.relative(root, real).split(path.sep).join('/'), abs, propio: false };
}

/**
 * Una ruta como la escribe una persona en una historia, en la forma en que se compara: sin el comentario del renglón
 * (`  # nota`), sin comillas, sin el prefijo «(repo) » de las listas (con su espacio: una carpeta entre paréntesis, como
 * `(app)/page.tsx`, es parte de la ruta), con `/`, sin `./` adelante ni barra final.
 */
function writtenPath(f) {
  return String(f || '').replace(/\s+#.*$/, '').trim().replace(/^['"]|['"]$/g, '').replace(/^\([^)]*\)\s+/, '')
    .replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

/**
 * La clave de una ruta escrita: sin tramos vacíos ni `.`, con `..` aplicado, sin mayúsculas y con los acentos en una
 * sola forma. Un tramo de elipsis o de comodín (`…`, `...`, `*`) deja sólo la cola que sigue.
 */
function writtenPathKey(r) {
  const out = [];
  for (const p of String(r).normalize('NFC').replace(/\\/g, '/').split('/')) {
    if (!p || p === '.') continue;
    if (p === '..') { out.pop(); continue; }
    if (/^(?:\.{3,}|…|\*+)$/.test(p)) { out.length = 0; continue; }
    out.push(p);
  }
  return out.join('/').toLowerCase();
}

/**
 * Si una ruta escrita (`written`) nombra el archivo `own` (su ruta en el repo). El nombre a secas nombra; una ruta
 * anclada fuera del repo (absoluta, `~`, una variable, un disco) también: suele ser la copia instalada del mismo archivo.
 * Escrita con carpetas, nombra esa ruta: vale si es la de `own`, una cola suya (`tabs/x.js`), o si `own` es cola de lo
 * escrito (la ruta desde la carpeta de arriba). Otra ruta relativa con el mismo nombre (`lib/x.js` para `src/x.js`) es
 * otro archivo.
 */
function writtenNamesPath(written, own) {
  const cruda = String(written).replace(/\\/g, '/');
  if (/^[/~$%]/.test(cruda) || /^[A-Za-z]:\//.test(cruda)) return true;
  const escrita = writtenPathKey(cruda);
  const propia = writtenPathKey(own);
  return !escrita.includes('/') || propia === escrita || propia.endsWith(`/${escrita}`) || escrita.endsWith(`/${propia}`);
}

module.exports = {
  pathKey, samePath, sameResolvedPath, remoteAsLocal, realPath, sameFile, relativeInside, isInside, insideOf, nameKey, sameName,
  runGit, gitOut, gitOrThrow, spawnGit, gitEnv, gitAnswer, gitIdentity, gitCommonAnswer, gitCommonDir, mainCheckout, mainCheckoutAnswer, repoName, sameRepo, sameCopy, nearestGitFolder, ownerOf,
  writtenPath, writtenPathKey, writtenNamesPath,
  nativePath, nativeEvent, nativeRecord, slashPath, driveSlashPath,
};
