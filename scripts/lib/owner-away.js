'use strict';
/**
 * owner-away.js — la marca del dueño ausente. La pone quien recibe el mensaje del dueño cuando dice que se va (la
 * coordinadora, o la propia sesión si no hay coordinadora): con la marca puesta, las revisiones siguen la celda de «dueño
 * ausente» enseguida, sin esperar los minutos sin respuesta. No hay una lista de frases: lo juzga quien recibe el mensaje.
 * Pero la frase tiene que estar en un mensaje tipeado por la persona en esa sesión en los últimos 30 minutos (`verificar`):
 * el agente no se pone la marca solo. Sin eso, el dueño cuenta como ausente igual por los minutos sin respuesta.
 *
 * Se borra sola cuando el dueño vuelve: un mensaje tipeado por la persona y escrito después de la marca (el gancho de
 * cada mensaje lo anota, y cuenta cuando la conversación confirma que lo tipeó, con la hora en que lo escribió:
 * `resolverTipeo`), un mensaje de la
 * oficina verificado, una firma suya posterior a la marca (las del registro común de firmas, por ventana,
 * terminal, click o mensaje; una firma por delegación no cuenta) o el vencimiento a las 24 horas. La hora de una firma
 * por click o mensaje es la de la aprobación (`aprobada_ts`), no la del renglón: la sesión puede usar tarde un click que
 * el dueño dio antes de irse, y ese uso no dice que esté. Cada puesta y cada
 * borrado dejan un renglón `owner-away` en gates.log con quién la puso o qué la borró, la hora y la frase.
 *
 * La marca vive en la carpeta de estado del arnés (`owner-away.json`): es de la máquina, no de una sesión.
 *
 * La ausencia no se declara en el texto de un encargo: cada máquina la mide (`status`). Ausente
 * es la marca puesta, o ningún mensaje tipeado por la persona en esta máquina en los últimos minutos de la política
 * (`plan_review.owner_away_minutes`). La hora del último mensaje la anota el gancho de cada mensaje
 * (coordination.js `recordOwnerReply`, `noteTyped`) en `owner-typed.json`, y cuenta sólo cuando la conversación confirma
 * que lo tipeó la persona: un turno programado (el despertador de un `/loop`, un cron), el mensaje de otra sesión o un
 * aviso no cuentan. Sin ese registro no hay silencio que medir y
 * el dueño cuenta como presente, igual que con una marca ilegible. Callado en esta máquina, cuenta como presente si
 * escribió o contestó un cuadro en otra máquina suya dentro de esos minutos: esa hora la trae el sitio (owner-presence.js)
 * y sólo apaga el «ausente», nunca firma. Desde la consola de un agente:
 * `node owner-away.js status [--json]` — una línea «ausente: …» o «presente: …».
 */
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const path = require('path');

const ARCHIVO = 'owner-away.json';
// la hora del último mensaje tipeado por la persona en esta máquina, para medir el silencio
const TYPED_FILE = 'owner-typed.json';
const VENCE_MS = 24 * 3600 * 1000;
// lo resuelto de cada mensaje anotado (owner-presence.js `mensajeDeLaPersona`), para no releer la conversación
const CHECKED_FILE = 'owner-typed-checked.json';
const VISTOS_MAX = 50;
// lo que un mensaje espera a que su conversación lo anote; después, sin confirmar, no cuenta
const VENTANA_MS = 10 * 60 * 1000;
const PENDIENTES_MAX = 20;
// las vías de una firma que da el dueño en persona (las de owner-window.js); `delegacion` y `revision` son de la coordinadora
const VIAS_DEL_DUENO = Object.freeze(['ventana', 'terminal', 'click', 'mensaje']);

const estadoDe = (o) => o.estado || require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(o.home);
const archivo = (estado) => path.join(estado, ARCHIVO);

function anotar(estado, r, ahora) {
  fs.mkdirSync(estado, { recursive: true });
  fs.appendFileSync(path.join(estado, 'gates.log'), `${JSON.stringify({ ts: new Date(ahora).toISOString(), name: 'owner-away', status: 'ok', ...r })}\n`);
}

// `{ m }` con la marca (null si no hay), o `{ m: null, problem }` si el archivo existe y no se puede leer: una marca rota
// no es lo mismo que ninguna marca, y quien la consulta lo dice
function leer(estado) {
  let texto;
  try { texto = fs.readFileSync(archivo(estado), 'utf8'); } catch (e) {
    return e.code === 'ENOENT' ? { m: null } : { m: null, problem: `no pude leer ${ARCHIVO} (${e.code || e.message})` };
  }
  try {
    const m = JSON.parse(texto);
    return m && typeof m.setAt === 'string' ? { m } : { m: null, problem: `${ARCHIVO} no tiene la forma de una marca (falta setAt)` };
  } catch (_) { return { m: null, problem: `${ARCHIVO} no es JSON válido` }; }
}

/** Pone la marca: `quien` (la sesión o su nombre) y `frase` (lo que dijo el dueño). `{ codigo: 0, mark }` o `{ codigo: 2, motivo }`. */
/**
 * Pone la marca. `verificar(frase)` → `{ ok, motivo }`: que la frase la haya tipeado la persona (marker.js le pasa
 * owner-approvals.js `fraseTipeadaReciente` de la sesión que corre el comando). Sin el ok, sale 2 y no escribe nada.
 */
function set(o = {}) {
  const frase = String(o.frase || '').trim();
  const quien = String(o.quien || '').trim();
  if (!frase) return { codigo: 2, motivo: 'falta la frase del dueño (--phrase "<lo que dijo>")' };
  if (!quien) return { codigo: 2, motivo: 'falta quién pone la marca' };
  if (o.verificar) {
    let v;
    try { v = o.verificar(frase); } catch (e) { v = { ok: false, motivo: `no pude comprobar la frase (${(e && e.message) || e})` }; }
    if (!v || !v.ok) return { codigo: 2, motivo: (v && v.motivo) || 'la frase no se pudo comprobar' };
  }
  const estado = estadoDe(o);
  const ahora = o.ahora == null ? Date.now() : o.ahora;
  const mark = { setAt: new Date(ahora).toISOString(), quien, frase: frase.slice(0, 300) };
  fs.mkdirSync(estado, { recursive: true });
  const tmp = `${archivo(estado)}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(mark, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, archivo(estado));
  anotar(estado, { accion: 'set', quien: mark.quien, frase: mark.frase }, ahora);
  // las otras máquinas del dueño se enteran de que se fue: el «me voy» que la puso ya viajó como presencia
  try { require('./owner-presence.js').avisar({ estado, ahora, forzar: true }); } catch (_) { /* la otra máquina mide sola */ }
  return { codigo: 0, mark };
}

/**
 * Borra la marca, con el motivo. `{ cleared: true|false }`: sin marca no hay nada que borrar ni renglón. Si la marca no se
 * puede leer o borrar, `{ cleared: false, problem }`: quien llama lo dice, porque la marca sigue puesta.
 */
function clear(o = {}) {
  const estado = estadoDe(o);
  const ahora = o.ahora == null ? Date.now() : o.ahora;
  const { m, problem } = leer(estado);
  if (problem) return { cleared: false, problem };
  if (!m) return { cleared: false };
  try { fs.unlinkSync(archivo(estado)); } catch (e) { if (e.code !== 'ENOENT') return { cleared: false, problem: e.code || e.message }; }
  anotar(estado, { accion: 'clear', motivo: String(o.motivo || 'sin motivo').slice(0, 300), puesta: m.setAt, quien: m.quien, frase: m.frase }, ahora);
  return { cleared: true };
}

/**
 * La hora (ms) en que el dueño dio una firma: la de su click o su mensaje (`aprobada_ts`) si el
 * renglón la trae y es legible y no posterior al renglón; si no, la del renglón (la ventana y la terminal firman al usarse).
 */
function horaDeLaFirma(j) {
  const ts = Date.parse(j.ts);
  const aprobada = typeof j.aprobada_ts === 'string' ? Date.parse(j.aprobada_ts) : NaN;
  return Number.isFinite(aprobada) && Number.isFinite(ts) && aprobada <= ts ? aprobada : ts;
}

/**
 * Las firmas del registro común (signature-log.js `firmas`), con `cualquiera`: una firma perdida haría ver al dueño
 * ausente, que le da más a la coordinadora. Tira (con su `code`) si no se pueden leer.
 */
const firmasDelRegistro = (estado) => require('./signature-log.js').firmas(estado, { cualquiera: true }).firmas.map((f) => f.renglon);
const noSeLee = (e) => `no pude leer ${e.archivo || 'gates.log'}: ${e.code || e.message}`;

/**
 * La firma del dueño más vieja posterior a `desde` (ms): `{ firma }` (null si no hay) o `{ problema }` si el registro
 * existe y no se puede leer, que no es lo mismo que «no firmó».
 */
function firmaDelDuenoDesde(estado, desde) {
  let firmas = [];
  try { firmas = firmasDelRegistro(estado); } catch (e) { return { problema: noSeLee(e) }; }
  for (const j of firmas) {
    if (j.status !== 'ok' || !VIAS_DEL_DUENO.includes(j.via)) continue;
    const ts = horaDeLaFirma(j);
    if (Number.isFinite(ts) && ts > desde) return { firma: j };
  }
  return { firma: null };
}

/**
 * La marca vigente: `{ mark }` (null si no hay). Antes de devolverla, la borra si venció o si el dueño firmó después de
 * puesta, y lo anota. Con `problem` cuando la marca no se pudo leer o borrar: el dueño cuenta como presente, y quien
 * consulta lo dice.
 */
function get(o = {}) {
  const estado = estadoDe(o);
  const ahora = o.ahora == null ? Date.now() : o.ahora;
  const { m, problem } = leer(estado);
  if (!m) return problem ? { mark: null, problem } : { mark: null };
  const desde = Date.parse(m.setAt);
  let motivo = null;
  const tipeo = Number.isFinite(desde) ? resolverTipeo({ estado, ahora }).mensaje : null;
  if (!Number.isFinite(desde) || ahora - desde >= VENCE_MS) motivo = 'venció a las 24 h de puesta';
  // la hora es la de cuando se escribió el mensaje: el del mismo milisegundo que la marca ya es de después (la marca se
  // pone leyendo un mensaje anterior)
  else if (tipeo && tipeo.at >= desde) motivo =`mensaje de la persona en la sesión ${String(tipeo.sesion || '').slice(0, 8) || 'sin dato'}`;
  else {
    const { firma: f, problema } = firmaDelDuenoDesde(estado, desde);
    // sin saber si el dueño firmó, cuenta como presente; la marca no se borra, y va aparte (`unconfirmed`) para quien la
    // borra por otra señal, como el mensaje de la persona, que no depende del registro
    if (problema) return { mark: null, unconfirmed: m, problem: `${problema}: no sé si el dueño firmó después de la marca` };
    if (f) motivo = `firma del dueño (${String(f.name).replace(/-signed$/, '')}, por ${f.via})`;
  }
  if (!motivo) return { mark: m };
  const r = clear({ estado, ahora, motivo });
  return r.problem ? { mark: null, problem: `la marca ya no vale (${motivo}) y no la pude borrar: ${r.problem}` } : { mark: null };
}

/**
 * Anota la hora de un mensaje en la sesión `sesion`, o de un cuadro que contestó la persona. Lo llaman el gancho de cada
 * mensaje (con `prompt` y `transcript`) y el del cuadro (sin `prompt`). Del mensaje se guardan las huellas de su texto
 * (nunca el texto) y su conversación: el gancho corre antes de que la conversación anote quién lo escribió, así que queda
 * pendiente, y cuenta sólo cuando ella confirma que lo tipeó la persona (`resolverTipeo`); la hora viaja a las otras
 * máquinas con la misma condición (owner-presence.js). El registro lleva lo ya confirmado (`previo`, `previoMensaje`) y
 * los mensajes que siguen pendientes: un turno programado que pisa el registro no borra un mensaje de la persona.
 */
function noteTyped(o = {}) {
  const estado = estadoDe(o);
  const ahora = o.ahora == null ? Date.now() : o.ahora;
  fs.mkdirSync(estado, { recursive: true });
  const tmp = `${path.join(estado, TYPED_FILE)}.tmp-${process.pid}`;
  const OP = require('./owner-presence.js');
  const mensaje = o.prompt === undefined ? { origen: 'cuadro' }
    : { origen: 'mensaje', huella: OP.sha(String(o.prompt).trim()), llana: OP.huellaLlana(o.prompt), ...(o.transcript ? { transcript: String(o.transcript) } : {}) };
  const r = resolverTipeo({ estado, ahora });
  const iso = (x) => ({ at: new Date(x.at).toISOString(), sesion: x.sesion || null, origen: x.origen });
  const anotado = { at: new Date(ahora).toISOString(), sesion: String(o.sesion || '').slice(0, 80), ...mensaje,
    ...(r.confirmado ? { previo: iso(r.confirmado) } : {}), ...(r.mensaje ? { previoMensaje: iso(r.mensaje) } : {}),
    ...(r.pendientes && r.pendientes.length ? { pendientes: r.pendientes.slice(-PENDIENTES_MAX) } : {}) };
  fs.writeFileSync(tmp, `${JSON.stringify(anotado)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, path.join(estado, TYPED_FILE));
  // la hora viaja al sitio, de fondo, para las otras máquinas del dueño; sin clave aprobada no sale nada
  try { OP.avisar({ estado, ahora }); } catch (_) { /* sin aviso: la otra máquina mide sola */ }
}

// `{ at, j }` del registro tal como está (`at` en ms, `j` el registro entero), `{ at: null }` sin registro, o
// `{ at: null, problem }`: un registro ilegible no es silencio
function leerTipeo(estado) {
  let texto;
  try { texto = fs.readFileSync(path.join(estado, TYPED_FILE), 'utf8'); } catch (e) {
    return e.code === 'ENOENT' ? { at: null } : { at: null, problem: `no pude leer ${TYPED_FILE} (${e.code || e.message})` };
  }
  let j;
  try { j = JSON.parse(texto); } catch (_) { return { at: null, problem: `${TYPED_FILE} no es JSON válido` }; }
  const at = j && typeof j.at === 'string' ? Date.parse(j.at) : NaN;
  return Number.isFinite(at) ? { at, j } : { at: null, problem: `${TYPED_FILE} no tiene una hora legible` };
}

// Lo que ya se resolvió ('si' o 'no') de cada mensaje, por huella y hora: la conversación no se vuelve a leer en cada
// consulta. Es un archivo aparte: escribirlo no pisa un mensaje que el gancho anota al mismo tiempo.
function leerVistos(estado) {
  try { const j = JSON.parse(fs.readFileSync(path.join(estado, CHECKED_FILE), 'utf8')); return j && typeof j === 'object' ? j : {}; } catch (_) { return {}; }
}
function anotarVisto(estado, vistos, clave, v) {
  const nuevo = Object.fromEntries([...Object.entries(vistos).filter(([k]) => k !== clave), [clave, v]].slice(-VISTOS_MAX));
  try {
    const tmp = `${path.join(estado, CHECKED_FILE)}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, `${JSON.stringify(nuevo)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, path.join(estado, CHECKED_FILE));
  } catch (_) { /* sin anotar: la próxima consulta vuelve a leer la conversación */ }
  return nuevo;
}

const fecha = (x) => {
  const at = x && typeof x.at === 'string' ? Date.parse(x.at) : NaN;
  return Number.isFinite(at) ? { at, sesion: x.sesion || null, origen: x.origen === 'cuadro' ? 'cuadro' : 'mensaje' } : null;
};
const masNueva = (a, b) => (!a ? b : !b ? a : b.at > a.at ? b : a);

/**
 * Lo que dice el registro de la persona, con cada mensaje pendiente cruzado con su conversación (owner-presence.js
 * `mensajeDeLaPersona`): `{ confirmado, mensaje, pendientes, ilegible, sinConfirmar }`, o `{ vacio }` / `{ problem }`.
 * `confirmado` es la hora más nueva que cuenta (mensaje confirmado o cuadro contestado) y `mensaje`, la del último mensaje
 * confirmado. Un mensaje que la conversación anota como de un programa se descarta. Uno que no aparece sigue pendiente
 * `VENTANA_MS`, y después no cuenta (`sinConfirmar`). Uno cuya conversación no se puede leer sigue pendiente 24 horas y
 * va en `ilegible`: ante la duda, `status` lo cuenta como presencia, pero no borra la marca ni viaja.
 */
function resolverTipeo({ estado, ahora = Date.now() }) {
  const r = leerTipeo(estado);
  if (r.problem) return { problem: r.problem, pendientes: [] };
  if (r.at === null) return { vacio: true, pendientes: [] };
  const j = r.j;
  // lo confirmado es anterior al registro: una hora posterior no es de antes (un registro escrito con otra hora)
  const antes = (x) => (x && x.at <= r.at ? x : null);
  let confirmado = antes(fecha(j.previo));
  // un registro de antes de `previoMensaje`: su `previo` de mensaje es el último mensaje confirmado
  let mensaje = antes(fecha(j.previoMensaje)) || (confirmado && confirmado.origen === 'mensaje' ? confirmado : null);
  // un registro de antes de `previo`: el último mensaje que la presencia ya confirmó, si es anterior
  if (!confirmado && !Array.isArray(j.pendientes)) {
    try {
      const ver = Date.parse(JSON.parse(fs.readFileSync(path.join(estado, require('./owner-presence.js').VERIFICADO), 'utf8')).at);
      if (Number.isFinite(ver) && ver <= r.at) confirmado = mensaje = { at: ver, sesion: null, origen: 'mensaje' };
    } catch (_) { /* sin confirmar */ }
  }
  if (j.origen !== 'mensaje') confirmado = masNueva(confirmado, { at: r.at, sesion: j.sesion || null, origen: 'cuadro' });
  const candidatos = [...(Array.isArray(j.pendientes) ? j.pendientes : []), ...(j.origen === 'mensaje' ? [j] : [])];
  let vistos = null;
  const pendientes = [];
  let ilegible = null;
  let sinConfirmar = null;
  for (const e of candidatos) {
    const at = e && typeof e.at === 'string' ? Date.parse(e.at) : NaN;
    if (!Number.isFinite(at) || typeof e.huella !== 'string') continue;
    if (vistos === null) vistos = leerVistos(estado);
    const clave = `${e.huella}|${e.at}`;
    // lo resuelto: 'si' o 'no', o `{ v: 'si', at }` con la hora en que se escribió
    let v = vistos[clave];
    let escrito = v && typeof v === 'object' && Number.isFinite(v.at) ? v.at : null;
    if (v && typeof v === 'object') v = v.v;
    if (v !== 'si' && v !== 'no') {
      try {
        const x = require('./owner-presence.js').mensajeConHora({ transcript: e.transcript, huella: e.huella, llana: e.llana, desde: at });
        v = x.v;
        escrito = Number.isFinite(x.at) ? x.at : null;
      } catch (_) { v = 'ilegible'; }
      if (v === 'si' || v === 'no') vistos = anotarVisto(estado, vistos, clave, v === 'si' && escrito !== null ? { v, at: escrito } : v);
    }
    if (v === 'si') {
      // la hora en que se escribió, no la de entrega: un mensaje escrito antes de la marca y entregado después no la borra
      const c = { at: escrito !== null && escrito < at ? escrito : at, sesion: e.sesion || null, origen: 'mensaje' };
      confirmado = masNueva(confirmado, c);
      mensaje = masNueva(mensaje, c);
      continue;
    }
    if (v === 'no') continue;
    const sigue = ahora - at < (v === 'ilegible' ? VENCE_MS : VENTANA_MS);
    if (sigue) {
      pendientes.push({ at: e.at, sesion: e.sesion || null, huella: e.huella, ...(e.llana ? { llana: e.llana } : {}), ...(e.transcript ? { transcript: e.transcript } : {}) });
      if (v === 'ilegible') ilegible = Math.max(ilegible || at, at);
    } else if (v !== 'ilegible') sinConfirmar = Math.max(sinConfirmar || at, at);
  }
  return { confirmado, mensaje, pendientes, ilegible, sinConfirmar };
}

/** La última hora confirmada de la persona (`{ at, sesion, origen }`, mensaje o cuadro) o null: ante la duda, no cuenta. */
function tipeoConfirmado(estado, ahora) {
  return resolverTipeo({ estado, ahora }).confirmado || null;
}

// la hora (ms) de la firma más nueva del dueño en persona, o null: un click en un cuadro también dice que está. Con el
// registro ilegible, la de ahora: no saber si firmó cuenta como presente. `alFallar` recibe el motivo
function ultimaFirmaDelDueno(estado, { ahora = Date.now(), alFallar } = {}) {
  let firmas = [];
  try { firmas = firmasDelRegistro(estado); } catch (e) { if (alFallar) alFallar(noSeLee(e)); return ahora; }
  let ultima = null;
  for (const j of firmas) {
    if (j.status !== 'ok' || !VIAS_DEL_DUENO.includes(j.via)) continue;
    const ts = horaDeLaFirma(j);
    if (Number.isFinite(ts) && (ultima === null || ts > ultima)) ultima = ts;
  }
  return ultima;
}

/**
 * La respuesta única a «¿el dueño está ausente en esta máquina?»: `{ away, reason, mark, lastTypedAt, problem? }`. La
 * marca, o el silencio de `minutes` minutos (review-policy.js `ownerAway`): ni un mensaje tipeado ni una firma suya en
 * persona. Lo que no se pudo leer cuenta como presente y va en `problem`: ante la duda, el cuadro se muestra.
 */
function status(o = {}) {
  const estado = estadoDe(o);
  const ahora = o.ahora == null ? Date.now() : o.ahora;
  // quien mide con `refrescar` (owner-next y la consola) manda también lo propio, de fondo: una firma por la ventana o la
  // terminal no pasa por el gancho de los mensajes, y sin esto no viajaría
  if (o.refrescar) { try { (o.avisar || require('./owner-presence.js').avisar)({ estado, ahora }); } catch (_) { /* la otra máquina mide sola */ } }
  const P = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'review-policy.js'));
  const minutes = Number.isFinite(o.minutes) ? o.minutes : P.DEFAULTS.plan_review.owner_away_minutes;
  const problemas = [];
  const g = get({ estado, ahora });
  if (g.problem) problemas.push(g.problem);
  const r = resolverTipeo({ estado, ahora });
  if (r.problem) problemas.push(r.problem);
  // la conversación de un mensaje que no se pudo leer: ante la duda cuenta como presencia (no borra la marca ni viaja)
  const dudoso = r.ilegible !== null && r.ilegible !== undefined && (!r.confirmado || r.ilegible > r.confirmado.at);
  if (dudoso) problemas.push('no pude leer la conversación de un mensaje anotado: cuenta como de la persona');
  const t = { at: dudoso ? r.ilegible : r.confirmado ? r.confirmado.at : null };
  const out = (x) => ({ ...x, mark: g.mark || null, lastTypedAt: t.at, ...(problemas.length ? { problem: problemas.join('; ') } : {}) });
  if (g.mark) return out(P.ownerAway({ mark: g.mark, now: ahora, minutes }));
  if (r.vacio || r.problem) {
    return out({ away: false, reason: r.problem ? 'no pude leer cuándo escribió la persona por última vez: cuenta como presente'
      : 'no hay registro de un mensaje tipeado por la persona en esta máquina: cuenta como presente' });
  }
  // una firma suya más nueva que el último mensaje también es presencia: contestó un cuadro sin tipear
  let sinRegistro = null;
  const f = ultimaFirmaDelDueno(estado, { ahora, alFallar: (motivo) => { sinRegistro = motivo; } });
  if (sinRegistro) {
    problemas.push(sinRegistro);
    return out({ away: false, reason: 'no pude leer si la persona firmó: cuenta como presente' });
  }
  const firmo = f !== null && (t.at === null || f > t.at);
  const ultima = firmo ? f : t.at;
  // hay mensajes anotados y ninguno confirmado como de la persona (sólo turnos programados, por ejemplo): no hay presencia
  // que mostrar, y contarla sería tomar el despertador por el dueño
  const local = ultima === null
    ? { away: true, reason: 'ningún mensaje anotado en esta máquina está confirmado como tipeado por la persona' }
    : P.ownerAway({ mark: null, lastTypedAt: ultima, seenAs: firmo ? 'firmó' : 'escribió', now: ahora, minutes });
  // un mensaje más nuevo que la conversación nunca confirmó: no cuenta, pero se dice, por si es una forma que no conocemos
  if (local.away && r.sinConfirmar && (ultima === null || r.sinConfirmar > ultima)) {
    const hace = Math.max(0, Math.floor((ahora - r.sinConfirmar) / 60000));
    local.reason = `${local.reason} (hay un mensaje de hace ${hace} minutos que la conversación no confirmó como de la persona)`;
  }
  if (!local.away || o.otras === false) return out(local);
  return out(enOtraMaquina({ estado, ahora, minutes, desde: ultima === null ? undefined : ultima, refrescar: o.refrescar }) || local);
}

/**
 * El dueño callado en esta máquina que escribió o contestó un cuadro en otra suya: `{ away: false, reason,
 * otraMaquina }`, o null. La hora de la otra la trae el sitio (owner-presence.js); con `refrescar`, se le pregunta antes de
 * contestar (una función, o true para owner-presence.js `refrescar`). Sólo apaga el «ausente» por silencio: la marca
 * sigue mandando, y nada de esto firma.
 */
function enOtraMaquina({ estado, ahora, minutes, desde, refrescar }) {
  let OP;
  try { OP = require('./owner-presence.js'); } catch (_) { return null; }
  if (refrescar) { try { (typeof refrescar === 'function' ? refrescar : () => OP.refrescar({ estado }))(); } catch (_) { /* con lo último leído */ } }
  const otra = OP.otraMaquina({ estado, desde });
  if (!otra) return null;
  const hace = Math.max(0, Math.floor((ahora - otra.at) / 60000));
  if (hace >= minutes) return null;
  return { away: false, reason: `escribió o contestó un cuadro hace ${hace} minutos en otra máquina suya (${otra.maquina})`, otraMaquina: otra.maquina };
}

// los minutos de la política de la organización; sin poder leerla, los de fábrica
function minutosDeLaPolitica() {
  try {
    const PR = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'plan-review.js'));
    return PR.configDeLaOrganizacion().values.plan_review.owner_away_minutes;
  } catch (_) { return undefined; }
}

module.exports = { ARCHIVO, TYPED_FILE, VENCE_MS, VIAS_DEL_DUENO, set, clear, get, noteTyped, tipeoConfirmado, status, minutosDeLaPolitica, ultimaFirmaDelDueno };

if (require.main === module) {
  const [accion, ...resto] = process.argv.slice(2);
  if (accion !== 'status') {
    process.stderr.write('uso: owner-away.js status [--json]\n');
    process.exit(2);
  }
  const home = process.env.HOME || process.env.USERPROFILE || require('os').homedir();
  const r = status({ home, minutes: minutosDeLaPolitica(), refrescar: true });
  if (resto.includes('--json')) process.stdout.write(`${JSON.stringify(r)}\n`);
  else process.stdout.write(`${r.away ? 'ausente' : 'presente'}: ${r.reason}${r.problem ? ` (${r.problem})` : ''}\n`);
  process.exit(0);
}
