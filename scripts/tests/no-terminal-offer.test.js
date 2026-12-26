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
test('T6 FormasDeFirmar_SinTerminal_TampocoEnWindows @T-453', () => {
  for (const firma of ['ALLOW_DOD_EVIDENCE_WRITE', 'dod_runtime_exempt', 'story-skill-bypass']) {
    for (const sesion of ['ses-a', null]) {
      const f = ow.formasDeFirmar(firma, '/r/specs/story-9.99.md', sesion, { plataforma: 'darwin' });
      assert.doesNotMatch(f.renglones.join('\n'), /terminal/i, `${firma} ${sesion}: ${f.renglones.join(' | ')}`);
      assert.match(f.renglones[0], /cuadro/, 'dice el cuadro');
      assert.match(f.renglonTerminal, /terminal/, 'la forma de la terminal queda aparte, para quien la necesite');
      // tampoco en Windows: el click que no se comprueba vuelve a dar el cuadro (decisión 285)
      const win = ow.formasDeFirmar(firma, '/r/specs/story-9.99.md', sesion, { plataforma: 'win32' });
      assert.doesNotMatch(win.renglones.join('\n'), /terminal/i, `${firma} ${sesion}: en Windows tampoco va la terminal`);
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

// ── Decisión 285: nadie aprueba por terminal ─────────────────────────────────────────────────────────────────────────

const CW = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'critical-waivers.js'));
const RC = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'reported-criticals.js'));
const GR = require('../lib/guard-record.js');
const W_BIN = 'C:\\Program Files\\Git\\bin\\bash.exe';
const pedirEnWindows = (casa, command, { tool = 'Bash', gitBash = () => ({ path: W_BIN }), arbol = ARBOL, aprobacion, ahora = AHORA, extra = {}, escapes = [] } = {}) => ow.decidir({
  evento: { session_id: 'ses-a', tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command }, permission_mode: 'default', cwd: casa, ...extra },
  escapes, arbol, pid: 201, casa, ahora, plataforma: 'win32', gitBash, env: {}, lanzarAviso: () => {}, topes: { delegado: 5, maximo: 8 },
  aprobaciones: { buscar: () => aprobacion || { ok: false, motivo: 'no hay un click en el cuadro ni un «aprobado» tuyo sin usar' }, consumir: () => ({ ok: true }), devolver: () => {}, coordinadoraConfirmada: () => null },
  delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }), tramite: () => ({ ok: false, motivo: null }), huellaDeLaMaquina: () => ({ huella: 'maquina-de-prueba' }),
  clasificar: () => null, comprobar: () => null, aprobador: () => ({ label: 'Lo aprueba el dueño' }),
});

// 🔴 Falla con: un cartel de exención, de revisor sin reporte o de vuelta extra vuelve a dar la forma de la terminal
test('T9 Carteles_SinTerminal_Decision285', () => {
  for (const sesion of ['ses-a', undefined]) {
    const caminos = CW.caminos({ marker: 'marker.js', ruleId: 'SEC-C1', file: 'src/a.js', sesion }).join('\n');
    assert.doesNotMatch(caminos, /terminal/i, caminos);
    const r = { problemas: [{ tipo: 'sin-reporte', advisor: 'tycon-plugin-security-basics', iter: 1, pedido: true, texto: 'no pude leer lo que reportó' }] };
    const sinReporte = RC.renglones(r, { marker: 'marker.js', sesion }).join('\n');
    assert.doesNotMatch(sinReporte, /terminal/i, sinReporte);
  }
  // los textos fijos que no se arman en una función de prueba: en su fuente, ninguno ofrece --terminal
  const fuente = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
  const PAC = fuente('skills/tycon-pipeline/scripts/lib/pipeline-advisor-context.js');
  assert.doesNotMatch(PAC, /en su terminal con --terminal|o en su terminal|en su terminal \(--terminal\)|o con --terminal\)/);
  assert.doesNotMatch(fuente('scripts/hooks/safety-guard-pre.sh'), /o lo firma ella en su terminal/);
  // el cartel de una firma del click del dueño no niega la delegación que el modo suspendido sí da
  assert.doesNotMatch(fuente('scripts/lib/owner-window-rules.js'), /no la ventana ni la delegación/);
});

// 🔴 Falla con: un click de Windows que no se pudo comprobar da la terminal, o la espera la pasa a la coordinadora, o la
//    causa se anota en cada negativa
test('T10 Windows_ClickSinComprobar_CuadroTresVeces_EsperaSinTerminalNiCoordinadora_UnaVez', (t) => {
  const casa = casaNueva(t);
  fs.writeFileSync(path.join(casa, '.claude', '.tycon-pipeline', 'active', 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', storyPath: '/r/specs/story-9.99.md' }));
  const PLAN = sh`node ${MARKER} complete-step approve-plan --approved "dale"`;
  const vistas = [0, 1, 2, 3, 4, 5].map((i) => pedirEnWindows(casa, PLAN, { ahora: AHORA + i * 60000 }));
  for (const r of vistas) {
    assert.strictEqual(r.decision, 'deny', r.texto);
    assert.doesNotMatch(r.texto, /--terminal|--for-session|en su terminal|en tu terminal/, r.texto);
    // ninguna firma de la persona pasa a la coordinadora: la negativa no lleva vía ni relevo
    assert.strictEqual(r.via, undefined);
    assert.strictEqual(r.relevo, undefined);
  }
  for (const r of vistas.slice(0, 3)) assert.match(r.texto, /mostrale AskUserQuestion/);
  for (const r of vistas.slice(3)) assert.match(r.texto, /queda esperando la firma: no se firma por la terminal ni la da la coordinadora/);
  // la falla se anota una sola vez
  assert.deepStrictEqual(vistas.map((r) => r.motivo || null), [null, null, null, 'click-sin-anotar', null, null]);
});

// 🔴 Falla con: en los cuatro casos sin click, la terminal va antes de lo que la evita, o la causa no viaja
test('T11 Windows_SinClickPosible_PrimeroLoQueLoEvita_LaTerminalAlFinal_ConSuCausa', (t) => {
  const casa = casaNueva(t);
  const PLAN = sh`node ${MARKER} complete-step approve-plan --approved "dale"`;
  const antes = (texto, evita) => {
    const i = texto.search(evita);
    const j = texto.indexOf('terminal');
    assert.ok(i >= 0, `falta lo que lo evita: ${texto}`);
    assert.ok(j < 0 || i < j, `la terminal va después: ${texto}`);
  };
  const ps = pedirEnWindows(casa, PLAN, { tool: 'PowerShell' });
  assert.strictEqual(ps.motivo, 'consola-powershell', ps.texto);
  antes(ps.texto, /por la consola Bash de la herramienta/);
  assert.match(ps.texto, /como último recurso/);
  const sinGit = pedirEnWindows(casa, PLAN, { tool: 'PowerShell', gitBash: () => ({ path: null, reason: 'no está' }) });
  assert.strictEqual(sinGit.motivo, 'sin-git-bash', sinGit.texto);
  antes(sinGit.texto, /instale Git para Windows/);
  const sinArbol = pedirEnWindows(casa, PLAN, { arbol: null });
  assert.strictEqual(sinArbol.motivo, 'procesos-ilegibles', sinArbol.texto);
  antes(sinArbol.texto, /menos cargada/);
  const sinHerramienta = pedirEnWindows(casa, PLAN, { arbol: [...BASE, { pid: 200, ppid: 1, inicio: INICIO, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' }, { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/scripts/lib/owner-window.js gate' }] });
  assert.strictEqual(sinHerramienta.motivo, 'sin-herramienta', sinHerramienta.texto);
  // lo que en Windows no pasa por la pestaña (un escape por variable, un guion de consola) tampoco tiene click que se
  // pueda comprobar: niega con su causa. El escape, de punta a punta por `decidir`; los dos, por la regla
  const escape = pedirEnWindows(casa, 'TYCON_STORY_REVIEW=0 git status', { escapes: ['escape:TYCON_STORY_REVIEW'] });
  assert.strictEqual(escape.decision, 'deny', escape.texto);
  assert.strictEqual(escape.motivo, 'escape-en-windows', escape.texto);
  const R = require('../lib/owner-window-rules.js').REGLAS;
  for (const [texto, causa] of [['escape', 'escape-en-windows'], ['guion', 'guion-en-windows']]) {
    const motivo = ow.noPasaEnWindows(texto === 'escape' ? { escapes: ['escape:TYCON_STORY_REVIEW'] } : { palabras: ['scripts/x/y.sh', 'approve'] });
    const r = R.soloPorTerminalEnWindows({ porQueNoPasa: () => motivo, anotar: () => {} });
    assert.strictEqual(r.motivo, causa, motivo);
    assert.ok(GR.CAUSAS_SIN_CLICK.includes(r.motivo), `${causa} está en la lista cerrada`);
  }
  // Codex, la única excepción: la terminal, sin causa de click (no hay cuadro)
  const codex = pedirEnWindows(casa, PLAN, { extra: { turn_id: 'turn-1' } });
  assert.match(codex.texto, /desde una sesión de Claude Code\. Esta firma se da en tu terminal/);
  assert.strictEqual(codex.motivo, undefined);
});

// 🔴 Falla con: la causa sale de la lista cerrada del registro, o el freno no la anota en lugar del motivo de siempre
// 🔴 Falla con: un «no hay click» de las aprobaciones anotado como un click que no valió. Cada frase de «no hay un click»
//    que da owner-approvals.js (también las que dicen «del dueño») es un click sin anotar; se leen del archivo, así una
//    frase nueva entra sola
test('T12b Registro_SinClickAnotado_SeAnotaComoTal_EnTodasSusFrases', () => {
  const { causaDelClick } = require('../lib/owner-window-rules.js');
  const texto = fs.readFileSync(path.join(RAIZ, 'scripts', 'lib', 'owner-approvals.js'), 'utf8');
  const frases = [...texto.matchAll(/'(no hay un click[^']*)'/g)].map((m) => m[1]);
  assert.ok(frases.length >= 4, `las frases de «no hay un click»: ${frases.length}`);
  // «el click reciente es de otra firma»: hubo un click, y no vale para ésta
  for (const f of frases) assert.strictEqual(causaDelClick(false, f), /es de otra firma/.test(f) ? 'click-que-no-vale' : 'click-sin-anotar', f);
  assert.strictEqual(causaDelClick(true, frases[0]), 'click-sin-leer');
});

test('T12 Registro_LaCausaEsDeLaListaCerrada_YVaEnElLugarDelMotivo', (t) => {
  assert.deepStrictEqual([...GR.CAUSAS_SIN_CLICK].sort(), ['click-que-no-vale', 'click-sin-anotar', 'click-sin-leer', 'consola-powershell', 'escape-en-windows', 'guion-en-windows', 'procesos-ilegibles', 'sin-git-bash', 'sin-herramienta']);
  const casa = casaNueva(t);
  for (const regla of ['ESC-C3', 'ESC-C1', 'GIT-C5']) {
    for (const motivo of GR.CAUSAS_SIN_CLICK) assert.strictEqual(GR.anotar({ freno: 'safety-guard', regla, veredicto: 'bloqueo', cmd: 'x', home: casa, motivo }).escrito, true);
  }
  const lineas = fs.readFileSync(path.join(require('../setup/harness/tycon-home.js').stateDir(casa), 'frenos.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.strictEqual(lineas.filter((l) => GR.CAUSAS_SIN_CLICK.includes(l.motivo)).length, 3 * GR.CAUSAS_SIN_CLICK.length, 'cada causa se anota');
  // un código que no es de la lista no se anota
  GR.anotar({ freno: 'safety-guard', regla: 'ESC-C3', veredicto: 'bloqueo', cmd: 'x', home: casa, motivo: 'otra-cosa' });
  const ultima = JSON.parse(fs.readFileSync(path.join(require('../setup/harness/tycon-home.js').stateDir(casa), 'frenos.jsonl'), 'utf8').trim().split('\n').pop());
  assert.strictEqual(ultima.motivo, undefined);
  // el freno lee `motivo=` de la ventana y lo pone en el lugar del motivo de la negativa
  const shTexto = fs.readFileSync(path.join(RAIZ, 'scripts', 'hooks', 'safety-guard-pre.sh'), 'utf8');
  assert.match(shTexto, /motivo=\*\) OW_MOTIVO="\$\{k#motivo=\}"/);
  assert.match(shTexto, /BLOCK_MOTIVO="\$\{OW_MOTIVO:-firma-fuera-de-la-ventana\}"/);
});

// Dónde se busca: los carteles y las ayudas del arnés (su código, sin pruebas ni datos de prueba) y lo que lee una sesión
// para firmar (los pasos del pipeline, su SKILL.md, las guías y los agentes)
const DONDE = ['scripts', 'skills/tycon-pipeline', 'guides', 'agents'];
const FUERA = /(^|\/)(tests?|fixtures|node_modules|controls-bench|capturas)(\/|$)|\.test\.|(^|\/)docs\//;
const EXTENSIONES = /\.(js|cjs|mjs|sh|ps1|md)$/;
// la oferta: «o … en/desde/por su terminal», «o con --terminal», «O en tu terminal: …». Nombrar la terminal no cuenta
const OFERTA = [
  /(?:^|[^\p{L}])[oO],? (?:\p{L}+ ){0,3}(?:en|desde|por) (?:su|tu) terminal/u,
  // «o su terminal», «o la terminal de una persona», «o --terminal», con o sin «con»
  /(?:^|[^\p{L}])[oO],? (?:su|tu|la) terminal/u,
  /(?:^|[^\p{L}])[oO],? (?:con )?`?--terminal/u,
  // las guías en inglés
  /\b[oO]r,? (?:\w+ ){0,3}(?:at|in|from) (?:their|your|the owner's|the person's) (?:own )?terminal/,
  /\b[oO]r (?:with )?`?--terminal/,
  /\b(?:click|window|box) or (?:\w+ ){0,2}terminal/,
  // el comando de la terminal como un renglón más del cartel: «en su terminal: <comando>»
  /(?:en|desde) (?:su|tu) terminal: *(?:`|\$\{|node |bash |harness|marker)/,
  /(?:at|in|from) (?:their|your) terminal: *(?:`|\$\{|node |bash |harness|marker)/,
  // la terminal «como último recurso»: sólo donde el click no se puede comprobar, y cada lugar escrito abajo
  /(?:último recurso|last resort)[^.]{0,120}terminal|terminal[^.]{0,60}(?:último recurso|last resort)/i,
  // la terminal con artículo («o en la terminal del dueño») y como rótulo de una forma («<comando> (en la terminal)»),
  // y la que «queda» cuando el click no vale
  /(?:^|[^\p{L}])[oO],? en la terminal(?! desde)/u,
  /\b[oO]r,? in the (?:owner's |person's )?terminal(?! the tool)/,
  /\((?:en|desde) (?:la|su|tu) terminal\)|\((?:in|at|from) (?:the|their|your) terminal\)/,
  /queda (?:la|su|tu) terminal/,
];
// lo que el mismo renglón dice que es para Codex, antes de nombrar la terminal: Codex no tiene cuadro (decisión 285)
const PARA_CODEX = /Codex[^.;]{0,60}(?:en|desde|por|at|in|from) (?:su|tu|their|your) terminal/;
// lo que sí va por la terminal, cada uno con su motivo. Un renglón de esta lista que ya no aparece también da rojo
const EXCEPCIONES = [
  { archivo: 'scripts/lib/owner-window.js', dice: 'O en tu terminal: ${terminal',
    motivo: 'el guion corre fuera de la herramienta (en una terminal o en la CI): ahí no hay cuadro, y la terminal es donde ya está la persona' },
  { archivo: 'scripts/lib/hook-ask.js', dice: 'que la persona lo corra en su terminal: ${comando',
    motivo: 'la rama de Codex: Codex no muestra la ventana de permiso ni tiene cuadro' },
  { archivo: 'scripts/tools/coordination.js', dice: 'la coordinadora designada o una persona en su terminal: ${nada}',
    motivo: 'cerrar o relanzar una sesión no es una firma: lo hace la coordinadora o la persona desde su consola' },
  { archivo: 'guides/coordination.md', dice: 'La coordinadora, o una persona en su terminal, cierra una sesión',
    motivo: 'cerrar una sesión no es una firma: lo hace la coordinadora o la persona desde su consola' },
  { archivo: 'scripts/lib/pending/site-connector.js', dice: 'pasarla a otra sesión lo hace la coordinadora o una persona en su terminal',
    motivo: 'pasar una ficha de los pendientes a otra sesión no es una firma' },
  { archivo: 'scripts/lib/pending/site-connector.js', dice: 'la suelta ella, su coordinadora o una persona en su terminal',
    motivo: 'soltar una ficha de los pendientes no es una firma' },
  { archivo: 'skills/tycon-pipeline/steps/step-04-approve-plan.md', dice: 'la ventana o la terminal no muestran el cuadro',
    motivo: 'dice por dónde no se ve el plan, no ofrece la terminal' },
  { archivo: 'guides/owner-signatures.md', dice: 'ventana de permiso o la terminal no muestran esas secciones',
    motivo: 'dice por dónde no se ve el plan, no ofrece la terminal' },
  { archivo: 'guides/safety-guard.md', dice: 'sino la consola Bash de Git o la terminal',
    motivo: 'la consola PowerShell de Windows, donde el click no se puede comprobar: la terminal queda como último recurso' },
  { archivo: 'guides/coordination.en.md', dice: 'The coordinator, or a person in their terminal, closes a session',
    motivo: 'closing a session is not a signature: the coordinator or the person does it from their console' },
  { archivo: 'skills/tycon-pipeline/scripts/lib/marker-signatures.js', dice: 'La firma una persona en su terminal: node ${MARKER_CLI} runtime-waiver',
    motivo: 'fuera de un repo git la firma de la sesión no tiene dónde dejar su constancia: hoy sólo la terminal la da (quién firma no lo cambia este pedido)' },
  // donde el click no se puede comprobar (consola PowerShell, sin Bash de Git, procesos que no se leen, la herramienta
  // que no aparece): la terminal queda después de lo que lo evita, como último recurso. Lo cuenta el código de causa
  ...[
    ['scripts/lib/owner-window.js', 'Sólo si eso no se puede, como último recurso, la firma la da la persona en su terminal'],
    ['scripts/lib/owner-window.js', 'Sólo si esa consola no anda, como último recurso, va ${terminal}'],
    ['scripts/lib/owner-window.js', 'Mientras tanto, como último recurso, va ${terminal}'],
    ['scripts/lib/signature-list.js', 'se pidió desde la consola PowerShell de Windows, donde el click no se puede comprobar'],
    ['skills/tycon-pipeline/scripts/lib/open-runs.js', 'o si en Windows la consola Bash de la herramienta no anda (como último recurso)'],
    ['guides/owner-signatures.en.md', 'The terminal stays only as a last resort where there is no click to check'],
    ['guides/owner-signatures.md', 'terminal, sólo como último recurso.'],
    ['guides/owner-signatures.md', 'forma de la terminal va después, como último recurso.'],
    ['guides/owner-signatures.md', 'como último recurso queda `--terminal`, en la ventana nueva'],
  ].map(([archivo, dice]) => ({ archivo, dice,
    motivo: 'en Windows, donde el click no se puede comprobar, la terminal queda como último recurso: el texto dice antes lo que la evita' })),
  { archivo: 'scripts/lib/owner-approvals.js', dice: 'sacá ese gancho; mientras tanto, como último recurso, queda la terminal',
    motivo: 'un gancho que no es del arnés escucha el cuadro: el click no se puede comprobar hasta sacarlo, y la terminal queda como último recurso' },
  { archivo: 'guides/owner-signatures.md', dice: 'desde una sesión de Claude Code, o en su terminal si no tiene otra',
    motivo: 'Codex no tiene cuadro: la única excepción escrita de la decisión 285' },
  { archivo: 'guides/owner-signatures.en.md', dice: 'a Claude Code session, or in their terminal if they have no other',
    motivo: 'Codex has no box: the one written exception of decision 285' },
];

function* archivosDelArnes(dir) {
  for (const e of fs.readdirSync(path.join(RAIZ, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (FUERA.test(rel)) continue;
    if (e.isDirectory()) yield* archivosDelArnes(rel);
    else if (EXTENSIONES.test(e.name)) yield rel;
  }
}

/** Los renglones que ofrecen la terminal: `{ rel, n, texto }`. En el código, los comentarios no cuentan. */
function ofertasDelArnes() {
  const hallados = [];
  for (const dir of DONDE) {
    for (const rel of archivosDelArnes(dir)) {
      const codigo = !rel.endsWith('.md');
      const renglones = fs.readFileSync(path.join(RAIZ, rel), 'utf8').split('\n');
      renglones.forEach((renglon, i) => {
        if (codigo && /^\s*(\/\/|\*|\/\*|#)/.test(renglon)) return;
        // en una guía la frase se parte en dos renglones: cuenta la que empieza en éste
        const texto = codigo ? renglon : `${renglon} ${(renglones[i + 1] || '').trim()}`;
        const empieza = (re) => { const m = re.exec(texto); return m && m.index < renglon.length; };
        if (OFERTA.some(empieza)) hallados.push({ rel, n: i + 1, texto: texto.trim() });
      });
    }
  }
  return hallados;
}

// 🔴 Falla con: un patrón de la oferta que deja pasar una forma que ya se escapó una vez: el rótulo «(en la terminal)» del
//    aviso de una ejecución perdida, «o en la terminal» con artículo y la terminal que «queda» cuando el click no vale
test('T13b Oferta_LasFormasQueSeEscaparon_SeVen', () => {
  const escapadas = [
    'su ejecución está perdida; la salida la firma una persona: node "m.js" clear-session s --lost (en la ventana) · node "m.js" clear-session s --lost --terminal --for-session s (en la terminal) — la cierra',
    'un «aprobado» escrito no se puede confirmar; aprobá con el click del cuadro o en la terminal',
    'confirm-designation: se corre desde la pestaña de la sesión designada, o en la terminal del dueño.',
    'mientras esté, el click no vale; queda la terminal',
    'approve it with a click or in the terminal',
    'node "m.js" restore s --terminal (in the terminal)',
  ];
  for (const linea of escapadas) assert.ok(OFERTA.some((re) => re.test(linea)), `no la ve: ${linea}`);
  // nombrar la terminal sin ofrecerla sigue sin contar
  for (const linea of ['o en la terminal desde donde se abre la herramienta', 'or in the terminal the tool is opened from']) {
    assert.ok(!OFERTA.some((re) => re.test(linea)), `la ve de más: ${linea}`);
  }
});

// 🔴 Falla con: un cartel, una ayuda o un paso nuevo ofrece la terminal donde hay cuadro (decisión 285). La lista no es a
//    mano: se recorre el arnés entero, y lo que sí va por la terminal está escrito arriba con su motivo
test('T13 Arnes_NingunCartelOfreceLaTerminal_SalvoLasExcepcionesEscritas', () => {
  const hallados = ofertasDelArnes();
  const usadas = new Set();
  const sobran = hallados.filter((h) => {
    const ex = EXCEPCIONES.find((x) => x.archivo === h.rel && h.texto.includes(x.dice));
    if (ex) usadas.add(ex);
    return !ex && !PARA_CODEX.test(h.texto);
  });
  assert.deepStrictEqual(sobran.map((h) => `${h.rel}:${h.n}: ${h.texto.slice(0, 200)}`), [], 'ofrecen la terminal');
  const viejas = EXCEPCIONES.filter((x) => !usadas.has(x));
  assert.deepStrictEqual(viejas.map((x) => `${x.archivo}: ${x.dice}`), [], 'excepciones que ya no aparecen: sacalas de la lista');
  for (const x of EXCEPCIONES) assert.ok(x.motivo && x.motivo.length > 10, `${x.archivo}: la excepción dice su motivo`);
});
