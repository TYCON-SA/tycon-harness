#!/usr/bin/env node
/**
 * codex-reviewers.test.js — bajo Codex, los revisores los lanza el pipeline (`pipeline.js reviewers-run`), no el modelo.
 *
 * El caso: con Codex, el paso «Revisores» le pedía al modelo que lanzara cada revisor como agente aparte. Un modelo que no
 * usa esa herramienta no lanzaba ninguno, y `check-count` no tenía qué contar. El lanzador corre cada revisor como un
 * proceso `codex exec -p <revisor>` aparte y deja la misma constancia que el gancho.
 *
 * `codex` de mentira: un guion al frente del PATH que anota cada llamada (argumentos, si la entrada estuvo cerrada, cuándo
 * empezó y terminó) y escribe el reporte en el archivo de `-o`. Todo con HOME temporal: el estado real no se toca.
 *
 * stable-data: lee el reloj a propósito — mide cuántos revisores estuvieron vivos a la vez (inicio y fin de cada
 * proceso) y cuánto tardó el tope en cortar; ninguna aserción compara contra una fecha fija.
 *
 * 🔴 Mutaciones que los ponen en rojo: lanzar sin cerrar la entrada (T1), ventana de más de 4 o de más de 2 con el pase en
 * vuelo (T2), ignorar la sesión del marcador (T3), contar una línea del lanzador sin reporte o con salida ≠ 0 (T4, T5, T6),
 * relanzar un revisor ya hecho o dejar vivo el de la corrida cortada (T16).
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, spawn, execFileSync } = require('child_process');
// en Windows Node no lanza un guion sin extensión: el codex falso lleva su lanzador .exe al lado (T-1076)
const { windowsShim } = require('../../../../scripts/tests/lib/fake-tool.js');

const SCRIPTS = path.join(__dirname, '..');
const PIPELINE = path.join(SCRIPTS, 'pipeline.js');
const REPO_ROOT = path.join(SCRIPTS, '..', '..', '..');
const SID = 'test-codex-reviewers';

const FAKE_CODEX = `#!/usr/bin/env node
const fs = require('fs');
const argv = process.argv.slice(2);
const adv = argv[argv.indexOf('-p') + 1];
const out = argv[argv.indexOf('-o') + 1];
const todo = (JSON.parse(process.env.FAKE_CODEX_BEHAVIOR || '{}')[adv]) || {};
// la segunda corrida del pedido del renglón (8.296) escribe su propio -o: <revisor>.retry.md, con su propio comportamiento
const esRetry = /\\.retry\\.md$/.test(out);
const beh = esRetry ? (todo.retry || {}) : todo;
let stdinClosed = false;
try { stdinClosed = fs.fstatSync(0).isCharacterDevice() || fs.readFileSync(0).length === 0; } catch { stdinClosed = true; }
const rec = { adv, argv, stdinClosed, pid: process.pid, start: Date.now(), retry: esRetry };
fs.appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ ...rec, event: 'start' }) + '\\n');
const fin = () => {
  if (!beh.noReport) fs.writeFileSync(out, '## ' + adv + (beh.noVerdict ? '\\nLimpio, 0 hallazgos\\n' : '\\nVeredicto: limpio\\n'));
  fs.appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ adv, pid: process.pid, event: 'end', end: Date.now() }) + '\\n');
  if (beh.stderr) process.stderr.write(beh.stderr);
  process.exit(beh.exit || 0);
};
if (beh.wrapperHang) {
  // como el codex de npm: un envoltorio que lanza el binario real con la salida heredada, y los dos quedan colgados
  const nieto = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
  fs.appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ adv, event: 'grandchild', pid: nieto.pid }) + '\\n');
  setInterval(() => {}, 1000);
} else if (beh.hang) setInterval(() => {}, 1000); else setTimeout(fin, beh.sleepMs || 50);
`;

function mkEnv(opts = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cxrev-home-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'cxrev-repo-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'cxrev-bin-'));
  const codexHome = path.join(home, '.codex');
  fs.mkdirSync(codexHome, { recursive: true });
  const fechas = { GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'user.email=noreply@example.com', '-c', 'user.name=lab', ...a], { stdio: 'ignore', env: { ...process.env, ...fechas } });
  fs.mkdirSync(path.join(repo, 'specs'));
  const storyPath = path.join(repo, 'specs', 'story-1.1.md');
  fs.writeFileSync(storyPath, ['---', 'epic: 1', 'story: "1.1"', 'title: "x"', 'status: in-progress', '---', '# Story 1.1', ''].join('\n'));
  fs.writeFileSync(path.join(repo, 'a.js'), 'module.exports = 1;\n');
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'init');
  if (opts.withCodex !== false) {
    fs.writeFileSync(path.join(bin, 'codex'), FAKE_CODEX, { mode: 0o755 });
    windowsShim(path.join(bin, 'codex'));
  }
  const advisors = opts.advisors || ['tycon-plugin-security-basics', 'tycon-silent-failure-hunter', 'tycon-spec-first-checker'];
  for (const a of advisors) if (!(opts.missingProfile || []).includes(a)) fs.writeFileSync(path.join(codexHome, `${a}.config.toml`), 'model = "x"\n');
  const stateDir = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(stateDir, 'active'), { recursive: true });
  fs.mkdirSync(path.join(stateDir, 'advisor-runs'), { recursive: true });
  const marker = {
    storyId: '1.1', storyPath, repoPath: repo, sessionId: SID, stepScheme: 2, startedAt: '2026-01-01T00:00:00.000Z',
    stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests'],
    stepsPending: ['reviewers', 'findings', 'prepare-commit'], filesTouched: ['a.js'], fileEvents: [],
    ...(opts.marker || {}),
  };
  fs.writeFileSync(path.join(stateDir, 'active', `${SID}.json`), JSON.stringify(marker, null, 2));
  const ctx = path.join(home, 'context.md');
  fs.writeFileSync(ctx, '# contexto\n');
  const logPath = path.join(stateDir, 'advisor-runs', `${SID}.jsonl`);
  fs.writeFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), event: 'step5-start', expected: advisors, iter: 1, context_file: ctx }) + '\n');
  const fakeLog = path.join(home, 'fake-codex.jsonl');
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: codexHome, CODEX_SESSION_ID: SID, FAKE_CODEX_LOG: fakeLog,
    FAKE_CODEX_BEHAVIOR: JSON.stringify(opts.behavior || {}), PATH: `${bin}${path.delimiter}${opts.withCodex === false ? '/usr/bin:/bin' : process.env.PATH}`,
    TYCON_PACKS_DEFAULT: 'none', TYCON_AUTO_SNAPSHOT: opts.snapshot ? '1' : '0', ...(opts.env || {}) };
  delete env.CLAUDE_CODE_SESSION_ID; delete env.TYCON_SESSION_ID; delete env.CLAUDE_CONFIG_DIR;
  // sin la carpeta de node: ahí suele estar instalado el `codex` real
  if (opts.withCodex === false) env.PATH = `${bin}${path.delimiter}/usr/bin${path.delimiter}/bin`;
  return { home, repo, storyPath, logPath, fakeLog, env, advisors, stateDir, marker };
}

const runReviewers = (e, extra = []) => spawnSync(process.execPath, [PIPELINE, 'reviewers-run', '--repo', e.repo, '--story', e.storyPath, ...extra], { cwd: e.repo, env: e.env, encoding: 'utf8', timeout: 60000 });
const checkCount = (e) => spawnSync(process.execPath, [PIPELINE, 'check-count', '--repo', e.repo, '--story', e.storyPath, '--files', 'a.js'], { cwd: e.repo, env: e.env, encoding: 'utf8', timeout: 60000 });
const fakeCalls = (e) => (fs.existsSync(e.fakeLog) ? fs.readFileSync(e.fakeLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const ledger = (e) => fs.readFileSync(e.logPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
function reportsDir(e) {
  const base = path.join(e.repo, '.advisors', 'pipeline-runs');
  if (!fs.existsSync(base)) return null;
  const run = fs.readdirSync(base).find((d) => fs.existsSync(path.join(base, d, 'step-05-advisor-reports')));
  return run ? path.join(base, run, 'step-05-advisor-reports') : null;
}
function maxAlive(calls) {
  const ev = [];
  for (const c of calls) ev.push([c.event === 'start' ? c.start : c.end, c.event === 'start' ? 1 : -1]);
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0; let max = 0;
  for (const [, d] of ev) { cur += d; max = Math.max(max, cur); }
  return max;
}

test('ReviewersRun_LaunchesEachReviewer_AsSeparateCodexProcess @story-8.97 @ac-1', () => {
  const e = mkEnv();
  const r = runReviewers(e);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  const starts = fakeCalls(e).filter((c) => c.event === 'start');
  assert.deepStrictEqual(starts.map((c) => c.adv).sort(), [...e.advisors].sort());
  for (const c of starts) {
    assert.strictEqual(c.argv[0], 'exec');
    assert.ok(c.stdinClosed, `${c.adv}: la entrada quedó abierta`);
    assert.ok(c.argv.some((a) => a.includes(path.join(e.home, 'context.md'))), `${c.adv}: sin el context_file`);
  }
  const dir = reportsDir(e);
  assert.ok(dir, 'sin carpeta de reportes');
  for (const a of e.advisors) assert.ok(fs.statSync(path.join(dir, `${a}.md`)).size > 0, `falta el reporte de ${a}`);

  // el revisor con su propio contexto (context_file_overrides) recibe ése, no el común
  const e2 = mkEnv();
  const propio = path.join(e2.home, 'contexto-propio.md');
  fs.writeFileSync(propio, '# propio\n');
  const linea = JSON.parse(fs.readFileSync(e2.logPath, 'utf8').trim());
  linea.context_file_overrides = { 'tycon-spec-first-checker': propio };
  fs.writeFileSync(e2.logPath, JSON.stringify(linea) + '\n');
  assert.strictEqual(runReviewers(e2).status, 0);
  const calls = fakeCalls(e2).filter((c) => c.event === 'start');
  assert.ok(calls.find((c) => c.adv === 'tycon-spec-first-checker').argv.some((a) => a.includes(propio)), 'no le pasó su contexto propio');
  assert.ok(!calls.find((c) => c.adv === 'tycon-plugin-security-basics').argv.some((a) => a.includes(propio)), 'el contexto propio le llegó a otro revisor');
});

test('ReviewersRun_Window_AtMostFourAlive @story-8.97 @ac-1', () => {
  const seven = ['tycon-plugin-security-basics', 'tycon-silent-failure-hunter', 'tycon-spec-first-checker', 'tycon-ac-coverage-checker',
    'tycon-deferral-tracker', 'tycon-plugin-tests-coverage', 'tycon-story-validator'];
  const slow = Object.fromEntries(seven.map((a) => [a, { sleepMs: 400 }]));
  const e = mkEnv({ advisors: seven, behavior: slow });
  assert.strictEqual(runReviewers(e).status, 0);
  const m = maxAlive(fakeCalls(e));
  assert.ok(m <= 4 && m >= 2, `vivos a la vez: ${m}`);

  const e2 = mkEnv({ advisors: seven, behavior: slow, marker: { adversarial: { runId: 'r1', launchedAt: new Date().toISOString(), launchedAtStep: '5b' } } });
  assert.strictEqual(runReviewers(e2).status, 0);
  assert.ok(maxAlive(fakeCalls(e2)) <= 2, `con el pase adversarial en vuelo: ${maxAlive(fakeCalls(e2))} vivos`);
});

test('ReviewersRun_OllamaSession_PassesProviderAndModel @story-8.97 @ac-2', () => {
  const e = mkEnv({ marker: { codexSession: { oss: true, provider: 'ollama', model: 'kimi-k2.7-code:cloud' } } });
  const run = runReviewers(e);
  assert.strictEqual(run.status, 0);
  // el anuncio (regla B) dice cada revisor con su modelo
  for (const a of e.advisors) assert.match(run.stderr, new RegExp(`${a} \\(kimi-k2\\.7-code:cloud\\)`), `el anuncio no dice el modelo de ${a}`);
  for (const c of fakeCalls(e).filter((x) => x.event === 'start')) {
    const a = c.argv.join(' ');
    assert.ok(a.includes('--oss --local-provider ollama'), a);
    assert.ok(a.includes('-m kimi-k2.7-code:cloud'), a);
  }
  const lines = ledger(e).filter((l) => l.launcher === 'pipeline');
  assert.ok(lines.every((l) => l.model === 'kimi-k2.7-code:cloud'));

  const e2 = mkEnv();
  assert.strictEqual(runReviewers(e2).status, 0);
  for (const c of fakeCalls(e2).filter((x) => x.event === 'start')) {
    assert.ok(!c.argv.includes('-m'), 'sin sesión de Codex, el modelo es el del perfil');
    assert.ok(!c.argv.includes('--oss'));
  }

  // `start --codex-session` lo guarda en el marcador
  const e3 = mkEnv();
  fs.unlinkSync(path.join(e3.stateDir, 'active', `${SID}.json`));
  // `start` escribe el marcador con el marker.js del arnés instalado en el HOME: el de este árbol. Y arranca sólo
  // fuera de la rama protegida, con la story lista para empezar.
  fs.symlinkSync(REPO_ROOT, path.join(e3.home, '.claude', 'agent-skills'));
  fs.writeFileSync(e3.storyPath, fs.readFileSync(e3.storyPath, 'utf8').replace('status: in-progress', 'status: ready-for-dev'));
  execFileSync('git', ['-C', e3.repo, 'checkout', '-qb', 'story/1.1'], { stdio: 'ignore' });
  spawnSync(process.execPath, [PIPELINE, 'start', '--story', e3.storyPath, '--repo', e3.repo, '--brief', '--no-autonomous',
    '--codex-session', '{"oss":true,"provider":"ollama","model":"kimi-k2.7-code:cloud"}'], { cwd: e3.repo, env: e3.env, encoding: 'utf8', timeout: 60000 });
  const m = JSON.parse(fs.readFileSync(path.join(e3.stateDir, 'active', `${SID}.json`), 'utf8'));
  assert.deepStrictEqual(m.codexSession, { oss: true, provider: 'ollama', model: 'kimi-k2.7-code:cloud' });

  // una opción de la sesión no afloja el sandbox ni la aprobación de los revisores
  const floja = spawnSync(process.execPath, [PIPELINE, 'start', '--story', e3.storyPath, '--repo', e3.repo, '--brief', '--no-autonomous',
    '--codex-session', '{"oss":true,"provider":"ollama","model":"m","config":["sandbox_mode=danger-full-access"]}'], { cwd: e3.repo, env: e3.env, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(floja.status, 2);
  assert.match(floja.stderr, /sandbox/);

  // un proveedor sin `oss` frena: Codex lo ignoraría y correría con su proveedor por defecto
  const sinOss = spawnSync(process.execPath, [PIPELINE, 'start', '--story', e3.storyPath, '--repo', e3.repo, '--brief', '--no-autonomous',
    '--codex-session', '{"provider":"ollama","model":"m"}'], { cwd: e3.repo, env: e3.env, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(sinOss.status, 2);
  assert.match(sinOss.stderr, /oss/);

  // la sesión de Codex es de la corrida: otra story en la misma sesión no la hereda
  const otra = path.join(e3.repo, 'specs', 'story-2.2.md');
  fs.writeFileSync(otra, ['---', 'epic: 2', 'story: "2.2"', 'title: "y"', 'status: ready-for-dev', '---', '# Story 2.2', ''].join('\n'));
  const setOtra = spawnSync(process.execPath, [path.join(SCRIPTS, 'marker.js'), 'set', JSON.stringify({ storyId: '2.2', storyPath: otra, repoPath: e3.repo,
    stepScheme: 2, stepsPending: ['validate-story', 'plan', 'approve-plan', 'implement'] }), '--replace'], { cwd: e3.repo, env: e3.env, encoding: 'utf8', timeout: 30000 });
  assert.strictEqual(setOtra.status, 0, setOtra.stderr);
  const m2 = JSON.parse(fs.readFileSync(path.join(e3.stateDir, 'active', `${SID}.json`), 'utf8'));
  assert.strictEqual(m2.codexSession, undefined, 'la story nueva heredó la sesión de Codex de la anterior');
});

test('ReviewersRun_WritesTheRunLine_CheckCountCountsIt @story-8.97 @ac-3', () => {
  const e = mkEnv({ snapshot: true });
  assert.strictEqual(runReviewers(e).status, 0);
  // la línea cae en el mismo archivo que lee check-count: la sesión de CODEX_SESSION_ID
  const lines = ledger(e).filter((l) => l.launcher === 'pipeline');
  assert.deepStrictEqual(lines.map((l) => l.advisor).sort(), [...e.advisors].sort());
  for (const l of lines) {
    assert.strictEqual(l.exit, 0);
    assert.ok(l.report && fs.existsSync(l.report));
    assert.strictEqual(l.story, '1.1');
  }
  const cc = checkCount(e);
  assert.strictEqual(cc.status, 0, cc.stderr);
  // la foto de la vuelta (o su rechazo, con su motivo) y el registro de revisores: lo mismo que deja el gancho
  assert.ok(ledger(e).some((l) => l.event === 'auto-snapshot'), 'sin el sello de la ronda');
  assert.ok(fs.existsSync(path.join(path.dirname(reportsDir(e)), 'review-roster.json')), 'sin el registro de revisores');

  // un reporte que existe pero está vacío no cuenta
  const e3 = mkEnv({ behavior: { 'tycon-silent-failure-hunter': { noReport: true } }, snapshot: true });
  assert.strictEqual(runReviewers(e3).status, 1);
  fs.writeFileSync(path.join(reportsDir(e3), 'tycon-silent-failure-hunter.md'), '');
  const cc3 = checkCount(e3);
  assert.notStrictEqual(cc3.status, 0);
  assert.match(cc3.stderr, /tycon-silent-failure-hunter.*sin reporte/);
  // el que no dejó reporte no entra al registro de autoría ni sella la ronda
  const roster3 = path.join(path.dirname(reportsDir(e3)), 'review-roster.json');
  assert.ok(!fs.existsSync(roster3) || !fs.readFileSync(roster3, 'utf8').includes('tycon-silent-failure-hunter'), 'el registro de autoría lista a un revisor sin reporte');
  assert.ok(!ledger(e3).some((l) => l.event === 'auto-snapshot'));

  // una línea escrita a mano sin su reporte no cuenta
  const e2 = mkEnv();
  for (const a of e2.advisors) fs.appendFileSync(e2.logPath, JSON.stringify({ ts: new Date().toISOString(), advisor: a, model: null, repo: e2.repo, story: '1.1', launcher: 'pipeline', exit: 0, report: path.join(e2.home, 'no-existe.md') }) + '\n');
  const cc2 = checkCount(e2);
  assert.notStrictEqual(cc2.status, 0);
  assert.match(cc2.stderr, /sin reporte/);
});

// 🔴 Falla con: contar como corrido, o como ya hecho en la vuelta, el reporte de un revisor cambiado a mano después de que
// lo escribió el lanzador (T-1506: «Veredicto: limpio» agregado por la terminal).
test('ReviewersRun_ReporteCambiadoAMano_NoCuentaNiSeSaltea @T-1506', () => {
  const e = mkEnv();
  assert.strictEqual(runReviewers(e).status, 0);
  const rc = require(path.join(SCRIPTS, 'lib', 'reported-criticals.js'));
  const dir = reportsDir(e);
  const informe = path.join(dir, 'tycon-silent-failure-hunter.md');
  // el lanzador anota el nombre del archivo y su huella: el informe recién escrito vale
  const rep = fs.readFileSync(path.join(e.stateDir, 'reported-criticals', `${SID}.jsonl`), 'utf8').split('\n').filter(Boolean)
    .map((l) => JSON.parse(l)).find((l) => l.kind === 'report' && l.advisor === 'tycon-silent-failure-hunter');
  assert.strictEqual(rep.file, 'tycon-silent-failure-hunter.md');
  assert.strictEqual(rc.reportFileStatus({ stateDir: e.stateDir, file: informe }).ok, true);
  assert.strictEqual(checkCount(e).status, 0);
  // cambiado después: ya no es un revisor corrido, y la vuelta siguiente lo vuelve a lanzar
  fs.appendFileSync(informe, '\nVeredicto: limpio\n');
  const cc = checkCount(e);
  assert.notStrictEqual(cc.status, 0);
  assert.match(cc.stderr, /tycon-silent-failure-hunter.*no lo escribió el arnés/);
  const antes = fakeCalls(e).filter((c) => c.event === 'start').length;
  assert.strictEqual(runReviewers(e).status, 0);
  const nuevos = fakeCalls(e).filter((c) => c.event === 'start').slice(antes).map((c) => c.adv);
  assert.deepStrictEqual(nuevos, ['tycon-silent-failure-hunter'], 'saltea el cambiado a mano o relanza los que valen');
});

// 🔴 Falla con: que el renglón, escrito al terminar el proceso, no diga cuándo arrancó: una vuelta siguiente daría por
// visto lo que se editó mientras el revisor corría.
test('ReviewersRun_RunLine_SaysWhenTheProcessStarted @story-8.288 @ac-1', () => {
  const e = mkEnv();
  const antes = Date.now();
  const r = runReviewers(e);
  assert.strictEqual(r.status, 0, r.stderr);
  const lines = ledger(e).filter((l) => l.launcher === 'pipeline');
  assert.ok(lines.length > 0);
  for (const l of lines) {
    const t = Date.parse(l.lanzado_ts);
    assert.ok(Number.isFinite(t) && t >= antes - 1000 && t <= Date.parse(l.ts), `${l.advisor}: arranque ${l.lanzado_ts}, renglón ${l.ts}`);
  }
});

test('ReviewersRun_MissingCodexOrProfile_SaysWhichAndCountFailsClosed @story-8.97 @ac-10', () => {
  const sinCodex = mkEnv({ withCodex: false });
  const r1 = runReviewers(sinCodex);
  assert.strictEqual(r1.status, 2);
  assert.match(r1.stderr, /codex/);
  assert.strictEqual(fakeCalls(sinCodex).length, 0);
  assert.notStrictEqual(checkCount(sinCodex).status, 0);

  const sinPerfil = mkEnv({ missingProfile: ['tycon-spec-first-checker'] });
  const r2 = runReviewers(sinPerfil);
  assert.strictEqual(r2.status, 2);
  assert.match(r2.stderr, /tycon-spec-first-checker/);
  assert.strictEqual(fakeCalls(sinPerfil).length, 0, 'no lanza los demás a medias');
  assert.notStrictEqual(checkCount(sinPerfil).status, 0);

  const falla = mkEnv({ behavior: { 'tycon-silent-failure-hunter': { exit: 1 } } });
  const r3 = runReviewers(falla);
  assert.strictEqual(r3.status, 1);
  const cc = checkCount(falla);
  assert.notStrictEqual(cc.status, 0);
  assert.match(cc.stderr, /tycon-silent-failure-hunter/);
});

test('ReviewersRun_Timeout_CutsOneAndTheRestFinish @story-8.97 @ac-11', () => {
  const e = mkEnv({ behavior: { 'tycon-spec-first-checker': { hang: true } }, env: { TYCON_REVIEWER_TIMEOUT_MS: '2000' } });
  const r = runReviewers(e);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout + r.stderr, /tycon-spec-first-checker.*timeout|timeout.*tycon-spec-first-checker/s);
  const lines = ledger(e).filter((l) => l.launcher === 'pipeline');
  // el que se cortó queda en su propia línea, no como revisor corrido (no completa la ronda ni entra al registro de autoría)
  assert.strictEqual(lines.find((l) => l.failed_advisor === 'tycon-spec-first-checker').exit, 'timeout');
  assert.ok(!lines.some((l) => l.advisor === 'tycon-spec-first-checker'), 'el revisor cortado quedó anotado como corrido');
  assert.ok(!ledger(e).some((l) => l.event === 'auto-snapshot'), 'la ronda se selló con un revisor cortado');
  for (const a of ['tycon-plugin-security-basics', 'tycon-silent-failure-hunter']) assert.strictEqual(lines.find((l) => l.advisor === a).exit, 0);
  const cc = checkCount(e);
  assert.notStrictEqual(cc.status, 0);
  assert.match(cc.stderr, /tycon-spec-first-checker.*timeout/);

  // el codex de npm es un envoltorio: el tope corta también al binario que lanzó, y la corrida no se queda esperándolo
  const e2 = mkEnv({ behavior: { 'tycon-spec-first-checker': { wrapperHang: true } }, env: { TYCON_REVIEWER_TIMEOUT_MS: '2000' } });
  const t0 = Date.now();
  const r2 = runReviewers(e2);
  assert.strictEqual(r2.status, 1);
  assert.ok(Date.now() - t0 < 30000, `la corrida esperó al binario huérfano (${Date.now() - t0} ms)`);
  const nieto = fakeCalls(e2).find((c) => c.event === 'grandchild');
  assert.ok(nieto, 'el envoltorio de mentira no lanzó su binario');
  let vivo = true; try { process.kill(nieto.pid, 0); } catch { vivo = false; }
  if (vivo) { try { process.kill(nieto.pid, 'SIGKILL'); } catch { /* limpieza */ } }
  assert.ok(!vivo, 'el binario que lanzó el envoltorio quedó vivo después del tope');
});

test('ReviewersRun_Rerun_KillsLeftoversSkipsDone @story-8.97 @ac-4b', async () => {
  const e = mkEnv({ behavior: { 'tycon-spec-first-checker': { hang: true } } });
  const first = spawn(process.execPath, [PIPELINE, 'reviewers-run', '--repo', e.repo, '--story', e.storyPath], { cwd: e.repo, env: e.env, stdio: 'ignore' });
  // espera a que los dos rápidos terminen y el colgado esté vivo
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    const done = ledger(e).filter((l) => l.launcher === 'pipeline').length;
    if (done >= 2) break;
    await new Promise((res) => setTimeout(res, 100));
  }
  process.kill(first.pid, 'SIGKILL'); // una caída del lanzador: su hijo colgado queda vivo, huérfano
  const hung = fakeCalls(e).find((c) => c.event === 'start' && c.adv === 'tycon-spec-first-checker');
  assert.ok(hung, 'el revisor colgado no arrancó');
  let vivo = true; try { process.kill(hung.pid, 0); } catch { vivo = false; }
  assert.ok(vivo, 'el colgado tenía que seguir vivo tras cortar el lanzador');

  e.env.FAKE_CODEX_BEHAVIOR = '{}';
  const r = runReviewers(e);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  let sigue = true; try { process.kill(hung.pid, 0); } catch { sigue = false; }
  assert.ok(!sigue, 'el relanzado no cortó el proceso de la corrida anterior');
  const starts = fakeCalls(e).filter((c) => c.event === 'start');
  assert.strictEqual(starts.filter((c) => c.adv === 'tycon-plugin-security-basics').length, 1, 'relanzó uno ya hecho');
  assert.strictEqual(starts.filter((c) => c.adv === 'tycon-spec-first-checker').length, 2);
  assert.strictEqual(checkCount(e).status, 0);

  // un pid del registro que el sistema reusó para otro proceso no se corta
  const ajeno = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' });
  try {
    fs.writeFileSync(path.join(path.dirname(reportsDir(e)), 'reviewers-run.pids.json'), JSON.stringify({ iter: 1, procs: { 'tycon-spec-first-checker': { pid: ajeno.pid } } }));
    assert.strictEqual(runReviewers(e).status, 0);
    let vive = true; try { process.kill(ajeno.pid, 0); } catch { vive = false; }
    assert.ok(vive, 'cortó un proceso que no era el revisor');
  } finally { ajeno.kill('SIGKILL'); }
});

test('ReviewersRun_DeadRecordedPid_KillsOwnLeftoverChildren T-2031 — con el revisor anotado muerto, corta lo que él lanzó y es ese revisor', async () => {
  const CR = require(path.join(SCRIPTS, 'lib', 'codex-reviewers.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-t2031-'));
  const pidsFile = path.join(dir, 'reviewers-run.pids.json');
  const vivo = () => spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' });
  const propio = vivo();
  const ajeno = vivo();
  const muerto = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
  await new Promise((res) => muerto.on('exit', res));
  const startedAt = new Date().toISOString();
  const vive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  try {
    fs.writeFileSync(pidsFile, JSON.stringify({ iter: 1, procs: { 'tycon-a': { pid: muerto.pid, startedAt }, 'tycon-b': { pid: muerto.pid, startedAt } } }));
    const pedidos = [];
    const hijos = (pid, o) => {
      pedidos.push({ pid, startedAt: o.startedAt });
      return [
        { pid: ajeno.pid, comando: 'C:\\Windows\\system32\\conhost.exe 0x4' },
        { pid: propio.pid, comando: '"C:\\Program Files\\Git\\bin\\bash.exe" "codex" "exec" "-p" "tycon-a" "--sandbox" "read-only"' },
      ];
    };
    const r = CR.killLeftovers(pidsFile, { liveChildren: hijos });
    assert.deepStrictEqual(r, { cut: ['tycon-a'], unchecked: [] });
    assert.deepStrictEqual(pedidos, [{ pid: muerto.pid, startedAt }, { pid: muerto.pid, startedAt }], 'no preguntó por los hijos del anotado, desde su hora');
    for (let i = 0; i < 40 && vive(propio.pid); i++) await new Promise((res) => setTimeout(res, 50));
    assert.ok(!vive(propio.pid), 'no cortó al revisor que quedó vivo');
    assert.ok(vive(ajeno.pid), 'cortó un proceso que no era el revisor');
    // la lista no se pudo leer: no se corta nada y se avisa
    assert.deepStrictEqual(CR.killLeftovers(pidsFile, { liveChildren: () => null }), { cut: [], unchecked: ['tycon-a', 'tycon-b'] });
    assert.ok(vive(ajeno.pid));
    // uno vivo sin línea de comando legible: no se corta (puede no ser suyo), pero se avisa
    assert.deepStrictEqual(CR.killLeftovers(pidsFile, { liveChildren: () => [{ pid: ajeno.pid, comando: '' }] }), { cut: [], unchecked: ['tycon-a', 'tycon-b'] });
    assert.ok(vive(ajeno.pid), 'cortó uno sin línea de comando');
  } finally {
    for (const ch of [propio, ajeno]) { try { ch.kill('SIGKILL'); } catch { /* ya terminó */ } }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ClaudeCode_StepUnchanged_NoDoubleLaunch @story-8.97 @ac-4 @ac-13', () => {
  const step = fs.readFileSync(path.join(SCRIPTS, '..', 'steps', 'step-07-reviewers.md'), 'utf8');
  assert.match(step, /Agent\(subagent_type: "tycon-plugin-/, 'el paso dejó de lanzar con Agent(...) bajo Claude Code');
  // `reviewers-run` aparece sólo dentro de la sección de Codex
  const codex = step.match(/^### Bajo Codex[^\n]*\n([\s\S]*?)(?=^#{2,3} )/m);
  assert.ok(codex, 'falta la sección «Bajo Codex»');
  assert.match(codex[1], /pipeline\.js reviewers-run/);
  const fuera = step.replace(codex[0], '');
  assert.doesNotMatch(fuera, /reviewers-run/, 'reviewers-run aparece como instrucción fuera de la sección de Codex');
});

test('CodexProfiles_StillGenerated_NotHandEdited @story-8.97 @ac-14', () => {
  const r = spawnSync(process.execPath, [path.join(REPO_ROOT, 'build', 'generate.js'), '--check'], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 120000 });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});

// ── La red de los revisores: la caja de arena de Codex sin red no llega al modelo ──
// La marca la pone Codex en la terminal de una sesión con la caja de arena sin red (medido con codex-cli 0.162.1).

test('ReviewersRun_SinRed_NoLanza @story-8.108 @ac-5', () => {
  const e = mkEnv({ advisors: ['tycon-plugin-security-basics', 'tycon-spec-first-checker'], env: { CODEX_SANDBOX: 'seatbelt', CODEX_SANDBOX_NETWORK_DISABLED: '1' } });
  const antes = ledger(e).length;
  const r = runReviewers(e);
  assert.strictEqual(r.status, 2, r.stdout + r.stderr);
  assert.deepStrictEqual(fakeCalls(e), [], 'no tenía que lanzar ningún codex');
  assert.strictEqual(ledger(e).length, antes, 'no tenía que anotar ningún lanzamiento');
  assert.match(r.stderr, /caja de arena/);
  assert.match(r.stderr, /sin red/);
  assert.match(r.stderr, /fuera de la caja de arena/);
  assert.match(r.stderr, /aprob/);
  assert.match(r.stderr, /sandbox_workspace_write\.network_access/);
  assert.match(r.stderr, /todo comando/);
});

test('ReviewersRun_ConRed_LanzaComoHoy @story-8.108 @ac-5', () => {
  const e = mkEnv({ advisors: ['tycon-plugin-security-basics', 'tycon-spec-first-checker'], env: { CODEX_SANDBOX: 'seatbelt', CODEX_SANDBOX_NETWORK_DISABLED: '' } });
  const r = runReviewers(e);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.deepStrictEqual(fakeCalls(e).filter((c) => c.event === 'start').map((c) => c.adv).sort(), ['tycon-plugin-security-basics', 'tycon-spec-first-checker']);
});

test('ReviewersRun_OllamaInalcanzable_NombraLaCausa @story-8.108 @ac-6', () => {
  const ollama = 'Error: OSS setup failed: No running Ollama server detected. Start it with: `ollama serve` (after installing).\n';
  const e = mkEnv({ advisors: ['tycon-plugin-security-basics', 'tycon-spec-first-checker'],
    behavior: { 'tycon-plugin-security-basics': { exit: 1, noReport: true, stderr: ollama } } });
  const r = runReviewers(e);
  assert.strictEqual(r.status, 1, r.stdout + r.stderr);
  const linea = r.stderr.split('\n').find((l) => l.includes('tycon-plugin-security-basics salió 1'));
  assert.ok(linea, r.stderr);
  assert.match(linea, /no llegó a Ollama/);
  assert.match(linea, /tycon-plugin-security-basics\.stderr\.log/);
  const otra = r.stderr.split('\n').find((l) => l.includes('tycon-spec-first-checker') && /no llegó a Ollama/.test(l));
  assert.strictEqual(otra, undefined, 'el revisor que anduvo no lleva la causa');
});

// ── 8.296: Codex le pide el renglón de veredicto con una segunda corrida, una sola vez ─────────────────────────────────
//
// 🔴 Mutaciones que los ponen en rojo: no correr la segunda, correr una tercera, o relanzar al que falló (T8, T9, T10);
// pisar el primer reporte, perder el motivo de la segunda o anotar dos líneas de lanzamiento (T8, T25).

const SEC = 'tycon-plugin-security-basics';
const registroDe = (e) => {
  const f = path.join(e.stateDir, 'reported-criticals', `${SID}.jsonl`);
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};
const corridasDe = (e, adv = SEC) => fakeCalls(e).filter((c) => c.event === 'start' && c.adv === adv);

test('Codex_SinVeredicto_UnaSegundaCorridaMismoIter @story-8.296 @ac-10 @ac-16', () => {
  const e = mkEnv({ advisors: [SEC], behavior: { [SEC]: { noVerdict: true } } });
  const r = runReviewers(e);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  const corridas = corridasDe(e);
  assert.strictEqual(corridas.length, 2, JSON.stringify(corridas));
  const [primera, segunda] = corridas;
  assert.ok(!primera.retry && segunda.retry, 'la segunda no escribió su propio reporte');
  // el mismo perfil, el mismo contexto y la misma historia, con el pedido del renglón al final del prompt
  assert.strictEqual(segunda.argv[segunda.argv.indexOf('-p') + 1], SEC);
  const prompt = segunda.argv[segunda.argv.length - 1];
  assert.ok(prompt.includes(path.join(e.home, 'context.md')) && prompt.includes(e.storyPath), prompt);
  assert.match(prompt, /no trae el renglón de veredicto/);
  // los dos reportes quedan en la carpeta, el primero sin pisar
  const dir = reportsDir(e);
  assert.match(fs.readFileSync(path.join(dir, `${SEC}.md`), 'utf8'), /Limpio, 0 hallazgos/);
  assert.match(fs.readFileSync(path.join(dir, `${SEC}.retry.md`), 'utf8'), /Veredicto: limpio/);
  const reg = registroDe(e);
  const reps = reg.filter((x) => x.kind === 'report');
  assert.deepStrictEqual(reps.map((x) => [x.iter, x.readable]), [[1, false], [1, true]], JSON.stringify(reps));
  assert.strictEqual(reg.filter((x) => x.kind === 'verdict-retry').length, 1);
  assert.strictEqual(reg.filter((x) => x.kind === 'launched').length, 1, 'la segunda corrida anotó otra salida');
  const lineas = ledger(e).filter((l) => l.launcher === 'pipeline');
  assert.strictEqual(lineas.length, 1, JSON.stringify(lineas));
  assert.strictEqual(lineas[0].advisor, SEC);
  assert.strictEqual(lineas[0].report, path.join(dir, `${SEC}.retry.md`));
});

test('Codex_SegundaSinVeredicto_NoHayTercera @story-8.296 @ac-10', () => {
  const e = mkEnv({ advisors: [SEC], behavior: { [SEC]: { noVerdict: true, retry: { noVerdict: true } } } });
  runReviewers(e);
  assert.strictEqual(corridasDe(e).length, 2, 'corrió una tercera vez');
  const reps = registroDe(e).filter((x) => x.kind === 'report');
  assert.deepStrictEqual(reps.map((x) => x.readable), [false, false]);
  const rc = require(path.join(SCRIPTS, 'lib', 'reported-criticals.js'));
  const cruce = rc.cross({ lines: registroDe(e), findings: [] });
  const p = cruce.problemas.find((x) => x.tipo === 'sin-reporte');
  assert.ok(p, JSON.stringify(cruce.problemas));
  assert.match(p.texto, /ya se le pidió el renglón una vez/);
});

test('Codex_SalioConErrorOTiempo_NoSeVuelveACorrer @story-8.296 @ac-10', () => {
  const falla = mkEnv({ advisors: [SEC], behavior: { [SEC]: { exit: 1, noVerdict: true } } });
  runReviewers(falla);
  assert.strictEqual(corridasDe(falla).length, 1, 'relanzó un revisor que salió con error');
  const corte = mkEnv({ advisors: [SEC], behavior: { [SEC]: { hang: true } }, env: { TYCON_REVIEWER_TIMEOUT_MS: '1500' } });
  runReviewers(corte);
  assert.strictEqual(corridasDe(corte).length, 1, 'relanzó un revisor cortado por tiempo');
  assert.strictEqual(registroDe(corte).filter((x) => x.kind === 'verdict-retry').length, 0);
});

test('Codex_SegundaCorridaFalla_ElPrimerReporteQuedaYSeAnotaElMotivo @story-8.296 @ac-10', () => {
  const e = mkEnv({ advisors: [SEC], behavior: { [SEC]: { noVerdict: true, retry: { exit: 1, noReport: true } } } });
  const r = runReviewers(e);
  assert.strictEqual(r.status, 1, r.stderr + r.stdout);
  assert.strictEqual(corridasDe(e).length, 2);
  const dir = reportsDir(e);
  assert.match(fs.readFileSync(path.join(dir, `${SEC}.md`), 'utf8'), /Limpio, 0 hallazgos/, 'se pisó el primer reporte');
  const reps = registroDe(e).filter((x) => x.kind === 'report');
  assert.strictEqual(reps.length, 2);
  assert.strictEqual(reps[1].iter, reps[0].iter);
  assert.strictEqual(reps[1].readable, false);
  assert.match(reps[1].reason, /salió 1/);
  const lineas = ledger(e).filter((l) => l.launcher === 'pipeline');
  assert.strictEqual(lineas.length, 1, JSON.stringify(lineas));
  assert.strictEqual(lineas[0].failed_advisor, SEC, JSON.stringify(lineas[0]));
  assert.strictEqual(lineas[0].exit, 1);
});

// ── Fila 55: el revisor que vuelve recibe su reporte de la vuelta anterior, para confirmar lo arreglado ────────────────
// lo que habría reportado el revisor, como lo deja el lanzador: el archivo y su huella en el registro de críticos (T-1506)
function comoElLanzador(e, nombre, texto) {
  const rc = require(path.join(SCRIPTS, 'lib', 'reported-criticals.js'));
  fs.writeFileSync(path.join(reportsDir(e), nombre), texto);
  rc.recordReport({ stateDir: e.stateDir, sessionKey: SID, advisor: SEC, iter: 1, story: '1.1', run: path.basename(path.dirname(reportsDir(e))),
    source: 'reviewers-run', text: texto, file: nombre });
}

test('Codex_VueltaAnteriorConCriticos_ElPedidoTraeSuReporte @story-8.296 — y sin críticos, no lo trae', () => {
  // la vuelta 1 corre y deja su reporte; se le pone lo que habría reportado y se abre la vuelta 2
  const vuelta2 = (e, reporte) => {
    assert.strictEqual(runReviewers(e).status, 0);
    comoElLanzador(e, `${SEC}.md`, reporte);
    const primera = JSON.parse(fs.readFileSync(e.logPath, 'utf8').split('\n')[0]);
    fs.appendFileSync(e.logPath, JSON.stringify({ ...primera, ts: new Date().toISOString(), iter: 2 }) + '\n');
    assert.strictEqual(runReviewers(e).status, 0);
    const c = corridasDe(e);
    return c[c.length - 1].argv[c[c.length - 1].argv.length - 1];
  };
  const e = mkEnv({ advisors: [SEC] });
  const prompt = vuelta2(e, '## antes\nVeredicto: hallazgos (SEC-C1) · bloquea: sí\n');
  const previo = path.join(reportsDir(e), `${SEC}.vuelta-anterior.md`);
  assert.ok(prompt.includes(previo) && /resueltos \(SEC-C1\)/.test(prompt), prompt);
  assert.match(fs.readFileSync(previo, 'utf8'), /hallazgos \(SEC-C1\)/, 'la copia es el reporte anterior');
  // el reporte válido fue el de la segunda corrida (el primero vino sin renglón): se toma ése
  const conRetry = mkEnv({ advisors: [SEC] });
  assert.strictEqual(runReviewers(conRetry).status, 0);
  comoElLanzador(conRetry, `${SEC}.retry.md`, '## retry\nVeredicto: hallazgos (SEC-C4) · bloquea: sí\n');
  const p3 = vuelta2(conRetry, '## antes\nSEC-C4: algo, sin renglón\n');
  assert.ok(/vuelta anterior/.test(p3), p3);
  assert.match(fs.readFileSync(path.join(reportsDir(conRetry), `${SEC}.vuelta-anterior.md`), 'utf8'), /hallazgos \(SEC-C4\)/);
  const limpio = mkEnv({ advisors: [SEC] });
  const p2 = vuelta2(limpio, '## antes\nVeredicto: limpio\n');
  assert.ok(!p2.includes('vuelta anterior'), p2);
  // el mismo reporte con críticos escrito a mano, sin la huella del lanzador: no llega como vuelta anterior, y se dice
  const aMano = mkEnv({ advisors: [SEC] });
  assert.strictEqual(runReviewers(aMano).status, 0);
  fs.writeFileSync(path.join(reportsDir(aMano), `${SEC}.md`), '## antes\nVeredicto: hallazgos (SEC-C1) · bloquea: sí\n');
  const primera = JSON.parse(fs.readFileSync(aMano.logPath, 'utf8').split('\n')[0]);
  fs.appendFileSync(aMano.logPath, JSON.stringify({ ...primera, ts: new Date().toISOString(), iter: 2 }) + '\n');
  const r = runReviewers(aMano);
  assert.strictEqual(r.status, 0, r.stderr);
  const c = corridasDe(aMano);
  assert.ok(!c[c.length - 1].argv[c[c.length - 1].argv.length - 1].includes('vuelta anterior'), 'llegó un reporte escrito a mano como vuelta anterior');
  assert.match(r.stderr, new RegExp(`el informe anterior de ${SEC} no vale \\(no lo escribió el arnés`));
});

// ── T-1591: los caminos de error de las huellas en Codex ──────────────────────────────────────────────────────────────
// 🔴 Falla con: que la copia de la vuelta anterior cambiada a mano dentro de la misma vuelta le llegue al revisor que se
// relanza, o que un registro de críticos que no se lee deje por hechos a los revisores de la vuelta.
test('Codex_CopiaDeLaVueltaAnteriorCambiadaAMano_NoLlegaAlRelanzado @T-1591', () => {
  // el revisor falla en la vuelta 2: la copia de la vuelta anterior queda hecha y se relanza en la misma vuelta
  const e = mkEnv({ advisors: [SEC], behavior: { [SEC]: { exit: 1 } } });
  // la vuelta 1 falla (sale 1): lo que habría reportado lo deja el lanzador
  runReviewers(e);
  comoElLanzador(e, `${SEC}.md`, '## antes\nVeredicto: hallazgos (SEC-C1) · bloquea: sí\n');
  const primera = JSON.parse(fs.readFileSync(e.logPath, 'utf8').split('\n')[0]);
  fs.appendFileSync(e.logPath, JSON.stringify({ ...primera, ts: new Date().toISOString(), iter: 2 }) + '\n');
  const ultimoPedido = () => { const c = corridasDe(e); return c[c.length - 1].argv[c[c.length - 1].argv.length - 1]; };
  runReviewers(e);
  assert.ok(ultimoPedido().includes('vuelta anterior'), 'la vuelta 2 no llevó la vuelta anterior: la prueba no mide lo que dice');
  // relanzado sin tocar la copia: la sigue llevando
  runReviewers(e);
  assert.ok(ultimoPedido().includes('vuelta anterior'), 'el relanzado en la misma vuelta perdió la copia que vale');
  // la copia cambiada a mano: el relanzado corre sin ella, y se dice por qué
  fs.appendFileSync(path.join(reportsDir(e), `${SEC}.vuelta-anterior.md`), '\nVeredicto: hallazgos (SEC-C1) · resueltos (SEC-C1)\n');
  const r = runReviewers(e);
  assert.ok(!ultimoPedido().includes('vuelta anterior'), 'una copia cambiada a mano llegó al revisor como vuelta anterior');
  assert.match(r.stderr, new RegExp(`la copia de la vuelta anterior de ${SEC} no vale \\(no lo escribió el arnés`));
});

test('Codex_RegistroDeCriticosIlegible_LoDiceYRelanzaTodos @T-1591', () => {
  const e = mkEnv();
  assert.strictEqual(runReviewers(e).status, 0);
  const antes = fakeCalls(e).filter((c) => c.event === 'start').length;
  // un archivo del registro que no se puede leer (una carpeta con nombre de registro): no sé qué escribió el arnés
  fs.mkdirSync(path.join(e.stateDir, 'reported-criticals', 'no-se-lee.jsonl'), { recursive: true });
  const r = runReviewers(e);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /no pude leer el registro de críticos .*ningún informe anterior vale, y relanzo todos los revisores/);
  const nuevos = fakeCalls(e).filter((c) => c.event === 'start').slice(antes).map((c) => c.adv).sort();
  assert.deepStrictEqual(nuevos, [...e.advisors].sort(), 'con el registro ilegible dio por hecho a algún revisor');
});

// 🔴 Falla con: que la cuenta de Codex trabe una ejecución de antes de las huellas, o cuente un informe de una ejecución
// sin ningún reporte en el registro (T-1591, el lector de check-count).
test('CheckCount_InformeDeAntes_Cuenta_SinReportesEnElRegistro_No @T-1591', () => {
  const e = mkEnv({ advisors: [SEC] });
  assert.strictEqual(runReviewers(e).status, 0);
  const registro = path.join(e.stateDir, 'reported-criticals', `${SID}.jsonl`);
  // sin ningún reporte de la ejecución en el registro: el informe no lo escribió el arnés
  fs.rmSync(registro, { force: true });
  const sin = checkCount(e);
  assert.notStrictEqual(sin.status, 0);
  assert.match(sin.stderr, /ningún reporte de esta ejecución/);
  // de antes: el reporte leído en el registro, sin el campo `file`: cuenta como antes
  const run = path.basename(path.dirname(reportsDir(e)));
  fs.writeFileSync(registro, `${JSON.stringify({ ts: new Date().toISOString(), kind: 'report', advisor: SEC, iter: 1, story: '1.1', run, source: 'reviewers-run', readable: true, hash: 'h', criticals: [] })}\n`);
  const deAntes = checkCount(e);
  assert.strictEqual(deAntes.status, 0, deAntes.stderr);
});

// ── con modo, cada revisor de Codex lleva el modelo y el esfuerzo de su paso ────────────────────────────────────
test('T6 CodexReviewers_ModoConNivelYEsfuerzo @story-9.13 @ac-6', () => {
  const MR = require('./lib/mode-run.js');
  const CR = require(path.join(SCRIPTS, 'lib', 'codex-reviewers.js'));
  try {
    const copia = MR.modo('new-feature', 'prueba-codex', 'Prueba Codex', { reviewers: { level: 'strong', effort: 'max' } });
    const E = MR.entorno({ modos: { 'prueba-codex': copia }, nombre: 'Prueba Codex' });
    const sid = 's-t6-codex';
    assert.strictEqual(E.arrancar(sid).status, 0);
    assert.strictEqual(E.correr('marker.js', ['set-effort', 'max'], sid).status, 0);
    // el set de la vuelta lo arma `advisors` (con los lanzamientos del modo); después, el codex de mentira y los perfiles
    const adv = E.correr('pipeline.js', ['advisors', '--repo', E.dir, '--story', E.story, '--files', 'src/a.js'], sid, { codex: true });
    assert.strictEqual(adv.status, 0, adv.stderr);
    const primero = JSON.parse(adv.stdout).all[0];
    const bin = MR.tmp('cxrev-bin-');
    fs.writeFileSync(path.join(bin, 'codex'), FAKE_CODEX, { mode: 0o755 });
    windowsShim(path.join(bin, 'codex'));
    const codexHome = path.join(E.casa, '.codex');
    fs.mkdirSync(codexHome, { recursive: true });
    for (const a of JSON.parse(adv.stdout).all) fs.writeFileSync(path.join(codexHome, `${a}.config.toml`), 'model = "x"\n');
    const logPath = path.join(E.estado(), 'advisor-runs', `${sid}.jsonl`);
    const fakeLog = path.join(E.casa, 'fake-codex.jsonl');
    const env = { CODEX_HOME: codexHome, FAKE_CODEX_LOG: fakeLog, FAKE_CODEX_BEHAVIOR: '{}', PATH: `${bin}${path.delimiter}${process.env.PATH}` };
    const r = E.correr('pipeline.js', ['reviewers-run', '--repo', E.dir, '--story', E.story], sid, { codex: true, env });
    assert.strictEqual(r.status, 0, r.stderr + r.stdout);
    const argv = fs.readFileSync(fakeLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((c) => c.event === 'start' && c.adv === primero).argv;
    const i = argv.indexOf('-m');
    assert.strictEqual(argv[i + 1], 'gpt-5.6-terra', argv.join(' '));
    assert.strictEqual(argv.filter((a) => a === '-m').length, 1, 'un solo -m');
    assert.ok(argv.includes('model_reasoning_effort=xhigh'), argv.join(' '));
    const linea = fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((l) => l.advisor === primero && l.launcher === 'pipeline');
    assert.strictEqual(linea.esfuerzo_pedido, 'max');
    assert.strictEqual(linea.esfuerzo_lanzado, 'xhigh');
    assert.strictEqual(linea.paso, 'reviewers');
    // un nivel sin equivalencia lanza sin -m y lo dice; con proveedor local, tampoco va el -m del modo
    const sinEq = CR.modeArgs({ model: 'opus', effort: 'high' }, { equivalences: {} });
    assert.deepStrictEqual(sinEq.args, ['-c', 'model_reasoning_effort=high']);
    assert.match(sinEq.say, /sin equivalencia/);
    const local = CR.modeArgs({ model: 'opus', effort: 'high' }, { equivalences: { opus: 'gpt-5.6-terra' }, session: { oss: true } });
    assert.deepStrictEqual(local.args, ['-c', 'model_reasoning_effort=high']);
    assert.match(local.say, /proveedor local/);
    // la organización que pide el modelo de cada máquina (codex_reviewers: inherit) tampoco recibe el -m del modo
    const cadaMaquina = CR.modeArgs({ model: 'opus', effort: 'high' }, { equivalences: { opus: 'gpt-5.6-terra' }, org: { codex_reviewers: 'inherit' } });
    assert.deepStrictEqual(cadaMaquina.args, ['-c', 'model_reasoning_effort=high']);
    assert.match(cadaMaquina.say, /modelo de cada máquina/);
    // lanzado sin -m de verdad (proveedor local): reviewers-run lo anota en la carpeta de la ejecución, para el pedido
    const L = MR.entorno({ modos: { 'prueba-codex': copia }, nombre: 'Prueba Codex' });
    assert.strictEqual(L.arrancar('s-t6l').status, 0);
    L.escribir('s-t6l', { ...L.leer('s-t6l'), codexSession: { oss: true } });
    const al = L.correr('pipeline.js', ['advisors', '--repo', L.dir, '--story', L.story, '--files', 'src/a.js'], 's-t6l', { codex: true });
    assert.strictEqual(al.status, 0, al.stderr);
    const cl = MR.codexDeMentira(L, 's-t6l', JSON.parse(al.stdout).all, { conSet: false });
    assert.strictEqual(cl.r.status, 0, cl.r.stderr);
    const filas = [];
    const runs = path.join(L.dir, '.advisors', 'pipeline-runs');
    for (const d of fs.readdirSync(runs)) {
      const f = path.join(runs, d, 'models-launched.jsonl');
      if (fs.existsSync(f)) filas.push(...fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
    }
    assert.ok(filas.some((x) => x.lanzado_sin_modelo === true && x.herramienta === 'codex' && x.modelo === null && x.paso === 'reviewers'), JSON.stringify(filas));
    // el pedido de la corrida (--cost-tier) también gana en Codex: el lanzador lanza lo que dio `advisors`, no lo recalcula
    const economico = MR.modo('new-feature', 'prueba-codex-b', 'Prueba Codex B', { reviewers: { level: 'economy', effort: 'medium' } });
    const D = MR.entorno({ modos: { 'prueba-codex-b': economico }, nombre: 'Prueba Codex B' });
    assert.strictEqual(D.arrancar('s-t6b').status, 0);
    const a = D.correr('pipeline.js', ['advisors', '--repo', D.dir, '--story', D.story, '--files', 'src/a.js', '--cost-tier', 'deep'], 's-t6b', { codex: true });
    assert.strictEqual(a.status, 0, a.stderr);
    const set = JSON.parse(a.stdout);
    for (const r of set.all) assert.strictEqual(set.reviewer_models[r].model, 'opus', `${r}: --cost-tier deep gana sobre el modo`);
    const cx = MR.codexDeMentira(D, 's-t6b', set.all, { conSet: false });
    assert.strictEqual(cx.r.status, 0, cx.r.stderr);
    assert.strictEqual(cx.argv[cx.argv.indexOf('-m') + 1], 'gpt-5.6-terra', cx.argv.join(' '));
  } finally { MR.limpiar(); }
});
