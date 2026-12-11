'use strict';
/**
 * pr-keeper-pause.js — la pausa del cuidador de pedidos mientras el dueño firma (T-831).
 *
 * POR QUÉ EXISTE. El freno de firmas (owner-window.js) niega la firma con una consola de fondo viva: una que encola o trae
 * main durante la firma cambiaría lo firmado. El cuidador de pedidos es una de esas, y la coordinadora lo paraba y lo
 * relanzaba en cada firma (unas doce veces en un día). Decisión del dueño: sólo el cuidador se pausa solo; toda otra
 * consola de fondo sigue frenando la firma como siempre.
 *
 * CÓMO. Dos archivos en la carpeta del cuidador:
 *   pause.json    la pausa pedida, `{ at, until }`: vale PAUSA_MS. La pide el freno de firmas cuando el cuidador es la
 *                 única consola que frena.
 *   in-pass.json  `{ pid, at }`: el cuidador está en una vuelta. Lo escribe antes de mirar la pausa y lo borra al terminar.
 * El orden hace segura la pausa sin candado: el cuidador anota que entra y después mira la pausa (con una vigente, se va
 * sin hacer nada); el freno pide la pausa y después mira si hay una vuelta en curso. Si el freno no ve ninguna, la vuelta
 * siguiente ya ve la pausa. Si ve una, la firma espera: la vuelta dura un minuto o dos.
 */
const fs = require('fs');
const path = require('path');
const { stateDir } = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'));

// lo que dura una pausa: el click del dueño vale 10 minutos (owner-window.js VENCE_CLICK_MS), y dos más para correr el
// comando firmado; vencida, el cuidador sigue solo
const PAUSA_MS = 12 * 60 * 1000;

const carpeta = (home) => path.join(stateDir(home), 'pr-keeper');
const pausaDe = (home) => path.join(carpeta(home), 'pause.json');
const vueltaDe = (home) => path.join(carpeta(home), 'in-pass.json');

function leer(archivo) { try { return JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch { return null; } }
function escribir(archivo, valor) {
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const tmp = `${archivo}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(valor));
  fs.renameSync(tmp, archivo);
}
const procesoVivo = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** Pide la pausa por PAUSA_MS. Devuelve hasta cuándo, o lanza si no se pudo escribir (quien la pide sigue frenando). */
function pedir({ home, now = Date.now() } = {}) {
  const until = now + PAUSA_MS;
  escribir(pausaDe(home), { at: new Date(now).toISOString(), until: new Date(until).toISOString() });
  return until;
}

/** Hasta cuándo vale la pausa pedida (en milisegundos), o NaN. */
function hasta({ home } = {}) {
  const p = leer(pausaDe(home));
  return p ? Date.parse(p.until) : NaN;
}

/**
 * ¿El cuidador vivo mira la pausa? Lo anota en su latido (`keeper.json`, `respetaPausa` igual a su número de proceso). Uno
 * de una versión anterior no lo anota: con él, la firma frena como siempre.
 */
function cuidadorLaRespeta({ home, vivo = procesoVivo } = {}) {
  const k = leer(path.join(carpeta(home), 'keeper.json'));
  return Boolean(k && Number.isInteger(k.pid) && k.pid > 0 && k.respetaPausa === k.pid && vivo(k.pid));
}

/** ¿Hay una pausa vigente? Un archivo roto no es pausa: el cuidador sigue, del lado de siempre. */
function vigente({ home, now = Date.now() } = {}) {
  const p = leer(pausaDe(home));
  const hasta = p && Date.parse(p.until);
  return Number.isFinite(hasta) && hasta > now;
}

/**
 * El cuidador entra a una vuelta: anota que entra y después mira la pausa. true si puede hacer la vuelta; false si hay
 * una pausa vigente (ya borró su anotación). Sin poder anotar, no entra: el freno no sabría que corre.
 */
function entrar({ home, pid = process.pid, now = Date.now() } = {}) {
  try { escribir(vueltaDe(home), { pid, at: new Date(now).toISOString() }); } catch { return false; }
  if (!vigente({ home, now })) return true;
  salir({ home, pid });
  return false;
}

/** El cuidador sale de la vuelta: borra su anotación, si es suya. */
function salir({ home, pid = process.pid } = {}) {
  const v = leer(vueltaDe(home));
  if (v && v.pid === pid) { try { fs.rmSync(vueltaDe(home), { force: true }); } catch { /* la de un proceso muerto no cuenta */ } }
}

/** ¿El cuidador está en una vuelta? Con la anotación de un proceso vivo. Ilegible, en duda: sí. */
function enVuelta({ home, vivo = procesoVivo } = {}) {
  let texto;
  try { texto = fs.readFileSync(vueltaDe(home), 'utf8'); } catch (e) { return e.code !== 'ENOENT'; }
  let v;
  try { v = JSON.parse(texto); } catch { return true; }
  return !(v && Number.isInteger(v.pid) && v.pid > 0) || vivo(v.pid);
}

module.exports = { PAUSA_MS, pedir, vigente, hasta, cuidadorLaRespeta, entrar, salir, enVuelta, pausaDe, vueltaDe };
