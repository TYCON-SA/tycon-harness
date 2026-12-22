'use strict';
// integration-guide-pairs.test.js — una guía de una integración nace y cambia con su versión en inglés al lado.
//
// 🔴 Falla con: un commit que suma o cambia una guía de guides/integrations/ sin su `.en.md` (o que cambia la castellana
// sin tocar su par, o borra una dejando la otra) se crea igual: la regla del dueño (toda guía de una integración que
// puede usar gente de afuera nace con su versión en inglés) no la mira nadie. Repos de juguete en una carpeta temporal.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { gitQuotedName } = require('./lib/disk-names.js');

const ROOT = path.resolve(__dirname, '..', '..');
const TOOL = path.join(ROOT, 'scripts', 'ci', 'integration-guide-pairs.js');
// git con una HOME vacía y sin la configuración de la máquina (ni sus ganchos), y sin un GIT_DIR o GIT_INDEX_FILE heredado
// que lo apunte al repo real
const HOME_VACIA = fs.mkdtempSync(path.join(os.tmpdir(), 'guide-pairs-home-'));
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/.test(k)));
Object.assign(ENV, { HOME: HOME_VACIA, GIT_CONFIG_GLOBAL: path.join(HOME_VACIA, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-10-22T00:00:00Z', GIT_COMMITTER_DATE: '2026-10-22T00:00:00Z' });
test.after(() => fs.rmSync(HOME_VACIA, { recursive: true, force: true }));

function git(dir, args) {
  return execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@acme.example', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8', env: ENV });
}
function escribir(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    if (text === null) { fs.rmSync(path.join(dir, rel)); continue; }
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
}
/** Un repo con un primer commit (`base`) y, en el índice, los cambios de `cambios` (null borra). */
function repo(base, cambios) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guide-pairs-'));
  git(dir, ['init', '-q', '-b', 'main']);
  escribir(dir, { 'README.md': 'x\n', ...base });
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'base']);
  escribir(dir, cambios);
  git(dir, ['add', '-A']);
  return dir;
}
const cli = (dir) => spawnSync(process.execPath, [TOOL, '--repo', dir], { encoding: 'utf8', env: ENV });
const ES = 'guides/integrations/acme.md';
const EN = 'guides/integrations/acme.en.md';

test('P1 GuiaNueva_ConSuPar — pasa; sin su par, frena y dice cuál falta', () => {
  const con = repo({}, { [ES]: '# Acme\n', [EN]: '# Acme\n' });
  try { assert.strictEqual(cli(con).status, 0, cli(con).stderr); } finally { fs.rmSync(con, { recursive: true, force: true }); }
  const sin = repo({}, { [ES]: '# Acme\n' });
  try {
    const r = cli(sin);
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /guides\/integrations\/acme\.md/);
    assert.match(r.stderr, /acme\.en\.md/);
  } finally { fs.rmSync(sin, { recursive: true, force: true }); }
});

test('P2 GuiaCambiada_TocaSuPar — cambiar la castellana sin el par frena; con el par, pasa', () => {
  const base = { [ES]: '# Acme\n', [EN]: '# Acme\n' };
  const sola = repo(base, { [ES]: '# Acme\nnuevo\n' });
  try {
    const r = cli(sola);
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /sin tocar su par/);
  } finally { fs.rmSync(sola, { recursive: true, force: true }); }
  const ambas = repo(base, { [ES]: '# Acme\nnuevo\n', [EN]: '# Acme\nnew\n' });
  try { assert.strictEqual(cli(ambas).status, 0); } finally { fs.rmSync(ambas, { recursive: true, force: true }); }
  // corregir sólo el inglés no pide tocar la castellana
  const soloEn = repo(base, { [EN]: '# Acme\nfixed\n' });
  try { assert.strictEqual(cli(soloEn).status, 0); } finally { fs.rmSync(soloEn, { recursive: true, force: true }); }
});

test('P3 Borrar_YMover — borrar una dejando la otra frena; borrar o mover las dos, pasa', () => {
  const base = { [ES]: '# Acme\n', [EN]: '# Acme\n' };
  const una = repo(base, { [ES]: null });
  try { assert.strictEqual(cli(una).status, 1); } finally { fs.rmSync(una, { recursive: true, force: true }); }
  const otra = repo(base, { [EN]: null });
  try { assert.strictEqual(cli(otra).status, 1, 'un par en inglés borrado con su guía todavía ahí'); } finally { fs.rmSync(otra, { recursive: true, force: true }); }
  const dos = repo(base, { [ES]: null, [EN]: null });
  try { assert.strictEqual(cli(dos).status, 0); } finally { fs.rmSync(dos, { recursive: true, force: true }); }
  const movidas = repo(base, { [ES]: null, [EN]: null, 'guides/integrations/acme2.md': '# Acme\n', 'guides/integrations/acme2.en.md': '# Acme\n' });
  try { assert.strictEqual(cli(movidas).status, 0); } finally { fs.rmSync(movidas, { recursive: true, force: true }); }
  // un .en.md suelto, sin su guía en castellano, frena
  const suelto = repo({}, { [EN]: '# Acme\n' });
  try { assert.strictEqual(cli(suelto).status, 1); } finally { fs.rmSync(suelto, { recursive: true, force: true }); }
});

// 🔴 Falla con: un nombre con comillas salía entre comillas en la salida de git y no se reconocía como guía; un par sólo
// anunciado (`git add -N`) contaba como presente aunque no va al commit; `.MD` en mayúsculas no era una guía
test('P7 Huecos — nombres raros, un par sólo anunciado y la extensión en mayúsculas', () => {
  const comillas = repo({}, { [`guides/integrations/${gitQuotedName('b', 'c.md')}`]: '# B\n' });
  try { assert.strictEqual(cli(comillas).status, 1, 'un nombre con comillas también se mira'); } finally { fs.rmSync(comillas, { recursive: true, force: true }); }
  const anunciado = repo({}, { [ES]: '# Acme\n' });
  try {
    fs.writeFileSync(path.join(anunciado, EN), '# Acme\n');
    git(anunciado, ['add', '-N', EN]);
    assert.strictEqual(cli(anunciado).status, 1, 'un par sólo anunciado no va al commit');
  } finally { fs.rmSync(anunciado, { recursive: true, force: true }); }
  const mayus = repo({}, { 'guides/integrations/acme.MD': '# Acme\n' });
  try {
    const r = cli(mayus);
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /acme\.en\.MD/);
  } finally { fs.rmSync(mayus, { recursive: true, force: true }); }
});

test('P4 FueraDeIntegraciones — las demás guías y otros archivos no le tocan', () => {
  const dir = repo({}, { 'guides/otra.md': '# Otra\n', 'guides/integrations/acme.txt': 'x\n', 'scripts/x.js': '1\n' });
  try { assert.strictEqual(cli(dir).status, 0); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('P5 NoPudoMirar — fuera de un repo dice que no pudo mirar (2), nunca verde', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guide-pairs-norepo-'));
  try {
    const r = cli(dir);
    assert.strictEqual(r.status, 2);
    assert.match(r.stderr, /no pude mirar/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('P6 Enchufado — el pre-commit lo corre, y es un control de la base', () => {
  // el gancho del arnés público, también en el árbol armado de la noche, donde .githooks/pre-commit-checks es la copia
  // propia del privado (lib/pre-commit-hook.js publicHarnessHook)
  assert.match(fs.readFileSync(require('./lib/pre-commit-hook.js').publicHarnessHook(ROOT), 'utf8'), /scripts\/ci\/integration-guide-pairs\.js/);
  const inv = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'controls-from-base.json'), 'utf8'));
  assert.ok(inv.controls.some((c) => c.script === 'scripts/ci/integration-guide-pairs.js'));
  // y el repo, hoy, cumple: cada guía de integración tiene su par. El aviso que queda en la ruta vieja de una guía
  // mudada no es una guía: apunta a la nueva y no lleva par. Cuenta como aviso sólo el generado tal cual
  // (lib/legacy-names.js `isGeneratedShim`): la marca escrita a mano en una guía de verdad no la saltea
  const { isGeneratedShim } = require(path.join(ROOT, 'scripts', 'lib', 'legacy-names.js'));
  const dir = path.join(ROOT, 'guides', 'integrations');
  const sinPar = fs.readdirSync(dir).filter((n) => n.endsWith('.md') && !n.endsWith('.en.md') && !fs.existsSync(path.join(dir, n.replace(/\.md$/, '.en.md')))
    && !isGeneratedShim(`guides/integrations/${n}`, fs.readFileSync(path.join(dir, n), 'utf8')));
  assert.deepStrictEqual(sinPar, [], `guías de integraciones sin su .en.md: ${sinPar.join(', ')}`);
});
