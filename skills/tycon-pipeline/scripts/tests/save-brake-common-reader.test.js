'use strict';
/**
 * save-brake-common-reader.test.js — el freno de guardar lee los comandos con el lector común (scripts/lib/shell-parse.js,
 * `leerComando`) y decide como antes: dónde corre cada comando (los subshells, `eval`), las palabras tal como se
 * escribieron (una variable, `~`, `HEAD~1`), y lo que hoy es una duda sigue siéndolo (una comilla sin cerrar, un heredoc
 * sin comillas que corre algo, más de cuatro niveles). Más lo que el lector de antes leía mal y frenaba de más: las
 * comillas de adentro de una sustitución, el patrón de un `case`, las listas de un `for`, PowerShell, `xargs -I{}`.
 * Aparte de save-brake.test.js, que es una suite bajada de las lentas y no cambia sus casos.
 *
 * Sólo lee texto: no corre ningún comando. Laboratorio por prueba: dos carpetas vacías; la casa del freno es una carpeta
 * vacía que se le pasa como argumento (sin copias del shell).
 *
 * stable-data: no lee el reloj ni la red.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
// la ruta de Windows dentro del comando va con /, como la escribe un agente
const { sh } = require('../../../../scripts/tests/lib/shell-path.js');

const BRAKE_LIB = path.join(__dirname, '..', 'lib', 'save-brake.js');
const freno = () => require(BRAKE_LIB);

const tmp = (t, pre) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), pre)));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};

/** Dos carpetas (la del shell y otra) y una carpeta vacía que hace de casa para el freno. */
function lab(t) {
  const base = tmp(t, 'freno-lector-');
  const aca = path.join(base, 'aca');
  const otra = path.join(base, 'otra');
  const casa = path.join(base, 'casa');
  for (const d of [aca, otra, casa]) fs.mkdirSync(d);
  const leer = (cmd) => freno().leerComando(cmd, aca, 0, [], casa);
  return { aca, otra, casa, leer };
}
const tipos = (r) => r.cs.map((c) => `${c.tipo}@${c.dir}`);

// 🔴 Falla con: un subshell que no devuelve la carpeta al cerrarse (el push de afuera leído en la carpeta del `cd` de
// adentro), o un `cd` dentro de `eval` que no deja de asegurar la carpeta.
test('FrenoLectorComun_Subshells — el cd de un subshell vale adentro; al cerrarse, el shell vuelve a lo de antes', (t) => {
  const { aca, otra, leer } = lab(t);
  const r = leer(sh`(cd ${otra} && git commit -m x) && git push`);
  assert.deepStrictEqual(tipos(r), [`commit@${otra}`, `push@${aca}`]);
  assert.strictEqual(r.segura, false, 'un subshell que empieza moviéndose no asegura la carpeta');
  assert.deepStrictEqual(tipos(leer(sh`cd ${otra} && (git commit -m x); git push`)), [`commit@${otra}`, `push@${otra}`]);
  assert.deepStrictEqual(tipos(leer(sh`echo "$(cd ${otra} && pwd)"; git push`)), [`push@${aca}`], 'la sustitución corre en otro shell');
  assert.deepStrictEqual(tipos(leer(sh`bash -c "cd ${otra} && git push"; git push`)), [`push@${otra}`, `push@${aca}`]);
  assert.strictEqual(leer(sh`eval "false && cd ${otra}; git commit -m x"`).segura, false);
  assert.strictEqual(leer(sh`cd ${otra} && git commit -m x`).segura, true);
});

// 🔴 Falla con: las palabras que el lector común resuelve (una variable que el mismo comando asigna, `~`, una llave, un
// patrón donde no sabe) leídas así por el freno: `G=git; $G commit` dejaría de ser un programa que sale de una variable.
test('FrenoLectorComun_PalabrasComoSeEscribieron — una variable, ~ y HEAD~1 llegan al freno como se escribieron', (t) => {
  const { aca, casa, leer } = lab(t);
  assert.ok(leer('G=git; $G commit -m x').dudas.length, 'el programa sale de una variable');
  assert.ok(leer('E="env -u X"; $E git push').dudas.length, 'el comando empieza con una variable');
  const reset = freno().gitsDelShell('git reset --soft HEAD~1 && git commit --amend --no-edit', aca, casa);
  assert.deepStrictEqual(reset[0].resto, ['--soft', 'HEAD~1']);
  const opaco = leer('W=/otra; git -C $W commit -m x');
  assert.ok(opaco.cs.some((c) => c.opaco), 'la carpeta que sale de una variable no se lee');
  assert.deepStrictEqual(leer('"$D/bin/x.sh" arg').dudas, [], 'un programa con nombre visible en una carpeta de variable');
  // entre comillas dobles la barra invertida queda: la ruta de Windows se lee entera, sin comerse las barras
  assert.deepStrictEqual(tipos(leer(String.raw`"C:\Git\cmd\git.exe" commit -m x`)), [`commit@${aca}`]);
});

// 🔴 Falla con: lo que hoy es «no se sabe» leído como «nada» porque el lector común lo lee: una comilla sin cerrar (el
// shell no lo corre), un heredoc sin comillas que corre algo, un shell que lee su entrada, más de cuatro niveles, un
// envoltorio que parte un texto.
test('FrenoLectorComun_LoQueHoyDuda — sigue siendo una duda, y lo de adentro no se lee', (t) => {
  const { leer } = lab(t);
  for (const cmd of ["echo 'sin cerrar; git commit -m x", 'cat <<FIN\n$(git push)\nFIN', "echo 'git commit -m x' | sh",
    'echo $(echo $(echo $(echo $(echo $(git push)))))', "env -S 'git commit -m x'", 'cat <<FIN\ngit push', 'f() { git push; }; f',
    // el texto que sale de un archivo (el lector lo lee como archivo corrido; el freno no lo lee), y lo que en zsh cambia
    // qué corre un nombre
    'bash -c "$(cat guion.txt)"', 'eval "$(cat guion.txt)"', 'commands[git]=/tmp/x; git push', "functions[g]='git \"$@\"'; g push",
    // una función (o una tabla de zsh) definida en lo que corre otro texto: una sustitución, bash -c, eval
    "sh -c 'c() { echo \"$1\"; }; c hola'", "eval 'g() { git \"$@\"; }; g push'", 'echo "$(g() { git "$@"; }; g push)"',
    "bash -c 'commands[git]=/tmp/x; git status'"]) {
    assert.ok(leer(cmd).dudas.length, `«${cmd}» es una duda`);
  }
  for (const cmd of ['cat <<FIN\n$(git push)\nFIN', "echo 'git commit -m x' | sh", 'echo $(echo $(echo $(echo $(echo $(git push)))))',
    "env -S 'git commit -m x'"]) {
    assert.deepStrictEqual(leer(cmd).cs.filter((c) => !c.opaco), [], `«${cmd}»: lo de adentro no se lee, como hoy`);
  }
  assert.ok(leer('echo commit | xargs git').dudas.length, 'lo que xargs recibe por la entrada no se ve');
  // un texto que el lector lee aunque no lo sepa entero: el freno lo lee como hoy, una vez, y sin la marca de «no sé»
  const env = leer('env -S "git push $R"');
  assert.ok(env.dudas.length, 'env -S con algo que no se sabe es una duda');
  assert.deepStrictEqual(env.cs, [], 'y no se lee, como hoy');
  const bc = leer('bash -c "cd $T && git push"');
  assert.strictEqual(bc.segura, false, 'el cd del texto no asegura la carpeta');
  assert.ok(bc.cs.every((c) => !String(c.dir).includes('\u0001')), JSON.stringify(bc.cs));
  assert.strictEqual(leer('eval "git push $R"').cs.filter((c) => c.tipo === 'push').length, 1, 'el empuje se lee una vez');
  assert.ok(leer('watch git commit -m x').cs.some((c) => c.opaco), 'watch corre git por su cuenta');
  assert.deepStrictEqual(leer('watch git commit -m x').cs.filter((c) => c.tipo === 'commit'), [], 'lo de adentro de watch no se lee');
});

// 🔴 Falla con: el lector de antes, que frenaba de más: las comillas de una sustitución dentro de comillas dobles leídas
// como cerradas, el patrón de un `case` y las listas de un `for` leídos como programas, el código de PowerShell leído
// como de bash, el `{}` de `xargs -I` leído como un valor que no se sabe.
test('FrenoLectorComun_LoQueHoyFrenaDeMas — se lee bien y no es una duda', (t) => {
  const { leer } = lab(t);
  const limpios = [
    'echo "$(grep -c "a\\|b: () => c" x.js)"',
    'git -C "$(grep -oE "\\-\\-root x" f | sed "s/a//")" rev-parse HEAD',
    'for i in 1 2; do s=$(gh pr view 1 --json state --jq .state); case "$s" in *CLOSED*) break;; *) sleep 1;; esac; done',
    "for c in 'git commit -m x' 'git push'; do echo \"$c\"; done",
    "pwsh -NoProfile -Command '$e=$null; $e.Count'",
    'ls | xargs -I{} gh api repos/o/r/contents/{}',
    'time (az repos pr list --top 5 -o tsv)',
    // `$'…'` con una comilla escapada adentro es un solo texto: el `<<` de adentro no es un heredoc
    String.raw`printf '%s\n' $'ssh w pwsh - <<\'EOF\'\nx\nEOF'`,
    // una función escrita como texto, que nadie corre
    "echo 'f() { git push; }'", 'echo "$(echo "g() x")"',
  ];
  for (const cmd of limpios) {
    const r = leer(cmd);
    assert.deepStrictEqual({ cs: r.cs, dudas: r.dudas }, { cs: [], dudas: [] }, `«${cmd}» no guarda ni es una duda`);
  }
});

// 🔴 Falla con: tomar por un guardado un contenedor que no guarda, porque lleva una opción que el lector no conoce; o dejar
// de dudar de esa opción cuando el comando nombra un guardado, que puede ser lo que corre el contenedor.
test('FrenoLectorComun_OpcionDeDockerQueNoConoce — es una duda sólo si el comando nombra un guardado', (t) => {
  const { leer } = lab(t);
  for (const cmd of ['docker run -d --name x --memory 2g --memory-swap 2g --stop-timeout 3 -w /work --entrypoint sleep imagen:1 1800 | cut -c1-12',
    'docker run --read-only imagen:1 bash /work/x.sh; docker exec x bash /work/y.sh ps', 'podman run --stop-timeout 2 imagen:1 node x.js']) {
    const r = leer(cmd);
    assert.deepStrictEqual({ cs: r.cs, dudas: r.dudas }, { cs: [], dudas: [] }, `«${cmd}» no guarda ni es una duda`);
  }
  for (const cmd of ['docker run --memory-swap 2g imagen:1 git push origin main', "docker run --stop-timeout 3 imagen:1 sh -c 'cd /w && git commit -m x'",
    'docker run --stop-timeout 3 imagen:1 bash /x.sh; git push', 'docker run --stop-timeout 3 $IMAGEN bash /x.sh']) {
    assert.ok(leer(cmd).dudas.length, `«${cmd}» es una duda`);
  }
});

// 🔴 Falla con: un envoltorio que corre el programa en otra carpeta leído en la del shell (el push de otro repo decidido
// sobre la rama de este), el `-c` de `flock` antes del candado sin leer, el `)` de un comentario que cierra una
// sustitución, o un `#` pegado a la comilla invertida que cierra leído como comentario (lo que sigue, sin leer).
test('FrenoLectorComun_LoQueNoPuedeDejarPasar — otra carpeta, flock -c, comentarios', (t) => {
  const { aca, leer } = lab(t);
  for (const cmd of ['env -C /x git push', 'env --chdir=/x git push', 'env -C/x git push', 'sudo -D /x git push',
    'sudo --chdir /x git push', 'chroot /x git push', 'env -C /x git commit -m x']) {
    assert.deepStrictEqual(leer(cmd).cs.map((c) => c.tipo), ['opaco'], `«${cmd}» corre en otra carpeta: opaco`);
  }
  assert.deepStrictEqual(tipos(leer('env A=1 git push')), [`push@${aca}`], 'una asignación no cambia la carpeta');
  for (const cmd of ["flock -c 'git push' /tmp/l", "flock -n -c 'git push' /tmp/l", "flock -w 5 -c 'git push' /tmp/l",
    "flock --command='git push' /tmp/l", "flock -nc 'git push' /tmp/l", "flock /tmp/l -c 'git push'"]) {
    assert.ok(leer(cmd).cs.some((c) => c.tipo === 'push'), `«${cmd}» empuja`);
  }
  assert.deepStrictEqual(tipos(leer('echo "$(# nota )\ngit push)"')), [`push@${aca}`]);
  assert.deepStrictEqual(tipos(leer('echo `echo a`#x; git push')), [`push@${aca}`]);
  assert.deepStrictEqual(tipos(leer('git commit -m `echo a`#x; git push')), [`commit@${aca}`, `push@${aca}`]);
  assert.deepStrictEqual(tipos(leer('echo `# nota`; git push')), [`push@${aca}`]);
});
