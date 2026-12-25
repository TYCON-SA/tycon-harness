#!/usr/bin/env node
/**
 * guard-auto-update.js — al abrir la sesión, lanza la actualización del freno de producción sin contraseña cuando
 * corresponde. Casos: scripts/tests/guard-auto-update.test.js y update-guard.test.sh (T29).
 *
 * POR QUÉ EXISTE: `install-guard.sh --allow-auto-update` deja un permiso de sudo para `/opt/tycon/setup/update-guard.sh`,
 * pero nada lo corría: el freno quedaba viejo hasta que la persona lo reinstalaba con su contraseña.
 *
 * CUÁNDO LANZA: con `/opt/tycon` (Mac; en Windows no hay), la marca de root del permiso
 * (`/opt/tycon/production/auto-update.json`), `guard.update: auto` en el perfil del equipo, una versión bajada
 * (`~/.tycon/harness`, con su manifiesto) distinta de la instalada (`production/installed-release.json`), y sin una falla
 * anotada de esa misma versión en `production/update-log.jsonl` (no reintenta hasta que llegue otra).
 *
 * CÓMO: `sudo -n /opt/tycon/setup/update-guard.sh` como proceso aparte, sin esperarlo, con su salida a un registro de la
 * carpeta de estado. Un gancho corre fuera de la terminal de la sesión, así que un freno instalado que frena todo no lo
 * frena: la versión arreglada se instala sola (salvo que cambie el intérprete, el lanzador o la puerta, que piden la
 * contraseña). Nunca bloquea ni cambia nada él mismo: sale 0. Off: TYCON_GUARD_AUTO_UPDATE=0.
 *
 * CASA DE PRUEBA: con una HOME que no es la de la cuenta (la arman las pruebas y los laboratorios), no lanza nada.
 */
'use strict';
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
// en una sesión, lo que es sólo información no se dice (scripts/lib/startup-audience.js, T-1028)
if (require.main === module) try { require('../lib/startup-audience.js').install({ name: 'guard-auto-update', script: __filename }); } catch { /* sin la pieza, el aviso sale entero */ }
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ARBOL = path.resolve(__dirname, '..', '..');

// Corre `<sudo> -n <ruta>` y anota `exit=N`; 127 si sudo no arranca, como el shell.
const ESPERAR_A_SUDO = "const r = require('child_process').spawnSync(process.argv[1], ['-n', process.argv[2]], { stdio: 'inherit' });"
  + ' console.log(`exit=${r.error ? 127 : r.status ?? 128}`);';

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// `{ valor: 'auto' | 'password' }`, o `{ error }` si no se pudo leer: «no pude leer» no es «la organización no eligió».
function guardUpdate(arnes, home) {
  try {
    const c = require(path.join(ARBOL, 'scripts', 'lib', 'tycon-config.js')).cargar({ env: {}, arnes, home });
    const roto = (c.errores || []).find((e) => e.clave === 'guard.update' || !e.clave);
    if (roto) return { error: roto.mensaje || roto.motivo || String(roto.clave || 'la configuración') };
    return { valor: c.valores.guard && c.valores.guard.update === 'auto' ? 'auto' : 'password' };
  } catch (e) { return { error: e.message }; }
}

// El juicio del aviso de arranque: ¿el freno instalado quedó viejo contra el arnés que corre? Lanza si no pudo compararlo.
function frenoViejo() {
  const j = require(path.join(ARBOL, 'scripts', 'hooks', 'production-notice.js')).juzgar({ soloLeer: true });
  if (!j || j.autorizada === false) throw new Error('el aviso de arranque no juzgó esta máquina');
  return j.viejo === true;
}

const msDe = (at) => { const t = Date.parse(at); return Number.isFinite(t) ? t : NaN; };

/** ¿Corresponde lanzar? `{ launch, reason, version }`. `root` es la raíz del sistema (en pruebas, una falsa). */
function decide(opts = {}) {
  const { root = '/', home = os.homedir(), arnes } = opts;
  const opt = path.join(root, 'opt', 'tycon');
  const prod = path.join(opt, 'production');
  if (!fs.existsSync(opt)) return { launch: false, reason: 'sin /opt/tycon: esta máquina no tiene el freno' };
  if (!fs.existsSync(path.join(prod, 'auto-update.json'))) return { launch: false, reason: 'sin el permiso de actualizarse sola' };
  // una casa de prueba (la HOME no es la de la cuenta, según el sistema) no actualiza el freno de la máquina: el
  // actualizador es de la máquina entera. Sin saber la carpeta de la cuenta, como siempre. Ver scripts/lib/sandbox-home.js
  try {
    const casa = require(path.join(ARBOL, 'scripts', 'lib', 'sandbox-home.js'));
    if (casa.isSandboxHome(home, opts.accountHome !== undefined ? opts.accountHome : casa.accountHome())) {
      return { launch: false, reason: 'la casa de esta sesión no es la de la cuenta: el freno de la máquina no se toca desde acá' };
    }
  } catch (_) { /* sin el ayudante: como siempre */ }
  const corre = path.resolve(arnes || path.join(home, '.tycon', 'harness'));
  const eleccion = guardUpdate(corre, home);
  if (eleccion.error) return { launch: false, problema: true, reason: `no pude leer si la organización eligió que se actualice sola (${eleccion.error})` };
  if (eleccion.valor !== 'auto') return { launch: false, reason: 'la organización no eligió que se actualice sola' };
  const rel = readJson(path.join(corre, '.tycon-release.json'));
  if (!rel || typeof rel.commit !== 'string') return { launch: false, reason: 'el arnés que corre no es una versión bajada' };
  const inst = readJson(path.join(prod, 'installed-release.json'));
  if (inst && inst.commit === rel.commit) return { launch: false, reason: 'el freno está al día' };
  const version = typeof rel.version === 'string' ? rel.version : null;
  // otra versión del arnés no es un freno viejo: se lanza sólo si el aviso de arranque lo juzga viejo
  try {
    if (!(opts.isStale || frenoViejo)()) return { launch: false, reason: 'el freno está al día: la versión que corre no lo cambia', version };
  } catch (e) {
    return { launch: false, problema: true, reason: `no pude saber si el freno quedó viejo (${e.message}): no lanzo nada`, version };
  }
  // la bajada de la versión que corre: una falla sin versión anotada después de ella es de esta versión
  const bajada = msDe(rel.downloaded_at);
  const log = (() => { try { return fs.readFileSync(path.join(prod, 'update-log.jsonl'), 'utf8').split('\n').filter((l) => l.trim()); } catch { return []; } })();
  for (let i = log.length - 1; i >= 0; i--) {
    let r;
    try { r = JSON.parse(log[i]); } catch { continue; }
    if (!r || typeof r !== 'object') continue;
    // una actualización buena después de la falla: ésa ya no cuenta
    if (r.to_version) break;
    if (r.status !== 'failed') continue;
    if (version && r.attempted_version === version) return { launch: false, reason: `la versión ${version} ya falló (${r.reason || 'sin motivo'}): espero otra`, version };
    // una falla antes de saber la versión (sin origen fijado, sin estado, una copia que falló): si es posterior a la
    // bajada de la que corre, fue con ésta, y relanzarla en cada sesión falla igual
    if (!r.attempted_version && Number.isFinite(bajada) && msDe(r.at) >= bajada) {
      return { launch: false, reason: `la actualización a ${version || 'la versión que corre'} ya falló (${r.reason || 'sin motivo'}): espero otra`, version };
    }
  }
  return { launch: true, reason: `el freno quedó viejo: lanzo la actualización a ${version || 'la versión que corre'}`, version };
}

/** Lanza la actualización si corresponde, sin esperarla. Devuelve lo que decidió. */
function run(opts = {}) {
  const d = decide(opts);
  if (!d.launch) return d;
  const root = opts.root || '/';
  const logDir = opts.logDir || logDirDe(opts.home || os.homedir());
  let out = 'ignore';
  try {
    fs.mkdirSync(logDir, { recursive: true });
    out = fs.openSync(path.join(logDir, `${new Date().toISOString().replace(/[:.]/g, '-')}.log`), 'a');
  } catch (e) { d.sinRegistro = e.code || e.message; }
  // `exit=N` al final del registro: si sudo no arranca (pide contraseña, falta la regla), el aviso de arranque lo lee.
  // Sin shell: un node de fondo corre sudo con la ruta como argumento y anota con qué salió.
  const child = spawn(process.execPath, ['-e', ESPERAR_A_SUDO, opts.sudo || 'sudo', path.join(root, 'opt', 'tycon', 'setup', 'update-guard.sh')], {
    detached: true, stdio: ['ignore', out, out], env: opts.env || process.env, cwd: '/', windowsHide: true,
  });
  child.on('error', () => { /* sin node: el registro queda sin `exit=` y el aviso no da la actualización por arrancada */ });
  child.unref();
  if (typeof out === 'number') { try { fs.closeSync(out); } catch { /* nada */ } }
  return d;
}

/** La carpeta de los registros del gancho: la lee también el aviso de arranque (guard-update-notice.js). */
function logDirDe(home) {
  return path.join(require(path.join(ARBOL, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(home), 'guard-auto-update');
}

if (require.main === module) {
  try {
    if (process.env.TYCON_GUARD_AUTO_UPDATE !== '0' && process.env.TYCON_EVAL_SANDBOX !== '1') {
      const d = run({});
      if (d.launch) console.log(`ℹ️ freno de producción: ${d.reason} (sin contraseña, de fondo${d.sinRegistro ? `; sin registro de su salida: ${d.sinRegistro}` : ''}).`);
      else if (d.problema) console.log(`🟠 freno de producción: ${d.reason}.`);
    }
  } catch (e) {
    console.log(`🟠 freno de producción: no pude lanzar la actualización sin contraseña (${e.message}).`);
  }
  process.exit(0);
}

module.exports = { decide, run, logDirDe };
