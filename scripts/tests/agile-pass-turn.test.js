'use strict';
/**
 * agile-pass-turn.test.js — un pase lanzado sin el pipeline pasa por el turno de tarea pesada (fila 126, parte a).
 *
 *   APT1  qué cuenta como pase: todo Workflow; un Agent sólo si dice «adversarial».
 *   APT2  sin turno frena, y dice quién lo tiene; con el «arrancá» o la reserva para la sesión, no.
 *   APT3  no mira sin coordinadora, en la coordinadora, ni en una sesión con corrida del pipeline.
 *   APT4  frena: la decisión es frenar con el mismo motivo, sin «hoy sólo se avisa».
 *   APT5  el gancho entero: sin coordinadora calla y no anota; apagado, también; lo que no es pase, también.
 *   APT6  el evento: apagado calla aun con coordinadora; sin turno, frena (permissionDecision deny, con el motivo); un
 *         error queda como no medido y no frena.
 *   APT7  con la reserva para la sesión, si su portón ya corre con ella, frena: es para una cosa por vez.
 *   APT14 la sesión cuenta como con corrida sólo con un marcador que se lee: un archivo vacío no la saca del turno.
 * 🔴 Nada toca el HOME real: el gancho corre en un proceso hijo con su HOME de juguete.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'agile-pass-turn.js');
const G = require(HOOK);

// la máquina de juguete: una coordinadora viva, nadie con turno
const maquina = (cambios = {}) => ({
  coordinadora: () => 'coord-1',
  tieneCorrida: () => false,
  arranca: () => null,
  reserva: () => null,
  corriendo: () => [],
  propias: () => [],
  propios: () => [],
  pases: () => [],
  ...cambios,
});
const pase = { toolName: 'Agent', toolInput: { description: 'Pase adversarial fila 9', prompt: 'Sos revisor…' }, sid: 'ses-a' };

// 🔴 mutación: contar todo Agent (los revisores chicos y las búsquedas quedarían avisados), no contar el Workflow, o
// contar un pedido que sólo nombra el pase.
test('APT1 QueCuentaComoPase_WorkflowSiempre_AgentSiDiceAdversarial', () => {
  assert.strictEqual(G.esPase('Workflow', {}), true, 'todo Workflow');
  assert.strictEqual(G.esPase('Workflow', { name: 'revisar' }), true);
  assert.strictEqual(G.esPase('Agent', { description: 'Pase adversarial fila 9' }), true);
  assert.strictEqual(G.esPase('Task', { description: 'Revisión ADVERSARIAL', prompt: 'revisá' }), true, 'sin importar mayúsculas');
  assert.strictEqual(G.esPase('Agent', { description: 'revisar la historia', subagent_type: 'otro-adversarial-reviewer' }), true, 'por el tipo de agente');
  assert.strictEqual(G.esPase('Agent', { description: 'revisar la historia', subagent_type: 'tycon-story-adversarial-reviewer' }), false, 'el revisor único de historias no (APT10)');
  assert.strictEqual(G.esPase('Agent', { description: 'Buscar X', prompt: 'Buscá X; no hagas una revisión adversarial.' }), false, 'el pedido no se mira');
  assert.strictEqual(G.esPase('Agent', { description: 'Buscar dónde se define X', prompt: 'buscá' }), false);
  assert.strictEqual(G.esPase('Agent', {}), false);
  assert.strictEqual(G.esPase('Bash', { command: 'echo adversarial' }), false, 'otra herramienta no');
});

// 🔴 mutación: aceptar la reserva de la coordinadora (su propia sesión) como turno de cualquiera, o callar quién lo tiene.
test('APT2 SinTurno_Frena_ConArrancaOReservaParaLaSesion_No', () => {
  const sin = G.decidir(pase, maquina({ corriendo: () => ['Bea (120 suites, desde las 09:10)'], pases: () => ['el pase de la 8.3 (Ana)'] }));
  assert.strictEqual(sin.status, 'freno');
  assert.match(sin.message, /Lanzás un pase adversarial sin el turno de tarea pesada de esta máquina\. Lo tiene: Bea \(120 suites, desde las 09:10\) · el pase de la 8\.3 \(Ana\)\./, sin.message);
  // A491 (3/12): con grant y con take, las sesiones no sabían cuál iba; el cartel dice que un pase va con la reserva, sin take
  assert.match(sin.message, /Pedile a la coordinadora la reserva para lanzarlo \(heavy-turn\.js reserve --for "<qué>" --to ses-a\) y, cuando te la dé, lanzalo directo, sin take\./);
  assert.doesNotMatch(sin.message, /Hoy sólo se avisa/, 'frena: ya no dice que sólo avisa');
  const wf = G.decidir({ ...pase, toolName: 'Workflow', toolInput: {} }, maquina());
  assert.match(wf.message, /Lanzás un Workflow \(un abanico de agentes\) sin el turno.*Nadie lo tiene, pero la coordinadora no te lo dio\./);
  // la reserva de la coordinadora para otra cosa (sin --to, o para otra sesión) no es turno de ésta, y se nombra
  const otra = G.decidir(pase, maquina({ reserva: () => ({ sid: 'coord-1', what: 'el pase de la fila 122', to: 'ses-b', toSession: 'Mejoras' }) }));
  assert.strictEqual(otra.status, 'freno');
  assert.match(otra.message, /Lo tiene: la reserva de la coordinadora para «el pase de la fila 122» de Mejoras\./);
  assert.strictEqual(G.decidir(pase, maquina({ reserva: () => ({ sid: 'coord-1', what: 'x' }) })).status, 'freno', 'una reserva sin --to no es de nadie');
  // con turno: el «arrancá» o la reserva para esta sesión
  assert.strictEqual(G.decidir(pase, maquina({ arranca: () => ({ to: 'ses-a' }) })).status, 'con-turno');
  assert.strictEqual(G.decidir(pase, maquina({ reserva: () => ({ sid: 'coord-1', what: 'su pase', to: 'ses-a' }) })).status, 'con-turno');
  assert.strictEqual(G.decidir(pase, maquina({ arranca: () => ({ to: 'ses-b' }) })).status, 'freno', 'el «arrancá» de otra no');
});

// 🔴 mutación: mirar sin coordinadora (no hay a quién pedir), a la coordinadora misma, o a una sesión del pipeline.
test('APT3 NoMira_SinCoordinadora_LaCoordinadora_NiConCorrida', () => {
  assert.strictEqual(G.decidir(pase, maquina({ coordinadora: () => null })).status, 'fuera');
  assert.strictEqual(G.decidir({ ...pase, sid: 'coord-1' }, maquina()).status, 'fuera');
  assert.strictEqual(G.decidir(pase, maquina({ tieneCorrida: (s) => s === 'ses-a' })).status, 'fuera');
  assert.strictEqual(G.decidir({ ...pase, sid: null }, maquina()).status, 'fuera');
  assert.strictEqual(G.decidir({ ...pase, toolInput: { description: 'buscar' } }, maquina()).status, 'fuera', 'lo que no es pase no se mira');
});

// 🔴 mutación: dar turno con la reserva aunque el portón de la sesión ya corra con ella (pase y suites a la vez), o
// mirar las ejecuciones de otras sesiones (esas no usan la reserva de ésta).
test('APT7 ConReserva_SiSuPortonYaCorre_Frena (fila 130)', () => {
  const reserva = () => ({ sid: 'coord-1', what: 'su pase', to: 'ses-a' });
  const ocupada = G.decidir(pase, maquina({ reserva, propias: (s) => (s === 'ses-a' ? ['Uma (40 suites, desde las 10:05)'] : []) }));
  assert.strictEqual(ocupada.status, 'freno');
  assert.match(ocupada.message, /con la reserva de la coordinadora, pero con esa reserva ya corre Uma \(40 suites, desde las 10:05\), de esta sesión: es para una cosa por vez\. Lanzalo cuando termine\.$/);
  assert.strictEqual(G.decidir({ ...pase, modo: 'block' }, maquina({ reserva, propias: () => ['x'] })).status, 'freno');
  // lo de otra sesión no cuenta
  assert.strictEqual(G.decidir(pase, maquina({ reserva, corriendo: () => ['Bea (120 suites)'], propias: (s) => (s === 'ses-b' ? ['Bea'] : []) })).status, 'con-turno');
  // el lector de la máquina: de los dos lugares del turno, sólo el de esa sesión
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'apt7-casa-'));
  try {
    const coord = path.join(require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(home), 'coordination');
    fs.mkdirSync(coord, { recursive: true });
    // stable-data: un lugar del turno vence por edad contra la hora de ahora; la prueba sólo mira de qué sesión es
    const ahora = Date.now();
    fs.writeFileSync(path.join(coord, 'suite-turn.json'), JSON.stringify({ pid: process.pid, sid: 'ses-b', session: 'Bea', what: '120 suites', at: ahora - 1000 }));
    fs.writeFileSync(path.join(coord, 'suite-turn-2.json'), JSON.stringify({ pid: process.pid, sid: 'ses-a', session: 'Uma', what: '40 suites', at: ahora }));
    const L = G.lectores(home, ahora);
    assert.strictEqual(L.corriendo().length, 2);
    const propias = L.propias('ses-a');
    assert.strictEqual(propias.length, 1);
    assert.match(propias[0], /Uma/);
    assert.doesNotMatch(propias[0], /Bea/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// 🔴 Falla con (fila 138): la sesión que tomó el turno para su pase lo lanza y el aviso le dice «sin el turno… lo tiene»
// ella misma; o el turno que la sesión tomó para otra cosa (su portón) deja lanzar el pase encima, o lo dice confuso.
test('APT8 TurnoPropio_ParaSuPase_ConTurno_ParaOtraCosa_Frena (fila 138)', () => {
  const paraElPase = maquina({ propios: (s) => (s === 'ses-a' ? [{ texto: 'Uma (pase adversarial fila 9, desde las 10:05)', what: 'pase adversarial fila 9' }] : []) });
  assert.deepStrictEqual(G.decidir(pase, paraElPase), { status: 'con-turno', message: null });
  assert.strictEqual(G.decidir({ toolName: 'Workflow', toolInput: {}, sid: 'ses-a' }, maquina({ propios: () => [{ texto: 'Uma (workflow de revisores)', what: 'workflow de revisores' }] })).status, 'con-turno');
  const paraOtra = G.decidir(pase, maquina({ propios: (s) => (s === 'ses-a' ? [{ texto: 'Uma (40 suites, desde las 10:05)', what: '40 suites' }] : []) }));
  assert.strictEqual(paraOtra.status, 'freno');
  assert.match(paraOtra.message, /el turno de esta sesión es para Uma \(40 suites, desde las 10:05\): es para una cosa por vez\. Lanzalo cuando termine\./);
  // A491: si ese turno lo tomó con take para este mismo pase, el cartel dice cómo salir: soltarlo y lanzar con la reserva
  assert.match(paraOtra.message, /Si lo tomaste con take para este pase, soltalo \(heavy-turn\.js release --process <el número que usaste en el take>\) y lanzalo con la reserva de la coordinadora \(reserve --for "<qué>" --to ses-a\), sin take\.$/);
  assert.doesNotMatch(paraOtra.message, /sin el turno/);
  // el turno de otra sesión sigue avisando como antes
  assert.match(G.decidir(pase, maquina({ corriendo: () => ['Bea (pase de la 9.9)'], propios: (s) => (s === 'ses-b' ? [{ texto: 'Bea', what: 'pase de la 9.9' }] : []) })).message, /sin el turno de tarea pesada de esta máquina\. Lo tiene: Bea/);
});

// 🔴 mutación: en modo freno, dejar pasar o frenar con otro motivo; volver al modo aviso.
test('APT4 ModoFreno_FrenaConElMismoMotivo', () => {
  assert.strictEqual(G.MODO, 'block', 'frena: el aviso no separaba los pases');
  const r = G.decidir({ ...pase, modo: 'block' }, maquina());
  assert.strictEqual(r.status, 'freno');
  assert.match(r.message, /sin el turno de tarea pesada/);
  assert.doesNotMatch(r.message, /Hoy sólo se avisa/);
});

// 🔴 mutación: ignorar el apagado, avisar en vez de frenar, leer la máquina para lo que no es un pase, o perder un error
// en vez de anotarlo como no medido (o frenar por él).
test('APT6 ElEvento_ApagadoCalla_SinTurnoFrena_ErrorNoMedido', () => {
  const ev = { tool_name: 'Workflow', tool_input: {}, session_id: 'ses-a' };
  const leer = () => maquina();
  assert.strictEqual(G.responder(ev, { TYCON_AGILE_PASS_TURN: '0' }, leer), null, 'apagado no dice nada, aun con coordinadora');
  const r = G.responder(ev, {}, leer);
  assert.deepStrictEqual(r.fila, { sessionId: 'ses-a', tool: 'Workflow', status: 'freno' });
  assert.strictEqual(r.salida.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.strictEqual(r.salida.hookSpecificOutput.permissionDecision, 'deny', 'frena');
  assert.match(r.salida.hookSpecificOutput.permissionDecisionReason, /sin el turno de tarea pesada/);
  assert.match(r.salida.hookSpecificOutput.permissionDecisionReason, /Pedile a la coordinadora la reserva/);
  assert.match(r.salida.systemMessage, /^⛔ Lanzás un Workflow/);
  // en modo aviso (el de antes) la salida sigue siendo un aviso, sin frenar
  const aviso = G.responder(ev, {}, leer, 'warn');
  assert.strictEqual(aviso.fila.status, 'aviso');
  assert.ok(!('permissionDecision' in aviso.salida.hookSpecificOutput), 'el modo aviso no frena');
  assert.match(aviso.salida.hookSpecificOutput.additionalContext, /Hoy sólo se avisa/);
  // lo que no es pase no lee la máquina
  assert.strictEqual(G.responder({ ...ev, tool_name: 'Agent', tool_input: { description: 'buscar' } }, {}, () => { throw new Error('no se lee'); }), null);
  // con turno se anota y no se imprime
  assert.deepStrictEqual(G.responder(ev, {}, () => maquina({ arranca: () => ({ to: 'ses-a' }) })), { fila: { sessionId: 'ses-a', tool: 'Workflow', status: 'con-turno' }, salida: null });
  // un error al leer la máquina no frena: queda no medido
  const roto = G.responder(ev, {}, () => maquina({ coordinadora: () => { throw Object.assign(new Error('x'), { code: 'EACCES' }); } }));
  assert.deepStrictEqual([roto.fila.status, roto.fila.why, roto.salida], ['no-medido', 'EACCES', null]);
  // la sesión sale del evento, o de la variable de Claude Code
  assert.strictEqual(G.responder({ tool_name: 'Workflow', tool_input: {} }, { CLAUDE_CODE_SESSION_ID: 'ses-z' }, leer).fila.sessionId, 'ses-z');
});

// 🔴 mutación: anotar o avisar sin coordinadora, o ignorar el apagado.
test('APT5 ElGanchoEntero_SinCoordinadoraNiApagado_CallaYNoAnota', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'apt-home-'));
  const correr = (ev, env = {}) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify(ev), encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home, TYCON_HOME: path.join(home, '.tycon'), ...env } });
  const ev = { tool_name: 'Workflow', tool_input: {}, session_id: 'ses-a' };
  for (const r of [correr(ev), correr(ev, { TYCON_AGILE_PASS_TURN: '0' }), correr({ ...ev, tool_name: 'Agent', tool_input: { description: 'buscar' } })]) {
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout, '', 'calla');
  }
  // ningún gates.log de la casa nombra al gancho, esté donde esté la carpeta del estado
  const logs = fs.readdirSync(home, { recursive: true }).map(String).filter((f) => path.basename(f) === 'gates.log');
  for (const f of logs) assert.ok(!fs.readFileSync(path.join(home, f), 'utf8').includes('agile-pass-turn'), `no anota en ${f}`);
  fs.rmSync(home, { recursive: true, force: true });
});

// ── lo que el freno no tiene que frenar ─────────────────────────────────────────────────────────────────────────────

// 🔴 mutación: mirar la reserva antes que el turno propio (la sesión que, con su reserva, tomó el turno para su pase
// quedaba frenada por su propio pase).
test('APT9 ConReservaYTurnoTomadoParaSuPase_ConTurno', () => {
  const r = G.decidir(pase, maquina({
    reserva: () => ({ to: 'ses-a', what: 'pase de la 9.9' }),
    propias: (s) => (s === 'ses-a' ? ['Ana (pase adversarial de la 9.9, desde las 10:05)'] : []),
    propios: (s) => (s === 'ses-a' ? [{ texto: 'Ana (pase adversarial de la 9.9, desde las 10:05)', what: 'pase adversarial de la 9.9' }] : []),
  }));
  assert.strictEqual(r.status, 'con-turno', r.message);
  // con la reserva y el turno tomado para otra cosa (su portón), sigue frenando
  const otra = G.decidir(pase, maquina({
    reserva: () => ({ to: 'ses-a', what: 'x' }),
    propias: (s) => (s === 'ses-a' ? ['Ana (40 suites)'] : []),
    propios: (s) => (s === 'ses-a' ? [{ texto: 'Ana (40 suites)', what: 'suites' }] : []),
  }));
  assert.strictEqual(otra.status, 'freno');
});

// 🔴 mutación: frenar al revisor único de historias, o exceptuar por parecido (cualquier tipo que lo contenga o que
// diga «adversarial»).
test('APT10 RevisorDeHistorias_PasaPorSuNombreExacto_UnParecidoFrena', () => {
  const revisor = { toolName: 'Agent', toolInput: { description: 'Revisar la historia 9.9', subagent_type: 'tycon-story-adversarial-reviewer' }, sid: 'ses-a' };
  assert.strictEqual(G.esPase(revisor.toolName, revisor.toolInput), false, 'el revisor de historias no es un pase');
  assert.strictEqual(G.decidir(revisor, maquina()).status, 'fuera');
  for (const tipo of ['tycon-story-adversarial-reviewer-2', 'otro-adversarial-reviewer', 'x-tycon-story-adversarial-reviewer', 'TYCON-STORY-ADVERSARIAL-REVIEWER ']) {
    const parecido = { ...revisor, toolInput: { ...revisor.toolInput, subagent_type: tipo } };
    assert.strictEqual(G.decidir(parecido, maquina()).status, 'freno', tipo);
  }
  // con el nombre exacto pero una descripción que dice «pase adversarial», tampoco pasa: lo que se exceptúa es el revisor
  const disfrazado = { ...revisor, toolInput: { ...revisor.toolInput, description: 'Pase adversarial de la fila 9' } };
  assert.strictEqual(G.decidir(disfrazado, maquina()).status, 'freno');
});

// 🔴 mutación: el mensaje con un `<sesión>` genérico en vez del id de la sesión frenada.
test('APT11 ElFreno_NombraLaSesion', () => {
  const r = G.decidir(pase, maquina());
  assert.match(r.message, /reserve --for "<qué>" --to ses-a/);
});

// 🔴 mutación: frenar sin anotar a la sesión en la fila (queda esperando sin que nadie lo sepa), o decir que quedó en la
// fila cuando no se pudo anotar.
test('APT12 SinTurno_QuedaEnLaFila_YLoDice @T-580', () => {
  const anotadas = [];
  const conFila = maquina({ anotarEspera: (sid, what) => { anotadas.push([sid, what]); return true; } });
  const r = G.decidir({ toolName: 'Workflow', toolInput: {}, sid: 'ses-a' }, conFila);
  assert.strictEqual(r.status, 'freno');
  assert.deepStrictEqual(anotadas, [['ses-a', 'pase adversarial (Workflow)']]);
  assert.match(r.message, /Quedaste en la fila del turno: cuando se libere, la coordinadora te lo reserva y te avisa; lanzalo entonces, directo, sin take\./);
  assert.ok(!/Pedile a la coordinadora la reserva/.test(r.message));
  // sin poder anotarse, el mensaje de siempre: cómo pedirla a mano
  const sinFila = G.decidir(pase, maquina({ anotarEspera: () => false }));
  assert.match(sinFila.message, /Pedile a la coordinadora la reserva para lanzarlo \(heavy-turn\.js reserve --for "<qué>" --to ses-a\)/);
  // con turno, o con el turno propio para otra cosa, no se anota
  anotadas.length = 0;
  G.decidir(pase, maquina({ arranca: () => ({ to: 'ses-a' }), anotarEspera: (s, w) => { anotadas.push([s, w]); return true; } }));
  G.decidir(pase, maquina({ propios: () => [{ texto: 'Ana (40 suites)', what: 'suites' }], anotarEspera: (s, w) => { anotadas.push([s, w]); return true; } }));
  assert.deepStrictEqual(anotadas, []);
  // el lector de verdad la anota en la fila de la máquina (una casa de prueba)
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'apt-fila-'));
  try {
    assert.strictEqual(G.lectores(home, Date.now()).anotarEspera('ses-a', 'pase adversarial'), true);
    assert.strictEqual(require(path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js')).readWait(home, 'ses-a').what, 'pase adversarial');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// 🔴 mutación (hallazgo del pase de T-580): dejar en la fila a la sesión que lanzó su pase con turno (con el «arrancá»
// manual de la coordinadora), que owner-wait volvería a reservarle el turno 90 minutos sin que lo use.
test('APT13 ConTurno_SaleDeLaFila_SinTurnoNo @T-580', () => {
  const ev = { tool_name: 'Workflow', tool_input: {}, session_id: 'ses-a' };
  const salieron = [];
  const conTurno = G.responder(ev, {}, () => maquina({ arranca: () => ({ to: 'ses-a' }), salirDeLaFila: (s) => salieron.push(s) }));
  assert.strictEqual(conTurno.fila.status, 'con-turno');
  assert.deepStrictEqual(salieron, ['ses-a']);
  // frenada, sigue en la fila; y si sacarla falla, la decisión no cambia
  salieron.length = 0;
  assert.strictEqual(G.responder(ev, {}, () => maquina({ salirDeLaFila: (s) => salieron.push(s) })).fila.status, 'freno');
  assert.deepStrictEqual(salieron, []);
  const roto = G.responder(ev, {}, () => maquina({ arranca: () => ({ to: 'ses-a' }), salirDeLaFila: () => { throw new Error('EACCES'); } }));
  assert.strictEqual(roto.fila.status, 'con-turno');
  // el lector de verdad la saca de la fila de la máquina (una casa de prueba)
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'apt-sale-'));
  try {
    const HT = require(path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js'));
    HT.noteWait(home, 'ses-a', 'pase adversarial', Date.now());
    G.lectores(home, Date.now()).salirDeLaFila('ses-a');
    assert.strictEqual(HT.readWait(home, 'ses-a'), null);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// 🔴 Falla con: un archivo vacío en el lugar del marcador (`touch <estado>/active/<sesión>.json`) sacaba a la sesión del
// turno, como si tuviera una ejecución del pipeline abierta.
test('APT14 TieneCorrida_SoloConUnMarcadorQueSeLee @T-1039', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'apt-marcador-'));
  try {
    const stateDir = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(home);
    const marker = path.join(stateDir, 'active', 'ses-a.json');
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    const L = G.lectores(home, Date.now());
    assert.strictEqual(L.tieneCorrida('ses-a'), false, 'sin marcador');
    fs.writeFileSync(marker, '');
    assert.strictEqual(L.tieneCorrida('ses-a'), false, 'vacío no es un marcador');
    fs.writeFileSync(marker, '[]');
    assert.strictEqual(L.tieneCorrida('ses-a'), false, 'otra forma no es un marcador');
    if (process.platform !== 'win32') {
      fs.rmSync(marker);
      spawnSync('mkfifo', [marker], { windowsHide: true });
      assert.strictEqual(L.tieneCorrida('ses-a'), false, 'una tubería no se lee (no cuelga) ni es un marcador');
      fs.rmSync(marker);
    }
    fs.writeFileSync(marker, JSON.stringify({ storyId: 'X' }));
    assert.strictEqual(L.tieneCorrida('ses-a'), true, 'un marcador que se lee');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// 🔴 Falla con: un pase en un repo suspendido que todavía pide turno o entra a la fila (T-1304, MB-g-prod el 15/12), o
// que lanza con la memoria libre debajo del piso del pase.
test('APT15 Suspendido_PaseSinTurno_SoloElPisoDeMemoria @T-1304', () => {
  const ocupada = { corriendo: () => ['Bea (120 suites, desde las 09:10)'], pases: () => ['el pase de la 8.3 (Ana)'] };
  let enFila = false;
  const libre = G.decidir(pase, maquina({ ...ocupada, anotarEspera: () => { enFila = true; return true; }, suspension: () => ({ hasta: '2026-12-22', ok: true }) }));
  assert.deepStrictEqual([libre.status, libre.message], ['suspendido', null]);
  assert.strictEqual(enFila, false, 'no entra a la fila');
  const wf = G.decidir({ ...pase, toolName: 'Workflow', toolInput: {} }, maquina({ ...ocupada, suspension: () => ({ hasta: '2026-12-22', ok: true }) }));
  assert.strictEqual(wf.status, 'suspendido', 'un Workflow tampoco');
  const baja = G.decidir(pase, maquina({ ...ocupada, suspension: () => ({ hasta: '2026-12-22', ok: false, message: 'memoria en 12 %' }) }));
  assert.deepStrictEqual([baja.status, baja.message], ['freno', 'memoria en 12 %']);
  // sin suspensión, frena como siempre
  assert.strictEqual(G.decidir(pase, maquina({ ...ocupada, suspension: () => null })).status, 'freno');
  // el evento: suspendido no dice nada, sale de la fila y se anota
  let salio = false;
  const r = G.responder({ tool_name: 'Workflow', tool_input: {}, session_id: 'ses-a' }, {}, () => maquina({ suspension: () => ({ hasta: '2026-12-22', ok: true }), salirDeLaFila: () => { salio = true; } }));
  assert.deepStrictEqual([r.fila.status, r.salida, salio], ['suspendido', null, true]);
});

// T-1348: en el hueco del relevo (la coordinadora designada se cerró) no hay quién dé turno ni reserva. El pase sale y
// publica su lugar, salvo con una ejecución grande corriendo, de otra sesión o de la propia: el pase no va a su lado
// (NoRunBesidePass del modelo).
// 🔴 mutación: sin mirar `relevo`, el pase arranca al lado de la ejecución grande; sin `publicarPase`, el take de otra
// sesión no lo ve; mirando sólo las ajenas, arranca al lado de la propia.
test('APT-T1348 Relevo_PaseNoArrancaAlLadoDeUnaEjecucion — en el relevo, el pase publica su lugar y frena al lado de una ejecución grande', () => {
  const relevo = (cambios = {}) => maquina({ coordinadora: () => null, relevo: () => true, ...cambios });
  assert.strictEqual(G.decidir(pase, relevo()).status, 'relevo', 'sin nada corriendo, el pase sale');
  const alLado = G.decidir({ ...pase, modo: 'block' }, relevo({ corriendo: () => ['Bea (120 suites, desde las 09:10)'] }));
  assert.strictEqual(alLado.status, 'freno');
  assert.match(alLado.message, /relevo/);
  // la ejecución grande de la misma sesión también: el turno es de la máquina
  const propia = G.decidir({ ...pase, modo: 'block' }, relevo({ corriendo: () => ['Uma (80 suites, desde las 09:20)'], foreignRuns: () => [] }));
  assert.strictEqual(propia.status, 'freno', 'al lado de la ejecución propia');
  // la sesión con su corrida del pipeline no pasa por acá (la mira el turno del pase del pipeline)
  assert.strictEqual(G.decidir(pase, relevo({ corriendo: () => ['Bea'], tieneCorrida: () => true })).status, 'fuera');
  // sin relevo ni coordinadora (la nube, la CI), como siempre
  assert.strictEqual(G.decidir(pase, maquina({ coordinadora: () => null, corriendo: () => ['Bea'] })).status, 'fuera');
  // el evento: el pase que sale en el relevo publica su lugar
  const publicados = [];
  const r = G.responder({ tool_name: 'Workflow', tool_input: {}, session_id: 'ses-a' }, {}, () => relevo({ publicarPase: (s, que) => publicados.push([s, que]) }));
  assert.strictEqual(r.fila.status, 'relevo');
  assert.deepStrictEqual(publicados, [['ses-a', 'Workflow']]);
});
