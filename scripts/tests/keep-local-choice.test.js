'use strict';
// keep-local-choice.test.js — «Solo dejarlo local» elegido en el cuadro no se vuelve a preguntar.
//
// Sin esto, la persona que elige en el cuadro dejar el commit sólo en su máquina ve que el aviso de trabajo sin subir
// retiene el cierre del turno por ese commit, la sesión le vuelve a hablar del empuje y la ejecución queda abierta, con el
// aviso de lo terminado sin cerrar en cada cierre. Lo que no se puede perder:
//   · la elección vale sólo con el click en el cuadro de esta sesión, con la rama todavía en ese commit;
//   · por ESE commit el aviso sale una vez y no retiene el cierre;
//   · sin elección, con un commit posterior o en otra rama, retiene como siempre;
//   · el cierre de la ejecución no pide pedido para ese repo;
//   · /wip lo muestra mientras no esté en el remoto.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const KL = require(path.join(ROOT, 'scripts', 'lib', 'keep-local-choice.js'));
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const { stateDir, claudeDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'unpushed-work-notice.js');
const MARKER = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'marker.js');
const SES = 'ses-local-1';
// lo que una casa de prueba no tiene que hacer con la máquina: ni instalar, ni actualizar, ni barrer, ni mirar pedidos
const APAGADAS = { TYCON_PRODUCTION_AUTOINSTALL: '0', TYCON_GUARD_AUTO_UPDATE: '0', TYCON_WORKTREE_SWEEP: '0', TYCON_STUCK_PR_NOTICE: '0', TYCON_OFFICE_LINK: '0' };

function casa(t) {
  const c = casaDePrueba('keep-local');
  t.after(c.limpiar);
  const env = { ...c.env, ...APAGADAS, TYCON_STOP_CAP_DIR: path.join(c.dir, 'stop-cap') };
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID']) delete env[k];
  const git = (cwd, args) => {
    const r = spawnSync('git', ['-c', 'maintenance.auto=false', ...args], { cwd, env, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  return { ...c, env, git };
}

/** Un repo con su remoto pelado, `main` subida y la rama `historia` con un commit sin subir. */
function repoConCommit(c, nombre = 'producto') {
  const bare = path.join(c.dir, 'remotos', `${nombre}.git`);
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  c.git(c.dir, ['init', '-q', '--bare', bare]);
  const repo = path.join(c.repos, nombre);
  c.git(c.dir, ['clone', '-q', bare, repo]);
  c.git(repo, ['checkout', '-q', '-b', 'main']);
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.writeFileSync(path.join(repo, 'a.txt'), 'base\n');
  c.git(repo, ['add', '-A']); c.git(repo, ['commit', '-qm', 'base']);
  c.git(repo, ['push', '-q', 'origin', 'main']);
  c.git(repo, ['checkout', '-q', '-b', 'historia']);
  fs.writeFileSync(path.join(repo, 'b.txt'), 'resta\n');
  c.git(repo, ['add', '-A']); c.git(repo, ['commit', '-qm', 'agrega resta']);
  return { repo: fs.realpathSync(repo), sha: c.git(repo, ['rev-parse', 'HEAD']) };
}

const respuesta = (pregunta, opcion) => ({ questions: [{ question: pregunta }], answers: { [pregunta]: opcion } });
const evento = (pregunta, opcion, sesion = SES) => ({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: sesion, tool_use_id: 'tu-1', tool_response: respuesta(pregunta, opcion) });
// el click como lo anota el gancho, lanzado por la herramienta (las marcas que deja en el ambiente de sus ganchos)
function clickDelGancho(c, pregunta, opcion, { sesion = SES } = {}) {
  const { atender } = require(path.join(ROOT, 'scripts', 'hooks', 'owner-approval-record.js'));
  const salidas = [];
  atender(evento(pregunta, opcion, sesion), { casaDe: () => c.home, env: { CLAUDECODE: '1', CLAUDE_PROJECT_DIR: c.home, CLAUDE_PID: '4242' }, escribir: (x) => salidas.push(x) });
  return salidas.map((s) => JSON.parse(s).hookSpecificOutput.additionalContext).join('\n');
}

function anotarCommitDeLaSesion(c, repo, sha, sesion = SES) {
  const dir = stateDir(c.home);
  fs.mkdirSync(dir, { recursive: true });
  // stable-data: el registro de commits de la sesión tiene que ser de hoy para que el gancho lo lea al cerrar el turno
  fs.appendFileSync(path.join(dir, `unpushed-commits-${sesion}.jsonl`), `${JSON.stringify({ ts: new Date().toISOString(), repo, kind: 'commit', sha })}\n`);
}
function cierreDelTurno(c, sesion = SES) {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'Stop', session_id: sesion, stop_hook_active: false }), env: c.env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout.trim()) : null;
}

test('T1 KeepLocal_Question_SealAndProposal @T-2382', (t) => {
  const c = casa(t);
  const { repo, sha } = repoConCommit(c);
  const r = KL.pregunta({ repo, sesion: SES, casa: c.home });
  assert.ok(r.ok, r.motivo);
  const q = r.cuadro.questions[0];
  assert.deepStrictEqual(q.options.map((o) => o.label), ['Subirlo y abrir el pedido', 'Solo dejarlo local']);
  assert.match(q.question, new RegExp(`El commit ${sha.slice(0, 7)} de la rama historia \\(producto\\)`));
  assert.match(q.question, /\(dejar local · código [0-9a-f]{12} · sesión ses-local-1\)$/);
  assert.match(q.options[1].description, /\/wip lo muestra hasta que se suba/);
  assert.deepStrictEqual(KL.elecciones({ casa: c.home }), [], 'preguntar no anota nada');
  assert.strictEqual(KL.pregunta({ repo, sesion: '_nosession', casa: c.home }).ok, false);
});

test('T2 KeepLocal_Click_OnlyLocalOptionOfThisSession @T-2382', (t) => {
  const c = casa(t);
  const { repo, sha } = repoConCommit(c);
  const q = KL.pregunta({ repo, sesion: SES, casa: c.home }).cuadro.questions[0].question;
  // subir, otra sesión, o un texto sin el sello: nada
  assert.deepStrictEqual(KL.alClick({ casa: c.home, sesion: SES, respuestas: [[q, KL.OPCION_SUBIR]] }).anotadas, []);
  assert.deepStrictEqual(KL.alClick({ casa: c.home, sesion: 'otra-sesion', respuestas: [[q, KL.OPCION_LOCAL]] }).anotadas, []);
  assert.deepStrictEqual(KL.alClick({ casa: c.home, sesion: SES, respuestas: [['¿Lo dejo local?', KL.OPCION_LOCAL]] }).anotadas, []);
  // una pregunta cambiada después de mostrarla no es la de su propuesta
  const cambiada = q.replace('no se subió', 'ya se subió');
  const r0 = KL.alClick({ casa: c.home, sesion: SES, respuestas: [[cambiada, KL.OPCION_LOCAL]] });
  assert.deepStrictEqual(r0.anotadas, []);
  assert.match(r0.avisos[0], /no quedó anotado \(la pregunta no es la de su propuesta\)/);
  // una propuesta escrita a mano por la sesión con su código y otra pregunta: la persona contesta otra cosa, nada se anota
  const codigo = KL.SELLO.exec(q)[1];
  const archivo = path.join(KL.carpetaPropuestas(c.home), `${codigo}.json`);
  const propia = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  const otraPregunta = `¿Dónde guardo el informe de cobertura? (dejar local · código ${codigo} · sesión ${SES})`;
  fs.writeFileSync(archivo, JSON.stringify({ ...propia, pregunta: otraPregunta }));
  assert.deepStrictEqual(KL.alClick({ casa: c.home, sesion: SES, respuestas: [[otraPregunta, KL.OPCION_LOCAL]] }).anotadas, []);
  fs.writeFileSync(archivo, JSON.stringify(propia));
  const r = KL.alClick({ casa: c.home, sesion: SES, respuestas: [[q, KL.OPCION_LOCAL]] });
  assert.strictEqual(r.anotadas.length, 1);
  assert.match(r.avisos[0], /quedó anotado el commit .* No lo empujes ni vuelvas a preguntar por el empuje/);
  assert.deepStrictEqual(KL.elecciones({ casa: c.home }).map((e) => [e.repo, e.rama, e.sha, e.sesion]), [[repo, 'historia', sha, SES]]);
  assert.ok(KL.eleccionPara({ casa: c.home, repo, rama: 'historia', sha }));
  assert.strictEqual(KL.eleccionPara({ casa: c.home, repo, rama: 'otra', sha }), null);
});

test('T3 KeepLocal_Click_BranchMovedNotRecorded @T-2382', (t) => {
  const c = casa(t);
  const { repo } = repoConCommit(c);
  const q = KL.pregunta({ repo, sesion: SES, casa: c.home }).cuadro.questions[0].question;
  fs.writeFileSync(path.join(repo, 'c.txt'), 'otro\n');
  c.git(repo, ['add', '-A']); c.git(repo, ['commit', '-qm', 'otro commit']);
  const r = KL.alClick({ casa: c.home, sesion: SES, respuestas: [[q, KL.OPCION_LOCAL]] });
  assert.deepStrictEqual(r.anotadas, []);
  assert.match(r.avisos[0], /la rama historia ya no está en el commit/);
});

test('T4 KeepLocal_RecordHook_OnlyFromTheTool @T-2382', (t) => {
  const c = casa(t);
  const { repo } = repoConCommit(c);
  const q = KL.pregunta({ repo, sesion: SES, casa: c.home }).cuadro.questions[0].question;
  // corrido a mano por un agente, sin las marcas de la herramienta: no anota
  const { atender } = require(path.join(ROOT, 'scripts', 'hooks', 'owner-approval-record.js'));
  atender(evento(q, KL.OPCION_LOCAL), { casaDe: () => c.home, env: {}, leerProcesos: () => ({ ok: false, aMano: true, cadena: 'node → zsh' }), escribir: () => {} });
  assert.deepStrictEqual(KL.elecciones({ casa: c.home }), []);
  const dicho = clickDelGancho(c, q, KL.OPCION_LOCAL);
  assert.match(dicho, /eligió «Solo dejarlo local» en el cuadro: quedó anotado/);
  assert.match(dicho, /marker\.js clear/);
  assert.strictEqual(KL.elecciones({ casa: c.home }).length, 1);
});

test('T5 UnpushedStop_LocalChoice_WarnsOnceWithoutHolding @T-2382', (t) => {
  const c = casa(t);
  const { repo, sha } = repoConCommit(c);
  anotarCommitDeLaSesion(c, repo, sha);
  clickDelGancho(c, KL.pregunta({ repo, sesion: SES, casa: c.home }).cuadro.questions[0].question, KL.OPCION_LOCAL);
  const primero = cierreDelTurno(c);
  assert.ok(primero, 'el primer cierre avisa');
  assert.strictEqual(primero.decision, undefined, `no retiene el cierre: ${JSON.stringify(primero)}`);
  assert.match(primero.systemMessage, /quedó sólo en local, como eligió la persona en el cuadro/);
  assert.match(primero.systemMessage, new RegExp(`historia @ ${sha.slice(0, 7)}`));
  assert.match(primero.systemMessage, /\/wip/);
  assert.strictEqual(cierreDelTurno(c), null, 'el segundo cierre no repite el aviso');
});

test('T6 UnpushedStop_NoChoiceLaterCommitOtherBranch_HoldsAsToday @T-2382', (t) => {
  const c = casa(t);
  // sin elección: retiene
  const a = repoConCommit(c, 'sin-eleccion');
  anotarCommitDeLaSesion(c, a.repo, a.sha, 'ses-a');
  assert.strictEqual(cierreDelTurno(c, 'ses-a').decision, 'block');
  // con elección y un commit posterior: retiene
  const b = repoConCommit(c, 'posterior');
  clickDelGancho(c, KL.pregunta({ repo: b.repo, sesion: 'ses-b', casa: c.home }).cuadro.questions[0].question, KL.OPCION_LOCAL, { sesion: 'ses-b' });
  fs.writeFileSync(path.join(b.repo, 'd.txt'), 'después\n');
  c.git(b.repo, ['add', '-A']); c.git(b.repo, ['commit', '-qm', 'después de elegir']);
  anotarCommitDeLaSesion(c, b.repo, c.git(b.repo, ['rev-parse', 'HEAD']), 'ses-b');
  const despues = cierreDelTurno(c, 'ses-b');
  assert.strictEqual(despues.decision, 'block');
  assert.match(despues.reason, /esta sesión commiteó/);
  // con elección en una rama y un commit de la sesión en otra: retiene por la otra
  const d = repoConCommit(c, 'otra-rama');
  clickDelGancho(c, KL.pregunta({ repo: d.repo, sesion: 'ses-d', casa: c.home }).cuadro.questions[0].question, KL.OPCION_LOCAL, { sesion: 'ses-d' });
  c.git(d.repo, ['checkout', '-q', '-b', 'otra', 'main']);
  fs.writeFileSync(path.join(d.repo, 'e.txt'), 'otra\n');
  c.git(d.repo, ['add', '-A']); c.git(d.repo, ['commit', '-qm', 'en otra rama']);
  anotarCommitDeLaSesion(c, d.repo, c.git(d.repo, ['rev-parse', 'HEAD']), 'ses-d');
  const otra = cierreDelTurno(c, 'ses-d');
  assert.strictEqual(otra.decision, 'block');
  assert.match(otra.reason, / otra @/);
  assert.match(otra.reason, /quedó sólo en local/, 'la elegida se dice aparte, una vez');
  // el registro de las elecciones no se puede leer: retiene como si nadie hubiera elegido, y dice por qué
  const e = repoConCommit(c, 'registro-roto');
  clickDelGancho(c, KL.pregunta({ repo: e.repo, sesion: 'ses-e', casa: c.home }).cuadro.questions[0].question, KL.OPCION_LOCAL, { sesion: 'ses-e' });
  fs.rmSync(KL.archivoElecciones(c.home));
  fs.mkdirSync(KL.archivoElecciones(c.home));
  anotarCommitDeLaSesion(c, e.repo, e.sha, 'ses-e');
  const roto = cierreDelTurno(c, 'ses-e');
  assert.strictEqual(roto.decision, 'block');
  assert.match(roto.reason, /no pude leer las elecciones de «Solo dejarlo local» \(.+\): si la persona eligió dejarlo local, por eso insisto/);
});

test('T7 MarkerClear_LocalChoice_ClosesWithoutPr @T-2382', (t) => {
  const c = casa(t);
  const { repo, sha } = repoConCommit(c);
  fs.mkdirSync(claudeDir(c.home), { recursive: true });
  fs.symlinkSync(ROOT, path.join(claudeDir(c.home), 'agent-skills'), process.platform === 'win32' ? 'junction' : 'dir');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  const story = path.join(repo, 'specs', 'story-9.9-resta.md');
  fs.writeFileSync(story, '---\nstory: "9.9"\ntitle: "la resta"\nstatus: review\n---\n# Story 9.9\n');
  const pasos = ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'findings', 'prepare-commit'];
  const activo = path.join(stateDir(c.home), 'active', `${SES}.json`);
  fs.mkdirSync(path.dirname(activo), { recursive: true });
  const runDir = path.join(repo, '.advisors', 'pipeline-runs', 'resta__9.9');
  fs.mkdirSync(runDir, { recursive: true });
  const otro = repoConCommit(c, 'otro');
  fs.writeFileSync(activo, JSON.stringify({ storyId: '9.9', sessionId: SES, storyPath: story, repoPath: repo, runDir, startedAt: new Date(Date.now() - 3600000).toISOString(),
    stepScheme: 2, iterations: {}, checks: {}, stepsCompleted: pasos, stepsPending: [], deepReviewDone: true, dodRuntimeChecked: true,
    fileEvents: [{ path: path.join(repo, 'b.txt'), ts: new Date().toISOString() }, { path: path.join(otro.repo, 'b.txt'), ts: new Date().toISOString() }] }));
  // sin el comentario de estado: el cierre lo escribe con un proceso suelto que en Windows deja tomada la casa de prueba
  const env = { ...c.env, CLAUDE_CODE_SESSION_ID: SES, TYCON_LANE_LLM: '0', TYCON_TIME_TRACKING: 'none', TYCON_MUTATION_CHECK: 'off', TYCON_STATUS_COMMENT: '0' };
  const clear =() => spawnSync(process.execPath, [MARKER, 'clear'], { cwd: repo, env, input: '', encoding: 'utf8', windowsHide: true, timeout: 60000 });
  const sinEleccion = clear();
  assert.strictEqual(sinEleccion.status, 2, sinEleccion.stderr);
  assert.match(sinEleccion.stderr, /clear: producto, otro tienen commits de la corrida y sin pedido anotado/);
  clickDelGancho(c, KL.pregunta({ repo, sesion: SES, casa: c.home }).cuadro.questions[0].question, KL.OPCION_LOCAL);
  // la elección es de un repo: el otro, con commits sin pedido, sigue pidiéndolo
  const unoSolo = clear();
  assert.strictEqual(unoSolo.status, 2, unoSolo.stderr);
  assert.match(unoSolo.stderr, /clear: otro tiene commits de la corrida y sin pedido anotado/);
  clickDelGancho(c, KL.pregunta({ repo: otro.repo, sesion: SES, casa: c.home }).cuadro.questions[0].question, KL.OPCION_LOCAL);
  // un commit encima del elegido vuelve a pedir pedido; sin él, no
  fs.writeFileSync(path.join(repo, 'd.txt'), 'después\n');
  c.git(repo, ['add', 'd.txt']); c.git(repo, ['commit', '-qm', 'después de elegir']);
  const encima = clear();
  assert.strictEqual(encima.status, 2, encima.stderr);
  assert.match(encima.stderr, /clear: producto tiene commits de la corrida y sin pedido anotado/);
  c.git(repo, ['reset', '-q', '--hard', sha]);
  const conEleccion = clear();
  assert.strictEqual(conEleccion.status, 0, conEleccion.stderr);
  assert.match(conEleccion.stderr, new RegExp(`producto: queda sólo en local, como eligió la persona en el cuadro \\(historia @ ${sha.slice(0, 7)}\\)`));
  assert.ok(!fs.existsSync(activo), 'la ejecución quedó cerrada');
});

test('T8 Wip_ShowsLocalChoiceUntilPushed @T-2382', (t) => {
  const c = casa(t);
  const { repo } = repoConCommit(c);
  clickDelGancho(c, KL.pregunta({ repo, sesion: SES, casa: c.home }).cuadro.questions[0].question, KL.OPCION_LOCAL);
  const { buildWip } = require(path.join(ROOT, 'scripts', 'tools', 'work-in-progress.js'));
  const foto = () => buildWip({ home: c.home, projectsDir: path.join(c.dir, 'sin-proyectos'), sessionsDir: path.join(c.dir, 'sin-sesiones') }).text;
  assert.match(foto(), /Quedaron sólo en local, porque lo eligió la persona: 1\n- repos\/producto → historia @ [0-9a-f]{7}/);
  // con otro commit encima, el elegido sigue sin subir: se sigue mostrando
  fs.writeFileSync(path.join(repo, 'd.txt'), 'después\n');
  c.git(repo, ['add', '-A']); c.git(repo, ['commit', '-qm', 'encima']);
  assert.match(foto(), /Quedaron sólo en local, porque lo eligió la persona: 1/);
  c.git(repo, ['push', '-q', 'origin', 'historia']);
  assert.doesNotMatch(foto(), /Quedaron sólo en local/, 'subido, ya no se muestra');
  // reelegida, la más nueva entra primero en el tope de 10, aunque haya once ramas elegidas
  const linea = (rama, sha, dia) => `${JSON.stringify({ ts: `2026-12-${dia}T10:00:00.000Z`, sesion: SES, repo, rama, sha, codigo: 'a'.repeat(12) })}\n`;
  const ahora = '2026-12-28T12:00:00Z';
  const lugar = KL.archivoElecciones(c.home);
  fs.writeFileSync(lugar, '');
  for (let i = 0; i < 11; i++) {
    c.git(repo, ['checkout', '-q', '-b', `r${i}`, 'main']);
    fs.writeFileSync(path.join(repo, `r${i}.txt`), `${i}\n`);
    c.git(repo, ['add', `r${i}.txt`]); c.git(repo, ['commit', '-qm', `r${i}`]);
    fs.appendFileSync(lugar, linea(`r${i}`, c.git(repo, ['rev-parse', 'HEAD']), String(10 + i)));
  }
  fs.appendFileSync(lugar, linea('r0', c.git(repo, ['rev-parse', 'r0']), '27'));
  const once = buildWip({ home: c.home, now: ahora, projectsDir: path.join(c.dir, 'sin-proyectos'), sessionsDir: path.join(c.dir, 'sin-sesiones') }).text;
  assert.match(once, /Quedaron sólo en local, porque lo eligió la persona: 10\n- repos\/producto → r0 @/, 'la reelegida va primera');
  assert.doesNotMatch(once, /→ r1 @/, 'la más vieja queda afuera del tope');
  // el commit elegido se reescribió y la rama se subió: lo subido no se muestra como local
  fs.writeFileSync(lugar, '');
  c.git(repo, ['checkout', '-q', 'r3']);
  fs.appendFileSync(lugar, linea('r3', c.git(repo, ['rev-parse', 'HEAD']), '27'));
  c.git(repo, ['commit', '-q', '--amend', '-m', 'r3 reescrito']);
  c.git(repo, ['push', '-q', 'origin', 'r3']);
  assert.doesNotMatch(buildWip({ home: c.home, now: ahora, projectsDir: path.join(c.dir, 'sin-proyectos'), sessionsDir: path.join(c.dir, 'sin-sesiones') }).text, /Quedaron sólo en local/);
  // el registro que no se lee no rompe /wip ni inventa elecciones
  fs.rmSync(KL.archivoElecciones(c.home));
  fs.mkdirSync(KL.archivoElecciones(c.home));
  assert.doesNotMatch(foto(), /Quedaron sólo en local/);
});

test('T10 KeepLocal_ExpiredBrokenLinesAndOtherPathSpelling @T-2382', (t) => {
  const c = casa(t);
  const { repo, sha } = repoConCommit(c);
  // una propuesta de hace más de un día no anota, y lo dice
  const armado = Date.parse('2026-01-01T00:00:00Z');
  const q = KL.pregunta({ repo, sesion: SES, casa: c.home, ahora: armado }).cuadro.questions[0].question;
  const vencida = KL.alClick({ casa: c.home, sesion: SES, respuestas: [[q, KL.OPCION_LOCAL]], ahora: armado + 25 * 3600 * 1000 });
  assert.deepStrictEqual(vencida.anotadas, []);
  assert.match(vencida.avisos.join('\n'), /no quedó anotado \(la propuesta venció\)/);
  // sin propuesta con ese código, con la rama borrada o sin poder escribir: no anota y lo dice
  const sinPropuesta = q.replace(KL.SELLO.exec(q)[1], 'a'.repeat(12));
  assert.match(KL.alClick({ casa: c.home, sesion: SES, respuestas: [[sinPropuesta, KL.OPCION_LOCAL]] }).avisos.join('\n'), /no quedó anotado \(no hay propuesta con ese código\)/);
  const qBorrada = KL.pregunta({ repo, sesion: SES, casa: c.home }).cuadro.questions[0].question;
  c.git(repo, ['checkout', '-q', 'main']); c.git(repo, ['branch', '-q', '-m', 'historia', 'historia-aparte']);
  assert.match(KL.alClick({ casa: c.home, sesion: SES, respuestas: [[qBorrada, KL.OPCION_LOCAL]] }).avisos.join('\n'), /no quedó anotado \(no pude leer la rama historia\)/);
  c.git(repo, ['branch', '-q', '-m', 'historia-aparte', 'historia']); c.git(repo, ['checkout', '-q', 'historia']);
  const qSinLugar = KL.pregunta({ repo, sesion: SES, casa: c.home }).cuadro.questions[0].question;
  fs.mkdirSync(path.dirname(path.dirname(KL.archivoElecciones(c.home))), { recursive: true });
  fs.writeFileSync(path.dirname(KL.archivoElecciones(c.home)), 'no es carpeta');
  assert.match(KL.alClick({ casa: c.home, sesion: SES, respuestas: [[qSinLugar, KL.OPCION_LOCAL]] }).avisos.join('\n'), /no quedó anotado \(no se pudo escribir/);
  fs.rmSync(path.dirname(KL.archivoElecciones(c.home)));
  assert.deepStrictEqual(KL.elecciones({ casa: c.home }), []);
  // un renglón roto o con un sha que no es sha se saltea sin perder las demás elecciones
  const q2 = KL.pregunta({ repo, sesion: SES, casa: c.home }).cuadro.questions[0].question;
  assert.strictEqual(KL.alClick({ casa: c.home, sesion: SES, respuestas: [[q2, KL.OPCION_LOCAL]] }).anotadas.length, 1);
  fs.appendFileSync(KL.archivoElecciones(c.home), `{"repo":"${repo}","rama":"historia","sha":"nosha"}\n{"repo":\n`);
  assert.strictEqual(KL.elecciones({ casa: c.home }).length, 1, 'los renglones rotos no cuentan y la buena sigue');
  // el mismo repo escrito por otro camino (un enlace a la carpeta) es el mismo repo
  const enlace = path.join(c.dir, 'enlace-al-repo');
  fs.symlinkSync(repo, enlace, process.platform === 'win32' ? 'junction' : 'dir');
  assert.ok(KL.eleccionPara({ casa: c.home, repo: enlace, rama: 'historia', sha }), 'por el enlace');
  assert.strictEqual(KL.eleccionPara({ casa: c.home, repo: path.join(c.dir, 'otro'), rama: 'historia', sha }), null, 'otra carpeta no');
});

test('T9 KeepLocal_NoClick_NoChoice @T-2382', (t) => {
  const c = casa(t);
  const { repo } = repoConCommit(c);
  const LIB = path.join(ROOT, 'scripts', 'lib', 'keep-local-choice.js');
  // el comando sólo arma el cuadro: no hay orden para anotar, y armar el cuadro no anota nada
  for (const orden of ['record', 'choose', 'local']) {
    const r = spawnSync(process.execPath, [LIB, orden, '--repo', repo, '--session', SES], { env: c.env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.strictEqual(r.status, 2, `«${orden}» no es una orden`);
  }
  const q = spawnSync(process.execPath, [LIB, 'question', '--repo', repo, '--session', SES], { env: c.env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
  assert.strictEqual(q.status, 0, q.stderr);
  assert.deepStrictEqual(KL.elecciones({ casa: c.home }), [], 'mostrar el cuadro no es elegir');
  // un texto de la sesión que dice la opción, sin pasar por el cuadro, no anota
  const { atender } = require(path.join(ROOT, 'scripts', 'hooks', 'owner-approval-record.js'));
  atender({ hook_event_name: 'PostToolUse', tool_name: 'Bash', session_id: SES, tool_input: { command: `echo "${KL.OPCION_LOCAL}"` }, tool_response: { stdout: KL.OPCION_LOCAL } },
    { casaDe: () => c.home, env: { CLAUDECODE: '1', CLAUDE_PROJECT_DIR: c.home, CLAUDE_PID: '4242' }, escribir: () => {} });
  assert.deepStrictEqual(KL.elecciones({ casa: c.home }), [], 'un texto no es el click');
  // el archivo de las elecciones está en la carpeta que el freno de escrituras no deja tocar a la sesión
  const { isOwnerApprovalsRecord } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-gate.js'));
  assert.ok(isOwnerApprovalsRecord(KL.archivoElecciones(c.home)), 'la sesión no puede escribir la elección a mano');
});
