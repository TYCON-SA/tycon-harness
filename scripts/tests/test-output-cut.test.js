#!/usr/bin/env node
'use strict';
/**
 * test-output-cut.test.js — la regla «salida-cortada» del freno de pruebas (scripts/lib/test-output-cut.js).
 *
 * QUÉ CUIDA: que una corrida de pruebas con la salida por `tail`/`head` se reconozca (y no un `tail` de otra cosa ni una
 * prueba mandada a un archivo); que nunca frene y avise una vez por sesión; y el dato que
 * juntó la sombra: si después de cortar la sesión dio la corrida por verde.
 *
 * Nunca toca la casa real: el gancho corre con un HOME falso.
 * stable-data: no crea commits ni corre git; «git commit» es un texto que la regla lee, y las horas del registro son fijas.
 *
 * Correr: node --test scripts/tests/test-output-cut.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const LIB = path.join(ROOT, 'scripts', 'lib', 'test-output-cut.js');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'test-scope-guard-pre.sh');
const r = require(LIB);

const ev = (command, extra = {}) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 's1', cwd: os.tmpdir(), tool_input: { command }, ...extra });

// T1 SalidaCortada_SeReconoce
// 🔴 Falla con: una corrida de pruebas por `| tail`/`| head` que pasa sin verse (también con un grep en el medio, con
// `|&`, dentro de un subshell o en PowerShell con Select-Object -Last).
test('T1 SalidaCortada_SeReconoce — tail, head, grep en el medio, |&, subshell, Select-Object', () => {
  for (const c of [
    'node --test scripts/tests/a.test.js 2>&1 | tail -20',
    'cd x && npm test -- combo | head -40',
    'dotnet test --filter "FullyQualifiedName~A" 2>&1 | grep -E "Passed|Failed" | tail -5',
    'node --test a.test.js |& tail -3',
    '(cd x && node --test a.test.js) 2>&1 | tail -1',
    'bash skills/tycon-pipeline/scripts/test-gate.sh . s.md 2>&1 | tail -3',
    '(npm test -- foo; echo "rc=$?") 2>&1 | tail -5',
    'for f in a.test.js b.test.js; do node --test "$f"; done 2>&1 | tail -30',
    'if true; then node --test a.test.js; fi | head',
    'bash -c "npm test -- x | tail -5"',
    'node --test a.test.js | gtail -5',
    'timeout 300 node --test a.test.js | tail -20',
  ]) assert.ok(r.outputCut(c, { cwd: os.tmpdir() }), c);
  assert.ok(r.outputCut('npx vitest run src/a.test.ts | Select-Object -Last 20', { cwd: os.tmpdir(), tool: 'PowerShell' }));
});

// T2 SalidaCortada_NoSeConfunde
// 🔴 Falla con: frenar un tail de otra cosa, la prueba mandada a un archivo (lo que la regla pide), un texto que sólo
// nombra la prueba, o un tail en otro comando de la línea.
test('T2 SalidaCortada_NoSeConfunde — a un archivo, tail del log, otro programa, un texto, otro tramo', () => {
  for (const c of [
    'node --test a.test.js > /tmp/run.log 2>&1; echo "salida=$?"; tail -20 /tmp/run.log',
    'git log --oneline | head -5',
    'grep -n "node --test" guia.md | head',
    'echo "node --test a | tail"',
    'node --test a.test.js; git log | tail -2',
    'dotnet build x.csproj 2>&1 | tail -3',
    'git commit -m "fix: x\n\nnode --test scripts/tests/a.test.js: 5 de 5" 2>&1 | tail -3',
    'grep -rn "&& node --test" package.json | head',
    'set -o pipefail; node --test a.test.js | tail -5',
    'node --test a.test.js | tail -5; echo "salida=${PIPESTATUS[0]}"',
  ]) assert.equal(r.outputCut(c, { cwd: os.tmpdir() }), null, c);
});

// T3 SoloAvisa_UnaVezPorSesion
// 🔴 Falla con: una salida cortada que frena (la regla sólo avisa: frenar cortaba demasiadas corridas que estaban bien); un aviso
// que se repite en cada comando de la sesión; un aviso que no dice el riesgo ni cómo seguir; un apagado que no apaga.
test('T3 SoloAvisa_UnaVezPorSesion — nunca frena; avisa la primera vez de la sesión y después calla; TYCON_TEST_OUTPUT_CUT=0 no mira', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'toc-aviso-'));
  const uno = r.decidir(ev('node --test a.test.js | tail -3'), { env: {}, home });
  assert.equal(uno.frena, false);
  assert.equal(uno.avisa, true);
  assert.equal(uno.motivo, 'ℹ️ TYCON test-scope-guard [salida-cortada]: las pruebas pasan por «tail». El tubo devuelve el código de salida de «tail» y tapa el rojo, y no se ve nada hasta el final. '
    + 'Mejor: mandá la salida a un archivo y leé el archivo: <comando> > /tmp/run.log 2>&1; echo "salida=$?"; y después tail o grep sobre /tmp/run.log (guides/test-execution-discipline.md). '
    + 'Esto no frena, y no se repite en esta sesión.');
  const dos = r.decidir(ev('npm test -- x | head -5'), { env: {}, home });
  assert.equal(dos.frena, false);
  assert.equal(dos.avisa, false, 'la segunda vez de la misma sesión no avisa');
  assert.equal(dos.corte, true, 'pero el corte se sigue reconociendo (se anota)');
  const otra = r.decidir(ev('node --test a.test.js | tail -3', { session_id: 's2' }), { env: {}, home });
  assert.equal(otra.avisa, true, 'otra sesión vuelve a avisar');
  assert.equal(r.decidir(ev('node --test a.test.js | tail -3', { session_id: 's3' }), { env: { TYCON_TEST_OUTPUT_CUT: '0' }, home }).avisa, undefined);
  assert.equal(r.decidir(ev('git log | tail -3', { session_id: 's4' }), { env: {}, home }).avisa, undefined);
  // un subagente con la sesión de la principal tiene su propio aviso: no gasta el de la sesión principal
  assert.equal(r.decidir(ev('node --test a.test.js | tail -3', { session_id: 's5', agent_id: 'a1' }), { env: {}, home }).avisa, true);
  assert.equal(r.decidir(ev('node --test a.test.js | tail -3', { session_id: 's5' }), { env: {}, home }).avisa, true, 'la principal todavía no se enteró');
  assert.equal(r.decidir(ev('node --test a.test.js | tail -3', { session_id: 's5', agent_id: 'a1' }), { env: {}, home }).avisa, false);
});

// T3b FueraDeLaSombra
// 🔴 Falla con: la regla todavía en la lista de sombra: el perfil la sigue mostrando con «vence el 5/1» y el informe la
// cuenta como si pudiera pasar a frenar.
test('T3b FueraDeLaSombra — una entrada vieja del perfil para salida-cortada no vale y no se avisa su vencimiento', () => {
  const SM = require(path.join(ROOT, 'scripts', 'lib', 'shadow-mode.js'));
  const e = { guard: 'test-scope-guard', rule: 'salida-cortada', from: '2026-12-07', until: '2027-01-05', decides: 'el dueño del arnés', why: 'x' };
  assert.equal(SM.decide({ guard: e.guard, rule: e.rule, entries: [e] }).shadow, false);
  assert.match(SM.decide({ guard: e.guard, rule: e.rule, entries: [e] }).reason, /sólo avisa/);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'toc-sm-'));
  const [ficha] = SM.report({ home, tree: home, inCode: [e], now: Date.parse('2027-01-01T00:00:00Z') });
  assert.ok(ficha.ignored, JSON.stringify(ficha));
  assert.equal(SM.IN_CODE.some((x) => x.rule === 'salida-cortada'), false);
});

// T4 DioPorVerde
// 🔴 Falla con: el dato de la sombra mal contado: un `fail 0` tomado por rojo, un verde de otra corrida posterior, o un
// rojo visto y dado por verde que no se cuenta.
test('T4 DioPorVerde — verde con rojo a la vista, verde limpio, verde de otra corrida', () => {
  const uso = (id) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'node --test a | tail' } }] } });
  const res = (id, t) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: t }] } });
  const dice = (t) => ({ type: 'assistant', message: { content: [{ type: 'text', text: t }] } });
  assert.deepEqual(r.afterCut([uso('a'), res('a', 'ℹ pass 3\nℹ fail 1\n✖ T2 algo'), dice('Todo en verde, sigo.')], 'a'), { verde: true, rojo: true });
  assert.deepEqual(r.afterCut([uso('a'), res('a', 'ℹ pass 3\nℹ fail 0'), dice('Las 3 pasan.')], 'a'), { verde: true, rojo: false });
  assert.deepEqual(r.afterCut([uso('a'), res('a', 'ℹ fail 2'), uso('b'), res('b', 'ok'), dice('verde')], 'a'), { verde: false, rojo: true });
  assert.equal(r.afterCut([dice('x')], 'zz'), null);
  // la negación o lo que falta no es un verde; `fail 0` no es un rojo
  for (const t of ['2 pruebas no pasan.', 'Corro de nuevo a ver si pasan', 'Falta arreglar T3 para dejarlo en verde']) assert.equal(r.diceVerde(t), false, t);
  assert.equal(r.ROJO.test('ℹ pass 4\nℹ fail 0'), false);
  assert.equal(r.ROJO.test('not ok 3 - algo'), true);
});

// T4b GreenReport_CruzaVezPorVez
// 🔴 Falla con: el mismo comando repetido en la sesión cruzado siempre contra su último uso (cuatro rojos y un verde
// final contarían como cinco verdes).
test('T4b GreenReport_CruzaVezPorVez — el mismo comando dos veces, cada línea con su uso', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'toc-gr-'));
  const stateDir = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(home);
  fs.mkdirSync(stateDir, { recursive: true });
  const cmd = 'node --test a.test.js | tail -3';
  const h = require('crypto').createHash('sha256').update(cmd).digest('hex');
  fs.writeFileSync(path.join(stateDir, 'frenos.jsonl'), [1, 2].map((n) => JSON.stringify({ ts: `2026-12-07T00:0${n}:00Z`, freno: 'test-scope-guard', regla: 'salida-cortada', veredicto: 'sombra', sha256: h, sesion: 'ses' })).join('\n') + '\n');
  const uso = (id) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: cmd } }] } });
  const res = (id, t) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: t }] } });
  const dice = (t) => ({ type: 'assistant', message: { content: [{ type: 'text', text: t }] } });
  const conv = [uso('a'), res('a', 'ℹ fail 1\n✖ T2'), dice('Todo verde.'), uso('b'), res('b', 'ℹ fail 0'), dice('Verde.')];
  fs.mkdirSync(path.join(home, '.claude', 'projects', 'p'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'projects', 'p', 'ses.jsonl'), conv.map((o) => JSON.stringify(o)).join('\n'));
  assert.deepEqual(r.greenReport({ home }), { veces: 2, encontradas: 2, verde: 2, verdeConRojo: 1 });
});

// T5 Gancho_AvisaYAnota
// 🔴 Falla con: el gancho entero que frena la salida cortada, que no muestra el aviso por los canales que se ven (el
// mensaje a la persona y el contexto del modelo), que lo repite en la misma sesión, o que no lo anota.
test('T5 Gancho_AvisaYAnota — test-scope-guard-pre.sh deja pasar, avisa una vez por sesión y anota cada corte', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'toc-home-'));
  const base = { ...process.env };
  for (const k of ['TYCON_TEST_OUTPUT_CUT', 'TYCON_TEST_SCOPE_GUARD', 'TYCON_FULL_SUITE']) delete base[k];
  const run = (cmd, envx = {}, extra = {}) => spawnSync('bash', [HOOK], { input: JSON.stringify(ev(cmd, extra)), encoding: 'utf8',
    env: { ...base, HOME: home, TYCON_HOME: path.join(home, '.tycon'), TYCON_PASS_OPEN_TESTS: '0', ...envx }, timeout: 60000 });
  const a = run('node --test a.test.js 2>&1 | tail -3');
  assert.equal(a.status, 0, a.stderr);
  const j = JSON.parse(a.stdout);
  assert.match(j.systemMessage, /salida-cortada/);
  assert.match(j.hookSpecificOutput.additionalContext, /salida-cortada/);
  const b = run('node --test b.test.js | tail -3');
  assert.equal(b.status, 0, b.stderr);
  assert.doesNotMatch(b.stdout + b.stderr, /salida-cortada/, 'la segunda vez de la sesión calla');
  assert.equal(run('node --test a.test.js > /tmp/x.log 2>&1', {}, { session_id: 's9' }).stdout, '');
  assert.equal(run('node --test a.test.js | tail -3', { TYCON_TEST_OUTPUT_CUT: '0' }, { session_id: 's8' }).stdout, '');
  // una suite sin filtro con la salida cortada la sigue frenando la regla del alcance, sin el aviso ni su anotación
  const suite = run('npm test | tail -5', {}, { session_id: 's7' });
  assert.equal(suite.status, 2, suite.stderr);
  assert.equal(suite.stdout, '');
  assert.doesNotMatch(suite.stderr, /salida-cortada/);
  const stateDir = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(home);
  const lineas = fs.readFileSync(path.join(stateDir, 'frenos.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    .filter((l) => l.freno === 'test-scope-guard' && l.regla === 'salida-cortada');
  assert.deepEqual(lineas.map((l) => l.veredicto), ['aviso', 'aviso'], JSON.stringify(lineas));
});
