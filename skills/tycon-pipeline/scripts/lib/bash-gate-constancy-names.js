'use strict';
// Los nombres de constancia adentro de una carpeta, y si las de una copia son las de su último commit. Vive aparte
// para que los módulos del freno de escrituras que lo cargan queden debajo del tope de tamaño.
const fs = require('fs');
const os = require('os');
const path = require('path');

/** Lo que se llama como una constancia adentro de una carpeta, en rutas relativas; null si no se pudo revisar entera. */
function nombresDeConstancia(dir, tope = 20000) {
  const out = [];
  const pendientes = [''];
  let vistos = 0;
  while (pendientes.length) {
    const rel = pendientes.shift();
    let entradas;
    try { entradas = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch (_) { return null; }
    for (const e of entradas) {
      if (++vistos > tope) return null;
      const r = path.join(rel, e.name);
      if (/^control-changes|^exemptions\.jsonl$/i.test(e.name)) out.push(r);
      let carpeta = e.isDirectory();
      // un enlace a una carpeta se sigue (`cp -L`, `rsync -L`); el tope corta un enlace que vuelve sobre sí
      if (e.isSymbolicLink()) { try { carpeta = fs.statSync(path.join(dir, r)).isDirectory(); } catch (_) { carpeta = false; } }
      if (carpeta && e.name !== '.git') pendientes.push(r);
    }
  }
  return out;
}

/**
 * ¿Una copia de trabajo que vuelve entera desde la Papelera, a un lugar que no existe y no está dentro de un repo, con
 * cada constancia que trae idéntica a la del último commit de esa copia? Así no escribe ninguna: trae las que git ya
 * conoce. Una cambiada, nueva, ignorada por git, un enlace, o una copia que git no puede leer: no.
 * El commit es el de esa misma copia: lo que vuelve queda fuera de los repos, y copiar sus constancias a un repo lo
 * frenan las otras reglas.
 */
function vuelveDeLaPapelera(origen, lugar, dentroDeUnRepo, constancias, antes = []) {
  const casa = process.env.HOME || os.homedir();
  const o = path.resolve(String(origen));
  // un tramo anterior del mismo comando que nombra la copia la puede haber cambiado: lo del disco ya no es lo que vuelve
  if (antes.some((t) => String(t).includes(path.basename(o)))) return false;
  const papeleras = [path.join(casa, '.Trash'), path.join(casa, '.local', 'share', 'Trash')];
  const { insideOf } = require('./path-resolver.js');
  const bajoLaPapelera = (p, lista) => lista.some((d) => insideOf(d, { strict: true })(p));
  if (!bajoLaPapelera(o, papeleras)) return false;
  // una carpeta de verdad, también por su ruta real: un enlace en la Papelera puede apuntar a un repo
  try {
    if (!fs.lstatSync(o).isDirectory()) return false;
    const reales = papeleras.map((p) => { try { return fs.realpathSync(p); } catch (_) { return p; } });
    if (!bajoLaPapelera(fs.realpathSync(o), reales)) return false;
  } catch (_) { return false; }
  if (fs.existsSync(lugar) || dentroDeUnRepo(lugar) || !fs.existsSync(path.join(o, '.git')) || !constancias || !constancias.length) return false;
  // los archivos que trae, también los de adentro de una carpeta de constancias
  const archivos = [];
  const pendientes = [...constancias];
  while (pendientes.length) {
    const rel = pendientes.shift();
    let st;
    try { st = fs.lstatSync(path.join(o, rel)); } catch (_) { return false; }
    if (st.isDirectory()) {
      let hijos;
      try { hijos = fs.readdirSync(path.join(o, rel)); } catch (_) { return false; }
      pendientes.push(...hijos.map((h) => path.join(rel, h)));
    } else if (st.isFile()) archivos.push(rel);
    else return false;
    if (archivos.length + pendientes.length > 5000) return false;
  }
  if (!archivos.length) return false;
  // la copia tiene que ser la raíz de su propio repo: con un `.git` que git no reconoce, leería el de una carpeta de arriba
  if (repoPropio(o) !== 'suyo') return false;
  const distintas = distintasDeHead(o, archivos);
  return Array.isArray(distintas) && distintas.length === 0;
}

const barra = (rel) => rel.split(path.sep).join('/');
const CLEAN_GIT = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js');

/**
 * Si `dir` es la raíz de su propio repo: 'suyo'; 'no' si git dice que ahí no hay un repo, o el que ve es el de otra
 * carpeta (un `.git` que git no reconoce dentro de otro repo); 'error' si no se pudo saber (un plazo vencido, un repo
 * sin copia de trabajo, una copia cuyo `.git` la manda a otra carpeta).
 */
function repoPropio(dir) {
  const { gitEnCopiaAjena, idiomaFijo } = require(CLEAN_GIT);
  const r = gitEnCopiaAjena(dir, ['rev-parse', '--absolute-git-dir', '--show-toplevel'], { timeout: 5000, env: idiomaFijo() });
  if (!r.ok) return /not a git repository/i.test(r.err) ? 'no' : 'error';
  const { samePath } = require('./path-resolver.js');
  const real = (p) => { try { return fs.realpathSync.native(path.resolve(p)); } catch (_) { return null; } };
  const [gitDir, raiz] = r.out.split(/\r?\n/);
  let suGit = path.join(dir, '.git');
  try {
    if (fs.lstatSync(suGit).isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(suGit, 'utf8'));
      if (!m) return 'error';
      suGit = path.resolve(dir, m[1].trim());
    }
  } catch (_) { return 'error'; }
  if (!real(gitDir) || !samePath(real(gitDir), real(suGit))) return 'no';
  return raiz && samePath(real(raiz), real(dir)) ? 'suyo' : 'error';
}

/**
 * De `archivos` (rutas relativas a `copia`), los que no están en el último commit de esa copia o tienen otro contenido;
 * null si git no pudo leer ese commit. Compara los bytes con el objeto de git sin pedirle a git que lea la copia: así no
 * corre ningún filtro de sus atributos. Con `finDeLinea`, un archivo que sólo cambia `\n` por `\r\n` (una copia con
 * `core.autocrlf`) cuenta como igual.
 */
function distintasDeHead(copia, archivos, { finDeLinea = false, bajo = null } = {}) {
  if (!archivos.length && !bajo) return [];
  const { gitEnCopiaAjena } = require(CLEAN_GIT);
  const r = gitEnCopiaAjena(copia, ['--literal-pathspecs', 'ls-tree', '-r', '-z', '--full-tree', 'HEAD', '--', ...(bajo || archivos.map(barra))], { timeout: 5000 });
  if (!r.ok) return null;
  const deGit = new Map();
  for (const e of String(r.raw).split('\0')) {
    // también los enlaces y submódulos: no son un archivo como el del disco, pero borrados cuentan
    const m = /^(\d{6}) (?:blob|commit) ([0-9a-f]{40}|[0-9a-f]{64})\t([^]+)$/.exec(e);
    if (m) deGit.set(m[3], /^100(?:644|755)$/.test(m[1]) ? m[2] : '');
  }
  const huella = (id, datos) => require('crypto').createHash(id.length === 64 ? 'sha256' : 'sha1')
    .update(`blob ${datos.length}\0`).update(datos).digest('hex');
  const distintas = archivos.filter((rel) => {
    const id = deGit.get(barra(rel));
    if (!id) return true;
    let datos;
    try { datos = fs.readFileSync(path.join(copia, rel)); } catch (_) { return true; }
    if (huella(id, datos) === id) return false;
    return !(finDeLinea && datos.includes('\r\n') && huella(id, Buffer.from(datos.toString('latin1').replace(/\r\n/g, '\n'), 'latin1')) === id);
  });
  // con `bajo`, también las del commit que ya no están en la copia
  const enLaCopia = new Set(archivos.map(barra));
  return bajo ? [...distintas, ...[...deGit.keys()].filter((k) => !enLaCopia.has(k))] : distintas;
}

/**
 * Las constancias de una copia de trabajo que no son las de su último commit, bajo `lugares` (rutas relativas, con «/»):
 * nuevas, cambiadas, borradas, o que no se pueden leer (un enlace, una carpeta de más de 5000 entradas). Si no se puede
 * leer el commit, todas las que hay.
 */
function sinCommitear(dir, lugares) {
  if (!fs.existsSync(path.join(dir, '.git'))) return [];
  const archivos = [];
  const raras = [];
  const pendientes = [...lugares];
  while (pendientes.length) {
    const rel = pendientes.shift();
    let st;
    try { st = fs.lstatSync(path.join(dir, rel)); } catch (_) { continue; }
    if (st.isFile()) archivos.push(rel);
    else if (!st.isDirectory()) raras.push(rel);
    else {
      try { pendientes.push(...fs.readdirSync(path.join(dir, rel)).map((h) => `${rel}/${h}`)); } catch (_) { raras.push(rel); }
    }
    if (archivos.length + pendientes.length > 5000) return [...raras, ...archivos, ...pendientes];
  }
  const { gitEnCopiaAjena } = require(CLEAN_GIT);
  // una carpeta que no es la raíz de un repo propio no tiene; si no se puede saber, cuenta todo lo que hay
  const propio = repoPropio(dir);
  if (propio === 'no') return [];
  if (propio === 'error') return [...raras, ...archivos];
  const leer = (args) => gitEnCopiaAjena(dir, ['--literal-pathspecs', ...args, '--', ...lugares], { timeout: 5000 });
  // las que git ignora no se commitean: no cuentan, como en `git status`
  const ignoradas = leer(['ls-files', '-z', '--others', '--ignored', '--exclude-standard']);
  if (!ignoradas.ok) return [...raras, ...archivos];
  const fuera = new Set(String(ignoradas.raw).split('\0').filter(Boolean));
  const propias = archivos.filter((a) => !fuera.has(a));
  // `\r\n` en la copia y `\n` en el commit es la misma sólo si la copia los convierte
  const autocrlf = /^(?:true|yes|on|1)$/i.test(gitEnCopiaAjena(dir, ['config', '--get', 'core.autocrlf'], { timeout: 5000 }).out);
  const distintas = distintasDeHead(dir, propias, { finDeLinea: autocrlf, bajo: lugares });
  // lo que el índice tiene distinto del commit: agregada y borrada del disco, o firmada otra vez y vuelta atrás
  const enElIndice = leer(['diff-index', '--cached', '--name-only', '-z', '--no-ext-diff', '--no-textconv', 'HEAD']);
  if (!distintas) return [...raras, ...propias];
  if (!enElIndice.ok) return [...new Set([...raras, ...propias, ...distintas])];
  return [...new Set([...raras, ...distintas, ...String(enElIndice.raw).split('\0').filter(Boolean)])];
}

module.exports = { nombresDeConstancia, vuelveDeLaPapelera, distintasDeHead, sinCommitear };
