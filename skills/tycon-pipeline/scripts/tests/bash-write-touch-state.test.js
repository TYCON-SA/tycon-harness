'use strict';
// bash-write-touch-state.test.js — crear o vaciar un archivo en la carpeta del estado es escribirlo (T-1039).
// El freno de escrituras por consola no veía `touch`: crear vacío el botón de pánico (`STOP_AUTONOMY`) apagaba el control
// de cierre de todas las ejecuciones de la máquina, sin firma y sin rastro. Ahora cada forma de crear vacío frena en el
// estado; la misma forma en una carpeta temporal pasa, y `touch` sobre un código o una historia decide lo mismo que antes.
// El botón de pánico vale sólo como un archivo común con el motivo adentro: un archivo vacío no detiene nada.
// Ningún caso se corre: el freno sólo lee el comando. La casa es de prueba (mkdtemp).
const test = require('node:test');
const { sh } = require('../../../../scripts/tests/lib/shell-path.js');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { fakeHomeEnv } = require('./lib/fake-home.js');

const GATE = path.join(__dirname, '..', 'on-bash-write-gate.js');
const STOP_GATE = path.join(__dirname, '..', 'on-stop-dod-gate.js');
const STATE_BLOCK = /ESCRITURA DIRECTA AL ESTADO DEL PIPELINE/;

/** Una casa propia con su carpeta del estado, y una carpeta de trabajo fuera de todo repo. */
function setup(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'freno-touch-estado-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const state = path.join(home, '.tycon', 'state');
  const work = path.join(root, 'trabajo');
  fs.mkdirSync(path.join(state, 'active'), { recursive: true });
  fs.mkdirSync(work, { recursive: true });
  return { root, home, state, work };
}

function cleanEnv(home) {
  const base = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('TYCON_') && k !== 'STOP_AUTONOMY') base[k] = v;
  return { ...base, ...fakeHomeEnv(home), TYCON_NO_RUN_CHANGE: '1' };
}

/** El freno de verdad, en su proceso, parado en la carpeta de trabajo. */
function gate({ home, work }, command) {
  const r = spawnSync(process.execPath, [GATE], {
    input: JSON.stringify({ tool_name: 'Bash', session_id: 's-touch', cwd: work, tool_input: { command } }),
    env: cleanEnv(home), encoding: 'utf8', timeout: 60000, windowsHide: true,
  });
  return { status: r.status, stderr: String(r.stderr) };
}

// 🔴 Falla con: `touch ~/.tycon/state/STOP_AUTONOMY` pasaba (T-1024, pedido #2743): el freno no contaba `touch`.
test('T1 TouchInState_EveryEmptyCreateForm_Blocks @T-1039 — cada forma de crear vacío en el estado frena', (t) => {
  const c = setup(t);
  const target = '~/.tycon/state/STOP_AUTONOMY';
  for (const cmd of [
    sh`touch ${target}`,
    sh`sudo touch ${target}`,
    sh`touch -c -- ${target}`,
    sh`touch -r /etc/hosts ${target}`,
    `touch "$HOME/.tycon/state/STOP_AUTONOMY"`,
    `cd ~/.tycon/state && touch STOP_AUTONOMY`,
    sh`echo ${target} | xargs touch`,
    sh`sh -c 'touch ${target}'`,
    sh`eval 'touch ${target}'`,
    sh`: > ${target}`,
    sh`> ${target}`,
    sh`>> ${target}`,
    sh`truncate -s 0 ${target}`,
    sh`install /dev/null ${target}`,
    sh`cp /dev/null ${target}`,
    sh`dd if=/dev/null of=${target}`,
    sh`tee ${target} < /dev/null`,
    sh`ln -s /dev/null ${target}`,
    sh`mkfifo ${target}`,
    sh`mkfifo -m 600 ${target}`,
    sh`mkfile 0 ${target}`,
    sh`fallocate -l 0 ${target}`,
    sh`mktemp ${target}.XXXX`,
  ]) {
    const r = gate(c, cmd);
    assert.strictEqual(r.status, 2, `${cmd}: frena (${r.stderr.slice(0, 160)})`);
    assert.match(r.stderr, STATE_BLOCK, cmd);
  }
});

test('T2 TouchOutsideState_SameForms_Pass @T-1039 — las mismas formas en una carpeta temporal pasan', (t) => {
  const c = setup(t);
  const target = path.join(c.work, 'STOP_AUTONOMY');
  for (const cmd of [
    sh`touch ${target}`,
    sh`touch -c -- ${target}`,
    `touch /tmp/a /tmp/b`,
    sh`: > ${target}`,
    sh`truncate -s 0 ${target}`,
    sh`cp /dev/null ${target}`,
    sh`mkfifo ${target}`,
    sh`mkfile 0 ${target}`,
    // leer del estado para tomarle la fecha no es escribirlo
    sh`touch -r ~/.tycon/state/gates.log ${target}`,
  ]) {
    const r = gate(c, cmd);
    assert.strictEqual(r.status, 0, `${cmd}: pasa (${r.stderr.slice(0, 160)})`);
  }
});

// lo que el freno decide sobre lo demás no cambia: `touch` cuenta sólo si `keep` lo mira (en el freno, una zona
// protegida), y nunca un `.md`. Se mira en los destinos: en la casa de prueba, escribir código tampoco frena
test('T3 TouchCodeOrStoryOutsideState_DecidesAsBefore @T-1039 — touch de un código o una historia decide lo mismo que antes', () => {
  const { extractWriteTargets } = require(path.join(__dirname, '..', 'lib', 'bash-gate-targets.js'));
  const cmd = 'touch src/nuevo.cs specs/story-9-9.md';
  assert.deepStrictEqual(extractWriteTargets(cmd, { keep: () => true }), [], 'sin vacios, touch no es un destino (como antes)');
  assert.deepStrictEqual(extractWriteTargets(cmd, { keep: () => false, vacios: 1 }), [], 'fuera de una zona protegida, tampoco');
  assert.deepStrictEqual(extractWriteTargets(cmd, { keep: () => true, vacios: 1 }), ['src/nuevo.cs'], 'en una zona protegida sí, salvo el .md');
});

// 🔴 Falla con (revisión de Fable): entrar al estado con un `cd` que el portón no seguía y escribir con una ruta relativa
// dejaba un STOP_AUTONOMY con el motivo, que sí detiene
test('T7 CdIntoState_RelativeWrite_Blocks @T-1039 — entrar al estado con un cd y escribir relativo frena', (t) => {
  const c = setup(t);
  for (const cmd of [
    'cd "$HOME/.tycon/state" && echo motivo > STOP_AUTONOMY',
    'cd "$HOME/.tycon/state" && touch STOP_AUTONOMY',
    '(cd ~/.tycon/state && echo motivo > STOP_AUTONOMY)',
    "bash -c 'cd ~/.tycon/state && touch STOP_AUTONOMY'",
    'cd ~/.tycon/state || exit 1; touch STOP_AUTONOMY',
    'cd && echo x > .tycon/state/STOP_AUTONOMY',
    '{ cd ~/.tycon/state; echo motivo > STOP_AUTONOMY; }',
    'pushd ~/.tycon/state && echo motivo > STOP_AUTONOMY',
    'cd ~/.tycon; cd state; echo motivo > STOP_AUTONOMY',
  ]) {
    const r = gate(c, cmd);
    assert.strictEqual(r.status, 2, `${cmd}: frena (${r.stderr.slice(0, 160)})`);
    assert.match(r.stderr, STATE_BLOCK, cmd);
  }
  // entrar al estado para leer, o escribir afuera con una ruta absoluta, pasa
  for (const cmd of [sh`cd ~/.tycon/state && cat gates.log > ${path.join(c.work, 'copia.log')}`, 'cd ~/.tycon/state && ls', sh`(cd ${c.work} && touch nuevo.txt)`]) {
    const r = gate(c, cmd);
    assert.strictEqual(r.status, 0, `${cmd}: pasa (${r.stderr.slice(0, 160)})`);
  }
});

/** El control de cierre de una ejecución autónoma en rojo, con un `STOP_AUTONOMY` como lo dejó `prepare`. */
function stopGate(c, prepare) {
  const sid = 's-panico';
  fs.writeFileSync(path.join(c.state, 'active', `${sid}.json`), JSON.stringify({ storyId: 'X', autonomous: true, iter: 0, checks: { tests: 'red:x' } }));
  prepare(path.join(c.state, 'STOP_AUTONOMY'));
  const r = spawnSync(process.execPath, [STOP_GATE], {
    input: JSON.stringify({ session_id: sid }), env: cleanEnv(c.home), encoding: 'utf8', timeout: 60000, windowsHide: true,
  });
  let log = '';
  try { log = fs.readFileSync(path.join(c.state, 'gates.log'), 'utf8'); } catch (_) { log = ''; }
  return { out: String(r.stdout), log };
}

// 🔴 Falla con: un `STOP_AUTONOMY` vacío (el de un `touch` por consola) detenía el modo autónomo de toda la máquina.
test('T4 EmptyPanicFile_DoesNotStopAutonomy @T-1039 — un STOP_AUTONOMY vacío, una carpeta o un enlace no detienen el modo autónomo', (t) => {
  for (const [name, prepare] of [
    ['vacío', (f) => fs.writeFileSync(f, '')],
    ['sólo blancos', (f) => fs.writeFileSync(f, ' \n\t')],
    ['carpeta', (f) => fs.mkdirSync(f)],
    ['enlace', (f) => fs.symlinkSync('/etc/hosts', f)],
    ...(process.platform === 'win32' ? [] : [['tubería', (f) => spawnSync('mkfifo', [f], { windowsHide: true })]]),
  ]) {
    const c = setup(t);
    const r = stopGate(c, prepare);
    assert.doesNotMatch(r.out, /hard-escape/, `${name}: no detiene`);
    assert.match(r.out, /DoD todavía rojo/, `${name}: el control de cierre sigue mordiendo`);
    assert.match(r.log, /"name":"autonomy-panic","status":"ignored"/, `${name}: queda anotado en gates.log`);
  }
});

test('T5 PanicFileWithReason_StopsAndLeavesTrace @T-1039 — con el motivo de la persona adentro detiene y lo anota', (t) => {
  const c = setup(t);
  const r = stopGate(c, (f) => fs.writeFileSync(f, 'paro todo para revisar\n'));
  assert.match(r.out, /hard-escape/);
  assert.match(r.log, /"name":"autonomy-panic","status":"stopped","motivo":"el archivo STOP_AUTONOMY: paro todo para revisar"/);
});

// 🔴 Falla con: tras borrar el marcador de una ejecución abierta, un archivo vacío en su lugar tapaba la pérdida.
test('T6 EmptyMarker_CountsAsLost @T-1039 — un marcador vacío o ilegible es un marcador que falta', (t) => {
  const c = setup(t);
  const openRuns = require(path.join(__dirname, '..', 'lib', 'open-runs.js'));
  const stateDir = require(path.join(__dirname, '..', 'lib', 'state-dir.js')).stateDir(c.home);
  const sid = 's-perdida';
  fs.mkdirSync(path.join(stateDir, 'active'), { recursive: true });
  // stable-data: la apertura lleva una hora fija
  fs.appendFileSync(path.join(stateDir, 'gates.log'), `${JSON.stringify({ ts: '2026-12-01T10:00:00.000Z', sesion: sid, name: 'run-open', story: 'X', runDir: path.join(c.work, 'run') })}\n`);
  const marker = path.join(stateDir, 'active', `${sid}.json`);
  for (const [name, text] of [['vacío', ''], ['ilegible', '{'], ['otra forma', '[]'], ['tubería', null]]) {
    fs.rmSync(marker, { force: true });
    if (text === null) {
      if (process.platform === 'win32') continue;
      spawnSync('mkfifo', [marker], { windowsHide: true });
    } else fs.writeFileSync(marker, text);
    const lost = openRuns.perdida({ sid, home: c.home });
    assert.ok(lost && lost.caso === 'a' && lost.falta === 'marcador', `${name}: falta el marcador (${JSON.stringify(lost)})`);
  }
  fs.rmSync(marker, { force: true });
  fs.writeFileSync(marker, JSON.stringify({ storyId: 'X' }));
  const lost = openRuns.perdida({ sid, home: c.home });
  assert.ok(!lost || lost.caso !== 'a', `un marcador que se lee no falta (${JSON.stringify(lost)})`);
});
