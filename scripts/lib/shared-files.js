'use strict';
/**
 * shared-files.js — dos trabajos vivos de esta máquina que declaran el mismo archivo: un renglón de aviso.
 *
 * POR QUÉ EXISTE. Dos corridas que tocan el mismo archivo chocan al entrar a main, no antes. El orden de los pedidos
 * que tocan lo mismo lo decide la coordinadora, y para decidirlo tiene que verlo antes de implementar. Esto cruza lo
 * que declara cada trabajo vivo y lo dice en un renglón; no frena ni ordena. Lo muestran `/wip`
 * (work-in-progress.js), el aviso de cada turno de la coordinadora (coordination.js, capNotice) y
 * `coordination.js status`.
 *
 * QUÉ DECLARA CADA TRABAJO. Sólo lo de esta máquina, con la sesión viva (`isLive`):
 *   · una corrida del pipeline sin terminar (`<estado>/active/<sid>.json`, con pasos pendientes): los archivos de su
 *     historia, `files_to_modify` y `files_to_create` del frontmatter, en lista con guiones o entre corchetes. Van
 *     relativos al repo de la historia (`repoPath`), con el nombre de ese repo adelante, o con el de un repo hermano
 *     (`FrontEnd/src/…`): si la ruta existe en el repo de la historia, es de él; si no, y la primera carpeta es un repo
 *     al lado, es de ése;
 *   · un arreglo rápido (`<estado>/adhoc/<sid>.json`): su lista cerrada, `allowedFiles`, en rutas absolutas.
 * Una misma sesión no choca consigo misma. No cuentan los archivos que casi todo trabajo toca (`EVERYBODY_TOUCHES`: la
 * lista de suites, el estado del sprint y `todo.md`): avisarlos sería ruido en cada renglón.
 *
 * EL MISMO ARCHIVO. Cada sesión trabaja en su propia copia del repo (un worktree), así que la ruta absoluta no sirve: se
 * compara por el repo principal (el de una copia sale de su `.git`, que apunta a la carpeta de git del principal, sin
 * lanzar git: esto corre en el aviso de cada turno) y la ruta dentro de él. La raíz pasa por realpath. En Windows y en
 * Mac no se distinguen mayúsculas; en Windows, tampoco las barras. Una ruta fuera de un repo se compara tal cual.
 *
 * QUÉ HAY: collect({ stateDir, isLive, labelOf }) → [{ sid, label, files: [{ key, shown }] }] ·
 * overlaps(works, { platform }) → [{ labels, files }] (un grupo por cada juego de trabajos) ·
 * overlapLines(works, { platform }) → renglones. Nunca tira: lo que no se puede leer no aporta nada.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const EVERYBODY_TOUCHES = /(^|[\\/])(suites\.json|sprint-status\.ya?ml|todo\.md)$/i;
const MAX_FILES_SHOWN = 3;

function readJson(file) {
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && typeof j === 'object' ? j : null; } catch (_) { return null; }
}
function jsonIn(dir) {
  try { return fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort().map((n) => ({ sid: n.slice(0, -5), file: path.join(dir, n) })); } catch (_) { return []; }
}
const exists = (p) => { try { fs.statSync(p); return true; } catch (_) { return false; } };

/** La raíz del repo principal de una carpeta con `.git`: la misma si es el principal; si es una copia, la del que la creó. */
function mainRootOf(root) {
  let main = root;
  try {
    const g = path.join(root, '.git');
    if (fs.statSync(g).isFile()) {
      const m = /^gitdir:[ \t]*(.+)$/m.exec(fs.readFileSync(g, 'utf8'));
      if (m) {
        const gitdir = path.resolve(root, m[1].trim());
        let common = gitdir;
        try { common = path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim()); } catch (_) { /* sin commondir: es la suya */ }
        if (path.basename(common) === '.git') main = path.dirname(common);
      }
    }
  } catch (_) { /* sin .git legible: la carpeta misma */ }
  try { return fs.realpathSync.native(main); } catch (_) { return main; }
}

/** `{ root, main }` del repo que contiene una carpeta (la más cercana con `.git`), o null. `cache`: por carpeta. */
function repoOf(dir, cache) {
  const seen = [];
  let found = null;
  for (let d = dir; ; d = path.dirname(d)) {
    if (cache.has(d)) { found = cache.get(d); break; }
    seen.push(d);
    if (exists(path.join(d, '.git'))) { found = { root: d, main: mainRootOf(d) }; break; }
    if (path.dirname(d) === d) break;
  }
  for (const d of seen) cache.set(d, found);
  return found;
}

/** La clave y cómo se muestra un archivo: `<repo principal>/<ruta>`, o la ruta tal cual si no está en un repo. */
function fileOf(file, cache, home) {
  const abs = String(file);
  const r = path.isAbsolute(abs) ? repoOf(path.dirname(abs), cache) : null;
  if (!r) return { key: abs, shown: home && abs.startsWith(home) ? `~${abs.slice(home.length)}` : abs };
  const rel = path.relative(r.root, abs).split(path.sep).join('/');
  return { key: `${r.main}/${rel}`, shown: `${path.basename(r.main)}/${rel}` };
}

/** Un ítem de la lista de una historia: sin comillas ni nota al lado; null si no es la ruta de un archivo. */
function cleanItem(item) {
  let v = String(item).trim();
  const q = v.match(/^(["'])(.*?)\1/);
  v = q ? q[2] : v.replace(/\s+#.*$/, '');
  // una nota al lado de la ruta («src/a.js — el arreglo»): se corta ahí. Un espacio solo es parte del nombre
  v = v.split(/\s+[—–-]\s+|\s+\(|\s{2,}/)[0].trim().replace(/[,;]+$/, '');
  // comodín es `*` o `?`, y `<…>` un marcador de plantilla; corchetes, llaves y paréntesis son nombres de verdad
  if (!v || /[*?]/.test(v) || v.startsWith('<') || path.isAbsolute(v) || v.startsWith('~') || v.split(/[\\/]/).includes('..')) return null;
  return v;
}

/** Los ítems de `files_to_modify` y `files_to_create` de una historia, en lista con guiones o entre corchetes. */
function declaredItems(text) {
  const items = [];
  try { items.push(...require('./similar-stories.js').rasgos(text).archivos); } catch (_) { /* sin frontmatter legible */ }
  const limpio = String(text).replace(/\r/g, '');
  const fin = limpio.startsWith('---') ? limpio.indexOf('\n---', 3) : -1;
  const fm = fin === -1 ? '' : limpio.slice(3, fin);
  for (const m of fm.matchAll(/^files_to_(?:modify|create):[ \t]*\[([^\]\n]*)\][ \t]*(?:#.*)?$/gm)) items.push(...m[1].split(','));
  return items;
}

/** Los repos al lado del principal (carpetas con `.git`), sin él; una vez por llamada. */
function siblingsOf(main, cache) {
  const k = `siblings:${main}`;
  if (!cache.has(k)) {
    let names = [];
    try { names = fs.readdirSync(path.dirname(main)); } catch (_) { names = []; }
    cache.set(k, names.map((n) => path.join(path.dirname(main), n)).filter((d) => d !== main && exists(path.join(d, '.git'))));
  }
  return cache.get(k);
}

/** Los archivos que declara una historia, en rutas absolutas dentro de la copia del repo donde trabaja la corrida. */
function storyFiles(storyPath, repoPath, cache = new Map()) {
  if (typeof storyPath !== 'string' || typeof repoPath !== 'string' || !storyPath || !repoPath) return [];
  let text;
  try { text = fs.readFileSync(storyPath, 'utf8'); } catch (_) { return []; }
  const r = repoOf(repoPath, cache);
  const main = r ? r.main : repoPath;
  const names = new Set([path.basename(repoPath), path.basename(main)]);
  const out = [];
  for (const raw of declaredItems(text)) {
    const rel = cleanItem(raw);
    if (!rel) continue;
    const parts = rel.split(/[\\/]/);
    // con el nombre del propio repo adelante (el principal o el de la copia): es de la copia donde trabaja la corrida
    if (parts.length > 1 && names.has(parts[0])) { out.push(path.join(repoPath, ...parts.slice(1))); continue; }
    const own = path.join(repoPath, ...parts);
    // si existe en el repo de la historia, es de él; si no, y la primera carpeta es un repo al lado del principal, de ése
    const sibling = parts.length > 1 ? path.join(path.dirname(main), parts[0]) : null;
    if (exists(own)) { out.push(own); continue; }
    if (sibling && exists(path.join(sibling, '.git'))) { out.push(path.join(sibling, ...parts.slice(1))); continue; }
    // sin prefijo, y existe en un solo repo hermano (como la acepta el lint de las historias): de ése
    const inSiblings = siblingsOf(main, cache).map((d) => path.join(d, ...parts)).filter(exists);
    out.push(inSiblings.length === 1 ? inSiblings[0] : own);
  }
  return out;
}

/** Lo que declara cada trabajo vivo de esta máquina, una entrada por sesión. */
function collect({ stateDir, isLive, labelOf = (sid) => sid, home = os.homedir() }) {
  const cache = new Map();
  const bySid = new Map();
  const add = (sid, files) => {
    if (!bySid.has(sid)) bySid.set(sid, { sid, label: labelOf(sid), files: [] });
    for (const f of files) if (typeof f === 'string' && f && !EVERYBODY_TOUCHES.test(f)) bySid.get(sid).files.push(fileOf(f, cache, home));
  };
  for (const { sid, file } of jsonIn(path.join(stateDir, 'active'))) {
    try {
      const m = readJson(file);
      const id = m && String(m.sessionId || sid);
      // una corrida terminada (sin pasos pendientes) ya no declara nada
      if (!m || !isLive(id) || (Array.isArray(m.stepsPending) && m.stepsPending.length === 0)) continue;
      add(id, storyFiles(m.storyPath, m.repoPath, cache));
    } catch (_) { /* un marcador raro no apaga a los demás */ }
  }
  for (const { sid, file } of jsonIn(path.join(stateDir, 'adhoc'))) {
    try {
      if (!isLive(sid)) continue;
      const a = readJson(file);
      if (a && Array.isArray(a.allowedFiles)) add(sid, a.allowedFiles);
    } catch (_) { /* un arreglo rápido raro no apaga a los demás */ }
  }
  return [...bySid.values()].filter((w) => w.files.length);
}

/** La clave para comparar: sin distinguir mayúsculas en Windows y Mac; en Windows, tampoco las barras. */
function keyOf(k, platform) {
  const s = platform === 'win32' ? String(k).replace(/\\/g, '/') : String(k);
  return platform === 'win32' || platform === 'darwin' ? s.toLowerCase() : s;
}

/** Los archivos que declaran dos o más trabajos, agrupados por el juego de trabajos que los declara. */
function overlaps(works, { platform = process.platform } = {}) {
  const byFile = new Map();
  works.forEach((w, i) => {
    for (const f of w.files) {
      const k = keyOf(f.key, platform);
      if (!byFile.has(k)) byFile.set(k, { shown: f.shown, who: new Set() });
      byFile.get(k).who.add(i);
    }
  });
  const groups = new Map();
  for (const { shown, who } of byFile.values()) {
    if (who.size < 2) continue;
    const ids = [...who].sort((a, b) => a - b);
    const g = ids.join(',');
    if (!groups.has(g)) groups.set(g, { labels: ids.map((i) => works[i].label), files: [] });
    groups.get(g).files.push(shown);
  }
  return [...groups.values()].map((g) => ({ ...g, files: [...new Set(g.files)].sort() }));
}

const joinNames = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);

/** Los renglones del aviso, uno por cada juego de trabajos que comparte archivos; [] sin choques. */
function overlapLines(works, { platform = process.platform } = {}) {
  return overlaps(works, { platform }).map(({ labels, files }) => {
    const list = files.slice(0, MAX_FILES_SHOWN).join(', ');
    const more = files.length > MAX_FILES_SHOWN ? ` y ${files.length - MAX_FILES_SHOWN} más` : '';
    return `Mismo archivo: ${joinNames(labels)} declaran ${list}${more}. Sólo un aviso, no frena: el orden lo decide la coordinadora.`;
  });
}

module.exports = { collect, overlaps, overlapLines, storyFiles, EVERYBODY_TOUCHES };
