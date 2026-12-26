'use strict';
// layer.js — lo que quedó en una máquina de la capa interna, que ya no existe.
//
// La capa interna era lo que una máquina del equipo apilaba encima de la copia pública, desde un clon del repo interno.
// El arnés no clasifica lo que publica un commit interno, y sin eso no hay forma de saber qué apilar. Una máquina que la
// tenía registrada la olvida en el primer comando que escribe (`forgetLayer` de harness.js: update, startup, install,
// rollback), sin borrar nada. Quedan en el disco lo que la capa puso en el árbol, su manifiesto (`layer.json`, con el
// sha256 de cada archivo) y el bloque `# tycon-layer` de `.git/info/exclude`. Este módulo sólo los LEE:
//   · `leftovers`: los archivos del manifiesto que siguen como los dejó la capa. `doctor` los nombra; update y rollback
//     devuelven los pisados al público antes de mover el árbol, porque son contenido del mecanismo y no de la persona;
//   · `editedAdds`: los agregados que la persona editó y que la versión a la que se va empieza a seguir. El reset los
//     pisaría sin avisar, porque git trata lo excluido como descartable;
//   · `isSafeLayerPath`: una ruta que llega de un archivo nunca sale del árbol (la usa también team.js).
// Nada de acá escribe.
//
// 🔴 `fixtures/harness-tree-writers.json`, de las pruebas, no lo lee este archivo y no se puede borrar: una máquina con la
// capa registrada y otra versión instalada se actualiza con el programa de ESA versión, que lo lee del árbol ya
// actualizado para apilar. Sin él, esa actualización se deshace y la máquina queda trabada.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const GIT_MAX_BUFFER = 1024 * 1024 * 1024;

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
/** ¿Ese contenido es el del blob? (sha1, o sha256 en un repo con ese formato: lo dice el largo del id) */
const isBlob = (buf, id) => crypto.createHash(id.length === 64 ? 'sha256' : 'sha1')
  .update(Buffer.concat([Buffer.from(`blob ${buf.length}\0`), buf])).digest('hex') === id;

function gitEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('GIT_')) env[k] = v;
  return Object.assign(env, { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', LC_ALL: 'C' });   // sin login invisible
}

/** Los archivos que sigue un commit del árbol: Map ruta → id del blob. Tira si git falla. */
function readTree(dir, commit) {
  const r = spawnSync('git', ['-c', 'core.quotePath=false', '-C', dir, 'ls-tree', '-r', '-z', '--full-tree', commit],
    { windowsHide: true, env: gitEnv(), maxBuffer: GIT_MAX_BUFFER, encoding: 'utf8' });
  if (r.error) throw new Error(`no pude correr git en ${dir} (${r.error.code || r.error.message})`);
  if (r.status !== 0) throw new Error(`no pude leer el commit ${commit.slice(0, 7)} del árbol: ${String(r.stderr || '').trim().split('\n')[0]}`);
  const out = new Map();
  for (const line of r.stdout.split('\0')) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    out.set(line.slice(tab + 1), line.slice(0, tab).split(' ')[2]);
  }
  return out;
}

/**
 * ¿Es una ruta que no sale del árbol? Las rutas de git usan siempre «/»: una «\» o un «:» (una unidad de Windows, «C:x»)
 * no son de git y en Windows sacarían la lectura del árbol; «..», «.» y un tramo vacío tampoco; «.git» se compara sin
 * mayúsculas porque en Windows es la misma carpeta; una absoluta, nunca.
 */
function isSafeLayerPath(p) {
  if (typeof p !== 'string' || !p) return false;
  if (path.isAbsolute(p) || path.posix.isAbsolute(p) || path.win32.isAbsolute(p) || /[\\:]/.test(p)) return false;
  return !p.split('/').some((x) => x === '..' || x === '.' || x === '' || x.toLowerCase() === '.git');
}

/**
 * El manifiesto que dejó la capa: `{ ok, files, problem }`. Que no esté es `files: null` (la máquina nunca la tuvo);
 * cualquier otra cosa —JSON roto, sin «files», una ruta que sale del árbol— es un problema que se dice, nunca «no hay».
 */
function readManifest(file) {
  const broken = (why) => ({ ok: false, files: null, problem: `el manifiesto de la capa interna no se puede leer: ${file} (${why})` });
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    return e.code === 'ENOENT' ? { ok: true, files: null, problem: null } : broken(e.code || e.message);
  }
  let data;
  try { data = JSON.parse(text); } catch (e) { return broken(e.message); }
  if (!data || !Array.isArray(data.files)) return broken('no trae «files»');
  const bad = data.files.find((f) => !isSafeLayerPath(f && f.path));
  if (bad !== undefined) return broken(`trae una ruta que sale del árbol: ${JSON.stringify(bad && bad.path !== undefined ? bad.path : bad)}`);
  return { ok: true, files: data.files.filter((f) => f.kind === 'add' || f.kind === 'overwrite'), problem: null };
}

/** El contenido de un archivo del árbol; `null` si no está; `undefined` si no es un archivo común. */
function contentOf(tree, rel) {
  const file = path.join(tree, ...rel.split('/'));
  try {
    return fs.lstatSync(file).isFile() ? fs.readFileSync(file) : undefined;
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
    throw e;
  }
}

/**
 * Lo que la capa dejó en el árbol y sigue como lo dejó: `{ adds, overwrites }`, dos listas de rutas. No cuentan lo que la
 * persona editó, lo que no está, ni lo que el commit instalado ya sigue con ese mismo contenido (es del público).
 * Tira si no se pudo leer el árbol.
 */
function leftovers(tree, files) {
  const out = { adds: [], overwrites: [] };
  if (!files || !files.length) return out;
  const published = readTree(tree, 'HEAD');
  for (const f of files) {
    const buf = contentOf(tree, f.path);
    if (!buf || sha256(buf) !== f.sha256) continue;
    const blob = published.get(f.path);
    if (blob && isBlob(buf, blob)) continue;
    // un pisado que el commit instalado ya no sigue no tiene a qué volver: queda como un agregado
    (f.kind === 'add' || !blob ? out.adds : out.overwrites).push(f.path);
  }
  out.adds.sort(); out.overwrites.sort();
  return out;
}

/**
 * Los agregados de la capa que la persona editó y que `commit` SIGUE: ir a ese commit los pisaría sin avisar. Uno que el
 * commit instalado ya sigue no cuenta (dejó de ser de la capa: git lo cuida solo), ni uno que ya tiene el contenido de
 * `commit`. Tira si no se pudo leer el árbol.
 */
function editedAdds(tree, files, commit) {
  const adds = (files || []).filter((f) => f.kind === 'add');
  if (!adds.length) return [];
  const now = readTree(tree, 'HEAD');
  const next = readTree(tree, commit);
  return adds.filter((f) => {
    const blob = next.get(f.path);
    if (!blob || now.has(f.path)) return false;
    const buf = contentOf(tree, f.path);
    if (buf === null) return false;                     // no está: no hay nada que perder
    return buf === undefined || (sha256(buf) !== f.sha256 && !isBlob(buf, blob));
  }).map((f) => f.path).sort();
}

module.exports = { isSafeLayerPath, readManifest, leftovers, editedAdds };
