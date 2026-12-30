'use strict';
/**
 * held-file.test.js — lib/held-file.js y los candados que la usan. En Windows, un archivo que otro proceso está soltando
 * contesta EPERM, EACCES o EBUSY aunque el permiso esté: quien al tomar un candado espera sólo EEXIST, abandona.
 *
 *   T1 Pieza_EsperaSoloEnWindows — reintenta con pausa hasta el tope y tira el error de verdad; afuera, un solo intento
 *   T2 Candados_LoEstanSoltando_Esperan — cada candado, con los tres códigos: lo toma, hace lo suyo y lo suelta
 *   T3 Candados_NoSeLiberan_TerminanYLoDicen — ninguno gira sin fin: cada uno llega a su tope y nombra el código
 *   T4 Candados_FueraDeWindows_EnElActo — ahí es un permiso que falta: un solo intento, y se dice
 *   T5 Candados_NoSeDejanSoltar_Reintentan — soltarlo también espera: uno que queda puesto traba a los demás
 *   T6 Archivos_ConUnLector_SeEscriben — el archivo que otro está leyendo se cambia igual, y la firma se agrega una vez
 *   T8 a T10 — la apertura de la oficina que murió recién, y el candado propio o ajeno que no se deja mirar
 *
 * La plataforma se cambia con `forTests` y la falla se inyecta en `fs`: corre igual en los tres sistemas. Cada falla
 * inyectada adelanta el reloj, así los topes de hasta 15 s no se esperan de verdad.
 *
 * stable-data: el reloj sólo mide topes de espera; ningún resultado depende de la fecha.
 */
const GUARD = require('./lib/real-home-guard.js');
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SKILL_LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const HELD = require(path.join(SKILL_LIB, 'held-file.js'));
const { stateDir } = require(path.join(SKILL_LIB, 'state-dir.js'));
const LOG = require(path.join(ROOT, 'scripts', 'lib', 'signature-log.js'));
const LIST = require(path.join(ROOT, 'scripts', 'lib', 'signature-list.js'));
const TIMES = require(path.join(SKILL_LIB, 'suite-times.js'));
const FIRST = require(path.join(SKILL_LIB, 'first-story.js'));
const RISK = require(path.join(SKILL_LIB, 'risk-by-content.js'));
const TAKE = require(path.join(SKILL_LIB, 'adhoc-take.js'));
const LINK = require(path.join(ROOT, 'scripts', 'tools', 'office', 'site-link.js'));
const BOARD = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board-remote.js'));
const OFFICE = require(path.join(ROOT, 'scripts', 'tools', 'office.js'));
const COORD = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));

const CODES = ['EPERM', 'EACCES', 'EBUSY'];
const dirs = [];
const servers = [];
test.after(() => {
  for (const s of servers) s.close();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

/** Una casa nueva: `{ home, sdir }`, con la carpeta de estado creada. */
function house() {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'held-file-')));
  dirs.push(home);
  const sdir = stateDir(home);
  fs.mkdirSync(path.join(sdir, 'office'), { recursive: true });
  return { home, sdir };
}

/**
 * Corre `body` con la plataforma `platform` y con `fs[method]` sobre `target` fallando con `code` las primeras `times`
 * veces. A los mil intentos la falla se va: uno que gira sin pausa ni tope da rojo por la cuenta y no cuelga la suite.
 */
async function holding(t, { method, target, code, times, platform = 'win32' }, body) {
  const real = fs[method];
  const clock = Date.now.bind(Date);
  const seen = { tries: 0 };
  let ahead = 0;
  const mocks = [
    t.mock.method(Date, 'now', () => clock() + ahead),
    t.mock.method(fs, method, (...args) => {
      if (args[0] !== target) return real(...args);
      seen.tries += 1;
      if (seen.tries > Math.min(times, 1000)) return real(...args);
      ahead += times === Infinity ? 600 : 100;
      throw Object.assign(new Error(`${code}: tomado`), { code });
    }),
  ];
  const before = HELD.forTests.platform;
  HELD.forTests.platform = () => platform;
  try { seen.value = await body(); } catch (e) { seen.error = e; } finally {
    HELD.forTests.platform = before;
    for (const m of mocks) m.mock.restore();
  }
  seen.says = `${seen.error ? `${seen.error.code} ${seen.error.message}` : ''} ${JSON.stringify(seen.value) || ''}`;
  return seen;
}

const DESIGNATION = { name: 'relay-designation', ts: '2026-06-01T12:00:00.000Z', sesion: 's1' };
const ENTRY = { origen: 'gate', repo: 'r', workers: 1, nucleos: 1, carga: 0, wallMs: 1, suites: [{ s: 'a', ms: 1, exit: 0 }] };

/** Una oficina que contesta como la del candado: `openLive` la reusa y no lanza ninguna. */
async function liveOffice(sdir) {
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ pid: process.pid })); });
  servers.push(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  fs.writeFileSync(path.join(sdir, 'office', 'server.json'), JSON.stringify({ pid: process.pid, port: server.address().port, token: 'x' }));
}

// cada candado: dónde vive, con qué se toma y se suelta, qué lo usa y cómo se sabe que lo usó
const LOCKS = [
  { name: 'el registro de firmas', lock: (h) => path.join(h.sdir, 'signatures-converted.lock'), take: 'openSync', drop: 'rmSync',
    prepare: (h) => fs.writeFileSync(path.join(h.sdir, 'gates.log'), `${JSON.stringify(DESIGNATION)}\n`),
    use: (h) => LOG.convertirSucesos(h.sdir), done: (v) => v.convertidos === 1 },
  { name: 'la lista de firmas', lock: (h) => LIST.candado(h.home), take: 'mkdirSync', drop: 'rmdirSync',
    use: (h) => LIST.conCandado(h.home, () => 'adentro'), done: (v) => v === 'adentro' },
  { name: 'el registro de tiempos', lock: (h) => path.join(h.sdir, 'tiempos.jsonl.lock'), take: 'openSync', drop: 'rmSync',
    use: (h) => TIMES.append(TIMES.entryOf(ENTRY), path.join(h.sdir, 'tiempos.jsonl')), done: (v) => v.ok },
  { name: 'la oferta de la primera historia', lock: (h) => path.join(h.sdir, 'first-story.lock'), take: 'writeFileSync', drop: 'rmSync',
    prepare: (h) => fs.writeFileSync(path.join(h.sdir, 'harness-state.json'), JSON.stringify({ first_install: { fresh: true } })),
    use: (h) => FIRST.afterClose({ home: h.home, env: {}, marker: { storyId: '1.1' }, tree: null }), done: (v) => v.warn === null },
  { name: 'el juicio de un cambio', lock: (h) => path.join(h.sdir, 'risk-by-content', 'en-curso', 'h1.lock'), take: 'writeFileSync', drop: 'rmSync',
    use: (h) => { const drop = RISK.tomarCandado(h.sdir, 'h1', 1000); if (drop) drop(); return Boolean(drop); }, done: (v) => v === true },
  { name: 'la toma de un camino corto', lock: (h) => TAKE.candadoDe(h.sdir, 'vieja'), take: 'writeFileSync', drop: 'unlinkSync',
    use: (h) => TAKE.tomarTrabajo({ stateDir: h.sdir, propio: 'nueva', viejo: 'vieja', via: 'cadena' }), done: (v) => /no tiene un camino corto/.test(v.motivo) },
  { name: 'la cola del tablero', lock: (h) => BOARD.files(h.sdir).candado, take: 'openSync', drop: 'unlinkSync',
    prepare: (h) => LINK.writeLinkState(h.sdir, 'aprobada'),
    use: (h) => BOARD.drain(h.sdir, 'http://127.0.0.1:9', { zona: 'UTC' }), done: (v) => Array.isArray(v.lines) && !/otro proceso/.test(v.corte || '') },
  { name: 'el pedido de alta', lock: (h) => path.join(h.sdir, 'office', 'site-enroll.claim'), take: 'openSync', drop: 'rmSync',
    use: async (h) => { await LINK.enrollIfNeeded({ site: 'http://127.0.0.1:9', sdir: h.sdir, name: 'maquina', timeoutMs: 300 }); return LINK.readLinkState(h.sdir); }, done: (v) => v === 'nueva' },
  { name: 'la apertura de la oficina', lock: (h) => path.join(h.sdir, 'office', 'server.starting'), take: 'openSync', drop: 'unlinkSync',
    prepare: (h) => liveOffice(h.sdir), use: (h) => OFFICE.openLive(h.home), done: (v) => v.reused === true },
  { name: 'la apertura de una sesión', lock: (h) => path.join(h.sdir, 'coordination-open.lock'), take: 'mkdirSync', drop: 'rmdirSync',
    use: (h) => COORD.withOpenLock(h.home, 1500, () => 'adentro'), done: (v) => v === 'adentro' },
  { name: 'la lectura compartida de la CI', lock: (h) => path.join(h.sdir, 'ci-wait', `${crypto.createHash('sha256').update('k').digest('hex').slice(0, 24)}.lock`), take: 'writeFileSync', drop: 'rmSync',
    use: (h) => COORD.ciCompartida({ home: h.home, clave: 'k', intervaloMs: 0, leer: async () => ({ verdict: 'verde' }) }), done: (v) => Boolean(v) && v.verdict === 'verde' },
];

async function run(t, lock, step, opts) {
  const h = house();
  if (lock.prepare) await lock.prepare(h);
  const target = lock.lock(h);
  const seen = await holding(t, { method: lock[step], target, ...opts }, () => lock.use(h));
  return { ...seen, left: fs.existsSync(target) };
}

test('T1 Pieza_EsperaSoloEnWindows: reintenta con pausa hasta el tope y tira el error de verdad', () => {
  // 🔴 mutación: reintentar sin tope, sin pausa, o también en Mac y Linux
  const failing = (code, times) => { const f = () => { f.tries += 1; if (f.tries <= times) throw Object.assign(new Error(code), { code }); return 'listo'; }; f.tries = 0; return f; };
  for (const code of CODES) {
    const soon = failing(code, 3);
    assert.strictEqual(HELD.whileHeld(soon, { platform: 'win32' }), 'listo');
    assert.strictEqual(soon.tries, 4);
    const never = failing(code, Infinity);
    assert.throws(() => HELD.whileHeld(never, { waitMs: 100, platform: 'win32' }), { code });
    assert.ok(never.tries > 1 && never.tries < 20, `${never.tries} intentos`);
    for (const platform of ['darwin', 'linux']) {
      const other = failing(code, Infinity);
      assert.throws(() => HELD.whileHeld(other, { platform }), { code });
      assert.strictEqual(other.tries, 1, platform);
    }
  }
  // otro error no se espera en ningún lado
  const missing = failing('ENOENT', Infinity);
  assert.throws(() => HELD.whileHeld(missing, { platform: 'win32' }), { code: 'ENOENT' });
  assert.strictEqual(missing.tries, 1);
  assert.strictEqual(HELD.isHeld(null, 'win32'), false);
});

for (const lock of LOCKS) {
  test(`T2 Candados_LoEstanSoltando_Esperan: ${lock.name}`, async (t) => {
    // 🔴 mutación: esperar sólo EEXIST
    for (const code of CODES) {
      const r = await run(t, lock, 'take', { code, times: 3 });
      assert.ok(!r.error && lock.done(r.value), `${code}: ${r.says}`);
      assert.strictEqual(r.tries, 4, `${code}: ${r.tries} intentos`);
      assert.strictEqual(r.left, false, `${code}: el candado queda suelto`);
    }
  });

  test(`T3 Candados_NoSeLiberan_TerminanYLoDicen: ${lock.name}`, async (t) => {
    // 🔴 mutación: seguir en el acto cuando el candado no está a la vista, sin mirar el tope
    const r = await run(t, lock, 'take', { code: 'EPERM', times: Infinity });
    assert.ok(r.tries > 1 && r.tries < 300, `${r.tries} intentos`);
    assert.ok(r.error || !lock.done(r.value), r.says);
    assert.match(r.says, /EPERM/);
  });

  test(`T4 Candados_FueraDeWindows_EnElActo: ${lock.name}`, async (t) => {
    const r = await run(t, lock, 'take', { code: 'EACCES', times: Infinity, platform: 'linux' });
    assert.strictEqual(r.tries, 1, `${r.tries} intentos`);
    assert.ok(r.error || !lock.done(r.value), r.says);
    assert.match(r.says, /EACCES/);
  });

  test(`T5 Candados_NoSeDejanSoltar_Reintentan: ${lock.name}`, async (t) => {
    // 🔴 mutación: un solo intento de soltarlo
    const r = await run(t, lock, 'drop', { code: 'EBUSY', times: 3 });
    assert.ok(!r.error && lock.done(r.value), r.says);
    assert.strictEqual(r.left, false, 'el candado quedó puesto');
  });
}

test('T6 Archivos_ConUnLector_SeEscriben: el archivo que otro está leyendo se cambia igual, y la firma se agrega una vez', async (t) => {
  // 🔴 mutación: cambiar el archivo de un solo intento
  const SIGNED = { signature: 'plan-approval', via: 'window', strict: true, huella: () => ({ huella: 'm1' }) };
  const WRITES = [
    ['la lista de firmas', 'renameSync', (h) => `${LIST.archivo(h.home)}.${process.pid}.tmp`, (h) => LIST.escribir(h.home, [{ id: 'a' }]), (h) => LIST.leer(h.home).length === 1],
    ['la firma', 'appendFileSync', (h) => LOG.logPath(h.home), (h) => LOG.appendSignature({ ...SIGNED, home: h.home }), (h) => fs.readFileSync(LOG.logPath(h.home), 'utf8').trim().split('\n').length === 1],
    ['un escape', 'appendFileSync', (h) => LOG.logPath(h.home), (h) => LOG.appendEscape(h.sdir, { ts: DESIGNATION.ts, id: 'x' }).errors, (h) => fs.readFileSync(LOG.logPath(h.home), 'utf8').trim().split('\n').length === 1],
    ['la marca del registro', 'renameSync', (h) => path.join(h.sdir, `${LOG.MARCA}.${process.pid}.tmp`), (h) => LOG.appendSuceso(h.sdir, 'designation', DESIGNATION), (h) => fs.existsSync(path.join(h.sdir, LOG.MARCA))],
    ['el estado del enlace', 'renameSync', (h) => path.join(h.sdir, 'office', `site-key-state.json.${process.pid}.tmp`), (h) => LINK.writeLinkState(h.sdir, 'pedida'), (h) => LINK.readLinkState(h.sdir) === 'pedida'],
  ];
  for (const [name, method, target, write, written] of WRITES) {
    for (const code of CODES) {
      const h = house();
      const r = await holding(t, { method, target: target(h), code, times: 3 }, () => write(h));
      assert.ok(!r.error, `${name}, ${code}: ${r.says}`);
      assert.ok(r.tries >= 4, `${name}, ${code}: ${r.tries} intentos`);
      assert.ok(written(h), `${name}, ${code}: quedó escrito`);
    }
  }
});

test('T8 Oficina_AperturaQueMurioRecien_SeToma: dos aperturas casi juntas y la primera muere: la segunda saca su candado al vencer y abre', async (t) => {
  // 🔴 mutación: el mismo tope para esperar que para dar por muerto el candado
  const h = house();
  await liveOffice(h.sdir);
  const mutex = path.join(h.sdir, 'office', 'server.starting');
  fs.writeFileSync(mutex, '');
  const clock = Date.now.bind(Date);
  // la otra lo tomó menos de un segundo después de que ésta empezó a contar
  const taken = clock() + 900;
  fs.utimesSync(mutex, taken / 1000, taken / 1000);
  let ahead = 0;
  const m = t.mock.method(Date, 'now', () => { ahead += 200; return clock() + ahead; });
  let opened;
  try { opened = await OFFICE.openLive(h.home); } finally { m.mock.restore(); }
  assert.strictEqual(opened.reused, true);
  assert.strictEqual(fs.existsSync(mutex), false, 'el candado queda suelto');
});

test('T9 Sesion_ElCandadoPropioNoSeDejaMirar_NoSeEncierra: abrir una sesión toma el candado, Windows no deja mirarlo un momento, y abre igual', async (t) => {
  // 🔴 mutación: mirarlo de un solo intento. El candado propio pasa por el de otro: espera hasta el tope y queda puesto
  const lock = LOCKS.find((l) => l.name === 'la apertura de una sesión');
  for (const code of CODES) {
    const h = house();
    const r = await holding(t, { method: 'statSync', target: lock.lock(h), code, times: 1 }, () => lock.use(h));
    assert.ok(!r.error && lock.done(r.value), `${code}: ${r.says}`);
    assert.strictEqual(fs.existsSync(lock.lock(h)), false, `${code}: el candado queda suelto`);
  }
});

test('T10 CI_ElCandadoDeOtroNoSeDejaMirar_NoSeSaca: la lectura en curso de otra sesión sigue siendo suya', async (t) => {
  // 🔴 mutación: dar por viejo el candado que no se deja mirar. Se borra el de otro y la CI se lee dos veces
  const ci = LOCKS.find((l) => l.name === 'la lectura compartida de la CI');
  const h = house();
  const file = ci.lock(h);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'el de otra');
  const r = await holding(t, { method: 'statSync', target: file, code: 'EPERM', times: Infinity }, () => ci.use(h));
  assert.strictEqual(r.value, null, `no leyó: ${r.says}`);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), 'el de otra');
});

test('T7 CasaReal_Intacta: la suite no intentó tocar la casa de quien la corre', () => {
  assert.strictEqual(GUARD.attempts().length, 0, GUARD.describe());
});
