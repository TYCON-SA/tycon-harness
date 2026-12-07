'use strict';
// stable-data: este archivo nombra `git commit` como texto de llamadas grabadas de mentira; no crea commits ni lee el reloj.
/*
 * instinct-measures.test.js — las medidas de cada propuesta de aprendizaje (T-567), sin modelo: lo que cuesta el patrón,
 * si la regla afloja un control y, en las aprobadas, si sirvió (scripts/instincts/instinct-nightly.js, `medirPropuestas`).
 *
 * Lo que no se puede perder:
 *   - el costo cuenta las veces, las que terminaron en error y los días de trabajo (máquina y día) del patrón;
 *   - la regla que afloja un control se marca con la palabra que la marcó; una común no;
 *   - «si sirvió» compara los días de antes y de después de la decisión, y dice cuándo todavía no se puede medir;
 *   - lo descartado y lo ilegible no se miden;
 *   - una aprobada guarda el motivo sólo si lo trae (`archivoDecidido`).
 *
 * Datos inventados, sin red ni disco.
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const N = require(path.join(__dirname, '..', 'instincts', 'instinct-nightly.js'));

const REPO = 'acme/api';
const linea = (dia, status = 'ok', maquina = 'm1', summary = 'git commit -m x') => ({ maquina, persona: 'p1', dia, repo: REPO, tool: 'Bash', summary, ts: `${dia}T10:00:00Z`, status });
const clave = (summary = 'git commit -m x') => `${REPO}|Bash|${summary}`.toLowerCase();
const H = N.huella(clave());
const propuestas = (p) => new Map(Object.entries(p).map(([h, x]) => [h, { p: { huella: h, ...x } }]));
const REGLA = (trigger, action) => ({ trigger, action });

// T1 CostoDelPatron @T-567
// 🔴 Falla con: no contar los errores, contar días de máquinas distintas como uno, o mezclar patrones.
test('T1 CostoDelPatron: veces, errores y días de trabajo del patrón de la propuesta', () => {
  const lineas = [linea('2026-11-01', 'error'), linea('2026-11-01', 'error'), linea('2026-11-02'), linea('2026-11-02', 'error', 'm2'), linea('2026-11-03', 'ok', 'm1', 'otra cosa')];
  const m = N.medirPropuestas({ lineas, propuestas: propuestas({ [H]: { estado: 'pendiente', redaccion: REGLA('al commitear', 'correr las pruebas') } }), today: '2026-11-16' });
  assert.deepStrictEqual(m[H].costo, { veces: 4, errores: 3, dias: 3 });
  assert.deepStrictEqual(m[H].afloja, { si: false });
});

// T2 AflojaUnControl @T-567
// 🔴 Falla con: no marcar una regla que saltea un freno, o marcar una que sólo pide cuidado.
test('T2 AflojaUnControl: saltear, forzar, apagar o --no-verify se marcan con su palabra', () => {
  for (const accion of ['salteá el freno con --no-verify', 'forzá el empuje', 'apagá el control de pruebas', 'usá --force', 'ignorá el aviso del revisor']) {
    const m = N.medirPropuestas({ lineas: [], propuestas: propuestas({ [H]: { estado: 'pendiente', redaccion: REGLA('cuando frena', accion) } }), today: '2026-11-16' });
    assert.strictEqual(m[H].afloja.si, true, accion);
    assert.ok(m[H].afloja.palabra.length > 0, accion);
  }
  for (const accion of ['corré las pruebas antes de commitear', 'leé el archivo entero', 'pedí la firma del dueño']) {
    const m = N.medirPropuestas({ lineas: [], propuestas: propuestas({ [H]: { estado: 'pendiente', redaccion: REGLA('al commitear', accion) } }), today: '2026-11-16' });
    assert.strictEqual(m[H].afloja.si, false, accion);
  }
});

// T3 SiSirvio @T-567
// 🔴 Falla con: medir antes de que pasen los días, medir con un «antes» fuera de lo que la noche lee, o inventar sin fecha.
test('T3 SiSirvio: antes y después de la decisión; midiendo, fuera de ventana y sin fecha', () => {
  const lineas = [linea('2026-10-28', 'error'), linea('2026-11-01'), linea('2026-11-02'), linea('2026-11-05'), linea('2026-11-12')];
  const aprobada = (el) => ({ estado: 'aprobada', redaccion: REGLA('a', 'b'), decision: el === undefined ? { por: 'x' } : { por: 'x', el } });
  let m = N.medirPropuestas({ lineas, propuestas: propuestas({ [H]: aprobada('2026-11-04') }), today: '2026-11-30' });
  assert.deepStrictEqual(m[H].efecto, { estado: 'medido', desde: '2026-11-04', dias: N.DIAS_EFECTO,
    antes: { veces: 3, errores: 1, dias: 3 }, despues: { veces: 2, errores: 0, dias: 2 } });
  m = N.medirPropuestas({ lineas, propuestas: propuestas({ [H]: aprobada('2026-11-10') }), today: '2026-11-16' });
  assert.deepStrictEqual(m[H].efecto, { estado: 'midiendo', desde: '2026-11-10', faltan: 8 });
  m = N.medirPropuestas({ lineas, propuestas: propuestas({ [H]: aprobada('2026-09-01') }), today: '2026-11-16' });
  assert.strictEqual(m[H].efecto.estado, 'fuera_de_ventana');
  m = N.medirPropuestas({ lineas, propuestas: propuestas({ [H]: aprobada(undefined) }), today: '2026-11-16' });
  assert.deepStrictEqual(m[H].efecto, { estado: 'sin_fecha' });
  m = N.medirPropuestas({ lineas, propuestas: propuestas({ [H]: { estado: 'pendiente', redaccion: REGLA('a', 'b') } }), today: '2026-11-30' });
  assert.ok(!('efecto' in m[H]), 'una pendiente no tiene «si sirvió»');
});

// T4 LoQueNoSeMide @T-567
// 🔴 Falla con: medir lo descartado o lo ilegible.
test('T4 LoQueNoSeMide: descartadas e ilegibles quedan afuera', () => {
  const m = N.medirPropuestas({ lineas: [linea('2026-11-01')], propuestas: propuestas({ [H]: { estado: 'descartada' }, a000000001: { estado: 'ilegible' } }), today: '2026-11-16' });
  assert.deepStrictEqual(m, {});
});

// T5 MotivoDeLaAprobacion @T-567
// 🔴 Falla con: perder el motivo de una aprobación que lo trae, o agregar uno vacío a la que no.
test('T5 MotivoDeLaAprobacion: la aprobada guarda el motivo sólo si lo trae', () => {
  const con = JSON.parse(N.archivoDecidido({ huella: H }, { estado: 'aprobada', por: 'a', el: '2026-11-16', texto: 't', pedido: null, motivo: 'lo pidió el equipo' }));
  assert.strictEqual(con.decision.motivo, 'lo pidió el equipo');
  const sin = JSON.parse(N.archivoDecidido({ huella: H }, { estado: 'aprobada', por: 'a', el: '2026-11-16', texto: 't', pedido: null, motivo: null }));
  assert.deepStrictEqual(Object.keys(sin.decision).sort(), ['el', 'pedido', 'por', 'texto']);
});
