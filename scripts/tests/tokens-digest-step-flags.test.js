'use strict';
/**
 * tokens-digest-step-flags.test.js — el consumo por paso corta también en los tres pasos que se cierran con una bandera
 * y no con `complete-step`: el pase adversarial, la prueba en vivo y el cierre de la historia (T-1540). Sin su hora,
 * lo del pase caía en «Hallazgos», lo de la prueba en vivo en «Preparar el pull request» y lo del cierre en
 * `fuera_de_ventana`.
 *
 * stable-data: las conversaciones de prueba llevan horas fijas dentro de la ventana del marcador.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TD = require(path.join(__dirname, '..', 'metrics', 'tokens-digest.js'));

const h = (hhmm) => `2026-12-01T${hhmm}:00.000Z`;
/** Una respuesta con 10 tokens nuevos (entrada) a la hora dada. */
const linea = (n, hhmm) => JSON.stringify({
  type: 'assistant', timestamp: h(hhmm),
  message: { id: `msg-${n}`, model: 'claude-opus-5-5', role: 'assistant', usage: { input_tokens: 10, output_tokens: 0 }, content: [{ type: 'text', text: 'ok' }] },
});

/** Un volcado de esquema nuevo: revisores 10:10, pase 10:20, hallazgos 10:30, prueba en vivo 10:40, PR 10:50, archivo 11:00. */
function volcadoNuevo() {
  return {
    marker: {
      sessionId: 's-1', storyId: '9.1', stepScheme: 2, startedAt: h('10:00'), lastTouch: h('11:00'),
      stepTimings: {
        reviewers: { completedAt: h('10:10') },
        findings: { completedAt: h('10:30') },
        'prepare-commit': { completedAt: h('10:50') },
      },
      adversarialPasses: [{ ts: h('10:05'), tipo: 'revision' }, { ts: h('10:20'), tipo: '5b', veredicto: 'listo' }],
      dodRuntime: { verdict: 'PASS', timestamp: h('10:40') },
    },
    gates: [],
    archivedAt: h('11:00'),
  };
}

// 🔴 Falla con: conHoraDeBandera no anota alguno de los tres pasos, o pisa un `completedAt` que ya estaba.
test('T1 LosTresPasosDeBandera_TraenSuHora', () => {
  const t = TD.conHoraDeBandera(volcadoNuevo());
  assert.strictEqual(t['adversarial-pass'].completedAt, h('10:20'), 'el pase corta en su último resultado, no en la revisión suelta');
  assert.strictEqual(t['live-check'].completedAt, h('10:40'));
  assert.strictEqual(t['close-work-item'].completedAt, h('11:00'));
  assert.strictEqual(t['prepare-commit'].completedAt, h('10:50'), 'lo que ya estaba queda igual');

  const ya = volcadoNuevo();
  ya.marker.stepTimings['live-check'] = { completedAt: h('10:45') };
  assert.strictEqual(TD.conHoraDeBandera(ya)['live-check'].completedAt, h('10:45'), 'un completedAt del marcador manda');
});

// 🔴 Falla con: el reparto sigue sin los tres pasos (el pase en findings, la prueba en prepare-commit, el cierre afuera).
test('T2 ElReparto_LosSeparaDeSusVecinos', () => {
  const lineas = [linea(1, '10:15'), linea(2, '10:25'), linea(3, '10:35'), linea(4, '10:45'), linea(5, '10:55')].map((l) => JSON.parse(l));
  const c = TD.consumo(lineas, TD.cortesDePaso(TD.conHoraDeBandera(volcadoNuevo())));
  const nuevos = (p) => c.por_paso[p];
  assert.ok(nuevos('adversarial-pass'), JSON.stringify(c.por_paso));
  assert.ok(nuevos('findings') && nuevos('live-check') && nuevos('prepare-commit') && nuevos('close-work-item'), JSON.stringify(c.por_paso));
  assert.deepStrictEqual(nuevos('adversarial-pass'), nuevos('close-work-item'), 'cada paso se lleva su respuesta');
  assert.strictEqual(c.fuera_de_ventana, 0, 'lo del cierre ya no queda afuera');
});

// 🔴 Falla con: un marcador viejo recibe los nombres nuevos (o al revés), y el orden de los pasos se rompe.
test('T3 MarcadorViejo_ConSusNombres', () => {
  const v = {
    marker: { stepTimings: { 5: { completedAt: h('10:10') }, 8: { completedAt: h('10:50') } }, adversarialSkip: { at: h('10:20') }, dodRuntime: { timestamp: h('10:40') } },
    gates: [], archivedAt: h('11:00'),
  };
  const t = TD.conHoraDeBandera(v);
  assert.strictEqual(t['5b'].completedAt, h('10:20'), 'un salteo del pase también lo cierra');
  assert.strictEqual(t['7c'].completedAt, h('10:40'));
  assert.strictEqual(t['9'].completedAt, h('11:00'));
  assert.strictEqual(t['adversarial-pass'], undefined);

  // sin `stepScheme` pero con pasos con nombre: es del esquema nuevo
  const sinEsquema = volcadoNuevo();
  delete sinEsquema.marker.stepScheme;
  const n = TD.conHoraDeBandera(sinEsquema);
  assert.strictEqual(n['adversarial-pass'].completedAt, h('10:20'));
  assert.strictEqual(n['5b'], undefined);
});

// 🔴 Falla con: una historia de UI (que cierra la prueba en vivo con `run-check dod`) no corta, o el cierre corta sin PR.
test('T4 PruebaDeUI_YCierreSinPR', () => {
  const v = volcadoNuevo();
  delete v.marker.dodRuntime;
  // como las escribe `run-check`: `check` y `status` green|red. Una en rojo no cierra la prueba en vivo
  v.gates = [{ check: 'dod', status: 'red', ts: h('10:38') }, { check: 'dod', status: 'green', ts: h('10:42') },
    { check: 'dod', status: 'red', ts: h('10:44') }, { check: 'tests', status: 'green', ts: h('10:47') }, { name: 'dod', ts: h('10:48') }];
  assert.strictEqual(TD.conHoraDeBandera(v)['live-check'].completedAt, h('10:42'));
  v.gates = [{ check: 'dod', status: 'red', ts: h('10:38') }];
  assert.strictEqual(TD.conHoraDeBandera(v)['live-check'], undefined, 'sólo en rojo: la prueba en vivo no se cerró');

  const sinPr = volcadoNuevo();
  delete sinPr.marker.stepTimings['prepare-commit'];
  assert.strictEqual(TD.conHoraDeBandera(sinPr)['close-work-item'], undefined, 'sin PR cerrado, lo que sigue no es el cierre');
  assert.deepStrictEqual(TD.conHoraDeBandera({}), {}, 'un volcado vacío no inventa pasos');
});

// 🔴 Falla con: procesarCorrida sigue cortando sólo con marker.stepTimings.
test('T5 ProcesarCorrida_UsaLaHoraDeLaBandera', (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'tokens-bandera-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const proyectos = path.join(raiz, 'projects');
  fs.mkdirSync(path.join(proyectos, 'repo'), { recursive: true });
  fs.writeFileSync(path.join(proyectos, 'repo', 's-1.jsonl'), `${[linea(1, '10:15'), linea(2, '10:35'), linea(3, '10:55')].join('\n')}\n`);
  const volcado = path.join(raiz, 'corrida.json');
  fs.writeFileSync(volcado, JSON.stringify(volcadoNuevo()));
  const r = TD.procesarCorrida(volcado, { projectsDir: proyectos, home: raiz, env: { CLAUDE_CODE_SESSION_ID: 's-1' } });
  assert.ok(!r.error, r.error);
  assert.strictEqual(r.consumo.estado, 'medido', JSON.stringify(r.consumo));
  assert.deepStrictEqual(Object.keys(r.consumo.por_paso).sort(), ['adversarial-pass', 'close-work-item', 'live-check'], JSON.stringify(r.consumo.por_paso));
  assert.strictEqual(r.consumo.fuera_de_ventana, 0);
});
