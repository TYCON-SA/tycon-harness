'use strict';

/**
 * who-signs.js — el lugar único que contesta quién firma: el dueño, la coordinadora, el arnés solo (trámite) o nadie.
 *
 * `quienFirma` junta, en un orden fijo y con una regla con nombre por paso, la firma de trámite (automatic-signing.js),
 * la delegación del perfil con la suspensión y el dueño ausente (delegated-signing.js, suspension.js) y las reglas de la
 * ventana del dueño sobre lo que aprueba sólo un click o pide el cuadro de la CI. Devuelve `{ quien, regla, motivo }`:
 * `regla` es el nombre de la que decidió y `motivo`, una frase en castellano llano. Lo que no se pudo leer es del dueño:
 * nunca de la coordinadora ni de trámite.
 *
 * Las preguntas sobre el modo que cada freno necesita (si rige la suspensión aquí o en un repo, si cubre un riesgo; la
 * coordinadora confirmada, el tope de retomas, lo que es sólo del dueño, la firma de trámite, el desvío) se hacen acá,
 * con nombre: `modo`, `delegacion` y `tramite`. Cada una llama a su biblioteca en el momento, sin guardar la función, así
 * que un modo nuevo vale en todos los caminos a la vez y una prueba que reemplaza una función de la biblioteca sigue
 * valiendo. Las cuatro bibliotecas son las partes de este lugar: se cargan entre sí. Los archivos que le preguntan, y los
 * que leen una parte para otra cosa que decidir una firma, están en rule-places.json; rule-places.test.js frena uno nuevo
 * fuera de las dos listas.
 *
 * La tabla de modos por firma (scripts/tests/fixtures/who-signs/table.json) fija lo que contesta: una fila por firma del
 * catálogo y una columna por modo.
 */

const path = require('path');

const PIPELINE_LIB = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
const SUS = () => require('./suspension.js');
const DS = () => require('./delegated-signing.js');
const TRAMITE = () => require('./automatic-signing.js');
const DR = () => require('./delegation-routing.js');
const CAT = () => require('./signatures.js');

// las que no salen como trámite cuando se piden para otra sesión: su constancia se escribiría a nombre de quien pide.
// Cerrar en deuda, el rojo esperado y apagar el modo autónomo de OTRA sesión: el trámite no mira quién lo pide, y
// cualquier sesión le apagaría el lazo a otra. Liberar a una sesión frenada (write-after-release): el trámite no mira lo
// que escribió el comando que no se pudo mirar. Las pide la coordinadora por delegación, o las firma el dueño
const SIN_TRAMITE_PARA_OTRA = new Set(['escape:cerrar-como-deuda', 'escape:rojo-esperado-de-la-matriz', 'escape:set-autonomous', 'write-after-release']);

const QUIENES = Object.freeze(['dueno', 'coordinadora', 'tramite', 'nadie']);

// las reglas de `quienFirma`, en el orden en que se miran
const REGLAS = Object.freeze(['fuera-del-catalogo', 'nadie-por-contexto', 'no-para-otra-sesion', 'tramite', 'windows', 'solo-click',
  'cuadro-de-la-ci', 'delegacion', 'sobre-cupo', 'carril']);

const respuesta = (quien, regla, motivo) => ({ quien, regla, motivo });

/**
 * ¿La CI pide el cuadro del dueño en la constancia de `firma`? Sin poder leerlo, sí: ante la duda la firma es del dueño
 * (una lista de repuesto se queda vieja y deja afuera las que la CI pide hoy).
 */
function pideCuadro(firma) {
  try { return require('./signed-record-approval.js').pideCuadro(firma); } catch (_) { return true; }
}

/**
 * La carpeta donde se mira el modo suspendido de un pedido: la que se pasa; si no, la de la sesión que trabaja (la propia
 * con `cwd`, o la de la sesión destino, leída de la lista de sesiones de la casa). Sin poder leerla, null (no rige).
 */
function repoDeLaSesion({ repo, sesion, destino, cwd = null, casa } = {}) {
  if (repo !== undefined) return repo || null;
  try {
    return destino === sesion ? cwd : ((require('./signature-list.js').sesiones(casa).mapa.get(destino) || {}).cwd || null);
  } catch (_) { return null; }
}

/**
 * La suspensión vigente para quien pregunta: la del perfil (el inyectado, o el del equipo) junta con la llave del dueño de
 * la casa. Sin poder leerla, no rige.
 */
function suspensionDe({ perfil, casa, env, arnes, ahora } = {}) {
  const S = SUS();
  let s;
  try { s = perfil ? S.vigente(perfil() || {}, ahora) : S.soloDelPerfil({ env, home: casa, arnes, ahora }); } catch (_) { s = { activa: false }; }
  if (!perfil || casa) { try { s = S.juntar(s, S.deLaLlave({ home: casa, ...(ahora ? { ahora } : {}) })); } catch (_) { /* sin llave legible */ } }
  return s;
}

/** ¿Se lee la huella de esta máquina? Sin ella no hay firma de trámite: la constancia la nombra. */
function huellaLegible(huella) {
  try {
    const fp = (huella || (() => require('./machine-id.js').huella()))();
    return Boolean(fp && !fp.error && fp.huella);
  } catch (_) { return false; }
}

/**
 * Por qué no vale la suspensión que escribe el perfil, o null si no escribe ninguna o vale. Sin poder leer el perfil
 * también null, a propósito: sólo se pierde el aviso, porque `decide` ya contesta dueño con «no pude leer el perfil».
 */
function suspensionQueNoVale({ perfil, casa, env, arnes, ahora } = {}) {
  if (!perfil) {
    // del disco: el lector del perfil rechaza la fecha mal escrita, la deja vacía y anota por qué en sus errores
    let r;
    try { r = require('./tycon-config.js').cargar({ ...(env ? { env } : {}), home: casa, ...(arnes ? { arnes } : {}) }); } catch (_) { return null; }
    const e = (r.errores || []).find((x) => String(x.clave) === 'approvals.suspended_until');
    if (e) return String(e.motivo || 'está mal escrita');
  }
  let a;
  try { a = (perfil ? perfil() : DS().profileLists({ env, home: casa, arnes }).approvals) || {}; } catch (_) { return null; }
  if (a.suspended_until === undefined || a.suspended_until === null) return null;
  try { return SUS().motivo(a.suspended_until, ahora || new Date()); } catch (_) { return null; }
}

/**
 * ¿Quién firma `firma`, pedida por la sesión `sesion` para la sesión `destino`?
 *
 * - `repo`: la carpeta donde se mira la suspensión (sin ella, `repoDeLaSesion` con `cwd`).
 * - `casa`: la casa de la cuenta; `estado`, la carpeta del estado (sin ella, la de la casa).
 * - `ausente`: la marca de dueño ausente inyectada (booleano o función); sin ella, la de la casa.
 * - `plataforma`: `win32` no delega.
 * - `contexto`: lo que sólo sabe quien tiene el pedido entero: `refirmaReconocida` (la refirma tras traer main sin cambio
 *   propio), `rojoPropio` (el arreglo del rojo de CI del propio pedido), `sinTramite` (el motivo por el que el pedido no
 *   sale como trámite: la forma con escapes, una aprobación explícita anotada, el cupo del camino corto, el chequeo del
 *   guion) y `carril` (`{ palabras, cwd, topes }` de un `adhoc set`: el camino corto delegado se mira con su pedido entero,
 *   la regla de owner-window.js `adhocDeUnaPersona`). Sin `carril`, la respuesta del camino corto es por la firma.
 *   `solo: 'delegacion'` es la pregunta de la ventana (owner-window.js `delegacionDelFreno`), que ya miró o no le tocan las
 *   tres primeras reglas: nadie por contexto, no para otra sesión y trámite. Con `enGrupo` (varias firmas en un comando)
 *   tampoco se miran sólo click y el cuadro de la CI: la ventana las mira para el comando entero. `solo: 'tramite'` es la
 *   pregunta del trámite de la ventana (`tramiteDeLaVentana`), con `ids` (las firmas del comando) y `perfilDijo` (lo que
 *   ya contestó el perfil, para no leerlo dos veces).
 * - `delegacion`: la pregunta a la delegación del perfil, inyectable (`delegaSinVentana`); `tramite`, la del perfil sobre
 *   las firmas de trámite (`todasDeTramite`), sólo para `solo: 'tramite'`.
 * - `perfil`, `huella`, `env`, `arnes`, `ahora`: inyectables para las pruebas, como en `delegaSinVentana`.
 *
 * Además de `quien`, `regla` y `motivo`, la respuesta trae `crudo` (el motivo sin el aviso de la suspensión que no vale);
 * `delegacion`, lo que contestó la delegación del perfil, si se le preguntó; y `fallo`, el error que no dejó consultarla o
 * medir el camino corto: con él la firma es del dueño, y la ventana niega en vez de preguntar.
 */
function quienFirma(pedido = {}) {
  const r = decide(pedido);
  if (r.regla === 'fuera-del-catalogo') return r;
  // la pregunta del trámite no mira la suspensión: su motivo va tal cual a la ventana
  if (pedido.contexto && pedido.contexto.solo === 'tramite') return { ...r, crudo: r.motivo };
  // una suspensión escrita que no vale cuenta como sin suspensión (suspension.js `vigente`): la respuesta es la del modo
  // normal, y el motivo lo dice para que quien la escribió la corrija
  const noVale = suspensionQueNoVale(pedido);
  return { ...r, crudo: r.motivo, motivo: noVale ? `la suspensión no vale (${noVale}): ${r.motivo}` : r.motivo };
}

/**
 * La pregunta del trámite de la ventana (`contexto.solo: 'tramite'`): las firmas de `ids` (sin ellas, `firma`), ¿las da el
 * arnés solo? Primero el perfil (`tramite`, inyectable; o lo que ya dijo, `perfilDijo`); después, para otra sesión, no las
 * que se escribirían a nombre de quien pide, y nunca la que la CI pide con el cuadro del dueño. La respuesta trae
 * `tramite`, lo que contestó el perfil: la ventana decide con él si mira el árbol antes o después.
 */
function tramiteDeLaVentana({ firma, sesion, destino, casa, tramite, ctx, s }) {
  let t = ctx.perfilDijo;
  if (!t) {
    const ids = Array.isArray(ctx.ids) && ctx.ids.length ? ctx.ids : [firma];
    try { t = (tramite || TRAMITE().todasDeTramite)(ids, { home: casa }); } catch (e) { t = { ok: false, motivo: `no pude leer qué firmas son de trámite (${e.message})` }; }
  }
  const perfilDijo = { ok: Boolean(t && t.ok), motivo: (t && t.motivo) || null };
  const con = (quien, motivo) => ({ ...respuesta(quien, 'tramite', motivo), tramite: perfilDijo });
  if (!perfilDijo.ok) return con('dueno', perfilDijo.motivo);
  if (s.kind !== 'freno' && destino && destino !== sesion && SIN_TRAMITE_PARA_OTRA.has(firma)) return con('dueno', null);
  if (pideCuadro(firma)) return con('dueno', 'la CI pide el cuadro del dueño en esta constancia, y la firma de trámite no lo trae');
  return con('tramite', 'firma de trámite: la da el arnés, sin persona');
}

function decide({ firma, sesion, destino, repo, cwd = null, casa, estado, ahora, ausente, plataforma = process.platform, contexto = {}, delegacion: preguntar, tramite, perfil, huella, env, arnes } = {}) {
  const cat = CAT();
  const s = typeof firma === 'string' ? cat.SIGNATURES.find((x) => x.id === firma) : null;
  if (!s) return respuesta('dueno', 'fuera-del-catalogo', 'no es una firma del catálogo');
  const ctx = contexto || {};
  if (ctx.solo === 'tramite') return tramiteDeLaVentana({ firma, sesion, destino, casa, tramite, ctx, s });
  const soloDelegacion = ctx.solo === 'delegacion';
  if (!soloDelegacion) {
    // un escape se firma siempre para la sesión que lo corre (owner-window.js `destinoDe`): no tiene otra sesión destino
    if (s.kind === 'freno') destino = sesion;
    if (firma === 'refresh-after-main' && ctx.refirmaReconocida === true) return respuesta('nadie', 'nadie-por-contexto', 'la refirma tras traer main sin cambio propio la reconoce el guion: no pide firma');
    if (firma === cat.CI_ROJO && ctx.rojoPropio === true) return respuesta('nadie', 'nadie-por-contexto', 'el arreglo del rojo de CI del propio pedido no pide firma');
    const otra = Boolean(sesion && destino && destino !== sesion);
    if (otra && s.kind === 'guion' && s.otherSession !== 'yes') return respuesta('dueno', 'no-para-otra-sesion', `«${s.approves}» no se corre desde la pestaña de otra sesión: la da el dueño en la sesión que la pide`);
    // la firma de trámite la da el arnés solo; para otra sesión, no las que se escribirían a nombre de quien pide, y nunca
    // la que la CI pide con el cuadro del dueño
    let t;
    try { t = TRAMITE().esDeTramite({ firma, perfil, env, home: casa, arnes }); } catch (e) { t = { ok: false, motivo: `no pude leer qué firmas son de trámite (${e.message})` }; }
    if (t.ok && !ctx.sinTramite && !(otra && SIN_TRAMITE_PARA_OTRA.has(firma)) && !pideCuadro(firma) && (s.kind !== 'guion' || huellaLegible(huella))) {
      return respuesta('tramite', 'tramite', 'firma de trámite: la da el arnés, sin persona');
    }
  }
  if (plataforma === 'win32') return respuesta('dueno', 'windows', 'en Windows no se delega: firman el click o el aprobado');
  const donde = repoDeLaSesion({ repo, sesion, destino, cwd, casa });
  if (!(soloDelegacion && ctx.enGrupo === true)) {
    let suspendido = false;
    try { suspendido = SUS().rigeEn(suspensionDe({ perfil, casa, env, arnes, ahora }), donde); } catch (_) { suspendido = false; }
    // lo que aprueba sólo un click no se delega, salvo sus excepciones o con la suspensión; lo que es sólo del dueño aunque
    // se pida para otra sesión, tampoco
    const deClick = Boolean(s.soloClick || s.clickDelDueno) && !cat.DELEGABLE_EXCEPTIONS.includes(firma);
    if (!suspendido && (deClick || cat.PARA_OTRA_SESION_SIN_DELEGAR.includes(firma))) {
      return respuesta('dueno', 'solo-click', `«${s.approves}» la aprueba el dueño con su click: no se delega`);
    }
    if (pideCuadro(firma)) return respuesta('dueno', 'cuadro-de-la-ci', 'la CI pide el cuadro del dueño en esta constancia: no se delega');
  }
  let r;
  try {
    let est = estado;
    if (!est && casa) est = require(path.join(PIPELINE_LIB, 'state-dir.js')).stateDir(casa);
    r = (preguntar || ((o) => DS().delegaSinVentana(o)))({ firma, sesion, destino, home: casa, estado: est, ...(env ? { env } : {}), ...(arnes ? { arnes } : {}), ...(perfil ? { perfil } : {}),
      ...(huella ? { huella } : {}), ...(donde ? { repo: donde } : {}), ...(ausente !== undefined ? { ausente } : {}) });
  } catch (e) { return { ...respuesta('dueno', 'delegacion', `no se pudo consultar la delegación del perfil (${e.message})`), fallo: e }; }
  // lo que contestó la delegación va entero en la respuesta, también cuando niega: la ventana dice su motivo o lo calla
  const conDato = (quien, regla, motivo) => ({ ...respuesta(quien, regla, motivo), delegacion: r });
  if (!r || !r.ok) return conDato('dueno', 'delegacion', (r && r.motivo) || 'la delegación no contestó');
  // pasar el tope del camino corto lo aprueba sólo la persona, nunca la delegación
  if (firma === cat.SOBRE_CUPO) return conDato('dueno', 'sobre-cupo', 'pasar el tope del camino corto lo aprueba sólo el click de la persona, nunca la delegación');
  // el camino corto delegado, con su pedido entero: el tope, la lista, el riesgo con la rama, la regla de fábrica y el
  // motivo, con la suspensión medida en los repos de la lista (owner-window.js `adhocDeUnaPersona`)
  if (firma === 'adhoc-lane' && ctx.carril && Array.isArray(ctx.carril.palabras)) {
    let n;
    try {
      n = require('./owner-window.js').adhocDeUnaPersona({ palabras: ctx.carril.palabras, cwd: ctx.carril.cwd || null, casa, sesion, topes: ctx.carril.topes || null,
        porDelegacion: true, soloRiesgoBajo: !!r.soloRiesgoBajo });
    } catch (e) {
      return { ...conDato('dueno', 'carril', `no pude medir el camino corto que se pide (${e.message}), y sin saber si es de riesgo alto lo abre una persona`), fallo: e };
    }
    if (n) return conDato('dueno', 'carril', n);
  }
  return conDato('coordinadora', 'delegacion', r.suspendida ? `la firma la coordinadora por delegación: modo suspendido hasta el ${r.suspendida}` : 'la firma la coordinadora por delegación');
}

// ── Las preguntas del modo, con nombre ────────────────────────────────────────────────────────────────────────────
// Cada una llama a su biblioteca en el momento (no guarda la función): el modo vale igual en todos los caminos.

const modo = Object.freeze({
  /** La suspensión que rige en la máquina: la del perfil y la llave del dueño, juntas (suspension.js `delPerfil`). */
  suspension: (o) => SUS().delPerfil(o),
  /** ¿La suspensión `susp` rige en la carpeta `repo`? */
  rigeEn: (susp, repo) => SUS().rigeEn(susp, repo),
  /** ¿La suspensión rige en la carpeta `cwd`? `{ hasta }` o null. */
  rigeAqui: (o) => SUS().rigeAqui(o),
  /** ¿La suspensión cubre el riesgo de regla `regla` sobre `archivos`? */
  cubreElRiesgo: (regla, archivos) => SUS().cubreElRiesgo(regla, archivos),
  /** Anota un freno que la suspensión dejó pasar. */
  anotarSalteado: (o) => SUS().anotarSalteado(o),
});

const delegacion = Object.freeze({
  /** La delegación del perfil, sin las reglas de la ventana (delegated-signing.js `delegaSinVentana`). */
  delegaSinVentana: (o) => DS().delegaSinVentana(o),
  /** ¿El perfil deja `firma` sólo al dueño (`approvals.owner_only`)? */
  soloDelDueno: (firma, o) => DS().soloDelDueno(firma, o),
  /** ¿La coordinadora firmaría `firma` sólo de fábrica? */
  delegadaDeFabrica: (firma, o) => DS().delegadaDeFabrica(firma, o),
  /** ¿La negativa de la delegación se calla porque acá no hay coordinadora? */
  callarSinCoordinadora: (r) => DS().callarSinCoordinadora(r),
  /** Por qué la coordinadora ya no puede retomar la ejecución, o null. */
  topeDeRetomas: (o) => DS().topeDeRetomas(o),
  /** ¿La organización deja que la coordinadora firme por el dueño? */
  firmaPorElDueno: (o) => DS().firmaPorElDueno(o),
  /** Las rutas de la cuenta (el estado, el registro). */
  accountPaths: (casa) => DS().accountPaths(casa),
  /** El renglón que confirma una designación. */
  confirmationRecord: (d, ts, extra) => DS().confirmationRecord(d, ts, extra),
  /** El plazo para que la coordinadora tome lo desviado (delegation-routing.js `plazoMs`). */
  plazoMs: (o) => DR().plazoMs(o),
  /** El desvío a la coordinadora entero (delegation-routing.js): `delegable`, `vigente`, `comprobarRenglon`, `renglonDesviado`, `deUnaPersona`. */
  desvio: () => DR(),
});

const tramite = Object.freeze({
  /** ¿Todas las firmas de `ids` son de trámite? */
  todas: (ids, o) => TRAMITE().todasDeTramite(ids, o),
  /** El firmante que dice la constancia de una firma de trámite. */
  get FIRMANTE() { return TRAMITE().FIRMANTE; },
  /** El aviso de una línea de la firma de trámite. */
  aviso: (o) => TRAMITE().aviso(o),
});

module.exports = { quienFirma, pideCuadro, repoDeLaSesion,SIN_TRAMITE_PARA_OTRA, QUIENES, REGLAS, modo, delegacion, tramite };
