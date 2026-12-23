#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * scripts/ci/lint-baseline.js — el lint de corrección del arnés (ESLint), contra una línea de base: frena sólo lo nuevo.
 *
 * POR QUÉ EXISTE. Un error que sólo aparece al correr (una variable sin definir, un require a un archivo que no está,
 * una expresión que puede colgarse) apaga un freno sin que nadie se entere: los ganchos dejan pasar ante una excepción.
 * Las reglas (build/lint/rules.cjs) son sólo de corrección. Lo que ya había cuando entraron está en
 * build/lint/baseline.json, por archivo y regla, y no frena: frena una cuenta mayor que la de la línea de base.
 *
 * QUÉ MIRA. Los .js y .cjs versionados de scripts/, skills/tycon-pipeline/scripts/, build/ e integrations/, sin pruebas,
 * fixtures, vendor, node_modules ni guiones de la herramienta Workflow (`inScope`).
 *
 * LAS HERRAMIENTAS. ESLint y sus complementos, con las versiones exactas de build/lint/package.json. Se buscan en
 * build/lint/node_modules (donde las deja el workflow de la CI) y, si no, en la carpeta compartida de la máquina,
 * <estado del arnés>/tools/lint/<hash del package-lock>/, que usan todas las copias de trabajo. En un commit, si no
 * están, se instalan solas una vez: `npm ci --ignore-scripts` en una carpeta temporal al
 * lado, que se renombra al terminar; dos instalaciones a la vez no se pisan y una cortada no deja nada con el nombre
 * final. Si la instalación no se puede hacer, el commit pasa diciendo «no revisado», porque la CI
 * lo mira siempre.
 *
 * Uso:
 *   node scripts/ci/lint-baseline.js check [--staged] [--root <repo>] [--base <rev>] [--config-from <rev>] [--read-only | --ci]
 *       --staged     sólo lo que trae el commit, leído del índice; la línea de base también, del índice
 *       --base <rev> sin --staged: marca los renglones que cambiaron desde <rev> y dice si la línea de base subió
 *       --config-from <rev>  las reglas de esa revisión (la base de un pedido): un pedido no se mide con las suyas
 *       --file <ruta> un solo archivo del árbol contra la línea de base, sin instalar nada (el chequeo de después de cada
 *                    edición): marca los renglones que cambiaron desde HEAD, o todos si el archivo no está rastreado;
 *                    sin herramientas sale 4
 *       --read-only  no instala nada (el pre-commit en su modo de sólo lectura)
 *       --ci         las herramientas tienen que estar; no instala (public-ci.sh: no usa la red)
 *   node scripts/ci/lint-baseline.js update [--allow-increase] [--root <repo>]
 *       reescribe la línea de base con lo que hay. Bajar, siempre; subir, sólo con --allow-increase
 *   node scripts/ci/lint-baseline.js install [--root <repo>]
 *       instala las herramientas en la carpeta compartida de la máquina, si no están
 *
 * Salida: 0 verde · 1 hay hallazgos nuevos (o `update` que subiría sin permiso) · 2 argumentos · 3 no medido (sin
 * herramientas, ESLint que no corre, línea de base ilegible) · 4 sin herramientas, con --file. «No medido» nunca sale 0.
 *
 * Casos: scripts/tests/lint-baseline.test.js · scripts/tests/public-ci.test.sh
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { createRequire } = require('module');
const { runGit } = require('../lib/clean-git-env.js');

const SCOPE_DIRS = ['scripts/', 'skills/tycon-pipeline/scripts/', 'build/', 'integrations/'];
const INSTALL_TIMEOUT_MS = 120000;
const STALE_TEMP_MS = 10 * 60 * 1000;
const NOT_MEASURED = 3;
const NO_TOOLS = 4;
const UPDATE_CMD = 'node scripts/ci/lint-baseline.js update';
const INSTALL_CMD = 'node scripts/ci/lint-baseline.js install';

class NotMeasured extends Error {}
/** Faltan las herramientas en un chequeo de un archivo: no es una falla, las instala y las mira el commit. */
class NoTools extends NotMeasured {}

/**
 * Un archivo del alcance: .js o .cjs de las cuatro carpetas, sin pruebas, fixtures, vendor ni node_modules. Un
 * `.workflow.js` tampoco: es el cuerpo de un guion de la herramienta Workflow (`export` y `return` arriba), no Node.
 */
function inScope(rel) {
  const r = String(rel).replace(/\\/g, '/');
  if (!/\.c?js$/.test(r) || /\.workflow\.js$/.test(r)) return false;
  if (!SCOPE_DIRS.some((d) => r.startsWith(d))) return false;
  if (/(^|\/)(tests?|fixtures|vendor|node_modules)\//.test(r)) return false;
  return !/\.test\.c?js$/.test(r);
}

const lintDir = (root) => path.join(root, 'build', 'lint');
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);

/** La carpeta compartida de la máquina para esta versión de las herramientas (cambia el lock, cambia la carpeta). */
function sharedToolsDir(home, lockText) {
  const { stateDir } = require('../setup/harness/tycon-home.js');
  return path.join(stateDir(home), 'tools', 'lint', sha(lockText));
}

function pinnedEslint(root) {
  return JSON.parse(fs.readFileSync(path.join(lintDir(root), 'package.json'), 'utf8')).dependencies.eslint;
}

/** Un `node_modules` con el ESLint de la versión fija, o null. */
function toolsAt(nodeModules, pinned) {
  try {
    return JSON.parse(fs.readFileSync(path.join(nodeModules, 'eslint', 'package.json'), 'utf8')).version === pinned ? nodeModules : null;
  } catch { return null; }
}

/** Dónde están las herramientas: build/lint/node_modules del repo o la carpeta compartida de la máquina. */
function findTools({ root, home }) {
  const pinned = pinnedEslint(root);
  const local = toolsAt(path.join(lintDir(root), 'node_modules'), pinned);
  if (local) return local;
  const lock = fs.readFileSync(path.join(lintDir(root), 'package-lock.json'), 'utf8');
  return toolsAt(path.join(sharedToolsDir(home, lock), 'node_modules'), pinned);
}

/** Instala las herramientas en la carpeta compartida. `{ ok, dir }` o `{ ok: false, reason }`; nunca tira. */
function installTools({ root, home, timeoutMs = INSTALL_TIMEOUT_MS, log = (m) => process.stderr.write(`${m}\n`) }) {
  let tmp = null;
  try {
    const found = findTools({ root, home });
    if (found) return { ok: true, dir: found, already: true };
    const lock = fs.readFileSync(path.join(lintDir(root), 'package-lock.json'), 'utf8');
    const pinned = pinnedEslint(root);
    const final = sharedToolsDir(home, lock);
    const win = process.platform === 'win32';
    const npm = win ? 'npm.cmd' : 'npm';
    // en Windows un .cmd corre por cmd.exe: por su ruta, para no depender de que esté en el PATH
    const shell = win ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe') : false;
    const probe = spawnSync(npm, ['--version'], { encoding: 'utf8', shell, timeout: 30000, windowsHide: true });
    if (probe.error || probe.status !== 0) return { ok: false, reason: 'no encuentro npm en el PATH' };
    fs.mkdirSync(path.dirname(final), { recursive: true });
    sweepStaleTemps(path.dirname(final));
    tmp = `${final}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    fs.mkdirSync(tmp);
    fs.copyFileSync(path.join(lintDir(root), 'package.json'), path.join(tmp, 'package.json'));
    fs.writeFileSync(path.join(tmp, 'package-lock.json'), lock);
    log(`▸ lint: instalando las herramientas de lint (una vez por máquina, en ${final})…`);
    const r = spawnSync(npm, ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: tmp, encoding: 'utf8', shell, timeout: timeoutMs, windowsHide: true });
    if (r.error && r.error.code === 'ETIMEDOUT') {
      // el tope mata a cmd.exe; el npm de abajo sigue vivo, instalando en la temporal: se lo mata también
      if (win && r.pid) killChildrenOf(r.pid);
      return { ok: false, reason: `npm ci pasó el tope de ${Math.round(timeoutMs / 1000)} s` };
    }
    if (r.error || r.status !== 0) {
      const last = String(r.stderr || (r.error && r.error.message) || '').trim().split('\n').pop();
      return { ok: false, reason: `npm ci falló (exit ${r.status})${last ? `: ${last}` : ''}` };
    }
    if (!toolsAt(path.join(tmp, 'node_modules'), pinned)) return { ok: false, reason: `npm ci terminó sin dejar eslint ${pinned}` };
    const moved = renameWithRetries(tmp, final);
    if (moved === true) tmp = null;
    // otra copia de trabajo terminó antes: se usa la suya
    else if (!toolsAt(path.join(final, 'node_modules'), pinned)) return { ok: false, reason: `no pude dejar la carpeta en su lugar: ${moved}` };
    return { ok: true, dir: path.join(final, 'node_modules') };
  } catch (e) {
    return { ok: false, reason: e.message };
  } finally {
    // en Windows una carpeta que un proceso todavía tiene abierta no se deja borrar: se reintenta unos segundos, y si
    // sigue ocupada la barre la próxima instalación
    if (tmp) removeWithRetries(tmp);
  }
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const BUSY = ['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'];

/** Borra una carpeta reintentando, hasta unos 10 s, lo que Windows da como ocupado. Nunca tira. */
function removeWithRetries(dir) {
  for (let i = 0; i < 34; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); return true; } catch (e) {
      if (!BUSY.includes(e.code)) return false;
      pause(300);
    }
  }
  return false;
}

/** Windows: mata a los hijos de un proceso que ya no está (cmd.exe cortado por el tope), con todo lo que cuelga de ellos. */
function killChildrenOf(pid) {
  const ps = `Get-CimInstance Win32_Process -Filter "ParentProcessId=${Number(pid)}" | ForEach-Object { taskkill /T /F /PID $_.ProcessId | Out-Null }`;
  try { spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 15000, windowsHide: true, stdio: 'ignore' }); } catch { /* si no se puede, la temporal la barre la próxima */ }
}

/**
 * Renombra la carpeta temporal a la final. En Windows un renombre recién escrita la carpeta falla un momento (el
 * antivirus la está mirando: EPERM, EACCES, EBUSY): se reintenta hasta unos 3 s mientras la final no exista. Devuelve
 * true, o el código del error.
 */
function renameWithRetries(from, to) {
  for (let i = 0; ; i++) {
    try { fs.renameSync(from, to); return true; } catch (e) {
      const passing = ['EPERM', 'EACCES', 'EBUSY'].includes(e.code) && !fs.existsSync(to);
      if (!passing || i >= 10) return e.code || e.message;
      pause(300);
    }
  }
}

/**
 * Las carpetas temporales de una instalación que murió (un proceso matado no llega a su `finally`): las que tienen más
 * de STALE_TEMP_MS se borran. Una más nueva puede ser de otra copia de trabajo instalando ahora: no se toca.
 */
function sweepStaleTemps(dir, now = Date.now()) {
  for (const name of fs.readdirSync(dir)) {
    if (!/\.tmp-\d+-[0-9a-f]+$/.test(name)) continue;
    const p = path.join(dir, name);
    try { if (now - fs.statSync(p).mtimeMs > STALE_TEMP_MS) fs.rmSync(p, { recursive: true, force: true }); } catch { /* otra la borró, o sigue ocupada */ }
  }
}

/** ESLint armado con la configuración (la del repo, o `configFile`) y los complementos de `nodeModules`. */
function makeLinter(root, nodeModules, configFile = path.join(lintDir(root), 'rules.cjs')) {
  const req = createRequire(path.join(path.dirname(nodeModules), 'lint-tools.js'));
  const { ESLint } = req('eslint');
  delete require.cache[require.resolve(configFile)];
  const config = require(configFile)({ n: req('eslint-plugin-n'), regexp: req('eslint-plugin-regexp'), globals: req('globals') });
  return new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: config });
}

/** Los hallazgos de los resultados de ESLint: `[{ file, line, col, rule, message }]`; un error de lectura es `parse`. */
function findingsOf(root, results) {
  const out = [];
  for (const res of results) {
    const file = path.relative(root, res.filePath).split(path.sep).join('/');
    for (const m of res.messages) {
      const rule = m.ruleId || (m.fatal ? 'parse' : null);
      if (rule) out.push({ file, line: m.line || 0, col: m.column || 0, rule, message: String(m.message || '').replace(/\s+/g, ' ') });
    }
  }
  return out.sort((a, b) => (a.file === b.file ? a.line - b.line || a.col - b.col : a.file < b.file ? -1 : 1));
}

/** `{ <archivo>: { <regla>: <cuenta> } }`, ordenado. */
function countsOf(findings) {
  const c = {};
  for (const f of findings) { c[f.file] = c[f.file] || {}; c[f.file][f.rule] = (c[f.file][f.rule] || 0) + 1; }
  return sortDeep(c);
}
function sortDeep(o) {
  const out = {};
  for (const k of Object.keys(o).sort()) out[k] = o[k] && typeof o[k] === 'object' ? sortDeep(o[k]) : o[k];
  return out;
}

/** Lo que sube contra la línea de base (`news`) y lo que bajó (`stale`), mirando sólo `files`. */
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

function readBaseline(text, where) {
  let b;
  try { b = JSON.parse(text); } catch (e) { throw new NotMeasured(`la línea de base (${where}) no es JSON válido: ${e.message}`); }
  if (!b || typeof b.files !== 'object' || Array.isArray(b.files)) throw new NotMeasured(`la línea de base (${where}) no trae «files»`);
  return b.files;
}
function writeBaseline(root, counts) {
  const doc = {
    _doc: 'Los hallazgos de lint que ya estaban, por archivo y regla: no frenan. Sólo baja; subir es un cambio a la vista (node scripts/ci/lint-baseline.js update --allow-increase). Ver scripts/ci/lint-baseline.js.',
    version: 1,
    files: sortDeep(counts),
  };
  fs.writeFileSync(path.join(lintDir(root), 'baseline.json'), `${JSON.stringify(doc, null, 2)}\n`);
}

function git(root, args, { allowFail = false } = {}) {
  const r = runGit(root, ['-c', 'core.quotepath=false', ...args]);
  if (!r.ok) {
    // cortado por el tope no es «no está»: callado, el control seguiría sin lo que iba a comparar
    if (allowFail && !r.timedOut) return null;
    throw new NotMeasured(`git ${args[0]} falló: ${r.err.split('\n')[0]}`);
  }
  return r.raw;
}

function increasesBetween(oldFiles, newFiles) {
  return compare(oldFiles, newFiles, [...new Set([...Object.keys(oldFiles), ...Object.keys(newFiles)])].sort()).news;
}

function report({ findings, news, stale, changed, increases, scanned }) {
  const lines = [];
  for (const u of increases) {
    lines.push(`⚠️ lint: la línea de base sube — ${u.file} · ${u.rule}: +${u.now - u.base} (${u.base} → ${u.now}). Queda a la vista en este cambio.`);
  }
  if (stale.length) {
    lines.push('⚠️ lint: la línea de base quedó más alta que lo que hay (avisa, no frena):');
    for (const s of stale) lines.push(`   ${s.file} · ${s.rule}: ${s.base} en la línea de base, ${s.now} hoy`);
    lines.push(`   Bajala con: ${UPDATE_CMD}`);
  }
  if (!news.length) {
    lines.push(`✅ lint: sin hallazgos nuevos (${scanned} archivo(s) mirado(s))`);
    return { text: lines.join('\n'), code: 0 };
  }
  lines.push(`❌ lint: ${news.reduce((a, n) => a + n.now - n.base, 0)} hallazgo(s) nuevo(s) que la línea de base no tiene:`);
  for (const n of news) {
    lines.push(`   ${n.file} · ${n.rule}: ${n.now} (la línea de base tiene ${n.base})`);
    for (const f of findings.filter((x) => x.file === n.file && x.rule === n.rule)) {
      const mark = changed.has(f.file) && changed.get(f.file).has(f.line) ? '  ← renglón del cambio' : '';
      lines.push(`     ${f.file}:${f.line}:${f.col}  ${f.rule}  ${f.message}${mark}`);
    }
  }
  lines.push('   Arreglalo. Si es a propósito: una excepción con su motivo en build/lint/rules.cjs, o sumalo a la');
  lines.push(`   línea de base a la vista: ${UPDATE_CMD} --allow-increase`);
  return { text: lines.join('\n'), code: 1 };
}

async function check(opts) {
  const { root, staged, base } = opts;
  let files;
  let baseFiles;
  let increases = [];
  let changed = new Map();
  const { changedLines } = require('./new-quality-findings.js');
  if (opts.file) return checkFile(opts, changedLines);
  if (staged) {
    files = git(root, ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']).split('\0').filter(Boolean).filter(inScope).sort();
    if (!files.length) return 0;
    const idx = git(root, ['show', ':build/lint/baseline.json'], { allowFail: true });
    if (idx === null) throw new NotMeasured('no hay línea de base en el índice (build/lint/baseline.json)');
    baseFiles = readBaseline(idx, 'el índice');
    const head = git(root, ['show', 'HEAD:build/lint/baseline.json'], { allowFail: true });
    if (head !== null) increases = increasesBetween(readBaseline(head, 'HEAD'), baseFiles);
    changed = changedLines(git(root, ['diff', '--cached', '-U0', '--no-color', '--no-ext-diff']));
    baseFiles = carryRenames(baseFiles, git(root, ['diff', '--cached', '--name-status', '-M', '-z', '--diff-filter=R']));
  } else {
    files = git(root, ['ls-files', '-z']).split('\0').filter(Boolean).filter(inScope).sort();
    const p = path.join(lintDir(root), 'baseline.json');
    if (!fs.existsSync(p)) throw new NotMeasured('falta la línea de base (build/lint/baseline.json)');
    baseFiles = readBaseline(fs.readFileSync(p, 'utf8'), 'build/lint/baseline.json');
    if (base) {
      const old = git(root, ['show', `${base}:build/lint/baseline.json`], { allowFail: true });
      if (old !== null) increases = increasesBetween(readBaseline(old, base), baseFiles);
      const diff = git(root, ['diff', '-U0', '--no-color', '--no-ext-diff', base, 'HEAD'], { allowFail: true });
      if (diff !== null) changed = changedLines(diff);
      const moved = git(root, ['diff', '--name-status', '-M', '-z', '--diff-filter=R', base, 'HEAD'], { allowFail: true });
      if (moved !== null) baseFiles = carryRenames(baseFiles, moved);
    }
  }
  const nodeModules = tools(opts);
  // en un commit, las reglas del índice (lo que se commitea); con --config-from, las de esa revisión
  const configFile = opts.configFrom ? configOf(root, opts.configFrom) : staged ? configOf(root, '', { quiet: true }) : undefined;
  let findings;
  try {
    const eslint = makeLinter(root, nodeModules, configFile);
    let results = [];
    if (staged) {
      for (const f of files) {
        const text = git(root, ['show', `:${f}`]);
        results = results.concat(await eslint.lintText(text, { filePath: path.join(root, f) }));
      }
    } else {
      results = await eslint.lintFiles(files.map((f) => path.join(root, f)));
    }
    findings = findingsOf(root, results);
  } catch (e) {
    throw new NotMeasured(`ESLint no pudo correr: ${String(e.message).split('\n')[0]}`);
  }
  const counts = countsOf(findings);
  // en un commit se mira sólo lo que trae; en el árbol, también lo que la línea de base nombra y ya no está
  const scope = staged ? files : [...new Set([...files, ...Object.keys(baseFiles)])].sort();
  const { news, stale } = compare(baseFiles, counts, scope);
  const out = report({ findings, news, stale, changed, increases, scanned: files.length });
  console.log(out.text);
  return out.code;
}

/**
 * Un archivo del árbol contra la línea de base: lo que dice el pre-commit para ese archivo, sin lo que la línea de base
 * tiene de más ni sus subidas (eso es del commit). Los renglones marcados son los que cambiaron desde HEAD; un archivo
 * sin rastrear no tiene contra qué compararse y los marca todos.
 */
async function checkFile(opts, changedLines) {
  const { root } = opts;
  const rel = path.relative(root, path.resolve(root, opts.file)).split(path.sep).join('/');
  if (!inScope(rel)) return 0;
  const p = path.join(lintDir(root), 'baseline.json');
  if (!fs.existsSync(p)) throw new NotMeasured('falta la línea de base (build/lint/baseline.json)');
  // un archivo movido desde el último commit se lleva su entrada, como en el commit
  const moved = git(root, ['diff', '--name-status', '-M', '-z', '--diff-filter=R', 'HEAD'], { allowFail: true });
  const baseFiles = carryRenames(readBaseline(fs.readFileSync(p, 'utf8'), 'build/lint/baseline.json'), moved);
  const nodeModules = tools({ ...opts, readOnly: true });
  let findings;
  try {
    const eslint = makeLinter(root, nodeModules);
    findings = findingsOf(root, await eslint.lintFiles([path.join(root, rel)]));
  } catch (e) {
    throw new NotMeasured(`ESLint no pudo correr: ${String(e.message).split('\n')[0]}`);
  }
  const tracked = (git(root, ['ls-files', '-z', '--', rel], { allowFail: true }) || '').length > 0;
  let changed;
  if (tracked) {
    changed = changedLines(git(root, ['diff', '-U0', '--no-color', '--no-ext-diff', 'HEAD', '--', rel], { allowFail: true }) || '');
  } else {
    const count = fs.readFileSync(path.join(root, rel), 'utf8').split('\n').length;
    changed = new Map([[rel, new Set(Array.from({ length: count }, (_, i) => i + 1))]]);
  }
  const { news } = compare(baseFiles, countsOf(findings), [rel]);
  const out = report({ findings, news, stale: [], changed, increases: [], scanned: 1 });
  console.log(out.text);
  return out.code;
}

/**
 * Las reglas de `rev` (la base de un pedido), en un archivo temporal: un pedido que afloja la configuración no se mide
 * con la suya. Si la base todavía no la trae (el pedido que la crea), las del árbol, y lo dice.
 */
function configOf(root, rev, { quiet = false } = {}) {
  // `rev` vacío es el índice (`:build/lint/rules.cjs`)
  const text = git(root, ['show', `${rev}:build/lint/rules.cjs`], { allowFail: true });
  if (text === null) {
    if (!quiet) console.log(`▸ lint: la base ${String(rev).slice(0, 12)} no trae build/lint/rules.cjs: uso las reglas del árbol`);
    return undefined;
  }
  const own = fs.readFileSync(path.join(lintDir(root), 'rules.cjs'), 'utf8');
  if (!quiet && own !== text) console.log('⚠️ lint: el cambio toca las reglas (build/lint/rules.cjs): acá mandan las de la base, y el cambio pide la constancia del dueño');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-base-config-'));
  const file = path.join(dir, 'rules.cjs');
  fs.writeFileSync(file, text);
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  return file;
}

/**
 * Un archivo movido se lleva su entrada de la línea de base: sin esto, todo lo que tenía antes contaría como nuevo.
 * `nameStatus` es la salida de `git diff --name-status -M -z --diff-filter=R` (R<n>\0<viejo>\0<nuevo>\0…).
 */
function carryRenames(baseFiles, nameStatus) {
  const out = { ...baseFiles };
  const parts = String(nameStatus || '').split('\0');
  for (let i = 0; i + 2 < parts.length; i += 3) {
    const [kind, from, to] = [parts[i], parts[i + 1], parts[i + 2]];
    if (/^R/.test(kind) && out[from] && !out[to]) out[to] = out[from];
  }
  return out;
}

/** ESLint 10 pide Node ^20.19, ^22.13 o 24 y más: con otro, «no medido» diciendo cuál hay. */
function nodeFitsEslint(version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number);
  return (major === 20 && minor >= 19) || (major === 22 && minor >= 13) || major >= 24;
}

function tools(opts) {
  if (!nodeFitsEslint()) throw new NotMeasured(`no revisado: ESLint pide Node 20.19, 22.13 o 24 y más, y este es ${process.version}`);
  const found = findTools(opts);
  if (found) return found;
  if (opts.file) throw new NoTools(`no revisado: faltan las herramientas y un chequeo de un archivo no las instala. A mano: ${INSTALL_CMD}`);
  if (opts.ci) throw new NotMeasured('faltan las herramientas en build/lint/node_modules (el workflow las instala con npm ci --ignore-scripts --prefix build/lint)');
  if (opts.readOnly) throw new NotMeasured(`no revisado (sólo lectura): faltan las herramientas y en sólo lectura no las instalo. A mano: ${INSTALL_CMD}`);
  const r = installTools({ root: opts.root, home: opts.home, timeoutMs: opts.timeoutMs });
  if (!r.ok) throw new NotMeasured(`no revisado: no pude instalar las herramientas (${r.reason}). A mano: ${INSTALL_CMD}`);
  return r.dir;
}

async function update(opts) {
  const { root } = opts;
  const files = git(root, ['ls-files', '-z']).split('\0').filter(Boolean).filter(inScope).sort();
  const p = path.join(lintDir(root), 'baseline.json');
  const baseFiles = fs.existsSync(p) ? readBaseline(fs.readFileSync(p, 'utf8'), 'build/lint/baseline.json') : {};
  let findings;
  try {
    const eslint = makeLinter(root, tools(opts));
    findings = findingsOf(root, await eslint.lintFiles(files.map((f) => path.join(root, f))));
  } catch (e) {
    if (e instanceof NotMeasured) throw e;
    throw new NotMeasured(`ESLint no pudo correr: ${String(e.message).split('\n')[0]}`);
  }
  const counts = countsOf(findings);
  const ups = increasesBetween(baseFiles, counts);
  if (ups.length && !opts.allowIncrease) {
    console.log('❌ lint: la línea de base subiría y no la subo sin --allow-increase:');
    for (const u of ups) console.log(`   ${u.file} · ${u.rule}: ${u.base} → ${u.now}`);
    return 1;
  }
  writeBaseline(root, counts);
  const total = (o) => Object.values(o).reduce((a, r) => a + Object.values(r).reduce((x, y) => x + y, 0), 0);
  console.log(`✅ lint: línea de base escrita: ${total(counts)} hallazgo(s) en ${Object.keys(counts).length} archivo(s) (antes ${total(baseFiles)})`);
  return 0;
}

function parse(argv) {
  const opts = { cmd: argv[0], root: process.cwd(), home: os.homedir(), timeoutMs: INSTALL_TIMEOUT_MS };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--staged') opts.staged = true;
    else if (a === '--read-only') opts.readOnly = true;
    else if (a === '--ci') opts.ci = true;
    else if (a === '--allow-increase') opts.allowIncrease = true;
    else if (a === '--root' && argv[i + 1]) opts.root = path.resolve(argv[++i]);
    else if (a === '--base' && argv[i + 1]) opts.base = argv[++i];
    else if (a === '--file' && argv[i + 1]) opts.file = argv[++i];
    else if (a === '--config-from' && argv[i + 1]) opts.configFrom = argv[++i];
    else if (a === '--install-timeout-ms' && /^\d+$/.test(argv[i + 1] || '')) opts.timeoutMs = Number(argv[++i]);
    else return null;
  }
  if (opts.file && (opts.cmd !== 'check' || opts.staged)) return null;
  return ['check', 'update', 'install'].includes(opts.cmd) ? opts : null;
}

async function main(argv) {
  const opts = parse(argv);
  if (!opts) {
    console.error('uso: lint-baseline.js check [--staged | --file <ruta>] [--root <repo>] [--base <rev>] [--read-only | --ci] · update [--allow-increase] [--root <repo>] · install [--root <repo>]');
    return 2;
  }
  try {
    if (opts.cmd === 'install') {
      const r = installTools(opts);
      if (!r.ok) throw new NotMeasured(`no pude instalar las herramientas: ${r.reason}`);
      console.log(r.already ? `✅ lint: las herramientas ya estaban (${r.dir})` : `✅ lint: herramientas instaladas (${r.dir})`);
      return 0;
    }
    return opts.cmd === 'update' ? await update(opts) : await check(opts);
  } catch (e) {
    if (!(e instanceof NotMeasured)) e.message = `falló el lint: ${e.message}`;
    console.log(`⚠️ lint: no medido — ${e.message}`);
    return e instanceof NoTools ? NO_TOOLS : NOT_MEASURED;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.log(`⚠️ lint: no medido — ${e.message}`); process.exitCode = NOT_MEASURED; });
}

module.exports = { inScope, sharedToolsDir, findTools, installTools, sweepStaleTemps, carryRenames, nodeFitsEslint, compare, countsOf, findingsOf, NOT_MEASURED, NO_TOOLS };
