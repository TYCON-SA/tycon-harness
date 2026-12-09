'use strict';

/**
 * uv-check.test.js — lo que BMAD 7 necesita en la máquina antes de que el arnés la active (F18, pedido 5a).
 *
 * Los guiones de BMAD 7 corren con `uv run`: sin `uv`, sin un Python 3.11 o más que `uv` encuentre, o sin la caché de
 * `uv` llena (la primera vez baja `pyyaml`, y sin red no arranca), la 7 no anda. Lo que estas pruebas sostienen:
 *   T1 · con `uv` y un Python que sirve, la máquina está lista;
 *   T2 · sin `uv`, no está lista y el comando es el del gestor de esa máquina (Homebrew, winget o el de la
 *        distribución), nunca una descarga que se pasa a un shell;
 *   T3 · con `uv` y sin Python 3.11 o más, el comando es el de `uv` para instalarlo;
 *   T4 · calentar la caché corre cada guion con `--help`; si falla por la red lo dice como «sin red», distinto de
 *        un guion que falla por otra cosa;
 *   T5 · el aviso sale una vez por día: el mismo día calla, al día siguiente vuelve a decirlo;
 *   T6 · el `uv` de verdad se llama por el PATH, y un `uv` que no está no se confunde con uno que falla.
 *
 * 🔴 Sin `scripts/lib/uv-check.js` todo falla.
 * 🔴 Nada acá toca la HOME real ni corre el `uv` de la máquina: el que corre es uno de mentira en el temporal.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LIB = path.resolve(__dirname, '..', 'lib', 'uv-check.js');
const lib = () => require(LIB);
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

/** Un `run` de mentira: cada comando (los argumentos unidos por espacio) devuelve lo que diga la tabla. */
function corredor(tabla) {
  const llamadas = [];
  const run = (cmd, args) => {
    const clave = [cmd, ...args].join(' ');
    llamadas.push(clave);
    for (const [patron, r] of tabla) if (patron.test(clave)) return { status: 0, stdout: '', stderr: '', ...r };
    return { status: null, error: Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }), stdout: '', stderr: '' };
  };
  return { run, llamadas };
}
const CON_TODO = [[/^uv --version$/, { stdout: 'uv 0.7.2 (Homebrew 2025-04-30)\n' }], [/^uv python find >=3\.11$/, { stdout: '/usr/bin/python3.13\n' }]];

// T1 UvCheck_UvAndPython_Ready
test('T1 UvCheck_UvAndPython_Ready', () => {
  const { run } = corredor(CON_TODO);
  const r = lib().check({ run, platform: 'darwin', has: () => true });
  assert.deepEqual([r.ok, r.falta, r.version], [true, null, '0.7.2']);
});

// T2 UvCheck_NoUv_CommandOfThisMachine
// 🔴 Falla con: un comando de instalación que baja un guion y lo pasa a un shell (el freno de mano lo niega).
test('T2 UvCheck_NoUv_CommandOfThisMachine', () => {
  const { run } = corredor([]);
  const casos = [
    ['darwin', ['brew'], 'brew install uv'],
    ['win32', ['winget'], 'winget install --id=astral-sh.uv -e'],
    ['win32', ['scoop'], 'scoop install uv'],
    ['linux', ['brew', 'apt-get'], 'brew install uv'],
    ['linux', ['dnf'], 'sudo dnf install -y uv'],
    ['linux', ['pacman'], 'sudo pacman -S uv'],
    ['linux', ['apt-get', 'pipx'], 'pipx install uv'],
    ['linux', ['apt-get'], 'instalalo con el instalador oficial (https://docs.astral.sh/uv/getting-started/installation/)'],
  ];
  for (const [platform, hay, comando] of casos) {
    const r = lib().check({ run, platform, has: (c) => hay.includes(c) });
    assert.deepEqual([r.ok, r.falta, r.comando], [false, 'uv', comando], `${platform} con ${hay.join(',') || 'nada'}`);
    assert.doesNotMatch(r.comando, /\bcurl\b|\bwget\b|\| *(ba|z)?sh|\biex\b|\birm\b/);
  }
  // una Mac sin Homebrew no recibe un comando que no anda: se le dice que falta Homebrew
  const r = lib().check({ run, platform: 'darwin', has: () => false });
  assert.equal(r.falta, 'uv');
  assert.match(r.comando, /Homebrew/);
  // un Windows sin winget tampoco (T-717): además del comando, se le dice de dónde sale winget y las otras salidas
  const w = lib().check({ run, platform: 'win32', has: () => false });
  assert.equal(w.falta, 'uv');
  assert.notEqual(w.comando, 'winget install --id=astral-sh.uv -e', 'sin winget, no el comando de winget a secas');
  assert.match(w.comando, /Instalador de aplicaciones/);
  assert.match(w.comando, /scoop install uv/);
  assert.match(w.comando, /docs\.astral\.sh/);
});

// T3 UvCheck_NoPython311_UvInstallsIt
test('T3 UvCheck_NoPython311_UvInstallsIt', () => {
  const { run } = corredor([[/^uv --version$/, { stdout: 'uv 0.7.2\n' }], [/^uv python find >=3\.11$/, { status: 2, stderr: 'error: No interpreter found for Python >=3.11\n' }]]);
  const r = lib().check({ run, platform: 'linux', has: () => true });
  assert.deepEqual([r.ok, r.falta, r.comando], [false, 'python', 'uv python install 3.12']);
});

// T3b UvCheck_NoPython311_Windows_Winget
// 🔴 Falla con: en Windows, el aviso manda a `uv python install`. Lo decidió el dueño el 3/12: en Windows, Python va por
// winget, como `uv` y lo demás de la guía de alta (un Python de winget lo encuentra `uv`: medido en la VM del laboratorio)
test('T3b UvCheck_NoPython311_Windows_Winget', () => {
  const { run } = corredor([[/^uv --version$/, { stdout: 'uv 0.13.12\n' }], [/^uv python find >=3\.11$/, { status: 2, stderr: 'error: No interpreter found for Python >=3.11\n' }]]);
  const r = lib().check({ run, platform: 'win32', has: (c) => c === 'winget' });
  assert.deepEqual([r.ok, r.falta, r.comando], [false, 'python', 'winget install --id=Python.Python.3.12 -e']);
  // sin winget, el comando de winget no anda: `uv python install`, que no pide administrador (T-717)
  const s = lib().check({ run, platform: 'win32', has: () => false });
  assert.deepEqual([s.ok, s.falta, s.comando], [false, 'python', 'uv python install 3.12']);
});

// T4 UvCheck_WarmCache_RunsEachScript_TellsNoNetworkApart
// 🔴 Falla con: un guion que falla por la red contado como un guion roto (o al revés): el aviso diría otra cosa.
test('T4 UvCheck_WarmCache_RunsEachScript_TellsNoNetworkApart', () => {
  const dir = tmp('uvcheck-skills-');
  const g = (n, cab) => { const p = path.join(dir, n); fs.writeFileSync(p, `#!/usr/bin/env python3\n${cab ? '# /// script\n# requires-python = ">=3.11"\n# ///\n' : ''}print(1)\n`); return p; };
  const a = g('a.py', true); const b = g('b.py', true); g('sin-cabecera.py', false);
  let { run, llamadas } = corredor([[/^uv run .*a\.py --help$/, {}], [/^uv run .*b\.py --help$/, {}]]);
  let r = lib().warm({ dirs: [dir], run });
  assert.deepEqual([r.ok, r.corridos, r.sinRed, r.fallidos.length], [true, 2, false, 0]);
  assert.ok(llamadas.every((l) => !/sin-cabecera/.test(l)), 'sólo los guiones con su cabecera de uv');
  ({ run } = corredor([[/a\.py/, { status: 1, stderr: 'error: Failed to fetch: `https://pypi.org/simple/pyyaml/`\n  Caused by: dns error\n' }], [/b\.py/, { status: 1, stderr: 'pyyaml was not found in the cache\n' }]]));
  r = lib().warm({ dirs: [dir], run });
  assert.deepEqual([r.ok, r.sinRed], [false, true]);
  ({ run } = corredor([[/a\.py/, {}], [/b\.py/, { status: 1, stderr: 'Traceback (most recent call last):\nValueError: x\n' }]]));
  r = lib().warm({ dirs: [dir], run });
  assert.deepEqual([r.ok, r.sinRed, r.fallidos.map((f) => path.basename(f.guion))], [false, false, ['b.py']]);
  assert.match(r.fallidos[0].motivo, /ValueError/);
  void a; void b;
});

// T5 UvCheck_Notice_OncePerDay
// 🔴 Falla con: el aviso repetido en cada arranque (se vuelve ruido) o callado para siempre después del primero.
test('T5 UvCheck_Notice_OncePerDay', () => {
  const estado = tmp('uvcheck-estado-');
  const r = { ok: false, falta: 'uv', comando: 'brew install uv' };
  const primero = lib().notice(r, { stateDir: estado, today: '2026-12-01' });
  assert.match(primero, /BMAD 7.*`uv`.*brew install uv/s);
  assert.equal(lib().notice(r, { stateDir: estado, today: '2026-12-01' }), null, 'el mismo día calla');
  assert.match(lib().notice(r, { stateDir: estado, today: '2026-12-02' }), /brew install uv/);
  assert.equal(lib().notice({ ok: true }, { stateDir: estado, today: '2026-12-03' }), null, 'lista: no avisa');
  const sinRed = lib().notice({ ok: false, falta: 'red', comando: null }, { stateDir: tmp('uvcheck-estado-'), today: '2026-12-01' });
  assert.match(sinRed, /sin red/);
});

// T6 UvCheck_RealRunner_UsesPath
test('T6 UvCheck_RealRunner_UsesPath', { skip: process.platform === 'win32' && 'el uv de mentira es un guion de shell' }, () => {
  const bin = tmp('uvcheck-bin-');
  const uv = path.join(bin, 'uv');
  fs.writeFileSync(uv, '#!/bin/sh\ncase "$1" in --version) echo "uv 9.9.9";; python) echo /x/python3.12;; esac\n');
  fs.chmodSync(uv, 0o755);
  const env = { ...process.env, PATH: `${bin}${path.delimiter}/usr/bin${path.delimiter}/bin` };
  let r = lib().check({ env, platform: 'linux', has: () => true });
  assert.deepEqual([r.ok, r.version], [true, '9.9.9']);
  r = lib().check({ env: { ...process.env, PATH: tmp('uvcheck-vacio-') }, platform: 'linux', has: () => false });
  assert.deepEqual([r.ok, r.falta], [false, 'uv']);
});

// T7 UvCheck_Warm_TimeoutIsNoNetwork_TotalCap
// 🔴 Falla con: un guion que se pasa de tiempo contado como roto (el aviso diría otra cosa y se reintentaría en cada
// arranque), o calentar sin tope total (37 guiones de a uno podrían trabar el arranque).
test('T7 UvCheck_Warm_TimeoutIsNoNetwork_TotalCap', () => {
  const dir = tmp('uvcheck-skills-');
  for (const n of ['a.py', 'b.py', 'c.py']) fs.writeFileSync(path.join(dir, n), '# /// script\n# ///\nprint(1)\n');
  let { run } = corredor([[/a\.py/, { status: null, error: Object.assign(new Error('spawnSync uv ETIMEDOUT'), { code: 'ETIMEDOUT' }) }], [/[bc]\.py/, {}]]);
  let r = lib().warm({ dirs: [dir], run });
  assert.deepEqual([r.ok, r.sinRed, r.fallidos.length], [false, true, 0], 'el corte por tiempo es la red');
  let reloj = 0;
  const lento = (cmd, args) => { reloj += 50000; return { status: 0, stdout: '', stderr: '' }; };
  r = lib().warm({ dirs: [dir], run: lento, budgetMs: 90000, now: () => reloj });
  assert.deepEqual([r.ok, r.cortado, r.corridos < 3], [false, true, true], 'con el tope total, corta y lo dice');
});

// T8 UvCheck_Warm_EachScriptWithinWhatIsLeft_StopsAtFirstNoNetwork
// 🔴 Falla con: un guion que arranca con su tope entero aunque al total le quede menos (el total pasaría de 120 s), o
// seguir con los demás guiones después de ver que no hay red (gastaría el tope entero para nada).
test('T8 UvCheck_Warm_EachScriptWithinWhatIsLeft_StopsAtFirstNoNetwork', () => {
  const dir = tmp('uvcheck-skills-');
  for (const n of ['a.py', 'b.py', 'c.py']) fs.writeFileSync(path.join(dir, n), '# /// script\n# ///\nprint(1)\n');
  let reloj = 0;
  const topes = [];
  const run = (cmd, args, opts) => { topes.push(opts.timeout); reloj += 25000; return { status: 0, stdout: '', stderr: '' }; };
  lib().warm({ dirs: [dir], run, timeoutMs: 30000, budgetMs: 60000, now: () => reloj });
  assert.deepEqual(topes, [30000, 30000, 10000], 'el último guion, con lo que le queda al total');
  let corridos = 0;
  const sinRed = () => { corridos++; return { status: 1, stdout: '', stderr: 'pyyaml was not found in the cache\n' }; };
  const r = lib().warm({ dirs: [dir], run: sinRed });
  assert.deepEqual([r.sinRed, corridos], [true, 1], 'sin red, corta en el primero');
});
