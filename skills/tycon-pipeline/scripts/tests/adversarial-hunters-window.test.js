'use strict';
// adversarial-hunters-window.test.js — cuántos cazadores del pase sobre el código corren a la vez (T-840).
// stable-data: no crea commits ni lee el reloj; las esperas son de milisegundos y sólo ordenan las llamadas.
//
// Lo que no se puede perder:
//   · de fábrica, como mucho 4 cazadores vivos, y las 6 lentes se cazan igual;
//   · con `hunters_window` en los args, ése; el que espera entra apenas termina uno, sin esperar a la tanda;
//   · un cazador que se relanza vuelve a la fila: la ventana cuenta llamadas a agent(), no lentes;
//   · un valor fuera de 1 a 6 cae al de fábrica y lo dice;
//   · el de fábrica del guion es el de lib/review-policy.js, y la lectura de la variable lo respeta.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const GUION = path.join(__dirname, '..', 'adversarial-verify.workflow.js');
const P = require('../lib/review-policy.js');
const BASE = 'a'.repeat(40);
const fuente = fs.readFileSync(GUION, 'utf8');
const LENTES = [...fuente.matchAll(/key: '([a-z-]+)',\s*\n\s*prompt: `(LENTE: [^.]{8,40})/g)].map((m) => ({ key: m[1], marca: m[2] }));

// la variable de quien corre la suite no cambia lo que se prueba
delete process.env.TYCON_HUNTERS_WINDOW;

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Corre el guion en el proceso, con un `agent()` falso que anota cuántos cazadores hay vivos. `parallel` no pone tope
 * (como la herramienta Workflow con sus 8 lugares): el tope que se ve es el del guion.
 */
async function correr(args, { duracion = () => 5, responder } = {}) {
  const source = fuente.replace(/^export const meta =/m, 'const meta =');
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const fn = new AsyncFunction('args', 'log', 'agent', 'parallel', 'pipeline', source);
  const logs = [];
  const traza = { vivos: 0, pico: 0, cazas: [], orden: [] };
  const agent = async (prompt, o) => {
    if (!o || o.phase !== 'Hunt') return null;
    const i = LENTES.findIndex((l) => prompt.includes(l.marca));
    const n = traza.cazas.length;
    traza.cazas.push(o.label);
    traza.vivos += 1;
    traza.pico = Math.max(traza.pico, traza.vivos);
    traza.orden.push(`arranca ${o.label}`);
    await esperar(duracion(i, n));
    traza.vivos -= 1;
    traza.orden.push(`termina ${o.label}`);
    return responder ? responder(i, prompt, o) : { lens: LENTES[i].key, base: BASE, probe_dir: '/tmp/x', findings: [] };
  };
  const parallel = (thunks) => Promise.all(thunks.map((t) => t().catch(() => null)));
  const r = await fn(args, (m) => logs.push(m), agent, parallel, null);
  return { r, logs, traza };
}

const ARGS = { repo: '/tmp/r', files: ['a.js'], runDir: '/tmp/r/run', base: BASE };

test('T1 HuntersWindow_DeFabricaCuatro — nunca más de 4 cazadores vivos, y las 6 lentes se cazan', async () => {
  assert.strictEqual(LENTES.length, 6, 'el guion trae las seis lentes');
  const { traza, logs } = await correr(ARGS);
  assert.strictEqual(traza.pico, 4, `pico ${traza.pico}: de fábrica, cuatro a la vez`);
  assert.deepStrictEqual(traza.cazas.slice().sort(), LENTES.map((l) => `hunt:${l.key}`).sort(), 'cada lente tuvo su cazador');
  assert.ok(logs.some((m) => /6 lentes, de a 4 cazadores vivos/.test(m)), `el tope se dice: ${logs.join(' | ')}`);
});

test('T2 HuntersWindow_ConElArg — con 2, dos vivos; el tercero entra apenas termina el primero', async () => {
  // el primero tarda poco y el segundo mucho: con tandas fijas, el tercero esperaría al segundo
  const { traza } = await correr({ ...ARGS, hunters_window: 2 }, { duracion: (_i, n) => (n === 0 ? 2 : n === 1 ? 60 : 5) });
  assert.strictEqual(traza.pico, 2);
  assert.strictEqual(traza.cazas.length, 6);
  const termina0 = traza.orden.indexOf(`termina ${traza.cazas[0]}`);
  const arranca2 = traza.orden.indexOf(`arranca ${traza.cazas[2]}`);
  const termina1 = traza.orden.indexOf(`termina ${traza.cazas[1]}`);
  assert.ok(termina0 < arranca2 && arranca2 < termina1, `ventana deslizante: ${traza.orden.join(' · ')}`);
});

test('T3 HuntersWindow_ElRelanzadoVuelveALaFila — con 1, el cazador que se relanza no corre al lado de otro', async () => {
  // la primera lente dice la primera vez que la base no está: se relanza una vez
  let dijo = false;
  const responder = (i) => {
    if (i === 0 && !dijo) { dijo = true; return { lens: LENTES[0].key, base: BASE, base_existe: false, probe_dir: '/tmp/x', findings: [] }; }
    return { lens: LENTES[i].key, base: BASE, probe_dir: '/tmp/x', findings: [] };
  };
  const { traza } = await correr({ ...ARGS, hunters_window: 1 }, { responder });
  assert.strictEqual(traza.pico, 1, `pico ${traza.pico}`);
  assert.strictEqual(traza.cazas.length, 7, 'seis cazadores y el relanzado');
  assert.ok(traza.cazas.includes(`hunt-otra-vez:${LENTES[0].key}`));
});

test('T4 HuntersWindow_FueraDeRango — 0, 7, un texto, true o una lista caen a 4 y lo dicen; en blanco, 4 sin aviso', async () => {
  for (const malo of [0, 7, 'muchos', 2.5, true, [3]]) {
    const { traza, logs } = await correr({ ...ARGS, hunters_window: malo });
    assert.strictEqual(traza.pico, 4, `${JSON.stringify(malo)}: pico ${traza.pico}`);
    assert.ok(logs.some((m) => /ventana de cazadores .* no vale \(de 1 a 6\): uso 4/.test(m)), `${JSON.stringify(malo)}: ${logs.join(' | ')}`);
  }
  // como lib/review-policy.js: un texto con un entero vale; en blanco es el de fábrica, sin aviso
  const { traza: tres } = await correr({ ...ARGS, hunters_window: ' 3 ' });
  assert.strictEqual(tres.pico, 3);
  const { traza: blanco, logs } = await correr({ ...ARGS, hunters_window: '  ' });
  assert.strictEqual(blanco.pico, 4);
  assert.ok(!logs.some((m) => /no vale/.test(m)), logs.join(' | '));
});

test('T5 HuntersWindow_SinElArgLeeLaVariable — bajo el otro corredor la caja ve el entorno', async () => {
  process.env.TYCON_HUNTERS_WINDOW = '3';
  try {
    const { traza } = await correr(ARGS);
    assert.strictEqual(traza.pico, 3);
    // el arg gana sobre la variable: es lo que el portón leyó para esta ejecución
    const { traza: conArg } = await correr({ ...ARGS, hunters_window: 2 });
    assert.strictEqual(conArg.pico, 2);
  } finally {
    delete process.env.TYCON_HUNTERS_WINDOW;
  }
});

test('T6 HuntersWindow_FabricaIgualALaPolitica — el guion copia el de lib/review-policy.js; la lectura de la variable', () => {
  const m = /^const VENTANA_CAZA_FABRICA = (\d+)$/m.exec(fuente);
  assert.ok(m, 'el guion declara su ventana de fábrica');
  assert.strictEqual(Number(m[1]), P.HUNTERS_WINDOW.fabrica, 'el guion y review-policy.js se separaron');
  assert.deepStrictEqual(P.huntersWindow(undefined), { value: 4 });
  assert.deepStrictEqual(P.huntersWindow(''), { value: 4 });
  assert.deepStrictEqual(P.huntersWindow(' 2 '), { value: 2 });
  assert.deepStrictEqual(P.huntersWindow('6'), { value: 6 });
  for (const malo of ['0', '7', 'dos', '2.5']) {
    const r = P.huntersWindow(malo);
    assert.strictEqual(r.value, 4, malo);
    assert.match(r.problem, /TYCON_HUNTERS_WINDOW tiene que ser un entero de 1 a 6/, malo);
  }
});
