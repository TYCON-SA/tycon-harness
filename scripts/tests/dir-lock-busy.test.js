'use strict';
/**
 * dir-lock-busy.test.js — dos programas piden el mismo candado a la vez y el sistema contesta EPERM.
 *
 * Seis programas toman su candado creando una carpeta. En Windows, crearla mientras otro proceso la termina de borrar da
 * EPERM por un momento, no «ya existe»: eso es un candado ocupado, no una falla. Cada caso corre el programa de verdad y
 * prueba dos cosas: con EPERM pasajero, espera y toma el candado; con EPERM permanente (falta el permiso), hace lo que
 * hace sin poder usar su candado: decir el error, o seguir sin él.
 *
 * El error se pone a mano y la espera corre con un reloj simulado, en este proceso: no lanza procesos a competir ni
 * depende de la carga. Sin red.
 *
 * stable-data: la edad de un candado se mide contra la hora actual, con fechas relativas a ella (un día atrás).
 *
 * Correr: node --test scripts/tests/dir-lock-busy.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const load = (...p) => require(path.join(SCRIPTS, ...p));
const LOCK = load('setup', 'harness', 'lock.js');
const { stateDir } = load('setup', 'harness', 'tycon-home.js');
const { ponerCarpetaPersonal } = load('..', 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js');
const DAY = 24 * 60 * 60 * 1000;

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dir-lock-busy-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let serial = 0;
const newDir = () => { const d = path.join(tmp, `c${++serial}`); fs.mkdirSync(d); return d; };

/**
 * Los primeros `times` intentos de crear la carpeta `lock` dan EPERM; las demás carpetas se crean como siempre. Devuelve
 * cuántos intentos hubo. La plataforma es Windows y la espera corre con un reloj simulado.
 */
function denyLock(t, lock, times) {
  const real = { mkdir: fs.mkdirSync, wait: { ...LOCK.forTests } };
  const seen = { tries: 0 };
  let clock = 0;
  Object.assign(LOCK.forTests, { platform: () => 'win32', now: () => clock, nap: (ms) => { clock += ms; } });
  fs.mkdirSync = (p, ...rest) => {
    if (path.resolve(String(p)) !== path.resolve(lock)) return real.mkdir(p, ...rest);
    seen.tries += 1;
    if (seen.tries <= times) throw Object.assign(new Error(`EPERM: operation not permitted, mkdir '${p}'`), { code: 'EPERM' });
    return real.mkdir(p, ...rest);
  };
  t.after(() => { fs.mkdirSync = real.mkdir; Object.assign(LOCK.forTests, real.wait); });
  return seen;
}

/** Una casa de prueba para lo que dure el caso: el aviso de espera toma de ahí su carpeta. */
function withHome(t, home) {
  const back = ponerCarpetaPersonal(home);
  const own = process.env.TYCON_HOME;
  delete process.env.TYCON_HOME;
  t.after(() => { back(); if (own !== undefined) process.env.TYCON_HOME = own; });
}

const held = (lock) => fs.existsSync(lock);
const pidIn = (lock) => fs.readFileSync(path.join(lock, 'pid'), 'utf8');

// Por programa: `setup` arma el lugar y devuelve su candado y cómo pedirlo; `taken` comprueba que lo tomó, y `denied`, lo
// que hace cuando el permiso falta de verdad.
const PROGRAMS = [
  {
    name: 'board-core.js',
    setup: () => {
      const board = load('tools', 'office', 'board-core.js');
      const sdir = newDir();
      return { lock: path.join(sdir, 'coordination', 'tablero.lock'), ask: () => board.add(sdir, ['corto=c', 'titulo=Fila', 'estado=espera']) };
    },
    taken: ({ ask, lock }) => { const r = ask(); assert.strictEqual(r.code, 0, JSON.stringify(r.lines)); assert.ok(!held(lock), 'y lo suelta'); },
    denied: ({ ask }) => assert.throws(ask, { code: 'EPERM' }),
  },
  {
    name: 'work-slots.js',
    setup: () => {
      const slots = load('tools', 'work-slots.js');
      const repo = newDir();
      const r = spawnSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', repo], { encoding: 'utf8' });
      assert.strictEqual(r.status, 0, r.stderr);
      // el repo no es un puesto: soltarlo toma el candado, lo mira y lo dice sin tocar nada
      return { lock: path.join(repo, '.git', 'tycon-slots.lock'), ask: () => slots.release({ slot: repo, home: newDir() }) };
    },
    taken: ({ ask, lock }) => { assert.match(ask().message, /no es un puesto/); assert.ok(!held(lock), 'y lo suelta'); },
    denied: ({ ask }) => { const r = ask(); assert.strictEqual(r.ok, false); assert.match(r.message, /candado de los puestos \(EPERM\)/); },
  },
  {
    name: 'wait-notice.js',
    setup: (t) => {
      const home = newDir();
      withHome(t, home);
      const base = path.join(stateDir(home), 'wait-notice');
      const lock = path.join(base, 'shared.lock');
      const log = () => { try { return fs.readFileSync(path.join(base, 'log.jsonl'), 'utf8'); } catch { return ''; } };
      return { lock, log, ask: () => load('hooks', 'wait-notice.js').withSharedLock(() => (held(lock) ? 'con candado' : 'sin candado')) };
    },
    taken: ({ ask, lock, log }) => { assert.strictEqual(ask(), 'con candado'); assert.ok(!held(lock), 'y lo suelta'); assert.strictEqual(log(), ''); },
    denied: ({ ask, log }) => { assert.strictEqual(ask(), 'sin candado', 'avisa igual'); assert.match(log(), /"lock-timeout","code":"EPERM"/, 'y anota por qué'); },
  },
  {
    name: 'temp-sweep.js',
    setup: () => { const lock = path.join(newDir(), 'temp-sweep.lock'); return { lock, ask: () => load('hooks', 'temp-sweep.js').takeLock(lock) }; },
    taken: ({ ask, lock }) => { assert.strictEqual(ask(), true); assert.ok(held(lock), 'barre con el candado puesto'); },
    denied: ({ ask, lock }) => { assert.strictEqual(ask(), true, 'barre igual'); assert.ok(!held(lock)); },
  },
  {
    name: 'install-third-party.js',
    setup: () => { const lock = path.join(newDir(), 'third-party.lock'); return { lock, ask: () => load('publishing', 'install-third-party.js').takeLock(lock) }; },
    taken: ({ ask, lock }) => { assert.strictEqual(ask(), true); assert.strictEqual(pidIn(lock), String(process.pid)); },
    denied: ({ ask }) => assert.throws(ask, { code: 'EPERM' }),
  },
  {
    name: 'quick-suite-run.js',
    setup: () => { const dir = newDir(); return { lock: path.join(dir, 'quick-suite.lock'), ask: () => load('lib', 'quick-suite-run.js').takeLock(dir) }; },
    taken: ({ ask, lock }) => { assert.strictEqual(ask(), null); assert.strictEqual(pidIn(lock), String(process.pid)); },
    denied: ({ ask }) => assert.throws(ask, { code: 'EPERM' }),
  },
];

for (const p of PROGRAMS) {
  // 🔴 Falla con: crear la carpeta del candado con `fs.mkdirSync` y tomar por falla todo lo que no sea «ya existe»
  test(`DirLock_BeingDeletedByAnother_WaitsAndTakesIt [${p.name}] — el candado que otro termina de borrar se espera y se toma`, (t) => {
    const place = p.setup(t);
    const seen = denyLock(t, place.lock, 3);
    p.taken(place);
    assert.strictEqual(seen.tries, 4, 'tres intentos con EPERM y el que lo toma');
  });

  // 🔴 Falla con: esperar para siempre, o callar el permiso que falta donde el programa lo dice
  test(`DirLock_PermissionMissing_SameAsWithoutLock [${p.name}] — si el permiso falta de verdad, hace lo que hace sin poder usar el candado`, (t) => {
    const place = p.setup(t);
    denyLock(t, place.lock, Infinity);
    p.denied(place);
  });
}

// 🔴 Falla con: entrar sin mirar que `mkdirExclusive` contestó que la carpeta ya estaba
for (const p of PROGRAMS.filter((x) => ['board-core.js', 'wait-notice.js'].includes(x.name))) {
  test(`DirLock_HeldByAnother_WaitsForRelease [${p.name}] — con el candado de otro, espera a que lo suelte y recién ahí entra`, (t) => {
    const place = p.setup(t);
    fs.mkdirSync(place.lock, { recursive: true });
    const real = fs.statSync;
    let looks = 0;
    // el otro lo suelta después de que este programa lo mire dos veces
    fs.statSync = (f, ...rest) => {
      const r = real(f, ...rest);
      if (path.resolve(String(f)) === path.resolve(place.lock) && ++looks === 2) fs.rmdirSync(place.lock);
      return r;
    };
    t.after(() => { fs.statSync = real; });
    p.taken(place);
    assert.strictEqual(looks, 2, 'miró el candado hasta que el otro lo soltó');
  });

  test(`DirLock_LeftByADeadOne_IsTaken [${p.name}] — un candado vencido se saca y se toma`, (t) => {
    const place = p.setup(t);
    fs.mkdirSync(place.lock, { recursive: true });
    const old = new Date(Date.now() - DAY);
    fs.utimesSync(place.lock, old, old);
    p.taken(place);
  });
}

// 🔴 Falla con: volver a empezar cada vez que el candado viejo no se deja borrar o mirar, sin pausa ni plazo
for (const [what, broken] of [['borrar', 'rmdirSync'], ['mirar', 'statSync']]) {
  test(`BoardLock_StaleCannotBeCleared_GivesUpInTime [${broken}] — un candado viejo que no se deja ${what} no lo deja girando: espera con pausas y sale al vencer el plazo`, (t) => {
    const { lock, ask } = PROGRAMS.find((p) => p.name === 'board-core.js').setup(t);
    fs.mkdirSync(lock, { recursive: true });
    const old = new Date(Date.now() - DAY);
    fs.utimesSync(lock, old, old);
    const isLock = (p) => path.resolve(String(p)) === path.resolve(lock);
    const start = Date.now();
    let clock = start;
    let tries = 0;
    t.mock.method(Date, 'now', () => clock);
    t.mock.method(Atomics, 'wait', (_a, _i, _v, ms) => { clock += ms; return 'timed-out'; });
    const real = { mkdir: fs.mkdirSync, broken: fs[broken] };
    t.mock.method(fs, 'mkdirSync', (p, ...rest) => {
      if (isLock(p) && ++tries > 1000) throw new Error('gira sin pausa: 1000 intentos y el plazo no venció');
      return real.mkdir(p, ...rest);
    });
    t.mock.method(fs, broken, (p, ...rest) => {
      if (isLock(p)) throw Object.assign(new Error(`EACCES: permission denied '${p}'`), { code: 'EACCES' });
      return real.broken(p, ...rest);
    });
    const r = ask();
    assert.strictEqual(r.code, 2, JSON.stringify(r.lines));
    assert.match(r.lines[0], /más de 5 s: volvé a correrlo/);
    assert.ok(clock - start >= 5000, `esperó el plazo entero antes de salir (${clock - start} ms)`);
    assert.ok(held(lock), 'no saca un candado que no pudo tomar');
  });
}

// 🔴 Falla con: leer la edad del candado después del pid: sin pid, la edad queda en cero y el candado no vence nunca
test('ThirdPartyLock_WithoutPid_ExpiresByAge — un candado que quedó sin pid se toma pasado su plazo, y uno recién creado no', () => {
  const { takeLock } = load('publishing', 'install-third-party.js');
  const lock = path.join(newDir(), 'third-party.lock');
  fs.mkdirSync(lock);
  assert.strictEqual(takeLock(lock), false, 'recién creado: otro lo está tomando');
  const old = new Date(Date.now() - DAY);
  fs.utimesSync(lock, old, old);
  assert.strictEqual(takeLock(lock), true, 'de hace un día y sin pid: quien lo creó murió');
  assert.strictEqual(pidIn(lock), String(process.pid));
});

// 🔴 Falla con: cargar lock.js sin prever que falte: el arranque diría que la suite rápida falló, y no corrió
test('QuickSuite_CopyWithoutSetup_TakesTheLockAndRuns — una copia del arnés sin scripts/setup corre la suite rápida', (t) => {
  const base = newDir();
  withHome(t, newDir());
  fs.cpSync(path.join(SCRIPTS, 'lib'), path.join(base, 'scripts', 'lib'), { recursive: true });
  const watch = path.join(base, 'watched');
  const state = path.join(base, 'state');
  const suite = path.join(watch, 'one.test.js');
  fs.mkdirSync(watch);
  fs.writeFileSync(suite, "require('node:test')('one', () => {});\n");
  const run = () => spawnSync(process.execPath, [path.join(base, 'scripts', 'lib', 'quick-suite-run.js'), '--state-dir', state, '--watch', watch, suite], { encoding: 'utf8', timeout: 60000 });
  const lock = path.join(state, 'quick-suite.lock');

  fs.mkdirSync(lock, { recursive: true });
  fs.writeFileSync(path.join(lock, 'pid'), String(process.pid)); // un proceso vivo: este
  const busy = run();
  assert.strictEqual(busy.status, 0, busy.stderr);
  assert.ok(!held(path.join(state, 'quick-suite-ok')), 'con el candado de otro, no corre');

  fs.rmSync(lock, { recursive: true });
  const free = run();
  assert.strictEqual(free.status, 0, free.stderr);
  assert.ok(held(path.join(state, 'quick-suite-ok')), 'corrió y quedó anotada en verde');
  assert.ok(!held(lock), 'y suelta el candado');
});

// El renombre que guarda el tablero: en Windows, con la oficina leyendo el tablero, renombrar encima de él da EPERM un
// momento. Mismo mecanismo que el candado: los primeros `times` renombres hacia `target` dan EPERM, en la plataforma
// `platform` y con el reloj simulado de lock.js
function denyRename(t, target, times, platform = 'win32') {
  const real = { rename: fs.renameSync, wait: { ...LOCK.forTests } };
  const seen = { tries: 0, clock: 0 };
  Object.assign(LOCK.forTests, { platform: () => platform, now: () => seen.clock, nap: (ms) => { seen.clock += ms; } });
  fs.renameSync = (from, to, ...rest) => {
    if (path.resolve(String(to)) !== path.resolve(target)) return real.rename(from, to, ...rest);
    seen.tries += 1;
    if (seen.tries <= times) throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}' -> '${to}'`), { code: 'EPERM' });
    return real.rename(from, to, ...rest);
  };
  t.after(() => { fs.renameSync = real.rename; Object.assign(LOCK.forTests, real.wait); });
  return seen;
}
const boardPlace = () => {
  const board = load('tools', 'office', 'board-core.js');
  const sdir = newDir();
  const dir = path.join(sdir, 'coordination');
  return { dir, add: (titulo) => board.add(sdir, ['corto=c', `titulo=${titulo}`, 'estado=espera']) };
};
const snapshot = (dir) => Object.fromEntries(fs.readdirSync(dir).filter((f) => !f.endsWith('.lock')).sort().map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));

// 🔴 Falla con: renombrar una sola vez, sin reintento: el guardado sale con EPERM aunque el archivo se libere enseguida
for (const target of ['tablero.json', 'tablero-numeros.json', 'tablero-huella.json']) {
  test(`BoardRename_HeldByAReader_RetriesAndSaves [${target}] — en Windows, el renombre que choca dos veces con quien lee se reintenta y el tablero se guarda`, (t) => {
    const { dir, add } = boardPlace();
    assert.strictEqual(add('Primera').code, 0);
    const seen = denyRename(t, path.join(dir, target), 2);
    const r = add('Segunda');
    assert.strictEqual(r.code, 0, JSON.stringify(r.lines));
    assert.strictEqual(seen.tries, 3, 'dos con EPERM y el que entra');
    const rows = JSON.parse(fs.readFileSync(path.join(dir, 'tablero.json'), 'utf8')).pendientes.map((p) => p.titulo);
    assert.deepStrictEqual(rows.sort(), ['Primera', 'Segunda']);
    assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), [], 'no deja temporales');
  });
}

// 🔴 Falla con: reintentar para siempre, o tapar el error: si el archivo no se libera, el guardado dice el error de hoy y
// el tablero y el contador quedan como estaban
test('BoardRename_AlwaysHeld_SameErrorAsToday — en Windows, si el renombre sigue chocando pasado el tope, sale el EPERM y no se guarda nada', (t) => {
  const { dir, add } = boardPlace();
  assert.strictEqual(add('Primera').code, 0);
  const before = snapshot(dir);
  const seen = denyRename(t, path.join(dir, 'tablero.json'), Infinity);
  assert.throws(() => add('Segunda'), { code: 'EPERM' });
  assert.ok(seen.clock >= LOCK.WIN_EPERM_RETRY_MS, `esperó el tope entero (${seen.clock} ms)`);
  assert.ok(seen.tries < 100, `con pausas, no girando (${seen.tries} intentos)`);
  assert.deepStrictEqual(snapshot(dir), before, 'el tablero, el contador y la huella quedan como estaban, sin temporales');
});

// 🔴 Falla con: reintentar también fuera de Windows: ahí un EPERM es un permiso que falta, y esperarlo sólo demora el error
test('BoardRename_NotWindows_NoRetry — fuera de Windows el primer EPERM sale enseguida, como hoy', (t) => {
  const { dir, add } = boardPlace();
  assert.strictEqual(add('Primera').code, 0);
  const seen = denyRename(t, path.join(dir, 'tablero.json'), 1, 'darwin');
  assert.throws(() => add('Segunda'), { code: 'EPERM' });
  assert.strictEqual(seen.tries, 1, 'un solo intento');
  assert.strictEqual(seen.clock, 0, 'sin esperar');
});
