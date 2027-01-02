'use strict';
/*
 * site-work-store.test.js — los turnos que da el sitio (scripts/site/work-store.js): uno por tarjeta, y vencen solos.
 *
 * Dos niveles. El guardado solo, con una carpeta temporal y un reloj puesto a mano: ahí van las carreras, porque la puerta
 * deja pasar diez pedidos por segundo. Y el sitio de verdad, con su puerta firmada y una máquina que manda su lista.
 *
 * Las carreras usan otros procesos: este mismo archivo con `--child`, que no corre ninguna prueba y hace lo que se le pide.
 */
const assert = require('node:assert');
const { fork } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const IS_CHILD = process.argv[2] === '--child';
const test = IS_CHILD ? () => {} : require('node:test');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'work-store-'));

// ── Los otros procesos ───────────────────────────────────────────────────────────────────────────────────────────────

/** Reclama las carpetas 0 a n-1 de `dir`, en orden: las que creó este proceso. El que va atrás alcanza al otro solo. */
function claimAll({ dir, n }) {
  const won = [];
  for (let i = 0; i < n; i += 1) {
    try { fs.mkdirSync(path.join(dir, String(i))); won.push(i); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  return won;
}

const JOBS = { claimAll };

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

// ── Crear una carpeta: el sistema se la da a uno solo ────────────────────────────────────────────────────────────────

test('T5 Turno_UnoSolo @story-12.2 @ac-5: crear una carpeta que no existía le sale bien a un solo proceso, en 2.000 rondas', async () => {
  const dir = tmp();
  const two = await processes(2);
  try {
    const n = 2000;
    const [a, b] = await two.all('claimAll', () => ({ dir, n }));
    const both = a.filter((i) => new Set(b).has(i));
    assert.deepStrictEqual(both, [], 'ninguna carpeta la crearon los dos');
    assert.strictEqual(a.length + b.length, n, 'cada carpeta la creó alguno');
    assert.ok(a.length && b.length, `los dos ganaron alguna, así que hubo carrera: ${a.length} y ${b.length}`);
  } finally { await two.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});
