#!/usr/bin/env node
'use strict';
/**
 * trunk-branch.test.js — la rama troncal que declara cada repo (`trunk_branch` en `.tycon/advisors.yaml`).
 *
 * QUÉ CUIDA: que un repo cuya troncal no es main la pueda nombrar, que sin nombrarla siga siendo main, y que declararla
 * pida commit: la troncal decide qué archivos descuentan los controles del cierre, así que un yaml escrito sólo en la
 * carpeta no la cambia. Un valor que no es un nombre de rama no se usa y se dice.
 *
 * Corre sobre repos de juguete. Correr: node --test skills/tycon-pipeline/scripts/tests/trunk-branch.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const LIB = path.join(__dirname, '..', 'lib', 'trunk-branch.js');

// commits de fecha fija y sin el mantenimiento automático de git: el repo de juguete da lo mismo en cada corrida
const GIT_ENV = {
  GIT_AUTHOR_NAME: 'prueba', GIT_AUTHOR_EMAIL: 'prueba@noreply', GIT_COMMITTER_NAME: 'prueba',
  GIT_COMMITTER_EMAIL: 'prueba@noreply', GIT_AUTHOR_DATE: '2026-12-01T10:00:00Z', GIT_COMMITTER_DATE: '2026-12-01T10:00:00Z',
};
const git = (repo, ...args) => execFileSync('git', ['-C', repo, '-c', 'core.hooksPath=/dev/null', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...GIT_ENV } }).trim();

/** Un repo con un commit; `yaml` (si viene) queda commiteado en `.tycon/advisors.yaml`. */
function repoCon(yaml) {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trunk-')));
  git(repo, 'init', '-q');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  if (yaml !== undefined) {
    fs.mkdirSync(path.join(repo, '.tycon'));
    fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), yaml);
  }
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'base');
  return repo;
}
const borrar = (repo) => fs.rmSync(repo, { recursive: true, force: true });

test('Troncal_SinDeclarar_EsMain @story-1.8 @ac-3 — sin la llave, o sin el archivo, la troncal es main y no está declarada', () => {
  const { trunkOf } = require(LIB);
  for (const yaml of [undefined, 'packs: [uno]\npipeline:\n  story_gate: true\n']) {
    const repo = repoCon(yaml);
    assert.deepEqual(trunkOf(repo), { name: 'main', declared: false, ref: 'refs/remotes/origin/main', short: 'origin/main', problem: null }, String(yaml));
    borrar(repo);
  }
});

test('Troncal_Declarada_SuNombreYSuReferencia @story-1.8 @ac-1 — la llave de primer nivel, con comillas o con comentario', () => {
  const { trunkOf } = require(LIB);
  const casos = [
    ['trunk_branch: staging\n', 'staging'],
    ['packs: [uno]\ntrunk_branch: "staging"   # la rama a la que se mergea\n', 'staging'],
    ["trunk_branch: 'release/2.x'\n", 'release/2.x'],
    ['﻿trunk_branch: des\r\nvisual_plan: true\r\n', 'des'],
  ];
  for (const [yaml, nombre] of casos) {
    const repo = repoCon(yaml);
    assert.deepEqual(trunkOf(repo), { name: nombre, declared: true, ref: `refs/remotes/origin/${nombre}`, short: `origin/${nombre}`, problem: null }, yaml);
    borrar(repo);
  }
});

test('Troncal_AnidadaNoCuenta @story-1.8 @ac-3 — una llave con el mismo nombre dentro de otro bloque no es la troncal', () => {
  const { trunkOf } = require(LIB);
  const repo = repoCon('merge:\n  trunk_branch: staging\n');
  assert.equal(trunkOf(repo).name, 'main');
  assert.equal(trunkOf(repo).declared, false);
  borrar(repo);
});

test('Troncal_ValorInvalido_NoSeUsa @story-1.8 @ac-4 — un valor que no es un nombre de rama deja la troncal sin nombre, con el problema dicho', () => {
  const { trunkOf } = require(LIB);
  for (const valor of ['', '~', 'null', 'dos palabras', '-rf', '--upload-pack=x', 'a..b', '../main', 'staging/', '/staging', 'rama.lock', 'a//b', 'x~1', 'x^', 'x:y', '[staging]', 'origin/', 'HEAD@{1}', 'a\\b', 'HEAD', 'head', 'origin/staging', 'refs/heads/staging']) {
    const repo = repoCon(`trunk_branch: ${valor}\n`);
    const t = trunkOf(repo);
    assert.equal(t.declared, true, valor);
    assert.equal(t.name, null, `«${valor}» no es una rama: ${JSON.stringify(t)}`);
    assert.equal(t.ref, null, valor);
    assert.equal(t.short, null, valor);
    assert.match(String(t.problem), /trunk_branch/, `el problema nombra la llave: ${JSON.stringify(t)}`);
    borrar(repo);
  }
});

test('Troncal_SoloEnLaCarpeta_NoVale @story-1.8 @ac-3 — declararla o cambiarla sin commitear no cambia la troncal', () => {
  const { trunkOf } = require(LIB);
  // sin declarar en el commit, escrita sólo en la carpeta: sigue siendo main
  const repo = repoCon(undefined);
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), 'trunk_branch: staging\n');
  assert.equal(trunkOf(repo).name, 'main', 'sin commitear no vale');
  assert.equal(trunkOf(repo).declared, false);
  // commiteada vale
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'declara la troncal');
  assert.equal(trunkOf(repo).name, 'staging', 'commiteada vale');
  // cambiada en la carpeta: sigue la commiteada
  fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), 'trunk_branch: otra\n');
  assert.equal(trunkOf(repo).name, 'staging', 'el cambio sin commitear no vale');
  borrar(repo);
});

test('Troncal_RepoSinHistoria_LeeLaCarpeta @story-1.8 @ac-1 — sin ningún commit no hay contra qué contrastar: vale la carpeta', () => {
  const { trunkOf } = require(LIB);
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trunk-')));
  git(repo, 'init', '-q');
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), 'trunk_branch: staging\n');
  assert.equal(trunkOf(repo).name, 'staging');
  borrar(repo);
});

test('Troncal_LeidaDeLaBase_NoDeLaPunta @story-1.8 @ac-3 — con el commit de arranque, la declaración sale de ese commit: declararla durante la corrida no vale para esa corrida', () => {
  // 🔴 rojo si: la llave se lee de la punta → un commit de la misma corrida que declara la troncal ya le afloja el control.
  const { trunkOf } = require(LIB);
  const repo = repoCon(undefined);
  const base = git(repo, 'rev-parse', 'HEAD');
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), 'trunk_branch: staging\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'la corrida declara la troncal');
  assert.equal(trunkOf(repo).name, 'staging', 'sin base, el último commit');
  assert.deepEqual(trunkOf(repo, base), { name: 'main', declared: false, ref: 'refs/remotes/origin/main', short: 'origin/main', problem: null }, 'la base no la declara');
  // la corrida siguiente arranca de un commit que ya la declara
  const siguiente = git(repo, 'rev-parse', 'HEAD');
  assert.equal(trunkOf(repo, siguiente).name, 'staging');
  // y el .yml también se lee de la base
  git(repo, 'mv', '.tycon/advisors.yaml', '.tycon/advisors.yml');
  git(repo, 'commit', '-q', '-m', 'renombra');
  assert.equal(trunkOf(repo, git(repo, 'rev-parse', 'HEAD')).name, 'staging');
  borrar(repo);
});

test('Troncal_BaseIlegible_NoDescuenta @story-1.8 @ac-4 — un commit de arranque que git no lee deja la troncal sin nombre, con el problema dicho', () => {
  const { trunkOf } = require(LIB);
  const repo = repoCon('trunk_branch: staging\n');
  const t = trunkOf(repo, '0123456789abcdef0123456789abcdef01234567');
  assert.equal(t.name, null, JSON.stringify(t));
  assert.equal(t.ref, null);
  assert.match(String(t.problem), /commit de arranque/, JSON.stringify(t));
  borrar(repo);
});
