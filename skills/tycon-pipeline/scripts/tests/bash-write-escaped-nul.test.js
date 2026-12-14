'use strict';
// El freno de escrituras lee un `$'…'` con un NUL adentro como el shell. Medido con /bin/bash 3.2 y `zsh -f` 5.9:
//   · bash corta sólo el pedazo `$'…'` en el NUL, y lo que sigue en la palabra queda: `$'specs/story-1.\0x'1.md` es la
//     historia.
//   · zsh guarda el NUL, y al pasar la palabra a un programa o a una ruta la corta ENTERA ahí: `$'<historia>\0'x`
//     es la historia. En un here-string (`<<<`) zsh guarda el NUL: `xargs -0` lo usa para partir.
//   · cada shell con sus escapes: en bash `\c@` es el NUL; en zsh es `c@`, y el NUL es `\C-@`.
// El lector común corta igual (scripts/tests/shell-parse-expand.test.js). `printf` y `xargs -d` leen sus escapes ellos
// mismos, y ahí el NUL no corta.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { fakeHomeEnv } = require('./lib/fake-home.js');

const GATE = path.join(__dirname, '..', 'on-bash-write-gate.js');
const H = 'specs/story-1.1.md';
const HISTORIA = /HISTORIA ESCRITA POR CONSOLA/;

/** Un repo de juguete con una historia y una HOME propia: el registro de errores no es el de la máquina. */
function corral() {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'freno-escaped-nul-')));
  const home = path.join(raiz, 'home');
  const dir = path.join(raiz, 'repo');
  for (const d of [home, path.join(dir, '.git'), path.join(dir, '.tycon'), path.join(dir, 'specs')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(dir, H), '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n');
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  return { home, dir };
}

function correr({ home, dir }, command) {
  const base = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(TYCON_|CODEX_)/.test(k)) base[k] = v;
  const r = spawnSync(process.execPath, [GATE], {
    input: JSON.stringify({ tool_name: 'Bash', session_id: 's-escaped-nul', cwd: dir, tool_input: { command } }),
    env: { ...base, ...fakeHomeEnv(home), TYCON_NO_RUN_CHANGE: '1' }, encoding: 'utf8', timeout: 15000,
  });
  return { salida: r.status, stderr: String(r.stderr) };
}

function frena(c, command) {
  const r = correr(c, command);
  assert.strictEqual(r.salida, 2, `frena: ${JSON.stringify(command)}\n${r.stderr}`);
  assert.match(r.stderr, HISTORIA, `lo dice como historia: ${JSON.stringify(command)}`);
  assert.ok(r.stderr.includes('story-1.1.md'), `nombra la historia: ${JSON.stringify(command)}`);
}

function pasa(c, command) {
  const r = correr(c, command);
  assert.strictEqual(r.salida, 0, `pasa: ${JSON.stringify(command)}\n${r.stderr}`);
}

// T1 · el NUL corta en las dos lecturas: lo de después del NUL, adentro del `$'…'`, no es parte de la ruta
// 🔴 Falla con: el decodificador dejando el NUL y lo que sigue (`<historia>\0zz` no es la historia).
test('T1 AnsiC_NulAdentro_CortaLaRuta', () => {
  const c = corral();
  for (const cmd of [`echo x > $'${H}\\0'`, `echo x > $'${H}\\0.txt'`, `echo x >> $'${H}\\x00zz'`, `echo x > $'${H}\\000zz'`,
    `echo x > $'${H}\\c@zz'`, `echo x > $'${H}\\u0000zz'`, `sed -i s/a/b/ $'${H}\\0zz'`, `cp README.md $'${H}\\0zz'`,
    `tee $'${H}\\0zz' < README.md`, `echo x > $'${H}\\C-@zz'`]) frena(c, cmd);
});

// T2 · bash corta sólo el pedazo y sigue con el resto de la palabra; zsh corta la palabra entera
// 🔴 Falla con: una sola lectura (sólo la de bash o sólo la de zsh).
test('T2 AnsiC_NulConTextoDetras_LasDosLecturas', () => {
  const c = corral();
  frena(c, `cp README.md $'specs/story-1.\\0zz'1.md`);
  frena(c, `echo x > $'specs/story-1.\\0zz'1.md`);
  frena(c, `cp README.md $'${H}\\0'zz`);
  frena(c, `echo x > $'${H}\\0'zz`);
  frena(c, `tee $'${H}\\0'$'zz' < README.md`);
  frena(c, `truncate -s0 $'${H}\\0'$X`);
});

// T3 · el NUL de un valor de variable, del cuerpo de un `sh -c` y de un here-string a `xargs`
// 🔴 Falla con: el decodificador de las asignaciones, del cuerpo del shell y de la entrada del xargs dejando el NUL, o
//    cortando la lectura de zsh con los escapes de bash (`\c@` no corta en zsh, y su valor con NUL va entero a un `<<<`
//    y cortado a lo que exporta). bash 3.2 (el /bin/bash de la Mac) no conoce `\u` ni `\U` y los deja tal cual: `\u0000`
//    no corta el cuerpo de un `bash -c`, y `\u0027` no es una comilla.
test('T3 AnsiC_NulEnVariableCuerpoYEntrada_Frena', () => {
  const c = corral();
  for (const cmd of [`F=$'${H}\\0zz'; sh -c 'rm $F'`, `F=$'${H}\\0zz'; sh -c 'echo x > "$F"'`, `bash -c $'rm ${H}\\0 README.md'`,
    `bash -c $'echo x > ${H}\\0zz'`, `sh -c $'rm specs/story-1.\\0zz'1.md`, `sh -c $'rm ${H}\\0'zz`,
    `xargs rm <<< $'${H}\\0zz'`, `xargs -0 rm <<< $'README.md\\0${H}'`, `bash -c $'true \\c@; rm ${H}'`,
    `F=$'a\\0${H}\\0'; xargs -0 rm <<< "$F"`, `pwsh -c $'rm ${H}\\0'`, `F=$'${H}\\C-@zz' sh -c 'rm "$F"'`,
    `export F=$'${H}\\C-@zz'; sh -c 'rm "$F"'`, `bash -c $'true \\u0000; rm ${H}'`, `bash -c $'true \\u0027; rm ${H} \\u0027'`,
    `F=$'true \\u0027; rm ${H} \\u0027'; bash -c "$F"`, `F=$'true \\u0027; rm ${H} \\u0027'; eval "$F"`,
    `A=$'${H}\\C-@zz'; export F=$A; sh -c 'rm "$F"'`]) frena(c, cmd);
});

// T4 · lo que no es la historia sigue pasando, aunque lleve un NUL
test('T4 AnsiC_NulSinHistoria_Pasa', () => {
  const c = corral();
  for (const cmd of [`echo x > $'README.md\\0zz'`, `rm $'README.md\\0'`, `cat $'${H}\\0zz'`, `printf 'a\\0b' > README.md`,
    `xargs -0 cat <<< $'README.md\\0${H}'`, `bash -c $'cat ${H}\\u0000'`, `A=$'README.md\\C-@zz'; export F=$A; sh -c 'rm "$F"'`,
    `A=${H}; A=README.md; export F=$A; sh -c 'rm "$F"'`]) pasa(c, cmd);
});

// T5 · cada shell con su lectura en todo el comando: la ruta de bash 3.2 (que deja `\u0000` tal cual y la lleva por
//      `/../` a la historia), las dos variables de un cuerpo armadas con la misma lectura, el argumento de un `sh -c` que
//      zsh corta en el NUL, los escapes de zsh que dan un NUL, y las ocho asignaciones que rigen
// 🔴 Falla con: las palabras y los destinos sin la lectura de bash 3.2, las lecturas de cada variable mezcladas en una
//    sola lista (la de bash de una con la de zsh de otra), el cuerpo armado con el valor entero de zsh sin cortarlo, o
//    `\x`, `\u` y `\C-\0` de zsh leídos como letras.
test('T5 AnsiC_CadaShellConSuLectura_Frena', () => {
  const c = corral();
  for (const cmd of [`echo x > $'specs/\\u0000/../story-1.1.md'`, `cp README.md $'specs/\\U00000000/../story-1.1.md'`,
    `bash -c "echo x > \\$'specs/\\\\u0000/../story-1.1.md'"`,
    `A=$'specs/story-1.\\0x'; B=$'1.md'; export A B; sh -c 'rm "$A$B"'`,
    `A=$'specs/st\\u006fry-1.'; B=$'1.md\\0x'; export A B; sh -c 'rm "$A$B"'`,
    `A=$'specs/story-1.1\\0zz'; B=$'.md'; export F=$A$B; sh -c 'rm "$F"'`,
    `F=$'${H}\\C-@'; sh -c "rm \${F}.bak"`, `F=$'${H}\\0x'; sh -c "echo x > \${F}A"`,
    `echo x > $'${H}\\xg'`, `cp README.md $'${H}\\ug'`, `echo x > $'${H}\\C-\\0zz'`, `tee $'${H}\\Ug' < README.md`,
    `export F=${H}; sh -c 'rm "$F"'; F=$'a\\0b'; F=$'c\\0d'; F=$'e\\0f'`]) frena(c, cmd);
});

// T6 · los escapes como los dejan zsh y bash 3.2, medidos: en zsh `\C` y `\M` sin guion, al final del texto y con un
//      `\u` en el medio, y el control que conserva el bit alto; en bash `\x{HH}` con su último byte y `\c` ante un carácter
//      de varios bytes
// 🔴 Falla con: `\C`/`\M` de zsh sólo con guion, el control aplicado a lo que sale de un `\u` o sin el bit alto, `\x{HH}`
//    sin leer o entero, o `\c` con el carácter entero y no con su primer byte.
test('T6 AnsiC_EscapesComoElShell_Frena', () => {
  const c = corral();
  for (const cmd of [`echo x > $'${H}\\C@zz'`, `echo x > $'${H}\\C-'`, `echo x > $'specs/story-1.1.m\\C-\\u0064'`,
    `bash -c "echo x > \\$'specs/story-1.1.m\\\\x{64}'"`, `echo x > $'specs/story-1.1.m\\x{64}'`,
    `echo x > $'${H}\\c\u0915zz'`, `zsh -c $'true \\c@\\C-\\x80; rm ${H}'`,
    `bash -c "echo x > \\$'specs/story-1.1.m\\\\x{164}'"`, `zsh -c $'true \\c@\\C-\u0100; rm ${H}'`,
    `bash -c "echo x > \\$'specs/story-1.1.m\\\\x{10000000000000064}'"`, `bash -c $'true \\C@\\c\\\\0; rm ${H}'`]) frena(c, cmd);
});
