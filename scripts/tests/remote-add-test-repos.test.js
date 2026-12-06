'use strict';
/**
 * remote-add-test-repos.test.js — `git remote add origin` en un repo de juguete que el mismo comando acaba de crear no
 * cambia a dónde apunta el origin de un repo de verdad, y el freno de escrituras por consola lo deja pasar: es la forma
 * de los guiones de prueba (`git init repo && cd repo && … && git remote add origin ../remoto.git`). Sin esto, el freno
 * no deja correr esos guiones. Cambiar el origin de un repo de verdad sigue frenando.
 *
 * stable-data: repos de juguete en la carpeta temporal; el freno se llama como módulo, con su estado en el repo de prueba.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SCRIPTS = path.resolve(__dirname, '..');
const GATE = path.join(SCRIPTS, '..', 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js');
const { sinGitDelPadre } = require(path.join(SCRIPTS, 'lib', 'clean-git-env.js'));

/** Un repo «de verdad»: con commits y la copia de su origin. */
function repoDeVerdad(t) {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'remote-add-')));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', ...a], { cwd: repo, env: sinGitDelPadre({}), stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('-c', 'user.email=prueba@ejemplo.test', '-c', 'user.name=prueba', 'commit', '-q', '--allow-empty', '-m', 'inicio');
  git('remote', 'add', 'origin', 'https://example.invalid/de-verdad.git');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return repo;
}

const correrEn = (repo) => (command) => require(GATE).handle({ tool_name: 'Bash', tool_input: { command }, cwd: repo, session_id: 'prueba' },
  { stateDir: path.join(repo, 'estado'), installedRoots: [] });

const CAMBIA_ORIGIN = /cambiar a dónde apunta origin/;

test('RemoteAdd_EnUnRepoRecienCreado_Pasa — la forma de los guiones de prueba', (t) => {
  const repo = repoDeVerdad(t);
  const correr = correrEn(repo);
  const pasan = [
    '( cd "${J}" && git init -q --bare remoto.git && git init -q -b main repo && cd repo && echo x > a.txt && git add -A '
      + '&& git -c user.email=t@t -c user.name=t commit -q -m base && git remote add origin ../remoto.git && git push -q origin main )',
    'cd "${L}/temporal" && git init -q -b main juguete && git -C juguete remote add origin https://github.com/acme-pruebas/juguete.git',
    'O20="${T20}/otro"; git init -q -b main "${O20}"; git -C "${O20}" remote add origin https://github.com/acme/otro.git',
    'cd "${L}/repos/producto" && git init -q -b main . && git remote add origin https://dev.azure.com/acme/Producto/_git/Producto',
  ];
  // el primero, suelto, deja `J` sin valor: el commit dentro de esa carpeta lo frena otra regla (no sabe qué repo
  // commitea), y eso está bien. Acá se mira que la regla del origin no lo frene; el guion entero, con `J`, pasa todo
  for (const c of pasan) {
    const r = correr(c) || {};
    assert.doesNotMatch(String(r.block || ''), CAMBIA_ORIGIN, `la regla del origin no frena: ${c}`);
    if (c !== pasan[0]) assert.ok(!r.block, `pasa: ${c}\n${r.block || ''}`);
  }
  // el guion entero, como lo corre la persona
  fs.writeFileSync(path.join(repo, 'guion.sh'), `#!/bin/bash\nset -e\nJ=$(mktemp -d)\n${pasan[0]}\n`);
  const r = correr('bash guion.sh');
  assert.ok(!(r || {}).block, `pasa el guion: ${(r || {}).block || ''}`);
});

test('RemoteAdd_SobreElRepoDeVerdad_SigueFrenando — sin un git init de ese mismo repo antes', (t) => {
  const correr = correrEn(repoDeVerdad(t));
  const frenan = [
    'git remote add origin https://example.invalid/otro.git',
    'git remote set-url origin https://example.invalid/otro.git',
    'cd repo && git remote add origin https://example.invalid/otro.git',
    'git init -q otro && cd repo && git remote add origin https://example.invalid/otro.git',
    'git init -q juguete && git -C . remote add origin https://example.invalid/otro.git',
    'git init -q -b main repo && cd repo && git remote set-url origin https://example.invalid/otro.git',
    'git init -q -b main repo && cd repo && cd .. && git remote add origin https://example.invalid/otro.git',
  ];
  for (const c of frenan) {
    const r = correr(c);
    assert.ok(r && r.block, `frena: ${c}`);
    assert.match(r.block, CAMBIA_ORIGIN, c);
  }
});
