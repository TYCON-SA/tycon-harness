'use strict';
/**
 * harness-startup-line.test.js — la migración de la línea de arranque (`scripts/setup/harness/startup-line.js`)
 * (T8 y la parte .js de T28).
 *
 * Lo que no se puede perder:
 *   T8  · primero el piso de Node: con un `node` viejo NO se toca ninguna línea y el aviso lo dice; cada forma conocida de
 *         `scripts/tests/fixtures/startup-lines.json` (Mac y Windows, incluida la que deja el `bootstrap-heal` viejo) se
 *         reconoce por ESTRUCTURA y se reemplaza UNA vez por la nueva, con copia de `settings.json` y escritura atómica;
 *         los hooks ajenos y su orden quedan intactos; una forma desconocida no se toca y el aviso trae la línea entera y
 *         la nueva; una segunda corrida no cambia nada.
 *   T28 · la línea de Windows va con barras normales y comillas como el resto del `.ps1` (`install-tycon-hooks.ps1:421`).
 *
 * 🔴 Sin `scripts/setup/harness/startup-line.js` nada de esto existe.
 * 🔴 Nada toca el HOME real: cada caso arma su `settings.json` en el temporal.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const MODULE = path.join(RAIZ, 'scripts', 'setup', 'harness', 'startup-line.js');
const FIXTURE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'startup-lines.json'), 'utf8'));
const KNOWN = FIXTURE.forms.filter((f) => f.expect === 'known');
const UNKNOWN = FIXTURE.forms.filter((f) => f.expect === 'unknown');

const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-startup-line-'));
require('./lib/lab-guard.js').labGuard(BASE, 'harness-startup-line');
process.on('exit', () => fs.rmSync(BASE, { recursive: true, force: true }));

const BOOTSTRAP_MARK = '.tycon-pipeline/harness/bootstrap.js';
const ALIEN_BEFORE = { type: 'command', command: 'node "/Users/Lab-user/bin/alien-first.js"' };
const ALIEN_AFTER = { type: 'command', command: 'bash "/Users/Lab-user/bin/alien-last.sh" || true', async: true };

let n = 0;
/** Un settings.json de juguete con un hook ajeno antes, la línea del arnés en el medio y otro ajeno después. */
function settingsWith(form, extra = {}) {
  const dir = path.join(BASE, `s${++n}`); fs.mkdirSync(dir, { recursive: true });
  const hook = { type: 'command', command: form.command };
  if (form.async) hook.async = true;
  const s = Object.assign({ cleanupPeriodDays: 365, permissions: { allow: ['Bash(git status)'] }, hooks: {
    SessionStart: [{ hooks: [ALIEN_BEFORE] }, { hooks: [hook] }, { hooks: [ALIEN_AFTER] }],
    PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node "/Users/Lab-user/bin/alien-pre.js"' }] }],
  } }, extra);
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify(s, null, 2) + '\n');
  return file;
}
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const sessionStart = (f) => read(f).hooks.SessionStart.map((e) => e.hooks[0]);
const backups = (f) => fs.readdirSync(path.dirname(f)).filter((x) => x.startsWith('settings.json.bak.'));
const platformOf = (form) => (form.platform === 'windows' ? 'win32' : 'darwin');
const HOME_POSIX = '/Users/Lab-user';
const HOME_WIN = 'C:\\Users\\Lab-user';
const homeOf = (form) => (form.platform === 'windows' ? HOME_WIN : HOME_POSIX);

function mod() { return require(MODULE); }

// ─── la fixture y la línea nueva ──────────────────────────────────────────────────────────────────────────────────────

test('T8 · la fixture trae las formas medidas, cada una con id, plataforma, async, expect y comando', () => {
  const ids = new Set();
  for (const f of FIXTURE.forms) {
    for (const k of ['id', 'platform', 'async', 'expect', 'command']) assert.ok(k in f, `la forma ${f.id} no trae «${k}»`);
    assert.ok(!ids.has(f.id), `id repetido: ${f.id}`); ids.add(f.id);
    assert.ok(['posix', 'windows'].includes(f.platform) && ['known', 'unknown'].includes(f.expect), f.id);
    // sin nombres reales: lo mide new-names.js en el pre-commit (T1 lo corre sobre scripts/setup/); acá, que el usuario sea el inventado
    // el usuario inventado empieza en mayúscula a propósito: el detector de publicación toma `/Users/<minúscula>…/` por
    // una ruta de máquina real (si no, la copia pública del núcleo se rompe)
    assert.ok(!/\/Users\/(?!Lab-user\b)[\w.-]+/.test(f.command), `${f.id}: un usuario que no es el inventado (Lab-user)`);
  }
  for (const id of ['canonical-posix', 'canonical-windows', 'sourcecode-clone-no-engram', 'no-engram', 'no-installer', 'no-ff', 'canonical-posix-async-false', 'heal-appended']) {
    assert.ok(ids.has(id), `falta la forma «${id}» en la fixture`);
  }
  assert.ok(UNKNOWN.length >= 1, 'hace falta al menos una forma inventada (expect: unknown)');
  assert.strictEqual(FIXTURE.forms.find((f) => f.id === 'canonical-posix-async-false').async, false);
  assert.ok(FIXTURE.forms.find((f) => f.id === 'heal-appended').command.includes('\nbash "'), 'heal-appended lleva el instalador pegado con salto de línea');
});

test('T8 · newLine: la de Mac/Linux es la del AC 4d tal cual, async: true', () => {
  const r = mod().newLine(HOME_POSIX, 'darwin');
  assert.strictEqual(r.command, FIXTURE.new.posix);
  assert.strictEqual(r.async, true);
  assert.strictEqual(mod().newLine(HOME_POSIX, 'linux').command, FIXTURE.new.posix);
});

test('T28 · newLine en Windows: barras normales, comillas como el .ps1 (:421), <HOME> resuelto', () => {
  const r = mod().newLine(HOME_WIN, 'win32');
  assert.strictEqual(r.async, true);
  assert.strictEqual(r.command, FIXTURE.new.windows.replace(/<HOME>/g, 'C:/Users/Lab-user'));
  assert.ok(!r.command.includes('\\'), `barras invertidas en la línea de Windows: ${r.command}`);
  assert.ok(/^pwsh -NoProfile -ExecutionPolicy Bypass -Command "/.test(r.command), r.command);
  assert.ok(r.command.includes("node 'C:/Users/Lab-user/.claude/.tycon-pipeline/harness/bootstrap.js'"), r.command);
  assert.ok(r.command.includes("& 'C:/Users/Lab-user/.claude/.tycon-pipeline/harness/bootstrap-fallback.ps1'"), r.command);
  assert.ok(/-Command "[^"]*"$/.test(r.command), 'la -Command va entre comillas dobles y adentro sólo simples');
  // en Windows los hooks se escriben con `/` y comillas dobles: los escribe el aplicador,
  // scripts/setup/apply-hooks.js con --platform windows. La línea nueva sigue esa regla.
  // Como el arnés trae su propio Node, un `.js` arranca con el intérprete que elige el aplicador (`jsHead`: el Node del
  // arnés, o el piso de Node cuando no está); `headFor` le pone delante el lanzador de un freno, salvo en Windows, donde
  // es `jsHead` tal cual. Un `.sh` arranca con `headOf` (en Windows, con el Node del arnés, detrás del lanzador). Detrás
  // de la ruta, la entrada única de los frenos de consola lleva sus frenos (historia 10.27); un gancho suelto, nada.
  const applier = fs.readFileSync(path.join(RAIZ, 'scripts', 'setup', 'apply-hooks.js'), 'utf8');
  assert.ok(applier.includes('const absCmd = windows ? fwd(abs) : abs;') && applier.includes('command = `${headOf(h, runner, absCmd)} "${absCmd}"')
    && applier.includes('if (windows || !h.launcher'),
    'el aplicador ya no escribe los hooks de Windows con / y comillas como antes: revisar la línea nueva');
});

// ─── classify / isNew ─────────────────────────────────────────────────────────────────────────────────────────────────

test('T8 · classify reconoce por estructura cada forma conocida y devuelve su id', () => {
  const { classify } = mod();
  for (const f of KNOWN) assert.strictEqual(classify(f.command), f.classify_as || f.id, `${f.id}: ${classify(f.command)}`);
});

test('T8 · classify: las formas inventadas dan null; la nueva no es una forma vieja; lo que no es del arnés tampoco', () => {
  const { classify, isNew } = mod();
  for (const f of UNKNOWN) assert.strictEqual(classify(f.command), null, f.id);
  assert.strictEqual(classify(FIXTURE.new.posix), null);
  assert.strictEqual(classify(mod().newLine(HOME_WIN, 'win32').command), null);
  assert.strictEqual(classify('node "/Users/Lab-user/bin/alien.js"'), null);
  assert.strictEqual(classify('cd ~/SourceCode/otro-repo && git pull --ff-only'), null);
  assert.strictEqual(classify(''), null);
  assert.strictEqual(isNew(FIXTURE.new.posix), true);
  assert.strictEqual(isNew(mod().newLine(HOME_WIN, 'win32').command), true);
  for (const f of KNOWN.filter((x) => x.id !== 'heal-appended')) assert.strictEqual(isNew(f.command), false, f.id);
});

test('T8 · classify por estructura: flags en cualquier orden, con o sin redirecciones, un solo repo no alcanza', () => {
  const { classify } = mod();
  const okFlags = 'cd ~/.claude/tycon-claude-guides && git pull --autostash --ff-only; cd ~/.claude/agent-skills && git pull --quiet --autostash --ff-only; bash ~/.claude/tycon-claude-guides/scripts/install-tycon-hooks.sh';
  assert.strictEqual(classify(okFlags), 'no-engram');
  const oneRepo = 'engram sync --import >/dev/null 2>&1 || true; cd ~/.claude/tycon-claude-guides && git pull --ff-only --quiet --autostash 2>/dev/null || true; bash ~/.claude/tycon-claude-guides/scripts/install-tycon-hooks.sh 2>/dev/null || true';
  assert.strictEqual(classify(oneRepo), null, 'sin el pull de agent-skills no es una forma conocida');
  const labClone = 'cd /tmp/lab/clones/harness && git pull --ff-only --quiet --autostash 2>/dev/null || true; cd /tmp/lab/home/.claude/agent-skills && git pull --ff-only --quiet --autostash 2>/dev/null || true; bash /tmp/lab/clones/harness/scripts/install-tycon-hooks.sh 2>/dev/null || true';
  assert.strictEqual(classify(labClone), 'sourcecode-clone-no-engram', 'un clon en una carpeta sin el nombre del repo se reconoce por la ruta del instalador');
});

// ─── migrate: una vez por forma, con copia, atómica, ajenos intactos; segunda corrida sin cambios ──────────────────────

for (const form of KNOWN) {
  test(`T8 · migrate reemplaza UNA vez la forma «${form.id}» (${form.platform}) y la segunda ejecución no cambia nada`, () => {
    const { migrate } = mod();
    const file = settingsWith(form);
    const before = fs.readFileSync(file, 'utf8');
    const r = migrate(file, { home: homeOf(form), platform: platformOf(form), nodeOk: true, nodeVersion: '20.19.6' });
    assert.strictEqual(r.changed, true, `${form.id}: ${r.reason}`);
    assert.strictEqual(r.before, form.command);
    assert.ok(typeof r.reason === 'string' && r.reason.length > 0 && r.reason.includes(form.classify_as || form.id), `la línea de qué cambió no nombra la forma: ${r.reason}`);
    const expected = mod().newLine(homeOf(form), platformOf(form)).command;
    assert.strictEqual(r.after, expected);
    const ss = sessionStart(file);
    assert.strictEqual(ss.length, 3, 'la cantidad de entradas de SessionStart cambió');
    assert.deepStrictEqual(ss[0], ALIEN_BEFORE, 'el hook ajeno de antes cambió');
    assert.deepStrictEqual(ss[2], ALIEN_AFTER, 'el hook ajeno de después cambió');
    assert.strictEqual(ss[1].command, expected);
    assert.strictEqual(ss[1].async, true, 'la línea nueva va con async: true');
    assert.strictEqual(ss[1].type, 'command');
    const s = read(file);
    assert.strictEqual(s.cleanupPeriodDays, 365); assert.deepStrictEqual(s.permissions, { allow: ['Bash(git status)'] });
    assert.strictEqual(s.hooks.PreToolUse[0].hooks[0].command, 'node "/Users/Lab-user/bin/alien-pre.js"');
    // copia de seguridad con el contenido de antes
    const b = backups(file);
    assert.strictEqual(b.length, 1, `copias: ${b.join(', ')}`);
    assert.strictEqual(r.backup, path.join(path.dirname(file), b[0]));
    assert.strictEqual(fs.readFileSync(r.backup, 'utf8'), before);
    assert.ok(!fs.readdirSync(path.dirname(file)).some((x) => x.endsWith('.tmp') || x.startsWith('.settings.')), 'quedó un temporal de la escritura atómica');
    // segunda corrida: nada
    const after1 = fs.readFileSync(file, 'utf8');
    const r2 = migrate(file, { home: homeOf(form), platform: platformOf(form), nodeOk: true, nodeVersion: '20.19.6' });
    assert.strictEqual(r2.changed, false, `${form.id}: la segunda ejecución cambió algo: ${r2.reason}`);
    assert.ok(/ya es la nueva|sin cambios/i.test(r2.reason), r2.reason);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), after1, 'la segunda ejecución reescribió el archivo');
    assert.strictEqual(backups(file).length, 1, 'la segunda ejecución dejó otra copia');
  });
}

test('T8 · con el piso de Node sin cumplir NO toca ninguna forma y el aviso lo dice', () => {
  const { migrate } = mod();
  for (const form of KNOWN) {
    const file = settingsWith(form);
    const before = fs.readFileSync(file, 'utf8');
    const r = migrate(file, { home: homeOf(form), platform: platformOf(form), nodeOk: false, nodeVersion: '18.0.0' });
    assert.strictEqual(r.changed, false, form.id);
    assert.ok(/Node 18\.0\.0 < 20/.test(r.reason) && /no se migra/.test(r.reason) && /Node 20\+/.test(r.reason), `${form.id}: ${r.reason}`);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), before, `${form.id}: el archivo cambió con Node viejo`);
    assert.strictEqual(backups(file).length, 0, `${form.id}: dejó una copia sin migrar`);
  }
});

test('T8 · checkNode usa el node del PATH que recibe: con uno de mentira v18 dice que no alcanza', () => {
  const { checkNode } = mod();
  const bin = path.join(BASE, 'bin'); fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'node-version.js'), 'Object.defineProperty(process.versions, "node", { value: "18.0.0" });\n');
  const wrapper = path.join(bin, 'node');
  fs.writeFileSync(wrapper, `#!/usr/bin/env bash\nif [ "\${1:-}" = "--version" ]; then echo v18.0.0; exit 0; fi\nexec "${process.execPath}" -r "${path.join(bin, 'node-version.js')}" "$@"\n`);
  fs.chmodSync(wrapper, 0o755);
  // en Windows el PATH busca node.exe, y Node no lanza un guion sin extensión: lleva su .exe (lib/fake-tool.js)
  require('./lib/fake-tool.js').windowsShim(wrapper);
  assert.strictEqual(execFileSync(wrapper, ['--version'], { encoding: 'utf8' }).trim(), 'v18.0.0');
  const old = checkNode({ env: Object.assign({}, process.env, { PATH: `${bin}${path.delimiter}${process.env.PATH}` }) });
  assert.strictEqual(old.ok, false); assert.strictEqual(old.version, '18.0.0');
  const cur = checkNode({ env: process.env });
  assert.strictEqual(cur.ok, true); assert.strictEqual(cur.version, process.versions.node);
  const none = checkNode({ env: Object.assign({}, process.env, { PATH: bin + '-no-existe' }) });
  assert.strictEqual(none.ok, false); assert.strictEqual(none.version, null);
});

test('T8 · una forma desconocida queda intacta y el aviso trae la línea entera y el texto de la nueva', () => {
  const { migrate, newLine } = mod();
  for (const form of UNKNOWN) {
    const file = settingsWith(form);
    const before = fs.readFileSync(file, 'utf8');
    const r = migrate(file, { home: homeOf(form), platform: platformOf(form), nodeOk: true, nodeVersion: '20.19.6' });
    assert.strictEqual(r.changed, false, form.id);
    assert.ok(/no la reconozco|desconocida/i.test(r.reason), `${form.id}: ${r.reason}`);
    assert.ok(r.reason.includes(form.command), `${form.id}: el aviso no trae la línea entera`);
    assert.ok(r.reason.includes(newLine(homeOf(form), platformOf(form)).command), `${form.id}: el aviso no trae la línea nueva`);
    assert.strictEqual(r.before, form.command);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), before, `${form.id}: el archivo cambió`);
    assert.strictEqual(backups(file).length, 0);
  }
});

test('T8 · sin ninguna línea del arnés no toca nada (y con addIfMissing la registra, async: true)', () => {
  const { migrate, newLine } = mod();
  const file = settingsWith({ command: 'node "/Users/Lab-user/bin/alien-middle.js"', async: false });
  const before = fs.readFileSync(file, 'utf8');
  const r = migrate(file, { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '20.19.6' });
  assert.strictEqual(r.changed, false); assert.ok(/sin línea de arranque/i.test(r.reason), r.reason);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
  const r2 = migrate(file, { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '20.19.6', addIfMissing: true });
  assert.strictEqual(r2.changed, true, r2.reason);
  const ss = sessionStart(file);
  assert.strictEqual(ss.length, 4);
  assert.deepStrictEqual(ss.slice(0, 3).map((h) => h.command), [ALIEN_BEFORE.command, 'node "/Users/Lab-user/bin/alien-middle.js"', ALIEN_AFTER.command]);
  assert.deepStrictEqual(ss[3], { type: 'command', command: newLine(HOME_POSIX, 'darwin').command, async: true });
  assert.strictEqual(backups(file).length, 1);
  const r3 = migrate(file, { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '20.19.6', addIfMissing: true });
  assert.strictEqual(r3.changed, false, r3.reason);
});

test('T8 · un settings.json ilegible o inexistente no se toca y el motivo lo nombra', () => {
  const { migrate } = mod();
  const dir = path.join(BASE, 'broken'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'settings.json'); fs.writeFileSync(file, '{ esto no es json');
  const r = migrate(file, { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '20.19.6' });
  assert.strictEqual(r.changed, false); assert.ok(/ilegible/i.test(r.reason), r.reason);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '{ esto no es json');
  const r2 = migrate(path.join(dir, 'no-existe.json'), { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '20.19.6' });
  assert.strictEqual(r2.changed, false); assert.ok(/no existe/i.test(r2.reason), r2.reason);
  assert.strictEqual(fs.existsSync(path.join(dir, 'no-existe.json')), false, 'sin addIfMissing no se crea nada');
});

// Una HOME que nunca usó Claude Code no tiene
// settings.json. `install` (addIfMissing) tiene que dejar la línea nueva igual: sin esto el instalador crearía después su
// esqueleto, la línea no quedaría en ningún lado y el reparador de arranque hablaría en la primera sesión.
test('T8 · install sobre una HOME sin settings.json lo crea con la línea nueva (y no hay qué respaldar)', () => {
  const { migrate, newLine } = mod();
  const dir = path.join(BASE, 'fresh-home', '.claude');   // la carpeta tampoco existe: es la primera escritura
  const file = path.join(dir, 'settings.json');
  const r = migrate(file, { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '20.19.6', addIfMissing: true });
  assert.strictEqual(r.changed, true, r.reason);
  assert.strictEqual(r.backup, null, 'no había archivo: no hay copia que hacer');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')),
    { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: newLine(HOME_POSIX, 'darwin').command, async: true }] }] } });
  assert.strictEqual(backups(file).length, 0);
  const r2 = migrate(file, { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '20.19.6', addIfMissing: true });
  assert.strictEqual(r2.changed, false, 'la segunda ejecución no cambia nada');
  // el espejo: con un Node que no alcanza no se crea nada, aunque sea install
  const other = path.join(BASE, 'fresh-home-old-node', 'settings.json');
  const r3 = migrate(other, { home: HOME_POSIX, platform: 'darwin', nodeOk: false, nodeVersion: '18.0.0', addIfMissing: true });
  assert.strictEqual(r3.changed, false); assert.strictEqual(fs.existsSync(other), false);
  // y si la carpeta no se puede crear (en su lugar hay un archivo), no tira: lo dice y no registra nada
  const blocked = path.join(BASE, 'fresh-home-blocked'); fs.writeFileSync(blocked, 'un archivo donde iría la carpeta\n');
  const r4 = migrate(path.join(blocked, '.claude', 'settings.json'), { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '20.19.6', addIfMissing: true });
  assert.strictEqual(r4.changed, false); assert.ok(/no pude crear .*la línea de arranque no se registró/.test(r4.reason), r4.reason);
});

// El hermano del caso de arriba: un settings.json que existe
// pero está VACÍO (0 bytes, un salto de línea, sólo espacios: una escritura truncada, un `touch`). El aplicador lo lee
// como `{}` y le escribe sus hooks; `install` no puede darlo por «ilegible»: la máquina quedaría instalada sin línea de arranque.
test('T8 · install sobre un settings.json VACÍO lo trata como {} y registra la línea nueva (migrar a secas no lo toca)', () => {
  const { migrate, newLine } = mod();
  const dir = path.join(BASE, 'empty-settings'); fs.mkdirSync(dir, { recursive: true });
  for (const [name, content] of [['zero', ''], ['newline', '\n'], ['spaces', '  \n\t\n']]) {
    const file = path.join(dir, `${name}.json`); fs.writeFileSync(file, content);
    // sin addIfMissing (la migración de cada arranque): un archivo vacío no tiene nada que migrar y no se toca
    const r0 = migrate(file, { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '20.19.6' });
    assert.strictEqual(r0.changed, false, `${name}: ${r0.reason}`);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), content, `${name}: migrar a secas no escribe`);
    const r = migrate(file, { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '20.19.6', addIfMissing: true });
    assert.strictEqual(r.changed, true, `${name}: ${r.reason}`);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')),
      { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: newLine(HOME_POSIX, 'darwin').command, async: true }] }] } }, name);
  }
  // el espejo: un archivo con contenido que NO es JSON sigue siendo ilegible, también en install
  const broken = path.join(dir, 'broken.json'); fs.writeFileSync(broken, '{ esto no es json');
  const rb = migrate(broken, { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '20.19.6', addIfMissing: true });
  assert.strictEqual(rb.changed, false); assert.ok(/ilegible/i.test(rb.reason), rb.reason);
  assert.strictEqual(fs.readFileSync(broken, 'utf8'), '{ esto no es json');
});

test('T8 · dos líneas viejas conocidas en el mismo settings.json se funden en UNA nueva', () => {
  const { migrate, newLine } = mod();
  const a = FIXTURE.forms.find((f) => f.id === 'canonical-posix');
  const b = FIXTURE.forms.find((f) => f.id === 'no-installer');
  const file = settingsWith(a);
  const s = read(file); s.hooks.SessionStart.push({ hooks: [{ type: 'command', command: b.command, async: true }] });
  fs.writeFileSync(file, JSON.stringify(s, null, 2) + '\n');
  const r = migrate(file, { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '20.19.6' });
  assert.strictEqual(r.changed, true, r.reason);
  const cmds = sessionStart(file).map((h) => h.command);
  assert.deepStrictEqual(cmds, [ALIEN_BEFORE.command, newLine(HOME_POSIX, 'darwin').command, ALIEN_AFTER.command]);
});

test('T8 · el módulo es núcleo público: no hace require del perfil, de legacy-names ni de renames', () => {
  const src = fs.readFileSync(MODULE, 'utf8');
  assert.ok(!/legacy-names|renames\.json|perfil-equipo|team-profile/.test(src), 'startup-line.js depende de algo que la copia pública no trae');
});

// ─── Regresiones ───────────────────────────────────

test('REG-D11 · Windows: un HOME con apóstrofe va escapado dentro de las comillas simples de PowerShell', () => {
  const { newLine } = mod();
  const { command } = newLine("C:\\Users\\O'Brien", 'win32');
  assert.ok(command.includes("C:/Users/O''Brien/.claude/.tycon-pipeline/harness/bootstrap.js"), command);
  assert.ok(!/O'Brien/.test(command.replace(/O''Brien/g, '')), `quedó una comilla sin escapar: ${command}`);
});

test('REG-W1 · la línea mínima que deja el bootstrap-heal viejo (sólo el instalador, ruta entre comillas) es una forma conocida y se migra', () => {
  const { classify, migrate, newLine } = mod();
  const form = FIXTURE.forms.find((f) => f.id === 'installer-only');
  assert.ok(form, 'la fixture trae la forma installer-only');
  assert.strictEqual(classify(form.command), 'installer-only');
  const file = settingsWith(form);
  const r = migrate(file, { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '20.19.6' });
  assert.strictEqual(r.changed, true, r.reason);
  assert.ok(sessionStart(file).some((h) => h.command === newLine(HOME_POSIX, 'darwin').command));
});

test('REG-W2 · pasos propios del dev (otro instalador, una redirección a un archivo, engram con argumentos) hacen la forma desconocida: no se tocan', () => {
  const { classify, migrate } = mod();
  for (const id of ['unknown-second-installer', 'unknown-redirect-step', 'unknown-engram-args']) {
    const form = FIXTURE.forms.find((f) => f.id === id);
    assert.ok(form, `la fixture trae ${id}`);
    assert.strictEqual(classify(form.command), null, `${id} se clasificó como conocida`);
    const file = settingsWith(form);
    const before = fs.readFileSync(file, 'utf8');
    const r = migrate(file, { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '20.19.6' });
    assert.strictEqual(r.changed, false, `${id}: ${r.reason}`);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), before, `${id}: settings.json cambió`);
  }
});

test('REG-W3 · dos líneas nuevas junto a una vieja: queda UNA sola nueva', () => {
  const { migrate, newLine } = mod();
  const old = FIXTURE.forms.find((f) => f.id === 'canonical-posix');
  const file = settingsWith(old);
  const s = read(file);
  const nl = newLine(HOME_POSIX, 'darwin').command;
  s.hooks.SessionStart.push({ hooks: [{ type: 'command', command: nl, async: true }] }, { hooks: [{ type: 'command', command: nl, async: true }] });
  fs.writeFileSync(file, JSON.stringify(s, null, 2) + '\n');
  migrate(file, { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '20.19.6' });
  const n = sessionStart(file).filter((h) => h.command.includes(BOOTSTRAP_MARK)).length;
  assert.strictEqual(n, 1, `quedaron ${n} líneas nuevas`);
});

test('T21 · Applier_NoLegacyBakUnderHarness_YesStandalone: bajo harness.js (backup:false o TYCON_HARNESS_SNAPSHOT_DIR) la migración no deja .bak; suelta, sí', () => {
  const { migrate } = mod();
  const old = FIXTURE.forms.find((f) => f.id === 'canonical-posix');
  const opts = { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '20.19.6' };
  const a = settingsWith(old);
  assert.strictEqual(migrate(a, Object.assign({ backup: false }, opts)).changed, true);
  assert.deepStrictEqual(backups(a), [], 'con backup:false dejó un .bak');
  const b = settingsWith(old);
  const prev = process.env.TYCON_HARNESS_SNAPSHOT_DIR;
  process.env.TYCON_HARNESS_SNAPSHOT_DIR = path.join(BASE, 'snap');
  try { assert.strictEqual(migrate(b, opts).changed, true); } finally { if (prev === undefined) delete process.env.TYCON_HARNESS_SNAPSHOT_DIR; else process.env.TYCON_HARNESS_SNAPSHOT_DIR = prev; }
  assert.deepStrictEqual(backups(b), [], 'con TYCON_HARNESS_SNAPSHOT_DIR dejó un .bak');
  const c = settingsWith(old);
  assert.strictEqual(migrate(c, opts).changed, true);
  assert.strictEqual(backups(c).length, 1, 'suelta no dejó su .bak');
});

// ─── la línea de Windows corre igual por cualquier shell ────────────────────────────────────────
// En Windows, Claude Code le pasa el comando de un hook a Git Bash («Git Bash on Windows, or PowerShell when Git Bash
// isn't installed»): bash expande lo que empieza con `$` dentro de comillas dobles. Una forma con
// `if ($LASTEXITCODE -ne 0)` saldría 1 en cada sesión y el respaldo no correría nunca.

test('W-S1 · StartupLine_Windows_HasNothingAShellExpands: la línea nueva de Windows no trae `$`, acentos graves ni `!`', () => {
  const { newLine, isNew, isSuperseded } = mod();
  for (const home of [HOME_WIN, "C:\\Users\\O'Brien", 'D:\\gente\\Lab user']) {
    const { command } = newLine(home, 'win32');
    assert.doesNotMatch(command, /[$`!]/, `algo que bash expande dentro de comillas dobles: ${command}`);
    assert.ok(isNew(command));
    assert.strictEqual(isSuperseded(command), false);
    // una sola pareja de comillas dobles por fuera: adentro, sólo simples
    assert.strictEqual((command.match(/"/g) || []).length, 2, command);
  }
  // la anterior sí lo traía, y por eso se reconoce como «a reemplazar»
  const prev = FIXTURE.superseded.windows.replace(/<HOME>/g, 'C:/Users/Lab-user');
  assert.match(prev, /\$LASTEXITCODE/);
  assert.strictEqual(isNew(prev), true);
  assert.strictEqual(isSuperseded(prev), true);
  // con otra carpeta en cada lado no es la forma conocida: no se toca
  assert.strictEqual(isSuperseded(prev.replace("& 'C:/Users/Lab-user/", "& 'C:/Users/Otro/")), false);
  // la de Mac/Linux no cambia ni se confunde
  assert.strictEqual(isSuperseded(FIXTURE.new.posix), false);
});

test('W-S2 · StartupLine_SupersededWindows_IsRewrittenOnce: la forma anterior pasa a la de ahora, una sola vez, sin tocar lo ajeno', () => {
  const { migrate, newLine } = mod();
  const prev = FIXTURE.superseded.windows.replace(/<HOME>/g, 'C:/Users/Lab-user');
  const file = settingsWith({ command: prev, async: true });
  const before = read(file);
  const r = migrate(file, { home: HOME_WIN, platform: 'win32', nodeOk: true, nodeVersion: '22.1.0' });
  assert.strictEqual(r.changed, true, r.reason);
  assert.match(r.reason, /Git Bash/);
  assert.strictEqual(r.before, prev);
  const hooks = sessionStart(file);
  assert.deepStrictEqual(hooks[0], ALIEN_BEFORE);
  assert.deepStrictEqual(hooks[2], ALIEN_AFTER);
  assert.strictEqual(hooks[1].command, newLine(HOME_WIN, 'win32').command);
  assert.strictEqual(hooks[1].async, true);
  assert.deepStrictEqual(read(file).hooks.PreToolUse, before.hooks.PreToolUse);
  assert.strictEqual(backups(file).length, 1);
  // la segunda vez no cambia nada
  const again = migrate(file, { home: HOME_WIN, platform: 'win32', nodeOk: true, nodeVersion: '22.1.0' });
  assert.strictEqual(again.changed, false, again.reason);
  assert.match(again.reason, /ya es la nueva/);
  assert.strictEqual(backups(file).length, 1);
  // en Mac/Linux esa línea no es de la plataforma: no se toca
  const other = settingsWith({ command: prev, async: true });
  const posix = migrate(other, { home: HOME_POSIX, platform: 'darwin', nodeOk: true, nodeVersion: '22.1.0' });
  assert.strictEqual(posix.changed, false, posix.reason);
  assert.strictEqual(sessionStart(other)[1].command, prev);
});

const PWSH_BIN = String(process.env.PATH || '').split(path.delimiter).map((d) => path.join(d, process.platform === 'win32' ? 'pwsh.exe' : 'pwsh')).find((p) => { try { return fs.statSync(p).isFile(); } catch (_) { return false; } });
test('W-S3 · StartupLine_Windows_RunsTheSameThroughBash: ejecución de verdad, directa y por `bash -c`, con la copia fija de juguete', { skip: PWSH_BIN ? false : 'NO MEDIDO: no hay pwsh en el PATH (lo mide el pipeline de Windows)' }, () => {
  const { spawnSync } = require('child_process');
  const { newLine } = mod();
  const lab = (name, bootstrapExit) => {
    const home = path.join(BASE, name);
    const dir = path.join(home, '.claude', '.tycon-pipeline', 'harness');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'bootstrap.js'), `require('fs').appendFileSync(${JSON.stringify(path.join(home, 'ran.txt'))}, 'bootstrap\\n'); process.exit(${bootstrapExit});\n`);
    fs.writeFileSync(path.join(dir, 'bootstrap-fallback.ps1'), `Add-Content -Path '${path.join(home, 'ran.txt').replace(/'/g, "''")}' -Value 'fallback'\nexit 0\n`);
    return home;
  };
  const env = { PATH: process.env.PATH, HOME: path.join(BASE, 'pwsh-home'), XDG_CACHE_HOME: path.join(BASE, 'xdg-c'), XDG_DATA_HOME: path.join(BASE, 'xdg-d'), XDG_CONFIG_HOME: path.join(BASE, 'xdg-g'), POWERSHELL_TELEMETRY_OPTOUT: '1' };
  // en Windows, PowerShell encuentra `node` por PATHEXT: cmd la pone sola si falta, el bash de Git no. Una sesión la trae
  if (process.env.PATHEXT) env.PATHEXT = process.env.PATHEXT;
  fs.mkdirSync(env.HOME, { recursive: true });
  const ran = (home) => (fs.existsSync(path.join(home, 'ran.txt')) ? fs.readFileSync(path.join(home, 'ran.txt'), 'utf8').trim().split(/\r?\n/) : []);
  const launchers = {
    direct: (command) => spawnSync(command, { shell: true, encoding: 'utf8', env, timeout: 60000 }),
    'bash -c': (command) => spawnSync('bash', ['-c', command], { encoding: 'utf8', env, timeout: 60000 }),
  };
  for (const [how, launch] of Object.entries(launchers)) {
    // la copia fija sale 0: el respaldo no corre
    let home = lab(`ok-${how.replace(/\W/g, '')}`, 0);
    let r = launch(newLine(home, 'win32').command);
    assert.strictEqual(r.status, 0, `${how}: ${r.stderr}`);
    assert.deepStrictEqual(ran(home), ['bootstrap'], `${how}: con la copia fija sana corre sólo ella — ${r.stderr}`);
    // la copia fija sale 3: el respaldo corre, y la línea termina bien
    home = lab(`bad-${how.replace(/\W/g, '')}`, 3);
    r = launch(newLine(home, 'win32').command);
    assert.deepStrictEqual(ran(home), ['bootstrap', 'fallback'], `${how}: si la copia fija falla, corre el respaldo — ${r.stderr}`);
    assert.strictEqual(r.status, 0, `${how}: ${r.stderr}`);
    // el control del rojo: la forma anterior, por bash, NO llega a correr el respaldo (es lo que se midió en Windows)
    if (how === 'bash -c') {
      home = lab('prev-bash', 3);
      const prev = FIXTURE.superseded.windows.replace(/<HOME>/g, () => home);
      r = launch(prev);
      assert.deepStrictEqual(ran(home), ['bootstrap'], 'la forma anterior por bash no dispara el respaldo: si lo dispara, esta prueba no mide nada');
      assert.notStrictEqual(r.status, 0);
    }
  }
});

// ─── la línea vieja registrada con el PowerShell que trae Windows ───────────────────────────────
// El alta registra la línea con el PowerShell que haya: con sólo el 5.1 queda `powershell`, y el
// mecanismo tiene que reconocer también esas, no sólo las que empiezan con `pwsh`: si no, la máquina se queda con
// la línea vieja para siempre y `doctor` dice «nada en rojo».

test('W-S4 · StartupLine_OldWindowsLine_WithWindowsPowerShell_IsKnownAndMigrated', () => {
  const { classify, migrate, newLine } = mod();
  const canonical = FIXTURE.forms.find((f) => f.id === 'canonical-windows');
  assert.ok(canonical && /^pwsh /.test(canonical.command));
  const lines = [
    canonical.command.replace(/^pwsh /, 'powershell '),
    canonical.command.replace(/^pwsh /, 'powershell.exe '),
    // la del texto del alta, tal como queda en una máquina con sólo el 5.1
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Set-Location $env:USERPROFILE\\SourceCode\\tycon-claude-guides; git pull --quiet; Set-Location $env:USERPROFILE\\.claude\\agent-skills; git pull --quiet --autostash; & $env:USERPROFILE\\SourceCode\\tycon-claude-guides\\scripts\\install-tycon-hooks.ps1 } catch {}"',
  ];
  for (const command of lines) {
    assert.strictEqual(classify(command), 'canonical-windows', command.slice(0, 40));
    const file = settingsWith({ command, async: true });
    const r = migrate(file, { home: HOME_WIN, platform: 'win32', nodeOk: true, nodeVersion: '22.1.0' });
    assert.strictEqual(r.changed, true, r.reason);
    const hooks = sessionStart(file);
    assert.strictEqual(hooks[1].command, newLine(HOME_WIN, 'win32').command, 'queda la nueva, que se escribe con pwsh');
    assert.match(hooks[1].command, /^pwsh /);
    assert.deepStrictEqual(hooks[0], ALIEN_BEFORE);
    assert.deepStrictEqual(hooks[2], ALIEN_AFTER);
  }
  // otro programa que se llame parecido no es una línea del arnés
  assert.strictEqual(classify(canonical.command.replace(/^pwsh /, 'powershellx ')), null);
  assert.strictEqual(classify(canonical.command.replace(/^pwsh /, 'cmd /c ')), null);
});

test('W-S5 · Doctor_OldStartupLine_IsSaid: con la línea de arranque en una forma vieja, doctor lo dice (rojo para una persona, aviso en la comprobación de salud)', () => {
  const { spawnSync } = require('child_process');
  const HARNESS = path.join(__dirname, '..', 'setup', 'harness.js');
  const lab = (name, command) => {
    const home = path.join(BASE, name);
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command }] }] } }, null, 2));
    return { PATH: process.env.PATH, HOME: home, USERPROFILE: home };
  };
  const doctor = (env) => JSON.parse(spawnSync(process.execPath, [HARNESS, 'doctor', '--json'], { encoding: 'utf8', env, timeout: 60000 }).stdout);
  const canonical = FIXTURE.forms.find((f) => f.id === 'canonical-posix');
  // en Windows el aviso agrega que esa línea ni corre
  const enWindows = process.platform === 'win32' ? ' (en Windows esa línea no llega a correr)' : '';
  const said = (list) => list.some((x) => /la línea de arranque de .* está en una forma vieja \(1\): /.test(x) && x.includes(`: esta máquina no se actualiza sola${enWindows} — harness.js startup la pasa a la nueva`));
  // una forma vieja conocida
  let d = doctor(lab('doc-old', canonical.command));
  assert.ok(said(d.fail), JSON.stringify(d));
  // la misma, dentro de la comprobación de salud de una actualización: aviso, no rojo
  d = doctor(Object.assign(lab('doc-old-health', canonical.command), { TYCON_HARNESS_HEALTH: '1' }));
  assert.ok(said(d.warn) && !said(d.fail), JSON.stringify(d));
  // la nueva: nada que decir
  d = doctor(lab('doc-new', FIXTURE.new.posix));
  assert.ok(!said(d.fail) && !said(d.warn), JSON.stringify(d));
  // un hook ajeno en SessionStart no es una línea del arnés
  d = doctor(lab('doc-alien', 'node "/Users/Lab-user/bin/alien-first.js"'));
  assert.ok(!said(d.fail) && !said(d.warn), JSON.stringify(d));
});

// ─── la línea por la carpeta del estado en uso, antes del retiro de la de siempre ────────────────────────────────────────

/** Una casa de juguete con su settings.json; `mudada` crea la carpeta del estado de la casa propia (`.tycon/state`). */
function casa(name, command, { mudada = true } = {}) {
  const home = path.join(BASE, name);
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  if (mudada) fs.mkdirSync(path.join(home, '.tycon', 'state'), { recursive: true });
  const file = path.join(home, '.claude', 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ hooks: { SessionStart: [{ hooks: [ALIEN_BEFORE] }, { hooks: [{ type: 'command', command, async: true }] }] } }, null, 2) + '\n');
  return { home, file };
}

// T6 StartupLine_NamesStateInUse @story-8.24 @ac-6
// 🔴 Falla con: la línea que llama a la copia fija por `.claude/.tycon-pipeline/harness/` en una máquina mudada: si ese
//    enlace se retira, la copia fija y el respaldo quedan sin archivo y la máquina no se actualiza más, sin aviso.
test('T6 · StartupLine_NamesStateInUse: en una máquina mudada la línea pasa a la carpeta del estado en uso, una vez y con copia', () => {
  const vieja = FIXTURE.new.posix;
  const m = casa('b3-mudada', vieja);
  const nueva = 'node "$HOME/.tycon/state/harness/bootstrap.js" || bash "$HOME/.tycon/state/harness/bootstrap-fallback.sh"';
  assert.strictEqual(mod().newLine(m.home, 'darwin').command, nueva);
  let r = mod().migrate(m.file, { home: m.home, platform: 'darwin', nodeOk: true, backup: true });
  assert.ok(r.changed, r.reason);
  assert.strictEqual(r.before, vieja);
  assert.deepStrictEqual(sessionStart(m.file).map((h) => h.command), [ALIEN_BEFORE.command, nueva]);
  assert.strictEqual(backups(m.file).length, 1, 'con su copia');
  // una segunda corrida no cambia nada
  r = mod().migrate(m.file, { home: m.home, platform: 'darwin', nodeOk: true, backup: true });
  assert.ok(!r.changed, r.reason);
  // una máquina que no se mudó sigue con la de siempre
  const s = casa('b3-sin-mudar', vieja, { mudada: false });
  r = mod().migrate(s.file, { home: s.home, platform: 'darwin', nodeOk: true });
  assert.ok(!r.changed, r.reason);
  assert.strictEqual(mod().newLine(s.home, 'darwin').command, vieja);
  // Windows, mudada: la carpeta nueva y sin `$`
  const w = mod().newLine(m.home, 'win32').command;
  assert.ok(w.includes('/.tycon/state/harness/bootstrap.js') && !w.includes('$'), w);
  // las dos son la línea del arnés (no una forma desconocida)
  assert.ok(mod().isNew(vieja) && mod().isNew(nueva) && mod().isNew(w));
  // una variante de la vieja (`${HOME}`, la ruta entera, algo al final) también pasa: sólo cambia el tramo de la carpeta
  for (const [name, antes, despues] of [
    ['b3-llaves', vieja.split('$HOME').join('${HOME}'), nueva.split('$HOME').join('${HOME}')],
    ['b3-cola', `${vieja}; true`, `${nueva}; true`],
  ]) {
    const v = casa(name, antes);
    r = mod().migrate(v.file, { home: v.home, platform: 'darwin', nodeOk: true });
    assert.ok(r.changed, `${name}: ${r.reason}`);
    assert.strictEqual(sessionStart(v.file)[1].command, despues, name);
  }
  const abs = casa('b3-absoluta', 'x');
  const conRuta = vieja.split('$HOME').join(abs.home);
  fs.writeFileSync(abs.file, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: conRuta }] }] } }));
  r = mod().migrate(abs.file, { home: abs.home, platform: 'darwin', nodeOk: true });
  assert.strictEqual(sessionStart(abs.file)[0].command, nueva.split('$HOME').join(abs.home), r.reason);
  // una línea propia de la persona con una carpeta `state` no es la del arnés: las dos quedan
  const propia = 'node "$HOME/miapp/state/harness/bootstrap.js"';
  assert.ok(!mod().isNew(propia));
  const p = casa('b3-propia', nueva);
  fs.writeFileSync(p.file, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: propia }] }, { hooks: [{ type: 'command', command: nueva, async: true }] }] } }));
  r = mod().migrate(p.file, { home: p.home, platform: 'darwin', nodeOk: true });
  assert.deepStrictEqual(sessionStart(p.file).map((h) => h.command), [propia, nueva], r.reason);
  // doctor lo dice una vez, como aviso, en una máquina mudada con la línea vieja; con la nueva o sin mudar, nada
  const { spawnSync } = require('child_process');
  const HARNESS = path.join(__dirname, '..', 'setup', 'harness.js');
  const doctor = (home) => JSON.parse(spawnSync(process.execPath, [HARNESS, 'doctor', '--json'], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home }, timeout: 60000 }).stdout);
  const dice = (d) => [...d.fail, ...d.warn].filter((x) => /llama a la copia fija por la carpeta del estado de siempre, que se retira/.test(x)).length;
  assert.strictEqual(dice(doctor(casa('b3-doc-vieja', vieja).home)), 1);
  assert.strictEqual(dice(doctor(casa('b3-doc-nueva', nueva).home)), 0);
  assert.strictEqual(dice(doctor(casa('b3-doc-sin-mudar', vieja, { mudada: false }).home)), 0);
});

// T6c StartupLine_TyconHomeElsewhere_IsOwn @story-8.24 @ac-6
// 🔴 Falla con: con `TYCON_HOME` en una carpeta que no se llama `.tycon`, no reconocer la línea propia: cada `install`
//    suma otra igual y place.json la sube «sin medir».
test('T6c · StartupLine_TyconHomeElsewhere_IsOwn: con TYCON_HOME en otra carpeta, la línea nueva es la del arnés', () => {
  const { spawnSync } = require('child_process');
  for (const [name, adentro] of [['b3-th-fuera', false], ['b3-th-dentro', true]]) {
    const home = path.join(BASE, name);
    const th = adentro ? path.join(home, 'cosas', 'arnes') : path.join(BASE, `${name}-datos`, 'arnes');
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.mkdirSync(path.join(th, 'state'), { recursive: true });
    const file = path.join(home, '.claude', 'settings.json');
    // la línea de siempre de esta plataforma: la ruta entera de una casa de Windows sólo es válida en la línea de Windows
    const plataforma = process.platform === 'win32' ? 'win32' : 'darwin';
    const deSiempre = mod().lineFor(path.join(home, '.claude', '.tycon-pipeline'), home, plataforma).command;
    if (plataforma === 'darwin') assert.strictEqual(deSiempre, FIXTURE.new.posix);
    fs.writeFileSync(file, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: deSiempre, async: true }] }] } }));
    const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TYCON_HOME: th };
    const js = `const SL=require(${JSON.stringify(MODULE)});const os=require('os');const f=${JSON.stringify(file)};const platform=${JSON.stringify(plataforma)};
      const a=SL.migrate(f,{home:os.homedir(),platform,nodeOk:true,addIfMissing:true});
      const b=SL.migrate(f,{home:os.homedir(),platform,nodeOk:true,addIfMissing:true});
      const s=JSON.parse(require('fs').readFileSync(f,'utf8')).hooks.SessionStart.flatMap((e)=>e.hooks).map((h)=>h.command);
      console.log(JSON.stringify({a:a.changed,b:b.changed,s,nuevo:SL.isNew(s[0],os.homedir()),fact:require(${JSON.stringify(path.join(RAIZ, 'scripts', 'metrics', 'upload-runs.js'))}).startupLineFact(os.homedir(),platform)}));`;
    const r = spawnSync(process.execPath, ['-e', js], { encoding: 'utf8', env, timeout: 30000 });
    const o = JSON.parse(r.stdout.trim().split('\n').pop());
    assert.strictEqual(o.s.length, 1, `${name}: ${JSON.stringify(o.s)}`);
    assert.ok(o.s[0].includes('/arnes/state/harness/bootstrap.js'), `${name}: ${o.s[0]}`);
    assert.ok(o.a && !o.b && o.nuevo, `${name}: ${JSON.stringify(o)}`);
    assert.strictEqual(o.fact, 'nueva', name);
  }
  // una línea de Windows con barras invertidas también es la del arnés
  assert.ok(mod().isNew('pwsh -C "node \'C:\\Users\\X\\.claude\\.tycon-pipeline\\harness\\bootstrap.js\'"'));
});

// T8 PlaceJson_StartupLine @story-8.24 @ac-8
// 🔴 Falla con: un place.json que no dice qué línea tiene la máquina: el retiro no puede saber si la deja sin actualizarse.
test('T8 · PlaceJson_StartupLine: lo que sube place.json de la línea de arranque', () => {
  const { startupLineFact } = require(path.join(RAIZ, 'scripts', 'metrics', 'upload-runs.js'));
  const nueva = 'node "$HOME/.tycon/state/harness/bootstrap.js" || bash "$HOME/.tycon/state/harness/bootstrap-fallback.sh"';
  assert.strictEqual(startupLineFact(casa('pj-vieja', FIXTURE.new.posix).home, 'darwin'), 'vieja');
  assert.strictEqual(startupLineFact(casa('pj-nueva', nueva).home, 'darwin'), 'nueva');
  assert.strictEqual(startupLineFact(casa('pj-sin-mudar', FIXTURE.new.posix, { mudada: false }).home, 'darwin'), 'nueva', 'sin mudar, la de siempre es la que corresponde');
  assert.strictEqual(startupLineFact(casa('pj-forma-vieja', KNOWN[0].command).home, 'darwin'), 'vieja');
  assert.strictEqual(startupLineFact(casa('pj-ajena', ALIEN_BEFORE.command).home, 'darwin'), 'sin-medir');
  assert.strictEqual(startupLineFact(path.join(BASE, 'pj-no-existe'), 'darwin'), 'sin-medir');
});

// ─── las copias .bak cuando el mecanismo no pudo tomar la suya ────────────────────────────────────────────────────────

/** Ocupa el nombre `.bak.<sello>` de este segundo y de los dos siguientes, con un contenido que no se puede pisar. */
function occupyStamps(file) {
  const p = (x) => String(x).padStart(2, '0');
  const taken = [];
  for (let s = 0; s < 3; s++) {
    // stable-data: the module stamps its .bak with the real clock; three seconds in a row are occupied, so the result does not depend on the hour
    const d = new Date(Date.now() + s * 1000);
    const name = `${file}.bak.${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
    fs.writeFileSync(name, 'copia anterior\n');
    taken.push(name);
  }
  return taken;
}

test('BAK-1 · StartupLine_BakNameTaken_KeepsBothCopies: con el nombre de la copia ya ocupado en ese segundo, la línea de arranque no lo pisa', () => {
  const form = KNOWN.find((f) => f.platform === 'posix');
  const file = settingsWith(form);
  const before = fs.readFileSync(file, 'utf8');
  const taken = occupyStamps(file);
  const r = mod().migrate(file, { home: homeOf(form), platform: platformOf(form), nodeOk: true, nodeVersion: '20.19.6' });
  assert.ok(r.changed, JSON.stringify(r));
  for (const t of taken) assert.strictEqual(fs.readFileSync(t, 'utf8'), 'copia anterior\n', `pisó ${t}`);
  assert.ok(r.backup && !taken.includes(r.backup), `la copia nueva tiene que tener su propio nombre: ${r.backup}`);
  assert.strictEqual(fs.readFileSync(r.backup, 'utf8'), before);
});

test('BAK-2 · SharedPieces_BakNameTaken_KeepsBothCopies: las piezas compartidas tampoco pisan una copia del mismo segundo', () => {
  const SH = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'shared.js'));
  const home = path.join(BASE, `bak2-${++n}`);
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const file = path.join(home, '.claude', 'settings.json');
  fs.writeFileSync(file, '{\n  "mio": true\n}\n');
  const taken = occupyStamps(file);
  const r = SH.applyShared({ home, env: { HOME: home, TYCON_NO_COMMANDS_SYNC: '1' }, tree: RAIZ, backup: true, platform: 'darwin' });
  assert.ok(r.ok && r.changed.length, JSON.stringify(r));
  for (const t of taken) assert.strictEqual(fs.readFileSync(t, 'utf8'), 'copia anterior\n', `pisó ${t}`);
  const mine = backups(file).map((x) => path.join(home, '.claude', x)).filter((x) => !taken.includes(x));
  assert.strictEqual(mine.length, 1, `una copia nueva con su propio nombre: ${backups(file)}`);
  assert.strictEqual(fs.readFileSync(mine[0], 'utf8'), '{\n  "mio": true\n}\n');
});

test('BAK-3 · Import_WithoutSnapshot_CopiesClaudeMdFirst: sin la copia del mecanismo, el @import copia CLAUDE.md antes de escribirlo', () => {
  const H = require(path.join(RAIZ, 'scripts', 'setup', 'harness.js'));
  const home = path.join(BASE, `bak3-${++n}`);
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const md = path.join(home, '.claude', 'CLAUDE.md');
  fs.writeFileSync(md, '# lo mío\n');
  const taken = occupyStamps(md);
  assert.strictEqual(H.ensureImport({ home, env: { HOME: home } }, { backup: true }), true);
  const copies = fs.readdirSync(path.dirname(md)).filter((x) => x.startsWith('CLAUDE.md.bak.')).map((x) => path.join(home, '.claude', x)).filter((x) => !taken.includes(x));
  assert.strictEqual(copies.length, 1, 'una copia de CLAUDE.md, con su propio nombre');
  assert.strictEqual(fs.readFileSync(copies[0], 'utf8'), '# lo mío\n');
  for (const t of taken) assert.strictEqual(fs.readFileSync(t, 'utf8'), 'copia anterior\n');
  // with the mechanism's copy taken, no loose .bak
  const home2 = path.join(BASE, `bak3b-${++n}`);
  fs.mkdirSync(path.join(home2, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(home2, '.claude', 'CLAUDE.md'), '# lo mío\n');
  H.ensureImport({ home: home2, env: { HOME: home2 } }, { backup: false });
  assert.deepStrictEqual(fs.readdirSync(path.join(home2, '.claude')).filter((x) => x.includes('.bak')), []);
});

// ─── la copia fija tras una vuelta atrás ──────────────────────────────────────────────────────────────────────────────

test('ROLLBACK-1 · FixedCopyFailsAfterRollback_NoticeSaysSo: si la copia fija no se repone tras volver atrás, el aviso no dice «volvió sola»', () => {
  const H = require(path.join(RAIZ, 'scripts', 'setup', 'harness.js'));
  const S = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'state.js'));
  const home = path.join(BASE, `rb1-${++n}`);
  const { bootstrapDir } = S.paths(home);
  // the fixed copy's folder is a plain file: the copy cannot be written
  fs.mkdirSync(path.dirname(bootstrapDir), { recursive: true });
  fs.writeFileSync(bootstrapDir, 'no soy una carpeta\n');
  const why = H.restoreFixedCopy({ home, env: { HOME: home } }, RAIZ, {});
  assert.ok(typeof why === 'string' && why.length, `tiene que devolver el motivo: ${why}`);
  const text = H.rollbackOutcome({ ok: true }, '2026.10.07.2', why);
  assert.doesNotMatch(text, /volvió sola/);
  assert.match(text, /volvió a 2026\.10\.07\.2, pero NO pude reponer la copia fija de arranque/);
  assert.match(text, /harness\.js install/);
  // the other two outcomes keep their words
  assert.strictEqual(H.rollbackOutcome({ ok: true }, '2026.10.07.2', null), 'volvió sola a 2026.10.07.2');
  assert.match(H.rollbackOutcome({ ok: false, lines: ['sin copia'] }, '2026.10.07.2', null), /^NO pudo volver sola \(sin copia\): harness\.js rollback$/);
  // with a writable folder the copy goes through
  const ok = path.join(BASE, `rb1b-${++n}`);
  assert.strictEqual(H.restoreFixedCopy({ home: ok, env: { HOME: ok } }, RAIZ, {}), null);
});

// ─── T-710: la máquina que pasó a ~/.tycon/state sin mudarse ─────────────────────────────────────────────────────────
// Un sello escrito en ~/.tycon/state (el interruptor de BMAD 7, VM harness-win11, labadmin, 8/12) creó esa carpeta en una
// máquina que vivía en el lugar de siempre. Desde ahí el arnés cree que vive en la casa propia: el estado se escribe en la
// nueva y la copia fija queda en la vieja. La actualización siguiente buscaba la copia en la nueva, la salud fallaba y
// volvía atrás; y el arranque reescribía la línea hacia la nueva, donde no hay copia, y desde ahí no arrancaba más.

/** Una casa partida: la copia fija entera en el lugar de siempre (escrita con la máquina viviendo ahí) y, después,
 *  ~/.tycon/state creada por un sello. Con `line`, su settings.json con esa línea de arranque. */
function casaPartida(name, { line = null } = {}) {
  const H = require(path.join(RAIZ, 'scripts', 'setup', 'harness.js'));
  const TH = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const home = path.join(BASE, `${name}-${++n}`);
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const ctx = { home, env: { HOME: home } };
  const state = { bootstrap: null, tree: RAIZ };
  H.copyBootstrap(ctx, RAIZ, state, { version: '2026.12.08.36' });
  fs.mkdirSync(TH.ownStateDir(home), { recursive: true });
  if (line) fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: line, async: true }] }] } }, null, 2) + '\n');
  return { H, TH, home, ctx, state, legacy: path.join(TH.legacyStateDir(home), 'harness'), own: path.join(TH.ownStateDir(home), 'harness') };
}

test('T710-2 · SplitMachine_Doctor_FixedCopyInTheOldPlace_IsNotMissing: la salud no da por faltante la copia fija que está en el lugar de siempre', () => {
  const c = casaPartida('t710-doctor');
  assert.ok(fs.existsSync(path.join(c.legacy, 'bootstrap.js')) && !fs.existsSync(path.join(c.own, 'bootstrap.js')), 'la casa está partida');
  const bs = c.H.bootstrapStatus(c.ctx, RAIZ, c.state);
  assert.deepStrictEqual(bs.missing, [], `no falta nada: ${bs.missing.slice(0, 3).join(', ')}`);
  assert.strictEqual(bs.split, true, 'dice que la copia está en el lugar de siempre');
  assert.strictEqual(bs.dir, c.legacy);
  // sin la copia en ningún lado, falta (como siempre)
  fs.rmSync(c.legacy, { recursive: true, force: true });
  assert.ok(c.H.bootstrapStatus(c.ctx, RAIZ, c.state).missing.includes('bootstrap.js'));
});

test('T710-3 · SplitMachine_Startup_CopiesFixedCopyToStateInUse: el arranque pone la copia fija en la carpeta del estado en uso, una vez', () => {
  const c = casaPartida('t710-heal');
  const logs = [];
  assert.strictEqual(c.H.healSplitFixedCopy(c.ctx, c.state, (l) => logs.push(l)), true);
  assert.ok(fs.existsSync(path.join(c.own, 'bootstrap.js')), 'la copia está en la carpeta en uso');
  assert.ok(fs.existsSync(path.join(c.legacy, 'bootstrap.js')), 'la de siempre no se toca');
  const bs = c.H.bootstrapStatus(c.ctx, RAIZ, c.state);
  assert.deepStrictEqual([bs.missing, bs.vsState, bs.split], [[], [], false]);
  assert.strictEqual(c.state.bootstrap.version, '2026.12.08.36', 'el número de la versión instalada se conserva');
  assert.match(logs.join('\n'), /copia fija/);
  assert.strictEqual(c.H.healSplitFixedCopy(c.ctx, c.state, () => {}), false, 'la segunda vez no hace nada');
  // una máquina que vive en el lugar de siempre no se toca: ni copia ni carpeta nueva
  const v = path.join(BASE, `t710-vieja-${++n}`);
  const vctx = { home: v, env: { HOME: v } };
  c.H.copyBootstrap(vctx, RAIZ, { bootstrap: null, tree: RAIZ });
  assert.strictEqual(c.H.healSplitFixedCopy(vctx, { bootstrap: null, tree: RAIZ }, () => {}), false);
  assert.ok(!fs.existsSync(c.TH.ownStateDir(v)));
});

test('T710-4 · SplitMachine_StartupLine_NotMovedToAFolderWithoutTheFixedCopy: la línea no pasa a la carpeta nueva hasta que la copia esté ahí', () => {
  const vieja = FIXTURE.new.posix;
  const c = casaPartida('t710-linea', { line: vieja });
  const file = path.join(c.home, '.claude', 'settings.json');
  let r = mod().migrate(file, { home: c.home, platform: 'darwin', nodeOk: true, backup: false });
  assert.ok(!r.changed, `no tiene que moverla todavía: ${r.reason}`);
  assert.strictEqual(sessionStart(file)[0].command, vieja);
  c.H.healSplitFixedCopy(c.ctx, c.state, () => {});
  r = mod().migrate(file, { home: c.home, platform: 'darwin', nodeOk: true, backup: false });
  assert.ok(r.changed, r.reason);
  assert.match(sessionStart(file)[0].command, /\.tycon\/state\/harness\/bootstrap\.js/);
});

test('T710-5 · SplitMachine_ReleaseStartup_HealsBeforeMovingTheLine: el arranque de la versión bajada (el de las máquinas afectadas) repara antes de mover la línea', () => {
  // las máquinas partidas son todas de versión bajada (el interruptor de BMAD vive en release.js), y su arranque es
  // release.startup, no el paso 0a de cmdStartup: ahí también tiene que correr, y antes de mover la línea
  const rel = fs.readFileSync(path.join(RAIZ, 'scripts', 'setup', 'harness', 'release.js'), 'utf8');
  const cuerpo = rel.slice(rel.indexOf('function startup(ctx, state, H,'));
  const cura = cuerpo.indexOf('H.healSplitFixedCopy(ctx, state');
  const mueve = cuerpo.indexOf("require('./startup-line.js').migrate(");
  assert.ok(cura > 0 && mueve > 0 && cura < mueve, 'release.startup llama a healSplitFixedCopy antes de mover la línea');
  const har = fs.readFileSync(path.join(RAIZ, 'scripts', 'setup', 'harness.js'), 'utf8');
  const ayudas = har.slice(har.indexOf('function releaseHelpers(ctx)'), har.indexOf('function migrateHelpers(ctx)'));
  assert.match(ayudas, /\bhealSplitFixedCopy\b/, 'releaseHelpers se la pasa');
  const clon = har.slice(har.indexOf('function cmdStartup(ctx)'));
  assert.ok(clon.indexOf('healSplitFixedCopy(ctx, state') < clon.indexOf("SL.migrate(settingsPath(ctx)"), 'y en el arranque de un clon, también antes');
});

test('T710-6 · SplitMachine_LineAlreadyMoved_DoctorSaysWhatIsMissingAndWhere: con la línea ya movida, doctor dice qué archivo falta y de dónde copiarlo', () => {
  for (const [nombre, linea, plataforma] of [['posix', FIXTURE.new.posix, 'darwin'], ['windows', null, 'win32']]) {
    const c = casaPartida(`t710-movida-${nombre}`);
    const nueva = linea ? mod().newLine(c.home, plataforma).command : mod().newLine(c.home, plataforma).command.split('<HOME>').join(c.home.split(path.sep).join('/'));
    fs.writeFileSync(path.join(c.home, '.claude', 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: nueva, async: true }] }] } }));
    const falta = c.H.startupLineMissingCopy(c.ctx);
    assert.strictEqual(falta, path.join(c.own, 'bootstrap.js'), `${nombre}: ${nueva}`);
    const aviso = c.H.splitNotice(c.ctx, c.legacy);
    assert.match(aviso, /el arranque del arnés no corre/);
    assert.ok(aviso.includes(c.legacy) && aviso.includes(c.own), aviso);
    // con la copia en su lugar, nada falta
    c.H.healSplitFixedCopy(c.ctx, c.state, () => {});
    assert.strictEqual(c.H.startupLineMissingCopy(c.ctx), null);
  }
});

test('T710-7 · SplitMachine_PendingHealth_DoesNotCopyAnUncheckedTree: con una salud pendiente no se copia el programa de un árbol sin salud', () => {
  const c = casaPartida('t710-pendiente');
  assert.strictEqual(c.H.healSplitFixedCopy(c.ctx, Object.assign(c.state, { failed: { pending: 'health' } }), () => {}), false);
  assert.ok(!fs.existsSync(path.join(c.own, 'bootstrap.js')));
});

test('T710-8 · SplitMachine_CutCopy_StillSplitAndRetried: una copia cortada a mitad (bootstrap.js sin el programa) sigue partida y se reintenta', () => {
  const c = casaPartida('t710-cortada');
  fs.mkdirSync(c.own, { recursive: true });
  fs.copyFileSync(path.join(c.legacy, 'bootstrap.js'), path.join(c.own, 'bootstrap.js'));
  const bs = c.H.bootstrapStatus(c.ctx, RAIZ, c.state);
  assert.deepStrictEqual([bs.split, bs.missing], [true, []], 'la salud sigue mirando la copia entera de siempre');
  // la línea tampoco se mueve hacia la copia a medias
  const file = path.join(c.home, '.claude', 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: FIXTURE.new.posix, async: true }] }] } }));
  assert.ok(!mod().migrate(file, { home: c.home, platform: 'darwin', nodeOk: true, backup: false }).changed);
  assert.strictEqual(c.H.healSplitFixedCopy(c.ctx, c.state, () => {}), true, 'el arranque la completa');
  assert.ok(fs.existsSync(path.join(c.own, 'program', 'harness.js')));
});

// ─── T-2371: la actualización cortada entre refrescar la copia fija y grabar el estado ─────────────────────────────────
// Con la salud en verde, copyBootstrap pone la copia de la versión nueva y borra los módulos que ésta ya no trae; recién
// después se graba el estado con la lista nueva. Cortada en ese hueco, el estado del disco dice «salud pendiente» con la
// lista vieja: el arranque siguiente corre la salud, el doctor de la versión nueva daba «copia fija incompleta» por el
// módulo retirado, y la máquina volvía sola a la versión anterior (y quedaba ahí: la siguiente fallaba por lo mismo).

/** La copia fija entera de este árbol y el estado como queda en el corte: salud pendiente y, en la lista, un módulo que
 *  el árbol ya no trae y que la copia ya no tiene. */
function cutAfterRefresh(name, { pending = true } = {}) {
  const H = require(path.join(RAIZ, 'scripts', 'setup', 'harness.js'));
  const home = path.join(BASE, `${name}-${++n}`);
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const ctx = { home, env: { HOME: home } };
  const state = { bootstrap: null, tree: RAIZ };
  H.copyBootstrap(ctx, RAIZ, state, { version: '2026.12.28.1' });
  state.bootstrap.sha256['program/harness/lab-retired.js'] = 'a'.repeat(64);
  if (pending) state.failed = { commit: '2026.12.28.1', reason: 'interrupted', pending: 'health' };
  return { H, ctx, state };
}

test('T2371-1 · CutAfterRefresh_PendingHealth_RetiredModuleIsNotMissing: con la salud pendiente, el módulo que la versión nueva ya no trae no cuenta como faltante', () => {
  const c = cutAfterRefresh('t2371-retirado');
  const bs = c.H.bootstrapStatus(c.ctx, RAIZ, c.state);
  assert.deepStrictEqual(bs.missing, [], `no falta nada que la versión nueva traiga: ${bs.missing.join(', ')}`);
  assert.deepStrictEqual(bs.retired, ['program/harness/lab-retired.js'], 'lo dice aparte, como retirado');
});

test('T2371-2 · CutAfterRefresh_PendingHealth_FileTheTreeHasStillMissing: con la salud pendiente, un archivo que la versión nueva sí trae y falta sigue faltando', () => {
  const c = cutAfterRefresh('t2371-incompleta');
  const dir = c.H.bootstrapStatus(c.ctx, RAIZ, c.state).dir;
  fs.rmSync(path.join(dir, 'program', 'harness', 'report.js'));
  fs.rmSync(path.join(dir, 'bootstrap.js'));
  const bs = c.H.bootstrapStatus(c.ctx, RAIZ, c.state);
  assert.deepStrictEqual(bs.missing.sort(), ['bootstrap.js', 'program/harness/report.js'], `la copia de verdad incompleta sigue en rojo: ${bs.missing.join(', ')}`);
  assert.deepStrictEqual(bs.retired, ['program/harness/lab-retired.js']);
});

test('T2371-4 · CutAfterRefresh_PendingHealth_StartupFileNeverRetired: un archivo de arranque que falta sigue faltando aunque la versión juzgada no lo traiga', () => {
  const c = cutAfterRefresh('t2371-arranque');
  // un árbol de juguete sin el respaldo de PowerShell: el archivo no está ni en el árbol ni en la copia
  const tree = path.join(BASE, `t2371-arbol-${++n}`);
  fs.mkdirSync(path.join(tree, 'scripts', 'setup'), { recursive: true });
  fs.cpSync(path.join(RAIZ, 'scripts', 'setup', 'harness'), path.join(tree, 'scripts', 'setup', 'harness'), { recursive: true });
  fs.copyFileSync(path.join(RAIZ, 'scripts', 'setup', 'harness.js'), path.join(tree, 'scripts', 'setup', 'harness.js'));
  fs.rmSync(path.join(tree, 'scripts', 'setup', 'harness', 'bootstrap-fallback.ps1'));
  fs.rmSync(path.join(c.H.bootstrapStatus(c.ctx, tree, c.state).dir, 'bootstrap-fallback.ps1'));
  const bs = c.H.bootstrapStatus(c.ctx, tree, c.state);
  assert.ok(bs.missing.includes('bootstrap-fallback.ps1'), `los de arranque nunca se dan por retirados: ${JSON.stringify(bs)}`);
  assert.ok(!bs.retired.includes('bootstrap-fallback.ps1'));
});

test('T2371-3 · RetiredModule_WithoutPendingHealth_StillMissing: sin una salud pendiente, lo registrado que falta sigue faltando (como siempre)', () => {
  const c = cutAfterRefresh('t2371-sin-pendiente', { pending: false });
  const bs = c.H.bootstrapStatus(c.ctx, RAIZ, c.state);
  assert.deepStrictEqual(bs.missing, ['program/harness/lab-retired.js']);
  assert.deepStrictEqual(bs.retired, []);
});
