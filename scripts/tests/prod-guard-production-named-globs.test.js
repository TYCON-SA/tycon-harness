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
const os = require('os');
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
/**
 * Lo que carga el freno con `--require` para leer las rutas como Node en Windows, también en la Mac y en Linux: la
 * plataforma es `win32`, `path` es el de Windows y el disco de la máquina se ve adentro de la unidad `C:` (`/tmp/x` es
 * `C:\tmp\x`). El cargador de módulos sigue con el `path` de la máquina: lo cambiado lo ve sólo el código que pide
 * `path`, `fs` u `os`. No es una prueba: se escribe en la carpeta de la casa de prueba y se carga en el proceso del freno.
 */
function simuladorDeWindows() {
  const Module = require('module');
  const os = require('os');
  const WIN = require('path').win32;
  const enDisco = (p) => (typeof p === 'string' && /^(?:[A-Za-z]:)?[\\/]/.test(p) ? p.replace(/^[A-Za-z]:/, '').split('\\').join('/') : p);
  const comoWindows = (p) => (typeof p === 'string' && p.startsWith('/') ? `C:${p.split('/').join('\\')}` : p);
  const fs = { ...require('fs') };
  for (const n of ['statSync', 'lstatSync', 'readFileSync', 'readdirSync', 'existsSync', 'openSync', 'accessSync', 'writeFileSync', 'appendFileSync', 'mkdirSync', 'unlinkSync', 'rmSync']) {
    const real = fs[n];
    fs[n] = (p, ...resto) => real(enDisco(p), ...resto);
  }
  const { realpathSync } = fs;
  fs.realpathSync = (p, ...resto) => comoWindows(realpathSync(enDisco(p), ...resto));
  fs.realpathSync.native = (p, ...resto) => comoWindows(realpathSync.native(enDisco(p), ...resto));
  Object.defineProperty(process, 'platform', { value: 'win32' });
  const casa = os.homedir();
  const temporal = os.tmpdir();
  const osDeWindows = { ...os, homedir: () => process.env.USERPROFILE || comoWindows(casa), tmpdir: () => process.env.TEMP || comoWindows(temporal) };
  const CAMBIADOS = { path: WIN, 'node:path': WIN, fs, 'node:fs': fs, os: osDeWindows, 'node:os': osDeWindows };
  const cargar = Module._load;
  Module._load = function load(pedido, ...resto) {
    return Object.prototype.hasOwnProperty.call(CAMBIADOS, pedido) ? CAMBIADOS[pedido] : cargar.call(this, pedido, ...resto);
  };
  // un `require(path.join(__dirname, …))` arma la ruta con `\`: se busca donde está
  const resolver = Module._resolveFilename;
  Module._resolveFilename = function resolveFilename(pedido, ...resto) { return resolver.call(this, enDisco(pedido), ...resto); };
}
const DE_WINDOWS = process.platform === 'win32';
/** Una ruta de esta máquina escrita como en Windows: con la letra del disco y `\`. En Windows, tal cual. */
const w = (p) => (DE_WINDOWS ? p : `C:${p.split('/').join('\\')}`);
/** La misma, con `/`: como la escribe quien corre el comando en el bash de Git. */
const b = (p) => w(p).split('\\').join('/');
/** El entorno del freno con la casa y la temporal dadas, y el simulador cargado fuera de Windows. */
function entornoDeWindows(t, env, casa, temporal = fs.realpathSync(os.tmpdir())) {
  // casa-de-prueba: la casa ya es la del mundo de prueba; acá sólo se reescribe como la ve Windows (letra y `\`)
  const out = { ...env, HOME: w(casa), USERPROFILE: w(casa), TEMP: w(temporal), TMP: w(temporal) };
  if (DE_WINDOWS) return out;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'simulador-windows-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const simulador = path.join(dir, 'simulador.js');
  fs.writeFileSync(simulador, `'use strict';\n(${simuladorDeWindows.toString()})();\n`);
  return { ...out, NODE_OPTIONS: `--require ${JSON.stringify(simulador)}` };
}
/** El mismo mundo visto desde Windows: la casa y la carpeta de trabajo llegan con la letra del disco y `\`. */
function enWindows(t, m) {
  return { casa: w(m.casa), pipeline: w(m.pipeline), estado: w(m.estado), repo: w(m.repo), env: entornoDeWindows(t, m.env, m.casa) };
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

// 🔴 Falla con: tomar `C:/x` por una ruta relativa y pegarle adelante la carpeta de trabajo, o no partir por carpetas
// una carpeta de trabajo con barras invertidas: el registro local del bucle frenaba, y parado en la carpeta del estado
// el borrado del índice por su nombre pasaba (T-1136)
test('RutasDeWindows_RegistroLocalPasa_LoProtegidoFrena @fix-T-1136', (t) => {
  const m = enWindows(t, mundo(t));
  for (const cmd of [
    `for f in scripts/tests/${PROD}-*.test.js; do node "$f" > "t-$(basename "$f").log"; done`,
    `for f in scripts/tests/${PROD}-*.test.js; do node "$f" 2>&1 | tee "t-$(basename "$f").log"; done`,
  ]) {
    const r = decide(m, cmd);
    assert.ok(!r.frena, `pasa: ${cmd}\n${motivo(r)}`);
  }
  const barras = (p) => p.split('\\').join('/');
  /** `C:\x` como lo escribe el bash de Git: `/c/x`. */
  const gitBash = (p) => `/${barras(p)[0].toLowerCase()}${barras(p).slice(2)}`;
  const catalogo = `${PROD}.json`;
  for (const [cmd, cwd] of [
    [`rm ${barras(m.estado)}/${IDX}.json`],
    [`rm ${IDX}.json`, m.estado],
    [`rm ${IDX}.json`, m.pipeline],
    [`rm ${catalogo}`, `${m.casa}\\${T}`],
    [`cd ${barras(m.casa)}/${T} && rm ${catalogo}`],
    [`rm -rf ~/${T}`],
    [`rm -rf "$(dirname ~/${T}/${PROD}-*.bak)"`],
    [`rm -rf "$(dirname ${barras(m.casa)}/${T}/*/${PROD}-*.bak)"`],
    // con `\` entre comillas, como la escribe quien copia la ruta de Windows
    [`cd "${m.casa}\\${T}" && rm ${catalogo}`],
    [`echo x > "${m.estado}\\${IDX}.json"`],
    // con barras mezcladas: `\` es un separador en Windows, también detrás de una variable o en una ruta relativa
    [`echo x > "$HOME\\${T}\\${catalogo}"`],
    [`echo x > "${barras(m.casa)}\\${T}\\${catalogo}"`],
    [`rm '${T}\\${catalogo}'`, m.casa],
    // la forma `/c/…` del bash de Git
    [`rm ${gitBash(m.estado)}/${IDX}.json`],
    // `find` desde la raíz de la unidad alcanza el índice
    [`find ${barras(m.casa).slice(0, 3)} -name ${IDX}.json -delete`],
    [`find ${gitBash(m.casa).slice(0, 2)} -name ${IDX}.json -delete`],
  ]) assert.ok(decide(m, cmd, cwd).frena, `frena: ${cmd}${cwd ? ` en ${cwd}` : ''}`);
});

// Las casas de prueba y el laboratorio del pase (prod-guard-test-homes.test.js), en Windows. 🔴 Falla con: tomar `C:/x`
// por una ruta relativa, no contar la carpeta temporal de Windows, o descartarla porque vive adentro de la casa
// (`AppData\Local\Temp`) (T-1136)
test('RutasDeWindows_CasaDePruebaYLaboratorioPasan_LoDeVerdadFrena @fix-T-1136', (t) => {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prod-casas-win-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const casa = path.join(raiz, 'casa');
  const prueba = path.join(raiz, 'lab', 'casa-de-prueba', T);
  const repo = path.join(raiz, 'repo');
  for (const d of [path.join(casa, T, 'state'), path.join(prueba, 'state'), path.join(repo, T), path.join(repo, '.git')]) fs.mkdirSync(d, { recursive: true });
  // el laboratorio de un cazador del pase (hunter-lab.js new), hijo directo de la carpeta temporal
  const lab = path.join(fs.realpathSync(os.tmpdir()), `tycon-lab.win${process.pid}${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(path.join(lab, 'repo', T), { recursive: true });
  t.after(() => fs.rmSync(lab, { recursive: true, force: true }));
  spawnSync('git', ['init', '-q', path.join(lab, 'repo')], { encoding: 'utf8', windowsHide: true });
  fs.writeFileSync(path.join(lab, '.tycon-lab.json'), JSON.stringify({ lab: path.basename(lab) }));
  // la casa de prueba en una temporal que vive adentro de la casa, como `AppData\Local\Temp` en un Windows de verdad
  const temporalEnCasa = path.join(casa, 'AppData', 'Local', 'Temp');
  const adentro = path.join(temporalEnCasa, 'otra', 'casa-de-prueba', T);
  fs.mkdirSync(adentro, { recursive: true });
  const CAT = `${PROD}.json`;
  const juzga = (command, temporal, laCasa = casa) => {
    const ev = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: w(raiz), session_id: 'casas-win' });
    const env = entornoDeWindows(t, { ...process.env, TYCON_REPOS_ROOT: w(path.join(raiz, 'repos')) }, laCasa, temporal);
    const r = spawnSync(process.execPath, [GUARD], { input: ev, env, encoding: 'utf8', timeout: 20000 });
    return { frena: r.status === 2, err: r.stderr || '' };
  };
  for (const [cmd, temporal] of [
    [`cp README.md ${b(prueba)}/`],
    [`cp README.md ${b(prueba)}/${CAT}`],
    [`cp README.md ${b(prueba)}/state/${IDX}.json`],
    [`printf '{}' > ${b(lab)}/repo/${T}/${CAT}`],
    [`cp README.md ${b(adentro)}/${CAT}`, temporalEnCasa],
  ]) {
    const r = juzga(cmd, temporal);
    assert.ok(!r.frena, `pasa: ${cmd}\n${motivo(r)}`);
  }
  for (const [cmd, temporal] of [
    [`cp README.md ~/${T}/${CAT}`],
    [`cp README.md ~/${T}/${CAT}`, temporalEnCasa],
    [`cp README.md ${b(casa)}/${T}/${CAT}`, temporalEnCasa],
    [`cp README.md ${b(casa)}/${T}/state/${IDX}.json`],
    [`echo x > ${b(repo)}/${T}/${CAT}`],
    // la casa adentro de la carpeta temporal sigue siendo la casa
    [`cp README.md ${b(casa)}/${T}/${CAT}`, raiz],
    // la misma ruta en otra unidad no es la temporal
    [`cp README.md D:${b(prueba).slice(2)}/${CAT}`],
  ]) assert.ok(juzga(cmd, temporal).frena, `frena: ${cmd}${temporal ? ` (temporal ${temporal})` : ''}`);
  // la casa que ES la carpeta temporal (`HOME=/tmp`): lo de la casa sigue siendo de la casa
  for (const cmd of [`cp README.md ${b(raiz)}/${T}/${CAT}`, `echo x > ~/.claude/${T}-pipeline/${IDX}.json`]) {
    assert.ok(juzga(cmd, raiz, raiz).frena, `la casa es la temporal: ${cmd}`);
  }
});
