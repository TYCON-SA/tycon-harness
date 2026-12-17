'use strict';
/**
 * registry-check.test.js — lo instalado contra lo declarado, en el arranque del arnés.
 *
 * Una vez por día, después de que el aplicador corrió bien, el arranque le pide su plan sin escribir y mira lo que
 * registra en la configuración de la herramienta (ganchos, la línea de pull, ajustes). Lo que no sale «igual» se dice
 * en el aviso de arranque.
 *
 * Qué fija:
 *   T1 con todo igual no hay aviso y se mira una vez por día; las piezas que no son del registro no cuentan;
 *   T2 una diferencia se nombra en el aviso (cuántas y cuáles) y se vuelve a mirar en cada arranque hasta que salga igual;
 *   T3 no poder mirar no es «todo igual»: se dice y se reintenta; un aplicador apagado, o que no sabe dar su plan, no es
 *      una falla y no avisa;
 *   T4 el aviso de un arranque anterior no se arrastra: se saca sin tocar los avisos de al lado;
 *   T5 el arranque lo pide de verdad: con un aplicador de juguete que deja un gancho por cambiar, el aviso sale sumado
 *      al que ya había y dice cómo apagarla; con todo igual no suma nada; con el aplicador en error, o apagada, no mira;
 *   T6 el registro de ganchos de Codex entra preguntándole a su despliegue en seco: «cambiaría» es una diferencia, no
 *      poder preguntarle no es «igual», y sólo se pregunta en una máquina que lleva Codex;
 *   T7 la huella del despliegue de Codex toma del registro de Claude Code sólo sus servidores MCP: lo que ese archivo
 *      cambia por su cuenta no la mueve (si la moviera, el plan diría en cada arranque que Codex va a cambiar);
 *   T8 el despliegue de Codex vuelve a correr si su registro de ganchos cambió desde el último despliegue: así un
 *      gancho sacado o cambiado a mano se repone en el arranque siguiente;
 *   T9 el arranque de una versión bajada (release.js) lo pide de verdad: el aviso llega al estado; con una diferencia
 *      anotada, el arranque siguiente no saltea el aplicador; y en el que lo saltea no se mira;
 *   T10 el aviso de una diferencia es rojo y dice en qué difiere cada pieza (falta, sobra, distinta); una acción que no
 *      conoce sale tal cual; y el comienzo del aviso no cambia, así el arranque lo sigue reconociendo y limpiando.
 *
 * 🔴 No toca la casa real: todo el archivo corre con una carpeta temporal como casa (se pone antes de cargar nada del
 *    arnés), cada caso usa además la suya, y T5 y T6 un árbol de juguete.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

// la casa de toda la prueba es una carpeta temporal, desde antes de cargar nada del arnés: T8 y T9 corren dentro de
// este proceso, y lo que una pieza resuelva por la casa cae acá
const FAKE_HOME = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'registry-check-home-'));
process.env.HOME = FAKE_HOME;
process.env.USERPROFILE = FAKE_HOME;
test.after(() => fs.rmSync(FAKE_HOME, { recursive: true, force: true }));

const ROOT = path.resolve(__dirname, '..', '..');
const HEALTH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'health.js'));
const HARNESS_FILE = path.join(ROOT, 'scripts', 'setup', 'harness.js');
const DAY_MS = HEALTH.REGISTRY_EVERY_MS;
const NOW = Date.parse('2026-12-08T12:00:00.000Z');
const MINUTE_MS = 60 * 1000;

const piece = (kind, id, action) => ({ kind, where: '/lab/settings.json', id, action });
const equalPlan = () => ({ ok: true, known: true, pieces: [
  piece('hook', 'PreToolUse:@tcg:brake.js', 'keep'),
  piece('setting', 'cleanupPeriodDays', 'keep'),
  piece('pull-line', 'git pull --ff-only', 'keep'),
  // lo que el aplicador hace fuera del registro (el despliegue de Codex, un archivo) no es de esta comprobación
  piece('codex', 'hooks.json', 'update'),
  piece('file', 'commands/lab.md', 'add'),
] });
const neverAsked = () => { throw new Error('pidió el plan cuando no tocaba'); };

test('T1 RegistryCheck_AllEqual_NoNotice_LooksOncePerDay_OtherKindsDoNotCount', () => {
  const first = HEALTH.registryCheck({ record: undefined, now: NOW, plan: equalPlan });
  assert.deepStrictEqual([first.checked, first.notice], [true, null]);
  assert.deepStrictEqual(first.record, { at: '2026-12-08T12:00:00.000Z' });
  assert.ok(first.log.some((l) => /todo igual/.test(l)), first.log.join(' | '));
  // el mismo día no vuelve a pedir el plan
  const later = HEALTH.registryCheck({ record: first.record, now: NOW + 60 * MINUTE_MS, plan: neverAsked });
  assert.deepStrictEqual([later.checked, later.notice, later.record, later.log], [false, null, first.record, []]);
  // pasado un día, sí
  assert.strictEqual(HEALTH.registryCheck({ record: first.record, now: NOW + DAY_MS, plan: equalPlan }).checked, true);
  // una anotación ilegible o con fecha del futuro no deja la comprobación apagada
  for (const record of [null, 'ayer', {}, { at: 'no es una fecha' }, { at: '2030-01-01T00:00:00.000Z' }]) {
    assert.strictEqual(HEALTH.registryCheckDue(record, NOW), true, JSON.stringify(record));
  }
});

test('T2 RegistryCheck_Drift_NoticeNamesThePieces_LooksAgainEveryStartupUntilEqual', () => {
  const drifted = () => ({ ok: true, known: true, pieces: [
    piece('hook', 'PreToolUse:@tcg:brake.js', 'update'),
    piece('hook', 'Stop:@tcg:meter.js', 'add'),
    piece('hook', 'Stop:@tcg:old.js', 'remove'),
    piece('pull-line', 'git pull', 'update'),
    piece('setting', 'cleanupPeriodDays', 'add'),
    piece('hook', 'SessionStart:@tcg:equal.js', 'keep'),
    piece('codex', 'hooks.json', 'update'),
  ] });
  const out = HEALTH.registryCheck({ record: undefined, now: NOW, plan: drifted });
  assert.match(out.notice, /^lo instalado no es igual a lo declarado: 🔴 5 pieza\(s\) del registro siguen distintas después de aplicar \(PreToolUse:@tcg:brake\.js \(distinta\), Stop:@tcg:meter\.js \(falta\), Stop:@tcg:old\.js \(sobra\) y 2 más\)/);
  assert.ok(!out.notice.includes('·'), `el aviso trae el separador de avisos: ${out.notice}`);
  assert.deepStrictEqual(out.record, { at: '2026-12-08T12:00:00.000Z', pending: 5 });
  assert.ok(out.log.some((l) => l.includes('setting cleanupPeriodDays (add)') && !l.includes('codex')), out.log.join(' | '));
  // con una diferencia anotada se mira otra vez en el arranque siguiente, sin esperar un día
  let asked = 0;
  const fixed = HEALTH.registryCheck({ record: out.record, now: NOW + MINUTE_MS, plan: () => { asked += 1; return equalPlan(); } });
  assert.deepStrictEqual([asked, fixed.notice, fixed.record], [1, null, { at: '2026-12-08T12:01:00.000Z' }]);
});

test('T3 RegistryCheck_CannotLook_IsNotEqual_ApplierOffIsNotAFailure', () => {
  const blind = [
    () => ({ ok: false, reason: 'el aplicador salió 1 al armar su plan · con un separador adentro' }),
    () => { throw new Error('sin carpeta temporal'); },
    () => ({ ok: true, known: true, pieces: 'no es una lista' }),
    () => null,
  ];
  for (const plan of blind) {
    const out = HEALTH.registryCheck({ record: undefined, now: NOW, plan });
    assert.match(String(out.notice), /^no pude comparar lo instalado con lo declarado \(/, String(out.notice));
    assert.ok(!out.notice.includes('·'), out.notice);
    assert.ok(out.record.problem, JSON.stringify(out.record));
    assert.strictEqual(HEALTH.registryCheckDue(out.record, NOW + MINUTE_MS), true, 'un «no pude» no se reintenta en el arranque siguiente');
  }
  for (const plan of [() => ({ ok: true, known: true, pieces: [], off: true }), () => ({ ok: true, known: false, pieces: [] })]) {
    const out = HEALTH.registryCheck({ record: undefined, now: NOW, plan });
    assert.strictEqual(out.notice, null, 'un aplicador apagado o sin plan dio un aviso');
    assert.ok(out.record.skipped && !out.record.problem && !out.record.pending, JSON.stringify(out.record));
    assert.strictEqual(HEALTH.registryCheckDue(out.record, NOW + MINUTE_MS), false, 'sin con qué comparar, se pregunta en cada arranque');
  }
});

test('T4 RegistryCheck_OldNoticeIsStripped_NeighboursStay', () => {
  const drift = HEALTH.registryNoticeOf({ pending: [{ kind: 'hook', id: 'Stop:@tcg:meter.js', action: 'update' }] });
  const blind = HEALTH.registryNoticeOf({ problem: 'el aplicador salió 1' });
  for (const own of [drift, blind]) {
    assert.strictEqual(HEALTH.stripRegistryNotice(own), null);
    assert.strictEqual(HEALTH.stripRegistryNotice(`hay una versión nueva · ${own}`), 'hay una versión nueva');
    assert.strictEqual(HEALTH.stripRegistryNotice(`${own} · herramienta sin enchufar: codex`), 'herramienta sin enchufar: codex');
    assert.strictEqual(HEALTH.stripRegistryNotice(`hay una versión nueva · ${own} · herramienta sin enchufar: codex`), 'hay una versión nueva · herramienta sin enchufar: codex');
  }
  assert.strictEqual(HEALTH.stripRegistryNotice('hay una versión nueva'), 'hay una versión nueva');
  for (const empty of [null, undefined, '']) assert.strictEqual(HEALTH.stripRegistryNotice(empty), null);
  assert.strictEqual(HEALTH.registryNoticeOf({ pending: [] }), null);
});

// 🔴 Falla con: un aviso de diferencia sin la marca roja, que nombra la pieza sin decir en qué difiere, o que pone la
//    marca adelante (el arranque ya no lo reconoce por su comienzo y el aviso viejo se arrastra).
test('T10 RegistryCheck_DriftNotice_IsRed_SaysWhatDiffersPerPiece @story-10.1 @ac-2 @ac-5 @ac-6 @ac-7', () => {
  const notice = HEALTH.registryNoticeOf({ pending: [
    { kind: 'hook', id: 'Stop:@tcg:meter.js', action: 'add' },
    { kind: 'hook', id: 'Stop:@tcg:old.js', action: 'remove' },
    { kind: 'hook', id: 'PreToolUse:@tcg:brake.js', action: 'update' },
  ] });
  assert.strictEqual(notice, 'lo instalado no es igual a lo declarado: 🔴 3 pieza(s) del registro siguen distintas después de aplicar (Stop:@tcg:meter.js (falta), Stop:@tcg:old.js (sobra), PreToolUse:@tcg:brake.js (distinta)), el registro del arranque (startup.log) las detalla');
  // una acción que no conoce sale tal cual, sin el separador de avisos
  const odd = HEALTH.registryNoticeOf({ pending: [{ kind: 'setting', id: 'cleanupPeriodDays', action: 'mueve · algo' }] });
  assert.match(odd, /\(cleanupPeriodDays \(mueve - algo\)\)/, odd);
  assert.ok(!odd.includes('·'), odd);
  // el comienzo no cambia: el arranque lo re-evalúa y la limpieza lo saca entero
  // harness.js no exporta la regla (va sólo a los ayudantes del arranque): se toma del fuente, tal como está escrita
  const literal = /^const REEVALUATED_NOTICE = \/(.+)\/;$/m.exec(fs.readFileSync(HARNESS_FILE, 'utf8'));
  assert.ok(literal, 'no encontré REEVALUATED_NOTICE en harness.js');
  const REEVALUATED_NOTICE = new RegExp(literal[1]);
  for (const own of [notice, odd]) {
    assert.ok(REEVALUATED_NOTICE.test(own), `el arranque no lo reconoce: ${own}`);
    assert.strictEqual(HEALTH.stripRegistryNotice(`hay una versión nueva · ${own} · herramienta sin enchufar: codex`), 'hay una versión nueva · herramienta sin enchufar: codex');
  }
});

/**
 * Una casa y un árbol de juguete para pedirle al programa la comprobación como la pide el arranque. El aplicador de
 * juguete deja, con --plan-json <archivo>, el plan que la prueba preparó; el despliegue de ganchos de Codex de juguete
 * contesta en seco lo que diga LAB_CODEX. Cada uno anota que lo llamaron.
 */
function startupLab(t) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'registry-check-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const tree = path.join(base, 'tree');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(tree, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(tree, 'build'), { recursive: true });
  const planSource = path.join(base, 'plan.json');
  const applierCalls = path.join(base, 'applier-calls.log');
  const codexCalls = path.join(base, 'codex-calls.log');
  fs.writeFileSync(path.join(tree, 'scripts', 'install-tycon-hooks.sh'), [
    '#!/usr/bin/env bash',
    'out=""',
    'while [ "$#" -gt 0 ]; do if [ "$1" = "--plan-json" ]; then out="$2"; fi; shift; done',
    'echo llamado >> "$LAB_APPLIER_CALLS"',
    '[ -n "$out" ] && cat "$LAB_PLAN" > "$out"',
    'exit 0',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(tree, 'build', 'deploy-codex-hooks.js'), [
    "'use strict';",
    "const fs = require('fs');",
    "fs.appendFileSync(process.env.LAB_CODEX_CALLS, `${process.argv.slice(2).join(' ')}\\n`);",
    "if (process.env.LAB_CODEX_LAUNCH) fs.writeFileSync(process.env.LAB_CODEX_LAUNCH, JSON.stringify({ file: __filename, options: process.env.NODE_OPTIONS || '' }));",
    "const says = { same: 'deploy-codex-hooks: sin cambios', would: 'deploy-codex-hooks: CAMBIARÍA (dry-run)', temporary: '⚠ deploy-codex-hooks: NO desplegado — el arnés corre desde una copia temporal (/tmp/x).' };",
    "if (process.env.LAB_CODEX === 'broken') { console.log('✗ deploy-codex-hooks: NO desplegado — la lista de hooks no es JSON'); process.exit(1); }",
    "console.log(says[process.env.LAB_CODEX] || 'otra cosa');",
    '',
  ].join('\n'));
  const snippet = `
    const H = require(process.argv[1]);
    const input = JSON.parse(process.argv[2]);
    const state = input.state;
    const lines = [];
    const ctx = { home: process.env.HOME, env: process.env, platform: process.platform, opts: {} };
    const notice = H.registryCheckNotice(ctx, state, input.tree, input.notice, { applied: input.applied, log: (l) => lines.push(l) });
    process.stdout.write(JSON.stringify({ notice, state, lines }));`;
  const launch = path.join(base, 'codex-launch.json');
  const startup = (pieces, input = {}, codex = 'same', extraEnv = {}) => {
    fs.writeFileSync(planSource, JSON.stringify(pieces));
    const env = Object.assign({}, process.env, { HOME: home, USERPROFILE: home, LAB_PLAN: planSource, LAB_APPLIER_CALLS: applierCalls, LAB_CODEX_CALLS: codexCalls, LAB_CODEX_LAUNCH: launch, LAB_CODEX: codex });
    for (const k of ['TYCON_NO_AUTOINSTALL', 'TYCON_HOME', 'TYCON_HARNESS_LOCK_HELD', 'CODEX_HOME', 'TYCON_RELEASE_LINKS', 'NODE_OPTIONS']) delete env[k];
    Object.assign(env, extraEnv);
    const r = spawnSync(process.execPath, ['-e', snippet, HARNESS_FILE, JSON.stringify(Object.assign({ tree, state: {}, notice: null, applied: true }, input))], { encoding: 'utf8', env, windowsHide: true });
    assert.strictEqual(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const count = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0);
  return {
    home, tree, startup, applierCalls: () => count(applierCalls), codexCalls: () => count(codexCalls),
    codexArgs: () => (fs.existsSync(codexCalls) ? fs.readFileSync(codexCalls, 'utf8').trim().split('\n').pop() : ''),
    codexLaunch: () => JSON.parse(fs.readFileSync(launch, 'utf8')),
  };
}
const NOT_ON_WINDOWS = 'NO MEDIDO: el aplicador de juguete es un guion de bash; en Windows lo mide la ejecución de una máquina de verdad';

test('T5 Startup_AsksTheApplierForItsPlan_AddsTheNotice_SkipsWhenTheApplierFailed', (t) => {
  if (process.platform === 'win32') { t.skip(NOT_ON_WINDOWS); return; }
  const L = startupLab(t);
  const where = path.join(L.home, '.claude', 'settings.json');
  const drifted = [{ kind: 'hook', where, id: 'PreToolUse:@tcg:brake.js', action: 'update' }, { kind: 'hook', where, id: 'Stop:@tcg:meter.js', action: 'keep' }];
  // una diferencia después de aplicar: el aviso se suma al que ya había, y queda anotada
  const a = L.startup(drifted, { notice: 'hay una versión nueva' });
  assert.match(String(a.notice), /^hay una versión nueva · lo instalado no es igual a lo declarado: 🔴 1 pieza\(s\) .*PreToolUse:@tcg:brake\.js/, String(a.notice));
  assert.strictEqual(a.state.registry_check.pending, 1);
  assert.ok(a.lines.some((l) => l.startsWith('startup: lo instalado no es igual a lo declarado')), a.lines.join(' | '));
  assert.strictEqual(L.applierCalls(), 1, 'no le pidió el plan al aplicador');
  // otro arranque, con todo igual: sale sólo el aviso de al lado, y la anotación queda sin pendientes
  const b = L.startup(drifted.map((p) => Object.assign({}, p, { action: 'keep' })), { notice: a.notice, state: a.state });
  assert.strictEqual(b.notice, 'hay una versión nueva');
  assert.ok(!b.state.registry_check.pending, JSON.stringify(b.state));
  assert.strictEqual(L.applierCalls(), 2);
  // ya mirado hoy y sin diferencia: no vuelve a correr el aplicador
  const c = L.startup(drifted, { notice: null, state: b.state });
  assert.deepStrictEqual([c.notice, L.applierCalls()], [null, 2]);
  // con el aplicador en error no se mira (su aviso ya lo dice), y el aviso de un arranque anterior no se arrastra
  const d = L.startup(drifted, { notice: a.notice, state: {}, applied: false });
  assert.deepStrictEqual([d.notice, d.state, L.applierCalls()], ['hay una versión nueva', {}, 2]);
  // una máquina sin Codex: al despliegue de Codex no se le pregunta nada
  assert.strictEqual(L.codexCalls(), 0, 'le preguntó al despliegue de Codex en una máquina que no lo lleva');
  // el aviso dice cómo apagarla, y apagada no le pide nada al aplicador ni arrastra el aviso de antes
  assert.match(a.notice, /\. Apagar: TYCON_REGISTRY_CHECK=0$/, a.notice);
  const off = L.startup(drifted, { notice: a.notice, state: {} }, 'same', { TYCON_REGISTRY_CHECK: '0' });
  assert.deepStrictEqual([off.notice, off.state, L.applierCalls()], ['hay una versión nueva', {}, 2]);
  // apagada tampoco queda la diferencia anotada antes (con ella, el arranque de la versión bajada no saltea el aplicador)
  const offWithDrift = L.startup(drifted, { notice: a.notice, state: { registry_check: a.state.registry_check, tools: ['claude'] } }, 'same', { TYCON_REGISTRY_CHECK: '0' });
  assert.deepStrictEqual([offWithDrift.notice, offWithDrift.state, L.applierCalls()], ['hay una versión nueva', { tools: ['claude'] }, 2]);
});

test('T6 Startup_CodexRegistry_AskedDryRun_WouldChangeIsDrift_CannotAskIsNotEqual_OnlyWhereCodexIsCarried', (t) => {
  if (process.platform === 'win32') { t.skip(NOT_ON_WINDOWS); return; }
  const L = startupLab(t);
  const codexFile = path.join(L.home, '.codex', 'hooks.json');
  // el plan de una máquina que lleva Codex: sus piezas `codex` salen «cambia» aunque nada difiera (el despliegue va a
  // volver a correr), y por sí solas no son una diferencia
  const plan = [
    { kind: 'hook', where: path.join(L.home, '.claude', 'settings.json'), id: 'Stop:@tcg:meter.js', action: 'keep' },
    { kind: 'codex', where: codexFile, id: 'hooks.json', action: 'update' },
    { kind: 'codex', where: path.join(L.home, '.codex', 'config.toml'), id: 'config.toml', action: 'update' },
  ];
  const same = L.startup(plan, {}, 'same');
  assert.strictEqual(same.notice, null, `lo escrito no difiere y hubo aviso: ${same.notice}`);
  assert.deepStrictEqual([L.codexCalls(), L.codexArgs()], [1, '--dry-run'], 'no le preguntó al despliegue de Codex en seco');
  // el despliegue dice que cambiaría: es una diferencia, con su nombre
  const would = L.startup(plan, {}, 'would');
  assert.match(String(would.notice), /^lo instalado no es igual a lo declarado: 🔴 1 pieza\(s\) .*\(codex\/hooks\.json \(distinta\)\)/, String(would.notice));
  assert.strictEqual(would.state.registry_check.pending, 1);
  // no poder preguntarle no es «igual»: se dice, junto con lo que sí se vio distinto
  const broken = L.startup([{ ...plan[0], action: 'update' }, plan[1]], {}, 'broken');
  assert.match(String(broken.notice), /^lo instalado no es igual a lo declarado: 🔴 1 pieza\(s\) .*Stop:@tcg:meter\.js.* · no pude comparar lo instalado con lo declarado \(el despliegue de ganchos de Codex, en seco, no contestó \(salió 1/, String(broken.notice));
  assert.ok(broken.state.registry_check.problem && broken.state.registry_check.pending === 1, JSON.stringify(broken.state));
  // y el aviso doble de un arranque anterior se saca entero
  assert.strictEqual(HEALTH.stripRegistryNotice(`hay una versión nueva · ${broken.notice}`), 'hay una versión nueva');
  // una respuesta que no se entiende tampoco es «igual»
  assert.match(String(L.startup(plan, {}, 'other').notice), /^no pude comparar lo instalado con lo declarado/);
  // desde una copia temporal del árbol no hay con qué comparar: ni diferencia ni falla
  assert.strictEqual(L.startup(plan, {}, 'temporary').notice, null);
  // una máquina que anotó que no lleva Codex: no se le pregunta, aunque el plan traiga sus piezas
  const before = L.codexCalls();
  const off = L.startup(plan, { state: { tools: ['claude'] } }, 'would');
  assert.deepStrictEqual([off.notice, L.codexCalls()], [null, before]);
  // y la que anotó que sí lo lleva, se le pregunta aunque el plan no las traiga
  const on = L.startup([plan[0]], { state: { tools: ['claude', 'codex'] } }, 'would');
  assert.match(String(on.notice), /codex\/hooks\.json/);
  // se le pregunta como se lo despliega: en la forma con enlaces, por el enlace del arnés y con las rutas en el enlace
  // (por la carpeta numerada, sus rutas saldrían distintas de las escritas y diría «cambiaría» en una máquina sana)
  assert.strictEqual(L.codexLaunch().options, '', 'fuera de la forma con enlaces cambió las opciones de Node');
  const link = path.join(L.home, '.tycon', 'harness');
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(L.tree, link, 'dir');
  L.startup(plan, {}, 'same', { TYCON_RELEASE_LINKS: '1' });
  const launched = L.codexLaunch();
  assert.strictEqual(launched.file, path.join(link, 'build', 'deploy-codex-hooks.js'), 'el ensayo no corrió por el enlace del arnés');
  for (const flag of ['--preserve-symlinks', '--preserve-symlinks-main']) assert.ok(launched.options.split(/\s+/).includes(flag), `falta ${flag}: «${launched.options}»`);
});

// 🔴 Falla con: una huella del despliegue de Codex que toma la fecha y el tamaño del registro de Claude Code. Ese
//    archivo cambia todo el tiempo, y el plan diría en cada arranque que las piezas de Codex van a cambiar.
test('T7 CodexDeployFingerprint_TakesOnlyTheMcpServersOfTheClaudeRegistry', (t) => {
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'registry-check-fp-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const file = path.join(base, '.claude.json');
  const deploy = path.join(ROOT, 'build', 'deploy-codex-all.js');
  const fingerprint = () => {
    const env = Object.assign({}, process.env, { HOME: base, USERPROFILE: base });
    for (const k of ['TYCON_HOME', 'CODEX_HOME']) delete env[k];
    const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(require(process.argv[1]).fingerprint())', deploy], { encoding: 'utf8', env, windowsHide: true });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout.split('|').length, 5, `la huella no tiene cinco partes: ${r.stdout}`);
    return r.stdout;
  };
  const absent = fingerprint();
  fs.writeFileSync(file, JSON.stringify({ numStartups: 1, mcpServers: { lab: { command: 'node', args: ['a.js'], env: { A: '1', B: '2' } }, other: { type: 'http', url: 'http://localhost:1' } } }));
  const first = fingerprint();
  assert.notStrictEqual(first, absent, 'con el registro o sin él, la misma huella');
  // lo que Claude Code reescribe por su cuenta (otro tamaño, otra fecha, las claves en otro orden) no mueve la huella
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { other: { url: 'http://localhost:1', type: 'http' }, lab: { env: { B: '2', A: '1' }, args: ['a.js'], command: 'node' } }, numStartups: 2, history: ['una sesión más', 'y otra'] }, null, 2));
  fs.utimesSync(file, new Date('2026-12-01T00:00:00Z'), new Date('2026-12-01T00:00:00Z'));
  assert.strictEqual(fingerprint(), first, 'la huella cambió sin que cambiaran los servidores MCP');
  // lo que el despliegue sí lee, sí la mueve
  fs.writeFileSync(file, JSON.stringify({ numStartups: 2, mcpServers: { lab: { command: 'node', args: ['b.js'], env: { A: '1', B: '2' } }, other: { type: 'http', url: 'http://localhost:1' } } }));
  const changed = fingerprint();
  assert.notStrictEqual(changed, first, 'cambió un servidor MCP y la huella quedó igual');
  // un registro que no se puede leer como JSON no es ni «ausente» ni el de antes
  fs.writeFileSync(file, '{ a medio escribir');
  const unreadable = fingerprint();
  assert.ok(unreadable !== absent && unreadable !== first && unreadable !== changed, 'un registro ilegible dio una huella conocida');
});

// 🔴 Falla con: un despliegue de Codex que sólo corre cuando cambian sus insumos. Un gancho del arnés sacado a mano de
//    su registro quedaría así hasta la versión siguiente.
test('T8 CodexDeploy_RunsAgainWhenItsHookRegistryMoved', (t) => {
  const DEPLOY = require(path.join(ROOT, 'build', 'deploy-codex-all.js'));
  const codexHome = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'registry-check-codex-'));
  t.after(() => fs.rmSync(codexHome, { recursive: true, force: true }));
  assert.strictEqual(DEPLOY.hooksHash(codexHome), 'ausente');
  fs.writeFileSync(path.join(codexHome, 'hooks.json'), '{ "hooks": { "Stop": [] } }\n');
  const deployed = DEPLOY.hooksHash(codexHome);
  assert.match(deployed, /^[0-9a-f]{12}$/);
  const record = { fingerprint: 'a', hooks: deployed };
  // igual que al desplegar: no corre
  assert.strictEqual(DEPLOY.hooksMoved(record, DEPLOY.hooksHash(codexHome)), false);
  assert.strictEqual(DEPLOY.shouldRun('a', 'a', true, false, false).run, false);
  // alguien sacó un gancho: corre, y dice por qué
  fs.writeFileSync(path.join(codexHome, 'hooks.json'), '{ "hooks": {} }\n');
  const moved = DEPLOY.hooksMoved(record, DEPLOY.hooksHash(codexHome));
  assert.strictEqual(moved, true);
  const decision = DEPLOY.shouldRun('a', 'a', true, false, moved);
  assert.deepStrictEqual([decision.run, /registro de ganchos de Codex/.test(decision.motivo)], [true, true], decision.motivo);
  // un sello que no anotó el registro no hace correr por eso
  assert.strictEqual(DEPLOY.hooksMoved({ fingerprint: 'a' }, DEPLOY.hooksHash(codexHome)), false);
  assert.strictEqual(DEPLOY.hooksMoved(null, 'x'), false);
});

// 🔴 Falla con: un arranque de la versión bajada que no pide la comprobación, que la pide como «aplicado» en un arranque
//    que salteó el aplicador, o que con una diferencia anotada sigue salteándolo.
test('T9 ReleaseStartup_AsksForTheCheck_NoticeReachesTheState_DriftMakesTheNextStartupApply_SkippedApplierDoesNotLook', (t) => {
  const RELEASE = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'release.js'));
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'registry-check-release-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const tree = path.join(base, 'tree');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.mkdirSync(tree, { recursive: true });
  const kept = path.join(home, '.claude', 'kept.txt');
  fs.writeFileSync(kept, 'una pieza registrada\n');
  // el salteo del aplicador es de Windows: la variable de pruebas deja ejercerlo en cualquier plataforma
  const ctx = { home, env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH, TYCON_HARNESS_APPLIER_PLATFORM: 'win32' }, platform: process.platform, opts: {} };
  const state = {
    schema: 1, mode: 'developer', tree, sources: [], tools: ['claude'],
    version: { number: '2026.12.08.1' }, last_health_version: '2026.12.08.1', last_health: '2026-12-08T00:00:00.000Z',
    managed: [{ kind: 'file', where: kept, id: 'kept.txt' }],
  };
  const DRIFT = 'lo instalado no es igual a lo declarado: 1 pieza(s) del registro siguen distintas después de aplicar (Stop:@tcg:meter.js)';
  let applierRuns = 0;
  const asked = [];
  let next = { record: { at: '2026-12-08T12:00:00.000Z', pending: 1 }, notice: DRIFT };
  const H = {
    settingsPath: () => path.join(home, '.claude', 'settings.json'),
    policyOf: () => ({ channel: 'stable', apply: 'ask', enabled: false, errors: [] }),
    REEVALUATED_NOTICE: /^lo instalado no es igual a lo declarado/,
    applyPolicy: () => ({ channelChanged: false }),
    takeSnapshot: () => null, finishSnapshot: () => {}, engramOn: () => false,
    profileSwitch: () => ({ notice: null, switching: false, snap: null, profile: null }),
    runApplier: () => { applierRuns += 1; return { ok: true, status: 0, out: '', report: [], shared: [], warnings: [], reason: null }; },
    recordPieces: () => {}, runHealth: () => ({ ok: true, failures: [] }), holdText: () => 'una retención', toolNotice: () => null,
    hooksPathUnattended: (c, s, tr, p, o) => ({ notice: o.notice }), harnessNodeNotice: (n) => n, packRetiredLine: () => null,
    // la comprobación de juguete: anota con qué «aplicado» la pidieron y, si miró, deja lo que la prueba preparó
    registryCheckNotice: (c, s, tr, notice, o) => {
      asked.push({ applied: o.applied, tree: tr });
      if (!o.applied) return notice;
      s.registry_check = next.record;
      return next.notice ? (notice ? `${notice} · ${next.notice}` : next.notice) : notice;
    },
  };
  const startup = () => RELEASE.startup(ctx, state, H, { log: () => {} });
  // 1 · el aplicador corre, la comprobación se pide con «aplicado», su aviso llega al estado, y con la diferencia
  //     anotada no queda la clave que dejaría saltear el aplicador
  assert.strictEqual(startup().code, 0);
  assert.deepStrictEqual([applierRuns, asked], [1, [{ applied: true, tree }]]);
  assert.ok(String(state.notice).includes(DRIFT), `el aviso no llegó al estado: ${state.notice}`);
  assert.strictEqual(state.last_apply_key, undefined, 'con una diferencia anotada quedó la clave que saltea el aplicador');
  // 2 · por eso el arranque siguiente aplica y vuelve a mirar; ya igual, no queda aviso y la clave queda
  next = { record: { at: '2026-12-08T12:01:00.000Z' }, notice: null };
  startup();
  assert.deepStrictEqual([applierRuns, asked[1].applied], [2, true]);
  assert.ok(!state.notice, `quedó un aviso con todo igual: ${state.notice}`);
  assert.strictEqual(typeof state.last_apply_key, 'string', 'un arranque sano y sin diferencia no dejó la clave');
  // 3 · sin nada nuevo, el aplicador se saltea, y entonces no se mira
  startup();
  assert.deepStrictEqual([applierRuns, asked[2].applied], [2, false], 'se miró (o se aplicó) en un arranque que salteó el aplicador');
  // 4 · un «no pude mirar» anotado tampoco deja saltear el aplicador en el arranque siguiente
  delete state.last_apply_key;
  next = { record: { at: '2026-12-08T12:02:00.000Z', problem: 'el aplicador no dio su plan' }, notice: 'no pude comparar lo instalado con lo declarado (el aplicador no dio su plan)' };
  startup();
  assert.deepStrictEqual([applierRuns, state.last_apply_key], [3, undefined]);
});
