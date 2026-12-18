#!/usr/bin/env node
'use strict';
// harness-startup.js — hook de SessionStart del lado Codex: el arranque de una sesión de Codex ACTUALIZA el arnés
//
// ── POR QUÉ EXISTE ──────────────────────────────────────────────────────────────────────────────────────────────────
// La actualización del arnés la dispara la línea de arranque de Claude Code (`settings.json` → la copia fija
// `bootstrap.js` → `harness.js startup`). `harness-maintain.sh` lanza el aplicador de
// fondo y NO actualiza: una máquina que sólo usa Codex se quedaría en la versión con que se instaló, para siempre y sin
// una palabra. Y es un guion de shell: en Windows sin Git Bash no corre.
//
// ── QUÉ HACE ──────────────────────────────────────────────────────────────────────────────────────────────────────
// Lo mismo que la línea de arranque de Claude Code, desde Node (anda igual en Mac, Linux y Windows):
//   1. Corre la COPIA FIJA de arranque —`<estado>/harness/bootstrap.js`, fuera del árbol que se actualiza—, que lanza
//      `harness.js startup` con sus topes de siempre (la red, el candado, y lo largo aparte del hook). Lo que
//      imprime (el aviso de una versión disponible, de una retención) sale por acá, a la sesión.
//   2. Si la copia fija sale distinto de 0 (el árbol no arranca), lanza el respaldo en shell que vive a su lado
//      (`bootstrap-fallback.sh`, o `.ps1` en Windows), desprendido de la sesión: repara o vuelve a la versión anterior.
//   3. Sin copia fija (una máquina con Codex desplegado y sin el mecanismo de instalación), el aplicador
//      del árbol, de fondo y desprendido de la sesión.
// Dónde está el estado lo dice scripts/setup/harness/tycon-home.js (una máquina sin Claude Code lo tiene en
// `~/.tycon/state`).
//
// Sale 0 SIEMPRE y nunca frena: un hook de arranque que falla o bloquea es peor que uno que no corre.
// Apagar: `TYCON_UPDATE=0` (lo lee `harness.js startup`) · `TYCON_NO_AUTOINSTALL=1` (el aplicador).
// `TYCON_MAINTAIN_CMD`: variable de PRUEBA (el banco de controles): el comando que se lanza en vez de todo lo de arriba.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const TREE = path.resolve(__dirname, '..', '..');
const STARTUP_TIMEOUT_MS = 90 * 1000;

/** La carpeta del estado, o null si no se puede saber (un árbol sin tycon-home.js). */
function stateDir() {
  try { return require(path.join(TREE, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(os.homedir()); } catch (_) { return null; }
}

/** Lanza un comando desprendido de la sesión (doble salida: no muere cuando la sesión cierra) y no lo espera. */
function detach(bin, args) {
  try {
    const child = spawn(bin, args, { detached: true, stdio: 'ignore', env: process.env, windowsHide: true });
    child.on('error', () => { /* sin el binario: no hay mantenimiento esta vez */ });
    child.unref();
  } catch (_) { /* nunca frena el arranque */ }
}

/**
 * Cómo se lanza un `.ps1` de fondo en Windows: por `cmd /c start "" /b pwsh …`, no con pwsh desprendido.
 * Desde un node que sale enseguida (como este hook): pwsh desprendido (con la ventana oculta o sin
 * ocultar) no llega a correr el guion, y sin desprender lo corta la salida de node; por `cmd start` corre siempre, en
 * 0,2 a 0,6 s. `start` va con la ruta entera de pwsh: sin pwsh en el PATH, `start` abriría el diálogo «Windows no
 * encuentra pwsh» en cada arranque, así que sin él queda la forma de antes, que falla callada. Una ruta con `%` o comilla
 * doble tampoco va por cmd (la leería como variable o cortaría el comando). Devuelve `[programa, argumentos, opciones]`.
 */
function pwshLaunch(file, env, exists = fs.existsSync) {
  const pwshArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file];
  const bin = pwshOnPath(env, exists);
  if (!bin || /[%"]/.test(file + bin)) return ['pwsh', pwshArgs, { detached: true, stdio: 'ignore', env, windowsHide: true }];
  const line = `/d /s /c "start "" /b "${bin}" ${pwshArgs.slice(0, -1).join(' ')} "${file}""`;
  return [(env && env.ComSpec) || 'cmd.exe', [line], { detached: true, stdio: 'ignore', env, windowsHide: true, windowsVerbatimArguments: true }];
}

/** La ruta entera de `pwsh.exe` en el PATH de Windows del entorno (la variable puede llamarse Path), o null. */
function pwshOnPath(env, exists) {
  const key = Object.keys(env || {}).find((k) => k.toUpperCase() === 'PATH');
  for (const dir of String((key && env[key]) || '').split(';')) {
    const d = dir.trim().replace(/^"(.*)"$/, '$1');
    if (!d) continue;
    const candidate = path.win32.join(d, 'pwsh.exe');
    try { if (exists(candidate)) return candidate; } catch (_) { /* una carpeta que no se puede mirar: la siguiente */ }
  }
  return null;
}

/** Un `.ps1` de fondo en Windows, desprendido de la sesión (`pwshLaunch`). */
function detachPwsh(file) {
  try {
    const [bin, args, opts] = pwshLaunch(file, process.env);
    const child = spawn(bin, args, { ...opts, windowsHide: true });
    child.on("error", () => { /* sin cmd ni pwsh: no hay respaldo esta vez */ });
    child.unref();
  } catch (_) { /* nunca frena el arranque */ }
}

function main() {
  // el banco de controles lo corre hermético: sólo dispara lo que se le dice
  const override = process.env.TYCON_MAINTAIN_CMD;
  if (override) { if (fs.existsSync(override)) detach('bash', [override]); return; }

  const state = stateDir();
  const fixedDir = state ? path.join(state, 'harness') : null;
  const bootstrap = fixedDir ? path.join(fixedDir, 'bootstrap.js') : null;
  if (bootstrap && fs.existsSync(bootstrap)) {
    const r = spawnSync(process.execPath, [bootstrap], { windowsHide: true, encoding: 'utf8', env: process.env, timeout: STARTUP_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
    if (r.stdout) process.stdout.write(r.stdout);
    if (r.status === 0) return;
    // la copia fija no pudo arrancar el programa: el respaldo en shell de su misma carpeta, como en la línea de Claude
    // Code. Desprendido de la sesión: puede correr un instalador entero, y un hook de arranque no espera eso
    const win = process.platform === 'win32';
    const fallback = path.join(fixedDir, win ? 'bootstrap-fallback.ps1' : 'bootstrap-fallback.sh');
    if (fs.existsSync(fallback)) { if (win) detachPwsh(fallback); else detach('bash', [fallback]); }
    return;
  }

  // con el mecanismo instalado (hay estado) y sin su copia fija: no es «una máquina de antes», es una copia fija que
  // falta; el aplicador suelto de Claude Code acá sería un enchufe a espaldas de la persona
  if (state && fs.existsSync(path.join(state, 'harness-state.json'))) {
    process.stdout.write(`arnés: falta la copia fija de arranque en ${fixedDir}: el arnés no se actualiza en esta sesión; la repone node <árbol>/scripts/setup/harness.js install --version latest\n`);
    return;
  }
  // sin el mecanismo de instalación: el mantenimiento sin el mecanismo (el aplicador del árbol, de fondo)
  if (process.env.TYCON_NO_AUTOINSTALL === '1') return;
  const win = process.platform === 'win32';
  const applier = path.join(TREE, 'scripts', win ? 'install-tycon-hooks.ps1' : 'install-tycon-hooks.sh');
  if (fs.existsSync(applier)) { if (win) detachPwsh(applier); else detach('bash', [applier]); }
}

module.exports = { pwshLaunch };

if (require.main === module) {
  try { main(); } catch (_) { /* un hook de arranque nunca frena una sesión */ }
  process.exit(0);
}
