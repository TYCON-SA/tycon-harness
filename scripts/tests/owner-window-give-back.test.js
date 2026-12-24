#!/usr/bin/env node
'use strict';
// owner-window-give-back.test.js — el click del dueño, o su «aprobado» escrito, vuelve a valer una sola vez si no firmó
// nada. Dos caminos:
//   · el comando salió 126 o 127 (sin permiso, no encontrado) con su pedido de la ventana sin usar: vuelve enseguida;
//   · el pedido que el freno dejó con el click, o con un «aprobado» escrito, vence sin que el guion lo use (otro freno
//     negó el comando, y ahí la herramienta no manda ningún evento de fin; o el guion corrió y no firmó): vuelve cuando
//     lo vence el comando siguiente.
// Un comando de un agente de fondo no vence ese pedido mientras está recién escrito: llega con la sesión de la pestaña, y
// el guion de la firma todavía no lo usó. Pasado un minuto lo vence, como cualquier comando. Los pedidos sin el «sí» de
// la persona en la conversación vencen siempre con cualquier comando.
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

test('OwnerWindowGiveBack_ToolFromInheritedMark — el gancho reconocido por su marca (sin hora de inicio) devuelve el click de su herramienta @T-725', () => {
  // 🔴 rojo si: el click gastado en un comando que no corrió no vuelve porque el gancho no lee la hora de inicio del proceso
  const otra = armar();
  assert.strictEqual(ow.devolverSiNoCorrio(falla('Exit code 127\nx'), { casa: otra.casa, herramienta: { pid: HERRAMIENTA.pid + 1 } }), null, 'otro proceso: no');
  assert.strictEqual(otra.usada(), true);
  const u = armar();
  assert.ok(ow.devolverSiNoCorrio(falla('Exit code 127\nx'), { casa: u.casa, herramienta: { pid: HERRAMIENTA.pid } }));
  assert.strictEqual(u.usada(), false);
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

// la hora del pedido que arma `armar`, y un rato después en que su guion todavía lo está por usar
const WRITTEN = Date.parse('2026-11-27T10:00:00.000Z');
const SOON = WRITTEN + 5000;
/** Cambia campos del pedido vivo de una casa de prueba. */
const rewriteRequest = (t, fields) => {
  const file = path.join(ow.carpeta(t.casa), t.pedidos().find((f) => f.endsWith('.json')));
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...fields }));
};

test('OwnerWindowGiveBack_BackgroundAgentCommand — no vence el pedido de un click; el que no trae el «sí» de la persona, sí', () => {
  // 🔴 rojo si: el comando de un agente de fondo vence el pedido de un click (el guion ya no lo encuentra), o deja vivo un
  // pedido sin aprobación (el que queda cuando la persona dijo que no)
  const approved = armar();
  assert.strictEqual(ow.vencerPorComando(nextCommand({ fromSubagent: true }), { casa: approved.casa, ahora: SOON }), 0);
  assert.ok(approved.pedidos().some((f) => f.endsWith('.json')), 'el pedido del click sigue en pie para su guion');
  assert.strictEqual(approved.usada(), true, 'y su click sigue gastado: no se devuelve un pedido que todavía se puede usar');
  assert.deepStrictEqual(returnMarks(approved.casa), []);
  const plain = armar({ sinAprobacion: true });
  assert.strictEqual(ow.vencerPorComando(nextCommand({ fromSubagent: true }), { casa: plain.casa, ahora: SOON }), 1);
  assert.ok(plain.pedidos().every((f) => !f.endsWith('.json')));
});

test('OwnerWindowGiveBack_BackgroundAgentCommand_OnlyWhileJustWritten — pasado un minuto, el comando de un agente vence el pedido del click, y el click vuelve', () => {
  // 🔴 rojo si: el pedido de un click que nadie usó queda en pie frente a los comandos de un agente, y un agente firma con
  // él minutos después sin pasar de nuevo por el freno
  const edge = armar();
  assert.strictEqual(ow.vencerPorComando(nextCommand({ fromSubagent: true }), { casa: edge.casa, ahora: WRITTEN + 60000 }), 0, 'al minuto justo, sigue');
  assert.strictEqual(ow.vencerPorComando(nextCommand({ fromSubagent: true }), { casa: edge.casa, ahora: WRITTEN + 60001 }), 1);
  assert.ok(edge.pedidos().every((f) => !f.endsWith('.json')), 'ya no hay pedido que un guion pueda usar');
  assert.strictEqual(edge.usada(), false, 'el click vuelve: para firmar hay que pasar otra vez por el freno');
  assert.deepStrictEqual(returnMarks(edge.casa), [APROBACION]);
  // sin una hora legible, o con una del futuro, no cuenta como recién escrito
  for (const ts of ['ayer', new Date(WRITTEN + 3600000).toISOString(), undefined]) {
    const odd = armar();
    rewriteRequest(odd, { ts });
    assert.strictEqual(ow.vencerPorComando(nextCommand({ fromSubagent: true }), { casa: odd.casa, ahora: SOON }), 1, String(ts));
    assert.strictEqual(odd.usada(), false, String(ts));
  }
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

test('OwnerWindowGiveBack_TypedApproval_SameAsTheClick — el pedido de un «aprobado» escrito: el comando de un agente no lo vence recién escrito, y si vence sin usarse la aprobación vuelve', () => {
  // 🔴 rojo si: con un «aprobado» escrito el comando de un agente vence el pedido que su guion necesita, o la aprobación
  // queda gastada sin haber firmado
  const typed = armar();
  rewriteRequest(typed, { via: 'mensaje' });
  assert.strictEqual(ow.vencerPorComando(nextCommand({ fromSubagent: true }), { casa: typed.casa, ahora: SOON }), 0);
  assert.strictEqual(typed.usada(), true);
  assert.strictEqual(ow.vencerPorComando(nextCommand(), { casa: typed.casa, ahora: SOON }), 1);
  assert.strictEqual(typed.usada(), false, 'vuelve a valer');
  assert.deepStrictEqual(returnMarks(typed.casa), [APROBACION]);
});

test('OwnerWindowGiveBack_OnlyAYesInTheConversation — un pedido de otra vía vence con cualquier comando y no devuelve nada', () => {
  // 🔴 rojo si: la regla alcanza a un pedido que no salió de un click o un «aprobado» de la persona en la conversación
  // (la delegación, la firma de trámite, la constancia de la terminal), aunque traiga un identificador con forma de huella
  for (const via of ['delegacion', 'automatica', 'avisado', 'terminal', undefined]) {
    for (const fromSubagent of [true, false]) {
      const other = armar();
      rewriteRequest(other, { via });
      assert.strictEqual(ow.vencerPorComando(nextCommand({ fromSubagent }), { casa: other.casa, ahora: SOON }), 1, `${via} ${fromSubagent}`);
      assert.strictEqual(other.usada(), true, String(via));
      assert.deepStrictEqual(returnMarks(other.casa), []);
    }
  }
});

// Las dos entradas del freno por consola no se pueden correr con una casa de prueba: resuelven la casa de la cuenta. Lo
// que sí se puede mirar es que las dos pasen la entrada del gancho a la regla del comando
test('OwnerWindowGiveBack_BrakeEntriesUseTheCommandRule — «gate» y «sweep» vencen por la regla del comando, no sólo por la sesión', () => {
  // 🔴 rojo si: una de las dos entradas vuelve a vencer los pedidos mirando sólo la sesión: el comando de un agente de
  // fondo vencería otra vez el pedido de un «sí», con todas las demás pruebas en verde
  const source = fs.readFileSync(path.join(__dirname, '..', 'lib', 'owner-window.js'), 'utf8');
  const start = source.indexOf('if (require.main === module) {');
  assert.ok(start > 0, 'el bloque de entrada por consola');
  const entries = source.slice(start);
  // cada entrada se mira en su propio bloque, de su `if (sub === '…')` al siguiente: dos llamadas en una sola entrada,
  // y ninguna en la otra, no pasan
  const entrada = (sub) => {
    const desde = entries.indexOf(`if (sub === '${sub}') {`);
    assert.ok(desde >= 0, `la entrada «${sub}»`);
    const hasta = entries.indexOf("if (sub === '", desde + 1);
    return entries.slice(desde, hasta > desde ? hasta : undefined);
  };
  for (const sub of ['gate', 'sweep']) {
    // los comentarios no cuentan: una llamada comentada no vence nada
    const bloque = entrada(sub).replace(/\/\/.*$/gm, '');
    assert.strictEqual((bloque.match(/vencerPorComando\(evento\)/g) || []).length, 1, `«${sub}» vence por la regla del comando, una vez`);
  }
  assert.ok(!/vencerPedidos\(/.test(entries), 'ninguna entrada llama al vencimiento por sesión');
});

test('OwnerWindowGiveBack_OverwrittenByBackgroundAgent_ReturnsTheClickOnce — el pedido de la pestaña que pisa el de un agente de fondo devuelve su click, una vez @T-1316', () => {
  // 🔴 rojo si: la pestaña repite el comando firmado (pedido con el click A), un agente de fondo lo repite en menos de un
  // minuto con otro click (B): el freno no vence el pedido recién escrito y, al escribir el del agente, el de A queda
  // vencido sin devolver A (contraejemplo H2 del modelo de firmas)
  const otro = 'b'.repeat(64);
  const t = armar();
  const pedido = (aprobacion) => ({ firma: 'escape:controles', sesion: SESION, destino: SESION, tool_use_id: 'toolu_fondo', herramienta: HERRAMIENTA,
    comando: 'run-base-controls.sh approve --expect abc', ts: '2026-11-27T10:00:30.000Z', via: 'click', aprobacion });
  fs.unlinkSync(path.join(ow.carpeta(t.casa), t.pedidos().find((f) => f.endsWith('.json'))));
  ow.escribirRegistro(t.casa, pedido(APROBACION));
  ow.escribirRegistro(t.casa, pedido(otro));
  assert.strictEqual(t.usada(), false, 'el click del pedido pisado vuelve a valer');
  assert.deepStrictEqual(returnMarks(t.casa), [APROBACION]);
  assert.strictEqual(t.pedidos().filter((f) => f.endsWith('.json')).length, 1, 'queda un solo pedido vivo, el del agente');
  // el mismo click, gastado otra vez por un pedido que también se pisa: ya no vuelve
  t.gastar();
  ow.escribirRegistro(t.casa, pedido(APROBACION));
  ow.escribirRegistro(t.casa, { ...pedido(otro), ts: '2026-11-27T10:00:40.000Z' });
  assert.strictEqual(t.usada(), true, 'una sola vez');
  // un pedido sin el «sí» de la persona que se pisa no devuelve nada
  const sin = armar();
  fs.unlinkSync(path.join(ow.carpeta(sin.casa), sin.pedidos().find((f) => f.endsWith('.json'))));
  const { via, aprobacion, ...sinSi } = pedido(APROBACION);
  ow.escribirRegistro(sin.casa, sinSi);
  ow.escribirRegistro(sin.casa, pedido(otro));
  assert.deepStrictEqual(returnMarks(sin.casa), []);
  assert.strictEqual(sin.usada(), true);
});

// T-2189: la firma delegada (o la de trámite) que otro comando del mismo paso venció antes de que su guion la usara. El
// vencimiento sigue igual (es lo que impide usar un pedido que otro gancho negó); lo que cambia es que el guion lo
// reconoce y dice cómo seguir, en vez de «no hay un pedido vigente».
test('OwnerWindow_VencidoPorOtroComando_LoReconoce — T-2189: recién vencido por otro comando de la sesión, sí; viejo, de otra firma o de otro comando, no', () => {
  // 🔴 rojo si: el guion no reconoce el pedido que otro comando acaba de vencer, o reconoce uno viejo, de otra firma, de
  // otro comando o de otra sesión (y le diría que repita algo que no se pidió)
  const t = armar();
  rewriteRequest(t, { via: 'delegacion', sha256: 'f'.repeat(64) });
  const reg = JSON.parse(fs.readFileSync(path.join(ow.carpeta(t.casa), t.pedidos().find((f) => f.endsWith('.json'))), 'utf8'));
  assert.strictEqual(ow.vencerPorComando(nextCommand(), { casa: t.casa, ahora: SOON }), 1, 'otro comando de la sesión lo vence, como siempre');
  const pregunta = (o = {}) => ow.vencidoPorOtroComando({ dir: ow.carpeta(t.casa), firma: reg.firma, comando: reg.comando, huella: reg.sha256, sesion: SESION, destino: SESION, ahora: SOON + 2000, ...o });
  assert.strictEqual(pregunta(), true);
  assert.strictEqual(pregunta({ ahora: SOON + 61000 }), false, 'pasado un minuto, es un pedido viejo');
  assert.strictEqual(pregunta({ firma: 'escape:otro' }), false, 'otra firma');
  assert.strictEqual(pregunta({ comando: 'otro comando' }), false, 'otro comando');
  assert.strictEqual(pregunta({ huella: 'e'.repeat(64) }), false, 'otra huella');
  assert.strictEqual(pregunta({ sesion: 'ses-b' }), false, 'otra sesión');
  assert.strictEqual(pregunta({ dir: path.join(t.casa, 'no-existe') }), false, 'sin carpeta, nada');
  // al gastar el pedido nuevo, el anterior del mismo comando queda vencido con la misma hora: eso no es otro comando
  const vencido = fs.readdirSync(ow.carpeta(t.casa)).find((f) => /\.json\.vencido-\d+$/.test(f));
  const hora = /\.vencido-(\d+)$/.exec(vencido)[1];
  fs.writeFileSync(path.join(ow.carpeta(t.casa), vencido.replace(/\.vencido-\d+$/, `.consumido-${hora}`).replace('--', '--gastado-')), '{}');
  assert.strictEqual(pregunta(), false, 'vencido al gastar otro pedido de la misma firma');
});

test('OwnerWindow_VencidoPorOtroComando_SoloLaFirmaSinPersonaEnElMismoPaso — T-2189', (t) => {
  // 🔴 rojo si: el pedido de la ventana de la persona, o uno vencido mucho después de escrito (un comando de más tarde,
  // quizá después de un «no»), recibe «repetí la firma sola» en vez del motivo de siempre
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vencido-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const escrito = 1_000_000_000_000;
  const poner = (via, vencidoEn) => {
    for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f));
    fs.writeFileSync(path.join(dir, `adhoc-lane--s--s.json.vencido-${vencidoEn}`), JSON.stringify({ firma: 'adhoc-lane', comando: 'c', sesion: 's', destino: 's', via, ts: new Date(escrito).toISOString() }));
    return ow.vencidoPorOtroComando({ dir, firma: 'adhoc-lane', comando: 'c', sesion: 's', destino: 's', ahora: vencidoEn + 1000 });
  };
  assert.strictEqual(poner('delegacion', escrito + 1000), true, 'delegada, vencida en el mismo paso');
  assert.strictEqual(poner('automatica', escrito + 1000), true, 'el trámite, igual');
  assert.strictEqual(poner('click', escrito + 1000), false, 'la ventana de la persona');
  assert.strictEqual(poner(undefined, escrito + 1000), false, 'sin vía');
  assert.strictEqual(poner('delegacion', escrito + 61000), false, 'vencida un minuto después de escrita');
});

// 🔴 mutación: sacar el reconocimiento de `verificar` o de `consumirPedido`: la prueba de arriba sigue verde y el guion
// vuelve a decir «no hay un pedido vigente» o «ya se usó» del pedido que otro comando venció.
test('OwnerWindow_VencidoPorOtroComando_LoDicenLaFirmaYElConsumo — T-2189', () => {
  const codigo = fs.readFileSync(path.join(__dirname, '..', 'lib', 'owner-window.js'), 'utf8');
  const cuerpo = (inicio) => {
    const i = codigo.indexOf(inicio);
    assert.ok(i >= 0, inicio);
    return codigo.slice(i, codigo.indexOf('\n}\n', i));
  };
  const verificar = cuerpo('function verificar(');
  const reconoce = verificar.indexOf('if (vencidoPorOtroComando({');
  assert.ok(reconoce >= 0 && reconoce < verificar.indexOf('no hay un pedido vigente de la ventana para este comando'), 'verificar lo reconoce antes de «no hay un pedido vigente»');
  assert.match(verificar, /if \(vencidoPorOtroComando\(\{[^}]*\}\)\) return no\(VENCIDO_POR_OTRO_COMANDO\);/);
  assert.match(cuerpo('function consumirPedido('), /vencidoPorOtroComando\(\{[^}]*\}\) \? VENCIDO_POR_OTRO_COMANDO : 'el pedido de la ventana ya se usó'/);
});
