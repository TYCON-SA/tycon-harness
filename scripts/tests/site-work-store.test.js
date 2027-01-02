'use strict';
/*
 * site-work-store.test.js — los turnos que da el sitio (scripts/site/work-store.js): uno por tarjeta, y vencen solos.
 *
 * Dos niveles. El guardado solo, con una carpeta temporal y un reloj puesto a mano: ahí van las carreras, porque la puerta
 * deja pasar diez pedidos por segundo. Y el sitio de verdad, con su puerta firmada y una máquina que manda su lista.
 *
 * Las carreras usan otros procesos: este mismo archivo con `--child`, que no corre ninguna prueba y hace lo que se le pide.
 *
 * stable-data: las horas salen de `NOW` y de un reloj puesto a mano.
 */
const assert = require('node:assert');
const { fork } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const IS_CHILD = process.argv[2] === '--child';
const test = IS_CHILD ? () => {} : require('node:test');

const SITE = path.join(__dirname, '..', 'site');
const store = () => require(path.join(SITE, 'work-store.js'));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'work-store-'));
const remove = (dir) => fs.rmSync(dir, { recursive: true, force: true });

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const NOW = Date.UTC(2026, 11, 4, 13, 0);
const TURN = 30 * MIN;
const A = 'dev.a@acme.example';
const A_ALT = 'dev.a@otro.example';
const B = 'dev.b@acme.example';
const LEAD = 'lead@acme.example';

const card = (id, proyecto = 'acme/web', extra = {}) => ({ id: String(id), proyecto, ...extra });
const ref = (id, project = 'acme/web', platform = 'tool-a') => ({ platform, project, id: String(id) });
/** La lista buena de una herramienta, como la da el centro del sitio. */
const list = (pedidos, { platform = 'tool-a', readAt = NOW, cut = false } = {}) => ({ plataforma: platform, estado: 'medido', medido_en: new Date(readAt).toISOString(), recortado: cut, pedidos });

/** Un guardado con su reloj y sus listas: `lists` es `{ persona: [lista] }`. */
function open(dir, { clock = { t: NOW }, lists = {}, ...rest } = {}) {
  const log = [];
  const s = store().createWorkStore({ dataDir: dir, now: () => clock.t, log: (l) => log.push(l), cardListsOf: (person) => ({ person, lists: lists[person] || [] }), ...rest });
  const ask = (comando, who, id, extra = {}) => s.handle({ comando: `work-${comando}`, ref: typeof id === 'object' ? id : ref(id), session: who.session, every_minutes: 5, ...extra }, { persona: who.persona, maquina: who.maquina });
  return { s, ask, clock, log, lists };
}
const S1 = { persona: A, maquina: 'maquina-a', session: 's1' };
const S2 = { persona: A, maquina: 'maquina-a', session: 's2' };
const S1_OTHER_MACHINE = { persona: A, maquina: 'maquina-a2', session: 's1' };
const SB = { persona: B, maquina: 'maquina-b', session: 'sb' };
const both = (...ids) => ({ [A]: [list(ids.map((i) => card(i)))], [B]: [list(ids.map((i) => card(i)))] });

const granted = (r, n) => { assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo)); assert.strictEqual(r.cuerpo.ok, true); if (n !== undefined) assert.strictEqual(r.cuerpo.n, n); return r.cuerpo; };
const refused = (r, codigo) => { assert.strictEqual(r.status, 409, JSON.stringify(r.cuerpo)); assert.strictEqual(r.cuerpo.ok, false); assert.strictEqual(r.cuerpo.codigo, codigo); return r.cuerpo; };
const namesNobody = (body) => { for (const k of ['person', 'machine', 'until']) assert.ok(!(k in body), `no dice ${k}: ${JSON.stringify(body)}`); };

const folder = (dir, r, n) => path.join(store().cardFolder(dir, r), String(n));
/** Un número armado a mano: lo que dejó una sesión en el disco. */
function arm(dir, r, n, { who = null, untils = [], released = false, mtime = null } = {}) {
  const f = folder(dir, r, n);
  fs.mkdirSync(f, { recursive: true });
  if (who) fs.writeFileSync(path.join(f, 'who.json'), JSON.stringify({ person: who.persona, machine: who.maquina, session: who.session }));
  for (const u of untils) fs.writeFileSync(path.join(f, `until-${u}`), '');
  if (released) fs.writeFileSync(path.join(f, 'released'), '');
  if (mtime !== null) fs.utimesSync(f, new Date(mtime), new Date(mtime));
  return f;
}

/** Una promesa que se cumple desde afuera. */
function signal() { let fire; const p = new Promise((r) => { fire = r; }); return { p, fire }; }
/** Un disco que se detiene antes de la primera escritura cuyo nombre cumple `re`, hasta que se lo suelta. */
function stoppedBefore(op, re) {
  const reached = signal();
  const go = signal();
  let used = false;
  const fsp = { ...fs.promises, [op]: async (f, ...rest) => { if (!used && re.test(path.basename(String(f)))) { used = true; reached.fire(); await go.p; } return fs.promises[op](f, ...rest); } };
  return { fsp, reached: reached.p, go: go.fire };
}
/** Un disco que falla en las operaciones cuyo nombre cumple `re`, mientras `broken.on`. */
function failing(op, re, broken = { on: true }) {
  return { ...fs.promises, [op]: async (f, ...rest) => { if (broken.on && re.test(path.basename(String(f)))) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }); return fs.promises[op](f, ...rest); } };
}

// ── Los otros procesos ───────────────────────────────────────────────────────────────────────────────────────────────

/** Reclama las carpetas 0 a n-1 de `dir`, en orden: las que creó este proceso. El que va atrás alcanza al otro solo. */
function claimAll({ dir, n }) {
  const won = [];
  for (let i = 0; i < n; i += 1) {
    try { fs.mkdirSync(path.join(dir, String(i))); won.push(i); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  return won;
}

/** Pide las tarjetas 0 a n-1, en orden: las que recibió esta sesión. */
async function takeAll({ dir, n, session }) {
  const k = open(dir, { lists: { [A]: [list(Array.from({ length: n }, (_, i) => card(i)))] } });
  const won = [];
  for (let i = 0; i < n; i += 1) if ((await k.ask('take', { ...S1, session }, i)).cuerpo.ok) won.push(i);
  return won;
}

/**
 * Un comando sobre cada tarjeta, a la hora `at`: cuáles salieron bien. `waits`: cuántas lecturas del disco espera antes de
 * cada una, así cada ronda se cruza en otro punto. El guardado es uno por proceso: cada uno nuevo haría la limpieza del día.
 */
let mine = null;
async function each({ dir, comando, session, ids, at, n, waits }) {
  const lists = { [A]: [list(ids.map((i) => card(i)), { readAt: at })] };
  // espera de a 1 ms, no de a 100: la carrera dura menos y quien pide se adelanta más seguido a uno a medio escribir
  if (!mine) mine = open(dir, { clock: { t: at }, lists: {}, sleep: () => new Promise((r) => setTimeout(r, 1)) });
  Object.assign(mine.lists, lists);
  const out = [];
  for (const [i, id] of ids.entries()) {
    for (let k = 0; waits && k < waits[i]; k += 1) await fs.promises.stat(dir);
    out.push((await mine.ask(comando, { ...S1, session }, id, n ? { n } : {})).cuerpo.ok);
  }
  return out;
}

const JOBS = { claimAll, takeAll, each };

if (IS_CHILD) {
  process.on('message', async ({ job, args }) => {
    try { process.send({ value: await JOBS[job](args) }); } catch (e) { process.send({ error: e.stack || String(e) }); }
  });
  process.send({ value: 'ready' });
}

/** `n` procesos listos: `{ all(job, argsDeCada), stop() }`. `all` le pide lo mismo a todos a la vez y espera a todos. */
async function processes(n) {
  const kids = Array.from({ length: n }, () => fork(__filename, ['--child'], { execArgv: [] }));
  const answer = (kid) => new Promise((resolve, reject) => {
    const done = (fn, v) => { kid.off('message', onMessage); kid.off('exit', onExit); fn(v); };
    const onMessage = (m) => (m.error ? done(reject, new Error(m.error)) : done(resolve, m.value));
    const onExit = (code) => done(reject, new Error(`el proceso terminó con ${code} sin contestar`));
    kid.on('message', onMessage);
    kid.on('exit', onExit);
  });
  await Promise.all(kids.map(answer));
  return {
    all(job, argsOf) {
      const answers = kids.map(answer);
      kids.forEach((kid, i) => kid.send({ job, args: argsOf(i) }));
      return Promise.all(answers);
    },
    stop: () => Promise.all(kids.map((kid) => new Promise((r) => { if (kid.exitCode !== null) r(); else { kid.once('exit', r); kid.kill(); } }))),
  };
}

// ── Uno solo ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('T5 Turno_UnoSolo @story-12.2 @ac-5: crear una carpeta que no existía le sale bien a un solo proceso, en 2.000 rondas', async () => {
  const dir = tmp();
  const two = await processes(2);
  try {
    const n = 2000;
    const [a, b] = await two.all('claimAll', () => ({ dir, n }));
    const twice = a.filter((i) => new Set(b).has(i));
    assert.deepStrictEqual(twice, [], 'ninguna carpeta la crearon los dos');
    assert.strictEqual(a.length + b.length, n, 'cada carpeta la creó alguno');
    assert.ok(a.length && b.length, `los dos ganaron alguna, así que hubo carrera: ${a.length} y ${b.length}`);
  } finally { await two.stop(); remove(dir); }
});

test('T5a Turno_UnoSolo @story-12.2 @ac-5: dos copias del sitio en el mismo proceso, 500 tarjetas pedidas a la vez', async (t) => {
  // mutación: crear la carpeta del número con `recursive`, que no avisa si ya estaba
  const dir = tmp();
  try {
    const n = 500;
    const lists = { [A]: [list(Array.from({ length: n }, (_, i) => card(i)))] };
    const [one_, two] = [open(dir, { lists }), open(dir, { lists })];
    let some = 0;
    for (let i = 0; i < n; i += 1) {
      const r = await Promise.all([one_.ask('take', S1, i), two.ask('take', S2, i)]);
      const won = r.filter((x) => x.cuerpo.ok).length;
      assert.ok(won <= 1, `la tarjeta ${i} la recibieron los dos`);
      for (const x of r) if (!x.cuerpo.ok) refused(x, 'tomada');
      some += won;
    }
    t.diagnostic(`con dueño: ${some} de ${n}`);
    assert.ok(some > n / 2, `en más de la mitad la recibe alguno: ${some}`);
  } finally { remove(dir); }
});

test('T5b Turno_UnoSolo @story-12.2 @ac-5: dos procesos sobre la misma carpeta, 500 tarjetas', async (t) => {
  const dir = tmp();
  const two = await processes(2);
  try {
    const n = 500;
    const [a, b] = await two.all('takeAll', (i) => ({ dir, n, session: `p${i}` }));
    assert.deepStrictEqual(a.filter((i) => new Set(b).has(i)), [], 'ninguna la recibieron los dos');
    t.diagnostic(`con dueño: ${a.length + b.length} de ${n} (${a.length} y ${b.length})`);
    assert.ok(a.length + b.length > n / 2, `en más de la mitad la recibe alguno: ${a.length + b.length}`);
    assert.ok(a.length && b.length, 'los dos ganaron alguna, así que hubo carrera');
  } finally { await two.stop(); remove(dir); }
});

test('T5c Turno_UnoSolo @story-12.2 @ac-5: uno renueva justo al vencer y otros dos procesos piden, 500 tarjetas', async (t) => {
  // mutación: sacar la segunda mirada de quien pide, o la de quien renueva
  const dir = tmp();
  const three = await processes(3);
  try {
    const n = 500;
    const ids = Array.from({ length: n }, (_, i) => card(i));
    const first = open(dir, { lists: { [A]: [list(ids)] } });
    const seen = { renewed: 0, taken: 0, nobody: 0 };
    for (let i = 0; i < n; i += 1) granted(await first.ask('take', { ...S1, session: 'p0' }, i), 1);
    // de a diez tarjetas: los tres arrancan juntos cada tanda, y ninguno se va muy adelante. En las pares esperan los que
    // piden, y en las impares quien renueva: así gana a veces cada lado
    for (let from = 0; from < n; from += 10) {
      const ten = Array.from({ length: 10 }, (_, i) => from + i);
      const ok = await three.all('each', (k) => ({ dir, ids: ten, session: `p${k}`, comando: k ? 'take' : 'renew', n: k ? null : 1, at: NOW + TURN + (k ? 1 : -1), waits: ten.map((id) => (Boolean(k) === (id % 2 === 0) ? id % 9 : 0)) }));
      for (const [i, id] of ten.entries()) {
        const won = ok.filter((r) => r[i]).length;
        assert.ok(won <= 1, `la tarjeta ${id} la tienen ${won} (renovó: ${ok[0][i]}, pidieron: ${ok[1][i]} y ${ok[2][i]})`);
        seen[won === 0 ? 'nobody' : ok[0][i] ? 'renewed' : 'taken'] += 1;
      }
    }
    t.diagnostic(`renovó ${seen.renewed}, la recibió otro ${seen.taken}, nadie ${seen.nobody}`);
    assert.ok(seen.renewed && seen.taken, `hubo carrera en los dos sentidos: ${JSON.stringify(seen)}`);
  } finally { await three.stop(); remove(dir); }
});

test('T5d Turno_UnoSolo @story-12.2 @ac-5: con el 1 vigente y el 2 suelto arriba, un tercero lee que está tomada', async () => {
  // mutación: mirar sólo el número más alto
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    arm(dir, ref(7), 1, { who: SB, untils: [NOW + 10 * MIN] });
    arm(dir, ref(7), 2, { who: S2, untils: [NOW + 20 * MIN], released: true });
    const body = refused(await k.ask('take', S1, 7), 'tomada');
    assert.deepStrictEqual([body.person, body.machine, body.until], [B, 'maquina-b', NOW + 10 * MIN]);
    assert.deepStrictEqual(fs.readdirSync(store().cardFolder(dir, ref(7))).sort(), ['1', '2'], 'y no gasta un número');
  } finally { remove(dir); }
});

test('T5e Turno_UnoSolo @story-12.2 @ac-5: quien pierde la carpeta con el primero sin escribir quién es, lee tomada sin nombre', async () => {
  const dir = tmp();
  try {
    const first = stoppedBefore('writeFile', /^who\.json/);
    const second = stoppedBefore('mkdir', /^1$/);
    const a = open(dir, { lists: both(7), fsp: first.fsp });
    const b = open(dir, { lists: both(7), fsp: second.fsp });
    // el segundo ya contó los números y está por crear la carpeta; el primero la crea y se detiene
    const rb = b.ask('take', SB, 7);
    await second.reached;
    const ra = a.ask('take', S1, 7);
    await first.reached;
    second.go();
    namesNobody(refused(await rb, 'tomada'));
    first.go();
    granted(await ra, 1);
  } finally { remove(dir); }
});

test('T5f Turno_UnoSolo @story-12.2 @ac-5: un proceso lento no recibe un número más bajo que uno que ya se dio', async () => {
  // mutación: retroceder sólo ante uno vigente
  const dir = tmp();
  try {
    const slow = stoppedBefore('writeFile', /^until-/);
    const a = open(dir, { lists: both(7), fsp: slow.fsp });
    const b = open(dir, { lists: both(7), sleep: async () => {} });
    const ra = a.ask('take', S1, 7);
    await slow.reached;
    granted(await b.ask('take', SB, 7), 2);
    granted(await b.ask('release', SB, 7, { n: 2 }));
    slow.go();
    refused(await ra, 'tomada');
    assert.ok(fs.existsSync(path.join(folder(dir, ref(7), 1), 'released')), 'el 1 queda suelto');
    granted(await b.ask('take', SB, 7), 3);
  } finally { remove(dir); }
});

test('T5g Turno_UnoSolo @story-12.2 @ac-5: un número que no se pudo soltar no le da el turno a su sesión si lo tiene otra', async () => {
  // mutación: quien renueva mira sólo los números más altos
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    arm(dir, ref(7), 1, { who: SB, untils: [NOW + 10 * MIN] });
    arm(dir, ref(7), 2, { who: S1, untils: [NOW + 20 * MIN] });
    assert.strictEqual(refused(await k.ask('take', S1, 7), 'tomada').person, B);
    assert.ok(fs.existsSync(path.join(folder(dir, ref(7), 2), 'released')));
    granted(await k.ask('check', SB, 7, { n: 1 }));
  } finally { remove(dir); }
});

test('T5h Turno_UnoSolo @story-12.2 @ac-5: la misma sesión pide dos veces a la vez y recibe el mismo número', async () => {
  // mutación: atender a la vez dos pedidos de la misma tarjeta
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    const r = await Promise.all([k.ask('take', S1, 7), k.ask('take', S1, 7)]);
    for (const x of r) granted(x, 1);
  } finally { remove(dir); }
});

// ── La vida de un turno ──────────────────────────────────────────────────────────────────────────────────────────────

test('T6 Turno_RenuevaRepiteSuelta @story-12.2 @ac-6: lo renueva, lo repite y lo suelta sólo la misma sesión en la misma máquina', async () => {
  // mutación: comparar sólo la sesión, o sólo la máquina
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    const first = granted(await k.ask('take', S1, 7), 1);
    assert.deepStrictEqual([first.until, first.renew_every_ms], [NOW + TURN, 5 * MIN]);
    k.clock.t = NOW + 10 * MIN;
    assert.strictEqual(granted(await k.ask('renew', S1, 7, { n: 1 }), 1).until, NOW + 10 * MIN + TURN);
    k.clock.t = NOW + 12 * MIN;
    assert.strictEqual(granted(await k.ask('take', S1, 7), 1).until, NOW + 12 * MIN + TURN, 'volver a pedirlo también corre la hora');
    for (const other of [S2, S1_OTHER_MACHINE]) {
      assert.strictEqual(refused(await k.ask('take', other, 7), 'tomada').machine, 'maquina-a');
      for (const c of ['renew', 'release', 'check']) namesNobody(refused(await k.ask(c, other, 7, { n: 1 }), 'turno_viejo'));
    }
    granted(await k.ask('release', S1, 7, { n: 1 }));
    namesNobody(refused(await k.ask('check', S1, 7, { n: 1 }), 'turno_viejo'));
    granted(await k.ask('take', S2, 7), 2);
  } finally { remove(dir); }
});

test('T6 Turno_RenuevaRepiteSuelta @story-12.2 @ac-6: un pedido sin sesión, sin tarjeta o sin número no se atiende', async () => {
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    const bad = [
      ['take', { ...S1, session: undefined }, 7], ['take', { ...S1, session: '' }, 7], ['take', { ...S1, session: 'x'.repeat(201) }, 7],
      ['take', S1, { platform: 'tool-a' }], ['take', S1, { project: 'acme/web', id: '7' }], ['take', S1, { platform: 'tool-a', id: 'x'.repeat(201) }],
      ['renew', S1, 7], ['check', S1, 7, { n: '1' }], ['release', S1, 7, { n: 0 }],
    ];
    for (const b of bad) { const r = await k.ask(...b); assert.deepStrictEqual([r.status, r.cuerpo.codigo], [422, 'pedido'], JSON.stringify(b)); }
    assert.ok(!fs.existsSync(path.join(dir, 'work')), 'no deja nada en el disco');
  } finally { remove(dir); }
});

test('T7 Turno_VencidoYVuelta @story-12.2 @ac-7: un turno vencido no revive, y quien vuelve tarde lee quién la tiene', async () => {
  // mutación: que renovar reviva un vencido, o que soltar escriba en el número más alto
  const dir = tmp();
  try {
    const k = open(dir, { lists: { [A]: [list([card(7)], { readAt: NOW + 31 * MIN })] } });
    granted(await k.ask('take', S1, 7), 1);
    k.clock.t = NOW + 31 * MIN;
    for (const c of ['renew', 'release', 'check']) namesNobody(refused(await k.ask(c, S1, 7, { n: 1 }), 'turno_viejo'));
    const second = granted(await k.ask('take', S2, 7), 2);
    for (const c of ['renew', 'release', 'check']) {
      const body = refused(await k.ask(c, S1, 7, { n: 1 }), 'turno_viejo');
      assert.deepStrictEqual([body.person, body.machine, body.until], [A, 'maquina-a', second.until]);
    }
    assert.strictEqual(granted(await k.ask('check', S2, 7, { n: 2 }), 2).until, second.until, 'el de la segunda sigue intacto');
  } finally { remove(dir); }
});

test('T8 Turno_DosDuenos @story-12.2 @ac-8: una tarjeta de dos personas tiene un solo turno', async () => {
  // mutación: que la huella de la tarjeta lleve la persona
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    const first = granted(await k.ask('take', S1, 7), 1);
    const body = refused(await k.ask('take', SB, 7), 'tomada');
    assert.deepStrictEqual([body.person, body.machine, body.until], [A, 'maquina-a', first.until]);
  } finally { remove(dir); }
});

test('T12 Reinicio_Siguen @story-12.2 @ac-12: otra copia sobre la misma carpeta encuentra el turno con su número y su hora', async () => {
  // mutación: guardar los turnos en memoria
  const dir = tmp();
  try {
    const before = granted(await open(dir, { lists: both(7) }).ask('take', S1, 7), 1);
    const after = open(dir, { clock: { t: NOW + 3 * MIN } });
    assert.strictEqual(granted(await after.ask('check', S1, 7, { n: 1 }), 1).until, before.until);
    assert.strictEqual(granted(await after.ask('take', S1, 7), 1).until, NOW + 3 * MIN + TURN, 'sin la lista, lo que ya tenía sigue andando');
  } finally { remove(dir); }
});

// ── La limpieza ──────────────────────────────────────────────────────────────────────────────────────────────────────

test('T13 Limpieza_YTopes @story-12.2 @ac-13: quedan los de 30 días, el último número de cada tarjeta y una sola renovación', async () => {
  // mutación: borrar también el último, o contar la edad desde que se dio
  const { esperarHasta } = require('./lib/time-budget.js');
  const dir = tmp();
  try {
    let cleanings = 0;
    const k = open(dir, { lists: both(7, 8, 9), fsp: { ...fs.promises, readdir: (f, ...rest) => { if (path.basename(f) === 'turns') cleanings += 1; return fs.promises.readdir(f, ...rest); } } });
    arm(dir, ref(7), 1, { who: S1, untils: [NOW - 31 * DAY] });
    arm(dir, ref(7), 2, { mtime: NOW - 31 * DAY });
    arm(dir, ref(7), 3, { who: S1, untils: [NOW - 33 * DAY, NOW - 29 * DAY] });
    arm(dir, ref(7), 4, { mtime: NOW - DAY });
    arm(dir, ref(7), 5, { who: S1, untils: [NOW - 31 * DAY] });
    const renewals = Array.from({ length: 12 }, (_, i) => NOW + (i + 1) * MIN);
    arm(dir, ref(8), 1, { who: SB, untils: renewals });
    const numbers = (id) => fs.readdirSync(store().cardFolder(dir, ref(id))).sort();
    // el primer pedido del día la larga, sin esperarla
    granted(await k.ask('take', S1, 9), 1);
    await esperarHasta(() => numbers(7).length === 3, { que: 'la limpieza del primer pedido' });
    assert.deepStrictEqual(numbers(7), ['3', '4', '5']);
    assert.deepStrictEqual(fs.readdirSync(folder(dir, ref(8), 1)).sort(), [`until-${renewals[11]}`, 'who.json']);
    await k.s.clean();
    assert.deepStrictEqual(numbers(7), ['3', '4', '5'], 'una segunda pasada no saca nada más');
    granted(await k.ask('take', S1, 7), 6);
    // en el mismo día no vuelve a limpiar; al siguiente, sí
    arm(dir, ref(8), 2, { who: S1, untils: [NOW - 40 * DAY] });
    arm(dir, ref(8), 3, { who: S1, untils: [NOW - 40 * DAY] });
    k.clock.t = NOW + 60 * MIN;
    await k.ask('check', S1, 9, { n: 1 });
    assert.strictEqual(cleanings, 2, 'la del primer pedido y la pedida a mano');
    k.clock.t = NOW + DAY;
    await k.ask('check', S1, 9, { n: 1 });
    await esperarHasta(() => numbers(8).length === 2, { que: 'la limpieza del día siguiente' });
    assert.deepStrictEqual(numbers(8), ['1', '3']);
  } finally { remove(dir); }
});

test('T13 Limpieza_YTopes @story-12.2 @ac-13: una tarjeta que no se puede limpiar no frena a las demás, y se dice cuál', async () => {
  // mutación: un solo intento para toda la carpeta
  const dir = tmp();
  try {
    const k = open(dir, { fsp: { ...fs.promises, rm: async (f, ...rest) => { if (f.startsWith(store().cardFolder(dir, ref(7)))) throw Object.assign(new Error('no'), { code: 'EPERM' }); return fs.promises.rm(f, ...rest); } } });
    for (const id of [7, 8, 9]) for (const n of [1, 2]) arm(dir, ref(id), n, { who: S1, untils: [NOW - 40 * DAY] });
    fs.writeFileSync(path.join(path.dirname(store().cardFolder(dir, ref(7))), '.DS_Store'), '');
    await k.s.clean();
    const numbers = (id) => fs.readdirSync(store().cardFolder(dir, ref(id))).sort();
    assert.deepStrictEqual([numbers(7), numbers(8), numbers(9)], [['1', '2'], ['2'], ['2']]);
    const name = path.basename(store().cardFolder(dir, ref(7))).slice(0, 12);
    assert.deepStrictEqual(k.log.filter((l) => l.includes('EPERM') && l.includes(name)).length, 1, k.log.join('\n'));
    assert.strictEqual(k.log.length, 1, 'un archivo suelto en la carpeta no es una tarjeta');
  } finally { remove(dir); }
});

test('T13 Limpieza_YTopes @story-12.2 @ac-13: pedir y soltar sin parar no llena el disco, y los números siguen para adelante', async () => {
  // mutación: no borrar los viejos al pedir
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    arm(dir, ref(7), 1, { who: SB, untils: [NOW - MIN] });
    for (let n = 2; n <= 60; n += 1) { granted(await k.ask('take', S1, 7), n); granted(await k.ask('release', S1, 7, { n })); }
    const numbers = () => fs.readdirSync(store().cardFolder(dir, ref(7))).map(Number).sort((a, b) => a - b);
    assert.deepStrictEqual(numbers(), Array.from({ length: 20 }, (_, i) => 41 + i));
    // a quien tuvo uno ya borrado se le dice que no vale, como a cualquiera
    namesNobody(refused(await k.ask('check', SB, 7, { n: 1 }), 'turno_viejo'));
  } finally { remove(dir); }
});

// ── El disco que falla ───────────────────────────────────────────────────────────────────────────────────────────────

test('T14 Disco_SinLugarNoDaTurno @story-12.2 @ac-14: si falla al volver a mirar, no queda un turno que nadie sabe que tiene', async () => {
  // mutación: no deshacer la hora escrita
  const dir = tmp();
  try {
    let written = false;
    const fsp = {
      ...fs.promises,
      writeFile: async (f, ...rest) => { await fs.promises.writeFile(f, ...rest); if (path.basename(f).startsWith('until-')) written = true; },
      readdir: async (f, ...rest) => { if (written) { written = false; throw Object.assign(new Error('i/o error'), { code: 'EIO' }); } return fs.promises.readdir(f, ...rest); },
    };
    const a = open(dir, { lists: both(7), fsp });
    const r = await a.ask('take', S1, 7);
    assert.deepStrictEqual([r.status, r.cuerpo.codigo], [500, 'disco']);
    const b = open(dir, { lists: both(7), sleep: async () => {} });
    const given = granted(await b.ask('take', SB, 7), 2);
    // al renovar, lo mismo: contesta disco y queda la hora de antes
    const c = open(dir, { clock: { t: NOW + 10 * MIN }, lists: both(7), fsp });
    assert.strictEqual((await c.ask('renew', SB, 7, { n: 2 })).cuerpo.codigo, 'disco');
    assert.strictEqual(granted(await b.ask('check', SB, 7, { n: 2 }), 2).until, given.until);
  } finally { remove(dir); }
});

test('T14 Disco_SinLugarNoDaTurno @story-12.2 @ac-14: si al retroceder no puede soltar el suyo, tampoco le quita el turno al otro', async () => {
  const dir = tmp();
  try {
    const slow = stoppedBefore('writeFile', /^until-/);
    const a = open(dir, { lists: both(7), fsp: { ...slow.fsp, writeFile: async (f, ...rest) => { if (path.basename(f) === 'released') throw Object.assign(new Error('no'), { code: 'EACCES' }); return slow.fsp.writeFile(f, ...rest); } } });
    const b = open(dir, { lists: both(7), sleep: async () => {} });
    const ra = a.ask('take', S1, 7);
    await slow.reached;
    granted(await b.ask('take', SB, 7), 2);
    slow.go();
    assert.strictEqual((await ra).cuerpo.codigo, 'disco');
    granted(await b.ask('renew', SB, 7, { n: 2 }), 2);
  } finally { remove(dir); }
});

test('T14 Disco_SinLugarNoDaTurno @story-12.2 @ac-14: un turno vigente sin quién lo tiene legible queda en el registro', async () => {
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    fs.writeFileSync(path.join(arm(dir, ref(7), 1, { untils: [NOW + 10 * MIN] }), 'who.json'), '{"person":');
    namesNobody(refused(await k.ask('take', S1, 7), 'tomada'));
    assert.ok(k.log.some((l) => l.includes('who.json')), k.log.join('\n'));
  } finally { remove(dir); }
});

test('T14 Disco_SinLugarNoDaTurno @story-12.2 @ac-14: si no se puede crear la carpeta contesta disco, y la tarjeta queda libre', async () => {
  // mutación: contestar «tomada» ante cualquier falla
  const dir = tmp();
  try {
    const broken = { on: true };
    const k = open(dir, { lists: both(7), fsp: failing('mkdir', /^1$/, broken) });
    const r = await k.ask('take', S1, 7);
    assert.deepStrictEqual([r.status, r.cuerpo.codigo], [500, 'disco']);
    assert.ok(k.log.some((l) => l.includes('ENOSPC')), 'queda en el registro');
    broken.on = false;
    granted(await k.ask('take', SB, 7), 1);
  } finally { remove(dir); }
});

for (const [que, re] of [['quién es', /^who\.json/], ['hasta cuándo', /^until-/]]) {
  test(`T14 Disco_SinLugarNoDaTurno @story-12.2 @ac-14: si falla al escribir ${que}, otra la recibe a los dos segundos`, async () => {
    // mutación: escribir hasta cuándo antes que quién es
    const dir = tmp();
    try {
      const a = open(dir, { lists: both(7), fsp: failing('writeFile', re) });
      const r = await a.ask('take', S1, 7);
      assert.deepStrictEqual([r.status, r.cuerpo.codigo], [500, 'disco']);
      let slept = 0;
      const b = open(dir, { lists: both(7), sleep: async (ms) => { slept += ms; } });
      granted(await b.ask('take', SB, 7), 2);
      assert.strictEqual(slept, 2000);
    } finally { remove(dir); }
  });
}

test('T14 Disco_SinLugarNoDaTurno @story-12.2 @ac-14: si el primero termina justo cuando el segundo dejó de esperar, no quedan dos', async () => {
  // mutación: sacar la segunda mirada de quien pide
  for (const moment of ['en la última vuelta', 'al crear la carpeta']) {
    const dir = tmp();
    try {
      const slow = stoppedBefore('writeFile', /^until-/);
      const a = open(dir, { lists: both(7), fsp: slow.fsp });
      let looks = 0;
      const b = open(dir, {
        lists: both(7),
        sleep: async () => { looks += 1; if (looks === 20 && moment === 'en la última vuelta') slow.go(); },
        fsp: { ...fs.promises, mkdir: (f, ...rest) => { if (path.basename(f) === '2') slow.go(); return fs.promises.mkdir(f, ...rest); } },
      });
      const ra = a.ask('take', S1, 7);
      await slow.reached;
      const rb = b.ask('take', SB, 7);
      const won = (await Promise.all([ra, rb])).filter((r) => r.cuerpo.ok).length;
      assert.ok(won <= 1, `${moment}: lo recibieron los dos`);
    } finally { remove(dir); }
  }
});

// ── El sitio de verdad ───────────────────────────────────────────────────────────────────────────────────────────────

const sha = (c) => crypto.createHash('sha256').update(c).digest('hex');
const confirmed = (person) => ({ person, reported_sha256: sha(person), confirmed_by: LEAD, confirmed_on: '2026-10-15' });
const MACHINES = { 'maquina-a': A, 'maquina-a2': A_ALT, 'maquina-b': B, 'maquina-l': LEAD };
const PUBLIC_URL = 'http://127.0.0.1';

/** El sitio con su centro de máquinas, su disco y un reloj puesto a mano. Se firma con su dirección pública, que no es donde escucha. */
async function openSite({ noDisk = false, t = NOW } = {}) {
  const H = require('./lib/site-harness.js');
  const { arrancarEmisor } = require('./lib/fake-oidc.js');
  const { par, WS, F } = require('./lib/offices-harness.js');
  const { esperarHasta } = require('./lib/time-budget.js');
  const { crearSitio } = require(path.join(SITE, 'server.js'));
  const { crearLlaves } = require(path.join(SITE, 'machine-keys.js'));
  const access = require(path.join(SITE, 'access.js'));
  const config = {
    version: 1,
    owners: { default: LEAD },
    site: { access: [{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: [A, A_ALT] }, { role: 'dev', emails: [B] }], mailbox: { provider: 'azure-blob', account: 'cuentax', container: 'runs' } },
    people: { machines: Object.fromEntries(Object.entries(MACHINES).map(([m, p]) => [m, confirmed(p)])) },
  };
  const personas = { informados: H.informados(MACHINES), repos: null };
  const keys = Object.fromEntries(Object.keys(MACHINES).map((m) => [m, par()]));
  const emisor = await arrancarEmisor();
  const fuentes = H.fuentesFijas({ config, personas, cargado: true });
  fuentes.st.huellas = { medido: true, carpetas: Object.fromEntries(Object.entries(keys).map(([m, k]) => [m, { huellas: [k.fingerprint], llena: false }])) };
  const dir = tmp();
  const clock = { t };
  const log = [];
  const note = (l) => log.push(l);
  let sitio;
  let base;
  const sockets = [];
  const start = async () => {
    const llaves = crearLlaves({ dataDir: dir, ahora: () => clock.t, log: note });
    for (const [i, [m, k]] of Object.entries(keys).entries()) {
      if (llaves.pedir({ publicKey: k.publicKey, fingerprint: k.fingerprint, nombre: m, direccion: `10.0.0.${i + 1}` }).estado === 'aprobada') continue;
      llaves.aprobar(k.fingerprint, LEAD, { huellas: fuentes.st.huellas, reglas: access.crearReglas({ config, modelo: {}, personas }), conBuzon: true });
    }
    sitio = crearSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer, SITE_PUBLIC_URL: PUBLIC_URL, ...(noDisk ? {} : { SITE_DATA_DIR: dir }) }), fuentes, llaves, centroOpciones: { repartoMs: 40 }, ahora: () => clock.t, log: note });
    await sitio.iniciar();
    await new Promise((r) => sitio.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${sitio.server.address().port}`;
  };
  const sign = (key, text) => crypto.sign(null, Buffer.from(text), crypto.createPrivateKey(key.privateKey)).toString('base64');
  await start();
  return {
    dir, log, clock,
    /** La máquina se conecta y manda lo asignado a su persona: espera a que el sitio lo guarde. */
    async sends(machine, datos, otras = []) {
      const key = keys[machine];
      let c = sockets.find((x) => x.machine === machine && x.ws.readyState === WS.OPEN);
      if (!c) {
        const ws = new WS(`${base.replace('http', 'ws')}/live/machine`);
        c = { machine, ws, msgs: [] };
        sockets.push(c);
        ws.on('message', (m) => c.msgs.push(JSON.parse(String(m))));
        ws.on('error', () => {});
        const { nonce } = await esperarHasta(() => c.msgs.find((m) => m.type === 'challenge'), { que: 'el desafío', intervalo: 10 });
        ws.send(JSON.stringify({ type: 'auth', publicKey: key.publicKey, fingerprint: key.fingerprint, signature: sign(key, F.signedText(PUBLIC_URL, nonce)) }));
        await esperarHasta(() => c.msgs.some((m) => m.type === 'ack'), { que: 'el ack', intervalo: 10 });
      }
      const heard = () => log.filter((l) => l.includes(`asignados de ${machine}:`)).length;
      const before = heard();
      c.ws.send(JSON.stringify({ type: 'asignados', datos: { v: 1, motivo: null, ...datos, ...(otras.length ? { otras } : {}) } }));
      await esperarHasta(() => heard() > before, { que: 'la lista en el sitio', intervalo: 10 });
    },
    /** Un pedido firmado. El reloj del sitio avanza entre uno y otro, salvo con `still`, para no llegar al tope por segundo. */
    async asks(machine, comando, doc = {}, { ahead = 0, still = false } = {}) {
      if (!still) clock.t += 200;
      const key = keys[machine];
      const at = String(clock.t + ahead);
      const body = JSON.stringify({ comando: `work-${comando}`, session: `s-${machine}`, every_minutes: 5, ...doc });
      const r = await H.pedirA(base, '/live/board', { method: 'POST', headers: { 'content-type': 'application/json', [F.BOARD_HEADERS.key]: key.fingerprint, [F.BOARD_HEADERS.time]: at, [F.BOARD_HEADERS.signature]: sign(key, F.boardSignedText(PUBLIC_URL, at, F.bodyHash(body))) }, body });
      return { status: r.status, cuerpo: JSON.parse(r.texto), texto: r.texto };
    },
    async restart() { await sitio.cerrar(); await start(); },
    async close() { for (const c of sockets) c.ws.terminate(); await sitio.cerrar(); await emisor.cerrar(); remove(dir); },
  };
}
const failed = ({ platform = 'tool-a', readAt }) => ({ plataforma: platform, estado: 'no_medido', motivo: 'red', medido_en: new Date(readAt).toISOString(), recortado: false });

test('T4 Turno_ConNumeroYHora @story-12.2 @ac-4: el turno lleva la hora del sitio, también para quien mantiene', async () => {
  // mutación: la hora de la máquina en vez de la del sitio, o una lista vacía para quien mantiene
  const h = await openSite();
  try {
    await h.sends('maquina-a', list([card(41)]));
    await h.sends('maquina-l', list([card(42)]));
    const a = granted(await h.asks('maquina-a', 'take', { ref: ref(41) }, { ahead: 4 * MIN }), 1);
    assert.deepStrictEqual([a.until, a.renew_every_ms], [h.clock.t + TURN, 5 * MIN]);
    const l = granted(await h.asks('maquina-l', 'take', { ref: ref(42) }), 1);
    assert.strictEqual(l.until, h.clock.t + TURN);
  } finally { await h.close(); }
});

test('T9 Turno_NoEsTuya @story-12.2 @ac-9: una tarjeta que no está en tu lista no se da, y no se dice quién la tiene', async () => {
  // mutación: mirar si está tomada antes que la lista, comparar sin el repo, o no mirar si la lista vino cortada
  const h = await openSite();
  try {
    await h.sends('maquina-a', list([card(41)]), [list([card('abc', null)], { platform: 'tool-b', cut: true })]);
    await h.sends('maquina-b', list([card(77), card(78)]));
    granted(await h.asks('maquina-b', 'take', { ref: ref(78) }), 1);
    for (const r of [ref(77), ref(78), ref(999), ref(41, 'acme/api')]) {
      const x = await h.asks('maquina-a', 'take', { ref: r });
      namesNobody(refused(x, 'no_es_tuya'));
      assert.ok(!x.texto.includes(B) && !x.texto.includes('maquina-b'), x.texto);
    }
    refused(await h.asks('maquina-a', 'take', { ref: ref('zzz', null, 'tool-b') }), 'sin_leer');
    granted(await h.asks('maquina-a', 'take', { ref: ref('ABC', null, 'Tool-B') }), 1);
    granted(await h.asks('maquina-a', 'take', { ref: ref('#41', 'Acme/Web') }), 1);
  } finally { await h.close(); }
});

test('T10 Turno_SinLectura @story-12.2 @ac-10: sin una lectura buena reciente no se da un turno nuevo, y el que ya se tenía sigue', async () => {
  const h = await openSite();
  const keeps = async (que) => {
    granted(await h.asks('maquina-a', 'take', { ref: ref(41) }), 1);
    granted(await h.asks('maquina-a', 'renew', { ref: ref(41), n: 1 }), 1);
    assert.ok(true, que);
  };
  try {
    // recién abierto, sin ninguna lista. Mutación: tratar «sin lista» como «no está»
    const none = refused(await h.asks('maquina-a', 'take', { ref: ref(41) }), 'sin_leer');
    assert.strictEqual(none.read_at, null);
    await h.sends('maquina-a', list([card(41), card(42), card(43)], { readAt: h.clock.t }));
    const readAt = h.clock.t;
    granted(await h.asks('maquina-a', 'take', { ref: ref(41) }), 1);
    // la herramienta falla hace 16 minutos, y la falla acaba de llegar. Mutación: contar desde que llegó el último mensaje
    h.clock.t = NOW + 16 * MIN;
    await h.sends('maquina-a', failed({ readAt: h.clock.t }));
    const stale = refused(await h.asks('maquina-a', 'take', { ref: ref(42) }), 'sin_leer');
    assert.strictEqual(stale.read_at, new Date(readAt).toISOString());
    await keeps('con la lectura vieja');
    // la misma, en una máquina que lee cada hora. Mutación: una ventana fija de 15 minutos
    granted(await h.asks('maquina-a', 'take', { ref: ref(42), every_minutes: 60 }), 1);
    // anda en la otra máquina de la persona, confirmada con su otro correo. Mutación: mirar sólo la máquina que pide
    await h.sends('maquina-a2', list([card(44)], { readAt: h.clock.t }));
    granted(await h.asks('maquina-a', 'take', { ref: ref(44) }), 1);
    await keeps('con la otra máquina');
    // recién abierto, recibe una lista buena de hace una hora. Mutación: contar desde que llegó
    await h.restart();
    await h.sends('maquina-a', list([card(41), card(43)], { readAt: h.clock.t - 60 * MIN }));
    refused(await h.asks('maquina-a', 'take', { ref: ref(43) }), 'sin_leer');
    await keeps('después de reiniciar');
    granted(await h.asks('maquina-a', 'check', { ref: ref(41), n: 1 }), 1);
    granted(await h.asks('maquina-a', 'release', { ref: ref(41), n: 1 }));
    // y dos segundos después, la recién leída. Mutación: descartar toda lista que llega antes de 30 segundos
    h.clock.t += 2000;
    await h.sends('maquina-a', list([card(41), card(43)], { readAt: h.clock.t }));
    granted(await h.asks('maquina-a', 'take', { ref: ref(43) }), 1);
  } finally { await h.close(); }
});

test('T11 Disco_SoloElVinculo @story-12.2 @ac-11: el título de una tarjeta no llega al disco ni al registro', async () => {
  // mutación: guardar la fila entera de la tarjeta junto a quién tiene el turno
  const h = await openSite();
  try {
    await h.sends('maquina-a', list([card(41, 'acme/web', { titulo: 'MARCA-TITULO' })]));
    granted(await h.asks('maquina-a', 'take', { ref: { ...ref(41), titulo: 'MARCA-TITULO' } }), 1);
    granted(await h.asks('maquina-a', 'renew', { ref: ref(41), n: 1 }), 1);
    granted(await h.asks('maquina-a', 'release', { ref: ref(41), n: 1 }));
    const files = fs.readdirSync(h.dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
    assert.ok(files.some((f) => path.basename(f) === 'who.json'), 'el turno está en el disco');
    for (const f of files) assert.ok(!`${f}\n${fs.readFileSync(f, 'utf8')}`.includes('MARCA-TITULO'), `el título está en ${f}`);
    assert.ok(!h.log.some((l) => l.includes('MARCA-TITULO')), 'ni en el registro');
  } finally { await h.close(); }
});

test('T14 Disco_SinLugarNoDaTurno @story-12.2 @ac-14: un sitio sin disco no da turnos', async () => {
  // mutación: usar la carpeta temporal que el sitio arma para otras piezas
  const h = await openSite({ noDisk: true });
  try {
    await h.sends('maquina-a', list([card(41)]));
    refused(await h.asks('maquina-a', 'take', { ref: ref(41) }), 'sin_disco');
  } finally { await h.close(); }
});

test('T17 LoDeAntes_SigueIgual @story-12.2 @ac-17: el tope por segundo vale para los turnos, y un comando que no conoce contesta como un sitio anterior', async () => {
  // mutación: atender los turnos antes de contar el tope
  const h = await openSite();
  try {
    const r = await h.asks('maquina-a', 'otro');
    assert.strictEqual(r.status, 422);
    assert.ok(r.cuerpo.reglas.some((x) => x.includes('no conozco el comando «work-otro»')), r.texto);
    h.clock.t += 2000;
    const status = [];
    for (let i = 0; i < 11; i += 1) status.push(await h.asks('maquina-a', 'check', { ref: ref(i), n: 1 }, { still: true }));
    assert.deepStrictEqual(status.slice(0, 10).map((x) => x.status), Array(10).fill(409));
    assert.deepStrictEqual([status[10].status, status[10].cuerpo.codigo], [429, 'demasiados']);
  } finally { await h.close(); }
});
