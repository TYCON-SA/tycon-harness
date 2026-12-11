'use strict';

/**
 * harness-channel-pause.test.js — la pausa de la actualización automática para pruebas (T-727): `TYCON_UPDATE_PAUSE_UNTIL`
 * en scripts/setup/harness/channel.js.
 *
 * Lo que no se puede perder:
 *   · Una pausa vigente apaga la actualización automática aunque el perfil del árbol la fije (`update.apply: auto`).
 *   · El tope de 6 h cuenta desde la primera vez que la máquina vio la pausa (update-pause.json): una variable que se
 *     recalcula sola no la estira, y una lectura sin la variable dentro de las 6 h no reinicia el tope.
 *   · Vencida, más allá del tope o mal escrita, no frena y se dice; lo que se muestra del valor va sólo con ASCII.
 *   · Con TYCON_UPDATE=0 también puesto, el texto de apagado nombra esa variable, no la pausa.
 *   · El aviso arrastrado pierde el renglón viejo de la pausa (withoutPauseLine), con su nota de la marca.
 *   · Una marca rota, con fecha futura o fuera de rango se rehace y se dice, sin tumbar la lectura.
 *
 * Sin red ni procesos: casa y árbol temporales, y la hora fija (`now`). El arranque de punta a punta lo mide el caso
 * PAUSA de scripts/tests/harness-channel.test.sh (con su laboratorio de git), en la CI.
 *
 * Uso: node --test scripts/tests/harness-channel-pause.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const C = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'channel.js'));
const STATE = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'state.js'));

const HOUR = 3600e3;
const NOW = Date.parse('2026-12-11T10:00:00');

/** Una casa y un árbol temporales; el árbol con el perfil que fija la actualización si `locked`. */
function lab({ locked = true } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pausa-'));
  const home = path.join(base, 'casa');
  const tree = path.join(base, 'arbol');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(tree, { recursive: true });
  if (locked) fs.writeFileSync(path.join(tree, 'team-profile.json'), '{ "update": { "apply": "auto" } }\n');
  const mark = path.join(STATE.paths(home).harnessDir, 'update-pause.json');
  const policy = (value, at = NOW, env = {}) => C.read(home, value === null ? { ...env } : { ...env, TYCON_UPDATE_PAUSE_UNTIL: value }, { tree, now: at });
  return { home, tree, mark, policy, reset: () => fs.rmSync(mark, { force: true }), done: () => fs.rmSync(base, { recursive: true, force: true }) };
}

test('T727a Pausa_Vigente_FrenaAunqueElPerfilLaFije @t-727', () => {
  // 🔴 mutación: el perfil fijado pisa la pausa, o el aviso no dice hasta cuándo
  const L = lab();
  try {
    const p = L.policy('2026-12-11T13:00');
    assert.strictEqual(p.locked, true);
    assert.strictEqual(p.enabled, false);
    assert.strictEqual(p.pause.state, 'active');
    assert.strictEqual(C.pauseLine(p, NOW), 'actualización automática en pausa hasta las 13:00 (TYCON_UPDATE_PAUSE_UNTIL, sólo en esta máquina; vence sola)');
    assert.strictEqual(C.offText(p, NOW), 'en pausa hasta las 13:00 (TYCON_UPDATE_PAUSE_UNTIL)');
    assert.ok(C.pausedOnly(p));
    assert.strictEqual(L.policy('2026-12-11T16:00').pause.state, 'active', 'justo en el tope de 6 h vale');
  } finally { L.done(); }
});

test('T727b Pausa_VencidaLejanaOMalEscrita_NoFrenaYSeDice @t-727', () => {
  // 🔴 mutación: una pausa vencida, de más de 6 h o mal escrita frena igual, o no se dice
  const L = lab();
  try {
    L.policy('2026-12-11T13:00');
    for (const [value, state, line] of [
      ['2026-12-11T09:00', 'expired', /venció a las 09:00: la actualización sigue/],
      ['2026-12-11T16:01', 'too-far', /más de 6 h desde que se puso \(a las 10:00\): no se usa y la actualización sigue/],
      ['2026-02-31T10:00', 'invalid', /no es una fecha y hora \(AAAA-MM-DDTHH:MM\): no se usa/],
      ['mañana', 'invalid', /no es una fecha y hora/],
    ]) {
      const p = L.policy(value);
      assert.strictEqual(p.enabled, true, value);
      assert.strictEqual(p.pause.state, state, value);
      assert.match(C.pauseLine(p, NOW) || '', line);
    }
    L.reset();
    assert.match(C.pauseLine(L.policy('x\ny'), NOW) || '', /«x\?y» no es una fecha/, 'lo que se muestra del valor, sólo con ASCII');
    L.reset();
    const none = L.policy(null);
    assert.strictEqual(none.pause, undefined);
    assert.strictEqual(C.pauseLine(none, NOW), null);
  } finally { L.done(); }
});

test('T727c Pausa_ElTopeCuentaDesdeLaPrimeraVez @t-727', () => {
  // 🔴 mutación: el tope se mide en cada lectura (una variable que se recalcula la estira para siempre), o una lectura
  // sin la variable dentro de las 6 h borra la marca y reinicia el tope
  const L = lab();
  try {
    L.policy('2026-12-11T15:00');
    const later = NOW + 4 * HOUR;
    const stretched = L.policy('2026-12-11T19:00', later);
    assert.strictEqual(stretched.pause.state, 'too-far');
    assert.match(C.pauseLine(stretched, later) || '', /desde que se puso \(a las 10:00\): no se usa .*sacá la variable y volvé a ponerla/);
    L.policy(null, later);
    assert.strictEqual(L.policy('2026-12-11T19:00', later).pause.state, 'too-far', 'otro proceso sin la variable no reinicia el tope');
    L.policy(null, NOW + 7 * HOUR);
    assert.strictEqual(L.policy('2026-12-11T20:00', NOW + 7 * HOUR).pause.state, 'active', 'pasadas las 6 h, sacarla y volver a ponerla la renueva');
  } finally { L.done(); }
});

test('T727d Pausa_ConZonaYConTYCON_UPDATE0 @t-727', () => {
  // 🔴 mutación: la hora con zona se lee como local, o con TYCON_UPDATE=0 el texto dice que alcanza con sacar la pausa
  const L = lab();
  try {
    const utc = Date.parse('2026-12-11T13:00:00Z');
    assert.strictEqual(L.policy('2026-12-11T15:00Z', utc).pause.state, 'active');
    L.reset();
    assert.strictEqual(L.policy('2026-12-11T12:00:30-03:00', utc).pause.state, 'active');
  } finally { L.done(); }
  const U = lab({ locked: false });
  try {
    const both = U.policy('2026-12-11T13:00', NOW, { TYCON_UPDATE: '0' });
    assert.strictEqual(both.enabled, false);
    assert.strictEqual(C.pausedOnly(both), false);
    assert.strictEqual(C.offText(both, NOW), 'TYCON_UPDATE=0');
  } finally { U.done(); }
});

test('T727e Pausa_AvisoYMarca_NoSeAcumulanNiTumbanLaLectura @t-727', () => {
  // 🔴 mutación: el renglón viejo de la pausa (o su nota de la marca) se repite en cada arranque, o una marca rota se
  // rehace en silencio, o una marca fuera de rango tumba la lectura
  const L = lab();
  try {
    const active = L.policy('2026-12-11T13:00');
    assert.strictEqual(C.withoutPauseLine(`arnés nuevo disponible · ${C.pauseLine(active, NOW)}`), 'arnés nuevo disponible');
    assert.strictEqual(C.withoutPauseLine(C.pauseLine(active, NOW)), null);
    assert.strictEqual(C.withoutPauseLine(null), null);
    fs.writeFileSync(L.mark, '{ roto');
    const broken = L.policy('2026-12-11T13:00');
    assert.match(C.pauseLine(broken, NOW) || '', /; la marca de desde cuándo está la pausa estaba ilegible y la rehice: el tope se mide desde ahora/);
    assert.strictEqual(C.withoutPauseLine(`aviso · ${C.pauseLine(broken, NOW)}`), 'aviso', 'la nota de la marca sale entera');
    fs.writeFileSync(L.mark, JSON.stringify({ since: NOW + HOUR }));
    assert.match(C.pauseLine(L.policy('2026-12-11T13:00'), NOW) || '', /tenía una fecha futura y la rehice/);
    fs.writeFileSync(L.mark, JSON.stringify({ since: -1e16 }));
    assert.match(C.pauseLine(L.policy('2026-12-11T13:00'), NOW) || '', /estaba ilegible y la rehice/);
  } finally { L.done(); }
});
