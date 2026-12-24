'use strict';
/**
 * git-history-rules.test.js — las reglas de la historia de git que hace cumplir el freno del commit:
 *
 *   · `git commit --amend` sobre un commit que ya está en el remoto frena; sobre uno que no salió de la máquina, pasa. Se
 *     siguen los git anteriores del mismo comando; lo que no se sabe con certeza no se juzga.
 *   · `git merge` (o pull o rebase) de otra rama sobre main sin `--no-ff` frena; traer la remota de la misma rama, lo que
 *     main ya contiene, `--no-ff`, otra rama de destino y el valor de `-m` pasan.
 *   · `git commit` fuera de una ejecución pregunta en Claude Code con la ventana a la vista, salvo que el perfil del equipo
 *     lo ponga en sombra; sin el modo de la pestaña o en Codex, ni pregunta ni le pregunta a la sombra.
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
// una ruta de Windows dentro de un comando va con `/`, como la escribe un agente; en Mac y Linux queda igual
const { sh } = require('../../../../scripts/tests/lib/shell-path.js');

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
function gancho(L, command, modo, pre = null, extra = {}) {
  const ev = { session_id: SID, tool_name: 'Bash', tool_input: { command }, cwd: L.repo, ...(modo ? { permission_mode: modo } : {}), ...extra };
  const r = spawnSync(process.execPath, [...(pre ? ['-r', pre] : []), HOOK], {
    cwd: L.repo, input: JSON.stringify(ev), encoding: 'utf8', timeout: 60000,
    env: { ...SIN_SESION, ...GIT_ENV, HOME: L.home, USERPROFILE: L.home, TYCON_CLOSURE_RECORD: 'off', TYCON_ADVISORS_GATE: 'off' },
  });
  return { status: r.status, stdout: String(r.stdout || ''), stderr: String(r.stderr || '') };
}
// un precargado que pone la sombra del perfil del equipo para `reglas` (y anota en `log` qué reglas preguntaron)
function conSombra(t, reglas) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-sombra-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, 'preguntas.log');
  const pre = path.join(dir, 'sombra.js');
  const sm = path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'shadow-mode.js');
  fs.writeFileSync(pre, `const fs = require('fs'); const p = require.resolve(${JSON.stringify(sm)});
require.cache[p] = { id: p, filename: p, loaded: true, exports: { ...require(p), blocks: (o) => { fs.appendFileSync(${JSON.stringify(log)}, o.rule + '\\n'); return !${JSON.stringify(reglas)}.includes(o.rule); } } };
`);
  return { pre, preguntas: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []) };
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
  assert.ok(HIST().amendEmpujado(sh`cd ${L.repo} && git commit --amend -m "otro mensaje"`, { cwd: os.tmpdir() }), 'la carpeta sale del cd');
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
  assert.ok(HIST().mergeSinNoFf(sh`git -C ${L.repo} switch main; git -C ${L.repo} merge ${RAMA}`, { cwd: os.tmpdir() }), 'con -C');
  git(L.repo, 'switch', '-q', 'main');
  const r = gancho(L, `git merge ${RAMA}`, 'bypassPermissions');
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /merge sin --no-ff sobre main[\s\S]*git merge --no-ff wt\/la-rama/);
  assert.ok(frenos(L.home).some((l) => l.regla === 'merge-sin-no-ff' && l.veredicto === 'bloqueo'), JSON.stringify(frenos(L.home)));
  assert.strictEqual(git(L.repo, 'rev-parse', 'main'), git(L.repo, 'rev-parse', 'origin/main'), 'el gancho no mergea nada');
});

// T3 Merge_LoQueNoMezclaTrabajoPasa @T-551
// 🔴 Falla con: un freno que frena traer la remota de la misma rama (`git pull`, `git merge origin/main`, con otro nombre
// de remoto), un merge sobre otra rama, `git merge main` sobre main o que lee el mensaje de `-m` como una rama.
test('T3 Merge_LoQueNoMezclaTrabajoPasa @T-551', (t) => {
  const L = lab(t);
  git(L.repo, 'switch', '-q', 'main');
  git(L.repo, 'remote', 'add', 'publico', git(L.repo, 'remote', 'get-url', 'origin'));
  const TRAE = ['pu', 'll'].join('');
  for (const cmd of [`git merge --no-ff ${RAMA}`, `git merge --no-ff -m "entra ${RAMA}" ${RAMA}`, 'git merge origin/main', 'git merge --ff-only origin/main',
    'git merge publico/main', 'git merge main', 'git merge --abort', 'git merge -m wt/no-es-una-rama origin/main', 'git merge -s ours origin/main',
    'git merge FETCH_HEAD', `git ${TRAE}`, `git ${TRAE} origin main`, `git ${TRAE} --rebase`, `git ${TRAE} --rebase origin main`, `git ${TRAE} origin HEAD`, 'git merge @{u}', `git ${TRAE} --no-ff origin ${RAMA}`,
    'git status', 'echo git merge wt/x', `git log --merges ${RAMA}`]) {
    assert.strictEqual(HIST().mergeSinNoFf(cmd, { cwd: L.repo }), null, `«${cmd}» pasa`);
  }
  // traer un archivo de main no cambia de rama
  git(L.repo, 'switch', '-q', RAMA);
  assert.strictEqual(HIST().mergeSinNoFf('git checkout main -- app.js; git merge otra-rama', { cwd: L.repo }), null, 'checkout de un archivo');
  git(L.repo, 'switch', '-q', 'main');
  // sobre la rama de trabajo, traer main sin --no-ff pasa
  git(L.repo, 'switch', '-q', RAMA);
  assert.strictEqual(HIST().mergeSinNoFf('git merge main', { cwd: L.repo }), null);
  assert.strictEqual(gancho(L, 'git merge main', 'bypassPermissions').status, 0);
  // un git que no contesta no frena: no saber no es una violación
  const mudo = () => ({ ok: false, out: '' });
  assert.strictEqual(HIST().mergeSinNoFf(`git merge ${RAMA}`, { cwd: L.repo, consultar: mudo }), null);
  assert.strictEqual(HIST().amendEmpujado('git commit --amend', { cwd: L.repo, consultar: mudo }), null);
});

// T3b Merge_LosDesviosFrenan @T-551
// 🔴 Falla con: un freno que se saltea con `--ff-only`, con la remota de la rama de trabajo (`origin/<rama>`) o trayendo
// otra rama con el subcomando que baja y mezcla, o que no sigue un `git switch -` del mismo comando.
test('T3b Merge_LosDesviosFrenan @T-551', (t) => {
  const L = lab(t);
  git(L.repo, 'switch', '-q', 'main');
  const TRAE = ['pu', 'll'].join('');
  for (const cmd of [`git merge --ff-only ${RAMA}`, `git merge origin/${RAMA}`, `git merge --ff origin/${RAMA}`, `git ${TRAE} origin ${RAMA}`,
    `git ${TRAE} . ${RAMA}`, `git merge --squash ${RAMA}`, `git ${TRAE} --rebase origin ${RAMA}`]) {
    assert.ok(HIST().mergeSinNoFf(cmd, { cwd: L.repo }), `«${cmd}» frena`);
  }
  git(L.repo, 'switch', '-q', RAMA);
  assert.ok(HIST().mergeSinNoFf(`git switch - && git merge ${RAMA}`, { cwd: L.repo }), 'switch - vuelve a main');
  // un `cd` que el freno no puede leer (un laboratorio en una carpeta temporal) no se juzga contra la carpeta de la sesión
  assert.strictEqual(HIST().mergeSinNoFf(`cd "$LAB" && git checkout -q main && git merge ${RAMA}`, { cwd: L.repo }), null, 'cd opaco');
  assert.strictEqual(HIST().mergeSinNoFf(`cd ${path.join(L.repo, 'no-existe-todavia')} && git merge ${RAMA}`, { cwd: L.repo }), null, 'cd a una carpeta que no existe');
  assert.strictEqual(HIST().amendEmpujado('cd "$LAB" && git commit --amend --no-edit', { cwd: L.repo }), null, 'amend tras un cd opaco');
  // un repo sin remoto (un laboratorio) no se juzga
  git(L.repo, 'switch', '-q', 'main');
  git(L.repo, 'remote', 'remove', 'origin');
  assert.strictEqual(HIST().mergeSinNoFf(`git merge ${RAMA}`, { cwd: L.repo }), null, 'sin remoto');
});

// T3c Amend_TrasOtroCommitDelMismoComando_Pasa @T-551
// 🔴 Falla con: frenar un amend que cae sobre el commit que el mismo comando acaba de crear (el HEAD que ve el freno es el
// de antes de correr nada).
test('T3c Amend_TrasOtroCommitDelMismoComando_Pasa @T-551', (t) => {
  const L = lab(t);
  assert.strictEqual(HIST().amendEmpujado('git commit -m "feat: algo" && git commit --amend --no-edit', { cwd: L.repo }), null);
  assert.ok(HIST().amendEmpujado('git status && git commit --amend --no-edit', { cwd: L.repo }), 'un git que no mueve el HEAD no cambia nada');
});

// T3d Merge_FetchHead_SeJuzgaPorLaRamaTraida @T-551
// 🔴 Falla con: `git fetch origin <rama> && git merge FETCH_HEAD` sobre main, que mete otra rama sin commit de merge y
// pasaba porque FETCH_HEAD no se leía como una rama.
test('T3d Merge_FetchHead_SeJuzgaPorLaRamaTraida @T-551', (t) => {
  const L = lab(t);
  git(L.repo, 'switch', '-q', 'main');
  assert.ok(HIST().mergeSinNoFf(`git fetch origin ${RAMA} && git merge FETCH_HEAD`, { cwd: L.repo }), 'el fetch del mismo comando trae otra rama');
  assert.strictEqual(HIST().mergeSinNoFf('git fetch origin main && git merge FETCH_HEAD', { cwd: L.repo }), null, 'trae la misma rama');
  assert.strictEqual(HIST().mergeSinNoFf(`git fetch origin ${RAMA} && git merge --no-ff FETCH_HEAD`, { cwd: L.repo }), null, 'con --no-ff');
  // lo que quedó anotado en FETCH_HEAD de un fetch anterior
  git(L.repo, 'fetch', '-q', 'origin', RAMA);
  const m = HIST().mergeSinNoFf('git merge FETCH_HEAD', { cwd: L.repo });
  assert.ok(m && /FETCH_HEAD \(wt\/la-rama\)/.test(m.que), JSON.stringify(m));
  git(L.repo, 'fetch', '-q', 'origin', 'main');
  assert.strictEqual(HIST().mergeSinNoFf('git merge FETCH_HEAD', { cwd: L.repo }), null, 'FETCH_HEAD de main');
  // un fetch sin ramas no dice qué queda para mezclar: no se juzga, aunque lo anotado de antes sea otra rama
  git(L.repo, 'fetch', '-q', 'origin', RAMA);
  assert.strictEqual(HIST().mergeSinNoFf('git fetch origin && git merge FETCH_HEAD', { cwd: L.repo }), null, 'fetch sin ramas');
  // el «Cómo seguir» se puede correr: FETCH_HEAD sin la rama entre paréntesis
  const c = HIST().mergeSinNoFf('git merge FETCH_HEAD', { cwd: L.repo });
  assert.strictEqual(c && c.comando, 'FETCH_HEAD', JSON.stringify(c));
  // traer HEAD (la rama por defecto del remoto) pasa, como con pull
  assert.strictEqual(HIST().mergeSinNoFf('git fetch origin HEAD && git merge FETCH_HEAD', { cwd: L.repo }), null, 'fetch de HEAD');
  // las líneas `not-for-merge` no cuentan; la rama por defecto del remoto (la línea sin nombre) es la misma
  const url = git(L.repo, 'remote', 'get-url', 'origin');
  const sha = git(L.repo, 'rev-parse', RAMA);
  fs.writeFileSync(path.join(L.repo, '.git', 'FETCH_HEAD'), `${sha}\tnot-for-merge\tbranch '${RAMA}' of ${url}\n${sha}\t\tbranch 'main' of ${url}\n`);
  assert.strictEqual(HIST().mergeSinNoFf('git merge FETCH_HEAD', { cwd: L.repo }), null, 'not-for-merge no cuenta');
  fs.writeFileSync(path.join(L.repo, '.git', 'FETCH_HEAD'), `${sha}\t\t${url}\n`);
  assert.strictEqual(HIST().mergeSinNoFf('git merge FETCH_HEAD', { cwd: L.repo }), null, 'la rama por defecto del remoto');
  fs.rmSync(path.join(L.repo, '.git', 'FETCH_HEAD'));
  assert.strictEqual(HIST().mergeSinNoFf('git merge FETCH_HEAD', { cwd: L.repo }), null, 'sin FETCH_HEAD no se sabe qué entra');
  // una línea que no es una rama (la referencia de un pedido) también se juzga
  const fh = path.join(L.repo, '.git', 'FETCH_HEAD');
  fs.writeFileSync(fh, `${git(L.repo, 'rev-parse', RAMA)}\t\t'refs/pull/12/head' of ${git(L.repo, 'remote', 'get-url', 'origin')}\n`);
  const pr = HIST().mergeSinNoFf('git merge FETCH_HEAD', { cwd: L.repo });
  assert.ok(pr && /refs\/pull\/12\/head/.test(pr.que), JSON.stringify(pr));
});

// T3e Amend_SigueAlCommitDelCheckoutYDelReset @T-551
// 🔴 Falla con: un amend detrás de `git checkout main`, `git reset` o `git stash` que no se juzga, o que se juzga contra el
// HEAD de antes de moverlo.
test('T3e Amend_SigueAlCommitDelCheckoutYDelReset @T-551', (t) => {
  const L = lab(t);
  commitear(L.repo, 'local.js', 'x\n', 'un commit que no salió de la máquina');
  assert.strictEqual(HIST().amendEmpujado('git commit --amend --no-edit', { cwd: L.repo }), null, 'el HEAD local pasa');
  for (const cmd of ['git checkout main && git commit --amend --no-edit', 'git switch main; git commit --amend --no-edit',
    'git reset --soft HEAD~1 && git commit --amend --no-edit', 'git reset HEAD~1 && git commit --amend --no-edit']) {
    assert.ok(HIST().amendEmpujado(cmd, { cwd: L.repo }), `«${cmd}» frena: el commit al que queda el HEAD ya está empujado`);
  }
  git(L.repo, 'switch', '-q', 'main');
  for (const cmd of ['git reset HEAD app.js && git commit --amend --no-edit', 'git stash && git commit --amend --no-edit',
    'git checkout main -- app.js && git commit --amend --no-edit']) {
    assert.ok(HIST().amendEmpujado(cmd, { cwd: L.repo }), `«${cmd}» frena: no mueve el HEAD`);
  }
  assert.strictEqual(HIST().amendEmpujado(`git checkout ${RAMA} && git commit --amend --no-edit`, { cwd: L.repo }), null, 'la rama con el commit local');
  assert.strictEqual(HIST().amendEmpujado(`git checkout -b otra ${RAMA} && git commit --amend --no-edit`, { cwd: L.repo }), null, 'una rama nueva desde la local');
});

// T3f Amend_LoQueTraeArchivosNoMueve_LoQueAvanzaSi @T-551
// 🔴 Falla con: un checkout de archivos leído como cambio de rama (frena el amend de un commit local o deja pasar uno sobre
// main), un objetivo que no resuelve y deja pasar callado, un pull o merge que avanza sin crear commit tomado como commit
// nuevo, la marca de commit nuevo que no se borra con un checkout posterior, o una carpeta del mismo repo que no comparte
// a dónde quedó el HEAD.
test('T3f Amend_LoQueTraeArchivosNoMueve_LoQueAvanzaSi @T-551', (t) => {
  const L = lab(t);
  commitear(L.repo, 'local.js', 'x\n', 'un commit que no salió de la máquina');
  fs.mkdirSync(path.join(L.repo, 'sub'));
  const no = (cmd, por) => assert.strictEqual(HIST().amendEmpujado(cmd, { cwd: L.repo }), null, `«${cmd}» pasa: ${por}`);
  const si = (cmd, por) => assert.ok(HIST().amendEmpujado(cmd, { cwd: L.repo }), `«${cmd}» frena: ${por}`);
  // parado en la rama con el commit local (sin empujar)
  no('git checkout main app.js && git commit --amend --no-edit', 'una rama con un archivo no mueve el HEAD');
  no('git checkout HEAD~1 app.js && git commit --amend --no-edit', 'ídem con una expresión');
  no('git checkout main -- app.js && git commit --amend --no-edit', 'la forma con --');
  no('git checkout main && git checkout - && git commit --amend --no-edit', '`-` vuelve a la rama del comienzo');
  si('git checkout -m main && git commit --amend --no-edit', '`-m` no lleva valor en checkout');
  si('git checkout origin/main -b nueva && git commit --amend --no-edit', 'el punto de partida antes de -b');
  si(sh`git -C ${path.join(L.repo, 'sub')} checkout main && git commit --amend --no-edit`, 'otra carpeta del mismo repo');
  si('git commit -m wip && git checkout main && git commit --amend --no-edit', 'el checkout después del commit nuevo vuelve a poner el HEAD');
  // una rama que sólo existe en el remoto: git la crea en local en la punta remota, que está empujada
  git(L.repo, 'push', '-q', 'origin', `main:refs/heads/solo-remota`);
  git(L.repo, 'fetch', '-q', 'origin');
  si('git checkout solo-remota && git commit --amend --no-edit', 'la rama que sólo existe en el remoto');
  // parado en main (empujado)
  git(L.repo, 'switch', '-q', 'main');
  si(`git checkout ${RAMA} app.js && git commit --amend --no-edit`, 'traer un archivo de la rama local no cambia de rama');
  si('git checkout app.js && git commit --amend --no-edit', 'descartar un archivo no mueve el HEAD');
  si('git checkout . && git commit --amend --no-edit', 'ídem con .');
  no('git pull && git commit --amend --no-edit', 'un pull baja lo que todavía no se ve: no se sabe dónde queda el HEAD');
  si('git merge --ff-only origin/main && git commit --amend --no-edit', 'el merge de lo que ya está no cambia nada');
  si(`git merge --squash ${RAMA} && git commit --amend --no-edit`, '--squash no mueve el HEAD');
  si(`git cherry-pick -n ${RAMA} && git commit --amend --no-edit`, 'cherry-pick -n no crea un commit');
});

// T3g Amend_LoQueCreaUnCommitOLoDesconocidoNoSeJuzga @T-551
// 🔴 Falla con: frenar un amend que cae sobre un commit nuevo (un merge --no-ff, un merge que no avanza, un commit y
// después algo relativo al HEAD) o sobre un HEAD que no se movió (un --ff-only o un rebase de lo que ya está), o leer
// `-` contra la rama de antes del comando cuando el comando ya cambió de rama.
test('T3g Amend_LoQueCreaUnCommitOLoDesconocidoNoSeJuzga @T-551', (t) => {
  const L = lab(t);
  commitear(L.repo, 'local.js', 'x\n', 'un commit que no salió de la máquina');
  const no = (cmd, por) => assert.strictEqual(HIST().amendEmpujado(cmd, { cwd: L.repo }), null, `«${cmd}» pasa: ${por}`);
  const si = (cmd, por) => assert.ok(HIST().amendEmpujado(cmd, { cwd: L.repo }), `«${cmd}» frena: ${por}`);
  // parado en la rama con el commit local, que contiene a main
  no('git merge --ff-only origin/main && git commit --amend --no-edit', 'lo que entra ya está: el HEAD sigue en el commit local');
  no('git rebase origin/main && git commit --amend --no-edit', 'ídem con rebase');
  no('git merge origin/main && git commit --amend --no-edit', 'ídem sin --ff-only');
  no('git pull --ff-only && git commit --amend --no-edit', 'un pull no se sigue');
  no('git checkout main && git pull && git checkout - && git commit --amend --no-edit', '`-` vuelve a la rama del comienzo');
  no('git commit -m wip && git checkout -b nueva && git commit --amend --no-edit', '-b sin punto de partida: el commit nuevo');
  no('git commit -m wip && git switch -c nueva && git commit --amend --no-edit', 'ídem con switch -c');
  no('git commit -m wip && git reset --soft HEAD~1 && git commit --amend --no-edit', 'relativo a un HEAD que no se sabe');
  no('git commit -m wip && git reset --hard && git commit --amend --no-edit', 'reset --hard sin nombre: el mismo commit nuevo');
  no('git checkout "$RAMA" && git commit --amend --no-edit', 'una rama con una variable no se sabe');
  si('git checkout main && git checkout HEAD && git commit --amend --no-edit', 'HEAD se arma desde main');
  si('git checkout main && git reset --hard @{u} && git commit --amend --no-edit', '@{u} se arma desde main');
  si('git checkout main -- && git commit --amend --no-edit', '`--` sin archivos cambia de rama');
  no('git checkout -p main && git commit --amend --no-edit', '-p trae partes de archivos: no cambia de rama');
  // main con un commit propio empujado: un merge de la rama de trabajo no avanza, crea un commit
  git(L.repo, 'switch', '-q', 'main');
  commitear(L.repo, 'main.js', 'm\n', 'un commit de main');
  git(L.repo, 'push', '-q', 'origin', 'main');
  no(`git merge --no-ff ${RAMA} && git commit --amend --no-edit`, '--no-ff crea un commit de merge');
  no(`git merge ${RAMA} && git commit --amend --no-edit`, 'un merge que no avanza crea un commit');
  si('git status && git commit --amend --no-edit', 'el HEAD de main está empujado');
});

// T3i Amend_LoQueDistingueCadaCaso @T-551
// 🔴 Falla con: un merge --no-ff o un merge de lo que ya está mal leídos, un movimiento relativo que borra la duda de un
// commit nuevo, un merge o rebase decidido con remotas que un fetch del mismo comando movió, un push anterior que no
// cuenta, o un programa que crea un commit (npm version) que no deja la duda.
test('T3i Amend_LoQueDistingueCadaCaso @T-551', (t) => {
  const L = lab(t);
  const no = (cmd, por) => assert.strictEqual(HIST().amendEmpujado(cmd, { cwd: L.repo }), null, `«${cmd}» pasa: ${por}`);
  const si = (cmd, por) => assert.ok(HIST().amendEmpujado(cmd, { cwd: L.repo }), `«${cmd}» frena: ${por}`);
  // parado en main (empujado y antepasado de la rama de trabajo, que también está empujada)
  git(L.repo, 'switch', '-q', 'main');
  no(`git merge --no-ff ${RAMA} && git commit --amend --no-edit`, '--no-ff crea un commit de merge aunque pueda avanzar');
  si(`git merge ${RAMA} && git commit --amend --no-edit`, 'avanza a la punta empujada de la rama');
  si(`git merge --ff-only ${RAMA} && git commit --amend --no-edit`, 'ídem con --ff-only');
  no('git commit -m wip && git checkout -b nueva && git commit --amend --no-edit', '-b sin punto de partida: el commit nuevo');
  no('git commit -m wip && git reset --soft HEAD~1 && git commit --amend --no-edit', 'relativo a un commit nuevo');
  no('git commit -m wip && git reset --hard && git commit --amend --no-edit', 'el mismo commit nuevo');
  no('git commit -m wip && git checkout HEAD~1 && git commit --amend --no-edit', 'relativo a un commit nuevo');
  no('git commit -m wip && git merge origin/main && git commit --amend --no-edit', 'un merge sobre un HEAD que no se sabe');
  no('git commit -m wip && git checkout main && git commit --amend --no-edit', 'main es la rama del commit nuevo');
  no('git rebase && git commit --amend --no-edit', 'un rebase no se sigue');
  no('npm version patch && git commit --amend --no-edit', 'npm version crea un commit');
  // parado en la rama de trabajo (empujada, contiene a origin/main): lo que ya está no cambia nada
  git(L.repo, 'switch', '-q', RAMA);
  si('git merge origin/main && git commit --amend --no-edit', 'ya estaba: el HEAD sigue en la punta empujada');
  no('git fetch origin && git merge origin/main && git commit --amend --no-edit', 'el fetch movió las remotas');
  no('git fetch origin && git rebase origin/main && git commit --amend --no-edit', 'ídem con rebase');
  no('git commit -m wip && git checkout main && git checkout - && git commit --amend --no-edit', '`-` vuelve a la rama del commit nuevo');
  // un commit local: el push anterior del mismo comando lo sube
  commitear(L.repo, 'local.js', 'x\n', 'un commit que no salió de la máquina');
  no('git commit --amend --no-edit', 'local');
  si('git push && git commit --amend --no-edit', 'el push de antes lo sube');
  si(`git push origin ${RAMA} && git commit --amend --no-edit`, 'ídem nombrando la rama');
  no('git push origin main && git commit --amend --no-edit', 'empuja otra rama');
  no('git push --dry-run && git commit --amend --no-edit', 'un push de prueba no sube nada');
  no('git push origin --delete vieja && git commit --amend --no-edit', 'borrar una rama remota no sube la rama');
  no('git push --tags && git commit --amend --no-edit', 'subir etiquetas no sube la rama');
});

// T3j Merge_LosAtajosDeGit @T-551
// 🔴 Falla con: `git merge -` que saltea la regla, `--detach` que la aplica sin tocar main, la rama por defecto del
// remoto, lo que main ya contiene, `@{u}` de otra rama, `git checkout HEAD`, `merge.ff = false` o un rebase de otra rama
// sobre main.
test('T3j Merge_LosAtajosDeGit @T-551', (t) => {
  const L = lab(t);
  const no = (cmd, por) => assert.strictEqual(HIST().mergeSinNoFf(cmd, { cwd: L.repo }), null, `«${cmd}» pasa: ${por}`);
  const si = (cmd, por) => assert.ok(HIST().mergeSinNoFf(cmd, { cwd: L.repo }), `«${cmd}» frena: ${por}`);
  si('git checkout main && git merge -', '`-` es la rama de trabajo');
  no(`git checkout --detach main && git merge ${RAMA}`, 'el HEAD suelto no es main');
  no(`git switch -d main && git merge ${RAMA}`, 'ídem con switch -d');
  git(L.repo, 'switch', '-q', 'main');
  no('git merge origin', 'la rama por defecto del remoto');
  no('git merge origin/HEAD', 'ídem');
  git(L.repo, 'branch', '-q', 'contenida', 'main');
  no('git merge contenida', 'main ya la contiene');
  si(`git merge ${RAMA}@{u}`, 'la remota de otra rama');
  si(`git checkout HEAD && git merge ${RAMA}`, 'git checkout HEAD no cambia de rama');
  si(`git rebase ${RAMA}`, 'un rebase de otra rama adelanta main sin commit de merge');
  si(`git rebase --no-ff ${RAMA}`, 'en un rebase, --no-ff no crea un commit de merge');
  no('git rebase origin/main', 'la remota de la misma rama');
  git(L.repo, 'config', 'merge.ff', 'false');
  no(`git merge ${RAMA}`, 'merge.ff = false hace cada merge con su commit');
  si(`git merge --ff-only ${RAMA}`, '--ff-only igual adelanta');
});

// T3h Merge_LaRamaDeDestinoSeSigueBien @T-551
// 🔴 Falla con: un checkout de un archivo tomado como cambio de rama (el merge sobre main pasa), una rama con archivos
// que cambia el destino, `-` leído contra la rama de antes del comando, o `--track origin/main` que no deja `main`.
test('T3h Merge_LaRamaDeDestinoSeSigueBien @T-551', (t) => {
  const L = lab(t);
  git(L.repo, 'switch', '-q', 'main');
  for (const cmd of [`git checkout . && git merge ${RAMA}`, `git checkout app.js && git merge ${RAMA}`, `git checkout --theirs app.js && git merge ${RAMA}`,
    `git checkout ${RAMA} app.js && git merge ${RAMA}`]) {
    assert.ok(HIST().mergeSinNoFf(cmd, { cwd: L.repo }), `«${cmd}» frena: sigue en main`);
  }
  git(L.repo, 'switch', '-q', RAMA);
  assert.ok(HIST().mergeSinNoFf(`git checkout main -- && git merge ${RAMA}`, { cwd: L.repo }), '`--` sin archivos cambia a main');
  assert.strictEqual(HIST().mergeSinNoFf(`git checkout main && git checkout - && git merge ${RAMA}`, { cwd: L.repo }), null, '`-` vuelve a la rama de trabajo');
  assert.strictEqual(HIST().mergeSinNoFf(`git checkout "$OTRA" && git merge ${RAMA}`, { cwd: L.repo }), null, 'una rama con una variable no se sabe');
  git(L.repo, 'branch', '-q', '-D', 'main');
  assert.ok(HIST().mergeSinNoFf(`git checkout --track origin/main && git merge ${RAMA}`, { cwd: L.repo }), '--track origin/main deja main');
});

// T5 Reglas_PasanPorLaSombraDelPerfil @T-551
// 🔴 Falla con: reglas nuevas que no le preguntan a la sombra (scripts/lib/shadow-mode.js): el perfil del equipo no las
// puede poner en sombra si frenan de más.
test('T5 Reglas_PasanPorLaSombraDelPerfil @T-551', (t) => {
  const L = lab(t);
  const s = conSombra(t, ['amend-empujado', 'merge-sin-no-ff']);
  assert.strictEqual(gancho(L, 'git commit --amend --no-edit', 'bypassPermissions', s.pre).status, 0, 'el amend en sombra pasa');
  git(L.repo, 'switch', '-q', 'main');
  assert.strictEqual(gancho(L, `git merge ${RAMA}`, 'bypassPermissions', s.pre).status, 0, 'el merge en sombra pasa');
  assert.deepStrictEqual(s.preguntas(), ['amend-empujado', 'merge-sin-no-ff']);
  assert.strictEqual(frenos(L.home).filter((l) => l.veredicto === 'bloqueo').length, 0, 'en sombra no anota un bloqueo');
});

// T4 CommitFuera_EnSombra @T-551
// 🔴 Falla con: el commit fuera de una ejecución que no le pregunta a la sombra del perfil del equipo: en sombra (la
// decisión del dueño) no pregunta y deja la línea que mide; sin la entrada del perfil, pregunta en la ventana.
test('T4 CommitFuera_EnSombra @T-551', (t) => {
  const L = lab(t);
  const d = BRAKE().decidir({ command: 'git commit -m "agregar el combo de provincias"', cwd: L.repo, sid: SID, home: L.home });
  assert.ok(d && !d.pregunta && !d.texto, `no pregunta ni frena: ${JSON.stringify(d)}`);
  assert.deepStrictEqual(d.sombra && d.sombra.regla, 'commit-fuera');
  // con un empuje en el mismo comando: la pregunta del empuje de siempre, y la sombra del commit
  const conEmpuje = BRAKE().decidir({ command: 'git commit -m "agregar el combo" && git push', cwd: L.repo, sid: SID, home: L.home });
  assert.ok(conEmpuje.pregunta && conEmpuje.sombra, JSON.stringify(conEmpuje));
  // en una pestaña que no pide permisos la pregunta ya sería sólo un aviso: ni pregunta ni le pregunta a la sombra
  const s = conSombra(t, ['commit-fuera']);
  const sinPermisos = gancho(L, 'git commit -m "agregar el combo de provincias"', 'bypassPermissions', s.pre);
  assert.doesNotMatch(sinPermisos.stdout, VENTANA);
  assert.deepStrictEqual(s.preguntas(), [], 'sin permisos no le pregunta a la sombra');
  // en sombra (el perfil la declara): no abre la ventana
  const conPermisos = gancho(L, 'git commit -m "agregar el combo de provincias"', 'default', s.pre);
  assert.doesNotMatch(conPermisos.stdout, VENTANA, 'en sombra no abre la ventana');
  assert.deepStrictEqual(s.preguntas(), ['commit-fuera']);
  // sin la entrada del perfil: pregunta (con un precargado: el perfil del árbol que corre puede traer la entrada)
  const sinEntrada = gancho(L, 'git commit -m "agregar el combo de provincias"', 'default', conSombra(t, []).pre);
  assert.match(sinEntrada.stdout, VENTANA, 'sin la sombra del perfil, pregunta');
  assert.match(sinEntrada.stdout, /COMMITEO/);
  // sin el dato del modo, o en Codex (donde la pregunta saldría como negativa y frenaría cada commit): ni pregunta, ni
  // niega, ni le pregunta a la sombra, y el gancho sale 0
  for (const [modo, extra, que] of [[null, {}, 'sin el modo'], ['default', { turn_id: 'turn-1' }, 'en Codex']]) {
    const s2 = conSombra(t, []);
    const r = gancho(L, 'git commit -m "agregar el combo de provincias"', modo, s2.pre, extra);
    assert.strictEqual(r.status, 0, `${que}: ${r.stderr}`);
    assert.doesNotMatch(r.stdout, /permissionDecision/, `${que}: ${r.stdout}`);
    assert.deepStrictEqual(s2.preguntas(), [], `${que}: no le pregunta a la sombra`);
  }
  // la regla puede estar en sombra: no es de seguridad ni ya frenaba antes
  const SM = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'shadow-mode.js'));
  const e = { guard: 'on-pre-commit', rule: 'commit-fuera', from: '2026-12-06', until: '2027-01-05', decides: 'el dueño del arnés', why: 'medida contra el mes' };
  assert.strictEqual(SM.decide({ guard: 'on-pre-commit', rule: 'commit-fuera', entries: [e], now: Date.parse('2026-12-10') }).shadow, true);
});

// El precargado que le cambia el reglamento al gancho: un texto fijo, que lee sus datos de reglamento.json, al lado.
//   shadowMode, historyRules: las rutas de las dos bibliotecas · cells: las celdas que cambian, en la fila de `fact` o, sin
//   `fact`, en todas · noTable: la tabla no está · noModule: la función no carga · readerDown: el lector del amend se cae
const PRECARGADO = `const d = require('./reglamento.json');
if (d.noModule) {
  const M = require('module'); const cargar = M._load;
  M._load = function (r, ...x) { if (/shadow-mode\\.js$/.test(r)) throw new Error('no carga'); return cargar.call(this, r, ...x); };
} else {
  const SM = require(d.shadowMode);
  const conCeldas = () => SM.rulesTable().map((r) => (!d.fact || r.fact === d.fact ? { ...r, ...d.cells } : r));
  const answer = (f) => SM.answer(f, d.noTable ? { file: '/no-existe.json' } : { table: conCeldas() });
  require.cache[require.resolve(d.shadowMode)].exports = { ...SM, answer };
}
if (d.readerDown) require(d.historyRules).amendEmpujado = () => { throw new Error('se cayó'); };
`;
function conReglamento(t, datos) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-reglamento-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pre = path.join(dir, 'reglamento.js');
  fs.writeFileSync(pre, PRECARGADO);
  fs.writeFileSync(path.join(dir, 'reglamento.json'), JSON.stringify({ ...datos,
    shadowMode: path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'shadow-mode.js'), historyRules: path.join(SCRIPTS, 'lib', 'git-history-rules.js') }));
  return pre;
}
// las cuatro reglas: el hecho, el comando que la dispara, la rama y el modo de la pestaña
const CUATRO = [
  ['amend-pushed', 'git commit --amend --no-edit', RAMA, 'bypassPermissions'],
  ['merge-without-no-ff', `git merge ${RAMA}`, 'main', 'bypassPermissions'],
  ['commit-from-shared-clone', 'git commit --allow-empty -m x', RAMA, 'bypassPermissions'],
  ['commit-outside-run', 'git commit --allow-empty -m x', RAMA, 'default'],
];
const disparar = (L, [fact, command, rama, modo], pre) => {
  git(L.repo, 'switch', '-q', rama);
  const wt = `${L.repo}--wt-otra`;
  if (fact === 'commit-from-shared-clone' && !fs.existsSync(wt)) git(L.repo, 'worktree', 'add', '-q', '-B', 'wt/otra', wt);
  if (fact !== 'commit-from-shared-clone' && fs.existsSync(wt)) git(L.repo, 'worktree', 'remove', '--force', wt);
  return gancho(L, command, modo, pre);
};

// T6 Reglas_Foto @T-1987
// 🔴 Falla con: un cartel que cambia de letra al salir del reglamento (el de la copia compartida va en su prueba).
test('T6 Reglas_Foto @T-1987 — los carteles del amend, del merge y del commit fuera, letra por letra', (t) => {
  const L = lab(t);
  const sha = git(L.repo, 'rev-parse', 'HEAD').slice(0, 9);
  assert.strictEqual(disparar(L, CUATRO[0]).stderr, `🔒 amend sobre un commit empujado (en ${L.repo}): ${sha} ya está en origin/${RAMA}. `
    + 'Enmendarlo reescribe una historia que otros ya bajaron y pide un empuje forzado.\n'
    + 'Cómo seguir: hacé un commit nuevo con el arreglo (guides/git-commit-conventions.md §Amend de commits pusheados).\n');
  assert.strictEqual(disparar(L, CUATRO[1]).stderr, `🔒 merge sin --no-ff sobre main (en ${L.repo}): «${RAMA}» entraría sin su commit de merge, y la historia de main no diría qué entró junto.\n`
    + `Cómo seguir: git merge --no-ff ${RAMA} (guides/git-commit-conventions.md §Merges a main).\n`);
  const fuera = JSON.parse(disparar(L, CUATRO[3], conSombra(t, []).pre).stdout).hookSpecificOutput;
  assert.strictEqual(fuera.permissionDecision, 'ask');
  assert.ok(fuera.permissionDecisionReason.includes('¿COMMITEO? «git commit» fuera de una ejecución: el commit se hace cuando la persona lo pide. Con el sí, commitea.'), fuera.permissionDecisionReason);
});

// T7 Reglas_LaTablaManda @T-1987
// 🔴 Falla con: un reglamento de adorno: se cambia una celda o un texto y el gancho sigue igual.
test('T7 Reglas_LaTablaManda @T-1987 — cambiar la celda o el texto de cada regla cambia lo que hace el gancho', (t) => {
  const L = lab(t);
  for (const caso of CUATRO) {
    const [fact] = caso;
    const pasa = disparar(L, caso, conReglamento(t, { fact, cells: { answer: 'pass' } }));
    assert.strictEqual(pasa.status, 0, `${fact} en «pass» pasa: ${pasa.stderr}`);
    assert.doesNotMatch(pasa.stdout, VENTANA, fact);
    const avisa = disparar(L, caso, conReglamento(t, { fact, cells: { answer: 'warn', why: 'otro motivo' } }));
    assert.strictEqual(avisa.status, 0, `${fact} en «warn» avisa: ${avisa.stderr}`);
    assert.match(avisa.stderr, /⚠️ {2}otro motivo/, fact);
    const frena = disparar(L, caso, conReglamento(t, { fact, cells: { answer: 'stop', why: 'otro motivo', next: 'otra salida' } }));
    assert.strictEqual(frena.status, 2, `${fact} en «stop» frena`);
    assert.match(frena.stderr, /^🔒 otro motivo\n(Cómo seguir: )?otra salida\n$/, fact);
  }
});

// T8 Reglas_SinReglamentoSiguenFrenando @T-1987
// 🔴 Falla con: una tabla rota o ausente que deja pasar, o un lector caído que frena.
test('T8 Reglas_SinReglamentoSiguenFrenando @T-1987 — sin la tabla o sin la función, las cuatro frenan o preguntan; con el lector caído pasan y lo dicen', (t) => {
  const L = lab(t);
  let anotados = 0;
  for (const [que, pre] of [['sin la tabla', conReglamento(t, { noTable: true })], ['sin la función', conReglamento(t, { noModule: true })]]) {
    for (const caso of CUATRO) {
      const r = disparar(L, caso, pre);
      const texto = `«${caso[0]}» sin respuesta: no pude `;
      if (caso[0] === 'commit-outside-run') {
        assert.match(r.stdout, VENTANA, `${que}: ${caso[0]} pregunta`);
        assert.ok(r.stdout.includes(texto), r.stdout);
      } else {
        assert.strictEqual(r.status, 2, `${que}: ${caso[0]} frena`);
        assert.ok(r.stderr.startsWith(`🔒 ${texto}`), r.stderr);
        anotados += 1;
        assert.strictEqual(frenos(L.home).length, anotados, `${que}: ${caso[0]} queda en el registro de frenos`);
      }
    }
  }
  // el lector caído: la celda `failed` deja pasar, y el gancho lo dice; en «stop», frena
  const caido = (cells) => disparar(L, CUATRO[0], conReglamento(t, { cells, readerDown: true }));
  const pasa = caido({});
  assert.strictEqual(pasa.status, 0, pasa.stderr);
  assert.match(pasa.stderr, /⚠️ {2}la regla del amend sobre lo empujado no pudo mirar \(se cayó\): no frenó\./);
  const frena = caido({ failed: 'stop' });
  assert.strictEqual(frena.status, 2);
  assert.match(frena.stderr, /^🔒 la regla del amend sobre lo empujado no pudo mirar \(se cayó\)/);
});
