'use strict';
require('../../skills/tycon-pipeline/scripts/tests/lib/own-tmp.js');
/**
 * brakes-real-objects.test.js — los frenos miden lo que cambió con los objetos de verdad de git (T-1889).
 *
 * Con un reemplazo (`git replace`) o un injerto (`.git/info/grafts`), git lee otro commit en lugar del de verdad. Un freno
 * que mide «qué cambió» con esa lectura no ve un archivo que el commit o el empuje sí llevan. Cada freno armaba su
 * ambiente de git por su cuenta, y la mayoría no apagaba ninguno de los dos. El arreglo va en la raíz: las entradas de los
 * frenos ponen el ambiente limpio en su propio proceso (`useRealObjects`), y lo heredan todos los git, hilos y procesos
 * que lanzan. Las tres piezas que también usan las herramientas sueltas arman su git con `objetosDeVerdad`.
 *
 * Laboratorio: un repo de git en la carpeta temporal propia, con un reemplazo de la punta que vuelve a poner el árbol de
 * antes, y un injerto que le saca el padre a la punta.
 *
 * stable-data: las horas de los commits son fijas; ninguna se compara con el reloj.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const CLEAN_GIT_ENV = path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js');
const LAUNCHER = path.join(ROOT, 'scripts', 'hooks', 'pre-bash.js');
const { useRealObjects, objetosDeVerdad } = require(CLEAN_GIT_ENV);
const { fakeHomeEnv } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));
const GIT_ENV = { GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@example.invalid', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@example.invalid',
  GIT_AUTHOR_DATE: '2026-12-21T10:00:00Z', GIT_COMMITTER_DATE: '2026-12-21T10:00:00Z', GIT_CONFIG_NOSYSTEM: '1' };
const HIDDEN = 'scripts/production/query.js';

function git(dir, args, env = {}) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'advice.graftFileDeprecated=false', '-C', dir, ...args],
    { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...GIT_ENV, ...env } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/**
 * Un repo con tres commits: `first`, `hidden` (suma la ruta de riesgo alto) y `tip`. El reemplazo pone en lugar de
 * `hidden` un commit con el árbol de `first`; el injerto deja a `tip` sin padre. Con la lectura de siempre, `git diff
 * first hidden` sale vacío y `git rev-list --count tip` da 1; con los objetos de verdad, la ruta aparece y son 3.
 */
function lab(t) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'real-objects-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  fs.mkdirSync(repo);
  git(repo, ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(repo, 'app.js'), 'module.exports = 1;\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'first']);
  const first = git(repo, ['rev-parse', 'HEAD']);
  fs.mkdirSync(path.join(repo, 'scripts', 'production'), { recursive: true });
  fs.writeFileSync(path.join(repo, ...HIDDEN.split('/')), 'module.exports = "query";\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'hidden']);
  const hidden = git(repo, ['rev-parse', 'HEAD']);
  fs.writeFileSync(path.join(repo, 'app.js'), 'module.exports = 2;\n');
  git(repo, ['commit', '-q', '-am', 'tip']);
  const tip = git(repo, ['rev-parse', 'HEAD']);
  const fake = git(repo, ['commit-tree', `${first}^{tree}`, '-p', first, '-m', 'hidden']);
  git(repo, ['replace', hidden, fake]);
  fs.writeFileSync(path.join(repo, '.git', 'info', 'grafts'), `${tip}\n`);
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  return { base, repo, home, first, hidden, tip };
}

/**
 * Lo que mide un freno: los archivos entre `first` y `hidden`, y cuántos commits hay hasta la punta. El texto del guion
 * es fijo: el repo y los commits del laboratorio le llegan en la variable LAB, nunca escritos dentro del código.
 */
const MEASURE = [
  `const { execFileSync } = require('child_process');`,
  `const lab = JSON.parse(process.env.LAB);`,
  `const run = (a) => execFileSync('git', ['-C', lab.repo, ...a], { encoding: 'utf8', windowsHide: true }).trim();`,
  `const seen = { files: run(['diff', '--name-only', lab.first, lab.hidden]), count: run(['rev-list', '--count', lab.tip]) };`,
].join('\n');
const labEnv = (L) => JSON.stringify({ repo: L.repo, first: L.first, hidden: L.hidden, tip: L.tip });

test('RealObjects_SinElAmbienteLimpio_ElLaboratorioEscondeLaRutaYLosPadres @ficha-T-1889', (t) => {
  const L = lab(t);
  assert.strictEqual(git(L.repo, ['diff', '--name-only', L.first, L.hidden]), '', 'el reemplazo esconde la ruta de riesgo alto');
  assert.strictEqual(git(L.repo, ['rev-list', '--count', L.tip]), '1', 'el injerto le saca los padres a la punta');
  assert.strictEqual(git(L.repo, ['diff', '--name-only', L.first, L.hidden], objetosDeVerdad()), HIDDEN);
  assert.strictEqual(git(L.repo, ['rev-list', '--count', L.tip], objetosDeVerdad()), '3');
});

test('RealObjects_UseRealObjects_PoneElAmbienteLimpioEnElObjetoQueRecibe @ficha-T-1889', () => {
  const env = { GIT_REPLACE_REF_BASE: 'refs/otros/', PATH: 'x' };
  assert.strictEqual(useRealObjects(env), env);
  assert.strictEqual(env.GIT_NO_REPLACE_OBJECTS, '1');
  assert.ok(!('GIT_REPLACE_REF_BASE' in env));
  assert.ok(env.GIT_GRAFT_FILE && !fs.existsSync(env.GIT_GRAFT_FILE), 'el archivo de injertos no existe');
  assert.strictEqual(env.PATH, 'x');
  const copy = objetosDeVerdad({ GIT_NO_REPLACE_OBJECTS: '0' }, { GIT_REPLACE_REF_BASE: 'refs/otros/' });
  assert.strictEqual(copy.GIT_NO_REPLACE_OBJECTS, '1', 'ningún extra lo vuelve a prender');
  assert.ok(!('GIT_REPLACE_REF_BASE' in copy));
});

test('RealObjects_FrenoDeConsola_MideConLosObjetosDeVerdadAunqueNoLosPida @ficha-T-1889', (t) => {
  const L = lab(t);
  const marks = path.join(L.base, 'marks.json');
  const member = path.join(L.base, 'toy-brake.js');
  fs.writeFileSync(member, `'use strict';\nrequire('fs').readFileSync(0, 'utf8');\n${MEASURE}\nrequire('fs').writeFileSync(process.env.MARKS, JSON.stringify(seen));\n`);
  const input = JSON.stringify({ session_id: 'prueba', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } });
  const r = spawnSync(process.execPath, [LAUNCHER, '--member', member, 'Bash'], {
    input, cwd: L.base, encoding: 'utf8', timeout: 60000, windowsHide: true,
    env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home), MARKS: marks, LAB: labEnv(L), TMPDIR: process.env.TMPDIR || os.tmpdir() },
  });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(marks, 'utf8')), { files: HIDDEN, count: '3' });
});

// Las entradas de los frenos ponen el ambiente limpio en su proceso antes de correr nada; las piezas que también cargan
// las herramientas sueltas arman su git con el ayudante común.
const ENTRIES = [
  ['scripts', 'hooks', 'pre-bash.js'],
  ['skills', 'tycon-pipeline', 'scripts', 'hook-pre-edit.js'],
  ['skills', 'tycon-pipeline', 'scripts', 'on-bash-write-after.js'],
];
const PIECES = [
  ['skills', 'tycon-pipeline', 'scripts', 'lib', 'adhoc-base.js'],
  ['skills', 'tycon-pipeline', 'scripts', 'lib', 'risk-paths.js'],
  ['skills', 'tycon-pipeline', 'scripts', 'lib', 'risk-by-content.js'],
  ['skills', 'tycon-pipeline', 'scripts', 'lib', 'save-brake.js'],
];

test('RealObjects_EntradasDeLosFrenos_PonenElAmbienteLimpioAntesDeCorrer @ficha-T-1889', () => {
  for (const parts of ENTRIES) {
    const lines = fs.readFileSync(path.join(ROOT, ...parts), 'utf8').split('\n');
    const call = lines.findIndex((l) => /useRealObjects\(\)/.test(l) && !/^\s*(\/\/|\*)/.test(l));
    assert.ok(call >= 0, `${parts.join('/')} no pone el ambiente limpio`);
    // antes de que arranque el hilo de los controles o se corra cualquier programa
    const first = lines.findIndex((l) => /\.vigilar\(|new Worker|\bWorker\)\(|spawnSync\(|execFileSync\(|\bmain\(\{/.test(l) && !/^\s*(\/\/|\*)/.test(l));
    assert.ok(first === -1 || call < first, `${parts.join('/')} pone el ambiente limpio tarde (renglón ${call + 1}, y ya corre algo en el ${first + 1})`);
  }
  for (const parts of PIECES) {
    const text = fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
    assert.ok(/objetosDeVerdad\(/.test(text), `${parts.join('/')} no arma su git con objetosDeVerdad`);
    // el freno de guardar lo trae sólo como respaldo, si las skills están en un clon aparte sin la biblioteca común
    if (parts[parts.length - 1] !== 'save-brake.js') {
      assert.ok(!/\{ *\.\.\.process\.env, *GIT_NO_REPLACE_OBJECTS/.test(text), `${parts.join('/')} arma un ambiente de git propio`);
    }
  }
});

test('RealObjects_GanchosDeGit_CadaGuionDelArnesCorreConLosObjetosDeVerdad @ficha-T-1889', () => {
  for (const name of ['git-pre-push-global.sh', 'git-pre-commit-global.sh']) {
    const text = fs.readFileSync(path.join(ROOT, 'scripts', 'hooks', name), 'utf8');
    const bare = text.split('\n').filter((l) => /"\$HNODE" +"?\$/.test(l) && !/exec "\$HNODE" "\$@"/.test(l));
    assert.deepStrictEqual(bare, [], `${name}: un guion del arnés corre sin el ambiente limpio`);
    assert.ok(/harness_node_real_objects\(\) \(/.test(text), `${name}: falta el envoltorio`);
    assert.ok(/GIT_NO_REPLACE_OBJECTS=1/.test(text) && /GIT_GRAFT_FILE="\$\(cd "\$\(dirname "\$0"\)" && pwd\)\/\$\(basename "\$0"\)\/no-grafts"/.test(text), `${name}: el envoltorio no apaga reemplazos e injertos`);
  }
  // el gancho de commit del repo del arnés corre sólo sus controles: el ambiente limpio va para todo el gancho
  const own = fs.readFileSync(path.join(ROOT, '.githooks', 'pre-commit'), 'utf8');
  const exportAt = own.indexOf('export GIT_NO_REPLACE_OBJECTS=1 GIT_GRAFT_FILE="$raiz/.githooks/pre-commit/no-grafts"');
  assert.ok(exportAt >= 0 && exportAt < own.indexOf('exec "$raiz'), 'el gancho de commit del repo no pone el ambiente limpio antes de sus controles');
});

test('RealObjects_EnvoltorioDelGancho_ElGuionVeLosObjetosDeVerdad @ficha-T-1889', { skip: process.platform === 'win32' && 'el envoltorio se prueba con el bash de Mac y Linux' }, (t) => {
  const L = lab(t);
  const marks = path.join(L.base, 'marks.json');
  const script = path.join(L.base, 'toy-guard.js');
  fs.writeFileSync(script, `'use strict';\n${MEASURE}\nrequire('fs').writeFileSync(process.env.MARKS, JSON.stringify(seen));\n`);
  const text = fs.readFileSync(path.join(ROOT, 'scripts', 'hooks', 'git-pre-push-global.sh'), 'utf8');
  const wrapper = text.slice(text.indexOf('harness_node_real_objects() ('), text.indexOf('\n)\n', text.indexOf('harness_node_real_objects() (')) + 3);
  // el envoltorio va a un guion propio, como en el gancho: bash lo corre desde el archivo y recibe todo como argumentos
  const runner = path.join(L.base, 'toy-hook.sh');
  fs.writeFileSync(runner, `set -u\nHNODE="$1"\n${wrapper}harness_node_real_objects "$2"\n`);
  const r = spawnSync('bash', [runner, process.execPath, script],
    { encoding: 'utf8', windowsHide: true, timeout: 30000, env: { ...process.env, MARKS: marks, LAB: labEnv(L), GIT_REPLACE_REF_BASE: 'refs/replace/' } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stderr, '', 'git no avisa nada por el archivo de injertos que no existe');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(marks, 'utf8')), { files: HIDDEN, count: '3' });
});
