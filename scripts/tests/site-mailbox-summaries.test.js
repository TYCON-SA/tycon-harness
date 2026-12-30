'use strict';
// MEDICIÓN TEMPORAL, no va a main: cuántos procesos con muchos hilos se caen (salida 3221225477) con el Node fijo del
// arnés y con dos versiones que traen el arreglo de Node.
// stable-data: el reloj sólo mide cuánto dura la medición
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { Worker } = require('worker_threads');

const MINUTOS = Number(process.env.MEASURE_MINUTES || 26);
const A_LA_VEZ = Number(process.env.MEASURE_PARALLEL || 4);
const VUELTAS = Number(process.env.MEASURE_ROUNDS || 120);
const NUEVOS = ['v24.23.0', 'v24.24.0'];
const dice = (l) => console.log(`✖ MEDIDA ${l}`);

const bajar = (url) => new Promise((ok, mal) => https.get(url, (r) => {
  if (r.statusCode !== 200) { mal(new Error(`${url}: ${r.statusCode}`)); r.resume(); return; }
  const t = [];
  r.on('data', (d) => t.push(d));
  r.on('end', () => ok(Buffer.concat(t)));
}).on('error', mal));

async function bajarNode(version, base) {
  const sumas = String(await bajar(`https://nodejs.org/dist/${version}/SHASUMS256.txt`));
  const suma = sumas.split('\n').map((l) => l.split(/\s+/)).find((x) => x[1] === 'win-x64/node.exe')[0];
  const exe = await bajar(`https://nodejs.org/dist/${version}/win-x64/node.exe`);
  if (crypto.createHash('sha256').update(exe).digest('hex') !== suma) throw new Error('la suma no coincide');
  const f = path.join(base, version, 'node.exe');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, exe);
  spawnSync(f, ['--version'], { windowsHide: true });
  return f;
}

// lo que hace cada hilo: compila guiones, junta basura y, con `lanza`, corta un programa que duerme; después sale solo o
// se queda quieto hasta que lo paran, como un freno vencido
const CUERPO = (lanza, sale) => `const vm = require('vm');
for (let i = 0; i < 60; i++) new vm.Script('(function f' + i + '(){return ' + i + '})');
const a = []; for (let i = 0; i < 40000; i++) a.push({ i, s: 'x' + i });
${lanza ? "require('child_process').spawnSync(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeout: 60, killSignal: 'SIGKILL', windowsHide: true });" : ''}
require('worker_threads').parentPort.postMessage('listo');
${sale ? 'process.exit(0);' : 'const c = new Int32Array(new SharedArrayBuffer(4)); for (;;) Atomics.wait(c, 0, 0, 50);'}`;

async function vueltas(lanza, avance) {
  for (let v = 0; v < VUELTAS; v++) {
    fs.writeFileSync(avance, String(v));
    await Promise.all(Array.from({ length: 5 }, (_, i) => new Promise((ok) => {
      const w = new Worker(CUERPO(lanza, i < 2), { eval: true });
      w.on('exit', ok);
      if (i === 4) setTimeout(() => w.terminate(), 25);
      else if (i >= 2) w.on('message', () => w.terminate());
    })));
  }
  fs.writeFileSync(avance, String(VUELTAS));
}

async function principal() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'medir-caida-')));
  const nodos = [[process.version, process.execPath]];
  if (process.platform === 'win32') for (const v of NUEVOS) try { nodos.push([v, await bajarNode(v, base)]); } catch (e) { dice(`no pude bajar ${v}: ${e.message}`); }
  const casos = [];
  for (const lanza of [true, false]) for (const [v, bin] of nodos) casos.push({ v, bin, lanza, salidas: {}, vueltas: 0 });
  const hasta = Date.now() + MINUTOS * 60000;
  let n = 0;
  await Promise.all(Array.from({ length: A_LA_VEZ }, async () => {
    while (Date.now() < hasta) {
      const k = n++;
      const c = casos[k % casos.length];
      const avance = path.join(base, `avance-${k}`);
      const salida = await new Promise((ok) => spawn(c.bin, [__filename, c.lanza ? 'launch' : 'plain', avance], { stdio: 'ignore', windowsHide: true }).on('close', (x, s) => ok(x === null ? s : x)));
      c.salidas[salida] = (c.salidas[salida] || 0) + 1;
      try { c.vueltas += Number(fs.readFileSync(avance, 'utf8')); fs.rmSync(avance, { force: true }); } catch { /* no llegó a anotar */ }
    }
  }));
  for (const c of casos) dice(`procesos con muchos hilos, ${c.lanza ? 'que lanzan programas' : 'sin lanzar nada'}, ${c.v}: salidas ${JSON.stringify(c.salidas)}; ${c.vueltas * 5} hilos`);
  fs.rmSync(base, { recursive: true, force: true });
  process.exitCode = 1;
}

if (process.argv[2]) vueltas(process.argv[2] === 'launch', process.argv[3]); else principal();
