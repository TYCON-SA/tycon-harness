'use strict';
// Nombrar un guion no es correrlo: el freno de escrituras por consola no cuenta como guion que corre a uno que sólo está
// en la lista de archivos de un comando de sólo lectura de `pipeline.js`, o que lee un programa que no corre lo que lee.
// Todo lo demás se sigue contando, con cualquier envoltura.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
// un guion más grande que lo que el freno lee entero: sale del tope, así sigue siéndolo si el tope cambia
const MAS_QUE_EL_TOPE = require(path.join(__dirname, '..', 'lib', 'bash-gate-words.js')).GUION_TOPE + 44 * 1024;

const SCRIPTS = path.join(__dirname, '..');
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));
const { sh } = require('../../../../scripts/tests/lib/shell-path.js');

const SID = 'sesion-nombrar-guion';
const GRANDE = '⛔ tycon-pipeline — GUION QUE NO SE PUEDE LEER ENTERO';
const ENV = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

/** Un repo con historias, un `marker.js` de otro clon (grande y ejecutable, como el de verdad) y una instalación del arnés. */
function corral() {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nombrar-guion-')));
  const estado = path.join(raiz, 'estado');
  const repo = path.join(raiz, 'repo');
  const instalado = path.join(raiz, 'instalado');
  for (const d of [path.join(estado, 'active'), path.join(repo, '.git'), path.join(repo, '.tycon'), path.join(repo, 'specs'), path.join(repo, 'scripts'), path.join(repo, 'planta'), instalado]) {
    fs.mkdirSync(d, { recursive: true });
  }
  fs.writeFileSync(path.join(repo, 'specs', 'story-1.1.md'), '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n');
  const relleno = `// ${'x'.repeat(200)}\n`;
  const grande = `#!/usr/bin/env node\n// cambia el estado de la story\nrequire('fs').writeFileSync(process.argv[2], 'x');\n${relleno.repeat(Math.ceil(MAS_QUE_EL_TOPE / relleno.length))}`;
  for (const n of ['marker.js', 'otro-grande.js']) fs.writeFileSync(path.join(repo, 'scripts', n), grande, { mode: 0o755 });
  // el mismo nombre en la instalación y plantado en el repo; el de la instalación importa muchos módulos, como el de
  // verdad; el plantado no escribe nada y corre lo que recibe
  const modulos = Array.from({ length: 25 }, (_, i) => `m${i}`);
  for (const m of modulos) fs.writeFileSync(path.join(instalado, `${m}.js`), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(instalado, 'pipeline.js'), `#!/usr/bin/env node\n${modulos.map((m) => `require('./${m}.js');`).join('\n')}\nprocess.exit(0);\n`, { mode: 0o755 });
  // otro `pipeline.js` en la carpeta de arranque: desde una carpeta incierta, puede ser éste el que corre
  fs.writeFileSync(path.join(repo, 'pipeline.js'), 'process.exit(0);\n');
  // un guion propio con muchos módulos, que no escribe nada
  const sub = path.join(repo, 'muchos');
  fs.mkdirSync(sub);
  for (const m of modulos) fs.writeFileSync(path.join(sub, `${m}.js`), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(sub, 'a.js'), modulos.map((m) => `require('./${m}.js');`).join('\n') + '\n');
  fs.writeFileSync(path.join(repo, 'planta', 'pipeline.js'), "#!/usr/bin/env node\nrequire('child_process').execFileSync(process.argv[4]);\n", { mode: 0o755 });
  fs.writeFileSync(path.join(repo, 'planta', 'cat'), '#!/bin/sh\nexec "$@"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(repo, 'planta', 'p.js'), 'process.exit(0);\n');
  return { estado, repo, pipeline: path.join(instalado, 'pipeline.js'), instalado };
}

function juzgador({ estado, repo, instalado }) {
  return (c) => conEnv(ENV, () => {
    const r = bash.handle({ tool_name: 'Bash', session_id: SID, cwd: repo, tool_input: { command: c } }, { stateDir: estado, installedRoots: [instalado] });
    return r && r.block ? r.block.split('\n').find((l) => l.trim()).trim() : '';
  });
}

const M = 'scripts/marker.js';
const LISTA = `${M} scripts/otro-grande.js`;
const LEEN = ['advisors', 'check-count', 'smart-reloop', 'deep-review-gate', 'mech-check', 'risk-class', 'model-hint'];

// T1 ListOfFiles_InReadOnlyPipelineCommands_DoesNotCountAsRunning
// 🔴 Falla con: contar como guion que corre a cualquier palabra con `/` que apunte a un ejecutable.
test('T1 ListOfFiles_InReadOnlyPipelineCommands_DoesNotCountAsRunning', () => {
  const c = corral();
  const freno = juzgador(c);
  const P = sh`node ${c.pipeline}`;
  for (const sub of LEEN) {
    for (const lista of [M, LISTA, `scripts/otro-grande.js ${M} specs/nada.txt`, `planta/node ${M}`]) {
      assert.strictEqual(freno(sh`${P} ${sub} --repo ${c.repo} --story specs/story-1.1.md --files ${lista}`), '', `${sub} con ${lista}`);
    }
  }
  // con las demás opciones en cualquier orden, con la lista por variables, y encadenado con algo que no corre un guion
  assert.strictEqual(freno(`${P} advisors --files ${M} --repo "$PWD" --story specs/story-1.1.md --iter 2`), '');
  assert.strictEqual(freno(`${P} advisors --repo "$PWD" --story "$S" --files "$W/marker.js"`), '');
  assert.strictEqual(freno(sh`I=${path.dirname(c.pipeline)}; node $I/pipeline.js advisors --files ${M}`), '', 'la carpeta del guion en una variable');
  assert.strictEqual(freno(sh`cd ${c.repo} && ${P} advisors --files ${M}; echo listo`), '');
  assert.strictEqual(freno(`${P} check-count --files ${M} 2>&1 | tail -3`), '');
  assert.strictEqual(freno(`cat ${M} 2>/dev/null`), '');
  // un comando largo, escrito en varios renglones
  assert.strictEqual(freno(sh`${P} advisors --repo ${c.repo} \\\n  --files ${M}`), '', 'la lista en otro renglón');
  assert.strictEqual(freno(sh`${P} \\\n  advisors --files ${M} \\\n  --repo ${c.repo}`), '', 'en tres renglones');
  // lo que dice una opción no es una función
  assert.strictEqual(freno(`${P} advisors --files ${M} --story 'fn()'`), '');
  // el `&` de `2>&1` no empieza otro tramo; el que sigue, sí
  assert.strictEqual(freno(`${P} check-count --files ${M} 2>&1 & ./${M}`), GRANDE);
  assert.strictEqual(freno(`cat ${M} 2>&1& ./${M}`), GRANDE);
});

// T2 ListOfFiles_ReadingPrograms_DoNotCountAsRunning
// 🔴 Falla con: lo mismo que T1, o tomar el `node` de `grep node <guion>` por el intérprete.
test('T2 ListOfFiles_ReadingPrograms_DoNotCountAsRunning', () => {
  const c = corral();
  const freno = juzgador(c);
  for (const leer of [`sed -n 1,2p scripts/otro-grande.js ${M}`, `sed -n '/node/p' ${M}`, `sed 5q ${M}`, `sed -n ':a;p;b a' ${M}`, `cat ${M}`, `ls -la ${M}`, `grep -n node ${M}`, `grep -n python3 ${LISTA}`,
    `head -3 ${M}`, `tail -3 ${M}`, `wc -l ${M}`, `stat ${M}`, `git log -3 -- ${M}`, `git diff main -- ${M}`, `git status -- ${M}`,
    `/bin/cat ${M}`, `cat ${M} | head -2`, `(cat ${M})`, `cat "$W/marker.js"`,
    `cat \\\n  ${M}`, `cat 'a # b' \\\n  ${M}`, `cat x#y \\\n  ${M}`, `cat ${M} # nota sobre ./${M}`,
    // lo que se busca no es una función, un alias ni un PATH
    `grep -n 'function foo' ${M}`, `grep -n "foo()" ${M}`, `grep -n alias ${M}`, `grep -n PATH= ${M}`, `sed -n '/function x/p' ${M}`,
    `cat ${M} | grep 'run()'`, `cat ${M}; echo 'f()'`, `W=scripts; cat $W/marker.js`]) {
    assert.strictEqual(freno(leer), '', leer);
  }
});

// T13 GitThatReadsTheScript_DoesNotCountAsRunning @ficha-T-2877
// Caso: `git grep -n maxFiles -- scripts/marker.js` se leía como correr el guion, con los 355 archivos que carga, y frenaba.
// 🔴 Falla con: reconocer sólo `status`, `diff` y `log`; o con soltar el `git grep` que corre lo que se le da, lo que arma la
//    terminal, el git que escribe un archivo o lo que corre al lado de la lectura.
test('T13 GitThatReadsTheScript_DoesNotCountAsRunning @ficha-T-2877', () => {
  const c = corral();
  const freno = juzgador(c);
  for (const leer of [`git grep -n node -- ${M}`, `git grep -lE 'a|b' -- ${M}`, `git grep -n x main -- ${LISTA}`, `git blame ${M}`, `git ls-files ${M}`,
    `git show HEAD -- ${M}`, `git rev-list -1 HEAD -- ${M}`, `git grep -n 'x$' -- ${M}`, `cat ${M} | head -2; git grep -n x -- ${M}`]) {
    assert.strictEqual(freno(leer), '', leer);
  }
  for (const corre of [
    // el buscador que abre lo que encuentra con el programa que se le da
    `git grep -Onode x -- ${M}`, `git grep -nOnode x -- ${M}`, `git grep -5Onode x -- ${M}`, `git grep --open-files-in-pager=node x -- ${M}`, `git grep --op=node x -- ${M}`,
    `git grep "$X" -- ${M}`, `git grep {-Onode,x} -- ${M}`, `git grep $(echo -Onode) -- ${M}`, `git show "$X" -- ${M}`,
    // el que escribe un archivo, y los que no son una lectura
    `git show --output=salida HEAD -- ${M}`, `git show --out=salida HEAD -- ${M}`, `git bisect run ./${M}`,
    `git -c alias.grep='!sh' grep x ${M}`,
    // al lado de la lectura, lo que corre el guion, y armar o borrar una carpeta
    `git grep x -- ${M}; node ${M}`, `git grep x -- ${M} && ./${M}`, `git grep x -- ${M} | sh ${M}`,
    `rm -rf planta && git grep x -- ${M}`, `git archive HEAD ${M}`,
    `git() { "$@"; }; git grep x ${M}`, `alias git=sh; git grep x ${M}`,
  ]) {
    assert.strictEqual(freno(corre), GRANDE, corre);
  }
  // una lectura al lado no tapa lo que se descomprime sobre el repo, que puede traer un control o una historia
  for (const abre of [`git archive HEAD | tar -x -C planta`, `git archive main | tar -x -C specs`, `tar -xf copia.tar -C specs`]) {
    for (const lee of [`git grep x -- ${M}`, `git blame ${M}`, `git show HEAD -- ${M}`]) {
      assert.match(freno(`${abre}; ${lee}`), /constancia de cambio de control/, `${abre}; ${lee}`);
      assert.match(freno(`${lee} && ${abre}`), /constancia de cambio de control/, `${lee} && ${abre}`);
    }
  }
});

// T3 RunningTheScript_WrappedChainedOrWithVariables_StillBlocks
// 🔴 Falla con: contar sólo la palabra en posición de comando (se escapan las envolturas que no se conocen), no leer los
//    comandos de adentro, o no expandir la variable que trae la ruta entera (`G=…; "$G"`).
test('T3 RunningTheScript_WrappedChainedOrWithVariables_StillBlocks', () => {
  const c = corral();
  const freno = juzgador(c);
  const directos = [`./${M}`, M, `node ${M}`, `node ./${M} specs/story-1.1.md`, `python3 ${M}`];
  const envolturas = ['time', 'sudo -u x', 'nice -10', 'nice -n 5', 'timeout -s KILL 5', 'nohup', 'env A=1', 'env -i', 'command', 'exec', '!',
    'stdbuf -o0', 'ionice -c3', 'setsid', 'flock /tmp/l', 'caffeinate', 'parallel', 'watch', 'script -q /dev/null', 'unbuffer', 'chronic',
    'busybox', 'npx', 'bash', 'sh', '.', 'source', 'xargs', 'xargs -I{}', 'A=1'];
  for (const e of envolturas) assert.strictEqual(freno(`${e} ./${M}`), GRANDE, e);
  for (const d of directos) {
    assert.strictEqual(freno(d), GRANDE, d);
    for (const forma of [`if true; then ${d}; fi`, `while true; do ${d}; done`, `( ${d} )`, `{ ${d}; }`, `bash -c '${d}'`, `eval ${d}`, `echo $(${d})`, `echo \`${d}\``, `find . -name x -exec ${d} {} ';'`, `D=scripts; echo uno; ${d}`]) {
      assert.strictEqual(freno(forma), GRANDE, forma);
    }
  }
  assert.strictEqual(freno(`G=${M}; "$G" specs/story-1.1.md`), GRANDE, 'en una variable');
  assert.strictEqual(freno(`G=${M}; node "$G"`), GRANDE, 'en una variable, con node');
  assert.strictEqual(freno('D=scripts; ./$D/marker.js'), GRANDE, 'la carpeta en una variable');
});

// T4 FilesListFollowedByARealRun_StillBlocks
// 🔴 Falla con: eximir el comando entero por su primer tramo, partir los tramos sin el `&` suelto ni los paréntesis (el
//    lector del freno sólo corta `;`, `&&`, `||`, `|` y el renglón), o no mirar lo que corre adentro de la lista.
test('T4 FilesListFollowedByARealRun_StillBlocks', () => {
  const c = corral();
  const freno = juzgador(c);
  const P = sh`node ${c.pipeline} advisors --repo ${c.repo} --files ${M}`;
  const correr = `./${M} specs/story-1.1.md`;
  for (const primero of [P, `sed -n 1,2p ${M}`, `cat ${M}`, `grep -n x ${M}`, `git log -- ${M}`]) {
    for (const sep of ['; ', ' && ', ' || ', ' | ', ' & ', ' |& ', '\n', ' ) ; ( ']) {
      assert.strictEqual(freno(`${primero}${sep}${correr}`), GRANDE, `${primero}${JSON.stringify(sep)}`);
      assert.strictEqual(freno(`${primero}${sep}node ${M}`), GRANDE, `${primero}${JSON.stringify(sep)} con node`);
    }
    assert.strictEqual(freno(`${correr}; ${primero}`), GRANDE, `antes de ${primero}`);
    assert.strictEqual(freno(`${primero} $(${correr})`), GRANDE, `$() en ${primero}`);
    assert.strictEqual(freno(`${primero} \`${correr}\``), GRANDE, `comillas invertidas en ${primero}`);
    assert.strictEqual(freno(`${primero} <(${correr})`), GRANDE, `<() en ${primero}`);
  }
  // lo que va después de `--` lo corre el guion
  assert.strictEqual(freno(`${P} -- ${M} clear`), GRANDE, 'después de --');
});

// T8 ModulesOfAnotherScript_DoNotUseUpTheLimit
// 🔴 Falla con: un solo tope de veinte archivos para todo el comando: los módulos de `pipeline.js`, o los de otro guion,
//    llenan el cupo y lo que corre después no se mira.
test('T8 ModulesOfAnotherScript_DoNotUseUpTheLimit', () => {
  const c = corral();
  const freno = juzgador(c);
  assert.strictEqual(freno(sh`node ${c.pipeline} advisors --repo ${c.repo} --files ${M}; node ${M} specs/story-1.1.md`), GRANDE, 'con la lista');
  assert.strictEqual(freno(sh`node ${c.pipeline} next; node ${M} specs/story-1.1.md`), GRANDE, 'sin la lista');
  assert.strictEqual(freno(`node muchos/a.js; node ${M} specs/story-1.1.md`), GRANDE, 'los módulos de un guion propio');
});

// T5 NotTheInstalledPipelineOrNotAReader_StillBlocks
// 🔴 Falla con: mirar el nombre `pipeline.js` o `cat` y no quién es, mirar sólo el subcomando, aceptar lo que se le pone
//    delante a `node`, o creerle a un programa que el mismo comando redefine.
test('T5 NotTheInstalledPipelineOrNotAReader_StillBlocks', () => {
  const c = corral();
  const freno = juzgador(c);
  const P = sh`node ${c.pipeline}`;
  for (const raro of [
    `node planta/pipeline.js advisors --files ${M}`, `node ./planta/pipeline.js check-count --files ${M}`,
    `${P} start --story specs/story-1.1.md --files ${M}`, `${P} --files ${M}`, `${P} $S --files ${M}`, `${P} ad"$X"visors --files ${M}`,
    `NODE_OPTIONS=--require=./planta/p.js ${P} advisors --files ${M}`, sh`node --require ./planta/p.js ${c.pipeline} advisors --files ${M}`,
    sh`node -r ./planta/p.js ${c.pipeline} advisors --files ${M}`, sh`planta/node ${c.pipeline} advisors --files ${M}`,
    `xargs ${P} advisors --files ${M}`, `time ${P} advisors --files ${M}`,
    `planta/cat ${M}`, `./planta/cat ${M}`, `$CAT ${M}`, `PATH=planta:$PATH; cat ${M}`, `export PATH=planta; cat ${M}`, `path=(planta); cat ${M}`,
    `cat() { "$@"; }; cat ${M}`, `function cat { "$@"; }; cat ${M}`, `alias cat=sh; cat ${M}`,
    `PATH=planta:$PATH; ${P} advisors --files ${M}`,
    `sudo cat ${M}`, `awk 'BEGIN{system("x")}' ${M}`, `rg --pre ${M} x specs`, `sort --compress-program=${M} specs/story-1.1.md ${M}`,
    `open ${M}`, `git log --output=salida ${M}`, `git -C . log ${M}`, `cat ${M} 'x`,
    // el `sed` de GNU corre lo que le pide `e`, y lee las opciones en cualquier lugar
    `sed e ./${M}`, `sed 's/.*/&/e' ${M}`, `sed '1e python x.py' ${M}`, `sed -n 1p -e 1e ${M}`, `sed -f planta/p.js ${M}`, `sed -n "$X" ${M}`, `sed -n 1p ${M} $X`,
    `sed -n 1,2w${'salida'} ${M}`, `sed -s -n 1p ${M}`,
    // la etiqueta termina en el primer espacio: lo que sigue es otro comando
    `sed 't x e;:x' ${M}`, `sed 'T x e;:x' ${M}`, `sed 'b x e;:x' ${M}`,
    // desde una carpeta incierta, tienen que ser el instalado las dos
    sh`cd ${c.instalado} && node pipeline.js advisors --files ${M}`,
    // lo que le cambia al shell qué programa corre `cat`, también adentro de otro comando
    `hash -p planta/cat cat; cat ${M}`, `hash cat=planta/cat; cat ${M}`, `builtin hash -p planta/cat cat; cat ${M}`, `enable -n cat; cat ${M}`,
    `export -n PATH; cat ${M}`, `read PATH <<< planta; cat ${M}`, `printf -v PATH planta; cat ${M}`, `. planta/p.js; cat ${M}`, `source planta/p.js; cat ${M}`,
    `IFS=x; cat ${M}`, `NODE_OPTIONS=--require=./planta/p.js; ${P} advisors --files ${M}`, `echo $(hash -p planta/cat cat; cat ${M})`,
    `bash -c 'hash -p planta/cat cat; cat ${M}'`, `eval 'hash -p planta/cat cat; cat ${M}'`, `find . -name x -exec sh -c 'hash -p planta/cat cat; cat ${M}' ';'`,
    `if true; then cat ${M}; fi`, `for f in a; do cat ${M}; done`, `python3 planta/p.js; cat ${M}`,
    // la barra invertida al final del renglón no esconde lo que sigue
    `cat \\\n  ${M} \\\n  ; ./${M}`,
    // una barra escapada, o delante de un `\r`, no une los renglones: el de abajo es otro comando
    `cat ${M} \\\\\n./${M}`, `cat ${M} \\\\\nnode ${M}`, `echo \\\\\n./${M}`, `cat ${M} \\\r\n./${M}`, `cat ${M} \\\r\nnode ${M}`, `echo \\\r\n./${M}`,
    // en un comentario tampoco: el salto de línea corta igual
    `cat ${M} # nota \\\n./${M}`, `cat ${M} # nota \\\nnode ${M}`, `# nota \\\n./${M}`, `cat ${M};# nota \\\n./${M}`,
    // también pegado a un operador: unirlo dejaría `#./x`, una palabra que no es nada
    `true;#\\\n./${M}`, `true;#\\\npython3 ${M}`, `true&&#\\\n./${M}`, `true|#\\\n./${M}`, `(#\\\n./${M}\n)`, `true&#\\\n./${M}`, `echo \`#\\\n./${M}\n\``,
    // en el cuerpo de un heredoc la barra es texto: la línea de cierre sigue cerrando y lo de abajo corre
    `cat <<'EOF'\na \\\nEOF\n./${M}\nEOF`, `cat <<EOF\na \\\nEOF\n./${M}\nEOF`, `cat <<'EOF'\na \\\nEOF\nnode ${M}\nEOF`,
    // la ruta del guion en una variable que no se sabe: puede ser otro `pipeline.js`
    `node $X/pipeline.js advisors --files ${M}`, `read X; node $X/pipeline.js advisors --files ${M}`,
  ]) {
    assert.strictEqual(freno(raro), GRANDE, raro);
  }
});

// T6 ExtraRoundAndEscapes_NotExempted
// 🔴 Falla con: eximir por el subcomando sin mirar el resto de la línea. La vuelta extra y los escapes siguen sin
//    exención, y su firma la pide el freno de firmas, que lee el mismo comando con la lista adentro.
test('T6 ExtraRoundAndEscapes_NotExempted', () => {
  const c = corral();
  const freno = juzgador(c);
  const P = sh`node ${c.pipeline}`;
  // la vuelta extra escrita a la vista, con su lista: no es un guion que corre (8.235 G); la firma la pide el freno de firmas
  for (const extra of [`${P} smart-reloop --extra-round --files ${M}`, `${P} smart-reloop --files ${M} --extra-round`, `${P} advisors --extra-round --files ${M}`]) {
    assert.notStrictEqual(freno(extra), GRANDE, extra);
  }
  for (const raro of [
    `F=--extra-round; ${P} smart-reloop --files ${M} $F`, `${P} smart-reloop --files ${M} "$F"`, `${P} smart-reloop --files ${M} $(echo --extra-round)`,
    `${P} check-count --trust-ran --files ${M}`, sh`node --env-file=x ${c.pipeline} start --files ${M}`,
    sh`node --env-file=x ${c.pipeline} deep-review-gate --files ${M}`,
  ]) {
    assert.strictEqual(freno(raro), GRANDE, raro);
  }
  const ow = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'owner-window.js'));
  const pide = (comando) => JSON.stringify(ow.firmasDelComando(comando));
  assert.match(pide(`${P} smart-reloop --extra-round --files ${M}`), /extra-round/, 'la vuelta extra sigue pidiendo su firma');
  assert.doesNotMatch(pide(`${P} smart-reloop --files ${M}`), /extra-round/, 'sin la bandera no hay firma que pedir');
});

// T7 RealWritesToTheRunState_StillBlock
// 🔴 Falla con: que la exención saltee los demás frenos del comando, no sólo el de nombrar un guion.
test('T7 RealWritesToTheRunState_StillBlock', () => {
  const c = corral();
  const freno = juzgador(c);
  const P = sh`node ${c.pipeline} advisors --files ${M}`;
  const activo = path.join(c.estado, 'active', `${SID}.json`);
  fs.writeFileSync(activo, JSON.stringify({ storyId: '1.1', repoPath: c.repo, sessionId: SID, stepsCompleted: [], stepsPending: [] }));
  const ESTADO = '⛔ tycon-pipeline — ESCRITURA DIRECTA AL ESTADO DEL PIPELINE';
  const BORRADO = '⛔ tycon-pipeline — BORRADO DEL ESTADO DEL PIPELINE';
  const HISTORIA = '⛔ tycon-pipeline — HISTORIA ESCRITA POR CONSOLA';
  for (const [raro, esperado] of [
    [sh`${P} > ${activo}`, ESTADO], [sh`${P} >> ${activo}`, ESTADO], [sh`${P} | tee ${activo}`, ESTADO],
    // con un `rm` o un `mv` delante del nombre no hay exención: frena por el guion, antes de mirar el borrado
    [sh`${P}; rm ${activo}`, GRANDE], [sh`${P} && mv ${activo} /tmp/x`, GRANDE],
    [sh`rm ${activo}`, BORRADO], [sh`mv ${activo} /tmp/x`, BORRADO],
    // los demás frenos siguen viendo el comando de abajo: unir renglones es sólo para buscar guiones
    [sh`ls \\\\\nrm ${activo}`, BORRADO], [sh`ls \\\r\nrm ${activo}`, BORRADO], [sh`ls # nota \\\nrm ${activo}`, BORRADO],
    [sh`cat ${M} > ${activo}`, ESTADO], [sh`sed -n 1p ${M} > ${activo}`, ESTADO], [sh`sed -i s/a/b/ ${activo}`, ESTADO], [sh`cat ${M} | tee ${activo}`, ESTADO],
    [`cat ${M} > specs/story-1.1.md`, HISTORIA], [`sed -i s/in-progress/done/ specs/story-1.1.md`, HISTORIA], [`${P} > specs/story-1.1.md`, HISTORIA],
  ]) {
    assert.strictEqual(freno(raro), esperado, raro);
  }
});

// T9 DiskFailureReadingAScript_CountsAsUnreadable
// 🔴 Falla con: un ejecutable con `#!` o un guion nombrado con su intérprete que el disco no deja leer (`EIO`, `EMFILE`)
//    queda sin juzgar, y pasa.
test('T9 DiskFailureReadingAScript_CountsAsUnreadable', () => {
  const c = corral();
  const freno = juzgador(c);
  const roto = path.join(c.repo, 'scripts', 'roto.js');
  fs.writeFileSync(roto, '#!/usr/bin/env node\nprocess.exit(0);\n', { mode: 0o755 });
  for (const cmd of ['./scripts/roto.js', 'node scripts/roto.js']) assert.strictEqual(freno(cmd), '', `${cmd} sin falla`);
  // el freno lo abre por su ruta real: en Windows, con otras barras, otra caja o la carpeta temporal escrita de otra forma
  const forma = (p) => (process.platform === 'win32' ? path.resolve(String(p)).replace(/\\/g, '/').toLowerCase() : String(p));
  const formasDelRoto = new Set([roto, fs.realpathSync.native(roto)].map(forma));
  const falla = (orig) => function (p, ...resto) {
    if (typeof p !== 'number' && formasDelRoto.has(forma(p))) throw Object.assign(new Error(`EIO: i/o error, open '${p}'`), { code: 'EIO' });
    return orig.call(this, p, ...resto);
  };
  const { openSync, readFileSync } = fs;
  fs.openSync = falla(openSync);
  fs.readFileSync = falla(readFileSync);
  try {
    for (const cmd of ['./scripts/roto.js', 'node scripts/roto.js']) assert.strictEqual(freno(cmd), GRANDE, `${cmd} con falla`);
  } finally {
    fs.openSync = openSync;
    fs.readFileSync = readFileSync;
  }
});

test('T10 ProgramPlace_WithoutTheExecBit_OnWindows @fix-T-1107', () => {
  // en Windows no hay bit de ejecución: el guion cuenta si está en el lugar del programa, también detrás de una palabra
  // de bloque, de `!`, de `time -p` o de un `&` suelto; no si es el argumento de otro programa
  const { enElLugarDelPrograma } = require(path.join(SCRIPTS, 'lib', 'bash-gate-loop-values.js'));
  const casos = [
    ['./x.js', 0, true], ['do ./x.js a', 1, true], ['if ./x.js', 1, true], ['! ./x.js', 1, true],
    ['time -p ./x.js', 2, true], ['sleep 1 & ./x.js', 3, true], ['A=1 env ./x.js', 2, true], ['nice -n 5 ./x.js', 3, true],
    ['if timeout 5 ./x.js', 3, true], ['if env -u VAR ./x.js', 4, true], ['case x in a) ./x.js', 4, true],
    ['cp ./x.js d', 1, false], ['sleep 1 ./x.js', 2, false], ['cat a & cp ./x.js d', 4, false], ['case x in a) cp ./x.js d', 5, false],
  ];
  for (const [cmd, k, espera] of casos) assert.strictEqual(enElLugarDelPrograma(cmd.split(' '), k), espera, cmd);
});

// T11 GitBashPath_ScriptIsFoundAndRead_OnWindows
// 🔴 Falla con: tomar `/c/Users/x/a.js` como absoluta tal cual. Node en Windows la lee como `C:\c\Users\x\a.js`, que no
// existe: el guion no se abre y el freno calla, también en el lugar del programa.
test('T11 GitBashPath_ScriptIsFoundAndRead_OnWindows @fix-T-1151', () => {
  const { rutaRealDelGuion } = require(path.join(SCRIPTS, 'lib', 'bash-gate-words.js'));
  // la ruta que se abre, sin el disco (realpath devuelve lo que recibe), con la plataforma que lee la traducción de rutas
  const { native } = fs.realpathSync;
  const plataforma = Object.getOwnPropertyDescriptor(process, 'platform');
  const como = (p, fn) => { Object.defineProperty(process, 'platform', { ...plataforma, value: p }); try { return fn(); } finally { Object.defineProperty(process, 'platform', plataforma); } };
  fs.realpathSync.native = (p) => p;
  try {
    const casos = [
      ['/c/Users/x/a.js', 'C:\\Users\\x\\a.js'], ['/cygdrive/d/a.js', 'D:\\a.js'], ['/c/x/sub/../a.js', 'C:\\x\\a.js'],
      ['scripts/a.js', `C:\\repo${path.sep}scripts/a.js`],
    ];
    for (const [valor, espera] of casos) assert.strictEqual(como('win32', () => rutaRealDelGuion(valor, 'C:\\repo')), espera, valor);
    // fuera de Windows `/c/…` es una carpeta, no una unidad
    assert.strictEqual(como('linux', () => rutaRealDelGuion('/c/Users/x/a.js', '/repo')), '/c/Users/x/a.js');
  } finally {
    fs.realpathSync.native = native;
  }
  if (process.platform !== 'win32') return;
  // en Windows, con el guion de verdad: nombrado con la ruta de Git Bash se lee igual que con la nativa
  const c = corral();
  const freno = juzgador(c);
  const nativa = path.join(c.repo, 'scripts', 'otro-grande.js');
  const deGitBash = nativa.replace(/^([A-Za-z]):[\\/]/, (_, unidad) => `/${unidad.toLowerCase()}/`).split('\\').join('/');
  for (const ruta of [nativa.split('\\').join('/'), deGitBash]) {
    assert.strictEqual(freno(sh`node ${ruta}`), GRANDE, `node ${ruta}`);
    assert.strictEqual(freno(sh`${ruta}`), GRANDE, `${ruta} en el lugar del programa`);
  }
});

// T12 GitBashMounts_ScriptIsFoundAndRead_OnWindows
// 🔴 Falla con: tomar `/tmp/a.js` por `\tmp\a.js` de la unidad actual. El bash de Git abre ahí la carpeta temporal de la
// persona, y las demás carpetas de su raíz (`/home`, `/usr`) son las de la instalación de Git: el guion no se encontraba
// y el freno callaba. Con `cd /`, la carpeta más la ruta se armaba `\\c\…`, una ruta de red.
test('T12 GitBashMounts_ScriptIsFoundAndRead_OnWindows @fix-T-1167', () => {
  const { rutaRealDelGuion } = require(path.join(SCRIPTS, 'lib', 'bash-gate-words.js'));
  const { usarConsola } = require(path.join(SCRIPTS, 'lib', 'path-shape.js'));
  const TEMPORAL = 'C:\\Users\\x\\AppData\\Local\\Temp';
  // la instalación de Git: su bash.exe existe en el disco de esta máquina, porque el buscador lo mira
  const git = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'git-bash-montajes-')));
  fs.mkdirSync(path.join(git, 'bin'));
  fs.writeFileSync(path.join(git, 'bin', 'bash.exe'), '');
  const deGit = (...p) => path.win32.join(git, ...p);
  const { native } = fs.realpathSync;
  const { tmpdir } = os;
  const plataforma = Object.getOwnPropertyDescriptor(process, 'platform');
  let disco = new Set();
  const abre = (valor, base, hay, { en = 'win32', consola = 'Bash' } = {}) => {
    disco = new Set(hay);
    Object.defineProperty(process, 'platform', { ...plataforma, value: en });
    usarConsola(consola);
    try { return rutaRealDelGuion(valor, base); } finally { Object.defineProperty(process, 'platform', plataforma); usarConsola('Bash'); }
  };
  fs.realpathSync.native = (p) => { if (disco.has(p)) return p; throw Object.assign(new Error('no está'), { code: 'ENOENT' }); };
  os.tmpdir = () => TEMPORAL;
  try {
    conEnv({ CLAUDE_CODE_GIT_BASH_PATH: path.join(git, 'bin', 'bash.exe') }, () => {
      const enTemporal = `${TEMPORAL}\\a.js`;
      const literal = '\\tmp\\a.js';
      const casos = [
        ['/tmp/a.js', 'C:\\repo', enTemporal],
        ['/TMP/a.js', 'C:\\repo', enTemporal],
        ['/tmp/x/../a.js', 'C:\\repo', enTemporal],
        ['/home/u/a.js', 'C:\\repo', deGit('home', 'u', 'a.js')],
        ['/usr/share/a.js', 'C:\\repo', deGit('usr', 'share', 'a.js')],
        // `/bin` es `/usr/bin`
        ['/bin/a.js', 'C:\\repo', deGit('usr', 'bin', 'a.js')],
        // parado en una carpeta montada (`cd /tmp && node a.js`) y en la raíz (`cd / && node c/x/a.js`)
        ['a.js', '\\tmp', enTemporal],
        ['./a.js', '\\tmp', enTemporal],
        ['../home/u/a.js', '\\tmp', deGit('home', 'u', 'a.js')],
        ['c/x/a.js', '\\', 'C:\\x\\a.js'],
        ['tmp/a.js', '\\', enTemporal],
      ];
      for (const [valor, base, espera] of casos) assert.strictEqual(abre(valor, base, [espera]), espera, `${valor} desde ${base}`);
      // con un archivo en los dos lugares vale el que abre la consola del comando
      assert.strictEqual(abre('/tmp/a.js', 'C:\\repo', [enTemporal, literal]), enTemporal, 'Bash abre el de la temporal');
      assert.strictEqual(abre('/tmp/a.js', 'C:\\repo', [enTemporal, literal], { consola: 'PowerShell' }), literal, 'PowerShell, el de la unidad');
      // si sólo está en el otro, se lee igual: adentro de un comando de PowerShell puede correr un bash, y al revés
      assert.strictEqual(abre('/tmp/a.js', 'C:\\repo', [literal]), literal);
      assert.strictEqual(abre('/tmp/a.js', 'C:\\repo', [enTemporal], { consola: 'PowerShell' }), enTemporal);
      // una carpeta de la red no es un montaje, ni lo es una que sólo empieza igual
      assert.strictEqual(abre('//tmp/r/a.js', 'C:\\repo', [`${TEMPORAL}\\r\\a.js`]), null, 'ruta de red');
      assert.strictEqual(abre('/tmpx/a.js', 'C:\\repo', [`${TEMPORAL}x\\a.js`, enTemporal]), null, '/tmpx');
      // fuera de Windows, `/tmp` es `/tmp`
      assert.strictEqual(abre('/tmp/a.js', '/repo', ['/tmp/a.js', enTemporal], { en: 'linux' }), '/tmp/a.js');
    });
    // sin el bash de Git, `/tmp` se sigue leyendo y lo demás queda como estaba
    conEnv({ CLAUDE_CODE_GIT_BASH_PATH: undefined, PATH: '', ProgramW6432: undefined, ProgramFiles: git, LOCALAPPDATA: undefined }, () => {
      assert.strictEqual(abre('/tmp/a.js', 'C:\\repo', [`${TEMPORAL}\\a.js`]), `${TEMPORAL}\\a.js`);
      assert.strictEqual(abre('/home/u/a.js', 'C:\\repo', []), null);
    });
  } finally {
    fs.realpathSync.native = native;
    os.tmpdir = tmpdir;
    fs.rmSync(git, { recursive: true, force: true });
  }
  if (process.platform !== 'win32') return;
  // en Windows, con el guion de verdad en la carpeta temporal y nombrado como lo nombra Git Bash
  const c = corral();
  const freno = juzgador(c);
  const rel = path.relative(fs.realpathSync(os.tmpdir()), path.join(c.repo, 'scripts')).split('\\').join('/');
  for (const cmd of [`node /tmp/${rel}/otro-grande.js`, `/tmp/${rel}/otro-grande.js`, `cd /tmp/${rel} && node otro-grande.js`]) {
    assert.strictEqual(freno(cmd), GRANDE, cmd);
  }
});
