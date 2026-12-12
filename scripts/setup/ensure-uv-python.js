#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/**
 * ensure-uv-python.js — deja `uv` y un Python 3.11 o más en esta máquina, al instalar el arnés.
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
 * CUÁNDO. En una instalación que pidió una persona: `harness.js install` lo llama y muestra lo que dice, y el aplicador
 * lo llama cuando alguien lo corre a mano en una terminal. Y en la actualización automática: una máquina que ya tenía el
 * arnés no vuelve a correr la instalación, y sólo con el aviso de cada día podía quedar en la 6 para siempre. Ahí, si la
 * máquina está en el piloto de BMAD 7 y le falta algo, el paso de BMAD (bmad-variant.js) lo lanza de fondo
 * (`lanzarDeFondo`): un proceso aparte, separado de la consola que lo lanzó y sin entrada ni salida, que no traba el
 * arranque y termina solo (cada intento tiene su tope de 5 minutos). Así el freno de firmas no lo ve como una consola de
 * fondo viva. Lo que dice queda en su registro de la carpeta del estado (`REGISTRO`). Con lo necesario instalado, la
 * próxima actualización pone la 7. El aplicador corre también en cada arranque de sesión y en las pruebas: ahí no hace
 * nada. Nunca instala con una carpeta de usuario que no es la de la persona: es un laboratorio de prueba
 * (`esLaCasaReal`).
 *
 * Cada cosa se intenta instalar una vez por día como mucho (un sello por cosa en la carpeta del estado, que se anota
 * sólo cuando se corrió el intento); el aviso sale en cada instalación mientras falte algo.
 *
 * Apagar: TYCON_NO_UV_CHECK=1 (ni revisa ni avisa) · TYCON_UV_AUTO_INSTALL=0 (avisa, no instala).
 *
 * A mano: node scripts/setup/ensure-uv-python.js  (en una terminal instala; sale 0 siempre)
 * De fondo: node scripts/setup/ensure-uv-python.js --background --state-dir <carpeta>  (lo lanza la actualización)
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
const SELLO = { uv: 'uv-install-last-try', python: 'python311-install-last-try' };
// lo que dijo la instalación de fondo, en la carpeta del estado: nadie la mira mientras corre. Con tope: pasado, queda
// la mitad más nueva
const REGISTRO = 'uv-python-install.log';
const REGISTRO_TOPE = 64 * 1024;
// el lanzamiento de fondo, una vez por día como mucho: sin gestor, o con uv fuera del PATH, el intento no deja sello y el
// proceso se lanzaría en cada mirada
const SELLO_LANZADO = 'uv-python-background-last-launch';

/** ¿Esta carpeta de usuario es la de la persona? Un laboratorio de prueba pone otra en HOME; el sistema no la cambia. */
function esLaCasaReal(home, { platform = process.platform, real = () => os.userInfo().homedir } = {}) {
  // por la carpeta verdadera (un HOME que es un enlace cuenta como la casa), y en Windows sin distinguir mayúsculas
  const norma = (d) => { let r = path.resolve(d); try { r = fs.realpathSync(r); } catch (_) { /* no existe: tal cual */ } return platform === 'win32' ? r.toLowerCase() : r; };
  try { return Boolean(home) && norma(home) === norma(real()); } catch (_) { return false; }
}

/**
 * Las carpetas donde queda `uv` recién instalado y que el PATH de este proceso todavía no tiene. En Windows, winget deja
 * un enlace en WinGet\Links, y sin permiso para enlazar suma al PATH del usuario la carpeta del paquete
 * (WinGet\Packages\astral-sh.uv_…): se miran las dos.
 */
function carpetasNuevas(platform, env, listar = (d) => fs.readdirSync(d)) {
  const P = platform === 'win32' ? path.win32 : path.posix;
  const home = (platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir();
  if (platform === 'win32') {
    const winget = P.join(env.LOCALAPPDATA || P.join(home, 'AppData', 'Local'), 'Microsoft', 'WinGet');
    let paquetes = [];
    try { paquetes = listar(P.join(winget, 'Packages')).filter((n) => /^astral-sh\.uv_/i.test(n)).map((n) => P.join(winget, 'Packages', n)); } catch (_) { /* sin carpeta: sólo el enlace */ }
    return [P.join(winget, 'Links'), ...paquetes, P.join(home, '.local', 'bin')];
  }
  // Homebrew en Linux deja su carpeta en HOMEBREW_PREFIX; en Mac, una de las dos de siempre
  const brew = env.HOMEBREW_PREFIX ? [P.join(env.HOMEBREW_PREFIX, 'bin')] : [];
  return [P.join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', ...brew];
}

/** El entorno con esas carpetas al final del PATH, para volver a mirar después de instalar. */
function conCarpetasNuevas(env, platform, listar) {
  const sep = platform === 'win32' ? ';' : ':';
  const clave = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  const actual = String(env[clave] || '').split(sep).filter(Boolean);
  const extra = carpetasNuevas(platform, env, listar).filter((d) => !actual.includes(d));
  return Object.assign({}, env, { [clave]: actual.concat(extra).join(sep) });
}

/** El comando que instala `uv` sin administrador en esta máquina, o null si no hay uno. */
function instaladorUv(platform, has) {
  if (platform === 'win32') {
    // sin winget no se instala solo: scoop es un `.cmd` que `runReal` (sin consola) no arranca. El aviso dice cómo seguir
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

/** ¿Se intentó instalar esa cosa hace menos de un día? Un sello ilegible cuenta como vencido. */
function reciente(sello, ahora) {
  if (!sello) return false;
  try {
    const t = Number(fs.readFileSync(sello, 'utf8').trim());
    return Number.isFinite(t) && ahora - t < CADA_MS;
  } catch (_) { return false; }
}
function anotar(sello, ahora) {
  if (!sello) return;
  try { fs.mkdirSync(path.dirname(sello), { recursive: true }); fs.writeFileSync(sello, `${ahora}\n`); } catch (_) { /* sin sello: el intento no se espacia */ }
}
function borrar(sello) {
  if (!sello) return;
  try { fs.unlinkSync(sello); } catch (_) { /* no estaba */ }
}

function aviso(r, extra, { apagado = false, deFondo = false } = {}) {
  const que = r.falta === 'uv' ? 'falta `uv`' : `falta un Python ${UV.PYTHON_MIN.slice(2)} o más que \`uv\` encuentre`;
  const por = apagado ? 'y la instalación sola está apagada (TYCON_UV_AUTO_INSTALL=0)' : 'y no lo pude instalar solo';
  const lineas = [`⚠️  tycon: ${que} ${por}. Sin él, BMAD 7 no corre y esta máquina queda con la 6.`];
  if (extra) lineas.push(`    ${extra}`);
  lineas.push(`    Instalalo a mano: ${r.comando}`);
  lineas.push(deFondo ? '    La actualización lo reintenta mañana. Silenciar: TYCON_NO_UV_CHECK=1' : '    El resto del arnés se instaló igual. Silenciar: TYCON_NO_UV_CHECK=1');
  return lineas.join('\n');
}

/**
 * `{ env, platform, run, has, listar, stateDir, now, log, warn }` → `{ estado, falta, comando }`.
 * estado: 'apagado' · 'listo' (ya estaba) · 'instalado' · 'fuera-del-path' (instalado, y esta terminal no ve uv: se
 * avisa) · 'aviso' (falta algo y se avisó).
 * `run`, `has`, `listar` y `stateDir` se pasan en las pruebas.
 */
function ensure({ env = process.env, platform = process.platform, run = runReal, has = null, listar = undefined, stateDir = null, now = Date.now, log = (m) => process.stdout.write(`${m}\n`), warn = (m) => process.stderr.write(`${m}\n`), deFondo = false } = {}) {
  if (env.TYCON_NO_UV_CHECK === '1') return { estado: 'apagado', falta: null, comando: null };
  const hay = has || hasReal(env, platform);
  const mirar = (e) => {
    const r = UV.check({ env: e, platform, has: hay, run: (c, a, o = {}) => run(c, a, { env: e, timeout: o.timeout || 30000 }) });
    // en Windows, Python también con `uv python install`: no pide administrador, a diferencia del instalador de Python
    return r.falta === 'python' ? Object.assign({}, r, { comando: `uv python install ${PYTHON_A_INSTALAR}` }) : r;
  };
  let r = mirar(env);
  if (r.ok) return { estado: 'listo', falta: null, comando: null };
  const salir = (extra, o) => { warn(aviso(r, extra, { ...o, deFondo })); return { estado: 'aviso', falta: r.falta, comando: r.comando }; };
  if (env.TYCON_UV_AUTO_INSTALL === '0') return salir(null, { apagado: true });
  const sello = (cosa) => (stateDir ? path.join(stateDir, SELLO[cosa]) : null);
  const ahora = now();

  let e = env;
  // uv instalado en una carpeta que esta terminal no tiene en el PATH: anda con el PATH ampliado, pero la persona y el
  // chequeo de cada día no lo ven hasta abrir otra terminal. No se dice «instalado» a secas: se avisa
  let fueraDelPath = false;
  const terminar = (que) => {
    if (!fueraDelPath) { log(`  ✓ ${que}`); return { estado: 'instalado', falta: null, comando: null }; }
    warn(`⚠️  tycon: ${que}, pero \`uv\` quedó en una carpeta que esta terminal todavía no tiene en el PATH: abrí una terminal nueva y probá  uv --version. Si sigue sin verlo, sumá esa carpeta al PATH (con pipx: pipx ensurepath).`);
    return { estado: 'fuera-del-path', falta: null, comando: null };
  };
  if (r.falta === 'uv') {
    // ya instalado en una carpeta que esta terminal no tiene en el PATH (una reinstalación): no se corre el gestor, que
    // en ese caso sale distinto de 0 (winget, pipx) y daría un «no lo pude instalar» falso
    const ampliado = conCarpetasNuevas(env, platform, listar);
    const ya = mirar(ampliado);
    if (ya.falta !== 'uv') { e = ampliado; r = ya; fueraDelPath = true; if (r.ok) return terminar('uv ya estaba instalado.'); }
  }
  if (r.falta === 'uv') {
    const inst = instaladorUv(platform, hay);
    if (!inst) return salir(null);
    if (reciente(sello('uv'), ahora)) return salir('Ya intenté instalarlo hoy; lo reintento mañana.');
    anotar(sello('uv'), ahora);
    log(`▸ tycon: falta \`uv\` (lo pide BMAD 7). Instalando con: ${inst[0]} ${inst[1].join(' ')}`);
    const x = run(inst[0], inst[1], { env: Object.assign({}, env, { HOMEBREW_NO_AUTO_UPDATE: '1', NONINTERACTIVE: '1' }), timeout: TOPE_MS });
    if (!x || x.error || x.status !== 0) return salir(`El intento con ${inst[0]} no terminó bien${x && x.error && x.error.code === 'ETIMEDOUT' ? ' (se pasó de 5 minutos)' : ''}.`);
    e = conCarpetasNuevas(env, platform, listar);
    r = mirar(e);
    // instalado y no visible: el sello del intento se borra, así la próxima instalación (en una terminal nueva) sigue
    if (r.falta === 'uv') { borrar(sello('uv')); return salir(deFondo ? 'Se instaló, pero esta sesión todavía no lo ve: abrí una terminal o una sesión nueva y la próxima actualización lo usa.' : 'Se instaló, pero esta consola todavía no lo ve: abrí una terminal nueva y volvé a instalar el arnés.'); }
    borrar(sello('uv'));
    fueraDelPath = mirar(env).falta === 'uv';
    if (r.ok) return terminar('uv instalado.');
  }

  if (reciente(sello('python'), ahora)) return salir('Ya intenté instalarlo hoy; lo reintento mañana.');
  anotar(sello('python'), ahora);
  log(`▸ tycon: falta un Python ${UV.PYTHON_MIN.slice(2)} o más (lo pide BMAD 7). Instalando con: uv python install ${PYTHON_A_INSTALAR}`);
  const p = run('uv', ['python', 'install', PYTHON_A_INSTALAR], { env: e, timeout: TOPE_MS });
  if (!p || p.error || p.status !== 0) return salir('El intento con uv no terminó bien (¿sin red?).');
  r = mirar(e);
  if (!r.ok) return salir('Se instaló, pero uv todavía no lo encuentra.');
  borrar(sello('python'));
  return terminar(`Python ${PYTHON_A_INSTALAR} instalado con uv.`);
}

/**
 * Para `harness.js install`: corre el paso con la casa de esa instalación y devuelve lo que dijo, en renglones, para
 * mostrarlo con las notas. Con una casa que no es la de la persona (un laboratorio) no hace nada. Nunca tira: un error
 * del paso vuelve como un renglón. `run`, `has` y `platform` se pasan en las pruebas.
 */
function paraInstalar({ home, env = process.env, stateDir = null, run = undefined, has = undefined, platform = undefined } = {}) {
  if (!esLaCasaReal(home)) return [];
  const lineas = [];
  const juntar = (m) => lineas.push(...String(m).split('\n'));
  try { ensure({ env, stateDir, run, has, platform, log: juntar, warn: juntar }); } catch (e) { lineas.push(`⚠️  tycon: no pude revisar uv y Python (${String(e && e.message).split('\n')[0]}); el resto del arnés se instaló igual.`); }
  return lineas;
}

/**
 * Para la actualización automática: lanza este guion de fondo (`--background`) y no lo espera. Sólo con la casa real, con
 * los interruptores prendidos, con una carpeta del estado (sin sello los intentos no se espacian) y si `falta` (uv o
 * python) no se intentó hoy. Devuelve si lo lanzó. Nunca tira. `spawn` se pasa en las pruebas.
 */
function lanzarDeFondo({ falta, home, stateDir, env = process.env, spawn = require('child_process').spawn, now = Date.now } = {}) {
  try {
    if (env.TYCON_NO_UV_CHECK === '1' || env.TYCON_UV_AUTO_INSTALL === '0') return false;
    if (!stateDir || !SELLO[falta] || !esLaCasaReal(home)) return false;
    if (reciente(path.join(stateDir, SELLO[falta]), now()) || reciente(path.join(stateDir, SELLO_LANZADO), now())) return false;
    anotar(path.join(stateDir, SELLO_LANZADO), now());
    // separado de la consola que lo lanzó y sin nada atado: termina solo, y el freno de firmas no lo cuenta como una consola
    // de fondo viva. Corre desde la casa: en Windows `cmd` busca primero en la carpeta actual
    const hijo = spawn(process.execPath, [__filename, '--background', '--state-dir', stateDir], { detached: true, stdio: 'ignore', windowsHide: true, cwd: home, env });
    // un lanzamiento que falla espera hasta mañana (al revés, un fallo fijo se relanzaría en cada mirada): queda dicho
    if (hijo && typeof hijo.on === 'function') hijo.on('error', (e) => anotarEnElRegistro(stateDir, `⚠️  tycon: no pude lanzar la instalación de fondo (${e && e.code ? e.code : 'error'}); lo reintento mañana`, now));
    if (hijo && typeof hijo.unref === 'function') hijo.unref();
    return true;
  } catch (e) {
    if (stateDir) anotarEnElRegistro(stateDir, `⚠️  tycon: no pude lanzar la instalación de fondo (${String(e && e.message).split('\n')[0]}); lo reintento mañana`, now);
    return false;
  }
}

/** Una línea en el registro de la instalación de fondo, con su hora. Pasado el tope, antes quedan las líneas enteras más nuevas. */
function anotarEnElRegistro(stateDir, linea, now = Date.now) {
  const archivo = path.join(stateDir, REGISTRO);
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    try {
      if (fs.statSync(archivo).size > REGISTRO_TOPE) {
        // por bytes, y desde el primer renglón entero: un recorte por caracteres podía pasar del tope o partir una línea
        const cola = fs.readFileSync(archivo).subarray(-REGISTRO_TOPE / 2);
        const corte = cola.indexOf(10);
        fs.writeFileSync(archivo, corte >= 0 ? cola.subarray(corte + 1) : Buffer.alloc(0));
      }
    } catch (_) { /* sin registro todavía */ }
    fs.appendFileSync(archivo, `[${new Date(now()).toISOString()}] ${linea}\n`);
  } catch (_) { /* sin registro: el aviso de cada día sigue */ }
}

/** El proceso de fondo: corre el paso y deja lo que dijo en su registro. Devuelve lo que devolvió `ensure`. */
function deFondo({ env = process.env, platform = process.platform, run = undefined, has = undefined, stateDir, now = Date.now } = {}) {
  const anotarLinea = (m) => anotarEnElRegistro(stateDir, m, now);
  anotarLinea('de fondo, en la actualización');
  try { return ensure({ env, platform, run, has, stateDir, now, log: anotarLinea, warn: anotarLinea, deFondo: true }); } catch (e) {
    anotarLinea(`⚠️  tycon: no pude revisar uv y Python (${String(e && e.message).split('\n')[0]})`);
    return { estado: 'aviso', falta: null, comando: null };
  }
}

module.exports = { ensure, paraInstalar, lanzarDeFondo, deFondo, esLaCasaReal, instaladorUv, conCarpetasNuevas, SELLO, SELLO_LANZADO, REGISTRO, REGISTRO_TOPE };

if (require.main === module && process.argv.includes('--background')) {
  // lanzado por la actualización: sin terminal, y sólo con la casa de la persona y la carpeta del estado que le dijeron.
  // La casa es la misma que miró la actualización (`os.homedir()`): en Windows con HOME de Git Bash, HOME no lo es
  const i = process.argv.indexOf('--state-dir');
  const stateDir = i > 0 ? process.argv[i + 1] : null;
  if (stateDir && esLaCasaReal(os.homedir())) deFondo({ stateDir });
  process.exit(0);
}

if (require.main === module) {
  // el aplicador corre en cada arranque y en las pruebas, con la salida a un caño: sólo a mano, en una terminal, y con
  // la casa de la persona
  if (!process.stdout.isTTY || !esLaCasaReal(process.env.HOME || process.env.USERPROFILE)) process.exit(0);
  let stateDir = null;
  try { stateDir = require('../../skills/tycon-pipeline/scripts/lib/state-dir.js').stateDir(); } catch (_) { /* sin sello: el intento no se espacia */ }
  try { ensure({ stateDir }); } catch (e) { process.stderr.write(`⚠️  tycon: no pude revisar uv y Python (${String(e && e.message).split('\n')[0]}); el resto del arnés se instaló igual.\n`); }
  process.exit(0);
}
