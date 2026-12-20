#!/usr/bin/env node
'use strict';
/**
 * bash-write-git-other-copy.test.js — lo que escriben `git apply`, `git am`, `git checkout -- <rutas>` y `git restore`
 * cuenta contra el camino corto, también en otra copia del mismo repo.
 *
 * QUÉ CUIDA: que la puerta de la consola (`on-bash-write-gate.js`) lea los archivos que esos comandos escriben en la
 * copia donde corren (la de `-C`, `--work-tree` o un `cd`) y los juzgue contra el carril como cualquier otro destino.
 * Sin esto, `git -C <otra copia> apply x.patch` cambiaba archivos fuera de la lista firmada y pasaba (T-848). Lo que no
 * escribe la copia de trabajo (`apply --check`, `--cached`, `restore --staged`, cambiar de rama) sigue pasando; lo que
 * no se puede ver antes (un parche por la entrada estándar) frena con una lista.
 *
 * stable-data: la firma del camino corto de prueba lleva la hora del momento (el portón la quiere reciente); ninguna
 * prueba compara con el reloj.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bash-write-git-other-copy.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));
// en Windows las rutas de laboratorio van al comando con `/`, como las escribe un agente: con `\` sin comillas bash las
// deshace y el freno no ve la carpeta (T-1112, lib/console-paths.js)
const { comoEnLaConsola } = require('./lib/console-paths.js');
const TEMPORALES = [os.tmpdir(), fs.realpathSync(os.tmpdir())];
const { escriturasDeGit, rutasDeParche } = require(path.join(SCRIPTS, 'lib', 'bash-gate-git-batch.js'));

const SID = 'session-git-copy';
// con las letras del disco (`realpathSync.native`): en Windows `os.tmpdir()` da `C:\Windows\TEMP` y git y el freno dan
// `C:\Windows\Temp`, y las rutas que la prueba compara no coincidían (T-1112)
const tmp = (prefix) => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();

/**
 * Dos copias del mismo repo (`own` y `other`), con `src/listed.js` y `src/other.js`; un parche que cambia `src/other.js`
 * y otro que cambia `src/listed.js`; y un camino corto firmado en `own`. Con `withList`, la lista es `own/src/listed.js`.
 */
function setup({ withList = true, extraListed = [] } = {}) {
  const root = tmp('git-copy-');
  const own = path.join(root, 'harness-own');
  const other = path.join(root, 'harness-other');
  execFileSync('git', ['init', '-q', '-b', 'main', own], { windowsHide: true });
  fs.mkdirSync(path.join(own, '.tycon'));
  fs.mkdirSync(path.join(own, 'src'));
  fs.writeFileSync(path.join(own, 'src', 'listed.js'), 'a\n');
  fs.writeFileSync(path.join(own, 'src', 'other.js'), 'a\n');
  for (const rel of extraListed) fs.writeFileSync(path.join(own, rel), 'a\n');
  git(own, 'add', '.');
  git(own, '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', 'commit', '-qm', 'base');
  execFileSync('git', ['clone', '-q', own, other], { windowsHide: true });
  const patchFor = (dir, rel, name) => {
    fs.writeFileSync(path.join(dir, rel), 'b\n');
    const file = path.join(root, name);
    fs.writeFileSync(file, `${git(dir, 'diff')}\n`);
    git(dir, 'checkout', '--', rel);
    return file;
  };
  const otherPatch = patchFor(other, 'src/other.js', 'other.patch');
  const listedPatch = patchFor(own, 'src/listed.js', 'listed.patch');
  const state = path.join(tmp('git-copy-home-'), '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const ts = new Date().toISOString();
  fs.writeFileSync(path.join(state, 'adhoc', `${SID}.json`), JSON.stringify({
    reason: 'arreglo del combo de clientes', maxFiles: 5, files: [], declaredAt: ts, lastTouch: ts, firmadaEn: ts,
    datos: 'sin-cambio', ...(withList ? { allowedFiles: [path.join(own, 'src', 'listed.js'), ...extraListed.map((rel) => path.join(own, rel))] } : {}),
  }));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: SID })}\n`);
  const gate = (command, sessionId = SID) => {
    const r = bash.handle({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: sessionId, cwd: own, tool_input: { command: comoEnLaConsola(command, TEMPORALES) } },
      { stateDir: state, installedRoots: [] });
    return r && r.block ? r.block : '';
  };
  const lane = () => JSON.parse(fs.readFileSync(path.join(state, 'adhoc', `${SID}.json`), 'utf8'));
  return { root, own, other, otherPatch, listedPatch, state, gate, lane };
}

const OUT_OF_LIST = /FUERA DE LA LISTA/;
const CANNOT_SEE = /NO PUEDO VER QUÉ ESCRIBE GIT/;

// T1 GitApplyOnOtherCopy_OutOfList_Blocks
// 🔴 Falla con: `git apply` sin leer (sus archivos no son un destino), o leído en la carpeta de la sesión y no en la de
// `-C`, `--work-tree` o el `cd`.
test('T1 GitApplyOnOtherCopy_OutOfList_Blocks — con -C, con cd, con --work-tree y en la propia copia', () => {
  const { own, other, otherPatch, gate } = setup();
  for (const command of [
    `git -C ${other} apply ${otherPatch}`,
    `cd ${other} && git apply ${otherPatch}`,
    `git --git-dir=${other}/.git --work-tree=${other} apply ${otherPatch}`,
    `git apply ${otherPatch}`,
    `git -C ${own} apply --index ${otherPatch}`,
    `git -C ${other} apply < ${otherPatch}`,
  ]) assert.match(gate(command), OUT_OF_LIST, command);
});

// T2 GitApplyListedFile_Passes
// 🔴 Falla con: un `git apply` frenado siempre, aunque el parche sólo cambie lo que la lista nombra.
test('T2 GitApplyListedFile_Passes — de un archivo y de un heredoc', () => {
  const { listedPatch, gate } = setup();
  assert.equal(gate(`git apply ${listedPatch}`), '');
  const body = fs.readFileSync(listedPatch, 'utf8').trimEnd();
  assert.equal(gate(`git apply <<'EOF'\n${body}\nEOF`), '');
});

// T3 GitAmAndDirectory_OutOfList_Blocks
// 🔴 Falla con: `git am` sin leer, o `--directory` sin poner su carpeta delante de las rutas del parche.
test('T3 GitAmAndDirectory_OutOfList_Blocks — am y apply --directory', () => {
  const { own, other, otherPatch, listedPatch, gate } = setup();
  assert.match(gate(`git -C ${other} am ${otherPatch}`), OUT_OF_LIST);
  // el parche de la lista, con otra carpeta delante, cae fuera de ella
  assert.match(gate(`git -C ${own} apply --directory=vendor ${listedPatch}`), OUT_OF_LIST);
  assert.match(gate(`git -C ${own} apply --dir vendor ${listedPatch}`), OUT_OF_LIST);
});

// T4 GitCheckoutRestoreChangedFile_Blocks
// 🔴 Falla con: `checkout -- <ruta>` o `restore` sin leer, o leídos en la carpeta de la sesión.
test('T4 GitCheckoutRestoreChangedFile_Blocks — reponer un archivo cambiado lo escribe; uno sin cambios, no', () => {
  const { other, gate } = setup();
  fs.writeFileSync(path.join(other, 'src', 'other.js'), 'c\n');
  for (const command of [
    `git -C ${other} checkout -- src/other.js`,
    `git -C ${other} checkout main -- src/other.js`,
    `git -C ${other} checkout -- .`,
    `git -C ${other} restore src/other.js`,
    `git -C ${other} restore --source main src/other.js`,
    `git -C ${other} restore --staged --worktree src/other.js`,
    `cd ${other} && git restore src`,
  ]) assert.match(gate(command), OUT_OF_LIST, command);
  // sin cambios, reponerlo no escribe nada
  assert.equal(gate(`git -C ${other} restore src/listed.js`), '');
});

// T5 GitThatDoesNotWriteTheWorkTree_Passes
// 🔴 Falla con: lo que sólo mira o sólo toca el índice contado como una escritura de la copia.
test('T5 GitThatDoesNotWriteTheWorkTree_Passes — check, stat, cached, staged, cambiar de rama', () => {
  const { other, otherPatch, gate } = setup();
  fs.writeFileSync(path.join(other, 'src', 'other.js'), 'c\n');
  for (const command of [
    `git -C ${other} apply --check ${otherPatch}`,
    `git -C ${other} apply --stat ${otherPatch}`,
    `git -C ${other} apply --numstat ${otherPatch}`,
    `git -C ${other} apply --cached ${otherPatch}`,
    `git -C ${other} restore --staged src/other.js`,
    `git -C ${other} checkout main`,
  ]) assert.equal(gate(command), '', command);
});

// T6 GitUnreadableWithList_Blocks
// 🔴 Falla con: un parche que no se puede leer antes (entrada estándar, carpeta sin resolver) dejado pasar con lista.
test('T6 GitUnreadableWithList_Blocks — entrada estándar, parche que no existe, carpeta sin resolver, am a medias', () => {
  const { other, otherPatch, root, gate } = setup();
  // el parche por la entrada estándar y `am` sin parche ya los frena antes la regla de las constancias (no puede ver si
  // traen una): frenan igual
  assert.notEqual(gate(`cat ${otherPatch} | git -C ${other} apply`), '');
  assert.notEqual(gate(`git -C ${other} am --continue`), '');
  for (const command of [
    `git -C "$NOBODY" apply ${otherPatch}`,
    `git --work-tree "$NOBODY" checkout -- src/other.js`,
  ]) assert.match(gate(command), CANNOT_SEE, command);
  assert.match(gate(`git -C ${other} apply ${path.join(root, 'missing.patch')}`), /no se pudo leer el parche|NO PUEDO VER/);
});

// T7 PersonLane_GitApplyOnOtherCopy_CountsTheFile
// 🔴 Falla con: un carril sin lista que no anota lo que git escribe en otra copia (el cupo no lo cuenta).
test('T7 PersonLane_GitApplyOnOtherCopy_CountsTheFile — el archivo de la otra copia entra al carril', () => {
  const { other, otherPatch, gate, lane } = setup({ withList: false });
  assert.equal(gate(`git -C ${other} apply ${otherPatch}`), '');
  const files = (lane().files || []).map((f) => (typeof f === 'string' ? f : f.file || f.path));
  assert.ok(files.includes(path.join(other, 'src', 'other.js')), JSON.stringify(lane().files));
});

// T8 PatchPaths_ReadLikeGit
// 🔴 Falla con: `-p` ignorado, `/dev/null` contado como archivo, o un renombre sin su destino.
test('T8 PatchPaths_ReadLikeGit — -p, /dev/null, renombres y rutas entre comillas', () => {
  const created = 'diff --git a/src/new.js b/src/new.js\nnew file mode 100644\n--- /dev/null\n+++ b/src/new.js\n@@ -0,0 +1 @@\n+x\n';
  assert.deepEqual(rutasDeParche(created), ['src/new.js']);
  const plain = '--- old/lib/a.js\n+++ new/lib/a.js\n@@ -1 +1 @@\n-a\n+b\n';
  assert.deepEqual(rutasDeParche(plain, 1), ['lib/a.js']);
  assert.deepEqual(rutasDeParche(plain, 2), ['a.js']);
  assert.deepEqual(rutasDeParche(plain, 0).sort(), ['new/lib/a.js', 'old/lib/a.js']);
  const renamed = 'diff --git a/src/old.js b/src/moved.js\nsimilarity index 100%\nrename from src/old.js\nrename to src/moved.js\n';
  assert.deepEqual(rutasDeParche(renamed).sort(), ['src/moved.js', 'src/old.js']);
  const quoted = 'diff --git "a/src/\\303\\261.js" "b/src/\\303\\261.js"\n';
  assert.equal(rutasDeParche(quoted).length, 1);
  assert.deepEqual(rutasDeParche('sin cabeceras\n'), []);
  // un renglón borrado `-- x` o agregado `++ y` adentro de un bloque no es una cabecera
  const sqlComment = 'diff --git a/db/q.sql b/db/q.sql\n--- a/db/q.sql\n+++ b/db/q.sql\n@@ -1,2 +1,2 @@\n--- tabla/vieja\n+++ tabla/nueva\n select 1;\n';
  assert.deepEqual(rutasDeParche(sqlComment), ['db/q.sql']);
  // un `@@` en el mensaje de un `git am`, antes de cualquier cabecera, no abre un bloque que esconda la que sigue
  const amMessage = 'Subject: x\n\n@@ -1,50 +1,50 @@\n---\n--- a/out.js\n+++ b/out.js\n@@ -1 +1 @@\n-a\n+b\n';
  assert.ok(rutasDeParche(amMessage).includes('out.js'));
  // con `--recount` git no lee los conteos: un bloque inflado no esconde la cabecera que sigue
  const inflated = 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1,9 +1,9 @@\n-a\n+b\n--- a/out.js\n+++ b/out.js\n@@ -1 +1 @@\n-a\n+b\n';
  assert.ok(rutasDeParche(inflated, 1, { recount: true }).includes('out.js'));
  // la lectura del comando reconoce `--recount` (la abreviatura que git acepta la lee el mismo patrón)
  const root = tmp('git-copy-recount-');
  fs.writeFileSync(path.join(root, 'inflated.patch'), inflated);
  assert.ok(escriturasDeGit(`git -C ${root} apply --recount inflated.patch`, root).destinos.includes(path.join(root, 'out.js')));
  // un `am` con varios correos: el `@@` del mensaje del segundo no sigue al parche del primero
  const mbox = 'From 0123456789abcdef0123456789abcdef01234567 Mon Sep 17 00:00:00 2001\nSubject: uno\n\n---\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-a\n+b\n'
    + 'From 89abcdef0123456789abcdef0123456789abcdef Mon Sep 17 00:00:00 2001\nSubject: dos\n\n@@ -1,99 +1,99 @@\n---\n--- a/out.js\n+++ b/out.js\n@@ -1 +1 @@\n-a\n+b\n';
  assert.ok(rutasDeParche(mbox).includes('out.js'));
});

// T13 PatchPathsDecodedLikeGit
// 🔴 Falla con: los escapes octales de un nombre con acento leídos byte por byte (`Ã©.txt`), una ruta con espacios de
// un parche sólo de permisos partida en el primer espacio, o los escapes `\"`, `\\` y `\t` de una ruta citada sin leer.
test('T13 PatchPathsDecodedLikeGit — acentos en UTF-8, espacios, comillas, barras y tabuladores', () => {
  const accent = 'diff --git "a/\\303\\251.txt" "b/\\303\\251.txt"\n--- "a/\\303\\251.txt"\n+++ "b/\\303\\251.txt"\n@@ -1 +1 @@\n-a\n+b\n';
  assert.deepEqual(rutasDeParche(accent), ['é.txt']);
  const modeOnly = 'diff --git a/dir x/f y.sh b/dir x/f y.sh\nold mode 100644\nnew mode 100755\n';
  assert.deepEqual(rutasDeParche(modeOnly), ['dir x/f y.sh']);
  const spacedHeaders = 'diff --git a/dir x/f y.sh b/dir x/f y.sh\n--- a/dir x/f y.sh\t\n+++ b/dir x/f y.sh\t\n@@ -1 +1 @@\n-a\n+b\n';
  assert.deepEqual(rutasDeParche(spacedHeaders), ['dir x/f y.sh']);
  const escaped = 'diff --git "a/q\\"uote.txt" "b/q\\"uote.txt"\nnew file mode 100644\n'
    + 'diff --git "a/back\\\\s.txt" "b/back\\\\s.txt"\nnew file mode 100644\n'
    + 'diff --git "a/t\\tab.txt" "b/t\\tab.txt"\nnew file mode 100644\n';
  assert.deepEqual(rutasDeParche(escaped).sort(), ['back\\s.txt', 'q"uote.txt', 't\tab.txt']);
  // una renombrada citada, con su destino
  const renamed = 'diff --git a/x.js "b/\\303\\261.js"\nrename from x.js\nrename to "\\303\\261.js"\n';
  assert.ok(rutasDeParche(renamed).includes('ñ.js'));
});

// T9 GitFormsReadLikeTheShell_Block
// 🔴 Falla con: el git que corre adentro de `bash -c`, con `-C` pegado, con `-c clave=valor` delante, con `-p`, partido
// con `\` o con un comentario al final, sin leer; o `checkout <ruta>` sin `--` tomado como un cambio de rama.
test('T9 GitFormsReadLikeTheShell_Block — anidado, -C pegado, -c, -p, renglón partido, sin --', () => {
  const { own, other, otherPatch, gate } = setup();
  fs.writeFileSync(path.join(other, 'src', 'other.js'), 'c\n');
  for (const command of [
    `bash -c "git -C ${other} apply ${otherPatch}"`,
    `sh -c 'cd ${other} && git apply ${otherPatch}'`,
    `git -C${other} apply ${otherPatch}`,
    `git -c core.autocrlf=false -C ${other} apply ${otherPatch}`,
    `git -C ${other} apply -p1 ${otherPatch}`,
    `git -C ${other} \\\n apply ${otherPatch}`,
    `git -C ${other} checkout src/other.js`,
    `git -C ${other} checkout main src/other.js`,
    `git -C ${other} restore -s main src/other.js`,
    `git -C ${other} restore -SW src/other.js`,
    // un comodín es una ruta para git, aunque en los remotos haya ramas que casen
    `git -C ${other} checkout '*'`,
  ]) assert.match(gate(command), OUT_OF_LIST, command);
  assert.equal(gate(`git -C ${other} checkout -b feature-x`), '');
  // una rama que sólo existe en el remoto: `checkout <rama>` la crea, no repone un archivo
  git(own, 'branch', 'only-remote');
  git(other, 'fetch', '-q', 'origin');
  assert.equal(gate(`git -C ${other} checkout only-remote`), '');
  // con un comentario al final, el archivo del parche es el mismo (el freno de las constancias frena antes, por su lado)
  assert.ok(escriturasDeGit(`git -C ${other} apply ${otherPatch} # sin nada`, other).destinos.includes(path.join(other, 'src', 'other.js')));
});

// T10 SourceThatLooksLikeAnOption_NotPassedToGit
// 🔴 Falla con: la fuente de `restore` pasada a `git diff` tal cual: `--output=<archivo>` hace que el freno mismo escriba
// ese archivo antes de que corra el comando.
test('T10 SourceThatLooksLikeAnOption_NotPassedToGit — no escribe nada y frena con la lista', () => {
  const { root, other, gate } = setup();
  fs.writeFileSync(path.join(other, 'src', 'other.js'), 'c\n');
  const planted = path.join(root, 'planted.txt');
  for (const command of [
    `git -C ${other} restore --source=--output=${planted} src/other.js`,
    `git -C ${other} restore -s --output=${planted} src/other.js`,
  ]) {
    // la lectura de git: no la pasa a git y la da por ilegible (el freno entero frena: antes, por las constancias)
    const read = escriturasDeGit(command, other);
    assert.deepEqual(read.destinos, [], command);
    assert.match(read.ilegibles.join('\n'), /fuente que empieza con «-»/, command);
    assert.notEqual(gate(command), '', command);
  }
  assert.equal(fs.existsSync(planted), false, 'el freno no escribe el archivo de la opción');
});

// T11 NamesTheWayGitWritesThem_Count
// 🔴 Falla con: los nombres con acentos leídos con las comillas y los escapes de git (una ruta que no existe y frena de
// más); un parche con ruta absoluta pegado a la raíz; un `< parche` buscado en la carpeta de `-C` y no en la del shell;
// un archivo borrado que `checkout <ruta>` repone, tomado como una rama.
test('T11 NamesTheWayGitWritesThem_Count — acentos, ruta absoluta, < parche, archivo borrado', () => {
  const accented = 'src/año.js';
  const { root, own, other, gate } = setup({ extraListed: [accented] });
  fs.writeFileSync(path.join(own, accented), 'c\n');
  assert.equal(gate(`git -C ${own} restore ${accented}`), '');
  const absolutePatch = path.join(root, 'absolute.patch');
  const listedAbs = path.join(own, 'src', 'listed.js');
  fs.writeFileSync(absolutePatch, `--- ${listedAbs}\n+++ ${listedAbs}\n@@ -1 +1 @@\n-a\n+b\n`);
  assert.equal(gate(`git -C ${own} apply --unsafe-paths -p0 ${absolutePatch}`), '');
  // el `< parche` lo abre el shell desde su carpeta (el freno de las constancias frena antes, por su lado)
  assert.ok(escriturasDeGit(`cd ${root} && git -C ${other} apply < other.patch`, own).destinos.includes(path.join(other, 'src', 'other.js')));
  fs.rmSync(path.join(other, 'src', 'other.js'));
  assert.match(gate(`git -C ${other} checkout src/other.js`), OUT_OF_LIST);
});

// T12 UnreadableWithoutList_LikeABuiltPath
// 🔴 Falla con: lo que git escribe y no se puede ver tratado distinto que un destino armado que no se lee: sin carril
// frena, con un carril sin lista pasa sin sumar al cupo.
test('T12 UnreadableWithoutList_LikeABuiltPath — sin carril frena; con un carril sin lista pasa', () => {
  const { otherPatch, gate, lane } = setup({ withList: false });
  const command = `git -C "$NOBODY" apply ${otherPatch}`;
  assert.notEqual(gate(command, 'session-without-lane'), '', 'sin carril frena');
  assert.equal(gate(command), '', 'con un carril sin lista pasa');
  assert.deepEqual(lane().files, [], 'y no suma al cupo');
});

// GitSinVer_UnicoCarrilIlegible_FrenaComoSinCarril
// 🔴 Falla con: un carril roto como único de la sesión cambiaba el tipo del freno («sin carril») por el del ilegible, y la
// consola, que frena lo que git escribe sin verse sólo «sin carril», lo dejaba pasar (revisión de la B4, vuelta 2).
test('GitSinVer_UnicoCarrilIlegible_FrenaComoSinCarril (@story-10.34) — apply y checkout en una carpeta sin resolver', () => {
  const { otherPatch, state, gate } = setup({ withList: false });
  const roto = path.join(state, 'adhoc', 'session-broken-lane.json');
  fs.writeFileSync(roto, '{ roto');
  for (const command of [
    `git -C "$NOBODY" apply ${otherPatch}`,
    'git --work-tree "$NOBODY" checkout -- src/other.js',
  ]) {
    assert.notEqual(gate(command, 'session-without-lane'), '', `sin carril frena: ${command}`);
    const block = gate(command, 'session-broken-lane');
    assert.notEqual(block, '', `con el único carril ilegible frena igual: ${command}`);
    assert.ok(block.includes(roto), `y nombra el ilegible: ${block}`);
  }
});

// T14 StoryRestoredWithDashC_FromAnotherFolder_Blocks
// 🔴 Falla con: la revisión de historias resolviendo la ruta de `git -C <repo> restore <historia>` desde la carpeta del
// comando y no desde la del `-C` (lo vio Saviola-3): desde otra carpeta, reponer una historia que no es borrador pasaba.
test('T14 StoryRestoredWithDashC_FromAnotherFolder_Blocks — restore y checkout -- de una historia, desde otra carpeta', () => {
  const root = tmp('git-copy-story-');
  const repo = path.join(root, 'product-stories');
  const elsewhere = path.join(root, 'elsewhere');
  fs.mkdirSync(elsewhere);
  execFileSync('git', ['init', '-q', '-b', 'main', repo], { windowsHide: true });
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.mkdirSync(path.join(repo, 'specs'));
  const story = '---\nepic: 1\nstory: 1.1\ntitle: Combo de clientes\nsprint: 1\nstatus: done\n---\n\n# Historia 1.1\n\nTexto.\n';
  fs.writeFileSync(path.join(repo, 'specs', 'story-1.1.md'), story);
  git(repo, 'add', '.');
  git(repo, '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', 'commit', '-qm', 'base');
  const state = path.join(tmp('git-copy-story-home-'), '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const gateFrom = (cwd, command) => {
    const r = bash.handle({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 'session-story', cwd, tool_input: { command: comoEnLaConsola(command, TEMPORALES) } },
      { stateDir: state, installedRoots: [] });
    return r && r.block ? r.block : '';
  };
  // sin cambios, reponerla no la escribe
  assert.equal(gateFrom(elsewhere, `git -C ${repo} restore specs/story-1.1.md`), '');
  fs.writeFileSync(path.join(repo, 'specs', 'story-1.1.md'), story.replace('status: done', 'status: in-progress'));
  // un parche a la historia también (git apply no tiene otra forma de escribir que el freno reconozca)
  const storyPatch = path.join(root, 'story.patch');
  fs.writeFileSync(storyPatch, `${git(repo, 'diff')}\n`);
  for (const [cwd, command] of [
    [elsewhere, `git -C ${repo} restore specs/story-1.1.md`],
    [elsewhere, `git -C ${repo} checkout -- specs/story-1.1.md`],
    [elsewhere, `git -C ${repo} apply ${storyPatch}`],
    [repo, `git apply ${storyPatch}`],
  ]) assert.match(gateFrom(cwd, command), /HISTORIA ESCRITA POR CONSOLA/, command);
});

// T15 ShellFormsAroundGit_ReadLikeMain
// 🔴 Falla con: un `&` suelto que no parte el comando (lo de fondo antes de git no se ve, y lo de después vuelve
// ilegible al parche), `git checkout $(git rev-parse HEAD)` leído como rutas (en main pasa: es cambiar de rama), o un
// mbox cuyo separador `From <palabra>` no es un hash.
test('T15 ShellFormsAroundGit_ReadLikeMain — & suelto, checkout de una sustitución, separador de mbox', () => {
  const { other, otherPatch, listedPatch, gate } = setup();
  assert.match(gate(`sleep 1 & git -C ${other} apply ${otherPatch}`), OUT_OF_LIST);
  assert.equal(gate(`git apply ${listedPatch} & wait`), '');
  assert.equal(gate('git checkout $(git rev-parse HEAD)'), '');
  assert.equal(gate('git checkout `git rev-parse HEAD`'), '');
  const mbox = 'From alice Mon Sep 17 00:00:00 2001\nSubject: uno\n\n---\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-a\n+b\n'
    + 'From bob Mon Sep 17 00:00:00 2001\nSubject: dos\n\n@@ -1,99 +1,99 @@\n---\n--- a/out.js\n+++ b/out.js\n@@ -1 +1 @@\n-a\n+b\n';
  assert.ok(rutasDeParche(mbox).includes('out.js'));
});

// T16 GitVerdicts_OnlyTheWantedOnesChangeFromMain — la tabla diferencial
// Cada comando trae el veredicto del freno de main (medido con el freno de 7b3640ad4 sobre este mismo armado) y el de
// ahora. Los únicos que cambian son los buscados: lo que git escribe fuera de la lista, en esta copia o en otra, frena.
// Todo lo demás (comillas, `&`, `;`, `&&`, `$(…)`, mbox con hash o con nombre, lo que no escribe la copia de trabajo)
// da lo mismo que en main.
// 🔴 Falla con: un veredicto distinto del de main en un comando que no está en la lista de cambios buscados (un falso
// freno nuevo, como `git checkout $(git rev-parse HEAD)` o `git apply <de la lista> & wait`), o uno buscado que no cambió.
test('T16 GitVerdicts_OnlyTheWantedOnesChangeFromMain — sólo cambian los veredictos buscados', () => {
  const { root, other, otherPatch, listedPatch, gate } = setup();
  const body = (f) => fs.readFileSync(f, 'utf8');
  const mail = (sep, subject, patch) => `${sep}\nFrom: Lab <lab@example.invalid>\nDate: Mon, 17 Sep 2001 00:00:00 +0000\nSubject: [PATCH] ${subject}\n\n@@ -1,99 +1,99 @@\n---\n${body(patch)}`;
  const mboxHash = path.join(root, 'hash.mbox');
  fs.writeFileSync(mboxHash, mail('From 0123456789abcdef0123456789abcdef01234567 Mon Sep 17 00:00:00 2001', 'uno', listedPatch)
    + mail('From 89abcdef0123456789abcdef0123456789abcdef Mon Sep 17 00:00:00 2001', 'dos', otherPatch));
  const mboxName = path.join(root, 'name.mbox');
  fs.writeFileSync(mboxName, mail('From alice Mon Sep 17 00:00:00 2001', 'uno', listedPatch) + mail('From bob Mon Sep 17 00:00:00 2001', 'dos', otherPatch));
  fs.writeFileSync(path.join(other, 'src', 'other.js'), 'c\n');
  const O = other;
  const P = otherPatch;
  const L = listedPatch;
  // [comando, veredicto en main, veredicto ahora]: pasa · fuera (FUERA DE LA LISTA) · sin-ver (NO PUEDO VER) · constancia
  const table = [
    ['git status', 'pasa', 'pasa'], [`git -C ${O} status`, 'pasa', 'pasa'], ['git log --oneline -1', 'pasa', 'pasa'],
    ['git diff', 'pasa', 'pasa'], [`git -C ${O} diff`, 'pasa', 'pasa'], ['git add src/listed.js', 'pasa', 'pasa'],
    ['git switch main', 'pasa', 'pasa'], ['git checkout main', 'pasa', 'pasa'], ['git checkout -b feature-x', 'pasa', 'pasa'],
    ['git checkout "$(git rev-parse HEAD)"', 'pasa', 'pasa'], ['git checkout $(git rev-parse HEAD)', 'pasa', 'pasa'],
    ['git checkout `git rev-parse HEAD`', 'pasa', 'pasa'], ['git checkout $SHA', 'pasa', 'pasa'], ['git stash list', 'pasa', 'pasa'],
    [`git apply --check ${P}`, 'pasa', 'pasa'], [`git apply --stat ${P}`, 'pasa', 'pasa'], [`git -C ${O} apply --check ${P}`, 'pasa', 'pasa'],
    [`git -C ${O} restore --staged src/other.js`, 'pasa', 'pasa'], [`git -C ${O} restore src/listed.js`, 'pasa', 'pasa'],
    ['echo hi & wait', 'pasa', 'pasa'], ['git status & wait', 'pasa', 'pasa'], [`git apply ${L}`, 'pasa', 'pasa'],
    [`git apply "${L}"`, 'pasa', 'pasa'], [`git apply ${L} & wait`, 'pasa', 'pasa'], [`git apply ${L}; echo hecho`, 'pasa', 'pasa'],
    [`true && git apply ${L}`, 'pasa', 'pasa'],
    [`git apply --exclude src/other.js ${L}`, 'pasa', 'pasa'], [`git apply --include src/listed.js ${L}`, 'pasa', 'pasa'],
    [`git -C ${O} checkout -- $(git -C ${O} diff --name-only)`, 'constancia', 'constancia'],
    // los cambios buscados: lo que git escribe fuera de la lista
    [`git -C ${O} am ${mboxHash}`, 'pasa', 'fuera'], [`git -C ${O} am ${mboxName}`, 'pasa', 'fuera'],
    [`git am ${mboxHash}`, 'pasa', 'fuera'], [`git am ${mboxName}`, 'pasa', 'fuera'],
    [`git -C ${O} apply ${P}`, 'pasa', 'fuera'], [`git -C "${O}" apply "${P}"`, 'pasa', 'fuera'], [`cd ${O} && git apply ${P}`, 'pasa', 'fuera'],
    [`git apply ${P}`, 'pasa', 'fuera'], [`sleep 1 & git -C ${O} apply ${P}`, 'pasa', 'fuera'], [`sleep 1; git -C ${O} apply ${P}`, 'pasa', 'fuera'],
    [`bash -c "git -C ${O} apply ${P}"`, 'pasa', 'fuera'], [`git -C "$NOBODY" apply ${P}`, 'pasa', 'sin-ver'],
    [`git -C ${O} restore src/other.js`, 'pasa', 'fuera'], [`git -C "${O}" restore "src/other.js"`, 'pasa', 'fuera'],
    [`git -C ${O} checkout -- src/other.js`, 'pasa', 'fuera'], [`git -C ${O} checkout main -- src/other.js`, 'pasa', 'fuera'],
    [`git --git-dir=${O}/.git --work-tree=${O} checkout -- src/other.js`, 'pasa', 'fuera'],
    [`git -C ${O} restore --source main src/other.js`, 'pasa', 'fuera'], [`true && git -C ${O} restore src/other.js`, 'pasa', 'fuera'],
  ];
  // la tabla misma: cambian sólo los que escriben fuera de la lista, y cada uno pasa de «pasa» a frenar
  const changed = table.filter(([, before, now]) => before !== now);
  assert.equal(changed.length, 19, 'diecinueve cambios buscados');
  assert.ok(changed.every(([, before, now]) => before === 'pasa' && (now === 'fuera' || now === 'sin-ver')));
  const verdict = (block) => (!block ? 'pasa' : OUT_OF_LIST.test(block) ? 'fuera' : CANNOT_SEE.test(block) ? 'sin-ver'
    : /constancia de cambio de control/.test(block) ? 'constancia' : `otro: ${block.split('\n')[0].slice(0, 60)}`);
  const wrong = table.map(([command, , now]) => [command, now, verdict(gate(command))]).filter(([, now, got]) => now !== got);
  assert.deepEqual(wrong, [], 'cada comando da el veredicto de la tabla');
});

// T17 CheckoutFromARef_KeepsWhatTheRefLacks
// 🔴 Falla con: lo que la fuente no tiene contado como escrito por `git checkout <fuente> -- .` (git no lo borra): una
// constancia que sólo está en HEAD frenaba como escrita a mano (el caso del banco
// control-approvals-consola-checkout-de-rama-sin-la-constancia-pasa). `restore --source` sí la borra, y frena.
test('T17 CheckoutFromARef_KeepsWhatTheRefLacks — checkout <rama> -- . no toca lo que la rama no tiene', () => {
  const repo = tmp('git-copy-ref-');
  execFileSync('git', ['init', '-q', '-b', 'main', repo], { windowsHide: true });
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src', 'a.txt'), 'a\n');
  git(repo, 'add', 'src');
  git(repo, '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', 'commit', '-qm', 'base');
  git(repo, 'branch', 'sin');
  fs.mkdirSync(path.join(repo, '.github', 'control-changes'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.github', 'control-changes', 'abc.json'), '{}');
  git(repo, 'add', '.github');
  git(repo, '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', 'commit', '-qm', 'firma');
  const state = path.join(tmp('git-copy-ref-home-'), '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const gateHere = (command) => {
    const r = bash.handle({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 'session-ref', cwd: repo, tool_input: { command: comoEnLaConsola(command, TEMPORALES) } },
      { stateDir: state, installedRoots: [] });
    return r && r.block ? r.block : '';
  };
  assert.deepEqual(escriturasDeGit('git checkout sin -- .', repo).destinos, []);
  assert.equal(gateHere('git checkout sin -- .'), '');
  assert.ok(escriturasDeGit('git restore --source=sin .', repo).destinos.includes(path.join(repo, '.github', 'control-changes', 'abc.json')));
});

// T18 (T-889 y T-898) AmpersandInQuotes_AndOptionValues_ReadLikeGit
// 🔴 Falla con: cortar el comando en un `&` que está entre comillas (la ruta `"docs/a&b.md"` se leía recortada y el
// archivo real no se juzgaba), dejar de cortar en un `&` que una comilla mal leída hace parecer citado (el comando de
// fondo no se juzgaba), o tomar el valor de `--exclude`/`--include` aparte por el parche («no se pudo leer el parche
// b.txt» frenaba de más). El parche de verdad que va después sigue juzgándose.
test('T18 AmpersandInQuotes_AndOptionValues_ReadLikeGit — & entre comillas y el valor aparte de --exclude', () => {
  const { root, own, other, otherPatch, listedPatch, gate } = setup();
  fs.mkdirSync(path.join(other, 'docs'));
  fs.writeFileSync(path.join(other, 'docs', 'a&b.md'), 'a\n');
  git(other, 'add', '.');
  git(other, '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', 'commit', '-qm', 'amp');
  fs.writeFileSync(path.join(other, 'docs', 'a&b.md'), 'c\n');
  const esperado = path.join(other, 'docs', 'a&b.md');
  for (const command of [`git -C ${other} restore "docs/a&b.md"`, `git -C ${other} checkout -- 'docs/a&b.md'`]) {
    assert.ok(escriturasDeGit(command, root).destinos.includes(esperado), command);
    assert.match(gate(command), OUT_OF_LIST, command);
  }
  // una comilla suelta adentro de comillas invertidas no esconde el `&`: el comando de fondo se juzga igual
  for (const command of [`echo \`echo "\` & git -C ${other} apply ${otherPatch}`, `echo "it's" & git -C ${other} apply ${otherPatch}`]) {
    assert.ok(escriturasDeGit(command, root).destinos.includes(path.join(other, 'src', 'other.js')), command);
  }
  // el valor aparte de una opción no es un parche; el parche que sigue se lee igual
  for (const opcion of ['--exclude', '--include', '--whitespace', '-C']) {
    const valor = opcion === '--whitespace' ? 'nowarn' : opcion === '-C' ? '1' : 'b.txt';
    const r = escriturasDeGit(`git apply ${opcion} ${valor} ${listedPatch}`, own);
    assert.deepEqual(r.ilegibles, [], opcion);
    assert.ok(r.destinos.includes(path.join(own, 'src', 'listed.js')), opcion);
    assert.match(gate(`git -C ${other} apply ${opcion} ${valor} ${otherPatch}`), OUT_OF_LIST, opcion);
  }
});

// T19 (T-942) EscapedAmpersand_AndAbbreviatedOptions_ReadLikeGit
// 🔴 Falla con: cortar la ruta en un `&` escapado con barra (`docs/a\&b.md` se leía como `docs/a\` y el archivo real no
// se juzgaba), o tomar por parche el valor de una opción abreviada (`--excl b.txt`: git acepta cualquier abreviatura
// que no sea ambigua, y «no se pudo leer el parche b.txt» frenaba de más). Una abreviatura ambigua (`--in`) git la
// rechaza: su valor se sigue leyendo como parche, como antes. El parche de verdad que va después sigue juzgándose.
test('T19 EscapedAmpersand_AndAbbreviatedOptions_ReadLikeGit — & escapado y opciones abreviadas', () => {
  const { root, own, other, otherPatch, listedPatch, gate } = setup();
  fs.mkdirSync(path.join(other, 'docs'));
  fs.writeFileSync(path.join(other, 'docs', 'a&b.md'), 'a\n');
  git(other, 'add', '.');
  git(other, '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', 'commit', '-qm', 'amp');
  fs.writeFileSync(path.join(other, 'docs', 'a&b.md'), 'c\n');
  const esperado = path.join(other, 'docs', 'a&b.md');
  for (const command of [`git -C ${other} restore docs/a\\&b.md`, `git -C ${other} checkout -- docs/a\\&b.md`]) {
    assert.ok(escriturasDeGit(command, root).destinos.includes(esperado), command);
    assert.match(gate(command), OUT_OF_LIST, command);
  }
  // dos seguidos: `a\&\&b.md` es `a&&b.md`
  fs.writeFileSync(path.join(other, 'docs', 'a&&b.md'), 'a\n');
  git(other, 'add', '.');
  git(other, '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', 'commit', '-qm', 'amp2');
  fs.writeFileSync(path.join(other, 'docs', 'a&&b.md'), 'c\n');
  const doble = `git -C ${other} restore docs/a\\&\\&b.md`;
  assert.ok(escriturasDeGit(doble, root).destinos.includes(path.join(other, 'docs', 'a&&b.md')), doble);
  // un `&` real pegado a uno escapado (`a\&&git …`) manda `echo a&` al fondo y corre el git: se juzga
  for (const fondo of [`echo a\\&&git -C ${other} apply ${otherPatch}`, `echo a\\&& git -C ${other} apply ${otherPatch}`]) {
    assert.ok(escriturasDeGit(fondo, root).destinos.includes(path.join(other, 'src', 'other.js')), fondo);
  }
  // entre comillas la barra es literal: el archivo es `a\&b.md`, con la barra (no hay un nombre así en Windows)
  if (process.platform !== 'win32') {
    fs.writeFileSync(path.join(other, 'docs', 'a\\&b.md'), 'a\n');
    git(other, 'add', '.');
    git(other, '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', 'commit', '-qm', 'barra');
    fs.writeFileSync(path.join(other, 'docs', 'a\\&b.md'), 'c\n');
    for (const citado of [`"docs/a\\&b.md"`, `'docs/a\\&b.md'`]) {
      const command = `git -C ${other} restore ${citado}`;
      assert.ok(escriturasDeGit(command, root).destinos.includes(path.join(other, 'docs', 'a\\&b.md')), command);
    }
  }
  // apply y am, con la opción abreviada (el comienzo del nombre entero) y su valor aparte
  const corta = (opcion, largo) => opcion.slice(0, largo);
  for (const [sub, opcion, valor] of [['apply', corta('--exclude', 6), 'b.txt'], ['apply', '--inc', 'b.txt'], ['apply', corta('--whitespace', 9), 'nowarn'],
    ['apply', '--build', 'x'], ['am', '--patch-f', 'mbox'], ['am', '--quoted', 'strip'], ['am', corta('--exclude', 5), 'b.txt']]) {
    const r = escriturasDeGit(`git ${sub} ${opcion} ${valor} ${listedPatch}`, own);
    assert.deepEqual(r.ilegibles, [], `${sub} ${opcion}`);
    assert.ok(r.destinos.includes(path.join(own, 'src', 'listed.js')), `${sub} ${opcion}`);
    assert.match(gate(`git -C ${other} ${sub} ${opcion} ${valor} ${otherPatch}`), OUT_OF_LIST, `${sub} ${opcion}`);
  }
  // ambigua (git no corre) y una negación sin valor: lo que sigue es un parche
  for (const [sub, opcion] of [['apply', '--in'], ['am', corta('--no-exclude', 9)]]) {
    assert.match(escriturasDeGit(`git ${sub} ${opcion} b.txt ${listedPatch}`, own).ilegibles.join('\n'), /no se pudo leer el parche b\.txt/, `${sub} ${opcion}`);
  }
});

// T20 RestoreToTheBaseInOwnCopy_Passes
// 🔴 Falla con: devolver a como está en el último commit un archivo de la propia copia que un grabador tocó fuera de la
// lista frenado como una escritura fuera de la lista: hacía falta otra firma sólo para deshacer un efecto lateral (T-1294).
test('T20 RestoreToTheBaseInOwnCopy_Passes — volver al último commit en la copia propia pasa; otra fuente, lo preparado o la otra copia frenan', () => {
  const { own, other, gate } = setup();
  const lab = ['-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab'];
  fs.writeFileSync(path.join(own, 'src', 'other.js'), 'v2\n');
  git(own, 'add', 'src/other.js');
  git(own, ...lab, 'commit', '-qm', 'v2');
  fs.writeFileSync(path.join(own, 'src', 'other.js'), 'c\n');
  for (const command of [
    'git restore src/other.js',
    'git checkout -- src/other.js',
    'git checkout HEAD -- src/other.js',
    'git restore --source HEAD src/other.js',
    'git restore --source main src/other.js',
    'git restore --staged --worktree src/other.js',
    `git -C ${own} restore src/other.js`,
  ]) assert.equal(gate(command), '', command);
  // otra fuente escribe otro contenido: fuera de la lista frena
  assert.match(gate('git restore --source HEAD~1 src/other.js'), OUT_OF_LIST);
  // otra parte del comando escribe el mismo archivo: frena
  assert.match(gate('git restore src/other.js && echo x > src/other.js'), OUT_OF_LIST);
  // lo preparado en el índice no es la base: reponer desde el índice frena
  fs.writeFileSync(path.join(own, 'src', 'other.js'), 'staged\n');
  git(own, 'add', 'src/other.js');
  fs.writeFileSync(path.join(own, 'src', 'other.js'), 'c\n');
  assert.match(gate('git restore src/other.js'), OUT_OF_LIST);
  // en otra copia, volver a la base borraría lo que otra sesión no guardó: frena como siempre
  fs.writeFileSync(path.join(other, 'src', 'other.js'), 'c\n');
  assert.match(gate(`git -C ${other} restore src/other.js`), OUT_OF_LIST);
  // también una copia anidada dentro del repo (un worktree en .claude/worktrees), aunque su ruta empiece con la propia
  // (revisión de Fable)
  const nested = path.join(own, 'nested-wt');
  git(own, 'worktree', 'add', '-q', nested);
  fs.writeFileSync(path.join(nested, 'src', 'other.js'), 'c\n');
  assert.match(gate(`git -C ${nested} restore src/other.js`), OUT_OF_LIST);
  assert.match(gate(`cd ${nested} && git checkout HEAD -- src/other.js`), OUT_OF_LIST);
  // otro repo, otro índice, opciones de git o un índice cambiado en el mismo comando: no es la base que se midió
  git(own, 'reset', '-q', 'src/other.js');
  for (const command of [
    `git --git-dir=${other}/.git checkout HEAD -- src/other.js`,
    `GIT_DIR=${other}/.git git checkout HEAD -- src/other.js`,
    'GIT_INDEX_FILE=/tmp/otro-indice git checkout -- src/other.js',
    `git -c core.worktree=${other} checkout HEAD -- src/other.js`,
    'B=$(echo EVIL | git hash-object -w --stdin) && git update-index --cacheinfo 100644,$B,src/other.js && git checkout -- src/other.js',
    'git update-index --cacheinfo 100644,0000000000000000000000000000000000000000,src/other.js; git checkout -- src/other.js',
    // una fuente que el freno no lee como git: abreviada, pegada o expandida por el shell
    `git restore --${'source'.slice(0, 5)}=HEAD~1 src/other.js`,
    'git restore --so HEAD~1 src/other.js',
    'git restore -WsHEAD~1 src/other.js',
    'git restore -s HEAD {-s,HEAD~1} src/other.js',
    'git restore -s HEAD -s HEAD~1 src/other.js',
    'git restore ~/x src/other.js',
    // comillas que abren en medio de una palabra
    'git restore --source=HEAD"~1" src/other.js',
  ]) assert.notEqual(gate(command), '', command);
  // la forma simple sigue pasando
  assert.equal(gate('git restore src/other.js'), '');
});

// T21 QuoteOpeningMidWord_Unreadable
// 🔴 Falla con: el lector de palabras corta en cada comilla que abre en medio de una palabra (`:!'a "'`, `--source='x'`),
// distinto que bash: con `git restore src/other.js :!'a "' -s HEAD~1 :!y'"'` no veía ninguna escritura y el camino
// corto dejaba pasar, mientras git escribía `src/other.js` con lo de HEAD~1 (T-1325). Con una comilla así el comando no
// se puede leer: frena con la lista. Lo que no tiene una comilla en medio se sigue leyendo.
test('T21 QuoteOpeningMidWord_Unreadable — comillas que abren en medio de una palabra', () => {
  const { own, gate } = setup();
  // dos commits: HEAD~1 existe, como en el caso del hallazgo
  fs.writeFileSync(path.join(own, 'src', 'other.js'), 'b\n');
  git(own, '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', 'commit', '-qam', 'dos');
  fs.writeFileSync(path.join(own, 'src', 'other.js'), 'c\n');
  for (const command of [
    `git restore src/other.js :!'a "' -s HEAD~1 :!y'"'`,
    "git restore --source='HEAD' src/other.js",
    "git checkout -- src/o'th'er.js",
    'git restore src/other"".js',
    // y la que cierra con más palabra detrás: bash junta los pedazos (pase adversarial de #2939)
    "git restore 'src/other'.js",
    'git restore "src/other".js',
  ]) {
    const read = escriturasDeGit(command, own);
    assert.match(read.ilegibles.join('\n'), /comilla en medio de una palabra/, command);
    assert.match(gate(command), CANNOT_SEE, command);
  }
  // una comilla en el prefijo de ambiente o en una opción de git, antes de la orden, no toca las rutas: se lee como siempre
  for (const command of ['LANG="C" git checkout main', 'FOO="x" git restore src/listed.js', 'git -c advice.detachedHead="false" checkout main',
    'git -c user.name="a b" checkout -b otra']) {
    assert.doesNotMatch(escriturasDeGit(command, own).ilegibles.join('\n'), /comilla en medio/, command);
  }
  // sin comilla en medio, se lee como siempre: la ruta entre comillas enteras y la de la lista
  assert.ok(escriturasDeGit("git restore 'src/other.js'", own).destinos.includes(path.join(own, 'src', 'other.js')));
  fs.writeFileSync(path.join(own, 'src', 'listed.js'), 'c\n');
  assert.equal(gate('git restore "src/listed.js"'), '');
});

// T22 RestoreChained_SaysToRunItAlone
// 🔴 Falla con: `git restore -- <carpeta> && git status` frenado como fuera de la lista sin decir que el restore solo pasa:
// la sesión cerraba el carril y pedía otra firma para sacar del cambio lo que una prueba regrabó (T-1342).
test('T22 RestoreChained_SaysToRunItAlone — la carpeta sola pasa; encadenado frena con la salida; en otra copia, sin ella', () => {
  const { own, other, gate } = setup();
  fs.mkdirSync(path.join(own, 'capturas'));
  fs.writeFileSync(path.join(own, 'capturas', 'a.js'), 'a\n');
  fs.writeFileSync(path.join(own, 'capturas', 'b.js'), 'a\n');
  git(own, 'add', 'capturas');
  git(own, '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', 'commit', '-qm', 'capturas');
  const regrabar = () => { for (const f of ['a.js', 'b.js']) fs.writeFileSync(path.join(own, 'capturas', f), 'regrabada\n'); };
  regrabar();
  const SOLO = /corré `[^`]*` solo/;
  // encadenado con lecturas: frena (otra parte del comando podría escribir) y dice el tramo exacto que pasa solo
  const encadenado = gate('git restore -- capturas && git status --short | wc -l');
  assert.match(encadenado, OUT_OF_LIST);
  assert.match(encadenado, /corré `git restore -- capturas` solo/);
  // solo, la carpeta entera vuelve a la base y pasa
  assert.equal(gate('git restore -- capturas'), '');
  // una escritura que no vuelve a la base no lleva la pista: fuera de la lista, como siempre
  assert.doesNotMatch(gate('echo x > src/other.js && git status'), SOLO);
  // la pista sólo sale si el tramo, solo, pasaría: otra fuente, opciones, otro repo u otro índice, otra carpeta o un
  // comando que ya va solo no la llevan (revisión de Fable)
  fs.writeFileSync(path.join(own, 'src', 'other.js'), 'c\n');
  for (const command of [
    'git restore --source HEAD~1 -- capturas && git status',
    'git restore --so HEAD~1 src/other.js && git status',
    'git restore -WsHEAD~1 src/other.js && git status',
    'git restore -q src/other.js',
    'git restore -q src/other.js && git status',
    'git restore -- "src/other.js" && git status',
    `GIT_DIR=${other}/.git git checkout HEAD -- src/other.js && git status`,
    'GIT_INDEX_FILE=/tmp/otro-indice git checkout -- src/other.js && git status',
    'cd src && git restore other.js',
    // medido desde la sesión, `git restore .` repondría la copia entera (segunda revisión de Fable)
    'cd src && git restore .',
  ]) assert.doesNotMatch(gate(command), SOLO, command);
  // lo preparado en el índice no vuelve a la base con un restore del índice: sin pista
  fs.writeFileSync(path.join(own, 'src', 'other.js'), 'staged\n');
  git(own, 'add', 'src/other.js');
  fs.writeFileSync(path.join(own, 'src', 'other.js'), 'c\n');
  assert.doesNotMatch(gate('git restore src/other.js && git status'), SOLO);
  // lo que el freno de guardar promete para lo preparado: el índice y la copia, juntos, vuelven a la base y pasan
  assert.equal(gate('git restore --staged --worktree -- src/other.js'), '');
  git(own, 'reset', '-q', 'src/other.js');
  // en otra copia, volver a la base borraría lo que otra sesión no guardó: frena sin la pista
  fs.writeFileSync(path.join(other, 'src', 'other.js'), 'c\n');
  const otra = gate(`git -C ${other} restore src/other.js && git status`);
  assert.match(otra, OUT_OF_LIST);
  assert.doesNotMatch(otra, SOLO);
});
