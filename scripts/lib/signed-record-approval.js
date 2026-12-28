'use strict';
/**
 * signed-record-approval.js — el registro del cuadro que aprobó el dueño, en cada constancia nueva.
 *
 * POR QUÉ EXISTE. Una constancia («no se escribe a mano») se puede escribir por caminos que el freno de escrituras no
 * ve, y la CI no tiene otro modo de saber quién la aprobó: todo lo que deja una aprobación vive en la carpeta de estado
 * de la máquina, y nada de eso viaja en git. Con esta pieza, el comando que escribe una constancia con la aprobación del
 * dueño le agrega el registro de ese cuadro, y la CI pide que cada constancia nueva traiga uno que corresponda. No hay
 * llave, para que ande igual en Mac, Windows y Linux: un registro inventado y escrito por un camino que el freno no ve
 * pasa la CI. Lo que lo impide es el freno.
 *
 * QUÉ HAY ACÁ, con una sola lista para los escritores y para la CI:
 *   · CATALOGO y entradaDe(ruta): qué archivos llevan el cuadro, qué líneas y qué firmas valen en cada uno.
 *   · aprobacionDe(r, firma): lo que el cuadro guarda de la aprobación que devolvió `exigir` (owner-window.js), o null
 *     cuando no la dio una persona (la delegación, lo hecho y avisado, la firma de trámite).
 *   · conCuadro(linea, aprobacion): la línea con su `cuadro: { aprobacion, firma, via, aprobada_en, huella }`.
 *   · huella(linea): el sha256 de la línea sin `cuadro`, en JSON con las claves ordenadas y sin blancos.
 *   · verificar(...): si una línea nueva corresponde a un cuadro (la regla `constancia-sin-cuadro` de tycon-ci-gate.js).
 *   · MODO: 'aviso' (la CI lo dice y pasa) o 'freno' (frena). Lo cambia un commit, nunca una variable ni una opción.
 *   · reemplazarSinCuadro(...): la firma de nuevo con el cuadro en el lugar de la del pedido que no lo traía (T-464); la
 *     usan los escritores por skills/tycon-pipeline/scripts/lib/signed-record-resign.js, que lee el archivo y la base.
 *
 * Sin dependencias fuera del arnés: sólo `crypto` y el catálogo de las firmas (signatures.js, que no carga nada). La fase
 * del portón del modo (work-mode-gate.js) se carga sólo al mirar una ruta de `.tycon/work-mode-choices/`.
 */
const crypto = require('crypto');
const { isId } = require('./signatures.js');

// 'freno': las máquinas que firman ya escriben el cuadro. Volver a 'aviso' es un commit que cambia este valor, con su
// constancia de cambio de control; ninguna variable, opción ni archivo lo cambia. Las pruebas lo fijan dentro del
// proceso con `module.exports.MODO`
const MODO = 'freno';
const modo = () => (module.exports.MODO === 'aviso' ? 'aviso' : 'freno');

// las vías con que una persona aprueba: el click en el cuadro, el «aprobado» tipeado, la terminal y la ventana de permiso
const VIAS = Object.freeze(['click', 'mensaje', 'terminal', 'ventana']);

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const esHex64 = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);

/** JSON con las claves ordenadas en todos los niveles y sin blancos: la misma línea da siempre el mismo texto. */
function canonico(x) {
  if (Array.isArray(x)) return `[${x.map(canonico).join(',')}]`;
  if (x && typeof x === 'object') return `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canonico(x[k])}`).join(',')}}`;
  return JSON.stringify(x === undefined ? null : x);
}

/** El sha256 de la línea (un objeto) sin `cuadro`: reformatearla o cambiar el orden de sus claves no lo cambia. */
function huella(linea) {
  const { cuadro, ...resto } = linea || {}; // eslint-disable-line no-unused-vars
  return sha256(canonico(resto));
}

// la firma de cada exención, por su campo (`marker.js sign-file <firma> <archivo>`). La llave del dev (decisión 341) deja
// su constancia en la misma carpeta, con su campo y su firma: el click del dev
const FIRMA_DE_EXENCION = Object.freeze({ advisors_exempt: 'advisors_exempt', dod_runtime_exempt: 'dod_runtime_exempt', 'aflojar-el-repo': 'aflojar-el-repo' });

/**
 * Las constancias que viajan en git y firma una persona. `entero`: el archivo es una sola constancia
 * (un `.json` por firma); si no, cada línea de un `.jsonl`. `mira(l)`: qué líneas llevan el cuadro (todas, salvo en las
 * aprobaciones de una ejecución, donde sólo las manuales). `firmas(l)`: los nombres de firma que valen en esa línea.
 */
const CATALOGO = Object.freeze([
  { nombre: 'control-changes', patron: /^\.(?:github|tycon)\/control-changes\/[^/]+\.json$/i, entero: true,
    firmas: () => ['control-change', 'refresh-after-main'] },
  { nombre: 'control-changes', patron: /^\.(?:github|tycon)\/control-changes\.jsonl$/i,
    firmas: () => ['control-change', 'refresh-after-main'] },
  { nombre: 'exemptions', patron: /^\.tycon\/exemptions\.jsonl$/i,
    firmas: (l) => (l && FIRMA_DE_EXENCION[l.campo] ? [FIRMA_DE_EXENCION[l.campo]] : []) },
  { nombre: 'runtime-waivers', patron: /^\.tycon\/runtime-waivers\.jsonl$/i, firmas: () => ['runtime-waiver'] },
  // las mismas dos, un archivo por firma (lib/signed-record-folder.js del skill, T-515)
  { nombre: 'exemptions', patron: /^\.tycon\/exemptions\/[^/]+\.json$/i, entero: true,
    firmas: (l) => (l && FIRMA_DE_EXENCION[l.campo] ? [FIRMA_DE_EXENCION[l.campo]] : []) },
  { nombre: 'runtime-waivers', patron: /^\.tycon\/runtime-waivers\/[^/]+\.json$/i, entero: true, firmas: () => ['runtime-waiver'] },
  // las de una ejecución, en la raíz o en una subcarpeta (como las lee `carpetasDeCorrida` de approvals.js); cada línea
  // manual nombra la firma que la escribió, y vale cualquiera del catálogo de las firmas
  { nombre: 'approvals', patron: /(?:^|\/)\.advisors\/pipeline-runs\/[^/]+\/approvals\.jsonl$/i,
    mira: (l) => Boolean(l) && l.tipo === 'manual', firmas: (l, firma) => (isId(firma) ? [firma] : []) },
  // el registro del modo de trabajo (work-mode-choice.js): uno por elección; el de un proceso sin persona no
  // lleva cuadro. Cuenta sólo con el portón del modo en aviso o en freno (work-mode-gate.js): apagado, nada cambia
  { nombre: 'work-mode-choices', patron: /^\.tycon\/work-mode-choices\/[^/]+\.json$/i, entero: true, delModo: true,
    mira: (l) => Boolean(l) && l.como !== 'sin-persona', firmas: () => ['work-mode'] },
]);

const sinBarras = (ruta) => String(ruta || '').replace(/\\/g, '/').replace(/^\.\//, '');
// la fase del portón del modo: la que pasa quien llama (el portón, con su opción de las pruebas) o la de la fecha. Si su
// biblioteca no carga, la carpeta del modo cuenta (como en freno) y se dice: un control que no se pudo medir no se apaga
let avisoDeFase = false;
function faseDelModo(o) {
  if (o && o.fase) return o.fase;
  try { return require('./work-mode-gate.js').faseDe(); } catch (e) {
    if (!avisoDeFase) { avisoDeFase = true; process.stderr.write(`⚠️ signed-record-approval: no cargó work-mode-gate.js (${(e && e.code) || (e && e.message) || e}): la carpeta del modo de trabajo se mira como en freno\n`); }
    return 'freno';
  }
}
/**
 * La entrada del catálogo de una ruta relativa a la raíz del repo, o null si no lleva cuadro. La del modo de trabajo
 * cuenta sólo con la fase del portón del modo en aviso o en freno (`o.fase`, o la de su fecha).
 */
function entradaDe(ruta, o) {
  const r = sinBarras(ruta);
  const e = CATALOGO.find((x) => x.patron.test(r)) || null;
  if (e && e.delModo && faseDelModo(o) === 'apagado') return null;
  return e;
}

/**
 * Lo que el cuadro guarda de una aprobación, a partir de lo que devolvió `exigir` (owner-window.js):
 *   · click o mensaje: el id del registro de la aprobación (owner-approvals.js, el sha256 de su línea) y su hora;
 *   · ventana: el id del pedido de la ventana (el sha256 de su registro canónico) y su hora: que dijo «Sí» se sabe
 *     porque el comando corrió;
 *   · terminal: el del registro si lo hay (Codex) o, en la terminal del dueño, uno nuevo con la hora.
 * La delegación, la revisión, lo hecho y avisado y la firma de trámite no son una persona: null (va sin cuadro).
 */
// La hora de un registro de la ventana: su `ts`. Su `aprobada_en` es la sesión donde aprobó el dueño (owner-window.js);
// sólo vale como hora si es una fecha, como en un registro viejo sin `ts`.
const ES_FECHA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const horaDe = (reg) => (ES_FECHA.test(String(reg.ts || '')) ? String(reg.ts) : ES_FECHA.test(String(reg.aprobada_en || '')) ? String(reg.aprobada_en) : '');

function aprobacionDe(r, firma, { ahora = Date.now() } = {}) {
  if (!r || r.codigo !== 0 || typeof firma !== 'string' || !firma) return null;
  const reg = r.registro && typeof r.registro === 'object' ? r.registro : null;
  const via = r.via;
  if ((via === 'click' || via === 'mensaje') && reg && esHex64(reg.aprobacion)) {
    return { aprobacion: reg.aprobacion, firma, via, aprobada_en: horaDe(reg) };
  }
  if (via === 'ventana' && reg) return { aprobacion: sha256(canonico(reg)), firma, via, aprobada_en: String(reg.ts || '') };
  if (via === 'terminal') {
    if (reg && esHex64(reg.aprobacion)) return { aprobacion: reg.aprobacion, firma, via, aprobada_en: horaDe(reg) };
    const cuando = new Date(ahora).toISOString();
    return { aprobacion: sha256(`terminal\n${firma}\n${cuando}\n${crypto.randomBytes(16).toString('hex')}`), firma, via, aprobada_en: cuando };
  }
  return null;
}

/** La línea (un objeto) con el registro del cuadro; sin aprobación de una persona, la línea como estaba. */
function conCuadro(linea, aprobacion) {
  if (!aprobacion) return linea;
  const { cuadro, ...resto } = linea || {}; // eslint-disable-line no-unused-vars
  return { ...resto, cuadro: { ...aprobacion, huella: huella(resto) } };
}

// las firmas cuya constancia revisa la CI con el cuadro (fuera de las aprobaciones de una ejecución, que miran sólo las
// líneas manuales): con la regla en freno, firmarlas sin una persona escribe una constancia que el pedido no deja entrar
const FIRMAS_CON_CUADRO = Object.freeze(['control-change', 'refresh-after-main', 'runtime-waiver', ...Object.values(FIRMA_DE_EXENCION)]);
/**
 * ¿La CI va a pedir el cuadro del dueño en la constancia que escribe la firma `id` (también `escape:<firma>`)? Sólo con la
 * regla en freno: en aviso, la constancia sin cuadro entra. Lo usa el freno de firmas (owner-window.js) para no dar esas
 * firmas sin una persona (trámite, delegación): el portón las rechazaría y no quedaría camino al cuadro.
 */
function pideCuadro(id) {
  const firma = String(id || '').replace(/^escape:/, '');
  return modo() === 'freno' && FIRMAS_CON_CUADRO.includes(firma);
}

/** El aviso de un escritor que escribe una constancia sin cuadro: la CI en freno no la deja entrar. */
const SIN_CUADRO = 'va sin el cuadro del dueño: con la CI en freno, el pedido no entra; repetí la firma con el cuadro';

/** Los ids de aprobación que nombra un texto (una línea, un archivo, la historia de git): los de los cuadros. */
function aprobacionesEnTexto(texto) {
  const out = new Set();
  for (const m of String(texto || '').matchAll(/"aprobacion"\s*:\s*"([0-9a-f]{64})"/g)) out.add(m[1]);
  return out;
}

/**
 * ¿La línea nueva `texto` de `ruta` corresponde a un cuadro? `{ ok: true }` o `{ ok: false, motivo }`. Fuera del catálogo
 * o en una línea que no lleva cuadro (las automáticas de una ejecución) es `{ ok: true, fuera: true }`.
 *   · aprobacionesDeLaBase: los ids que ya aparecen en el historial de la base (un cuadro no se usa dos veces);
 *   · delPedido: por id, las {firma, aprobada_en} de las líneas nuevas del pedido (las de una misma acción comparten id).
 */
function verificar({ ruta, texto, aprobacionesDeLaBase = new Set(), delPedido = new Map(), fase } = {}) {
  const e = entradaDe(ruta, { fase });
  if (!e) return { ok: true, fuera: true };
  let l;
  try { l = JSON.parse(String(texto)); } catch (_) { return { ok: false, motivo: 'no es JSON: no es una constancia' }; }
  if (!l || typeof l !== 'object' || Array.isArray(l)) return { ok: false, motivo: 'no es un objeto JSON: no es una constancia' };
  if (e.mira && !e.mira(l)) return { ok: true, fuera: true };
  const c = l.cuadro;
  if (!c || typeof c !== 'object') return { ok: false, motivo: 'no trae el cuadro del dueño' };
  const faltan = ['aprobacion', 'firma', 'via', 'aprobada_en', 'huella'].filter((k) => typeof c[k] !== 'string' || !c[k]);
  if (faltan.length) return { ok: false, motivo: `el cuadro está incompleto (falta ${faltan.join(', ')})` };
  if (!esHex64(c.aprobacion) || !esHex64(c.huella)) return { ok: false, motivo: 'el cuadro no tiene la forma de un registro (su id y su huella son sha256)' };
  if (!e.firmas(l, c.firma).includes(c.firma)) return { ok: false, motivo: `la firma «${String(c.firma).slice(0, 60)}» no es la de este archivo` };
  if (!VIAS.includes(c.via)) return { ok: false, motivo: `«${String(c.via).slice(0, 40)}» no es una vía de una persona (${VIAS.join(', ')})` };
  if (c.huella !== huella(l)) return { ok: false, motivo: 'la huella del cuadro no es la de esta línea: el cuadro es de otra, o la línea cambió después' };
  if (aprobacionesDeLaBase.has(c.aprobacion)) return { ok: false, motivo: 'esa aprobación ya se usó en el historial de la base' };
  const otras = (delPedido.get(c.aprobacion) || []).filter((o) => o.firma !== c.firma || o.aprobada_en !== c.aprobada_en);
  if (otras.length) return { ok: false, motivo: 'la misma aprobación aparece en otra firma del pedido' };
  return { ok: true };
}

/**
 * Firmar de nuevo, con el cuadro, una constancia que el pedido trae sin él (T-464; lo mismo que hace
 * `run-base-controls.sh approve` con los cambios de control). Sin esto, la firma nueva se suma al final, la vieja sin
 * cuadro sigue en el pedido y, con la regla en freno, el pedido no entra.
 *   · ruta: la del archivo, relativa a la raíz del repo; texto: el archivo como está; linea: el texto JSON nuevo;
 *   · mismo(obj): si una línea firma lo mismo que la nueva;
 *   · lineasDeLaBase: las del archivo en el ancestro común con la base (contando las copias), o null si no se sabe.
 * Devuelve el texto nuevo del archivo, con `linea` en el lugar de la primera del pedido que firma lo mismo sin cuadro y
 * sin las demás; o null para sumarla al final como siempre: la nueva tampoco trae el cuadro (la delegación), no hay
 * nada que reemplazar, o no se sabe qué es de la base. Las de la base no se tocan: la regla no las mira y cambiarlas
 * pediría otra firma.
 */
function reemplazarSinCuadro({ ruta, texto, linea, mismo, lineasDeLaBase }) {
  if (!entradaDe(ruta) || !Array.isArray(lineasDeLaBase) || verificar({ ruta, texto: linea }).ok !== true) return null;
  const renglones = String(texto || '').split('\n');
  const candidatas = [];
  renglones.forEach((l, i) => {
    let o;
    try { o = JSON.parse(l); } catch (_) { return; }
    if (o && typeof o === 'object' && !Array.isArray(o) && mismo(o) && !verificar({ ruta, texto: l }).ok) candidatas.push(i);
  });
  if (!candidatas.length) return null;
  const enLaBase = new Map();
  for (const l of lineasDeLaBase) if (String(l).trim()) enLaBase.set(l, (enLaBase.get(l) || 0) + 1);
  const delPedido = [];
  for (const i of candidatas) {
    const n = enLaBase.get(renglones[i]) || 0;
    if (n) enLaBase.set(renglones[i], n - 1);
    else delPedido.push(i);
  }
  if (!delPedido.length) return null;
  const fuera = new Set(delPedido.slice(1));
  renglones[delPedido[0]] = linea;
  return renglones.filter((_, i) => !fuera.has(i)).join('\n');
}

module.exports = {
  MODO, modo, VIAS, CATALOGO, FIRMA_DE_EXENCION, FIRMAS_CON_CUADRO, pideCuadro, SIN_CUADRO,
  canonico, huella, entradaDe, aprobacionDe, conCuadro, aprobacionesEnTexto, verificar,
  reemplazarSinCuadro,
};
