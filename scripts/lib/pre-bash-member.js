'use strict';
// El envoltorio de un freno de consola dentro del grupo (scripts/lib/pre-bash-group.js): corre el archivo del freno,
// sin tocarlo, como programa principal de un hilo del proceso del grupo.
//
//  · La entrada: el freno la lee con fs.readFileSync(0), fs.readFileSync('/dev/stdin') o fs.readSync(0, …), y las tres
//    le devuelven el evento. El hilo no tiene una entrada propia (process.stdin): con una, un freno que termina sin
//    process.exit dejaba el hilo abierto para siempre.
//  · La salida: process.stdout/stderr.write y fs.writeSync(1|2) se anotan en el acto, sincrónico, en el archivo del
//    freno (un renglón JSON por trozo: ["o"|"e", texto]). En un hilo la salida normal es asincrónica y un process.exit
//    se llevaba lo que no había llegado; y fs.writeSync(1) desde un hilo sale por la salida del proceso entero.
//  · El análisis directo: los frenos con el reloj común (gate-clock.js) se miran a sí mismos con isMainThread,
//    parentPort y workerData para saber si son el programa o su hilo de análisis. Acá se ven como su hilo de análisis
//    (workerData { modo: 'analysis', recibido, entrada }) y deciden sin lanzar otro hilo: el plazo lo pone el grupo. Un
//    freno sin reloj no mira esos valores y corre como siempre.
//  · Los hilos que el freno cree pasan por este mismo archivo: leen la misma entrada, anotan en el mismo archivo y ven
//    sus valores verdaderos de hilo.
//  · process.exit(n) termina sólo este hilo, con n: el grupo lo lee en el evento de salida del hilo.
//  · Lo que el freno lanza y espera (spawnSync, execSync, execFileSync) termina, a más tardar, apenas vence su plazo en el
//    grupo (pre-bash-group.js `capLaunches`): un hilo que espera a un programa que no termina nunca no deja salir al proceso.
// Las formas de entrada y salida que se atienden las cuida scripts/tests/pre-bash-parity.test.js (T23): un freno que use
// otra frena el commit.
const fs = require('fs');
const Module = require('module');
const wt = require('worker_threads');

const SELF = __filename;
const datos = wt.workerData && wt.workerData.preBash;
if (!datos || typeof datos.member !== 'string') throw new Error('pre-bash-member.js: lo lanza pre-bash-group.js, con los datos del freno');

const entrada = Buffer.from(String(datos.input || ''), 'utf8');
let leido = 0;
const salidaFd = fs.openSync(datos.outFile, 'a');
const escribirReal = fs.writeSync;
const leerArchivoReal = fs.readFileSync;
const leerReal = fs.readSync;

function anotar(canal, trozo) {
  let texto;
  if (typeof trozo === 'string') texto = trozo;
  else if (trozo && ArrayBuffer.isView(trozo)) texto = Buffer.from(trozo.buffer, trozo.byteOffset, trozo.byteLength).toString('utf8');
  else texto = String(trozo);
  escribirReal.call(fs, salidaFd, `${JSON.stringify([canal, texto])}\n`);
}

if (Number.isFinite(datos.deadline)) require('./pre-bash-group.js').capLaunches(datos.deadline);

const esLaEntrada = (f) => f === 0 || f === '/dev/stdin';
fs.readFileSync = function readFileSyncDelGrupo(archivo, ...resto) {
  if (!esLaEntrada(archivo)) return leerArchivoReal.call(this, archivo, ...resto);
  const opcion = resto[0];
  const codificacion = typeof opcion === 'string' ? opcion : opcion && opcion.encoding;
  const queda = entrada.subarray(leido);
  leido = entrada.length;
  return codificacion ? queda.toString(codificacion) : Buffer.from(queda);
};
fs.readSync = function readSyncDelGrupo(fd, buffer, a, b, c) {
  if (fd !== 0) return leerReal.call(this, fd, buffer, a, b, c);
  let desde = 0;
  let cuanto = buffer.byteLength;
  if (a && typeof a === 'object') {
    desde = a.offset || 0;
    cuanto = a.length !== undefined ? a.length : buffer.byteLength - desde;
  } else {
    if (a !== undefined && a !== null) desde = a;
    if (b !== undefined && b !== null) cuanto = b;
  }
  const n = Math.min(cuanto, entrada.length - leido);
  if (n <= 0) return 0;
  entrada.copy(Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength), desde, leido, leido + n);
  leido += n;
  return n;
};
fs.writeSync = function writeSyncDelGrupo(fd, dato, ...resto) {
  if (fd !== 1 && fd !== 2) return escribirReal.call(this, fd, dato, ...resto);
  let trozo = dato;
  if (typeof dato !== 'string') {
    const desde = typeof resto[0] === 'number' ? resto[0] : 0;
    const largo = typeof resto[1] === 'number' ? resto[1] : dato.byteLength - desde;
    trozo = Buffer.from(dato.buffer, dato.byteOffset + desde, largo);
  }
  anotar(fd === 1 ? 'o' : 'e', trozo);
  return typeof trozo === 'string' ? Buffer.byteLength(trozo) : trozo.byteLength;
};
for (const [flujo, canal] of [[process.stdout, 'o'], [process.stderr, 'e']]) {
  flujo.write = function writeDelGrupo(trozo, codificacion, listo) {
    anotar(canal, trozo);
    const fin = typeof codificacion === 'function' ? codificacion : listo;
    if (typeof fin === 'function') process.nextTick(fin);
    return true;
  };
}

const definir = (k, v) => Object.defineProperty(wt, k, { value: v, writable: true, configurable: true, enumerable: true });
if (datos.nested) {
  definir('workerData', datos.realWorkerData);
} else {
  const recibido = new Int32Array(new SharedArrayBuffer(4));
  const nada = () => {};
  definir('isMainThread', false);
  definir('parentPort', {
    postMessage(m) { if (m && typeof m.entrada === 'string') { Atomics.store(recibido, 0, 1); Atomics.notify(recibido, 0); } },
    on: nada, once: nada, off: nada, removeListener: nada, addListener: nada,
  });
  definir('workerData', { modo: 'analysis', recibido, entrada: entrada.toString('utf8') });
}

const HiloReal = wt.Worker;
definir('Worker', class HiloDelGrupo extends HiloReal {
  constructor(archivo, opciones = {}) {
    const destino = archivo instanceof URL ? require('url').fileURLToPath(archivo) : String(archivo);
    const propio = { member: destino, input: datos.input, outFile: datos.outFile, deadline: datos.deadline, nested: true, realWorkerData: opciones.workerData === undefined ? null : opciones.workerData };
    super(SELF, Object.assign({}, opciones, { workerData: { preBash: propio } }));
  }
});

process.argv[1] = datos.member;
Module.runMain(datos.member);
