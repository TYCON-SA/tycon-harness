'use strict';
// El reloj común de los frenos de antes de la herramienta: el de escrituras, el del commit (on-pre-commit), el de
// auto-completar (pr-auto-complete-guard), el de publicación (public-push-guard), el de antes de editar (hook-pre-edit),
// los de revisores y pases (on-advisor-cap, agile-pass-turn) y los demás que llaman a `vigilar`. El análisis corre en un hilo, y este hilo sólo mira el tiempo: si el
// análisis se traba, acá nada se traba con él y el comando no corre. No lee el comando con ninguna expresión: una
// que no termine dejaría al reloj sin quien lo atienda. No lanza procesos (el freno corre en cada comando), salvo al vencer
// o al anotar que tardó (en la Mac, para medir la memoria disponible), y en Windows, el freno mismo como hijo (comoHijo).
const { Worker, isMainThread, workerData } = require('worker_threads');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Lo que lanza el análisis queda anotado en `lanzo`, una memoria que comparte con este hilo: al vencer el reloj, el corte
// de lo lanzado corre sólo si el análisis lanzó algo (en Windows, el padre corta el árbol: comoHijo). Este módulo se carga en el hilo del análisis antes que el freno (`--require`, en `vigilar`): cuenta también
// lo que el freno tomó de child_process al cargar. Se anota antes de lanzar, así que un programa colgado ya cuenta.
// Cada función por su nombre: así la sigue el control de las ventanas ocultas (hidden-window), que no lee corchetes. El
// envoltorio no lanza nada: le pasa a la función de node lo mismo que recibió, y a lo que se espera, el tope de abajo.
function anotarLanzamientos(marca, hasta = null) {
  const cp = require('child_process');
  if (cp.spawn.name === 'anotaElLanzamiento') return;
  const anotando = (original, espera = false) => {
    const envuelta = function anotaElLanzamiento(...a) {
      Atomics.store(marca, 0, 1);
      const tope = espera ? conTope(a, hasta) : null;
      if (!tope) return original.apply(this, a);
      let r;
      try { r = original.apply(this, tope.args); } catch (e) { if (tope.vencio(e)) quieto(); throw e; }
      if (tope.vencio(r && r.error)) quieto();
      return r;
    };
    // `util.promisify(execFile)` usa la versión que trae la función (un símbolo): también se anota
    for (const s of Object.getOwnPropertySymbols(original)) envuelta[s] = typeof original[s] === 'function' ? anotando(original[s]) : original[s];
    return envuelta;
  };
  cp.spawn = anotando(cp.spawn);
  cp.spawnSync = anotando(cp.spawnSync, true);
  cp.exec = anotando(cp.exec);
  cp.execSync = anotando(cp.execSync, true);
  cp.execFile = anotando(cp.execFile);
  cp.execFileSync = anotando(cp.execFileSync, true);
  cp.fork = anotando(cp.fork);
}
if (!isMainThread && workerData && workerData.lanzo instanceof Int32Array) anotarLanzamientos(workerData.lanzo, workerData.hasta);

// Lo que el análisis lanza y espera (spawnSync, execSync, execFileSync) termina a más tardar TOPE_TRAS_EL_RELOJ_MS
// después de que vence el reloj: si no, el hilo queda esperando al programa y, en Windows, `process.exit` lo espera a él.
// El tope vence después del reloj, que ya decidió; cortado por el tope, el hilo se queda quieto hasta que lo paran, y lo
// que vale es la decisión del reloj. Vence también después del corte de lo lanzado (en Mac y Linux, cortarLoLanzado: la
// memoria libre y las pasadas con `ps`; en Windows, el padre con taskkill), que corta el árbol entero: node corta sólo
// al programa que lanzó
const TOPE_TRAS_EL_RELOJ_MS = 6000;
/**
 * Los argumentos con el tope puesto, y cómo saber si lo que volvió es ese tope vencido. `null` sin hora límite, o si la
 * llamada ya trae un plazo propio más corto.
 */
function conTope(args, hasta, ahora = Date.now()) {
  if (!Number.isFinite(hasta)) return null;
  const ms = Math.max(1, hasta + TOPE_TRAS_EL_RELOJ_MS - ahora);
  const a = args.slice();
  // `spawnSync(cmd, args, undefined)`: las opciones van en el lugar del undefined, no después
  while (a.length > 1 && a[a.length - 1] === undefined) a.pop();
  const ultimo = a.length - 1;
  const conOpciones = ultimo >= 1 && a[ultimo] !== null && typeof a[ultimo] === 'object' && !Array.isArray(a[ultimo]);
  const opciones = conOpciones ? a[ultimo] : {};
  if (Number.isFinite(opciones.timeout) && opciones.timeout > 0 && opciones.timeout <= ms) return null;
  const puestas = { ...opciones, timeout: ms, killSignal: 'SIGKILL' };
  if (conOpciones) a[ultimo] = puestas; else a.push(puestas);
  return { args: a, ms, vencio: (e) => Boolean(e && e.code === 'ETIMEDOUT') };
}
// el hilo cortado por el tope no sigue: espera de a ratos, para que pararlo (Worker.terminate) entre entre uno y otro
function quieto() {
  const celda = new Int32Array(new SharedArrayBuffer(4));
  for (;;) Atomics.wait(celda, 0, 0, 50);
}

const SEGUNDOS_POR_DEFECTO = 20;
// El freno de escrituras mira el carril y las historias en cada comando: con la máquina cargada o lenta (poca memoria
// libre, una VM de 4 procesadores) no llegaba a decidir en 20 s y cortaba comando tras comando. El tope de la
// herramienta para un gancho es de 600 s: con 50 el reloj sigue cortando mucho antes.
const SEGUNDOS_DEL_FRENO_DE_ESCRITURAS = 50;
const ESPERA_DE_ENTREGA_MS = 2000;

/** El reloj en segundos: un entero de 1 a 50, escrito sin ceros adelante. Cualquier otro valor da `porDefecto`. */
function segundosDelReloj(valor, porDefecto = SEGUNDOS_POR_DEFECTO) {
  const t = String(valor === undefined ? '' : valor);
  if (t.length < 1 || t.length > 2 || t[0] === '0') return porDefecto;
  for (const c of t) if (c < '0' || c > '9') return porDefecto;
  const n = Number(t);
  return n <= 50 ? n : porDefecto;
}

/** El reloj del freno de escrituras: el de `TYCON_BASH_GATE_TIMEOUT_S`, o 50 s. */
function segundosDelFrenoDeEscrituras(env = process.env) {
  return segundosDelReloj(env.TYCON_BASH_GATE_TIMEOUT_S, SEGUNDOS_DEL_FRENO_DE_ESCRITURAS);
}

// la carpeta del estado, de una sola pieza: el reloj anota aunque el resto del arnés no cargue
const stateDirOf = (() => { const lib = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();

function carpetaDelEstado() {
  try { return stateDirOf(os.homedir()); } catch { return os.tmpdir(); }
}

/**
 * En la Mac, el porcentaje de memoria disponible que da el sistema (`kern.memorystatus_level`, el mismo número que
 * `memory_pressure`), o null si no contesta. Ahí `os.freemem()` es sólo la memoria sin usar: no cuenta la inactiva, que
 * el sistema libera al pedirla, y una máquina con 66 % disponible se anotaba con 1-3 % libre (T-1016).
 */
function porcentajeLibreDeLaMac(spawnSync = require('child_process').spawnSync) {
  try {
    const r = spawnSync('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_level'], { encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    const t = r && !r.error && r.status === 0 ? String(r.stdout || '').trim() : '';
    if (t.length < 1 || t.length > 3) return null;
    for (const c of t) if (c < '0' || c > '9') return null;
    const n = Number(t);
    return n <= 100 ? n : null;
  } catch { return null; }
}

/**
 * Cómo está la máquina: la memoria libre y la carga de un minuto con los núcleos. Distingue una máquina saturada de un
 * freno lento. En la Mac la memoria libre es la disponible (`porcentajeLibreDeLaMac`); si no contesta, o en Linux y
 * Windows, la de `freemem`. En Windows la carga no se mide (da ceros) y no se dice.
 */
function cargaDeLaMaquina(medir = os, libreDeLaMac = porcentajeLibreDeLaMac) {
  try {
    const gb = (b) => (b / 2 ** 30).toFixed(b < 10 * 2 ** 30 ? 1 : 0).replace(/\.0$/, '').replace('.', ',');
    const total = medir.totalmem();
    const enLaMac = typeof medir.platform === 'function' && medir.platform() === 'darwin' ? libreDeLaMac() : null;
    const libre = enLaMac === null ? medir.freemem() : (total * enLaMac) / 100;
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

// el tope total del corte en Unix: las pasadas se repiten hasta no encontrar nada lanzado, o hasta esto. Con el análisis
// parado (salirConDos) bastan una o dos pasadas; el tope sólo acota lo raro, y entra en el reloj del freno
const CORTE_TOPE_MS = 2000;

/**
 * Lo lanzado por este proceso que sigue corriendo, con su profundidad, en una foto de `ps` (un solo proceso por pasada).
 * null si `ps` no contesta.
 */
function lanzadosVivos(spawnSync) {
  const r = spawnSync('ps', ['-A', '-o', 'pid=,ppid=,stat='], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  if (r.error || r.status !== 0 || !r.stdout) return null;
  const hijos = new Map();
  for (const l of r.stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)/.exec(l);
    // uno ya cortado que su padre todavía no recogió (zombi) no corre: no se cuenta, o las pasadas no terminarían
    if (!m || m[3].startsWith('Z')) continue;
    if (!hijos.has(m[2])) hijos.set(m[2], []);
    hijos.get(m[2]).push(m[1]);
  }
  const out = [];
  const visto = new Set();
  const bajar = (pid, hondo) => {
    for (const h of hijos.get(pid) || []) {
      // el `ps` de la foto también es hijo de este proceso, y sale en su propia lista
      if (visto.has(h) || Number(h) === process.pid || Number(h) === r.pid) continue;
      visto.add(h);
      out.push({ pid: Number(h), hondo });
      bajar(h, hondo + 1);
    }
  };
  bajar(String(process.pid), 0);
  return out;
}

// Lo que lanzó el análisis (un git, un gh) y sus hijos, cortado al vencer el reloj: si no, siguen vivos después de
// frenar. Y un hilo que espera a uno de ellos se destraba: en Windows es lo único que deja terminar a `process.exit`. Lanza
// procesos sólo al vencer. Uno que el análisis dejó suelto (otro grupo, `&` dentro de un guion) no siempre se alcanza.
// En Unix, por pasadas: una foto con `ps`, y se cortan de abajo hacia arriba (un padre cortado antes deja a su hijo
// colgado de otro y fuera de la foto siguiente); se repite hasta que no quede nada, o hasta CORTE_TOPE_MS. Una sola
// pasada con un shell y `pgrep` por nivel no alcanzaba con la máquina cargada: dejaba vivos al git trabado o a su hijo
// (pr-gates-clock T1, en la CI del #2144 y del #2145 y aquí con carga, 2/12). Por grupo de procesos no se puede: el
// freno comparte el suyo con quien lo lanzó. En Windows lo corta el padre (salirConDos le pide el corte).
function cortarLoLanzado(lanzo = null) {
  const { spawnSync } = require('child_process');
  try {
    // en Windows el árbol lo corta el padre (comoHijo), que conoce el número de este proceso: acá no hay con qué
    // encontrar a los hijos sin PowerShell, que en una máquina cargada tarda más que el reloj en arrancar
    if (process.platform === 'win32') {
      if (!(lanzo && Atomics.load(lanzo, 0) === 0)) anotar('venció el reloj de un freno sin padre que corte lo lanzado: puede seguir vivo', 'SIN CORTE', 'gate-clock');
      return;
    }
    const hasta = Date.now() + CORTE_TOPE_MS;
    for (;;) {
      const vivos = lanzadosVivos(spawnSync);
      if (vivos === null) {
        // sin `ps`, la pasada de siempre: de abajo hacia arriba, salteando este mismo shell, que también es hijo del freno
        const sh = 'k() { for c in $(pgrep -P "$1"); do [ "$c" = "$$" ] && continue; k "$c"; kill -KILL "$c" 2>/dev/null; done; }; k "$1"';
        spawnSync('/bin/sh', ['-c', sh, 'sh', String(process.pid)], { timeout: 3000, stdio: 'ignore', windowsHide: true });
        return;
      }
      if (!vivos.length) return;
      for (const v of vivos.sort((a, b) => b.hondo - a.hondo)) { try { process.kill(v.pid, 'SIGKILL'); } catch { /* ya no está */ } }
      if (Date.now() >= hasta) return;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  } catch { /* sin poder cortarlo, frena igual */ }
}

// lo que el hijo espera a que el padre lo corte, con todo lo que lanzó, antes de salir solo (comoHijo: el padre corta
// enseguida; esto sólo acota un padre que ya no está)
const ESPERA_DEL_CORTE_MS = 10000;

// Sale con `codigo` (2, o 0 si el freno decide dejar pasar al vencer su reloj: `alVencer`).
// Un hilo trabado en una llamada del sistema no deja terminar a `process.exit`, que lo espera. Reemplazar el proceso
// termina todos sus hilos. En Windows no existe: ahí un hilo trabado en JavaScript se corta igual, y lo lanzado, con el
// hilo que lo espera, lo corta el padre (comoHijo) con el árbol entero, este proceso incluido. Sin padre, uno trabado en
// una llamada del sistema deja al freno esperando, como antes de tener reloj.
function salirConDos(hilos = [], codigo = 2, lanzo = null) {
  // Primero se para el análisis: cortar el programa que lo tenía trabado lo destraba, y sin esto lanza el siguiente justo
  // después de la última pasada del corte, que queda vivo; o el corte lo persigue hasta su tope y demora la salida
  // (bash-gate-clock T1c; pr-gates-clock T1 en la CI del #2150, 2/12). Un hilo trabado en una llamada del sistema para
  // cuando ésta vuelve, sin ejecutar nada más.
  for (const h of hilos) { try { h.terminate(); } catch { /* ya terminó */ } }
  // con padre y algo lanzado (o sin saberlo), el padre corta el árbol y sale con la decisión: este proceso sólo espera
  const conPadre = esHijoDelFreno && typeof process.send === 'function' && process.connected;
  if (conPadre && !(lanzo && Atomics.load(lanzo, 0) === 0)) {
    try {
      process.send({ cortame: codigo === 0 ? 0 : 2 });
      setTimeout(() => process.exit(codigo === 0 ? 0 : 2), ESPERA_DEL_CORTE_MS);
      return;
    } catch { /* sin padre que escuche, sale solo */ }
  }
  cortarLoLanzado(lanzo);
  if (process.platform !== 'win32' && typeof process.execve === 'function') {
    try { process.execve('/bin/sh', ['sh', '-c', `exit ${codigo === 0 ? 0 : 2}`], {}); } catch { /* sigue con la salida común */ }
  }
  process.exit(codigo === 0 ? 0 : 2);
}

/**
 * Desde el hilo del análisis, algo que el hilo principal tiene que saber si vence el reloj: le llega a `alVencer` en su
 * segundo argumento, en orden. En el hilo principal no hace nada.
 */
function dejarNota(nota) {
  const { isMainThread, parentPort } = require('worker_threads');
  if (isMainThread || !parentPort) return;
  try { parentPort.postMessage({ nota }); } catch { /* sin a quién decírselo, sigue */ }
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
 * `entrada`: el texto que el freno ya leyó de la entrada estándar; los hilos lo reciben (`workerData.entrada`) y no la
 * leen. `alVencer(motivo, notas)`: lo que decide el freno cuando vence su reloj, `{ codigo: 0 | 2, texto }`; sin ella, o
 * si no devuelve eso, el comando no corre. `notas`: lo que dejó el análisis con `dejarNota` y llegó antes de vencer (una nota del último instante puede no
 * llegar); a los hilos ya se les pidió parar, y un hilo trabado en JavaScript para enseguida.
 * No lee el comando con expresiones que puedan no terminar: corre en este hilo.
 * `hijo`: en Windows, el freno corre como hijo de este proceso (comoHijo), que corta lo que el freno lanzó si vence su
 * reloj (T-2140). Una caída suya frena sólo en el de escrituras (el que no pasa `nombre`, T-1108): su despachador no
 * tiene lugar para decirlo (tope de letras).
 */
function vigilar({
  archivo, archivoRed = archivo, segundos = segundosDelFrenoDeEscrituras(),
  nombre = 'on-bash-write-gate', que = 'el freno de escrituras', siCae = 'red', despuesDelComando = false,
  entrada: entradaLeida = null, alVencer = null, hijo = true,
}) {
  if (hijo && comoHijo({ archivo, nombre, que, segundos, entrada: entradaLeida })) return;
  let cerrado = false;
  // los hilos del análisis y de la red: al vencer el reloj se paran antes de cortar lo que lanzaron (salirConDos)
  const hilos = new Set();
  // 1 si algún hilo lanzó un programa (o si un hilo arrancó sin poder anotarlo): lo mira el corte al vencer
  const lanzo = new Int32Array(new SharedArrayBuffer(4));
  let entrada = typeof entradaLeida === 'string' ? entradaLeida : null;
  const notas = [];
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
  const noDecidio = (motivo, { porReloj = false } = {}) => {
    if (cerrado) return;
    cerrado = true;
    let propio = null;
    if (porReloj && typeof alVencer === 'function') {
      // primero se les pide parar a los hilos: lo que `alVencer` arregla con las notas no lo tiene que cambiar el análisis
      for (const h of hilos) { try { h.terminate(); } catch { /* ya terminó */ } }
      try { propio = alVencer(motivo, notas.slice()); } catch { propio = null; }
      if (!propio || (propio.codigo !== 0 && propio.codigo !== 2) || typeof propio.texto !== 'string') propio = null;
    }
    if (propio) {
      try { fs.writeSync(2, `${propio.texto}\n`); } catch { /* sin dónde decirlo, decide igual */ }
      anotar(`${motivo}${enQuePaso()}; ${cargaDeLaMaquina()}`, propio.codigo === 0 ? 'FAILED OPEN' : 'FRENÓ POR FALLA', nombre);
      salirConDos(hilos, propio.codigo, lanzo);
      return;
    }
    try {
      // un control que corre DESPUÉS del comando (`despuesDelComando`) no puede decir que no corrió: el agente lo repetiría,
      // y repetir un empuje o un commit no es inocuo
      fs.writeSync(2, despuesDelComando
        ? `⛔ tycon-pipeline — ${que} no alcanzó a decidir (${motivo}): el comando ya corrió y lo que hizo no se miró. No lo repitas; si se repite, decíselo a la persona.\n`
        : `⛔ tycon-pipeline — ${que} no alcanzó a decidir (${motivo}): el comando no corrió. Reintentalo; si se repite, decíselo a la persona.\n`);
    } catch { /* sin dónde decirlo, frena igual */ }
    anotar(`${motivo}${enQuePaso()}; ${cargaDeLaMaquina()}`, 'FRENÓ POR FALLA', nombre);
    salirConDos(hilos, 2, lanzo);
  };
  const reloj = setTimeout(() => noDecidio(`no contestó en ${segundos} s`, { porReloj: true }), segundos * 1000);
  const lanzar = (destino, modo, alCaer, extra = {}) => {
    let visto = false;
    const caer = (e) => { if (!visto) { visto = true; alCaer(e); } };
    const recibido = new Int32Array(new SharedArrayBuffer(4));
    let hilo;
    const datos = { modo, recibido, lanzo, hasta: inicio + segundos * 1000, ...(entrada === null ? {} : { entrada }), ...extra };
    try {
      hilo = new Worker(destino, { workerData: datos, execArgv: [...process.execArgv, '--require', __filename] });
    } catch {
      // sin este módulo adelante (un arranque que el hilo no acepta) no se sabe qué lanza: el hilo como antes, y el corte
      // de siempre
      Atomics.store(lanzo, 0, 1);
      try { hilo = new Worker(destino, { workerData: datos }); } catch (e) { caer(e); return; }
    }
    hilos.add(hilo);
    hilo.on('message', (m) => {
      if (m && typeof m.paso === 'string') { cerrarPaso(); paso = m.paso; return; }
      if (m && Object.prototype.hasOwnProperty.call(m, 'nota')) { notas.push(m.nota); return; }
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

// El argumento con que el padre lanza al freno en Windows (`comoHijo`): con él, el freno ya es el hijo.
const MARCA_DE_HIJO = '--gate-child';
/**
 * En Windows, el freno corre como hijo de un padre que sólo lo lanza y mira cómo salió. Un fallo de Node
 * mismo (una violación de acceso, salida 3221225477) termina el proceso entero, con su hilo del análisis y su reloj:
 * ningún `try` lo ve, y la herramienta toma toda salida que no sea 0 ni 2 como una falla que no frena, así que el
 * comando corría (bash-write-nested T49, una vez en la CI de Windows). Con el padre, 0 y 2 son la decisión del freno, y
 * cualquier otra salida o un corte frena el comando y queda en hook-errors.log (`frenaSiCae`, de fábrica sólo el de
 * escrituras: en los demás, otra salida pasa tal cual, como sin padre).
 * El padre también corta lo que el freno lanzó: al vencer su reloj, el hijo se lo pide (salirConDos) y espera, y el padre
 * corta el árbol entero del hijo con taskkill y sale con la decisión. Desde el hijo no se puede: Windows no da los hijos
 * de un proceso sin PowerShell, que con la máquina cargada no arrancaba a tiempo y dejaba vivos al programa y a sus
 * hijos (T-2140); el padre sabe el número del hijo, y el hijo sigue vivo hasta el corte.
 * Fuera de Windows no hace nada: ahí no se vio, y cada proceso de más se paga en cada comando. Devuelve `false` si el
 * freno sigue en este proceso; si no, `true`, y este proceso termina cuando el hijo decide, con la salida que corresponde.
 * La entrada la lee el hijo, bajo su reloj (el padre no la toca: una entrada que no se cierra lo dejaría esperando sin
 * tope), salvo la que este proceso ya leyó (`entrada`), que se le pasa; y el padre le da al hijo el reloj y `margen` segundos más: un hilo trabado en una llamada del sistema no lo
 * corta el reloj en Windows.
 */
function comoHijo({ archivo, nombre = 'on-bash-write-gate', que = 'el freno de escrituras', plataforma = process.platform, argv = process.argv, segundos = segundosDelFrenoDeEscrituras(), margen = 20, frenaSiCae = nombre === 'on-bash-write-gate', entrada = null } = {}) {
  if (plataforma !== 'win32' || esHijoDelFreno || argv.includes(MARCA_DE_HIJO)) return false;
  const { spawn, spawnSync } = require('child_process');
  let hijo = null;
  let listo = false;
  let tope = null;
  const salir = (codigo) => {
    if (listo) return;
    listo = true;
    clearTimeout(tope);
    process.exit(codigo);
  };
  const frenar = (motivo) => {
    if (listo) return;
    anotar(motivo, 'FRENÓ POR FALLA', nombre);
    try { fs.writeSync(2, `⛔ tycon-pipeline — ${que} ${motivo}: el comando no corrió. Reintentalo; si se repite, decíselo a la persona.\n`); } catch { /* sin dónde decirlo, frena igual */ }
    salir(2);
  };
  const cortarElArbol = () => {
    if (!hijo || !hijo.pid) return;
    if (process.platform === 'win32') {
      const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
      const r = spawnSync(taskkill, ['/T', '/F', '/PID', String(hijo.pid)], { stdio: 'ignore', windowsHide: true, timeout: 10000 });
      // sale igual con la decisión del hijo; lo que no se cortó queda dicho
      if (r.error || r.status !== 0) anotar(`taskkill no cortó el árbol del hijo (${r.error ? r.error.code || r.error.message : `salida ${r.status}`}): lo lanzado puede seguir vivo`, 'SIN CORTE', nombre);
      return;
    }
    try { hijo.kill('SIGKILL'); } catch { /* ya no está */ }
  };
  try {
    // la entrada que este proceso ya leyó (`entrada`) se le da al hijo: la estándar no se lee dos veces
    const pasarla = typeof entrada === 'string';
    hijo = spawn(process.execPath, [...process.execArgv, '--require', __filename, archivo, MARCA_DE_HIJO], { stdio: [pasarla ? 'pipe' : 'inherit', 'inherit', 'inherit', 'ipc'], windowsHide: true });
    if (pasarla) { hijo.stdin.on('error', () => { /* el hijo ya no lee: decide igual */ }); hijo.stdin.end(entrada); }
  } catch (e) {
    frenar(`no pudo arrancar (${e.code || e.message})`);
    return true;
  }
  tope = setTimeout(() => { cortarElArbol(); frenar(`no contestó en ${segundos + margen} s`); }, (segundos + margen) * 1000);
  hijo.on('message', (m) => {
    if (!m || (m.cortame !== 0 && m.cortame !== 2) || listo) return;
    cortarElArbol();
    salir(m.cortame);
  });
  hijo.on('error', (e) => frenar(`no pudo arrancar (${e.code || e.message})`));
  hijo.on('exit', (status, signal) => {
    if (listo) return;
    if (status === 0 || status === 2) { salir(status); return; }
    if (!frenaSiCae) { salir(status === null ? 1 : status); return; }
    frenar(`se cayó (${status === null ? `señal ${signal || '?'}` : `salida ${status}`})`);
  });
  return true;
}
// El hijo carga este módulo antes que el freno (`--require`, en comoHijo): la marca sale de sus argumentos antes de que el
// freno los lea, y el freno corre en el modo de siempre (uno que lee sus argumentos, como public-push-guard, tomaría la
// marca por un modo suyo). Si es hijo, lo dice `esHijo`.
let esHijoDelFreno = false;
{
  const i = process.argv.indexOf(MARCA_DE_HIJO);
  if (i !== -1) { esHijoDelFreno = true; process.argv.splice(i, 1); }
}
const esHijo = () => esHijoDelFreno;
// el hijo no se queda abierto por el canal con su padre: sale cuando termina, como sin padre
if (esHijoDelFreno && process.channel && typeof process.channel.unref === 'function') process.channel.unref();

module.exports = { comoHijo, MARCA_DE_HIJO, esHijo, vigilar, conTope, TOPE_TRAS_EL_RELOJ_MS, segundosDelReloj, segundosDelFrenoDeEscrituras, entregarEntrada, anotarPaso, dejarNota, cargaDeLaMaquina, porcentajeLibreDeLaMac };
