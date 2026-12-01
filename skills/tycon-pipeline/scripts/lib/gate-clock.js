'use strict';
// El reloj de los frenos de consola que protegen lo que no se deshace: el de escrituras, el del commit (on-pre-commit) y
// el de auto-completar (pr-auto-complete-guard). El análisis corre en un hilo, y este hilo sólo mira el tiempo: si el
// análisis se traba, acá nada se traba con él y el comando no corre. No lee el comando con ninguna expresión: una
// que no termine dejaría al reloj sin quien lo atienda. No lanza procesos (el freno corre en cada comando), salvo al vencer.
const { Worker } = require('worker_threads');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SEGUNDOS_POR_DEFECTO = 20;
const ESPERA_DE_ENTREGA_MS = 2000;

/** El reloj en segundos: un entero de 1 a 50, escrito sin ceros adelante. Cualquier otro valor da el de siempre. */
function segundosDelReloj(valor) {
  const t = String(valor === undefined ? '' : valor);
  if (t.length < 1 || t.length > 2 || t[0] === '0') return SEGUNDOS_POR_DEFECTO;
  for (const c of t) if (c < '0' || c > '9') return SEGUNDOS_POR_DEFECTO;
  const n = Number(t);
  return n <= 50 ? n : SEGUNDOS_POR_DEFECTO;
}

// la carpeta del estado, de una sola pieza: el reloj anota aunque el resto del arnés no cargue
const stateDirOf = (() => { const lib = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();

function carpetaDelEstado() {
  try { return stateDirOf(os.homedir()); } catch { return os.tmpdir(); }
}

/**
 * Cómo está la máquina: la memoria libre y la carga de un minuto con los núcleos. Distingue una máquina saturada de un
 * freno lento. En Windows la carga no se mide (da ceros) y no se dice.
 */
function cargaDeLaMaquina(medir = os) {
  try {
    const gb = (b) => (b / 2 ** 30).toFixed(b < 10 * 2 ** 30 ? 1 : 0).replace(/\.0$/, '').replace('.', ',');
    const libre = medir.freemem();
    const total = medir.totalmem();
    let texto = `la máquina: memoria libre ${Math.round((libre / total) * 100)} % (${gb(libre)} de ${gb(total)} GB)`;
    const [uno] = medir.loadavg();
    if (uno > 0) texto += `, carga de 1 min ${uno.toFixed(2).replace(/\.?0+$/, '').replace('.', ',')} con ${medir.cpus().length} núcleos`;
    return texto;
  } catch { return 'la máquina: no se pudo medir'; }
}

function anotar(motivo, marca = 'FRENÓ POR FALLA', nombre = 'on-bash-write-gate') {
  try {
    const dir = carpetaDelEstado();
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'hook-errors.log'), `[${new Date().toISOString()}] ${nombre} ${marca}: ${motivo}\n\n`, 'utf8');
  } catch { /* sin dónde anotarlo, frena igual */ }
}

/**
 * Desde el hilo del análisis, en qué paso está: si el freno tarda o lo corta el reloj, el registro lo dice. En el hilo
 * principal (el análisis sin reloj) no hace nada.
 */
function anotarPaso(texto) {
  const { isMainThread, parentPort } = require('worker_threads');
  if (isMainThread || !parentPort) return;
  try { parentPort.postMessage({ paso: String(texto).slice(0, 200) }); } catch { /* sin a quién decírselo, sigue */ }
}

// Lo que lanzó el análisis (un git, un gh) y sus hijos, cortado al vencer el reloj: si no, siguen vivos después de
// frenar. Y un hilo que espera a uno de ellos se destraba: en Windows es lo único que deja terminar a `process.exit`. Lanza
// un proceso, sólo al vencer. Uno que el análisis dejó suelto (otro grupo, `&` dentro de un guion) no siempre se alcanza.
function cortarLoLanzado() {
  const { spawnSync } = require('child_process');
  try {
    if (process.platform === 'win32') {
      const ps = `Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid}" | Where-Object { $_.ProcessId -ne $PID } | ForEach-Object { taskkill /T /F /PID $_.ProcessId | Out-Null }`;
      spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 5000, windowsHide: true, stdio: 'ignore' });
    } else {
      // de abajo hacia arriba, salteando este mismo shell, que también es hijo del freno
      const sh = 'k() { for c in $(pgrep -P "$1"); do [ "$c" = "$$" ] && continue; k "$c"; kill -KILL "$c" 2>/dev/null; done; }; k "$1"';
      spawnSync('/bin/sh', ['-c', sh, 'sh', String(process.pid)], { timeout: 3000, stdio: 'ignore', windowsHide: true });
    }
  } catch { /* sin poder cortarlo, frena igual */ }
}

// Un hilo trabado en una llamada del sistema no deja terminar a `process.exit`, que lo espera. Reemplazar el proceso
// termina todos sus hilos. En Windows no existe: ahí un hilo trabado en JavaScript se corta igual, uno que espera a un
// programa lanzado se destraba al cortarlo (arriba), y uno trabado en otra llamada del sistema deja al freno esperando,
// como antes de tener reloj.
function salirConDos() {
  cortarLoLanzado();
  if (process.platform !== 'win32' && typeof process.execve === 'function') {
    try { process.execve('/bin/sh', ['sh', '-c', 'exit 2'], {}); } catch { /* sigue con la salida común */ }
  }
  process.exit(2);
}

/**
 * Le pasa al hilo principal el texto leído y espera que llegue. La entrada estándar no se puede leer dos veces, y un
 * mensaje de un hilo que se cae enseguida puede perderse: sin el texto, la segunda lectura no vería el comando.
 */
function entregarEntrada(puerto, datos, entrada) {
  puerto.postMessage({ entrada });
  if (datos && datos.recibido) Atomics.wait(datos.recibido, 0, 0, ESPERA_DE_ENTREGA_MS);
}

/**
 * Corre `archivo` en un hilo y sale con su veredicto (0 o 2). Si termina de otra forma, otro hilo lee el comando con la
 * red de fallas (`modo: 'net'`); si tampoco contesta, o si se acaba el tiempo, el comando no corre.
 */
function vigilar({
  archivo, archivoRed = archivo, segundos = segundosDelReloj(process.env.TYCON_BASH_GATE_TIMEOUT_S),
  nombre = 'on-bash-write-gate', que = 'el freno de escrituras', siCae = 'red',
}) {
  let cerrado = false;
  let entrada = null;
  // los pasos que anota el análisis, con cuánto duró cada uno: lo cortado dice en cuál estaba, y lo lento, en cuál se
  // le fue el tiempo. Antes del primero, el arranque: cargar el freno en el hilo y leer la entrada
  const inicio = Date.now();
  let paso = null;
  let desde = inicio;
  let masLento = null;
  const cerrarPaso = () => {
    const ahora = Date.now();
    if (!masLento || ahora - desde > masLento.ms) masLento = { texto: paso || 'el arranque (cargar el freno y leer la entrada)', ms: ahora - desde };
    desde = ahora;
  };
  const enQuePaso = () => `; el último paso: ${paso || 'el arranque (cargar el freno y leer la entrada)'}`;
  const noDecidio = (motivo) => {
    if (cerrado) return;
    cerrado = true;
    try {
      fs.writeSync(2, `⛔ tycon-pipeline — ${que} no alcanzó a decidir (${motivo}): el comando no corrió. Reintentalo; si se repite, decíselo a la persona.\n`);
    } catch { /* sin dónde decirlo, frena igual */ }
    anotar(`${motivo}${enQuePaso()}; ${cargaDeLaMaquina()}`, 'FRENÓ POR FALLA', nombre);
    salirConDos();
  };
  const reloj = setTimeout(() => noDecidio(`no contestó en ${segundos} s`), segundos * 1000);
  const lanzar = (destino, modo, alCaer, extra = {}) => {
    let visto = false;
    const caer = (e) => { if (!visto) { visto = true; alCaer(e); } };
    const recibido = new Int32Array(new SharedArrayBuffer(4));
    let hilo;
    try {
      hilo = new Worker(destino, { workerData: { modo, recibido, ...(entrada === null ? {} : { entrada }), ...extra } });
    } catch (e) { caer(e); return; }
    hilo.on('message', (m) => {
      if (m && typeof m.paso === 'string') { cerrarPaso(); paso = m.paso; return; }
      if (m && typeof m.entrada === 'string') entrada = m.entrada;
      Atomics.store(recibido, 0, 1);
      Atomics.notify(recibido, 0);
    });
    hilo.on('error', caer);
    hilo.on('exit', (codigo) => {
      if (visto) return;
      if (codigo !== 0 && codigo !== 2) { caer(new Error(`terminó con ${codigo}`)); return; }
      visto = true;
      if (cerrado) return;
      cerrado = true;
      clearTimeout(reloj);
      // decidió, pero cerca del tope: con la máquina cargada, la próxima vez puede no llegar
      const ms = Date.now() - inicio;
      if (ms >= segundos * 500) {
        cerrarPaso();
        anotar(`decidió en ${ms} ms, con un tope de ${segundos} s; el paso más lento: ${masLento.texto} (${masLento.ms} ms); ${cargaDeLaMaquina()}`, 'LENTO', nombre);
      }
      process.exitCode = codigo;
    });
  };
  // un freno sin segunda lectura (`siCae: 'pasa'`) que se cae en vez de trabarse deja pasar como sin reloj, anotado y
  // dicho: el reloj frena lo que no alcanza a decidir, no cambia lo que hace el freno al caerse
  const pasaAvisando = (e) => {
    if (cerrado) return;
    cerrado = true;
    clearTimeout(reloj);
    const motivo = String((e && e.message) || e).split('\n')[0].slice(0, 300);
    anotar(`se cayó sin revisar (${motivo})`, 'FAILED OPEN', nombre);
    try { fs.writeSync(2, `⚠️ TYCON ${nombre} se cayó y dejó pasar sin revisar: ${motivo}.\n`); } catch { /* no hay otro canal */ }
    process.exitCode = 0;
  };
  lanzar(archivo, 'analysis', siCae === 'pasa' ? pasaAvisando : (e) => {
    lanzar(archivoRed, 'net', (e2) => noDecidio(`la segunda lectura falló: ${(e2 && e2.message) || e2}`), { falla: String((e && e.stack) || e) });
  });
}

module.exports = { vigilar, segundosDelReloj, entregarEntrada, anotarPaso, cargaDeLaMaquina };
