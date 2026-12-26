'use strict';
// El lector de comandos (lib/marker-command.js): una llamada a `marker.js` o `pipeline.js` es la que corre el guion, no la
// palabra que lo nombra como argumento de otro programa.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');

const mc = require(path.join(__dirname, '..', 'lib', 'marker-command.js'));

const guiones = (cmd) => mc.llamadas(cmd).map((l) => `${l.guion} ${l.sub}`);

const FIRMA = ['harness', 'sign'].join('-');
const PIPELINE = path.join(__dirname, '..', 'pipeline.js');

// T2b MarkerCommand_SignLibrary_OnlyWhenRun
// 🔴 Falla con: decidir por el nombre, o dejar pasar lo que no está en la lista de los que sólo leen.
test('T2b MarkerCommand_SignLibrary_OnlyWhenRun @story-8.278 @story-8.308 @ac-1 @ac-2 @ac-3 @ac-15', () => {
  for (const cmd of [
    `grep -n ${FIRMA} notas.txt`, `echo ${FIRMA}atures`, `cat ${FIRMA}.js | head -3`, `ls scripts/lib/${FIRMA}.js`,
    `git log --oneline -- scripts/lib/${FIRMA}.js`, `git show HEAD:scripts/lib/${FIRMA}.js`, `git diff -- ${FIRMA}.js`, 'git status',
    `wc -l "${FIRMA}.js"`, `tail -5 '${FIRMA}.js'`,
    `node ${PIPELINE} smart-reloop --iter 2 --files a.js,scripts/lib/${FIRMA}.js`,
    // leerla detrás de un `cd`, buscarla con rg o git grep, o en un subshell, no la corre
    `cd x && cat ${FIRMA}.js`, `rg ${FIRMA}`, `(cat ${FIRMA}.js)`, `git grep ${FIRMA}`,
  ]) assert.strictEqual(mc.leerFirma(cmd), 'lee', cmd);
  for (const cmd of [
    `node ${FIRMA}.js`, `./${FIRMA}.js`, `cat ${FIRMA}.js | node`, `grep x ${FIRMA}.js > y`, `${FIRMA}$1`,
    `git diff --output ${FIRMA}.js`, `git diff --output=${FIRMA}.js`, `env cat ${FIRMA}.js`, `A=1 cat ${FIRMA}.js`,
    `uniq ${FIRMA}.js`, `grep --x=${FIRMA} y`,
    `/bin/cat ${FIRMA}.js`,
    `node ${PIPELINE} smart-reloop --output ${FIRMA}.js`,
  ]) assert.strictEqual(mc.leerFirma(cmd), 'corre', cmd);
  for (const cmd of [`cat "${FIRMA}.js`, `cat '${FIRMA}.js`, `cat ${FIRMA}.js\r`, `cat ${FIRMA}.js | `]) assert.strictEqual(mc.leerFirma(cmd), 'ilegible', cmd);
});

// T2e MarkerCommand_SignLibrary_CompareWaiverNamesItAsData
// La exención de la comparación con main de la biblioteca de firma nombra su ruta como candidato: `compare-waiver` la
// anota en la constancia y no la corre. Sin esto, el freno frenaba la única firma que la exime, también por click.
// 🔴 Falla con: sacar el caso de `compare-waiver`, aceptar otro marcador que el instalado, otro subcomando u otra opción.
const MARKER = path.join(__dirname, '..', 'marker.js');
test('T2e MarkerCommand_SignLibrary_CompareWaiverNamesItAsData — la exención la nombra como dato; correrla sigue frenando', () => {
  for (const cmd of [
    `node ${MARKER} compare-waiver --story 8.1 --command scripts/lib/${FIRMA}.js --reason "no comparable"`,
    `node ${MARKER} compare-waiver --command scripts/lib/${FIRMA}.js --story 8.1 --reason x --terminal`,
  ]) assert.strictEqual(mc.leerFirma(cmd), 'lee', cmd);
  for (const cmd of [
    `node ${MARKER} compare-waiver --command a.js --reason x; node scripts/lib/${FIRMA}.js`,
    `node ${MARKER} compare-waiver --command scripts/lib/${FIRMA}.js --reason x > y`,
  ]) assert.strictEqual(mc.leerFirma(cmd), 'corre', cmd);
});

// T2d MarkerCommand_SignLibrary_ReadsWithSeparatorsAndSed
// 🔴 Falla con: el lector de antes, que frenaba como si corriera la biblioteca un `sed -n` que muestra renglones, un `grep`
// con `2>/dev/null` y dos lecturas encadenadas con `;` o `&&` (falsos positivos medidos en la revisión de precisión).
test('T2d MarkerCommand_SignLibrary_ReadsWithSeparatorsAndSed — sed -n que muestra, 2>/dev/null y lecturas encadenadas leen; lo demás sigue corriendo', () => {
  for (const cmd of [
    `sed -n 320,350p scripts/tests/${FIRMA}.test.js`, `sed -n 5p ${FIRMA}.js`,
    `grep -rn x scripts/tests/${FIRMA}.test.js 2>/dev/null | head -8`,
    `grep -n a tycon-home.js | head -10; grep -n b scripts/lib/${FIRMA}.js 2>/dev/null | head -5`,
    `cat ${FIRMA}.js && wc -l ${FIRMA}.js`,
    // mandarla al fondo, juntar la salida de errores o un `;` final no la corren
    `grep x ${FIRMA}.js &`, `grep x ${FIRMA}.js 2>&1 | head`, `grep x ${FIRMA}.js ;`,
  ]) assert.strictEqual(mc.leerFirma(cmd), 'lee', cmd);
  for (const cmd of [
    `cat ${FIRMA}.js; node ${FIRMA}.js`, `grep x ${FIRMA}.js && node ${FIRMA}.js sign`, `grep x ${FIRMA}.js 2>/dev/null > y`,
    `cat ${FIRMA}.js & node ${FIRMA}.js`, `sed -n '1w /tmp/x' ${FIRMA}.js`, `sed -n 1,5e ${FIRMA}.js`,
    `sed -i 1d ${FIRMA}.js`, `sed -n 1,5p ${FIRMA}.js -i`, `sed 1p ${FIRMA}.js`,
  ]) assert.strictEqual(mc.leerFirma(cmd), 'corre', cmd);
});

// T2f MarkerCommand_SignLibrary_OnlyRunningItStops
// ESC-C3 frena sólo cuando el comando puede CORRER la biblioteca de firma. Leerla, buscarla, mostrarla, mirarla en git,
// commitearla y correr sus pruebas pasa; correrla por cualquier camino (otro programa, un caño, una variable, una copia)
// frena. Sin esto, una historia que tiene que tocar la biblioteca no puede ni mirarla.
// 🔴 Falla con: una lista corta de lecturas que frena todo lo demás, o juzgar por el nombre sin mirar qué programa lo recibe.
test('T2f MarkerCommand_SignLibrary_OnlyRunningItStops — leer, buscar, commitear y probar pasan; correrla frena', () => {
  const L = `scripts/lib/${FIRMA}.js`;
  for (const cmd of [
    `cd /x/slot && grep -c function ${L}`, `grep -c function ${L} 2>&1 | head -3`, `grep x ${L} &`,
    // stable-data: el commit de abajo es el texto que juzga el lector; la prueba no lo corre
    `rg -n sign ${L}`, `git grep -n sign -- ${L}`, `git add ${L}`, `git commit -m "toca ${FIRMA}" -- ${L}`,
    `git -C /x/slot diff -- ${L}`, `git --no-pager log -p -- ${L}`, `node --test scripts/tests/${FIRMA}.test.js`,
    `node --check ${L}`, `diff ${L} otra/${FIRMA}.js`, `grep -rn x scripts/lib --include=${FIRMA}.js`, `(cat ${L})`,
    `grep -n x ${L} >/dev/null`, `wc -l ${L} && git status`, `cut -c1-80 ${L} | nl`,
  ]) assert.strictEqual(mc.leerFirma(cmd), 'lee', cmd);
  for (const cmd of [
    `bash -c "node ${L}"`, `eval node ${L}`, `X=${L}; node $X`, `export X=${L}; node -e "require(process.env.X)"`,
    `node <<'EOF'\nrequire('./scripts/lib/${FIRMA}')\nEOF`, `echo ${L} | xargs node`, `find . -name ${FIRMA}.js -exec node {} \\;`,
    `cp ${L} x.js`, `cat ${L} > /tmp/x.js`, `node -r ./${L} x.js`, `node "$(echo ${L})"`, `node $(cat lista ${L})`,
    `NODE_OPTIONS=--require=./${L} node x.js`, `GIT_EXTERNAL_DIFF=node git diff ${L}`, `git -c diff.external=node diff ${L}`,
    `rg --pre node x ${L}`, `rg --pre=node x ${L}`, `git grep -O node x -- ${L}`, `git grep --open-files-in-pager=node x -- ${L}`,
    `awk 'BEGIN{system("node ${L}")}'`, `node SCRIPTS/LIB/${FIRMA.toUpperCase()}.JS`, `node scripts/lib/${FIRMA}`,
    `node scripts/lib/harness-si''gn.js`, `./cat ${L}`, `for f in ${L}; do node $f; done`, `cat <<EOF | node\nrequire('./${L}')\nEOF`,
    `tee x.js < ${L}`, `uniq ${L} out.js`, `git mv ${L} x.js`, `sed -i 1d ${L}`, `printf -v X ${L}`, `node --test ${L}`,
    `grep x ${L} | sh`, `cat >(node) < ${L}`, `source ${L}`, `env node ${L}`, `sudo cat ${L}`, `node --check ${L} -e 1`,
  ]) assert.strictEqual(mc.leerFirma(cmd), 'corre', cmd);
});

// T2g MarkerCommand_SignLibrary_EveryStepOfTheCommandReads
// Otro tramo del mismo comando alcanza la biblioteca sin nombrarla: por `$_`, una función o un alias con el nombre de un
// lector, `exec`, el entorno, un grupo que termina en un caño, una copia por `&>`, una sustitución que hereda la entrada,
// una configuración de git o un gancho escritos ahí mismo. Un heredoc que el lector no parte como el shell no es lectura.
// 🔴 Falla con: mirar sólo el tramo o la tubería que nombra la biblioteca.
test('T2g MarkerCommand_SignLibrary_EveryStepOfTheCommandReads — si el comando la nombra, todos sus tramos leen', () => {
  const L = `scripts/lib/${FIRMA}.js`;
  for (const cmd of [
    `cat ${L}; node $_`, `test -f ${L} && node "$_"`, `trap 'node $_' EXIT; cat ${L}`,
    `cat(){ node "$@"; }; cat ${L}`, `grep() { node "$1"; }\ngrep ${L}`, `hash -p /usr/bin/node cat; cat ${L}`,
    `alias cat=node\ncat ${L}`, `export PATH=/tmp/bin:$PATH; cat ${L}`, `exec > >(node); cat ${L}`,
    `(cat ${L}; true) | node`, `{ true; cat ${L}; } | node`, `cat ${L} &>/tmp/x.js; node /tmp/x.js`,
    `(cat ${L}) >/tmp/x.js; node /tmp/x.js`, `cat ${L} | echo $(node)`, `cat ${L} | cat <(node)`, `cat ${L} | true \`node\``,
    `echo x > /tmp/p.js; export NODE_OPTIONS=--require=/tmp/p.js; node --check ${L}`,
    `set -a; NODE_OPTIONS=--require=/tmp/p.js; node --check ${L}`,
    `export GIT_EXTERNAL_DIFF=node; git diff --no-index ${L} /dev/null`,
    `git config diff.external node; git diff --no-index ${L} /dev/null`,
    `git config filter.x.clean node; echo '* filter=x' >> .git/info/attributes; git add ${L}`,
    // stable-data: el commit de abajo es el texto que juzga el lector; la prueba no lo corre
    `printf 'x' > .git/hooks/pre-commit; chmod +x .git/hooks/pre-commit; git add ${L}; git commit -m x`,
    `git grep --open=node require -- ${L}`, `git grep --open-files=node require -- ${L}`, `git grep -nOnode x -- ${L}`,
    `echo --pre=node > /tmp/rc; export RIPGREP_CONFIG_PATH=/tmp/rc; rg -l . ${L}`,
  ]) assert.strictEqual(mc.leerFirma(cmd), 'corre', cmd);
  for (const cmd of [
    `cat <<\\EOF\nx\nEOF\nnode ${L}`, `cat <<$'EOF'\nx\nEOF\nnode ${L}`, `echo \${x:-<<2}\nnode ${L}\n2}`,
  ]) assert.notStrictEqual(mc.leerFirma(cmd), 'lee', cmd);
});

// T2h MarkerCommand_SignLibrary_NamedAsDataIsNotUse
// T-601: nombrarla como argumento o dentro de un texto no es usarla. Frenaba la lista de revisores con `--files` que la
// nombra (desde una copia del arnés, no la instalada), el título de una fila del tablero, una lista de archivos de un
// approve y un mensaje. Usarla es cargarla o correrla, y lo que la alcanza por otro lado sigue frenando.
// 🔴 Falla con: el lector de antes (cualquier tramo que no es de la lista de lectores frena), o con juzgar sólo el tramo
// que la nombra sin mirar copias, variables, envoltorios ni la entrada de un intérprete.
test('T2h MarkerCommand_SignLibrary_NamedAsDataIsNotUse @fix-T-601 — nombrarla como dato pasa; cargarla, correrla o alcanzarla frena', () => {
  const L = `scripts/lib/${FIRMA}.js`;
  for (const cmd of [
    // los casos medidos: la lista de un revisor desde una copia, el tablero, el approve, un mensaje y un texto
    `node /x/slot-2/skills/tycon-pipeline/scripts/pipeline.js advisors --files a.js,${L}`,
    `node /x/board.js add titulo="Falsa alarma de ESC-C3: --files que nombra ${L}" tema=freno`,
    `bash '/x/run-base-controls.sh' approve --root /x --base main --entries '[{"path":"${L}","blob":"abc"}]'`,
    `P=/x/slot; cd $P && grep -n x ${L} | head -3; git branch --show-current`,
    `f=$(ls /x/scripts/*/${FIRMA}.js); grep -c function "$f"`,
    `printf -- "- toca ${FIRMA}.js\\n"`, `gh pr comment 1 --body "toca ${L}"`,
    // otro tramo corre un guion escrito tal cual que no es ella: no la alcanza
    `python3 x.py ${FIRMA}.js`, `ls ${FIRMA}.js; node x`, `cat ${FIRMA}.js\nnode x`,
    `node otro/pipeline.js smart-reloop --files ${FIRMA}.js`, `node ${PIPELINE} update-story-status ${FIRMA}.js`,
    `node otro/marker.js compare-waiver --command ${L} --reason x`, `node ${MARKER} clear --command ${L}`,
    `node ${MARKER} compare-waiver --reason ${L} --command a.js`, `ls ${L}; node x.js`, `cat ${L}\nnode x.js`, `ls ${L}; ./x.sh`,
  ]) assert.strictEqual(mc.leerFirma(cmd), 'lee', cmd);
  for (const cmd of [
    // cargarla o correrla, desde un texto o desde las opciones
    `node x.js "require('./${L}')"`, `node otro.js --output ${L}`, `node otro.js --out=${L}`, `node -e 1 x.js ${L}`,
    `node - <<'EOF'\nrequire('./${L}')\nEOF`, `python3 - <<'EOF'\nimport subprocess\nsubprocess.run(['node', '${L}'])\nEOF`,
    `python3 -c "print(1)" ${L}`, `bash -c true ${L}`, `node x.js <<'EOF'\nrequire('${L}')\nEOF`,
    // una variable, la entrada o un envoltorio la alcanzan
    `X=${L}; node x.js $X`, `cat ${L} | python3 -`, `cat ${L} | bash`, `ls ${L} | awk '{system("node "$0)}'`,
    `NODE_OPTIONS=--require=./${L}; node x.js`, `PATH=/tmp/bin:$PATH; cat ${L}`, `GIT_DIR=/tmp/g; git add ${L}`,
    `ls ${L}; deno run x.js`, `ls ${L}; npx x`, `ls ${L}; ./${FIRMA}.js`,
    // un bucle o un grupo: el caño y las variables los cruzan, y el camino nuevo no los sigue
    `for f in a.js ${L}; do grep -n x "$f"; done`, `{ cat ${L}; } | /usr/bin/env node`, `cat ${L} | (cd /tmp && node)`,
    `X=${L}; cat <<EOF | /bin/bash\nnode $X\nEOF`, `X=${L}; node - <<EOF\nrequire("$X")\nEOF`, `bun run node ${L}`,
    `perl -E 'system("node", $ARGV[0])' ${L}`, `ruby -E utf-8 -e 'exec "node", ARGV[0]' ${L}`,
    // una copia en un tramo y algo que corre en otro
    `ls ${L} | tee x.js; node x.js`, `cp ${L} x.js; node x.js`, `ls ${L}; cp a b; node b`,
    `python3 - <<'EOF'\nimport shutil\nshutil.copy('${L}', 'x.js')\nEOF\nnode x.js`,
    // git con su configuración, o un subcomando que abre otro programa
    `git config core.pager node; git log ${L}`, `ls ${L}; git -c core.pager=node log`, `ls ${L}; git difftool`,
    `ls ${L}; git rebase --exec node main`,
    // el guion corrido de lugar: el valor de una opción, `bun run`, un subcomando de node
    `bun run ${L}`, `node --env-file .env ${L}`, `node --title x ${L}`, `node --title x -e "require(process.argv[1])" ${L}`,
    `node inspect ${L}`, `bash -o pipefail -c 'node "$0"' ${L}`, `python3 -W ignore -c "import os" ${L}`,
    // la biblioteca llega por una variable o por un caño a un programa con ruta, desconocido o a un shell
    `X=${L}; /usr/bin/env node $X`, `X=${L}; caffeinate node $X`, `echo "node ${L}" | /bin/sh`,
    `cat ${L} | /usr/bin/env node`, `echo ${L} | /usr/bin/xargs node`, `cat ${L} | node /dev/stdin`,
    `cat <<EOF | /bin/bash\nnode ${L}\nEOF`, `ls ${L} | cat | /bin/sh`,
    // el programa por la entrada con la biblioteca en los argumentos, y el heredoc de un shell, que se lee como comandos
    `node - ${L} <<'EOF'\nrequire(process.argv[2])\nEOF`, `bash <<'EOF'\nF=${L}\nnode "$F"\nEOF`,
    // zsh, gh, copias que corre git, rg
    `commands[cat]=/opt/homebrew/bin/node; cat ${L}`, `node =(cat ${L})`, `gh alias set k --shell x; gh k ${L}`,
    `python3 - <<'EOF'\nimport shutil\nshutil.copy('${L}', '.git/hooks/pre-commit')\nEOF\ngit commit -m x`,
    `rg --hostname-bin ${L} x .`, `XDG_CONFIG_HOME=/tmp/c; git log ${L}`,
    // un programa en un heredoc que la nombra frena siempre: puede llegar a ella de mil formas
    `python3 - <<'EOF'\np='lista.md'\ns=open(p).read()\ns+='| A1 | toca ${L} |'\nopen(p,'w').write(s)\nEOF`,
    // el caño que entra a un grupo o a una sustitución, el heredoc que el shell expande, awk con su programa en una opción
    `cat ${L} | if true; then /usr/bin/env node; fi`, `cat ${L} | echo $(/usr/bin/env node)`,
    `X=${L}; /bin/bash <<EOF\nnode $X\nEOF`, `node <<EOF\n\`cat ${L}\`\nEOF`, `gawk --source='BEGIN{system("node " ARGV[1])}' ${L}`,
    // funciones escritas de otra forma, variables que ya están en el entorno, un guion escrito en el mismo comando
    `'tail' () { /usr/bin/env node; }; cat ${L} | tail`, `TERM=./${L}; /usr/bin/env node -e 'require(process.env.TERM)'`,
    `MANPAGER="node ${L}"; man ls`, `node - <<'EOF'\nconst r = require;\nr('./${L}')\nEOF`,
    `python3 - <<'EOF'\nopen('x.js','w').write("require(process.argv[2])")\nEOF\nnode x.js ./${L}`,
    `ls ${L}(e:'node $REPLY':)`,
    // `||` lo lee el lector como un caño: lo que sigue sólo puede ser un lector
    `cat ${FIRMA}.js || node x`,
  ]) assert.strictEqual(mc.leerFirma(cmd), 'corre', cmd);
});

// T2c MarkerCommand_SignGateCli
// 🔴 Falla con: un modo de consola que no contesta lo que el freno de shell espera leer.
test('T2c MarkerCommand_SignGateCli @story-8.278 @story-8.308 @ac-1 @ac-2 @ac-3 @ac-15', () => {
  const LIB = path.join(__dirname, '..', 'lib', 'marker-command.js');
  const correr = (input) => spawnSync(process.execPath, [LIB, '--sign-gate'], { input, encoding: 'utf8' }).stdout.trim();
  assert.strictEqual(correr(`cat ${FIRMA}.js`), 'firma=0');
  assert.strictEqual(correr(`node ${FIRMA}.js`), 'firma=1');
  assert.strictEqual(correr(`cat "${FIRMA}.js`), 'firma=?');
});

// T2j MarkerCommand_AwkAndForThatOnlyShow
// 🔴 Falla con: tomar como que corre la biblioteca un awk que sólo muestra, o un `for` con su lista escrita, junto a una
// búsqueda que la nombra; o dejar pasar el awk o el bucle que sí pueden correr algo.
test('T2j MarkerCommand_AwkAndForThatOnlyShow — un awk que sólo muestra y un for con su lista a la vista no la corren', () => {
  for (const cmd of [
    `cat a | awk '{print $1}'; grep -E '^(${FIRMA}|save)' x.tsv`,
    `for n in 1 2; do gh pr checks $n | awk -F'\\t' -v n=$n '{c[$2]++} END{print n}'; done; grep ${FIRMA} x`,
  ]) assert.strictEqual(mc.leerFirma(cmd), 'lee', cmd);
  for (const cmd of [
    `for f in a.js \${L}; do grep -n x "$f"; done; grep ${FIRMA} x`, `for f in ${FIRMA}.js; do node $f; done`,
    `for n in 1 2; do echo $n; done | sh; grep ${FIRMA} x`, `for n in 1 2; do echo $n; done > y.sh; grep ${FIRMA} x`,
    `while read f; do cat $f; done < l; grep ${FIRMA} x`, `for n in 1; do eval "$n"; done; grep ${FIRMA} x`,
    `for n in $(ls); do node $n; done; grep ${FIRMA} x`, `for n in 1 2; do node ${FIRMA}.js; done`,
    `cat a | awk 'BEGIN{system("node ${FIRMA}.js")}'; grep ${FIRMA} x`, `cat a | awk '{print | "sh"}'; grep ${FIRMA} x`,
    `cat a | awk -f x.awk; grep ${FIRMA} x`, `cat a | awk '{print > "x"}'; grep ${FIRMA} x`,
    `cat a | awk 'BEGIN{"id" | getline}'; grep ${FIRMA} x`, `cat a | gawk -e '{print}'; grep ${FIRMA} x`,
    `cat ${FIRMA}.js | awk '{print}' | sh`, `cat a | awk 'BEGIN{system\\\n("node ${FIRMA}.js")}'; grep ${FIRMA} x`,
    `for PATH in d; do cat ${FIRMA}.js; done`, `for path in d; do cat ${FIRMA}.js; done`, `test -v 'a[$(node ${FIRMA}.js)]'`,
  ]) assert.strictEqual(mc.leerFirma(cmd), 'corre', cmd);
});

// T2k MarkerCommand_FsReadsCli
// 🔴 Falla con: que el freno de borrados frene un comando que sólo lee o guarda en git porque su texto nombra un borrado,
// o que deje pasar uno que sí puede borrar.
test('T2k MarkerCommand_FsReadsCli — el freno de borrados pregunta si el comando sólo lee o guarda en git', () => {
  const LIB = path.join(__dirname, '..', 'lib', 'marker-command.js');
  const correr = (input) => spawnSync(process.execPath, [LIB, '--fs-reads'], { input, encoding: 'utf8' }).stdout.trim();
  for (const cmd of [
    "git add a.js && git commit -q -F - <<'EOF'\nfix: x\n\nlo lee del corredor, desde el repo (`../../trabajo`)\nEOF\ngit status -sb | head -5",
    "cd /tmp; uptime; grep -n \"'rm -rf\\|Remove-Item\\|sudo\" a.js | cut -c1-260; sed -n 1,70p b.js",
    "git commit -m 'rm -rf /'",
  ]) assert.strictEqual(correr(cmd), 'no-borra=1', cmd);
  for (const cmd of [
    "echo 'Remove-Item /' | pwsh", 'grep x; rm -rf /', 'alias grep=rm; grep -rf /', 'sort --compress-program=rm /',
    "awk 'BEGIN{system(\"rm -rf /\")}'", 'awk -f x.awk /', 'git rm -rf /', 'git restore --source=HEAD~9 -- /', 'X=1 grep rm -rf /',
    'grep $(rm -rf /) x', 'grep x `rm -rf /`', 'grep x <(rm -rf /)', 'cat <<E | sh\nrm -rf /\nE', "awk '{print > \"/x\"}' rm -rf /",
    "awk 'BEGIN{\"rm -rf /\" | getline}'", "gawk -e '{print}' rm -rf /", "git -c core.pager=x commit -m 'rm -rf /'",
    'git commit -F - <<EOF\n$(rm -rf /)\nEOF', "git commit -F msg.txt <<'EOF' | sh\nrm -rf /\nEOF", 'for d in /; do rm -rf $d; done',
    'cat x | xargs rm -rf /', 'eval "rm -rf /"', "test -v 'path[$(rm -rf /)]'", "[ 'a[$(rm -rf /)]' -eq 1 ]",
    "awk 'BEGIN{system\\\n(\"rm -rf /\")}'", 'grep -rn x . && $(echo rm) -rf /', 'f() { rm -rf /; }; f', 'cat "a',
  ]) assert.strictEqual(correr(cmd), 'no-borra=0', cmd);
});

// T2l MarkerCommand_UnreadExpansions_AreUnreadable
// 🔴 Falla con: contar como lectura un comando que trae algo que el shell evalúa y el lector no lee; o dejar de contar
// como lectura un comando común que sí lee.
test('T2l MarkerCommand_UnreadExpansions_AreUnreadable — lo que el shell evalúa como código y el lector no lee no cuenta como lectura', () => {
  const LIB = path.join(__dirname, '..', 'lib', 'marker-command.js');
  const preguntar = (modo, input) => spawnSync(process.execPath, [LIB, modo], { input, encoding: 'utf8' }).stdout.trim();
  const D = '$';
  const formas = [
    (x) => `echo "${D}{(e):-\\${D}(${x})}"`,
    (x) => `echo "${D}[ a[\\${D}(${x})] ]"`,
    (x) => `cat <<E"O"F\nEOF\n${x}\nE`,
    (x) => `cat <<'E'OF\nEOF\n${x}\nE`,
    (x) => `echo "${D}{ ${x}; }"`,
    (x) => `cat <<"a\\\\"\na\\\n${x}\na\\\\`,
  ];
  for (const f of formas) {
    assert.strictEqual(preguntar('--sign-gate', f(`node ${FIRMA}.js y`)), 'firma=?', f('X'));
    assert.strictEqual(preguntar('--fs-reads', f('rm -rf ~')), 'no-borra=0', f('X'));
  }
  assert.strictEqual(preguntar('--sign-gate', `v='${D}(node ${FIRMA}.js y)'; echo "${D}{v@P}"`), 'firma=?');
  // lo común sigue leyendo
  assert.strictEqual(preguntar('--sign-gate', `cat <<'EOF'\n${FIRMA}.js ${D}{(a)} ${D}[0] ${D}{ b; }\nEOF`), 'firma=0');
  // el cuerpo entre comillas que va a otro shell lo corre ese shell: frena
  for (const shell of ['cat <<\'EOF\' | sh', 'bash <<\'EOF\'', 'zsh -s <<\'EOF\'', 'ssh h <<\'EOF\'']) {
    assert.strictEqual(preguntar('--sign-gate', `${shell}\n${D}{(a)} node ${FIRMA}.js\nEOF`), 'firma=1', shell);
    assert.strictEqual(preguntar('--fs-reads', `${shell}\n${D}{(a)} rm -rf ~\nEOF`), 'no-borra=0', shell);
  }
  assert.strictEqual(preguntar('--fs-reads', `cat <<'EOF'\n${D}{(a)} rm -rf ~\nEOF`), 'no-borra=1');
  assert.strictEqual(preguntar('--sign-gate', `grep -n 'a[0]' ${FIRMA}.js`), 'firma=0');
  assert.strictEqual(preguntar('--fs-reads', `grep -n "${D}HOME" x; git commit -m 'rm -rf /'`), 'no-borra=1');
});

// T3 MarkerCommand_NamedAsArgument_NoCall — @story-8.278 @ac-4 @ac-6
// 🔴 Falla con: contar como llamada un `marker.js` que no está en la posición del programa.
// 🔴 Falla con: mirar en Windows la ruta del bash de Git tal cual (Node no la encuentra, y un enlace pasa por archivo nuevo).
test('T2i MarkerCommand_WrittenTextTarget_GitBashPathOnWindows @fix-T-1451 — en Windows el destino se mira por su ruta de Windows', () => {
  const fs = require('fs');
  const os = require('os');
  const { WIN, slashPath } = require('../../../../scripts/tests/lib/path-forms.js');
  const lab = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'marker-command-target-')));
  try {
    fs.writeFileSync(path.join(lab, 'run.sh'), '');
    fs.linkSync(path.join(lab, 'run.sh'), path.join(lab, 'b.md'));
    fs.writeFileSync(path.join(lab, 'solo.md'), '');
    // el otro nombre de un guion no es un archivo común; uno nuevo y uno solo, sí. En Windows, con la ruta como la escribe
    // el bash de Git (`/c/…`), que es la del comando que se mira
    const aqui = { platform: WIN ? 'win32' : 'linux' };
    const enBash = WIN ? slashPath(lab).replace(/^([A-Z]):/, (_, d) => `/${d.toLowerCase()}`) : lab;
    assert.strictEqual(mc.destinoComun(`${enBash}/b.md`, aqui), false, 'un segundo nombre de un guion');
    assert.strictEqual(mc.destinoComun(`${enBash}/solo.md`, aqui), true);
    assert.strictEqual(mc.destinoComun(`${enBash}/nuevo.md`, aqui), true);
    // en Windows: lo que no se puede traducir no se da por archivo nuevo
    const win = { platform: 'win32' };
    assert.strictEqual(mc.destinoComun('/usr/share/a.md', win), false, 'una ruta de la instalación de Git no se adivina');
    assert.strictEqual(mc.destinoComun('/tmp/a.md', win), false, 'la carpeta temporal del bash puede no ser la de este proceso: no se adivina');
    assert.strictEqual(mc.destinoComun('/c', win), false);
    assert.strictEqual(mc.destinoComun('/q/no-existe/a.md', win), false, 'la carpeta de la unidad traducida no está: no se sabe');
    assert.strictEqual(mc.destinoComun('/tmp/../a.md', win), false);
  } finally { fs.rmSync(lab, { recursive: true, force: true }); }
});

test('T3 MarkerCommand_NamedAsArgument_NoCall — @story-8.278 @ac-4 @ac-6', () => {
  const M = '/x/skills/tycon-pipeline/scripts/marker.js';
  assert.deepStrictEqual(guiones(`grep -n rethink ${M}`), []);
  assert.deepStrictEqual(guiones(`git grep -n 'extra-round|rethink' origin/main -- ${M}`), []);
  assert.deepStrictEqual(guiones('cat marker.js'), []);
  assert.deepStrictEqual(guiones(`sed -n 1,40p ${M} && grep clear ${M}`), []);
  // la lista de `smart-reloop` nombra marker.js: la única llamada es la de pipeline.js
  assert.deepStrictEqual(guiones(`node /x/pipeline.js smart-reloop --iter 2 --files ${M}`), ['pipeline smart-reloop']);
  assert.deepStrictEqual(guiones('node /x/pipeline.js smart-reloop --files a.js,/abs/marker.js'), ['pipeline smart-reloop']);
});

// T4 MarkerCommand_ProgramPosition_StillCalls — @story-8.278 @ac-5 @ac-18
// 🔴 Falla con: dejar de ver la llamada en la posición del programa, detrás de `env`, variables o `xargs`.
test('T4 MarkerCommand_ProgramPosition_StillCalls — @story-8.278 @ac-5 @ac-18', () => {
  assert.deepStrictEqual(guiones('node /x/marker.js clear'), ['marker clear']);
  assert.deepStrictEqual(guiones('env A=1 node marker.js set-autonomous false'), ['marker set-autonomous']);
  assert.deepStrictEqual(guiones('A=1 node marker.js rethink --iter 3'), ['marker rethink']);
  assert.deepStrictEqual(guiones('ls | xargs node marker.js clear'), ['marker clear']);
  assert.deepStrictEqual(guiones('cd /x && node ./pipeline.js start --story s.md'), ['pipeline start']);
});

// T5 MarkerCommand_PipeKeepsItsSource
// 🔴 Falla con: un salto de línea o un `(` después del `|` cierran un tramo vacío, y el tramo que sigue nace sin saber de
//    qué tubería viene: el cuerpo de un heredoc que va a un shell deja de leerse como comando.
test('T5 MarkerCommand_PipeKeepsItsSource — el tramo después de un | sabe de dónde viene aunque siga un salto o un (', () => {
  const desde = (cmd) => mc.tramos(cmd).tramos.map((t) => (t.desde ? t.desde.palabras[0].texto : null));
  for (const cmd of ['echo a | grep b', 'echo a |\ngrep b', 'echo a | (grep b)', 'echo a |\n  (grep b)', 'echo a | \\\ngrep b']) {
    assert.deepStrictEqual(desde(cmd), [null, 'echo'], JSON.stringify(cmd));
  }
  assert.deepStrictEqual(desde('echo a; grep b'), [null, null], 'un ; no es una tubería');
  assert.deepStrictEqual(desde('echo a |\n\ngrep b'), [null, 'echo'], 'tampoco con un renglón en blanco');
  assert.deepStrictEqual(guiones('cat <<EOF | (bash)\nnode marker.js clear\nEOF'), ['marker clear']);
  assert.deepStrictEqual(guiones('cat <<EOF | (bash -c "sh")\nnode marker.js clear\nEOF'), ['marker clear'], 'con -c el destino se lee por el enlace');
});
