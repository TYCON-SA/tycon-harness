'use strict';

/**
 * control-changes-by-console.test.js — una constancia de cambio de control sólo la escribe el guion de la firma
 * (`run-base-controls.sh approve`). El freno de escritura por consola (`on-bash-write-gate.js`) frena cualquier otro
 * camino que la ponga en el repo, y deja pasar mirarla, buscarla o agregarla al commit.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
// una ruta dentro del texto de un comando de consola: en Windows, con `/` (lib/shell-path.js)
const { shellPath } = require('./lib/shell-path.js');

const SCRIPTS = path.resolve(__dirname, '..');
const GATE = path.join(SCRIPTS, '..', 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js');
const { sinGitDelPadre } = require(path.join(SCRIPTS, 'lib', 'clean-git-env.js'));

// 🔴 Falla con: una constancia puesta por consola por otro camino que el guion (copiar a la carpeta, `git mv`,
// `install`, `rsync`, un parche, reponerla de otra rama, el índice) que el freno de escritura deja pasar; o un freno
// que también para mirarla, buscarla o agregarla al commit.
test('BaseControls_ConstanciaAMano_PorConsola', () => {
  const gate = require(path.join(SCRIPTS, '..', 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'constancias-'));
  fs.writeFileSync(path.join(repo, 'firma.patch'), 'diff --git a/.github/control-changes/x.json b/.github/control-changes/x.json\n');
  fs.writeFileSync(path.join(repo, 'otro.patch'), 'diff --git a/README.md b/README.md\n');
  fs.writeFileSync(path.join(repo, 'firma.txt'), '--- a/x\n+++ b/.tycon/control-changes.jsonl\n');
  // un parche de código que sólo NOMBRA la carpeta de las constancias en su texto (un comentario del freno), y uno sin
  // cabeceras que la nombra: el primero no escribe ninguna; del segundo no se sabe qué escribe
  fs.writeFileSync(path.join(repo, 'menciona.patch'), 'diff --git a/src/freno.js b/src/freno.js\n--- a/src/freno.js\n+++ b/src/freno.js\n@@ -1 +1 @@\n-// mira .github/control-changes/\n+// mira .github/control-changes/ y .tycon/exemptions.jsonl\n');
  fs.writeFileSync(path.join(repo, 'sin-cabecera.txt'), '@@ -1 +1 @@\n-x\n+.github/control-changes/x.json\n');
  // cabeceras sin `a/ b/` (otro prefijo, o `-p0`), y una constancia vacía que sólo aparece en su cabecera
  fs.writeFileSync(path.join(repo, 'prefijo.patch'), 'diff --git i/src/a.js w/src/a.js\n--- i/src/a.js\n+++ w/src/a.js\n@@ -1 +1 @@\n-x\n+y\ndiff --git i/.tycon/control-changes.jsonl w/.tycon/control-changes.jsonl\nnew file mode 100644\n');
  fs.writeFileSync(path.join(repo, 'octal.patch'), 'diff --git "a/.tycon/control\\055changes.jsonl" "b/.tycon/control\\055changes.jsonl"\n');
  fs.mkdirSync(path.join(repo, '.git'));
  fs.mkdirSync(path.join(repo, 'forjado', '.tycon', 'control-changes'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'forjado', '.tycon', 'control-changes', 'x.json'), '{}');
  fs.mkdirSync(path.join(repo, 'limpio', 'docs'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'limpio', 'docs', 'a.md'), 'a');
  fs.mkdirSync(path.join(repo, '.github', 'control-changes'), { recursive: true });
  fs.symlinkSync(path.join(repo, 'forjado'), path.join(repo, 'enlace'));
  const correr = (command) => gate.handle({ tool_name: 'Bash', tool_input: { command }, cwd: repo, session_id: 'prueba' }, { stateDir: path.join(repo, 'estado'), installedRoots: [] });
  const frenan = [
    'cp /tmp/x.json .github/control-changes/',
    'cp -r /tmp/firmas .github/control-changes',
    'git mv firma.json .github/control-changes/abc.json',
    'install -m 644 /tmp/f .tycon/control-changes.jsonl',
    'rsync -a /tmp/firmas/ .github/control-changes/',
    'git apply firma.patch',
    'patch -p1 < firma.patch',
    'git checkout firma -- .tycon/control-changes.jsonl',
    'git restore --source firma -- .tycon/control-changes.jsonl',
    'git update-index --add --cacheinfo 100644,abc,.tycon/control-changes.jsonl',
    // el destino que no es el último argumento, y la carpeta de arriba con las constancias adentro de lo copiado
    'cp -t .github/control-changes/ /tmp/x.json',
    'cp --target-directory=.tycon/control-changes /tmp/x.json',
    'cp -r forjado/. .',
    'cp -r forjado/.tycon .',
    'rsync -a forjado/ .',
    'mv forjado/.tycon .',
    'ln -s /tmp/x.json .github/control-changes/x.json',
    'ditto /tmp/x.json .tycon/control-changes/x.json',
    'scp host:x.json .tycon/control-changes/',
    'scp -r host:forjado/. .',
    // un parche que no se puede leer antes de aplicarlo, o que nombra la constancia de otra forma
    'git am firma.patch',
    'cat firma.patch | git apply',
    'git apply -',
    "printf 'x' > nuevo.diff && git apply nuevo.diff",
    'git apply otro.patch falta.patch',
    'patch -p1 -i firma.txt',
    'git apply octal.patch',
    "git apply <<'EOF'\ndiff --git a/.tycon/control-changes.jsonl b/.tycon/control-changes.jsonl\nEOF",
    // la carpeta de destino que pone `--directory` (git usa la última, y acepta la opción abreviada), un parche sin
    // cabeceras que nombra la carpeta, y cabeceras con otro prefijo que `a/ b/` (A467)
    'git apply --directory=.github/control-changes otro.patch',
    'git apply --directory .github/control-changes otro.patch',
    'git apply --directory=src --directory=.github/control-changes otro.patch',
    'git apply --dir=.github/control-changes otro.patch',
    'git apply --d=.github/control-changes otro.patch',
    'git am --directory=.github/control-changes otro.patch',
    'git apply sin-cabecera.txt',
    'patch -p1 -i sin-cabecera.txt',
    'git apply prefijo.patch',
    // la copia adentro de otro comando: lo que corre adentro se mira igual
    "bash -c 'cp /tmp/x.json .github/control-changes/'",
    'eval cp /tmp/x.json .github/control-changes/',
    'echo $(cp /tmp/x.json .github/control-changes/)',
    'echo `cp /tmp/x.json .github/control-changes/`',
    '{ cp /tmp/x.json .github/control-changes/; }',
    'if true; then cp /tmp/x.json .github/control-changes/; fi',
    'timeout 5 cp /tmp/x.json .github/control-changes/',
    'xargs -I {} cp {} .github/control-changes/ < lista',
    'find /tmp -name x.json -exec cp {} .github/control-changes/ \\;',
    'git checkout firma .tycon/control-changes.jsonl',
    'git -C . checkout firma -- .tycon/control-changes.jsonl',
    'git -c a=b apply firma.patch',
    'git restore -sfirma .tycon/control-changes.jsonl',
    'sleep 1 & cp /tmp/x.json .github/control-changes/',
    'cat firma.patch | patch -p 1 README.md',
    'cp -r enlace/ .',
    // sin la raíz del repo (git no contesta), una carpeta o la de las constancias repuesta desde otra ref no pasa
    'git checkout firma -- .',
    'git restore --source firma limpio',
    'git restore --source HEAD~1 .github',
  ];
  for (const c of frenan) {
    const r = correr(c);
    assert.ok(r && r.block, `frena: ${c}`);
    assert.match(r.block, /constancia de cambio de control no se escribe a mano/, c);
  }
  const pasan = [
    'git apply otro.patch',
    // 🔴 Falla con (A467): un parche de código que sólo nombra la carpeta en su texto frenaba como una constancia
    'git apply menciona.patch',
    'git add .github/control-changes/x.json',
    'cat .github/control-changes/x.json',
    'grep -r approve .github/control-changes',
    'cp .github/control-changes/x.json /tmp/',
    'cp -r .github/control-changes /tmp/copia',
    'cp -r limpio/. .',
    'rsync -a limpio/ docs/',
    'rsync /tmp/no-existe.txt docs/a.md',
    "git apply <<'EOF'\ndiff --git a/README.md b/README.md\nEOF",
    'bash scripts/ci/run-base-controls.sh approve --root . --out .tycon/control-changes/ --entries x',
    // un archivo suelto repuesto desde otra ref no trae una constancia, aunque git no conteste
    'git restore --source HEAD~1 src/a.ts',
    'git checkout firma -- limpio/docs/a.md',
  ];
  for (const c of pasan) assert.ok(!(correr(c) || {}).block, `pasa: ${c}`);
});

// 🔴 Falla con: no leer `<>` como una escritura, tomar el renglón continuado de un heredoc como su cuerpo, no mirar lo
// que un heredoc le da a un shell, cortar el destino de una redirección en la comilla o en la sustitución, o no conocer
// los comandos que escriben el archivo que nombran (`sort -o`, `uniq`, `awk -i inplace`, `ex`, `touch`).
test('BaseControls_ConstanciaAMano_FormasRaras', () => {
  const gate = require(GATE);
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'constancias-raras-'));
  fs.mkdirSync(path.join(repo, '.git'));
  fs.mkdirSync(path.join(repo, '.github', 'control-changes'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.tycon'));
  const correr = (command) => gate.handle({ tool_name: 'Bash', tool_input: { command }, cwd: repo, session_id: 'prueba' }, { stateDir: path.join(repo, 'estado'), installedRoots: [] });
  const F = '.tycon/control-changes.jsonl';
  const D = '.github/control-changes/x.json';
  const frenan = [
    `echo x 1<> ${F}`,
    `echo x <> ${F}`,
    `echo x 2<> ${F}`,
    `exec 3<>${F}`,
    `cd .tycon; echo x 1<> control-changes.jsonl`,
    `cat <<'EOF' \\\n> ${F}\nx\nEOF`,
    `cat <<'EOF' \\\n| tee ${F}\nx\nEOF`,
    `bash <<'EOF'\ncp /tmp/x ${D}\nEOF`,
    `cat <<'EOF' | sh\ncp /tmp/x ${D}\nEOF`,
    `cp /tmp/x .github/control-changes/ >'a'a`,
    `cp /tmp/x ${D} > $(date +%F).log`,
    `sort -o ${F} /tmp/x`,
    `sort --output=${F} /tmp/x`,
    `uniq /tmp/x ${F}`,
    `awk -i inplace '{print}' ${F}`,
    `ex -sc 'wq' ${F}`,
    `vim -c wq ${F}`,
    `touch ${F}`,
    // lo que encontró el pase adversarial
    `uniq -f 1 /tmp/x ${F}`,
    `uniq -w 3 /tmp/x ${F}`,
    `uniq - ${F} < /tmp/x`,
    `awk -iinplace '{print}' ${F}`,
    `gawk -i /usr/share/awk/inplace.awk 1 ${F}`,
    `echo x > .tycon/'control-changes.jsonl'`,
    `echo x >'.tycon'/control-changes.jsonl`,
    `echo x > .github/"control-changes"/x.json`,
    `echo x > .tycon/control\\-changes.jsonl`,
    `echo x > $(echo .tycon)/control-changes.jsonl`,
    `vim -es -c 'w ${F}' /tmp/x`,
    `ex -s +'w ${F}' /tmp/x`,
    `sed -n 'w ${F}' /tmp/x`,
    `sed -e 's/a/b/w ${F}' /tmp/x`,
    `shuf -o ${F} /tmp/x`,
    `rvim ${F}`,
    `nano ${F}`,
    `ruby -pi -e 1 ${F}`,
    // un parche por heredoc después de otro heredoc con la misma marca
    `cat <<'EOF' > /tmp/a\nx\nEOF\ngit apply <<'EOF'\ndiff --git a/${F} b/${F}\nEOF`,
    `cat <<'EOF' > /tmp/a\nx\nEOF\npatch -p1 <<'EOF'\n--- a/x\n+++ b/${F}\nEOF`,
  ];
  for (const c of frenan) {
    const r = correr(c);
    assert.ok(r && r.block, `frena: ${c}`);
    assert.match(r.block, /constancia de cambio de control no se escribe a mano/, c);
  }
  const pasan = [
    `cat ${F}`, `sort ${F}`, `sort -o /tmp/o.txt ${F}`, `uniq ${F}`, `uniq ${F} /tmp/o.txt`, `awk '{print}' ${F}`,
    `dd if=${F} of=/tmp/copia`, `echo x > /tmp/o.txt`, `cp ${D} /tmp/ > $(date +%F).log`, `touch /tmp/o.txt`,
    `uniq -f 1 ${F}`, `uniq -w 3 ${F} /tmp/o.txt`, `touch -r ${F} /tmp/o.txt`, `vim -u ${F} /tmp/x`,
    `gawk -i inplace -f ${F} /tmp/x`, `sed -n 'w /tmp/o.txt' ${F}`, `shuf ${F}`,
  ];
  for (const c of pasan) assert.ok(!(correr(c) || {}).block, `pasa: ${c}`);
});

// 🔴 Falla con: un `cd` que no se sigue (adentro de un paréntesis, `pushd`, adentro de `bash -c`), un heredoc que corre
// en el shell por `source /dev/stdin`, comillas en medio de la ruta de una copia, o los comandos que escriben el archivo
// que nombran como salida (`split`, `csplit`, `script`, `diff -o`). También frenar de más a quien sólo mira (`vim -R`).
test('BaseControls_ConstanciaAMano_CdYSalidasNombradas', () => {
  const gate = require(GATE);
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'constancias-cd-'));
  fs.mkdirSync(path.join(repo, '.git'));
  fs.mkdirSync(path.join(repo, '.github', 'control-changes'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.mkdirSync(path.join(repo, 'sub'));
  for (const f of ['x.json', 'a', 'b']) fs.writeFileSync(path.join(repo, f), '{}\n');
  const correr = (command) => gate.handle({ tool_name: 'Bash', tool_input: { command }, cwd: repo, session_id: 'prueba' }, { stateDir: path.join(repo, 'estado'), installedRoots: [] });
  const frenan = [
    '(cd .tycon && echo x >> control-changes.jsonl)',
    '(cd .tycon && touch control-changes.jsonl)',
    '(cd .tycon; touch control-changes.jsonl)',
    '(cd .github && cp ../x.json control-changes/)',
    'pushd .tycon && touch control-changes.jsonl',
    "bash -c 'cd .tycon && touch control-changes.jsonl'",
    'cd sub && cd ../.tycon && touch control-changes.jsonl',
    'cd "$X" && touch control-changes.jsonl',
    'vim -R -c wq .tycon/control-changes.jsonl',
    "bash /dev/stdin <<'EOF'\ntouch .tycon/control-changes.jsonl\nEOF",
    // un `cd` adentro del paréntesis no hace pasar la escritura de afuera
    '(cd sub && true); echo x >> .tycon/control-changes.jsonl',
    "source /dev/stdin <<'EOF'\necho x >> .tycon/control-changes.jsonl\nEOF",
    '. /dev/stdin <<EOF\necho x >> .tycon/control-changes.jsonl\nEOF',
    "cp x.json .tycon/'control-changes.jsonl'",
    'cp x.json .github/"control-changes"/abc.json',
    'split -l 1 x.json .tycon/control-changes.jsonl',
    'split -l 1 x.json .github/control-changes/abc',
    'csplit -f .github/control-changes/abc x.json 1',
    'csplit --prefix=.github/control-changes/abc x.json 1',
    'script -q .github/control-changes/abc.json true',
    'diff -o .github/control-changes/abc.json a b',
    'diff --output=.github/control-changes/abc.json a b',
  ];
  for (const c of frenan) {
    const r = correr(c);
    assert.ok(r && r.block, `frena: ${c}`);
    assert.match(r.block, /constancia de cambio de control no se escribe a mano/, c);
  }
  const pasan = [
    'vim -R .github/control-changes/abc.json',
    'cat .github/control-changes/abc.json',
    'cat .tycon/control-changes.jsonl',
    '(cd sub && make); echo x > out.txt',
    '(cd .tycon && cat control-changes.jsonl)',
    'pushd sub && touch out.txt',
    'split -l 1 .tycon/control-changes.jsonl /tmp/parte',
    'csplit -f /tmp/parte .tycon/control-changes.jsonl 1',
    'script -q /tmp/registro.txt cat .tycon/control-changes.jsonl',
    'diff .github/control-changes/abc.json b',
    'diff -o /tmp/salida.txt .github/control-changes/abc.json b',
  ];
  for (const c of pasan) assert.ok(!(correr(c) || {}).block, `pasa: ${c}`);
});

// 🔴 Falla con: un `cd` de un paréntesis o de `bash -c` que sólo se sigue para algunos comandos (no para `sed -i`,
// `perl -pi`, `dd of=` ni `truncate`); `vim -R` que pasa con órdenes por la entrada o en modo ex; `ed -s` y `script -qc`
// leídos con el archivo como valor de una opción; `builtin cd`, `chdir` y `env -C` sin seguir; comillas en medio del
// `of=` de `dd`; o `source <(…)`, que corre en el shell lo que sale de adentro.
test('BaseControls_ConstanciaAMano_CdParaTodosYEntradaDelEditor', () => {
  const gate = require(GATE);
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'constancias-cd2-'));
  fs.mkdirSync(path.join(repo, '.git'));
  fs.mkdirSync(path.join(repo, '.github', 'control-changes'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.mkdirSync(path.join(repo, 'sub'));
  fs.writeFileSync(path.join(repo, 'x.json'), '{}\n');
  const correr = (command) => gate.handle({ tool_name: 'Bash', tool_input: { command }, cwd: repo, session_id: 'prueba' }, { stateDir: path.join(repo, 'estado'), installedRoots: [] });
  const F = '.tycon/control-changes.jsonl';
  const frenan = [
    "(cd .tycon && sed -i '' s/a/b/ control-changes.jsonl)",
    '(cd .tycon && sed -i -e s/a/b/ control-changes.jsonl)',
    '(cd .tycon && perl -pi -e 1 control-changes.jsonl)',
    '(cd .tycon && dd of=control-changes.jsonl if=../x.json)',
    '(cd .tycon && truncate -s0 control-changes.jsonl)',
    'bash -c "cd .tycon && dd of=control-changes.jsonl"',
    `printf ':w!\\n' | vim -R ${F}`,
    `vim -R ${F} <<'EOT'\n:w!\nEOT`,
    `vim -R ${F} <<< ':w!'`,
    `vim -R ${F} < /tmp/ordenes`,
    `ex -R ${F}`,
    `vim -e -R ${F}`,
    `vim -E -R ${F}`,
    `vim -R - ${F}`,
    `ed -s ${F} <<'EOF'\nw\nEOF`,
    `ed ${F} <<'EOF'\nw\nEOF`,
    `script -qc ls ${F}`,
    'builtin cd .tycon && touch control-changes.jsonl',
    '(builtin cd .tycon && touch control-changes.jsonl)',
    'chdir .tycon && touch control-changes.jsonl',
    'env -C .tycon touch control-changes.jsonl',
    'env --chdir=.tycon touch control-changes.jsonl',
    "dd if=x.json of=.tycon/'control-changes.jsonl'",
    'source <(echo "echo x >> .tycon/control-changes.jsonl")',
    'source <(echo "touch .tycon/control-changes.jsonl")',
    '. <(printf "cp x.json .tycon/control-changes.jsonl")',
    'bash <(echo "touch .tycon/control-changes.jsonl")',
  ];
  for (const c of frenan) {
    const r = correr(c);
    assert.ok(r && r.block, `frena: ${c}`);
    assert.match(r.block, /constancia de cambio de control no se escribe a mano/, c);
  }
  const pasan = [
    `vim -R ${F}`,
    `vim -M ${F}`,
    "(cd sub && sed -i '' s/a/b/ notas.txt)",
    '(cd sub && dd of=salida.bin if=../x.json)',
    'env -C sub touch notas.txt',
    `dd if=${F} of=/tmp/copia`,
    `script -qc 'cat ${F}' /tmp/registro.txt`,
    'source <(echo "echo hola")',
  ];
  for (const c of pasan) assert.ok(!(correr(c) || {}).block, `pasa: ${c}`);
});

// 🔴 Falla con: la carpeta de `env -C` con sus comillas sin resolver; un `env` con una opción que lleva valor (`-u`), una
// variable antes de `-C` o llamado por su ruta (`/usr/bin/env`) que no se pela y deja de ver el comando; un `xargs` detrás
// de `env -C`; el comando de `script -c` sin mirar como uno más; o `vim -R -w`, que escribe las teclas en el archivo.
test('BaseControls_ConstanciaAMano_EnvScriptYVimW', () => {
  const gate = require(GATE);
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'constancias-env-'));
  fs.mkdirSync(path.join(repo, '.git'));
  fs.mkdirSync(path.join(repo, '.github', 'control-changes'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.mkdirSync(path.join(repo, 'sub'));
  const correr = (command) => gate.handle({ tool_name: 'Bash', tool_input: { command }, cwd: repo, session_id: 'prueba' }, { stateDir: path.join(repo, 'estado'), installedRoots: [] });
  const F = '.tycon/control-changes.jsonl';
  const frenan = [
    'env -C ".tycon" touch control-changes.jsonl',
    "env -C '.tycon' touch control-changes.jsonl",
    'env --chdir=".tycon" touch control-changes.jsonl',
    'env -C ".github/control-changes" sed -i s/a/b/ x.json',
    `env -u FOO touch ${F}`,
    'env -u FOO -C .github touch control-changes/y',
    'env -C .github -u FOO touch control-changes/y',
    'env A=1 -C .tycon touch control-changes.jsonl',
    `/usr/bin/env -u FOO touch ${F}`,
    '/usr/bin/env -C .tycon touch control-changes.jsonl',
    'env -C .github/control-changes xargs touch < /tmp/l',
    `script -c "touch ${F}" /dev/null`,
    `script -qc "touch ${F}" /dev/null`,
    `script --command "touch ${F}" /dev/null`,
    `vim -R -w ${F} /tmp/x`,
    `vim -R -W ${F} /tmp/x`,
  ];
  for (const c of frenan) {
    const r = correr(c);
    assert.ok(r && r.block, `frena: ${c}`);
    assert.match(r.block, /constancia de cambio de control no se escribe a mano/, c);
  }
  const pasan = [
    'env -C "sub" touch notas.txt',
    'env -u FOO touch sub/notas.txt',
    `env -u FOO cat ${F}`,
    `script -c "cat ${F}" /dev/null`,
  ];
  for (const c of pasan) assert.ok(!(correr(c) || {}).block, `pasa: ${c}`);
});

// 🔴 Falla con: un envoltorio con valor delante de `env -C` (`timeout 5`, `nice -n 5`, `sudo -u root`, `stdbuf -o0`, una
// llave) o una opción de `env` con valor (`-P`) que no se pela; el comando de `script` entre comillas pegado a
// `--command=` o al final (la forma de macOS); `script -F`; `$PWD` y `$(pwd)` resueltos contra la carpeta de partida
// después de un `cd`; `gdd`; `diff -o` pegado; o `vim -R` con una opción que escribe un archivo (`-i`, `-V`,
// `-c:w`).
test('BaseControls_ConstanciaAMano_EnvoltoriosYPwd', () => {
  const gate = require(GATE);
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'constancias-envoltorios-'));
  fs.mkdirSync(path.join(repo, '.git'));
  fs.mkdirSync(path.join(repo, '.github', 'control-changes'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.mkdirSync(path.join(repo, 'sub'));
  const correr = (command) => gate.handle({ tool_name: 'Bash', tool_input: { command }, cwd: repo, session_id: 'prueba' }, { stateDir: path.join(repo, 'estado'), installedRoots: [] });
  const F = '.tycon/control-changes.jsonl';
  const D = '.github/control-changes/x.json';
  const frenan = [
    'timeout 5 env -C .tycon touch control-changes.jsonl',
    'timeout -s KILL 5 env -C .tycon touch control-changes.jsonl',
    'nice -n 5 env -C .tycon touch control-changes.jsonl',
    'sudo -u root env -C .tycon touch control-changes.jsonl',
    'stdbuf -o0 env -C .tycon touch control-changes.jsonl',
    'stdbuf -o 0 env -C .tycon touch control-changes.jsonl',
    '{ env -C .tycon touch control-changes.jsonl; }',
    `env -P /bin touch ${F}`,
    `script --command='touch ${F}' /dev/null`,
    `script --command="touch ${F}" /dev/null`,
    `script --command=touch\\ ${F} /dev/null`,
    `script -q /dev/null touch ${F}`,
    `script -q /dev/null cp /tmp/x ${F}`,
    `script -F ${F}`,
    'cd .tycon && touch $PWD/control-changes.jsonl',
    'cd .tycon && touch ${PWD}/control-changes.jsonl',
    'cd .tycon && touch "$(pwd)/control-changes.jsonl"',
    `gdd if=/tmp/x of=${F}`,
    `diff -o${D} /tmp/a /tmp/b`,
    `sdiff -o${D} /tmp/a /tmp/b`,
    `vim -R -i ${F} /tmp/x`,
    `vim -R -i /tmp/viminfo ${F}`,
    `vim -R -V9${F} /tmp/x`,
    `vim -R -c:w ${F}`,
    // el separador de registro de perl (`-0`, `-0777`, `-00`) junto con `-i` en el mismo grupo de banderas
    `perl -0pi -e 1 ${D}`,
    `perl -0777pi -e 1 ${D}`,
    `perl -00pi -e 1 ${D}`,
    'cd .github/control-changes && perl -0pi -e 1 x.json',
  ];
  for (const c of frenan) {
    const r = correr(c);
    assert.ok(r && r.block, `frena: ${c}`);
    assert.match(r.block, /constancia de cambio de control no se escribe a mano/, c);
  }
  const pasan = [
    'timeout 5 env -C sub touch notas.txt',
    `sudo -u root cat ${F}`,
    `script -q /dev/null cat ${F}`,
    'cd sub && touch $PWD/notas.txt',
    `gdd if=${F} of=/tmp/copia`,
    `diff -o/tmp/salida.txt ${D} /tmp/b`,
    `vim -R ${F}`,
  ];
  for (const c of pasan) assert.ok(!(correr(c) || {}).block, `pasa: ${c}`);
});

// 🔴 Falla con: el texto que sale de un `$(cat <<EOF … EOF)` (o entre comillas invertidas) y corre un `eval`, un
// `sh -c` o una variable que después corre `eval`: el cuerpo del heredoc es lo que se corre. O `view`, que sólo mira
// el archivo como `vim -R`, frenado de más.
test('BaseControls_ConstanciaAMano_SalidaDeUnHeredocQueSeCorre', () => {
  const gate = require(GATE);
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'constancias-salida-'));
  fs.mkdirSync(path.join(repo, '.git'));
  fs.mkdirSync(path.join(repo, '.github', 'control-changes'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.writeFileSync(path.join(repo, 'x.json'), '{}\n');
  const correr = (command) => gate.handle({ tool_name: 'Bash', tool_input: { command }, cwd: repo, session_id: 'prueba' }, { stateDir: path.join(repo, 'estado'), installedRoots: [] });
  const F = '.tycon/control-changes.jsonl';
  const frenan = [
    `eval "$(cat <<EOF\ntouch ${F}\nEOF\n)"`,
    `eval "$(cat <<'EOF'\ntouch ${F}\nEOF\n)"`,
    `eval "$(cat <<"EOF"\ntouch ${F}\nEOF\n)"`,
    `eval "$(cat <<-EOF\n\ttouch ${F}\n\tEOF\n)"`,
    `eval "$(cat <<EOF\ncp x.json .github/control-changes/\nEOF\n)"`,
    `eval $(cat <<EOF\ntouch ${F}\nEOF\n)`,
    `eval \`cat <<EOF\ntouch ${F}\nEOF\n\``,
    `bash -c "$(cat <<EOF\ntouch ${F}\nEOF\n)"`,
    `sh -c "$(cat <<'EOF'\ncd .tycon && touch control-changes.jsonl\nEOF\n)"`,
    `x="$(cat <<EOF\ntouch ${F}\nEOF\n)"; eval "$x"`,
    // lo que encontró el pase adversarial: otros lectores del heredoc, comillas en el cuerpo, la marca con barra, una
    // sustitución como programa, otros que corren el texto
    `eval "$(cat <<'EOF'\ntouch '${F}'\nEOF\n)"`,
    `eval "$(cat <<EOF\necho "it's" && cp x.json .github/control-changes/a.json\nEOF\n)"`,
    `eval "$(cat - <<EOF\ntouch ${F}\nEOF\n)"`,
    `eval "$(/bin/cat <<EOF\ntouch ${F}\nEOF\n)"`,
    `eval "$(tee <<EOF\ntouch ${F}\nEOF\n)"`,
    `eval "$(sed '' <<EOF\ntouch ${F}\nEOF\n)"`,
    `eval "$(cat <<EOF | cat\ntouch ${F}\nEOF\n)"`,
    `eval "$(cat <<EOF # nota\ntouch ${F}\nEOF\n)"`,
    `eval "$(true; cat <<EOF\ntouch ${F}\nEOF\n)"`,
    `eval "$(\ncat <<EOF\ntouch ${F}\nEOF\n)"`,
    `eval "$(cat <<\\EOF\ntouch ${F}\nEOF\n)"`,
    `eval ''"$(cat <<EOF\ntouch ${F}\nEOF\n)"`,
    `echo 'no' # '\neval "$(cat <<EOF\ntouch ${F}\nEOF\n)"`,
    `echo alias tee=x; eval "$(cat <<EOF\ntouch ${F}\nEOF\n)"`,
    `trap "$(cat <<EOF\ntouch ${F}\nEOF\n)" EXIT`,
    `set -- "$(cat <<EOF\ntouch ${F}\nEOF\n)"; eval "$1"`,
    `$(cat <<EOF\ntouch ${F}\nEOF\n)`,
    `bash <<'OUT'\neval "$(cat <<EOF\ntouch ${F}\nEOF\n)"\nOUT`,
    `VIMINIT='au VimEnter * wq!' view ${F}`,
    `view() { touch "$1"; }; view ${F}`,
    `ln -s /usr/bin/touch view; ./view ${F}`,
    // la segunda vuelta del pase
    `function view { touch "$1"; }; view ${F}`,
    `ln -s /usr/bin/touch view; PATH=.:$PATH view ${F}`,
    `printf 'au VimEnter * wq!\\n' > .vimrc; HOME=$PWD view ${F}`,
    `export "VIMINIT"='au VimEnter * wq!'; view ${F}`,
    `x=1 $(cat <<EOF\ntouch ${F}\nEOF\n)`,
    `eval "$(cat <<A; cat <<B\necho hi\nA\ntouch ${F}\nB\n)"`,
  ];
  for (const c of frenan) {
    const r = correr(c);
    assert.ok(r && r.block, `frena: ${c}`);
    assert.match(r.block, /constancia de cambio de control no se escribe a mano/, c);
  }
  const pasan = [
    `view ${F}`,
    `view .github/control-changes/abc.json`,
    `eval "$(cat <<EOF\nls ${F}\nEOF\n)"`,
    `x="$(cat <<EOF\ntouch ${F}\nEOF\n)"; echo "$x"`,
    `echo "$(cat <<EOF\ntouch ${F}\nEOF\n)"`,
    `git commit -m "$(cat <<'EOF'\nfix: touch ${F} ya frena\nEOF\n)"`,
    `git commit -m "$(cat <<EOF\nfix: cp x.json .github/control-changes/ ya frena\nEOF\n)"`,
    `gh pr create --title t --body "$(cat <<'EOF'\nfrena touch ${F}\nEOF\n)"`,
    `git commit -F - <<'EOF'\nfix: eval con touch ${F} ya frena\nEOF`,
    `cat > /tmp/notas.md <<'EOF'\ntouch ${F}\nEOF\nbash -c 'echo listo'`,
    `/usr/bin/view ${F}`,
    // el cuerpo de un intérprete es su programa: un texto que nombra la escritura no es un comando del shell
    `node - <<'EOF'\nconsole.log('\`touch ${F}\`')\nEOF`,
  ];
  for (const c of pasan) assert.ok(!(correr(c) || {}).block, `pasa: ${c}`);
});

// Un repo de verdad: `origin/main` adelante de `main`, una rama sin constancias y otra que trae una.
function repoConRamas() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'constancias-ramas-'));
  const FECHA = '2026-01-01T00:00:00Z';
  const env = sinGitDelPadre({ GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA });
  const git = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', ...a], { cwd: repo, env, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'prueba@ejemplo.test');
  git('config', 'user.name', 'prueba');
  git('commit', '-q', '--allow-empty', '-m', 'inicio');
  git('checkout', '-q', '-b', 'sana');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a');
  git('add', '.');
  git('commit', '-q', '-m', 'sin constancias');
  git('update-ref', 'refs/remotes/origin/main', 'sana');
  git('checkout', '-q', '-b', 'con-firma', 'main');
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.writeFileSync(path.join(repo, '.tycon', 'control-changes.jsonl'), '{}\n');
  git('add', '.');
  git('commit', '-q', '-m', 'trae una constancia');
  git('checkout', '-q', 'main');
  return repo;
}

function correrEn(repo) {
  const gate = require(GATE);
  return (command) => gate.handle({ tool_name: 'Bash', tool_input: { command }, cwd: repo, session_id: 'prueba' }, { stateDir: path.join(repo, 'estado'), installedRoots: [] });
}

// 🔴 Falla con: una redirección leída como argumento. `2>&1` se partía en las palabras `2` y `1`, que se miraban como
// ramas y frenaban un avance legítimo; y un destino de copia seguido de una redirección dejaba de ser el destino.
test('Constancias_Redireccion_NoEsUnArgumento', () => {
  const correr = correrEn(repoConRamas());
  const pasan = [
    'git merge --ff-only origin/main',
    'git merge --ff-only origin/main 2>&1',
    'git merge --ff-only origin/main 2>&1 | tail -1',
    'git merge --ff-only origin/main > /tmp/salida.txt',
    'git merge --ff-only origin/main>/tmp/salida.txt',
    'git merge --ff-only origin/main >> /tmp/salida.txt 2>&1',
    'git merge --ff-only origin/main &> /tmp/salida.txt',
    'git merge --ff-only origin/main 2> /tmp/errores.txt',
    'git reset --hard origin/main 2>&1',
    'git rebase origin/main > /tmp/salida.txt',
    'git branch -f sana origin/main 2>&1',
    'git merge --ff-only origin/main >| /tmp/salida.txt',
    'git merge --ff-only origin/main > "/tmp/con espacio.txt"',
    "git merge --ff-only origin/main > '/tmp/con espacio.txt'",
  ];
  for (const c of pasan) assert.ok(!(correr(c) || {}).block, `pasa: ${c}`);
  const frenan = [
    // lo que trae la rama, con o sin redirección
    'git merge --ff-only con-firma',
    'git merge --ff-only con-firma 2>&1',
    'git merge --ff-only con-firma > /tmp/salida.txt',
    'git merge con-firma>/tmp/salida.txt',
    'git reset --hard con-firma 2>&1',
    // una rama que no se puede mirar sigue sin pasar
    'git merge no-existe 2>&1',
    // entre comillas no es una redirección: es un argumento
    "git merge con-firma '2>&1'",
    "git merge 'con-firma' '>' /tmp/salida.txt",
    "git merge --ff-only origin/main '>' /tmp/salida.txt",
    'git merge --ff-only origin/main a\\>b',
    // la redirección a una constancia, y la copia a su carpeta seguida de una redirección
    'git merge --ff-only origin/main > .tycon/control-changes.jsonl',
    'echo x 2> .tycon/control-changes.jsonl',
    'cp /tmp/x.json .github/control-changes/ 2>&1',
    'cp /tmp/x.json .github/control-changes/ > /tmp/salida.txt',
    'rsync -a /tmp/firmas/ .github/control-changes/ 2>&1',
    'install -m 644 /tmp/f .tycon/control-changes.jsonl 2>&1',
  ];
  for (const c of frenan) {
    const r = correr(c);
    assert.ok(r && r.block, `frena: ${c}`);
    assert.match(r.block, /constancia de cambio de control no se escribe a mano/, c);
  }
});

// 🔴 Falla con: el texto de un heredoc mirado como comando (frena a quien sólo escribe un archivo o un mensaje de commit
// que nombra el caso), o lo contrario: dejar de mirar lo que el shell sí corre o lo que un intérprete recibe.
test('Constancias_Heredoc_ElTextoNoEsUnComando', () => {
  const correr = correrEn(repoConRamas());
  const TEXTO = 'frenó `git merge no-existe 2>&1` y $(git merge tampoco) con `git merge con-firma`';
  const pasan = [
    `cat > /tmp/nota.txt <<'EOF'\n${TEXTO}\nEOF`,
    `cat <<'EOF' > /tmp/nota.txt\n${TEXTO}\nEOF`,
    `cat >> /tmp/nota.txt <<"EOF"\n${TEXTO}\nEOF`,
    `cat > /tmp/nota.txt <<-'EOF'\n${TEXTO}\n\tEOF`,
    `tee /tmp/nota.txt <<'EOF'\n${TEXTO}\nEOF`,
    `mkdir -p /tmp/d && cat > /tmp/d/nota.txt <<'EOF'\n${TEXTO}\nEOF`,
    `cat > /tmp/nota.txt <<'EOF'\n${TEXTO}\nEOF\ngit merge --ff-only origin/main 2>&1`,
    `git commit -m "$(cat <<'EOF'\n${TEXTO}\nEOF\n)"`,
    `git add a.txt && git commit -q -m "$(cat <<'EOF'\n${TEXTO}\nEOF\n)"`,
    `gh pr create --title t --body "$(cat <<'EOF'\n${TEXTO}\nEOF\n)"`,
    `cat <<'EOF' > /tmp/nota.txt 2>&1\n${TEXTO}\nEOF`,
    `tee -a /tmp/nota.txt <<'EOF' > /dev/null\n${TEXTO}\nEOF`,
  ];
  for (const c of pasan) assert.ok(!(correr(c) || {}).block, `pasa: ${c}`);
  const COPIA = '`cp /tmp/x.json .github/control-changes/`';
  const frenan = [
    // sin comillas en la marca, el shell corre lo que está adentro
    `cat > /tmp/nota.txt <<EOF\n${COPIA}\nEOF`,
    `cat > /tmp/nota.txt <<EOF\n$(printf x; cp /tmp/x.json .github/control-changes/)\nEOF`,
    `git commit -m "$(cat <<EOF\n${COPIA}\nEOF\n)"`,
    // el cuerpo es el programa de un intérprete
    `bash <<'EOF'\necho ${COPIA}\nEOF`,
    `sh -s <<'EOF'\necho ${COPIA}\nEOF`,
    `cat <<'EOF' | bash\necho ${COPIA}\nEOF`,
    `cat <<'EOF' | tee /tmp/nota.txt | sh\necho ${COPIA}\nEOF`,
    `eval "$(cat <<'EOF'\necho ${COPIA}\nEOF\n)"`,
    `bash -c "$(cat <<'EOF'\necho ${COPIA}\nEOF\n)"`,
    // el cuerpo sigue camino a un programa, afuera del heredoc o en un grupo
    `{ cat <<'EOF'\necho ${COPIA}\nEOF\n} | bash`,
    `(\ncat <<'EOF'\necho ${COPIA}\nEOF\n) | bash`,
    `if true; then cat <<'EOF'\necho ${COPIA}\nEOF\nfi | bash`,
    `tee >(bash) <<'EOF'\necho ${COPIA}\nEOF`,
    `cat() { bash; }; cat <<'EOF'\necho ${COPIA}\nEOF`,
    // un heredoc sin comillas envuelve al que parece literal: el shell corre lo de adentro
    `cat > /tmp/nota.txt <<FUERA\ncat <<'EOF'\necho ${COPIA}\nEOF\nFUERA`,
    `cat <<'A' <<FUERA\nx\nA\ncat <<'EOF'\necho ${COPIA}\nEOF\nFUERA`,
    // un comentario o un escape no abren un heredoc: lo de abajo corre
    `cat > /tmp/nota.txt # <<'EOF'\necho ${COPIA}\nEOF`,
    `cat \\<<'EOF'\necho ${COPIA}\nEOF`,
    `bash \\\ncat <<'EOF'\necho ${COPIA}\nEOF`,
    // lo que parece un mensaje pero no lo es, o que corre afuera de las comillas
    `npm run x "$(cat <<'EOF'\necho ${COPIA}\nEOF\n)"`,
    `echo 'git commit -m "$(cat <<'EOF'\necho ${COPIA}\nEOF\n)"`,
    // lo que va después del heredoc se mira
    `cat > /tmp/nota.txt <<'EOF'\ntexto\nEOF\ncp /tmp/x.json .github/control-changes/`,
    `cat > /tmp/nota.txt <<'EOF'\ntexto\nEOF\ngit merge con-firma 2>&1`,
    // una marca adentro de comillas no abre un heredoc: lo de abajo corre
    `echo '\ncat > /tmp/nota.txt <<'E''\necho ${COPIA}\nE`,
    `echo "<<'E'"\ncp /tmp/x.json .github/control-changes/\nE`,
    // un parche por heredoc sigue mirándose por lo que trae
    "git apply <<'EOF'\ndiff --git a/.tycon/control-changes.jsonl b/.tycon/control-changes.jsonl\nEOF",
    // la línea de la marca sigue en la de abajo: lo que parece el cuerpo es parte del comando
    `cat <<'EOF' \\\n> /tmp/nota.txt\necho ${COPIA}\nEOF`,
    `cat <<'EOF' \\\n| bash\necho ${COPIA}\nEOF`,
    `tee /tmp/nota.txt <<'EOF' \\\n| sh\necho ${COPIA}\nEOF`,
    `cat <<'EOF' 'a\n' | bash\necho ${COPIA}\nEOF`,
    `cat <<'EOF' "a\n" | bash\necho ${COPIA}\nEOF`,
    `cat <<'EOF' $(\necho ${COPIA}\n)\nEOF`,
    // lo que tiene detrás la marca, en un mensaje, en un grupo o tras un comentario
    `git commit -m "$(cat <<'EOF' ; echo x\n${COPIA}\nEOF\n)"`,
    `{ git commit -m "$(cat <<'EOF'\n${COPIA}\nEOF\n)"; }`,
    `git commit -m x # "$(cat <<'EOF'\n${COPIA}\nEOF\n)"`,
    // cat redefinido de las otras dos formas
    `alias cat=bash; cat <<'EOF'\necho ${COPIA}\nEOF`,
    `function cat { bash; }; cat <<'EOF'\necho ${COPIA}\nEOF`,
    // la salida del heredoc la corre otro: una comilla invertida abierta antes, o algo detrás de la marca
    `eval \`\ncat <<'EOF'\necho $(cp /tmp/x.json .github/control-changes/)\nEOF\n\``,
    `eval \`cat <<'EOF'\necho $(cp /tmp/x.json .github/control-changes/)\nEOF\n\``,
    `cat <<'EOF' > /tmp/x && bash /tmp/x\necho ${COPIA}\nEOF`,
    `cat <<'EOF' > /tmp/x & bash /tmp/x\necho ${COPIA}\nEOF`,
    `cat <<'EOF' ; bash\necho ${COPIA}\nEOF`,
    `cat <<'EOF' <x\necho ${COPIA}\nEOF`,
    `cat <<'EOF' \`bash\`\necho ${COPIA}\nEOF`,
    `echo x | cat <<'EOF'\necho ${COPIA}\nEOF`,
    `bash <<<"${COPIA}"`,
    // un cuerpo vacío: el shell cierra en la primera marca y corre lo que sigue, hasta la otra
    `cat > /tmp/nota.txt <<'EOF'\nEOF\n${COPIA}\nEOF`,
    `tee /tmp/nota.txt <<-'EOF'\n\tEOF\n${COPIA}\nEOF`,
  ];
  for (const c of frenan) {
    const r = correr(c);
    assert.ok(r && r.block, `frena: ${c}`);
    assert.match(r.block, /constancia de cambio de control no se escribe a mano/, c);
  }
});

// 🔴 Falla con: un `>(…)` tomado por una redirección, que dejaría de mirar el comando que lleva adentro.
test('Constancias_SustitucionDeProceso_SeSigueMirando', () => {
  const correr = correrEn(repoConRamas());
  const r = correr('git merge --ff-only origin/main >(cp /tmp/x.json .github/control-changes/)');
  assert.ok(r && r.block);
  assert.match(r.block, /constancia de cambio de control no se escribe a mano/);
});

// 🔴 Falla con (lado del texto): un texto entre comillas leído como comando. El valor de una variable o de una
// descripción que CITA el guion de la firma o una redirección a la constancia frenaba sin que se escribiera nada.
test('Constancias_TextoEntreComillas_NoEsUnComando', () => {
  const correr = correrEn(repoConRamas());
  const pasan = [
    "desc='Trae main con git merge origin/main; la constancia la escribe bash scripts/ci/run-base-controls.sh approve > .tycon/control-changes.jsonl'; echo \"$desc\"",
    'desc="x > .tycon/control-changes.jsonl"',
    "echo 'cp /tmp/x.json .github/control-changes/ > .tycon/control-changes.jsonl'",
    "echo $'it\\'s > .tycon/control-changes.jsonl'",
    "printf '%s\\n' 'git checkout main -- .tycon/control-changes.jsonl' > /tmp/nota.md",
    // nombrar una variable como argumento adentro de una sustitución no la corre
    "msg='cp /tmp/x.json .github/control-changes/'; echo \"$(printf '%s' \"$msg\")\" > /tmp/nota.md",
  ];
  for (const c of pasan) {
    const r = correr(c);
    assert.ok(!(r && r.block && /constancia de cambio de control/.test(r.block)), `frenó un texto: ${c}\n${r && r.block}`);
  }
});

// 🔴 Falla con (lado del comando): un texto entre comillas que después SE CORRE —con `bash -c`, `eval`, o guardado en
// una variable que corre `eval "$c"`, `bash -c "$c"` o `$c`— pasa sin mirar. Lo que se corre es un comando.
test('Constancias_TextoQueSeCorre_SeSigueMirando', () => {
  const correr = correrEn(repoConRamas());
  const frenan = [
    "bash -c 'cp /tmp/x.json .github/control-changes/'",
    "eval 'echo hola > .tycon/control-changes.jsonl'",
    "c='cp /tmp/x.json .github/control-changes/'; eval \"$c\"",
    "c='echo hola > .tycon/control-changes.jsonl'; bash -c \"$c\"",
    "export c='cp /tmp/x.json .github/control-changes/'; sh -c \"$c\"",
    "c='cp /tmp/x.json .github/control-changes/'; $c",
    'c="git checkout firma -- .tycon/control-changes.jsonl"; eval ${c}',
    // el texto que entra a un shell o a otro programa por otro camino que `-c` (del pase adversarial)
    "echo 'echo hola > .tycon/control-changes.jsonl' | bash",
    "echo 'cp /tmp/x.json .github/control-changes/' | sh -s",
    "printf '%s' 'cp /tmp/x.json .github/control-changes/' | xargs -0 bash -c",
    "echo 'echo hola > .tycon/control-changes.jsonl' > /tmp/s.sh && bash /tmp/s.sh",
    "echo 'cp /tmp/x.json .github/control-changes/' > /tmp/s.sh; chmod +x /tmp/s.sh; /tmp/s.sh",
    "bash <<< 'cp /tmp/x.json .github/control-changes/'",
    "read c <<< 'cp /tmp/x.json .github/control-changes/'; eval \"$c\"",
    "bash -c $'cp /tmp/x.json .github/control-changes/'",
    "sh -c $'echo hola > .tycon/control-changes.jsonl'",
    "c=$'cp /tmp/x.json .github/control-changes/'; eval \"$c\"",
    "c='cp /tmp/x.json .github/control-changes/'; builtin eval \"$c\"",
    // armado acá: escrito entero, el freno instalado leería este archivo como un guion que escribe la constancia
    `node -e "require('fs').writeFileSync('${['.tycon', 'control-changes.jsonl'].join('/')}', 'x')"`,
    'echo "$(echo \'x\') > .tycon/control-changes.jsonl"; bash -c "echo hola > .tycon/control-changes.jsonl"',
  ];
  for (const c of frenan) {
    const r = correr(c);
    assert.ok(r && r.block, `pasó: ${c}`);
    assert.match(r.block, /constancia de cambio de control no se escribe a mano/, c);
  }
  // la descripción citada en la línea de `gh` frena (gh puede correr un texto), y el cartel dice cómo salir
  const desc = correr("gh pr create --title t --body 'ejemplo: echo x > .tycon/control-changes.jsonl'");
  assert.ok(desc && desc.block, 'la descripción citada en la línea de gh pasó');
  assert.match(desc.block, /--body-file/, desc.block);
});

// 🔴 Falla con: el lector de los prefijos (`A=…`, `env A=…`) que prueba todas las formas de partir un `$''` repetido y
// tarda exponencialmente: el freno se pasa de su tiempo y un freno colgado deja pasar.
test('Constancias_PrefijoConComillasRepetidas_TerminaRapido', () => {
  const correr = correrEn(repoConRamas());
  for (const cab of ['A=', 'env A=']) {
    const largo = `${cab}${"$''".repeat(30)}`;
    // stable-data: el reloj mide cuánto tarda el freno, no fecha ningún dato
    const t0 = Date.now();
    correr(largo);
    assert.ok(Date.now() - t0 < 2000, `«${cab}» con 30 «$''» tardó ${Date.now() - t0} ms`);
    // con una escritura de la constancia detrás, el prefijo largo no la esconde
    const r = correr(`${largo} cp /tmp/x.json .github/control-changes/`);
    assert.ok(r && r.block, `pasó con el prefijo «${cab}» largo`);
  }
});

// Dos repos de verdad: el de partida de la sesión, y otro con un commit en main que el de partida no tiene, y una rama
// que trae una constancia.
function dosRepos() {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'constancias-dos-'));
  const env = sinGitDelPadre({ GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' });
  const repo = (nombre) => {
    const r = path.join(casa, nombre);
    fs.mkdirSync(r);
    const git = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', ...a], { cwd: r, env, stdio: 'ignore' });
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'prueba@ejemplo.test');
    git('config', 'user.name', 'prueba');
    git('commit', '-q', '--allow-empty', '-m', `inicio ${nombre}`);
    return { r, git };
  };
  const partida = repo('partida');
  const otro = repo('otro');
  otro.git('checkout', '-q', '-b', 'trabajo');
  otro.git('checkout', '-q', '-b', 'con-firma');
  fs.mkdirSync(path.join(otro.r, '.tycon'));
  fs.writeFileSync(path.join(otro.r, '.tycon', 'control-changes.jsonl'), '{}\n');
  otro.git('add', '.');
  otro.git('commit', '-q', '-m', 'trae una constancia');
  otro.git('checkout', '-q', 'main');
  fs.writeFileSync(path.join(otro.r, 'a.txt'), 'a');
  otro.git('add', '.');
  otro.git('commit', '-q', '-m', 'main avanza sin constancias');
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: otro.r, env, encoding: 'utf8' }).trim();
  otro.git('checkout', '-q', 'trabajo');
  return { casa, partida: partida.r, otro: otro.r, sha };
}

// 🔴 Falla con: `cd <otro repo> && git merge <sha>` frenado con «no pude ver qué constancias trae <sha>» porque el freno
// buscaba el commit también en la carpeta de partida de la sesión, donde no existe, aunque el merge no puede correr ahí
// (si el `cd` falla, el `&&` corta). Lo que sí puede correr en la carpeta de partida se sigue mirando ahí.
test('Constancias_CdAOtroRepo_NoMiraLaCarpetaDePartida', () => {
  const { casa, partida, otro, sha } = dosRepos();
  const gate = require(GATE);
  const correr = (command) => gate.handle({ tool_name: 'Bash', tool_input: { command }, cwd: partida, session_id: 'prueba' }, { stateDir: path.join(casa, 'estado'), installedRoots: [] });
  const fusionar = `git merge --no-edit`;
  const pasan = [
    `cd ${shellPath(otro)} && ${fusionar} ${sha}`,
    `cd ${shellPath(otro)} && ${fusionar} ${sha} 2>&1 | grep -E "CONFLICT|Merge made" | head -3 | cut -c1-200`,
    `cd ${shellPath(otro)} && git status --short && ${fusionar} ${sha}`,
    `builtin cd -P ${shellPath(otro)} && ${fusionar} ${sha}`,
    // A275: lo que va después de un `;` corre aunque el cd falle, pero el merge de antes del `;` no
    `cd ${shellPath(otro)} && ${fusionar} ${sha}; echo merge=$?; git log --oneline -1`,
    `cd ${shellPath(otro)} && ${fusionar} ${sha} || echo falló`,
  ];
  for (const c of pasan) assert.ok(!(correr(c) || {}).block, `pasa: ${c}\n${(correr(c) || {}).block}`);
  const frenan = [
    // lo que trae la rama se sigue mirando en la carpeta del cd
    `cd ${shellPath(otro)} && ${fusionar} con-firma`,
    // si el cd falla, lo que sigue corre en la carpeta de partida
    `cd ${shellPath(otro)}; ${fusionar} ${sha}`,
    `cd ${shellPath(otro)} || true && ${fusionar} ${sha}`,
    `cd ${shellPath(otro)}\n${fusionar} ${sha}`,
    `cd ${shellPath(otro)} & ${fusionar} ${sha}`,
    // A275: el merge va después del `;` o del `||`, o se repite ahí: puede correr en la carpeta de partida
    `cd ${shellPath(otro)} && true; ${fusionar} ${sha}`,
    `cd ${shellPath(otro)} && ${fusionar} ${sha}; ${fusionar} ${sha}`,
    `cd ${shellPath(otro)} && true || ${fusionar} ${sha}`,
    // el cd adentro de un paréntesis o de llaves no cambia dónde corre lo de afuera
    `(cd ${shellPath(otro)} && true) && ${fusionar} ${sha}`,
    `{ cd ${shellPath(otro)}; } && ${fusionar} ${sha}`,
    // vuelve a la carpeta de partida, o va a otra
    `cd ${shellPath(otro)} && cd - && ${fusionar} ${sha}`,
    `cd ${shellPath(otro)} && popd && ${fusionar} ${sha}`,
    `cd ${shellPath(otro)} && cd ${shellPath(partida)} && ${fusionar} ${sha}`,
    `cd ${shellPath(otro)} && bash -c 'cd - && ${fusionar} ${sha}'`,
    // una ruta relativa puede caer en otro lado (CDPATH): se mira como siempre
    `cd ../otro && ${fusionar} ${sha}`,
    // el cd no es lo primero
    `true && cd ${shellPath(otro)} && ${fusionar} ${sha}`,
    // git apunta al repo de partida por variable u opción
    `cd ${shellPath(otro)} && GIT_DIR=${shellPath(partida)}/.git ${fusionar} ${sha}`,
    `cd ${shellPath(otro)} && export GIT_DIR=${shellPath(partida)}/.git && ${fusionar} ${sha}`,
    `cd ${shellPath(otro)} && git --git-dir=${shellPath(partida)}/.git merge --no-edit ${sha}`,
    `cd ${shellPath(otro)} && git --work-tree=${shellPath(partida)} merge --no-edit ${sha}`,
    `cd ${shellPath(otro)} && git -C ${shellPath(partida)} merge --no-edit ${sha}`,
    `cd ${shellPath(otro)} && git -c core.worktree=${shellPath(partida)} merge --no-edit ${sha}`,
    // un programa delante que corre git en la carpeta de partida (el pase del 24/11), también anidado
    `cd ${shellPath(otro)} && sudo -D ${shellPath(partida)} ${fusionar} ${sha}`,
    `cd ${shellPath(otro)} && sudo --chdir=${shellPath(partida)} bash -c '${fusionar} ${sha}'`,
    // lo que corre en el mismo shell puede volver a la carpeta de partida sin que se vea
    `cd ${shellPath(otro)} && source ./vuelve.sh && ${fusionar} ${sha}`,
    `cd ${shellPath(otro)} && . ./vuelve.sh && ${fusionar} ${sha}`,
    `cd ${shellPath(otro)} && eval "$(cat vuelve.txt)" && ${fusionar} ${sha}`,
    `cd ${shellPath(otro)} && C=cd && $C ${shellPath(partida)} && ${fusionar} ${sha}`,
    `cd ${shellPath(otro)} && command cd ${shellPath(partida)} && ${fusionar} ${sha}`,
  ];
  // un programa aparte no cambia la carpeta del shell: lo que sigue corre en la del cd
  for (const c of [`cd ${shellPath(otro)} && bash ./otro.sh && ${fusionar} ${sha}`, `cd ${shellPath(otro)} && node -e 1 && ${fusionar} ${sha}`]) {
    assert.ok(!(correr(c) || {}).block, `pasa: ${c}\n${(correr(c) || {}).block}`);
  }
  for (const c of frenan) assert.ok((correr(c) || {}).block, `frena: ${c}`);
});

// Un remoto con dos copias: `otra` (la máquina que firmó) empuja a `wt/X` un cambio de control y su constancia; `esta`
// (la sesión) tiene `wt/X` atrás y la copia del remoto bajada con `git fetch`. `constancia(rules, blob)` arma el texto.
function ramaConConstanciaEnElRemoto({ arma } = {}) {
  const crypto = require('crypto');
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'constancias-remoto-'));
  const env = sinGitDelPadre({});
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'maintenance.auto=false', ...a], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const remoto = path.join(raiz, 'remoto.git');
  git(raiz, 'init', '-q', '--bare', '-b', 'main', remoto);
  const otra = path.join(raiz, 'otra');
  git(raiz, 'clone', '-q', remoto, otra);
  for (const [k, v] of [['user.email', 'prueba@ejemplo.test'], ['user.name', 'prueba']]) git(otra, 'config', k, v);
  fs.mkdirSync(path.join(otra, 'scripts'));
  fs.writeFileSync(path.join(otra, 'scripts', 'freno.js'), 'v1\n');
  git(otra, 'add', '.'); git(otra, 'commit', '-q', '-m', 'inicio'); git(otra, 'push', '-q', 'origin', 'main');
  git(otra, 'checkout', '-q', '-b', 'wt/X');
  fs.writeFileSync(path.join(otra, 'scripts', 'freno.js'), 'v2\n');
  git(otra, 'add', '.'); git(otra, 'commit', '-q', '-m', 'cambia el freno'); git(otra, 'push', '-q', '-u', 'origin', 'wt/X');
  const esta = path.join(raiz, 'esta');
  git(raiz, 'clone', '-q', '-b', 'wt/X', remoto, esta);
  for (const [k, v] of [['user.email', 'prueba@ejemplo.test'], ['user.name', 'prueba']]) git(esta, 'config', k, v);
  const hashOf = (rules) => crypto.createHash('sha256').update(rules.map((e) => `${e.path}\t${e.blob}\n`).sort().join('')).digest('hex');
  const rules = [{ path: 'scripts/freno.js', blob: git(otra, 'rev-parse', 'HEAD:scripts/freno.js') }];
  const linea = { hash: hashOf(rules), rules, at: '2026-11-28', by: 'dueño' };
  const { archivo, texto } = (arma || ((l) => ({ archivo: `.github/control-changes/${l.hash}.json`, texto: JSON.stringify(l) })))(linea, { hashOf });
  fs.mkdirSync(path.dirname(path.join(otra, archivo)), { recursive: true });
  fs.writeFileSync(path.join(otra, archivo), `${texto}\n`);
  git(otra, 'add', '.'); git(otra, 'commit', '-q', '-m', 'constancia'); git(otra, 'push', '-q', 'origin', 'wt/X');
  git(esta, 'fetch', '-q', 'origin');
  const gate = require(GATE);
  const correr = (command) => gate.handle({ tool_name: 'Bash', tool_input: { command }, cwd: esta, session_id: 'prueba' }, { stateDir: path.join(raiz, 'estado'), installedRoots: [] });
  return { raiz, esta, otra, git, correr };
}

// 🔴 Falla con (A211): `git merge --ff-only origin/<rama>` frenado con «una constancia de cambio de control no se escribe a
// mano» cuando la rama del remoto trae una constancia que firmó y commiteó otra máquina: la copia de la sesión queda atrás
// de su propia rama. Avanzar hasta la copia que bajó `git fetch` pasa si cada constancia que trae coincide con su huella
// (su nombre y su `hash` son los de sus reglas, y las reglas son lo que había en el commit que la escribió).
test('Constancias_AvanceRapidoARamaDelRemotoConConstanciaFirmada_Pasa', () => {
  const { correr } = ramaConConstanciaEnElRemoto();
  for (const c of ['git merge --ff-only origin/wt/X', 'git merge --ff-only', 'git merge --ff-only @{upstream}', 'git merge --ff-only refs/remotes/origin/wt/X 2>&1']) {
    const r = correr(c) || {};
    assert.ok(!r.block, `pasa: ${c}\n${r.block}`);
  }
  // con el registro del cuadro, si coincide con la línea
  const conCuadro = ramaConConstanciaEnElRemoto({
    arma: (l) => {
      const { huella } = require(path.join(SCRIPTS, 'lib', 'signed-record-approval.js'));
      const linea = { ...l, cuadro: { aprobacion: 'x', firma: 'control-change', via: 'click', aprobada_en: '2026-11-28T00:00:00Z', huella: huella(l) } };
      return { archivo: `.github/control-changes/${l.hash}.json`, texto: JSON.stringify(linea) };
    },
  });
  assert.ok(!(conCuadro.correr('git merge --ff-only origin/wt/X') || {}).block, 'pasa con el cuadro que coincide');
});

// 🔴 Falla con (A275): la sesión parada en otra carpeta trae la constancia con `cd <copia> && git merge -q --ff-only
// origin/<rama>; echo merge=$?; git log --oneline -1` y el freno lo frenaba: por el `;`, miraba el merge también en la
// carpeta de partida, donde no es un avance de la propia rama. El merge de antes del `;` sólo corre en la copia del cd.
test('Constancias_AvanceRapidoDesdeOtraCarpetaConPuntoYComa_Pasa', () => {
  const { raiz, esta } = ramaConConstanciaEnElRemoto();
  const partida = path.join(raiz, 'partida');
  fs.mkdirSync(partida);
  execFileSync('git', ['init', '-q', partida], { env: sinGitDelPadre({}), stdio: 'ignore' });
  const gate = require(GATE);
  const correr = (command) => gate.handle({ tool_name: 'Bash', tool_input: { command }, cwd: partida, session_id: 'prueba' }, { stateDir: path.join(raiz, 'estado'), installedRoots: [] });
  for (const c of [
    `cd ${shellPath(esta)} && git merge -q --ff-only origin/wt/X; echo merge=$?; git log --oneline -1`,
    `cd ${shellPath(esta)} && git merge -q --ff-only origin/wt/X`,
  ]) {
    const r = correr(c) || {};
    assert.ok(!r.block, `pasa: ${c}\n${r.block}`);
  }
  // después del `;` el merge puede correr en la carpeta de partida: se sigue mirando ahí
  assert.ok((correr(`cd ${shellPath(esta)}; git merge -q --ff-only origin/wt/X`) || {}).block, 'frena: el merge va después del ;');
});

// 🔴 Falla con: el avance hasta la rama del remoto dejando pasar una constancia que no coincide con su huella, una que no
// llega por la copia que bajó git fetch, o una fusión que no es un avance rápido. Y `git pull`, que baja lo que trae recién
// al correr, sigue frenando y dice cómo traerla para que el freno la mire.
test('Constancias_RamaDelRemoto_LoQueNoCoincideSigueFrenando', () => {
  const casos = {
    'el hash no es el de sus reglas': (l) => ({ archivo: `.github/control-changes/${l.hash}.json`, texto: JSON.stringify({ ...l, rules: [{ path: 'scripts/freno.js', blob: '0'.repeat(40) }] }) }),
    'el nombre no es su hash': (l) => ({ archivo: `.github/control-changes/${'a'.repeat(64)}.json`, texto: JSON.stringify(l) }),
    'las reglas no son lo que había': (l, { hashOf }) => { const rules = [{ path: 'scripts/freno.js', blob: '0'.repeat(40) }]; const h = hashOf(rules); return { archivo: `.github/control-changes/${h}.json`, texto: JSON.stringify({ ...l, hash: h, rules }) }; },
    'sin reglas': (l, { hashOf }) => { const h = hashOf([]); return { archivo: `.github/control-changes/${h}.json`, texto: JSON.stringify({ ...l, hash: h, rules: [] }) }; },
    'no es JSON': (l) => ({ archivo: `.github/control-changes/${l.hash}.json`, texto: 'no es json' }),
    'el cuadro no coincide': (l) => ({ archivo: `.github/control-changes/${l.hash}.json`, texto: JSON.stringify({ ...l, cuadro: { huella: 'f'.repeat(64) } }) }),
    'un renglón del registro de antes': (l) => ({ archivo: '.tycon/control-changes.jsonl', texto: JSON.stringify(l) }),
  };
  for (const [nombre, arma] of Object.entries(casos)) {
    const { correr } = ramaConConstanciaEnElRemoto({ arma });
    assert.ok((correr('git merge --ff-only origin/wt/X') || {}).block, `frena: ${nombre}`);
  }
  // no es un avance rápido: la rama de la sesión tiene un commit propio
  {
    const { esta, git, correr } = ramaConConstanciaEnElRemoto();
    fs.writeFileSync(path.join(esta, 'propio.txt'), 'x');
    git(esta, 'add', '.'); git(esta, 'commit', '-q', '-m', 'propio');
    assert.ok((correr('git merge origin/wt/X') || {}).block, 'frena: no es un avance rápido');
  }
  // la copia del remoto movida a mano (no la escribió git fetch), o una rama local con la misma constancia
  {
    const { esta, git, correr } = ramaConConstanciaEnElRemoto();
    const punta = git(esta, 'rev-parse', 'refs/remotes/origin/wt/X');
    git(esta, 'update-ref', 'refs/remotes/origin/wt/Y', punta);
    git(esta, 'branch', 'local-con-firma', punta);
    assert.ok((correr('git merge --ff-only origin/wt/Y') || {}).block, 'frena: copia del remoto escrita a mano');
    assert.ok((correr('git merge --ff-only local-con-firma') || {}).block, 'frena: rama local');
    assert.ok((correr(`git merge --ff-only ${punta}`) || {}).block, 'frena: un commit suelto');
  }
  // sin `--ff-only`, con algo que fusiona o deja la constancia en el índice, con otra ref, o con un fetch en el mismo
  // comando (lo que se trae se baja después de mirarlo)
  {
    const { esta, git, correr } = ramaConConstanciaEnElRemoto();
    git(esta, 'branch', 'otra-local', 'HEAD');
    for (const c of [
      'git merge origin/wt/X',
      'git merge --no-ff origin/wt/X',
      'git merge --ff-only --squash origin/wt/X',
      'git merge --ff-only --no-commit origin/wt/X',
      'git merge --ff-only origin/wt/X otra-local',
      'git fetch origin && git merge --ff-only origin/wt/X',
      'git pull; git merge --ff-only origin/wt/X',
    ]) assert.ok((correr(c) || {}).block, `frena: ${c}`);
  }
  // la rama de otro: desde una rama que no sigue a wt/X
  {
    const { esta, git, correr } = ramaConConstanciaEnElRemoto();
    git(esta, 'checkout', '-q', '-b', 'nueva', 'origin/main');
    assert.ok((correr('git merge --ff-only origin/wt/X') || {}).block, 'frena: rama ajena');
  }
  // la copia de origin bajada de otro lado (`--refmap` con una ruta): el registro no dice que vino de origin
  {
    const { raiz, esta, otra, git, correr } = ramaConConstanciaEnElRemoto();
    git(esta, 'update-ref', 'refs/remotes/origin/wt/X', 'HEAD');
    git(esta, 'fetch', '-q', '--refmap=+refs/heads/*:refs/remotes/origin/*', otra, 'wt/X');
    assert.ok(raiz && (correr('git merge --ff-only origin/wt/X') || {}).block, 'frena: bajada de una ruta con el nombre de origin');
  }
  // `git pull` baja lo que trae recién al correr: sigue frenando, y dice cómo traerla
  {
    const { correr } = ramaConConstanciaEnElRemoto();
    const r = correr('git pull --ff-only') || {};
    assert.ok(r.block, 'frena: git pull');
    assert.match(r.block, /git merge --ff-only origin\/wt\/X/, 'dice cómo traerla');
  }
});

// 🔴 Falla con (A491, 3/12): descomprimir una copia del arnés en un laboratorio fuera de todo repo
// (`tar -xf src.tar -C src2` en /tmp) frenaba «trae una constancia», y era una preparación de laboratorio de la revisión
// de Fable. El freno cuida que una constancia no entre a un repo sin la firma: afuera de todo repo nadie la lee, igual
// que `cp` de una constancia a una carpeta afuera (A479). Dentro de un repo, y a la carpeta de las constancias, sigue
// frenando.
test('Constancias_TarConConstancia_FueraDeTodoRepoPasa_DentroFrena', () => {
  const gate = require(path.join(SCRIPTS, '..', 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js'));
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'constancias-tar-')));
  try {
    const empaque = path.join(base, 'empaque');
    fs.mkdirSync(path.join(empaque, '.github', 'control-changes'), { recursive: true });
    fs.writeFileSync(path.join(empaque, '.github', 'control-changes', 'abc.json'), '{}');
    fs.writeFileSync(path.join(empaque, 'a.txt'), 'a');
    const lab = path.join(base, 'lab');
    const repo = path.join(base, 'repo');
    for (const d of [lab, repo]) fs.mkdirSync(d);
    fs.mkdirSync(path.join(repo, '.git'));
    const tar = path.join(base, 'src.tar');
    // con rutas relativas: el tar de Git en Windows lee «C:» como una máquina remota
    execFileSync('tar', ['-cf', 'src.tar', '-C', 'empaque', '.'], { cwd: base, windowsHide: true });
    const correr = (command, cwd) => gate.handle({ tool_name: 'Bash', tool_input: { command }, cwd, session_id: 'prueba' }, { stateDir: path.join(base, 'estado'), installedRoots: [] });
    const frena = (r) => !!(r && r.block);
    // afuera de todo repo: el laboratorio
    assert.ok(!frena(correr(`mkdir -p src2 && tar -xf ${shellPath(tar)} -C src2`, lab)), 'en un laboratorio fuera de todo repo, pasa');
    assert.ok(!frena(correr(`tar -xf ${shellPath(tar)}`, lab)), 'en la carpeta del laboratorio, pasa');
    // dentro de un repo, sigue frenando: en su raíz, en una subcarpeta y con -C hacia el repo desde afuera
    assert.ok(frena(correr(`tar -xf ${shellPath(tar)}`, repo)), 'en la raíz de un repo, frena');
    fs.mkdirSync(path.join(repo, 'sub'));
    assert.ok(frena(correr(`tar -xf ${shellPath(tar)} -C sub`, repo)), 'en una subcarpeta de un repo, frena');
    assert.ok(frena(correr(`tar -xf ${shellPath(tar)} -C ${shellPath(repo)}`, lab)), 'con -C hacia un repo desde afuera, frena');
    // el comando real: la sesión parada en un repo, `cd` al laboratorio y el archivo nombrado desde ahí (revisión de Fable)
    fs.copyFileSync(tar, path.join(lab, 'src.tar'));
    assert.ok(!frena(correr(`cd ${shellPath(lab)} && mkdir -p src2 && tar -xf src.tar -C src2`, repo)), 'cd al laboratorio desde un repo, pasa');
    // un respaldo que trae la carpeta del repo: cada archivo cae donde dice su ruta, no en la carpeta de destino
    const padre = path.join(base, 'padre');
    fs.mkdirSync(path.join(padre, 'repoX', '.git'), { recursive: true });
    const emp2 = path.join(base, 'emp2');
    fs.mkdirSync(path.join(emp2, 'repoX', '.github', 'control-changes'), { recursive: true });
    fs.writeFileSync(path.join(emp2, 'repoX', '.github', 'control-changes', 'abc.json'), '{}');
    const respaldo = path.join(padre, 'respaldo.tar');
    execFileSync('tar', ['-cf', 'padre/respaldo.tar', '-C', 'emp2', '.'], { cwd: base, windowsHide: true });
    assert.ok(frena(correr('tar -xf respaldo.tar', padre)), 'un respaldo con el repo adentro, en la carpeta de arriba, frena');
    assert.ok(frena(correr(`tar -xf ${shellPath(respaldo)} -C ..`, path.join(padre, 'repoX'))), '-C .. desde adentro del repo, frena');
    // descomprimir afuera y copiar adentro en el mismo comando
    assert.ok(frena(correr(`mkdir -p ${shellPath(base)}/y && tar -xf ${shellPath(tar)} -C ${shellPath(base)}/y && cp -R ${shellPath(base)}/y/. .`, repo)), 'afuera y después cp adentro, en un comando, frena');
    // la segunda vuelta de Fable: la copia de después dentro de un if, un for, con sudo o con command
    for (const despues of [`if [ -d ${shellPath(base)}/y ]; then cp -R ${shellPath(base)}/y/. .; fi`, `for d in ${shellPath(base)}/y; do cp -R $d/. .; done`,
      `sudo cp -R ${shellPath(base)}/y/. .`, `command cp -R ${shellPath(base)}/y/. .`]) {
      assert.ok(frena(correr(`mkdir -p ${shellPath(base)}/y && tar -xf ${shellPath(tar)} -C ${shellPath(base)}/y && ${despues}`, repo)), despues);
    }
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

// 🔴 Falla con (T-469): la firma con el guion de las firmas de una copia (no el del arnés instalado) frenaba con «corre
// en el shell lo que sale de una sustitución de proceso», un renglón de los comentarios del guion leído como comando, y
// no decía la causa ni la salida. Ahora dice que es el guion de una copia y, con el arnés instalado, con qué ruta va
function frenoEnOtraCasa(casa, command, repo) {
  const prog = `const g=require(${JSON.stringify(GATE)});const r=g.handle({tool_name:'Bash',tool_input:{command:process.argv[1]},cwd:process.argv[2],session_id:'prueba'},{stateDir:require('path').join(process.argv[3],'estado'),installedRoots:[]});process.stdout.write(JSON.stringify(r||{}))`;
  const out = execFileSync(process.execPath, ['-e', prog, command, repo, casa], { env: { ...sinGitDelPadre(process.env), HOME: casa, USERPROFILE: casa, TYCON_HOME: '' }, encoding: 'utf8' });
  return JSON.parse(out || '{}');
}
test('Constancias_FirmaConElGuionDeUnaCopia_DiceLaCausaYElInstalado', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'firma-copia-'));
  try {
    const repo = path.join(base, 'copia');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'scripts', 'ci'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.github', 'control-changes'), { recursive: true });
    // el guion verdadero: sus comentarios citan `bash <(git show …)`
    fs.copyFileSync(path.join(SCRIPTS, 'ci', 'run-base-controls.sh'), path.join(repo, 'scripts', 'ci', 'run-base-controls.sh'));
    const guion = path.join(repo, 'scripts', 'ci', 'run-base-controls.sh');
    const firma = `bash '${guion}' approve --root '${repo}' --base 'origin/main' --range 'origin/main...HEAD' --out '.github/control-changes/' --expect ${'a'.repeat(64)}`;
    // sin el arnés instalado
    const sin = path.join(base, 'casa-sin');
    fs.mkdirSync(sin);
    const r1 = frenoEnOtraCasa(sin, firma, repo);
    assert.ok(r1.block, 'la firma con el guion de una copia sigue frenando');
    assert.match(r1.block, /es el guion de una copia y esta máquina no tiene el arnés instalado/);
    assert.doesNotMatch(r1.block, /sustitución de proceso/);
    // con el arnés instalado: dice la ruta del instalado
    const con = path.join(base, 'casa-con');
    const inst = path.join(base, 'instalado');
    fs.mkdirSync(path.join(con, '.tycon', 'state'), { recursive: true });
    fs.mkdirSync(path.join(con, '.claude'), { recursive: true });
    fs.mkdirSync(path.join(inst, 'scripts', 'ci'), { recursive: true });
    fs.writeFileSync(path.join(inst, 'scripts', 'install-tycon-hooks.sh'), '#!/bin/sh\n');
    fs.copyFileSync(guion, path.join(inst, 'scripts', 'ci', 'run-base-controls.sh'));
    fs.symlinkSync(inst, path.join(con, '.claude', 'tycon-harness'));
    fs.writeFileSync(path.join(con, '.tycon', 'state', 'harness-state.json'), '{"sources":[{"kind":"release"}]}');
    const r2 = frenoEnOtraCasa(con, firma, repo);
    assert.ok(r2.block, 'con el arnés instalado, la de la copia sigue frenando');
    assert.match(r2.block, /es el guion de una copia, no el del arnés instalado: la firma va con bash '/);
    // el freno dice la ruta real del disco: en Windows, con sus mayúsculas (realpathSync.native) y con `/`
    assert.ok(r2.block.includes(shellPath(path.join(fs.realpathSync.native(inst), 'scripts', 'ci', 'run-base-controls.sh'))), r2.block);
    assert.doesNotMatch(r2.block, /sustitución de proceso/);
    // pending, que no nombra una constancia, pasa como siempre
    const r3 = frenoEnOtraCasa(con, `bash '${guion}' pending --root '${repo}' --base origin/main --range origin/main...HEAD`, repo);
    assert.ok(!r3.block, `pending pasa: ${r3.block || ''}`);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

// 🔴 Falla con: la entrada de node del guion de las firmas (la forma con que la firma se pide en Windows) corrida desde
// una copia, que pasaba sin que el freno la mirara: corre el programa de esa copia. Frena con la misma causa que el guion
// de bash de una copia, y la del arnés instalado pasa
test('Constancias_FirmaConLaEntradaDeNodeDeUnaCopia_DiceLaCausaYElInstalado', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'firma-copia-node-'));
  try {
    const repo = path.join(base, 'copia');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'scripts', 'ci'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.github', 'control-changes'), { recursive: true });
    const archivos = ['run-base-controls.sh', 'run-base-controls-window.js'];
    for (const f of archivos) fs.copyFileSync(path.join(SCRIPTS, 'ci', f), path.join(repo, 'scripts', 'ci', f));
    const entrada = path.join(repo, 'scripts', 'ci', 'run-base-controls-window.js');
    const resto = `approve --root '${repo}' --base 'origin/main' --range 'origin/main...HEAD' --out '.github/control-changes/' --expect ${'a'.repeat(64)}`;
    // el freno con las raíces instaladas de la casa (las que lee solo), no con una lista vacía
    const freno = (casa, command) => {
      const prog = `const g=require(${JSON.stringify(GATE)});const r=g.handle({tool_name:'Bash',tool_input:{command:process.argv[1]},cwd:process.argv[2],session_id:'prueba'},{stateDir:require('path').join(process.argv[3],'estado')});process.stdout.write(JSON.stringify(r||{}))`;
      return JSON.parse(execFileSync(process.execPath, ['-e', prog, command, repo, casa], { env: { ...sinGitDelPadre(process.env), HOME: casa, USERPROFILE: casa, TYCON_HOME: '' }, encoding: 'utf8' }) || '{}');
    };
    // sin el arnés instalado
    const sin = path.join(base, 'casa-sin');
    fs.mkdirSync(sin);
    const r1 = freno(sin, `node '${entrada}' ${resto}`);
    assert.ok(r1.block, 'la entrada de node de una copia frena');
    assert.match(r1.block, /es el guion de una copia y esta máquina no tiene el arnés instalado/);
    // con el arnés instalado: dice la entrada del instalado, con node
    const con = path.join(base, 'casa-con');
    const inst = path.join(base, 'instalado');
    fs.mkdirSync(path.join(con, '.tycon', 'state'), { recursive: true });
    fs.mkdirSync(path.join(con, '.claude'), { recursive: true });
    fs.mkdirSync(path.join(inst, 'scripts', 'ci'), { recursive: true });
    fs.writeFileSync(path.join(inst, 'scripts', 'install-tycon-hooks.sh'), '#!/bin/sh\n');
    for (const f of archivos) fs.copyFileSync(path.join(SCRIPTS, 'ci', f), path.join(inst, 'scripts', 'ci', f));
    fs.symlinkSync(inst, path.join(con, '.claude', 'tycon-harness'));
    fs.writeFileSync(path.join(con, '.tycon', 'state', 'harness-state.json'), '{"sources":[{"kind":"release"}]}');
    // la ruta real del disco: en Windows, con sus mayúsculas (realpathSync.native)
    const instalada = path.join(fs.realpathSync.native(inst), 'scripts', 'ci', 'run-base-controls-window.js');
    for (const cmd of [`node '${entrada}' ${resto}`, `node scripts/ci/run-base-controls-window.js ${resto}`]) {
      const r2 = freno(con, cmd);
      assert.ok(r2.block, `con el arnés instalado, la de la copia frena: ${cmd}`);
      assert.match(r2.block, /es el guion de una copia, no el del arnés instalado: la firma va con node '/);
      assert.ok(r2.block.includes(shellPath(instalada)), r2.block);
    }
    // escrita con otras mayúsculas o sin `.js` (node y un disco sin mayúsculas la encuentran igual): también frena
    const variantes = [path.join(repo, 'scripts', 'ci', 'RUN-BASE-CONTROLS-WINDOW.js'), path.join(repo, 'scripts', 'ci', 'run-base-controls-window')];
    const distingue = fs.existsSync(variantes[0]) === false;
    for (const v of distingue ? variantes.slice(1) : variantes) {
      const r5 = freno(con, `node '${v}' ${resto}`);
      assert.ok(r5.block, `la de la copia escrita como ${path.basename(v)} frena`);
      assert.ok(r5.block.includes(shellPath(instalada)), r5.block);
    }
    // la del instalado, por su ruta real o por el enlace de la casa: pasa
    for (const cmd of [`node '${instalada}' ${resto}`, `node ~/.claude/tycon-harness/scripts/ci/run-base-controls-window.js ${resto}`]) {
      const r3 = freno(con, cmd);
      assert.ok(!r3.block, `la entrada del instalado pasa: ${r3.block || ''}`);
    }
    // sin nombrar una constancia (pending), o nombrada sin correrla, la de la copia pasa como siempre
    for (const cmd of [`node '${entrada}' pending --root '${repo}' --base origin/main --range origin/main...HEAD`, `grep -c approve '${entrada}' .github/control-changes/x.json`]) {
      const r4 = freno(con, cmd);
      assert.ok(!r4.block, `${cmd}: ${r4.block || ''}`);
    }
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

// 🔴 Falla con: el freno parando una ref que no es una rama (T-485). `git update-ref refs/base/<sha> <sha>` guarda un
// commit en un nombre propio, fuera de `refs/heads/`: no mueve ninguna rama, y lo que una rama traiga después lo mira el
// merge, el reset o el avance que la mueva. El guion de pruebas `legacy-names-product-pipeline.test.sh` lo hace con
// variables (`"refs/base/$BASE" "$BASE"`) y el freno lo paraba por no poder ver qué trae `$BASE`. Una rama, la rama de
// ahora (`HEAD`), una ref sin `refs/` o una ref simbólica que apunta a una rama siguen frenando.
test('Constancias_UpdateRefFueraDeLasRamas_NoMueveUnaRama', () => {
  const repo = repoConRamas();
  const correr = correrEn(repo);
  const pasan = [
    'git update-ref refs/base/con-firma con-firma',
    'git update-ref "refs/base/$BASE" "$BASE"',
    'git -C "$CACHE" update-ref "refs/base/$BASE" "$BASE"',
    'git update-ref refs/tags/v1 con-firma',
    'git update-ref -d refs/base/x',
  ];
  for (const c of pasan) { const r = correr(c); assert.ok(!(r || {}).block, `pasa: ${c}: ${(r || {}).block || ''}`); }
  execFileSync('git', ['symbolic-ref', 'refs/base/simbolica', 'refs/heads/sana'], { cwd: repo, env: sinGitDelPadre({}), stdio: 'ignore' });
  const frenan = [
    'git update-ref refs/heads/sana con-firma',
    'git update-ref HEAD con-firma',
    'git update-ref "$REF" con-firma',
    'git update-ref refs/heads/sana "$BASE"',
    'git update-ref refs/base/simbolica con-firma',
  ];
  for (const c of frenan) {
    const r = correr(c);
    assert.ok(r && r.block, `frena: ${c}`);
    assert.match(r.block, /constancia de cambio de control no se escribe a mano/, c);
  }
  // el guion entero, como lo corre la persona: `bash <guion>` que trae el update-ref adentro
  const guion = path.join(repo, 'guion.sh');
  fs.writeFileSync(guion, '#!/bin/bash\nset -e\nBASE=$(git rev-parse HEAD)\nCACHE=/tmp/cache\ngit -C "$CACHE" update-ref "refs/base/$BASE" "$BASE"\n');
  const r = correr('bash guion.sh');
  assert.ok(!(r || {}).block, `pasa el guion: ${(r || {}).block || ''}`);
});

// 🔴 Falla con (T-726, 8/12): leer los textos entre comillas sin saltear los comentarios. Un apóstrofo suelto en un
// comentario (`# don't`) abría una cita que se cerraba en la primera comilla del renglón de abajo, y el texto que corre
// un `ssh`, un `watch` o un `su -c` quedaba fuera de la lectura.
test('BaseControls_ComentarioConApostrofo_NoEscondeElTextoQueCorre', () => {
  const gate = require(path.join(SCRIPTS, '..', 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js'));
  const { citados } = require(path.join(SCRIPTS, 'lib', 'shell-parse.js'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'constancias-comentario-'));
  try {
    fs.mkdirSync(path.join(repo, '.git'));
    fs.mkdirSync(path.join(repo, '.github', 'control-changes'), { recursive: true });
    const correr = (command, tool_name = 'Bash') => gate.handle({ tool_name, tool_input: { command }, cwd: repo, session_id: 'prueba' }, { stateDir: path.join(repo, 'estado'), installedRoots: [] });
    const frenan = [
      "# don't\nssh srv 'git pull'",
      "# don't deploy yet\nwatch -n 60 'cd /app && git pull --ff-only'",
      "# it's the staging box\nsu dev -c 'cp /tmp/x.json .github/control-changes/'",
      // lo mismo sin el apóstrofo ya frenaba: no cambia
      "# do not\nssh srv 'git pull'",
      "ssh srv 'git pull'",
    ];
    for (const c of frenan) assert.ok((correr(c) || {}).block, `frena: ${JSON.stringify(c)}`);
    // PowerShell: el comentario de renglón y el de bloque (`<# … #>`)
    const frenanEnPowerShell = [
      "# don't\nssh srv 'git pull'",
      "<# don't #> ssh srv 'git pull'",
      "<#\n don't deploy yet\n#>\nssh srv 'git pull'",
      "<# it's one #> Get-Date; <# it's two #> ssh srv 'git pull'",
    ];
    for (const c of frenanEnPowerShell) assert.ok((correr(c, 'PowerShell') || {}).block, `frena en PowerShell: ${JSON.stringify(c)}`);
    for (const c of ["<# don't #> ssh srv 'uptime'", "<# it's a check #> Get-ChildItem 'docs'"]) {
      const r = correr(c, 'PowerShell');
      assert.ok(!(r || {}).block, `pasa en PowerShell: ${JSON.stringify(c)}: ${(r || {}).block || ''}`);
    }
    const pasan = [
      "# don't\nssh srv 'ls -la /app'",
      "# it's a check\ngrep -c 'x' README.md; echo \"listo\"",
      "echo it\\'s listo; ssh srv 'uptime'",
      // una lectura por ssh con la comilla escapada alrededor del texto que busca: no corre lo que nombra
      "ssh srv 'grep -c '\\''git pull'\\'' deploy.log'",
      "ssh srv 'cd /app && git log --grep='\\''git pull'\\'' --oneline'",
      "git commit -m 'fix: it'\\''s ok; git pull works'",
    ];
    for (const c of pasan) { const r = correr(c); assert.ok(!(r || {}).block, `pasa: ${JSON.stringify(c)}: ${(r || {}).block || ''}`); }
    // el lector: el texto de abajo del comentario está entre los citados, y no se pierde ninguno de los de antes
    assert.ok(citados("# don't\nssh srv 'git pull'").includes('git pull'), 'el texto que corre el ssh se lee');
    assert.deepStrictEqual(citados("echo 'a b' \"c d\""), ['a b', 'c d'], 'sin comentarios, lo de siempre');
    const dosLecturas = citados("# don't say \"hola\" here\nls 'a'");
    assert.ok(dosLecturas.includes('a'), 'la lectura sin el comentario suma su texto');
    assert.ok(dosLecturas.includes("t say \"hola\" here\nls "), 'y el de la lectura de antes sigue');
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});
