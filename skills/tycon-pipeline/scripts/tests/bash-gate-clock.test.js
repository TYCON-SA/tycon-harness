'use strict';
// El reloj del freno de escrituras (lib/gate-clock.js): el análisis corre en un hilo y, si no alcanza a decidir, el
// comando no corre. Las primeras pruebas usan un análisis de juguete; las últimas, el freno de verdad en una HOME vacía.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RELOJ = path.join(SCRIPTS, 'lib', 'gate-clock.js');
const GATE = path.join(SCRIPTS, 'on-bash-write-gate.js');

/** Un análisis de juguete que se porta según `JUGUETE`. En el hilo principal, sólo arranca el reloj. */
const JUGUETE = `
const { isMainThread, workerData, parentPort } = require('worker_threads');
const fs = require('fs');
const { spawnSync } = require('child_process');
const modo = process.env.TOY_MODE;
if (isMainThread) {
  require(process.env.CLOCK_LIB).vigilar({
    archivo: process.env.TOY_FILE || __filename,
    archivoRed: process.env.TOY_NET_FILE || undefined,
    segundos: Number(process.env.TOY_SECONDS),
    // el juguete mide el reloj solo: sin el padre de Windows (lo mide T10)
    hijo: false,
  });
  return;
}
if (workerData.modo === 'net') {
  if (modo === 'net-loop') for (;;);
  if (modo === 'net-crashes') process.exit(1);
  process.stderr.write('red: ' + String(workerData.entrada).length + '\\n');
  process.exit(String(workerData.entrada).includes('escribe') ? 2 : 0);
}
const entrada = fs.readFileSync(0, 'utf8');
require(process.env.CLOCK_LIB).entregarEntrada(parentPort, workerData, entrada);
if (modo === 'slow' || modo === 'slow-hung') require(process.env.CLOCK_LIB).anotarPaso('leyendo un guion de juguete');
// el paso se demora 6,4 s en el reloj de mentira (RELOJ_DE_MENTIRA), no en el de verdad
if (modo === 'slow') parentPort.postMessage({ salto: 6400 });
if (modo === 'slow-hung') for (;;);
if (modo === 'loop') for (;;);
if (modo === 'regex') /(a+)+$/.test('a'.repeat(60) + 'b');
if (modo === 'hung') spawnSync('sleep', ['30']);
// lo que el hilo anota de sus lanzamientos (T11): antes y después de lanzar, o sin lanzar nada
const anotado = () => String(Atomics.load(workerData.lanzo, 0));
if (modo === 'launch-seen') { const antes = anotado(); spawnSync(process.execPath, ['-e', '']); process.stdout.write(antes + anotado()); process.exit(0); }
if (modo === 'launch-seen-promise') {
  require('util').promisify(require('child_process').execFile)(process.execPath, ['-e', '']).then(() => { process.stdout.write(anotado()); process.exit(0); });
  return;
}
if (modo === 'no-launch') { process.stdout.write(anotado()); process.exit(0); }
// un programa de node colgado (en los tres sistemas), que deja su número en TOY_CHILD_LOG
if (modo === 'hung-node') spawnSync(process.execPath, ['-e', 'require("fs").appendFileSync(process.env.TOY_CHILD_LOG, process.pid + "\\\\n"); setTimeout(() => {}, 30000)']);
// uno colgado tras otro: cada vez que le cortan uno, lanza el siguiente (como un freno que le pregunta varias cosas a git)
if (modo === 'hung-chain') for (let i = 0; i < 200; i++) spawnSync('/bin/sh', ['-c', 'echo $$ >> "$TOY_PIDS"; exec sleep 30']);
if (modo === 'exit-1' || modo === 'net-loop' || modo === 'net-crashes' || modo === 'net-missing') process.exit(1);
if (modo === 'fatal') throw new Error('fatal de juguete');
if (modo === 'verdict-2') { process.stdout.write('salida'); process.stderr.write('motivo\\n'); process.exit(2); }
if (modo === 'big-output') { process.stdout.write('x'.repeat(1024 * 1024)); process.exit(0); }
process.stdout.write('largo ' + entrada.length);
process.exit(0);
`;

/**
 * El reloj de la pared, de mentira, para lo lento: el reloj del freno decide «lento» y en qué paso se fue el tiempo con
 * `Date.now`, y el corte, con el temporizador, que no se toca. En el hilo principal, cada mensaje `{ salto: ms }` de un
 * hilo adelanta `Date.now` esa cantidad, en el orden en que llegan los mensajes: el tiempo cae en el paso en el que el
 * hilo lo pidió, sin esperarlo. En el hilo del análisis, cargar un módulo que termina en `JUMP_ON` pide `JUMP_MS`.
 */
const RELOJ_DE_MENTIRA = `
const wt = require('worker_threads');
if (wt.isMainThread) {
  const real = Date.now;
  let desfase = 0;
  Date.now = () => real() + desfase;
  const Hilo = wt.Worker;
  wt.Worker = class extends Hilo {
    constructor(...a) { super(...a); this.on('message', (m) => { if (m && typeof m.salto === 'number') desfase += m.salto; }); }
  };
} else if (process.env.JUMP_ON) {
  const M = require('module');
  const cargar = M._load;
  M._load = function (p, ...r) {
    if (String(p).endsWith(process.env.JUMP_ON)) wt.parentPort.postMessage({ salto: Number(process.env.JUMP_MS) });
    return cargar.call(this, p, ...r);
  };
}
`;

/**
 * La entrada viene de un archivo: por el canal que arma `spawnSync`, en macOS, la lectura a veces no se entera del
 * cierre de la entrada (T9). El freno ya no espera ese cierre, pero el análisis de juguete lee hasta el final, y esa
 * espera no es lo que se prueba acá.
 */
function conEntrada(dir, texto, correr) {
  const ruta = path.join(dir, `entrada-${process.hrtime.bigint()}`);
  fs.writeFileSync(ruta, texto);
  const fd = fs.openSync(ruta, 'r');
  try { return correr([fd, 'pipe', 'pipe']); } finally { fs.closeSync(fd); fs.rmSync(ruta, { force: true }); }
}

function corral(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-clock-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const juguete = path.join(dir, 'juguete.js');
  fs.writeFileSync(juguete, JUGUETE);
  const relojDeMentira = path.join(dir, 'reloj-de-mentira.js');
  fs.writeFileSync(relojDeMentira, RELOJ_DE_MENTIRA);
  const log = path.join(home, '.claude', '.tycon-pipeline', 'hook-errors.log');
  const correr = (modo, entrada = 'ls', extra = {}, argsPrevios = []) => {
    const ini = performance.now();
    const r = conEntrada(dir, entrada, (stdio) => spawnSync(process.execPath, [...argsPrevios, juguete], {
      stdio, encoding: 'utf8', timeout: 15000, killSignal: 'SIGKILL', maxBuffer: 1 << 24,
      env: { ...process.env, HOME: home, USERPROFILE: home, TYCON_HOME: '', CLOCK_LIB: RELOJ, TOY_MODE: modo, TOY_SECONDS: '2', ...extra },
    }));
    return { ...r, ms: performance.now() - ini };
  };
  const registro = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');
  return { dir, home, correr, registro, log, relojDeMentira };
}

const noDecidio = (r, c) => {
  assert.strictEqual(r.status, 2, `${c}: ${r.stderr}`);
  assert.strictEqual(r.signal, null, c);
  assert.match(r.stderr, /no alcanzó a decidir/, c);
  assert.match(r.stderr, /[Rr]eintent/, c);
};

test('T1 BashGateClock_HungAnalysis_BlocksAndDies @story-8.308 @ac-1 — un análisis trabado frena dentro del reloj y el proceso termina', (t) => {
  const c = corral(t);
  const { contar } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'hooks', 'hook-failures-notice.js'));
  for (const modo of ['loop', 'regex']) {
    fs.rmSync(c.log, { force: true });
    // lo que tarda el mismo juguete, con su reloj y su hilo, en arrancar y salir sin trabarse, medido justo antes: con la
    // máquina cargada (o en Windows, que no da la carga) sólo arrancar node se lleva varios segundos, y un tope fijo de
    // 4 s daba rojo con el reloj sano. Lo que se prueba es lo que pasa del arranque: los 2 s del reloj y el corte
    // con un reloj largo, que no la corta aunque arrancar lleve más de 2 s: se mide el arranque, no el reloj
    const sano = c.correr('sin-trabarse', 'ls', { TOY_SECONDS: '30' });
    // sale enseguida y bien: si esperara al reloj, el arranque lo incluiría y un reloj que espera de más pasaría
    assert.deepStrictEqual([sano.status, sano.signal], [0, null], `sin trabarse: ${sano.stderr}`);
    const arranque = sano.ms;
    const r = c.correr(modo);
    noDecidio(r, modo);
    t.diagnostic(`${modo}: salió en ${Math.round(r.ms)} ms con un reloj de 2 s (arrancar y salir: ${Math.round(arranque)} ms)`);
    assert.ok(r.ms < arranque + 3500, `${modo}: tardó ${Math.round(r.ms)} ms; arrancar y salir sin trabarse, ${Math.round(arranque)} ms`);
    assert.throws(() => process.kill(r.pid, 0), /ESRCH/, `${modo}: el proceso sigue vivo`);
    assert.match(c.registro(), /on-bash-write-gate FRENÓ POR FALLA/, modo);
    const sello = Date.parse(/^\[([^\]]+)\]/.exec(c.registro())[1]);
    assert.strictEqual(contar(c.registro(), sello).get('on-bash-write-gate').cerradas, 1, modo);
  }
});

test('T1b BashGateClock_StuckInSystemCall_StillBlocks @story-8.308 @ac-1 — un hilo trabado en una llamada del sistema no impide salir', { skip: process.platform === 'win32' || typeof process.execve !== 'function' }, (t) => {
  const r = corral(t).correr('hung');
  noDecidio(r, 'hilo colgado');
  assert.ok(r.ms < 4000, `tardó ${r.ms} ms`);

  // La segunda parte, con la misma condición (sin execve no hay corte): el análisis que lanza otro programa colgado cada
  // vez que le cortan uno no deja nada vivo.
  // 🔴 Falla con: el corte que no para al análisis antes de cortar lo que lanzó. Cortar el programa trabado destraba al
  // hilo, que lanza el siguiente justo después de la última pasada, y ése queda vivo cuando el freno sale (pr-gates-clock
  // T1, en la CI del #2150, 2/12). Y con: un corte que se alarga y demora la salida del freno.
  const c = corral(t);
  const pids = path.join(c.dir, 'pids');
  const rc = c.correr('hung-chain', 'ls', { TOY_PIDS: pids });
  noDecidio(rc, 'cadena de programas colgados');
  assert.ok(rc.ms < 4000, `cadena: tardó ${rc.ms} ms`);
  const lanzados = fs.existsSync(pids) ? fs.readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number) : [];
  assert.ok(lanzados.length > 0, 'el análisis lanzó algo (sin esto, una lista vacía daría verde)');
  // un proceso cortado puede quedar un instante sin recoger: hasta 2 s para que termine de irse (termina en cuanto se va)
  const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch (_) { return false; } };
  // stable-data: es un plazo de espera, no una fecha
  const hasta = Date.now() + 2000;
  let quedan = lanzados.filter(vivo);
  while (quedan.length && Date.now() < hasta) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); quedan = quedan.filter(vivo); }
  for (const pid of quedan) { try { process.kill(pid, 'SIGKILL'); } catch (_) { /* ya no está */ } }
  assert.deepStrictEqual(quedan, [], `quedó vivo lo que lanzó el análisis (lanzó ${lanzados.length})`);
});

// En Windows el corte de lo lanzado arranca PowerShell, que tarda segundos: al vencer el reloj, corre sólo si el análisis
// lanzó algo. Para eso el hilo anota cada lanzamiento antes de hacerlo.
// 🔴 Falla con: un hilo que no anota (el módulo no se carga adelante, o la función que el freno tomó al cargar, o la de
//    `util.promisify`, quedan sin envolver), o uno que anota sin haber lanzado nada.
test('T11 BashGateClock_LaunchesAreNoted @story-8.308 @ac-1 — el análisis anota lo que lanza, también con util.promisify', (t) => {
  const c = corral(t);
  for (const [modo, esperado] of [['launch-seen', '01'], ['launch-seen-promise', '1'], ['no-launch', '0']]) {
    const r = c.correr(modo);
    assert.deepStrictEqual([r.status, r.stdout], [0, esperado], `${modo}: ${r.stderr}`);
  }
  // con opciones de node en el arranque, el hilo las recibe igual y anota igual
  const r = c.correr('launch-seen', 'ls', {}, ['--no-warnings']);
  assert.deepStrictEqual([r.status, r.stdout], [0, '01'], r.stderr);
});

// Lo que el análisis lanzó y quedó colgado se corta al vencer el reloj en los tres sistemas: en Windows es lo único que
// deja terminar a `process.exit`, que espera al hilo trabado en ese programa (T1b mide lo de Unix, que en Windows no corre).
// 🔴 Falla con: un corte que se saltea aunque el análisis haya lanzado algo (el freno espera los 30 s del programa, o lo
//    deja vivo).
test('T11b BashGateClock_HungLaunch_IsCut @story-8.308 @ac-1 — un programa colgado que lanzó el análisis se corta al vencer', (t) => {
  const c = corral(t);
  const lanzados = path.join(c.dir, 'lanzados');
  const r = c.correr('hung-node', 'ls', { TOY_CHILD_LOG: lanzados });
  noDecidio(r, 'programa colgado');
  t.diagnostic(`salió en ${Math.round(r.ms)} ms con un reloj de 2 s`);
  assert.ok(r.ms < 12000, `tardó ${r.ms} ms: esperó al programa colgado`);
  const pids = fs.existsSync(lanzados) ? fs.readFileSync(lanzados, 'utf8').split('\n').filter(Boolean).map(Number) : [];
  assert.ok(pids.length > 0, 'el análisis lanzó el programa (sin esto, una lista vacía daría verde)');
  const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch (_) { return false; } };
  // stable-data: es un plazo de espera, no una fecha
  const hasta = Date.now() + 2000;
  let quedan = pids.filter(vivo);
  while (quedan.length && Date.now() < hasta) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); quedan = quedan.filter(vivo); }
  for (const pid of quedan) { try { process.kill(pid, 'SIGKILL'); } catch (_) { /* ya no está */ } }
  assert.deepStrictEqual(quedan, [], 'quedó vivo el programa que lanzó el análisis');
});

// 🔴 Falla con: lo lanzado y esperado sin tope, que deja al hilo esperando al programa (en Windows, también a la salida);
//    o un hilo que sigue tras el tope en lugar de quedarse quieto
test('T11c BashGateClock_DeadlineCut_ThreadStops @story-8.308 @ac-1 — lo lanzado y esperado termina en la hora límite, y el hilo no sigue', async () => {
  const { Worker } = require('worker_threads');
  const G = require(RELOJ);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-tope-'));
  const pids = path.join(dir, 'pids');
  const anotados = () => (fs.existsSync(pids) ? fs.readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number) : []);
  const cuerpo = `const { spawnSync } = require('child_process');
const { parentPort } = require('worker_threads');
const r = spawnSync(process.execPath, ['-e', 'require("fs").appendFileSync(process.env.TOY_CHILD_LOG, process.pid + "\\\\n"); setTimeout(() => {}, 30000)'], { env: { ...process.env, TOY_CHILD_LOG: ${JSON.stringify(pids)} } });
parentPort.postMessage('siguió: ' + (r.error ? r.error.code : r.status));`;
  // la hora límite, tal que el tope vence en 3 s: tiempo para que el programa arranque y se anote, también con carga
  const hasta = Date.now() - G.TOPE_TRAS_EL_RELOJ_MS + 3000;
  const hilo = new Worker(cuerpo, { eval: true, workerData: { lanzo: new Int32Array(new SharedArrayBuffer(4)), hasta }, execArgv: ['--require', RELOJ] });
  const mensajes = [];
  hilo.on('message', (m) => mensajes.push(m));
  try {
    const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch (_) { return false; } };
    await new Promise((r) => setTimeout(r, 6000));
    assert.deepStrictEqual(mensajes, [], 'cortado por el tope, el hilo no sigue');
    assert.ok(anotados().length > 0, 'el programa llegó a arrancar (sin esto, nada que cortar daría verde)');
    assert.deepStrictEqual(anotados().filter(vivo), [], 'el programa terminó en el tope');
    const salio = new Promise((r) => hilo.once('exit', () => r(true)));
    hilo.terminate();
    assert.ok(await Promise.race([salio, new Promise((r) => setTimeout(() => r(false), 3000))]), 'el hilo quieto se deja parar');
  } finally {
    for (const pid of anotados()) { try { process.kill(pid, 'SIGKILL'); } catch (_) { /* ya no está */ } }
    await hilo.terminate();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

// 🔴 Falla con: el tope puesto encima de un plazo propio más corto, o las opciones en un lugar que node no lee
test('T11d BashGateClock_Deadline_RespectsOwnTimeoutAndOptions @story-8.308 @ac-1 — el tope respeta el plazo propio y las opciones de la llamada', () => {
  const { conTope, TOPE_TRAS_EL_RELOJ_MS: TOPE } = require(RELOJ);
  const puesto = { timeout: 1000 + TOPE, killSignal: 'SIGKILL' };
  assert.strictEqual(conTope(['git', ['status']], null, 0), null, 'sin hora límite, la llamada como siempre');
  const t = conTope(['git', ['status']], 1000, 0);
  assert.deepStrictEqual(t.args, ['git', ['status'], puesto]);
  assert.deepStrictEqual(conTope(['git', ['status'], { cwd: 'x', timeout: 999999999 }], 1000, 0).args[2], { cwd: 'x', ...puesto }, 'un plazo propio más largo baja al tope y el resto queda');
  assert.strictEqual(conTope(['git', ['status'], { timeout: 5 }], 1000, 0), null, 'un plazo propio más corto queda');
  assert.deepStrictEqual(conTope(['git status', { encoding: 'utf8' }], 1000, 0).args, ['git status', { encoding: 'utf8', ...puesto }], 'execSync con opciones');
  assert.deepStrictEqual(conTope(['git'], 1000, 0).args, ['git', puesto], 'sin argumentos ni opciones');
  assert.deepStrictEqual(conTope(['git', ['status'], undefined], 1000, 0).args, ['git', ['status'], puesto], 'las opciones en el lugar del undefined');
  assert.strictEqual(conTope(['git'], 1000, 1000 + TOPE + 5000).args[1].timeout, 1, 'pasada la hora, el tope más corto (0 sería sin tope)');
  assert.strictEqual(t.vencio({ code: 'ETIMEDOUT' }), true);
  assert.strictEqual(t.vencio({ code: 'ENOENT' }), false);
  assert.strictEqual(t.vencio(undefined), false);
});

test('T2 BashGateClock_Verdict_PassesThrough @story-8.308 @ac-2 — el veredicto del análisis pasa tal cual', (t) => {
  const c = corral(t);
  let r = c.correr('healthy', 'ls');
  assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, 'largo 2', '']);
  r = c.correr('verdict-2', 'ls');
  assert.deepStrictEqual([r.status, r.stdout, r.stderr], [2, 'salida', 'motivo\n']);
  const mega = 'a'.repeat(1024 * 1024);
  r = c.correr('healthy', mega);
  assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, `largo ${mega.length}`, '']);
  r = c.correr('big-output', 'ls');
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout.length, 1024 * 1024, 'la salida no se corta al terminar el hilo');
  assert.strictEqual(c.registro(), '', 'un veredicto normal no deja renglón');
});

test('T3 BashGateClock_AnalysisCrash_UsesTheNet @story-8.308 @ac-3 — un análisis caído decide por la red, y si la red falla frena', (t) => {
  const c = corral(t);
  for (const modo of ['exit-1', 'fatal']) {
    assert.strictEqual(c.correr(modo, 'escribe specs/h.md').status, 2, `${modo} con una escritura`);
    assert.strictEqual(c.correr(modo, 'ls').status, 0, `${modo} con ls`);
  }
  const sinLanzar = { TOY_FILE: path.join(c.dir, 'missing.js') };
  let r = c.correr('healthy', 'ls', sinLanzar);
  noDecidio(r, 'análisis y red sin lanzar');
  r = c.correr('net-loop', 'escribe');
  noDecidio(r, 'red trabada');
  t.diagnostic(`red trabada: salió en ${Math.round(r.ms)} ms con un reloj de 2 s`);
  assert.ok(r.ms < 4000, `la red trabada tardó ${r.ms} ms`);
  noDecidio(c.correr('net-crashes', 'ls'), 'red caída');
  noDecidio(c.correr('net-missing', 'ls', { TOY_NET_FILE: path.join(c.dir, 'missing.js') }), 'red sin lanzar');
  assert.match(c.registro(), /FRENÓ POR FALLA/);
});

test('T3c BashGateClock_CrashRightAfterReading_TheNetSeesTheCommand @story-8.308 @ac-3 — el texto leído llega a la red aunque el hilo caiga enseguida', (t) => {
  const c = corral(t);
  for (let n = 0; n < 40; n++) {
    assert.strictEqual(c.correr('exit-1', 'escribe specs/h.md').status, 2, `exit-1, vuelta ${n}`);
    assert.strictEqual(c.correr('fatal', 'escribe specs/h.md').status, 2, `fatal, vuelta ${n}`);
  }
});

test('T4 BashGateClock_TimeoutEnv_Bounds @story-8.308 @ac-4 — sólo un entero de 1 a 50 cambia el reloj', () => {
  const { segundosDelReloj } = require(RELOJ);
  for (const v of ['0', '51', '09', 'abc', '', undefined, '-1', '1.5', ' 5', '100']) assert.strictEqual(segundosDelReloj(v), 20, String(v));
  assert.strictEqual(segundosDelReloj('1'), 1);
  assert.strictEqual(segundosDelReloj('50'), 50);
});

test('T4b BashGateClock_WriteGateDefault_IsFifty — sin la variable, el freno de escrituras espera 50 s, no 20', () => {
  // 🔴 rojo si: el freno de escrituras vuelve a 20 s de fábrica → en una máquina cargada o lenta corta comando tras
  // comando sin llegar a decidir (8/12: tres cortes seguidos con 2 % de memoria libre).
  const { segundosDelFrenoDeEscrituras } = require(RELOJ);
  assert.strictEqual(segundosDelFrenoDeEscrituras({}), 50);
  for (const v of ['0', '51', '09', 'abc', '']) assert.strictEqual(segundosDelFrenoDeEscrituras({ TYCON_BASH_GATE_TIMEOUT_S: v }), 50, String(v));
  assert.strictEqual(segundosDelFrenoDeEscrituras({ TYCON_BASH_GATE_TIMEOUT_S: '7' }), 7);
});

/** El freno de verdad en un repo de juguete con una historia. */
function freno(t, argsPrevios = []) {
  const c = corral(t);
  const repo = path.join(c.dir, 'repo');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'specs', 'story-1.1.md'), '---\nepic: 1\nstory: "1.1"\ntitle: "x"\nstatus: in-progress\n---\n# x\n');
  spawnSync('git', ['init', '-q'], { cwd: repo });
  const base = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('TYCON_') && k !== 'CLAUDE_CODE_SESSION_ID') base[k] = v;
  const entrada = (command) => JSON.stringify({ tool_name: 'Bash', session_id: 's-reloj', cwd: repo, tool_input: { command } });
  const correr = (command, extra = {}) => conEntrada(c.dir, entrada(command), (stdio) => spawnSync(process.execPath, [...argsPrevios, GATE], {
    stdio, cwd: repo, encoding: 'utf8',
    env: { ...base, HOME: c.home, USERPROFILE: c.home, TYCON_NO_RUN_CHANGE: '1', ...extra }, maxBuffer: 1 << 24,
  }));
  return { ...c, repo, correr };
}

test('T2b BashGateClock_RealGate_SameVerdicts @story-8.308 @ac-2 — el freno de verdad decide igual por el hilo', (t) => {
  const f = freno(t);
  let r = f.correr('ls -la');
  assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, '', '']);
  r = f.correr('rm specs/story-1.1.md');
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /HISTORIA ESCRITA POR CONSOLA/);
  // la entrada de 1 MB tarda varios segundos en analizarse (5,8 s medidos en una máquina cargada; unos 30 s bajo el
  // medidor de cobertura en una máquina de 4 núcleos, issue #1855). Con el reloj más largo, el veredicto sale del
  // análisis, no del corte. El renglón de «lento» depende de la máquina: es un aviso, no un fallo, y no se mira
  r = f.correr(`rm specs/story-1.1.md # ${'a'.repeat(1024 * 1024)}`, { TYCON_BASH_GATE_TIMEOUT_S: '50' });
  sinCorte(r, f.registro(), 'también con una entrada de 1 MB');
});

/**
 * El veredicto salió del análisis: frenó por la historia, sin el corte del reloj ni una falla. Del registro sólo se
 * descuentan los renglones de «lento» (dependen de la máquina): cualquier otro, también una falla atrapada, es rojo.
 */
function sinCorte(r, registro, que) {
  assert.strictEqual(r.status, 2, que);
  assert.match(r.stderr, /HISTORIA ESCRITA POR CONSOLA/, que);
  assert.doesNotMatch(r.stderr, /no alcanzó a decidir/, que);
  assert.strictEqual(registro.split('\n').filter((l) => l && !/ on-bash-write-gate LENTO: /.test(l)).join('\n'), '', que);
}

// 🔴 Falla con: la prueba del freno de verdad pide que no quede el renglón de «lento», que depende de la velocidad de la
// máquina (issue #1855: bajo el medidor de cobertura, en una máquina de 4 núcleos, T2b daba rojo en main).
test('T2c BashGateClock_RealGate_SlowMachine_SameVerdict @A71 — en una máquina lenta, el veredicto es el mismo y lo lento es un aviso', (t) => {
  const c = corral(t);
  // la máquina lenta, de juguete: cada lectura del reloj de la pared avanza 40 s más que la anterior, así entre el
  // arranque y el final pasan 40 s o más sin importar cuántas lecturas haga el freno antes (el corte usa el
  // temporizador, que no se toca)
  const previa = path.join(c.dir, 'reloj-lento.js');
  fs.writeFileSync(previa, 'const r = Date.now; let n = 0; Date.now = () => r() + (n++) * 40000;\n');
  const f = freno(t, ['-r', previa]);
  const r = f.correr('rm specs/story-1.1.md', { TYCON_BASH_GATE_TIMEOUT_S: '50' });
  sinCorte(r, f.registro(), 'en una máquina lenta');
  assert.match(f.registro(), /on-bash-write-gate LENTO/, 'lo lento queda como aviso');
});

test('T3b BashGateClock_ClockDoesNotLoad_RunsAsToday @story-8.308 @ac-3 — sin el reloj, el freno decide como siempre y lo deja anotado', (t) => {
  const c = corral(t);
  const previa = path.join(c.dir, 'previa.js');
  fs.writeFileSync(previa, "const M = require('module'); const c = M._load; M._load = function (p, ...r) { if (String(p).endsWith('gate-clock.js')) throw new Error('reloj roto'); return c.call(this, p, ...r); };");
  const f = freno(t, ['-r', previa]);
  for (const [command, salida] of [['ls -la', 0], ['rm specs/story-1.1.md', 2]]) {
    fs.rmSync(f.log, { force: true });
    assert.strictEqual(f.correr(command).status, salida, command);
    assert.match(f.registro(), /on-bash-write-gate FAILED OPEN/, command);
  }
});

// 🔴 Falla con: la segunda lectura (`modo: 'net'`) corre antes de que carguen las partes, y `salirPorLaRed` pedía
//    `archivoQueNoEsElInstalado`, declarado más abajo: un error de referencia que frenaba todo comando como una pieza
//    rota. El hilo del análisis se cae de verdad: una precarga lo termina con 1 apenas arranca.
test('T3d BashGateClock_RealGate_AnalysisDies_NetDecides @T-1060 — con el análisis caído, el freno de verdad decide por la red', (t) => {
  const c = corral(t);
  const previa = path.join(c.dir, 'tumba-el-analisis.js');
  fs.writeFileSync(previa, "const { isMainThread, workerData } = require('worker_threads'); if (!isMainThread && workerData && workerData.modo === 'analysis') process.exit(1);\n");
  const f = freno(t, ['-r', previa]);
  let r = f.correr('ls -la');
  assert.strictEqual(r.status, 0, `lo que no escribe una historia pasa:\n${r.stderr}`);
  assert.doesNotMatch(r.stderr, /NO PUDO CARGARSE/);
  assert.match(f.registro(), /on-bash-write-gate FAILED OPEN/, 'y queda anotado');
  r = f.correr('rm specs/story-1.1.md');
  assert.strictEqual(r.status, 2, 'lo que escribe una historia frena');
  assert.match(r.stderr, /EL FRENO FALLÓ Y ESTE COMANDO ESCRIBE UNA HISTORIA/);
  assert.doesNotMatch(f.registro(), /ReferenceError/);
});

// 🔴 Falla con: un freno que tarda más de la mitad de su reloj no deja rastro, o el corte no dice en qué paso estaba.
test('T7 BashGateClock_SlowOrCut_LogsWhereItWas — el freno lento o cortado anota cuánto tardó y en qué paso', (t) => {
  const c = corral(t);
  const { contar } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'hooks', 'hook-failures-notice.js'));
  // un reloj de 12 s y un paso de 6,4 s en el reloj de mentira: «lento» desde los 6 s. El corte de 12 s no llega: el
  // paso no se espera de verdad
  const doce = { TOY_SECONDS: '12' };
  let r = c.correr('slow', 'ls', doce, ['-r', c.relojDeMentira]);
  assert.deepStrictEqual([r.status, r.stdout], [0, 'largo 2'], r.stderr);
  const lento = c.registro();
  assert.match(lento, /^\[[^\]]+\] on-bash-write-gate LENTO: decidió en \d+ ms, con un tope de 12 s; el paso más lento: leyendo un guion de juguete \(\d+ ms\); la máquina: [^\n]+\n/);
  // tardar no es fallar: el aviso de arranque no lo cuenta
  assert.strictEqual(contar(lento, Date.parse(/^\[([^\]]+)\]/.exec(lento)[1])).size, 0, lento);
  fs.rmSync(c.log, { force: true });
  r = c.correr('slow-hung');
  noDecidio(r, 'lento y trabado');
  assert.match(c.registro(), /on-bash-write-gate FRENÓ POR FALLA: no contestó en 2 s; el último paso: leyendo un guion de juguete/);
  fs.rmSync(c.log, { force: true });
  r = c.correr('healthy');
  assert.strictEqual(r.status, 0);
  assert.strictEqual(c.registro(), '', 'uno rápido no deja renglón');
});

// 🔴 Falla con: el corte del reloj o el renglón de lo lento no dicen cómo estaba la máquina, y no se distingue una
// máquina saturada de un freno lento.
test('T8 BashGateClock_SlowOrCut_LogsTheMachineLoad — el corte y lo lento anotan la memoria libre y la carga', (t) => {
  const c = corral(t);
  // la carga va con hasta dos decimales y sin el cero del final (5,5 y no 5,50)
  const MAQUINA = /; la máquina: memoria libre \d+ % \(\d+(?:,\d)? de \d+(?:,\d)? GB\)(?:, carga de 1 min \d+(?:,\d{1,2})? con \d+ núcleos)?\n/;
  let r = c.correr('slow', 'ls', { TOY_SECONDS: '12' }, ['-r', c.relojDeMentira]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(c.registro(), /on-bash-write-gate LENTO: .*\(\d+ ms\); la máquina: /);
  assert.match(c.registro(), MAQUINA);
  fs.rmSync(c.log, { force: true });
  r = c.correr('slow-hung');
  noDecidio(r, 'lento y trabado');
  assert.match(c.registro(), /FRENÓ POR FALLA: no contestó en 2 s; el último paso: leyendo un guion de juguete; la máquina: /);
  assert.match(c.registro(), MAQUINA);
  // en Windows la carga no se mide: el renglón dice la memoria y nada más
  const { cargaDeLaMaquina } = require(path.join(SCRIPTS, 'lib', 'gate-clock.js'));
  const win = cargaDeLaMaquina({ freemem: () => 3 * 2 ** 30, totalmem: () => 16 * 2 ** 30, loadavg: () => [0, 0, 0], cpus: () => [1, 2] });
  assert.strictEqual(win, 'la máquina: memoria libre 19 % (3 de 16 GB)');
  const mac = cargaDeLaMaquina({ freemem: () => 1.5 * 2 ** 30, totalmem: () => 16 * 2 ** 30, loadavg: () => [7.456, 5, 4], cpus: () => new Array(8) });
  assert.strictEqual(mac, 'la máquina: memoria libre 9 % (1,5 de 16 GB), carga de 1 min 7,46 con 8 núcleos');
  const unDecimal = cargaDeLaMaquina({ freemem: () => 14 * 2 ** 30, totalmem: () => 16 * 2 ** 30, loadavg: () => [5.5, 5, 4], cpus: () => new Array(4) });
  assert.strictEqual(unDecimal, 'la máquina: memoria libre 88 % (14 de 16 GB), carga de 1 min 5,5 con 4 núcleos');
  assert.match(`; ${unDecimal}\n`, MAQUINA);
  // sin poder medir, no rompe el renglón
  assert.strictEqual(cargaDeLaMaquina({ freemem: () => { throw new Error('x'); } }), 'la máquina: no se pudo medir');
});

// 🔴 Falla con: en la Mac la memoria libre sale de `os.freemem()`, que no cuenta la inactiva: una máquina con 66 %
// disponible se anotaba con 1-3 % libre y parecía saturada (T-1016). En Linux y Windows queda la de siempre.
test('T8b BashGateClock_OnMac_LogsTheAvailableMemory — en la Mac la memoria libre es la disponible del sistema', () => {
  const { cargaDeLaMaquina, porcentajeLibreDeLaMac } = require(RELOJ);
  const maquina = (plataforma) => ({ platform: () => plataforma, freemem: () => 0.25 * 2 ** 30, totalmem: () => 16 * 2 ** 30, loadavg: () => [2, 2, 2], cpus: () => new Array(8) });
  assert.strictEqual(cargaDeLaMaquina(maquina('darwin'), () => 66), 'la máquina: memoria libre 66 % (11 de 16 GB), carga de 1 min 2 con 8 núcleos');
  assert.strictEqual(cargaDeLaMaquina(maquina('darwin'), () => 5), 'la máquina: memoria libre 5 % (0,8 de 16 GB), carga de 1 min 2 con 8 núcleos');
  // si el sistema no contesta, la de antes
  assert.strictEqual(cargaDeLaMaquina(maquina('darwin'), () => null), 'la máquina: memoria libre 2 % (0,3 de 16 GB), carga de 1 min 2 con 8 núcleos');
  // en Linux y Windows no se le pregunta
  const noPreguntar = () => { throw new Error('no se le pregunta'); };
  assert.strictEqual(cargaDeLaMaquina(maquina('linux'), noPreguntar), 'la máquina: memoria libre 2 % (0,3 de 16 GB), carga de 1 min 2 con 8 núcleos');
  assert.strictEqual(cargaDeLaMaquina(maquina('win32'), noPreguntar), 'la máquina: memoria libre 2 % (0,3 de 16 GB), carga de 1 min 2 con 8 núcleos');
  // lo que contesta el sistema: un entero de 0 a 100; cualquier otra cosa, o una falla, es no saber
  const contesta = (stdout, status = 0, error) => () => ({ stdout, status, error });
  assert.strictEqual(porcentajeLibreDeLaMac(contesta('66\n')), 66);
  assert.strictEqual(porcentajeLibreDeLaMac(contesta('0\n')), 0);
  for (const malo of [contesta('150\n'), contesta('-3\n'), contesta('6,5\n'), contesta(''), contesta('66\n', 1), contesta('66\n', 0, new Error('no está'))]) {
    assert.strictEqual(porcentajeLibreDeLaMac(malo), null);
  }
  assert.strictEqual(porcentajeLibreDeLaMac(() => { throw new Error('x'); }), null);
  // en una Mac de verdad, la medida es la del sistema
  if (process.platform === 'darwin') {
    const p = porcentajeLibreDeLaMac();
    assert.ok(Number.isInteger(p) && p >= 0 && p <= 100, String(p));
  }
});

// 🔴 Falla con: el freno de verdad no anota sus pasos, y el renglón de lo lento no dice dónde se fue el tiempo.
test('T7b BashGateClock_RealGate_SlowStepIsNamed — el freno de verdad dice en qué paso se le fue el tiempo', (t) => {
  const c = corral(t);
  // cargar el freno del stash se demora 12,5 s en el reloj de mentira, con un reloj de 24 s: «lento» desde los 12 s, y el
  // corte de 24 s no llega, porque la carga no se espera de verdad
  const f = freno(t, ['-r', c.relojDeMentira]);
  const r = f.correr('git stash list', { TYCON_BASH_GATE_TIMEOUT_S: '24', JUMP_ON: 'stash-guard.js', JUMP_MS: '12500' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(f.registro(), /on-bash-write-gate LENTO: decidió en \d+ ms, con un tope de 24 s; el paso más lento: mirando un stash \((1[2-9]\d\d\d|[2-9]\d{4}) ms\)/);
});

/** El freno del commit de verdad sobre un repo de juguete, con un camino corto abierto si `carril`. */
function frenoDelCommit(t, c, { carril = false } = {}) {
  // el entorno limpio de git: dentro de un gancho, el índice heredado sería el del repo de afuera
  const limpio = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js')).sinGitDelPadre();
  const git = (...a) => { const r = spawnSync('git', a, { cwd: repo, encoding: 'utf8', env: limpio }); assert.strictEqual(r.status, 0, r.stderr); };
  const repo = path.join(fs.realpathSync(c.dir), 'repo');
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'main', '.');
  fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
  git('add', '.');
  git('-c', 'user.name=p', '-c', 'user.email=p@example.com', 'commit', '-qm', 'base');
  git('checkout', '-q', '-b', 'trabajo');
  fs.writeFileSync(path.join(repo, 'guia.md'), 'una guía\n');
  git('add', '.');
  const estado = path.join(c.home, '.claude', '.tycon-pipeline');
  const ts = new Date().toISOString();
  if (carril) {
    fs.mkdirSync(path.join(estado, 'adhoc'), { recursive: true });
    fs.writeFileSync(path.join(estado, 'adhoc', 'reloj.json'), JSON.stringify({ reason: 'arreglo de prueba', maxFiles: 5,
      files: [path.join(repo, 'guia.md')], cwd: repo, declaredAt: ts, lastTouch: ts, firmadaEn: ts }));
    fs.writeFileSync(path.join(estado, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: 'reloj' })}\n`);
  }
  const env = { ...limpio, HOME: c.home, USERPROFILE: c.home, TYCON_HOME: '', TYCON_PACKS_DEFAULT: 'all', CLAUDE_CODE_SESSION_ID: 'reloj' };
  delete env.NODE_TEST_CONTEXT; delete env.TYCON_PRE_COMMIT_TIMEOUT_S;
  return (extra) => {
    fs.rmSync(c.log, { force: true });
    const pedido = JSON.stringify({ session_id: 'reloj', cwd: repo, tool_name: 'Bash', tool_input: { command: 'git commit -m "docs: una guía para probar el reloj"' } });
    return conEntrada(c.dir, pedido, (stdio) => spawnSync(process.execPath, ['-r', c.relojDeMentira, path.join(SCRIPTS, 'on-pre-commit.js')],
      { stdio, cwd: repo, encoding: 'utf8', env: { ...env, ...extra } }));
  };
}

// 🔴 Falla con: el freno del commit sin anotar sus pasos: todo lo lento y todo lo cortado dice «el arranque», y el registro
// manda a mirar donde no es (11 cortes y 20 avisos así el 11/12, con el tiempo en la medida del camino corto).
test('T7c BashGateClock_CommitGate_SlowStepIsNamed @T-899 — el freno del commit dice en qué paso se le fue el tiempo', (t) => {
  const lento = (paso) => new RegExp(`on-pre-commit LENTO: decidió en \\d+ ms, con un tope de 20 s; el paso más lento: ${paso} \\(\\d{5} ms\\)`);
  // sin camino corto, y con uno: la medida del carril cae en el freno de guardar
  for (const [carril, pieza, paso] of [[false, 'batch-scope.js', 'mirando las piezas de la ejecución'],
    [true, 'risk-paths.js', 'el freno de guardar']]) {
    const c = corral(t);
    // con el reloj de 20 s, para que 12,5 s cuenten como lentos (la mitad del tope); de fábrica son 50 (T-1266)
    const r = frenoDelCommit(t, c, { carril })({ JUMP_ON: pieza, JUMP_MS: '12500', TYCON_PRE_COMMIT_TIMEOUT_S: '20' });
    assert.strictEqual(r.status, 0, `${pieza}: ${r.stderr}`);
    assert.match(c.registro(), lento(paso), pieza);
  }
});

// 🔴 Falla con: el freno espera el cierre de la entrada aunque ya tenga el pedido entero. En macOS, la lectura
// bloqueante de un socket unix a veces no se despierta cuando el que escribe cierra su lado: todo el texto leído y la
// lectura dormida hasta el corte del reloj (1 de ~100 corridas con 1 MB por
// `spawnSync`, y 1 de ~10.000 con dos sockets y nada más). Acá el que escribe no cierra nunca: es lo que ve el freno
// cuando ese aviso se pierde, y pasa siempre.
test('T9 BashGateClock_InputWithoutClose_StillDecides @DEF-8.308-espera-de-lectura-1mb — con el pedido entero y sin el cierre de la entrada, el freno decide igual', async (t) => {
  const f = freno(t);
  const { spawn } = require('child_process');
  const base = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('TYCON_') && k !== 'CLAUDE_CODE_SESSION_ID') base[k] = v;
  // `corte`: dónde se parte el pedido; el segundo tramo va medio segundo después, cuando el freno ya leyó el primero.
  // `segundos`: el reloj del freno
  const sinCerrar = (command, corte = 7, segundos = 20) => new Promise((resolve) => {
    const hijo = spawn(process.execPath, [GATE], {
      cwd: f.repo, env: { ...base, HOME: f.home, USERPROFILE: f.home, TYCON_NO_RUN_CHANGE: '1', TYCON_BASH_GATE_TIMEOUT_S: String(segundos) },
    });
    let stdout = '';
    let stderr = '';
    hijo.stdout.on('data', (d) => { stdout += d; });
    hijo.stderr.on('data', (d) => { stderr += d; });
    hijo.stdin.on('error', () => { /* el freno puede salir sin leer el resto */ });
    // el pedido entero, en dos tramos, y la entrada queda abierta hasta que el freno sale
    const texto = JSON.stringify({ tool_name: 'Bash', session_id: 's-reloj', cwd: f.repo, tool_input: { command } });
    hijo.stdin.write(texto.slice(0, corte));
    setTimeout(() => hijo.stdin.write(texto.slice(corte)), 500);
    const tope = setTimeout(() => hijo.kill('SIGKILL'), (segundos + 20) * 1000);
    hijo.on('close', (status, signal) => { clearTimeout(tope); hijo.stdin.destroy(); resolve({ status, signal, stdout, stderr }); });
  });
  let r = await sinCerrar('ls -la');
  assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, '', ''], 'un comando que lee pasa');
  r = await sinCerrar('rm specs/story-1.1.md');
  sinCorte(r, f.registro(), 'sin el cierre de la entrada');
  // 🔴 Falla con: el reloj fijo de 20 s para 1 MB. Analizar 1 MB tarda lo que da la máquina: 21 s en la de 4 núcleos de
  // la CI, con otras suites al lado (#2713), y el corte no era por esperar el cierre (T-1012). El reloj sale de lo que
  // tarda el mismo freno con la misma entrada cerrada, ahora y acá: el cuádruple, entre los 20 s de fábrica y el máximo
  // de 50. El doble no alcanzaba con carga 20-30 (T-1207: 12,9 s cerrada, y sin cerrar pasó los 26 s): la carga cambia
  // entre las dos corridas. Lo que se mide no cambia: un freno que espera el cierre no decide con ningún reloj, y el
  // corte da rojo
  const mega = `rm specs/story-1.1.md # ${'a'.repeat(1024 * 1024)}`;
  const inicio = performance.now();
  sinCorte(f.correr(mega, { TYCON_BASH_GATE_TIMEOUT_S: '50' }), f.registro(), 'con 1 MB y la entrada cerrada');
  const cerrada = (performance.now() - inicio) / 1000;
  const reloj = Math.min(50, Math.max(20, Math.ceil(4 * cerrada)));
  r = await sinCerrar(mega, 7, reloj);
  sinCorte(r, f.registro(), `sin el cierre, con 1 MB (cerrada tardó ${cerrada.toFixed(1)} s; reloj de ${reloj} s)`);
  // el primer tramo termina en una llave que no cierra el pedido (la de `tool_input`), y otro dentro del comando: el
  // freno espera el resto en vez de decidir con un pedido cortado
  r = await sinCerrar('rm specs/story-1.1.md', -1);
  sinCorte(r, f.registro(), 'cortado en la llave de adentro');
  r = await sinCerrar('rm specs/story-1.1.md # {a}', -3);
  sinCorte(r, f.registro(), 'cortado en una llave del comando');
  // una llave sin par dentro de una cadena, con comillas escapadas: no cuenta para saber si el pedido terminó
  r = await sinCerrar('rm specs/story-1.1.md # "{" \\"[');
  sinCorte(r, f.registro(), 'con una llave sin par dentro de una cadena');
});

// T10 BashGateClock_CrashCountsAsBlock_OnWindows @fix-T-1108
// 🔴 Falla con: el freno de escrituras que se cae con un fallo de Node mismo (en Windows, salida 3221225477: una
// violación de acceso) y deja correr el comando, porque la herramienta toma toda salida que no sea 0 ni 2 como una falla
// que no frena (bash-write-nested T49 en la CI de Windows). En Windows el freno corre como hijo de un padre (`comoHijo`)
// que cuenta cualquier otra salida, o un corte, como freno; acá se pide la forma de Windows con `plataforma`.
test('T10 BashGateClock_CrashCountsAsBlock_OnWindows @fix-T-1108 — una caída del freno frena el comando; 0 y 2 pasan tal cual', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'freno-hijo-'));
  try {
    const hijo = path.join(d, 'hijo.js');
    // el freno de juguete: sale como dice su entrada, o se cae; y dice si recibió la marca de hijo
    fs.writeFileSync(hijo, [
      "const { salida } = JSON.parse(require('fs').readFileSync(0, 'utf8'));",
      // el reloj ya le sacó la marca de los argumentos (el freno no la ve) y sabe que es el hijo
      `if (!require(${JSON.stringify(RELOJ)}).esHijo() || process.argv.includes('--gate-child')) { process.stderr.write('sin la marca'); process.exit(7); }`,
      "process.stdout.write('hijo:' + salida);",
      "if (salida === 'abort') process.abort();",
      "if (salida === 'colgado') setInterval(() => {}, 1000);",
      // el freno al que se le venció el reloj con algo lanzado: le pide al padre que corte su árbol y espera
      "else if (salida === 'cortame' || salida === 'cortame0') { process.send({ cortame: salida === 'cortame' ? 2 : 0 }); setInterval(() => {}, 1000); }",
      "else process.exit(salida);",
    ].join('\n'));
    const padre = path.join(d, 'padre.js');
    fs.writeFileSync(padre, [
      // con `pasar`, el padre lee la entrada antes (como el freno de publicación) y se la da al hijo
      "const entrada = process.argv[5] === 'pasar' ? require('fs').readFileSync(0, 'utf8') : null;",
      `const r = require(${JSON.stringify(RELOJ)}).comoHijo({ archivo: ${JSON.stringify(hijo)}, plataforma: process.argv[2], segundos: 1, margen: Number(process.argv[3]), frenaSiCae: process.argv[4] !== 'no', entrada });`,
      // en Windows sigue el hijo y este proceso sale cuando él decide; si no, el freno sigue acá
      "if (!r) process.stdout.write('siguió en este proceso:' + r);",
    ].join('\n'));
    const correr = (salida, plataforma = 'win32', margen = 1, frenaSiCae = 'si', entrada = 'hereda') => spawnSync(process.execPath, [padre, plataforma, String(margen), frenaSiCae, entrada], {
      input: JSON.stringify({ salida }), encoding: 'utf8', env: { ...process.env, HOME: d, USERPROFILE: d }, timeout: 30000, windowsHide: true,
    });
    let r = correr(0);
    assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, 'hijo:0', ''], 'deja pasar: tal cual');
    r = correr(2);
    assert.deepStrictEqual([r.status, r.stdout], [2, 'hijo:2'], 'frena: tal cual');
    r = correr(5);
    assert.strictEqual(r.status, 2, 'otra salida frena');
    assert.match(r.stderr, /el freno de escrituras se cayó \(salida 5\): el comando no corrió/);
    // una caída con traza nativa (y volcado de memoria, en Linux) puede tardar más que el reloj corto de los otros casos:
    // en la CI de Linux pasó los 2 s y el padre la contó como «no contestó». Con más margen se mide la caída misma.
    r = correr('abort', 'win32', 20);
    assert.strictEqual(r.status, 2, `una caída de Node frena: ${r.stderr}`);
    assert.match(r.stderr, /se cayó \((señal SIGABRT|salida \d+)\)/, `motivo del padre: …${r.stderr.slice(-400)}`);
    // un hijo colgado (un hilo trabado que el reloj no corta en Windows) frena al vencer el reloj más el margen
    r = correr('colgado');
    assert.strictEqual(r.status, 2, `colgado frena: ${r.stderr}`);
    assert.match(r.stderr, /el freno de escrituras no contestó en 2 s: el comando no corrió/);
    // queda en el registro de fallas, como las otras caídas del freno
    const registro = fs.readFileSync(path.join(d, '.claude', '.tycon-pipeline', 'hook-errors.log'), 'utf8');
    assert.match(registro, /on-bash-write-gate FRENÓ POR FALLA: se cayó \(salida 5\)/);
    // 🔴 Falla con (T-2140): el hijo que pide el corte al vencer su reloj y el padre que no lo corta (sale recién con el
    // margen) o que no sale con la decisión del hijo
    // stable-data: lo que se mide es cuánto tardó el padre en salir; no es una fecha
    const t0 = Date.now();
    r = correr('cortame', 'win32', 20);
    assert.strictEqual(r.status, 2, `sale con la decisión del hijo: ${r.stderr}`);
    assert.ok(Date.now() - t0 < 15000, `corta enseguida, sin esperar el margen (${Date.now() - t0} ms)`);
    // el freno que al vencer decide dejar pasar (alVencer): el padre corta igual y sale con 0
    r = correr('cortame0', 'win32', 20);
    assert.strictEqual(r.status, 0, `deja pasar como decidió el hijo: ${r.stderr}`);
    // un freno al que una caída no lo frena (los que no son el de escrituras): otra salida pasa tal cual, como sin padre
    r = correr(5, 'win32', 1, 'no');
    assert.strictEqual(r.status, 5, r.stderr);
    // la entrada que el padre ya leyó le llega entera al hijo (la estándar no se lee dos veces)
    r = correr(2, 'win32', 1, 'si', 'pasar');
    assert.deepStrictEqual([r.status, r.stdout], [2, 'hijo:2'], r.stderr);
    // fuera de Windows no hay padre: el freno sigue en su proceso, sin leer la entrada
    r = correr(0, 'darwin');
    assert.deepStrictEqual([r.status, r.stdout], [0, 'siguió en este proceso:false']);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
