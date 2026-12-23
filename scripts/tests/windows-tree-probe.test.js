'use strict';
// Medición de una vez (T-2213, T-2211), en una rama que no se mergea: cuánto tarda en Windows leer los procesos con
// PowerShell (la lista entera y la cercana de cada camino), con la máquina tranquila, con carga y con una casa vacía; y
// cuánto suma por comando el freno corrido como hijo (#3365). Cada prueba sale roja a propósito con sus números en el
// mensaje: es lo único que el registro de la corrida muestra entero.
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
const REPS = 20;
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';

function stats(samples) {
  const ok = samples.filter((s) => s.ok).map((s) => s.ms).sort((a, b) => a - b);
  const at = (q) => (ok.length ? Math.round(ok[Math.min(ok.length - 1, Math.floor(q * ok.length))]) : null);
  const over15 = samples.filter((s) => s.ms > 15000).length;
  return `n=${samples.length} ok=${ok.length} min=${at(0)} med=${at(0.5)} p90=${at(0.9)} max=${ok.length ? Math.round(ok[ok.length - 1]) : null} >15s=${over15}`;
}

function measure(label, reps, fn, out) {
  const samples = [];
  for (let i = 0; i < reps; i++) {
    // reloj: esto mide cuánto espera quien lee los procesos, que es tiempo de pared
    const t0 = performance.now();
    let ok = false;
    try { ok = Boolean(fn()); } catch (_) { ok = false; }
    samples.push({ ms: performance.now() - t0, ok });
  }
  out.push(`${label}: ${stats(samples)}`);
}

function bareShell() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(PSModulePath$|COR_|CORECLR_|COMPLUS_|DOTNET_)/i.test(k)) delete env[k];
  const r = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], { windowsHide: true, env, timeout: 90000 });
  return r.status === 0;
}

function treeReaders() {
  const ow = require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'));
  const pid = process.pid;
  return {
    'powershell sin consulta': bareShell,
    'lista entera': () => ow.leerArbolWindows({ timeout: 90000 }),
    'cercana: padres (lanzado por la herramienta)': () => ow.leerCercanosWindows({ pid, timeout: 90000 }),
    'cercana: padres+herramientas (firma, cuadro, instalar)': () => ow.leerCercanosWindows({ pid, herramientas: true, timeout: 90000 }),
    'cercana: padres+hijos+herramientas (ventana)': () => ow.leerCercanosWindows({ pid, hijos: true, herramientas: true, timeout: 90000 }),
    'cercana: padres+hijos (saleElCuadro)': () => ow.leerCercanosWindows({ pid, hijos: true, timeout: 90000 }),
  };
}

function startLoad() {
  const busy = [];
  for (let i = 0; i < os.cpus().length; i++) {
    busy.push(spawn(process.execPath, ['-e', 'for(;;){}'], { windowsHide: true, stdio: 'ignore' }));
  }
  return () => { for (const b of busy) { try { b.kill(); } catch (_) { /* ya terminó */ } } };
}

const header = () => `cpus=${os.cpus().length} mem=${Math.round(os.totalmem() / 2 ** 30)}GB node=${process.version}`;

test('M1 Windows_LecturaDelArbol_Tranquila', { skip: !IS_WINDOWS && 'sólo en Windows' }, () => {
  const out = [header()];
  for (const [label, fn] of Object.entries(treeReaders())) measure(label, REPS, fn, out);
  assert.fail(`\n${out.join('\n')}`);
});

test('M2 Windows_LecturaDelArbol_ConCarga', { skip: !IS_WINDOWS && 'sólo en Windows' }, () => {
  const out = [`${header()} carga=${os.cpus().length} procesos al 100%`];
  const stop = startLoad();
  try {
    const readers = treeReaders();
    for (const label of ['powershell sin consulta', 'lista entera', 'cercana: padres+herramientas (firma, cuadro, instalar)', 'cercana: padres+hijos+herramientas (ventana)']) {
      measure(label, REPS, readers[label], out);
    }
  } finally { stop(); }
  assert.fail(`\n${out.join('\n')}`);
});

const HOOKS = [
  'skills/tycon-pipeline/scripts/on-bash-write-gate.js',
  'skills/tycon-pipeline/scripts/on-pre-commit.js',
  'scripts/hooks/pr-auto-complete-guard.js',
  'scripts/hooks/session-cap-guard.js',
  'scripts/hooks/public-push-guard.js',
  'scripts/hooks/background-question-guard.js',
];

test('M3 Windows_FrenosConReloj_AntesYDespuesDel3365', { skip: !IS_WINDOWS && 'sólo en Windows' }, () => {
  const out = [header()];
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-3365-'));
  const after = path.join(base, 'pedido');
  const git = (args) => spawnSync('git', args, { cwd: ROOT, windowsHide: true, encoding: 'utf8', timeout: 300000 });
  const f = git(['fetch', '-q', 'origin', 'pull/3365/head']);
  const w = f.status === 0 ? git(['worktree', 'add', '-q', '--detach', after, 'FETCH_HEAD']) : f;
  if (w.status !== 0) assert.fail(`no pude traer el #3365: ${String(w.stderr).slice(0, 300)}`);
  out.push(`pedido=${git(['-C', after, 'rev-parse', '--short', 'HEAD']).stdout.trim()} main=${git(['rev-parse', '--short', 'HEAD']).stdout.trim()}`);
  const casa = casaDePrueba('probe-3365');
  const cwd = fs.mkdtempSync(path.join(casa.tmp, 'probe-cwd-'));
  const env = casa.env;
  const event = JSON.stringify({ session_id: 's-probe', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, cwd });
  const totals = { main: 0, pedido: 0 };
  for (const hook of HOOKS) {
    for (const [side, root] of [['main', ROOT], ['pedido', after]]) {
      const samples = [];
      const codes = new Set();
      for (let i = 0; i < REPS; i++) {
        // reloj: lo que suma un freno a cada comando es tiempo de pared
        const t0 = performance.now();
        const r = spawnSync(process.execPath, [path.join(root, hook)], { cwd, env, input: event, windowsHide: true, timeout: 120000 });
        samples.push({ ms: performance.now() - t0, ok: r.status !== null });
        codes.add(String(r.status));
      }
      const med = samples.map((s) => s.ms).sort((a, b) => a - b)[Math.floor(REPS / 2)];
      totals[side] += med;
      out.push(`${path.basename(hook)} ${side}: ${stats(samples)} salidas=${[...codes].join('/')}`);
    }
  }
  out.push(`suma de medianas por comando: main=${Math.round(totals.main)} ms, pedido=${Math.round(totals.pedido)} ms`);
  git(['worktree', 'remove', '--force', after]);
  assert.fail(`\n${out.join('\n')}`);
});

test('M4 Windows_LecturaDelArbol_CasaVacia', { skip: !IS_WINDOWS && 'sólo en Windows' }, () => {
  // como en la prueba del instalador: las carpetas del perfil apuntan a una casa nueva y vacía
  const out = [header()];
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-vacia-'));
  const saved = {};
  for (const k of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']) { saved[k] = process.env[k]; process.env[k] = home; }
  try {
    const readers = treeReaders();
    for (const label of ['powershell sin consulta', 'lista entera', 'cercana: padres+herramientas (firma, cuadro, instalar)']) {
      measure(label, 5, readers[label], out);
    }
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  assert.fail(`\n${out.join('\n')}`);
});
