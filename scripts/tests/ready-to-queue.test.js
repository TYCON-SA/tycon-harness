'use strict';
/**
 * ready-to-queue.test.js — «¿listo para encolar?»: el veredicto único de un pedido, con sus motivos (historia 10.9).
 *
 *   T10 ReadyToQueue_Green_Yes — limpio, aprobado o sin revisión exigida, CI y análisis en verde, main sin hallazgos: sí
 *   T11 ReadyToQueue_EachReason_NoAndNamed — cada motivo del criterio 11 da «no» con su código
 *   T12 ReadyToQueue_Unreadable_NotMeasured — sin poder leer el pedido o la calidad de main, nunca «sí»
 *   T13 Requeue_UsesVerdict — el re-encolado de fondo dice el motivo del mismo veredicto
 *
 * 🔴 Falla con: un pedido con el análisis sin correr, en rojo o con calidad nueva dado por listo; main con un hallazgo
 *    abierto y el pedido listo igual; una lectura fallida leída como «sí»; o dos decisiones distintas para lo mismo.
 * stable-data: pedidos armados; la capa de plataforma la reemplaza una función. Sin red ni reloj.
 * 0 deps (node:test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const RTQ = require(path.join(ROOT, 'scripts', 'lib', 'ready-to-queue.js'));
const CLI = require(path.join(ROOT, 'scripts', 'tools', 'ready-to-queue.js'));
const SPN = () => require(path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js'));

const PUNTA = 'a'.repeat(40);
const listo = (o = {}) => ({
  number: 7, draft: false, inQueue: false, mergeState: 'clean', mergeStatus: 'CLEAN', reviewDecision: null,
  ciState: 'SUCCESS', codeScanning: { estado: 'verde', motivo: null }, nodeId: 'PR_kw7', sourceCommit: PUNTA,
  sourceBranch: 'fix/7', author: 'quien', ...o,
});
const CERO = { ok: true, value: [] };
const ghRepo = { platform: 'github', org: 'acme', repo: 'harness' };
const correr = (respuestas) => async (op) => {
  const r = respuestas[op];
  if (r instanceof Error) throw r;
  return typeof r === 'function' ? r() : r;
};

test('T10 ReadyToQueue_Green_Yes — todo en verde y main en cero: sí @story-10.9 @ac-11 @ac-12 @ac-13', async () => {
  assert.deepStrictEqual(RTQ.veredicto(listo(), { calidad: CERO }), { listo: true, motivos: [] });
  assert.deepStrictEqual(RTQ.veredicto(listo({ reviewDecision: 'APPROVED' }), { calidad: CERO }).listo, true, 'aprobado');
  assert.deepStrictEqual(RTQ.veredicto(listo({ codeScanning: { estado: 'no-aplica' } }), { calidad: { ok: false, reason: 'no_soportado' } }).listo, true, 'sin análisis ni calidad: nada que mirar');
  const r = await CLI.main(['--repo', 'acme/harness', '--number', '7'], { repos: [ghRepo], run: correr({ 'change-request.list': { ok: true, value: [listo()] }, 'quality-findings.list': CERO }) });
  assert.equal(r.code, 0);
  assert.match(r.out, /listo para encolar el pedido 7\? sí/);
  const j = await CLI.main(['--repo', 'acme/harness', '--number', '7', '--json'], { repos: [ghRepo], run: correr({ 'change-request.list': { ok: true, value: [listo()] }, 'quality-findings.list': CERO }) });
  assert.deepStrictEqual(JSON.parse(j.out), { listo: true, motivos: [] });
});

test('T11 ReadyToQueue_EachReason_NoAndNamed — cada motivo da «no» y se nombra @story-10.9 @ac-11 @ac-12', async () => {
  const casos = [
    ['borrador', { draft: true }],
    ['en-cola', { inQueue: true }],
    ['en-cola', { inQueue: null }],
    ['choque', { mergeState: 'conflict', mergeStatus: 'DIRTY' }],
    ['revision', { reviewDecision: 'REVIEW_REQUIRED' }],
    ['no-limpio', { mergeStatus: 'BLOCKED' }],
    ['ci', { ciState: 'PENDING' }],
    ['analisis', { codeScanning: { estado: 'falta', motivo: 'el análisis de seguridad no corrió (o todavía no empezó) en la punta' } }],
    ['analisis', { codeScanning: { estado: 'rojo', motivo: '1 alerta(s) del análisis de seguridad abierta(s)' } }],
    ['analisis', { codeScanning: { estado: 'rojo', motivo: '1 hallazgo(s) de calidad nuevo(s) del análisis, el primero js/unused-local-variable en a.js:3' } }],
    ['analisis', { codeScanning: { estado: 'corriendo', motivo: 'el análisis de seguridad todavía corre' } }],
    ['analisis', { codeScanning: { estado: 'no-se-pudo' } }],
    ['analisis', { codeScanning: { estado: 'sin-mirar', motivo: 'la calidad del pedido no se midió' } }],
    ['sin-id', { nodeId: '' }],
  ];
  for (const [codigo, cambio] of casos) {
    const v = RTQ.veredicto(listo(cambio), { calidad: CERO });
    assert.equal(v.listo, false, codigo);
    assert.ok(v.motivos.some((m) => m.codigo === codigo), `${codigo}: ${JSON.stringify(v.motivos)}`);
  }
  const conMain = RTQ.veredicto(listo(), { calidad: { ok: true, value: [{ number: 1047, rule: 'js/unused-local-variable', createdAt: '2026-12-16T16:00:00Z' }] }, nombre: 'harness' });
  assert.equal(conMain.listo, false);
  assert.match(conMain.motivos[0].texto, /main de harness tiene 1 hallazgo de calidad abierto .*#1047/);
  // el orden: lo que hay que resolver primero va primero
  const varios = RTQ.veredicto(listo({ draft: true, ciState: 'FAILURE' }), { calidad: CERO });
  assert.deepStrictEqual(varios.motivos.map((m) => m.codigo), ['borrador', 'ci']);
  // la CLI con un rojo por la constancia lo dice
  const r = await CLI.main(['--repo', 'acme/harness', '--number', '7'], { repos: [ghRepo], run: correr({
    'change-request.list': { ok: true, value: [listo({ ciState: 'FAILURE' })] }, 'quality-findings.list': CERO,
    'ci.why': { ok: true, value: { kind: 'constancia', text: 'falta la constancia' } },
  }) });
  assert.equal(r.code, 1);
  assert.match(r.out, /falta la constancia del dueño en la punta/);
  assert.match(r.out, /\[ci\]/);
});

test('T12 ReadyToQueue_Unreadable_NotMeasured — una lectura que falla nunca es «sí» @story-10.9 @ac-12 @ac-17', async () => {
  const fallaLista = await CLI.main(['--repo', 'acme/harness', '--number', '7'], { repos: [ghRepo], run: correr({ 'change-request.list': { ok: false, reason: 'red', detail: 'sin red' } }) });
  assert.equal(fallaLista.code, 3);
  assert.match(fallaLista.out, /no medido: no pude leer los pedidos/);
  const tira = await CLI.main(['--repo', 'acme/harness', '--number', '7'], { repos: [ghRepo], run: correr({ 'change-request.list': new Error('se cayó') }) });
  assert.equal(tira.code, 3);
  const noEsta = await CLI.main(['--repo', 'acme/harness', '--number', '8'], { repos: [ghRepo], run: correr({ 'change-request.list': { ok: true, value: [listo()] } }) });
  assert.equal(noEsta.code, 3);
  const otroRepo = await CLI.main(['--repo', 'acme/otro', '--number', '7'], { repos: [ghRepo], run: correr({}) });
  assert.equal(otroRepo.code, 3);
  const calidadFalla = await CLI.main(['--repo', 'acme/harness', '--number', '7', '--json'], { repos: [ghRepo], run: correr({ 'change-request.list': { ok: true, value: [listo()] }, 'quality-findings.list': { ok: false, reason: 'no_medido', detail: '403' } }) });
  assert.equal(calidadFalla.code, 3, 'sin la calidad de main es «no medido», no «no»');
  const sinPlataforma = await CLI.main(['--repo', 'acme/harness', '--number', '7'], { repos: [ghRepo], run: correr({ 'change-request.list': { ok: true, value: [listo()] }, 'quality-findings.list': { ok: false, reason: 'sin_plataforma', detail: 'sin capa' } }) });
  assert.equal(sinPlataforma.code, 3, 'sin plataforma tampoco se sabe la calidad de main');
  const j = JSON.parse(calidadFalla.out);
  assert.equal(j.listo, false);
  assert.equal(j.motivos[0].codigo, 'calidad-main');
  assert.match(j.motivos[0].texto, /no sé si main/);
  assert.equal(RTQ.veredicto(null).listo, false);
  assert.equal((await CLI.main(['--number', '7'])).code, 2, 'sin --repo');
});

test('T13 Requeue_UsesVerdict — el re-encolado dice el motivo del veredicto @story-10.9 @ac-14', () => {
  const leidas = (p) => ({ 'acme/harness': { ok: true, value: [p] } });
  const caido = (o) => listo({ number: 41, nodeId: 'PR_kw41', sourceCommit: 'c41', lastQueueDrop: { cause: 'ci', reason: 'failed_checks', at: '2026-11-06T14:00:00Z', commit: 'vieja' }, ...o });
  const equipo = { cuentas: ['quien'] };
  const calidad = { 'acme/harness': CERO };
  const bien = SPN().paraReencolar([ghRepo], leidas(caido({})), {}, Date.now(), { equipo, calidad });
  assert.deepStrictEqual(bien.encolar.map((e) => e.number), [41]);
  const rojo = caido({ codeScanning: { estado: 'rojo', motivo: '1 hallazgo(s) de calidad nuevo(s) del análisis' } });
  const r = SPN().paraReencolar([ghRepo], leidas(rojo), {}, Date.now(), { equipo, calidad });
  assert.deepStrictEqual(r.encolar, []);
  const v = RTQ.veredicto(rojo, {});
  assert.ok(r.esperan[0].linea.includes(v.motivos[0].texto), `${r.esperan[0].linea} / ${v.motivos[0].texto}`);
  const conMain = SPN().paraReencolar([ghRepo], leidas(caido({})), {}, Date.now(), { equipo, calidad: { 'acme/harness': { ok: true, value: [{ number: 9, rule: 'js/x', createdAt: '2026-12-16T00:00:00Z' }] } } });
  assert.deepStrictEqual(conMain.encolar, []);
  assert.match(conMain.esperan[0].linea, /hallazgo de calidad abierto/);
});
