'use strict';
// Medición de una vez, en una rama que no se mergea: cuánto tarda en Windows cada parte de leer los procesos con
// PowerShell. Cada prueba sale roja a propósito con sus números: el registro de la ejecución muestra el mensaje.
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync, spawn } = require('child_process');
const os = require('os');
const { performance } = require('perf_hooks');

const IS_WINDOWS = process.platform === 'win32';
const BASE = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0';
// reloj: el tope de la suite es de pared; se corta antes para que el informe salga siempre
const DEADLINE = performance.now() + 700000;
const remaining = () => DEADLINE - performance.now();

const cleanEnv = () => {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(PSModulePath$|COR_|CORECLR_|COMPLUS_|DOTNET_)/i.test(k)) delete env[k];
  return env;
};
const direct = "$ErrorActionPreference='Stop'; $PSModuleAutoLoadingPreference='None'; "
  + `Import-Module '${BASE}\\Modules\\Microsoft.PowerShell.Utility\\Microsoft.PowerShell.Utility.psd1','${BASE}\\Modules\\CimCmdlets\\CimCmdlets.psd1'; `;
const cim = '@(Get-CimInstance Win32_Process -Filter "ProcessId=$PID" | Select-Object ProcessId) | ConvertTo-Json -Compress';
const fullList = "Get-CimInstance Win32_Process | Select-Object @{n='pid';e={$_.ProcessId}},@{n='ppid';e={$_.ParentProcessId}},"
  + "@{n='comando';e={$_.CommandLine}} | ConvertTo-Json -Compress";
const cases = {
  'A consola sola': "[Console]::WriteLine('ok')",
  'B un proceso, como hoy': cim,
  'C un proceso, módulos por su ruta': direct + cim,
  'D ConvertTo-Json sin WMI': 'ConvertTo-Json -Compress -InputObject @(1)',
  'E WMI por .NET, sin módulos': "[Console]::WriteLine(([wmisearcher]'SELECT ProcessId FROM Win32_Process').Get().Count)",
  'F lista entera, como hoy': fullList,
  'G lista entera, módulos por su ruta': direct + fullList,
};

function run(command, cap) {
  // reloj: mide cuánto espera quien lee los procesos, que es tiempo de pared
  const t0 = performance.now();
  const r = spawnSync(`${BASE}\\powershell.exe`, ['-NoProfile', '-NonInteractive', '-Command', command],
    { encoding: 'utf8', windowsHide: true, timeout: cap, maxBuffer: 64 * 1024 * 1024, env: cleanEnv() });
  const ms = Math.round(performance.now() - t0);
  const end = r.error ? r.error.code : `salida ${r.status}`;
  return { ms, ok: !r.error && r.status === 0 && String(r.stdout || '').trim().length > 0, end, err: String(r.stderr || '').trim().slice(0, 80) };
}

function round(label, rounds) {
  const out = [`${label} · cpus=${os.cpus().length}`];
  const byCase = {};
  for (let v = 1; v <= rounds; v++) {
    for (const [name, command] of Object.entries(cases)) {
      if (remaining() < 10000) break;
      const r = run(command, Math.min(120000, remaining() - 5000));
      (byCase[name] = byCase[name] || []).push(r);
    }
  }
  for (const [name, rs] of Object.entries(byCase)) {
    const ms = rs.map((r) => r.ms).sort((a, b) => a - b);
    const bad = rs.filter((r) => !r.ok).map((r) => `${r.end}${r.err ? ` ${r.err}` : ''}`);
    out.push(`${name}: ${rs.map((r) => r.ms).join(' / ')} ms · med ${ms[Math.floor(ms.length / 2)]} · ok ${rs.length - bad.length}/${rs.length}${bad.length ? ` · ${bad[0]}` : ''}`);
  }
  return out;
}

test('P1 Windows_TiemposConLaMaquinaQuieta', { skip: !IS_WINDOWS && 'sólo en Windows' }, () => {
  assert.fail(`\n${round('quieta', 3).join('\n')}`);
});

test('P2 Windows_TiemposConCarga', { skip: !IS_WINDOWS && 'sólo en Windows' }, () => {
  const busy = [];
  for (let i = 0; i < os.cpus().length; i++) busy.push(spawn(process.execPath, ['-e', 'for(;;){}'], { stdio: 'ignore', windowsHide: true }));
  let out;
  try { out = round('con carga', 2); } finally { for (const b of busy) { try { b.kill(); } catch (_) { /* ya terminó */ } } }
  assert.fail(`\n${out.join('\n')}`);
});
