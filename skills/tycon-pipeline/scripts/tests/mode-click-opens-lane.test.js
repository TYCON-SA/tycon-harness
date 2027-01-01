#!/usr/bin/env node
'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * mode-click-opens-lane.test.js — un arreglo común se abre con el click con que la persona elige el modo de trabajo, sin
 * otro cuadro; lo delicado sigue pidiendo su firma (@story-9.21).
 *
 *   T1  un arreglo que toca algo delicado o sensible, también si la rama ya lo cambió, pasa el tope, trae una maqueta o no dice
 *       qué hace con los datos pide su firma, también con el modo ya elegido
 *   T2  el camino entero: sin modo no abre y muestra el cuadro con el motivo; con el click abre, sin firma aparte, y el
 *       pedido lo dice. Con ese arreglo abierto, un archivo sensible no se edita, no se escribe por consola y no se guarda
 *   T3  cada freno trata lo que abrió el click como delegado: editar, escribir por consola, guardar y agrandar la lista
 *   T4  el click abre el arreglo que nombra su cuadro, una vez: ni otro de la rama, ni el mismo motivo después de cerrarlo, ni
 *       dos sesiones a la vez. El click en el cuadro de la coordinadora sólo elige el modo
 *   T5  sigue como hoy con los modos apagados, la persona ausente, el modo de una historia, el que se eligió sin ver el arreglo
 *       o sin una persona, una ejecución abierta, un pedido para otra sesión, una pestaña sin permisos, una sesión cuyas
 *       preguntas van a la coordinadora y en Codex
 *   T6  el guion solo no abre: sin que el freno vea el comando, sigue la firma de siempre
 *   T7  el renglón del pedido: cuántas firmas no pidió el modo, ninguna, o no medido
 *   T8  una prueba en una carpeta delicada, que la lista no nombra, se frena al editarla; un archivo de la lista, nunca
 *   T9  los textos de los frenos dicen que lo abrió el click del modo, y cómo seguir
 *   T10 abre con cualquier modo del cuadro, también elegido desde la lista entera; y si no se pudo abrir, el click no se gasta
 *   T11 las guías lo cuentan
 *   T12 con el modo elegido y sin poder guardarlo, no abre y dice por qué; el mismo click sirve al repetir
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
const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
const guard = require(path.join(ROOT, 'scripts', 'hooks', 'background-question-guard.js'));
const io = require(path.join(SCRIPTS, 'lib', 'story-gate-io.js'));
const gate = require(path.join(SCRIPTS, 'lib', 'story-gate.js'));
const riskPaths = require(path.join(SCRIPTS, 'lib', 'risk-paths.js'));
const saveBrake = require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
const bashGate = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));
const { registrosDe } = require(path.join(ROOT, 'scripts', 'hooks', 'owner-approval-record.js'));
const { arbolDelFreno, conVentana } = require(path.join(ROOT, 'scripts', 'tests', 'lib', 'window-passed.js'));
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
// sensible, pero la medida del camino corto no lo da por delicado: lo que la rama ya cambió se mide con ésa
const SENSITIVE_NOT_GRAVE = 'scripts/lib/pr-messages.js';

/** Un repo de producto en su rama de trabajo, con la casa de la persona al lado. `extra`: otros archivos de su `main`. */
function world({ extra = [] } = {}) {
  const base = tmp('mcl-');
  const origin = path.join(base, 'o.git');
  const dir = path.join(base, 'producto');
  const home = path.join(base, 'casa');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { windowsHide: true });
  execFileSync('git', ['init', '-q', '-b', 'main', dir], { windowsHide: true });
  git(dir, 'remote', 'add', 'origin', origin);
  for (const f of ['README.md', 'src/a.js', 'src/b.js', HIGH_RISK, SENSITIVE, SENSITIVE_NOT_GRAVE, ...extra]) write(dir, f);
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
function brake(w, fix, { on = true, args = '', permission = 'default', event = {}, platform = 'darwin' } = {}) {
  const command = `node ${shellPath(MARKER)} adhoc set '${JSON.stringify(fix)}'${args}`;
  const no = () => ({ ok: false, motivo: null });
  return withModes(() => ow.decidir({
    evento: { session_id: SID, tool_use_id: 'toolu_1', hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: permission, cwd: w.dir, tool_input: { command }, ...event },
    escapes: [], casa: w.home, arbol: arbolDelFreno(), pid: 201, plataforma: platform, delegacion: no, tramite: no, clasificar: () => null, comprobar: () => null,
    aprobador: () => ({ label: 'Lo aprobás vos' }), lista: { arnes: path.join(w.home, 'vacio'), env: {} }, env: {}, topes: { delegado: 5, maximo: 8 },
  }), on).decision;
}
/** El guion, sin ninguna firma dada: lo que no abre el modo se niega. Con `signedByPerson`, ya aprobado en la ventana. */
function run(w, fix, sid = SID, extra = {}, signedByPerson = false) {
  const env = { ...sinLaMaquina(process.env, w.home), CLAUDE_CODE_SESSION_ID: sid, TYCON_TEST_ACCOUNT_HOME: w.home, TYCON_LANE_LLM: '0', TYCON_REPOS_ROOT: path.join(w.home, 'repos'),
    NODE_OPTIONS: [ACCOUNT_STUB, path.join(w.home, 'modes-on.js')].map((f) => `--require "${f.replace(/\\/g, '/')}"`).join(' '), ...extra };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  return spawnSync(process.execPath, [MARKER, 'adhoc', 'set', JSON.stringify(fix)], { cwd: w.dir, encoding: 'utf8', env: signedByPerson ? conVentana(env, { via: 'click' }) : env, windowsHide: true, input: '' });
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
function choose(w, { name = 'Cambio chico', fix = FIX.reason, historia = null, tanda = null } = {}) {
  // `opens`: lo que pide el paso que abre el arreglo con ese click; el que sólo elige el modo no lo pide
  const o = { live: true, casa: w.home, sesion: SID, cambio: 'wt/arreglo', tanda, historia, repo: w.dir, fix, opens: fix !== null };
  click(w, WMC.askFor(o).pregunta, name);
  const r = WMC.record(o);
  assert.ok(r.ok, r.motivo);
}
/** El registro del modo que hay en el repo, y cómo lo reescribiría un agente: con su huella al día, que no es un secreto. */
const recordFile = (w) => path.join(w.dir, '.tycon', 'work-mode-choices', choices(w)[0]);
const record = (w) => JSON.parse(fs.readFileSync(recordFile(w), 'utf8'));
function rewrite(w, reg) {
  const huella = require(path.join(ROOT, 'scripts', 'lib', 'signed-record-approval.js')).huella(reg);
  fs.writeFileSync(recordFile(w), JSON.stringify({ ...reg, cuadro: { ...reg.cuadro, huella } }));
}
/** El arreglo ya abierto por el click del modo. */
function opened() {
  const w = world();
  choose(w);
  const r = ask(w, FIX);
  assert.equal(r.status, 0, `${r.decision} ${r.stderr}`);
  return w;
}
const evaluate = (w, rel) => io.evaluate({ filePath: path.join(w.dir, rel), sessionId: SID, cwd: w.dir, via: 'Edit', stateDir: w.state, installedRoots: [] });
const edit = (w, rel) => evaluate(w, rel).verdict;
const byShell = (w, command) => { const r = bashGate.handle({ session_id: SID, tool_name: 'Bash', hook_event_name: 'PreToolUse', cwd: w.dir, tool_input: { command } }, { stateDir: w.state, home: w.home }); return (r && r.block) || null; };
const save = (w) => { const r = saveBrake.decidir({ command: 'git commit -m x', cwd: w.dir, sid: SID, home: w.home }); return String((r && r.texto) || ''); };

/** Con el portón del repo apagado, lo que abrió una persona viendo la lista pasa; lo que abrió el click del modo, no. */
function gateOff(w) {
  write(w.dir, '.tycon/advisors.yaml', 'pipeline:\n  story_gate: false\n');
  git(w.dir, 'add', '.');
  git(w.dir, 'commit', '-qm', 'el portón apagado');
}

test('T1 LoDelicado_SiguePidiendoSuFirma_ConElModoElegido @story-9.21 @ac-4', (t) => {
  const nine = Array.from({ length: 9 }, (_, i) => `src/n${i}.js`);
  const asks = {
    'una ruta delicada': { ...FIX, allowedFiles: ['src/a.js', HIGH_RISK] },
    'un archivo sensible del arnés': { ...FIX, allowedFiles: [SENSITIVE] },
    'una migración': { ...FIX, allowedFiles: ['db/migrations/001.sql'] },
    'más archivos que el tope': { ...FIX, allowedFiles: nine },
    'un cupo mayor que el tope': { ...FIX, maxFiles: 9 },
    'una maqueta que aprobar': { ...FIX, mockup: 'maqueta.html', mockupApproved: 'la persona, en el chat' },
    'una maqueta sin aprobar': { ...FIX, mockup: 'maqueta.html' },
    'una aprobación sin su maqueta': { ...FIX, mockupApproved: 'la persona, en el chat' },
    'sin decir qué hace con los datos': { reason: FIX.reason, allowedFiles: FIX.allowedFiles },
    'un cambio de datos, que va por historia': { ...FIX, datos: 'cambia' },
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
  // algo sensible ya cambiado y sin guardar, que la medida del camino corto no da por delicado: también pide su firma. Va sin
  // guardar a propósito: lo guardado fuera de la lista lo corta otro control, y esta prueba no mediría nada
  const dirty = world();
  choose(dirty);
  assert.equal(riskPaths.riesgoDeRuta(path.join(dirty.dir, SENSITIVE_NOT_GRAVE), { repo: dirty.dir, carril: 'corto' }).value, false, 'el caso que se mide');
  write(dirty.dir, SENSITIVE_NOT_GRAVE, 'cambiado\n');
  assert.notEqual(brake(dirty, FIX), 'none', 'la rama ya cambió algo sensible');
  const dirtyLate = world();
  choose(dirtyLate);
  assert.equal(brake(dirtyLate, FIX), 'none');
  write(dirtyLate.dir, SENSITIVE_NOT_GRAVE, 'cambiado\n');
  assert.notEqual(run(dirtyLate, FIX).status, 0);
  assert.equal(laneOf(dirtyLate), null, 'sensible desde que el freno lo miró');
  // uno nuevo, sin versionar y que la lista no nombra, no impide abrir: nadie lo va a subir
  const loose = world();
  choose(loose);
  write(loose.dir, 'scripts/lib/owner-window.js', 'nuevo\n');
  assert.equal(brake(loose, FIX), 'none');
  // sin poder medir lo que la rama ya cambió, pide su firma
  const base = require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
  const real = base.medirLoPropio;
  t.after(() => { base.medirLoPropio = real; });
  base.medirLoPropio = (...a) => ({ ...real(...a), fallas: ['git no contesta'] });
  assert.equal(ow.ramaConAlgoSensible([path.join(loose.dir, 'src/a.js')]), true);
  assert.notEqual(brake(loose, FIX), 'none');
});

test('T2 ElCaminoEntero_UnSoloClick_YLoSensibleSigueCerrado @story-9.21 @ac-8 @ac-20 @ac-26', () => {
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
  assert.equal(lines(path.join(w.state, 'adhoc.log')).pop().porElModo, true, 'su renglón dice que lo abrió el modo');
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

test('T3a Freno_Editar_LoTrataComoDelegado @story-9.21 @ac-26', () => {
  const w = opened();
  assert.equal(edit(w, 'src/a.js').action, 'pass');
  const kinds = () => [SENSITIVE, 'src/b.js', HIGH_RISK].map((f) => [edit(w, f).action, edit(w, f).kind]);
  const closed = [['block', 'adhoc-sensitive'], ['block', 'adhoc-out-of-list'], ['block', 'adhoc-out-of-list']];
  assert.deepEqual(kinds(), closed);
  gateOff(w);
  assert.deepEqual(kinds(), closed);
  fs.writeFileSync(laneFile(w), JSON.stringify({ ...laneOf(w), via: 'click' }));
  assert.equal(edit(w, 'src/b.js').action, 'pass', 'la misma lista, vista por una persona');
});

test('T3b Freno_Consola_LoTrataComoDelegado @story-9.21 @ac-26', () => {
  const w = opened();
  for (const gate of ['prendido', 'apagado']) {
    if (gate === 'apagado') gateOff(w);
    assert.equal(byShell(w, 'echo y > src/a.js'), null, `con el portón ${gate}`);
    for (const f of [SENSITIVE, 'src/b.js', HIGH_RISK]) assert.ok(byShell(w, `echo y > ${f}`), `${f}, con el portón ${gate}`);
  }
});

test('T3c Freno_Guardar_LoTrataComoDelegado @story-9.21 @ac-26', () => {
  const w = opened();
  for (const gate of ['prendido', 'apagado']) {
    if (gate === 'apagado') gateOff(w);
    for (const [f, says] of [[SENSITIVE, /sensible/], ['src/b.js', /lista/], [HIGH_RISK, /lista/]]) {
      write(w.dir, f, 'y\n');
      git(w.dir, 'add', f);
      const text = save(w);
      assert.match(text, says, `${f}, con el portón ${gate}`);
      assert.ok(text.includes(path.normalize(f)), `${f}, con el portón ${gate}: lo nombra`);
      git(w.dir, 'restore', '--staged', '--worktree', f);
    }
  }
});

test('T3d Freno_LaLista_LoComunCreceYLoDelicadoPideSuCuadro @story-9.21 @ac-25', () => {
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
  // el que tomó otra sesión conserva su firma al sumarle un archivo
  const taken = opened();
  assert.equal(require(path.join(SCRIPTS, 'lib', 'adhoc-take.js')).tomarTrabajo({ stateDir: taken.state, propio: 's2', viejo: SID, via: 'cadena' }).codigo, 0);
  const more = { ...FIX, allowedFiles: ['src/a.js', 'src/b.js'] };
  assert.equal(brake(taken, more, { event: { session_id: 's2' } }), 'none');
  assert.equal(run(taken, more, 's2').status, 0);
  const lane2 = JSON.parse(fs.readFileSync(path.join(taken.state, 'adhoc', 's2.json'), 'utf8'));
  assert.equal(lane2.allowedFiles.length, 2);
  assert.ok(io.adhocFirmado(taken.state, 's2', lane2), 'sigue con la firma de la sesión que lo abrió');
  // sin su firma en el registro no crece
  const lane = laneOf(w);
  fs.writeFileSync(laneFile(w), JSON.stringify({ ...lane, firmadaEn: '2020-01-01T00:00:00.000Z' }));
  assert.notEqual(brake(w, { ...FIX, allowedFiles: ['src/a.js', 'src/b.js', 'src/c.js'] }), 'none', 'un carril sin firma vigente');
  fs.writeFileSync(laneFile(w), JSON.stringify(lane));
  // hasta el tope, sin otro click; pasarlo es otra firma
  const upTo = (n) => ({ ...FIX, allowedFiles: ['src/a.js', 'src/b.js', ...Array.from({ length: n - 2 }, (_, i) => `src/n${i}.js`)] });
  assert.equal(brake(w, upTo(8)), 'none', 'ocho archivos');
  assert.notEqual(brake(w, upTo(9)), 'none', 'nueve');
  // la elección que lo abrió ya no está en la rama (entró a la base, o se borró): vuelve a mostrar el cuadro, y no se traba
  for (const f of choices(w)) fs.rmSync(path.join(w.dir, '.tycon', 'work-mode-choices', f));
  const again = ask(w, FIX);
  assert.equal(again.status, 3, `${again.decision} ${again.stderr}`);
  click(w, boxOf(again).question, 'Cambio chico');
  assert.equal(ask(w, FIX).status, 0);
});

test('T4 UnClick_UnArreglo_ElSegundoDeLaRamaPideSuCuadro @story-9.21 @ac-25', () => {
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
  const after = ask(w, grown);
  assert.equal(after.status, 0, `sumarle un archivo común: ${after.decision} ${after.stderr}`);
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

test('T4 ElRegistroReescrito_NoDevuelveElClick @story-9.21 @ac-25', () => {
  // el registro de la elección está en el repo y se puede reescribir: lo gastado es el click, no el archivo
  const w = opened();
  fs.rmSync(laneFile(w));
  const original = record(w);
  // otro click de la misma pregunta que nadie gastó: la persona contestó el cuadro dos veces
  click(w, oa.leerSesion(w.home, SID).find((r) => r.id === original.cuadro.aprobacion).pregunta, original.nombre);
  const spare = oa.leerSesion(w.home, SID).pop();
  assert.notEqual(spare.id, original.cuadro.aprobacion);
  const versions = {
    'como quedó': original,
    'con las claves en otro orden': Object.fromEntries(Object.entries(original).reverse()),
    'con otra nota': { ...original, nota: 'otra' },
    'con otra hora': { ...original, en: new Date(Date.parse(original.en) + 1000).toISOString() },
    'nombrando el otro click': { ...original, cuadro: { ...original.cuadro, aprobacion: spare.id, aprobada_en: spare.ts } },
  };
  for (const [what, reg] of Object.entries(versions)) {
    rewrite(w, reg);
    assert.ok(WMC.read({ repo: w.dir, casa: w.home }).vigente, `${what}: el registro vale`);
    assert.notEqual(brake(w, FIX), 'none', what);
  }
});

test('T4 ElModoDelRegistro_EsElDelClickQueAbre @story-9.21 @ac-25', () => {
  // la persona contestó el mismo cuadro dos veces, y vale lo último: con el registro llevado al otro click, no abre con ese modo
  const w = world();
  choose(w, { name: 'Urgencia' });
  const old = record(w);
  choose(w, { name: 'Funcionalidad nueva' });
  assert.equal(brake(w, FIX), 'none');
  for (const f of choices(w)) if (JSON.parse(fs.readFileSync(path.join(w.dir, '.tycon', 'work-mode-choices', f), 'utf8')).modo !== old.modo) fs.rmSync(path.join(w.dir, '.tycon', 'work-mode-choices', f));
  assert.equal(WMC.read({ repo: w.dir, casa: w.home }).vigente.modo, 'urgent', 'el registro viejo vale');
  assert.notEqual(brake(w, FIX), 'none');
  // y elegir después el modo sin abrir borra el permiso anterior: volver al registro viejo no lo trae de vuelta
  const v = world();
  choose(v, { name: 'Urgencia' });
  const first = record(v);
  assert.equal(brake(v, FIX), 'none');
  choose(v, { name: 'Funcionalidad nueva', fix: null });
  for (const f of choices(v)) if (JSON.parse(fs.readFileSync(path.join(v.dir, '.tycon', 'work-mode-choices', f), 'utf8')).modo !== first.modo) fs.rmSync(path.join(v.dir, '.tycon', 'work-mode-choices', f));
  assert.equal(WMC.read({ repo: v.dir, casa: v.home }).vigente.modo, 'urgent', 'el registro viejo vale');
  assert.notEqual(brake(v, FIX), 'none');
});

test('T4 ElClickDeUnaRama_NoAbreEnOtra @story-9.21 @ac-25', () => {
  const w = world();
  choose(w);
  assert.equal(brake(w, FIX), 'none', 'en la suya, sí');
  git(w.dir, 'add', '.');
  git(w.dir, 'commit', '-qm', 'el modo');
  git(w.dir, 'switch', '-q', '-c', 'wt/otra', 'main');
  // en la otra no hay modo elegido: muestra el cuadro, y no abre
  const other = ask(w, FIX);
  assert.equal(other.status, 3, other.stderr);
  assert.match(boxOf(other).question, /el cambio wt\/otra\?/);
  // ni llevando el registro y diciendo que es de ésta
  git(w.dir, 'checkout', '-q', 'wt/arreglo', '--', '.tycon/work-mode-choices');
  rewrite(w, { ...record(w), cambio: 'wt/otra' });
  assert.ok(WMC.read({ repo: w.dir, casa: w.home }).vigente, 'el registro reescrito vale');
  assert.notEqual(brake(w, FIX), 'none');
  assert.notEqual(run(w, FIX).status, 0);
  assert.equal(laneOf(w), null);
});

test('T4 ElClickDelModoDeUnArregloFirmado_NoAbreOtro @story-9.21 @ac-25', () => {
  const delicate = { ...FIX, allowedFiles: ['src/a.js', HIGH_RISK] };
  for (const closed of [false, true]) {
    const when = closed ? 'con el firmado ya cerrado' : 'con el firmado abierto';
    const w = world();
    // la persona firma lo delicado viendo la lista, y después elige el modo en el cuadro que sale
    assert.notEqual(brake(w, delicate), 'none');
    const signedOpen = run(w, delicate, SID, {}, true);
    assert.equal(signedOpen.status, 0, signedOpen.stderr);
    click(w, boxOf(signedOpen).question, 'Cambio chico');
    const withMode = ask(w, delicate);
    assert.equal(withMode.status, 0, withMode.stderr);
    assert.deepEqual([laneOf(w).via, laneOf(w).workMode.id], ['click', 'small-change']);
    if (closed) fs.rmSync(laneFile(w));
    // ese click fue para el arreglo firmado: ni abre otro ni le cambia la lista
    const other = { ...FIX, allowedFiles: ['src/b.js'] };
    assert.notEqual(brake(w, other), 'none', when);
    assert.notEqual(run(w, other).status, 0, when);
    assert.deepEqual(closed ? laneOf(w) : laneOf(w).allowedFiles.length, closed ? null : 2, when);
  }
});

test('T4 ElClickDelCuadroDeUnaFirma_SinRegistrar_NoAbreOtro @story-9.21 @ac-25', () => {
  const delicate = { ...FIX, allowedFiles: ['src/a.js', HIGH_RISK] };
  const other = { ...FIX, allowedFiles: ['src/b.js'] };
  for (const [signed, closed] of [[delicate, false], [delicate, true], [FIX, false]]) {
    const when = `${signed.allowedFiles.join(' ')}, ${closed ? 'cerrado' : 'abierto'}`;
    const w = world();
    const first = run(w, signed, SID, {}, true);
    assert.equal(first.status, 0, first.stderr);
    click(w, boxOf(first).question, 'Cambio chico');
    if (closed) fs.rmSync(laneFile(w));
    const before = laneOf(w);
    // el mismo motivo con otra lista, antes de repetir el comando firmado: ese click no es para abrir
    const r = ask(w, other);
    assert.notEqual(r.status, 0, `${when}: ${r.decision} ${r.stderr}`);
    assert.deepEqual(laneOf(w), before, when);
    // y sigue valiendo para lo que se preguntó: el modo del arreglo firmado
    if (closed) continue;
    const withMode = ask(w, signed);
    assert.equal(withMode.status, 0, `${when}: ${withMode.decision} ${withMode.stderr}`);
    assert.deepEqual([laneOf(w).via, laneOf(w).porElModo, laneOf(w).workMode.id], ['click', undefined, 'small-change'], when);
  }
});

test('T4 ElegirElModoDeUnaHistoria_BorraElPermisoAnterior @story-9.21 @ac-25', () => {
  const w = world();
  choose(w);
  const dir = path.join(w.dir, '.tycon', 'work-mode-choices');
  const [old] = choices(w);
  assert.equal(brake(w, FIX), 'none');
  choose(w, { name: 'Mejora', historia: '9.9', fix: null });
  for (const f of choices(w)) if (f !== old) fs.rmSync(path.join(dir, f));
  assert.equal(WMC.read({ repo: w.dir, casa: w.home }).vigente.modo, 'small-change', 'el registro viejo vale');
  assert.notEqual(brake(w, FIX), 'none', 'volver al registro viejo no trae el permiso de vuelta');
});

test('T4 ElMotivo_EsElDelCuadroEntero@story-9.21 @ac-25', () => {
  const w = world();
  choose(w, { fix: 'el listado». Y el botón' });
  assert.notEqual(brake(w, { ...FIX, reason: 'el listado' }), 'none', 'el comienzo del motivo no es el motivo');
  assert.equal(brake(w, { ...FIX, reason: 'el listado». Y el botón' }), 'none');
});

test('T4 ElModoDeUnaHistoria_NoAgrandaElArregloAbierto @story-9.21 @ac-4 @ac-25', () => {
  const w = opened();
  const grown = { ...FIX, allowedFiles: ['src/a.js', 'src/b.js'] };
  assert.equal(brake(w, grown), 'none', 'con el modo del arreglo, crece');
  choose(w, { name: 'Mejora', historia: '9.9', fix: null });
  assert.notEqual(brake(w, grown), 'none', 'la rama ya lleva el modo de una historia');
  assert.notEqual(run(w, grown).status, 0);
  assert.equal(laneOf(w).allowedFiles.length, 1);
});

test('T4 ElModoDeUnaTanda_NoCuentaParaElArreglo @story-9.21 @ac-8 @ac-25', () => {
  // el de una tanda es de su historia: el arreglo sigue sin modo, y se le pregunta el suyo
  const w = world();
  choose(w, { name: 'Mejora', tanda: '1', fix: null });
  const first = ask(w, FIX);
  assert.equal(first.status, 3, `${first.decision} ${first.stderr}`);
  click(w, boxOf(first).question, 'Cambio chico');
  const second = ask(w, FIX);
  assert.equal(second.status, 0, `${second.decision} ${second.stderr}`);
  assert.equal(laneOf(w).workMode.id, 'small-change');
});

test('T4b DosSesiones_ElMismoClick_AbreUnaSola @story-9.21 @ac-25', () => {
  const w = opened();
  const other = { ...FIX, reason: 'el botón de guardar queda gris', allowedFiles: ['src/b.js'] };
  choose(w, { fix: other.reason });
  assert.equal(brake(w, other), 'none');
  assert.notEqual(brake(w, other, { event: { session_id: 's2' } }), 'none', 'el click es de la sesión que mostró el cuadro');
  // la otra sesión gasta el click después de que el freno soltó éste
  assert.throws(() => WMC.markOpened({ repo: w.dir, casa: w.home, sesion: 's2', fix: other.reason }), /ya no está/, 'el click de otra sesión no se gasta');
  WMC.markOpened({ repo: w.dir, casa: w.home, sesion: SID, fix: other.reason });
  assert.throws(() => WMC.markOpened({ repo: w.dir, casa: w.home, sesion: SID, fix: other.reason }), /EEXIST/);
  const r = run(w, other);
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /Repetí este mismo comando/, 'no hay un cuadro que mostrar');
  assert.match(r.stderr, /--terminal/, 'y si se repite, cómo lo abre la persona');
  assert.doesNotMatch(r.stderr, /no hace falta otra firma/, 'al repetir sí la pide');
  assert.equal(laneOf(w).reason, FIX.reason);
  assert.notEqual(brake(w, other), 'none', 'repetido, pide su firma');
});

test('T4c ElCuadroDeLaCoordinadora_EligeElModo_YNoAbreElArreglo @story-9.21 @ac-4', (t) => {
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
  // ese click sólo elige el modo: el arreglo pide su cuadro con la lista, y nadie vuelve a preguntar el modo. Antes de que la
  // sesión lo registre y después; y también si las preguntas de la sesión no van a la coordinadora
  const asksForItsBox = (when) => {
    for (const own of [false, true]) {
      guard.coordinadoraDeLaSesion = own ? () => null : () => ({ name: 'coord', sid: 'coord-1', duda: false });
      assert.notEqual(brake(w, FIX), 'none', `${when}, ${own ? 'en una pestaña de la persona' : 'con coordinadora'}`);
    }
    assert.equal(withModes(() => WMC.modeOpens({ repo: w.dir, casa: w.home, sesion: SID, fix: FIX.reason })), null, `${when}: ni abre ni falta elegir`);
    const alone = run(w, FIX);
    assert.notEqual(alone.status, 0);
    assert.doesNotMatch(alone.stderr, /— cuadro: /, `${when}: no pregunta el modo otra vez`);
    assert.equal(laneOf(w), null);
  };
  asksForItsBox('sin registrar');
  const r = WMC.record({ live: true, casa: w.home, sesion: SID, cambio: 'wt/arreglo', tanda: null, historia: null, repo: w.dir });
  assert.ok(r.ok, r.motivo);
  assert.deepEqual([r.registro.como, r.registro.modo, choices(w).length], ['propuesta', 'small-change', 1]);
  asksForItsBox('registrado');
});

test('T4c LaEleccionDeLaCoordinadoraQueNoValeAca_NoTapaElCuadro @story-9.21 @ac-4 @ac-8', () => {
  /** La coordinadora propuso el modo, la persona lo eligió en su cuadro, y quedó dejado para la carpeta de `w`. */
  const left = (w, later = 0) => {
    const p = WMC.proposeModes({ live: true, casa: w.home, sesion: 'coord-1', tasks: [{ task: 'que el listado muestre el nombre', repo: w.dir, mode: 'small-change', why: 'es chico' }] });
    assert.ok(p.ok, p.motivo);
    click(w, p.cuadros[0].questions[0].question, 'Cambio chico', 'coord-1');
    const at = Date.parse(oa.leerSesion(w.home, 'coord-1').pop().ts) + later;
    const leave = (cwd) => {
      const r = WMC.openChoice({ live: true, casa: w.home, tarea: p.tareas[0].id, coordinadora: 'coord-1', cwd, ahora: at });
      assert.ok(r.ok, r.motivo);
    };
    leave(w.dir);
    return leave;
  };
  {
    // la carpeta pasó a una rama que ya estaba: lo elegido es de la otra
    const w = world();
    git(w.dir, 'branch', 'wt/otra', 'main');
    left(w, 5000);
    assert.notEqual(brake(w, FIX), 'none', 'en su rama, sólo elige el modo');
    git(w.dir, 'switch', '-q', 'wt/otra');
    const r = ask(w, FIX);
    assert.equal(r.status, 3, `${r.decision} ${r.stderr}`);
    assert.match(boxOf(r).question, /el cambio wt\/otra\?/);
  }
  {
    // la misma tarea dejada en dos carpetas: la otra ya gastó ese click, y acá nadie eligió
    const w = world();
    const leave = left(w);
    const twin = path.join(path.dirname(w.dir), 'gemela');
    git(w.dir, 'worktree', 'add', '-q', '-b', 'wt/gemela', twin, 'main');
    leave(twin);
    assert.notEqual(brake(w, FIX), 'none', 'sin gastar, elige el modo');
    const used = WMC.record({ live: true, casa: w.home, sesion: 's2', cambio: 'wt/gemela', tanda: null, historia: null, repo: twin });
    assert.ok(used.ok, used.motivo);
    assert.equal(used.registro.como, 'propuesta');
    const r = ask(w, FIX);
    assert.equal(r.status, 3, `${r.decision} ${r.stderr}`);
    assert.match(boxOf(r).question, /el cambio wt\/arreglo\?/);
  }
});

test('T5 LoQueNoAbreElModo_SigueComoHoy @story-9.21 @ac-4', (t) => {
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
    asks(w, 'nombrando la propia', { args: ` --for-session ${SID}` });
    asks(w, 'en la terminal', { args: ' --terminal' });
    // en Windows no la frena antes otra regla: la firma va en su ventana, que es lo que se pidió
    assert.equal(brake(w, FIX, { platform: 'win32' }), 'none', 'en Windows, sin --terminal');
    asks(w, 'en la terminal, en Windows', { args: ' --terminal', platform: 'win32' });
  }
  {
    const w = world();
    fs.rmSync(path.join(w.dir, '.git'), { recursive: true });
    asks(w, 'una carpeta que no es un repo: no se puede medir qué toca');
  }
  {
    // en Codex no hay cuadro: la firma va desde el principio, y nadie promete que no hace falta
    const w = world();
    const codex = { event: { turn_id: 'turno-1' } };
    asks(w, 'en Codex, con el modo sin elegir', codex);
    const alone = run(w, FIX, SID, { CLAUDE_CODE_SESSION_ID: undefined, CODEX_SESSION_ID: SID });
    assert.notEqual(alone.status, 0);
    assert.doesNotMatch(alone.stderr, /no hace falta otra firma/);
    // elegido en la terminal de la persona, que es como se elige en Codex
    const o = { live: true, casa: w.home, sesion: SID, cambio: 'wt/arreglo', tanda: null, historia: null, repo: w.dir, fix: FIX.reason };
    const signed = require(path.join(ROOT, 'scripts', 'lib', 'harness' + '-sign.js')).workMode({ casa: w.home, session: SID, seal: WMC.askFor(o).sello, live: true, signer: 'el-dev',
      tty: { windows: false, hay: () => true, preguntar: () => '1' }, origen: () => ({ ok: true }) });
    assert.equal(signed.code, 0, signed.lines.join('\n'));
    assert.equal(WMC.record(o).registro.como, 'terminal');
    asks(w, 'en Codex, con el modo elegido en la terminal', codex);
  }
  {
    // un solo modo activo: no hay nada que elegir
    const w = world();
    const real = WM.readModes;
    t.after(() => { WM.readModes = real; });
    WM.readModes = (...a) => { const m = real(...a); return { ...m, active: [m.default] }; };
    asks(w, 'con un solo modo activo');
    WM.readModes = real;
    assert.equal(brake(w, FIX), 'none', 'con los de siempre, sí');
  }
  {
    // la carpeta del registro no se deja leer: pide la firma, en vez de mandar a repetir un comando que no va a abrir
    const w = world();
    write(w.dir, '.tycon/work-mode-choices', 'no es una carpeta\n');
    asks(w, 'con el registro del modo ilegible');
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

test('T6 ElGuionSolo_SinQueElFrenoVeaElComando_NoAbre @story-9.21 @ac-26', () => {
  const w = world();
  choose(w);
  const alone = run(w, FIX);
  assert.notEqual(alone.status, 0, alone.stderr);
  assert.match(alone.stderr, /la persona no lo aprobó/);
  assert.equal(laneOf(w), null);
  // la constancia es del comando exacto, de su sesión y de una sola vez; la del arreglo de un rojo de CI no sirve
  assert.equal(brake(w, FIX), 'none');
  const seen = path.join(w.state, 'owner-window', 'rojo-propio', `${SID}.json`);
  fs.writeFileSync(seen, JSON.stringify({ ...JSON.parse(fs.readFileSync(seen, 'utf8')), firma: 'ci-red' }));
  assert.notEqual(run(w, FIX).status, 0, 'la constancia de otra firma');
  assert.equal(brake(w, FIX), 'none');
  assert.notEqual(run(w, FIX, SID, { [ow.PRECHEQUEO]: '1' }).status, 3, 'el chequeo previo al cuadro no abre ni pregunta');
  assert.equal(laneOf(w), null);
  assert.equal(brake(w, FIX), 'none');
  assert.notEqual(run(w, { ...FIX, allowedFiles: ['src/b.js'] }).status, 0, 'otro comando');
  assert.notEqual(run(w, FIX, 's2').status, 0, 'otra sesión');
  assert.equal(run(w, FIX).status, 0);
  fs.rmSync(laneFile(w));
  assert.notEqual(run(w, FIX).status, 0, 'la misma constancia dos veces');
  // pasar el tope es otra firma: el click del modo no la reemplaza, tampoco con una constancia de ella
  const over = { ...FIX, maxFiles: 9 };
  const OVER_CAP = require(path.join(ROOT, 'scripts', 'lib', 'signatures.js')).SOBRE_CUPO;
  assert.equal(OVER_CAP, 'adhoc-lane:sobre-cupo');
  const other = world();
  choose(other);
  ow.anotarRojoPropio(other.state, { firma: OVER_CAP, sesion: SID, comando: 'adhoc set', palabras: [MARKER, 'adhoc', 'set', JSON.stringify(over)], cwd: other.dir });
  const beyond = run(other, over);
  assert.notEqual(beyond.status, 0, beyond.stderr);
  assert.match(beyond.stderr, /la persona no lo aprobó/);
  assert.equal(laneOf(other), null);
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
  const row = lines(path.join(w.state, 'gates.log')).find((l) => l.name === 'adhoc-opened-by-mode');
  // lo de otra rama no cuenta, ni lo de otro repo
  for (const other of [{ rama: 'wt/otra' }, { repo: path.dirname(w.dir) }]) fs.appendFileSync(path.join(w.state, 'gates.log'), `${JSON.stringify({ ...row, ...other })}\n`);
  assert.deepEqual(count(w), ['Firmas que este modo no pidió: 1 (abrir el arreglo sin historia)'], 'agrandar la lista no es otro arreglo');
  // el segundo, con su propio click, sí
  const second = { ...FIX, reason: 'el botón de guardar queda gris', allowedFiles: ['src/b.js'] };
  choose(w, { fix: second.reason });
  assert.equal(ask(w, second).status, 0);
  assert.deepEqual(count(w), ['Firmas que este modo no pidió: 2 (abrir el arreglo sin historia)']);
});

test('T8 PruebaEnCarpetaDelicada_FrenaAlEditar @story-9.21 @ac-23', (t) => {
  const DELICATE_TEST = 'tests/auth/a.test.js';
  const w = world({ extra: ['db/suelta.sql'] });
  choose(w);
  const r = ask(w, FIX);
  assert.equal(r.status, 0, `${r.decision} ${r.stderr}`);
  // la prueba de un archivo de la lista pasa sin que la lista la nombre; en una carpeta delicada, no
  assert.deepEqual([edit(w, DELICATE_TEST).action, edit(w, DELICATE_TEST).kind], ['block', 'adhoc-high-risk']);
  assert.ok(byShell(w, `echo y > ${DELICATE_TEST}`), 'por consola');
  assert.equal(edit(w, 'tests/a.test.js').action, 'pass');
  assert.equal(byShell(w, 'echo y > tests/a.test.js'), null);
  // un archivo de la lista no se vuelve a medir: ni cuando empieza a nombrar un .sql del repo, que con la medida del camino
  // corto es riesgo alto
  assert.equal(edit(w, 'src/a.js').action, 'pass');
  write(w.dir, 'src/a.js', "load('db/suelta.sql');\n");
  assert.equal(riskPaths.riesgoDeRuta(path.join(w.dir, 'src/a.js'), { repo: w.dir, carril: 'corto' }).value, true, 'el caso que se mide');
  assert.equal(edit(w, 'src/a.js').action, 'pass', 'la segunda edición');
  // y una prueba común que lo nombra, tampoco
  write(w.dir, 'tests/a.test.js', "load('db/suelta.sql');\n");
  assert.equal(edit(w, 'tests/a.test.js').action, 'pass');
  // sin poder calcular el riesgo de esa prueba, se frena; el archivo de la lista sigue pasando
  const real = riskPaths.riesgoDeRuta;
  t.after(() => { riskPaths.riesgoDeRuta = real; });
  riskPaths.riesgoDeRuta = () => { throw new Error('no se puede leer'); };
  assert.equal(edit(w, 'tests/a.test.js').kind, 'adhoc-high-risk');
  assert.equal(edit(w, 'src/a.js').action, 'pass');
  riskPaths.riesgoDeRuta = real;
  // el «hecho y avisado» que no abrió el modo no cambia: pasa, y sin pagar la medida del riesgo en cada edición
  fs.writeFileSync(laneFile(w), JSON.stringify({ ...laneOf(w), porElModo: undefined }));
  let measured = 0;
  riskPaths.riesgoDeRuta = (...a) => { measured += 1; return real(...a); };
  assert.equal(edit(w, DELICATE_TEST).action, 'pass');
  assert.equal(measured, 0);
});

test('T9 LosFrenos_DicenQueLoAbrioElClickDelModo @story-9.21 @ac-24', () => {
  const OPENED_BY = /lo abrió el click con que se eligió el modo/;
  const w = opened();
  const byMode = (text, what) => {
    assert.match(text, OPENED_BY, what);
    assert.match(text, /adhoc set/, `${what}: dice cómo seguir`);
    assert.doesNotMatch(text, /coordinadora|delega/, what);
  };
  byMode(evaluate(w, SENSITIVE).message, 'lo sensible, al editar');
  byMode(evaluate(w, 'tests/auth/a.test.js').message, 'el riesgo alto, al editar en un producto');
  const highRisk = { kind: 'adhoc-high-risk', regla: 'rutas-sensibles', archivo: 'tests/auth/a.test.js' };
  byMode(gate.blockMessage({ ...highRisk, porElModo: true }, { filePath: 'tests/auth/a.test.js', harness: true }), 'el riesgo alto, al editar en el arnés');
  assert.notEqual(brake(w, { ...FIX, allowedFiles: ['src/a.js', 'tests/auth/a.test.js'] }), 'none', 'el comando que dice el texto muestra el cuadro');
  // el riesgo alto al guardar dice lo mismo que en uno que no abrió el modo: qué revisión pide
  write(w.dir, 'tests/auth/a.test.js');
  git(w.dir, 'add', '.');
  const lane = laneOf(w);
  const highRiskSave = save(w);
  assert.ok(highRiskSave, 'frena');
  assert.doesNotMatch(highRiskSave, OPENED_BY);
  fs.writeFileSync(laneFile(w), JSON.stringify({ ...lane, porElModo: undefined }));
  assert.equal(save(w), highRiskSave);
  fs.writeFileSync(laneFile(w), JSON.stringify(lane));
  git(w.dir, 'rm', '-qf', 'tests/auth/a.test.js');
  // sin la lista de lo sensible no se sabe si el archivo lo es: el texto dice eso, y no que sea sensible
  assert.match(gate.blockMessage({ kind: 'adhoc-sensitive', porElModo: true, reason: 'el arreglo rápido delegado no encuentra la lista de lo sensible del arnés' }, { filePath: 'x' }), /FALTA LA LISTA DE LO SENSIBLE/);
  write(w.dir, SENSITIVE, 'y\n');
  git(w.dir, 'add', '.');
  byMode(save(w), 'lo sensible, al guardar');
  // con dos arreglos abiertos en la sesión, el comando nombra la copia del que frenó
  const second = path.join(path.dirname(w.dir), 'copia2');
  git(w.dir, 'worktree', 'add', '-q', '-b', 'wt/dos', second, 'main');
  write(path.join(w.state, 'adhoc', 'trabajos', SID), 'copia2.json', JSON.stringify({ ...laneOf(w), cwd: second, allowedFiles: [path.join(second, 'src/b.js')] }));
  assert.equal(io.carrilesQueLleva(w.state, SID).carriles.length, 2);
  const itsCopy = /adhoc set .* --repo "[^"]*copia2"/;
  assert.match(io.evaluate({ filePath: path.join(second, SENSITIVE), sessionId: SID, cwd: w.dir, via: 'Edit', stateDir: w.state, installedRoots: [] }).message, itsCopy);
  write(second, SENSITIVE, 'y\n');
  git(second, 'add', '.');
  assert.match(saveBrake.decidir({ command: 'git commit -m x', cwd: second, sid: SID, home: w.home }).texto, itsCopy);
  fs.rmSync(path.join(w.state, 'adhoc', 'trabajos'), { recursive: true });
  // en uno que abrió la coordinadora, el texto de siempre
  const sensitive = { kind: 'adhoc-sensitive', reason: 'el arreglo rápido delegado no toca lo sensible' };
  assert.match(gate.blockMessage(sensitive, { filePath: SENSITIVE }), /abierto por delegación no toca firmas/);
  assert.match(gate.blockMessage(highRisk, { filePath: 'x', harness: true }), /la coordinadora no lo abre por delegación/);
  assert.match(gate.blockMessage(highRisk, { filePath: 'x', harness: false }), /lo aprueba el dev con su sí/);
  for (const harness of [true, false]) assert.doesNotMatch(gate.blockMessage(highRisk, { filePath: 'x', harness }), OPENED_BY);
  fs.writeFileSync(laneFile(w), JSON.stringify({ ...laneOf(w), via: 'delegacion', porElModo: undefined }));
  assert.match(save(w), /lo abrió la coordinadora por delegación/);
});

/** Seis modos activos en la casa de `w`, para este proceso y para los guiones que lanza. */
function sixModes(t, w) {
  const small = JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === 'small-change'));
  const own = ['Informes', 'Soporte'].map((name, i) => ({ ...JSON.parse(small), id: `own-${i}`, name, default: false }));
  const tree = path.join(w.home, 'perfil');
  write(tree, 'team-repos.json', JSON.stringify({
    version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-profile' },
    operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-operations' },
    work_modes: Object.fromEntries(own.map((m) => [m.id, m])),
  }));
  const real = WM.readModes;
  t.after(() => { WM.readModes = real; });
  WM.readModes = () => real({ tree });
  assert.equal(WM.readModes().active.length, 6);
  const file = JSON.stringify(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
  fs.appendFileSync(path.join(w.home, 'modes-on.js'), `{ const WM = require(${file}); const real = WM.readModes; WM.readModes = () => real({ tree: ${JSON.stringify(tree)} }); }\n`);
}

test('T10 ElCuadroConElSugerido_AbreConCualquierModo @story-9.21 @ac-8 @ac-25', (t) => {
  // el sugerido va primero; abre con ése y con otro
  for (const which of [0, 1]) {
    const w = world();
    const box = boxOf(ask(w, FIX));
    assert.match(box.options[0].description, /^Sugerido: /);
    click(w, box.question, box.options[which].label);
    const r = ask(w, FIX);
    assert.equal(r.status, 0, `${r.decision} ${r.stderr}`);
    assert.equal(laneOf(w).workMode.nombre, box.options[which].label);
  }
  // si el guion termina sin abrir, el click no se gasta: con todo sano, el mismo comando abre
  const cannot = {
    'anotar que el click se usó': (w) => path.join(w.state, 'work-mode-choices', 'opened'),
    'anotar la firma': (w) => path.join(w.state, 'signatures.jsonl'),
    'escribir el carril': (w) => path.join(w.state, 'adhoc'),
  };
  for (const [what, where] of Object.entries(cannot)) {
    const w = world();
    choose(w);
    assert.equal(brake(w, FIX), 'none', what);
    // en el lugar de una carpeta, un archivo; en el de un archivo, una carpeta: no se puede escribir en ningún sistema
    const place = where(w);
    fs.rmSync(place, { recursive: true, force: true });
    if (place.endsWith('.jsonl')) fs.mkdirSync(place); else fs.writeFileSync(place, '');
    const failed = run(w, FIX);
    assert.equal(failed.status, 1, `${what}: ${failed.stderr}`);
    fs.rmSync(place, { recursive: true, force: true });
    assert.equal(laneOf(w), null, what);
    const again = ask(w, FIX);
    assert.equal(again.status, 0, `${what}: ${again.decision} ${again.stderr}`);
    assert.equal(choices(w).length, 1, `${what}: con el mismo click`);
  }
  // con más modos de los que entran, la persona elige desde la lista entera: mientras la mira, nadie manda repetir el comando
  const w = world();
  sixModes(t, w);
  const first = boxOf(ask(w, FIX));
  const seeAll = first.options[first.options.length - 1].label;
  assert.match(seeAll, /^Ver los demás/);
  click(w, first.question, seeAll);
  const listed = ask(w, FIX);
  assert.equal(listed.status, 3, listed.stderr);
  assert.match(listed.stderr, /Escribí esta lista tal cual/);
  assert.doesNotMatch(listed.stderr, /[Rr]epetí este mismo comando/);
  assert.equal(laneOf(w), null);
  const picked = WMC.pick({ live: true, casa: w.home, sello: oa.selloDeModo(first.question).sello, texto: 'Soporte' });
  assert.ok(picked.ok, picked.motivo);
  click(w, picked.cuadro.questions[0].question, 'Soporte');
  const last = ask(w, FIX);
  assert.equal(last.status, 0, `${last.decision} ${last.stderr}`);
  assert.equal(laneOf(w).workMode.nombre, 'Soporte');
});

test('T12 ElModoElegidoQueNoSePudoGuardar_NoAbreYLoDice @story-9.21 @ac-25', () => {
  // la persona ya eligió: lo niega con el porqué, sin pedirle que elija como si no hubiera elegido
  const w = world();
  click(w, boxOf(ask(w, FIX)).question, 'Cambio chico');
  const place = path.join(w.state, 'work-mode-choices', 'permits');
  fs.mkdirSync(path.dirname(place), { recursive: true });
  fs.writeFileSync(place, '');
  const failed = ask(w, FIX);
  assert.equal(failed.status, 2, `${failed.decision} ${failed.stderr}`);
  assert.match(failed.stderr, /no pude guardar el modo de trabajo elegido .*: repetí este mismo comando/);
  assert.doesNotMatch(failed.stderr, /choose|— cuadro: /, 'volver a elegir gastaría un click bueno');
  assert.equal(laneOf(w), null);
  fs.rmSync(place);
  const again = ask(w, FIX);
  assert.equal(again.status, 0, `con el mismo click: ${again.decision} ${again.stderr}`);
});

test('T11 Guias_CuentanElSoloClick @story-9.21 @ac-17', () => {
  const guide = (name) => fs.readFileSync(path.join(ROOT, 'guides', name), 'utf8').replace(/\s+/g, ' ');
  const says = {
    'work-modes.md': [/, un solo click\.\*\*/, /\*\*El modo sugerido\.\*\*/, /cuadro de la coordinadora/, /El que muestra la lista de archivos sigue saliendo si/, /una sola vez/],
    'work-modes.en.md': [/, a single click\.\*\*/, /\*\*The suggested mode\.\*\*/, /coordinator's box/, /The one that shows the list of files still comes up if/, /only once/],
    'owner-signatures.md': [/un arreglo común no pide `adhoc-lane`/, /cuadro de la coordinadora/],
    'owner-signatures.en.md': [/an ordinary fix does not ask for `adhoc-lane`/, /coordinator's box/],
  };
  for (const [name, all] of Object.entries(says)) for (const re of all) assert.match(guide(name), re, name);
});
