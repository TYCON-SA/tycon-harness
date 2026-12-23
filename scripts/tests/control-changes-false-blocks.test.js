'use strict';

/**
 * control-changes-false-blocks.test.js — lo que el freno de constancias frenaba sin que nada escribiera una constancia:
 * una búsqueda de sólo lectura cuya expresión nombra «Patch» (T-1216), y traer main a una rama propia (T-1223).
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
const { sh } = require('./lib/shell-path.js');

const env = sinGitDelPadre({ GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' });

// un repo con su remoto, una constancia en main y la rama propia `mia` que se separó antes; `masEnMain` archivos nuevos
// en main después (un repo de formularios trae miles)
function laboratorio({ masEnMain = 0 } = {}) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'constancias-falsas-'));
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'maintenance.auto=false', ...a], { cwd, env, stdio: 'ignore' });
  git(casa, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  git(casa, 'clone', '-q', 'origin.git', 'w');
  const w = path.join(casa, 'w');
  git(w, 'config', 'user.email', 'prueba@ejemplo.test');
  git(w, 'config', 'user.name', 'prueba');
  // los nombres largos de `masEnMain` pasan las 260 letras de una ruta de Windows: sin esto, ahí git no los agrega
  git(w, 'config', 'core.longpaths', 'true');
  git(w, 'checkout', '-q', '-b', 'main');
  fs.mkdirSync(path.join(w, '.github', 'control-changes'), { recursive: true });
  fs.mkdirSync(path.join(w, 'src'));
  fs.writeFileSync(path.join(w, 'src', 'a.txt'), 'a\n');
  fs.writeFileSync(path.join(w, '.github', 'control-changes', 'c1.json'), '{"a":1}\n');
  git(w, 'add', '-A');
  git(w, 'commit', '-q', '-m', 'base');
  git(w, 'push', '-q', 'origin', 'main');
  git(w, 'checkout', '-q', '-b', 'mia');
  fs.writeFileSync(path.join(w, 'src', 'a.txt'), 'mia\n');
  git(w, 'commit', '-q', '-am', 'mia');
  git(w, 'checkout', '-q', 'main');
  fs.writeFileSync(path.join(w, 'src', 'a.txt'), 'main\n');
  if (masEnMain) {
    fs.mkdirSync(path.join(w, 'forms'));
    const largo = 'f'.repeat(200);
    for (let i = 0; i < masEnMain; i++) fs.writeFileSync(path.join(w, 'forms', `${largo}${i}.json`), '{}\n');
  }
  git(w, 'add', '-A');
  git(w, 'commit', '-q', '-m', 'main avanza');
  git(w, 'push', '-q', 'origin', 'main');
  git(w, 'checkout', '-q', 'mia');
  git(w, 'fetch', '-q', 'origin');
  return { casa, w };
}

const correrEn = (cwd, estado) => (command) => {
  const gate = require(GATE);
  return gate.handle({ tool_name: 'Bash', tool_input: { command }, cwd, session_id: 'prueba' }, { stateDir: estado, installedRoots: [] }) || {};
};

// 🔴 Falla con: «Patch (un parche por la entrada estándar no se puede mirar antes)» ante un grep cuya expresión entre
// comillas simples lleva una comilla doble (`\("`) y nombra Patch: con algo en el comando que puede correr un texto
// (`git`, `xargs`, `find -exec`), la expresión se leía como comandos partidos en cada `|`, y `Patch` como el programa
// patch. Un texto que sí corre un shell se sigue mirando.
test('Constancias_GrepConPatchEnLaExpresion_NoFrena', () => {
  const { casa, w } = laboratorio();
  const correr = correrEn(w, path.join(casa, 'estado'));
  const E = `'Map(Post|Put|Patch|Delete)\\("(acciones|supervisor)'`;
  const pasan = [
    `git grep -n "acciones" | head; grep -rnE ${E} src`,
    `git grep -l acciones | xargs grep -nE ${E}`,
    `find src -name '*.cs' -exec grep -nE ${E} {} +`,
    `git status; grep -rnE ${E} src | head -20`,
    `git grep -nE ${E} -- src`,
    `git log --oneline -1; grep -rn "it's|Patch" src`,
  ];
  for (const c of pasan) assert.ok(!correr(c).block, `pasa: ${c}\n${correr(c).block}`);
  fs.writeFileSync(path.join(w, 'firma.patch'), 'diff --git a/.github/control-changes/x.json b/.github/control-changes/x.json\n');
  const frenan = [
    // lo que el texto corre de verdad
    `bash -c 'patch -p1 < firma.patch'`,
    `git status; sh -c "patch -p1" < firma.patch`,
    // la salida del buscador va a un shell
    `git status; grep -h 'x|patch -p1 < firma.patch' src | sh`,
  ];
  for (const c of frenan) assert.ok(correr(c).block, `frena: ${c}`);
});

// 🔴 Falla con: «git merge --no-commit origin/main (no pude ver qué constancias trae origin/main)» al traer main a una
// rama propia. Dos formas: (1) en un repo de formularios, donde main trae miles de archivos, la lista de git pasaba el
// tope de lectura y el freno lo tomaba por «git no contestó»; (2) con la sesión parada fuera de todo repo, el `cd <repo>;
// git merge` se miraba también en esa carpeta, donde git no puede correr. Lo que trae otra rama con constancias, o el
// merge en otro repo de verdad, se sigue mirando.
test('Constancias_TraerMainARamaPropia_NoFrena', () => {
  const chico = laboratorio();
  const grande = laboratorio({ masEnMain: 6000 });
  for (const { casa, w } of [chico, grande]) {
    const adentro = correrEn(w, path.join(casa, 'estado'));
    for (const c of ['git merge --no-commit origin/main', 'git merge origin/main', sh`cd ${w} && git merge --no-commit origin/main`,
      'git merge --no-commit origin/main 2>&1 | tail -3; git diff --name-only --diff-filter=U']) {
      assert.ok(!adentro(c).block, `pasa en ${path.basename(casa)}: ${c}\n${adentro(c).block}`);
    }
    // la sesión parada fuera de todo repo (la carpeta de arriba)
    const afuera = correrEn(casa, path.join(casa, 'estado'));
    for (const c of [sh`cd ${w}; git merge --no-commit origin/main`, sh`cd ${w} && git merge --no-commit origin/main`]) {
      assert.ok(!afuera(c).block, `pasa desde afuera: ${c}\n${afuera(c).block}`);
    }
    // con GIT_DIR, git corre aunque la carpeta no sea un repo: se sigue mirando
    assert.ok(afuera(sh`GIT_DIR=${w}/.git git merge --no-commit con-firma`).block, 'frena con GIT_DIR');
  }
  // una rama que trae una constancia que main no tiene se sigue mirando, aunque el diff sea grande
  const { casa, w } = grande;
  const git = (...a) => execFileSync('git', a, { cwd: w, env, stdio: 'ignore' });
  git('checkout', '-q', '-b', 'con-firma');
  fs.writeFileSync(path.join(w, '.github', 'control-changes', 'nueva.json'), '{"n":1}\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'trae una constancia');
  git('checkout', '-q', 'mia');
  const adentro = correrEn(w, path.join(casa, 'estado'));
  assert.match(String(adentro('git merge --no-commit con-firma').block || ''), /nueva\.json/);
  const afuera = correrEn(casa, path.join(casa, 'estado'));
  assert.ok(afuera(sh`GIT_DIR=${w}/.git git merge --no-commit con-firma`).block, 'frena con GIT_DIR desde afuera');
});
