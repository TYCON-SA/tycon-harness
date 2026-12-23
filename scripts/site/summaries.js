'use strict';
/**
 * summaries.js — el trabajo pesado sobre el espejo del buzón, en un hilo aparte (`worker_threads`).
 *
 * El hilo principal del sitio contesta las sondas de vida y de carga (`/livez`, `/readyz`) con un plazo de un segundo, y
 * el espejo vive en el disco montado del sitio, donde cada `stat` o lectura tarda: con mil archivos, una vuelta por el
 * espejo en el hilo principal lo deja sin contestar y la plataforma reinicia el contenedor. Todo lo que recorre el
 * espejo va acá: la bajada (`bajarEnWorker`, con el módulo de la nube), el resumen de las conversaciones (`resumirEnWorker`: dashboard/runs.js →
 * resumirEspejo, lo que la tabla y el detalle sacan de ellas, y las borra del disco), la lectura de las corridas y de lo
 * informado por las máquinas (`leerEspejoEnWorker`), la huella del espejo (`huellaEnWorker`), las fichas del tablero (`fichasEnWorker`) y los textos de una
 * corrida a demanda (`textosEnWorker`). Con un techo de memoria y uno de tiempo se cae el hilo, nunca el sitio.
 */
const path = require('path');
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');

const RUNS = path.join(__dirname, '..', 'nightly', 'dashboard', 'runs.js');

/** Resume en el hilo donde corre: { resumidas, fallidas, motivos }. */
function resumirAca({ buzon, skillsDir = null }) {
  return require(RUNS).resumirEspejo(buzon, { skillsDir });
}

/** Lo mismo en un hilo aparte, con techo de memoria (`memoriaMb`) y de tiempo (`tiempoMs`). */
function resumirEnWorker({ buzon, skillsDir = null, memoriaMb = 512, tiempoMs = 600000 }) {
  return enWorker({ __resumir: true, buzon, skillsDir }, { memoriaMb, tiempoMs, frase: 'el resumen de las ejecuciones no terminó a tiempo' });
}

/** Los textos de una corrida (`volcado`, con su conversación y su cambio al lado), en un hilo aparte: { texto, textoGit }. */
function textosEnWorker({ volcado, skillsDir = null, memoriaMb = 512, tiempoMs = 120000 }) {
  return enWorker({ __textos: true, volcado, skillsDir }, { memoriaMb, tiempoMs, frase: 'los textos de la ejecución no se armaron a tiempo' });
}

/**
 * La bajada del buzón en un hilo aparte: `modulo` es el archivo de la nube (cloud/<nube>.js) y el hilo llama a su
 * `bajarBuzon` con lo demás; `log` recibe sus líneas. Mismo resultado: { codigo, res }.
 */
function bajarEnWorker({ modulo, log = () => {}, memoriaMb = 768, tiempoMs = null, ...opts }) {
  const plazo = tiempoMs || (Number(opts.budgetMs) || 120000) + 120000;
  return enWorker({ __bajar: true, modulo, opts }, { memoriaMb, tiempoMs: plazo, frase: 'la bajada del buzón no terminó a tiempo', log });
}

/** Las corridas del espejo y lo informado por las máquinas, leídos en un hilo aparte: { corridas, informados }. */
function leerEspejoEnWorker({ buzon, memoriaMb = 768, tiempoMs = 300000 }) {
  return enWorker({ __leerEspejo: true, buzon }, { memoriaMb, tiempoMs, frase: 'la lectura del espejo del buzón no terminó a tiempo' });
}

/** Sólo las huellas de las oficinas del espejo (sources.js → leerHuellas), en un hilo aparte: { medido, carpetas }. */
function leerHuellasEnWorker({ buzon, log = () => {}, memoriaMb = 128, tiempoMs = 60000 }) {
  return enWorker({ __leerHuellas: true, buzon }, { memoriaMb, tiempoMs, frase: 'la lectura de las huellas del espejo no terminó a tiempo', log });
}

/**
 * Las fichas del tablero nocturno (tabs/cards.js → fichasDelClon) en un hilo aparte: el cálculo común del tablero recorre
 * el espejo del buzón, y eso no se hace en el hilo principal. `log` recibe las líneas del hilo.
 */
function fichasEnWorker({ memoriaMb = 768, tiempoMs = 300000, log = () => {}, ...opts }) {
  return enWorker({ __fichas: true, opts }, { memoriaMb, tiempoMs, frase: 'las fichas del tablero no terminaron a tiempo', log });
}

/** La huella del espejo (tabs/runs.js → huellaDelEspejo) en un hilo aparte. */
function huellaEnWorker({ dir, extra = [], memoriaMb = 256, tiempoMs = 300000 }) {
  return enWorker({ __huella: true, dir, extra }, { memoriaMb, tiempoMs, frase: 'la huella del espejo no terminó a tiempo' });
}

// 🔴 Un hilo pesado por vez en todo el proceso: cada uno tiene su techo, pero dos a la vez (el armado con las fichas, un
//    texto a demanda con la bajada) sumaban más que el contenedor. El que llega espera; uno que falla o se corta lo suelta
let turno = Promise.resolve();
const enTurno = (fn) => { const p = turno.then(() => fn()); turno = p.then(() => {}, () => {}); return p; };
// 🔴 El turno se suelta cuando el hilo ya salió, no cuando contestó: uno cortado por tiempo sigue vivo hasta que lo baja
//    terminate(), y su memoria se sumaba a la del siguiente. `arrancar` recibe `anotar` y le pasa el hilo que crea; la
//    salida tiene tope, por si no llega
const TOPE_SALIDA_MS = 5000;
function hastaQueSalga(arrancar) {
  let hilo = null;
  let salida = Promise.resolve();
  const anotar = (w) => { hilo = w; salida = new Promise((r) => { w.once('exit', r); }); return w; };
  const soltar = () => {
    if (hilo) hilo.terminate().catch(() => {});
    return Promise.race([salida, new Promise((r) => { const t = setTimeout(r, TOPE_SALIDA_MS); if (t.unref) t.unref(); })]);
  };
  return arrancar(anotar).then((x) => soltar().then(() => x), (e) => soltar().then(() => { throw e; }));
}
// adónde va el renglón de memoria al terminar cada hilo (el registro del sitio lo pone al arrancar)
const registro = { log: null };
/** La memoria del sitio: la del proceso y, donde se puede leer, la del contenedor en programa y caché de archivos. */
function memoria() {
  const u = process.memoryUsage();
  const mb = (x) => Math.round(Number(x) / 1048576);
  let c = 'contenedor: no medido';
  for (const f of ['/sys/fs/cgroup/memory.stat', '/sys/fs/cgroup/memory/memory.stat']) {
    let s = {};
    try { s = Object.fromEntries(require('fs').readFileSync(f, 'utf8').split('\n').map((l) => l.split(' '))); } catch { continue; }
    if (s.anon || s.rss) { c = `contenedor: programa ${mb(s.anon || s.rss)} MB, caché de archivos ${mb(s.file || s.cache || 0)} MB`; break; }
  }
  return `proceso ${mb(u.rss)} MB, montón ${mb(u.heapUsed)} de ${mb(u.heapTotal)} MB, fuera del montón ${mb(u.external)} MB; ${c}`;
}

function enWorker(datos, { memoriaMb, tiempoMs, frase, log = () => {} }) {
  const paso = Object.keys(datos).find((k) => k.startsWith('__')) || '__hilo';
  return enTurno(() => hastaQueSalga((anotar) => new Promise((resolve, reject) => {
    let listo = false;
    // el hilo no hereda el freno del modo demo: lo pone él mismo con la carpeta del proceso (demo-guard.js)
    const freno = require('./demo-guard.js').frenoActual();
    const w = anotar(new Worker(__filename, { workerData: freno ? { ...datos, __frenoDemo: { dir: freno.dir } } : datos, resourceLimits: { maxOldGenerationSizeMb: memoriaMb } }));
    const fin = (fn, x) => { if (listo) return; listo = true; clearTimeout(corte); fn(x); };
    const corte = setTimeout(() => { fin(reject, Object.assign(new Error(frase), { code: 'TIEMPO_AGOTADO' })); w.terminate(); }, tiempoMs);
    if (corte.unref) corte.unref();
    w.on('message', (m) => {
      if (m && typeof m.__linea === 'string') { try { log(m.__linea); } catch { /* el registro no corta el trabajo */ } return; }
      if (m && m.error) fin(reject, Object.assign(new Error(m.error), { code: 'FALLA_DEL_HILO' }));
      else fin(resolve, m && m.__resultado !== undefined ? m.__resultado : m);
    });
    w.once('error', (e) => fin(reject, e));
    w.once('exit', (codigo) => fin(reject, Object.assign(new Error(`el hilo salió (${codigo})`), { code: `SALIDA_${codigo}` })));
  })).finally(() => { try { if (registro.log) registro.log(`memoria tras ${paso.slice(2)}: ${memoria()}`); } catch { /* el registro no corta el trabajo */ } }));
}

const mensajeDe = (e) => (e && (e.code ? `${e.code}: ${e.message}` : e.message)) || String(e);
function trabajo(fn) {
  Promise.resolve().then(fn).then((r) => parentPort.postMessage({ __resultado: r }), (e) => parentPort.postMessage({ error: mensajeDe(e) }));
}

if (!isMainThread && workerData && workerData.__frenoDemo) require('./demo-guard.js').ponerFreno(workerData.__frenoDemo);
if (!isMainThread && workerData && workerData.__bajar) {
  trabajo(() => require(workerData.modulo).bajarBuzon({ ...workerData.opts, log: (l) => parentPort.postMessage({ __linea: String(l) }) }));
}
if (!isMainThread && workerData && workerData.__leerEspejo) {
  trabajo(() => ({ corridas: require('./sources.js').leerCorridas(workerData.buzon), informados: require('../lib/people.js').leerCorreosInformados(workerData.buzon), huellas: require('./sources.js').leerHuellas(workerData.buzon, (l) => parentPort.postMessage({ __linea: String(l) })) }));
}
if (!isMainThread && workerData && workerData.__leerHuellas) {
  trabajo(() => require('./sources.js').leerHuellas(workerData.buzon, (l) => parentPort.postMessage({ __linea: String(l) })));
}
if (!isMainThread && workerData && workerData.__huella) {
  trabajo(() => require('./tabs/runs.js').huellaDelEspejo(workerData.dir, workerData.extra));
}
if (!isMainThread && workerData && workerData.__fichas) {
  trabajo(() => require('./tabs/cards.js').fichasDelClon({ ...workerData.opts, log: (l) => parentPort.postMessage({ __linea: String(l) }) }));
}
if (!isMainThread && workerData && workerData.__resumir) trabajo(() => resumirAca(workerData));
if (!isMainThread && workerData && workerData.__textos) trabajo(() => require(RUNS).textosDeUnaCorrida(workerData.volcado, { skillsDir: workerData.skillsDir }));

module.exports = { fichasEnWorker, resumirEnWorker, resumirAca, textosEnWorker, bajarEnWorker, leerEspejoEnWorker, leerHuellasEnWorker, huellaEnWorker, enTurno, hastaQueSalga, memoria, registro };
