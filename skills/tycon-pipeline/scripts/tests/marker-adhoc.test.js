#!/usr/bin/env node
'use strict';
/**
 * marker-adhoc.test.js — `marker.js adhoc test` corre los controles del commit antes de las pruebas y después del
 * verde (T-822, T-1263).
 *
 * En el camino corto, las pruebas en verde son lo que habilita revisar y guardar. Un control del commit que frena se veía
 * recién al commitear, después de revisar: el arreglo cambiaba la huella y la revisión se repetía. Ahora, con las pruebas
 * en verde, `adhoc test` corre los controles sobre lo que hay en el disco y sale 1 con lo que dijeron. El registro de las
 * pruebas queda como fue: pasaron.
 *
 * Nunca toca la casa real: una casa y un repo de juguete, y git sin la configuración de la persona.
 * stable-data: la hora sólo firma el carril de juguete; no se compara con nada guardado.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/marker-adhoc.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { emptyGitConfig } = require('../../../../scripts/tests/lib/empty-git-config.js');
const { execFileSync, spawnSync } = require('child_process');

// sin arnés instalado packs.default no se puede leer: la suite fija el valor del perfil del equipo, como la del carril
process.env.TYCON_PACKS_DEFAULT = 'all';

const MARKER = path.join(__dirname, '..', 'marker.js');
const ENV_GIT = { GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const git = (dir, ...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', dir, ...a], { encoding: 'utf8', env: { ...process.env, ...ENV_GIT } }).trim();

/** Un repo con un commit, un gancho pre-commit que frena `prohibido.txt` y un carril abierto y firmado sobre `src/a.js`. */
function escenario(sid) {
  const home = tmp('tycon-adhoc-home-');
  const dir = tmp('tycon-adhoc-repo-');
  git(dir, 'init', '-q', '--template=', '-b', 'feat/x');
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  git(dir, 'add', '.');
  git(dir, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'base');
  fs.mkdirSync(path.join(dir, '.git', 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.git', 'hooks', 'pre-commit'),
    '#!/bin/sh\nif git diff --cached --name-only | grep prohibido >/dev/null; then echo "⛔ historia interna en un comentario de prohibido.txt" >&2; exit 1; fi\nexit 0\n', { mode: 0o755 });
  fs.mkdirSync(path.join(dir, 'src'));
  const a = path.join(dir, 'src', 'a.js');
  fs.writeFileSync(a, 'module.exports = 1;\n');
  const state = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const ts = new Date().toISOString();
  fs.writeFileSync(path.join(state, 'adhoc', `${sid}.json`), JSON.stringify({ reason: 'arreglo del combo de clientes', maxFiles: 5, files: [a], allowedFiles: [a],
    declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio', bases: { [dir]: { sha: git(dir, 'rev-parse', 'HEAD'), traida: true } } }));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid })}\n`);
  const correr = (args) => {
    const env = { ...process.env, ...ENV_GIT, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid };
    delete env.NODE_OPTIONS;
    delete env.TYCON_COMMIT_CHECKS_FIRST;
    return spawnSync(process.execPath, [MARKER, ...args], { cwd: fs.existsSync(dir) ? dir : home, encoding: 'utf8', env });
  };
  const carril = () => JSON.parse(fs.readFileSync(path.join(state, 'adhoc', `${sid}.json`), 'utf8'));
  const guardar = (c) => fs.writeFileSync(path.join(state, 'adhoc', `${sid}.json`), JSON.stringify(c));
  return { home, dir, correr, carril, guardar };
}

const VERDE = ['adhoc', 'test', '--', process.execPath, '-e', 'process.exit(0)'];

// 🔴 Falla con: el control del commit pide un arreglo (un comentario) recién después de una corrida verde, y el
//    arreglo la vence: hay que repetir la corrida entera (T-1263). Ahora mira antes de correr y no corre nada.
test('T-822 T-1263 AdhocTest_ControlDelCommitFrena_AntesDeCorrer_SaleUnoConElMotivo @T-822', () => {
  const E = escenario('s822adhoc');
  fs.writeFileSync(path.join(E.dir, 'src', 'prohibido.txt'), 'x\n');
  const marca = path.join(E.home, 'corrio');
  const r = E.correr(['adhoc', 'test', '--', process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(marca)}, '')`]);
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /no corrí las pruebas/);
  assert.match(r.stderr, /historia interna en un comentario de prohibido\.txt/, 'dice qué dijo el control');
  assert.match(r.stderr, /volvé a correr `adhoc test`/, 'dice qué hacer después');
  assert.ok(!fs.existsSync(marca), 'las pruebas no corrieron');
  assert.equal(E.carril().pruebas, undefined, 'no queda una corrida anotada');
  assert.equal(git(E.dir, 'diff', '--cached', '--name-only'), '', 'el índice de la persona queda como estaba');
  // arreglado, sale 0
  fs.rmSync(path.join(E.dir, 'src', 'prohibido.txt'));
  const ok = E.correr(VERDE);
  assert.equal(ok.status, 0, ok.stderr);
});

test('T-822 AdhocTestRojo_NoCorreLosControlesDespues @T-822', () => {
  const E = escenario('s822rojo');
  const r = E.correr(['adhoc', 'test', '--', process.execPath, '-e', 'process.exit(3)']);
  assert.equal(r.status, 3, 'sale con el código de las pruebas, sin sumar los controles');
  assert.doesNotMatch(r.stderr, /las pruebas pasaron, pero/);
  assert.equal(E.carril().pruebas.codigo, 3, 'la corrida roja queda anotada como fue');
});

// 🔴 Falla con: un repo del carril que ya no está en disco (una copia retirada) haciendo salir 1 a cada verde, sin nada
// que la sesión pueda arreglar.
test('T-822 AdhocTestVerde_RepoDelCarrilQueYaNoEsta_AvisaYSigue @T-822', () => {
  const E = escenario('s822ido');
  const ido = tmp('tycon-adhoc-ido-');
  git(ido, 'init', '-q', '--template=', '-b', 'feat/x');
  const c = E.carril();
  E.guardar({ ...c, bases: { ...c.bases, [ido]: { sha: 'abc', traida: true } } });
  fs.rmSync(ido, { recursive: true, force: true });
  const r = E.correr(VERDE);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stderr, /ya no es un repo \(no está en disco o perdió su \.git\): sus controles del commit no se corrieron/);
  assert.doesNotMatch(r.stderr, /las pruebas pasaron, pero/);
});

// 🔴 Falla con: un carril sin ningún repo en disco dando el verde sin decir que los controles del commit no corrieron.
test('T-822 AdhocTestVerde_SinNingunRepo_LoDiceYLoAnota @T-822', () => {
  const E = escenario('s822ninguno');
  fs.rmSync(E.dir, { recursive: true, force: true });
  const r = E.correr(VERDE);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stderr, /el carril no tiene ningún repo en disco: los controles del commit no se corrieron/);
  const log = fs.readFileSync(path.join(E.home, '.claude', '.tycon-pipeline', 'adhoc.log'), 'utf8');
  assert.match(log, /"kind":"ADHOC_COMMIT_CHECKS"[^\n]*"sinRepos":true/, 'queda anotado');
});

// 🔴 Falla con: `--repo` ignorado al correr los controles: en un carril de dos repos, el verde de uno frena por lo que
// falta en el otro.
test('T-897 AdhocTestConRepo_CarrilDeDosRepos_MiraSoloElPedido @T-897', () => {
  const E = escenario('s897repo');
  const otro = escenario('s897otro');
  fs.writeFileSync(path.join(otro.dir, 'src', 'prohibido.txt'), 'x\n');
  const c = E.carril();
  const b = path.join(otro.dir, 'src', 'a.js');
  E.guardar({ ...c, files: [...c.files, b], allowedFiles: [...c.allowedFiles, b], bases: { ...c.bases, ...otro.carril().bases } });
  const uno = E.correr(['adhoc', 'test', '--repo', path.basename(E.dir), '--', process.execPath, '-e', 'process.exit(0)']);
  assert.equal(uno.status, 0, uno.stderr + uno.stdout);
  assert.doesNotMatch(uno.stderr, /las pruebas pasaron, pero/);
  assert.doesNotMatch(uno.stderr, /no se corrieron/, 'los controles corrieron en el repo pedido');
  // sin `--repo`, los dos: frena lo del otro
  const todos = E.correr(VERDE);
  assert.equal(todos.status, 1, todos.stderr + todos.stdout);
  assert.match(todos.stderr, /historia interna en un comentario de prohibido\.txt/);
});
