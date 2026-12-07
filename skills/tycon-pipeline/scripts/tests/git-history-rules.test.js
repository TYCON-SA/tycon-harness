'use strict';
/**
 * git-history-rules.test.js — las reglas de la historia de git que hace cumplir el freno del commit:
 *
 *   · `git commit --amend` sobre un commit que ya está en el remoto frena; sobre uno que no salió de la máquina, pasa.
 *   · `git merge` de una rama de trabajo sobre main sin `--no-ff` frena; traer la remota, `--ff-only`, `--no-ff`, otra
 *     rama de destino y el valor de `-m` pasan.
 *   · `git commit` fuera de una ejecución va en sombra: no pregunta y anota `sombra` sólo en una pestaña que pide permisos.
 *
 * Laboratorio por caso: una HOME vacía, un repo con su `origin` (un repo desnudo local), main y una rama de trabajo
 * empujadas. El gancho corre como lo corre Claude Code, con el evento por la entrada.
 *
 * stable-data: las fechas de los commits son fijas; ninguna se compara con el reloj.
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
const HIST = () => require(path.join(SCRIPTS, 'lib', 'git-history-rules.js'));
const BRAKE = () => require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
const SID = 'ses-historia';
const RAMA = 'wt/la-rama';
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
function commitear(repo, archivo, texto, mensaje) {
  fs.writeFileSync(path.join(repo, archivo), texto);
  git(repo, 'add', archivo);
  git(repo, 'commit', '-q', '-m', mensaje);
}
function lab(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-historia-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  const origen = path.join(base, 'origen.git');
  const repo = path.join(base, 'repo');
  fs.mkdirSync(repo);
  spawnSync('git', ['-c', 'maintenance.auto=false', 'init', '-q', '--bare', origen]);
  git(repo, 'init', '-q', '-b', 'main');
  commitear(repo, 'app.js', 'module.exports = 1;\n', 'el primer commit del laboratorio');
  git(repo, 'remote', 'add', 'origin', origen);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  git(repo, 'switch', '-q', '-c', RAMA);
  commitear(repo, 'app.js', 'module.exports = 2;\n', 'el cambio de la rama de trabajo');
  git(repo, 'push', '-q', '-u', 'origin', RAMA);
  return { home, repo };
}
function gancho(L, command, modo) {
  const ev = { session_id: SID, tool_name: 'Bash', tool_input: { command }, cwd: L.repo, ...(modo ? { permission_mode: modo } : {}) };
  const r = spawnSync(process.execPath, [HOOK], {
    cwd: L.repo, input: JSON.stringify(ev), encoding: 'utf8', timeout: 60000,
    env: { ...SIN_SESION, ...GIT_ENV, HOME: L.home, USERPROFILE: L.home, TYCON_CLOSURE_RECORD: 'off', TYCON_ADVISORS_GATE: 'off' },
  });
  return { status: r.status, stdout: String(r.stdout || ''), stderr: String(r.stderr || '') };
}
// las líneas del registro de frenos de la HOME del laboratorio, esté donde esté la carpeta del estado
function frenos(home) {
  const out = [];
  const visitar = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) visitar(p);
      else if (e.name === 'frenos.jsonl') out.push(...fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
    }
  };
  visitar(home);
  return out.filter((l) => l.freno === 'on-pre-commit');
}

// T1 Amend_SobreEmpujadoFrena_SinEmpujarPasa @T-551
// 🔴 Falla con: un freno que no mira si el commit ya salió: `--amend` reescribe lo que otros bajaron, o frena el arreglo
// de un commit que nunca salió de la máquina.
test('T1 Amend_SobreEmpujadoFrena_SinEmpujarPasa @T-551', (t) => {
  const L = lab(t);
  const a = HIST().amendEmpujado('git commit --amend --no-edit', { cwd: L.repo });
  assert.ok(a, 'el último commit de la rama ya está en origin: frena');
  assert.ok(a.remotas.includes(`origin/${RAMA}`), JSON.stringify(a));
  assert.ok(HIST().amendEmpujado(`cd ${L.repo} && git commit --amend -m "otro mensaje"`, { cwd: os.tmpdir() }), 'la carpeta sale del cd');
  const r = gancho(L, 'git commit --amend --no-edit', 'bypassPermissions');
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /amend sobre un commit empujado[\s\S]*commit nuevo/);
  assert.ok(frenos(L.home).some((l) => l.regla === 'amend-empujado' && l.veredicto === 'bloqueo'), JSON.stringify(frenos(L.home)));
  // un commit local, sin empujar: el amend pasa
  commitear(L.repo, 'otro.js', 'x\n', 'un commit que no salió de la máquina');
  assert.strictEqual(HIST().amendEmpujado('git commit --amend --no-edit', { cwd: L.repo }), null);
  assert.strictEqual(HIST().amendEmpujado('git commit -m "sin amend"', { cwd: L.repo }), null);
  assert.strictEqual(gancho(L, 'git commit --amend --no-edit', 'bypassPermissions').status, 0);
});

// T2 Merge_SobreMainSinNoFfFrena @T-551
// 🔴 Falla con: una rama de trabajo que entra a main por avance rápido: la historia de main no dice qué entró junto.
test('T2 Merge_SobreMainSinNoFfFrena @T-551', (t) => {
  const L = lab(t);
  git(L.repo, 'switch', '-q', 'main');
  const m = HIST().mergeSinNoFf(`git merge ${RAMA}`, { cwd: L.repo });
  assert.deepStrictEqual({ rama: m && m.rama, que: m && m.que }, { rama: 'main', que: RAMA });
  // desde otra rama, el checkout del mismo comando pone main como destino
  git(L.repo, 'switch', '-q', RAMA);
  assert.ok(HIST().mergeSinNoFf(`git checkout main && git merge -m "entra la rama" ${RAMA}`, { cwd: L.repo }), 'checkout + merge');
  assert.ok(HIST().mergeSinNoFf(`git -C ${L.repo} switch main; git -C ${L.repo} merge ${RAMA}`, { cwd: os.tmpdir() }), 'con -C');
  git(L.repo, 'switch', '-q', 'main');
  const r = gancho(L, `git merge ${RAMA}`, 'bypassPermissions');
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /merge sin --no-ff sobre main[\s\S]*git merge --no-ff wt\/la-rama/);
  assert.ok(frenos(L.home).some((l) => l.regla === 'merge-sin-no-ff' && l.veredicto === 'bloqueo'), JSON.stringify(frenos(L.home)));
  assert.strictEqual(git(L.repo, 'rev-parse', 'main'), git(L.repo, 'rev-parse', 'origin/main'), 'el gancho no mergea nada');
});

// T3 Merge_LoQueNoMezclaTrabajoPasa @T-551
// 🔴 Falla con: un freno que frena traer la remota (`git pull`, `git merge origin/main`), el `--ff-only`, un merge sobre
// otra rama o que lee el mensaje de `-m` como una rama.
test('T3 Merge_LoQueNoMezclaTrabajoPasa @T-551', (t) => {
  const L = lab(t);
  git(L.repo, 'switch', '-q', 'main');
  for (const cmd of [`git merge --no-ff ${RAMA}`, `git merge --no-ff -m "entra ${RAMA}" ${RAMA}`, 'git merge origin/main', 'git merge --ff-only origin/main',
    `git merge --ff-only ${RAMA}`, 'git merge --abort', 'git merge -m wt/no-es-una-rama origin/main', 'git merge -s ours origin/main',
    'git merge FETCH_HEAD', 'git status', 'echo git merge wt/x', `git log --merges ${RAMA}`]) {
    assert.strictEqual(HIST().mergeSinNoFf(cmd, { cwd: L.repo }), null, `«${cmd}» pasa`);
  }
  // sobre la rama de trabajo, traer main sin --no-ff pasa
  git(L.repo, 'switch', '-q', RAMA);
  assert.strictEqual(HIST().mergeSinNoFf('git merge main', { cwd: L.repo }), null);
  assert.strictEqual(gancho(L, 'git merge main', 'bypassPermissions').status, 0);
  // un git que no contesta no frena: no saber no es una violación
  const mudo = () => ({ ok: false, out: '' });
  assert.strictEqual(HIST().mergeSinNoFf(`git merge ${RAMA}`, { cwd: L.repo, consultar: mudo }), null);
  assert.strictEqual(HIST().amendEmpujado('git commit --amend', { cwd: L.repo, consultar: mudo }), null);
});

// T4 CommitFuera_EnSombra @T-551
// 🔴 Falla con: el commit fuera de una ejecución que pregunta (la regla está en sombra: en el mes, la persona ya lo había
// pedido en una parte de los casos) o que no deja la línea que mide cuántas veces habría preguntado.
test('T4 CommitFuera_EnSombra @T-551', (t) => {
  const L = lab(t);
  const d = BRAKE().decidir({ command: 'git commit -m "agregar el combo de provincias"', cwd: L.repo, sid: SID, home: L.home });
  assert.ok(d && !d.pregunta && !d.texto, `no pregunta ni frena: ${JSON.stringify(d)}`);
  assert.deepStrictEqual(d.sombra && d.sombra.regla, 'commit-fuera');
  // con un empuje en el mismo comando: la pregunta del empuje de siempre, y la sombra del commit
  const conEmpuje = BRAKE().decidir({ command: 'git commit -m "agregar el combo" && git push', cwd: L.repo, sid: SID, home: L.home });
  assert.ok(conEmpuje.pregunta && conEmpuje.sombra, JSON.stringify(conEmpuje));
  // en una pestaña que no pide permisos la pregunta ya sería sólo un aviso: no se anota
  const sinPermisos = gancho(L, 'git commit -m "agregar el combo de provincias"', 'bypassPermissions');
  assert.doesNotMatch(sinPermisos.stdout, VENTANA);
  assert.strictEqual(frenos(L.home).filter((l) => l.regla === 'commit-fuera').length, 0, 'sin permisos no anota');
  const conPermisos = gancho(L, 'git commit -m "agregar el combo de provincias"', 'default');
  assert.doesNotMatch(conPermisos.stdout, VENTANA, 'en sombra no abre la ventana');
  const linea = frenos(L.home).filter((l) => l.regla === 'commit-fuera');
  assert.strictEqual(linea.length, 1, JSON.stringify(frenos(L.home)));
  assert.strictEqual(linea[0].veredicto, 'sombra');
  assert.ok(!('cmd' in linea[0]), 'del comando va la huella, nunca el texto');
});
