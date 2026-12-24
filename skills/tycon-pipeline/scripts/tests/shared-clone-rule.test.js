'use strict';
/**
 * shared-clone-rule.test.js — el freno del commit frena `git commit` y `git push` desde la copia compartida de un repo:
 * su carpeta principal (la que no es un worktree) cuando de ella cuelgan worktrees. Ahí trabajan todas las sesiones de
 * la máquina a la vez; el trabajo de una sesión va en un worktree propio.
 *
 *   · el caso que la originó: una rama de trabajo creada en la copia compartida, con su commit y su empuje, frena
 *     (también si la crea el mismo comando, y aunque `-m` diga `--dry-run`);
 *   · ponerla al día sobre main (`git merge origin/main`, `git pull`), terminar ese merge con conflictos y volverla a
 *     main pasan; el empuje de una rama compartida (`git push origin dev`), de etiquetas y el borrado de una rama remota
 *     no se juzgan acá;
 *   · un commit desde un worktree (también con `git -C` desde la copia compartida) pasa, y en un repo sin worktrees de
 *     trabajo (sólo los que cuelga el arnés: sueltos, de subagentes, de merge o borrables), su única copia no es
 *     compartida: pasa;
 *   · lo que no se sabe con certeza (una carpeta con variables) no se juzga, y el perfil del equipo la puede poner en
 *     sombra.
 *
 * Laboratorio por caso: una HOME vacía, un repo con su `origin` (un repo desnudo local) y un worktree colgado. El
 * gancho corre como lo corre Claude Code, con el evento por la entrada.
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
const REGLA = () => require(path.join(SCRIPTS, 'lib', 'shared-clone-rule.js'));
// el cartel como lo arma el gancho: el texto del reglamento con el detalle de la regla
const cartel = (c) => {
  const r = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'shadow-mode.js')).answer({ fact: 'commit-from-shared-clone', detail: REGLA().detalle(c) });
  return `🔒 ${r.why}\n${r.next}\n`;
};
const SID = 'ses-copia-compartida';
// una carpeta en el texto de un comando de bash, con barras normales: la `\` de Windows sin comillas, bash se la come
const { slashPath } = require('../../../../scripts/tests/lib/path-forms.js');
const GIT_ENV = { GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@example.invalid', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@example.invalid',
  GIT_AUTHOR_DATE: '2026-12-06T10:00:00Z', GIT_COMMITTER_DATE: '2026-12-06T10:00:00Z' };
const SIN_SESION = Object.fromEntries(Object.keys(process.env)
  .filter((k) => !/^(CLAUDE_CODE_SESSION_ID|TYCON_SESSION_ID|CODEX_SESSION_ID|TYCON_HOME|NODE_TEST_CONTEXT|GIT_INDEX_FILE|GIT_DIR|GIT_WORK_TREE)$/.test(k))
  .map((k) => [k, process.env[k]]));

function git(dir, ...args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-C', dir, ...args], { encoding: 'utf8', env: { ...SIN_SESION, ...GIT_ENV } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function commitear(repo, archivo, texto, mensaje) {
  fs.writeFileSync(path.join(repo, archivo), texto);
  git(repo, 'add', archivo);
  git(repo, 'commit', '-q', '-m', mensaje);
}
// repo con origin y main empujada; con `worktree`, un worktree colgado en otra rama
function lab(t, { worktree = true } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-copia-')));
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
  const wt = path.join(base, 'repo--wt-otra');
  if (worktree) git(repo, 'worktree', 'add', '-q', '-b', 'wt/otra-sesion', wt);
  return { home, repo, wt, origen };
}
function gancho(L, command, cwd = L.repo, pre = null) {
  const ev = { session_id: SID, tool_name: 'Bash', tool_input: { command }, cwd, permission_mode: 'bypassPermissions' };
  const r = spawnSync(process.execPath, [...(pre ? ['-r', pre] : []), HOOK], {
    cwd, input: JSON.stringify(ev), encoding: 'utf8', timeout: 60000,
    env: { ...SIN_SESION, ...GIT_ENV, HOME: L.home, USERPROFILE: L.home, TYCON_CLOSURE_RECORD: 'off', TYCON_ADVISORS_GATE: 'off' },
  });
  return { status: r.status, stdout: String(r.stdout || ''), stderr: String(r.stderr || '') };
}
// un precargado que pone en sombra las `reglas` del perfil del equipo
function conSombra(t, reglas) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-sombra-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pre = path.join(dir, 'sombra.js');
  const sm = path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'shadow-mode.js');
  fs.writeFileSync(pre, `const p = require.resolve(${JSON.stringify(sm)});
require.cache[p] = { id: p, filename: p, loaded: true, exports: { ...require(p), blocks: (o) => !${JSON.stringify(reglas)}.includes(o.rule) } };
`);
  return pre;
}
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

// T1 CopiaCompartida_RamaDeTrabajoConCommitYEmpujeFrena @T-606
// 🔴 Falla con: una sesión que crea su rama en la copia compartida, commitea y empuja ahí: la copia queda en esa rama y
// las demás sesiones trabajan sobre ella sin saberlo.
test('T1 CopiaCompartida_RamaDeTrabajoConCommitYEmpujeFrena @T-606', (t) => {
  const L = lab(t);
  git(L.repo, 'switch', '-q', '-c', 'wt/historia-implementada');
  fs.writeFileSync(path.join(L.repo, 'historia.md'), 'implementada\n');
  git(L.repo, 'add', 'historia.md');
  const c = REGLA().copiaCompartida('git commit -m "docs: la historia implementada"', { cwd: L.repo });
  assert.ok(c, 'commit en la copia compartida: frena');
  assert.deepStrictEqual({ dir: c.dir, sub: c.sub }, { dir: L.repo, sub: 'commit' });
  const r = gancho(L, 'git commit -m "docs: la historia implementada"');
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /copia compartida[\s\S]*worktree/);
  assert.ok(frenos(L.home).some((l) => l.regla === 'copia-compartida' && l.veredicto === 'bloqueo'), JSON.stringify(frenos(L.home)));
  // el empuje también, con la carpeta por `cd` o por `-C`
  git(L.repo, 'commit', '-q', '-m', 'docs: la historia implementada');
  assert.strictEqual(gancho(L, 'git push -u origin wt/historia-implementada').status, 2);
  assert.ok(REGLA().copiaCompartida(`cd ${slashPath(L.repo)} && git push`, { cwd: os.tmpdir() }), 'la carpeta sale del cd');
  assert.ok(REGLA().copiaCompartida(`git -C ${slashPath(L.repo)} push origin HEAD`, { cwd: L.wt }), 'la carpeta sale del -C');
  assert.match(r.stderr, /stash push -u -m[\s\S]*switch[\s\S]*worktree add[\s\S]*stash apply/, "los pasos, en orden");
  assert.match(r.stderr, /ejecución del pipeline abierta[\s\S]*coordinadora/);
  assert.ok(!/\bmain\b/.test(cartel(c)), 'el mensaje no fija el nombre de la rama principal');
  assert.match(cartel(c), /git stash list --format='%H %gs'[\s\S]*git stash apply <ese %H>/, 'el stash se aplica por su identificador');
  // el valor de -m no es una opción
  assert.ok(REGLA().copiaCompartida('git commit --allow-empty -m "--dry-run"', { cwd: L.repo }), '-m "--dry-run"');
});

// T1b CopiaCompartida_RamaCreadaEnElMismoComandoFrena @T-606
// 🔴 Falla con: un freno que lee la rama de antes del comando: `git pull && git switch -c x && git commit` se escapa.
test('T1b CopiaCompartida_RamaCreadaEnElMismoComandoFrena @T-606', (t) => {
  const L = lab(t);
  for (const cmd of ['git pull && git switch -c wt/nueva && git commit --allow-empty -m x',
    'git checkout -b wt/nueva && git push -u origin HEAD', 'git switch -c wt/nueva; git push',
    'git merge origin/main || git checkout -b wt/nueva && git commit --allow-empty -m x']) {
    const c = REGLA().copiaCompartida(cmd, { cwd: L.repo });
    assert.ok(c && c.rama === 'wt/nueva', `${cmd} → ${JSON.stringify(c)}`);
  }
  // las formas largas, la rama actual escrita como comando y varios destinos
  for (const cmd of ['git switch --create wt/nueva && git commit --allow-empty -m x',
    'git switch -c wt/nueva && git push -u origin $(git branch --show-current)',
    'git switch -c wt/nueva && git push origin dev wt/nueva']) {
    const c = REGLA().copiaCompartida(cmd, { cwd: L.repo });
    assert.ok(c && c.rama === 'wt/nueva', `${cmd} → ${JSON.stringify(c)}`);
  }
  // las formas pegadas y la rama actual entre acentos graves
  for (const cmd of ['git checkout -bwt/nueva && git commit --allow-empty -m x', 'git switch -cwt/nueva && git commit --allow-empty -m x',
    'git switch --create=wt/nueva && git commit --allow-empty -m x', 'git checkout -qb wt/nueva && git commit --allow-empty -m x',
    'git switch -qc wt/nueva && git commit --allow-empty -m x', 'git switch --cr wt/nueva && git commit --allow-empty -m x', 'git switch -c wt/nueva && git push origin `git branch --show-current`']) {
    const c = REGLA().copiaCompartida(cmd, { cwd: L.repo });
    assert.ok(c && c.rama === 'wt/nueva', `${cmd} → ${JSON.stringify(c)}`);
  }
  // la rama nace en el comando frenado: la copia sigue en main (se saltea volver) y el worktree la crea con -b
  const nueva = REGLA().copiaCompartida('git switch -c wt/nueva && git commit --allow-empty -m x', { cwd: L.repo });
  const texto = cartel(nueva);
  assert.match(texto, /ya está en main: salteá/);
  assert.match(texto, /worktree add -b wt\/nueva /);
  assert.match(texto, /stash push -u -m <nombre> -- <tus archivos>/, 'el stash nombra los archivos (GIT-C6)');
  assert.ok(texto.indexOf('ejecución del pipeline abierta') < texto.indexOf('  1. '), 'la ejecución abierta se avisa antes del primer paso');
  // `--force` no es `--force-create`, y `-bpoc` es `-b poc`
  git(L.repo, 'switch', '-q', '-c', 'wt/forzada');
  const fz = REGLA().copiaCompartida('git checkout --force && git commit --allow-empty -m x', { cwd: L.repo });
  assert.ok(fz && fz.rama === 'wt/forzada', JSON.stringify(fz));
  git(L.repo, 'switch', '-q', 'main');
  const poc = REGLA().copiaCompartida('git checkout -bpoc && git commit --allow-empty -m x', { cwd: L.repo });
  assert.ok(poc && poc.rama === 'poc', JSON.stringify(poc));
  const fbx = REGLA().copiaCompartida('git checkout -fbx && git commit --allow-empty -m x', { cwd: L.repo });
  assert.ok(fbx && fbx.rama === 'x', JSON.stringify(fbx));
  // una rama que ya existe (empujada) con la copia en main: el worktree la usa, sin -b
  git(L.repo, 'branch', 'wt/ya-existe');
  const ya = REGLA().copiaCompartida('git push origin wt/ya-existe', { cwd: L.repo });
  assert.ok(ya && ya.existe === true, JSON.stringify(ya));
  assert.match(cartel(ya), /worktree add \S+ wt\/ya-existe/);
  assert.doesNotMatch(cartel(ya), /worktree add -b/);
  // `switch -` vuelve a la rama anterior: la de trabajo
  git(L.repo, 'switch', '-q', '-c', 'wt/previa');
  git(L.repo, 'switch', '-q', 'main');
  const prev = REGLA().copiaCompartida('git switch - && git commit --allow-empty -m x', { cwd: L.repo });
  assert.ok(prev && prev.rama === 'wt/previa', JSON.stringify(prev));
  // lo que no mueve la rama: un archivo, `checkout HEAD`; y `--recurse-submodules` no se come el nombre
  assert.strictEqual(REGLA().copiaCompartida('git checkout app.js && git commit --allow-empty -m x', { cwd: L.repo }), null);
  assert.strictEqual(REGLA().copiaCompartida('git checkout HEAD && git commit --allow-empty -m x', { cwd: L.repo }), null);
  assert.strictEqual(REGLA().copiaCompartida('git checkout --recurse-submodules main && git commit --allow-empty -m x', { cwd: L.repo }), null);
  // `checkout -t origin/x` crea `x`
  git(L.wt, 'push', '-q', 'origin', 'wt/otra-sesion:wt/remota');
  git(L.repo, 'fetch', '-q', 'origin');
  const tr = REGLA().copiaCompartida('git checkout -t origin/wt/remota && git commit --allow-empty -m x', { cwd: L.repo });
  assert.ok(tr && tr.rama === 'wt/remota', JSON.stringify(tr));
  // el empuje a main desde una rama de trabajo (HEAD:main) y --all no son de esta regla
  git(L.repo, 'switch', '-q', 'wt/previa');
  assert.strictEqual(REGLA().copiaCompartida('git push origin HEAD:main', { cwd: L.repo }), null);
  assert.strictEqual(REGLA().copiaCompartida('git push --all origin', { cwd: L.repo }), null);
  // sin upstream ni destino escrito: sube la rama actual, de trabajo
  const sin = REGLA().copiaCompartida('git push', { cwd: L.repo });
  assert.ok(sin && sin.rama === 'wt/previa', JSON.stringify(sin));
  git(L.repo, 'switch', '-q', 'main');
  // y la vuelta a main en el mismo comando deja pasar el commit de la puesta al día
  git(L.repo, 'switch', '-q', '-c', 'wt/olvidada');
  assert.strictEqual(REGLA().copiaCompartida('git checkout main && git commit --allow-empty -m x', { cwd: L.repo }), null);
});

// T2 CopiaCompartida_PuestaAlDiaYVueltaAMainPasan @T-606
// 🔴 Falla con: un freno que frena lo único que se hace en la copia compartida: ponerla al día y volverla a main.
test('T2 CopiaCompartida_PuestaAlDiaYVueltaAMainPasan @T-606', (t) => {
  const L = lab(t);
  for (const cmd of ['git fetch origin', 'git merge origin/main', 'git pull', 'git pull --ff-only origin main', 'git status']) {
    assert.strictEqual(REGLA().copiaCompartida(cmd, { cwd: L.repo }), null, cmd);
    assert.strictEqual(gancho(L, cmd).status, 0, cmd);
  }
  // la vuelta a main desde una rama de trabajo
  git(L.repo, 'switch', '-q', '-c', 'wt/olvidada');
  assert.strictEqual(gancho(L, 'git checkout main').status, 0);
  git(L.repo, 'switch', '-q', 'main');
  // un merge de la puesta al día que quedó con conflictos se termina con un commit: pasa
  commitear(L.wt, 'app.js', 'module.exports = 2;\n', 'el cambio de otra sesión');
  git(L.wt, 'push', '-q', 'origin', 'wt/otra-sesion:main');
  commitear(L.repo, 'app.js', 'module.exports = 3;\n', 'un cambio local que choca');
  git(L.repo, 'fetch', '-q', 'origin');
  spawnSync('git', ['-C', L.repo, 'merge', 'origin/main'], { encoding: 'utf8', env: { ...SIN_SESION, ...GIT_ENV } });
  assert.ok(fs.existsSync(path.join(L.repo, '.git', 'MERGE_HEAD')), 'quedó un merge a medias');
  fs.writeFileSync(path.join(L.repo, 'app.js'), 'module.exports = 2;\n');
  git(L.repo, 'add', 'app.js');
  assert.strictEqual(REGLA().copiaCompartida('git commit --no-edit', { cwd: L.repo }), null, 'terminar la puesta al día');
  // y la puesta al día que se termina en el mismo comando
  assert.strictEqual(REGLA().copiaCompartida('git merge origin/main || git commit --no-edit', { cwd: L.repo }), null);
  // el empuje de una rama compartida (lo cuida el freno de guardar), de etiquetas y el borrado de una rama remota
  git(L.repo, 'branch', 'dev');
  git(L.repo, 'tag', 'v1');
  for (const cmd of ['git push origin dev', 'git push origin main', 'git push --tags', 'git push origin v1:refs/tags/v1', 'git push origin v1',
    'git push origin --delete wt/otra-sesion', 'git push origin :wt/otra-sesion']) {
    assert.strictEqual(REGLA().copiaCompartida(cmd, { cwd: L.repo }), null, cmd);
  }
});

// T3 CopiaPropia_WorktreeYRepoSinWorktreesPasan @T-606
// 🔴 Falla con: un freno que confunde la copia propia con la compartida: frena el worktree, o al dev que no usa worktrees.
test('T3 CopiaPropia_WorktreeYRepoSinWorktreesPasan @T-606', (t) => {
  const L = lab(t);
  commitear(L.wt, 'nuevo.js', 'x\n', 'trabajo en el worktree');
  for (const [cmd, cwd] of [['git commit --allow-empty -m "en el worktree"', L.wt], ['git push -u origin wt/otra-sesion', L.wt],
    [`git -C ${slashPath(L.wt)} commit --allow-empty -m "con -C"`, L.repo], [`cd ${slashPath(L.wt)} && git push`, L.repo]]) {
    assert.strictEqual(REGLA().copiaCompartida(cmd, { cwd }), null, cmd);
  }
  assert.strictEqual(gancho(L, 'git commit --allow-empty -m "en el worktree"', L.wt).status, 0);
  // un repo sin worktrees: su única copia es la del dev
  const S = lab(t, { worktree: false });
  assert.strictEqual(REGLA().copiaCompartida('git commit --allow-empty -m "solo"', { cwd: S.repo }), null);
  assert.strictEqual(gancho(S, 'git commit --allow-empty -m "solo"').status, 0);
  // un `--dry-run` no commitea ni empuja
  git(L.repo, 'switch', '-q', '-c', 'wt/en-la-copia');
  assert.strictEqual(REGLA().copiaCompartida('git push --dry-run origin wt/en-la-copia', { cwd: L.repo }), null);
  assert.strictEqual(REGLA().copiaCompartida('git commit --dry-run -m x', { cwd: L.repo }), null);
});

// T3b CopiaDelDev_WorktreesDelArnesNoLaHacenCompartida @T-606
// 🔴 Falla con: un freno que cuenta cualquier worktree: la copia única de un dev queda frenada en cuanto el arnés le
// cuelga la copia que compara con main (suelta), la de merge (en main) o la de un subagente.
test('T3b CopiaDelDev_WorktreesDelArnesNoLaHacenCompartida @T-606', (t) => {
  const S = lab(t, { worktree: false });
  const base = path.dirname(S.repo);
  git(S.repo, 'worktree', 'add', '-q', '--detach', path.join(base, 'repo--main-check'));
  git(S.repo, 'branch', 'dev');
  git(S.repo, 'worktree', 'add', '-q', path.join(base, 'repo--merge'), 'dev');
  git(S.repo, 'worktree', 'add', '-q', '-b', 'worktree-agente', path.join(S.repo, '.claude', 'worktrees', 'agente'));
  git(S.repo, 'worktree', 'add', '-q', '-b', 'wt/borrada', path.join(base, 'repo--wt-borrada'));
  fs.rmSync(path.join(base, 'repo--wt-borrada'), { recursive: true, force: true });
  git(S.repo, 'switch', '-q', '-c', 'feature/del-dev');
  assert.strictEqual(REGLA().copiaCompartida('git commit --allow-empty -m "trabajo del dev"', { cwd: S.repo }), null);
  assert.strictEqual(REGLA().copiaCompartida('git push -u origin feature/del-dev', { cwd: S.repo }), null);
  assert.strictEqual(gancho(S, 'git commit --allow-empty -m "trabajo del dev"').status, 0);
  // un worktree de trabajo la vuelve compartida
  git(S.repo, 'worktree', 'add', '-q', '-b', 'wt/sesion', path.join(base, 'repo--wt-sesion'));
  assert.ok(REGLA().copiaCompartida('git commit --allow-empty -m "trabajo del dev"', { cwd: S.repo }));
});

// T4 CopiaCompartida_SinCertezaNoJuzgaYSombraDejaPasar @T-606
// 🔴 Falla con: frenar un laboratorio cuya carpeta no se sabe, o no dejar al perfil del equipo poner la regla en sombra.
test('T4 CopiaCompartida_SinCertezaNoJuzgaYSombraDejaPasar @T-606', (t) => {
  const L = lab(t);
  assert.strictEqual(REGLA().copiaCompartida('cd "$LAB" && git commit -m x', { cwd: os.tmpdir() }), null);
  const pre = conSombra(t, ['copia-compartida']);
  assert.strictEqual(gancho(L, 'git commit --allow-empty -m "en sombra"', L.repo, pre).status, 0);
});

// T5 CopiaCompartida_Foto @T-1987
// 🔴 Falla con: un cartel que cambia de letra al salir del reglamento, o un detalle que no llena sus nombres.
test('T5 CopiaCompartida_Foto @T-1987 — el cartel entero, letra por letra', (t) => {
  const L = lab(t);
  git(L.repo, 'switch', '-q', '-c', 'wt/historia');
  // en Windows git contesta la carpeta con «/» y el sistema con «\»: se comparan emparejadas
  const parejo = (x) => x.replace(/\\/g, '/');
  const esperado = (que, paso2, paso3) => parejo([
    `🔒 ${que} de la rama wt/historia desde la copia compartida de ${L.repo}: es la carpeta principal del repo y de ella cuelgan 1 worktree(s) de trabajo. Esa carpeta es de todas las sesiones de la máquina: una rama de trabajo ahí le cambia el piso a las demás.`,
    'Si en esta copia hay una ejecución del pipeline abierta, no sigas: avisá a la coordinadora o a la persona. El marcador de la ejecución guarda las rutas de esta copia y no se muda con estos pasos.',
    'Si no, cómo pasar este trabajo a un worktree propio, sin perder la rama ni lo que está sin commitear:',
    `  1. git -C ${L.repo} stash push -u -m <nombre> -- <tus archivos>      (sólo si hay algo tuyo sin commitear; nombrá tus archivos uno por uno, archivos que existen: en la copia compartida puede haber cambios de otra sesión)`,
    paso2, paso3,
    `  4. cd ${L.repo}--wt-<nombre>, git stash list --format='%H %gs' (el tuyo es la línea con <nombre>) y git stash apply <ese %H>      (por su identificador: el número cambia si otra sesión guarda algo en el medio)`,
    '  5. commiteá y empujá desde el worktree (guides/git-worktrees.md §«La copia compartida»).', '',
  ].join('\n'));
  const volver = `  2. git -C ${L.repo} switch <rama principal>      (la copia vuelve a la rama principal)`;
  const usar = `  3. git -C ${L.repo} worktree add ${L.repo}--wt-<nombre> wt/historia`;
  assert.strictEqual(parejo(gancho(L, 'git commit --allow-empty -m x').stderr), esperado('commit', volver, usar));
  // antes va el aviso del freno de guardar, que no es de esta regla
  const empuje = gancho(L, 'git push -u origin wt/historia').stderr;
  assert.strictEqual(parejo(empuje.slice(empuje.indexOf('🔒'))), esperado('empuje', volver, usar));
  git(L.repo, 'switch', '-q', 'main'); git(L.repo, 'branch', '-q', '-D', 'wt/historia');
  assert.strictEqual(parejo(gancho(L, 'git switch -c wt/historia && git commit --allow-empty -m x').stderr), esperado('commit', '  2. la copia ya está en main: salteá este paso.',
    `  3. git -C ${L.repo} worktree add -b wt/historia ${L.repo}--wt-<nombre> origin/<rama principal>      (la rama todavía no existe)`));
});
