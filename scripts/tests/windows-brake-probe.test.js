'use strict';
// Medición de una vez (T-2213, T-2211), en una rama que no se mergea: la lectura de procesos de Windows con la máquina
// cargada y con una casa vacía, y el último freno que faltó del #3365. Cada prueba sale roja a propósito con hasta seis
// renglones de números: el registro de la ejecución muestra sólo los primeros renglones del mensaje.
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { performance } = require('perf_hooks');

const ROOT = path.join(__dirname, '..', '..');
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const IS_WINDOWS = process.platform === 'win32';
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
// reloj: el tope de la suite es de pared; se corta a los 760 s para que el informe salga siempre
const DEADLINE = performance.now() + 760000;
const remaining = () => DEADLINE - performance.now();

function stats(samples) {
  const ok = samples.filter((s) => s.ok).map((s) => s.ms).sort((a, b) => a - b);
  const at = (q) => (ok.length ? Math.round(ok[Math.min(ok.length - 1, Math.floor(q * ok.length))]) : null);
  return `n=${samples.length} ok=${ok.length} med=${at(0.5)} max=${ok.length ? Math.round(ok[ok.length - 1]) : null}`;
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

const ow = () => require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'));
const tools = (cap) => ow().leerCercanosWindows({ pid: process.pid, herramientas: true, timeout: cap });

test('M7 Windows_UltimoFrenoDel3365', { skip: !IS_WINDOWS && 'sólo en Windows' }, () => {
  const casa = casaDePrueba('probe-3365');
  const after = path.join(casa.tmp, 'pedido');
  const git = (args) => spawnSync('git', args, { cwd: ROOT, windowsHide: true, encoding: 'utf8', timeout: 300000 });
  const f = git(['fetch', '-q', 'origin', 'pull/3365/head']);
  const w = f.status === 0 ? git(['worktree', 'add', '-q', '--detach', after, 'FETCH_HEAD']) : f;
  if (w.status !== 0) assert.fail(`no pude traer el #3365: ${String(w.stderr).slice(0, 300)}`);
  const cwd = fs.mkdtempSync(path.join(casa.tmp, 'probe-cwd-'));
  const event = JSON.stringify({ session_id: 's-probe', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, cwd });
  const hook = 'scripts/hooks/background-question-guard.js';
  const ms = { main: [], pedido: [] };
  for (let i = 0; i < 20; i++) {
    for (const [side, root] of [['main', ROOT], ['pedido', after]]) {
      // reloj: lo que suma un freno a cada comando es tiempo de pared
      const t0 = performance.now();
      spawnSync(process.execPath, [path.join(root, hook)], { cwd, env: casa.env, input: event, windowsHide: true, timeout: 120000 });
      ms[side].push(performance.now() - t0);
    }
  }
  git(['worktree', 'remove', '--force', after]);
  casa.limpiar();
  const med = (xs) => Math.round([...xs].sort((a, b) => a - b)[10]);
  assert.fail(`\nbackground-question-guard.js: main med=${med(ms.main)} · pedido med=${med(ms.pedido)}`);
});

test('M8 Windows_LecturaConCarga', { skip: !IS_WINDOWS && 'sólo en Windows' }, () => {
  const out = [`cpus=${os.cpus().length}, ${os.cpus().length} procesos al 100 %`];
  const busy = [];
  for (let i = 0; i < os.cpus().length; i++) busy.push(spawn(process.execPath, ['-e', 'for(;;){}'], { windowsHide: true, stdio: 'ignore' }));
  try {
    measure('powershell sin consulta', 5, bareShell, out);
    measure('cercana padres+herramientas (firma, cuadro, instalar)', 5, tools, out);
    measure('lista entera', 3, (cap) => ow().leerArbolWindows({ timeout: cap }), out);
  } finally { for (const b of busy) { try { b.kill(); } catch (_) { /* ya terminó */ } } }
  assert.fail(`\n${out.join('\n')}`);
});

test('M9 Windows_LecturaConCasaVacia', { skip: !IS_WINDOWS && 'sólo en Windows' }, () => {
  // como en el laboratorio del instalador: las carpetas del perfil apuntan a una casa nueva y vacía
  const out = [];
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-vacia-'));
  const saved = {};
  for (const k of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']) { saved[k] = process.env[k]; process.env[k] = home; }
  try {
    measure('powershell sin consulta', 3, bareShell, out);
    measure('cercana padres+herramientas (firma, cuadro, instalar)', 3, tools, out);
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(home, { recursive: true, force: true });
  }
  assert.fail(`\n${out.join('\n')}`);
});
