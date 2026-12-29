'use strict';
/**
 * apply-hooks.test.js — la lista única de hooks y el aplicador que la lee (T33 a T37;
 * y lo que el aplicador hace en Windows).
 * stable-data: no crea commits ni lee el reloj; «commit» sale de `cat-file -e <ref>^{commit}` (sólo mira si el
 *   commit fijo de la versión anterior está en el clon).
 *
 * POR QUÉ. Dos instaladores con su propia lista de hooks (`HOOKS_CANONICAL` y `OPTIN_HOOKS` en el `.sh`, `$HooksCanonical` en
 * el `.ps1`) y su propio código para escribir `settings.json` (un bloque de Python en el `.sh`, uno de PowerShell en el
 * `.ps1`) se desfasan: un agente Windows llegó a registrar 29 de los 42 controles del `.sh`.
 * Por eso hay UNA lista (`scripts/setup/hooks-list.json`) y UN aplicador (`scripts/setup/apply-hooks.js`).
 *
 * QUÉ MIDE. Sobre carpetas de juguete (nunca la carpeta de usuario real): la forma de la lista real (T33); que cada
 * hook entra según su `when`, con el intérprete de su extensión, en su lugar, y que lo reemplazado, lo viejo y lo
 * apagado se saca sin tocar lo ajeno (T34); que una segunda corrida no reescribe, que escribe atómico con copia y que
 * `--check` no escribe (T35); que un guion que falta se nombra (T36); que una lista o un `settings.json` rotos no
 * escriben nada (T37); y, en Windows, la ruta del bash de Git, `\r\n` y las rutas que un shell leería mal.
 *
 * Correr:   node --test scripts/tests/apply-hooks.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const EN_WINDOWS = process.platform === 'win32';
const { fakeHomeEnv } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));
const APPLY = path.join(ROOT, 'scripts', 'setup', 'apply-hooks.js');
const LIST = path.join(ROOT, 'scripts', 'setup', 'hooks-list.json');
const EFFECTS = path.join(ROOT, 'scripts', 'setup', 'install-effects.json');
const mod = require(APPLY);
// la misma ruta en cualquier forma: en Windows el comando trae `C:\…` o `C:/…`
const { hasPath } = require('./lib/path-forms.js');

const sha = (p) => (fs.existsSync(p) ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : 'ausente');
function hashTree(dir) {
  const out = [];
  (function walk(d) {
    for (const n of fs.readdirSync(d).sort()) {
      const p = path.join(d, n);
      const st = fs.lstatSync(p);
      if (st.isDirectory()) walk(p); else out.push(`${path.relative(dir, p)}:${sha(p)}`);
    }
  })(dir);
  return out.join('\n');
}
/** Lo que cambió entre dos fotos de hashTree: «+ ruta» que apareció, «- ruta» que ya no está, «~ ruta» con otro contenido. */
function treeChanges(before, after) {
  const files = (photo) => new Map(photo.split('\n').filter(Boolean).map((l) => [l.slice(0, l.lastIndexOf(':')), l.slice(l.lastIndexOf(':') + 1)]));
  const [a, b] = [files(before), files(after)];
  return [...new Set([...a.keys(), ...b.keys()])].sort()
    .flatMap((p) => (!a.has(p) ? [`+ ${p}`] : !b.has(p) ? [`- ${p}`] : a.get(p) !== b.get(p) ? [`~ ${p}`] : []));
}
/** Dos fotos iguales; si no, la falla nombra cada archivo que cambió. */
function assertSameTree(before, after, label) {
  const changes = treeChanges(before, after);
  assert.deepStrictEqual(changes, [], `${label}: cambió ${changes.join(' · ')}`);
}

/** Una máquina de juguete: el repo de guías con sus hooks, las skills, una HOME y una lista propia. */
function lab(t, { list, files, settings } = {}) {
  // la forma larga de la carpeta temporal: en Windows `os.tmpdir()` puede traer el nombre corto (`VSSADM~1`), y con
  // un `~` el Node del arnés nunca entraría en su forma propia
  const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'apply-hooks-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const hooksDir = path.join(base, 'tcg', 'scripts', 'hooks');
  const skills = path.join(base, 'tcg', 'skills');
  const home = path.join(base, 'home');
  fs.mkdirSync(hooksDir, { recursive: true });
  fs.mkdirSync(skills, { recursive: true });
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  for (const f of files || []) {
    const abs = f.startsWith('@tcg:') ? path.join(hooksDir, f.slice(5)) : path.join(skills, f);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, '// hook de juguete\n');
  }
  const listPath = path.join(base, 'hooks-list.json');
  if (list !== undefined) fs.writeFileSync(listPath, typeof list === 'string' ? list : JSON.stringify(list, null, 2));
  const settingsPath = path.join(home, '.claude', 'settings.json');
  if (settings !== undefined) fs.writeFileSync(settingsPath, typeof settings === 'string' ? settings : JSON.stringify(settings, null, 2) + '\n');
  const abs = (spec) => (spec.startsWith('@tcg:') ? path.join(hooksDir, spec.slice(5)) : path.join(skills, spec));
  return { base, hooksDir, skills, home, listPath, settingsPath, abs };
}

/** Corre el aplicador como lo corren los instaladores. */
function runRaw(L, args = [], env = {}) {
  const reportOut = path.join(L.base, 'report.txt');
  const jsonOut = path.join(L.base, 'report.json');
  const r = spawnSync(process.execPath, [APPLY, '--settings', L.settingsPath, '--hooks-dir', L.hooksDir, '--skills', L.skills,
    '--list', L.listPath, '--effects', EFFECTS, '--report-out', reportOut, '--json-out', jsonOut, ...args], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: L.home, USERPROFILE: L.home, TYCON_PROFILE: '0', TYCON_NO_NIGHTLY_EXAM: '1', ...env },
  });
  const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '');
  let json = null;
  try { json = JSON.parse(read(jsonOut)); } catch (_) { json = null; }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, report: read(reportOut), json };
}
const run = runRaw;
const settingsOf = (L) => JSON.parse(fs.readFileSync(L.settingsPath, 'utf8'));
const commandsOf = (s, ev) => (s.hooks[ev] || []).flatMap((e) => (e.hooks || []).map((h) => h.command));

const H = (event, matcher, spec, extra = {}) => ({ event, matcher, spec, label: `etiqueta de ${spec}`, when: 'always', platforms: { windows: true }, steps: ['all'], effect: 'records', ...extra });
const LIST_OF = (hooks, extra = {}) => ({ __doc: 'lista de juguete', hooks, superseded: ['tycon-pipeline/scripts/on-edit.js'], legacy_fragments: ['.claude/hooks/engram-pre-commit.sh'], ...extra });

// ── T33 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T33 HooksList_Schema_EveryRecordOnce_NoListLeftInAppliers', () => {
  const list = JSON.parse(fs.readFileSync(LIST, 'utf8'));
  assert.deepStrictEqual(mod.validateList(list), [], 'la lista real pasa su validación');
  assert.ok(list.hooks.length >= 40, `la lista trae ${list.hooks.length} registros`);
  const keys = list.hooks.map((h) => `${h.event}|${mod.normMatcher(h.matcher)}|${h.spec}`);
  assert.strictEqual(new Set(keys).size, keys.length, 'ningún registro repetido');
  for (const h of list.hooks) {
    assert.ok(['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'StopFailure', 'Stop', 'SessionStart', 'Notification', 'SessionEnd', 'PermissionRequest', 'SubagentStop'].includes(h.event), `${h.spec}: evento ${h.event}`);
    assert.match(h.when, /^(always|integration:[a-z]+|optin:TYCON_[A-Z_]+)$/, `${h.spec}: when ${h.when}`);
    assert.strictEqual(typeof h.platforms.windows, 'boolean', `${h.spec}: platforms.windows`);
    assert.ok(h.label && typeof h.label === 'string', `${h.spec}: label`);
    // los pasos y el efecto los muestra «Cómo trabaja»: el aplicador los acepta ausentes, la lista real los trae siempre
    assert.ok(Array.isArray(h.steps) && h.steps.length, `${h.spec}: steps`);
    assert.ok(typeof h.effect === 'string', `${h.spec}: effect`);
  }
  // ninguno de los dos instaladores lleva una lista propia
  for (const rel of ['scripts/install-tycon-hooks.sh', 'scripts/install-tycon-hooks.ps1']) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const marker of ['HOOKS_CANONICAL=(', 'OPTIN_HOOKS', '$HooksCanonical']) {
      assert.ok(!text.includes(marker), `${rel} todavía nombra ${marker}`);
    }
  }
  // un campo fuera del vocabulario da rojo nombrando el registro
  const bad = JSON.parse(JSON.stringify(list));
  bad.hooks[0].when = 'a veces';
  assert.ok(mod.validateList(bad).some((p) => p.includes(bad.hooks[0].spec) && p.includes('when')));
  // los pasos y el efecto de cada control (los muestra «Cómo trabaja» del sitio): fuera del vocabulario, rojo
  for (const [campo, valor] of [['steps', []], ['steps', ['paso cinco']], ['effect', 'grita']]) {
    const mal = JSON.parse(JSON.stringify(list));
    mal.hooks[1][campo] = valor;
    assert.ok(mod.validateList(mal).some((p) => p.includes(mal.hooks[1].spec) && p.includes(campo)), `${campo} = ${JSON.stringify(valor)}`);
  }
  // ausentes, la lista se aplica igual (una lista armada a mano o de otra versión no se rechaza por datos de pantalla)
  const sinDatos = JSON.parse(JSON.stringify(list));
  delete sinDatos.hooks[1].steps; delete sinDatos.hooks[1].effect;
  assert.deepStrictEqual(mod.validateList(sinDatos), [], 'sin steps ni effect, la lista pasa');
});

// ── T34 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T34 ApplyHooks_ByWhen_InterpreterByExtension_RemovesReplacedOldAndOptinOff_CanonicalPlace @story-8.115 @ac-5', (t) => {
  const list = LIST_OF([
    H('PreToolUse', 'Bash|PowerShell', 'tycon-pipeline/scripts/a.js'),
    H('PreToolUse', 'Bash|PowerShell', '@tcg:b.sh'),
    H('PreToolUse', 'Bash|PowerShell', '@tcg:c.py'),
    H('SessionStart', '', '@tcg:integ.js', { when: 'integration:nightly' }),
    H('SessionStart', '', '@tcg:off-de-fabrica.js', { when: 'optin:TYCON_SESSION_GUARD', default: 'off' }),
    H('PreToolUse', 'Bash|PowerShell', '@tcg:freno.sh', { when: 'optin:TYCON_SAFETY_GUARD', default: 'on', brake: true }),
    H('PostToolUse', '', 'clocki/scripts/touch.js', { when: 'integration:clockify', async: true }),
  ]);
  const files = ['tycon-pipeline/scripts/a.js', '@tcg:b.sh', '@tcg:c.py', '@tcg:integ.js', '@tcg:off-de-fabrica.js', '@tcg:freno.sh',
    'clocki/scripts/touch.js', 'tycon-pipeline/scripts/on-edit.js'];
  const L = lab(t, { list, files });
  const alien = { type: 'command', command: 'node "/otra/carpeta/mio.js"' };
  fs.writeFileSync(L.settingsPath, JSON.stringify({
    hooks: {
      PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [alien, { type: 'command', command: `bash "${L.abs('@tcg:freno.sh')}"` }] }],
      PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: `node "${L.abs('tycon-pipeline/scripts/on-edit.js')}"` }] }],
      UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'bash "/x/.claude/hooks/engram-pre-commit.sh"' }] }],
    },
    otra: { cosa: 1 },
  }, null, 2) + '\n');
  const r = run(L, [], { TYCON_NIGHTLY: '1', TYCON_CLOCKIFY: '0', TYCON_SAFETY_GUARD: '0' });
  assert.strictEqual(r.status, 0, r.stderr);
  const s = settingsOf(L);
  const pre = commandsOf(s, 'PreToolUse');
  assert.strictEqual(pre[0], alien.command, 'lo ajeno queda primero, intacto');
  // sin el Node del arnés en el laboratorio, el .js va por el piso de Node
  // en Windows el aplicador escribe las rutas con barras normales
  const ab = (spec) => conBarras(L.abs(spec));
  assert.ok(pre.includes(`node "${conBarras(path.join(ROOT, 'scripts', 'lib', 'node-floor.js'))}" "${ab('tycon-pipeline/scripts/a.js')}"`), '.js con node, por el piso');
  assert.ok(pre.includes(`bash "${ab('@tcg:b.sh')}"`), '.sh con bash');
  assert.ok(pre.includes(`python3 "${ab('@tcg:c.py')}"`), '.py con python3');
  assert.ok(!pre.some((c) => c.includes('freno.sh')), 'el opt-in apagado por su variable se saca');
  assert.ok(commandsOf(s, 'SessionStart').some((c) => c.includes('integ.js')), 'integración prendida: entra');
  assert.ok(!commandsOf(s, 'SessionStart').some((c) => c.includes('off-de-fabrica.js')), 'opt-in apagado de fábrica: no entra');
  assert.ok(!commandsOf(s, 'PostToolUse').some((c) => c.includes('touch.js')), 'integración apagada: no entra');
  assert.ok(!commandsOf(s, 'PostToolUse').some((c) => c.includes('on-edit.js')), 'el reemplazado se saca');
  assert.ok(!s.hooks.UserPromptSubmit, 'la forma vieja se saca (y su evento vacío se va)');
  assert.deepStrictEqual(s.otra, { cosa: 1 }, 'lo que no es de hooks no se toca');
  // el orden de la lista: a.js, b.sh, c.py en ese orden después de lo ajeno
  const ours = pre.filter((c) => c !== alien.command);
  assert.deepStrictEqual(ours.map((c) => path.basename(c.replace(/"$/, ''))), ['a.js', 'b.sh', 'c.py']);
  assert.match(r.report, /^REMOVED:3$/m);
  assert.match(r.report, /disabled by env var/);
  assert.match(r.report, /superseded by H10 dispatcher/);
  // un hook que vuelve entra en su lugar canónico, no al final
  const s2 = settingsOf(L);
  s2.hooks.PreToolUse[0].hooks = s2.hooks.PreToolUse[0].hooks.filter((h) => !h.command.includes('b.sh'));
  fs.writeFileSync(L.settingsPath, JSON.stringify(s2, null, 2) + '\n');
  assert.strictEqual(run(L, [], { TYCON_NIGHTLY: '1', TYCON_CLOCKIFY: '0', TYCON_SAFETY_GUARD: '0' }).status, 0);
  const again = commandsOf(settingsOf(L), 'PreToolUse').filter((c) => c !== alien.command).map((c) => path.basename(c.replace(/"$/, '')));
  assert.deepStrictEqual(again, ['a.js', 'b.sh', 'c.py']);
});

test('T8 HooksList_RegistersNodeRecorderAndNotice_DropsShell @story-4.7 @ac-5 @ac-8 — la grabadora en node, de fondo, y su aviso; la registración vieja del .sh sale, en Mac y en Windows', (t) => {
  // los dos vienen del manifiesto de la integración (integrations/instincts/), que el aplicador suma a la lista
  const real = JSON.parse(fs.readFileSync(LIST, 'utf8'));
  const all = mod.loadList(LIST).hooks;
  const rec = all.filter((h) => h.spec === '@int:instincts/scripts/instinct-observe.js');
  const not = all.filter((h) => h.spec === '@int:instincts/scripts/instincts-notice.js');
  assert.strictEqual(rec.length, 1, 'la grabadora está una vez');
  assert.deepStrictEqual([rec[0].event, rec[0].matcher, rec[0].when, rec[0].async, rec[0].platforms.windows], ['PostToolUse', '', 'integration:instincts', true, true]);
  assert.strictEqual(not.length, 1, 'el aviso está una vez');
  assert.deepStrictEqual([not[0].event, not[0].when, not[0].platforms.windows], ['SessionStart', 'always', true]);
  assert.ok(real.legacy_fragments.includes('scripts/hooks/instinct-observe.sh'), 'la ruta pelada del .sh viejo sale por legacy_fragments');
  for (const platform of ['posix', 'windows']) {
    const list = LIST_OF([H('SessionStart', '', '@tcg:a.js')], { legacy_fragments: ['scripts/hooks/instinct-observe.sh'] });
    const L = lab(t, { list, files: ['@tcg:a.js'] });
    // el aplicador lee las integraciones del mismo árbol que los hooks del núcleo
    fs.cpSync(path.join(ROOT, 'integrations', 'instincts'), path.join(L.base, 'tcg', 'integrations', 'instincts'), { recursive: true });
    fs.writeFileSync(L.settingsPath, JSON.stringify({
      hooks: { PostToolUse: [{ hooks: [{ type: 'command', command: '/Users/x/.claude/tycon-harness/scripts/hooks/instinct-observe.sh' }] }] },
    }, null, 2) + '\n');
    const r = run(L, ['--platform', platform], { TYCON_INSTINCTS: '1' });
    assert.strictEqual(r.status, 0, `${platform}: ${r.stderr}`);
    const s = settingsOf(L);
    const post = (s.hooks.PostToolUse || []).flatMap((e) => e.hooks || []);
    assert.ok(!post.some((h) => h.command.endsWith('instinct-observe.sh')), `${platform}: el .sh viejo se fue`);
    const js = post.filter((h) => h.command.includes('instinct-observe.js'));
    assert.strictEqual(js.length, 1, `${platform}: entra la grabadora en node`);
    assert.strictEqual(js[0].async, true, `${platform}: de fondo`);
    assert.ok(commandsOf(s, 'SessionStart').some((c) => c.includes('instincts-notice.js')), `${platform}: entra el aviso`);
    const off = run(L, ['--platform', platform], { TYCON_INSTINCTS: '0' });
    assert.strictEqual(off.status, 0);
    assert.ok(!commandsOf(settingsOf(L), 'PostToolUse').some((c) => c.includes('instinct-observe.js')), `${platform}: apagada, la grabadora sale`);
    assert.ok(commandsOf(settingsOf(L), 'SessionStart').some((c) => c.includes('instincts-notice.js')), `${platform}: el aviso queda, para decir lo de las variables viejas`);
  }
});

test('T39 ApplyHooks_EngramHookRegisteredByHand_LeavesOnMacAndWindows_TcgStays @story-8.13 @ac-30 — el alta viejo lo registraba a mano en las dos plataformas', (t) => {
  // las formas viejas salen de la lista real: el alta registraba `~/.claude/hooks/engram-pre-commit.sh` en Mac y
  // `pwsh … C:\Users\<u>\.claude\hooks\engram-pre-commit.ps1` en Windows
  const legacy = JSON.parse(fs.readFileSync(LIST, 'utf8')).legacy_fragments;
  const byHand = {
    posix: '/Users/dev/.claude/hooks/engram-pre-commit.sh',
    windows: 'pwsh -NoProfile -ExecutionPolicy Bypass -File "C:\\Users\\dev\\.claude\\hooks\\engram-pre-commit.ps1"',
  };
  for (const [platform, command] of Object.entries(byHand)) {
    const list = LIST_OF([H('PreToolUse', 'Bash|PowerShell', '@tcg:engram-pre-commit.sh')], { legacy_fragments: legacy });
    const L = lab(t, { list, files: ['@tcg:engram-pre-commit.sh'] });
    fs.writeFileSync(L.settingsPath, JSON.stringify({
      hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command }] }] },
    }, null, 2) + '\n');
    const r = run(L, ['--platform', platform]);
    assert.strictEqual(r.status, 0, `${platform}: ${r.stderr}`);
    const pre = commandsOf(settingsOf(L), 'PreToolUse');
    assert.ok(!pre.includes(command), `${platform}: el registro a mano se fue (${JSON.stringify(pre)})`);
    assert.strictEqual(pre.filter((c) => c.includes('engram-pre-commit.sh') && !c.includes('.claude/hooks/')).length, 1,
      `${platform}: queda el del arnés, una vez (${JSON.stringify(pre)})`);
  }
});

// 🔴 Falla con: un settings.json que sigue registrando los ganchos de arranque retirados (el reparador de la línea de
// arranque y el disparador vacío de instintos) después de actualizar: la sesión arranca llamando a un archivo borrado
// (T-666, T-926). Las rutas salen de legacy_fragments de la lista real; lo ajeno del dev queda.
test('T40b ApplyHooks_GanchosDeArranqueRetirados_SalenDelSettings — T-666 y T-926', (t) => {
  const legacy = JSON.parse(fs.readFileSync(LIST, 'utf8')).legacy_fragments;
  assert.ok(legacy.includes('scripts/hooks/harness-bootstrap-heal.sh'), 'el reparador está en legacy_fragments');
  assert.ok(legacy.includes('scripts/hooks/instinct-trigger.sh'), 'el disparador vacío está en legacy_fragments');
  const viejos = [
    'bash "/Users/dev/.claude/tycon-claude-guides/scripts/hooks/harness-bootstrap-heal.sh"',
    'bash /Users/dev/.tycon/harness/scripts/hooks/harness-bootstrap-heal.sh',
    '/Users/dev/.claude/tycon-claude-guides/scripts/hooks/instinct-trigger.sh',
  ];
  const ajeno = '/Users/dev/bin/mi-arranque.sh';
  const list = LIST_OF([H('SessionStart', 'startup|resume|clear', '@tcg:a.js')], { legacy_fragments: legacy });
  const L = lab(t, { list, files: ['@tcg:a.js'] });
  fs.writeFileSync(L.settingsPath, JSON.stringify({
    hooks: { SessionStart: [{ hooks: [...viejos, ajeno].map((command) => ({ type: 'command', command })) }] },
  }, null, 2) + '\n');
  const r = run(L, ['--platform', 'posix']);
  assert.strictEqual(r.status, 0, r.stderr);
  const arranque = commandsOf(settingsOf(L), 'SessionStart');
  for (const v of viejos) assert.ok(!arranque.includes(v), `se fue: ${v} (${JSON.stringify(arranque)})`);
  assert.ok(arranque.includes(ajeno), 'el gancho propio del dev queda');
  assert.ok(arranque.some((c) => c.includes('a.js')), 'el del arnés entra');
});

// ── T35 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T35 ApplyHooks_NoChangeNoRewrite_AtomicWithBackup_CheckWritesNothing_ReportJson', (t) => {
  const list = LIST_OF([H('Stop', '', '@tcg:s.js'), H('PreToolUse', 'Bash', '@tcg:p.js')]);
  const L = lab(t, { list, files: ['@tcg:s.js', '@tcg:p.js'], settings: { hooks: {} } });
  const run = (L0, args = [], env = {}) => runRaw(L0, args, { TYCON_HARNESS_SHARED_DONE: '1', ...env });   // sólo hooks: las dos claves, aparte
  // --check no escribe nada (la carpeta, idéntica por hash) y dice lo que falta
  const before = hashTree(L.home);
  const c = run(L, ['--check']);
  assert.strictEqual(c.status, 0, c.stderr);
  assertSameTree(before, hashTree(L.home), '--check no escribe');
  assert.match(c.report, /^ADDED:2$/m);
  // primera corrida: escribe, con copia
  const pieces = path.join(L.base, 'pieces.tsv');
  const r1 = run(L, [], { TYCON_REPORT_PIECES: pieces });
  assert.strictEqual(r1.status, 0, r1.stderr);
  assert.match(r1.report, /^BACKUP:.*settings\.json\.bak\./m);
  const bak = fs.readdirSync(path.dirname(L.settingsPath)).filter((n) => n.startsWith('settings.json.bak.'));
  assert.strictEqual(bak.length, 1, 'una copia');
  assert.ok(!fs.readdirSync(path.dirname(L.settingsPath)).some((n) => n.startsWith('.settings.')), 'sin temporales');
  const lines = fs.readFileSync(pieces, 'utf8').trim().split('\n');
  assert.deepStrictEqual(lines.sort(), [`hook\t${L.settingsPath}\tPreToolUse:@tcg:p.js`, `hook\t${L.settingsPath}\tStop:@tcg:s.js`].sort(),
    'el reporte de piezas con la forma de la 8.13');
  // segunda corrida: byte a byte igual, sin reescribir (ni copia nueva)
  const h1 = sha(L.settingsPath);
  const m1 = fs.statSync(L.settingsPath).mtimeMs;
  const r2 = run(L);
  assert.strictEqual(r2.status, 0);
  assert.strictEqual(sha(L.settingsPath), h1);
  assert.strictEqual(fs.statSync(L.settingsPath).mtimeMs, m1, 'no se reescribió');
  assert.match(r2.report, /^EXISTED:2$/m);
  // con TYCON_HARNESS_SNAPSHOT_DIR no hay copia propia
  const s = settingsOf(L); s.hooks = {}; fs.writeFileSync(L.settingsPath, JSON.stringify(s, null, 2) + '\n');
  const r3 = run(L, [], { TYCON_HARNESS_SNAPSHOT_DIR: path.join(L.base, 'snap') });
  assert.strictEqual(r3.status, 0);
  assert.doesNotMatch(r3.report, /^BACKUP:/m);
  assert.strictEqual(fs.readdirSync(path.dirname(L.settingsPath)).filter((n) => n.startsWith('settings.json.bak.')).length, 1);
  // el informe en JSON (lo lee el .ps1)
  assert.ok(r3.json && Array.isArray(r3.json.added) && r3.json.added.length === 2 && r3.json.changed === true);
});

// ── T36 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T36 ApplyHooks_MissingHookFile_NamedNeverSilent', (t) => {
  const list = LIST_OF([H('Stop', '', '@tcg:esta.js'), H('Stop', '', '@tcg:no-esta.js')]);
  const L = lab(t, { list, files: ['@tcg:esta.js'], settings: { hooks: {} } });
  for (const args of [['--check'], []]) {
    const r = run(L, args);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.report, /^MISSING:1$/m);
    assert.match(r.report, /^ {2}! Stop \(matcher='\*'\) → @tcg:no-esta\.js$/m);
  }
  assert.ok(commandsOf(settingsOf(L), 'Stop').some((c) => c.includes('esta.js')), 'el que está, registrado');
});

// ── T37 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T37 ApplyHooks_BrokenListOrSettings_WritesNothing_NeverReadAsEmpty', (t) => {
  const good = LIST_OF([H('Stop', '', '@tcg:s.js')]);
  const cases = [
    ['ausente', undefined, /no existe|no está/],
    ['no es JSON', '{ esto no', /no es JSON/],
    ['campo inválido', LIST_OF([H('Stop', '', '@tcg:s.js', { when: 'a veces' })]), /when/],
    ['sin hooks', { __doc: 'x' }, /hooks/],
  ];
  for (const [name, list, why] of cases) {
    const L = lab(t, { list, files: ['@tcg:s.js'], settings: { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node "/ajeno.js"' }] }] } } });
    const before = sha(L.settingsPath);
    const r = run(L);
    assert.notStrictEqual(r.status, 0, `${name}: sale distinto de 0`);
    assert.ok((r.stderr + r.stdout).includes(L.listPath), `${name}: nombra el archivo`);
    assert.match(r.stderr + r.stdout, why, `${name}: dice el motivo`);
    assert.strictEqual(sha(L.settingsPath), before, `${name}: settings.json intacto`);
  }
  // settings.json que no es JSON: no lo toca y lo dice
  const L = lab(t, { list: good, files: ['@tcg:s.js'], settings: '{ roto' });
  const r = run(L);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /settings\.json/);
  assert.strictEqual(fs.readFileSync(L.settingsPath, 'utf8'), '{ roto');
  // configuración rota: los de integración quedan como estaban — ni entran ni se sacan
  const integ = LIST_OF([H('SessionStart', '', '@tcg:integ.js', { when: 'integration:nightly' }), H('Stop', '', '@tcg:s.js')]);
  const L2 = lab(t, { list: integ, files: ['@tcg:integ.js', '@tcg:s.js'] });
  fs.writeFileSync(L2.settingsPath, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `node "${L2.abs('@tcg:integ.js')}"` }] }] } }, null, 2) + '\n');
  fs.writeFileSync(path.join(L2.home, '.claude', 'tycon.json'), '{ roto');
  const r2 = run(L2);
  assert.strictEqual(r2.status, 0, r2.stderr);
  assert.ok(commandsOf(settingsOf(L2), 'SessionStart').some((c) => c.includes('integ.js')), 'rota: queda como estaba');
  // …y con la integración apagada (configuración legible) se saca
  fs.writeFileSync(path.join(L2.home, '.claude', 'tycon.json'), '{}');
  assert.strictEqual(run(L2).status, 0);
  assert.ok(!settingsOf(L2).hooks.SessionStart, 'apagada: se saca');
});

// ── Windows: la ruta del bash de Git, la forma vieja reescrita una vez, \r\n y rutas inseguras ─────────
// Un `.sh` en Windows va por el Node del arnés y el lanzador que busca el bash de Git en sus carpetas (T-734): con `bash` a
// secas, una sesión que arrancó sin Git lo lanza por PowerShell, no lo encuentra y frena todo. Sin el Node del arnés (el
// caso de estas corridas: la carpeta temporal no tiene letra de unidad) queda `bash "<guion>"`: con `node` a secas, una
// sesión con Git Bash y sin `node` en el PATH dejaría pasar el comando sin revisar.
test('W4 ApplyHooks_Windows_ShWithoutOwnNode_StaysBash_CrlfAndUnsafeNotRegistered @T-734', (t) => {
  const list = LIST_OF([
    H('PreToolUse', 'Bash|PowerShell', '@tcg:freno.sh', { effect: 'blocks' }),
    H('PreToolUse', 'Bash|PowerShell', '@tcg:crlf.sh'),
    H('Stop', '', '@tcg:s.js'),
    H('SessionStart', '', '@tcg:solo-mac.js', { platforms: { windows: false } }),
  ]);
  const L = lab(t, { list, files: ['@tcg:freno.sh', '@tcg:s.js', '@tcg:solo-mac.js'] });
  fs.writeFileSync(L.abs('@tcg:crlf.sh'), '#!/bin/bash\r\nexit 0\r\n');
  const fwd = (p) => p.replace(/\\/g, '/');
  fs.writeFileSync(L.settingsPath, JSON.stringify({ hooks: {} }, null, 2) + '\n');
  const r = run(L, ['--platform', 'windows']);
  assert.strictEqual(r.status, 0, r.stderr);
  // sin el Node del arnés, un .sh va con `bash` a secas y barras normales
  assert.deepStrictEqual(commandsOf(settingsOf(L), 'PreToolUse'), [`bash "${fwd(L.abs('@tcg:freno.sh'))}"`], 'el .sh con bash a secas; el de \\r\\n, afuera');
  assert.ok(r.json.notInstalled.some((n) => n.kind === 'crlf' && n.relpath === 'crlf.sh'), 'el \\r\\n se dice');
  assert.ok(!commandsOf(settingsOf(L), 'SessionStart').length, 'lo que Windows excluye no se registra');
  // segunda corrida: nada cambia
  const h = sha(L.settingsPath);
  assert.strictEqual(run(L, ['--platform', 'windows']).status, 0);
  assert.strictEqual(sha(L.settingsPath), h, 'la segunda ejecución no cambia nada');
  // una carpeta del clon con `$`: el hook no se registra y se dice (el comando lo lee un shell)
  const L2 = lab(t, { list: LIST_OF([H('Stop', '', '@tcg:s.js')]), settings: { hooks: {} } });
  L2.hooksDir = path.join(L2.base, 'clon$raro', 'scripts', 'hooks');
  fs.mkdirSync(L2.hooksDir, { recursive: true });
  fs.writeFileSync(path.join(L2.hooksDir, 's.js'), '// hook\n');
  const r4 = run(L2, ['--platform', 'windows']);
  assert.strictEqual(r4.status, 0, r4.stderr);
  assert.ok(r4.json.notInstalled.some((n) => n.kind === 'unsafe-path' && n.char === '$'));
  assert.ok(!settingsOf(L2).hooks.Stop);
});

test('W4 ApplyHooks_Windows_NarrowMatcher_WidenedInOneRun_CommandKept', (t) => {
  // un freno registrado con el matcher sin `Bash`: en UNA corrida queda con el matcher nuevo y su comando tal cual
  const L = lab(t, { list: LIST_OF([H('PreToolUse', 'Bash|PowerShell', '@tcg:freno.sh')]), files: ['@tcg:freno.sh'] });
  const fwd = (p) => p.replace(/\\/g, '/');
  const cmd = `bash "${fwd(L.abs('@tcg:freno.sh'))}"`;
  fs.writeFileSync(L.settingsPath, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: cmd }] }] } }, null, 2) + '\n');
  assert.strictEqual(run(L, ['--platform', 'windows']).status, 0);
  assert.deepStrictEqual(settingsOf(L).hooks.PreToolUse, [{ matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: cmd }] }]);
  const h = sha(L.settingsPath);
  assert.strictEqual(run(L, ['--platform', 'windows']).status, 0);
  assert.strictEqual(sha(L.settingsPath), h, 'la segunda ejecución no cambia nada');
});

// Con el Node del arnés: `<node.exe> "<lanzador>" [--gate] "<guion>"`. Un `bash "<guion>"` ya registrado se reescribe en
// su lugar, sin duplicar, y la segunda pasada no cambia nada; sin el Node del arnés, la del lanzador vuelve a `bash`.
// 🔴 Atrapa: el freno .sh registrado con `bash` a secas (traba la sesión sin Git), el `--gate` que falta, el duplicado.
test('W4 ApplyHooks_Windows_OwnNode_ShViaLauncher_GateFlag_OldFormRewrittenInPlace_BackToBashWithoutIt @T-734', (t) => {
  const list = LIST_OF([H('PreToolUse', 'Bash|PowerShell', '@tcg:freno.sh', { effect: 'blocks' }), H('Stop', '', '@tcg:aviso.sh')]);
  const L = lab(t, { list, files: ['@tcg:freno.sh', '@tcg:aviso.sh'] });
  fs.writeFileSync(L.abs('@tcg:freno.sh'), '#!/bin/bash\nexit 0\n');
  fs.writeFileSync(L.abs('@tcg:aviso.sh'), '#!/bin/bash\nexit 0\n');
  const fwd = (p) => p.replace(/\\/g, '/');
  const cargada = mod.loadList(L.listPath);
  const d = mod.decide(cargada, { env: {}, integ: { state: 'ok', values: {} }, profile: { state: 'ok', value: 'full' }, minimalIds: new Set(), platform: 'windows', has: () => true });
  const NODE = 'C:/Users/dev/.tycon/node/current/node.exe';
  const runSh = path.join(ROOT, 'scripts', 'lib', 'run-sh-hook.js');
  const opts = (own) => ({ list: cargada, decision: d, platform: 'windows', hooksDir: L.hooksDir, skills: L.skills, env: {}, check: false, settingsPath: L.settingsPath, floor: null, runSh, interp: own ? { own: true, prefix: NODE } : { own: false, prefix: 'node' } });
  const freno = fwd(L.abs('@tcg:freno.sh')); const aviso = fwd(L.abs('@tcg:aviso.sh'));
  const settings = { hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: 'echo ajeno' }, { type: 'command', command: `bash "${freno}"` }] }] } };
  const r = mod.applyToSettings(settings, opts(true));
  const want = `${NODE} "${fwd(runSh)}" --gate "${freno}"`;
  assert.deepStrictEqual(commandsOf(settings, 'PreToolUse'), ['echo ajeno', want], 'el freno, en su lugar y con --gate; lo ajeno queda');
  assert.deepStrictEqual(commandsOf(settings, 'Stop'), [`${NODE} "${fwd(runSh)}" "${aviso}"`], 'lo que no frena, sin --gate');
  assert.strictEqual(r.reformed.length, 1, 'la forma vieja se informa como cambio de forma');
  const once = JSON.stringify(settings);
  mod.applyToSettings(settings, opts(true));
  assert.strictEqual(JSON.stringify(settings), once, 'la segunda pasada no cambia nada');
  mod.applyToSettings(settings, opts(false));
  assert.deepStrictEqual(commandsOf(settings, 'PreToolUse'), ['echo ajeno', `bash "${freno}"`], 'sin el Node del arnés, vuelve a bash');
  assert.ok(mod.invokesRepoPath(want, 'scripts/hooks/freno.sh'), 'la forma nueva es el mismo hook');
});

// En Windows un freno JS suelto antes de una herramienta va por el lanzador con `--gate`, que
// niega en JSON con 0: PowerShell cambia el 2 por 1 y el freno avisaba sin frenar (T-1463). Con el Node del arnés, sin
// él (por el piso) y con el Node apagado a propósito. El `.sh` sin el Node del arnés sigue con `bash` (la razón está en
// el aplicador, junto a `shViaNode`); un cierre de turno, un aviso y la entrada única no cambian; Mac y Linux tampoco.
// 🔴 Atrapa: un freno JS registrado en Windows con `node "<guion>"` o `node "<piso>" --gate "<guion>"` a secas.
test('T18 Instalador_FrenoEnWindows_RegistraLaFormaQueNoDependeDeLaConsola @story-10.25 @ac-19', (t) => {
  const list = LIST_OF([
    H('PreToolUse', 'Edit|Write', '@tcg:freno.js', { effect: 'blocks' }),
    H('PreToolUse', 'Bash|PowerShell', '@tcg:freno.sh', { effect: 'blocks' }),
    H('Stop', '', '@tcg:cierre.js', { effect: 'blocks' }),
    H('PostToolUse', 'Edit|Write', '@tcg:aviso.js'),
  ]);
  const L = lab(t, { list, files: ['@tcg:freno.js', '@tcg:freno.sh', '@tcg:cierre.js', '@tcg:aviso.js'] });
  fs.writeFileSync(L.abs('@tcg:freno.sh'), '#!/bin/bash\nexit 0\n');
  const fwd = (p) => p.replace(/\\/g, '/');
  const cargada = mod.loadList(L.listPath);
  const d = mod.decide(cargada, { env: {}, integ: { state: 'ok', values: {} }, profile: { state: 'ok', value: 'full' }, minimalIds: new Set(), platform: 'windows', has: () => true });
  const NODE = 'C:/Users/dev/.tycon/node/current/node.exe';
  const opts = (interp, platform = 'windows') => ({ list: cargada, decision: d, platform, hooksDir: L.hooksDir, skills: L.skills, env: {}, check: false, settingsPath: L.settingsPath, floor: FLOOR, runSh: RUN_SH, interp });
  const OWN = { own: true, prefix: NODE, switch: 'on' };
  const NONE = { own: false, prefix: 'node', switch: 'on' };
  const OFF = { own: false, prefix: 'node', switch: 'off' };
  const [fl, rs] = [fwd(FLOOR), fwd(RUN_SH)];
  const [js, sh, cierre, aviso] = ['@tcg:freno.js', '@tcg:freno.sh', '@tcg:cierre.js', '@tcg:aviso.js'].map((s) => fwd(L.abs(s)));
  const pre = (s) => commandsOf(s, 'PreToolUse');
  // con el Node del arnés
  const s = { hooks: {} };
  mod.applyToSettings(s, opts(OWN));
  assert.deepStrictEqual(pre(s), [`${NODE} "${rs}" --gate "${js}"`, `${NODE} "${rs}" --gate "${sh}"`], 'los dos frenos por el lanzador con --gate');
  assert.deepStrictEqual(commandsOf(s, 'Stop'), [`${NODE} "${cierre}"`], 'un cierre de turno no cambia');
  assert.deepStrictEqual(commandsOf(s, 'PostToolUse'), [`${NODE} "${aviso}"`], 'un aviso no cambia');
  const once = JSON.stringify(s);
  mod.applyToSettings(s, opts(OWN));
  assert.strictEqual(JSON.stringify(s), once, 'la segunda pasada no cambia nada');
  // sin el Node del arnés: el JS por el piso y el lanzador, los dos con --gate; el .sh vuelve a bash, en su lugar
  const r = mod.applyToSettings(s, opts(NONE));
  assert.deepStrictEqual(pre(s), [`node "${fl}" --gate "${rs}" --gate "${js}"`, `bash "${sh}"`]);
  assert.deepStrictEqual(commandsOf(s, 'Stop'), [`node "${fl}" "${cierre}"`]);
  assert.ok(r.reformed.some((x) => x.relpath === '@tcg:freno.js'), 'el cambio de forma se informa');
  const twice = JSON.stringify(s);
  mod.applyToSettings(s, opts(NONE));
  assert.strictEqual(JSON.stringify(s), twice, 'sin el Node del arnés, la segunda pasada tampoco cambia nada');
  // la forma vieja (por el piso, sin el lanzador) se reescribe en su lugar, sin duplicar
  const viejo = { hooks: { PreToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: `node "${fl}" --gate "${js}"` }] }] } };
  mod.applyToSettings(viejo, opts(NONE));
  assert.deepStrictEqual(pre(viejo).filter((c) => c.endsWith(`"${js}"`)), [`node "${fl}" --gate "${rs}" --gate "${js}"`]);
  // apagado a propósito: el Node del PATH, también por el lanzador
  const off = { hooks: {} };
  mod.applyToSettings(off, opts(OFF));
  assert.strictEqual(pre(off)[0], `node "${rs}" --gate "${js}"`);
  for (const c of [...pre(s), ...pre(off)]) assert.ok(c !== `node "${js}"` && !c.startsWith(`node "${fl}" --gate "${js}"`), `ningún freno JS a secas: ${c}`);
  assert.ok(mod.invokesRepoPath(pre(s)[0], 'scripts/hooks/freno.js'), 'la forma nueva es el mismo hook');
  // en Mac y Linux, como siempre
  const posix = { hooks: {} };
  mod.applyToSettings(posix, Object.assign(opts(NONE, 'posix'), { decision: mod.decide(cargada, { env: {}, integ: { state: 'ok', values: {} }, profile: { state: 'ok', value: 'full' }, minimalIds: new Set(), platform: 'posix', has: () => true }) }));
  assert.strictEqual(pre(posix)[0], `node "${conBarras(FLOOR)}" --gate "${conBarras(L.abs('@tcg:freno.js'))}"`);
  // el lanzador, con un freno de juguete que sale 2: la respuesta «deny» y 0, directo y por el piso
  const juguete = path.join(L.base, 'juguete.js');
  fs.writeFileSync(juguete, "process.stderr.write('frené por el motivo del juguete');\nprocess.exit(2);\n");
  for (const argv of [[RUN_SH, '--gate', juguete], [FLOOR, '--gate', RUN_SH, '--gate', juguete]]) {
    const x = spawnSync(process.execPath, argv, { encoding: 'utf8', input: '{}' });
    assert.strictEqual(x.status, 0, `${path.basename(argv[0])}: ${x.stderr}`);
    const out = JSON.parse(x.stdout);
    assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /motivo del juguete/);
  }
});

// La entrada única de los frenos de consola ya niega en JSON con 0 en Windows (pre-bash.js): no se envuelve.
test('T18 Instalador_EntradaUnicaEnWindows_NoPasaPorElLanzador @story-10.25 @ac-19', (t) => {
  const list = LIST_OF([H('PreToolUse', 'Bash|PowerShell', '@tcg:miembro.js', { effect: 'blocks', group: 'pre-bash' })]);
  const L = lab(t, { list, files: ['@tcg:miembro.js', '@tcg:pre-bash.js'] });
  const fwd = (p) => p.replace(/\\/g, '/');
  const cargada = mod.loadList(L.listPath);
  const decided = mod.decide(cargada, { env: {}, integ: { state: 'ok', values: {} }, profile: { state: 'ok', value: 'full' }, minimalIds: new Set(), platform: 'windows', has: () => true });
  const { decision } = mod.withPreBashGroup(decided, { list: cargada });
  const s = { hooks: {} };
  mod.applyToSettings(s, { list: cargada, decision, platform: 'windows', hooksDir: L.hooksDir, skills: L.skills, env: {}, check: false, settingsPath: L.settingsPath, floor: FLOOR, runSh: RUN_SH, interp: { own: false, prefix: 'node', switch: 'on' } });
  const cmds = commandsOf(s, 'PreToolUse');
  assert.strictEqual(cmds.length, 1, JSON.stringify(cmds));
  assert.ok(cmds[0].startsWith(`node "${fwd(FLOOR)}" --gate "${fwd(L.abs('@tcg:pre-bash.js'))}" --member "${fwd(L.abs('@tcg:miembro.js'))}"`), cmds[0]);
  assert.ok(!cmds[0].includes('run-sh-hook'), 'la entrada única no pasa por el lanzador');
});

// Un freno JS que en Windows no puede quedar por el lanzador (falta el
// lanzador en el árbol, o su ruta trae un carácter que un shell leería mal): el aplicador no escribe nada y sale 1
// nombrando el freno. 🔴 Atrapa: el freno registrado con una forma que avisa y no frena, o dejado afuera en silencio.
test('T20 Instalador_FrenoSinFormaSegura_LoDiceYNoLoRegistra @story-10.25 @ac-21', (t) => {
  const list = LIST_OF([H('PreToolUse', 'Edit|Write', '@tcg:freno.js', { effect: 'blocks' }), H('Stop', '', '@tcg:s.js')]);
  // sin el lanzador en el árbol
  const L = lab(t, { list, files: ['@tcg:freno.js', '@tcg:s.js'] });
  const cargada = mod.loadList(L.listPath);
  const d = mod.decide(cargada, { env: {}, integ: { state: 'ok', values: {} }, profile: { state: 'ok', value: 'full' }, minimalIds: new Set(), platform: 'windows', has: () => true });
  const s = { hooks: {} };
  assert.throws(() => mod.applyToSettings(s, { list: cargada, decision: d, platform: 'windows', hooksDir: L.hooksDir, skills: L.skills, env: {}, check: false, settingsPath: L.settingsPath, floor: FLOOR, runSh: path.join(L.base, 'no-esta', 'run-sh-hook.js'), interp: { own: false, prefix: 'node', switch: 'on' } }),
    (e) => e instanceof mod.ApplyError && /freno\.js/.test(e.message) && /no escribo nada/.test(e.message));
  assert.deepStrictEqual(s, { hooks: {} }, 'no toca la configuración');
  // una carpeta del clon con un carácter que un shell leería mal: sale 1, lo nombra y settings.json queda como estaba
  for (const ch of EN_WINDOWS ? ['$'] : ['$', '"']) {
    const L2 = lab(t, { list, settings: { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo de-la-persona' }] }] } } });
    L2.hooksDir = path.join(L2.base, `clon${ch}raro`, 'scripts', 'hooks');
    fs.mkdirSync(L2.hooksDir, { recursive: true });
    for (const f of ['freno.js', 's.js']) fs.writeFileSync(path.join(L2.hooksDir, f), '// hook\n');
    const antes = sha(L2.settingsPath);
    const r = run(L2, ['--platform', 'windows']);
    assert.strictEqual(r.status, 1, `${ch}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /freno\.js/, `${ch}: nombra el freno`);
    assert.strictEqual(sha(L2.settingsPath), antes, `${ch}: settings.json queda como estaba`);
  }
});

// Mutación: no avisar, o avisar y cortar la instalación.
test('Instalador_SinElBashDeGit_AvisaYSigue @story-10.25 @ac-19 — T-1463', (t) => {
  const win = { platform: 'win32', env: { PATH: '' }, exists: () => false };
  const said = mod.gitBashNotice(win);
  assert.match(said, /^⚠ tycon: Git para Windows: no está/);
  assert.match(said, /winget install/, 'dice cómo seguir');
  assert.match(said, /La instalación sigue/);
  // con el bash de Git, o fuera de Windows, no dice nada
  assert.strictEqual(mod.gitBashNotice({ platform: 'win32', env: { CLAUDE_CODE_GIT_BASH_PATH: 'C:\\Git\\bin\\bash.exe' }, exists: () => true }), null);
  assert.strictEqual(mod.gitBashNotice({ platform: 'darwin', env: {}, exists: () => false }), null);
  // `--platform windows` desde otro sistema no mira esta máquina: instala y no avisa
  const L = lab(t, { list: LIST_OF([H('Stop', '', '@tcg:s.js')]), files: ['@tcg:s.js'] });
  const r = run(L, ['--platform', 'windows']);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  if (!EN_WINDOWS) assert.doesNotMatch(r.stderr, /Git para Windows/);
});

// ── Casos del pase adversarial y de los revisores ─────────────────────────────
test('W3W4 ApplyHooks_SettingsWithBom_IsRead_ModeKept_DuplicateTokenMatcherIsTheSame @story-8.115 @ac-6', (t) => {
  // un settings.json con BOM (válido en Windows) no hace caer al instalador entero; al escribir conserva los permisos
  // del archivo y uno nuevo nace 0600 (settings.json guarda tokens); «Bash|Bash» cuenta como «Bash»
  const L = lab(t, { list: LIST_OF([H('Stop', '', '@tcg:s.js'), H('PreToolUse', 'Bash', '@tcg:p.js')]), files: ['@tcg:s.js', '@tcg:p.js'] });
  fs.writeFileSync(L.settingsPath, '﻿' + JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash|Bash', hooks: [{ type: 'command', command: `node "${L.abs('@tcg:p.js')}"` }] }] } }, null, 2) + '\n');
  fs.chmodSync(L.settingsPath, 0o600);
  const r = run(L, [], { TYCON_HARNESS_SHARED_DONE: '1' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(commandsOf(settingsOf(L), 'PreToolUse').length, 1, 'el matcher con un nombre repetido es el mismo: no se duplica');
  // los permisos POSIX: Windows no los guarda (el archivo queda con los de su carpeta), así que esas dos aserciones son de
  // la Mac; el BOM y el matcher repetido se miden igual
  const sinModos = EN_WINDOWS && 'salteado en Windows: no guarda permisos POSIX, el archivo queda con los de su carpeta';
  if (sinModos) t.diagnostic(sinModos);
  else assert.strictEqual(fs.statSync(L.settingsPath).mode & 0o777, 0o600, 'conserva los permisos del archivo');
  // uno que no existía nace 0600
  const L2 = lab(t, { list: LIST_OF([H('Stop', '', '@tcg:s.js')]), files: ['@tcg:s.js'] });
  assert.strictEqual(run(L2, [], { TYCON_HARNESS_SHARED_DONE: '1' }).status, 0);
  if (!sinModos) assert.strictEqual(fs.statSync(L2.settingsPath).mode & 0o777, 0o600, 'un settings.json nuevo nace 0600');
});

test('W3W4 ApplyHooks_FullOnlyOptinMustBeBornOn_PlanUnwritableFails_UnsafeDirOnPosix_EffectsUnreadable', (t) => {
  // `profile: full-only` no ignora `default`: un opt-in full-only que nace apagado se prendería igual, y la lista lo rechaza
  const bad = LIST_OF([H('PreToolUse', 'Bash', '@tcg:x.sh', { when: 'optin:TYCON_X', default: 'off', profile: 'full-only' })]);
  assert.ok(mod.validateList(bad).some((p) => p.includes('full-only')), 'full-only con default off es un error de la lista');
  // con --check, un plan que no se puede anotar no se ignora: sale distinto de 0 (el plan quedaría incompleto)
  const L = lab(t, { list: LIST_OF([H('Stop', '', '@tcg:s.js')]), files: ['@tcg:s.js'], settings: { hooks: {} } });
  const r = run(L, ['--check'], { TYCON_PLAN_PIECES: path.join(L.base, 'no-existe', 'plan.tsv') });
  assert.notStrictEqual(r.status, 0, 'un plan que no se pudo anotar no sale 0');
  assert.match(r.stderr, /plan/);
  // en Mac y Linux una carpeta con `$` tampoco se escribe en un comando (lo lee un shell)
  const L3 = lab(t, { list: LIST_OF([H('Stop', '', '@tcg:s.js')]), settings: { hooks: {} } });
  L3.hooksDir = path.join(L3.base, 'clon$raro', 'scripts', 'hooks');
  fs.mkdirSync(L3.hooksDir, { recursive: true });
  fs.writeFileSync(path.join(L3.hooksDir, 's.js'), '// hook\n');
  const r3 = run(L3, ['--platform', 'posix'], { TYCON_HARNESS_SHARED_DONE: '1' });
  assert.strictEqual(r3.status, 0, r3.stderr);
  assert.ok(!settingsOf(L3).hooks.Stop, 'no se registra');
  assert.match(r3.report, /^UNSAFE:1$/m);
  assert.ok(r3.json.notInstalled.some((n) => n.kind === 'unsafe-path' && n.char === '$'), 'y se dice');
  // sin la lista de efectos, minimal no se puede decidir y queda como estaba (nunca «todo de full»)
  assert.strictEqual(mod.loadMinimalIds(path.join(L.base, 'no-hay-efectos.json')), null);
  fs.writeFileSync(path.join(L.base, 'efectos-rotos.json'), '{ roto');
  assert.strictEqual(mod.loadMinimalIds(path.join(L.base, 'efectos-rotos.json')), null);
  const d = mod.decide(LIST_OF([H('Stop', '', '@tcg:s.js')]), { env: {}, integ: { state: 'ok', values: {} }, profile: { state: 'ok', value: 'minimal' }, minimalIds: null, platform: 'posix', has: () => false });
  assert.deepStrictEqual([d.active.length, d.known.length, d.leave.has('@tcg:s.js')], [0, 0, true], 'minimal sin su lista: ni entra ni se saca');
});

// El desinstalador reconoce `node|bash|sh|python3 "<ruta>"` y también la forma que escribe el aplicador
// para un .sh en Windows (la ruta del bash de Git entre comillas); si no, esa forma queda registrada después de desinstalar.
// 🔴 isHarnessCommand tiene que dar true para esa forma.
test('W4 Remove_QuotedGitBashForm_IsTheHarnessHook', () => {
  const { isHarnessCommand } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'remove.js'));
  const roots = ['C:/Users/dev/.claude/tycon-claude-guides'];
  const rel = '@tcg:safety-guard-pre.sh';
  assert.ok(isHarnessCommand('"C:/Program Files/Git/bin/bash.exe" "C:/Users/dev/.claude/tycon-claude-guides/scripts/hooks/safety-guard-pre.sh"', rel, roots), 'con barras normales');
  assert.ok(isHarnessCommand('"C:\\Program Files\\Git\\bin\\bash.exe" "C:\\Users\\dev\\.claude\\tycon-claude-guides\\scripts\\hooks\\safety-guard-pre.sh"', rel, roots), 'con barras de Windows');
  assert.ok(isHarnessCommand('bash "C:/Users/dev/.claude/tycon-claude-guides/scripts/hooks/safety-guard-pre.sh"', rel, roots), 'la forma de la W3a sigue');
  // la forma con el lanzador (T-734), con el Node del arnés o con el piso delante
  assert.ok(isHarnessCommand('C:/Users/dev/.tycon/node/current/node.exe "C:/Users/dev/.tycon/harness/scripts/lib/run-sh-hook.js" --gate "C:/Users/dev/.claude/tycon-claude-guides/scripts/hooks/safety-guard-pre.sh"', rel, roots), 'con el lanzador');
  assert.ok(isHarnessCommand('node "C:/h/scripts/lib/node-floor.js" --gate "C:/h/scripts/lib/run-sh-hook.js" --gate "C:/Users/dev/.claude/tycon-claude-guides/scripts/hooks/safety-guard-pre.sh"', rel, roots), 'con el piso y el lanzador');
  // otro programa entre comillas no es el bash: un comando ajeno que nombra el guion no es el hook del arnés
  assert.ok(!isHarnessCommand('"C:/tools/otro.exe" "C:/Users/dev/.claude/tycon-claude-guides/scripts/hooks/safety-guard-pre.sh"', rel, roots), 'otro intérprete, no');
});

// El respaldo de enlace duro de los revisores lo saca el desinstalador: canonical-path.js anota cada duro
// que crea, y el desinstalador saca el anotado (y sólo ése). 🔴 sin esto, el duro queda en ~/.claude/agents
// porque el desinstalador dice «es un archivo real, no un enlace: no lo toco».
test('W4 Remove_HardLinkRecordedByTheHarness_IsRemoved_OwnFileStays', (t) => {
  const { removePieces } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'remove.js'));
  const cp = require(path.join(ROOT, 'scripts', 'lib', 'canonical-path.js'));
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'remove-hard-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const tree = path.join(base, 'tree'); const home = path.join(base, 'home');
  fs.mkdirSync(path.join(tree, 'agents'), { recursive: true });
  fs.mkdirSync(path.join(home, '.claude', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(tree, 'agents', 'r.md'), '# revisor\n');
  const ours = path.join(home, '.claude', 'agents', 'r.md');
  fs.linkSync(path.join(tree, 'agents', 'r.md'), ours);
  const theirs = path.join(home, '.claude', 'agents', 'propio.md');
  fs.writeFileSync(theirs, '# mío\n');
  const s = fs.lstatSync(ours, { bigint: true });
  const dir = fs.realpathSync(path.dirname(ours));
  fs.mkdirSync(path.dirname(cp.hardLinksFile(home)), { recursive: true });
  fs.writeFileSync(cp.hardLinksFile(home), JSON.stringify({ schema: 1, links: [{ where: path.join(dir, 'r.md'), target: path.join(tree, 'agents', 'r.md'), id: { dev: String(s.dev), ino: String(s.ino), mtime: String(s.mtimeNs), size: String(s.size) } }] }));
  assert.ok(cp.ownHardLink({ where: ours, home, tree }), 'canonical-path lo reconoce como del arnés');
  const dry = removePieces([{ kind: 'link', where: ours, id: 'agents/r.md' }], { home, tree, dryRun: true });
  assert.strictEqual(dry.removed.length, 1, 'el plan lo da por sacado');
  assert.ok(fs.existsSync(ours), '…sin borrarlo');
  const out = removePieces([{ kind: 'link', where: ours, id: 'agents/r.md' }, { kind: 'link', where: theirs, id: 'agents/propio.md' }], { home, tree });
  assert.ok(!fs.existsSync(ours), 'el duro anotado se saca');
  assert.ok(fs.existsSync(theirs), 'un archivo propio con otro nombre queda');
  assert.ok(!fs.existsSync(cp.hardLinksFile(home)), 'y deja de estar anotado');
  assert.strictEqual(out.removed.length, 1);
});

// El mismo settings.json nombrado de dos formas por las piezas registradas (en Windows, `C:/…` de una variable y `C:\…`
// de path.resolve) se edita UNA vez: con una copia en memoria por cada forma, la segunda escritura devuelve lo que la
// primera había quitado. 🔴 Sin el arreglo, al desinstalar Claude Code queda la línea de arranque en settings.json.
test('W4 Remove_SameSettingsFileNamedTwoWays_EditedOnce_BothPiecesGo', (t) => {
  const { removePieces } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'remove.js'));
  const SL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'startup-line.js'));
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'remove-two-forms-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home'); const tree = path.join(base, 'tree');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true }); fs.mkdirSync(tree);
  const settings = path.join(home, '.claude', 'settings.json');
  // la otra forma de la misma ruta: el texto cambia, el archivo es el mismo
  const otherForm = `${path.dirname(settings)}${path.sep}.${path.sep}settings.json`;
  fs.writeFileSync(settings, JSON.stringify({
    theme: 'mío',
    cleanupPeriodDays: 365,
    hooks: { SessionStart: [{ hooks: [{ type: 'command', ...SL.newLine(home, process.platform) }] }] },
  }, null, 2) + '\n');
  const out = removePieces([
    { kind: 'startup-line', where: settings, id: 'SessionStart:bootstrap.js' },
    { kind: 'setting', id: 'cleanupPeriodDays', value: 365, where: otherForm },
  ], { home, tree, env: {} });
  const left = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.strictEqual(out.removed.length, 2, `las dos piezas se dan por quitadas: ${JSON.stringify(out)}`);
  assert.ok(!left.hooks, `la línea de arranque no vuelve: ${JSON.stringify(left)}`);
  assert.ok(!('cleanupPeriodDays' in left), `el ajuste no vuelve: ${JSON.stringify(left)}`);
  assert.strictEqual(left.theme, 'mío', 'lo de la persona queda');
});

test('W4 ApplyHooks_Windows_SameHookByRepoPath_NotDuplicatedByOtherRoot', (t) => {
  const list = LIST_OF([H('Stop', '', '@tcg:s.js'), H('Stop', '', 'tycon-pipeline/scripts/k.js')]);
  const L = lab(t, { list, files: ['@tcg:s.js', 'tycon-pipeline/scripts/k.js'] });
  // registrados desde OTRA raíz (el enlace ~/.claude/tycon-claude-guides, o la forma /c/… de Git Bash)
  fs.writeFileSync(L.settingsPath, JSON.stringify({ hooks: { Stop: [{ hooks: [
    { type: 'command', command: 'node "/c/Users/x/.claude/tycon-claude-guides/scripts/hooks/s.js"' },
    { type: 'command', command: 'node "C:/otra/raiz/skills/tycon-pipeline/scripts/k.js"' },
  ] }] } }, null, 2) + '\n');
  const r = run(L, ['--platform', 'windows']);
  assert.strictEqual(r.status, 0, r.stderr);
  // ya están: no se duplican (se reescriben en su lugar, al piso de Node y, como esas raíces no existen en
  // esta máquina, a la ruta estable)
  const once = commandsOf(settingsOf(L), 'Stop');
  assert.strictEqual(once.length, 2, `ya están: no se duplican: ${JSON.stringify(once)}`);
  const h = sha(L.settingsPath);
  assert.strictEqual(run(L, ['--platform', 'windows']).status, 0);
  assert.strictEqual(sha(L.settingsPath), h, 'una segunda corrida no cambia nada');
  // y en Mac/Linux, una carpeta que existe es otro archivo (la regla del .sh); una que ya no existe y termina en la misma
  // ruta del repo es el mismo hook, re-arraigado
  const r2 = run(L, ['--platform', 'posix']);
  assert.strictEqual(r2.status, 0);
  assert.strictEqual(commandsOf(settingsOf(L), 'Stop').length, 2);
});

// En un disco que no distingue mayúsculas (Mac, Windows), el aplicador llamado por la carpeta del clon escrita con otras
// letras arma con ellas la ruta del lanzador y la del piso de Node. La línea ya escrita lleva al mismo archivo: no se
// reescribe, en los dos órdenes, con el Node del arnés y sin él. En un disco que las distingue, la otra caja es un enlace a
// la carpeta (el mismo archivo por otras letras): así lo mide también la CI de Linux. Un lanzador que es OTRO archivo
// (otra carpeta o, en un disco que las distingue, otra carpeta real con otras letras) sí pone la línea al día.
// 🔴 Atrapa: settings.json reescrito en cada instalación por la otra caja (T-1783: el (j) del instalador de Windows).
test('W4 ApplyHooks_Windows_ClonEnOtraCaja_MismoArchivo_NoReescribe @T-1783', (t) => {
  const list = LIST_OF([
    H('PreToolUse', 'Edit|Write', '@tcg:freno.js', { effect: 'blocks' }),
    H('PreToolUse', 'Bash|PowerShell', '@tcg:freno.sh', { effect: 'blocks' }),
    H('Stop', '', '@tcg:aviso.js'),
  ]);
  const L = lab(t, { list, files: ['@tcg:freno.js', '@tcg:freno.sh', '@tcg:aviso.js'] });
  fs.writeFileSync(L.abs('@tcg:freno.sh'), '#!/bin/bash\nexit 0\n');
  const fwd = (p) => p.replace(/\\/g, '/');
  const tree = (root) => {
    fs.mkdirSync(path.join(root, 'lib'), { recursive: true });
    for (const f of ['run-sh-hook.js', 'node-floor.js']) fs.writeFileSync(path.join(root, 'lib', f), '// de juguete\n');
    return root;
  };
  const lower = tree(path.join(L.base, 'clone'));
  const upper = path.join(L.base, 'CLONE');
  const insensitive = fs.existsSync(upper);
  if (!insensitive) fs.symlinkSync(lower, upper, 'junction');
  const at = (root) => ({ floor: path.join(root, 'lib', 'node-floor.js'), runSh: path.join(root, 'lib', 'run-sh-hook.js') });
  const cargada = mod.loadList(L.listPath);
  const d = mod.decide(cargada, { env: {}, integ: { state: 'ok', values: {} }, profile: { state: 'ok', value: 'full' }, minimalIds: new Set(), platform: 'windows', has: () => true });
  const NODE = 'C:/Users/dev/.tycon/node/current/node.exe';
  const OWN = { own: true, prefix: NODE, switch: 'on' };
  const NONE = { own: false, prefix: 'node', switch: 'on' };
  const opts = (root, interp) => Object.assign({ list: cargada, decision: d, platform: 'windows', hooksDir: L.hooksDir, skills: L.skills, env: {}, check: false, settingsPath: L.settingsPath, interp }, at(root));
  for (const [nombre, interp] of [['con el Node del arnés', OWN], ['sin él, por el piso', NONE]]) {
    for (const [first, then] of [[lower, upper], [upper, lower]]) {
      const s = { hooks: {} };
      mod.applyToSettings(s, opts(first, interp));
      const once = JSON.stringify(s);
      assert.ok(once.includes(fwd(at(first).runSh)), `${nombre}: la vara, el lanzador escrito por ${path.basename(first)}`);
      const r = mod.applyToSettings(s, opts(then, interp));
      assert.strictEqual(JSON.stringify(s), once, `${nombre}: por ${path.basename(then)} después de ${path.basename(first)}, la línea queda igual`);
      assert.deepStrictEqual(r.reformed, [], `${nombre}: ningún cambio de forma`);
    }
  }
  const other = tree(path.join(L.base, 'otro'));
  const s = { hooks: {} };
  mod.applyToSettings(s, opts(lower, NONE));
  const r = mod.applyToSettings(s, opts(other, NONE));
  assert.ok(r.reformed.length > 0 && JSON.stringify(s).includes(fwd(at(other).runSh)), 'un lanzador en otra carpeta: la línea se pone al día');
  if (!insensitive) {
    const twin = tree(path.join(L.base, 'Otro'));
    const s2 = { hooks: {} };
    mod.applyToSettings(s2, opts(other, NONE));
    const r2 = mod.applyToSettings(s2, opts(twin, NONE));
    assert.ok(r2.reformed.length > 0 && JSON.stringify(s2).includes(fwd(at(twin).runSh)), 'otra carpeta real con otras letras: la línea se pone al día');
  }
});

test('decide: el perfil minimal, el perfil sin saber, los frenos y engram (la lógica del bash, en una función pura)', () => {
  const list = LIST_OF([
    H('Stop', '', '@tcg:de-minimal.js'),
    H('Stop', '', '@tcg:de-full.js'),
    H('PreToolUse', 'Bash', '@tcg:freno.sh', { when: 'optin:TYCON_SAFETY_GUARD', default: 'on', brake: true }),
    H('PreToolUse', 'Bash', '@tcg:pruebas.sh', { when: 'optin:TYCON_TEST_SCOPE_GUARD', default: 'on', profile: 'full-only', brake: true }),
    H('SessionStart', '', '@tcg:tg.sh', { when: 'optin:TYCON_TG_ZOMBIE_SWEEP', default: 'on', profile: 'full-only', needs: 'telegram-plugin' }),
    H('PreToolUse', 'Bash', '@tcg:engram.sh', { when: 'integration:engram', override: 'TYCON_ENGRAM_HOOK' }),
  ]);
  const minimalIds = new Set(['Stop:@tcg:de-minimal.js']);
  const integOk = { state: 'ok', values: { engram: '0' } };
  const names = (d) => d.active.map((h) => h.spec.slice(5)).sort();
  // minimal: lo de minimal y el freno de comandos; lo demás se saca con su motivo
  let d = mod.decide(list, { env: {}, integ: integOk, profile: { state: 'ok', value: 'minimal' }, minimalIds, platform: 'posix', has: () => true });
  assert.deepStrictEqual(names(d), ['de-minimal.js', 'freno.sh']);
  assert.ok(d.profileOff.has('@tcg:de-full.js') && d.profileOff.has('@tcg:pruebas.sh'));
  // perfil roto: lo de full queda como está (ni entra ni se saca), los dos frenos entran igual
  d = mod.decide(list, { env: {}, integ: integOk, profile: { state: 'rota' }, minimalIds, platform: 'posix', has: () => true });
  assert.deepStrictEqual(names(d), ['de-minimal.js', 'freno.sh', 'pruebas.sh']);
  assert.ok(!d.known.includes('@tcg:de-full.js') && !d.known.includes('@tcg:tg.sh'), 'lo que depende del perfil, sin tocar');
  // full: todo; engram apagado → se saca; TYCON_ENGRAM_HOOK=1 manda por encima
  d = mod.decide(list, { env: { TYCON_ENGRAM_HOOK: '1' }, integ: integOk, profile: { state: 'ok', value: 'full' }, minimalIds, platform: 'posix', has: () => true });
  assert.deepStrictEqual(names(d), ['de-full.js', 'de-minimal.js', 'engram.sh', 'freno.sh', 'pruebas.sh', 'tg.sh']);
  // sin el plugin de Telegram no entra, y se saca si estaba
  d = mod.decide(list, { env: {}, integ: integOk, profile: { state: 'ok' }, minimalIds, platform: 'posix', has: () => false });
  assert.ok(!names(d).includes('tg.sh') && d.known.includes('@tcg:tg.sh'));
  assert.ok(!names(d).includes('engram.sh') && d.known.includes('@tcg:engram.sh'), 'engram apagado y legible: se saca');
  // configuración rota y sin la variable: engram queda como estaba
  d = mod.decide(list, { env: {}, integ: { state: 'rota', values: {} }, profile: { state: 'ok' }, minimalIds, platform: 'posix', has: () => true });
  assert.ok(!d.known.includes('@tcg:engram.sh'));
});

// ── el Node propio del arnés en el comando de cada hook .js ───────────────────────────────────────────
const HN = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'harness-node.js'));
const NODE_VERSION = HN.readList(ROOT).list.version;
/**
 * El Node del arnés de juguete en `<casa>/node/`: una versión con un `bin/node` (o `node.exe`) que es un GUION que dice
 * la versión de la lista y si no llama al node real por su ruta absoluta —nunca un enlace a un binario real— y el enlace
 * `current`. Devuelve la ruta del binario por `current`.
 */
function fakeHarnessNode(casa, { windows = false, version = NODE_VERSION } = {}) {
  // En Windows el aplicador lanza `current\node.exe` y Windows no lanza un guion como .exe: el de juguete es la copia del
  // node.exe real, que dice su versión verdadera (como harness-node.test.sh). Una versión inventada no se puede fingir.
  if (EN_WINDOWS) {
    // pedir otra versión o la forma de Windows simulada acá sería recibir en silencio el node.exe real y salir verde
    if (version !== NODE_VERSION || windows) throw new Error('fakeHarnessNode: en Windows no se puede fingir otra versión ni la forma simulada; saltear el caso con su motivo');
    const v = path.join(casa, 'node', 'versions', process.version);
    fs.mkdirSync(v, { recursive: true });
    fs.copyFileSync(process.execPath, path.join(v, 'node.exe'));
    quitarCurrent(casa);
    fs.symlinkSync(v, path.join(casa, 'node', 'current'), 'junction');
    return path.join(casa, 'node', 'current', 'node.exe');
  }
  const v = path.join(casa, 'node', 'versions', version);
  const bin = windows ? path.join(v, 'node.exe') : path.join(v, 'bin', 'node');
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${version}"; exit 0; fi\nexec "${process.execPath}" "$@"\n`);
  fs.chmodSync(bin, 0o755);
  quitarCurrent(casa);
  fs.symlinkSync(v, path.join(casa, 'node', 'current'), 'dir');
  return windows ? path.join(casa, 'node', 'current', 'node.exe') : path.join(casa, 'node', 'current', 'bin', 'node');
}
/** Saca el enlace `current` sin tocar la carpeta a la que apunta (en Windows es una unión). */
function quitarCurrent(casa) {
  const c = path.join(casa, 'node', 'current');
  try { fs.unlinkSync(c); } catch (_) { try { fs.rmdirSync(c); } catch (__) { /* no había */ } }
}
/** En Windows el aplicador escribe las rutas con barras normales. */
const conBarras = (p) => (EN_WINDOWS ? String(p).replace(/\\/g, '/') : p);
const FLOOR_JS = path.join(ROOT, 'scripts', 'lib', 'node-floor.js');
/** El comienzo del comando de un hook .js con el Node del arnés `bin`, en Windows: su ruta sola si se puede escribir en
 *  un comando, o el piso de Node si no (una carpeta con espacio o con `$`). Lo decide `formFor`, medido aparte. */
// `espera` dice cuál de las dos formas mide el caso: sin decirlo, una carpeta que no se puede escribir haría pasar el
// caso comparando el piso contra el piso, sin medir la forma propia del Node del arnés.
const comienzoEnWindows = (bin, espera = 'own') => {
  const f = HN.formFor(bin, 'win32');
  assert.strictEqual(f.form === 'path' ? 'path' : 'own', espera, `la carpeta del laboratorio no da la forma que este caso mide: ${bin} (${f.reason || f.form})`);
  return f.form === 'path' ? `node "${conBarras(FLOOR_JS)}" ` : `${f.prefix} `;
};

test('T16 ApplyHooks_NodeDelArnes_FormaDelComando @story-8.39 @ac-5 — T13 de la 8.115 @story-8.115', (t) => {
  const list = LIST_OF([H('Stop', '', '@tcg:s.js'), H('PreToolUse', 'Bash', '@tcg:b.sh')]);
  const cases = [
    { name: 'casa simple', dir: 'casa', want: (bin) => `${bin} ` },
    { name: 'casa con espacios', dir: 'mi casa', want: (bin) => `"${bin}" ` },
    // la ruta no se puede escribir en un comando: va por el piso de Node, que lanza el del arnés sin pasar por un shell
    { name: 'casa con $', dir: 'ca$a', want: () => `node "${path.join(ROOT, 'scripts', 'lib', 'node-floor.js')}" ` },
  ];
  for (const c of cases) {
    const L = lab(t, { list, files: ['@tcg:s.js', '@tcg:b.sh'], settings: { hooks: {} } });
    const casa = path.join(L.base, c.dir, '.tycon');
    const bin = fakeHarnessNode(casa);
    const env = { TYCON_HOME: casa, TYCON_HARNESS_SHARED_DONE: '1' };
    const r = run(L, [], env);
    assert.strictEqual(r.status, 0, r.stderr);
    const stop = commandsOf(settingsOf(L), 'Stop');
    const comienzo = EN_WINDOWS ? comienzoEnWindows(bin, c.name === 'casa simple' ? 'own' : 'path') : c.want(bin);
    assert.deepStrictEqual(stop, [`${comienzo}"${conBarras(L.abs('@tcg:s.js'))}"`], `${c.name}: la forma del .js`);
    // en Windows, con el Node del arnés escrito por su ruta, un `.sh` va por el lanzador; si no, con `bash`, como en Mac
    const antesDelSh = EN_WINDOWS && c.name === 'casa simple' ? `${comienzo}"${conBarras(RUN_SH)}"` : 'bash';
    assert.deepStrictEqual(commandsOf(settingsOf(L), 'PreToolUse'), [`${antesDelSh} "${conBarras(L.abs('@tcg:b.sh'))}"`], `${c.name}: la forma del .sh`);
    // el instalador corrido suelto otra vez (sin harness.js ni TYCON_NODE_BIN): la misma forma, nada que cambiar
    const h = sha(L.settingsPath);
    assert.strictEqual(run(L, [], env).status, 0);
    assert.strictEqual(sha(L.settingsPath), h, `${c.name}: una ejecución suelta no cambia la forma`);
  }
  // sin Node del arnés, o con uno por debajo del piso: por el piso de Node; apagado a propósito: `node`
  const floorJs = conBarras(FLOOR_JS);
  for (const [name, prep, extra, want] of [
    ['sin current', () => null, {}, (s) => `node "${floorJs}" "${s}"`],
    ['debajo del piso', (casa) => fakeHarnessNode(casa, { version: 'v1.0.0' }), {}, (s) => `node "${floorJs}" "${s}"`],
    ['apagado', (casa) => fakeHarnessNode(casa), { TYCON_HARNESS_NODE: '0' }, (s) => `node "${s}"`],
  ]) {
    // un Node que diga una versión por debajo del piso es un guion: en Windows no se puede lanzar (se mide en la Mac)
    if (EN_WINDOWS && name === 'debajo del piso') { t.diagnostic('salteado en Windows: debajo del piso necesita un binario que diga otra versión; se mide en la Mac'); continue; }
    const L = lab(t, { list, files: ['@tcg:s.js', '@tcg:b.sh'], settings: { hooks: {} } });
    const casa = path.join(L.base, 'casa', '.tycon');
    prep(casa);
    assert.strictEqual(run(L, [], { TYCON_HOME: casa, TYCON_HARNESS_SHARED_DONE: '1', ...extra }).status, 0);
    assert.deepStrictEqual(commandsOf(settingsOf(L), 'Stop'), [want(conBarras(L.abs('@tcg:s.js')))], `${name}`);
  }
  // Windows: la forma sin comillas sólo con la medición en verde y una ruta C:/ sin espacios
  const winBare = 'C:/Users/dev/.tycon/node/current/node.exe';
  assert.strictEqual(HN.formFor(winBare, 'win32').prefix, HN.WINDOWS_FORM.measured ? winBare : 'node');
  assert.strictEqual(HN.formFor('C:/Users/Nombre Apellido/.tycon/node/current/node.exe', 'win32').prefix, 'node', 'una carpeta con espacio: node (decisión 22)');
  // (en un Windows de verdad la carpeta temporal sí tiene letra de unidad: lo mide el caso de arriba)
  if (!EN_WINDOWS) {
    const L = lab(t, { list, files: ['@tcg:s.js'], settings: { hooks: {} } });
    const casa = path.join(L.base, 'casa', '.tycon');
    fakeHarnessNode(casa, { windows: true });
    const rw = run(L, ['--platform', 'windows'], { TYCON_HOME: casa });
    assert.strictEqual(rw.status, 0, rw.stderr);
    assert.match(commandsOf(settingsOf(L), 'Stop')[0], /^node "/, 'una carpeta sin letra de unidad no entra en la forma de Windows: node, y el hook se registra igual');
  }
});

test('T17 ApplyHooks_CambioDeForma_EnElLugarSinDuplicar @story-8.39 @ac-6 — T13 de la 8.115 @story-8.115', (t) => {
  const list = LIST_OF([H('PostToolUse', 'Edit|Write', '@tcg:p.js', { async: true })]);
  const L = lab(t, { list, files: ['@tcg:p.js', 'tycon-pipeline/scripts/on-edit.js'] });
  const casa = path.join(L.base, 'casa', '.tycon');
  const bin = fakeHarnessNode(casa);
  const before = { type: 'command', command: 'node "/ajeno/antes.js"' };
  const after = { type: 'command', command: 'bash "/ajeno/despues.sh"' };
  const write = (cmd) => fs.writeFileSync(L.settingsPath, JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [before, { type: 'command', command: cmd, async: true }, after, { type: 'command', command: `${conBarras(bin)} "${conBarras(L.abs('tycon-pipeline/scripts/on-edit.js'))}"` }] }] } }, null, 2) + '\n');
  // de `node` al Node del arnés
  write(`node "${conBarras(L.abs('@tcg:p.js'))}"`);
  let r = run(L, [], { TYCON_HOME: casa, TYCON_HARNESS_SHARED_DONE: '1' });
  assert.strictEqual(r.status, 0, r.stderr);
  let hooks = settingsOf(L).hooks.PostToolUse;
  assert.strictEqual(hooks.length, 1, 'un solo grupo');
  const conBin = `${EN_WINDOWS ? comienzoEnWindows(bin) : `${bin} `}"${conBarras(L.abs('@tcg:p.js'))}"`;
  assert.deepStrictEqual(hooks[0].hooks.map((h) => h.command), [before.command, conBin, after.command], 'misma posición, sin duplicar; el reemplazado (en la forma nueva) se fue');
  assert.strictEqual(hooks[0].hooks[1].async, true, 'el async queda');
  assert.match(r.report, /^REFORMED:1$/m, 'se informa como cambio de forma');
  assert.match(r.report, /superseded by H10 dispatcher/, 'el reemplazado se reconoce en la forma nueva');
  // y de vuelta: sin current, al piso de Node
  const viaFloor = `node "${conBarras(FLOOR_JS)}" "${conBarras(L.abs('@tcg:p.js'))}"`;
  quitarCurrent(casa);
  run(L, [], { TYCON_HOME: casa, TYCON_HARNESS_SHARED_DONE: '1' });
  hooks = settingsOf(L).hooks.PostToolUse;
  assert.deepStrictEqual(hooks[0].hooks.map((h) => h.command), [before.command, viaFloor, after.command], 'de vuelta al piso, en su lugar');
  assert.strictEqual(hooks[0].hooks[1].async, true);
  // la forma con comillas (una casa con espacios) también se reconoce
  const casa2 = path.join(L.base, 'mi casa', '.tycon');
  const bin2 = fakeHarnessNode(casa2);
  write(`"${conBarras(bin2)}" "${conBarras(L.abs('@tcg:p.js'))}"`);
  run(L, [], { TYCON_HOME: casa, TYCON_HARNESS_SHARED_DONE: '1' });
  assert.deepStrictEqual(settingsOf(L).hooks.PostToolUse[0].hooks.map((h) => h.command), [before.command, viaFloor, after.command], 'la forma con comillas pasa al piso en su lugar');
  // otro comando que empieza distinto (no un Node) no se toca
  assert.strictEqual(after.command, 'bash "/ajeno/despues.sh"');
});

// PRE_8_39_REF: el commit de `main` del público previo al Node propio del arnés en los hooks (fijo: si la base se moviera,
// ya traería ese cambio y la prueba compararía lo nuevo contra lo nuevo)
const PRE_8_39_REF = '105fa90';
/** El árbol de PRE_8_39_REF en una carpeta temporal (`git archive`: apply-hooks.js carga ./harness/ y no corre suelto), o
 *  null con la prueba SALTEADA y el motivo («no medido», nunca un verde) si el commit no está en este clon. */
function oldTree(t) {
  const has = spawnSync('git', ['-C', ROOT, 'cat-file', '-e', `${PRE_8_39_REF}^{commit}`], { encoding: 'utf8' });
  if (has.status !== 0) { t.skip(`NO MEDIDO: el commit ${PRE_8_39_REF} no está en la historia de este clon`); return null; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apply-hooks-old-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // `tar` corre en la carpeta de destino, sin recibirla como argumento: el tar de Git Bash toma `C:` de una ruta de
  // Windows por una máquina remota
  const archivo = spawnSync('git', ['-C', ROOT, 'archive', PRE_8_39_REF], { maxBuffer: 512 * 1024 * 1024 });
  assert.strictEqual(archivo.status, 0, String(archivo.stderr));
  const tar = spawnSync('tar', ['-x'], { cwd: dir, input: archivo.stdout, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.strictEqual(tar.status, 0, tar.stderr);
  return dir;
}

// T30: actualizar desde la versión anterior, con las piezas reales. El arnés viejo instaló los hooks con `node`; la
// actualización la corre el programa VIEJO con el aplicador NUEVO, sin Node del arnés todavía: quedan con `node`
// y sin duplicar; en el arranque siguiente el programa nuevo baja el Node (acá, el Node de juguete aparece) y el aplicador
// nuevo los pasa a la forma nueva, en su lugar.
test('T30 DesdeLaVersionAnterior_ElSegundoArranqueCambia @story-8.39 @ac-17 — T13 de la 8.115 @story-8.115', (t) => {
  const old = oldTree(t);
  if (!old) return;
  const list = LIST_OF([H('Stop', '', '@tcg:s.js'), H('PreToolUse', 'Bash', '@tcg:p.js')]);
  const L = lab(t, { list, files: ['@tcg:s.js', '@tcg:p.js'], settings: { hooks: {} } });
  const casa = path.join(L.base, 'casa', '.tycon');
  const env = { TYCON_HOME: casa, TYCON_HARNESS_SHARED_DONE: '1' };
  const runOld = () => spawnSync(process.execPath, [path.join(old, 'scripts', 'setup', 'apply-hooks.js'), '--settings', L.settingsPath, '--hooks-dir', L.hooksDir, '--skills', L.skills,
    '--list', L.listPath, '--effects', EFFECTS], { encoding: 'utf8', env: Object.assign({ PATH: process.env.PATH, HOME: L.home, USERPROFILE: L.home, TYCON_PROFILE: '0' }, env) });
  assert.strictEqual(runOld().status, 0, 'el arnés viejo instala');
  const all = () => ['Stop', 'PreToolUse'].flatMap((ev) => commandsOf(settingsOf(L), ev));
  assert.ok(all().every((c) => c.startsWith('node "')), 'el viejo: todos con node');
  // la actualización: el aplicador nuevo, sin Node del arnés todavía
  assert.strictEqual(run(L, [], env).status, 0);
  assert.deepStrictEqual(all().map((c) => c.split(' ')[0]), ['node', 'node'], 'tras la actualización, con node y sin duplicar');
  // el arranque siguiente: el Node del arnés está
  const bin = fakeHarnessNode(casa);
  const r = run(L, [], env);
  assert.strictEqual(r.status, 0, r.stderr);
  const comienzo = EN_WINDOWS ? comienzoEnWindows(bin) : `${bin} `;
  assert.deepStrictEqual(all(), [`${comienzo}"${conBarras(L.abs('@tcg:s.js'))}"`, `${comienzo}"${conBarras(L.abs('@tcg:p.js'))}"`], 'tras el arranque siguiente, en la forma nueva, uno por guion');
  assert.match(r.report, /^REFORMED:2$/m);
});

test('T18 ApplyHooks_FormaNueva_ElAplicadorViejoNoDuplica @story-8.39 @ac-18 — T13 de la 8.115 @story-8.115', (t) => {
  const old = oldTree(t);
  if (!old) return;
  const OLD_APPLY = path.join(old, 'scripts', 'setup', 'apply-hooks.js');
  const list = LIST_OF([H('Stop', '', '@tcg:s.js')]);
  const runOld = (L, args = []) => spawnSync(process.execPath, [OLD_APPLY, '--settings', L.settingsPath, '--hooks-dir', L.hooksDir, '--skills', L.skills,
    '--list', L.listPath, '--effects', EFFECTS, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: L.home, USERPROFILE: L.home, TYCON_PROFILE: '0', TYCON_HARNESS_SHARED_DONE: '1' } });
  let L;
  // las dos partes posix miden el aplicador viejo con un Node de juguete en `bin/node`: en Windows no hay esa forma (salteado en Windows con motivo; la parte de Windows, abajo, sí corre)
  if (!EN_WINDOWS) {
  // posix, sin comillas: el aplicador viejo lo reconoce (contiene `node "` y nombra el mismo archivo)
  L = lab(t, { list, files: ['@tcg:s.js'] });
  const bin = fakeHarnessNode(path.join(L.base, 'casa', '.tycon'));
  fs.writeFileSync(L.settingsPath, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `${bin} "${L.abs('@tcg:s.js')}"` }] }] } }, null, 2) + '\n');
  assert.strictEqual(runOld(L).status, 0);
  assert.strictEqual(commandsOf(settingsOf(L), 'Stop').length, 1, 'posix sin comillas: cero duplicados con el aplicador viejo');
  // posix, con comillas: el duplicado declarado
  L = lab(t, { list, files: ['@tcg:s.js'] });
  const bin2 = fakeHarnessNode(path.join(L.base, 'mi casa', '.tycon'));
  fs.writeFileSync(L.settingsPath, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `"${bin2}" "${L.abs('@tcg:s.js')}"` }] }] } }, null, 2) + '\n');
  assert.strictEqual(runOld(L).status, 0);
  assert.strictEqual(commandsOf(settingsOf(L), 'Stop').length, 2, 'posix con comillas: el aplicador viejo lo duplica (declarado en la story, riesgo 3)');
  }
  // windows: invokesRepoPath de antes acepta cualquier intérprete
  L = lab(t, { list, files: ['@tcg:s.js'] });
  const fwd = (p) => p.replace(/\\/g, '/');
  fs.writeFileSync(L.settingsPath, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `C:/Users/dev/.tycon/node/current/node.exe "${fwd(L.abs('@tcg:s.js'))}"` }] }] } }, null, 2) + '\n');
  assert.strictEqual(runOld(L, ['--platform', 'windows']).status, 0);
  assert.strictEqual(commandsOf(settingsOf(L), 'Stop').length, 1, 'windows: cero duplicados con el aplicador viejo');
});

// ── el Node del arnés, siempre ───────────────────────────────────────────────────────────────────────────────────────
/** Un Node del arnés de juguete en la HOME del laboratorio: el Node que corre las pruebas. */
function withHarnessNode(L) {
  // en Windows, `current\node.exe`: la copia del node.exe real, que Windows sí lanza. En el resto, un enlace: un Node que
  // carga su librería aparte (el de Homebrew, `@rpath/libnode.*.dylib`) no arranca copiado a otra carpeta
  const bin = EN_WINDOWS ? path.join(L.home, '.tycon', 'node', 'current', 'node.exe') : path.join(L.home, '.tycon', 'node', 'current', 'bin', 'node');
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  if (EN_WINDOWS) fs.copyFileSync(process.execPath, bin);
  else fs.symlinkSync(process.execPath, bin);
  return bin;
}
const FLOOR = path.join(ROOT, 'scripts', 'lib', 'node-floor.js');
const RUN_SH = path.join(ROOT, 'scripts', 'lib', 'run-sh-hook.js');
const LIST_A = () => LIST_OF([
  H('PreToolUse', 'Bash|PowerShell', 'tycon-pipeline/scripts/freno.js', { effect: 'blocks' }),
  H('PostToolUse', 'Edit|Write', 'tycon-pipeline/scripts/anota.js'),
  H('Stop', '', 'tycon-pipeline/scripts/cierre.js', { effect: 'blocks' }),
]);
const FILES_A = ['tycon-pipeline/scripts/freno.js', 'tycon-pipeline/scripts/anota.js', 'tycon-pipeline/scripts/cierre.js'];

const PLATAFORMA = EN_WINDOWS ? 'windows' : 'posix';
/** El comienzo del comando de un hook .js con el Node del arnés de la HOME de juguete. */
const conElDelArnes = (bin) => (EN_WINDOWS ? comienzoEnWindows(bin) : `${bin} `);

test('T1 ApplyHooks_ConNodeDelArnes_DesdeLaInstalacion @story-8.93 @ac-1 — T13 de la 8.115 @story-8.115', (t) => {
  const L = lab(t, { list: LIST_A(), files: FILES_A, settings: {} });
  const bin = withHarnessNode(L);
  const r = run(L, ['--platform', PLATAFORMA]);
  assert.strictEqual(r.status, 0, r.stderr);
  const s = settingsOf(L);
  const all = ['PreToolUse', 'PostToolUse', 'Stop'].flatMap((ev) => commandsOf(s, ev));
  assert.strictEqual(all.length, 3);
  for (const c of all) assert.ok(c.startsWith(`${conElDelArnes(bin)}"`), `con la ruta absoluta del Node del arnés: ${c}`);
  assert.doesNotMatch(r.stderr, /piso de Node/, 'con el Node del arnés no hay aviso rojo');
});

test('T2 ApplyHooks_SinNodeDelArnes_LanzadorYLineaRoja @story-8.93 @ac-2', (t) => {
  for (const platform of ['posix', 'windows']) {
    const L = lab(t, { list: LIST_A(), files: FILES_A, settings: {} });
    const r = run(L, ['--platform', platform]);
    assert.strictEqual(r.status, 0, r.stderr);
    const fl = conBarras(FLOOR);
    const ab = (spec) => conBarras(L.abs(spec));
    const s = settingsOf(L);
    // en Windows el freno va además por el lanzador con --gate: niega en JSON con 0
    const via = platform === 'windows' ? ` "${RUN_SH.replace(/\\/g, '/')}" --gate` : '';
    assert.deepStrictEqual(commandsOf(s, 'PreToolUse'), [`node "${fl}" --gate${via} "${ab('tycon-pipeline/scripts/freno.js')}"`], `${platform}: el freno antes de una herramienta, por el piso y cerrado`);
    assert.deepStrictEqual(commandsOf(s, 'PostToolUse'), [`node "${fl}" "${ab('tycon-pipeline/scripts/anota.js')}"`], `${platform}: un hook que no frena, por el piso`);
    assert.deepStrictEqual(commandsOf(s, 'Stop'), [`node "${fl}" "${ab('tycon-pipeline/scripts/cierre.js')}"`], `${platform}: un Stop no falla cerrado`);
    assert.match(r.stderr, /✗ tycon: los hooks \.js quedan por el piso de Node: sin Node del arnés \(.+\): corré `.+install-tycon-hooks\.(sh|ps1)/);
    assert.doesNotMatch(r.stderr + r.stdout + r.report, /próximo arranque/);
    // una segunda corrida reconoce el mismo hook en la forma del piso: no duplica
    assert.strictEqual(run(L, ['--platform', platform]).status, 0);
    assert.strictEqual(commandsOf(settingsOf(L), 'PreToolUse').length, 1, `${platform}: sin duplicados`);
  }
});

test('T3 ApplyHooks_RutaVieja_SeReArraiga @story-8.93 @ac-3', (t) => {
  for (const platform of ['posix', 'windows']) {
    const L = lab(t, { list: LIST_A(), files: FILES_A });
    const dead = platform === 'windows'
      ? 'C:/Users/dev/.tycon/versions/2026.10.20.36/skills/tycon-pipeline/scripts/anota.js'
      : path.join(L.base, '.tycon', 'versions', '2026.10.20.36', 'skills', 'tycon-pipeline', 'scripts', 'anota.js');
    fs.writeFileSync(L.settingsPath, JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: `node "${dead}"` }] }] } }, null, 2) + '\n');
    const r = run(L, ['--platform', platform]);
    assert.strictEqual(r.status, 0, r.stderr);
    const cmds = commandsOf(settingsOf(L), 'PostToolUse');
    const live = conBarras(L.abs('tycon-pipeline/scripts/anota.js'));
    assert.strictEqual(cmds.length, 1, `${platform}: uno solo, no el muerto al lado del nuevo: ${JSON.stringify(cmds)}`);
    assert.ok(cmds[0].endsWith(`"${live}"`), `${platform}: la ruta estable: ${cmds[0]}`);
    assert.ok(!cmds[0].includes('2026.10.20.36'), `${platform}: la carpeta borrada no queda`);
    // la muerta al lado de la viva (lo que dejaba el aplicador anterior), en los dos órdenes: queda una sola, la viva
    for (const order of [[dead, live], [live, dead]]) {
      fs.writeFileSync(L.settingsPath, JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: order.map((p) => ({ type: 'command', command: `node "${p}"` })) }] } }, null, 2) + '\n');
      assert.strictEqual(run(L, ['--platform', platform]).status, 0);
      const two = commandsOf(settingsOf(L), 'PostToolUse');
      assert.strictEqual(two.length, 1, `${platform} ${order[0] === dead ? 'muerta primero' : 'viva primero'}: ${JSON.stringify(two)}`);
      assert.ok(two[0].endsWith(`"${live}"`));
    }
  }
});

test('T3 ApplyHooks_TrasladadoDeMatcherChico_RutaYFormaBien @story-8.93 @ac-3', (t) => {
  // un hook escrito con un matcher más chico se traslada al de la lista: sale con su guion (nunca «undefined») y en la
  // forma que corresponde; con la ruta muerta, en la estable
  for (const withNode of [false, true]) {
    const L = lab(t, { list: LIST_A(), files: FILES_A });
    if (withNode) withHarnessNode(L);
    const dead = path.join(L.base, '.tycon', 'versions', 'vieja', 'skills', 'tycon-pipeline', 'scripts', 'anota.js');
    fs.writeFileSync(L.settingsPath, JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: `node "${dead}"` }] }] } }, null, 2) + '\n');
    const r = run(L, ['--platform', 'posix']);
    assert.strictEqual(r.status, 0, r.stderr);
    const cmds = commandsOf(settingsOf(L), 'PostToolUse');
    assert.strictEqual(cmds.length, 1, JSON.stringify(cmds));
    assert.ok(!cmds[0].includes('undefined'), cmds[0]);
    assert.ok(cmds[0].endsWith(`"${conBarras(L.abs('tycon-pipeline/scripts/anota.js'))}"`), cmds[0]);
  }
});

test('T5 Update_ListaMasNuevaQueElNodeBajado_HooksConElDelArnes @story-8.93 @ac-3', { skip: process.platform === 'win32' && 'necesita un Node que diga otra versión que la de la lista, y en Windows el Node de juguete es la copia del real (dice la suya): es la misma lógica en todos los sistemas, se mide en la Mac' }, (t) => {
  // La actualización trae una lista con otra versión y la bajada todavía no corrió: el Node que está sirve igual
  // (camino del «0 de 43 hooks usan el Node del arnés»).
  const HN = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'harness-node.js'));
  const L = lab(t, { list: LIST_A(), files: FILES_A, settings: {} });
  // el Node de juguete contesta una versión que no es la de la lista, sea cual sea el Node que corre la prueba
  const bin = withHarnessNode(L);
  // es un enlace al Node real: se saca antes de escribir, o se escribiría sobre el Node de la máquina
  fs.unlinkSync(bin);
  fs.writeFileSync(bin, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo v99.0.0; exit 0; fi\nexec "${process.execPath}" "$@"\n`, { mode: 0o755 });
  const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'production', 'node-official.json'), 'utf8'));
  assert.notStrictEqual(list.version, 'v99.0.0', 'la prueba necesita una lista con otra versión que el Node de juguete');
  const interp = HN.interpreter({ env: { ...fakeHomeEnv(L.home), TYCON_HOME: path.join(L.home, '.tycon') }, platform: 'darwin' });
  assert.strictEqual(interp.present, true, interp.reason);
  assert.strictEqual(interp.own, true, interp.reason);
  assert.match(interp.reason, /se usa igual hasta la próxima bajada/);
  const r = run(L, ['--platform', 'posix']);
  assert.strictEqual(r.status, 0, r.stderr);
  for (const c of commandsOf(settingsOf(L), 'PreToolUse')) assert.ok(c.startsWith(`${bin} "`), c);
});

test('T43 ApplyHooks_MacSoloCambiaNodePelado @story-8.93 @ac-21 — T13 de la 8.115 @story-8.115', (t) => {
  // En una máquina ya aplicada, la única línea que cambia es la que quedó con `node` pelado; el resto, y un hook ajeno, igual.
  const L = lab(t, { list: LIST_A(), files: FILES_A });
  const bin = withHarnessNode(L);
  const anotaJs = conBarras(L.abs('tycon-pipeline/scripts/anota.js'));
  fs.writeFileSync(L.settingsPath, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo de-la-persona' }] }] }, model: 'el de la persona' }, null, 2) + '\n');
  assert.strictEqual(run(L, ['--platform', PLATAFORMA]).status, 0, 'la primera aplicación');
  // la máquina aplicada, con un comando que quedó con `node` pelado
  const antes = settingsOf(L);
  const pelado = `node "${anotaJs}"`;
  const anota = antes.hooks.PostToolUse.flatMap((g) => g.hooks).find((h) => h.command.endsWith(`"${anotaJs}"`));
  assert.ok(anota && anota.command.startsWith(`${conElDelArnes(bin)}"`), JSON.stringify(antes.hooks.PostToolUse));
  anota.command = pelado;
  fs.writeFileSync(L.settingsPath, JSON.stringify(antes, null, 2) + '\n');
  const r = run(L, ['--platform', PLATAFORMA]);
  assert.strictEqual(r.status, 0, r.stderr);
  const esperado = JSON.parse(JSON.stringify(antes));
  esperado.hooks.PostToolUse.flatMap((g) => g.hooks).find((h) => h.command === pelado).command = `${conElDelArnes(bin)}"${anotaJs}"`;
  assert.deepStrictEqual(settingsOf(L), esperado, 'sólo el comando con `node` pelado cambia');
  assert.ok(settingsOf(L).hooks.Stop.flatMap((g) => g.hooks).some((h) => h.command === 'echo de-la-persona'), 'el hook de la persona sigue');
});

test('T1 Codex_SinNodeDelArnes_PisoConGateYBarrasNormales @story-8.93 @ac-1', () => {
  const C = require(path.join(ROOT, 'build', 'deploy-codex-hooks.js'));
  const gate = 'tycon-pipeline/scripts/on-pre-commit.js';
  const frag = { hooks: {
    PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `node \${SKILLS}/${gate}` }] }],
    Stop: [{ hooks: [{ type: 'command', command: `node \${SKILLS}/${gate}` }] }],
  } };
  const floorFwd = path.join(ROOT, 'scripts', 'lib', 'node-floor.js').replace(/\\/g, '/');
  // sin Node del arnés: el piso, con --gate sólo en el freno antes de una herramienta
  const out = C.substitute(frag, ROOT, 'C:\\Users\\dev\\skills', { interp: { prefix: 'node', own: false, switch: 'on' } });
  const pre = out.hooks.PreToolUse[0].hooks[0].command;
  const stop = out.hooks.Stop[0].hooks[0].command;
  assert.ok(pre.startsWith(`node ${floorFwd} --gate `), pre);
  assert.ok(stop.startsWith(`node ${floorFwd} `) && !stop.includes('--gate'), stop);
  // la forma del piso, escrita desde otro árbol de Windows (barras invertidas), se reconoce como del arnés: no se duplica
  const formas = C.plantillas(frag);
  const otra = `node C:\\Users\\dev\\copia\\harness\\scripts\\lib\\node-floor.js --gate C:\\Users\\dev\\copia\\skills/${gate}`;
  assert.ok(formas.some((re) => re.test(otra)), 'la forma del piso de otro árbol de Windows es del arnés');
  assert.ok(formas.some((re) => re.test(stop)), 'y la que acaba de escribir también');
  // lo recién escrito, visto por un despliegue desde otro árbol, se reemplaza y no se suma; el gancho del dev queda. En
  // Windows el freno va por el lanzador, y se reconoce por él
  for (const platform of ['darwin', 'win32']) {
    const interp = { prefix: 'node', own: false, switch: 'on' };
    const written = C.substitute(frag, ROOT, 'C:/Users/dev/skills', { interp, platform });
    assert.strictEqual(written.hooks.PreToolUse[0].hooks[0].command.includes('run-sh-hook.js'), platform === 'win32', `${platform}, la vara: el lanzador, sólo en Windows`);
    written.hooks.PreToolUse.push({ matcher: 'Bash', hooks: [{ type: 'command', command: 'node C:/del-dev/propio.js' }] });
    const next = C.substitute(frag, 'C:/otra/harness', 'C:/otra/skills', { interp, platform });
    const merged = C.merge(written, next, 'C:/otra/harness', 'C:/otra/skills', formas);
    assert.deepStrictEqual(commandsOf(merged, 'PreToolUse'), ['node C:/del-dev/propio.js', ...commandsOf(next, 'PreToolUse')], `${platform}: el freno, una sola vez`);
    assert.deepStrictEqual(commandsOf(merged, 'Stop'), commandsOf(next, 'Stop'), `${platform}: el del cierre, una sola vez`);
  }
  // con el Node del arnés, ese Node; apagado a propósito, `node`. En Windows, un freno va además por el lanzador
  for (const [platform, via] of [['darwin', ''], ['win32', '/t/scripts/lib/run-sh-hook.js --gate ']]) {
    for (const interp of [{ prefix: '/h/node', own: true, switch: 'on' }, { prefix: 'node', own: false, switch: 'off' }]) {
      const out = C.substitute(frag, '/t', '/s', { interp, platform });
      assert.deepStrictEqual(commandsOf(out, 'PreToolUse'), [`${interp.prefix} ${via}/s/${gate}`], `${platform}, ${interp.prefix}: el freno`);
      assert.deepStrictEqual(commandsOf(out, 'Stop'), [`${interp.prefix} /s/${gate}`], `${platform}, ${interp.prefix}: el del cierre`);
    }
  }
});

test('T2 Doctor_HooksPorElPiso_CuentanComoProblema @story-8.93 @ac-2', (t) => {
  const HN = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'harness-node.js'));
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-893-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const s = path.join(base, 'settings.json');
  const floorJs = path.join(ROOT, 'scripts', 'lib', 'node-floor.js');
  fs.writeFileSync(s, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `node "${floorJs}" "${path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'on-edit.js')}"` }] }] } }));
  const n = HN.countHooks(s, { own: true, prefix: '/h/node' });
  assert.strictEqual(n.own, 0, 'un hook por el piso no cuenta como con el Node del arnés');
  assert.ok(n.path_node + n.other >= 1, `cuenta como problema: ${JSON.stringify(n)}`);
});

test('T11 HooksList_CadaFrenoDeclarado @story-8.93 @ac-5', () => {
  // cada hook antes de una herramienta cuyo guion puede salir 2 se declara `effect: blocks`: es lo que el aplicador lee
  // para registrarlo con `--gate` cuando el arnés no tiene Node propio
  const list = JSON.parse(fs.readFileSync(LIST, 'utf8'));
  const sinMarca = [];
  for (const h of list.hooks.filter((x) => x.event === 'PreToolUse' && x.spec.endsWith('.js'))) {
    const file = h.spec.startsWith('@tcg:') ? path.join(ROOT, 'scripts', 'hooks', h.spec.slice(5)) : path.join(ROOT, 'skills', h.spec);
    // un freno que la lista nombra y no está es un rojo, no un salteo: se movió o se renombró sin la lista
    if (!fs.existsSync(file)) { sinMarca.push(`${h.spec}: la lista lo nombra y no está`); continue; }
    const text = fs.readFileSync(file, 'utf8');
    if (/process\.exit\(\s*2\s*\)|exitCode\s*=\s*2|"decision"\s*:\s*"block"|permissionDecision['"]?\s*:\s*['"]deny/.test(text) && h.effect !== 'blocks') sinMarca.push(h.spec);
  }
  assert.deepStrictEqual(sinMarca, [], 'cada freno lleva effect: blocks');
});

test('T4 Health_ScriptDelHookInexistente_Rojo @story-8.93 @ac-3', (t) => {
  const HL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'health.js'));
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'health-893-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const settings = path.join(base, 'settings.json');
  const dead = path.join(base, '.tycon', 'versions', '2026.10.20.36', 'skills', 'tycon-pipeline', 'scripts', 'on-prompt.js');
  const alive = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'on-edit.js');
  const foreign = path.join(base, 'mis-hooks', 'no-existe.js');
  fs.writeFileSync(settings, JSON.stringify({ hooks: {
    UserPromptSubmit: [{ hooks: [{ type: 'command', command: `node "${dead}"` }] }],
    PostToolUse: [{ hooks: [{ type: 'command', command: `node "${alive}"` }, { type: 'command', command: `node "${foreign}"` }] }],
  } }));
  const r = HL.check({ home: base, env: Object.assign({}, process.env, { TYCON_SETTINGS_PATH: settings }), platform: process.platform }, { tree: ROOT, report: [], applierOut: '' });
  const ours = r.failures.filter((f) => f.includes('apunta a un guion que no existe'));
  assert.strictEqual(ours.length, 1, JSON.stringify(r.failures));
  assert.match(ours[0], /UserPromptSubmit.*2026\.10\.20\.36/);
  // la forma del piso con el piso muerto: también rojo; una ruta que expande el shell: aviso, no falla
  const deadFloor = path.join(base, '.tycon', 'versions', 'vieja', 'scripts', 'lib', 'node-floor.js');
  // el nombre corto de Windows trae un `~` en el medio: es literal, se mira; sólo el del principio lo expande el shell
  const deadShort = path.join(base, 'USUARI~1', '.tycon', 'versions', 'corta', 'skills', 'tycon-pipeline', 'scripts', 'on-stop.js');
  fs.writeFileSync(settings, JSON.stringify({ hooks: {
    Stop: [{ hooks: [{ type: 'command', command: `node "${deadFloor}" "${alive}"` }] }],
    PreToolUse: [{ hooks: [{ type: 'command', command: 'node "$HOME/.tycon/harness/skills/tycon-pipeline/scripts/on-edit.js"' }] }],
    SessionStart: [{ hooks: [{ type: 'command', command: `node "${deadShort}"` }, { type: 'command', command: 'node "~/.tycon/harness/skills/tycon-pipeline/scripts/on-edit.js"' }] }],
  } }));
  const r2 = HL.check({ home: base, env: Object.assign({}, process.env, { TYCON_SETTINGS_PATH: settings }), platform: process.platform }, { tree: ROOT, report: [], applierOut: '' });
  assert.ok(r2.failures.some((f) => f.includes('node-floor.js') && f.includes('no existe')), JSON.stringify(r2.failures));
  assert.ok(!r2.failures.some((f) => f.includes('$HOME')), 'una ruta con $HOME no es una falla');
  assert.ok(r2.warnings.some((w) => w.includes('$HOME') && w.includes('la expande el shell')));
  assert.ok(r2.failures.some((f) => f.includes('USUARI~1') && f.includes('no existe')), `un ~ en el medio se mira: ${JSON.stringify(r2.failures)}`);
  assert.ok(r2.warnings.some((w) => w.includes('~/.tycon') && w.includes('la expande el shell')), 'un ~ al principio lo expande el shell');
});

// Instalar y actualizar, por la forma con enlaces: `~/.tycon/harness` apunta a la carpeta numerada, y el aplicador se lanza
// con la ruta numerada, que es la que resuelve Node. Medido en Windows: 50 ganchos quedaban en la versión de la instalación
// después de actualizar y de correr el aplicador, y el freno tomaba por ajenos a los del cuadro.
// 🔴 Falla con: un aplicador que deja una ruta numerada porque su archivo sigue en el disco.
function maquinaConVersiones(t) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'apply-hooks-versiones-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const propia = path.join(home, '.tycon');
  const version = (v) => {
    const raiz = path.join(propia, 'versions', v);
    for (const f of ['wait-notice.js', 'session-state.js', 'safety-guard-pre.sh']) {
      fs.mkdirSync(path.join(raiz, 'scripts', 'hooks'), { recursive: true });
      fs.writeFileSync(path.join(raiz, 'scripts', 'hooks', f), '// gancho de juguete\n');
    }
    return raiz;
  };
  const enlace = path.join(propia, 'harness');
  const skills = path.join(base, 'skills');
  fs.mkdirSync(skills, { recursive: true });
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const listPath = path.join(base, 'hooks-list.json');
  fs.writeFileSync(listPath, JSON.stringify({ __doc: 'prueba', hooks: [
    H('PreToolUse', 'AskUserQuestion', '@tcg:wait-notice.js'), H('PreToolUse', 'AskUserQuestion', '@tcg:session-state.js'), H('PreToolUse', 'Bash', '@tcg:safety-guard-pre.sh'),
  ], superseded: [], legacy_files: [], known_specs: [] }, null, 2));
  const settingsPath = path.join(home, '.claude', 'settings.json');
  const apuntar = (raiz) => {
    if (fs.existsSync(enlace)) fs.unlinkSync(enlace);
    fs.symlinkSync(raiz, enlace);
  };
  const aplicar = (raiz, platform) => spawnSync(process.execPath, [APPLY, '--settings', settingsPath, '--hooks-dir', path.join(raiz, 'scripts', 'hooks'), '--skills', skills,
    '--list', listPath, '--effects', EFFECTS, '--platform', platform], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TYCON_PROFILE: '0', TYCON_NO_NIGHTLY_EXAM: '1', TYCON_HARNESS_SHARED_DONE: '1' } });
  const comandos = () => Object.values(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).hooks).flat().flatMap((g) => g.hooks.map((h) => h.command));
  return { home, version, apuntar, aplicar, comandos, settingsPath, skills, listPath };
}

// La forma de Mac y Linux también se mide en Windows: es la del instalador de consola corrido por Git Bash.
// 🔴 Falla con: en Windows, un comando con barras invertidas: los ganchos del arnés cuentan como ajenos.
test('ApplyHooks_InstalarYActualizar_LosGanchosNombranElEnlace', (t) => {
  const oa = require(path.join(ROOT, 'scripts', 'lib', 'owner-approvals.js'));
  for (const platform of ['posix', 'windows']) {
    const M = maquinaConVersiones(t);
    const vieja = M.version('2026.11.02.24');
    M.apuntar(vieja);
    let r = M.aplicar(vieja, platform);
    assert.strictEqual(r.status, 0, r.stderr);
    const linkDir = path.join(M.home, '.tycon', 'harness');
    assert.ok(M.comandos().length === 3 && M.comandos().every((c) => hasPath(c, linkDir) && !c.includes('versions')), `${platform}, al instalar: ${JSON.stringify(M.comandos())}`);
    const nueva = M.version('2026.11.02.29');
    M.apuntar(nueva);
    r = M.aplicar(nueva, platform);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(M.comandos().every((c) => hasPath(c, linkDir)), `${platform}, al actualizar: ${JSON.stringify(M.comandos())}`);
    assert.deepStrictEqual(oa.escuchasDelCuadro({ casa: M.home, cwd: path.join(M.home, 'proyecto'), administrada: path.join(M.home, 'no-hay') }).ajenos, []);
  }
});

// La configuración que quedó en una máquina ya instalada: rutas de una versión anterior que sigue en el disco, en `.js` y
// en `.sh`. Es la forma medida; sin sanarla, el dev corre los ganchos viejos y su click no vale.
test('ApplyHooks_RutasDeUnaVersionVieja_SeSanan', (t) => {
  const oa = require(path.join(ROOT, 'scripts', 'lib', 'owner-approvals.js'));
  for (const platform of ['posix', 'windows']) {
    const M = maquinaConVersiones(t);
    const vieja = M.version('2026.11.02.24');
    const nueva = M.version('2026.11.02.29');
    M.apuntar(nueva);
    const de = (raiz, n) => path.join(raiz, 'scripts', 'hooks', n).replace(/\\/g, '/');
    fs.writeFileSync(M.settingsPath, JSON.stringify({ hooks: { PreToolUse: [
      { matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: `node "${de(vieja, 'wait-notice.js')}"` }, { type: 'command', command: `node "${de(vieja, 'session-state.js')}"` }] },
      { matcher: 'Bash', hooks: [{ type: 'command', command: `bash "${de(vieja, 'safety-guard-pre.sh')}"` }] },
      { matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: 'node "/otro/lado/gancho-del-dev.js"' }] },
    ] } }, null, 2));
    const antes = oa.escuchasDelCuadro({ casa: M.home, cwd: path.join(M.home, 'proyecto'), administrada: path.join(M.home, 'no-hay') }).ajenos.map((a) => a.comando);
    assert.ok(antes.some((c) => c.includes('versions')), 'el control: antes de sanar, los del cuadro se toman por ajenos');
    const r = M.aplicar(nueva, platform);
    assert.strictEqual(r.status, 0, r.stderr);
    const c = M.comandos();
    assert.ok(c.filter((x) => hasPath(x, path.join(M.home, '.tycon', 'harness'))).length === 3, `${platform}: ${JSON.stringify(c)}`);
    assert.ok(!c.some((x) => x.includes('versions')), `${platform}, ninguna ruta numerada: ${JSON.stringify(c)}`);
    assert.ok(c.includes('node "/otro/lado/gancho-del-dev.js"'), 'el gancho del dev no se toca');
    assert.deepStrictEqual(oa.escuchasDelCuadro({ casa: M.home, cwd: path.join(M.home, 'proyecto'), administrada: path.join(M.home, 'no-hay') }).ajenos.map((a) => a.comando), ['node "/otro/lado/gancho-del-dev.js"'], 'el único ajeno es el del dev');
  }
});

// 🔴 Falla con: un enlace buscado sólo en la casa de la cuenta, que con TYCON_HOME deja la ruta numerada escrita.
test('ThroughLink_ConTyconHome_UsaElEnlaceDeEsaCasa', (t) => {
  const { throughLink } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tools.js'));
  const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'through-link-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const armar = (raiz) => {
    const hooks = path.join(raiz, 'versions', 'v2', 'scripts', 'hooks');
    fs.mkdirSync(hooks, { recursive: true });
    fs.mkdirSync(path.join(raiz, 'versions', 'v1'), { recursive: true });
    fs.symlinkSync(path.join(raiz, 'versions', 'v2'), path.join(raiz, 'harness'));
    return hooks;
  };
  const home = path.join(base, 'home');
  const hooks = armar(path.join(home, '.tycon'));
  const propia = path.join(base, 'otra-casa');
  const hooksPropia = armar(propia);
  assert.strictEqual(throughLink(hooks, home, {}), path.join(home, '.tycon', 'harness', 'scripts', 'hooks'));
  assert.strictEqual(throughLink(hooksPropia, home, { TYCON_HOME: propia }), path.join(propia, 'harness', 'scripts', 'hooks'));
  // una versión a la que el enlace no apunta, y una carpeta sin enlace, quedan como están
  assert.strictEqual(throughLink(path.join(home, '.tycon', 'versions', 'v1'), home, {}), path.join(home, '.tycon', 'versions', 'v1'));
  assert.strictEqual(throughLink(base, path.join(base, 'sin-enlace'), {}), base);
  // la versión escrita con otras mayúsculas, en un disco que no las distingue (Mac, Windows): también va por el enlace
  // (T-1783). En un disco que las distingue esa carpeta no existe: no se mide acá
  const otraCaja = path.join(home, '.tycon', 'versions', 'V2', 'scripts', 'hooks');
  if (fs.existsSync(otraCaja)) assert.strictEqual(throughLink(otraCaja, home, {}), path.join(home, '.tycon', 'harness', 'scripts', 'hooks'), 'la versión en otra caja va por el enlace');
});

// Sin Node propio del arnés, cada `.js` se registra por el piso de Node: si éste nombra la carpeta numerada, borrar esa
// versión deja muertos todos los ganchos. El aplicador se lanza desde la carpeta numerada, como lo hace un instalador.
// 🔴 Falla con: un piso que sale de la carpeta del aplicador sin pasar por el enlace, en la instalación o al sanar.
test('ApplyHooks_LanzadoDesdeLaCarpetaNumerada_ElPisoNombraElEnlace', (t) => {
  const M = maquinaConVersiones(t);
  const vieja = M.version('2026.11.02.24');
  const nueva = M.version('2026.11.02.29');
  for (const raiz of [vieja, nueva]) for (const d of ['setup', 'lib']) fs.cpSync(path.join(ROOT, 'scripts', d), path.join(raiz, 'scripts', d), { recursive: true });
  const aplicar = (raiz) => {
    const r = spawnSync(process.execPath, [path.join(raiz, 'scripts', 'setup', 'apply-hooks.js'), '--settings', M.settingsPath, '--hooks-dir', path.join(raiz, 'scripts', 'hooks'), '--skills', M.skills, '--list', M.listPath, '--effects', EFFECTS, '--platform', 'posix'],
      { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: M.home, USERPROFILE: M.home, TYCON_PROFILE: '0', TYCON_NO_NIGHTLY_EXAM: '1', TYCON_HARNESS_SHARED_DONE: '1' } });
    assert.strictEqual(r.status, 0, r.stderr);
  };
  M.apuntar(vieja);
  aplicar(vieja);
  const conPiso = M.comandos().filter((c) => c.includes('node-floor.js'));
  assert.strictEqual(conPiso.length, 2, `los dos .js van por el piso: ${JSON.stringify(M.comandos())}`);
  assert.ok(M.comandos().every((c) => !c.includes('versions')), `al instalar: ${JSON.stringify(M.comandos())}`);
  // un piso de la versión anterior ya escrito se sana al actualizar
  const f = path.join(vieja, 'scripts', 'lib', 'node-floor.js');
  const g = path.join(vieja, 'scripts', 'hooks', 'wait-notice.js');
  fs.writeFileSync(M.settingsPath, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: `node "${f}" "${g}"` }] }] } }, null, 2));
  M.apuntar(nueva);
  aplicar(nueva);
  assert.ok(M.comandos().every((c) => !c.includes('versions')), `al actualizar: ${JSON.stringify(M.comandos())}`);
});

// Una máquina con el lugar (~/.claude/tycon-harness) y sin el enlace de la casa propia (~/.tycon/harness). El aplicador
// corre desde la carpeta del clon y los ganchos ya nombran el lugar, como los deja `relocate`.
function placeOnlyMachine(t) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'apply-hooks-lugar-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const place = path.join(home, '.claude', 'tycon-harness');
  const settingsPath = path.join(home, '.claude', 'settings.json');
  const listPath = path.join(base, 'hooks-list.json');
  fs.writeFileSync(listPath, JSON.stringify(LIST_OF([
    H('PreToolUse', 'Edit|Write', '@tcg:freno.js', { effect: 'blocks', launcher: 'node-missing-launcher.sh' }),
    H('PreToolUse', 'Bash', '@tcg:freno.sh', { effect: 'blocks' }),
    H('Stop', '', '@tcg:aviso.js'),
  ])));
  const clone = (name) => {
    const root = path.join(base, name);
    for (const d of ['setup', 'lib']) fs.cpSync(path.join(ROOT, 'scripts', d), path.join(root, 'scripts', d), { recursive: true });
    fs.mkdirSync(path.join(root, 'scripts', 'hooks'), { recursive: true });
    fs.mkdirSync(path.join(root, 'skills'), { recursive: true });
    for (const f of ['freno.js', 'freno.sh', 'aviso.js', 'node-missing-launcher.sh']) fs.writeFileSync(path.join(root, 'scripts', 'hooks', f), '# de juguete\n');
    return root;
  };
  const point = (root) => {
    if (fs.lstatSync(place, { throwIfNoEntry: false })) fs.unlinkSync(place);
    fs.symlinkSync(root, place, 'junction');
  };
  const apply = (root, platform) => {
    const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'setup', 'apply-hooks.js'), '--settings', settingsPath, '--hooks-dir', path.join(root, 'scripts', 'hooks'), '--skills', path.join(root, 'skills'),
      '--list', listPath, '--effects', EFFECTS, '--platform', platform], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TYCON_PROFILE: '0', TYCON_NO_NIGHTLY_EXAM: '1', TYCON_HARNESS_SHARED_DONE: '1' } });
    assert.strictEqual(r.status, 0, r.stderr);
  };
  const read = () => JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  // cambia una carpeta por otra en todos los comandos, con la barra con que cada plataforma la escribe
  const edit = (change) => {
    const s = read();
    for (const g of Object.values(s.hooks).flat()) for (const h of g.hooks) h.command = change(h.command);
    fs.writeFileSync(settingsPath, JSON.stringify(s, null, 2));
  };
  const slash = (p) => p.replace(/\\/g, '/');
  const reroot = (from, to) => edit((c) => c.split(from).join(to).split(slash(from)).join(slash(to)));
  const commands = () => Object.values(read().hooks).flat().flatMap((g) => g.hooks.map((h) => h.command));
  // qué queda registrado, sin mirar por qué carpeta: evento, filtro y guion, en su orden
  const registered = () => Object.entries(read().hooks).flatMap(([ev, groups]) => groups.flatMap((g) => g.hooks.map((h) => `${ev}|${g.matcher || ''}|${path.basename(mod.scriptOf(h.command))}`)));
  return { base, place, clone, point, apply, edit, reroot, commands, registered };
}
const quotedOf = (c) => [...c.matchAll(/"([^"]+)"/g)].map((m) => m[1]);

// 🔴 Falla con: el lanzador o el piso de Node por la ruta real del clon mientras el guion va por el lugar.
for (const platform of ['windows', 'posix']) {
  test(`PlaceOnly_LanzadorYPiso_SalenPorElLugarDelGuion ${platform} @T-2080`, (t) => {
    const M = placeOnlyMachine(t);
    const root = M.clone('clon');
    M.point(root);
    M.apply(root, platform);
    const before = M.registered();
    assert.strictEqual(before.length, 3, `${platform}, la vara: los tres quedan registrados`);
    M.reroot(root, M.place);
    M.apply(root, platform);
    const cmds = M.commands();
    assert.ok(cmds.some((c) => c.includes('node-floor.js')), `${platform}, la vara: hay piso de Node`);
    if (platform === 'windows') assert.ok(cmds.some((c) => c.includes('run-sh-hook.js')), 'la vara: hay lanzador');
    for (const p of cmds.flatMap(quotedOf)) assert.ok(hasPath(p, M.place), `${platform}: por el lugar, no por el clon: ${p}`);
    assert.deepStrictEqual(M.registered(), before, `${platform}: los mismos ganchos, en el mismo orden`);
    M.apply(root, platform);
    assert.deepStrictEqual(M.commands(), cmds, `${platform}: otra vez, nada cambia`);
    // una línea a medias: el guion por el lugar y lo que va delante todavía por el clon
    const ahead = platform === 'windows' ? path.join('scripts', 'lib') : path.join('scripts', 'hooks', 'node-missing-launcher.sh');
    M.reroot(path.join(M.place, ahead), path.join(root, ahead));
    assert.notDeepStrictEqual(M.commands(), cmds, `${platform}, la vara: la línea quedó a medias`);
    M.apply(root, platform);
    assert.deepStrictEqual(M.commands(), cmds, `${platform}: la línea a medias se pone al día`);
    // una línea de antes del lanzador, con el guion por el lugar: el lanzador que se le suma va por el lugar
    if (platform === 'posix') {
      M.edit((c) => c.replace(/^bash "[^"]*node-missing-launcher\.sh" /, ''));
      assert.notDeepStrictEqual(M.commands(), cmds, 'la vara: la línea quedó sin lanzador');
      M.apply(root, platform);
      assert.deepStrictEqual(M.commands(), cmds, 'el lanzador que se suma va por el lugar');
    }
  });
}

// 🔴 Falla con: una ruta a la carpeta vieja en settings.json; el lanzador no arranca y el freno no frena.
for (const platform of ['windows', 'posix']) {
  test(`PlaceOnly_ElClonCambiaDeCarpeta_NingunaRutaALaVieja ${platform} @T-2080`, (t) => {
    const M = placeOnlyMachine(t);
    const old = M.clone('clon-viejo');
    M.point(old);
    M.apply(old, platform);
    const before = M.registered();
    M.reroot(old, M.place);
    M.apply(old, platform);
    const now = path.join(M.base, 'clon-nuevo');
    fs.renameSync(old, now);
    M.point(now);
    for (const p of M.commands().flatMap(quotedOf)) assert.ok(fs.existsSync(p), `${platform}, antes de reinstalar todo sigue llevando a un archivo: ${p}`);
    M.apply(now, platform);
    const cmds = M.commands();
    assert.ok(cmds.every((c) => !c.includes('clon-viejo')), `${platform}, después de reinstalar: ${JSON.stringify(cmds)}`);
    for (const p of cmds.flatMap(quotedOf)) assert.ok(fs.existsSync(p), `${platform}, después de reinstalar: ${p}`);
    assert.deepStrictEqual(M.registered(), before, `${platform}: los mismos ganchos, en el mismo orden`);
  });
}

// Con el Node del arnés un `.sh` también va por el lanzador, y la línea nueva y la ya escrita se arman por caminos
// distintos. Si por el árbol del guion el lanzador es OTRO archivo, o no está, queda el del aplicador.
// 🔴 Falla con: un lanzador elegido por parecido de ruta, sin mirar que sea el mismo archivo.
test('PlaceOnly_ElMismoArchivoOElDelAplicador @T-2080', (t) => {
  const M = placeOnlyMachine(t);
  const root = M.clone('clon');
  M.point(root);
  const listPath = path.join(M.base, 'dos.json');
  fs.writeFileSync(listPath, JSON.stringify(LIST_OF([H('PreToolUse', 'Edit|Write', '@tcg:freno.js', { effect: 'blocks' }), H('PreToolUse', 'Bash', '@tcg:freno.sh', { effect: 'blocks' })])));
  const list = mod.loadList(listPath);
  const d = mod.decide(list, { env: {}, integ: { state: 'ok', values: {} }, profile: { state: 'ok', value: 'full' }, minimalIds: new Set(), platform: 'windows', has: () => true });
  const slash = (p) => p.replace(/\\/g, '/');
  const launcherIn = (tree) => path.join(tree, 'scripts', 'lib', 'run-sh-hook.js');
  const apply = (s, tree) => {
    mod.applyToSettings(s, { list, decision: d, platform: 'windows', hooksDir: path.join(tree, 'scripts', 'hooks'), skills: path.join(tree, 'skills'), env: {}, check: false, settingsPath: path.join(M.base, 'no-se-escribe.json'), floor: null, runSh: launcherIn(root), interp: { own: true, prefix: 'C:/n/node.exe', switch: 'on' } });
    return commandsOf(s, 'PreToolUse');
  };
  const s = { hooks: {} };
  const fresh = apply(s, M.place);
  assert.strictEqual(fresh.length, 2);
  for (const c of fresh) assert.ok(c.includes(`"${slash(launcherIn(M.place))}" --gate`), `una línea nueva, por el lugar: ${c}`);
  assert.deepStrictEqual(apply(s, root), fresh, 'la ya escrita por el lugar queda igual al correr por el clon');
  const other = path.join(M.base, 'otro');
  fs.cpSync(root, other, { recursive: true });
  const own = `"${slash(launcherIn(root))}" --gate`;
  for (const c of apply({ hooks: {} }, other)) assert.ok(c.includes(own), `el lanzador de ese árbol es otro archivo: ${c}`);
  fs.rmSync(launcherIn(other));
  for (const c of apply({ hooks: {} }, other)) assert.ok(c.includes(own), `en ese árbol no hay lanzador: ${c}`);
});

test('T36 ApplyHooks_AsyncRewake_SeEscribeYNoSeRepite @story-8.183 @ac-7: asyncRewake y timeout quedan; dos veces no duplica; los demás no cambian', (t) => {
  const list = LIST_OF([
    H('SessionStart', '', '@tcg:vigila.js', { asyncRewake: true, timeout: 86400 }),
    H('Stop', '', '@tcg:vigila.js', { asyncRewake: true, timeout: 86400 }),
    H('Stop', '', '@tcg:otro.js'),
  ]);
  const L = lab(t, { list, files: ['@tcg:vigila.js', '@tcg:otro.js'], settings: { hooks: {} } });
  const r = run(L, [], { TYCON_HARNESS_SHARED_DONE: '1' });
  assert.strictEqual(r.status, 0, r.stderr);
  const once = settingsOf(L);
  const hooksOf = (s, ev) => (s.hooks[ev] || []).flatMap((e) => e.hooks || []);
  const watch = (ev) => hooksOf(once, ev).filter((h) => h.command.includes('vigila.js'));
  for (const ev of ['SessionStart', 'Stop']) {
    assert.strictEqual(watch(ev).length, 1, `${ev}: uno solo`);
    assert.strictEqual(watch(ev)[0].asyncRewake, true);
    assert.strictEqual(watch(ev)[0].timeout, 86400);
  }
  const other = hooksOf(once, 'Stop').find((h) => h.command.includes('otro.js'));
  assert.strictEqual(other.asyncRewake, undefined, 'el otro no se toca');
  assert.strictEqual(other.timeout, undefined);
  // una segunda vez no cambia nada; uno registrado con otro plazo se pone al día en su lugar
  assert.strictEqual(run(L, [], { TYCON_HARNESS_SHARED_DONE: '1' }).status, 0);
  assert.deepStrictEqual(settingsOf(L), once);
  const viejo = settingsOf(L);
  for (const h of hooksOf(viejo, 'Stop')) if (h.command.includes('vigila.js')) { h.timeout = 600; delete h.asyncRewake; }
  fs.writeFileSync(L.settingsPath, JSON.stringify(viejo, null, 2) + '\n');
  assert.strictEqual(run(L, [], { TYCON_HARNESS_SHARED_DONE: '1' }).status, 0);
  assert.deepStrictEqual(settingsOf(L), once);
  // la lista no acepta otros valores
  const bad = mod.validateList(LIST_OF([H('Stop', '', '@tcg:x.js', { asyncRewake: 'si', timeout: 0 })]));
  assert.ok(bad.some((m) => /asyncRewake sólo puede ser true/.test(m)), bad.join('\n'));
  assert.ok(bad.some((m) => /timeout es un entero/.test(m)), bad.join('\n'));
});

// 🔴 Falla con: un aplicador que sólo escribe lo que la lista trae y nunca borra lo que dejó de traer (el plazo de una
//    versión anterior queda para siempre, y un freno que se agota deja pasar), o un plan que da ese gancho por «igual».
test('T37 ApplyHooks_ListRuledFields_RemovedWhenTheListDropsThem_PlanSaysUpdate_ForeignHookUntouched', (t) => {
  const list = LIST_OF([
    H('PreToolUse', 'Bash', '@tcg:freno.js', { effect: 'blocks' }),
    H('Stop', '', '@tcg:vigila.js', { asyncRewake: true, timeout: 86400 }),
  ]);
  const L = lab(t, { list, files: ['@tcg:freno.js', '@tcg:vigila.js'], settings: { hooks: {} } });
  const env = { TYCON_HARNESS_SHARED_DONE: '1' };
  assert.strictEqual(run(L, [], env).status, 0);
  const declared = settingsOf(L);
  const brakeIn = (s) => s.hooks.PreToolUse.flatMap((e) => e.hooks || []).find((h) => h.command.includes('freno.js'));
  assert.deepStrictEqual(Object.keys(brakeIn(declared)).sort(), ['command', 'type'], 'el freno nace sin plazo ni modo de fondo');
  // el registro de una versión anterior: el freno con un plazo y de fondo, que la lista ya no trae; y al lado un gancho
  // de la persona con los suyos
  const foreign = { type: 'command', command: 'node "/ajeno/mio.js"', timeout: 5, async: true };
  const old = settingsOf(L);
  Object.assign(brakeIn(old), { timeout: 10, async: true, asyncRewake: true });
  old.hooks.PreToolUse[0].hooks.push({ ...foreign });
  fs.writeFileSync(L.settingsPath, JSON.stringify(old, null, 2) + '\n');
  const planOf = (name) => {
    const file = path.join(L.base, name);
    const r = run(L, ['--check'], { ...env, TYCON_PLAN_PIECES: file });
    assert.strictEqual(r.status, 0, r.stderr);
    const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => l.split('\t')).filter((p) => p[0] === 'hook');
    return Object.fromEntries(rows.map((p) => [p[2], p[3]]));
  };
  // con --check no escribe, y el plan dice que ese gancho cambia (el otro, igual)
  const before = planOf('plan-before.tsv');
  assert.deepStrictEqual(settingsOf(L), old, '--check escribió');
  assert.deepStrictEqual(before, { 'PreToolUse:@tcg:freno.js': 'update', 'Stop:@tcg:vigila.js': 'keep' }, 'el plan no dice que el freno cambia');
  // al aplicar, el freno queda como lo declara la lista y el gancho de la persona, como estaba; y se dice cuál se corrigió
  const fix = run(L, [], env);
  assert.strictEqual(fix.status, 0, fix.stderr);
  assert.match(fix.stdout, /1 control\(es\) del arnés tenían .* un plazo o un modo de fondo distinto del declarado .*: PreToolUse → freno\.js\n/, `no dijo qué corrigió: ${fix.stdout}`);
  assert.deepStrictEqual(fix.json.retimed, [{ event: 'PreToolUse', relpath: '@tcg:freno.js' }]);
  const applied = settingsOf(L);
  assert.deepStrictEqual(brakeIn(applied), brakeIn(declared), 'el freno conserva algo que la lista no trae');
  assert.deepStrictEqual(applied.hooks.PreToolUse[0].hooks.find((h) => h.command.includes('/ajeno/mio.js')), foreign, 'tocó el gancho de la persona');
  assert.deepStrictEqual(applied.hooks.Stop, declared.hooks.Stop, 'tocó el gancho que ya estaba igual');
  // y ya no queda nada por cambiar, ni nada que decir
  assert.deepStrictEqual(Object.values(planOf('plan-after.tsv')), ['keep', 'keep'], 'después de aplicar, el plan no dice «todo igual»');
  assert.ok(!/plazo o un modo de fondo/.test(run(L, [], env).stdout), 'con todo igual, dijo que corrigió algo');
});

test('T8292 ApplyHooks_SameScriptOneEventOnOneOff_RemovesOnlyTheOffEvent @story-8.292 @ac-9 — un guion prendido en un evento y apagado en otro sale sólo del apagado', (t) => {
  // 🔴 mutación: volver a sacar sólo por guion (el PreToolUse apagado queda porque el SessionStart del mismo guion
  // está prendido), o sacar por guion entero (se va también el SessionStart prendido)
  const list = LIST_OF([
    H('SessionStart', '', '@tcg:dos-eventos.js'),
    H('PreToolUse', 'Bash|PowerShell', '@tcg:dos-eventos.js', { when: 'optin:TYCON_SESSION_GUARD', default: 'off' }),
  ]);
  const L = lab(t, { list, files: ['@tcg:dos-eventos.js'] });
  assert.strictEqual(run(L, [], { TYCON_SESSION_GUARD: '1' }).status, 0);
  let s = settingsOf(L);
  assert.ok(commandsOf(s, 'SessionStart').some((c) => c.includes('dos-eventos.js')), 'prendido: el SessionStart');
  assert.ok(commandsOf(s, 'PreToolUse').some((c) => c.includes('dos-eventos.js')), 'prendido: el PreToolUse');
  const r = run(L, [], {});
  assert.strictEqual(r.status, 0, r.stderr);
  s = settingsOf(L);
  assert.ok(commandsOf(s, 'SessionStart').some((c) => c.includes('dos-eventos.js')), 'apagado: el SessionStart queda');
  assert.ok(!commandsOf(s, 'PreToolUse').some((c) => c.includes('dos-eventos.js')), 'apagado: el PreToolUse se va');
  assert.match(r.report, /disabled by env var/);
  // sin perfil que se pueda leer, el «siempre» queda como está: apagar el freno del mismo guion no se lo lleva
  // 🔴 mutación: sacar lo apagado por guion sin mirar lo que queda como está en el otro evento (se va el SessionStart)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dos-eventos-'));
  fs.writeFileSync(path.join(dir, 'dos-eventos.js'), '');
  const cmd = `node "${path.join(dir, 'dos-eventos.js')}"`;
  const settings = { hooks: {
    SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: cmd }] }],
    PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: cmd }] }],
  } };
  fs.writeFileSync(path.join(dir, 'hooks-list.json'), JSON.stringify(list));
  const cargada = mod.loadList(path.join(dir, 'hooks-list.json'));
  const d = mod.decide(cargada, { env: {}, integ: { state: 'ok', values: {} }, profile: { state: 'rota' }, minimalIds: new Set(), platform: 'posix', has: () => true });
  const sin = mod.applyToSettings(settings, { list: cargada, decision: d, platform: 'posix', hooksDir: dir, skills: dir, env: {}, check: false, settingsPath: path.join(dir, 'settings.json') });
  assert.ok(commandsOf(settings, 'SessionStart').some((c) => c.includes('dos-eventos.js')), 'sin perfil: el SessionStart queda');
  assert.ok(!commandsOf(settings, 'PreToolUse').some((c) => c.includes('dos-eventos.js')), 'sin perfil: el PreToolUse apagado se va');
  assert.deepStrictEqual(sin.removed.map((x) => x.event), ['PreToolUse']);
});

// 🔴 Falla con: el aplicador deja un gancho «como está escrito si su archivo existe»; por un enlace viejo bajo la carpeta de
//    Claude Code el archivo siempre existe, y el día que se retiran los enlaces todos esos ganchos dan error.
test('ApplyHooks_GanchosPorLaCarpetaVieja_PasanALaNueva — los del arnés y los propios, con respaldo y aviso; lo dudoso se avisa', (t) => {
  for (const platform of ['posix', 'windows']) {
    const M = maquinaConVersiones(t);
    const v = M.version('2026.11.27.01');
    M.apuntar(v);
    const claude = path.join(M.home, '.claude');
    const estado = path.join(M.home, '.tycon', 'state');
    fs.mkdirSync(estado, { recursive: true });
    fs.writeFileSync(path.join(estado, 'mi-gancho.sh'), 'echo hola\n');
    fs.symlinkSync(path.join(M.home, '.tycon', 'harness'), path.join(claude, 'tycon-claude-guides'));
    fs.symlinkSync(estado, path.join(claude, '.tycon-pipeline'));
    // las skills instaladas siguen en su lugar (no se retiran): un gancho por ahí no se toca
    fs.mkdirSync(path.join(claude, 'agent-skills', 'skills'), { recursive: true });
    fs.writeFileSync(path.join(claude, 'agent-skills', 'skills', 'propio.js'), '// de la persona\n');
    const viejo = (rel) => path.join(claude, 'tycon-claude-guides', rel).replace(/\\/g, '/');
    const arranque = 'node "$HOME/.claude/.tycon-pipeline/harness/bootstrap.js" || bash "$HOME/.claude/.tycon-pipeline/harness/bootstrap-fallback.sh"';
    fs.writeFileSync(M.settingsPath, JSON.stringify({ hooks: {
      PreToolUse: [{ matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: `node "${viejo('scripts/hooks/wait-notice.js')}"` }] }],
      SessionStart: [{ hooks: [
        { type: 'command', command: arranque },
        { type: 'command', command: 'bash "$HOME/.claude/.tycon-pipeline/mi-gancho.sh" --short >> "$HOME/.claude/.tycon-pipeline/mi.log"' },
        { type: 'command', command: `node "${path.join(claude, 'agent-skills', 'skills', 'propio.js').replace(/\\/g, '/')}"` },
        { type: 'command', command: 'test -L "$HOME/.claude/tycon-claude-guides" || echo falta' },
        { type: 'command', command: 'bash "$HOME"/.claude/tycon-claude-guides/scripts/hooks/wait-notice.js' },
      ] }],
    } }, null, 2));
    const r = M.aplicar(v, platform);
    assert.strictEqual(r.status, 0, r.stderr);
    const c = M.comandos();
    assert.ok(c.some((x) => hasPath(x, path.join(M.home, '.tycon', 'harness', 'scripts', 'hooks', 'wait-notice.js'))), `${platform}, el del arnés: ${JSON.stringify(c)}`);
    assert.ok(c.includes(arranque), `${platform}, la línea de arranque no se toca: ${JSON.stringify(c)}`);
    assert.ok(c.includes('bash "$HOME/.tycon/state/mi-gancho.sh" --short >> "$HOME/.tycon/state/mi.log"'), `${platform}, el propio cambia sólo el tramo de la ruta, también lo que el gancho crea: ${JSON.stringify(c)}`);
    assert.ok(c.some((x) => x.includes('/.claude/agent-skills/skills/propio.js')), `${platform}, lo que pasa por un lugar que no se retira no se toca`);
    assert.ok(c.includes('test -L "$HOME/.claude/tycon-claude-guides" || echo falta'), `${platform}, el lugar pelado no se toca`);
    assert.ok(c.includes('bash "$HOME"/.claude/tycon-claude-guides/scripts/hooks/wait-notice.js'), `${platform}, una forma que no se reconoce queda como está`);
    assert.match(r.stdout, /BACKUP:/, 'hay respaldo');
    assert.match(r.stdout, /^⚠️ tycon: 3 ruta\(s\) .* el archivo de antes quedó en /mu, `${platform}: ${r.stdout}`);
    assert.match(r.stdout, /RELOCATED:3/, `${platform}: ${r.stdout}`);
    assert.match(r.stdout, /STUCK:2/, `${platform}: ${r.stdout}`);
    for (const por of ['el lugar mismo', 'forma que no reconozco']) assert.ok(r.stdout.includes(por), `${platform}, avisa: ${por}\n${r.stdout}`);
    const backup = /BACKUP:(\S+)/.exec(r.stdout)[1];
    assert.ok(fs.readFileSync(backup, 'utf8').includes('$HOME/.claude/.tycon-pipeline/mi-gancho.sh'), 'el respaldo tiene lo de antes');
    const antes = fs.readFileSync(M.settingsPath, 'utf8');
    const r2 = M.aplicar(v, platform);
    assert.strictEqual(r2.status, 0, r2.stderr);
    assert.strictEqual(fs.readFileSync(M.settingsPath, 'utf8'), antes, `${platform}: aplicar otra vez no cambia nada`);
    assert.doesNotMatch(r2.stdout, /RELOCATED:/, 'la segunda vez no hay nada que mover');
  }
});

// 🔴 Falla con: proponer mover a un lugar nuevo que no existe: en una máquina sin la casa propia, el lugar «viejo» es el
//    vigente y cada actualización avisaría que hay que corregir a mano los ganchos que escribe el arnés.
test('ApplyHooks_SinCasaPropia_NoMueveNiAvisa', (t) => {
  const M = maquinaConVersiones(t);
  const v = M.version('2026.11.27.02');
  M.apuntar(v);
  const claude = path.join(M.home, '.claude');
  // el arnés vive en la carpeta vieja de verdad, y no hay casa propia
  fs.mkdirSync(path.join(claude, 'tycon-harness', 'scripts', 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(claude, 'tycon-harness', 'scripts', 'hooks', 'propio.sh'), 'echo\n');
  fs.rmSync(path.join(M.home, '.tycon'), { recursive: true, force: true });
  const cmd = `bash "${path.join(claude, 'tycon-harness', 'scripts', 'hooks', 'propio.sh')}"`;
  fs.writeFileSync(M.settingsPath, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: cmd }] }] } }, null, 2));
  const mod2 = require(APPLY);
  const s = JSON.parse(fs.readFileSync(M.settingsPath, 'utf8'));
  const out = mod2.relocateLegacyHooks(s, { home: M.home, windows: false });
  assert.deepStrictEqual(out, { moved: [], stuck: [] });
  assert.strictEqual(s.hooks.SessionStart[0].hooks[0].command, cmd);
});

// 🔴 Falla con: la copia de respaldo salteada cuando la actualización la lanza con su propia foto
//    (TYCON_HARNESS_SNAPSHOT_DIR): la persona no tendría dónde volver a sus ganchos de antes.
test('ApplyHooks_CarpetaViejaConFotoDelMecanismo_LaCopiaEsLaFoto', (t) => {
  const M = maquinaConVersiones(t);
  const v = M.version('2026.11.27.03');
  M.apuntar(v);
  const claude = path.join(M.home, '.claude');
  const estado = path.join(M.home, '.tycon', 'state');
  fs.mkdirSync(estado, { recursive: true });
  fs.writeFileSync(path.join(estado, 'mi-gancho.sh'), 'echo\n');
  fs.symlinkSync(estado, path.join(claude, '.tycon-pipeline'));
  fs.writeFileSync(M.settingsPath, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'bash "$HOME/.claude/.tycon-pipeline/mi-gancho.sh"' }] }] } }, null, 2));
  const r = spawnSync(process.execPath, [APPLY, '--settings', M.settingsPath, '--hooks-dir', path.join(v, 'scripts', 'hooks'), '--skills', M.skills,
    '--list', M.listPath, '--effects', EFFECTS], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: M.home, USERPROFILE: M.home, TYCON_PROFILE: '0', TYCON_NO_NIGHTLY_EXAM: '1', TYCON_HARNESS_SHARED_DONE: '1', TYCON_HARNESS_SNAPSHOT_DIR: path.join(M.home, 'foto') } });
  assert.strictEqual(r.status, 0, r.stderr);
  // la copia es la foto del mecanismo: el aplicador no deja otra, y el aviso dice dónde está
  assert.doesNotMatch(r.stdout, /BACKUP:/, r.stdout);
  assert.ok(r.stdout.includes(`la foto de la actualización (${path.join(M.home, 'foto')})`), r.stdout);
});

// 🔴 Falla con: pedir las rutas de la casa propia con una TYCON_HOME relativa: tycon-home.js tira y el aplicador entero cae.
test('ApplyHooks_CarpetaVieja_TyconHomeRelativa_NoCae', (t) => {
  const M = maquinaConVersiones(t);
  const v = M.version('2026.11.27.06');
  M.apuntar(v);
  fs.writeFileSync(M.settingsPath, JSON.stringify({ hooks: {} }, null, 2));
  assert.deepStrictEqual(require(APPLY).legacyMoves(M.home, { TYCON_HOME: 'relativa' }), []);
});

// 🔴 Falla con: reescribir también lo que pasa por los lugares que NO se retiran (tycon-harness y agent-skills siguen: son
//    los enchufes de Claude Code). El 7/12 se retiran sólo tycon-claude-guides y .tycon-pipeline.
test('ApplyHooks_CarpetaVieja_SoloLoQueSeRetira', (t) => {
  const M = maquinaConVersiones(t);
  const v = M.version('2026.11.27.04');
  M.apuntar(v);
  const claude = path.join(M.home, '.claude');
  const propia = path.join(M.home, '.tycon', 'harness');
  const estado = path.join(M.home, '.tycon', 'state');
  fs.mkdirSync(estado, { recursive: true });
  fs.writeFileSync(path.join(estado, 'mi-gancho.sh'), 'echo\n');
  fs.mkdirSync(path.join(propia, 'skills'), { recursive: true });
  fs.writeFileSync(path.join(propia, 'skills', 'propio.js'), '//\n');
  fs.symlinkSync(propia, path.join(claude, 'tycon-harness'));
  fs.symlinkSync(propia, path.join(claude, 'agent-skills'));
  fs.symlinkSync(propia, path.join(claude, 'tycon-claude-guides'));
  fs.symlinkSync(estado, path.join(claude, '.tycon-pipeline'));
  const quedan = ['node "$HOME/.claude/tycon-harness/skills/propio.js"', 'node "$HOME/.claude/agent-skills/skills/propio.js"'];
  fs.writeFileSync(M.settingsPath, JSON.stringify({ hooks: { SessionStart: [{ hooks: [
    ...quedan.map((command) => ({ type: 'command', command })),
    { type: 'command', command: 'node "$HOME/.claude/tycon-claude-guides/skills/propio.js"' },
    { type: 'command', command: 'bash "$HOME/.claude/.tycon-pipeline/mi-gancho.sh"' },
  ] }] } }, null, 2));
  const r = M.aplicar(v, 'posix');
  assert.strictEqual(r.status, 0, r.stderr);
  const c = M.comandos();
  for (const q of quedan) assert.ok(c.includes(q), `no se toca: ${q}\n${JSON.stringify(c)}`);
  assert.ok(c.includes('node "$HOME/.tycon/harness/skills/propio.js"'), JSON.stringify(c));
  assert.ok(c.includes('bash "$HOME/.tycon/state/mi-gancho.sh"'), JSON.stringify(c));
  assert.match(r.stdout, /RELOCATED:2/, r.stdout);
  assert.doesNotMatch(r.stdout, /STUCK:/, r.stdout);
});

// 🔴 Falla con: tomar por el nuevo un lugar viejo que es una carpeta de verdad (una copia aparte, no un enlace).
test('ApplyHooks_CarpetaVieja_DeVerdad_SeAvisa', (t) => {
  const M = maquinaConVersiones(t);
  const v = M.version('2026.11.27.05');
  M.apuntar(v);
  const viejo = path.join(M.home, '.claude', 'tycon-claude-guides');
  fs.mkdirSync(path.join(viejo, 'skills'), { recursive: true });
  fs.writeFileSync(path.join(viejo, 'skills', 'propio.js'), '//\n');
  const cmd = 'node "$HOME/.claude/tycon-claude-guides/skills/propio.js"';
  const s = { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: cmd }] }] } };
  const out = require(APPLY).relocateLegacyHooks(s, { home: M.home, windows: false });
  assert.strictEqual(s.hooks.SessionStart[0].hooks[0].command, cmd);
  assert.strictEqual(out.moved.length, 0);
  assert.match(out.stuck.map((x) => x.why).join('\n'), /carpeta de verdad/);
});

// ── T-434: los avisos de arranque no corren al compactar ─────────────────────────────────────────────────────────────
// Al compactar, Claude Code lanza el SessionStart con `source: compact`. Un aviso de arranque sin disparador corre otra
// vez, todos a la vez: medido en la Mac mini (1.247 compactaciones), el de la memoria de engram tarda p90 163 s, el
// barrido de carpetas p90 51 s. El gancho de recuperación del complemento de memoria (tope de 10 s) corre a la par y se
// pasaba de tiempo: 17 veces en la revisión nocturna (ficha 2cad0abb2fbd).
const SIN_COMPACTAR = 'startup|resume|clear';
// Los únicos de arranque que corren también al compactar: los que justamente sirven después de compactar.
const TAMBIEN_AL_COMPACTAR = new Set([
  '@tcg:context-size-notice.js',      // el aviso de contexto vuelve a cero
  '@tcg:session-state.js',            // el estado de la sesión anota el tramo
  '@tcg:coordination-notice.js',      // las reglas de la coordinadora se piden otra vez
  '@tcg:extension-notices.js',        // los avisos de extensiones se dicen otra vez
  '@tcg:office-message-rule.js',      // la regla de los mensajes de la oficina se dice otra vez
  '@tcg:office-inbox-watch.js',       // los vigilantes de fondo siguen
  '@tcg:coordination-tasks-watch.js',
]);

test('T434 ApplyHooks_AvisoDeArranqueSinDisparador_PasaAlDisparadorSinCompactar — uno solo, en su lugar, sin duplicar', (t) => {
  const list = LIST_OF([
    H('SessionStart', '', '@tcg:contexto.js'),
    H('SessionStart', SIN_COMPACTAR, '@tcg:aviso.js'),
  ]);
  const L = lab(t, { list, files: ['@tcg:contexto.js', '@tcg:aviso.js'] });
  const ajeno = { type: 'command', command: 'echo ajeno' };
  // una settings.json de antes: el aviso registrado sin disparador, junto a uno que no es del arnés
  fs.writeFileSync(L.settingsPath, JSON.stringify({ hooks: { SessionStart: [{ hooks: [
    { type: 'command', command: `node "${L.abs('@tcg:contexto.js')}"` },
    { type: 'command', command: `node "${L.abs('@tcg:aviso.js')}"` },
    ajeno,
  ] }] } }, null, 2) + '\n');
  const r = run(L, [], { TYCON_HARNESS_SHARED_DONE: '1' });
  assert.strictEqual(r.status, 0, r.stderr);
  const s = settingsOf(L);
  const donde = (nombre) => s.hooks.SessionStart.filter((e) => (e.hooks || []).some((h) => h.command.includes(nombre))).map((e) => e.matcher || '');
  assert.deepStrictEqual(donde('aviso.js'), [SIN_COMPACTAR], 'el aviso queda una sola vez, con el disparador sin compactar');
  assert.deepStrictEqual(donde('contexto.js'), [''], 'el que sirve al compactar sigue sin disparador');
  assert.deepStrictEqual(donde('echo ajeno'), [''], 'lo ajeno no se toca');
  assert.match(r.report, /matcher reducido de «\*» a «startup\|resume\|clear»/, r.report);
  // una segunda corrida no cambia nada
  assert.strictEqual(run(L, [], { TYCON_HARNESS_SHARED_DONE: '1' }).status, 0);
  assert.deepStrictEqual(settingsOf(L), s);
});

test('T434 HooksList_AvisosDeArranque_NoCorrenAlCompactar — sólo los que sirven después de compactar quedan sin disparador', () => {
  const list = JSON.parse(fs.readFileSync(LIST, 'utf8'));
  const deArranque = list.hooks.filter((h) => h.event === 'SessionStart');
  const mal = [];
  for (const h of deArranque) {
    const m = mod.normMatcher(h.matcher);
    if (TAMBIEN_AL_COMPACTAR.has(h.spec)) { if (m) mal.push(`${h.spec}: sirve al compactar y tiene «${h.matcher}»`); continue; }
    if (m !== mod.normMatcher(SIN_COMPACTAR)) mal.push(`${h.spec}: «${h.matcher || '*'}» (corre al compactar, a la par del de la memoria)`);
  }
  assert.deepStrictEqual(mal, [], `un aviso de arranque nuevo va con «${SIN_COMPACTAR}»; si sirve después de compactar, se suma a TAMBIEN_AL_COMPACTAR con su motivo`);
  for (const g of ['@tcg:engram-drift-notice.js', '@tcg:worktree-sweep.js', '@tcg:temp-sweep.js', '@tcg:retro-pending.js']) {
    assert.ok(deArranque.some((h) => h.spec === g), `${g} sigue en la lista`);
  }
});

// ── T44 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
// En Windows, Node busca un programa sin carpeta (`git`) primero en la carpeta de trabajo: un git.exe dejado en un repo
// corre en lugar del real cuando un gancho lanza git parado ahí. NoDefaultCurrentDirectoryInExePath en el entorno del
// proceso que lanza lo tapa (medido en la CI de Windows con Node 22.0.0, 22 y 24): va en el `env` de settings.json, que
// Claude Code le pasa a la sesión, a cada gancho y a cada comando. Sólo en Windows: en Mac y Linux no hace nada.
test('T44 PiezasCompartidas_SinCarpetaDeTrabajo_EnElEnvDeWindows @fix-T-908 — las piezas compartidas la dejan en Windows, también en el perfil mínimo, no en Mac ni el aplicador suelto; un valor propio no se pisa', (t) => {
  const KEY = 'NoDefaultCurrentDirectoryInExePath';
  const otra = 'CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR';
  // el aplicador suelto (Mac y Linux; en Windows las piezas compartidas las hace harness.js) no la escribe
  const L = lab(t, { list: LIST_OF([H('Stop', '', '@tcg:s.js')]), files: ['@tcg:s.js'], settings: { hooks: {} } });
  const r = run(L, ['--platform', 'posix']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual((settingsOf(L).env || {})[KEY], undefined, 'aplicador suelto: no la escribe');
  assert.strictEqual((settingsOf(L).env || {})[otra], '1', 'aplicador suelto: la variable de siempre sigue');
  // las piezas compartidas de harness.js
  const shared = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'shared.js'));
  assert.deepStrictEqual(shared.envCanonical('darwin'), { [otra]: '1' });
  assert.deepStrictEqual(shared.envCanonical('win32'), { [otra]: '1', [KEY]: '1' });
  assert.ok(shared.isShared({ kind: 'setting', id: `env.${KEY}` }), 'la pieza anotada en Windows es compartida');
  for (const [platform, quiere] of [['win32', '1'], ['darwin', undefined]]) {
    const home = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'apply-hooks-shared-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'settings.json'), '{}\n');
    const o = shared.applyShared({ home, env: { TYCON_NO_COMMANDS_SYNC: '1', TYCON_NO_MODS: '1', TYCON_NO_READ_PERMISSIONS: '1', TYCON_NO_DENY_RULES: '1' }, backup: false, platform, reads: false });
    assert.ok(o.ok, o.reason);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')).env[KEY], quiere, `piezas compartidas en ${platform}`);
    assert.strictEqual(o.pieces.some((p) => p.id === `env.${KEY}`), quiere === '1', `${platform}: se anota como pieza sólo si la escribió`);
  }
  // el perfil mínimo también la escribe en Windows: es de seguridad y sus ganchos también lanzan git. Es la única: ni la otra variable, ni las claves de raíz; en Mac, nada; y se anota como pieza
  assert.deepStrictEqual(shared.envSafety('win32'), { [KEY]: '1' });
  assert.deepStrictEqual(shared.envSafety('darwin'), {});
  for (const [platform, quiere] of [['win32', '1'], ['darwin', undefined]]) {
    const home = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'apply-hooks-minimo-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'settings.json'), '{}\n');
    const o = shared.applyShared({ home, env: { TYCON_NO_COMMANDS_SYNC: '1', TYCON_NO_READ_PERMISSIONS: '1' }, backup: false, platform, settings: false, reads: false });
    assert.ok(o.ok, o.reason);
    const s = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'));
    assert.strictEqual((s.env || {})[KEY], quiere, `perfil mínimo en ${platform}`);
    assert.strictEqual((s.env || {})[otra], undefined, `perfil mínimo en ${platform}: la otra variable no`);
    assert.strictEqual(s.cleanupPeriodDays, undefined, `perfil mínimo en ${platform}: las claves de raíz no`);
    assert.deepStrictEqual(o.pieces.map((p) => p.id), quiere ? [`env.${KEY}`] : [], `perfil mínimo en ${platform}: se anota sólo ella`);
    // otra vuelta no reescribe nada y la sigue anotando (si no, el cambio de perfil la quitaría)
    const o2 = shared.applyShared({ home, env: { TYCON_NO_COMMANDS_SYNC: '1', TYCON_NO_READ_PERMISSIONS: '1' }, backup: false, platform, settings: false, reads: false });
    assert.deepStrictEqual(o2.changed, [], `perfil mínimo en ${platform}: idempotente`);
    assert.deepStrictEqual(o2.pieces.map((p) => p.id), quiere ? [`env.${KEY}`] : []);
  }
  // en el mínimo, un valor propio tampoco se pisa ni se anota
  {
    const home = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'apply-hooks-minimo-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ env: { [KEY]: '0' } }) + '\n');
    const o = shared.applyShared({ home, env: { TYCON_NO_COMMANDS_SYNC: '1', TYCON_NO_READ_PERMISSIONS: '1' }, backup: false, platform: 'win32', settings: false, reads: false });
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')).env[KEY], '0', 'perfil mínimo: un valor propio no se pisa');
    assert.deepStrictEqual(o.pieces, [], 'ni se anota');
  }
  // si la persona ya la tiene con otro valor, gana ella, y no se anota
  const propia = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'apply-hooks-shared-'));
  t.after(() => fs.rmSync(propia, { recursive: true, force: true }));
  fs.mkdirSync(path.join(propia, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(propia, '.claude', 'settings.json'), JSON.stringify({ env: { [KEY]: '0' } }) + '\n');
  const o = shared.applyShared({ home: propia, env: { TYCON_NO_COMMANDS_SYNC: '1', TYCON_NO_MODS: '1', TYCON_NO_READ_PERMISSIONS: '1', TYCON_NO_DENY_RULES: '1' }, backup: false, platform: 'win32', reads: false });
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(propia, '.claude', 'settings.json'), 'utf8')).env[KEY], '0', 'un valor propio no se pisa');
  assert.ok(!o.pieces.some((p) => p.id === `env.${KEY}`), 'ni se anota');
});

test('T45 Instalador_PoneLaVariableAlCargar @fix-T-908 — harness.js corre desde una consola, antes de settings.json: la pone él; un valor propio queda', () => {
  const HARNESS = path.join(ROOT, 'scripts', 'setup', 'harness.js');
  const leer = `require(${JSON.stringify(HARNESS)}); process.stdout.write(String(process.env.NoDefaultCurrentDirectoryInExePath))`;
  const sinVariable = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath'));
  const puesta = spawnSync(process.execPath, ['-e', leer], { env: sinVariable, encoding: 'utf8', windowsHide: true });
  assert.strictEqual(puesta.status, 0, puesta.stderr);
  assert.strictEqual(puesta.stdout, '1', 'sin la variable, la pone');
  const propia = spawnSync(process.execPath, ['-e', leer], { env: { ...sinVariable, NoDefaultCurrentDirectoryInExePath: 'x' }, encoding: 'utf8', windowsHide: true });
  assert.strictEqual(propia.stdout, 'x', 'con un valor propio, queda el propio');
});

// 🔴 Falla con: buscar la ruta vieja, o el intérprete, sólo con barras normales: el gancho se queda en el lugar viejo.
test('MovedHook_ConBarrasInvertidas_QuedaEnSuRutaNueva @T-2080', () => {
  const INTS = path.join(ROOT, 'integrations');
  const list = mod.loadList(path.join(ROOT, 'scripts', 'setup', 'hooks-list.json'), { integrationsDir: INTS });
  // sin poder leer la configuración, un gancho movido vuelve en su ruta nueva sólo si estaba registrado en la vieja
  const register = (platform, bin, slash) => {
    const old = (name) => `${bin} "${['C:', 'Users', 'acme', 'arnes', 'scripts', 'hooks', name].join(slash)}"`;
    const s = { hooks: {
      PostToolUse: [{ matcher: '', hooks: [{ type: 'command', command: old('instinct-observe.js'), async: true }] }],
      SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: old('instincts-notice.js') }] }],
    } };
    const decision = mod.decide(list, { env: {}, integ: { state: 'rota', values: {} }, profile: { state: 'rota' }, minimalIds: null, platform });
    mod.applyToSettings(s, { list, decision, platform, hooksDir: path.join(ROOT, 'scripts', 'hooks'), skills: path.join(ROOT, 'skills'), integrationsDir: INTS, env: {} });
    return s;
  };
  for (const platform of ['posix', 'windows']) {
    const want = register(platform, 'node', '/');
    const moved = [...commandsOf(want, 'PostToolUse'), ...commandsOf(want, 'SessionStart')].filter((c) => c.includes('/integrations/instincts/scripts/'));
    assert.strictEqual(moved.length, 2, `${platform}, la vara: los dos en su ruta nueva: ${moved.join(' | ')}`);
    for (const bin of ['node', 'C:\\acme\\node.exe', '"C:\\Program Files\\nodejs\\node.exe"']) for (const slash of ['/', '\\']) {
      assert.deepStrictEqual(register(platform, bin, slash), want, `${platform}, ${bin}, «${slash}»: igual que con barras normales`);
    }
  }
});

/** Corre `fn` como en una máquina Windows: el sistema es ése y el disco acepta las dos barras. */
function asWindows(fn) {
  const real = { existsSync: fs.existsSync, statSync: fs.statSync, isAbsolute: path.isAbsolute, platform: Object.getOwnPropertyDescriptor(process, 'platform') };
  const slash = (p) => (typeof p === 'string' ? p.replace(/\\/g, '/') : p);
  fs.existsSync = (p) => real.existsSync(slash(p));
  fs.statSync = (p, ...rest) => real.statSync(slash(p), ...rest);
  path.isAbsolute = (p) => real.isAbsolute(slash(p));
  Object.defineProperty(process, 'platform', { ...real.platform, value: 'win32' });
  try { return fn(); } finally {
    fs.existsSync = real.existsSync; fs.statSync = real.statSync; path.isAbsolute = real.isAbsolute;
    Object.defineProperty(process, 'platform', real.platform);
  }
}

// 🔴 Falla con: comparar en apply-hooks.js la ruta de un comando sin pasar las barras: la misma configuración daría otro
//    registro según con qué barra esté escrita.
for (const platform of ['posix', 'windows']) {
  test(`EitherSlash_MismaConfiguracion_MismoRegistro ${platform} @T-2080`, (t) => {
    const off = { when: 'optin:TYCON_TOY', default: 'off' };
    const raw = LIST_OF([H('Stop', '', '@tcg:a.js'), H('Stop', '', '@tcg:b.sh'), H('Stop', '', '@tcg:off.js', off), H('Stop', '', '@tcg:off.sh', off)],
      { superseded: ['scripts/hooks/before.js'], legacy_fragments: ['scripts/hooks/retired.sh'] });
    const L = lab(t, { list: raw, files: ['a.js', 'b.sh', 'off.js', 'off.sh', 'before.js', 'retired.sh'].map((f) => `@tcg:${f}`) });
    const list = mod.loadList(L.listPath);
    const slash = (c) => c.replace(/\\/g, '/');
    const at = (name) => slash(path.join(L.hooksDir, name));
    const register = (commands) => asWindows(() => {
      const s = { hooks: { Stop: [{ hooks: commands.map((command) => ({ type: 'command', command })) }] } };
      const decision = mod.decide(list, { env: {}, integ: { state: 'ok', values: {} }, profile: { state: 'ok', value: 'full' }, minimalIds: new Set(), platform });
      mod.applyToSettings(s, { list, decision, platform, hooksDir: L.hooksDir, skills: L.skills, env: {} });
      return commandsOf(s, 'Stop').map(slash);
    });
    const fresh = register([]);
    assert.strictEqual(fresh.length, 2, `la vara: a.js y b.sh: ${fresh.join(' | ')}`);
    const cases = {
      'el retirado': [`bash "${at('retired.sh')}"`],
      'el reemplazado': [`node "${at('before.js')}"`],
      'el apagado': [`node "${at('off.js')}"`],
      'el apagado sin comillas': [`bash ${at('off.sh')}`],
      'un .js': [`node "${at('a.js')}"`],
      'un .js con la ruta de Node': [`/acme/node.exe "${at('a.js')}"`],
      'un .js con la ruta de Node entre comillas': [`"/acme node/node.exe" "${at('a.js')}"`],
      'un .sh': [`bash "${at('b.sh')}"`],
    };
    for (const [name, commands] of Object.entries(cases)) {
      const back = commands.map((c) => c.replace(/\//g, '\\'));
      // en la forma de Windows un gancho apagado se reconoce sólo entre comillas, con cualquiera de las dos barras
      if (platform === 'posix' || name !== 'el apagado sin comillas') assert.deepStrictEqual(register(commands), fresh, `${name}, barras normales`);
      assert.deepStrictEqual(register(back), register(commands), `${name}, barras invertidas`);
    }
    const twice = `node "${at('a.js')}"`;
    assert.deepStrictEqual(register([twice, twice.replace(/\//g, '\\')]), fresh, 'el mismo gancho escrito con las dos barras queda una vez');
  });

  test(`EitherSlash_LugarViejo_SeMuda ${platform} @T-2080`, (t) => {
    const { home } = lab(t, {});
    const [old, to] = [path.join(home, '.claude', 'old-place'), path.join(home, '.tycon', 'harness')];
    fs.mkdirSync(path.join(to, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(to, 'scripts', 'own.js'), '//\n');
    fs.symlinkSync(to, old, 'junction');
    const toSlash = to.replace(/\\/g, '/');
    for (const [from, want] of [[old, toSlash], ['$HOME/.claude/old-place', '$HOME/.tycon/harness']]) for (const bar of ['/', '\\']) {
      const s = { hooks: { Stop: [{ hooks: [{ type: 'command', command: `node "${`${from}/scripts/own.js`.replace(/[\\/]/g, () => bar)}"` }] }] } };
      const out = asWindows(() => mod.relocateLegacyHooks(s, { home, windows: platform === 'windows', moves: [{ old, to }] }));
      assert.deepStrictEqual([commandsOf(s, 'Stop')[0], out.moved.length, out.stuck.length], [`node "${want}/scripts/own.js"`, 1, 0], `${from}, «${bar}»`);
    }
  });
}

// ── El archivo mínimo de un gancho retirado ──────────────────────────────────────────────────────────────────────────
// Una sesión abierta antes de retirar un gancho lo sigue llamando por su ruta en cada comando: sin archivo muestra
// «Cannot find module». En la copia instalada (la versión bajada o el clon que mueve el instalador) el aplicador deja
// ahí el archivo mínimo; en cualquier otro repo no escribe nada.
const RETIRED_LIST = (superseded) => LIST_OF([H('Stop', '', '@tcg:a.js')], { superseded });
const listFiles = (dir) => {
  const out = [];
  (function walk(d) { for (const n of fs.readdirSync(d).sort()) { const p = path.join(d, n); if (fs.lstatSync(p).isDirectory()) walk(p); else out.push(path.relative(dir, p).split(path.sep).join('/')); } })(dir);
  return out;
};

// 🔴 Falla con: no escribir el archivo mínimo, pisar uno que ya está, escribir fuera de la carpeta de ganchos del árbol
//    (una ruta de afuera, una con «..», un .sh, una subcarpeta) o reescribir uno que alguien editó.
test('RetiredHook_InstalledCopy_StubWhenMissing_KeptWhenPresent_NothingOutside @cartel-gancho-borrado', (t) => {
  const superseded = ['scripts/hooks/gone.js', 'scripts/hooks/kept.js', 'clocki/scripts/outside.js', 'scripts/hooks/../../escaped.js', 'scripts/hooks/old.sh', 'scripts/hooks/sub/deep.js'];
  const L = lab(t, { list: RETIRED_LIST(superseded), files: ['@tcg:a.js'] });
  const tree = path.dirname(path.dirname(L.hooksDir));
  const keptText = '// el gancho propio que todavía está\n';
  fs.writeFileSync(path.join(L.hooksDir, 'kept.js'), keptText);
  fs.writeFileSync(path.join(tree, '.tycon-release.json'), '{}\n');
  fs.mkdirSync(path.join(L.skills, 'clocki', 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(L.hooksDir, 'sub'), { recursive: true });

  const before = new Set(listFiles(L.base));
  const r = run(L);
  assert.strictEqual(r.status, 0, r.stderr);
  const added = listFiles(L.base).filter((f) => !before.has(f) && !/^report\.(txt|json)$/.test(f) && !/^home\/\.claude\/settings\.json/.test(f));
  assert.deepStrictEqual(added, ['tcg/scripts/hooks/gone.js'], 'sólo el gancho propio que falta, y nada fuera de la copia');
  assert.strictEqual(fs.readFileSync(path.join(L.hooksDir, 'gone.js'), 'utf8'), mod.RETIRED_HOOK_TEXT);
  assert.strictEqual(fs.readFileSync(path.join(L.hooksDir, 'kept.js'), 'utf8'), keptText, 'el que existe no se toca');

  // la segunda vuelta no lo reescribe: el archivo editado a mano queda como está
  fs.writeFileSync(path.join(L.hooksDir, 'gone.js'), '// editado\n');
  assert.strictEqual(run(L).status, 0);
  assert.strictEqual(fs.readFileSync(path.join(L.hooksDir, 'gone.js'), 'utf8'), '// editado\n');
});

// 🔴 Falla con: escribir el archivo mínimo en un clon de git, en un árbol sin el manifiesto de la versión o con --check.
test('RetiredHook_RepoOrNoManifestOrCheck_WritesNothing @cartel-gancho-borrado', (t) => {
  for (const [name, setup, args] of [
    ['un clon de git', (tree) => { fs.writeFileSync(path.join(tree, '.tycon-release.json'), '{}\n'); fs.mkdirSync(path.join(tree, '.git')); }, []],
    ['sin manifiesto', () => {}, []],
    ['con --check', (tree) => fs.writeFileSync(path.join(tree, '.tycon-release.json'), '{}\n'), ['--check']],
  ]) {
    const L = lab(t, { list: RETIRED_LIST(['scripts/hooks/gone.js']), files: ['@tcg:a.js'] });
    setup(path.dirname(path.dirname(L.hooksDir)));
    const r = run(L, args);
    assert.strictEqual(r.status, 0, `${name}: ${r.stderr}`);
    assert.ok(!fs.existsSync(path.join(L.hooksDir, 'gone.js')), `${name}: no se escribe`);
  }
});

/** Un árbol de juguete en git, en `branch`: la primera versión trae los dos ganchos y la segunda los retira. */
const RETIRED_IN_CLONE = ['scripts/hooks/gone.js', 'tycon-pipeline/scripts/gone.js', 'own-skill/scripts/gone.js', 'missing-skill/scripts/gone.js'];
function cloneLab(t, branch) {
  const L = lab(t, { list: RETIRED_LIST(RETIRED_IN_CLONE), files: ['@tcg:a.js', '@tcg:gone.js', 'tycon-pipeline/scripts/gone.js', 'tycon-pipeline/scripts/stays.js'] });
  const tree = path.dirname(path.dirname(L.hooksDir));
  const env = { PATH: process.env.PATH, HOME: L.home, USERPROFILE: L.home, GIT_CONFIG_GLOBAL: path.join(L.base, 'no-config'), GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid' };
  // sin el mantenimiento automático: después de cada commit git deja corriendo de fondo uno que crea y borra
  // `.git/objects/maintenance.lock`, y cae entre las dos fotos de un árbol. Sólo en el armado: lo que lance el
  // aplicador, con su git, sigue a la vista de la foto.
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'maintenance.auto=false', ...args], { cwd: tree, env, encoding: 'utf8', windowsHide: true });
    assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git('init', '-q', '-b', branch);
  git('add', '-A');
  git('commit', '-q', '-m', 'con los ganchos');
  const before = git('rev-parse', 'HEAD');
  git('rm', '-q', 'scripts/hooks/gone.js', 'skills/tycon-pipeline/scripts/gone.js');
  git('commit', '-q', '-m', 'sin los ganchos');
  // una skill de la persona, que git no sigue
  fs.mkdirSync(path.join(L.skills, 'own-skill', 'scripts'), { recursive: true });
  return { L, tree, env, git, before, after: git('rev-parse', 'HEAD') };
}

// 🔴 Falla con: no escribir el archivo mínimo en el clon que mueve el instalador (una sesión abierta muestra «Cannot find
//    module»), dejarlo como archivo sin seguir (la vuelta atrás frena), pisar con él el gancho de verdad, anotarlo dos
//    veces o escribirlo en una skill de la persona.
test('RetiredHook_InstalledClone_StubLeft_TreeClean_RollbackGetsTheRealHook @T-2282', (t) => {
  const { L, tree, env, git, before, after } = cloneLab(t, 'tycon/installed');
  const S = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'sources.js'));
  const stubs = [path.join(L.hooksDir, 'gone.js'), path.join(L.skills, 'tycon-pipeline', 'scripts', 'gone.js')];
  const texts = () => stubs.map((f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null));
  const exclude = () => fs.readFileSync(path.join(tree, '.git', 'info', 'exclude'), 'utf8');

  const r = run(L);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(texts(), [mod.RETIRED_HOOK_TEXT, mod.RETIRED_HOOK_TEXT]);
  assert.deepStrictEqual(fs.readdirSync(path.join(L.skills, 'own-skill', 'scripts')), [], 'una skill de la persona no se toca');
  assert.ok(!fs.existsSync(path.join(L.skills, 'missing-skill')), 'no crea la carpeta de una skill que no está');
  assert.strictEqual(git('status', '--porcelain', '--untracked-files=all'), '', 'el árbol queda limpio para git');

  const once = exclude();
  assert.strictEqual(run(L).status, 0);
  assert.strictEqual(exclude(), once, 'la segunda vuelta no lo anota de nuevo');

  // la vuelta atrás a la versión que trae los ganchos: no frena, y quedan los de verdad
  assert.deepStrictEqual(S.untrackedInTheWay(tree, before, env), []);
  git('reset', '-q', '--hard', before);
  assert.deepStrictEqual(texts(), ['// hook de juguete\n', '// hook de juguete\n']);
  assert.strictEqual(run(L).status, 0);
  assert.deepStrictEqual(texts(), ['// hook de juguete\n', '// hook de juguete\n'], 'el gancho de verdad no se pisa');
  git('reset', '-q', '--hard', after);
  assert.strictEqual(run(L).status, 0);
  assert.deepStrictEqual(texts(), [mod.RETIRED_HOOK_TEXT, mod.RETIRED_HOOK_TEXT], 'de vuelta adelante, otra vez');
  assert.strictEqual(exclude(), once, 'escribirlo otra vez no lo anota dos veces');
});

// 🔴 Falla con: perder o pegar lo que la persona tenía en `exclude`, dejar el archivo mínimo sin poder anotarlo (la
//    vuelta atrás frena), o tomar un git que no contesta como permiso para escribir en las skills.
test('RetiredHook_InstalledClone_ExcludeMissingOrUnwritable_GitSilent @T-2282', (t) => {
  const hook = 'scripts/hooks/gone.js';
  const skill = 'skills/tycon-pipeline/scripts/gone.js';
  const lines = `/${hook}\n/${skill}\n`;
  for (const [name, prepare, written, text] of [
    ['sin la carpeta info', (g) => fs.rmSync(path.join(g, 'info'), { recursive: true, force: true }), [hook, skill], lines],
    ['sin el archivo', (g) => fs.rmSync(path.join(g, 'info', 'exclude'), { force: true }), [hook, skill], lines],
    ['sin salto al final', (g) => fs.writeFileSync(path.join(g, 'info', 'exclude'), 'mio.txt'), [hook, skill], `mio.txt\n${lines}`],
    ['con finales de Windows y ya anotado', (g) => fs.writeFileSync(path.join(g, 'info', 'exclude'), `mio.txt\r\n/${hook}\r\n`), [hook, skill], `mio.txt\r\n/${hook}\r\n/${skill}\n`],
    ['no se puede escribir', (g) => { fs.rmSync(path.join(g, 'info', 'exclude'), { force: true }); fs.mkdirSync(path.join(g, 'info', 'exclude'), { recursive: true }); }, [], null],
    ['git no contesta', (g) => { fs.writeFileSync(path.join(g, 'index'), 'roto'); fs.writeFileSync(path.join(g, 'info', 'exclude'), ''); }, [hook], `/${hook}\n`],
  ]) {
    const { tree } = cloneLab(t, 'tycon/installed');
    prepare(path.join(tree, '.git'));
    assert.deepStrictEqual(mod.writeRetiredHookStubs(tree, RETIRED_IN_CLONE), written, name);
    for (const rel of [hook, skill]) assert.strictEqual(fs.existsSync(path.join(tree, ...rel.split('/'))), written.includes(rel), `${name}: ${rel}`);
    if (text !== null) assert.strictEqual(fs.readFileSync(path.join(tree, '.git', 'info', 'exclude'), 'utf8'), text, name);
  }
});

// 🔴 Falla con: tratar como instalado un clon de trabajo o una copia de trabajo del clon instalado: el aplicador
//    escribiría en el repo de quien programa.
test('RetiredHook_WorkClone_NothingChanges_ByteByByte @T-2282', (t) => {
  for (const branch of ['main', 'tycon/installed-otra']) {
    const { L, tree } = cloneLab(t, branch);
    const before = hashTree(tree);
    const r = run(L);
    assert.strictEqual(r.status, 0, r.stderr);
    assertSameTree(before, hashTree(tree), branch);
  }
  const { L, tree, git } = cloneLab(t, 'tycon/installed');
  const copy = path.join(L.base, 'copy');
  git('worktree', 'add', '-q', '-b', 'otra', copy);
  const before = [hashTree(copy), hashTree(tree)];
  assert.deepStrictEqual(mod.writeRetiredHookStubs(copy, RETIRED_IN_CLONE), []);
  assertSameTree(before[0], hashTree(copy), 'una copia de trabajo del clon instalado');
  assertSameTree(before[1], hashTree(tree), 'el clon instalado, desde su copia de trabajo');
});

// 🔴 Falla con: que lo del clon cambie algo en una instalación que no lo es: un archivo de más en la versión bajada, un
//    byte distinto en los suyos, o un registro de ganchos que dependa de si el árbol es un clon.
test('RetiredHook_ReleaseCopy_OnlyTheStubIsNew_SettingsSameAsInAClone_ByteByByte @T-2282', (t) => {
  const release = lab(t, { list: RETIRED_LIST(RETIRED_IN_CLONE), files: ['@tcg:a.js', 'tycon-pipeline/scripts/stays.js'] });
  const tree = path.dirname(path.dirname(release.hooksDir));
  fs.writeFileSync(path.join(tree, '.tycon-release.json'), '{}\n');
  const before = hashTree(tree).split('\n');
  const r = run(release);
  assert.strictEqual(r.status, 0, r.stderr);
  const added = hashTree(tree).split('\n').filter((l) => !before.includes(l));
  const stubSha = crypto.createHash('sha256').update(mod.RETIRED_HOOK_TEXT).digest('hex');
  assert.deepStrictEqual(added, [`${path.join('scripts', 'hooks', 'gone.js')}:${stubSha}`], 'lo único nuevo es el archivo mínimo de siempre');
  assert.ok(before.every((l) => hashTree(tree).split('\n').includes(l)), 'y lo demás queda igual');

  // el registro de ganchos es el mismo, byte por byte, en la versión bajada, en el clon instalado y en uno de trabajo
  // salvo la carpeta de cada laboratorio, que en Windows sale con «\», con «\\» o con «/»
  const bytes = (L) => [JSON.stringify(L.base).slice(1, -1), L.base, L.base.replace(/\\/g, '/')]
    .reduce((text, form) => text.split(form).join('<base>'), fs.readFileSync(L.settingsPath, 'utf8'));
  for (const branch of ['tycon/installed', 'main']) {
    const { L } = cloneLab(t, branch);
    assert.strictEqual(run(L).status, 0);
    assert.strictEqual(bytes(L), bytes(release), branch);
  }
});

// 🔴 Falla con: una lista de retirados a la que le falta alguno de los nueve (una mezcla que se quedó con un solo lado):
//    su registro viejo queda en settings.json y la sesión lo sigue llamando; o el medidor del turno que no entra en sus
//    dos eventos.
test('RetiredMeters_RealList_OldRegistrationsLeave_StubsWritten_TurnMeterInBothEvents @T-2222', (t) => {
  const RETIRED = ['failed-query-notice.js', 'missing-path-notice.js', 'push-phantom-ref-notice.js',
    'response-style-meter.js', 'response-style-notice.js', 'blocking-meter.js', 'blocking-notice.js',
    'large-read-meter.js', 'large-read-notice.js'].map((n) => `scripts/hooks/${n}`);
  const real = JSON.parse(fs.readFileSync(LIST, 'utf8'));
  assert.deepStrictEqual(RETIRED.filter((p) => !real.superseded.includes(p)), [], 'la lista real saca los nueve');

  const list = LIST_OF([H('Stop', '', '@tcg:turn-meter.js'), H('UserPromptSubmit', '', '@tcg:turn-meter.js')], { superseded: real.superseded });
  const L = lab(t, { list, files: ['@tcg:turn-meter.js'] });
  const tree = path.dirname(path.dirname(L.hooksDir));
  fs.writeFileSync(path.join(tree, '.tycon-release.json'), '{}\n');
  // el settings.json de una máquina con la versión de antes: cada uno registrado como lo dejaba el aplicador, y uno de la persona
  const old = (p) => ({ type: 'command', command: `node "${path.join(tree, p)}"` });
  const mine = { type: 'command', command: 'node /Users/x/mi-gancho.js' };
  fs.writeFileSync(L.settingsPath, JSON.stringify({ hooks: {
    Stop: [{ hooks: RETIRED.filter((p) => /-meter\.js$/.test(p)).map(old).concat(mine) }],
    UserPromptSubmit: [{ hooks: RETIRED.filter((p) => /-notice\.js$/.test(p) && !/failed|missing|phantom/.test(p)).map(old) }],
    PostToolUse: [{ hooks: RETIRED.filter((p) => /failed|missing|phantom/.test(p)).map(old) }],
  } }, null, 2) + '\n');

  const r = run(L);
  assert.strictEqual(r.status, 0, r.stderr);
  const s = settingsOf(L);
  const all = Object.keys(s.hooks).flatMap((ev) => commandsOf(s, ev));
  assert.deepStrictEqual(RETIRED.filter((p) => all.some((c) => c.includes(path.basename(p)))), [], 'no queda ningún registro viejo');
  assert.ok(commandsOf(s, 'Stop').includes(mine.command), 'el gancho de la persona queda');
  for (const ev of ['Stop', 'UserPromptSubmit']) {
    assert.strictEqual(commandsOf(s, ev).filter((c) => c.includes('turn-meter.js')).length, 1, `el medidor del turno, una vez en ${ev}`);
  }
  for (const p of RETIRED) {
    assert.strictEqual(fs.readFileSync(path.join(tree, p), 'utf8'), mod.RETIRED_HOOK_TEXT, `${p}: el archivo mínimo, para la sesión abierta`);
  }
});

// 🔴 Falla con: un archivo mínimo que no lee la entrada entera (con una grande, quien escribe se traba o recibe EPIPE),
//    que imprime algo o que sale distinto de 0, como programa o en su hilo del grupo de los frenos de consola.
test('RetiredHook_Stub_ReadsBigInput_ExitsZero_PrintsNothing_AsProgramAndInGroupThread @cartel-gancho-borrado', async (t) => {
  const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'retired-stub-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const stub = path.join(base, 'gone.js');
  fs.writeFileSync(stub, mod.RETIRED_HOOK_TEXT);
  const bigInput = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'x'.repeat(4 * 1024 * 1024) } });
  const r = spawnSync(process.execPath, [stub], { input: bigInput, encoding: 'utf8', windowsHide: true });
  assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, '', ''], 'como programa');

  // en su hilo, como lo corre pre-bash-group.js: la entrada la da el envoltorio y la salida va a su archivo
  const { Worker } = require('worker_threads');
  const outFile = path.join(base, 'out.jsonl');
  const worker = new Worker(path.join(ROOT, 'scripts', 'lib', 'pre-bash-member.js'), {
    workerData: { preBash: { member: stub, input: bigInput, outFile, nested: false } }, argv: [], env: {}, stdout: true, stderr: true,
  });
  worker.stdout.resume();
  worker.stderr.resume();
  const code = await new Promise((resolve, reject) => { worker.on('error', reject); worker.on('exit', resolve); });
  assert.strictEqual(code, 0, 'en su hilo');
  assert.strictEqual(fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : '', '', 'en su hilo no anota salida');
});
