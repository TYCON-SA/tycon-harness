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
  assert.ok(T.sinMayoresDeEcho('echo "a => b"').includes('a    b') || !T.sinMayoresDeEcho('echo "a => b"').includes('>'));
  assert.strictEqual(T.sinMayoresDeEcho('echo "a" > b'), 'echo "a" > b', 'la redirección de afuera queda');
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
