#!/usr/bin/env node
'use strict';
/**
 * fails-on-base.js — ¿la prueba de un arreglo falla en la base y pasa con el cambio? (T-513)
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * Un arreglo con una prueba verde no dice que la prueba mire el defecto: una prueba que ya pasaba antes del arreglo no
 * prueba nada. La forma de saberlo es correrla sobre el código de antes: si falla ahí y pasa con el cambio, reproduce
 * el defecto. Hasta ahora eso se hacía a mano, cuando se hacía.
 *
 * ── QUÉ HACE ─────────────────────────────────────────────────────────────────────────────────────────────────────
 * Toma las pruebas que el cambio agrega o modifica entre `--base` y `--head` (los `*.test.js`, `.mjs`, `.cjs` y
 * `.test.sh`; o las de `--tests`) y las corre en dos copias temporales del repo:
 *   · la BASE con las pruebas (y lo demás que cambió bajo una carpeta `tests/`) tal como quedan con el cambio;
 *   · el CAMBIO tal cual.
 * Por archivo dice: `reproduce` (falla en la base y pasa con el cambio; nombra los casos que pasan de rojo a verde),
 * `no-reproduce` (ya pasaba en la base), `falla-con-el-cambio` (tampoco pasa con el cambio) o `no-pude` (no corrió).
 * En total: `reproduce` si alguna reproduce y ninguna falla con el cambio; `sin-pruebas` si el cambio no toca pruebas.
 *
 * ── RÁPIDO SIN DEJAR DE MEDIR (T-2019) ───────────────────────────────────────────────────────────────────────────
 * En la CI llegó a tardar 47 min de un trabajo de 8, y los demás pedidos esperaban detrás. Por eso:
 *   · LA BASE PRIMERO. Una prueba que pasa en la base no reproduce nada, y no se corre con el cambio si la corre el
 *     trabajo de las suites de la CI (en scripts/tests/suites.json del cambio, con `requiere` vacío o sólo
 *     ["agent-skills"]: las portables y las de las skills): ese trabajo ya da el rojo de una prueba verde en la base y
 *     roja con el cambio. Las demás (las que piden red, docker, un modelo…, o no están en la lista) sí se corren con el
 *     cambio, para no perder ese `falla-con-el-cambio`. La copia del cambio se arma recién cuando hace falta.
 *   · VARIAS A LA VEZ, con la regla del corredor de las suites (run-suites-json.js): `TYCON_SUITES_MAX_WORKERS` › en la
 *     CI la mitad de los núcleos › la máquina (`workersFor` de skills/tycon-pipeline/scripts/lib/suite-times.js); las
 *     marcadas `exclusive` en suites.json (ellas o sus partes `.pN.`) corren solas, al final, de a una. Cada corrida
 *     con su carpeta temporal propia (TMPDIR, TMP y TEMP).
 *   · UN TOPE PARA EL TOTAL, `--total-ms` (240 s por defecto). Al llegar no empieza otra corrida: las que están en
 *     marcha terminan, y las que faltan salen `no-pude` con el motivo. Nunca se dan por buenas. Una última línea dice
 *     cuántas midió.
 *
 * Lo que NO hace, a propósito: no frena nada ni escribe en el repo (las copias van a una carpeta temporal y se borran),
 * no corre la suite entera (sólo los archivos de prueba del cambio) y no decide si el cambio es un arreglo.
 *
 * Uso:
 *   node fails-on-base.js --base <rev> [--head <rev>] [--repo <carpeta>] [--tests <a,b>] [--timeout-ms N]
 *                         [--total-ms N] [--json]
 * Salida: 0 reproduce · 1 no reproduce (o sin pruebas, o falla con el cambio) · 2 no pude (uso, git, una copia).
 * Casos: scripts/tests/fails-on-base.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { spawnGit } = require('../lib/clean-git-env.js');

const TEST_FILE = /(?:^|\/)[^/]+\.test\.(?:[cm]?js|sh)$/;
const UNDER_TESTS = /(?:^|\/)tests?\//;
const DEFAULT_TIMEOUT_MS = 300000;
const DEFAULT_TOTAL_MS = 240000;
const MAX_OUTPUT = 64 * 1024 * 1024;
// después de matar una corrida que pasó su tope: lo que se espera a que suelte su salida antes de darla por cortada
const KILL_GRACE_MS = 5000;
const TEMP_VARS = ['TMPDIR', 'TMP', 'TEMP'];

class CouldNot extends Error {}

function git(cwd, args) {
  const r = spawnGit(cwd, ['-c', 'maintenance.auto=false', ...args], { timeout: 'none', maxBuffer: MAX_OUTPUT });
  if (r.error || r.status !== 0) throw new CouldNot(`git ${args[0]}: ${String((r.error && r.error.message) || r.stderr || '').trim().split('\n')[0] || `salió con código ${r.status}`}`);
  return r.stdout.trim();
}

function parseArgs(argv) {
  const a = { repo: process.cwd(), head: 'HEAD', tests: null, timeoutMs: DEFAULT_TIMEOUT_MS, totalMs: DEFAULT_TOTAL_MS, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const x = argv[i];
    const value = () => { i += 1; if (i >= argv.length) throw new CouldNot(`${x} necesita un valor`); return argv[i]; };
    if (x === '--repo') a.repo = value();
    else if (x === '--base') a.base = value();
    else if (x === '--head') a.head = value();
    else if (x === '--tests') a.tests = value().split(',').map((s) => s.trim()).filter(Boolean);
    else if (x === '--timeout-ms') a.timeoutMs = Number(value());
    else if (x === '--total-ms') {
      const raw = value();
      a.totalMs = Number(raw);
      if (!Number.isInteger(a.totalMs) || a.totalMs <= 0) throw new CouldNot(`--total-ms «${raw}» no es un entero positivo`);
    } else if (x === '--json') a.json = true;
    else throw new CouldNot(`no conozco ${x}`);
  }
  if (!a.base) throw new CouldNot('falta --base');
  return a;
}

/** Los casos de un archivo y si pasaron, de la salida TAP de node --test: `{ passed: Set, failed: Set }`. */
function casesOf(tap) {
  const passed = new Set();
  const failed = new Set();
  for (const l of String(tap || '').split('\n')) {
    const m = /^\s*(not )?ok \d+ - (.+?)(?:\s+#\s+(?:SKIP|TODO)\b.*)?$/.exec(l);
    if (!m) continue;
    (m[1] ? failed : passed).add(m[2].trim());
  }
  return { passed, failed };
}

// sin el contexto de un corredor de pruebas que la llame: con él, la corrida hija le reporta al padre y sale 0 aunque falle
const childEnv = () => { const e = { ...process.env }; delete e.NODE_TEST_CONTEXT; return e; };

/** `env` con la carpeta temporal en `dir`. En Windows se borran antes las variantes en otras mayúsculas (`Temp`). */
function withOwnTemp(env, dir, platform = process.platform) {
  const out = { ...env };
  if (platform === 'win32') for (const k of Object.keys(out)) if (TEMP_VARS.includes(k.toUpperCase())) delete out[k];
  for (const k of TEMP_VARS) out[k] = dir;
  return out;
}

/**
 * Corre un archivo de prueba en `dir`, con su carpeta temporal propia dentro de `tmpRoot`. Promesa de `{ ran, ok, cases }`.
 * Fuera de Windows la prueba va en su propio grupo de procesos: al pasar su tope se corta el grupo entero, y un nieto que
 * se queda con la salida (un `sleep`, un servidor de fondo) muere con ella. Si igual no llega el cierre de la salida,
 * pasado el margen se suelta: este programa no espera a nadie más allá de su tope.
 */
function runFile(dir, file, timeoutMs, tmpRoot, platform = process.platform) {
  return new Promise((resolve) => {
    const sh = file.endsWith('.sh');
    let own;
    try { own = fs.mkdtempSync(path.join(tmpRoot, 't-')); } catch (e) { resolve({ ran: false, why: `no pude crear su carpeta temporal (${e.code || e.message})` }); return; }
    const env = withOwnTemp(childEnv(), own);
    const [cmd, args] = sh ? ['bash', [file]] : [process.execPath, ['--test', '--test-reporter=tap', '--test-concurrency=1', file]];
    const ownGroup = platform !== 'win32';
    let child;
    try { child = spawn(cmd, args, { cwd: dir, env, windowsHide: true, detached: ownGroup, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { resolve({ ran: false, why: e.message }); return; }
    let out = '';
    let size = 0;
    let timedOut = false;
    let done = false;
    let grace = null;
    const timeoutWhy = `pasó los ${Math.round(timeoutMs / 1000)} s`;
    const killAll = (signal) => {
      try { if (ownGroup) process.kill(-child.pid, signal); else child.kill(signal); } catch { /* ya no está */ }
    };
    const release = () => {
      killAll('SIGKILL');
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
    };
    const finish = (r) => { if (done) return; done = true; clearTimeout(timer); clearTimeout(grace); resolve(r); };
    const resultOf = (code) => (timedOut ? { ran: false, why: timeoutWhy } : { ran: true, ok: code === 0, cases: sh ? null : casesOf(out) });
    const timer = setTimeout(() => {
      timedOut = true;
      killAll('SIGTERM');
      clearTimeout(grace);
      grace = setTimeout(() => { release(); finish({ ran: false, why: timeoutWhy }); }, KILL_GRACE_MS);
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => { if (size < MAX_OUTPUT) { out += d; size += d.length; } });
    child.stderr.on('data', () => { /* se lee para que no se llene el caño; no decide nada */ });
    child.on('error', (e) => finish({ ran: false, why: e.message }));
    // la prueba terminó pero un nieto sigue con la salida: pasado el margen, vale su código de salida y el nieto se corta
    child.on('exit', (code) => {
      if (timedOut) return;
      clearTimeout(timer);
      grace =setTimeout(() => { release(); finish(resultOf(code)); }, KILL_GRACE_MS);
    });
    child.on('close', (code) => finish(resultOf(code)));
  });
}

/** El veredicto de un archivo con sus dos corridas. */
function verdictOf(file, onBase, withChange) {
  if (!onBase.ran || !withChange.ran) return { file, verdict: 'no-pude', why: (onBase.ran ? withChange : onBase).why };
  if (!withChange.ok) return { file, verdict: 'falla-con-el-cambio' };
  if (onBase.ok) return { file, verdict: 'no-reproduce' };
  const reproduced = onBase.cases && withChange.cases ? [...onBase.cases.failed].filter((n) => withChange.cases.passed.has(n)) : [];
  return { file, verdict: 'reproduce', reproduced };
}

function overall(files) {
  if (!files.length) return 'sin-pruebas';
  if (files.some((f) => f.verdict === 'falla-con-el-cambio')) return 'falla-con-el-cambio';
  if (files.some((f) => f.verdict === 'reproduce')) return 'reproduce';
  if (files.every((f) => f.verdict === 'no-pude')) return 'no-pude';
  return 'no-reproduce';
}

/**
 * Lo que dice scripts/tests/suites.json del cambio de cada prueba: `{ byCi, exclusive }`. `byCi`: el trabajo de las suites
 * de la CI la corre (portable, o pide sólo ["agent-skills"]). Un archivo partido (`x.test.js` en `x.p1.test.js`…) cuenta
 * por sus partes: lo corre la CI si las corre todas, y es exclusiva si alguna lo es. Sin la lista, ninguna: se corren
 * con el cambio y en paralelo, que es lo que no pierde medida.
 */
function suitesInfo(suitesJson) {
  let cfg;
  try { cfg = JSON.parse(suitesJson); } catch { return () => ({ byCi: false, exclusive: false }); }
  const entries = new Map();
  for (const group of ['diarias', 'semanales']) {
    for (const s of Array.isArray(cfg && cfg[group]) ? cfg[group] : []) {
      if (!s || typeof s.ruta !== 'string') continue;
      entries.set(`${s.raiz === 'agent-skills' ? 'skills' : 'scripts'}/${s.ruta}`, s);
    }
  }
  const runByCi = (s) => Array.isArray(s.requiere) && (s.requiere.length === 0 || (s.requiere.length === 1 && s.requiere[0] === 'agent-skills'));
  const isExclusive = (s) => s.exclusive !== undefined && s.exclusive !== false;
  return (file) => {
    const own = entries.get(file);
    if (own) return { byCi: runByCi(own), exclusive: isExclusive(own) };
    const m = /^(.*)\.(test\.(?:[cm]?js|sh))$/.exec(file);
    // sus partes `<nombre>.p<k>.<extensión>`, comparadas sin armar una expresión con el nombre
    const esParte = (p) => {
      if (!m || !p.startsWith(`${m[1]}.p`)) return false;
      const resto = p.slice(m[1].length + 2);
      const punto = resto.indexOf('.');
      return punto > 0 && /^\d+$/.test(resto.slice(0, punto)) && resto.slice(punto + 1) === m[2];
    };
    const parts = m ? [...entries].filter(([p]) => esParte(p)).map(([, s]) => s) : [];
    if (!parts.length) return { byCi: false, exclusive: false };
    return { byCi: parts.every(runByCi), exclusive: parts.some(isExclusive) };
  };
}

/** Cuántas a la vez: la regla del corredor de las suites. Sin poder leerla, de a una, como antes. */
function workersOf(env = process.env) {
  try {
    const st = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'suite-times.js'));
    const machine = st.machine(env);
    return st.workersFor({ env, varName: 'TYCON_SUITES_MAX_WORKERS', maquina: machine, ci: st.isCI(env),
      ciDefault: Math.max(1, Math.floor(machine.nucleos / 2)) }).workers;
  } catch { return 1; }
}

async function pool(items, n, fn) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const k = next; next += 1; await fn(items[k]); }
  });
  await Promise.all(lanes);
}

async function check(opts) {
  const startedAt = Date.now();
  const timeLeft = () => opts.totalMs - (Date.now() - startedAt);
  const repo = git(opts.repo, ['rev-parse', '--show-toplevel']);
  const base = git(repo, ['rev-parse', '--verify', `${opts.base}^{commit}`]);
  const head = git(repo, ['rev-parse', '--verify', `${opts.head}^{commit}`]);
  const changed = git(repo, ['diff', '--name-only', '--diff-filter=AMR', '--no-renames', base, head]).split('\n').filter(Boolean);
  const tests = opts.tests || changed.filter((f) => TEST_FILE.test(f));
  if (!tests.length) return { base, head, verdict: 'sin-pruebas', files: [] };
  // lo que acompaña a las pruebas (ayudantes, datos de juguete) va con ellas a la base
  const withTests = [...new Set([...tests, ...changed.filter((f) => UNDER_TESTS.test(f))])].filter((f) => changed.includes(f) || opts.tests);
  const inHead = new Set(git(repo, ['ls-tree', '-r', '--name-only', head, '--', ...tests]).split('\n').filter(Boolean));
  let suitesJson = '';
  try { suitesJson = git(repo, ['show', `${head}:scripts/tests/suites.json`]); } catch { /* sin lista: se corren todas con el cambio */ }
  const info = suitesInfo(suitesJson);
  const workers = Math.max(1, workersOf());
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fob-copia-'));
  const baseDir = path.join(tmp, 'base');
  const headDir = path.join(tmp, 'cambio');
  const runsDir = path.join(tmp, 'runs');
  const made = [];
  let headReady = null;
  const ensureHead = () => {
    if (!headReady) {
      try { git(repo, ['worktree', 'add', '-q', '--detach', headDir, head]); made.push(headDir); headReady = { ok: true }; } catch (e) {
        headReady = { ok: false, why: `no pude armar la copia del cambio (${e.message})` };
      }
    }
    return headReady;
  };
  const outOfTime = (what) => `se acabó el tope total de ${Math.round(opts.totalMs / 1000)} s ${what}`;
  try {
    fs.mkdirSync(runsDir);
    git(repo, ['worktree', 'add', '-q', '--detach', baseDir, base]);
    made.push(baseDir);
    const carry = withTests.filter((f) => changed.includes(f));
    if (carry.length) git(baseDir, ['checkout', head, '--', ...carry]);
    const results = new Map();
    const measureOne = async (file) => {
      if (timeLeft() <= 0) { results.set(file, { file, verdict: 'no-pude', why: outOfTime('antes de empezarla') }); return; }
      const onBase = await runFile(baseDir, file, opts.timeoutMs, runsDir);
      if (onBase.ran && onBase.ok && info(file).byCi) { results.set(file, { file, verdict: 'no-reproduce', changeRun: false }); return; }
      if (!onBase.ran) { results.set(file, { file, verdict: 'no-pude', why: onBase.why }); return; }
      if (timeLeft() <= 0) { results.set(file, { file, verdict: 'no-pude', why: outOfTime(`: ${onBase.ok ? 'pasó' : 'falló'} en la base y no llegué a correrla con el cambio`) }); return; }
      const h = ensureHead();
      if (!h.ok) { results.set(file, { file, verdict: 'no-pude', why: h.why }); return; }
      results.set(file, verdictOf(file, onBase, await runFile(headDir, file, opts.timeoutMs, runsDir)));
    };
    const runnable = [];
    for (const file of tests) {
      if (!inHead.has(file)) results.set(file, { file, verdict: 'no-pude', why: 'no está en el cambio' });
      else runnable.push(file);
    }
    await pool(runnable.filter((f) => !info(f).exclusive), workers, measureOne);
    await pool(runnable.filter((f) => info(f).exclusive), 1, measureOne);
    const files = tests.map((f) => results.get(f));
    const unmeasured = files.filter((f) => f.verdict === 'no-pude' && String(f.why || '').startsWith('se acabó el tope total')).map((f) => f.file);
    return { base, head, verdict: overall(files), files, workers, totalMs: opts.totalMs,
      measured: files.filter((f) => f.verdict !== 'no-pude').length, outOfTime: unmeasured };
  } finally {
    for (const d of made) { try { git(repo, ['worktree', 'remove', '--force', d]); } catch { /* ya no está */ } }
    try { git(repo, ['worktree', 'prune']); } catch { /* sin copias que podar */ }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const SAYS = {
  reproduce: (f) => `reproduce: ${f.file} falla en la base y pasa con el cambio${f.reproduced && f.reproduced.length ? ` (${f.reproduced.join(', ')})` : ''}`,
  'no-reproduce': (f) => `no reproduce: ${f.file} ya pasaba en la base: no mira el defecto`,
  'falla-con-el-cambio': (f) => `falla con el cambio: ${f.file} no pasa ni con el arreglo`,
  'no-pude': (f) => `no pude: ${f.file} (${f.why || 'no corrió'})`,
};

async function main(argv) {
  let opts;
  try { opts = parseArgs(argv); } catch (e) {
    process.stderr.write(`fails-on-base: ${e.message}\nuso: node fails-on-base.js --base <rev> [--head <rev>] [--repo <carpeta>] [--tests <a,b>] [--timeout-ms N] [--total-ms N] [--json]\n`);
    return 2;
  }
  let r;
  try { r = await check(opts); } catch (e) {
    if (!(e instanceof CouldNot)) throw e;
    process.stderr.write(`fails-on-base: no pude mirar: ${e.message}\n`);
    return 2;
  }
  if (opts.json) process.stdout.write(`${JSON.stringify(r)}\n`);
  else if (r.verdict === 'sin-pruebas') process.stdout.write('sin pruebas: el cambio no agrega ni modifica ninguna prueba\n');
  else {
    const lines = r.files.map((f) => SAYS[f.verdict](f));
    // la última línea, porque es la que la CI muestra cuando ninguna se pudo medir
    if (r.outOfTime.length) lines.push(`no pude: el tope total de ${Math.round(r.totalMs / 1000)} s: medí ${r.measured} de ${r.files.length}; ${r.outOfTime.length} quedaron sin medir`);
    process.stdout.write(`${lines.join('\n')}\n`);
  }
  return r.verdict === 'reproduce' ? 0 : r.verdict === 'no-pude' ? 2 : 1;
}

module.exports = { casesOf, verdictOf, overall, check, suitesInfo, withOwnTemp };

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
