'use strict';
/**
 * adhoc-take.js — la toma del camino corto: el carril de una sesión pasa a la que sigue su trabajo (@story-10.34).
 *
 * Un camino corto lleva la clave de su trabajo (work-id.js: el repo y la rama de su copia) y vive en el almacén de
 * story-gate-io.js con su número: el de la sesión para su primer carril (`adhoc/<sesión>.json`), `<sesión>~<copia>` para
 * uno a la par en otra copia (`adhoc/trabajos/<sesión>/<copia>.json`). Cuando la sesión se retoma con otro número, o
 * termina y otra sigue en la misma copia, la nueva toma el carril sola, con la firma que ya dio el dueño, sin
 * `adhoc adopt` ni una sucesora nombrada. Hay dos caminos:
 *
 *   - por la cadena: el registro de retomadas (scripts/lib/resumed-sessions.js) dice que la sesión es la vigente de la
 *     cadena de la que lo lleva (S1 → S2 → S3). Toma todos los carriles de la anterior cuya copia la sesión no lleva,
 *     desde cualquier carpeta y aunque la vieja figure viva: `relaunch` la paró. No pide git, así que lo usan también el
 *     portón de edición, el de escritura por consola y el freno de guardar en cada lectura.
 *   - por la clave: la clave de la copia de la sesión es la del carril, y la sesión que lo lleva ya no está (viva, o sin
 *     saber si vive, no se le saca; sin registro ni conversación de Claude puede ser de Codex, y tampoco). Lo hace sólo
 *     `marker.js adhoc get`, que paga los dos git de la clave. Con un carril que no se puede leer en disco no toma
 *     ninguno: no sabe de quién es el ilegible, y podría ser de este trabajo.
 *
 * Los archivos van por el número del carril (el carril, su carpeta del pase, su estante, su permiso y su candado); la
 * cadena, la firma, `adoptedFrom` y `sesionesAnteriores` van por la sesión. La toma nunca deja un carril sin firma:
 * escribe el carril nuevo entero antes de borrar el viejo, bajo un candado (`<archivo del viejo>.toma`, creado con
 * `wx`). La carpeta del pase y el estante de copias se mudan con él; si algo falla, se deshace. Una toma cortada a la
 * mitad (los dos carriles en disco) la termina la próxima lectura de la sesión nueva, y mientras tanto nadie más toma el
 * viejo.
 *
 * No usa el estado de marker-shared.js: la carpeta del estado, las sesiones y el lector de vida van explícitos, para
 * que lo llamen los ganchos con la sesión del evento y las pruebas con una casa de juguete.
 */

const fs = require('fs');
const path = require('path');
const { whileHeld } = require('./held-file.js');

const CANDADO_VENCE_MS = 60 * 1000;
const ESPERA_MS = 2000;
const PASO_MS = 100;

const io = () => require('./story-gate-io.js');
const retomadas = () => require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'resumed-sessions.js'));

const limpio = (sid) => String(sid || '').replace(/[/\\]/g, '_');
const sesionDe = (numero) => io().sesionDelNumero(limpio(numero));
const firmaDe = (c) => String((c && (c.firmadaEn || c.declaredAt)) || '');
const desdeCuando = (c) => (c && (c.llevaDesde || c.adoptedAt || c.declaredAt)) || null;
const candadoDe = (stateDir, numero) => `${io().archivoDelCarril(stateDir, numero)}.toma`;
const paseDe = (stateDir, numero) => io().carpetaDelPase(stateDir, numero);
const estanteDe = (stateDir, numero) => require('./adhoc-base.js').estanteDe(stateDir, numero);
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
 * Toma el candado de la toma del carril `viejo`. `{ ok: true }`, o `{ ok: false, enCurso }` si otra toma lo tiene.
 * Uno vencido se reemplaza en dos pasos: se renombra a un nombre propio (de dos que lo ven vencido, uno solo gana el
 * renombre) y se crea de nuevo con `wx`.
 */
function tomarCandado(stateDir, viejo, propio) {
  const f = candadoDe(stateDir, viejo);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const contenido = JSON.stringify({ pid: process.pid, hora: new Date().toISOString(), de: viejo, a: propio });
  for (let intento = 0; intento < 2; intento += 1) {
    try {
      whileHeld(() => fs.writeFileSync(f, contenido, { flag: 'wx' }));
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
  try { whileHeld(() => fs.unlinkSync(candadoDe(stateDir, viejo))); } catch (_) { /* no estaba */ }
}

/** Las sesiones que llevaron el carril antes de la que lo lleva hoy, de la más vieja a la última. */
function historia(carril) {
  const antes = Array.isArray(carril && carril.sesionesAnteriores) ? carril.sesionesAnteriores : [];
  return [...new Set([...antes, ...(carril && carril.adoptedFrom ? [carril.adoptedFrom] : [])].map(limpio).filter(Boolean))];
}

/**
 * La sesión que ya tomó el carril `viejo` (una con un carril cuya historia nombra a la sesión de `viejo`, con su misma
 * firma), o null. Se mira la historia entera y no sólo el último paso: tomado por S2 y retomado por S3, el de S1 sigue
 * siendo de S3.
 */
function tomadoPor(stateDir, viejo, carril, carriles = io().todosLosCarriles(stateDir).carriles) {
  const firma = firmaDe(carril);
  const numero = limpio(viejo);
  const sesion = sesionDe(numero);
  const hit = carriles.find((x) => x.numero !== numero && historia(x.carril).includes(sesion) && firma && firmaDe(x.carril) === firma);
  return hit ? hit.sesion : null;
}

/**
 * Lo que dice la vida de la sesión que lleva el carril `viejo` para la toma por la clave: null si se puede tomar, o el
 * motivo. `vida(sid)` devuelve `{ alive, pid, unknown, sinRegistro }` (session-liveness.js); `deClaude(sid)`, si hay una
 * conversación de Claude de esa sesión en esta máquina.
 */
function negativaDeVida(viejo, { vida, deClaude }) {
  const sesion = sesionDe(viejo);
  let v;
  try { v = vida(sesion) || {}; } catch (e) { v = { unknown: (e && e.message) || String(e) }; }
  if (v.unknown) return `no pude saber si la sesión ${sesion} sigue viva (${v.unknown}): no le saco su camino corto`;
  if (v.alive) return `la sesión ${sesion} está viva${v.pid ? ` (pid ${v.pid})` : ''}: lleva este trabajo; cerrala primero, o que cierre ella su camino corto`;
  if (v.sinRegistro && !(deClaude && deClaude(sesion))) {
    return `la sesión ${sesion} no tiene registro ni conversación de Claude en esta máquina (puede ser de Codex, y seguir viva): no le saco su camino corto`;
  }
  return null;
}

// mudar un archivo o carpeta del carril viejo al nuevo; un destino que ya estaba (de un carril viejo y cerrado del
// nuevo número) se aparta con la hora, y se anota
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
 * La copia que comparten los dos carriles, o null. Se miran todas las copias de cada uno (la de su carpeta y las de su
 * lista), como el freno de copias compartidas de `adhoc set`: dos carriles de una sesión no comparten una copia.
 */
function compartenCopia(IO, uno, otro) {
  const deUno = IO.copiasDelCarril(uno);
  // la copia que ya no está (un árbol de trabajo borrado dentro de otro repo) se compara por su carpeta: subiendo por
  // `.git` llegaría al repo que la contenía, y el carril de ese repo parecería de la misma copia (@story-10.34 B4)
  return IO.copiasDelCarril(otro).find((x) => deUno.some((y) => y.clave === x.clave) || (!x.perdida && IO.carrilContiene(uno, x.real, deUno))) || null;
}

/**
 * El número que tendría en la sesión `propia` el carril `viejo`: `{ numero }`, o `{ motivo }` si la sesión ya lleva un
 * carril de una de sus copias. El de la sesión si su primer lugar está libre; si no, `<propia>~<copia>`, con la copia del número
 * viejo si la trae, o la de su carpeta de la lista. Un primero propio que no se lee no es un lugar libre: tomarlo lo
 * pisaría, y su pase quedaría apartado sin decirlo; la toma se niega con su ruta.
 */
function numeroAlTomar(stateDir, propia, viejo, carril) {
  const IO = io();
  const { carriles: lleva, ilegibles } = IO.carrilesQueLleva(stateDir, propia);
  const primero = IO.archivoDelCarril(stateDir, propia);
  if (ilegibles.includes(primero)) {
    return { motivo: `no pude leer ${primero}, el camino corto de esta sesión: no tomo el de ${viejo} encima. Arreglá ese archivo, o cerralo con marker.js adhoc clear desde su copia (o con --repo <copia>)` };
  }
  const copia = IO.copiaPrincipal(carril);
  const compartida = lleva.map((c) => compartenCopia(IO, c.carril, carril)).find(Boolean);
  if (compartida) {
    return { motivo: `esta sesión ya tiene un camino corto abierto: no tomo otro de la misma copia (${compartida.real})`, mismaCopia: true };
  }
  if (!lleva.some((c) => c.numero === propia)) return { numero: propia };
  const deLaCopia = limpio(viejo).includes(IO.SEPARADOR_DE_COPIA) ? limpio(viejo).split(IO.SEPARADOR_DE_COPIA).slice(1).join(IO.SEPARADOR_DE_COPIA) : null;
  if (!deLaCopia && !copia) return { motivo: `esta sesión ya tiene un camino corto abierto, y el de ${viejo} no dice de qué copia es: no lo tomo` };
  // la copia del número viejo puede ser ya el número de un carril vigente propio que hoy vive en otra copia: no se pisa
  const numero = IO.numeroLibre(stateDir, propia, deLaCopia || IO.huellaDeCopia(copia), lleva);
  // un segundo propio que no se lee, en el mismo lugar, tampoco es un lugar libre: se niega igual que con el primero
  const destino = IO.archivoDelCarril(stateDir, numero);
  if (ilegibles.includes(destino)) {
    return { motivo: `no pude leer ${destino}, un camino corto de esta sesión: no tomo el de ${viejo} encima. Arreglá ese archivo, o cerralo con marker.js adhoc clear desde su copia (o con --repo <copia>)` };
  }
  return { numero };
}

/**
 * Pasa el carril `viejo` (su número) a la sesión `propio`. `propio` es la sesión que toma (el número nuevo lo elige la
 * toma: el de la sesión si su primer lugar está libre, si no `<sesión>~<copia>`) o un número de carril ya elegido.
 * `via`: 'cadena' (no mira la vida de la vieja) o 'clave' (con las reglas de vida). `trabajo`: la clave del trabajo para
 * anotar en un carril viejo que no la traía (ADHOC_MIGRATE). `avisar(sesiónVieja, sesiónNueva)`: opcional, avisa a la
 * oficina; si falla, se anota y la toma vale igual.
 *
 * @returns {{ codigo: number, motivo?: string, enCurso?: boolean, carril?: object, numero?: string }}
 */
function tomarTrabajo({ stateDir, propio, viejo, via, vida = null, deClaude = null, trabajo = null, avisar = null, ahora = new Date().toISOString() }) {
  const IO = io();
  viejo = limpio(viejo);
  propio = limpio(propio);
  const propia = propio ? sesionDe(propio) : '';
  const vieja = viejo ? sesionDe(viejo) : '';
  if (!viejo || !propio || propia === '_nosession') return { codigo: 2, motivo: 'falta la sesión vieja o la propia' };
  if (vieja === propia) return { codigo: 2, motivo: 'ese camino corto ya es de esta sesión' };
  if (!['cadena', 'clave'].includes(via)) return { codigo: 2, motivo: `vía de toma desconocida (${via})` };
  const candado = tomarCandado(stateDir, viejo, propio);
  if (!candado.ok) return { codigo: 1, motivo: candado.motivo, enCurso: !!candado.enCurso };
  try {
    const archivo = IO.archivoDelCarril(stateDir, viejo);
    const carril = leerCrudo(archivo);
    if (!carril) return { codigo: 1, motivo: `la sesión ${vieja} no tiene un camino corto${viejo !== vieja ? ` en ${viejo}` : ''}` };
    let destino = propio;
    if (propio === propia) {
      const n = numeroAlTomar(stateDir, propia, viejo, carril);
      if (n.motivo) return { codigo: 1, motivo: n.motivo };
      destino = n.numero;
    } else if (IO.carrilVigente(stateDir, propio)) {
      return { codigo: 1, motivo: `el carril ${propio} ya está abierto: no tomo otro en su lugar` };
    }
    // uno vencido no se revive: tomarlo le daría un día más a una firma vieja, sin un click nuevo
    if (!IO.carrilVigente(stateDir, viejo)) return { codigo: 1, motivo: `el camino corto de ${viejo} venció (lleva horas sin tocarse) o no trae motivo: pedí uno nuevo` };
    const ya = tomadoPor(stateDir, viejo, carril);
    if (ya) return { codigo: 1, motivo: `el camino corto de ${viejo} ya lo tomó la sesión ${ya}` };
    if (via === 'clave') {
      const no = negativaDeVida(viejo, { vida, deClaude });
      if (no) return { codigo: 1, motivo: no };
    }
    const anteriores = [...new Set([...(Array.isArray(carril.sesionesAnteriores) ? carril.sesionesAnteriores : []), ...(carril.adoptedFrom ? [carril.adoptedFrom] : [])]
      .map(limpio).filter((s) => s && s !== vieja && s !== propia))];
    // quién lo abrió se anota en la primera toma y no cambia: si el carril vuelve a esa sesión, la historia la saca
    const abiertoPor = sesionQueAbrio(carril, vieja);
    const nuevo = { ...carril, abiertoPor, adoptedFrom: vieja, adoptedAt: ahora, llevaDesde: ahora, lastTouch: ahora, ...(anteriores.length ? { sesionesAnteriores: anteriores } : {}),
      ...(trabajo && !(carril.trabajo && carril.trabajo.clave) ? { trabajo } : {}) };
    // la sucesora nombrada era de la adopción de antes: no pasa
    delete nuevo.sucesora;
    delete nuevo.nombradaPor;
    if (!anteriores.length) delete nuevo.sesionesAnteriores;
    IO.writeAdhoc(stateDir, destino, nuevo);
    const hechos = [];
    try {
      mudar(paseDe(stateDir, viejo), paseDe(stateDir, destino), hechos, ahora);
      mudar(estanteDe(stateDir, viejo), estanteDe(stateDir, destino), hechos, ahora);
      if (!IO.borrarCarril(stateDir, viejo)) throw new Error(`${archivo} ya no estaba`);
    } catch (e) {
      const quedo = deshacer(hechos);
      try { IO.borrarCarril(stateDir, destino); } catch (e2) { quedo.push(`${IO.archivoDelCarril(stateDir, destino)} sin borrar (${e2.code || e2.message})`); }
      const motivo = `no pude mudar el camino corto de ${viejo} (${(e && e.message) || e}): no lo tomé${quedo.length ? `; y no pude volver atrás: ${quedo.join('; ')}` : ''}`;
      IO.appendLog(stateDir, 'adhoc.log', propia, { kind: 'ADHOC_TAKE_FAILED', de: viejo, a: destino, via, motivo: motivo.slice(0, 600) });
      return { codigo: 1, motivo };
    }
    // el permiso de un guardado ajeno lo firmó la sesión vieja, para su carril: no pasa
    try { require('./adhoc-foreign-save.js').borrarPermiso(stateDir, viejo); } catch (_) { /* sin permiso que borrar */ }
    const clave = (nuevo.trabajo && nuevo.trabajo.clave) || null;
    const apartados = hechos.filter((h) => h.apartado).map((h) => h.hacia);
    IO.appendLog(stateDir, 'adhoc.log', propia, { kind: 'ADHOC_TAKE', de: viejo, a: destino, via, clave, reason: carril.reason || null, files: (carril.files || []).length, ...(apartados.length ? { apartados } : {}) });
    if (trabajo && !(carril.trabajo && carril.trabajo.clave)) IO.appendLog(stateDir, 'adhoc.log', propia, { kind: 'ADHOC_MIGRATE', de: viejo, clave: trabajo.clave });
    IO.appendLog(stateDir, 'gates.log', propia, { name: 'adopt-session', status: 'ok', via: `toma:${via}`, desde: vieja, a: propia,
      ...(viejo !== vieja || destino !== propia ? { carrilDesde: viejo, carrilA: destino } : {}) });
    if (typeof avisar === 'function') {
      try { avisar(vieja, propia); } catch (e) { IO.appendLog(stateDir, 'adhoc.log', propia, { kind: 'ADHOC_TAKE_NOTICE_FAILED', de: viejo, motivo: String((e && e.message) || e).slice(0, 300) }); }
    }
    return { codigo: 0, carril: nuevo, numero: destino };
  } finally {
    soltarCandado(stateDir, viejo);
  }
}

/**
 * Termina una toma cortada a la mitad: un carril de la sesión `propio` dice `adoptedFrom: V`, y un carril de V sigue en
 * disco con la misma firma. Muda lo que falte (el pase, el estante), borra el viejo y el candado, y deja
 * ADHOC_TAKE_DONE. Mira todos los carriles de la sesión. `true` si terminó una, `false` si no había ninguna,
 * `{ motivo }` si la había y no se pudo terminar.
 */
function terminarTomaCortada(stateDir, propio, { avisar = null } = {}) {
  const IO = io();
  const propia = sesionDe(propio);
  let hizo = false;
  for (const mio of IO.carrilesQueLleva(stateDir, propia, { todos: true }).carriles) {
    if (!firmaDe(mio.carril)) continue;
    // cualquier sesión de la historia puede haber quedado a medias: cortada S1 → S2 y relanzada S2 como S3, la que
    // sobra es la de S1, que ya no es la del último paso
    for (const vieja of historia(mio.carril).reverse()) {
      if (vieja === propia) continue;
      for (const suyo of IO.carrilesQueLleva(stateDir, vieja, { todos: true }).carriles) {
        if (firmaDe(suyo.carril) !== firmaDe(mio.carril)) continue;
        const r = terminarUna(stateDir, mio.numero, suyo.numero, { avisar });
        if (r && r.motivo) return r;
        if (r) hizo = true;
      }
    }
  }
  return hizo;
}

function terminarUna(stateDir, propio, viejo, { avisar }) {
  const IO = io();
  // con su candado vivo, la toma sigue en curso (escribió el carril nuevo y todavía no borró el viejo): no está cortada
  if (candadoVivo(candadoDe(stateDir, viejo))) return false;
  const ahora = new Date().toISOString();
  const hechos = [];
  try {
    mudar(paseDe(stateDir, viejo), paseDe(stateDir, propio), hechos, ahora);
    mudar(estanteDe(stateDir, viejo), estanteDe(stateDir, propio), hechos, ahora);
    if (!IO.borrarCarril(stateDir, viejo)) throw new Error(`${IO.archivoDelCarril(stateDir, viejo)} ya no estaba`);
  } catch (e) {
    const motivo = String((e && e.message) || e).slice(0, 300);
    IO.appendLog(stateDir, 'adhoc.log', sesionDe(propio), { kind: 'ADHOC_TAKE_DONE', de: viejo, a: propio, ok: false, motivo });
    return { motivo: `no pude terminar de tomar el camino corto de ${viejo} (${motivo}): sigue a medias, y nadie más lo toma` };
  }
  soltarCandado(stateDir, viejo);
  try { require('./adhoc-foreign-save.js').borrarPermiso(stateDir, viejo); } catch (_) { /* sin permiso */ }
  IO.appendLog(stateDir, 'adhoc.log', sesionDe(propio), { kind: 'ADHOC_TAKE_DONE', de: viejo, a: propio, ok: true });
  if (typeof avisar === 'function') { try { avisar(sesionDe(viejo), sesionDe(propio)); } catch (_) { /* la oficina se entera en su próxima lectura */ } }
  return true;
}

/**
 * La toma por la cadena, para quien lee el carril de la sesión `sid` desde su propio evento (el portón, el freno de
 * guardar, `adhoc get`). Termina antes una toma cortada, si la hay. Después busca hacia atrás en la cadena de retomadas
 * las sesiones con carriles vigentes y, si `sid` es la vigente de su cadena (con S1 → S2 → S3, S2 no toma el de S1),
 * toma cada carril de una copia que la sesión no lleva. Si otra herramienta de la misma sesión está tomando, espera
 * hasta dos segundos.
 *
 * @returns {{ tomado?: object, tomados?: object[], motivo?: string } | null} null si no había nada que tomar.
 *   `tomado` es el primero que tomó; `motivo`, lo que no pudo tomar y por qué
 */
function tomarPorLaCadena(stateDir, sid, { avisar = null } = {}) {
  const IO = io();
  const propia = sesionDe(sid);
  if (!propia || propia === '_nosession') return null;
  const fin = terminarTomaCortada(stateDir, propia, { avisar });
  if (fin && fin.motivo) return { motivo: fin.motivo };
  const lleva = () => IO.carrilesQueLleva(stateDir, propia).carriles;
  const conCarril = lleva().length > 0;
  const R = retomadas();
  const filas = R.leer(stateDir);
  // con un carril propio, el registro que no se lee no cambia lo que la sesión lleva: sigue con el suyo
  if (filas.problema) return conCarril ? null : { motivo: filas.problema };
  if (!filas.length) return null;
  const tomados = [];
  const motivos = [];
  for (const s of R.anteriores(stateDir, propia, filas)) {
    const { carriles, ilegibles } = IO.carrilesQueLleva(stateDir, s);
    // uno de la sesión anterior que no se lee podría ser de esta cadena: no se da por «no hay», se dice
    for (const f of ilegibles) motivos.push(`no pude leer el camino corto ${f} de la sesión ${s}: no sé si es de tu trabajo`);
    // sólo los de una copia que la sesión no lleva: uno de la misma copia sigue de la anterior, como siempre
    const deOtraCopia = carriles.filter((c) => !lleva().some((m) => compartenCopia(IO, m.carril, c.carril)));
    if (!deOtraCopia.length) continue;
    const v = R.vigenteDe(stateDir, s, filas);
    if (v.vigente !== propia) {
      motivos.push(v.ambigua || v.ciclo || `el camino corto de ${s} es de la sesión ${v.vigente}, la última de su cadena de retomadas`);
      continue;
    }
    for (const c of deOtraCopia) {
      let r = tomarTrabajo({ stateDir, propio: propia, viejo: c.numero, via: 'cadena', avisar });
      for (let esperado = 0; r.enCurso && esperado < ESPERA_MS; esperado += PASO_MS) {
        dormir(PASO_MS);
        // la otra herramienta de la sesión terminó la toma: el carril ya es de la sesión, con su firma
        const ya = lleva().find((m) => firmaDe(m.carril) && firmaDe(m.carril) === firmaDe(c.carril) && historia(m.carril).includes(s));
        if (ya) { r = { codigo: 0, carril: ya.carril }; break; }
        r = tomarTrabajo({ stateDir, propio: propia, viejo: c.numero, via: 'cadena', avisar });
      }
      if (r.codigo === 0) tomados.push(r.carril);
      // uno de la misma copia que otro recién tomado sigue de la anterior, sin motivo que decir
      else if (!/no tomo otro de la misma copia/.test(r.motivo || '')) motivos.push(r.motivo);
    }
  }
  const motivo = motivos.length ? motivos.join('; ') : null;
  if (tomados.length) return { tomado: tomados[0], tomados, ...(motivo ? { motivo } : {}) };
  return motivo ? { motivo } : null;
}

/**
 * Anota por qué la toma no se hizo, para quien lee el carril desde un gancho y no puede mostrarlo (el portón y el freno
 * de guardar dicen «sin camino corto»): el motivo queda en `<archivo del primer carril de la sesión>.toma-negada` y una
 * vez en `adhoc.log` (ADHOC_TAKE_REFUSED), sólo cuando cambia, para no llenar el registro en cada edición. `adhoc get`
 * lo dice entero.
 */
function anotarNegativa(stateDir, sid, motivo) {
  const IO = io();
  const sesion = sesionDe(sid);
  const f = `${IO.archivoDelCarril(stateDir, sesion)}.toma-negada`;
  let antes = null;
  try { antes = JSON.parse(fs.readFileSync(f, 'utf8')).motivo; } catch (_) { /* sin anotar */ }
  if (antes === motivo) return;
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ motivo, ts: new Date().toISOString() }));
  } catch (_) { /* el registro igual lo dice */ }
  IO.appendLog(stateDir, 'adhoc.log', sesion, { kind: 'ADHOC_TAKE_REFUSED', motivo: String(motivo).slice(0, 600) });
}

/**
 * Los carriles de otras sesiones con la clave `clave`: `[{ sid, sesion, numero, carril, migrar }]`, donde `sid` es el
 * número del carril (el de la sesión, si es su primero). A uno viejo, sin clave, de una sesión que ya no está, se le
 * calcula con `trabajoDe(carril.cwd)` sin escribir en su archivo (`migrar`: la clave a anotar al tomarlo). Saltea los
 * vencidos, los que tienen una toma en curso y los que ya tomó otra sesión.
 *
 * Si algún carril en disco no se puede leer (un archivo roto, o la carpeta de los carriles sin permiso), no devuelve
 * ninguno: el ilegible podría ser de este trabajo. Lo anota (ADHOC_TAKE_REFUSED, con la ruta), lo dice con `avisar` (por
 * defecto en la consola: esta búsqueda la corre sólo `marker.js adhoc`, desde la pestaña de la sesión) y la lista vuelta
 * trae `problema`.
 */
function candidatosPorLaClave({ stateDir, propio, clave, trabajoDe, vida = null, avisar = (t) => process.stderr.write(`adhoc: ${t}\n`) }) {
  const IO = io();
  const propia = sesionDe(propio);
  const todos = IO.todosLosCarriles(stateDir);
  if (todos.problema || todos.ilegibles.length) {
    const rutas = todos.ilegibles.length ? todos.ilegibles : [todos.problema];
    const problema = `no busqué el camino corto de tu trabajo por su clave: no pude leer ${rutas.join(', ')} (podría ser de este trabajo). Arreglalo o sacalo, o cerrá el que sobra con adhoc clear-orphan <sesión>`;
    anotarNegativa(stateDir, propia, problema);
    if (typeof avisar === 'function') { try { avisar(problema); } catch (_) { /* el registro igual lo dice */ } }
    return Object.assign([], { problema });
  }
  const out = [];
  for (const x of todos.carriles) {
    const { sesion, numero, carril } = x;
    if (sesion === propia || !x.vigente) continue;
    if (fs.existsSync(candadoDe(stateDir, numero)) && candadoVivo(candadoDe(stateDir, numero))) continue;
    if (tomadoPor(stateDir, numero, carril, todos.carriles)) continue;
    if (carril.trabajo && carril.trabajo.clave) {
      if (carril.trabajo.clave === clave) out.push({ sid: numero, sesion, numero, carril, migrar: null });
      continue;
    }
    // el carril de una sesión viva no se toca, ni para calcularle la clave
    let v = {};
    try { v = vida ? vida(sesion) || {} : {}; } catch (_) { v = { unknown: true }; }
    if (v.alive || v.unknown || !carril.cwd) continue;
    const t = trabajoDe(carril.cwd);
    if (t && t.clave === clave) out.push({ sid: numero, sesion, numero, carril, migrar: { clave: t.clave, repo: t.repo, rama: t.rama } });
  }
  return out;
}

/**
 * La sesión que abrió el carril: la que anotó la primera toma (`abiertoPor`), o la más vieja de las que lo llevaron, o
 * la sesión de `sid` si nunca cambió de manos. Lo que se nombra por el carril (la constancia del salteo del pase) no
 * cambia al tomarlo, tampoco cuando vuelve a la sesión que lo abrió.
 */
function sesionQueAbrio(carril, sid) {
  if (carril && typeof carril.abiertoPor === 'string' && carril.abiertoPor) return limpio(carril.abiertoPor);
  return historia(carril)[0] || sesionDe(sid);
}

/** Texto de un carril para una negativa: la sesión que lo lleva y desde cuándo. */
function quienLoLleva({ sid, sesion, carril }) {
  const d = desdeCuando(carril);
  return `${sesion || sesionDe(sid)}${d ? ` (desde ${d})` : ''}`;
}

module.exports = {
  tomarTrabajo, terminarTomaCortada, tomarPorLaCadena, anotarNegativa, candidatosPorLaClave, quienLoLleva, tomadoPor, negativaDeVida, sesionQueAbrio,
  candadoDe, CANDADO_VENCE_MS, compartenCopia,
};
