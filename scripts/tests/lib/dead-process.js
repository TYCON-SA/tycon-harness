'use strict';
/**
 * dead-process.js — los números de proceso en las pruebas: uno que no existe (`deadPid`), para armar una sesión, un turno o
 * un candado «muerto», y el cierre de lo que la prueba arrancó sin cortar un proceso ajeno (`stopOffice`, `ownProcesses`).
 *
 * El número de un proceso que acaba de terminar no sirve: el sistema lo reusa enseguida (Windows sobre todo, y también
 * una Mac cargada), y la prueba que lo daba por muerto lo encuentra vivo. Este número es más grande que cualquiera que
 * den Linux, macOS o Windows, y es el que ya usaban otras pruebas que corren en Windows todas las noches. El arnés
 * acepta números de proceso hasta 2147483647. Si alguna vez no contesta «no existe», la función frena: una prueba no
 * sigue con un «muerto» que vive.
 *
 * Lo mismo vale para el candado del arnés que deja un proceso cortado a propósito: la operación siguiente lo encuentra
 * «vivo» si otro programa heredó su número. Después de un corte, la prueba pasa por `disownCutLock`, que confirma que el
 * cortado murió y deja el candado a nombre de `DEAD_PID`. Las suites de consola lo usan por la línea de comandos:
 *   node dead-process.js owner <candado>                     «<pid> <token>» del dueño, antes de cortarlo (nada si no hay)
 *   node dead-process.js disown <candado> <pid> <token|->    lo de arriba; escribe el número que quedó, o sale 1 y dice por qué
 *   node dead-process.js run <archivo> <guion> [<args>…]     corre el guion con node, anota su número en el archivo y sale
 *                                                            con su código (137 si lo cortó una señal)
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const { esperarHasta, esperarHastaSync } = require('./time-budget.js');

const DEAD_PID = 2147483646;

function deadPid() {
  try {
    process.kill(DEAD_PID, 0);
  } catch (e) {
    if (e.code === 'ESRCH') return DEAD_PID;
    throw new Error(`dead-process: el número ${DEAD_PID} no contesta «no existe» (${e.code})`);
  }
  throw new Error(`dead-process: el número ${DEAD_PID} contesta como un proceso vivo`);
}

const exists = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/**
 * Lo que contesta la oficina de ese candado por su puerto y con su clave: `{ pid }`, con `pid: null` si alguien atiende y
 * no dice su número en `ms`. Si nadie atiende da null: puede estar arrancando o ya cerrada, y se le vuelve a preguntar.
 */
function askOffice(lock, ms) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: lock.port, path: `/health?t=${lock.token}`, agent: false, timeout: ms, headers: { host: `127.0.0.1:${lock.port}` } }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('error', () => resolve(null));
      res.on('end', () => { try { resolve({ pid: JSON.parse(body).pid }); } catch { resolve({ pid: null }); } });
    });
    req.on('timeout', () => { resolve({ pid: null }); req.destroy(); });
    req.on('error', () => resolve(null));
    req.end();
  });
}

/**
 * Cierra la oficina de un candado (`{ pid, port, token }`) sólo si sigue siendo ella. Un número guardado no alcanza: si la
 * oficina ya se cerró, el sistema puede haberle dado ese número a otro programa, y cortarlo rompe una prueba vecina sin
 * decir nada (en Windows, un proceso cortado sale 1 y sin texto). En la duda no corta, y lo dice.
 * Devuelve `stopped`, `gone` (ya no estaba) o `left` (hay un proceso con ese número y no contestó como la oficina, o no
 * terminó).
 */
async function stopOffice(lock, { signal = 'SIGKILL', waitMs = 3000 } = {}) {
  const left = (why) => { console.error(`dead-process: el proceso ${lock.pid} ${why}`); return 'left'; };
  // pocos intentos: en Windows un puerto donde no atiende nadie puede tardar un par de segundos en decirlo
  const answer = await esperarHasta(() => (exists(lock.pid) ? askOffice(lock, waitMs) : { gone: true }), { que: 'la respuesta de la oficina', tope: waitMs, intervalo: 500 })
    .catch(() => ({ pid: null }));
  if (answer.gone) return 'gone';
  if (answer.pid !== lock.pid) return left('no contestó como la oficina de la prueba: no se corta');
  try { process.kill(lock.pid, signal); } catch { /* salió recién */ }
  return esperarHasta(() => !exists(lock.pid), { que: 'el cierre de la oficina', tope: waitMs, intervalo: 20 })
    .then(() => 'stopped', () => left('recibió la señal y no terminó'));
}

/**
 * Lo que arrancó una prueba, para cerrarlo al terminar: `child(proceso)` para uno que lanzó ella misma (Node sabe si ya
 * salió) y `office(candado)` para una oficina, que queda aparte y sólo se conoce por su candado.
 */
function ownProcesses() {
  const children = new Set();
  const offices = new Map();
  return {
    child(c) { children.add(c); return c; },
    office(lock) { if (lock && lock.pid) offices.set(`${lock.pid} ${lock.token}`, lock); return lock; },
    async stop() {
      const [kids, locks] = [[...children], [...offices.values()]];
      children.clear(); offices.clear();
      await Promise.all(kids.filter((c) => c.exitCode === null && c.signalCode === null)
        .map((c) => new Promise((resolve) => { c.once('exit', resolve); if (!c.kill('SIGKILL')) resolve(); })));
      await Promise.all(locks.map((lock) => stopOffice(lock)));
    },
  };
}

/**
 * Cuándo arrancó un proceso: `{ at, why }`, con `at` en milisegundos, o null si no está o el sistema no lo dice (`why`, lo
 * que contestó). Nunca es más tarde que la hora real, salvo centésimas.
 *   · Linux: de /proc, en centésimas de segundo. Su `ps` no sirve: le saca la fracción a la hora en que arrancó la máquina
 *     y a la del proceso, y contesta hasta 2 s antes de la real;
 *   · Mac: `ps` la da en segundos enteros, hasta 1 s antes de la real;
 *   · Windows: con fracciones. Los módulos se cargan por su ruta fija y con la búsqueda apagada: esa búsqueda tarda de 12 a
 *     28 s en la CI (scripts/lib/owner-window.js, FIXED_MODULES).
 */
const POWERSHELL_DIR = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0';
function startOfLinux(pid) {
  try {
    // el nombre del programa va entre paréntesis y puede traer espacios: se cuenta desde el último. El campo 22 son las
    // centésimas desde el arranque de la máquina (100 por segundo en todo Linux, sea cual sea su reloj interno)
    const stat = fs.readFileSync(`/proc/${Number(pid)}/stat`, 'utf8');
    const ticks = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]);
    // stable-data: el reloj sólo pasa a hora lo que lleva prendida la máquina; no se compara con ninguna fecha fija. Va antes:
    // si el sistema frena este proceso entre las dos lecturas, la hora sale más temprana, nunca más tarde
    const now = Date.now();
    const up = Number(fs.readFileSync('/proc/uptime', 'utf8').split(' ')[0]);
    const at = now - up * 1000 + ticks * 10;
    if (Number.isFinite(at)) return { at, why: null };
    return { at: null, why: `el sistema no dijo cuándo arrancó el ${pid}: /proc contestó sin forma` };
  } catch (e) {
    return { at: null, why: `el sistema no dijo cuándo arrancó el ${pid}: ${e.message}` };
  }
}
function startOf(pid) {
  if (process.platform === 'linux') return startOfLinux(pid);
  const query = `$ErrorActionPreference='Stop'; $PSModuleAutoLoadingPreference='None'; Import-Module '${POWERSHELL_DIR}\\Modules\\Microsoft.PowerShell.Utility\\Microsoft.PowerShell.Utility.psd1','${POWERSHELL_DIR}\\Modules\\CimCmdlets\\CimCmdlets.psd1'; `
    + `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}"; if ($p) { [Console]::Out.Write(([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds()) }`;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^PSModulePath$/i.test(k)));
  const r = process.platform === 'win32'
    ? spawnSync(`${POWERSHELL_DIR}\\powershell.exe`, ['-NoProfile', '-NonInteractive', '-Command', query], { encoding: 'utf8', timeout: 30000, windowsHide: true, env })
    : spawnSync('ps', ['-o', 'lstart=', '-p', String(Number(pid))], { encoding: 'utf8', timeout: 5000, env: { ...process.env, LC_ALL: 'C' } });
  const out = String(r.stdout || '').trim();
  const ms = process.platform === 'win32' ? Number(out || NaN) : Date.parse(out);
  if (Number.isFinite(ms)) return { at: ms, why: null };
  const said = [r.error && r.error.message, String(r.stderr || ''), out].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  return { at: null, why: `el sistema no dijo cuándo arrancó el ${pid} (salió ${r.status}): ${said || 'sin salida'}` };
}

/** Qué programa es, para el mensaje de un corte que falló. En Windows no se pregunta. */
function nameOf(pid) {
  if (process.platform === 'win32') return 'programa sin leer';
  const r = spawnSync('ps', ['-o', 'command=', '-p', String(Number(pid))], { encoding: 'utf8', timeout: 5000 });
  return String(r.stdout || '').trim().slice(0, 120) || 'programa sin nombre';
}

// lock.js se carga recién acá:este archivo también se usa copiado en una carpeta donde el arnés no está
const readOwner = (lockDir) => require(path.join(__dirname, '..', '..', 'setup', 'harness', 'lock.js')).readOwner(lockDir);

/**
 * El candado que dejó un proceso que la prueba cortó (`pid`, y el `token` de su toma si se leyó antes del corte) pasa a
 * nombre de `DEAD_PID`, para que la operación siguiente lo encuentre muerto siempre. Antes confirma dos cosas, y tira si
 * alguna no se cumple en `waitMs`:
 *   · el candado sigue siendo del que se cortó: el mismo número y la misma toma;
 *   · ese proceso murió: su número no existe, o lo tiene un programa que arrancó después de que se tomó el candado, que
 *     no puede ser su dueño.
 * La hora del candado no cambia: se escribe adentro del archivo que ya estaba. Devuelve el número que quedó.
 */
function disownCutLock(lockDir, { pid, token = null, waitMs = 30000 }) {
  const mine = () => {
    const o = readOwner(lockDir);
    if (!o) throw new Error(`dead-process: el corte no dejó un candado legible en ${lockDir}`);
    if (o.pid !== pid || (token && o.token !== token)) throw new Error(`dead-process: el candado es del proceso ${o.pid}, no de la toma del que cortó la prueba (${pid}): no se toca`);
    return o;
  };
  mine();
  const takenAt = fs.statSync(lockDir).mtimeMs;
  let looks = 0;
  let born = null;
  const died = () => {
    if (!exists(pid)) return true;
    // preguntar la hora de arranque cuesta: recién cuando no murió en un segundo, y después cada diez
    looks += 1;
    if (looks % 200 !== 20) return false;
    born = startOf(pid);
    // MEDICIÓN (T-2854): sale en el commit siguiente
    if (process.env.DEAD_PROCESS_TRACE) {
      const ps = Date.parse(String(spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } }).stdout || '').trim());
      fs.appendFileSync(process.env.DEAD_PROCESS_TRACE, `${JSON.stringify({ quien: nameOf(pid), real: Math.round(born.at - takenAt), ps: Math.round(ps - takenAt) })}\n`);
    }
    return born.at !== null && born.at > takenAt;
  };
  try { esperarHastaSync(died, { que: 'la muerte del proceso cortado', tope: waitMs }); } catch (e) {
    if (born && born.why) throw new Error(`dead-process: el ${pid} sigue vivo después del corte y no se sabe si es el dueño del candado: ${born.why}`);
    const times = born && born.at !== null ? `; el candado se tomó ${new Date(takenAt).toISOString()} y ese proceso arrancó ${new Date(born.at).toISOString()}: ${nameOf(pid)}` : '';
    throw new Error(`dead-process: el proceso ${pid} sigue vivo después del corte y es el dueño del candado (${e.message}${times})`);
  }
  const { host, token: left } = mine();
  const dead = deadPid();
  fs.writeFileSync(path.join(lockDir, 'pid'), `${[dead, host, left].filter((x) => x !== null).join('\n')}\n`);
  return dead;
}

module.exports = { DEAD_PID, deadPid, stopOffice, ownProcesses, startOf, disownCutLock };

function main([command, ...args]) {
  if (command === 'owner') {
    const o = readOwner(args[0]);
    if (o) console.log(`${o.pid} ${o.token || '-'}`);
    return 0;
  }
  if (command === 'disown') {
    try { console.log(disownCutLock(args[0], { pid: Number(args[1]), token: args[2] && args[2] !== '-' ? args[2] : null })); return 0; } catch (e) { console.error(e.message); return 1; }
  }
  if (command === 'run') {
    const r = spawnSync(process.execPath, args.slice(1), { stdio: 'inherit' });
    fs.writeFileSync(args[0], `${r.pid}\n`);
    return r.status === null ? 137 : r.status;
  }
  console.error('uso: node dead-process.js owner|disown|run …');
  return 2;
}
if (require.main === module) process.exitCode = main(process.argv.slice(2));
