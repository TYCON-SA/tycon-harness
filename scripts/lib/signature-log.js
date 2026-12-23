'use strict';
/**
 * signature-log.js — el registro común de las firmas: `signatures.jsonl`, en la carpeta de estado de la casa de la
 * cuenta (al lado de `gates.log`), un renglón por firma dada.
 *
 * Cada renglón dice quién firmó (`signer`), por qué vía (`via`: window, terminal, delegation, command, la de un
 * comando de emergencia, o review, la coordinadora con la revisión automática del plan), si fue delegada, quién la pidió (`ordered_by`), sobre qué sesión (`target`), su id y su nivel
 * en el catálogo (signatures.js: una firma de hoy o un id de la tabla de niveles), la huella de la máquina
 * (machine-id.js), la hora, el motivo y el guion que la escribió (`source`). `routed`: la firma cerró un renglón de la
 * lista que el freno desvió a la coordinadora. `remote_control`: si la sesión donde contestó la persona tenía el control
 * remoto encendido (true o false), o null si no contestó una persona o no se pudo saber.
 *
 * Lo escribe `firmar()` de owner-window.js, por donde pasan las firmas de los guiones, y lo puede llamar cualquier
 * camino nuevo de firma. Los registros de cada guion y el renglón `-signed` de `gates.log` se siguen escribiendo; los
 * frenos que deciden con una firma la leen con `conFirmasDelComun` (la lectura doble, más abajo).
 *
 * Sin `strict` no lanza: si no puede escribir, devuelve `{ ok: false, error }`. `firmar()` lo llama en firme.
 * Los escapes del freno de seguridad no pasan por acá: su constancia se escribe al pedir la ventana, antes de la firma.
 */
const fs = require('fs');
const path = require('path');

const cat = require('./signatures.js');
const { casaDeLaCuenta } = require('./real-home.js');

const stateDir = (casa) => require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(casa);

const FILE = 'signatures.jsonl';
// `review`: la coordinadora por delegación, respaldada por el veredicto aprobado de la revisión automática que ella lanzó
// (la aprobación de un plan de rutina): nivel 1, delegada
// `notified`: lo de rutina que se hizo sin firma en una pestaña sin permisos, con aviso a la persona (owner-window.js)
// `click` y `message`: la aprobación explícita de la persona sin terminal, un click en el cuadro de opciones o su
// «aprobado» escrito, anotada por un gancho (owner-approvals.js)
// `automatic`: la firma de trámite, que da el arnés solo, sin persona ni coordinadora (automatic-signing.js): rige el nivel
// de lo que sale sin persona, como la delegación
const VIAS = Object.freeze(['window', 'terminal', 'delegation', 'command', 'review', 'notified', 'click', 'message', 'automatic']);
const DELEGADAS = Object.freeze(['delegation', 'review', 'automatic']);
const MOTIVO_MAX = 500;

const una = (s, n) => { const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };

/** La ruta del registro en esa casa (la de la cuenta si no se dice). */
function logPath(home) {
  return path.join(stateDir(home === undefined ? casaDeLaCuenta() : home), FILE);
}

/** El nivel y lo que cubre un id: una firma de hoy, o un id de la tabla de niveles. null si no es ninguno. */
function nivelDe(id, delegada) {
  const s = cat.SIGNATURES.find((x) => x.id === id);
  if (s) return { level: delegada ? cat.delegatedLevel(id) : s.level, covers: [...s.covers] };
  const l = cat.LEVELS.find((x) => x.id === id);
  return l ? { level: l.level, covers: [l.id] } : null;
}

function maquina(huella) {
  try {
    const fp = (huella || (() => require('./machine-id.js').huella()))();
    return fp && !fp.error && fp.huella ? fp.huella : null;
  } catch (_) { return null; }
}

/**
 * Agrega el renglón de una firma. `{ ok: true, path }` o `{ ok: false, error }`; con `strict`, en vez de devolver el
 * error lo tira: la firma no cuenta si no quedó en el registro.
 * `remoteControl`: si la sesión donde contestó la persona tenía el control remoto encendido; sin el dato, null.
 * `gatesLine`: el renglón `<firma>-signed` tal como quedó en gates.log. Con él, el renglón lleva su hora y, en `detail`, lo
 * que el guion le sumó (la story, la vuelta, las huellas, la ruta de la historia…), y `v: 2`: es el que leen los frenos
 * (`conFirmasDelComun`).
 * `home`, `now` y `huella` se pasan en las pruebas.
 */
function appendSignature({ signature, via, signer = null, orderedBy = null, target = null, reason = '', source = null, key = null, routed = false, remoteControl = null, gatesLine = null, strict = false, home, now = Date.now(), huella } = {}) {
  const r = escribirFirma({ signature, via, signer, orderedBy, target, reason, source, key, routed, remoteControl, gatesLine, home, now, huella });
  if (!r.ok && strict) throw new Error(`la firma no quedó en el registro común de firmas: ${r.error}`);
  return r;
}

function escribirFirma({ signature, via, signer, orderedBy, target, reason, source, key, routed, remoteControl, gatesLine, home, now, huella }) {
  try {
    if (!VIAS.includes(via)) return { ok: false, error: `la vía «${via}» no es una de ${VIAS.join(', ')}` };
    const n = nivelDe(signature, DELEGADAS.includes(via));
    if (!n) return { ok: false, error: `«${signature}» no es un id del catálogo de firmas` };
    const linea = gatesLine && typeof gatesLine === 'object' ? gatesLine : null;
    const horaDeLaLinea = linea && typeof linea.ts === 'string' ? Date.parse(linea.ts) : NaN;
    const renglon = {
      ts: new Date(Number.isFinite(horaDeLaLinea) ? horaDeLaLinea : now).toISOString(), signature, level: n.level, covers: n.covers, via, delegated: DELEGADAS.includes(via),
      signer, ordered_by: orderedBy, target, machine: maquina(huella), reason: una(reason, MOTIVO_MAX), source,
      remote_control: typeof remoteControl === 'boolean' ? remoteControl : null,
      // la clave del pedido (la de su fila en la lista de firmas): con ella, la firma cierra sólo ese pedido
      ...(key ? { key: String(key) } : {}),
      // la firma cerró un renglón que el freno desvió a la coordinadora (delegation-routing.js)
      ...(routed === true ? { routed: true } : {}),
      ...(linea ? versionDos(linea) : {}),
    };
    const p = logPath(home);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.appendFileSync(p, `${JSON.stringify(renglon)}\n`);
    return { ok: true, path: p };
  } catch (e) {
    return { ok: false, error: e.code || e.message };
  }
}

// ── La lectura doble: el renglón -signed de gates.log y el registro común ────────────────────────────────────────────
//
// Los frenos que deciden con una firma leían el renglón `<firma>-signed` de gates.log. Desde la versión 2, `firmar()`
// escribe en el común el renglón entero (`v: 2`). En cada carpeta de estado, el corte es la hora del primer renglón v 2:
// antes del corte, las firmas salen de gates.log, como siempre; desde el corte, del común. Un renglón del común sin v 2
// desde el corte (lo escribió un código de antes) vale con su par de gates.log. Sin ningún v 2 en la carpeta, lo que se lee
// es gates.log, igual que antes. Lo que el común escribe solo, sin renglón -signed (el salteo del merge, la emergencia),
// tampoco cuenta ahora: no es una firma que lean los frenos.

const VERSION = 2;
// lo que el renglón -signed dice con sus propios campos; lo demás lo sumó el guion y va en `detail`
const DE_LA_FIRMA = new Set(['ts', 'name', 'status', 'via', 'sesion', 'destino', 'resumen', 'aprobada_ts']);
// la vía con que la escribe gates.log (owner-window.js `VIA_COMUN`, al revés)
const VIA_DEL_RENGLON = Object.freeze({ window: 'ventana', terminal: 'terminal', delegation: 'delegacion', review: 'revision', notified: 'avisado', click: 'click', message: 'mensaje', automatic: 'automatica' });
const RESUMEN_MAX = 200;
// el código de antes escribía el común hasta un minuto y medio antes que gates.log (se tipea la firma en el medio)
const PAR_MS = 120 * 1000;
const TOPE_BYTES = 128 * 1024 * 1024;

function versionDos(linea) {
  const detail = {};
  for (const [k, v] of Object.entries(linea)) if (!DE_LA_FIRMA.has(k)) detail[k] = v;
  return {
    v: VERSION, gates_via: linea.via == null ? null : String(linea.via),
    ...(Object.keys(detail).length ? { detail } : {}),
    ...(typeof linea.aprobada_ts === 'string' ? { approved_ts: linea.aprobada_ts } : {}),
  };
}

/** El renglón `<firma>-signed` que dice un renglón v 2 del común, con los mismos campos que el de gates.log. */
function comoRenglonDeGates(c) {
  return {
    ts: c.ts, ...(c.detail && typeof c.detail === 'object' ? c.detail : {}),
    name: `${c.signature}-signed`, status: 'ok', via: typeof c.gates_via === 'string' ? c.gates_via : (VIA_DEL_RENGLON[c.via] || c.via),
    sesion: c.ordered_by == null ? null : c.ordered_by, destino: c.target == null ? null : c.target, resumen: una(c.reason, RESUMEN_MAX),
    ...(typeof c.approved_ts === 'string' ? { aprobada_ts: c.approved_ts } : {}),
  };
}

const esFirmaDeGates = (o) => !!o && typeof o.name === 'string' && /-signed$/.test(o.name);
const hora = (o) => (o && typeof o.ts === 'string' ? Date.parse(o.ts) : NaN);

/**
 * Los renglones del común de la carpeta `estado`: `{ filas, rotos }`. Sin el archivo, ninguno. Uno que existe y no se lee
 * tira (con su `code`), como una carpeta en su lugar: no saber qué firmas hay no es «no hay». Con `estricto`, un renglón
 * roto o un archivo de más de 128 MB también tiran.
 */
function leerComun(estado, { estricto = false } = {}) {
  const p = path.join(estado, FILE);
  let leido;
  try {
    const { fd, st } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'jsonl-lines.js')).openRegularFile(p);
    try {
      if (estricto && st.size > TOPE_BYTES) throw new Error(`${p} pasa de 128 MB: no lo leo entero, y una firma quedaría afuera`);
      leido = fs.readFileSync(fd, 'utf8');
    } finally { fs.closeSync(fd); }
  } catch (e) {
    if (e && e.code === 'ENOENT') return { filas: [], rotos: 0 };
    // quien lo dice nombra el archivo que no se leyó: éste, no gates.log
    if (e && typeof e === 'object') e.archivo = FILE;
    throw e;
  }
  const filas = [];
  let rotos = 0;
  for (const l of leido.split('\n')) {
    if (!l.trim()) continue;
    try { filas.push(JSON.parse(l)); } catch (_) {
      if (estricto) throw new Error(`${p} tiene un renglón que no se lee: podría ser una firma`);
      rotos++;
    }
  }
  return { filas, rotos };
}

/**
 * Los renglones de gates.log que leyó un freno (`renglones`, en su orden), con las firmas desde el corte sacadas del
 * común. Sin ningún renglón v 2 en la carpeta, devuelve los mismos renglones.
 * Desde el corte, una firma vale sólo si está en los dos registros, y en su lugar de gates.log (los frenos deciden por
 * el orden del registro, no por la hora). Cada `-signed` de gates.log desde el corte:
 *   · con su renglón v 2 (la misma firma, hora, sesión y destino: lo escribió el mismo `firmar()`), cuenta, y queda el
 *     renglón de gates.log: el contenido lo decide gates.log, como hasta ahora, y el común sólo confirma que está;
 *   · con un renglón del común sin v 2 que lo empareja (el código de antes), queda el de gates.log;
 *   · sin ninguno de los dos, no cuenta.
 * Una firma v 2 sin su renglón en gates.log tampoco cuenta: mientras se escriben los dos, borrar uno solo basta para que
 * una firma deje de valer, como hasta ahora. Es la lectura de los frenos a los que una firma les da permiso.
 * `cualquiera`: la de los frenos a los que una firma les quita permiso (la presencia del dueño, las exenciones que le
 * sacan el ok de guardar a la coordinadora). Ahí perder una firma afloja, así que cuenta la de cualquiera de los dos
 * registros: cada `-signed` de gates.log queda (el emparejado, sacado del común), y al final, en el orden del común, las
 * firmas v 2 sin su renglón. Esos frenos leen todas las firmas y filtran después: el orden no les importa.
 * `estricto`: ver `leerComun`.
 */
function conFirmasDelComun(estado, renglones, { estricto = false, cualquiera = false } = {}) {
  const { filas } = leerComun(estado, { estricto });
  const primera = filas.find((c) => c && c.v === VERSION && Number.isFinite(hora(c)));
  if (!primera) return renglones;
  const corte = hora(primera);
  const desdeElCorte = (o) => !(hora(o) < corte);
  const clave = (o) => JSON.stringify([o.name, hora(o), o.sesion == null ? null : o.sesion, o.destino == null ? null : o.destino]);
  const nuevas = [];
  const porClave = new Map();
  const viejas = [];
  for (const c of filas) {
    if (!c || typeof c.signature !== 'string' || !desdeElCorte(c)) continue;
    if (c.v !== VERSION) { viejas.push(c); continue; }
    const r = comoRenglonDeGates(c);
    const k = clave(r);
    if (!porClave.has(k)) porClave.set(k, []);
    porClave.get(k).push(nuevas.length);
    nuevas.push(r);
  }
  const viejaUsada = new Set();
  const conParViejo = (o) => {
    const i = viejas.findIndex((c, k) => !viejaUsada.has(k) && `${c.signature}-signed` === o.name && (VIA_DEL_RENGLON[c.via] || c.via) === o.via
      && (c.ordered_by || null) === (o.sesion || null) && (c.target == null || (o.destino || null) === c.target) && Math.abs(hora(c) - hora(o)) <= PAR_MS);
    if (i < 0) return false;
    viejaUsada.add(i);
    return true;
  };
  const out = [];
  const usadas = new Set();
  for (const o of renglones) {
    if (!esFirmaDeGates(o) || !desdeElCorte(o)) { out.push(o); continue; }
    const lista = porClave.get(clave(o));
    // emparejada: queda el renglón de gates.log, que es el que decide el contenido (la historia, la vuelta, la huella);
    // el común sólo confirma que la firma está
    if (lista && lista.length) { usadas.add(lista.shift()); out.push(o); continue; }
    if (cualquiera || conParViejo(o)) out.push(o);
  }
  if (cualquiera) nuevas.forEach((r, i) => { if (!usadas.has(i)) out.push(r); });
  return out;
}

/**
 * Lo que lee un freno cuando el registro común no se lee: lo de gates.log. Con `cualquiera` (los frenos a los que una
 * firma les quita permiso), los mismos renglones, como antes del corte. Sin él, sin las firmas: un freno al que una firma
 * le da permiso no se lo da sin el común, y sigue contando todo lo demás (las vueltas lanzadas, los pedidos).
 */
function sinElComun(renglones, { cualquiera = false } = {}) {
  return cualquiera ? renglones : renglones.filter((o) => !esFirmaDeGates(o));
}

/**
 * El control remoto de un renglón del registro: `true` o `false` si lo trae, y null si falta (un renglón escrito antes
 * de que existiera el campo) o trae otra cosa. Un renglón viejo no dice que el control remoto estaba apagado.
 */
function remoteControlDe(renglon) {
  const v = renglon && typeof renglon === 'object' ? renglon.remote_control : undefined;
  return typeof v === 'boolean' ? v : null;
}

/**
 * Los registros de firmas que mira la poda de los marcadores: el de la carpeta de estado donde viven los marcadores
 * (`estado`, la que sale de HOME) y el de la casa de la cuenta, donde escribe `appendSignature`. Son el mismo cuando
 * HOME es la casa de la cuenta; si difieren, mirar sólo uno dejaría sin ver las firmas del otro.
 */
function signaturePathsFor(estado) {
  const out = [path.join(estado, FILE)];
  try { const p = logPath(); if (!out.includes(p)) out.push(p); } catch (_) { /* sin la casa de la cuenta, el de la HOME */ }
  return out;
}

/**
 * La hora de la última firma sobre una sesión (`target` u `ordered_by` igual a `sessionId`): `{ ts }`, `{ ts: null }`
 * sin ninguna (o sin registro), o `{ error }` si un registro existe y no se lee. Una firma con `ts` ilegible o posterior
 * a `now` no cuenta: una hora futura dejaría viva la corrida para siempre. `paths`: los registros a mirar.
 */
function lastSignatureFor(sessionId, { paths = [logPath()], now = Date.now() } = {}) {
  let ultima = null;
  for (const p of paths) {
    let texto;
    try { texto = fs.readFileSync(p, 'utf8'); } catch (e) {
      if (e && e.code === 'ENOENT') continue;
      return { error: `no pude leer el registro de firmas ${p} (${(e && e.code) || (e && e.message) || e})` };
    }
    for (const l of texto.split('\n')) {
      if (!l.includes(sessionId)) continue;
      let o;
      try { o = JSON.parse(l); } catch (_) { continue; }
      if (!o || (o.target !== sessionId && o.ordered_by !== sessionId)) continue;
      const t = typeof o.ts === 'string' ? Date.parse(o.ts) : NaN;
      if (!Number.isFinite(t) || t > now) continue;
      if (ultima === null || t > ultima) ultima = t;
    }
  }
  return { ts: ultima === null ? null : new Date(ultima).toISOString() };
}

/**
 * Para las podas de los marcadores: ¿la sesión tiene una firma más nueva que el corte? `{ viva }` o `{ error }`. Una
 * corrida que el dueño firmó no está abandonada aunque su marcador lleve horas sin tocarse; y no saber si la firmaron no
 * es «no la firmaron».
 */
function signedSince(sessionId, estado, cutoffMs) {
  const r = lastSignatureFor(sessionId, { paths: signaturePathsFor(estado) });
  if (r.error) return { error: r.error };
  return { viva: r.ts !== null && Date.parse(r.ts) >= cutoffMs };
}

module.exports = { FILE, VIAS, VERSION, logPath, appendSignature, remoteControlDe, signaturePathsFor, lastSignatureFor, signedSince, comoRenglonDeGates, conFirmasDelComun, sinElComun };
