'use strict';
/**
 * adhoc-take.js — la toma del camino corto: el carril de una sesión pasa a la que sigue su trabajo (@story-10.34).
 *
 * Un camino corto vive en `adhoc/<sesión>.json` y lleva la clave de su trabajo (work-id.js: el repo y la rama de su
 * copia). Cuando la sesión se retoma con otro número, o termina y otra sigue en la misma copia, la nueva toma el carril
 * sola, con la firma que ya dio el dueño, sin `adhoc adopt` ni una sucesora nombrada. Hay dos caminos:
 *
 *   - por la cadena: el registro de retomadas (scripts/lib/resumed-sessions.js) dice que la sesión es la vigente de la
 *     cadena de la que lo lleva (S1 → S2 → S3). Toma desde cualquier carpeta y aunque la vieja figure viva: `relaunch`
 *     la paró. No pide git, así que lo usan también el portón de edición, el de escritura por consola y el freno de
 *     guardar, cada vez que la sesión no tiene carril propio.
 *   - por la clave: la clave de la copia de la sesión es la del carril, y la sesión que lo lleva ya no está (viva, o sin
 *     saber si vive, no se le saca; sin registro ni conversación de Claude puede ser de Codex, y tampoco). Lo hace sólo
 *     `marker.js adhoc get`, que paga los dos git de la clave.
 *
 * La toma nunca deja un carril sin firma: escribe el carril nuevo entero antes de borrar el viejo, bajo un candado
 * (`adhoc/<vieja>.json.toma`, creado con `wx`). La carpeta del pase y el estante de copias se mudan con él; si algo
 * falla, se deshace. Una toma cortada a la mitad (los dos carriles en disco) la termina la próxima lectura de la sesión
 * nueva, y mientras tanto nadie más toma el viejo.
 *
 * No usa el estado de marker-shared.js: la carpeta del estado, las sesiones y el lector de vida van explícitos, para
 * que lo llamen los ganchos con la sesión del evento y las pruebas con una casa de juguete.
 */

const fs = require('fs');
const path = require('path');

const CANDADO_VENCE_MS = 60 * 1000;
const ESPERA_MS = 2000;
const PASO_MS = 100;

const io = () => require('./story-gate-io.js');
const retomadas = () => require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'resumed-sessions.js'));

const limpio = (sid) => String(sid || '').replace(/[/\\]/g, '_');
const firmaDe = (c) => String((c && (c.firmadaEn || c.declaredAt)) || '');
const desdeCuando = (c) => (c && (c.llevaDesde || c.adoptedAt || c.declaredAt)) || null;
const candadoDe = (stateDir, sid) => `${io().adhocPath(stateDir, sid)}.toma`;
const paseDe = (stateDir, sid) => path.join(stateDir, 'adhoc', `${limpio(sid)}-pase`);
const estanteDe = (stateDir, sid) => require('./adhoc-base.js').estanteDe(stateDir, sid);
const leerCrudo = (f) => { try { return require('./path-resolver.js').nativeRecord(JSON.parse(fs.readFileSync(f, 'utf8'))); } catch (_) { return null; } };

function dormir(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (_) { /* sin espera */ }
}

function pidCorre(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return !!(e && e.code === 'EPERM'); }
}

/** ¿El candado está vivo? Uno de más de un minuto, o de un proceso que ya no corre, está vencido. */
function candadoVivo(f, ahora = Date.now()) {
  const c = leerCrudo(f);
  if (!c) {
    // existe y no se lee: recién creado y todavía vacío, o roto. Se mira su edad
    try { return ahora - fs.statSync(f).mtimeMs < CANDADO_VENCE_MS; } catch (_) { return false; }
  }
  const t = Date.parse(c.hora || '');
  if (Number.isNaN(t) || ahora - t > CANDADO_VENCE_MS) return false;
  return pidCorre(Number(c.pid));
}

/**
 * Toma el candado de la toma del carril de `viejo`. `{ ok: true }`, o `{ ok: false, enCurso }` si otra toma lo tiene.
 * Uno vencido se reemplaza en dos pasos: se renombra a un nombre propio (de dos que lo ven vencido, uno solo gana el
 * renombre) y se crea de nuevo con `wx`.
 */
function tomarCandado(stateDir, viejo, propio) {
  const f = candadoDe(stateDir, viejo);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const contenido = JSON.stringify({ pid: process.pid, hora: new Date().toISOString(), de: viejo, a: propio });
  for (let intento = 0; intento < 2; intento += 1) {
    try {
      fs.writeFileSync(f, contenido, { flag: 'wx' });
      return { ok: true };
    } catch (e) {
      if (!e || e.code !== 'EEXIST') return { ok: false, motivo: `no pude tomar el candado de la toma (${(e && e.code) || e})` };
    }
    if (candadoVivo(f)) {
      const c = leerCrudo(f) || {};
      return { ok: false, enCurso: true, motivo: `otra toma del camino corto de ${viejo} está en curso${c.a ? ` (hacia ${c.a})` : ''}` };
    }
    const apartado = `${f}.vencido-${process.pid}`;
    try { fs.renameSync(f, apartado); } catch (_) { continue; }
    // entre mirarlo y apartarlo, otra toma pudo reemplazar el vencido por el suyo: lo apartado es lo que hay que mirar.
    // Si está vivo, era el de ella: vuelve a su lugar y la toma es suya
    if (candadoVivo(apartado)) {
      const c = leerCrudo(apartado) || {};
      // con un enlace, que no pisa: si ya hay otro en su lugar, también hay una toma en curso
      try { fs.linkSync(apartado, f); } catch (_) { /* ya hay otro en su lugar */ }
      try { fs.unlinkSync(apartado); } catch (_) { /* queda apartado, no estorba */ }
      return { ok: false, enCurso: true, motivo: `otra toma del camino corto de ${viejo} está en curso${c.a ? ` (hacia ${c.a})` : ''}` };
    }
    try { fs.unlinkSync(apartado); } catch (_) { /* queda apartado, no estorba */ }
  }
  return { ok: false, enCurso: true, motivo: `otra toma del camino corto de ${viejo} está en curso` };
}

function soltarCandado(stateDir, viejo) {
  try { fs.unlinkSync(candadoDe(stateDir, viejo)); } catch (_) { /* no estaba */ }
}

/** Los carriles en disco: `[{ sid, carril }]`, crudos, sin los candados ni las carpetas del pase. */
function carrilesEnDisco(stateDir) {
  const dir = path.join(stateDir, 'adhoc');
  let nombres = [];
  try { nombres = fs.readdirSync(dir); } catch (_) { return []; }
  const out = [];
  for (const n of nombres) {
    if (!n.endsWith('.json')) continue;
    const c = leerCrudo(path.join(dir, n));
    if (c && typeof c === 'object') out.push({ sid: n.slice(0, -'.json'.length), carril: c });
  }
  return out;
}

/** Las sesiones que llevaron el carril antes de la que lo lleva hoy, de la más vieja a la última. */
function historia(carril) {
  const antes = Array.isArray(carril && carril.sesionesAnteriores) ? carril.sesionesAnteriores : [];
  return [...new Set([...antes, ...(carril && carril.adoptedFrom ? [carril.adoptedFrom] : [])].map(limpio).filter(Boolean))];
}

/**
 * La sesión que ya tomó el carril de `viejo` (una cuya historia lo nombra, con su misma firma), o null. Se mira la
 * historia entera y no sólo el último paso: tomado por S2 y retomado por S3, el de S1 sigue siendo de S3.
 */
function tomadoPor(stateDir, viejo, carril, carriles = carrilesEnDisco(stateDir)) {
  const firma = firmaDe(carril);
  const hit = carriles.find((x) => x.sid !== viejo && historia(x.carril).includes(viejo) && firma && firmaDe(x.carril) === firma);
  return hit ? hit.sid : null;
}

/**
 * Lo que dice la vida de la sesión vieja para la toma por la clave: null si se puede tomar, o el motivo. `vida(sid)`
 * devuelve `{ alive, pid, unknown, sinRegistro }` (session-liveness.js); `deClaude(sid)`, si hay una conversación de
 * Claude de esa sesión en esta máquina.
 */
function negativaDeVida(viejo, { vida, deClaude }) {
  let v;
  try { v = vida(viejo) || {}; } catch (e) { v = { unknown: (e && e.message) || String(e) }; }
  if (v.unknown) return `no pude saber si la sesión ${viejo} sigue viva (${v.unknown}): no le saco su camino corto`;
  if (v.alive) return `la sesión ${viejo} está viva${v.pid ? ` (pid ${v.pid})` : ''}: lleva este trabajo; cerrala primero, o que cierre ella su camino corto`;
  if (v.sinRegistro && !(deClaude && deClaude(viejo))) {
    return `la sesión ${viejo} no tiene registro ni conversación de Claude en esta máquina (puede ser de Codex, y seguir viva): no le saco su camino corto`;
  }
  return null;
}

// mudar un archivo o carpeta de la sesión vieja a la nueva; un destino que ya estaba (de un carril viejo y cerrado de la
// nueva) se aparta con la hora, y se anota
function mudar(desde, hacia, hechos, ahora) {
  if (!fs.existsSync(desde)) return;
  if (fs.existsSync(hacia)) {
    const apartado = `${hacia}.apartado-${ahora.replace(/[:.]/g, '-')}`;
    fs.renameSync(hacia, apartado);
    hechos.push({ desde: hacia, hacia: apartado, apartado: true });
  }
  fs.mkdirSync(path.dirname(hacia), { recursive: true });
  fs.renameSync(desde, hacia);
  hechos.push({ desde, hacia });
}

/** Vuelve atrás lo mudado; devuelve lo que no pudo volver (`hacia → desde (error)`), para decirlo en el motivo. */
function deshacer(hechos) {
  const quedo = [];
  for (const h of [...hechos].reverse()) {
    try { fs.renameSync(h.hacia, h.desde); } catch (e) { quedo.push(`${h.hacia} → ${h.desde} (${(e && e.code) || (e && e.message) || e})`); }
  }
  return quedo;
}

/**
 * Pasa el camino corto de `viejo` a `propio`. `via`: 'cadena' (no mira la vida de la vieja) o 'clave' (con las reglas de
 * vida). `trabajo`: la clave del trabajo para anotar en un carril viejo que no la traía (ADHOC_MIGRATE). `avisar(viejo,
 * propio)`: opcional, avisa a la oficina; si falla, se anota y la toma vale igual.
 *
 * @returns {{ codigo: number, motivo?: string, enCurso?: boolean, carril?: object }}
 */
function tomarTrabajo({ stateDir, propio, viejo, via, vida = null, deClaude = null, trabajo = null, avisar = null, ahora = new Date().toISOString() }) {
  const IO = io();
  viejo = limpio(viejo);
  propio = limpio(propio);
  if (!viejo || !propio || propio === '_nosession') return { codigo: 2, motivo: 'falta la sesión vieja o la propia' };
  if (viejo === propio) return { codigo: 2, motivo: 'ese camino corto ya es de esta sesión' };
  if (!['cadena', 'clave'].includes(via)) return { codigo: 2, motivo: `vía de toma desconocida (${via})` };
  const candado = tomarCandado(stateDir, viejo, propio);
  if (!candado.ok) return { codigo: 1, motivo: candado.motivo, enCurso: !!candado.enCurso };
  try {
    if (IO.readAdhoc(stateDir, propio)) return { codigo: 1, motivo: 'esta sesión ya tiene un camino corto abierto: no tomo otro' };
    const archivo = IO.adhocPath(stateDir, viejo);
    const carril = leerCrudo(archivo);
    if (!carril) return { codigo: 1, motivo: `la sesión ${viejo} no tiene un camino corto` };
    // uno vencido no se revive: tomarlo le daría un día más a una firma vieja, sin un click nuevo
    if (!IO.readAdhoc(stateDir, viejo)) return { codigo: 1, motivo: `el camino corto de ${viejo} venció (lleva horas sin tocarse) o no trae motivo: pedí uno nuevo` };
    const ya = tomadoPor(stateDir, viejo, carril);
    if (ya) return { codigo: 1, motivo: `el camino corto de ${viejo} ya lo tomó la sesión ${ya}` };
    if (via === 'clave') {
      const no = negativaDeVida(viejo, { vida, deClaude });
      if (no) return { codigo: 1, motivo: no };
    }
    const anteriores = [...new Set([...(Array.isArray(carril.sesionesAnteriores) ? carril.sesionesAnteriores : []), ...(carril.adoptedFrom ? [carril.adoptedFrom] : [])]
      .map(limpio).filter((s) => s && s !== viejo && s !== propio))];
    // quién lo abrió se anota en la primera toma y no cambia: si el carril vuelve a esa sesión, la historia la saca
    const abiertoPor = sesionQueAbrio(carril, viejo);
    const nuevo = { ...carril, abiertoPor, adoptedFrom: viejo, adoptedAt: ahora, llevaDesde: ahora, lastTouch: ahora, ...(anteriores.length ? { sesionesAnteriores: anteriores } : {}),
      ...(trabajo && !(carril.trabajo && carril.trabajo.clave) ? { trabajo } : {}) };
    // la sucesora nombrada era de la adopción de antes: no pasa
    delete nuevo.sucesora;
    delete nuevo.nombradaPor;
    if (!anteriores.length) delete nuevo.sesionesAnteriores;
    IO.writeAdhoc(stateDir, propio, nuevo);
    const hechos = [];
    try {
      mudar(paseDe(stateDir, viejo), paseDe(stateDir, propio), hechos, ahora);
      mudar(estanteDe(stateDir, viejo), estanteDe(stateDir, propio), hechos, ahora);
      fs.unlinkSync(archivo);
    } catch (e) {
      const quedo = deshacer(hechos);
      try { fs.unlinkSync(IO.adhocPath(stateDir, propio)); } catch (e2) { if (e2 && e2.code !== 'ENOENT') quedo.push(`${IO.adhocPath(stateDir, propio)} sin borrar (${e2.code || e2.message})`); }
      const motivo = `no pude mudar el camino corto de ${viejo} (${(e && e.message) || e}): no lo tomé${quedo.length ? `; y no pude volver atrás: ${quedo.join('; ')}` : ''}`;
      IO.appendLog(stateDir, 'adhoc.log', propio, { kind: 'ADHOC_TAKE_FAILED', de: viejo, a: propio, via, motivo: motivo.slice(0, 600) });
      return { codigo: 1, motivo };
    }
    // el permiso de un guardado ajeno lo firmó la sesión vieja, para su carril: no pasa
    try { require('./adhoc-foreign-save.js').borrarPermiso(stateDir, viejo); } catch (_) { /* sin permiso que borrar */ }
    const clave = (nuevo.trabajo && nuevo.trabajo.clave) || null;
    const apartados = hechos.filter((h) => h.apartado).map((h) => h.hacia);
    IO.appendLog(stateDir, 'adhoc.log', propio, { kind: 'ADHOC_TAKE', de: viejo, a: propio, via, clave, reason: carril.reason || null, files: (carril.files || []).length, ...(apartados.length ? { apartados } : {}) });
    if (trabajo && !(carril.trabajo && carril.trabajo.clave)) IO.appendLog(stateDir, 'adhoc.log', propio, { kind: 'ADHOC_MIGRATE', de: viejo, clave: trabajo.clave });
    IO.appendLog(stateDir, 'gates.log', propio, { name: 'adopt-session', status: 'ok', via: `toma:${via}`, desde: viejo, a: propio });
    if (typeof avisar === 'function') {
      try { avisar(viejo, propio); } catch (e) { IO.appendLog(stateDir, 'adhoc.log', propio, { kind: 'ADHOC_TAKE_NOTICE_FAILED', de: viejo, motivo: String((e && e.message) || e).slice(0, 300) }); }
    }
    return { codigo: 0, carril: nuevo };
  } finally {
    soltarCandado(stateDir, viejo);
  }
}

/**
 * Termina una toma cortada a la mitad: el carril de `propio` dice `adoptedFrom: V`, y `adhoc/V.json` sigue ahí con la
 * misma firma. Muda lo que falte (el pase, el estante), borra el viejo y el candado, y deja ADHOC_TAKE_DONE. `true` si
 * terminó una, `false` si no había ninguna, `{ motivo }` si la había y no se pudo terminar.
 */
function terminarTomaCortada(stateDir, propio, { avisar = null } = {}) {
  const IO = io();
  propio = limpio(propio);
  const mio = leerCrudo(IO.adhocPath(stateDir, propio));
  if (!mio || !firmaDe(mio)) return false;
  // cualquier sesión de la historia puede haber quedado a medias: cortada S1 → S2 y relanzada S2 como S3, la que sobra
  // es la de S1, que ya no es la del último paso
  let hizo = false;
  for (const viejo of historia(mio).reverse()) {
    if (viejo === propio) continue;
    const r = terminarUna(stateDir, propio, viejo, mio, { avisar });
    if (r && r.motivo) return r;
    if (r) hizo = true;
  }
  return hizo;
}

function terminarUna(stateDir, propio, viejo, mio, { avisar }) {
  const IO = io();
  const archivoViejo = IO.adhocPath(stateDir, viejo);
  const suyo = leerCrudo(archivoViejo);
  if (!suyo || firmaDe(suyo) !== firmaDe(mio)) return false;
  // con su candado vivo, la toma sigue en curso (escribió el carril nuevo y todavía no borró el viejo): no está cortada
  if (candadoVivo(candadoDe(stateDir, viejo))) return false;
  const ahora = new Date().toISOString();
  const hechos = [];
  try {
    mudar(paseDe(stateDir, viejo), paseDe(stateDir, propio), hechos, ahora);
    mudar(estanteDe(stateDir, viejo), estanteDe(stateDir, propio), hechos, ahora);
    fs.unlinkSync(archivoViejo);
  } catch (e) {
    const motivo = String((e && e.message) || e).slice(0, 300);
    IO.appendLog(stateDir, 'adhoc.log', propio, { kind: 'ADHOC_TAKE_DONE', de: viejo, a: propio, ok: false, motivo });
    return { motivo: `no pude terminar de tomar el camino corto de ${viejo} (${motivo}): sigue a medias, y nadie más lo toma` };
  }
  soltarCandado(stateDir, viejo);
  try { require('./adhoc-foreign-save.js').borrarPermiso(stateDir, viejo); } catch (_) { /* sin permiso */ }
  IO.appendLog(stateDir, 'adhoc.log', propio, { kind: 'ADHOC_TAKE_DONE', de: viejo, a: propio, ok: true });
  if (typeof avisar === 'function') { try { avisar(viejo, propio); } catch (_) { /* la oficina se entera en su próxima lectura */ } }
  return true;
}

/**
 * La toma por la cadena, para quien lee el carril de la sesión `sid` desde su propio evento (el portón, el freno de
 * guardar, `adhoc get`). Sin carril propio, busca hacia atrás en la cadena de retomadas la primera sesión con un carril
 * vigente, y lo toma sólo si `sid` es la vigente de su cadena: con S1 → S2 → S3, S2 no toma el de S1. Con carril propio,
 * sólo termina una toma cortada. Si otra herramienta de la misma sesión está tomando, espera hasta dos segundos.
 *
 * @returns {{ tomado?: object, motivo?: string } | null} null si no había nada que tomar
 */
function tomarPorLaCadena(stateDir, sid, { avisar = null } = {}) {
  const IO = io();
  const propio = limpio(sid);
  if (!propio || propio === '_nosession') return null;
  if (fs.existsSync(IO.adhocPath(stateDir, propio))) {
    const fin = terminarTomaCortada(stateDir, propio, { avisar });
    return fin && fin.motivo ? { motivo: fin.motivo } : null;
  }
  const R = retomadas();
  const filas = R.leer(stateDir);
  if (filas.problema) return { motivo: filas.problema };
  if (!filas.length) return null;
  for (const s of R.anteriores(stateDir, propio, filas)) {
    if (!IO.readAdhoc(stateDir, s)) continue;
    const v = R.vigenteDe(stateDir, s, filas);
    if (v.vigente !== propio) return { motivo: v.ambigua || v.ciclo || `el camino corto de ${s} es de la sesión ${v.vigente}, la última de su cadena de retomadas` };
    let r = tomarTrabajo({ stateDir, propio, viejo: s, via: 'cadena', avisar });
    for (let esperado = 0; r.enCurso && esperado < ESPERA_MS; esperado += PASO_MS) {
      dormir(PASO_MS);
      const ya = IO.readAdhoc(stateDir, propio);
      if (ya) return { tomado: ya };
      r = tomarTrabajo({ stateDir, propio, viejo: s, via: 'cadena', avisar });
    }
    return r.codigo === 0 ? { tomado: r.carril } : { motivo: r.motivo };
  }
  return null;
}

/**
 * Anota por qué la toma por la cadena no se hizo, para quien lee el carril desde un gancho y no puede mostrarlo (el
 * portón y el freno de guardar dicen «sin camino corto»): el motivo queda en `adhoc/<sid>.json.toma-negada` y una vez
 * en `adhoc.log` (ADHOC_TAKE_REFUSED), sólo cuando cambia, para no llenar el registro en cada edición. `adhoc get` lo
 * dice entero.
 */
function anotarNegativa(stateDir, sid, motivo) {
  const IO = io();
  const f = `${IO.adhocPath(stateDir, sid)}.toma-negada`;
  let antes = null;
  try { antes = JSON.parse(fs.readFileSync(f, 'utf8')).motivo; } catch (_) { /* sin anotar */ }
  if (antes === motivo) return;
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ motivo, ts: new Date().toISOString() }));
  } catch (_) { /* el registro igual lo dice */ }
  IO.appendLog(stateDir, 'adhoc.log', sid, { kind: 'ADHOC_TAKE_REFUSED', motivo: String(motivo).slice(0, 600) });
}

/**
 * Los carriles de otras sesiones con la clave `clave`: `[{ sid, carril, migrar }]`. A uno viejo, sin clave, de una sesión
 * que ya no está, se le calcula con `trabajoDe(carril.cwd)` sin escribir en su archivo (`migrar`: la clave a anotar al
 * tomarlo). Saltea los vencidos, los que tienen una toma en curso y los que ya tomó otra sesión.
 */
function candidatosPorLaClave({ stateDir, propio, clave, trabajoDe, vida = null }) {
  const IO = io();
  propio = limpio(propio);
  const carriles = carrilesEnDisco(stateDir);
  const out = [];
  for (const { sid, carril } of carriles) {
    if (sid === propio || !IO.readAdhoc(stateDir, sid)) continue;
    if (fs.existsSync(candadoDe(stateDir, sid)) && candadoVivo(candadoDe(stateDir, sid))) continue;
    if (tomadoPor(stateDir, sid, carril, carriles)) continue;
    if (carril.trabajo && carril.trabajo.clave) {
      if (carril.trabajo.clave === clave) out.push({ sid, carril, migrar: null });
      continue;
    }
    // el carril de una sesión viva no se toca, ni para calcularle la clave
    let v = {};
    try { v = vida ? vida(sid) || {} : {}; } catch (_) { v = { unknown: true }; }
    if (v.alive || v.unknown || !carril.cwd) continue;
    const t = trabajoDe(carril.cwd);
    if (t && t.clave === clave) out.push({ sid, carril, migrar: { clave: t.clave, repo: t.repo, rama: t.rama } });
  }
  return out;
}

/**
 * La sesión que abrió el carril: la que anotó la primera toma (`abiertoPor`), o la más vieja de las que lo llevaron, o
 * `sid` si nunca cambió de manos. Lo que se nombra por el carril (la constancia del salteo del pase) no cambia al
 * tomarlo, tampoco cuando vuelve a la sesión que lo abrió.
 */
function sesionQueAbrio(carril, sid) {
  if (carril && typeof carril.abiertoPor === 'string' && carril.abiertoPor) return limpio(carril.abiertoPor);
  return historia(carril)[0] || limpio(sid);
}

/** Texto de un carril para una negativa: la sesión que lo lleva y desde cuándo. */
function quienLoLleva({ sid, carril }) {
  const d = desdeCuando(carril);
  return `${sid}${d ? ` (desde ${d})` : ''}`;
}

module.exports = {
  tomarTrabajo, terminarTomaCortada, tomarPorLaCadena, anotarNegativa, candidatosPorLaClave, quienLoLleva, tomadoPor, carrilesEnDisco, negativaDeVida, sesionQueAbrio,
  candadoDe, CANDADO_VENCE_MS,
};
