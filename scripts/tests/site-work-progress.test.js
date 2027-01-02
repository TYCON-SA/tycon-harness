'use strict';
/*
 * site-work-progress.test.js — en qué va cada tarea (scripts/site/work-progress.js): su paso, a quién espera, su rama, y
 * pedirla sin tomarla.
 *
 * Los cruces van directo sobre el guardado, con dos copias del sitio sobre la misma carpeta: la puerta deja pasar diez
 * pedidos por segundo. Lo que dice la terminal se prueba en my-work.test.js.
 *
 * stable-data: las horas salen de `NOW` y de un reloj puesto a mano.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const {
  SITE, store, tmp, remove, MIN, DAY, NOW, TURN, A, B, card, ref, list, open, S1, S2, S1_OTHER_MACHINE, SB, both,
  granted, refused, namesNobody, arm, stoppedBefore, failing, openSite,
} = require('./lib/work-store-lab.js');

const HASH = 'a1'.repeat(32);
const whoAsks = (who) => ({ persona: who.persona, maquina: who.maquina });
const note = (k, who, id, n, what) => k.s.handle({ comando: 'work-step', ref: ref(id), session: who.session, n, ...what }, whoAsks(who));
const askFor = (k, who, id) => k.s.handle({ comando: 'work-ask', ref: typeof id === 'object' ? id : ref(id), every_minutes: 5 }, whoAsks(who));
const mine = (k, who) => k.s.handle({ comando: 'work-mine', every_minutes: 5 }, whoAsks(who));
const taskIn = (r, id) => granted(r).tasks.find((t) => t.ref.id === String(id));
const task = async (k, who, id) => taskIn(await mine(k, who), id);
const stateAndSince = (t) => [t.state, t.since];
const stepAndBranch = (t) => [t.step, t.branch];

const progress = (dir, id) => path.join(dir, 'work', 'progress', path.basename(store().cardFolder(dir, ref(id))));
const inProgress = (dir, id) => { try { return fs.readdirSync(progress(dir, id)).sort(); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } };
/** Una anotación armada a mano. Con `text`, tal cual: un archivo cortado. */
function armStep(dir, id, n, ms, what, text = null) {
  fs.mkdirSync(progress(dir, id), { recursive: true });
  fs.writeFileSync(path.join(progress(dir, id), `step-${n}-${ms}.json`), text === null ? JSON.stringify({ step: null, waiting: false, branch: null, text_hash: null, by: A, machine: 'maquina-a', at: ms, ...what }) : text);
}
function armAsk(dir, id, n, who) {
  const f = path.join(progress(dir, id), `ask-${n}`);
  fs.mkdirSync(f, { recursive: true });
  if (who !== undefined) fs.writeFileSync(path.join(f, 'who.json'), typeof who === 'string' ? who : JSON.stringify(who));
}

// ── El estado ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('T7 Estado_UnaSolaFuncion @story-12.3 @ac-7: el estado y desde cuándo, en cada combinación', () => {
  // mutación: comparar por la hora en vez del número, o preguntar por el turno vigente antes que por la espera
  const { stateOf } = require(path.join(SITE, 'work-progress.js'));
  const live = (n, since) => ({ n, live: true, since });
  const over = (n, since) => ({ n, live: false, since });
  const waits = (n, at) => ({ n, waiting: true, at });
  const goes = (n, at) => ({ n, waiting: false, at });
  const asked = (n, at) => ({ n, at });
  for (const [what, turn, step, ask, state, since] of [
    ['nada guardado', null, null, null, 'ready', null],
    ['con turno, sin anotar', live(1, 10), null, null, 'working', 10],
    ['terminó el turno, sin anotar', over(1, 20), null, null, 'ready', 20],
    ['con turno, anotó', live(1, 10), goes(1, 15), null, 'working', 10],
    ['terminó, había anotado', over(1, 20), goes(1, 15), null, 'ready', 20],
    ['con turno, espera', live(1, 10), waits(1, 15), null, 'waiting', 15],
    ['terminó, esperaba', over(1, 20), waits(1, 15), null, 'waiting', 15],
    ['esperaba, y la tomó otro turno', live(2, 30), waits(1, 15), null, 'working', 30],
    ['esperaba, otro la tomó y terminó', over(2, 40), waits(1, 15), null, 'ready', 40],
    ['pedida, sin ningún turno', null, null, asked(0, 5), 'asked', 5],
    ['pedida después de un turno', over(1, 20), null, asked(1, 25), 'asked', 25],
    ['pedida después de anotar', over(1, 20), goes(1, 15), asked(1, 25), 'asked', 25],
    ['pedida, y la tomaron', live(1, 10), null, asked(0, 5), 'working', 10],
    ['pedida, la tomaron y terminó', over(1, 20), null, asked(0, 5), 'ready', 20],
    ['pedida, la tomaron y espera', over(1, 20), waits(1, 15), asked(0, 5), 'waiting', 15],
    ['con el mismo número, el pedido es posterior', over(1, 20), waits(1, 15), asked(1, 25), 'asked', 25],
    ['pedida con el número del vigente', live(1, 10), goes(1, 15), asked(1, 25), 'working', 10],
    ['espera en un turno más nuevo que el pedido', over(2, 40), waits(2, 35), asked(1, 25), 'waiting', 35],
    ['esperaba hace mucho, y su turno ya se borró', null, waits(3, 15), null, 'waiting', 15],
    ['lo mismo, con un pedido anterior', null, waits(3, 15), asked(1, 5), 'waiting', 15],
    // la hora no cuenta: entre dos copias del sitio puede estar corrida
    ['anotó con la hora atrasada', live(2, 30), waits(2, 1), null, 'waiting', 1],
  ]) assert.deepStrictEqual(stateOf(turn, step, ask), { state, since }, what);
});

// ── En qué va ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('T1 Paso_EnTodasSusMaquinas @story-12.3 @ac-1: lo que se anota se ve en la otra máquina, también después de reiniciar el sitio', async () => {
  // mutación: guardar el paso en memoria, o poner la hora de la máquina
  const h = await openSite();
  const seen = async (m) => taskIn(await h.asks(m, 'mine', { session: undefined }), 4098);
  const lists = async () => { for (const m of ['maquina-a', 'maquina-a2']) await h.sends(m, list([card(4098, null)], { readAt: h.clock.t })); };
  try {
    await lists();
    const card4098 = ref(4098, null);
    const { n } = granted(await h.asks('maquina-a', 'take', { ref: card4098 }), 1);
    for (const step of ['plan', 'build', 'deliver']) {
      const r = granted(await h.asks('maquina-a', 'step', { ref: card4098, n, step, waiting: true, branch: 'fix/4098', text_hash: HASH, every_minutes: undefined }, { ahead: 2 * MIN }));
      assert.deepStrictEqual([r.state, r.at], ['waiting', h.clock.t]);
      await h.restart();
      await lists();
      for (const m of ['maquina-a', 'maquina-a2']) {
        assert.deepStrictEqual(await seen(m), { ref: card4098, state: 'waiting', step, since: r.at, branch: 'fix/4098', text_hash: HASH, asked_by: null }, `${step} en ${m}`);
      }
    }
  } finally { await h.close(); }
});

test('T1 Paso_EnTodasSusMaquinas @story-12.3 @ac-1: con su turno, `mine` dice quién la trabaja, en qué máquina y hasta cuándo', async () => {
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7, 8) });
    const t = granted(await k.ask('take', S1, 7), 1);
    assert.deepStrictEqual(granted(await mine(k, SB)).turns, [{ ref: ref(7), n: 1, person: A, machine: 'maquina-a', until: t.until }]);
    assert.deepStrictEqual(await task(k, SB, 8), { ref: ref(8), state: 'ready', step: null, since: null, branch: null, text_hash: null, asked_by: null });
  } finally { remove(dir); }
});

test('T2 Paso_SinTurno @story-12.3 @ac-2: sin el turno vigente no se anota, y lo anotado queda como estaba', async () => {
  // mutación: mirar sólo el número, o sólo que haya un turno vigente
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7, 8) });
    namesNobody(refused(await note(k, S1, 8, 1, { step: 'plan' }), 'turno_viejo'));
    granted(await k.ask('take', S1, 7), 1);
    granted(await note(k, S1, 7, 1, { step: 'plan', waiting: true, branch: 'fix/7' }));
    const files = () => inProgress(dir, 7).map((f) => [f, fs.readFileSync(path.join(progress(dir, 7), f), 'utf8')]);
    const before = files();
    assert.strictEqual(before.length, 1);
    for (const other of [S2, S1_OTHER_MACHINE, SB]) namesNobody(refused(await note(k, other, 7, 1, { step: 'build' }), 'turno_viejo'));
    k.clock.t = NOW + 31 * MIN;
    namesNobody(refused(await note(k, S1, 7, 1, { step: 'build' }), 'turno_viejo'));
    k.lists[A] = [list([card(7)], { readAt: k.clock.t })];
    granted(await k.ask('take', S2, 7), 2);
    assert.strictEqual(refused(await note(k, S1, 7, 1, { step: 'build' }), 'turno_viejo').machine, 'maquina-a', 'a quien lo tuvo se le dice quién la tiene');
    namesNobody(refused(await note(k, S2, 7, 1, { step: 'build' }), 'turno_viejo'));
    assert.deepStrictEqual(files(), before);
    assert.deepStrictEqual(inProgress(dir, 8), []);
  } finally { remove(dir); }
});

test('T3 Paso_SoloLaLista @story-12.3 @ac-3: un dato que no está en la lista se nombra, y su valor no queda en ningún lado', async () => {
  // mutación: guardar el pedido entero, o repetir el valor en el motivo
  const MARK = 'MARCA-SECRETA';
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    granted(await k.ask('take', S1, 7), 1);
    const no = async (what, field) => {
      const r = await note(k, S1, 7, 1, what);
      assert.deepStrictEqual([r.status, r.cuerpo.codigo], [422, 'cuerpo'], JSON.stringify(what));
      assert.ok(r.cuerpo.motivo.includes(field), `nombra ${field}: ${r.cuerpo.motivo}`);
      assert.ok(!JSON.stringify(r).includes(MARK), 'el valor no vuelve');
    };
    await no({ step: 'plan', title: MARK }, 'title');
    await no({ step: 'plan', plan: MARK }, 'plan');
    await no({ step: 'plan', ref: { ...ref(7), titulo: MARK } }, 'titulo');
    await no({ step: MARK }, 'step');
    await no({ step: 'plan', waiting: MARK }, 'waiting');
    await no({ branch: MARK.padEnd(201, 'x') }, 'branch');
    await no({ branch: `${MARK}\nfix` }, 'branch');
    // una rama que da vuelta lo que se lee, o que mueve el cursor de la terminal
    await no({ branch: `${MARK}‮` }, 'branch');
    await no({ branch: `${MARK}\u001b[2J` }, 'branch');
    await no({ branch: '' }, 'branch');
    await no({ branch: null }, 'branch');
    await no({ text_hash: 'a'.repeat(63) }, 'text_hash');
    await no({ text_hash: MARK.padEnd(64, 'z') }, 'text_hash');
    await no({}, 'step, waiting, branch, text_hash');
    const r = await k.s.handle({ comando: 'work-ask', ref: ref(7), every_minutes: 5, title: MARK }, whoAsks(S1));
    assert.deepStrictEqual([r.status, r.cuerpo.codigo], [422, 'cuerpo']);
    assert.deepStrictEqual(inProgress(dir, 7), []);
    for (const f of fs.readdirSync(dir, { recursive: true })) assert.ok(!String(f).includes(MARK));
    assert.ok(!k.log.some((l) => l.includes(MARK)), k.log.join('\n'));
    // y lo que sí va
    granted(await note(k, S1, 7, 1, { branch: 'ñ'.repeat(200) }));
    granted(await note(k, S1, 7, 1, { text_hash: 'AB'.repeat(32) }));
    assert.strictEqual((await task(k, S1, 7)).text_hash, 'ab'.repeat(32));
  } finally { remove(dir); }
});

// ── Pedir ────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('T4 Pedir_SinGastarTurno @story-12.3 @ac-4: pedir una tarjeta la deja pedida, y el que la toma recibe el número que le tocaba', async () => {
  // mutación: pedir reclamando un turno
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    const r = granted(await askFor(k, S1, 7));
    assert.deepStrictEqual([r.state, r.by, r.at], ['asked', A, NOW]);
    k.clock.t = NOW + MIN;
    for (const who of [S1, SB]) assert.deepStrictEqual(await task(k, who, 7), { ref: ref(7), state: 'asked', step: null, since: NOW, branch: null, text_hash: null, asked_by: A });
    assert.deepStrictEqual(granted(await mine(k, S1)).turns, []);
    granted(await k.ask('take', SB, 7), 1);
    granted(await k.ask('release', SB, 7, { n: 1 }));
    k.clock.t = NOW + 2 * MIN;
    assert.strictEqual(granted(await askFor(k, SB, 7)).at, NOW + 2 * MIN, 'después de un turno se la puede pedir de nuevo');
    granted(await k.ask('take', S1, 7), 2);
  } finally { remove(dir); }
});

test('T5 Pedir_DosVeces @story-12.3 @ac-5: pedirla otra vez contesta lo de la primera, desde cualquier máquina', async () => {
  // mutación: contestar quién pide ahora, en vez de lo guardado
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    const first = granted(await askFor(k, S1, 7));
    k.clock.t = NOW + 5 * MIN;
    for (const who of [S1, S1_OTHER_MACHINE, SB]) assert.deepStrictEqual(granted(await askFor(k, who, 7)), first);
    assert.deepStrictEqual(inProgress(dir, 7), ['ask-0']);
  } finally { remove(dir); }
});

test('T5 Pedir_DosVeces @story-12.3 @ac-5: una en curso o que espera contesta ya_empezada con su estado, y no cambia nada', async () => {
  // mutación: mirar sólo si hay un turno vigente
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    granted(await k.ask('take', S1, 7), 1);
    assert.strictEqual(refused(await askFor(k, SB, 7), 'ya_empezada').state, 'working');
    granted(await note(k, S1, 7, 1, { step: 'plan', waiting: true }));
    assert.strictEqual(refused(await askFor(k, SB, 7), 'ya_empezada').state, 'waiting');
    granted(await k.ask('release', S1, 7, { n: 1 }));
    assert.strictEqual(refused(await askFor(k, SB, 7), 'ya_empezada').state, 'waiting');
    assert.ok(!inProgress(dir, 7).some((f) => f.startsWith('ask-')));
  } finally { remove(dir); }
});

test('T5a Pedir_DosVeces @story-12.3 @ac-5: dos pedidos a la vez, por dos copias del sitio, 200 rondas', async () => {
  // mutación: que el segundo escriba lo suyo sin esperar al primero
  const dir = tmp();
  try {
    const n = 200;
    const lists = both(...Array.from({ length: n }, (_, i) => i));
    const fast = (ms) => new Promise((r) => setTimeout(r, ms / 100));
    const [one, two] = [open(dir, { lists, sleep: fast }), open(dir, { lists, clock: { t: NOW + MIN }, sleep: fast })];
    const won = { [A]: 0, [B]: 0 };
    for (let i = 0; i < n; i += 1) {
      const pair = i % 2 ? [askFor(one, S1, i), askFor(two, SB, i)] : [askFor(two, SB, i), askFor(one, S1, i)].reverse();
      const [a, b] = (await Promise.all(pair)).map((r) => granted(r));
      assert.deepStrictEqual(a, b, `la tarjeta ${i}`);
      assert.deepStrictEqual([a.by, a.at], [(await task(one, S1, i)).asked_by, (await task(one, S1, i)).since]);
      won[a.by] += 1;
    }
    assert.strictEqual(won[A] + won[B], n);
  } finally { remove(dir); }
});

test('T5b Pedir_DosVeces @story-12.3 @ac-5: un pedido y una sesión que la toma a la vez, 200 rondas: contesta el estado que vio al final', async (t) => {
  // mutación: no volver a mirar después de escribir
  const dir = tmp();
  try {
    const n = 200;
    const lists = both(...Array.from({ length: n }, (_, i) => i));
    let clock = 0;
    let look = 0;
    const turns = path.dirname(store().cardFolder(dir, ref(0)));
    const asker = open(dir, { lists, fsp: { ...fs.promises, readdir: (f, ...rest) => { if (path.dirname(String(f)) === turns) look = (clock += 1); return fs.promises.readdir(f, ...rest); } } });
    const taker = open(dir, { lists });
    const seen = { asked: 0, ya_empezada: 0 };
    for (let i = 0; i < n; i += 1) {
      let taken = Infinity;
      const wait = async (turnsToWait) => { for (let j = 0; j < turnsToWait; j += 1) await fs.promises.stat(dir); };
      const [r, given] = await Promise.all([
        wait(i % 2 ? i % 9 : 0).then(() => askFor(asker, S1, i)),
        wait(i % 2 ? 0 : i % 80).then(() => taker.ask('take', SB, i)).then((x) => { taken = (clock += 1); return x; }),
      ]);
      granted(given, 1);
      if (r.cuerpo.ok) {
        assert.strictEqual(r.cuerpo.state, 'asked');
        assert.ok(look < taken, `la tarjeta ${i}: miró después de que la sesión ya la tenía, y dijo que quedó pedida`);
      } else assert.strictEqual(refused(r, 'ya_empezada').state, 'working');
      seen[r.cuerpo.ok ? 'asked' : 'ya_empezada'] += 1;
      assert.strictEqual((await task(asker, S1, i)).state, 'working', 'y la sesión que la tomó la tiene');
    }
    t.diagnostic(`pedida ${seen.asked}, ya empezada ${seen.ya_empezada}`);
    assert.ok(seen.asked && seen.ya_empezada, `hubo cruce en los dos sentidos: ${JSON.stringify(seen)}`);
  } finally { remove(dir); }
});

test('T5c Pedir_DosVeces @story-12.3 @ac-5: si la tomaron mientras se escribía el pedido, contesta ya_empezada', async () => {
  // mutación: no volver a mirar después de escribir
  const dir = tmp();
  try {
    const slow = stoppedBefore('rename', /^who\.json/);
    const a = open(dir, { lists: both(7), fsp: slow.fsp });
    const b = open(dir, { lists: both(7) });
    const ra = askFor(a, S1, 7);
    await Promise.race([slow.reached, ra]);
    granted(await b.ask('take', SB, 7), 1);
    slow.go();
    assert.strictEqual(refused(await ra, 'ya_empezada').state, 'working');
  } finally { remove(dir); }
});

test('T6 Pedir_NoEsTuya @story-12.3 @ac-6: una de otro, una inventada, y sin ninguna lectura', async () => {
  // mutación: mirar primero en qué está, y decirlo de una tarjeta ajena
  const h = await openSite();
  const ask = (m, id) => h.asks(m, 'ask', { ref: ref(id), session: undefined });
  try {
    refused(await ask('maquina-a', 41), 'sin_leer');
    refused(await h.asks('maquina-a', 'mine', { session: undefined }), 'sin_leer');
    await h.sends('maquina-a', list([card(41)]));
    await h.sends('maquina-b', list([card(77)]));
    granted(await h.asks('maquina-b', 'take', { ref: ref(77) }), 1);
    for (const id of [77, 999]) {
      const x = await ask('maquina-a', id);
      assert.ok(!('state' in refused(x, 'no_es_tuya')));
      assert.ok(!x.texto.includes(B) && !x.texto.includes('maquina-b'), x.texto);
    }
    granted(await ask('maquina-a', 41));
  } finally { await h.close(); }
});

// ── Al vencer, al soltar y al tomar ──────────────────────────────────────────────────────────────────────────────────

for (const waiting of [true, false]) {
  const what = waiting ? 'esperando' : 'en curso';
  for (const [how, end] of [
    ['al vencer', async (k) => { k.clock.t = NOW + 31 * MIN; return NOW + TURN; }],
    ['al soltar', async (k) => { k.clock.t = NOW + 20 * MIN; granted(await k.ask('release', S1, 7, { n: 1 })); return NOW + 20 * MIN; }],
    ['al soltar con la rama', async (k) => {
      k.clock.t = NOW + 20 * MIN;
      const r = granted(await note(k, S1, 7, 1, { branch: 'fix/otra' }));
      assert.strictEqual(r.state, waiting ? 'waiting' : 'working');
      granted(await k.ask('release', S1, 7, { n: 1 }));
      return NOW + 20 * MIN;
    }],
  ]) {
    test(`T8 Estado_AlVencer @story-12.3 @ac-8: ${what}, ${how}`, async () => {
      // mutación: que una rama sola corra la hora, o que soltar saque la espera
      const dir = tmp();
      try {
        const k = open(dir, { lists: both(7) });
        granted(await k.ask('take', S1, 7), 1);
        k.clock.t = NOW + 10 * MIN;
        granted(await note(k, S1, 7, 1, { step: 'plan', waiting, branch: 'fix/7', text_hash: HASH }));
        const ended = await end(k);
        assert.deepStrictEqual(await task(k, S1, 7), { ref: ref(7), state: waiting ? 'waiting' : 'ready', step: 'plan', since: waiting ? NOW + 10 * MIN : ended, branch: how.includes('rama') ? 'fix/otra' : 'fix/7', text_hash: HASH, asked_by: null });
      } finally { remove(dir); }
    });
  }
}

test('T8 Estado_AlVencer @story-12.3 @ac-8: si el disco se llena justo al anotar la hora en que se soltó, sigue suelta, sin desde cuándo', async () => {
  // mutación: contar como suelto sólo el que tiene su hora
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7), fsp: { ...fs.promises, writeFile: async (f, ...rest) => { if (path.basename(f) !== 'released') return fs.promises.writeFile(f, ...rest); await fs.promises.writeFile(f, ''); throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }); } } });
    granted(await k.ask('take', S1, 7), 1);
    assert.strictEqual((await k.ask('release', S1, 7, { n: 1 })).cuerpo.codigo, 'disco');
    assert.deepStrictEqual(stateAndSince(await task(k, S1, 7)), ['ready', null]);
    granted(await k.ask('take', SB, 7), 2);
  } finally { remove(dir); }
});

test('T8 Estado_AlVencer @story-12.3 @ac-8: un turno que se renovó sigue en curso desde que se tomó, también después de la limpieza', async () => {
  // mutación: contar desde la última renovación
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    granted(await k.ask('take', S1, 7), 1);
    for (const m of [10, 25, 40]) { k.clock.t = NOW + m * MIN; granted(await k.ask('renew', S1, 7, { n: 1 })); }
    await k.s.clean();
    assert.deepStrictEqual(stateAndSince(await task(k, S1, 7)), ['working', NOW]);
  } finally { remove(dir); }
});

test('T9 Estado_AlTomarla @story-12.3 @ac-9: con un turno nuevo deja de esperar, y conserva el paso y la rama hasta que se anote otro', async () => {
  // mutación: borrar el paso al tomarla
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7, 8) });
    granted(await k.ask('take', S1, 7), 1);
    granted(await note(k, S1, 7, 1, { step: 'plan', waiting: true, branch: 'fix/7', text_hash: HASH }));
    granted(await k.ask('release', S1, 7, { n: 1 }));
    k.clock.t = NOW + 5 * MIN;
    granted(await k.ask('take', SB, 7), 2);
    let t = await task(k, S1, 7);
    assert.deepStrictEqual([...stateAndSince(t), ...stepAndBranch(t)], ['working', NOW + 5 * MIN, 'plan', 'fix/7']);
    // un paso sin la rama ni la huella: quedan las de antes
    granted(await note(k, SB, 7, 2, { step: 'build' }));
    t = await task(k, S1, 7);
    assert.deepStrictEqual([t.state, ...stepAndBranch(t), t.text_hash], ['working', 'build', 'fix/7', HASH]);
    // y una pedida
    granted(await askFor(k, S1, 8));
    granted(await k.ask('take', S1, 8), 1);
    t = await task(k, S1, 8);
    assert.deepStrictEqual([...stateAndSince(t), t.asked_by], ['working', NOW + 5 * MIN, null]);
  } finally { remove(dir); }
});

test('T9 Estado_AlTomarla @story-12.3 @ac-9: la misma sesión que no soltó recibe el mismo número, y sigue esperando hasta el paso siguiente', async () => {
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    granted(await k.ask('take', S1, 7), 1);
    granted(await note(k, S1, 7, 1, { step: 'plan', waiting: true }));
    granted(await k.ask('take', S1, 7), 1);
    assert.deepStrictEqual(stateAndSince(await task(k, S1, 7)), ['waiting', NOW]);
    granted(await note(k, S1, 7, 1, { step: 'build' }));
    assert.strictEqual((await task(k, S1, 7)).state, 'working');
  } finally { remove(dir); }
});

test('T9 Estado_AlTomarla @story-12.3 @ac-9: un turno nuevo que suelta con la rama no la vuelve a poner a esperar', async () => {
  // mutación: copiar la espera de una anotación de otro turno
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    granted(await k.ask('take', S1, 7), 1);
    granted(await note(k, S1, 7, 1, { step: 'plan', waiting: true }));
    granted(await k.ask('release', S1, 7, { n: 1 }));
    granted(await k.ask('take', S2, 7), 2);
    assert.strictEqual(granted(await note(k, S2, 7, 2, { branch: 'fix/7' })).state, 'working');
    granted(await k.ask('release', S2, 7, { n: 2 }));
    const t = await task(k, S1, 7);
    assert.deepStrictEqual([t.state, ...stepAndBranch(t)], ['ready', 'plan', 'fix/7']);
  } finally { remove(dir); }
});

test('T9 Estado_AlTomarla @story-12.3 @ac-9: un número que se perdió en la carrera, o quedó a medio escribir, no la saca de esperar', async () => {
  // mutación: tomar como último turno el número más alto
  const dir = tmp();
  try {
    const listAt = (t) => [list([card(7)], { readAt: t })];
    const a = open(dir, { lists: { [A]: listAt(NOW) } });
    granted(await a.ask('take', S1, 7), 1);
    granted(await note(a, S1, 7, 1, { step: 'plan', waiting: true }));
    // la otra copia del sitio la ve vencida y reclama el 2; antes de que escriba su hora, la primera renueva
    const slow = stoppedBefore('writeFile', /^until-/);
    const b = open(dir, { clock: { t: NOW + TURN + 1 }, lists: { [B]: listAt(NOW + TURN) }, fsp: slow.fsp });
    const rb = b.ask('take', SB, 7);
    await Promise.race([slow.reached, rb]);
    a.clock.t = NOW + TURN - 1;
    granted(await a.ask('renew', S1, 7, { n: 1 }), 1);
    slow.go();
    refused(await rb, 'tomada');
    assert.deepStrictEqual(stateAndSince(await task(a, S1, 7)), ['waiting', NOW]);
    a.clock.t = NOW + 3 * TURN;
    a.lists[A] = listAt(a.clock.t);
    assert.deepStrictEqual(stateAndSince(await task(a, S1, 7)), ['waiting', NOW], 'con el turno vencido');
    arm(dir, ref(7), 3);
    assert.deepStrictEqual(stateAndSince(await task(a, S1, 7)), ['waiting', NOW], 'con otro a medio escribir');
    assert.strictEqual(refused(await askFor(a, S1, 7), 'ya_empezada').state, 'waiting');
  } finally { remove(dir); }
});

// ── Quién lo ve ──────────────────────────────────────────────────────────────────────────────────────────────────────

test('T10 Ver_SoloSusDuenos @story-12.3 @ac-10: la ven sus dos dueños, quien mantiene no, y al cambiar de manos la ve la nueva', async () => {
  // mutación: darle a quien mantiene las tarjetas de todos
  const h = await openSite();
  const see = async (m) => granted(await h.asks(m, 'mine', { session: undefined })).tasks;
  const ids = (tasks) => tasks.map((t) => t.ref.id).sort();
  try {
    await h.sends('maquina-a', list([card(41), card(50)]));
    await h.sends('maquina-b', list([card(41), card(60)]));
    await h.sends('maquina-l', list([card(70)]));
    granted(await h.asks('maquina-a', 'take', { ref: ref(41) }), 1);
    granted(await h.asks('maquina-a', 'step', { ref: ref(41), n: 1, step: 'review', branch: 'fix/41', every_minutes: undefined }));
    const [a, b, l] = [await see('maquina-a'), await see('maquina-b'), await see('maquina-l')];
    assert.deepStrictEqual([ids(a), ids(b), ids(l)], [['41', '50'], ['41', '60'], ['70']]);
    assert.deepStrictEqual(a.find((t) => t.ref.id === '41'), b.find((t) => t.ref.id === '41'));
    assert.deepStrictEqual(granted(await h.asks('maquina-l', 'mine', { session: undefined })).turns, []);
    // pasa a quien mantiene
    h.clock.t += MIN;
    await h.sends('maquina-a', list([card(50)], { readAt: h.clock.t }));
    await h.sends('maquina-l', list([card(70), card(41)], { readAt: h.clock.t }));
    assert.deepStrictEqual(ids(await see('maquina-a')), ['50']);
    assert.deepStrictEqual(stepAndBranch((await see('maquina-l')).find((t) => t.ref.id === '41')), ['review', 'fix/41']);
  } finally { await h.close(); }
});

test('T10 Ver_SoloSusDuenos @story-12.3 @ac-10: la lista vieja de una máquina apagada no muestra lo que ya pasó a otra persona', async () => {
  // mutación: juntar todas las listas, también las viejas
  const dir = tmp();
  try {
    const old = (ids, platform) => list(ids.map((i) => card(i)), { readAt: NOW - 2 * DAY, platform });
    const k = open(dir, { lists: { [A]: [old([41, 50]), list([card(50)]), old([90], 'tool-b'), list([card(91)], { platform: 'tool-b', readAt: NOW - DAY })] } });
    assert.deepStrictEqual(granted(await mine(k, S1)).tasks.map((t) => [t.ref.platform, t.ref.id]), [['tool-a', '50'], ['tool-b', '91']]);
    // sin ninguna reciente, la última buena: se sigue viendo en qué va, aunque no se la pueda pedir
    k.lists[A] = [old([41])];
    assert.strictEqual((await task(k, S1, 41)).state, 'ready');
    refused(await askFor(k, S1, 41), 'sin_leer');
    // dos máquinas de la misma persona con listas recientes: las dos, cada tarjeta una vez
    k.lists[A] = [list([card(41), card('#50')]), list([card(50, 'Acme/Web'), card(51)])];
    assert.deepStrictEqual(granted(await mine(k, S1)).tasks.length, 3);
  } finally { remove(dir); }
});

// ── El disco que falla ───────────────────────────────────────────────────────────────────────────────────────────────

for (const op of ['writeFile', 'rename']) {
  test(`T11 Disco_LoUltimoEntero @story-12.3 @ac-11: si falla ${op}, contesta disco y queda lo anterior`, async () => {
    // mutación: escribir encima de la última
    const dir = tmp();
    try {
      const broken = { on: false };
      const k = open(dir, { lists: both(7, 8), fsp: failing(op, /^(step-|who\.json\.)/, broken) });
      granted(await k.ask('take', S1, 7), 1);
      granted(await note(k, S1, 7, 1, { step: 'plan', waiting: true, branch: 'fix/7' }));
      const before = [await task(k, S1, 7), inProgress(dir, 7)];
      broken.on = true;
      for (const r of [await note(k, S1, 7, 1, { step: 'build' }), await askFor(k, S1, 8)]) assert.deepStrictEqual([r.status, r.cuerpo.codigo], [500, 'disco']);
      assert.deepStrictEqual([await task(k, S1, 7), inProgress(dir, 7)], before, 'y ningún archivo a medio escribir');
      assert.strictEqual((await task(k, S1, 8)).state, 'ready');
      assert.ok(k.log.some((l) => l.includes('ENOSPC')));
      broken.on = false;
      granted(await note(k, S1, 7, 1, { step: 'build' }));
    } finally { remove(dir); }
  });
}

test('T11 Disco_LoUltimoEntero @story-12.3 @ac-11: una anotación cortada a la mitad no cuenta: vale la anterior', async () => {
  // mutación: leer sólo la más nueva
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    granted(await k.ask('take', S1, 7), 1);
    granted(await note(k, S1, 7, 1, { step: 'plan', waiting: true, branch: 'fix/7' }));
    armStep(dir, 7, 1, NOW + 1, null, '{"step":"buil');
    armStep(dir, 7, 1, NOW + 2, null, '');
    // y una que no llegó a tener su nombre: quien la mandó leyó «disco»
    fs.writeFileSync(path.join(progress(dir, 7), `step-1-${NOW + 3}.json.0a0b0c0d.tmp`), JSON.stringify({ step: 'deliver', waiting: false, branch: 'otra', at: NOW + 3 }));
    const t = await task(k, S1, 7);
    assert.deepStrictEqual([t.state, ...stepAndBranch(t)], ['waiting', 'plan', 'fix/7']);
    // la que sigue copia de la entera, y queda por encima de las cortadas
    k.clock.t = NOW + 3;
    granted(await note(k, S1, 7, 1, { step: 'build' }));
    assert.deepStrictEqual(stepAndBranch(await task(k, S1, 7)), ['build', 'fix/7']);
  } finally { remove(dir); }
});

test('T11 Disco_LoUltimoEntero @story-12.3 @ac-11: con el reloj del sitio atrasado, la última anotación igual es la última', async () => {
  // mutación: nombrar el archivo con la hora, sin mirar la anterior
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    granted(await k.ask('take', S1, 7), 1);
    granted(await note(k, S1, 7, 1, { step: 'plan' }));
    granted(await note(k, S1, 7, 1, { step: 'build' }));
    k.clock.t = NOW - 5 * MIN;
    granted(await note(k, S1, 7, 1, { step: 'review' }));
    assert.strictEqual((await task(k, S1, 7)).step, 'review');
  } finally { remove(dir); }
});

test('T11 Disco_LoUltimoEntero @story-12.3 @ac-11: un sitio sin disco no anota, no pide y no lista', async () => {
  const h = await openSite({ noDisk: true });
  try {
    await h.sends('maquina-a', list([card(41)]));
    refused(await h.asks('maquina-a', 'step', { ref: ref(41), n: 1, step: 'plan', every_minutes: undefined }), 'sin_disco');
    refused(await h.asks('maquina-a', 'ask', { ref: ref(41), session: undefined }), 'sin_disco');
    refused(await h.asks('maquina-a', 'mine', { session: undefined }), 'sin_disco');
  } finally { await h.close(); }
});

for (const [what, who] of [['sin su who.json', undefined], ['con su who.json cortado', '{"by":"dev']]) {
  test(`T11 Disco_LoUltimoEntero @story-12.3 @ac-11: un pedido ${what} se espera dos segundos, y lo completa el que llegó`, async () => {
    // mutación: completarlo sin esperar, o esperarlo para siempre
    const dir = tmp();
    try {
      armAsk(dir, 7, 0, who);
      let slept = 0;
      const k = open(dir, { lists: both(7), sleep: async (ms) => { slept += ms; } });
      assert.strictEqual((await task(k, SB, 7)).state, 'ready', 'a medio escribir no cuenta');
      const r = granted(await askFor(k, SB, 7));
      assert.deepStrictEqual([r.by, r.at, slept], [B, NOW, 2000]);
      assert.deepStrictEqual(inProgress(dir, 7), ['ask-0']);
    } finally { remove(dir); }
  });
}

test('T11 Disco_LoUltimoEntero @story-12.3 @ac-11: quien llega segundo mientras el primero escribe lee lo del primero', async () => {
  const dir = tmp();
  try {
    const slow = stoppedBefore('rename', /^who\.json/);
    const a = open(dir, { lists: both(7), fsp: slow.fsp });
    const ra = askFor(a, S1, 7);
    await Promise.race([slow.reached, ra]);
    let waited = 0;
    const b = open(dir, { clock: { t: NOW + MIN }, lists: both(7), sleep: async () => { waited += 1; slow.go(); await ra; } });
    const rb = await askFor(b, SB, 7);
    assert.strictEqual(waited, 1, 'esperó al primero');
    assert.deepStrictEqual(granted(rb), granted(await ra));
    assert.strictEqual(rb.cuerpo.by, A);
  } finally { remove(dir); }
});

// ── La limpieza ──────────────────────────────────────────────────────────────────────────────────────────────────────

test('T13 Limpieza_DejaLoUltimo @story-12.3 @ac-13: de doce pasos y tres pedidos quedan uno y uno, los más nuevos', async () => {
  // mutación: ordenar los nombres como texto: step-10 quedaría antes que step-9
  const { esperarHasta } = require('./lib/time-budget.js');
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7, 9) });
    for (let n = 1; n <= 12; n += 1) armStep(dir, 7, n, NOW - n * MIN, { step: n === 12 ? 'review' : 'read' });
    for (const n of [0, 9, 11]) armAsk(dir, 7, n, { by: A, at: NOW });
    fs.writeFileSync(path.join(progress(dir, 7), `step-3-${NOW}.json.0a0b0c0d.tmp`), '{');
    // el primer pedido del día la larga, sin esperarla
    granted(await k.ask('take', S1, 9), 1);
    await esperarHasta(() => inProgress(dir, 7).length === 2, { que: 'la limpieza del primer pedido' });
    assert.deepStrictEqual(inProgress(dir, 7), ['ask-11', `step-12-${NOW - 12 * MIN}.json`]);
    await k.s.clean();
    assert.strictEqual(inProgress(dir, 7).length, 2, 'una segunda pasada no saca nada más');
    assert.strictEqual((await task(k, S1, 7)).step, 'review');
  } finally { remove(dir); }
});

test('T13 Limpieza_DejaLoUltimo @story-12.3 @ac-13: no saca la última entera porque haya una cortada más nueva', async () => {
  // mutación: quedarse con el nombre más nuevo sin leerlo
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    armStep(dir, 7, 1, NOW, { step: 'read' });
    armStep(dir, 7, 1, NOW + 1, { step: 'plan' });
    armStep(dir, 7, 1, NOW + 2, null, '{"st');
    await k.s.clean();
    assert.strictEqual((await task(k, S1, 7)).step, 'plan');
    assert.ok(!inProgress(dir, 7).includes(`step-1-${NOW}.json`));
  } finally { remove(dir); }
});

test('T13 Limpieza_DejaLoUltimo @story-12.3 @ac-13: una sesión que anota sin parar no llena el disco', async () => {
  // mutación: borrar sólo en la limpieza del día
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    granted(await k.ask('take', S1, 7), 1);
    for (let i = 0; i < 30; i += 1) granted(await note(k, S1, 7, 1, { step: i % 2 ? 'build' : 'review' }));
    // la última y la anterior: quien la está leyendo justo cuando llega otra encuentra una entera
    assert.strictEqual(inProgress(dir, 7).length, 2);
    for (let n = 1; n <= 10; n += 1) { granted(await k.ask('release', S1, 7, { n })); granted(await askFor(k, S1, 7)); granted(await k.ask('take', S1, 7), n + 1); }
    assert.deepStrictEqual(inProgress(dir, 7).filter((f) => f.startsWith('ask-')), ['ask-10', 'ask-9']);
  } finally { remove(dir); }
});

test('T13 Limpieza_DejaLoUltimo @story-12.3 @ac-13: una tarjeta que no se puede limpiar queda en el registro, y sigue con las demás', async () => {
  const dir = tmp();
  try {
    const k = open(dir, { fsp: { ...fs.promises, rm: async (f, ...rest) => { if (f.startsWith(progress(dir, 7))) throw Object.assign(new Error('no'), { code: 'EPERM' }); return fs.promises.rm(f, ...rest); } } });
    for (const id of [7, 8]) for (const ms of [NOW, NOW + 1]) armStep(dir, id, 1, ms, { step: 'read' });
    await k.s.clean();
    assert.deepStrictEqual([inProgress(dir, 7).length, inProgress(dir, 8).length], [2, 1]);
    assert.strictEqual(k.log.filter((l) => l.includes('EPERM')).length, 1, k.log.join('\n'));
  } finally { remove(dir); }
});

// ── No-regresión ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('T14 LoDeAntes_SigueIgual @story-12.3 @ac-14: un turno se pide, se renueva y se suelta sin anotar ningún paso', async () => {
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    granted(await k.ask('take', S1, 7), 1);
    for (const c of ['renew', 'check', 'release']) granted(await k.ask(c, S1, 7, { n: 1 }));
    assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'work')), ['turns']);
    // turnos que dejó un sitio de una versión anterior: sin la hora en que se dieron ni en la que se soltaron
    arm(dir, ref(7), 2, { who: S1, untils: [NOW + TURN], released: true });
    assert.deepStrictEqual(stateAndSince(await task(k, S1, 7)), ['ready', null]);
    arm(dir, ref(7), 3, { who: S1, untils: [NOW + 20 * MIN, NOW + 25 * MIN] });
    assert.deepStrictEqual(stateAndSince(await task(k, S1, 7)), ['working', NOW - 10 * MIN]);
    // y uno que se perdió en la carrera sin su marca: el vigente es el que cuenta
    arm(dir, ref(7), 4, { who: S2, untils: [NOW + TURN], released: true });
    assert.deepStrictEqual(stateAndSince(await task(k, S1, 7)), ['working', NOW - 10 * MIN]);
  } finally { remove(dir); }
});

test('T14 LoDeAntes_SigueIgual @story-12.3 @ac-14: un pedido sin tarjeta, sin sesión o sin número no se atiende, y cada comando pide lo suyo', async () => {
  const dir = tmp();
  try {
    const k = open(dir, { lists: both(7) });
    for (const doc of [
      { comando: 'work-step', session: 's1', n: 1, step: 'plan' }, { comando: 'work-step', ref: ref(7), n: 1, step: 'plan' },
      { comando: 'work-step', ref: ref(7), session: 's1', step: 'plan' }, { comando: 'work-ask' }, { comando: 'work-ask', ref: { platform: 'tool-a' } },
    ]) {
      const r = await k.s.handle(doc, whoAsks(S1));
      assert.deepStrictEqual([r.status, r.cuerpo.codigo], [422, 'pedido'], JSON.stringify(doc));
    }
    assert.ok(!fs.existsSync(path.join(dir, 'work')), 'no deja nada en el disco');
  } finally { remove(dir); }
});
