#!/usr/bin/env node
'use strict';
// El armado del árbol en GitHub (pipelines/operations/github/prepare-tree.sh) sin rsync en la máquina: rsync no viene en
// todos los Linux (una imagen mínima de Debian no lo trae). Trae los datos de operaciones igual, y lo que el árbol tenía en
// esas carpetas y operaciones ya no trae se va, como con «rsync --delete». Va aparte de operations-github-workflows.test.js
// porque esa prueba no cambia respecto de main (la vigila nightly-sources.test.js, T8).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPTS = ['prepare-tree.sh', 'clone-repos.sh', 'operations-auth.sh', 'annotate.sh'];
const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

function cleanEnv(extra = {}) {
  const e = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(GIT_|HARNESS_|GITHUB_|OPS_|ORG_|GH_|BUILD_|SYSTEM_|TYCON_)/.test(k)) e[k] = v;
  return { ...e, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(os.tmpdir(), 'ops-github-no-global'),
    GIT_AUTHOR_NAME: 'Lab', GIT_AUTHOR_EMAIL: 'lab@example.com', GIT_COMMITTER_NAME: 'Lab', GIT_COMMITTER_EMAIL: 'lab@example.com',
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z', ...extra };
}
function git(dir, args) {
  const r = spawnSync('git', ['-C', dir, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { env: cleanEnv(), encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function write(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
}
const teamRepos = () => `${JSON.stringify({ version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
  profile: { platform: 'github', org: 'acme', repo: 'profile' }, operations: { platform: 'github', org: 'acme', repo: 'operations' } })}\n`;

/** El runner: el arnés en <ws>/harness (con los guiones reales) y el repo de operaciones en <ws>/ops, con su remoto. */
function runner(opsFiles) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-github-minimal-'));
  dirs.push(base);
  const ws = path.join(base, 'ws');
  const h = path.join(ws, 'harness');
  fs.mkdirSync(h, { recursive: true });
  git(h, ['init', '--quiet', '-b', 'main']);
  write(h, { 'scripts/a.js': 'module.exports = 1;\n' });
  for (const rel of ['scripts/ci/harness-tree.js', 'scripts/lib/team-repos.js', ...SCRIPTS.map((s) => `pipelines/operations/github/${s}`)]) {
    fs.mkdirSync(path.dirname(path.join(h, rel)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, rel), path.join(h, rel));
  }
  git(h, ['add', '-A']); git(h, ['commit', '--quiet', '-m', 'el arnés']);
  git(h, ['remote', 'add', 'origin', 'https://example.com/acme/harness.git']);
  const opsRemote = path.join(base, 'operations.git');
  fs.mkdirSync(opsRemote);
  git(opsRemote, ['init', '--quiet', '--bare']);
  git(opsRemote, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  const seed = path.join(base, 'seed');
  git(base, ['clone', '--quiet', opsRemote, seed]);
  write(seed, opsFiles);
  git(seed, ['add', '-A', '-f']); git(seed, ['commit', '--quiet', '-m', 'operaciones']); git(seed, ['branch', '-M', 'main']);
  git(seed, ['push', '--quiet', 'origin', 'main']);
  git(base, ['clone', '--quiet', opsRemote, path.join(ws, 'ops')]);
  const envFile = path.join(base, 'github-env');
  fs.writeFileSync(envFile, '');
  const runnerTemp = path.join(base, 'runner-temp');
  fs.mkdirSync(runnerTemp);
  return { base, ws, h, opsRemote, envFile, runnerTemp };
}
function prepare(w, extra = {}) {
  const r = spawnSync('bash', [path.join(w.h, 'pipelines', 'operations', 'github', 'prepare-tree.sh')], { encoding: 'utf8',
    env: cleanEnv({ GITHUB_WORKSPACE: w.ws, GITHUB_REPOSITORY: 'acme/operations', GITHUB_ENV: w.envFile, OPS_TOKEN: 'token-de-prueba', OPS_REMOTE_URL: w.opsRemote, RUNNER_TEMP: w.runnerTemp, ...extra }) });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

test('PrepareTree_SinRsync: la lista encima sin rsync en la máquina, y lo que operaciones ya no trae se borra', { skip: process.platform === 'win32' && 'el armado de GitHub corre en Linux' }, () => {
  const w = runner({
    'team-repos.json': teamRepos(),
    '.dashboard/sdlc-stage-2026-01-01.json': '{}\n',
    'inbox/dependencies/pending/a1b2c3d4.yaml': 'id: a1b2c3d4\n',
  });
  write(w.h, { '.dashboard/viejo.json': '{}\n' });
  git(w.h, ['add', '-A', '-f']); git(w.h, ['commit', '--quiet', '-m', 'un dato viejo del arnés']);
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'sin-rsync-')); dirs.push(bin);
  fs.writeFileSync(path.join(bin, 'rsync'), '#!/bin/sh\necho "rsync: command not found" >&2\nexit 127\n', { mode: 0o755 });
  const r = prepare(w, { PATH: `${bin}${path.delimiter}${process.env.PATH}` });
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(fs.existsSync(path.join(w.h, '.dashboard', 'sdlc-stage-2026-01-01.json')), 'los datos de operaciones quedaron encima');
  assert.ok(fs.existsSync(path.join(w.h, 'inbox', 'dependencies', 'pending', 'a1b2c3d4.yaml')), 'el buzón también');
  assert.ok(!fs.existsSync(path.join(w.h, '.dashboard', 'viejo.json')), 'lo que operaciones no trae se va');
});
