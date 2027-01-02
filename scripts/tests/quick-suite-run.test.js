'use strict';
// stable-data: las suites de laboratorio anotan la hora para ver si dos se solapan; no comparan fechas.

/**
 * quick-suite-run.test.js — la suite rápida del arranque no traba la máquina.
 *
 * El aplicador corre en cada arranque de cada sesión, y con él unas suites de las skills. Corrían enteras cada vez, con
 * un proceso por suite y sin candado: medido en una Mac, 15 s y 440 MB por arranque; cinco sesiones que abren juntas,
 * treinta procesos. Lo que sostiene esta suite, contra `scripts/lib/quick-suite-run.js` de verdad:
 *   · versión: con lo mismo en disco, una suite que ya salió verde no se vuelve a correr; si cambia un archivo, sí;
 *     si salió roja o la cortaron, el arranque siguiente la vuelve a correr (un corte no la deja callada);
 *   · tope: corre a lo sumo la mitad de los núcleos a la vez (mínimo 1);
 *   · candado: con otra sesión corriéndola, el arranque no espera ni corre, y lo deja escrito en el registro; un
 *     candado de un proceso muerto no traba a nadie, y al terminar se suelta.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { deadPid } = require('./lib/dead-process.js');

const RUNNER = path.join(__dirname, '..', 'lib', 'quick-suite-run.js');

// Lo que crea cada caso se borra al terminar la suite: una suite que deja algo en su carpeta temporal sale roja.
const creadas = [];
process.on('exit', () => { for (const d of creadas) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }); } catch (_) { /* lo que no se pudo borrar lo cuenta el corredor */ } } });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); creadas.push(d); return d; };

/** Una carpeta con suites de mentira que anotan cada corrida en `corridas.log`. */
function armar() {
  const base = tmp('quick-suite-');
  const watch = path.join(base, 'scripts');
  const state = path.join(base, 'state');
  fs.mkdirSync(path.join(watch, 'tests'), { recursive: true });
  fs.mkdirSync(state);
  const log = path.join(base, 'corridas.log');
  return { base, watch, state, log };
}

/** Escribe una suite que anota su nombre al empezar y al terminar, y tarda `ms`. `falla`: sale roja. */
function suite(c, nombre, { ms = 0, falla = false } = {}) {
  const f = path.join(c.watch, 'tests', `${nombre}.test.js`);
  fs.writeFileSync(f, `'use strict';
const fs = require('fs');
const { test } = require('node:test');
test('${nombre}', async () => {
  fs.appendFileSync(${JSON.stringify(c.log)}, 'empieza ${nombre} ' + Date.now() + '\\n');
  await new Promise((r) => setTimeout(r, Number(process.env.QS_MS || ${ms})));
  fs.appendFileSync(${JSON.stringify(c.log)}, 'termina ${nombre} ' + Date.now() + '\\n');
  ${falla ? "throw new Error('roja a propósito');" : ''}
});
`);
  return f;
}

function args(c, files) { return [RUNNER, '--state-dir', c.state, '--watch', c.watch, ...files]; }
// con una HOME propia: el turno de las ejecuciones grandes de la máquina de quien corre la suite no entra al laboratorio
function entorno(c, env = {}) {
  const base = { ...process.env, HOME: path.join(c.base, 'home') };
  for (const k of ['TYCON_HOME', 'TYCON_SUITE_TURN', 'CLAUDE_CODE_SESSION_ID', 'CODEX_SESSION_ID']) delete base[k];
  return { ...base, ...env };
}
// Windows corta un proceso sin avisarle: no suelta nada ni borra su casa. Lo que deja lo toma el arranque siguiente
const CORTE_SIN_AVISO = process.platform === 'win32';
const temporalPropia = (c) => ({ TMPDIR: c.base, TEMP: c.base, TMP: c.base });
function correr(c, files, env = {}) {
  return spawnSync(process.execPath, args(c, files), { encoding: 'utf8', env: entorno(c, env), timeout: 60000 });
}
/** El archivo del turno de las ejecuciones grandes en la HOME del laboratorio. */
function archivoDelTurno(c) {
  const env = { ...process.env, HOME: path.join(c.base, 'home') };
  delete env.TYCON_HOME;
  const ht = path.join(__dirname, '..', 'tools', 'heavy-turn.js');
  const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(require(process.argv[1]).turnFile(process.argv[2]))', ht, env.HOME], { encoding: 'utf8', env });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
}
function corridas(c, nombre) {
  try { return fs.readFileSync(c.log, 'utf8').split('\n').filter((l) => l.startsWith(`empieza ${nombre} `)).length; } catch (_) { return 0; }
}

test('QuickSuite_SameVersionGreen_NotRunAgain — con lo mismo en disco, una suite verde no se vuelve a correr', () => {
  const c = armar();
  const f = suite(c, 'a');
  assert.strictEqual(correr(c, [f]).status, 0);
  assert.strictEqual(correr(c, [f]).status, 0);
  assert.strictEqual(corridas(c, 'a'), 1, 'la segunda vez, sin cambios, corrió igual: cada arranque pagaba la suite entera');
});

test('QuickSuite_FileChanged_RunsAgain — si cambia un archivo de lo vigilado, vuelve a correr', () => {
  const c = armar();
  const f = suite(c, 'a');
  correr(c, [f]);
  fs.writeFileSync(path.join(c.watch, 'lib.js'), 'module.exports = 1;\n');
  correr(c, [f]);
  assert.strictEqual(corridas(c, 'a'), 2, 'cambió lo vigilado y no volvió a correr: una versión nueva quedaría sin probar');
});

test('QuickSuite_Red_RunsAgainAndSaysSo — una suite roja sale 1 y el arranque siguiente la vuelve a correr', () => {
  const c = armar();
  const f = suite(c, 'roja', { falla: true });
  assert.strictEqual(correr(c, [f]).status, 1);
  assert.strictEqual(correr(c, [f]).status, 1);
  assert.strictEqual(corridas(c, 'roja'), 2, 'una roja quedó como probada: el rojo se diría una sola vez');
});

test('QuickSuite_Killed_RunsAgainAndReleasesLock — una corrida cortada no cuenta como probada ni deja el candado', async () => {
  const c = armar();
  const f = suite(c, 'lenta');
  const p = spawn(process.execPath, args(c, [f]), { stdio: 'ignore', env: entorno(c, { QS_MS: '4000', ...temporalPropia(c) }) });
  const deadline = Date.now() + 10000;
  while (corridas(c, 'lenta') === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  const fin = p.exitCode !== null ? Promise.resolve() : new Promise((r) => p.on('exit', r));
  p.kill('SIGTERM');
  await fin;
  assert.strictEqual(fs.existsSync(path.join(c.state, 'quick-suite.lock')), CORTE_SIN_AVISO, 'cortada, dejó el candado tomado');
  correr(c, [f]);   // la misma suite, sin tocar nada en disco
  assert.strictEqual(corridas(c, 'lenta'), 2, 'el arranque siguiente no la volvió a correr: un corte la dejó callada');
  assert.ok(!fs.existsSync(path.join(c.state, 'quick-suite.lock')), 'el arranque siguiente no soltó el candado de la cortada');
});

test('QuickSuite_Cap_HalfTheCores — corre a lo sumo la mitad de los núcleos a la vez (mínimo 1)', () => {
  const c = armar();
  const files = ['p1', 'p2', 'p3', 'p4'].map((n) => suite(c, n, { ms: 400 }));
  assert.strictEqual(correr(c, files, { TYCON_QUICK_SUITE_CORES: '3' }).status, 0);
  // máximo de suites abiertas a la vez, por los tiempos anotados
  const ev = fs.readFileSync(c.log, 'utf8').trim().split('\n').map((l) => { const [k, , t] = l.split(' '); return { k, t: Number(t) }; })
    .sort((x, y) => x.t - y.t || (x.k === 'termina' ? -1 : 1));
  let open = 0; let max = 0;
  for (const e of ev) { open += e.k === 'empieza' ? 1 : -1; max = Math.max(max, open); }
  assert.strictEqual(max, 1, `con 3 núcleos el tope es 1, y corrieron ${max} a la vez`);
});

test('QuickSuite_Locked_NoRunNoWait_Logged — con otra sesión corriéndola, no espera ni corre, y lo escribe', () => {
  const c = armar();
  const f = suite(c, 'a');
  const lock = path.join(c.state, 'quick-suite.lock');
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'pid'), String(process.pid));   // un proceso vivo: este
  const t0 = Date.now();
  const r = correr(c, [f]);
  assert.strictEqual(r.status, 0);
  assert.ok(Date.now() - t0 < 5000, 'esperó al candado');
  assert.strictEqual(corridas(c, 'a'), 0, 'con el candado tomado, corrió igual');
  const reg = fs.readFileSync(path.join(c.state, 'quick-suite.log'), 'utf8');
  assert.match(reg, /otra sesión/, 'no dejó la línea en el registro');
  assert.ok(fs.existsSync(lock), 'soltó un candado que no era suyo');
});

test('QuickSuite_StaleLock_Taken_ThenReleased — un candado de un proceso muerto se toma, y al terminar se suelta', () => {
  const c = armar();
  const f = suite(c, 'a');
  const lock = path.join(c.state, 'quick-suite.lock');
  const muerto = String(deadPid());
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'pid'), muerto);
  assert.strictEqual(correr(c, [f]).status, 0);
  assert.strictEqual(corridas(c, 'a'), 1, 'el candado huérfano trabó la suite');
  assert.ok(!fs.existsSync(lock), 'al terminar no soltó el candado');
});

test('QuickSuite_HeavyTurnTaken_NoRun_Logged — con el turno de las ejecuciones grandes de otro, no corre y lo escribe', () => {
  const c = armar();
  const f = suite(c, 'a');
  const turno = archivoDelTurno(c);
  fs.mkdirSync(path.dirname(turno), { recursive: true });
  // otra ejecución grande viva: este proceso. Con el piso en 100 hay un solo turno (8.291), sea cual sea la memoria
  fs.writeFileSync(turno, JSON.stringify({ pid: process.pid, sid: 'otra', session: 'Otra', what: 'suites portables', at: Date.now() }));
  const r = correr(c, [f], { TYCON_SUITE_TURN: '1', TYCON_COORDINATION_SECOND_HEAVY_MIN_FREE_PCT: '100' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(corridas(c, 'a'), 0, 'con el turno de otro, corrió igual');
  assert.match(fs.readFileSync(path.join(c.state, 'quick-suite.log'), 'utf8'), /suites portables.*este arranque no corre la suite rápida/);
  assert.ok(fs.existsSync(turno), 'soltó un turno que no era suyo');
  assert.ok(!fs.existsSync(path.join(c.state, 'quick-suite.lock')), 'dejó tomado su candado');
  // el arranque siguiente, con el turno libre, la corre
  fs.unlinkSync(turno);
  assert.strictEqual(correr(c, [f], { TYCON_SUITE_TURN: '1' }).status, 0);
  assert.strictEqual(corridas(c, 'a'), 1, 'con el turno libre, no la corrió');
});

test('QuickSuite_HeavyTurn_TakenWhileRunning_ThenReleased — corre con el turno tomado a su nombre y al terminar lo suelta', () => {
  const c = armar();
  const turno = archivoDelTurno(c);
  // la suite anota, mientras corre, quién tiene el turno
  const f = path.join(c.watch, 'tests', 'mira.test.js');
  fs.writeFileSync(f, `'use strict';
const fs = require('fs');
const { test } = require('node:test');
test('mira', () => { fs.writeFileSync(${JSON.stringify(path.join(c.base, 'visto.json'))}, fs.readFileSync(${JSON.stringify(turno)}, 'utf8')); });
`);
  assert.strictEqual(correr(c, [f], { TYCON_SUITE_TURN: '1' }).status, 0);
  assert.match(JSON.parse(fs.readFileSync(path.join(c.base, 'visto.json'), 'utf8')).what, /suite rápida del arranque/);
  assert.ok(!fs.existsSync(turno), 'al terminar no soltó el turno');
});

test('QuickSuite_HeavyTurn_KilledReleasesIt — cortada mientras corre con el turno, lo suelta', async () => {
  const c = armar();
  const f = suite(c, 'lenta');
  const turno = archivoDelTurno(c);
  const p = spawn(process.execPath, args(c, [f]), { stdio: 'ignore', env: entorno(c, { QS_MS: '4000', TYCON_SUITE_TURN: '1', ...temporalPropia(c) }) });
  const deadline = Date.now() + 10000;
  while (corridas(c, 'lenta') === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  assert.ok(fs.existsSync(turno), 'corría sin el turno tomado');
  const fin = p.exitCode !== null ? Promise.resolve() : new Promise((r) => p.on('exit', r));
  p.kill('SIGTERM');
  await fin;
  assert.strictEqual(fs.existsSync(turno), CORTE_SIN_AVISO, 'cortada, dejó el turno tomado');
  correr(c, [f], { TYCON_SUITE_TURN: '1' });
  assert.ok(corridas(c, 'lenta') === 2 && !fs.existsSync(turno), 'el turno de la cortada trabó el arranque siguiente, o quedó tomado');
});

test('QuickSuite_HeavyTurn_CannotAsk_RunsAndSaysSo — sin poder pedir el turno, corre igual y lo escribe', () => {
  const c = armar();
  const f = suite(c, 'a');
  // donde va la carpeta del turno hay un archivo: pedirlo tira
  const turno = archivoDelTurno(c);
  fs.mkdirSync(path.dirname(path.dirname(turno)), { recursive: true });
  fs.writeFileSync(path.dirname(turno), 'no es una carpeta');
  assert.strictEqual(correr(c, [f], { TYCON_SUITE_TURN: '1' }).status, 0);
  assert.strictEqual(corridas(c, 'a'), 1, 'sin poder pedir el turno, no corrió');
  assert.match(fs.readFileSync(path.join(c.state, 'quick-suite.log'), 'utf8'), /no pude pedir el turno de las ejecuciones grandes .*: la corro sin turno/);
});

test('QuickSuite_Installer_UsesRunner — el aplicador corre la suite rápida por este guion, no con un node --test suelto', () => {
  const sh = fs.readFileSync(path.join(__dirname, '..', 'install-tycon-hooks.sh'), 'utf8');
  assert.match(sh, /QUICK_SUITE_JS="\$SCRIPT_DIR\/lib\/quick-suite-run\.js"/, 'el aplicador no apunta a quick-suite-run.js');
  assert.match(sh, /node "\$QUICK_SUITE_JS" --state-dir /, 'el aplicador no llama a quick-suite-run.js');
  assert.doesNotMatch(sh, /node --test "\$\{UT_PRESENT\[@\]\}"/, 'el aplicador sigue corriendo la suite entera, sin tope ni candado');
  // el rojo nombra la suite y la prueba, y el diagnóstico repite la misma corrida (casa vacía, mismo Node): un
  // `node --test` suelto con la casa de verdad pasaba mientras cada actualización volvía atrás
  assert.match(sh, /grep -m1 '\^rojas: '/, 'el rojo del aplicador no dice qué suite ni qué prueba');
  // sin el renglón (no corrió, la cortaron) grep sale 1: con set -e y pipefail el instalador se cortaba callado
  assert.match(sh, /grep -m1 '\^rojas: ' <<<"\$QS_OUT" \| cut -c1-400\)" \|\| QS_ROJAS=""/, 'sin el renglón «rojas:» el instalador se corta sin avisar');
  // grep -m1 al final de un tubo con pipefail: el que escribe puede morir por SIGPIPE y el renglón se pierde (SC2337)
  assert.doesNotMatch(sh, /\| grep -m1 '\^rojas: '/, 'el renglón «rojas:» se lee de un tubo: con pipefail se puede perder');
  // y sin ese renglón (se cayó o la cortaron) dice el último que dijo, no un «FALLÓ» sin causa
  assert.match(sh, /\[\[ -n "\$QS_ROJAS" \]\] \|\| QS_ROJAS="\$\(grep -v '\^\[\[:space:\]\]\*\$' <<<"\$QS_OUT" \| tail -n 1/, 'sin el renglón «rojas:» el aviso no dice la causa');
  assert.match(sh, /Diagnóstico: \\"\$HNODE\\" \\"\$QUICK_SUITE_JS\\"/, 'el diagnóstico no repite la corrida del arranque');
  assert.doesNotMatch(sh, /Diagnóstico: node --test/, 'el diagnóstico sigue proponiendo un node --test suelto');
});

// 🔴 Falla con: las suites con la casa de quien arranca la sesión. Lo que escriben en la carpeta del estado (los
// renglones de las fallas que provocan a propósito en hook-errors.log) caía en la de la persona; dentro del laboratorio de
// T27 de legacy-names-install le ensuciaba el registro que mira (la noche del 2/12).
test('QuickSuite_OwnHome_RemovedAfter — las suites corren con una casa propia, que se borra al terminar', () => {
  const c = armar();
  const visto = path.join(c.base, 'casa-vista.txt');
  const f = path.join(c.watch, 'tests', 'casa.test.js');
  fs.writeFileSync(f, `'use strict';
const fs = require('fs');
const os = require('os');
const { test } = require('node:test');
test('casa', () => { fs.writeFileSync(${JSON.stringify(visto)}, os.homedir() + '\\n' + (process.env.USERPROFILE || '') + '\\n' + (process.env.TYCON_HOME || '')); });
`);
  // con TYCON_HOME puesta, la carpeta del estado saldría de ahí y no de la casa propia
  const r = correr(c, [f], { TYCON_HOME: path.join(c.base, 'tycon-real') });
  assert.strictEqual(r.status, 0, r.stderr);
  const [home, perfil, tyconHome] = fs.readFileSync(visto, 'utf8').split('\n');
  assert.strictEqual(tyconHome, '', 'la suite recibió el TYCON_HOME de quien la lanza');
  assert.notStrictEqual(home, path.join(c.base, 'home'), 'la suite vio la casa de quien la lanza');
  assert.match(path.basename(home), /^quick-suite-casa-/);
  assert.strictEqual(perfil, home, 'USERPROFILE es la misma casa propia');
  assert.ok(!fs.existsSync(home), 'la casa propia quedó sin borrar');
});

test('QuickSuite_OwnHome_StillFindsItsHarness — en la casa propia no está el enlace del arnés: se lo dice el lanzador', () => {
  // Las skills de un clon aparte buscan el arnés instalado por el enlace de la casa (harness-path.js); en la casa vacía
  // no está, y el freno de escrituras de consola, sin el lector común de comandos, tira al cargar: cada arranque de esas
  // máquinas salía «FALLÓ» y la instalación quedaba a medias (T-1033, #2744). El lanzador es parte de un arnés: ese.
  const c = armar();
  const visto = path.join(c.base, 'arnes-visto.txt');
  const f = path.join(c.watch, 'tests', 'arnes.test.js');
  fs.writeFileSync(f, `'use strict';
const fs = require('fs');
const { test } = require('node:test');
test('arnes', () => { fs.writeFileSync(${JSON.stringify(visto)}, process.env.TYCON_GUIDES_DIR || ''); });
`);
  const sinVariable = entorno(c);
  delete sinVariable.TYCON_GUIDES_DIR;
  delete sinVariable.TCG;
  let r = spawnSync(process.execPath, args(c, [f]), { encoding: 'utf8', env: sinVariable, timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.readFileSync(visto, 'utf8'), path.resolve(__dirname, '..', '..'), 'la suite no recibió el arnés del lanzador');
  // una variable que trae quien lo lanza (el banco de controles apunta al repo bajo prueba) no se pisa
  fs.writeFileSync(f, `${fs.readFileSync(f, 'utf8')}\n// otra versión de lo vigilado\n`);
  r = correr(c, [f], { TYCON_GUIDES_DIR: path.join(c.base, 'otro-arnes') });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.readFileSync(visto, 'utf8'), path.join(c.base, 'otro-arnes'));
});

// 🔴 Falla con: las suites con el PATH de la consola. En la casa vacía no está el Node propio del arnés; una prueba que
// lanza `node` a secas tomaba el de la consola, y con uno viejo el piso de Node frenaba: «el arnés necesita Node 20 o
// más». La actualización daba «FALLÓ» y volvía a la versión anterior con el arnés sano (26/12).
/** Una carpeta con un `node` de mentira que contesta como el piso de Node con un Node viejo. */
function nodeViejo(c) {
  const bin = path.join(c.base, 'node-viejo');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'node'), '#!/bin/sh\necho "Node 18.20.6: el arnés necesita Node 20 o más; corré x" >&2\nexit 1\n', { mode: 0o755 });
  return bin;
}
const PATH_SEP = process.platform === 'win32' ? ';' : ':';
const SIN_NODE_DE_MENTIRA = process.platform === 'win32' && 'en Windows un `node` sin .exe no se lanza: la regla se prueba con nodeDelProgramaPrimero';

test('QuickSuite_NodeViejoEnLaConsola_LaSuiteUsaElDelPrograma — un `node` a secas dentro de la suite es el del lanzador', { skip: SIN_NODE_DE_MENTIRA }, () => {
  const c = armar();
  const visto = path.join(c.base, 'node-visto.txt');
  const f = path.join(c.watch, 'tests', 'node-suelto.test.js');
  fs.writeFileSync(f, `'use strict';
const fs = require('fs');
const { execFileSync } = require('child_process');
const { test } = require('node:test');
test('node suelto', () => { fs.writeFileSync(${JSON.stringify(visto)}, execFileSync('node', ['-e', 'process.stdout.write(process.version)'], { encoding: 'utf8' })); });
`);
  const r = correr(c, [f], { PATH: `${nodeViejo(c)}${PATH_SEP}${process.env.PATH}` });
  assert.strictEqual(r.status, 0, `con un Node viejo primero en la consola, la suite salió roja: ${r.stdout}${r.stderr}`);
  assert.strictEqual(fs.readFileSync(visto, 'utf8'), process.version, 'el `node` de adentro no es el del lanzador');
});

test('QuickSuite_NodeViejoEnLaConsola_UnaRotaDeVerdadSigueRoja — el Node del programa no tapa una suite rota', { skip: SIN_NODE_DE_MENTIRA }, () => {
  const c = armar();
  const f = suite(c, 'rota', { falla: true });
  const r = correr(c, [f], { PATH: `${nodeViejo(c)}${PATH_SEP}${process.env.PATH}` });
  assert.strictEqual(r.status, 1, 'una suite rota salió verde: la actualización instalaría una versión rota');
  assert.ok(!fs.existsSync(path.join(c.state, 'quick-suite-ok')), 'una roja quedó sellada como probada');
});

test('QuickSuite_Roja_DiceQueSuiteYQuePrueba — la salida y el registro nombran la suite y la prueba roja', () => {
  const c = armar();
  const f = suite(c, 'roja', { falla: true });
  const r = correr(c, [f]);
  assert.strictEqual(r.status, 1);
  const renglon = (r.stdout || '').split('\n').find((l) => l.startsWith('rojas: ')) || '';
  assert.match(renglon, /roja\.test\.js \(roja\)/, `la salida no dice qué prueba salió roja: ${r.stdout}`);
  assert.match(fs.readFileSync(path.join(c.state, 'quick-suite.log'), 'utf8'), /roja\.test\.js \(roja\): roja/, 'el registro no dice qué prueba salió roja');
  const verde = armar();
  const v = correr(verde, [suite(verde, 'verde')]);
  assert.strictEqual(v.status, 0);
  assert.doesNotMatch(v.stdout || '', /rojas: /, 'con todo verde no dice nada');
});

test('QuickSuite_DosRojas_SalenEnElOrdenDeLaLista — el renglón no depende de cuál termina primero', () => {
  // con dos a la vez, la primera de la lista tarda más: si el renglón siguiera el orden de llegada, saldría segunda
  const c = armar();
  const lenta = suite(c, 'lenta', { ms: 1500, falla: true });
  const rapida = suite(c, 'rapida', { falla: true });
  const r = correr(c, [lenta, rapida], { TYCON_QUICK_SUITE_CORES: '4' });
  assert.strictEqual(r.status, 1);
  const log = fs.readFileSync(c.log, 'utf8');
  assert.ok(log.indexOf('termina rapida') < log.indexOf('termina lenta'), `la rápida no terminó antes, la prueba no mide el orden: ${log}`);
  assert.match(r.stdout || '', /^rojas: .*lenta\.test\.js \(lenta\) · .*rapida\.test\.js \(rapida\)$/m, `no salen en el orden de la lista: ${r.stdout}`);
});

test('QuickSuite_RojaConMuchaSalida_IgualDiceQuePrueba — el nombre llega aunque los tubos se vacíen después de salir', () => {
  // 'exit' llega antes de que los tubos terminen de vaciarse: el renglón de las rojas se leía a medias
  const c = armar();
  const f = path.join(c.watch, 'tests', 'ruidosa.test.js');
  fs.writeFileSync(f, `'use strict';
const { test } = require('node:test');
test('ruidosa al final', () => { process.stdout.write('x'.repeat(4 * 1024 * 1024) + '\\n'); throw new Error('roja a propósito'); });
`);
  const r = correr(c, [f]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout || '', /^rojas: .*ruidosa\.test\.js \(ruidosa al final\)/m, `el renglón perdió el nombre de la prueba: ${(r.stdout || '').slice(0, 300)}`);
});

test('QuickSuite_RojaPorElPisoDeNode_DiceLaCausa — si la frenó el piso de Node, el renglón lo dice', () => {
  const { lectorDeSalida, resumenDeRoja } = require(RUNNER);
  const l = lectorDeSalida();
  l.leer('TAP version 13\n# Subtest: a\n    not ok 1 - doctor con la casa vacía\n      ---\n      stderr: |-\n        Node 18.20.6: el arnés necesita Node 20 o más; corré `bash x`\n');
  l.leer('not ok 1 - doctor con la casa vacía\nnot ok 2 - otra\nnot ok 3 - otra más\nnot ok 4 - la cuarta no entra');
  l.fin();
  assert.strictEqual(resumenDeRoja('a.test.js', l), 'a.test.js (doctor con la casa vacía; otra; otra más) — Node 18.20.6: el arnés necesita Node 20 o más');
});

test('QuickSuite_NodeDelProgramaPrimero_EnMacYEnWindows — primero, una sola vez y una sola variable', () => {
  const { nodeDelProgramaPrimero } = require(RUNNER);
  const mac = nodeDelProgramaPrimero({ PATH: '/viejo/bin:/casa/.tycon/node/current/bin:/usr/bin' }, { execPath: '/casa/.tycon/node/current/bin/node', plataforma: 'darwin' });
  assert.deepStrictEqual(mac, { PATH: '/casa/.tycon/node/current/bin:/viejo/bin:/usr/bin' });
  // en Windows el PATH no distingue mayúsculas: una copia del ambiente puede traer `Path` y `PATH`, y gana una sola
  const win = nodeDelProgramaPrimero({ Path: 'C:\\viejo;C:\\Users\\x\\.tycon\\node\\CURRENT;C:\\Windows', PATH: 'C:\\otro' }, { execPath: 'C:\\Users\\x\\.tycon\\node\\current\\node.exe', plataforma: 'win32' });
  assert.deepStrictEqual(win, { Path: 'C:\\Users\\x\\.tycon\\node\\current;C:\\viejo;C:\\Windows' });
  assert.deepStrictEqual(nodeDelProgramaPrimero({}, { execPath: '/n/bin/node', plataforma: 'linux' }), { PATH: '/n/bin' });
});

// ── La carpeta temporal y el entorno de cada suite ──
const SIN_GRUPOS = process.platform === 'win32' && 'Windows no tiene grupos de procesos: la suite corre dentro del árbol de quien la lanza';
// tmp-de-la-maquina: la suite de juguete deja un archivo a propósito, en la carpeta temporal que le da el corredor bajo
// prueba: se mira que el corredor lo cuente y la dé roja.
/** Una suite que anota su carpeta temporal, sus tres variables, su grupo de procesos y su ambiente en `<nombre>.json`. */
function suiteInforme(c, nombre, { deja = false, duerme = false } = {}) {
  const f = path.join(c.watch, 'tests', `${nombre}.test.js`);
  fs.writeFileSync(f, `'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { test } = require('node:test');
test('${nombre}', async () => {
  const pg = process.platform === 'win32' ? null : spawnSync('ps', ['-o', 'pgid=', '-p', String(process.pid)], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(${JSON.stringify(path.join(c.base, `${nombre}.json`))}, JSON.stringify({ tmp: os.tmpdir(), TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP, pgid: pg, env: process.env }));
  ${deja ? "fs.writeFileSync(path.join(os.tmpdir(), 'quedo.txt'), 'x');" : ''}
  ${duerme ? "spawn('sleep', ['300'], { stdio: 'ignore' }); await new Promise((r) => setTimeout(r, 300000));" : ''}
});
`);
  return f;
}
const visto = (c, nombre) => JSON.parse(fs.readFileSync(path.join(c.base, `${nombre}.json`), 'utf8'));
function maquina(c) {
  const m = path.join(c.base, 'maquina');
  fs.mkdirSync(m, { recursive: true });
  return { m, env: { TMPDIR: m, TEMP: m, TMP: m } };
}
async function grupoMuerto(g) {
  for (let i = 0; i < 40; i++) {
    try { process.kill(-Number(g), 0); } catch (e) { if (e.code === 'ESRCH') return true; }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

// 🔴 mutación: correr todas las suites en un solo `node --test` con la carpeta de la máquina, o no poner TEMP/TMP, o
//    dejarle a la suite las marcas de la sesión.
test('T2 QuickSuite_CadaSuiteSuCarpetaTemporal @story-10.33 @ac-1 @ac-4 — una carpeta por suite, sin marcas, y se borra', () => {
  const c = armar();
  const files = ['qa', 'qb'].map((n) => suiteInforme(c, n));
  const { m, env } = maquina(c);
  const r = correr(c, files, { ...env, CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'sesion', TYCON_TEST_GATE_RUN: 'corrida', ANTHROPIC_API_KEY: 'llave-de-prueba' });
  assert.strictEqual(r.status, 0, r.stderr);
  const [a, b] = ['qa', 'qb'].map((n) => visto(c, n));
  for (const v of [a, b]) {
    assert.strictEqual(v.tmp, v.TMPDIR, 'os.tmpdir() de la suite es su TMPDIR');
    assert.strictEqual(v.TEMP, v.TMPDIR);
    assert.strictEqual(v.TMP, v.TMPDIR);
    assert.ok(v.tmp.startsWith(m + path.sep), `la carpeta (${v.tmp}) es del corredor`);
    assert.ok(!fs.existsSync(v.tmp), 'se borra al terminar');
    for (const k of ['CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'TYCON_TEST_GATE_RUN']) assert.ok(!(k in v.env), `${k} llega a la suite`);
    assert.strictEqual(v.env.ANTHROPIC_API_KEY, 'llave-de-prueba', 'la credencial no es una marca');
  }
  assert.notStrictEqual(a.tmp, b.tmp, 'cada suite con la suya');
  if (!SIN_GRUPOS) assert.notStrictEqual(a.pgid, b.pgid, 'cada suite en su propio grupo de procesos');
  assert.deepStrictEqual(fs.readdirSync(m), [], 'no queda nada en la carpeta temporal de la máquina');
});

// 🔴 mutación: no contar lo que queda → el arranque sella verde una suite que ensucia la máquina.
test('QuickSuite_SuiteQueDejaAlgo_Roja @story-10.33 @ac-2 — no se sella el verde y queda escrito', () => {
  const c = armar();
  const f = suiteInforme(c, 'deja', { deja: true });
  assert.strictEqual(correr(c, [f], maquina(c).env).status, 1);
  assert.match(fs.readFileSync(path.join(c.state, 'quick-suite.log'), 'utf8'), /tests\/deja\.test\.js dejó 1 entradas en su carpeta temporal: quedo\.txt/);
  assert.ok(!fs.existsSync(path.join(c.state, 'quick-suite-ok')), 'una suite que deja algo no se sella como verde');
});

// 🔴 mutación: medir apenas termina la suite, sin esperar a sus procesos de fondo → la copia que el de fondo borra más
//    tarde cuenta como resto: verde con la máquina libre, rojo con la máquina cargada (T-1893, como T-1700).
// el de fondo borra la copia 1,5 s después: más que cualquier medida inmediata, es la máquina cargada, siempre
const DEFONDO = "setTimeout(() => { require('fs').rmSync(require('path').join(require('os').tmpdir(), 'copia.json'), { force: true }); }, 1500);";
test('T-1893 QuickSuite_EsperaAlDeFondoDeLaSuite_AntesDeMedir @story-10.33 @ac-2', { skip: SIN_GRUPOS && 'en Windows no se ve el ambiente de los procesos: el corredor no espera' }, () => {
  const c = armar();
  const f = path.join(c.watch, 'tests', 'fondo.test.js');
  // tmp-de-la-maquina: la suite de juguete escribe en SU os.tmpdir(), la carpeta que le da el corredor bajo prueba
  fs.writeFileSync(f, `'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const { test } = require('node:test');
test('fondo', () => {
  fs.writeFileSync(path.join(os.tmpdir(), 'copia.json'), '{}');
  spawn(process.execPath, ['-e', ${JSON.stringify(DEFONDO)}], { detached: true, stdio: 'ignore' }).unref();
});
`);
  const r = correr(c, [f], maquina(c).env);
  const log = fs.readFileSync(path.join(c.state, 'quick-suite.log'), 'utf8');
  assert.strictEqual(r.status, 0, log + r.stderr);
  assert.doesNotMatch(log, /dejó \d+ entradas/, 'lo que el de fondo borra al terminar no es un resto');
  assert.match(log, /tests\/fondo\.test\.js: esperé 1 proceso\(s\) de fondo de la suite/);
});

// 🔴 mutación: no atajar el `ps` que el sistema no deja lanzar → el corredor se cae con las suites en verde, y la
//    actualización del arnés lo toma como falla y vuelve a la versión anterior.
test('T-2477 QuickSuite_SinPoderLanzarPs_SigueYLoDiceUnaVez', { skip: SIN_GRUPOS && 'en Windows el corredor no lanza `ps`' }, () => {
  const c = armar();
  const files = [suite(c, 'a'), suite(c, 'b')];
  // sólo adentro del corredor: el sistema es una Mac y `ps` tira EPERM en el acto, como en un entorno aislado
  const sinPs = path.join(c.base, 'sin-ps.js');
  fs.writeFileSync(sinPs, `'use strict';
if (require('path').basename(process.argv[1] || '') === 'quick-suite-run.js') {
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  const cp = require('child_process');
  for (const n of ['execFile', 'execFileSync']) {
    const de = cp[n];
    cp[n] = (p, ...a) => { if (p === 'ps') throw Object.assign(new Error('spawn EPERM'), { code: 'EPERM' }); return de(p, ...a); };
  }
}
`);
  const r = correr(c, files, { ...maquina(c).env, NODE_OPTIONS: `--require "${sinPs}"` });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.deepStrictEqual([corridas(c, 'a'), corridas(c, 'b')], [1, 1]);
  const log = fs.readFileSync(path.join(c.state, 'quick-suite.log'), 'utf8');
  assert.strictEqual(log.split('\n').filter((l) => /no pude mirar los procesos \(ps: EPERM\)/.test(l)).length, 1, log);
});

// 🔴 mutación: sin tope por suite → una colgada traba el arranque; o cortar sólo al hijo directo → su nieto queda.
test('QuickSuite_TopePorSuite_CortaSuGrupo @story-10.33 @ac-5 — pasado su tope, el grupo entero muere y la suite es roja', { skip: SIN_GRUPOS }, async () => {
  const c = armar();
  const f = suiteInforme(c, 'colgada', { duerme: true });
  const { m, env } = maquina(c);
  const t0 = Date.now();   // stable-data: mide que el corte no espera a la colgada; ninguna fecha entra al resultado
  const r = correr(c, [f], { ...env, TYCON_SUITE_MAX_SECONDS: '2' });
  assert.strictEqual(r.status, 1, r.stderr);
  assert.ok(Date.now() - t0 < 30000, 'esperó a la colgada');
  assert.match(fs.readFileSync(path.join(c.state, 'quick-suite.log'), 'utf8'), /tests\/colgada\.test\.js cortada por el tope de 2 s/);
  assert.ok(await grupoMuerto(visto(c, 'colgada').pgid), 'queda un proceso del grupo de la suite');
  assert.deepStrictEqual(fs.readdirSync(m), [], 'la carpeta de la cortada se borra');
});

// 🔴 mutación: que el corte (la señal al corredor) mate sólo al último hijo → las demás suites quedan corriendo.
test('QuickSuite_Corte_MataElGrupoDeCadaSuite @story-10.33 @ac-5 — dos suites a la vez y una señal: no queda ninguna', { skip: SIN_GRUPOS }, async () => {
  const c = armar();
  const files = ['c1', 'c2'].map((n) => suiteInforme(c, n, { duerme: true }));
  const { m, env } = maquina(c);
  const p = spawn(process.execPath, args(c, files), { stdio: 'ignore', env: entorno(c, { ...env, TYCON_QUICK_SUITE_CORES: '4' }) });
  const hasta = Date.now() + 20000;
  while (!['c1', 'c2'].every((n) => fs.existsSync(path.join(c.base, `${n}.json`))) && Date.now() < hasta) await new Promise((r) => setTimeout(r, 50));
  const fin = p.exitCode !== null ? Promise.resolve() : new Promise((r) => p.on('exit', r));
  p.kill('SIGTERM');
  await fin;
  for (const n of ['c1', 'c2']) assert.ok(await grupoMuerto(visto(c, n).pgid), `queda corriendo el grupo de ${n}`);
  assert.deepStrictEqual(fs.readdirSync(m), [], 'las carpetas de las suites cortadas se borran');
});

// 🔴 mutación: armar la ruta con `scripts/` adelante → la línea de base y el registro de tiempos (la ruta de
//    suites.json) no reconocen a la suite.
test('QuickSuite_RutaComoSuitesJson_LaBasePerdona @story-10.33 @ac-2 — la misma ruta que los otros dos corredores', () => {
  const { rutaDeSuite } = require(RUNNER);
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-suite-ruta-'));
  try {
    fs.writeFileSync(path.join(repo, '.git'), 'gitdir: x\n');
    const w = [path.join(repo, 'scripts')];
    assert.strictEqual(rutaDeSuite(path.join(repo, 'scripts', 'tests', 'x.test.js'), w), 'tests/x.test.js');
    assert.strictEqual(rutaDeSuite(path.join(repo, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'p.test.js'), w), 'tycon-pipeline/scripts/tests/p.test.js');
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
  // sin .git (una copia instalada), igual
  const c = armar();
  assert.strictEqual(rutaDeSuite(path.join(c.watch, 'tests', 'x.test.js'), [c.watch]), 'tests/x.test.js');
});

// 🔴 mutación: correr igual con la carpeta temporal de la máquina cuando la propia no se puede crear.
test('QuickSuite_SinCarpetaTemporal_NoCorreYLoDice @story-10.33 @ac-10', () => {
  const c = armar();
  const f = suiteInforme(c, 'sincarpeta');
  const falta = path.join(c.base, 'no-existe');
  assert.strictEqual(correr(c, [f], { TMPDIR: falta, TEMP: falta, TMP: falta }).status, 1);
  assert.match(fs.readFileSync(path.join(c.state, 'quick-suite.log'), 'utf8'), /no pude crear la casa o la carpeta temporal de esta ejecución/);
  assert.ok(!fs.existsSync(path.join(c.base, 'sincarpeta.json')), 'la suite corrió sin su carpeta');
  assert.ok(!fs.existsSync(path.join(c.state, 'quick-suite-ok')));
});

// 🔴 mutación: dar por verde la suite que se quedó sin su carpeta cuando otra de la misma corrida sí la tuvo.
test('QuickSuite_UnaSuiteSinCarpeta_RojaYLoDice @story-10.33 @ac-10', { skip: process.platform === 'win32' && 'Windows no deja borrar la carpeta en uso' }, () => {
  const c = armar();
  const f = path.join(c.watch, 'tests', 'borratodo.test.js');
  fs.writeFileSync(f, "'use strict';\nconst fs = require('fs');\nconst os = require('os');\nconst path = require('path');\nrequire('node:test').test('borratodo', () => { fs.rmSync(path.dirname(os.tmpdir()), { recursive: true, force: true }); });\n");
  const { env } = maquina(c);
  assert.strictEqual(correr(c, [f, suiteInforme(c, 'segunda')], { ...env, TYCON_QUICK_SUITE_CORES: '2' }).status, 1);
  assert.match(fs.readFileSync(path.join(c.state, 'quick-suite.log'), 'utf8'), /tests\/segunda\.test\.js no corrió: .*ENOENT/);
  assert.ok(!fs.existsSync(path.join(c.base, 'segunda.json')), 'la suite corrió sin su carpeta');
  assert.ok(!fs.existsSync(path.join(c.state, 'quick-suite-ok')));
});

// 🔴 mutación: callar la carpeta que no se pudo borrar.
test('QuickSuite_CarpetaQueNoSeBorra_SeDice @story-10.33 @ac-3', { skip: (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) && 'chmod no impide borrar acá' }, () => {
  const c = armar();
  const f = path.join(c.watch, 'tests', 'ocupada.test.js');
  fs.writeFileSync(f, "'use strict';\nconst fs = require('fs');\nconst os = require('os');\nconst path = require('path');\nrequire('node:test').test('ocupada', () => { fs.chmodSync(path.dirname(os.tmpdir()), 0o500); });\n");
  const { m, env } = maquina(c);
  try {
    assert.strictEqual(correr(c, [f], env).status, 0, 'el veredicto de la suite no cambia');
    assert.match(fs.readFileSync(path.join(c.state, 'quick-suite.log'), 'utf8'), /no pude borrar la carpeta temporal de tests\/ocupada\.test\.js .*(EACCES|EPERM)/);
  } finally { for (const d of fs.readdirSync(m)) fs.chmodSync(path.join(m, d), 0o700); }
});
