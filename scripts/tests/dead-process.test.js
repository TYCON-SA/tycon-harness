'use strict';
/**
 * dead-process.test.js — el candado del arnés que deja un proceso cortado a propósito (`disownCutLock` de
 * lib/dead-process.js): queda a nombre de un número que no existe sólo si es del que se cortó y ése murió.
 *
 * Lo que no se puede perder: con el número del cortado en manos de otro programa (Windows los reusa enseguida), la
 * operación siguiente toma el candado; con el cortado vivo, o con el candado de otro, la ayuda falla y no toca nada.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { DEAD_PID, deadPid, disownCutLock, ownProcesses, startOf } = require('./lib/dead-process.js');
const lock = require('../setup/harness/lock.js');

const LIB = path.join(__dirname, 'lib', 'dead-process.js');
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'dead-process-'));
const started = ownProcesses();
test.after(async () => { await started.stop(); fs.rmSync(BASE, { recursive: true, force: true }); });

const TAKE = 'una-toma';
let n = 0;
/** Un programa vivo, que arranca ahora. */
const alive = () => started.child(spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true }));
/** Un candado a nombre de `pid`, tomado `agoMs` antes de ahora. */
function lockOf(pid, { agoMs = 0, token = TAKE } = {}) {
  n += 1;
  const dir = path.join(BASE, `caso-${n}`, 'harness.lock');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pid'), `${pid}\n${os.hostname()}\n${token}\n`);
  // stable-data: la hora del candado se compara con la de arranque de un proceso de verdad; no se afirma ninguna fecha
  const at = new Date(Date.now() - agoMs);
  fs.utimesSync(dir, at, at);
  return dir;
}
const textOf = (dir) => fs.readFileSync(path.join(dir, 'pid'), 'utf8');
const acquire = (dir) => lock.acquire(path.dirname(dir), { lockDir: dir, env: {} });

test('T1 ReusedNumber_NextOperationTakesTheLock — el número del cortado lo tiene un programa que arrancó después', () => {
  const other = alive();
  const dir = lockOf(other.pid, { agoMs: 60000 });
  const before = acquire(dir);
  assert.strictEqual(before.ok, false, 'el candado ya no confunde al programa ajeno con su dueño: esta ayuda sobra');
  assert.match(before.reason, /vive/);
  const { mtimeMs } = fs.statSync(dir);
  assert.strictEqual(disownCutLock(dir, { pid: other.pid, token: TAKE }), DEAD_PID);
  assert.strictEqual(fs.statSync(dir).mtimeMs, mtimeMs, 'cambió la hora en que se tomó el candado');
  assert.strictEqual(textOf(dir), `${DEAD_PID}\n${os.hostname()}\n${TAKE}\n`);
  const after = acquire(dir);
  assert.strictEqual(after.ok, true, JSON.stringify(after));
  assert.deepStrictEqual(after.reclaimed, { pid: DEAD_PID });
  assert.strictEqual(other.exitCode, null, 'cortó el programa ajeno');
});

test('T2 CutOwner_ConfirmedDead — el cortado murió', () => {
  const child = spawnSync(process.execPath, ['-e', ''], { windowsHide: true });
  const dir = lockOf(child.pid);
  assert.strictEqual(disownCutLock(dir, { pid: child.pid, token: TAKE }), DEAD_PID);
});

test('T3 OwnerStillAlive_FailsAndLeavesTheLock — el corte no lo mató', () => {
  const owner = alive();
  // tomado después de que arrancó: es su dueño
  const dir = lockOf(owner.pid, { agoMs: -60000 });
  const text = textOf(dir);
  assert.throws(() => disownCutLock(dir, { pid: owner.pid, token: TAKE, waitMs: 1500 }), /sigue vivo después del corte/);
  assert.strictEqual(textOf(dir), text);
});

/** La hora a la que se toma el candado de `pid`, en milisegundos del reloj, en vez de «hace tanto». */
const lockAt = (pid, at) => lockOf(pid, { agoMs: Date.now() - at });

test('T7 ReusedNumberRightAfterTheLock — el ajeno arrancó 50 ms después de que se tomó el candado', { skip: process.platform === 'darwin' && 'la Mac da la hora de arranque en segundos enteros (T9)' }, () => {
  // reloj: lejos del principio del segundo, para que una hora de arranque redondeada a segundos quede antes del candado
  while (Date.now() % 1000 < 400 || Date.now() % 1000 > 600) { /* menos de un segundo */ }
  const taken = Date.now() - 50;
  const other = alive();
  const dir = lockAt(other.pid, taken);
  assert.strictEqual(disownCutLock(dir, { pid: other.pid, token: TAKE, waitMs: 1500 }), DEAD_PID);
});

test('T8 OwnerAlive_TookTheLockRightAfterStarting — el dueño lo tomó 50 ms después de arrancar: falla y no lo toca', () => {
  const owner = alive();
  const dir = lockAt(owner.pid, Date.now() + 50);
  const text = textOf(dir);
  assert.throws(() => disownCutLock(dir, { pid: owner.pid, token: TAKE, waitMs: 1500 }), /sigue vivo después del corte/);
  assert.strictEqual(textOf(dir), text);
});

test('T9 SameSecondOnMac_FailsAndLeavesTheLock — con el segundo entero no se sabe quién fue primero', { skip: process.platform !== 'darwin' && 'sólo en una Mac' }, () => {
  const someone = alive();
  const dir = lockAt(someone.pid, startOf(someone.pid).at + 500);
  const text = textOf(dir);
  assert.throws(() => disownCutLock(dir, { pid: someone.pid, token: TAKE, waitMs: 1500 }), /sigue vivo después del corte/);
  assert.strictEqual(textOf(dir), text);
});

test('T4 LockOfAnother_FailsAndLeavesTheLock — otro número, otra toma del mismo número, o ningún candado', () => {
  const dir = lockOf(deadPid());
  const text = textOf(dir);
  assert.throws(() => disownCutLock(dir, { pid: 4, token: TAKE }), /no de la toma del que cortó la prueba/);
  assert.throws(() => disownCutLock(dir, { pid: DEAD_PID, token: 'otra-toma' }), /no de la toma del que cortó la prueba/);
  assert.strictEqual(textOf(dir), text);
  assert.throws(() => disownCutLock(path.join(BASE, 'no-hay'), { pid: 4 }), /no dejó un candado legible/);
});

test('T5 StartOf — la hora de arranque de un proceso vivo, y por qué no la hay para uno que no existe', () => {
  const own = startOf(process.pid);
  // reloj: la hora de arranque de este proceso, contra la que dice el sistema; `ps` no da las fracciones de segundo
  const real = Date.now() - process.uptime() * 1000;
  assert.ok(own.at !== null && Math.abs(own.at - real) < 5000, own.why || `${own.at} contra ${real}`);
  const none = startOf(deadPid());
  assert.strictEqual(none.at, null);
  assert.match(none.why, /no dijo cuándo arrancó/);
});

test('T6 CommandLine — owner, run y disown, como los usan las suites de consola', () => {
  const cli = (...args) => spawnSync(process.execPath, [LIB, ...args], { encoding: 'utf8', windowsHide: true });
  const pidFile = path.join(BASE, 'cortado.pid');
  const script = path.join(BASE, 'toma-y-muere.js');
  const dir = path.join(BASE, 'linea', 'harness.lock');
  fs.writeFileSync(script, `const L = require(${JSON.stringify(path.join(__dirname, '..', 'setup', 'harness', 'lock.js'))});
L.acquire(process.argv[2], { lockDir: process.argv[3], env: {} }); process.exit(137);\n`);
  assert.strictEqual(cli('run', pidFile, script, path.dirname(dir), dir).status, 137);
  const pid = fs.readFileSync(pidFile, 'utf8').trim();
  const [owner, token] = cli('owner', dir).stdout.trim().split(' ');
  assert.strictEqual(owner, pid, 'run no anotó el número del que tomó el candado');
  const wrong = cli('disown', dir, '4', '-');
  assert.strictEqual(wrong.status, 1);
  assert.match(wrong.stderr, /no de la toma del que cortó la prueba/);
  const r = cli('disown', dir, pid, token);
  assert.deepStrictEqual([r.status, r.stdout.trim()], [0, String(DEAD_PID)], r.stderr);
  assert.strictEqual(acquire(dir).ok, true);
  const none = cli('owner', path.join(BASE, 'no-hay'));
  assert.deepStrictEqual([none.status, none.stdout], [0, '']);
});

// MEDICIÓN (T-2854): sale en el commit siguiente. Da rojo a propósito en Linux, para que la CI muestre lo medido
test('T99 MEDICIÓN en Linux', { skip: process.platform !== 'linux' }, async () => {
  const out = [];
  const say = (x) => out.push(x);
  const sh = (cmd) => String(spawnSync('bash', ['-c', cmd], { encoding: 'utf8' }).stdout || '').trim();
  const nap = (ms) => new Promise((r) => setTimeout(r, ms));
  const HZ = Number(sh('getconf CLK_TCK')) || 100;
  const uptimeMs = () => Number(fs.readFileSync('/proc/uptime', 'utf8').split(' ')[0]) * 1000;
  const exact = (pid) => {
    const now = Date.now();
    const up = uptimeMs();
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return now - up + (Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]) * 1000) / HZ;
  };
  say(`${sh('ps --version')} · CLK_TCK ${HZ} · ${sh('grep btime /proc/stat')} · arranque real de la máquina ${((Date.now() - uptimeMs()) / 1000).toFixed(3)}`);
  // 1) la hora que da cada fuente, contra la real (entre `before` y `after`), y si cambia al volver a preguntar
  const rows = await Promise.all(Array.from({ length: 200 }, async (_, i) => {
    await nap(i * 37);
    const before = Date.now();
    const c = alive();
    const after = Date.now();
    const ps = startOf(c.pid).at;
    const proc = exact(c.pid);
    await nap(4000);
    const row = { before, after, ps, proc, ps2: startOf(c.pid).at, proc2: exact(c.pid) };
    c.kill('SIGKILL');
    return row;
  }));
  const stats = (xs) => { const s = [...xs].sort((a, b) => a - b); return `mín ${s[0].toFixed(0)}, mediana ${s[s.length >> 1].toFixed(0)}, máx ${s[s.length - 1].toFixed(0)}`; };
  say(`ps menos la real (ms): ${stats(rows.map((r) => r.ps - r.before))}`);
  say(`/proc menos la real (ms): ${stats(rows.map((r) => r.proc - r.before))}; lanzar tardó ${stats(rows.map((r) => r.after - r.before))}`);
  say(`a los 4 s, la hora de ps cambió en ${rows.filter((r) => r.ps !== r.ps2).length} de ${rows.length}; la de /proc se movió ${stats(rows.map((r) => r.proc2 - r.proc))}`);
  // 2) el candado tomado `lag` ms antes de que arranque el ajeno: cuántas veces lo toma por el dueño
  for (const lag of [50, 500, 1000, 1200, 1400, 1700, 2000, 2500]) {
    say(`candado ${lag} ms antes: con ps lo toma por el dueño ${rows.filter((r) => r.ps <= r.before - lag).length} de ${rows.length}; con /proc, ${rows.filter((r) => r.proc <= r.before - lag).length}`);
  }
  // 3) el caso T15 de verdad, varias veces a la vez
  for (let vuelta = 1; vuelta <= 2; vuelta++) {
    const runs = await Promise.all(Array.from({ length: 6 }, () => new Promise((resolve) => {
      const c = started.child(spawn('bash', [path.join(__dirname, 'harness-failures.test.sh'), '--only', 'T15'], { stdio: ['ignore', 'pipe', 'pipe'] }));
      let text = '';
      c.stdout.on('data', (d) => { text += d; });
      c.stderr.on('data', (d) => { text += d; });
      c.on('close', (code) => resolve({ code, text }));
    })));
    say(`T15, vuelta ${vuelta}: ${runs.filter((r) => r.code !== 0).length} rojos de ${runs.length}`);
    for (const r of runs) say(`   sale ${r.code}: ${(r.text.split('\n').filter((l) => /MAL/.test(l))[0] || 'en verde').slice(0, 600)}`);
  }
  assert.fail(`\n${out.join('\n')}`);
});
