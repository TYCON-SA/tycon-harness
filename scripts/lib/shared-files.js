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
 *     al lado, es de ése; un archivo a modificar sin prefijo que existe en un solo repo hermano (un principal, no una
 *     copia), de ése. Un archivo a crear es del propio;
 *   · un arreglo rápido (`<estado>/adhoc/<sid>.json`): su lista cerrada, `allowedFiles`, en rutas absolutas.
 * Una misma sesión no choca consigo misma. No cuentan los archivos que casi todo trabajo toca (`EVERYBODY_TOUCHES`: la
 * lista de suites, el estado del sprint y `todo.md`): avisarlos sería ruido en cada renglón.
 *
 * EL MISMO ARCHIVO. Cada sesión trabaja en su propia copia del repo (un worktree), así que la ruta absoluta no sirve: se
 * compara por el repo principal (el de una copia sale de su `.git`, que apunta a la carpeta de git del principal, sin
 * lanzar git: esto corre en el aviso de cada turno) y la ruta dentro de él. Un principal «bare» (`Repo.git`) es esa
 * carpeta; el archivo de un submódulo cuenta como del repo de arriba. La raíz pasa por realpath. En Windows y en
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

/** Lo que dice el archivo `.git` de una copia: la carpeta de git a la que apunta, o null si no es un archivo así. */
function gitdirOf(root) {
  try {
    const g = path.join(root, '.git');
    if (!fs.statSync(g).isFile()) return null;
    const m = /^gitdir:[ \t]*(.+)$/m.exec(fs.readFileSync(g, 'utf8'));
    return m ? path.resolve(root, m[1].trim()) : null;
  } catch (_) { return null; }
}

/**
 * La identidad del repo de una carpeta con `.git`: su carpeta común de git. De un principal, la raíz; de una copia, la
 * del principal (por su `commondir` o, sin él, por la forma `<raíz>/.git/worktrees/<n>` de su `gitdir`); de un principal
 * «bare» (`Repo.git`), esa carpeta misma. Con realpath: un enlace no separa el mismo repo.
 */
function mainRootOf(root) {
  let main = root;
  const gitdir = gitdirOf(root);
  if (gitdir) {
    let common = null;
    try { common = path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim()); } catch (_) { common = null; }
    if (!common) { const m = /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+[\\/]?$/.exec(gitdir); common = m ? path.join(m[1], '.git') : gitdir; }
    main = path.basename(common) === '.git' ? path.dirname(common) : common;
  }
  try { return fs.realpathSync.native(main); } catch (_) { return main; }
}

/**
 * `{ root, main }` del repo que contiene una carpeta (la más cercana con `.git`), o null. Un submódulo (su `.git` apunta a
 * una carpeta `modules/` del repo de arriba) no corta: su archivo es del repo de arriba, así coincide entre el principal
 * y una copia. `cache`: por carpeta.
 */
function repoOf(dir, cache) {
  const seen = [];
  let found = null;
  for (let d = dir; ; d = path.dirname(d)) {
    if (cache.has(d)) { found = cache.get(d); break; }
    seen.push(d);
    if (exists(path.join(d, '.git'))) {
      const gitdir = gitdirOf(d);
      if (!(gitdir && /[\\/]modules[\\/]/.test(gitdir))) { found = { root: d, main: mainRootOf(d) }; break; }
    }
    if (path.dirname(d) === d) break;
  }
  for (const d of seen) cache.set(d, found);
  return found;
}

/** El nombre de un repo para mostrar: el de su carpeta, sin el `.git` de un principal «bare». */
const repoName = (main) => path.basename(main).replace(/\.git$/i, '');

/** La clave y cómo se muestra un archivo: `<repo principal>/<ruta>`, o la ruta tal cual si no está en un repo. */
function fileOf(file, cache, home) {
  const abs = String(file);
  const r = path.isAbsolute(abs) ? repoOf(path.dirname(abs), cache) : null;
  if (!r) return { key: abs, shown: home && abs.startsWith(home) ? `~${abs.slice(home.length)}` : abs };
  const rel = path.relative(r.root, abs).split(path.sep).join('/');
  return { key: `${r.main}/${rel}`, shown: `${repoName(r.main)}/${rel}` };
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

/** Los ítems de una lista del frontmatter (`clave:`), con guiones o entre corchetes; los comentarios no la cortan. */
function listOf(fm, key) {
  const lines = fm.split('\n');
  const i = lines.findIndex((l) => new RegExp(`^${key}:`).test(l));
  if (i === -1) return [];
  const inline = /^[^:]+:[ \t]*\[([^\]]*)\][ \t]*(?:#.*)?$/.exec(lines[i]);
  if (inline) return inline[1].split(',');
  const out = [];
  for (let k = i + 1; k < lines.length; k++) {
    const l = lines[k];
    if (/^\s*(#.*)?$/.test(l)) continue;
    const m = /^\s+-\s+(.*)$/.exec(l);
    if (!m) break;
    out.push(m[1]);
  }
  return out;
}

/**
 * Los ítems que declara una historia: `{ item, create }`. `files_to_modify` y `files_to_create`, más lo que lee `rasgos`
 * (similar-stories.js) con otra forma, como para modificar.
 */
function declaredItems(text) {
  const limpio = String(text).replace(new RegExp(`^${String.fromCharCode(0xfeff)}`), '').replace(/\r/g, '');
  const fin = limpio.startsWith('---') ? limpio.indexOf('\n---', 3) : -1;
  const fm = fin === -1 ? '' : limpio.slice(3, fin);
  const out = [
    ...listOf(fm, 'files_to_modify').map((item) => ({ item, create: false })),
    ...listOf(fm, 'files_to_create').map((item) => ({ item, create: true })),
  ];
  const seen = new Set(out.map((x) => cleanItem(x.item)));
  try {
    for (const item of require('./similar-stories.js').rasgos(text).archivos) if (!seen.has(cleanItem(item))) out.push({ item, create: false });
  } catch (_) { /* sin frontmatter legible */ }
  return out;
}

/** Los repos principales al lado del principal (su `.git` es una carpeta: una copia no es otro repo), sin él. */
function siblingsOf(main, cache) {
  const k = `siblings:${main}`;
  if (!cache.has(k)) {
    let names = [];
    try { names = fs.readdirSync(path.dirname(main)); } catch (_) { names = []; }
    const isMainRepo = (d) => { try { return fs.statSync(path.join(d, '.git')).isDirectory(); } catch (_) { return false; } };
    cache.set(k, names.map((n) => path.join(path.dirname(main), n)).filter((d) => d !== main && isMainRepo(d)));
  }
  return cache.get(k);
}

/**
 * Los archivos que declara una historia, en rutas absolutas dentro de la copia del repo donde trabaja la corrida. Una
 * ruta que existe en el repo es de él. Si no: con el nombre del propio repo adelante (y sin una carpeta así en el repo),
 * del propio; con el de un repo al lado, de ése; un archivo a modificar que existe en un solo repo hermano, de ése. Lo
 * demás (un archivo a crear, sobre todo) es del propio.
 */
function storyFiles(storyPath, repoPath, cache = new Map()) {
  if (typeof storyPath !== 'string' || typeof repoPath !== 'string' || !storyPath || !repoPath) return [];
  let text;
  try { text = fs.readFileSync(storyPath, 'utf8'); } catch (_) { return []; }
  const r = repoOf(repoPath, cache);
  const main = r ? r.main : repoPath;
  const names = new Set([path.basename(repoPath), repoName(main)]);
  const out = [];
  for (const { item, create } of declaredItems(text)) {
    const rel = cleanItem(item);
    if (!rel) continue;
    const parts = rel.split(/[\\/]/);
    const own = path.join(repoPath, ...parts);
    if (exists(own)) { out.push(own); continue; }
    if (parts.length > 1 && names.has(parts[0]) && !exists(path.join(repoPath, parts[0]))) { out.push(path.join(repoPath, ...parts.slice(1))); continue; }
    const sibling = parts.length > 1 ? path.join(path.dirname(main), parts[0]) : null;
    if (sibling && exists(path.join(sibling, '.git'))) { out.push(path.join(sibling, ...parts.slice(1))); continue; }
    const inSiblings = create ? [] : siblingsOf(main, cache).map((d) => path.join(d, ...parts)).filter(exists);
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
  // los carriles de todas las sesiones (una sesión puede llevar dos, uno por copia: los dos declaran por ella)
  let carriles = [];
  try { carriles = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-gate-io.js')).todosLosCarriles(stateDir).carriles; } catch (_) { /* sin carriles legibles no aporta nada */ }
  for (const { sesion, carril: a } of carriles) {
    try {
      if (!isLive(sesion)) continue;
      if (a && Array.isArray(a.allowedFiles)) add(sesion, a.allowedFiles);
    } catch (_) { /* un arreglo rápido raro no apaga a los demás */ }
  }
  return [...bySid.values()].filter((w) => w.files.length);
}

// La regla de rutas del pipeline, si está: esta biblioteca viaja sin la skill, y sin ella la clave es la de main. Sólo la
// pieza que falta lleva a eso: un módulo que falta adentro de ella, u otra falla, sigue saliendo.
function reglaDeRutas() {
  try { return require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'path-resolver.js')); } catch (e) {
    if (!e || e.code !== 'MODULE_NOT_FOUND' || !String(e.message).split('\n')[0].includes('path-resolver.js')) throw e;
    return null;
  }
}
/** La clave para comparar (`pathKey`): sin distinguir mayúsculas en Windows y Mac; en Windows, ninguna de sus tres formas. */
function keyOf(k, platform) {
  const r = reglaDeRutas();
  if (r) return r.pathKey(k, platform);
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
