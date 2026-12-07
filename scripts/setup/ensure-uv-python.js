#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * ensure-uv-python.js — deja `uv` y un Python 3.11 o más en esta máquina, al instalar o actualizar el arnés.
 *
 * POR QUÉ EXISTE. BMAD 7 corre sus guiones con `uv run` y un Python 3.11 o más. Sin ellos la máquina se queda con la 6
 * y lo avisa cada día (uv-check.js). Son requisitos de la instalación, en Mac, Linux y Windows: el instalador los revisa
 * y, si faltan, los instala.
 *
 * QUÉ HACE. Si `uv` y el Python ya están, no dice nada. Si falta algo:
 *   · `uv`, sin pedir administrador: Homebrew (Mac, y Linux con Homebrew), winget (Windows) o pipx (Linux). Un gestor
 *     que pide `sudo` (dnf, pacman, apt) no se corre: el instalador no puede quedarse esperando una contraseña.
 *   · Python: `uv python install 3.12`, que no pide administrador en ningún sistema.
 * Si no puede, avisa con el paso exacto y sale 0: el instalador sigue con lo demás. Nunca baja un instalador para
 * pasarlo a un shell (el freno de mano lo niega).
 *
 * El intento de instalar se hace una vez por día como mucho (el sello `uv-python-install-last-try` en la carpeta del
 * estado); el aviso sale en cada instalación mientras falte algo.
 *
 * Apagar: TYCON_NO_UV_CHECK=1 (ni revisa ni avisa) · TYCON_UV_AUTO_INSTALL=0 (avisa, no instala).
 *
 * A mano: node scripts/setup/ensure-uv-python.js  (sale 0 siempre)
 * Casos: scripts/tests/ensure-uv-python.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const UV = require('../lib/uv-check.js');

const PYTHON_A_INSTALAR = '3.12';
const CADA_MS = 24 * 60 * 60 * 1000;
// brew, winget y la descarga de Python pueden tardar; el instalador no puede quedar colgado
const TOPE_MS = 5 * 60 * 1000;
const SELLO = 'uv-python-install-last-try';

/** Las carpetas donde queda `uv` recién instalado y que el PATH de este proceso todavía no tiene. */
function carpetasNuevas(platform, env) {
  const P = platform === 'win32' ? path.win32 : path.posix;
  const home = (platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir();
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || P.join(home, 'AppData', 'Local');
    return [P.join(local, 'Microsoft', 'WinGet', 'Links'), P.join(home, '.local', 'bin')];
  }
  // Homebrew en Linux deja su carpeta en HOMEBREW_PREFIX; en Mac, una de las dos de siempre
  const brew = env.HOMEBREW_PREFIX ? [P.join(env.HOMEBREW_PREFIX, 'bin')] : [];
  return [P.join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', ...brew];
}

/** El entorno con esas carpetas al final del PATH, para volver a mirar después de instalar. */
function conCarpetasNuevas(env, platform) {
  const sep = platform === 'win32' ? ';' : ':';
  const clave = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  const actual = String(env[clave] || '').split(sep).filter(Boolean);
  const extra = carpetasNuevas(platform, env).filter((d) => !actual.includes(d));
  return Object.assign({}, env, { [clave]: actual.concat(extra).join(sep) });
}

/** El comando que instala `uv` sin administrador en esta máquina, o null si no hay uno. */
function instaladorUv(platform, has) {
  if (platform === 'win32') {
    return has('winget') ? ['winget', ['install', '--id=astral-sh.uv', '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements']] : null;
  }
  if (has('brew')) return ['brew', ['install', 'uv']];
  if (platform !== 'darwin' && has('pipx')) return ['pipx', ['install', 'uv']];
  return null;
}

function runReal(cmd, args, { env, timeout }) {
  return spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, env, timeout, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
}
function hasReal(env, platform) {
  return (cmd) => spawnSync(platform === 'win32' ? 'where' : 'which', [cmd], { encoding: 'utf8', windowsHide: true, env }).status === 0;
}

/** ¿Se intentó instalar hace menos de un día? Un sello ilegible cuenta como vencido. */
function reciente(sello, ahora) {
  if (!sello) return false;
  try {
    const t = Number(fs.readFileSync(sello, 'utf8').trim());
    return Number.isFinite(t) && ahora - t < CADA_MS;
  } catch (_) { return false; }
}
function anotar(sello, ahora) {
  if (!sello) return false;
  try { fs.mkdirSync(path.dirname(sello), { recursive: true }); fs.writeFileSync(sello, `${ahora}\n`); return true; } catch (_) { return false; }
}

function aviso(r, extra) {
  const que = r.falta === 'uv' ? 'falta `uv`' : `falta un Python ${UV.PYTHON_MIN.slice(2)} o más que \`uv\` encuentre`;
  const lineas = [`⚠️  tycon: ${que} y no lo pude instalar solo. Sin él, BMAD 7 no corre y esta máquina queda con la 6.`];
  if (extra) lineas.push(`    ${extra}`);
  lineas.push(`    Instalalo a mano: ${r.comando}`);
  lineas.push('    El resto del arnés se instaló igual. Silenciar: TYCON_NO_UV_CHECK=1');
  return lineas.join('\n');
}

/**
 * `{ env, platform, run, has, stateDir, now, log, warn }` → `{ estado, falta, comando }`.
 * estado: 'apagado' · 'listo' (ya estaba) · 'instalado' · 'aviso' (falta algo y se avisó).
 * `run`, `has` y `stateDir` se pasan en las pruebas.
 */
function ensure({ env = process.env, platform = process.platform, run = runReal, has = null, stateDir = null, now = Date.now, log = (m) => process.stdout.write(`${m}\n`), warn = (m) => process.stderr.write(`${m}\n`) } = {}) {
  if (env.TYCON_NO_UV_CHECK === '1') return { estado: 'apagado', falta: null, comando: null };
  const hay = has || hasReal(env, platform);
  const mirar = (e) => UV.check({ env: e, platform, has: hay, run: (c, a, o = {}) => run(c, a, { env: e, timeout: o.timeout || 30000 }) });
  let r = mirar(env);
  if (r.ok) return { estado: 'listo', falta: null, comando: null };

  // en Windows, Python también con `uv python install`: no pide administrador, a diferencia del instalador de Python
  if (r.falta === 'python') r = Object.assign({}, r, { comando: `uv python install ${PYTHON_A_INSTALAR}` });
  const salir = (extra) => { warn(aviso(r, extra)); return { estado: 'aviso', falta: r.falta, comando: r.comando }; };

  if (env.TYCON_UV_AUTO_INSTALL === '0') return salir(null);
  const sello = stateDir ? path.join(stateDir, SELLO) : null;
  const ahora = now();
  if (reciente(sello, ahora)) return salir('Ya intenté instalarlo hoy; lo reintento mañana.');
  const anotado = anotar(sello, ahora);

  let e = env;
  if (r.falta === 'uv') {
    const inst = instaladorUv(platform, hay);
    if (!inst) return salir(null);
    log(`▸ tycon: falta \`uv\` (lo pide BMAD 7). Instalando con: ${inst[0]} ${inst[1].join(' ')}`);
    const x = run(inst[0], inst[1], { env: Object.assign({}, env, { HOMEBREW_NO_AUTO_UPDATE: '1', NONINTERACTIVE: '1' }), timeout: TOPE_MS });
    if (!x || x.error || x.status !== 0) return salir(`El intento con ${inst[0]} no terminó bien${x && x.error && x.error.code === 'ETIMEDOUT' ? ' (se pasó de 5 minutos)' : ''}.`);
    e = conCarpetasNuevas(env, platform);
    r = mirar(e);
    if (r.falta === 'uv') return salir('Se instaló, pero esta consola todavía no lo ve: abrí una terminal nueva y volvé a instalar el arnés.');
    if (r.ok) { log('  ✓ uv instalado.'); return { estado: 'instalado', falta: null, comando: null }; }
    r = Object.assign({}, r, { comando: `uv python install ${PYTHON_A_INSTALAR}` });
  }

  log(`▸ tycon: falta un Python ${UV.PYTHON_MIN.slice(2)} o más (lo pide BMAD 7). Instalando con: uv python install ${PYTHON_A_INSTALAR}`);
  const p = run('uv', ['python', 'install', PYTHON_A_INSTALAR], { env: e, timeout: TOPE_MS });
  if (!p || p.error || p.status !== 0) return salir('El intento con uv no terminó bien (¿sin red?).');
  r = mirar(e);
  if (!r.ok) return salir('Se instaló, pero uv todavía no lo encuentra.');
  log(`  ✓ Python ${PYTHON_A_INSTALAR} instalado con uv.`);
  if (sello && anotado) { try { fs.unlinkSync(sello); } catch (_) { /* queda el sello: sólo espacia el próximo intento */ } }
  return { estado: 'instalado', falta: null, comando: null };
}

module.exports = { ensure, instaladorUv, conCarpetasNuevas, SELLO };

if (require.main === module) {
  let stateDir = null;
  try { stateDir = require('../../skills/tycon-pipeline/scripts/lib/state-dir.js').stateDir(); } catch (_) { /* sin sello: el intento no se espacia */ }
  try { ensure({ stateDir }); } catch (e) { process.stderr.write(`⚠️  tycon: no pude revisar uv y Python (${String(e && e.message).split('\n')[0]}); el resto del arnés se instaló igual.\n`); }
  process.exit(0);
}
