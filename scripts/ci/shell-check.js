#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * scripts/ci/shell-check.js — los guiones de shell del arnés, leídos antes de correr: frena sólo lo nuevo.
 *
 * POR QUÉ EXISTE. Un guion de bash que falla al correr deja pasar: el freno de seguridad tiene una trampa de error que
 * termina en «dejar pasar», y una asignación suelta que falla la dispara. Las restricciones del bash 3.2 de macOS
 * vivían sólo en comentarios. Este control mira tres cosas:
 *   - shellcheck (`-s bash -S warning`, sin SC1090/SC1091: un `source` con ruta variable no es un defecto), contra una
 *     línea de base por archivo y código (build/shellcheck/baseline.json): lo que ya estaba no frena, una cuenta mayor sí.
 *     La versión es fija (build/shellcheck/version): otra versión cuenta distinto, y entonces el commit dice «no revisado».
 *   - las formas que el bash 3.2 no entiende (`${x,,}`, `${x^^}`, `declare -A`, `local -n`, `mapfile`, `readarray`,
 *     `|&`), fuera de un comentario o de comillas simples: regla «bash4», en la misma línea de base (hoy, cero).
 *   - en los guiones de control (ganchos, scripts/ci, scripts/production, el instalador, .githooks), un renglón nuevo o
 *     cambiado con `|| true` o `2>/dev/null` pide su motivo: `# tolera: <motivo>` en el mismo renglón o en el anterior.
 *     Regla «tolera»: no tiene línea de base (los renglones de antes no cuentan: sólo mira los que cambian).
 *
 * QUÉ MIRA. Los .sh versionados que no son prueba, fixture ni vendor, y los guiones de .githooks/.
 *
 * Uso:
 *   node scripts/ci/shell-check.js check [--staged] [--base <rev>] [--root <repo>] [--ci]
 *       --staged     sólo lo que trae el commit, leído del índice (también la línea de base)
 *       --base <rev> sin --staged: marca los renglones cambiados desde <rev> y mira la regla «tolera» sobre ellos
 *       --ci         shellcheck tiene que estar, con la versión fija: si no, es «no medido» (la CI frena)
 *       --shellcheck <ruta>  ese shellcheck y no otro (si no está, no hay); sin la opción, se busca en el PATH
 *   node scripts/ci/shell-check.js update [--allow-increase] [--root <repo>]
 *   node scripts/ci/shell-check.js parse (--docker <imagen> | --bash <ruta>) [--root <repo>]
 *       `bash -n` con ese intérprete (el bash 3.2 de verdad) sobre todos los guiones del alcance
 *
 * Salida: 0 verde · 1 hay algo nuevo · 2 argumentos · 3 no medido · 4 sin shellcheck (o con otra versión) fuera de la
 * CI: el pre-commit lo dice como «no revisado» y deja pasar, porque la CI lo mira siempre.
 * Sin shellcheck fuera de la CI, las formas de bash 4 y la regla «tolera» se miden igual (no usan el programa): un
 * hallazgo de ellas sale 1 y frena el commit; sin hallazgos sale 4, porque la parte de shellcheck quedó sin mirar. Los
 * avisos de shellcheck de la línea de base no se comparan entonces: sin el programa no se ven, y no son «de más».
 *
 * Cada proceso que lanza lleva tope de tiempo: git, 60 s; la versión de shellcheck, 60 s; shellcheck y el intérprete de
 * `parse`, 5 min (el árbol entero tarda medio minuto). Uno que lo pasa es «no medido» (3), nunca verde. `--cap-ms <ms>`
 * los cambia todos (lo usan las pruebas; el gancho y la CI corren sin él).
 *
 * Casos: scripts/tests/shell-check.test.js · scripts/tests/public-ci.test.sh
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const NOT_MEASURED = 3;
const NO_TOOL = 4;
const EXCLUDED = ['SC1090', 'SC1091'];
const UPDATE_CMD = 'node scripts/ci/shell-check.js update';
const INSTALL_HINT = 'instalalo con «brew install shellcheck» (Mac), «apt-get install shellcheck» (Linux) o «winget install koalaman.shellcheck» (Windows), en la versión de build/shellcheck/version';
const GITHOOKS = ['.githooks/pre-commit', '.githooks/pre-commit-checks', '.githooks/pre-push'];

class NotMeasured extends Error {}
class NoTool extends NotMeasured {}

const SHORT_CAP_MS = 60000;
const LONG_CAP_MS = 300000;
let capOverride = null;

/**
 * Un proceso con tope. El que lo pasa, o el que corta una señal, no contestó: es «no medido» acá mismo, para que quien
 * tolera una falla de git («ese archivo no está en esa revisión») no lea un git cortado como si hubiera contestado.
 */
function launch(cmd, args, capMs, opts = {}) {
  const cap = capOverride || capMs;
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true, ...opts, timeout: cap });
  if (r.error && r.error.code === 'ETIMEDOUT') throw new NotMeasured(`${path.basename(cmd)} pasó su tope de ${cap / 1000} s`);
  if (r.signal) throw new NotMeasured(`a ${path.basename(cmd)} lo cortó una señal (${r.signal})`);
  return r;
}

const norm = (rel) => String(rel).replace(/\\/g, '/');

/** Un guion del alcance: .sh versionado sin pruebas, fixtures, vendor ni node_modules, o un guion de .githooks. */
function inScope(rel) {
  const r = norm(rel);
  if (GITHOOKS.includes(r)) return true;
  if (!/\.sh$/.test(r)) return false;
  if (/(^|\/)(tests?|fixtures|vendor|node_modules)\//.test(r)) return false;
  return !/\.test\.sh$/.test(r);
}

/** Un guion de control: donde un `|| true` o un `2>/dev/null` nuevo puede apagar lo que el control mira. */
function isControl(rel) {
  const r = norm(rel);
  if (!inScope(r)) return false;
  return r.startsWith('.githooks/') || r === 'scripts/install-tycon-hooks.sh'
    || /^scripts\/(hooks|ci|production)\/[^/]+\.sh$/.test(r);
}

/** El renglón sin el comentario del final ni lo que va entre comillas simples (ahí nada se expande). */
function codeOf(line) {
  if (/^\s*#/.test(line)) return '';
  let out = '';
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote === "'") { if (c === "'") quote = null; continue; }
    if (c === '\\' && quote !== "'") { out += c + (line[i + 1] || ''); i++; continue; }
    if (c === "'" && quote === null) { quote = "'"; continue; }
    if (c === '"') quote = quote === '"' ? null : '"';
    if (c === '#' && quote === null && (i === 0 || /\s/.test(line[i - 1]))) break;
    out += c;
  }
  return out;
}
/** Lo mismo, sin lo que va entre comillas dobles: para las formas que adentro son texto. */
function codeOutsideQuotes(code) {
  return code.replace(/"(?:\\.|[^"\\])*"/g, '""');
}

// El código sin el texto de las comillas dobles, más lo que va adentro de cada sustitución de comando (`$(…)` o
// `…` entre comillas dobles es código: `"$(cmd || true)"` tapa la falla igual que sin comillas). Cada sustitución va
// en su propio renglón, para que una forma al principio de ella se lea como el principio de un comando.
function withSubstitutions(code) {
  const subs = [];
  const re = /\$\(([^()]*(?:\([^()]*\)[^()]*)*)\)|`([^`]*)`/g;
  let m;
  while ((m = re.exec(code))) subs.push(m[1] !== undefined ? m[1] : m[2]);
  return [codeOutsideQuotes(code), ...subs].join('\n');
}

const BASH4 = [
  { re: /\$\{[#!]?(?:[A-Za-z_][A-Za-z0-9_]*|[0-9]+|[@*])(?:\[[^\]]*\])?(,,?|\^\^?)[^}]*\}/, what: (m) => `\${…${m[1]}} (cambio de mayúsculas de bash 4)`, quoted: true },
  { re: /(^|[\s;&|(])(declare|typeset|local)(?:\s+[-+][A-Za-z]+)*?\s+-[A-Za-z]*([An])[A-Za-z]*\b/, what: (m) => `${m[2]} -${m[3]} (bash 4)` },
  // mapfile/readarray como comando: al principio del renglón, después de un separador (; & | ( ` o el `)` de un caso
  // de case), o de lo que abre un comando (`{`, también pegado a `f()`, `!`, then, do, else, if, elif, while, until,
  // time, command, builtin, exec); con asignaciones delante (`IFS= mapfile`, `LC_ALL=C readarray`), que siguen siendo
  // el mismo comando
  { re: /(?:(?:^|[;&|(`)])\s*|(?:^|[\s;&|()])(?:[{!]|then|do|else|if|elif|while|until|time|command|builtin|exec)\s+)(?:(?:time|command|builtin|exec|!)\s+|[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s;&|'"]*)\s+)*(mapfile|readarray)(\s|$)/m, what: (m) => `${m[1]} (bash 4)` },
  { re: /\|&/, what: () => '|& (bash 4)' },
];

/** Las formas de bash 4 de un texto: [{ line, col, rule: 'bash4', message }]. */
function bash4Findings(text) {
  const out = [];
  String(text).split('\n').forEach((line, i) => {
    const code = codeOf(line);
    if (!code) return;
    const bare = withSubstitutions(code);
    for (const f of BASH4) {
      const m = f.re.exec(f.quoted ? code : bare);
      if (m) { out.push({ line: i + 1, col: 1, rule: 'bash4', message: `forma que el bash 3.2 de macOS no entiende: ${f.what(m)}` }); break; }
    }
  });
  return out;
}

const TOLERATE = /\|\|\s*true\b|2>\s*\/dev\/null/;
const REASON = /#\s*tolera:\s*\S/;
// el motivo del renglón anterior cubre al siguiente sólo si ese renglón es nada más el comentario: el de un renglón de
// código es suyo
const REASON_LINE = /^\s*#\s*tolera:\s*\S/;
/** Los renglones cambiados de un guion de control que toleran una falla sin decir por qué. */
function tolerateFindings(text, lines) {
  const rows = String(text).split('\n');
  const out = [];
  for (const n of [...lines].sort((a, b) => a - b)) {
    const line = rows[n - 1];
    if (line === undefined || !TOLERATE.test(withSubstitutions(codeOf(line)))) continue;
    if (REASON.test(line) || (n > 1 && REASON_LINE.test(rows[n - 2]))) continue;
    out.push({ line: n, col: 1, rule: 'tolera', message: '`|| true` o `2>/dev/null` sin motivo: si es a propósito, «# tolera: <motivo>» en el renglón o en el anterior' });
  }
  return out;
}

function shellcheckBin(own) {
  // una ruta dada (--shellcheck) manda: si no está, no hay shellcheck (no se busca otro)
  if (own) return fs.existsSync(own) ? own : null;
  for (const dir of String(process.env.PATH || '').split(path.delimiter).concat(['/opt/homebrew/bin', '/usr/local/bin'])) {
    if (!dir) continue;
    for (const name of process.platform === 'win32' ? ['shellcheck.exe', 'shellcheck.cmd'] : ['shellcheck']) {
      const p = path.join(dir, name);
      try { if (fs.statSync(p).isFile()) return p; } catch { /* sigue */ }
    }
  }
  return null;
}

function pinnedVersion(root, text) {
  const raw = text !== undefined ? text : (() => { try { return fs.readFileSync(path.join(root, 'build', 'shellcheck', 'version'), 'utf8'); } catch { return null; } })();
  const v = raw && String(raw).trim();
  if (!v || !/^\d+\.\d+\.\d+$/.test(v)) throw new NotMeasured('falta la versión fija de shellcheck (build/shellcheck/version)');
  return v;
}

/** shellcheck listo para usar, con la versión fija; si no, NoTool (fuera de la CI) o NotMeasured (en la CI). */
function shellcheckTool(opts, pinned) {
  const bin = shellcheckBin(opts.shellcheck);
  const Err = opts.ci ? NotMeasured : NoTool;
  if (!bin) throw new Err(`no revisado: no encuentro shellcheck; ${INSTALL_HINT}`);
  const r = launch(bin, ['--version'], SHORT_CAP_MS, { killSignal: 'SIGKILL' });
  const m = /version:\s*(\S+)/.exec(String(r.stdout || ''));
  if (r.status !== 0 || !m) throw new Err(`no revisado: shellcheck (${bin}) no dice su versión`);
  if (m[1] !== pinned) throw new Err(`no revisado: shellcheck ${m[1]} cuenta distinto que la ${pinned} de la línea de base; ${INSTALL_HINT}`);
  return bin;
}

/** Los avisos de shellcheck de `items` ([{ rel, abs }]): [{ file, line, col, rule, message }]. */
function shellcheckFindings(bin, items) {
  if (!items.length) return [];
  const byAbs = new Map(items.map((it) => [path.resolve(it.abs), it.rel]));
  const out = [];
  for (let i = 0; i < items.length; i += 200) {
    const batch = items.slice(i, i + 200);
    const r = launch(bin, ['--norc', '-s', 'bash', '-S', 'warning', '-e', EXCLUDED.join(','), '-f', 'json1', ...batch.map((b) => b.abs)],
      LONG_CAP_MS, { killSignal: 'SIGKILL' });
    // 0 sin avisos, 1 con avisos; cualquier otro código o una salida que no es JSON es «no medido»
    if (r.error || (r.status !== 0 && r.status !== 1)) throw new NotMeasured(`shellcheck no pudo correr: ${String(r.stderr || (r.error && r.error.message) || r.status).trim().split('\n')[0]}`);
    let doc;
    if (r.status === 1 && !String(r.stdout || '').trim()) throw new NotMeasured('shellcheck salió 1 sin decir qué encontró');
    try { doc = JSON.parse(r.stdout || '{"comments":[]}'); } catch (e) { throw new NotMeasured(`shellcheck no devolvió JSON: ${e.message}`); }
    for (const c of doc.comments || []) {
      const rel = byAbs.get(path.resolve(c.file));
      if (!rel) throw new NotMeasured(`shellcheck nombró un archivo que no le pasé: ${c.file}`);
      out.push({ file: rel, line: c.line, col: c.column, rule: `SC${c.code}`, message: String(c.message).replace(/\s+/g, ' ') });
    }
  }
  return out;
}

function sortFindings(list) {
  return list.sort((a, b) => (a.file === b.file ? a.line - b.line || a.col - b.col : a.file < b.file ? -1 : 1));
}
function sortDeep(o) {
  const out = {};
  for (const k of Object.keys(o).sort()) out[k] = o[k] && typeof o[k] === 'object' ? sortDeep(o[k]) : o[k];
  return out;
}
/** `{ <archivo>: { <regla>: <cuenta> } }`, sin la regla «tolera» (no tiene línea de base). */
function countsOf(findings) {
  const c = {};
  for (const f of findings) {
    if (f.rule === 'tolera') continue;
    c[f.file] = c[f.file] || {};
    c[f.file][f.rule] = (c[f.file][f.rule] || 0) + 1;
  }
  return sortDeep(c);
}
function compare(base, counts, files) {
  const news = [];
  const stale = [];
  for (const file of files) {
    const b = base[file] || {};
    const c = counts[file] || {};
    for (const rule of new Set([...Object.keys(b), ...Object.keys(c)])) {
      const was = b[rule] || 0;
      const now = c[rule] || 0;
      if (now > was) news.push({ file, rule, base: was, now });
      else if (now < was) stale.push({ file, rule, base: was, now });
    }
  }
  return { news, stale };
}

/** La línea de base sin los avisos de shellcheck: lo que se compara cuando el programa no corrió. */
function withoutShellcheck(files) {
  const out = {};
  for (const [file, rules] of Object.entries(files)) {
    const own = Object.fromEntries(Object.entries(rules || {}).filter(([rule]) => !/^SC\d+$/.test(rule)));
    if (Object.keys(own).length) out[file] = own;
  }
  return out;
}

const baselinePath = (root) => path.join(root, 'build', 'shellcheck', 'baseline.json');
function readBaseline(text, where) {
  let b;
  try { b = JSON.parse(text); } catch (e) { throw new NotMeasured(`la línea de base (${where}) no es JSON válido: ${e.message}`); }
  if (!b || typeof b.files !== 'object' || Array.isArray(b.files)) throw new NotMeasured(`la línea de base (${where}) no trae «files»`);
  return b.files;
}
function writeBaseline(root, counts, previous) {
  const doc = {
    _doc: 'Los avisos de shellcheck (y las formas de bash 4) que ya estaban, por archivo y regla: no frenan. Sólo baja; subir es un cambio a la vista (node scripts/ci/shell-check.js update --allow-increase). «motivos» dice por qué se quedan los que se miraron uno por uno. Ver scripts/ci/shell-check.js.',
    version: 1,
    motivos: (previous && previous.motivos) || {},
    files: sortDeep(counts),
  };
  fs.mkdirSync(path.dirname(baselinePath(root)), { recursive: true });
  fs.writeFileSync(baselinePath(root), `${JSON.stringify(doc, null, 2)}\n`);
}

function git(root, args, { allowFail = false } = {}) {
  // sin SIGKILL: con la señal de siempre git borra su candado del índice antes de salir
  const r = launch('git', ['-C', root, '-c', 'core.quotepath=false', ...args], SHORT_CAP_MS);
  if (r.error) throw new NotMeasured(`no pude correr git ${args[0]}: ${r.error.message}`);
  if (r.status !== 0) {
    if (allowFail) return null;
    throw new NotMeasured(`git ${args[0]} falló: ${String(r.stderr).trim().split('\n')[0]}`);
  }
  return r.stdout;
}
const trackedInScope = (root) => git(root, ['ls-files', '-z']).split('\0').filter(Boolean).filter(inScope).sort();

function carryRenames(baseFiles, nameStatus) {
  const out = { ...baseFiles };
  const parts = String(nameStatus || '').split('\0');
  for (let i = 0; i + 2 < parts.length; i += 3) {
    const [kind, from, to] = [parts[i], parts[i + 1], parts[i + 2]];
    if (/^R/.test(kind) && out[from] && !out[to]) out[to] = out[from];
  }
  return out;
}

function report({ findings, news, stale, changed, increases, scanned, tolerate, tolerateBlind, notReviewed }) {
  const lines = [];
  if (notReviewed) lines.push(`⚠️ shellcheck: ${notReviewed}`);
  if (tolerateBlind) lines.push('⚠️ shellcheck: la regla «tolera» no se midió: sin --staged ni --base no hay renglones cambiados');
  for (const u of increases) lines.push(`⚠️ shellcheck: la línea de base sube — ${u.file} · ${u.rule}: +${u.now - u.base} (${u.base} → ${u.now}). Queda a la vista en este cambio.`);
  if (stale.length) {
    lines.push('⚠️ shellcheck: la línea de base quedó más alta que lo que hay (avisa, no frena):');
    for (const s of stale) lines.push(`   ${s.file} · ${s.rule}: ${s.base} en la línea de base, ${s.now} hoy`);
    lines.push(`   Bajala con: ${UPDATE_CMD}`);
  }
  if (!news.length && !tolerate.length && notReviewed) {
    lines.push(`▸ shellcheck: las formas de bash 4 y la regla «tolera» sí se miraron: sin nada nuevo (${scanned} guion(es) mirado(s))`);
    return { text: lines.join('\n'), code: NO_TOOL };
  }
  if (!news.length && !tolerate.length) {
    lines.push(`✅ shellcheck: sin avisos nuevos (${scanned} guion(es) mirado(s))`);
    return { text: lines.join('\n'), code: 0 };
  }
  if (news.length) {
    lines.push(`❌ shellcheck: ${news.reduce((a, n) => a + n.now - n.base, 0)} aviso(s) nuevo(s) que la línea de base no tiene:`);
    for (const n of news) {
      lines.push(`   ${n.file} · ${n.rule}: ${n.now} (la línea de base tiene ${n.base})`);
      for (const f of findings.filter((x) => x.file === n.file && x.rule === n.rule)) {
        const mark = changed.has(f.file) && changed.get(f.file).has(f.line) ? '  ← renglón del cambio' : '';
        lines.push(`     ${f.file}:${f.line}:${f.col}  ${f.rule}  ${f.message}${mark}`);
      }
    }
    lines.push(`   Arreglalo. Si es a propósito, sumalo a la línea de base a la vista: ${UPDATE_CMD} --allow-increase`);
  }
  if (tolerate.length) {
    lines.push(`❌ shellcheck: ${tolerate.length} renglón(es) de un guion de control que tapan una falla sin decir por qué:`);
    for (const f of tolerate) lines.push(`     ${f.file}:${f.line}  tolera  ${f.message}`);
  }
  return { text: lines.join('\n'), code: 1 };
}

function check(opts) {
  const { root, staged, base } = opts;
  const { changedLines } = require('./new-quality-findings.js');
  const pinnedText = staged ? git(root, ['show', ':build/shellcheck/version'], { allowFail: true }) : undefined;
  let files;
  let baseFiles;
  let increases = [];
  let changed = new Map();
  let items;
  let tmp = null;
  if (staged) {
    files = git(root, ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']).split('\0').filter(Boolean).filter(inScope).sort();
    if (!files.length) return 0;
    const idx = git(root, ['show', ':build/shellcheck/baseline.json'], { allowFail: true });
    if (idx === null) throw new NotMeasured('no hay línea de base en el índice (build/shellcheck/baseline.json)');
    baseFiles = readBaseline(idx, 'el índice');
    const head = git(root, ['show', 'HEAD:build/shellcheck/baseline.json'], { allowFail: true });
    if (head !== null) increases = compare(readBaseline(head, 'HEAD'), baseFiles, [...new Set([...Object.keys(readBaseline(head, 'HEAD')), ...Object.keys(baseFiles)])]).news;
    changed = changedLines(git(root, ['diff', '--cached', '-U0', '--no-color', '--no-ext-diff']));
    baseFiles = carryRenames(baseFiles, git(root, ['diff', '--cached', '--name-status', '-M', '-z', '--diff-filter=R']));
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shell-check-'));
    try {
      items = files.map((f) => {
        const abs = path.join(tmp, f);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, git(root, ['show', `:${f}`]));
        return { rel: f, abs };
      });
    } catch (e) { // un git cortado a mitad de camino no deja la carpeta atrás
      fs.rmSync(tmp, { recursive: true, force: true });
      throw e;
    }
  } else {
    files = trackedInScope(root);
    if (!fs.existsSync(baselinePath(root))) throw new NotMeasured('falta la línea de base (build/shellcheck/baseline.json)');
    baseFiles = readBaseline(fs.readFileSync(baselinePath(root), 'utf8'), 'build/shellcheck/baseline.json');
    if (base) {
      // desde el ancestro común: lo que main cambió después no es del pedido. Una base que no resuelve no mide nada:
      // la regla «tolera» se quedaría sin renglones y saldría verde sin haber mirado.
      const from = git(root, ['merge-base', base, 'HEAD'], { allowFail: true });
      if (from === null || !from.trim()) throw new NotMeasured(`la base ${base} no resuelve o no tiene ancestro común con HEAD`);
      const mb = from.trim();
      const old = git(root, ['show', `${mb}:build/shellcheck/baseline.json`], { allowFail: true });
      if (old !== null) { const o = readBaseline(old, mb); increases = compare(o, baseFiles, [...new Set([...Object.keys(o), ...Object.keys(baseFiles)])]).news; }
      changed = changedLines(git(root, ['diff', '-U0', '--no-color', '--no-ext-diff', mb, 'HEAD']));
      baseFiles = carryRenames(baseFiles, git(root, ['diff', '--name-status', '-M', '-z', '--diff-filter=R', mb, 'HEAD']));
    }
    items = files.map((f) => ({ rel: f, abs: path.join(root, f) }));
  }
  try {
    const pinned = pinnedVersion(root, pinnedText === null ? '' : pinnedText);
    // sin shellcheck fuera de la CI, lo que no lo usa se mide igual: un hallazgo propio frena aunque falte el programa
    let bin = null;
    let notReviewed = null;
    try { bin = shellcheckTool(opts, pinned); } catch (e) { if (!(e instanceof NoTool)) throw e; notReviewed = e.message; }
    const findings = bin ? shellcheckFindings(bin, items) : [];
    const tolerate = [];
    for (const it of items) {
      const text = fs.readFileSync(it.abs, 'utf8');
      for (const f of bash4Findings(text)) findings.push({ file: it.rel, ...f });
      if (isControl(it.rel) && changed.has(it.rel)) for (const f of tolerateFindings(text, changed.get(it.rel))) tolerate.push({ file: it.rel, ...f });
    }
    sortFindings(findings);
    const scope = staged ? files : [...new Set([...files, ...Object.keys(baseFiles)])].sort();
    const measured = bin ? baseFiles : withoutShellcheck(baseFiles);
    const { news, stale } = compare(measured, countsOf(findings), scope);
    const out = report({ findings, news, stale, changed, increases, scanned: files.length, tolerate, tolerateBlind: !staged && !base, notReviewed });
    console.log(out.text);
    return out.code;
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function update(opts) {
  const { root } = opts;
  const files = trackedInScope(root);
  let previous = null;
  if (fs.existsSync(baselinePath(root))) {
    previous = JSON.parse(fs.readFileSync(baselinePath(root), 'utf8'));
    readBaseline(JSON.stringify(previous), 'build/shellcheck/baseline.json');
  }
  const baseFiles = (previous && previous.files) || {};
  const bin = shellcheckTool({ ...opts, ci: true }, pinnedVersion(root));
  const items = files.map((f) => ({ rel: f, abs: path.join(root, f) }));
  const findings = shellcheckFindings(bin, items);
  for (const it of items) for (const f of bash4Findings(fs.readFileSync(it.abs, 'utf8'))) findings.push({ file: it.rel, ...f });
  const counts = countsOf(findings);
  const ups = compare(baseFiles, counts, [...new Set([...Object.keys(baseFiles), ...Object.keys(counts)])].sort()).news;
  if (ups.length && !opts.allowIncrease) {
    console.log('❌ shellcheck: la línea de base subiría y no la subo sin --allow-increase:');
    for (const u of ups) console.log(`   ${u.file} · ${u.rule}: ${u.base} → ${u.now}`);
    return 1;
  }
  writeBaseline(root, counts, previous);
  const total = (o) => Object.values(o).reduce((a, r) => a + Object.values(r).reduce((x, y) => x + y, 0), 0);
  console.log(`✅ shellcheck: línea de base escrita: ${total(counts)} aviso(s) en ${Object.keys(counts).length} archivo(s) (antes ${total(baseFiles)})`);
  return 0;
}

/**
 * La imagen con la que corre `parse --docker`: la pedida, si está en la máquina; si no, la que está con su misma huella
 * bajada de otra fuente (cuando public.ecr.aws niega, el workflow la baja de mirror.gcr.io o de Docker Hub: T-1782). La
 * huella es el contenido de la imagen: con la misma, es la misma imagen, se llame como se llame. Sin huella en el nombre
 * pedido, o sin ninguna con esa huella, la pedida tal cual: docker dice entonces que no está, y el paso es «no medido».
 */
function localImage(ref) {
  const huella = (String(ref).match(/@(sha256:[0-9a-f]{64})$/) || [])[1];
  if (!huella) return ref;
  if (launch('docker', ['image', 'inspect', '--format', '{{.Id}}', ref], SHORT_CAP_MS).status === 0) return ref;
  const r = launch('docker', ['images', '--digests', '--format', '{{.Repository}}@{{.Digest}}'], SHORT_CAP_MS);
  if (r.error || r.status !== 0) return ref;
  const otra = String(r.stdout || '').split('\n').map((l) => l.trim()).find((l) => !l.startsWith('<none>@') && l.endsWith(`@${huella}`));
  return otra || ref;
}

/** `bash -n` con el bash 3.2 de verdad: el de una imagen de contenedor o uno de la máquina. */
function parse(opts) {
  const { root } = opts;
  const files = trackedInScope(root);
  const image = opts.docker ? localImage(opts.docker) : null;
  if (image && image !== opts.docker) console.log(`bash 3.2 de ${image}: la misma huella que ${opts.docker}, bajada de otra fuente`);
  // el intérprete recibe los nombres y dice cuáles no parsean; la versión va primero, para que se vea cuál corrió. Cada
  // archivo lo lee el mismo intérprete (`$BASH`), no el primer bash del PATH, y la ruta no se escribe adentro del guion
  const script = 'echo "bash ${BASH_VERSION}"; case "${BASH_VERSION}" in 3.2.*) ;; *) echo "no es bash 3.2" >&2; exit 3 ;; esac; rc=0; for f in "$@"; do "$BASH" -n "$f" 2>&1 || { echo "✖ $f"; rc=1; }; done; exit $rc';
  let cmd;
  let args;
  if (opts.docker) { cmd = 'docker'; args = ['run', '--rm', '--pull', 'never', '--network', 'none', '-v', `${root}:/w:ro`, '-w', '/w', image, 'bash', '-c', script, '_', ...files]; }
  else if (opts.bash) { cmd = opts.bash; args = ['-c', script, '_', ...files.map((f) => path.join(root, f))]; }
  else throw new NotMeasured('parse pide --docker <imagen> o --bash <ruta>');
  const r = launch(cmd, args, LONG_CAP_MS, { cwd: root, killSignal: 'SIGKILL' });
  const out = `${r.stdout || ''}${r.stderr || ''}`.trim();
  if (r.error) throw new NotMeasured(`no pude correr ${cmd}: ${r.error.message}`);
  // sin el renglón «bash <versión>» el intérprete ni arrancó (docker sin servicio, la imagen que no está)
  if (!/^bash \d/.test(out)) throw new NotMeasured(`${cmd} no arrancó el intérprete: ${out.split('\n')[0] || `salió ${r.status}`}${opts.docker ? ` (la imagen se baja antes con: docker pull ${opts.docker})` : ''}`);
  if (r.status === 3 || !/^bash 3\.2\./.test(out)) throw new NotMeasured(`el intérprete no es bash 3.2: ${out.split('\n')[0]}`);
  if (r.status === 0) { console.log(`✅ bash 3.2: ${files.length} guion(es) se leen sin error (${out.split('\n')[0]})`); return 0; }
  if (r.status !== 1) throw new NotMeasured(`${cmd} salió ${r.status}: ${out.split('\n').slice(-1)[0]}`);
  console.log(`❌ bash 3.2: hay guiones que el bash 3.2 no puede leer:\n${out.split('\n').slice(1).map((l) => `   ${l}`).join('\n')}`);
  return 1;
}

function parseArgs(argv) {
  const opts = { cmd: argv[0], root: process.cwd() };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--staged') opts.staged = true;
    else if (a === '--ci') opts.ci = true;
    else if (a === '--allow-increase') opts.allowIncrease = true;
    else if (a === '--root' && argv[i + 1]) opts.root = path.resolve(argv[++i]);
    else if (a === '--base' && argv[i + 1]) opts.base = argv[++i];
    else if (a === '--docker' && argv[i + 1]) opts.docker = argv[++i];
    else if (a === '--bash' && argv[i + 1]) opts.bash = argv[++i];
    else if (a === '--shellcheck' && argv[i + 1] !== undefined) opts.shellcheck = argv[++i];
    else if (a === '--cap-ms' && /^[1-9]\d{0,8}$/.test(argv[i + 1] || '')) opts.capMs = Number(argv[++i]);
    else return null;
  }
  if (opts.staged && opts.base) return null;
  return ['check', 'update', 'parse'].includes(opts.cmd) ? opts : null;
}

function main(argv) {
  const opts = parseArgs(argv);
  if (!opts) {
    console.error('uso: shell-check.js check [--staged | --base <rev>] [--ci] [--root <repo>] · update [--allow-increase] [--root <repo>] · parse (--docker <imagen> | --bash <ruta>) [--root <repo>]');
    return 2;
  }
  capOverride = opts.capMs || null;
  try {
    if (opts.cmd === 'parse') return parse(opts);
    return opts.cmd === 'update' ? update(opts) : check(opts);
  } catch (e) {
    if (!(e instanceof NotMeasured)) e.message = `falló el control: ${e.message}`;
    console.log(`⚠️ shellcheck: no medido — ${e.message}`);
    return e instanceof NoTool ? NO_TOOL : NOT_MEASURED;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { inScope, isControl, codeOf, bash4Findings, tolerateFindings, countsOf, compare, carryRenames, localImage, NOT_MEASURED, NO_TOOL };
