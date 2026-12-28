#!/usr/bin/env node
'use strict';
/**
 * growth-census.js — cuenta el tamaño y la duplicación del arnés, y compara cada número con su techo.
 *
 * Los techos viven en scripts/ci/growth-census.json, un renglón por contador. Un techo sólo baja: el pedido que saca
 * algo baja su renglón en el mismo pedido. Subir uno es aflojar un control. Lo que frena es la prueba
 * scripts/tests/growth-census.test.js, que corre en cada pedido (`"census": true` en suites.json).
 *
 * QUÉ CUENTA: los archivos versionados (`git ls-files`), leídos del disco. Código es `.js`, `.cjs`, `.mjs`, `.sh` y
 * `.ps1` fuera de node_modules, vendor y datos de prueba; las pruebas (`tests/`, `qa/`, `*.test.*`) no cuentan. Cada
 * contador dice lo suyo en COUNTERS. Límites: ve copias iguales, no código parecido; y un programa sin
 * extensión (.githooks/pre-commit-checks) o un .yml no cuenta como código.
 *
 * Uso: node scripts/ci/growth-census.js [--root <dir>] [--json | --lower | --take | --pairs]
 *   sin opción  la tabla de cada contador con su techo y su meta del día 4
 *   --lower     baja cada techo a lo que se cuenta hoy más su margen; nunca sube uno
 *   --take      pone cada techo en lo de hoy más su margen, también para arriba: sólo para el día en que entra el censo
 *   --pairs     las cargas que van para arriba, un par por renglón: se compara con la misma lista en main
 * El margen (`margin` en los techos; sin él, 0) deja lugar a un arreglo y al paso que suma antes de borrar.
 * Sale 0 dentro de los techos · 1 algo pasa su techo · 2 no pudo contar (git, los techos o un archivo que falta)
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnGit } = require('../lib/clean-git-env.js');
const { globToRegex } = require('../lib/glob-to-regex.js');

const CEILINGS = 'scripts/ci/growth-census.json';
const BLOCK_LINES = 12; // renglones útiles seguidos que hacen una copia
const MIN_FUNCTION_LINES = 8;
const PIPELINE = 'skills/tycon-pipeline/scripts/';
const GUARD_COPY = 'scripts/production/guard-libs/';

const isCode = (p) => /\.(js|cjs|mjs|sh|ps1)$/.test(p) && !/(^|\/)(node_modules|vendor|fixtures?|__fixtures__|testdata)\//.test(p);
const isTest = (p) => /(^|\/)(tests?|qa)\//.test(p) || /\.test\.[a-z0-9]+$/.test(p);
const isJs = (p) => /\.(js|cjs|mjs)$/.test(p);
const lineCount = (t) => (t === '' ? 0 : t.split('\n').length - (t.endsWith('\n') ? 1 : 0));

/** El árbol a contar: `code` es un mapa ruta → texto de cada archivo de código que no es prueba. */
function readTree(root) {
  const r = spawnGit(root, ['ls-files', '-z'], { maxBuffer: 64 * 1024 * 1024, timeout: 60000 });
  if (r.error || r.status !== 0) throw new Error(`git ls-files no corrió en ${root}: ${r.error ? r.error.message : r.stderr.trim()}`);
  const code = new Map();
  for (const p of new Set(r.stdout.split('\0').filter(Boolean))) {
    if (!isCode(p) || isTest(p)) continue;
    const abs = path.join(root, p);
    // borrado del disco y todavía en el índice: ya no está; un enlace apunta a otro archivo que se cuenta solo
    const st = fs.lstatSync(abs, { throwIfNoEntry: false });
    if (st && st.isFile()) code.set(p, fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n'));
  }
  if (!code.size) throw new Error(`no hay código versionado en ${root}`);
  return { root, code };
}

/** Los renglones que hacen algo: sin blancos, sin comentarios solos y sin los que sólo cierran llaves. */
function usefulLines(file, text) {
  const out = [];
  let inBlock = false;
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t || /^[\][{}();,\s]+$/.test(t)) continue;
    if (isJs(file)) {
      if (inBlock) { inBlock = !t.includes('*/'); continue; }
      if (t.startsWith('//')) continue;
      if (t.startsWith('/*')) { inBlock = !t.includes('*/'); continue; }
    } else if (t.startsWith('#')) continue;
    out.push(t);
  }
  return out;
}

/** Cuántos renglones útiles caen en un bloque de `size` renglones seguidos que aparece dos veces o más. */
function copiedLines(code, size = BLOCK_LINES) {
  const files = [...code].map(([p, t]) => usefulLines(p, t));
  const blocks = new Map();
  files.forEach((lines, f) => {
    for (let i = 0; i + size <= lines.length; i++) {
      const key = crypto.createHash('sha256').update(lines.slice(i, i + size).join('\n')).digest('base64');
      if (!blocks.has(key)) blocks.set(key, []);
      blocks.get(key).push([f, i]);
    }
  });
  const marks = files.map((lines) => new Uint8Array(lines.length));
  for (const places of blocks.values()) if (places.length > 1) for (const [f, i] of places) marks[f].fill(1, i, i + size);
  return marks.reduce((sum, m) => sum + m.reduce((a, b) => a + b, 0), 0);
}

/** Grupos de funciones declaradas con `function`, de 8 renglones o más, con el mismo cuerpo aunque cambie el nombre. */
function repeatedFunctions(code) {
  const bodies = new Map();
  for (const [p, text] of code) {
    if (!isJs(p)) continue;
    const lines = text.split('\n');
    lines.forEach((line, i) => {
      const m = /^(\s*)(?:async\s+)?function\s*\*?\s*[A-Za-z_$][\w$]*\s*\(/.exec(line);
      if (!m) return;
      const oneLine = /\}\s*;?\s*$/.test(line) && line.split('{').length === line.split('}').length;
      let end = i;
      if (!oneLine) do end++; while (end < lines.length && !lines[end].startsWith(`${m[1]}}`));
      if (end >= lines.length || end - i + 1 < MIN_FUNCTION_LINES) return;
      const body = lines.slice(i, end + 1).map((x) => x.trim()).filter((x) => x && !x.startsWith('//')).join('\n')
        .replace(/function\s*\*?\s*[A-Za-z_$][\w$]*/, 'function');
      bodies.set(body, (bodies.get(body) || 0) + 1);
    });
  }
  return [...bodies.values()].filter((n) => n > 1).length;
}

// Las cargas: un `require` de una ruta relativa escrita entera, o armada con `path.join`/`path.resolve` desde
// `__dirname` o desde un nombre armado igual más arriba en el mismo archivo. No ve los programas que se lanzan como proceso aparte
// ni lo que cargan los .sh y los .ps1; la carga cuya ruta no se puede leer suma en «unread-loads».
const PATH_CALL = /^(?:require\(['"]path['"]\)|path)\.(?:join|resolve)\(([^()]*)\)$/;
const PATH_NAME = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*((?:require\(['"]path['"]\)|path)\.(?:join|resolve)\([^()\n]*\)|__dirname)\s*[;,\n]/g;
const REQUIRE = /\brequire\(/g;
const REQUIRE_ARG = /\s*((?:[^()\n]|\([^()\n]*\))+?)\s*\)/y; // una llamada adentro o un salto de renglón: no se lee

/** La ruta que arma una expresión, desde la raíz; un texto suelto da `{ text }`, y lo que no se puede leer, null. */
function builtPath(expr, names, file) {
  const e = expr.trim();
  if (e === '__dirname') return path.posix.dirname(file);
  if (names.has(e)) return names.get(e);
  const literal = /^(['"`])([^'"`$]*)\1$/.exec(e);
  if (literal) return { text: literal[2] };
  const call = PATH_CALL.exec(e);
  const parts = call ? call[1].split(',').map((x) => builtPath(x, names, file)) : [];
  if (typeof parts[0] !== 'string' || parts.slice(1).some((x) => !x || typeof x.text !== 'string')) return null;
  return path.posix.join(parts[0], ...parts.slice(1).map((x) => x.text));
}

/** Las cargas que suben de capa: cada archivo cae en la primera capa de «layers», de abajo para arriba, que lo nombra. */
function loads(tree) {
  if (tree.loads) return tree.loads;
  const layers = dataOf(tree, CEILINGS).layers.map((l) => l.paths.map(globToRegex));
  const layerOf = (p) => layers.findIndex((patterns) => patterns.some((re) => re.test(p)));
  const find = (base) => [base, `${base}.js`].find((p) => tree.code.has(p));
  const upward = new Set();
  let unread = 0;
  for (const [file, text] of tree.code) {
    if (!isJs(file)) continue;
    const names = new Map(); // cada nombre vale desde donde se arma: el mismo nombre puede armarse en varias funciones
    for (const m of [...text.matchAll(PATH_NAME), ...text.matchAll(REQUIRE)].sort((a, b) => a.index - b.index)) {
      if (m[2] !== undefined) {
        const v = builtPath(m[2], names, file);
        if (typeof v === 'string') names.set(m[1], v);
        else names.delete(m[1]);
        continue;
      }
      if (/^\s*(\/\/|\*)/.test(text.slice(text.lastIndexOf('\n', m.index) + 1, m.index))) continue; // en un comentario
      REQUIRE_ARG.lastIndex = m.index + m[0].length;
      const arg = REQUIRE_ARG.exec(text);
      const v = arg && builtPath(arg[1], names, file);
      if (!v) unread++;
      const rel = typeof v === 'string' ? v : v && /^\.\.?\//.test(v.text) ? path.posix.join(path.posix.dirname(file), v.text) : null;
      const to = rel && find(rel);
      if (to && layerOf(file) < layerOf(to)) upward.add(`${file} → ${to}`);
    }
  }
  return (tree.loads = { upward: [...upward].sort(), unread });
}

const GIT_CALL = /(?:execFileSync|execFile|spawnSync|spawn|execSync|exec)\s*\(\s*(['"`])git(?:\1|\s)/;
const paths = (tree, test) => [...tree.code.keys()].filter(test);
const matching = (tree, test, re) => [...tree.code].filter(([p, t]) => test(p) && re.test(t)).length;
const linesOf = (tree, files) => files.reduce((sum, p) => sum + lineCount(tree.code.get(p)), 0);
const inGate = (p) => p === `${PIPELINE}on-bash-write-gate.js` || p.startsWith(`${PIPELINE}lib/bash-gate-`);
const dataOf = (tree, rel) => JSON.parse(fs.readFileSync(path.join(tree.root, rel), 'utf8'));

/** Un archivo gigante cuenta sus renglones; si se parte o se borra, da 0 y su renglón se saca. */
const giant = (rel) => ({ what: `renglones de ${rel}`, count: (t) => (t.code.has(rel) ? lineCount(t.code.get(rel)) : 0) });

const COUNTERS = {
  'code-lines': { what: 'líneas de código que no es prueba', count: (t) => linesOf(t, [...t.code.keys()]) },
  'copied-lines': { what: `renglones copiados tal cual, en bloques de ${BLOCK_LINES}`, count: (t) => copiedLines(t.code) },
  'copied-lines-outside-guard': { what: 'renglones copiados, sin la copia propia del freno de producción',
    count: (t) => copiedLines(new Map([...t.code].filter(([p]) => !p.startsWith(GUARD_COPY)))) },
  'repeated-functions': { what: 'grupos de funciones enteras repetidas', count: (t) => repeatedFunctions(t.code) },
  'direct-git-files': { what: 'archivos que llaman a git por su cuenta', count: (t) => matching(t, () => true, GIT_CALL) },
  'legacy-shims': { what: 'puentes de nombre viejo',
    count: (t) => [...t.code.values()].filter((x) => lineCount(x) <= 40 && /tycon-legacy-shim:/.test(x.slice(0, 400))).length },
  controls: { what: 'controles del inventario', count: (t) => dataOf(t, 'scripts/ci/controls-from-base.json').controls.length },
  'signature-files': { what: 'entradas del inventario que piden firma al cambiar',
    count: (t) => dataOf(t, 'scripts/ci/controls-from-base.json').controls.flatMap((c) => c.rules || []).filter((r) => r.sign_on_change).length },
  'signature-types': { what: 'tipos de firma del catálogo', count: (t) => require(path.join(t.root, 'scripts/lib/signatures.js')).ids().length },
  'signed-line-readers': { what: 'archivos que nombran el renglón «-signed» del registro de controles',
    count: (t) => matching(t, () => true, /-signed['"`]/) },
  'hook-files': { what: 'archivos de ganchos', count: (t) => paths(t, (p) => /^scripts\/hooks\/[^/]+$/.test(p)).length },
  'startup-hooks': { what: 'ganchos registrados al arrancar',
    // como los registra el aplicador de fábrica: los avisos que corre el gancho único no suman uno cada uno
    count: (t) => {
      const list = dataOf(t, 'scripts/setup/hooks-list.json');
      const A = require(path.join(t.root, 'scripts/setup/apply-hooks.js'));
      return A.withStartupDispatch({ active: list.hooks, known: [] }, { on: A.startupDispatchOn({}), list }).decision.active.filter((h) => h.event === 'SessionStart').length;
    } },
  'write-guards': { what: 'mecanismos que deciden si una escritura por consola pasa',
    count: (t) => paths(t, (p) => p.startsWith(`${PIPELINE}on-bash-write-`)).length },
  'write-guard-libraries': { what: 'bibliotecas del freno de escrituras', count: (t) => paths(t, (p) => inGate(p) && p.includes('/lib/')).length },
  'write-guard-lines': { what: 'líneas del freno de escrituras con sus bibliotecas', count: (t) => linesOf(t, paths(t, inGate)) },
  'command-reader-copies': { what: 'copias del lector de comandos', count: (t) => paths(t, (p) => p.endsWith('/shell-parse.js')).length },
  'upward-dependencies': { what: 'cargas que van a una capa de más arriba («layers» de los techos)', count: (t) => loads(t).upward.length,
    hint: '; para ver cuál: node scripts/ci/growth-census.js --pairs, acá y en main, y compará' },
  'unread-loads': { what: 'cargas de código cuya ruta no se puede leer', count: (t) => loads(t).unread },
  'giant-production-guard': giant('scripts/hooks/prod-access-guard.js'),
  'giant-coordination': giant('scripts/tools/coordination.js'),
  'giant-command-reader': giant('scripts/lib/shell-parse.js'),
  'giant-org-config': giant('scripts/lib/org-config.js'),
};

function count(root, tree = readTree(root)) {
  return Object.fromEntries(Object.entries(COUNTERS).map(([id, c]) => {
    let n;
    try { n = c.count(tree); } catch (e) { throw new Error(`no pude contar «${id}» (${c.what}): ${e.message}`); }
    if (!Number.isInteger(n)) throw new Error(`no pude contar «${id}» (${c.what}): dio ${n}`);
    return [id, n];
  }));
}

const readCeilings = (root) => dataOf({ root }, CEILINGS).counters;

const targetOf = (n, entry) => n + (entry.margin || 0);

/** { over, under }: `over` frena; `under` es un techo que ya se puede bajar. */
function compare(counts, ceilings) {
  const over = [];
  const under = [];
  for (const [id, n] of Object.entries(counts)) {
    const top = ceilings[id] && ceilings[id].ceiling;
    if (!Number.isInteger(top)) over.push(`${id}: cuenta ${n} y no tiene techo en ${CEILINGS}`);
    else if (n > top) over.push(`${id} (${COUNTERS[id].what}): ${n}, y su techo es ${top}; sobran ${n - top}${COUNTERS[id].hint || ''}`);
    else if (targetOf(n, ceilings[id]) < top) under.push(`${id}: ${n}, y su techo es ${top}`);
  }
  for (const id of Object.keys(ceilings)) if (!(id in counts)) over.push(`${id}: tiene techo en ${CEILINGS} y nadie lo cuenta`);
  return { over, under };
}

/** El texto con los techos cambiados a `next` (id → número), sin tocar nada más: cada pedido cambia sólo sus renglones. */
function withCeilings(text, next) {
  return Object.entries(next).reduce((t, [id, n]) => t.replace(new RegExp(`("${id}": \\{ "ceiling": )\\d+`), (_, head) => head + n), text);
}

function main(argv) {
  const options = argv.slice();
  const at = options.indexOf('--root');
  const root = path.resolve(at < 0 ? path.join(__dirname, '..', '..') : options.splice(at, 2)[1] || '');
  const mode = options.shift();
  if (options.length || (mode && !['--json', '--lower', '--take', '--pairs'].includes(mode))) {
    throw new Error('uso: growth-census.js [--root <dir>] [--json | --lower | --take | --pairs]');
  }
  const tree = readTree(root);
  const counts = count(root, tree);
  if (mode === '--json') { console.log(JSON.stringify(counts, null, 2)); return 0; }
  if (mode === '--pairs') { console.log(loads(tree).upward.join('\n')); return 0; }
  if (mode) {
    const old = readCeilings(root);
    const next = Object.fromEntries(Object.entries(counts).filter(([id]) => old[id]).map(([id, n]) => [id, targetOf(n, old[id])])
      .filter(([id, n]) => mode === '--take' || n < old[id].ceiling));
    const file = path.join(root, CEILINGS);
    fs.writeFileSync(file, withCeilings(fs.readFileSync(file, 'utf8'), next));
  }
  const ceilings = readCeilings(root);
  for (const [id, n] of Object.entries(counts)) {
    const c = ceilings[id] || {};
    console.log(`${String(n).padStart(8)}  techo ${String(c.ceiling ?? '—').padStart(7)}  libres ${String(Number.isInteger(c.ceiling) ? c.ceiling - n : '—').padStart(6)}  día 4 ${String(c.day4 ?? '—').padStart(7)}  ${COUNTERS[id].what}`);
  }
  const { over } = compare(counts, ceilings);
  for (const line of over) console.error(`❌ growth-census: ${line}`);
  return over.length ? 1 : 0;
}

if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error(`❌ growth-census: ${e.message}`); process.exitCode = 2; }
}

module.exports = { CEILINGS, COUNTERS, compare, copiedLines, count, readCeilings, repeatedFunctions, withCeilings };
