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
 */
const http = require('http');
const { esperarHasta } = require('./time-budget.js');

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

module.exports = { DEAD_PID, deadPid, stopOffice, ownProcesses };
