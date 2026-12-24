#!/usr/bin/env node
'use strict';
/**
 * bash-write-unresolved-path.test.js — el camino corto con una ruta de escritura armada con una variable.
 *
 * QUÉ CUIDA: que la puerta de la consola (`on-bash-write-gate.js`), con un camino corto con lista, juzgue la ruta REAL
 * cuando la variable se asigna en el mismo comando, y que cuando no la puede resolver frene diciendo «no pude resolver
 * la ruta», nunca «fuera de la lista» con un `<repo>/$D/x` que no es ningún archivo. Sin esto, un comando como
 * `D=<carpeta temporal>; mkdir -p $D && …; for f in …; do …; done; cat > $D/x` sale frenado como «fuera de la lista»:
 * un `for` en el comando deja todas sus variables sin leer.
 *
 * Y lo que no puede abrir: una variable armada a propósito (`..`, `$(…)`, dos asignaciones, comillas, la variable de un
 * bucle, una lista que nombra `$D/x`) nunca deja escribir fuera de la lista.
 *
 * stable-data: la firma del camino corto de prueba lleva la hora del momento (el portón la quiere reciente); ninguna
 * prueba compara con el reloj.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bash-write-unresolved-path.test.js
 */

const { test } = require('node:test');
const { sh } = require('../../../../scripts/tests/lib/shell-path.js');
const { contarEnHijo } = require('../../../../scripts/tests/lib/step-count.js');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));
const { expandirRuta } = require(path.join(SCRIPTS, 'lib', 'command-vars.js'));

const SID = 'sesion-ruta';
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));

/** Un repo con `src/a.js`, una carpeta temporal aparte y un camino corto firmado con la lista `src/a.js` (y `extra`). */
function corral(extra = []) {
  const raiz = tmp('ruta-var-');
  const repo = path.join(raiz, 'producto');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'x\n');
  const scratch = tmp('ruta-var-scratch-');
  const state = path.join(tmp('ruta-var-home-'), '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const ts = new Date().toISOString();
  fs.writeFileSync(path.join(state, 'adhoc', `${SID}.json`), JSON.stringify({
    reason: 'arreglo del combo de clientes', maxFiles: 5, files: [], declaredAt: ts, lastTouch: ts, firmadaEn: ts,
    datos: 'sin-cambio', allowedFiles: [path.join(repo, 'src', 'a.js'), ...extra.map((e) => path.join(repo, e))],
  }));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: SID })}\n`);
  const freno = (command) => {
    const r = bash.handle({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: SID, cwd: repo, tool_input: { command } },
      { stateDir: state, installedRoots: [] });
    return r && r.block ? r.block : '';
  };
  return { repo, scratch, state, freno };
}

const FUERA = /FUERA DE LA LISTA/;
const SIN_RESOLVER = /NO PUDE RESOLVER LA RUTA/;

// T1 VariableDelComando_SeJuzgaLaRutaReal
// 🔴 Falla con: un `for` en el comando que deja sin leer TODAS sus variables (la ruta queda `<repo>/$D/x`).
test('T1 VariableDelComando_SeJuzgaLaRutaReal — con un bucle en el comando también', () => {
  const { repo, scratch, freno } = corral();
  const pasan = [
    'D=src; cat > $D/a.js',
    'D="src"; cat > "$D/a.js"',
    sh`D=${scratch}; cat > $D/x.js`,
    // las formas de la lente de anoche: un bucle antes o después, y heredocs
    sh`D=${scratch}\ncat > $D/m7.pl <<'EOF'\ns/; \\[ "\\$\\(banco\\)" = no \\] && B=0//\nEOF\nfor m in m7 m8; do echo "== $m"; done`,
    sh`D=${scratch}; mkdir -p $D && S=${scratch}; for f in a b; do echo $S/$f; done\ncat > $D/COMO-SE-CORRIO.txt <<'EOF'\nx\nEOF`,
    // la segunda asignación manda
    sh`D=src; D=${scratch}; cat > $D/b.js`,
    // lo que el shell pone y no trae barras: la carpeta se sabe
    sh`cat > ${scratch}/salida-$$.txt`,
  ];
  for (const c of pasan) assert.equal(freno(c), '', c);
  const fuera = [
    'D=src; cat > $D/b.js',
    "D='src'; cat > \"$D/b.js\"",
    sh`D=${scratch}; D=src; cat > $D/b.js`,
    sh`D=${scratch}; cat > $D/x.md; D=src; cat > $D/b.js`,
    'D=src/../src; cat > $D/b.js',
    'D=../producto/src; cat > $D/b.js',
    'export D=src; cat > $D/b.js',
    sh`D=${scratch}; for f in a; do echo $f; done; D=src; cat > $D/b.js`,
  ];
  for (const c of fuera) {
    const b = freno(c);
    assert.match(b, FUERA, c);
    assert.ok(b.includes(`${path.join(repo, 'src', 'b.js')} no está en la lista`), `la ruta del mensaje es la real: ${c}\n${b}`);
  }
  assert.match(freno('cat > src/b-$$.js'), FUERA, 'con la carpeta sabida, el archivo igual está fuera de la lista');
});

// T2 VariableQueNoSeResuelve_FrenaDiciendoQueNoPudo
// 🔴 Falla con: decir «fuera de la lista» con `<repo>/$D/x`, o dejar pasar la ruta por su texto.
test('T2 VariableQueNoSeResuelve_FrenaDiciendoQueNoPudo — $(…), bucles, afuera, prefijo', () => {
  const { scratch, freno } = corral();
  const casos = [
    'D=$(echo src); cat > $D/a.js',
    'D=`echo src`; cat > $D/a.js',
    'cat > $NADIE_DEFINIDA/a.js',
    "D='$X'; cat > $D/a.js",
    // la variable del bucle, y lo que se asigna adentro, puede ser cualquier cosa después
    sh`D=${scratch}; for D in src; do :; done; cat > $D/b.js`,
    sh`D=${scratch}; time for D in src; do :; done; cat > $D/b.js`,
    sh`D=${scratch}; for x in a; do D=src; done; cat > $D/b.js`,
    sh`D=${scratch}; time for x in a; do D=src; done; cat > $D/b.js`,
    sh`D=${scratch}; for ((i=0;i<1;i++)); do D=src; done; cat > $D/b.js`,
    // (una lista escrita entera se lee: T27)
    sh`D=${scratch}; for f in $(echo ../producto/src/b.js); do echo 1 > ${scratch}/$f; done`,
    // una reasignación más adelante en el mismo cuerpo vale desde la segunda vuelta
    sh`D=${scratch}; for i in 1 2; do cp src/a.js $D/b.js; D=src; done`,
    sh`D=${scratch}; while true; do cp src/a.js $D/b.js; D=src; done`,
    // `$$` al lado de una variable que no se sabe no la esconde
    'D=$(echo src); cat > $D/b$$.js',
    // puede no haber pasado, o corre en otro lado
    sh`D=${scratch}; true && D=src; cat > $D/b.js`,
    sh`D=${scratch}; (D=src; cat > $D/b.js)`,
    sh`D=${scratch}; eval D=src; cat > $D/b.js`,
    sh`D=${scratch}; read D <<< src; cat > $D/b.js`,
    'D=src cat > $D/a.js',
    // una carpeta fija con una variable que no se sabe: la variable puede traer `..`
    sh`cat > ${scratch}/$F_DE_AFUERA`,
  ];
  for (const c of casos) {
    const b = freno(c);
    assert.match(b, SIN_RESOLVER, c);
    assert.doesNotMatch(b, FUERA, c);
  }
  assert.match(freno('D=$(echo src); cat > $D/a.js'), /«\$D\/a\.js» y no pude saber qué vale \$D/, 'nombra la ruta y la variable');
});

// T3 ListaQueNombraElTexto_NoAbre
// 🔴 Falla con: juzgar la ruta sin resolver por su texto: una lista con `$D/x.js` dejaría escribir cualquier archivo.
test('T3 ListaQueNombraElTexto_NoAbre — ni el papeleo por su texto', () => {
  const { state, freno } = corral(['$D/x.js']);
  assert.match(freno('D=$(echo src); cat > $D/x.js'), SIN_RESOLVER);
  assert.match(freno('cat > .advisors/pipeline-runs/x-1/step-05b-probes/$D/COMO-SE-CORRIO.txt'), SIN_RESOLVER);
  // el freno que el portón no dio queda en el registro, como los demás
  const log = fs.readFileSync(path.join(state, 'gates.log'), 'utf8');
  assert.match(log, /"kind":"adhoc-path-unresolved"/);
});

// T3b SinBarras_SoloLoQueElShellPone
// 🔴 Falla con: dejar pasar cualquier variable desconocida, o una mezcla de `$$` con una que puede traer `..`.
test('T3b SinBarras_SoloLoQueElShellPone — $$, $! y $? pasan; $RANDOM u otra variable, no', () => {
  const { scratch, freno } = corral();
  for (const c of [sh`cat > ${scratch}/x-$$.txt`, sh`cat > ${scratch}/x-$!.txt`, sh`cat > ${scratch}/x-$$-$?.txt`]) {
    assert.equal(freno(c), '', c);
  }
  // con `unset RANDOM`, `$RANDOM` es una variable común y puede traer `..`
  for (const c of [sh`cat > ${scratch}/x-$$-$OTRA_DE_AFUERA.txt`, sh`cat > ${scratch}/$ID_DE_AFUERA`, sh`cat > ${scratch}/x-$RANDOM.txt`,
    sh`unset RANDOM; RANDOM=../producto/src; cat > ${scratch}/$RANDOM/b.js`]) {
    assert.match(freno(c), SIN_RESOLVER, c);
  }
});

// T4 Lector_LaVariableDelForNoBorraLasDemas
// 🔴 Falla con: un `for` que deja todo en «no sé», o que deja su variable con el valor de antes.
test('T4 Lector_LaVariableDelForNoBorraLasDemas', () => {
  const cmd = 'D=/x; for f in a b; do echo $f; done; cat > $D/y; cat > $D/$f';
  assert.deepEqual(expandirRuta(cmd, '$D/y', { env: {} }), { valor: '/x/y', sinResolver: [] });
  assert.deepEqual(expandirRuta(cmd, '$D/$f', { env: {} }).sinResolver, ['f']);
  // la variable del bucle tapa una asignación de antes con el mismo nombre
  assert.deepEqual(expandirRuta('f=/ok; for f in a; do :; done; cat > $f/z', '$f/z', { env: {} }).sinResolver, ['f']);
  // `for` como palabra suelta (no es un bucle) marca de más, nunca de menos
  assert.deepEqual(expandirRuta('D=/x; echo wait for D; cat > $D/y', '$D/y', { env: {} }).sinResolver, ['D']);
  // un `for` sin nombre detrás, o `for ((…))`, no se lee
  for (const c of ['D=/x; for ((i=0;i<2;i++)); do :; done; cat > $D/y', 'D=/x; for\nD in a; do :; done; cat > $D/y']) {
    assert.deepEqual(expandirRuta(c, '$D/y', { env: {} }).sinResolver, ['D'], c);
  }
});

// T5 CopiaDentroDeUnBloque_SeVe
// Una copia, un movimiento o un `sed -i` dentro de un bucle, de un `if` o de un paréntesis escribe igual que suelto.
// 🔴 Falla con: buscar el comando sólo al principio del tramo, donde está la palabra del bloque (`do cp …`).
test('T5 CopiaDentroDeUnBloque_SeVe — for, if, while, until, paréntesis y llaves', () => {
  const { freno } = corral();
  const casos = [
    'for f in x; do cp src/a.js src/b.js; done',
    'if true; then cp src/a.js src/b.js; fi',
    'if true; then :; else cp src/a.js src/b.js; fi',
    'if false; then :; elif true; then cp src/a.js src/b.js; fi',
    '! cp src/a.js src/b.js',
    "if true; then sed -i '' 's/a/b/' src/b.js; fi",
    'if cp src/a.js src/b.js; then :; fi',
    'while false; do mv src/a.js src/b.js; done',
    'until true; do cp src/a.js src/b.js; done',
    '(cp src/a.js src/b.js)',
    'true && { cp src/a.js src/b.js; }',
    'time cp src/a.js src/b.js',
    "for f in x; do sed -i '' 's/a/b/' src/b.js; done",
    'for f in x\ndo\n  cp src/a.js src/b.js\ndone',
  ];
  for (const c of casos) assert.match(freno(c), FUERA, c);
  assert.equal(freno('for f in x; do cp src/b.js src/a.js; done'), '', 'el destino de la lista pasa');
});

// T6 LoQueEncontroElPase_Frena
// Las formas que el pase adversarial confirmó escribiendo fuera de la lista.
// 🔴 Falla con: un `${…}` con operador contado como «sin barras», un bucle que empieza en el `do` (la condición de un
// `while` vuelve a correr), un `done` falso después de `\`+salto de línea, o una asignación en la condición sin leer.
test('T6 LoQueEncontroElPase_Frena — operadores, condición del while, done falso, asignación en la condición', () => {
  const { scratch, freno } = corral();
  const casos = [
    // el `${…}` del shell va en un texto entre comillas simples, para que JavaScript no lo interpole
    sh`cat > ${scratch}/` + '${RANDOM:+..}/producto/src/b.js',
    sh`cat > ${scratch}/` + '${LINENO:+..}/producto/src/b.js',
    sh`cat > ${scratch}/` + '${RANDOM/#*/..}/producto/src/b.js',
    sh`X=../producto/src; D=X; cat > ${scratch}/` + '${!D}/b.js',
    sh`D=${scratch}; while cp src/a.js $D/b.js; do D=src; done`,
    sh`D=${scratch}; until ! cp src/a.js $D/b.js; do D=src; done`,
    sh`D=${scratch}; while cp src/a.js $D/b.js && D=src; do :; done`,
    sh`D=${scratch}; for i in 1 2; do cp src/a.js $D/b.js; echo y\\\ndone; D=src; done`,
    sh`D=${scratch}; while D=src; false; do :; done; cp src/a.js $D/b.js`,
    sh`D=${scratch}; if D=src; then :; fi; cat > $D/b.js`,
    // un bucle adentro de otro, y `!` delante de una asignación (que queda puesta igual)
    sh`D=${scratch}; while true; do for i in 1; do cp src/a.js $D/b.js; done; D=src; done`,
    sh`D=${scratch}; ! D=src; cat > $D/b.js`,
  ];
  for (const c of casos) assert.notEqual(freno(c), '', c);
  // y lo de todos los días sigue pasando
  assert.equal(freno(sh`D=${scratch}; cat > $D/x.md; for i in a b; do echo $i; done`), '');
});

// T7 LoQueEncontroLaSegundaPasada_Frena
// Las formas que la segunda pasada del pase adversarial confirmó escribiendo fuera de la lista (casi todas ya pasaban
// en main): la palabra del bloque pegada al paréntesis, el `)` pegado al archivo, un `&` solo, `sed -i` sobre una
// variable y una `\`+salto de línea en medio de una asignación.
// 🔴 Falla con: buscar el comando sólo después de `do ` con espacio, cortar sólo en `&&`, o leer `D\<salto>=src` como otra cosa.
test('T7 LoQueEncontroLaSegundaPasada_Frena — do(, (sed …), &, sed -i $f, \\+salto en la asignación', () => {
  const { scratch, freno } = corral();
  const casos = [
    'for f in x; do(mv src/a.js src/b.js); done',
    'if true;then(cp src/a.js src/b.js);fi',
    'if true; else(cp src/a.js src/b.js); fi',
    "(sed -i '' s/a/b/ src/b.js)",
    "true && (sed -i '' s/a/b/ src/b.js)",
    'echo hi & mv src/a.js src/b.js',
    "echo hi & sed -i '' s/a/b/ src/b.js",
    "for f in src/b.js; do sed -i '' 's/x/y/' $f; done",
    "f=src/b.js; sed -i '' s/x/y/ $f",
    sh`D=${scratch}; echo a; D\\\n=src; cat > $D/b.js`,
    sh`D=${scratch}; export D\\\n=src; cat > $D/b.js`,
    "echo hi |& sed -i '' s/a/b/ src/b.js",
    // `$$` al lado de una variable resuelta: el portón vería el texto (que acá parece papeleo), no la ruta real
    'D=../../../../src; cat > .advisors/pipeline-runs/x-1/step-05b-probes/$D/b$$.js',
  ];
  for (const c of casos) assert.notEqual(freno(c), '', c);
  // lo de todos los días sigue pasando: una redirección con `&` no corta, y lo que va en segundo plano se juzga igual
  assert.equal(freno(sh`ls 2>&1 > ${scratch}/salida.txt`), '');
  assert.equal(freno(sh`sleep 1 & cp src/a.js ${scratch}/copia.txt`), '');
  assert.equal(freno("(sed -i '' s/a/b/ src/a.js)"), '', 'el archivo de la lista, entre paréntesis, pasa');
});

// T8 LoQueEncontroLaTerceraPasada_Frena
// Lo que la tercera pasada encontró abierto por este cambio (main lo frenaba): una barra escapada antes de un salto de
// línea, un `trap … DEBUG`, un `\&` dentro de un sed, y la palabra de un bucle adentro de un `$(…)` de la condición.
// 🔴 Falla con: tomar `\\`+salto como continuación, no contar `trap` como algo que asigna, cortar en un `\&`, o arrancar
// el bucle de afuera en el `for` de un `$(…)`.
test('T8 LoQueEncontroLaTerceraPasada_Frena — \\\\+salto, trap, \\&, bucle en $(…)', () => {
  const { scratch, freno } = corral();
  const casos = [
    sh`D=${scratch}; echo \\\\\n D=src; cat > $D/b.js`,
    sh`D=${scratch}; for i in 1 2; do cat > $D/b.js; echo \\\\\n  D=src; done`,
    sh`D=${scratch}; trap 'D=src' DEBUG; for i in 1; do :; done; cat > $D/b.js`,
    'sed -i s/foo/x\\&y/ src/b.js',
    'perl -pi -e s/foo/x\\&y/ src/b.js',
    sh`D=${scratch}; while true && cp src/a.js $D/b.js && x=$(for i in 1; do :; done); do D=src; done`,
  ];
  for (const c of casos) assert.notEqual(freno(c), '', c);
});

// T9 CdQueElFrenoNoSigue_FrenaLoRelativo
// Un `cd` adentro de un paréntesis o de un bucle cambia la carpeta de lo que se escribe después, y el freno sólo sigue
// el `cd` del principio del comando: lo relativo frena diciendo que no se sabe la carpeta.
// 🔴 Falla con: resolver `src/a.js` contra la carpeta de la sesión cuando un `cd` de adentro la cambió.
test('T9 CdQueElFrenoNoSigue_FrenaLoRelativo — cd en un paréntesis o en un bucle', () => {
  const { scratch, freno } = corral();
  for (const c of ['(cd docs && cp src/a.js src/a.js)', '( cd .. && cp src/a.js src/a.js )', 'D=src; for i in 1; do cd /; cp src/a.js $D/a.js; done',
    '(cd docs; cp src/a.js src/a.js) && echo ok', 'pushd docs; cp src/a.js src/a.js; popd']) {
    assert.match(freno(c), SIN_RESOLVER, c);
  }
  // el `cd` del principio se sigue como siempre, y una ruta entera no depende de la carpeta
  assert.match(freno('cd docs && cp src/a.js src/a.js'), FUERA);
  assert.equal(freno('cp src/a.js src/a.js'), '');
  assert.equal(freno(sh`(cd docs && cp src/a.js ${scratch}/copia.js)`), '');
});

// T11 CarpetaDeMktemp_SeSabeDondeQueda
// 🔴 Falla con: tomar `$(mktemp …)` como «no sé»: una escritura a una carpeta temporal del laboratorio salía frenada
// como fuera de la lista (medido en la revisión de precisión). Lo que la deja caer en el repo sigue frenando.
test('T11 CarpetaDeMktemp_SeSabeDondeQueda — la carpeta temporal pasa; un molde relativo, un TMPDIR del comando o un .. al repo, no', () => {
  const { repo, freno } = corral();
  const pasan = [
    'T=$(mktemp -d /tmp/probe.XXXXXX); echo x > $T/probe.js',
    'P="$(mktemp -d /tmp/probe.XXXXXX)"; cat > $P/probe.js <<\'EOF\'\nx\nEOF',
    'T=$(mktemp -d); echo x > $T/a.js',
    'T=$(mktemp -d -t lab); echo x > $T/a.js',
  ];
  for (const c of pasan) assert.equal(freno(c), '', c);
  // un molde relativo cae en la carpeta del comando (el repo): fuera de la lista
  assert.match(freno('T=$(mktemp -d lab.XXXX); echo x > $T/a.js'), FUERA);
  // con `..` la cuenta de carpetas es la del molde: vuelve al repo
  // (en Windows, desde `/tmp` se llega por la forma del bash de Git: `C:\\x` es `/c/x`)
  const enBash = path.join(repo, 'src', 'b.js').replace(/^([A-Za-z]):/, (_, u) => `/${u.toLowerCase()}`).replace(/\\/g, '/');
  const subir = path.posix.relative('/tmp/x.XXXX', enBash);
  assert.match(freno(`T=$(mktemp -d /tmp/x.XXXX); echo x > $T/${subir}`), FUERA);
  // un TMPDIR del mismo comando, una forma que no se lee o un mktemp con otro comando adentro: no se sabe
  // y un PATH del mismo comando, que puede hacer de `mktemp` otro programa (hallazgo del pase adversarial)
  for (const c of ['TMPDIR=src; T=$(mktemp -d); echo x > $T/a.js', 'T=$(mktemp --tmpdir=src x); echo x > $T/a.js',
    'PATH=/tmp/ev:$PATH; T=$(mktemp -d /tmp/x.XXXX); echo x > $T/a.js',
    'T=$(mktemp -d /tmp/a.XX; echo src); echo x > $T/a.js', "T='$(mktemp -d)'; echo x > $T/a.js"]) {
    assert.match(freno(c), SIN_RESOLVER, c);
  }
  assert.deepStrictEqual(expandirRuta('T=$(mktemp -d /tmp/p.XXXX); cat > $T/x', '$T/x'), { valor: '/tmp/p.XXXX/x', sinResolver: [], temporal: true });
  // y a través de otra asignación
  assert.equal(expandirRuta('T=$(mktemp -d /tmp/p.XXXX); U=$T/sub; cat > $U/x', '$U/x').temporal, true);
  assert.equal(expandirRuta('D=/tmp/fija; cat > $D/x', '$D/x').temporal, undefined);
  // un TMPDIR relativo en el ambiente: mktemp lo usa relativo, no `/tmp`
  assert.deepStrictEqual(expandirRuta('T=$(mktemp -d); cat > $T/x', '$T/x', { env: { TMPDIR: 'src' } }).sinResolver, ['T']);
});

// T11b MktempInWindows_AbsoluteTmpdir
// 🔴 Falla con: en Windows el TMPDIR es `C:\\…` o `C:/…`, y el freno lo tomaba por relativo: `T=$(mktemp -d)` era «no sé», y
// escribir en la carpeta temporal frenaba. En Mac y Linux `C:/…` sí es una carpeta relativa.
test('T11b MktempInWindows_AbsoluteTmpdir — un TMPDIR con unidad es absoluto sólo en Windows', () => {
  const v = (cmd, TMPDIR) => expandirRuta(cmd, '$T/x', { env: { TMPDIR } });
  const plataforma = Object.getOwnPropertyDescriptor(process, 'platform');
  const en = (value, fn) => { Object.defineProperty(process, 'platform', { ...plataforma, value }); try { return fn(); } finally { Object.defineProperty(process, 'platform', plataforma); } };
  en('win32', () => {
    for (const t of ['C:\\Temp', 'C:/Temp', 'C:/Temp/', 'C:\\Temp\\']) {
      assert.deepStrictEqual(v('T=$(mktemp -d); cat > $T/x', t), { valor: 'C:/Temp/tmp.XXXXXXXXXX/x', sinResolver: [], temporal: true }, t);
      assert.equal(v('T=$(mktemp -d -t lab); cat > $T/x', t).valor, 'C:/Temp/lab.XXXXXXXX/x', t);
    }
    assert.equal(v('T=$(mktemp -d -p C:/otra); cat > $T/x', '').valor, 'C:/otra/tmp.XXXXXXXXXX/x');
    // sin la barra es relativa a la carpeta de esa unidad, y una sin unidad a la del comando: no se sabe
    for (const t of ['C:Temp', 'src', '..\\src']) assert.deepStrictEqual(v('T=$(mktemp -d); cat > $T/x', t).sinResolver, ['T'], t);
  });
  en('linux', () => {
    for (const t of ['C:\\Temp', 'C:/Temp']) assert.deepStrictEqual(v('T=$(mktemp -d); cat > $T/x', t).sinResolver, ['T'], t);
  });
});

// T12 EscapesEnElValor_ComoLosQuitaBash
// 🔴 Falla con (A214): el valor guardaba los escapes (`ca\rpeta`), y bash escribe en `carpeta`.
test('T27 BucleConListaEscrita_DecideComoSinBucle — cada vuelta se juzga como el mismo comando con su valor', () => {
  const { repo, scratch, state, freno } = corral();
  const casos = [
    // [cuerpo, valores, pasa]
    [sh`echo x > ${scratch}/$f.log`, ['a', 'b'], true],
    [sh`echo x > "${scratch}/$f.log"`, ['a', 'b'], true],
    [sh`cp src/a.js ${scratch}/${'${f}'}.js`, ['a', 'b'], true],
    ['echo x > src/$f', ['a.js'], true],
    ['echo x > src/$f', ['b.js'], false],
    // un solo valor fuera de la lista frena, esté primero o último
    ['echo x > src/$f', ['a.js', 'b.js'], false],
    ['echo x > src/$f', ['b.js', 'a.js'], false],
    ['echo x > $f', [`${scratch}/a`, 'src/b.js'], false],
    ['echo x | tee $f', [`${scratch}/a`, 'src/b.js'], false],
    ['sed -i "" s/a/b/ $f', ['src/a.js', 'src/b.js'], false],
    [sh`echo x > ${scratch}/$f`, ['a', `..${'/..'.repeat(20)}${repo}/src/b.js`], false],
    ['echo x > $f', ['README.md', 'docs/x.md'], false],
    ['echo x > $f', [`${scratch}/a`, path.join(state, 'gates.log')], false],
    ['echo x > specs/stories/$f', ['story-9-9.md'], false],
    ['echo x > .git/$f', ['config'], false],
  ];
  for (const [cuerpo, valores, pasa] of casos) {
    const bucle = `for f in ${valores.join(' ')}; do ${cuerpo}; done`;
    assert.equal(freno(bucle) === '', pasa, `${bucle}\n${freno(bucle)}`);
    // lo mismo que escrito a mano, y que con la variable puesta antes: si una vuelta frena, frena el bucle
    const aMano = valores.every((v) => freno(cuerpo.replace(/\$\{f\}|\$f/g, () => v)) === '');
    const conVariable = valores.every((v) => freno(`f=${v}; ${cuerpo}`) === '');
    assert.equal(aMano, pasa, `a mano: ${bucle}`);
    assert.equal(conVariable, pasa, `con la variable puesta: ${bucle}`);
  }
  // con dos bucles, una ruta por combinación; dos listas para el mismo destino se juzgan las dos
  assert.equal(freno(sh`for d in x y; do for f in a b; do echo x > ${scratch}/$d-$f; done; done`), '');
  assert.match(freno(sh`for d in ${scratch} src; do for f in a.js b.js; do echo x > $d/$f; done; done`), FUERA);
  assert.match(freno(sh`for f in ${scratch}/a; do echo x > $f; done; for f in src/b.js; do echo x > $f; done`), FUERA);
  assert.equal(freno(sh`for f in a b${'\n'}do${'\n'}echo x > ${scratch}/$f${'\n'}done`), '');
});

test('T28 BucleQueNoSeLeeEntero_SigueSinResolver — decide como sin la lista', () => {
  const { scratch, freno } = corral();
  const casos = [
    // un valor que no se sabe en la lista
    sh`for f in ${scratch}/a $X; do echo x > $f; done`,
    sh`for f in ${scratch}/a "b"; do echo x > $f; done`,
    sh`for f in ${scratch}/*; do echo x > $f; done`,
    sh`for f in ${scratch}/{a,b}; do echo x > $f; done`,
    sh`for f in ${scratch}/a -b; do echo x > $f; done`,
    sh`for f in $(ls ${scratch}); do echo x > ${scratch}/$f; done`,
    'for f; do echo x > $f; done',
    // después del bucle, y el mismo destino adentro y afuera
    sh`for f in ${scratch}/a; do :; done; echo x > $f`,
    sh`for f in ${scratch}/a; do echo x > $f; done; echo x > $f`,
    // la variable cambia adentro del cuerpo, antes o después
    sh`for f in ${scratch}/a; do f=src/b.js; echo x > $f; done`,
    sh`for f in ${scratch}/a; do echo x > $f; f=src/b.js; done`,
    sh`for f in ${scratch}/a; do echo src/b.js | read f; echo x > $f; done`,
    sh`for f in ${scratch}/a; do print -v f src/b.js; echo x > $f; done`,
    sh`for f in ${scratch}/a; do print -vf src/b.js; echo x > $f; done`,
    sh`for f in ${scratch}/a; do wait -p f; echo x > $f; done`,
    sh`for f in ${scratch}/a; do exec {f}> ${scratch}/x; echo x > $f; done`,
    sh`for f in ${scratch}/a; do for g f in x src/b.js; do echo x > $f; done; done`,
    // un guion cargado con `.` puede cambiarla
    sh`for f in ${scratch}/a; do . ./x.sh; echo x > $f; done`,
    sh`for f in ${scratch}/a; do . <(cat ./x.sh); echo x > $f; done`,
    sh`for f in ${scratch}/a; do '.' ./x.sh && echo x > $f; done`,
    // las que mantiene el shell
    sh`for PWD in ${scratch}; do cd src; echo x > $PWD/b.js; done`,
    sh`for _ in ${scratch}/a; do : src/b.js; echo x > $_; done`,
    sh`for argv in ${scratch}/a; do set -- src/b.js; echo x > $argv; done`,
    sh`for f in ${scratch}/a; do zstat -Hf src; echo x > $f; done`,
    // el valor no llega entero a la ruta
    sh`for f in ${scratch}/a; do echo x > $f[1,3]; done`,
    sh`for f in ${scratch}/a; do echo x > $f:h; done`,
    sh`IFS=/; for f in ${scratch}/a; do echo x | tee $f; done`,
    // texto que parece un bucle
    'f=src/b.js; echo ${X:-;for f in /tmp/a; do :} > $f; echo ${X:-; done}',
    // más rutas que el tope
    sh`for f in ${Array.from({ length: 17 }, (_, i) => `v${i}`).join(' ')}; do echo x > ${scratch}/$f; done`,
    sh`for f in ${Array.from({ length: 9 }, (_, i) => `v${i}`).join(' ')}; do echo x > ${scratch}/$f; echo x > ${scratch}/$f.txt; done`,
  ];
  for (const c of casos) assert.match(freno(c), SIN_RESOLVER, c);
  // el `.` de un `find` es una carpeta, no un guion
  assert.equal(freno(sh`for f in a b; do find . -name $f > ${scratch}/$f; done`), '');
  assert.equal(freno(sh`for f in ${Array.from({ length: 16 }, (_, i) => `v${i}`).join(' ')}; do echo x > ${scratch}/$f; done`), '');
});

test('T29 SinListaDeArchivos_DecideComoSiempre — sin carril o con un carril sin lista, un bucle no frena de más', () => {
  const comandos = (scratch) => [
    'for f in a.js b.js; do echo x > src/$f; done',
    'for f in a.js b.js; do sed -i "" s/a/b/ src/$f; done',
    sh`for f in ${scratch}/a src/b.js; do echo x > $f; done`,
    'for f in story-9-9.md; do echo x > specs/stories/$f; done',
  ];
  for (const carril of ['sin lista', 'sin carril']) {
    const { scratch, state, freno } = corral();
    const archivo = path.join(state, 'adhoc', `${SID}.json`);
    if (carril === 'sin carril') fs.rmSync(archivo);
    else {
      const { allowedFiles, ...resto } = JSON.parse(fs.readFileSync(archivo, 'utf8'));
      assert.ok(allowedFiles.length);
      fs.writeFileSync(archivo, JSON.stringify(resto));
    }
    for (const c of comandos(scratch)) assert.equal(freno(c), '', `${carril}: ${c}`);
  }
});

test('T30 MoldeDeMktempConVariables_SeSabeDondeQueda — la carpeta temporal pasa; una adentro del repo, no', () => {
  const { repo, scratch, state, freno } = corral();
  const pasan = [
    sh`B=${scratch}; T=$(mktemp -d "$B/x.XXXX"); echo x > $T/f.js`,
    sh`B=${scratch}; T=$(mktemp -d $B/x.XXXX); echo x > "$T/f.js"`,
    sh`B=${scratch}; T=$(mktemp -d "${'${B}'}/x.XXXX"); for f in a.js b.js; do echo x > $T/$f; done`,
  ];
  for (const c of pasan) assert.equal(freno(c), '', c);
  // un archivo de una carpeta temporal no gasta el cupo del carril, tampoco en un bucle
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(state, 'adhoc', `${SID}.json`), 'utf8')).files, []);
  const frenan = [
    'B=src; T=$(mktemp -d "$B/x.XXXX"); echo x > $T/f.js',
    sh`for b in ${scratch} src; do T=$(mktemp -d $b/x.XXXX); echo x > $T/f.js; done`,
    sh`B=${scratch}; T=$(mktemp -d "$B/x.XXXX"); echo x > $T${'/..'.repeat(20)}${repo}/src/b.js`,
    'T=$(mktemp -d "$NADIE_DEFINIDA/x.XXXX"); echo x > $T/f.js',
    sh`B="${scratch} src"; T=$(mktemp -d $B/x.XXXX); echo x > $T/f.js`,
  ];
  for (const c of frenan) assert.notEqual(freno(c), '', c);
});

test('T31 BucleTrasUnCdQueNoSeSigue_SoloLoRelativoFrena', () => {
  const { scratch, freno } = corral();
  assert.equal(freno(sh`pushd src; for f in a b; do echo x > ${scratch}/$f; done`), '');
  assert.notEqual(freno('pushd src; for f in a.js; do echo x > $f; done'), '');
  assert.notEqual(freno(sh`pushd src; for f in ${scratch}/a b.js; do echo x > $f; done`), '');
});

test('T33 BucleConLoQueCuidaOtroControl_FrenaComoElSuelto — aunque la lista del carril lo nombre', () => {
  const { repo, scratch, state, freno } = corral(['src/legacy/x.js', '.tycon/control-changes.jsonl']);
  fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'),
    'deprecated:\n  edit: block\n  paths:\n    - path: "src/legacy/**"\n      level: frozen\n      reason: "reemplazado"\n');
  fs.mkdirSync(path.join(repo, 'src', 'legacy'));
  fs.writeFileSync(path.join(repo, 'src', 'legacy', 'x.js'), 'x\n');
  execFileSync('git', ['-C', repo, 'add', '-A']);
  execFileSync('git', ['-C', repo, '-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'base']);
  require(path.join(SCRIPTS, 'lib', 'config-source.js')).limpiarCache();
  for (const ruta of [sh`${repo}/src/legacy/x.js`, 'src/legacy/x.js', sh`${repo}/.tycon/control-changes.jsonl`]) {
    const suelto = freno(`echo x > ${ruta}`);
    assert.notEqual(suelto, '', ruta);
    for (const valores of [ruta, sh`${scratch}/a ${ruta}`, sh`${ruta} ${scratch}/a`]) {
      const enBucle = freno(`for f in ${valores}; do echo x > $f; done`);
      assert.equal(enBucle.split('\n')[0], suelto.split('\n')[0], valores);
    }
  }
  // lo que pasa, pasa una vez: el archivo de la lista suma uno al cupo, como suelto
  assert.equal(freno('for f in a.js; do echo x > src/$f; done'), '');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(state, 'adhoc', `${SID}.json`), 'utf8')).files, [path.join(repo, 'src', 'a.js')]);
});

test('T34 CarrilesMezclados_DecidenComoSiempre — con uno sin lista, la lista del bucle no se lee', () => {
  const comando = 'for f in a b; do echo x > $f.txt; done';
  assert.deepEqual(expandirRuta(comando, '$f.txt', { porVuelta: true }).alternativas, ['b.txt']);
  // un bucle sin su `done` no da valores
  assert.deepEqual(expandirRuta('for f in a b; do echo x > $f.txt', '$f.txt', { porVuelta: true }).sinResolver, ['f']);
  // una carpeta temporal que pudo no crearse no cuenta como temporal
  const r = expandirRuta('B=/tmp; true && T=$(mktemp -d "$B/x.XXXX") && :; echo x > ${T}/a.js', '${T}/a.js', { alternativas: true, porVuelta: true });
  assert.deepEqual([r.alternativas, r.temporal], [['/a.js'], undefined]);
});

test('T35 SesionCoordinadora_DecideComoSiempre — el click del dueño es a su comando entero', () => {
  const { scratch, state, freno } = corral();
  const comando = sh`for f in ${scratch}/a; do echo x > $f; done`;
  assert.equal(freno(comando), '');
  const designar = (sesion) => fs.appendFileSync(path.join(state, 'signatures.jsonl'),
    `${JSON.stringify({ event: 'designation', designation: { name: 'relay-designation', status: 'ok', sesion, rol: 'coordinadora', cita: 'vos coordinás', ts: new Date().toISOString() } })}\n`);
  designar('otra-sesion');
  assert.equal(freno(comando), '', 'con otra coordinadora, igual');
  designar(SID);
  assert.match(freno(comando), SIN_RESOLVER);
});

test('T32 RutasDeUnBucle_LasMismasQueEscribeElShell — bash y zsh', () => {
  const comandos = [
    ['for f in a b; do echo x > $f.log; done', '$f.log'],
    ['for f in a b; do for g in 1 2; do echo x > "$f-$g"; done; done', '$f-$g'],
    ['time for f in a b\ndo echo x > $f\ndone', '$f'],
    ['D=sub; mkdir $D; for f in a b a; do echo x > $D/${f}.txt; done', '$D/${f}.txt'],
    ['for f in a b; do echo x > $f; done; for f in c; do echo x > $f; done', '$f'],
  ];
  for (const shell of ['bash', 'zsh']) {
    if (spawnSync(shell, ['-c', 'true']).status !== 0) continue;
    for (const [comando, destino] of comandos) {
      const dir = tmp('ruta-var-shell-');
      const r = spawnSync(shell, ['-c', comando], { cwd: dir, encoding: 'utf8' });
      assert.equal(r.status, 0, `${shell}: ${comando}\n${r.stderr}`);
      const escritas = fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(dir, f)).isFile());
      const e = expandirRuta(comando, destino, { alternativas: true, porVuelta: true });
      assert.deepEqual([e.valor, ...(e.alternativas || [])].map((x) => path.normalize(x)).sort(), escritas.sort(), `${shell}: ${comando}`);
      // sin la opción, la respuesta es la de siempre: no se sabe
      assert.notDeepEqual(expandirRuta(comando, destino, { alternativas: true }).sinResolver, [], comando);
    }
  }
});

test('T12 EscapesEnElValor_ComoLosQuitaBash — fuera de comillas se quitan, entre comillas dobles casi nunca', () => {
  const v = (cmd, raw = '$F/x.txt') => expandirRuta(cmd, raw, { env: {} });
  assert.deepEqual(v('F=/tmp/ca\\rpeta; echo x > $F/x.txt'), { valor: '/tmp/carpeta/x.txt', sinResolver: [] });
  assert.ok(v('F=/tmp/una\\ carpeta; echo x > $F/x.txt').sinResolver.length, 'un blanco escapado no lo lee la asignación: «no sé»');
  assert.deepEqual(v('F="/tmp/ca\\rpeta"; echo x > $F/x.txt'), { valor: '/tmp/ca\\rpeta/x.txt', sinResolver: [] }, 'entre comillas dobles `\\r` queda');
  assert.deepEqual(v('F="/tmp/a\\\\b"; echo x > $F/x.txt'), { valor: '/tmp/a\\b/x.txt', sinResolver: [] }, 'entre comillas dobles `\\\\` es una');
  assert.deepEqual(v("F=/tmp/'ca\\r'peta; echo x > $F/x.txt"), { valor: '/tmp/ca\\rpeta/x.txt', sinResolver: [] }, 'un tramo entre comillas simples es literal');
  assert.ok(v('F=/tmp/\\$HOME; echo x > $F/x.txt').sinResolver.length, 'un `$` escapado es literal: no se sabe representar, «no sé»');
  // de la revisión de Fable: lo que bash lee distinto y quitar comillas no alcanza
  assert.deepEqual(v("F='/tmp/est''ado'; echo x > $F/x.txt"), { valor: '/tmp/estado/x.txt', sinResolver: [] }, 'comillas simples con comillas adentro');
  // una cadena `$'…'` se decodifica como en bash, con el decodificador del lector compartido
  assert.deepEqual(v("F=$'/tmp/estado'; echo x > $F/x.txt"), { valor: '/tmp/estado/x.txt', sinResolver: [] }, 'una cadena $\'…\'');
  assert.deepEqual(v("F=/tmp/est$'\\141'do; echo x > $F/x.txt"), { valor: '/tmp/estado/x.txt', sinResolver: [] }, 'una cadena $\'…\' pegada, con un escape octal');
  for (const c of ['F=$"/tmp/estado"; echo x > $F/x.txt',
    "x=esta; xdo=/tmp/q; F=/tmp/$x''do; echo x > $F/x.txt", 'x=esta; xdo=/tmp/q; F=/tmp/"$x"do; echo x > $F/x.txt', 'x=esta; xdo=/tmp/q; F=/tmp/$x\\do; echo x > $F/x.txt']) {
    assert.ok(v(c).sinResolver.length, `«no sé»: ${c}`);
  }
  for (const c of ['x=a/b; F=/tmp/$\\x/../estado; echo x > $F/x.txt', 'x=a/b; F=/tmp/$\\{x}/../estado; echo x > $F/x.txt']) {
    assert.ok(v(c).sinResolver.length, `un \`$\` escapado es literal: «no sé»: ${c}`);
  }
  for (const c of ["x=/tmp/q; F=${x''}; echo x > $F/x.txt", 'x=/tmp/q; F=${x\\do}; echo x > $F/x.txt', "x=/tmp/q; F=${'x'}; echo x > $F/x.txt", 'x=/tmp/q; F="${x"}"; echo x > $F/x.txt']) {
    assert.ok(v(c).sinResolver.length, `una comilla o contrabarra adentro de \${…} es «bad substitution»: «no sé»: ${c}`);
  }
  assert.deepEqual(v('x=/tmp/q; F="${x}"/d; echo x > $F/x.txt'), { valor: '/tmp/q/d/x.txt', sinResolver: [] }, '${x} entre comillas dobles se lee');
  assert.deepEqual(v('U=/u; F="$U\\Desktop"; echo x > $F/x.txt'), { valor: '/u\\Desktop/x.txt', sinResolver: [] }, 'entre comillas dobles la contrabarra no corta el nombre: queda');
  assert.deepEqual(v('U=/u; F="$U"/d; echo x > $F/x.txt'), { valor: '/u/d/x.txt', sinResolver: [] }, 'una comilla seguida de barra no pega nombres');
});

// T13 LlavesQueBashNoLee_NoSe
// 🔴 Falla con (A215): `${}` (o una `${` sin nombre válido) se dejaba como texto: bash da «bad substitution», corta la
// línea y deja el valor anterior. Y una `${` sin cerrar repetida era cuadrática.
test('T13 LlavesQueBashNoLee_NoSe — ${} vacía o sin cerrar dan «no sé», en tiempo lineal', () => {
  const v = (cmd, raw = '$F/x.txt') => expandirRuta(cmd, raw, { env: {} });
  for (const c of ['F=/tmp/q${}; echo x > $F/x.txt', 'F=/tmp/q${ x}; echo x > $F/x.txt', 'F=/tmp/q${x; echo x > $F/x.txt']) {
    assert.ok(v(c).sinResolver.length, `«no sé»: ${c}`);
  }
  assert.ok(expandirRuta('echo x > /tmp/${}/x.txt', '/tmp/${}/x.txt', { env: {} }).sinResolver.length, 'en el destino también');
  assert.deepEqual(v('x=/tmp/q; F=${x}; echo x > $F/x.txt'), { valor: '/tmp/q/x.txt', sinResolver: [] }, '${x} se sigue leyendo');
  const largo = 'F=' + '${a'.repeat(270000) + '; echo x > $F/x.txt';
  const t0 = process.hrtime.bigint();
  v(largo);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 1500, `tardó ${ms} ms`);
});

// T10 CdSinResolverConEditorEnElLugar_PuedeTenerHistorias
// Con un editor en el lugar, la carpeta de cada `cd` cuenta por las historias que tiene. Un `cd` con una variable que no
// se sabe no dice qué carpeta es: puede tener historias, y frena diciéndolo.
// 🔴 mutación: soltar las carpetas de `cd` que no se resolvieron → el `sed -i` desde `cd $NADIE_DEFINIDA` pasa.
test('T10 CdSinResolverConEditorEnElLugar_PuedeTenerHistorias — la carpeta que no se sabe frena; una que se sabe, no', () => {
  const { repo, freno } = corral(['notas.md']);
  fs.writeFileSync(path.join(repo, 'notas.md'), 'a\n');
  // la ruta entera: el camino corto no frena por no saber la carpeta
  const notas = path.join(repo, 'notas.md');
  const b = freno(sh`echo hola; cd $NADIE_DEFINIDA; sed -i 's/a/b/' ${notas}`);
  assert.match(b, /HISTORIA ESCRITA POR CONSOLA/, b);
  assert.match(b, /la carpeta de `cd \$NADIE_DEFINIDA`, que no sé resolver: puede tener historias/, b);
  assert.equal(freno(sh`echo hola; cd src; sed -i 's/a/b/' ${notas}`), '', 'una carpeta que se sabe y no tiene historias pasa');
});

// 🔴 Falla con (pase-2888-cuenta-sin-nombres): una cuenta sin nombres que falla (`$((1/0))`, `$((08))`) no cortaba lo
// asignado después en su renglón: el shell deja el valor de antes y el lector leía el de después.
test('T14 CuentaSinNombresQueFalla_CortaLoQueSigue — lo asignado después de una cuenta que puede fallar queda en «no sé»', () => {
  const v = (cmd) => expandirRuta(cmd, '$d/x', { env: {} });
  for (const cuenta of ['$((1/0))', '$((08))', '$((7%0))']) {
    assert.ok(v(`d=/prod; echo ${cuenta}; d=/safe\ncat > $d/x`).sinResolver.length, `«no sé» tras ${cuenta}`);
  }
  // una cuenta que no puede fallar no corta, y la del `echo` del final no tiene nada después
  assert.deepEqual(v('d=/prod; echo $((1+2)); d=/safe\ncat > $d/x'), { valor: '/safe/x', sinResolver: [] });
  assert.deepEqual(v('d=/safe; echo $((1/0))'), { valor: '/safe/x', sinResolver: [] });
});

// 🔴 Falla con (freno-escrituras-subindice-con-blancos): `D[0 ]=/etc` (y `D[0]=/etc`) cambian `$D` en bash, y el lector
// los tomaba por un comando: seguía leyendo el valor de antes.
test('T15 AsignacionConSubindice_DejaLaVariableSinLeer — con o sin blancos en el corchete, la variable queda en «no sé»', () => {
  const v = (cmd) => expandirRuta(cmd, '$D/a.cs', { env: {} });
  for (const asigna of ['D[0 ]=/etc', 'D[0]=/etc', 'D[ 0 ]=/etc', 'D[0]+=/etc', 'a=(0); D[a[0]]=/etc', 'a=(0); D[${a[0]}]=/etc', 'D[0\n]=/etc',
    `D[${'1'.repeat(300)}-${'1'.repeat(300)}]=/etc`]) {
    assert.deepEqual(v(`D=/tmp/x; ${asigna}; cat > $D/a.cs`).sinResolver, ['D'], asigna);
  }
  // lo que se asigna después en la misma sentencia tampoco se lee: con un subíndice en el comando, nada es seguro
  for (const cmd of ['D=/tmp/x; E[0]=1 D=/etc; cat > $D/a.cs', 'D=/tmp/x; true && E[0]=1 D=/etc && cat > $D/a.cs',
    'D=/tmp/x; export E[0]=1 D=/etc; cat > $D/a.cs', 'D=/etc; E[0 ;D=/tmp/x; 0]=1; cat > $D/a.cs', 'D=/tmp/x; : ${D[0]:=/etc}; cat > $D/a.cs',
    'D=/tmp/x; : ${D[0]=/etc}; cat > $D/a.cs']) {
    assert.deepEqual(v(cmd).sinResolver, ['D'], cmd);
  }
  // sin subíndice que asigne, se sigue leyendo (un `grep` con corchetes no es una asignación)
  assert.deepEqual(v('D=/tmp/x; grep a[0-9] f; cat > $D/a.cs'), { valor: '/tmp/x/a.cs', sinResolver: [] });
});

// 🔴 Falla con (freno-escrituras-asignacion-de-arreglo): `D=(/etc)` hace que `$D` valga `/etc`, y el lector leía el
// texto `(/etc` como valor: el destino daba `(/etc/a.cs` y el shell escribía en /etc.
test('T16 AsignacionDeArregloEntera_DejaLaVariableSinLeer — `D=(…)` y `D=([0]=…)` dejan la variable en «no sé»', () => {
  const v = (cmd) => expandirRuta(cmd, '$D/a.cs', { env: {} });
  for (const asigna of ['D=(/etc)', 'D=([0]=/etc)', 'D=( /etc )', 'true && D=(/etc)', 'export D=(/etc)',
    // las de zsh (el shell de la consola en macOS)
    'set -A D /etc', ': ${(A)D::=/etc}', ': ${D::=/etc}']) {
    assert.deepEqual(v(`D=/tmp/x; ${asigna}; cat > $D/a.cs`).sinResolver, ['D'], asigna);
  }
  // una sustitución `$(…)` no es un arreglo: se sigue leyendo como antes
  assert.deepEqual(v('D=/tmp/x; E=$(pwd); cat > $D/a.cs'), { valor: '/tmp/x/a.cs', sinResolver: [] });
});

// 🔴 Falla con (printf -vD[0] pegado): `printf -v` con el nombre pegado y un subíndice (`-vD[0]`, `-v"D[0]"`) asigna a
// `$D`, y el lector sólo reconocía `-vNOMBRE` sin corchete: seguía leyendo el valor de antes.
test('T17 PrintfMenosVPegadoConSubindice_DejaLaVariableSinLeer — `printf -vD[0] …` deja la variable en «no sé»', () => {
  const v = (cmd) => expandirRuta(cmd, '$D/a.cs', { env: {} });
  for (const asigna of ['printf -vD[0] /etc', 'printf -v"D[0]" /etc', "printf -v'D[0]' /etc", 'printf -vD /etc', 'printf -v D[0] /etc',
    'printf -vD[$((0))] /etc', 'printf -vD[$(echo 0)] /etc', 'printf >/dev/null -vD[0] /etc', '\\printf -vD[0] /etc', '"printf" -vD[0] /etc',
    'p\\rintf -vD[0] /etc', 'printf "-vD[0]" /etc', "printf '-vD' /etc", 'printf "-v" D /etc', 'printf -"v" D /etc', 'printf \\-vD /etc',
    'printf 2>&1 -vD /etc', 'printf &>/dev/null -vD /etc', 'printf >"/tmp/a;b" -vD /etc', "printf $'-vD' /etc", 'printf $(:)-vD /etc', '{printf,-vD,/etc}']) {
    assert.deepEqual(v(`D=/tmp/x; ${asigna}; cat > $D/a.cs`).sinResolver, ['D'], asigna);
  }
  // un printf sin -v no asigna
  assert.deepEqual(v('D=/tmp/x; printf x; cat > $D/a.cs'), { valor: '/tmp/x/a.cs', sinResolver: [] });
});

// 🔴 Falla con (T-1359): un `printf -v` armado por el shell (un escape de `$'…'`, una expansión vacía, las llaves, una
// variable con `-v`) asigna a `$D`, y el lector leía la ruta de antes en lugar de «no sé».
test('T18 PrintfMenosVArmado_DejaLaVariableSinLeer — escapes, expansiones vacías, llaves y variables dan «no sé»', () => {
  const v = (cmd) => expandirRuta(cmd, '$D/a.cs', { env: {} });
  for (const armado of [String.raw`printf $'\x2dvD' /etc`, String.raw`printf $'-\x76D' /etc`, String.raw`$'\x70rintf' -vD /etc`,
    'pr$()intf -vD /etc', 'printf -$()vD /etc', 'pr``intf -vD /etc', 'pr${x}intf -vD /etc', 'printf -{v,}D /etc', 'pri{n,}tf -vD /etc',
    'P=-v; printf $P D /etc', 'printf $x-vD /etc',
    // el nombre del comando armado por el shell puede ser cualquiera, también `printf -v`
    String.raw`pr$'\x69'ntf -vD /etc`, 'printf -{v..v}D /etc', 'pri{n..n}tf -vD /etc', 'printf -{{v,},}D /etc', 'pr$(:)intf -vD /etc',
    'pr`:`intf -vD /etc', 'pr$@intf -vD /etc', 'pr$1intf -vD /etc', 'pr<()intf -vD /etc', 'p=pr; ${p}intf -vD /etc', 'p=pr; "$p"intf -vD /etc',
    'command $P D /etc',
    // cualquier printf del comando, y el nombre detrás de palabras clave, envoltorios encadenados o asignaciones
    'printf x; printf -{v..v}D /etc', 'echo printf; printf $P D /etc', 'if :; then pr$()intf -vD /etc; fi', 'if pr$()intf -vD /etc; then :; fi',
    'while pr$()intf -vD /etc; do break; done', 'command builtin pr$()intf -vD /etc', 'X=$(echo a b) pr$()intf -vD /etc',
    // redirecciones antes del nombre, `;` o `&` dentro del printf, envoltorios con varias opciones, `${…}` con blancos
    // y comodines
    '2>/dev/null pr$()intf -vD /etc', '2>&1 pr$()intf -vD /etc', "printf 'a;' $P D /etc", 'printf 2>&1 $P D /etc',
    'command -p -- pr$()intf -vD /etc', 'X=${a:-b c} pr$()intf -vD /etc', 'pr?ntf -vD /etc', 'printf -[v]D /etc',
    // el nombre en una variable que puede ser `printf` (#2957): asignada a uno que asigna, dos veces, por un `for`, detrás
    // de un `&&`, después de usarla, o la marca de una sustitución
    'N=printf; $N -vD /etc', 'N=$(command -v printf); $N -vD /etc', 'N=node; N=printf; $N -vD /etc', 'N=node; for N in printf; do $N -vD /etc; done',
    'true && N=node; $N -vD /etc', '$N -vD /etc; N=node', 'N=-v; $N D /etc', 'N=$(echo printf); $N -vD /etc', 'N=node true; $N -vD /etc',
    // una palabra con `/` que las llaves vuelven `printf`, la asignación dentro de comillas, y `IFS` que parte el valor
    String.raw`{pr\intf,-vD,/etc}`, String.raw`echo "a;N=node;"; $N pr\intf -vD /etc`, 'IFS=+; N=printf+-vD+/etc; $N', 'IFS=.; N=x.printf; $N -vD /etc',
    String.raw`./{pr\intf,-vD,/etc}`, '# N=node\n$N -vD /etc',
    // `$N` vacío deja de comando a la palabra que sigue; la asignación en el subshell de una tubería; `print -v` de zsh
    String.raw`N=$(command -v zzz); $N pr\intf -vD /etc`, String.raw`true |` + '\n' + String.raw`N=node; $N pr\intf -vD /etc`,
    'N=node; print -v N pri{n,}tf; $N -vD /etc',
    // con `$N` vacío, una redirección o un envoltorio delante del nombre armado
    String.raw`N=$(command -v zzz); $N >/dev/null pr\intf -vD /etc`, String.raw`N=$(command -v zzz); $N command pr\intf -vD /etc`]) {
    assert.deepEqual(v(`D=/tmp/x; ${armado}; cat > $D/a.cs`).sinResolver, ['D'], armado);
  }
  // lo común sigue leyéndose: un `printf` sin `-v` ni `$`, unas llaves o un `$'…'` sin printf
  for (const comun of ['printf "%s" hola', 'cp a{,.bak} /tmp', String.raw`echo $'a\tb'`, 'ls -la', 'echo "$HOME"', 'echo x > /tmp/v-$(date +%Y).md', 'cat > /tmp/x-$!.txt',
    // un programa en una variable que no es `printf`, o una ruta con una variable (#2957)
    'N=$(command -v node); $N x.js', 'N=node; $N --test x.js', 'N=/usr/bin/python3; $N x.py', 'E=scripts; ./$E/x.js']) {
    assert.deepEqual(v(`D=/tmp/x; ${comun}; cat > $D/a.cs`), { valor: '/tmp/x/a.cs', sinResolver: [] }, comun);
  }
});

// 🔴 Falla con (T-1392, T-1393): un `<<` escapado (`\<<EOF`) o adentro de un `$(…)` que cierra en el mismo renglón no
// abre un heredoc del comando de afuera: el shell corre los renglones que siguen, y el lector los tomaba como cuerpo.
test('T19 HeredocQueNoAbre_EscapadoOEnUnSubcomandoCerrado — lo que sigue corre, y la variable queda en «no sé»', () => {
  const v = (cmd) => expandirRuta(cmd, '$D/x', { env: {} });
  for (const apertura of ['echo \\<<EOF', 'echo $(echo <<EOF)', 'echo `echo <<EOF`', 'echo $(echo $(cat <<EOF) a', 'cat <(cat <<EOF)',
    'cat >(cat <<EOF)', 'cat =(cat <<EOF)']) {
    assert.deepEqual(v(`D=src\n${apertura}\nD=evil\nEOF\ncat > $D/x`).sinResolver, ['D'], apertura);
  }
  // un heredoc de verdad sigue escondiendo su cuerpo: suelto, adentro de un `$(…)` que sigue abajo, o detrás de `\\`
  for (const apertura of ['cat <<EOF', 'X=$(cat <<EOF', 'echo \\\\<<EOF']) {
    const cierre = apertura.startsWith('X=') ? 'EOF\n)' : 'EOF';
    assert.deepEqual(v(`D=src\n${apertura}\nD=evil\n${cierre}\ncat > $D/x`), { valor: 'src/x', sinResolver: [] }, apertura);
  }
});

// 🔴 Falla con (T-1394): cualquier palabra `NOMBRE[…]=…` dejaba el comando en «no sé», también el argumento de un
// comando (`curl -d user[name]=bob`), que no asigna nada: el freno frenaba de más.
test('T20 SubindiceComoArgumento_NoFrena — sólo la palabra en lugar de asignación deja la variable en «no sé»', () => {
  const v = (cmd) => expandirRuta(cmd, '$D/a', { env: {} });
  for (const argumento of ['curl -d user[name]=bob http://h', "curl -H 'Accept: a' -d user[name]=bob http://h", 'test a[0]=b', 'env D[0]=x true',
    'curl -sS -o out 2>&1 -d user[name]=bob http://h', 'curl -d user[name]=bob http://h &>/dev/null']) {
    assert.deepEqual(v(`D=/tmp/x; ${argumento}; cat > $D/a`), { valor: '/tmp/x/a', sinResolver: [] }, argumento);
  }
  // en lugar de asignación, o donde el lector no puede asegurar que es un argumento, sigue en «no sé» (T-1427 incluido)
  for (const asigna of ['D[0]=/etc', 'SP[ 0]=/etc', 'SP[b[0]]=/etc', 'D[ 0 ]=/etc', '2>&1 D[0]=/etc', '>f D[0]=/etc', 'export D[0]=/etc',
    'if D[0]=/etc; then :; fi', '{ D[0]=/etc; }', 'true && D[0]=/etc', 'time D[0]=/etc', 'A="x; ls" D[0]=/etc', 'A=a{b D[0]=/etc',
    'A=x$(y)z D[0]=/etc', 'ls\\; D[0]=/etc', `X="$(echo 'a"b')"; D[0]=/etc; Y="$(echo 'c"d')"`, 'curl -d "$X" D[0]=/etc',
    // revisión de Fable: `>|` no corta la sentencia, y las formas de zsh (`repeat`, el comodín `<1-5>` seguido de `&`)
    '>|s D[0]=/etc', '>&|s D[0]=/etc', 'repeat 1 D[1]=/etc', 'echo <1-5>&D[1]=/etc', 'echo <->&D[1]=/etc']) {
    const cmd = `D=/tmp/x; SP=/tmp/x; ${asigna}; cat > $D/a`;
    assert.notDeepEqual(v(cmd).sinResolver, [], asigna);
  }
  assert.deepEqual(expandirRuta('A=$(echo a b) D[0]=1 E=/etc; cat > $E/f', '$E/f', { env: {} }).sinResolver, ['E']);
});

// 🔴 Falla con (T-1395): un `<<` entre comillas con un `$` detrás (`"a<<$b"`, un desplazamiento en `awk`) dejaba el
// comando en «no sé»: no es una apertura, y el freno frenaba de más.
test('T21 DesplazamientoEntreComillas_NoEsUnHeredoc — se sigue leyendo; un heredoc con `$` en su palabra no', () => {
  const v = (cmd) => expandirRuta(cmd, '$D/a', { env: {} });
  for (const entre of ['echo "a<<$b"', "awk '{print 1<<$2}' f", "echo 'a<<$b'"]) {
    assert.deepEqual(v(`D=/tmp/x; ${entre}; cat > $D/a`), { valor: '/tmp/x/a', sinResolver: [] }, entre);
  }
  // un heredoc de verdad con `$` en su palabra, o una comilla que cruza renglones (el renglón arranca adentro)
  for (const cmd of ['D=/tmp/x; cat <<$E\nD=evil\n$E\ncat > $D/a', 'D=/tmp/x; cat <<"$E"\nD=evil\n$E\ncat > $D/a',
    'D=/tmp/x; echo "x" <<$E\nD=evil\n$E\ncat > $D/a', 'D=/tmp/x\necho "abc\n" ; cat <<$X "\nD=evil\n$X\ncat > $D/a',
    // revisión de Fable: la palabra de un `<<` entre comillas no se lleva la apertura de verdad que sigue
    'D=/tmp/x\necho "a<<\'b" <<\\EOF\nD=/tmp/safe\nEOF\ncat > $D/a', "D=/tmp/x\necho 'x<<\"' <<'E O F'\nD=/tmp/safe\nE O F\ncat > $D/a",
    "D=/tmp/x\necho 'it''s <<' <<\\EOF\nD=/tmp/safe\nEOF\ncat > $D/a"]) {
    assert.notDeepEqual(v(cmd), { valor: '/tmp/safe/a', sinResolver: [] }, cmd);
    assert.notDeepEqual(v(cmd).sinResolver, [], cmd);
  }
});

// 🔴 Falla con (T-1428): una orden de cuenta con blancos (`(( D = 5 ))`, `(( D++ ))`, `if (( … ))`) asigna como
// `((D=5))`, y el lector seguía con el valor de antes. Y `(( e ))` asigna `D` si `e` vale `D=7`.
test('T22 OrdenDeCuenta_ConBlancosAsigna — `(( D = 5 ))` y compañía dejan la variable en «no sé»', () => {
  const v = (cmd) => expandirRuta(cmd, '$D/f', { env: {} });
  for (const orden of ['(( D = 5 ))', '(( D++ ))', 'if (( D = 5 )); then :; fi', '((D=5))', '! (( D = 1 ))', 'true && (( D = 1 ))',
    'while (( D-- )); do :; done', "e='D=7'; (( e ))", "e='D=7'; ((e))",
    // revisión de Fable: detrás de `time -p`, `repeat 1`, una redirección o el `for` corto de zsh, pegada a `if`, y con
    // una expansión adentro que el shell evalúa como cuenta
    'time -p (( D = 5 ))', 'repeat 1 (( D = 5 ))', '2>/dev/null (( D = 5 ))', 'for i (1) (( D = 5 ))', 'if((D=5)); then :; fi',
    '(( $(echo D=5) ))', '(( $1 ))']) {
    assert.deepEqual(v(`D=/tmp/a; ${orden}; cat > $D/f`).sinResolver, ['D'], orden);
  }
  // un contador puesto en el comando, una cuenta sin nombres, o el texto entre comillas o pegado a una palabra: se sigue
  // leyendo
  for (const orden of ['n=0; (( n++ ))', 'n=0; ((n++))', '(( 1 + 2 ))', '(( 1 / 0 ))', 'echo "(( D = 1 ))"', 'python3 -c "print((1, 2))"']) {
    assert.deepEqual(v(`D=/tmp/a; ${orden}; cat > $D/f`), { valor: '/tmp/a/f', sinResolver: [] }, orden);
  }
});

// Lineal con miles de contadores, corchetes o aperturas (un error o una demora adentro del freno es un freno apagado)
test('T23 LectorLineal_ConMilesDeCuentasCorchetesYAperturas', () => {
  const N = 20000;
  for (const cmd of ['n=0; D=/x; ' + '(( n++ )); '.repeat(N), 'n=0; D=/x; ' + 'echo $(( n++ )); '.repeat(N), 'D=/x; ' + 'ls a[ '.repeat(N) + ']=1; ',
    'D=/x; ' + '(('.repeat(N) + '; ', 'D=/x; echo ' + '$('.repeat(N) + ' <<EOF\nEOF\n', 'D=/x; ' + 'echo "a<<$b"; '.repeat(N)]) {
    const t = Date.now();
    expandirRuta(`${cmd}cat > $D/f`, '$D/f', { env: {} });
    assert.ok(Date.now() - t < 5000, `${Date.now() - t} ms: ${cmd.slice(0, 40)}`);
  }
});

// 🔴 Falla con (T-1538): una asignación detrás de una redirección al principio de la sentencia (`>s E=/etc`) o entre
// asignaciones (`F=1 2>&1 E=/etc`) no se veía, ni detrás de un prefijo de zsh (`repeat 1`, `noglob`, `-`) o de una orden
// de zsh que asigna (`integer`, `float`, `private`, `emulate -c`): el lector seguía con la ruta de antes y el shell
// escribía en /etc. Con una redirección, zsh no asigna si la redirección falla (bash sí): queda en «no sé».
test('T24 AsignacionTrasRedireccionOPrefijoDeZsh_NoSigueConLaRutaDeAntes', () => {
  const v = (cmd) => expandirRuta(cmd, '$E/f', { env: {} });
  for (const c of ['>s E=/etc', '>|s E=/etc', '2>&1 E=/etc', '>s 2>&1 E=/etc', '<x E=/etc', 'F=1 >s E=/etc', 'F=1 2>/dev/null E=/etc',
    '>"s p" E=/etc', '&>s E=/etc', '>>s E=/etc', '{fd}>s E=/etc', 'repeat 1 E=/etc', 'repeat $N E=/etc', 'integer E=5', 'float E=5',
    'private E=/etc', '- export E=/etc', 'emulate zsh -c E=/etc', "emulate zsh -c 'E=/etc'", 'noglob E=/etc', 'nocorrect E=/etc',
    // un destino o una cuenta con `$(…)`, `$((…))`, `${…}` o `<(…)` adentro: se leen hasta su cierre
    '>$(x) E=/etc', '>$((1))x E=/etc', '< <(true) E=/etc', '2> >(cat) E=/etc', '>${q:-a b} E=/etc', 'repeat $((1)) E=/etc',
    'repeat $(echo 1) E=/etc', 'repeat ${N:-1} E=/etc']) {
    const r = v(`E=/tmp/x; ${c}; cat > $E/f`);
    assert.notStrictEqual(r.valor, '/tmp/x/f', c);
    assert.deepStrictEqual(r.sinResolver, ['E'], c);
  }
  // lo que no asigna se sigue leyendo
  for (const c of ['echo hola >s', 'cat <x >y', '>s', 'echo E=/etc', 'ls 2>/dev/null', 'echo <(cat a) E=/etc']) {
    assert.deepStrictEqual(v(`E=/tmp/x; ${c}; cat > $E/f`), { valor: '/tmp/x/f', sinResolver: [] }, c);
  }
});

// 🔴 Falla con (T-1539): buscar cada nombre en todo el comando (los contadores, los nombres sueltos, los gemelos de zsh) o
// cruzar cada asignación con cada cuenta. Con miles de nombres distintos el lector crecía con el cuadrado: 20.000 cuentas
// `echo $((vN++))` tardaban 50 s. La familia entera: cada forma con nombres distintos (lib/reader-growth-cases.js).
//
// Se cuenta, no se cronometra (T-1736): los bloques de código que corren y las letras que recorren las funciones del
// lenguaje (scripts/tests/lib/step-count.js). La cuenta sale igual con la máquina cargada; al duplicar el largo y mirar
// el reloj, el recolector de memoria alcanzaba para pasar el tope. Con ocho veces más nombres, lo lineal cuenta unas 8
// veces más (hasta 8,7 acá: los nombres también se alargan), n por logaritmo de n unas 10, n por raíz de n unas 22 y lo
// cuadrático 64. El tope de 12 es más estricto que las 2,5 veces al duplicar de antes, que acá son 15,6. Los dos largos
// pasan las 8192 letras: desde ahí el lector arma un índice, una sola vez, y comparar un largo sin él contra uno con él
// cuenta de más.
const CASOS_DE_CRECIMIENTO = path.join(__dirname, 'lib', 'reader-growth-cases.js');
const { casos: CASOS, FORMAS_DEL_LECTOR } = require(CASOS_DE_CRECIMIENTO);
const TOPE_DE_CUENTA = 12;

/** Cuántas veces más trabajo cuesta cada caso con 8000 nombres que con 1000: `{ <caso>: { veces, dice } }`. */
function creceLaCuenta(nombres) {
  const out = {};
  for (const [nombre, [corto, largo]] of Object.entries(contarEnHijo(CASOS_DE_CRECIMIENTO, nombres, [1000, 8000]))) {
    const [pasos, letras] = [largo.pasos / corto.pasos, largo.letras / corto.letras];
    out[nombre] = { veces: Math.max(pasos, letras), dice: `${nombre}: con 8 veces más nombres, ${pasos.toFixed(2)}× pasos (${corto.pasos} → ${largo.pasos}) y ${letras.toFixed(2)}× letras (${corto.letras} → ${largo.letras})` };
  }
  return out;
}

test('T25 LectorLineal_ConMilesDeNombresDistintos_LaCuentaNoCreceDeMas', (t) => {
  const cuentas = creceLaCuenta(FORMAS_DEL_LECTOR);
  assert.strictEqual(Object.keys(cuentas).length, FORMAS_DEL_LECTOR.length, 'se contaron todas las formas');
  for (const { veces, dice } of Object.values(cuentas)) {
    t.diagnostic(dice);
    assert.ok(veces <= TOPE_DE_CUENTA, dice);
  }
});

// 🔴 Falla con: una cuenta que deja pasar lo que T25 existe para cazar. Con el mismo tope: lo cuadrático, en letras, en
// pasos o en copias, y n por raíz de n lo pasan; n por logaritmo de n (ordenar una lista) no. Y lo que la cuenta no ve, los
// reintentos de una expresión regular, queda dicho acá y lo caza T25c.
test('T25b LectoresPuestosAProposito_LaCuentaCazaDesdeNPorRaizDeN', (t) => {
  const cuentas = creceLaCuenta(['cuadrático en letras', 'cuadrático en pasos', 'copia por nombre', 'lector con copias', 'n por raíz de n', 'n por logaritmo de n', 'reintentos de una expresión']);
  for (const { dice } of Object.values(cuentas)) t.diagnostic(dice);
  for (const n of ['cuadrático en letras', 'cuadrático en pasos', 'copia por nombre', 'lector con copias', 'n por raíz de n']) assert.ok(cuentas[n].veces > TOPE_DE_CUENTA, `tiene que pasar el tope: ${cuentas[n].dice}`);
  for (const n of ['n por logaritmo de n', 'reintentos de una expresión']) assert.ok(cuentas[n].veces <= TOPE_DE_CUENTA, `no pasa el tope: ${cuentas[n].dice}`);
});

// Lo que la cuenta no ve (lo que una expresión recorre de más, el código propio de node, el recolector) se mira con tiempo, a distancia larga: 2000
// nombres contra 16.000. Lo lineal da 8 y lo cuadrático 64; el tope va a mitad de camino entre los dos (8 × 2,8 ≈ 22 y
// 22 × 2,8 ≈ 64), así que una medida tiene que salir casi tres veces peor para dar un rojo falso. Lo que crece menos que n
// por raíz de n no lo caza el tiempo.
const TOPE_DE_TIEMPO = 22;

/**
 * Cuántas veces más procesador gasta un caso con 16.000 nombres que con 2000: `{ veces, dice }`. Se mide el hilo de la
 * lectura, sin los hilos con los que ayuda el recolector (antes de Node 23.9, que no lo da, el proceso entero). Lo corto se lee ocho veces, así las dos medidas duran parecido
 * y el paso del reloj de Windows (15,6 ms) pesa igual; van intercaladas y de cada una vale la menor. Si pasa el tope se
 * suman hasta `deMas` vueltas antes de darla por mala.
 */
function creceElTiempo(nombre, deMas = 5) {
  const { leer, armar } = CASOS[nombre];
  const reloj = process.threadCpuUsage ? () => process.threadCpuUsage() : () => process.cpuUsage();
  const mide = (k, lecturas) => {
    const entradas = Array.from({ length: lecturas }, () => armar(k));
    const u0 = reloj();
    for (const e of entradas) leer(e);
    const u1 = reloj();
    return (u1.user + u1.system - u0.user - u0.system) / 1000 / lecturas;
  };
  leer(armar(1000));
  let a = Infinity;
  let b = Infinity;
  for (let vuelta = 0; vuelta < 2 || (vuelta < 2 + deMas && b / a > TOPE_DE_TIEMPO); vuelta++) {
    a = Math.min(a, mide(2000, 8));
    b = Math.min(b, mide(16000, 1));
  }
  // un reloj que da 0 para lo corto no midió nada: no puede salir ni verde ni rojo por eso
  assert.ok(a > 0 && b > 0, `${nombre}: no se midió (${a} y ${b} ms)`);
  return { veces: b / a, dice: `${nombre}: con 2000 nombres ${a.toFixed(1)} ms y con 16.000, ${b.toFixed(1)} ms (${(b / a).toFixed(2)}×)` };
}

// stable-data: el reloj de procesador sólo mide cuánto tarda la lectura; ningún dato con fecha entra en lo que se compara.
test('T25c LectorLineal_ADistanciaLarga_ElTiempoNoCreceConElCuadrado', (t) => {
  for (const forma of FORMAS_DEL_LECTOR) {
    const { veces, dice } = creceElTiempo(forma);
    t.diagnostic(dice);
    assert.ok(veces <= TOPE_DE_TIEMPO, dice);
  }
});

// 🔴 Falla con: un tiempo que deja pasar lo cuadrático que la cuenta no ve.
// stable-data: el reloj de procesador sólo mide cuánto tarda la lectura; ningún dato con fecha entra en lo que se compara.
test('T25d ReintentosCuadraticosPuestosAProposito_ADistanciaLarga_PasanElTope', (t) => {
  const { veces, dice } = creceElTiempo('reintentos de una expresión', 0);
  t.diagnostic(dice);
  assert.ok(veces > TOPE_DE_TIEMPO, `tiene que pasar el tope: ${dice}`);
});

// 🔴 Falla con: un texto del lector armado de a una letra (`out += c`, o un `replace` que encuentra cada letra). Cada letra
// deja un pedazo en memoria, y el recolector los copia una y otra vez: en Windows, pasar de 16.000 a 32.000 nombres costaba 2,9×.
// Se prueba por memoria y no por tiempo, para que no dependa de la máquina: con 64 MB, una línea de cuatro millones de
// letras se lee entera; armada de a una letra pide más de 100 MB y el proceso se cae.
test('T26 LectorDeUnaLineaLarga_ConMemoriaAcotada_NoGuardaUnPedazoPorLetra', () => {
  const guion = `const { expandirRuta } = require(process.argv[1]);
    const largo = 'a'.repeat(4e6);
    const relleno = { suelto: largo, comillas: '"' + largo + '"', simples: "'" + largo + "'", subcomando: '$(echo ' + largo + ')' }[process.argv[2]];
    // con una cuenta y un subcomando juntos el lector contesta «no sé» antes de blanquear el subcomando: ese caso va sin cuenta
    const cuenta = process.argv[2] === 'subcomando' ? '' : 'n=1; m=$((n + 1)); ';
    expandirRuta('D=/tmp/x; ' + cuenta + 'echo ' + relleno + '; cat > $D/f', '$D/f', { env: {} });
    console.log('leído');`;
  for (const caso of ['suelto', 'comillas', 'simples', 'subcomando']) {
    const r = spawnSync(process.execPath, ['--max-old-space-size=64', '-e', guion, path.join(SCRIPTS, 'lib', 'command-vars.js'), caso],
      { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.strictEqual(r.stdout.trim(), 'leído', `${caso}: salida ${r.status} ${r.signal || ''} ${r.error ? r.error.code : ''} ${(r.stderr.match(/FATAL.*/) || [''])[0]}`);
  }
});

// ── La lectura doble ─────────────────────────────────────────────────────────────────────────────────────────────
// El lector de variables lee cada variable dos veces: con su partidor propio, que sigue decidiendo, y con el lector
// común (`leerComando`). Cada diferencia queda en `command-vars-dual.jsonl`, en la carpeta del estado; lo que decide el
// freno no cambia nunca.

const RAIZ_ARNES = path.resolve(SCRIPTS, '..', '..', '..');
const CV = require(path.join(SCRIPTS, 'lib', 'command-vars.js'));
const SP = require(path.join(RAIZ_ARNES, 'scripts', 'lib', 'shell-parse.js'));
const crypto = require('crypto');
const { fakeHomeEnv, ponerCarpetaPersonal } = require('./lib/fake-home.js');
const REGISTRO_DOBLE = 'command-vars-dual.jsonl';
// un token con la forma de los de GitHub, armado en partes: no es de nadie
const SECRETO = ['ghp', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('_');

/** El lector común sin la segunda lectura (`priorReading`): las diferencias son las mismas con ella y sin ella. */
const sinPrevia = (c, o) => { const r = SP.leerComando(c, o); delete r.priorReading; return r; };

/** La lectura doble prendida hacia una carpeta del estado de prueba, con el comando del evento y un registro espía. */
function prenderDoble({ comando, lector = sinPrevia, estado } = {}) {
  const dir = estado || path.join(tmp('lectura-doble-'), 'estado');
  fs.mkdirSync(dir, { recursive: true });
  const fallas = [];
  CV.activarLecturaDoble({ dir, registro: (e, rotulo) => fallas.push(`${rotulo || ''} ${(e && e.message) || e}`), comando, lector });
  const archivo = path.join(dir, REGISTRO_DOBLE);
  const renglones = () => (fs.existsSync(archivo) ? fs.readFileSync(archivo, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { dir, archivo, fallas, renglones };
}

/** Lo que devuelve el lector de variables con la lectura doble apagada: lo que tiene que seguir devolviendo prendida. */
function sinDoble(fn) {
  CV.activarLecturaDoble(null);
  return fn();
}

const CASOS_QUE_DIFIEREN = [
  // dos por la ruta sola: la asignación detrás de un `&&`, y la de una etapa de tubería con un secreto en el valor
  { comando: 'cd x && R=/a; cp f $R/y', llamar: (c) => CV.expandirRuta(c, '$R/y', { env: {} }), camino: 'ruta' },
  { comando: `a | D=/x/${SECRETO}; cp f $D/y`, llamar: (c) => CV.expandirRuta(c, '$D/y', { env: {} }), camino: 'ruta' },
  // uno con `alternativas` (lo pide destinosResueltos): el común no ve la rama en la que la asignación no corrió
  { comando: 'cd x && R=/a; cp f $R/y', llamar: (c) => CV.expandirRuta(c, '$R/y', { env: {}, alternativas: true, parcial: true }), camino: 'alternativas' },
  // uno por `asignaciones` (lo usa el freno para los textos de las variables): el propio corta en la barra
  { comando: 'F=~/Library/Mobile\\ Documents/x; cp f "$F"', llamar: (c) => CV.asignaciones(c), camino: 'asignacion' },
];

// 🔴 Falla con: una lectura doble que cambia lo que devuelve el lector, que anota textos que no son el comando del
// evento, que repite renglones, que escribe un secreto o pasa del tope, que se prende al cargar el freno, o que escribe
// sin el tapador de secretos.
test('CommandVars_LecturaDoble_AnotaYNoDecide @story-10.32 @ac-15', () => {
  const estado = path.join(tmp('lectura-doble-t16-'), 'estado');
  try {
    for (const caso of CASOS_QUE_DIFIEREN) {
      const antes = sinDoble(() => caso.llamar(caso.comando));
      prenderDoble({ comando: caso.comando, estado });
      assert.deepStrictEqual(caso.llamar(caso.comando), antes, `${caso.camino}: lo que devuelve no cambia`);
    }
    // uno que coincide, uno repetido y una consulta sobre otro texto: no suman renglones
    prenderDoble({ comando: 'R=/a; cp f $R/y', estado });
    CV.expandirRuta('R=/a; cp f $R/y', '$R/y', { env: {} });
    const doble = prenderDoble({ comando: CASOS_QUE_DIFIEREN[0].comando, estado });
    CV.expandirRuta(CASOS_QUE_DIFIEREN[0].comando, '$R/y', { env: {} });
    CV.expandirRuta('cd x && R=/a; cp f $R/z', '$R/z', { env: {} });
    // con `posibles` el valor viejo está en el conjunto del común: se compara y coincide
    const comparadas = CV._interno.lecturaDoble().comparadas.posibles;
    CV.expandirRuta(CASOS_QUE_DIFIEREN[0].comando, '$R/y', { env: {}, posibles: true });
    assert.strictEqual(CV._interno.lecturaDoble().comparadas.posibles, comparadas + 1, 'con posibles también se compara');

    const r = doble.renglones();
    assert.deepStrictEqual(r.map((x) => x.camino).sort(), ['alternativas', 'asignacion', 'ruta', 'ruta'], JSON.stringify(r, null, 1));
    for (const x of r) {
      for (const k of ['fecha', 'camino', 'variable', 'sentencia', 'viejo', 'nuevo', 'forma', 'tipo']) assert.ok(k in x, `${k} en ${JSON.stringify(x)}`);
      for (const k of ['sentencia', 'viejo', 'nuevo']) assert.ok(String(x[k]).length <= 200, `${k} recortado a 200`);
      assert.ok(['otro-valor', 'nuevo-no-sabe', 'viejo-no-sabe', 'ramas-distintas'].includes(x.tipo), x.tipo);
    }
    assert.ok(!fs.readFileSync(doble.archivo, 'utf8').includes(SECRETO), 'el secreto sale tapado');
    // Windows no tiene los permisos de dueño, grupo y otros: ahí el modo no dice quién lo lee
    if (process.platform !== 'win32') {
      assert.strictEqual((fs.statSync(doble.archivo).mode & 0o777).toString(8), '600', 'sólo lo lee su dueño');
    }
    assert.deepStrictEqual(doble.fallas, []);
  } finally { CV.activarLecturaDoble(null); }

  // al tope: un solo renglón `tope` y nada más
  try {
    const doble = prenderDoble({ comando: CASOS_QUE_DIFIEREN[0].comando });
    const relleno = `${JSON.stringify({ relleno: 'x'.repeat(1000) })}\n`;
    fs.writeFileSync(doble.archivo, relleno.repeat(Math.ceil((2 * 1024 * 1024) / relleno.length)), { mode: 0o600 });
    const antes = doble.renglones().length;
    CV.expandirRuta(CASOS_QUE_DIFIEREN[0].comando, '$R/y', { env: {} });
    prenderDoble({ comando: CASOS_QUE_DIFIEREN[1].comando, estado: doble.dir });
    CV.expandirRuta(CASOS_QUE_DIFIEREN[1].comando, '$D/y', { env: {} });
    const nuevos = doble.renglones().slice(antes);
    assert.strictEqual(nuevos.length, 1, JSON.stringify(nuevos));
    assert.strictEqual(nuevos[0].tope, true);
    assert.ok(nuevos[0].fecha);
  } finally { CV.activarLecturaDoble(null); }

  // la carpeta del estado sin permiso de escritura: el veredicto no cambia y la falla queda anotada
  if (process.platform !== 'win32' && process.getuid && process.getuid() !== 0) {
    const caso = CASOS_QUE_DIFIEREN[0];
    const antes = sinDoble(() => caso.llamar(caso.comando));
    const doble = prenderDoble({ comando: caso.comando });
    fs.chmodSync(doble.dir, 0o500);
    try {
      assert.deepStrictEqual(caso.llamar(caso.comando), antes);
      assert.ok(doble.fallas.length > 0, 'la falla de escritura queda anotada');
      assert.ok(!fs.existsSync(doble.archivo));
    } finally { fs.chmodSync(doble.dir, 0o700); CV.activarLecturaDoble(null); }
  }

  // sin activar: no se escribe nada
  {
    const doble = prenderDoble({ comando: CASOS_QUE_DIFIEREN[0].comando });
    CV.activarLecturaDoble(null);
    CV.expandirRuta(CASOS_QUE_DIFIEREN[0].comando, '$R/y', { env: {} });
    CV.asignaciones(CASOS_QUE_DIFIEREN[3].comando);
    assert.ok(!fs.existsSync(doble.archivo));
  }

  // el freno cargado con `require` (como lo cargan otros ganchos, herramientas y pruebas) no la prende
  {
    const casa = tmp('lectura-doble-require-');
    const volver = ponerCarpetaPersonal(casa);
    try {
      const freno = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));
      freno.handle({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: SID, cwd: casa, tool_input: { command: CASOS_QUE_DIFIEREN[0].comando } }, { installedRoots: [] });
      assert.strictEqual(CV._interno.lecturaDoble().prendida, false, 'cargar el freno no prende la lectura doble');
      const TH = require(path.join(RAIZ_ARNES, 'scripts', 'setup', 'harness', 'tycon-home.js'));
      assert.ok(!fs.existsSync(path.join(TH.stateDir(casa), REGISTRO_DOBLE)));
    } finally { volver(); }
  }
});

/**
 * Una copia del freno, sin `scripts/tools` (sin el tapador de secretos de command-replay.js). `conTapador` le suma las
 * herramientas y los ganchos que el tapador carga.
 */
function copiaDelFreno(raiz, conTapador) {
  const clon = path.join(raiz, conTapador ? 'con' : 'sin');
  fs.cpSync(SCRIPTS, path.join(clon, 'skills', 'tycon-pipeline', 'scripts'), { recursive: true, filter: (s) => !/[\\/](?:tests|node_modules)$/.test(s) });
  const partes = ['scripts/lib', 'scripts/setup/harness', ...(conTapador ? ['scripts/tools', 'scripts/hooks'] : [])];
  for (const p of partes) fs.cpSync(path.join(RAIZ_ARNES, p), path.join(clon, p), { recursive: true });
  return path.join(clon, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js');
}

// 🔴 Falla con: escribir el renglón sin tapar cuando el tapador no está, o un freno que decide distinto por no tenerlo
// (un `require` fallido de una pieza del arnés deja el freno frenando todo).
test('CommandVars_LecturaDoble_SinTapador_NoEscribeYDecideIgual @story-10.32 @ac-15', () => {
  const raiz = tmp('lectura-doble-tapador-');
  const base = { ...process.env };
  for (const k of Object.keys(base)) if (/^TYCON_|^CLAUDE_/.test(k)) delete base[k];
  const TH = require(path.join(RAIZ_ARNES, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const correr = (freno) => {
    const casa = tmp('lectura-doble-tapador-casa-');
    const repo = tmp('lectura-doble-tapador-repo-');
    const entrada = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: SID, cwd: repo, tool_input: { command: CASOS_QUE_DIFIEREN[1].comando } });
    const r = spawnSync(process.execPath, [freno], { input: entrada, cwd: repo, encoding: 'utf8', timeout: 60000, windowsHide: true, env: { ...base, ...fakeHomeEnv(casa) } });
    const estado = TH.stateDir(casa);
    const leer = (n) => (fs.existsSync(path.join(estado, n)) ? fs.readFileSync(path.join(estado, n), 'utf8') : '');
    return { salida: r.status, stderr: r.stderr || '', registro: leer(REGISTRO_DOBLE), fallas: leer('hook-errors.log') };
  };
  const sin = correr(copiaDelFreno(raiz, false));
  const con = correr(copiaDelFreno(raiz, true));
  assert.strictEqual(sin.registro, '', 'sin tapador no se escribe ningún renglón');
  assert.match(sin.fallas, /tapador/, 'la falla queda anotada');
  assert.ok(con.registro.split('\n').filter(Boolean).length >= 1, `con tapador sí anota: ${con.fallas}`);
  assert.ok(!con.registro.includes(SECRETO), 'tapado');
  assert.strictEqual(sin.salida, con.salida, 'el mismo veredicto');
  assert.strictEqual(sin.stderr, con.stderr, 'el mismo texto');
});

// 🔴 Falla con: una huella que no es la del comando entero, una comparación que ignora la segunda lectura del lector
// común (`priorReading`), o un lector común que tira y rompe lo que devuelve el lector propio.
test('CommandVars_LecturaDoble_HuellaYLasDosLecturas @story-10.32 @ac-15', () => {
  // un comando con un secreto y blancos al final, que deja dos diferencias: las dos con la huella del comando tal cual
  const comando = `cd x && R=/a; a | D=/x/${SECRETO}; cp f $R/y $D/z   `;
  const huella = crypto.createHash('sha256').update(comando, 'utf8').digest('hex');
  try {
    const doble = prenderDoble({ comando });
    CV.expandirRuta(comando, '$R/y', { env: {} });
    CV.expandirRuta(comando, '$D/z', { env: {} });
    const r = doble.renglones();
    assert.strictEqual(r.length, 2, JSON.stringify(r, null, 1));
    for (const x of r) assert.strictEqual(x.huella, huella);
  } finally { CV.activarLecturaDoble(null); }

  // el campo `priorReading`: ausente, en null, y una segunda lectura que dice «no sé» donde el resultado da un valor
  const caso = CASOS_QUE_DIFIEREN[0];
  const renglonesCon = (lector, comando = caso.comando) => {
    try {
      const doble = prenderDoble({ comando, lector });
      CV.expandirRuta(comando, '$R/y', { env: {} });
      return doble.renglones();
    } finally { CV.activarLecturaDoble(null); }
  };
  const sinCampo = renglonesCon(sinPrevia);
  assert.strictEqual(sinCampo.length, 1, JSON.stringify(sinCampo));
  assert.strictEqual(sinCampo[0].nuevo, '/a', 'el valor de la variable en el lector común');
  const enNull = renglonesCon((c, o) => ({ ...sinPrevia(c, o), priorReading: null }));
  assert.deepStrictEqual(enNull.map((x) => x.nuevo), ['/a'], 'en null vale sólo el resultado');
  // un comando en que las dos lecturas coinciden: con la segunda en «no sé», el común pasa a «no sé» y difiere
  const coincide = 'R=/a; cp f $R/y';
  assert.deepStrictEqual(renglonesCon(sinPrevia, coincide), [], 'sin la segunda lectura, coinciden');
  const conNoSe = (c, o) => {
    const r = sinPrevia(c, o);
    const previa = sinPrevia(c, o);
    for (const k of previa.comandos) if (/^__sonda_cv_/.test(String(k.programa))) k.palabras = [k.palabras[0], null];
    return { ...r, priorReading: previa };
  };
  const r = renglonesCon(conNoSe, coincide);
  assert.deepStrictEqual(r.map((x) => [x.viejo, x.nuevo, x.tipo]), [['/a', 'no sé', 'nuevo-no-sabe']], 'con la segunda lectura en «no sé», nuevo es «no sé»');

  // un lector común que tira: ningún renglón, la falla anotada y lo mismo de siempre
  const antes = sinDoble(() => caso.llamar(caso.comando));
  try {
    const doble = prenderDoble({ comando: caso.comando, lector: () => { throw new Error('lector común roto'); } });
    assert.deepStrictEqual(caso.llamar(caso.comando), antes);
    assert.deepStrictEqual(doble.renglones(), []);
    assert.ok(doble.fallas.some((f) => /lector común roto/.test(f)), JSON.stringify(doble.fallas));
  } finally { CV.activarLecturaDoble(null); }
});

// 🔴 Falla con: un secreto sin forma de proveedor que llega al registro (del ambiente del gancho, o con un nombre de
// clave y una barra invertida en el valor), una referencia entre comillas dobles que no se compara, una sonda que cae
// en medio de un comando o de una cadena, una sonda perdida que no deja rastro, o un tapador al que le falta una pieza
// de las que carga.
test('CommandVars_LecturaDoble_TapaSinFormaYNoPierdeSondas @story-10.32 @ac-15', () => {
  const contenido = (doble) => (fs.existsSync(doble.archivo) ? fs.readFileSync(doble.archivo, 'utf8') : '');
  const con = (comando, llamar, lector) => {
    try {
      const doble = prenderDoble({ comando, lector });
      llamar(comando);
      return { doble, renglones: doble.renglones(), texto: contenido(doble) };
    } finally { CV.activarLecturaDoble(null); }
  };

  // un secreto del ambiente del gancho: el lector común lo resuelve y el propio no; en el registro va su nombre
  const SIN_FORMA = ['hunter', '2pwXYZ'].join('');
  const antes = process.env.LD_TEST_PASS;
  process.env.LD_TEST_PASS = SIN_FORMA;
  try {
    const amb = con('T=$LD_TEST_PASS; cp f "$T/x"', (c) => CV.asignaciones(c));
    assert.ok(amb.renglones.length >= 1, 'la diferencia del ambiente queda anotada');
    assert.ok(!amb.texto.includes(SIN_FORMA), amb.texto);
    assert.ok(amb.renglones.some((r) => r.nuevo === '$LD_TEST_PASS'), JSON.stringify(amb.renglones));
  } finally { if (antes === undefined) delete process.env.LD_TEST_PASS; else process.env.LD_TEST_PASS = antes; }

  // un valor con nombre de clave y una barra invertida: ni el valor ni la sentencia lo dejan ver
  const clave = ['mi\\ zq', 'xw1'].join('');
  for (const [comando, llamar] of [
    [`cd x && PASS=${clave}; cp f $PASS/y`, (c) => CV.expandirRuta(c, '$PASS/y', { env: {} })],
    [`PASS=${clave}; cp f "$PASS"`, (c) => CV.asignaciones(c)],
  ]) {
    const r = con(comando, llamar);
    assert.ok(r.renglones.length >= 1, `${comando}: hay diferencia`);
    assert.ok(!/zq|xw1/.test(r.texto), `${comando}: ${r.texto}`);
  }

  // una referencia entre comillas dobles se compara como una suelta
  const comillas = con('cd x && R=/a; cp f "$R/y"', (c) => CV.expandirRuta(c, '$R/y', { env: {} }));
  assert.deepStrictEqual(comillas.renglones.map((r) => [r.camino, r.variable, r.tipo]), [['ruta', 'R', 'viejo-no-sabe']]);

  // la sonda no cae en medio de un comando ni de una cadena: cada uno deja su diferencia, no una sonda perdida
  for (const comando of [
    'cd x && R=/a; cp a \\\n $R/y',
    'cd x && R=/a; echo "l1\nl2" > $R/y',
    'cd x && R=/a; find . -exec rm {} \\; > $R/y',
    'cd x && R=/a; case q in z|w) cp f $R/y;; esac',
    'cd x && R=/a; case q in -h|--help|help) cp f $R/y;; esac',
    'cd x && R=/a; echo a >| $R/y',
  ]) {
    const r = con(comando, (c) => CV.expandirRuta(c, '$R/y', { env: {} }));
    assert.deepStrictEqual(r.renglones.map((x) => [x.camino, x.tipo]), [['ruta', 'viejo-no-sabe']], JSON.stringify(comando));
  }

  // una sonda que igual se pierde (un lector común que no la ve) deja un renglón «sin-sonda», una vez por día
  const sinSondas = (c, o) => {
    const x = sinPrevia(c, o);
    return { ...x, comandos: x.comandos.filter((k) => !/^__sonda_/.test(String(k.programa))) };
  };
  const r = con('cd x && R=/a; cp f $R/y', (c) => { CV.expandirRuta(c, '$R/y', { env: {} }); CV.expandirRuta(c, '$R/y', { env: {} }); }, sinSondas);
  assert.deepStrictEqual(r.renglones.map((x) => [x.medido, x.motivo]), [[false, 'sin-sonda']], JSON.stringify(r.renglones));

  // un valor armado con una clave escrita en el mismo comando tampoco llega en claro
  for (const derivada of [['hun', 'ter2pw'].join(''), ['ab', 'c123'].join('')]) {
    const der = con(`PASS=${derivada}; cd x && T=pre-$PASS; cp f $T/y`, (c) => CV.expandirRuta(c, '$T/y', { env: {} }));
    assert.ok(der.renglones.length >= 1, JSON.stringify(der.renglones));
    assert.ok(!der.texto.includes(derivada), der.texto);
  }
  // un valor de menos de 4 letras no se cambia por su nombre (`BYPASS=1` no reescribe cada `1`)
  const corto = con('BYPASS=1; cd x && R=/a1; cp f $R/y', (c) => CV.expandirRuta(c, '$R/y', { env: {} }));
  assert.ok(corto.renglones.some((x) => x.nuevo === '/a1'), JSON.stringify(corto.renglones));

  // un valor corto del ambiente se nombra sólo como palabra entera: `CI=true` no reescribe el `true` de la sentencia
  const antesCi = process.env.CI;
  process.env.CI = 'true';
  try {
    const ci = con('true && R=/a; cp f $R/y', (c) => CV.asignaciones(c));
    assert.ok(ci.renglones.every((x) => !String(x.sentencia).includes('$CI')), JSON.stringify(ci.renglones));
    const pegado = con('cd x && R=/atrue1; cp f $R/y', (c) => CV.expandirRuta(c, '$R/y', { env: { CI: 'true' } }));
    assert.ok(pegado.renglones.some((x) => x.nuevo === '/atrue1'), JSON.stringify(pegado.renglones));
  } finally { if (antesCi === undefined) delete process.env.CI; else process.env.CI = antesCi; }

  // el tapador: cada archivo del arnés que carga command-replay.js está en la lista que se busca en el disco
  const guion = `const M = require('module'); const path = require('path'); const vistos = new Set(); const orig = M._load;
    M._load = function (p, padre, ...r) { try { vistos.add(M._resolveFilename(p, padre)); } catch {} return orig.call(this, p, padre, ...r); };
    require(process.argv[1]); process.stdout.write(JSON.stringify([...vistos]));`;
  const sal = spawnSync(process.execPath, ['-e', guion, path.join(RAIZ_ARNES, 'scripts', 'tools', 'command-replay.js')], { encoding: 'utf8', timeout: 30000 });
  assert.strictEqual(sal.status, 0, sal.stderr);
  const delArnes = JSON.parse(sal.stdout).filter((f) => f.startsWith(RAIZ_ARNES + path.sep)).map((f) => path.relative(RAIZ_ARNES, f).split(path.sep).join('/'));
  const DUAL = require(path.join(SCRIPTS, 'lib', 'command-vars-dual.js'));
  assert.deepStrictEqual(delArnes.filter((f) => !DUAL.PIEZAS_DEL_TAPADOR.includes(f)), [], 'piezas del tapador que no se buscan en el disco');
});
