'use strict';
/**
 * owner-decisions.test.js — la decisión del dueño con un código (scripts/lib/owner-decisions.js): se pide, el cuadro lleva
 * su sello, el gancho del click la aplica una vez y el guion la acepta sólo con la decisión tomada, el mismo comando y el
 * click anotado por el gancho y sin usar. Lo que no tiene que pasar: un pedido cambiado después de preguntarse, un click
 * de otra sesión, un «No», una segunda aplicación o un pase sin click. Sin red, en milisegundos.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const od = require('../lib/owner-decisions.js');
const oa = require('../lib/owner-approvals.js');
const ow = require('../lib/owner-window.js');

const SES = 'ses-decide-1';
const pedido = (o = {}) => JSON.stringify({ reason: 'arreglar el aviso del cuadro que sale cortado', datos: 'sin-cambio', allowedFiles: ['scripts/lib/a.js', 'scripts/lib/b.js'], ...o });
const ARGS = ['adhoc', 'set', pedido()];
const SIEMPRE = () => ({ ok: true });
const HERRAMIENTA = { pid: 123, nombre: 'claude' };

function casaNueva(t) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-decisions-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  return casa;
}
const pedir = (casa, o = {}) => od.pedir({ casa, tipo: 'adhoc-lane', args: ARGS, cwd: casa, sesion: SES, comprobar: SIEMPRE, ...o });
const salida = (pregunta, respuesta) => ({ answers: { [pregunta]: respuesta } });
// lo que hace el gancho con el click: lo anota como siempre y después lo pasa a las decisiones
function clickDelGancho(casa, pregunta, respuesta = oa.APRUEBA) {
  if (respuesta === oa.APRUEBA) oa.anotar(casa, { tipo: 'click', sesion: SES, ts: '2026-12-15T16:00:00.000Z', tool_use_id: 't1', pregunta, respuesta, herramienta: HERRAMIENTA });
}

test('pedir: el cuadro lleva el sello con el código y las dos opciones, y la decisión queda pendiente', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  assert.equal(r.ok, true, r.motivo);
  assert.match(r.codigo, /^[0-9a-f]{12}$/);
  assert.ok(r.pregunta.endsWith(`(decisión ${r.codigo} · sesión ${SES})`));
  assert.deepEqual(od.selloDeLaPregunta(r.pregunta), { codigo: r.codigo, sesion: SES });
  const q = r.cuadro.questions[0];
  assert.equal(q.question, r.pregunta);
  assert.deepEqual(q.options.map((o) => o.label), [oa.APRUEBA, oa.NIEGA]);
  assert.match(r.pregunta, /arreglar el aviso del cuadro/);
  assert.match(r.pregunta, /2 archivos \(a\.js, b\.js\)/);
  assert.equal(od.estadoDe(casa, r.codigo), 'pendiente');
});

test('pedir: sin el sí del chequeo previo del guion no se pregunta ni se guarda nada', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa, { comprobar: () => ({ niega: 'la lista nombra 9 archivos' }) });
  assert.equal(r.ok, false);
  assert.match(r.motivo, /la lista nombra 9 archivos/);
  assert.equal(fs.existsSync(od.carpeta(casa)), false);
  assert.equal(pedir(casa, { comprobar: () => null }).ok, false);
});

test('pedir: tipo desconocido, otro comando, --terminal o sin sesión se niegan', (t) => {
  const casa = casaNueva(t);
  assert.equal(pedir(casa, { tipo: 'save' }).ok, false);
  assert.equal(pedir(casa, { args: ['approve-save'] }).ok, false);
  assert.equal(pedir(casa, { args: [...ARGS, '--terminal'] }).ok, false);
  assert.equal(pedir(casa, { sesion: '' }).ok, false);
});

test('el código sale de lo pedido: otro comando da otro código, y el mismo pedido es la misma decisión', (t) => {
  const casa = casaNueva(t);
  const a = pedir(casa);
  const b = pedir(casa, { args: ['adhoc', 'set', pedido({ allowedFiles: ['scripts/lib/a.js', 'scripts/lib/b.js', 'scripts/lib/c.js'] })] });
  assert.notEqual(a.codigo, b.codigo);
  assert.equal(pedir(casa).codigo, a.codigo);
});

test('alClick con «Sí, aprobar»: toma la decisión una vez, corre su guion con su comando y la deja aplicada', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  clickDelGancho(casa, r.pregunta);
  const corridas = [];
  const correr = ({ d }) => { corridas.push(d); return { ok: true, status: 0, salida: 'arreglo rápido abierto' }; };
  const avisos = od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr });
  assert.equal(corridas.length, 1);
  assert.deepEqual(corridas[0].args, ARGS);
  assert.match(avisos[0], /aplicada/);
  assert.equal(od.estadoDe(casa, r.codigo), 'aplicada');
  // el mismo click otra vez no aplica nada de nuevo
  const otra = od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr });
  assert.equal(corridas.length, 1);
  assert.match(otra[0], /no se aplicó/);
});

test('alClick con «No»: la cierra como negada y no corre nada', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  let corrio = false;
  const avisos = od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.NIEGA), correr: () => { corrio = true; return { ok: true }; } });
  assert.equal(corrio, false);
  assert.match(avisos[0], /dijo que no/);
  assert.equal(od.estadoDe(casa, r.codigo), 'negada');
});

test('alClick: un click de otra sesión, una pregunta cambiada o un pedido cambiado después de preguntarse no aplican', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  const correr = () => assert.fail('no tenía que correr');
  assert.match(od.alClick({ casa, sesion: 'otra-ses', salida: salida(r.pregunta, oa.APRUEBA), correr })[0], /otra sesión/);
  const cambiada = r.pregunta.replace('arreglar', 'borrar');
  assert.match(od.alClick({ casa, sesion: SES, salida: salida(cambiada, oa.APRUEBA), correr })[0], /no se aplicó/);
  // una sesión que cambia el comando guardado después de que la persona vio la pregunta: la huella ya no coincide
  const f = path.join(od.carpeta(casa), `${r.codigo}.json`);
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  d.args = ['adhoc', 'set', pedido({ allowedFiles: ['scripts/lib/otro.js'] })];
  fs.writeFileSync(f, JSON.stringify(d));
  assert.match(od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), correr })[0], /cambió desde que se preguntó/);
  assert.equal(od.estadoDe(casa, r.codigo), 'pendiente');
});

test('alClick: un cuadro resuelto por ausencia o sin sello no toca ninguna decisión', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  const correr = () => assert.fail('no tenía que correr');
  assert.deepEqual(od.alClick({ casa, sesion: SES, salida: { ...salida(r.pregunta, oa.APRUEBA), afkTimeoutMs: 1000 }, correr }), []);
  assert.deepEqual(od.alClick({ casa, sesion: SES, salida: salida('¿Seguimos?', oa.APRUEBA), correr }), []);
});

test('paseDelGuion: vale con la decisión tomada, el mismo comando y el click anotado; se gasta una vez', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  clickDelGancho(casa, r.pregunta);
  const argv = ['/x/marker.js', ...ARGS];
  // pendiente todavía: el gancho no la tomó
  assert.match(od.paseDelGuion({ codigo: r.codigo, firma: 'adhoc-lane', argv, casa, sesion: SES, cwd: casa }).motivo, /no la tomó el gancho/);
  let pase;
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => {
    assert.match(od.paseDelGuion({ codigo: r.codigo, firma: 'save', argv, casa, sesion: SES, cwd: casa }).motivo, /no de save/);
    assert.match(od.paseDelGuion({ codigo: r.codigo, firma: 'adhoc-lane', argv: [...argv, '--for-session', 'otra'], casa, sesion: SES, cwd: casa }).motivo, /no es el de la decisión/);
    pase = od.paseDelGuion({ codigo: r.codigo, firma: 'adhoc-lane', argv, casa, sesion: SES, cwd: casa });
    return { ok: true, status: 0 };
  } });
  assert.equal(pase.ok, true, pase.motivo);
  assert.equal(pase.sesion, SES);
  assert.deepEqual(pase.herramienta, HERRAMIENTA);
  assert.equal(od.paseDelGuion({ codigo: r.codigo, firma: 'adhoc-lane', argv, casa, sesion: SES, cwd: casa }).ok, false);
});

test('paseDelGuion: sin el click de la persona anotado por el gancho no hay pase, aunque la decisión esté tomada', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  let pase;
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), correr: () => { pase = od.paseDelGuion({ codigo: r.codigo, firma: 'adhoc-lane', argv: ['marker.js', ...ARGS], casa, sesion: SES, cwd: casa }); return { ok: false, status: 1 }; } });
  assert.equal(pase.ok, false);
  assert.match(pase.motivo, /no hay un click de la persona/);
  assert.equal(od.estadoDe(casa, r.codigo), 'fallida');
});

test('exigir con el pase: firma por click, sin ventana ni huella, y el segundo intento se niega', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa, { cwd: process.cwd() });
  clickDelGancho(casa, r.pregunta);
  const argv = [path.join(casa, 'marker.js'), ...ARGS];
  const renglones = [];
  let resultado;
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => {
    resultado = ow.exigir({ firma: 'adhoc-lane', argv, casa, propia: SES, env: { [od.PASE]: r.codigo }, anotar: (x) => renglones.push(x), avisar: () => {} });
    return { ok: true, status: 0 };
  } });
  assert.equal(resultado.codigo, 0, resultado.motivo);
  assert.equal(resultado.via, 'click');
  assert.equal(resultado.sesion, SES);
  assert.equal(renglones[0].name, 'adhoc-lane-signed');
  assert.equal(renglones[0].via, 'click');
  const otra = ow.exigir({ firma: 'adhoc-lane', argv, casa, propia: SES, env: { [od.PASE]: r.codigo }, anotar: () => {} });
  assert.notEqual(otra.codigo, 0);
});

test('exigir con un pase inventado (sin decisión) no firma', (t) => {
  const casa = casaNueva(t);
  const r = ow.exigir({ firma: 'adhoc-lane', argv: ['marker.js', ...ARGS], casa, propia: SES, env: { [od.PASE]: 'abcdefabcdef' }, anotar: () => assert.fail('no tenía que firmar') });
  assert.notEqual(r.codigo, 0);
  assert.match(r.motivo, /no hay una decisión/);
});

test('el gancho del click: anota el click y aplica la decisión en el mismo evento, con aviso para la sesión', (t) => {
  const { atender } = require('../hooks/owner-approval-record.js');
  const casa = casaNueva(t);
  const r = pedir(casa);
  const salidas = [];
  const corridas = [];
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: SES, tool_use_id: 'tu-1', tool_response: salida(r.pregunta, oa.APRUEBA) };
  atender(evento, { casaDe: () => casa, env: { CLAUDECODE: '1', CLAUDE_PROJECT_DIR: casa, CLAUDE_PID: '4242' }, escribir: (x) => salidas.push(x),
    correrDecision: ({ d }) => { corridas.push(d.codigo); return { ok: true, status: 0, salida: 'abierto' }; } });
  assert.deepEqual(corridas, [r.codigo]);
  assert.equal(od.estadoDe(casa, r.codigo), 'aplicada');
  assert.match(JSON.parse(salidas[0]).hookSpecificOutput.additionalContext, /aplicada con el click/);
  assert.ok(oa.leerSesion(casa, SES).some((x) => x.tipo === 'click' && x.pregunta === r.pregunta && x.herramienta && x.herramienta.pid === 4242));
});

test('el gancho corrido a mano por un agente (sin las marcas de la herramienta) no aplica la decisión', (t) => {
  const { atender } = require('../hooks/owner-approval-record.js');
  const casa = casaNueva(t);
  const r = pedir(casa);
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: SES, tool_use_id: 'tu-2', tool_response: salida(r.pregunta, oa.APRUEBA) };
  atender(evento, { casaDe: () => casa, env: {}, leerProcesos: () => ({ ok: false, aMano: true, cadena: 'node → zsh' }), escribir: () => {},
    correrDecision: () => assert.fail('no tenía que correr') });
  assert.equal(od.estadoDe(casa, r.codigo), 'pendiente');
});

test('el pase no vale para otra sesión ni en otra carpeta, aunque la decisión esté tomada (revisión de Fable)', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  clickDelGancho(casa, r.pregunta);
  const argv = ['marker.js', ...ARGS];
  let deOtra;
  let enOtra;
  let firmaOtra;
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => {
    deOtra = od.paseDelGuion({ codigo: r.codigo, firma: 'adhoc-lane', argv, casa, sesion: 'ses-otra', cwd: casa });
    enOtra = od.paseDelGuion({ codigo: r.codigo, firma: 'adhoc-lane', argv, casa, sesion: SES, cwd: os.tmpdir() });
    firmaOtra = ow.exigir({ firma: 'adhoc-lane', argv, casa, propia: 'ses-otra', env: { [od.PASE]: r.codigo }, anotar: () => assert.fail('no tenía que firmar') });
    return { ok: false, status: 1 };
  } });
  assert.match(deOtra.motivo, /es de la sesión ses-decide-1/);
  assert.match(enOtra.motivo, /otra carpeta/);
  assert.notEqual(firmaOtra.codigo, 0);
  // el click sigue sin usar: ninguna de las tres lo gastó
  assert.ok(oa.leerSesion(casa, SES).some((x) => x.tipo === 'click' && x.pregunta === r.pregunta));
});

test('repetir un pedido ya negado o aplicado no vuelve a mostrar el cuadro (revisión de Fable)', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.NIEGA), correr: () => assert.fail('no tenía que correr') });
  const otra = pedir(casa);
  assert.equal(otra.ok, false);
  assert.match(otra.motivo, /ya está negada/);
});
