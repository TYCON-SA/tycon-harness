'use strict';
// hook-boot-net.test.js — un freno roto no deja pasar callado (historia 8.159).
// 1) La red de arranque: los frenos que, sin una de sus piezas, salían con 1 (el comando pasaba y no quedaba nada
//    anotado) ahora anotan la caída en hook-errors.log, que el aviso de arranque de la sesión cuenta, y se la dicen a la
//    persona. Pasar o frenar no cambia.
// 2) Los caminos que dejan pasar avisando (antes con salida 1, cuyo aviso no le llegaba a nadie) salen 0 con el aviso en
//    JSON: el contexto del modelo, que llega en Claude Code y en Codex (medido con live-fire.js --failure-modes), y el
//    mensaje a la persona.
// Todo aislado: casa temporal (hook-failure-lab.js), un clon falso, sin red.
// Correr: cd scripts/tests && HOME=$(mktemp -d) node --test hook-boot-net.test.js < /dev/null

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const HL = require('./lib/hook-failure-lab.js');

const ROOT = HL.ROOT;
const INICIO = '// ── red de arranque (8.159)';
const FIN = '// ── fin de la red de arranque';

// los frenos que, copiados solos, salían con 1 sin anotar nada (la matriz de la 8.159, medida el 30/11), con el evento y
// la entrada que los hace llegar a una pieza
// stable-data: es el texto del comando que recibe el freno; ningún git lo corre
const BASH = { tool_name: 'Bash', tool_input: { command: 'git commit -m x' } };
const CAIDOS = [
  ['skills/tycon-pipeline/scripts/on-pre-commit.js', 'PreToolUse', BASH],
  ['scripts/hooks/pr-one-per-repo-guard.js', 'PreToolUse', { tool_name: 'Bash', tool_input: { command: 'az repos pr create --source-branch feat -r R1 -p P --org https://dev.azure.com/o' } }],
  ['scripts/hooks/pr-auto-complete-guard.js', 'PreToolUse', { tool_name: 'Bash', tool_input: { command: 'gh pr merge 5 --merge' } }],
  ['skills/tycon-pipeline/scripts/on-bash-write-after.js', 'PreToolUse', { tool_name: 'Bash', tool_input: { command: 'touch x' } }],
  ['skills/tycon-pipeline/scripts/on-stop-dod-gate.js', 'Stop', {}],
  // la pieza que le falta a éste es tycon-home.js misma: sin ella la red no sabe dónde lee la máquina, y sólo avisa
  ['scripts/hooks/background-question-guard.js', 'PreToolUse', { tool_name: 'Bash', tool_input: { command: 'rm -rf x' } }, { sinCasa: true }],
  ['scripts/hooks/retro-pending.js', 'Stop', {}],
  ['scripts/hooks/coordination-fill-gate.js', 'Stop', {}],
  ['scripts/hooks/unpushed-work-notice.js', 'Stop', {}],
  ['scripts/hooks/session-collision-guard.js', 'PreToolUse', BASH],
  ['skills/tycon-pipeline/scripts/on-advisor-cap.js', 'PreToolUse', { tool_name: 'Agent', tool_input: { subagent_type: 'general-purpose', prompt: 'revisá' } }],
  // atrapaba por dentro la pieza que falta y la quería anotar con otra que tampoco carga: no quedaba nada en ningún lado
  ['scripts/hooks/agile-pass-turn.js', 'PreToolUse', { tool_name: 'Agent', tool_input: { subagent_type: 'general-purpose', description: 'pase adversarial', prompt: 'x' } }],
];

const leer = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const redDe = (texto) => {
  const i = texto.indexOf(INICIO);
  const j = texto.indexOf(FIN);
  return i >= 0 && j > i ? texto.slice(i, j + FIN.length) : null;
};
const registro = (L) => {
  try { return fs.readFileSync(path.join(L.estado, 'hook-errors.log'), 'utf8'); } catch (_) { return ''; }
};

// 🔴 Falla con: un freno de la lista sin la red (antes, ninguno la tenía), o una copia que se apartó del texto común.
test('T1 BootNet_EveryFrenoThatFellSilently_HasTheSameNet @story-8.159 — cada freno que caía callado lleva la misma red', () => {
  const comun = redDe(leer(CAIDOS[0][0]));
  assert.ok(comun, `${CAIDOS[0][0]}: tiene la red de arranque`);
  for (const [rel] of CAIDOS) {
    const texto = leer(rel);
    const red = redDe(texto);
    assert.ok(red, `${rel}: tiene la red de arranque`);
    assert.strictEqual(red, comun, `${rel}: la red es la misma en todos (se cambia en todos a la vez)`);
    // la red va antes que cualquier pieza propia del arnés: si la primera falta, ya tiene que estar puesta. La guarda del
    // piso de Node va primero (node-floor.test.js) y atrapa su propia falta
    const primerRequirePropio = texto.search(/require\((?!'(fs|os|path|child_process|worker_threads|crypto)'\))(?![^)]*node-floor)/);
    assert.ok(texto.indexOf(INICIO) < primerRequirePropio, `${rel}: la red va antes de cargar la primera pieza`);
  }
});

// 🔴 Falla con: la salida 1 de antes (el comando pasa y no queda nada: ni en el registro ni a la vista).
test('T2 BootNet_MissingPiece_PassesNotesItAndSaysIt @story-8.159 — sin una pieza, deja pasar, lo anota y lo dice', (t) => {
  for (const [rel, evento, entrada, { sinCasa = false } = {}] of CAIDOS) {
    const L = HL.lab(t);
    const guion = path.join(ROOT, rel);
    const r = L.correr(guion, JSON.stringify({ hook_event_name: evento, session_id: 'hbn', cwd: L.dir, ...entrada }), { guion: sinCasa ? L.solo(guion) : soloEnArbol(L, guion) });
    const nombre = path.basename(rel);
    assert.strictEqual(r.code, 0, `${nombre}: deja pasar, sale 0 (${r.err.slice(0, 200)})`);
    // a la persona: un único documento JSON con el mensaje
    const docs = r.out.trim().split('\n').filter(Boolean);
    assert.strictEqual(docs.length, 1, `${nombre}: un solo documento en la salida (${r.out.slice(0, 200)})`);
    const doc = JSON.parse(docs[0]);
    assert.match(doc.systemMessage, new RegExp(`${nombre.replace('.', '\\.')} se cayó y dejó pasar sin revisar`), nombre);
    assert.match(doc.systemMessage, /Cannot find module/, `${nombre}: dice qué falta`);
    // en el registro que cuenta el aviso de arranque, como falla que dejó pasar; sin tycon-home.js, sólo el aviso
    if (sinCasa) { assert.strictEqual(registro(L), '', `${nombre}: sin tycon-home.js no anota`); continue; }
    assert.match(registro(L), new RegExp(`^\\[\\d{4}-\\d{2}-\\d{2}T[^\\]]+\\] ${nombre.replace('.', '\\.')} FAILED OPEN: `, 'm'), `${nombre}: anotado en hook-errors.log`);
  }
});

// 🔴 Falla con: lo anotado no lo cuenta el aviso de arranque (otra forma de renglón, otra carpeta).
test('T3 BootNet_TheStartupNoticeCountsIt @story-8.159 — el aviso al arrancar la sesión lo muestra', (t) => {
  const L = HL.lab(t);
  const rel = 'scripts/hooks/session-collision-guard.js';
  const guion = path.join(ROOT, rel);
  L.correr(guion, JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'hbn', cwd: L.dir, ...BASH }), { guion: soloEnArbol(L, guion) });
  let salida = '';
  // stable-data: el renglón lo sella el freno con la hora real, y el aviso cuenta las últimas 24 h desde ahora
  require('../hooks/hook-failures-notice.js').main({ home: L.casa, now: Date.now(), write: (x) => { salida += x; } });
  assert.match(salida, /controles del arnés que fallaron/);
  assert.match(salida, /session-collision-guard: 1 dejando pasar/);
});

/** tycon-home.js en el árbol de `raiz`: lo que trae una instalación aunque le falte otra pieza. */
function conCasaDelArnes(raiz) {
  fs.mkdirSync(path.join(raiz, 'scripts', 'setup', 'harness'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'), path.join(raiz, 'scripts', 'setup', 'harness', 'tycon-home.js'));
}

/** El freno copiado solo (sin sus piezas), en un árbol que sí trae tycon-home.js. */
function soloEnArbol(L, guion) {
  const f = L.solo(guion);
  conCasaDelArnes(path.join(L.dir, 'solo'));
  return f;
}

/** Un freno de juguete: la red de arranque y después lo que se le pida, en un árbol del arnés (o suelto). */
function juguete(L, cuerpo, { suelto = false } = {}) {
  const arbol = path.join(L.dir, 'arnes');
  const f = suelto ? path.join(L.dir, 'juguete.js') : path.join(arbol, 'scripts', 'hooks', 'juguete.js');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  if (!suelto) conCasaDelArnes(arbol);
  fs.writeFileSync(f, `'use strict';\n${redDe(leer(CAIDOS[0][0]))}\n${cuerpo}\n`);
  return f;
}

// 🔴 Falla con: un freno que ya había decidido frenar y se cae después pasa a dejar pasar.
test('T4 BootNet_AlreadyBlocked_KeepsBlocking @story-8.159 — un 2 ya decidido se respeta y queda como falla que frenó', (t) => {
  const L = HL.lab(t);
  const r = L.correr(juguete(L, "process.exitCode = 2; throw new Error('después de decidir');"), '{}');
  assert.strictEqual(r.code, 2, r.err);
  assert.strictEqual(r.out, '', 'frenando, el aviso va por la salida de errores (la que llega con un 2)');
  assert.match(r.err, /juguete\.js se cayó y frenó/);
  assert.match(registro(L), /juguete\.js FAILED CLOSED: /);
});

// 🔴 Falla con: un segundo documento JSON detrás del que el freno ya escribió (la herramienta no lee ninguno).
test('T5 BootNet_AfterTheFrenoWrote_NoSecondJson @story-8.159 — si el freno ya escribió su salida, el aviso no la rompe', (t) => {
  const L = HL.lab(t);
  const r = L.correr(juguete(L, "process.stdout.write(JSON.stringify({ systemMessage: 'propio' }) + '\\n'); throw new Error('después');"), '{}');
  assert.strictEqual(r.code, 0, r.err);
  assert.deepStrictEqual(r.out.trim().split('\n').map((l) => JSON.parse(l)), [{ systemMessage: 'propio' }]);
  assert.match(r.err, /juguete\.js se cayó y dejó pasar/);
});

// 🔴 Falla con: un carácter de control o un salto en el error que rompe el renglón del registro o el JSON.
test('T6 BootNet_ControlCharsInTheError_StayOneLineAndValidJson @story-8.159 — el error raro queda en un renglón y en JSON válido', (t) => {
  const L = HL.lab(t);
  const r = L.correr(juguete(L, "throw new Error('uno\\u0001\\u001b[31m\\ndos\\u2028tres');"), '{}');
  assert.strictEqual(r.code, 0, r.err);
  assert.match(JSON.parse(r.out).systemMessage, /se cayó/);
  const renglones = registro(L).split('\n').filter(Boolean);
  assert.strictEqual(renglones.length, 1, 'un solo renglón en el registro');
  assert.doesNotMatch(renglones[0], /[\u0000-\u001f\u007f\u2028\u2029]/);
});

// 🔴 Falla con (lo encontró la revisión): la red que crea una carpeta de estado. La existencia de `~/.tycon/state` cambia
//    qué estado usa la máquina; la red anota sólo donde el arnés ya lee, con su función si la encuentra, y nunca crea una.
test('T11 BootNet_NeverCreatesAStateFolder_WritesWhereTheHarnessReads @story-8.159 — la red no crea carpetas de estado: anota donde el arnés ya lee', (t) => {
  const propia = (L) => path.join(L.casa, '.tycon', 'state');
  // sólo el estado de siempre: ahí anota, y la casa propia sigue sin existir
  const L1 = HL.lab(t);
  const r1 = L1.correr(juguete(L1, "throw new Error('roto');"), '{}');
  assert.strictEqual(r1.code, 0, r1.err);
  assert.match(registro(L1), /juguete\.js FAILED OPEN/);
  assert.ok(!fs.existsSync(propia(L1)), 'no crea ~/.tycon/state');
  // ninguna carpeta de estado: no crea ninguna, y el aviso a la persona sale igual
  const L2 = HL.lab(t);
  fs.rmSync(L2.estado, { recursive: true, force: true });
  const r2 = L2.correr(juguete(L2, "throw new Error('roto');"), '{}');
  assert.strictEqual(r2.code, 0, r2.err);
  assert.match(JSON.parse(r2.out).systemMessage, /se cayó/);
  assert.ok(!fs.existsSync(L2.estado), 'no crea ~/.claude/.tycon-pipeline');
  assert.ok(!fs.existsSync(propia(L2)), 'no crea ~/.tycon/state');
  // la carpeta la decide la función del arnés: con las dos carpetas, la casa propia
  const L3 = HL.lab(t);
  fs.mkdirSync(propia(L3), { recursive: true });
  const r3 = L3.correr(juguete(L3, "throw new Error('roto');"), '{}');
  assert.strictEqual(r3.code, 0, r3.err);
  assert.match(fs.readFileSync(path.join(propia(L3), 'hook-errors.log'), 'utf8'), /juguete\.js FAILED OPEN/);
  assert.strictEqual(registro(L3), '', 'no anota en el estado viejo');
  // sin tycon-home.js (un guion fuera del árbol del arnés) no se anota: no se sabe dónde lee la máquina; el aviso sale
  const L4 = HL.lab(t);
  const r4 = L4.correr(juguete(L4, "throw new Error('roto');", { suelto: true }), '{}');
  assert.strictEqual(r4.code, 0, r4.err);
  assert.match(JSON.parse(r4.out).systemMessage, /se cayó/);
  assert.strictEqual(registro(L4), '', 'sin la función del arnés, no anota');
  assert.ok(!fs.existsSync(propia(L4)), 'ni crea ~/.tycon/state');
});

// 🔴 Falla con: la red que cambia lo que hace un freno sano, o que se queda puesta cuando el guion se carga como módulo.
test('T7 BootNet_HealthyOrRequired_ChangesNothing @story-8.159 — un freno sano no escribe nada de más, y cargado como módulo no pone la red', (t) => {
  const L = HL.lab(t);
  const r = L.correr(juguete(L, "process.stdout.write('sano\\n');"), '{}');
  assert.deepStrictEqual([r.code, r.out, registro(L)], [0, 'sano\n', '']);
  const antes = process.listenerCount('uncaughtException');
  require(path.join(ROOT, 'scripts', 'hooks', 'background-question-guard.js'));
  assert.strictEqual(process.listenerCount('uncaughtException'), antes, 'cargado con require no agrega la red');
});

// ── Los caminos que dejan pasar avisando: salen 0 con el aviso en JSON ─────────────────────────────────────────────

const rutaHook = (guion) => path.join(ROOT, 'scripts', 'hooks', guion);
const AVISOS = {
  'test-scope-guard-pre.sh · cannot-read': (L) => L.correr(rutaHook('test-scope-guard-pre.sh'), ''),
  'engram-pre-commit.sh · cannot-read': (L) => {
    const r = L.repo();
    fs.writeFileSync(path.join(r.dir, '.engram-project'), 'demo\n');
    return L.correr(rutaHook('engram-pre-commit.sh'), 'git commit -m x {', { cwd: r.dir });
  },
  'engram-pre-commit.sh · destino-sin-ubicar': (L) => {
    const r = L.repo();
    fs.writeFileSync(path.join(r.dir, '.engram-project'), 'demo\n');
    return L.correr(rutaHook('engram-pre-commit.sh'), JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'cd "$NADIE_LA_DEFINE" && git commit -m x' }, cwd: r.dir }), { cwd: r.dir });
  },
  'safety-guard-pre.sh · git-c4-ciego': (L) => {
    const r = L.repo();
    fs.mkdirSync(path.join(L.casa, '.claude'), { recursive: true });
    fs.symlinkSync(path.join(L.dir, 'no-existe'), path.join(L.casa, '.claude', 'skills'));
    return L.correr(rutaHook('safety-guard-pre.sh'), JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git add -A' }, cwd: r.dir }), { cwd: r.dir });
  },
};

// 🔴 Falla con: la salida 1 de antes (medido en Claude Code y en Codex: el comando corre y el aviso no le llega a nadie).
test('T8 PassWithNotice_ExitsZeroAndTheNoticeReachesTheModel @story-8.159 — los cuatro caminos salen 0 con el aviso en JSON', (t) => {
  for (const [camino, caso] of Object.entries(AVISOS)) {
    const r = caso(HL.lab(t));
    assert.strictEqual(r.code, 0, `${camino}: sale 0 (${r.err.slice(0, 200)})`);
    const docs = r.out.trim().split('\n').filter(Boolean);
    assert.strictEqual(docs.length, 1, `${camino}: un solo documento JSON (${r.out.slice(0, 200)})`);
    const doc = JSON.parse(docs[0]);
    assert.match(doc.hookSpecificOutput.additionalContext, /⚠️/, `${camino}: el aviso va como contexto del modelo`);
    assert.strictEqual(doc.hookSpecificOutput.hookEventName, 'PreToolUse', camino);
    assert.strictEqual(doc.systemMessage, doc.hookSpecificOutput.additionalContext, `${camino}: y como mensaje a la persona`);
  }
});

// 🔴 Falla con: un carácter de control del comando que rompe el JSON del aviso (se perdería el aviso).
test('T9 PassWithNotice_ControlCharsInTheCommand_TheJsonStaysValid @story-8.159 — el aviso del destino sin ubicar con un carácter de control sigue siendo JSON', (t) => {
  const L = HL.lab(t);
  const r = L.repo();
  fs.writeFileSync(path.join(r.dir, '.engram-project'), 'demo\n');
  const res = L.correr(rutaHook('engram-pre-commit.sh'), JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git -C "\u0001\u001b$X" commit -m x' }, cwd: r.dir }), { cwd: r.dir });
  assert.strictEqual(res.code, 0, res.err);
  const doc = JSON.parse(res.out.trim().split('\n').pop());
  assert.match(doc.hookSpecificOutput.additionalContext, /NO PUDO SABER/);
});

// 🔴 Falla con: la salida 1 sin jq ni node (el aviso armado con un programa que puede faltar).
test('T10 PassWithNotice_WithoutJqOrNode_StillValidJson @story-8.159 — sin jq ni node, el aviso del que no pudo leer sigue siendo JSON', (t) => {
  const L = HL.lab(t);
  const r = L.correr(rutaHook('test-scope-guard-pre.sh'), 'no es json "con comillas"\ny un salto', { PATH: L.pathSin(['jq', 'node']) });
  assert.strictEqual(r.code, 0, r.err);
  assert.match(JSON.parse(r.out.trim()).hookSpecificOutput.additionalContext, /NO REVISÓ/);
});
