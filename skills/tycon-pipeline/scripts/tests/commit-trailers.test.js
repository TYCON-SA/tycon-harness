'use strict';
/**
 * commit-trailers.test.js — T-518: cada commit de una ejecución lleva sus líneas de rastro, sacadas del estado de la
 * ejecución y nunca escritas a mano.
 *
 * Mide la biblioteca (lib/commit-trailers.js: qué líneas, desde qué estado, y cómo se agregan al mensaje) y el freno del
 * commit de verdad (on-pre-commit.js) sobre un repo y una HOME temporales: con una ejecución abierta en ese repo, un
 * mensaje sin sus líneas frena y dice el comando que las agrega; con las líneas, pasa; sin ejecución, nunca agrega ni
 * frena; en el camino rápido sólo avisa.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const SCRIPTS = path.resolve(__dirname, '..');
const HOOK = path.join(SCRIPTS, 'on-pre-commit.js');
const LIB = path.join(SCRIPTS, 'lib', 'commit-trailers.js');
const CT = require(LIB);
const { stateDir } = require(path.join(SCRIPTS, 'lib', 'state-dir.js'));

const SID = 'trailers-test-session';

function armar(t, { marcador = true, modelo = 'claude-opus-5-5', otroRepo = false, carril = false } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-trailers-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const repo = path.join(base, 'repo');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(repo, { recursive: true });
  const fecha = '2026-12-05T12:00:00Z';
  const git = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'maintenance.auto=false', ...a], {
    cwd: repo, stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_DATE: fecha, GIT_COMMITTER_DATE: fecha },
  });
  git('init', '-q', '-b', 'main', '.');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'uno\n');
  git('add', '.'); git('commit', '-q', '-m', 'base');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'dos\n');
  git('add', 'a.txt');
  const estado = stateDir(home);
  if (marcador) {
    fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
    fs.writeFileSync(path.join(estado, 'active', `${SID}.json`), JSON.stringify({
      storyId: '9.9', storyPath: path.join(repo, 'specs', '9-9.md'), repoPath: otroRepo ? path.join(base, 'otro') : repo,
      runDir: path.join(repo, '.advisors', 'pipeline-runs', '9-9-20261205120000'), sessionId: SID,
      startedAt: '2026-12-05T12:00:00Z', ...(modelo ? { sessionModel: modelo } : {}),
    }));
  }
  if (carril) {
    // stable-data: el carril vence a las 6 h de su último toque contra el reloj real (story-gate-io.js); la firma tiene
    // que ser de ahora, y nada de lo que se compara depende de su valor
    const firmadaEn = new Date().toISOString();
    fs.mkdirSync(path.join(estado, 'adhoc'), { recursive: true });
    fs.writeFileSync(path.join(estado, 'adhoc', `${SID}.json`), JSON.stringify({
      reason: 'arreglo chico', maxFiles: 3, files: [], declaredAt: '2026-12-05T13:14:15.000Z', lastTouch: firmadaEn,
      cwd: repo, bases: { [repo]: { sha: null, traida: false } }, firmadaEn, via: 'click', by: SID,
    }));
    fs.appendFileSync(path.join(estado, 'gates.log'), `${JSON.stringify({ ts: firmadaEn, name: 'adhoc-lane-signed', status: 'ok', destino: SID })}\n`);
  }
  return { base, home, repo, estado };
}

function correrFreno({ repo, home }, command, { nube = false } = {}) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_CLOSURE_RECORD: 'off', TYCON_ADVISORS_GATE: 'off' };
  delete env.TYCON_HOME; delete env.NODE_TEST_CONTEXT; delete env.GIT_INDEX_FILE; delete env.ANTHROPIC_MODEL; delete env.CLAUDE_CODE_REMOTE;
  if (nube) env.CLAUDE_CODE_REMOTE = 'true';
  const r = spawnSync(process.execPath, [HOOK], {
    cwd: repo, env, encoding: 'utf8',
    input: JSON.stringify({ session_id: SID, cwd: repo, tool_name: 'Bash', tool_input: { command } }),
  });
  return { code: r.status, err: r.stderr || '' };
}

function correrAdd({ repo, home }, archivo, { extra = [], cwd = repo, nube = false } = {}) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: SID };
  delete env.TYCON_HOME; delete env.CODEX_SESSION_ID; delete env.ANTHROPIC_MODEL; delete env.CLAUDE_CODE_REMOTE;
  if (nube) env.CLAUDE_CODE_REMOTE = 'true';
  return spawnSync(process.execPath, [LIB, 'add', archivo, ...extra], { cwd, env, encoding: 'utf8' });
}

// ── la biblioteca, sin máquina ──────────────────────────────────────────────────────────────────────

test('T1 Lineas_DelMarcador: historia, carpeta de la ejecución, nivel y modelo concreto', () => {
  const r = CT.trailersFrom({ repo: '/r', marker: { storyId: '9.9', repoPath: '/r', runDir: '/r/.advisors/pipeline-runs/9-9-20261205120000', sessionModel: 'claude-opus-5-5' } });
  assert.equal(r.source, 'run');
  assert.deepEqual(r.trailers, [
    ['Harness-Story', '9.9'], ['Harness-Run', '9-9-20261205120000'], ['Harness-Model-Level', 'strong'], ['Harness-Model', 'claude-opus-5-5'],
  ]);
});

test('T2 Lineas_ApodoDaSoloNivel_SinModeloNada: un apodo no es un modelo concreto, y sin modelo no se inventa', () => {
  const apodo = CT.trailersFrom({ repo: '/r', marker: { storyId: '9.9', repoPath: '/r', sessionModel: 'sonnet' } });
  assert.deepEqual(apodo.trailers, [['Harness-Story', '9.9'], ['Harness-Model-Level', 'balanced']]);
  const sin = CT.trailersFrom({ repo: '/r', marker: { storyId: '9.9', repoPath: '/r' } });
  assert.deepEqual(sin.trailers, [['Harness-Story', '9.9']]);
  const raro = CT.trailersFrom({ repo: '/r', marker: { storyId: '9.9', repoPath: '/r', sessionModel: 'modelo-x' } });
  assert.deepEqual(raro.trailers, [['Harness-Story', '9.9']]);
});

test('T3 Lineas_OtroRepoOSinEjecucion_Ninguna', () => {
  assert.deepEqual(CT.trailersFrom({ repo: '/otro', marker: { storyId: '9.9', repoPath: '/r' } }).trailers, []);
  assert.deepEqual(CT.trailersFrom({ repo: '/r' }).trailers, []);
  assert.equal(CT.trailersFrom({ repo: '/r' }).source, null);
});

test('T4 Lineas_CaminoRapido: el carril firmado, sin historia', () => {
  const r = CT.trailersFrom({ repo: '/r', adhoc: { declaredAt: '2026-12-05T13:14:15.000Z', bases: ['/r'] } });
  assert.equal(r.source, 'fast-path');
  assert.deepEqual(r.trailers, [['Harness-Lane', 'fast-path'], ['Harness-Run', 'fast-path-20261205131415']]);
});

test('T5 Mensaje_AgregaReemplazaYConserva: las de la ejecución pisan a las de la misma clave; las demás quedan', () => {
  const t = [['Harness-Story', '9.9'], ['Harness-Run', 'r1']];
  assert.equal(CT.withTrailers('fix: algo\n\ncuerpo\n', t), 'fix: algo\n\ncuerpo\n\nHarness-Story: 9.9\nHarness-Run: r1\n');
  const conCola = 'fix: algo\n\ncuerpo\n\nCo-Authored-By: X <x@y>\nHarness-Story: 1.1\n';
  assert.equal(CT.withTrailers(conCola, t), 'fix: algo\n\ncuerpo\n\nCo-Authored-By: X <x@y>\nHarness-Story: 9.9\nHarness-Run: r1\n');
  assert.deepEqual(CT.missingIn(conCola, t), t, 'un valor distinto cuenta como faltante');
  assert.deepEqual(CT.missingIn(CT.withTrailers(conCola, t), t), []);
});

test('T6 Comando_LeeMensajeComoGit: -m en párrafos, -F, --trailer, formas pegadas', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-trailers-msg-'));
  try {
    fs.writeFileSync(path.join(d, 'm.txt'), 'titulo\n\nHarness-Story: 9.9\n');
    assert.equal(CT.messageFromCommitArgs(['-m', 'a', '-m', 'b'], d).message, 'a\n\nb');
    assert.equal(CT.messageFromCommitArgs(['-F', 'm.txt'], d).message, 'titulo\n\nHarness-Story: 9.9\n');
    assert.equal(CT.messageFromCommitArgs(['--file=m.txt'], d).message, 'titulo\n\nHarness-Story: 9.9\n');
    assert.equal(CT.messageFromCommitArgs(['-am', 'x'], d).message, 'x');
    assert.equal(CT.messageFromCommitArgs(['-mx'], d).message, 'x');
    assert.match(CT.messageFromCommitArgs(['-m', 'x', '--trailer', 'Harness-Run: r1'], d).message, /\n\nHarness-Run: r1\n$/);
    assert.equal(CT.messageFromCommitArgs([], d).known, false, 'sin mensaje, git abre el editor: no se sabe');
    assert.equal(CT.messageFromCommitArgs(['-F', '-'], d).known, false);
    assert.equal(CT.messageFromCommitArgs(['-m', '$(cat  \n)'], d).known, false, 'una sustitución sin expandir no es el mensaje');
    // sin cuerpo legible, las --trailer igual llegan al mensaje y cuentan
    const soloColas = CT.messageFromCommitArgs(['-F', '-', '--trailer=Harness-Story=9.9'], d);
    assert.deepEqual(CT.missingIn(soloColas.trailersOnly, [['Harness-Story', '9.9']]), []);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

// ── el freno del commit, de verdad ──────────────────────────────────────────────────────────────────

test('T7 Freno_EjecucionSinLineas_Frena: el commit de una ejecución sin su rastro no pasa y dice cómo agregarlo', (t) => {
  const j = armar(t);
  const r = correrFreno(j, 'git commit -m "feat: algo"');
  assert.equal(r.code, 2, r.err);
  assert.match(r.err, /rastro/);
  assert.match(r.err, /Harness-Story: 9\.9/);
  assert.match(r.err, /commit-trailers\.js" add/);
});

test('T8 Freno_ConLineasDelComando_Pasa: el archivo con las líneas que agregó el comando pasa', (t) => {
  const j = armar(t);
  const msg = path.join(j.base, 'msg.txt');
  fs.writeFileSync(msg, 'feat: algo\n\ncuerpo\n');
  const a = correrAdd(j, msg);
  assert.equal(a.status, 0, a.stderr);
  const texto = fs.readFileSync(msg, 'utf8');
  assert.match(texto, /\n\nHarness-Story: 9\.9\nHarness-Run: 9-9-20261205120000\nHarness-Model-Level: strong\nHarness-Model: claude-opus-5-5\n$/);
  const r = correrFreno(j, `git commit -F "${msg}"`);
  assert.doesNotMatch(r.err, /rastro/);
  assert.equal(r.code, 0, r.err);
});

// 🔴 Falla con: el commit de la nube que nombra el modelo, que ahí está prohibido, o que el freno exige con su nombre
test('T14 Nube_ElCommitLlevaElNivelYNoElModelo: el comando no lo escribe, saca el que venía, y el freno no lo pide', (t) => {
  const j = armar(t);
  const msg = path.join(j.base, 'msg.txt');
  fs.writeFileSync(msg, 'feat: algo\n\ncuerpo\n\nHarness-Model: claude-opus-5-5\n');
  assert.equal(correrAdd(j, msg, { nube: true }).status, 0);
  const texto = fs.readFileSync(msg, 'utf8');
  assert.match(texto, /\n\nHarness-Story: 9\.9\nHarness-Run: 9-9-20261205120000\nHarness-Model-Level: strong\n$/);
  assert.doesNotMatch(texto, /opus/i);
  const r = correrFreno(j, `git commit -F "${msg}"`, { nube: true });
  assert.equal(r.code, 0, r.err);
  assert.doesNotMatch(r.err, /rastro|opus/i);
  // la historia y la ejecución se siguen pidiendo, y el freno tampoco nombra el modelo
  const sin = correrFreno(j, 'git commit -m "feat: algo"', { nube: true });
  assert.equal(sin.code, 2, sin.err);
  assert.match(sin.err, /Harness-Story: 9\.9/);
  assert.doesNotMatch(sin.err, /opus/i);
});

// 🔴 Falla con: un commit que no se puede guardar porque le falta sólo el nombre del modelo
test('T15 Freno_SinElModelo_AvisaYSigue: lo que falta es sólo Harness-Model; con otro valor, frena como siempre', (t) => {
  const j = armar(t);
  const cola = 'Harness-Story: 9.9\nHarness-Run: 9-9-20261205120000\nHarness-Model-Level: strong';
  const v = (mensaje) => CT.verdictForCommit({ words: ['-m', mensaje], dir: j.repo, sessionId: SID, env: {}, stateDir: j.estado });
  const falta = v(`feat: algo\n\n${cola}`);
  assert.equal(falta.block, null, falta.block);
  assert.match(falta.warn || '', /Harness-Model: claude-opus-5-5/);
  assert.equal((falta.warn || '').split('\n').length, 1, 'un renglón');
  const otro = v(`feat: algo\n\n${cola}\nHarness-Model: claude-haiku-5-5`);
  assert.match(otro.block || '', /Harness-Model: claude-opus-5-5/, 'una línea falsa es peor que ninguna');
  // otro modelo escrito de una forma que git igual lee, o fuera de la cola: no es «falta»
  for (const forma of [`${cola}\nHarness-Model : claude-haiku-5-5`, `${cola}\n  harness-model: claude-haiku-5-5`, `Harness-Model: claude-haiku-5-5\n\n${cola}`]) {
    assert.match(v(`feat: algo\n\n${forma}`).block || '', /Harness-Model: claude-opus-5-5/, forma);
  }
  // un mensaje que no se pudo leer puede traer cualquier cosa: con las otras tres en `--trailer`, frena
  const ilegible = CT.verdictForCommit({ words: ['-F', '-', ...cola.split('\n').flatMap((l) => ['--trailer', l])], dir: j.repo, sessionId: SID, env: {}, stateDir: j.estado });
  assert.match(ilegible.block || '', /no puedo leer el mensaje/);
  // sin otra línea además del modelo, frena y las nombra todas
  const sinNivel = v('feat: algo\n\nHarness-Story: 9.9\nHarness-Run: 9-9-20261205120000');
  assert.match(sinNivel.block || '', /Harness-Model-Level: strong · Harness-Model: claude-opus-5-5/);
  // el gancho de verdad: avisa y el commit sigue
  const r = correrFreno(j, `git commit -m "feat: algo" -m "${cola}"`);
  assert.equal(r.code, 0, r.err);
  assert.match(r.err, /rastro: .*Harness-Model: claude-opus-5-5/);
});

test('T9 Freno_SinEjecucionOtroRepo_NiFrenaNiAgrega: una línea falsa es peor que ninguna', (t) => {
  for (const op of [{ marcador: false }, { otroRepo: true }]) {
    const j = armar(t, op);
    const r = correrFreno(j, 'git commit -m "feat: algo"');
    assert.doesNotMatch(r.err, /rastro/, JSON.stringify(op));
    const msg = path.join(j.base, 'msg.txt');
    fs.writeFileSync(msg, 'feat: algo\n');
    const a = correrAdd(j, msg);
    assert.equal(a.status, 0, a.stderr);
    assert.equal(fs.readFileSync(msg, 'utf8'), 'feat: algo\n', JSON.stringify(op));
  }
});

test('T11 Freno_DiceElComandoExacto: con -F, el comando nombra este guion y ese mismo archivo, y corrido deja pasar', (t) => {
  const j = armar(t);
  const msg = path.join(j.base, 'mensaje del commit.txt');
  fs.writeFileSync(msg, 'feat: algo\n');
  const r = correrFreno(j, `git commit -F "${msg}"`);
  assert.equal(r.code, 2, r.err);
  // con el repo del commit: el comando sirve desde cualquier carpeta (T-1203)
  const repoReal = fs.realpathSync(j.repo);
  const exacto = `node "${LIB}" add "${msg}" --repo "${repoReal}"`;
  assert.ok(r.err.includes(exacto), `el freno no dice «${exacto}»:\n${r.err}`);
  assert.equal(CT.addCommand(msg, repoReal), exacto);
  assert.equal(CT.addCommand(msg), `node "${LIB}" add "${msg}"`);
  // el comando que dijo, corrido tal cual (sin shell) desde otra carpeta, arregla el mensaje
  const a = correrAdd(j, msg, { extra: ['--repo', repoReal], cwd: j.home });
  assert.equal(a.status, 0, a.stderr);
  assert.equal(correrFreno(j, `git commit -F "${msg}"`).code, 0);
});

// 🔴 Falla con: `add` corrido fuera de la carpeta del repo diciendo «no agregué nada» como si no hubiera ejecución (T-1203)
test('T13 Add_FueraDelRepo_DiceQueDependeDeLaCarpeta', (t) => {
  const j = armar(t);
  const msg = path.join(j.base, 'mensaje.txt');
  fs.writeFileSync(msg, 'feat: algo\n');
  const a = correrAdd(j, msg, { cwd: j.home });
  assert.equal(a.status, 2, a.stdout);
  assert.match(a.stderr, /no está en un repo de git/);
  assert.match(a.stderr, /--repo/);
  assert.equal(fs.readFileSync(msg, 'utf8'), 'feat: algo\n');
  // en un repo sin ejecución: lo dice, con el repo que miró
  const otro = path.join(j.base, 'otro');
  fs.mkdirSync(otro);
  execFileSync('git', ['init', '-q', otro], { stdio: 'ignore' });
  const b = correrAdd(j, msg, { extra: ['--repo', otro] });
  assert.equal(b.status, 0, b.stderr);
  assert.match(b.stdout, /sin ejecución de esta sesión en .*otro: no agregué nada/);
});

test('T12 Opciones_TrailerSinComillas: --trailer=Clave=valor se lee igual que «Clave: valor»', () => {
  const t = [['Harness-Story', '9.9'], ['Harness-Run', '9-9-20261205120000'], ['Harness-Model', 'claude opus']];
  const op = CT.trailerOptions(t);
  assert.equal(op, '--trailer=Harness-Story=9.9 --trailer=Harness-Run=9-9-20261205120000 --trailer "Harness-Model: claude opus"');
  const m = CT.messageFromCommitArgs(['-m', 'x', '--trailer=Harness-Story=9.9', '--trailer=Harness-Run=9-9-20261205120000', '--trailer', 'Harness-Model: claude opus'], os.tmpdir());
  assert.deepEqual(CT.missingIn(m.message, t), []);
});

// El freno de guardar mide el camino rápido antes (y en un repo de juguete sin remoto frena por eso): el veredicto del
// rastro se mide directo, con la carpeta del estado de la HOME temporal.
test('T10 Veredicto_CaminoRapido_SoloAvisa', (t) => {
  const j = armar(t, { marcador: false, carril: true });
  const v = CT.verdictForCommit({ words: ['-m', 'fix: algo'], dir: j.repo, sessionId: SID, env: {}, stateDir: j.estado });
  assert.equal(v.block, null);
  assert.match(v.warn || '', /rastro: este commit es del camino rápido/);
  assert.match(v.warn || '', /Harness-Lane: fast-path/);
  const ok = CT.verdictForCommit({ words: ['-m', 'fix: algo\n\nHarness-Lane: fast-path\nHarness-Run: fast-path-20261205131415'], dir: j.repo, sessionId: SID, env: {}, stateDir: j.estado });
  assert.equal(ok.warn, null);
});

// 🔴 Falla con: la raíz compartida (save-ok `raizDe`, T-1266) que sube desde una carpeta que todavía no existe hasta el
// repo de la ejecución: el commit de un repo nuevo (`mkdir sub && cd sub && git init && git commit`) pide su rastro.
test('T13 Veredicto_CarpetaQueNoExiste_NoOpina (T-1266)', (t) => {
  const j = armar(t, { marcador: false, carril: true });
  const v = CT.verdictForCommit({ words: ['-m', 'fix: algo'], dir: path.join(j.repo, 'sub-nueva'), sessionId: SID, env: {}, stateDir: j.estado });
  assert.deepEqual([v.block, v.warn], [null, null]);
  // la carpeta del repo, como siempre
  assert.match(CT.verdictForCommit({ words: ['-m', 'fix: algo'], dir: j.repo, sessionId: SID, env: {}, stateDir: j.estado }).warn || '', /camino rápido/);
});
