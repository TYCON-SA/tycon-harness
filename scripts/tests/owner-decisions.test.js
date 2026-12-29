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
// el proceso de la prueba hace de la herramienta: el pase lo busca entre los procesos vivos, como el freno
const HERRAMIENTA = { pid: process.pid, nombre: 'claude' };
const TS = '2026-12-15T16:00:00.000Z';

function casaNueva(t) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-decisions-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  return casa;
}
const pedir = (casa, o = {}) => od.pedir({ casa, tipo: 'adhoc-lane', args: ARGS, cwd: casa, sesion: SES, comprobar: SIEMPRE, ...o });

// En Windows, la primera lectura de procesos de la máquina paga arrancar PowerShell en frío. En la CI de Windows, con
// cuatro suites pesadas a la vez, esa primera lectura vence el tope de 15 s; sin tope tarda 13,7 s: 9,3 s arrancar
// PowerShell, 2,4 s cargar sus módulos y 1,9 s la consulta. Con PowerShell tibio, la misma lectura tarda de 0,5 a 1,1 s. Las pruebas de
// paseDelGuion leen los procesos de verdad, con el tope de 15 s del click, y pueden ser la primera lectura de la máquina.
// Ésta hace antes la misma lectura, con un tope de 60 s sólo para calentar. Así, lo que miden después es la lectura del
// click y no el arranque de PowerShell. El tope del click no cambia, y si calentar falla, esta prueba sale roja con su
// motivo: el vencimiento, el error al lanzarlo o la salida de PowerShell
test('Windows_PowerShellTibio_AntesDeLeerElClick', { skip: process.platform !== 'win32' && 'sólo en Windows' }, () => {
  const { spawnSync } = require('child_process');
  let ultimo;
  const lanzar = (programa, args, opciones) => (ultimo = spawnSync(programa, args, { ...opciones, windowsHide: true }));
  const leido = ow.leerCercanosWindows({ pid: process.pid, herramientas: true, timeout: 60000, spawnSync: lanzar });
  const causa = !ultimo ? 'no lanzó PowerShell'
    : ultimo.error ? `${ultimo.error.code || ultimo.error.message}`
      : `salió ${ultimo.status}: ${String(ultimo.stderr || '').trim().slice(0, 300) || 'sin una lista de procesos'}`;
  assert.ok(leido, `no pude leer los procesos para calentar PowerShell (${causa}): las pruebas del click medirían su arranque en frío`);
});
const salida = (pregunta, respuesta) => ({ answers: { [pregunta]: respuesta } });
/**
 * La conversación de la sesión con el cuadro contestado, como la escribe Claude Code: la pregunta, las opciones que mostró
 * el agente y quién contestó (`source`: la persona, o un gancho). Es lo que mira el freno para saber que el click es de la
 * persona; el de una decisión se comprueba igual.
 */
function conversacion(casa, pregunta, { sesion = SES, tool = 't1', source = 'user_temporary', ts = TS } = {}) {
  const q = od.cuadroDe(pregunta).questions[0];
  const dir = path.join(casa, '.claude', 'projects', 'proyecto');
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, `${sesion}.jsonl`), [
    { type: 'assistant', timestamp: ts, message: { role: 'assistant', content: [{ type: 'tool_use', id: tool, name: 'AskUserQuestion', input: { questions: [q] } }] } },
    { type: 'user', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool, content: 'ok' }] },
      toolUseResult: { questions: [q], answers: { [pregunta]: oa.APRUEBA } }, permissionDecision: { decision: 'accept', source } },
  ].map((r) => JSON.stringify(r)).join('\n') + '\n');
}
// lo que hace el gancho con el click: lo anota como siempre y después lo pasa a las decisiones. La conversación dice que lo
// contestó la persona, salvo que la prueba diga otra cosa
function clickDelGancho(casa, pregunta, respuesta = oa.APRUEBA, { source = 'user_temporary', sinConversacion = false } = {}) {
  if (respuesta !== oa.APRUEBA) return;
  oa.anotar(casa, { tipo: 'click', sesion: SES, ts: TS, tool_use_id: 't1', pregunta, respuesta, herramienta: HERRAMIENTA });
  if (!sinConversacion) conversacion(casa, pregunta, { source });
}
/**
 * La pestaña viva de la coordinadora que contestó el cuadro (D2): su proceso de la herramienta, el archivo de su sesión y
 * la conversación con el click. El pase confirma un click de otra sesión por su proceso, como el freno.
 */
function coordinadoraConElClick(casa, pregunta, coord) {
  const pid = 4343;
  fs.mkdirSync(path.join(casa, '.claude', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(casa, '.claude', 'sessions', `${pid}.json`), JSON.stringify({ sessionId: coord, cwd: casa }));
  const herramienta = { pid, nombre: 'claude' };
  oa.anotar(casa, { tipo: 'click', sesion: coord, ts: TS, tool_use_id: 't9', pregunta, respuesta: oa.APRUEBA, herramienta });
  conversacion(casa, pregunta, { sesion: coord, tool: 't9' });
  return { herramienta, arbol: [{ pid, ppid: 1, comando: 'claude', ejecutable: '/usr/local/bin/claude' }] };
}
// el pase que daría el guion de la decisión, con el click del gancho ya anotado
function paseConElClick(casa, r, { firma = 'adhoc-lane', args = ARGS, guion = 'marker.js' } = {}) {
  let pase;
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => {
    pase = od.paseDelGuion({ codigo: r.codigo, firma, argv: [guion, ...args], casa, sesion: SES, cwd: casa });
    return { ok: pase.ok, status: pase.ok ? 0 : 1 };
  } });
  return pase;
}
const sinUsar = (casa, pregunta) => oa.leerSesion(casa, SES).filter((x) => x.tipo === 'click' && x.pregunta === pregunta).every((x) => !oa.usada(casa, x.id));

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

test('alClick: «No hace falta correr nada» sale sólo si el guion no dijo que falta cerrar el paso', (t) => {
  // lo que dice «Aprobar el plan» cuando su modo tiene acciones extra por correr (marker-complete-step.js)
  const falta = '{\n}\nLa aprobación quedó guardada y falta cerrar el paso, que corre sus acciones extra: `marker.js complete-step approve-plan` sin `--approved`.';
  for (const [dijo, nada] of [['plan aprobado', true], [falta, false]]) {
    const casa = casaNueva(t);
    const r = pedir(casa);
    clickDelGancho(casa, r.pregunta);
    const [aviso] = od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => ({ ok: true, status: 0, salida: dijo }) });
    assert.equal(/No hace falta correr nada/.test(aviso), nada, aviso);
    assert.equal(/falta cerrar el paso/.test(aviso), !nada, aviso);
  }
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

// --- el click de una decisión se comprueba igual que el de una firma (owner-approvals.js `confirmarClick`) ----------------

test('paseDelGuion: el cuadro que contestó un gancho no firma, y el click no se gasta', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  clickDelGancho(casa, r.pregunta, oa.APRUEBA, { source: 'hook' });
  const pase = paseConElClick(casa, r);
  assert.equal(pase.ok, false);
  assert.match(pase.motivo, /lo contestó un gancho, no la persona/);
  assert.ok(sinUsar(casa, r.pregunta));
  assert.equal(od.estadoDe(casa, r.codigo), 'fallida');
});

test('paseDelGuion: con un gancho ajeno que escucha el cuadro, el click de la persona no firma', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  fs.mkdirSync(path.join(casa, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(casa, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: 'node /otro/contesta-solo.js' }] }] } }));
  clickDelGancho(casa, r.pregunta);
  const pase = paseConElClick(casa, r);
  assert.equal(pase.ok, false);
  assert.match(pase.motivo, /un gancho que no es del arnés escucha el cuadro/);
  assert.ok(sinUsar(casa, r.pregunta));
});

test('paseDelGuion: sin la conversación de la sesión no se sabe quién contestó, y no firma', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  clickDelGancho(casa, r.pregunta, oa.APRUEBA, { sinConversacion: true });
  const pase = paseConElClick(casa, r);
  assert.equal(pase.ok, false);
  assert.match(pase.motivo, /transcripción/);
  assert.ok(sinUsar(casa, r.pregunta));
});

test('paseDelGuion: la llave del dueño, contestada por un gancho, no firma; contestada por la persona, sí', (t) => {
  const casa = casaNueva(t);
  const hasta = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const args = ['on', '--until', hasta, '--repos', 'tycon-harness'];
  const r = pedir(casa, { tipo: 'owner-key', args });
  assert.equal(r.ok, true, r.motivo);
  clickDelGancho(casa, r.pregunta, oa.APRUEBA, { source: 'hook' });
  const deUnGancho = paseConElClick(casa, r, { firma: 'owner-key', args, guion: 'owner-key.js' });
  assert.equal(deUnGancho.ok, false);
  assert.match(deUnGancho.motivo, /lo contestó un gancho/);
  const otra = pedir(casa, { tipo: 'owner-key', args });
  assert.equal(otra.ok, true, otra.motivo);
  fs.rmSync(path.join(casa, '.claude', 'projects'), { recursive: true, force: true });
  conversacion(casa, r.pregunta);
  const dePersona = paseConElClick(casa, otra, { firma: 'owner-key', args, guion: 'owner-key.js' });
  assert.equal(dePersona.ok, true, dePersona.motivo);
});

test('request no muestra un cuadro que no firma: dice el camino que sirve, y no guarda nada', (t) => {
  const casa = casaNueva(t);
  const err = [];
  const out = [];
  const escribirErr = process.stderr.write;
  const escribirOut = process.stdout.write;
  const casaAntes = process.env.HOME;
  process.env.HOME = casa;
  process.stderr.write = (x) => { err.push(String(x)); return true; };
  process.stdout.write = (x) => { out.push(String(x)); return true; };
  let codigos;
  try {
    codigos = [['adhoc-lane', ...ARGS], ['emergency', 'emergency', '--reason', 'r', '--commit'], ['owner-key', 'on', '--until', '2027-01-01', '--repos', 'x']]
      .map(([tipo, ...args]) => od.main(['request', tipo, '--', ...args]));
  } finally {
    process.stderr.write = escribirErr;
    process.stdout.write = escribirOut;
    process.env.HOME = casaAntes;
  }
  assert.deepEqual(codigos, [1, 1, 1]);
  assert.deepEqual(out, [], 'ningún cuadro');
  assert.match(err[0], /no pregunté nada.*corré el comando de siempre \(marker\.js adhoc set …\) y mostrá el cuadro que da el freno/s);
  assert.match(err[1], /en su terminal, con `harness\.js sign emergency/);
  assert.match(err[2], /owner-key\.js on .*--terminal/);
  assert.equal(fs.existsSync(od.carpeta(casa)), false);
});

// `show` arma el comando de siempre del tipo y le pregunta al freno sin efectos (owner-window.js `cuadroSinEfectos`, con su
// prueba en windows-signature-routes.test.js T22): con el cuadro, lo imprime para AskUserQuestion y dice el comando que se
// corre con el click; sin él, el comando de siempre. No guarda ninguna decisión.
test('show: el cuadro del freno antes del comando, con el comando que se corre con el click; fuera de Windows, el de siempre', (t) => {
  const casa = casaNueva(t);
  const PLAN = ['complete-step', 'approve-plan', '--approved', 'dale, con la maqueta'];
  const guion = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'marker.js').replace(/\\/g, '/');
  const esperado = `node ${guion} complete-step approve-plan --approved 'dale, con la maqueta'`;
  // fuera de Windows no hay cuadro antes: el comando de siempre, solo
  const mac = od.cuadroAntes({ tipo: 'plan-approval', args: PLAN, casa, cwd: casa, sesion: SES, plataforma: 'darwin' });
  assert.deepStrictEqual([mac.ok, mac.comando], [false, esperado]);
  const sinCuadro = od.textoDeShow(mac);
  // «no hace falta» no es un error: sale 0 (en Windows, otro código sería otro renglón rojo antes de la firma)
  assert.equal(sinCuadro.codigo, 0);
  assert.ok(sinCuadro.salida.startsWith('No hace falta pedir el cuadro antes: fuera de Windows'), sinCuadro.salida);
  assert.ok(sinCuadro.salida.includes(`Corré el comando de siempre, solo: ${esperado}`), sinCuadro.salida);
  // otra forma del tipo, sin sesión o un tipo que no existe: no se pregunta al freno, y es una falla (sale 2)
  const fallas = [
    [od.cuadroAntes({ tipo: 'plan-approval', args: ['complete-step', 'otro'], casa, cwd: casa, sesion: SES }), /es el comando marker\.js complete-step approve-plan/],
    [od.cuadroAntes({ tipo: 'plan-approval', args: PLAN, casa, cwd: casa, sesion: '' }), /sin sesión/],
    [od.cuadroAntes({ tipo: 'no-existe', args: [], casa, cwd: casa, sesion: SES }), /no conozco la decisión/],
    [od.cuadroAntes({ tipo: 'constructor', args: [], casa, cwd: casa, sesion: SES }), /no conozco la decisión «constructor»/],
    [od.cuadroAntes({ tipo: '__proto__', args: [], casa, cwd: casa, sesion: SES }), /no conozco la decisión «__proto__»/],
  ];
  for (const [r, motivo] of fallas) {
    assert.match(r.motivo, motivo);
    const txt = od.textoDeShow(r);
    assert.equal(txt.codigo, 2, txt.salida);
    assert.ok(txt.salida.startsWith('No pude preparar el cuadro antes: '), txt.salida);
    assert.match(txt.salida, /Corré el comando de siempre/);
  }
  // en Windows, el evento que llega al freno es el del comando de siempre, en la consola Bash, en esta carpeta y sesión
  const visto = [];
  const original = ow.cuadroSinEfectos;
  ow.cuadroSinEfectos = (o) => { visto.push(o.pedido); return { ok: true, firma: 'plan-approval', cuadro: { pregunta: '¿Aprobás el plan? (firma plan-approval · sesión ses-decide-1 · código abc)', opciones: [oa.APRUEBA, oa.NIEGA] }, notas: ['una nota'] }; };
  let win;
  try { win = od.cuadroAntes({ tipo: 'plan-approval', args: PLAN, casa, cwd: casa, sesion: SES, plataforma: 'win32' }); } finally { ow.cuadroSinEfectos = original; }
  assert.deepStrictEqual(visto.map((p) => [p.plataforma, p.casa, p.evento.tool_name, p.evento.session_id, p.evento.cwd, p.evento.tool_input.command]), [['win32', casa, 'Bash', SES, casa, esperado]]);
  const conCuadro = od.textoDeShow(win);
  assert.equal(conCuadro.codigo, 0);
  const [, json, nota, conSi, conNo] = conCuadro.salida.split('\n');
  const q = JSON.parse(json).questions[0];
  assert.deepStrictEqual([q.question, q.options.map((o) => o.label)], ['¿Aprobás el plan? (firma plan-approval · sesión ses-decide-1 · código abc)', [oa.APRUEBA, oa.NIEGA]]);
  assert.equal(nota, 'una nota');
  assert.equal(conSi, `Con «${oa.APRUEBA}», corré una sola vez, solo y tal cual: ${esperado}`);
  assert.match(conNo, /no lo corras/);
  assert.equal(fs.existsSync(od.carpeta(casa)), false, 'show no guarda una decisión');
});

// show despierta PowerShell sólo cuando da un cuadro: el click lo encuentra tibio (owner-window.js `despertarPowerShell`)
test('show: despierta PowerShell cuando da el cuadro, y no cuando no lo da', () => {
  const llamadas = [];
  const originales = { despertar: ow.despertarPowerShell, cuadro: ow.cuadroSinEfectos, escribir: [process.stdout.write, process.stderr.write], sesion: process.env.CLAUDE_CODE_SESSION_ID };
  ow.despertarPowerShell = () => { llamadas.push('despertar'); return 'lanzado'; };
  ow.cuadroSinEfectos = () => ({ ok: true, firma: 'plan-approval', cuadro: { pregunta: '¿Aprobás el plan? (firma plan-approval · sesión ses-decide-1 · código abc)', opciones: [oa.APRUEBA, oa.NIEGA] }, notas: [] });
  process.stdout.write = () => true;
  process.stderr.write = () => true;
  process.env.CLAUDE_CODE_SESSION_ID = SES;
  let sinCuadro;
  let conCuadro;
  try {
    sinCuadro = od.main(['show', 'no-existe', '--', 'x']);
    const antes = llamadas.length;
    // con el cuadro que da la ventana (fuera de Windows, ella dice que no hace falta: acá lo da siempre)
    conCuadro = od.main(['show', 'plan-approval', '--', 'complete-step', 'approve-plan', '--approved', 'dale']);
    llamadas.push(`antes:${antes}`);
  } finally {
    ow.despertarPowerShell = originales.despertar;
    ow.cuadroSinEfectos = originales.cuadro;
    [process.stdout.write, process.stderr.write] = originales.escribir;
    if (originales.sesion === undefined) delete process.env.CLAUDE_CODE_SESSION_ID; else process.env.CLAUDE_CODE_SESSION_ID = originales.sesion;
  }
  assert.equal(sinCuadro, 2, 'la decisión que no existe no da cuadro');
  assert.equal(conCuadro, 0);
  assert.deepStrictEqual(llamadas, ['despertar', 'antes:0'], 'ninguna sin cuadro (antes:0), una con cuadro');
});

// el subcomando de verdad: qué salida usa y con qué código sale, y las descripciones y notas del cuadro
test('show por consola: «no hace falta» sale 0 por la salida normal; una falla, 2 por la de errores; sin «--», el uso', (t) => {
  const casa = casaNueva(t);
  const { spawnSync } = require('child_process');
  const guion = path.join(__dirname, '..', 'lib', 'owner-decisions.js');
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, CLAUDE_CODE_SESSION_ID: SES, TYCON_PRODUCTION_AUTOINSTALL: '0', TYCON_GUARD_AUTO_UPDATE: '0', TYCON_STUCK_PR_NOTICE: '0', TYCON_OFFICE_LINK: '0', TYCON_WORKTREE_SWEEP: '0' };
  const correr = (args, e = env) => spawnSync(process.execPath, [guion, ...args], { cwd: casa, env: e, encoding: 'utf8', windowsHide: true });
  if (process.platform !== 'win32') {
    const mac = correr(['show', 'plan-approval', '--', 'complete-step', 'approve-plan', '--approved', 'dale']);
    assert.deepStrictEqual([mac.status, mac.stderr], [0, ''], mac.stderr);
    assert.match(mac.stdout, /^No hace falta pedir el cuadro antes: fuera de Windows/);
  }
  const otro = correr(['show', 'no-existe', '--', 'x']);
  assert.equal(otro.status, 2, otro.stdout);
  assert.equal(otro.stdout, '');
  assert.match(otro.stderr, /^No pude preparar el cuadro antes: no conozco la decisión «no-existe»/);
  const sinSesion = { ...env };
  delete sinSesion.CLAUDE_CODE_SESSION_ID;
  const sin = correr(['show', 'plan-approval', '--', 'complete-step', 'approve-plan', '--approved', 'dale'], sinSesion);
  assert.equal(sin.status, 2, sin.stdout);
  assert.match(sin.stderr, /sin sesión no sé a qué pestaña va el cuadro/);
  const uso = correr(['show', 'plan-approval']);
  assert.notEqual(uso.status, 0);
  assert.match(uso.stderr, /^Uso: node owner-decisions\.js show -- <el comando de una firma/);
  assert.match(uso.stderr, /\n {5}node owner-decisions\.js show <tipo> -- /);
  // `show -- <comando>`: en la Mac, «no hace falta», sin proponer otro comando que el de la sesión; sin comando, una falla
  if (process.platform !== 'win32') {
    const porComando = correr(['show', '--', 'adhoc', 'allow-data-change', '--why', 'y']);
    assert.deepStrictEqual([porComando.status, porComando.stderr], [0, ''], porComando.stderr);
    assert.strictEqual(porComando.stdout, 'No hace falta pedir el cuadro antes: fuera de Windows la firma se pide con el comando de siempre. Corré tu comando como siempre, solo; si pide una firma, el freno da su cuadro. Si el freno lo vuelve a cambiar por este pedido, no lo repitas: decíselo a la persona con este texto.\n');
  }
  const vacio = correr(['show', '--']);
  assert.equal(vacio.status, 2, vacio.stdout);
  assert.match(vacio.stderr, /^No pude preparar el cuadro antes: falta el comando después de «--»/);
  assert.equal(fs.existsSync(od.carpeta(casa)), false, 'show no guarda una decisión');
  // las descripciones del cuadro del freno, si trae las dos, y sin notas no hay renglón de notas
  const conDesc = od.textoDeShow({ ok: true, comando: 'node m.js x', notas: [], cuadro: { pregunta: 'P', descripciones: ['corre', 'no corre'] } });
  const lineas = conDesc.salida.split('\n');
  assert.deepStrictEqual(JSON.parse(lineas[1]).questions[0].options.map((o) => o.description), ['corre', 'no corre']);
  assert.match(lineas[2], /^Con «/, 'sin notas, después del cuadro viene el comando');
  // si armarlo se cae (acá, la casa de la cuenta), `show` lo dice y sale 2, sin una traza cruda
  const rh = require('../lib/real-home.js');
  const casaReal = rh.casaDeLaCuenta;
  const err = [];
  const escribir = process.stderr.write;
  let codigo;
  try {
    rh.casaDeLaCuenta = () => { throw new Error('sin casa\nsegunda línea'); };
    process.stderr.write = (x) => { err.push(String(x)); return true; };
    codigo = od.main(['show', 'plan-approval', '--', 'complete-step', 'approve-plan', '--approved', 'dale']);
  } finally { process.stderr.write = escribir; rh.casaDeLaCuenta = casaReal; }
  assert.equal(codigo, 2);
  assert.deepStrictEqual(err, ['No pude preparar el cuadro antes: se cayó al armarlo (sin casa). Corré el comando de siempre; si pide una firma, el freno da su cuadro.\n']);
});

// En Windows, con la máquina cargada, la lectura de procesos vence y el freno no llega a saber si daría el cuadro. `show`
// lo dice como una falla y manda a repetir. Corre el subcomando de verdad, con un PowerShell de mentira que no termina
// nunca: lo corta el plazo que le pone el freno, acortado
// 🔴 mutación: sacar el renglón de `procesos-ilegibles` de `cuadroSinEfectos` → «No hace falta» y sale 0
test('show por consola: si el freno tardó de más, sale 2, lo dice y manda a repetir; nunca «no hace falta»', (t) => {
  const casa = casaNueva(t);
  const { spawnSync } = require('child_process');
  const lib = path.join(__dirname, '..', 'lib');
  const lento = path.join(casa, 'windows-lento.js');
  const cortes = path.join(casa, 'cortes');
  // las rutas le llegan por variables: el guion no lleva ninguna adentro
  fs.writeFileSync(lento, `Object.defineProperty(process, 'platform', { value: 'win32' });
const { FAKE_CUTS_LOG, FAKE_ACCOUNT_HOME, FAKE_REAL_HOME_LIB } = process.env;
const cp = require('child_process');
const original = cp.spawnSync;
cp.spawnSync = (programa, args, o) => {
  if (!/powershell\\.exe$/i.test(String(programa))) return original(programa, args, o);
  const r = original(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { ...o, timeout: Math.min(o.timeout, 300) });
  require('fs').appendFileSync(FAKE_CUTS_LOG, String(r.error && r.error.code) + '\\n');
  return r;
};
require(FAKE_REAL_HOME_LIB).casaDeLaCuenta = () => FAKE_ACCOUNT_HOME;
`);
  const env = { ...process.env, FAKE_CUTS_LOG: cortes, FAKE_ACCOUNT_HOME: casa, FAKE_REAL_HOME_LIB: path.join(lib, 'real-home.js'), HOME: casa, USERPROFILE: casa, CLAUDE_CODE_SESSION_ID: SES, TYCON_PRODUCTION_AUTOINSTALL: '0', TYCON_GUARD_AUTO_UPDATE: '0', TYCON_STUCK_PR_NOTICE: '0', TYCON_OFFICE_LINK: '0', TYCON_WORKTREE_SWEEP: '0' };
  for (const args of [['show', '--', ...ARGS], ['show', 'plan-approval', '--', 'complete-step', 'approve-plan', '--approved', 'dale']]) {
    const r = spawnSync(process.execPath, ['--require', lento, path.join(lib, 'owner-decisions.js'), ...args], { cwd: casa, env, encoding: 'utf8', windowsHide: true });
    assert.deepStrictEqual([r.status, r.stdout], [2, ''], `${args[1]}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /^El freno no terminó de mirar esta firma: tardó de más en leer los procesos de la máquina, o no los pudo leer\./);
    assert.match(r.stderr, /No quiere decir que no haga falta el cuadro, y no se firmó nada\. Repetí el mismo comando, solo, cuando la máquina esté menos cargada/);
    // el consejo de siempre diría lo contrario: que no lo repita
    assert.doesNotMatch(r.stderr, /[Nn]o hace falta|no lo repitas|como siempre/);
  }
  assert.deepStrictEqual(fs.readFileSync(cortes, 'utf8').split('\n').filter(Boolean), ['ETIMEDOUT', 'ETIMEDOUT'], 'una lectura por pedido, cortada por su plazo');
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
  // la constancia guarda el cuadro del dueño: el id del click y su hora (revisión de Fable, tanda 2)
  const click = oa.leerSesion(casa, SES).find((x) => x.tipo === 'click' && x.pregunta === r.pregunta);
  const ap = require('../lib/signed-record-approval.js').aprobacionDe(resultado, 'adhoc-lane');
  assert.ok(ap, 'sin el cuadro del dueño el freno de lo firmado niega la constancia');
  assert.equal(ap.aprobacion, click.id);
  assert.equal(ap.via, 'click');
  assert.equal(ap.aprobada_en, '2026-12-15T16:00:00.000Z');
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

// --- los arreglos del modelo de firmas (docs/signature-model, D1-D4; T-1319, T-1320, T-1321) ---------------------------

const AHORA = Date.parse('2026-12-15T16:00:00.000Z');
const MUERTO = () => false;
const VIVO = () => true;
// una toma que dejó un gancho que se cortó: la marca existe y no hay aplicada ni fallida
function tomaHuerfana(casa, codigo, { ts = new Date(AHORA).toISOString(), gancho = 999999, guion = null } = {}) {
  fs.writeFileSync(path.join(od.carpeta(casa), `${codigo}.tomada`), `${JSON.stringify({ ts, herramienta: HERRAMIENTA, gancho, clickDe: SES })}\n`);
  if (guion) fs.writeFileSync(path.join(od.carpeta(casa), `${codigo}.guion-${guion}`), `${JSON.stringify({ ts, pid: guion })}\n`);
}

test('D1 (N1): una toma sin gancho vivo y sin guion arrancado vuelve a pendiente al pedirla, con aviso', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  tomaHuerfana(casa, r.codigo);
  // con el gancho vivo, se está aplicando: no se vuelve a preguntar
  const vivo = pedir(casa, { vivo: VIVO, ahora: AHORA });
  assert.equal(vivo.ok, false);
  assert.match(vivo.motivo, /se está aplicando/);
  const otra = pedir(casa, { vivo: MUERTO });
  assert.equal(otra.ok, true, otra.motivo);
  assert.match(otra.aviso, /se cortó antes de correr su guion/);
  assert.equal(od.estadoDe(casa, r.codigo), 'pendiente');
});

test('D1 (N1): el click siguiente toma de nuevo una toma sin gancho vivo y la aplica una vez', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  tomaHuerfana(casa, r.codigo);
  clickDelGancho(casa, r.pregunta);
  let corridas = 0;
  const avisos = od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, vivo: MUERTO, correr: () => { corridas += 1; return { ok: true, status: 0 }; } });
  assert.equal(corridas, 1);
  assert.match(avisos.join(' '), /aplicada/);
  assert.equal(od.estadoDe(casa, r.codigo), 'aplicada');
});

test('D1: un número de proceso vivo no sostiene una toma pasado el tope (lo reusó otro programa)', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  tomaHuerfana(casa, r.codigo, { ts: new Date(AHORA - od.TOPE_TOMA_MS - 1000).toISOString() });
  assert.equal(od.vencerToma(casa, r.codigo, { ahora: AHORA, vivo: VIVO }).vencida, true);
});

test('D1: con un guion que pasó el pase y ya no vive, queda fallida con «no sé si se aplicó», nunca pendiente', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  tomaHuerfana(casa, r.codigo, { guion: 999998 });
  // el guion todavía vivo sostiene la toma aunque el gancho haya muerto
  assert.equal(od.vencerToma(casa, r.codigo, { ahora: AHORA, vivo: (pid) => pid === 999998 }).vencida, false);
  const e = od.estado({ casa, codigo: r.codigo, vivo: MUERTO });
  assert.equal(e.estado, 'fallida');
  assert.match(e.motivo, /no sé si se aplicó/);
  assert.doesNotMatch(e.aviso, /no se aplicó/);
  // el pedido siguiente, ya avisado, la vuelve a preguntar (D4)
  assert.equal(pedir(casa).ok, true);
});

test('D1: el pedido que encuentra la toma «no sé si se aplicó» avisa y no pregunta en el mismo paso', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  tomaHuerfana(casa, r.codigo, { guion: 999998 });
  const otra = pedir(casa, { vivo: MUERTO });
  assert.equal(otra.ok, false);
  assert.match(otra.motivo, /no sé si se aplicó/);
  assert.equal(od.estadoDe(casa, r.codigo), 'fallida');
});

test('D4 (N4): una fallida se vuelve a preguntar con el mismo comando y pide un click nuevo', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  clickDelGancho(casa, r.pregunta);
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => ({ ok: false, status: 1, salida: 'otro carril abierto' }) });
  assert.equal(od.estadoDe(casa, r.codigo), 'fallida');
  const otra = pedir(casa);
  assert.equal(otra.ok, true, otra.motivo);
  assert.equal(otra.codigo, r.codigo);
  assert.equal(od.estadoDe(casa, r.codigo), 'pendiente');
  // el guion no corre sin otro click: el pase busca un click sin usar
  clickDelGancho(casa, r.pregunta);
  let pase;
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => {
    pase = od.paseDelGuion({ codigo: r.codigo, firma: 'adhoc-lane', argv: ['marker.js', ...ARGS], casa, sesion: SES, cwd: casa, pid: 4321 });
    return { ok: true, status: 0 };
  } });
  assert.equal(pase.ok, true, pase.motivo);
  assert.equal(od.estadoDe(casa, r.codigo), 'aplicada');
});

test('T-1346 (N6): el guion que sale con 0 la deja aplicada aunque su gancho muera, y D4 no la aplica otra vez', (t) => {
  const { EventEmitter } = require('events');
  const casa = casaNueva(t);
  const r = pedir(casa);
  // el gancho la tomó, el guion pasó el pase e hizo su efecto, y el gancho murió antes de marcarla aplicada
  tomaHuerfana(casa, r.codigo, { guion: 999998 });
  const guion = Object.assign(new EventEmitter(), { pid: 999998 });
  assert.equal(od.aplicadaAlSalir({ casa, codigo: r.codigo, proceso: guion }), true);
  guion.emit('exit', 0);
  assert.equal(od.estadoDe(casa, r.codigo), 'aplicada');
  // quien la mira con el gancho y el guion muertos no la vence a «no sé si se aplicó»
  const e = od.estado({ casa, codigo: r.codigo, vivo: MUERTO });
  assert.equal(e.estado, 'aplicada');
  assert.equal(e.aviso, undefined);
  // y pedirla de nuevo con el mismo comando no saca otro cuadro (antes: fallida → D4 → otro «Sí» → aplicada dos veces)
  const otra = pedir(casa, { vivo: MUERTO });
  assert.equal(otra.ok, false);
  assert.match(otra.motivo, /ya está aplicada/);
});

test('T-1346: el guion que sale distinto de 0 no marca nada, y la toma sigue el camino de siempre', (t) => {
  const { EventEmitter } = require('events');
  const casa = casaNueva(t);
  const r = pedir(casa);
  tomaHuerfana(casa, r.codigo, { guion: 999998 });
  const guion = Object.assign(new EventEmitter(), { pid: 999998 });
  od.aplicadaAlSalir({ casa, codigo: r.codigo, proceso: guion });
  guion.emit('exit', 1);
  assert.equal(od.estadoDe(casa, r.codigo), 'tomada');
  assert.equal(od.estado({ casa, codigo: r.codigo, vivo: MUERTO }).estado, 'fallida');
  // un código que no se lee no registra nada
  assert.equal(od.aplicadaAlSalir({ casa, codigo: '../x', proceso: guion }), false);
});

test('T-1346: exigir con el pase deja la decisión aplicada al salir el guion con 0', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa, { cwd: process.cwd() });
  clickDelGancho(casa, r.pregunta);
  const cuantos = process.listenerCount('exit');
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => {
    const v = ow.exigir({ firma: 'adhoc-lane', argv: [path.join(casa, 'marker.js'), ...ARGS], casa, propia: SES, anotar: () => {}, notificar: () => {},
      env: { [od.PASE]: r.codigo } });
    assert.equal(v.codigo, 0, v.motivo);
    return { ok: false, status: null, salida: 'el gancho se cortó' };
  } });
  // el guion registró su marca para la salida; la prueba la corre sin salir del proceso
  assert.equal(process.listenerCount('exit'), cuantos + 1);
  const alSalir = process.listeners('exit').pop();
  process.removeListener('exit', alSalir);
  alSalir(0);
  assert.equal(od.estadoDe(casa, r.codigo), 'aplicada');
});

test('D2 (N2): el click de la coordinadora confirmada aplica la decisión de una sesión de fondo, y el pase lee su click', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  const COORD = 'ses-coord-1';
  const { herramienta, arbol } = coordinadoraConElClick(casa, r.pregunta, COORD);
  const argv = ['marker.js', ...ARGS];
  let pase;
  let sinCoordinadora;
  const avisos = od.alClick({ casa, sesion: COORD, salida: salida(r.pregunta, oa.APRUEBA), herramienta, coordinadora: () => COORD, correr: ({ d }) => {
    assert.equal(d.sesion, SES);
    sinCoordinadora = od.paseDelGuion({ codigo: r.codigo, firma: 'adhoc-lane', argv, casa, sesion: SES, cwd: casa, coordinadora: () => null, arbol });
    pase = od.paseDelGuion({ codigo: r.codigo, firma: 'adhoc-lane', argv, casa, sesion: SES, cwd: casa, coordinadora: () => COORD, arbol });
    return { ok: true, status: 0 };
  } });
  assert.match(sinCoordinadora.motivo, /no es la coordinadora confirmada/);
  assert.equal(pase.ok, true, pase.motivo);
  assert.equal(pase.sesion, SES);
  assert.equal(pase.clickDe, COORD);
  assert.match(avisos[0], /aplicada/);
  assert.match(avisos[0], new RegExp(`Es de la sesión ${SES}`));
});

test('D2: el click de otra sesión que no es la coordinadora confirmada no aplica nada', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  const avisos = od.alClick({ casa, sesion: 'ses-cualquiera', salida: salida(r.pregunta, oa.APRUEBA), coordinadora: () => 'ses-coord-1', correr: () => assert.fail('no tenía que correr') });
  assert.match(avisos[0], /no es la coordinadora confirmada/);
  assert.equal(od.estadoDe(casa, r.codigo), 'pendiente');
});

test('D3 (N3): un «No» después del «Sí» no crea la marca ni avisa «no se aplicó nada» sobre algo aplicado', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  clickDelGancho(casa, r.pregunta);
  let enCurso;
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => {
    // el «No» llega mientras el guion corre: no lo frena
    enCurso = od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.NIEGA), vivo: VIVO, correr: () => assert.fail('no tenía que correr') });
    return { ok: true, status: 0 };
  } });
  assert.match(enCurso[0], /no la frena/);
  assert.equal(od.estadoDe(casa, r.codigo), 'aplicada');
  const despues = od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.NIEGA), correr: () => assert.fail('no tenía que correr') });
  assert.match(despues[0], /ya estaba aplicada/);
  assert.doesNotMatch(despues.join(' '), /no se aplicó nada/);
  assert.equal(fs.existsSync(path.join(od.carpeta(casa), `${r.codigo}.negada`)), false);
});

test('status: dice el estado y destraba una toma sin gancho vivo', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  assert.equal(od.estado({ casa, codigo: r.codigo }).estado, 'pendiente');
  tomaHuerfana(casa, r.codigo);
  const e = od.estado({ casa, codigo: r.codigo, vivo: MUERTO });
  assert.equal(e.estado, 'pendiente');
  assert.match(e.aviso, /hace falta otro click/);
  assert.equal(od.estado({ casa, codigo: 'abcdefabcdef' }).ok, false);
});

test('D1 (revisión de Fable): con la decisión ya aplicada o fallida no hay toma que vencer ni aviso', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa);
  tomaHuerfana(casa, r.codigo, { guion: 999998 });
  fs.writeFileSync(path.join(od.carpeta(casa), `${r.codigo}.aplicada`), '{}\n');
  assert.equal(od.vencerToma(casa, r.codigo, { ahora: AHORA, vivo: MUERTO }).vencida, false);
  assert.equal(od.estadoDe(casa, r.codigo), 'aplicada');
});


// la generalización (parte D, tanda 2): cada tipo dice su guion, su comando y lo que dice su cuadro
function conTipo(t, nombre, tipo) {
  od.TIPOS[nombre] = tipo;
  t.after(() => { delete od.TIPOS[nombre]; });
}

test('generalización: el tipo dice su guion; el chequeo lo recibe y el pase niega el comando de otro guion', (t) => {
  const casa = casaNueva(t);
  let texto = 'Lo que se aprueba, tal cual.';
  conTipo(t, 'prueba-pipeline', { guion: 'pipeline.js', comando: ['hacer', 'algo'], firma: 'prueba', firmas: new Set(['prueba']), cuerpo: () => ({ texto }) });
  const vistos = [];
  const args = ['hacer', 'algo', '--reason', 'probar'];
  assert.match(od.pedir({ casa, tipo: 'prueba-pipeline', args: ['hacer', 'otra'], cwd: casa, sesion: SES, comprobar: SIEMPRE }).motivo, /es el comando pipeline\.js hacer algo/);
  const r = od.pedir({ casa, tipo: 'prueba-pipeline', args, cwd: casa, sesion: SES, comprobar: (o) => { vistos.push(o); return { ok: true }; } });
  assert.equal(r.ok, true, r.motivo);
  assert.equal(vistos[0].guion, 'pipeline.js');
  assert.ok(r.pregunta.startsWith(texto));
  clickDelGancho(casa, r.pregunta);
  let conOtro;
  let cambiado;
  let pase;
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => {
    conOtro = od.paseDelGuion({ codigo: r.codigo, firma: 'prueba', argv: ['/x/marker.js', ...args], casa, sesion: SES, cwd: casa });
    // lo que dice el cuadro cambió después de la pregunta: el click no lo vio, y no se gasta
    texto = 'Otra cosa que la persona no vio.';
    cambiado = od.paseDelGuion({ codigo: r.codigo, firma: 'prueba', argv: ['/x/pipeline.js', ...args], casa, sesion: SES, cwd: casa });
    texto = 'Lo que se aprueba, tal cual.';
    pase = od.paseDelGuion({ codigo: r.codigo, firma: 'prueba', argv: ['/x/pipeline.js', ...args], casa, sesion: SES, cwd: casa });
    return { ok: true, status: 0 };
  } });
  assert.match(conOtro.motivo, /no es el de la decisión/);
  assert.match(cambiado.motivo, /cambió desde que se preguntó/);
  assert.equal(pase.ok, true, pase.motivo);
});

test('generalización: correrElGuion lanza el guion del tipo, y con su plazo', (t) => {
  const casa = casaNueva(t);
  conTipo(t, 'prueba-plazo', { guion: 'pipeline.js', comando: ['x'], firma: 'prueba', firmas: new Set(['prueba']), cuerpo: () => ({ texto: 'x' }), plazo: 1 });
  const r = od.correrElGuion({ casa, d: { tipo: 'prueba-plazo', sesion: SES, codigo: 'abcdefabcdef', cwd: casa, args: ['--help'] } });
  assert.equal(r.ok, false);
  assert.match(String(r.status), /por tiempo \(0\.001 s\)/);
});

test('cuerpoDeLaVentana: dice lo mismo que la ventana de su firma, sin el sello de la ventana', (t) => {
  const casa = casaNueva(t);
  const tipo = { guion: 'marker.js', comando: ['waive-critical'], firma: 'critical-waiver' };
  const args = ['waive-critical', '--rule', 'SEC-1', '--reason', 'falso positivo del lector'];
  const c = od.cuerpoDeLaVentana(args, { cwd: casa, sesion: SES, casa }, tipo);
  assert.ok(c.texto, c.problema);
  const v = ow.cuadroPara({ firma: 'critical-waiver', comando: 'x', palabras: [path.join('/x', 'marker.js'), ...args], destino: SES, cwd: casa, casa, sesion: SES });
  assert.equal(c.texto, v.texto.replace(/\s+/g, ' ').trim());
  assert.ok(!c.texto.includes('código'), c.texto);
  assert.match(c.texto, /falso positivo del lector/);
  assert.match(od.cuerpoDeLaVentana(args, { cwd: casa, sesion: SES, casa }, { ...tipo, firma: 'no-es-una-firma' }).problema, /no es una firma/);
});

test('revisión de Fable: lo recortado de la pregunta cuenta; otra fuente con el mismo texto no firma, y el detalle se ve', (t) => {
  const casa = casaNueva(t);
  let fuente = 'aaaa1111';
  conTipo(t, 'prueba-fuente', { guion: 'marker.js', comando: ['hacer'], firma: 'prueba', firmas: new Set(['prueba']),
    cuerpo: () => ({ texto: 'Eximir 4 criterios, y 2 más en el detalle.', fuente, detalle: ['AC 3: lo cubre la prueba X'] }) });
  const args = ['hacer', '--acs', '1,2,3,4'];
  const r = od.pedir({ casa, tipo: 'prueba-fuente', args, cwd: casa, sesion: SES, comprobar: SIEMPRE });
  assert.equal(r.ok, true, r.motivo);
  assert.equal(r.cuadro.questions[0].options[0].preview, 'AC 3: lo cubre la prueba X');
  assert.equal(r.cuadro.questions[0].options[1].preview, undefined);
  // la misma pregunta con otra fuente es otra decisión
  fuente = 'bbbb2222';
  assert.notEqual(od.pedir({ casa, tipo: 'prueba-fuente', args, cwd: casa, sesion: SES, comprobar: SIEMPRE }).codigo, r.codigo);
  fuente = 'aaaa1111';
  clickDelGancho(casa, r.pregunta);
  let cambiada;
  let pase;
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => {
    fuente = 'cccc3333';
    cambiada = od.paseDelGuion({ codigo: r.codigo, firma: 'prueba', argv: ['/x/marker.js', ...args], casa, sesion: SES, cwd: casa });
    fuente = 'aaaa1111';
    pase = od.paseDelGuion({ codigo: r.codigo, firma: 'prueba', argv: ['/x/marker.js', ...args], casa, sesion: SES, cwd: casa });
    return { ok: true, status: 0 };
  } });
  assert.match(cambiada.motivo, /cambió desde que se preguntó/);
  assert.equal(pase.ok, true, pase.motivo);
});

test('cuerpoDeLaVentana: trae la huella de la ventana y su detalle', (t) => {
  const casa = casaNueva(t);
  const tipo = { guion: 'marker.js', comando: ['waive-critical'], firma: 'critical-waiver' };
  const args = ['waive-critical', '--rule', 'SEC-1', '--reason', 'falso positivo del lector'];
  const c = od.cuerpoDeLaVentana(args, { cwd: casa, sesion: SES, casa }, tipo);
  const v = ow.cuadroPara({ firma: 'critical-waiver', comando: 'x', palabras: [path.join('/x', 'marker.js'), ...args], destino: SES, cwd: casa, casa, sesion: SES });
  assert.ok(v.sello.endsWith(`código ${c.fuente}`), `${v.sello} / ${c.fuente}`);
  assert.ok(Array.isArray(c.detalle));
  const otra = od.cuerpoDeLaVentana([...args.slice(0, 4), '--reason', 'otro motivo'], { cwd: casa, sesion: SES, casa }, tipo);
  assert.notEqual(otra.fuente, c.fuente);
});

// tanda 2: las exenciones pasan a decisiones con código
const MARKER_JS = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'marker.js');
const CRITICO = ['waive-critical', '--rule', 'SEC-1', '--reason', 'falso positivo del lector'];

test('tanda 2: cada exención es una decisión de marker.js con su comando, su firma y la pregunta de la ventana', (t) => {
  const casa = casaNueva(t);
  for (const [tipo, comando, firma] of [['compare-waiver', 'compare-waiver', 'compare-waiver'], ['manual-test', 'mark-tested', 'manual-test'],
    ['runtime-waiver', 'runtime-waiver', 'runtime-waiver'], ['critical-waiver', 'waive-critical', 'critical-waiver']]) {
    const tp = od.TIPOS[tipo];
    assert.equal(tp.guion, 'marker.js', tipo);
    assert.deepEqual(tp.comando, [comando], tipo);
    assert.ok(tp.firmas.has(firma) && tp.firmas.size === 1, tipo);
    assert.equal(tp.cuerpo, od.cuerpoDeLaVentana, tipo);
    assert.match(od.pedir({ casa, tipo, args: ['adhoc', 'set', pedido()], cwd: casa, sesion: SES, comprobar: SIEMPRE }).motivo, new RegExp(`es el comando marker\\.js ${comando}`));
  }
  assert.equal(od.TIPOS['runtime-waiver'].plazo, 50 * 1000);
  const r = od.pedir({ casa, tipo: 'critical-waiver', args: CRITICO, cwd: casa, sesion: SES, comprobar: SIEMPRE });
  assert.equal(r.ok, true, r.motivo);
  const v = ow.cuadroPara({ firma: 'critical-waiver', comando: 'x', palabras: [MARKER_JS, ...CRITICO], destino: SES, cwd: casa, casa, sesion: SES });
  assert.equal(r.pregunta, `${v.texto.replace(/\s+/g, ' ').trim()} (decisión ${r.codigo} · sesión ${SES})`);
  const m = od.pedir({ casa, tipo: 'manual-test', args: ['mark-tested', '--acs', '1,2'], cwd: casa, sesion: SES, comprobar: SIEMPRE });
  assert.equal(m.ok, true, m.motivo);
  assert.match(m.pregunta, /probado a mano/);
});

test('tanda 2: exigir firma la exención de un crítico con el pase, y el pase de otra firma no vale', (t) => {
  const casa = casaNueva(t);
  const r = od.pedir({ casa, tipo: 'critical-waiver', args: CRITICO, cwd: process.cwd(), sesion: SES, comprobar: SIEMPRE });
  assert.equal(r.ok, true, r.motivo);
  clickDelGancho(casa, r.pregunta);
  const argv = [MARKER_JS, ...CRITICO];
  let otra;
  let resultado;
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => {
    otra = od.paseDelGuion({ codigo: r.codigo, firma: 'manual-test', argv, casa, sesion: SES, cwd: process.cwd() });
    resultado = ow.exigir({ firma: 'critical-waiver', argv, casa, propia: SES, env: { [od.PASE]: r.codigo }, anotar: () => {}, avisar: () => {} });
    return { ok: true, status: 0 };
  } });
  assert.match(otra.motivo, /es de critical-waiver, no de manual-test/);
  assert.equal(resultado.codigo, 0, resultado.motivo);
  assert.equal(resultado.via, 'click');
  assert.equal(resultado.registro.decision, r.codigo);
});

/** Una historia de ensayo en un repo git, con tres criterios que no se prueban en vivo (1, 3 y 4). */
function historiaConTres(t) {
  const { spawnSync } = require('child_process');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'od-tres-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  fs.mkdirSync(path.join(repo, 'h'), { recursive: true });
  assert.strictEqual(spawnSync('git', ['init', '-q', repo]).status, 0);
  const story = path.join(repo, 'h', 'tres.md');
  const escribir = (texto1) => fs.writeFileSync(story, ['---', 'story: "9.94"', 'status: in-progress', 'runtime_not_verifiable:',
    ...[1, 3, 4].flatMap((n) => [`  - ac: ${n}`, '    reason: "el servicio externo no tiene ambiente de prueba"', `    covered_by: T${n}`]), '---', '', '# Story 9.94', '',
    '## Acceptance Criteria', '', `1. **Given** un pedido **Then** ${texto1}.`, '2. **Given** otro **Then** se ve.', '3. **Given** un tercero **Then** queda afuera.',
    '4. **Given** un cuarto **Then** queda afuera también.', '', '### Tests', '', '| # | Test | AC | Nivel | Escenario | Resultado esperado |', '|---|---|---|---|---|---|',
    '| T1 | `Uno` | 1 | unit | x | y |', '| T3 | `Tres` | 3 | unit | x | y |', '| T4 | `Cuatro` | 4 | unit | x | y |', ''].join('\n'));
  escribir('el aviso queda en el servicio externo');
  fs.mkdirSync(path.join(repo, '.advisors'));
  fs.writeFileSync(path.join(repo, '.advisors', 'tests-result.json'), JSON.stringify({ ts: '2026-12-15T12:00:00.000Z', story_id: '9.94', suite_green: true }));
  return { repo, story, escribir };
}

test('tanda 2: un criterio que cambia después de la pregunta no se exime con ese click', (t) => {
  const casa = casaNueva(t);
  const { repo, story, escribir } = historiaConTres(t);
  const args = ['runtime-waiver', story, '--acs', '1,3,4'];
  const r = od.pedir({ casa, tipo: 'runtime-waiver', args, cwd: repo, sesion: SES, comprobar: SIEMPRE });
  assert.equal(r.ok, true, r.motivo);
  clickDelGancho(casa, r.pregunta);
  let cambiado;
  let pase;
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => {
    escribir('el aviso se borra sin que nadie lo vea');
    cambiado = od.paseDelGuion({ codigo: r.codigo, firma: 'runtime-waiver', argv: [MARKER_JS, ...args], casa, sesion: SES, cwd: repo });
    escribir('el aviso queda en el servicio externo');
    pase = od.paseDelGuion({ codigo: r.codigo, firma: 'runtime-waiver', argv: [MARKER_JS, ...args], casa, sesion: SES, cwd: repo });
    return { ok: true, status: 0 };
  } });
  assert.match(cambiado.motivo, /cambió desde que se preguntó/);
  assert.equal(pase.ok, true, pase.motivo);
});

test('tanda 2: la exención de criterios con el pase firma por la decisión aunque el gancho tenga terminal', (t) => {
  const { spawnSync } = require('child_process');
  const casa = casaNueva(t);
  const { repo, story } = historiaConTres(t);
  // un solo criterio, el que no se prueba en vivo: la firma no se frena antes por otro sin correr
  fs.writeFileSync(story, ['---', 'story: "9.94"', 'status: in-progress', 'runtime_not_verifiable:', '  - ac: 1', '    reason: "el servicio externo no tiene ambiente de prueba"',
    '    covered_by: T1', '---', '', '# Story 9.94', '', '## Acceptance Criteria', '', '1. **Given** un pedido **Then** el aviso queda en el servicio externo.', '',
    '### Tests', '', '| # | Test | AC | Nivel | Escenario | Resultado esperado |', '|---|---|---|---|---|---|', '| T1 | `Uno` | 1 | unit | x | y |', ''].join('\n'));
  // la terminal fingida: el guion la vería disponible, como en un gancho con terminal
  const conTerminal = path.join(casa, 'con-terminal.js');
  fs.writeFileSync(conTerminal, `require(${JSON.stringify(path.join(path.dirname(MARKER_JS), 'lib', 'runtime-waiver.js'))}).hasTty = () => true;\n`);
  // casa-de-prueba: la casa temporal de la decisión (casaNueva, mkdtemp), la misma con que el gancho lanza el guion
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, CLAUDE_CODE_SESSION_ID: SES, [od.PASE]: 'abcdefabcdef' };
  for (const k of ['CI', 'TF_BUILD', 'GITHUB_ACTIONS', ow.PRECHEQUEO]) delete env[k];
  const r = spawnSync(process.execPath, ['-r', conTerminal, MARKER_JS, 'runtime-waiver', story, '--acs', '1'], { cwd: repo, env, encoding: 'utf8', timeout: 30000, input: '', windowsHide: true });
  const dijo = `${r.stdout}\n${r.stderr}`;
  assert.equal(r.error, undefined, 'no tenía que quedarse esperando la terminal');
  assert.notEqual(r.status, 0);
  // llegó a la firma por la decisión: el pase inventado se niega ahí, no en la pregunta de la terminal
  assert.match(dijo, /no hay una decisión abcdefabcdef pedida/);
});

// los salteos del pipeline (parte D, tanda 3): el cuadro dice lo de la ventana, y el click firma con la biblioteca de siempre
const SALTEOS = [
  { tipo: 'adversarial-skip', args: ['sign-adversarial-skip', '--story', '9.9', '--reason', 'cambio de un renglón de texto'], texto: /pase adversarial/ },
  { tipo: 'atdd-skip', args: ['sign-atdd-skip', '--story', '9.9', '--reason', 'sólo cambia la documentación'], texto: /pruebas primero/ },
  { tipo: 'review-skip', args: ['review-answer', '--kind', 'code', '--choice', 'skip', '--reason', 'ya lo revisó Fable'], texto: /«skip»/ },
];

test('salteos: cada uno pregunta lo que pregunta la ventana de su firma, con su motivo y lo que pasa si sale mal', (t) => {
  const casa = casaNueva(t);
  for (const s of SALTEOS) {
    const r = od.pedir({ casa, tipo: s.tipo, args: s.args, cwd: casa, sesion: SES, comprobar: SIEMPRE });
    assert.equal(r.ok, true, `${s.tipo}: ${r.motivo}`);
    const v = ow.cuadroPara({ firma: od.TIPOS[s.tipo].firma, comando: 'x', palabras: [path.join('/x', 'marker.js'), ...s.args], destino: SES, cwd: casa, casa, sesion: SES });
    assert.ok(r.pregunta.startsWith(v.texto.replace(/\s+/g, ' ').trim()), `${s.tipo}: ${r.pregunta}`);
    assert.match(r.pregunta, s.texto);
    assert.match(r.pregunta, new RegExp(s.args[s.args.length - 1]));
    assert.match(r.pregunta, /Si sale mal/);
  }
});

test('salteos: el chequeo previo es el de su firma, y el pase de uno no firma otro salteo', (t) => {
  const casa = casaNueva(t);
  const vistos = [];
  const r = od.pedir({ casa, tipo: 'atdd-skip', args: SALTEOS[1].args, cwd: casa, sesion: SES, comprobar: (o) => { vistos.push(o); return { ok: true }; } });
  assert.equal(r.ok, true, r.motivo);
  assert.deepEqual([vistos[0].firma, vistos[0].guion], ['atdd-skip', 'marker.js']);
  clickDelGancho(casa, r.pregunta);
  let otra;
  let pase;
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => {
    otra = od.paseDelGuion({ codigo: r.codigo, firma: 'adversarial-skip', argv: ['/x/marker.js', ...SALTEOS[1].args], casa, sesion: SES, cwd: casa });
    pase = od.paseDelGuion({ codigo: r.codigo, firma: 'atdd-skip', argv: ['/x/marker.js', ...SALTEOS[1].args], casa, sesion: SES, cwd: casa });
    return { ok: true, status: 0 };
  } });
  assert.match(otra.motivo, /es de atdd-skip, no de adversarial-skip/);
  assert.equal(pase.ok, true, pase.motivo);
});

test('review-skip: sólo «skip» al pase del código, sin --by-profile; otra respuesta no es esta decisión', (t) => {
  const casa = casaNueva(t);
  const pedirCon = (args) => od.pedir({ casa, tipo: 'review-skip', args, cwd: casa, sesion: SES, comprobar: () => assert.fail('no tenía que comprobar') });
  for (const args of [
    ['review-answer', '--kind', 'plan', '--choice', 'skip'],
    ['review-answer', '--kind', 'code', '--choice', 'review'],
    ['review-answer', '--kind', 'code', '--choice', 'skip', '--by-profile'],
    ['review-answer', '--kind=code', '--choice=wait'],
    // la forma con «=» el guion no la lee (opcionesDe): no se pregunta lo que el guion niega
    ['review-answer', '--kind=code', '--choice=skip'],
    ['review-answer', '--kind', 'code', '--choice=skip'],
  ]) assert.match(pedirCon(args).motivo, /review-answer --kind code --choice skip, sin --by-profile/, args.join(' '));
});

test('salteos (D2): el click de la coordinadora confirmada aplica el salteo de una sesión de fondo, sin --for-session', (t) => {
  const casa = casaNueva(t);
  const COORD = 'ses-coord-1';
  const r = od.pedir({ casa, tipo: 'adversarial-skip', args: SALTEOS[0].args, cwd: casa, sesion: SES, comprobar: SIEMPRE });
  assert.equal(r.ok, true, r.motivo);
  const { herramienta, arbol } = coordinadoraConElClick(casa, r.pregunta, COORD);
  let pase;
  const avisos = od.alClick({ casa, sesion: COORD, salida: salida(r.pregunta, oa.APRUEBA), herramienta, coordinadora: () => COORD, correr: ({ d }) => {
    assert.equal(d.sesion, SES);
    pase = od.paseDelGuion({ codigo: r.codigo, firma: 'adversarial-skip', argv: ['/x/marker.js', ...SALTEOS[0].args], casa, sesion: SES, cwd: casa, coordinadora: () => COORD, arbol });
    return { ok: true, status: 0 };
  } });
  assert.equal(pase.ok, true, pase.motivo);
  assert.equal(pase.clickDe, COORD);
  assert.match(avisos[0], new RegExp(`Es de la sesión ${SES}`));
});

test('salteos con su biblioteca: el click firma la constancia del pase y la de «pruebas primero», por click', (t) => {
  const casa = casaNueva(t);
  const SKILL = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
  const casos = [
    { s: SALTEOS[0], lib: require(path.join(SKILL, 'adversarial-skip.js')), firmar: (lib, o) => lib.firmarSalteo(o) },
    { s: SALTEOS[1], lib: require(path.join(SKILL, 'atdd-skip.js')), firmar: (lib, o) => lib.firmar(o) },
  ];
  for (const { s, lib, firmar } of casos) {
    const carpeta = fs.mkdtempSync(path.join(casa, `${s.tipo}-`));
    lib.muestra({ story: '9.9', carpeta, ejecucion: '2026-12-16T03:00:00.000Z', camino: 'prueba', casa });
    const r = od.pedir({ casa, tipo: s.tipo, args: s.args, cwd: process.cwd(), sesion: SES, comprobar: SIEMPRE });
    assert.equal(r.ok, true, r.motivo);
    clickDelGancho(casa, r.pregunta);
    let f;
    od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => {
      f = firmar(lib, { story: '9.9', motivo: s.args[4], argv: [path.join('/x', 'marker.js'), ...s.args], sesion: SES, casa,
        exigir: (o) => ow.exigir({ ...o, env: { [od.PASE]: r.codigo }, notificar: () => {} }), aprobar: () => {} });
      return { ok: f.codigo === 0, status: f.codigo };
    } });
    assert.equal(f.codigo, 0, `${s.tipo}: ${f.motivo}`);
    assert.equal(f.linea.via, 'click');
    assert.equal(od.estadoDe(casa, r.codigo), 'aplicada');
    assert.ok(fs.existsSync(path.join(carpeta, lib.FILE)), `${s.tipo}: quedó la constancia`);
  }
});

// la tanda 4 (parte D): aprobar el plan y la vuelta extra de revisores, con lo que dice su ventana
test('tanda 4: el plan y la vuelta extra son decisiones de su guion, con la pregunta de su ventana', (t) => {
  const casa = casaNueva(t);
  const plan = od.TIPOS['plan-approval'];
  const vuelta = od.TIPOS['extra-round'];
  assert.deepStrictEqual([plan.guion, plan.comando, [...plan.firmas]], ['marker.js', ['complete-step', 'approve-plan'], ['plan-approval']]);
  assert.deepStrictEqual([vuelta.guion, vuelta.comando, [...vuelta.firmas]], ['pipeline.js', ['smart-reloop'], ['extra-round']]);
  // el gancho tiene su tope de 60 s: el plazo del guion queda debajo
  assert.ok(plan.plazo < 60000 && vuelta.plazo < 60000);
  const argsPlan = ['complete-step', 'approve-plan', '--approved', 'dale, aprobado'];
  const argsVuelta = ['smart-reloop', '--story', 's.md', '--iter', '4', '--files', 'a.js', '--extra-round'];
  // sin --extra-round no hay vuelta extra que aprobar; otro paso no es el plan
  assert.match(od.pedir({ casa, tipo: 'extra-round', args: argsVuelta.slice(0, -1), cwd: casa, sesion: SES, comprobar: SIEMPRE }).motivo, /con --extra-round/);
  assert.match(od.pedir({ casa, tipo: 'plan-approval', args: ['complete-step', 'prepare-commit'], cwd: casa, sesion: SES, comprobar: SIEMPRE }).motivo, /marker\.js complete-step approve-plan/);
  for (const [tipo, args, firma] of [['plan-approval', argsPlan, 'plan-approval'], ['extra-round', argsVuelta, 'extra-round']]) {
    const t1 = od.TIPOS[tipo];
    const v = ow.cuadroPara({ firma, comando: 'x', palabras: [path.join('/x', t1.guion), ...args], destino: SES, cwd: casa, casa, sesion: SES });
    const r = od.pedir({ casa, tipo, args, cwd: casa, sesion: SES, comprobar: SIEMPRE });
    assert.equal(r.ok, true, r.motivo);
    assert.ok(r.pregunta.startsWith(v.texto.replace(/\s+/g, ' ').trim()), `${tipo}: ${r.pregunta}`);
    clickDelGancho(casa, r.pregunta);
    let ajena;
    let pase;
    od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => {
      // el pase de una no firma la otra
      ajena = od.paseDelGuion({ codigo: r.codigo, firma: firma === 'plan-approval' ? 'extra-round' : 'plan-approval', argv: [`/x/${t1.guion}`, ...args], casa, sesion: SES, cwd: casa });
      pase = od.paseDelGuion({ codigo: r.codigo, firma, argv: [`/x/${t1.guion}`, ...args], casa, sesion: SES, cwd: casa });
      return { ok: true, status: 0 };
    } });
    assert.match(ajena.motivo, new RegExp(`es de ${tipo}`));
    assert.equal(pase.ok, true, `${tipo}: ${pase.motivo}`);
  }
});

// tanda 5: las firmas sobre un archivo (marker.js sign-file) pasan por la decisión con código
const { FIRMAS_DE_ARCHIVO } = require('../lib/signatures.js');

test('tanda 5: cada firma sobre un archivo tiene su tipo, con el comando sign-file y su firma', () => {
  // con aflojar-el-repo, la llave del dev (decisión 341)
  assert.equal(FIRMAS_DE_ARCHIVO.length, 7);
  for (const f of FIRMAS_DE_ARCHIVO) {
    const t = od.TIPOS[`sign-file:${f}`];
    assert.ok(t, `falta el tipo de ${f}`);
    assert.equal(t.guion, 'marker.js');
    assert.deepEqual(t.comando, ['sign-file', f]);
    assert.equal(t.firma, `escape:${f}`);
    assert.deepEqual([...t.firmas], [`escape:${f}`]);
  }
});

test('tanda 5: el cuadro de sign-file nombra el archivo como la ventana, y otra firma u otro comando no entran', (t) => {
  const casa = casaNueva(t);
  const archivo = path.join(casa, 'story-9-9.md');
  const args = ['sign-file', 'story-skill-bypass', archivo];
  const r = od.pedir({ casa, tipo: 'sign-file:story-skill-bypass', args, cwd: casa, sesion: SES, comprobar: SIEMPRE });
  assert.equal(r.ok, true, r.motivo);
  assert.match(r.pregunta, /story-9-9\.md/);
  const v = ow.cuadroPara({ firma: 'escape:story-skill-bypass', comando: 'x', palabras: [path.join('/x', 'marker.js'), ...args], destino: SES, cwd: casa, casa, sesion: SES });
  assert.ok(r.pregunta.startsWith(v.texto.replace(/\s+/g, ' ').trim()), `${r.pregunta} / ${v.texto}`);
  assert.match(r.cuadro.questions[0].options[0].preview || '', /story-9-9\.md/);
  assert.match(od.pedir({ casa, tipo: 'sign-file:story-skill-bypass', args: ['sign-file', 'advisors_exempt', archivo], cwd: casa, sesion: SES, comprobar: SIEMPRE }).motivo, /es el comando marker\.js sign-file story-skill-bypass/);
  assert.equal(od.pedir({ casa, tipo: 'sign-file:story-skill-bypass', args: [...args, '--terminal'], cwd: casa, sesion: SES, comprobar: SIEMPRE }).ok, false);
});

test('tanda 5: con el click, exigir firma sign-file por click y la constancia es la de siempre, que consume la escritura', (t) => {
  const casa = casaNueva(t);
  const archivo = path.join(casa, 'story-9-9.md');
  const args = ['sign-file', 'advisors_exempt', archivo];
  const r = od.pedir({ casa, tipo: 'sign-file:advisors_exempt', args, cwd: process.cwd(), sesion: SES, comprobar: SIEMPRE });
  assert.equal(r.ok, true, r.motivo);
  clickDelGancho(casa, r.pregunta);
  const argv = [path.join(casa, 'marker.js'), ...args];
  let resultado;
  let otraFirma;
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => {
    // el pase de una firma sobre un archivo no vale para otra firma sobre el mismo archivo
    otraFirma = od.paseDelGuion({ codigo: r.codigo, firma: 'escape:cambiar-el-estado', argv, casa, sesion: SES, cwd: process.cwd() });
    resultado = ow.exigir({ firma: 'escape:advisors_exempt', argv, casa, propia: SES, env: { [od.PASE]: r.codigo }, anotar: () => {}, avisar: () => {} });
    // lo mismo que hace cmdSignFile: la constancia con el cuadro del dueño (aprobacionDelCuadro)
    if (resultado.codigo === 0) ow.firmarArchivo({ firma: 'advisors_exempt', via: resultado.via, sesion: resultado.sesion, archivo, casa, aprobacion: require('../lib/signed-record-approval.js').aprobacionDe(resultado, 'advisors_exempt') });
    return { ok: resultado.codigo === 0, status: resultado.codigo };
  } });
  assert.match(otraFirma.motivo, /es de sign-file:advisors_exempt, no de escape:cambiar-el-estado/);
  assert.equal(resultado.codigo, 0, resultado.motivo);
  assert.equal(resultado.via, 'click');
  assert.equal(od.estadoDe(casa, r.codigo), 'aplicada');
  const c = ow.consumirArchivo({ firma: 'advisors_exempt', sesion: SES, archivo, casa });
  assert.equal(c.ok, true, c.motivo);
  // la forma de siempre: ningún campo nuevo que el freno de escrituras no conozca
  for (const k of Object.keys(c.constancia)) assert.ok(['archivo', 'destino', 'firma', 'sesion', 'ts', 'via', 'aprobacion'].includes(k), k);
  assert.equal(c.constancia.via, 'click');
  // la exención del frontmatter se anota con el cuadro del dueño: sin él, el freno de lo firmado la niega
  const click = oa.leerSesion(casa, SES).find((x) => x.tipo === 'click' && x.pregunta === r.pregunta);
  assert.equal(c.constancia.aprobacion && c.constancia.aprobacion.aprobacion, click.id);
  assert.equal(ow.consumirArchivo({ firma: 'advisors_exempt', sesion: SES, archivo, casa }).ok, false);
});

test('un tipo con su guion fuera del pipeline: corre el de su `ruta` y pregunta con su propio `chequeo`', (t) => {
  const casa = casaNueva(t);
  const guion = path.join(casa, 'otro-guion.js');
  fs.writeFileSync(guion, "process.stdout.write('corrió ' + process.argv.slice(2).join(' ') + ' con ' + process.env.TYCON_OWNER_DECISION);\n");
  let chequeos = 0;
  od.TIPOS['prueba-ruta'] = { guion: 'otro-guion.js', ruta: guion, comando: ['hacer'], firma: 'prueba', firmas: new Set(['prueba']),
    cuerpo: () => ({ texto: '¿Hago lo de otra carpeta?' }), chequeo: () => { chequeos += 1; return { ok: true }; } };
  t.after(() => { delete od.TIPOS['prueba-ruta']; });
  const r = od.pedir({ casa, tipo: 'prueba-ruta', args: ['hacer', 'esto'], cwd: casa, sesion: SES });
  assert.equal(r.ok, true, r.motivo);
  assert.equal(chequeos, 1);
  // el chequeo que pasa quien pide (las pruebas) sigue mandando sobre el del tipo
  const niega = od.pedir({ casa, tipo: 'prueba-ruta', args: ['hacer', 'otra'], cwd: casa, sesion: SES, comprobar: () => ({ niega: 'no' }) });
  assert.equal(niega.ok, false);
  assert.equal(chequeos, 1);
  const c = od.correrElGuion({ casa, d: od.leer(casa, r.codigo).d });
  assert.equal(c.ok, true, c.salida);
  assert.match(c.salida, new RegExp(`corrió hacer esto con ${r.codigo}`));
});

// la llave del dueño (T-1275): el cuadro dice hasta cuándo y en qué repos, y el click firma owner-key, no otra firma
test('owner-key: la llave se pide desde el cuadro con lo que dice su guion, y el click firma la llave', (t) => {
  const casa = casaNueva(t);
  const llave = require('../../skills/tycon-pipeline/scripts/owner-key.js');
  const tp = od.TIPOS['owner-key'];
  assert.deepStrictEqual([tp.guion, tp.comando, [...tp.firmas]], ['owner-key.js', ['on'], ['owner-key']]);
  // stable-data: la llave vale hasta 7 días desde el reloj real (cuerpoDelCuadro no recibe la fecha); dos días adelante cae adentro
  const hasta = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const args = ['on', '--until', hasta, '--repos', 'tycon-harness', '--reason', 'la cola trabada'];
  // una llave vencida no se pregunta
  assert.match(od.pedir({ casa, tipo: 'owner-key', args: ['on', '--until', '2020-01-01', '--repos', 'tycon-harness'], cwd: casa, sesion: SES, comprobar: SIEMPRE }).motivo, /llave/);
  const r = od.pedir({ casa, tipo: 'owner-key', args, cwd: casa, sesion: SES, comprobar: SIEMPRE });
  assert.equal(r.ok, true, r.motivo);
  assert.ok(r.pregunta.startsWith(llave.cuerpoDelCuadro(args).texto), r.pregunta);
  clickDelGancho(casa, r.pregunta);
  const argv = [path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'owner-key.js'), ...args];
  let otra;
  let pase;
  od.alClick({ casa, sesion: SES, salida: salida(r.pregunta, oa.APRUEBA), herramienta: HERRAMIENTA, correr: () => {
    otra = od.paseDelGuion({ codigo: r.codigo, firma: 'emergency', argv, casa, sesion: SES, cwd: casa });
    pase = od.paseDelGuion({ codigo: r.codigo, firma: 'owner-key', argv, casa, sesion: SES, cwd: casa });
    return { ok: true, status: 0 };
  } });
  assert.match(otra.motivo, /es de owner-key, no de emergency/);
  assert.equal(pase.ok, true, pase.motivo);
});

test('T-1345 (N5): owner-next vence la toma sin gancho de una sesión cerrada y le avisa a la persona una vez', (t) => {
  const C = require('../tools/coordination.js');
  const casa = casaNueva(t);
  const cerrada = (sid) => (sid === SES ? false : true);
  // «Sí» al cuadro, el gancho murió antes de correr el guion, y la sesión se cerró: nadie más la mira
  const r = pedir(casa);
  tomaHuerfana(casa, r.codigo);
  let avisos = C.closedSessionDecisions({ home: casa, vive: cerrada, ahora: AHORA });
  assert.equal(avisos.length, 1);
  assert.match(avisos[0], new RegExp(`decisión ${r.codigo} de la sesión ${SES}, que se cerró`));
  assert.match(avisos[0], /su «Sí» no aplicó nada/);
  assert.equal(od.estadoDe(casa, r.codigo), 'pendiente');
  assert.deepEqual(C.closedSessionDecisions({ home: casa, vive: cerrada, ahora: AHORA }), [], 'se dice una vez');
  // con un guion que arrancó y murió: no se sabe si aplicó
  const casa2 = casaNueva(t);
  const r2 = pedir(casa2);
  tomaHuerfana(casa2, r2.codigo, { guion: 999998 });
  avisos = C.closedSessionDecisions({ home: casa2, vive: cerrada, ahora: AHORA });
  assert.match(avisos[0], /no se sabe si su «Sí» la aplicó/);
  assert.equal(od.estadoDe(casa2, r2.codigo), 'fallida');
  // la toma de una sesión viva, o de una que no se sabe si vive, no se toca: la mira su sesión
  const casa3 = casaNueva(t);
  const r3 = pedir(casa3);
  tomaHuerfana(casa3, r3.codigo);
  assert.deepEqual(C.closedSessionDecisions({ home: casa3, vive: () => true, ahora: AHORA }), []);
  assert.deepEqual(C.closedSessionDecisions({ home: casa3, vive: () => null, ahora: AHORA }), []);
  assert.equal(od.estadoDe(casa3, r3.codigo), 'tomada');
  // y el texto de owner-next lo dice como aviso
  const texto = C.ownerNextText({ tipo: 'nada', texto: 'No queda nada para preguntar.', problemas: [], faltaRepetir: [], huerfanos: [], decisionesCerradas: avisos }, 'ses-coord');
  assert.match(texto, /Aviso: La decisión .* que se cerró, quedó sin terminar/);
  // una toma que no se lee se dice como problema, no se saltea callada
  const casa4 = casaNueva(t);
  fs.mkdirSync(od.carpeta(casa4), { recursive: true });
  fs.writeFileSync(path.join(od.carpeta(casa4), 'abcdef012345.tomada'), '{}\n');
  const problemas = [];
  assert.deepEqual(C.closedSessionDecisions({ home: casa4, vive: cerrada, ahora: AHORA, problemas }), []);
  assert.match(problemas.join(' '), /una decisión tomada no se lee/);
});
