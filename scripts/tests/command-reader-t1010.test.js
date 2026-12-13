#!/usr/bin/env node
'use strict';
// command-reader-t1010.test.js — la segunda tanda de lecturas falsas del lector común de comandos (T-1010), las que
// encontraron las sesiones de los frenos después de T-998: la carpeta tras un `cd` que puede no haber corrido, las
// palabras escritas de `time -p`, el cierre de un heredoc, la tubería a un `((` que no es una cuenta, los envoltorios del
// cliente de base, los lanzadores que corren otro comando y el código de un intérprete. Sólo lee texto: no corre nada.
// stable-data: no crea commits ni lee el reloj; los `git commit` de los casos son texto que el lector lee.
const test = require('node:test');
const assert = require('node:assert');

const P = require('../lib/shell-parse');

const CARPETA = '/w';
const CASA = '/h';
const leer = (cmd) => P.leerComando(cmd, { cwd: CARPETA, home: CASA });
const de = (r, prog) => r.comandos.filter((c) => c.programa === prog);
const ver = (r) => JSON.stringify({ comandos: r.comandos.map((c) => [c.programa, c.carpeta, c.via, !!c.porTuberia]), dudas: r.dudas });

// ── la carpeta ──────────────────────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: la carpeta de un `cd x &&` que sigue valiendo después de un `;`, un salto, un `||` o un `&`. Si el `cd`
// falla, lo del `&&` no corre, pero lo que sigue al `;` sí, en la carpeta de antes (Nutria3, caso 3).
test('T1010_CdConY_DespuesDeOtroSeparador_LaCarpetaNoSeSabe', () => {
  for (const cmd of ['cd x && A; B', 'cd x && A\nB', 'cd x && A || B', 'cd x && A & B', 'cd x && A && C; B']) {
    const r = leer(cmd);
    assert.strictEqual(de(r, 'B')[0].carpeta, null, `${JSON.stringify(cmd)}: ${ver(r)}`);
    assert.strictEqual(de(r, 'A')[0].carpeta, '/w/x', `${JSON.stringify(cmd)}: ${ver(r)}`);
  }
  // lo que sigue con `&&` sí corre en la carpeta nueva, también más adelante en la cadena
  const r = leer('cd x && A && B');
  assert.strictEqual(de(r, 'B')[0].carpeta, '/w/x', ver(r));
  // la carpeta «si sale» sigue siendo la del cd
  assert.strictEqual(de(leer('cd x && A; B'), 'B')[0].carpetaSiSale, '/w/x');
});

// 🔴 Falla con: `pushd -n x` (no cambia de carpeta), `pushd +1` (da `/w/+1`) y `pushd` solo (da la casa; en verdad
// intercambia las dos de arriba de la pila) leídos como un `cd` (Nutria3, caso 4).
test('T1010_Pushd_ConMenosN_ConMasUno_YSolo', () => {
  assert.strictEqual(de(leer('pushd -n x && npm test'), 'npm')[0].carpeta, '/w');
  for (const cmd of ['pushd +1 && npm test', 'pushd -2 && npm test', 'pushd && npm test']) {
    const r = leer(cmd);
    assert.strictEqual(de(r, 'npm')[0].carpeta, null, `${cmd}: ${ver(r)}`);
  }
  assert.strictEqual(de(leer('pushd x && npm test'), 'npm')[0].carpeta, '/w/x');
});

// 🔴 Falla con: el `CDPATH` del comando (o puesto antes en el mismo texto) sin mirar: `cd x` puede ir a `/otra/x`
// (Nutria3, caso 5).
test('T1010_CdConCdpath_LaCarpetaNoSeSabe', () => {
  for (const cmd of ['CDPATH=/otra cd x && npm test', 'export CDPATH=/otra; cd x && npm test', 'CDPATH=/otra; cd x && npm test']) {
    const r = leer(cmd);
    assert.strictEqual(de(r, 'npm')[0].carpeta, null, `${cmd}: ${ver(r)}`);
  }
  // con una ruta que empieza con `/`, `./` o `../`, CDPATH no se mira
  assert.strictEqual(de(leer('CDPATH=/otra cd ./x && npm test'), 'npm')[0].carpeta, '/w/x');
});

// 🔴 Falla con: un `cd` adentro de un bucle leído como si corriera una sola vez: en la segunda vuelta el `cd` relativo
// sale desde la carpeta nueva, y lo de antes del `cd` corre en otra (Nutria3, caso 7).
test('T1010_CdEnUnBucle_LaCarpetaNoSeSabe', () => {
  for (const cmd of ['for x in 1 2; do cd x && npm test; done', 'while true; do cd x; npm test; done',
    'until false; do npm test; cd ..; done', 'for i in 1 2; do npm test; cd ../..; done']) {
    const r = leer(cmd);
    assert.strictEqual(de(r, 'npm')[0].carpeta, null, `${cmd}: ${ver(r)}`);
  }
  // un bucle sin `cd` no cambia nada
  assert.strictEqual(de(leer('for x in 1 2; do npm test; done'), 'npm')[0].carpeta, '/w');
});

// 🔴 Falla con: el `cd` que lanza otro programa (`sudo cd x`, `env cd x`) tomado por el del shell: corre en otro
// proceso y no cambia la carpeta de lo que sigue (Nutria3 / Fable, caso 9). `command cd` y `builtin cd` sí son del shell.
test('T1010_CdLanzadoPorOtroPrograma_NoCambiaLaCarpeta', () => {
  for (const cmd of ['sudo cd x && npm test', 'env cd x && npm test', 'nice cd x && npm test']) {
    const r = leer(cmd);
    assert.strictEqual(de(r, 'npm')[0].carpeta, '/w', `${cmd}: ${ver(r)}`);
  }
  for (const cmd of ['command cd x && npm test', 'builtin cd x && npm test']) {
    const r = leer(cmd);
    assert.strictEqual(de(r, 'npm')[0].carpeta, '/w/x', `${cmd}: ${ver(r)}`);
  }
});

// ── las palabras escritas ───────────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: las palabras escritas de `time -p cmd` empezando en `-p`: la palabra reservada se saca, sus opciones
// también, igual que en `time cmd` (Nutria3, caso 2).
test('T1010_TimeConOpcion_LasPalabrasEscritasSonLasDelPrograma', () => {
  assert.deepStrictEqual(de(leer('time -p dotnet test'), 'dotnet')[0].crudas, ['dotnet', 'test']);
  assert.deepStrictEqual(de(leer('time dotnet test'), 'dotnet')[0].crudas, ['dotnet', 'test']);
});

// 🔴 Falla con: el valor de una asignación de un envoltorio cortado en el `=` de la palabra cruda, con la comilla suelta
// (`env 'CI=true'` daba `true'`). El valor escrito tiene que valer lo mismo que el de verdad (Nutria3 / Fable, caso 8).
test('T1010_AsignacionDeEnvoltorioEntreComillas_ElValorSinComillaSuelta', () => {
  const casos = [["env 'CI=true' npm test", 'CI', 'true'], ['env "A=b c" npm test', 'A', 'b c'], ["sudo 'A=1' npm test", 'A', '1'],
    ['env A="b c" npm test', 'A', 'b c']];
  for (const [cmd, nombre, vale] of casos) {
    const a = de(leer(cmd), 'npm')[0].asignaciones.find((x) => x.nombre === nombre);
    assert.ok(a, cmd);
    // el valor escrito, leído por el shell, da el valor de verdad
    assert.deepStrictEqual(P.tokens(`${a.valor}`), [vale], `${cmd}: ${JSON.stringify(a)}`);
  }
});

// ── el heredoc ──────────────────────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: un heredoc que el lector cierra en un renglón con la marca y blancos alrededor. bash pide la marca exacta
// (con `<<-`, sólo saca los tabuladores de adelante); cerrar antes desfasa el heredoc que sigue y esconde comandos
// (Hornero3, caso 3).
test('T1010_Heredoc_SeCierraConLaMarcaExacta', () => {
  const cmd = 'cat <<A\n A\ncat <<B\nA\ngh pr view 5 | bash\nB';
  const r = leer(cmd);
  assert.ok(de(r, 'bash').some((c) => c.porTuberia), ver(r));
  assert.ok(de(r, 'gh').length, ver(r));
  // con `<<-` los tabuladores de adelante sí se sacan
  const t = leer('cat <<-A\n\tA\ngh pr view 5 | bash');
  assert.ok(de(t, 'bash').some((c) => c.porTuberia), ver(t));
  // y un renglón «A » no cierra: lo que sigue es cuerpo, no comando
  const c = leer('cat <<A\nA \ngh pr view 5 | bash\nA');
  assert.strictEqual(de(c, 'gh').length, 0, ver(c));
});

// ── la tubería ──────────────────────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: lo que recibe la tubería empezando con `((` leído sólo como cuenta. bash, si el `((` no cierra en `))`,
// lo corre como dos subshells, y todo lo de adentro lee la tubería (Hornero3, caso 2).
test('T1010_TuberiaAUnDobleParentesisQueNoEsCuenta_TodosLeenLaTuberia', () => {
  for (const cmd of ['gh pr view 5 | ((cat /dev/null); bash)', 'gh pr view 5 | ((true) && bash)']) {
    const r = leer(cmd);
    assert.ok(de(r, 'bash').some((c) => c.porTuberia), `${cmd}: ${ver(r)}`);
  }
});

// 🔴 Falla con: un `#` tras un blanco escapado o un operador escapado tomado por comentario (Hornero3, casos 1 y 4;
// Nutria3, caso 6): lo que sigue en el renglón desaparece.
test('T1010_NumeralPegadoAUnaPalabra_NoEsComentario', () => {
  for (const cmd of [': a\\ #; gh pr view 5 | bash', 'a\\;#; gh pr view 5 | bash', 'echo \\ #; (cd x) && bash x.sh',
    'echo ${l/ #*/}; bash x.sh', 'echo `a`#x; bash x.sh']) {
    const r = leer(cmd);
    assert.ok(de(r, 'bash').length, `${JSON.stringify(cmd)}: ${ver(r)}`);
  }
});

// ── los envoltorios y los lanzadores ────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: el cliente de base detrás de un envoltorio que el lector no sigue (Guazu): sólo el envoltorio.
test('T1010_ClienteDeBaseDetrasDeEnvoltorios', () => {
  for (const cmd of ['sudo -iu postgres psql -c "drop table x"', 'docker --context x exec pg psql -c "drop table x"',
    'docker exec --workdir /app pg psql -c "drop table x"', 'docker exec -it --user postgres pg psql -c "drop table x"',
    'docker run --entrypoint psql img -c "drop table x"', 'docker run --rm --entrypoint=psql img -c "drop table x"',
    'docker-compose exec db psql -c "drop table x"', 'docker-compose -f a.yml exec -T db psql -c "drop table x"',
    'podman-compose exec db psql -c "drop table x"', 'gosu postgres psql -c "drop table x"',
    'su-exec postgres psql -c "drop table x"', 'winpty psql -c "drop table x"', 'rlwrap psql -c "drop table x"',
    'rlwrap -f words.txt psql -c "drop table x"']) {
    const r = leer(cmd);
    const psql = de(r, 'psql')[0];
    assert.ok(psql, `${cmd}: ${ver(r)}`);
    assert.deepStrictEqual(psql.palabras.slice(1), ['-c', 'drop table x'], `${cmd}: ${JSON.stringify(psql.palabras)}`);
  }
});

// 🔴 Falla con: un lanzador que el lector no conoce deja a git como palabra y no como comando (Chaja, caso 3).
test('T1010_LanzadoresConocidos_XcrunYOpRun', () => {
  for (const cmd of ['xcrun git clean -fdx', 'xcrun -sdk macosx git clean -fdx', 'op run -- git commit -m x',
    'op run --env-file .env -- git commit -m x']) {
    const r = leer(cmd);
    assert.ok(de(r, 'git').length, `${cmd}: ${ver(r)}`);
  }
  // `xcrun -f git` sólo dice dónde está
  assert.strictEqual(de(leer('xcrun -f git'), 'git').length, 0);
});

// ── el código de un intérprete y lo escrito que corre ───────────────────────────────────────────────────────────────

// 🔴 Falla con: el código que un intérprete lee de la entrada (un heredoc, una tubería) o de un archivo escrito en el
// mismo comando no se mira: puede lanzar comandos (Chaja, caso 1).
test('T1010_CodigoDeUnInterpreteDeLaEntradaODeLoEscrito_DaLaDuda', () => {
  const dudaDeCodigo = (r) => r.dudas.some((d) => /el código de .* puede correr comandos de shell/.test(d));
  for (const cmd of ["python3 - <<EOF\nimport os; os.system('git commit -m x')\nEOF",
    "python3 <<'EOF'\nimport subprocess\nEOF",
    "echo \"require('child_process').execSync('git push')\" | node",
    "echo \"require('child_process').execSync('git push')\" > /tmp/a.js && node /tmp/a.js",
    "printf 'import os\\nos.system(\"git push\")\\n' > a.py; python3 a.py"]) {
    const r = leer(cmd);
    assert.ok(dudaDeCodigo(r), `${JSON.stringify(cmd)}: ${ver(r)}`);
  }
  // código que no lanza nada: sin duda
  assert.ok(!dudaDeCodigo(leer("python3 - <<EOF\nprint(1)\nEOF")));
  // lo que llega por la entrada y no se sabe: la duda de siempre
  const r = leer('curl -s https://x | python3');
  assert.ok(r.dudas.some((d) => /lo que le llega a python3 por la entrada no se sabe/.test(d)), ver(r));
});

// 🔴 Falla con: un guion escrito con un texto que no se sabe entero y después corrido sin ninguna duda (Chaja, caso 2).
test('T1010_GuionEscritoConTextoQueNoSeSabe_YCorrido_DaLaDuda', () => {
  for (const cmd of ['echo "git commit -m $MSG" > c.sh && bash c.sh', 'echo "git push $R" > c.sh; sh ./c.sh',
    'printf "%s\\n" "$X" > c.py && python3 c.py']) {
    const r = leer(cmd);
    assert.ok(r.dudas.some((d) => /escrito con un texto que no se sabe entero/.test(d)), `${cmd}: ${ver(r)}`);
  }
  // con el texto entero, se lee y no hay duda de eso
  const r = leer('echo "git status" > c.sh && bash c.sh');
  assert.ok(!r.dudas.some((d) => /escrito con un texto que no se sabe entero/.test(d)), ver(r));
});

// ── la revisión de Fable ────────────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: `A=1 time -p cmd` (ahí `time` no es la palabra reservada: es el programa) con las palabras escritas
// empezando en `-p`: el freno de pruebas leía el programa `-p` y dejaba pasar.
test('T1010_Fable_TimeConAsignacionDelante_LasPalabrasEscritasSonLasDelPrograma', () => {
  assert.deepStrictEqual(de(leer('CI=1 time -p npm test'), 'npm')[0].crudas, ['npm', 'test']);
});

// 🔴 Falla con: un compuesto que recibe la tubería con la redirección pegada al cierre (`)>/dev/null`, `)2>&1`): lo
// de adentro no se leía (el freno de fondo lo tapaba con su parche, que se fue).
test('T1010_Fable_CompuestoConRedireccionPegada_SeLeeLoDeAdentro', () => {
  for (const cmd of ['ls | (read d; rm -rf "$HOME/c/$d"/*)>/dev/null', 'ls | (read d; rm -rf "$HOME/c/$d"/*)2>&1',
    'ls | { read d; rm -rf "$HOME/c/$d"/*; }>/dev/null']) {
    const r = leer(cmd);
    assert.ok(de(r, 'rm').length, `${cmd}: ${ver(r)}`);
  }
});

// 🔴 Falla con: `noglob cd x` (y `nocorrect`, `-`, los modificadores de zsh) tomado por un cd de otro programa: siguen
// siendo el shell y cambian la carpeta.
test('T1010_Fable_ModificadoresDeZsh_ElCdCambiaLaCarpeta', () => {
  for (const cmd of ['noglob cd x && npm test', 'nocorrect cd x && npm test', '- cd x && npm test']) {
    const r = leer(cmd);
    assert.strictEqual(de(r, 'npm')[0].carpeta, '/w/x', `${cmd}: ${ver(r)}`);
  }
});

// 🔴 Falla con: `CDPATH+=` sin mirar (sólo `CDPATH=`), un `docker exec` con el contenedor en una variable que no lee lo
// que corre adentro (su heredoc), y un bucle cuyo `cd` va detrás de un `if` (revisión de Fable, menores).
test('T1010_Fable_Menores_CdpathMasIgual_DockerExecConVariable_IfCdEnBucle', () => {
  assert.strictEqual(de(leer('CDPATH+=:/otra cd x && npm test'), 'npm')[0].carpeta, null);
  for (const cmd of ['docker --context x exec -i "$C" bash <<\'E\'\ngit push\nE', 'docker exec -i "$C" bash <<\'E\'\ngit push\nE']) {
    const r = leer(cmd);
    assert.ok(de(r, 'git').length, `${JSON.stringify(cmd)}: ${ver(r)}`);
  }
  assert.strictEqual(de(leer('for i in 1 2; do npm test; if cd sub; then :; fi; done'), 'npm')[0].carpeta, null);
});

// 🔴 Falla con (segunda mirada de Fable): `noglob` detrás de otro lanzador (`find -exec noglob cd`) tomado por el
// shell; un bucle con `noglob cd` adentro; `}`, `done` o `fi` con la redirección pegada (`}>/dev/null`) que no cierran
// el compuesto; y `A=1 time -o t.log cmd` con las palabras escritas empezando en el valor de `-o`.
test('T1010_Fable2_NoglobTrasOtro_RedireccionPegadaAlCierre_TimeConValor', () => {
  assert.strictEqual(de(leer('find . -maxdepth 0 -exec noglob cd /otra \; && npm test'), 'npm')[0].carpeta, '/w');
  assert.strictEqual(de(leer('for d in a b; do npm test; noglob cd sub; done'), 'npm')[0].carpeta, null);
  for (const cmd of ['printf "a\\ngit push\\n" | { read a; bash; }>/dev/null',
    'printf "a\\ngit push\\n" | while read a; do bash; done>/dev/null',
    'printf "a\\ngit push\\n" | if true; then bash; fi>x']) {
    const r = leer(cmd);
    assert.ok(de(r, 'git').length, `${JSON.stringify(cmd)}: ${ver(r)}`);
  }
  assert.deepStrictEqual(de(leer('CI=1 time -o t.log npm test'), 'npm')[0].crudas, ['npm', 'test']);
  assert.deepStrictEqual(de(leer('A=1 time -f %e npm test'), 'npm')[0].crudas, ['npm', 'test']);
});

// 🔴 Falla con (tercera mirada de Fable): un `done`, `fi`, `esac` o `}` que es una palabra de otro comando (`echo
// done>/dev/null`, `echo done;`) cerraba el compuesto antes de tiempo y lo que seguía no leía la tubería.
test('T1010_Fable3_PalabraDeCierreQueNoEsComando_NoCierraElCompuesto', () => {
  for (const cmd of ["printf 'a\\ngit push\\n' | while read a; do echo done>/dev/null; bash; done",
    "printf 'a\\ngit push\\n' | while read a; do echo done; bash; done",
    "printf 'a\\ngit push\\n' | { echo }>/dev/null; bash; }",
    "printf 'a\\ngit push\\n' | if true; then echo fi>x; bash; fi"]) {
    const r = leer(cmd);
    assert.ok(de(r, 'git').length, `${JSON.stringify(cmd)}: ${ver(r)}`);
  }
});

// 🔴 Falla con (cuarta mirada de Fable): un cierre detrás de otro cierre o de `)` (`fi fi`, `} }`, `(bash) done`) no
// cerraba el compuesto; y un `;` escapado, una redirección (`>| done`, `>& done`) o un patrón de `case` (`done)`) lo
// cerraban antes de tiempo. En todos, lo de adentro no leía la tubería.
test('T1010_Fable4_CierreTrasCierre_YCierresFalsos', () => {
  const pre = "printf 'a\\ngit push\\n' | ";
  for (const cmd of ['if true; then if true; then bash; fi fi', '{ read a; { bash; } }', 'while read a; do (bash) done',
    'while read a; do echo \\; done; bash; done', 'while read a; do echo x >| done; bash; done',
    'while read a; do echo x >& done; bash; done', 'while read a; do case $a in x) :;; done) :;; esac; bash; done']) {
    const r = leer(pre + cmd);
    assert.ok(de(r, 'git').length, `${JSON.stringify(cmd)}: ${ver(r)}`);
  }
});

// 🔴 Falla con (quinta mirada de Fable): el `)` de una sustitución (`echo $(date) done`) contado como fin de comando
// cerraba antes de tiempo; y una palabra de apertura que es argumento (`echo waiting for $a`, `echo check if ok`) se
// apilaba y el compuesto no cerraba.
test('T1010_Fable5_ParentesisDeSustitucion_YAperturaQueEsArgumento', () => {
  const pre = "printf 'a\\ngit push\\n' | ";
  for (const cmd of ['while read a; do echo $(date) done; bash; done', 'while read a; do echo $((1+1)) done; bash; done',
    'while read a; do echo waiting for $a; bash; done', '{ echo wait for it; bash; }',
    'if true; then echo check if ok; bash; fi', 'while read a; do if true; then for x in 1; do bash; done; fi; done',
    // (sexta mirada: tras una barra con salto, `| \⏎ while`, `&& \⏎ {`, o `; \⏎ done`, sigue la posición de comando)
    'while read b; do echo $b | \\\nwhile read l; do echo $l; done; bash; done',
    'while read b; do true && \\\n{ echo; }; bash; done', 'while read b; do bash; \\\ndone']) {
    const r = leer(pre + cmd);
    assert.ok(de(r, 'git').length, `${JSON.stringify(cmd)}: ${ver(r)}`);
  }
});

// 🔴 Falla con (al traer main): un `#` pegado a un `(` que está dentro de una palabra (el calificador de zsh `*(#qN)`)
// tomado por comentario: lo que seguía no se leía. Pegado a un `(` que abre una subshell sí es comentario.
test('T1010_Main_NumeralTrasParentesisDeUnaPalabra_NoEsComentario', () => {
  assert.ok(de(leer('ls *(#qN); npm test'), 'npm').length);
  assert.ok(de(leer('ls -d *(#q/); git push'), 'git').length);
  assert.ok(!de(leer('(# nada\necho hola)'), 'nada').length);
  // (la mirada de Fable al traer main: un `(` que empieza una palabra pero es argumento, `ls (#i)*.md`, tampoco abre
  // comentario; y el de un `$(` sí, o su apóstrofo abría un texto que escondía lo que sigue)
  assert.ok(de(leer('ls (#i)*.md; npm test'), 'npm').length);
  assert.ok(de(leer("echo $(# don't\ndate); echo ' #'; git push"), 'git').length);
});
