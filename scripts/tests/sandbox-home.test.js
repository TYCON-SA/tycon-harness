'use strict';

/**
 * sandbox-home.test.js — con una casa de prueba (una HOME que no es la de la cuenta del usuario), los ganchos de
 * arranque no salen de ella a la máquina (scripts/lib/sandbox-home.js).
 *
 * Un laboratorio corrió los ganchos de arranque con una HOME de juguete y tocó la máquina real: el barrido de
 * temporales toma sus carpetas de `getconf` y de `/tmp/claude-<uid>` (no de la HOME), no encontró su sello del día y
 * barrió las de verdad; el aviso de producción abrió el instalador del freno en cada arranque. Ahora:
 *   · el barrido, sin carpetas pedidas (TYCON_TEMP_SWEEP_ROOTS), no mira las de la máquina ni las sesiones del agente;
 *   · el aviso de producción no abre el instalador.
 * Las pruebas nunca tocan la máquina: el barrido corre con --dry-run y el instalador se abre con un `open` de juguete.
 *
 * Correr: node --test scripts/tests/sandbox-home.test.js
 */
// stable-data: no depende de la fecha.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..');
const LIB = path.join(REPO, 'scripts', 'lib', 'sandbox-home.js');
const SWEEP = path.join(REPO, 'scripts', 'hooks', 'temp-sweep.js');
const NOTICE = path.join(REPO, 'scripts', 'hooks', 'production-notice.js');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sandbox-home-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let serial = 0;
const casa = () => { const h = path.join(tmp, `casa${++serial}`); fs.mkdirSync(h, { recursive: true }); return h; };
const LIMPIO = { TYCON_TEMP_SWEEP: '', TYCON_TEMP_SWEEP_ROOTS: '', TYCON_EVAL_SANDBOX: '', TYCON_PRODUCTION_AUTOINSTALL: '', TYCON_PRODUCTION_NOTICE: '' };

test('T1 IsSandboxHome_OtherHomeYes_AccountHomeNo', () => {
  // 🔴 rojo si: el ayudante no existe
  const { isSandboxHome, accountHome } = require(LIB);
  const cuenta = accountHome();
  assert.ok(cuenta, 'la cuenta del usuario tiene su carpeta');
  assert.strictEqual(isSandboxHome(casa(), cuenta), true);
  assert.strictEqual(isSandboxHome(cuenta, cuenta), false);
  assert.strictEqual(isSandboxHome(`${cuenta}${path.sep}`, cuenta), false, 'la misma carpeta escrita con la barra final');
  assert.strictEqual(isSandboxHome(casa(), null), false, 'sin saber la de la cuenta, no se dice que es de prueba');
});

test('T7 IsSandboxHome_Windows_SinMayusculasNiFormasDelAcento_MacYLinuxTalCual', () => {
  // 🔴 rojo si: en Windows la misma casa escrita con otras mayúsculas, o con el acento en otra forma, cuenta como de
  // prueba; o si en Mac y Linux dos carpetas que sólo difieren en mayúsculas pasan a contar como una
  const { isSandboxHome } = require(LIB);
  const nfc = path.join(tmp, 'no-esta', 'José');
  const nfd = path.join(tmp, 'no-esta', 'José');
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...original, value: 'win32' });
  try {
    assert.strictEqual(isSandboxHome(nfc, nfd), false, 'el mismo acento en dos formas es la misma casa');
    assert.strictEqual(isSandboxHome(path.join(tmp, 'no-esta', 'Ana'), path.join(tmp, 'no-esta', 'ana')), false, 'sin mayúsculas');
    assert.strictEqual(isSandboxHome(path.join(tmp, 'no-esta', 'Ana'), path.join(tmp, 'no-esta', 'Otra')), true);
  } finally { Object.defineProperty(process, 'platform', original); }
  if (process.platform !== 'win32') {
    assert.strictEqual(isSandboxHome(path.join(tmp, 'no-esta', 'Ana'), path.join(tmp, 'no-esta', 'ana')), true, 'en Mac y Linux, como siempre');
    assert.strictEqual(isSandboxHome(nfc, nfd), true, 'en Mac y Linux, como siempre');
  }
});

test('T2 TempSweep_InASandboxHome_DoesNotLookAtTheMachine', { skip: process.platform === 'win32' && 'en Windows la carpeta temporal está en la HOME: ya es de la casa' }, () => {
  // 🔴 rojo si: con la HOME de juguete el barrido lista las carpetas temporales de la máquina (con --dry-run: no borra)
  const home = casa();
  const r = spawnSync(process.execPath, [SWEEP, '--json', '--dry-run', '--force'], { encoding: 'utf8', timeout: 60000, env: { ...process.env, ...LIMPIO, HOME: home, USERPROFILE: home } });
  assert.strictEqual(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.deepStrictEqual(j.roots, [], JSON.stringify(j.roots));
  assert.strictEqual(j.sandbox, true, 'la salida en JSON dice que es una casa de prueba');
  assert.strictEqual((j.sessions && j.sessions.removed || []).length, 0);
});

test('T6 TempSweep_InASandboxHome_SaysNothingAtStartup', { skip: process.platform === 'win32' && 'en Windows la carpeta temporal está en la HOME: ya es de la casa' }, () => {
  // 🔴 rojo si: con la HOME de juguete el barrido habla al arrancar; una máquina limpia (un contenedor, donde la HOME
  // no es la de la cuenta) espera silencio de los ganchos de arranque cuando no hay nada que contar
  const home = casa();
  const r = spawnSync(process.execPath, [SWEEP, '--dry-run', '--force'], { encoding: 'utf8', timeout: 60000, env: { ...process.env, ...LIMPIO, HOME: home, USERPROFILE: home } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '', r.stdout);
});

test('T3 TempSweep_InASandboxHome_WithAskedRoots_StillSweepsThem', () => {
  // las pruebas del barrido le pasan sus carpetas: ésas se miran igual
  const home = casa();
  const raiz = path.join(tmp, `raiz${++serial}`);
  fs.mkdirSync(raiz);
  const r = spawnSync(process.execPath, [SWEEP, '--json', '--dry-run', '--force'], { encoding: 'utf8', timeout: 60000, env: { ...process.env, ...LIMPIO, HOME: home, USERPROFILE: home, TYCON_TEMP_SWEEP_ROOTS: raiz } });
  assert.strictEqual(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.ok(j.roots.length === 1 && fs.realpathSync(j.roots[0]) === raiz, JSON.stringify(j.roots));
});

test('T5 TempSweep_InASandboxHome_AskedRootsCannotReachTheMachine', { skip: process.platform === 'win32' && 'en Windows la carpeta temporal está en la HOME: ya es de la casa' }, () => {
  // 🔴 rojo si: con la HOME de juguete y carpetas pedidas, la carpeta temporal de la máquina entera o la de las
  // sesiones del agente entra en el barrido (con --dry-run: no borra)
  const home = casa();
  const maquina = process.platform === 'darwin' ? '/private/tmp' : '/tmp';
  const { agentTempDir } = require(SWEEP);
  const pedidas = [maquina, agentTempDir()].filter(Boolean);
  const r = spawnSync(process.execPath, [SWEEP, '--json', '--dry-run', '--force'], { encoding: 'utf8', timeout: 60000, env: { ...process.env, ...LIMPIO, HOME: home, USERPROFILE: home, TYCON_TEMP_SWEEP_ROOTS: pedidas.join(path.delimiter) } });
  assert.strictEqual(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.deepStrictEqual(j.roots, [], JSON.stringify(j.roots));
  assert.strictEqual(j.sandbox, true, 'la salida en JSON dice que es una casa de prueba');
});

test('T4 ProductionNotice_InASandboxHome_DoesNotOpenTheInstaller', { skip: process.platform !== 'darwin' && 'el instalador se abre sólo en macOS' }, () => {
  // 🔴 rojo si: con la HOME de juguete el aviso abre el instalador (acá, un `open` de juguete que anota)
  const home = casa();
  const bin = path.join(tmp, `bin${++serial}`);
  fs.mkdirSync(bin);
  const anotado = path.join(bin, 'llamado');
  fs.writeFileSync(path.join(bin, 'open'), `#!/bin/sh\necho "$@" >> "${anotado}"\n`, { mode: 0o755 });
  const guion = `const n = require(${JSON.stringify(NOTICE)}); process.stdout.write(String(n.abrirInstalador()));`;
  const r = spawnSync(process.execPath, ['-e', guion], { encoding: 'utf8', timeout: 60000, env: { ...process.env, ...LIMPIO, HOME: home, USERPROFILE: home, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, 'false', r.stdout);
  assert.ok(!fs.existsSync(anotado), 'no se abrió nada');
});
