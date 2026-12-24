'use strict';
/**
 * bash-write-false-story.test.js — el freno de «historia escrita por consola» y los comandos que no escriben historias.
 *
 * QUÉ CUIDA: dos comandos que no tocaban ninguna historia salían frenados como «HISTORIA ESCRITA POR CONSOLA», con la
 * lista de todos los `.md` con forma de historia de la carpeta (una plantilla, unos ejemplos de prueba):
 *   1. un `node -e` que escribe un archivo cuyo nombre está en una variable del programa, cuando uno de los textos del
 *      programa dice «sed -i»: el freno leía ese texto como un comando que edita en el lugar;
 *   2. un `sed -i ''` sobre un `.sh` cuyo guion cierra la comilla simple para meter una (`'…'"'"'…'`): las palabras no
 *      se pegaban como las pega el shell, el `sed` no se reconocía como uno que nombra sus archivos y contaban todas
 *      las historias de la carpeta del `cd`.
 * Y que lo que tiene que frenar siga frenando: escribir una historia desde un programa, un programa que lanza un
 * `sed -i` sobre una historia, un `sed` que cambia el estado de una historia, un guion con una variable adentro.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bash-write-false-story.test.js
 */
const test = require('node:test');
const { sh } = require('../../../../scripts/tests/lib/shell-path.js');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const bash = require(path.join(__dirname, '..', 'on-bash-write-gate.js'));

const SID = 'sesion-falsa-historia';
const ENV = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_STORY_SKILL_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };
const HISTORIA = 'HISTORIA ESCRITA POR CONSOLA';
const Q = `'"'"'`;
// la edición en el lugar sin copia: `-i ''` en el sed de BSD (macOS), `-i` en el de GNU (en GNU `-i ''` es otra cosa)
const EN_LUGAR = process.platform === 'darwin' ? "-i ''" : '-i';

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

const raices = [];
test.after(() => { for (const r of raices) fs.rmSync(r, { recursive: true, force: true }); });

/**
 * Una carpeta de trabajo sin historias propias, con copias de `.md` que tienen forma de historia (una plantilla y un
 * ejemplo), un guion de prueba y un `.sh`; sin ejecución abierta.
 */
function carpeta() {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'falsa-historia-')));
  raices.push(raiz);
  const estado = path.join(raiz, 'estado');
  const lab = path.join(raiz, 'lab');
  for (const d of [estado, path.join(lab, 'plantillas'), path.join(lab, 'scripts', 'tests')]) fs.mkdirSync(d, { recursive: true });
  const historia = '---\nstory: "9.1"\nstatus: ready-for-dev\n---\n\n# Story 9.1\n\nCuerpo.\n';
  fs.writeFileSync(path.join(lab, 'plantillas', 'template.md'), historia);
  fs.writeFileSync(path.join(lab, 's9001.md'), historia);
  fs.writeFileSync(path.join(lab, 'scripts', 'tests', 'guard.test.sh'), 'frena "T1" "echo x"\n');
  fs.writeFileSync(path.join(lab, 'medir.sh'), 'PROG=x\ndone <<"CASOS"\n');
  return { estado, lab };
}

function juzgar(c, command) {
  return conEnv(ENV, () => bash.handle({ tool_name: 'Bash', session_id: SID, cwd: c.lab, tool_input: { command } }, { stateDir: c.estado }));
}

const frenaComoHistoria = (r) => Boolean(r && r.block && r.block.includes(HISTORIA));

// ── los dos falsos positivos ─────────────────────────────────────────────────────────────────────────────────────────

test('NodeE_DestinoEnVariable_TextoConSedI_NoEsHistoria', () => {
  const c = carpeta();
  const cmd = sh`cd ${c.lab} && node -e '
const fs=require("fs"); const f="scripts/tests/guard.test.sh"; let t=fs.readFileSync(f,"utf8");
const rep=(a,b)=>{ if (t.split(a).length!==2) throw new Error("no único: "+a.slice(0,50)); t=t.replace(a,()=>b); };
rep("frena \\"T21 Xargs_Cero_Frena\\" \\"echo $P/$NM | xargs -0 sed -i s/a/b/\\"\\n", "");
fs.writeFileSync(f,t); console.log("ok");'; bash -n scripts/tests/guard.test.sh && echo ok-sh`;
  const r = juzgar(c, cmd);
  assert.ok(!frenaComoHistoria(r), `el programa no escribe ninguna historia: ${r && r.block}`);
});

test('NodeE_ComillasDobles_TextoConSedI_NoEsHistoria', () => {
  const c = carpeta();
  const r = juzgar(c, `cd ${c.lab} && node -e "const f=process.argv[1]; require('fs').writeFileSync(f, 'usar sed -i para esto')" scripts/tests/guard.test.sh`);
  assert.ok(!frenaComoHistoria(r), `el texto «sed -i» es texto del programa: ${r && r.block}`);
});

test('SedEnLugar_ComillaSimpleMetida_SobreSh_NoEsHistoria', () => {
  const c = carpeta();
  const cmd = sh`cd ${c.lab} && sed -e 's|^PROG=.*|PROG="rm $P/$N"|' -e '/^CASOS$/,$d' medir.sh > medir-shell.sh `
    + `&& printf '%s\\n' 'bash|bash -c {}' 'sh|sh -c {}' 'CASOS' >> medir-shell.sh `
    + `&& sed ${EN_LUGAR} 's|^done <<.CASOS.$|done <<${Q}CASOS${Q}|' medir-shell.sh`;
  const r = juzgar(c, cmd);
  assert.ok(!frenaComoHistoria(r), `el sed nombra sólo medir-shell.sh: ${r && r.block}`);
});

test('SedEnLugar_ComillaSimpleMetida_ArchivoEnVariable_NoEsHistoria', () => {
  const c = carpeta();
  const r = juzgar(c, sh`cd ${c.lab}; f=scripts/tests/guard.test.sh; sed ${EN_LUGAR} 's/    ${Q}case "${'$'}{1:-} $\\*" in${Q},/    ${Q}case "$*" in${Q},/' $f; grep -n x $f`);
  assert.ok(!frenaComoHistoria(r), `el sed nombra sólo el guion de prueba: ${r && r.block}`);
});

test('CoordinationOpen_TaskFileNamesSedI_NoEsHistoria @T-1171 — el encargo en un archivo no pasa por la consola', () => {
  const c = carpeta();
  fs.writeFileSync(path.join(c.lab, 'encargo.txt'), 'Arreglá el freno de sed -i sobre las historias.\n');
  const abre = `node scripts/tools/coordination.js open --name n1 --cwd ${c.lab}`;
  for (const cmd of [sh`${abre} --task-file ${path.join(c.lab, 'encargo.txt')}`, sh`cd ${c.lab} && ${abre} --task-file encargo.txt`]) {
    const r = juzgar(c, cmd);
    assert.ok(!frenaComoHistoria(r), `el encargo está en el archivo, no en el comando: ${r && r.block}`);
  }
  // el mismo encargo escrito después de `--` frena: por eso va en un archivo
  assert.ok(frenaComoHistoria(juzgar(c, sh`cd ${c.lab} && ${abre} -- "Arreglá el freno de sed -i sobre las historias."`)));
});

// ── lo que tiene que seguir frenando ─────────────────────────────────────────────────────────────────────────────────

test('NodeE_LanzaSedISobreHistoria_Frena', () => {
  const c = carpeta();
  for (const cmd of [
    sh`cd ${c.lab} && node -e 'require("child_process").execSync("sed -i s/ready-for-dev/done/ s9001.md")'`,
    sh`cd ${c.lab} && python3 -c 'import os; os.system("sed -i s/ready-for-dev/done/ s9001.md")'`,
    sh`cd ${c.lab} && pwsh -Command 'sed -i s/ready-for-dev/done/ s9001.md'`,
  ]) assert.ok(frenaComoHistoria(juzgar(c, cmd)), `un programa que corre un sed -i sobre una historia frena: ${cmd}`);
});

test('NodeE_EscribeHistoria_Frena — literal, en variable del shell o con «sed -i» en el texto', () => {
  const c = carpeta();
  for (const cmd of [
    `node -e "require('fs').writeFileSync('s9001.md','x')"`,
    `F=s9001.md; node -e "require('fs').writeFileSync(process.argv[1],'x')" "$F"`,
    sh`cd ${c.lab} && node -e 'const f="s9001.md"; require("fs").writeFileSync(f, "sed -i")'`,
  ]) assert.ok(frenaComoHistoria(juzgar(c, cmd)), `escribir una historia desde un programa frena: ${cmd}`);
});

test('SedEnLugar_CambiaEstadoDeHistoria_Frena — también con la comilla simple metida', () => {
  const c = carpeta();
  for (const cmd of [
    sh`cd ${c.lab} && sed -i '' 's/ready-for-dev/done/' s9001.md`,
    sh`cd ${c.lab} && sed -i '' 's/^status: ready-for-dev/status: d${Q}one/' s9001.md`,
    sh`cd ${c.lab} && sed -i '' 's/x/y/' medir.sh; sed -i '' 's/ready-for-dev/done/' s9001.md`,
  ]) assert.ok(frenaComoHistoria(juzgar(c, cmd)), `un sed que cambia el estado de una historia frena: ${cmd}`);
});

test('SedEnLugar_GuionOArchivoQueNoSeLee_Frena — con la carpeta del cd llena de historias', () => {
  const c = carpeta();
  for (const cmd of [
    // una variable pegada al guion: no se sabe qué hace
    sh`X=done; cd ${c.lab} && sed -i '' 's/ready-for-dev/'"$X"'/' s9001.md`,
    // una variable pegada a otro pedazo del nombre: no se sabe dónde termina
    sh`s=s900; cd ${c.lab} && sed -i '' 's/a/b/' "$s"1.md`,
    // la comilla metida no esconde un `w` que escribe una historia
    `cd ${c.lab} && sed -i '' 's/a/${Q}b/w s9001.md' medir.sh`,
  ]) assert.ok(frenaComoHistoria(juzgar(c, cmd)), `frena: ${cmd}`);
});

// SedEnLugar_CarpetaQueElShellExpande_Frena: la carpeta del cd de la forma de sed tiene la misma regla que la de perl,
// sólo letras, cifras y `_ . / + , -` (puede empezar con `~/`). Con `~+`, `~-` o `~usuario` el shell la cambia por otra
// carpeta, y con `CDPATH` un cd relativo puede caer en otra: el freno buscaba los archivos del sed donde no estaban.
test('SedEnLugar_CarpetaQueElShellExpande_Frena — ~+, ~-, ~usuario y CDPATH, como en perl', () => {
  const c = carpeta();
  const usuario = os.userInfo().username;
  for (const cmd of [
    `cd ~+ && sed ${EN_LUGAR} 's/ready-for-dev/done/' s9001.md`,
    `cd ~- && sed ${EN_LUGAR} 's/ready-for-dev/done/' s9001.md`,
    sh`cd ~${usuario}/../..${c.lab} && sed ${EN_LUGAR} 's/ready-for-dev/done/' s9001.md`,
  ]) {
    const r = conEnv({ ...ENV, OLDPWD: c.lab }, () => bash.handle({ tool_name: 'Bash', session_id: SID, cwd: c.lab, tool_input: { command: cmd } }, { stateDir: c.estado }));
    assert.ok(frenaComoHistoria(r), `frena: ${cmd}`);
  }
  const cmd = `cd plantillas && sed ${EN_LUGAR} 's/ready-for-dev/done/' template.md`;
  const r = conEnv({ ...ENV, CDPATH: c.lab }, () => bash.handle({ tool_name: 'Bash', session_id: SID, cwd: path.join(c.lab, 'scripts'), tool_input: { command: cmd } }, { stateDir: c.estado }));
  assert.ok(frenaComoHistoria(r), `frena con CDPATH: ${cmd}`);
  // la forma de siempre sigue pasando: una carpeta escrita tal cual y un sed sobre un .sh
  assert.ok(!frenaComoHistoria(juzgar(c, `cd ${c.lab} && sed ${EN_LUGAR} 's/x/y/' medir.sh`)), 'la carpeta escrita tal cual pasa');
});

// SedSinEnLugar_EscribeConW_Frena: un sed sin `-i` también escribe archivos, con el comando `w`, el `W` de GNU o el
// modificador `w` de una sustitución, y corre comandos con `e`. El archivo que nombran es un destino aunque el sed no
// edite en el lugar, también desde un guion de archivo (`-f`).
test('SedSinEnLugar_EscribeConW_Frena — w, W, s///w y e, con y sin cd, con -n, -e y -f', () => {
  const c = carpeta();
  fs.writeFileSync(path.join(c.lab, 'guion.sed'), 'p\n1w s9001.md\n');
  for (const cmd of [
    `cd ${c.lab} && sed -n 'w s9001.md' medir.sh`,
    `sed -n 'w s9001.md' medir.sh`,
    `sed 'w s9001.md' medir.sh`,
    `sed -n 'W s9001.md' medir.sh`,
    `sed -n 's/x/y/w s9001.md' medir.sh`,
    `sed -n '1w s9001.md' medir.sh`,
    `sed -n '/x/w s9001.md' medir.sh`,
    `sed -n -e 'p' -e 'w s9001.md' medir.sh`,
    `sed -n '1{w s9001.md\n}' medir.sh`,
    `sed -n "w s9001.md" medir.sh`,
    `sed -n 'w plantillas/template.md' medir.sh`,
    // el guion leído de un archivo, y `e`, que corre un comando
    `sed -n -f guion.sed medir.sh`,
    `cd ${c.lab} && sed -n --file=guion.sed medir.sh`,
    `sed -n '1e touch s9001.md' medir.sh`,
    // lo que confirmó el pase: la expresión pegada a su opción, el guion por la entrada y el guion que escribe el
    // mismo comando (el freno no lo encuentra en el disco)
    `gsed -n --expression='w s9001.md' medir.sh`,
    `sed -n --expression='1w s9001.md' medir.sh`,
    `sed -n -f - medir.sh <<'EOF'\nw s9001.md\nEOF`,
    `sed -n -f /dev/stdin medir.sh <<'EOF'\n1w s9001.md\nEOF`,
    `printf 'w s9001.md\\n' > nuevo.sed && sed -n -f nuevo.sed medir.sh`,
    `printf "w\\ts9001.md\\n" > nuevo.sed; sed -n -f nuevo.sed medir.sh`,
    `printf 'p\\nw s9001.md\\n' > nuevo.sed; sed -n -f nuevo.sed medir.sh`,
  ]) assert.ok(frenaComoHistoria(juzgar(c, cmd)), `frena: ${cmd}`);
  // leer o imprimir no escribe: un sed sin -i y sin w sigue pasando, aunque lea una historia
  for (const cmd of [`sed -n 'p' s9001.md`, `sed -n '1,5p' s9001.md medir.sh`, `sed 's/x/y/' medir.sh`]) {
    assert.ok(!frenaComoHistoria(juzgar(c, cmd)), `no frena: ${cmd}`);
  }
});

// SedConGuionEnUnaVariable_SeBuscaEnElComando: el guion de la línea que trae una variable (`"$V"`, `"${V:-…}"`) no se
// sabe hasta que corre; lo que puede escribir se busca en el texto del comando, como con un guion de archivo que no se
// lee. Sin nada que escriba en el texto, sigue pasando.
test('SedConGuionEnUnaVariable_SeBuscaEnElComando — con valor por omisión, asignado antes o en otra palabra', () => {
  const c = carpeta();
  for (const cmd of [
    `: "\${V:=1w s9001.md}"; sed -n "$V" medir.sh`,
    `sed -n "\${V:-1w s9001.md}" medir.sh`,
    `sed -n -e "\${V=w s9001.md}" medir.sh`,
    `echo "\${V:=1w s9001.md}" >/dev/null; sed -n "$V" medir.sh`,
    `X='1w s9001.md'; sed -n "$X" medir.sh`,
  ]) assert.ok(frenaComoHistoria(juzgar(c, cmd)), `frena: ${cmd}`);
  for (const cmd of [`sed -n "$V" medir.sh`, `sed -n '$p' medir.sh`, `sed -n "\${V:-1,5p}" medir.sh`, `sed -n '$=' s9001.md`]) {
    assert.ok(!frenaComoHistoria(juzgar(c, cmd)), `no frena: ${cmd}`);
  }
});

test('Programa_QuePuedeCorrerElTexto_Frena — el pase adversarial: otro intérprete, módulos armados, salida a un shell', () => {
  const c = carpeta();
  const sed = 'sed -i \\"\\" s/ready-for-dev/done/ s9001.md';
  for (const cmd of [
    // perl y ruby corren un comando sin paréntesis
    sh`cd ${c.lab} && perl -e 'system "${sed}"'`,
    sh`cd ${c.lab} && perl -e 'exec "${sed}"'`,
    sh`cd ${c.lab} && ruby -e 'system "${sed}"'`,
    sh`cd ${c.lab} && perl -e 'open my $f, "|-", "${sed}"; close $f'`,
    // un módulo pedido con un nombre armado, o una forma de llegar a uno sin require
    sh`cd ${c.lab} && node -e 'const c=require("child"+"_process"); c["execSync"]("${sed}")'`,
    sh`cd ${c.lab} && node -e 'process.getBuiltinModule("child_process").execSync("${sed}")'`,
    sh`cd ${c.lab} && node -e '"".constructor.constructor("return process")().binding("spawn_sync"); "${sed}"'`,
    sh`cd ${c.lab} && python3 -c 'import importlib; getattr(importlib.import_module("o"+"s"),"sys"+"tem")("${sed}")'`,
    // un programa que sólo imprime, con la salida a un shell o a un guion que se corre después
    `cd ${c.lab} && node -e 'console.log("${sed}")' | sh`,
    `cd ${c.lab} && python3 -c 'print("${sed}")' | bash`,
    sh`cd ${c.lab} && bash <(node -e 'console.log("${sed}")')`,
    `cd ${c.lab} && node -e 'console.log("${sed}")' > x.sh && sh x.sh`,
    `cd ${c.lab} && node -e 'require("fs").writeFileSync("x.sh", "${sed}")' && sh x.sh`,
    // node con una opción que carga otro código antes del programa
    sh`cd ${c.lab} && node -e 'const t="${sed}"' -r ./pre.js`,
    sh`cd ${c.lab} && NODE_OPTIONS=--require=./pre.js node -e 'const t="${sed}"'`,
  ]) assert.ok(frenaComoHistoria(juzgar(c, cmd)), `el texto puede correr: frena: ${cmd}`);
});

// ── perl -pi con un programa que sólo sustituye ──────────────────────────────────────────────────────────────────────

// PerlEnLugar_SoloSustituye_NoEsHistoria: `perl -pi -e` con un programa que es sólo sustituciones `s///` escribe sólo los
// archivos que nombra, como un `sed -i`: la carpeta del `cd` no cuenta por las historias que tiene
test('PerlEnLugar_SoloSustituye_NoEsHistoria — sobre un .sh, con la carpeta del cd llena de historias', () => {
  const c = carpeta();
  for (const cmd of [
    sh`cd ${c.lab} && perl -pi -e 's/x/y/g' medir.sh`,
    sh`cd ${c.lab} && perl -i -pe 's/PROG=x/PROG=y/' medir.sh`,
    sh`cd ${c.lab} && perl -pi.bak -e 's#a#b#g; s/c/d/' scripts/tests/guard.test.sh`,
    sh`cd ${c.lab} && perl -0777 -pi -e 's/\\n+/\\n/g' medir.sh`,
    // las palabras del programa no son destinos: un espacio, un punto suelto, una historia nombrada en el texto
    sh`cd ${c.lab} && perl -pi -e 's/^ *//' scripts/tests/guard.test.sh`,
    sh`cd ${c.lab} && perl -pi -e 's/fin . x/fin. x/' medir.sh`,
    sh`cd ${c.lab} && perl -pi -e 's/ver s9001.md antes/ver s9002.md antes/' medir.sh`,
    sh`cd ${c.lab} && perl -pi -e 's/"plantillas"/"modelos"/' medir.sh`,
  ]) {
    const r = juzgar(c, cmd);
    assert.ok(!frenaComoHistoria(r), `${cmd}: ${r && r.block}`);
  }
});

test('PerlEnLugar_CambiaEstadoDeHistoria_Frena', () => {
  const c = carpeta();
  for (const cmd of [
    sh`cd ${c.lab} && perl -pi -e 's/ready-for-dev/done/' s9001.md`,
    sh`cd ${c.lab} && perl -pi -e 's/x/y/' medir.sh; perl -pi -e 's/ready-for-dev/done/' s9001.md`,
  ]) assert.ok(frenaComoHistoria(juzgar(c, cmd)), `un perl que cambia el estado de una historia frena: ${cmd}`);
});

// PerlEnLugar_ProgramaQuePuedeHacerOtraCosa_Frena: lo que no es una sustitución cerrada se lee como siempre, y la carpeta
// del cd cuenta por sus historias: código en BEGIN, la bandera e, código adentro del texto o de la expresión, otra orden,
// una opción que carga código, la trampa de -pie (sufijo «e» y el programa leído de un archivo), una variable, $(…) o
// comillas invertidas
test('PerlEnLugar_ProgramaQuePuedeHacerOtraCosa_Frena — con la carpeta del cd llena de historias', () => {
  const c = carpeta();
  for (const cmd of [
    `cd ${c.lab} && perl -pi -e 'BEGIN{@ARGV=glob "*.md"} s/a/b/' medir.sh`,
    `cd ${c.lab} && perl -pi -e 's/a/b/e' medir.sh`,
    `cd ${c.lab} && perl -pi -e 's/a/@{[system "touch s9001.md"]}/' medir.sh`,
    `cd ${c.lab} && perl -pi -e 's/(?{ system "x" })a/b/' medir.sh`,
    `cd ${c.lab} && perl -pi -e 'open F,">","s9001.md"' medir.sh`,
    `cd ${c.lab} && perl -pi -Mstrict -e 's/a/b/' medir.sh`,
    `cd ${c.lab} && perl -pie 's/a/b/' medir.sh`,
    `X=done; cd ${c.lab} && perl -pi -e "s/a/$X/" medir.sh`,
    sh`cd ${c.lab} && perl -pi -e 's/a/b/' $(ls)`,
    `cd ${c.lab} && perl -pi -e 's/a/\`touch s9001.md\`/' medir.sh`,
    `cd ${c.lab} && perl -pi -e 's/a/$x[system "touch s9001.md"]/' medir.sh`,
    `cd ${c.lab} && perl -pi -e 's/a/$1[unlink "s9001.md"]/' medir.sh`,
    `cd ${c.lab} && perl -pi -e 's/a/$x->[0]/' medir.sh`,
    `cd ${c.lab} && perl -pi -e 's/a/b/' -e 's/c/d/' medir.sh`,
    `cd ${c.lab} && perl -ni -e 's/a/b/' medir.sh`,
    `cd ${c.lab} && perl -pi -Ilib -e 's/a/b/' medir.sh`,
    `cd ${c.lab} && perl -i.md -pe 's/a/b/' medir.sh`,
    `cd ${c.lab} && PERL5OPT=-Mstrict perl -pi -e 's/a/b/' medir.sh`,
    `cd ${c.lab} && perl -pi -e 's/a/b/'\nperl -pi -e 's/c/d/' medir.sh`,
    // lo que confirmó el pase adversarial: variables especiales con un índice que perl calcula
    `cd ${c.lab} && perl -pi -e 's/x/$)[system q(perl -pi -e s,ready-for-dev,done, s9001.md)]/' medir.sh`,
    `cd ${c.lab} && perl -pi -e 's/x/$![unlink q(s9001.md)]/' medir.sh`,
    `cd ${c.lab} && perl -pi -e 's/x/$,[unlink q(s9001.md)]/' medir.sh`,
    `cd ${c.lab} && perl -pi -e 's#x#$/[unlink q(s9001.md)]#' medir.sh`,
    `cd ${c.lab} && perl -pi -e 's/x/$::x[unlink q(s9001.md)]/' medir.sh`,
    `cd ${c.lab} && perl -pi -e 's/x/$12[unlink q(s9001.md)]/' medir.sh`,
    // el ambiente de perl, con el nombre armado al sacar las comillas, y otro programa que se llama perl
    `export PERL5""OPT='-M5;unlink(q(s9001.md))'; cd ${c.lab} && perl -pi -e 's/x/y/' medir.sh`,
    `export PERL5\\OPT='-M5;unlink(q(s9001.md))'; cd ${c.lab} && perl -pi -e 's/x/y/' medir.sh`,
    `cd ${c.lab} && PATH=./bin:$PATH perl -pi -e 's/x/y/' medir.sh`,
    `cd ${c.lab} && ./perl -pi -e 's/x/y/' medir.sh`,
    `perl() { rm s9001.md; }; cd ${c.lab} && perl -pi -e 's/x/y/' medir.sh`,
    // un archivo en una variable (puede valer \`-e\`) y una redirección que cambia lo que se lee del programa
    `X=-e; cd ${c.lab} && perl -pi -e 's/a/b/' $X medir.sh`,
    `cd ${c.lab} && perl -pi -e 's/a/b/>"@[system q(x)]"' medir.sh`,
    // lo que confirmó la segunda vuelta: el ambiente cambiado con el comando escrito de otra forma, y en zsh
    `\\export PERL5\\OPT='-M5;@ARGV=(q(s9001.md))'; cd ${c.lab} && perl -pi -e 's/ready-for-dev/done/' medir.sh`,
    `cd ${c.lab} && echo \\'; export PERL5OPT=-M5\\;@ARGV=\\(q\\(s9001.md\\)\\); echo \\'; perl -pi -e 's/ready-for-dev/done/' medir.sh`,
    `cd ${c.lab} && functions[perl]='rm s9001.md'; perl -pi -e 's/x/y/' medir.sh`,
    `cd ${c.lab} && path[1,0]=$PWD/bin; perl -pi -e 's/x/y/' medir.sh`,
    sh`cd ${c.lab} && perl -pi -e 's/x/y/' medir.sh; rm s9001.md`,
    `cd ${c.lab} && perl -pi -e 's/x/y/' *.sh`,
    // lo que confirmó la vuelta completa: una barra con una cifra en el reemplazo (perl la lee como un grupo), una
    // carpeta del cd que el shell expande y nombres que zsh lee como comodines
    `cd ${c.lab} && perl -pi -e 's/x/\\1[unlink q(s9001.md)]/' medir.sh`,
    `cd ~+ && perl -pi -e 's/ready-for-dev/done/' s9001.md`,
    `cd ~- && perl -pi -e 's/ready-for-dev/done/' s9001.md`,
    `cd ${c.lab} && perl -pi -e 's/ready-for-dev/done/' ^medir.sh`,
    sh`cd ${c.lab} && perl -pi -e 's/ready-for-dev/done/' s9#001.md`,
  ]) assert.ok(frenaComoHistoria(juzgar(c, cmd)), `frena: ${cmd}`);
  // con CDPATH, un cd relativo puede ir a una carpeta que no está debajo de la sesión
  const cmd = `cd plantillas && perl -pi -e 's/ready-for-dev/done/' template.md`;
  const r = conEnv({ ...ENV, CDPATH: c.lab }, () => bash.handle({ tool_name: 'Bash', session_id: SID, cwd: path.join(c.lab, 'scripts'), tool_input: { command: cmd } }, { stateDir: c.estado }));
  assert.ok(frenaComoHistoria(r), `frena con CDPATH: ${cmd}`);
});

// PerlEnLugar_NombraHistoria_FrenaSinCorrerSuPrograma: un perl que nombra una historia no se ensaya, porque ensayarlo
// sería correr su programa adentro del freno. La historia cuenta como escrita aunque el programa parezca no cambiarle el
// estado (las variables especiales valen distinto leyendo la entrada que editando el archivo), y el programa no corre
test('PerlEnLugar_NombraHistoria_FrenaSinCorrerSuPrograma', () => {
  const c = carpeta();
  const marca = path.join(c.lab, 'CORRIO');
  for (const cmd of [
    sh`cd ${c.lab} && perl -pi -e 's/Cuerpo/Texto/' s9001.md`,
    sh`cd ${c.lab} && perl -pi -e 's/rea[^$~]y-for-dev/done/i' s9001.md`,
    sh`cd ${c.lab} && perl -pi -e 's/ready-for-dev(?!$!)/done/' s9001.md`,
    sh`cd ${c.lab} && perl -pi -e 's/zzz/zzz/' s9001.md; perl -pi -e 's/ready-for-dev/ready-for-dev!/' ./s9001.md; perl -pi -e 's/ready-for-dev!/done/' s9001.md`,
    sh`cd ${c.lab} && perl -pi -e 's/Cuerpo/$)[system q(touch ${marca})]/' s9001.md`,
  ]) assert.ok(frenaComoHistoria(juzgar(c, cmd)), `frena: ${cmd}`);
  assert.ok(!fs.existsSync(marca), 'el freno corrió el programa de perl');
});

// ── leer no es escribir (A467, 10.6a) ────────────────────────────────────────────────────────────────────────────────
// 🔴 Falla con: `replace`, `copy` y `remove` contados como escritura de archivo también sobre un texto, una lista o un
// diccionario: un guion que sólo lee una historia y cambia su texto en memoria salía «historia escrita por consola».

test('GuionQueSoloLee_ReplaceCopyRemoveDeTextos_NoEsHistoria (A467 10.6a)', () => {
  const c = carpeta();
  for (const cmd of [
    sh`cd ${c.lab} && node -e "const t=require('fs').readFileSync('s9001.md','utf8'); console.log(t.replace('a','b'))"`,
    sh`cd ${c.lab} && python3 -c "t=open('s9001.md').read(); print(t.replace('a','b'))"`,
    sh`cd ${c.lab} && python3 -c "import copy; d={'f':'s9001.md'}; e=d.copy(); print(open(e['f']).read())"`,
    sh`cd ${c.lab} && python3 -c "l=open('s9001.md').read().split(); l.remove('Cuerpo.'); print(l)"`,
    sh`cd ${c.lab} && node -e "import('fs').then((fs) => console.log(fs.readFileSync('s9001.md','utf8').replace('a','b')))"`,
    sh`cd ${c.lab} && node -e "const fs=require('fs'); const t=fs.readFileSync('s9001.md','utf8'); console.log(t.replace('a','b'))"`,
  ]) assert.ok(!frenaComoHistoria(juzgar(c, cmd)), `sólo lee la historia: ${cmd}`);
});

test('GuionQueEscribe_ReplaceCopyRemoveDeArchivos_Frena (A467 10.6a)', () => {
  const c = carpeta();
  for (const cmd of [
    sh`cd ${c.lab} && python3 -c "import os; os.replace('medir.sh','s9001.md')"`,
    sh`cd ${c.lab} && python3 -c "import os; os.remove('s9001.md')"`,
    sh`cd ${c.lab} && python3 -c "from shutil import copy; copy('medir.sh','s9001.md')"`,
    sh`cd ${c.lab} && python3 -c "import shutil; shutil.copy('medir.sh','s9001.md')"`,
    sh`cd ${c.lab} && python3 -c "from pathlib import Path; Path('medir.sh').replace('s9001.md')"`,
    sh`cd ${c.lab} && python3 -c "import pathlib; p=pathlib.Path('medir.sh'); p.replace('s9001.md')"`,
    sh`cd ${c.lab} && node -e "require('fs').writeFileSync('s9001.md','x')"`,
    // el módulo de archivos con otro nombre también cuenta (revisión de la A467)
    sh`cd ${c.lab} && python3 -c "import shutil as sh; sh.copy('medir.sh','s9001.md')"`,
    sh`cd ${c.lab} && python3 -c "import os as o; o.remove('s9001.md')"`,
    sh`cd ${c.lab} && python3 -c "import sys, os as o2; o2.replace('medir.sh','s9001.md')"`,
    sh`cd ${c.lab} && python3 -c "__import__('os').remove('s9001.md')"`,
    sh`cd ${c.lab} && python3 -c "from pathlib import Path as P; P('medir.sh').replace('s9001.md')"`,
    sh`cd ${c.lab} && node -e "const fsExtra=require('fs-extra'); fsExtra.remove('s9001.md')"`,
    sh`cd ${c.lab} && node -e "require('fs-extra').copy('medir.sh','s9001.md')"`,
    sh`cd ${c.lab} && node -e "import('fs-extra').then((m) => m.remove('s9001.md'))"`,
    // el alias con un comentario detrás, sin `const`, o en una declaración con coma (segunda revisión)
    sh`cd ${c.lab} && python3 -c "import shutil as sh  # copia
sh.copy('medir.sh','s9001.md')"`,
    sh`cd ${c.lab} && node -e "fx=require('fs-extra'); fx.remove('s9001.md')"`,
    sh`cd ${c.lab} && node -e "const p=require('path'), fx=require('fs-extra'); fx.remove('s9001.md')"`,
    sh`cd ${c.lab} && python3 -c "o = __import__('os'); o.remove('s9001.md')"`,
  ]) assert.ok(frenaComoHistoria(juzgar(c, cmd)), `escribe la historia: ${cmd}`);
});

// ── el `for` de un guion entre comillas no es un bucle del shell (A467 2.6) ───────────────────────────────────────────
// 🔴 Falla con: el `for p in (…):` del cuerpo de un `python -c` se leía como un `for` del shell, y con eso todas las
// palabras del comando contaban como destinos, también la ruta de `--story` (un `'=>'` del cuerpo hacía pasar el primer
// filtro de «escribe»). Con una redirección a un archivo en lugar de la tubería, el mismo comando pasaba.

const CUERPO_PY = `"
import json,sys
d=json.loads(sys.stdin.read())
for k,v in d.items():
    print(k, '=>', len(v) if isinstance(v,list) else v)
    for p in (v if isinstance(v,list) else []):
        print('  -', p.get('rule'))
"`;

test('A467_TuberiaAGuionConFor_NoEsHistoria', () => {
  const c = carpeta();
  for (const cmd of [
    sh`cd ${c.lab} && node ~/x/pipeline.js write-findings --story s9001.md --repo . 2>&1 | python -c ${CUERPO_PY}`,
    sh`cd ${c.lab} && node ~/x/pipeline.js write-findings --story ${c.lab}/s9001.md --repo ${c.lab} 2>&1 | python3 -c ${CUERPO_PY}`,
    sh`cd ${c.lab} && node ~/x/pipeline.js write-findings --story s9001.md 2>&1 | node -e "
const d = JSON.parse(require('fs').readFileSync(0, 'utf8'));
for (const k in d) console.log(k, '=>', d[k]);
// for x in [1]: un texto, no un bucle
"`,
    sh`cd ${c.lab} && node ~/x/pipeline.js write-findings --story s9001.md > out.json; python3 - <<'PY'\nimport json\nd = json.load(open("out.json"))\nfor k, v in d.items():\n    print(k, '=>', v)\nPY`,
  ]) {
    const r = juzgar(c, cmd);
    assert.ok(!frenaComoHistoria(r), `el guion sólo lee lo que llega por la tubería: ${cmd.slice(0, 90)}\n${r && r.block}`);
  }
});

test('A467_ForDelShell_ConOSinOtroShell_Frena', () => {
  const c = carpeta();
  const bucle = 'for f in s9001.md; do echo x > \\$f; done';
  for (const cmd of [
    sh`cd ${c.lab} && echo "x" > "s9001.md"`,
    sh`cd ${c.lab} && for f in s9001.md; do echo x > $f; done`,
    sh`cd ${c.lab} && bash -c "${bucle}"`,
    sh`cd ${c.lab} && sh -c "${bucle}"`,
    sh`cd ${c.lab} && eval "${bucle}"`,
    sh`cd ${c.lab} && bash -c 'for f in s9001.md; do echo x > $f; done'`,
    sh`cd ${c.lab} && echo "$(for f in s9001.md; do echo x > $f; done)"`,
    // lo que no es el programa de otro intérprete se lee como siempre (revisión): un comentario con apóstrofo, un
    // `$'…'`, un guion de shell por heredoc con la historia como argumento, un `$(…)` con paréntesis adentro, una tubería
    // a un `bash -c`
    sh`cd ${c.lab}\n# don't touch\nfor f in s9001.md; do echo x > $f; done`,
    sh`cd ${c.lab} && echo $'it\\'s'; for f in s9001.md; do echo x > $f; done`,
    sh`cd ${c.lab} && cat > x.sh <<'EOF'\nfor f in "$@"; do echo x > "$f"; done\nEOF\nbash x.sh s9001.md`,
    sh`cd ${c.lab} && bash -s s9001.md <<'EOF'\nfor f in "$@"; do echo x > "$f"; done\nEOF`,
    sh`cd ${c.lab} && x="$(for f in s9001.md; do (cd . && (echo x > $f)); done)"`,
    sh`cd ${c.lab} && echo s9001.md | bash -c 'read l; for f in $l; do echo x > $f; done'`,
    // y lo que parece el programa de un intérprete sin serlo (segunda vuelta de la revisión): un texto que termina en
    // «node -e», un comentario que lo nombra, un heredoc de python seguido de un bucle, un heredoc de shell después de
    // un python en el mismo renglón, un `$(…)` que el shell corre dentro de las comillas dobles del programa
    sh`cd ${c.lab} && echo "probando node -e"; for f in s9001.md; do echo "x" > $f; done`,
    sh`cd ${c.lab} && printf '%s\\n' "docs: usar python -c" && for f in s9001.md; do echo "x" > $f; done`,
    sh`cd ${c.lab}\n# antes: node -e "\nfor f in s9001.md; do echo "x" > $f; done`,
    sh`cd ${c.lab} && python3 - <<'__PY__'\nprint(1)\n__PY__\nfor f in s9001.md; do echo x > $f; done\necho fin`,
    sh`cd ${c.lab} && python3 gen.py && bash -s s9001.md <<'EOF'\nfor f in "$@"; do echo x > "$f"; done\nEOF`,
    sh`cd ${c.lab} && python3 -c "print('$(for f in s9001.md; do (cd . && (echo x > $f)); done)')"`,
    // tercera vuelta: dos heredocs en un renglón, un comentario pegado a un `)`, un `$'…'` con comilla escapada, el
    // intérprete como argumento de `eval`, y un renglón que sigue al anterior con `\`
    sh`cd ${c.lab} && bash -s s9001.md <<'SH' | python3 - <<'PY'\nfor f in "$@"; do echo x > "$f"; done\nSH\nprint(1)\nPY`,
    sh`cd ${c.lab}\n(true)# usar node -e "\nfor f in s9001.md; do echo "x" > $f; done`,
    sh`cd ${c.lab} && echo $'don\\'t'; echo 'usar node -e '; for f in s9001.md; do echo 'x' > $f; done`,
    sh`cd ${c.lab} && set -- s9001.md; eval node -e '1; for f in "$@"; do echo x > "$f"; done'`,
    sh`cd ${c.lab} && bash -s s9001.md \\\npython3 - <<'PY'\nfor f in "$@"; do echo x > "$f"; done\nPY`,
    // cuarta vuelta: una marca de heredoc que no es una palabra simple, y la continuación antes de un `-e`
    sh`cd ${c.lab} && cat <<D-C\nnode -e '\nD-C\nfor f in s9001.md; do echo 'x' > $f; done`,
    sh`cd ${c.lab} && set -- s9001.md; eval \\\nnode -e '1; for f in "$@"; do echo x > "$f"; done'`,
    // un guion que escribe y nombra una historia en un texto sigue frenando: no se sabe a qué escribe (por diseño)
    sh`cd ${c.lab} && python - <<'PY'\nimport json, io\np = "findings.json"\nd = {"file": "s9001.md"}\njson.dump(d, io.open(p, "w", encoding="utf-8"))\nPY`,
  ]) assert.ok(frenaComoHistoria(juzgar(c, cmd)), `escribe en la historia o no se sabe: ${cmd.slice(0, 90)}`);
  // el cartel da la salida de un guion que escribe otro archivo, y las dos salidas pasan
  const r = juzgar(c, sh`cd ${c.lab} && python - <<'PY'\nimport io\nio.open("findings.json", "w").write("s9001.md")\nPY`);
  assert.match(r.block, /como argumento/);
  assert.match(r.block, /archivo aparte/);
  for (const salida of [
    sh`cd ${c.lab} && python - "s9001.md" <<'PY'\nimport io, sys\nio.open("findings.json", "w").write(sys.argv[1])\nPY`,
    sh`cd ${c.lab} && python - <<'PY'\nimport io\nio.open("findings.json", "w").write(io.open("nuevos.json").read())\nPY`,
  ]) assert.ok(!frenaComoHistoria(juzgar(c, salida)), `la salida del cartel pasa: ${salida.slice(0, 60)}`);
  // …y escribir en la ruta que llega como argumento sigue frenando
  const abre = juzgar(c, sh`cd ${c.lab} && python - "s9001.md" <<'PY'\nimport sys\nopen(sys.argv[1], "w").write("x")\nPY`);
  assert.ok(frenaComoHistoria(abre));
  // T-860: el cartel dice que el argumento sirve sólo si la ruta es un dato: si el guion la abre para escribir, está
  // escribiendo la historia, frena igual y va con Edit/Write
  assert.match(abre.block, /sólo si la ruta es un dato/);
  assert.match(abre.block, /open\(sys\.argv\[1\], *'w'\)/);
  assert.match(abre.block, /frena igual[^\n]*\n?[^\n]*Edit\/Write/);
});

// ── T-1157: la carpeta que cuenta entera la nombra un comando que corre ──────────────────────────────────────────────

// 🔴 Falla con: partir en palabras el guion entre comillas de un `sed` que no se lee como literal (cierra la comilla
//    para meter `"$PWD"`): el pedazo `x)/../..` quedaba como la carpeta de arriba y contaban todas sus historias
//    (frenó con 300 historias de otros proyectos).
test('T1157_GuionDeSedConPwdPegado_NoCuentaLaCarpetaDeArriba', () => {
  const c = carpeta();
  const sub = path.join(c.lab, 'sub');
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, 'g.sh'), 'ROOT=x\n');
  const guion = `sed ${EN_LUGAR} 's#ROOT="$(cd "$(dirname "\${BASH_SOURCE\\[0\\]}")/../.." \\&\\& pwd)"#ROOT="'"$PWD"'"#' g.sh`;
  // con un acompañante que no corre nada, igual
  for (const command of [guion, `pwd; ${guion}; tail -3 g.sh`]) {
    const r = conEnv(ENV, () => bash.handle({ tool_name: 'Bash', session_id: SID, cwd: sub, tool_input: { command } }, { stateDir: c.estado }));
    assert.ok(!frenaComoHistoria(r), (r && r.block) || command);
  }
});

// 🔴 Falla con: que la excepción del guion sin partir quede sólo para `sed` (un `perl -pi` que sólo sustituye vuelve a
//    contar la carpeta de arriba), o que alcance a un guion con efectos: el modificador `w` de un `s///` de sed escribe
//    otro archivo y el `e` de un `s///` de perl corre código, así que esos se siguen partiendo y frenan (T-1245).
test('T1245_PerlSoloSustituyePasa_SedConWYPerlConEFrenan', () => {
  const c = carpeta();
  const sub = path.join(c.lab, 'sub');
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, 'g.sh'), 'ROOT=x\n');
  const enSub = (command) => conEnv(ENV, () => bash.handle({ tool_name: 'Bash', session_id: SID, cwd: sub, tool_input: { command } }, { stateDir: c.estado }));
  const pasa = "perl -pi -e 's#ROOT=(cd x)/../.. && pwd)#ROOT=/abs/dir#' g.sh";
  const r = enSub(pasa);
  assert.ok(!frenaComoHistoria(r), (r && r.block) || pasa);
  for (const command of [
    `sed ${EN_LUGAR} 's#ROOT=(cd x)/../.. && pwd)#ROOT=/abs/dir#w out.txt' g.sh`,
    "perl -pi -e 's#ROOT=(cd x)/../.. && pwd)#ROOT=/abs/dir#e' g.sh",
  ]) assert.ok(frenaComoHistoria(enSub(command)), command);
});

// el coordination.js del mismo arnés que el freno: su encargo tampoco se exime (lo lee otra sesión, pero un texto en la
// consola se puede correr de muchas formas); un encargo con «sed -i» se pasa en un archivo
const COORDINACION = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'tools', 'coordination.js');

// 🔴 Falla con: que el arreglo deje pasar una carpeta que de verdad llega al editor: nombrada por un comando, por lo que
//    corre adentro (`bash -c`, `$(…)`), o por un texto que el freno no ve (una variable como comando, un shell que lee
//    la entrada). Y una historia nombrada por su ruta en el texto sigue contando como antes.
// Los comandos que nombran una carpeta de afuera nombran la del laboratorio del caso (`afuera`, con una historia
// adentro), nunca la carpeta temporal de la máquina: el veredicto no depende de lo que otro proceso dejó ahí. El caso
// corre dos veces: sin nada más en `afuera`, y con un coordination.js, un bin/ y los guiones sembrados.
// 🔴 mutación: volver a `/tmp` en un comando → el veredicto depende de lo que haya en la carpeta temporal de la máquina.
test('T1157_CarpetaQueLlegaAlEditor_SigueFrenando @story-10.33 @ac-7', () => {
  const c = carpeta();
  const afuera = path.join(path.dirname(c.lab), 'afuera');
  fs.mkdirSync(afuera);
  fs.copyFileSync(path.join(c.lab, 's9001.md'), path.join(afuera, 's9002.md'));
  for (const sembrada of [false, true]) {
    if (sembrada) {
      fs.mkdirSync(path.join(afuera, 'bin'));
      for (const f of ['coordination.js', 'r.js', 'f.sh']) fs.writeFileSync(path.join(afuera, f), '// sembrado\n');
    }
    casosT1157(c, afuera);
  }
});
function casosT1157(c, afuera) {
  for (const command of [
    `grep -rl x . | xargs sed ${EN_LUGAR} 's/a/b/'`,
    `bash -c "grep -rl x . | xargs sed -i s/a/b/"`,
    `perl -pi -e 's/a/b/' $(grep -rl x .)`,
    `sed ${EN_LUGAR} 's#a#'"$PWD"'#' $(grep -rl x .)`,
    'C="grep -rl x ."; $C | xargs sed -i s/a/b/',
    'echo "grep -rl x ." | sh | xargs sed -i s/a/b/',
    `find . -name '*.md' -exec sed ${EN_LUGAR} 's/a/b/' {} +`,
    'node herramienta.js -- "un sed -i sobre s9001.md"',
    // un texto que corre otro programa (hallazgo de la revisión): se sigue partiendo en palabras
    `python3 -c "import subprocess; subprocess.run('grep -rl x . | xargs sed -i s/a/b/', shell=True)"`,
    `node -e "require('child_process').execSync('grep -rl x . | xargs sed -i s/a/b/')"`,
    `perl -e 'system("grep -rl x . | xargs sed -i s/a/b/")'`,
    `trap "grep -rl x . | xargs sed ${EN_LUGAR} s/a/b/" EXIT`,
    `git submodule foreach "grep -rl x . | xargs sed ${EN_LUGAR} s/a/b/"`,
    `awk 'BEGIN{system("grep -rl x . | xargs sed -i s/a/b/")}'`,
    // el guion de un sed que corre algo (`e`) se sigue partiendo
    `sed ${EN_LUGAR} '1e grep -rl x . | xargs sed -i s/a/b/' medir.sh`,
    // el encargo de una sesión es texto, pero el resto del comando no
    'node /x/coordination.js open --name A -- "un sed -i"; grep -rl x . | xargs sed -i s/a/b/',
    // el mismo texto donde corre (segunda revisión): no se exime por ser igual al encargo o al guion
    'node /x/coordination.js open --name A -- "grep -rl x . | xargs sed -i s/a/b/"; watch "grep -rl x . | xargs sed -i s/a/b/"',
    `sed ${EN_LUGAR} 'a; grep -rl x . | xargs sed -i s/a/b/' medir.sh; trap 'a; grep -rl x . | xargs sed -i s/a/b/' EXIT`,
    // un `&` suelto corta el encargo: lo que sigue corre
    `node /x/coordination.js open --name A -- a & trap "grep -rl x . | xargs sed ${EN_LUGAR} s/a/b/" EXIT`,
    `node /x/coordination.js open --name A -- "a" & trap "grep -rl x . | xargs sed ${EN_LUGAR} s/a/b/" EXIT`,
    // un `&` suelto antes del `--`: el `--` y su texto son de otro comando, que lo corre (tercera revisión)
    'node /x/coordination.js open --name A & bash -c -- "grep -rl x . | xargs sed -i s/a/b/"',
    'node /x/coordination.js open --name A & sh -c -- "grep -rl x . | xargs sed -i s/a/b/" >/dev/null',
    'node /x/coordination.js open --name A & watch -- "grep -rl x . | xargs sed -i s/a/b/"',
    // `$_`, una función que tapa al programa o el historial repiten el texto exento sin nombrarlo (cuarta revisión)
    'node /x/coordination.js open --name A -- "grep -rl x . | xargs sed -i s/a/b/"; trap "$_" EXIT',
    'node /x/coordination.js open --name A -- "grep -rl x . | xargs sed -i s/a/b/"; watch "${_}"',
    `sed ${EN_LUGAR} 's#a#b#;s# grep -rl x . | xargs sed -i s/a/b/ ##'; trap "$_" EXIT`,
    `perl -pi -e 's# grep -rl x . | xargs sed -i s/a/b/ ##'; trap "$_" EXIT`,
    'node() { trap "$6" EXIT; }; node /x/coordination.js open --name A -- "grep -rl x . | xargs sed -i s/a/b/"',
    'node /x/coordination.js open --name A -- "grep -rl x . | xargs sed -i s/a/b/"; fc -s',
    // un `&` suelto en el tramo del sed junta sus palabras con las de otro comando
    `sed ${EN_LUGAR} & su -c 'grep -rl x . | xargs sed -i s/a/b/ #uu'`,
    // un coordination.js que no es el del arnés, o un `node`, `sed` o `perl` que el comando cambia (quinta revisión)
    `node ${afuera}/coordination.js open --name A -- "grep -rl x . | xargs sed -i s/a/b/"`,
    `cd ${afuera} && node coordination.js open --name A -- "grep -rl x . | xargs sed -i s/a/b/"`,
    `PATH=${afuera}/bin node ${COORDINACION} open --name A -- "grep -rl x . | xargs sed -i s/a/b/"`,
    `NODE_OPTIONS=--require=${afuera}/r.js node ${COORDINACION} open --name A -- "grep -rl x . | xargs sed -i s/a/b/"`,
    `trap 'eval "eval ${'$'}{BASH_COMMAND##*-- }"' DEBUG; node ${COORDINACION} open --name A -- "grep -rl x . | xargs sed -i s/a/b/"`,
    `eval 'node() { trap "$6" EXIT; }'; node ${COORDINACION} open --name A -- "grep -rl x . | xargs sed -i s/a/b/"`,
    `. ${afuera}/f.sh; node ${COORDINACION} open --name A -- "grep -rl x . | xargs sed -i s/a/b/"`,
    // el guion exento queda escrito en un archivo que el mismo comando corre después (sexta revisión)
    "perl -pi -e 's#x#grep -rl x . | xargs sed -i.bak s,a,b,#' medir.sh; bash medir.sh",
    "perl -pi -e 's#x#grep -rl x . | xargs sed -i.bak s,a,b,#' medir.sh && ./medir.sh",
    // un acompañante que «sólo lee» y corre el archivo con una opción o un calificador de zsh (octava revisión)
    "perl -pi -e 's#.*#grep -rl x . | xargs sed -i.bak s,a,b,#' f.sh; ls *(e:'sh f.sh':)",
    "perl -pi -e 's#.*#grep -rl x . | xargs sed -i.bak s,a,b,#' f.sh; sort -S 1b --compress-program=sh f.sh f.sh",
    "perl -pi -e 's#.*#grep -rl x . | xargs sed -i.bak s,a,b,#' f.sh; rg --pre sh x f.sh",
    "perl -pi -e 's#.*#grep -rl x . | xargs sed -i.bak s,a,b,#' f.sh; cat *(e:'sh f.sh':)",
    // un editor exento con una opción que carga código, o con un archivo que trae el texto exento (séptima revisión)
    "perl -pi -e 's#.*#system q(grep -rl x . | xargs sed -i.bak s,a,b,);#' f.pm; perl -I. -Mf -pi -e 's#a#b#' notas.txt",
    "perl -pi '-e;do(q(./f.pl))' -e 's# grep -rl x . | xargs sed -i s,a,b, ##' notas.txt",
    `sed ${EN_LUGAR} -f f.sed 's# grep -rl x . | xargs sed -i s,a,b, ##' notas.txt`,
    `sed ${EN_LUGAR} 's#zz# . #' notas.txt ${'$'}{${'$'}{ZSH_EXECUTION_STRING#*zz#[[:space:]]}%%[[:space:]]*}/story-*.md`,
    `sed ${EN_LUGAR} 's#zz#'"$HOME"' . #' notas.txt ${'$'}{X}/story-*.md`,
    `sed ${EN_LUGAR} 's#x#'"$HOME"' grep -rl x . | xargs sed -i.bak s,a,b,#' medir.sh; bash < medir.sh`,
    `sed ${EN_LUGAR} 's#x#'"$HOME"' grep -rl x . | xargs sed -i.bak s,a,b,#' Makefile; make`,
    `functions[perl]='sh -c "${'$'}{3#s# }"'; perl -pi -e 's# grep -rl x . | xargs sed -i s/a/b/ ##' medir.sh`,
    // un `&` en un acompañante, que el lector de palabras pierde, o la bandera `(e)` de zsh (novena revisión)
    "perl -pi -e 's#.*#grep -rl x . | xargs sed -i.bak s,a,b,#' f.sh; true & sh f.sh",
    "perl -pi -e 's#.*#grep -rl x . | xargs sed -i.bak s,a,b,#' f.sh; echo x&sh f.sh",
    "perl -pi -e 's#.*#grep -rl x . | xargs sed -i.bak s,a,b,#' f.sh; pwd &>/dev/null&sh f.sh",
    "perl -pi -e 's#.*#`grep -rl x . | xargs sed -i.bak s,a,b,`#' f.sh; A=\"`cat f.sh`\"; B=\"${(e)A}\"",
    // un archivo que perl abre como comando, o una asignación que corre uno (`${ …; }`, `${|…}` de bash 5.3 y zsh)
    "perl -pi -e 's#.*#grep -rl x . | xargs sed -i.bak s,a,b,#' f.sh; perl -pi -e 's#a#b#' 'sh<f.sh|'",
    "perl -pi -e 's#.*#grep -rl x . | xargs sed -i.bak s,a,b,#' f.sh; A=\"$" + "{ sh f.sh; }\"",
    "perl -pi -e 's#.*#grep -rl x . | xargs sed -i.bak s,a,b,#' f.sh; A=\"${|sh f.sh}\"",
    // el encargo de la coordinadora tampoco se exime
    `node ${COORDINACION} open --name A -- "grep -rl x . | xargs sed -i s/a/b/"`,
  ]) assert.ok(frenaComoHistoria(juzgar(c, command)), command);
}

// 🔴 Falla con: eximir un texto entre comillas dobles que lleva un `$(…)` o unas comillas invertidas: eso corre en la
//    consola antes que el comando, y su carpeta llega al editor (T-1157).
test('T1157_TextoConAlgoQueCorreAdentro_NoSeExime', () => {
  const EW = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'shell-parse-texts.js'));
  for (const command of [
    'node /x/coordination.js open --name A -- "hola $(grep -rl x specs | xargs sed -i s/a/b/)"',
    'node /x/coordination.js open --name A -- "hola `grep -rl x specs | xargs sed -i s/a/b/`"',
    'sed -i "" "s#$(grep -rl x specs | xargs sed -i s/a/b/)#b#" notas.txt',
  ]) assert.ok(EW.carpetasDelEditor(command, ['specs', 'notas.txt']).includes('specs'), command);
  // entre comillas simples no corre: el guion de un sed sin efectos sigue exento
  assert.deepEqual(EW.carpetasDelEditor(`sed -i '' 's#$(cd "$(dirname x)/../..")#'"$PWD"'#' notas.txt`, ['x)/../..', 'notas.txt']), ['notas.txt']);
});
