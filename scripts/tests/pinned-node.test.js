'use strict';
// pinned-node.test.js — el Node fijo del arnés con el que corren sus pruebas (scripts/lib/pinned-node.js, T-1886).
//
// La versión sale de scripts/production/node-official.json, la lista del instalador, y de ningún otro lado; con otra
// versión se elige el Node propio del arnés que dice la fija; sin él, se sigue y se dice; la parte installer-floor no
// elige nada. Los binarios son de juguete (un guion que contesta `--version`), con HOME de prueba.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const PN = require(path.join(RAIZ, 'scripts', 'lib', 'pinned-node.js'));
const LIB = path.join(RAIZ, 'scripts', 'lib', 'pinned-node.js');
const PIN = JSON.parse(fs.readFileSync(path.join(RAIZ, 'scripts', 'production', 'node-official.json'), 'utf8')).version;
const OTRA = PIN === 'v24.0.0' ? 'v24.0.1' : 'v24.0.0';

function tmpDir(t, prefijo) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefijo));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/** Un árbol de juguete con su lista: `version` es la que fija. */
function arbol(t, version) {
  const d = tmpDir(t, 'pn-arbol-');
  fs.mkdirSync(path.join(d, 'scripts', 'production'), { recursive: true });
  fs.writeFileSync(path.join(d, 'scripts', 'production', 'node-official.json'), JSON.stringify({ version }));
  return d;
}

test('T1 PinnedNode_LaVersionSaleDeLaListaDelInstalador', () => {
  assert.deepStrictEqual(PN.readPin(RAIZ), { ok: true, version: PIN });
  const r = spawnSync(process.execPath, [LIB, 'version'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), PIN);
});

test('T2 PinnedNode_ConLaVersionFija_SigueConElQueCorre', () => {
  const c = PN.choose({ env: { TYCON_HOME: '/no/existe' }, execPath: '/ci/bin/node', version: PIN, exists: () => true, probe: () => OTRA });
  assert.deepStrictEqual(c, { bin: '/ci/bin/node', switched: false, exact: true, pinned: PIN, line: null });
});

test('T3 PinnedNode_ConOtraVersion_EligeElNodeDelArnesQueDiceLaFija', (t) => {
  const casa = tmpDir(t, 'pn-casa-');
  const env = { TYCON_HOME: casa };
  const k = PN.candidates(env, process.platform, PIN);
  assert.ok(k.versioned.includes(path.join('versions', PIN)), k.versioned);
  // la carpeta de la versión fija, aunque `current` apunte a otra
  const c = PN.choose({ env, execPath: '/opt/homebrew/bin/node', version: OTRA, exists: (p) => p === k.versioned, probe: () => PIN });
  assert.strictEqual(c.bin, k.versioned);
  assert.strictEqual(c.switched, true);
  assert.strictEqual(c.exact, true);
  assert.match(c.line, new RegExp(`Node fijo del arnés \\(${PIN}\\).*${OTRA}`));
  // o `current`, si es la que dice la fija
  const d = PN.choose({ env, execPath: '/opt/homebrew/bin/node', version: OTRA, exists: (p) => p === k.current, probe: () => PIN });
  assert.strictEqual(d.bin, k.current);
  assert.strictEqual(d.exact, true);
  // 🔴 mutación: un binario que no dice la versión fija no cuenta como fijo, aunque esté en la carpeta de esa versión
  const e = PN.choose({ env, execPath: '/opt/homebrew/bin/node', version: OTRA, exists: (p) => p === k.versioned, probe: () => OTRA });
  assert.strictEqual(e.exact, false);
});

test('T4 PinnedNode_ElDelArnesConOtraVersion_CorreConEseYLoDice', (t) => {
  const env = { TYCON_HOME: tmpDir(t, 'pn-casa-') };
  const k = PN.candidates(env, process.platform, PIN);
  const c = PN.choose({ env, execPath: '/opt/homebrew/bin/node', version: 'v25.1.0', exists: (p) => p === k.current, probe: () => OTRA });
  assert.strictEqual(c.bin, k.current);
  assert.strictEqual(c.exact, false);
  assert.match(c.line, new RegExp(`fija Node ${PIN} y el suyo en esta máquina dice ${OTRA}`));
});

test('T5 PinnedNode_SinNodeDelArnes_SigueConElQueCorreYLoDice', (t) => {
  const env = { TYCON_HOME: tmpDir(t, 'pn-casa-') };
  const c = PN.choose({ env, execPath: '/usr/bin/node', version: OTRA, exists: () => false });
  assert.strictEqual(c.bin, '/usr/bin/node');
  assert.strictEqual(c.exact, false);
  assert.match(c.line, new RegExp(`fija Node ${PIN} y en esta máquina no está: sigo con ${OTRA}; lo baja`));
});

test('T6 PinnedNode_ElPisoDelInstalador_NoEligeNada', () => {
  const c = PN.choose({ env: { TYCON_PUBLIC_CI_PART: 'installer-floor' }, execPath: '/v22/bin/node', version: 'v22.0.0', exists: () => true, probe: () => PIN });
  assert.deepStrictEqual(c, { bin: '/v22/bin/node', switched: false, exact: false, pinned: null, line: null });
});

test('T7 PinnedNode_ListaIlegible_NoEsCualquierVersion', (t) => {
  const vacio = tmpDir(t, 'pn-vacio-');
  assert.strictEqual(PN.readPin(vacio).ok, false);
  const c = PN.choose({ root: vacio, env: {}, execPath: '/usr/bin/node', version: PIN });
  assert.strictEqual(c.exact, false);
  assert.match(c.line, /no pude leer la versión fija/);
  const mal = arbol(t, '24');
  assert.match(PN.readPin(mal).reason, /no trae una versión/);
  const r = spawnSync(process.execPath, [LIB, 'version', '--root', vacio], { encoding: 'utf8' });
  assert.strictEqual(r.status, 1);
  assert.strictEqual(spawnSync(process.execPath, [LIB, 'otra'], { encoding: 'utf8' }).status, 2);
});

test('T8 PinnedNode_Dir_LaCarpetaQueVaPrimeraEnElPath', { skip: process.platform === 'win32' ? 'en Windows `dir` no hace nada (la cabecera)' : false }, (t) => {
  // la casa de prueba: sin la máquina, y sin la parte de la CI de quien corre la prueba
  const lab = require(path.join(RAIZ, 'scripts', 'lib', 'lab-home.js')).casaDePrueba('pinned-node');
  t.after(lab.limpiar);
  const casa = path.join(lab.home, '.tycon');
  const base = Object.assign({}, lab.env, { TYCON_HOME: casa });
  delete base.TYCON_PUBLIC_CI_PART;
  const dir = (root, extra) => spawnSync(process.execPath, [LIB, 'dir', '--root', root], { encoding: 'utf8', env: Object.assign({}, base, extra || {}) });
  // el que corre ya es el fijo: nada que cambiar, nada que decir
  const igual = dir(arbol(t, process.version));
  assert.deepStrictEqual([igual.status, igual.stdout, igual.stderr], [0, '', '']);
  // el fijo es otro y el arnés lo tiene: su carpeta
  const fija = process.version === 'v24.0.0' ? 'v24.0.1' : 'v24.0.0';
  const bin = path.join(casa, 'node', 'versions', fija, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'node'), `#!/bin/sh\necho ${fija}\n`, { mode: 0o755 });
  const otro = dir(arbol(t, fija));
  assert.strictEqual(otro.status, 0, otro.stderr);
  assert.strictEqual(otro.stdout.trim(), bin);
  assert.match(otro.stderr, new RegExp(`Node fijo del arnés \\(${fija}\\)`));
  // sin ese Node: sigue con el que corre y lo dice
  fs.rmSync(path.join(casa, 'node'), { recursive: true, force: true });
  const local = dir(arbol(t, fija));
  assert.deepStrictEqual([local.status, local.stdout], [0, '']);
  assert.match(local.stderr, /en esta máquina no está/);
});

test('T9 PinnedNode_LaCIInstalaLaVersionDeLaLista_SinRepetirElNumero', () => {
  // el trabajo de las pruebas instala lo que lee de la lista; el número no aparece escrito en el workflow
  const yml = fs.readFileSync(path.join(RAIZ, '.github', 'workflows', 'ci.yml'), 'utf8');   // la CI pública
  assert.match(yml, /jq -er '\.version' scripts\/production\/node-official\.json/);
  assert.match(yml, /node-version: \$\{\{ steps\.node-fijo\.outputs\.version \}\}/);
  assert.ok(!yml.includes(PIN.replace(/^v/, '')), `ci.yml repite ${PIN}`);
  // 🔴 mutación: sin `matrix.node` en ningún node-version (sería «la última 24.x»)
  assert.ok(!/node-version: \$\{\{ matrix\.node \}\}/.test(yml), 'ci.yml instala `matrix.node`, no la versión fija');
});
