'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
// El freno de escrituras lee lo que corre adentro de otro comando: `$(…)`, comillas invertidas, `sh -c`, las llaves y las
// palabras de control del shell (`{`, `if`, `!`, `time`…), un heredoc de cuerpo vacío y un guion de shell escrito en el
// mismo comando. Lo que sólo lee o sólo cita sigue pasando, y un archivo que no es una historia pasa igual adentro que
// afuera.
// Correr: node --test bash-write-nested.test.js (todo). El portón y Windows corren sus partes, bash-write-nested.p<k>.test.js
// (cuáles pruebas, lo dice suite-parts.json de esta carpeta).
const test = require('./lib/suite-parts.js').test;
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { crecimientoEstable } = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'tests', 'lib', 'growth-ratio.js'));
// una ruta de Windows dentro de un comando va con `/`, como la escribe un agente; en Mac y Linux queda igual
const { shellPath } = require('../../../../scripts/tests/lib/shell-path.js');

const GATE = path.join(__dirname, '..', 'on-bash-write-gate.js');
const BENCH = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'controls-bench', 'runner.js');
const CASOS = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'controls-bench', 'cases', 'hooks', '79-freno-comandos-anidados.json');
const H = 'specs/story-1.1.md';
const HISTORIA = /HISTORIA ESCRITA POR CONSOLA/;

// Una casa de juguete para todo el archivo, puesta antes de cargar el freno: él calcula la carpeta del estado al cargar.
// Sin las variables del arnés ni de Codex, como lo lanza `suelto`. El banco (T15) corre con el ambiente de antes: ahí
// puede venir qué clon de las skills se mide.
const AMBIENTE = { ...process.env };
const home =fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'freno-anidados-casa-')));
for (const k of Object.keys(process.env)) if (/^(TYCON_|CODEX_)/.test(k)) delete process.env[k];
Object.assign(process.env, { HOME: home, USERPROFILE: home, TYCON_NO_RUN_CHANGE: '1' });
const gate = require(GATE);

/** Un repo de juguete con una historia y un borrador, y la casa de juguete: el registro de errores no es el de la máquina. */
function corral() {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'freno-anidados-')));
  const dir = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(dir, H), '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n');
  fs.writeFileSync(path.join(dir, 'specs', 'story-1.2.md'), '---\nstory: "1.2"\nepic: "1"\ntitle: "y"\nstatus: draft\n---\n\n# y\n');
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  return { raiz, home, dir };
}

const evento = (dir, command, extra = {}) => ({ tool_name: 'Bash', session_id: 's-anidados', cwd: dir, tool_input: { command }, ...extra });

/** El freno de verdad, en este proceso: la salida que daría y lo que diría. T0 lo compara con `suelto`. */
function correr({ dir }, command) {
  const r = gate.handle(evento(dir, command));
  return { salida: r && r.block ? 2 : 0, stderr: String((r && r.block) || '') };
}

/** El freno como lo lanza la herramienta, en su proceso: la salida, lo que dijo y lo que quedó en su registro de errores. */
function suelto({ dir }, command, { env = {}, ...extra } = {}) {
  const log = path.join(home, '.claude', '.tycon-pipeline', 'hook-errors.log');
  fs.rmSync(log, { force: true });
  const r = spawnSync(process.execPath, [GATE], { input: JSON.stringify(evento(dir, command, extra)), env: { ...process.env, ...env }, encoding: 'utf8', timeout: 15000 });
  return { salida: r.status, stderr: String(r.stderr), log: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '' };
}

function frena(c, command) {
  const r = correr(c, command);
  assert.strictEqual(r.salida, 2, `frena: ${JSON.stringify(command)}\n${r.stderr}`);
  assert.match(r.stderr, HISTORIA, `lo dice como historia: ${JSON.stringify(command)}`);
  assert.ok(r.stderr.includes('story-1.1.md'), `nombra la historia: ${JSON.stringify(command)}`);
  return r;
}

function pasa(c, command) {
  const r = correr(c, command);
  assert.strictEqual(r.salida, 0, `pasa: ${JSON.stringify(command)}\n${r.stderr}`);
  return r;
}

const anidado = (k, adentro) => { let s = adentro; for (let i = 0; i < k; i++) s = `echo $(${s})`; return s; };

// T0 EnElProceso_IgualQueSuelto
// 🔴 Falla con: un freno que decide o dice otra cosa cuando la prueba lo llama en su proceso que cuando lo lanza la
//    herramienta. Las demás pruebas lo llaman en su proceso: un proceso por comando tardaba más de un minuto por parte.
test('T0 EnElProceso_IgualQueSuelto — cada familia sale con la misma salida y el mismo texto que lanzada sola', () => {
  const c = corral();
  const frenan = [`rm ${H}`, `echo $(rm ${H})`, `sh -c 'rm ${H}'`, `if true; then rm ${H}; fi`, `cat <<'EOF'\nEOF\nrm ${H}\nEOF`,
    "find specs -name '*.md' | xargs rm", `pwsh -Command '((cp README.md ${H}))'`, `for ((i=0;i<1;i++)) do rm ${H}; done`, `rm $(: # x\n) ${H}`,
    anidado(5, `rm ${H}`), 'sed -i s/a/b/ specs/story-1.{1,2}.md'];
  // uno que pasa por familia: suelto, el freno sale 2 si una pieza que carga al decidir está rota; en el proceso no se ve
  const pasan = [`cat ${H}`, `(( 2 > 1 )) && echo x > notas.txt`, `git commit -m "usar rm ${H}"`, `for ((i=0;i<3;i++)) do echo $i; done`,
    `sh -c 'cat ${H}'`, "find specs -name '*.md' | xargs grep -l x", `cat <<'EOF'\nEOF\ncat ${H}`, "pwsh -Command 'Get-Content README.md'",
    'f() { ls "$@"; }; f specs', 'for f in $(find specs -name \'*.md\'); do ls "$f"; done'];
  for (const [cmds, salida] of [[frenan, 2], [pasan, 0]]) {
    for (const cmd of cmds) {
      const solo = suelto(c, cmd);
      // la casa de juguete no tiene el arnés instalado: cada proceso lo avisa una vez, delante del motivo
      const dijo = solo.stderr.replace(/^⚠️ tycon: no encuentro el arnés [^\n]*\n/, '');
      assert.deepStrictEqual([correr(c, cmd), solo.salida, solo.log], [{ salida, stderr: dijo }, salida, ''], JSON.stringify(cmd));
    }
  }
});

// T1 Nested_Substitution_Blocks
// 🔴 Falla con: `destinosBorrados` y el editor en el lugar leyendo sólo los tramos de arriba: en `echo $(rm x)` el
//    comando es `echo`.
test('T1 Nested_Substitution_Blocks', () => {
  const c = corral();
  for (const cmd of [`echo $(rm ${H})`, `x=$(rm ${H})`, `cat $(sed -i s/a/b/ ${H})`, `echo "$(rm ${H})"`,
    'echo $(sed -i s/a/b/ specs/*.md)']) frena(c, cmd);
});

// T2 Nested_Backticks_Blocks
// 🔴 Falla con: lo mismo, por las comillas invertidas.
test('T2 Nested_Backticks_Blocks', () => {
  frena(corral(), `echo \`rm ${H}\``);
});

// T3 Nested_ShellDashC_Blocks
// 🔴 Falla con: no leer el guion de un shell con `-c` al buscar lo que borra o edita en el lugar.
test('T3 Nested_ShellDashC_Blocks', () => {
  const c = corral();
  frena(c, `sh -c 'rm ${H}'`);
  frena(c, `bash -c 'sed -i s/a/b/ ${H}'`);
});

// T4 Prefix_GroupAndControlWords_Block
// 🔴 Falla con: quitar sólo `PREFIJO`: en `{ rm x; }` el comando es `{`, y en `if rm x` es `if`.
test('T4 Prefix_GroupAndControlWords_Block', () => {
  const c = corral();
  for (const cmd of [`{ rm ${H}; }`, `if true; then rm ${H}; fi`, `if rm ${H}; then :; fi`,
    `if false; then :; elif rm ${H}; then :; fi`, `if false; then :; else rm ${H}; fi`, `while rm ${H}; do break; done`,
    `until rm ${H}; do break; done`, `! rm ${H}`, `time rm ${H}`]) frena(c, cmd);
});

// T5 Braces_WholeStoryName_Blocks
// 🔴 Falla con: resolver la palabra con las llaves sin expandir: con ellas puestas, la ruta no existe tal cual.
test('T5 Braces_WholeStoryName_Blocks', () => {
  frena(corral(), 'sed -i s/a/b/ specs/{story-1.1,x}.md');
});

// T6 Heredoc_EmptyBody_ReadsWhatFollows
// 🔴 Falla con: la expresión de heredocs que exige un salto antes de la marca: con el cuerpo vacío salta a la marca
//    siguiente y se traga la orden del medio.
test('T6 Heredoc_EmptyBody_ReadsWhatFollows', () => {
  const c = corral();
  frena(c, `cat <<'EOF' > n.txt\nEOF\nrm ${H}\nEOF`);
  frena(c, `cat <<'EOF'\nEOF\nrm ${H}\nEOF`);
  frena(c, `cat <<'EOF'\nEOF\necho x > ${H}\nEOF`);
  // lo anidado detrás del heredoc vacío también corre
  frena(c, `git commit -F - <<'EOF'\nEOF\necho $(rm ${H})\nEOF`);
  frena(c, `cat <<'EOF'\nEOF\necho $(echo $(echo $(echo $(echo $(rm ${H})))))\nEOF`);
  // un mensaje entre comillas detrás del heredoc vacío sigue siendo texto: el vacío no corre las posiciones de lo que sigue
  pasa(c, `cat <<'EOF'\nEOF\ngit commit -m "$(cat <<'X'\nusar $(rm ${H})\nX\n)"`);
  pasa(c, `cat <<'EOF'\nEOF\ngit commit -m "$(cat <<'X'\nusar $(rm ${H})\nX\n)"\ncat <<'EOF'\nEOF`);
  // un borrador vaciado y una historia vaciada frenan como antes; el cuerpo vacío es lo que el shell escribe
  frena(c, `cat > ${H} <<'EOF'\nEOF`);
  const borrador = correr(c, `cat > specs/story-1.2.md <<'EOF'\nEOF\n---\nstory: "1.2"\nstatus: ready-for-dev\n---\nEOF`);
  assert.strictEqual(borrador.salida, 2, borrador.stderr);
  assert.match(borrador.stderr, /story-1\.2\.md/);
});

// T7 Script_HeredocToAbsolutePath_IsRead
// 🔴 Falla con: no leer un guion de shell: `sh`, `bash` y `.` no están entre los intérpretes cuyos guiones se leen.
test('T7 Script_HeredocToAbsolutePath_IsRead', () => {
  const c = corral();
  const sh = path.join(c.raiz, 'propio', 'x.sh');
  fs.mkdirSync(path.dirname(sh), { recursive: true });
  for (const corre of ['sh', 'bash', '.']) {
    const r = correr(c, `cat <<'EOF' > ${shellPath(sh)}\nrm ${H}\nEOF\n${corre} ${shellPath(sh)}`);
    assert.strictEqual(r.salida, 2, `con ${corre}\n${r.stderr}`);
    assert.match(r.stderr, HISTORIA);
  }
  const py = path.join(c.raiz, 'propio', 'x.py');
  const r = correr(c, `cat <<'EOF' > ${shellPath(py)}\nopen('${H}','w').write('x')\nEOF\npython3 ${shellPath(py)}`);
  assert.strictEqual(r.salida, 2, r.stderr);
});

// T8 Nested_DepthLimit
// 🔴 Falla con: leer sin tope (o dejar pasar lo que queda más hondo): en el quinto nivel no se sabe qué corre.
test('T8 Nested_DepthLimit', () => {
  const c = corral();
  frena(c, anidado(4, `rm ${H}`));
  const r = frena(c, anidado(5, `rm ${H}`));
  assert.match(r.stderr, /más de 4 niveles/);
  pasa(c, anidado(5, `cat ${H}`));
});

// T9 Nested_Unclosed_DoesNotThrow
// 🔴 Falla con: buscar el cierre del `$(` sin cuidar el final del texto.
test('T9 Nested_Unclosed_DoesNotThrow', () => {
  const r = suelto(corral(), `echo $(rm ${H}`);
  assert.strictEqual(r.log, '', 'sin renglón en hook-errors.log');
  assert.ok([0, 2].includes(r.salida));
});

// T10 Still_Blocks_WhatBlockedBefore
test('T10 Still_Blocks_WhatBlockedBefore', () => {
  const c = corral();
  for (const cmd of [`rm ${H}`, `(rm ${H})`, `for f in a; do rm ${H}; done`, `{ sed -i s/a/b/ specs/*.md; }`,
    `{ echo x > ${H}; }`, `echo $(echo x > ${H})`, anidado(5, `echo x > ${H}`), `sed -i s/a/b/ specs/[!z-a]tory-1.1.md`]) {
    frena(c, cmd);
  }
  // estos frenan por otro freno (la historia sin validar, el código sin carril): siguen frenando
  for (const cmd of ['sed -i s/a/b/ specs/story-1.{1,2}.md', `cat <<'EOF' > x.sh\nrm ${H}\nEOF\nsh x.sh`, `time grep "sed -i ${H}" notas.txt`]) {
    assert.strictEqual(correr(c, cmd).salida, 2, JSON.stringify(cmd));
  }
});

// T11 Still_Passes_Reads
test('T11 Still_Passes_Reads', () => {
  const c = corral();
  for (const cmd of ['ls -la', `echo $(cat ${H})`, `x=$(cat ${H}); echo $x`, `{ cat ${H}; }`, 'cat specs/{story-1.1,x}.md',
    `cat <<'EOF'\nrm ${H}\nEOF`, anidado(5, `cat ${H}`), `git commit -m "rm ${H}"`, `time git commit -m "rm ${H}"`,
    `! grep "rm ${H}" notas.txt`]) pasa(c, cmd);
});

// T12 Still_Passes_TextThatDoesNotRun
// 🔴 Falla con: leer lo anidado con `comandosAnidados`, que también ve un `$(…)` entre comillas simples; o leer el
//    cuerpo de un heredoc como comando.
test('T12 Still_Passes_TextThatDoesNotRun', () => {
  const c = corral();
  for (const cmd of [`echo '$(rm ${H})'`, `git commit -F - <<'EOF'\nrm ${H}\nEOF`,
    `git commit -m "$(cat <<'EOF'\nrm ${H}\n$(rm ${H})\nEOF\n)"`, `gh pr create --body 'rm ${H} y $(rm ${H})'`,
    `! git commit -m "rm ${H}"`]) pasa(c, cmd);
  // con la marca entre comillas el shell no expande el cuerpo: su `$(…)` es texto para el programa que lo lee
  for (const cmd of [`git commit -F - <<'EOF'\nusar $(rm ${H})\nEOF`, `gh pr create --body-file - <<'EOF'\nusar $(rm ${H})\nEOF`,
    `grep x <<'EOF'\n$(rm ${H})\nEOF`]) pasa(c, cmd);
  // sin comillas el shell sí lo expande, y a un shell el cuerpo le llega como guion
  frena(c, `git commit -F - <<EOF\nusar $(rm ${H})\nEOF`);
  frena(c, `bash <<'EOF'\necho $(rm ${H})\nEOF`);
});

// T13 Nested_SameAsDirect_NotStoryAndDraft
test('T13 Nested_SameAsDirect_NotStoryAndDraft', () => {
  const c = corral();
  for (const archivo of ['README.md', 'specs/story-1.2.md']) {
    const directo = correr(c, `rm ${archivo}`).salida;
    assert.strictEqual(correr(c, `{ rm ${archivo}; }`).salida, directo, `{ rm ${archivo}; }`);
    assert.strictEqual(correr(c, `echo $(rm ${archivo})`).salida, directo, `echo $(rm ${archivo})`);
  }
  assert.strictEqual(correr(c, 'rm README.md').salida, 0);
});

// un repo de verdad, con una ejecución abierta cuya historia declara `src/a.ts`
function conEjecucion() {
  const c = corral();
  fs.rmSync(path.join(c.dir, '.git'), { recursive: true, force: true });
  fs.mkdirSync(path.join(c.dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(c.dir, 'src', 'a.ts'), 'export const a = 1;\n');
  const storyPath = path.join(c.dir, 'specs', 'story-9.9.md');
  fs.writeFileSync(storyPath, '---\nstory: "9.9"\nepic: "9"\nstatus: in-progress\nfiles_to_modify:\n  - src/a.ts\n---\n\n# Story 9.9\n');
  const env = { GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@noreply', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@noreply',
    GIT_AUTHOR_DATE: '2026-11-16T10:00:00Z', GIT_COMMITTER_DATE: '2026-11-16T10:00:00Z' };
  const git = (...a) => execFileSync('git', ['-C', c.dir, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { encoding: 'utf8', env: { ...process.env, ...env } });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'arranque');
  const marcador = (sid) => {
    const dir = path.join(c.home, '.claude', '.tycon-pipeline', 'active');
    fs.mkdirSync(dir, { recursive: true });
    const archivo = path.join(dir, `${sid}.json`);
    fs.writeFileSync(archivo, JSON.stringify({
      storyId: '9.9', sessionId: sid, stepScheme: 2, storyPath, repoPath: c.dir, startedAt: '2026-11-16T10:00:00.000Z',
      lastTouch: '2026-11-16T10:00:00.000Z', stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan'],
      stepsPending: ['implement', 'run-tests', 'reviewers', 'adversarial-pass', 'findings', 'live-check', 'prepare-commit'],
      filesTouched: [], fileEvents: [], iterations: {},
    }));
    return () => JSON.parse(fs.readFileSync(archivo, 'utf8')).filesTouched.map((p) => fs.realpathSync(p));
  };
  return { ...c, marcador };
}

// T14 Nested_SwitchOff_AndOpenRun
// 🔴 Falla con: leer lo de adentro de un grupo sólo en el freno de historias: `frenoBorrarYArmados` también lee
//    `destinosBorrados`, y un borrado adentro de `{ …; }` tiene que pasar por él igual que afuera.
test('T14 Nested_SwitchOff_AndOpenRun', () => {
  const c = corral();
  for (const cmd of [`rm ${H}`, `{ rm ${H}; }`, `echo $(rm ${H})`, `sh -c 'rm ${H}'`]) {
    const env = { TYCON_STORY_SKILL_GATE: 'off' };
    assert.strictEqual(suelto(c, cmd, { env }).salida, suelto(c, `rm ${H}`, { env }).salida, cmd);
  }
  const e = conEjecucion();
  const resultados = [];
  for (const cmd of ['git rm -q src/a.ts', '{ git rm -q src/a.ts; }']) {
    const leer = e.marcador('s-run');
    const r = suelto(e, cmd, { session_id: 's-run' });
    resultados.push({ salida: r.salida, touched: leer() });
  }
  assert.deepStrictEqual(resultados[1], resultados[0], 'git rm de un declarado: la misma salida y la misma ruta en filesTouched');
  assert.deepStrictEqual(resultados[0].touched, [fs.realpathSync(path.join(e.dir, 'src', 'a.ts'))]);
  e.marcador('s-run');
  const directo = suelto(e, 'rm src/a.ts', { session_id: 's-run' });
  const grupo = suelto(e, '{ rm src/a.ts; }', { session_id: 's-run' });
  assert.strictEqual(grupo.salida, directo.salida, 'rm de código seguido: la misma salida');
  assert.strictEqual(directo.salida, 2);
  assert.strictEqual(grupo.stderr.split('\n').slice(0, 4).join('\n').replace(/\{ |; \}/g, ''),
    directo.stderr.split('\n').slice(0, 4).join('\n'), 'el mismo mensaje');
  // la casa es de todo el archivo: la ejecución abierta no queda para las que siguen
  fs.rmSync(path.join(home, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
});

const SHELLS = ['sh', 'bash', 'zsh', 'dash', 'ksh'];

// 🔴 Falla con: leer sólo el comando de arriba: en `find … -exec rm {}` y en `… | xargs rm` el archivo llega de otro lado.
test('T12 Nested_RunnersWriteTheStory_Block @story-8.308 @ac-12', () => {
  const c = corral();
  for (const opcion of ['-exec', '-execdir', '-ok', '-okdir']) frena(c, `find specs -name story-1.1.md ${opcion} rm {} \\;`);
  for (const cmd of [
    'find specs -name story-1.1.md -exec rm {} +',
    "find specs -name 'story-1.*.md' -exec rm {} \\;",
    'find specs -iname STORY-1.1.MD -exec rm {} \\;',
    'find specs -name story-1.1.md -exec truncate -s 0 {} \\;',
    'find specs -name story-1.1.md -exec sed -i s/a/b/ {} \\;',
    'find specs -type f -exec rm {} \\;',
    'find specs -name story-1.1.md -exec cat {} \\; -exec rm {} \\;',
    'cd specs && find . -name story-1.1.md -exec rm {} \\;',
    `echo ${H} | xargs rm`,
    `echo ${H} | xargs -n 1 rm`,
    `echo ${H} | xargs -I X rm X`,
    `echo ${H} | xargs truncate -s 0`,
    `echo ${H} | xargs sed -i s/a/b/`,
    'ls specs | xargs rm',
  ]) frena(c, cmd);
  for (const shell of SHELLS) {
    frena(c, `${shell} <<EOF\nrm ${H}\nEOF`);
    frena(c, `${shell} <<'EOF'\ntruncate -s 0 ${H}\nEOF`);
    frena(c, `${shell} <<< "rm ${H}"`);
  }
});

// 🔴 Falla con: tomar por escritura cualquier comando que llega por otro programa.
test('T13 Nested_RunnersThatOnlyRead_Pass @story-8.308 @ac-13', () => {
  const c = corral();
  for (const cmd of [
    'find specs -name story-1.1.md',
    'find specs -name story-1.1.md -exec cat {} \\;',
    'find specs -name story-1.1.md -exec grep -l status {} +',
    'find specs -name otra-cosa.txt -exec rm {} \\;',
    `echo ${H} | xargs cat`,
    `echo ${H} | xargs -n 1 wc -l`,
    'echo README.tmp | xargs rm',
    `cat <<'EOF'\nrm ${H}\nEOF`,
    `cat <<EOF\nrm ${H}\nEOF`,
    `grep x <<< "rm ${H}"`,
    `sh <<EOF\ncat ${H}\nEOF`,
  ]) pasa(c, cmd);
});

// Lo que un `xargs` recibe de un programa (`ls specs`, `find`, `git ls-files`) no se ve: el freno lo prueba también con
// un comodín y con cada palabra como carpeta. Sin eso, un destino armado alrededor del marcador (`specs/{}`) o del
// argumento posicional del cuerpo (`specs/$0`) no nombra la historia y la escritura pasa.
// 🔴 Falla con: tomar las palabras del comando de antes como lo único que llega por la entrada.
test('T34 Nested_XargsUnknownInput_ShellBodyBuildsTheStory_Block @story-8.308 @ac-12', () => {
  const c = corral();
  for (const cmd of [
    "ls specs | xargs -I {} sh -c 'echo x >> specs/{}'",
    "ls specs | xargs -I % sh -c 'echo x >> specs/%'",
    "ls specs | xargs -I {} bash -c 'rm specs/{}'",
    "ls specs | xargs -n1 sh -c 'echo x >> specs/$0'",
    "git ls-files specs | xargs -I {} sh -c 'truncate -s 0 {}'",
    "cd specs && ls | xargs -I {} sh -c 'echo x >> {}'",
  ]) frena(c, cmd);
  // lo que sólo lee, o escribe fuera de la carpeta de las historias, sigue pasando
  for (const cmd of [
    "ls specs | xargs -I {} sh -c 'cat specs/{}'",
    "ls specs | xargs -I {} sh -c 'wc -l specs/{} >> /tmp/cuentas.txt'",
    'git ls-files | xargs grep -l status',
    'ls specs | xargs -n1 basename',
  ]) pasa(c, cmd);
});

// De la revisión de Fable del T34: el comodín suelto en la raíz frenaba los reemplazos y borrados en bloque de otra
// carpeta, y un filtro en el medio o una historia un nivel más abajo dejaban pasar la escritura.
// 🔴 Falla con: sumar el comodín de la raíz aunque la fuente nombre su carpeta, o mirar sólo el tramo de antes.
test('T34b Nested_XargsUnknownInput_FolderOfTheSource @story-8.308 @ac-12', () => {
  const c = corral();
  for (const d of ['src', 'build', path.join('specs', 'epic-2')]) fs.mkdirSync(path.join(c.dir, d), { recursive: true });
  fs.writeFileSync(path.join(c.dir, 'src', 'a.js'), 'foo\n');
  fs.writeFileSync(path.join(c.dir, 'build', 'a.log'), 'x\n');
  fs.writeFileSync(path.join(c.dir, 'specs', 'epic-2', 'story-2.1.md'), '---\nstory: "2.1"\nepic: "2"\ntitle: "z"\nstatus: draft\n---\n\n# z\n');
  for (const cmd of [
    "git ls-files specs | sort | xargs -I {} sh -c 'truncate -s 0 {}'",
    'git ls-files specs | sort | xargs -I {} tee -a {}',
    "find specs -type f | head -5 | xargs -I {} sh -c 'echo x >> {}'",
    "ls -d specs/* | grep story | xargs -I {} sh -c 'echo x >> {}'",
    "find specs -name '*.md' | sort | xargs -I {} sh -c 'echo x >> {}'",
    // el marcador con otro nombre, entre comillas o por una asignación (segunda vuelta de Fable)
    "ls specs | xargs -I FILE sh -c 'echo x >> specs/FILE'",
    'ls specs | xargs -I X rm specs/X',
    `ls specs | xargs -I {} sh -c 'echo x >> specs/"{}"'`,
    `ls specs | xargs -n1 sh -c 'echo x >> specs/"$0"'`,
    // una palabra de la fuente que no es una carpeta (un subcomando) no acota: va el comodín suelto
    'git ls-files | xargs rm -f',
    // una carpeta nombrada en un filtro no acota: sólo la fuente (tercera vuelta de Fable)
    "git diff --name-only | grep -v build | xargs sed -i '' s/draft/done/",
  ]) frena(c, cmd);
  for (const cmd of [
    "grep -rl foo src | xargs sed -i '' s/foo/bar/",
    'grep -rl foo src | xargs perl -pi -e s/foo/bar/',
    "git ls-files src | xargs -I {} sh -c 'sed -i \"\" s/a/b/ {}'",
    'ls build | xargs rm -rf',
    'find build -type f | xargs rm -f',
    "find build -name '*.log' -print0 | xargs -0 rm -f",
    // una opción pegada del xargs, un `%` o un `$1` de otro programa no son el marcador pegado a una ruta
    "find build -name '*.log' | xargs -I{} rm {}",
    'find build -type f | xargs -I% rm %',
    "grep -rl foo src | xargs sed -i '' 's%foo%bar%'",
    "grep -rl foo src | xargs perl -pi -e 's/foo(\\d)/bar$1/'",
    `git ls-files src | xargs -n1 sh -c 'sed -i "" s/a/b/ $0 && echo $0:ok'`,
  ]) pasa(c, cmd);
});

// Lo que confirmó el pase adversarial de la corrida: formas de `find`, `xargs` y heredocs que escriben la historia y
// pasaban, y formas que sólo leen y se frenaban.
// 🔴 Falla con: tomar todo `-name` como filtro positivo, buscar `xargs` sólo como primera palabra cruda, no leer el
//    heredoc que entra a un shell por una tubería, o tomar el valor de una opción como el nombre del guion.
test('T12b Adversarial_FormsThatWrite_Block @story-8.308 @ac-12', () => {
  const c = corral();
  for (const cmd of [
    'find specs -not -name README.md -exec rm {} \\;',
    'find specs ! -name README.md -exec rm {} +',
    "find specs -type f ! -name '*.txt' -exec mv {} /tmp/ \\;",
    'find specs -name sub -prune -o -exec rm {} \\;',
    "find specs -name 'story-[!x]*.md' -exec rm {} \\;",
    "find specs -name '[!R]*.md' -exec rm {} \\;",
    'find specs ! -name otra-cosa.txt -exec tee -a {} \\;',
    `echo ${H} | { xargs rm; }`,
    `echo ${H} | time xargs rm`,
    `echo ${H} | ! xargs rm`,
    `echo ${H} | xargs -J % rm %`,
    `echo ${H} | xargs -L 1 -J % rm %`,
    `echo ${H} | xargs -R 1 -I % rm %`,
    `echo ${H} | xargs -S 255 -I % rm %`,
    `echo ${H} | xargs --max-args 1 rm`,
    `echo ${H} | xargs --max-args=1 rm`,
    `echo ${H} | xargs --delimiter , rm`,
    `echo ${H} | xargs -I {} sh -c 'rm {}'`,
    `echo ${H} | xargs -I{} sh -c 'rm {}'`,
    `cat <<'EOF' | bash\nrm ${H}\nEOF`,
    `cat <<EOF | sh\ntruncate -s 0 ${H}\nEOF`,
    `cat <<'EOF' | sh -s\nrm ${H}\nEOF`,
    `cat <<'EOF' | bash -s\nsed -i s/a/b/ ${H}\nEOF`,
    `cat > x.txt <<'EOF'\nrm ${H}\nEOF\nbash -o errexit x.txt`,
    `cat > x.txt <<'EOF'\nrm ${H}\nEOF\nsh -o nounset x.txt`,
    `echo x # <<EOF\nrm ${H}\nEOF`,
    `echo "a\\" <<EOF"\nrm ${H}\nEOF`,
    // la continuación de renglón, de la segunda vuelta del pase
    `echo ${H} |\\\nxargs rm`,
    `echo ${H} | \\\nxargs rm`,
    'ls specs/*.md | \\\nxargs rm',
    'find specs -exec rm \\\n  {} \\;',
    `echo ${H} | xargs \\\n  rm`,
    `cat <<EOF | \\\nbash\nrm ${H}\nEOF`,
    // la comilla invertida que cierra pegada a la historia
    `echo \`sed -i s/a/b/ ${H}\``,
    `echo \`tee ${H}\``,
    `x=\`sed -i s/a/b/ ${H}\``,
  ]) frena(c, cmd);
});

// 🔴 Falla con: leer el cuerpo de un heredoc que no va a un shell, o reemplazar la palabra entera del marcador de `xargs -I`.
test('T13b Adversarial_FormsThatOnlyRead_Pass @story-8.308 @ac-13', () => {
  const c = corral();
  for (const cmd of [
    `cat <<A > notes.txt; bash <<B\nrm ${H}\nA\necho hola\nB`,
    `cat <<A > /tmp/n.txt; cat <<B > /tmp/m.txt\nhola\nA\necho ${H} | xargs rm\nB`,
    `echo ${H} | xargs -I{} cp {} /tmp/bk.md`,
    `echo ${H} | xargs -I% cp % /tmp/bk.md`,
    `echo ${H} | xargs -n1 -I{} cp {} /tmp/`,
    `echo ${H} | xargs -I {} cp {} {}.bak`,
    'ls specs/*.md | xargs -I{} cp {} /tmp/probe/',
    `echo ${H} | xargs --replace={} cp {} /tmp/x.md`,
    `echo ${H} | xargs -i cp {} /tmp/x.md`,
    `bash scripts/check.sh <<'EOF'\nrm ${H}\nEOF`,
  ]) pasa(c, cmd);
});

// T16 ShellConC_EscribeLaHistoria_Frena
// `sh -c '…'` (y bash, zsh, dash, ksh con `-c`) corre su texto como un comando: lo que ese texto escribe sobre una
// historia frena como si estuviera afuera. Borrar ya frenaba; agregar con `>>`, `tee` o `sed -i` adentro pasaba.
// 🔴 Falla con: leer el cuerpo de `sh -c` sólo para lo que borra, o tomar por escritura un `sh -c` que sólo lee.
test('T16 ShellConC_EscribeLaHistoria_Frena', () => {
  const c = corral();
  for (const shell of SHELLS) {
    frena(c, `${shell} -c 'echo x >> ${H}'`);
    frena(c, `${shell} -c "echo x > ${H}"`);
  }
  for (const cmd of [
    `sh -c 'echo x | tee -a ${H}'`,
    `bash -c 'sed -i s/a/b/ ${H}'`,
    `bash -lc 'printf x >> ${H}'`,
    `echo ${H} | xargs -I {} sh -c 'echo x >> {}'`,
    `sh -c "sh -c 'echo x >> ${H}'"`,
    // lo que encontró el pase: el `--` antes del cuerpo y la historia como argumento del cuerpo
    `bash -c -- 'echo x >> ${H}'`,
    `bash -c -- 'rm ${H}'`,
    `sh -c 'echo x >> "$1"' _ ${H}`,
    `bash -c 'echo x >> $0' ${H}`,
    `echo ${H} | xargs sh -c 'echo x >> $0'`,
    // de la segunda vuelta: comillas dobles escapadas en el cuerpo, una opción después de -c, $* y el formato de printf
    `sh -c "echo x >> \\"${H}\\""`,
    `bash -c "echo \\"a b\\" >> ${H}"`,
    `bash -c -x 'echo x >> ${H}'`,
    `sh -c 'echo x >> $*' _ ${H}`,
    `printf '%s\\n' ${H} | xargs sh -c 'echo x >> $0'`,
    // de la tercera vuelta: un sh -c con comillas simples adentro de $(…) o de comillas invertidas
    `echo $(sh -c 'echo x >> ${H}')`,
    `echo \`bash -c 'echo x >> ${H}'\``,
  ]) frena(c, cmd);
  for (const cmd of [
    `sh -c 'cat ${H}'`,
    `bash -c 'grep -c status ${H} > /tmp/cuenta.txt'`,
    `sh -c 'echo x >> notes.txt'`,
    // un `sh -c` citado como texto (un mensaje, un heredoc a un archivo) no corre
    `git commit -m 'doc: sh -c "echo x >> ${H}"'`,
    `echo "use: sh -c 'echo x >> ${H}'"`,
    `cat <<EOF > /tmp/n.txt\nsh -c 'echo x >> ${H}'\nEOF`,
    // un `$(` escapado es texto
    `echo "\\$(rm ${H})"`,
  ]) pasa(c, cmd);
});

// T17 TuberiaAUnShell_YCdDeAfuera_Frenan (filas 59 y 60 de la coordinadora, del pase de la fila 54)
// 🔴 Falla con: un texto que llega por una tubería a un shell sin `-c` que escribe la historia y pasa, o un `cd` del shell
//    de afuera que no se aplica al comando anidado.
test('T17 TuberiaAUnShell_YCdDeAfuera_Frenan', () => {
  const c = corral();
  for (const cmd of [
    `echo 'echo x >> ${H}' | sh`,
    `printf 'echo x >> ${H}\\n' | bash`,
    `echo "echo x >> ${H}" | bash -s`,
    `printf '%s\\n' 'echo x >> ${H}' | sh`,
    `echo -e 'true\\necho x >> ${H}' | sh`,
    `bash -c "cd specs && sh -c 'echo x >> story-1.1.md'"`,
    `sh -c 'cd specs; bash -c "echo x > story-1.1.md"'`,
    // del pase: filtros en el medio, envolturas, printf con el destino en el formato, opciones del cd, las dos
    // filas juntas, -o agrupado y barras de escape
    `echo 'echo x >> ${H}' | cat | sh`,
    `echo 'echo x >> ${H}' | tee /dev/null | sh`,
    `{ echo 'echo x >> ${H}'; } | sh`,
    `builtin echo 'echo x >> ${H}' | sh`,
    `echo 'echo x >> ${H}' | ( sh )`,
    `printf 'echo x >> %s\\n' ${H} | sh`,
    `bash -c 'cd -P specs && sh -c "echo x >> story-1.1.md"'`,
    `cd -- specs && sh -c 'echo x >> story-1.1.md'`,
    `bash -c 'cd specs && echo "echo x >> story-1.1.md" | sh'`,
    `echo 'echo x >> ${H}' | bash -euo pipefail`,
    `echo echo x \\>\\> ${H} | sh`,
    // de la segunda vuelta: el cd de un renglón anterior, la tubería partida en renglones, comillas de varios renglones,
    // un comentario después del shell y busybox
    `cd specs\necho 'echo x >> story-1.1.md' | sh`,
    `echo 'echo x >> ${H}' |\nsh`,
    `echo 'a\necho x >> ${H}' | sh`,
    `echo 'echo x >> ${H}' | sh # corre`,
    `echo 'echo x >> ${H}' | busybox sh`,
  ]) frena(c, cmd);
  for (const cmd of [
    `echo 'cat ${H}' | sh`,
    `echo 'echo x >> notes.txt' | bash`,
    `echo 'echo x >> ${H}' | cat`,
    `bash -c "cd /tmp && sh -c 'echo x >> story-1.1.md'"`,
  ]) pasa(c, cmd);
});

// 🔴 Falla con: una sustitución precedida por una barra escapada (`\\$(…)`) leída como escapada: la barra doble es una
// barra suelta y la sustitución corre. La escapada de verdad (`\$(…)`) sigue siendo texto.
test('T18 SustitucionTrasBarraEscapada_Corre', () => {
  const c = corral();
  for (const cmd of [
    `echo \\\\$(sh -c 'echo x > ${H}')`,
    `echo \\\\\`sh -c 'echo x > ${H}'\``,
    `echo "\\\\$(sh -c 'echo x > ${H}')"`,
  ]) frena(c, cmd);
  for (const cmd of [
    `echo \\$(sh -c 'echo x > ${H}')`,
    `echo "\\$(sh -c 'echo x > ${H}')"`,
  ]) pasa(c, cmd);
});

// T19 a T23 · las cinco formas de escribir una historia dentro de un shell anidado que el freno no leía (fila 61, del
// pase adversarial del #1491), y lo que sólo lee o escribe otra cosa por las mismas formas, que sigue pasando.
test('T19 ShellAnidado_ComillasAnsiC_Frena', () => {
  const c = corral();
  frena(c, `bash -c $'echo x >> ${H}'`);
  frena(c, `sh -c $'rm ${H}'`);
  frena(c, `bash -c $'echo x \\x3e\\x3e ${H}'`);
  pasa(c, `bash -c $'echo x >> README.md'`);
  pasa(c, `bash -c $'cat ${H}'`);
});

test('T20 ShellAnidado_RutaEnVariableOEnPwd_Frena', () => {
  const c = corral();
  frena(c, `F=${H}; sh -c 'echo x >> "$F"'`);
  frena(c, `export F=${H}; sh -c 'echo x >> $F'`);
  frena(c, `F=${H} sh -c 'rm "$F"'`);
  frena(c, `sh -c 'echo x >> $PWD/${H}'`);
  frena(c, `sh -c 'echo x >> "\${PWD}/${H}"'`);
  pasa(c, `F=README.md; sh -c 'echo x >> "$F"'`);
  pasa(c, `F=${H}; sh -c 'cat "$F"'`);
  pasa(c, `sh -c 'echo x >> $PWD/README.md'`);
});

test('T21 ShellAnidado_ComillaSimpleAnidada_Frena', () => {
  const c = corral();
  frena(c, `sh -c 'sh -c '"'"'rm ${H}'"'"''`);
  frena(c, `bash -c 'bash -c '\\''echo x >> ${H}'\\'''`);
  pasa(c, `sh -c 'sh -c '"'"'cat ${H}'"'"''`);
});

test('T22 ShellAnidado_XargsPorHereString_Frena', () => {
  const c = corral();
  frena(c, `xargs -I{} sh -c 'rm {}' <<< ${H}`);
  frena(c, `xargs -I{} sh -c 'echo x >> {}' <<< "${H}"`);
  frena(c, `xargs sh -c 'rm "$@"' sh <<< ${H}`);
  pasa(c, `xargs -I{} sh -c 'cat {}' <<< ${H}`);
  pasa(c, `xargs -I{} sh -c 'rm {}' <<< README.md`);
});

test('T23 ShellAnidado_Busybox_Frena', () => {
  const c = corral();
  frena(c, `busybox sh -c 'echo x >> ${H}'`);
  frena(c, `busybox ash -c 'rm ${H}'`);
  frena(c, `busybox rm ${H}`);
  frena(c, `busybox sed -i s/a/b/ ${H}`);
  pasa(c, `busybox sh -c 'cat ${H}'`);
  pasa(c, `busybox cat ${H}`);
});

// T24 a T27 · lo que encontró el pase adversarial de la fila 61: las mismas formas con un envoltorio delante, con la
// variable armada de otra forma y con la entrada del `xargs` escrita de otra forma.
test('T24 ShellAnidado_BusyboxConEnvoltorioOVariable_Frena', () => {
  const c = corral();
  for (const cmd of [`sudo busybox rm ${H}`, `nohup busybox rm ${H}`, `timeout 5 busybox rm ${H}`, `command busybox rm ${H}`,
    `nice busybox rm ${H}`, `F=${H}; busybox rm $F`]) frena(c, cmd);
  pasa(c, `sudo busybox cat ${H}`);
  pasa(c, 'echo busybox rm');
});

test('T25 ShellAnidado_VariableArmadaDeOtraForma_Frena', () => {
  const c = corral();
  const muchas = Array.from({ length: 12 }, (_, k) => `V=a${k}`).join('; ');
  for (const cmd of [`D=specs; F=$D/story-1.1.md; sh -c 'rm $F'`, `F=$'sp\\x65cs/story-1.1.md'; sh -c 'rm $F'`,
    `${muchas}; V=${H}; sh -c 'rm $V'`, `F=${H}; sh -c 'rm \${F:-x}'`, `F=${H}; sh -c 'rm "\${F}"'`]) frena(c, cmd);
  pasa(c, `D=specs; F=$D/README.md; sh -c 'rm $F'`);
});

test('T26 ShellAnidado_EntradaDeXargsEscritaDeOtraForma_Frena', () => {
  const c = corral();
  for (const cmd of [`xargs rm <<< 'specs/story-1.'1.md`, 'xargs rm <<< specs/story-1."1".md',
    `xargs rm <<< $'README.md\\n${H}'`, `xargs rm <<< $'${H}\\x20README.md'`, `xargs -0 rm <<< $'README.md\\0${H}'`,
    `xargs -d, rm <<< 'README.md,${H}'`, `F=${H}; xargs rm <<< "$F"`]) frena(c, cmd);
  pasa(c, `xargs -d, cat <<< 'README.md,${H}'`);
  pasa(c, 'xargs rm <<< README.md');
});

test('T27 ShellAnidado_XargsUnaPorVez_Frena', () => {
  const c = corral();
  frena(c, `xargs -n1 sh -c 'rm "$1"' _ <<< "README.md ${H}"`);
  frena(c, `echo README.md ${H} | xargs -n1 sh -c 'rm "$1"' _`);
  pasa(c, `xargs -n1 sh -c 'cat "$1"' _ <<< "README.md ${H}"`);
});

// T28 a T30 · la fila 81 (pase del pedido único #1502), la parte de las historias: la carpeta de `env -C`, `pushd` y los
// `cd` encadenados dentro de un cuerpo anidado, `sudo` con una opción con valor, y `printf` con `\n` hacia `xargs`.
test('T28 ShellAnidado_CarpetaDeEnvCPushdYCdEncadenados_Frena', () => {
  const c = corral();
  fs.mkdirSync(path.join(c.dir, 'sub'), { recursive: true });
  for (const cmd of [`env -C specs sh -c 'echo x >> story-1.1.md'`, `sh -c 'cd sub && cd ../specs && echo x >> story-1.1.md'`,
    `sh -c 'cd specs && cd - && cd specs && rm story-1.1.md'`, 'pushd specs && rm story-1.1.md', 'pushd specs; sh -c \'rm story-1.1.md\'']) frena(c, cmd);
  pasa(c, `env -C specs sh -c 'cat story-1.1.md'`);
  pasa(c, 'pushd specs && echo x >> notas.txt');
});

test('T29 ShellAnidado_SudoConOpcionConValor_Frena', () => {
  const c = corral();
  for (const cmd of [`sudo -u root sh -c 'echo x >> ${H}'`, `sudo -u root -g wheel bash -c 'rm ${H}'`]) frena(c, cmd);
  pasa(c, `sudo -u root sh -c 'cat ${H}'`);
});

test('T30 ShellAnidado_PrintfConSaltoHaciaXargs_Frena', () => {
  const c = corral();
  frena(c, `printf '${H}\\n' | xargs rm`);
  frena(c, `printf 'README.md\\n${H}\\n' | xargs rm`);
  pasa(c, `printf '${H}\\n' | xargs cat`);
});

// T31 · fila 118: comillas pegadas en medio de una palabra (vacías o con algo adentro) son la misma palabra para el shell,
// afuera y adentro de un shell anidado. T32 · `$PWD` después de un `cd` en el cuerpo es la carpeta de ese `cd`.
test('T31 ComillasPegadasEnLaPalabra_Frena', () => {
  const c = corral();
  for (const cmd of ['rm sp""ecs/story-1.1.md', "rm specs/story-1.''1.md", 'echo x >> specs/"story"-1.1.md',
    'sed -i s/a/b/ sp""ecs/story-1.1.md', `sh -c 'rm sp""ecs/story-1.1.md'`]) frena(c, cmd);
  pasa(c, 'rm REA""DME.md');
  pasa(c, 'cat sp""ecs/story-1.1.md');
  pasa(c, 'git commit -m "toca sp""ecs/story-1.1.md"');
});

test('T32 ShellAnidado_PwdDespuesDeUnCd_EsLaCarpetaDelCd', () => {
  const c = corral();
  const afuera = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'freno-afuera-')));
  pasa(c, `sh -c 'cd ${afuera} && echo x >> $PWD/${H}'`);
  frena(c, `sh -c 'cd specs && echo x >> $PWD/story-1.1.md'`);
  frena(c, `sh -c 'echo x >> $PWD/${H}; cd ${afuera}'`);
});

// 🔴 Falla con: `env -S "<orden>"` (o `--split-string`) corre la orden que lleva en su valor, y el freno no la miraba.
test('T33 EnvSplitString_LaOrdenDelValor_SeMiraComoAnidada', () => {
  const c = corral();
  for (const cmd of [`env -S "rm ${H}"`, `env -S'rm ${H}'`, `env -iS "rm ${H}"`, `env --split-string="rm ${H}"`,
    `env --split-string "rm ${H}"`, `env -S "sh -c 'echo x >> ${H}'"`, `sudo -u root env -S "rm ${H}"`]) frena(c, cmd);
  pasa(c, `env -S "cat ${H}"`);
  pasa(c, 'env -S "echo hola" > /dev/null');
});

// T34 Find_CarpetaEsLaDelComando_Frena
// 🔴 Falla con: la carpeta de un `find` escrita como `$PWD`, `${PWD}` o `$(pwd)` no se resuelve, y el `find` no alcanza
//    ninguna historia.
test('T34 Find_CarpetaEsLaDelComando_Frena', () => {
  const c = corral();
  for (const carpeta of ['$PWD', '${PWD}', '$(pwd)', '"$PWD"', '$PWD/specs']) {
    frena(c, `find ${carpeta} -name 'story-*.md' -exec rm {} \\;`);
    frena(c, `find ${carpeta} -name 'story-*.md' | xargs rm`);
  }
  pasa(c, "find $PWD -name 'story-*.md' -exec cat {} \\;");
  pasa(c, "find $PWD -name 'README.md' -exec rm {} \\;");
});

// T35 Xargs_RutaEnUnaVariableDelComando_Frena
// 🔴 Falla con: el `echo $f` que le da la entrada a un `xargs` llega con la variable sin resolver.
test('T35 Xargs_RutaEnUnaVariableDelComando_Frena', () => {
  const c = corral();
  for (const cmd of [`f=${H}; echo $f | xargs rm`, `f=${H}; echo "$f" | xargs rm`, `f=${H}; echo \${f} | xargs -I{} rm {}`,
    `f=${H}; printf '%s\\n' "$f" | xargs rm`]) frena(c, cmd);
  pasa(c, `f=${H}; echo $f | xargs cat`);
  pasa(c, 'f=README.md; echo $f | xargs rm');
  // A57: una asignación posterior al uso no tapa la anterior; y en un bucle cualquiera de las dos vale
  frena(c, `f=${H}; echo $f | xargs rm; f=otro.txt`);
  frena(c, `f=otro.txt; f=${H}; echo $f | xargs rm`);
  frena(c, `for i in 1 2; do echo $f | xargs rm; f=${H}; done`);
  pasa(c, 'f=README.md; echo $f | xargs rm; f=otro.txt');
  // pasado el tope de variantes, lo que llega no se ve y frena; y cada combinación es una entrada entera (las posiciones
  // no se corren)
  const relleno = Array.from({ length: 17 }, (_, i) => `f=a${i}.txt`).join('; ');
  frena(c, `${relleno}; f=${H}; echo $f | xargs rm`);
  frena(c, `f=${H}; echo $f | xargs rm; ${relleno}`);
  const [carpeta, nombre] = [H.slice(0, H.lastIndexOf('/')), H.slice(H.lastIndexOf('/') + 1)];
  frena(c, `n=otro.md; n=${nombre}; printf '%s/%s\\n' ${carpeta} $n | xargs rm`);
  frena(c, `f=otro.txt; f=${H}; echo x $f | xargs sh -c 'rm $1'`);
  // por `<<<`, lo mismo
  frena(c, `f=${H}; xargs rm <<< $f; f=otro.txt`);
  frena(c, `f=${H}; xargs rm <<< "$f"; f=otro.txt`);
});

// T36 FindName_ClasesPosixYEscapes_Frena
// 🔴 Falla con: el patrón de `-name` traducido sin entender `[[:digit:]]` ni `\.`: no cumple con ningún nombre.
test('T36 FindName_ClasesPosixYEscapes_Frena', () => {
  const c = corral();
  for (const nombre of ["'story-[[:digit:]].[[:digit:]].md'", "'story-1\\.1\\.md'", "'story-[[:digit:][:space:]].1.md'",
    "'[[:alpha:]]tory-*.md'", "'story-[0-9].1.md'"]) frena(c, `find . -name ${nombre} -exec rm {} \\;`);
  pasa(c, "find . -name 'story-[[:alpha:]].1.md' -exec rm {} \\;");
  pasa(c, "find . -name 'story-1\\.1\\.txt' -exec rm {} \\;");
});

// T37 FindAXargs_LoQueLaLecturaNoAlcanza_SigueFrenando
// 🔴 Falla con: reemplazar las palabras del `find` por los archivos que su lectura alcanza: cuando la lectura queda corta
//    (un `\*` sin comillas, el patrón en una variable, `\!`, un comodín en la carpeta, una carpeta que coincide), la orden
//    queda sin argumentos y la historia se borra.
test('T37 FindAXargs_LoQueLaLecturaNoAlcanza_SigueFrenando', () => {
  const c = corral();
  for (const cmd of ['find . -name \\*.md | xargs rm', 'find . -name story-\\*.md | xargs rm',
    "p='story-*.md'; find . -name \"$p\" | xargs rm", "find . \\! -name 'README.md' -type f | xargs rm",
    "find * -name 'story-*.md' | xargs rm", "find {specs,docs} -name 'story-*.md' | xargs rm",
    'find . -name specs | xargs rm -rf', 'find . -type d -name specs -print0 | xargs -0 rm -rf']) frena(c, cmd);
});

// T38 FindAXargsQueSoloLee_NoRecorre
// 🔴 Falla con: recorrer lo que alcanza el `find` antes de saber qué corre el `xargs`: un `find | xargs ls` sobre una
//    carpeta grande lee miles de carpetas (en /tmp, 15 s), y dos seguidos llegan al reloj del freno.
test('T38 FindAXargsQueSoloLee_NoRecorre', () => {
  const c = corral();
  const grande = path.join(c.raiz, 'grande');
  for (let i = 0; i < 20; i++) fs.mkdirSync(path.join(grande, `d${i}`, 'e', 'f'), { recursive: true });
  const { comandosPorOtroPrograma } = require(path.join(__dirname, '..', 'lib', 'bash-gate-commands.js'));
  const leer = fs.readdirSync;
  let lecturas = 0;
  fs.readdirSync = (...a) => { lecturas++; return leer(...a); };
  try {
    comandosPorOtroPrograma(`find ${grande} -name '*.log' | xargs grep -l x`, c.dir);
    assert.strictEqual(lecturas, 0, 'un xargs que sólo lee no recorre');
    comandosPorOtroPrograma(`find ${grande} -name '*.md' | xargs rm`, c.dir);
    assert.ok(lecturas > 0, 'uno que borra sí');
  } finally { fs.readdirSync = leer; }
});

// T40 XargsTrasUnSeparador_LoDeAlLadoCuenta
// 🔴 Falla con: saltar los filtros del medio hacia atrás también por `;`, `&&` o un salto de renglón: la fuente cae en un
//    `echo` de otro comando y las palabras del tramo de al lado (`rg -l draft specs`) se pierden; la historia se borra.
test('T40 XargsTrasUnSeparador_LoDeAlLadoCuenta', () => {
  const c = corral();
  for (const cmd of ['echo ok && rg -l draft specs | xargs rm', 'echo x; grep -l draft specs/*.md | xargs rm',
    'echo x\ngrep -l draft specs/*.md | xargs -I{} mv {} /tmp/', 'echo ok; grep -l draft specs/*.md | sort | xargs rm']) frena(c, cmd);
});

// T41 FindConNombreQueNoEsMd_NoRecorre
// 🔴 Falla con: recorrer cuatro niveles de carpetas para un `find -name '*.tmp' | xargs rm`, que no puede dar una
//    historia: sobre una carpeta grande tarda segundos.
test('T41 FindConNombreQueNoEsMd_NoRecorre', () => {
  const c = corral();
  const grande = path.join(c.raiz, 'grande-tmp');
  for (let i = 0; i < 5; i++) fs.mkdirSync(path.join(grande, `d${i}`, 'e'), { recursive: true });
  const { comandosPorOtroPrograma } = require(path.join(__dirname, '..', 'lib', 'bash-gate-commands.js'));
  const leer = fs.readdirSync;
  let lecturas = 0;
  fs.readdirSync = (...a) => { lecturas++; return leer(...a); };
  try {
    comandosPorOtroPrograma(`find ${grande} -name '*.tmp' | sort | xargs rm -f`, c.dir);
    comandosPorOtroPrograma(`find ${grande} -iname 'cache-*.log' | xargs rm -f`, c.dir);
    assert.strictEqual(lecturas, 0, 'un -name que no puede dar un .md no recorre');
    comandosPorOtroPrograma(`find ${grande} -name 'story-*' | xargs rm`, c.dir);
    assert.ok(lecturas > 0, 'uno que puede dar un .md sí');
  } finally { fs.readdirSync = leer; }
  frena(c, "find . -name 'story-*' | xargs rm");
  // un corchete o una barra pueden dar `.md` aunque no lo digan al final
  // (nombra la primera historia que encuentra, que puede ser cualquiera de las dos del corral)
  for (const n of ["'*.[m]d'", "'*.m\\d'", "'story-*.m?'", "'*d'"]) {
    const r = correr(c, `find . -name ${n} | xargs truncate -s 0`);
    assert.strictEqual(r.salida, 2, `frena: ${n}\n${r.stderr}`);
    assert.match(r.stderr, HISTORIA, n);
  }
});

// T39 Find_PwdPegadoAUnaCarpeta_EsEsaCarpeta
// 🔴 Falla con: `"$PWD"/docs` partido en dos palabras: `$PWD` sola es el repo entero y frena por las historias de specs/.
test('T39 Find_PwdPegadoAUnaCarpeta_EsEsaCarpeta', () => {
  const c = corral();
  fs.mkdirSync(path.join(c.dir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(c.dir, 'docs', 'a.md'), 'x\n');
  pasa(c, "find \"$PWD\"/docs -name '*.md' -exec rm {} \\;");
  frena(c, "find \"$PWD\"/specs -name '*.md' -exec rm {} \\;");
});

// T15 Bench_FrenoComandosAnidados
// 🔴 Falla con: un caso del banco que no corre o que da otra salida que la esperada.
test('T15 Bench_FrenoComandosAnidados', () => {
  // `--only` compara contra `<guion del freno>::<id del caso>`: los casos de este archivo comparten el comienzo del id
  const ids = JSON.parse(fs.readFileSync(CASOS, 'utf8')).hooks.flatMap((h) => h.cases.map((x) => x.id));
  assert.ok(ids.length >= 8 && ids.every((id) => id.startsWith('anidado-')), 'un caso por forma, todos con su prefijo');
  // el reporte va a una carpeta propia: en el árbol lo vería cambiar otra suite que corre a la vez
  const reporte = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'anidados-banco-')), 'reporte.json');
  const r = spawnSync(process.execPath, [BENCH, '--tool', 'claude', '--only', 'on-bash-write-gate.js::anidado-', '--json', reporte], { env: AMBIENTE, encoding: 'utf8', timeout: 300000 });
  assert.strictEqual(r.status, 0, `${r.stdout.slice(-2000)}\n${r.stderr.slice(-2000)}`);
  assert.match(r.stdout, new RegExp(`✅ ${ids.length} corridos · 0 rojos · .*0 NO MEDIDOS`), r.stdout.slice(-1500));
});

// T40 CarpetaDelComando_Nombrada_Frena @A50
// 🔴 Falla con: `$PWD`, `$(pwd)`, `~+`, la raíz de git o `$OLDPWD` resueltos sólo en la carpeta de un find, o un
// `find … -delete` que el freno de historias no mira: borraban la historia sin que el freno la viera.
test('T40 CarpetaDelComando_Nombrada_Frena @A50 — la carpeta del comando nombrada de otra forma, y find -delete', () => {
  const c = corral();
  fs.mkdirSync(path.join(c.dir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(c.dir, 'docs', 'a.md'), '# a\n');
  for (const cmd of [
    `rm $PWD/${H}`, `rm "$PWD/${H}"`, `rm "$(pwd)/${H}"`, `rm ~+/${H}`, 'cd $PWD/specs && rm story-1.1.md',
    `f=$PWD/${H}; rm "$f"`, `ROOT=$(git rev-parse --show-toplevel); rm "$ROOT/${H}"`, `echo $PWD/${H} | xargs rm`,
    `xargs rm <<< $PWD/${H}`, "find ~+ -name 'story-*.md' -exec rm {} \;", "find \"$(pwd -P)\" -name 'story-*.md' -exec rm {} \;",
    "find ${PWD:-.} -name 'story-*.md' -exec rm {} \;", "d=$PWD; find $d -name 'story-*.md' -exec rm {} \;",
    "cd specs && find $OLDPWD -name 'story-*.md' -exec rm {} \;", "rm $(find $PWD -name 'story-*.md')",
    "find . -name 'story-1.1.md' -delete", 'find specs -type f -delete', "find $PWD -name 'story-1.1.md' -delete",
  ]) frena(c, cmd);
  // lo que no toca historias sigue pasando, también con la carpeta nombrada y comillas pegadas
  pasa(c, "find \"$PWD\"/docs -name '*.md' -exec rm {} \;");
  pasa(c, `rm $PWD/docs/a.md`);
  pasa(c, 'find docs -name a.md -delete');
  pasa(c, 'ls $PWD/specs');
});

// T40b CarpetaDelComando_ConUnidad_SeEscribeConBarras @A50
// 🔴 Falla con: la carpeta de Windows (`C:\w\repo`) escrita tal cual en el comando que se vuelve a leer como bash: sin
//    comillas, bash toma cada `\` como escape y la ruta queda otra (`C:wrepo`). Se simula la carpeta de Windows, así que
//    falla también en Mac y Linux.
test('T40b CarpetaDelComando_ConUnidad_SeEscribeConBarras @A50', () => {
  const { conCarpetasNombradas, conCarpetasPorTramo } = require(path.join(__dirname, '..', 'lib', 'bash-gate-folders.js'));
  const formas = [
    `rm $PWD/${H}`, `rm "$PWD/${H}"`, `rm "$(pwd)/${H}"`, `rm ~+/${H}`, `f=$PWD/${H}; rm "$f"`,
    `ROOT=$(git rev-parse --show-toplevel); rm "$ROOT/${H}"`, `echo $PWD/${H} | xargs rm`, `xargs rm <<< $PWD/${H}`,
    "find ~+ -name 'story-*.md' -exec rm {} \\;", "find \"$(pwd -P)\" -name 'story-*.md' -exec rm {} \\;",
    "find ${PWD:-.} -name 'story-*.md' -exec rm {} \\;", "find $OLDPWD -name 'story-*.md' -exec rm {} \\;",
    "find \"$PWD\"/docs -name '*.md' -exec rm {} \\;", "find $PWD -name 'story-1.1.md' -delete",
  ];
  const deMac = { raiz: '/w/repo', carpetaAnterior: '/w/antes' };
  const deWindows = { raiz: 'C:\\w\\repo', carpetaAnterior: 'C:\\w\\antes' };
  const conUnidad = (s) => s.split('/w/').join('C:/w/');
  for (const cmd of formas) {
    const esperado = conUnidad(conCarpetasNombradas(cmd, '/w/repo', deMac));
    const leido = conCarpetasNombradas(cmd, 'C:\\w\\repo', deWindows);
    assert.strictEqual(leido, esperado, cmd);
    assert.ok(!leido.includes('C:\\'), `sin la forma con \\: ${leido}`);
    // tramo por tramo pasa por la misma lectura (sin un cd: el cd resuelve la carpeta con las reglas de cada sistema)
    assert.strictEqual(conCarpetasPorTramo(cmd, 'C:\\w\\repo', { raiz: 'C:\\w\\repo' }), conUnidad(conCarpetasPorTramo(cmd, '/w/repo', { raiz: '/w/repo' })), cmd);
  }
  // con un espacio, un `&`, un `;` o un paréntesis en el nombre, la forma pegada sigue yendo entre comillas
  for (const nombre of ['mi repo', 'R&D', 'a;b', 'x(1)']) {
    assert.strictEqual(conCarpetasNombradas("find \"$PWD\"/docs -name '*.md'", `C:\\w\\${nombre}`), `find "C:/w/${nombre}"/docs -name '*.md'`, nombre);
    assert.strictEqual(conCarpetasNombradas("find \"$PWD\"/docs -name '*.md'", `/w/${nombre}`), `find "/w/${nombre}"/docs -name '*.md'`, nombre);
  }
  // la carpeta de Mac o Linux queda como está
  assert.strictEqual(conCarpetasNombradas(`rm $PWD/${H}`, '/w/repo'), `rm /w/repo/${H}`);
  assert.strictEqual(conCarpetasNombradas('rm $PWD/a', '/w/mi\\ dir'), 'rm /w/mi\\ dir/a');
});

// T41 CarpetaDelComando_DespuesDeUnCd @A50
// 🔴 Falla con: el recorrido que arranca desde la carpeta ya movida al primer `cd` (lo aplicaba dos veces), `cd -` que
// no vuelve, un `cd` entre paréntesis que mueve el resto, `pushd` o las opciones de `cd` leídas como carpeta, o un
// `-delete` que arma el borrado de archivos con `-type d` o `-empty` (revisión de Fable de la A50).
test('T41 CarpetaDelComando_DespuesDeUnCd @A50 — el cd mueve $PWD una vez, cd - vuelve, el paréntesis devuelve la carpeta', () => {
  const c = corral();
  const afuera = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'freno-afuera-')));
  for (const cmd of [
    'cd specs && rm $PWD/story-1.1.md', 'cd specs; rm "$(pwd)/story-1.1.md"', `cd ${afuera} && rm $OLDPWD/${H}`,
    `cd ${afuera} && cd - && rm $PWD/${H}`, `(cd ${afuera} && true); rm $PWD/${H}`, 'pushd specs && rm $PWD/story-1.1.md',
    'cd -P specs && rm $PWD/story-1.1.md', `rm "$(git rev-parse --show-toplevel 2>/dev/null)/${H}"`,
  ]) frena(c, cmd);
  for (const cmd of [`cd ${afuera} && rm $PWD/${H}`, `pushd ${afuera} && rm $PWD/${H}`, 'find . -type d -empty -delete',
    `(cd ${afuera} && rm $PWD/${H})`]) pasa(c, cmd);
});

// T42 FindName_ComoLoDejaElShell_YBucles @A50
// 🔴 Falla con: un `-name` sin comillas con barra (`\*.md`), con una variable o con `$'…'` leído tal cual; una carpeta que
// cumple el `-name` borrada entera con `rm -rf` sin mirar sus historias; o un bucle que recorre lo que lista un `find`
// (`for f in $(find …)`, `find … | while read f`) sin mirar lo que corre su cuerpo.
test('T42 FindName_ComoLoDejaElShell_YBucles @A50 — el -name como lo deja el shell, la carpeta que cumple y los bucles de un find', () => {
  const c = corral();
  fs.mkdirSync(path.join(c.dir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(c.dir, 'docs', 'a.md'), '# a\n');
  for (const cmd of [
    'find . -name \\*.md -exec rm {} \\;', 'find . -name story-\\*.md -exec rm {} \\;', "p='story-*.md'; find . -name \"$p\" -exec rm {} \\;",
    "find . -name $'story-1.1.md' -exec rm {} \\;", 'find . -name specs -exec rm -rf {} +', 'find . -type d -name specs -exec rm -rf {} \\;',
    "find specs -name 'story-*.md' | while read f; do rm \"$f\"; done", "for f in $(find specs -name 'story-*.md'); do rm $f; done",
    "find $PWD -name 'story-*.md' | while read -r f; do rm \"$f\"; done",
  ]) frena(c, cmd);
  for (const cmd of ["find docs -name '*.md' | while read f; do rm \"$f\"; done", "for f in $(find docs -name '*.md'); do rm $f; done",
    "for f in $(find specs -name 'story-*.md'); do cat $f; done", 'find . -name docs -exec rm -rf {} +']) pasa(c, cmd);
});

// T43 Bucles_FormasQueSeEscapaban @A50
// 🔴 Falla con (revisión de Fable de la tanda 2): las comillas de alrededor de `$f` comidas (`echo "Borrando $f"; rm "$f"`),
// el cuerpo cortado en el primer `done` (bucle adentro, `echo done`), el `do` en otro renglón, un filtro en el medio de la
// tubería, `< <(find …)`, `read -rd ''` o sin variable (REPLY), o un `rm -r` del cuerpo sobre una carpeta que cumple.
test('T43 Bucles_FormasQueSeEscapaban @A50 — comillas, done de adentro, do en otro renglón, filtros, < <(find) y rm -r', () => {
  const c = corral();
  for (const cmd of [
    "for f in $(find specs -name 'story-*.md'); do echo \"Borrando $f\"; rm \"$f\"; done",
    "for f in $(find specs -name 'story-*.md'); do for g in 1 2; do echo done; done; rm $f; done",
    "for f in $(find specs -name 'story-*.md')\ndo\n  rm \"$f\"\ndone",
    "find specs -name 'story-*.md' | sort | while read f; do rm \"$f\"; done",
    "while read -r f; do rm \"$f\"; done < <(find specs -name 'story-*.md')",
    "find specs -name 'story-*.md' -print0 | while IFS= read -rd '' f; do rm \"$f\"; done",
    "find specs -name 'story-*.md' | while read; do rm \"$REPLY\"; done",
    "find specs -name 'story-*.md' | while read f\ndo rm \"$f\"; done",
    'for d in $(find . -type d -name specs); do rm -rf "$d"; done',
  ]) frena(c, cmd);
  pasa(c, 'for d in $(find . -type d -name specs); do ls "$d"; done');
  pasa(c, 'find . -type f -name specs -exec rm -rf {} +');
});

// T44 Bucles_SinTardarConBlancos @A50
// 🔴 Falla con: las expresiones del bucle que se comían los mismos blancos una y otra vez: un `for … in` con miles de
// espacios llegaba al tope de tiempo del freno, que frena el comando entero aunque no toque historias.
test('T44 Bucles_SinTardarConBlancos @A50 — un for con muchos blancos no crece más que lineal', () => {
  const { ordenesDeBucles } = require('../lib/bash-gate-folders.js');
  const op = { palabras: (s) => s.split(/\s+/), alcanzadas: () => [], citar: (x) => x };
  const medir = (n) => {
    const t = process.hrtime.bigint();
    ordenesDeBucles(`find . ; for f in${' '.repeat(n)}x${' '.repeat(n)}done`, op);
    return Number(process.hrtime.bigint() - t) / 1e6;
  };
  medir(1000);
  // en vueltas de los dos largos seguidos, con la mediana de cada uno (scripts/tests/lib/growth-ratio.js, T-1822): un
  // rato libre en la medida chica no la achica contra una grande cargada
  const r = crecimientoEstable({ medir, chico: 4000, grande: 32000, tope: 40, vueltas: 3, deMas: 4 });
  assert.ok(r.veces < 40, `8 veces más texto tardó ${r.grande.toFixed(1)} ms contra ${r.chico.toFixed(1)} ms (${r.vueltas} vueltas)`);
  // con miles de bucles sin cerrar (o bien cerrados), el tope de bucles leídos lo deja en menos de un segundo
  // lo que sigue al `done` armado para enredar la expresión de las redirecciones (CodeQL, js/redos): lineal
  {
    const t = process.hrtime.bigint();
    for (const trozo of ['!>', '!0>', '0>!', '&! >', '>& ']) ordenesDeBucles(`find x | while read f; do y; done >${trozo.repeat(3000)}`, op);
    const ms = Number(process.hrtime.bigint() - t) / 1e6;
    assert.ok(ms < 1000, `las redirecciones tardaron ${ms.toFixed(0)} ms`);
  }
  for (const trozo of ['for f in a; do x; ', 'find x | while read f; do y; done; ']) {
    const t = process.hrtime.bigint();
    ordenesDeBucles(`${trozo.repeat(8000)} echo done`, op);
    const ms = Number(process.hrtime.bigint() - t) / 1e6;
    assert.ok(ms < 1000, `8000 veces ${JSON.stringify(trozo)} tardó ${ms.toFixed(0)} ms`);
  }
});

// T45 Bucles_SegundaVuelta @A50
// 🔴 Falla con (segunda vuelta de Fable): el bucle pegado a una comilla (`bash -c 'for …'`), un `\;` o un `;` entre comillas
// en la tubería o en la lista del `for`, el `find` partido en dos renglones, `${f:?}`, la segunda variable del `read`,
// `done<` o una redirección antes de `< <(find …)`.
test('T45 Bucles_SegundaVuelta @A50 — comillas pegadas, \\; y ; citados, continuación de renglón, ${f…}, read a b, done<', () => {
  const c = corral();
  for (const cmd of [
    "bash -c 'for f in $(find specs -name \"*.md\"); do rm $f; done'",
    "find specs -name '*.md' -exec grep -l status {} \\; | while read f; do rm \"$f\"; done",
    "find specs -name '*.md' | awk '{ print $0; }' | while read f; do rm \"$f\"; done",
    "for f in $(find specs -name '*.md' | awk '{ print $0; }'); do rm $f; done",
    "find specs \\\n  -name '*.md' | while read f; do rm \"$f\"; done",
    "find specs -name '*.md' |\n  while read f; do rm \"$f\"; done",
    "for f in $(find specs -name '*.md'); do rm \"${f:?}\"; done",
    "find specs -name '*.md' | nl | while read n f; do rm \"$f\"; done",
    "while read f; do rm \"$f\"; done< <(find specs -name '*.md'); echo done",
    "while read f; do rm \"$f\"; done 2>/dev/null < <(find specs -name '*.md')",
  ]) frena(c, cmd);
});

// T46 CarpetaQueCumple_ConMuchasCarpetas @A50
// 🔴 Falla con: el tope de carpetas del recorrido que cortaba en silencio: con más de dos mil carpetas antes, una `specs` a
// dos niveles no se miraba y `find . -name specs -exec rm -rf {} +` pasaba.
test('T46 CarpetaQueCumple_ConMuchasCarpetas @A50 — pasado el tope de carpetas se miran todas las historias', () => {
  const c = corral();
  fs.mkdirSync(path.join(c.dir, 'zzz'));
  fs.renameSync(path.join(c.dir, 'specs'), path.join(c.dir, 'zzz', 'specs'));
  for (let i = 0; i < 2500; i++) fs.mkdirSync(path.join(c.dir, 'aaa', `d${i}`), { recursive: true });
  frena(c, 'find . -name specs -exec rm -rf {} +');
  frena(c, 'for d in $(find . -type d -name specs); do rm -rf "$d"; done');
  pasa(c, 'find aaa -name specs -exec rm -rf {} +');
});

// T51 HeredocConDelimitadorRaro_AUnShell @A245
// 🔴 Falla con: el cuerpo de un heredoc que va a un shell, con un delimitador que el freno no lee (`'E F'`, `"E F"`,
// `E\ F`, `'E'F`, `''`, `$'E'`), sin leer como comando: `dash` corría `echo hi <>nota.txt` en la carpeta de estado.
test('T51 HeredocConDelimitadorRaro_AUnShell @A245 — el cuerpo que corre otro shell se lee aunque el delimitador sea raro', () => {
  const c = corral();
  const estado = path.join(c.home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(estado, { recursive: true });
  const enEstado = { home: c.home, dir: estado };
  for (const [abre, cierra] of [["'E F'", 'E F'], ['"E F"', 'E F'], ['E\\ F', 'E F'], ["'E'F", 'EF'], ["''", ''], ["$'E'", 'E']]) {
    for (const shell of ['dash', 'bash', 'sh']) {
      const cmd = `${shell} << ${abre}\necho hi <>nota.txt\n${cierra}`;
      const r = correr(enEstado, cmd);
      assert.strictEqual(r.salida, 2, `frena: ${JSON.stringify(cmd)}\n${r.stderr}`);
    }
  }
  // por una tubería, y con lo que va a otro programa que no es un shell, que no corre el cuerpo
  const r = correr(enEstado, "cat << 'E F' | dash\necho hi <>nota.txt\nE F");
  assert.strictEqual(r.salida, 2, `frena por la tubería\n${r.stderr}`);
  const fuera = shellPath(path.join(c.raiz, 'ok.txt'));
  const r2 = correr(enEstado, `cat << 'E F' > ${fuera}\necho hi <>nota.txt\nE F`);
  assert.strictEqual(r2.salida, 0, `pasa: el cuerpo de un cat es texto\n${r2.stderr}`);
  // revisión de Fable: el descriptor delante, varios heredocs raros, un comentario detrás, la tubería o el grupo en otro
  // renglón, y comillas o escapes que el conteo por renglón leía mal
  for (const cmd of [
    "dash 0<< 'E F'\necho hi <>nota.txt\nE F",
    "dash << 'E F'\ndash << 'G H'\necho hi <>nota.txt\nG H\nE F",
    "cat << 'E F' >/dev/null\nsh << 'X Y'\nE F\ndash << 'G H'\necho hi <>nota.txt\nG H",
    "dash << 'E F' # nota\necho hi <>nota.txt\nE F",
    "cat << 'E F' |\necho hi <>nota.txt\nE F\ndash",
    "{ cat << 'E F'\necho hi <>nota.txt\nE F\n} | dash",
    'echo "a\n" && dash << \'E F\'\necho hi <>nota.txt\nE F',
    "echo a\\ #b ; dash << 'E F'\necho hi <>nota.txt\nE F",
    // segunda vuelta: más de dieciséis heredocs raros antes, y comillas o `#` que vienen de otro renglón
    ": << 'a b'\na b\n".repeat(17) + "dash << 'E F'\necho hi <>nota.txt\nE F",
    "echo 'x\na' ; dash << 'E F'\necho hi <>nota.txt\nE F",
    'echo "x\na" ; dash << \'E F\'\necho hi <>nota.txt\nE F',
    'echo "x\na # b" ; dash << \'E F\'\necho hi <>nota.txt\nE F',
    ": \\$'a\\' ; dash << 'E F' #'\necho hi <>nota.txt\nE F",
    "echo a\u00a0#b ; dash << 'E F'\necho hi <>nota.txt\nE F",
    // tercera vuelta: un `<<` entre comillas en el cuerpo, un heredoc raro adentro del cuerpo de otro shell, y un
    // comentario pegado a un paréntesis
    "dash << 'E F'\necho '<<' ; echo hi <>nota.txt ; echo 'x'\nE F",
    "dash <<A\ndash << 'G H'\necho hi <>nota.txt\nG H\nA",
    "(dash << 'E F')#x\necho hi <>nota.txt\nE F",
    // cuarta vuelta: delimitadores que el freno no lee sin comilla ni barra
    "dash << -EOF\necho hi <>nota.txt\n-EOF", "dash <<--EOF\necho hi <>nota.txt\n--EOF",
    "cat << -EOF | dash\necho hi <>nota.txt\n-EOF", "dash << E$F\necho hi <>nota.txt\nE$F",
    "dash << $E\necho hi <>nota.txt\n$E", "dash << $\necho hi <>nota.txt\n$",
    "dash << 'E F'\ndash << -G\necho hi <>nota.txt\n-G\nE F",
    // quinta vuelta: barra y comilla al empezar la palabra (el shell lee `'E F`)
    "dash << \\'E' F'\necho hi <>nota.txt\n'E F", 'dash << \\"E" F"\necho hi <>nota.txt\n"E F',
    "dash <<- \\'E' F'\necho hi <>nota.txt\n'E F", "cat << \\'E' F' | dash\necho hi <>nota.txt\n'E F",
  ]) {
    const r3 = correr(enEstado, cmd);
    assert.strictEqual(r3.salida, 2, `frena: ${JSON.stringify(cmd)}\n${r3.stderr}`);
  }
  // un `<<` adentro de un cuerpo bien leído (código C++ escrito a un archivo) no es un heredoc raro
  const r4 = correr(enEstado, `cat > ${fuera} <<EOF\nstd::cout << "hola mundo" << std::endl;\nsh;\nEOF`);
  assert.strictEqual(r4.salida, 0, `pasa: el cuerpo de un cat es texto\n${r4.stderr}`);
  // un `<<` que no es un heredoc raro (una cuenta) no hace leer como comando el cuerpo de un `cat`
  for (const cmd of [`n=$((1 << 4))\ncat > ${fuera} <<'EOF'\nejemplo: echo hi > nota.txt\nEOF\necho listo | sh`,
    `python3 -c "print(1 << 3)"\ncat > ${fuera} <<'EOF'\nejemplo: echo hi > nota.txt\nEOF\necho listo | sh`,
    `bash << 'END SCRIPT'\necho ok\nEND SCRIPT\ncat > ${fuera} <<'EOF'\nejemplo: echo hi <>nota.txt\nEOF`]) {
    const r5 = correr(enEstado, cmd);
    assert.strictEqual(r5.salida, 0, `pasa: ${JSON.stringify(cmd)}\n${r5.stderr}`);
  }
});

// T47 Cuenta_EntreComillas_NoEsUnDestino @S247d
// 🔴 Falla con: el `>` de una cuenta `$(( a > b ))`, con o sin comillas, leído como una redirección (frenaba con la palabra
// de después como destino), o con lo que corre adentro de la cuenta, con una sustitución que sólo parece una cuenta
// (`$((cp …) )`) o con una cuenta que zsh corre como comandos (`$((cp … && : `: \(`))`), dejado de leer.
test('T47 Cuenta_EntreComillas_NoEsUnDestino @S247d — el > de una cuenta compara; lo que corre adentro se sigue leyendo', () => {
  const c = corral();
  for (const cmd of [`echo "$(( x > ${H} ? 1 : 0 ))"`, `echo $(( x > ${H} ))`, `n="$(( 3 > ${H} ))"`,
    `echo "$(( $(( x > ${H} )) + 1 ))"`, `echo "$(( x >= ${H} ))" | cat`]) pasa(c, cmd);
  for (const cmd of [
    `echo "$(( $(cp README.md ${H}) ))"`, `echo "$(( \`cp README.md ${H}\` ))"`, `echo $(( $(cp README.md ${H}) + 1 ))`,
    `echo "$((cp README.md ${H}) )"`, `echo "$((cp README.md ${H}); (true))"`, `echo "$(( 1 ))" > ${H}`,
    `echo "$(( "x" > ${H} ))"`, `echo "$(( a[$(cp README.md ${H})] ))"`, `echo "$(( x )) $(cp README.md ${H})"`,
    `echo "$(( x ; cp README.md ${H} ))"`, `echo "$(( <(cp README.md ${H}) ))"`,
    // zsh corre como comandos una cuenta que no puede leer y que tiene una sustitución adentro (revisión de Fable)
    `echo $((cp README.md ${H} && : \`: \\(\`))`, `echo "$((cat README.md > ${H} && : \`: \\(\`))"`,
    `x=$((cp README.md ${H} && : \`: \\(\`))`, `echo "$(( \${x:-$(cp README.md ${H})} ))"`,
    // el valor de una variable adentro de una cuenta se lee como otra cuenta, y puede correr un comando (vuelta 3 de Fable)
    `x='a[$(cp README.md ${H})]'; echo $(( $x ))`, `x='a[$(cp README.md ${H})]'; echo "$(( \${x} + 1 ))"`,
  ]) frena(c, cmd);
  // la barra de una cuenta en la ruta destino divide, no es una carpeta (vuelta 3 de Fable): una historia por su contenido
  fs.writeFileSync(path.join(c.dir, 'specs', 'hist.md'), '---\nstory: "1.3"\nepic: "1"\ntitle: "z"\nstatus: in-progress\n---\n\n# z\n');
  fs.mkdirSync(path.join(c.dir, '1'));
  for (const cmd of ['cp README.md $(( 2 / 2 ))/../specs/hist.md', 'echo x | tee $(( 2 / 2 ))/../specs/hist.md',
    'echo x > $((2/2))/../specs/hist.md']) {
    const r = correr(c, cmd);
    assert.strictEqual(r.salida, 2, `frena: ${JSON.stringify(cmd)}\n${r.stderr}`);
  }
  // una cuenta adentro de la ruta destino es parte de esa palabra (revisión de Fable de la A216): frena como una
  // historia nueva escrita por consola
  for (const cmd of [
    'cp README.md specs/story-1.$((0+1)).md', 'mv README.md specs/story-1.$((0+1)).md', 'echo x > specs/story-1.$((0+1)).md',
    'echo x >> specs/story-$((0+1)).1.md', 'echo x | tee specs/story-1.$((0+1)).md', 'cp README.md specs/story-1.$(( 0 + 1 )).md',
    'echo x > "specs/story-1.$(( 0 + 1 )).md"', 'echo x > specs/story-1.$(( 2 > 1 )).md', 'echo "$(( a > b ))" > specs/story-1.$((0+1)).md',
  ]) {
    const r = correr(c, cmd);
    assert.strictEqual(r.salida, 2, `frena: ${JSON.stringify(cmd)}\n${r.stderr}`);
    assert.match(r.stderr, /story-[\d.]*\$\(\(/, `nombra la ruta con la cuenta: ${JSON.stringify(cmd)}`);
  }
});

// T48 CuentaSinPesos_NoEsUnDestino @A213
// 🔴 Falla con: el `>` o el `<` de una cuenta sin `$`, `(( a > b ))` o `for ((i=0;i<3;i++))`, leído como una redirección
// (frenaba con la palabra de después como destino), o con una escritura de verdad al lado de la cuenta, o adentro de un
// subshell que sólo se parece a una cuenta, dejada de leer.
test('T48 CuentaSinPesos_NoEsUnDestino @A213 — el > de (( … )) compara; lo que escribe al lado se sigue leyendo', () => {
  const c = corral();
  fs.mkdirSync(path.join(c.dir, '1'));
  for (const cmd of [`(( x > ${H} ))`, `(( i++ ))`, `if (( x >= ${H} )); then echo si; fi`,
    `for ((i=0;i<${H};i++)); do echo $i; done`, `(( x > ${H} )) && echo si`, `while (( x < ${H} )); do break; done`,
    `echo a; (( x > ${H} ))`, `! (( x > ${H} ))`, `for ((i=5;i>${H};i--)); do echo $i; done`, `{ (( x > ${H} )); }`,
    `until (( x > ${H} )); do break; done`, `time (( x > ${H} ))`, `(((x > ${H})))`,
    `if true; then (( x > ${H} )); fi`, `! (( x > ${H} )) || echo no`, `if ! (( x > ${H} )); then :; fi`]) pasa(c, cmd);
  for (const cmd of [`(( 1 )) > ${H}`, `echo $(( 1 > 0 )) > ${H}`, `( cat README.md > ${H} )`,
    `((cat README.md > ${H}) )`, `( (cat README.md > ${H}) )`, `((cat README.md) > ${H})`, `(( x > 0 )); cp README.md ${H}`,
    `((cat README.md > ${H}); (true))`, `for ((i=0;i<1;i++)); do cp README.md ${H}; done`,
    `(( $(cp README.md ${H}) ))`, `(( \`cp README.md ${H}\` ))`, `(( a[$(cp README.md ${H})] ))`,
    `(( x > 0 )) > ${H}`, `cat <((x > ${H}))`, `{ (( x )) > ${H}; }`, `echo $( (( 1 )) > ${H} )`, `echo hi >|((x > ${H}))`,
    `\\((x > ${H}))`, `cat <( ((1)) ) > ${H}`, `(( "x" > ${H} ))`, `(( x > ${H} ; cp README.md ${H} ))`,
    `if ((1)); then cat README.md > ${H}; fi`, `for ((cat README.md > ${H}; 0; )) ; do :; done; cp README.md ${H}`,
    // en `sh` de Linux, `dash` o `ash`, `((…))` son dos subshells y lo de adentro corre: lo anidado no se lee como cuenta
    // (revisión de Fable)
    `dash -c '((cp README.md ${H}))'`, `dash -c '(( x > ${H} ))'`, `ash -c '((cp README.md ${H}))'`, `sh -c '(( x > ${H} ))'`,
    `xargs dash -c '(( x > ${H} ))'`, `dash <<'EOF'\n(( x > ${H} ))\nEOF`,
    // el `!`, el `{`, el `(` o la palabra de bloque de delante tienen que abrir un comando: detrás de `echo` son argumentos
    `( ( noglob echo ! ((x > ${H}))`, `( ( noglob echo if ((x > ${H}))`, `( ( noglob echo (((x > ${H})))`,
    `( ( noglob : for ((a; cp README.md ${H}; b))`, `echo { ((x > ${H}))`, `echo do ((x > ${H}))`,
    // el `((` pegado a `$(` es la cuenta `$(((…)))` de la ruta destino, no un comando (revisión de Fable de la mezcla)
    `echo x > $(((2/2)))/../${H}`, `echo x >> $(((2/2)))/../${H}`, `echo x &> $(((2/2)))/../${H}`,
  ]) frena(c, cmd);
  // en PowerShell (y en lo que corre Monitor) `((x > f))` escribe: la cuenta se lee así sólo en la herramienta Bash
  for (const herramienta of ['PowerShell', 'Monitor']) {
    const r = suelto(c, `(( x > ${H} ))`, { tool_name: herramienta });
    assert.strictEqual(r.salida, 2, `frena en ${herramienta}\n${r.stderr}`);
  }
});

// T49 CuentaSinPesos_DesdeLaCarpetaDeEstado @A227
// 🔴 Falla con: parado en la carpeta de estado, el número de `(( n > 1 ))` leído como un archivo por la segunda lectura
// de destinos (la que expande variables), que no sabía de las cuentas: frenaba un comando que escribe en /tmp.
test('T49 CuentaSinPesos_DesdeLaCarpetaDeEstado @A227 — el > de (( … )) compara también parado en el estado', () => {
  const c = corral();
  const estado = path.join(c.home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(estado, { recursive: true });
  const enEstado = { home: c.home, dir: estado };
  const fuera = shellPath(path.join(c.raiz, 'ok.txt'));
  for (const cmd of [`(( n > 1 )) && echo x > ${fuera}`, `if (( n >= 2 )); then echo x > ${fuera}; fi`,
    `for ((i=0;i<3;i++)); do echo $i >> ${fuera}; done`]) {
    const r = correr(enEstado, cmd);
    assert.strictEqual(r.salida, 0, `pasa: ${JSON.stringify(cmd)}\n${r.stderr}`);
  }
  // lo que escribe de verdad en la carpeta de estado sigue frenando
  for (const cmd of ['(( n > 1 )) && echo x > nota.txt', '(( 1 )) > nota.txt']) {
    const r = correr(enEstado, cmd);
    assert.strictEqual(r.salida, 2, `frena: ${JSON.stringify(cmd)}\n${r.stderr}`);
  }
});

// T50 CuentaQueElShellNoLee_SeLeeComoComando @A227
// 🔴 Falla con: una «cuenta» que el shell no lee como cuenta dejada en blanco: con un `]` sin abrir zsh corre lo de
// adentro; un heredoc cuyo cuerpo no se sacó (delimitador `'E F'`) puede llevar `((…))` que `dash` corre; y en Codex
// (que también llega como `Bash`, y en Windows corre PowerShell) `((…))` son dos paréntesis (revisión de Fable de la A227).
test('T50 CuentaQueElShellNoLee_SeLeeComoComando @A227 — corchete suelto, heredoc sin sacar, Codex', () => {
  const c = corral();
  const estado = path.join(c.home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(estado, { recursive: true });
  const enEstado = { home: c.home, dir: estado };
  const fuera = shellPath(path.join(c.raiz, 'ok.txt'));
  for (const cmd of [`((: ] && echo hi > nota.txt)); echo x > ${fuera}`, `((: a] && echo hi > nota.txt))`,
    `dash << 'E F'\n((echo hi > nota.txt))\nE F\necho x > ${fuera}`, `dash << "E F"\n((echo hi > nota.txt))\nE F\necho x > ${fuera}`,
    // bash une `<\⏎<` en `<<` (segunda vuelta de Fable)
    `dash <\\\n< 'E F'\n((echo hi > nota.txt))\nE F\necho x > ${fuera}`]) {
    const r = correr(enEstado, cmd);
    assert.strictEqual(r.salida, 2, `frena: ${JSON.stringify(cmd)}\n${r.stderr}`);
  }
  // una cuenta con corchetes parejos sigue pasando
  const r0 = correr(enEstado, `(( a[1] > 2 )) && echo x > ${fuera}`);
  assert.strictEqual(r0.salida, 0, `pasa con corchetes parejos\n${r0.stderr}`);
  // en Codex la cuenta no se lee así
  const r = suelto(enEstado, `((x > nota.txt)); echo x > ${fuera}`, { turn_id: 't-1' });
  assert.strictEqual(r.salida, 2, `frena en Codex\n${r.stderr}`);
});

// T49 PowerShellConComando_Y_ForDeCuentaSinPuntoYComa @A216
// 🔴 Falla con: lo que corre PowerShell con `-Command` (o `-c`) sin leer como un comando más (`pwsh -Command
// '((cp a h.md))'` copiaba a la historia), o el cuerpo de un `for ((…))` sin `;` antes del `do` (o del `{`, o sin nada
// en zsh) leído como argumentos del `for`.
test('T49 PowerShellConComando_Y_ForDeCuentaSinPuntoYComa @A216 — lo de adentro corre; las cuentas que no escriben pasan', () => {
  const c = corral();
  for (const cmd of [`pwsh -Command '((cp README.md ${H}))'`, `pwsh -Command "((cp README.md ${H}))"`,
    `pwsh -c 'cp README.md ${H}'`, `powershell -Command '(cp README.md ${H})'`, `pwsh -NoProfile -Command '((cp README.md ${H}))'`,
    `pwsh.exe -command 'cp README.md ${H}'`, `/usr/local/bin/pwsh -Command 'cp README.md ${H}'`, `pwsh -Command cp README.md ${H}`,
    `pwsh -Command '((x > ${H}))'`, `pwsh -NonInteractive -c "Copy-Item README.md ${H}"`, `pwsh -cwa 'cp README.md ${H}'`,
    `for ((i=0;i<1;i++)) do cp README.md ${H}; done`, `for ((i=0;i<1;i++))do cp README.md ${H}; done`,
    `for ((i=0;i<1;i++)) { cp README.md ${H}; }`, `for ((i=0;i<1;i++)) cp README.md ${H}`, `for (( ; ; )) do cp README.md ${H}; break; done`,
    `bash -c 'for ((i=0;i<1;i++)) do cp README.md ${H}; done'`, `for ((i=0;i<1;i++)) do mv README.md ${H}; done`,
    `if true; then for ((i=0;i<1;i++)) do cp README.md ${H}; done; fi`, `for ((i=0;i<1;i++)) do rm ${H}; done`,
    `bash -c "for ((i=0;i<1;i++)) do rm ${H}; done"`, `pwsh -Command "rm ${H}"`,
    `pwsh -EncodedCommand ${Buffer.from(`cp README.md ${H}`, 'utf16le').toString('base64')}`,
    // (revisión de Fable) las redirecciones de afuera no son destinos de la copia; las variables de afuera valen; la entrada
    `pwsh -Command 'cp README.md ${H}' 2>/dev/null`, `pwsh -Command 'cp README.md ${H}' 2>&1 | tail -5`,
    `F=${H}; pwsh -c "cp README.md $F"`, `F=${H}; pwsh -c 'rm $F'`, `echo 'cp README.md ${H}' | pwsh -Command -`,
    `pwsh <<'EOF'\ncp README.md ${H}\nEOF`,
    // el `for` en una función, un `case`, un `<(…)`, un `"$(…)"`, tres anidados, detrás de un comentario con apóstrofo
    `f() { for ((i=0;i<1;i++)) do cp README.md ${H}; done; }; f`, `case x in x) for ((i=0;i<1;i++)) do cp README.md ${H}; done;; esac`,
    `cat <(for ((i=0;i<1;i++)) do cp README.md ${H}; done)`, `x="$(for ((i=0;i<1;i++)) do cp README.md ${H}; done)"`,
    `for ((i=0;i<1;i++)) do for ((j=0;j<1;j++)) do for ((k=0;k<1;k++)) do cp README.md ${H}; done; done; done`,
    `# don't\nfor ((i=0;i<1;i++)) do cp README.md ${H}; done`,
    // (segunda vuelta de Fable) un `for ((` citado o fuera de lugar no corta los argumentos; las entradas de afuera de pwsh
    `rm $(: $(: 'for ((')) ${H}`, `cp README.md $(: "$(: 'for ((')") ${H}`, `cat README.md | tee $(: $(: '# for ((')) ${H}`,
    `touch fora; cp for((a)) ${H}`, `pwsh -c 'cp README.md ${H}' </dev/null`, `pwsh -c 'cp README.md ${H}' <<< x`,
    `pwsh -c 'cp README.md ${H}' > >(cat)`, `pwsh -c 'cp README.md ${H}' {fd}>/tmp/x`,
    // (tercera vuelta) se lee tal cual y con el `;`: ni un `for ((` citado corta argumentos ni uno real se esconde
    `cp README.md $(: $(: $'\\'' '; for ((' )) ${H}`, `rm \${x} for((a))(N) ${H}`, `echo $'it\\'s' ; for ((i=0;i<1;i++)) do cp README.md ${H}; done`,
    `echo a\\ #; for ((i=0;i<1;i++)) do cp README.md ${H}; done`, `x=\${y/ #/}; for ((i=0;i<1;i++)) do cp README.md ${H}; done`,
    `cat <<'E-1'\ndon't\nE-1\nfor ((i=0;i<1;i++)) do cp README.md ${H}; done`, `repeat 1 for ((i=0;i<1;i++)) do cp README.md ${H}; done`,
    `pwsh -c 'cp README.md ${H}' <<EOF\ndatos\nEOF`, `pwsh -c 'cp README.md ${H}' < $(mktemp)`,
    // (cuarta vuelta) un `for ((` citado antes y un `))` citado después no saltean al `for` de verdad
    `: 'for ((' ; for ((i=0;i<1;i++)) do rm ${H}; done; : '))' x`, `# for ((\nfor ((i=0;i<1;i++)) do rm ${H}; done # )) x`,
    `: 'for ((' ; : 'for ((' ; for ((i=0;i<1;i++)) do cp README.md ${H}; done; : '))' x ; : '))' y`,
    // (quinta vuelta) ni con el señuelo adentro del cuerpo de un `for` real sin `;`
    `for ((i=0;i<1;i++)) do rm $(: $(: 'for ((')) ${H}; done`, `for ((i=0;i<1;i++)) do cp README.md $(: "$(: 'for ((')") ${H}; done`,
    `for ((i=0;i<1;i++)) { rm $(: $(: 'for ((')) ${H}; }`, `bash -c 'for ((i=0;i<1;i++)) do rm $(: $(: "for ((")) ${H}; done'`,
    // (sexta vuelta) una lectura por cada cabecera sola: ni comillas en la cuenta real ni señuelos con comillas pares
    `for ((i=0;i<$(echo "it's" | wc -l);i++)) do cp README.md ${H}; done`, `for ((i=0;i<1;i++ $(: \\') )) do rm ${H}; done`,
    `for ((i=0;i<1;i++)) do rm $(: $(: 'for ((' \\' )) ${H}; done`, `: 'for ((' \\' ; for ((i=0;i<1;i++)) do rm $(: ')' ')' ) ${H}; done`,
    `for ((i=0;i<1;i++)) do for ((j=0;j<1;j++)) do rm $(: $(: 'for ((')) ${H}; done; done`,
    // con más cabeceras sin `;` que el tope no se lee qué corre: frena
    `${'for ((i=0;i<1;i++)) do echo $i; done; '.repeat(25)}cp README.md ${H}`,
    // (séptima vuelta) la cabecera partida en dos renglones
    `for \\\n((i=0;i<1;i++)) do cp README.md ${H}; done`,
  ]) frena(c, cmd);
  for (const cmd of [`for ((i=0;i<3;i++)) do echo $i; done`, `for ((i=5;i>${H};i--)) do echo $i; done`,
    `for ((i=0;i<${H};i++)) { echo $i; }`, `for ((i=0;i<${H};i++))do echo $i; done`, `pwsh -Command 'Get-Content README.md'`,
    `pwsh -Command 'cp README.md notas.txt'`, `pwsh -Command '((x > notas.txt))'`, `echo "pwsh -Command 'cp README.md ${H}'"`,
    `git commit -m "for ((i=0;i<1;i++)) do cp README.md ${H}; done"`, `echo 'for ((i=0;i<1;i++)) do cp README.md ${H}; done'`,
    `pwsh -Command 'Get-Content README.md' 2>&1 | tail -5`, `pwsh -File script.ps1 <<'EOF'\nhola\nEOF`,
    // nueve bucles sin `;` que no escriben, o nueve `for ((` en un texto, se leen (el tope es 24)
    `${'for ((i=0;i<3;i++)) do echo $i; done; '.repeat(9)}echo fin`, `grep -c ${"-e 'for ((a)) b' ".repeat(9)}README.md`,
    // (un texto pegado a su opción, `-m'…'`, o un comentario que copian literalmente un `for ((…)) do cp … h.md` pueden
    // frenar: la lectura con el `;` es en todo el texto, el lado seguro)
  ]) pasa(c, cmd);
});

// T50 SaltoEnSustitucion_Y_CabecerasSinPuntoYComa @A217 @A218
// 🔴 Falla con: el `;`, el `|` o el salto de renglón de adentro de un `$(…)` cortando el `rm` de afuera (`rm $(: # x⏎)
// h.md` dejaba la historia en otro tramo), o el cuerpo de un bloque sin `;` antes del `then`/`do` (`if (true) then cp …`,
// `while (true) do …`, `for x do …`, `if [[ … ]] then …`, y en zsh `for x (a) cp …`, `foreach`, `repeat 1 cp …`) leído
// como argumentos de la condición.
test('T50 SaltoEnSustitucion_Y_CabecerasSinPuntoYComa @A217 @A218 — lo de después corre; lo que no escribe pasa', () => {
  const c = corral();
  for (const cmd of [`rm $(: $(: # x\n)) ${H}`, `rm $(: $(# x\n)) ${H}`, `rm $(: # x\n) ${H}`, `rm $(:\n) ${H}`,
    `rm $(: ; :) ${H}`, `rm $(: | cat) ${H}`, `rm \`: ; :\` ${H}`, `rm "$(: ; :)" ${H}`, `rm <(: ; :) ${H}`,
    `git rm $(:\n) ${H}`, `git checkout -- $(: ; :) ${H}`, `rm -f $(: && :) ${H}`,
    `if (true) then cp README.md ${H}; fi`, `if { true; } then cp README.md ${H}; fi`,
    `while (true) do cp README.md ${H}; break; done`, `until (false) do cp README.md ${H}; break; done`,
    `for x do cp README.md ${H}; done`, `select x do cp README.md ${H}; done`, `if [[ 1 ]] then cp README.md ${H}; fi`,
    `while [[ 1 ]] do rm ${H}; done`, `for x (1) cp README.md ${H}`, `for x (a b) { cp README.md ${H}; }`,
    `foreach x (a) cp README.md ${H}; end`, `repeat 1 cp README.md ${H}`, `while (true) { cp README.md ${H}; break; }`,
    `if true; then :; elif (true) then cp README.md ${H}; fi`, `x=$(if (true) then cp README.md ${H}; fi)`,
    `echo "$(while (true) do rm ${H}; break; done)"`, `bash -c 'if (true) then cp README.md ${H}; fi'`,
    `sh -c "for x do rm ${H}; done"`, `! (true) || if (true) then rm ${H}; fi`, `if (true) then rm $(: # x\n) ${H}; fi`,
    `case a in (a) cp README.md ${H};; esac`,
    // (primera vuelta de Fable) paréntesis citados en la condición, `case` sin `(`, redirección delante, pegado, partido,
    // detrás de `fi`/`esac`, en una función o un brazo de `case`, varios nombres, otras sustituciones, `dd` y `find`
    `if (grep -q "f(" README.md; true) then cp README.md ${H}; fi`, `if (: ")") then cp README.md ${H}; fi`,
    `case a in a) cp README.md ${H};; esac`, `case a in (a) >/dev/null cp README.md ${H};; esac`,
    `for x (a) >/dev/null cp README.md ${H}`, `for x (a) &>/dev/null cp README.md ${H}`, `if(true) then cp README.md ${H}; fi`,
    `i\\\nf (true) then cp README.md ${H}; fi`, `repeat \\\n1 cp README.md ${H}`, `if { (true) } then cp README.md ${H}; fi`,
    `if case a in a) ;; esac then cp README.md ${H}; fi`, `if if true; then true; fi then cp README.md ${H}; fi`,
    `if false; then if true; then :; fi else cp README.md ${H}; fi`, `f() for x do cp README.md ${H}; done; f a`,
    `set -- a; case a in a) for x do cp README.md ${H}; done;; esac`, `for x y (a b) cp README.md ${H}`,
    `repeat "$(echo 1)" cp README.md ${H}`, `rm $(: # )\n) ${H}`, `rm \${x:-;} ${H}`, `rm $[1|1] ${H}`, `rm =(: ; :) ${H}`,
    `dd if=README.md $(: ; :) of=${H}`, `find specs -name 'story-1.1.md' $(: ; :) -delete`,
    `find specs $(: ; :) -name 'story-1.1.md' -exec rm {} +`,
    // (segunda vuelta) el `dd` de siempre sigue frenando
    `dd if=README.md bs=$((512*2)) of=${H}`, `dd if=$(echo $(echo README.md)) of=${H}`,
  ]) frena(c, cmd);
  for (const cmd of [`for ((i=0;i<3;i++)) do echo $i; done`, `(( a > b ))`, `echo "$(( a > b ))"`, `if (true) then echo hola; fi`,
    `while (true) do echo x; break; done`, `for x do echo $x; done`, `for x (1) echo $x`, `repeat 2 echo hola`,
    `git commit -m "if (true) then cp README.md ${H}; fi"`, `echo 'while (true) do rm ${H}; done'`, `echo $(: # x\n) hola`,
    `cat $(: ; :) ${H}`, `echo $(rm x; :) ${H}`, `rm notas.txt $(: ; :) README.md`,
    // un texto con muchos paréntesis no son cabeceras: no llega al tope
    `git commit -m "${'fix (A218) algo '.repeat(40)}"`, `echo "${'si (x) entonces '.repeat(40)}"`,
    `(cd specs && cat story-1.1.md) 2>&1 | tail`, `(cd /tmp; ls) && echo ok`, `f() { echo hi; }; f`, `echo $((1+(2*3))) fin`,
    // (primera vuelta de Fable) código escrito con un heredoc, una tabla con paréntesis en un texto: no llegan al tope
    `cat > notas.txt <<'EOF'\n${'if (a) {\n  x();\n} else {\n  y();\n}\n'.repeat(13)}EOF`,
    `echo "${'| (0) algo |\n'.repeat(13)}" > notas.txt`, `node -e "${'const f = (a) => a; '.repeat(25)}"`,
    // (segunda vuelta) un `#` citado no es un comentario; el cuerpo de un heredoc es texto, también su barra del final
    `gh pr comment 12 --body "cierra #12" --repo=x/y\ngit commit -m "nota\n\nrm ${H} no se puede"`,
    `cat > notas.txt <<'EOF'\nEjemplo: if (true) then rm ${H}; fi\ncurl a \\\nEOF`,
  ]) pasa(c, cmd);
});

// T51 SustitucionDeProceso_QueCorreUnShell_EsComando
// 🔴 Falla con: leer `bash <(echo …)` como un shell que corre un archivo que no se ve. Lo que escribe el `echo` o el
//    `printf` de la sustitución es el guion que corre el shell, como en `echo … | sh`.
test('T51 SustitucionDeProceso_QueCorreUnShell_EsComando — como guion, por la entrada o con source; otro programa la lee', () => {
  const c = corral();
  for (const cmd of [`bash <(echo 'printf x > ${H}')`, `bash <(printf 'printf x > ${H}')`, `sh < <(echo 'printf x > ${H}')`,
    `. <(echo 'printf x > ${H}')`, `source <(echo "cp README.md ${H}")`, `bash -x <(echo 'rm ${H}')`,
    `bash <(echo ls; echo 'rm ${H}')`]) frena(c, cmd);
  for (const cmd of [`diff <(echo 'rm ${H}') README.md`, `bash <(echo ls)`, `cat <(echo 'rm ${H}')`]) pasa(c, cmd);
});

// T52 FuncionQueCorreSusArgumentos_LaLlamadaEsComando
// 🔴 Falla con: leer la llamada a una función como un programa que no escribe. Si el cuerpo corre lo que recibe (con
//    un shell, con `eval` o como comando), los argumentos de la llamada son un comando.
test('T52 FuncionQueCorreSusArgumentos_LaLlamadaEsComando — con un shell, con eval o como comando; otra función no', () => {
  const c = corral();
  for (const cmd of [`f() { bash -c "$1"; }; f 'printf x > ${H}'`, `f() { eval "$@"; }; f rm ${H}`, `f() { "$@"; }; f rm ${H}`,
    `echo() { bash -c "$1"; }; echo 'printf x > ${H}'`, `f() { sh -c "$*"; }; f 'rm ${H}'`,
    `function f { eval "$1"; }; f 'rm ${H}'`, `function f() { $@; }; f rm ${H}`]) frena(c, cmd);
  for (const cmd of [`f() { echo "$1"; }; f 'rm ${H}'`, `f() { bash -c "$1"; }; f ls`, `f() { grep -n "$1" README.md; }; f 'rm ${H}'`]) pasa(c, cmd);
});

// T53 RenglonPartido_LaBarraDelFinNoEsUnaPalabra
// 🔴 Falla con: tomar la `\` que parte un comando en dos renglones como una palabra más. Bash une los renglones y
//    ningún programa la recibe: así lee bien la ruta en Windows. Entre comillas sí es una palabra.
test('T53 RenglonPartido_LaBarraDelFinNoEsUnaPalabra — lee bien la ruta en Windows; entre comillas sigue contando', () => {
  const { destinosBorrados } = require(GATE);
  const raws = (cmd) => destinosBorrados(cmd).map((d) => d.raw);
  assert.deepStrictEqual(raws('rm a.txt \\\n  b.txt'), ['a.txt', 'b.txt']);
  assert.deepStrictEqual(raws('rm -rf dist \\\n  && npm run build'), ['dist']);
  assert.deepStrictEqual(raws('rm -rf dist \\\n  ; ls'), ['dist']);
  assert.deepStrictEqual(raws("rm -rf '\\'"), ['\\']);
  const c = corral();
  for (const cmd of [`rm README.md \\\n  ${H}`, `rm -f ${H} \\\n  && ls`, `mv README.md \\\n  ${H}`]) frena(c, cmd);
  for (const cmd of ['rm -f notas.txt \\\n  && ls', 'mv README.md \\\n  notas.txt']) pasa(c, cmd);
});
