'use strict';
/**
 * owner-away.js — la marca del dueño ausente. La pone quien recibe el mensaje del dueño cuando dice que se va (la
 * coordinadora, o la propia sesión si no hay coordinadora): con la marca puesta, las revisiones siguen la celda de «dueño
 * ausente» enseguida, sin esperar los minutos sin respuesta. No hay una lista de frases: lo juzga quien recibe el mensaje.
 * Pero la frase tiene que estar en un mensaje tipeado por la persona en esa sesión en los últimos 30 minutos (`verificar`):
 * el agente no se pone la marca solo. Sin eso, el dueño cuenta como ausente igual por los minutos sin respuesta.
 *
 * Se borra sola cuando el dueño vuelve: un mensaje tipeado por la persona (el gancho de cada mensaje lo anota, y cuenta
 * cuando la conversación confirma que lo tipeó: `tipeoConfirmado`), un mensaje de la
 * oficina verificado, una firma suya posterior a la marca (los renglones `<firma>-signed` de gates.log por ventana,
 * terminal, click o mensaje; una firma por delegación no cuenta) o el vencimiento a las 24 horas. Cada puesta y cada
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
const fs = require('fs');
const path = require('path');

const ARCHIVO = 'owner-away.json';
// la hora del último mensaje tipeado por la persona en esta máquina, para medir el silencio
const TYPED_FILE = 'owner-typed.json';
const VENCE_MS = 24 * 3600 * 1000;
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
 * La firma del dueño más vieja posterior a `desde` (ms): `{ firma }` (null si no hay) o `{ problema }` si el registro
 * existe y no se puede leer, que no es lo mismo que «no firmó».
 */
function firmaDelDuenoDesde(estado, desde) {
  let lineas = [];
  try { lineas = fs.readFileSync(path.join(estado, 'gates.log'), 'utf8').split('\n'); } catch (e) {
    return e.code === 'ENOENT' ? { firma: null } : { problema: `no pude leer gates.log: ${e.code || e.message}` };
  }
  for (const l of lineas) {
    if (!l || l.indexOf('-signed') < 0) continue;
    let j;
    try { j = JSON.parse(l); } catch (_) { continue; }
    if (!j || typeof j.name !== 'string' || !/-signed$/.test(j.name) || j.status !== 'ok' || !VIAS_DEL_DUENO.includes(j.via)) continue;
    const ts = Date.parse(j.ts);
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
  const tipeo = Number.isFinite(desde) ? tipeoConfirmado(estado) : null;
  if (!Number.isFinite(desde) || ahora - desde >= VENCE_MS) motivo = 'venció a las 24 h de puesta';
  else if (tipeo && tipeo.origen === 'mensaje' && tipeo.at > desde) motivo = `mensaje de la persona en la sesión ${String(tipeo.sesion || '').slice(0, 8) || 'sin dato'}`;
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
 * mensaje (con `prompt` y `transcript`) y el del cuadro (sin `prompt`). Del mensaje se guarda la huella de su texto (nunca
 * el texto) y su conversación: el gancho corre antes de que la conversación anote quién lo escribió, así que queda
 * pendiente, y cuenta sólo cuando ella confirma que lo tipeó la persona (`tipeoConfirmado`); la hora viaja a las otras
 * máquinas con la misma condición (owner-presence.js). Lleva `previo`, la última hora ya confirmada: un turno programado
 * que pisa el registro no borra el último mensaje de la persona.
 */
function noteTyped(o = {}) {
  const estado = estadoDe(o);
  const ahora = o.ahora == null ? Date.now() : o.ahora;
  fs.mkdirSync(estado, { recursive: true });
  const tmp = `${path.join(estado, TYPED_FILE)}.tmp-${process.pid}`;
  const mensaje = o.prompt === undefined ? { origen: 'cuadro' }
    : { origen: 'mensaje', huella: require('crypto').createHash('sha256').update(String(o.prompt).trim()).digest('hex'), ...(o.transcript ? { transcript: String(o.transcript) } : {}) };
  const previo = mensaje.origen === 'mensaje' ? tipeoConfirmado(estado) : null;
  const anotado = { at: new Date(ahora).toISOString(), sesion: String(o.sesion || '').slice(0, 80), ...mensaje, ...(previo ? { previo: { at: new Date(previo.at).toISOString(), sesion: previo.sesion, origen: previo.origen } } : {}) };
  fs.writeFileSync(tmp, `${JSON.stringify(anotado)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, path.join(estado, TYPED_FILE));
  // la hora viaja al sitio, de fondo, para las otras máquinas del dueño; sin clave aprobada no sale nada
  try { require('./owner-presence.js').avisar({ estado, ahora }); } catch (_) { /* sin aviso: la otra máquina mide sola */ }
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

/**
 * La última hora que cuenta como de la persona: `{ at, sesion, origen }` (`origen` 'mensaje' o 'cuadro') o null. Un
 * cuadro contestado cuenta siempre. Un mensaje cuenta si su conversación confirma que lo tipeó la persona
 * (owner-presence.js `mensajeDeLaPersona`); si dice que no, o todavía no lo anotó, o no se puede leer, cuenta el `previo`
 * que el registro trae. Ante la duda, el mensaje no cuenta.
 */
function tipeoConfirmado(estado) {
  const { at, j } = leerTipeo(estado);
  if (at === null || !j) return null;
  if (j.origen !== 'mensaje') return { at, sesion: j.sesion, origen: 'cuadro' };
  let v = 'todavia';
  try { v = require('./owner-presence.js').mensajeDeLaPersona({ transcript: j.transcript, huella: j.huella, desde: at }); } catch (_) { v = 'todavia'; }
  if (v === 'si') return { at, sesion: j.sesion, origen: 'mensaje' };
  const p = j.previo && typeof j.previo.at === 'string' ? Date.parse(j.previo.at) : NaN;
  if (Number.isFinite(p)) return { at: p, sesion: j.previo.sesion, origen: j.previo.origen === 'cuadro' ? 'cuadro' : 'mensaje' };
  // sin previo (un registro de antes de que lo llevara): el último mensaje que la presencia ya confirmó, si es anterior
  try {
    const ver = Date.parse(JSON.parse(fs.readFileSync(path.join(estado, require('./owner-presence.js').VERIFICADO), 'utf8')).at);
    if (Number.isFinite(ver) && ver <= at) return { at: ver, sesion: null, origen: 'mensaje' };
  } catch (_) { /* sin confirmar */ }
  return null;
}

// `{ at }` (ms, null sin uno que cuente) o `{ at: null, problem }`: un registro ilegible no es silencio
function ultimoTipeo(estado) {
  const r = leerTipeo(estado);
  if (r.problem || r.at === null) return { at: null, ...(r.problem ? { problem: r.problem } : {}) };
  const c = tipeoConfirmado(estado);
  return { at: c ? c.at : null, ...(c ? {} : { sinConfirmar: true }) };
}

// la hora (ms) de la firma más nueva del dueño en persona, o null: un click en un cuadro también dice que está
function ultimaFirmaDelDueno(estado) {
  let lineas = [];
  try { lineas = fs.readFileSync(path.join(estado, 'gates.log'), 'utf8').split('\n'); } catch (_) { return null; }
  let ultima = null;
  for (const l of lineas) {
    if (!l || l.indexOf('-signed') < 0) continue;
    let j;
    try { j = JSON.parse(l); } catch (_) { continue; }
    if (!j || typeof j.name !== 'string' || !/-signed$/.test(j.name) || j.status !== 'ok' || !VIAS_DEL_DUENO.includes(j.via)) continue;
    const ts = Date.parse(j.ts);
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
  const t = ultimoTipeo(estado);
  if (t.problem) problemas.push(t.problem);
  const out = (r) => ({ ...r, mark: g.mark || null, lastTypedAt: t.at, ...(problemas.length ? { problem: problemas.join('; ') } : {}) });
  if (g.mark) return out(P.ownerAway({ mark: g.mark, now: ahora, minutes }));
  if (t.at === null && !t.sinConfirmar) {
    return out({ away: false, reason: t.problem ? 'no pude leer cuándo escribió la persona por última vez: cuenta como presente'
      : 'no hay registro de un mensaje tipeado por la persona en esta máquina: cuenta como presente' });
  }
  // una firma suya más nueva que el último mensaje también es presencia: contestó un cuadro sin tipear
  const f = ultimaFirmaDelDueno(estado);
  const firmo = f !== null && (t.at === null || f > t.at);
  const ultima = firmo ? f : t.at;
  // hay mensajes anotados y ninguno confirmado como de la persona (sólo turnos programados, por ejemplo): no hay presencia
  // que mostrar, y contarla sería tomar el despertador por el dueño
  const local = ultima === null
    ? { away: true, reason: 'ningún mensaje anotado en esta máquina está confirmado como tipeado por la persona' }
    : P.ownerAway({ mark: null, lastTypedAt: ultima, seenAs: firmo ? 'firmó' : 'escribió', now: ahora, minutes });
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
