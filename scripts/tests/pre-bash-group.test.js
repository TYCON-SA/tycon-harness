'use strict';
// MEDICIÓN TEMPORAL, no va a main: cuántas veces se cuelga el hilo «normal» de T33 en Windows, en cuál de sus cinco
// lanzamientos, y si lo suelta terminar un programa que lanzó otro hilo.
// stable-data: el reloj sólo mide cuánto tarda cada vuelta
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { Worker } = require('worker_threads');

const GROUP = path.resolve(__dirname, '..', 'lib', 'pre-bash-group.js');
const EN_WINDOWS = process.platform === 'win32';
const MINUTOS = Number(process.env.MEASURE_MINUTES || 14);
const A_LA_VEZ = Number(process.env.MEASURE_PARALLEL || 4);
const COLGADO_MS = 8000;
const vivo = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));

function hilo(deadlineMs, cuerpo, pids) {
  const dijo = [];
  const w = new Worker(`const { parentPort } = require('worker_threads');
const cp = require('child_process');
require(${JSON.stringify(GROUP)}).capLaunches(Date.now() + ${deadlineMs});
const node = process.execPath;
const di = (x) => parentPort.postMessage(x);
${cuerpo}`, { eval: true, env: { ...process.env, SLEEPER_LOG: pids } });
  w.on('message', (m) => dijo.push(m));
  w.on('error', (e) => dijo.push(`error: ${e.message}`));
  return { w, dijo };
}

// lo mismo que duerme T33, y además anota su número, para saber quién quedó vivo
const dormir = (quien) => `require('fs').appendFileSync(process.env.SLEEPER_LOG,'${quien} '+process.pid+' ');setInterval(()=>{},1000)`;
const NORMAL = `const o = { encoding: 'utf8', input: 'hola', windowsHide: true };
const eco = ['-e', 'process.stdin.pipe(process.stdout)'];
di('va 1'); const a = cp.spawnSync(node, eco, o).stdout;
di('va 2'); const b = cp.execFileSync(node, eco, o);
di('va 3'); const c = cp.execSync('echo hola', { encoding: 'utf8', windowsHide: true }).trim();
di('va 4'); const d = String(cp.execSync('echo hola')).trim();
di('va 5'); const e = cp.spawnSync(node, ['--version'], undefined).status;
di('fin ' + JSON.stringify([a, b, c, d, e]));`;
const PROPIO = `const D = ${JSON.stringify(dormir('propio'))};
cp.spawnSync(node, ['-e', D], { timeout: 200, windowsHide: true });
try { cp.execFileSync(node, ['-e', D], { timeout: 200, windowsHide: true }); } catch { /* vencido */ }
di('fin');`;
const CORTADOS = [
  `cp.spawnSync(node, ['-e', ${JSON.stringify(dormir('spawnSync'))}]);`,
  `cp.execFileSync(node, ['-e', ${JSON.stringify(dormir('execFileSync'))}]);`,
  `cp.execSync('"' + node + '" -e "' + ${JSON.stringify(dormir('execSync'))} + '"');`,
];

async function vuelta(modo, base, n) {
  const pids = path.join(base, `pids-${n}`);
  fs.writeFileSync(pids, '');
  const leer = () => { const t = fs.readFileSync(pids, 'utf8').trim().split(' ').filter(Boolean); const o = []; for (let i = 0; i + 1 < t.length; i += 2) o.push({ quien: t[i], pid: Number(t[i + 1]) }); return o; };
  const termino = (h) => h.dijo.some((m) => /^(fin|error)/.test(m));
  const esperar = async (h, ms) => { const t0 = Date.now(); while (!termino(h) && Date.now() - t0 < ms) await pausa(20); return termino(h); };
  const t0 = Date.now();
  const normal = hilo(60000, NORMAL, pids);
  if (modo === 'alone') await esperar(normal, COLGADO_MS);
  const otros = [hilo(60000, PROPIO, pids), ...CORTADOS.map((c) => hilo(500, c, pids))];
  const bien = await esperar(normal, COLGADO_MS);
  const r = { modo, bien, ms: Date.now() - t0 };
  if (!bien) {
    r.enCual = normal.dijo.at(-1);
    r.vivos = leer().filter((x) => vivo(x.pid)).map((x) => x.quien);
    // se cortan de a uno los programas de los OTROS hilos: si el hilo «normal» sigue ahí, era ése quien lo tenía
    r.solto = 'nadie';
    for (const x of leer().filter((y) => vivo(y.pid))) {
      try { process.kill(x.pid, 'SIGKILL'); } catch { /* ya no está */ }
      const antes = normal.dijo.length;
      await pausa(1500);
      if (normal.dijo.length > antes || termino(normal)) { r.solto = x.quien; break; }
    }
  } else if (!/\["hola","hola","hola","hola",0\]/.test(normal.dijo.at(-1))) r.raro = normal.dijo.at(-1);
  // hasta que venza el tope de los tres cortados
  await pausa(Math.max(0, 1600 - (Date.now() - t0)));
  r.quedaron = leer().filter((x) => vivo(x.pid)).map((x) => x.quien);
  for (const x of leer()) try { process.kill(x.pid, 'SIGKILL'); } catch { /* ya no está */ }
  await Promise.all([normal, ...otros].map((h) => h.w.terminate()));
  return r;
}

async function unLoop() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'medir-t33-'));
  const hasta = Date.now() + MINUTOS * 60000;
  let n = 0;
  while (Date.now() < hasta) {
    const r = await vuelta(n % 2 ? 'alone' : 'together', base, n++);
    process.stdout.write(`${JSON.stringify(r)}\n`);
  }
  fs.rmSync(base, { recursive: true, force: true });
}

async function principal() {
  const salidas = await Promise.all(Array.from({ length: A_LA_VEZ }, () => new Promise((ok) => {
    const h = spawn(process.execPath, [__filename, 'loop'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let t = '';
    let e = '';
    h.stdout.on('data', (d) => { t += d; });
    h.stderr.on('data', (d) => { e += d; });
    h.on('close', (c) => ok({ t, e, c }));
  })));
  const rs = salidas.flatMap((s) => s.t.split('\n').filter(Boolean).map((l) => JSON.parse(l)));
  const cuenta = (xs) => { const o = {}; for (const x of xs) o[x] = (o[x] || 0) + 1; return JSON.stringify(o); };
  const dice = (l) => console.log(`✖ MEDIDA ${l}`);
  dice(`Node ${process.version} en ${process.platform}, ${A_LA_VEZ} a la vez, salidas ${salidas.map((s) => s.c).join(',')} ${salidas.map((s) => s.e).join(' ').slice(0, 150)}`);
  for (const modo of ['together', 'alone']) {
    const m = rs.filter((r) => r.modo === modo);
    const mal = m.filter((r) => !r.bien);
    dice(`${modo}: ${mal.length} colgadas de ${m.length}; en cuál ${cuenta(mal.map((r) => r.enCual))}; lo soltó cortar a ${cuenta(mal.map((r) => r.solto))}; vivos al colgarse ${cuenta(mal.flatMap((r) => r.vivos))}`);
    dice(`${modo}: programas que siguen vivos después del tope, por vuelta: ${cuenta(m.flatMap((r) => r.quedaron))} de ${m.length}; raros ${m.filter((r) => r.raro).length} ${(m.find((r) => r.raro) || {}).raro || ''}`);
    const ms = m.filter((r) => r.bien).map((r) => r.ms).sort((a, b) => a - b);
    dice(`${modo}: el hilo normal tardó, en ms: mediana ${ms[ms.length >> 1]}, peor ${ms.at(-1)}`);
  }
  if (EN_WINDOWS) spawnSync('cmd.exe', ['/c', 'ver'], { stdio: 'ignore', windowsHide: true });
  process.exitCode = 1;
}

if (process.argv[2] === 'loop') unLoop(); else principal();
