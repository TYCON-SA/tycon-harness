#!/usr/bin/env node
'use strict';
/**
 * pass-open-tests.test.js — la regla «pase-abierto» del freno de pruebas (scripts/lib/pass-open-tests.js).
 *
 * QUÉ CUIDA: que la sesión no corra pruebas mientras su pase adversarial corre (le quita la máquina a los cazadores, la
 * herramienta los corta y sus lentes quedan sin medir), sin frenar a los cazadores (subagentes), ni un texto que sólo
 * nombra una prueba, ni a una sesión cuyo pase ya terminó o murió hace rato. Y que pase por el modo sombra.
 *
 * Nunca toca la casa real: el gancho corre con un HOME falso.
 *
 * Correr: node --test scripts/tests/pass-open-tests.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const LIB = path.join(ROOT, 'scripts', 'lib', 'pass-open-tests.js');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'test-scope-guard-pre.sh');
const p = require(LIB);

const AHORA = Date.parse('2026-12-06T20:00:00Z');
const hace = (min) => new Date(AHORA - min * 60000).toISOString();
const abierto = { storyId: '1.1', adversarial: { runId: 'wf_x', launchedAt: hace(10), sessionId: 's1' }, adversarialPasses: [] };
const ev = (command, extra = {}) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 's1', cwd: os.tmpdir(), tool_input: { command }, ...extra });
const frena = () => true;

// T1 PaseAbierto_FrenaLasPruebasDeLaSesion
// 🔴 Falla con: la sesión corriendo `node --test` (que el freno de pruebas no miraba) o una prueba acotada mientras su
// pase corre.
test('T1 PaseAbierto_FrenaLasPruebasDeLaSesion — node --test, npm test acotado, dotnet test con filtro, test-gate', () => {
  for (const c of ['node --test scripts/tests/a.test.js', 'cd x && npm test -- combo', 'dotnet test --filter "FullyQualifiedName~A"',
    'for f in a b; do node --test $f.test.js; done', 'bash skills/tycon-pipeline/scripts/test-gate.sh . s.md', 'go test ./...', 'HOME=/tmp/c node --test a.test.js']) {
    const r = p.decidir(ev(c), { marker: abierto, ahora: AHORA, blocks: frena, env: {}, shadow: false });
    assert.equal(r.frena, true, c);
    assert.equal(r.motivo, '🛑 TYCON test-scope-guard [pase-abierto]: el pase adversarial de esta ejecución está corriendo (lanzado hace 10 min, wf_x). '
      + 'Sus cazadores corren sus pruebas ahora; las tuyas les quitan la máquina, la herramienta los corta y sus lentes quedan sin medir. '
      + 'Cómo seguir: esperá la notificación del pase (o anotá su resultado) y corré tus pruebas después.');
  }
});

// T2 NoFrena_LoQueNoEsSuyo
// 🔴 Falla con: frenar a un cazador (subagente), un texto que sólo nombra una prueba, otro comando cualquiera.
test('T2 NoFrena_LoQueNoEsSuyo — un subagente, un texto, un heredoc, un commit que la nombra', () => {
  const casos = [
    [ev('node --test a.test.js', { agent_id: 'cazador-1' }), 'subagente'],
    [ev('grep -n "node --test" guia.md'), 'grep'],
    [ev('echo "corré node --test a"'), 'echo'],
    [ev("cat > nota.md <<'EOF'\nnode --test a.test.js\nEOF"), 'heredoc'],
    [ev('git status'), 'otro'],
  ];
  for (const [e, que] of casos) assert.equal(p.decidir(e, { marker: abierto, ahora: AHORA, blocks: frena, env: {}, shadow: false }).frena, false, que);
});

// T3 PaseCerradoOMuerto_NoFrena
// 🔴 Falla con: pruebas trabadas para siempre por un pase que ya anotó su resultado o que murió.
test('T3 PaseCerradoOMuerto_NoFrena — con su resultado anotado, pasado el tope, o sin pase', () => {
  const anotado = { ...abierto, adversarialPasses: [{ tipo: '5b', ts: hace(2) }] };
  const viejo = { ...abierto, adversarial: { ...abierto.adversarial, launchedAt: hace(p.TOPE_MIN + 1) } };
  const relanzado = { ...abierto, adversarialPasses: [{ tipo: '5b', ts: hace(30) }] };
  for (const [m, que, esperado] of [[anotado, 'anotado', false], [viejo, 'viejo', false], [null, 'sin marcador', false], [{ storyId: 'x' }, 'sin pase', false],
    [relanzado, 'un resultado de un lanzamiento anterior no cierra el nuevo', true]]) {
    assert.equal(p.decidir(ev('node --test a.test.js'), { marker: m, ahora: AHORA, blocks: frena, env: {}, shadow: false }).frena, esperado, que);
  }
});

// T4 Sombra_Y_Apagado
// 🔴 Falla con: una regla en sombra que frena, o un apagado que no apaga.
test('T4 Sombra_Y_Apagado — en sombra deja pasar; TYCON_PASS_OPEN_TESTS=0 no mira', () => {
  const visto = [];
  const sombra = (o) => { visto.push(o); return false; };
  const r = p.decidir(ev('node --test a.test.js'), { marker: abierto, ahora: AHORA, blocks: sombra, env: {}, shadow: false });
  assert.deepEqual([r.frena, r.sombra], [false, true]);
  assert.deepEqual([visto[0].guard, visto[0].rule, visto[0].session], ['test-scope-guard', 'pase-abierto', 's1']);
  assert.equal(p.decidir(ev('node --test a.test.js'), { marker: abierto, ahora: AHORA, blocks: frena, env: { TYCON_PASS_OPEN_TESTS: '0' }, shadow: false }).frena, false);
});

// T5 Gancho_DePuntaAPunta_EnSombra
// 🔴 Falla con: la regla escrita y el freno de pruebas sin llamarla, o una regla en sombra que frena.
test('T5 Gancho_DePuntaAPunta_EnSombra — con el pase abierto deja pasar y anota «sombra»; con el pase anotado, nada', () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pass-open-home-')));
  const { markerPath } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'open-runs.js'));
  const { stateDir } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_HOME: '' };
  delete env.TYCON_PASS_OPEN_TESTS;
  const f = markerPath('sesion-pase', home);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  // stable-data: el gancho compara el lanzamiento con el reloj real (su tope de minutos); ninguna prueba compara la hora
  const ahora = new Date().toISOString();
  fs.writeFileSync(f, JSON.stringify({ storyId: '1.1', adversarial: { runId: 'wf_x', launchedAt: ahora, sessionId: 'sesion-pase' }, adversarialPasses: [] }));
  const correr = (command, extra = {}) => spawnSync('bash', [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 'sesion-pase', cwd: home, tool_input: { command }, ...extra }), env, encoding: 'utf8' });
  const frenos = () => { try { return fs.readFileSync(path.join(stateDir(home), 'frenos.jsonl'), 'utf8').split('\n').filter((l) => l.includes('pase-abierto')); } catch (_) { return []; } };
  const r = correr('node --test a.test.js');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '', 'la sombra no le dice nada al agente');
  assert.equal(frenos().length, 1);
  assert.match(frenos()[0], /"veredicto":"sombra"/);
  assert.equal(correr('node --test a.test.js', { agent_id: 'cazador' }).status, 0);
  assert.equal(frenos().length, 1, 'un cazador no cuenta');
  fs.writeFileSync(f, JSON.stringify({ storyId: '1.1', adversarial: { runId: 'wf_x', launchedAt: ahora, sessionId: 'sesion-pase' }, adversarialPasses: [{ tipo: '5b', ts: new Date(Date.now() + 1000).toISOString() }] }));
  assert.equal(correr('node --test a.test.js').status, 0);
  assert.equal(frenos().length, 1, 'con el pase anotado no hay nada que anotar');
});

// T7 ResultadoEscrito_CierraElPase
// 🔴 Falla con: un pase que terminó y escribió su resultado, tomado como abierto hasta que se anota (el caso medido
// que la regla habría frenado de más).
test('T7 ResultadoEscrito_CierraElPase — el archivo de resultado posterior al lanzamiento lo cierra; uno anterior no', () => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pass-open-repo-')));
  const run = path.join(repo, '.advisors', 'pipeline-runs', '1.1-x');
  fs.mkdirSync(run, { recursive: true });
  const res = path.join(run, 'step-05b-adversarial.json');
  fs.writeFileSync(res, '{}');
  const lanzado = fs.statSync(res).mtimeMs;
  const m = { repoPath: repo, adversarial: { runId: 'wf', launchedAt: new Date(lanzado - 60000).toISOString() }, adversarialPasses: [] };
  assert.equal(p.paseAbierto(m, lanzado + 1000), null, 'escrito después del lanzamiento: terminó');
  const m2 = { ...m, adversarial: { runId: 'wf', launchedAt: new Date(lanzado + 60000).toISOString() } };
  assert.notEqual(p.paseAbierto(m2, lanzado + 120000), null, 'el resultado de un lanzamiento anterior no lo cierra');
});

// T6 Windows_FormasDelComando
// 🔴 Falla con: `node.exe --test` o un fin de renglón CRLF de PowerShell que esconden la prueba.
test('T6 Windows_FormasDelComando — node.exe y rutas con barra invertida', () => {
  assert.equal(p.correPruebas('node.exe --test scripts\\tests\\a.test.js'), true);
  assert.equal(p.correPruebas('cd C:\\repo; node --test a.test.js'), true);
  assert.equal(p.correPruebas('Get-Content C:\\x\\notas.md | Select-String "node --test"'), false);
});

// T8 Laboratorio_SeMiraLoQueCorre
// 🔴 Falla con: `npm test`, `vitest` o un `*.test.sh` corridos por la herramienta del laboratorio, que la regla no veía
// (la medición en sombra contaba de menos). Un comando del laboratorio que no corre pruebas sigue sin contar.
test('T8 Laboratorio_SeMiraLoQueCorre — hunter-lab.js test … -- <pruebas> cuenta; new y commit, no', () => {
  const lab = 'node ~/.tycon/harness/skills/tycon-pipeline/scripts/hunter-lab.js';
  for (const c of [`${lab} test /tmp/tycon-lab.x --out /tmp/r/caza-a -- npm test -- combo`,
    `${lab} test /tmp/tycon-lab.x --out o -- npx vitest run src/a.test.ts`, `${lab} test /tmp/tycon-lab.x --out o -- bash x.test.sh`]) {
    assert.equal(p.correPruebas(c), true, c);
  }
  assert.equal(p.correPruebas(`${lab} new --from /tmp/copia`), false);
  assert.equal(p.correPruebas(`${lab} commit /tmp/tycon-lab.x -m "npm test"`), false);
});

// T9 ResultadoEscrito_DeEstaEjecucion
// 🔴 Falla con: el resultado de otra ejecución del mismo repo tomado como el fin del pase de ésta.
test('T9 ResultadoEscrito_DeEstaEjecucion — con runDir, sólo cuenta el resultado de su carpeta', () => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pass-open-repo-')));
  const runs = path.join(repo, '.advisors', 'pipeline-runs');
  fs.mkdirSync(path.join(runs, 'propia'), { recursive: true });
  fs.mkdirSync(path.join(runs, 'otra'), { recursive: true });
  fs.writeFileSync(path.join(runs, 'otra', 'step-05b-adversarial.json'), '{}');
  const escrito = fs.statSync(path.join(runs, 'otra', 'step-05b-adversarial.json')).mtimeMs;
  const m = { repoPath: repo, runDir: path.join(runs, 'propia'), adversarial: { runId: 'wf', launchedAt: new Date(escrito - 60000).toISOString() }, adversarialPasses: [] };
  assert.notEqual(p.paseAbierto(m, escrito + 1000), null, 'el resultado de otra ejecución no cierra ésta');
  assert.equal(p.paseAbierto({ ...m, runDir: '.advisors/pipeline-runs/otra' }, escrito + 1000), null, 'runDir relativo al repo');
  assert.equal(p.paseAbierto({ ...m, runDir: undefined }, escrito + 1000), null, 'sin runDir, cualquier carpeta del repo');
});

// T10 Sombra_DeclaradaEnElModoSombra
// 🔴 Falla con: una regla en sombra fija en el código, sin fecha de salida ni quién decide, que no sale en el informe ni
// guarda su muestra (así queda olvidada).
test('T10 Sombra_DeclaradaEnElModoSombra — con fecha y quién decide; anota la línea y la muestra', () => {
  const SM = require(path.join(ROOT, 'scripts', 'lib', 'shadow-mode.js'));
  const e = SM.IN_CODE.find((x) => x.guard === p.GUARD && x.rule === p.RULE);
  assert.ok(e, 'medida con falsos positivos: sigue declarada en el modo sombra, y por eso no frena');
  assert.ok(e.decides && e.until && e.from);
  assert.ok((Date.parse(e.until) - Date.parse(e.from)) / 864e5 <= 30, 'fecha de salida a 30 días como mucho');
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pass-open-home-')));
  const r = p.decidir(ev('node --test a.test.js'), { home, marker: abierto, ahora: AHORA, env: {} });
  assert.deepEqual([r.frena, r.sombra], [false, true]);
  const { stateDir } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const muestra = fs.readFileSync(path.join(stateDir(home), 'shadow-samples.jsonl'), 'utf8');
  assert.match(muestra, /"rule":"pase-abierto"/);
  const [ficha] = SM.report({ home, tree: fs.mkdtempSync(path.join(os.tmpdir(), 'pass-open-tree-')), now: AHORA, inCode: [e] });
  assert.deepEqual([ficha.guard, ficha.rule, ficha.decides, ficha.times, ficha.samples], [p.GUARD, p.RULE, e.decides, 1, 1]);
});

// T11 Laboratorio_FormasDelComando
// 🔴 Falla con: la ruta de la herramienta entre comillas (la que arma el pase si hay espacios) o un `\` de fin de renglón
// que esconden las pruebas; o un `grep` que sólo nombra el comando, contado como pruebas.
test('T11 Laboratorio_FormasDelComando — comillas y \\ cuentan; un grep no', () => {
  assert.equal(p.correPruebas('node "/Users/a b/hunter-lab.js" test /tmp/tycon-lab.x --out o -- npm test -- combo'), true);
  assert.equal(p.correPruebas('node /h/hunter-lab.js test /tmp/tycon-lab.x \\\n  --out o -- npx vitest run a.test.ts'), true);
  assert.equal(p.correPruebas('grep -n "hunter-lab.js test x -- npm test" guia.md'), false);
});

// T12 Laboratorio_CadaInvocacion
// 🔴 Falla con: sólo la primera invocación del laboratorio mirada: si no corre pruebas, las de una posterior pasan.
test('T12 Laboratorio_CadaInvocacion — la segunda invocación también cuenta', () => {
  assert.equal(p.correPruebas('node /x/hunter-lab.js test /tmp/l --out o -- echo hi\nnode /x/hunter-lab.js test /tmp/l --out o -- go test ./...'), true);
  assert.equal(p.correPruebas('node /x/hunter-lab.js test /tmp/l --out o -- echo hi | cat\nnode /x/hunter-lab.js test /tmp/l --out o -- npm test -- foo'), true);
});
