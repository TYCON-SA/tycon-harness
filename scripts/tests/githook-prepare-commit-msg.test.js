#!/usr/bin/env node
'use strict';
// githook-prepare-commit-msg.test.js — T-533: el rastro de la ejecución (las líneas Harness-* de T-518) lo pone también
// git, con el gancho global prepare-commit-msg, así un commit que no pasa por el freno de la consola no lo pierde.
//
// El caso: dentro de una ejecución, un commit que hace un guion, un `sh -c` o el editor no lo ve el freno del commit
// (on-pre-commit.js, que mira los comandos de la consola), y salía sin Harness-Story ni Harness-Run. Ahora git corre el
// gancho en cualquier commit: con la ejecución de esa sesión en ese repo, agrega las líneas; sin ejecución (la terminal
// de una persona), no toca nada. Un merge no las lleva: no es trabajo de la historia.
//
// Commits de verdad sobre un repo de juguete, con la carpeta de ganchos apuntando a la copia del gancho (como queda en
// ~/.git-hooks) y una casa temporal con el marcador de la sesión.
// Correr: node --test scripts/tests/githook-prepare-commit-msg.test.js < /dev/null

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const GANCHO = path.join(RAIZ, 'scripts', 'hooks', 'git-prepare-commit-msg-global.sh');
const FECHA = '2026-01-01T10:00:00';
const SID = 'sesion-rastro-533';

function mundo(t, { conEjecucion = true } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rastro-gancho-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const ganchos = path.join(base, 'git-hooks');
  const repo = path.join(base, 'repo');
  // el arnés instalado, donde lo busca el gancho copiado: la casa propia del arnés
  fs.mkdirSync(path.join(home, '.tycon'), { recursive: true });
  fs.symlinkSync(RAIZ, path.join(home, '.tycon', 'harness'));
  fs.mkdirSync(ganchos);
  // la copia del gancho, como la deja el instalador en la carpeta global, con su places.sh al lado
  if (fs.existsSync(GANCHO)) {
    fs.copyFileSync(GANCHO, path.join(ganchos, 'prepare-commit-msg'));
    fs.chmodSync(path.join(ganchos, 'prepare-commit-msg'), 0o755);
  }
  const env = {
    ...process.env, HOME: home, USERPROFILE: home, TYCON_HOME: '', TYCON_GUIDES_DIR: '', CODEX_SESSION_ID: '', ANTHROPIC_MODEL: '',
    GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
  };
  delete env.TYCON_GUIDES_DIR;
  delete env.TYCON_HOME;
  const git = (e, ...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', `core.hooksPath=${ganchos}`, '-C', repo, ...a], { env: e, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  fs.mkdirSync(repo);
  git(env, 'init', '-q', '-b', 'feat/x');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  git(env, 'add', '.');
  git(env, 'commit', '-qm', 'inicio');
  const runDir = path.join(repo, '.advisors', 'pipeline-runs', '9-9-20261205120000');
  if (conEjecucion) {
    const estado = path.join(home, '.tycon', 'state', 'active');
    fs.mkdirSync(estado, { recursive: true });
    // stable-data: el marcador lleva la hora de ahora porque uno viejo se toma por abandonado y no se lee
    fs.writeFileSync(path.join(estado, `${SID}.json`), JSON.stringify({
      storyId: '9.9', storyPath: path.join(repo, 'specs', '9-9.md'), repoPath: repo, runDir, sessionId: SID,
      startedAt: new Date().toISOString(), lastTouch: new Date().toISOString(), stepsCompleted: [], stepsPending: [],
    }));
  }
  const deLaSesion = { ...env, CLAUDE_CODE_SESSION_ID: SID };
  const sinSesion = { ...env, CLAUDE_CODE_SESSION_ID: '' };
  const commitear = (e, archivo, ...extra) => {
    fs.writeFileSync(path.join(repo, archivo), `${archivo}\n`);
    git(e, 'add', archivo);
    const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', `core.hooksPath=${ganchos}`, '-C', repo, 'commit', '-q', ...extra], { env: e, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    return git(e, 'log', '-1', '--format=%B');
  };
  return { repo, git, commitear, deLaSesion, sinSesion, env };
}

test('T1 Gancho_CommitDeLaEjecucionFueraDelFreno_LlevaElRastro', (t) => {
  const m = mundo(t);
  const msg = m.commitear(m.deLaSesion, 'b.txt', '-m', 'feat: algo hecho por un guion');
  assert.match(msg, /^Harness-Story: 9\.9$/m, msg);
  assert.match(msg, /^Harness-Run: 9-9-20261205120000$/m, msg);
  assert.match(msg, /^feat: algo hecho por un guion/, 'el mensaje sigue siendo el suyo');
});

test('T2 Gancho_SinEjecucion_NoTocaElMensaje', (t) => {
  // la terminal de una persona: sin sesión
  const m = mundo(t);
  const msg = m.commitear(m.sinSesion, 'c.txt', '-m', 'fix: a mano');
  assert.strictEqual(msg, 'fix: a mano');
  // una sesión sin ejecución en este repo
  const n = mundo(t, { conEjecucion: false });
  assert.strictEqual(n.commitear(n.deLaSesion, 'd.txt', '-m', 'fix: otra'), 'fix: otra');
});

test('T3 Gancho_YaConLasLineas_NoLasDuplica', (t) => {
  const m = mundo(t);
  const msg = m.commitear(m.deLaSesion, 'e.txt', '-m', 'feat: con rastro', '--trailer', 'Harness-Story: 9.9');
  assert.strictEqual((msg.match(/^Harness-Story:/gm) || []).length, 1, msg);
  assert.match(msg, /^Harness-Run: 9-9-20261205120000$/m);
});

test('T4 Gancho_Merge_NoLlevaElRastro', (t) => {
  const m = mundo(t);
  m.git(m.env, 'switch', '-q', '-c', 'otra');
  m.commitear(m.sinSesion, 'f.txt', '-m', 'en otra rama');
  m.git(m.env, 'switch', '-q', 'feat/x');
  m.commitear(m.sinSesion, 'g.txt', '-m', 'en la rama');
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', `core.hooksPath=${path.dirname(path.join(m.repo, '..', 'git-hooks', 'x'))}`, '-C', m.repo, 'merge', '-q', '--no-ff', '-m', 'trae otra', 'otra'], { env: m.deLaSesion, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const msg = m.git(m.env, 'log', '-1', '--format=%B');
  assert.doesNotMatch(msg, /Harness-/, msg);
});

test('T5 Gancho_DelegaEnElDelRepo', (t) => {
  // el prepare-commit-msg propio del repo (.githooks/) sigue corriendo: la carpeta global no lo deja mudo
  const m = mundo(t);
  fs.mkdirSync(path.join(m.repo, '.githooks'));
  fs.writeFileSync(path.join(m.repo, '.githooks', 'prepare-commit-msg'), '#!/bin/sh\nprintf "\\nRepo-Hook: si\\n" >> "$1"\n');
  fs.chmodSync(path.join(m.repo, '.githooks', 'prepare-commit-msg'), 0o755);
  const msg = m.commitear(m.deLaSesion, 'h.txt', '-m', 'feat: con el del repo');
  assert.match(msg, /Repo-Hook: si/, msg);
  assert.match(msg, /^Harness-Story: 9\.9$/m, msg);
});
