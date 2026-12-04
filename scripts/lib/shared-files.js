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
 *   · una corrida del pipeline (`<estado>/active/<sid>.json`): los archivos de su historia, `files_to_modify` y
 *     `files_to_create` del frontmatter (los lee `rasgos`, de similar-stories.js). Van relativos al repo de la historia
 *     (`repoPath`) o con el nombre de un repo hermano adelante (`FrontEnd/src/…`): si la primera carpeta es la de un
 *     repo al lado, es de ése;
 *   · un arreglo rápido (`<estado>/adhoc/<sid>.json`): su lista cerrada, `allowedFiles`, en rutas absolutas.
 * Una misma sesión no choca consigo misma. No cuentan los archivos que casi todo trabajo toca (`EVERYBODY_TOUCHES`):
 * avisarlos sería ruido en cada renglón.
 *
 * QUÉ HAY: collect({ stateDir, isLive, labelOf }) → [{ sid, label, files: [abs] }] ·
 * overlaps(works, { platform }) → [{ a, b, files: [abs] }] · overlapLines(works, { platform, home }) → renglones.
 * Nunca tira: un archivo ilegible no aporta nada.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

// los que casi todo trabajo toca: la lista de suites, el estado del sprint y la lista de tareas
const EVERYBODY_TOUCHES = /(^|[\\/])(suites\.json|sprint-status\.ya?ml|todo\.md)$/i;
const MAX_FILES_SHOWN = 3;

function readJson(file) {
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && typeof j === 'object' ? j : null; } catch (_) { return null; }
}
function jsonIn(dir) {
  try { return fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort().map((n) => ({ sid: n.slice(0, -5), file: path.join(dir, n) })); } catch (_) { return []; }
}

/** Un ítem de la lista de una historia, limpio: sin comillas ni comentario; null si no es una ruta del repo. */
function cleanItem(item) {
  let v = String(item).trim();
  const q = v.match(/^(["'])(.*?)\1/);
  v = q ? q[2] : v.replace(/\s+#.*$/, '');
  const first = v.trim().split(/\s+/)[0].replace(/[,;:]+$/, '');
  if (!first || /[*?{}<>[\]]/.test(first) || path.isAbsolute(first) || first.startsWith('~') || first.split(/[\\/]/).includes('..')) return null;
  return first;
}

/** Los archivos que declara una historia, en rutas absolutas: relativos a su repo, o al hermano que nombran adelante. */
function storyFiles(storyPath, repoPath) {
  if (!storyPath || !repoPath) return [];
  let text;
  try { text = fs.readFileSync(storyPath, 'utf8'); } catch (_) { return []; }
  let items;
  try { items = require('./similar-stories.js').rasgos(text).archivos; } catch (_) { return []; }
  const parent = path.dirname(repoPath);
  const out = [];
  for (const raw of items) {
    const rel = cleanItem(raw);
    if (!rel) continue;
    const head = rel.split(/[\\/]/)[0];
    // «Backend/src/…» o «FrontEnd/src/…»: la primera carpeta es un repo al lado (o el mismo, con su nombre)
    const sibling = head === path.basename(repoPath) || (head !== rel && fs.existsSync(path.join(parent, head, '.git')));
    out.push(path.join(sibling ? parent : repoPath, ...rel.split(/[\\/]/)));
  }
  return out;
}

/** Lo que declara cada trabajo vivo de esta máquina, una entrada por sesión. */
function collect({ stateDir, isLive, labelOf = (sid) => sid }) {
  const bySid = new Map();
  const add = (sid, files) => {
    if (!isLive(sid)) return;
    if (!bySid.has(sid)) bySid.set(sid, { sid, label: labelOf(sid), files: [] });
    bySid.get(sid).files.push(...files.filter((f) => typeof f === 'string' && f));
  };
  for (const { sid, file } of jsonIn(path.join(stateDir, 'active'))) {
    const m = readJson(file);
    if (m) add(String(m.sessionId || sid), storyFiles(m.storyPath, m.repoPath));
  }
  for (const { sid, file } of jsonIn(path.join(stateDir, 'adhoc'))) {
    const a = readJson(file);
    if (a && Array.isArray(a.allowedFiles)) add(sid, a.allowedFiles);
  }
  return [...bySid.values()].filter((w) => w.files.length);
}

/** La misma ruta para el mismo archivo: en Windows, sin distinguir mayúsculas ni barras. */
function keyOf(p, platform) {
  if (platform === 'win32') return String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return path.posix.normalize(String(p)).replace(/\/+$/, '');
}

/** Los pares de trabajos que declaran el mismo archivo, con esos archivos. */
function overlaps(works, { platform = process.platform } = {}) {
  const keys = works.map((w) => new Map(w.files.filter((f) => !EVERYBODY_TOUCHES.test(f)).map((f) => [keyOf(f, platform), f])));
  const out = [];
  for (let i = 0; i < works.length; i++) {
    for (let j = i + 1; j < works.length; j++) {
      const files = [...keys[i].keys()].filter((k) => keys[j].has(k)).map((k) => keys[i].get(k)).sort();
      if (files.length) out.push({ a: works[i], b: works[j], files });
    }
  }
  return out;
}

/** Cómo se muestra un archivo: `<repo>/<ruta>` si está en un repo con git; si no, la ruta con `~`. */
function shown(file, home) {
  for (let d = path.dirname(file); d !== path.dirname(d); d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return path.join(path.basename(d), path.relative(d, file));
  }
  return home && file.startsWith(home) ? `~${file.slice(home.length)}` : file;
}

/** Los renglones del aviso, uno por par de trabajos; [] sin choques. */
function overlapLines(works, { platform = process.platform, home = os.homedir() } = {}) {
  return overlaps(works, { platform }).map(({ a, b, files }) => {
    const list = files.slice(0, MAX_FILES_SHOWN).map((f) => shown(f, home)).join(', ');
    const more = files.length > MAX_FILES_SHOWN ? ` y ${files.length - MAX_FILES_SHOWN} más` : '';
    return `Mismo archivo: ${a.label} y ${b.label} declaran ${list}${more}. Sólo un aviso, no frena: el orden lo decide la coordinadora.`;
  });
}

module.exports = { collect, overlaps, overlapLines, storyFiles, EVERYBODY_TOUCHES };
