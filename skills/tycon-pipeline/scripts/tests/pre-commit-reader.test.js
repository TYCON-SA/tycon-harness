'use strict';
// stable-data: los `git commit` de este archivo son textos que lee el freno; la prueba no corre git ni crea commits.
/**
 * pre-commit-reader.test.js — el freno del commit lee el comando con el lector común (scripts/lib/shell-parse.js,
 * `leerComando`), no con un lector propio (U1c, plan de unificación del 12/12).
 *
 * Lo que decide no cambia: si hay un `git commit` de verdad, si lleva `--no-verify` y si su mensaje es una palabra
 * genérica. Cambia cómo lee: un `git commit` que corre por `eval`, `xargs`, `bash -lc`, una sustitución o una variable
 * del propio comando cuenta; el texto de un heredoc que va a un archivo no cuenta; y lo que corre en otra máquina
 * (`ssh`) no es un commit de este repo.
 */
const test = require('node:test');
const assert = require('node:assert');

const { isGitCommit, usaNoVerify, mensajeGenerico, commitsDelComando } = require('../on-pre-commit.js');

test('un git commit que corre por otro camino cuenta como commit', () => {
  for (const cmd of [
    'eval "git commit -m x"',
    'x=$(git commit -m y)',
    'echo a | xargs git commit -m b',
    "bash -lc 'git commit -m x'",
    'G=git; $G commit -m x',
    'sudo -u yo git commit -m x',
    'env A=1 git -C /r commit -m x',
    'find . -maxdepth 0 -exec git commit -m x \\;',
  ]) assert.equal(isGitCommit(cmd), true, `debería ver el commit: ${cmd}`);
});

test('el texto que no corre no es un commit (falla vieja: el lector propio partía los heredocs por renglón)', () => {
  for (const cmd of [
    'cat > notas.md <<EOF\ngit commit -m x\nEOF',
    "python3 - <<'EOF'\nprint('git commit -m x')\nEOF",
    'echo "git commit -m x"',
    "printf 'git commit\\n'",
    '# git commit -m x',
    'git log --grep=commit',
    'git ci -m x',
  ]) assert.equal(isGitCommit(cmd), false, `no debería ver un commit: ${cmd}`);
});

test('un commit que corre en otra máquina no es un commit de este repo', () => {
  assert.equal(isGitCommit('ssh host git commit -m x'), false);
});

test('un git cuyo subcomando no se puede leer no cuenta como commit, igual que antes', () => {
  assert.equal(isGitCommit('git $(echo commit) -m x'), false);
  assert.equal(isGitCommit('$G commit -m x'), false);
});

test('las palabras de cada commit son las del shell, sin comillas', () => {
  assert.deepEqual(commitsDelComando('git -c a.b=c -C /r commit -m "dos palabras" --no-verify'),
    [['-m', 'dos palabras', '--no-verify']]);
  assert.deepEqual(commitsDelComando('git status && git commit -am x'), [['-am', 'x']]);
});

test('--no-verify se lee en el commit que corre por otro camino, y no en el texto', () => {
  assert.equal(usaNoVerify("bash -lc 'git commit --no-verify -m arreglo'"), true);
  assert.equal(usaNoVerify('git commit -m "el --no-verify no se usa"'), false);
  assert.equal(usaNoVerify('cat > f <<EOF\ngit commit --no-verify\nEOF\ngit commit -m arreglo'), false);
});

test('el mensaje genérico se lee en el commit que corre por otro camino', () => {
  assert.equal(mensajeGenerico("bash -lc 'git commit -m wip'"), 'wip');
  assert.equal(mensajeGenerico('eval "git commit -m fix"'), 'fix');
});

test('un mensaje que arma el shell no se juzga', () => {
  assert.equal(mensajeGenerico('git commit -m "$(cat <<EOF\nwip\nEOF\n)"'), null);
  assert.equal(mensajeGenerico('git commit -m "$M"'), null);
});

test('una palabra que no se sabe fuera del mensaje no salva un mensaje genérico, como antes', () => {
  assert.equal(mensajeGenerico('git commit $ARCHIVOS -m wip'), 'wip');
});

// Casos de la repetición del 12/12 sobre los comandos reales de la MacBook: commits de verdad que el lector propio no veía
// (partía por blancos un valor entre comillas y no conocía los envoltorios), y por eso el freno los dejaba pasar sin mirar.
test('commits reales que el lector propio no veía', () => {
  for (const cmd of [
    'git add a && timeout 300 git commit -q -F /tmp/msg.txt',
    'git -c user.name="Nombre Apellido" -c user.email=a@b commit -q -F /tmp/m',
    'env -u GIT_DIR -u GIT_INDEX_FILE git -c user.name=p commit -q -m x',
    'cat > /tmp/s.sh <<EOF\ngit commit -qm inicial\nEOF\nbash /tmp/s.sh',
  ]) assert.equal(isGitCommit(cmd), true, `debería ver el commit: ${cmd}`);
  assert.equal(usaNoVerify('git -c user.name="Nombre Apellido" commit -q --no-verify -m "arreglo T-1"'), true);
});
