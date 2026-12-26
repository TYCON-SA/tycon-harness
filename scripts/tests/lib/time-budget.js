'use strict';
// time-budget.js — los tiempos de una prueba, en un solo lugar: esperar por una condición y medir procesador.
//
// Por qué existe: una prueba que espera un plazo de reloj fijo, o que afirma «tardó menos de N ms» con el reloj de
// pared, sale roja con la máquina cargada sin que nada se haya roto: el reloj sigue corriendo mientras la prueba espera
// su turno de procesador. Dos formas reemplazan a todas las de antes:
//   · `esperarHasta(cond, { que, tope, intervalo })` (y `esperarHastaSync`, para el código que no es asíncrono): mira la
//     condición hasta que da algo distinto de falso. El tope se cuenta en intentos (tope / intervalo), no con el reloj;
//     si vence, sale un error «no medido: <que> no pasó en <tope> ms» con `name: 'NoMedido'`, que no es un rojo de
//     aserción: no se pudo medir, no se midió algo roto.
//   · `tiempoDeProcesador(fn)`: los milisegundos de procesador de la función (`process.cpuUsage`), que la carga de la
//     máquina casi no mueve. Para vigilar un recorrido cuadrático, compará el de n con el de 4n, no contra un número.
// La regla que pide usarlo vive en scripts/lib/test-machine-rules.js (regla «reloj»).
const os = require('os');

// El tope único: lo bastante largo para una máquina cargada, lo bastante corto para que una espera rota no cuelgue la
// suite. Quien llama puede pasar el suyo.
const TOPE_MS = 30000;
const INTERVALO_MS = 50;

function noMedido(que, tope) {
  const e = new Error(`no medido: ${que} no pasó en ${tope} ms`);
  e.name = 'NoMedido';
  return e;
}

function opciones({ que, tope = TOPE_MS, intervalo = INTERVALO_MS } = {}) {
  if (!que || typeof que !== 'string') throw new TypeError('esperarHasta: falta `que` (qué se espera, para el aviso)');
  if (!(tope > 0) || !(intervalo > 0)) throw new TypeError('esperarHasta: `tope` e `intervalo` son milisegundos mayores que 0');
  return { que, tope, intervalo, intentos: Math.max(1, Math.ceil(tope / intervalo)) };
}

/** Espera asíncrona: devuelve lo que dio la condición, o rechaza con «no medido». */
async function esperarHasta(cond, opts) {
  const { que, tope, intervalo, intentos } = opciones(opts);
  for (let i = 0; i < intentos; i++) {
    const v = await cond();
    if (v) return v;
    await new Promise((r) => setTimeout(r, intervalo));
  }
  throw noMedido(que, tope);
}

const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** La misma espera, sincrónica (duerme el hilo entre intento e intento): para código que no es asíncrono. */
function esperarHastaSync(cond, opts) {
  const { que, tope, intervalo, intentos } = opciones(opts);
  for (let i = 0; i < intentos; i++) {
    const v = cond();
    if (v) return v;
    dormir(intervalo);
  }
  throw noMedido(que, tope);
}

const ms = (u) => (u.user + u.system) / 1000;

/** Los milisegundos de procesador de `fn` (de este proceso); con una función asíncrona, una promesa de ese número. */
function tiempoDeProcesador(fn) {
  const antes = process.cpuUsage();
  const r = fn();
  if (r && typeof r.then === 'function') return r.then(() => ms(process.cpuUsage(antes)));
  return ms(process.cpuUsage(antes));
}

/**
 * Cuántas veces más tardó lo largo que lo corto, con un piso para lo corto: en Windows el tiempo de procesador avanza de
 * a ~15 ms, y con un corto que sale 0 un recorrido lineal parece cuadrático. Quien la usa elige un largo que, si el
 * recorrido fuera cuadrático, pase los 400 ms (8 veces el piso): con menos, el piso lo esconde.
 */
const PISO_MS = 50;
const vecesMas = (grande, chico) => grande / Math.max(chico, PISO_MS);

// reloj: `esperaPorNucleo` mide a propósito el reloj de pared contra el procesador: lo que se mide es la espera de turno.
/**
 * Cuánto espera su turno este proceso: el reloj que tarda en gastar `cpuMs` de procesador, dividido por ese procesador
 * (la mediana de `muestras` medidas). Con la máquina holgada da 1; con k procesos por núcleo esperando turno, unas k: la
 * misma carga por núcleo que la de un minuto. `cpuMs` de 100: en Windows el procesador avanza de a ~15 ms, y con menos
 * un paso de más mueve la cuenta la mitad.
 */
function esperaPorNucleo({ cpuMs = 100, muestras = 3 } = {}) {
  const medidas = [];
  for (let k = 0; k < muestras; k++) {
    const desde = process.hrtime.bigint();
    const antes = process.cpuUsage();
    let gastado = 0;
    while (gastado < cpuMs) gastado = ms(process.cpuUsage(antes));
    medidas.push(Number(process.hrtime.bigint() - desde) / 1e6 / gastado);
  }
  medidas.sort((a, b) => a - b);
  return Math.max(1, medidas[medidas.length >> 1]);
}

/**
 * Cuántas veces crece un plazo de reloj con la carga de la máquina: 1 con la máquina holgada, y la carga de un minuto por
 * núcleo, hasta 4, con la máquina cargada. Es la misma cuenta del tope de las reglas del empuje (su `capFor`), leída de
 * ahí para que no haya dos. Sirve para el plazo que una prueba le da a un programa que mide su propio reloj (un freno
 * con su tiempo para decidir): lo que se prueba sigue medido aparte, por procesador o por crecimiento.
 * En Windows Node no tiene la carga de un minuto (`os.loadavg()` da siempre 0) y el factor quedaba en 1 con la máquina
 * cargada: ahí la carga por núcleo sale de `esperaPorNucleo`. `medida` puede traer `carga` y `nucleos` (los de `capFor`),
 * `plataforma` (la de `process.platform`) y `espera` (la función que mide la espera, para las pruebas).
 */
function factorDeCarga(medida = {}) {
  const { capFor, BASE_CAP_MS } = require('../../hooks/pre-push-repo-rules.js');
  const { plataforma = process.platform, espera = esperaPorNucleo, ...deCapFor } = medida;
  if (plataforma === 'win32' && deCapFor.carga === undefined) {
    const nucleos = deCapFor.nucleos || (typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length);
    Object.assign(deCapFor, { nucleos, carga: espera() * nucleos });
  }
  return capFor({ env: {}, ...deCapFor }).ms / BASE_CAP_MS;
}

module.exports = { TOPE_MS, INTERVALO_MS, PISO_MS, esperarHasta, esperarHastaSync, tiempoDeProcesador, vecesMas, noMedido, factorDeCarga, esperaPorNucleo };
