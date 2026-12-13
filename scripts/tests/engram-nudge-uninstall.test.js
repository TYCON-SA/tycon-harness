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
function runEnsure(home, more = {}) {
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { engram: { command: 'engram' } } }));
  const which = (n) => ({ engram: '/bin/engram', jq: '/bin/jq' })[n] || null;
  const run = () => ({ status: 1, stdout: '', stderr: '' });
  return EC().ensure({ home, env: { PATH: '/usr/bin', ...more }, platform: 'darwin', run, which, stateDir: stateDirOf(home), claudeInUse: () => true, log: () => {}, warn: () => {} });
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

test('EngramNudge_LaMarca_TieneElMismoNombreEnLosDosLados', () => {
  assert.strictEqual(EC().NUDGE_MARK, U().NUDGE_MARK);
});

test('EngramNudge_Desinstalar_EscritaEnDosCarpetasDeClaude_SeQuitaDeLasDos', (t) => {
  const home = tempHome(t);
  const file = writeSettings(home, { env: {} });
  runEnsure(home);
  const otra = path.join(home, 'otra-claude', 'settings.json');
  fs.mkdirSync(path.dirname(otra), { recursive: true });
  fs.writeFileSync(otra, '{"env":{}}');
  runEnsure(home, { CLAUDE_CONFIG_DIR: path.dirname(otra) });
  assert.strictEqual(readSettings(otra).env.ENGRAM_NUDGE_COOLDOWN_SECS, '3600');
  const state = installedState(home);
  const res = U().run(ctxOf(home), state);
  assert.ok(res.ok, res.lines.join('\n'));
  assert.deepStrictEqual(readSettings(file).env || {}, {});
  assert.deepStrictEqual(readSettings(otra).env || {}, {});
});

test('EngramNudge_Desinstalar_MarcaConOtraRutaAlMismoArchivo_NoVuelveLoQuitado', (t) => {
  const home = tempHome(t);
  const file = writeSettings(home, { env: { OTRA: '1', ENGRAM_NUDGE_COOLDOWN_SECS: '3600' } });
  // la misma carpeta escrita con otras mayúsculas: en un disco que no las distingue es el mismo archivo
  const shout = path.join(home, '.CLAUDE', 'settings.json');
  if (!fs.existsSync(shout)) { t.skip('este disco distingue mayúsculas'); return; }
  const state = installedState(home);
  state.managed = [{ kind: 'setting', where: file, id: 'env.OTRA', value: '1' }];
  fs.writeFileSync(path.join(stateDirOf(home), 'harness-state.json'), JSON.stringify(state));
  fs.writeFileSync(path.join(stateDirOf(home), U().NUDGE_MARK), JSON.stringify({ key: 'ENGRAM_NUDGE_COOLDOWN_SECS', value: '3600', files: [shout] }));
  const res = U().run(ctxOf(home), state);
  assert.ok(res.ok, res.lines.join('\n'));
  assert.deepStrictEqual(readSettings(file).env || {}, {}, 'se van las dos claves, ninguna escritura pisa a la otra');
});

test('EngramNudge_DesenchufarClaude_LaPausaSeVaConClaude', (t) => {
  const home = tempHome(t);
  const file = writeSettings(home, { env: {} });
  runEnsure(home);
  const TC = require(path.join(SETUP, 'harness', 'tool-change.js'));
  const state = installedState(home);
  const p = TC.removal(ctxOf(home), state, 'claude', {});
  assert.ok(p.pieces.some((x) => x.kind === 'setting' && x.id === 'env.ENGRAM_NUDGE_COOLDOWN_SECS' && x.where === path.resolve(file)), JSON.stringify(p.pieces));
  assert.ok(!TC.removal(ctxOf(home), state, 'codex', {}).pieces.some((x) => x.id === 'env.ENGRAM_NUDGE_COOLDOWN_SECS'));
});

test('EngramNudge_DesenchufarClaude_QuitaLaClaveYLaMarca', (t) => {
  const home = tempHome(t);
  // una versión bajada vive en la casa propia: la carpeta del estado es ~/.tycon/state
  fs.mkdirSync(path.join(home, '.tycon', 'state'), { recursive: true });
  const file = writeSettings(home, { env: {} });
  runEnsure(home);
  const mark = path.join(stateDirOf(home), U().NUDGE_MARK);
  assert.ok(fs.existsSync(mark), 'el arnés dejó la marca');
  const tree = path.join(home, 'arbol');
  fs.mkdirSync(tree, { recursive: true });
  const state = { schema: 1, tree, managed: [], sources: [{ name: 'harness', kind: 'release', dir: tree }], tools: ['claude', 'codex'], version: { number: '1' } };
  fs.writeFileSync(path.join(stateDirOf(home), 'harness-state.json'), JSON.stringify(state));
  const H = { takeSnapshot: () => null, finishSnapshot: () => {}, busy: () => ({ code: 3, lines: ['ocupado'] }), linkPath: (h) => path.join(h, '.claude', 'tycon-harness') };
  const TC = require(path.join(SETUP, 'harness', 'tool-change.js'));
  const res = TC.remove(Object.assign(ctxOf(home), { opts: { tool: 'claude', yes: true } }), state, H);
  assert.strictEqual(res.code, 0, res.lines.join('\n'));
  assert.deepStrictEqual(readSettings(file).env || {}, {});
  assert.ok(!fs.existsSync(mark), 'la marca ya no nombra nada del arnés');
});
