#!/usr/bin/env node
'use strict';
// undecided-guards.test.js — cada gancho de consola que frena dice en guides/safety-guard.md qué hace si no alcanza a
// decidir, y la guía de producción dice cómo se cierra el corte del gancho. Lee los archivos de verdad.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const leer = (r) => fs.readFileSync(path.join(ROOT, r), 'utf8');
const TITULO = '## Cuando un freno no alcanza a decidir';

/** Los guiones de consola con `effect: blocks` de una lista de ganchos. */
const frenosDeConsola = (lista) => lista.hooks
  .filter((h) => h.event === 'PreToolUse' && h.effect === 'blocks' && h.matcher.split('|').includes('Bash'))
  .map((h) => path.basename(h.spec.replace(/^@tcg:/, '')));

/** Las filas de la tabla de esa sección: `{ guion, reloj, siSeTraba }`. */
function filasDeLaGuia(guia) {
  const desde = guia.indexOf(TITULO);
  assert.ok(desde >= 0, `la guía no tiene la sección «${TITULO}»`);
  const fin = guia.indexOf('\n## ', desde + TITULO.length);
  return guia.slice(desde, fin < 0 ? guia.length : fin).split('\n')
    .map((l) => /^\| `([^`]+)` \| ([^|]+) \| ([^|]+) \|$/.exec(l))
    .filter(Boolean)
    .map((m) => ({ guion: m[1], reloj: m[2].trim(), siSeTraba: m[3].trim() }));
}

const faltantes = (lista, guia) => {
  const hay = new Set(filasDeLaGuia(guia).map((f) => f.guion));
  return frenosDeConsola(lista).filter((g) => !hay.has(g));
};

test('T9 UndecidedGuards_GuideCoversEveryBlockingHook @story-8.308 @ac-9 — la tabla cubre cada freno de consola, y uno nuevo da rojo', () => {
  const lista = JSON.parse(leer('scripts/setup/hooks-list.json'));
  const guia = leer('guides/safety-guard.md');
  assert.strictEqual(frenosDeConsola(lista).length, 12, 'la lista de frenos de consola cambió: revisar la guía');
  assert.deepStrictEqual(faltantes(lista, guia), []);
  const conGancho = { hooks: [...lista.hooks, { event: 'PreToolUse', matcher: 'Bash|PowerShell', spec: '@tcg:freno-de-juguete.js', effect: 'blocks' }] };
  assert.deepStrictEqual(faltantes(conGancho, guia), ['freno-de-juguete.js']);
});

test('T9b UndecidedGuards_ClockColumnIsTrue @story-8.308 @ac-9 @fix-T-672 — los doce frenos de consola tienen reloj propio y frenan al vencer', () => {
  const filas = filasDeLaGuia(leer('guides/safety-guard.md'));
  const conReloj = filas.filter((f) => /^\d+ s\b/.test(f.reloj)).map((f) => f.guion).sort();
  assert.deepStrictEqual(conReloj, ['background-question-guard.js', 'engram-pre-commit.sh', 'on-bash-write-after.js', 'on-bash-write-gate.js', 'on-pre-commit.js',
    'pr-auto-complete-guard.js', 'pr-one-per-repo-guard.js', 'public-push-guard.js', 'safety-guard-pre.sh', 'session-cap-guard.js',
    'session-collision-guard.js', 'test-scope-guard-pre.sh']);
  for (const f of filas) {
    if (conReloj.includes(f.guion)) assert.match(f.siSeTraba, /frena/i, f.guion);
    else assert.match(f.siSeTraba, /600 s/, f.guion);
  }
});

test('T9c UndecidedGuards_ProductionGuideSaysHowItCloses @story-8.308 @ac-9 — la guía de producción dice desde qué versión se cierra y cómo se sale', () => {
  const guia = leer('guides/production-with-permission.md');
  assert.doesNotMatch(guia, /límite que el arnés no puede cerrar/);
  assert.match(guia, /onFailure/);
  assert.match(guia, /2\.1\.295/);
  assert.match(guia, /falta el lanzador[\s\S]{0,400}sudo[\s\S]{0,200}reinstal[\s\S]{0,300}managed-settings\.d/i);
});

// ── Los siete frenos que no tenían reloj propio se cortan solos y frenan (T-672) ──────────────────────────────────────
// Cinco frenos cumplían la regla con su reloj (lib/gate-clock.js en JavaScript, el reloj propio de safety-guard-pre.sh en
// consola). Estos siete no: si se trababan, Claude Code los cortaba a los 600 s y el comando corría igual. Trabado, cada
// uno tiene que cortarse solo antes de su tope (acá 2 s), salir 2, decirlo y anotarlo como «FRENÓ POR FALLA». Se traban
// así: los de JavaScript, con un módulo cargado antes (`-r`) que cuelga la lectura de la entrada, el primer paso de
// todos; los de consola, con un `jq` de mentira que se duerme. Todo en una casa (HOME) temporal.
const os = require('os');
const { spawnSync } = require('child_process');

// un freno trabado sin reloj espera esto antes de que la prueba lo corte: con un reloj de 2 s tiene que salir mucho antes
const CUT_MS = 20000;
const CLOCK_S = '2';
const BRAKES = [
  { name: 'pr-one-per-repo-guard', file: 'scripts/hooks/pr-one-per-repo-guard.js', clock: 'TYCON_PR_ONE_PER_REPO_TIMEOUT_S', command: 'az repos pr create --title x' },
  { name: 'session-cap-guard', file: 'scripts/hooks/session-cap-guard.js', clock: 'TYCON_SESSION_CAP_TIMEOUT_S', command: 'claude --bg "hacé algo"' },
  { name: 'session-collision-guard', file: 'scripts/hooks/session-collision-guard.js', clock: 'TYCON_SESSION_COLLISION_TIMEOUT_S', command: 'git commit -m "algo"' },
  { name: 'background-question-guard', file: 'scripts/hooks/background-question-guard.js', clock: 'TYCON_BACKGROUND_QUESTION_TIMEOUT_S', command: 'ls' },
  { name: 'on-bash-write-after', file: 'skills/tycon-pipeline/scripts/on-bash-write-after.js', clock: 'TYCON_BASH_WRITE_AFTER_TIMEOUT_S', command: 'echo x > archivo.txt', event: 'PostToolUse' },
  { name: 'test-scope-guard', file: 'scripts/hooks/test-scope-guard-pre.sh', clock: 'TYCON_TEST_SCOPE_TIMEOUT_S', command: 'npm test', shell: true },
  { name: 'engram-pre-commit', file: 'scripts/hooks/engram-pre-commit.sh', clock: 'TYCON_ENGRAM_HOOK_TIMEOUT_S', command: 'git commit -m "algo"', shell: true },
];
// cuelga la lectura de la entrada (fd 0), en el hilo que sea: sin reloj, el freno se queda ahí
const HANG_STDIN = `
const fs = require('fs');
const read = fs.readFileSync;
fs.readFileSync = function (f, ...rest) { if (f === 0 || f === '/dev/stdin') { for (;;) {} } return read.call(this, f, ...rest); };
`;

function clockLab(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'brakes-own-clock-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const state = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(state, { recursive: true });
  const hang = path.join(dir, 'hang-stdin.js');
  fs.writeFileSync(hang, HANG_STDIN);
  // un jq que se duerme con un hijo propio: lo que el reloj tiene que cortar es el árbol entero
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'jq'), '#!/bin/sh\nsleep 60 &\nwait\n', { mode: 0o755 });
  const env = (extra) => {
    const e = { ...process.env, HOME: home, USERPROFILE: home, TYCON_GUIDES_HEAL: '0', ENGRAM_HOOK_LOG: path.join(dir, 'engram.log'), ...extra };
    for (const k of ['TYCON_HOME', 'CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'NODE_TEST_CONTEXT']) delete e[k];
    return e;
  };
  const run = (b) => {
    const input = JSON.stringify({ hook_event_name: b.event || 'PreToolUse', session_id: 'reloj-propio', tool_name: 'Bash', cwd: dir, tool_input: { command: b.command }, tool_response: { stdout: '', stderr: '' } });
    const file = path.join(ROOT, b.file);
    const args = b.shell ? ['bash', [file]] : [process.execPath, ['-r', hang, file]];
    const extra = { [b.clock]: CLOCK_S, ...(b.shell ? { PATH: `${bin}${path.delimiter}${process.env.PATH}` } : {}) };
    // stable-data: lo que se mide es cuánto tardó el freno en salir; no es una fecha
    const t0 = Date.now();
    const r = spawnSync(args[0], args[1], { input, encoding: 'utf8', env: env(extra), cwd: dir, timeout: CUT_MS, killSignal: 'SIGKILL', windowsHide: true });
    return { code: r.status, err: r.stderr || '', ms: Date.now() - t0 };
  };
  const log = () => { try { return fs.readFileSync(path.join(state, 'hook-errors.log'), 'utf8'); } catch (_) { return ''; } };
  return { run, log };
}

// 🔴 Falla con: un freno sin reloj propio: trabado, la herramienta lo corta a los 600 s y el comando corre (acá lo corta
// la prueba a los 20 s, sin salida 2); o uno con reloj que al vencer deja pasar en vez de frenar.
for (const b of BRAKES) {
  test(`FrenoTrabado_SeCortaSoloYFrena_${b.name} @fix-T-672`, { skip: b.shell && process.platform === 'win32' ? 'el jq de mentira es un guion de sh' : false }, (t) => {
    const l = clockLab(t);
    const r = l.run(b);
    assert.strictEqual(r.code, 2, `${b.name}: frena (salió ${r.code} a los ${r.ms} ms)\n${r.err}`);
    assert.ok(r.ms < CUT_MS - 2000, `${b.name}: se cortó solo, no lo cortó la prueba (${r.ms} ms)`);
    assert.match(r.err, /no alcanzó a decidir|no contestó/, `${b.name}: lo dice\n${r.err}`);
    assert.match(l.log(), new RegExp(`${b.name}[^\\n]*FRENÓ POR FALLA`), `${b.name}: queda anotado\n${l.log()}`);
  });
}

// 🔴 Falla con (revisión de Fable de T-672): on-bash-write-after corre DESPUÉS del comando; si su reloj vence, el aviso
// decía «el comando no corrió. Reintentalo», y el agente podía repetir un empuje o un commit que ya habían corrido.
test('DespuesDelComando_AlVencer_DiceQueYaCorrio @fix-T-672', (t) => {
  const l = clockLab(t);
  const r = l.run(BRAKES.find((b) => b.name === 'on-bash-write-after'));
  assert.strictEqual(r.code, 2, r.err);
  assert.doesNotMatch(r.err, /no corrió|[Rr]eintentalo/, `no invita a repetir el comando\n${r.err}`);
  assert.match(r.err, /ya corrió/, `dice que el comando ya corrió\n${r.err}`);
  assert.match(r.err, /no lo repitas/i, r.err);
});

// 🔴 Falla con (revisión de Fable de T-672): el gancho de engram corre en cada comando y armaba su reloj antes de saber si
// era un commit: cada comando dejaba un proceso dormido hasta el tope. Ahora lo arma sólo para un commit.
test('Engram_RelojSoloParaUnCommit @fix-T-672', { skip: process.platform === 'win32' ? 'el reloj de consola se mira con ps' : false }, (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engram-reloj-')));
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  // un tope que no usa nadie más en la máquina, para reconocer el proceso dormido de este gancho
  const clock = '43';
  const sleepers = () => spawnSync('pgrep', ['-f', `^sleep ${clock}$`], { encoding: 'utf8', windowsHide: true }).stdout.split('\n').filter(Boolean);
  t.after(() => { for (const p of sleepers()) { try { process.kill(Number(p), 'SIGKILL'); } catch (_) { /* ya no está */ } } fs.rmSync(dir, { recursive: true, force: true }); });
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_ENGRAM_HOOK_TIMEOUT_S: clock, ENGRAM_HOOK_LOG: path.join(dir, 'engram.log') };
  for (const k of ['TYCON_HOME', 'CLAUDE_CODE_SESSION_ID', 'NODE_TEST_CONTEXT']) delete env[k];
  const run = (command) => spawnSync('bash', [path.join(ROOT, 'scripts/hooks/engram-pre-commit.sh')],
    { input: JSON.stringify({ tool_name: 'Bash', cwd: dir, tool_input: { command } }), encoding: 'utf8', env, cwd: dir, timeout: 20000, windowsHide: true });
  run('ls -la');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  assert.deepStrictEqual(sleepers(), [], 'un comando que no es un commit no deja un proceso dormido');
  run('git commit -m "algo"');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  assert.ok(sleepers().length >= 1, 'un commit arma el reloj');
});

// 🔴 Falla con (banco de controles de T-672): el banco corre los frenos de consola con un PATH mínimo, sin `sleep`. El
// reloj de fondo hacía `sleep` sin mirar si había salido bien: sin `sleep` fallaba al instante, el vigilante seguía y le
// mandaba TERM al freno enseguida, que frenaba un comando sano con «no alcanzó a decidir» (safety-guard: «no terminó de
// mirar»). Sin `sleep` no hay reloj, como ya pasa sin `ps`: el freno decide igual y deja pasar lo sano. El PATH lleva
// `ps` y `pgrep` (para que el reloj se arme también en la Mac, sin /proc) y no lleva ni `sleep` ni `jq`.
const NO_SLEEP = [
  { name: 'test-scope-guard', file: 'scripts/hooks/test-scope-guard-pre.sh', command: 'npm test -- ListadoToolbar' },
  { name: 'engram-pre-commit', file: 'scripts/hooks/engram-pre-commit.sh', command: 'git commit -m "algo"' },
  { name: 'safety-guard', file: 'scripts/hooks/safety-guard-pre.sh', command: 'ls -la' },
];
/** Un PATH de laboratorio sin `sleep` ni `jq`, con una casa (HOME) temporal; `run(guion, comando)` corre el freno ahí. */
function noSleepLab(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reloj-sin-sleep-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline'), { recursive: true });
  const lab = path.join(dir, 'lab');
  fs.mkdirSync(lab);
  const tools = ['bash', 'node', 'git', 'cat', 'cp', 'gzip', 'date', 'mkdir', 'mktemp', 'rm', 'env', 'dirname', 'basename', 'readlink',
    'grep', 'sed', 'tr', 'head', 'find', 'sort', 'cksum', 'awk', 'comm', 'wc', 'ps', 'pgrep'];
  for (const tool of tools) {
    const found = spawnSync('/bin/sh', ['-c', `command -v ${tool}`], { encoding: 'utf8', windowsHide: true }).stdout.trim();
    if (found) fs.symlinkSync(found, path.join(lab, tool));
  }
  assert.ok(!fs.existsSync(path.join(lab, 'sleep')), 'el laboratorio no tiene sleep');
  const env = { ...process.env, PATH: lab, HOME: home, USERPROFILE: home, TYCON_GUIDES_HEAL: '0', ENGRAM_HOOK_LOG: path.join(dir, 'engram.log') };
  for (const k of ['TYCON_HOME', 'CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'NODE_TEST_CONTEXT']) delete env[k];
  const run = (file, command) => {
    const input = JSON.stringify({ tool_name: 'Bash', session_id: 'sin-sleep', cwd: dir, tool_input: { command } });
    const r = spawnSync(path.join(lab, 'bash'), [path.join(ROOT, file)], { input, encoding: 'utf8', env, cwd: dir, timeout: CUT_MS, killSignal: 'SIGKILL', windowsHide: true });
    return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
  };
  return { run };
}
const NO_SLEEP_SKIP = { skip: process.platform === 'win32' ? 'el reloj de consola se mira con ps' : false };
for (const b of NO_SLEEP) {
  test(`SinSleep_NoHayReloj_PasaLoSano_${b.name} @fix-T-672`, NO_SLEEP_SKIP, (t) => {
    const r = noSleepLab(t).run(b.file, b.command);
    assert.doesNotMatch(r.out, /no alcanzó a decidir|no terminó de mirar/, `${b.name}: sin sleep no se corta solo\n${r.out}`);
    assert.strictEqual(r.code, 0, `${b.name}: deja pasar lo sano\n${r.out}`);
  });
}

// 🔴 Falla con (revisión de T-672): safety-guard tiene otros dos vigías con `sleep 5; kill -9` sobre el node que decide si
// un comando sólo lee la biblioteca de la firma (ESC-C3) o sólo busca el texto de una sentencia que borra una base (SQL-C1).
// Sin `sleep` mataban al node al instante: sin respuesta, el freno frenaba lo que sólo lee. Sin `sleep`, ese vigía no corta.
test('SinSleep_LosVigiasDeLaFirmaYElSql_NoFrenanLoQueSoloLee @fix-T-672', NO_SLEEP_SKIP, (t) => {
  const l = noSleepLab(t);
  const base = ['DROP', 'DATABASE'].join(' ');
  const lib = ['harness', 'sign'].join('-');
  for (const command of [`git grep -n "${base}" -- scripts | wc -l`, `grep -n firma scripts/lib/${lib}.js`]) {
    const r = l.run('scripts/hooks/safety-guard-pre.sh', command);
    assert.strictEqual(r.code, 0, `sólo lee, no frena: ${command}\n${r.out.slice(0, 400)}`);
  }
});
