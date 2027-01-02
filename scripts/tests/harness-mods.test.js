#!/usr/bin/env node
'use strict';
// harness-mods.test.js — los mods de Claude Code del arnés: el cartel de la corrida, el comando /mods y
// la carpeta que el instalador suma a CLAUDE_CODE_PLUGIN_DIRS.
//
// La lógica del plugin vive en módulos puros (`mods/harness-mods/hooks/*.mjs`) para probarla con node sin el motor;
// lo que sólo el motor puede probar (dibujar, el comando de verdad) lo prueba harness-mods-plugin.test.sh.
//
// Correr: node --test --test-reporter=tap scripts/tests/harness-mods.test.js < /dev/null
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const RAIZ = path.resolve(__dirname, '..', '..');
const PLUGIN = path.join(RAIZ, 'mods', 'harness-mods');
const mod = (name) => import(pathToFileURL(path.join(PLUGIN, 'hooks', name)).href);

const T0 = Date.parse('2026-10-15T03:00:00Z');
const at = (min) => new Date(T0 + min * 60000).toISOString();
const NOW = T0 + 40 * 60000;

// Una corrida en el paso 4: 0..3 terminados, 0b y 0c por bandera, el 4 corriendo hace 12 minutos.
function markerEnPaso4(extra = {}) {
  return JSON.stringify({
    storyId: '9.9',
    startedAt: at(0),
    stepsCompleted: [0, 1, 2, 3],
    stepsPending: [4, 5, 6, 7, 8],
    clockiStarted: true,
    adoMarkedActive: true,
    autonomous: true,
    stepTimings: {
      0: { startedAt: at(0), completedAt: at(1) },
      1: { startedAt: at(2), completedAt: at(10) },
      2: { startedAt: at(10), completedAt: at(20) },
      3: { startedAt: at(20), completedAt: at(28) },
      4: { startedAt: at(28) },
    },
    ...extra,
  });
}

function labHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-mods-'));
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  return home;
}
const settingsOf = (home) => JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'));
const writeSettings = (home, obj) => fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify(obj, null, 2));

// ── El cartel ────────────────────────────────────────────────────────────────────────────────────────────────────

test('T1 Board_LineFromMarker_NoMoney — el renglón trae story, el nombre del paso, n de 11, minutos y contexto, sin dinero', async () => {
  const { readRun, boardLine } = await mod('run.mjs');
  const run = readRun(markerEnPaso4(), NOW);
  assert.ok(run, 'la ejecución se lee');
  const line = boardLine(run, 37);
  assert.match(line, /Story 9\.9/);
  assert.match(line, / · Implementar · /, 'el paso por su nombre llano; el 4 viejo arrancado es «Implementar»');
  assert.match(line, / · Implementar · paso 5 de 11 · /, 'el paso en curso, con su número de la tabla: el marker viejo con 4 hechos (Arranque, Validar, Armar y Aprobar el plan) está en el 5');
  assert.match(line, /12 min en este paso/);
  assert.match(line, /40 min en total/);
  assert.match(line, /contexto usado 37 %/);
  assert.doesNotMatch(line, /USD|\$|gasto/i, 'nada de dinero');
  assert.doesNotMatch(line, /te espera/);
});

test('T2 Board_WaitingForHuman_Yellow — waitingForHuman, o Aprobar el plan / la decisión de Hallazgos sin modo autónomo, espera al dev', async () => {
  const { readRun, boardLine } = await mod('run.mjs');
  const porBandera = readRun(markerEnPaso4({ waitingForHuman: true }), NOW);
  assert.strictEqual(porBandera.waiting, true);
  assert.match(boardLine(porBandera, 10), /te espera/);

  const timings = { 7: { startedAt: at(30) } };
  const en7 = (autonomous) => JSON.stringify({ storyId: '9.9', startedAt: at(0), stepsCompleted: [0, 1, 2, 3, 4, 5, 6], autonomous, stepTimings: timings });
  assert.strictEqual(readRun(en7(false), NOW).waiting, true, 'paso 7 sin modo autónomo');
  assert.strictEqual(readRun(en7(true), NOW).waiting, false, 'paso 7 en modo autónomo no espera');
});

test('T3 Board_ToastOncePerStep — un aviso por story:paso que espera', async () => {
  const { readRun, warnKey } = await mod('run.mjs');
  const warned = [];
  const r1 = readRun(markerEnPaso4({ waitingForHuman: true }), NOW);
  const k1 = warnKey(r1, warned);
  assert.strictEqual(k1, '9.9:implement');
  warned.push(k1);
  assert.strictEqual(warnKey(r1, warned), null, 'el segundo refresco del mismo paso no avisa');
  assert.strictEqual(warnKey(readRun(markerEnPaso4({ waitingForHuman: true }), NOW + 60000), warned), null, 'ni el tercero');
  const otro = readRun(JSON.stringify({ ...JSON.parse(markerEnPaso4({ waitingForHuman: true })), stepsCompleted: [0, 1, 2, 3, 4], stepTimings: { ...JSON.parse(markerEnPaso4()).stepTimings, 4: { startedAt: at(28), completedAt: at(35) }, 5: { startedAt: at(35) } } }), NOW);
  assert.strictEqual(warnKey(otro, warned), '9.9:reviewers', 'otro paso que espera, otro aviso');
  assert.strictEqual(warnKey(readRun(markerEnPaso4(), NOW), []), null, 'sin espera, sin aviso');
});

test('T4 Board_PipelineTable_NoCostColumn — /pipeline: Paso | Estado | Tiempo, sin gasto', async () => {
  const { readRun, pipelineTable } = await mod('run.mjs');
  const t = pipelineTable(readRun(markerEnPaso4(), NOW));
  assert.match(t, /\| Paso \| Estado \| Tiempo \|/);
  assert.doesNotMatch(t, /gasto|USD|\$/i);
  const fila = (name) => t.split('\n').find((l) => new RegExp(`^\\| \\d+\\. ${name} \\|`).test(l));
  assert.match(fila('Validar la historia'), /^\| 2\. Validar la historia \| hecho \| 8 min \|/);
  assert.match(fila('Arranque'), /\| hecho \|/, 'el Arranque viejo, con sus partes por bandera');
  assert.match(fila('Implementar'), /\| corriendo \| 12 min \|/);
  assert.match(fila('Correr las pruebas'), /\| pendiente \| — \|/);
  assert.match(fila('Revisores'), /\| pendiente \| — \|/);
  assert.match(t.split('\n')[0], /Story 9\.9/);
});

test('T5 Board_NoMarkerOrBroken_Nothing — sin ejecución no dibuja y /pipeline lo dice; un archivo roto es un error', async () => {
  const { readRun, readRunError, NO_RUN_TEXT, BROKEN_RUN_TEXT } = await mod('run.mjs');
  for (const txt of [null, undefined, '', '{roto', '[]', '"texto"', '{}']) {
    assert.strictEqual(readRun(txt, NOW), null, `no es ejecución: ${JSON.stringify(txt)}`);
  }
  for (const txt of [null, undefined, '', '{}']) assert.strictEqual(readRunError(txt), null, `sin ejecución, sin error: ${JSON.stringify(txt)}`);
  for (const txt of ['{roto', '[]', '"texto"']) assert.strictEqual(readRunError(txt), BROKEN_RUN_TEXT, `ilegible, error: ${JSON.stringify(txt)}`);
  assert.match(NO_RUN_TEXT, /no hay una ejecución del pipeline en esta sesión/i);
});

test('T6 Board_UnknownStepsAndNoTimings — pasos que no conoce: error; sin horas: se arma igual', async () => {
  const { readRun, readRunError, boardLine, pipelineTable } = await mod('run.mjs');
  const raro = JSON.stringify({ storyId: '9.9', stepsCompleted: [0, 1, 9, 'zz'], stepsPending: [2, 3] });
  assert.strictEqual(readRun(raro, NOW), null, 'un paso que ninguna tabla conoce: no se adivina');
  assert.match(readRunError(raro), /dañado/);
  const run = readRun(JSON.stringify({ storyId: '9.9', stepsCompleted: [0, 1, 9], stepsPending: [2, 3] }), NOW);
  assert.ok(run);
  const line = boardLine(run, undefined);
  assert.match(line, / · Armar el plan · /, 'el primero pendiente: 0b y 0c sin bandera cuentan hechos porque el 1 está cerrado');
  assert.match(line, /— min en este paso/);
  assert.match(line, /contexto usado — %/);
  assert.doesNotThrow(() => pipelineTable(run));
});

// ── casos de borde del cartel ─────────────────────────────────────────────────────

test('T20 Board_SubstepWithoutFlag_ClosedByCompleteStep — un sub-paso sin bandera no clava el cartel (clase 1)', async () => {
  const { readRun, warnKey } = await mod('run.mjs');
  // complete-step anota sólo completedAt y stepsCompleted (sin startedAt); 0b sin Clockify, 0c sin pedido de Azure
  const m = JSON.stringify({ storyId: '7.18', startedAt: at(0), stepsCompleted: [0, 1, 2],
    stepTimings: { 0: { startedAt: at(0), completedAt: at(1) }, 1: { completedAt: at(5) }, 2: { completedAt: at(9) } } });
  const run = readRun(m, NOW);
  assert.strictEqual(run.current.id, 'approve-plan', 'está en Aprobar el plan, no en una parte del Arranque');
  assert.strictEqual(run.waiting, true, 'Aprobar el plan sin modo autónomo espera al dev');
  assert.strictEqual(warnKey(run, []), '7.18:approve-plan');
  const fin = readRun(JSON.stringify({ storyId: '8.22', stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7, 8] }), NOW);
  assert.strictEqual(fin.done, 11);
  assert.strictEqual(fin.current, null, 'con los nueve viejos cerrados no queda un paso clavado');
});

test('T21 Board_StepZeroNeverClosed_NotPinned — el 0 que nunca se cerró no clava el cartel (clase 7)', async () => {
  const { readRun } = await mod('run.mjs');
  const m = JSON.stringify({ storyId: '8.26', stepsCompleted: [1, 2, 3, 4, 5, 6], clockiStarted: true, adoMarkedActive: true,
    deepReviewDone: true, stepTimings: { 0: { startedAt: at(0) }, 2: { startedAt: at(5), completedAt: at(9) }, 6: { completedAt: at(30) } } });
  const run = readRun(m, NOW);
  assert.strictEqual(run.current.id, 'findings', 'el 7 viejo es la decisión de Hallazgos');
  assert.strictEqual(run.waiting, true);
  // y una vuelta atrás de verdad (el 5 arrancó otra vez después de cerrar el 6) sigue siendo el paso actual
  const back = readRun(JSON.stringify({ storyId: '9.9', stepsCompleted: [0, 1, 2, 3, 4, 6], clockiStarted: true, adoMarkedActive: true,
    stepTimings: { 5: { startedAt: at(35) }, 6: { startedAt: at(20), completedAt: at(30) } } }), NOW);
  assert.strictEqual(back.current.id, 'reviewers');
});

test('T22 Board_StickyWaiting_SurvivesFlagDeletion — «te espera» sigue aunque el pipeline borre la bandera (clase 6)', async () => {
  const { readRun, stickyWaiting } = await mod('run.mjs');
  const conBandera = readRun(markerEnPaso4({ waitingForHuman: true }), NOW);
  const a = stickyWaiting(conBandera, null);
  assert.strictEqual(a.run.waiting, true);
  assert.strictEqual(a.remember, '9.9:implement');
  const sinBandera = readRun(markerEnPaso4(), NOW + 60000);   // el Stop-hook la borró al cerrar el turno
  const b = stickyWaiting(sinBandera, a.remember);
  assert.strictEqual(b.run.waiting, true, 'sigue esperando en el mismo paso');
  const otroPaso = readRun(JSON.stringify({ ...JSON.parse(markerEnPaso4()), stepsCompleted: [0, 1, 2, 3, 4], stepTimings: { ...JSON.parse(markerEnPaso4()).stepTimings, 4: { startedAt: at(28), completedAt: at(35) }, 5: { startedAt: at(35) } } }), NOW);
  const c = stickyWaiting(otroPaso, b.remember);
  assert.strictEqual(c.run.waiting, false, 'cambió de paso: ya no');
  assert.strictEqual(c.remember, null);
});

test('T23 Board_WarnedAtOnce_AndStateDirs — el aviso se anota de una vez; el estado se busca bajo HOME y USERPROFILE (clases 4 y 2)', async () => {
  const { addWarned, stateDirs } = await mod('run.mjs');
  const r1 = addWarned([], '9.9:4');
  assert.deepStrictEqual(r1, { list: ['9.9:4'], added: true });
  assert.deepStrictEqual(addWarned(r1.list, '9.9:4'), { list: ['9.9:4'], added: false });
  const dirs = stateDirs({ HOME: 'H:', USERPROFILE: 'C:/Users/dev', TYCON_HOME: '/t' });
  assert.deepStrictEqual(dirs, ['/t/state', 'H:/.tycon/state', 'H:/.claude/.tycon-pipeline', 'C:/Users/dev/.tycon/state', 'C:/Users/dev/.claude/.tycon-pipeline']);
  assert.deepStrictEqual(stateDirs({ HOME: '/u', USERPROFILE: '/u' }), ['/u/.tycon/state', '/u/.claude/.tycon-pipeline'], 'sin repetir');
});

test('T24 Installer_PluginDirs_ShellAndCosmetic — suma las carpetas de la terminal; no reescribe por forma (clases 3 y 12)', () => {
  const PD = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'plugin-dirs.js'));
  const SH = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'shared.js'));
  const home = labHome();
  const dir = PD.ourDir(home);
  // el separador y la plataforma de esta máquina: con «:» la carpeta temporal de Windows («D:\\…») se partiría
  const sep = PD.separator();
  writeSettings(home, { env: {} });
  SH.applyShared({ home, env: { HOME: home, TYCON_NO_COMMANDS_SYNC: '1', CLAUDE_CODE_PLUGIN_DIRS: '/opt/mis-mods' }, tree: RAIZ, backup: false, platform: process.platform });
  assert.strictEqual(settingsOf(home).env.CLAUDE_CODE_PLUGIN_DIRS, `/opt/mis-mods${sep}${dir}`, 'la de la terminal queda');
  const raro = ` /opt/a ${sep}${sep} ${dir} `;
  const r = PD.addDir(raro, dir, { sep, home });
  assert.strictEqual(r.changed, false);
  assert.strictEqual(r.value, raro, 'el valor del dev queda tal cual');
});

// ── /mods ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('T7 Mods_ListShowsStateAndUsage — /mods lista cada mod con su estado y el uso', async () => {
  const { runModsCommand, CATALOG } = await mod('mods.mjs');
  assert.ok(CATALOG.some((m) => m.id === 'pipeline-board'));
  const visible = runModsCommand('', { off: [], hidden: [] });
  assert.strictEqual(visible.changed, false);
  assert.match(visible.text, /pipeline-board/);
  assert.match(visible.text, /visible/);
  for (const v of ['hide', 'show', 'off', 'on']) assert.match(visible.text, new RegExp(`/mods ${v}`));
  assert.match(runModsCommand('', { off: [], hidden: ['pipeline-board'] }).text, /oculto en esta sesión/);
  assert.match(runModsCommand('', { off: ['pipeline-board'], hidden: [] }).text, /apagado/);
});

test('T8 Mods_HideShow_SessionOnly — hide/show cambian sólo lo de la sesión', async () => {
  const { runModsCommand, isShown } = await mod('mods.mjs');
  const h = runModsCommand('hide pipeline-board', { off: [], hidden: [] });
  assert.strictEqual(h.changed, true);
  assert.deepStrictEqual(h.hidden, ['pipeline-board']);
  assert.deepStrictEqual(h.off, []);
  assert.strictEqual(isShown('pipeline-board', h), false);
  const s = runModsCommand('show pipeline-board', h);
  assert.deepStrictEqual(s.hidden, []);
  assert.strictEqual(isShown('pipeline-board', s), true);
});

test('T9 Mods_OffOn_Persists — off/on cambian lo que se guarda y si el mod trabaja', async () => {
  const { runModsCommand, isActive, isShown } = await mod('mods.mjs');
  const off = runModsCommand('off pipeline-board', { off: [], hidden: [] });
  assert.strictEqual(off.changed, true);
  assert.deepStrictEqual(off.off, ['pipeline-board']);
  assert.strictEqual(isActive('pipeline-board', off), false);
  assert.strictEqual(isShown('pipeline-board', off), false);
  const on = runModsCommand('on pipeline-board', { off: off.off, hidden: ['pipeline-board'] });
  assert.deepStrictEqual(on.off, []);
  assert.deepStrictEqual(on.hidden, [], 'prenderlo también lo muestra en esta sesión');
  assert.strictEqual(isActive('pipeline-board', on), true);
});

test('T10 Mods_NewModArrivesOn — un mod nuevo llega prendido aunque haya otros apagados', async () => {
  const { isActive, CATALOG } = await mod('mods.mjs');
  const state = { off: ['un-mod-que-ya-no-esta'], hidden: [] };
  for (const m of CATALOG) assert.strictEqual(isActive(m.id, state), true, m.id);
});

test('T11 Mods_BadInput_NoChange — lo que no entiende no cambia nada', async () => {
  const { runModsCommand } = await mod('mods.mjs');
  const st = { off: ['pipeline-board'], hidden: [] };
  for (const args of ['foo', 'hide', 'hide nada', 'off', 'apagar pipeline-board', 'on nada extra']) {
    const r = runModsCommand(args, st);
    assert.strictEqual(r.changed, false, args);
    assert.deepStrictEqual(r.off, st.off, args);
    assert.deepStrictEqual(r.hidden, st.hidden, args);
    assert.match(r.text, /No entendí/, args);
    assert.match(r.text, /pipeline-board/, args);
    assert.match(r.text, /\/mods hide/, args);
  }
});

// ── El instalador ─────────────────────────────────────────────────────────────────────────────────────────────────

test('T12 Installer_PluginDirs_AddIdempotent — sin la variable, la crea; dos ejecuciones, una sola vez', () => {
  const PD = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'plugin-dirs.js'));
  const SH = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'shared.js'));
  const home = labHome();
  writeSettings(home, { model: 'x', env: { OTRA: '1' } });
  const env = { HOME: home, TYCON_NO_COMMANDS_SYNC: '1' };
  const r1 = SH.applyShared({ home, env, tree: RAIZ, backup: false, platform: process.platform });
  assert.ok(r1.ok, r1.reason);
  const dir = PD.ourDir(home);
  assert.strictEqual(settingsOf(home).env.CLAUDE_CODE_PLUGIN_DIRS, dir);
  assert.ok(r1.pieces.some((p) => p.id === PD.PLUGIN_DIRS_ID && p.value === dir), 'la pieza queda registrada');
  assert.ok(SH.isShared({ kind: 'setting', id: PD.PLUGIN_DIRS_ID }), 'isShared la reconoce');
  SH.applyShared({ home, env, tree: RAIZ, backup: false, platform: process.platform });
  const s = settingsOf(home);
  assert.strictEqual(s.env.CLAUDE_CODE_PLUGIN_DIRS, dir, 'sin duplicar');
  assert.strictEqual(s.model, 'x');
  assert.strictEqual(s.env.OTRA, '1');

  // el camino suelto (apply-hooks.js sin harness.js) usa la misma unión
  const v = PD.addDir(undefined, dir, { sep: PD.separator(), home });
  assert.strictEqual(v.value, dir);
  assert.strictEqual(PD.addDir(dir, dir, { sep: PD.separator(), home }).changed, false);
});

test('T19 Installer_NoModsSwitch_LeavesVariable — con TYCON_NO_MODS=1 el arnés no suma su carpeta ni la anota', () => {
  const SH = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'shared.js'));
  const home = labHome();
  writeSettings(home, { env: { CLAUDE_CODE_PLUGIN_DIRS: '/opt/otros-mods' } });
  const r = SH.applyShared({ home, env: { HOME: home, TYCON_NO_MODS: '1', TYCON_NO_COMMANDS_SYNC: '1' }, tree: RAIZ, backup: false, platform: 'darwin' });
  assert.ok(r.ok, r.reason);
  assert.strictEqual(settingsOf(home).env.CLAUDE_CODE_PLUGIN_DIRS, '/opt/otros-mods');
  assert.ok(!r.pieces.some((p) => p.id === 'env.CLAUDE_CODE_PLUGIN_DIRS'), 'no se anota');
});

test('T13 Installer_PluginDirs_JoinAndDropOldMod — suma a lo del dev; saca sólo el mod viejo que ya no existe', () => {
  const PD = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'plugin-dirs.js'));
  const home = labHome();
  const dir = PD.ourDir(home);
  const viejo = '~/.claude/tycon-mods/tablero-corrida';
  const suyo = '/opt/otros-mods';
  // el separador de esta máquina: con «:» la carpeta temporal de Windows («D:\\…») se partiría
  const sep = PD.separator();

  assert.strictEqual(PD.addDir(suyo, dir, { sep, home }).value, `${suyo}${sep}${dir}`, 'el del dev primero');
  assert.strictEqual(PD.addDir(`${suyo};C:\\x`, dir, { sep: ';', home }).value, `${suyo};C:\\x;${dir}`, 'Windows con ;');

  const sin = PD.addDir(`${viejo}${sep}${suyo}`, dir, { sep, home });
  assert.strictEqual(sin.value, `${suyo}${sep}${dir}`, 'el mod viejo que no existe sale');
  assert.deepStrictEqual(sin.dropped, [viejo]);

  fs.mkdirSync(path.join(home, '.claude', 'tycon-mods', 'tablero-corrida'), { recursive: true });
  assert.strictEqual(PD.addDir(`${viejo}${sep}${suyo}`, dir, { sep, home }).value, `${viejo}${sep}${suyo}${sep}${dir}`, 'si existe, se respeta');

  assert.strictEqual(PD.hasDir(`${suyo}${sep}${dir}`, dir, { sep, home }), true);
  assert.strictEqual(PD.hasDir(suyo, dir, { sep, home }), false);
});

test('T14 Uninstall_PluginDirs_RemovesOnlyOurs — la desinstalación saca sólo la carpeta del arnés', () => {
  const PD = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'plugin-dirs.js'));
  const RM = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'remove.js'));
  const M = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'managed.js'));
  const home = labHome();
  const dir = PD.ourDir(home);
  const file = path.join(home, '.claude', 'settings.json');
  // el separador de esta máquina: con «:» la carpeta temporal de Windows («D:\\…») se partiría
  const sep = PD.separator();
  const piece = { kind: 'setting', where: file, id: PD.PLUGIN_DIRS_ID, value: dir };

  writeSettings(home, { env: { CLAUDE_CODE_PLUGIN_DIRS: `/opt/otros-mods${sep}${dir}`, OTRA: '1' } });
  assert.strictEqual(M.present(piece, { home, env: { HOME: home } }), true, 'en su lugar aunque convive con otra carpeta');
  RM.removePieces([piece], { home, env: { HOME: home }, platform: process.platform });
  let s = settingsOf(home);
  assert.strictEqual(s.env.CLAUDE_CODE_PLUGIN_DIRS, '/opt/otros-mods');
  assert.strictEqual(s.env.OTRA, '1');

  writeSettings(home, { env: { CLAUDE_CODE_PLUGIN_DIRS: dir } });
  RM.removePieces([piece], { home, env: { HOME: home }, platform: process.platform });
  s = settingsOf(home);
  assert.ok(!s.env || !('CLAUDE_CODE_PLUGIN_DIRS' in s.env), 'sin nada más, la clave se borra');

  writeSettings(home, { env: { CLAUDE_CODE_PLUGIN_DIRS: '/opt/otros-mods' } });
  assert.strictEqual(M.present(piece, { home, env: { HOME: home } }), false, 'sin la carpeta, no está');
});

// El instalador de consola pasa `--platform posix` también en Git Bash de Windows (la forma de los comandos), pero la
// lista la separa Claude Code según la máquina: con «:» una ruta «C:\\…» se parte y la carpeta se suma en cada pasada.
test('T44 Installer_PluginDirs_PosixApplierOnWindows_OneEntry — el aplicador de consola en Windows separa con «;» y no duplica', () => {
  const PD = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'plugin-dirs.js'));
  const AH = require(path.join(RAIZ, 'scripts', 'setup', 'apply-hooks.js'));
  assert.strictEqual(PD.separator(AH.pluginDirsPlatform('posix', 'win32')), ';', 'en Windows la lista va con «;» aunque el aplicador sea el de consola');
  assert.strictEqual(PD.separator(AH.pluginDirsPlatform('windows', 'win32')), ';');
  assert.strictEqual(PD.separator(AH.pluginDirsPlatform('posix', 'darwin')), ':', 'en Mac y Linux, «:»');
  assert.strictEqual(PD.separator(AH.pluginDirsPlatform('windows', 'darwin')), ';', 'el aplicador de Windows probado en una Mac sigue con «;»');
  const home = 'C:\\Users\\dev';
  const dir = 'C:\\Users\\dev\\.claude\\tycon-harness\\mods\\harness-mods';
  const sep = PD.separator(AH.pluginDirsPlatform('posix', 'win32'));
  const exists = () => true;
  const r1 = PD.addDir(undefined, dir, { sep, home, exists });
  assert.strictEqual(r1.value, dir);
  const r2 = PD.addDir(r1.value, dir, { sep, home, exists });
  assert.strictEqual(r2.changed, false, `la segunda pasada no la suma otra vez: ${r2.value}`);
  assert.strictEqual(PD.hasDir(`D:\\otros${sep}${dir}`, dir, { sep, home }), true, 'la reconoce al lado de otra carpeta con letra de unidad');
  // el cableado: las dos llamadas del aplicador (sumar y anotar la pieza) separan con la plataforma de la máquina
  const fuente = fs.readFileSync(path.join(RAIZ, 'scripts', 'setup', 'apply-hooks.js'), 'utf8');
  assert.strictEqual((fuente.match(/PD\.separator\(pluginDirsPlatform\(platform\)\)/g) || []).length, 2, 'addDir y hasDir del aplicador usan pluginDirsPlatform');
  assert.doesNotMatch(fuente, /PD\.separator\(platform\)/, 'ninguna llamada del aplicador separa con la plataforma del shell');
});

// Una máquina Windows que ya pasó por el defecto tiene la carpeta pegada a sí misma con «:»: instalar la deja una vez y
// desinstalar la saca, sin tocar las carpetas del dev.
test('T45 Installer_PluginDirs_GluedOnWindows_Healed — la carpeta pegada con «:» se cura al instalar y sale al desinstalar', () => {
  const PD = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'plugin-dirs.js'));
  const home = 'C:\\Users\\dev';
  const dir = 'C:\\Users\\dev\\.claude\\tycon-harness\\mods\\harness-mods';
  const exists = () => true;
  const pegada = `${dir}:${dir}:${dir}`;
  assert.strictEqual(PD.addDir(pegada, dir, { sep: ';', home, exists }).value, dir, 'sola: queda una vez');
  const r = PD.addDir(`D:\\mios;${pegada};E:\\otros`, dir, { sep: ';', home, exists });
  assert.strictEqual(r.value, `D:\\mios;${dir};E:\\otros`, 'en su lugar, con las del dev intactas');
  assert.strictEqual(r.changed, true);
  assert.strictEqual(PD.addDir(r.value, dir, { sep: ';', home, exists }).changed, false, 'curada, no cambia más');
  assert.strictEqual(PD.hasDir(pegada, dir, { sep: ';', home }), true, 'la pegada cuenta como la del arnés');
  assert.deepStrictEqual(PD.removeDir(`D:\\mios;${pegada}`, dir, { sep: ';', home }), { value: 'D:\\mios', changed: true }, 'desinstalar la saca');
  // la forma que dejaba el defecto con carpetas del dev: la propia pegada detrás de la última («D:\\mios:dir:dir»)
  const conDev = `D:\\mios;E:\\otros:${dir}:${dir}`;
  assert.strictEqual(PD.addDir(conDev, dir, { sep: ';', home, exists }).value, `D:\\mios;E:\\otros;${dir}`, 'la del dev se despega y queda');
  assert.strictEqual(PD.hasDir(conDev, dir, { sep: ';', home }), true);
  assert.deepStrictEqual(PD.removeDir(conDev, dir, { sep: ';', home }), { value: 'D:\\mios;E:\\otros', changed: true }, 'desinstalar deja las del dev sanas');
  assert.deepStrictEqual(PD.removeDir(`D:\\mios:${dir}`, dir, { sep: ';', home }), { value: 'D:\\mios', changed: true });
  // una carpeta del dev que sólo empieza igual no es la del arnés
  assert.strictEqual(PD.hasDir(`${dir}:D:\\otra`, dir, { sep: ';', home }), false);
  // con «:» (Mac y Linux) no se cura nada: la lista ya se parte ahí
  assert.strictEqual(PD.addDir('/opt/a', '/u/x/mods', { sep: ':', home: '/u/x', exists }).value, '/opt/a:/u/x/mods');
});

test('T15 InstallEffects_DeclaresPluginDirs — la pieza nueva declarada en los dos catálogos', () => {
  const effects = JSON.parse(fs.readFileSync(path.join(RAIZ, 'scripts', 'setup', 'install-effects.json'), 'utf8'));
  const list = JSON.stringify(effects);
  assert.match(list, /"id":\s*"env\.CLAUDE_CODE_PLUGIN_DIRS"/);
  const managed = fs.readFileSync(path.join(RAIZ, 'scripts', 'tests', 'fixtures', 'harness-managed-pieces.json'), 'utf8');
  assert.match(managed, /"id":\s*"env\.CLAUDE_CODE_PLUGIN_DIRS"/);
});

// ── El pipeline y Codex ───────────────────────────────────────────────────────────────────────────────────────────

test('T16 Steps_MatchPipelineSequence — los pasos del plugin son los de la tabla del pipeline', async () => {
  const T = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'steps.js'));
  const { STEPS, TOTAL, OLD_IDS, OLD_FLAG, START_PART_FAILED } = await mod('steps.mjs');
  // T2 Mod_NamesMatchStepsTable: los MISMOS números, nombres de máquina, nombres llanos, equivalencia y banderas que la
  // tabla del pipeline — uno distinto la pone roja
  const forma = (s) => ({ number: s.number, id: s.id, name: s.name, old: s.old, flag: s.flag });
  assert.deepStrictEqual(STEPS.map(forma), T.STEPS.map(forma));
  assert.strictEqual(TOTAL, T.TOTAL);
  assert.deepStrictEqual(OLD_IDS, T.OLD_IDS);
  assert.deepStrictEqual(OLD_FLAG, { '0b': ['workSignalStarted', 'clockiStarted'], '0c': ['adoMarkedActive'], '5b': ['deepReviewDone'], '7c': ['dodRuntimeChecked'] });
  assert.deepStrictEqual(START_PART_FAILED, Object.fromEntries(Object.entries(T.START_PARTS).map(([k, v]) => [k, v.failed])));
});

test('T16 (7.23) Board_ReadsBothSchemes @story-7.23 @ac-16 — el marker nuevo y el viejo, «N de 11», esperas por nombre, el aviso del Arranque, el roto como error', async () => {
  const { readRun, readRunError, boardLine, pipelineTable, waitingToast, OLD_RUN_TEXT } = await mod('run.mjs');
  const NOMBRES = ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'adversarial-pass', 'findings', 'live-check', 'prepare-commit'];
  const hasta = (id) => NOMBRES.slice(0, NOMBRES.indexOf(id) + 1);
  const nuevo = (extra) => JSON.stringify({ storyId: '7.23', storyTitle: 'Los pasos del pipeline, claros: nombres', stepScheme: 2, startedAt: at(0), autonomous: true, ...extra });
  // segunda vuelta de revisores, con un aviso del Arranque
  const vuelta = nuevo({
    stepsCompleted: hasta('findings'), stepsPending: NOMBRES.slice(9), deepReviewDone: true,
    startWarnings: [{ part: 'time-tracking', message: 'no contestó' }],
    stepTimings: { reviewers: { startedAt: at(20), completedAt: at(30), rounds: 1 }, findings: { completedAt: at(32) } },
    fileEvents: [{ path: '/r/src/a.js', ts: at(34) }],
  });
  const run = readRun(vuelta, NOW);
  const line = boardLine(run, 41);
  // la otra vuelta dice qué falta (8.195): un marcador de antes, sin `otraVuelta`, con la regla de antes
  assert.match(line, /^Story 7\.23 · Los pasos del pipeline, claros… · falta revisar lo cambiado después de los revisores \(vuelta 2, 1 archivo\) · 8 de 11 hechos · /, line);
  assert.match(line, /Arranque: hecho, con aviso: no se pudo abrir el registro de horas/);
  const t = pipelineTable(run);
  assert.match(t.split('\n')[0], /^Story 7\.23 «Los pasos del pipeline, claros: nombres» — falta revisar lo cambiado después de los revisores \(vuelta 2, 1 archivo\) · 8 de 11 hechos/);
  assert.strictEqual(t.split('\n')[1], 'Arranque: hecho, con aviso: no se pudo abrir el registro de horas');
  assert.ok(t.includes('| 1. Arranque | hecho, con aviso |'), t);
  assert.ok(t.includes('| 7. Revisores (vuelta 2) | falta otra vuelta |'), t);
  assert.ok(t.includes('| 11. Preparar el pull request | pendiente | — |'), t);
  assert.ok(!t.includes(OLD_RUN_TEXT), 'el marker nuevo no lleva la nota del viejo');
  // Hallazgos: espera sólo cuando de verdad preguntó (waitStartedAt), aun sin modo autónomo
  const hall = (extra) => readRun(nuevo({ autonomous: false, stepsCompleted: hasta('adversarial-pass'), stepsPending: NOMBRES.slice(8), ...extra }), NOW);
  assert.strictEqual(hall({ stepTimings: { findings: { startedAt: at(35) } } }).waiting, false, 'sin pregunta, sin espera');
  const espera = hall({ stepTimings: { findings: { startedAt: at(35), waitStartedAt: at(36) } } });
  assert.strictEqual(espera.waiting, true);
  assert.strictEqual(waitingToast(espera), 'Story 7.23 (Los pasos del pipeline, claros…): Hallazgos te espera — contestá en el chat');
  // Aprobar el plan sin modo autónomo, como siempre
  assert.strictEqual(readRun(nuevo({ autonomous: false, stepsCompleted: hasta('plan'), stepsPending: NOMBRES.slice(3) }), NOW).waiting, true);
  // el marker viejo: con los nombres nuevos y la nota
  const viejo = readRun(markerEnPaso4(), NOW);
  assert.strictEqual(viejo.total, 11);
  assert.ok(pipelineTable(viejo).split('\n').includes(OLD_RUN_TEXT), pipelineTable(viejo));
  // ilegible o de ningún esquema: error, no «sin ejecución»
  assert.match(readRunError('{"storyId":"7.23","stepScheme":2,"stepsCompleted":[5]}'), /dañado/, 'el esquema 2 con un número no es ninguno de los dos');
  assert.match(readRunError('{"storyId":"7.23","stepScheme":3,"stepsCompleted":[]}'), /dañado/);
  assert.strictEqual(readRunError(vuelta), null);
});

test('T4 (7.23) Board_ShowsPlainNamesWithoutStepId — el cartel, /pipeline y el aviso, por nombre y sin el id del paso; el número es el de la tabla, «paso N de 11»', async () => {
  const { readRun, boardLine, pipelineTable, waitingToast } = await mod('run.mjs');
  const en5b = JSON.stringify({
    ...JSON.parse(markerEnPaso4()), stepsCompleted: [0, 1, 2, 3, 4, 5], stepsPending: [6, 7, 8],
    stepTimings: { ...JSON.parse(markerEnPaso4()).stepTimings, 4: { startedAt: at(28), completedAt: at(30) }, 5: { startedAt: at(30), completedAt: at(32) }, '5b': { startedAt: at(32) } },
  });
  const run = readRun(en5b, NOW);
  const line = boardLine(run, 20);
  assert.match(line, /^Story 9\.9 · Revisión a fondo · paso 8 de 11 · /, line);
  assert.doesNotMatch(line, /\bpaso (?!8 de 11\b)\d|\b5b\b|búsqueda de fallas/);
  const t = pipelineTable(run);
  assert.match(t.split('\n')[0], /^Story 9\.9 — Revisión a fondo · paso 8 de 11/);
  assert.doesNotMatch(t, /\| (?:0|0b|0c|1|2|3|4|5|5b|6|7|7c|8) \|/, 'la tabla no muestra el id del paso');
  assert.ok(t.includes('| 8. Revisión a fondo | corriendo |'), t);
  // el aviso «te espera»: el paso por su nombre
  const en3 = JSON.stringify({ storyId: '9.9', startedAt: at(0), stepsCompleted: [0, 1, 2], autonomous: false, stepTimings: { 3: { startedAt: at(20) } } });
  assert.strictEqual(waitingToast(readRun(en3, NOW)), 'Story 9.9: Aprobar el plan te espera — contestá en el chat');
});

test('T18 Codex_DeclaresNoMods — Codex no tiene mods, y queda declarado', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(RAIZ, 'adapters', 'codex', 'hooks.json'), 'utf8'));
  const d = (hooks.divergences || []).find((x) => JSON.stringify(x).includes('mods/harness-mods'));
  assert.ok(d, 'una entrada en divergences nombra mods/harness-mods');
  assert.match(JSON.stringify(d), /SOLO Claude Code/);
});

test('T19 Board_ShowsShortStoryTitle — el cartel trae el título corto de la story; /pipeline y el aviso, también', async () => {
  const { readRun, boardLine, pipelineTable, waitingToast, shortTitle, specTitle, storyPathOf } = await mod('run.mjs');
  const LARGO = 'El video de 0 a 100: del arnés instalado al primer código, en capítulos cortos';
  // del frontmatter de la spec, con comillas y sin ellas
  assert.strictEqual(specTitle(`---\nepic: 2\ntitle: "${LARGO}"\nstatus: in-progress\n---\n# x\n`), LARGO);
  assert.strictEqual(specTitle('---\ntitle: Corto y claro\n---\n'), 'Corto y claro');
  assert.strictEqual(specTitle('# sin frontmatter\ntitle: no\n'), null);
  assert.strictEqual(specTitle('---\nepic: 2\n---\ntitle: fuera\n'), null);
  // recorte: hasta los dos puntos; si no hay, en una palabra y nunca más de 40; sin recorte no lleva «…»
  assert.strictEqual(shortTitle(LARGO), 'El video de 0 a 100…');
  assert.strictEqual(shortTitle('Corto y claro'), 'Corto y claro');
  const sinPuntos = shortTitle('Toda retrospectiva sale sola aunque el merge entre por un pedido de la plataforma');
  assert.ok(sinPuntos.length <= 41 && sinPuntos.endsWith('…') && !/\s…$/.test(sinPuntos), sinPuntos);
  assert.strictEqual(shortTitle(''), null);
  // la ruta de la spec: absoluta tal cual, relativa contra el repo
  assert.strictEqual(storyPathOf(JSON.stringify({ storyPath: '/r/specs/s.md', repoPath: '/otro' })), '/r/specs/s.md');
  assert.strictEqual(storyPathOf(JSON.stringify({ storyPath: 'specs/s.md', repoPath: '/r/' })), '/r/specs/s.md');
  assert.strictEqual(storyPathOf(JSON.stringify({ storyPath: 'C:\\r\\s.md' })), 'C:\\r\\s.md');
  assert.strictEqual(storyPathOf(JSON.stringify({ storyPath: 'specs/s.md' })), null);
  // el título que trae el marker gana; el renglón queda «Story · título corto · paso · …»
  const run = readRun(markerEnPaso4({ storyTitle: LARGO }), NOW);
  assert.strictEqual(run.title, LARGO);
  assert.match(boardLine(run, 20), /^Story 9\.9 · El video de 0 a 100… · Implementar · paso 5 de 11 · /);
  assert.ok(pipelineTable(run).split('\n')[0].startsWith(`Story 9.9 «${LARGO}» — `), pipelineTable(run));
  // sin título, el título es null
  const sin = readRun(markerEnPaso4(), NOW);
  assert.strictEqual(sin.title, null);
  assert.match(boardLine(sin, 20), /^Story 9\.9 · Implementar · /);
  const en3 = JSON.stringify({ storyId: '9.9', storyTitle: LARGO, startedAt: at(0), stepsCompleted: [0, 1, 2], autonomous: false, stepTimings: { 3: { startedAt: at(20) } } });
  assert.strictEqual(waitingToast(readRun(en3, NOW)), 'Story 9.9 (El video de 0 a 100…): Aprobar el plan te espera — contestá en el chat');
});

test('T40 Board_OpenStepWithoutStart_CountsFromPreviousClose — un paso abierto sin arranque cuenta desde el cierre del anterior', async () => {
  const { readRun, boardLine } = await mod('run.mjs');
  // esquema nuevo: la sesión trabajó sin llamar `pipeline.js next`, así que «Correr las pruebas» no tiene startedAt;
  // los minutos salen del cierre de Implementar (el último completedAt de los pasos anteriores): 40 - 25 = 15
  const nuevo = JSON.stringify({
    storyId: '8.85', stepScheme: 2, startedAt: at(0), autonomous: true,
    stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan', 'implement'],
    stepsPending: ['run-tests', 'reviewers', 'adversarial-pass', 'findings', 'live-check', 'prepare-commit'],
    stepTimings: { implement: { startedAt: at(10), completedAt: at(25) } },
  });
  const run = readRun(nuevo, NOW);
  assert.strictEqual(run.current.name, 'Correr las pruebas');
  assert.strictEqual(run.minutesStep, 15);
  assert.match(boardLine(run, undefined), /15 min en este paso/);
  // esquema viejo equivalente: Implementar (el 4) sin arranque y el 3 cerrado hace 15 minutos
  const viejo = JSON.stringify({
    storyId: '9.9', startedAt: at(0), stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5],
    stepTimings: { 3: { startedAt: at(20), completedAt: at(25) } },
  });
  const runViejo = readRun(viejo, NOW);
  assert.strictEqual(runViejo.current.name, 'Implementar');
  assert.strictEqual(runViejo.minutesStep, 15);
  // sin arranque propio y sin cierre de ningún anterior, sigue la raya (lo que prueba T6)
  assert.strictEqual(readRun(JSON.stringify({ storyId: '9.9', stepScheme: 2, startedAt: at(0), stepsCompleted: ['start'], stepTimings: {} }), NOW).minutesStep, null);
});

test('T41 Board_NoOpenStep_SaysWhatItWaitsFor — sin paso abierto dice si espera pedidos o está lista para cerrar', async () => {
  const { readRun, boardLine, pipelineTable, idleStep } = await mod('run.mjs');
  const cerrada = JSON.stringify({
    storyId: '8.117', stepScheme: 2, startedAt: at(0), autonomous: true,
    stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'adversarial-pass', 'findings', 'live-check', 'prepare-commit'],
    stepsPending: [],
  });
  const run = readRun(cerrada, NOW);
  assert.strictEqual(run.current, null);
  // todavía sin preguntar: terminada, falta cerrar (8.195)
  assert.match(boardLine(run, 10), / · terminada, falta cerrar · /);
  const con = { ...run, entering: { prs: [{ repo: 'tycon-harness', ref: '#536' }, { repo: 'harness-maintainers', ref: '!5434' }], failed: false } };
  assert.match(boardLine(con, 10), / · esperando que entren los pedidos \(#536, !5434\) · /);
  assert.match(pipelineTable(con), /— esperando que entren los pedidos \(#536, !5434\) ·/);
  assert.match(boardLine({ ...run, entering: { prs: [], failed: false } }, 10), / · lista para cerrar · /);
  // una consulta que no contestó no es «lista para cerrar»
  assert.strictEqual(idleStep({ prs: [], failed: true }), 'sin paso abierto (no pude consultar los pedidos)');
  assert.strictEqual(idleStep(null), 'terminada, falta cerrar');
});

test('T42 Board_TotalInHours — el total en horas desde la hora, y desde un día entero, desde cuándo corre', async () => {
  const { readRun, boardLine, totalText } = await mod('run.mjs');
  const now = new Date(2026, 9, 25, 10, 0).getTime();
  assert.strictEqual(totalText(35, now - 35 * 60000, now), '35 min');
  assert.strictEqual(totalText(120, now - 120 * 60000, now), '2 h');
  assert.strictEqual(totalText(23 * 60 + 59, now - (23 * 60 + 59) * 60000, now), '23 h 59 min');
  assert.strictEqual(totalText(null, null, now), '— min');
  const ayer = new Date(2026, 9, 24, 9, 27).getTime();
  assert.strictEqual(totalText(Math.round((now - ayer) / 60000), ayer, now), 'desde ayer 09:27');
  const antes = new Date(2026, 9, 23, 15, 20).getTime();
  assert.strictEqual(totalText(Math.round((now - antes) / 60000), antes, now), 'desde el 23/10 15:20');
  // el renglón usa ese texto
  const marker = JSON.stringify({ storyId: '9.9', stepScheme: 2, startedAt: new Date(now - (3 * 60 + 12) * 60000).toISOString(), stepsCompleted: ['start'], stepTimings: {} });
  assert.match(boardLine(readRun(marker, now), 5), / · 3 h 12 min en total · /);
});

test('T43 Board_FindingsAnswered_StopsWaiting — «te espera» de Hallazgos se apaga cuando la persona contestó', async () => {
  const { readRun, stickyWaiting, boardLine } = await mod('run.mjs');
  const NOMBRES = ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'adversarial-pass', 'findings', 'live-check', 'prepare-commit'];
  const hall = (findings) => readRun(JSON.stringify({
    storyId: 'CO-7', stepScheme: 2, startedAt: at(0), autonomous: true,
    stepsCompleted: NOMBRES.slice(0, 8), stepsPending: NOMBRES.slice(8), stepTimings: { findings },
  }), NOW);
  // preguntó: espera, y el cartel lo recuerda
  const pregunta = stickyWaiting(hall({ startedAt: at(30), waitStartedAt: at(31) }), null);
  assert.strictEqual(pregunta.run.waiting, true);
  assert.strictEqual(pregunta.remember, 'CO-7:findings');
  // contestó: la marca del fin de la espera apaga «te espera», aunque el cartel lo recordara del refresco anterior
  const contesto = stickyWaiting(hall({ startedAt: at(30), waitStartedAt: at(31), waitEndedAt: at(33) }), pregunta.remember);
  assert.strictEqual(contesto.run.waiting, false, 'la persona ya contestó');
  assert.strictEqual(contesto.remember, null);
  assert.doesNotMatch(boardLine(contesto.run, 10), /te espera/);
});

// ── La otra vuelta y lo terminado (8.195) ────────────────────────────────────────────────────────────────────────

const NOMBRES_8195 = ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'adversarial-pass', 'findings', 'live-check', 'prepare-commit'];
// todos los pasos hechos, los revisores cerrados a los 20 minutos y el último paso a los 25
function terminada(extra = {}) {
  return {
    storyId: '8.195', stepScheme: 2, startedAt: at(0), autonomous: true,
    stepsCompleted: NOMBRES_8195, stepsPending: [],
    stepTimings: { reviewers: { startedAt: at(10), completedAt: at(20), rounds: 1 }, findings: { completedAt: at(22) }, 'prepare-commit': { completedAt: at(25) } },
    ...extra,
  };
}

test('T9 Cartel_OtraVuelta_DiceQueFalta @story-8.195 @ac-9 — con otra vuelta: qué falta, cuántos archivos, y los minutos desde el primer cambio', async () => {
  const { readRun, boardLine, pipelineTable } = await mod('run.mjs');
  const m = terminada({ otraVuelta: { round: 2, archivos: ['src/HistorialConsulta.tsx', 'src/MisConsultas.tsx'], desde: at(30) } });
  const run = readRun(JSON.stringify(m), NOW);
  const line = boardLine(run, 10);
  assert.match(line, /^Story 8\.195 · falta revisar lo cambiado después de los revisores \(vuelta 2, 2 archivos\) · /, line);
  assert.doesNotMatch(line, /paso 7 de 11/);
  assert.doesNotMatch(line, /Revisores, vuelta/);
  assert.match(line, / · 10 min en este paso · /, 'desde el primer cambio (30), no desde el arranque de los revisores (10)');
  assert.ok(pipelineTable(run).includes('| 7. Revisores (vuelta 2) | falta otra vuelta |'), pipelineTable(run));
});

test('T9b Cartel_UltimoPasoOtraVez_CuentaDesdeLosRevisores @story-8.195 @ac-4 @ac-9 — «Preparar el pull request» pedido otra vez cuenta desde el último cierre de los revisores, no desde su arranque de ayer', async () => {
  // lo cazó el pase adversarial: el renglón decía «1205 min en este paso», contados desde el arranque del día anterior
  const { readRun, boardLine } = await mod('run.mjs');
  const m = terminada({
    otraVuelta: null,
    stepTimings: {
      reviewers: { startedAt: at(-1500), completedAt: at(-1490), lastCompletedAt: at(35), rounds: 2 },
      findings: { completedAt: at(-1480) },
      'prepare-commit': { startedAt: at(-1470), completedAt: at(-1460) },
    },
  });
  const run = readRun(JSON.stringify(m), NOW);
  assert.strictEqual(run.current.id, 'prepare-commit');
  assert.match(boardLine(run, 10), / · 5 min en este paso · /, boardLine(run, 10));
});

test('T10 Cartel_TodoHecho_TerminadaFaltaCerrar @story-8.195 @ac-10 — con todo hecho y sin otra vuelta, «terminada, falta cerrar»', async () => {
  const { readRun, boardLine } = await mod('run.mjs');
  const line = boardLine(readRun(JSON.stringify(terminada({ otraVuelta: null })), NOW), 10);
  assert.match(line, /^Story 8\.195 · terminada, falta cerrar · 11 de 11 hechos · /, line);
  assert.doesNotMatch(line, /sin paso abierto/);
});

test('T11 CartelYNext_MismoMarcador_DecidenIgual @story-8.195 @ac-11 — el cartel y la tabla del pipeline deciden lo mismo sobre la otra vuelta y el último paso', async () => {
  const { readRun } = await mod('run.mjs');
  const T = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'steps.js'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-mods-t11-'));
  fs.mkdirSync(path.join(repo, '.git'));
  const p = (rel) => path.join(repo, rel);
  const casos = {
    codigo: terminada({ repoPath: repo, fileEvents: [{ path: p('src/a.ts'), ts: at(30), code: true }] }),
    prueba: terminada({ repoPath: repo, fileEvents: [{ path: p('src/a.test.ts'), ts: at(30), code: false }] }),
    texto: terminada({ repoPath: repo, fileEvents: [{ path: p('docs/a.md'), ts: at(30), code: false }] }),
    // los revisores volvieron a cerrar después del último paso: el último paso se pide de nuevo
    ultimoPasoViejo: terminada({ repoPath: repo, stepTimings: { reviewers: { startedAt: at(10), completedAt: at(20), lastCompletedAt: at(32), rounds: 2 }, findings: { completedAt: at(22) }, 'prepare-commit': { completedAt: at(25) } }, fileEvents: [{ path: p('src/a.ts'), ts: at(30), code: true }] }),
    // con la hora del último revisor lanzado, «Preparar» se repite sólo si alguno se lanzó después @story-8.288 @ac-3 @ac-4
    revisorDespuesDePreparar: terminada({ repoPath: repo, ultimoRevisorTs: at(30), stepTimings: { reviewers: { startedAt: at(10), completedAt: at(20), lastCompletedAt: at(32), rounds: 2 }, findings: { completedAt: at(22) }, 'prepare-commit': { completedAt: at(25) } } }),
    vueltaSolaDespuesDePreparar: terminada({ repoPath: repo, ultimoRevisorTs: at(15), stepTimings: { reviewers: { startedAt: at(10), completedAt: at(20), lastCompletedAt: at(32), rounds: 2 }, findings: { completedAt: at(22) }, 'prepare-commit': { completedAt: at(25) } } }),
    ultimoRevisorIlegible: terminada({ repoPath: repo, ultimoRevisorTs: 'x', stepTimings: { reviewers: { startedAt: at(10), completedAt: at(20), lastCompletedAt: at(32), rounds: 2 }, findings: { completedAt: at(22) }, 'prepare-commit': { completedAt: at(25) } } }),
    nada: terminada({ repoPath: repo }),
  };
  try {
    for (const [nombre, m0] of Object.entries(casos)) {
      const m = { ...m0, otraVuelta: T.otraVueltaDe(m0) };
      const run = readRun(JSON.stringify(m), NOW);
      const vuelta = T.reviewersRound(m);
      assert.strictEqual(Boolean(run.reloop), Boolean(vuelta), `${nombre}: la otra vuelta`);
      if (vuelta) assert.strictEqual(run.reloop.files, vuelta.archivos.length, `${nombre}: los archivos`);
      const filaUltimo = run.rows.find((r) => r.id === 'prepare-commit');
      assert.strictEqual(filaUltimo.state !== 'hecho', T.prepareCommitStale(m), `${nombre}: el último paso`);
    }
    assert.strictEqual(readRun(JSON.stringify({ ...casos.ultimoPasoViejo, otraVuelta: null }), NOW).current.id, 'prepare-commit');
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

// T3 (cartel) — @story-8.288 @ac-3 @ac-4
test('T3 Cartel_StoryTextAfterReviewers_NoNewRound @story-8.288 @ac-3 @ac-4 — el cartel pide «Preparar» otra vez sólo si un revisor se lanzó después de su cierre', async () => {
  const { readRun } = await mod('run.mjs');
  const T = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'steps.js'));
  const vuelta = (lastCompletedAt, extra) => terminada({
    otraVuelta: null, ...extra,
    stepTimings: { reviewers: { startedAt: at(10), completedAt: at(20), lastCompletedAt, rounds: 2 }, findings: { completedAt: at(22) }, 'prepare-commit': { completedAt: at(25) } },
  });
  const casos = [
    ['un revisor lanzado después de «Preparar»', vuelta(at(32), { ultimoRevisorTs: at(30) }), true],
    ['la vuelta cerró después, pero el último revisor se lanzó antes', vuelta(at(32), { ultimoRevisorTs: at(15) }), false],
    ['la marca ilegible: como antes', vuelta(at(32), { ultimoRevisorTs: 'x' }), true],
    ['sin la marca: como antes', vuelta(at(32), {}), true],
    ['los revisores cerraron antes de «Preparar»', vuelta(at(20), {}), false],
    ['los revisores cerraron antes, con la marca después', vuelta(at(20), { ultimoRevisorTs: at(30) }), false],
  ];
  for (const [nombre, m, otraVez] of casos) {
    const fila = readRun(JSON.stringify(m), NOW).rows.find((r) => r.id === 'prepare-commit');
    assert.strictEqual(fila.state !== 'hecho', otraVez, `cartel — ${nombre}`);
    assert.strictEqual(T.prepareCommitStale(m), otraVez, `pipeline — ${nombre}`);
  }
});

test('T14 MarcadorViejo_PorNumero_SinCambios @story-8.195 @ac-14 — el marcador por número no tiene otra vuelta, aunque traiga el campo', async () => {
  const { readRun, boardLine } = await mod('run.mjs');
  const T = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'steps.js'));
  const hoy = boardLine(readRun(markerEnPaso4(), NOW), 10);
  const conCampo = markerEnPaso4({ otraVuelta: { round: 2, archivos: ['a.ts'], desde: at(30) }, fileEvents: [{ path: '/r/a.ts', ts: at(30), code: true }] });
  assert.strictEqual(boardLine(readRun(conCampo, NOW), 10), hoy);
  assert.strictEqual(T.reviewersRound(JSON.parse(conCampo)), null);
  assert.strictEqual(T.otraVueltaDe(JSON.parse(conCampo)), undefined, 'en un marcador viejo no se escribe el campo');
});

test('T31 MarcadorDeAntes_ConPruebaMarcadaCodigo @story-8.195 @ac-31 — sin el campo, el cartel usa su regla de antes; con el campo, decide como next', async () => {
  const { readRun } = await mod('run.mjs');
  const T = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'steps.js'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-mods-t31-'));
  try {
    fs.mkdirSync(path.join(repo, '.git'));
    // una prueba marcada como código por un arnés de antes
    const m = terminada({ repoPath: repo, fileEvents: [{ path: path.join(repo, 'src', 'a.test.ts'), ts: at(30), code: true }] });
    assert.ok(readRun(JSON.stringify(m), NOW).reloop, 'sin el campo: la regla de antes, la marca manda');
    assert.strictEqual(T.reviewersRound(m), null, 'next: la regla nueva, es una prueba');
    // la próxima edición escribe el campo, y el cartel decide como next
    const despues = { ...m, otraVuelta: T.otraVueltaDe(m) };
    assert.strictEqual(despues.otraVuelta, null);
    assert.strictEqual(readRun(JSON.stringify(despues), NOW).reloop, null);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

// ── El cartel y la oficina con el modo de trabajo ────────────────────────────────────────────────────────────────

const PIPE_LIB = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib');
/** Un marcador con el modo de fábrica `id` y los pasos `done` hechos, como los escribe el pipeline. `core`: el núcleo le sumó los revisores. */
function markerWithMode(id, done, { core = false, ...extra } = {}) {
  const WM = require(path.join(RAIZ, 'scripts', 'lib', 'work-modes.js'));
  const mode = WM.FACTORY_MODES.find((m) => m.id === id);
  const pasos = WM.stepsOf(mode);
  const FLAGS = { 'adversarial-pass': 'deepReviewDone', 'live-check': 'dodRuntimeChecked' };
  const m = {
    storyId: '9.18', stepScheme: 2, startedAt: at(0), autonomous: true,
    stepsCompleted: done.filter((p) => !FLAGS[p]), stepsPending: pasos.filter((p) => !done.includes(p) && !FLAGS[p]),
    stepTimings: Object.fromEntries(done.map((p, i) => [p, { startedAt: at(i * 2), completedAt: at(i * 2 + 1) }])),
    ...Object.fromEntries(done.filter((p) => FLAGS[p]).map((p) => [FLAGS[p], true])),
    workMode: { id, nombre: mode.name, pasos }, ...extra,
  };
  return core ? require(path.join(PIPE_LIB, 'run-mode.js')).addCore(m, [{ id: 'pagos', strength: 'strong', file: 'src/Cobro.cs' }], { log() {} }) : m;
}
const UNTIL_PLAN = ['start', 'validate-story', 'plan', 'approve-plan'];

test('T5 Board_ConModo_PasoNDeM @story-9.18 @ac-4 @ac-5 — cuenta los pasos del modo, lo nombra y tacha los que no hace', async () => {
  const { readRun, boardLine, pipelineTable } = await mod('run.mjs');
  const run = readRun(JSON.stringify(markerWithMode('improvement', UNTIL_PLAN)), NOW);
  assert.match(boardLine(run, 10), /^Story 9\.18 · Implementar · paso 5 de 9 · Mejora · /);
  const table = pipelineTable(run);
  assert.match(table, /^Story 9\.18 — Implementar · paso 5 de 9 · Mejora · /);
  assert.deepStrictEqual(table.split('\n').slice(4).map((l) => l.split(' | ').slice(0, 2).join(' | ')), [
    '| 1. Arranque | hecho', '| 2. Validar la historia | hecho', '| 3. Armar el plan | hecho', '| 4. Aprobar el plan | hecho',
    '| 5. Implementar | corriendo', '| 6. Correr las pruebas | pendiente', '| 7. Revisores | pendiente',
    '| Revisión a fondo | salteado por el modo', '| 8. Hallazgos | pendiente', '| Probar en vivo | salteado por el modo',
    '| 9. Preparar el pull request | pendiente']);
  assert.match(table, /\| Revisión a fondo \| salteado por el modo \| — \|/);
  // con todos hechos, llega a M de M
  const all = readRun(JSON.stringify(markerWithMode('small-change', ['start', 'implement', 'run-tests', 'prepare-commit'])), NOW);
  assert.strictEqual(all.current, null);
  assert.match(boardLine(all, 10), / · 4 de 4 hechos · Cambio chico · /);
});

test('T5b Board_ModoSinRevisores_SinOtraVuelta @story-9.18 @ac-4 — un modo sin revisores no habla de otra vuelta; con ellos, como siempre', async () => {
  const { readRun, boardLine } = await mod('run.mjs');
  const otraVuelta = { round: 2, archivos: ['src/a.js'], desde: at(20) };
  const without = readRun(JSON.stringify(markerWithMode('small-change', ['start', 'implement', 'run-tests'], { otraVuelta })), NOW);
  assert.strictEqual(without.reloop, null);
  assert.match(boardLine(without, 10), /^Story 9\.18 · Preparar el pull request · paso 4 de 4 · Cambio chico · /);
  const added = readRun(JSON.stringify(markerWithMode('small-change', ['start', 'implement', 'run-tests', 'reviewers', 'findings'], { core: true, otraVuelta })), NOW);
  assert.match(boardLine(added, 10), /falta revisar lo cambiado después de los revisores \(vuelta 2, 1 archivo\) · 4 de 6 hechos · Cambio chico/);
});

test('T7 Board_IgualQueLaOficina @story-9.18 @ac-4 @ac-11 — el mismo marcador da la misma cuenta en el cartel y en la oficina', async () => {
  const { readRun, SKIPPED_TEXT } = await mod('run.mjs');
  const { stagesOf } = require(path.join(RAIZ, 'scripts', 'tools', 'work-in-progress.js'));
  let compared = 0;
  for (const id of ['new-feature', 'improvement', 'small-change', 'urgent']) {
    for (const core of [false, true]) {
      const { pasos } = markerWithMode(id, [], { core }).workMode;
      for (let n = 0; n <= pasos.length; n += 1) {
        const m = markerWithMode(id, pasos.slice(0, n), { core });
        const run = readRun(JSON.stringify(m), NOW);
        const office = stagesOf(m);
        const label = `${id}, núcleo ${core}, ${n} hechos`;
        const own = office.steps.filter((s) => !s.skipped);
        assert.deepStrictEqual([run.done, run.total], [n, pasos.length], label);
        assert.deepStrictEqual([own.filter((s) => s.done).length, own.length], [run.done, run.total], label);
        assert.strictEqual(office.progress, Math.round((100 * run.done) / run.total), label);
        assert.strictEqual(office.current, run.current ? run.current.id : null, label);
        assert.strictEqual(office.mode, run.mode, label);
        assert.deepStrictEqual(office.steps.filter((s) => s.skipped).map((s) => s.id), run.rows.filter((r) => r.state === SKIPPED_TEXT).map((r) => r.id), label);
        compared += 1;
      }
      assert.strictEqual(stagesOf(markerWithMode(id, pasos, { core })).progress, 100, `${id}: el avance llega a 100`);
    }
  }
  assert.ok(compared > 40, `se compararon ${compared} marcadores`);
});

test('T2 Pantallas_SinModo_ComoHoy @story-9.18 @ac-2 @ac-19 — sin modo, el cartel, /pipeline y la foto de la oficina son los de siempre', async () => {
  const { readRun, boardLine, pipelineTable, announceAdded } = await mod('run.mjs');
  const { stagesOf } = require(path.join(RAIZ, 'scripts', 'tools', 'work-in-progress.js'));
  const m = markerWithMode('new-feature', [...UNTIL_PLAN, 'implement', 'run-tests']);
  delete m.workMode;
  const run = readRun(JSON.stringify(m), NOW);
  assert.strictEqual(boardLine(run, 10), 'Story 9.18 · Revisores · paso 7 de 11 · 29 min en este paso · 40 min en total · contexto usado 10 %');
  const table = pipelineTable(run);
  assert.match(table, /^Story 9\.18 — Revisores · paso 7 de 11 · 40 min en total\n/);
  assert.match(table, /\| 7\. Revisores \| corriendo \| — \|\n\| 8\. Revisión a fondo \| pendiente \| — \|/);
  assert.doesNotMatch(table, /salteado|sumado/);
  // ni un dato de más en la corrida, y ningún aviso de un paso sumado
  assert.ok(!('added' in run) && run.rows.every((r) => Object.keys(r).join() === 'id,number,name,state,minutes'), JSON.stringify(run.rows[0]));
  assert.deepStrictEqual(announceAdded([], run), { list: [], toasts: [] });
  const photo = stagesOf(m);
  assert.deepStrictEqual(Object.keys(photo), ['steps', 'current', 'progress', 'number', 'total']);
  assert.ok(photo.steps.length === 11 && photo.steps.every((s) => Object.keys(s).join() === 'id,name,done'), JSON.stringify(photo.steps));
  assert.deepStrictEqual([photo.current, photo.progress, photo.number, photo.total], ['reviewers', 55, 7, 11]);
});

const RULE_CHECK = () => require(path.join(PIPE_LIB, 'rule-check.js'));
/** El marcador con lo que suma una regla, escrito por rule-check.js como en una corrida. */
function withRule(m, controls, { id = 'base-de-datos', name = 'Base de datos', file = 'db/0042.sql' } = {}) {
  const hit = { regla: id, nombre: name, archivo: file, por: 'la prueba', adds: controls };
  return RULE_CHECK().sumar(m, { hits: [hit], adds: controls }, { log() {}, step: 'start' });
}
const withPlanReview = (m) => RULE_CHECK().sumarRevisionDelPlan(m, { regla: 'pagos', nombre: 'Pagos', archivo: 'src/Cobro.cs', por: 'la prueba' }, { log() {} });
/** La revisión del plan que suma la organización en la nube, con el motivo tal como lo escribe plan-review.js. */
function withCloudReview(m) {
  const reason = /sumaRevision: (\{ regla: null, texto: '[^']+' \})/.exec(fs.readFileSync(path.join(PIPE_LIB, 'plan-review.js'), 'utf8'));
  assert.ok(reason, 'plan-review.js ya no escribe así el motivo de la nube');
  return RULE_CHECK().sumarRevisionDelPlan(m, { regla: null, texto: /'([^']+)'/.exec(reason[1])[1] }, { log() {} });
}
/** Un modo propio con «Revisión a fondo» y sin «Revisores»: ya trae «Hallazgos», y el control fijo le suma los revisores. */
function deepWithoutReviewers() {
  const m = markerWithMode('small-change', ['start']);
  const pasos = ['start', 'implement', 'run-tests', 'adversarial-pass', 'findings', 'prepare-commit'];
  return require(path.join(PIPE_LIB, 'run-mode.js')).addCore({ ...m, workMode: { ...m.workMode, pasos } }, [{ id: 'pagos', strength: 'strong', file: 'src/Cobro.cs' }], { log() {} });
}
const withoutReasonsOfCore = (m) => ({ ...m, workMode: Object.fromEntries(Object.entries(m.workMode).filter(([k]) => k !== 'delNucleo')) });
/** El mismo marcador sin sus motivos, como lo deja una versión anterior del arnés. */
function withoutReasons(m) {
  const { sumados, ...workMode } = m.workMode;
  assert.ok(sumados.length);
  return { ...m, workMode };
}
const rowsOf = (table) => table.split('\n').slice(4).map((l) => l.split(' | ').slice(0, 2).join(' | '));

test('T3 Board_QuienSumoCadaPaso @story-9.18 @ac-3 @ac-5 @ac-6 — el cartel y /pipeline nombran la regla que sumó cada paso', async () => {
  const { readRun, boardLine, pipelineTable } = await mod('run.mjs');
  const deep = readRun(JSON.stringify(withRule(markerWithMode('improvement', UNTIL_PLAN), ['adversarial-pass'])), NOW);
  assert.match(boardLine(deep, 10), /^Story 9\.18 · Implementar · paso 5 de 10 · Mejora · \+ Revisión a fondo: Base de datos \(db\/0042\.sql\) · /);
  assert.deepStrictEqual(rowsOf(pipelineTable(deep)).slice(6, 9),
    ['| 7. Revisores | pendiente', '| 8. Revisión a fondo | pendiente · sumado: Base de datos', '| 9. Hallazgos | pendiente']);
  // los dos pasos que suma una regla van en un solo pedazo
  const small = readRun(JSON.stringify(withRule(markerWithMode('small-change', ['start']), ['reviewers'])), NOW);
  assert.match(boardLine(small, 10), / · paso 2 de 6 · Cambio chico · \+ Revisores, Hallazgos: Base de datos \(db\/0042\.sql\) · /);
  // la revisión del plan no es un paso: va en «Aprobar el plan» y no cambia la cuenta
  const review = readRun(JSON.stringify(withPlanReview(markerWithMode('improvement', UNTIL_PLAN))), NOW);
  assert.match(boardLine(review, 10), / · paso 5 de 9 · Mejora · \+ Revisar el plan: Pagos \(src\/Cobro\.cs\) · /);
  assert.strictEqual(rowsOf(pipelineTable(review))[3], '| 4. Aprobar el plan | hecho · sumado Revisar el plan: Pagos');
});

test('T3b Board_SumadoSinRegla @story-9.18 @ac-3 — sin una regla que nombrar, se dice el motivo sin inventarla', async () => {
  const { readRun, boardLine } = await mod('run.mjs');
  const small = markerWithMode('small-change', ['start']);
  const line = (m) => boardLine(readRun(JSON.stringify(m), NOW), 10);
  assert.match(line(markerWithMode('small-change', ['start'], { core: true })), / · \+ Revisores, Hallazgos: control fijo del arnés · /);
  assert.match(line(withRule(small, ['reviewers'], { id: null, name: 'no medido', file: null })), / · \+ Revisores, Hallazgos: no se pudo medir el cambio · /);
  assert.match(line(withoutReasons(withRule(small, ['reviewers']))), / · \+ Revisores, Hallazgos: no se sabe qué lo pidió · /);
  // en la nube la revisión del plan la suma la organización, sin una regla: se dice eso, no que faltó medir
  assert.match(line(withCloudReview(markerWithMode('improvement', UNTIL_PLAN))), / · \+ Revisar el plan: en la nube la suma la organización, y el modo no la trae · /);
  // el archivo de otro repo de la historia va con su repo
  assert.match(line(withRule(small, ['reviewers'], { file: '(formularios) src/pagos.js' })), / · \+ Revisores, Hallazgos: Base de datos \(formularios: src\/pagos\.js\) · /);
  // «Hallazgos» no es sumado si el modo ya lo traía; si la revisión a fondo la sumó una regla, sí
  assert.match(line(deepWithoutReviewers()), / · \+ Revisores: control fijo del arnés · /);
  assert.match(line(withoutReasonsOfCore(deepWithoutReviewers())), / · \+ Revisores: no se sabe qué lo pidió · /);
  const byRule = require(path.join(PIPE_LIB, 'run-mode.js')).addCore(withRule(small, ['adversarial-pass']), [{ id: 'pagos', strength: 'strong', file: 'src/Cobro.cs' }], { log() {} });
  assert.match(line(byRule), / · \+ Revisores, Hallazgos: control fijo del arnés · \+ Revisión a fondo: Base de datos \(db\/0042\.sql\) · /);
  // una regla sin su nombre anotado va con su id; un renglón sin la regla no es «no medido»
  const noted = (s) => ({ ...small, workMode: { ...withRule(small, ['reviewers']).workMode, sumados: ['reviewers', 'findings'].map((paso) => ({ paso, ...s })) } });
  assert.match(line(noted({ regla: 'facturas' })), / · \+ Revisores, Hallazgos: facturas · /);
  assert.match(line(noted({})), / · \+ Revisores, Hallazgos: no se sabe qué lo pidió · /);
  // un nombre con saltos o barras no rompe el renglón ni la tabla, y un marcador dañado se lee igual
  const odd = withRule(small, ['reviewers'], { name: 'Datos | uno\nrenglón' });
  odd.workMode.sumados.push(null, 7, { paso: 'no-existe', regla: 'x' });
  assert.match(line(odd), / · \+ Revisores, Hallazgos: Datos uno renglón \(db\/0042\.sql\) · /);
  assert.match(line({ ...odd, workMode: { ...odd.workMode, sumados: 'roto', nucleo: 3, delNucleo: {} } }), / · paso 2 de 6 · Cambio chico · \d+ min/);
});

test('T7b Board_SumadosIgualQueLaOficina @story-9.18 @ac-1 @ac-3 @ac-11 — el cartel y la oficina atribuyen igual cada paso, con el mismo número y total', async () => {
  const { readRun } = await mod('run.mjs');
  const { stagesOf } = require(path.join(RAIZ, 'scripts', 'tools', 'work-in-progress.js'));
  let attributed = 0;
  for (const id of ['new-feature', 'improvement', 'small-change', 'urgent']) {
    const base = markerWithMode(id, ['start']);
    const core = markerWithMode(id, ['start'], { core: true });
    const ruled = withRule(base, ['reviewers', 'adversarial-pass']);
    const markers = [base, core, ruled, withRule(core, ['adversarial-pass']), withPlanReview(base), withCloudReview(base),
      withRule(base, ['reviewers'], { id: null, name: 'no medido', file: null }), withRule(base, ['reviewers', 'live-check'], { name: 'Datos | uno\nrenglón' }),
      deepWithoutReviewers(), withRule(withoutReasonsOfCore(deepWithoutReviewers()), ['live-check'])];
    if (ruled !== base) markers.push(withoutReasons(ruled));
    // una regla dañada, que no es texto: el motivo es desconocido en los dos
    markers.push(withRule(base, ['reviewers'], { id: 7, name: 9 }));
    // y sin su nombre, o sin la regla
    for (const s of [{ regla: 'facturas' }, {}]) markers.push({ ...ruled, workMode: { ...ruled.workMode, sumados: ['reviewers', 'findings'].map((paso) => ({ paso, ...s })) } });
    for (const m of markers) {
      const run = readRun(JSON.stringify(m), NOW);
      const office = stagesOf(m);
      const board = (run.added || []).map((a) => [a.id, a.who, a.part || null]);
      const label = JSON.stringify(m.workMode);
      assert.deepStrictEqual(office.steps.filter((s) => s.added).map((s) => [s.id, s.added, s.addedPart || null]), board, label);
      assert.deepStrictEqual([office.number, office.total], [run.current.number, run.total], label);
      // la ruta del archivo que disparó la regla se ve sólo en el cartel de la máquina
      assert.ok(!JSON.stringify(office).includes('.sql') && !JSON.stringify(office).includes('.cs'), label);
      attributed += board.length;
    }
  }
  assert.ok(attributed > 20, `se compararon ${attributed} pasos sumados`);
});

test('T8 Board_AvisoDeSumado_UnaVez @story-9.18 @ac-7 — cada paso sumado se avisa una sola vez por corrida; los de una regla, juntos', async () => {
  const { readRun, announceAdded } = await mod('run.mjs');
  const read = (m) => readRun(JSON.stringify(m), NOW);
  const one = withRule(markerWithMode('small-change', ['start']), ['reviewers']);
  const first = announceAdded([], read(one));
  assert.deepStrictEqual(first.toasts, ['Story 9.18: se sumaron Revisores, Hallazgos — Base de datos (db/0042.sql)']);
  assert.deepStrictEqual(announceAdded(first.list, read(one)), { list: first.list, toasts: [] });
  // un paso nuevo se avisa solo; a uno ya avisado que cambia de motivo no se lo repite
  const two = announceAdded(first.list, read(withRule(one, ['adversarial-pass'], { id: 'pagos', name: 'Pagos', file: null })));
  assert.deepStrictEqual(two.toasts, ['Story 9.18: se sumó Revisión a fondo — Pagos']);
  assert.deepStrictEqual(announceAdded(first.list, read(withoutReasons(one))).toasts, []);
  // otra corrida de la misma historia avisa lo suyo, y lo que anotó «te espera» en la misma lista queda
  assert.strictEqual(announceAdded(first.list, read({ ...one, startedAt: at(5) })).toasts.length, 1);
  assert.deepStrictEqual(announceAdded(['te espera'], read(one)).list, ['te espera', ...first.list]);
  assert.deepStrictEqual(announceAdded(null, null), { list: [], toasts: [] });
});
