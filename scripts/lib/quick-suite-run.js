#!/usr/bin/env node
'use strict';
/**
 * scripts/lib/quick-suite-run.js — corre la suite rápida del arranque sin trabar la máquina.
 *
 * Qué hace. El aplicador corre en cada arranque de cada sesión, y con él unas suites rápidas de las skills. Este guion
 * las corre con tres reglas:
 *   · versión: si lo vigilado (`--watch`, una o más carpetas) no cambió desde la última corrida VERDE, no corre. Una
 *     corrida roja, cortada o muerta no cuenta: el arranque siguiente la vuelve a correr;
 *   · tope: a lo sumo la mitad de los núcleos a la vez, mínimo 1. Cada suite corre aparte (`node --test <suite>`), en su
 *     propio grupo de procesos, con su carpeta temporal propia, sin las marcas de la sesión y con el tope de tiempo que
 *     le pone la puerta: pasado, se corta su grupo entero. La que deja algo en su carpeta temporal es roja;
 *   · candado: una sola corrida por máquina. Con el candado tomado por un proceso vivo, sale 0 sin esperar ni correr y
 *     lo deja escrito en `<state-dir>/quick-suite.log`. Un candado de un proceso muerto se toma;
 *   · turno: en una máquina con coordinadora pide el turno de las ejecuciones grandes, el de la suite completa
 *     (scripts/tools/heavy-turn.js). Con el turno de otro, sale 0 sin correr y lo deja escrito: la corre el arranque
 *     siguiente. Lo suelta al terminar o al cortarla.
 *
 * Por qué. Corrían enteras en cada arranque, un proceso por suite y sin candado: medido en una Mac, 15 s y 440 MB por
 * arranque; con cinco sesiones abriendo juntas, treinta procesos.
 *
 * Uso: node quick-suite-run.js --state-dir <carpeta> --watch <carpeta> [--watch <carpeta>…] <suite.test.js>…
 * Las suites corren con el Node de este programa primero en el PATH: una prueba que lanza `node` a secas usa ése, no el
 * de la consola (en la casa vacía, uno viejo no encontraría el Node del arnés).
 * Sale 0 (verde, ya probada o la corre otra sesión), 1 (roja o cortada) o 2 (mal llamado). Con alguna roja, imprime un
 * renglón «rojas: <suite> (<pruebas rojas>) · …»; si no corrió, «no corrió: <por qué>».
 * `TYCON_QUICK_SUITE_CORES` existe sólo para las pruebas: hace de cuenta que la máquina tiene esos núcleos.
 */

if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const LOCK = 'quick-suite.lock';
const STAMP = 'quick-suite-ok';
const LOG = 'quick-suite.log';
const LOG_MAX_BYTES = 256 * 1024;
// un candado sin pid es uno que se está creando; pasado este tiempo, quedó así porque el proceso murió en el medio
const LOCK_NO_PID_MS = 2 * 60 * 1000;

function parseArgs(argv) {
  const o = { stateDir: null, watch: [], files: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--state-dir') o.stateDir = argv[++i];
    else if (argv[i] === '--watch') o.watch.push(argv[++i]);
    else o.files.push(argv[i]);
  }
  return o.stateDir && o.watch.length && o.files.length && !o.watch.includes(undefined) ? o : null;
}

/** Huella de lo vigilado: ruta, tamaño y fecha de cada archivo, más la lista de suites y la versión de Node. */
function fingerprint(watch, files) {
  const h = crypto.createHash('sha1');
  h.update(`${process.version}\n${files.join('\n')}\n`);
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { h.update(`sin ${dir}\n`); return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) { try { const s = fs.statSync(p); h.update(`${p}|${s.size}|${s.mtimeMs}\n`); } catch (_) { /* se fue en el medio */ } }
    }
  };
  for (const w of watch) walk(path.resolve(w));
  return h.digest('hex');
}

function logLine(stateDir, text) {
  const f = path.join(stateDir, LOG);
  try {
    if (fs.statSync(f).size > LOG_MAX_BYTES) fs.writeFileSync(f, '');
  } catch (_) { /* todavía no existe */ }
  try { fs.appendFileSync(f, `${new Date().toISOString()} ${text}\n`); } catch (_) { /* el registro no es imprescindible */ }
}

function alive(pid) {
  if (!/^\d+$/.test(pid || '')) return false;
  try { process.kill(Number(pid), 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/**
 * Crea la carpeta del candado: true si la creó, false si ya estaba. Una copia parcial sin scripts/setup no tiene lock.js:
 * la crea directo, sin la espera de Windows, porque no correr dejaría a la máquina sin su suite.
 */
function createLockDir(dir) {
  let lock;
  try { lock = require('../setup/harness/lock.js'); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
  if (lock) return lock.mkdirExclusive(dir);
  try { fs.mkdirSync(dir); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; }
}

/** Toma el candado. Devuelve null si lo tomó, o el pid de quien lo tiene. */
function takeLock(stateDir) {
  const dir = path.join(stateDir, LOCK);
  for (let intento = 0; intento < 2; intento++) {
    if (createLockDir(dir)) {
      fs.writeFileSync(path.join(dir, 'pid'), String(process.pid));
      return null;
    }
    let pid = '';
    try { pid = fs.readFileSync(path.join(dir, 'pid'), 'utf8').trim(); } catch (_) { /* sin pid todavía */ }
    if (alive(pid)) return pid;
    if (!pid) {
      let age = Infinity;
      try { age = Date.now() - fs.statSync(dir).mtimeMs; } catch (_) { /* lo soltaron en el medio */ }
      if (age < LOCK_NO_PID_MS) return '?';
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return '?';
}

function releaseLock(stateDir) {
  const dir = path.join(stateDir, LOCK);
  try {
    if (fs.readFileSync(path.join(dir, 'pid'), 'utf8').trim() === String(process.pid)) fs.rmSync(dir, { recursive: true, force: true });
  } catch (_) { /* ya no está */ }
}

function cap() {
  const fake = Number(process.env.TYCON_QUICK_SUITE_CORES);
  const cpus = fake > 0 ? fake : (os.availableParallelism ? os.availableParallelism() : os.cpus().length);
  return Math.max(1, Math.floor(cpus / 2));
}

const LAB = require('./lab-home.js');
const WIN = process.platform === 'win32';
// Sin el corredor de la puerta (una copia parcial), el tope de cada suite es éste.
const TOPE_SIN_CORREDOR_MS = 10 * 60000;
// Después del SIGTERM al grupo de una suite cortada por su tope, el SIGKILL.
const GRACIA_MS = 5000;
// Lo que se espera a que cierren los tubos de una suite ya terminada, para leer sus últimos renglones.
const TUBOS_MS = 2000;
const duracion = (ms) => (ms >= 60000 ? `${Math.round(ms / 60000)} min` : `${Math.round(ms / 1000)} s`);

/**
 * La ruta de una suite como la escribe suites.json (y como la anota el registro de tiempos), con barras. Una suite de
 * las skills (las del arranque) va relativa a la carpeta `skills` (la raíz `agent-skills` de suites.json); otra, a la
 * carpeta `scripts` (la raíz `arnes`) de la primera carpeta hacia arriba con `.git`, y sin ninguna, de la de arriba de lo
 * vigilado.
 */
function rutaDeSuite(file, watch) {
  const abs = path.resolve(file);
  const rel = (d) => path.relative(d, abs).split(path.sep).join('/').replace(/^scripts\//, '');
  for (let d = path.dirname(abs); d !== path.dirname(d); d = path.dirname(d)) if (path.basename(d) === 'skills') return rel(d);
  for (let d = path.dirname(abs); d !== path.dirname(d); d = path.dirname(d)) if (fs.existsSync(path.join(d, '.git'))) return rel(d);
  return rel(path.dirname(path.resolve(watch[0])));
}

/**
 * El tope de cada suite: el mismo que le pone la puerta (run-suites-json.js, `topeDeSuite`), con el registro de tiempos
 * de la máquina. Sin ese corredor al lado, TOPE_SIN_CORREDOR_MS.
 */
function topes(env) {
  try {
    const rs = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'run-suites-json.js'));
    const runs = rs.historialDeTiempos(env);
    return (ruta) => rs.topeDeSuite(ruta, runs, env);
  } catch (_) {
    return () => ({ ms: TOPE_SIN_CORREDOR_MS, por: 'sin el corredor de la puerta al lado' });
  }
}

// Lo que corre en este momento, para el corte (`cut` de main): cada suite viva, la casa y la carpeta de la corrida.
const vivas = new Set();
let casa = null;
let tmps = null;
function borrar(dir) {
  if (!dir) return;
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* la limpia el sistema */ }
}
/** Mata el grupo entero de una suite: en Windows, su árbol. */
function matarGrupo(pid, sig) {
  if (WIN) { try { require('child_process').spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore', windowsHide: true, timeout: 15000 }); } catch (_) { /* ya murió */ } return; }
  try { process.kill(-pid, sig); } catch (_) { /* ya murió */ }
}
function cortarTodo() {
  for (const v of vivas) matarGrupo(v.pid, 'SIGKILL');
  vivas.clear();
  borrar(tmps);
  tmps = null;
  borrar(casa);
  casa = null;
}

/** El ambiente común de las suites: sin las marcas de la sesión y con la casa propia. */
function ambienteBase() {
  // corrido desde dentro de otro `node --test`, la variable le diría a este que reporte al de afuera en vez de correr
  const env = LAB.sinMarcasDeLaSesion(process.env);
  delete env.NODE_TEST_CONTEXT;
  // Las suites corren con una casa propia, vacía, que se borra al terminar: lo que escriben en la carpeta del estado
  // (los renglones de las fallas que provocan a propósito en hook-errors.log, file-events/, el caché de carpetas de
  // historias) no cae en la de la persona que arranca la sesión. TYCON_HOME se saca: con ella puesta, la carpeta del
  // estado sale de ahí y no de la casa (scripts/setup/harness/tycon-home.js).
  env.HOME = casa;
  env.USERPROFILE = casa;
  delete env.TYCON_HOME;
  // En la casa vacía no está el enlace del arnés instalado, que es como lo encuentran las skills de un clon aparte
  // (lib/harness-path.js); sin él, el freno de escrituras de consola no tiene el lector común de comandos y tira al
  // cargar. Este guion es parte de un arnés: se les dice ese. Una variable que ya trae quien lo lanza no se pisa
  if (!env.TYCON_GUIDES_DIR && !env.TCG) env.TYCON_GUIDES_DIR = path.resolve(__dirname, '..', '..');
  return nodeDelProgramaPrimero(env);
}

/**
 * El Node de este programa primero en el PATH de las suites. En la casa vacía no está el Node propio del arnés
 * (`<casa>/node/current`): una prueba que lanza `node` a secas tomaba el de la consola, y con uno viejo el piso de Node
 * (node-floor.js) no encontraba a quién pedirle el suyo y la suite salía roja con el arnés sano.
 * En Windows el PATH se llama `Path` y no distingue mayúsculas: se deja una sola variable.
 */
function nodeDelProgramaPrimero(env, { execPath = process.execPath, plataforma = process.platform } = {}) {
  const win = plataforma === 'win32';
  const sep = win ? ';' : ':';
  const dir = (win ? path.win32 : path.posix).dirname(execPath);
  const claves = Object.keys(env).filter((k) => (win ? k.toUpperCase() === 'PATH' : k === 'PATH'));
  const clave = claves[0] || 'PATH';
  const igual = (d) => (win ? d.toLowerCase() === dir.toLowerCase() : d === dir);
  const resto = String(env[clave] || '').split(sep).filter((d) => d && !igual(d));
  for (const k of claves) delete env[k];
  env[clave] = [dir, ...resto].join(sep);
  return env;
}

// Lo que se guarda de la salida de una suite: los nombres de sus pruebas rojas y el renglón del piso de Node.
const ROJAS_MAX = 3;
const PISO_DE_NODE = /Node \d+\.\d+\.\d+: el arnés necesita Node \d+ o más/;
/** Lee la salida de una suite renglón por renglón, sin guardarla entera: `{ leer(chunk), rojas, piso }`. */
function lectorDeSalida() {
  const o = { rojas: [], piso: null };
  let resto = '';
  const renglon = (l) => {
    const m = /^\s*not ok \d+ - (.+)$/.exec(l);
    if (m && o.rojas.length < ROJAS_MAX && !o.rojas.includes(m[1].trim())) o.rojas.push(m[1].trim());
    const p = !o.piso && PISO_DE_NODE.exec(l);
    if (p) o.piso = p[0];
  };
  o.leer = (chunk) => {
    const partes = (resto + chunk).split('\n');
    resto = partes.pop();
    // un renglón sin fin que crece sin parar no se guarda entero
    if (resto.length > 64 * 1024) resto = resto.slice(-1024);
    for (const l of partes) renglon(l);
  };
  o.fin = () => { if (resto) renglon(resto); resto = ''; };
  return o;
}
/** Una suite roja en un renglón: su ruta, sus pruebas rojas y, si la frenó el piso de Node, ese renglón. */
function resumenDeRoja(ruta, lector) {
  const pruebas = lector.rojas.length ? ` (${lector.rojas.join('; ')})` : '';
  return `${ruta}${pruebas}${lector.piso ? ` — ${lector.piso}` : ''}`;
}

/**
 * Corre UNA suite: `node --test <archivo>` en su propio grupo de procesos, con su carpeta temporal propia y su tope.
 * Devuelve 0 o 1 y deja escrito en el registro lo que la hizo roja: su tope, o lo que dejó en su carpeta temporal.
 */
function runOne(file, ruta, { env, tope, base, stateDir, rojas }) {
  return new Promise((resolve) => {
    const carpeta = LAB.carpetaDeSuite(tmps, path.basename(file));
    if (carpeta.problem) { logLine(stateDir, `${ruta} no corrió: ${carpeta.problem}`); rojas.push(`${ruta} (no corrió)`); resolve(1); return; }
    // la cuenta de prueba que ya venga es de la suite que lanzó a este corredor, y queda afuera de la carpeta de ésta
    const own = { ...env };
    delete own.TYCON_TEST_ACCOUNT_HOME;
    // la salida en TAP se lee al pasar, para decir qué prueba salió roja; no se guarda entera
    const child = spawn(process.execPath, ['--test', '--test-reporter=tap', file], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], detached: !WIN, env: LAB.entornoDeSuite(own, carpeta.dir) });
    const lector = lectorDeSalida();
    for (const s of [child.stdout, child.stderr]) if (s) { s.setEncoding('utf8'); s.on('data', lector.leer); s.on('error', () => { /* la salida no decide el veredicto */ }); }
    // 'exit' puede llegar con salida todavía en los tubos: se lee hasta que cierran, con un tope por si un proceso de
    // fondo de la suite los deja abiertos (lo que falte sólo le quita nombres al renglón, no cambia el veredicto)
    const tubosCerrados = Promise.all([child.stdout, child.stderr].map((s) => new Promise((r) => {
      if (!s || s.destroyed || s.readableEnded) { r(); return; }
      s.once('close', r);
      s.once('end', r);
    })));
    const leerHastaElCierre = () => new Promise((r) => {
      const t = setTimeout(r, TUBOS_MS);
      if (t.unref) t.unref();
      tubosCerrados.then(() => { clearTimeout(t); r(); });
    });
    const roja = (motivo) => {
      lector.fin();
      const r = resumenDeRoja(ruta, lector);
      rojas.push(motivo ? `${r} — ${motivo}` : r);
      if (!motivo) logLine(stateDir, `${r}: roja`);
    };
    const v = { pid: child.pid };
    if (child.pid) vivas.add(v);
    let cortada = false;
    let gracia = null;
    const timer = tope.ms ? setTimeout(() => {
      cortada = true;
      matarGrupo(child.pid, 'SIGTERM');
      gracia = setTimeout(() => matarGrupo(child.pid, 'SIGKILL'), GRACIA_MS);
    }, tope.ms) : null;
    let listo = false;
    const fin = async (code) => {
      if (listo) return;
      listo = true;
      clearTimeout(timer);
      clearTimeout(gracia);
      // lo que la suite dejó corriendo en su grupo no sigue después de ella. En Windows no hay grupo: terminada la suite,
      // su número de proceso puede ser ya de otro programa, y no se corta nada
      if (child.pid && !WIN) matarGrupo(child.pid, 'SIGKILL');
      vivas.delete(v); // antes de esperar: su grupo ya no es de esta suite, y un corte en la espera no lo vuelve a matar
      await leerHastaElCierre();
      // los de fondo que se fueron de su grupo terminan antes de medir (o se cortan pasado el tope, y se dice): lo que
      // escriben o borran tarde no cambia el veredicto según la carga (T-1893). La cortada por su tope no espera.
      const espera = LAB.esperarALaSuite ? await LAB.esperarALaSuite(carpeta.dir, { tope: cortada ? 0 : LAB.topeDeEspera(env) }) : null;
      const dijoEspera = LAB.detalleDeLaEspera ? LAB.detalleDeLaEspera(espera, ruta) : null;
      if (dijoEspera) logLine(stateDir, dijoEspera.trim());
      for (const renglon of LAB.casasSeguidas(carpeta.dir, ruta)) logLine(stateDir, renglon);
      const j = LAB.juzgarLoQueQueda(carpeta.dir, ruta, base);
      if (j.noBorrada) logLine(stateDir, `no pude borrar la carpeta temporal de ${ruta} (${carpeta.dir}): ${j.noBorrada}`);
      if (cortada) {
        logLine(stateDir, `${ruta} cortada por el tope de ${duracion(tope.ms)} (${tope.por})${j.dejo ? `: dejó ${j.dejo} entradas, no se juzgan` : ''}`);
        roja(`cortada por el tope de ${duracion(tope.ms)}`);
        resolve(1);
        return;
      }
      if (j.pideSalir) logLine(stateDir, `${ruta} ya no deja nada en su carpeta temporal: sacala de scripts/tests/fixtures/leftover-tmp-baseline.json`);
      if (j.rojo) {
        logLine(stateDir, `${ruta} ${LAB.detalleDeLoQueDejo(j)}`);
        roja('dejó archivos en su carpeta temporal');
        resolve(1);
        return;
      }
      if (code !== 0) roja();
      resolve(code === 0 ? 0 : 1);
    };
    child.on('error', () => fin(1));
    child.on('exit', (code) => fin(code));
  });
}

/** Corre las suites de a `cap()` a la vez, cada una aparte. 0 si todas salieron verdes y limpias. */
async function runSuites(files, { stateDir, watch }) {
  try {
    casa = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-suite-casa-'));
    tmps = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-suite-tmps-'));
  } catch (e) {
    logLine(stateDir, `no pude crear la casa o la carpeta temporal de esta ejecución en ${os.tmpdir()} (${e.code || e.message}): no corre`);
    cortarTodo();
    return 1;
  }
  const env = ambienteBase();
  const topeDe = topes(process.env);
  const leida = LAB.leerBaseDeLoQueQueda(path.join(__dirname, '..', 'tests', 'fixtures', 'leftover-tmp-baseline.json'));
  if (leida.problem) logLine(stateDir, `la línea de base de lo que dejan las suites no se deja leer: ${leida.problem}`);
  const cola = files.map((_, i) => i);
  let rc = 0;
  // las rojas de cada suite en su lugar de la lista: el renglón sale en el orden de la lista y no en el de quien termina
  // primero, así dos corridas iguales dicen lo mismo
  const rojasPorSuite = files.map(() => []);
  const trabajador = async () => {
    while (cola.length) {
      const i = cola.shift();
      const file = files[i];
      const ruta = rutaDeSuite(file, watch);
      rc = (await runOne(file, ruta, { env, tope: topeDe(ruta), base: leida.suites, stateDir, rojas: rojasPorSuite[i] })) || rc;
    }
  };
  await Promise.all(Array.from({ length: Math.min(cap(), files.length) }, trabajador));
  cortarTodo();
  // lo que el instalador muestra en el aviso: qué suite y qué prueba salieron rojas, en un renglón
  const rojas = rojasPorSuite.flat();
  if (rojas.length) process.stdout.write(`rojas: ${rojas.join(' · ')}\n`);
  return rc;
}

/**
 * El turno de las ejecuciones grandes de la máquina (scripts/tools/heavy-turn.js), el mismo de la suite completa: la
 * suite rápida corre varias suites a la vez, y junto a una completa o a un pase deja la máquina sin memoria. Sin
 * coordinadora no hay turno que pedir y corre como siempre. `{ ok, taken, message, ht }`. Sin poder pedirlo (una copia
 * parcial sin el guion del turno, o un error al leerlo) corre igual y lo deja escrito: frenar el arranque por eso dejaría
 * a la máquina sin su suite.
 */
function pedirTurno(stateDir) {
  let ht;
  try { ht = require(path.join(__dirname, '..', 'tools', 'heavy-turn.js')); } catch (e) {
    logLine(stateDir, `no pude cargar el turno de las ejecuciones grandes (${String(e.message).split('\n')[0]}): la corro sin turno`);
    return { ok: true, taken: false };
  }
  // no es un portón: no se anota en la fila del «arrancá» ni gasta el de su sesión (heavy-turn.js, `queue`)
  try { return { ...ht.take({ what: 'la suite rápida del arranque', queue: false }), ht }; } catch (e) {
    logLine(stateDir, `no pude pedir el turno de las ejecuciones grandes (${String(e.message).split('\n')[0]}): la corro sin turno`);
    return { ok: true, taken: false };
  }
}

function soltarTurno(turno) {
  if (turno && turno.taken && turno.ht) { try { turno.ht.release(); } catch (_) { /* un turno de un proceso muerto se libera solo */ } }
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (!o) { process.stderr.write('uso: node quick-suite-run.js --state-dir <carpeta> --watch <carpeta>… <suite.test.js>…\n'); return 2; }
  fs.mkdirSync(o.stateDir, { recursive: true });
  const print = fingerprint(o.watch, o.files);
  let done = '';
  try { done = fs.readFileSync(path.join(o.stateDir, STAMP), 'utf8').trim(); } catch (_) { /* nunca salió verde */ }
  if (done === print) return 0;
  const holder = takeLock(o.stateDir);
  // por qué no corrió también va a la salida: quien la corre a mano para ver una falla se entera
  if (holder) { logLine(o.stateDir, `otra sesión (pid ${holder}) está corriendo la suite rápida: este arranque no la corre`); process.stdout.write(`no corrió: otra sesión (pid ${holder}) la está corriendo\n`); return 0; }
  const turno = pedirTurno(o.stateDir);
  if (!turno.ok) {
    logLine(o.stateDir, `${turno.message}: este arranque no corre la suite rápida; la corre el siguiente`);
    process.stdout.write(`no corrió: ${turno.message}\n`);
    releaseLock(o.stateDir);
    return 0;
  }
  // el corte mata el grupo de CADA suite viva (no sólo el último hijo) y borra sus carpetas
  const cut = () => { cortarTodo(); soltarTurno(turno); releaseLock(o.stateDir); process.exit(1); };
  process.on('SIGTERM', cut);
  process.on('SIGINT', cut);
  process.on('SIGHUP', cut);
  try {
    const rc = await runSuites(o.files, o);
    if (rc === 0) fs.writeFileSync(path.join(o.stateDir, STAMP), `${print}\n`);
    else { try { fs.rmSync(path.join(o.stateDir, STAMP), { force: true }); } catch (_) { /* no estaba */ } }
    return rc;
  } finally {
    soltarTurno(turno);
    releaseLock(o.stateDir);
  }
}

if (require.main === module) main().then((rc) => process.exit(rc), (e) => { process.stderr.write(`quick-suite-run: ${e.message}\n`); process.exit(1); });

module.exports = { fingerprint, cap, rutaDeSuite, takeLock, nodeDelProgramaPrimero, lectorDeSalida, resumenDeRoja };
