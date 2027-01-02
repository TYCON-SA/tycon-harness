'use strict';
// office-inbox-watch.test.js — the watcher each session arms at start and at the end of every turn: it takes a message the
// owner wrote in /office, writes it to stderr and exits 2 so the tool wakes the session. Real hook, toy HOME.
// stable-data: the clock is the process clock; every wait is bounded and short.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'office-inbox-watch.js');
const om = require(path.join(ROOT, 'scripts', 'lib', 'office-messages.js'));
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const WIN = process.platform === 'win32';

const started = new Set();
test.after(() => { for (const c of started) { try { c.kill('SIGKILL'); } catch { /* ya salió */ } } });

function toy() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-watch-'));
  return { home, sdir: stateDir(home) };
}
// el gancho de verdad, con el evento por su entrada; `done` resuelve con su código y lo que escribió
function hook(m, { sid = 's1', env = {}, event = 'SessionStart' } = {}) {
  const c = spawn(process.execPath, [HOOK], { env: { ...process.env, HOME: m.home, USERPROFILE: m.home, TYCON_EVAL_SANDBOX: '', TYCON_OFFICE_MESSAGES: '', TYCON_OFFICE_WATCH_ANY_PARENT: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', ...env, TYCON_WAIT_TIMES: ['office.watch_poll_ms=200,office.watch_max_ms=8000', env.TYCON_WAIT_TIMES].filter(Boolean).join(',') }, stdio: ['pipe', 'pipe', 'pipe'] });
  started.add(c);
  let out = ''; let err = '';
  c.stdout.on('data', (d) => { out += d; });
  c.stderr.on('data', (d) => { err += d; });
  c.stdin.end(JSON.stringify({ hook_event_name: event, session_id: sid }));
  const done = new Promise((resolve) => c.on('close', (code) => { started.delete(c); resolve({ code, out, err }); }));
  return { child: c, done };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 4000) { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await sleep(50); } return fn(); }
const inboxFiles = (m, sid = 's1') => { try { return fs.readdirSync(om.paths(m.sdir).inbox(sid)).filter((f) => f.endsWith('.json')); } catch { return []; } };

test('T5 Vigilante_ConMensaje_Sale2ConElTexto @story-8.183 @ac-8: código 2, el sobre por la salida de error y el buzón vacío', async () => {
  const m = toy();
  const h = hook(m);
  assert.ok(await until(() => om.watcherState(m.sdir, 's1').alive), 'el vigilante quedó vivo');
  const left = om.leave(m.sdir, { sid: 's1', text: 'revisá el pedido 12', now: Date.now() });
  const r = await h.done;
  assert.strictEqual(r.code, 2);
  assert.strictEqual(r.err, om.envelope('revisá el pedido 12', { id: left.id }));
  assert.strictEqual(r.out, '');
  assert.deepStrictEqual(inboxFiles(m), []);
  const st = om.watcherState(m.sdir, 's1');
  assert.strictEqual(st.alive, false);
  assert.ok(Number.isFinite(st.deliveredAt), 'el candado dice que entregó');
  assert.ok(om.readLog(m.sdir).rows.some((x) => x.id === left.id && x.estado === 'recibido'));
});

test('T6 Vigilante_ConOtroVivo_SeVaSinHacerNada @story-8.183 @ac-7: con un vigilante vivo, el nuevo sale 0 sin tomar nada', async () => {
  const m = toy();
  const first = hook(m);
  assert.ok(await until(() => om.watcherState(m.sdir, 's1').alive));
  const second = await hook(m).done;
  assert.strictEqual(second.code, 0);
  assert.strictEqual(second.err, '');
  assert.strictEqual(om.watcherState(m.sdir, 's1').pid, first.child.pid, 'sigue el primero');
  first.child.kill('SIGTERM');
  await first.done;
  assert.strictEqual(om.watcherState(m.sdir, 's1').alive, false, 'al irse suelta el candado');
});

test('T7 Vigilante_MensajeAnterior_LoToma @story-8.183 @ac-7 @ac-8: un mensaje que ya estaba al arrancar sale enseguida', async () => {
  const m = toy();
  const left = om.leave(m.sdir, { sid: 's1', text: 'estaba antes', now: Date.now(), deadlineMs: 60000 });
  const r = await hook(m, { event: 'Stop' }).done;
  assert.strictEqual(r.code, 2);
  assert.match(r.err, new RegExp(`^\\[oficina ${left.id}\\] `));
  assert.match(r.err, /Dice: estaba antes$/);
});

test('T8 Vigilante_ErrorDeLectura_NoMuestraError @story-8.183 @ac-36: con la carpeta ilegible sale 0 sin escribir nada', { skip: WIN || (process.getuid && process.getuid() === 0) }, async () => {
  const m = toy();
  fs.mkdirSync(om.paths(m.sdir).dir, { recursive: true });
  fs.chmodSync(om.paths(m.sdir).dir, 0o000);
  try {
    const r = await hook(m).done;
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.err, '');
    assert.strictEqual(r.out, '');
  } finally { fs.chmodSync(om.paths(m.sdir).dir, 0o700); }
});

test('T41 Vigilante_MensajeVencido_NoLoEntrega @story-8.183 @ac-39: sin oficina, uno vencido sale del buzón sin texto y anotado', async () => {
  const m = toy();
  const old = om.leave(m.sdir, { sid: 's1', text: 'indicación vieja', now: Date.now() - 60000, deadlineMs: 10000 });
  const h = hook(m, { env: { TYCON_WAIT_TIMES: 'office.watch_max_ms=1500' } });
  const r = await h.done;
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.err, '');
  assert.deepStrictEqual(inboxFiles(m), []);
  const row = om.readLog(m.sdir).rows.find((x) => x.id === old.id && x.estado === 'no-entregado');
  assert.ok(row, 'quedó anotado');
  assert.strictEqual(row.motivo, 'vencido');
});

test('Vigilante_Apagado_NoArma (8.183 T18, gancho) @story-8.183 @ac-28: con TYCON_OFFICE_MESSAGES=0 no deja candado ni toma nada', async () => {
  const m = toy();
  om.leave(m.sdir, { sid: 's1', text: 'no debería salir', now: Date.now(), deadlineMs: 60000 });
  const r = await hook(m, { env: { TYCON_OFFICE_MESSAGES: '0' } }).done;
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.err, '');
  assert.strictEqual(inboxFiles(m).length, 1);
  assert.ok(!fs.existsSync(om.paths(m.sdir).watcher('s1')));
});

test('T43 Vigilante_SinLaHerramienta_SeVaEnseguida @story-8.183 @ac-40: lanzado por la prueba sale 0 enseguida, sin candado y sin tomar nada', async () => {
  const m = toy();
  om.leave(m.sdir, { sid: 's1', text: 'no debería salir', now: Date.now(), deadlineMs: 60000 });
  const t0 = Date.now();
  const r = await hook(m, { env: { TYCON_OFFICE_WATCH_ANY_PARENT: '' } }).done;
  assert.ok(Date.now() - t0 < 3000, `tardó ${Date.now() - t0} ms`);
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.err, '');
  assert.strictEqual(inboxFiles(m).length, 1);
  assert.ok(!fs.existsSync(om.paths(m.sdir).watcher('s1')));
});

test('T46 Vigilante_SinPantalla_SeVaEnseguida @story-8.183 @ac-40: bajo claude -p o el SDK sale 0 enseguida, sin candado y sin tomar nada', async () => {
  for (const entry of ['sdk-cli', 'sdk-ts', '']) {
    const m = toy();
    om.leave(m.sdir, { sid: 's1', text: 'no debería salir', now: Date.now(), deadlineMs: 60000 });
    const t0 = Date.now();
    const r = await hook(m, { env: { CLAUDE_CODE_ENTRYPOINT: entry } }).done;
    assert.ok(Date.now() - t0 < 3000, `${entry || 'sin la variable'}: tardó ${Date.now() - t0} ms`);
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.err, '');
    assert.strictEqual(inboxFiles(m).length, 1, entry || 'sin la variable');
    assert.ok(!fs.existsSync(om.paths(m.sdir).watcher('s1')));
  }
});

test('T1 Vigilante_EnLaExtension_SeArma @story-8.213 @ac-1 @ac-3: con la entrada de VS Code deja su candado, toma el mensaje y sale 2 con el sobre', async () => {
  const { WAKE_ENTRYPOINTS, wakes } = require(HOOK);
  assert.deepStrictEqual(WAKE_ENTRYPOINTS, ['cli', 'claude-vscode', 'claude-desktop']);
  assert.strictEqual(wakes('claude-vscode'), true);
  const m = toy();
  const h = hook(m, { env: { CLAUDE_CODE_ENTRYPOINT: 'claude-vscode' } });
  assert.ok(await until(() => om.watcherState(m.sdir, 's1').alive), 'el vigilante quedó vivo');
  const left = om.leave(m.sdir, { sid: 's1', text: 'revisá el pedido 12', now: Date.now() });
  const r = await h.done;
  assert.strictEqual(r.code, 2);
  assert.strictEqual(r.err, om.envelope('revisá el pedido 12', { id: left.id }));
  assert.deepStrictEqual(inboxFiles(m), []);
});

test('T-2065 Vigilante_EnLaAppDeEscritorio_SeArma @t-2065: con la entrada de la app de escritorio deja su candado, toma el mensaje y sale 2 con el sobre', async () => {
  const { wakes } = require(HOOK);
  assert.strictEqual(wakes('claude-desktop'), true);
  const m = toy();
  try {
    const h = hook(m, { env: { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' } });
    assert.ok(await until(() => om.watcherState(m.sdir, 's1').alive), 'el vigilante quedó vivo');
    const left = om.leave(m.sdir, { sid: 's1', text: 'mirá el pedido 7', now: Date.now() });
    const r = await h.done;
    assert.strictEqual(r.code, 2);
    assert.strictEqual(r.err, om.envelope('mirá el pedido 7', { id: left.id }));
    assert.deepStrictEqual(inboxFiles(m), []);
  } finally { fs.rmSync(m.home, { recursive: true, force: true }); }
});

test('T2 Vigilante_OtraEntrada_SeVa @story-8.213 @ac-5 @ac-3: con sdk-cli, sdk-ts, vacía u otro editor sale 0 enseguida, sin candado y sin tomar nada', async () => {
  const { wakes } = require(HOOK);
  for (const entry of ['sdk-cli', 'sdk-ts', '', 'claude-otro-editor']) {
    assert.strictEqual(wakes(entry), false, entry || 'sin la variable');
    const m = toy();
    om.leave(m.sdir, { sid: 's1', text: 'no debería salir', now: Date.now(), deadlineMs: 60000 });
    const t0 = Date.now();
    const r = await hook(m, { env: { CLAUDE_CODE_ENTRYPOINT: entry } }).done;
    assert.ok(Date.now() - t0 < 3000, `${entry || 'sin la variable'}: tardó ${Date.now() - t0} ms`);
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.err, '');
    assert.strictEqual(inboxFiles(m).length, 1, entry || 'sin la variable');
    assert.ok(!fs.existsSync(om.paths(m.sdir).watcher('s1')));
  }
});

test('T44 Vigilante_NombreDeLaHerramienta_LoReconoce @story-8.183 @ac-40: los nombres reales del proceso de la herramienta, y no otros', () => {
  const { isToolName } = require(HOOK);
  // la app de escritorio (T-2065): su propia copia de Claude Code, en una carpeta con espacio, con y sin la versión en la ruta
  const app = ['/Users/x/Library/Application Support/Claude/claude-code/2.1.354/b8afcb8ba871/claude.app/Contents/MacOS/claude', '/Users/x/Library/Application Support/Claude/claude-code-fixed/a/claude.app/Contents/MacOS/claude'];
  for (const yes of ['claude', '/usr/local/bin/claude', 'claude bg-spare', '/Users/x/.nvm/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe', ...app]) assert.strictEqual(isToolName(yes), true, yes);
  for (const no of ['node', '/bin/zsh', 'claude-helper', 'myclaude', '']) assert.strictEqual(isToolName(no), false, no);
});

test('Vigilante_SinPlazoPropio_SeVaSolo (8.183 T7, plazo) @story-8.183 @ac-7 @ac-36: pasado su plazo sale 0 y suelta el candado', async () => {
  const m = toy();
  const r = await hook(m, { env: { TYCON_WAIT_TIMES: 'office.watch_max_ms=600' } }).done;
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.err, '');
  assert.strictEqual(om.watcherState(m.sdir, 's1').alive, false);
  assert.ok(!fs.existsSync(om.paths(m.sdir).watcher('s1')));
});

test('toolPid_LaunchedByAnotherSession @T-2875 — con la entrada heredada de la app o de VS Code, una sesión lanzada por otra no tiene a quién despertar', { skip: WIN }, () => {
  const { toolPid } = require(HOOK);
  // de abajo hacia arriba: el padre del gancho es el 100, y el último cuelga del arranque del sistema; `?` no se pudo leer
  const of = (entry, ...names) => toolPid({ entry, pid: 100, read: (pid) => { const i = pid - 100; return names[i] === '?' ? null : { ppid: i + 1 < names.length ? pid + 1 : 1, comm: names[i] }; } });
  const app = ['/Users/x/Library/Application Support/Claude/claude-code/2.1.354/a/claude.app/Contents/MacOS/claude', '/Applications/Claude.app/Contents/Helpers/disclaimer', '/Applications/Claude.app/Contents/MacOS/Claude'];
  const vscode = ['/Users/x/.vscode/extensions/anthropic.claude-code-2.1.354/resources/native-binary/claude', 'Code Helper (Plugin)', 'Code'];
  for (const [entry, session] of [['claude-desktop', app], ['claude-vscode', vscode]]) {
    assert.strictEqual(of(entry, ...session), 100, `${entry}: la sesión de la persona`);
    assert.strictEqual(of(entry, '/bin/zsh', ...session), 101, `${entry}: con una consola en el medio`);
    assert.strictEqual(of(entry, 'claude', '/bin/zsh', ...session), null, `${entry}: claude -p`);
    assert.strictEqual(of(entry, 'claude', 'node', '/bin/sh', 'npm', '/bin/zsh', ...session), null, `${entry}: claude -p desde un guion`);
    assert.strictEqual(of(entry, 'claude'), null, `${entry}: claude -p suelto con nohup`);
    assert.strictEqual(of(entry, session[0], '?'), 100, `${entry}: sin poder leer más arriba, como siempre`);
  }
  // una sesión de fondo corre debajo de los procesos de la misma herramienta, que pudieron heredar la entrada de la app; lo
  // que se lanza desde ella, no
  for (const entry of ['cli', 'claude-desktop', 'claude-vscode']) {
    for (const session of ['claude bg-spare', '/Users/x/.local/share/claude/versions/2.1.354']) {
      for (const host of ['claude bg-pty-host', 'claude bg-pty-h']) assert.strictEqual(of(entry, session, host, 'claude.exe'), 100, `${entry}: ${session} debajo de ${host}`);
      if (entry !== 'cli') assert.strictEqual(of(entry, 'claude', '/bin/zsh', session, 'claude bg-pty-host', 'claude.exe'), null, `${entry}: claude -p desde ${session}`);
    }
  }
  assert.strictEqual(of('claude-desktop', 'node', 'node', 'claude'), null, 'la herramienta no lanzó el gancho');
});

// 🔴 Falla con: mirar sólo la entrada. `claude -p` corrido desde la app espera al gancho de fondo y no termina: acá el
//    vigilante entrega el mensaje que lo espera, y el reintento despierta a la sesión (los dos salen con 2).
test('Nested_RealProcesses @T-2875 — dos procesos de la herramienta, uno adentro del otro: los ganchos de fondo salen 0 sin hacer nada', { skip: WIN }, async (t) => {
  const m = toy();
  t.after(() => fs.rmSync(m.home, { recursive: true, force: true }));
  om.leave(m.sdir, { sid: 's1', text: 'no debería salir', now: Date.now(), deadlineMs: 60000 });
  const claude = path.join(m.home, 'claude');
  fs.symlinkSync(process.execPath, claude);
  // en Mac `ps` da la ruta con que se lanzó; en Linux, el título
  const run = (bin, args) => `process.title = 'claude'; const r = require('child_process').spawnSync(${JSON.stringify(bin)}, ${JSON.stringify(args)}, { stdio: 'inherit' }); process.exit(r.status === null ? 99 : r.status);`;
  for (const [file, event] of [['office-inbox-watch.js', { hook_event_name: 'SessionStart' }], ['provider-retry.js', { hook_event_name: 'StopFailure', error: 'overloaded' }]]) {
    const inner = run(process.execPath, [path.join(path.dirname(HOOK), file)]);
    const env = { ...process.env, HOME: m.home, USERPROFILE: m.home, TYCON_EVAL_SANDBOX: '', TYCON_OFFICE_MESSAGES: '', TYCON_OFFICE_WATCH_ANY_PARENT: '', TYCON_PROVIDER_RETRY: '', TYCON_PROVIDER_RETRY_ANY_PARENT: '', TYCON_PROVIDER_RETRY_SCALE: '0.0001', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', TYCON_WAIT_TIMES: 'office.watch_max_ms=6000' };
    const c = spawn(claude, ['-e', run(claude, ['-e', inner])], { env, stdio: ['pipe', 'ignore', 'pipe'] });
    started.add(c);
    let err = '';
    c.stderr.on('data', (d) => { err += d; });
    c.stdin.end(JSON.stringify({ session_id: 's1', ...event }));
    const code = await new Promise((resolve) => c.on('close', resolve));
    started.delete(c);
    assert.deepStrictEqual([code, err], [0, ''], file);
  }
  assert.strictEqual(inboxFiles(m).length, 1, 'el mensaje sigue en el buzón');
});

test('isToolName_VersionBinary @fix-T-607 — el binario de una versión de Claude Code es la herramienta; un número fuera de su carpeta, no', () => {
  // 🔴 Falla con: reconocer sólo `claude`: la sesión de fondo de 2.1.337 no se despierta con los mensajes de la oficina
  const W = require('../hooks/office-inbox-watch.js');
  for (const c of ['/Users/u/.local/share/claude/versions/2.1.337', 'claude', '/usr/local/bin/claude', 'claude bg-spare', 'C:\\Users\\u\\.local\\share\\claude\\versions\\2.1.337.exe']) assert.strictEqual(W.isToolName(c), true, c);
  for (const c of ['/Users/u/otro/versions/2.1.337', '2.1.337', 'node', '/Applications/Claude.app/Contents/MacOS/Claude']) assert.strictEqual(W.isToolName(c), false, c);
});

