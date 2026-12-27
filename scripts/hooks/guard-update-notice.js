#!/usr/bin/env node
/**
 * guard-update-notice.js — al abrir la sesión: compara si esta máquina tiene el permiso de actualizar el freno de
 * producción sin contraseña con lo que eligió la organización (`guard.update` del perfil del equipo), y muestra la última
 * actualización que hizo sola. Casos: scripts/tests/guard-update-notice.test.sh.
 *
 * POR QUÉ EXISTE: el permiso de sudo de una máquina lo pone y lo saca su persona, con su contraseña; lo que elige la
 * organización desde el sitio no lo cambia solo. Sin este aviso, una organización que vuelve a «con la contraseña» sigue
 * con máquinas que se actualizan solas, y una que elige «solo» no se entera de qué máquinas no instalaron el permiso.
 *
 * QUÉ MIRA: la marca de root `/opt/tycon/production/auto-update.json` (la deja `install-guard.sh --allow-auto-update`)
 * contra `guard.update`, en las dos direcciones, con el comando exacto para corregirlo. Coincidiendo con el permiso puesto,
 * muestra el último renglón de `production/update-log.jsonl`. Un valor roto se toma como «con la contraseña» y se dice;
 * un perfil que no se lee, también se dice.
 *
 * Nunca cambia nada ni bloquea: imprime y sale 0. Sólo habla en una máquina con el freno instalado (/opt/tycon).
 * Off: TYCON_GUARD_UPDATE_NOTICE=0. En pruebas, TYCON_PROD_ROOT es la raíz de sistema falsa y TYCON_GUIDES_DIR el arnés
 * cuyo perfil se lee (sin ellas, /opt de verdad y el arnés de este archivo).
 */
'use strict';
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
// en una sesión, lo que es sólo información no se dice (scripts/lib/startup-audience.js, T-1028)
if (require.main === module) try { require('../lib/startup-audience.js').install({ name: 'guard-update-notice', script: __filename }); } catch { /* sin la pieza, el aviso sale entero */ }
const fs = require('fs');
const path = require('path');

const ARBOL = path.resolve(__dirname, '..', '..');
const INSTALADOR = path.join(ARBOL, 'scripts', 'production', 'install-guard.sh');

function leerEleccion(arnes) {
  // el lector de ESTE árbol; la clave vale sólo desde el perfil del equipo
  try {
    const c = require(path.join(ARBOL, 'scripts', 'lib', 'tycon-config.js')).cargar({ env: {}, arnes });
    const rota = (c.errores || []).find((e) => e.clave === 'guard.update');
    if (rota) return { valor: 'password', aviso: `guard.update está roto en el perfil del equipo (${rota.motivo}): lo tomo como «con la contraseña»` };
    const ilegible = (c.errores || []).find((e) => !e.clave);
    if (ilegible) return { valor: null, aviso: `no pude leer lo que eligió la organización para actualizar el freno (${ilegible.archivo}: ${ilegible.motivo})` };
    return { valor: c.valores.guard && c.valores.guard.update === 'auto' ? 'auto' : 'password' };
  } catch (e) {
    return { valor: null, aviso: `no pude leer lo que eligió la organización para actualizar el freno (${e.message})` };
  }
}

const cuando = (at) => (at ? ` (${String(at).slice(0, 16).replace('T', ' ')} UTC)` : '');
const comandoConContrasena = (arnes) => `sudo bash ${path.join(arnes || ARBOL, 'scripts', 'production', 'install-guard.sh')}`;

/** Los renglones legibles del registro de actualizaciones: `{ renglones }` o `{ problema }`. Sin archivo, vacío. */
function leerRegistro(registro) {
  let lineas;
  try { lineas = fs.readFileSync(registro, 'utf8').split('\n').filter((l) => l.trim()); } catch (e) {
    return e && e.code === 'ENOENT' ? { renglones: [], total: 0 } : { problema: `no pude leer el registro de actualizaciones (${(e && e.code) || e})` };
  }
  const renglones = [];
  for (const l of lineas) { try { const r = JSON.parse(l); if (r && typeof r === 'object') renglones.push(r); } catch { /* un renglón ilegible no cuenta */ } }
  return { renglones, total: lineas.length };
}

// La versión instalada según su constancia (la deja install-guard.sh, con o sin contraseña), o null.
function versionInstalada(prod) {
  try { const v = JSON.parse(fs.readFileSync(path.join(prod, 'installed-release.json'), 'utf8')).version; if (typeof v === 'string' && v) return v; } catch { /* sin constancia */ }
  return null;
}

// Compara dos versiones por sus números (2026.11.09.3): <0, 0 o >0; null si alguna no tiene números.
function compararVersiones(a, b) {
  const na = String(a || '').match(/\d+/g);
  const nb = String(b || '').match(/\d+/g);
  if (!na || !nb) return null;
  for (let i = 0; i < Math.max(na.length, nb.length); i++) {
    const d = Number(na[i] || 0) - Number(nb[i] || 0);
    if (d) return d;
  }
  return 0;
}

// La versión que sigue andando: la última que se actualizó sola, o la instalada con contraseña si es igual o más nueva
// (una instalación con contraseña no deja renglón en el registro).
function laQueAnda(renglones, prod) {
  const inst = versionInstalada(prod);
  for (let i = renglones.length - 1; i >= 0; i--) {
    if (!renglones[i].to_version) continue;
    const c = compararVersiones(inst, renglones[i].to_version);
    return c !== null && c >= 0 ? inst : renglones[i].to_version;
  }
  return inst || 'la instalada';
}

// Una falla que una instalación posterior ya resolvió: la versión instalada es la que falló, o una más nueva.
function fallaResuelta(falla, prod) {
  // sin la versión que falló (falló antes de saberla), la resolvió una instalación escrita después de la falla
  if (!falla.attempted_version) {
    let instalada;
    try { instalada = fs.statSync(path.join(prod, 'installed-release.json')).mtimeMs; } catch { return false; }
    const at = Date.parse(falla.at || '');
    return Number.isFinite(at) && instalada > at;
  }
  const c = compararVersiones(versionInstalada(prod), falla.attempted_version);
  return c !== null && c >= 0;
}

const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

// Lo que decide el gancho con esa falla (guard-auto-update.js `reintento`, contando desde la primera falla de esa versión
// en `renglones`): null si es una falla de verdad o si no se puede preguntar (el aviso queda como antes, pidiendo la
// contraseña: del lado seguro).
function reintentoDe(falla, renglones, logDir, now, env = process.env, arnes) {
  try {
    const ga = require('./guard-auto-update.js');
    // con el gancho apagado nadie la reintenta: el aviso queda como antes
    if (ga.apagado(env)) return null;
    let bajada = NaN;
    try { bajada = Date.parse(JSON.parse(fs.readFileSync(path.join(arnes || ARBOL, '.tycon-release.json'), 'utf8')).downloaded_at); } catch { /* sin fecha: no recorta las fallas sin versión */ }
    return ga.reintento(falla, { logDir: logDir || ga.logDirDe(require('os').homedir()), primera: ga.primeraFalla(renglones, falla, bajada), now });
  } catch { return null; }
}

/**
 * Lo último del registro: `{ tipo: 'ok' | 'fallo' | 'espera' | 'nada' | 'problema', texto }`. `espera`: una falla
 * pasajera del servidor de versiones que el gancho va a reintentar solo. Un renglón de falla (`status:
 * failed`, sin `to_version`) nunca se lee como una actualización: dice qué versión sigue andando, cuál falló y por qué,
 * con el comando con contraseña, que es la salida si el ensayo frenó de más.
 */
function ultimoDelRegistro(prod, arnes, { logDir, now = Date.now(), env } = {}) {
  const r = leerRegistro(path.join(prod, 'update-log.jsonl'));
  if (r.problema) return { tipo: 'problema', texto: r.problema };
  const ultimo = r.renglones[r.renglones.length - 1];
  if (ultimo && ultimo.status === 'failed' && fallaResuelta(ultimo, prod)) {
    return { tipo: 'ok', texto: `el freno está en ${versionInstalada(prod)}: la falla de la actualización sola${cuando(ultimo.at)} ya se resolvió con una instalación posterior` };
  }
  if (ultimo && ultimo.status === 'failed') {
    const anda = laQueAnda(r.renglones, prod);
    // la falla pasajera del servidor de versiones (guard-auto-update.js): mientras el gancho la reintenta, no hace falta nada
    const p = reintentoDe(ultimo, r.renglones, logDir, now, env, arnes);
    if (p && !p.agotada) {
      const cuandoSigue = now < p.hasta ? `se reintenta sola después de las ${hhmm(p.hasta)}` : 'se reintenta sola al abrir la próxima sesión';
      return { tipo: 'espera', texto: `sigue andando ${anda}; la actualización sola a ${ultimo.attempted_version || 'la versión nueva'} no se instaló porque ${p.texto}${cuando(ultimo.at)}: ${cuandoSigue}. No hace falta hacer nada` };
    }
    return { tipo: 'fallo', texto: `sigue andando ${anda}; la actualización sola a ${ultimo.attempted_version || 'la versión nueva'} falló${cuando(ultimo.at)}: ${ultimo.reason || 'sin motivo anotado'}. Ponelo al día con tu contraseña, en tu terminal (fuera del asistente, cuya terminal frena el freno): \`${comandoConContrasena(arnes)}\`` };
  }
  for (let i = r.renglones.length - 1; i >= 0; i--) {
    if (r.renglones[i].to_version) return { tipo: 'ok', texto: `el freno se actualizó solo a ${r.renglones[i].to_version}${cuando(r.renglones[i].at)}` };
  }
  return { tipo: 'nada', texto: r.total ? 'no pude leer la última actualización del registro' : 'todavía no se actualizó sola' };
}
function ultimaActualizacion(registro) { return ultimoDelRegistro(path.dirname(registro)).texto; }

const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const DIA_MS = 24 * 3600000;
const HORA_MS = 3600000;

/**
 * ¿Hay una actualización corriendo ahora? El candado de verdad es del sistema (install-guard.sh, tomar_candado) y el
 * usuario no lo puede mirar; update.lock/pid es lo que deja escrito quien lo tiene. Cuenta sólo con su proceso vivo,
 * escrito en este arranque de la máquina y hace menos de una hora: un corte deja el número escrito, y después de
 * reiniciar ese número lo puede tener cualquier otro proceso.
 */
function actualizacionViva(prod, now = Date.now(), uptimeS = require('os').uptime()) {
  const f = path.join(prod, 'update.lock', 'pid');
  let pid, st;
  try { pid = Number(String(fs.readFileSync(f, 'utf8')).trim()); st = fs.statSync(f); } catch { return false; }
  if (!Number.isInteger(pid) || pid < 2) return false;
  const arranque = now - uptimeS * 1000;
  if (st.mtimeMs < arranque - 5000 || now - st.mtimeMs > HORA_MS) return false;
  return vivo(pid);
}

/**
 * El freno quedó viejo en una máquina con el permiso de actualizarse sola: ¿por qué? Devuelve
 * `{ caso, pideContrasena, texto }`:
 *   · `otro-instalador`: la versión que corre trae otro install-guard.sh que el de root: pide la contraseña siempre;
 *   · `actualizando`: una actualización viva (actualizacionViva), o la versión se bajó hace menos de 24 h;
 *   · `fallo`: el último renglón del registro es una falla (lo del AC 22);
 *   · `trabado`: más de 24 h sin un renglón: la actualización sola no está corriendo.
 * Las 24 h se cuentan desde que esta máquina bajó la versión (`downloaded_at` del manifiesto): es desde cuando el gancho
 * puede instalarla. Sin ese dato cuenta como más de 24 h, del lado de pedir la contraseña.
 */
// El último registro del gancho que lanza la actualización (guard-auto-update.js): `{ salida, primera }` si terminó con
// un `exit=N` distinto de 0, o null (sin registro, en curso o bien).
// `desde`: la última instalación. Un registro anterior es de un intento que una instalación posterior ya resolvió: no
// cuenta. La bajada de una versión nueva NO es piso: el aviso corre antes que el gancho, y un sudo roto de siempre
// quedaría callado cada vez que llega una versión entre dos sesiones. Un nombre sin fecha legible cuenta, del lado de
// avisar.
function ultimoArranqueFallido(logDir, desde) {
  let dir = logDir;
  if (!dir) { try { dir = require('./guard-auto-update.js').logDirDe(require('os').homedir()); } catch { return null; } }
  let nombres;
  try { nombres = fs.readdirSync(dir).filter((f) => f.endsWith('.log')).sort(); } catch { return null; }
  if (!nombres.length) return null;
  const nombre = nombres[nombres.length - 1];
  const f = /^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z\.log$/.exec(nombre);
  const t = f ? Date.parse(`${f[1]}T${f[2]}:${f[3]}:${f[4]}.${f[5]}Z`) : NaN;
  // con 1 s de margen: el nombre sale del reloj de node y `desde` puede ser la fecha que el disco le pone a la constancia,
  // que en Linux llega a quedar apenas después de un lanzamiento posterior; ante la duda, avisa
  if (Number.isFinite(desde) && Number.isFinite(t) && t < desde - 1000) return null;
  let lineas;
  try { lineas = fs.readFileSync(path.join(dir, nombre), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean); } catch { return null; }
  const m = /^exit=(\d+)$/.exec(lineas[lineas.length - 1] || '');
  if (!m || m[1] === '0') return null;
  // el motivo está en el renglón ⛔; el primero suele ser el «espero» del candado
  const motivo = lineas.find((l) => l.startsWith('⛔')) || lineas.find((l) => !/^exit=/.test(l)) || 'sin mensaje';
  // texto de un archivo de la cuenta: sin caracteres de control y acotado a 300 caracteres enteros (no parte un emoji)
  // eslint-disable-next-line no-control-regex
  return { salida: Number(m[1]), primera: Array.from(motivo.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')).slice(0, 300).join('') };
}

// La última instalación, en ms: el renglón con `to_version` de update-log.jsonl o la fecha de installed-release.json (la
// instalación con contraseña no deja renglón), la más nueva que no sea futura; NaN si no hay ninguna.
function ultimaInstalacion(prod, now) {
  const fechas = [];
  const r = leerRegistro(path.join(prod, 'update-log.jsonl'));
  for (let i = (r.renglones || []).length - 1; i >= 0; i--) {
    if (r.renglones[i].to_version) { fechas.push(Date.parse(r.renglones[i].at)); break; }
  }
  try { fechas.push(fs.statSync(path.join(prod, 'installed-release.json')).mtimeMs); } catch { /* sin constancia */ }
  const validas = fechas.filter((t) => Number.isFinite(t) && t <= now);
  return validas.length ? Math.max(...validas) : NaN;
}

function atraso({ prod, arnes, now = Date.now(), logDir, uptimeS, env }) {
  const comando = comandoConContrasena(arnes);
  const nuevo = path.join(arnes, 'scripts', 'production', 'install-guard.sh');
  const deRoot = path.join(prod, '..', 'setup', 'install-guard.sh');
  try {
    if (fs.existsSync(nuevo) && fs.existsSync(deRoot) && !fs.readFileSync(nuevo).equals(fs.readFileSync(deRoot))) {
      return { caso: 'otro-instalador', pideContrasena: true, texto: `la versión nueva trae otro instalador y no se instala sola: ponelo al día con tu contraseña, en tu terminal (fuera del asistente): \`${comando}\`` };
    }
  } catch { /* sin poder comparar, sigue: el ensayo del instalador lo vuelve a mirar */ }
  if (actualizacionViva(prod, now, uptimeS)) return { caso: 'actualizando', pideContrasena: false, texto: 'se está actualizando solo ahora mismo: no hace falta hacer nada' };
  const u = ultimoDelRegistro(prod, arnes, { logDir, now, env });
  if (u.tipo === 'fallo') return { caso: 'fallo', pideContrasena: true, texto: u.texto };
  // la pasajera va antes de «no arrancó»: su intento salió con error (el registro del gancho termina en exit≠0) y eso
  // no es sudo pidiendo la contraseña
  if (u.tipo === 'espera') return { caso: 'espera', pideContrasena: false, texto: u.texto };
  // la actualización sola ni arrancó: sudo pidió la contraseña o no tiene la regla; el instalador no llegó a anotar nada
  let bajada = NaN;
  try { bajada = Date.parse(JSON.parse(fs.readFileSync(path.join(arnes, '.tycon-release.json'), 'utf8')).downloaded_at); } catch { /* sin fecha */ }
  const sinArrancar = ultimoArranqueFallido(logDir, ultimaInstalacion(prod, now));
  if (sinArrancar) return { caso: 'no-arranco', pideContrasena: true, texto: `la actualización sola no arrancó (sudo salió ${sinArrancar.salida}: ${sinArrancar.primera}): ponelo al día con tu contraseña, en tu terminal (fuera del asistente): \`${comando}\`` };
  if (Number.isFinite(bajada) && now - bajada < DIA_MS) return { caso: 'actualizando', pideContrasena: false, texto: 'se actualiza solo al abrir una sesión: la versión nueva llegó hace menos de 24 h' };
  return { caso: 'trabado', pideContrasena: true, texto: `la actualización sola está trabada (pasaron más de 24 h sin que se instalara): ponelo al día con tu contraseña, en tu terminal (fuera del asistente): \`${comando}\`` };
}

function avisos({ raiz, arnes }) {
  const opt = path.join(raiz, 'opt', 'tycon');
  if (!fs.existsSync(opt)) return [];
  const prod = path.join(opt, 'production');
  const conPermiso = fs.existsSync(path.join(prod, 'auto-update.json'));
  const e = leerEleccion(arnes);
  const out = [];
  if (e.aviso) out.push(`🟠 freno de producción: ${e.aviso}.`);
  if (e.valor === null) return out;
  if (conPermiso && e.valor === 'password') {
    out.push(`🟠 freno de producción: la organización eligió «con la contraseña» y esta máquina tiene el permiso de actualizarse sola: sacalo con \`sudo bash ${INSTALADOR} --remove-auto-update\`.`);
  } else if (!conPermiso && e.valor === 'auto') {
    out.push(`🟠 freno de producción: la organización eligió «solo» y esta máquina no tiene el permiso: instalalo con \`sudo bash ${INSTALADOR} --allow-auto-update\` (pide tu contraseña).`);
  } else if (conPermiso) {
    const u = ultimoDelRegistro(prod);
    out.push(u.tipo === 'fallo' || u.tipo === 'problema'
      ? `🟠 freno de producción: actualización sin contraseña encendida · ${u.texto}.`
      : `ℹ️ freno de producción: actualización sin contraseña encendida · ${u.texto}.`);
  }
  return out;
}

if (require.main === module) {
  try {
    if (process.env.TYCON_GUARD_UPDATE_NOTICE !== '0') {
      const raiz = process.env.TYCON_PROD_ROOT || '/';
      const arnes = process.env.TYCON_GUIDES_DIR || ARBOL;
      for (const l of avisos({ raiz, arnes })) console.log(l);
    }
  } catch (e) {
    console.log(`🟠 freno de producción: el aviso de la actualización sin contraseña falló (${e.message}).`);
  }
  process.exit(0);
}

module.exports = { avisos, atraso, actualizacionViva, leerEleccion, ultimoDelRegistro, ultimaActualizacion };
