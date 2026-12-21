'use strict';
/**
 * pinned-node.js — el Node fijo del arnés con el que corren sus pruebas, en la máquina y en la CI.
 *
 * Qué hace. Lee la versión de scripts/production/node-official.json, la misma lista de la que el instalador baja el Node
 * propio del arnés (scripts/setup/harness/harness-node.js), y elige con qué binario correr:
 *   · el que ya corre, si es esa versión (la CI pública, que instala la fija leyendo esta misma lista);
 *   · si no, el Node propio del arnés de esta máquina que dice esa versión: `<casa>/node/versions/<versión>/` o
 *     `<casa>/node/current`;
 *   · si no está esa versión pero el arnés tiene Node propio con otra (la lista cambió y la bajada todavía no corrió), ése:
 *     es el de los ganchos. Lo dice en una línea;
 *   · sin Node propio, el que corre, y lo dice en una línea con el comando que lo baja.
 * Que la CI pública instale la versión exacta lo exige el control de su workflow (scripts/ci/check-public-workflow.js,
 * regla node-matrix): esta pieza no lo vuelve a mirar.
 *
 * Por qué. La CI instalaba «la última 24.x» y las sesiones corrían las pruebas con el Node de la máquina: dos versiones
 * distintas de la que usan los ganchos, y una prueba que depende del Node salía roja en una y verde en otra (T-1886).
 * El número vive en un solo lugar, la lista; esta pieza lo lee y nadie lo repite.
 *
 * La usan scripts/tools/test-changed.js (vuelve a lanzarse con el binario elegido), scripts/ci/public-ci.sh y
 * scripts/tests/portable-suites.test.sh (ponen su carpeta primera en el PATH, con `dir`). La parte `installer-floor` de
 * la CI (TYCON_PUBLIC_CI_PART) corre a propósito con el Node más viejo que acepta el instalador: ahí no elige nada. En
 * Windows `dir` no hace nada: el bash de Git arma el PATH con otra forma, y la CI de Windows elige sus Node a propósito
 * (el de la máquina y los de esta lista, en scripts/ci/windows-pr.js).
 *
 * 🔴 Se escribe con la sintaxis que lee un Node viejo (sin `?.`, sin `??`): los guiones de shell la llaman con el `node`
 * del PATH, antes de elegir.
 *
 * Uso:    node scripts/lib/pinned-node.js version [--root <árbol>]   imprime la versión fija
 *         node scripts/lib/pinned-node.js dir [--root <árbol>]       imprime la carpeta que va primera en el PATH, o nada
 *                                                                     si el que corre ya sirve; el motivo, en stderr
 * Salida: 0 · 1 la lista no se lee (`version`) · 2 mal llamado
 * Casos:  scripts/tests/pinned-node.test.js
 */

var fs = require('fs');
var path = require('path');
var childProcess = require('child_process');
var floor = require('./node-floor.js');

var ROOT = path.resolve(__dirname, '..', '..');
var LIST_REL = ['scripts', 'production', 'node-official.json'];
var VERSION_RE = /^v\d+\.\d+\.\d+$/;
var PROBE_MS = 5000;

/** `{ ok: true, version }` o `{ ok: false, reason }`. Ilegible nunca es «cualquier versión sirve». */
function readPin(root) {
  var file = path.join(root || ROOT, LIST_REL[0], LIST_REL[1], LIST_REL[2]);
  var j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch (e) {
    return { ok: false, reason: 'no pude leer la versión fija de ' + file + ' (' + (e.code || e.message) + ')' };
  }
  if (!j || typeof j.version !== 'string' || !VERSION_RE.test(j.version)) return { ok: false, reason: file + ' no trae una versión (vN.N.N)' };
  return { ok: true, version: j.version };
}

function binIn(dir, platform) {
  return platform === 'win32' ? path.join(dir, 'node.exe') : path.join(dir, 'bin', 'node');
}

/** El Node propio del arnés en esta máquina: la carpeta de esa versión y `current`. */
function candidates(env, platform, version) {
  var home = floor.harnessBin(env, platform);   // <casa>/node/current/bin/node
  var nodeDir = platform === 'win32' ? path.dirname(path.dirname(home)) : path.dirname(path.dirname(path.dirname(home)));
  return { versioned: binIn(path.join(nodeDir, 'versions', version), platform), current: home };
}

/** `<bin> --version`, o null si no arranca en el plazo. */
function probeVersion(bin) {
  var r = childProcess.spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: PROBE_MS, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  var said = String(r.stdout || '').trim();
  return !r.error && r.status === 0 && VERSION_RE.test(said) ? said : null;
}

/**
 * Con qué Node correr las pruebas. → `{ bin, exact, pinned, line }`
 *   bin     el binario elegido (el que corre si no hay otro mejor)
 *   exact   es la versión fija
 *   pinned  la versión fija, o null si la lista no se leyó
 *   line    lo que se dice en una línea, o null
 */
function choose(o) {
  o = o || {};
  var env = o.env || process.env;
  var platform = o.platform || process.platform;
  var execPath = o.execPath || process.execPath;
  var version = o.version || process.version;
  var exists = o.exists || fs.existsSync;
  var probe = o.probe || probeVersion;
  if (String(env.TYCON_PUBLIC_CI_PART || '') === 'installer-floor') return { bin: execPath, exact: false, pinned: null, line: null };
  var pin = readPin(o.root);
  if (!pin.ok) return { bin: execPath, exact: false, pinned: null, line: 'pinned-node: ' + pin.reason + ': sigo con Node ' + version };
  if (version === pin.version) return { bin: execPath, exact: true, pinned: pin.version, line: null };
  var c = candidates(env, platform, pin.version);
  var list = [c.versioned, c.current];
  for (var i = 0; i < list.length; i++) {
    if (exists(list[i]) && probe(list[i]) === pin.version) {
      return { bin: list[i], exact: true, pinned: pin.version, line: 'pinned-node: corro con el Node fijo del arnés (' + pin.version + '), no con el del PATH (' + version + ')' };
    }
  }
  var repair = floor.repairCommand(env, platform);
  var own = exists(c.current) ? probe(c.current) : null;
  if (own) {
    return { bin: c.current, exact: false, pinned: pin.version, line: 'pinned-node: el arnés fija Node ' + pin.version + ' y el suyo en esta máquina dice ' + own + ': corro con ése, el de los ganchos; lo pone al día `' + repair + '`' };
  }
  return { bin: execPath, exact: false, pinned: pin.version, line: 'pinned-node: el arnés fija Node ' + pin.version + ' y en esta máquina no está: sigo con ' + version + '; lo baja `' + repair + '`' };
}

function sameFile(a, b) {
  try { return fs.realpathSync.native(a) === fs.realpathSync.native(b); } catch (_) { return path.resolve(a) === path.resolve(b); }
}

function main(argv, env) {
  var cmd = argv[0];
  var root = null;
  for (var i = 1; i < argv.length; i++) {
    if (argv[i] === '--root' && argv[i + 1]) { root = path.resolve(argv[i + 1]); i++; } else { cmd = null; break; }
  }
  if (cmd === 'version') {
    var pin = readPin(root);
    if (!pin.ok) { process.stderr.write('pinned-node: ' + pin.reason + '\n'); return 1; }
    process.stdout.write(pin.version + '\n');
    return 0;
  }
  if (cmd === 'dir') {
    if (process.platform === 'win32') return 0;
    var c = choose({ root: root, env: env });
    if (c.line) process.stderr.write(c.line + '\n');
    if (!sameFile(c.bin, process.execPath)) process.stdout.write(path.dirname(c.bin) + '\n');
    return 0;
  }
  process.stderr.write('uso: node scripts/lib/pinned-node.js version|dir [--root <árbol>]\n');
  return 2;
}

module.exports = { readPin: readPin, candidates: candidates, choose: choose, probeVersion: probeVersion, main: main };

if (require.main === module) process.exitCode = main(process.argv.slice(2), process.env);
