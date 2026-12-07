#!/usr/bin/env node
'use strict';
/**
 * test-output-cut.test.js — la regla «salida-cortada» del freno de pruebas (scripts/lib/test-output-cut.js).
 *
 * QUÉ CUIDA: que una corrida de pruebas con la salida por `tail`/`head` se reconozca (y no un `tail` de otra cosa ni una
 * prueba mandada a un archivo); que pase por el modo sombra; y el dato de la sombra: si después de cortar la sesión dio
 * la corrida por verde.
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

const frena = () => true;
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

// T3 Sombra_Y_Apagado
// 🔴 Falla con: una regla en sombra que frena, una que no le pregunta a la sombra, o un apagado que no apaga.
test('T3 Sombra_Y_Apagado — en sombra deja pasar; sin sombra frena y dice cómo seguir; TYCON_TEST_OUTPUT_CUT=0 no mira', () => {
  const visto = [];
  const sombra = (o) => { visto.push(o); return false; };
  assert.equal(r.decidir(ev('node --test a.test.js | tail -3'), { blocks: sombra, env: {} }).frena, false);
  assert.deepEqual(visto.map((o) => [o.guard, o.rule, o.session]), [['test-scope-guard', 'salida-cortada', 's1']]);
  const corta = r.decidir(ev('node --test a.test.js | tail -3'), { blocks: frena, env: {} });
  assert.equal(corta.frena, true);
  assert.match(corta.motivo, /mandá la salida a un archivo/);
  assert.equal(r.decidir(ev('node --test a.test.js | tail -3'), { blocks: frena, env: { TYCON_TEST_OUTPUT_CUT: '0' } }).frena, false);
  assert.equal(r.decidir(ev('git log | tail -3'), { blocks: frena, env: {} }).frena, false);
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

// T5 Gancho_FrenaYAnota
// 🔴 Falla con: el gancho entero que no llama a la regla (la salida 2 tragada por la trampa de ERR) o que no la anota.
test('T5 Gancho_FrenaYAnota — test-scope-guard-pre.sh frena la salida cortada sin la sombra, en sombra pasa callado, y anota las dos', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'toc-home-'));
  // el perfil del árbol que corre puede traer la entrada de la sombra: se fija con un precargado, sin ella o con ella
  const sombra = (enSombra) => {
    const pre = path.join(home, `sombra-${enSombra}.js`);
    const sm = path.join(ROOT, 'scripts', 'lib', 'shadow-mode.js');
    fs.writeFileSync(pre, `const p = require.resolve(${JSON.stringify(sm)});
require.cache[p] = { id: p, filename: p, loaded: true, exports: { blocks: (o) => { if (${enSombra}) require(${JSON.stringify(path.join(ROOT, 'scripts', 'lib', 'guard-record.js'))}).anotar({ freno: o.guard, regla: o.rule, veredicto: 'sombra', cmd: o.cmd, home: o.home, sesion: o.session }); return !${enSombra}; } } };
`);
    return pre;
  };
  const base = { ...process.env };
  for (const k of ['TYCON_TEST_OUTPUT_CUT', 'TYCON_TEST_SCOPE_GUARD', 'TYCON_FULL_SUITE']) delete base[k];
  const run = (cmd, envx = {}, enSombra = false) => spawnSync('bash', [HOOK], { input: JSON.stringify(ev(cmd)), encoding: 'utf8',
    env: { ...base, HOME: home, TYCON_HOME: path.join(home, '.tycon'), TYCON_PASS_OPEN_TESTS: '0', NODE_OPTIONS: `--require ${sombra(enSombra)}`, ...envx }, timeout: 60000 });
  const a = run('node --test a.test.js 2>&1 | tail -3');
  assert.equal(a.status, 2, a.stderr);
  assert.match(a.stderr, /salida-cortada/);
  assert.equal(run('node --test a.test.js > /tmp/x.log 2>&1').status, 0);
  assert.equal(run('node --test a.test.js | tail -3', { TYCON_TEST_OUTPUT_CUT: '0' }).status, 0);
  const enSombra = run('node --test b.test.js | tail -3', {}, true);
  assert.equal(enSombra.status, 0, enSombra.stderr);
  assert.doesNotMatch(enSombra.stderr, /salida-cortada/, 'en sombra no le dice nada al agente');
  const stateDir = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(home);
  const lineas = fs.readFileSync(path.join(stateDir, 'frenos.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.ok(lineas.some((l) => l.freno === 'test-scope-guard' && l.regla === 'salida-cortada' && l.veredicto === 'bloqueo'), JSON.stringify(lineas));
  assert.ok(lineas.some((l) => l.freno === 'test-scope-guard' && l.regla === 'salida-cortada' && l.veredicto === 'sombra'), JSON.stringify(lineas));
});
