'use strict';
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * shared-files.js — dos trabajos vivos que declaran el mismo archivo: un renglón de aviso. Los de esta máquina, los de
 * la otra (por el sitio) y las ramas empujadas que todavía no entraron a main.
 *
 * POR QUÉ EXISTE. Dos corridas que tocan el mismo archivo chocan al entrar a main, no antes. El orden de los pedidos
 * que tocan lo mismo lo decide la coordinadora, y para decidirlo tiene que verlo antes de implementar. Esto cruza lo
 * que declara cada trabajo vivo y lo dice en un renglón; no frena ni ordena. Lo muestran `/wip`
 * (work-in-progress.js), el aviso de cada turno de la coordinadora (coordination.js, capNotice),
 * `coordination.js status` y `marker.js adhoc set` (marker-adhoc.js), antes de la firma de la lista.
 *
 * QUÉ DECLARA CADA TRABAJO DE ESTA MÁQUINA. Con la sesión viva (`isLive`):
 *   · una corrida del pipeline sin terminar (`<estado>/active/<sid>.json`, con pasos pendientes): los archivos de su
 *     historia, `files_to_modify` y `files_to_create` del frontmatter, en lista con guiones o entre corchetes. Van
 *     relativos al repo de la historia (`repoPath`), con el nombre de ese repo adelante, o con el de un repo hermano
 *     (`FrontEnd/src/…`): si la ruta existe en el repo de la historia, es de él; si no, y la primera carpeta es un repo
 *     al lado, es de ése; un archivo a modificar sin prefijo que existe en un solo repo hermano (un principal, no una
 *     copia), de ése. Un archivo a crear es del propio;
 *   · un arreglo rápido (`<estado>/adhoc/<sid>.json`): su lista cerrada, `allowedFiles`, en rutas absolutas.
 * Una misma sesión no choca consigo misma. No cuentan los archivos que casi todo trabajo toca (`EVERYBODY_TOUCHES`: la
 * lista de suites, el estado del sprint, `todo.md`, los archivos de línea de base y el censo de crecimiento): avisarlos
 * sería ruido en cada renglón.
 *
 * LO DE AFUERA (T-2097). El 22/12 las dos máquinas arreglaron lo mismo dos veces: lo de la otra no se veía, y una rama
 * sin pedido tampoco. Por eso `collect` suma, con la marca `cross`:
 *   · la otra máquina: la foto de la oficina lleva `archivos` (`forPhoto`: el nombre de la sesión y las rutas dentro del
 *     repo, `<repo>/<ruta>`; nada de la carpeta personal ni de fuera de un repo). El sitio las guarda en memoria con la
 *     foto, y a otra máquina se las da por el pedido firmado del tablero (`{ comando: 'archivos' }`, server.js). Lo
 *     leído queda en `<estado>/coordination/archivos-otras.json`: el renglón de la coordinadora lo lee de ahí (15 min
 *     como mucho) y lo renueva de fondo cada 5 min, sin salir a la red en el turno. Sin `site.url` o sin la clave de la
 *     máquina aprobada no hay otra máquina que mirar: callado. Con el sitio caído, el camino corto dice «no pude mirar
 *     la otra máquina» y sigue;
 *   · las ramas `origin/wt/*` que no entraron a main, con un commit de los últimos 7 días, de los repos que nombran los
 *     trabajos de esta máquina: sus archivos son `git diff` contra `origin/main` (tres puntos), guardados por la punta
 *     de la rama en `<estado>/coordination/archivos-ramas.json`. Una rama cuya punta ya está en la copia de un trabajo
 *     vivo es la de ese trabajo: no cuenta. Las ramas que lee son las ya traídas; el camino corto las trae antes, con un
 *     tope de tiempo, y si no puede lo dice y sigue con las que había.
 * Lo de afuera se compara por `<repo>/<ruta>` (las otras máquinas no comparten carpetas) y sólo se avisa junto a un
 * trabajo de esta máquina: dos ramas que tocan lo mismo no son asunto de nadie acá.
 *
 * EL MISMO ARCHIVO. Cada sesión trabaja en su propia copia del repo (un worktree), así que la ruta absoluta no sirve: se
 * compara por el repo principal (el de una copia sale de su `.git`, que apunta a la carpeta de git del principal, sin
 * lanzar git: esto corre en el aviso de cada turno) y la ruta dentro de él. Un principal «bare» (`Repo.git`) es esa
 * carpeta; el archivo de un submódulo cuenta como del repo de arriba. La raíz pasa por realpath. En Windows y en
 * Mac no se distinguen mayúsculas; en Windows, tampoco las barras. Una ruta fuera de un repo se compara tal cual.
 *
 * QUÉ HAY: collect({ stateDir, isLive, labelOf, others }) → [{ sid, label, cross?, files: [{ key, shown }] }] ·
 * overlaps(works, { platform }) → [{ labels, files }] (un grupo por cada juego de trabajos) ·
 * overlapLines(works, { platform }) → renglones · forPhoto(works) → lo que viaja en la foto ·
 * listNotice(files, { stateDir, session }) → los renglones del camino corto. Nunca tira: lo que no se puede leer no
 * aporta nada. Como programa, `node shared-files.js refresh-others <estado>` renueva lo leído del sitio.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const { spawn, spawnSync } = require('child_process');

// las listas que casi todo pedido toca: la de suites, el estado del sprint, `todo.md`, las líneas de base de los
// controles (`*-baseline.json`, `baseline.json`) y el censo de crecimiento
const EVERYBODY_TOUCHES = /(^|[\\/])(suites\.json|sprint-status\.ya?ml|todo\.md|[^\\/]*baseline[^\\/]*\.json|growth-census\.json)$/i;
const MAX_FILES_SHOWN = 3;
// las ramas que se nombran en un renglón: las demás, «y N más»
const MAX_BRANCHES_SHOWN = 3;
// lo que viaja en la foto: el sitio lo reparte a las otras máquinas en cada pedido
const MAX_PHOTO_FILES = 200;
const OTHERS_FRESH_MS = 15 * 60 * 1000;
const OTHERS_RENEW_MS = 5 * 60 * 1000;
// entre dos renovaciones de fondo: el aviso de cada turno no lanza una por turno
const OTHERS_TRY_MS = 60 * 1000;
const SITE_ASK_MS = 4000;
const BRANCH_OLD_MS = 7 * 24 * 3600 * 1000;
const FETCH_MS = 15000;
const GIT_MS = 5000;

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
  // `main` y `root` no se enumeran: sirven para buscar las ramas del repo y la punta de la copia, y no viajan
  return Object.defineProperties({ key: `${r.main}/${rel}`, shown: `${repoName(r.main)}/${rel}` }, { main: { value: r.main }, root: { value: r.root } });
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

/**
 * Lo que declara cada trabajo vivo de esta máquina, una entrada por sesión, y después lo de afuera (`cross`): la otra
 * máquina, de lo último leído del sitio, y las ramas empujadas sin entrar a main. `others: false` deja sólo lo de esta
 * máquina (la foto de la oficina no manda lo que leyó de otras). `extra`: trabajos que no están en disco todavía (la
 * lista que se está pidiendo en el camino corto), que cuentan como de esta máquina.
 */
function collect({ stateDir, isLive, labelOf = (sid) => sid, home = os.homedir(), others = true, extra = [], now = Date.now() }) {
  const local = localWorks({ stateDir, isLive, labelOf, home });
  const works = [...local, ...extra.filter((w) => w && w.files && w.files.length)];
  if (!others || !works.length) return works;
  const out = [...works];
  try { out.push(...othersFromCache(stateDir, { now })); } catch (_) { /* sin lo leído del sitio, sólo lo de acá */ }
  try { out.push(...branchWorks(works, { stateDir, now }).works); } catch (_) { /* sin las ramas, sólo lo de acá */ }
  try { renewOthersInBackground(stateDir, { now }); } catch (_) { /* la próxima vuelta lo intenta */ }
  return out;
}

function localWorks({ stateDir, isLive, labelOf, home }) {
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

/**
 * Los archivos que declaran dos o más trabajos, agrupados por el juego de trabajos que los declara (`ids`: sus índices
 * en `works`). Lo de esta máquina se compara por su clave (repo principal y ruta); lo de afuera (`cross`), por
 * `<repo>/<ruta>`, y sólo junto a un trabajo de esta máquina: dos de acá ya se compararon por su clave.
 */
function overlaps(works, { platform = process.platform } = {}) {
  const withCross = works.some((w) => w.cross);
  const byFile = new Map();
  const note = (k, shown, i) => {
    if (!byFile.has(k)) byFile.set(k, { shown, who: new Set() });
    byFile.get(k).who.add(i);
  };
  works.forEach((w, i) => {
    for (const f of w.files) {
      if (w.cross) { note(`afuera:${keyOf(f.shown, platform)}`, f.shown, i); continue; }
      note(keyOf(f.key, platform), f.shown, i);
      if (withCross && f.main) note(`afuera:${keyOf(f.shown, platform)}`, f.shown, i);
    }
  });
  const groups = new Map();
  for (const [k, { shown, who }] of byFile) {
    if (who.size < 2) continue;
    const ids = [...who].sort((a, b) => a - b);
    if (k.startsWith('afuera:') && !(ids.some((i) => works[i].cross) && ids.some((i) => !works[i].cross))) continue;
    const g = ids.join(',');
    if (!groups.has(g)) groups.set(g, { ids, labels: ids.map((i) => works[i].label), files: [] });
    groups.get(g).files.push(shown);
  }
  return [...groups.values()].map((g) => ({ ...g, files: [...new Set(g.files)].sort() }));
}

const joinNames = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);
const firstOf = (xs, max) => `${xs.slice(0, max).join(', ')}${xs.length > max ? ` y ${xs.length - max} más` : ''}`;
const END = 'Sólo un aviso, no frena: el orden lo decide la coordinadora.';

/**
 * Los renglones del aviso, uno por cada juego de trabajos que comparte archivos; [] sin choques. Las ramas empujadas van
 * juntas en el renglón de los trabajos con que chocan: una por renglón llenaría el aviso. `onlyWith`: sólo los grupos
 * que incluyen ese trabajo (el camino corto avisa lo de su lista, no lo de los demás).
 */
function overlapLines(works, { platform = process.platform, onlyWith = null } = {}) {
  const byWorks = new Map();
  const must = onlyWith ? works.indexOf(onlyWith) : -1;
  for (const g of overlaps(works, { platform })) {
    if (onlyWith && !g.ids.includes(must)) continue;
    const rest = g.ids.filter((i) => !works[i].branch);
    const k = rest.join(',');
    if (!byWorks.has(k)) byWorks.set(k, { labels: rest.map((i) => works[i].label), files: new Set(), branches: new Set(), branchFiles: new Set() });
    const e = byWorks.get(k);
    const branches = g.ids.filter((i) => works[i].branch);
    if (!branches.length) { for (const f of g.files) e.files.add(f); continue; }
    for (const i of branches) e.branches.add(works[i].branch);
    for (const f of g.files) e.branchFiles.add(f);
  }
  const lines = [];
  for (const e of byWorks.values()) {
    const names = [...e.branches].sort();
    const one = names.length === 1;
    const which = one ? `la rama ${names[0]} (empujada, sin entrar a main)` : `las ramas ${firstOf(names, MAX_BRANCHES_SHOWN)} (empujadas, sin entrar a main)`;
    const branchFiles = firstOf([...e.branchFiles].sort(), MAX_FILES_SHOWN);
    if (!e.files.size) { lines.push(`Mismo archivo: ${joinNames([...e.labels, which])} declaran ${branchFiles}. ${END}`); continue; }
    const also = names.length ? ` También ${which} ${one ? 'toca' : 'tocan'} ${branchFiles}.` : '';
    lines.push(`Mismo archivo: ${joinNames(e.labels)} declaran ${firstOf([...e.files].sort(), MAX_FILES_SHOWN)}.${also} ${END}`);
  }
  return lines;
}

// ── Lo que viaja en la foto ───────────────────────────────────────────────────────────────────────────────────────────

/**
 * Lo que declara cada trabajo de esta máquina, para la foto de la oficina: `[{ sesion, archivos }]`, con el nombre de la
 * sesión y las rutas `<repo>/<ruta>`. Un archivo fuera de un repo no viaja (su ruta diría la carpeta personal), ni lo de
 * afuera. A lo sumo MAX_PHOTO_FILES rutas en total.
 */
function forPhoto(works) {
  const out = [];
  let left = MAX_PHOTO_FILES;
  for (const w of works || []) {
    if (!w || w.cross || left <= 0) continue;
    const archivos = [...new Set((w.files || []).filter((f) => f.main).map((f) => f.shown))].slice(0, left);
    if (!archivos.length) continue;
    left -= archivos.length;
    out.push({ sesion: String(w.label), archivos });
  }
  return out;
}

// ── La otra máquina, por el sitio ─────────────────────────────────────────────────────────────────────────────────────

const othersFile = (stateDir) => path.join(stateDir, 'coordination', 'archivos-otras.json');
const othersTryFile = (stateDir) => path.join(stateDir, 'coordination', 'archivos-otras.intento');
const siteLink = () => require(path.join(__dirname, '..', 'tools', 'office', 'site-link.js'));

/**
 * ¿Puede esta máquina mirar a las otras? Con su clave aprobada en el sitio, la que firma sus pedidos. Se lee el estado
 * de la llave sin cargar site-link.js (el aviso de cada turno de una máquina sin sitio no paga nada): es el mismo
 * archivo que escribe su `writeLinkState`.
 */
function approved(stateDir) {
  const s = readJson(path.join(stateDir, 'office', 'site-key-state.json'));
  return Boolean(s && s.state === 'aprobada');
}

/** Lo que declaran las sesiones de las otras máquinas, como trabajos de afuera. */
function worksOfOthers(machines) {
  const out = [];
  for (const m of Array.isArray(machines) ? machines : []) {
    if (!m || typeof m.maquina !== 'string' || !Array.isArray(m.sesiones)) continue;
    for (const s of m.sesiones) {
      if (!s || typeof s.sesion !== 'string' || !Array.isArray(s.archivos)) continue;
      const files = s.archivos.filter((a) => typeof a === 'string' && a && !EVERYBODY_TOUCHES.test(a)).map((a) => ({ key: a, shown: a }));
      if (files.length) out.push({ sid: `otra:${m.maquina}:${s.sesion}`, label: `${s.sesion} (máquina ${m.maquina})`, cross: true, files });
    }
  }
  return out;
}

/** Lo último que se leyó del sitio, si tiene menos de `freshMs`; si no, nada. */
function othersFromCache(stateDir, { now = Date.now(), freshMs = OTHERS_FRESH_MS } = {}) {
  const doc = readJson(othersFile(stateDir));
  if (!doc || !Number.isFinite(doc.at) || now - doc.at > freshMs) return [];
  return worksOfOthers(doc.maquinas);
}

function writeAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value)}\n`);
  fs.renameSync(tmp, file);
}

/** `site.url` de la configuración: `{ url }`, '' sin sitio, o `{ problem }`. */
function siteOf() {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'tycon-config.js'), 'get', 'site.url'], { input: '', encoding: 'utf8', timeout: 5000, windowsHide: true });
  if (r.status === 0) return { url: String(r.stdout || '').trim() };
  if (r.status === 3) return { url: '' };
  return { url: '', problem: r.error ? (r.error.code || r.error.message) : (String(r.stderr || '').trim().split('\n')[0] || `salió ${r.status}`) };
}

/**
 * Le pregunta al sitio qué declaran las otras máquinas, por el pedido firmado del tablero, y lo guarda: `{ maquinas }`,
 * `{ skipped: true }` si no hay otra máquina que mirar (sin sitio o sin la clave aprobada) o `{ problem }`. Nunca rechaza.
 */
async function refreshOthers(stateDir, { site = null, now = Date.now(), timeoutMs = SITE_ASK_MS } = {}) {
  try {
    if (!approved(stateDir)) return { skipped: true };
    const s = site !== null ? { url: site } : siteOf();
    if (s.problem) return { problem: `no pude leer site.url (${s.problem})` };
    if (!s.url) return { skipped: true };
    const SL = siteLink();
    const req = SL.signBoardRequest(stateDir, s.url, { comando: 'archivos' });
    const r = await SL.boardRequest(s.url, req.body, req.headers, timeoutMs);
    if (r.error) return { problem: r.error.code === 'ETIMEDOUT' ? 'el sitio no contestó a tiempo' : `sin conexión con el sitio (${r.error.code || r.error.message})` };
    if (!r.delTablero) return { problem: `contestó ${r.status} algo que no es el sitio` };
    // un sitio de antes de T-2097 manda el pedido al tablero, que no conoce el comando
    const reglas = r.cuerpo && Array.isArray(r.cuerpo.reglas) ? r.cuerpo.reglas : [];
    if (reglas.some((x) => String(x).includes('«archivos»'))) return { problem: 'el sitio es de una versión que todavía no los da' };
    if (r.status !== 200 || !r.cuerpo || r.cuerpo.ok !== true || !Array.isArray(r.cuerpo.value)) {
      return { problem: r.cuerpo && r.cuerpo.motivo ? `el sitio contestó ${r.status}: ${String(r.cuerpo.motivo).slice(0, 120)}` : `el sitio contestó ${r.status}` };
    }
    writeAtomic(othersFile(stateDir), { at: now, maquinas: r.cuerpo.value });
    return { maquinas: r.cuerpo.value };
  } catch (e) {
    return { problem: e.message };
  }
}

/** `refreshOthers` desde un código que no espera promesas (el camino corto): en un proceso aparte, con su tope. */
function refreshOthersNow(stateDir) {
  if (!approved(stateDir)) return { skipped: true };
  const r = spawnSync(process.execPath, [__filename, 'refresh-others', stateDir], { input: '', encoding: 'utf8', timeout: SITE_ASK_MS + 6000, windowsHide: true });
  if (r.error) return { problem: r.error.code === 'ETIMEDOUT' ? 'el sitio no contestó a tiempo' : (r.error.code || r.error.message) };
  try { return JSON.parse(String(r.stdout || '').trim().split('\n').pop()); } catch (_) { return { problem: `la consulta salió ${r.status} sin respuesta` }; }
}

/**
 * Lo leído del sitio, al día sin esperar: con lo guardado de más de OTHERS_RENEW_MS, un proceso de fondo lo renueva. A lo
 * sumo uno por OTHERS_TRY_MS, aunque falle: el aviso de cada turno no lanza uno por turno.
 */
function renewOthersInBackground(stateDir, { now = Date.now() } = {}) {
  if (!approved(stateDir)) return;
  const doc = readJson(othersFile(stateDir));
  if (doc && Number.isFinite(doc.at) && now - doc.at < OTHERS_RENEW_MS) return;
  try { if (now - fs.statSync(othersTryFile(stateDir)).mtimeMs < OTHERS_TRY_MS) return; } catch (_) { /* sin intento anotado */ }
  writeAtomic(othersTryFile(stateDir), { at: now });
  const child = spawn(process.execPath, [__filename, 'refresh-others', stateDir], { stdio: 'ignore', detached: true, windowsHide: true });
  child.on('error', () => {});
  child.unref();
}

// ── Las ramas empujadas que no entraron a main ────────────────────────────────────────────────────────────────────────

const branchesFile = (stateDir) => path.join(stateDir, 'coordination', 'archivos-ramas.json');

function git(cwd, args, timeout = GIT_MS) {
  const r = require('./clean-git-env.js').runGit(cwd, args, { timeout });
  if (r.ok) return { out: r.out };
  return { status: r.status, problem: r.timedOut ? 'ETIMEDOUT' : (r.error ? (r.error.code || r.error.message) : `git salió ${r.status}`) };
}

/**
 * El commit de la copia de una carpeta, sin lanzar git: su `HEAD`, y la rama a la que apunta en las referencias sueltas
 * o empaquetadas del repo. null si no se lee.
 */
function headOf(root) {
  try {
    const own = gitdirOf(root) || path.join(root, '.git');
    let common = own;
    try { common = path.resolve(own, fs.readFileSync(path.join(own, 'commondir'), 'utf8').trim()); } catch (_) { common = own; }
    const head = fs.readFileSync(path.join(own, 'HEAD'), 'utf8').trim();
    if (/^[0-9a-f]{40,64}$/.test(head)) return head;
    const m = /^ref:\s*(\S+)$/.exec(head);
    if (!m) return null;
    for (const dir of [own, common]) {
      try { const sha = fs.readFileSync(path.join(dir, ...m[1].split('/')), 'utf8').trim(); if (/^[0-9a-f]{40,64}$/.test(sha)) return sha; } catch (_) { /* en la otra o empaquetada */ }
    }
    const packed = fs.readFileSync(path.join(common, 'packed-refs'), 'utf8').split('\n').find((l) => l.endsWith(` ${m[1]}`));
    return packed ? packed.split(' ')[0] : null;
  } catch (_) { return null; }
}

/** La carpeta de git de un repo principal: la suya si es «bare», si no su `.git`. */
const gitDirOf = (main) => (exists(path.join(main, '.git')) ? path.join(main, '.git') : main);

/** ¿El repo tiene ramas `origin/wt/*` traídas? Sin lanzar git: una máquina sin esas ramas no paga nada en cada turno. */
function hasWtBranches(main) {
  const g = gitDirOf(main);
  if (exists(path.join(g, 'refs', 'remotes', 'origin', 'wt'))) return true;
  try { return fs.readFileSync(path.join(g, 'packed-refs'), 'utf8').includes(' refs/remotes/origin/wt/'); } catch (_) { return false; }
}

/**
 * La rama principal del repo en `origin`, sin lanzar git: la que dice `origin/HEAD`, o `main` o `master` si están
 * traídas; null si no se sabe (entonces las ramas de ese repo no se miran, sin aviso: no es una falla de la máquina).
 */
function principalOf(main) {
  const g = gitDirOf(main);
  let packed = '';
  try { packed = fs.readFileSync(path.join(g, 'packed-refs'), 'utf8'); } catch (_) { /* sin empaquetadas */ }
  const has = (name) => exists(path.join(g, 'refs', 'remotes', 'origin', ...name.split('/'))) || packed.includes(` refs/remotes/origin/${name}\n`);
  try {
    const m = /^ref:\s*refs\/remotes\/origin\/(\S+)$/.exec(fs.readFileSync(path.join(g, 'refs', 'remotes', 'origin', 'HEAD'), 'utf8').trim());
    if (m && has(m[1])) return m[1];
  } catch (_) { /* sin origin/HEAD */ }
  return ['main', 'master'].find(has) || null;
}

/** Trae las ramas `wt/*` y la principal del repo, con su tope de tiempo: null si pudo, o por qué no. */
function fetchBranches(main, principal = principalOf(main) || 'main') {
  const r = git(main, ['fetch', '--quiet', 'origin', '+refs/heads/wt/*:refs/remotes/origin/wt/*', `+refs/heads/${principal}:refs/remotes/origin/${principal}`], FETCH_MS);
  return r.problem ? (r.problem === 'ETIMEDOUT' ? `no terminó en ${FETCH_MS / 1000} s` : r.problem) : null;
}

/**
 * Las ramas `origin/wt/*` de los repos de `works` que no entraron a main, con un commit de los últimos 7 días, que
 * declaran un archivo de un trabajo de esta máquina, como trabajos de afuera: `{ works, problems }`. Una rama cuya punta
 * ya está en la copia de un trabajo de esta máquina es de ese trabajo y no cuenta. Los archivos de cada punta se guardan:
 * la misma punta no se vuelve a medir.
 */
function branchWorks(works, { stateDir, now = Date.now(), platform = process.platform } = {}) {
  const problems = [];
  const repos = new Set();
  // cada archivo de acá, con las copias de los trabajos que lo declaran
  const mine = new Map();
  for (const w of works) {
    if (w.cross) continue;
    for (const f of w.files) {
      if (!f.main) continue;
      repos.add(f.main);
      const k = keyOf(f.shown, platform);
      if (!mine.has(k)) mine.set(k, new Set());
      mine.get(k).add(f.root);
    }
  }
  const found = [];
  const saved = readJson(branchesFile(stateDir)) || {};
  const next = { ...saved };
  let changed = false;
  for (const main of repos) {
    const principal = hasWtBranches(main) ? principalOf(main) : null;
    if (!principal) continue;
    const base = `refs/remotes/origin/${principal}`;
    const list = git(main, ['for-each-ref', '--no-merged', base, '--format=%(objectname) %(committerdate:unix) %(refname:short)', 'refs/remotes/origin/wt/']);
    if (list.problem) { problems.push(`no pude leer las ramas de ${repoName(main)} (${list.problem})`); continue; }
    const before = saved[main] && typeof saved[main] === 'object' ? saved[main] : {};
    const tips = {};
    for (const line of list.out.split('\n')) {
      const m = /^([0-9a-f]{7,64}) (\d+) origin\/(\S+)$/.exec(line.trim());
      if (!m || now - Number(m[2]) * 1000 > BRANCH_OLD_MS) continue;
      const [, tip, , name] = m;
      let files = Array.isArray(before[tip]) ? before[tip] : null;
      if (!files) {
        const d = git(main, ['diff', '--name-only', `${base}...${tip}`]);
        if (d.problem) { problems.push(`no pude leer los archivos de la rama ${name} (${d.problem})`); continue; }
        files = d.out.split('\n').map((s) => s.trim()).filter(Boolean);
        changed = true;
      }
      tips[tip] = files;
      const shown = files.filter((f) => !EVERYBODY_TOUCHES.test(f)).map((f) => `${repoName(main)}/${f}`);
      const roots = new Set(shown.flatMap((s) => [...(mine.get(keyOf(s, platform)) || [])]));
      if (roots.size) found.push({ name, tip, roots, files: shown });
    }
    if (Object.keys(tips).length !== Object.keys(before).length) changed = true;
    next[main] = tips;
  }
  if (changed) try { writeAtomic(branchesFile(stateDir), next); } catch (e) { problems.push(`no pude guardar los archivos de las ramas (${e.code || e.message})`); }
  // la punta en la copia de un trabajo con que choca (con `HEAD` adelante o igual): la rama es la de ese trabajo. Sólo
  // las copias que chocan: mirar todas contra todas las ramas lleva medio minuto con muchas sesiones vivas
  // por par de commits la respuesta no cambia: se guarda (`contenidas`, junto a los repos), y sin el commit de la copia
  // legible se pregunta igual, sin guardar
  const known = saved.contenidas && typeof saved.contenidas === 'object' ? saved.contenidas : {};
  const contained = {};
  const inCopy = (root, tip) => {
    const head = headOf(root);
    const k = head ? `${head}:${tip}` : null;
    if (k && typeof known[k] === 'boolean') { contained[k] = known[k]; return known[k]; }
    const r = git(root, ['merge-base', '--is-ancestor', tip, 'HEAD']);
    const yes = r.out !== undefined;
    // sólo la respuesta de git se guarda (0 sí, 1 no): una falla o un corte no dice nada, y se pregunta la próxima vez
    if (k && (yes || r.status === 1)) contained[k] = yes;
    return yes;
  };
  const isMine = (b) => [...b.roots].some((root) => inCopy(root, b.tip));
  const result = found.filter((b) => !isMine(b));
  if (Object.keys(contained).length !== Object.keys(known).length || Object.keys(contained).some((k) => !(k in known))) {
    try { writeAtomic(branchesFile(stateDir), { ...next, contenidas: contained }); } catch (e) { problems.push(`no pude guardar los archivos de las ramas (${e.code || e.message})`); }
  }
  return {
    works: result.map((b) => ({ sid: `rama:${b.name}`, label: `la rama ${b.name}`, branch: b.name, cross: true, files: b.files.map((s) => ({ key: s, shown: s })) })),
    problems,
  };
}

/** ¿Está la carpeta bajo la temporal del sistema? Ahí viven las casas de las pruebas. */
function underTmp(dir) {
  // con la regla de rutas del pipeline; sin ella (la biblioteca suelta, sin la skill que la llama) no es temporal
  const r = reglaDeRutas();
  const real = (p) => { try { return fs.realpathSync.native(p); } catch (_) { return path.resolve(p); } };
  return Boolean(dir && r) && r.isInside(real(String(dir)), real(os.tmpdir()));
}

// ── El aviso del camino corto ─────────────────────────────────────────────────────────────────────────────────────────

/** Las sesiones de Claude Code de la casa: `sid → { name, alive }`. Una que no se lee no cuenta. */
function sessionsOf(home) {
  const out = new Map();
  const dir = path.join(require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).claudeDir(home), 'sessions');
  for (const { file } of jsonIn(dir)) {
    const s = readJson(file);
    if (!s || typeof s.sessionId !== 'string') continue;
    let alive = false;
    const pid = Number(s.pid);
    if (Number.isInteger(pid) && pid > 0) try { process.kill(pid, 0); alive = true; } catch (e) { alive = e.code === 'EPERM'; }
    const prev = out.get(s.sessionId);
    if (!prev || (!prev.alive && alive)) out.set(s.sessionId, { name: typeof s.name === 'string' && s.name.trim() ? s.name.trim() : null, alive });
  }
  return out;
}

/**
 * Lo que el camino corto dice antes de la firma de su lista (`files`, rutas absolutas): quién más declara alguno de esos
 * archivos, en esta máquina, en la otra o en una rama empujada que no entró a main. Pregunta antes al sitio y trae las
 * ramas, con su tope de tiempo; lo que no puede lo dice en un renglón y sigue. `session`: la que pide la lista (no choca
 * consigo misma). Con una carpeta de estado temporal (la de una prueba) no sale a la red ni trae ramas: sólo lo que ya
 * está, salvo `ask: true`. Nunca tira; [] sin choques.
 */
function listNotice(files, { stateDir, session = null, home = os.homedir(), platform = process.platform, now = Date.now(), ask = !underTmp(stateDir), askOthers = refreshOthersNow, fetch = fetchBranches } = {}) {
  const lines = [];
  try {
    const cache = new Map();
    const mine = (files || []).filter((f) => typeof f === 'string' && f && !EVERYBODY_TOUCHES.test(f)).map((f) => fileOf(f, cache, home));
    if (!mine.length) return lines;
    if (ask) {
      const r = askOthers(stateDir);
      if (r && r.problem) lines.push(`no pude mirar la otra máquina (${r.problem}): sigo sin ella`);
      for (const main of new Set(mine.map((f) => f.main).filter(Boolean))) {
        if (!hasWtBranches(main)) continue;
        const p = fetch(main);
        if (p) lines.push(`no pude traer las ramas de ${repoName(main)} (${p}): miro las que ya estaban`);
      }
    }
    const sessions = sessionsOf(home);
    const list = { sid: '__lista__', label: 'esta lista', files: mine };
    const isLive = (sid) => String(sid) !== String(session) && Boolean(sessions.get(String(sid)) && sessions.get(String(sid)).alive);
    const labelOf = (sid) => (sessions.get(String(sid)) && sessions.get(String(sid)).name) || String(sid).slice(0, 8);
    const works = collect({ stateDir, isLive, labelOf, home, others: false, extra: [list] });
    works.push(...othersFromCache(stateDir, { now }));
    const b = branchWorks(works, { stateDir, now, platform });
    works.push(...b.works);
    lines.push(...b.problems.map((p) => `${p}: sigo sin ellas`));
    lines.push(...overlapLines(works, { platform, onlyWith: list }));
  } catch (e) {
    lines.push(`no pude mirar quién más declara estos archivos (${e.message}): sigo`);
  }
  return lines;
}

module.exports = { collect, overlaps, overlapLines, storyFiles, forPhoto, listNotice, refreshOthers, othersFromCache, branchWorks, worksOfOthers, EVERYBODY_TOUCHES };

if (require.main === module) {
  const [cmd, sdir, ...rest] = process.argv.slice(2);
  if (cmd === 'list-notice' && sdir && rest.length >= 1) {
    // lo que corre `marker.js adhoc set`, en un proceso aparte: el despachador no carga esta biblioteca, y lo que tarde o
    // falle acá no toca la firma de la lista. Un renglón de aviso por línea
    const [session, ...files] = rest;
    for (const l of listNotice(files, { stateDir: sdir, session })) process.stdout.write(`${l}\n`);
  } else if (cmd !== 'refresh-others' || !sdir) {
    process.stderr.write('uso: shared-files.js refresh-others <carpeta del estado> | list-notice <carpeta del estado> <sesión> <archivo>…\n');
    process.exitCode = 2;
  } else {
    refreshOthers(sdir).then((r) => process.stdout.write(`${JSON.stringify(r.problem ? { problem: r.problem } : { ok: true, skipped: Boolean(r.skipped) })}\n`));
  }
}
