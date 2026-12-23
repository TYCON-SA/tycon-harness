'use strict';
// Medición de una vez (T-2213), en una rama que no se mergea: cuánto tarda en Windows leer los procesos con PowerShell
// (la lista entera y la cercana de cada camino), con la máquina tranquila, con carga y con una casa vacía. Termina antes
// del tope de la suite (lo que no entra queda con menos vueltas) y sale roja a propósito con sus números en el mensaje:
// es lo único que el registro de la ejecución muestra entero.
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync, spawn } = require('child_process');
const os = require('os');
const path = require('path');
const { performance } = require('perf_hooks');

const ROOT = path.join(__dirname, '..', '..');
const IS_WINDOWS = process.platform === 'win32';
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
// reloj: el tope de la suite es de pared; se corta a los 760 s para que el informe salga siempre
const DEADLINE = performance.now() + 760000;
const remaining = () => DEADLINE - performance.now();

function stats(samples) {
  const ok = samples.filter((s) => s.ok).map((s) => s.ms).sort((a, b) => a - b);
  const at = (q) => (ok.length ? Math.round(ok[Math.min(ok.length - 1, Math.floor(q * ok.length))]) : null);
  return `n=${samples.length} ok=${ok.length} min=${at(0)} med=${at(0.5)} p90=${at(0.9)} max=${ok.length ? Math.round(ok[ok.length - 1]) : null} >15s=${samples.filter((s) => s.ms > 15000).length}`;
}

function measure(label, reps, fn, out) {
  const samples = [];
  for (let i = 0; i < reps && remaining() > 5000; i++) {
    const cap = Math.max(1000, Math.min(90000, remaining() - 3000));
    // reloj: esto mide cuánto espera quien lee los procesos, que es tiempo de pared
    const t0 = performance.now();
    let ok = false;
    try { ok = Boolean(fn(cap)); } catch (_) { ok = false; }
    samples.push({ ms: performance.now() - t0, ok });
  }
  out.push(`${label}: ${stats(samples)}`);
}

function bareShell(cap) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(PSModulePath$|COR_|CORECLR_|COMPLUS_|DOTNET_)/i.test(k)) delete env[k];
  return spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], { windowsHide: true, env, timeout: cap }).status === 0;
}

function readers() {
  const ow = require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'));
  const pid = process.pid;
  return {
    bare: ['powershell sin consulta', bareShell],
    full: ['lista entera', (cap) => ow.leerArbolWindows({ timeout: cap })],
    tools: ['cercana padres+herramientas (firma, cuadro, instalar)', (cap) => ow.leerCercanosWindows({ pid, herramientas: true, timeout: cap })],
    parents: ['cercana padres (gancho)', (cap) => ow.leerCercanosWindows({ pid, timeout: cap })],
    window: ['cercana padres+hijos+herramientas (ventana)', (cap) => ow.leerCercanosWindows({ pid, hijos: true, herramientas: true, timeout: cap })],
    children: ['cercana padres+hijos (saleElCuadro)', (cap) => ow.leerCercanosWindows({ pid, hijos: true, timeout: cap })],
  };
}

function startLoad() {
  const busy = [];
  for (let i = 0; i < os.cpus().length; i++) busy.push(spawn(process.execPath, ['-e', 'for(;;){}'], { windowsHide: true, stdio: 'ignore' }));
  return () => { for (const b of busy) { try { b.kill(); } catch (_) { /* ya terminó */ } } };
}

test('M1 Windows_LecturaDelArbol', { skip: !IS_WINDOWS && 'sólo en Windows' }, () => {
  const r = readers();
  const out = [`cpus=${os.cpus().length} mem=${Math.round(os.totalmem() / 2 ** 30)}GB node=${process.version}`, '— tranquila'];
  for (const [k, n] of [['bare', 20], ['tools', 20], ['full', 20], ['parents', 10], ['window', 10], ['children', 10]]) measure(r[k][0], n, r[k][1], out);
  out.push(`— con carga (${os.cpus().length} procesos al 100 %)`);
  const stop = startLoad();
  try { for (const [k, n] of [['bare', 10], ['tools', 20], ['full', 10]]) measure(r[k][0], n, r[k][1], out); } finally { stop(); }
  out.push('— casa vacía (HOME, USERPROFILE, APPDATA y LOCALAPPDATA nuevos, como en el laboratorio del instalador)');
  const home = require('fs').mkdtempSync(path.join(os.tmpdir(), 'probe-vacia-'));
  const saved = {};
  for (const k of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']) { saved[k] = process.env[k]; process.env[k] = home; }
  try { for (const [k, n] of [['bare', 3], ['tools', 3], ['full', 3]]) measure(r[k][0], n, r[k][1], out); } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  assert.fail(`\n${out.join('\n')}`);
});
