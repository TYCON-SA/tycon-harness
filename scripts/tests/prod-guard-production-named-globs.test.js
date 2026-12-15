'use strict';
/**
 * prod-guard-production-named-globs.test.js — un registro local con «production» en el nombre no es una escritura
 * sobre producción. Un bucle que guarda la salida de cada prueba en un archivo local,
 * `for f in scripts/tests/production-*.test.js; do node "$f" > "t-$(basename $f).log"; done`, pasa: el comodín empieza
 * con «production» pero no puede casar con ningún nombre protegido, y se trata como el nombre literal que sólo EMPIEZA
 * con production (X7). Sin esto, el freno lo frena con «ESCRIBE sobre un nombre que arma una sustitución».
 *
 * Lo que sigue frenando: un comodín que sí puede casar con un nombre protegido (en cualquiera de las formas que el
 * freno ya lee: `?`, llaves, alternativas y calificadores de zsh, mayúsculas), un comodín dentro de una carpeta
 * protegida, la sustitución que nombra un archivo protegido, y la carpeta de trabajo en la raíz del pipeline.
 *
 * stable-data: casas de juguete en la carpeta temporal; HOME falso. Los nombres protegidos se arman por partes.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const GUARD = path.join(ROOT, 'scripts', 'hooks', 'prod-access-guard.js');
const PROD = 'production';
const IDX = `${PROD}-index`;
const T = ['.', 'tycon'].join('');

function mundo(t) {
  const c = casaDePrueba('prod-globs');
  t.after(c.limpiar);
  const casa = fs.realpathSync(c.home);
  const pipeline = path.join(casa, '.claude', `${T}-pipeline`);
  const estado = path.join(casa, T, 'state');
  const repo = path.join(fs.realpathSync(c.dir), 'repo');
  for (const d of [pipeline, estado, path.join(repo, 'scripts', 'tests')]) fs.mkdirSync(d, { recursive: true });
  return { casa, pipeline, estado, repo, env: c.env };
}

function decide(m, command, cwd = m.repo) {
  const ev = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd, session_id: 'globs' });
  const r = spawnSync(process.execPath, [GUARD], { input: ev, env: m.env, encoding: 'utf8', timeout: 20000 });
  return { frena: r.status === 2, status: r.status, err: r.stderr || '' };
}
const motivo = (r) => r.err.split('\n').filter((l) => /Motivo/.test(l)).join(' ').slice(0, 240);

// 🔴 Falla con: el freno tomaba el registro local de un bucle sobre las pruebas del freno por una escritura sobre
// producción (T-1067)
test('RegistroLocal_ComodinProductionSinNombreProtegido_Pasa @fix-T-1067', (t) => {
  const m = mundo(t);
  for (const cmd of [
    `for f in scripts/tests/${PROD}-*.test.js; do node "$f" > "t-$(basename "$f").log"; done`,
    `for f in scripts/tests/${PROD}-*.test.js; do node "$f" 2>&1 | tee "t-$(basename "$f").log"; done`,
  ]) {
    const r = decide(m, cmd);
    assert.ok(!r.frena, `pasa: ${cmd}\n${motivo(r)}`);
  }
});

test('ComodinQuePuedeSerProtegido_SigueFrenando @fix-T-1067', (t) => {
  const m = mundo(t);
  for (const cmd of [
    // el comodín casa con el índice o la memoria
    `for f in ${PROD}-*; do echo x > "t-$(basename $f).log"; done`,
    `rm "$(ls ${PROD}-*)"`,
    `rm "$(ls ${PROD.toUpperCase()}-*.JSON)"`,
    `rm "$(ls ${IDX}.js?n)"`,
    `rm "$(ls ${PROD}-{index,x}.json)"`,
    `rm "$(ls ${PROD}-(index|memory).json)"`,
    `rm "$(ls ${IDX}.json(N))"`,
    `rm "$(ls ${PROD}*)"`,
    // una clase de POSIX, que la comparación con los nombres protegidos no lee, y una alternativa de zsh
    `rm "$(ls ${IDX}.[[:alpha:]]son)"`,
    `ls /tmp/${PROD}-[[:alpha:]]*.json | xargs rm`,
    `rm "$(ls /tmp/${PROD}-(index|memory).json*)"`,
    // el nombre protegido escrito entero dentro de la sustitución
    `rm "$(echo ~/.claude/${T}-pipeline/${IDX}.json)"`,
    `F=$(echo ~/.claude/${T}-pipeline/${IDX}.json); rm -f "$F"`,
  ]) {
    const r = decide(m, cmd);
    assert.ok(r.frena, `frena: ${cmd}`);
  }
});

test('ComodinEnCarpetaProtegida_SigueFrenando @fix-T-1067', (t) => {
  const m = mundo(t);
  // el comodín vive en una carpeta protegida: su carpeta lo pone en alcance, no su nombre
  for (const cmd of [
    `rm -rf "$(dirname ~/${T}/${PROD}-*.bak)"`,
    `echo x > "$(ls ~/.claude/${T}-pipeline/${PROD}-*.test.js)"`,
    // una carpeta con comodines o desconocida puede ser la del estado, y en la del estado el destino puede ser el índice
    `rm -rf "$(dirname ~/${T}/*/${PROD}-*.bak)"`,
    `cd "$D" && echo x > "$(ls ./${PROD}-*.bak | sed 's/.bak$//')"`,
    `echo x > "$(ls ${m.estado}/${PROD}-*.bak | sed 's/.bak$//')"`,
    // adentro de un árbol protegido, o en una carpeta que lo contiene: con `dirname` la salida sube hasta él
    `rm -rf "$(dirname "$(dirname ~/${T}/foo/${PROD}-*.bak)")"`,
    `rm -rf "$(dirname ~/${T}/state/x/${PROD}-*.bak)/.."`,
    `rm -rf "$(dirname "$(dirname ~/.claude/${T}-pipeline/sub/${PROD}-*.bak)")"`,
    `rm -rf "$(dirname ~/.claude/${PROD}-*.bak)"`,
    `rm -rf "$(dirname ~/${PROD}-*.bak)"`,
    // la excepción es sólo para `basename`: otro programa (`dirname`, con la casa escrita en mayúsculas), una opción, o un
    // sufijo que al quitarlo deja un nombre protegido, siguen frenando
    `rm -rf "$(dirname ${m.casa.toUpperCase()}/${PROD}-*.bak)"`,
    `echo x > "$(basename -a /tmp/${PROD}-*.bak)"`,
    `cd ${m.estado} && echo x > "$(basename /tmp/${IDX}.json*.bak .bak)"`,
    `ls /tmp/${PROD}-*.bak | xargs rm`,
    // `basename` con algo después en la sustitución, su salida transformada en una variable, redefinido, o con un comodín
    // escrito que puede expandirse a dos nombres (el segundo sería el sufijo)
    `cd ${m.estado} && echo x > "$(basename /tmp/${PROD}-*.bak | sed 's/.bak$//')"`,
    `cd ${m.estado} && for f in /tmp/${PROD}-*.bak; do g=$(basename "$f"); echo x > "\${g%.bak}"; done`,
    `basename(){ echo x; }; for f in /tmp/${PROD}-*x; do echo x > "$(basename $f)"; done`,
    `cd ${m.estado} && echo x > "$(basename /tmp/${PROD}-*x)"`,
    `cd ${m.estado} && for f in /tmp/${PROD}-*x; do f=/tmp/${PROD}-*x; echo x > "$(basename $f)"; done`,
    // la variable del bucle reasignada sin `f=`: cualquier otra aparición suya, o una orden que asigna por nombre
    `cd ~ && for f in /tmp/${PROD}-*.x; do printf -v f %s ~/${T}; rm -rf "$(basename $f)"; done`,
    `cd ~ && for f in /tmp/${PROD}-*.x; do for f in ~/${T}; do rm -rf "$(basename $f)"; done; done`,
    `cd ~ && for f in /tmp/${PROD}-*.x; do : "\${f:=x}"; rm -rf "$(basename $f)"; done`,
    `cd ~ && for f in /tmp/${PROD}-*.x; do mapfile -t f < <(echo ~/${T}); rm -rf "$(basename $f)"; done`,
    `cd ~ && for f in /tmp/${PROD}-*.x; do g=f; eval "$g=~/${T}"; rm -rf "$(basename $f)"; done`,
    // `$f` sin comillas (un nombre con espacios se parte y `basename` toma el primer pedazo) o un `IFS` cambiado; la forma
    // sin comillas del registro local sigue frenando como en main: con comillas pasa
    `cd ~ && for f in /tmp/${PROD}-*.x; do rm -rf "$(basename $f)"; done`,
    `cd ~ && IFS=b; for f in /tmp/${PROD}-*bak; do rm -rf "$(basename "$f")"; done`,
    `cd ${m.estado} && for f in scripts/tests/${PROD}-*.test.js; do node "$f" > "$(basename $f)"; done`,
    // el texto pegado a la sustitución completa un nombre protegido (tercera vuelta del pase); por una variable, la
    // asignación pudo pegarle texto: la forma `n=$(basename "$f" .js); … "$n.log"` sigue frenando como en main
    `cd ${m.estado} && for f in /tmp/${PROD}-ind?x; do rm "$(basename "$f").json"; done`,
    `cd ${m.estado} && for f in /tmp/${PROD}-ind?x.js; do echo hi > "$(basename "$f" .js).json"; done`,
    `cd ${m.estado} && for f in /tmp/${PROD}-?; do rm "$(basename "$f")ndex.json"; done`,
    `for f in /tmp/${PROD}-?ndex.test.js; do rm "$(basename "$f" .test.js).json"; done`,
    `cd ${m.estado} && for f in /tmp/${PROD}-i*; do g=$(basename "$f"); rm "$g"ndex.json; done`,
    `cd ${m.estado} && for f in /tmp/${PROD}-i*; do rm \`basename "$f"\`ndex.json; done`,
    // la palabra de afuera sin comillas: un nombre con espacios se parte y una de las palabras puede ser protegida
    `cd ${m.estado} && for f in /tmp/${PROD}-*.x; do rm t-$(basename "$f").log; done`,
    // cada orden que asigna por nombre quita la excepción
    ...['read f', 'declare f=x', 'local f=x', 'export f=x', 'let f=1', '((f=1))', 'source ./x', '. ./x', 'getopts a f', 'readonly f']
      .map((o) => `cd ~ && for f in /tmp/${PROD}-*.x; do ${o}; rm -rf "$(basename "$f")"; done`),
  ]) assert.ok(decide(m, cmd).frena, `frena: ${cmd}`);
  // con la carpeta de trabajo en la raíz del pipeline, el destino mismo puede ser el índice
  for (const cmd of [
    `echo x > "$(ls ${PROD}-*.bak | sed 's/.bak$//')"`,
    `cp a "$(ls ${PROD}-*.bak | sed 's/.bak$//')"`,
  ]) assert.ok(decide(m, cmd, m.pipeline).frena, `frena en la raíz del pipeline: ${cmd}`);
});

// 🔴 Falla con: un nombre protegido deletreado con comodines (`[p]roduction-index.json`) o un comodín en la carpeta del
// estado (`*-index.json`) borraban el índice de producción sin que el freno lo viera (T-1069)
test('NombreProtegidoDeletreadoConComodines_Frena @fix-T-1069', (t) => {
  const m = mundo(t);
  const e = m.estado;
  for (const [cmd, cwd] of [
    [`rm ${e}/[p]roduction-index.json`],
    [`rm ${e}/produc[ct]ion-index.json`],
    [`rm ${e}/p?oduction-memory.json`],
    [`rm ${e}/[!q]roduction-firewall.json`],
    [`rm ${e}/[Pp][Rr]oduction-index.json`],
    [`rm ${e}/*-index.json`],
    [`rm ${e}/*.json`],
    [`rm ${e}/*-memory.*`],
    [`cd ${e} && rm [p]roduction-index.json`],
    [`rm *-firewall.json`, e],
    [`echo x > ${e}/[p]roduction-index.json`],
    [`rm "$(ls ${e}/[p]roduction-*)"`],
    [`rm "$(ls ${e}/*-index.json)"`],
    // clases que se leían mal: un `]` adentro, una clase de POSIX, un `!` escapado (no niega)
    [`rm ${e}/[]p]roduction-index.json`],
    [`rm ${e}/[[:alpha:]]roduction-index.json`],
    [`rm ${e}/[\\!p]roduction-index.json`],
    [`rm "$(ls ${PROD}-[]i]ndex.json)"`],
    [`ls ${PROD}-[[:alpha:]]ndex.json | xargs rm`],
    // una carpeta con comodines puede ser la del estado
    [`rm -rf "$(dirname ~/${T}/*/${PROD}-*.bak)"`],
    // una carpeta desconocida, aunque la palabra traiga barras
    [`cd "$D" && echo x > "$(ls ./${PROD}-*.bak | sed 's/.bak$//')"`],
    // la negación con otra mayúscula sí casa en el shell; la variable adentro de la clase no se lee
    [`rm ${e}/[!P]roduction-index.json`],
    [`X=p; rm ${e}/[$X]roduction-index.json`],
    [`rm ${e}/["p"]roduction-index.json`],
    // un `]` entre comillas o dentro de `${…}` no cierra la clase
    [`rm ${e}/["]"p]roduction-index.json`],
    [`a=(p); rm ${e}/[\${a[0]}]roduction-index.json`],
    // una clase larga se lee entera, sin tope
    [`rm ${e}/p[r${'A'.repeat(600)}]oduction-index.json`],
    [`X=p[r${'A'.repeat(600)}]oduction-index.json; rm ${e}/$X`],
    [`rm -rf .tyco[n${'A'.repeat(600)}]`, m.casa],
    // un patrón guardado en una variable tiene sus comillas como letras: no unen dos clases
    [`X=[p\\"]roduction-index.jso[n\\"]; rm ${m.pipeline}/$X`],
    [`X=[p\\"]roduction-index.jso[n\\"]; rm ${e}/$X`],
    [`X=[p\\$\\(]roduction-index.jso[n\\)]; rm ${e}/$X`],
    // con una expansión o comillas adentro, la clase es cualquier letra y la lectura sigue: ve las barras de una variable
    // o de unas llaves que vienen después
    [`D=/../${T}; rm -rf sr["c"]$D`, m.repo],
    [`rm -rf sr["c"]{/../${T},x}`, m.repo],
    [`rm ["p"]roduction-index.json`],
    [`rm prod["u"]ction-index.json`],
    // una clase no cruza una barra (escrita, escapada o entre comillas): son dos carpetas, y con dos `..` se vuelve a la
    // raíz de .tycon
    [`mkdir -p '${T}/x[]/y]' && rm ${T}/x[\\]/y]/../../${PROD}.json`, m.repo],
    [`rm ${T}/x["]"/y]/../../${PROD}.json`, m.repo],
    [`cd ${T}/x[\\]/y]/../.. && rm ${PROD}.json`, m.repo],
    // zsh sí cierra una clase con una barra adentro: `.tyco[n/]` es `.tycon`
    [`rm -rf ${T.slice(0, -1)}[n/]`, m.casa],
    [`rm ${e}/[p/]roduction-index.json`],
    // si la lectura de bash del tramo sale ilegible, queda la de zsh
    [`rm -rf .tyc[o/${'{a},b}'.repeat(7)}x]n`, m.casa],
    // el shell expande las llaves antes de leer los corchetes: la clase cierra distinto en cada alternativa
    [`rm -rf ${T.slice(0, -1)}[n{a],b]}`, m.casa],
    [`rm -rf ${T.slice(0, -1)}[{m..o}]`, m.casa],
    [`rm ${e}/[p{a],b]}roduction-index.json`],
    // llaves que no se pueden expandir como texto (las de bash 3.2, o demasiadas): ilegible, frena
    [`rm -rf ${T.slice(0, -2)}[o{a},b}x]n`, m.casa],
    [`rm -rf ${T.slice(0, -1)}[${'{a,b}'.repeat(10)}n]`, m.casa],
    // sin expandir, la lectura de siempre sigue viendo la carpeta escrita después de un `..`
    [`mkdir -p src && rm -rf sr[c{a},b}x]/../${T}`, m.casa],
    [`mkdir -p src && rm -rf sr[c${'{a,b}'.repeat(9)}]/../${T}`, m.casa],
    // una llave que abre antes del corchete: una alternativa arma la clase
    [`rm -rf ${T.slice(0, -1)}{[n,y}]`, m.casa],
    // zsh expande la variable antes que las llaves: la lectura de siempre sigue contando
    [`X=${T.slice(0, -1)}; mkdir -p src && rm -rf sr[c]/../$X{n,n}`, m.casa],
    // llaves que no se pueden expandir en una carpeta anterior (que puede salir vacía), y en el estado con otro programa
    [`rm -rf ./${'{,}'.repeat(7)}/${T.slice(0, -1)}{[n,[n}]`, m.casa],
    [`chmod 000 ${e}/{[p,[p}]roduction-index.json${'{,}'.repeat(6)}`],
    // una barra dentro de unas llaves que no sale en la alternativa, con un `..` después
    [`mkdir -p ${T}/zx && rm -f ${T}/${'{,}'.repeat(6)}z[x{a],/a]}/../${PROD}.json`, m.repo],
    [`rm ${e}/["\$(echo "p]")"]roduction-index.json`],
    [`rm ${e}/[\`echo ]\`p]roduction-index.json`],
    // zsh no lee `[.x.]`: para él la clase cierra en el primer `]`, aunque más adelante haya un `.]` (revisión de Fable)
    [`rm ${e}/[p[.]roduction-index[.]json`],
    [`mv ${e}/[p[.]roduction-memory[.]json /tmp/x`],
    [`rm ${T}/[p[.]roduction[.]json`, m.repo],
    [`rm ${T}/[p[.]roduction.jso[n.]`, m.repo],
    // el `.]` que cae adentro de una expansión no cierra la clase; las clases de POSIX no gastan el tope de lecturas
    [`rm ${e}/[p[.]roduction-index.json\${nada+.]]}`],
    [`rm ${'[[:alpha:]]'.repeat(7)}ion-index.json`],
    // fuera de la carpeta del estado cuenta el nombre, como el literal
    [`rm [p]roduction-index.json`],
    [`rm ${m.repo}/produc[ct]ion-memory.json`],
    [`rm "$(ls [p]roduction-*)"`],
  ]) {
    const r = decide(m, cmd, cwd);
    assert.ok(r.frena, `frena: ${cmd}${cwd ? ` (en ${cwd})` : ''}`);
  }
});

test('ComodinCualquiera_SigueSinFrenar @fix-T-1069', (t) => {
  const m = mundo(t);
  const e = m.estado;
  for (const [cmd, cwd] of [
    // un `*` antes de completar la palabra es un comodín cualquiera fuera de la carpeta del estado
    [`rm product*`],
    [`rm *`],
    [`rm *-index.json`],
    // deletreado, pero no casa con ningún nombre protegido
    [`rm [p]roduction-notas.txt`],
    [`rm ??????????.json`],
    // (un bucle sobre `[p]roduction-*` con su registro local no va acá: la excepción de T-1067 es sólo para `*` y `?`, y
    // con una clase frena, del lado seguro)
    // en la carpeta del estado, lo que no casa con el índice, la memoria ni el firewall
    [`rm ${e}/*.log`],
    [`rm ${e}/session-*.json`],
    [`rm -f *.lock`, e],
    // llaves dentro de una clase que no nombran nada protegido
    [`rm -f build/[ab{c,d}]x.o`],
    [`rm -f x[{1..3}].log`],
    [`rm -f logs/${'[[:digit:]]'.repeat(4)}-${'[[:digit:]]'.repeat(2)}-${'[[:digit:]]'.repeat(2)}.log`],
    [`rm -f ${e}/${'[[:digit:]]'.repeat(4)}-${'[[:digit:]]'.repeat(2)}.log`],
  ]) {
    const r = decide(m, cmd, cwd);
    // salida 0 y no sólo «no frenó»: un freno que se cae (1) o se cuelga (null) también «no frena»
    assert.strictEqual(r.status, 0, `pasa: ${cmd}${cwd ? ` (en ${cwd})` : ''}\n${motivo(r)}`);
  }
});

// 🔴 Falla con: una palabra de `[:` repetido sin cerrar hacía que el lector buscara su cierre otra vez en cada uno, y el
// freno se pasaba de su reloj (T-1069). Y con clases con barra seguidas (`[a/][a/]…`), que zsh y bash leen distinto:
// cada una leía el resto dos veces, y con veinte el freno tardaba más de medio minuto (revisión de Fable)
test('ClaseSinCerrarRepetida_DecideATiempo @fix-T-1069', (t) => {
  const m = mundo(t);
  for (const w of ['[:'.repeat(8000), `${'[:'.repeat(8000)}]`, `${'[:'.repeat(8000)}\\]`, `${'[a'.repeat(8000)}\\]`, '[[:a]'.repeat(6000), '[a/]'.repeat(20), `build/${'[a/]'.repeat(20)}`]) {
    const t0 = Date.now();
    const r = decide(m, `rm -f ${w} ~/${T}/state/${IDX}.json`);
    const ms = Date.now() - t0;
    assert.ok(r.frena, `frena: el índice sigue nombrado (${w.slice(-4)})`);
    assert.ok(ms < 4000, `decide en menos de 4 s (tardó ${ms} ms con ${w.slice(-4)})`);
  }
  // sin nada protegido, las clases con barra seguidas pasan: pasado el tope no se leen, y fuera del alcance eso no frena
  const t0 = Date.now();
  const r = decide(m, `rm -f build/${'[a/]'.repeat(20)}.o`);
  const ms = Date.now() - t0;
  assert.strictEqual(r.status, 0, `pasa: clases con barra seguidas\n${motivo(r)}`);
  assert.ok(ms < 4000, `decide en menos de 4 s (tardó ${ms} ms con clases con barra seguidas)`);
});
