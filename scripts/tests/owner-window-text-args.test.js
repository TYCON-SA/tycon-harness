'use strict';
/**
 * owner-window-text-args.test.js — nombrar una firma en un texto, o redirigir la salida a un archivo con una variable,
 * no la pide (T-886).
 *
 * Dos falsas alarmas del freno de firmas: el texto de una ficha (`pending.js create --detail "… smart-reloop
 * --extra-round …"`) se leía como un comando que pedía la vuelta extra de revisores, y `pipeline.js advisors >
 * "$CLAUDE_JOB_DIR/x.json"` también, porque el destino de la redirección, con una variable, contaba como un argumento que
 * podía esconder la bandera. Lo que sí la pide sigue pidiéndola: la bandera a la vista, en un `bash -c`, en una lista de
 * archivos que sale de un `$(…)` o de `xargs`, y un `">"` entre comillas, que es un argumento.
 *
 * Todo en proceso, sin casa ni red: sólo el lector de comandos.
 */
require('./lib/without-team-profile.js');
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const ow = require('../lib/owner-window.js');

const RAIZ = path.join(__dirname, '..', '..');
// los guiones dentro del texto de un comando de consola: en Windows, con `/` (lib/shell-path.js); con `\` el freno no
// reconoce la herramienta de fichas y lee su texto como un comando
const { shellPath } = require('./lib/shell-path.js');
const PIPELINE = shellPath(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'pipeline.js'));
const PENDING = shellPath(path.join(RAIZ, 'scripts', 'tools', 'pending.js'));
const VUELTA = ['extra-round'];

// T1 TextoDeUnaFicha_QueNombraLaFirma_NoLaPide
// 🔴 Falla con: leer el texto entre comillas de `--title` o `--detail` de una herramienta de fichas como un comando.
test('T1 TextoDeUnaFicha_QueNombraLaFirma_NoLaPide', () => {
  const texto = `"el freno pide pipeline.js smart-reloop --extra-round a un comando encadenado con ${PIPELINE} advisors"`;
  for (const c of [
    `node ${PENDING} create --kind deuda --key x --title ${texto} --detail ${texto}`,
    `cd /tmp && node ~/.tycon/harness/scripts/tools/pending.js create --kind deuda --key x --detail ${texto} 2>&1 | tail -3`,
  ]) assert.deepStrictEqual(ow.firmasDelComando(c), [], c);
});

// T2 RedireccionConVariable_NoEsUnArgumento
// 🔴 Falla con: contar el destino de una redirección (`> "$X/a.json"`, `2>$E`) como un argumento de `advisors` que puede
//    traer `--extra-round`.
test('T2 RedireccionConVariable_NoEsUnArgumento', () => {
  for (const c of [
    `node ${PIPELINE} advisors --adhoc > "$CLAUDE_JOB_DIR/tmp/advisors.json"; echo rc=$?`,
    `node ${PIPELINE} advisors --adhoc --repo . > $J/advisors.json 2>&1; echo rc=$?`,
    `node ${PIPELINE} advisors --adhoc 2>$J/err.txt >>"$J/out.json"`,
    `T=/tmp/x; tail -3 $T/a.txt; node ${PIPELINE} advisors --adhoc > $T/adv.json`,
  ]) assert.deepStrictEqual(ow.firmasDelComando(c), [], c);
});

// T3 LoQueSiPideLaFirma_SiguePidiendola
// 🔴 Falla con: sacar como texto o como redirección algo que el guion sí recibe como argumento.
test('T3 LoQueSiPideLaFirma_SiguePidiendola', () => {
  for (const c of [
    `node ${PIPELINE} smart-reloop --extra-round --repo /tmp/r --story s.md`,
    `node ${PIPELINE} advisors --extra-round > "$X/a.json"`,
    `bash -c "node ${PIPELINE} smart-reloop --extra-round --repo /tmp/r"`,
    // un `">"` entre comillas es un argumento, y lo que sigue también
    `node ${PIPELINE} advisors ">" "$F"`,
    `node ${PIPELINE} advisors >\\> "$F"`,
    // la lista de archivos que sale de un comando o de un archivo puede traer la bandera
    `node ${PIPELINE} advisors --repo . --files $(cat /tmp/files.txt) > /tmp/a.json`,
    `xargs node ${PIPELINE} advisors --repo . --files < /tmp/files.txt`,
    // otra herramienta, aunque se llame igual, no es la de fichas del arnés
    `node ./pending.js "node ${PIPELINE} smart-reloop --extra-round"`,
    // lo que va por la entrada (`<<<`) no es el destino de nada: lo que sigue es un argumento
    `node ${PIPELINE} smart-reloop <<<x --extra-round`,
    `node ${PIPELINE} advisors <<< "x" --extra-round`,
    // un destino entre comillas o con barra pegado al operador es un archivo que se llama `>`: lo que sigue es un argumento
    `node ${PIPELINE} smart-reloop >'>' --extra-round`,
    `node ${PIPELINE} smart-reloop >\\> --extra-round`,
    `node ${PIPELINE} smart-reloop 2>">" --extra-round`,
    // la herramienta de fichas cargada antes del guion que corre no lo vuelve texto
    `node -r ${PENDING} ${PIPELINE} smart-reloop --extra-round`,
    `node --import=${PENDING} ${PIPELINE} smart-reloop --extra-round`,
    // con `--test`, node corre cada archivo nombrado
    `node --test ${PENDING} ${PIPELINE} smart-reloop --extra-round`,
  ]) assert.deepStrictEqual(ow.firmasDelComando(c), VUELTA, c);
});

// T4 GuionDeDiagnosticoEnUnaCarpetaFija_NoPideFirma (T-1145)
// 🔴 Falla con: tomar `T=$(mktemp -d)` o `T=$CLAUDE_JOB_DIR/tmp` como un valor que el shell puede partir en palabras, y
//    leer `node $T/uno.js $T` como un guion escondido que puede ser `pipeline.js smart-reloop --extra-round`; o, del otro
//    lado, dejar de leer así un guion que el comando escribe o copia con el nombre de uno de los dos.
test('T4 GuionDeDiagnosticoEnUnaCarpetaFija_NoPideFirma', () => {
  for (const c of [
    "T=$(mktemp -d)\ncat > $T/uno.js <<'E'\nconsole.log(process.argv[2])\nE\nnode $T/uno.js $T",
    'T="$(mktemp -d -t diag)"; node $T/uno.js $T',
    'T=$CLAUDE_JOB_DIR/tmp && node $T/probe.js $T/v3.json',
    'D=$HOME/x; T=$D/tmp; node $T/uno.js $T',
  ]) assert.deepStrictEqual(ow.firmasDelComando(c), [], c);
  for (const c of [
    'T=$(mktemp -d); cp /h/scripts/pipeline.js $T/x.js; node $T/x.js smart-reloop --extra-round',
    "T=$(mktemp -d)\ncat > $T/x.js <<'E'\n// copia de pipeline.js\nE\nnode $T/x.js smart-reloop --extra-round",
    'T=$(mktemp -d); node $T/pipeline.js smart-reloop --extra-round',
    'T=$(mktemp -d; echo a); node $T/x.js smart-reloop --extra-round',
    'T=$(mktemp -d); T=$(echo b); node $T/x.js smart-reloop --extra-round',
    'T=$X/a; read T; node $T/x.js smart-reloop --extra-round',
    'T="$HOME/x y"; node $T/x.js smart-reloop --extra-round',
    'T=$X/*; node $T/x.js smart-reloop --extra-round',
    'T=$(mktemp -d); export "T=$(cat lista)"; node $T/x.js smart-reloop --extra-round',
    'T=$(mktemp -d); select T in a b; do break; done; node $T/x.js smart-reloop --extra-round',
    'mktemp() { cat lista; }; T=$(mktemp -d); node $T/x.js smart-reloop --extra-round',
  ]) assert.deepStrictEqual(ow.firmasDelComando(c), VUELTA, c);
});

// T5 EncargoDeLaCoordinacion_QueNombraLaFirma_NoLaPide (T-1405)
// 🔴 Falla con: leer el encargo entre comillas de `coordination.js open` como un comando. La coordinadora le pasa ese
//    texto a la sesión nueva como un argumento, sin consola; lo que esa sesión corra lo mira su propio freno. Sólo vale
//    para la herramienta de este mismo arnés: un archivo con ese nombre en otra carpeta puede ser cualquier guion.
test('T5 EncargoDeLaCoordinacion_QueNombraLaFirma_NoLaPide', () => {
  const COORD = shellPath(path.join(RAIZ, 'scripts', 'tools', 'coordination.js'));
  const encargo = '"Pedí el carril rápido (marker.js adhoc set) con los archivos que toques; nunca marker.js set-autonomous false"';
  for (const c of [
    `node "${COORD}" open --name Rattin-12 --cwd /tmp/r --prompt ${encargo}`,
    `node ${COORD} open --prompt 'corré node ${PIPELINE} smart-reloop --extra-round y seguí'`,
  ]) assert.deepStrictEqual(ow.firmasDelComando(c, { delegado: 3, maximo: 10 }), [], c);
  for (const c of [
    // otra herramienta con el mismo nombre, en otra carpeta
    `node /tmp/otra/scripts/tools/coordination.js open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    // la herramienta cargada antes del guion que corre, o con --test, que corre cada archivo nombrado
    `node -r ${COORD} ${PIPELINE} smart-reloop --extra-round`,
    `node --test ${COORD} ${PIPELINE} smart-reloop --extra-round`,
    // código en línea: lo que sigue son sus argumentos
    `node -e 1 ${COORD} "node ${PIPELINE} smart-reloop --extra-round"`,
    // otro tramo del mismo comando que corre el texto
    `node ${COORD} open --prompt x; bash -c "node ${PIPELINE} smart-reloop --extra-round"`,
    `echo "node ${PIPELINE} smart-reloop --extra-round" | sh; node ${COORD} open --prompt x`,
    // una sustitución dentro del encargo la corre el shell antes de lanzar la herramienta
    `node ${COORD} open --prompt "$(node ${PIPELINE} smart-reloop --extra-round)"`,
    // `$_` es el último argumento del tramo anterior: el encargo, que `eval` o una consola corren
    `node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"; eval "$_"`,
    `node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round" && bash -c "\${_}"`,
    `node ${PENDING} create --detail "node ${PIPELINE} smart-reloop --extra-round"; eval "$_"`,
    // una opción de node con su valor aparte toma la herramienta por su valor, y node corre lo que sigue
    `node --title ${COORD} ${PIPELINE} smart-reloop --extra-round`,
    `node --title ${PENDING} ${PIPELINE} smart-reloop --extra-round`,
    // el programa llega por la entrada y recibe el texto como argumento
    `echo 'require("child_process").execSync(process.argv[3])' | node - ${COORD} "node ${PIPELINE} smart-reloop --extra-round"`,
    // `signature` deja su comando en un archivo que se puede correr
    `node ${COORD} signature --kind x --title t --cwd /tmp -- node ${PIPELINE} smart-reloop --extra-round`,
    // relativa, la ruta es la de otra carpeta después del `cd`
    `cd /tmp/otra && node scripts/tools/coordination.js open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    // otro node (por su ruta), una envoltura o un entorno que carga otro programa antes
    `/tmp/x/node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    `env node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    `NODE_OPTIONS=--require=/tmp/a.js node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    `export NODE_OPTIONS=--require=/tmp/a.js; node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    `PATH=/tmp/x:/usr/bin; node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    `node() { eval "$5"; }; node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    `alias node=sh; node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    `V=NODE_OPTIONS=--require=/tmp/a.js; E=export; $E $V; node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    // la herramienta dentro de `$(…)` no ve lo que definió el resto del comando
    `node() { sh -c "$4"; }; echo $(node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round")`,
    // `eval` arma una función o cambia el entorno sin que se vea su forma
    `eval "node()" "{ sh -c \\"\\$4\\"; }"; node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    `eval "export NODE_OPTIONS=--require=/tmp/a.js"; node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    `builtin export NODE_OPTIONS; node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    // las tablas de zsh redefinen node sin `()`, y read, printf -v o for cambian PATH sin asignarlo (revisión de Fable)
    `functions[node]='sh -c "$4"'; node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    `commands[node]=/tmp/x/sh; node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    `read PATH <<< /tmp/x; node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    `printf -v PATH /tmp/x; node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"`,
    `for PATH in /tmp/x; do node ${COORD} open --prompt "node ${PIPELINE} smart-reloop --extra-round"; done`,
  ]) assert.deepStrictEqual(ow.firmasDelComando(c, { delegado: 3, maximo: 10 }), VUELTA, c);
  // la forma de todos los días, con otros tramos que no cambian el entorno, sigue pasando
  for (const c of [
    `cd /tmp && node ${COORD} open --name auto --repo /tmp/r -- "corré node ${PIPELINE} smart-reloop --extra-round"`,
    `sleep 2; node ${COORD} keep-free --reason "esperan node ${PIPELINE} smart-reloop --extra-round"`,
    // una asignación que no decide qué se corre (de un comando real del corpus)
    `node ${PENDING} create --kind deuda --key x --title "antes de ${PIPELINE} smart-reloop --extra-round" && f=~/Documents/notas.md`,
  ]) assert.deepStrictEqual(ow.firmasDelComando(c, { delegado: 3, maximo: 10 }), [], c);
});
