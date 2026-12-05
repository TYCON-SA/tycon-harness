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
 * `.test.sh`; o las de `--tests`) y las corre dos veces, en dos copias temporales del repo:
 *   · la BASE con las pruebas (y lo demás que cambió bajo una carpeta `tests/`) tal como quedan con el cambio;
 *   · el CAMBIO tal cual.
 * Por archivo dice: `reproduce` (falla en la base y pasa con el cambio; nombra los casos que pasan de rojo a verde),
 * `no-reproduce` (ya pasaba en la base), `falla-con-el-cambio` (tampoco pasa con el cambio) o `no-pude` (no corrió).
 * En total: `reproduce` si alguna reproduce y ninguna falla con el cambio; `sin-pruebas` si el cambio no toca pruebas.
 *
 * Lo que NO hace, a propósito: no frena nada ni escribe en el repo (las copias van a una carpeta temporal y se borran),
 * no corre la suite entera (sólo los archivos de prueba del cambio, de a uno) y no decide si el cambio es un arreglo.
 *
 * Uso:
 *   node fails-on-base.js --base <rev> [--head <rev>] [--repo <carpeta>] [--tests <a,b>] [--timeout-ms N] [--json]
 * Salida: 0 reproduce · 1 no reproduce (o sin pruebas, o falla con el cambio) · 2 no pude (uso, git, una copia).
 * Casos: scripts/tests/fails-on-base.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const TEST_FILE = /(?:^|\/)[^/]+\.test\.(?:[cm]?js|sh)$/;
const UNDER_TESTS = /(?:^|\/)tests?\//;
const DEFAULT_TIMEOUT_MS = 300000;

class CouldNot extends Error {}

function git(cwd, args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', ...args], { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw new CouldNot(`git ${args[0]}: ${String((r.error && r.error.message) || r.stderr || '').trim().split('\n')[0] || `salió con código ${r.status}`}`);
  return r.stdout.trim();
}

function parseArgs(argv) {
  const a = { repo: process.cwd(), head: 'HEAD', tests: null, timeoutMs: DEFAULT_TIMEOUT_MS, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const x = argv[i];
    const value = () => { i += 1; if (i >= argv.length) throw new CouldNot(`${x} necesita un valor`); return argv[i]; };
    if (x === '--repo') a.repo = value();
    else if (x === '--base') a.base = value();
    else if (x === '--head') a.head = value();
    else if (x === '--tests') a.tests = value().split(',').map((s) => s.trim()).filter(Boolean);
    else if (x === '--timeout-ms') a.timeoutMs = Number(value());
    else if (x === '--json') a.json = true;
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

function runFile(dir, file, timeoutMs) {
  const sh = file.endsWith('.sh');
  const env = childEnv();
  const r = sh
    ? spawnSync('bash', [file], { cwd: dir, env, encoding: 'utf8', windowsHide: true, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 })
    : spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-concurrency=1', file], { cwd: dir, env, encoding: 'utf8', windowsHide: true, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) return { ran: false, why: r.error.code === 'ETIMEDOUT' ? `pasó los ${Math.round(timeoutMs / 1000)} s` : r.error.message };
  return { ran: true, ok: r.status === 0, cases: sh ? null : casesOf(r.stdout) };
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

function check(opts) {
  const repo = git(opts.repo, ['rev-parse', '--show-toplevel']);
  const base = git(repo, ['rev-parse', '--verify', `${opts.base}^{commit}`]);
  const head = git(repo, ['rev-parse', '--verify', `${opts.head}^{commit}`]);
  const changed = git(repo, ['diff', '--name-only', '--diff-filter=AMR', '--no-renames', base, head]).split('\n').filter(Boolean);
  const tests = opts.tests || changed.filter((f) => TEST_FILE.test(f));
  if (!tests.length) return { base, head, verdict: 'sin-pruebas', files: [] };
  // lo que acompaña a las pruebas (ayudantes, datos de juguete) va con ellas a la base
  const withTests = [...new Set([...tests, ...changed.filter((f) => UNDER_TESTS.test(f))])].filter((f) => changed.includes(f) || opts.tests);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fob-copia-'));
  const baseDir = path.join(tmp, 'base');
  const headDir = path.join(tmp, 'cambio');
  try {
    git(repo, ['worktree', 'add', '-q', '--detach', baseDir, base]);
    git(repo, ['worktree', 'add', '-q', '--detach', headDir, head]);
    const carry = withTests.filter((f) => changed.includes(f));
    if (carry.length) git(baseDir, ['checkout', head, '--', ...carry]);
    const files = [];
    for (const file of tests) {
      if (!fs.existsSync(path.join(headDir, file))) { files.push({ file, verdict: 'no-pude', why: 'no está en el cambio' }); continue; }
      files.push(verdictOf(file, runFile(baseDir, file, opts.timeoutMs), runFile(headDir, file, opts.timeoutMs)));
    }
    return { base, head, verdict: overall(files), files };
  } finally {
    for (const d of [baseDir, headDir]) { try { git(repo, ['worktree', 'remove', '--force', d]); } catch { /* ya no está */ } }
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

function main(argv) {
  let opts;
  try { opts = parseArgs(argv); } catch (e) {
    process.stderr.write(`fails-on-base: ${e.message}\nuso: node fails-on-base.js --base <rev> [--head <rev>] [--repo <carpeta>] [--tests <a,b>] [--timeout-ms N] [--json]\n`);
    return 2;
  }
  let r;
  try { r = check(opts); } catch (e) {
    if (!(e instanceof CouldNot)) throw e;
    process.stderr.write(`fails-on-base: no pude mirar: ${e.message}\n`);
    return 2;
  }
  if (opts.json) process.stdout.write(`${JSON.stringify(r)}\n`);
  else if (r.verdict === 'sin-pruebas') process.stdout.write('sin pruebas: el cambio no agrega ni modifica ninguna prueba\n');
  else process.stdout.write(`${r.files.map((f) => SAYS[f.verdict](f)).join('\n')}\n`);
  return r.verdict === 'reproduce' ? 0 : r.verdict === 'no-pude' ? 2 : 1;
}

module.exports = { casesOf, verdictOf, overall, check };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
