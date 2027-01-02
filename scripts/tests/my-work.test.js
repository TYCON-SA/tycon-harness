'use strict';
/*
 * my-work.test.js — lo tuyo desde la terminal (scripts/tools/my-work.js): anotar en qué va una tarea, pedirla, soltarla y
 * ver en qué está cada una.
 *
 * Le habla al sitio de verdad, firmando con la llave de una máquina de juguete que vive en una casa temporal. Las fallas que
 * el sitio de prueba no puede dar salen de un servidor de mentira que contesta lo que se le pide.
 *
 * stable-data: las horas salen de `NOW` y del reloj a mano del sitio, que también es el de la máquina.
 */
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { store, tmp, remove, MIN, DAY, NOW, card, ref, list, granted, openSite } = require('./lib/work-store-lab.js');

const TOOL = path.join(__dirname, '..', 'tools', 'my-work.js');
const my = () => require(TOOL);
const SESSION = 'sesion-a';
const clockOf = (ms) => { const d = new Date(ms); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
/** «las 9:20», o «la 1:05». */
const at = (ms) => `${new Date(ms).getHours() === 1 ? 'la' : 'las'} ${clockOf(ms)}`;

/** Corre el comando como una máquina: `{ code, out }`. */
async function run(argv, { home, site, now = () => NOW, env = { TYCON_SESSION_ID: SESSION } }) {
  const lines = [];
  const code = await my().run(argv, { home, site, now, env, out: (l) => lines.push(l) });
  return { code, out: lines.join('\n') };
}
const did = (r) => { assert.strictEqual(r.code, 0, r.out); return r.out; };
const github = (id) => ['--platform', 'tool-a', '--project', 'acme/web', '--id', String(id)];

/** El sitio con una máquina lista para correr comandos: `cmd(máquina, …argv)`. */
async function office() {
  const h = await openSite({ ownAddress: true });
  const homes = {};
  const cmd = (machine, ...argv) => {
    h.clock.t += 200;
    homes[machine] = homes[machine] || h.homeOf(machine);
    return run(argv, { home: homes[machine], site: h.publicUrl, now: () => h.clock.t });
  };
  return { ...h, h, cmd, take: async (machine, r) => granted(await h.asks(machine, 'take', { ref: r, session: SESSION })).n };
}

/** Un servidor que contesta siempre lo mismo, con el encabezado del sitio o sin él. */
async function answers(status, body, { header = true } = {}) {
  const { SITE_HEADER } = require('../tools/office/fields.js');
  const server = http.createServer((req, res) => { req.resume(); req.on('end', () => { res.writeHead(status, { ...(header ? { [SITE_HEADER]: '1' } : {}), 'content-type': 'application/json' }); res.end(body ? JSON.stringify(body) : ''); }); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

// ── En qué va ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('T1 Paso_EnTodasSusMaquinas @story-12.3 @ac-1: se anota en una máquina y la otra lee la frase entera', async () => {
  // mutación: la hora de la máquina que lista, o la misma frase en los tres pasos
  const o = await office();
  const card4098 = ['--platform', 'tool-a', '--id', '4098'];
  try {
    for (const m of ['maquina-a', 'maquina-a2']) await o.h.sends(m, list([card(4098, null)]));
    const n = await o.take('maquina-a', ref(4098, null));
    for (const [step, phrase] of [['plan', 'espera tu «Dale»'], ['deliver', 'espera que mires el pedido de cambio'], ['build', 'espera una respuesta tuya']]) {
      const said = did(await o.cmd('maquina-a', 'step', ...card4098, '--turn', String(n), '--step', step, '--waiting'));
      const since = o.h.clock.t;
      o.h.clock.t += 2 * MIN;
      const line = `4098, ${phrase} desde ${at(since)}`;
      assert.strictEqual(said, line);
      for (const m of ['maquina-a', 'maquina-a2']) assert.strictEqual(did(await o.cmd(m, 'mine')), line, m);
    }
    const hash = my().textHash('Un título', 'El texto');
    did(await o.cmd('maquina-a', 'step', ...card4098, '--turn', String(n), '--step', 'plan', '--waiting', '--branch', 'fix/4098', '--text-hash', hash));
    assert.strictEqual(did(await o.cmd('maquina-a2', 'mine')), `4098, espera tu «Dale» desde ${at(o.h.clock.t - 200)}, en la rama fix/4098`);
    const json = JSON.parse(did(await o.cmd('maquina-a2', 'mine', '--json')));
    assert.deepStrictEqual([json.tasks[0].text_hash, json.turns[0].machine], [hash, 'maquina-a']);
  } finally { await o.h.close(); }
});

test('T1 Paso_EnTodasSusMaquinas @story-12.3 @ac-1: cada estado tiene su frase, y lo que espera va primero', async () => {
  const o = await office();
  const step = async (id, ...what) => did(await o.cmd('maquina-a', 'step', ...github(id), '--turn', '1', ...what));
  try {
    await o.h.sends('maquina-a', list([card(1), card(2), card(3), card(4), card(5)]));
    for (const id of [2, 3, 5]) assert.strictEqual(await o.take('maquina-a', ref(id)), 1);
    const taken = o.h.clock.t;
    await step(2, '--step', 'build', '--branch', 'fix/2');
    await step(3, '--step', 'review', '--branch', 'fix/3');
    did(await o.cmd('maquina-a', 'release', ...github(3), '--turn', '1'));
    const asked = did(await o.cmd('maquina-a', 'ask', ...github(4)));
    const askedAt = o.h.clock.t;
    await step(5, '--step', 'plan', '--waiting');
    const waits = o.h.clock.t;
    assert.strictEqual(asked, `acme/web#4, pedida desde ${at(askedAt)}`);
    assert.deepStrictEqual(did(await o.cmd('maquina-a', 'mine')).split('\n'), [
      `acme/web#5, espera tu «Dale» desde ${at(waits)}`,
      `acme/web#2, en curso desde ${at(taken)}, va por «programar», en la rama fix/2`,
      `acme/web#4, pedida desde ${at(askedAt)}`,
      'acme/web#1, para empezar',
      'acme/web#3, para empezar, quedó en «revisar», en la rama fix/3',
    ]);
  } finally { await o.h.close(); }
});

test('T1 Paso_EnTodasSusMaquinas @story-12.3 @ac-1: una hora de otro día lleva el día, y la una va en singular', () => {
  const { when } = my();
  const noon = new Date(2026, 11, 4, 12, 0).getTime();
  assert.strictEqual(when(new Date(2026, 11, 4, 9, 20).getTime(), noon), 'las 9:20');
  assert.strictEqual(when(new Date(2026, 11, 4, 1, 5).getTime(), noon), 'la 1:05');
  assert.strictEqual(when(new Date(2026, 11, 3, 23, 0).getTime(), noon), 'el 3/12 a las 23:00');
});

test('T1 Paso_EnTodasSusMaquinas @story-12.3 @ac-1: la huella del texto cambia con el título y con el texto', () => {
  const { textHash } = my();
  assert.match(textHash('a', 'b'), /^[0-9a-f]{64}$/);
  assert.strictEqual(textHash('a', 'b'), crypto.createHash('sha256').update('a\nb').digest('hex'));
  assert.notStrictEqual(textHash('ab', ''), textHash('a', 'b'));
  assert.strictEqual(textHash('a', null), textHash('a', ''), 'una tarjeta sin texto');
});

// ── Pedir y soltar ───────────────────────────────────────────────────────────────────────────────────────────────────

test('T5 Pedir_DosVeces @story-12.3 @ac-5: la segunda vez dice lo mismo, y una en curso dice en qué está', async () => {
  const o = await office();
  try {
    await o.h.sends('maquina-a', list([card(41), card(42)]));
    const first = did(await o.cmd('maquina-a', 'ask', ...github(41)));
    o.h.clock.t += 3 * MIN;
    assert.strictEqual(did(await o.cmd('maquina-a', 'ask', ...github(41))), first);
    await o.take('maquina-a', ref(42));
    const r = await o.cmd('maquina-a', 'ask', ...github(42));
    assert.strictEqual(r.code, 1);
    assert.match(r.out, /ya la empezaron: está en curso/);
    const other = await o.cmd('maquina-a', 'ask', ...github(99));
    assert.strictEqual(other.code, 1);
    assert.match(other.out, /no está entre tus tarjetas asignadas/);
  } finally { await o.h.close(); }
});

test('T8 Estado_AlVencer @story-12.3 @ac-8: soltar con la rama la anota antes, y si no se puede anotar no suelta', async () => {
  // mutación: soltar primero, o soltar aunque la rama no se haya anotado
  const o = await office();
  const release = (id, ...more) => o.cmd('maquina-a', 'release', ...github(id), '--turn', '1', ...more);
  const check = async (id) => (await o.h.asks('maquina-a', 'check', { ref: ref(id), session: SESSION, n: 1 })).cuerpo.ok;
  try {
    await o.h.sends('maquina-a', list([card(41), card(42)]));
    for (const id of [41, 42]) await o.take('maquina-a', ref(id));
    did(await o.cmd('maquina-a', 'step', ...github(41), '--turn', '1', '--step', 'build'));
    assert.strictEqual(did(await release(41, '--branch', 'fix/41')), 'acme/web#41: quedó libre');
    assert.strictEqual(await check(41), false);
    assert.match(did(await o.cmd('maquina-a', 'mine')), /^acme\/web#41, para empezar, quedó en «programar», en la rama fix\/41$/m);
    const bad = await release(42, '--branch', 'x'.repeat(201));
    assert.strictEqual(bad.code, 1);
    assert.match(bad.out, /branch.*no la solté: sin --branch se suelta igual/s);
    assert.strictEqual(await check(42), true, 'sigue con su turno');
    did(await release(42));
    const again = await release(42);
    assert.strictEqual(again.code, 1);
    assert.match(again.out, /ese turno ya no vale/);
  } finally { await o.h.close(); }
});

test('T2 Paso_SinTurno @story-12.3 @ac-2: a quien lo tuvo le dice quién la tiene ahora', async () => {
  const o = await office();
  try {
    await o.h.sends('maquina-a', list([card(41)]));
    await o.take('maquina-a', ref(41));
    did(await o.cmd('maquina-a', 'release', ...github(41), '--turn', '1'));
    const t = granted(await o.h.asks('maquina-a', 'take', { ref: ref(41), session: 'otra' }), 2);
    const r = await o.cmd('maquina-a', 'step', ...github(41), '--turn', '1', '--step', 'build');
    assert.strictEqual(r.code, 1);
    assert.ok(r.out.includes(`la tiene dev.a@acme.example en maquina-a, hasta ${at(t.until)}`), r.out);
  } finally { await o.h.close(); }
});

// ── Con quién habla ──────────────────────────────────────────────────────────────────────────────────────────────────

test('T12 Versiones_Cruzadas @story-12.3 @ac-12: con un sitio anterior sale 3 y lo dice, y no suelta una rama que no anotó', async () => {
  // mutación: tomar el 422 como un «no» del sitio
  const { COMMANDS } = store();
  const all = [...COMMANDS];
  const o = await office();
  const old = (r) => { assert.strictEqual(r.code, 3, r.out); assert.match(r.out, /el sitio es de una versión anterior/); return r.out; };
  try {
    await o.h.sends('maquina-a', list([card(41)]));
    await o.take('maquina-a', ref(41));
    for (const known of [[], ['work-take', 'work-renew', 'work-release', 'work-check']]) {
      COMMANDS.splice(0, COMMANDS.length, ...known);
      for (const argv of [['step', ...github(41), '--turn', '1', '--step', 'plan'], ['ask', ...github(41)], ['mine']]) old(await o.cmd('maquina-a', ...argv));
      assert.match(old(await o.cmd('maquina-a', 'release', ...github(41), '--turn', '1', '--branch', 'fix/41')), /no la solté: sin --branch se suelta igual/);
    }
    // con los turnos solos, soltar anda como siempre
    did(await o.cmd('maquina-a', 'release', ...github(41), '--turn', '1'));
  } finally { COMMANDS.splice(0, COMMANDS.length, ...all); await o.h.close(); }
});

test('T12 Versiones_Cruzadas @story-12.3 @ac-12: sin nadie con quien hablar sale 3 y dice cuál es, sin dejar nada en la máquina', async () => {
  // mutación: una sola frase para todas
  const h = await openSite({ ownAddress: true });
  const home = h.homeOf('maquina-a');
  const empty = tmp();
  const before = fs.readdirSync(home, { recursive: true }).sort();
  const fakes = [];
  const fake = async (...a) => { const f = await answers(...a); fakes.push(f); return f.url; };
  const gone = await answers(200, {});
  await gone.close();
  const said = [];
  try {
    for (const [what, re, opts] of [
      ['sin un sitio configurado', /no hay un sitio configurado/, { home, site: '' }],
      ['sin aprobar', /no está aprobada/, { home: empty, site: h.publicUrl }],
      ['sin red', /no pude hablar con el sitio/, { home, site: gone.url }],
      ['un sitio que no atiende máquinas', /no atiende máquinas/, { home, site: await fake(404, null) }],
      ['el reloj corrido', /el reloj de esta máquina/, { home, site: h.publicUrl, now: () => h.clock.t + 60 * MIN }],
      ['cargando', /probá en un rato/, { home, site: await fake(503, { ok: false, codigo: 'cargando' }) }],
    ]) {
      const r = await run(['mine'], { now: () => h.clock.t, ...opts });
      assert.deepStrictEqual([r.code, re.test(r.out)], [3, true], `${what}: ${r.out}`);
      said.push(r.out);
    }
    assert.strictEqual(new Set(said).size, said.length, said.join('\n'));
    for (const [what, url, re] of [
      ['demasiados pedidos', await fake(429, { ok: false, codigo: 'demasiados' }), /probá en un rato/],
      ['la clave dada de baja', await fake(403, { ok: false, codigo: 'sin_permiso' }), /no está aprobada/],
      ['algo que no es el sitio', await fake(200, { ok: true }, { header: false }), /no pude hablar con el sitio/],
      ['el sitio, sin un JSON', await fake(502, null), /no pude hablar con el sitio/],
    ]) {
      const r = await run(['mine'], { home, site: url });
      assert.deepStrictEqual([r.code, re.test(r.out)], [3, true], `${what}: ${r.out}`);
    }
    // aprobada, y se le perdió la llave
    const lost = h.homeOf('maquina-a');
    for (const f of fs.readdirSync(lost, { recursive: true })) if (path.basename(f) === 'site-key.json') fs.rmSync(path.join(lost, f));
    const r = await run(['mine'], { home: lost, site: h.publicUrl, now: () => h.clock.t });
    assert.deepStrictEqual([r.code, /no está aprobada/.test(r.out)], [3, true], r.out);
    assert.deepStrictEqual(fs.readdirSync(home, { recursive: true }).sort(), before);
    assert.deepStrictEqual(fs.readdirSync(empty), []);
  } finally { for (const f of fakes) await f.close(); remove(empty); await h.close(); }
});

test('T12 Versiones_Cruzadas @story-12.3 @ac-12: lo que el sitio no pudo guardar sale 1, con su motivo', async () => {
  const f = await answers(500, { ok: false, codigo: 'disco', motivo: 'el disco del sitio no lo dejó (ENOSPC)' });
  const h = await openSite({ ownAddress: true });
  try {
    const r = await run(['ask', ...github(41)], { home: h.homeOf('maquina-a'), site: f.url });
    assert.deepStrictEqual(r, { code: 1, out: 'el disco del sitio no lo dejó (ENOSPC)' });
  } finally { await f.close(); await h.close(); }
});

test('T12 Versiones_Cruzadas @story-12.3 @ac-12: mal llamado sale 2, dice qué falta y no llama al sitio', async () => {
  // mutación: mandar el pedido igual: saldría 3, porque en esa dirección no hay nadie
  const nobody = { home: '/no-existe', site: 'http://127.0.0.1:9' };
  for (const [argv, re] of [
    [[], /uso:/], [['volar'], /no conozco «volar»/], [['step', '--id', '41', '--turn', '1'], /--platform/], [['ask', '--platform', 'tool-a'], /--id/],
    [['step', ...github(41)], /--turn/], [['release', ...github(41), '--turn', 'uno'], /--turn/], [['mine', '--everything'], /--everything/], [['ask', '--platform'], /--platform/],
  ]) {
    const r = await run(argv, nobody);
    assert.deepStrictEqual([r.code, re.test(r.out)], [2, true], `${argv.join(' ')}: ${r.out}`);
  }
  // dos sesiones sin nombre serían la misma
  const r = await run(['step', ...github(41), '--turn', '1', '--step', 'plan'], { ...nobody, env: {} });
  assert.deepStrictEqual([r.code, /TYCON_SESSION_ID/.test(r.out)], [2, true], r.out);
});

test('T12 Versiones_Cruzadas @story-12.3 @ac-12: como programa, sale con su número', () => {
  const lab = require('../lib/lab-home.js').casaDePrueba('my-work');
  try {
    const env = { ...lab.env, TYCON_PROFILE: '0' };
    const go = (...argv) => spawnSync(process.execPath, [TOOL, ...argv], { env, encoding: 'utf8', timeout: 60 * 1000, windowsHide: true });
    assert.strictEqual(go().status, 2);
    const r = go('mine');
    assert.deepStrictEqual([r.status, /no hay un sitio configurado/.test(r.stdout)], [3, true], r.stdout + r.stderr);
    // una configuración rota no es lo mismo que no tener sitio
    const file = require('../lib/tycon-config.js').rutaMaquina(lab.home);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{');
    const broken = go('mine');
    assert.deepStrictEqual([broken.status, /no pude leer la configuración/.test(broken.stdout)], [3, true], broken.stdout + broken.stderr);
  } finally { lab.limpiar(); }
});

test('T14 LoDeAntes_SigueIgual @story-12.3 @ac-14: una lista de ayer se muestra igual, con la hora de cada cosa', async () => {
  const o = await office();
  try {
    await o.h.sends('maquina-a', list([card(41)], { readAt: NOW - DAY }));
    assert.strictEqual(did(await o.cmd('maquina-a', 'mine')), 'acme/web#41, para empezar');
    await o.h.sends('maquina-a', list([], { readAt: o.h.clock.t }));
    assert.strictEqual(did(await o.cmd('maquina-a', 'mine')), 'no tenés tarjetas asignadas');
  } finally { await o.h.close(); }
});
