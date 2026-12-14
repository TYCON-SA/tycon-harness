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
