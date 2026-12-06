'use strict';
// owner-approval.test.js — la regla del repo que entra sólo con el sí del dueño (scripts/lib/owner-approval.js, T-568):
// el de mantenimiento del perfil instalado, o uno que declara merge.owner_approval: true, para un pedido a ese repo.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const OA = require(path.join(__dirname, '..', 'lib', 'owner-approval.js'));
const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };

const PRIVADO = { platform: 'azure', org: 'acme', project: 'Mantenimiento', repo: 'arnes-privado' };

test('OwnerApproval_MaintainersRepo_AlwaysRequiresYes @T-568', () => {
  assert.strictEqual(OA.requiresOwnerYes({ target: { ...PRIVADO, repo: 'ARNES-Privado' }, maintainers: PRIVADO }), true);
  // otro repo del mismo proyecto, u otra organización: no
  assert.strictEqual(OA.requiresOwnerYes({ target: { ...PRIVADO, repo: 'otro' }, maintainers: PRIVADO }), false);
  assert.strictEqual(OA.requiresOwnerYes({ target: { ...PRIVADO, org: 'otra' }, maintainers: PRIVADO }), false);
  // sin repo de mantenimiento declarado ni marca, ninguno
  assert.strictEqual(OA.requiresOwnerYes({ target: PRIVADO, maintainers: null }), false);
});

test('OwnerApproval_MarkedFolder_OnlyForItsRepo @T-568', () => {
  const d = tmp('clon-');
  spawnSync('git', ['init', '-q', d]);
  spawnSync('git', ['-C', d, 'remote', 'add', 'origin', 'https://dev.azure.com/acme/Producto/_git/Backend']);
  assert.strictEqual(OA.markedByRepo(d), false);
  fs.mkdirSync(path.join(d, '.tycon'));
  fs.writeFileSync(path.join(d, '.tycon', 'advisors.yaml'), 'merge:\n  mode: pr\n  owner_approval: true # el dueño da el sí\n');
  const sub = path.join(d, 'src');
  fs.mkdirSync(sub);
  assert.strictEqual(OA.markedByRepo(sub), true, 'desde una subcarpeta lee el del repo');
  const folder = OA.folderRepo(sub);
  assert.deepStrictEqual(folder, { platform: 'azure', org: 'acme', project: 'producto', repo: 'backend' });
  assert.strictEqual(OA.requiresOwnerYes({ target: { platform: 'azure', org: 'acme', project: 'Producto', repo: 'Backend' }, folder, marked: true }), true);
  assert.strictEqual(OA.requiresOwnerYes({ target: { platform: 'azure', org: 'acme', project: 'Producto', repo: 'Frontend' }, folder, marked: true }), false);
  // la clave fuera de `merge:` no cuenta
  fs.writeFileSync(path.join(d, '.tycon', 'advisors.yaml'), 'otra:\n  owner_approval: true\nmerge:\n  mode: pr\n');
  assert.strictEqual(OA.markedByRepo(d), false);
});

test('OwnerApproval_GithubRemoteAndMaintainersFile @T-568', () => {
  assert.deepStrictEqual(OA.identityOfUrl('git@github.com:Acme/Widgets.git'), { platform: 'github', org: 'acme', repo: 'widgets' });
  assert.strictEqual(OA.identityOfUrl('/una/carpeta'), null);
  const root = tmp('arnes-');
  assert.strictEqual(OA.maintainersRepo(root), null);
  fs.writeFileSync(path.join(root, 'team-repos.json'), JSON.stringify({ version: 1, maintainers: PRIVADO }));
  assert.deepStrictEqual(OA.maintainersRepo(root), PRIVADO);
});
