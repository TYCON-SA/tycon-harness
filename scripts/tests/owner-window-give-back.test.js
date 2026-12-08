#!/usr/bin/env node
'use strict';
// owner-window-give-back.test.js — el click del dueño vuelve a valer, una sola vez, si no firmó nada. Dos caminos:
//   · el comando salió 126 o 127 (sin permiso, no encontrado) con su pedido de la ventana sin usar: vuelve enseguida;
//   · el pedido que el freno dejó con el click vence sin que el guion lo use (otro freno negó el comando, y ahí la
//     herramienta no manda ningún evento de fin; o el guion corrió y no firmó): vuelve cuando lo vence el comando
//     siguiente de la conversación principal.
// Un comando de un agente de fondo no vence el pedido de un click: llega con la sesión de la pestaña, y el guion de la
// firma todavía no lo usó. Los pedidos sin el «sí» de la persona vencen con cualquier comando.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ow = require('../lib/owner-window.js');
const oa = require('../lib/owner-approvals.js');

const SESION = 'ses-a';
const TOOL = 'toolu_firma_1';
const APROBACION = 'a'.repeat(64);
const HERRAMIENTA = { pid: 4242, inicio: 'Thu Nov 27 10:00:00 2026' };

/** Una casa de prueba con un pedido de la ventana que gastó una aprobación, como lo deja el freno antes de correr. */
function armar({ consumido = false, otraHerramienta = false, sinAprobacion = false, aprobacion = APROBACION, tool = TOOL, casa: casaDada } = {}) {
  const casa = casaDada || fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ow-giveback-')));
  const dirVentana = ow.carpeta(casa);
  fs.mkdirSync(dirVentana, { recursive: true });
  const reg = { firma: 'escape:controles', sesion: SESION, destino: SESION, tool_use_id: otraHerramienta ? 'toolu_otro' : tool, herramienta: HERRAMIENTA,
    comando: 'run-base-controls.sh approve --expect abc', ts: '2026-11-27T10:00:00.000Z', ...(sinAprobacion ? {} : { via: 'click', aprobacion }) };
  const nombre = `escape_controles${tool === TOOL ? '' : `-${tool}`}--${SESION}--${SESION}.json`;
  fs.writeFileSync(path.join(dirVentana, consumido ? `${nombre}.consumido-1` : nombre), JSON.stringify(reg));
  const usadas = path.join(oa.carpeta(casa), 'usadas');
  fs.mkdirSync(usadas, { recursive: true });
  fs.writeFileSync(path.join(usadas, APROBACION), '{}\n');
  return { casa, usada: () => fs.existsSync(path.join(usadas, APROBACION)), gastar: () => fs.writeFileSync(path.join(usadas, APROBACION), '{}\n'), pedidos: () => fs.readdirSync(dirVentana) };
}
const falla = (error, o = {}) => ({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', session_id: SESION, tool_use_id: TOOL, error, ...o });

test('OwnerWindowGiveBack_NotFound_ReturnsTheClickOnce — sale 127 y el pedido sigue sin consumir: el click vuelve, una vez', () => {
  // 🔴 rojo si: el click queda gastado aunque el comando no corrió (el caso del #1747), o vuelve dos veces
  const t = armar();
  const r = ow.devolverSiNoCorrio(falla('Exit code 127\nbash: /x/run-base-controls.sh: No such file or directory'), { casa: t.casa });
  assert.ok(r && r.devuelta === APROBACION, JSON.stringify(r));
  assert.strictEqual(t.usada(), false, 'la aprobación vuelve a valer');
  assert.ok(t.pedidos().every((f) => !f.endsWith('.json')), 'el pedido queda cerrado: ningún guion lo puede consumir después');
  fs.writeFileSync(path.join(oa.carpeta(t.casa), 'usadas', APROBACION), '{}\n');
  assert.strictEqual(ow.devolverSiNoCorrio(falla('Exit code 127\nno encontrado'), { casa: t.casa }), null, 'una sola vez');
  assert.strictEqual(t.usada(), true);
});

test('OwnerWindowGiveBack_NoPermission_ReturnsTheClick — sale 126 (sin permiso de ejecución): el click vuelve', () => {
  const t = armar();
  assert.ok(ow.devolverSiNoCorrio(falla('Exit code 126\nbash: /x/run.sh: Permission denied'), { casa: t.casa }));
  assert.strictEqual(t.usada(), false);
});

test('OwnerWindowGiveBack_RanOrOtherCases_KeepsTheClickSpent — corrió, salió con otro código, o no es su pedido: queda gastado', () => {
  // 🔴 rojo si: vuelve el click de un comando que sí corrió (pedido consumido, o salió 1), o el de otro comando
  const casos = [
    ['el guion consumió el pedido', armar({ consumido: true }), falla('Exit code 127\nalgo adentro no se encontró')],
    ['salió 1', armar(), falla('Exit code 1\nrojo')],
    ['salió 2', armar(), falla('Exit code 2\nfreno')],
    ['otro comando', armar({ otraHerramienta: true }), falla('Exit code 127\nno encontrado')],
    ['un pedido sin aprobación gastada', armar({ sinAprobacion: true }), falla('Exit code 127\nno encontrado')],
    ['otro evento', armar(), falla('Exit code 127\nx', { hook_event_name: 'PostToolUse' })],
    ['otra sesión', armar(), falla('Exit code 127\nx', { session_id: 'ses-b' })],
    ['sin tool_use_id', armar(), falla('Exit code 127\nx', { tool_use_id: undefined })],
    ['el código en el medio del texto', armar(), falla('fallo: Exit code 127')],
  ];
  for (const [nombre, t, ev] of casos) {
    assert.strictEqual(ow.devolverSiNoCorrio(ev, { casa: t.casa }), null, nombre);
    assert.strictEqual(t.usada(), true, nombre);
  }
});

test('OwnerWindowBox_ExactForm — el detalle del cuadro dice el comando con su intérprete y su ruta entera', () => {
  // 🔴 rojo si: el detalle dice sólo el nombre del guion (la firma por rango decía «run-base-controls.sh approve …»), el
  // agente lo vuelve a correr sin `bash` o desde otra copia, y otro freno lo niega después de gastar el click (F27, la
  // mitigación del caso que no se puede ver)
  const ruta = '/Users/x/.tycon/harness/scripts/ci/run-base-controls.sh';
  const comando = `bash '${ruta}' approve --range origin/main...HEAD`;
  assert.deepStrictEqual(ow.formaExacta(comando, ow.canonica(comando)), ['bash', ruta, 'approve', '--range', 'origin/main...HEAD']);
  // una ruta con espacios va entre comillas, como la lee la consola
  const conEspacio = "bash '/Users/x y/run.sh' approve";
  assert.deepStrictEqual(ow.formaExacta(conEspacio, ['/Users/x y/run.sh', 'approve']), ['bash', "'/Users/x y/run.sh'", 'approve']);
  // sin intérprete delante, el programa como se pidió; con el intérprete ya en las palabras, no se repite
  assert.deepStrictEqual(ow.formaExacta('/p/marker.js sign-file x a', ['/p/marker.js', 'sign-file', 'x', 'a']), ['/p/marker.js', 'sign-file', 'x', 'a']);
  assert.deepStrictEqual(ow.formaExacta('bash /p/run.sh go', ['bash', '/p/run.sh', 'go']), ['bash', '/p/run.sh', 'go']);
  assert.strictEqual(ow.formaExacta('x', null), null);
});

test('OwnerWindowGiveBack_OncePerClick — la misma aprobación vuelve una sola vez, aunque el comando repetido vuelva a salir 127', () => {
  // 🔴 rojo si: cada pedido nuevo con la misma aprobación la devuelve otra vez (Fable H3: 5 de 5)
  const t = armar();
  assert.ok(ow.devolverSiNoCorrio(falla('Exit code 127\nx'), { casa: t.casa }));
  t.gastar();
  armar({ casa: t.casa, tool: 'toolu_firma_2' });
  assert.strictEqual(ow.devolverSiNoCorrio(falla('Exit code 127\nx', { tool_use_id: 'toolu_firma_2' }), { casa: t.casa }), null);
  assert.strictEqual(t.usada(), true);
});

test('OwnerWindowGiveBack_RejectsOddIdOrOtherTool — un id que no es una huella, o otra herramienta que la del pedido: no devuelve', () => {
  // 🔴 rojo si: un `aprobacion` con `../` borra fuera de usadas/ (Fable H4), o devuelve el pedido de otra herramienta (H5)
  const t = armar({ aprobacion: '../victima.jsonl' });
  const victima = path.join(oa.carpeta(t.casa), 'victima.jsonl');
  fs.writeFileSync(victima, '{}\n');
  assert.strictEqual(ow.devolverSiNoCorrio(falla('Exit code 127\nx'), { casa: t.casa }), null);
  assert.ok(fs.existsSync(victima));
  const u = armar();
  assert.strictEqual(ow.devolverSiNoCorrio(falla('Exit code 127\nx'), { casa: u.casa, herramienta: { pid: 1, inicio: 'otro' } }), null);
  assert.strictEqual(u.usada(), true);
  assert.ok(ow.devolverSiNoCorrio(falla('Exit code 127\nx'), { casa: u.casa, herramienta: { ...HERRAMIENTA } }));
});

test('OwnerWindowBox_ExactForm_HomeAndInterpreterPath — `~/` queda fuera de las comillas, y un intérprete con ruta se conserva', () => {
  // 🔴 rojo si: la ruta del arnés instalado sale como `'~/…'`, que la consola no expande y da 127 (Fable H1), o
  // `/bin/bash` se pierde (H8)
  const r = '~/.tycon/harness/scripts/ci/run-base-controls.sh';
  assert.deepStrictEqual(ow.formaExacta(`bash ${r} approve`, [r, 'approve']), ['bash', r, 'approve']);
  assert.deepStrictEqual(ow.formaExacta("bash '~/a b/run.sh' x", ['~/a b/run.sh', 'x']), ['bash', "~/'a b/run.sh'", 'x']);
  assert.deepStrictEqual(ow.formaExacta('/bin/bash /p/run.sh go', ['/p/run.sh', 'go']), ['/bin/bash', '/p/run.sh', 'go']);
});

// Las entradas que la herramienta le manda a un gancho antes de un comando, una de la conversación principal y una de un
// agente de fondo: guardan las claves y la forma de las de verdad, con rutas e identificadores de laboratorio
const HOOK_EVENTS = fs.readFileSync(path.join(__dirname, 'fixtures', 'hook-events-subagent-2.1.332.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const nextCommand = ({ fromSubagent = false, ...extra } = {}) => ({ ...HOOK_EVENTS.find((e) => Boolean(e.agent_id) === fromSubagent), session_id: SESION, ...extra });
const returnMarks = (casa) => { try { return fs.readdirSync(path.join(oa.carpeta(casa), 'devueltas')); } catch (_) { return []; } };

test('OwnerWindowGiveBack_ExpiredUnused_ReturnsTheClickOnce — el pedido de un click vence sin usarse: el click vuelve, una vez', () => {
  // 🔴 rojo si: el comando siguiente vence el pedido y el click queda gastado sin haber firmado nada, o vuelve dos veces
  const t = armar();
  assert.strictEqual(ow.vencerPorComando(nextCommand(), { casa: t.casa }), 1);
  assert.ok(t.pedidos().every((f) => !f.endsWith('.json')), 'el pedido quedó vencido: ningún guion lo usa después');
  assert.strictEqual(t.usada(), false, 'la aprobación vuelve a valer');
  assert.deepStrictEqual(returnMarks(t.casa), [APROBACION]);
  // el mismo click, gastado de nuevo por otro pedido que tampoco se usa: ya no vuelve
  t.gastar();
  armar({ casa: t.casa, tool: 'toolu_firma_2' });
  assert.strictEqual(ow.vencerPorComando(nextCommand(), { casa: t.casa }), 1);
  assert.strictEqual(t.usada(), true, 'una sola vez');
});

test('OwnerWindowGiveBack_OneReturnPerClick_AcrossBothWays — un click devuelto por un camino no vuelve por el otro', () => {
  // 🔴 rojo si: cada camino lleva su cuenta y el mismo click vuelve dos veces
  const first = armar();
  assert.ok(ow.devolverSiNoCorrio(falla('Exit code 127\nx'), { casa: first.casa }));
  first.gastar();
  armar({ casa: first.casa, tool: 'toolu_firma_2' });
  assert.strictEqual(ow.vencerPorComando(nextCommand(), { casa: first.casa }), 1);
  assert.strictEqual(first.usada(), true);
  const second = armar();
  assert.strictEqual(ow.vencerPorComando(nextCommand(), { casa: second.casa }), 1);
  assert.strictEqual(second.usada(), false);
  second.gastar();
  armar({ casa: second.casa, tool: 'toolu_firma_2' });
  assert.strictEqual(ow.devolverSiNoCorrio(falla('Exit code 127\nx', { tool_use_id: 'toolu_firma_2' }), { casa: second.casa }), null);
  assert.strictEqual(second.usada(), true);
});

test('OwnerWindowGiveBack_BackgroundAgentCommand — no vence el pedido de un click; el que no trae el «sí» de la persona, sí', () => {
  // 🔴 rojo si: el comando de un agente de fondo vence el pedido de un click (el guion ya no lo encuentra), o deja vivo un
  // pedido sin aprobación (el que queda cuando la persona dijo que no)
  const approved = armar();
  assert.strictEqual(ow.vencerPorComando(nextCommand({ fromSubagent: true }), { casa: approved.casa }), 0);
  assert.ok(approved.pedidos().some((f) => f.endsWith('.json')), 'el pedido del click sigue en pie para su guion');
  assert.strictEqual(approved.usada(), true, 'y su click sigue gastado: no se devuelve un pedido que todavía se puede usar');
  assert.deepStrictEqual(returnMarks(approved.casa), []);
  const plain = armar({ sinAprobacion: true });
  assert.strictEqual(ow.vencerPorComando(nextCommand({ fromSubagent: true }), { casa: plain.casa }), 1);
  assert.ok(plain.pedidos().every((f) => !f.endsWith('.json')));
});

test('OwnerWindowGiveBack_NothingToReturn — un pedido usado, uno sin aprobación, un id que no es una huella u otra sesión: no devuelve', () => {
  // 🔴 rojo si: vuelve el click de una firma que salió, se borra fuera de usadas/ con un `aprobacion` con `../`, o un
  // comando de otra sesión toca los pedidos de ésta
  const used = armar({ consumido: true });
  assert.strictEqual(ow.vencerPorComando(nextCommand(), { casa: used.casa }), 0);
  assert.strictEqual(used.usada(), true, 'el click de una firma que salió no vuelve');
  const plain = armar({ sinAprobacion: true });
  assert.strictEqual(ow.vencerPorComando(nextCommand(), { casa: plain.casa }), 1);
  assert.strictEqual(plain.usada(), true);
  assert.deepStrictEqual(returnMarks(plain.casa), []);
  const odd = armar({ aprobacion: '../victima.jsonl' });
  const victim = path.join(oa.carpeta(odd.casa), 'victima.jsonl');
  fs.writeFileSync(victim, '{}\n');
  assert.strictEqual(ow.vencerPorComando(nextCommand(), { casa: odd.casa }), 1, 'vence como un pedido sin aprobación');
  assert.ok(fs.existsSync(victim));
  assert.strictEqual(odd.usada(), true);
  assert.deepStrictEqual(returnMarks(odd.casa), []);
  const other = armar();
  assert.strictEqual(ow.vencerPorComando(nextCommand({ session_id: 'ses-b' }), { casa: other.casa }), 0);
  assert.strictEqual(ow.vencerPorComando(nextCommand({ session_id: undefined }), { casa: other.casa }), 0);
  assert.ok(other.pedidos().some((f) => f.endsWith('.json')));
  assert.strictEqual(other.usada(), true);
});

test('OwnerWindowGiveBack_OnlyTheClick — el pedido de un «aprobado» escrito vence con cualquier comando y su aprobación no vuelve', () => {
  // 🔴 rojo si: lo del click se extiende sin querer a otra vía: el guion de un «aprobado» escrito mira su consola, no el pedido
  for (const fromSubagent of [true, false]) {
    const typed = armar();
    const file = path.join(ow.carpeta(typed.casa), typed.pedidos()[0]);
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), via: 'mensaje' }));
    assert.strictEqual(ow.vencerPorComando(nextCommand({ fromSubagent }), { casa: typed.casa }), 1);
    assert.strictEqual(typed.usada(), true);
    assert.deepStrictEqual(returnMarks(typed.casa), []);
  }
});
