'use strict';
// Medición de una vez (T-2213), en una rama que no se mergea: cuánto tarda en Windows leer los procesos con PowerShell,
// con la máquina tranquila: los caminos que faltaron en la ejecución anterior y consultas más livianas, para saber si el
// costo es la consulta o la lectura de Windows. Cada prueba sale roja a propósito con hasta seis renglones de números:
// el registro de la ejecución muestra sólo los primeros renglones del mensaje.
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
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
  const all = samples.map((s) => s.ms).sort((a, b) => a - b);
  const at = (xs, q) => (xs.length ? Math.round(xs[Math.min(xs.length - 1, Math.floor(q * xs.length))]) : null);
  return `n=${samples.length} ok=${ok.length} med=${at(ok, 0.5)} max=${ok.length ? Math.round(ok[ok.length - 1]) : null} (todas med=${at(all, 0.5)})`;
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

function shell(command, cap) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(PSModulePath$|COR_|CORECLR_|COMPLUS_|DOTNET_)/i.test(k)) delete env[k];
  const r = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, env, timeout: cap, encoding: 'utf8' });
  return r.status === 0 && String(r.stdout).trim().length > 0;
}

const ow = () => require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'));

test('M5 Windows_CaminosQueFaltaron', { skip: !IS_WINDOWS && 'sólo en Windows' }, () => {
  const pid = process.pid;
  const out = [`cpus=${os.cpus().length}`];
  measure('cercana padres (gancho)', 5, (cap) => ow().leerCercanosWindows({ pid, timeout: cap }), out);
  measure('cercana padres+hijos+herramientas (ventana)', 3, (cap) => ow().leerCercanosWindows({ pid, hijos: true, herramientas: true, timeout: cap }), out);
  measure('cercana padres+hijos (saleElCuadro)', 3, (cap) => ow().leerCercanosWindows({ pid, hijos: true, timeout: cap }), out);
  assert.fail(`\n${out.join('\n')}`);
});

test('M6 Windows_ConsultasLivianas', { skip: !IS_WINDOWS && 'sólo en Windows' }, () => {
  const out = [];
  measure('un proceso por su número (un nivel de la cadena)', 5, (cap) => shell('@(Get-CimInstance Win32_Process -Filter "ProcessId=$PID").Count', cap), out);
  measure('todos, sólo número/padre/inicio/nombre', 5, (cap) => shell('@(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,Name).Count', cap), out);
  measure('todos, con línea de comando', 3, (cap) => shell('@(Get-CimInstance Win32_Process -Property ProcessId,CommandLine).Count', cap), out);
  measure('todos por .NET (sin padre)', 5, (cap) => shell('@([System.Diagnostics.Process]::GetProcesses()).Count', cap), out);
  measure('cuántos procesos hay', 1, (cap) => { const r = spawnSync(POWERSHELL, ['-NoProfile', '-Command', '@(Get-Process).Count'], { windowsHide: true, timeout: cap, encoding: 'utf8' }); out.push(`procesos=${String(r.stdout).trim()}`); return true; }, []);
  assert.fail(`\n${out.join('\n')}`);
});
