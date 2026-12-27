#!/usr/bin/env node
'use strict';
// mode-switches.test.js — con los modos de trabajo, una variable de la máquina no apaga un control (lib/mode-switches.js).
//
// Cada control se ejerce con su guion de verdad, en una casa y un repo de prueba: una fila de ESCENARIOS dice cómo se
// llega a él y cómo se ve que corrió. La misma fila se corre sin modos (la variable apaga, como siempre) y con un modo
// registrado (la variable no hace nada y queda dicho).
//
// stable-data: sin red ni modelo; el reloj sólo fecha los renglones y ninguna aserción compara contra una fecha fija.
// Correr: node --test skills/tycon-pipeline/scripts/tests/mode-switches.test.js < /dev/null

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { RAIZ, SCRIPTS, tmp, git, limpiar } = require('./lib/mode-run.js');
const { shellPath } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'shell-path.js'));
const { windowsShim } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'fake-tool.js'));
const ES = require(path.join(RAIZ, 'scripts', 'lib', 'env-switches.js'));
const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
const { stateDir } = require(path.join(SCRIPTS, 'lib', 'state-dir.js'));
const STUB = path.join(__dirname, 'lib', 'account-home-stub.js');
const PIEZA = path.join(SCRIPTS, 'lib', 'mode-switches.js');
const pieza = () => require(PIEZA);
const { casaDePrueba } = require(path.join(RAIZ, 'scripts', 'lib', 'lab-home.js'));
const casas = [];
test.after(() => { limpiar(); for (const c of casas) c.limpiar(); });

const SID = 's-llaves';
const SIN_EFECTO = /ya no tiene efecto/;
const escribir = (f, txt) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, txt); };
const historia = ({ id = '9.9', estado = 'in-progress', extra = [], archivos = ['src/a.js'] } = {}) => [
  '---', 'epic: 9', `story: "${id}"`, 'title: "prueba"', `status: ${estado}`, 'files_to_modify:', ...archivos.map((f) => `  - ${f}`), ...extra, '---', '',
  `# Story ${id}`, '', `Status: ${estado}`, '', '## Acceptance Criteria', '', '1. **Given** a **When** b **Then** c', '',
  '### Tests', '', '| # | Test | AC |', '|---|---|---|', '| T1 | `A` | 1 |', '', '## Dev Agent Record', ''].join('\n');

// --- el laboratorio ----------------------------------------------------------------------------------------------------

/** Una casa y un repo con la historia 9.9; `modo`: null | 'record' (el registro del modo, en la rama) | 'marker' (en la corrida). */
function lab(modo = null) {
  const limpio = { ...process.env };
  for (const k of Object.keys(limpio)) if (/^(TYCON_|DOD_BYPASS$|TF_BUILD$|GITHUB_ACTIONS$|CODEX_SESSION_ID$|NODE_TEST_CONTEXT$)/i.test(k)) delete limpio[k];
  const dePrueba = casaDePrueba('mode-switches', { env: limpio });
  casas.push(dePrueba);
  const casa = dePrueba.home;
  fs.mkdirSync(path.join(casa, '.claude'), { recursive: true });
  const repo = tmp('ms-repo-');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Dev Uno');
  git(repo, 'config', 'user.email', 'dev@example.com');
  git(repo, 'config', 'commit.gpgsign', 'false');
  const story = path.join(repo, 'specs', 'story-9.9-prueba.md');
  escribir(story, historia());
  escribir(path.join(repo, 'src', 'a.js'), 'module.exports = 1;\n');
  escribir(path.join(repo, '.tycon', 'advisors.yaml'), 'deep_review: never\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'base');
  git(repo, 'checkout', '-q', '-b', 'wt/a');
  if (modo === 'record') registrar(casa, repo);
  const estado = stateDir(casa);
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  const L = { casa, repo, story, estado, modo };
  L.marcador = (m) => escribir(path.join(estado, 'active', `${SID}.json`), JSON.stringify({
    sessionId: SID, storyId: '9.9', storyPath: story, repoPath: repo, fileEvents: [],
    ...(modo === 'marker' ? { workMode: { id: 'improvement', name: 'Mejora' } } : {}), ...m }));
  L.env = (extra = {}) => ({ ...dePrueba.env, CLAUDE_CODE_SESSION_ID: SID, TYCON_LANE_LLM: '0', TYCON_PACKS_DEFAULT: 'none', TYCON_PROFILE: '0',
    TYCON_PRODUCTION_AUTOINSTALL: '0', TYCON_GUARD_AUTO_UPDATE: '0', TYCON_WORKTREE_SWEEP: '0', TYCON_STUCK_PR_NOTICE: '0', TYCON_OFFICE_LINK: '0',
    TYCON_NO_RUN_CHANGE: '1', TYCON_CLOSURE_RECORD: 'off', TYCON_TIME_TRACKING: 'none', TYCON_TEST_ACCOUNT_HOME: casa, NODE_OPTIONS: `--require ${STUB}`, ...extra });
  L.correr = (guion, args, extra = {}, input = '', cwd = repo) => spawnSync(process.execPath, [path.isAbsolute(guion) ? guion : path.join(SCRIPTS, guion), ...args],
    { cwd, encoding: 'utf8', env: L.env(extra), input: typeof input === 'string' ? input : JSON.stringify(input), timeout: 120000 });
  L.texto = (nombre) => { const f = path.join(estado, nombre); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; };
  L.log = (nombre) => L.texto(nombre).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return L;
}
function registrar(casa, repo) {
  const r = WMC.record({ live: true, repo, casa, sesion: 'lab', presencia: { causa: 'proceso' } });
  assert.ok(r.ok, `no pude escribir el registro del modo: ${r.motivo}`);
  return r;
}
const editar = (L, tool_name, tool_input, env) => L.correr('hook-pre-edit.js', [], env, { session_id: SID, tool_name, cwd: L.repo, tool_input });
const consola = (L, command, env) => L.correr('on-bash-write-gate.js', [], env, { session_id: SID, tool_name: 'Bash', cwd: L.repo, tool_input: { command } });
const guardar = (L, env) => L.correr('on-pre-commit.js', [], env, { session_id: SID, tool_name: 'Bash', cwd: L.repo, tool_input: { command: 'git commit -m x' } });
const frena = (texto) => (r) => r.status === 2 && texto.test(r.stderr);

/** La historia pasada a `done` y en el commit; con `constancia`, la carpeta de una corrida con sus hallazgos. */
function cerrada(L, { constancia = false, archivos = undefined } = {}) {
  const extra = ['dod_runtime_exempt: true'];
  fs.writeFileSync(L.story, historia({ extra, archivos }));
  git(L.repo, 'commit', '-q', '-m', 'exenta', L.story);
  fs.writeFileSync(L.story, historia({ estado: 'done', extra, archivos }));
  git(L.repo, 'add', L.story);
  if (!constancia) return;
  const run = path.join(L.repo, '.advisors', 'pipeline-runs', '9.9-20261001120000');
  escribir(path.join(run, 'findings.json'), '[]\n');
  require(path.join(SCRIPTS, 'lib', 'reported-criticals.js')).recordFindingsPrint({ stateDir: L.estado, runDir: run, text: '[]\n' });
}

const CLAVE = 'abcdefghij0123456789';
const HUMO = ['ledger-cmd', '--', 'curl', '-H', `X-Api-Key: ${CLAVE}`, 'https://ejemplo.test/a'];

/**
 * Por control: la variable y el valor que lo apaga, qué se arma, cómo se corre y cómo se ve que el control corrió.
 * `marcador: true`: la fila arma su corrida (sirve también para el modo escrito en el marcador).
 */
const ESCENARIOS = [
  { variable: 'TYCON_STORY_GATE', valor: 'off', por: 'editar código sin historia', armar: () => {},
    correr: (L, e) => editar(L, 'Write', { file_path: path.join(L.repo, 'src', 'b.js'), content: 'x\n' }, e), corrio: (r) => r.status === 2 },
  { variable: 'TYCON_STORY_GATE', valor: 'off', por: 'escribir código por consola', armar: () => {},
    correr: (L, e) => consola(L, "cat > src/b.js <<'EOF'\nx\nEOF", e), corrio: (r) => r.status === 2 },
  { variable: 'TYCON_STORY_SKILL_GATE', valor: 'off', por: 'escribir una historia nueva', armar: () => {},
    correr: (L, e) => editar(L, 'Write', { file_path: path.join(L.repo, 'specs', 'story-9.8-otra.md'), content: historia({ id: '9.8', estado: 'ready-for-dev' }) }, e),
    corrio: frena(/HISTORIA SIN VALIDAR/) },
  { variable: 'TYCON_STORY_SKILL_GATE', valor: 'off', por: 'cerrar el turno con un borrador',
    armar: (L) => {
      const f = path.join(L.repo, 'specs', 'story-9.7-borrador.md');
      const texto = historia({ id: '9.7', estado: 'draft' });
      escribir(f, texto);
      L.conversacion = path.join(L.casa, '.claude', 'projects', '-lab', `${SID}.jsonl`);
      const regs = [{ type: 'user', message: { role: 'user', content: 'creá una historia' } },
        { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: f, content: texto } }] } },
        { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'File created successfully', is_error: false }] } }];
      escribir(L.conversacion, regs.map((x, i) => JSON.stringify({ ...x, uuid: `u${i}`, parentUuid: i ? `u${i - 1}` : null })).join('\n') + '\n');
    },
    correr: (L, e) => L.correr('on-stop-dod-gate.js', [], e, { session_id: SID, transcript_path: L.conversacion, cwd: L.repo, hook_event_name: 'Stop' }),
    corrio: (r) => /falta validar/.test(r.stdout) },
  { variable: 'TYCON_ATDD_PREEDIT_GATE', valor: 'off', por: 'programar antes de una prueba', marcador: true,
    armar: (L) => L.marcador({ stepsCompleted: [0, 1, 2, 3], stepsPending: [4] }),
    correr: (L, e) => editar(L, 'Write', { file_path: path.join(L.repo, 'src', 'b.js'), content: 'x\n' }, e), corrio: (r) => r.status === 2 },
  { variable: 'TYCON_STATUS_GATE', valor: 'off', por: 'cambiar el estado a mano', marcador: true,
    armar: (L) => L.marcador({ stepsCompleted: ['start', 'implement'], stepsPending: ['reviewers', 'prepare-commit'] }),
    correr: (L, e) => editar(L, 'Edit', { file_path: L.story, old_string: 'status: in-progress', new_string: 'status: done' }, e), corrio: frena(/a mano/) },
  { variable: 'TYCON_LEDGER_VISIBLE', valor: 'off', por: 'tocar código de la corrida por consola', marcador: true,
    armar: (L) => L.marcador({ stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5, 6, 7, 8] }),
    correr: (L, e) => consola(L, "cat > src/a.js <<'EOF'\nx\nEOF", e), corrio: (r) => r.status === 2 },
  { variable: 'TYCON_ADVISORS_GATE', valor: 'off', por: 'guardar una historia hecha sin revisores', armar: (L) => cerrada(L),
    correr: guardar, corrio: (r) => r.status === 2 },
  { variable: 'TYCON_ROSTER_GATE', valor: 'off', por: 'guardar sin el registro de quién revisó', armar: (L) => cerrada(L, { constancia: true }),
    correr: guardar, corrio: (r) => r.status === 2 },
  { variable: 'TYCON_ATDD_COMMIT_GATE', valor: 'off', por: 'guardar código escrito antes que su prueba', armar: codigoPrimero,
    correr: guardar, corrio: frena(/tycon-atdd-commit BLOQUEADO/) },
  { variable: 'TYCON_ATDD_COMMIT_GATE', valor: 'warn', por: 'bajar a aviso el freno del repo', armar: codigoPrimero,
    correr: guardar, corrio: frena(/tycon-atdd-commit BLOQUEADO/) },
  { variable: 'TYCON_STORY_EVIDENCE_GATE', valor: 'off', por: 'guardar una historia con criterios sin verificar', armar: evidenciaExigida,
    correr: guardar, corrio: frena(/tycon-story-evidence/) },
  { variable: 'TYCON_STORY_EVIDENCE_GATE', valor: 'warn', por: 'bajar a aviso el freno de los criterios', armar: evidenciaExigida,
    correr: guardar, corrio: (r) => /🔴 tycon-story-evidence/.test(r.stderr) },
  { variable: 'TYCON_NO_LIVENESS_PRECOMMIT', valor: '1', por: 'guardar un revisor tocado',
    // un `claude` de mentira, sin sesión: el chequeo arranca y no gasta un modelo
    armar: (L) => {
      L.bin = tmp('ms-bin-');
      fs.writeFileSync(path.join(L.bin, 'claude'), "#!/usr/bin/env node\nconsole.error('not logged in');\nprocess.exit(1);\n", { mode: 0o755 });
      windowsShim(path.join(L.bin, 'claude'));
    },
    correr: (L, e) => L.correr(path.join(RAIZ, 'scripts', 'hooks', 'advisor-liveness-on-change.js'), ['agents/tycon-silent-failure-hunter.md'],
      { PATH: `${L.bin}${path.delimiter}${process.env.PATH}`, ...e }),
    corrio: (r) => /chequeo de vida de tycon-silent-failure-hunter/.test(r.stderr) },
  { variable: 'TYCON_SMOKE_REDACT', valor: '0', por: 'anotar un comando con una credencial', armar: () => {},
    correr: (L, e) => L.correr('lib/smoke-secrets.js', HUMO, e), corrio: (r) => r.status === 0 && r.stdout !== '' && !r.stdout.includes(CLAVE) },
  { variable: 'TYCON_STORY_REVIEW', valor: '0', por: 'la revisión de la historia',
    armar: (L) => fs.writeFileSync(L.story, historia({ estado: 'ready-for-dev', archivos: Array.from({ length: 8 }, (_, i) => `src/m${i}.js`) })),
    correr: (L, e) => L.correr('pipeline.js', ['story-review-gate', '--story', L.story, '--repo', L.repo], e),
    corrio: (r) => { const j = JSON.parse(r.stdout); return j.motivo !== 'apagado' && j.run === true; } },
  { variable: 'TYCON_MUTATION_CHECK', valor: 'off', por: 'el chequeo de mutantes', marcador: true,
    armar: (L) => L.marcador({ stepScheme: 2, stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan', 'implement'],
      stepsPending: ['run-tests', 'reviewers', 'adversarial-pass', 'findings', 'live-check', 'prepare-commit'],
      checks: { tests: 'green' }, checksProvenance: { tests: 'test-gate' } }),
    correr: (L, e) => L.correr('marker.js', ['complete-step', 'run-tests'], e),
    corrio: (r, L) => !L.log('bypass.log').some((l) => l.kind === 'MUTATION_CHECK_OFF') && L.log('gates.log').some((l) => l.name === 'mutation') },
  { variable: 'DOD_BYPASS', valor: '1', por: 'cerrar sin probar en vivo', marcador: true,
    // con el pase adversarial anotado: el único freno que queda es el de la prueba en vivo
    armar: (L) => L.marcador({ storyPath: null, stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7], stepsPending: [8], dodRuntimeChecked: false,
      adversarial: { launchedAtStep: 4, runId: 'wf_T', sessionId: 'otra', launchedAt: '2026-09-18T01:00:00.000Z' },
      adversarialPasses: [{ ts: '2026-09-18T02:00:00.000Z', tipo: '5b', confirmados: 0 }] }),
    correr: (L, e) => L.correr('marker.js', ['complete-step', '8'], e), corrio: frena(/«Probar en vivo» no se ejecutó/) },
];

/** El repo frena el código escrito antes que su prueba, y la sesión lo escribió así. */
function codigoPrimero(L) {
  escribir(path.join(L.repo, '.tycon', 'atdd-gate'), 'block\n');
  git(L.repo, 'add', '.tycon/atdd-gate');
  git(L.repo, 'commit', '-q', '-m', 'atdd-gate');
  escribir(path.join(L.repo, 'src', 'a.js'), 'module.exports = 2;\n');
  git(L.repo, 'add', 'src/a.js');
  const hace = (min) => new Date(Date.now() - min * 60000).toISOString();
  escribir(path.join(L.estado, 'file-events', `${SID}.jsonl`), [{ path: path.join(L.repo, 'src', 'a.js'), ts: hace(2) },
    { path: path.join(L.repo, 'src', 'a.test.js'), ts: hace(1) }].map((x) => JSON.stringify(x)).join('\n') + '\n');
}
/** El repo frena una historia cerrada sin verificar: una con pantalla que nadie abrió en un navegador. */
function evidenciaExigida(L) {
  escribir(path.join(L.repo, '.tycon', 'story-evidence-gate'), 'block\n');
  git(L.repo, 'add', '.tycon/story-evidence-gate');
  git(L.repo, 'commit', '-q', '-m', 'story-evidence-gate');
  cerrada(L, { archivos: ['src/components/Facturas.tsx'] });
}
const nombreDe = (x) => `${x.variable}=${x.valor} (${x.por})`;
const renglones = (L) => L.log('gates.log').filter((l) => l.name === 'machine-switch');
const contar = (r) => `sale ${r.status}\n--- stdout\n${String(r.stdout).slice(0, 1500)}\n--- stderr\n${String(r.stderr).slice(0, 2500)}`;
/** Corre la fila en un laboratorio nuevo, con la variable puesta o sin ella. */
function pasar(x, modo, conVariable) {
  const L = lab(modo);
  x.armar(L);
  const r = x.correr(L, conVariable ? { [x.variable]: x.valor } : {});
  assert.equal(r.error, undefined, String(r.error));
  return { L, r, corrio: x.corrio(r, L) };
}

// --- T1 ------------------------------------------------------------------------------------------------------------------

for (const x of ESCENARIOS) {
  // 🔴 Falla con: una puerta que quita la variable, dice algo o anota algo sin que los modos decidan.
  test(`T1 Variables_SinModos_ComoHoy — ${nombreDe(x)} @story-9.19 @ac-1`, () => {
    const sin = pasar(x, null, false);
    assert.equal(sin.corrio, true, `sin la variable el control tenía que correr: ${contar(sin.r)}`);
    const con = pasar(x, null, true);
    assert.equal(con.corrio, false, `con la variable y sin modos el control queda apagado: ${contar(con.r)}`);
    for (const { r, L } of [sin, con]) {
      assert.doesNotMatch(r.stderr + r.stdout, SIN_EFECTO);
      assert.deepEqual(renglones(L), []);
      assert.equal(L.texto('hook-errors.log'), '');
    }
  });
}

// 🔴 Falla con: la salida que tapa credenciales cambiada en una letra sin modos. Lo que se compara es la salida del guion
//    contra la de la función que tapa, la que no pasa por la puerta.
test('T1 Credenciales_SinModos_MismaSalida @story-9.19 @ac-1', () => {
  const { ledgerCmdFromArgs } = require(path.join(SCRIPTS, 'lib', 'smoke-secrets.js'));
  for (const [valor, legacy] of [[undefined, true], ['1', true], ['', true], ['0', false]]) {
    const L = lab();
    const r = L.correr('lib/smoke-secrets.js', HUMO, valor === undefined ? {} : { TYCON_SMOKE_REDACT: valor });
    const esperado = ledgerCmdFromArgs(HUMO.slice(2), { legacy });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, JSON.stringify(esperado.text), `valor ${valor}`);
    assert.equal(r.stdout.includes(CLAVE), !legacy, `valor ${valor}`);
    assert.doesNotMatch(r.stderr, SIN_EFECTO);
    assert.deepEqual(renglones(L), []);
  }
});

// --- T2 ------------------------------------------------------------------------------------------------------------------

for (const x of ESCENARIOS) {
  // 🔴 Falla con: un control que se sigue apagando con la variable aunque haya un modo elegido, o que corre sin decirlo.
  test(`T2 Variables_ConModo_SinEfecto — ${nombreDe(x)} @story-9.19 @ac-10`, () => {
    for (const modo of x.marcador ? ['record', 'marker'] : ['record']) {
      const { L, r, corrio } = pasar(x, modo, true);
      assert.equal(corrio, true, `con ${modo} el control tenía que correr: ${contar(r)}`);
      assert.match(r.stderr, new RegExp(`${x.variable}=${x.valor} ya no tiene efecto`), contar(r));
      const filas = renglones(L);
      assert.equal(filas.length, 1, JSON.stringify(filas));
      assert.deepEqual([filas[0].variable, filas[0].value, filas[0].sessionId, filas[0].status], [x.variable, x.valor, SID, 'ignored']);
      assert.ok(filas[0].reason && filas[0].ts, JSON.stringify(filas[0]));
      // el mismo día y la misma sesión: se dice otra vez y no se anota otra vez. Sólo con registro: un marcador con modo y
      // sin su registro lo pierde al cerrar un paso, que relee el modo
      if (modo === 'marker') continue;
      const otra = x.correr(L, { [x.variable]: x.valor });
      assert.match(otra.stderr, SIN_EFECTO, contar(otra));
      assert.equal(renglones(L).length, 1);
    }
  });
}

// 🔴 Falla con: la consola que llega por el grupo de ganchos (un hilo con su propio entorno) sin pasar por la puerta.
test('T2 Consola_PorElGrupo_TambienPasaPorLaPuerta @story-9.19 @ac-14', () => {
  const x = ESCENARIOS.find((e) => e.por === 'escribir código por consola');
  const ev = { session_id: SID, tool_name: 'Bash', hook_event_name: 'PreToolUse', tool_input: { command: "cat > src/b.js <<'EOF'\nx\nEOF" } };
  const miembro = ['--member', path.join(SCRIPTS, 'on-bash-write-gate.js'), 'Bash|PowerShell|Monitor'];
  const porGrupo = (L) => L.correr(path.join(RAIZ, 'scripts', 'hooks', 'pre-bash.js'), miembro, { [x.variable]: x.valor }, { ...ev, cwd: L.repo });
  // el grupo frena con salida 2 y el texto en la salida de error; en Windows, con salida 0 y la negativa en JSON (pre-bash.js)
  const enWindows = process.platform === 'win32';
  const pasa = porGrupo(lab());
  assert.equal(pasa.status, 0, `sin modos, la variable apaga: ${contar(pasa)}`);
  assert.doesNotMatch(pasa.stdout, /"permissionDecision":"deny"/, `sin modos, la variable apaga: ${contar(pasa)}`);
  const r = porGrupo(lab('record'));
  assert.equal(r.status, enWindows ? 0 : 2, contar(r));
  const negativa = enWindows ? JSON.parse(r.stdout).hookSpecificOutput : null;
  if (enWindows) assert.equal(negativa.permissionDecision, 'deny', contar(r));
  assert.match(enWindows ? negativa.permissionDecisionReason : r.stderr, SIN_EFECTO, contar(r));
});

// 🔴 Falla con: una sesión que no puede anotar y no lo dice, o que por eso deja la variable puesta.
test('T2 SinDondeAnotar_LoDiceYSigue @story-9.19 @ac-10', () => {
  const L = lab('record');
  const env = { TYCON_STORY_GATE: 'off' };
  fs.mkdirSync(path.join(L.estado, 'gates.log'), { recursive: true });
  const dicho = [];
  const r = pieza().dropMachineSwitches({ repo: L.repo, sessionId: SID, env, casa: L.casa, say: (t) => dicho.push(t) });
  assert.deepEqual(r.dropped, ['TYCON_STORY_GATE']);
  assert.equal('TYCON_STORY_GATE' in env, false);
  assert.match(dicho.join('\n'), /no pude anotar/);
  // sin renglón no queda marca: el próximo intento anota
  fs.rmSync(path.join(L.estado, 'gates.log'), { recursive: true });
  pieza().dropMachineSwitches({ repo: L.repo, sessionId: SID, env: { TYCON_STORY_GATE: 'off' }, casa: L.casa, say: () => {} });
  assert.equal(renglones(L).length, 1);
});

// 🔴 Falla con: una clave a la vista en la evidencia de un repo con modo porque smoke-run.sh se corrió desde otra carpeta.
test('T2 HumoDesdeOtraCarpeta_TapaLaClave @story-9.19 @ac-10', () => {
  for (const modo of ['record', undefined]) {
    const L = lab(modo);
    const evidencia = path.join(L.repo, '.advisors', 'dod-runtime');
    const r = spawnSync('bash', [path.join(SCRIPTS, 'smoke-run.sh'), evidencia, '9.9', '--pass-if', `X-Api-Key: ${CLAVE}`, '--', 'echo', `X-Api-Key: ${CLAVE}`],
      { cwd: path.dirname(L.repo), encoding: 'utf8', env: L.env({ TYCON_SMOKE_REDACT: '0' }), timeout: 120000 });
    const registro = fs.readFileSync(path.join(evidencia, '9.9-smoke-ledger.jsonl'), 'utf8');
    assert.equal(registro.includes(CLAVE), !modo, `con modo ${modo}: ${registro}\n${contar(r)}`);
    assert.equal(SIN_EFECTO.test(r.stderr), Boolean(modo), contar(r));
  }
});

// 🔴 Falla con: una puerta que mira sólo la carpeta donde está parada la sesión. Acá está en un repo sin modo y lo que
//    toca (el archivo, `--repo`, `--story` o su corrida) es de uno con modo.
test('T2 DesdeOtraCarpeta_ValeElRepoQueSeToca @story-9.19 @ac-10', () => {
  const L = lab('record');
  const otro = lab().repo;
  const ev = { session_id: SID, tool_name: 'Write', cwd: otro, tool_input: { file_path: path.join(L.repo, 'src', 'b.js'), content: 'x\n' } };
  const archivo = L.correr('hook-pre-edit.js', [], { TYCON_STORY_GATE: 'off' }, ev, otro);
  assert.equal(archivo.status, 2, contar(archivo));
  assert.match(archivo.stderr, SIN_EFECTO);
  for (const args of [['lint-config', '--repo', L.repo], ['story-review-gate', '--story', L.story]]) {
    const r = L.correr('pipeline.js', args, { TYCON_STORY_REVIEW: '0' }, '', otro);
    assert.match(r.stderr, SIN_EFECTO, `${args[0]}: ${contar(r)}`);
  }
  const quitar = () => pieza().dropMachineSwitches({ repo: otro, sessionId: SID, env: { TYCON_STORY_GATE: 'off' }, casa: L.casa, say: () => {} }).dropped;
  assert.deepEqual(quitar(), [], 'control: sin corrida, ese repo no tiene modo');
  L.marcador({});
  assert.deepEqual(quitar(), ['TYCON_STORY_GATE'], 'el repo de la corrida cuenta');
});

// 🔴 Falla con: una marca que no distingue la variable o la sesión, y se come el renglón de la segunda.
test('T2 UnRenglon_PorSesionYVariable @story-9.19 @ac-10', () => {
  const L = lab('record');
  const quitar = (sessionId) => pieza().dropMachineSwitches({ repo: L.repo, sessionId, env: { TYCON_STORY_GATE: 'off', TYCON_ROSTER_GATE: 'off' }, casa: L.casa, say: () => {} });
  const vistos = () => renglones(L).map((l) => `${l.sessionId} ${l.variable}`).sort();
  quitar('una');
  quitar('una');
  assert.deepEqual(vistos(), ['una TYCON_ROSTER_GATE', 'una TYCON_STORY_GATE']);
  quitar('dos');
  assert.deepEqual(vistos(), ['dos TYCON_ROSTER_GATE', 'dos TYCON_STORY_GATE', 'una TYCON_ROSTER_GATE', 'una TYCON_STORY_GATE']);
});

// --- T3 ------------------------------------------------------------------------------------------------------------------

// 🔴 Falla con: un valor que aprieta un control perdido junto con los que lo aflojan.
test('T3 Variables_ValorQueAprieta_SigueValiendo @story-9.19 @ac-11', () => {
  const L = lab('record');
  const queda = { TYCON_ATDD_COMMIT_GATE: 'block', TYCON_STORY_EVIDENCE_GATE: 'block', TYCON_NO_LIVENESS_PRECOMMIT: 'ci', TYCON_STORY_GATE: 'on',
    TYCON_SMOKE_REDACT: '1', TYCON_STORY_REVIEW: '1', DOD_BYPASS: '0', TYCON_SQL_COMPILE: 'off', TYCON_TEST_GATE: '1' };
  const env = { ...queda };
  const r = pieza().dropMachineSwitches({ repo: L.repo, sessionId: SID, env, casa: L.casa, say: () => assert.fail('no hay nada que decir') });
  assert.deepEqual(r.dropped, []);
  assert.deepEqual(env, queda);
  // el valor se compara como lo compara su lector: sin distinguir mayúsculas y sin recortar espacios
  const raros = { TYCON_STORY_GATE: 'OFF', TYCON_ROSTER_GATE: ' off' };
  pieza().dropMachineSwitches({ repo: L.repo, sessionId: SID, env: raros, casa: L.casa, say: () => {} });
  assert.deepEqual(raros, { TYCON_ROSTER_GATE: ' off' });
  // y de punta a punta: `block` frena el commit en un repo que no lo pide
  const c = lab('record');
  codigoPrimero(c);
  fs.writeFileSync(path.join(c.repo, '.tycon', 'atdd-gate'), 'warn\n');
  git(c.repo, 'commit', '-q', '-m', 'aviso', '.tycon/atdd-gate');
  const g = guardar(c, { TYCON_ATDD_COMMIT_GATE: 'block' });
  assert.match(g.stderr, /tycon-atdd-commit BLOQUEADO/, contar(g));
  assert.deepEqual(renglones(c), []);
});

// 🔴 Falla con: la CI con otra regla que la de hoy.
test('T3 EnLaCI_LaReglaDeHoy @story-9.19 @ac-9', () => {
  const L = lab('record');
  for (const ci of [{ TF_BUILD: 'True' }, { GITHUB_ACTIONS: 'true' }]) {
    const env = { ...ci, TYCON_STORY_GATE: 'off' };
    assert.deepEqual(pieza().dropMachineSwitches({ repo: L.repo, sessionId: SID, env, casa: L.casa, live: true, say: () => {} }).dropped, []);
    assert.equal(env.TYCON_STORY_GATE, 'off');
  }
});

// --- T4 ------------------------------------------------------------------------------------------------------------------

/** Lo que carga y lanza una llamada a la pieza en un proceso nuevo: los archivos cargados y los procesos lanzados. */
function costo(L, env) {
  const guion = `const cp=require('child_process');const lanzados=[];for(const f of ['spawnSync','execFileSync','spawn','execFile','execSync','exec']){const o=cp[f];cp[f]=function(c,...a){lanzados.push(String(c));return o.call(cp,c,...a);};}
const M=require(${JSON.stringify(PIEZA)});const r=M.dropMachineSwitches({repo:${JSON.stringify(L.repo)},sessionId:'${SID}',casa:${JSON.stringify(L.casa)},say:()=>{}});
process.stdout.write(JSON.stringify({dropped:r.dropped,lanzados,cargados:Object.keys(require.cache).map((f)=>require('path').basename(f))}));`;
  const r = spawnSync(process.execPath, ['-e', guion], { cwd: L.repo, encoding: 'utf8', env: L.env(env) });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
// 🔴 Falla con: una puerta que corre git o carga el lector de los modos en cada llamada, aunque no haya nada que quitar.
test('T4 Variables_NoPuestas_NoCorreGit @story-9.19 @ac-10', () => {
  const L = lab('record');
  for (const env of [{}, { TYCON_ATDD_COMMIT_GATE: 'block', TYCON_STORY_GATE: '' }]) {
    const c = costo(L, env);
    assert.deepEqual(c.dropped, []);
    assert.deepEqual(c.lanzados, [], JSON.stringify(env));
    assert.ok(!c.cargados.includes('work-mode-choice.js'), 'no carga el lector de los modos');
  }
  // control: con una puesta y un modo, sí mira
  const c = costo(L, { TYCON_STORY_GATE: 'off' });
  assert.deepEqual(c.dropped, ['TYCON_STORY_GATE']);
  assert.ok(c.lanzados.length > 0);
  // sin ninguna de las catorce no carga ni la lista, aunque la máquina tenga otra variable del arnés
  const guion = `const M=require(${JSON.stringify(PIEZA)});M.dropMachineSwitches({repo:'.',env:{PATH:'x',TYCON_PROFILE:'0'}});process.stdout.write(Object.keys(require.cache).map((f)=>require('path').basename(f)).join())`;
  const suelta = spawnSync(process.execPath, ['-e', guion], { encoding: 'utf8', env: L.env() });
  assert.equal(suelta.status, 0, suelta.stderr);
  assert.deepEqual([suelta.stdout.split(',').includes('mode-switches.js'), suelta.stdout.split(',').includes('env-switches.js')], [true, false]);
  assert.equal(L.texto('hook-errors.log'), '');
});

// --- T5 ------------------------------------------------------------------------------------------------------------------

/** Las fallas de la pieza anotadas en hook-errors.log, con la marca que cuenta el aviso de fallas del arranque. */
const fallas = (L, texto = /./) => L.texto('hook-errors.log').split('\n').filter((l) => /^\[[^\]]+\] mode-switches FAILED OPEN: /.test(l) && texto.test(l)).length;

// 🔴 Falla con: un registro que no se puede leer contado como un modo elegido, o la pieza que tira y traba el trabajo.
test('T5 Variables_ModoIlegible @story-9.19 @ac-9', () => {
  const L = lab('record');
  const carpeta = path.join(L.repo, WMC.CARPETA);
  for (const f of fs.readdirSync(carpeta)) fs.writeFileSync(path.join(carpeta, f), '{ roto');
  assert.deepEqual(pieza().modesDecide({ repo: L.repo, casa: L.casa }), { decide: false, motivo: 'ninguno', medido: false });
  const env = { TYCON_STORY_GATE: 'off' };
  assert.deepEqual(pieza().dropMachineSwitches({ repo: L.repo, sessionId: SID, env, casa: L.casa, say: () => {} }).dropped, []);
  assert.equal(env.TYCON_STORY_GATE, 'off', 'con los modos apagados, lo que no se pudo medir queda como hoy');
  assert.equal(fallas(L, /no pude leer el modo de trabajo de .+ \(.+\)$/), 1, L.texto('hook-errors.log'));
  // con los modos prendidos decide sin mirar el registro
  assert.deepEqual(pieza().modesDecide({ repo: L.repo, casa: L.casa, live: true }), { decide: true, motivo: 'live', medido: true });
  for (const repo of [L.repo, null]) {
    const puesta = { TYCON_STORY_GATE: 'off' };
    assert.deepEqual(pieza().dropMachineSwitches({ repo, sessionId: SID, env: puesta, casa: L.casa, live: true, say: () => {} }).dropped, ['TYCON_STORY_GATE'], `repo ${repo}`);
    assert.deepEqual(puesta, {});
  }
  // un marcador roto o una carpeta que no es un repo no traban nada
  fs.writeFileSync(path.join(L.estado, 'active', `${SID}.json`), '{ roto');
  for (const repo of [L.repo, L.casa, path.join(L.casa, 'no-existe'), null, undefined, []]) {
    assert.deepEqual(pieza().dropMachineSwitches({ repo, sessionId: SID, env: { TYCON_STORY_GATE: 'off' }, casa: L.casa, say: () => {} }).dropped, []);
  }
  // y queda dicho, una vez por sesión y día: el marcador roto se anota aparte del registro roto
  assert.equal(fallas(L, /no pude leer el marcador de la corrida/), 1, L.texto('hook-errors.log'));
  assert.equal(fallas(L), 2, L.texto('hook-errors.log'));
});

// 🔴 Falla con: un registro roto que no se anota porque en el árbol hay otro, aceptado, de otra rama.
test('T5 RegistroRoto_ConOtroDeOtraRama_QuedaAnotado @story-9.19 @ac-9', () => {
  const L = lab('record');
  git(L.repo, 'checkout', '-q', '-b', 'wt/apilada');
  const env = { TYCON_STORY_GATE: 'off' };
  const quitar = () => pieza().dropMachineSwitches({ repo: L.repo, sessionId: SID, env, casa: L.casa, say: () => {} }).dropped;
  assert.deepEqual(quitar(), []);
  assert.equal(fallas(L), 0, 'el de otra rama solo no es una falla');
  fs.writeFileSync(path.join(L.repo, '.tycon', 'work-mode-choices', 'roto.json'), '{no es json');
  assert.deepEqual(quitar(), []);
  assert.equal(fallas(L, /no pude leer el modo de trabajo/), 1, L.texto('hook-errors.log'));
});

// 🔴 Falla con: la lista de variables que no se lee tomada por vacía: ninguna perdería su valor y nadie se enteraría.
test('T5 ListaRota_QuedaAnotada @story-9.19 @ac-9', () => {
  const L = lab('record');
  const leer = ES.leer;
  ES.leer = () => ({ ok: false, error: 'no es JSON', entradas: [] });
  try {
    const env = { TYCON_STORY_GATE: 'off' };
    const dicho = [];
    const quitar = () => pieza().dropMachineSwitches({ repo: L.repo, sessionId: SID, env, casa: L.casa, say: (t) => dicho.push(t) }).dropped;
    assert.deepEqual([quitar(), quitar(), env], [[], [], { TYCON_STORY_GATE: 'off' }]);
    assert.equal(fallas(L, /no pude leer la lista de variables \(no es JSON\)/), 1, L.texto('hook-errors.log'));
    assert.deepEqual(dicho, []);
    // sin dónde anotarla, la dice
    fs.rmSync(path.join(L.estado, 'escapes-anotados'), { recursive: true });
    fs.writeFileSync(path.join(L.estado, 'escapes-anotados'), '');
    assert.deepEqual(quitar(), []);
    assert.match(dicho.join('\n'), /no pude leer la lista de variables .*y no pude anotarlo/);
    assert.throws(() => pieza().switchesNotice({ repo: L.repo, env, casa: L.casa }), /no pude leer la lista/, 'el aviso de arranque la dice con sus errores');
  } finally { ES.leer = leer; }
});

// 🔴 Falla con: la respuesta «¿deciden los modos?» sacada de otra rama, o distinta de lo que dice el marcador.
test('T5 ModosDeciden_CadaFuente @story-9.19 @ac-8', () => {
  const L = lab('record');
  const M = pieza();
  assert.deepEqual(M.modesDecide({ repo: L.repo, casa: L.casa }), { decide: true, motivo: 'registro', medido: true });
  assert.deepEqual(M.modesDecide({ repo: path.join(L.repo, 'src'), casa: L.casa }).motivo, 'registro', 'desde una subcarpeta');
  assert.deepEqual(M.modesDecide({ marker: { workMode: { id: 'x' } } }), { decide: true, motivo: 'workMode', medido: true });
  git(L.repo, 'checkout', '-q', '-b', 'wt/otra');
  assert.equal(M.modesDecide({ repo: L.repo, casa: L.casa }).decide, false, 'el registro es de otra rama');
  assert.deepEqual(M.modesDecide({ repo: lab().repo, casa: L.casa }), { decide: false, motivo: 'ninguno', medido: true });
});

// 🔴 Falla con: un modo que no se pudo medir (sin rama, o con la lectura del registro rota) contado como «no hay modo».
test('T5 SinPoderMedir_DiceQueNoMidio @story-9.19 @ac-9', () => {
  const L = lab('record');
  const M = pieza();
  const dicho = [];
  const pedir = () => M.modesDecide({ repo: L.repo, casa: L.casa, falla: (tema, porQue) => dicho.push(porQue) });
  git(L.repo, 'checkout', '-q', '--detach');
  assert.deepEqual(pedir(), { decide: false, motivo: 'ninguno', medido: false });
  const leer = WMC.read;
  WMC.read = () => { throw new Error('disco ocupado'); };
  try { assert.deepEqual(pedir(), { decide: false, motivo: 'ninguno', medido: false }); } finally { WMC.read = leer; }
  assert.equal(dicho.length, 2);
  assert.match(dicho[0], /en qué rama está/);
  assert.match(dicho[1], /disco ocupado/);
});

// 🔴 Falla con: un freno que tranca todo, o que deja de frenar, porque la pieza no carga; o una falta que nadie dice.
test('T5 SinLaPieza_LosFrenosSiguenYLoDicen @story-9.19 @ac-9', () => {
  const L = lab('record');
  const rota = path.join(L.casa, 'rota.js');
  // con el código de un archivo que falta: es la falla que el freno de escrituras cuenta como pieza rota y frena todo
  fs.writeFileSync(rota, "const M = require('module'); const cargar = M._load;\n"
    + "M._load = function (id, ...r) { if (/mode-switches\\.js$/.test(id)) throw Object.assign(new Error('pieza rota'), { code: 'MODULE_NOT_FOUND' }); return cargar.call(this, id, ...r); };\n");
  const env = { NODE_OPTIONS: `--require ${STUB} --require ${rota}` };
  const mira = consola(L, 'ls', env);
  assert.equal(mira.status, 0, contar(mira));
  const escribe = consola(L, "cat > src/b.js <<'EOF'\nx\nEOF", env);
  assert.equal(escribe.status, 2, contar(escribe));
  assert.match(L.texto('hook-errors.log'), /on-bash-write-gate[^\n]*pieza rota/);
  assert.match(guardar(L, env).stderr, /no pude mirar las variables de la máquina \(pieza rota\)/);
  const cierre = L.correr('on-stop-dod-gate.js', [], env, { session_id: SID, cwd: L.repo, hook_event_name: 'Stop' });
  assert.equal(cierre.status, 0, contar(cierre));
  for (const g of ['on-pre-commit.js', 'on-stop-dod-gate.js']) assert.ok(L.texto('hook-errors.log').includes(`${g} FAILED OPEN: no pude mirar las variables de la máquina (pieza rota)`), g);
  const arranque = arrancar(L, env);
  assert.equal(arranque.status, 0, contar(arranque));
  assert.match(arranque.stdout, /no se pudo mirar si hay variables de la máquina sin efecto \(pieza rota\)/);
});

// 🔴 Falla con: una puerta que anota la sesión del entorno y no la del evento, que es la que está trabajando.
test('T5 SesionDelEvento_EsLaQueSeAnota @story-9.19 @ac-10', () => {
  for (const correr of [(L, e) => editar(L, 'Write', { file_path: path.join(L.repo, 'src', 'b.js'), content: 'x\n' }, e),
    (L, e) => consola(L, 'ls', e), (L, e) => guardar(L, e),
    (L, e) => L.correr('on-stop-dod-gate.js', [], e, { session_id: SID, cwd: L.repo, hook_event_name: 'Stop' })]) {
    const L = lab('record');
    const r = correr(L, { TYCON_STORY_GATE: 'off', CLAUDE_CODE_SESSION_ID: 'otra-sesion' });
    assert.deepEqual(renglones(L).map((f) => f.sessionId), [SID], contar(r));
  }
});

// 🔴 Falla con: `LIVE` sacado de work-mode-choice.js sin tocar la pieza, que lo leería como «los modos no están prendidos».
test('T5 Live_EsUnSiONo @story-9.19 @ac-8', () => {
  assert.equal(typeof require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js')).LIVE, 'boolean',
    'LIVE ya no es verdadero o falso: hay que cambiar también modesDecide, en skills/tycon-pipeline/scripts/lib/mode-switches.js, que decide con él');
});

// --- T6 ------------------------------------------------------------------------------------------------------------------

const PIERDEN = { TYCON_STORY_GATE: ['off'], TYCON_STORY_SKILL_GATE: ['off'], TYCON_ADVISORS_GATE: ['off'], TYCON_ROSTER_GATE: ['off'],
  TYCON_ATDD_PREEDIT_GATE: ['off'], TYCON_LEDGER_VISIBLE: ['off'], TYCON_MUTATION_CHECK: ['off'], TYCON_STATUS_GATE: ['off'],
  TYCON_ATDD_COMMIT_GATE: ['off', 'warn'], TYCON_STORY_EVIDENCE_GATE: ['off', 'warn'], TYCON_NO_LIVENESS_PRECOMMIT: ['1'],
  TYCON_SMOKE_REDACT: ['0'], TYCON_STORY_REVIEW: ['0'], DOD_BYPASS: ['1'] };
const QUEDAN = ['TYCON_RUNTIME_MATRIX_LEGACY', 'TYCON_RUNTIME_MATRIX_NO_MUTATION_CHECK', 'TYCON_NO_DEEP_REVIEW', 'TYCON_TEST_GATE', 'TYCON_CONFIG_LINT', 'TYCON_SQL_COMPILE', 'TYCON_COMPARE_SANDBOX'];

// 🔴 Falla con: una variable de las que apagan un control sin decir en la lista qué le pasa con los modos.
test('T6 Lista_LasVeintiuna_DicenQuePasa @story-9.19 @ac-3 @ac-4', () => {
  const con = ES.leer().entradas.filter((e) => e.with_modes);
  assert.deepEqual(Object.fromEntries(con.filter((e) => e.with_modes.drops).map((e) => [e.nombre, e.with_modes.drops]).sort()), Object.fromEntries(Object.entries(PIERDEN).sort()));
  assert.deepEqual(con.filter((e) => e.with_modes.stays).map((e) => e.nombre).sort(), [...QUEDAN].sort());
  assert.deepEqual(con.filter((e) => e.with_modes.notice).map((e) => e.nombre), ['TYCON_TEST_GATE']);
  // cada una de las que pierden tiene su escenario, con cada valor que pierde
  assert.deepEqual([...new Set(ESCENARIOS.map((x) => `${x.variable}=${x.valor}`))].sort(), Object.entries(PIERDEN).flatMap(([n, vs]) => vs.map((v) => `${n}=${v}`)).sort());
  // la búsqueda barata de la pieza ve a todas las que pierden o se avisan, y a ninguna otra
  assert.deepEqual(ES.leer().entradas.map((e) => e.nombre).filter((n) => pieza().COULD_BE_OURS.test(n)).sort(), [...Object.keys(PIERDEN), 'TYCON_TEST_GATE'].sort());
});

// --- T7 ------------------------------------------------------------------------------------------------------------------

const P = 'skills/tycon-pipeline/scripts/';
const PUERTAS = [`${P}dispatch.js`, `${P}on-bash-write-gate.js`, `${P}on-pre-commit.js`, `${P}on-stop-dod-gate.js`, `${P}marker.js`, `${P}pipeline.js`,
  `${P}lib/smoke-secrets.js`, 'scripts/hooks/advisor-liveness-on-change.js'];
/** Por lector que no es una puerta: por qué función se llega a su lectura y qué archivos la llaman. */
const DETRAS = {
  [`${P}on-story-gate.js`]: { nombra: 'on-story-gate.js',desde: [`${P}dispatch.js`] },
  [`${P}on-story-skill-gate.js`]: { nombra: 'on-story-skill-gate.js',desde: [`${P}dispatch.js`] },
  [`${P}on-atdd-preedit.js`]: { nombra: 'on-atdd-preedit.js',desde: [`${P}dispatch.js`] },
  [`${P}on-frontmatter-write.js`]: { nombra: 'on-frontmatter-write.js',desde: [`${P}dispatch.js`] },
  [`${P}lib/marker-adhoc.js`]: { nombra: 'marker-adhoc.js', desde: [`${P}marker.js`] },
  [`${P}lib/marker-complete-step.js`]: { nombra: 'marker-complete-step.js', desde: [`${P}marker.js`] },
  [`${P}lib/mutation-gate.js`]: { nombra: 'mutation-gate.js', desde: [`${P}lib/marker-complete-step.js`] },
  [`${P}lib/story-claim-check.js`]: { nombra: 'insistir', desde: [`${P}on-stop-dod-gate.js`] },
  [`${P}lib/bash-gate-scripts.js`]: { nombra: 'frenoBorrarYArmados', desde: [`${P}on-bash-write-gate.js`] },
  [`${P}lib/atdd-commit-gate.js`]: { nombra: 'resolveModeForCheck|resolveEvidenceMode', desde: [`${P}on-pre-commit.js`] },
  // con `todos: true` arma la lista entera para mostrarla y no mira la variable
  [`${P}lib/pipeline-reviewers.js`]: { nombra: 'cmdValidators|cmdStoryReviewGate|computeStoryReviewGate|computeValidadores(?!\\(\\{[^}]*todos: true)', desde: [`${P}pipeline.js`] },
};
/** Los que leen el texto del comando del agente y no la variable del proceso: no hay entorno que limpiar. */
const DEL_COMANDO = ['scripts/hooks/safety-guard-pre.sh'];
const leerDelArbol = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
/** Los renglones de código de un archivo, sin los de comentario. */
const codigo = (rel) => leerDelArbol(rel).split('\n').filter((l) => !/^\s*(\/\/|\/?\*)/.test(l)).join('\n');

// 🔴 Falla con: un lector nuevo de una de las catorce al que se llega sin pasar por una puerta, o una puerta sacada.
test('T7 Puertas_CadaLector_EstaDetras @story-9.19 @ac-14', () => {
  for (const f of PUERTAS) assert.match(codigo(f), /mode-switches\.js'\)\s*\.dropMachineSwitches\(/, `${f} no llama a la pieza`);
  const lecturas = ES.lecturas(RAIZ);
  const lectores = new Set();
  for (const n of Object.keys(PIERDEN)) for (const f of [...(lecturas.get(n) || []), ...ES.entrada(n).lectores]) lectores.add(f);
  const sinPuerta = [...lectores].filter((f) => !PUERTAS.includes(f) && !DETRAS[f] && !DEL_COMANDO.includes(f) && f !== `${P}lib/mode-switches.js`);
  assert.deepEqual(sinPuerta, [], 'lectores a los que no se sabe si se llega por una puerta');
  assert.deepEqual(Object.keys(DETRAS).filter((f) => !lectores.has(f)), [], 'ya no leen ninguna de las catorce');
  // a cada lector de adentro sólo lo llaman los suyos, y la cadena termina en una puerta
  const archivos = spawnSync('git', ['ls-files', '*.js', '*.sh'], { cwd: RAIZ, encoding: 'utf8' }).stdout.split('\n')
    .filter((f) => f && !/(^|\/)(tests|controls-bench|node_modules)\//.test(f) && !/\.test\.js$/.test(f) && fs.existsSync(path.join(RAIZ, f)));
  const textos = new Map(archivos.map((f) => [f, codigo(f)]));
  // los ganchos que se registran en cada herramienta, con cómo se lanza cada uno
  const lista = JSON.parse(leerDelArbol('scripts/setup/hooks-list.json')).hooks.map((h) => `/${h.spec}`);
  const ganchos = [...lista, ...(leerDelArbol('adapters/codex/hooks.json').match(/"command":.*/g) || [])].join('\n');
  assert.match(ganchos, /\/on-bash-write-gate\.js/, 'las listas de ganchos se leyeron');
  for (const [lector, { nombra, desde }] of Object.entries(DETRAS)) {
    // lo que llama: su nombre de archivo escrito en el código (una carga o la tabla del despachador), o la llamada a su función
    const re = nombra.endsWith('.js') ? new RegExp(`['"/]${nombra.replace('.', '\\.')}['"]`) : new RegExp(`\\b(?:${nombra})\\s*\\(`);
    const quienes = [...textos].filter(([f, t]) => f !== lector && re.test(t)).map(([f]) => f);
    assert.deepEqual(quienes, desde, `a ${lector} lo llaman otros`);
    // ni es un gancho suelto: correría sin pasar por la puerta
    assert.doesNotMatch(ganchos, new RegExp(`/${path.basename(lector).replace('.', '\\.')}(?![\\w-])`), `${lector} está registrado como gancho`);
    for (const f of desde) assert.ok(PUERTAS.includes(f) || (DETRAS[f] && DETRAS[f].desde.every((g) => PUERTAS.includes(g))), `${f} no lleva a una puerta`);
  }
});

// --- T8 ------------------------------------------------------------------------------------------------------------------

const arrancar = (L, env, ev = {}) => L.correr(path.join(RAIZ, 'scripts', 'hooks', 'extension-notices.js'), [], env,
  { session_id: SID, cwd: L.repo, hook_event_name: 'SessionStart', source: 'startup', ...ev });
// 🔴 Falla con: el aviso dicho sin modos, o callado con ellos; o la variable de las pruebas sin avisar.
test('T8 Aviso_SoloConModosYVariable @story-9.19 @ac-15', () => {
  const puestas = { TYCON_STORY_GATE: 'off', TYCON_TEST_GATE: '1' };
  const sinModos = lab();
  const callado = arrancar(sinModos, puestas);
  assert.equal(callado.stdout, arrancar(sinModos, {}).stdout, 'sin modos, la salida es la misma con la variable o sin ella');
  assert.doesNotMatch(callado.stdout + callado.stderr, /TYCON_STORY_GATE|TYCON_TEST_GATE/);
  const L = lab('record');
  assert.doesNotMatch(arrancar(L, { TYCON_STORY_GATE: 'on' }).stdout, /TYCON_STORY_GATE/, 'sin un valor que se pierda no hay aviso');
  assert.match(arrancar(L, { TYCON_TEST_GATE: '1' }).stdout, /TYCON_TEST_GATE/, 'la de las pruebas, sola, también se avisa');
  // también con los avisos de la extensión apagados: esa variable no calla éste
  for (const extra of [{}, { TYCON_EXTENSION_NOTICES: '0' }]) {
    const r = arrancar(L, { ...puestas, ...extra });
    assert.equal(r.status, 0, contar(r));
    const j = JSON.parse(r.stdout);
    for (const texto of [j.systemMessage, j.hookSpecificOutput.additionalContext]) {
      assert.match(texto, /TYCON_STORY_GATE=off/, contar(r));
      assert.match(texto, /TYCON_TEST_GATE/);
      assert.match(texto, /sacala|sacalas/);
    }
  }
  // es sólo del arranque, y en la CI vale la regla de hoy
  for (const extra of [{}, { TYCON_EXTENSION_NOTICES: '0' }]) {
    const despues = arrancar(L, { ...puestas, ...extra }, { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } });
    assert.doesNotMatch(despues.stdout + despues.stderr, /TYCON_STORY_GATE|TYCON_TEST_GATE/, contar(despues));
    const ci = arrancar(L, { ...puestas, ...extra, TF_BUILD: 'True' });
    assert.doesNotMatch(ci.stdout + ci.stderr, /TYCON_STORY_GATE|TYCON_TEST_GATE/, contar(ci));
  }
  // el aviso mira y no quita ni anota: eso lo hace la puerta de cada control
  assert.deepEqual(renglones(L), []);
});
