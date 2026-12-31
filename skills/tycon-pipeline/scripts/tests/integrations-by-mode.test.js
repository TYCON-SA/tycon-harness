#!/usr/bin/env node
'use strict';
/**
 * integrations-by-mode.test.js — las horas, la tarjeta, el aviso de cierre y el comentario del pedido según el modo.
 *
 * Qué cuida: con un modo de fábrica con historia, una ejecución pide y avisa lo mismo que sin modo; con «Cambio chico» o
 * «Urgencia», sólo abre las horas; con las cuatro casillas apagadas, no pide ni avisa ninguna, y el pedido no las nombra
 * como controles que falten. Son ejecuciones de
 * verdad (lib/mode-run.js): el modo sale de su registro, y se mira lo que devuelve `pipeline.js next`, lo que recibe el
 * canal de avisos y si se lanzó el escritor del comentario.
 *
 * stable-data: sin red; el canal de avisos es un servidor de esta máquina, y cada caso arma su casa y su repo.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const L = require('./lib/mode-run.js');

const WM = require(path.join(L.RAIZ, 'scripts', 'lib', 'work-modes.js'));
const WMC = require(path.join(L.RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
const WMG = require(path.join(L.RAIZ, 'scripts', 'lib', 'work-mode-gate.js'));
/** Las cuatro casillas, con su paso. */
const IDS = { time_tracking: 'start', card_active: 'start', close_notice: 'prepare-commit', status_comment: 'prepare-commit' };
const casillas = (m) => Object.fromEntries(Object.entries(IDS).map(([id, paso]) => [id, m.steps[paso].checks[id]]));
const todas = (v) => Object.fromEntries(Object.keys(IDS).map((id) => [id, v]));

/** Mejora con las cuatro casillas apagadas. */
function sinIntegraciones() {
  const m = L.modo('improvement', 'sin-integraciones', 'Sin integraciones');
  for (const [id, paso] of Object.entries(IDS)) m.steps[paso].checks[id] = false;
  return m;
}

test.after(() => L.limpiar());

/** Una herramienta de horas de mentira, para que el Arranque tenga qué pedir. */
function herramientaDeHoras() {
  const dir = L.tmp('ibm-int-');
  fs.mkdirSync(path.join(dir, 'fake', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'fake', 'integration.json'), JSON.stringify({ name: 'fake', label: 'De mentira', kind: 'timeTracking', onWork: 'scripts/on-work.js', hooks: [], dispatch: [], settings: [] }));
  fs.writeFileSync(path.join(dir, 'fake', 'scripts', 'on-work.js'), "process.stdin.resume(); process.stdin.on('end', () => process.stdout.write('{}\\n'));\n");
  return dir;
}

function canalDeAvisos() {
  return new Promise((resolve) => {
    const recibidos = [];
    const srv = http.createServer((req, res) => {
      let cuerpo = '';
      req.on('data', (d) => { cuerpo += d; }).on('end', () => { recibidos.push(cuerpo); res.end(JSON.stringify({ ok: true, result: { message_id: 1 } })); });
    });
    srv.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${srv.address().port}`, recibidos, cerrar: () => new Promise((r) => srv.close(r)) }));
  });
}

// sin bloquear este proceso, que es el que atiende el canal
const correr = (E, args, sid) => new Promise((resolve) => {
  const p = spawn(process.execPath, [path.join(L.SCRIPTS, args[0]), ...args.slice(1)], { env: E.env(sid), cwd: E.dir, windowsHide: true });
  let out = '';
  let err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.stdin.end();
  p.on('close', (status) => resolve({ status, stdout: out, stderr: err }));
});

/** Una ejecución con el modo `nombre` (o sin modo): qué pide el Arranque, si se lanza el comentario y qué se avisa al cerrar. */
async function recorrido(t, { modos = null, nombre = null }, sid) {
  const canal = await canalDeAvisos();
  t.after(() => canal.cerrar());
  // «sin modo» se mide con las fechas de los modos vacías: con una cumplida, el Arranque pide elegir uno
  const { NODE_OPTIONS } = L.cuentaDePrueba(null, L.llave({ dir: L.tmp('ibm-fechas-'), prendida: false }).NODE_OPTIONS);
  const E = L.entorno({ modos, nombre, env: { ...(nombre ? {} : { NODE_OPTIONS }), TYCON_INTEGRATIONS_DIR: herramientaDeHoras(), TYCON_TIME_TRACKING: 'fake', TYCON_STATUS_COMMENT: '',
    TYCON_TELEGRAM_API: canal.url, TELEGRAM_BOT_TOKEN: '1:falso', TYCON_TELEGRAM_CHAT_ID: '5' } });
  // la historia trae su tarjeta
  fs.writeFileSync(E.story, fs.readFileSync(E.story, 'utf8').replace('status: ready-for-dev', 'status: ready-for-dev\nwork_item: 4321'));
  L.git(E.dir, 'commit', '-qam', 'la tarjeta de la historia');
  const inicio = E.arrancar(sid);
  assert.equal(inicio.status, 0, `${inicio.stdout}\n${inicio.stderr}`);
  const marcador = E.leer(sid);
  assert.equal(marcador.workMode ? marcador.workMode.nombre : null, nombre, 'la ejecución lleva el modo elegido');
  const sigue = await correr(E, ['pipeline.js', 'next'], sid);
  assert.equal(sigue.status, 0, sigue.stderr);
  // la carpeta de las copias que lee el escritor nace al lanzarlo
  const comentario = fs.existsSync(path.join(E.estado(), 'status-comment-copies'));
  const cierre = await correr(E, ['marker.js', 'clear'], sid);
  assert.equal(cierre.status, 0, cierre.stderr);
  return { arranque: (JSON.parse(sigue.stdout).start_parts || []).map((p) => p.part).sort(), comentario, avisos: canal.recibidos.length };
}

const COMO_SIEMPRE = { arranque: ['ado', 'time-tracking'], comentario: true, avisos: 1 };

// 🔴 Falla con: un modo de fábrica con historia que deja de pedir las horas o la tarjeta, de avisar o de comentar.
test('Fabrica_MismoRecorridoQueHoy: sin modo, Funcionalidad nueva y Mejora piden y avisan lo mismo @story-9.15 @ac-6', async (t) => {
  assert.deepEqual(await recorrido(t, {}, 'ibm-sin-modo'), COMO_SIEMPRE, 'sin modo');
  for (const nombre of ['Funcionalidad nueva', 'Mejora']) {
    const id = WM.FACTORY_MODES.find((m) => m.name === nombre).id;
    assert.deepEqual(await recorrido(t, { modos: { [id]: L.fabrica(id) }, nombre }, `ibm-${id}`), COMO_SIEMPRE, nombre);
  }
});

// 🔴 Falla con: un modo de la organización, guardado sin estas casillas, que al actualizar deja de pedir y avisar sin decirlo.
test('ModoGuardadoSinLasCasillas_PideYAvisa: lo que le falta entra prendido @story-9.15 @ac-6', async (t) => {
  const viejo = L.modo('improvement', 'copiado', 'Copiado');
  for (const [id, paso] of Object.entries(IDS)) delete viejo.steps[paso].checks[id];
  assert.deepEqual(await recorrido(t, { modos: { copiado: viejo }, nombre: 'Copiado' }, 'ibm-copiado'), COMO_SIEMPRE);
});

// 🔴 Falla con: una integración que corre aunque el modo la apague.
test('Apagadas_NoPidenNiAvisan: con las cuatro casillas apagadas no corre ninguna @story-9.15 @ac-7 @ac-8 @ac-15', async (t) => {
  assert.deepEqual(await recorrido(t, { modos: { 'sin-integraciones': sinIntegraciones() }, nombre: 'Sin integraciones' }, 'ibm-apagadas'),
    { arranque: [], comentario: false, avisos: 0 });
});

// 🔴 Falla con: una historia hecha en uno de estos dos modos que no abre las horas, o que además mueve la tarjeta, avisa
//    o comenta; y con las horas que se abren aunque la organización las haya apagado en ese modo.
for (const [id, nombre] of [['small-change', 'Cambio chico'], ['urgent', 'Urgencia']]) {
  test(`SoloLasHoras_${id}: ${nombre} abre las horas y nada más; apagadas a propósito, tampoco @story-9.15 @ac-5 @ac-7`, async (t) => {
    assert.deepEqual(await recorrido(t, { modos: { [id]: L.fabrica(id) }, nombre }, `ibm-${id}`), { arranque: ['time-tracking'], comentario: false, avisos: 0 });
    const sinHoras = L.fabrica(id);
    sinHoras.steps.start.checks.time_tracking = false;
    assert.deepEqual(await recorrido(t, { modos: { [id]: sinHoras }, nombre }, `ibm-${id}-sin`), { arranque: [], comentario: false, avisos: 0 });
  });
}

test('Casillas_LasDeFabrica: las cuatro en los modos con historia, sólo las horas en los otros dos @story-9.15 @ac-5', () => {
  const deFabrica = Object.fromEntries(WM.FACTORY_MODES.map((m) => [m.id, casillas(m)]));
  const soloHoras = { ...todas(false), time_tracking: true };
  assert.deepEqual(deFabrica, { 'new-feature': todas(true), improvement: todas(true), 'small-change': soloHoras, urgent: soloHoras });
  for (const m of WM.FACTORY_MODES) assert.deepEqual(WM.completeMode(m, { key: m.id }).problems, [], m.id);
});

// 🔴 Falla con: «Controles que este modo no tiene: abrir el registro de horas…» en el pedido de un modo que las apaga.
test('Pedido_NoLasNombraComoControl: una integración apagada no es un control que falte @story-9.15 @ac-5', () => {
  const nombres = Object.keys(IDS).map((id) => (WM.MODE_CHECKS.find((c) => c.id === id) || {}).name);
  assert.ok(nombres.every((n) => typeof n === 'string' && n), `las cuatro tienen su nombre: ${JSON.stringify(nombres)}`);
  const m = sinIntegraciones();
  m.steps['run-tests'].checks.mutation = false;
  const E = L.entorno({ modos: { 'sin-integraciones': m }, nombre: 'Sin integraciones' });
  const pedido = L.withModes(() => WMC.prLine({ repo: E.dir, casa: E.casa }).lines).join('\n');
  const porton = WMG.noTuvo({ copia: m });
  for (const [donde, texto] of [['el pedido', pedido], ['el portón', porton]]) {
    assert.match(texto, /chequeo de mutantes/, `control: ${donde} nombra un control que falta`);
    for (const n of nombres) assert.ok(!texto.includes(n), `${donde} nombra «${n}»: ${texto}`);
  }
});

test('Casillas_NoCambianDeNivel: apagar una integración no es bajar de modo @story-9.15 @ac-5', () => {
  const mejora = L.fabrica('improvement');
  assert.equal(WMC.sube(mejora, sinIntegraciones()), true, 'sacar las cuatro');
  const sinMutantes = sinIntegraciones();
  sinMutantes.steps['run-tests'].checks.mutation = false;
  assert.equal(WMC.sube(mejora, sinMutantes), false, 'control: sacar un control sí es bajar');
});
