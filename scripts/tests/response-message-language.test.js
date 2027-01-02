#!/usr/bin/env node
/**
 * response-message-language.test.js — el medidor de estilo avisa cuando el mensaje final sale en otro idioma que el
 * configurado (`response.language`), o que el de la persona con `auto` (A474).
 *
 * Corre el medidor (hook Stop) y el aviso del turno siguiente (hook UserPromptSubmit) como los corre la herramienta,
 * sobre una HOME de mkdtemp con su perfil del equipo. Los textos son de juguete, no mensajes reales.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'turn-meter.js');
const LANG = require(path.join(ROOT, 'scripts', 'lib', 'message-language.js'));

const INGLES = 'The fix is ready and the tests pass. I pushed the branch, and the pull request is open for review. '
  + 'When the checks finish, it can go into the queue. There is nothing else to do on this side for now.';
const CASTELLANO = 'El arreglo está listo y las pruebas pasan. Empujé la rama y el pedido está abierto para revisar. '
  + 'Cuando termine la CI, puede entrar a la cola. No queda nada más que hacer de este lado por ahora.';
// castellano lleno de comandos, tablas y nombres en inglés: no es inglés
const CASTELLANO_TECNICO = [
  'Corrí `git push --dry-run origin feature/the-new-branch` y salió limpio: el hook pre-push no frenó nada.',
  '',
  '| Check | Result |',
  '|---|---|',
  '| The build of the main project | It passed with no warnings at all |',
  '| The tests that run on each push | They are all green on the branch |',
  '',
  'El error de antes era «Cannot read properties of undefined (reading \'map\')» en `src/lib/the-parser.ts`.',
  '```',
  'npm ERR! The operation was rejected by your operating system because it is not allowed',
  '```',
  'Ya está arreglado en la rama, con su prueba, y el pedido espera la revisión de la CI.',
].join('\n');

function lab(language, { env = {} } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'resp-lang-'));
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const profileFile = path.join(home, 'team-profile.json');
  const response = language ? { style: 'executive', language } : { style: 'executive' };
  fs.writeFileSync(profileFile, `${JSON.stringify({ response }, null, 2)}\n`);
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TYCON_|CLAUDE_MD_PATH|CODEX_AGENTS_MD_PATH)/.test(k)));
  return { home, env: Object.assign(clean, { HOME: home, USERPROFILE: home, TYCON_PROFILE: profileFile, TYCON_CODEX: '0' }, env) };
}
const pendingDe = (l, sid) => path.join(l.home, '.claude', 'response-style', 'pending', `${sid}.json`);
const logDe = (l) => path.join(l.home, '.claude', 'response-style', 'log.jsonl');

function medir(l, sid, mensaje, transcript) {
  const ev = { hook_event_name: 'Stop', session_id: sid, last_assistant_message: mensaje };
  if (transcript) ev.transcript_path = transcript;
  const r = spawnSync(process.execPath, [HOOK], { env: l.env, input: JSON.stringify(ev), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return fs.existsSync(pendingDe(l, sid)) ? JSON.parse(fs.readFileSync(pendingDe(l, sid), 'utf8')) : null;
}
function avisar(l, sid) {
  const r = spawnSync(process.execPath, [HOOK], { env: l.env, input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: sid }), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
/** Una transcripción con los mensajes de la persona dados, cada uno seguido de una respuesta del asistente. */
function transcripcion(l, mensajes) {
  const f = path.join(l.home, 'transcript.jsonl');
  const lineas = [];
  for (const m of mensajes) {
    lineas.push(JSON.stringify({ type: 'user', message: { role: 'user', content: m } }));
    lineas.push(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'The output of the tool is in English and it is not what the person wrote.' }] } }));
    lineas.push(JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } }));
  }
  fs.writeFileSync(f, `${lineas.join('\n')}\n`);
  return f;
}

test('T1 A474 Configurado_es_MensajeEnIngles_Avisa', () => {
  // 🔴 Falla con: el medidor sólo mide el largo, y un mensaje en inglés pasaba callado
  const l = lab('es');
  const p = medir(l, 's1', INGLES);
  assert.ok(p, 'deja el aviso pendiente');
  assert.deepEqual(p.idioma, { esperado: 'es', salio: 'en', origen: 'configuración' });
  assert.equal(p.savedTo, null, 'un mensaje corto en otro idioma no se archiva como largo');
  const out = avisar(l, 's1');
  assert.match(out, /salió en inglés/);
  assert.match(out, /castellano/);
  assert.doesNotMatch(out, /se pasó de largo/, 'no dice que se pasó de largo si sólo cambió el idioma');
  const log = fs.readFileSync(logDe(l), 'utf8').trim().split('\n').map((x) => JSON.parse(x));
  assert.deepEqual(log.at(-1).idioma, { esperado: 'es', salio: 'en', origen: 'configuración' });
});

test('T2 A474 Configurado_es_CastellanoLlenoDeIngles_NoAvisa', () => {
  const l = lab('es');
  assert.equal(medir(l, 's2', CASTELLANO_TECNICO), null);
  assert.equal(medir(l, 's2b', CASTELLANO), null);
  assert.equal(LANG.idiomaDe(CASTELLANO_TECNICO).idioma, 'es');
});

test('T3 A474 Configurado_en_MensajeEnCastellano_AvisaEnIngles', () => {
  const l = lab('en');
  const p = medir(l, 's3', CASTELLANO);
  assert.deepEqual(p.idioma, { esperado: 'en', salio: 'es', origen: 'configuración' });
  const out = avisar(l, 's3');
  assert.match(out, /came out in Spanish/);
  assert.match(out, /English/);
  assert.equal(medir(l, 's3b', INGLES), null, 'en inglés con «en» no avisa');
});

test('T4 A474 Auto_SigueALaPersona_ConSusUltimosMensajesJuntos', () => {
  // quien escribe cortito («si», «y?») no dice nada solo: cuentan sus últimos cinco mensajes juntos
  const l = lab('auto');
  const enCastellano = transcripcion(l, ['fijate si el pedido de la rama nueva ya entró a la cola, y si no, por qué', 'y?', 'si', '?', 'dale']);
  const p = medir(l, 's4', INGLES, enCastellano);
  assert.deepEqual(p.idioma, { esperado: 'es', salio: 'en', origen: 'persona' });
  const l2 = lab('auto');
  const enIngles = transcripcion(l2, ['check whether the new branch is in the queue, and if not, why it is not there yet', 'and?', 'yes']);
  assert.equal(medir(l2, 's4b', INGLES, enIngles), null, 'la persona escribe en inglés: el mensaje en inglés está bien');
  // sin la configuración del idioma, el valor por defecto es «auto»
  const l3 = lab(null);
  assert.deepEqual(medir(l3, 's4c', INGLES, transcripcion(l3, ['fijate si el pedido de la rama nueva ya entró a la cola'])).idioma.origen, 'persona');
});

test('T5 A474 Auto_SinSaberLaPersona_NoAvisa', () => {
  const l = lab('auto');
  assert.equal(medir(l, 's5', INGLES), null, 'sin transcripción no se sabe en qué escribe la persona');
  assert.equal(medir(l, 's5b', INGLES, transcripcion(l, ['si', 'ok'])), null, 'con «si» y «ok» solos no alcanza');
  // lo que agrega el sistema o devuelve una herramienta no es la persona
  // (el mensaje en castellano: si el recordatorio contara, la persona sería inglesa y avisaría)
  const conRecordatorio = transcripcion(l, ['<system-reminder>The tool output and the reminders of the system are written in English here.</system-reminder> y?']);
  assert.equal(medir(l, 's5c', CASTELLANO, conRecordatorio), null);
  // un mensaje de otra sesión, una tarea de fondo o una cadena lateral tampoco es la persona
  const f = path.join(l.home, 'otros.jsonl');
  const ingles = 'check whether the new branch is in the queue, and if not, why it is not there yet';
  fs.writeFileSync(f, [
    JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'y?' } }),
    JSON.stringify({ type: 'user', origin: { kind: 'peer', name: 'otra' }, message: { role: 'user', content: ingles } }),
    JSON.stringify({ type: 'user', isSidechain: true, message: { role: 'user', content: ingles } }),
    JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: '[Request interrupted by user for tool use]' } }),
  ].join('\n') + '\n');
  assert.equal(medir(l, 's5d', CASTELLANO, f), null);
});

test('T6 A474 MensajeCortoODudoso_NoAvisa', () => {
  const l = lab('es');
  assert.equal(medir(l, 's6', 'Done: the PR is #2192.'), null, 'corto: no alcanza para decidir');
  assert.equal(medir(l, 's6b', 'The build está verde y the tests pasan, pero the queue sigue con the other one para la tarde.'), null, 'mezclado: no avisa');
});

test('T8 A474 Castellano_ConCitasEnIngles_NoAvisa (revisión)', () => {
  const l = lab('es');
  const citas = [
    'El revisor dejó dos comentarios, y los dos son de forma. El primero, sobre el nombre de la función:',
    '> The name of the function should say what it returns, and it is not clear from the code that is there now.',
    'El segundo, sobre la prueba: “The test only checks the happy path and it does not cover the error that the user sees when the file is not there.”',
    'Y el de la cola: \'The branch is behind main and it has to be updated before it can go into the queue of the repo.\'',
    'Los arreglo los dos en la rama y le pido otra vuelta.',
  ].join('\n');
  assert.equal(medir(l, 's8', citas), null);
  assert.equal(medir(l, 's8b', `Lo que mostró la consola:\n\`\`\`\nThe operation was rejected by your operating system because it is not allowed in this folder at all\nThere is nothing else that can be done from here and the process stops now\n`), null, 'una cerca sin cerrar');
});

test('T9 A474 PersonaConTextoPegadoEnorme_NoTarda (revisión)', () => {
  const l = lab('auto');
  const pegado = `fijate si esto anda, y si no, por qué ${'<li>item<br>'.repeat(250000)}`;
  const t0 = process.hrtime.bigint();
  medir(l, 's9', INGLES, transcripcion(l, [pegado]));
  assert.ok(Number(process.hrtime.bigint() - t0) / 1e9 < 5, 'el cierre del turno no espera segundos por un texto pegado');
});

// 🔴 Falla con: mirar el texto entero. Cada búsqueda que no encuentra su cierre recorre lo que queda, y con 100 mil
//    caracteres son segundos al cerrar el turno; con un texto cuatro veces más largo tarda dieciséis veces más.
test('T10 TextoEnorme_SeMiraElPrincipio @T-2822 — comillas sin cerrar o puntos repetidos no demoran, y manda el último mensaje de la persona', () => {
  const { tiempoDeProcesador, vecesMas } = require('./lib/time-budget.js');
  for (const c of ['«', '“', 'a.']) {
    const spent = (n) => tiempoDeProcesador(() => assert.equal(LANG.idiomaDe(`${CASTELLANO} ${c.repeat(n / c.length)}`).idioma, 'es', c));
    const short = spent(25000);
    const times = vecesMas(spent(100000), short);
    assert.ok(times < 8, `${c}: con un texto 4 veces más largo tarda ${times.toFixed(1)} veces más`);
  }
  const l = lab('auto');
  const tp = transcripcion(l, ['«'.repeat(20000), 'fijate si el pedido de la rama nueva ya entró a la cola, y si no, por qué']);
  assert.equal(LANG.idiomaDeLaPersona(tp), 'es', 'uno viejo y enorme no tapa al último');
});

test('T7 A474 LargoYEnOtroIdioma_LosDosMotivos', () => {
  const l = lab('es', { env: { TYCON_RESPONSE_MAX_PROSE_CHARS: '120' } });
  const p = medir(l, 's7', INGLES);
  assert.ok(p.reasons.length > 0, 'se pasó de largo');
  assert.equal(p.idioma.salio, 'en');
  assert.ok(p.savedTo, 'el largo se archiva como siempre');
  const out = avisar(l, 's7');
  assert.match(out, /se pasó de largo/);
  assert.match(out, /salió en inglés/);
});
