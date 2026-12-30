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
 * camino nuevo de firma. Es el único registro de una firma: `gates.log` lleva los pasos, no quién aprobó. Los frenos que
 * deciden con una firma la leen con `firmas` o, en su lugar entre los pasos, con `bitacoraConSucesos` (más abajo).
 *
 * Sin `strict` no lanza: si no puede escribir, devuelve `{ ok: false, error }`. `firmar()` lo llama en firme.
 * Los escapes del freno de seguridad no pasan por acá: su constancia se escribe al pedir la ventana, antes de la firma.
 * Los escapes también van al común, como sucesos: los escribe `appendEscape` y los leen los informes con `readEscapes`.
 */
const fs = require('fs');
const path = require('path');

const cat = require('./signatures.js');
const { casaDeLaCuenta } = require('./real-home.js');
const { isHeld, whileHeld } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'held-file.js'));

const stateDir = (casa) => require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(casa);
// una firma que no se agrega se pierde y hay que pedirla otra vez: con el archivo tomado en Windows, espera
const agregar = (archivo, texto) => whileHeld(() => fs.appendFileSync(archivo, texto));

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
 * `gatesLine`: el renglón `<firma>-signed`, con la forma en que lo leen los frenos. Con él, el renglón lleva su hora y, en
 * `detail`, lo que el guion le sumó (la story, la vuelta, las huellas, la ruta de la historia…), `v: 2` y `gates_at`, el
 * largo de gates.log en ese momento: dice entre qué pasos cayó la firma. Es el que leen los frenos (`firmas`).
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
    const p = logPath(home);
    const renglon = {
      ts: new Date(Number.isFinite(horaDeLaLinea) ? horaDeLaLinea : now).toISOString(), signature, level: n.level, covers: n.covers, via, delegated: DELEGADAS.includes(via),
      signer, ordered_by: orderedBy, target, machine: maquina(huella), reason: una(reason, MOTIVO_MAX), source,
      remote_control: typeof remoteControl === 'boolean' ? remoteControl : null,
      // la clave del pedido (la de su fila en la lista de firmas): con ella, la firma cierra sólo ese pedido
      ...(key ? { key: String(key) } : {}),
      // la firma cerró un renglón que el freno desvió a la coordinadora (delegation-routing.js)
      ...(routed === true ? { routed: true } : {}),
      ...(linea ? { ...versionDos(linea), gates_at: largoDe(path.join(path.dirname(p), 'gates.log')) } : {}),
    };
    fs.mkdirSync(path.dirname(p), { recursive: true });
    agregar(p, `${JSON.stringify(renglon)}\n`);
    if (linea) anotarLargo(path.dirname(p));
    return { ok: true, path: p };
  } catch (e) {
    return { ok: false, error: e.code || e.message };
  }
}

// ── La lectura de las firmas ─────────────────────────────────────────────────────────────────────────────────────────
//
// Una firma que leen los frenos es un renglón del común con `v: 2` y `gates_at`. Las de antes están escritas de otras dos
// formas, y se leen también:
//   · el renglón `<firma>-signed` de gates.log, que la conversión (más abajo) pasa al común como suceso `signature`;
//   · un renglón `v: 2` sin `gates_at`, que se escribía a la par de su `-signed`: es la misma firma que ese suceso.
// Lo que el común escribe solo, sin `v: 2` (el salteo del merge, la emergencia), no es una firma que lean los frenos.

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
 * De cada renglón `-signed` convertido (`viejas`), si el común lo respalda. Antes del primer renglón `v: 2` del común, o
 * sin ninguno, la firma estaba sólo en gates.log, y vale. Desde ahí se escribían los dos: vale con su par, que es su
 * renglón `v: 2` (la misma firma, hora, sesión y destino) o uno sin `v` de la misma vía a menos de dos minutos (el código
 * de antes). `{ pares, sueltas }`: un sí o no por renglón, y los `v: 2` sin `gates_at` que no tienen su `-signed`.
 */
function conPar(nativas, viejas) {
  const aLaPar = nativas.filter((c) => c.v === VERSION && !Number.isInteger(c.gates_at));
  const primera = nativas.find((c) => c.v === VERSION && Number.isFinite(hora(c)));
  if (!primera) return { pares: viejas.map(() => true), sueltas: aLaPar };
  const corte = hora(primera);
  const clave = (o) => JSON.stringify([o.name, hora(o), o.sesion == null ? null : o.sesion, o.destino == null ? null : o.destino]);
  const porClave = new Map();
  for (const c of aLaPar) {
    const k = clave(comoRenglonDeGates(c));
    if (!porClave.has(k)) porClave.set(k, []);
    porClave.get(k).push(c);
  }
  const sinVersion = nativas.filter((c) => c.v !== VERSION && !(hora(c) < corte));
  const usadas = new Set();
  const pares = viejas.map((o) => {
    const lista = porClave.get(clave(o));
    if (lista && lista.length) { usadas.add(lista.shift()); return true; }
    if (hora(o) < corte) return true;
    const par = sinVersion.find((c) => !usadas.has(c) && `${c.signature}-signed` === o.name && (VIA_DEL_RENGLON[c.via] || c.via) === o.via
      && (c.ordered_by || null) === (o.sesion || null) && (c.target == null || (o.destino || null) === c.target) && Math.abs(hora(c) - hora(o)) <= PAR_MS);
    if (par) usadas.add(par);
    return Boolean(par);
  });
  return { pares, sueltas: aLaPar.filter((c) => !usadas.has(c)) };
}

/**
 * Las firmas de la carpeta `estado`: `{ firmas: [{ renglon, gates_at }], rotos }`, con el renglón `<firma>-signed` que
 * leen los frenos. Antes convierte lo que quede en gates.log. Tira (con su `code`) si no puede convertir o leer: no saber
 * qué firmas hay no es «no hay».
 * Sin `cualquiera`, las que dan permiso. `cualquiera`: la de los frenos a los que una firma les quita permiso (la presencia
 * del dueño, las exenciones que le sacan el ok de guardar a la coordinadora). Ahí perder una firma afloja: cuentan también
 * las que quedaron en uno solo de los dos registros de antes, y un común que perdió renglones tira.
 * `estricto`: un renglón de firma que no se lee, o un archivo de más de 128 MB, también tiran.
 * `soloLeer`: lo que quede en gates.log se junta en memoria y no se escribe nada. Es de quien lee la casa de la cuenta
 * aunque `HOME` diga otra (los salteos): una prueba que pregunta no le escribe a esa casa.
 */
function firmas(estado, { estricto = false, cualquiera = false, soloLeer = false } = {}) {
  // lo pendiente va antes que el común: si otro lo convierte en el medio, una firma sale repetida y no falta
  const pendientes = soloLeer ? convertirAdentro(estado, { soloLeer }).nuevos.map((l) => JSON.parse(l)) : [];
  if (!soloLeer) convertirSucesos(estado);
  const { filas, rotos } = leerComun(estado, { estricto });
  filas.push(...pendientes);
  if (cualquiera) {
    const m = leerMarca(estado);
    if (m && m.comun > largoDe(path.join(estado, FILE))) throw Object.assign(new Error('el registro común de firmas perdió renglones'), { code: 'EINTEGRIDAD', archivo: FILE });
  }
  const todas = filas.filter((c) => c && c.event === 'signature' && c.signature && typeof c.signature === 'object');
  const viejas = todas.filter((c) => !c.unreadable);
  if (estricto && viejas.length < todas.length) throw Object.assign(new Error('gates.log tiene un renglón de firma que no se lee'), { code: 'EILEGIBLE' });
  const nativas = filas.filter((c) => c && !esSuceso(c) && typeof c.signature === 'string');
  const { pares, sueltas } = conPar(nativas, viejas.map((c) => c.signature));
  const out = viejas.filter((c, i) => cualquiera || pares[i]).map((c) => ({ renglon: c.signature, gates_at: c.gates_at }));
  for (const c of nativas) {
    const conLugar = c.v === VERSION && Number.isInteger(c.gates_at);
    if (conLugar || (cualquiera && sueltas.includes(c))) out.push({ renglon: comoRenglonDeGates(c), gates_at: conLugar ? c.gates_at : null, native: true });
  }
  return { firmas: out, rotos: rotos + todas.length - viejas.length };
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
      try { agregar(archivo, texto); } catch (e) { errors.push({ file: path.basename(archivo), code: (e && (e.code || e.message)) || String(e) }); }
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

// ── La designación, las respuestas y las firmas de antes: sucesos del común ─────────────────────────────────────────
//
// Quién es la coordinadora (`relay-designation`, su confirmación y su retiro) y la respuesta a una pregunta de revisión
// (`review-answer`) se escriben en el común como `{ ts, event, <event>: <el renglón>, gates_at, copia }`, y se leen
// sólo de ahí. En gates.log queda una copia del renglón con `en_comun: <copia>`, para las versiones de antes, que la
// leen ahí: así volver atrás no hace valer a una coordinadora retirada ni deja que un «skip» viejo tape un «review»
// nuevo. Nadie nuevo lee la copia. Una firma no deja copia: se escribe en el común con su propia forma, y el suceso
// `signature` es sólo el de las viejas, que estaban en gates.log. `gates_at`: el largo de gates.log al escribir el
// renglón; con él, quien mezcla los sucesos con los renglones de gates.log los pone en su lugar (las horas de los dos
// archivos no se comparan).
//
// La conversión: los renglones de esos nombres que están en gates.log sin `en_comun` (los de antes, y los que escribió
// una versión vieja después de volver atrás) pasan al común, cada uno una sola vez, con su posición en gates.log y
// `migrated: true`. La hace el primer lector o escritor que la necesita, con un candado; sólo agrega. Hasta dónde se
// convirtió lo dice una marca propia (`signatures-converted.json`); cada renglón convertido lleva la huella del texto
// que lo trajo, así que perder la marca no repite nada. Una copia de gates.log sin su renglón en el común dice que el
// común perdió renglones: entonces no se convierte, `sucesos` tira y cada lector da su veredicto de registro ilegible
// (no saber qué pasó no es «no pasó nada»). Vaciar gates.log no borra a la coordinadora, las respuestas ni las firmas.

const EN_COMUN = 'en_comun';
// Las clases de sucesos que se convierten: `re` busca el nombre en el texto del renglón (barato, antes de leerlo) y `es`
// decide con el renglón leído. Una clase nueva se suma acá; `extra(o)`, si lo trae, da campos más para el convertido.
const SUCESOS = Object.freeze({
  designation: Object.freeze({ re: /"relay-designation(?:-confirmed)?"/, es: (o) => !!o && typeof o === 'object' && (o.name === 'relay-designation' || o.name === 'relay-designation-confirmed') }),
  answer: Object.freeze({ re: /"review-answer"/, es: (o) => !!o && typeof o === 'object' && o.name === 'review-answer' }),
  // sin las comillas del final: un renglón de firma cortado también se mira (pasa como ilegible)
  signature: Object.freeze({ re: /-signed/, es: esFirmaDeGates }),
});
const haySuceso = (texto) => Object.values(SUCESOS).some((c) => c.re.test(texto));
const MARCA = 'signatures-converted.json';
// una marca de otra versión no vale: se relee gates.log desde el principio, y la huella de cada renglón evita repetir.
// 2: con las firmas
const VERSION_MARCA = 2;
const CANDADO = 'signatures-converted.lock';
const CANDADO_VIEJO_MS = 60 * 1000;
const CANDADO_ESPERA_MS = 10 * 1000;
// sin nada que convertir, la marca se mueve recién cuando lo releído pasa de esto: un lector no escribe en cada lectura
const RELEER_MAX = 1024 * 1024;
const tipoDe = (o) => Object.keys(SUCESOS).find((t) => SUCESOS[t].es(o)) || null;
const shaDe = (s) => require('crypto').createHash('sha256').update(s).digest('hex').slice(0, 24);

function largoDe(archivo) {
  try { return fs.statSync(archivo).size; } catch (e) { if (e && e.code === 'ENOENT') return 0; throw e; }
}

/** gates.log de `estado` desde el byte `desde` hasta el final: `{ st, buf }`, o null si no existe. */
function gatesDesde(estado, desdeDe) {
  const gates = path.join(estado, 'gates.log');
  // quien lo dice nombra el archivo que no se leyó: gates.log, no el común
  const deGates = (e) => Object.assign(e, { archivo: 'gates.log' });
  let st;
  try { st = fs.statSync(gates); } catch (e) { if (e && e.code === 'ENOENT') return null; throw deGates(e); }
  if (!st.isFile()) throw deGates(Object.assign(new Error('gates.log no es un archivo'), { code: 'EISDIR' }));
  const leer = (desde, hasta) => {
    let fd;
    try { fd = fs.openSync(gates, 'r'); } catch (e) { throw deGates(e); }
    try {
      const buf = Buffer.alloc(Math.max(0, hasta - desde));
      for (let k = 0, n = 1; k < buf.length && n > 0; k += n) n = fs.readSync(fd, buf, k, buf.length - k, desde + k);
      return buf;
    } finally { fs.closeSync(fd); }
  };
  // la marca vale para el mismo archivo, que siguió creciendo con los mismos bytes hasta donde se leyó; si no (otro
  // archivo, uno vaciado o reescrito), se lee desde el principio y la huella de cada renglón evita repetir. La huella es
  // del principio y del final de lo leído, como la memoria de la designación (critical-waivers.js): uno reescrito con el
  // mismo largo y el mismo final no pasa por el mismo, y una pregunta con el registro crecido sigue leyendo sólo lo nuevo
  const MUESTRA = 256;
  const cola = (hasta) => shaDe(Buffer.concat([leer(0, Math.min(MUESTRA, hasta)), leer(Math.max(0, hasta - MUESTRA), hasta)]));
  const desde = desdeDe(st, cola);
  return { st, desde, buf: leer(desde, st.size), cola };
}

function leerMarca(estado) {
  // una marca que no se lee se trata como ausente: se convierte desde el principio, y la huella evita repetir
  try {
    const m = JSON.parse(fs.readFileSync(path.join(estado, MARCA), 'utf8'));
    return m && m.v === VERSION_MARCA && Number.isInteger(m.offset) && m.offset >= 0 ? m : null;
  } catch (_) { return null; }
}
const desdeLaMarca = (estado) => (st, cola) => {
  const m = leerMarca(estado);
  return m && m.ino === st.ino && m.offset <= st.size && m.cola === cola(m.offset) ? m.offset : 0;
};

function conCandado(estado, fn) {
  const lock = path.join(estado, CANDADO);
  fs.mkdirSync(estado, { recursive: true });
  const hasta = Date.now() + CANDADO_ESPERA_MS;
  for (;;) {
    try { fs.closeSync(fs.openSync(lock, 'wx')); break; } catch (e) {
      const tomado = isHeld(e);
      if (!tomado && (!e || e.code !== 'EEXIST')) throw e;
      // un candado que quedó de un proceso que murió no frena para siempre. Se aparta con un nombre propio (renombrar lo
      // logra uno solo) y se mira de nuevo: si el apartado era uno recién tomado por otro, vuelve a su lugar
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > CANDADO_VIEJO_MS) {
          const aparte = `${lock}.${process.pid}.viejo`;
          fs.renameSync(lock, aparte);
          if (Date.now() - fs.statSync(aparte).mtimeMs <= CANDADO_VIEJO_MS) { try { fs.linkSync(aparte, lock); } catch (_) { /* ya hay otro */ } }
          fs.rmSync(aparte, { force: true });
          continue;
        }
      } catch (_) { /* lo apartó otro */ }
      if (Date.now() >= hasta) throw tomado ? e : Object.assign(new Error('otro proceso está convirtiendo los renglones viejos del registro'), { code: 'EBUSY' });
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try { return fn(); } finally { try { whileHeld(() => fs.rmSync(lock, { force: true })); } catch (_) { /* lo saca el próximo, por viejo */ } }
}

/**
 * La conversión, con el candado tomado. `{ convertidos }`; tira si no puede leer gates.log o el común, o escribirlos.
 * `soloLeer`: no escribe, no pide el candado y devuelve en `nuevos` los renglones que escribiría.
 */
function convertirAdentro(estado, { soloLeer = false } = {}) {
  const g = gatesDesde(estado, desdeLaMarca(estado));
  if (!g) return { convertidos: 0, hasta: 0, nuevos: [] };
  const { st, desde, buf, cola } = g;
  // la marca llega hasta el último fin de renglón; un renglón entero sin su fin todavía se convierte igual (como se leía
  // antes) y se vuelve a mirar al completarse, con la misma huella
  const hasta = desde + buf.lastIndexOf(0x0a) + 1;
  let delComun = null;
  const comun = () => {
    if (delComun) return delComun;
    delComun = { shas: new Set(), copias: new Set() };
    for (const c of leerComun(estado).filas) {
      if (!c || !SUCESOS[c.event]) continue;
      if (typeof c.gates_sha === 'string') delComun.shas.add(c.gates_sha);
      if (typeof c.copia === 'string') delComun.copias.add(c.copia);
    }
    return delComun;
  };
  const nuevos = [];
  let pos = desde;
  const partes = buf.toString('utf8').split('\n');
  for (let i = 0; i < partes.length; i++) {
    const texto = partes[i];
    pos += Buffer.byteLength(texto) + (i < partes.length - 1 ? 1 : 0);
    if (!haySuceso(texto)) continue;
    let o = null;
    try { o = JSON.parse(texto); } catch (_) { /* roto, o el último a medio escribir */ }
    // un renglón de firma que no se lee pasa como ilegible: podría ser una exención. El último, sin su fin, se mira después
    const roto = !o && i < partes.length - 1 && SUCESOS.signature.re.test(texto);
    const tipo = roto ? 'signature' : tipoDe(o);
    if (!tipo) continue;
    if (o && o[EN_COMUN] != null) {
      if (!comun().copias.has(String(o[EN_COMUN]))) throw Object.assign(new Error('el registro común no tiene renglones que gates.log dice que se escribieron'), { code: 'EINTEGRIDAD', archivo: FILE });
      continue;
    }
    // la huella es el texto, sin la posición: un gates.log recortado o reescrito corre los renglones y no los repite.
    // Dos renglones iguales (la misma hora al milésimo) son el mismo suceso
    const sha = shaDe(texto);
    if (comun().shas.has(sha)) continue;
    comun().shas.add(sha);
    nuevos.push(JSON.stringify({ ts: o && typeof o.ts === 'string' ? o.ts : null, event: tipo, [tipo]: o || {}, ...(roto ? { unreadable: true } : {}), gates_at: pos, migrated: true, gates_sha: sha, ...(o && SUCESOS[tipo].extra ? SUCESOS[tipo].extra(o) : {}) }));
  }
  if (soloLeer) return { convertidos: 0, hasta, nuevos };
  if (nuevos.length) agregar(path.join(estado, FILE), `${nuevos.join('\n')}\n`);
  moverMarca(estado, st, hasta, cola);
  return { convertidos: nuevos.length, hasta };
}

function moverMarca(estado, st, hasta, cola) {
  escribirMarca(estado, { ino: st.ino, offset: hasta, cola: cola(hasta) });
}
/** `comun`: lo más largo que se vio el común. Sólo crece: uno más corto perdió renglones (`firmas`). */
function escribirMarca(estado, donde) {
  const antes = leerMarca(estado);
  const comun = Math.max(antes && antes.comun > 0 ? antes.comun : 0, largoDe(path.join(estado, FILE)));
  const tmp = path.join(estado, `${MARCA}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify({ v: VERSION_MARCA, ...donde, comun }));
  whileHeld(() => fs.renameSync(tmp, path.join(estado, MARCA)));
}
/** Después de escribir una firma: la marca anota el largo nuevo del común, sin moverse de donde estaba en gates.log. */
function anotarLargo(estado) {
  const { ino = null, offset = 0, cola = '' } = leerMarca(estado) || {};
  try { escribirMarca(estado, { ino, offset, cola }); } catch (_) { /* la firma ya quedó; sin el largo, no se ve si después se pierde */ }
}

/**
 * Pasa al común los renglones de las clases de `SUCESOS` que están en gates.log de `estado` sin `en_comun`.
 * `{ convertidos }`; tira si no puede leer gates.log o el común, escribirlos, o si el común perdió renglones. Sólo agrega.
 */
function convertirSucesos(estado) {
  const g = gatesDesde(estado, desdeLaMarca(estado));
  if (!g || g.desde === g.st.size) return { convertidos: 0 };
  const fin = g.buf.lastIndexOf(0x0a) + 1;
  // el candado se toma sólo si hay algo que convertir o mirar. Sin sucesos en lo releído, la marca se mueve sin candado
  // al pasar de RELEER_MAX: lo que se salta no tenía nada, y una marca pisada por otra más corta sólo hace releer
  if (!haySuceso(g.buf.toString('utf8'))) {
    if (fin >= RELEER_MAX) moverMarca(estado, g.st, g.desde + fin, g.cola);
    return { convertidos: 0 };
  }
  return conCandado(estado, () => convertirAdentro(estado));
}

/**
 * Anota un suceso (`tipo`: designation o answer) en la carpeta de estado `estado`, con el candado de la conversión:
 * primero lo pendiente de convertir, para que el orden del común sea el de lo que pasó; después el común, en firme (si
 * no queda, tira y no se escribe la copia); al final la copia en gates.log, también en firme. Repetir el comando escribe
 * los dos otra vez, y un suceso repetido no cambia lo que se lee. `defer`: la lista del chequeo previo de marker.js (ver
 * `appendEscape`); con ella no escribe nada y el renglón del común va sin `gates_at`.
 */
function appendSuceso(estado, tipo, linea, { defer = null } = {}) {
  if (!SUCESOS[tipo] || !SUCESOS[tipo].es(linea)) throw Object.assign(new Error(`el renglón no es un suceso ${tipo}`), { code: 'EINVAL' });
  const gates = path.join(estado, 'gates.log');
  const comun = path.join(estado, FILE);
  const copia = require('crypto').randomBytes(8).toString('hex');
  const renglon = (extra) => `${JSON.stringify({ ts: typeof linea.ts === 'string' ? linea.ts : new Date().toISOString(), event: tipo, [tipo]: linea, ...extra, copia })}\n`;
  const enGates = `${JSON.stringify({ ...linea, [EN_COMUN]: copia })}\n`;
  if (Array.isArray(defer)) { defer.push([comun, renglon({})], [gates, enGates]); return { ok: true, copia }; }
  return conCandado(estado, () => {
    const { hasta } = convertirAdentro(estado);
    const antes = largoDe(gates);
    agregar(comun, renglon({ gates_at: antes }));
    agregar(gates, enGates);
    // con todo lo de antes convertido, la marca pasa la copia recién escrita: borrar sólo el común deja sin el suceso, y
    // no se lee como un común que perdió renglones. Si otro escribió en el medio, la marca queda y se relee. Los dos
    // renglones ya quedaron: si la marca no se puede mover, el suceso vale igual y la próxima lectura relee
    if (hasta === antes) {
      try {
        const g = gatesDesde(estado, (st) => st.size);
        if (g && g.st.size === antes + Buffer.byteLength(enGates)) moverMarca(estado, g.st, g.st.size, g.cola);
      } catch (_) { /* la marca es un atajo: sin moverla, se relee y la huella evita repetir */ }
    }
    return { ok: true, copia };
  });
}

/**
 * Los sucesos `tipo` del común de `estado`, en su orden, después de convertir lo pendiente: `[{ renglon, gates_at }]`,
 * con el renglón tal como se escribió en gates.log. Con `signature`, las firmas (`firmas`, que toma las mismas
 * `opciones`). Tira si no se puede convertir o leer el común.
 */
function sucesos(estado, tipo, opciones = {}) {
  if (tipo === 'signature') return firmas(estado, opciones).firmas;
  convertirSucesos(estado);
  const out = [];
  for (const c of leerComun(estado).filas) {
    if (!c || c.event !== tipo || !c[tipo] || typeof c[tipo] !== 'object') continue;
    out.push({ renglon: c[tipo], gates_at: Number.isInteger(c.gates_at) ? c.gates_at : null, copia: typeof c.copia === 'string' ? c.copia : null });
  }
  return out;
}

/**
 * Los renglones de un archivo JSONL con el byte donde termina cada uno (`fin`); sin el archivo, ninguno; uno roto no
 * cuenta. `filtro(texto)`: cuáles se leen, por su texto crudo.
 */
function leerConPosicion(archivo, filtro = null) {
  let buf;
  try { buf = fs.readFileSync(archivo); } catch (e) { if (e && e.code === 'ENOENT') return []; throw e; }
  const out = [];
  let pos = 0;
  for (const texto of buf.toString('utf8').split('\n')) {
    pos += Buffer.byteLength(texto) + 1;
    if (!texto.trim() || (filtro && !filtro(texto))) continue;
    try { out.push({ renglon: JSON.parse(texto), fin: Math.min(pos, buf.length) }); } catch (_) { /* un renglón roto no cuenta */ }
  }
  return out;
}

/**
 * Los renglones de gates.log de `estado` con los sucesos del común en su lugar: los renglones de esas clases que trae
 * gates.log (las copias y los ya convertidos) se sacan, y cada suceso va donde está hoy su renglón: la copia, por su id,
 * o el original si se convirtió. Uno que gates.log ya no tiene (vaciado, recortado) es de antes de todo. Una firma nueva
 * no deja renglón: va por su `gates_at`, después del renglón que terminaba ahí. Los sucesos se leen antes que gates.log:
 * así ninguno escrito en el medio cae más allá de su final. Uno sin lugar ni `gates_at` va por su hora, al final de los de
 * su hora. `{ renglones }`; tira como `sucesos`, y lo que no se lee de gates.log lleva `archivo: 'gates.log'`.
 * `tipos`: los sucesos a poner (por defecto, todos). `cualquiera`: ver `firmas`. `filtro(texto)`: qué otros renglones de
 * gates.log se leen, por su texto crudo.
 */
function bitacoraConSucesos(estado, { tipos = Object.keys(SUCESOS), cualquiera = false, filtro = null } = {}) {
  const lista = [];
  for (const t of tipos) lista.push(...sucesos(estado, t, { cualquiera }));
  const archivo = path.join(estado, 'gates.log');
  let deGates;
  let largo;
  try {
    deGates = leerConPosicion(archivo, filtro && ((texto) => filtro(texto) || tipos.some((t) => SUCESOS[t].re.test(texto))));
    largo = largoDe(archivo);
  } catch (e) { throw Object.assign(e, { archivo: 'gates.log' }); }
  const quitar = (o) => tipos.some((t) => SUCESOS[t].es(o));
  const dondeCopia = new Map();
  const dondeTexto = new Map();
  for (const { renglon, fin } of deGates) {
    if (!quitar(renglon)) continue;
    if (renglon[EN_COMUN] != null) dondeCopia.set(String(renglon[EN_COMUN]), fin);
    else { const k = JSON.stringify(renglon); if (!dondeTexto.has(k)) dondeTexto.set(k, fin); }
  }
  const lugarDe = (s) => {
    // medio byte más: después del renglón que terminaba en `gates_at`, y antes del que sigue
    if (s.native) return s.gates_at === null || s.gates_at > largo ? -1 : s.gates_at + 0.5;
    if (s.copia && dondeCopia.has(s.copia)) return dondeCopia.get(s.copia);
    const k = JSON.stringify(s.renglon);
    return dondeTexto.has(k) ? dondeTexto.get(k) : -1;
  };
  const lugar = new Map(lista.map((s) => [s, lugarDe(s)]));
  // estable: dos con la misma posición quedan en el orden del común
  const conPos = lista.filter((s) => s.gates_at !== null || lugar.get(s) >= 0).sort((a, b) => lugar.get(a) - lugar.get(b));
  // una firma nueva con su hora más de un minuto antes que el paso que tiene delante es de un gates.log que se vació y
  // volvió a crecer: también va antes de todo, para que no conteste un paso que vino después
  const deAntes = [];
  const out = [];
  let previo = null;
  const poner = (s) => (s.native && previo && Date.parse(s.renglon.ts) < Date.parse(previo.ts) - 60 * 1000 ? deAntes : out).push(s.renglon);
  let k = 0;
  while (k < conPos.length && lugar.get(conPos[k]) < 0) deAntes.push(conPos[k++].renglon);
  for (const { renglon, fin } of deGates) {
    while (k < conPos.length && lugar.get(conPos[k]) <= fin) poner(conPos[k++]);
    previo = renglon;
    if (!quitar(renglon)) out.push(renglon);
  }
  while (k < conPos.length) poner(conPos[k++]);
  out.unshift(...deAntes);
  for (const s of lista.filter((x) => x.gates_at === null && lugar.get(x) < 0)) {
    const t = Date.parse(s.renglon.ts);
    let i = out.length;
    while (i > 0 && Date.parse(out[i - 1].ts) > t) i--;
    out.splice(i, 0, s.renglon);
  }
  return { renglones: out };
}

module.exports = { FILE, VIAS, VERSION, ESCAPES_FILE, MARCA, SUCESOS, EN_COMUN, logPath, appendSignature, remoteControlDe, signaturePathsFor, lastSignatureFor, signedSince, comoRenglonDeGates, firmas, appendEscape, readEscapes, soloSucesos, soloSucesosEn, appendSuceso, convertirSucesos, sucesos, bitacoraConSucesos, leerConPosicion };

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
