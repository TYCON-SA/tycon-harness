'use strict';
/**
 * no-terminal-offer.test.js — T-453: los textos que lee una sesión no le ofrecen la terminal del dueño como salida.
 *
 * El dueño recibía comandos de terminal porque las negativas de los frenos los traían armados, y la sesión (o la
 * coordinadora) se los pasaba. La terminal queda para lo que no tiene cuadro: la emergencia, Codex y la consola
 * PowerShell de Windows. Lo demás sale por un cuadro, y el aviso de la coordinadora dice cuándo se le pasó un comando
 * de firma por terminal al dueño.
 *
 * Todo en proceso, con una casa de prueba por caso: nada lee ni escribe la casa real.
 *
 * stable-data: T8 lee el reloj sólo para medir cuánto tarda la cita de un renglón larguísimo; no compara fechas.
 */
require('./lib/without-team-profile.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const ow = require('../lib/owner-window.js');
const ad = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'autonomy-decision.js'));
const TO = require('../lib/terminal-offer.js');
// las rutas de Windows dentro de un comando, con `/` como las escribe un agente (bash se come cada `\` sin comillas)
const { sh } = require('./lib/shell-path.js');

// dentro del texto de un comando de consola: en Windows, con `/` (lib/shell-path.js)
const MARKER = require('./lib/shell-path.js').shellPath(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'marker.js'));
const AHORA = Date.parse('2026-12-04T13:00:00Z');
const INICIO = 'Fri Dec  4 10:00:00 2026';
const BASE = [{ pid: 1, ppid: 0, inicio: 'Thu Dec  3 08:00:00 2026', comando: '/sbin/launchd' }];
const ARBOL = [...BASE, { pid: 100, ppid: 1, inicio: INICIO, comando: '/Applications/x/native-binary/claude --output-format stream-json --verbose' },
  { pid: 200, ppid: 100, inicio: INICIO, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
  { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/scripts/lib/owner-window.js gate' }];

function casaNueva(t) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'no-terminal-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  fs.mkdirSync(path.join(casa, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  return casa;
}
const pedir = (casa, command, extra = {}) => ow.decidir({
  evento: { session_id: 'ses-a', tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, permission_mode: 'default', ...extra },
  // el árbol tiene la forma de Mac: se juzga con sus reglas en cualquier máquina
  escapes: [], arbol: ARBOL, pid: 201, casa, ahora: AHORA, plataforma: 'darwin', delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }),
  tramite: () => ({ ok: false, motivo: null }), clasificar: () => null, comprobar: () => null,
});

// 🔴 Falla con: la negativa por una forma mal escrita trae el comando de la terminal, y la sesión se lo pasa al dueño
test('T1 Ventana_NegativaPorLaForma_SinTerminal_Codex_ConTerminal @T-453', (t) => {
  const casa = casaNueva(t);
  for (const cmd of [sh`node ${MARKER} waive-critical --rule SEC-C1 --reason "x" --quote "dale"`, sh`node ${MARKER} mark-tested --acs 1 --relayed-by coord`]) {
    const r = pedir(casa, cmd);
    assert.strictEqual(r.decision, 'deny', cmd);
    assert.doesNotMatch(r.texto, /terminal/i, r.texto);
  }
  // Codex no tiene cuadro: ahí la terminal sigue
  const codex = pedir(casa, sh`node ${MARKER} waive-critical --rule SEC-C1 --reason "x"`, { turn_id: 'turn-1' });
  assert.strictEqual(codex.decision, 'deny');
  assert.match(codex.texto, /terminal/);
});

// 🔴 Falla con: la detención del modo autónomo le dice a la sesión «o su terminal» y el comando --terminal
test('T2 Autonomia_TextoDelBloqueo_SinTerminal @T-453', () => {
  const terminal = ad.comandoDeLaTerminal(MARKER, 'ses-a');
  for (const anotado of [{ ok: true, id: 'f-1' }, { ok: false, motivo: 'la lista de firmas está apagada' }, null]) {
    const texto = ad.textoDelBloqueo({ anotado, terminal });
    assert.doesNotMatch(texto, /terminal/i, texto);
    assert.match(texto, /click/);
  }
});

// 🔴 Falla con: no hay quién reconozca un comando de firma por terminal en lo que la coordinadora le escribe al dueño
test('T3 Ofertas_ReconoceLasFormasDeFirmarEnLaTerminal @T-453', () => {
  for (const s of [`node ${MARKER} resume-autonomy --terminal --for-session abc`, 'bash ~/.tycon/harness/scripts/ci/run-base-controls.sh approve --root /x --file a --rev b',
    // la constancia de controles por su entrada de node, la forma con que se pide en Windows
    "node 'C:/Users/x/.tycon/harness/scripts/ci/run-base-controls-window.js' approve --root /x --file a --rev b",
    'node harness.js sign adversarial-skip --reason x', 'corré `marker.js waive-critical --rule X --reason y --terminal`']) {
    assert.ok(TO.ofertas(s).length > 0, s);
  }
  // la emergencia, la contraseña del Mac y un texto que sólo nombra la palabra no cuentan
  for (const s of ['node harness.js sign emergency --reason x --request 3', 'open ~/.tycon/harness/scripts/production/install-guard.command',
    'la terminal queda para la emergencia', 'en tu terminal no hace falta nada']) {
    assert.deepStrictEqual(TO.ofertas(s), [], s);
  }
});

function transcripcion(casa, renglones) {
  const ruta = path.join(casa, 't.jsonl');
  fs.writeFileSync(ruta, `${renglones.map((r) => JSON.stringify(r)).join('\n')}\n`);
  return ruta;
}
const deLaPersona = (texto, ts) => ({ type: 'user', timestamp: ts, origin: { kind: 'human' }, message: { role: 'user', content: texto } });
const delAgente = (content, ts) => ({ type: 'assistant', timestamp: ts, message: { role: 'assistant', content } });

// 🔴 Falla con: la coordinadora le pasa al dueño un comando de terminal y nadie se entera
test('T4 Aviso_LaCoordinadoraLePasoUnComandoAlDueno @T-453', (t) => {
  const casa = casaNueva(t);
  const ruta = transcripcion(casa, [
    deLaPersona('¿qué falta?', '2026-12-04T12:00:00Z'),
    delAgente([{ type: 'text', text: `Falta tu firma: corré en tu terminal node ${MARKER} resume-autonomy --terminal --for-session abc` }], '2026-12-04T12:00:05Z'),
  ]);
  const a = TO.aviso({ transcript: ruta, prompt: 'ok' });
  assert.ok(a, 'avisa');
  assert.match(a, /comando de firma por terminal/);
  assert.match(a, /resume-autonomy/);
  // por el canal de avisos también cuenta
  const porAviso = transcripcion(casa, [
    deLaPersona('¿qué falta?', '2026-12-04T12:00:00Z'),
    delAgente([{ type: 'tool_use', id: 'x', name: 'mcp__plugin_telegram_telegram__reply', input: { chat_id: '1', text: 'firmá: bash run-base-controls.sh approve --root /x --terminal' } }], '2026-12-04T12:00:05Z'),
  ]);
  assert.match(TO.aviso({ transcript: porAviso, prompt: 'ok' }) || '', /run-base-controls/);
  // un turno sin comandos, o uno anterior al último mensaje de la persona, calla
  const limpio = transcripcion(casa, [
    delAgente([{ type: 'text', text: `node ${MARKER} resume-autonomy --terminal` }], '2026-12-04T11:00:00Z'),
    deLaPersona('¿qué falta?', '2026-12-04T12:00:00Z'),
    delAgente([{ type: 'text', text: 'Falta tu click en el cuadro.' }], '2026-12-04T12:00:05Z'),
  ]);
  assert.strictEqual(TO.aviso({ transcript: limpio, prompt: 'ok' }), null);
  // sin transcripción legible, calla (no inventa)
  assert.strictEqual(TO.aviso({ transcript: path.join(casa, 'no-esta.jsonl'), prompt: 'ok' }), null);
});

// 🔴 Falla con: una sesión le manda a la coordinadora un comando de terminal para el dueño y se reenvía sin más
test('T5 Aviso_UnaSesionLeMandaUnComandoALaCoordinadora @T-453', () => {
  const prompt = `<cross-session-message from="uds:/tmp/x.sock" from-name="Acme1">Falta la firma del dueño: node ${MARKER} resume-autonomy --terminal --for-session abc</cross-session-message>`;
  const a = TO.aviso({ transcript: null, prompt });
  assert.ok(a);
  assert.match(a, /Acme1/);
  assert.match(a, /no se lo reenvíes/);
  // un mensaje de la persona que nombra un comando no es un reenvío
  assert.strictEqual(TO.aviso({ transcript: null, prompt: `¿qué hace ${MARKER} resume-autonomy --terminal?` }), null);
});

// 🔴 Falla con (tanda 4): el cartel de una firma sobre un archivo le da a la sesión la forma de la terminal, y la sesión
//    se la pasa al dueño. Va sólo en Windows, donde el click no siempre se puede comprobar
test('T6 FormasDeFirmar_SinTerminal_FueraDeWindows @T-453', () => {
  for (const firma of ['ALLOW_DOD_EVIDENCE_WRITE', 'dod_runtime_exempt', 'story-skill-bypass']) {
    for (const sesion of ['ses-a', null]) {
      const f = ow.formasDeFirmar(firma, '/r/specs/story-9.99.md', sesion, { plataforma: 'darwin' });
      assert.doesNotMatch(f.renglones.join('\n'), /terminal/i, `${firma} ${sesion}: ${f.renglones.join(' | ')}`);
      assert.match(f.renglones[0], /cuadro/, 'dice el cuadro');
      assert.match(f.renglonTerminal, /terminal/, 'la forma de la terminal queda aparte, para quien la necesite');
      const win = ow.formasDeFirmar(firma, '/r/specs/story-9.99.md', sesion, { plataforma: 'win32' });
      assert.ok(win.renglones.includes(win.renglonTerminal), `${firma} ${sesion}: en Windows va la terminal`);
    }
  }
});

// 🔴 Falla con (T-466): `coordination.js signature` escribiendo el archivo de doble clic para cualquier comando. La firma
//    de los controles o la vuelta a la autonomía tienen su cuadro: el archivo le volvía a dar al dueño la terminal
test('T7 Signature_SoloEmergenciaYContrasena @T-466: por la terminal van la emergencia y lo que pide la contraseña; lo demás se niega sin escribir ni imprimir', (t) => {
  const C = require('../tools/coordination.js');
  const casa = casaNueva(t);
  const arnes = path.join(casa, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), '{}');
  const carpeta = path.join(casa, 'firmas');
  const conCarpeta = (si) => fs.writeFileSync(path.join(casa, '.claude', 'tycon.json'), JSON.stringify(si ? { coordination: { owner_folder: carpeta } } : {}));
  const base = { home: casa, arnes, env: {}, now: AHORA, kind: 'install-guard', title: 'Firmar', cwd: casa };
  conCarpeta(true);
  for (const command of [
    ['bash', 'scripts/ci/run-base-controls.sh', 'approve', '--root', casa, '--entries', '[]'],
    ['node', MARKER, 'resume-autonomy', '--terminal'],
    ['node', 'a.js'],
  ]) {
    const r = C.signature({ ...base, command });
    assert.strictEqual(r.wrote, false, `${command.join(' ')}: ${r.message}`);
    assert.ok(!r.printed, `${command.join(' ')}: tampoco se imprime para el chat`);
    assert.match(r.message, /no va por la terminal/);
    assert.match(r.message, /owner-next/);
  }
  assert.ok(!fs.existsSync(carpeta) || fs.readdirSync(carpeta).length === 0, 'no quedó ningún archivo');
  // sin carpeta de firmas tampoco: un comando que no va por la terminal no se imprime para el chat
  conCarpeta(false);
  const sinCarpeta = C.signature({ ...base, command: ['node', 'a.js'] });
  assert.ok(!sinCarpeta.printed && !sinCarpeta.wrote, sinCarpeta.message);
  // la emergencia y lo que pide la contraseña sí
  conCarpeta(true);
  const emergencia = C.signature({ ...base, kind: 'emergency', command: ['node', 'scripts/tools/harness.js', 'sign', 'emergency', '--reason', 'x'] });
  assert.strictEqual(emergencia.wrote, true, emergencia.message);
  const clave = C.signature({ ...base, command: ['sudo', 'bash', 'install-guard.sh'] });
  assert.strictEqual(clave.wrote, true, clave.message);
  assert.strictEqual(fs.readdirSync(carpeta).length, 2);
});

// T8 Ofertas_RutaLarga_LaCitaNombraLaFirma
// 🔴 Falla con: la cita del comando se corta a 120 letras empezando por la ruta entera del guion. Con una ruta larga (una
//    copia en una carpeta temporal honda) la cita queda en «…/marker.js res» y no dice qué firma es: el aviso no sirve,
//    y T4 pasa o falla según dónde esté la copia. El guion se cita por su nombre, sin sus carpetas.
test('T8 Ofertas_RutaLarga_LaCitaNombraLaFirma', (t) => {
  const honda = path.join(path.sep, 'x'.repeat(80), 'y'.repeat(80), 'skills', 'tycon-pipeline', 'scripts', 'marker.js');
  for (const comando of [`node ${honda} resume-autonomy --terminal --for-session abc`, `node "${honda}" resume-autonomy --terminal`]) {
    const [cita] = TO.ofertas(comando);
    assert.ok(cita, `reconoce: ${comando.slice(0, 40)}…`);
    assert.match(cita, /^marker\.js resume-autonomy --terminal/, cita);
    assert.ok(cita.length <= 120, `cortada a 120 letras: ${cita.length}`);
  }
  // sólo el guion del principio pierde sus carpetas: una dirección o una ruta en un argumento quedan como están
  const [conDireccion] = TO.ofertas(`node /a/b/tool.js --url https://example.com/a/b.js --note si/no.sh --terminal`);
  assert.strictEqual(conDireccion, 'tool.js --url https://example.com/a/b.js --note si/no.sh --terminal');
  // un renglón larguísimo (un aviso que va como JSON en un solo renglón) no vuelve lento el recorte
  const desde = Date.now();
  const [larga] = TO.ofertas(`node /a/tool.js ${'a/'.repeat(40000)} --terminal`);
  assert.ok(larga && larga.startsWith('tool.js '), larga);
  assert.ok(Date.now() - desde < 1000, `tardó ${Date.now() - desde} ms`);
  const casa = casaNueva(t);
  const ruta = transcripcion(casa, [
    deLaPersona('¿qué falta?', '2026-12-04T12:00:00Z'),
    delAgente([{ type: 'text', text: `corré node ${honda} resume-autonomy --terminal --for-session abc` }], '2026-12-04T12:00:05Z'),
  ]);
  assert.match(TO.aviso({ transcript: ruta, prompt: 'ok' }) || '', /«marker\.js resume-autonomy --terminal/);
});
