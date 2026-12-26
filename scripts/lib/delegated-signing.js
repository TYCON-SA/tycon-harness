'use strict';

/**
 * delegated-signing.js — la delegación de firmas del dueño a la sesión designada.
 *
 * Lo que decide es `delegaSinVentana`: una firma de `approvals.delegated_signing`, fuera de `owner_only`, en una
 * máquina de `delegated_machines`, pedida por la sesión designada para otra sesión, corre sin ventana. La designación
 * vale sólo si el dueño la confirmó (`confirm-designation`: con un click en la pestaña de la sesión designada, o en su
 * terminal). Ninguna firma sale de una cita en la conversación.
 *
 * En el modo suspendido (`approvals.suspended_until` o la llave del dueño, suspension.js), en un repo de su lista (`repo`, la carpeta de la
 * sesión que pide), la firma puede ser cualquiera, salvo las que siguen del dueño (`SIGUEN_DEL_DUENO`): las otras llaves
 * quedan.
 *
 * Todo se lee de la casa de la cuenta (`real-home.js`), nunca de `HOME`, `USERPROFILE` ni de una variable `TYCON_*`:
 * el agente puede poner esas variables. Cada dependencia entra por parámetro.
 *
 * CLI:
 *   node delegated-signing.js confirm-designation [--terminal]   (la sesión designada, con la firma de la persona; o el dueño en su terminal)
 */

const fs = require('fs');
const path = require('path');

const PIPELINE_LIB = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
// Un registro leído del estado con sus rutas en la forma nativa (la regla de rutas del pipeline). Sin la skill, como se
// guardó, como en main. Sólo la pieza que falta lleva a eso: otra falla sigue saliendo.
function nativeRecord(record) {
  try { return require(path.join(PIPELINE_LIB, 'path-resolver.js')).nativeRecord(record); } catch (e) {
    if (!e || e.code !== 'MODULE_NOT_FOUND' || !String(e.message).split('\n')[0].includes('path-resolver.js')) throw e;
    return record;
  }
}
// lo que no tiene vía delegada aunque el perfil lo liste, con el motivo que se dice: nombrar y retirar a la coordinadora,
// y mergear salteando la CI (es lo mismo que aflojar todos los controles juntos). El motivo dice «sólo del dueño»: la
// ventana lo calla, porque no delegar es lo normal (owner-window.js)
const NUNCA_DELEGABLES = new Map([
  ['designation-set', 'nombrar o retirar a la coordinadora lo firma el dueño con su click en la pestaña de esa sesión: no se delega'],
  ['designation-withdraw', 'nombrar o retirar a la coordinadora lo firma el dueño con su click en la pestaña de esa sesión: no se delega'],
  ['escape:merge-bypass', 'mergear salteando la cola y la CI de main es sólo del dueño: no se delega'],
  ['escape:external-pr', 'encolar o mergear un pedido de alguien de afuera del equipo es sólo del dueño: no se delega'],
  ['escape:TYCON_PRIVATE_PR_PUBLISH', 'publicar un pedido del repo que entra sólo con el sí del dueño es ese sí: lo firma el dueño con su click, no se delega'],
  ['escape:origin-change', 'cambiar a dónde apunta origin es sólo del dueño: no se delega'],
  ['escape:global-git-config', 'cambiar la configuración global de git (el correo, el nombre o las llaves de la persona) es sólo del dueño: no se delega'],
  ['owner-key', 'la llave del dueño la pone sólo el dueño, con su click en el cuadro de la decisión: no se delega'],
  ['adhoc-lane:datos', 'dejar pasar un cambio de datos o de permisos sin historia es sólo del dueño: no se delega'],
  ['review-skip', 'contestar «skip» a la pregunta del pase del código es sólo del dueño, en su pestaña o la de la coordinadora: no se delega'],
  ['escape:dod_runtime_exempt', 'eximir una historia de la prueba en vivo es sólo del dueño, en su pestaña o la de la coordinadora: no se delega'],
  ['escape:advisors_exempt', 'eximir una historia de los revisores es sólo del dueño, en su pestaña o la de la coordinadora: no se delega'],
  ['runtime-waiver', 'aceptar un criterio imposible de probar en vivo es sólo del dueño, con su click: no se delega ni sale como trámite'],
]);

const safeSid = (s) => String(s).replace(/[/\\]/g, '_');

/** La casa de la cuenta: la inyectada, o la del sistema (nunca `HOME`). */
function accountHome({ home, userInfo } = {}) {
  if (home) return home;
  return require('./real-home.js').casaDeLaCuenta(userInfo ? { userInfo } : {});
}

/** Las rutas de la cuenta, sin mirar el ambiente: el estado en `~/.tycon/state` si existe, si no donde siempre. */
function accountPaths(home) {
  const own = path.join(home, '.tycon', 'state');
  let isOwn = false;
  // sólo «no existe» cae donde siempre; una carpeta que no se deja leer no se reemplaza por otra
  try { isOwn = fs.statSync(own).isDirectory(); } catch (e) {
    if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw new Error(`no pude leer la carpeta de estado de la cuenta (${e.code || e.message})`);
  }
  // la de siempre la da tycon-home.js; su `stateDir` no sirve acá porque mira TYCON_HOME
  const state = isOwn ? own : require('../setup/harness/tycon-home.js').legacyStateDir(home);
  return { home, state, gates: path.join(state, 'gates.log'), tokens: path.join(state, 'signing-tokens') };
}

function readGates(p) {
  let raw;
  try { raw = fs.readFileSync(p.gates, 'utf8'); } catch (e) { return e.code === 'ENOENT' ? { lines: [] } : { error: `no pude leer el registro del arnés (${e.code || e.message})` }; }
  const lines = [];
  // la regla se carga antes de los renglones: si está rota, la falla sale entera en vez de tirar cada renglón
  nativeRecord(null);
  for (const l of raw.split('\n')) {
    if (!l.trim()) continue;
    let rec;
    try { rec = JSON.parse(l); } catch (_) { continue; /* un renglón roto no tapa a los demás */ }
    lines.push(nativeRecord(rec));
  }
  return { lines };
}
// La confirmación va al registro común, con su copia en gates.log (signature-log.js `appendSuceso`). true, o false con
// el motivo dicho: una confirmación que no quedó no se da por hecha.
function anotarConfirmacion(p, obj) {
  try { require('./signature-log.js').appendSuceso(p.state, 'designation', obj); return true; } catch (e) {
    console.error(`🔒 confirm-designation: no pude dejar la confirmación en el registro del arnés (${e.code || e.message}): no se confirmó nada. Corré el comando de nuevo.`);
    return false;
  }
}

// La confirmación y su comparación viven con la regla de quién es la coordinadora (critical-waivers.js): una sola fuente,
// que también lee un clon de sólo skills. Acá se reexportan para quien ya las pedía de este archivo.
const waivers = () => require(path.join(PIPELINE_LIB, 'critical-waivers.js'));
const confirmationRecord = (designacion, ts, extra) => waivers().confirmationRecord(designacion, ts, extra);
const confirmaLaDesignacion = (linea, designacion) => waivers().confirmaLaDesignacion(linea, designacion);

/**
 * ¿La organización deja que la coordinadora firme por el dueño? Sólo con `approvals.relay_session` en el perfil del
 * equipo del árbol de este arnés: sin perfil, o sin poder leerlo, la coordinadora ordena y no firma. `{ ok, motivo? }`.
 * `env` y `arnes`, para las pruebas.
 */
function firmaPorElDueno({ env, home, arnes } = {}) {
  // la misma lectura que el rol de ordenar (critical-waivers.js): los dos caminos no pueden contradecirse
  const r = require(path.join(PIPELINE_LIB, 'critical-waivers.js')).sesionQueReenvia({ ...(env ? { env } : {}), home, ...(arnes ? { arnes } : {}) });
  return r.valor ? { ok: true } : { ok: false, motivo: claveFaltante(r.aviso) };
}
const claveFaltante = (aviso) => `${aviso ? `${aviso.replace(/: nadie reenvía$/, '')}: ` : ''}sin approvals.relay_session en el perfil del equipo la coordinadora no firma: las firmas van a la ventana del dueño`;

/**
 * La designación vigente, confirmada por el dueño: `{ ok, designacion }` o `{ ok:false, reason }`. `clave`: el
 * `approvals.relay_session` del perfil que ya leyó quien pregunta (una sola fuente por llamada); sin pasarla, se lee.
 */
function confirmedDesignation(p, { clave } = {}) {
  if (clave === undefined) {
    const f = firmaPorElDueno();
    if (!f.ok) return { ok: false, reason: f.motivo };
  } else if (!(typeof clave === 'string' && clave.trim())) return { ok: false, reason: claveFaltante(null) };
  return confirmadaEnElRegistro(p);
}

// La designación vigente con su renglón de confirmación en el registro, sin mirar el perfil.
function confirmadaEnElRegistro(p) {
  const cw = require(path.join(PIPELINE_LIB, 'critical-waivers.js'));
  const d = cw.designacionVigente({ dir: p.state });
  if (!d) return { ok: false, reason: 'ninguna sesión de esta máquina está designada para reenviar los ok del dueño' };
  if (d.error) return { ok: false, reason: d.error };
  // la confirmación vive con la designación, en el registro común
  let lineas;
  try { lineas = require('./signature-log.js').sucesos(p.state, 'designation').map((s) => nativeRecord(s.renglon)); } catch (e) {
    return { ok: false, reason: `no pude leer el registro del arnés (${e.code || e.message})` };
  }
  const ok = lineas.some((l) => confirmaLaDesignacion(l, d));
  if (!ok) return { ok: false, reason: 'la designación de la sesión no está confirmada por el dueño: la sesión designada corre `node scripts/lib/delegated-signing.js confirm-designation` y el dueño la aprueba con un click en el cuadro de opciones, o la confirma en su terminal' };
  return { ok: true, designacion: d };
}

/** Las listas de firmas del perfil, leídas con el lector de configuración. */
function profileLists({ env = process.env, home, arnes } = {}) {
  const r = require('./tycon-config.js').cargar({ env, home, ...(arnes ? { arnes } : {}) });
  // un archivo roto o una lista de firmas retirada por el validador no se lee como «sin owner_only»: sin la lista que
  // veta, la delegación no se decide
  // la suspensión mal escrita sólo deja de suspender (suspension.js): no apaga las demás firmas
  const roto = (r.errores || []).find((e) => e.clave == null || (/^approvals(\.|$)/.test(String(e.clave)) && String(e.clave) !== 'approvals.suspended_until'));
  if (roto) throw new Error(`${roto.clave || roto.archivo}: ${roto.motivo}`);
  return { approvals: (r.valores && r.valores.approvals) || {} };
}

/**
 * ¿El perfil deja la firma `firma` sólo al dueño (`approvals.owner_only`, con sus grupos)? Si el perfil no se lee, sí: sin
 * la lista que veta, lo que el perfil podría reservar no se da por libre.
 */
function soloDelDueno(firma, { env, home, arnes, perfil } = {}) {
  let a;
  try { a = perfil ? perfil() : profileLists({ env, home, arnes }).approvals; } catch (_) { return true; }
  const v = (a || {}).owner_only;
  const cat = require('./signatures.js');
  return (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).flatMap((x) => cat.expand(x, { restringe: true })).includes(firma);
}

/**
 * ¿La coordinadora firmaría `firma` sólo de fábrica (DELEGADAS_POR_DEFECTO), porque el perfil no la nombra en
 * `approvals.delegated_signing`? El camino corto de fábrica se abre sólo con riesgo bajo (T-1026). Si el perfil no se lee,
 * sí: en duda, la condición más estricta.
 */
function delegadaDeFabrica(firma, { env, home, arnes, perfil } = {}) {
  let a;
  try { a = perfil ? perfil() : profileLists({ env, home, arnes }).approvals; } catch (_) { return true; }
  const v = (a || {}).delegated_signing;
  const cat = require('./signatures.js');
  return !(Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).flatMap((x) => cat.expand(x)).includes(firma);
}

/**
 * ¿El dueño dejó dicho que se va? Sólo la marca de ausente (owner-away.js), vigente y legible: el silencio de unos minutos
 * no alcanza, porque puede haber un mensaje suyo que la conversación todavía no confirmó. Lo que no se pudo leer cuenta
 * como presente: ante la duda, la firma sigue del dueño. `ausente`: la respuesta inyectada en las pruebas.
 */
function duenoAusente({ estado, ausente } = {}) {
  if (typeof ausente === 'function') { try { return ausente() === true; } catch (_) { return false; } }
  if (typeof ausente === 'boolean') return ausente;
  try {
    const OA = require('./owner-away.js');
    const minutos = OA.minutosDeLaPolitica();
    const s = OA.status({ estado, ...(Number.isFinite(minutos) ? { minutes: minutos } : {}) });
    return s.away === true && Boolean(s.mark) && !s.problem;
  } catch (_) { return false; }
}

/** ¿La ejecución abierta de la sesión `destino` es del arnés (save-brake.js `ejecucionDelArnes`)? Sin ejecución, no. */
function destinoDelArnes({ estado, destino, arnes }) {
  try {
    const guardada = nativeRecord(JSON.parse(fs.readFileSync(path.join(estado, 'active', `${safeSid(destino)}.json`), 'utf8')));
    return require('./who-signs.js').delegacion.ejecucionDelArnes(guardada, { arnes });
  } catch (_) { return false; }
}

/**
 * ¿La firma `firma` corre sin ventana (AC 22-25)? `{ ok, motivo?, maquina? }`. Todas las llaves: el id en
 * `approvals.delegated_signing` (los grupos, expandidos) o en DELEGADAS_POR_DEFECTO del catálogo, y no en
 * `approvals.owner_only`; esta máquina en
 * `approvals.delegated_machines`; `sesion` es la designada y el dueño confirmó la designación; el destino no es `sesion`
 * ni la story de una ejecución abierta de `sesion`. `estado`: la carpeta del estado de la casa. Inyectables:
 * `perfil()` → las listas (`{ delegated_signing, owner_only, delegated_machines }`), `huella()` → `{ huella }` o `{ error }`.
 */
function delegaSinVentana({ firma, sesion, destino, home, estado, env, arnes, perfil, huella, repo, ausente } = {}) {
  const no = (motivo) => ({ ok: false, motivo });
  if (!sesion || !destino) return no('sin la sesión del pedido y la destino no se delega');
  // el modo suspendido (suspension.js, `approvals.suspended_until`): hasta la fecha y en sus repos, la coordinadora firma
  // cualquier firma, salvo las que siguen del dueño; las demás llaves (la máquina, la designación confirmada, otra sesión) quedan
  const SUS = require('./suspension.js');
  let susp = { activa: false };
  try { susp = SUS.vigente(perfil ? perfil() : profileLists({ env, home, arnes }).approvals); } catch (_) { /* sin perfil, no rige */ }
  // la llave del dueño de esta máquina (T-1275) suspende igual; con el perfil inyectado sin casa (las pruebas), no se lee
  if (!perfil || home) { try { susp = SUS.juntar(susp, SUS.deLaLlave({ home })); } catch (_) { /* sin llave legible, no rige */ } }
  // rige sólo en los repos que nombra; `repo` es la carpeta de la sesión que pide la firma, y sin ella no rige
  if (susp.activa && !SUS.rigeEn(susp, repo)) susp = { activa: false };
  const suspendida = susp.activa ? { suspendida: SUS.hastaEn(susp, repo) } : {};
  if (susp.activa && SUS.SIGUEN_DEL_DUENO.includes(firma)) return no(`«${firma}» sigue siendo sólo del dueño también en el modo suspendido: no se delega`);
  const cat = require('./signatures.js');
  // la vuelta extra de revisores es del dueño; con la marca de dueño ausente (T-1296), o en una ejecución del arnés, la firma
  // la coordinadora designada, como si el perfil la delegara. El perfil la sigue reservando con owner_only o approvals.levels
  const extraDeLaCoordinadora = !susp.activa && firma === 'extra-round'
    && (duenoAusente({ estado, ausente }) || destinoDelArnes({ estado, destino, arnes }));
  if (!susp.activa) {
    // su constancia nombra al dueño en la huella: aunque el perfil la liste, no tiene vía delegada
    if (firma === 'adversarial-skip') return no('saltear el pase adversarial es sólo del dueño: no se delega');
    if (NUNCA_DELEGABLES.has(firma)) return no(NUNCA_DELEGABLES.get(firma));
    // del nivel 2 se delegan sólo las excepciones de trámite; lo demás, y todo el nivel 3, es sólo del dueño aunque un
    // perfil lo liste (el lector del perfil ya lo saca: esto cubre a quien lee la lista sin ese lector)
    if (!cat.delegable(firma) && !extraDeLaCoordinadora) return no(`«${firma}» es sólo del dueño: no se delega`);
  }
  // el nombre de una sesión sin mirar mayúsculas: en un disco que no las distingue, `SES` y `ses` son el mismo marcador
  if (String(destino).toLowerCase() === String(sesion).toLowerCase()) return no('la sesión que implementa no se firma sola sin ventana');
  let a;
  try {
    a = perfil ? perfil() : profileLists({ env, home, arnes }).approvals;
  } catch (e) { return no(`no pude leer el perfil del equipo (${e.message})`); }
  a = a || {};
  // owner_only sólo restringe: ahí escape-phrases cubre también los escapes que el grupo no delega
  const ids = (v, o) => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).flatMap((x) => cat.expand(x, o));
  const malFormada = ['owner_only', 'delegated_signing', 'delegated_machines'].find((k) => a[k] != null && !Array.isArray(a[k]) && !(k !== 'delegated_machines' && typeof a[k] === 'string'));
  if (malFormada) return no(`no pude leer approvals.${malFormada} del perfil: no es una lista`);
  if (!susp.activa) {
    if (ids(a.owner_only, { restringe: true }).includes(firma)) return no(`«${firma}» es sólo del dueño (approvals.owner_only)`);
    // las de DELEGADAS_POR_DEFECTO las firma la coordinadora aunque el perfil no las nombre; owner_only ya las vetó arriba
    if (!ids(a.delegated_signing).includes(firma) && !cat.DELEGADAS_POR_DEFECTO.includes(firma) && !extraDeLaCoordinadora) return no(`el perfil del equipo no delega «${firma}» (approvals.delegated_signing)`);
    // lo que el perfil subió con approvals.levels deja de delegarse (lo saca también su lector)
    if (a.levels && typeof a.levels === 'object' && (extraDeLaCoordinadora ? cat.effectiveLevel(firma, a.levels) > 2 : !cat.delegable(firma, a.levels))) return no(`«${firma}» es sólo del dueño: el perfil le subió el nivel (approvals.levels)`);
  }
  let fp;
  try { fp = (huella || (() => require('./machine-id.js').huella()))(); } catch (e) { return no(`no pude leer la huella de esta máquina (${e.message})`); }
  if (!fp || fp.error || !fp.huella) return no(`no pude leer la huella de esta máquina: ${(fp && fp.error) || 'sin huella'}`);
  const maquinas = Array.isArray(a.delegated_machines) ? a.delegated_machines : [];
  // la que el perfil no nombra y se delega sólo de fábrica marca su negativa cuando acá no hay coordinadora (sin
  // relay_session, ninguna sesión designada, o la máquina fuera de la lista y quien pide no es la designada): la ventana
  // calla. Una designación sin confirmar, un registro ilegible o la designada desde otra máquina sí se dicen
  const deFabrica = !ids(a.delegated_signing).includes(firma);
  const noAca = (motivo) => (deFabrica ? { ...no(motivo), deFabrica: true } : no(motivo));
  const p = { state: estado, gates: path.join(estado, 'gates.log') };
  const d = confirmedDesignation(p, { clave: a.relay_session == null ? null : a.relay_session });
  const sinCoordinadora = !d.ok && !d.error && /relay_session|ninguna sesión de esta máquina está designada/.test(String(d.reason || ''));
  if (!maquinas.some((m) => m && m.id === fp.huella)) {
    const motivo = 'esta máquina no está en approvals.delegated_machines';
    return sinCoordinadora || (d.ok && d.designacion.sesion !== sesion) ? noAca(motivo) : no(motivo);
  }
  if (!d.ok) return sinCoordinadora ? noAca(d.reason) : no(d.reason);
  if (d.designacion.sesion !== sesion) return no('la sesión del pedido no es la designada');
  // la story del destino no puede ser la de una ejecución abierta de la sesión del pedido
  const storyDe = (sid) => { try { const m = nativeRecord(JSON.parse(fs.readFileSync(path.join(estado, 'active', `${safeSid(sid)}.json`), 'utf8'))); return m.storyId || m.storyPath || null; } catch (e) { return e.code === 'ENOENT' ? null : undefined; } };
  const propia = storyDe(sesion);
  if (propia === undefined) return no('no pude leer el marcador de la sesión del pedido');
  const suya = propia ? storyDe(destino) : null;
  if (suya === undefined) return no('no pude leer el marcador de la sesión destino');
  if (propia && suya === propia) return no('la sesión destino trabaja la misma story que la ejecución abierta de la sesión del pedido');
  // suspendido, la coordinadora firma también lo que de costumbre espera a una persona (el tope de retomas, la ejecución
  // detenida, el camino corto de riesgo alto)
  if (susp.activa) return { ok: true, maquina: fp.huella, ...suspendida };
  // el marcador de la sesión destino: null si no hay, undefined si no se lee
  const marcadorDe = (sid) => { try { return nativeRecord(JSON.parse(fs.readFileSync(path.join(estado, 'active', `${safeSid(sid)}.json`), 'utf8'))); } catch (e) { return e.code === 'ENOENT' ? null : undefined; } };
  // volver al modo autónomo: con el tope de retomas de esa historia hecho, la decide una persona
  if (firma === 'autonomy-resume') {
    // sin marcador no hay detención que retomar (el guion la niega); el marcador ilegible o sin historia lo decide una persona
    const m = marcadorDe(destino);
    if (m === undefined) return no('no pude leer el marcador de la sesión detenida: volver al modo autónomo lo decide una persona');
    if (m) {
      const id = require(path.join(PIPELINE_LIB, 'autonomy-decision.js')).identidadDeLaCorrida(m, destino);
      if (!id.historia) return no('no sé la historia de la sesión detenida: volver al modo autónomo lo decide una persona');
      const tope = topeDeRetomas({ estado, id });
      if (tope) return no(tope);
    }
  }
  // una ejecución detenida la cierra una persona: cerrarla como perdida sin ella saltearía el tope de retomas
  if (firma === 'lost-run' || firma === 'lost-run:particion') {
    const m = marcadorDe(destino);
    if (m === undefined) return no('no pude leer el marcador de la sesión: cerrarla lo decide una persona');
    if (m && m.needs_human === true) return no('la ejecución está detenida: una ejecución detenida la cierra una persona');
  }
  // el camino corto de fábrica se abre sólo con riesgo bajo: lo miden el freno y el guion con la lista (T-1026)
  return { ok: true, maquina: fp.huella, ...(firma === 'adhoc-lane' && deFabrica ? { soloRiesgoBajo: true } : {}) };
}

/**
 * Quién firmó un cambio de control, para su constancia: la sesión designada por su ventana es la coordinadora; la
 * ventana de otra sesión o la terminal, el dueño. Sólo nombra al firmante: nunca decide si la firma vale.
 */
function signerOf({ via, sesion } = {}, { home } = {}) {
  if (via !== 'ventana' || !sesion) return 'dueño';
  try {
    const p = accountPaths(accountHome({ home }));
    const d = require(path.join(PIPELINE_LIB, 'critical-waivers.js')).designacionVigente({ dir: p.state });
    return d && !d.error && d.sesion === sesion ? 'coordinadora' : 'dueño';
  } catch (_) { return 'dueño'; }
}

function cli(argv) {
  const [cmd] = argv;
  if (cmd === 'confirm-designation') {
    // sin la clave no hay firma que delegar: se dice antes de abrir una ventana, pedir la terminal o mostrar un cuadro
    const p = accountPaths(accountHome());
    // una prueba no escribe el estado real (historia 8.314): lo primero, antes de cualquier otro motivo
    const prueba = require('./lab-home.js').pruebaSobreLoReal(p.state);
    if (prueba) { console.error(`🔒 confirm-designation: ${prueba}. No se confirmó nada.`); return 2; }
    const f = firmaPorElDueno();
    if (!f.ok) { console.error(`🔒 confirm-designation: no se confirmó nada — ${f.motivo}.`); return 1; }
    const rw = require(path.join(PIPELINE_LIB, 'runtime-waiver.js'));
    const cw = require(path.join(PIPELINE_LIB, 'critical-waivers.js'));
    const vigente = cw.designacionVigente({ dir: p.state });
    if (!vigente || vigente.error) { console.error((vigente && vigente.error) || 'ninguna sesión de esta máquina está designada'); return 1; }
    // con una designación pendiente (otra, posterior a la confirmada) se confirma ésa: la nombran la terminal y el cuadro
    const d = vigente.pendiente || vigente;
    // en Windows la terminal no se lee: el mismo comando corre en una ventana nueva, y la frase se escribe adentro
    if (argv.includes('--terminal') && rw.esWindows()) {
      if (process.env[rw.MARCA_VENTANA] !== '1') {
        console.error('🪟 Abro una ventana nueva para la firma: seguí ahí.');
        const v = rw.abrirVentana({ script: __filename, args: argv, titulo: 'Firma del dueño' });
        if (v.estado === 'vencida' || v.estado === 'no-abrio') { console.error(`🔒 confirm-designation: ${v.estado === 'vencida' ? 'la ventana venció sin firmar' : rw.porQueNoFirmoLaVentana(v)}: no se confirmó nada.`); return 1; }
        return v.codigo === 0 ? 0 : (v.codigo || 1);
      }
      rw.dentroDeLaVentana();
    }
    // desde la pestaña de la sesión designada: la firma de la persona, en la ventana o con su click (owner-window.js). En
    // la terminal, la frase. Una firma que no dio una persona no confirma nada
    if (!argv.includes('--terminal') && !rw.hasTty()) {
      const propia = process.env.CLAUDE_CODE_SESSION_ID || process.env.TYCON_SESSION_ID || '';
      if (propia !== d.sesion && propia !== vigente.sesion) { console.error(`🔒 confirm-designation: se corre desde la pestaña de la sesión designada (${d.sesion})${d.sesion !== vigente.sesion ? ` o de la vigente (${vigente.sesion})` : ''}, o en la terminal del dueño.`); return 1; }
      const r = require('./owner-window.js').exigir({ firma: 'designation-confirm', argv: [__filename, ...argv], resumen: `la sesión ${d.sesion} es la «${d.rol}» de esta máquina`, propia });
      if (r.codigo !== 0) { console.error(`🔒 confirm-designation: ${r.motivo}`); return r.codigo === 2 ? 2 : 1; }
      if (!['ventana', 'click', 'mensaje'].includes(r.via)) { console.error(`🔒 confirm-designation: la firma volvió por ${r.via}, y esto lo confirma una persona: no se confirmó nada.`); return 1; }
      if (!anotarConfirmacion(p, confirmationRecord(d, new Date().toISOString()))) return 2;
      console.error(`✅ designación confirmada (${r.via}).`);
      return 0;
    }
    if (!rw.hasTty()) { console.error('🔒 confirm-designation --terminal pide la terminal del dueño (/dev/tty).'); return 2; }
    console.error(`La sesión designada es la «${d.rol}» (${d.sesion}), desde ${d.ts}, ${d.cita ? `con la frase: «${d.cita}»` : 'por click'}.`);
    console.error('Con esto, esa sesión firma sin ventana, en las otras sesiones, las firmas que el perfil del equipo delega (approvals.delegated_signing) y las que firma de fábrica (eximir de la comparación con main a un comando que la historia modifica, cerrar o rearmar una ejecución perdida, volver al modo autónomo una ejecución detenida, hasta 2 veces por historia, y abrir un camino corto de riesgo bajo), sólo en las máquinas que nombra; las demás, y las de approvals.owner_only, las firmás vos.');
    if (!rw.confirmarFrase()) { console.error('No coincide: no se confirmó nada.'); return 1; }
    if (!anotarConfirmacion(p, confirmationRecord(d, new Date().toISOString()))) return 2;
    console.error('✅ designación confirmada.');
    return 0;
  }
  console.error('uso: delegated-signing.js confirm-designation');
  return 2;
}

// la negativa de una firma que el perfil no nombra y se delega sólo de fábrica, porque acá no hay coordinadora (la
// máquina fuera de la lista, ninguna sesión designada y confirmada): es lo normal en un equipo sin coordinadora, y la
// ventana no la dice. La que el perfil nombra sí la dice: el equipo quiso delegarla
const callarSinCoordinadora = (r) => !!(r && !r.ok && r.deFabrica);

/**
 * Por qué la coordinadora ya no puede volver al modo autónomo la ejecución de `historia` (el tope de retomas por
 * delegación hecho, o el registro ilegible), o null si todavía puede (T-955).
 */
function topeDeRetomas({ estado, historia, id }) {
  let ad;
  try { ad = require(path.join(PIPELINE_LIB, 'autonomy-decision.js')); } catch (e) { return `no pude cargar el tope de retomas (${e.message}): la decide una persona`; }
  if (id && id.historia) historia = id.historia;
  const r = ad.retomasDelegadas(estado, id || historia);
  if (r.ilegible) return `no pude contar las retomas de la historia ${historia} (${r.ilegible}): la decide una persona`;
  if (r.n >= ad.TOPE_RETOMAS_DELEGADAS) return `la coordinadora ya retomó ${r.n} veces la historia ${historia} o esta sesión (se cuentan también los números anteriores de la historia; el tope es ${ad.TOPE_RETOMAS_DELEGADAS}): la decide una persona`;
  return null;
}

module.exports = { topeDeRetomas, soloDelDueno, delegadaDeFabrica, callarSinCoordinadora, accountPaths, readGates, confirmationRecord, confirmaLaDesignacion, confirmedDesignation, delegaSinVentana, firmaPorElDueno, signerOf, NUNCA_DELEGABLES, profileLists };

if (require.main === module) process.exit(cli(process.argv.slice(2)));
