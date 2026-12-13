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
  return { frena: r.status === 2, err: r.stderr || '' };
}
const motivo = (r) => r.err.split('\n').filter((l) => /Motivo/.test(l)).join(' ').slice(0, 240);

// 🔴 Falla con: el freno tomaba el registro local de un bucle sobre las pruebas del freno por una escritura sobre
// producción (T-1067)
test('RegistroLocal_ComodinProductionSinNombreProtegido_Pasa @fix-T-1067', (t) => {
  const m = mundo(t);
  for (const cmd of [
    `for f in scripts/tests/${PROD}-*.test.js; do node "$f" > "t-$(basename $f).log"; done`,
    `for f in scripts/tests/${PROD}-*.test.js; do node "$f" > "t-$(basename "$f").log"; done`,
    `for f in scripts/tests/${PROD}-*.test.js; do n=$(basename "$f" .js); node "$f" > "$n.log"; done`,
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
    [`for f in scripts/tests/[p]roduction-*.test.js; do node "$f" > "t-$(basename $f).log"; done`],
    // en la carpeta del estado, lo que no casa con el índice, la memoria ni el firewall
    [`rm ${e}/*.log`],
    [`rm ${e}/session-*.json`],
    [`rm -f *.lock`, e],
    // llaves dentro de una clase que no nombran nada protegido
    [`rm -f build/[ab{c,d}]x.o`],
    [`rm -f x[{1..3}].log`],
  ]) {
    const r = decide(m, cmd, cwd);
    assert.ok(!r.frena, `pasa: ${cmd}${cwd ? ` (en ${cwd})` : ''}\n${motivo(r)}`);
  }
});

// 🔴 Falla con: una palabra de `[:` repetido sin cerrar hacía que el lector buscara su cierre otra vez en cada uno, y el
// freno se pasaba de su reloj (T-1069)
test('ClaseSinCerrarRepetida_DecideATiempo @fix-T-1069', (t) => {
  const m = mundo(t);
  for (const w of ['[:'.repeat(8000), `${'[:'.repeat(8000)}]`, `${'[:'.repeat(8000)}\\]`, `${'[a'.repeat(8000)}\\]`, '[[:a]'.repeat(6000)]) {
    const t0 = Date.now();
    const r = decide(m, `rm -f ${w} ~/${T}/state/${IDX}.json`);
    const ms = Date.now() - t0;
    assert.ok(r.frena, `frena: el índice sigue nombrado (${w.slice(-4)})`);
    assert.ok(ms < 4000, `decide en menos de 4 s (tardó ${ms} ms con ${w.slice(-4)})`);
  }
});
