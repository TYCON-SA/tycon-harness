#!/usr/bin/env node
/**
 * shell-parse-texts.test.js — qué texto de un comando corre y cuál no, en el archivo aparte del lector común
 * (`scripts/lib/shell-parse-texts.js`), que lee lo que devuelve `leerComando`.
 *
 * Lo que prueba:
 *   T1  — sin los textos de la lectura, ningún texto se exime (falla cerrado)
 *   T2  — el guion de un `sed -i` o el programa de un `perl -pi -e` sin efectos son texto
 *   T3  — el guion con comillas pegadas: la carpeta que sólo sale de partirlo no cuenta; los archivos sí
 *   T4  — un guion con algo que la consola corre adentro no se exime: su carpeta llega al editor
 *   T5  — un guion que otro comando puede correr, o que aparece dos veces, no se exime
 *   T6  — lo que relee un texto o cambia qué programa corre: ningún texto se exime
 *   T7  — un guion con efectos (escribe, corre, lee una variable): no es texto
 *   T8  — el `for` del programa de un intérprete no es de la consola; el de la consola, sí
 *   T9  — una sustitución entre comillas simples no corre; con `printf -v` sí; la herramienta de pendientes guarda
 *   T10 — las rutas de las órdenes de PowerShell que escriben, y la expresión como una sola palabra
 *   T11 — cada texto de la lectura va con su comando; uno que no se sabe de quién es no deja eximir a otro igual
 *   T12 — un comando que corre un texto que nadie ve marca la lectura como dudosa
 *   T13 — un guion repetido en el comando no se exime, aunque la otra vez no sea de ningún comando
 *   T14 — un heredoc, un comando por un envoltorio o una función: ningún texto se exime
 *   T15 — el `for` de un intérprete al lado de un comentario, un `$'…'`, un renglón partido o una marca rara: se lee entero
 *   T16 — qué tapa `paraVerSiCorreTexto` y qué deja como está; los `<` y `>` de un echo, exactos
 *   T17 — las palabras de los `sed` que sólo imprimen, y cuándo no se sabe (null)
 *   T18 — con un lector al que le falta una función (a mitad de una actualización), el freno de escrituras no carga
 *
 * 🔴 Las mutaciones que más pesan: T1 (eximir sin los textos de la lectura), T11 (eximir con un texto sin dueño), T4 y T5 (eximir un texto que corre).
 *
 * Correr: node --test scripts/tests/shell-parse-texts.test.js
 */
'use strict';
// tmp-de-la-maquina: «/tmp» aparece sólo como texto de comandos que el lector lee; nada se escribe ahí.

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const S = require(path.join(ROOT, 'scripts', 'lib', 'shell-parse.js'));
const T = require(path.join(ROOT, 'scripts', 'lib', 'shell-parse-texts.js'));

// la carpeta de historias de juguete, armada para que el texto de la prueba no la nombre entera
const HIST = ['sp', 'ecs'].join('');

const noCorren = (cmd) => [...T.textosQueNoCorren(cmd)];

// 🔴 Falla con: eximir el guion de un editor sin los textos de la lectura: el freno contaría de menos las carpetas
//    que recorre.
test('T1 SinLosTextosDeLaLectura_NingunTextoSeExime', () => {
  const cmd = "sed -i '' 's#a#b#' notas.txt";
  const lectura = S.leerComando(cmd, { cwd: null });
  assert.deepStrictEqual(T.analizar(cmd, lectura, null).noCorren, []);
  assert.deepStrictEqual(T.analizar(cmd, {}, null).noCorren, []);
});

test('T2 EditorEnElLugarSinEfectos_SuGuionEsTexto', () => {
  assert.deepStrictEqual(noCorren("sed -i '' 's#a#b#' notas.txt"), ['s#a#b#']);
  assert.deepStrictEqual(noCorren("sed -i.bak -E 's/a+/b/g' notas.txt"), ['s/a+/b/g']);
  assert.deepStrictEqual(noCorren("perl -pi -e 's#x#y#g' notas.txt"), ['s#x#y#g']);
  assert.deepStrictEqual(noCorren("cd /tmp && sed -i '' 's#a#b#' notas.txt && echo listo"), ['s#a#b#']);
});

// 🔴 Falla con: partir el guion de un sed que no corre en palabras: `x)/../..` llevaba a la carpeta de arriba (T-1157).
test('T3 GuionConComillasPegadas_LaCarpetaDeAdentroNoCuenta', () => {
  const cmd = `sed -i '' 's#$(cd "$(dirname x)/../..")#'"$PWD"'#' notas.txt`;
  assert.deepStrictEqual(T.carpetasDelEditor(cmd, ['x)/../..', 'notas.txt']), ['notas.txt']);
  assert.strictEqual(T.editorQueCorre(cmd), true, 'el sed edita notas.txt en el lugar');
});

// 🔴 Falla con: eximir un texto entre comillas dobles que lleva un `$(…)` o comillas invertidas: eso corre antes que
//    el comando, y su carpeta llega al editor (T-1157).
test('T4 GuionConAlgoQueCorreAdentro_NoSeExime', () => {
  for (const cmd of [
    `node /x/coordination.js open --name A -- "hola $(grep -rl x ${HIST} | xargs sed -i s/a/b/)"`,
    `node /x/coordination.js open --name A -- "hola \`grep -rl x ${HIST} | xargs sed -i s/a/b/\`"`,
    `sed -i "" "s#$(grep -rl x ${HIST} | xargs sed -i s/a/b/)#b#" notas.txt`,
    `grep -rl x ${HIST} | xargs sed -i 's/a/b/'`,
  ]) assert.ok(T.carpetasDelEditor(cmd, [HIST, 'notas.txt']).includes(HIST), cmd);
});

// 🔴 Falla con: eximir un guion escrito en un archivo que el mismo comando corre después, o uno que aparece otra vez;
//    también con un tramo sin programa (sólo una redirección), que no es un comando del común.
test('T5 GuionQueOtroComandoPuedeCorrer_NoSeExime', () => {
  for (const cmd of [
    "sed -i '' 's#a#b#' f.sh; < f.sh",
    "sed -i '' 's#a#b#' f.sh && 2> x",
    "perl -pi -e 's#x#y#' f.sh; bash f.sh",
    "sed -i '' 's#a#b#' f.sh && make",
    "sed -i '' 's#a#b#' f.sh; echo 's#a#b#'",
    "true & sh f.sh; sed -i '' 's#a#b#' f.sh",
    "for f in a; do sed -i '' 's#a#b#' f.sh; done",
    "(sed -i '' 's#a#b#' f.sh)",
    "X=$(cat g); sed -i '' 's#a#b#' f.sh",
  ]) assert.deepStrictEqual(noCorren(cmd), [], cmd);
});

test('T6 LoQueReleeUnTexto_NingunoSeExime', () => {
  for (const cmd of [
    "sed -i '' 's#a#b#' f.sh; echo $_",
    "PATH=/tmp/d:$PATH; sed -i '' 's#a#b#' f.sh",
    "functions[sed]=x; sed -i '' 's#a#b#' f.sh",
    "eval x; sed -i '' 's#a#b#' f.sh",
    "f() { :; }; sed -i '' 's#a#b#' f.sh",
    "sed -i '' 's#a#b#' f.sh; A=\"${ sh f.sh; }\"",
  ]) assert.deepStrictEqual(noCorren(cmd), [], cmd);
});

test('T7 GuionConEfectos_NoEsTexto', () => {
  for (const cmd of [
    "sed -i 's/a/b/w out.txt' f",
    "sed -i '1e date' f",
    "sed -i -f guion.sed f",
    "perl -pi -e 's/a/$x/' f",
    "perl -pi -I. -e 's/a/b/' f",
    "sed -i '' 's#a#b#' \"$F\"",
    "perl -pi -e 's#a#b#' 'sh<f.sh|'",
    "sed -i \"s/'$(date)'/x/\" f",
  ]) assert.deepStrictEqual(noCorren(cmd), [], cmd);
  assert.strictEqual(T.guionDeSedSinEfectos('s/a/b/g;2d'), true);
  assert.strictEqual(T.guionDeSedSinEfectos('s/a/b/w x'), false);
  assert.strictEqual(T.programaDePerlSoloSustituye('s#a#b#g'), true);
  assert.strictEqual(T.programaDePerlSoloSustituye('s/(a)/\\1x/'), false);
});

test('T8 ForDeUnInterprete_NoEsDeLaConsola', () => {
  const args = Array.from({ length: 40 }, (_, i) => `"$A${i}"`).join(' ');
  assert.strictEqual(T.forDelShell(`python3 ${args} x; for f in a; do :; done`), true, 'el for de la consola se ve');
  assert.strictEqual(T.forDelShell(`python3 - ${args} <<'PY'\nfor x in a: pass\nPY`), false, 'el del programa, no');
  assert.strictEqual(T.forDelShell("python3 -c 'for x in y: pass'"), false);
  assert.strictEqual(T.forDelShell('node -e "for (const x of y) {}; $(for f in a; do :; done)"'), true, 'lo que corre la consola adentro');
  assert.strictEqual(T.forDelShell("echo 'usar python3 -c'; for f in a; do :; done"), true);
  assert.strictEqual(T.forDelShell('ls'), false);
});

// 🔴 Falla con (T-1021): tomar una sustitución entre comillas simples por algo que corre; o tapar la de un `printf -v`,
//    que la evalúa.
test('T9 SustitucionEntreComillasSimples_NoCorre', () => {
  const corre = (cmd) => S.ejecutaTexto(T.paraVerSiCorreTexto(cmd));
  assert.strictEqual(corre("printf '%s\\n' 'nota: `git archive x | tar -x -C y` y $(date)' >> notas.md"), false);
  assert.strictEqual(corre("echo 'a $(bash -c x) b'"), false);
  assert.strictEqual(corre("echo 'q $(d)'"), false);
  assert.strictEqual(corre("printf -v 'a[$(date)]' x; echo 'q $(d)'"), true, 'con printf -v no se tapa nada: evalúa el subíndice');
  assert.strictEqual(corre("printf '-v' 'a[$(date)]' x; echo 'q $(d)'"), true, 'la opción entre comillas tampoco');
  assert.strictEqual(corre('echo "a $(bash -c x)"'), true, 'entre comillas dobles corre');
  const pendientes = path.join(ROOT, 'scripts', 'tools', 'pending.js');
  assert.strictEqual(corre(`node ${pendientes} create --detail "a $(b) c"`), true, 'la sustitución entre comillas dobles corre igual');
  assert.strictEqual(corre(`node ${pendientes} create --detail 'el caso de bash -c x'`), false, 'la herramienta guarda su texto');
  assert.strictEqual(corre(`PATH=/tmp/d node ${pendientes} create --detail 'x'`), true, 'otro node con otro PATH');
});

test('T10 PowerShell_LasRutasQueEscribe', () => {
  assert.deepStrictEqual(T.rutasDePowerShell('Set-Content -Encoding utf8 notas.md -Value x'), ['utf8', 'notas.md', 'x']);
  assert.deepStrictEqual(T.rutasDePowerShell('Out-File -FilePath:salida.txt'), ['salida.txt']);
  // la expresión cuenta por su comienzo, y lo de adentro del paréntesis no es una ruta
  const r = T.rutasDePowerShell('Set-Content -Path $("$HOME/x") -Value ($a + $b)', true);
  assert.ok(r.includes('$(') && !r.includes('$HOME') && !r.includes('$b'), String(r));
  assert.strictEqual(T.sinMayoresDeEcho('echo "a => b"'), 'echo "a =  b"');
  assert.strictEqual(T.sinMayoresDeEcho('echo "a" > b'), 'echo "a" > b', 'la redirección de afuera queda');
});

// 🔴 Falla con: tomar `(Join-Path $HOME "<resto>")` como una palabra sin ruta, distinta de la misma ruta escrita entera.
test('T19 PowerShell_JoinPath_EsLaRutaQueArma @ficha-T-2114', () => {
  for (const solo of [true, false]) {
    assert.deepStrictEqual(T.rutasDePowerShell('Set-Content -Path (Join-Path $HOME ".claude/x.json") -Value y', solo).slice(0, 1), ['$HOME/.claude/x.json'], `la casa (${solo})`);
    assert.deepStrictEqual(T.rutasDePowerShell('Out-File -FilePath $(Join-Path -Path $env:USERPROFILE -ChildPath ".claude\\x.json")', solo), ['$HOME/.claude/x.json'], `con sus opciones (${solo})`);
  }
  assert.deepStrictEqual(T.rutasDePowerShell('Add-Content -LiteralPath (Join-Path (Get-Location) ".github/a.json") -Value y', false).slice(0, 1), ['.github/a.json'], 'la carpeta actual');
  // lo que no se sabe sigue siendo la expresión entera: un resto con variable o dos restos
  assert.ok(T.rutasDePowerShell('Set-Content -Path (Join-Path $HOME $x) -Value y', true)[0].startsWith('(Join-Path'));
  assert.ok(T.rutasDePowerShell('Set-Content -Path (Join-Path $HOME "a" "b") -Value y', true)[0].startsWith('(Join-Path'));
});

// 🔴 Falla con: dar por dueño de un texto a un comando que no lo tiene como palabra, o eximir un guion cuando el común
//    deja el mismo texto sin que se sepa de qué comando es.
test('T11 TextoDeLaLectura_VaConSuComando_YSinDuenoNoSeExime', () => {
  // el común deja el programa de `perl -e` como texto: va con el perl que lo tiene como palabra
  const cmd = "perl -pi -e 's#x#y#g' notas.txt";
  const lectura = S.leerComando(cmd, { cwd: null });
  const textos = T.textosConSuComando(lectura);
  const programa = textos.find((t) => t.texto === 's#x#y#g');
  assert.ok(programa && programa.comando && programa.comando.palabras.includes('s#x#y#g'), 'el programa va con su perl');
  assert.deepStrictEqual(T.analizar(cmd, lectura, textos).noCorren.map((g) => g.texto), ['s#x#y#g']);
  assert.deepStrictEqual(T.analizar(cmd, lectura, [{ texto: 's#x#y#g', comando: null }]).noCorren, []);
  assert.deepStrictEqual(T.analizar(cmd, { ...lectura, dudas: ['algo sin leer'] }, textos).noCorren, [],
    'con una duda del común no se exime nada');
  assert.strictEqual(T.textosConSuComando({ comandos: [] }), null, 'sin textos no hay lista');
  const dos = T.textosConSuComando({ textos: ['x'], comandos: [{ palabras: ['x'] }, { palabras: ['x'] }] });
  assert.deepStrictEqual(dos, [{ texto: 'x', comando: null }], 'de dos comandos no es de ninguno');
  const otro = T.textosConSuComando({ textos: ['x'], comandos: [{ palabras: ['y'] }] });
  assert.deepStrictEqual(otro, [{ texto: 'x', comando: null }], 'de un comando que no lo tiene no es suyo');
});

// 🔴 Falla con: no marcar como dudosa una lectura con una variable o un shell que lee su entrada como programa.
test('T12 TextoQueNadieVe_LaLecturaEsDudosa', () => {
  for (const cmd of ['$X notas.txt', 'bash -s < guion', "sed -i '' 's#a#b#' f.txt; $X"]) {
    const lectura = S.leerComando(cmd, { cwd: null });
    assert.strictEqual(T.analizar(cmd, lectura, T.textosConSuComando(lectura) || []).dudoso, true, cmd);
  }
  const cmd = "sed -i '' 's#a#b#' f.txt";
  const lectura = S.leerComando(cmd, { cwd: null });
  assert.strictEqual(T.analizar(cmd, lectura, []).dudoso, false);
});

// 🔴 Falla con: contar sólo los comandos del común y no el texto entero: el guion repetido en un comentario no es de
//    ningún comando.
test('T13 GuionRepetido_NoSeExime', () => {
  assert.deepStrictEqual(noCorren("sed -i '' 's#a#b#' f.txt # 's#a#b#'"), []);
  assert.deepStrictEqual(noCorren("sed -i '' 's#a#b#' f.txt; sed -i '' 's#a#b#' g.txt"), []);
});

// 🔴 Falla con: eximir con un heredoc, con el editor detrás de un envoltorio o con una función definida en el comando.
test('T14 HeredocEnvoltorioOFuncion_NingunoSeExime', () => {
  for (const cmd of [
    "sed -i '' 's#a#b#' f.txt <<< x",
    "env sed -i '' 's#a#b#' f.txt",
    "command sed -i '' 's#a#b#' f.txt",
    "function f { :; }; sed -i '' 's#a#b#' f.txt",
  ]) assert.deepStrictEqual(noCorren(cmd), [], cmd);
  // el editor que el común lee detrás de otro programa (`via` no es `directo`), aunque lo demás del comando no frene
  const cmd = "sed -i '' 's#a#b#' f.txt";
  const lectura = S.leerComando(cmd, { cwd: null });
  const detras = { ...lectura, comandos: lectura.comandos.map((k) => ({ ...k, via: 'xargs' })) };
  assert.deepStrictEqual(T.analizar(cmd, lectura, []).noCorren.map((g) => g.texto), ['s#a#b#']);
  assert.deepStrictEqual(T.analizar(cmd, detras, []).noCorren, []);
});

// 🔴 Falla con: sacar el programa del intérprete cuando el comando tiene algo que el corte no sabe leer.
test('T15 ForDeUnInterprete_ConAlgoRaro_SeLeeEntero', () => {
  const programa = 'python3 -c "import y; for x in y: pass"';
  assert.strictEqual(T.forDelShell(programa), false, 'el programa solo no es un for de la consola');
  assert.strictEqual(T.forDelShell(`${programa} # nota`), true, 'con un comentario');
  assert.strictEqual(T.forDelShell(`${programa}; echo $'a'`), true, "con un $'…'");
  assert.strictEqual(T.forDelShell(`${programa} \\\n && true`), true, 'con un renglón partido');
  assert.strictEqual(T.forDelShell("python3 - <<'PY'\nfor x in y: pass\nPY"), false, 'el heredoc de marca simple');
  assert.strictEqual(T.forDelShell("python3 - <<'P-Y'\nfor x in y: pass\nP-Y"), true, 'con una marca rara');
});

// 🔴 Falla con: tapar las comillas simples cuando el comando trae algo que puede volver a expandirlas, o tapar los
//    `<` y `>` de un echo cuya salida va a otro programa.
test('T16 LoQueSeTapa_YLoQueQuedaComoEsta', () => {
  assert.strictEqual(T.paraVerSiCorreTexto("echo '$(x)'"), "echo '  x '");
  for (const cmd of ["echo '$(x)' $'a'", "echo '$(x)' ${A}", "cat <<< '$(x)'", "echo '$(x)"]) {
    assert.strictEqual(T.paraVerSiCorreTexto(cmd), cmd, cmd);
  }
  for (const cmd of ['echo "a > b" | cat', '(echo "a > b")', 'eval echo "a > b"', 'echo "a > b" `x`', 'cat <<E\na > b\nE']) {
    assert.strictEqual(T.sinMayoresDeEcho(cmd), cmd, cmd);
  }
});

// 🔴 Falla con: dar las palabras de un sed que escribe, que tiene otro programa al lado o que el comando redirige.
test('T17 SedsQueSoloImprimen_SusPalabras', () => {
  const opciones = {
    tramos: (c) => c.split(/\s*(?:\||;|&&)\s*/),
    palabras: (t) => t.trim().split(/\s+/),
    editaEnSitio: (t) => /^g?sed\b/.test(t.trim()),
    anidados: 0,
  };
  assert.deepStrictEqual(T.palabrasDeSedsSinI("sed -n '1,5p' a.txt | head", opciones), ['sed', '-n', "'1,5p'", 'a.txt']);
  for (const cmd of ["sed -n '1,5p' a.txt > b.txt", "sed -n '1w x' a.txt", "sed -n '1,5p' a.txt | ./cat", "for f in a; do sed -n '1p' $f; done"]) {
    assert.strictEqual(T.palabrasDeSedsSinI(cmd, opciones), null, cmd);
  }
  assert.strictEqual(T.palabrasDeSedsSinI("sed -n '1,5p' a.txt", { ...opciones, anidados: 1 }), null, 'con algo anidado');
});

// 🔴 Falla con: que el freno de escrituras cargue con un lector incompleto y recién falle al decidir un comando.
test('T18 LectorIncompleto_ElFrenoNoCarga', () => {
  const words = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'bash-gate-words.js');
  const texts = path.join(ROOT, 'scripts', 'lib', 'shell-parse-texts.js');
  const probe = (quitar) => spawnSync(process.execPath, ['-e', [
    `const p = ${JSON.stringify(texts)};`,
    'const real = require(p);',
    `if (${JSON.stringify(quitar)}) { require.cache[p].exports = { ...real }; delete require.cache[p].exports[${JSON.stringify(quitar)}]; }`,
    `try { require(${JSON.stringify(words)}); console.log('cargó'); } catch (e) { console.log(e.message); }`,
  ].join('\n')], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  assert.match(probe('forDelShell').stdout, /no está entero: falta forDelShell \(reinstalá el arnés\)/);
  assert.match(probe('anotarFallas').stdout, /no está entero: falta anotarFallas \(reinstalá el arnés\)/);
  assert.match(probe('').stdout, /cargó/);
});
