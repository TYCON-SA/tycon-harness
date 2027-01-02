'use strict';
require('../../skills/tycon-pipeline/scripts/tests/lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
// office-server.test.js — the live office: the local process that watches the harness folders and pushes each change to
// the page over WebSocket. Every test runs with a toy HOME and kills the processes it starts.
// stable-data: every date comes from the process clock; the waits are bounded and short.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const OFFICE = path.join(ROOT, 'scripts', 'tools', 'office.js');
const SERVER = path.join(ROOT, 'scripts', 'tools', 'office', 'server.js');
const VENDOR_WS = path.join(ROOT, 'scripts', 'tools', 'office', 'vendor', 'ws');
const { stateDir, claudeDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const WIN = process.platform === 'win32';
// Cuánto se espera algo del servidor (una foto, un cambio que llega): con la máquina cargada, 2 s no alcanzan y la
// prueba caía sin que nada estuviera roto. TYCON_OFFICE_TEST_WAIT_MS lo cambia; un valor que no sirve, el de por defecto.
function plazoDeEspera(env = process.env) {
  const n = Number(env.TYCON_OFFICE_TEST_WAIT_MS);
  return env.TYCON_OFFICE_TEST_WAIT_MS && Number.isFinite(n) && n > 0 ? n : 8000;
}
const PLAZO = plazoDeEspera();
// Quién avisa los cambios de una carpeta. En la máquina de quien desarrolla, un sustituto que mira la carpeta cada pocos
// milisegundos: con la máquina cargada el servicio del sistema se satura y sus avisos llegan muchos segundos tarde o no
// llegan, y los casos que esperan una foto caían sin que la oficina tuviera nada roto (T-1456). En la CI, el del sistema.
// TYCON_OFFICE_TEST_REAL_WATCH=1 lo fuerza en cualquier máquina, y =0 fuerza el sustituto. Lo que la oficina hace con
// cada aviso es su código de siempre en los dos casos.
const STEADY_WATCH = path.join(__dirname, 'lib', 'steady-folder-watch.js');
function avisaElSistema(env = process.env) {
  if (env.TYCON_OFFICE_TEST_REAL_WATCH === '1') return true;
  if (env.TYCON_OFFICE_TEST_REAL_WATCH === '0') return false;
  return Boolean(env.CI) && !['0', 'false'].includes(String(env.CI).toLowerCase());
}
const REAL_WATCH = avisaElSistema();
if (!REAL_WATCH) require(STEADY_WATCH);

const { deadPid, ownProcesses, stopOffice } = require('./lib/dead-process.js');
const started = ownProcesses();
// cada caso apaga los procesos que arrancó al terminar: no quedan decenas vivos, con su hilo de la foto, mientras corren
// los siguientes
test.afterEach(() => started.stop());
test.after(() => started.stop());

// A toy machine: the state folders the office watches and one live session. These tests measure the office without the
// organization site: the team's profile, laid over the tree in the validation runs, does bring a site.url.
function toy({ withAdhoc = true } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-live-'));
  const sdir = stateDir(home);
  for (const d of ['active', ...(withAdhoc ? ['adhoc'] : []), 'doing']) fs.mkdirSync(path.join(sdir, d), { recursive: true });
  const sessions = path.join(claudeDir(home), 'sessions');
  fs.mkdirSync(sessions, { recursive: true });
  fs.writeFileSync(path.join(sessions, 's1.json'), JSON.stringify({ pid: process.pid, sessionId: 's1', name: 'Alfa', status: 'busy', statusUpdatedAt: Date.now() }));
  return { home, sdir, sessions };
}

// el proceso de la oficina carga el sustituto antes que nada, delante de lo que cada caso le pida cargar
const withWatch = (options) => (REAL_WATCH ? options : [`--require ${JSON.stringify(STEADY_WATCH)}`, options].filter(Boolean).join(' '));
const envOf = (home, more = {}) => {
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_OFFICE_NO_BROWSER: '1', TYCON_OFFICE_TEST: '1', TYCON_OFFICE_LINK: '0', TYCON_STUCK_PR_NOTICE: '', ...more };
  const options = withWatch(env.NODE_OPTIONS);
  if (options) env.NODE_OPTIONS = options;
  return env;
};
const lockOf = (m) => path.join(m.sdir, 'office', 'server.json');
const readLock = (m) => { try { return JSON.parse(fs.readFileSync(lockOf(m), 'utf8')); } catch { return null; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Reemplaza `archivo` de una vez: escribe un temporal al lado y lo renombra encima. En Windows el renombre falla (EPERM,
// EACCES o EBUSY) si en ese momento otro proceso tiene abierto el archivo de destino, como el servidor cuando lee el
// tablero: es pasajero, así que se reintenta un rato corto (hasta 2 s, de a 20 ms) antes de dar la falla por real
const OCUPADO = new Set(['EPERM', 'EACCES', 'EBUSY']);
function reemplazar(archivo, texto) {
  const tmp = `${archivo}.tmp`;
  fs.writeFileSync(tmp, texto);
  for (let intento = 1; ; intento++) {
    try { fs.renameSync(tmp, archivo); return; } catch (e) {
      if (!OCUPADO.has(e.code) || intento >= 100) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

function openSync(m, more) {
  const r = spawnSync('node', [OFFICE, '--open'], { input: '', env: envOf(m.home, more), encoding: 'utf8', timeout: 20000 });
  const lock = readLock(m);
  started.office(lock);
  return r;
}
function openAsync(m, more) {
  return new Promise((resolve) => {
    const c = spawn('node', [OFFICE, '--open'], { env: envOf(m.home, more), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (status) => { started.office(readLock(m)); resolve({ status, stdout: out, stderr: err }); });
  });
}
const urlOf = (stdout) => (stdout.match(/http:\/\/127\.0\.0\.1:(\d+)\/\?t=([0-9a-f]+)/) || []);

function get(port, pathname, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, body, type: res.headers['content-type'] || '' }));
    });
    req.on('error', reject);
    req.end();
  });
}
const counters = async (lock) => JSON.parse((await get(lock.port, `/debug/counters?t=${lock.token}`)).body);

// A page: the WebSocket client from the copied library, with the headers a browser would send.
function page(lock, { token = lock.token, origin = `http://127.0.0.1:${lock.port}`, host = `127.0.0.1:${lock.port}` } = {}) {
  const WebSocket = require(VENDOR_WS);
  const ws = new WebSocket(`ws://127.0.0.1:${lock.port}/live${token == null ? '' : `?t=${token}`}`, { origin: origin || undefined, headers: { host } });
  const fotos = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    fotos.push(msg);
    while (waiters.length) waiters.shift()(msg);
  });
  ws.closed = new Promise((resolve) => ws.on('close', (code) => resolve(code)));
  ws.rejected = new Promise((resolve) => ws.on('unexpected-response', (req, res) => resolve(res.statusCode)));
  ws.on('error', () => { /* lo dicen closed y rejected */ });
  ws.fotos = fotos;
  ws.next = (ms = PLAZO) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no llegó una foto en ${ms} ms`)), ms);
    waiters.push((msg) => { clearTimeout(t); resolve(msg); });
  });
  ws.opened = new Promise((resolve) => ws.on('open', resolve));
  return ws;
}

function marker(m, sid, storyId, title) {
  const story = path.join(m.home, `story-${storyId}.md`);
  fs.writeFileSync(story, `---\nstory: "${storyId}"\ntitle: "${title}"\n---\n# Story\n`);
  fs.writeFileSync(path.join(m.sdir, 'active', `${sid}.json`), JSON.stringify({ sessionId: sid, storyId, storyPath: story, stepsCompleted: ['start'], stepsPending: ['validate-story'] }));
}

async function exited(pid, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (!alive(pid)) return true; await sleep(50); }
  return !alive(pid);
}

// Lo que queda después de una señal. En Windows `process.kill` corta el proceso sin correr su cierre y el candado sigue
// en el disco: ahí lo que importa es que la apertura siguiente vea que su proceso murió y ponga una oficina viva.
function assertNextOpenIsFree(m, dead) {
  if (!WIN) { assert.strictEqual(readLock(m), null, 'borró su candado'); return; }
  assert.strictEqual(readLock(m).token, dead.token, 'el candado que queda es el del proceso muerto');
  const r = openSync(m);
  assert.strictEqual(r.status, 0, r.stderr);
  const fresh = readLock(m);
  assert.notStrictEqual(fresh.token, dead.token, 'la apertura siguiente lo reemplaza');
  assert.ok(alive(fresh.pid), 'y deja una oficina viva');
}

test('T1 Server_StartsOnLoopback_WritesLock: arranca aparte, sólo en 127.0.0.1, con candado privado', async () => {
  const m = toy();
  const r = openSync(m);
  assert.strictEqual(r.status, 0, r.stderr);
  const [, port, token] = urlOf(r.stdout);
  assert.ok(port && token, r.stdout);
  const lock = readLock(m);
  assert.deepStrictEqual([lock.port, lock.token], [Number(port), token]);
  assert.ok(Number.isInteger(lock.pid) && alive(lock.pid) && lock.pid !== process.pid);
  assert.ok(Date.parse(lock.startedAt) > 0);
  if (!WIN) {
    assert.strictEqual(fs.statSync(lockOf(m)).mode & 0o777, 0o600, 'el candado con el token, sólo para su dueño');
    assert.strictEqual(fs.statSync(path.dirname(lockOf(m))).mode & 0o777, 0o700, 'y su carpeta');
  }
  const health = JSON.parse((await get(lock.port, `/health?t=${lock.token}`)).body);
  assert.strictEqual(health.address, '127.0.0.1');
  const home = await get(lock.port, `/?t=${lock.token}`);
  assert.strictEqual(home.status, 200);
  assert.match(home.type, /text\/html/);
});

// 🔴 Falla con: un cierre que corta por el número guardado sin preguntar quién lo tiene
test('Cleanup_NumberTakenByAnotherProcess_IsLeftAlive: el cierre corta la oficina de la prueba y nunca un proceso ajeno', async (t) => {
  const other = started.child(spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }));
  const m = toy();
  openSync(m);
  const lock = readLock(m);
  // la oficina sigue abierta y el número es de otro: contesta con el suyo, y no es ése
  assert.strictEqual(await stopOffice({ ...lock, pid: other.pid }, { waitMs: 300 }), 'left');
  assert.ok(alive(lock.pid) && alive(other.pid), 'no cortó a ninguno');
  assert.strictEqual(await stopOffice(lock), 'stopped', 'la suya sí');
  assert.ok(!alive(lock.pid));
  // la oficina ya no está y su número lo tiene otro: nadie contesta
  assert.strictEqual(await stopOffice({ ...lock, pid: other.pid }, { waitMs: 300 }), 'left');
  assert.ok(alive(other.pid), 'el ajeno sigue vivo');
  assert.strictEqual(await stopOffice({ ...lock, pid: deadPid() }), 'gone');
  t.diagnostic(`el cierre cortó la oficina de la prueba y dejó vivo un proceso ajeno (${process.platform})`);
});

test('T2 Server_SecondOpen_ReusesTheLiveOne: la segunda apertura usa el que está', async () => {
  const m = toy();
  const first = openSync(m);
  const lock = readLock(m);
  const second = openSync(m);
  assert.strictEqual(second.status, 0, second.stderr);
  assert.match(second.stdout, /ya estaba abierta/);
  assert.strictEqual(urlOf(second.stdout)[0], urlOf(first.stdout)[0]);
  assert.strictEqual(readLock(m).pid, lock.pid);
  assert.ok(alive(lock.pid));
});

test('T3 Server_StaleLock_IsReplaced: un candado de un proceso muerto, o que no contesta, se reemplaza', async () => {
  const m = toy();
  fs.mkdirSync(path.dirname(lockOf(m)), { recursive: true, mode: 0o700 });
  fs.writeFileSync(lockOf(m), JSON.stringify({ pid: deadPid(), port: 9, token: 'viejo', startedAt: new Date().toISOString() }));
  assert.strictEqual(openSync(m).status, 0);
  const fresh = readLock(m);
  assert.notStrictEqual(fresh.token, 'viejo');
  assert.ok(alive(fresh.pid));
  // un pid vivo cuyo puerto no contesta: tampoco sirve
  process.kill(fresh.pid, 'SIGKILL');
  await exited(fresh.pid, 3000);
  fs.writeFileSync(lockOf(m), JSON.stringify({ pid: process.pid, port: 9, token: 'mudo', startedAt: new Date().toISOString() }));
  assert.strictEqual(openSync(m).status, 0);
  const third = readLock(m);
  assert.notStrictEqual(third.token, 'mudo');
  assert.ok(alive(third.pid));
});

test('T4 Server_TwoAtOnce_OnlyOneSurvives: dos aperturas a la vez dan un solo proceso', async () => {
  const m = toy();
  const [a, b] = await Promise.all([openAsync(m), openAsync(m)]);
  assert.strictEqual(a.status, 0, a.stderr);
  assert.strictEqual(b.status, 0, b.stderr);
  assert.strictEqual(urlOf(a.stdout)[0], urlOf(b.stdout)[0]);
  await sleep(300);
  const starts = fs.readFileSync(path.join(m.sdir, 'office', 'starts.log'), 'utf8').trim().split('\n');
  assert.strictEqual(starts.length, 1, 'arrancó un solo proceso');
});

test('T5 Events_FirstSnapshot_ReadOnce: cada página recibe la foto; los archivos se leyeron una vez', async () => {
  const m = toy();
  openSync(m);
  const lock = readLock(m);
  const [p1, p2] = [page(lock), page(lock)];
  const [f1, f2] = await Promise.all([p1.next(), p2.next()]);
  assert.strictEqual(f1.type, 'foto');
  assert.deepStrictEqual(f1.data.agents.map((x) => x.nombre), ['Alfa']);
  assert.deepStrictEqual(f2.data, f1.data);
  assert.strictEqual((await counters(lock)).reads, 1);
  p1.close(); p2.close();
});

test('T6 Events_FileChange_PushesWithinTwoSeconds: un marcador nuevo llega en menos de 2 s', async () => {
  const m = toy();
  openSync(m);
  const lock = readLock(m);
  const p = page(lock);
  await p.next();
  const t0 = Date.now();
  marker(m, 's1', '7.1', 'La oficina viva');
  const foto = await p.next(PLAZO);
  assert.ok(Date.now() - t0 < PLAZO);
  assert.strictEqual(foto.data.rows.length, 1);
  p.close();
});

test('T96 Live_StatusChange_PushesPhoto @story-2.81 @ac-51: una sesión que se para y una marca nueva llegan solas a la página', async () => {
  const m = toy();
  marker(m, 's1', '7.1', 'La oficina viva');
  openSync(m);
  const lock = readLock(m);
  const p = page(lock);
  const inicial = await p.next();
  assert.strictEqual(inicial.data.agents.find((a) => a.nombre === 'Alfa').estado, 'trabajando');
  const until = (pred, ms = PLAZO) => new Promise((resolve, reject) => {
    const t0 = Date.now();
    const look = () => {
      const f = p.fotos.find(pred);
      if (f) { resolve(Date.now() - t0); return; }
      if (Date.now() - t0 > ms) { reject(new Error(`no llegó en ${ms} ms`)); return; }
      setTimeout(look, 25);
    };
    look();
  });
  const at = Date.now();
  fs.writeFileSync(path.join(m.sessions, 's1.json'), JSON.stringify({ pid: process.pid, sessionId: 's1', name: 'Alfa', status: 'idle', statusUpdatedAt: at }));
  await until((f) => f.data.agents.find((a) => a.nombre === 'Alfa').estado === 'parada');
  const parada = p.fotos.find((f) => f.data.agents.find((a) => a.nombre === 'Alfa').estado === 'parada');
  assert.ok(parada.data.kanban.columnas.find((c) => c.id === 'curso').tarjetas.some((t) => t.quien === 'Alfa'), 'va a «En curso»');
  // la marca: una carpeta que todavía no existe se espera desde la de arriba
  fs.mkdirSync(path.join(m.sdir, 'parked'), { recursive: true });
  await sleep(100);
  fs.writeFileSync(path.join(m.sdir, 'parked', 's1.json'), JSON.stringify({ story: '7.1', kind: 'queue', until: null, at: new Date().toISOString(), by: 'x' }));
  await until((f) => f.data.agents.find((a) => a.nombre === 'Alfa').marca === 'En fila para pruebas');
  p.close();
});

test('T-1503 Oficina_SinPaginas_DescansaEntreFotos_YNoMiraLoPropioDeLaCoordinadora @T-1503', () => {
  // 🔴 mutación: photoGap que devuelve siempre el mínimo, o ignoredChange sin COORDINATOR_OWN
  const { photoGap, QUIET_GAP_MAX_MS, ignoredChange } = require(path.join(ROOT, 'scripts', 'tools', 'office', 'server.js'));
  const min = photoGap({ pageOpen: true, lastPhotoMs: 5000 });
  assert.strictEqual(min, 250, 'con una página abierta, como siempre');
  assert.strictEqual(photoGap({ pageOpen: false, lastPhotoMs: 0 }), min, 'antes de la primera foto no hay qué descansar');
  assert.strictEqual(photoGap({ pageOpen: false, lastPhotoMs: 40 }), min, 'una foto rápida no baja del mínimo');
  assert.strictEqual(photoGap({ pageOpen: false, lastPhotoMs: 1500 }), 6000, 'sin páginas descansa cuatro veces lo que tardó');
  assert.strictEqual(photoGap({ pageOpen: false, lastPhotoMs: 60000 }), QUIET_GAP_MAX_MS, 'con tope');
  for (const own of ['outside-notice-sesion-de-prueba-1.json', 'cap-notice-sesion_2.json', 'owner-wait.json', 'owner-wait.pid', 'owner-wait-woke.json', 'close-hold.json', 'designation-memo.json']) {
    assert.strictEqual(ignoredChange(own), true, own);
  }
  // lo que la foto sí lee de esa carpeta, y un nombre que no se sabe, siguen siendo novedad
  for (const news of ['tablero.json', 'tablero-sitio.json', 'signatures.json', 'suite-turn.json', 'launched.json', 'notice.json', null]) {
    assert.strictEqual(ignoredChange(news), false, String(news));
  }
});

// 🔴 mutación: mandar la foto que sólo cambia la carga en cada lectura, o no mandarla nunca.
test('T7b PhotoDue_MachineOnly_AtMostEvery30s @story-8.301 @ac-7: lo de la oficina sale ya; la carga sola, cada 30 s', () => {
  const { photoDue, MACHINE_PHOTO_MS } = require(path.join(ROOT, 'scripts', 'tools', 'office', 'server.js'));
  assert.strictEqual(MACHINE_PHOTO_MS, 30000);
  const foto = (memoria) => ({ meta: { maquina: { memoria, procesador: 10 } }, agentes: [] });
  const base = { json: 'a', lastJson: 'a', last: foto(40), everyMs: MACHINE_PHOTO_MS, lastSentAt: 1000 };
  assert.strictEqual(photoDue({ ...base, json: 'b', data: foto(40), now: 1001 }), true, 'una novedad de la oficina sale enseguida');
  // el margen es de un segundo: una lectura que tarda menos que la anterior no pierde su turno
  assert.strictEqual(photoDue({ ...base, data: foto(41), now: 1000 + 28999 }), false, 'la carga sola, antes de 29 s, no');
  assert.strictEqual(photoDue({ ...base, data: foto(41), now: 1000 + 29000 }), true, 'la carga sola, a los 29 s, sí');
  assert.strictEqual(photoDue({ ...base, data: foto(40), now: 1000 + 600000 }), false, 'una foto igual, carga incluida, nunca');
});

// 🔴 mutación: sin el reloj, o decidiendo la foto como antes, la carga no se pone al día sin novedades; sin anotar la
// hora del último envío, cada relectura sin novedad manda una foto.
test('T7c Server_MachineOnly_NeverCloserThanTheInterval @story-8.301 @ac-7: sin novedades, la carga sale sola y nunca más seguido que el intervalo', async () => {
  const m = toy();
  // la carga de prueba cambia en cada lectura: cada relectura es una foto que sólo cambia la carga
  openSync(m, { TYCON_WAIT_TIMES: 'office.machine_photo_ms=2000', TYCON_OFFICE_TEST_LOAD: 'changes' });
  const lock = readLock(m);
  // stable-data: desde cuándo pueden salir las fotos que se cuentan (antes de abrir la página, ninguna le llega), para
  // saber cuántas caben en la ventana; no es una fecha que se compare
  const inicioDeLaVentana = Date.now();
  const p = page(lock);
  await p.next();
  const desde = p.fotos.length;
  const coordination = path.join(m.sdir, 'coordination');
  fs.mkdirSync(coordination, { recursive: true });
  const board = path.join(coordination, 'tablero.json');
  fs.writeFileSync(board, JSON.stringify({ pendientes: [] }));
  await p.next(PLAZO);
  // una foto de la carga es la que, respecto de la anterior, sólo cambia la carga; una novedad (otra cosa cambió: el
  // minuto, un tablero) sale enseguida y no cuenta. El intervalo se mide como lo mide el servidor (`photoDue`): desde
  // que se mandó la foto anterior hasta que se manda esta. La llegada no sirve: depende de la carga del runner
  const sinCarga = (f) => JSON.stringify({ ...f.data, meta: { ...f.data.meta, maquina: null } });
  const fotosDeLaCarga = () => {
    const vistas = p.fotos.slice(desde);
    return vistas.slice(1).map((f, i) => ({ f, previa: vistas[i] })).filter(({ f, previa }) => sinCarga(f) === sinCarga(previa));
  };
  // la relectura escribe el tablero entero de una vez (archivo aparte y renombre): a medio escribir, el servidor lo vería
  // vacío o roto y eso sería una novedad, no una relectura
  const reescribir = () => reemplazar(board, fs.readFileSync(board));
  const mirar = async (ms, conRelecturas) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (conRelecturas) reescribir();
      await sleep(300);
    }
  };
  // relecturas sin novedad, más seguidas que el intervalo: ninguna puede mandar una foto de la carga antes de tiempo. Con
  // el intervalo en 2 s el margen es de 200 ms: entre su envío y el de la foto anterior, al menos 1800 ms
  await mirar(5000, true);
  const carga = fotosDeLaCarga();
  assert.ok(carga.every(({ f, previa }) => Number.isFinite(f.enviadaEn) && Number.isFinite(previa.enviadaEn)), 'el servidor de prueba dice cuándo mandó cada foto');
  for (const { f, previa } of carga) assert.ok(f.enviadaEn - previa.enviadaEn >= 1800, `una foto de la carga mandada a ${f.enviadaEn - previa.enviadaEn} ms de la anterior`);
  // a lo sumo una por intervalo, en la ventana que de verdad duró: la espera de la novedad y las relecturas cuentan, y con
  // la máquina cargada se estiran más allá de los 5 s (cada `sleep(300)` puede tardar un segundo), y en ese rato caben
  // más fotos sanas. Un tope fijo de 3 daba rojo sin que nada estuviera roto
  const ventana = Date.now() - inicioDeLaVentana;
  const caben = Math.floor(ventana / 1800) + 1;
  assert.ok(carga.length <= caben, `a lo sumo una por intervalo: ${carga.length} en ${ventana} ms (caben ${caben})`);
  // sin ninguna novedad ni relectura de afuera: sólo el reloj de la carga la pone al día, y lo vuelve a hacer. Se esperan
  // dos fotos más de la carga con un plazo holgado y no se cuentan en una ventana fija: en un runner lento cada lectura
  // tarda más y un tic puede perder su turno por unos milisegundos, y entonces sale en el siguiente
  const antes = carga.length;
  const hasta = Date.now() + 2 * PLAZO;
  while (fotosDeLaCarga().length - antes < 2 && Date.now() < hasta) await sleep(100);
  p.close();
  const todas = fotosDeLaCarga();
  assert.ok(todas.length - antes >= 2, `la carga se pone al día sola: ${todas.length - antes} fotos en ${2 * PLAZO} ms con el intervalo en 2 s`);
  for (const { f, previa } of todas.slice(antes)) assert.ok(f.enviadaEn - previa.enviadaEn >= 1800, `una foto del reloj mandada a ${f.enviadaEn - previa.enviadaEn} ms de la anterior`);
});

// 🔴 Falla con: el servidor mide el intervalo desde que LEYÓ la foto anterior, y la foto sale después de leer: una lectura
// lenta seguida de una rápida manda dos fotos de la carga más juntas que el intervalo.
test('A336 Server_LecturasDesparejas_LosEnviosRespetanElIntervalo: con una lectura lenta y otra rápida, dos fotos de la carga nunca salen a menos del intervalo', async () => {
  const m = toy();
  // la carga cambia en cada lectura, y una de cada dos lecturas tarda un tercio del intervalo más. Un intervalo de un
  // segundo da seis pares de fotos de la carga en la ventana (con dos segundos eran de dos a cuatro, A461)
  openSync(m, { TYCON_WAIT_TIMES: 'office.machine_photo_ms=1000,office.test_slow_read_ms=350', TYCON_OFFICE_TEST_LOAD: 'changes' });
  const lock = readLock(m);
  const pg = page(lock);
  await pg.next();
  const desde = pg.fotos.length;
  const coordination = path.join(m.sdir, 'coordination');
  fs.mkdirSync(coordination, { recursive: true });
  const board = path.join(coordination, 'tablero.json');
  fs.writeFileSync(board, JSON.stringify({ pendientes: [] }));
  const reescribir = () => reemplazar(board, fs.readFileSync(board));
  const t0 = Date.now();
  // cada 300 ms, más que la espera del servidor antes de leer (DEBOUNCE_MS, 250), que cada cambio reinicia: a 250 la lectura
  // salía sólo cuando una reescritura llegaba tarde, y con la máquina cargada se postergaba (A461, como la T7c)
  while (Date.now() - t0 < 9000) { reescribir(); await sleep(300); }
  pg.close();
  const sinCarga = (f) => JSON.stringify({ ...f.data, meta: { ...f.data.meta, maquina: null } });
  const vistas = pg.fotos.slice(desde);
  const carga = vistas.slice(1).map((f, k) => ({ f, previa: vistas[k] })).filter(({ f, previa }) => sinCarga(f) === sinCarga(previa));
  // con margen: el cambio de minuto le cuesta un par (esa foto sale por el cambio, no por la carga), y un turno que cae
  // justo debajo del intervalo saltea un período. Con el intervalo de dos segundos, cruzar el minuto dejaba dos pares, y
  // en una máquina lenta uno (A461); con el de un segundo y la reescritura cada 300 ms quedan seis, también cruzando el
  // minuto con la máquina cargada
  assert.ok(carga.length >= 3, `hubo fotos de la carga para medir: ${carga.length}`);
  assert.ok(carga.every(({ f, previa }) => Number.isFinite(f.enviadaEn) && Number.isFinite(previa.enviadaEn)), 'el servidor de prueba dice cuándo mandó cada foto');
  // el intervalo menos el décimo de margen de photoDue
  for (const { f, previa } of carga) assert.ok(f.enviadaEn - previa.enviadaEn >= 900, `dos fotos de la carga mandadas a ${f.enviadaEn - previa.enviadaEn} ms`);
});

test('T7 Events_BurstOfChanges_OneSnapshot @story-8.301 @ac-7: cinco cambios juntos dan una foto; una igual, o que sólo cambia la carga antes de 30 s, no manda nada', async () => {
  // la foto lleva la hora en minutos: si el minuto cambia en medio, la foto nueva es legítima. La prueba no espera a que
  // pase el cambio de minuto (hasta 15 s): no cuenta la foto cuyo único cambio, carga aparte, es una hora HH:MM.
  // Cualquier otra foto de más cuenta, también en el cruce: una repetida igual, o una con otra cosa cambiada
  const sinCarga = (f) => JSON.stringify({ ...f.data, meta: { ...f.data.meta, maquina: null } });
  const sinHora = (f) => sinCarga(f).replace(/\b\d\d:\d\d\b/g, 'hh:mm');
  const delMinuto = (f, previa) => sinCarga(f) !== sinCarga(previa) && sinHora(f) === sinHora(previa);
  const m = toy();
  openSync(m);
  const lock = readLock(m);
  const p = page(lock);
  // las fotos que llegaron desde la número `desde` (siempre después de la primera), sin las del cambio de minuto
  const contadasDesde = (desde) => p.fotos.slice(desde).filter((f, k) => !delMinuto(f, p.fotos[desde + k - 1])).length;
  // si sobra una foto, el mensaje dice qué cambió cada una respecto de la anterior: sin eso, la CI sólo dice «3, no 2»
  const cambios = (a, b, ruta = '') => {
    if (JSON.stringify(a) === JSON.stringify(b)) return [];
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return [`${ruta || '.'}: ${JSON.stringify(a)} → ${JSON.stringify(b)}`.slice(0, 200)];
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => cambios(a[k], b[k], `${ruta}.${k}`));
  };
  const fotosDichas = () => p.fotos.map((f, i) => (i === 0 ? '#0 la primera' : `#${i}${delMinuto(f, p.fotos[i - 1]) ? ' (del minuto, no cuenta)' : ''}: ${cambios(p.fotos[i - 1].data, f.data).slice(0, 6).join(' · ')}`)).join('\n');
  // se espera el hecho (una foto que lo muestra), con el plazo de las esperas como tope
  const llega = async (titulo, desde) => {
    const tiene = (f) => JSON.stringify(f.data).includes(JSON.stringify(titulo));
    const hasta = Date.now() + PLAZO;
    while (!p.fotos.slice(desde).some(tiene) && Date.now() < hasta) await sleep(50);
    return p.fotos.slice(desde).some(tiene);
  };
  const fila = (titulo) => JSON.stringify({ pendientes: [{ titulo, estado: 'espera' }] });
  try {
    await p.next();
    const coordination = path.join(m.sdir, 'coordination');
    fs.mkdirSync(coordination, { recursive: true });
    const board = path.join(coordination, 'tablero.json');
    // se escribe como board.js: a un temporal, que el servidor no mira, y un renombre. Escrito en el lugar, una lectura
    // que cae entre el vaciado y la escritura ve el tablero vacío y manda una foto de más
    const escribir = (texto) => reemplazar(board, texto);
    // el tablero existe antes de la ráfaga: el aviso de la carpeta nueva no cae en medio de ella
    let desde = p.fotos.length;
    escribir(fila('antes'));
    assert.ok(await llega('antes', desde), `llegó la foto del tablero nuevo:\n${fotosDichas()}`);
    // el servidor lee 250 ms (DEBOUNCE_MS) después del último aviso. Si entre dos renombres pasó eso o más, quien escribe
    // se frenó (con la máquina cargada el sistema lo saca del procesador) y una lectura en el medio es legítima: esa
    // ráfaga no estuvo junta y se repite con otras filas. Se cuenta la primera que sale junta
    const ESPERA_DEL_SERVIDOR = 250;
    let junta = null;
    const frenadas = [];
    for (let intento = 0; intento < 5 && junta === null; intento += 1) {
      desde = p.fotos.length;
      const horas = [];
      for (let i = 0; i < 5; i += 1) { escribir(fila(`ráfaga ${intento} fila ${i}`)); horas.push(Date.now()); }
      assert.ok(await llega(`ráfaga ${intento} fila 4`, desde), `llegó la foto de la ráfaga ${intento}:\n${fotosDichas()}`);
      const hueco = Math.max(...horas.slice(1).map((h, k) => h - horas[k]));
      if (hueco < ESPERA_DEL_SERVIDOR) junta = desde; else frenadas.push(hueco);
    }
    assert.ok(junta !== null, `ninguna de las cinco ráfagas salió junta: quien escribe se frenó ${frenadas.join(', ')} ms entre dos renombres`);
    await sleep(800);
    assert.strictEqual(contadasDesde(junta), 1, `una sola foto por la ráfaga junta (${frenadas.length} frenada(s) antes):\n${fotosDichas()}`);
    // la foto igual: se espera a que el servidor relea el tablero reescrito, y no tiene que mandar nada
    const leidas = (await counters(lock)).reads;
    const antesDeLaIgual = p.fotos.length;
    escribir(fs.readFileSync(board));
    const hasta = Date.now() + PLAZO;
    while ((await counters(lock)).reads <= leidas && Date.now() < hasta) await sleep(50);
    assert.ok((await counters(lock)).reads > leidas, 'el servidor releyó el tablero reescrito');
    await sleep(900);
    assert.strictEqual(contadasDesde(antesDeLaIgual), 0, `la foto igual no se manda:\n${fotosDichas()}`);
  } finally { p.close(); }
});

// el reloj de la carga de la máquina relee cada 30 s (T7c): la prueba dura menos, y mide que nada más lea
test('T8 Server_Idle_ReadsNothing: sin cambios no se lee nada ni se corre nada', async () => {
  const m = toy();
  openSync(m);
  const lock = readLock(m);
  const p = page(lock);
  await p.next();
  // en macOS el aviso de un archivo escrito antes de vigilar (el de la sesión, de toy()) puede llegar tarde: se mide
  // desde que los contadores quedan quietos un segundo
  let before = await counters(lock);
  for (let still = 0, i = 0; still < 5 && i < 25; i += 1) {
    await sleep(200);
    const now = await counters(lock);
    still = now.reads === before.reads && now.queries === before.queries ? still + 1 : 0;
    before = now;
  }
  await sleep(2500);
  const after = await counters(lock);
  assert.deepStrictEqual([after.reads, after.queries], [before.reads, before.queries]);
  assert.strictEqual(after.intervals, 0, 'ningún reloj que consulte');
  p.close();
});

test('T8b PrPhoto_RenewedOnlyWhileSomeoneLooks: la lectura de pedidos se renueva con una página abierta, y sólo si nadie lo hizo antes', async () => {
  const fake = (m) => {
    const script = path.join(m.sdir, 'fake-refresh.js');
    const photo = path.join(m.sdir, 'stuck-prs-photo.json');
    const own = path.join(m.sdir, 'own-prs.json');
    fs.writeFileSync(script, `require('fs').appendFileSync(${JSON.stringify(`${script}.log`)}, 'x\\n');
require('fs').writeFileSync(${JSON.stringify(photo)}, JSON.stringify({ at: new Date().toISOString(), lecturas: { 'org/pub': { ok: true, value: [{ number: 909, title: 'arreglo', inQueue: true }] } } }));
require('fs').writeFileSync(${JSON.stringify(own)}, JSON.stringify({ at: new Date().toISOString(), lecturas: { 'org/pub': { ok: true, value: [{ number: 909, title: 'arreglo', inQueue: true }] } } }));`);
    return { script, runs: () => { try { return fs.readFileSync(`${script}.log`, 'utf8').trim().split('\n').length; } catch { return 0; } }, photo };
  };
  // sin lectura: la primera página la pide, la foto trae el pedido y sigue cada tanto
  const m = toy();
  const f = fake(m);
  openSync(m, { TYCON_OFFICE_PR_REFRESH: f.script, TYCON_WAIT_TIMES: 'office.pr_photo_ms=500' });
  const lock = readLock(m);
  await sleep(700);
  assert.strictEqual(f.runs(), 0, 'sin páginas no se lee nada');
  const p = page(lock);
  await p.next();
  let shown = null;
  for (let i = 0; i < 40 && !shown; i += 1) {
    await sleep(100);
    const last = p.fotos[p.fotos.length - 1];
    const c = last.data && last.data.kanban ? last.data.kanban.columnas.find((x) => x.id === 'entrando') : null;
    if (c && c.tarjetas.length) shown = c.tarjetas[0];
  }
  assert.ok(shown, 'la foto nueva llega sola a la página');
  assert.strictEqual(shown.quien, 'pedido #909');
  await sleep(1300);
  const during = f.runs();
  assert.ok(during >= 2, `se renueva mientras está abierta (${during})`);
  assert.ok(during <= 5, `sin apurarse (${during})`);
  p.close();
  await sleep(300);
  const closed = f.runs();
  await sleep(1000);
  assert.strictEqual(f.runs(), closed, 'sin páginas deja de leer');
  // una lectura reciente de otra sesión no se repite
  const n = toy();
  const g = fake(n);
  fs.writeFileSync(g.photo, JSON.stringify({ at: new Date().toISOString(), lecturas: {} }));
  openSync(n, { TYCON_OFFICE_PR_REFRESH: g.script, TYCON_WAIT_TIMES: 'office.pr_photo_ms=60000' });
  const q = page(readLock(n));
  await q.next();
  await sleep(500);
  assert.strictEqual(g.runs(), 0);
  q.close();
});

test('T8c PrPhoto_NotRenewedWithKeeperAlive @T-600: con el cuidador de pedidos vivo en la máquina, la oficina no relee los pedidos', async () => {
  // 🔴 mutación: sacar `keeperAlive()` de refreshPrPhoto (la oficina relee cada 3 minutos aunque el cuidador ya lo haga)
  const m = toy();
  const script = path.join(m.sdir, 'fake-refresh.js');
  fs.writeFileSync(script, `require('fs').appendFileSync(${JSON.stringify(`${script}.log`)}, 'x\\n');`);
  const runs = () => { try { return fs.readFileSync(`${script}.log`, 'utf8').trim().split('\n').length; } catch { return 0; } };
  // el latido de un cuidador vivo: este mismo proceso, latiendo ahora
  fs.mkdirSync(path.join(m.sdir, 'pr-keeper'), { recursive: true });
  fs.writeFileSync(path.join(m.sdir, 'pr-keeper', 'keeper.json'), JSON.stringify({ pid: process.pid, interval: 540, beatAt: new Date().toISOString() }));
  // la foto que dejó su última vuelta, de ahora
  const photo = path.join(m.sdir, 'stuck-prs-photo.json');
  fs.writeFileSync(photo, JSON.stringify({ at: new Date().toISOString(), lecturas: {} }));
  openSync(m, { TYCON_OFFICE_PR_REFRESH: script, TYCON_WAIT_TIMES: 'office.pr_photo_ms=200' });
  const p = page(readLock(m));
  await p.next();
  await sleep(1000);
  assert.strictEqual(runs(), 0, 'la foto la deja el cuidador');
  // un cuidador que cuenta como vivo pero no dejó foto en 13 minutos: la oficina la renueva igual
  const vieja = (Date.now() - 13 * 60000) / 1000;
  fs.utimesSync(photo, vieja, vieja);
  assert.ok(await until(() => runs() >= 1, PLAZO), `con la foto vieja lee ella (${runs()})`);
  const conVieja = runs();
  fs.writeFileSync(photo, JSON.stringify({ at: new Date().toISOString(), lecturas: {} }));
  await sleep(600);
  assert.ok(runs() <= conVieja + 1, 'con la foto nueva del cuidador vuelve a no leer');
  // sin cuidador, la oficina vuelve a leer sola
  fs.rmSync(path.join(m.sdir, 'pr-keeper', 'keeper.json'));
  const antes = runs();
  assert.ok(await until(() => runs() > antes, PLAZO), `sin cuidador lee ella (${runs()})`);
  p.close();
});

// Un clasificador de juguete que anota cada vez que corre. Es lento a propósito: la foto no lo espera.
const fakeClassifier = (m) => {
  const script = path.join(m.home, 'topics-falso.js');
  fs.writeFileSync(script, `require('fs').appendFileSync(${JSON.stringify(`${script}.log`)}, process.argv[2] + '\\n');\nsetTimeout(() => {}, 300);\n`);
  return { script, runs: () => { try { return fs.readFileSync(`${script}.log`, 'utf8').trim().split('\n'); } catch { return []; } } };
};
// un trabajo en un repo que el arnés sigue: de lo que no se sabe de qué proyecto es no se clasifica nada
const withWork = (m) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'office-repo-'));
  spawnSync('git', ['-c', 'maintenance.auto=false', '-C', repo, 'init', '-q']);
  spawnSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://github.com/acme/repo.git']);
  fs.writeFileSync(path.join(m.sdir, 'stuck-prs-photo.json'), JSON.stringify({ at: new Date().toISOString(), lecturas: { 'acme/repo': { ok: true, value: [] } } }));
  fs.writeFileSync(path.join(m.sdir, 'adhoc', 's1.json'), JSON.stringify({ reason: 'Un trabajo por clasificar', declaredAt: new Date().toISOString(), cwd: repo }));
  fs.writeFileSync(path.join(m.sessions, 's1.json'), JSON.stringify({ pid: process.pid, sessionId: 's1', name: 'Alfa', status: 'busy', statusUpdatedAt: Date.now(), cwd: repo }));
};

test('T29 Server_ClassifiesOnlyWithAPage @story-8.184 @ac-11: sin páginas no lanza; con una, lanza de fondo; respeta el plazo', async () => {
  const m = toy();
  withWork(m);
  const f = fakeClassifier(m);
  openSync(m, { TYCON_OFFICE_TOPICS_RUN: f.script, TYCON_WAIT_TIMES: 'office.topics_ms=300' });
  await sleep(900);
  assert.deepStrictEqual(f.runs(), [], 'sin páginas no clasifica');
  const p = page(readLock(m));
  await p.next();
  for (let i = 0; i < 50 && !f.runs().length; i += 1) await sleep(100);
  assert.strictEqual(f.runs()[0], '--classify', 'con una página, lanza');
  const pending = JSON.parse(fs.readFileSync(path.join(m.sdir, 'office', 'topics-pending.json'), 'utf8'));
  assert.deepStrictEqual(pending.trabajos.map((w) => w.titulo), ['Un trabajo por clasificar']);
  assert.deepStrictEqual(Object.keys(pending.trabajos[0]).sort(), ['clave', 'titulo'], 'sólo la clave y el título');
  p.close();
  await sleep(500);
  const closed = f.runs().length;
  await sleep(800);
  assert.strictEqual(f.runs().length, closed, 'sin páginas deja de lanzar');
  // con la hora del próximo intento por delante, no lanza; y sin nada por clasificar, tampoco
  const n = toy();
  withWork(n);
  const g = fakeClassifier(n);
  fs.mkdirSync(path.join(n.sdir, 'office'), { recursive: true });
  fs.writeFileSync(path.join(n.sdir, 'office', 'topics-state.json'), JSON.stringify({ version: 1, nextAt: Date.now() + 3600000 }));
  openSync(n, { TYCON_OFFICE_TOPICS_RUN: g.script, TYCON_WAIT_TIMES: 'office.topics_ms=200' });
  const q = page(readLock(n));
  await q.next();
  await sleep(800);
  assert.deepStrictEqual(g.runs(), [], 'espera su plazo');
  q.close();
  const o = toy();
  const h = fakeClassifier(o);
  openSync(o, { TYCON_OFFICE_TOPICS_RUN: h.script, TYCON_WAIT_TIMES: 'office.topics_ms=200' });
  const r = page(readLock(o));
  await r.next();
  await sleep(800);
  assert.deepStrictEqual(h.runs(), [], 'sin títulos no hay proceso ni llamada');
  r.close();
});

test('Regresion_ElClasificadorSeCae_SeDiceYNoSeRepite @story-8.184 @ac-21: si el proceso se cae antes de dejar su plazo, no se relanza cada minuto y la página lo dice', async () => {
  const m = toy();
  withWork(m);
  const script = path.join(m.home, 'topics-roto.js');
  fs.writeFileSync(script, `require('fs').appendFileSync(${JSON.stringify(`${script}.log`)}, 'x\\n');\nprocess.exit(1);\n`);
  openSync(m, { TYCON_OFFICE_TOPICS_RUN: script, TYCON_WAIT_TIMES: 'office.topics_ms=200' });
  const p = page(readLock(m));
  await p.next();
  assert.ok(await until(() => p.fotos.some((f) => f.data.unreadable.some((u) => /los temas no se pudieron clasificar/.test(u))), PLAZO), 'llega la foto con el aviso');
  await sleep(800);
  assert.strictEqual(fs.readFileSync(`${script}.log`, 'utf8').trim().split('\n').length, 1, 'no se relanza enseguida');
  p.close();
});

test('T30 Snapshot_NeverWaitsOrLaunches @story-8.184 @ac-11: la foto fija y --json no lanzan ni dejan pendientes', () => {
  const m = toy();
  withWork(m);
  const f = fakeClassifier(m);
  const env = envOf(m.home, { TYCON_OFFICE_TOPICS_RUN: f.script });
  for (const args of [['--json'], ['--out', path.join(m.home, 'foto.html')]]) {
    const r = spawnSync('node', [OFFICE, ...args], { input: '', env, encoding: 'utf8', timeout: 20000 });
    assert.strictEqual(r.status, 0, r.stderr);
  }
  assert.deepStrictEqual(f.runs(), []);
  assert.ok(!fs.existsSync(path.join(m.sdir, 'office', 'topics-pending.json')));
});

test('Regresion_LecturaDeProyectosQueSeCae_LoDice @story-8.185 @ac-15: si la lectura de fondo sale con error, la oficina lo dice una vez', async () => {
  const m = toy();
  const script = path.join(m.home, 'proyectos-que-falla.js');
  fs.writeFileSync(script, `require('fs').appendFileSync(${JSON.stringify(`${script}.log`)}, 'x\\n');\nprocess.exit(3);\n`);
  openSync(m, { TYCON_OFFICE_PROJECTS_READ: script, TYCON_WAIT_TIMES: 'office.projects_ms=60000' });
  const p = page(readLock(m));
  await p.next();
  assert.ok(await until(() => p.fotos.some((f) => f.data && (f.data.unreadable || []).some((u) => /las historias de tus proyectos no se pudieron leer: .*3/.test(u))), PLAZO), 'llega la foto con el aviso y el código de salida');
  p.close();
});

test('T21 Server_ReadsOnlyWithAPage_Every30 @story-8.185 @ac-19: las historias de tus proyectos se leen sólo con una página, cada tanto; la foto fija y --json no las lanzan', async () => {
  // un lector de juguete: anota cada vez que corre y deja una lectura con una historia lista
  const fakeReader = (m) => {
    const script = path.join(m.home, 'proyectos-falso.js');
    const out = path.join(m.sdir, 'office', 'project-stories.json');
    fs.writeFileSync(script, `const fs = require('fs');
fs.appendFileSync(${JSON.stringify(`${script}.log`)}, process.argv[2] + '\\n');
fs.mkdirSync(${JSON.stringify(path.dirname(out))}, { recursive: true });
fs.writeFileSync(${JSON.stringify(out)}, JSON.stringify({ at: new Date().toISOString(), proyectos: [{ nombre: 'Acme', traidoAt: null, deTuCopia: true, sinLeer: 0, historias: [{ id: '9.9', archivo: 'story-9.9-x.md', titulo: 'La que espera', estado: 'ready-for-dev' }] }], sinHistorias: [] }));`);
    return { script, out, runs: () => { try { return fs.readFileSync(`${script}.log`, 'utf8').trim().split('\n'); } catch { return []; } } };
  };
  const m = toy();
  const f = fakeReader(m);
  openSync(m, { TYCON_OFFICE_PROJECTS_READ: f.script, TYCON_WAIT_TIMES: 'office.projects_ms=600' });
  const lock = readLock(m);
  await sleep(900);
  assert.deepStrictEqual(f.runs(), [], 'sin páginas no se lee nada');
  const p = page(lock);
  await p.next();
  const tarjeta = () => {
    const last = p.fotos[p.fotos.length - 1];
    const c = last && last.data && last.data.kanban ? last.data.kanban.columnas.find((x) => x.id === 'sinEmpezar') : null;
    return c ? c.tarjetas.find((t) => t.local === true) : null;
  };
  assert.ok(await until(() => tarjeta(), PLAZO), 'la lectura corre de fondo y la foto nueva trae la historia');
  assert.strictEqual(tarjeta().titulo, '9.9 · La que espera');
  assert.deepStrictEqual(f.runs()[0], '--refresh');
  await sleep(1500);
  const during = f.runs().length;
  assert.ok(during >= 2 && during <= 5, `se renueva mientras está abierta, sin apurarse (${during})`);
  p.close();
  await sleep(300);
  const closed = f.runs().length;
  await sleep(1000);
  assert.strictEqual(f.runs().length, closed, 'sin páginas deja de leer');
  // una lectura de hace menos de media hora no se repite
  const n = toy();
  const g = fakeReader(n);
  fs.mkdirSync(path.dirname(g.out), { recursive: true });
  fs.writeFileSync(g.out, JSON.stringify({ at: new Date().toISOString(), proyectos: [], sinHistorias: [] }));
  openSync(n, { TYCON_OFFICE_PROJECTS_READ: g.script });
  const q = page(readLock(n));
  await q.next();
  await sleep(600);
  assert.deepStrictEqual(g.runs(), [], 'con la lectura fresca no corre');
  q.close();
  // la foto fija y --json leen lo que hay y no lanzan nada
  const o = toy();
  const h = fakeReader(o);
  for (const args of [['--json'], ['--out', path.join(o.home, 'foto.html')]]) {
    const r = spawnSync('node', [OFFICE, ...args], { input: '', env: envOf(o.home, { TYCON_OFFICE_PROJECTS_READ: h.script }), encoding: 'utf8', timeout: 20000 });
    assert.strictEqual(r.status, 0, r.stderr);
  }
  assert.deepStrictEqual(h.runs(), []);
  assert.ok(!fs.existsSync(h.out) && !fs.existsSync(path.join(o.sdir, 'office', 'project-stories.lock')));
});

test('T9 Remote_QueriedAtMostOncePerMinute: los pedidos se preguntan una vez por minuto', async () => {
  const { cachedQuery } = require(SERVER);
  let calls = 0;
  let now = 1_000_000;
  const q = cachedQuery(async (wanted) => { calls += 1; return wanted.map(() => ({ ok: true })); }, { ttlMs: 60000, clock: () => now });
  for (let i = 0; i < 10; i += 1) { await q([{ root: '/r' }]); now += 3000; }
  assert.strictEqual(calls, 1);
  assert.strictEqual(q.readAt(), 1_000_000);
  now += 40000;
  await q([{ root: '/r' }]);
  assert.strictEqual(calls, 2, 'pasado el minuto se vuelve a preguntar');
});

test('T10 Shutdown_NoPageForTwoMinutes_Exits: sin páginas sale solo, aunque ninguna se haya abierto', async () => {
  const m = toy();
  openSync(m, { TYCON_WAIT_TIMES: 'office.idle_ms=600' });
  const lock = readLock(m);
  const p = page(lock);
  await p.next();
  p.close();
  assert.ok(await exited(lock.pid, PLAZO), 'salió');
  assert.strictEqual(readLock(m), null, 'borró su candado');
  // uno al que nunca se conecta nadie
  const n = toy();
  openSync(n, { TYCON_WAIT_TIMES: 'office.idle_ms=600' });
  const lone = readLock(n);
  assert.ok(await exited(lone.pid, PLAZO), 'el que nunca tuvo página también sale');
  assert.strictEqual(readLock(n), null);
});

test('T11 Shutdown_ReloadDoesNotKill: recargar la página no lo apaga', async () => {
  const m = toy();
  openSync(m, { TYCON_WAIT_TIMES: 'office.idle_ms=1500' });
  const lock = readLock(m);
  const p = page(lock);
  await p.next();
  p.close();
  await sleep(300);
  const q = page(lock);
  await q.next();
  await sleep(2000);
  assert.ok(alive(lock.pid), 'sigue');
  q.close();
});

test('T12 Shutdown_EightHourCap_AndSignals: el tope y las señales lo cierran; un candado ajeno queda', async () => {
  const m = toy();
  // el tope deja lugar a la primera foto, que espera la carga de la máquina (hasta 1 s la memoria y 250 ms el procesador)
  openSync(m, { TYCON_WAIT_TIMES: 'office.max_ms=2500' });
  const lock = readLock(m);
  const p = page(lock);
  await p.next();
  assert.strictEqual(typeof await Promise.race([p.closed, sleep(PLAZO).then(() => 'no')]), 'number', 'la página ve el cierre');
  assert.ok(await exited(lock.pid, PLAZO));
  assert.strictEqual(readLock(m), null);
  // SIGTERM
  const n = toy();
  openSync(n);
  const l2 = readLock(n);
  process.kill(l2.pid, 'SIGTERM');
  assert.ok(await exited(l2.pid, PLAZO));
  assertNextOpenIsFree(n, l2);
  // un candado que dice otro pid no se borra; en Windows lo cierra el tope, que sí corre el cierre
  const o = toy();
  openSync(o, WIN ? { TYCON_WAIT_TIMES: 'office.max_ms=2500' } : {});
  const l3 = readLock(o);
  fs.writeFileSync(lockOf(o), JSON.stringify({ ...l3, pid: process.pid }));
  if (!WIN) process.kill(l3.pid, 'SIGTERM');
  assert.ok(await exited(l3.pid, PLAZO));
  assert.strictEqual(readLock(o).pid, process.pid);
});

test('T12b Shutdown_PageArrivingMidShutdown_Gets1001: una página que termina de conectarse durante el apagado recibe el cierre', async () => {
  const m = toy();
  openSync(m);
  const lock = readLock(m);
  const net = require('net');
  const sock = net.connect(lock.port, '127.0.0.1');
  const got = [];
  sock.on('data', (d) => got.push(d));
  sock.on('error', () => { /* lo dice lo que llegó */ });
  const ended = new Promise((resolve) => sock.on('close', resolve));
  await new Promise((resolve) => sock.on('connect', resolve));
  sock.write(`GET /live?t=${lock.token} HTTP/1.1\r\nHost: 127.0.0.1:${lock.port}\r\nOrigin: http://127.0.0.1:${lock.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n`);
  await sleep(200);
  process.kill(lock.pid, 'SIGTERM');
  await sleep(30);
  sock.write('\r\n');
  await Promise.race([ended, sleep(4000)]);
  sock.destroy();
  const buf = Buffer.concat(got);
  // rechazada sin aceptarla también está bien; aceptada, el cierre llega con su código (0x88, largo, 1001), no con el
  // socket cortado
  if (!/^HTTP\/1\.1 101/.test(buf.toString('latin1'))) return;
  const closes = [...buf.keys()].some((i) => buf[i] === 0x88 && buf[i + 2] === 0x03 && buf[i + 3] === 0xe9);
  assert.ok(closes, 'la conexión aceptada durante el apagado se cierra con 1001');
});

test('T12c Shutdown_PhotoThreadBusy_ClosesAndExits: con una foto a medio armar, el apagado cierra la página y el proceso sale', async () => {
  const m = toy();
  const flag = path.join(m.home, 'foto-lenta');
  const preload = path.join(m.home, 'foto-lenta.js');
  // la foto que tarda bajo carga: el hilo queda en un proceso hijo síncrono, como cuando lee la configuración
  fs.writeFileSync(preload, `const wt = require('worker_threads');
if (!wt.isMainThread && wt.workerData && wt.workerData.officePhoto) wt.parentPort.on('message', () => {
  if (!require('fs').existsSync(${JSON.stringify(flag)})) return;
  require('fs').writeFileSync(${JSON.stringify(`${flag}.on`)}, '');
  require('child_process').spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, ${PLAZO * 3})']);
});\n`);
  // en Windows una señal corta el proceso sin correr su cierre: ahí lo cierra el tope, con lugar para que la foto lenta arranque
  openSync(m, { NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${JSON.stringify(preload)}`.trim(), ...(WIN ? { TYCON_WAIT_TIMES: 'office.max_ms=6000' } : {}) });
  const lock = readLock(m);
  const p = page(lock);
  await p.next();
  fs.writeFileSync(flag, '');
  marker(m, 's1', '7.1', 'La oficina viva');
  await until(() => fs.existsSync(`${flag}.on`), PLAZO);
  assert.ok(fs.existsSync(`${flag}.on`), 'la foto lenta arrancó');
  if (!WIN) process.kill(lock.pid, 'SIGTERM');
  // la foto lenta dura el triple del plazo: cerrar dentro del plazo es no haberla esperado
  assert.strictEqual(typeof await Promise.race([p.closed, sleep(PLAZO).then(() => 'no')]), 'number', 'la página ve el cierre sin esperar a la foto');
  assert.ok(await exited(lock.pid, PLAZO), 'sale sin esperar a la foto');
  assert.strictEqual(readLock(m), null);
});

test('T13 Security_BadHostOrToken_403: Host, token u Origin ajenos dan 403 sin datos', async () => {
  const m = toy();
  openSync(m);
  const lock = readLock(m);
  for (const pathname of ['/', '/live', '/modules/three', '/health']) {
    for (const [q, headers] of [[`?t=${lock.token}`, { host: 'evil.example' }], ['', {}], ['?t=errado', {}]]) {
      const r = await get(lock.port, pathname + q, headers);
      assert.strictEqual(r.status, 403, `${pathname}${q} ${JSON.stringify(headers)}`);
      assert.ok(!r.body.includes('agents'), 'sin datos');
    }
  }
  for (const opts of [{ origin: 'http://evil.example' }, { origin: null }, { host: 'evil.example' }, { token: null }]) {
    const p = page(lock, opts);
    assert.strictEqual(await Promise.race([p.rejected, sleep(3000).then(() => 'abrió')]), 403, JSON.stringify(opts));
  }
});

test('T14 Watch_MissingFolder_AndWatchError: una carpeta que aparece después se vigila; un error se dice', async () => {
  const m = toy({ withAdhoc: false });
  openSync(m, { TYCON_OFFICE_WATCH_FAIL: 'doing' });
  const lock = readLock(m);
  const p = page(lock);
  const first = await p.next();
  assert.ok(first.data.unreadable.some((u) => /no se vigila .*doing/.test(u)), first.data.unreadable.join(' | '));
  fs.mkdirSync(path.join(m.sdir, 'adhoc'));
  fs.writeFileSync(path.join(m.sdir, 'adhoc', 's1.json'), JSON.stringify({ reason: 'arreglo de la oficina', declaredAt: new Date().toISOString() }));
  // se espera el hecho: la carpeta nueva puede dar una foto antes de que la sesión tenga su trabajo
  const conElTrabajo = (f) => f.data.agents.some((a) => /arreglo de la oficina/.test(a.titulo || ''));
  assert.ok(await until(() => p.fotos.some(conElTrabajo), PLAZO), JSON.stringify(p.fotos[p.fotos.length - 1].data.agents));
  assert.strictEqual((await counters(lock)).intervals, 0, 'sin consultas periódicas');
  p.close();
});

// Un archivo vigilado que se reemplaza por renombre (la escritura atómica de gates.log) deja al vigilante sobre el archivo
// viejo, sin error: la oficina lo vuelve a vigilar, y los cambios siguientes llegan.
test('Watch_ReplacedByRename_KeepsWatching @DEF-2.81-B-vigilancia-muda', async () => {
  const { watchAll } = require(SERVER);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-rewatch-'));
  const file = path.join(dir, 'gates.log');
  const sub = path.join(dir, 'doing');
  fs.writeFileSync(file, 'a\n');
  fs.mkdirSync(sub);
  let n = 0;
  const notes = [];
  const stop = watchAll([file, sub], () => { n += 1; }, notes);
  const llega = async () => { await until(() => n > 0, PLAZO); return n; };
  try {
    await sleep(150);
    reemplazar(file, 'b\n');
    assert.ok(await llega() > 0, 'el reemplazo mismo se ve');
    await sleep(300);
    n = 0;
    fs.appendFileSync(file, 'c\n');
    assert.ok(await llega() > 0, 'un cambio después del reemplazo sigue llegando');
    // la carpeta borrada y vuelta a crear: lo de adentro sigue llegando
    fs.rmSync(sub, { recursive: true });
    await sleep(300);
    fs.mkdirSync(sub);
    await sleep(300);
    n = 0;
    fs.writeFileSync(path.join(sub, 's1.json'), '{}');
    assert.ok(await llega() > 0, 'la carpeta vuelta a crear se vigila');
    assert.deepStrictEqual(notes, []);
  } finally {
    stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The system's folder notices, replaced by ones the test sends by hand: `fire` delivers one, and none arrives alone.
function manualNotices() {
  const real = fs.watch;
  const listeners = new Map();
  fs.watch = (target, options, listener) => {
    const w = new (require('events').EventEmitter)();
    listeners.set(target, typeof options === 'function' ? options : listener);
    w.close = () => { listeners.delete(target); };
    return w;
  };
  return { fire: (target, event, name) => listeners.get(target)(event, name), restore: () => { fs.watch = real; } };
}
function probeLab() {
  const { watchAll } = require(SERVER);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-probe-'));
  const sub = path.join(dir, 'doing');
  fs.mkdirSync(sub);
  const lab = { dir, sub, n: 0, stats: {}, notices: manualNotices() };
  lab.start = (probeMs, dirs = [sub]) => { lab.stop = watchAll(dirs, () => { lab.n += 1; }, [], { probeMs, stats: lab.stats }); };
  lab.end = () => { if (lab.stop) lab.stop(); lab.notices.restore(); fs.rmSync(dir, { recursive: true, force: true }); };
  return lab;
}

// 🔴 Falla con: la oficina sin enterarse de un cambio hasta el aviso del sistema, que con la máquina cargada tarda 18 s o
//    no llega (T-1461).
test('Watch_NoticeNeverArrives_ProbeServesIt @T-1461: sin el aviso del sistema, el repaso ve el cambio y lo sirve una vez', async () => {
  const lab = probeLab();
  try {
    lab.start(40);
    fs.writeFileSync(path.join(lab.sub, 's1.json'), '{}');
    assert.ok(await until(() => lab.n > 0, PLAZO), 'el cambio llega por el repaso');
    await sleep(250);
    assert.strictEqual(lab.n, 1, 'un cambio, un aviso: los repasos que siguen no ven nada nuevo');
    assert.strictEqual(lab.stats.rescues, 1);
    // el aviso atrasado de ese mismo cambio no dispara otra lectura; el de un cambio nuevo, sí
    lab.notices.fire(lab.sub, 'change', 's1.json');
    assert.strictEqual(lab.n, 1, 'el aviso atrasado de lo ya servido no es novedad');
    fs.writeFileSync(path.join(lab.sub, 's2.json'), '{}');
    lab.notices.fire(lab.sub, 'rename', 's2.json');
    assert.strictEqual(lab.n, 2, 'el aviso de un cambio nuevo llega');
  } finally { lab.end(); }
});

test('Watch_NoticeArrives_ProbeStaysQuiet @T-1461: con el aviso llegado, el repaso no dispara una segunda lectura', async () => {
  const lab = probeLab();
  // En Windows el reloj de Node puede ir unos milisegundos atrás de la hora que el disco le pone al archivo: un aviso en
  // ese instante parece anterior al cambio. Se avisa cuando el reloj pasó esa hora, sin soltar el hilo: el repaso no
  // puede correr entre la escritura y el aviso.
  const clocks = [];
  const writeAndNotify = (name) => {
    const file = path.join(lab.sub, name);
    fs.writeFileSync(file, '{}');
    const { ctimeMs, mtimeMs } = fs.lstatSync(file);
    const stamp = Math.max(ctimeMs, mtimeMs);
    const ahead = stamp - Date.now();
    const limit = performance.now() + 1000;
    while (Date.now() < stamp && performance.now() < limit) { /* espera al reloj */ }
    clocks.push(`${name}: la hora del archivo menos el reloj era ${ahead.toFixed(1)} ms al escribirlo y ${(stamp - Date.now()).toFixed(1)} ms al avisar`);
    lab.notices.fire(lab.sub, 'rename', name);
  };
  const counted = (n) => {
    assert.strictEqual(lab.n, n, `${lab.n} lectura(s) y no ${n}; ${clocks.join('; ')}`);
    assert.strictEqual(lab.stats.rescues || 0, 0, `el repaso hizo una lectura de más; ${clocks.join('; ')}`);
  };
  try {
    lab.start(40);
    writeAndNotify('s1.json');
    await until(() => lab.stats.probes >= 4, PLAZO);
    counted(1);
    // lo que board.js escribe para sí mismo tampoco es novedad para el repaso, ni solo ni pegado a un cambio con aviso:
    // el candado del tablero mueve la fecha de la carpeta después del aviso
    writeAndNotify('s2.json');
    await sleep(15);
    fs.mkdirSync(path.join(lab.sub, 'tablero.lock'));
    fs.rmdirSync(path.join(lab.sub, 'tablero.lock'));
    const seen = lab.stats.probes;
    await until(() => lab.stats.probes >= seen + 3, PLAZO);
    counted(2);
    // un nombre que se borra sin aviso sí lo ve el repaso
    fs.rmSync(path.join(lab.sub, 's2.json'));
    assert.ok(await until(() => lab.n === 3, PLAZO), 'el borrado sin aviso llega por el repaso');
  } finally { lab.end(); }
});

test('Watch_FolderAppearsUnnoticed_ProbeWatchesIt @T-1461: la carpeta que se esperaba y apareció sin aviso se sirve y se vigila', async () => {
  const lab = probeLab();
  const late = path.join(lab.dir, 'adhoc');
  try {
    lab.start(40, [late]);
    fs.mkdirSync(late);
    assert.ok(await until(() => lab.n > 0, PLAZO), 'la carpeta nueva llega por el repaso');
    fs.writeFileSync(path.join(late, 's1.json'), '{}');
    lab.notices.fire(late, 'rename', 's1.json');
    assert.strictEqual(lab.n, 2, 'ya se la vigila: su aviso llega');
  } finally { lab.end(); }
});

test('Watch_ProbeOff_OnlyNotices @T-1461: con el repaso apagado, sólo llega lo que avisa el sistema', async () => {
  const lab = probeLab();
  try {
    lab.start(0);
    fs.writeFileSync(path.join(lab.sub, 's1.json'), '{}');
    await sleep(300);
    assert.strictEqual(lab.n, 0);
    assert.strictEqual(lab.stats.probes, undefined);
  } finally { lab.end(); }
});

// server.log junta los arranques: si el proceso nuevo muere sin escribir, la apertura cita su código de salida, no la
// última línea de un arranque anterior.
test('Open_DiesWithoutWriting_DoesNotCiteAnOldStart @DEF-2.81-B-vigilancia-muda', { skip: WIN }, () => {
  const m = toy();
  const dir = path.join(m.sdir, 'office');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dir, 'server.log'), 'no arrancó: el motivo de un arranque anterior\n');
  const muere = path.join(m.home, 'muere.js');
  fs.writeFileSync(muere, "if (/server\\.js$/.test(process.argv[1] || '')) process.exit(7);\n");
  const r = openSync(m, { NODE_OPTIONS: `--require ${muere}` });
  assert.strictEqual(r.status, 1, r.stderr);
  assert.doesNotMatch(r.stderr, /arranque anterior/, 'no cita una línea vieja');
  assert.match(r.stderr, /código 7/, r.stderr);
});

test('T15 Open_PortOrLockFails_Exits1: sin poder escribir el candado sale 1 y no deja proceso', { skip: WIN || process.getuid() === 0 }, () => {
  const m = toy();
  const dir = path.join(m.sdir, 'office');
  fs.mkdirSync(dir, { recursive: true });
  fs.chmodSync(dir, 0o500);
  try {
    const r = openSync(m);
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /office\.js: .+/);
    assert.strictEqual(r.stderr.trim().split('\n').length, 1, 'el motivo en una línea');
    assert.strictEqual(readLock(m), null);
  } finally { fs.chmodSync(dir, 0o700); }
});

test('T16 Static_JsonAndOut_StartNoProcess: --json y --out siguen igual, sin proceso', () => {
  const m = toy();
  const json = spawnSync('node', [OFFICE, '--json'], { input: '', env: envOf(m.home), encoding: 'utf8' });
  assert.strictEqual(json.status, 0, json.stderr);
  assert.deepStrictEqual(JSON.parse(json.stdout).agents.map((a) => a.nombre), ['Alfa']);
  const out = path.join(m.home, 'oficina.html');
  const html = spawnSync('node', [OFFICE, '--out', out], { input: '', env: envOf(m.home), encoding: 'utf8' });
  assert.strictEqual(html.status, 0, html.stderr);
  assert.match(fs.readFileSync(out, 'utf8'), /<title>Oficina del arnés<\/title>/);
  assert.strictEqual(readLock(m), null, 'ningún candado');
});

test('T54 BackChannel_Closed_1008: la página no puede mandarle nada al proceso', async () => {
  const m = toy();
  openSync(m);
  const lock = readLock(m);
  const other = page(lock);
  await other.next();
  for (const [payload, code] of [['hola', 1008], [Buffer.from([1, 2, 3]), 1008], ['x'.repeat(2048), 1009]]) {
    const p = page(lock);
    await p.next();
    p.send(payload);
    assert.strictEqual(await Promise.race([p.closed, sleep(3000).then(() => 'abierta')]), code);
  }
  const foto = await other.next(3000);
  assert.ok(foto.data.unreadable.some((u) => /canal de vuelta está cerrado/.test(u)), foto.data.unreadable.join(' | '));
  assert.strictEqual(other.readyState, 1, 'la otra página sigue conectada');
  other.close();
});

test('T55 VendoredWs_PinnedAndOffline: ws copiada tal cual, en la versión fijada, cargada sin red ni node_modules', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(VENDOR_WS, 'package.json'), 'utf8'));
  // la versión fijada: 8.23.4 corrige CVE-2026-162250 a 162253 (T-2876)
  assert.strictEqual(pkg.version, '8.23.4');
  assert.strictEqual(pkg.license, 'MIT');
  assert.match(fs.readFileSync(path.join(VENDOR_WS, 'LICENSE'), 'utf8'), /Permission is hereby granted, free of charge/);
  const stamp = JSON.parse(fs.readFileSync(path.join(VENDOR_WS, 'VERSION.json'), 'utf8'));
  assert.strictEqual(stamp.version, '8.23.4');
  assert.match(stamp.integrity, /^sha512-/);
  for (const [rel, sha] of Object.entries(stamp.files)) {
    const got = crypto.createHash('sha256').update(fs.readFileSync(path.join(VENDOR_WS, rel))).digest('hex');
    assert.strictEqual(got, sha, `${rel} igual al publicado`);
  }
  // el proceso la carga de la copia: sin red, sin node_modules
  const r = spawnSync('node', ['-e', `const p=require.resolve(${JSON.stringify(SERVER)});require(p);const k=Object.keys(require.cache).filter(f=>/[\\\\/]ws[\\\\/]/.test(f));process.stdout.write(JSON.stringify(k))`], { encoding: 'utf8', env: { ...process.env, NODE_PATH: '', HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9' } });
  assert.strictEqual(r.status, 0, r.stderr);
  const loaded = JSON.parse(r.stdout);
  assert.ok(loaded.length > 0 && loaded.every((f) => f.startsWith(VENDOR_WS)), loaded.join(', '));
  assert.ok(!loaded.some((f) => f.includes('node_modules')));
});

// A preload that makes the first photo of server.js slow: it reads for real, writes `flag`, then waits `ms`, or until
// the test writes `release` (the photo cannot end earlier: whoever waits for it waits for the test).
function slowFirstPhoto(ms) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-slow-'));
  const flag = path.join(dir, 'leyo');
  const release = path.join(dir, 'soltar');
  const file = path.join(dir, 'slow.js');
  fs.writeFileSync(file, `if (!require('worker_threads').isMainThread) {
  const Module = require('module'); const orig = Module.prototype.require; let done = false;
  Module.prototype.require = function (id) {
    const m = orig.apply(this, arguments);
    if (!done && /tools[\\\\/]office\\.js$/.test(id)) {
      done = true; const c = m.collect; let first = true;
      m.collect = async (...a) => {
        const d = await c(...a);
        if (first) {
          first = false; require('fs').writeFileSync(${JSON.stringify(flag)}, 'x');
          const end = Date.now() + ${ms};
          while (Date.now() < end && !require('fs').existsSync(${JSON.stringify(release)})) await new Promise((r) => setTimeout(r, 25));
        }
        return d;
      };
    }
    return m;
  };
}\n`);
  return { NODE_OPTIONS: `--require ${file}`, flag, release: () => fs.writeFileSync(release, 'x') };
}
const until = async (cond, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (cond()) return true; await sleep(50); } return cond(); };
const watchedOf = (m) => require(SERVER).watchedDirs(m.home, m.sdir);

test('T59 FirstPhoto_ChangeDuringIt_NotLost: un cambio mientras se arma la primera foto llega a la página', async () => {
  const m = toy();
  const slow = slowFirstPhoto(2500);
  const opening = openAsync(m, { NODE_OPTIONS: slow.NODE_OPTIONS });
  assert.ok(await until(() => fs.existsSync(slow.flag), 10000), 'la primera foto empezó a leer');
  // la primera foto ya leyó las carpetas: esta sesión nueva no está en ella
  fs.writeFileSync(path.join(m.sessions, 's2.json'), JSON.stringify({ pid: process.pid, sessionId: 's2', name: 'Nueva', status: 'busy', statusUpdatedAt: Date.now() }));
  const r = await opening;
  assert.strictEqual(r.status, 0, r.stderr);
  const p = page(readLock(m));
  assert.ok(await until(() => p.fotos.some((f) => JSON.stringify(f.data).includes('Nueva')), PLAZO), 'la sesión nueva llega sin otro cambio');
  p.close();
});

test('T60 FirstPhoto_Slow_OpenStillAnswers: una primera foto lenta no hace fallar --open ni mata al proceso', async () => {
  const m = toy();
  const slow = slowFirstPhoto(12000);
  const t0 = Date.now();
  const r = openSync(m, { NODE_OPTIONS: slow.NODE_OPTIONS });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(Date.now() - t0 < 10000, 'el proceso contesta antes de tener la foto');
  const lock = readLock(m);
  assert.ok(lock && alive(lock.pid), 'el proceso sigue vivo');
  const p = page(lock);
  // la foto sigue trabada hasta acá (12 s si nadie la suelta): --open ya contestó sin ella; soltarla ahora no espera sus 12 s
  slow.release();
  const first = await p.next(16000);
  assert.strictEqual(first.type, 'foto');
  p.close();
});

// A preload that makes every photo after the first one fail.
function failingRecompute() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-fail-'));
  const file = path.join(dir, 'fail.js');
  fs.writeFileSync(file, `if (!require('worker_threads').isMainThread) {
  const Module = require('module'); const orig = Module.prototype.require; let done = false;
  Module.prototype.require = function (id) {
    const m = orig.apply(this, arguments);
    if (!done && /tools[\\\\/]office\\.js$/.test(id)) {
      done = true; const c = m.collect; let calls = 0;
      m.collect = async (...a) => { calls += 1; if (calls > 1) throw new Error('lectura rota de prueba'); return c(...a); };
    }
    return m;
  };
}\n`);
  return { NODE_OPTIONS: `--require ${file}` };
}

// A raw TCP client that asks for the WebSocket without a token and resets the connection right away.
function resetUpgrade(port) {
  return new Promise((resolve) => {
    const s = require('net').connect(port, '127.0.0.1', () => {
      s.write(`GET /live HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}\r\n\r\n`);
      setImmediate(() => { s.resetAndDestroy(); resolve(); });
    });
    s.on('error', () => resolve());
  });
}

test('T62 Upgrade_RejectedAndReset_ProcessLives: un pedido rechazado que corta de golpe no tira el proceso', async () => {
  const m = toy();
  openSync(m);
  const lock = readLock(m);
  const p = page(lock);
  await p.next();
  for (let i = 0; i < 20; i += 1) await resetUpgrade(lock.port);
  await sleep(300);
  assert.ok(alive(lock.pid), 'el proceso sigue vivo');
  assert.strictEqual((await get(lock.port, `/health?t=${lock.token}`)).status, 200);
  assert.strictEqual(p.readyState, 1, 'la página conectada sigue');
  p.close();
});

test('T63 Modules_BadPercent_404: una ruta con un % roto contesta 404 sin tirar el proceso', async () => {
  const m = toy();
  openSync(m);
  const lock = readLock(m);
  assert.strictEqual((await get(lock.port, `/modules/%E0%A4%A?t=${lock.token}`)).status, 404);
  // los nombres que todo objeto hereda no son módulos
  for (const k of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.strictEqual((await get(lock.port, `/modules/${k}?t=${lock.token}`)).status, 404, k);
  }
  assert.ok(alive(lock.pid));
  assert.strictEqual((await get(lock.port, `/health?t=${lock.token}`)).status, 200);
});

test('T64 Recompute_Fails_PageTold: si una foto nueva no se puede armar, la página lo sabe una vez', async () => {
  const m = toy();
  openSync(m, failingRecompute());
  const p = page(readLock(m));
  await p.next();
  for (let i = 0; i < 3; i += 1) { fs.writeFileSync(path.join(m.sdir, 'doing', `n${i}.json`), '{}'); await sleep(500); }
  assert.ok(await until(() => p.fotos.some((f) => f.data.unreadable.some((u) => /no se pudo recalcular/.test(u))), PLAZO), 'llega la foto con el aviso');
  const last = p.fotos[p.fotos.length - 1].data.unreadable.filter((u) => /no se pudo recalcular/.test(u));
  assert.strictEqual(last.length, 1, 'el aviso no se repite');
  p.close();
});

// A preload that holds the photo's thread without letting go, as git does, and writes `flag` when it starts holding it.
function blockingPhoto(ms) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-block-'));
  const flag = path.join(dir, 'trabado');
  const file = path.join(dir, 'block.js');
  fs.writeFileSync(file, `if (!require('worker_threads').isMainThread) {
  const Module = require('module'); const orig = Module.prototype.require; let done = false;
  Module.prototype.require = function (id) {
    const m = orig.apply(this, arguments);
    if (!done && /tools[\\\\/]office\\.js$/.test(id)) {
      done = true; const c = m.collect;
      m.collect = async (...a) => { const d = await c(...a); require('fs').writeFileSync(${JSON.stringify(flag)}, 'x'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms}); return d; };
    }
    return m;
  };
}\n`);
  return { NODE_OPTIONS: `--require ${file}`, flag };
}

// A preload that makes the second photo of each thread kill that thread.
function dyingThread() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-die-'));
  const file = path.join(dir, 'die.js');
  fs.writeFileSync(file, `if (!require('worker_threads').isMainThread) {
  const Module = require('module'); const orig = Module.prototype.require; let done = false;
  Module.prototype.require = function (id) {
    const m = orig.apply(this, arguments);
    if (!done && /tools[\\\\/]office\\.js$/.test(id)) {
      done = true; const c = m.collect; let calls = 0;
      m.collect = async (...a) => { calls += 1; if (calls === 2) process.exit(1); return c(...a); };
    }
    return m;
  };
}\n`);
  return { NODE_OPTIONS: `--require ${file}` };
}

test('T65 Photo_HoldsItsThread_ProcessAnswers: mientras se arma la foto, el proceso contesta enseguida', async () => {
  const m = toy();
  const held = blockingPhoto(4000);
  const opening = openAsync(m, { NODE_OPTIONS: held.NODE_OPTIONS });
  assert.ok(await until(() => fs.existsSync(held.flag) && readLock(m), 10000), 'la foto está trabada');
  const lock = readLock(m);
  const t0 = Date.now();
  const health = await get(lock.port, `/health?t=${lock.token}`);
  assert.strictEqual(health.status, 200);
  assert.ok(Date.now() - t0 < 1500, `contestó en ${Date.now() - t0} ms`);
  await opening;
});

test('T66 Photo_ThreadDies_PageToldAndNextPhotoWorks: si el hilo de la foto se cae, la página lo sabe y la próxima foto sale', async () => {
  const m = toy();
  openSync(m, dyingThread());
  const p = page(readLock(m));
  await p.next();
  fs.writeFileSync(path.join(m.sdir, 'doing', 'n0.json'), '{}');
  assert.ok(await until(() => p.fotos.some((f) => f.data.unreadable.some((u) => /no se pudo recalcular: el hilo de la foto se cerró/.test(u))), PLAZO), 'llega el aviso');
  fs.writeFileSync(path.join(m.sessions, 's2.json'), JSON.stringify({ pid: process.pid, sessionId: 's2', name: 'Nueva', status: 'busy', statusUpdatedAt: Date.now() }));
  assert.ok(await until(() => { const d = p.fotos[p.fotos.length - 1].data; return JSON.stringify(d).includes('Nueva') && !d.unreadable.some((u) => /no se pudo recalcular/.test(u)); }, PLAZO), 'otro hilo armó la foto, y el aviso se fue');
  p.close();
});

// What a closed session left: a folder with one file not saved.
function leftBehind(m) {
  const repo = path.join(m.home, 'trabajo');
  fs.mkdirSync(repo);
  const git = (...a) => spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' });
  spawnSync('git', ['init', '-q', repo]);
  git('symbolic-ref', 'HEAD', 'refs/heads/trabajo');
  git('commit', '-q', '--allow-empty', '-m', 'uno');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  fs.writeFileSync(path.join(repo, 'a.js'), 'x');
  fs.mkdirSync(path.join(m.sdir, 'adhoc'), { recursive: true });
  fs.writeFileSync(path.join(m.sdir, 'adhoc', 'cerrada-1.json'), JSON.stringify({ reason: 'lo dejado', files: [path.join(repo, 'a.js')], declaredAt: new Date().toISOString(), lastTouch: new Date().toISOString() }));
  return repo;
}
const halfOf = (f) => JSON.stringify(f.data.kanban.medioCamino);
const lastFoto = (p) => p.fotos[p.fotos.length - 1];

test('T67 Halfway_EveryWhile_PageOpen: con la página abierta se revisa cada tanto, aunque nada avise', async () => {
  const m = toy();
  const repo = leftBehind(m);
  openSync(m, { TYCON_WAIT_TIMES: 'office.halfway_ms=1500' });
  const p = page(readLock(m));
  const first = await p.next();
  assert.strictEqual(first.data.kanban.medioCamino.length, 1);
  assert.match(first.data.kanban.medioCaminoLeido, /^Leído a las \d\d:\d\d$/);
  fs.writeFileSync(path.join(repo, 'b.js'), 'x');
  assert.ok(await until(() => halfOf(lastFoto(p)) !== halfOf(first), 8000), 'la revisión ve el archivo nuevo');
  p.close();
});

test('T68 Halfway_OtherChange_NotRead: otro cambio arma la foto sin volver a leer A medio camino', async () => {
  const m = toy();
  const repo = leftBehind(m);
  openSync(m);
  const lock = readLock(m);
  const p = page(lock);
  const first = await p.next();
  const before = (await counters(lock)).reads;
  fs.writeFileSync(path.join(repo, 'b.js'), 'x');
  fs.writeFileSync(path.join(m.sessions, 's2.json'), JSON.stringify({ pid: process.pid, sessionId: 's2', name: 'Nueva', status: 'busy', statusUpdatedAt: Date.now() }));
  assert.ok(await until(() => JSON.stringify(lastFoto(p).data).includes('Nueva'), PLAZO), 'la sesión nueva llegó en vivo');
  assert.ok((await counters(lock)).reads > before);
  assert.strictEqual(halfOf(lastFoto(p)), halfOf(first), 'A medio camino espera su revisión');
  p.close();
});

test('T69 Halfway_PageOpened_Read: al abrir la oficina otra vez se revisa', async () => {
  const m = toy();
  const repo = leftBehind(m);
  openSync(m, { TYCON_WAIT_TIMES: 'office.halfway_fresh_ms=200' });
  const lock = readLock(m);
  const p = page(lock);
  const first = await p.next();
  p.close();
  fs.writeFileSync(path.join(repo, 'b.js'), 'x');
  await sleep(600);
  const again = page(lock);
  await again.next();
  assert.ok(await until(() => halfOf(lastFoto(again)) !== halfOf(first), PLAZO), 'la página nueva ve el archivo nuevo');
  again.close();
});

test('T61 Signatures_Change_PushesPhoto: una firma pedida o resuelta llega sola a la página', async () => {
  const m = toy();
  assert.ok(watchedOf(m).includes(path.join(m.sdir, 'coordination')), 'vigila las firmas');
  assert.ok(watchedOf(m).includes(path.join(m.sdir, 'gates.log')), 'vigila quién coordina');
  openSync(m);
  const p = page(readLock(m));
  await p.next();
  fs.mkdirSync(path.join(m.sdir, 'coordination'), { recursive: true });
  fs.writeFileSync(path.join(m.sdir, 'coordination', 'signatures.json'), JSON.stringify([{ title: 'firma de prueba', sid: 's1', at: Date.now() }]));
  assert.ok(await until(() => p.fotos.length >= 2, PLAZO), 'llega una foto nueva sin tocar otra carpeta');
  p.close();
});

// Una conversación de juguete para una sesión de la máquina de juguete.
function toyTranscript(m, sid, lines) {
  const dir = path.join(claudeDir(m.home), 'projects', 'toy');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${sid}.jsonl`);
  fs.appendFileSync(file, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  return file;
}
const peerLine = (name, body, id) => ({ type: 'user', isMeta: true, timestamp: new Date().toISOString(), origin: { kind: 'peer', name, body, msg_id: id }, message: { role: 'user', content: 'x' } });

test('T30 Envelope_InPhoto_NoText; Conversation_OnlyWithToken: el sobre dice quién y no qué; el texto se pide con el token, por un nombre de la oficina', async () => {
  const m = toy();
  fs.writeFileSync(path.join(m.sessions, 's2.json'), JSON.stringify({ pid: process.pid, sessionId: 's2', name: 'Beta', status: 'busy', statusUpdatedAt: Date.now() }));
  toyTranscript(m, 's1', [{ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'Empiezo.' }] } }]);
  const r = openSync(m);
  assert.strictEqual(r.status, 0, r.stderr);
  const lock = readLock(m);
  const ws = page(lock);
  await ws.opened;
  await ws.next(8000);
  toyTranscript(m, 's1', [peerLine('Beta', 'el secreto del mensaje', 'id-1')]);
  // la foto se renueva cuando cambia algo que la oficina vigila
  fs.writeFileSync(path.join(m.sessions, 's2.json'), JSON.stringify({ pid: process.pid, sessionId: 's2', name: 'Beta', status: 'idle', statusUpdatedAt: Date.now() }));
  const conSobre = () => ws.fotos.map((f) => f.data).find((d) => d && (d.sobres || []).length);
  await until(() => conSobre(), PLAZO);
  const foto = conSobre();
  assert.ok(foto, 'llegó una foto con el sobre');
  assert.deepStrictEqual(foto.sobres.map((s) => [s.id, s.de, s.a]), [['id-1', 'Beta', 'Alfa']]);
  assert.ok(!JSON.stringify(ws.fotos).includes('el secreto del mensaje'), 'el texto nunca viaja en la foto');
  // sin token no se lee; un nombre que no está en la oficina, tampoco; una ruta no es un nombre
  assert.strictEqual((await get(lock.port, '/conversacion?s=Alfa')).status, 403);
  assert.strictEqual((await get(lock.port, `/conversacion?t=${lock.token}&s=${encodeURIComponent('../../etc/passwd')}`)).status, 404);
  const said = await get(lock.port, `/conversacion?t=${lock.token}&s=Alfa`);
  assert.strictEqual(said.status, 200);
  const conv = JSON.parse(said.body);
  assert.strictEqual(conv.sinCoordinadora, true, 'sin coordinadora designada, no hay con quién cruzar');
  assert.deepStrictEqual(conv.conVos, [], 'lo de la persona se lee igual (8.183), y acá no hay nada suyo');
  assert.ok(!JSON.stringify(conv).includes('el secreto del mensaje'), 'el mensaje de otra sesión no está en lo de la persona');
  ws.close();
});

// ── Hablarle a una sesión desde la oficina ─────────────────────────────────────────────────────────────────────────

const om = require(path.join(ROOT, 'scripts', 'lib', 'office-messages.js'));
const { officeMessages } = require(path.join(ROOT, 'scripts', 'tools', 'office', 'messages.js'));

// un vigilante «vivo» para la sesión: el candado con el pid de esta prueba
function watcherAlive(m, sid) {
  fs.mkdirSync(om.paths(m.sdir).watchers, { recursive: true });
  fs.writeFileSync(om.paths(m.sdir).watcher(sid), JSON.stringify({ pid: process.pid, started: om.processStart(process.pid) }));
}
// lo que manda la ventana: el token, el Host y el Origin de la oficina, Sec-Fetch-Site y el tipo; `drop` saca uno
function post(port, token, body, { drop = null, headers = {}, method = 'POST' } = {}) {
  const base = { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
  if (drop) delete base[drop];
  const pathName = drop === 'token' ? '/mensaje' : `/mensaje?t=${token}`;
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathName, method, headers: { ...base, ...headers } }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch { /* sin cuerpo */ } resolve({ status: res.statusCode, json, headers: res.headers }); });
    });
    req.on('error', reject);
    req.end(body == null ? undefined : JSON.stringify(body));
  });
}
const inboxOf = (m, sid = 's1') => { try { return fs.readdirSync(om.paths(m.sdir).inbox(sid)).filter((f) => f.endsWith('.json')); } catch { return []; } };
const logOf = (m) => om.readLog(m.sdir).rows;

// la oficina de verdad, con Alfa (s1) en la foto y su conversación
async function messagingOffice(more = {}) {
  const m = toy();
  toyTranscript(m, 's1', [{ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'Empiezo.' }] } }]);
  const r = openSync(m, more);
  assert.strictEqual(r.status, 0, r.stderr);
  const lock = readLock(m);
  const ws = page(lock);
  await ws.opened;
  await ws.next(8000);
  return { m, lock, ws };
}

// la ruta montada en un servidor de la prueba, con los relojes cortos: los plazos se miden sin esperar minutos
async function mountedRoute(m, recipients, env = {}) {
  const saved = {};
  for (const [k, v] of Object.entries({ ...env, TYCON_WAIT_TIMES: ['office.message_poll_ms=50', env.TYCON_WAIT_TIMES].filter(Boolean).join(',') })) { saved[k] = process.env[k]; process.env[k] = v; }
  const said = [];
  const envelopes = { files: new Map(), recipients: new Map(Object.entries(recipients)) };
  let port = 0;
  const route = officeMessages({ sdir: m.sdir, envelopes, okOrigin: (o) => o === `http://127.0.0.1:${port}`, notify: (x) => said.push(x) });
  const srv = http.createServer((req, res) => route.onPost(req, res));
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  port = srv.address().port;
  const close = () => { route.stop(); srv.close(); for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  return { port, said, envelopes, route, close, send: (body, o) => post(port, 'x', body, o) };
}

test('T1 Mensaje_PedidoCompleto_LoGuardaEnElBuzon @story-8.183 @ac-2 @ac-19: 200 y el mensaje en el buzón, 0600 en una carpeta 0700', async () => {
  const { m, lock, ws } = await messagingOffice();
  watcherAlive(m, 's1');
  const r = await post(lock.port, lock.token, { s: 'Alfa', texto: 'revisá el pedido 12' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.json));
  assert.strictEqual(r.json.estado, 'mandado');
  assert.match(r.json.id, /^[0-9a-f]{32}$/);
  const files = inboxOf(m);
  assert.deepStrictEqual(files, [`${r.json.id}.json`]);
  if (!WIN) {
    assert.strictEqual(fs.statSync(path.join(om.paths(m.sdir).inbox('s1'), files[0])).mode & 0o777, 0o600);
    assert.strictEqual(fs.statSync(om.paths(m.sdir).inbox('s1')).mode & 0o777, 0o700);
    assert.strictEqual(fs.statSync(om.paths(m.sdir).dir).mode & 0o777, 0o700);
  }
  assert.ok(logOf(m).some((x) => x.id === r.json.id && x.estado === 'mandado'));
  ws.close();
});

test('T2 Mensaje_SinCadaControl_NoEscribeNada @story-8.183 @ac-16 @ac-29: sin token, Host, Origin, Sec-Fetch-Site o tipo: 403 o 415, sin buzón ni registro', async () => {
  const { m, lock, ws } = await messagingOffice();
  watcherAlive(m, 's1');
  const cases = [['token', 403], ['host', 403], ['origin', 403], ['sec-fetch-site', 403], ['content-type', 415]];
  for (const [drop, code] of cases) {
    const r = await post(lock.port, lock.token, { s: 'Alfa', texto: 'hola' }, { drop, ...(drop === 'host' ? { headers: { host: `evil.example:${lock.port}` } } : {}) });
    assert.strictEqual(r.status, code, `sin ${drop}`);
  }
  const wrongType = await post(lock.port, lock.token, { s: 'Alfa', texto: 'hola' }, { headers: { 'content-type': 'text/plain' } });
  assert.strictEqual(wrongType.status, 415);
  assert.deepStrictEqual(inboxOf(m), []);
  assert.deepStrictEqual(logOf(m), []);
  ws.close();
});

test('T3 Mensaje_OtroOrigen_NoPasaNiDaPermisos @story-8.183 @ac-17: otro Origin y el preflight se rechazan sin cabeceras CORS', async () => {
  const { m, lock, ws } = await messagingOffice();
  watcherAlive(m, 's1');
  const other = await post(lock.port, lock.token, { s: 'Alfa', texto: 'hola' }, { headers: { origin: 'http://127.0.0.1:9', 'sec-fetch-site': 'same-site' } });
  assert.strictEqual(other.status, 403);
  const pre = await post(lock.port, lock.token, null, { method: 'OPTIONS', headers: { origin: 'http://127.0.0.1:9', 'access-control-request-method': 'POST' } });
  assert.notStrictEqual(pre.status, 200);
  for (const r of [other, pre]) assert.ok(!Object.keys(r.headers).some((h) => h.startsWith('access-control-')), JSON.stringify(r.headers));
  assert.deepStrictEqual(inboxOf(m), []);
  ws.close();
});

test('T4 Mensaje_DestinoQueNoEsPersona_404 @story-8.183 @ac-18: una ruta, constructor o un nombre desconocido dan 404 sin escribir en el buzón', async () => {
  const { m, lock, ws } = await messagingOffice();
  watcherAlive(m, 's1');
  for (const s of ['../x', 'constructor', '__proto__', 'Nadie']) {
    const r = await post(lock.port, lock.token, { s, texto: 'hola' });
    assert.strictEqual(r.status, 404, s);
  }
  assert.deepStrictEqual(fs.existsSync(om.paths(m.sdir).inboxRoot) ? fs.readdirSync(om.paths(m.sdir).inboxRoot) : [], []);
  assert.ok(logOf(m).every((x) => x.estado === 'rechazado'), 'quedan anotados como rechazados');
  ws.close();
});

test('T19 CanalDeVuelta_SigueCerrado @story-8.183 @ac-34: un mensaje por el WebSocket cierra con 1008; /event con otro tipo, 400', async () => {
  const { lock, ws } = await messagingOffice();
  const p = page(lock);
  await p.next();
  p.send(JSON.stringify({ type: 'mensaje', s: 'Alfa', texto: 'hola' }));
  assert.strictEqual(await Promise.race([p.closed, sleep(3000).then(() => 'abierta')]), 1008);
  const ev = await new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: lock.port, path: `/event?t=${lock.token}`, method: 'POST', headers: { host: `127.0.0.1:${lock.port}` } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.end(JSON.stringify({ type: 'mensaje' }));
  });
  assert.strictEqual(ev, 400);
  ws.close();
});

test('T14 Mensaje_SinTomar10s_NoEntregado @story-8.183 @ac-23: sin nadie que lo tome, sale del buzón, queda no-entregado y se avisa', async () => {
  const m = toy();
  watcherAlive(m, 's1');
  const r = await mountedRoute(m, { Alfa: { sid: 's1', recibe: 'si' } }, { TYCON_WAIT_TIMES: 'office.message_deadline_ms=300' });
  try {
    const sent = await r.send({ s: 'Alfa', texto: 'nadie me lee' });
    assert.strictEqual(sent.status, 200);
    // hasta 15 s: termina en cuanto lo dice (A424)
    const end = Date.now() + 15000;
    while (Date.now() < end && !r.said.some((x) => x.estado === 'no-entregado')) await sleep(50);
    assert.deepStrictEqual(r.said.map((x) => [x.id, x.estado]), [[sent.json.id, 'no-entregado']]);
    assert.strictEqual(r.said[0].motivo, 'No le llegó.');
    assert.deepStrictEqual(inboxOf(m), []);
    assert.ok(logOf(m).some((x) => x.id === sent.json.id && x.estado === 'no-entregado'));
  } finally { r.close(); }
});

test('T16 Mensaje_CincoEsperando_ElSextoNo @story-8.183 @ac-26: con 5 sin tomar, el sexto da 409 y no se guarda', async () => {
  const m = toy();
  watcherAlive(m, 's1');
  const r = await mountedRoute(m, { Alfa: { sid: 's1', recibe: 'si' } }, { TYCON_WAIT_TIMES: 'office.message_deadline_ms=60000' });
  try {
    for (let i = 0; i < 5; i += 1) assert.strictEqual((await r.send({ s: 'Alfa', texto: `m${i}` })).status, 200);
    const sixth = await r.send({ s: 'Alfa', texto: 'el sexto' });
    assert.strictEqual(sixth.status, 409);
    assert.strictEqual(sixth.json.esperando, 5);
    assert.match(sixth.json.motivo, /5 mensajes esperando/);
    assert.strictEqual(inboxOf(m).length, 5);
  } finally { r.close(); }
});

test('T17 Mensaje_SesionDeCodex_409 @story-8.183 @ac-25: a una sesión de Codex no se le escribe', async () => {
  const m = toy();
  const r = await mountedRoute(m, { Gamma: { sid: 'c1', recibe: 'codex' } });
  try {
    const got = await r.send({ s: 'Gamma', texto: 'hola' });
    assert.strictEqual(got.status, 409);
    assert.strictEqual(got.json.motivo, 'Esta sesión es de Codex: desde acá no se le puede escribir.');
    assert.deepStrictEqual(inboxOf(m, 'c1'), []);
  } finally { r.close(); }
});

test('T18 Mensaje_Apagado_409 @story-8.183 @ac-28: con TYCON_OFFICE_MESSAGES=0 contesta 409 y dice que está apagado', async () => {
  const m = toy();
  watcherAlive(m, 's1');
  const r = await mountedRoute(m, { Alfa: { sid: 's1', recibe: 'si' } }, { TYCON_OFFICE_MESSAGES: '0' });
  try {
    const got = await r.send({ s: 'Alfa', texto: 'hola' });
    assert.strictEqual(got.status, 409);
    assert.match(got.json.motivo, /apagados/);
    assert.deepStrictEqual(inboxOf(m), []);
  } finally { r.close(); }
});

test('Mensaje_SinVigilante_409 (8.183 T23, ruta) @story-8.183 @ac-22: sin vigilante vivo, 409 con el texto de la ventana', async () => {
  const m = toy();
  const r = await mountedRoute(m, { Alfa: { sid: 's1', recibe: 'si' } });
  try {
    const got = await r.send({ s: 'Alfa', texto: 'hola' });
    assert.strictEqual(got.status, 409);
    assert.strictEqual(got.json.motivo, 'Esta sesión no puede recibir mensajes de la oficina. Escribile una vez en su pestaña y vuelve a poder.');
    assert.deepStrictEqual(inboxOf(m), []);
  } finally { r.close(); }
});

test('T27 Mensaje_NoEscribeEnAprobaciones @story-8.183 @ac-14 @ac-15: «aprobado» avisa antes; mandado igual, owner-approvals queda como estaba', async () => {
  const m = toy();
  watcherAlive(m, 's1');
  const approvals = path.join(m.sdir, 'owner-approvals');
  fs.mkdirSync(approvals, { recursive: true });
  fs.writeFileSync(path.join(approvals, 'previa.json'), '{}');
  const before = fs.readdirSync(approvals).sort();
  const r = await mountedRoute(m, { Alfa: { sid: 's1', recibe: 'si' } }, { TYCON_WAIT_TIMES: 'office.message_deadline_ms=60000' });
  try {
    const warned = await r.send({ s: 'Alfa', texto: 'aprobado' });
    assert.strictEqual(warned.status, 409);
    assert.strictEqual(warned.json.parece, 'aprobacion');
    assert.strictEqual(warned.json.motivo, 'Esto no aprueba nada: para aprobar, contestá el cuadro.');
    assert.deepStrictEqual(inboxOf(m), []);
    const anyway = await r.send({ s: 'Alfa', texto: 'aprobado', igual: true });
    assert.strictEqual(anyway.status, 200);
    const got = om.take(m.sdir, 's1');
    assert.match(got.envelope, /Parece una aprobación y no lo es\. Al contestar, empezá tu último mensaje del turno citándolo en un párrafo aparte: en su pestaña y en la oficina la persona ve sólo ese\. Dice: aprobado$/);
    assert.deepStrictEqual(fs.readdirSync(approvals).sort(), before);
  } finally { r.close(); }
});

test('T39 Mensaje_TomadoSinAparecer_LoDice @story-8.183 @ac-24: sólo con la sesión quieta y el plazo vencido avisa que no aparece', async () => {
  const m = toy();
  watcherAlive(m, 's1');
  const file = toyTranscript(m, 's1', [{ type: 'assistant', message: { content: [{ type: 'text', text: 'hola' }] } }]);
  for (const [estado, shouldSay] of [['libre', true], ['pregunta', false], ['trabajando', false]]) {
    const recipients = { Alfa: { sid: 's1', recibe: 'si', ocupada: estado === 'trabajando', cuadro: estado === 'pregunta' } };
    const r = await mountedRoute(m, recipients, { TYCON_WAIT_TIMES: 'office.message_deadline_ms=60000,office.message_appear_ms=300' });
    r.envelopes.files.set('Alfa', { file, sid: 's1' });
    try {
      const sent = await r.send({ s: 'Alfa', texto: `mensaje con la sesión ${estado}` });
      assert.strictEqual(sent.status, 200);
      assert.strictEqual(om.take(m.sdir, 's1').estado, 'recibido');
      // con la sesión quieta el aviso llega pasado el plazo (300 ms) y se espera a que llegue; sin él, la ventana entera
      // de 1200 ms, que es lo que prueba que no avisa
      // el que avisa espera hasta 15 s y termina en cuanto avisa; el que no, 1,2 s, que es lo que prueba que no avisa (A424)
      const end = Date.now() + (shouldSay ? 15000 : 1200);
      while (Date.now() < end && !(shouldSay && r.said.some((x) => x.estado === 'recibido') && r.said.some((x) => x.estado === 'no-aparece'))) await sleep(50);
      assert.ok(r.said.some((x) => x.estado === 'recibido'), `${estado}: dijo que lo recibió`);
      assert.strictEqual(r.said.some((x) => x.estado === 'no-aparece'), shouldSay, estado);
      if (shouldSay) assert.strictEqual(r.said.find((x) => x.estado === 'no-aparece').motivo, 'Se le entregó y no aparece en su conversación.');
    } finally { r.close(); }
  }
});

test('T45 Sitio_MensajesDeLaOficina_NoSalen @story-8.183 @ac-41: al sitio no van los mensajes escritos desde la oficina ni el estado del destinatario', () => {
  const { forSite } = require(SERVER);
  const enLaPestana = { quien: 'vos', at: '2026-11-04T10:00:00Z', texto: 'revisá el pedido' };
  const respuesta = { quien: 'sesion', at: '2026-11-04T10:01:00Z', texto: 'listo' };
  const desdeLaOficina = { quien: 'vos', at: '2026-11-04T10:02:00Z', texto: 'seguí con la tanda', oficina: true, id: '3f9c2a7d0b1e4c5a8d6e7f9012345678' };
  const conv = { conVos: [enLaPestana, respuesta, desdeLaOficina], conCoordinadora: [], oficina: { recibe: 'si', cuadro: false } };
  const antes = JSON.parse(JSON.stringify(conv));
  const out = forSite(conv);
  assert.deepStrictEqual(out, { conVos: [enLaPestana, respuesta], conCoordinadora: [] });
  assert.deepStrictEqual(conv, antes, 'la conversación que recibe queda igual');
});

test('T53 NoAparece_ConversacionQueCrecio_LoEncuentra @story-8.183 @ac-24: el sobre entregado sigue encontrándose aunque después la conversación crezca más de 2 MB', () => {
  const { appearsIn } = require(path.join(ROOT, 'scripts', 'tools', 'office', 'messages.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-aparece-'));
  const file = path.join(dir, 't.jsonl');
  const id = '3f9c2a7d0b1e4c5a8d6e7f9012345678';
  fs.writeFileSync(file, `${JSON.stringify({ type: 'user', message: { content: `[oficina ${id}] Mensaje de la persona` } })}\n`);
  assert.strictEqual(appearsIn(file, id), true);
  const junk = `${JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'x'.repeat(4000) }] } })}\n`;
  fs.appendFileSync(file, junk.repeat(700));
  assert.ok(fs.statSync(file).size > 2.5 * 1024 * 1024);
  assert.strictEqual(appearsIn(file, id), true, 'lo encuentra aunque quede lejos del final');
  assert.strictEqual(appearsIn(file, 'a'.repeat(32)), false);
  assert.strictEqual(appearsIn(path.join(dir, 'no-esta.jsonl'), id), null);
});

test('T40 Mensaje_EntreEntregaYCierre_Espera @story-8.183 @ac-38: tras una entrega, se acepta y espera; vencido el plazo largo, no-entregado', async () => {
  const m = toy();
  fs.mkdirSync(om.paths(m.sdir).watchers, { recursive: true });
  fs.writeFileSync(om.paths(m.sdir).watcher('s1'), JSON.stringify({ pid: null, deliveredAt: Date.now() }));
  const r = await mountedRoute(m, { Alfa: { sid: 's1', recibe: 'si' } }, { TYCON_WAIT_TIMES: 'office.message_deadline_ms=50,office.message_long_ms=600' });
  try {
    const sent = await r.send({ s: 'Alfa', texto: 'para cuando termine' });
    assert.strictEqual(sent.status, 200);
    assert.strictEqual(sent.json.motivo, 'Lo va a recibir cuando termine lo que está haciendo.');
    await sleep(300);
    assert.deepStrictEqual(inboxOf(m), [`${sent.json.id}.json`], 'pasado el plazo corto sigue esperando');
    // hasta 15 s: termina en cuanto lo dice (A424)
    const end = Date.now() + 15000;
    while (Date.now() < end && !r.said.some((x) => x.estado === 'no-entregado')) await sleep(50);
    assert.ok(r.said.some((x) => x.id === sent.json.id && x.estado === 'no-entregado'));
    assert.deepStrictEqual(inboxOf(m), []);
  } finally { r.close(); }
});

test('Oficina_AlArrancar_BarreElBuzon (8.183 T41, oficina) @story-8.183 @ac-39: un mensaje vencido del buzón sale al abrir la oficina', async () => {
  const m = toy();
  const old = om.leave(m.sdir, { sid: 's1', text: 'de ayer', now: Date.now() - 3600 * 1000, deadlineMs: 10000 });
  const r = openSync(m);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(inboxOf(m), []);
  assert.ok(logOf(m).some((x) => x.id === old.id && x.estado === 'no-entregado' && x.motivo === 'vencido'));
});

// ── La tarjeta que se abre y la rueda: el código de la página, sin levantar el proceso ──────────────────────────────

const officePage = require(OFFICE).page;

test('T97 Card_Pr: el pedido de una tarjeta lleva su enlace sólo si se sabe dónde está', () => {
  const { cardPr } = require(OFFICE);
  assert.deepStrictEqual(cardPr('acme/mi-repo', 912), { numero: 912, sitio: 'github', ruta: 'acme/mi-repo/pull/912' });
  assert.deepStrictEqual(cardPr('acme/mi proyecto/repo', 6138), { numero: 6138, sitio: 'azure', ruta: 'acme/mi%20proyecto/_git/repo/pullrequest/6138' });
  assert.deepStrictEqual(cardPr('tycon-harness', 912), { numero: 912 });
  assert.deepStrictEqual(cardPr(undefined, 912), { numero: 912 });
});

// The card-detail code of the page, on a small stand-in for the DOM.
function cardDetail(card, sessions = []) {
  class Fake {
    constructor(tag, cls, text) { this.tag = tag; this.className = cls || ''; this.textContent = text == null ? '' : String(text); this.children = []; this.hidden = true; this.style = { setProperty() {} }; this.classList = { add: (c) => { this.added = c; }, remove() {} }; }
    append(...kids) { this.children.push(...kids.map((k) => (typeof k === 'string' ? new Fake('#text', '', k) : k))); }
    replaceChildren(...kids) { this.children = []; this.append(...kids); }
    focus() { this.focused = true; }
    setAttribute(k, v) { (this.attrs = this.attrs || {})[k] = String(v); }
  }
  const box = new Fake('div');
  const win = new Fake('div');
  win.firstElementChild = box;
  const html = officePage({ agents: [], items: [], kanban: null, meta: null });
  const code = html.slice(html.indexOf('// Quién hace una tarjeta'), html.indexOf('function abrirCharla('));
  const fichas = [];
  const stubs = {
    // el número de la tarjeta (8.198): la misma regla que la página
    numeroDe: (i) => (i && typeof i.numero === 'string' ? i.numero : ''),
    // la X arriba de cada ventana (8.198)
    botonCerrar: (alCerrar) => { const b = new Fake('button', 'close', '×'); b.setAttribute('aria-label', 'Cerrar'); b.onclick = alCerrar; return b; },
    el: (tag, cls, text) => new Fake(tag, cls, text), finTxt: (a) => (a.fin ? { hora: a.fin } : null), agents: sessions, AST: { trabajando: ['Trabajando', '#0f0'] }, etiquetaComo: (c) => new Fake('span', 'como', c), pintarFicha: (a) => fichas.push(a.nombre), ventana: () => win, cerrarCharla() {},
    document: { documentElement: new Fake('html') },
  };
  new Function(...Object.keys(stubs), `let charlaDe=null,ultimoPedido=0,charlaVuelve=null;${code};abrirTarjeta(${JSON.stringify(card)},{});`)(...Object.values(stubs));
  const rows = {};
  const dl = box.children.find((k) => k.tag === 'dl');
  if (dl) for (let i = 0; i < dl.children.length; i += 2) rows[dl.children[i].textContent] = dl.children[i + 1].children[0];
  return { box, win, rows, fichas, title: box.children[0].textContent, last: box.children[box.children.length - 1] };
}

test('T98 Card_Detail_WithSession: título entero, lo que sabe la tarjeta y la misma ficha de la persona, sin repetir su hora', () => {
  const d = cardDetail({ titulo: 'Las oficinas de cada dev, en vivo, en el sitio', quien: 'Tero', hora: 'mar 04:00', nota: 'espera el turno', pedido: { numero: 912, sitio: 'github', ruta: 'o/r/pull/912' } }, [{ nombre: 'Tero', estado: 'trabajando', fin: 'mar 04:00' }]);
  assert.strictEqual(d.title, 'Las oficinas de cada dev, en vivo, en el sitio');
  assert.strictEqual(d.win.hidden, false);
  assert.deepStrictEqual(d.fichas, ['Tero']);
  assert.strictEqual(d.rows['Quién'].textContent, 'Tero');
  assert.strictEqual(d.rows['Nota'].textContent, 'espera el turno');
  assert.ok(!('Cuándo' in d.rows), 'la misma hora la dice la ficha');
  const other = cardDetail({ titulo: 'Otra fila de Tero', quien: 'Tero', hora: 'lun 10:00' }, [{ nombre: 'Tero', estado: 'trabajando', fin: 'mar 04:00' }]);
  assert.strictEqual(other.rows['Cuándo'].textContent, 'lun 10:00', 'otra hora no se pierde');
  assert.strictEqual(d.rows['Pedido'].tag, 'a');
  assert.strictEqual(d.rows['Pedido'].href, 'https://github.com/o/r/pull/912');
  assert.strictEqual(d.rows['Pedido'].rel, 'noopener');
  // se cierra con la × del panel lateral, que se llama «Cerrar»
  assert.strictEqual(d.last.textContent, '×');
  assert.strictEqual(d.last.className, 'close');
  assert.strictEqual(d.last.attrs && d.last.attrs['aria-label'], 'Cerrar');
  assert.strictEqual(d.last.focused, true);
});

test('T99 Card_Detail_NoSession: sin sesión, su hora y su pedido sin ficha; lo que no tiene no aparece; un sitio desconocido no da enlace', () => {
  const d = cardDetail({ titulo: 'Una fila del tablero', quien: 'Nadie Vivo', hora: 'estaba para lun 10:00', pedido: { numero: 7, sitio: 'constructor', ruta: 'x' } }, [{ nombre: 'Tero', estado: 'trabajando', fin: 'mar 04:00' }]);
  assert.deepStrictEqual(d.fichas, []);
  assert.strictEqual(d.rows['Cuándo'].textContent, 'estaba para lun 10:00');
  assert.strictEqual(d.rows['Pedido'].tag, '#text', 'sin enlace');
  assert.strictEqual(d.rows['Pedido'].textContent, 'Pedido 7');
  assert.deepStrictEqual(Object.keys(d.rows).sort(), ['Cuándo', 'Pedido', 'Quién']);
  assert.strictEqual(cardDetail({ titulo: 'Sin nada' }).box.children.some((k) => k.tag === 'dl'), false, 'sin datos, no hay lista vacía');
});

test('T100 Card_Opens_Everywhere: cada tarjeta del kanban se abre con un click o con el teclado, y seleccionar texto no la abre', () => {
  const html = officePage({ agents: [], items: [], kanban: null, meta: null });
  const board = html.slice(html.indexOf('function renderBoard('), html.indexOf('function renderHalfway('));
  assert.match(board, /el\("div","item abre"\)/);
  assert.match(board, /card\.tabIndex=0;card\.setAttribute\("role","button"\)/);
  assert.match(board, /e\.key==="Enter"\|\|e\.key===" "/);
  assert.match(board, /if\(!String\(window\.getSelection\?getSelection\(\):""\)\)abrirTarjeta\(i,card\)/);
});

test('T101 Wheel_MovesThePage: la rueda sola no llega a la cámara y no se frena; acercar es con ⌘ o Ctrl, el pellizco o los botones', () => {
  const html = officePage({ agents: [], items: [], kanban: null, meta: null });
  assert.match(html, /Arrastrá para girar · ⌘ o Ctrl más rueda, o pellizco, para acercar · tocá a alguien/);
  assert.doesNotMatch(html, /· rueda para acercar ·/);
  const wheel = html.slice(html.indexOf('stage.addEventListener("wheel"'), html.indexOf('stage.addEventListener("gesturestart"'));
  assert.match(wheel, /^stage\.addEventListener\("wheel",e=>\{if\(e\.target\.closest\("\.panel3"\)\)return;e\.stopPropagation\(\);/, 'el detalle abierto sigue con su rueda');
  assert.match(wheel, /if\(e\.ctrlKey\|\|e\.metaKey\)\{e\.preventDefault\(\);/, 'sólo acercando se frena la página');
  assert.match(wheel, /\{capture:true,passive:false\}/, 'antes de que llegue a los controles');
  assert.equal(wheel.match(/preventDefault/g).length, 1);
  assert.match(html, /\+" \+ rueda para acercar"/);
  assert.match(html, /\["pointerdown","pointermove"\]\.forEach\(ev=>renderer\.domElement/);
  assert.match(html, /<div class="zoom" id="zoom" hidden>/, 'sin 3D no hay botones');
  assert.match(html, /@media \(hover:none\)\{\.zoom\{display:none\}\}/, 'en un teléfono, tampoco');
  assert.match(html, /gesturechange/);
});

test('OfficeServer_PlazoPorVariable @story-8.230 @ac-13: el plazo para esperar al servidor sale de una variable, más amplio que 2 s, y sin respuesta la espera igual falla', async () => {
  // 🔴 mutación: el plazo fijo en 2000 → el caso (a) falla; ignorar la variable → falla el (b).
  assert.strictEqual(plazoDeEspera({}), 8000, '(a) sin la variable, 8 s');
  assert.ok(plazoDeEspera({}) > 2000, '(a) más amplio que los 2 s de antes');
  assert.strictEqual(plazoDeEspera({ TYCON_OFFICE_TEST_WAIT_MS: '300' }), 300, '(b) la variable lo cambia');
  for (const malo of ['', 'x', '0', '-5']) assert.strictEqual(plazoDeEspera({ TYCON_OFFICE_TEST_WAIT_MS: malo }), 8000, `(b) «${malo}» vuelve al de por defecto`);
  // (c) un servidor que acepta la página y no manda nunca una foto: la espera falla con el plazo chico, no cuelga
  const WebSocket = require(VENDOR_WS);
  const mudo = new WebSocket.Server({ host: '127.0.0.1', port: 0 });
  await new Promise((r) => mudo.on('listening', r));
  const p = page({ port: mudo.address().port, token: 'x' });
  await p.opened;
  const t0 = Date.now();
  await assert.rejects(p.next(plazoDeEspera({ TYCON_OFFICE_TEST_WAIT_MS: '300' })), /no llegó una foto en 300 ms/);
  assert.ok(Date.now() - t0 < 2000, '(c) falla con su plazo, sin colgarse');
  p.close();
  await new Promise((r) => mudo.close(r));
});

// 🔴 mutación: el sustituto que no avisa un archivo nuevo, o uno cambiado en el lugar → los casos (a) y (b); que siga
// avisando después de cerrado → el (e); la CI con el sustituto, o la máquina de quien desarrolla con el del sistema → el (g).
test('OfficeServer_AvisosDeCarpetaEstables @T-1456: lejos de la CI los cambios de carpeta los avisa un sustituto que no depende de la carga, con los mismos avisos que da el sistema', async () => {
  const systemBefore = fs.watch;
  const { steadyWatch, SCAN_MS } = require(STEADY_WATCH);
  // con el del sistema elegido, cargar el sustituto para probarlo no lo deja puesto
  if (REAL_WATCH) fs.watch = systemBefore;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-steady-'));
  const sub = path.join(dir, 'vigilada');
  fs.mkdirSync(path.join(sub, 'adentro'), { recursive: true });
  fs.writeFileSync(path.join(sub, 'estaba.json'), '{}');
  const said = [];
  const w = steadyWatch(sub, (event, name) => said.push(`${event} ${name}`));
  const opened = [w];
  const dice = async (text) => { const ok = await until(() => said.includes(text), PLAZO); const all = said.splice(0).join(' | '); return ok ? true : all || 'nada'; };
  try {
    fs.writeFileSync(path.join(sub, 'nuevo.json'), '{}');
    assert.strictEqual(await dice('rename nuevo.json'), true, '(a) un archivo nuevo');
    fs.writeFileSync(path.join(sub, 'estaba.json'), '{"otra":"cosa"}');
    assert.strictEqual(await dice('change estaba.json'), true, '(b) uno que cambia en el lugar');
    reemplazar(path.join(sub, 'estaba.json'), '{"otra":"cosa"}');
    assert.strictEqual(await dice('rename estaba.json'), true, '(c) uno reemplazado por renombre, aunque diga lo mismo');
    fs.rmSync(path.join(sub, 'nuevo.json'));
    assert.strictEqual(await dice('rename nuevo.json'), true, '(c) uno que se borra');
    // lo de adentro de una subcarpeta no es de esta: después de escribirlo, lo próximo que se avisa es el testigo
    fs.writeFileSync(path.join(sub, 'adentro', 'x.json'), '{}');
    fs.writeFileSync(path.join(sub, 'testigo.json'), '{}');
    // (un archivo recién escrito puede dar dos avisos, el de aparecer y el de llenarse: se mira de quién son, no cuántos)
    await until(() => said.includes('rename testigo.json'), PLAZO);
    const names = [...new Set(said.splice(0).map((line) => line.split(' ')[1]))];
    assert.ok(names.includes('testigo.json') && !names.includes('adentro') && !names.includes('x.json'), `(d) una subcarpeta no avisa por lo que cambia adentro: ${names.join(', ')}`);
    fs.rmSync(sub, { recursive: true });
    assert.strictEqual(await dice('rename vigilada'), true, '(d) la carpeta misma, borrada');
    // la carpeta vuelve con un archivo mientras el primero sigue vigilando: lo avisa, y eso prueba que cerrado calla
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub, 'tarde.json'), '{}');
    assert.strictEqual(await dice('rename tarde.json'), true, '(e) la carpeta que vuelve se sigue mirando');
    w.close();
    said.length = 0;
    // un vigilante nuevo ve el archivo siguiente; el cerrado, en varias vueltas más, no dice nada
    const seen = [];
    const again = steadyWatch(sub, (event, name) => seen.push(name));
    opened.push(again);
    fs.writeFileSync(path.join(sub, 'ultimo.json'), '{}');
    await until(() => seen.includes('ultimo.json'), PLAZO);
    await sleep(SCAN_MS * 5);
    again.close();
    assert.deepStrictEqual([...new Set(seen)], ['ultimo.json'], '(e) el nuevo avisa sólo lo que pasó desde que vigila');
    assert.deepStrictEqual(said, [], '(e) cerrado, no avisa más');
    // (f) un archivo suelto y una ruta que no está quedan con el sistema: su vigilante, y su error
    const file = path.join(dir, 'gates.log');
    fs.writeFileSync(file, 'a\n');
    const single = steadyWatch(file, () => {});
    opened.push(single);
    assert.strictEqual(single.constructor.name, 'FSWatcher', '(f) el vigilante de un archivo es el del sistema');
    assert.throws(() => steadyWatch(path.join(dir, 'no-esta'), () => {}), /ENOENT/, '(f) lo que no existe falla como con el sistema');
  } finally {
    for (const one of opened) one.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // (g) quién avisa: en la CI el sistema, fuera de ella el sustituto, y la variable manda en los dos sentidos
  assert.strictEqual(avisaElSistema({}), false, '(g) fuera de la CI, el sustituto');
  assert.strictEqual(avisaElSistema({ CI: 'true' }), true, '(g) en la CI, el sistema');
  for (const off of ['', '0', 'false']) assert.strictEqual(avisaElSistema({ CI: off }), false, `(g) CI=«${off}» no es la CI`);
  assert.strictEqual(avisaElSistema({ TYCON_OFFICE_TEST_REAL_WATCH: '1' }), true, '(g) la variable pide el del sistema');
  assert.strictEqual(avisaElSistema({ CI: 'true', TYCON_OFFICE_TEST_REAL_WATCH: '0' }), false, '(g) y el sustituto en la CI');
  // (h) el proceso de la oficina lo carga delante de lo que el caso le pida cargar, y sólo cuando toca
  const options = envOf(dir, { NODE_OPTIONS: '--require /otro.js' }).NODE_OPTIONS;
  if (REAL_WATCH) assert.strictEqual(options, '--require /otro.js', '(h) con el del sistema no se carga nada de más');
  else assert.strictEqual(options, `--require ${JSON.stringify(STEADY_WATCH)} --require /otro.js`, '(h) el sustituto va primero');
  assert.strictEqual(fs.watch === steadyWatch, !REAL_WATCH, '(h) en la prueba misma queda puesto sólo si toca');
});

test('T47 Office_LaMarcaDeAusenteSeVe @story-8.221 @ac-36: con la marca puesta, la oficina dice desde qué hora y quién la puso', () => {
  const m = toy();
  const OA = require(path.join(ROOT, 'scripts', 'lib', 'owner-away.js'));
  const foto = () => {
    const r = spawnSync('node', [OFFICE, '--json'], { input: '', env: envOf(m.home), encoding: 'utf8', timeout: 20000 });
    assert.strictEqual(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  assert.strictEqual(foto().meta.ausente, null, 'sin marca, nada');
  OA.set({ estado: m.sdir, quien: 'coordinadora', frase: 'me voy', ahora: Date.now() });
  const a = foto().meta.ausente;
  assert.ok(a, 'con la marca puesta, la trae');
  assert.strictEqual(a.quien, 'coordinadora');
  assert.match(a.desde, /^\d\d:\d\d$/);
  assert.match(a.linea, /ausente desde las \d\d:\d\d.*coordinadora/);
  OA.clear({ estado: m.sdir, motivo: 'prueba' });
  assert.strictEqual(foto().meta.ausente, null, 'borrada, no la trae');
  const html = fs.readFileSync(path.join(ROOT, 'scripts', 'tools', 'office', 'page.html'), 'utf8');
  assert.match(html, /id="ausente"/, 'la página tiene dónde mostrarla');
});

test('T16 Servidor_ControlaCadaMinutoSoloConAlguienMirando @story-8.313 @ac-8 @ac-10 @ac-15: el control lanza --refresh-if-moved sólo con una página, sin superponerse, y una caída se dice una vez', async () => {
  // un lector de juguete que tarda: anota cuándo empieza y cuándo termina cada corrida
  const slowReader = (m, { code = 0 } = {}) => {
    const script = path.join(m.home, 'control-lento.js');
    fs.writeFileSync(script, `const fs = require('fs');
const log = ${JSON.stringify(`${script}.log`)};
fs.appendFileSync(log, 'inicio ' + process.argv[2] + '\\n');
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 700);
fs.appendFileSync(log, 'fin\\n');
process.exit(${code});`);
    return { script, lines: () => { try { return fs.readFileSync(`${script}.log`, 'utf8').trim().split('\n').filter(Boolean); } catch { return []; } } };
  };
  const fresh = (m) => {
    // una lectura recién hecha: la de cada media hora no corre, sólo el control
    fs.mkdirSync(path.join(m.sdir, 'office'), { recursive: true });
    fs.writeFileSync(path.join(m.sdir, 'office', 'project-stories.json'), JSON.stringify({ at: new Date().toISOString(), proyectos: [], sinHistorias: [] }));
  };
  const m = toy();
  fresh(m);
  const f = slowReader(m);
  openSync(m, { TYCON_OFFICE_PROJECTS_READ: f.script, TYCON_WAIT_TIMES: 'office.projects_ms=3600000,office.projects_check_ms=200' });
  await sleep(800);
  assert.deepStrictEqual(f.lines(), [], 'sin páginas no controla');
  const p = page(readLock(m));
  await p.next();
  assert.ok(await until(() => f.lines().filter((l) => l === 'fin').length >= 2, PLAZO), `con una página controla (${f.lines().join(' | ')})`);
  p.close();
  const lines = f.lines();
  assert.ok(lines.filter((l) => l.startsWith('inicio')).every((l) => l === 'inicio --refresh-if-moved'), 'lanza el control, no la lectura entera');
  // nunca dos a la vez: cada inicio va seguido de su fin
  for (let i = 0; i < lines.length; i += 1) if (lines[i].startsWith('inicio') && i + 1 < lines.length) assert.strictEqual(lines[i + 1], 'fin', `sin superponerse: ${lines.join(' | ')}`);
  // un control que se cae: la oficina lo dice una vez
  const n = toy();
  fresh(n);
  const g = slowReader(n, { code: 3 });
  openSync(n, { TYCON_OFFICE_PROJECTS_READ: g.script, TYCON_WAIT_TIMES: 'office.projects_ms=3600000,office.projects_check_ms=200' });
  const q = page(readLock(n));
  await q.next();
  const dicho = () => q.fotos.filter((x) => x.data).map((x) => (x.data.unreadable || []).filter((u) => /las historias de tus proyectos no se pudieron leer: .*3/.test(u)).length);
  assert.ok(await until(() => dicho().some((k) => k > 0), PLAZO), 'llega el aviso');
  assert.ok(dicho().every((k) => k <= 1), 'una vez por foto, no una por control');
  q.close();
});

test('T348 Office_LoQueTeNecesita_RespuestaLlega @story-8.234 @ac-36: la respuesta a una espera llega como un mensaje de la oficina, y verify la da por buena', async () => {
  const m = toy();
  watcherAlive(m, 's1');
  const r = await mountedRoute(m, { Enzo: { sid: 's1', recibe: 'si', esperaDueno: true } }, { TYCON_WAIT_TIMES: 'office.message_deadline_ms=60000' });
  try {
    const sent = await r.send({ s: 'Enzo', texto: 'la A', responde: 'espera' });
    assert.strictEqual(sent.status, 200, JSON.stringify(sent.json));
    const got = om.take(m.sdir, 's1');
    assert.match(got.envelope, new RegExp(`^\\[oficina ${sent.json.id}\\] .*Dice: la A$`));
    assert.deepStrictEqual(om.verify(m.sdir, sent.json.id, 's1'), { code: 0, text: 'la A' });
  } finally { r.close(); }
});

test('T349 Office_LoQueTeNecesita_FirmaNoSeContestaAhi @story-8.234 @ac-37: una firma, un cuadro o lo del tablero no se contestan desde la página', async () => {
  const m = toy();
  watcherAlive(m, 's1');
  const r = await mountedRoute(m, { Firmante: { sid: 's1', recibe: 'si', cuadro: true, esperaDueno: false } }, { TYCON_WAIT_TIMES: 'office.message_deadline_ms=60000' });
  try {
    for (const responde of ['firma', 'cuadro', 'tablero']) {
      const x = await r.send({ s: 'Firmante', texto: 'sí, firmo', responde });
      assert.strictEqual(x.status, 400, responde);
      assert.strictEqual(x.json.motivo, 'Desde acá sólo se contesta una espera en texto: lo demás se contesta donde dice.');
    }
    const conCuadro = await r.send({ s: 'Firmante', texto: 'sí', responde: 'espera' });
    assert.strictEqual(conCuadro.status, 409);
    assert.strictEqual(conCuadro.json.motivo, 'Tiene un cuadro abierto: se contesta en su chat, con el click.');
    assert.deepStrictEqual(inboxOf(m), [], 'nada llegó al buzón');
  } finally { r.close(); }
  // la página ofrece escribir sólo en una espera
  const code = fs.readFileSync(path.join(__dirname, '..', 'tools', 'office', 'page.js'), 'utf8');
  assert.match(code, /if\(i\.clase==="espera"&&LIVE\)\{[\s\S]{0,200}?campoMandar\(/);
  assert.strictEqual((code.match(/campoMandar\(i\./g) || []).length, 1, 'un solo campo, el de la espera');
});

test('T350 Office_LoQueTeNecesita_ResueltaOCerrada @story-8.234 @ac-38: si ya no espera, queda en el registro sin entregarse; si la sesión cerró, no va a nadie', async () => {
  const m = toy();
  watcherAlive(m, 's1');
  const r = await mountedRoute(m, { Enzo: { sid: 's1', recibe: 'si', esperaDueno: false } }, { TYCON_WAIT_TIMES: 'office.message_deadline_ms=60000' });
  try {
    const tarde = await r.send({ s: 'Enzo', texto: 'la B', responde: 'espera' });
    assert.strictEqual(tarde.status, 409);
    assert.strictEqual(tarde.json.resuelto, true);
    assert.strictEqual(tarde.json.motivo, 'Ya estaba resuelto: tu respuesta quedó en el registro y no se entregó.');
    assert.deepStrictEqual(inboxOf(m), []);
    assert.ok(logOf(m).some((x) => x.estado === 'rechazado' && x.texto === 'la B'), 'la respuesta queda guardada en el registro');
    const cerrada = await r.send({ s: 'Ida', texto: 'la C', responde: 'espera' });
    assert.strictEqual(cerrada.status, 410);
    assert.strictEqual(cerrada.json.cerrada, true);
    assert.strictEqual(cerrada.json.motivo, 'La sesión cerró: tu respuesta no se mandó a nadie.');
    // un mensaje común a una sesión que no está sigue diciendo lo de siempre
    assert.strictEqual((await r.send({ s: 'Ida', texto: 'hola' })).status, 404);
  } finally { r.close(); }
  // en la página, la de una sesión que cerró se puede descartar
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'tools', 'office', 'page.js'), 'utf8'), /if\(j\.cerrada&&descartar\)\{[^\n]*"Descartar"/);
});

test('T356 Office_LoQueTeNecesita_NombreRepetidoNoRecibe @story-8.234 @ac-36: el proceso no le entrega una respuesta a un nombre de dos sesiones', async () => {
  const m = toy();
  watcherAlive(m, 's1');
  const r = await mountedRoute(m, { Rev: { sid: 's1', recibe: 'si', esperaDueno: false, repetido: true } }, { TYCON_WAIT_TIMES: 'office.message_deadline_ms=60000' });
  try {
    const x = await r.send({ s: 'Rev', texto: 'la A', responde: 'espera' });
    assert.strictEqual(x.status, 409);
    assert.strictEqual(x.json.motivo, 'Hay más de una sesión con ese nombre: contestale en su chat.');
    assert.deepStrictEqual(inboxOf(m), []);
  } finally { r.close(); }
});
