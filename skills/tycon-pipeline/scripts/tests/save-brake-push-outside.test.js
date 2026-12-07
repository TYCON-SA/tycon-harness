'use strict';
/**
 * save-brake-push-outside.test.js — fuera de una ejecución y de un camino rápido, `git push` pregunta en la ventana de
 * permiso: lo que sale de la máquina no sale sin el sí de la persona. Dentro de una ejecución o de un camino rápido, el
 * agente sigue empujando su rama de trabajo solo. El commit local, el pedido y el empuje de prueba (`--dry-run`) pasan
 * afuera como siempre. Decisión del dueño del 6/12, recomendación 1 de docs/censo-reglas-sin-control.md.
 *
 * Laboratorio por caso: una HOME vacía con la carpeta del estado, un repo con su `origin` (un repo desnudo local) y la
 * rama de trabajo empujada con seguimiento. El gancho corre como lo corre Claude Code, con el evento por la entrada.
 *
 * stable-data: las horas del marcador son fijas; ninguna se compara con el reloj.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
process.env.TYCON_PACKS_DEFAULT = 'all';
const HOOK = path.join(SCRIPTS, 'on-pre-commit.js');
const BRAKE = () => require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
const SID = 'ses-empuje';
const RAMA = 'wt/la-rama';
const PREGUNTA = /¿EMPUJO\?/;
const VENTANA = /"permissionDecision":"ask"/;
const GIT_ENV = { GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@example.invalid', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@example.invalid',
  GIT_AUTHOR_DATE: '2026-12-06T10:00:00Z', GIT_COMMITTER_DATE: '2026-12-06T10:00:00Z' };
const SIN_SESION = Object.fromEntries(Object.keys(process.env)
  .filter((k) => !/^(CLAUDE_CODE_SESSION_ID|TYCON_SESSION_ID|CODEX_SESSION_ID|TYCON_HOME|NODE_TEST_CONTEXT|GIT_INDEX_FILE)$/.test(k))
  .map((k) => [k, process.env[k]]));

function git(dir, ...args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function lab(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-empuje-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  const origen = path.join(base, 'origen.git');
  const repo = path.join(base, 'repo');
  fs.mkdirSync(repo);
  spawnSync('git', ['-c', 'maintenance.auto=false', 'init', '-q', '--bare', origen]);
  git(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'app.js'), 'module.exports = 1;\n');
  git(repo, 'add', 'app.js');
  git(repo, 'commit', '-q', '-m', 'el primer commit del laboratorio');
  git(repo, 'remote', 'add', 'origin', origen);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  git(repo, 'switch', '-q', '-c', RAMA);
  git(repo, 'push', '-q', '-u', 'origin', RAMA);
  return { home, repo };
}
const estado = (h) => path.join(h, '.claude', '.tycon-pipeline');
const decide = (L, command) => BRAKE().decidir({ command, cwd: L.repo, sid: SID, home: L.home });
function gancho(L, command, modo) {
  const ev = { session_id: SID, tool_name: 'Bash', tool_input: { command }, cwd: L.repo, ...(modo ? { permission_mode: modo } : {}) };
  const r = spawnSync(process.execPath, [HOOK], {
    cwd: L.repo, input: JSON.stringify(ev), encoding: 'utf8', timeout: 60000,
    env: { ...SIN_SESION, ...GIT_ENV, HOME: L.home, USERPROFILE: L.home, TYCON_CLOSURE_RECORD: 'off', TYCON_ADVISORS_GATE: 'off' },
  });
  return { status: r.status, stdout: String(r.stdout || ''), stderr: String(r.stderr || '') };
}

// T1 Fuera_ElEmpujePregunta @censo-rec-1
// 🔴 Falla con: el freno de guardar que fuera de una ejecución no lee nada: `git push` sale sin el sí de la persona.
test('T1 Fuera_ElEmpujePregunta @censo-rec-1', (t) => {
  const L = lab(t);
  for (const cmd of ['git push', `git push -u origin ${RAMA}`, `git -C ${L.repo} push origin main`, 'git status && git push origin HEAD']) {
    const d = decide(L, cmd);
    assert.ok(d && d.pregunta, `«${cmd}» pregunta afuera: ${JSON.stringify(d)}`);
    assert.match(d.pregunta, PREGUNTA, cmd);
    assert.match(d.pregunta, /fuera de una ejecución/, cmd);
    assert.match(d.pregunta, /repo/, `${cmd}: nombra el repo`);
  }
  assert.match(decide(L, `git push -u origin ${RAMA}`).pregunta, /rama wt\/la-rama/);
  // el texto nombra el repo y la rama, nunca el comando: un comando puede traer una credencial
  const conClave = decide(L, `git push https://alguien:CLAVE-DE-PRUEBA@example.invalid/r.git ${RAMA}`);
  assert.ok(conClave && conClave.pregunta, JSON.stringify(conClave));
  assert.doesNotMatch(conClave.pregunta, /CLAVE-DE-PRUEBA/);
  // el gancho abre la ventana en los modos que la muestran a una persona, y no empuja nada
  const antes = git(L.repo, 'ls-remote', 'origin', RAMA);
  for (const modo of [null, 'default', 'acceptEdits']) {
    const r = gancho(L, 'git push', modo);
    assert.strictEqual(r.status, 0, `${modo}: ${r.stderr}`);
    assert.match(r.stdout, VENTANA, `${modo}: abre la ventana`);
    assert.match(r.stdout, /EMPUJO/, modo);
  }
  // en una pestaña que no pide permisos la ventana se aprobaría sola: lo dice en pantalla, como dentro de una ejecución
  const r = gancho(L, 'git push', 'bypassPermissions');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, VENTANA);
  assert.match(r.stderr, /EMPUJO[\s\S]*no pide permisos/);
  assert.strictEqual(git(L.repo, 'ls-remote', 'origin', RAMA), antes, 'el gancho no empuja');
});

// T2 Fuera_LoDemasPasa @censo-rec-1
// 🔴 Falla con: un freno que pregunta por cualquier comando con «push» o por el commit local: quien trabaja sin pipeline
// recibe cuadros que no son de un empuje.
test('T2 Fuera_LoDemasPasa @censo-rec-1', (t) => {
  const L = lab(t);
  for (const cmd of ['git push --dry-run origin main', `git push -n origin ${RAMA}`,
    'gh pr create --fill', 'git status', 'echo git push', 'grep -rn push src', 'git stash push -m etiqueta -- app.js']) {
    assert.strictEqual(decide(L, cmd), null, `«${cmd}» pasa afuera`);
  }
  // el commit local no pregunta: su regla va en sombra (la mide git-history-rules.test.js)
  const commit = decide(L, 'git commit -m "agregar el combo de provincias"');
  assert.ok(!commit || (!commit.pregunta && !commit.texto), JSON.stringify(commit));
  const r = gancho(L, 'git commit -m "agregar el combo de provincias"', 'default');
  // sin la sombra del perfil del equipo, el commit pregunta por su propia regla (commit-fuera), nunca como un empuje
  assert.doesNotMatch(r.stdout, PREGUNTA, 'el commit local no pregunta como un empuje');
});

// T3 Dentro_LaRamaDeTrabajoNoPregunta @censo-rec-1
// 🔴 Falla con: un freno que pregunta por todo empuje sin mirar si hay una ejecución: dentro, el agente empuja su rama de
// trabajo solo.
test('T3 Dentro_LaRamaDeTrabajoNoPregunta @censo-rec-1', (t) => {
  const L = lab(t);
  fs.writeFileSync(path.join(estado(L.home), 'active', `${SID}.json`), JSON.stringify({
    storyId: '9.99', startedAt: '2026-12-06T10:00:00.000Z', sessionId: SID, repoPath: L.repo, storyPath: path.join(L.repo, 'specs', 'story-9.99.md'),
    stepScheme: 2, stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan', 'implement'], stepsPending: ['run-tests'],
    lastTouch: '2026-12-06T10:00:00.000Z',
  }, null, 2));
  for (const cmd of ['git push', `git push -u origin ${RAMA}`]) {
    const d = decide(L, cmd);
    assert.ok(!d || !d.pregunta, `«${cmd}» dentro de una ejecución no pregunta: ${JSON.stringify(d)}`);
    assert.doesNotMatch(JSON.stringify(d), PREGUNTA, cmd);
  }
  // la rama compartida sigue siendo del freno de la ejecución, no de éste
  const main = decide(L, 'git push origin main');
  assert.doesNotMatch(JSON.stringify(main), PREGUNTA, 'a main decide el freno de la ejecución');
  const r = gancho(L, `git push -u origin ${RAMA}`, 'default');
  assert.doesNotMatch(r.stdout, VENTANA, `dentro, el empuje de la rama de trabajo no abre la ventana: ${r.stderr}`);
});
