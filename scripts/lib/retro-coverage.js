'use strict';
// retro-coverage.js — cuándo un merge a main tiene su retrospectiva: un `metrics-*.json` con el repo y el merge_commit.
// Una sola copia de la regla para quien la cobra en la máquina (scripts/hooks/retro-pending.js) y quien la paga cada
// noche (scripts/metrics/retro-sweep.js). Casos: scripts/tests/retro-sweep.test.js (T17).
//
// La regla: el archivo nombra el repo (absoluto, por ruta real; o relativo, por sufijo con corte en separador, porque
// los primeros capturers escribían «Producto/Backend») y su sha empieza como el del merge, o al revés.
// Un latido corrido desde un clon descartable anota la ruta del clon; borrado el clon, esa ruta no dice de qué repo era.
// Ahí, y sólo con el commit entero, el repo se reconoce por su remoto (`repo_remote`) o, en los latidos de antes de ese
// campo, por el nombre del archivo, que el latido ya sacaba del remoto. Casos: scripts/tests/retro-coverage-clone.test.js.
// `kindOf` dice quién lo escribió: el latido (sin modelo) o una retro con aprendizajes.

const fs = require('fs');
const path = require('path');
const { gitOrThrow } = require('./clean-git-env.js');

// el `generated_by` del latido, armado por partes como lo arma retro-heartbeat.js
const HEARTBEAT = ['retro', 'latido.js'].join('-');

const realMemo = new Map();
function real(p) {
  const k = String(p);
  if (realMemo.has(k)) return realMemo.get(k);
  let r;
  try { r = fs.realpathSync(p); } catch { r = k; }
  realMemo.set(k, r);
  return r;
}

// Cada carpeta se lee y se parsea UNA vez por proceso: releer los cientos de archivos por cada merge hacía tardar
// segundos al aviso del arranque. null = carpeta ilegible (quien llama la saltea).
// Un latido anulado (`anulado`, lo agrega `retro-heartbeat.js --annul`) no cubre nada: queda aparte, en `anuladosIn`.
const memo = new Map();
const anuladosMemo = new Map();
function metricsIn(dir) {
  if (memo.has(dir)) return memo.get(dir);
  let list = null;
  let anulados = null;
  try {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    list = [];
    anulados = [];
    for (const f of files) {
      let d;
      try { d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
      // un archivo que es `null` se conserva: quien llama decide (retro-pending.js lo trata como roto)
      if (d === null) { list.push({ roto: true }); continue; }
      const repo = d.repo || d.repo_path || d.repoPath;
      const sha = String(d.merge_commit || d.mergeCommit || d.commit || '');
      if (!repo || !sha) continue;
      const registro = { repoStr: String(repo), sha, generatedBy: typeof d.generated_by === 'string' ? d.generated_by : null,
        archivo: f, remoto: typeof d.repo_remote === 'string' ? d.repo_remote : null };
      if (d.anulado) anulados.push(registro); else list.push(registro);
    }
  } catch { list = null; anulados = null; }
  memo.set(dir, list);
  anuladosMemo.set(dir, anulados);
  return list;
}
/** Los latidos anulados de `dir`, con la misma forma que `metricsIn`; null = carpeta ilegible. */
function anuladosIn(dir) {
  if (!anuladosMemo.has(dir)) metricsIn(dir);
  return anuladosMemo.get(dir);
}

// Una copia del repo (`<repo>--wt-X`, `--slot-N`, `--merge`) es el mismo repo: el latido corrido desde ella deja su ruta.
// Si la copia sigue en pie, el repo es el que dice git (su carpeta principal); un repo aparte con ese nombre no es el
// mismo. Si ya no está, o quedó como carpeta sin repo, vale el nombre sin el sufijo.
const SUFIJO_DE_COPIA = /--(merge|wt-[^\\/]*|slot-\d+)$/;
const identidadMemo = new Map();
function identidad(p) {
  const r = real(p);
  if (identidadMemo.has(r)) return identidadMemo.get(r);
  let id = r;
  const base = path.basename(r);
  if (SUFIJO_DE_COPIA.test(base)) {
    let comun = null;
    try {
      if (fs.existsSync(r)) {
        // String(): una carpeta que no es texto llega a git como palabra y falla; sin `-C`, git contestaría por la carpeta del proceso
        const salida = gitOrThrow(String(r), ['rev-parse', '--show-toplevel', '--git-common-dir'], { timeout: 5000 }).trim().split('\n');
        // sólo cuando la carpeta es la raíz de un repo: los restos de una copia adentro de otro repo le contestan con ese otro
        if (real(salida[0]) === r) comun = real(path.resolve(r, salida[1]));
      }
    } catch { comun = null; }
    if (comun) id = path.basename(comun) === '.git' ? path.dirname(comun) : r;
    else id = path.join(path.dirname(r), base.replace(SUFIJO_DE_COPIA, ''));
  }
  identidadMemo.set(r, id);
  return id;
}

// El remoto del repo como lo anota el latido (`host/ruta`, en minúsculas) y su nombre; null sin remoto legible.
const remotoMemo = new Map();
function remotoDe(repoPath) {
  const r = real(repoPath);
  if (remotoMemo.has(r)) return remotoMemo.get(r);
  let out = null;
  try {
    const id = require(path.join(__dirname, 'harness-repo.js')).resolverRemoto(r).id;
    if (id) out = { clave: claveDeRemoto(id), nombre: id.nombre };
  } catch { out = null; }
  remotoMemo.set(r, out);
  return out;
}
/** `host/ruta` en minúsculas: lo que anota el latido en `repo_remote` y lo que se compara. */
function claveDeRemoto(id) { return id && id.host && id.ruta ? `${id.host}/${id.ruta}`.toLowerCase() : null; }
const slug = (s) => String(s).replace(/[^A-Za-z0-9._-]+/g, '-');
// La ruta del latido ya no existe (el clon se borró): ¿es del repo por su remoto, o por el nombre de su archivo?
// Siete letras del commit no alcanzan sin la ruta: hace falta el commit entero.
function porRemotoDeUnClonBorrado(m, repoPath) {
  if (!/^[0-9a-f]{40}$/i.test(String(m.sha || '')) || fs.existsSync(m.repoStr)) return false;
  const remoto = remotoDe(repoPath);
  if (!remoto) return false;
  if (m.remoto) return String(m.remoto).toLowerCase() === remoto.clave;
  const resto = /^metrics-\d{4}-\d{2}-\d{2}-(.+)$/.exec(String(m.archivo || ''));
  return Boolean(resto && remoto.nombre && resto[1].startsWith(`${slug(remoto.nombre)}-`));
}

/** ¿El archivo `m` es del repo `repoPath`? */
function sameRepo(m, repoPath) {
  const repoReal = real(repoPath);
  if (path.isAbsolute(m.repoStr)) return real(m.repoStr) === repoReal || identidad(m.repoStr) === identidad(repoPath) || porRemotoDeUnClonBorrado(m, repoPath);
  // las dos con «/»: con `path.sep` un relativo escrito con «/» nunca matcheaba en Windows
  // la regla de rutas del pipeline, si está; sin ella, las barras se dan vuelta a mano (sólo si falta la pieza misma)
  let slashPath = (p) => String(p || '').split('\\').join('/');
  try { ({ slashPath } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'path-resolver.js'))); } catch (e) {
    if (!e || e.code !== 'MODULE_NOT_FOUND' || !String(e.message).split('\n')[0].includes('path-resolver.js')) throw e;
  }
  return slashPath(repoReal).endsWith('/' + slashPath(m.repoStr.replace(/[\\/]+$/, '')));
}
const sameSha = (a, b) => a.startsWith(b) || String(b).startsWith(a);

/** Los archivos de `dirs` que cubren el merge `sha` de `repoPath`. Un archivo `null` tira (como siempre). */
function coveringRecords({ repoPath, sha }, dirs) {
  const out = [];
  for (const dir of dirs) {
    const list = metricsIn(dir);
    if (!list) continue;
    for (const m of list) {
      if (m.roto) throw new TypeError(`metrics null en ${dir}`);
      if (sameRepo(m, repoPath) && sameSha(m.sha, String(sha))) out.push(m);
    }
  }
  return out;
}

const kindOf = (m) => (m.generatedBy === HEARTBEAT ? 'latido' : 'aprendizajes');

module.exports = { HEARTBEAT, real, claveDeRemoto, metricsIn, anuladosIn, sameRepo, sameSha, coveringRecords, kindOf };
