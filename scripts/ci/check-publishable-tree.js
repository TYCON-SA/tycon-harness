#!/usr/bin/env node
'use strict';
/**
 * check-publishable-tree.js — lo que rompería la verificación de una versión BAJADA no entra al repo.
 *
 * 🔴 POR QUÉ EXISTE. Una máquina sin git instala el arnés bajando el comprimido
 * de un commit publicado y lo da por bueno sólo si el árbol que trae es el del commit (scripts/lib/tar-reader.js +
 * scripts/lib/git-tree-hash.js). Tres cosas del repo rompen eso sin que nadie lo note hasta la primera instalación:
 *   · un `export-ignore` o `export-subst` en un `.gitattributes` publicado: el comprimido de GitHub (git archive) no
 *     trae ese archivo, o lo trae cambiado, y el árbol ya no coincide con el commit → ninguna máquina instala;
 *   · un enlace simbólico (`120000`) o un submódulo (`160000`) en una ruta publicada: el lector propio los rechaza
 *     antes de escribir (y hace bien) → tampoco instala.
 * Lo que vive en una ruta PRIVADA (specs/, tasks/, lo que la lista blanca no toma) no viaja en la copia y no importa.
 *
 * QUÉ MIRA: `git ls-files -s` (el índice: modo de cada ruta) y el contenido de cada `.gitattributes`. «Publicada» lo
 * decide la lista blanca (scripts/publishing/allowlist.json: `packages.*.{arnes,agent-skills}.in/out`) con los globs
 * del detector (`**` cruza carpetas, `*` y `?` no) y las exclusiones fijas de abajo (`ALWAYS_EXCLUDED`), que nunca se
 * publican cubra lo que cubra «in». Las dos fuentes son este repo: una ruta se publica si algún paquete de alguna
 * fuente la toma.
 *
 * Con `--staged` mira sólo lo que el commit en curso agrega o cambia (el pre-commit); sin él, todo el índice (la
 * validación de cada rama).
 *
 * Salida: 0 sin hallazgos · 1 hay al menos uno (cada uno con su ruta y su motivo) · 2 no se pudo mirar (sin git o con
 * la lista blanca ilegible): no medido NO es verde.
 *
 * Uso: node scripts/ci/check-publishable-tree.js [--repo <dir>] [--staged] [--allowlist <json>]
 *   `--allowlist` es para las pruebas (un repo de juguete con su propia lista); en el arnés se lee del repo.
 */
const fs = require('fs');
const path = require('path');
const { runGit } = require('../lib/clean-git-env.js');

function arg(name, def = null) { const i = process.argv.indexOf(name); return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def; }
const REPO = path.resolve(arg('--repo', process.cwd()));
const STAGED = process.argv.includes('--staged');
const ALLOWLIST = path.resolve(arg('--allowlist', path.join(REPO, 'scripts', 'publishing', 'allowlist.json')));
const SOURCES = ['arnes', 'agent-skills'];
const ATTR_RX = /(^|\s)export-(ignore|subst)(\s|$)/;
// atributos que cambian los BYTES del archivo entre el commit y lo que un clon ve: el árbol se
// calcula sobre los bytes del commit y es el que el comprimido trae; un clon con estos atributos vería otra cosa y el
// aplicador compararía mal. `text`/`eol` sin `=crlf` no cambian lo que el comprimido trae (git archive da los bytes del
// commit); `eol=crlf` sí fuerza el final de línea al exportar
const BYTES_RX = /(^|\s)(eol=crlf|ident|filter=\S+|working-tree-encoding=\S+)(\s|$)/;
// nombres que Windows no escribe, o que el lector del comprimido rechaza (`.git` como segmento)
const UNSAFE_NAME_RX = /[:\\*?"<>|]|(^|\/)\.git(\/|$)/;

const say = (l) => process.stdout.write(`${l}\n`);
const cannot = (why) => { process.stderr.write(`check-publishable-tree: no pude mirar — ${why}. No medido no es verde.\n`); return 2; };

function git(args) {
  const r = runGit(REPO, args, { maxBuffer: 64 * 1024 * 1024 });
  return r.ok ? { ok: true, out: r.raw } : { ok: false, err: (r.err || `git salió ${r.status}`).split('\n')[0] };
}

// ── Lo que nunca se publica, cubra lo que cubra «in» ────────────────────────────────────────────────────────────
// Por fuente y con su motivo. Una `class` protege una familia de archivos que hoy puede no tener ninguno. Las rutas con el
// nombre que tuvieron antes de la mudanza a inglés salen del mapa de renombres (scripts/lib/renames.json), nunca escritas
// acá; sin mapa (el repo público) no hay rutas viejas.
const SOURCE_NAMES = ['arnes', 'agent-skills'];
const globRegexes = new Map();
/** Los globs del detector (`**` cruza carpetas, `*` y `?` no); uno con barra final es la carpeta entera. */
function matchesGlob(glob, file) {
  let re = globRegexes.get(glob);
  if (!re) {
    re = require('../publishing/detector.js').globARegex(glob.endsWith('/') ? `${glob}**` : glob);
    globRegexes.set(glob, re);
  }
  return re.test(file);
}
/** Las entradas usables del mapa de renombres; sin mapa (o sin la biblioteca), ninguna. */
function renameEntries() {
  try {
    const ln = require('../lib/legacy-names.js');
    return ln.usableEntries(ln.loadMap());
  } catch (_) {
    return [];
  }
}
const harnessEntry = (e) => (e.repo || 'arnes') === 'arnes' && typeof e.old === 'string' && e.old;
// lo privado de la publicación con el nombre de archivo que tuvo antes de la mudanza: una clase por nombre viejo
const PRIVATE_FILES = Object.freeze({
  'scripts/publishing/denylist.json': 'la lista de denegación',
  'scripts/publishing/replacements.json': 'la tabla de reemplazos',
});
function privateWithOldName() {
  const out = [];
  for (const e of renameEntries()) {
    if (e.kind !== 'file' || !Object.prototype.hasOwnProperty.call(PRIVATE_FILES, e.new) || typeof e.old !== 'string') continue;
    const stem = path.posix.basename(e.old).replace(/\.json$/, '');
    if (!stem || stem === path.posix.basename(e.new).replace(/\.json$/, '')) continue;
    for (const source of SOURCE_NAMES) {
      out.push({ source, glob: `**/${stem}*.json`, reason: `lo privado de la publicación: ${PRIVATE_FILES[e.new]}, con su nombre de antes de la story 8.9`, class: true });
    }
  }
  return out;
}
const fixedWithOldName = (fixed) => fixed.flatMap((x) => renameEntries()
  .filter((e) => e.kind === 'file' && harnessEntry(e) && e.new === x.glob && e.old !== x.glob)
  .map((e) => ({ source: x.source, glob: e.old, reason: `${x.reason}, con su nombre de antes de la story 8.9`, class: true })));
const foldersWithOldName = (fixed) => fixed.flatMap((x) => renameEntries()
  .filter((e) => e.kind === 'folder' && harnessEntry(e) && e.new === x.glob.replace(/\/\*\*$/, '') && e.old !== e.new)
  .map((e) => ({ source: x.source, glob: `${e.old}/**`, reason: `${x.reason}, con su nombre de antes de la story 8.9`, class: true })));
// el registro de productos y la carpeta del nocturno de dependencias (sus rutas viejas también quedan afuera)
const PARITY = 'scripts/ci/product-parity.json';
const NIGHTLY_DEPENDENCIES = { source: 'arnes', glob: 'scripts/nightly/dependencies/**', reason: 'la revisión nocturna de dependencias del equipo' };
// Los modelos de los pipelines de operaciones: la carpeta existe SÓLO en el repo público, así que todo lo que hay ahí
// ya es público por construcción. Es la única carpeta de un `except`.
const OPERATIONS_MODELS = 'pipelines/operations/**';

const ALWAYS_EXCLUDED = Object.freeze([
  { source: 'arnes', glob: '.engram/**', reason: 'la memoria del equipo (engram): decisiones y casos nominados' },
  { source: 'arnes', glob: '.dashboard/**', reason: 'series del medidor y tableros de las máquinas del equipo' },
  { source: 'arnes', glob: '.advisors/**', reason: 'evidencia de las ejecuciones del pipeline sobre este repo' },
  { source: 'arnes', glob: 'inbox/**', reason: 'el buzón de decisiones del equipo: instintos minados de sus sesiones y lo que espera que alguien decida' },
  { source: 'arnes', glob: 'tasks/**', reason: 'planes, auditorías y mediciones internas' },
  { source: 'arnes', glob: 'specs/**', reason: 'las stories del arnés: casos nominados con fecha' },
  { source: 'arnes', glob: 'qa/**', reason: 'las guías de prueba de las stories del arnés' },
  { source: 'arnes', glob: '_bmad/**', reason: 'la configuración de BMAD del equipo' },
  { source: 'arnes', glob: 'guides/maintaining/incident-log.md', reason: 'los incidentes del equipo, con casos nominados' },
  { source: 'arnes', glob: 'guides/guide-update-proposals.md', reason: 'propuestas internas sobre las guías' },
  { source: 'arnes', glob: 'guides/decisions/telemetria-produccion-inventario-*.md', reason: 'inventario de la producción de un cliente' },
  { source: 'arnes', glob: 'scripts/metrics/censo-*.json', reason: 'censos fechados de los repos del equipo' },
  { source: 'arnes', glob: PARITY, reason: 'los productos de los clientes y dónde viven' },
  { source: 'arnes', glob: 'scripts/ci/pipeline-debt.json', reason: 'la deuda de pipelines por repo de cliente (la copia lleva un sintético)' },
  { source: 'arnes', glob: 'scripts/metrics/corridas-buzon.json', reason: 'la llave del buzón de ejecuciones del equipo' },
  // el perfil con su nombre actual y el anterior, que sigue valiendo: a ninguno se le exige archivo (`class`)
  { source: 'arnes', glob: 'team-profile.json', reason: 'el perfil del equipo: organización e integraciones', class: true },
  { source: 'arnes', glob: 'perfil-equipo.json', reason: 'el perfil del equipo, con su nombre de antes (sigue valiendo)', class: true },
  { source: 'arnes', glob: 'pipelines/**', reason: 'los pipelines del equipo en Azure DevOps y la plantilla que trae sus repos', except: [OPERATIONS_MODELS] },
  { source: 'arnes', glob: 'scripts/nightly/dependencies/repos.json', reason: NIGHTLY_DEPENDENCIES.reason, class: true },
  { source: 'arnes', glob: 'commands/tycon-vigilante.md', reason: 'su sujeto (el vigilante) no viaja' },
  { source: 'arnes', glob: 'scripts/controls-bench/ultimo-*.json', reason: 'resultados de las ejecuciones del equipo' },
  { source: 'arnes', glob: '**/denylist*.json', reason: 'lo privado de la publicación: la lista de denegación' },
  { source: 'arnes', glob: '**/replacements*.json', reason: 'lo privado de la publicación: la tabla de reemplazos' },
  { source: 'arnes', glob: 'scripts/lib/renames.json', reason: 'el mapa de renombres a inglés (story 8.9): los nombres viejos no viajan', class: true },
  { source: 'agent-skills', glob: 'skills/projects/**', reason: 'las skills de los proyectos de clientes' },
  { source: 'agent-skills', glob: 'skills/infrastructure/**', reason: 'la infraestructura de la empresa' },
  { source: 'agent-skills', glob: '**/denylist*.json', reason: 'lo privado de la publicación: la lista de denegación', class: true },
  { source: 'agent-skills', glob: '**/replacements*.json', reason: 'lo privado de la publicación: la tabla de reemplazos', class: true },
  ...privateWithOldName(),
  ...fixedWithOldName([{ source: 'arnes', glob: PARITY, reason: 'los productos de los clientes y dónde viven' }]),
  ...foldersWithOldName([NIGHTLY_DEPENDENCIES]),
]);
/** ¿El `except` de una exclusión fija nombra esa ruta? Un archivo por su nombre; la carpeta de los modelos, por su glob. */
const inExcept = (x, file) => (x.except || []).some((s) => (s === OPERATIONS_MODELS ? matchesGlob(s, file) : s === file));
/** ¿La exclusión fija cubre ese archivo? Su glob, menos lo que nombra su `except`. */
const coversFixed = (x, file) => matchesGlob(x.glob, file) && !inExcept(x, file);

/** El predicado «esta ruta se publica», con la lista blanca y las exclusiones fijas. */
function publishedPredicate() {
  let list;
  try { list = JSON.parse(fs.readFileSync(ALLOWLIST, 'utf8')); } catch (e) { return { problem: `la lista blanca ${ALLOWLIST} no se puede leer (${e.message})` }; }
  const packages = list && list.packages && typeof list.packages === 'object' ? list.packages : null;
  if (!packages) return { problem: `la lista blanca ${ALLOWLIST} no trae «packages»` };
  const defs = [];
  for (const P of Object.keys(packages)) {
    if (P.startsWith('__')) continue;
    for (const f of SOURCES) {
      const d = packages[P][f];
      if (d && Array.isArray(d.in)) defs.push({ f, in: d.in, out: Array.isArray(d.out) ? d.out : [] });
    }
  }
  // `in` son globs; `out` son `{ glob, motivo }` (en una lista de juguete, también textos)
  const globOf = (x) => (typeof x === 'string' ? x : x && x.glob);
  const matches = (x, file) => { const g = globOf(x); return typeof g === 'string' && matchesGlob(g, file); };
  const excluded = (f, file) => ALWAYS_EXCLUDED.some((x) => x.source === f && coversFixed(x, file));
  const publishes = (file) => defs.some((d) => d.in.some((g) => matches(g, file)) && !d.out.some((x) => matches(x, file)) && !excluded(d.f, file));
  return { publishes };
}

function main() {
  const pred = publishedPredicate();
  if (pred.problem) return cannot(pred.problem);
  const ls = git(['ls-files', '-s', '-z']);
  if (!ls.ok) return cannot(`git ls-files en ${REPO}: ${ls.err}`);
  let only = null;
  if (STAGED) {
    // también lo que cambia de TIPO (T: un archivo que pasa a ser enlace); y si el commit toca la lista blanca, una ruta
    // privada puede pasar a publicarse: se mira el índice entero
    const d = git(['diff', '--cached', '--name-only', '-z', '--diff-filter=AMRCT']);
    if (!d.ok) return cannot(`git diff --cached: ${d.err}`);
    only = new Set(d.out.split('\0').filter(Boolean));
    const allowRel = path.relative(REPO, ALLOWLIST).split(path.sep).join('/');
    if (only.has(allowRel)) { say(`check-publishable-tree: el commit toca ${allowRel}: se mira el índice entero`); only = null; }
  }
  const all = ls.out.split('\0').filter(Boolean).map((l) => {
    const m = /^(\d{6}) ([0-9a-f]{40,64}) (\d)\t(.+)$/.exec(l);
    return m ? { mode: m[1], path: m[4] } : null;
  }).filter(Boolean);
  const entries = all.filter((e) => !only || only.has(e.path));
  const findings = [];
  // dos rutas publicadas que sólo difieren en mayúsculas: en Windows y en macOS por defecto una pisa a la otra
  const lower = new Map();
  for (const e of all) { if (!pred.publishes(e.path)) continue; const k = e.path.toLowerCase(); if (!lower.has(k)) lower.set(k, []); lower.get(k).push(e.path); }
  for (const e of entries) {
    if (!pred.publishes(e.path)) continue;
    if (e.mode === '120000') findings.push(`${e.path} — es un enlace simbólico (120000) en una ruta publicada: el comprimido lo trae como enlace y el lector lo rechaza; que sea un archivo`);
    if (e.mode === '160000') findings.push(`${e.path} — es un submódulo (160000) en una ruta publicada: el comprimido no trae su contenido y el árbol no coincide; que sea una carpeta del repo`);
    if (UNSAFE_NAME_RX.test(e.path)) findings.push(`${e.path} — el nombre no se puede escribir en Windows (: \\ * ? " < > |) o lleva «.git» como segmento, que el lector rechaza; renombralo`);
    const twins = lower.get(e.path.toLowerCase());
    if (twins && twins.length > 1) findings.push(`${e.path} — hay otra ruta publicada que sólo difiere en mayúsculas (${twins.filter((t) => t !== e.path).join(', ')}): en Windows una pisa a la otra; renombrá una`);
    if (path.basename(e.path) === '.gitattributes') {
      let text;
      if (STAGED) { const s = git(['show', `:${e.path}`]); if (!s.ok) return cannot(`git show :${e.path}: ${s.err}`); text = s.out; }
      else { try { text = fs.readFileSync(path.join(REPO, ...e.path.split('/')), 'utf8'); } catch (err) { return cannot(`no pude leer ${e.path} (${err.message})`); } }
      text.split('\n').forEach((line, i) => {
        // en .gitattributes el comentario es la línea que EMPIEZA con #; un # en el medio es parte del patrón
        if (/^\s*#/.test(line)) return;
        const clean = line;
        if (ATTR_RX.test(clean)) findings.push(`${e.path}:${i + 1} — «${line.trim()}»: un export-${/export-subst/.test(clean) ? 'subst' : 'ignore'} cambia lo que el comprimido trae y el árbol deja de ser el del commit; sacalo`);
        const b = BYTES_RX.exec(clean);
        if (b) findings.push(`${e.path}:${i + 1} — «${line.trim()}»: «${b[2]}» cambia los bytes del archivo entre el commit y el disco, y la versión bajada se verifica por los bytes del commit; sacalo`);
      });
    }
  }
  if (!findings.length) return 0;
  say(`❌ check-publishable-tree: ${findings.length} hallazgo(s) que romperían la verificación de la versión bajada:`);
  for (const f of findings) say(`  · ${f}`);
  return 1;
}

if (require.main === module) process.exitCode = main();

module.exports = { ALWAYS_EXCLUDED, matchesGlob, inExcept, coversFixed };
