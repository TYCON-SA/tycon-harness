#!/usr/bin/env node
/**
 * validator-record.test.js — la constancia del validador de historias (lib/validator-record.js): una llamada a
 * `tycon-story-validator` que nombra la historia, con su respuesta, posterior a la última escritura del archivo, leída de
 * la cadena de la conversación de la sesión.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/validator-record.test.js
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'vrec-home-'));
test.after(() => fs.rmSync(HOME, { recursive: true, force: true }));

const vr = require(path.join(__dirname, '..', 'lib', 'validator-record.js'));

const REPO = '/repo';
const RUTA = '/repo/specs/story-4.2-cbu-de-los-gestores.md';
// la constancia no mira la hora (sólo el orden en la cadena): una fija alcanza
const hace = (min) => `2026-01-01T00:${String(59 - min).padStart(2, '0')}:00.000Z`;

/**
 * Escribe la conversación de `sid` encadenada (cada registro es padre del siguiente) y la cierra con el pedido que se
 * juzga (`toolu_pedido`). `sueltos` van antes del pedido, con un padre que no existe: los agregó alguien por fuera.
 */
function conversacion(sid, registros, sueltos = []) {
  const dir = path.join(HOME, '.claude', 'projects', '-repo');
  fs.mkdirSync(dir, { recursive: true });
  const out = [];
  let padre = null;
  registros.forEach((r, i) => { const u = `${sid}-${i}`; out.push({ ...r, uuid: u, parentUuid: padre }); padre = u; });
  sueltos.forEach((r, i) => out.push({ ...r, uuid: `${sid}-suelto-${i}`, parentUuid: `no-existe-${i}` }));
  out.push({ ...uso('toolu_pedido', 'Edit', { file_path: RUTA }, 0), uuid: `${sid}-pedido`, parentUuid: padre });
  fs.writeFileSync(path.join(dir, `${sid}.jsonl`), out.map((r) => JSON.stringify(r)).join('\n') + '\n');
}
const uso = (id, name, input, min = 1) => ({ type: 'assistant', timestamp: hace(min), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const resultado = (id, texto, { error = false, min = 1 } = {}) => ({ type: 'user', timestamp: hace(min), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: texto }], ...(error ? { is_error: true } : {}) }] } });
const escritura = (id, ruta = RUTA) => [uso(id, 'Write', { file_path: ruta, content: '---\nstory: "4.2"\nstatus: draft\n---\n' }), resultado(id, 'File created successfully')];
const validador = (id, prompt, tipo = 'tycon-story-validator') => uso(id, 'Agent', { subagent_type: tipo, description: 'Validar', prompt });
const fin = (id) => ({ type: 'attachment', timestamp: hace(0), attachment: { type: 'queued_command', origin: 'task-notification', prompt: `<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>completed</status>\n<result>limpio</result>\n</task-notification>` } });
const consulta = (sid, ruta = RUTA) => vr.constancia({ sesion: sid, ruta, repoRoot: REPO, home: HOME, pedido: 'toolu_pedido' });

test('T1 ValidatorRecord_LlamadaConRespuesta_Cuenta: el validador nombra la historia después de escribirla, con su respuesta', () => {
  conversacion('t1', [...escritura('w1'), validador('v1', `Validar la story en ${RUTA} contra el repo ${REPO}.`), resultado('v1', 'Veredicto: limpio')]);
  assert.deepEqual([consulta('t1').legible, consulta('t1').hay], [true, true]);
  // lanzado de fondo: el acuse no alcanza; cuenta el aviso de fin con su número de llamada
  conversacion('t1b', [...escritura('w1'), validador('v2', `Validar ${RUTA}`), resultado('v2', 'Async agent launched successfully. agentId: x')]);
  assert.equal(consulta('t1b').hay, false);
  conversacion('t1c', [...escritura('w1'), validador('v3', `Validar ${RUTA}`), resultado('v3', 'Async agent launched successfully. agentId: x'), fin('v3')]);
  assert.equal(consulta('t1c').hay, true);
  // lanzado en el mismo mensaje que otra herramienta: las llamadas se encadenan entre sí y la respuesta del validador
  // cuelga de su propia llamada, fuera de la cadena (la forma real que guarda Claude Code)
  const dir = path.join(HOME, '.claude', 'projects', '-repo');
  const regs = [...escritura('w1')].map((r, i) => ({ ...r, uuid: `p-${i}`, parentUuid: i ? `p-${i - 1}` : null }));
  regs.push({ ...validador('v4', `Validar ${RUTA}`), uuid: 'p-val', parentUuid: 'p-1' });
  regs.push({ ...uso('otra', 'Bash', { command: 'ls' }), uuid: 'p-otra', parentUuid: 'p-val' });
  regs.push({ ...resultado('v4', 'Veredicto: limpio'), uuid: 'p-val-r', parentUuid: 'p-val' });
  regs.push({ ...resultado('otra', 'specs'), uuid: 'p-otra-r', parentUuid: 'p-otra' });
  regs.push({ ...uso('toolu_pedido', 'Edit', { file_path: RUTA }, 0), uuid: 'p-pedido', parentUuid: 'p-otra-r' });
  fs.writeFileSync(path.join(dir, 't1d.jsonl'), regs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  assert.equal(consulta('t1d').hay, true, 'la respuesta en la rama lateral de una llamada en paralelo cuenta');
});

test('T2 ValidatorRecord_OtroRevisorOSinRespuesta_NoCuenta: otro revisor, el validador sin respuesta o con error', () => {
  conversacion('t2a', [...escritura('w1'), validador('v1', `Revisá ${RUTA}`, 'tycon-story-adversarial-reviewer'), resultado('v1', 'Veredicto: limpio')]);
  assert.equal(consulta('t2a').hay, false);
  conversacion('t2b', [...escritura('w1'), validador('v1', `Validar ${RUTA}`)]);
  assert.equal(consulta('t2b').hay, false);
  conversacion('t2c', [...escritura('w1'), validador('v1', `Validar ${RUTA}`), resultado('v1', 'Agent type not found', { error: true })]);
  assert.equal(consulta('t2c').hay, false);
  // el aviso de fin de OTRA llamada no es la respuesta de ésta
  conversacion('t2d', [...escritura('w1'), validador('v1', `Validar ${RUTA}`), resultado('v1', 'Async agent launched successfully.'), fin('otra')]);
  assert.equal(consulta('t2d').hay, false);
});

test('T3 ValidatorRecord_AnteriorALaUltimaEscritura_NoCuenta: validar y después volver a escribir deja vieja la constancia', () => {
  conversacion('t3', [...escritura('w1'), validador('v1', `Validar ${RUTA}`), resultado('v1', 'limpio'), uso('w2', 'Edit', { file_path: RUTA, old_string: 'a', new_string: 'b' }), resultado('w2', 'updated')]);
  assert.equal(consulta('t3').hay, false);
  // una escritura que falló no cuenta como escritura
  conversacion('t3b', [...escritura('w1'), validador('v1', `Validar ${RUTA}`), resultado('v1', 'limpio'), uso('w2', 'Edit', { file_path: RUTA, old_string: 'x', new_string: 'y' }), resultado('w2', 'String not found', { error: true })]);
  assert.equal(consulta('t3b').hay, true);
  // la escritura de OTRO archivo tampoco
  conversacion('t3c', [...escritura('w1'), validador('v1', `Validar ${RUTA}`), resultado('v1', 'limpio'), ...escritura('w3', '/repo/specs/otra.md')]);
  assert.equal(consulta('t3c').hay, true);
  // reescribirla por la terminal después del validador también deja vieja la constancia
  const heredoc = { ...uso('b1', 'Bash', { command: `cat > specs/story-4.2-cbu-de-los-gestores.md <<'EOF'\n---\nstory: "4.2"\nstatus: draft\n---\nEOF` }), cwd: REPO };
  conversacion('t3d', [...escritura('w1'), validador('v1', `Validar ${RUTA}`), resultado('v1', 'limpio'), heredoc, resultado('b1', '')]);
  assert.equal(consulta('t3d').hay, false, 'heredoc posterior al validador');
  // y el guion del camino sin BMAD, que escribe el archivo y devuelve su ruta
  const guion = { ...uso('b2', 'Bash', { command: 'node story-without-bmad.js write --repo . --answers a.json' }), cwd: REPO };
  conversacion('t3e', [validador('v1', `Validar ${RUTA}`), resultado('v1', 'limpio'), guion, resultado('b2', JSON.stringify({ path: RUTA, story: '4.2' }))]);
  assert.equal(consulta('t3e').hay, false, 'el guion escribió después del validador');
});

test('T4 ValidatorRecord_FueraDeLaCadena_NoCuenta: la llamada y su respuesta agregadas al archivo por fuera no cuentan', () => {
  conversacion('t4', [...escritura('w1')], [validador('v1', `Validar ${RUTA}`), resultado('v1', 'limpio')]);
  assert.equal(consulta('t4').hay, false);
  // sin conversación legible, no hay constancia
  const r = consulta('t4-no-existe');
  assert.equal(r.legible, false);
  assert.equal(r.hay, false);
});

// Claude Code escribe el pedido en la conversación mientras el freno ya corre: el freno puede leerla antes que ese renglón
const fileOf = (sid) => path.join(HOME, '.claude', 'projects', '-repo', `${sid}.jsonl`);
/** Saca de la conversación el renglón del pedido que se juzga y lo devuelve. */
function takeRequest(sid) {
  const lines = fs.readFileSync(fileOf(sid), 'utf8').trimEnd().split('\n');
  const request = lines.pop();
  fs.writeFileSync(fileOf(sid), `${lines.join('\n')}\n`);
  return request;
}
const VALIDATED = [...escritura('w1'), validador('v1', `Validar ${RUTA}`), resultado('v1', 'limpio')];

/** Consulta con el pedido sin escribir. `onRead` corre antes de cada lectura: escribe el pedido en la que elige. */
function withLateRequest(sid, records, onRead) {
  const pok = require(path.join(__dirname, '..', 'lib', 'person-ok.js'));
  const read = pok.leerConversacion;
  conversacion(sid, records);
  const request = takeRequest(sid);
  let reads = 0;
  pok.leerConversacion = (o) => { reads += 1; onRead(reads, request, fileOf(sid)); return read(o); };
  try { return { ...consulta(sid), reads }; } finally { pok.leerConversacion = read; }
}
const onThird = (n, request, file) => { if (n === 3) fs.appendFileSync(file, `${request}\n`); };

test('T10 ValidatorRecord_PedidoQueLlegaTarde_SeEspera: el renglón del pedido aparece después de la primera lectura', () => {
  const late = withLateRequest('t10a', VALIDATED, onThird);
  assert.deepEqual([late.legible, late.hay, late.reads], [true, true, 3]);
  // sin validar, el pedido que llega tarde no abre nada: contesta que no hay, no que no pudo leerlo
  const unvalidated = withLateRequest('t10b', escritura('w1'), onThird);
  assert.deepEqual([unvalidated.legible, unvalidated.hay, unvalidated.requestMissing], [true, false, undefined]);
  // a medio escribir todavía no cuenta: se espera al renglón entero
  const partial = withLateRequest('t10c', VALIDATED, (n, request, file) => {
    if (n === 1) fs.appendFileSync(file, request.slice(0, 40));
    if (n === 3) fs.appendFileSync(file, `${request.slice(40)}\n`);
  });
  assert.deepEqual([partial.legible, partial.hay, partial.reads], [true, true, 3]);
});

test('T11 ValidatorRecord_PedidoQueNoAparece_NoSeSabe: contesta que no encontró el pedido, sin dar por buena la validación que ve', () => {
  conversacion('t11', VALIDATED);
  takeRequest('t11');
  const ask = (extra) => vr.constancia({ sesion: 't11', ruta: RUTA, repoRoot: REPO, home: HOME, pedido: 'toolu_pedido', ...extra });
  const missing = ask({ waitMs: 0 });
  assert.deepEqual([missing.legible, missing.hay, missing.requestMissing], [false, false, true]);
  assert.match(missing.motivo, /pedido/);
  // con espera, la vuelve a leer antes de contestar que no lo encontró
  const pok = require(path.join(__dirname, '..', 'lib', 'person-ok.js'));
  const read = pok.leerConversacion;
  let reads = 0;
  pok.leerConversacion = (o) => { reads += 1; return read(o); };
  try { assert.equal(ask({ waitMs: 120 }).requestMissing, true); } finally { pok.leerConversacion = read; }
  assert.ok(reads > 1, `leyó ${reads} vez`);
  // sin un pedido que buscar, la punta es el último registro
  const withoutId = ask({ pedido: undefined });
  assert.deepEqual([withoutId.hay, withoutId.requestMissing], [true, undefined]);
});

test('T12 ValidatorRecord_PrimerPlanoODeFondo_ValeIgual: con el informe en un mensaje aparte y el pedido escrito tarde, cuenta la respuesta de la llamada de las dos formas', () => {
  // en primer plano la respuesta de la llamada no trae el informe: dice que llegó como mensaje, y el mensaje va después
  const pointer = 'This agent\'s report was delivered to you as a message from "a1" (its SubagentHandback call). Read it there; it is not repeated here.';
  const message = { type: 'attachment', timestamp: hace(1), attachment: { type: 'queued_command', prompt: '<agent-message from="a1">\n[Subagent hand-back] The report follows:\n  Veredicto: limpio\n</agent-message>' } };
  const ack = 'Async agent launched successfully. agentId: a1';
  const call = validador('v1', `Validar ${RUTA}`);
  const late = (sid, records) => { const r = withLateRequest(sid, [...escritura('w1'), ...records], onThird); return [r.legible, r.hay]; };
  assert.deepEqual(late('t12a', [call, resultado('v1', pointer), message]), [true, true], 'en primer plano');
  assert.deepEqual(late('t12b', [call, resultado('v1', ack), message, fin('v1')]), [true, true], 'de fondo');
  // el mensaje solo no es la respuesta de la llamada: sin su resultado, o de fondo sin el aviso de fin, no cuenta
  assert.deepEqual(late('t12c', [call, message]), [true, false], 'sin el resultado de la llamada');
  assert.deepEqual(late('t12d', [call, resultado('v1', ack), message]), [true, false], 'de fondo, sin terminar');
  // y volver a escribir la historia después deja vieja la validación, como siempre
  assert.deepEqual(late('t12e', [call, resultado('v1', pointer), message, ...escritura('w2')]), [true, false], 'reescrita después');
});

/**
 * El informe que un agente entrega, como lo guarda Claude Code: el texto con su marco y, aparte, `origin` con la marca de
 * entrega, el número del agente y el informe. Encolado, o como un mensaje que abre un turno.
 */
function handedBack(agent, report, { opensTurn = false } = {}) {
  const text = `<agent-message from="${agent}">\n[Subagent hand-back] The report follows:\n${report.split('\n').map((l) => `  ${l}`).join('\n')}\n</agent-message>`;
  const origin = { kind: 'peer', from: agent, senderTaskId: agent, body: text, handback: true, handbackReportText: report, name: 'tycon-story-validator' };
  return opensTurn ? { type: 'user', timestamp: hace(1), origin, message: { role: 'user', content: `Another Claude session sent a message:\n${text}` } }
    : { type: 'attachment', timestamp: hace(1), attachment: { type: 'queued_command', prompt: text, origin } };
}

test('T13 ValidatorRecord_QueDijo: el renglón de veredicto de la última validación, llegue como llegue', () => {
  const BLOCKS = 'Falta el archivo que la historia nombra.\n\nVeredicto: hallazgos (VAL-C1, VAL-W6) · bloquea: sí';
  const CLEAN = 'Limpio, 0 hallazgos.\n\nVeredicto: limpio';
  const call = (id) => validador(id, `Validar ${RUTA}`);
  // la respuesta de la llamada que lanzó al agente `agent`: el texto y, aparte, el campo donde la herramienta deja su número
  const answer = (id, agent, text) => ({ ...resultado(id, text), toolUseResult: { agentId: agent } });
  const ack = (id, agent) => answer(id, agent, `Async agent launched successfully.\nagentId: ${agent} (internal ID)`);
  const pointer = (agent) => `This agent's report was delivered to you as a message from "${agent}" (its SubagentHandback call).`;
  const queued = (prompt) => ({ type: 'attachment', timestamp: hace(1), attachment: { type: 'queued_command', prompt } });
  const notice = (id, report) => queued(`<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>completed</status>\n<result>${report}</result>\n</task-notification>`);
  const said = (sid, records) => { conversacion(sid, [...escritura('w1'), ...records]); const r = consulta(sid); return [r.hay, r.bloquea, r.veredicto, r.reglas]; };
  const YES = [true, true, 'hallazgos', ['VAL-C1', 'VAL-W6']];
  const NO = [true, false, 'limpio', []];
  assert.deepEqual(said('t13a', [call('v1'), resultado('v1', BLOCKS)]), YES, 'en la respuesta de la llamada');
  assert.deepEqual(said('t13b', [call('v1'), ack('v1', 'a1'), notice('v1', BLOCKS)]), YES, 'en el aviso de fin');
  assert.deepEqual(said('t13c', [call('v1'), ack('v1', 'a1'), handedBack('a1', BLOCKS), fin('v1')]), YES, 'de fondo, en un mensaje encolado');
  assert.deepEqual(said('t13d', [call('v1'), ack('v1', 'a1'), handedBack('a1', BLOCKS, { opensTurn: true }), fin('v1')]), YES, 'de fondo, en un mensaje que abre un turno');
  assert.deepEqual(said('t13e', [call('v1'), answer('v1', 'a1', pointer('a1')), handedBack('a1', BLOCKS)]), YES, 'en primer plano, en un mensaje');
  // el número de otro agente, escrito adentro del informe, no hace pasar el informe de ese agente por el del validador
  assert.deepEqual(said('t13o', [call('v1'), answer('v1', 'a1', `${pointer('a9')}\n\nagentId: a9\n\n${BLOCKS}`), handedBack('a9', CLEAN)]), YES, 'el número de otro agente en el informe');
  // el mensaje de otro agente no es de esta llamada, y un texto que copia la forma del mensaje no es un informe
  assert.deepEqual(said('t13f', [call('v1'), ack('v1', 'a1'), handedBack('a1', CLEAN), handedBack('a2', BLOCKS), fin('v1')]), NO, 'otro agente');
  assert.deepEqual(said('t13n', [call('v1'), ack('v1', 'a1'), handedBack('a1', BLOCKS), queued(handedBack('a1', CLEAN).attachment.prompt), fin('v1')]), YES, 'una copia del texto');
  // manda la última validación, en los dos sentidos, y dentro de una, lo último que dijo
  assert.deepEqual(said('t13g', [call('v1'), resultado('v1', BLOCKS), call('v2'), resultado('v2', CLEAN)]), NO, 'la segunda no bloquea');
  assert.deepEqual(said('t13h', [call('v1'), resultado('v1', CLEAN), call('v2'), resultado('v2', BLOCKS)]), YES, 'la segunda bloquea');
  assert.deepEqual(said('t13i', [call('v1'), ack('v1', 'a1'), handedBack('a1', BLOCKS), fin('v1'), handedBack('a1', CLEAN)]), NO, 'el mismo agente, preguntado otra vez');
  // una validación de antes de la última escritura no cuenta, diga lo que diga
  assert.deepEqual(said('t13j', [call('v1'), resultado('v1', BLOCKS), ...escritura('w2')]).slice(0, 2), [false, null], 'reescrita después');
  // avisos que no bloquean, y tres informes de los que no se lee si algo bloquea: corrió, y `bloquea` queda en null
  assert.deepEqual(said('t13k', [call('v1'), resultado('v1', 'Veredicto: hallazgos (VAL-W6) · bloquea: no')]), [true, false, 'hallazgos', ['VAL-W6']]);
  assert.deepEqual(said('t13l', [call('v1'), resultado('v1', 'Todo bien, sin nada que marcar.')]), [true, null, 'sin_veredicto', []]);
  assert.deepEqual(said('t13m', [call('v1'), resultado('v1', 'Veredicto: limpio (VAL-W6)')]), [true, null, 'inconsistente', ['VAL-W6']]);
  assert.deepEqual(said('t13p', [call('v1'), resultado('v1', 'Veredicto: hallazgos (VAL-W6)')]), [true, null, 'hallazgos', ['VAL-W6']]);
});

test('T5 ValidatorRecord_RutaComoLaNombraElAgente: absoluta, relativa al repo, con ~ o sólo el nombre', () => {
  for (const [sid, nombre] of [['t5a', RUTA], ['t5b', 'specs/story-4.2-cbu-de-los-gestores.md'], ['t5c', 'story-4.2-cbu-de-los-gestores.md']]) {
    conversacion(sid, [...escritura('w1'), validador('v1', `Validar la story en \`${nombre}\`.`), resultado('v1', 'limpio')]);
    assert.equal(consulta(sid).hay, true, nombre);
  }
  const enHome = path.join(HOME, 'repo', 'specs', 'story-4.2-x.md');
  conversacion('t5d', [...escritura('w1', enHome), validador('v1', 'Validar ~/repo/specs/story-4.2-x.md'), resultado('v1', 'limpio')]);
  assert.equal(vr.constancia({ sesion: 't5d', ruta: enHome, repoRoot: path.join(HOME, 'repo'), home: HOME, pedido: 'toolu_pedido' }).hay, true);
  // otro archivo con un nombre que contiene al de la historia no es la historia
  conversacion('t5e', [...escritura('w1'), validador('v1', 'Validar specs/story-4.2-cbu-de-los-gestores.md.bak'), resultado('v1', 'limpio')]);
  assert.equal(consulta('t5e').hay, false);
});

// Los destinos de un comando salen de una parte del freno de escrituras (lib/bash-gate-scripts.js), sin cargar el freno
// entero (on-bash-write-gate.js). Lo que daba cargarlo se conserva: el registro de lo que sus partes atrapan y callan, y
// el motivo cuando falta una parte. Cada caso corre en un proceso propio, con una casa de prueba.
const { spawnSync } = require('child_process');
const LIB = path.join(__dirname, '..', 'lib');
const GATE = path.join(__dirname, '..', 'on-bash-write-gate.js');
const { casaDePrueba } = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));
function inChild(code) {
  const casa = casaDePrueba('vrec-hijo');
  try {
    const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', env: casa.env, timeout: 30000, windowsHide: true });
    assert.strictEqual(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  } finally { casa.limpiar(); }
}
// lo que una falla callada deja en el registro de la casa: el primer renglón, sin la hora
const LOGGED = `const net = require(${JSON.stringify(path.join(LIB, 'bash-gate-net.js'))});
net.logHookError(new Error('falla de prueba'));
const sd = require(${JSON.stringify(path.join(LIB, 'state-dir.js'))}).stateDir(require('os').homedir());
let logged = null; try { logged = require('fs').readFileSync(require('path').join(sd, 'hook-errors.log'), 'utf8').split('\\n')[0].replace(/^\\[[^\\]]+\\]/, '[hora]'); } catch (_) { logged = null; }`;

test('T6 ValidatorRecord_DestinosSinElFreno: cargado solo, da los destinos sin cargar el freno entero', () => {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(HOME, 'cwd-')));
  const r = inChild(`const vr = require(${JSON.stringify(path.join(LIB, 'validator-record.js'))});
const out = vr.escritosPorTerminal('echo x > a.txt', ${JSON.stringify(cwd)});
process.stdout.write(JSON.stringify({ out, gate: Object.keys(require.cache).includes(${JSON.stringify(GATE)}) }));`);
  assert.deepStrictEqual(r.out, [path.join(cwd, 'a.txt')]);
  assert.strictEqual(r.gate, false, 'el freno entero no se carga');
});

test('T7 ValidatorRecord_FallaCallada_MismoRegistroQueElFreno: lo que una parte calla queda en hook-errors.log, igual que con el freno', () => {
  const viaRecord = inChild(`require(${JSON.stringify(path.join(LIB, 'validator-record.js'))}).escritosPorTerminal('true', process.cwd());
${LOGGED}
process.stdout.write(JSON.stringify({ logged }));`);
  const viaGate = inChild(`require(${JSON.stringify(GATE)});
${LOGGED}
process.stdout.write(JSON.stringify({ logged }));`);
  assert.match(String(viaGate.logged), /^\[hora\] on-bash-write-gate falla atrapada: Error: falla de prueba$/, 'el renglón del freno');
  assert.strictEqual(viaRecord.logged, viaGate.logged, 'el mismo renglón por los dos caminos');
});

test('T8 ValidatorRecord_RegistroDelFreno_NoLoPisa: si el freno ya conectó su registro, queda el suyo', () => {
  const r = inChild(`const seen = []; require(${JSON.stringify(path.join(LIB, 'bash-gate-net.js'))}).usarRegistro((e) => seen.push(e.message));
require(${JSON.stringify(path.join(LIB, 'validator-record.js'))}).escritosPorTerminal('true', process.cwd());
${LOGGED}
process.stdout.write(JSON.stringify({ seen, logged }));`);
  assert.deepStrictEqual(r.seen, ['falla de prueba']);
  assert.strictEqual(r.logged, null, 'no escribió por su cuenta');
});

test('T9 ValidatorRecord_FaltaUnaParte_MismoMotivoQueElFreno: «reinstalá el arnés», como al cargar el freno', () => {
  // la copia tiene la forma del arnés (la skill y el `scripts/lib` de la raíz, donde vive el lector de textos que el freno
  // carga al lado): así la única parte que falta es la que la prueba saca
  const arbol = fs.mkdtempSync(path.join(HOME, 'arbol-'));
  const copy = path.join(arbol, 'skills', 'tycon-pipeline', 'scripts');
  const scripts = path.join(__dirname, '..');
  fs.cpSync(scripts, copy, { recursive: true, filter: (s) => !/[\\/]tests([\\/]|$)/.test(s.slice(scripts.length)) && path.basename(s) !== 'bash-gate-scripts.js' });
  const raizLib = path.join(scripts, '..', '..', '..', 'scripts', 'lib');
  fs.cpSync(raizLib, path.join(arbol, 'scripts', 'lib'), { recursive: true, filter: (s) => !/[\\/]tests([\\/]|$)/.test(s.slice(raizLib.length)) });
  const reason = (code) => inChild(`let reason = null; try { ${code} } catch (e) { reason = e.message; } process.stdout.write(JSON.stringify({ reason }));`).reason;
  const viaRecord = reason(`require(${JSON.stringify(path.join(copy, 'lib', 'validator-record.js'))}).escritosPorTerminal('echo x > a.txt', process.cwd());`);
  const viaGate = reason(`require(${JSON.stringify(path.join(copy, 'on-bash-write-gate.js'))});`);
  assert.match(String(viaGate), /reinstalá el arnés/);
  assert.strictEqual(viaRecord, viaGate);
});
