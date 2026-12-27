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
 * LA FALLA PASAJERA: una falla del servidor de versiones que se arregla sola esperando (el tope de consultas, la red, el
 * servidor caído o saturado) no es «esa versión falló». El instalador anota el motivo en texto (`install-guard.sh`, el
 * `muere` de cada pedido al servidor) y `pasajera` lo reconoce por su comienzo; un texto que no reconoce es una falla de
 * verdad, como antes. Con una pasajera se vuelve a lanzar a la hora que dio el servidor (el tope) o 30 min después de
 * la falla (lo demás), y nunca antes de 30 min desde el último relanzamiento, hasta REINTENTOS veces por versión. Los
 * intentos se cuentan por los registros de este gancho posteriores a la primera falla de esa versión, no por el registro
 * del instalador: ése no repite un motivo igual. Pasado el tope, es una
 * falla de verdad y el aviso de arranque pide la contraseña. Cambiar el instalador pediría la contraseña en cada Mac (el
 * modo solo no instala una versión con otro instalador): por eso esto vive en el gancho. Modelo: GuardUpdate.tla.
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

// La falla pasajera (ver la cabecera). Los comienzos son los de los `muere` de install-guard.sh que hablan con el
// servidor de versiones (su nombre es la palabra con mayúscula: `SERVIDOR`); guard-auto-update.test.js los saca del
// instalador y da rojo si uno cambia sin cambiar acá.
const REINTENTOS = 3;
const ESPERA_MS = 30 * 60000;
const HORA_MS = 3600000;
const SERVIDOR = '[A-Z][A-Za-z]+';
const PASAJERAS = [
  { clase: 'tope', texto: 'el servidor de versiones limitó las consultas', re: new RegExp(`^${SERVIDOR} limita las consultas (?:de tu permiso|sin permiso de esta conexión) hasta las (?:(\\d{2}):(\\d{2})|dentro de una hora): `) },
  { clase: 'red', texto: 'no hubo red hasta el servidor de versiones', re: new RegExp(`^no pude preguntarle a ${SERVIDOR} por el repo \\S+ \\(`) },
  { clase: 'servidor', texto: 'el servidor de versiones no contestó bien', re: new RegExp(`^${SERVIDOR} contestó (?:5\\d\\d|429) al (?:pedir|comparar) `) },
];

/**
 * ¿El motivo anotado es una falla pasajera del servidor de versiones? `{ clase, texto, hasta }` (`hasta`: la hora del tope en ms, o null)
 * o null. Mira el último renglón no vacío del motivo, que es el del `muere`. `at` es la hora del renglón: la del tope
 * viene en hora local (HH:MM) y es la primera después de esa hora.
 */
function pasajera(reason, at) {
  const ultimo = String(reason || '').split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
  for (const p of PASAJERAS) {
    const m = p.re.exec(ultimo);
    if (!m) continue;
    let hasta = null;
    const desde = msDe(at);
    if (p.clase === 'tope' && Number.isFinite(desde)) {
      if (m[1] === undefined) hasta = desde + HORA_MS;
      else {
        const d = new Date(desde);
        d.setHours(Number(m[1]), Number(m[2]), 0, 0);
        // el instalador anota la hora sin segundos: el tope vence al final de ese minuto
        hasta = (d.getTime() < desde - 60000 ? d.getTime() + 24 * HORA_MS : d.getTime()) + 60000;
      }
    }
    return { clase: p.clase, texto: p.texto, hasta };
  }
  return null;
}

// Los lanzamientos de este gancho después de `desde` y hasta `now` (ms), por el nombre de su registro: `[ms]`, [] sin
// carpeta, o null si no se puede leer (sin poder contarlos no se reintenta: así no se relanza sin tope). Uno con fecha
// futura no cuenta: correría la hora del reintento y callaría el aviso.
function lanzamientos(logDir, desde, now) {
  let nombres;
  try { nombres = fs.readdirSync(logDir); } catch (e) { return e && e.code === 'ENOENT' ? [] : null; }
  const out = [];
  for (const n of nombres) {
    const m = /^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z\.log$/.exec(n);
    if (!m) continue;
    const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
    if (Number.isFinite(t) && t > desde && t <= now) out.push(t);
  }
  return out;
}

// ¿Se puede crear un registro en `logDir`? La carpeta, o la primera que existe hacia arriba, con permiso de escritura.
function sePuedeAnotar(logDir) {
  for (let d = path.resolve(logDir); ; d = path.dirname(d)) {
    try { fs.accessSync(d, fs.constants.W_OK); return true; } catch (e) { if (e.code !== 'ENOENT' || path.dirname(d) === d) return false; }
  }
}

// La primera falla de la misma versión que `r` (o sin versión, como `r`) desde la última actualización buena, en los
// renglones ya leídos del registro: `at` en ms. Los intentos se cuentan desde ahí, no desde la bajada: lo que se lanzó
// antes de la primera falla (varias sesiones abiertas a la vez) no es un reintento, y un motivo nuevo (otra hora del
// tope) no vuelve a cero la cuenta.
function primeraFalla(renglones, r, bajada) {
  let primera = msDe(r.at);
  for (let i = renglones.length - 1; i >= 0; i--) {
    const x = renglones[i];
    if (!x || typeof x !== 'object') continue;
    if (x.to_version) break;
    if (x.status !== 'failed' || (x.attempted_version || null) !== (r.attempted_version || null)) continue;
    const t = msDe(x.at);
    // una falla sin versión de antes de la bajada es de otra versión (como en decide)
    if (!x.attempted_version && Number.isFinite(bajada) && !(t >= bajada)) continue;
    if (Number.isFinite(t) && t < primera) primera = t;
  }
  return primera;
}

/**
 * Qué hacer con un renglón de falla `r` de la versión que corre: null si no es pasajera, o sin hora (falla de verdad,
 * como antes); si no, `{ clase, texto, intentos, agotada, hasta }`. `intentos`: los lanzamientos de este gancho después
 * de `primera` (la primera falla de esa versión; ver primeraFalla) y un segundo de margen, que el lanzamiento que
 * produjo la falla tiene su registro antes. Agotada con REINTENTOS relanzamientos (o sin poder contarlos); si no, `hasta` es
 * desde cuándo se relanza: la hora del tope o 30 min después de la falla, y nunca antes de 30 min desde el último
 * relanzamiento, que puede seguir corriendo o haber fallado igual (el instalador no repite un motivo igual).
 */
function reintento(r, { logDir, primera, now = Date.now() }) {
  const at = msDe(r && r.at);
  const p = Number.isFinite(at) && pasajera(r.reason, r.at);
  if (!p) return null;
  const desde = (Number.isFinite(primera) ? Math.min(primera, at) : at) + 1000;
  const hechos = lanzamientos(logDir, desde, now);
  // sin poder contarlos, o sin poder anotar el próximo (run no lo lanzaría): agotada, y el aviso pide la contraseña
  if (!hechos || !sePuedeAnotar(logDir)) return { ...p, intentos: null, agotada: true, hasta: null };
  if (hechos.length >= REINTENTOS) return { ...p, intentos: hechos.length, agotada: true, hasta: null };
  const despues = hechos.filter((t) => t > at + 1000);
  const ultimo = despues.length ? Math.max(...despues) : null;
  let hasta = p.clase === 'tope' ? (p.hasta !== null ? p.hasta : at + HORA_MS) : at + ESPERA_MS;
  if (ultimo !== null) hasta = Math.max(hasta, ultimo + ESPERA_MS);
  return { ...p, intentos: hechos.length, agotada: false, hasta };
}

// el gancho apagado (lo lee también el aviso de arranque: con él apagado, nadie reintenta)
const apagado = (env = process.env) => env.TYCON_GUARD_AUTO_UPDATE === '0' || env.TYCON_EVAL_SANDBOX === '1';

const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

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
  const logDir = opts.logDir || logDirDe(home);
  const now = opts.now == null ? Date.now() : Number(opts.now);
  // la falla más nueva de la versión que corre decide: pasajera con su hora cumplida se relanza; si no, se espera
  const renglones = log.map((l) => { try { return JSON.parse(l); } catch { return null; } });
  const yaFallo = (r, quien, i) => {
    const p = reintento(r, { logDir, primera: primeraFalla(renglones.slice(0, i + 1), r, bajada), now });
    if (!p) return { launch: false, reason: `${quien} ya falló (${r.reason || 'sin motivo'}): espero otra`, version };
    if (p.agotada) return { launch: false, reason: `${quien} ya falló ${p.intentos === null ? 'por el servidor de versiones y no pude contar los intentos' : `${p.intentos} veces por el servidor de versiones`} (${p.texto}): espero otra`, version };
    if (now < p.hasta) return { launch: false, reason: `${quien} no se instaló porque ${p.texto}: se reintenta sola después de las ${hhmm(p.hasta)}`, version };
    return { launch: true, reason: `${quien} no se instaló porque ${p.texto}: la reintento (intento ${p.intentos + 1} de ${REINTENTOS})`, version, reintento: true };
  };
  for (let i = renglones.length - 1; i >= 0; i--) {
    const r = renglones[i];
    if (!r || typeof r !== 'object') continue;
    // una actualización buena después de la falla: ésa ya no cuenta
    if (r.to_version) break;
    if (r.status !== 'failed') continue;
    if (version && r.attempted_version === version) return yaFallo(r, `la versión ${version}`, i);
    // una falla antes de saber la versión (sin origen fijado, sin estado, una copia que falló): si es posterior a la
    // bajada de la que corre, fue con ésta, y relanzarla en cada sesión falla igual
    if (!r.attempted_version && Number.isFinite(bajada) && msDe(r.at) >= bajada) {
      return yaFallo(r, `la actualización a ${version || 'la versión que corre'}`, i);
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
  // un reintento sin su registro no se contaría (el tope sale de los registros): no se relanza
  if (d.sinRegistro && d.reintento) return { ...d, launch: false, reason: `${d.reason}: no lo relanzo, no pude anotar el intento (${d.sinRegistro})` };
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
    if (!apagado()) {
      const d = run({});
      if (d.launch) console.log(`ℹ️ freno de producción: ${d.reason} (sin contraseña, de fondo${d.sinRegistro ? `; sin registro de su salida: ${d.sinRegistro}` : ''}).`);
      else if (d.problema) console.log(`🟠 freno de producción: ${d.reason}.`);
    }
  } catch (e) {
    console.log(`🟠 freno de producción: no pude lanzar la actualización sin contraseña (${e.message}).`);
  }
  process.exit(0);
}

module.exports = { decide, run, logDirDe, pasajera, primeraFalla, reintento, apagado, REINTENTOS };
