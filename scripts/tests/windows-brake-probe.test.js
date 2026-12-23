'use strict';
// Medición de una vez (T-2211), en una rama que no se mergea: cuánto suma en Windows, por comando, el freno con reloj
// corrido como hijo (#3365). El mismo comando por cada freno de Bash, en main y en el pedido, alternando, hasta 20 veces.
// Termina antes del tope de la suite y sale roja a propósito con sus números en el mensaje.
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');

const ROOT = path.join(__dirname, '..', '..');
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const IS_WINDOWS = process.platform === 'win32';
// reloj: el tope de la suite es de pared; se corta a los 760 s para que el informe salga siempre
const DEADLINE = performance.now() + 760000;

const HOOKS = [
  'skills/tycon-pipeline/scripts/on-bash-write-gate.js',
  'skills/tycon-pipeline/scripts/on-pre-commit.js',
  'scripts/hooks/pr-auto-complete-guard.js',
  'scripts/hooks/session-cap-guard.js',
  'scripts/hooks/public-push-guard.js',
  'scripts/hooks/background-question-guard.js',
];

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? Math.round(s[Math.floor(s.length / 2)]) : null; };

test('M3 Windows_FrenosConReloj_AntesYDespuesDel3365', { skip: !IS_WINDOWS && 'sólo en Windows' }, () => {
  const casa = casaDePrueba('probe-3365');
  const after = path.join(casa.tmp, 'pedido');
  const git = (args) => spawnSync('git', args, { cwd: ROOT, windowsHide: true, encoding: 'utf8', timeout: 300000 });
  const f = git(['fetch', '-q', 'origin', 'pull/3365/head']);
  const w = f.status === 0 ? git(['worktree', 'add', '-q', '--detach', after, 'FETCH_HEAD']) : f;
  if (w.status !== 0) assert.fail(`no pude traer el #3365: ${String(w.stderr).slice(0, 300)}`);
  const out = [`pedido=${git(['-C', after, 'rev-parse', '--short', 'HEAD']).stdout.trim()} main=${git(['rev-parse', '--short', 'HEAD']).stdout.trim()}`];
  const cwd = fs.mkdtempSync(path.join(casa.tmp, 'probe-cwd-'));
  const event = JSON.stringify({ session_id: 's-probe', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, cwd });
  const runs = {};
  for (const hook of HOOKS) for (const side of ['main', 'pedido']) runs[`${hook}|${side}`] = { ms: [], codes: new Set() };
  for (let i = 0; i < 20 && performance.now() < DEADLINE - 30000; i++) {
    for (const hook of HOOKS) {
      for (const [side, root] of [['main', ROOT], ['pedido', after]]) {
        // reloj: lo que suma un freno a cada comando es tiempo de pared
        const t0 = performance.now();
        const r = spawnSync(process.execPath, [path.join(root, hook)], { cwd, env: casa.env, input: event, windowsHide: true, timeout: 120000 });
        runs[`${hook}|${side}`].ms.push(performance.now() - t0);
        runs[`${hook}|${side}`].codes.add(String(r.status));
      }
    }
  }
  const total = { main: 0, pedido: 0 };
  for (const hook of HOOKS) {
    const m = runs[`${hook}|main`];
    const p = runs[`${hook}|pedido`];
    total.main += median(m.ms);
    total.pedido += median(p.ms);
    out.push(`${path.basename(hook)}: n=${m.ms.length} main med=${median(m.ms)} max=${Math.round(Math.max(...m.ms))} salidas=${[...m.codes].join('/')} · pedido med=${median(p.ms)} max=${Math.round(Math.max(...p.ms))} salidas=${[...p.codes].join('/')}`);
  }
  out.push(`suma de medianas por comando: main=${total.main} ms, pedido=${total.pedido} ms, diferencia=${total.pedido - total.main} ms`);
  git(['worktree', 'remove', '--force', after]);
  assert.fail(`\n${out.join('\n')}`);
});
