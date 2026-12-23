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
 * Los escapes también van al común, como sucesos: los escribe `appendEscape` y los leen los informes con `readEscapes`.
 */
const fs = require('fs');
const path = require('path');

const cat = require('./signatures.js');
const { casaDeLaCuenta } = require('./real-home.js');

const stateDir = (casa) => require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(casa);

const FILE = 'signatures.jsonl';
// un renglón con `event` es un suceso (un escape), no una firma: ningún lector de firmas lo cuenta
const esSuceso = (o) => !!o && typeof o === 'object' && o.event != null;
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
  const primera = filas.find((c) => c && !esSuceso(c) && c.v === VERSION && Number.isFinite(hora(c)));
  if (!primera) return renglones;
  const corte = hora(primera);
  const desdeElCorte = (o) => !(hora(o) < corte);
  const clave = (o) => JSON.stringify([o.name, hora(o), o.sesion == null ? null : o.sesion, o.destino == null ? null : o.destino]);
  const nuevas = [];
  const porClave = new Map();
  const viejas = [];
  for (const c of filas) {
    if (!c || esSuceso(c) || typeof c.signature !== 'string' || !desdeElCorte(c)) continue;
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
      if (!o || esSuceso(o) || (o.target !== sessionId && o.ordered_by !== sessionId)) continue;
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

// ── Los escapes: sucesos del común, no firmas ────────────────────────────────────────────────────────────────────────
// Mientras dure la transición, un escape va tal cual a `bypass.log` y al común como `{ ts, event: 'escape', escape }`,
// sin campos de firma: quien cuenta firmas lo saltea por `event`. Ésta es la única función que escribe un escape.

const ESCAPES_FILE = 'bypass.log';
const EVENT_ESCAPE = 'escape';

/**
 * Anota el escape `linea` en los dos registros de la carpeta `estado`. Nunca tira: `{ ok, errors: [{ file, code }] }`.
 * `text`: el renglón de bypass.log ya armado (el del gancho de shell). `defer`: una lista donde deja los pares
 * `[archivo, texto]` sin escribirlos (el chequeo previo de marker.js). `aviso`: quien escribe, para decir cada falla en stderr.
 */
function appendEscape(estado, linea, { text = null, defer = null, aviso = null } = {}) {
  const r = escribirEscape(estado, linea, { text, defer });
  if (aviso) {
    for (const f of r.errors) {
      try { process.stderr.write(`⚠️  ${aviso}: no pude anotar el escape en ${f.file} (${f.code})\n`); } catch (_) { /* sin salida */ }
    }
  }
  return r;
}

function escribirEscape(estado, linea, { text, defer }) {
  const errors = [];
  try {
    if (!linea || typeof linea !== 'object' || Array.isArray(linea)) throw Object.assign(new Error('el escape no es un objeto'), { code: 'EINVAL' });
    const pares = [
      [path.join(estado, ESCAPES_FILE), `${typeof text === 'string' ? text.replace(/\n+$/, '') : JSON.stringify(linea)}\n`],
      [path.join(estado, FILE), `${JSON.stringify({ ts: typeof linea.ts === 'string' ? linea.ts : new Date().toISOString(), event: EVENT_ESCAPE, escape: linea })}\n`],
    ];
    if (Array.isArray(defer)) { defer.push(...pares); return { ok: true, errors }; }
    try { fs.mkdirSync(estado, { recursive: true }); } catch (_) { /* lo dice la escritura de cada uno */ }
    for (const [archivo, texto] of pares) {
      try { fs.appendFileSync(archivo, texto, 'utf8'); } catch (e) { errors.push({ file: path.basename(archivo), code: (e && (e.code || e.message)) || String(e) }); }
    }
  } catch (e) {
    errors.push({ file: ESCAPES_FILE, code: (e && (e.code || e.message)) || String(e) }, { file: FILE, code: (e && (e.code || e.message)) || String(e) });
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Los escapes de los dos registros de `estado`, cada uno una vez: bypass.log entero, más cada escape del común sin su igual
 * en bypass.log (de a uno). Con la forma de `leerRegistro` (controls-table.js): `{ estado, filas, malas, sinFecha, body }`.
 * Un común ilegible no cambia lo de bypass.log (`comun: 'ilegible'`). `body`: bypass.log tal cual, más los que sólo están
 * en el común (lo que sube la subida). Con `desde` o `hasta` (ISO), `filas` son las de [desde, hasta).
 */
function readEscapes(estado, { desde, hasta } = {}) {
  let crudo = null;
  try { crudo = fs.readFileSync(path.join(estado, ESCAPES_FILE)); } catch (e) {
    if (!e || e.code !== 'ENOENT') return { estado: 'ilegible', filas: [], malas: 0, sinFecha: 0, motivo: (e && (e.code || e.message)) || String(e), body: null };
  }
  const viejas = [];
  let malas = 0;
  for (const l of (crudo ? crudo.toString('utf8') : '').split('\n')) {
    if (!l.trim()) continue;
    let r;
    try { r = JSON.parse(l); } catch (_) { malas++; continue; }
    if (!r || typeof r !== 'object' || Array.isArray(r)) { malas++; continue; }
    viejas.push(r);
  }
  let comun = 'ok';
  const soloEnElComun = [];
  try {
    const sinPar = new Map();
    for (const r of viejas) { const k = JSON.stringify(r); sinPar.set(k, (sinPar.get(k) || 0) + 1); }
    for (const c of leerComun(estado).filas) {
      if (!c || c.event !== EVENT_ESCAPE || !c.escape || typeof c.escape !== 'object' || Array.isArray(c.escape)) continue;
      const k = JSON.stringify(c.escape);
      if (sinPar.get(k) > 0) { sinPar.set(k, sinPar.get(k) - 1); continue; }
      soloEnElComun.push(c.escape);
    }
  } catch (_) { comun = 'ilegible'; }
  if (crudo === null && !soloEnElComun.length) return { estado: 'ausente', filas: [], malas: 0, sinFecha: 0, body: null, ...(comun === 'ok' ? {} : { comun }) };
  const filas = [];
  let sinFecha = 0;
  for (const r of [...viejas, ...soloEnElComun]) {
    // con un período, un renglón sin fecha no se sabe de cuándo es: no entra, y se cuenta aparte
    if ((desde || hasta) && typeof r.ts !== 'string') { sinFecha++; continue; }
    if (desde && r.ts < desde) continue;
    if (hasta && r.ts >= hasta) continue;
    filas.push(r);
  }
  let body = crudo || Buffer.alloc(0);
  if (soloEnElComun.length) {
    const sep = body.length && body[body.length - 1] !== 0x0a ? '\n' : '';
    body = Buffer.concat([body, Buffer.from(`${sep}${soloEnElComun.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8')]);
  }
  return { estado: 'ok', filas, malas, sinFecha, body, ...(comun === 'ok' ? {} : { comun }) };
}

/** Si el común tiene renglones y todos son sucesos: para quien cuenta firmas es «no hay registro», no «cero firmas». */
function soloSucesos(texto) {
  const lineas = String(texto || '').split('\n').filter((l) => l.trim());
  if (!lineas.length) return false;
  return lineas.every((l) => { try { return esSuceso(JSON.parse(l)); } catch (_) { return false; } });
}
/** `soloSucesos` del archivo `archivo`; lo que no se lee no es «sólo sucesos» (lo dice quien lo lee). */
function soloSucesosEn(archivo) {
  try { return soloSucesos(fs.readFileSync(archivo, 'utf8')); } catch (_) { return false; }
}

module.exports = { FILE, VIAS, VERSION, ESCAPES_FILE, logPath, appendSignature, remoteControlDe, signaturePathsFor, lastSignatureFor, signedSince, comoRenglonDeGates, conFirmasDelComun, sinElComun, appendEscape, readEscapes, soloSucesos, soloSucesosEn };

// El gancho de shell: `printf '<renglón>' | node signature-log.js escape --state <carpeta>`; sale 1 si bypass.log falló.
if (require.main === module) {
  try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
  const args = process.argv.slice(2);
  const i = args.indexOf('--state');
  if (args[0] !== 'escape' || i < 0 || !args[i + 1]) { process.stderr.write('uso: node signature-log.js escape --state <carpeta> < renglón\n'); process.exit(2); }
  let text = '';
  let linea = null;
  try { text = fs.readFileSync(0, 'utf8').trim(); linea = JSON.parse(text); } catch (_) { linea = null; }
  if (!linea || typeof linea !== 'object' || Array.isArray(linea)) { process.stderr.write('signature-log.js escape: el renglón no es un objeto JSON\n'); process.exit(1); }
  const r = appendEscape(args[i + 1], linea, { text, aviso: 'signature-log.js escape' });
  process.exit(r.errors.some((e) => e.file === ESCAPES_FILE) ? 1 : 0);
}
