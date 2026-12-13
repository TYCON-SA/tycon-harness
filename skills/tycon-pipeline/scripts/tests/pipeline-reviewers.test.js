#!/usr/bin/env node
'use strict';
/**
 * pipeline-reviewers.test.js — un pedido del set de revisores que frena un control del commit no gasta la vuelta (T-822).
 *
 * Si `pipeline.js advisors` anota la vuelta como servida antes de correr los controles del commit y uno frena, la sesión
 * arregla, pide de nuevo y ya es la vuelta siguiente, sin ningún revisor lanzado. La vuelta se anota recién con la vuelta
 * congelada, como en `smart-reloop`.
 *
 * Nunca toca la casa real: una casa y un repo de juguete, y git sin la configuración de la persona.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/pipeline-reviewers.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { emptyGitConfig } = require('../../../../scripts/tests/lib/empty-git-config.js');
const { spawnSync, execFileSync } = require('child_process');

// Un repo sin `packs:` toma los paquetes de `packs.default`: acá se usan todos los instalados, como en reloop-rethink.
process.env.TYCON_PACKS_DEFAULT = (process.env.TYCON_PACKS_DEFAULT || '').trim() || 'all';

const SCRIPTS = path.join(__dirname, '..');
const PIPELINE = path.join(SCRIPTS, 'pipeline.js');
const rt = require(path.join(SCRIPTS, 'lib', 'rethink.js'));
const RUN = '9.9-20261018000000';
const ENV_GIT = { GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };

/** Un repo con una story, la carpeta de su corrida y un gancho pre-commit que frena `prohibido.txt`. */
function repoConGancho() {
  const r = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-vuelta-repo-')));
  const git = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', r, ...a], { stdio: 'ignore', env: { ...process.env, ...ENV_GIT } });
  fs.mkdirSync(path.join(r, 'src'), { recursive: true });
  fs.writeFileSync(path.join(r, 'src', 'a.js'), '// base\n');
  fs.writeFileSync(path.join(r, 'story.md'), ['---', 'story: 9.9', 'epic: 9', 'status: in-progress', '---', '', '## Acceptance Criteria', '- AC1: x', ''].join('\n'));
  const run = path.join(r, '.advisors', 'pipeline-runs', RUN);
  fs.mkdirSync(run, { recursive: true });
  fs.writeFileSync(path.join(run, '.keep'), '');
  git('init', '-q', '--template='); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  git('add', '.'); git('commit', '-qm', 'base');
  fs.mkdirSync(path.join(r, '.git', 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(r, '.git', 'hooks', 'pre-commit'),
    '#!/bin/sh\nif git diff --cached --name-only | grep prohibido >/dev/null; then echo "⛔ historia interna en un comentario de prohibido.txt" >&2; exit 1; fi\nexit 0\n', { mode: 0o755 });
  // el cambio de la historia, sin commitear
  fs.writeFileSync(path.join(r, 'src', 'a.js'), '// base\nmodule.exports = 2;\n');
  return { repo: r, run };
}

test('T-822 PedidoFrenadoPorElCommit_NoGastaLaVuelta @T-822', () => {
  const { repo, run } = repoConGancho();
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-vuelta-home-')));
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline'), { recursive: true });
  const env = { ...process.env, ...ENV_GIT, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: 'test-vuelta-822', TYCON_TODAY: '2026-10-18', TYCON_COMMIT_CHECKS_FIRST: '' };
  const pedir = () => spawnSync(process.execPath, [PIPELINE, 'advisors', '--iter', '1', '--repo', repo, '--story', path.join(repo, 'story.md'), '--files', 'src/a.js'],
    { encoding: 'utf8', env, cwd: repo });
  fs.writeFileSync(path.join(repo, 'src', 'prohibido.txt'), 'x\n');
  const frenado = pedir();
  assert.notEqual(frenado.status, 0, `el pedido tendría que frenar: ${frenado.stdout.slice(0, 200)}`);
  assert.match(frenado.stderr, /historia interna en un comentario de prohibido\.txt/);
  assert.equal(rt.readServed(run).last, 0, 'un pedido que no lanzó revisores no cuenta como vuelta');
  // arreglado, el pedido siguiente es la vuelta 1, no la 2
  fs.rmSync(path.join(repo, 'src', 'prohibido.txt'));
  const ok = pedir();
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(rt.readServed(run).served, [1]);
});

// 🔴 Falla con: un pedido que no lanzó revisores contado como vuelta servida, por cualquier motivo: el chequeo previo de
// la ventana de permiso (que sale antes de congelar) o un pedido rechazado (`smart-reloop --iter 2` con la lista de
// archivos vacía).
test('T-822 PedidoQueNoLanza_NoGastaLaVuelta: el chequeo previo y la lista vacía @T-822', () => {
  const { repo, run } = repoConGancho();
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-vuelta-home-')));
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline'), { recursive: true });
  const env = { ...process.env, ...ENV_GIT, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: 'test-vuelta-822b', TYCON_TODAY: '2026-10-18', TYCON_COMMIT_CHECKS_FIRST: '' };
  const correr = (args, extra = {}) => spawnSync(process.execPath, [PIPELINE, ...args, '--repo', repo, '--story', path.join(repo, 'story.md')],
    { encoding: 'utf8', env: { ...env, ...extra }, cwd: repo });
  const previo = correr(['advisors', '--iter', '1', '--files', 'src/a.js'], { TYCON_SIGN_PRECHECK: '1' });
  assert.equal(previo.status, 0, previo.stderr);
  assert.equal(rt.readServed(run).last, 0, 'el chequeo previo de la ventana no lanza revisores: no cuenta');
  const uno = correr(['advisors', '--iter', '1', '--files', 'src/a.js']);
  assert.equal(uno.status, 0, uno.stderr);
  assert.deepEqual(rt.readServed(run).served, [1]);
  const vacia = correr(['smart-reloop', '--iter', '2', '--files']);
  assert.equal(vacia.status, 2);
  assert.match(vacia.stderr, /--files llegó VACÍO/);
  assert.deepEqual(rt.readServed(run).served, [1], 'un pedido rechazado no gasta la vuelta 2');
});
