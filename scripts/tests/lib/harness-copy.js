'use strict';
/**
 * harness-copy.js — una copia propia del arnés, con git y su main, para las pruebas que pasan un guion del arnés por el
 * freno de escrituras.
 *
 * El freno (skills/tycon-pipeline/scripts/on-bash-write-gate.js) reconoce un guion de su propio árbol sólo si git lo
 * tiene versionado, sin cambios y en un commit que el servidor ya tiene. En el clon donde corre la prueba
 * eso depende de su estado: un commit sin empujar que toca marker.js, la rama de un pedido o el árbol que arma el portón
 * (el público en un commit local) lo dejan sin reconocer, y la prueba sale roja por el clon, no por lo que mira. La
 * copia sale de los archivos de `skills/` y `scripts/` tal como están en disco (con lo que se cambió y no se commiteó),
 * en un repo nuevo con un solo commit, y su main del servidor apunta a ese commit.
 *
 *   harnessCopy()        → la raíz de la copia; se arma una vez por proceso y se borra al salir
 *   inHarnessCopy(texto) → `texto` con cada ruta de este arnés cambiada por la de la copia: el freno y los guiones
 *                          que nombra el comando corren desde la copia
 *   makeCopy({ root, cache }) → una copia nueva de `root` (por defecto este arnés); la usan las pruebas de este archivo,
 *                          con copyOrigin(copia), que dice si salió del molde o se armó
 *
 * ── EL MOLDE ENTRE PROCESOS ──────────────────────────────────────────────────────────────────────────────────────
 * Armar la copia lleva unos 15 segundos (copiar los archivos y que git los guarde), y cada suite que la usa los paga.
 * Por eso la primera copia de un árbol queda de molde en una carpeta de la máquina, y las siguientes son un clon del
 * molde: cada proceso recibe su propia carpeta, y lo que una suite hace en la suya no llega al molde ni a la de otra.
 *   · El molde se nombra con una huella de todo lo que decide la copia: la lista de archivos, el contenido y los
 *     permisos de cada uno, la versión y la configuración de git, la máscara de permisos del proceso y este formato.
 *     Un cambio en cualquier archivo de origen da otra huella, y la copia se arma de nuevo.
 *   · La huella del molde sale de los archivos del molde, no de los de origen: si alguien edita un archivo mientras se
 *     arma, el molde no queda guardado con una huella que no es la suya.
 *   · Lo arma un solo proceso por huella (una carpeta de candado con el pid de quien lo tomó); los demás lo esperan
 *     con un tope y, si no aparece, arman su copia como siempre. Si el proceso del candado ya no vive, el candado se
 *     toma de nuevo enseguida. El molde aparece completo o no aparece (se arma aparte y se renombra).
 *   · Cada clon se revisa antes de entregarlo: git lo refresca y tiene que dar el árbol limpio, sin archivos de más,
 *     con el índice igual al commit y el main del servidor en ese commit. Si algo no da, el molde se aparta y se arma
 *     de nuevo, y la copia de ese proceso es la de siempre.
 *   · Cada copia empieza podando: borra los moldes que nadie usó en una hora (los de estados del árbol que ya no
 *     están) y deja como mucho tres. El barrido de temporales no los alcanza: su nombre no termina en un sufijo al azar.
 * La copia que se entrega es la misma con o sin molde, archivo por archivo, con contenido, permisos y fecha, y con el
 * mismo commit, el mismo índice y la misma configuración de git.
 * Los moldes viven en la carpeta temporal del usuario en la máquina (en macOS la que da `getconf`, en
 * Linux `/tmp`), no en la de TMPDIR: el portón y la CI le dan a cada suite una TMPDIR propia, y el molde tiene que
 * servirle a todas. Esa carpeta es de quien corre la prueba (sin permisos para otros); si no lo es, no se usa.
 * `TYCON_HARNESS_COPY_CACHE=0` apaga el molde; con una ruta, los moldes van a esa carpeta.
 */
require('./loose-tmp.js'); // corrida suelta, la prueba borra su carpeta temporal al salir
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');
// stable-data: el único commit de la copia lleva fecha fija
const DATE = '2026-01-01T00:00:00Z';
// cambia cuando cambia cómo se arma la copia o el molde: los moldes del formato anterior dejan de servir
const FORMATO = 'molde-1';
// cuánto espera un proceso a que otro termine el molde, y a partir de cuándo un candado se da por abandonado
const ESPERA_MS = 120 * 1000;
const CANDADO_VIEJO_MS = 10 * 60 * 1000;
// un molde que nadie usó en este plazo se borra al armar la próxima copia; más de MOLDES_MAX, los que nadie usó en
// MOLDE_EN_USO_MS (un clon tarda segundos: uno usado hace menos puede estar copiándose)
const MOLDE_VIEJO_MS = 60 * 60 * 1000;
const MOLDES_MAX = 3;
const MOLDE_EN_USO_MS = 5 * 60 * 1000;

let copy = null;
// las copias de este proceso: se borran al salir
const copias = new Set();
// de dónde salió cada copia ('molde' o 'armada'): lo miran las pruebas de este archivo
const origenes = new Map();
process.on('exit', () => {
  for (const d of copias) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_e) { /* la carpeta temporal la limpia el sistema */ } }
});

function trackedFiles(root = ROOT) {
  try {
    return execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'skills', 'scripts'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
  } catch (_e) {
    return null;
  }
}

function gitEnv() {
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: DATE, GIT_COMMITTER_DATE: DATE,
    GIT_AUTHOR_NAME: 'copia', GIT_AUTHOR_EMAIL: 'copia@acme.test', GIT_COMMITTER_NAME: 'copia', GIT_COMMITTER_EMAIL: 'copia@acme.test' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[k];
  return env;
}

function gitIn(dir, args, opts = {}) {
  return execFileSync('git', ['-C', dir, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=/dev/null', ...args], { stdio: opts.out ? ['ignore', 'pipe', 'ignore'] : 'ignore', encoding: 'utf8', env: gitEnv() });
}

// la copia sin molde: los archivos de origen uno por uno y un commit nuevo
function buildInto(root, files, dest) {
  if (files) {
    for (const f of files) {
      const from = path.join(root, f);
      // uno versionado y borrado del disco no se copia
      if (!fs.statSync(from, { throwIfNoEntry: false })?.isFile()) continue;
      fs.mkdirSync(path.dirname(path.join(dest, f)), { recursive: true });
      fs.copyFileSync(from, path.join(dest, f));
      // con la hora de la copia, git los ve escritos en el mismo segundo que su índice y los vuelve a leer enteros en
      // cada consulta del freno
      fs.utimesSync(path.join(dest, f), new Date(DATE), new Date(DATE));
    }
  } else {
    for (const d of ['skills', 'scripts']) {
      fs.cpSync(path.join(root, d), path.join(dest, d), { recursive: true, filter: (s) => !/[\\/]node_modules$/.test(s) });
    }
  }
  gitIn(dest, ['init', '-q']);
  gitIn(dest, ['add', '-A']);
  gitIn(dest, ['commit', '-q', '--no-verify', '-m', 'copia del arnés']);
  gitIn(dest, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
}

// lo que decide la copia además de los archivos: con otro git u otra configuración, el mismo árbol da otro commit
function contexto() {
  const leer = (args) => { try { return execFileSync('git', args, { cwd: os.tmpdir(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: gitEnv() }); } catch (_e) { return '(sin salida)'; } };
  let mascara = '';
  try { mascara = String(process.umask()); } catch (_e) { mascara = '(sin máscara)'; }
  return [FORMATO, DATE, leer(['version']), leer(['config', '--list', '--includes']), mascara].join('\0');
}

// la huella de los archivos de `files` tal como están en `base`: ruta, permisos, tamaño y contenido de cada uno
function huella(base, files, ctx) {
  const h = crypto.createHash('sha256');
  h.update(ctx);
  for (const f of files) {
    const st = fs.statSync(path.join(base, f), { throwIfNoEntry: false });
    if (!st || !st.isFile()) continue;
    h.update(`\0${f}\0${st.mode}\0${st.size}\0`);
    h.update(fs.readFileSync(path.join(base, f)));
  }
  return h.digest('hex');
}

// la carpeta temporal del usuario en la máquina, no la de la variable TMPDIR: el portón y la CI le dan a cada suite
// la suya, y con ella cada suite tendría sus propios moldes (y los dejaría como resto en esa carpeta al terminar)
function temporalDelSistema() {
  if (process.platform === 'win32') {
    // la que Windows le da a la cuenta, no la de TEMP o TMP
    // la de la cuenta verdadera: con el cambio de casa de las pruebas, real-home.js sin decir a quién da la de prueba
    try { return path.join(require('../../lib/real-home.js').casaDeLaCuenta({ userInfo: os.userInfo }), 'AppData', 'Local', 'Temp'); } catch (_e) { return os.tmpdir(); }
  }
  if (process.platform === 'darwin') {
    try {
      // el nombre que pide getconf empieza con el de la plataforma, en mayúsculas
      const d = execFileSync('/usr/bin/getconf', [`${process.platform.toUpperCase()}_USER_TEMP_DIR`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).trim();
      if (d && path.isAbsolute(d)) return d;
    } catch (_e) { /* sin getconf: la de la variable */ }
    return os.tmpdir();
  }
  return '/tmp';
}

// la carpeta de los moldes, sólo si es del usuario y nadie más la puede leer ni escribir
function carpetaDeMoldes(pedida) {
  const valor = pedida !== undefined ? pedida : process.env.TYCON_HARNESS_COPY_CACHE;
  if (valor === '0' || valor === false) return null;
  const uid = typeof process.getuid === 'function' ? `-${process.getuid()}` : '';
  const dir = valor ? path.resolve(String(valor)) : path.join(temporalDelSistema(), `tycon-harness-copy-cache${uid}`);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const st = fs.lstatSync(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) return null;
    if (process.platform !== 'win32') {
      if (typeof process.getuid === 'function' && st.uid !== process.getuid()) return null;
      if (st.mode & 0o077) return null;
    }
    return fs.realpathSync(dir);
  } catch (_e) {
    return null;
  }
}

function dormir(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function edad(p) {
  const st = fs.statSync(p, { throwIfNoEntry: false });
  return st ? Date.now() - st.mtimeMs : Infinity;
}

function tocar(p) {
  try { const ahora = new Date(); fs.utimesSync(p, ahora, ahora); } catch (_e) { try { fs.writeFileSync(p, ''); } catch (_e2) { /* sin sello: el molde se puede borrar antes */ } }
}

// el candado es una carpeta con el pid de quien lo tomó adentro
function tomarCandado(candado) {
  try {
    fs.mkdirSync(candado);
  } catch (e) {
    if (e.code !== 'EEXIST' || !candadoHuerfano(candado)) return false;
    // el de un proceso que murió armando: se aparta con un nombre propio, y si dos lo apartan a la vez, uno solo gana
    const aparte = `${candado}.muerto-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try { fs.renameSync(candado, aparte); } catch (_e) { return false; }
    fs.rmSync(aparte, { recursive: true, force: true });
    try { fs.mkdirSync(candado); } catch (_e) { return false; }
  }
  try { fs.writeFileSync(path.join(candado, 'pid'), String(process.pid)); } catch (_e) { /* sin pid vale el plazo */ }
  return true;
}

// un candado cuyo proceso ya no vive, o más viejo que el plazo (el pid se pudo haber reusado)
function candadoHuerfano(candado) {
  if (edad(candado) >= CANDADO_VIEJO_MS) return true;
  let pid;
  try { pid = Number(fs.readFileSync(path.join(candado, 'pid'), 'utf8')); } catch (_e) { return false; }
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; }
}

// clonefile(2) de macOS clona una carpeta entera en una sola llamada, con bloques compartidos; Node no la ofrece y
// Python sí. Sólo con las herramientas de desarrollo instaladas: sin ellas, `python3` de macOS pide instalarlas
let conClonefile = null;
function hayClonefile() {
  if (conClonefile === null) {
    conClonefile = false;
    if (process.platform === 'darwin') {
      try { execFileSync('xcode-select', ['-p'], { stdio: 'ignore', timeout: 10000 }); conClonefile = true; } catch (_e) { /* sin herramientas */ }
    }
  }
  return conClonefile;
}

// un clon de `desde` en `hasta` (que existe y está vacía): con bloques compartidos donde el disco los tiene (el `cp`
// de GNU desde la versión 9 los comparte solo)
function clonar(desde, hasta) {
  if (hayClonefile()) {
    try {
      fs.rmdirSync(hasta);
      execFileSync('python3', ['-I', '-c', 'import ctypes,sys\nl=ctypes.CDLL(None,use_errno=True)\nsys.exit(0 if l.clonefile(sys.argv[1].encode(),sys.argv[2].encode(),0)==0 else 1)', desde, hasta],
        { stdio: 'ignore', timeout: 60000 });
      return true;
    } catch (_e) {
      conClonefile = false;
      if (fs.existsSync(hasta)) fs.rmSync(hasta, { recursive: true, force: true });
      fs.mkdirSync(hasta, { mode: 0o700 });
    }
  }
  const intentos = process.platform === 'darwin' ? [['cp', ['-c', '-R', '-p', `${desde}/.`, `${hasta}/`]], ['cp', ['-R', '-p', `${desde}/.`, `${hasta}/`]]]
    : process.platform === 'linux' ? [['cp', ['-a', `${desde}/.`, `${hasta}/`]]] : [];
  for (const [cmd, args] of intentos) {
    try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch (_e) { vaciar(hasta); }
  }
  try { fs.cpSync(desde, hasta, { recursive: true, preserveTimestamps: true }); return true; } catch (_e) { vaciar(hasta); return false; }
}

function vaciar(dir) {
  for (const n of fs.readdirSync(dir)) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
}

// el clon sirve si git lo ve limpio, sin archivos de más, con el índice igual al commit y el main del servidor ahí
function clonSano(dest) {
  try {
    // los archivos del clon son otros para el sistema: git vuelve a leer su contenido y lo anota en el índice
    gitIn(dest, ['update-index', '--refresh']);
    if (gitIn(dest, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored=no'], { out: true }) !== '') return false;
    gitIn(dest, ['diff-index', '--cached', '--quiet', 'HEAD']);
    return gitIn(dest, ['rev-parse', 'HEAD'], { out: true }) === gitIn(dest, ['rev-parse', 'refs/remotes/origin/main'], { out: true });
  } catch (_e) {
    return false;
  }
}

// guarda `dest` (recién armada sin molde) como molde de `clave`, si sus archivos son los de esa clave
function guardarMolde(cache, clave, dest, files, ctx) {
  if (huella(dest, files, ctx) !== clave) return;
  const tmp = fs.mkdtempSync(path.join(cache, '.armando-'));
  try {
    if (!clonar(dest, tmp)) return;
    fs.renameSync(tmp, path.join(cache, clave));
    tocar(path.join(cache, `${clave}.usado`));
  } catch (_e) {
    /* otro proceso lo guardó antes, o no se pudo: la copia de este proceso ya está */
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  podar(cache, clave);
}

function podar(cache, clave) {
  let nombres = [];
  try { nombres = fs.readdirSync(cache); } catch (_e) { return; }
  const usoDe = (n) => Math.min(edad(path.join(cache, `${n}.usado`)), edad(path.join(cache, n)));
  // del uso más reciente al más viejo: quedan los primeros MOLDES_MAX que no son viejos
  const moldes = nombres.filter((n) => /^[0-9a-f]{64}$/.test(n) && n !== clave).sort((a, b) => usoDe(a) - usoDe(b));
  moldes.forEach((n, i) => {
    const uso = usoDe(n);
    if (uso <= MOLDE_VIEJO_MS && (i < MOLDES_MAX - 1 || uso <= MOLDE_EN_USO_MS)) return;
    const p = path.join(cache, n);
    // se aparta antes de borrar: quien lo esté por clonar ve que no está y arma su copia
    const aparte = path.join(cache, `.armando-viejo-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
    try { fs.renameSync(p, aparte); } catch (_e) { return; }
    fs.rmSync(aparte, { recursive: true, force: true });
    fs.rmSync(`${p}.usado`, { force: true });
  });
  for (const n of nombres) {
    const p = path.join(cache, n);
    if (/^[0-9a-f]{64}$/.test(n)) {
      continue;
    } else if (/^[0-9a-f]{64}\.usado$/.test(n) && !fs.existsSync(p.slice(0, -'.usado'.length))) {
      fs.rmSync(p, { force: true });
    } else if ((n.startsWith('.armando-') || /\.candado\.muerto-/.test(n)) && edad(p) > MOLDE_VIEJO_MS) {
      fs.rmSync(p, { recursive: true, force: true });
    }
  }
}

// aparta un molde que dio un clon con problemas: el siguiente proceso lo arma de nuevo
function descartar(molde) {
  const aparte = `${path.dirname(molde)}${path.sep}.armando-roto-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  try { fs.renameSync(molde, aparte); fs.rmSync(aparte, { recursive: true, force: true }); } catch (_e) { /* otro proceso ya lo apartó */ }
}

function makeCopy({ root = ROOT, cache } = {}) {
  const dest = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'harness-copy-')));
  copias.add(dest);
  const files = trackedFiles(root);
  const moldes = files ? carpetaDeMoldes(cache) : null;
  origenes.set(dest, 'armada');
  if (!moldes) { buildInto(root, files, dest); return dest; }

  const ctx = contexto();
  const clave = huella(root, files, ctx);
  const molde = path.join(moldes, clave);
  const candado = path.join(moldes, `${clave}.candado`);
  podar(moldes, clave);
  for (let intento = 0; intento < 2; intento++) {
    if (!fs.existsSync(molde)) {
      if (tomarCandado(candado)) {
        try {
          buildInto(root, files, dest);
          guardarMolde(moldes, clave, dest, files, ctx);
        } finally {
          fs.rmSync(candado, { recursive: true, force: true });
        }
        return dest;
      }
      const hasta = Date.now() + ESPERA_MS;
      while (!fs.existsSync(molde) && fs.existsSync(candado) && !candadoHuerfano(candado) && Date.now() < hasta) dormir(250);
      if (!fs.existsSync(molde) && candadoHuerfano(candado)) continue;
      if (!fs.existsSync(molde)) break;
    }
    // el sello va antes del clon: la poda no borra un molde que alguien está copiando
    tocar(path.join(moldes, `${clave}.usado`));
    if (clonar(molde, dest) && clonSano(dest)) { origenes.set(dest, 'molde'); return dest; }
    vaciar(dest);
    descartar(molde);
  }
  buildInto(root, files, dest);
  return dest;
}

function harnessCopy() {
  if (copy) return copy;
  copy = makeCopy();
  return copy;
}

function inHarnessCopy(text) {
  return String(text).split(ROOT + path.sep).join(harnessCopy() + path.sep);
}

function copyOrigin(dest) {
  return origenes.get(dest) || null;
}

module.exports = { harnessCopy, inHarnessCopy, makeCopy, copyOrigin };
