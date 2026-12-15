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
// La carpeta del estado, la misma que usa el freno de firmas. Se busca al usarla, nunca al cargar: el freno carga esta
// pieza también en copias mínimas del arnés (las de sus pruebas), y sin ninguna de las dos lecturas el cuidador frena como
// siempre en vez de romper al freno.
const LECTURAS_DEL_ESTADO = [
  path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'),
  path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'),
];
function stateDir(home) {
  const lectura = LECTURAS_DEL_ESTADO.find((c) => fs.existsSync(c));
  if (!lectura) throw new Error('no encuentro dónde vive el estado del arnés');
  return require(lectura).stateDir(home);
}

// lo que dura una pausa; vencida, el cuidador sigue solo. La ventana de firmas ya no la pide (las consolas de fondo no
// frenan una firma): queda para quien la pida a mano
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

// un latido más viejo que esto es de un cuidador que ya no late: dos vueltas largas y cinco minutos (pr-keeper.js vencidoMs)
const LATIDO_VIEJO_MS = (2 * 540 + 300) * 1000;

/**
 * ¿La consola `consola` (un número de proceso del árbol `arbol`, `{ pid, ppid }`) corre el cuidador que mira la pausa? Sí
 * con el latido del cuidador (`keeper.json`) reciente, de un proceso vivo que es esa consola o cuelga de ella, y con
 * `respetaPausa` igual a su número: uno de una versión anterior no lo anota, y otra consola con el mismo nombre no es el
 * proceso del latido. Sin ver el árbol hasta él (en Windows se leen sólo los procesos cercanos), no: la firma frena.
 */
function cuidadorLaRespeta({ home, consola, arbol, vivo = procesoVivo, now = Date.now() } = {}) {
  let k;
  try { k = leer(path.join(carpeta(home), 'keeper.json')); } catch { return false; }
  if (!(k && Number.isInteger(k.pid) && k.pid > 0 && k.respetaPausa === k.pid && vivo(k.pid))) return false;
  const latido = Date.parse(k.beatAt);
  if (!(Number.isFinite(latido) && now - latido >= 0 && now - latido <= LATIDO_VIEJO_MS)) return false;
  if (!Number.isInteger(consola) || !Array.isArray(arbol)) return false;
  const padre = new Map(arbol.map((p) => [Number(p.pid), Number(p.ppid)]));
  for (let pid = k.pid, pasos = 0; Number.isInteger(pid) && pid > 1 && pasos < 32; pid = padre.get(pid), pasos += 1) {
    if (pid === consola) return true;
  }
  return false;
}

/** ¿Hay una pausa vigente? Un archivo roto no es pausa: el cuidador sigue, del lado de siempre. */
function vigente({ home, now = Date.now() } = {}) {
  const p = leer(pausaDe(home));
  const hasta = p && Date.parse(p.until);
  return Number.isFinite(hasta) && hasta > now;
}

/**
 * El cuidador entra a una vuelta: anota que entra y después mira la pausa. `{ ok: true }` si puede hacer la vuelta;
 * `{ ok: false, motivo }` con una pausa vigente (ya borró su anotación) o sin poder anotar: sin la anotación el freno no
 * sabría que corre, así que tampoco entra, y el motivo lo dice.
 */
function entrar({ home, pid = process.pid, now = Date.now() } = {}) {
  try { escribir(vueltaDe(home), { pid, at: new Date(now).toISOString() }); } catch (e) {
    return { ok: false, motivo: `no pude anotar la vuelta (${(e && (e.code || e.message)) || 'sin motivo'}): no la hago, para no correr sin que el freno de firmas lo vea` };
  }
  if (!vigente({ home, now })) return { ok: true };
  salir({ home, pid });
  return { ok: false, motivo: 'pausado mientras el dueño firma' };
}

/** El cuidador sale de la vuelta: borra su anotación, si es suya. */
function salir({ home, pid = process.pid } = {}) {
  const v = leer(vueltaDe(home));
  if (v && v.pid === pid) { try { fs.rmSync(vueltaDe(home), { force: true }); } catch { /* la de un proceso muerto no cuenta */ } }
}

/** ¿El cuidador está en una vuelta? Con la anotación de un proceso vivo. Ilegible, en duda: sí. */
function enVuelta({ home, vivo = procesoVivo } = {}) {
  let texto;
  try { texto = fs.readFileSync(vueltaDe(home), 'utf8'); } catch (e) { return !e || e.code !== 'ENOENT'; }
  let v;
  try { v = JSON.parse(texto); } catch { return true; }
  return !(v && Number.isInteger(v.pid) && v.pid > 0) || vivo(v.pid);
}

module.exports = { PAUSA_MS, pedir, vigente, hasta, cuidadorLaRespeta, entrar, salir, enVuelta, pausaDe, vueltaDe };
