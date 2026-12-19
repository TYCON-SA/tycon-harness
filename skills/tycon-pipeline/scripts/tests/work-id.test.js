#!/usr/bin/env node
'use strict';
// work-id.test.js — la clave de un trabajo sale del checkout principal de su repo y de la rama de su copia
// (@story-10.34).
//
// Un camino corto, una reserva del turno y el sello de un pase quedaban atados al número de la sesión: si la sesión se
// retomaba con otro número, los perdía. La clave del trabajo no cambia con la sesión: dos copias del mismo repo en ramas
// distintas son dos trabajos, y la misma copia escrita de tres formas en Windows es uno solo.
//
// Correr: node --test skills/tycon-pipeline/scripts/tests/work-id.test.js < /dev/null

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const { trabajoDe } = require(path.join(SCRIPTS, 'lib', 'work-id.js'));

// fecha fija y sin mantenimiento automático: un commit de juguete no depende del reloj ni lanza git gc de fondo
const GIT_ENV = { ...process.env, GIT_AUTHOR_DATE: '2026-12-19T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-19T12:00:00Z' };
const gitReal = (dir, args) => spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: GIT_ENV });

function repoConDosCopias() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'work-id-')));
  const repo = path.join(base, 'R');
  fs.mkdirSync(repo);
  const g = (dir, ...args) => {
    const r = gitReal(dir, args);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return String(r.stdout).trim();
  };
  g(repo, 'init', '-q', '-b', 'main');
  g(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'uno');
  const a = path.join(base, 'R--wt-a');
  const b = path.join(base, 'R--wt-b');
  g(repo, 'worktree', 'add', '-q', '-b', 'a', a);
  g(repo, 'worktree', 'add', '-q', '-b', 'b', b);
  return { base, repo, a, b, g };
}

test('Trabajo_Clave_RepoPrincipalYRama (@story-10.34 @ac-5 T7)', () => {
  const { base, repo, a, b } = repoConDosCopias();
  try {
    const ta = trabajoDe(a);
    const tb = trabajoDe(b);
    assert.ok(ta.clave, JSON.stringify(ta));
    assert.ok(tb.clave, JSON.stringify(tb));
    assert.strictEqual(ta.repo, repo);
    assert.strictEqual(tb.repo, repo);
    assert.strictEqual(ta.rama, 'a');
    assert.strictEqual(tb.rama, 'b');
    assert.notStrictEqual(ta.clave, tb.clave, 'dos copias en ramas distintas son dos trabajos');
    // la clave es un nombre de archivo seguro y no cambia entre lecturas
    assert.match(ta.clave, /^[\w.-]+$/);
    assert.strictEqual(trabajoDe(a).clave, ta.clave);
    // el checkout principal en la rama `main` es otro trabajo
    assert.notStrictEqual(trabajoDe(repo).clave, ta.clave);
    // una subcarpeta de la copia es el mismo trabajo
    const sub = path.join(a, 'sub');
    fs.mkdirSync(sub);
    assert.strictEqual(trabajoDe(sub).clave, ta.clave);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('CabezaSuelta_NoAbreCarril (@story-10.34 @ac-16 T19): sin rama ni rama anotada no hay trabajo; con la anotada, sí', () => {
  const { base, a, g } = repoConDosCopias();
  try {
    g(a, 'checkout', '-q', '--detach');
    const t = trabajoDe(a);
    assert.ok(!t.clave, JSON.stringify(t));
    assert.ok(!t.noMedido, 'una cabeza suelta se sabe: no es «no medido»');
    assert.match(t.problema, /rama/);
    g(a, 'config', '--local', 'tycon.runBranch', 'story/x');
    const conAnotada = trabajoDe(a);
    assert.strictEqual(conAnotada.rama, 'story/x');
    assert.ok(conAnotada.clave);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('GitQueNoContesta_NoMedido (@story-10.34 @ac-17 T20): git que no contesta es «no medido», nunca un trabajo', () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'work-id-nm-')));
  try {
    const sinRespuesta = () => ({ error: Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' }), status: null, stdout: '', stderr: '' });
    const t = trabajoDe(base, { git: sinRespuesta });
    assert.strictEqual(t.noMedido, true, JSON.stringify(t));
    assert.ok(!t.clave);
    assert.match(t.problema, /git/);
    // la rama que no contesta también es «no medido»
    const comunOk = (dir, args) => (args.includes('--git-common-dir')
      ? { status: 0, stdout: `${path.join(base, '.git')}\n`, stderr: '' }
      : { status: 129, stdout: '', stderr: 'fatal: algo raro' });
    const r = trabajoDe(base, { git: comunOk });
    assert.strictEqual(r.noMedido, true, JSON.stringify(r));
    // un git viejo que no conoce --path-format repite la opción como texto: no es una ruta, es «no medido»
    const sinRuta = trabajoDe(base, { git: () => ({ status: 0, stdout: '--path-format=absolute\n', stderr: '' }) });
    assert.strictEqual(sinRuta.noMedido, true, JSON.stringify(sinRuta));
    assert.match(sinRuta.problema, /no es una ruta/);
    // salida 128 sin texto es «no es un repo», no «no medido»
    const muda128 = trabajoDe(base, { git: () => ({ status: 128, stdout: '', stderr: '' }) });
    assert.ok(muda128.fuera && !muda128.noMedido, JSON.stringify(muda128));
    // cabeza suelta y la rama anotada que no se puede leer: «no medido», nunca «suelta»
    const anotadaMuda = trabajoDe(base, { git: (dir, args) => (args.includes('--git-common-dir') ? { status: 0, stdout: `${path.join(base, '.git')}\n`, stderr: '' }
      : args[0] === 'symbolic-ref' ? { status: 1, stdout: '', stderr: '' } : { status: 128, stdout: '', stderr: 'fatal: no puedo leer la config' }) });
    assert.strictEqual(anotadaMuda.noMedido, true, JSON.stringify(anotadaMuda));
    assert.match(anotadaMuda.problema, /no puedo leer la config/);
    // una carpeta que no es un repo se sabe: no es «no medido»
    const fuera = trabajoDe(base);
    assert.ok(!fuera.clave && !fuera.noMedido, JSON.stringify(fuera));
    assert.match(fuera.problema, /repo/);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

// 🔴 Falla con: una copia cuya carpeta de git no se llama `.git` (--separate-git-dir, un submódulo) contaba como «fuera
// de un repo» y abría el carril sin clave; una etiqueta con el nombre de la rama daba la rama «heads/<rama>» (pase adversarial)
test('CopiaConGitAparte_YEtiquetaConElNombreDeLaRama_MismoTrabajo (@story-10.34 @ac-5)', () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'work-id-sep-')));
  try {
    const copia = path.join(base, 'copia');
    const gitAparte = path.join(base, 'git-aparte');
    fs.mkdirSync(copia);
    assert.strictEqual(gitReal(copia, ['init', '-q', '--template=', '-b', 'feat/x', `--separate-git-dir=${gitAparte}`]).status, 0);
    fs.writeFileSync(path.join(copia, 'a.txt'), 'a\n');
    gitReal(copia, ['add', '.']);
    assert.strictEqual(gitReal(copia, ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'base']).status, 0);
    const t = trabajoDe(copia);
    assert.ok(t.clave && !t.fuera, JSON.stringify(t));
    assert.strictEqual(t.rama, 'feat/x');
    // una etiqueta que se llama igual que la rama no cambia la rama ni la clave
    assert.strictEqual(gitReal(copia, ['tag', 'feat/x']).status, 0);
    const conEtiqueta = trabajoDe(copia);
    assert.strictEqual(conEtiqueta.rama, 'feat/x', JSON.stringify(conEtiqueta));
    assert.strictEqual(conEtiqueta.clave, t.clave);
    // un repo pelado sí está fuera: no hay copia donde trabajar
    const pelado = path.join(base, 'pelado.git');
    assert.strictEqual(gitReal(base, ['init', '-q', '--bare', pelado]).status, 0);
    const p = trabajoDe(pelado);
    assert.ok(!p.clave && !p.noMedido, JSON.stringify(p));
    // con la carpeta de git aparte, git que no dice si es pelado (o dice otra cosa) es «no medido», nunca «fuera»
    const aparte = (pelo) => (dir, args) => (args.includes('--git-common-dir') ? { status: 0, stdout: `${gitAparte}\n`, stderr: '' }
      : args.includes('--is-bare-repository') ? pelo : { status: 0, stdout: 'refs/heads/feat/x\n', stderr: '' });
    for (const pelo of [{ status: 129, stdout: '', stderr: 'fatal: algo raro' }, { status: 0, stdout: 'quizás\n', stderr: '' }]) {
      const r = trabajoDe(copia, { git: aparte(pelo) });
      assert.strictEqual(r.noMedido, true, JSON.stringify(r));
      assert.ok(!r.clave && !r.fuera);
    }
    // una cabeza que no apunta a una rama local tampoco se adivina
    const otraRef = trabajoDe(copia, { git: (dir, args) => (args.includes('--git-common-dir') ? { status: 0, stdout: `${path.join(copia, '.git')}\n`, stderr: '' }
      : { status: 0, stdout: 'refs/remotes/origin/x\n', stderr: '' }) });
    assert.strictEqual(otraRef.noMedido, true, JSON.stringify(otraRef));
    assert.match(otraRef.problema, /refs\/remotes\/origin\/x/);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('Windows_TresFormasDeLaRuta_UnSoloTrabajo (@story-10.34 @ac-19 T22)', () => {
  const claves = ['D:\\a', 'D:/a', '/d/a', 'd:\\A\\'].map((forma) => {
    const git = (dir, args) => (args.includes('--git-common-dir')
      ? { status: 0, stdout: `${forma.replace(/[\\/]+$/, '')}/.git\n`, stderr: '' }
      : { status: 0, stdout: 'refs/heads/story/x\n', stderr: '' });
    const t = trabajoDe(forma, { plataforma: 'win32', git });
    assert.ok(t.clave, JSON.stringify(t));
    return t.clave;
  });
  assert.strictEqual(new Set(claves).size, 1, `una sola clave: ${claves.join(' · ')}`);
  // otra rama, otro trabajo
  const otra = trabajoDe('D:\\a', { plataforma: 'win32', git: (d, args) => (args.includes('--git-common-dir') ? { status: 0, stdout: 'D:/a/.git\n' } : { status: 0, stdout: 'refs/heads/main\n' }) });
  assert.notStrictEqual(otra.clave, claves[0]);
});
