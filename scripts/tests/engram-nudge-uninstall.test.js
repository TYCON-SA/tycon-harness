'use strict';
/**
 * engram-nudge-uninstall.test.js — desinstalar el arnés quita la pausa del recordatorio de engram que puso el arnés
 * (T-1056). El paso que conecta engram a Claude Code deja `ENGRAM_NUDGE_COOLDOWN_SECS=3600` en `env` de settings.json
 * (T-1033) y anota en la carpeta del estado que la escribió él; `harness.js uninstall` la quita sólo con esa marca y si
 * sigue con el valor del arnés. Un valor que la persona puso antes, o que cambió después, queda.
 *
 * stable-data: la casa, en una carpeta temporal; `run` y `which` armados (no corre ningún engram ni claude de la máquina).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SETUP = path.join(__dirname, '..', 'setup');
const EC = () => require(path.join(SETUP, 'ensure-engram-claude.js'));
const U = () => require(path.join(SETUP, 'harness', 'uninstall.js'));
const stateDirOf = (home) => require(path.join(SETUP, 'harness', 'tycon-home.js')).stateDir(home);

function tempHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'engram-nudge-uninstall-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}

function writeSettings(home, obj) {
  const file = path.join(home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(obj, null, 2)}\n`);
  return file;
}
const readSettings = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/** engram ya conectado y jq a mano: `ensure` sólo deja la pausa del recordatorio. */
function runEnsure(home) {
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { engram: { command: 'engram' } } }));
  const which = (n) => ({ engram: '/bin/engram', jq: '/bin/jq' })[n] || null;
  const run = () => ({ status: 1, stdout: '', stderr: '' });
  return EC().ensure({ home, env: { PATH: '/usr/bin' }, platform: 'darwin', run, which, stateDir: stateDirOf(home), claudeInUse: () => true, log: () => {}, warn: () => {} });
}

/** Un estado instalado mínimo, sin piezas registradas: lo que quita `uninstall` sale de la marca. */
function installedState(home) {
  const dir = stateDirOf(home);
  fs.mkdirSync(dir, { recursive: true });
  const state = { schema: 1, tree: path.join(home, 'no-clon'), managed: [], sources: [] };
  fs.writeFileSync(path.join(dir, 'harness-state.json'), JSON.stringify(state));
  return state;
}

const ctxOf = (home) => ({ home, env: { TYCON_REPOS_ROOT: path.join(home, 'repos') }, platform: 'darwin' });

test('EngramNudge_Desinstalar_LaPausaQuePusoElArnes_SeQuitaYElRestoQueda', (t) => {
  const home = tempHome(t);
  const file = writeSettings(home, { env: { OTRA: '1' } });
  runEnsure(home);
  assert.strictEqual(readSettings(file).env.ENGRAM_NUDGE_COOLDOWN_SECS, '3600', 'el arnés dejó la pausa');
  const state = installedState(home);
  const plan = U().plan(ctxOf(home), state);
  assert.ok(U().describePlan(plan).some((l) => /ENGRAM_NUDGE_COOLDOWN_SECS/.test(l)), U().describePlan(plan).join('\n'));
  const res = U().run(ctxOf(home), state);
  assert.ok(res.ok, res.lines.join('\n'));
  assert.deepStrictEqual(readSettings(file).env, { OTRA: '1' });
});

test('EngramNudge_Desinstalar_ValorDeLaPersonaAntesDelArnes_Queda', (t) => {
  const home = tempHome(t);
  const file = writeSettings(home, { env: { ENGRAM_NUDGE_COOLDOWN_SECS: '3600' } });
  runEnsure(home);
  const state = installedState(home);
  const res = U().run(ctxOf(home), state);
  assert.ok(res.ok, res.lines.join('\n'));
  assert.strictEqual(readSettings(file).env.ENGRAM_NUDGE_COOLDOWN_SECS, '3600', 'era de la persona: no se toca');
});

test('EngramNudge_Desinstalar_LaPersonaLaCambioDespues_QuedaYLoDice', (t) => {
  const home = tempHome(t);
  const file = writeSettings(home, { env: {} });
  runEnsure(home);
  const s = readSettings(file);
  s.env.ENGRAM_NUDGE_COOLDOWN_SECS = '7200';
  fs.writeFileSync(file, JSON.stringify(s));
  const state = installedState(home);
  const res = U().run(ctxOf(home), state);
  assert.ok(res.ok, res.lines.join('\n'));
  assert.strictEqual(readSettings(file).env.ENGRAM_NUDGE_COOLDOWN_SECS, '7200');
  assert.ok(res.lines.some((l) => /ENGRAM_NUDGE_COOLDOWN_SECS/.test(l) && /tuyo/.test(l)), res.lines.join('\n'));
});

test('EngramNudge_Desinstalar_MarcaConOtraClave_NoBorraNada', (t) => {
  const home = tempHome(t);
  const file = writeSettings(home, { env: { OTRA: 'x' } });
  const state = installedState(home);
  fs.writeFileSync(path.join(stateDirOf(home), 'engram-nudge-spacing.json'), JSON.stringify({ file, key: 'OTRA', value: 'x' }));
  const res = U().run(ctxOf(home), state);
  assert.ok(res.ok, res.lines.join('\n'));
  assert.deepStrictEqual(readSettings(file).env, { OTRA: 'x' });
});
