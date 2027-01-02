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

// proyectos de juguete con `main` y `otra`, y los guiones que juntan dos cambios: arman la versión mientras corren
function proyectos(t) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'constancias-juntar-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true, maxRetries: 5 }));
  const git = (w, ...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'user.name=prueba', '-c', 'user.email=prueba@ejemplo.test', ...a], { cwd: w, env, stdio: 'ignore' });
  const guarda = (w, archivo) => {
    fs.mkdirSync(path.dirname(path.join(w, archivo)), { recursive: true });
    fs.writeFileSync(path.join(w, archivo), '{}\n');
    git(w, 'add', '-A');
    git(w, 'commit', '-q', '-m', archivo);
  };
  const molde = path.join(casa, 'molde');
  fs.mkdirSync(molde);
  git(molde, 'init', '-q', '-b', 'main');
  guarda(molde, 'src/a.txt');
  git(molde, 'checkout', '-q', '-b', 'otra');
  guarda(molde, 'b.txt');
  // una copia del molde; `cambiar` corre parado en `otra`, y queda en `main`
  const repo = (nombre, cambiar = () => {}) => {
    const w = path.join(casa, nombre);
    fs.cpSync(molde, w, { recursive: true });
    cambiar(w);
    git(w, 'checkout', '-q', 'main');
    return w;
  };
  const guion = (nombre, ...renglones) => { fs.writeFileSync(path.join(casa, nombre), `${renglones.join('\n')}\n`); return path.join(casa, nombre); };
  const juntar = guion('juntar.sh', 'set -e', 'rama="$(git symbolic-ref --short HEAD)"', 'arbol="$(git merge-tree --write-tree HEAD otra)"', 'git read-tree -m -u -- HEAD "$arbol"',
    'git update-ref "refs/heads/$rama" "$(GIT_AUTHOR_DATE=@0 git commit-tree "$arbol" -p HEAD -m junto)"');
  const mover = guion('mover.sh', 'git update-ref "refs/heads/$rama" "$version"');
  const frena = (w, comando) => correrEn(w, path.join(casa, 'estado'))(comando).block || '';
  return { git, guarda, repo, guion, juntar, mover, frena };
}
const NO_PUDE = /no pude ver qué constancias trae/;

// 🔴 Falla con: «git read-tree -m -u -- HEAD "$arbol" (no pude ver qué constancias trae $arbol)» en un proyecto que no
// tiene constancias: el guion que junta dos cambios arma la versión mientras corre, y antes no se puede mirar. Pasa sólo
// si en ese repo no hay de dónde traer una. Lo demás sigue frenando: un repo que las tiene, aunque hoy no se vean, y un
// comando que no deja saber en qué repo corre o que trae algo de afuera.
test('Constancias_JuntarEnUnProyectoSinConstancias_NoFrena @T-2745', (t) => {
  const { git, guarda, repo, guion, juntar, mover, frena } = proyectos(t);
  const cliente = repo('cliente');
  const cuaderno = repo('cuaderno');
  const ir = guion('ir.sh', 'version="$1"', 'cuantos=$(( $(git rev-list --count HEAD) + 1 ))', 'git read-tree --reset -u -- "$version"', 'git read-tree --reset -u HEAD');

  for (const g of [juntar, ir, mover]) {
    assert.equal(frena(cliente, sh`bash ${g} 12`), '', `parado en el proyecto: ${path.basename(g)}`);
    assert.equal(frena(cuaderno, sh`cd ${cliente} && bash ${g} 12`), '', `con el cd a la vista: ${path.basename(g)}`);
  }

  // el mismo guion, en un repo que tiene constancias o el control que las usa, o del que no se sabe
  const enOtra = repo('en-otra', (w) => guarda(w, '.github/control-changes/c.json'));
  const roto = repo('roto');
  fs.writeFileSync(path.join(roto, '.git', 'config'), '[');
  for (const [cual, w] of [
    ['en otra rama', enOtra],
    ['sacada, sólo en la historia', repo('sacada', (w) => { guarda(w, '.tycon/control-changes.jsonl'); git(w, 'rm', '-q', '.tycon/control-changes.jsonl'); git(w, 'commit', '-q', '-m', 'sale'); })],
    ['en ninguna rama', repo('sin-rama', (w) => { guarda(w, '.github/control-changes/c.json'); git(w, 'reset', '-q', '--hard', 'HEAD~1'); })],
    ['prestada de otro repo', repo('prestada', (w) => fs.writeFileSync(path.join(w, '.git', 'objects', 'info', 'alternates'), `${path.join(enOtra, '.git', 'objects').replace(/\\/g, '/')}\n`))],
    ['sólo el control que las usa', repo('control', (w) => guarda(w, 'scripts/ci/run-base-controls.sh'))],
    ['bajado a medias', repo('a-medias', (w) => git(w, 'config', 'remote.origin.promisor', 'true'))],
    ['git no contesta', roto],
  ]) {
    assert.match(frena(w, sh`bash ${juntar}`), NO_PUDE, `parado ahí: ${cual}`);
    assert.match(frena(cuaderno, sh`cd ${w} && bash ${mover}`), NO_PUDE, `con cd, sólo la rama: ${cual}`);
  }
  assert.match(frena(enOtra, sh`cd ${cliente} && bash ${juntar}`), NO_PUDE, 'la sesión parada en un repo con constancias');
  assert.match(frena(cuaderno, sh`cd ${enOtra}/src && bash ${juntar}`), NO_PUDE, 'parado en una subcarpeta del repo que las tiene');
  // el `cd` va a un proyecto sin constancias, y el guion escribe en otro repo que las tiene
  for (const orden of ['read-tree -m -u -- HEAD "$arbol"', 'update-ref "refs/heads/$rama" "$version"']) {
    const enOtro = guion('en-otro.sh', `git -C ../en-otra ${orden}`);
    assert.match(frena(cuaderno, sh`cd ${cliente} && bash ${enOtro}`), NO_PUDE, `escribe en otro repo: ${orden}`);
  }

  // en el proyecto sin constancias, lo que no deja saber qué se trae o en qué repo
  const PONER = 'git read-tree -m -u -- HEAD "$arbol"';
  for (const [cual, ...renglones] of [
    ['la carpeta en una variable', 'copia=.', 'git -C "$copia" read-tree -m -u HEAD "$arbol"'],
    ['un cd con una variable', 'cd "$1"', PONER],
    ['un cd adentro de una sustitución', 'lugar="$(cd "$(dirname "$0")" && pwd)"', PONER],
    ['un programa en una variable', '$IR ../en-otra', PONER],
    ['un programa que sale de una sustitución', '$(cat orden.txt) ../en-otra', PONER],
    ['otro guion en el mismo shell', '. ./otro.sh', PONER],
    ['baja algo antes', 'git fetch -q ../en-otra otra', PONER],
    ['un subcomando armado', 'git "$@"', PONER],
    ['otro repo por una variable de git', 'export GIT_DIR=../en-otra/.git', PONER],
    ['otro repo por una opción', 'git --git-dir=../en-otra/.git read-tree -m -u -- HEAD "$arbol"'],
    ['objetos prestados en el momento', 'echo ../../en-otra/.git/objects > .git/objects/info/alternates', PONER],
    ['la versión donde podría ir una opción', 'git read-tree -m -u HEAD "$arbol"'],
    ['la rama que mueve, en una variable', 'git update-ref "$rama" "$version"'],
  ]) assert.match(frena(cliente, sh`bash ${guion('dudoso.sh', ...renglones)}`), NO_PUDE, cual);
});

// 🔴 Falla con: buscar en el repo sólo las constancias de control. El freno cuida también las otras firmas (las
// exenciones, los modos elegidos…), y un repo que tenía sólo de ésas dejaba pasar el guion. Los tipos salen del código:
// uno nuevo pide acá su ruta. Las aprobaciones de una ejecución no cuentan: viajan en cada pedido, y ningún git las frena.
test('Constancias_JuntarDondeHayOtraFirma_Frena @T-2745', (t) => {
  const { signedRecordKind } = require(path.join(SCRIPTS, '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-gate.js'));
  const { guarda, repo, juntar, frena } = proyectos(t);
  const RUTAS = {
    'adversarial-skip-record': 'notas/adversarial-skips.jsonl',
    'advisor-runs': '.tycon/state/advisor-runs/x.json',
    'control-approvals': 'sub/.github/control-changes/x.json',
    'exemptions': '.tycon/exemptions/x.json',
    'extra-action-results': '.advisors/pipeline-runs/1-1/extra-actions.json',
    'launched-sessions': '.tycon/state/coordination/launched.json',
    'office-mailbox': '.tycon/state/office/inbox/x.json',
    'owner-approvals': '.claude/.tycon-pipeline/owner-approvals/x.json',
    'plan-review': '.tycon/state/plan-review/x.json',
    'reported-criticals': '.tycon/state/reported-criticals/x.json',
    'run-approvals': '.advisors/pipeline-runs/1-1/approvals.jsonl',
    'runtime-waivers': '.tycon/runtime-waivers.jsonl',
    'terminal-acknowledgments': '.tycon/state/terminal-acknowledgments/x.json',
    'work-mode-choices': '.tycon/work-mode-choices/x.json',
  };
  const tipos = [...new Set([...signedRecordKind.toString().matchAll(/'([a-z-]+)'/g)].map((m) => m[1]))].sort();
  assert.deepEqual(Object.keys(RUTAS), tipos, 'una ruta por cada tipo de firma de signedRecordKind');
  for (const [tipo, ruta] of Object.entries(RUTAS)) {
    assert.equal(signedRecordKind(ruta), tipo);
    const dice = frena(repo(tipo, (w) => guarda(w, ruta)), sh`bash ${juntar}`);
    if (tipo === 'run-approvals') assert.equal(dice, '', ruta); else assert.match(dice, NO_PUDE, ruta);
  }
});
