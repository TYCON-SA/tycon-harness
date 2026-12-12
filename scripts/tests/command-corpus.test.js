#!/usr/bin/env node
/**
 * command-corpus.test.js — el corpus de comandos reales: qué saca de los registros de sesiones y dónde se niega a
 * escribirlo.
 *
 * 🔴 Las mutaciones que más pesan: T2 y T3 (escribir el corpus adentro de un repo o en una carpeta que se sincroniza: los
 * comandos pueden traer secretos), T4 (mostrar un comando en la salida), T1 (perder los comandos de los subagentes, o
 * meter los de fuera del período o los que no son de la consola).
 *
 * Cada caso arma su casa en una carpeta temporal, con registros de sesiones de juguete.
 *
 * Correr: node --test scripts/tests/command-corpus.test.js
 *
 * stable-data: el período se fija con --now; la hora de cada registro de juguete es fija.
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const { fakeHomeEnv } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));
const TOOL = path.join(ROOT, 'scripts', 'tools', 'command-corpus.js');
const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));

const NOW = '2026-12-12T00:00:00.000Z';
const IN_RANGE = '2026-12-10T10:00:00.000Z';
const LATER = '2026-12-11T09:00:00.000Z';
const TOO_OLD = '2026-11-01T10:00:00.000Z';
// una credencial de juguete con la forma de las de GitHub, armada acá para que el archivo no la traiga escrita
const FAKE_TOKEN = ['ghp', 'y'.repeat(36)].join('_');

function home(t) {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'command-corpus-'));
  t.after(() => fs.rmSync(h, { recursive: true, force: true }));
  return h;
}
function run(h, args, cwd) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(TYCON_|CLAUDE_|CODEX_)/.test(k)) env[k] = v;
  Object.assign(env, fakeHomeEnv(h));
  const r = spawnSync(process.execPath, [TOOL, ...args], { env, cwd, encoding: 'utf8', timeout: 60000, windowsHide: true });
  return { status: r.status, out: r.stdout, err: r.stderr };
}

const bash = (at, cwd, ...commands) => ({
  type: 'assistant', timestamp: at, cwd, sessionId: 's1',
  message: { role: 'assistant', content: commands.map((command, i) => ({ type: 'tool_use', id: `t${i}`, name: 'Bash', input: { command } })) },
});
function writeLog(file, lines) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
}
function seed(h) {
  const projects = path.join(h, '.claude', 'projects');
  writeLog(path.join(projects, '-proj-a', 'sess-1.jsonl'), [
    bash(IN_RANGE, '/work/a', 'git status', `git push https://${FAKE_TOKEN}@example.invalid/x`),
    bash(LATER, '/work/a', 'git status'),
    bash(TOO_OLD, '/work/a', 'echo viejo'),
    { type: 'assistant', timestamp: IN_RANGE, cwd: '/work/a', message: { content: [{ type: 'tool_use', id: 'r', name: 'Read', input: { file_path: '/x' } }] } },
    { type: 'api-request-shape', timestamp: IN_RANGE, shape: { tools: [{ type: 'tool_use', name: 'Bash' }] } },
    '{"type":"assistant","tool_use" "Bash" roto',
  ]);
  writeLog(path.join(projects, '-proj-a', 'sess-1', 'subagents', 'agent-1.jsonl'), [bash(IN_RANGE, '/work/b', 'npm test -- foo')]);
  return projects;
}
const readCorpus = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

test('T1 Corpus_BashCommandsInPeriod_FromSessionsAndSubagents — junta por comando y carpeta, con los subagentes, sin lo viejo ni lo que no es consola', (t) => {
  const h = home(t);
  seed(h);
  const out = path.join(h, 'local', 'corpus.jsonl');
  const r = run(h, ['--now', NOW, '--out', out, '--json']);
  assert.strictEqual(r.status, 0, r.err);
  const entries = readCorpus(out);
  const byCommand = Object.fromEntries(entries.map((e) => [e.command, e]));
  assert.deepStrictEqual(Object.keys(byCommand).sort(), ['git push https://' + FAKE_TOKEN + '@example.invalid/x', 'git status', 'npm test -- foo'].sort());
  assert.strictEqual(byCommand['git status'].count, 2);
  assert.strictEqual(byCommand['git status'].first, IN_RANGE);
  assert.strictEqual(byCommand['git status'].last, LATER);
  assert.strictEqual(byCommand['npm test -- foo'].cwd, '/work/b', 'el comando del subagente, con su carpeta');
  const summary = JSON.parse(r.out);
  assert.strictEqual(summary.commands, 4);
  assert.strictEqual(summary.distinct, 3);
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(out).mode & 0o777, 0o600, 'sólo para su dueño');
});

test('T2 Corpus_InsideARepo_Refuses — adentro de una carpeta con .git arriba no escribe nada', (t) => {
  const h = home(t);
  seed(h);
  const repo = path.join(h, 'some-repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  const out = path.join(repo, 'deep', 'corpus.jsonl');
  const r = run(h, ['--now', NOW, '--out', out]);
  assert.strictEqual(r.status, 2);
  assert.match(r.err, /adentro de un repo/);
  assert.strictEqual(fs.existsSync(out), false);
});

test('T3 Corpus_SyncedFolders_Refuses — ni Documentos, el Escritorio o la Biblioteca de la casa, ni iCloud, OneDrive, Dropbox o Google Drive', (t) => {
  const h = home(t);
  seed(h);
  fs.mkdirSync(path.join(h, 'Documents'), { recursive: true });
  for (const rel of [['Documents', 'c.jsonl'], ['documents', 'c.jsonl'], ['DESKTOP', 'x', 'c.jsonl'], ['Desktop', 'x', 'c.jsonl'], ['Library', 'some-cloud', 'c.jsonl'],
    ['Library', 'CloudStorage', 'GoogleDrive-a', 'c.jsonl'], ['iCloud Drive', 'c.jsonl'], ['OneDrive - Org', 'c.jsonl'], ['Dropbox', 'c.jsonl'], ['My Drive', 'c.jsonl']]) {
    const out = path.join(h, ...rel);
    const r = run(h, ['--now', NOW, '--out', out]);
    assert.strictEqual(r.status, 2, rel.join('/'));
    assert.match(r.err, /sincroniza/, rel.join('/'));
    assert.strictEqual(fs.existsSync(out), false, rel.join('/'));
  }
});

test('T4 Corpus_Output_NeverShowsACommand — la salida dice cuántos y dónde, nunca un comando', (t) => {
  const h = home(t);
  seed(h);
  const out = path.join(h, 'local', 'corpus.jsonl');
  for (const args of [[], ['--json']]) {
    const r = run(h, ['--now', NOW, '--out', out, ...args]);
    assert.strictEqual(r.status, 0, r.err);
    assert.ok(!r.out.includes(FAKE_TOKEN) && !r.out.includes('git status') && !r.err.includes(FAKE_TOKEN));
  }
});

test('T5 Corpus_Default_InTheStateFolder — sin --out va a la carpeta del estado del arnés de la máquina', (t) => {
  const h = home(t);
  seed(h);
  const r = run(h, ['--now', NOW]);
  assert.strictEqual(r.status, 0, r.err);
  const expected = path.join(TH.stateDir(h), 'command-corpus', 'corpus.jsonl');
  assert.strictEqual(readCorpus(expected).length, 3);
});

test('T6 Corpus_Usage — una opción que no entiende, un período sin sentido o sin registros: 2', (t) => {
  const h = home(t);
  assert.strictEqual(run(h, ['--nope']).status, 2);
  assert.strictEqual(run(h, ['--days', '0']).status, 2);
  assert.strictEqual(run(h, ['--now', 'ayer']).status, 2);
  const r = run(h, ['--now', NOW, '--out', path.join(h, 'local', 'c.jsonl')]);
  assert.strictEqual(r.status, 2);
  assert.match(r.err, /no hay registros/);
});

test('T7 Corpus_LinksAndRelativePaths_Refuses — un enlace a Documentos o a un repo, o una ruta relativa adentro de un repo, tampoco', { skip: process.platform === 'win32' && 'los enlaces simbólicos piden permisos en Windows' }, (t) => {
  const h = home(t);
  seed(h);
  fs.mkdirSync(path.join(h, 'Documents'), { recursive: true });
  const repo = path.join(h, 'some-repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'sub'), { recursive: true });
  fs.symlinkSync(path.join(h, 'Documents'), path.join(h, 'to-docs'));
  fs.symlinkSync(path.join(repo, 'sub'), path.join(h, 'to-repo'));
  for (const [out, why] of [[path.join(h, 'to-docs', 'c.jsonl'), /sincroniza/], [path.join(h, 'to-repo', 'c.jsonl'), /adentro de un repo/]]) {
    const r = run(h, ['--now', NOW, '--out', out]);
    assert.strictEqual(r.status, 2, out);
    assert.match(r.err, why);
  }
  const rel = run(h, ['--now', NOW, '--out', 'corpus.jsonl'], path.join(repo, 'sub'));
  assert.strictEqual(rel.status, 2);
  assert.match(rel.err, /adentro de un repo/);
  assert.strictEqual(fs.existsSync(path.join(repo, 'sub', 'corpus.jsonl')), false);
});

test('T8 Corpus_WorkflowSubagents_Included — los registros de los revisores de un flujo, cinco carpetas abajo, entran', (t) => {
  const h = home(t);
  const projects = seed(h);
  writeLog(path.join(projects, '-proj-a', 'sess-1', 'subagents', 'workflows', 'wf-1', 'agent-2.jsonl'), [bash(IN_RANGE, '/work/c', 'git diff --stat')]);
  const out = path.join(h, 'local', 'corpus.jsonl');
  const r = run(h, ['--now', NOW, '--out', out]);
  assert.strictEqual(r.status, 0, r.err);
  assert.ok(readCorpus(out).some((e) => e.command === 'git diff --stat' && e.cwd === '/work/c'));
});

test('T9 Corpus_NothingInPeriod_NoEmptyCorpus — sin comandos en el período sale con 2 y no escribe un corpus vacío', (t) => {
  const h = home(t);
  seed(h);
  const out = path.join(h, 'local', 'corpus.jsonl');
  const r = run(h, ['--now', '2026-10-01T00:00:00.000Z', '--out', out]);
  assert.strictEqual(r.status, 2);
  assert.match(r.err, /ningún comando/);
  assert.strictEqual(fs.existsSync(out), false);
});

test('T10 Corpus_UnreadableLog_CountedAndSaid — un registro que no se puede leer se cuenta y se avisa', { skip: (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) && 'los permisos no frenan la lectura acá' }, (t) => {
  const h = home(t);
  const projects = seed(h);
  const locked = path.join(projects, '-proj-b', 'sess-2.jsonl');
  writeLog(locked, [bash(IN_RANGE, '/work/d', 'echo hidden')]);
  fs.chmodSync(locked, 0o000);
  t.after(() => { try { fs.chmodSync(locked, 0o600); } catch { /* la casa ya se borró */ } });
  const out = path.join(h, 'local', 'corpus.jsonl');
  const r = run(h, ['--now', NOW, '--out', out, '--json']);
  assert.strictEqual(r.status, 0, r.err);
  assert.strictEqual(JSON.parse(r.out).unreadable, 1);
  const text = run(h, ['--now', NOW, '--out', out]);
  assert.match(text.out, /1 registro\(s\) no se pudieron leer/);
});
