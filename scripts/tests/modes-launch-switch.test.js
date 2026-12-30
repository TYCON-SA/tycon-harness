'use strict';
// modes-launch-switch.test.js — las fechas de scripts/lib/modes-launch.js son la única llave de los modos de trabajo: la
// elección (work-mode-choice.js), el portón de la CI (work-mode-gate.js, tycon-ci-gate.js) y el aviso las leen a ellas.
//
// Lo que no se puede perder:
//   · sin fechas, el portón no mira el modo y la entrada no pregunta nada, en ningún repo;
//   · la fecha del arnés no prende un producto, ni en la entrada ni en el portón;
//   · ninguna variable de la máquina cambia la fecha ni el grupo de un repo;
//   · un pedido sin modo elegido no se frena por eso, traiga documentos o programas.
//
// stable-data: las fechas se fijan dentro del proceso y el día se pasa como argumento; los repos son temporales y sin red.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { fakeHomeEnv } = require('../../skills/tycon-pipeline/scripts/tests/lib/fake-home.js');

const ROOT = path.resolve(__dirname, '..', '..');
const LIB = path.join(ROOT, 'scripts', 'lib');
const ML = require(path.join(LIB, 'modes-launch.js'));
const WMG = require(path.join(LIB, 'work-mode-gate.js'));
const WMC = require(path.join(LIB, 'work-mode-choice.js'));
const gate = require(path.join(ROOT, 'scripts', 'ci', 'tycon-ci-gate.js'));
const { sinGitDelPadre } = require(path.join(LIB, 'clean-git-env.js'));
const NAMES = ['MODES_FROM_HARNESS', 'MODES_FROM_PRODUCTS', 'MODES_PLANNED_PRODUCTS'];
const FACTORY = Object.fromEntries(NAMES.map((n) => [n, ML[n]]));
const HARNESS_URL = require(path.join(ROOT, 'scripts', 'setup', 'public-remotes.json')).remotes[0];
const PRODUCT_URL = 'https://git.example/acme/product.git';

const temporary = [];
process.on('exit', () => { for (const d of temporary) fs.rmSync(d, { recursive: true, force: true }); });
function tmp(prefix) { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix))); temporary.push(d); return d; }
const ENV_GIT = { ...sinGitDelPadre(), GIT_CONFIG_NOSYSTEM: '1' };
function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=Dev Uno', '-c', 'user.email=dev@example.com', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', ...args],
    { cwd, encoding: 'utf8', windowsHide: true, env: ENV_GIT });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function write(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
}
/** Un repo con ese `origin`, `main` con `base` y una rama de trabajo. `commit` guarda archivos y corre pasos de git. */
function repo(url, base = {}) {
  const dir = tmp('modes-switch-');
  git(dir, 'init', '-q', '-b', 'main');
  write(dir, { 'README.md': 'hola\n', ...base });
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'remote', 'add', 'origin', url);
  git(dir, 'checkout', '-q', '-b', 'wt/x');
  return { dir, base: git(dir, 'rev-parse', 'main'), commit(files = {}, steps = []) {
    write(dir, files);
    for (const s of steps) git(dir, ...s);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'cambio');
    return this;
  } };
}
function withDates({ harness = null, products = null, planned = products }, fn) {
  Object.assign(ML, { MODES_FROM_HARNESS: harness, MODES_FROM_PRODUCTS: products, MODES_PLANNED_PRODUCTS: planned });
  try { return fn(); } finally { Object.assign(ML, FACTORY); }
}
const HARNESS = repo(HARNESS_URL).commit({ 'src/a.js': '1\n' });
const PRODUCT = repo(PRODUCT_URL).commit({ 'src/a.js': '1\n' });
/** Con un registro del modo que no se puede leer: el portón lo rechaza, y con eso se ve si avisa o frena. */
const unreadable = (url) => repo(url).commit({ 'src/a.js': '1\n', '.tycon/work-mode-choices/a.json': '{' });
const modeRules = (list) => (list || []).map((h) => h.regla).filter((r) => /^modo-/.test(r));
/** Lo que el portón dice del modo de ese pedido ese día: `apagado`, o las reglas que avisan y las que frenan. */
function gateSays(r, today) {
  const out = gate.revisar({ repo: r.dir, base: r.base, hoy: today });
  assert.equal(out.error, undefined, out.error);
  return 'modo' in out && out.modo ? { avisa: modeRules(out.avisos), frena: modeRules(out.hallazgos) } : 'apagado';
}

test('ModesSwitch_ElPorton_TieneLosDiasDeModesLaunch @story-9.24 @ac-2', () => withDates({ harness: '2026-12-31', products: '2027-01-05' }, () => {
  const inGate = { antes: 'apagado', aviso: 'aviso', salida: 'freno' };
  for (const today of ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-04', '2027-01-05', '2027-02-01']) {
    for (const r of [HARNESS.dir, PRODUCT.dir, null]) {
      assert.equal(WMG.faseDe({ repo: r, hoy: today }), inGate[ML.phase(r, today)], `${today} ${r}`);
    }
  }
}));

test('ModesSwitch_SinSaberElRepo_AlcanzaConUnaDeLasDosFechas @story-9.24 @ac-3', () => {
  for (const dates of [{ harness: '2000-01-01' }, { products: '2000-01-01' }]) {
    withDates(dates, () => {
      assert.equal(WMG.faseDe(), 'freno', JSON.stringify(dates));
      assert.equal(WMC.LIVE, true, JSON.stringify(dates));
    });
  }
  withDates({ harness: '2999-01-01' }, () => assert.deepEqual([WMG.faseDe(), WMC.LIVE], ['apagado', false]));
  withDates({}, () => assert.deepEqual([WMG.faseDe(), WMC.LIVE], ['apagado', false], 'sin fechas, nada'));
});

test('ModesSwitch_FechaMalEscrita_ElPortonFrena @story-9.24 @ac-2', () => withDates({ harness: '31/12/2026' }, () => {
  assert.equal(WMG.faseDe({ repo: HARNESS.dir, hoy: '2026-12-01' }), 'freno');
}));

test('ModesLaunch_UnaSolaLlave @story-9.24 @ac-3 @ac-32', () => {
  const files = git(ROOT, 'ls-files', '--', 'scripts', 'skills').split('\n').filter((f) => /\.(js|sh)$/.test(f) && !/(^|\/)(tests|vendor|controls-bench)\//.test(f));
  assert.ok(files.length > 100, 'miró el código');
  const own = files.map((f) => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')]).filter(([, t]) => /work-mode|run-mode|modes-launch|WMC\b/.test(t) || /buildModel/.test(t));
  const other = own.filter(([, t]) => /\bLIVE\s*=[^=]|\bMODE_GATE_FROM\b/.test(t)).map(([f]) => f);
  assert.deepEqual(other, [], 'otra llave de los modos además de las fechas');
  // sin repo a la vista se pregunta por `LIVE`, que lee las fechas («¿se prendió algún grupo?»); con repo, por el suyo
  const sinRepo = own.filter(([, t]) => /\.LIVE\b/.test(t)).map(([f]) => f).sort();
  assert.deepEqual(sinRepo, ['scripts/hooks/owner-approval-record.js', 'scripts/site/tabs/how-it-works.js', 'scripts/site/tabs/work-modes-page.js', 'scripts/tools/coordination.js']);
});

test('ModesSwitch_NingunaVariableCambiaElGrupoNiLaFecha @story-9.24 @ac-4', () => {
  const pre = path.join(tmp('modes-switch-pre-'), 'dates.js');
  fs.writeFileSync(pre, `Object.assign(require(${JSON.stringify(path.join(LIB, 'modes-launch.js'))}), { MODES_FROM_HARNESS: '2026-12-31', MODES_FROM_PRODUCTS: null, MODES_PLANNED_PRODUCTS: null });\n`);
  const code = `const m = require(${JSON.stringify(path.join(LIB, 'modes-launch.js'))}); process.stdout.write(process.argv.slice(1).map((r) => m.phase(r, '2027-01-01')).join(' '));`;
  const run = (env) => {
    const r = spawnSync(process.execPath, ['-r', pre, '-e', code, HARNESS.dir, PRODUCT.dir], { encoding: 'utf8', env: { ...process.env, ...env } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  assert.equal(run({}), 'salida antes');
  // una carpeta propia del arnés que declara el producto como su clon de mantenimiento
  const ownHome = tmp('modes-switch-home-');
  write(ownHome, { 'config.json': JSON.stringify({ paths: { maintainers: PRODUCT.dir } }) });
  for (const env of [{ TYCON_HOME: ownHome },{ TYCON_HARNESS_IDENTITIES: PRODUCT_URL }, { MODES_FROM_PRODUCTS: '2000-01-01' }, { MODES_FROM_HARNESS: '2999-01-01' }, { TYCON_MODES_FROM: '2000-01-01' }]) {
    assert.equal(run(env), 'salida antes', JSON.stringify(env));
  }
});

test('ModesLaunch_GraceDeadlines_NombraCadaFecha @story-9.24 @ac-5', () => {
  // un árbol con sólo el archivo de las fechas, con las tres puestas: la lista de plazos las muestra
  const dir = tmp('modes-switch-deadlines-');
  let text = fs.readFileSync(path.join(LIB, 'modes-launch.js'), 'utf8');
  const dates = { MODES_FROM_HARNESS: '2026-12-31', MODES_FROM_PRODUCTS: '2027-01-05', MODES_PLANNED_PRODUCTS: '2027-01-05' };
  for (const [name, date] of Object.entries(dates)) {
    const line = new RegExp(`^const ${name} = .*;$`, 'm');
    assert.match(text, line);
    text = text.replace(line, `const ${name} = '${date}';`);
  }
  write(dir, { 'scripts/lib/modes-launch.js': text });
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'grace-deadlines.js'), 'list', '--root', dir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  for (const [name, date] of Object.entries(dates)) assert.ok(r.stdout.split('\n').some((l) => l.includes(name) && l.includes(date)), `${name}:\n${r.stdout}`);
});

test('ModesSwitch_ElGanchoConUnError_Sale0YLoDice @story-9.24 @ac-9', () => {
  const home = tmp('modes-switch-home-');
  const pre = path.join(home, 'broken.js');
  fs.writeFileSync(pre, `require(${JSON.stringify(path.join(LIB, 'modes-launch.js'))}).anyLive = () => { throw new Error('forzado'); };\n`);
  const r = spawnSync(process.execPath, ['-r', pre, path.join(ROOT, 'scripts', 'hooks', 'extension-notices.js')], {
    input: JSON.stringify({ session_id: 'ses-1', cwd: PRODUCT.dir, hook_event_name: 'SessionStart' }), encoding: 'utf8',
    env: { PATH: process.env.PATH, ...fakeHomeEnv(home), TYCON_HOME: path.join(home, '.tycon'), TYCON_PACKS_DIR: path.join(home, 'sin-paquetes'), TYCON_INTEGRATIONS_DIR: path.join(home, 'sin-integraciones') },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /modos de trabajo \(forzado\)/);
});

test('ModesSwitch_LaEntrada_PreguntaSoloEnElGrupoPrendido @story-9.24 @ac-1 @ac-3 @ac-13', () => {
  const casa = tmp('modes-switch-casa-');
  const enter = (r, today) => WMC.atEntry({ repo: r.dir, casa, sesion: 'ses-1', presencia: { causa: null }, ahora: Date.parse(`${today}T12:00:00Z`) });
  withDates({}, () => { for (const r of [HARNESS, PRODUCT]) assert.equal(enter(r, '2099-01-01'), null, 'sin fechas no pregunta'); });
  withDates({ harness: '2026-12-31' }, () => {
    assert.equal(enter(HARNESS, '2026-12-30'), null, 'el día anterior, no');
    assert.ok(enter(HARNESS, '2026-12-31').cuadro, 'desde ese día, el cuadro');
    assert.equal(enter(PRODUCT, '2099-01-01'), null, 'la fecha del arnés no prende un producto');
  });
  // en los días de aviso el portón avisa y la entrada todavía no pregunta
  withDates({ harness: '2026-12-31', products: '2027-01-05' }, () => {
    assert.equal(enter(PRODUCT, '2027-01-04'), null);
    assert.ok(enter(PRODUCT, '2027-01-05').cuadro);
  });
  assert.equal(fs.existsSync(path.join(PRODUCT.dir, '.tycon')), false, 'nadie escribió un registro');
});

test('CiGate_FechaPorGrupo_AvisaYFrena @story-9.24 @ac-15', () => {
  const rejected = ['modo-registro-rechazado'];
  const [harness, product] = [HARNESS_URL, PRODUCT_URL].map(unreadable);
  withDates({}, () => { for (const r of [harness, product]) assert.equal(gateSays(r, '2099-01-01'), 'apagado'); });
  withDates({ harness: '2026-12-31', products: '2027-01-10' }, () => {
    assert.equal(gateSays(product, '2026-12-31'), 'apagado', 'diez días antes, como hoy');
    assert.deepEqual(gateSays(product, '2027-01-09'), { avisa: rejected, frena: [] });
    assert.deepEqual(gateSays(product, '2027-01-10'), { avisa: [], frena: rejected });
    assert.equal(gateSays(harness, '2026-12-30'), 'apagado', 'el arnés no tiene días de aviso');
    assert.deepEqual(gateSays(harness, '2026-12-31'), { avisa: [], frena: rejected });
  });
  // el aviso dice la fecha de su grupo
  withDates({ harness: '2026-12-31', products: '2027-01-10' }, () => {
    const out = gate.revisar({ repo: product.dir, base: product.base, hoy: '2027-01-09' });
    assert.match(out.avisos.find((h) => h.regla === 'modo-registro-rechazado').mensaje, /desde el 2027-01-10, frena/);
  });
});

test('CiGate_SoloConstancias_MiraLaFechaDelGrupo @story-9.24 @ac-3 @ac-15', () => {
  // la pasada que mira sólo las constancias: la carpeta de los modos cuenta en el grupo prendido, y en el otro no
  const record = { '.tycon/work-mode-choices/a.json': `${JSON.stringify({ version: 1, como: 'click', modo: 'improvement' })}\n` };
  const on = '2000-01-01';
  const home = tmp('modes-switch-home-');
  const rules = (r, dates, where) => {
    const pre = path.join(tmp('modes-switch-pre-'), 'dates.js');
    fs.writeFileSync(pre, `Object.assign(require(${JSON.stringify(path.join(LIB, 'modes-launch.js'))}), ${JSON.stringify({ MODES_FROM_HARNESS: null, MODES_FROM_PRODUCTS: null, ...dates })});\n`);
    const p = spawnSync(process.execPath, ['-r', pre, path.join(ROOT, 'scripts', 'ci', 'tycon-ci-gate.js'), '--repo', r.dir, ...where, '--only-signed-records', '--json'],
      { encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home), TYCON_CI_BASE: '' } });
    const found = JSON.parse(p.stdout).hallazgos.map((h) => h.regla);
    assert.equal(p.status, found.length ? 1 : 0, p.stderr);
    return found;
  };
  const asks = [gate.REGLA_DEL_CUADRO];
  for (const staged of [false, true]) {
    const [harness, product] = [HARNESS_URL, PRODUCT_URL].map((url) => {
      const r = repo(url);
      if (!staged) return r.commit(record);
      write(r.dir, record);
      git(r.dir, 'add', '-A');
      return r;
    });
    const both = (dates) => [harness, product].map((r) => rules(r, dates, staged ? ['--staged'] : ['--base', r.base]));
    const how = staged ? 'antes del commit' : 'en el pedido';
    assert.deepEqual(both({}), [[], []], `sin fechas, ${how}`);
    assert.deepEqual(both({ MODES_FROM_HARNESS: on }), [asks, []], `el arnés prendido, ${how}`);
    assert.deepEqual(both({ MODES_FROM_PRODUCTS: on }), [[], asks], `los productos prendidos, ${how}`);
    assert.deepEqual(both({ MODES_FROM_HARNESS: on, MODES_FROM_PRODUCTS: on }), [asks, asks], `los dos, ${how}`);
  }
});

test('Gate_SinModoElegido_NoFrena_ConDocumentosNiConProgramas @story-9.24 @ac-15', () => {
  const docs = { 'specs/story-1.2-una.md': '# una\n', 'docs/fotos/a.png': 'x', '.specs/epic-1.md': '# e\n' };
  const says = (files, steps) => gateSays(repo(PRODUCT_URL, { 'src/viejo.js': 'uno\ndos\ntres\n' }).commit(files, steps), '2027-01-05');
  withDates({ harness: '2026-12-31', products: '2027-01-05' }, () => {
    const cases = { 'sólo documentos': [docs], 'con un programa': [{ ...docs, 'src/a.js': '1\n' }], 'borrar un programa': [{}, [['rm', '-q', 'src/viejo.js']]], vacío: [{}] };
    for (const [name, args] of Object.entries(cases)) assert.deepEqual(says(...args), { avisa: [], frena: [] }, name);
    // el día ya frena: un registro que no se puede leer no pasa por «sin modo»
    assert.deepEqual(gateSays(unreadable(PRODUCT_URL), '2027-01-05').frena, ['modo-registro-rechazado']);
  });
});
