'use strict';
/**
 * tokens-digest-sessions.test.js — el consumo de una ejecución que cambió de sesión (el corte de la sesión en los
 * puntos de control): suma las conversaciones de todas las sesiones de `marker.sesiones`, sale `parcial`
 * si falta alguna, y una ejecución de una sola sesión se mide igual que antes.
 *
 * stable-data: las conversaciones de prueba llevan horas fijas dentro de la ventana del marcador; los campos con la
 * hora de la medición (`medido_en`, `hilo_guardado_en`) se sacan antes de comparar.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TD = require(path.join(__dirname, '..', 'metrics', 'tokens-digest.js'));

const INICIO = '2026-12-01T10:00:00.000Z';
const FIN = '2026-12-01T12:00:00.000Z';
/** Una línea de conversación con su consumo. */
const linea = (id, ts, u) => JSON.stringify({ type: 'assistant', timestamp: ts, message: { id, model: 'claude-opus-5-5', role: 'assistant', usage: u, content: [{ type: 'text', text: 'ok' }] } });

function armar(t, { sesiones, faltan = [] }) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'tokens-sesiones-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const proyectos = path.join(raiz, 'projects');
  fs.mkdirSync(path.join(proyectos, 'repo'), { recursive: true });
  const usos = {
    's-1': { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 30, cache_read_input_tokens: 40 },
    's-2': { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 3, cache_read_input_tokens: 4 },
    's-3': { input_tokens: 100, output_tokens: 200, cache_creation_input_tokens: 300, cache_read_input_tokens: 400 },
  };
  let n = 0;
  for (const id of ['s-1', 's-2', 's-3']) {
    if (faltan.includes(id)) continue;
    n += 1;
    fs.writeFileSync(path.join(proyectos, 'repo', `${id}.jsonl`), `${linea(`msg-${id}`, `2026-12-01T1${n}:00:00.000Z`, usos[id])}\n`);
  }
  const marker = { sessionId: 's-3', storyId: '9.1', startedAt: INICIO, lastTouch: FIN, stepTimings: {} };
  if (sesiones) marker.sesiones = sesiones.map((id) => ({ id, nombre: null, cortado: false, visto: INICIO }));
  const volcado = path.join(raiz, 'corrida.json');
  fs.writeFileSync(volcado, JSON.stringify({ marker, gates: [], archivedAt: FIN }));
  return { raiz, proyectos, volcado };
}
const medir = (a) => TD.procesarCorrida(a.volcado, { projectsDir: a.proyectos, home: a.raiz, env: { CLAUDE_CODE_SESSION_ID: 's-3' } });
/** El consumo sin las horas de la medición. */
function sinHoras(c) {
  const o = JSON.parse(JSON.stringify(c));
  delete o.medido_en; delete o.hilo_guardado_en; delete o.transcripcion_bytes;
  if (o.costo) delete o.costo.calculado_en;
  return o;
}

// T21 CorridaCortada_SumaLasSesiones
// 🔴 Falla con: una ejecución cortada mide sólo la última sesión.
test('T21 CorridaCortada_SumaLasSesiones @story-7.57 @ac-22', (t) => {
  const a = armar(t, { sesiones: ['s-1', 's-2', 's-3'] });
  const r = medir(a);
  assert.ok(!r.error, r.error);
  assert.strictEqual(r.consumo.estado, 'medido', JSON.stringify(r.consumo));
  assert.deepStrictEqual(r.consumo.tokens, { in: 111, out: 222, cache_new: 333, cache_read: 444 });
  assert.deepStrictEqual(r.consumo.de_sesiones, ['s-3', 's-1', 's-2']);
  assert.strictEqual(r.consumo.respuestas, 3);
});

// T22 FaltaUnaConversacion_Parcial
// 🔴 Falla con: falta la conversación de una sesión (o la lista no trae la sesión del volcado) y el total parece completo.
test('T22 FaltaUnaConversacion_Parcial @story-7.57 @ac-23', (t) => {
  const a = armar(t, { sesiones: ['s-1', 's-2', 's-3'], faltan: ['s-2'] });
  const r = medir(a);
  assert.strictEqual(r.consumo.estado, 'parcial', JSON.stringify(r.consumo));
  assert.match(r.consumo.motivo, /s-2/);
  assert.deepStrictEqual(r.consumo.tokens, { in: 110, out: 220, cache_new: 330, cache_read: 440 });
  // la lista que no trae la sesión del volcado
  const b = armar(t, { sesiones: ['s-1', 's-2'] });
  const rb = medir(b);
  assert.strictEqual(rb.consumo.estado, 'parcial', JSON.stringify(rb.consumo));
  assert.match(rb.consumo.motivo, /s-3/);
});

// T23 SinCorte_IgualQueHoy
// 🔴 Falla con: una ejecución de una sola sesión cambia su medición.
test('T23 SinCorte_IgualQueHoy @story-7.57 @ac-24', (t) => {
  const conLista = medir(armar(t, { sesiones: ['s-3'], faltan: ['s-1', 's-2'] }));
  const sinLista = medir(armar(t, { sesiones: null, faltan: ['s-1', 's-2'] }));
  assert.strictEqual(sinLista.consumo.estado, 'medido');
  assert.deepStrictEqual(sinHoras(conLista.consumo), sinHoras(sinLista.consumo));
  assert.strictEqual(sinLista.consumo.de_sesiones, undefined);
  assert.deepStrictEqual(sinLista.consumo.tokens, { in: 100, out: 200, cache_new: 300, cache_read: 400 });
});
