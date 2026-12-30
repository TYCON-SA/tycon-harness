#!/usr/bin/env node
'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * mode-click-opens-lane.test.js — un arreglo común se abre con el click con que la persona elige el modo de trabajo, sin
 * otro cuadro; lo delicado sigue pidiendo su firma (@story-9.21 @ac-8 @ac-20).
 *
 *   T1  un arreglo que toca algo delicado, pasa el tope, trae una maqueta o no dice qué hace con los datos pide su firma,
 *       también con el modo ya elegido
 *   T2  el camino entero: sin modo no abre y muestra el cuadro con el motivo; con el click abre, sin firma aparte, y el
 *       pedido lo dice. Con ese arreglo abierto, un archivo sensible no se edita, no se escribe por consola y no se guarda
 *   T3  cada freno trata lo que abrió el click como delegado: editar, escribir por consola, guardar y agrandar la lista
 *   T4  el click abre el arreglo que nombra su cuadro, una vez: ni otro de la rama, ni el mismo motivo después de cerrarlo, ni
 *       dos sesiones a la vez. El cuadro de la coordinadora abre el de su tarea
 *   T5  sigue como hoy con los modos apagados, la persona ausente, el modo de una historia, el que se eligió sin ver el arreglo
 *       o sin una persona, una ejecución abierta, un pedido para otra sesión, una pestaña sin permisos y una sesión cuyas
 *       preguntas van a la coordinadora
 *   T6  el guion solo no abre: sin que el freno vea el comando, sigue la firma de siempre
 *   T7  el renglón del pedido: cuántas firmas no pidió el modo, ninguna, o no medido
 *
 * stable-data: crea repos de git y casas en carpetas temporales; el click del modo se anota con el reloj de la máquina,
 * como lo anota el gancho, porque vence a los minutos; nunca toca el repo real.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/mode-click-opens-lane.test.js < /dev/null
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

process.env.TYCON_PACKS_DEFAULT = 'all';
require('./lib/core-signals-pack.js').instalar();
const SCRIPTS = path.join(__dirname, '..');
const ROOT = path.resolve(SCRIPTS, '..', '..', '..');
const MARKER = path.join(SCRIPTS, 'marker.js');
const ow = require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'));
const oa = require(path.join(ROOT, 'scripts', 'lib', 'owner-approvals.js'));
const WMC = require(path.join(ROOT, 'scripts', 'lib', 'work-mode-choice.js'));
const guard = require(path.join(ROOT, 'scripts', 'hooks', 'background-question-guard.js'));
const io = require(path.join(SCRIPTS, 'lib', 'story-gate-io.js'));
const saveBrake = require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
const bashGate = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));
const { registrosDe } = require(path.join(ROOT, 'scripts', 'hooks', 'owner-approval-record.js'));
const { arbolDelFreno } = require(path.join(ROOT, 'scripts', 'tests', 'lib', 'window-passed.js'));
const { shellPath } = require(path.join(ROOT, 'scripts', 'tests', 'lib', 'shell-path.js'));
const { sinLaMaquina } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const { datesCode, withModes } = require('./lib/mode-run.js');
const ACCOUNT_STUB = path.join(__dirname, 'lib', 'account-home-stub.js');

const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.email=a@b', '-c', 'user.name=a', '-c', 'maintenance.auto=false', ...a],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const write = (dir, rel, text = 'x\n') => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
const lines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };

const SID = 's1';
const FIX = { reason: 'el listado muestra el nombre entero', datos: 'sin-cambio', allowedFiles: ['src/a.js'] };
const HIGH_RISK = 'src/auth/login.js';
const SENSITIVE = 'scripts/lib/signatures.js';

/** Un repo de producto en su rama de trabajo, con la casa de la persona al lado. */
function world() {
  const base = tmp('mcl-');
  const origin = path.join(base, 'o.git');
  const dir = path.join(base, 'producto');
  const home = path.join(base, 'casa');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { windowsHide: true });
  execFileSync('git', ['init', '-q', '-b', 'main', dir], { windowsHide: true });
  git(dir, 'remote', 'add', 'origin', origin);
  for (const f of ['README.md', 'src/a.js', 'src/b.js', HIGH_RISK, SENSITIVE]) write(dir, f);
  fs.mkdirSync(path.join(dir, '.tycon'));
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'base');
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'switch', '-q', '-c', 'wt/arreglo');
  const state = path.join(home, '.claude', '.tycon-pipeline');
  for (const d of [path.join(state, 'active'), path.join(home, 'repos'), path.join(home, 'vacio')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, 'modes-on.js'), `'use strict';\n${datesCode(true)}\n`);
  return { dir, home, state };
}
const laneFile = (w) => path.join(w.state, 'adhoc', `${SID}.json`);
const laneOf = (w) => { try { return JSON.parse(fs.readFileSync(laneFile(w), 'utf8')); } catch (_) { return null; } };
const choices = (w) => { try { return fs.readdirSync(path.join(w.dir, '.tycon', 'work-mode-choices')).filter((f) => f.endsWith('.json')); } catch (_) { return []; } };
const signed = (w) => require(path.join(ROOT, 'scripts', 'lib', 'signature-log.js')).firmas(w.state).firmas.map((f) => f.renglon).filter((r) => /^adhoc-lane/.test(r.name));

/** Lo que decide el freno ante `adhoc set` corrido en la carpeta del repo: 'none' lo suelta sin pedir una firma. */
function brake(w, fix, { on = true, args = '', permission = 'default' } = {}) {
  const command = `node ${shellPath(MARKER)} adhoc set '${JSON.stringify(fix)}'${args}`;
  const no = () => ({ ok: false, motivo: null });
  return withModes(() => ow.decidir({
    evento: { session_id: SID, tool_use_id: 'toolu_1', hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: permission, cwd: w.dir, tool_input: { command } },
    escapes: [], casa: w.home, arbol: arbolDelFreno(), pid: 201, plataforma: 'darwin', delegacion: no, tramite: no, clasificar: () => null, comprobar: () => null,
    aprobador: () => ({ label: 'Lo aprobás vos' }), lista: { arnes: path.join(w.home, 'vacio'), env: {} }, env: {}, topes: { delegado: 5, maximo: 8 },
  }), on).decision;
}
/** El guion, sin ninguna firma dada: lo que no abre el modo se niega. */
function run(w, fix, sid = SID) {
  const env = { ...sinLaMaquina(process.env, w.home), CLAUDE_CODE_SESSION_ID: sid, TYCON_TEST_ACCOUNT_HOME: w.home, TYCON_LANE_LLM: '0', TYCON_REPOS_ROOT: path.join(w.home, 'repos'),
    NODE_OPTIONS: [ACCOUNT_STUB, path.join(w.home, 'modes-on.js')].map((f) => `--require "${f.replace(/\\/g, '/')}"`).join(' ') };
  return spawnSync(process.execPath, [MARKER, 'adhoc', 'set', JSON.stringify(fix)], { cwd: w.dir, encoding: 'utf8', env, windowsHide: true, input: '' });
}
/** Lo que hace la sesión: el freno mira el comando y, si lo suelta, corre. */
function ask(w, fix) {
  const decision = brake(w, fix);
  return { decision, ...(decision === 'none' ? run(w, fix) : { status: null, stderr: '' }) };
}
const boxOf = (r) => JSON.parse(r.stderr.split('— cuadro: ')[1].split('\n')[0]).questions[0];
/** El click de la persona en `question`, en la pestaña de `sid`, anotado como lo anota el gancho del cuadro. */
function click(w, question, answer, sid = SID) {
  const event = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: sid, tool_use_id: `toolu_${choices(w).length}`, tool_response: { answers: { [question]: answer } } };
  for (const r of registrosDe(event)) oa.anotar(w.home, { ...r, herramienta: { pid: 100, inicio: 'x' } });
}
/** Un modo elegido por la persona, en el cuadro del arreglo `fix`; sin él, en uno que no nombra ninguno (`historia`, el de una). */
function choose(w, { name = 'Cambio chico', fix = FIX.reason, historia = null } = {}) {
  const o = { live: true, casa: w.home, sesion: SID, cambio: 'wt/arreglo', tanda: null, historia, repo: w.dir, fix };
  click(w, WMC.askFor(o).pregunta, name);
  const r = WMC.record(o);
  assert.ok(r.ok, r.motivo);
}
/** El arreglo ya abierto por el click del modo. */
function opened() {
  const w = world();
  choose(w);
  const r = ask(w, FIX);
  assert.equal(r.status, 0, `${r.decision} ${r.stderr}`);
  return w;
}
const edit = (w, rel) => io.evaluate({ filePath: path.join(w.dir, rel), sessionId: SID, cwd: w.dir, via: 'Edit', stateDir: w.state, installedRoots: [] }).verdict;
const byShell = (w, command) => { const r = bashGate.handle({ session_id: SID, tool_name: 'Bash', hook_event_name: 'PreToolUse', cwd: w.dir, tool_input: { command } }, { stateDir: w.state, home: w.home }); return (r && r.block) || null; };
const save = (w) => { const r = saveBrake.decidir({ command: 'git commit -m x', cwd: w.dir, sid: SID, home: w.home }); return String((r && r.texto) || ''); };

test('T1 LoDelicado_SiguePidiendoSuFirma_ConElModoElegido @story-9.21 @ac-8', () => {
  const nine = Array.from({ length: 9 }, (_, i) => `src/n${i}.js`);
  const asks = {
    'una ruta delicada': { ...FIX, allowedFiles: ['src/a.js', HIGH_RISK] },
    'un archivo sensible del arnés': { ...FIX, allowedFiles: [SENSITIVE] },
    'una migración': { ...FIX, allowedFiles: ['db/migrations/001.sql'] },
    'más archivos que el tope': { ...FIX, allowedFiles: nine },
    'un cupo mayor que el tope': { ...FIX, maxFiles: 9 },
    'una maqueta que aprobar': { ...FIX, mockup: 'maqueta.html', mockupApproved: 'la persona, en el chat' },
    'sin decir qué hace con los datos': { reason: FIX.reason, allowedFiles: FIX.allowedFiles },
    'un archivo fuera de todo repo': { ...FIX, allowedFiles: ['../suelto.js'] },
  };
  for (const chosen of [false, true]) {
    const w = world();
    if (chosen) choose(w);
    for (const [what, fix] of Object.entries(asks)) assert.notEqual(brake(w, fix), 'none', `${what}, con el modo ${chosen ? 'elegido' : 'sin elegir'}`);
    // el guion tampoco lo abre: la constancia que dejó el freno para el arreglo común no le sirve
    assert.equal(brake(w, FIX), 'none', 'el arreglo común sí');
    assert.notEqual(run(w, asks['una ruta delicada']).status, 0);
    assert.equal(laneOf(w), null);
  }
  // lo que la rama ya cambió cuenta igual, aunque la lista no lo nombre
  const w = world();
  choose(w);
  write(w.dir, HIGH_RISK, 'cambiado\n');
  git(w.dir, 'add', '.');
  git(w.dir, 'commit', '-qm', 'toca lo delicado');
  assert.notEqual(brake(w, FIX), 'none', 'la rama ya cambió algo delicado');
  // y si lo cambia entre el freno y el guion, el guion tampoco abre
  const late = world();
  choose(late);
  assert.equal(brake(late, FIX), 'none');
  write(late.dir, HIGH_RISK, 'cambiado\n');
  assert.notEqual(run(late, FIX).status, 0);
  assert.equal(laneOf(late), null, 'delicado desde que el freno lo miró');
});

test('T2 ElCaminoEntero_UnSoloClick_YLoSensibleSigueCerrado @story-9.21 @ac-8 @ac-20', () => {
  const w = world();
  const first = ask(w, FIX);
  assert.equal(first.decision, 'none', 'no sale el cuadro de la firma');
  assert.equal(first.status, 3, first.stderr);
  assert.match(first.stderr, /Todavía no abrí el arreglo: lo abre el click/);
  assert.equal(laneOf(w), null, 'sin el click no abre');
  const box = boxOf(first);
  assert.match(box.question, /el listado muestra el nombre entero/, 'el cuadro dice qué arreglo se abre');
  // repetir sin la respuesta tampoco abre
  assert.equal(ask(w, FIX).status, 3);
  assert.equal(laneOf(w), null);

  click(w, box.question, 'Cambio chico');
  const second = ask(w, FIX);
  assert.equal(second.decision, 'none');
  assert.equal(second.status, 0, second.stderr);
  const lane = laneOf(w);
  assert.deepEqual([lane.via, lane.porElModo, lane.maxFiles, lane.workMode.id], ['avisado', true, 8, 'small-change']);
  assert.ok(io.adhocFirmado(w.state, SID, lane), 'el portón lo toma como abierto');
  assert.deepEqual(signed(w).map((r) => [r.name, r.via, r.destino]), [['adhoc-lane-signed', 'click', SID]], 'queda en el registro de firmas, por el click de la persona');
  assert.equal(choices(w).length, 1);
  assert.match(second.stderr, /firmas: ninguna aparte: lo abrió el click con que se eligió el modo/);
  assert.doesNotMatch(second.stderr, /— cuadro: /);
  assert.ok(WMC.prLine({ repo: w.dir, casa: w.home }).lines.includes('Firmas que este modo no pidió: 1 (abrir el arreglo sin historia)'));

  // con ese arreglo abierto, un archivo sensible: ni editarlo, ni por consola, ni guardarlo, ni sumarlo a la lista sin su cuadro
  assert.equal(edit(w, 'src/a.js').action, 'pass');
  assert.equal(edit(w, SENSITIVE).kind, 'adhoc-sensitive');
  assert.ok(byShell(w, `echo y > ${SENSITIVE}`), 'por consola');
  write(w.dir, SENSITIVE, 'y\n');
  git(w.dir, 'add', '.');
  assert.match(save(w), /sensible/);
  const more = { ...FIX, allowedFiles: ['src/a.js', SENSITIVE] };
  assert.notEqual(brake(w, more), 'none');
  assert.notEqual(run(w, more).status, 0);
  assert.deepEqual(laneOf(w).allowedFiles, lane.allowedFiles);
});

test('T3a Freno_Editar_LoTrataComoDelegado @story-9.21 @ac-8', () => {
  const w = opened();
  assert.equal(edit(w, 'src/a.js').action, 'pass');
  const kinds = () => [SENSITIVE, 'src/b.js', HIGH_RISK].map((f) => [edit(w, f).action, edit(w, f).kind]);
  const closed = [['block', 'adhoc-sensitive'], ['block', 'adhoc-out-of-list'], ['block', 'adhoc-out-of-list']];
  assert.deepEqual(kinds(), closed);
  // con el portón del repo apagado, lo que abrió una persona viendo la lista pasa; esto no
  write(w.dir, '.tycon/advisors.yaml', 'pipeline:\n  story_gate: false\n');
  git(w.dir, 'add', '.');
  git(w.dir, 'commit', '-qm', 'el portón apagado');
  assert.deepEqual(kinds(), closed);
  fs.writeFileSync(laneFile(w), JSON.stringify({ ...laneOf(w), via: 'click' }));
  assert.equal(edit(w, 'src/b.js').action, 'pass', 'la misma lista, vista por una persona');
});

test('T3b Freno_Consola_LoTrataComoDelegado @story-9.21 @ac-8', () => {
  const w = opened();
  assert.equal(byShell(w, 'echo y > src/a.js'), null);
  for (const f of [SENSITIVE, 'src/b.js', HIGH_RISK]) assert.ok(byShell(w, `echo y > ${f}`), f);
});

test('T3c Freno_Guardar_LoTrataComoDelegado @story-9.21 @ac-8', () => {
  const w = opened();
  for (const [f, says] of [[SENSITIVE, /sensible/], ['src/b.js', /lista/], [HIGH_RISK, /lista/]]) {
    write(w.dir, f, 'y\n');
    git(w.dir, 'add', f);
    assert.match(save(w), says, f);
    git(w.dir, 'restore', '--staged', '--worktree', f);
  }
});

test('T3d Freno_LaLista_LoComunCreceYLoDelicadoPideSuCuadro @story-9.21 @ac-8', () => {
  const w = opened();
  const grown = ask(w, { ...FIX, allowedFiles: ['src/a.js', 'src/b.js'] });
  assert.equal(grown.status, 0, `${grown.decision} ${grown.stderr}`);
  assert.equal(laneOf(w).allowedFiles.length, 2);
  assert.equal(choices(w).length, 1, 'no vuelve a preguntar el modo');
  assert.equal(signed(w).length, 1, 'sigue con la firma que tiene: agrandar no es otro click');
  assert.ok(io.adhocFirmado(w.state, SID, laneOf(w)));
  assert.deepEqual(laneOf(w).ampliaciones.map((x) => x.agregados), [['src/b.js']]);
  // la lista nueva contiene la abierta: cambiar un archivo por otro es otro arreglo
  const swapped = { ...FIX, allowedFiles: ['src/a.js', 'src/c.js'] };
  assert.notEqual(brake(w, swapped), 'none', 'cambia un archivo por otro');
  for (const f of [SENSITIVE, HIGH_RISK]) {
    const more = { ...FIX, allowedFiles: ['src/a.js', 'src/b.js', f] };
    assert.notEqual(brake(w, more), 'none', f);
    assert.notEqual(run(w, more).status, 0, f);
    assert.equal(laneOf(w).allowedFiles.length, 2, f);
  }
  // la elección que lo abrió ya no está en la rama (entró a la base, o se borró): vuelve a mostrar el cuadro, y no se traba
  for (const f of choices(w)) fs.rmSync(path.join(w.dir, '.tycon', 'work-mode-choices', f));
  const again = ask(w, FIX);
  assert.equal(again.status, 3, `${again.decision} ${again.stderr}`);
  click(w, boxOf(again).question, 'Cambio chico');
  assert.equal(ask(w, FIX).status, 0);
});

test('T4 UnClick_UnArreglo_ElSegundoDeLaRamaPideSuCuadro @story-9.21 @ac-8', () => {
  const w = opened();
  const other = { ...FIX, reason: 'el botón de guardar queda gris', allowedFiles: ['src/b.js'] };
  assert.notEqual(brake(w, other), 'none', 'otro arreglo, con el mismo click');
  assert.notEqual(run(w, other).status, 0);
  assert.equal(laneOf(w).reason, FIX.reason);
  const grown = { ...FIX, allowedFiles: ['src/a.js', 'src/b.js'] };
  assert.notEqual(brake(w, { ...grown, reason: other.reason }), 'none', 'otro arreglo, aunque su lista contenga la abierta');
  // el que abrió una firma sigue con firma: el click del modo no lo agranda
  const lane = laneOf(w);
  fs.writeFileSync(laneFile(w), JSON.stringify({ ...lane, via: 'click', porElModo: undefined }));
  assert.notEqual(brake(w, grown), 'none', 'lo abrió una firma');
  fs.writeFileSync(laneFile(w), JSON.stringify(lane));
  // cambiarle el modo (`choose`) al arreglo abierto deja seguir con él, y no abre otro
  choose(w, { name: 'Urgencia', fix: null });
  assert.equal(laneOf(w).workMode.id, 'urgent');
  assert.equal(brake(w, FIX), 'none', 'el mismo arreglo, abierto');
  assert.notEqual(brake(w, other), 'none', 'el modo que se eligió para el arreglo abierto');
  // cerrado, el click ya se usó: ni el mismo motivo lo vuelve a abrir
  fs.rmSync(laneFile(w));
  assert.notEqual(brake(w, FIX), 'none', 'el mismo motivo, con el arreglo cerrado');
  assert.notEqual(brake(w, { ...FIX, allowedFiles: ['src/b.js'] }), 'none', 'el mismo motivo, con otros archivos');
  // otro click, en el cuadro que nombra el segundo, lo abre
  choose(w, { fix: other.reason });
  assert.notEqual(brake(w, FIX), 'none', 'ese click nombra el otro arreglo');
  const r = ask(w, other);
  assert.equal(r.status, 0, `${r.decision} ${r.stderr}`);
  assert.equal(laneOf(w).reason, other.reason);
});

test('T4b DosSesiones_ElMismoClick_AbreUnaSola @story-9.21 @ac-8', () => {
  const w = opened();
  const other = { ...FIX, reason: 'el botón de guardar queda gris', allowedFiles: ['src/b.js'] };
  choose(w, { fix: other.reason });
  assert.equal(brake(w, other), 'none');
  // la otra sesión gasta el click después de que el freno soltó éste
  WMC.markOpened({ repo: w.dir, casa: w.home, fix: other.reason });
  assert.throws(() => WMC.markOpened({ repo: w.dir, casa: w.home, fix: other.reason }), /EEXIST/);
  const r = run(w, other);
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /no hace falta otra firma\. Repetí este mismo comando/, 'no hay un cuadro que mostrar');
  assert.equal(laneOf(w).reason, FIX.reason);
  assert.notEqual(brake(w, other), 'none', 'repetido, pide su firma');
});

test('T4c ElCuadroDeLaCoordinadora_AbreElArregloDeSuTarea_UnaVez @story-9.21 @ac-8', (t) => {
  const w = world();
  const p = WMC.proposeModes({ live: true, casa: w.home, sesion: 'coord-1', tasks: [{ task: 'que el listado muestre el nombre', repo: w.dir, mode: 'small-change', why: 'es chico' }] });
  assert.ok(p.ok, p.motivo);
  const open = () => WMC.openChoice({ live: true, casa: w.home, tarea: p.tareas[0].id, coordinadora: 'coord-1', cwd: w.dir });
  const real = guard.coordinadoraDeLaSesion;
  t.after(() => { guard.coordinadoraDeLaSesion = real; });
  guard.coordinadoraDeLaSesion = () => ({ name: 'coord', sid: 'coord-1', duda: false });
  assert.equal(open().ok, false, 'sin el click no hay nada que dejar');
  assert.notEqual(brake(w, FIX), 'none', 'sin el click de la persona');
  click(w, p.cuadros[0].questions[0].question, 'Cambio chico', 'coord-1');
  assert.ok(open().ok);
  const r = ask(w, FIX);
  assert.equal(r.status, 0, `${r.decision} ${r.stderr}`);
  assert.deepEqual([laneOf(w).porElModo, choices(w).length], [true, 1]);
  fs.rmSync(laneFile(w));
  assert.notEqual(brake(w, FIX), 'none', 'ese click ya abrió el suyo');
});

test('T5 LoQueNoAbreElModo_SigueComoHoy @story-9.21 @ac-4 @ac-8', (t) => {
  const asks = (w, why, o) => assert.notEqual(brake(w, FIX, o), 'none', why);
  asks(world(), 'los modos apagados', { on: false });
  {
    const w = world();
    const away = require(path.join(ROOT, 'scripts', 'lib', 'owner-away.js')).set({ estado: w.state, frase: 'me voy a dormir', quien: SID });
    assert.equal(away.codigo, 0, away.motivo);
    asks(w, 'la persona ausente y sin modo elegido');
  }
  {
    const w = world();
    choose(w, { name: 'Mejora', historia: '9.9' });
    asks(w, 'el modo es el de una historia');
  }
  {
    const w = world();
    choose(w, { fix: null });
    asks(w, 'la persona eligió el modo sin ver este arreglo');
  }
  {
    const w = world();
    const r = WMC.record({ live: true, casa: w.home, sesion: SID, repo: w.dir, presencia: { causa: 'owner-away' } });
    assert.equal(r.registro.como, 'sin-persona');
    asks(w, 'el modo no lo eligió una persona');
  }
  {
    const w = world();
    choose(w);
    fs.writeFileSync(path.join(w.state, 'active', `${SID}.json`), JSON.stringify({ sessionId: SID, storyId: '9.9', repoPath: w.dir }));
    asks(w, 'la sesión tiene una ejecución abierta');
  }
  {
    const w = world();
    choose(w);
    asks(w, 'para otra sesión', { args: ' --for-session s2' });
    asks(w, 'en la terminal', { args: ' --terminal' });
  }
  {
    const w = world();
    fs.rmSync(path.join(w.dir, '.git'), { recursive: true });
    asks(w, 'una carpeta que no es un repo: no se puede medir qué toca');
  }
  // una pestaña sin permisos ya lo abre sin cuadro («hecho y avisado»): no espera un click
  assert.equal(brake(world(), FIX, { permission: 'bypassPermissions' }), 'allow');
  // una sesión que abrió la coordinadora: nadie mira su pestaña. Con el modo ya elegido por la persona, abre
  const real = guard.coordinadoraDeLaSesion;
  t.after(() => { guard.coordinadoraDeLaSesion = real; });
  guard.coordinadoraDeLaSesion = () => ({ name: 'coord', sid: 'coord-1', duda: false });
  const w = world();
  asks(w, 'sus preguntas van a la coordinadora');
  choose(w);
  assert.equal(brake(w, FIX), 'none', 'la persona ya eligió');
});

test('T6 ElGuionSolo_SinQueElFrenoVeaElComando_NoAbre @story-9.21 @ac-8', () => {
  const w = world();
  choose(w);
  const alone = run(w, FIX);
  assert.notEqual(alone.status, 0, alone.stderr);
  assert.match(alone.stderr, /la persona no lo aprobó/);
  assert.equal(laneOf(w), null);
  // la constancia es del comando exacto, de su sesión y de una sola vez
  assert.equal(brake(w, FIX), 'none');
  assert.notEqual(run(w, { ...FIX, allowedFiles: ['src/b.js'] }).status, 0, 'otro comando');
  assert.notEqual(run(w, FIX, 's2').status, 0, 'otra sesión');
  assert.equal(run(w, FIX).status, 0);
  fs.rmSync(laneFile(w));
  assert.notEqual(run(w, FIX).status, 0, 'la misma constancia dos veces');
});

test('T7 ElPedido_DiceQueFirmasNoPidioElModo @story-9.21 @ac-20', () => {
  const count = (w) => WMC.prLine({ repo: w.dir, casa: w.home }).lines.filter((l) => l.startsWith('Firmas que este modo no pidió'));
  const w = world();
  choose(w);
  fs.writeFileSync(path.join(w.state, 'gates.log'), '');
  assert.deepEqual(count(w), ['Firmas que este modo no pidió: 0']);
  fs.rmSync(path.join(w.state, 'gates.log'));
  assert.deepEqual(count(w), ['Firmas que este modo no pidió: no medido en esta máquina']);
  assert.equal(ask(w, FIX).status, 0);
  assert.equal(ask(w, { ...FIX, allowedFiles: ['src/a.js', 'src/b.js'] }).status, 0);
  // lo de otra rama no cuenta
  const row = lines(path.join(w.state, 'gates.log')).find((l) => l.name === 'adhoc-opened-by-mode');
  fs.appendFileSync(path.join(w.state, 'gates.log'), `${JSON.stringify({ ...row, rama: 'wt/otra' })}\n`);
  assert.deepEqual(count(w), ['Firmas que este modo no pidió: 1 (abrir el arreglo sin historia)'], 'agrandar la lista no es otro arreglo');
});
