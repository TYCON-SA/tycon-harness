#!/usr/bin/env node
/**
 * turn-meter.test.js — el medidor del turno (scripts/hooks/turn-meter.js): lo que las tres medidas comparten.
 *
 * El largo y el idioma se prueban en response-style-variants y response-message-language; las lecturas de punta a punta,
 * en large-read-meter.test.sh; la hora de fin, en hour-notice; los interruptores del perfil, en org-switches.
 *
 * Corre el gancho como proceso, en la casa de prueba. Correr: node --test scripts/tests/turn-meter.test.js
 */
'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'turn-meter.js');
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const { wholeFileOfCommand, wholeFileOfRead, isBoundedRead } = require(HOOK);

const at = (seconds) => new Date(Date.parse('2026-01-05T10:00:00.000Z') + seconds * 1000).toISOString();
const line = (role, content, seconds) => JSON.stringify({ type: role, message: { role, content }, timestamp: at(seconds) });
const use = (id, name, input, seconds) => line('assistant', [{ type: 'tool_use', id, name, input }], seconds);
const result = (id, seconds, text = 'x') => line('user', [{ type: 'tool_result', tool_use_id: id, content: text }], seconds);
const LONG = 'Una frase corta. '.repeat(100);

const houses = [];
after(() => houses.forEach((h) => h.limpiar()));

function lab(env = {}) {
  const house = casaDePrueba('turn-meter');
  houses.push(house);
  const { home } = house;
  const transcript = path.join(home, 'talk.jsonl');
  const launch = (args, input) => {
    const r = spawnSync(process.execPath, [HOOK, ...args], { env: { ...house.env, TYCON_PROFILE: '0', TYCON_RESPONSE_MAX_PROSE_CHARS: '1300', ...env }, encoding: 'utf8', input });
    assert.strictEqual(r.status, 0, r.stderr);
    return r.stdout;
  };
  const run = (event) => launch([], JSON.stringify({ session_id: 's1', cwd: home, transcript_path: transcript, ...event }));
  const store = (...p) => path.join(home, '.claude', ...p);
  return {
    home, store, run, launch, transcript,
    say: (...lines) => fs.appendFileSync(transcript, `${lines.join('\n')}\n`),
    stop: (extra = {}) => run({ hook_event_name: 'Stop', ...extra }),
    ask: () => run({ hook_event_name: 'UserPromptSubmit' }),
    report: (...args) => launch(['--report', ...args], ''),
    log: (name) => (fs.existsSync(store(name, 'log.jsonl')) ? fs.readFileSync(store(name, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []),
  };
}
// un turno que se pasa en las tres medidas
const HEAVY = [line('user', 'dale', 0), use('a', 'Bash', { command: 'cat /repo/big.md' }, 1), line('user', '¿cómo vas?', 100), result('a', 200, 'x'.repeat(9000))];

test('T1 Blocking_LongestCall: cuenta la peor y lo encolado; ni lo de fondo ni una pregunta a la persona', () => {
  const l = lab();
  l.say(line('user', 'corré los tests', 0),
    use('bg', 'Bash', { command: 'npm run e2e', run_in_background: true }, 1), result('bg', 700),
    use('a', 'Bash', { command: 'npm run build' }, 701), line('user', '¿cómo vas?', 800), result('a', 900),
    use('b', 'Read', { file_path: '/x', limit: 5 }, 901), result('b', 902));
  l.stop();
  const [turn] = l.log('blocking-meter');
  assert.deepStrictEqual([turn.calls, turn.worstMs, turn.worstTool, turn.userMsgs, turn.over, turn.reasons.length], [2, 199000, 'Bash', 1, true, 2]);

  l.say(line('user', 'decidí vos', 1000), use('q', 'AskUserQuestion', { questions: [] }, 1001), result('q', 1601), use('c', 'Read', { file_path: '/x', limit: 5 }, 1602), result('c', 1603));
  l.stop();
  const turns = l.log('blocking-meter');
  assert.deepStrictEqual([turns.length, turns[1].calls, turns[1].over], [2, 1, false], 'el turno siguiente se mide solo, sin la pregunta');
});

test('T2 Notices_TogetherAndOnce: el largo, la hora y la espera, en ese orden y una vez; las lecturas no se avisan', () => {
  const l = lab();
  const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
  const sessions = path.join(stateDir(l.home), 'sessions');
  fs.mkdirSync(sessions, { recursive: true });
  fs.writeFileSync(path.join(sessions, 's1.json'), '{}');
  l.say(...HEAVY);
  assert.strictEqual(l.stop({ last_assistant_message: LONG }), '', 'al cerrar no dice nada');
  const said = l.ask();
  assert.deepStrictEqual([...said.matchAll(/<system-reminder>\n([^\s:]+)/g)].map((m) => m[1]), ['estilo', 'hora', 'ejecución']);
  assert.ok(!said.includes('big.md'));
  assert.strictEqual(l.ask(), '', 'lo dicho no se repite');
  assert.strictEqual(l.log('lectura-grande')[0].over, true, 'y la lectura quedó anotada');
});

test('T3 Switches_OnePerMeasure: apagar una no toca a las otras', () => {
  const measured = (env) => {
    const l = lab(env);
    l.say(...HEAVY);
    l.stop({ last_assistant_message: LONG });
    return ['response-style', 'blocking-meter', 'lectura-grande'].filter((n) => fs.existsSync(l.store(n)));
  };
  assert.deepStrictEqual(measured({}), ['response-style', 'blocking-meter', 'lectura-grande']);
  assert.deepStrictEqual(measured({ TYCON_RESPONSE_METER: '0' }), ['blocking-meter', 'lectura-grande']);
  assert.deepStrictEqual(measured({ TYCON_BLOCKING_METER: '0' }), ['response-style', 'lectura-grande']);
  assert.deepStrictEqual(measured({ TYCON_READ_METER: '0' }), ['response-style', 'blocking-meter']);
});

test('T4 OneBroken_OthersGoOn: un registro que no se puede escribir, o una conversación ilegible, no corta al resto', () => {
  const l = lab();
  fs.mkdirSync(l.store(), { recursive: true });
  fs.writeFileSync(l.store('response-style'), 'un archivo donde va la carpeta');
  l.say(...HEAVY);
  l.stop({ last_assistant_message: LONG });
  assert.deepStrictEqual([l.log('blocking-meter').length, l.log('lectura-grande').length], [1, 1]);

  const blind = lab();   // sin conversación en el disco: el mensaje final viene en el evento
  blind.stop({ last_assistant_message: LONG });
  assert.deepStrictEqual([blind.log('response-style').length, fs.existsSync(blind.store('blocking-meter'))], [1, false]);

  const pending = blind.store('response-style', 'pending', 's1.json');
  fs.writeFileSync(pending, '{ roto');
  assert.strictEqual(blind.ask(), '');
  assert.ok(!fs.existsSync(pending), 'el pendiente ilegible no queda para siempre');
});

test('T9 LanguageLibraryMissing_LengthStillSaid: sin la biblioteca del idioma, el aviso del largo sale igual', () => {
  const probe = lab();
  const preload = path.join(probe.home, 'no-language.js');
  fs.writeFileSync(preload, [
    "const Module = require('module');",
    'const resolve = Module._resolveFilename;',
    "Module._resolveFilename = function (request, ...rest) { if (String(request).endsWith('message-language.js')) throw new Error('no está'); return resolve.call(this, request, ...rest); };",
  ].join('\n'));
  const l = lab({ NODE_OPTIONS: `--require=${preload}` });
  l.say(line('user', 'dale', 0));
  l.stop({ last_assistant_message: LONG });
  assert.match(l.ask(), /^estilo de respuesta — tu mensaje final del turno anterior se pasó de largo/m);
});

test('T10 NoEventName_LikeTheOldHooks: sin el nombre del evento, sin mensaje de la persona mide el cierre, y con él avisa', () => {
  const l = lab();
  l.say(...HEAVY);
  assert.strictEqual(l.run({ last_assistant_message: LONG }), '', 'al cerrar no dice nada');
  assert.deepStrictEqual([l.log('response-style').length, l.log('blocking-meter').length, l.log('lectura-grande').length], [1, 1, 1]);
  assert.match(l.run({ prompt: 'seguí' }), /^estilo de respuesta — /m);
  assert.strictEqual(l.log('response-style').length, 1, 'el mensaje de la persona no mide otra vez');
});

test('T11 BrokenInput_ExitsZeroSilently: sin entrada o con una que no es JSON sale 0 sin decir nada y no mide', () => {
  const l = lab();
  for (const input of ['', 'no es json', '{"hook_event_name":', 'null']) assert.strictEqual(l.launch([], input), '', JSON.stringify(input));
  assert.deepStrictEqual([l.log('response-style').length, l.log('blocking-meter').length, l.log('lectura-grande').length], [0, 0, 0]);
});

test('T12 CodexShape_CamelCaseFields: con los campos de Codex mide el cierre y avisa en el mensaje siguiente', () => {
  const l = lab();
  l.say(...HEAVY);
  const codex = (event) => l.launch([], JSON.stringify({ sessionId: 'c1', transcriptPath: l.transcript, cwd: l.home, ...event }));
  assert.strictEqual(codex({ hook_event_name: 'Stop', lastAssistantMessage: LONG }), '');
  assert.deepStrictEqual([l.log('response-style').length, l.log('blocking-meter').length, l.log('lectura-grande').length], [1, 1, 1]);
  assert.strictEqual(l.log('response-style')[0].sessionId, 'c1');
  assert.match(codex({ hook_event_name: 'UserPromptSubmit', prompt: 'seguí' }), /^estilo de respuesta — /m);
});

test('T13 SessionNameWithSlashes_StaysInItsFolder: un nombre de sesión con barras no escribe fuera de la carpeta del medidor', () => {
  const l = lab();
  l.say(...HEAVY);
  const id = '../../fuera';
  l.launch([], JSON.stringify({ hook_event_name: 'Stop', session_id: id, cwd: l.home, transcript_path: l.transcript, last_assistant_message: LONG }));
  assert.ok(fs.existsSync(l.store('response-style', 'pending', '.._.._fuera.json')), 'el aviso pendiente queda en su carpeta');
  assert.ok(!fs.existsSync(l.store('fuera.json')) && !fs.existsSync(path.join(l.home, 'fuera.json')), 'nada afuera');
  assert.match(l.launch([], JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: id, cwd: l.home, transcript_path: l.transcript, prompt: 'seguí' })), /^estilo de respuesta — /m);
});

test('T5 OtherEvents_Nothing: con otro evento, o en la vuelta del propio cierre, no mide ni avisa', () => {
  const l = lab();
  l.say(...HEAVY);
  for (const event of [{ hook_event_name: 'SessionStart' }, { hook_event_name: 'Stop', stop_hook_active: true }]) {
    assert.strictEqual(l.run({ last_assistant_message: LONG, ...event }), '');
  }
  assert.ok(!fs.existsSync(l.store('response-style')) && !fs.existsSync(l.store('blocking-meter')));
});

test('T6 EvalSandbox_Quiet: en el banco de revisores mide y no avisa', () => {
  const l = lab({ TYCON_EVAL_SANDBOX: '1' });
  l.say(...HEAVY);
  l.stop({ last_assistant_message: LONG });
  assert.strictEqual(l.log('blocking-meter').length, 1);
  assert.strictEqual(l.ask(), '');
});

test('T7 WholeReads_OnlyTheUnmistakable: qué comando se trajo un archivo entero y cuál leyó una parte', () => {
  for (const cmd of ['cat /a/b.md', 'cat -n /a/b.md', '/bin/cat /a/b.md', '\\cat /a/b.md', 'cat /a/b.md 2>/dev/null', 'cat /a/b.md # ojo con el head']) {
    assert.strictEqual(wholeFileOfCommand(cmd), '/a/b.md', cmd);
  }
  for (const cmd of ['cat /a/b.md | grep foo', "cat > /a/b.md <<'EOF'", 'cat > /s.sh <<EOF\ncat /etc/hostname\nEOF', 'echo "usa cat aca" /a/x.md', 'cat /a/b.md > /a/c',
    "sed -n '1,40p' /a/b.md", 'cat /a/b.md # lectura-entera-ok: lo pidió la persona', 'date; cat /a/b.md', 'cat /a/b.md /a/c.md', 'cat -n']) {
    assert.strictEqual(wholeFileOfCommand(cmd), null, cmd);
  }
  for (const cmd of ['wc -l /a/b.md', 'python3 -c "print(1)"', 'cat /a/b.md | grep foo']) assert.strictEqual(isBoundedRead(cmd), true, cmd);
  for (const cmd of ["cat > /a/b.md <<'EOF'", 'cd /repo && cat README.md', 'cat /a/b.md /a/c.md']) assert.strictEqual(isBoundedRead(cmd), false, cmd);
  const read = (extra) => wholeFileOfRead({ file_path: '/a/b.md', ...extra });
  assert.deepStrictEqual([read({}), read({ offset: 0 }), read({ limit: 40 }), read({ offset: 10 })], ['/a/b.md', '/a/b.md', null, null]);
});

test('T8 Report_ByNameOrAll: el cumplimiento de una medida, o el de las tres', () => {
  const l = lab();
  l.say(...HEAVY);
  l.stop({ last_assistant_message: LONG });
  const heads = [/^Mensajes finales medidos: 1$/m, /^Turnos medidos \(con tools\): 1$/m, /^Turnos medidos \(con lecturas\): 1$/m];
  ['style', 'blocking', 'reads'].forEach((name, i) => {
    const text = l.report(name);
    assert.deepStrictEqual(heads.map((h) => h.test(text)), heads.map((_, j) => i === j), name);
  });
  const all = l.report('--all');
  assert.ok(heads.every((h) => h.test(all)));
});

// ── la lista de modos de trabajo que el arnés le pide al agente que escriba («Ver los demás») ──
const { stateDir: stateDirOf } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const MODE_ROWS = Array.from({ length: 20 }, (_, i) => `${i + 1}. **Área ${i + 1}** — Para lo que pide el sector ${i + 1}, con sus controles y su revisión de siempre · 9 pasos`);
const HOW_TO_CHOOSE = 'Escribí el número o el nombre del que querés.';
const MODE_LIST = `Los 20 modos. Los tres primeros son los del cuadro; los demás van por orden alfabético.\n\n${MODE_ROWS.join('\n')}\n\n${HOW_TO_CHOOSE}`;

/** Guarda la lista con la forma que le da work-mode-choice.js; `raw` reemplaza el archivo entero. */
function saveList(l, { session = 's1', hoursAgo = 0, raw } = {}) {
  const file = path.join(stateDirOf(l.home), 'work-mode-choices', 'lists', '0123456789ab.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const pregunta = `¿Con qué modo de trabajo va el cambio wt/a? Queda registrado con el cambio. (modo de trabajo · sesión ${session} · código 0123456789ab)`;
  const orden = MODE_ROWS.map((_, i) => ({ id: `area-${i + 1}`, name: `Área ${i + 1}`, porque: null }));
  fs.writeFileSync(file, raw === undefined ? `${JSON.stringify({ pregunta, orden, texto: MODE_LIST, resto: {} })}\n` : raw);
  // stable-data: la antigüedad es relativa a ahora, el mismo reloj que mira el gancho
  const when = new Date(Date.now() - hoursAgo * 3600000);
  fs.utimesSync(file, when, when);
}

/** Lo que el medidor del largo anotó de un turno que cierra con `message`, y lo que avisó después (`notice`). */
function charged(l, message) {
  assert.strictEqual(l.stop({ last_assistant_message: message }), '');
  return { ...l.log('response-style').pop(), notice: l.ask() };
}

test('T14 ModeList_NotCharged: la lista que guardó el arnés, escrita tal cual, no cuenta; tampoco la parte que da la búsqueda', () => {
  const l = lab();
  saveList(l);
  const whole = charged(l, MODE_LIST);
  assert.deepStrictEqual([whole.over, whole.proseChars, whole.notice], [false, 0, '']);
  assert.strictEqual(whole.chars, MODE_LIST.length, 'el largo del mensaje se anota entero');
  // la lista de la búsqueda no se guarda: son renglones de la entera, cada uno con el número que ya tenía
  const part = charged(l, `${MODE_ROWS.slice(2).join('\r\n')}\r\n\r\n${HOW_TO_CHOOSE}`);
  assert.deepStrictEqual([part.over, part.proseChars, part.notice], [false, 0, '']);
});

test('T15 ModeListWithProse_OnlyTheProse: con un párrafo largo al lado cobra, y sólo por el párrafo', () => {
  const l = lab();
  saveList(l);
  const r = charged(l, `${LONG}\n\n${MODE_LIST}\n\n\`\`\`\nuno\n\ndos\n\`\`\``);
  assert.deepStrictEqual([r.over, r.prose, r.proseChars, r.reasons.length, r.fenced], [true, 1, LONG.trim().length, 1, 5]);
  assert.ok(r.notice.includes(`se pasó de largo: ${LONG.trim().length} caracteres de prosa`), r.notice);
  assert.ok(fs.readFileSync(r.savedTo, 'utf8').includes(MODE_ROWS[19]), 'el texto archivado es el mensaje entero');
});

test('T16 OtherLists_StillCharged: sin lista guardada, o con una de otra sesión, vieja, rota o mal formada, cuenta entera', () => {
  const plain = charged(lab(), MODE_LIST);
  assert.deepStrictEqual([plain.over, plain.prose], [true, 22]);
  const cases = {
    'otra sesión': { session: 's2' }, vieja: { hoursAgo: 13 }, rota: { raw: '{ roto' }, nula: { raw: 'null' },
    'sin texto': { raw: JSON.stringify({ pregunta: '(modo de trabajo · sesión s1 · código 0123456789ab)' }) }, 'sin pregunta': { raw: JSON.stringify({ texto: MODE_LIST }) },
  };
  for (const [name, saved] of Object.entries(cases)) {
    const l = lab();
    saveList(l, saved);
    const r = charged(l, MODE_LIST);
    assert.deepStrictEqual([r.over, r.proseChars, r.reasons], [true, plain.proseChars, plain.reasons], name);
  }
  const l = lab();
  saveList(l);
  const own = charged(l, Array.from({ length: 20 }, (_, i) => `${i + 1}. Revisé el archivo ${i + 1}, con sus controles y su revisión de siempre.`).join('\n'));
  assert.deepStrictEqual([own.over, own.prose], [true, 20], 'una lista numerada del agente, con la del arnés guardada');
});
