'use strict';
/**
 * shadow-notice.test.js — el aviso al arrancar de las reglas en sombra (T-547, segunda parte de T-543): cuando una regla
 * en sombra vence, o está por vencer, la sesión lo ve en una línea con su ficha: cuántas veces habría frenado, en cuántas
 * sesiones, desde cuándo y quién decide. Sin reglas que venzan, calla.
 *
 * Lo que no se puede perder:
 *   · vencida: una línea con la ficha y las tres salidas (frenar, retirar o prorrogar una vez); nunca dice que frena sola;
 *   · por vencer (3 días o menos): una línea con los días que faltan;
 *   · en sombra y lejos de vencer, o sin reglas: no dice nada;
 *   · sin nada que avisar no abre el registro de frenos: en una máquina con meses de uso pesa megas, y leerlo suma
 *     decenas de milisegundos a cada arranque;
 *   · hasta 5 líneas y «(+N más)»;
 *   · apagado con TYCON_SHADOW_NOTICE=0; con el perfil roto o un error, sale 0 y mudo: un aviso nunca frena el arranque;
 *   · en una máquina sin historial (sin registro de frenos, o vacío) calla aunque la regla venza: no tiene números que
 *     mostrar. Lo vio la CI el 22/12 (T-1944): una regla del código que vencía el 25/12 habló en la máquina limpia, y
 *     clean-machine pide un arranque callado. Las reglas del código se prueban acá con el reloj puesto un día antes y un
 *     día después de su fecha de salida, nunca con el de hoy: así la prueba da lo mismo cualquier día.
 *
 * Todo corre con una casa y un árbol temporales: nada lee ni escribe la casa real.
 *
 * Correr: node --test scripts/tests/shadow-notice.test.js < /dev/null
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOK = path.join(__dirname, '..', 'hooks', 'shadow-notice.js');
const SN = require(HOOK);
const GR = require(path.join(__dirname, '..', 'lib', 'guard-record.js'));
const STATE = (home) => require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).stateDir(home);

const NUEVO = 'demo-guard-t547';
GR.FRENOS[NUEVO] = { reglas: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], veredictos: ['bloqueo'], sombra: true };

const AHORA = Date.parse('2027-01-02T12:00:00Z');
const repo = (r) => ({ platform: 'github', org: 'o', repo: r });
const BASE = { version: 1, public: repo('pub'), profile: repo('prof'), operations: repo('ops') };
const regla = (rule, from, until, extra = {}) => ({ guard: NUEVO, rule, from, until, decides: 'el dueño del arnés', why: 'regla nueva', ...extra });

function lab(t, rules, lineas = []) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-notice-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const home = path.join(d, 'home');
  const tree = path.join(d, 'tree');
  fs.mkdirSync(tree, { recursive: true });
  fs.mkdirSync(STATE(home), { recursive: true });
  if (rules !== undefined) fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify({ ...BASE, shadow: { rules } }));
  fs.writeFileSync(path.join(STATE(home), 'frenos.jsonl'), lineas.map((l) => JSON.stringify(l)).join('\n') + (lineas.length ? '\n' : ''));
  return { home, tree };
}
// una línea de otro freno: la máquina tiene historial, y de estas reglas no hay nada
const OTRO = { ts: '2026-12-20T10:00:00.000Z', freno: 'otro-freno', regla: 'otra', veredicto: 'bloqueo', sha256: null, sesion: 's1' };
const sombra = (rule, sesion, ts = '2026-12-20T10:00:00.000Z') => ({ ts, freno: NUEVO, regla: rule, veredicto: 'sombra', sha256: null, sesion });

test('T1 ShadowNotice_Expired_OneLineWithItsCard @T-547 — vencida: una línea con veces, sesiones, desde cuándo y quién decide', (t) => {
  const l = lab(t, [regla('a', '2026-12-01', '2026-12-31')], [sombra('a', 's1'), sombra('a', 's1'), sombra('a', 's2')]);
  const out = SN.lines({ home: l.home, tree: l.tree, now: AHORA });
  assert.strictEqual(out.length, 1);
  assert.match(out[0], new RegExp(`${NUEVO}/a`));
  assert.match(out[0], /venció el 2026-12-31/);
  assert.match(out[0], /habría frenado 3 veces en 2 sesiones desde el 2026-12-01/);
  assert.match(out[0], /decide el dueño del arnés: frenar, retirar o prorrogar una vez/);
  assert.doesNotMatch(out[0], /frena sola|pasa a frenar/);
});

test('T2 ShadowNotice_AboutToExpire_SaysDaysLeft @T-547 — por vencer en 3 días o menos: dice cuántos faltan; más lejos, calla', (t) => {
  const l = lab(t, [regla('b', '2026-12-10', '2027-01-04'), regla('c', '2026-12-20', '2027-01-15')], [sombra('b', 's1')]);
  const out = SN.lines({ home: l.home, tree: l.tree, now: AHORA });
  assert.strictEqual(out.length, 1, out.join('\n'));
  assert.match(out[0], new RegExp(`${NUEVO}/b`));
  assert.match(out[0], /vence en 2 días \(2027-01-04\)/);
  assert.match(out[0], /habría frenado 1 vez en 1 sesión/);
});

test('T3 ShadowNotice_NothingDue_SilentAndDoesNotReadTheLog @T-547 — sin reglas por vencer, calla y no abre el registro de frenos', (t) => {
  const l = lab(t, [regla('c', '2026-12-20', '2027-01-15')], [sombra('c', 's1')]);
  const leidas = [];
  const original = fs.readFileSync;
  fs.readFileSync = function (p, ...rest) { leidas.push(String(p)); return original.call(this, p, ...rest); };
  let out;
  try { out = SN.lines({ home: l.home, tree: l.tree, now: AHORA }); } finally { fs.readFileSync = original; }
  assert.deepStrictEqual(out, []);
  assert.ok(!leidas.some((p) => p.endsWith('frenos.jsonl')), `leyó el registro: ${leidas.join(', ')}`);
  assert.deepStrictEqual(SN.lines({ home: lab(t).home, tree: lab(t).tree, now: AHORA }), [], 'sin perfil, calla');
});

test('T4 ShadowNotice_AtMostFiveLines @T-547 — hasta 5 líneas y «(+N más)»', (t) => {
  const l = lab(t, ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((r) => regla(r, '2026-12-01', '2026-12-31')), [OTRO]);
  const out = SN.lines({ home: l.home, tree: l.tree, now: AHORA });
  assert.strictEqual(out.length, 6);
  assert.strictEqual(out[5], '(+2 más: node scripts/lib/shadow-mode.js report)');
});

test('T5 ShadowNotice_SwitchAndFailOpen @T-547 — apagado calla; con el perfil roto sale 0 y mudo', (t) => {
  const vencida = lab(t, [regla('a', '2026-12-01', '2026-12-31')], [OTRO]);
  const correr = (l, env = {}) => spawnSync(process.execPath, [HOOK], { input: '{}', encoding: 'utf8', windowsHide: true,
    env: { ...process.env, HOME: l.home, USERPROFILE: l.home, TYCON_SHADOW_NOTICE_TREE: l.tree, TYCON_SHADOW_NOTICE_NOW: '2027-01-02T12:00:00Z', ...env } });
  const prendido = correr(vencida);
  assert.strictEqual(prendido.status, 0);
  assert.match(prendido.stdout, /venció el 2026-12-31/);
  const apagado = correr(vencida, { TYCON_SHADOW_NOTICE: '0' });
  assert.strictEqual(apagado.status, 0);
  assert.strictEqual(apagado.stdout, '');
  const roto = lab(t);
  fs.writeFileSync(path.join(roto.tree, 'team-repos.json'), '{ no es json');
  const r = correr(roto);
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout, '');
});

test('T6 ShadowNotice_MachineWithoutHistory_Silent @T-1944 — sin registro de frenos, o vacío, calla aunque la regla haya vencido; con historial, habla', (t) => {
  const vencida = [regla('a', '2026-12-01', '2026-12-31')];
  const sinRegistro = lab(t, vencida);
  fs.rmSync(path.join(STATE(sinRegistro.home), 'frenos.jsonl'));
  assert.deepStrictEqual(SN.lines({ home: sinRegistro.home, tree: sinRegistro.tree, now: AHORA }), [], 'sin registro de frenos');
  const vacio = lab(t, vencida);
  assert.deepStrictEqual(SN.lines({ home: vacio.home, tree: vacio.tree, now: AHORA }), [], 'con el registro vacío');
  const usada = lab(t, vencida, [OTRO]);
  const out = SN.lines({ home: usada.home, tree: usada.tree, now: AHORA });
  assert.strictEqual(out.length, 1, 'con historial de otro freno, la regla vencida se avisa');
  assert.match(out[0], /habría frenado 0 veces en 0 sesiones/);
});

test('T7 ShadowNotice_InCodeRules_FreshInstallSilentOnAnyDay @T-1944 — las reglas del código: en una instalación nueva calla el día antes de vencer y el día después; con historial, habla', (t) => {
  const SM = require(path.join(__dirname, '..', 'lib', 'shadow-mode.js'));
  if (!SM.IN_CODE.length) { t.skip('no hay reglas en sombra en el código: T6 cubre el criterio con las del perfil'); return; }
  const dia = (d, n) => Date.parse(`${d}T12:00:00Z`) + n * 864e5;
  const nueva = lab(t);
  fs.rmSync(path.join(STATE(nueva.home), 'frenos.jsonl'));
  const usada = lab(t, undefined, [OTRO]);
  for (const e of SM.IN_CODE) {
    for (const n of [-1, 1]) {
      assert.deepStrictEqual(SN.lines({ home: nueva.home, now: dia(e.until, n) }), [], `${e.guard}/${e.rule} a ${n} día(s) de ${e.until}, máquina nueva`);
      const out = SN.lines({ home: usada.home, now: dia(e.until, n) });
      assert.ok(out.some((l) => l.includes(`${e.guard}/${e.rule}`)), `${e.guard}/${e.rule} a ${n} día(s) de ${e.until}, con historial: ${out.join(' | ')}`);
    }
  }
});
