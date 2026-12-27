'use strict';
// console-write-notice.test.js — el aviso de escritura por consola (decisión 305): un archivo que git sigue en un repo del
// arnés, escrito por consola, se avisa una vez por sesión y se cuenta cada vez; nunca frena.
//
// Lo que no se puede perder:
//   · la primera escritura avisa, en un renglón que nombra Edit, Write y apply_patch; la segunda de la sesión no, pero
//     cuenta;
//   · un temporal, un archivo nuevo o ignorado, la salida de un guion y un repo de producto no avisan ni cuentan;
//   · vencido, no avisa ni cuenta;
//   · lo anotado lleva la sesión y la huella del comando, nunca su texto;
//   · lo mismo con un evento de Codex y con la herramienta PowerShell.
// Los comandos de las pruebas son texto del evento: el gancho los lee, no los corre.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'extension-notices.js');
const CW = require(path.join(ROOT, 'scripts', 'lib', 'console-write-notice.js'));

const HARNESS_ORIGIN = 'https://example.com/team/harness-lab.git';
const PRODUCT_ORIGIN = 'https://example.com/team/product-lab.git';
const GT = String.fromCharCode(62);
// con el aviso vencido, lo que avisaba calla y no cuenta: las pruebas siguen verdes el día que vence
const VIGENTE = !CW.expired();
const NOTICE = /escribiste por consola/;
/** Avisa si está vigente; vencido, calla. */
function noticed(context, re, msg) {
  if (VIGENTE) assert.match(context, re, msg);
  else assert.ok(!NOTICE.test(context), `vencido no avisa: ${context}`);
}
/** Las veces que cuenta: vencido, ninguna. */
const veces = (n) => (VIGENTE ? n : 0);

/** La casa de prueba con un repo de juguete: su origen, dos archivos seguidos y una carpeta ignorada. */
function lab(t, { origin = HARNESS_ORIGIN } = {}) {
  const casa = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js')).casaDePrueba('console-notice');
  t.after(() => casa.limpiar());
  const base = fs.realpathSync(casa.dir);
  const repo = path.join(fs.realpathSync(casa.repos), 'repo');
  const home = fs.realpathSync(casa.home);
  const temp = fs.realpathSync(casa.tmp);
  for (const d of [path.join(repo, 'guides'), path.join(base, 'no-packs')]) fs.mkdirSync(d, { recursive: true });
  const git = (...a) => execFileSync('git', a, { env: casa.env, windowsHide: true });
  git('init', '-q', repo);
  git('-C', repo, 'remote', 'add', 'origin', origin);
  fs.writeFileSync(path.join(repo, 'guides', 'tracked.md'), 'a\n');
  fs.writeFileSync(path.join(repo, 'notes.md'), 'b\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'build/\n');
  git('-C', repo, 'add', '-A');
  return { base, repo, home, temp, casaEnv: casa.env };
}

function env(l) {
  return {
    ...l.casaEnv,
    TMPDIR: l.temp,
    TEMP: l.temp,
    TMP: l.temp,
    TYCON_HARNESS_IDENTITIES: HARNESS_ORIGIN,
    TYCON_PACKS_DIR: path.join(l.base, 'no-packs'),
    TYCON_INTEGRATIONS_DIR: path.join(l.base, 'no-integrations'),
    TYCON_PRODUCTION_AUTOINSTALL: '0',
    TYCON_GUARD_AUTO_UPDATE: '0',
    TYCON_WORKTREE_SWEEP: '0',
    TYCON_STUCK_PR_NOTICE: '0',
    TYCON_OFFICE_LINK: '0',
  };
}

/** El gancho con el evento de después de un comando: `{ code, context }`. */
function afterCommand(l, command, { session = 'session-1', tool = 'Bash', extra = {} } = {}) {
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify(Object.assign({ session_id: session, cwd: l.repo, hook_event_name: 'PostToolUse', tool_name: tool, tool_input: { command } }, extra)),
    encoding: 'utf8',
    env: env(l),
    windowsHide: true,
  });
  let context = '';
  if (r.stdout.trim()) context = JSON.parse(r.stdout).hookSpecificOutput.additionalContext || '';
  return { code: r.status, context, err: r.stderr };
}

/** Las líneas del aviso en el registro de frenos de la casa de prueba. */
function counted(l) {
  const file = path.join(require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(l.home), 'frenos.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x))
    .filter((x) => x.freno === CW.GUARD && x.regla === CW.RULE && x.veredicto === CW.VERDICT);
}

test('T1 TrackedFile_FirstWrite_NoticesOnceInOneLine — un archivo seguido, escrito por consola, avisa en un renglón y cuenta sin el texto', (t) => {
  const l = lab(t);
  const command = `printf 'x' ${GT} guides/tracked.md`;
  const r = afterCommand(l, command);
  assert.strictEqual(r.code, 0, r.err);
  noticed(r.context, /escribiste por consola guides\/tracked\.md/);
  const lines = counted(l);
  assert.strictEqual(lines.length, veces(1));
  if (!VIGENTE) return;
  assert.match(r.context, /Edit o Write/);
  assert.match(r.context, /apply_patch/);
  assert.ok(!r.context.includes('\n'), 'un renglón');
  assert.strictEqual(lines[0].sesion, 'session-1');
  assert.ok(!JSON.stringify(lines[0]).includes('printf'), 'sin el texto del comando');
});

test('T2 TrackedFile_SecondWrite_SilentButCounted — la segunda escritura de la sesión no avisa y cuenta igual', (t) => {
  const l = lab(t);
  afterCommand(l, `printf 'x' ${GT} guides/tracked.md`);
  const r = afterCommand(l, `printf 'y' ${GT}${GT} notes.md`);
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(!NOTICE.test(r.context), r.context);
  assert.strictEqual(counted(l).length, veces(2));
  const other = afterCommand(l, `printf 'z' ${GT} notes.md`, { session: 'session-2' });
  noticed(other.context, /escribiste por consola notes\.md/, 'otra sesión, otro aviso');
});

test('T3 NotTracked_Silent — un temporal, un archivo nuevo y uno ignorado no avisan ni cuentan', (t) => {
  const l = lab(t);
  for (const command of [
    `printf 'x' ${GT} ${path.join(l.temp, 'scratch.md')}`,
    `printf 'x' ${GT} guides/new.md`,
    `mkdir -p build && printf 'x' ${GT} build/out.md`,
    'grep -rn tracked guides 2' + GT + '/dev/null',
  ]) {
    const r = afterCommand(l, command);
    assert.strictEqual(r.code, 0, r.err);
    assert.ok(!NOTICE.test(r.context), `${command}: ${r.context}`);
  }
  assert.strictEqual(counted(l).length, 0);
});

test('T4 GeneratedOutput_Silent — la salida de un guion o de un programa no se escribió a mano', (t) => {
  const l = lab(t);
  for (const command of [
    `node scripts/tools/gen.js ${GT} guides/tracked.md`,
    `npm run gen ${GT} notes.md`,
    `./scripts/gen.sh ${GT} notes.md`,
    `python3 -m gen ${GT} notes.md`,
    `git show HEAD:notes.md ${GT} notes.md`,
  ]) {
    const r = afterCommand(l, command);
    assert.ok(!NOTICE.test(r.context), `${command}: ${r.context}`);
  }
  assert.strictEqual(counted(l).length, 0);
  const inline = afterCommand(l, `node -e "require('fs').writeFileSync('notes.md', 'x')"`);
  noticed(inline.context, /escribiste por consola notes\.md/, 'el código en el comando sí se escribió a mano');
});

test('T9 UnfollowedCdOrCopiedOutput_Silent — tras un cd que no se sigue, o copiando lo que generó un guion, no avisa', (t) => {
  const l = lab(t);
  for (const command of [
    `T=$(mktemp -d); cd "$T"; printf 'x' ${GT} notes.md`,
    `bash scripts/ci/gen.sh ${GT} "$TMPDIR/out.md" && cp "$TMPDIR/out.md" notes.md`,
  ]) {
    const r = afterCommand(l, command);
    assert.ok(!NOTICE.test(r.context), `${command}: ${r.context}`);
  }
  assert.strictEqual(counted(l).length, 0);
  const followed = afterCommand(l, `cd guides && printf 'x' ${GT} tracked.md`);
  noticed(followed.context, /escribiste por consola guides\/tracked\.md/, 'un cd que se sigue, sí');
  const inText = afterCommand(l, `cat ${GT}${GT} notes.md <<'EOF'\nun cd /x escrito en el texto\nEOF`, { session: 'session-2' });
  noticed(inText.context, /escribiste por consola notes\.md/, 'un cd dentro del texto de un heredoc no corre');
});

test('T10 GitDoesNotAnswer_SaysSoInTheHarness — git que no contesta no es «no lo sigue»: en el arnés se dice; en un producto, nada', (t) => {
  const l = lab(t);
  // un `.git` que apunta a una carpeta que no existe: git no puede contestar en esa copia
  const broken = path.join(l.base, 'broken');
  fs.mkdirSync(path.join(broken, 'guides'), { recursive: true });
  fs.writeFileSync(path.join(broken, '.git'), `gitdir: ${path.join(l.base, 'missing-gitdir')}\n`);
  const command = `printf 'x' ${GT} guides/tracked.md`;
  const opts = { cwd: broken, tempDirs: [l.temp] };
  assert.throws(() => CW.trackedWrites(command, Object.assign({ isHarnessRepo: () => true }, opts)), /git no contestó/);
  assert.deepStrictEqual(CW.trackedWrites(command, Object.assign({ isHarnessRepo: () => false }, opts)), []);
  const unreadable = path.join(require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(l.home), 'frenos.jsonl');
  fs.mkdirSync(unreadable, { recursive: true });
  assert.ok(CW.report({ home: l.home }).unreadable, 'un registro que no se lee no es cero');
});

test('T5 ProductRepo_Silent — en un repo de producto no avisa ni cuenta', (t) => {
  const l = lab(t, { origin: PRODUCT_ORIGIN });
  const r = afterCommand(l, `printf 'x' ${GT} guides/tracked.md`);
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(r.context, '');
  assert.strictEqual(counted(l).length, 0);
});

test('T6 Expired_Silent — pasado su último día no avisa; ese día, sí', (t) => {
  const l = lab(t);
  const event = { cwd: l.repo, tool_input: { command: `printf 'x' ${GT} guides/tracked.md` } };
  const opts = { isHarnessRepo: () => true, tempDirs: [l.temp] };
  const last = Date.parse(`${CW.UNTIL}T12:00:00Z`);
  assert.ok(CW.decide(event, Object.assign({ now: last }, opts)), 'el último día avisa');
  assert.strictEqual(CW.decide(event, Object.assign({ now: last + 24 * 3600 * 1000 }, opts)), null, 'vencido, nada');
  assert.strictEqual(CW.expired(last + 24 * 3600 * 1000), true);
});

test('T7 CodexAndPowerShell_SameNotice — un evento de Codex y la herramienta PowerShell avisan igual', (t) => {
  const l = lab(t);
  const codex = afterCommand(l, `printf 'x' ${GT} guides/tracked.md`, { session: 'codex-1', extra: { turn_id: 'turn-1' } });
  noticed(codex.context, /escribiste por consola guides\/tracked\.md/);
  const ps = afterCommand(l, `echo x ${GT} notes.md`, { session: 'ps-1', tool: 'PowerShell' });
  noticed(ps.context, /escribiste por consola notes\.md/);
});

test('T8 Report_CountsTimesAndSessions — el conteo dice veces, sesiones y hasta cuándo', (t) => {
  const l = lab(t);
  afterCommand(l, `printf 'x' ${GT} guides/tracked.md`);
  afterCommand(l, `printf 'x' ${GT} notes.md`);
  afterCommand(l, `printf 'x' ${GT} notes.md`, { session: 'session-2' });
  const r = CW.report({ home: l.home });
  assert.strictEqual(r.times, veces(3));
  assert.strictEqual(r.sessions, veces(2));
  assert.strictEqual(r.until, CW.UNTIL);
  const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lib', 'console-write-notice.js'), 'report', '--json'], { encoding: 'utf8', env: env(l), windowsHide: true });
  assert.strictEqual(cli.status, 0, cli.stderr);
  assert.deepStrictEqual(JSON.parse(cli.stdout), Object.assign({}, r), 'el comando da el mismo conteo');
  const usage = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lib', 'console-write-notice.js'), 'otra-cosa'], { encoding: 'utf8', env: env(l), windowsHide: true });
  assert.strictEqual(usage.status, 2, 'un subcomando que no existe dice el uso');
});
