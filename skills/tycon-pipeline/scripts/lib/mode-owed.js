'use strict';
/**
 * mode-owed.js — qué debe un camino corto por el modo de trabajo que lleva, y qué le falta para guardar.
 *
 * El freno de guardar pide los revisores y el pase cuando el cambio toca algo de riesgo alto, con cualquier modo. Esta
 * pieza suma lo que trae el modo del carril (`workMode.pasos`): los revisores, la revisión a fondo y la prueba en vivo.
 * Cada uno vale con su constancia en el carril (`revisores`, `pase`, `enVivo`), atada al código como siempre
 * (adhoc-base.js `estadoDeLaConstancia`): cambiar código después la vence. También suma las acciones extra del modo que
 * dicen «frena si falla» y no salieron bien (extra-actions.js `laneOwed`); ésas valen una vez por arreglo.
 *
 * Sin modo no debe nada. El arreglo de un rojo de CI no mira el modo. Un modo que no se entiende debe todo. La
 * suspensión del perfil no cuenta acá, y un pase salteado por ella no cumple. Lo que el modo trae y sin historia todavía
 * no corre se nombra y no frena (el plan armado sin «Aprobar el plan»: con la aprobación, corre en lib/storyless-plan.js).
 *
 *   noCorreSinHistoria(modo)  [{ id, nombre }]: la única lista de lo que falta; la leen el cuadro, el pedido y el freno
 *   debe(carril)              { id, modo, pasos: [<paso>…], noCorre: [{ id, nombre }…] } o null
 *   falta(carril, medida)     lo que falta: [{ paso, nombre, detalle, choques }]
 *   freno(carril, medida)     { texto, faltan, id } o null
 *   aviso(carril)             lo que no corre sin historia, en una frase, o null
 *
 * Sólo lee: ni escribe el carril ni anota.
 */

// los pasos que se exigen al guardar, en el orden en que se hacen, con el campo de su constancia en el carril
const EXIGIDOS = Object.freeze([
  { paso: 'reviewers', campo: 'revisores', nombre: 'los revisores' },
  { paso: 'adversarial-pass', campo: 'pase', nombre: 'la revisión a fondo' },
  { paso: 'live-check', campo: 'enVivo', nombre: 'la prueba en vivo' },
]);
// las acciones extra que frenan, entre lo que falta: no son un paso y no tienen constancia propia en el carril
const ACCIONES = 'actions';

/**
 * Lo que un modo puede traer y sin historia todavía no corre, un renglón por cosa: el día que corra, se saca su renglón y
 * deja de nombrarse en el cuadro, en el pedido y en el freno.
 */
// el plan con «Aprobar el plan» y «Revisar el plan» ya corren sin historia (lib/storyless-plan.js); sin la aprobación,
// el plan no lo pide nadie: `salvo`, los pasos con los que el renglón no va
const TODAVIA_NO = Object.freeze([
  { id: 'plan', nombre: 'Armar el plan', pasos: ['plan'], salvo: ['approve-plan'], frase: 'Sin historia, este modo no pide el plan, porque nadie lo aprueba.' },
]);

/**
 * Qué trae `modo` que sin historia todavía no corre: `[{ id, nombre }]`, en el orden de la ejecución, o `[]`. `modo` es la
 * copia de un modo (con `steps`: la del cuadro y la del registro) o el `workMode` de un carril (con `pasos` y `topes`).
 */
function noCorreSinHistoria(modo) {
  const m = modo && typeof modo === 'object' ? modo : {};
  const trae = (paso) => {
    if (m.steps && typeof m.steps === 'object') return Boolean(m.steps[paso] && m.steps[paso].on === true);
    // «Revisar el plan» vive adentro de «Aprobar el plan»: no está entre los `pasos`, y el modo lo dice en su tope
    return (Array.isArray(m.pasos) && m.pasos.includes(paso)) || (paso === 'plan-review' && Boolean(m.topes) && m.topes[paso] != null);
  };
  return TODAVIA_NO.filter((x) => x.pasos.some(trae) && !(x.salvo || []).some(trae)).map(({ id, nombre }) => ({ id, nombre }));
}

function debe(carril) {
  const wm = carril && carril.workMode;
  if (wm == null || carril.ciRojo) return null;
  const todos = EXIGIDOS.map((x) => x.paso);
  if (typeof wm !== 'object' || !Array.isArray(wm.pasos)) return { id: 'ilegible', modo: null, pasos: todos, noCorre: [] };
  return { id: wm.id || null, modo: String(wm.nombre || wm.id || 'sin nombre'), pasos: todos.filter((p) => wm.pasos.includes(p)), noCorre: noCorreSinHistoria(wm) };
}

/**
 * Por qué la constancia `c` de un paso no vale: `{ detalle, choques }` (`detalle`, una frase o null si no hay), o null si
 * vale. `choques` sólo si alcanza con la vuelta de choque: la de los revisores, que renueva también el pase
 * (pipeline-lane.js). Un modo sin revisores no la tiene, y un pase salteado no se renueva.
 */
function noVale({ paso, nombre }, c, { carril, medida, huella, conRevisores }) {
  if (!c || typeof c !== 'object') return { detalle: null, choques: null };
  if (paso === 'adversarial-pass' && c.salteado === true && c.suspendido === true) {
    return { detalle: 'La revisión a fondo se salteó por la suspensión del perfil del equipo, y el modo la pide igual.', choques: null };
  }
  if (paso === 'live-check' && c.paso !== true) {
    return { detalle: `La prueba en vivo no pasó${c.motivo ? `: ${String(c.motivo).replace(/\s+/g, ' ').trim()}` : ''}.`, choques: null };
  }
  const e = require('./adhoc-base.js').estadoDeLaConstancia(c, carril, medida, { huella });
  if (e.vigente) return null;
  if (!e.choques) return { detalle: `Hay constancia de ${nombre} y no la reconozco: ${e.motivo}.`, choques: null };
  if (paso === 'live-check') return { detalle: 'El código cambió al resolver un choque con main: hay que probar en vivo de nuevo.', choques: null };
  if (c.salteado || !conRevisores) return { detalle: 'El código cambió al resolver un choque con main: hay que repetir la revisión a fondo.', choques: null };
  return { detalle: null, choques: e.choques };
}

function falta(carril, medida) {
  const d = debe(carril);
  const conAcciones = Boolean(d) && Object.keys(carril.workMode.acciones || {}).length > 0;
  if (!d || (!d.pasos.length && !conAcciones)) return [];
  const base = require('./adhoc-base.js');
  const m = medida || base.medirLoPropio(carril);
  // un carril que todavía no cambió nada no tiene qué revisar; sin poder medirlo, sí se pide
  if (!m.fallas.length && !Object.values(base.rutasDe(m, carril, { como: 'todo' })).some((rutas) => rutas.length)) return [];
  const huella = base.huellaDelCarril(carril, m);
  const acciones = conAcciones ? require('./extra-actions.js').laneOwed(carril, m) : [];
  return [...EXIGIDOS.filter((x) => d.pasos.includes(x.paso)).map((x) => {
    const no = noVale(x, carril[x.campo], { carril, medida: m, huella, conRevisores: d.pasos.includes('reviewers') });
    return no && { paso: x.paso, nombre: x.nombre, ...no };
  }).filter(Boolean),
  ...acciones.map((a) => ({ paso: ACCIONES, nombre: `la acción extra ${a.nombre}`, detalle: `La acción extra ${a.nombre}: ${a.motivo}.`, choques: null }))];
}

const enLista = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}` : xs[0]);

/** ¿Alcanza con la vuelta de choque? Si es lo único que vence lo revisado. */
function bastaLaVueltaDeChoque(faltan) {
  const revisan = faltan.filter((f) => f.paso !== 'live-check' && f.paso !== ACCIONES);
  return revisan.length > 0 && revisan.every((f) => f.choques);
}

/** Cómo se hace cada paso que falta, un renglón por paso. */
function comoSeHace(faltan) {
  const { homePath } = require('./home-command.js');
  const guion = (nombre) => `node ${homePath(require('./story-gate.js').MARKER_REL.replace(/marker\.js$/, nombre))}`;
  const out = [];
  if (bastaLaVueltaDeChoque(faltan)) {
    out.push(`${guion('pipeline.js')} advisors --adhoc --conflict   → lanzá los revisores que devuelve, mirando lo resuelto; después: ${guion('pipeline.js')} check-count --adhoc`);
  } else {
    if (faltan.some((f) => f.paso === 'reviewers')) out.push(`${guion('pipeline.js')} advisors --adhoc   → lanzá los revisores que devuelve, con el modelo que dice; después: ${guion('pipeline.js')} check-count --adhoc`);
    if (faltan.some((f) => f.paso === 'adversarial-pass')) out.push(`${guion('pipeline.js')} deep-review-gate --adhoc   → si corre, el pase; después: ${guion('marker.js')} mark-adversarial-result <N> --adhoc --result <archivo>`);
  }
  if (faltan.some((f) => f.paso === 'live-check')) out.push(`${guion('lane-live-check.js')} --pass-if '<qué tiene que pasar>' -- <el comando que usa la aplicación>`);
  if (faltan.some((f) => f.paso === ACCIONES)) out.push(`${guion('marker.js')} adhoc actions   → corre las que faltan`);
  return out.map((x, i) => `   ${i + 1}. ${x}`);
}

function aviso(carril) {
  const d = debe(carril);
  if (!d || !d.noCorre.length) return null;
  // un renglón con su propia frase la dice; los demás, la de siempre
  const frase = (n) => (TODAVIA_NO.find((x) => x.id === n.id) || {}).frase || null;
  const sin = d.noCorre.filter((n) => !frase(n));
  return [...(sin.length ? [`El modo «${d.modo}» trae ${enLista(sin.map((n) => `«${n.nombre}»`))}: ${sin.length > 1 ? 'no corren' : 'no corre'} sin historia todavía.`] : []),
    ...d.noCorre.map(frase).filter(Boolean)].join(' ');
}

function freno(carril, medida) {
  const faltan = falta(carril, medida);
  if (!faltan.length) return null;
  const d = debe(carril);
  const noCorre = aviso(carril);
  const choques = bastaLaVueltaDeChoque(faltan) ? faltan.flatMap((f) => f.choques || []) : [];
  const unaVez = choques.filter((c, i) => choques.findIndex((x) => x.repo === c.repo && x.f === c.f) === i);
  return { faltan, id: d.id, texto: [
    `🔒 GUARDAR: ${faltan.length > 1 || faltan[0].paso === 'reviewers' ? 'faltan' : 'falta'} ${enLista(faltan.map((f) => f.nombre))}. ${d.modo === null
      ? 'No pude leer qué pide el modo de este camino corto, y entonces se pide todo.' : `Lo pide el modo «${d.modo}» que lleva este camino corto.`}`,
    ...faltan.filter((f) => f.detalle).map((f) => `  ${f.detalle}`),
    ...(unaVez.length ? [`  Lo revisado sigue valiendo; falta mirar el choque con main resuelto a mano: ${require('./adhoc-base.js').choquesEnTexto(unaVez)}.`] : []),
    ...comoSeHace(faltan),
    ...(faltan.some((f) => f.paso !== ACCIONES) ? ['  Si cambiás código después, hay que repetirlo.'] : []),
    ...(noCorre ? [`  ${noCorre} Por eso no frena.`] : []),
  ].join('\n') };
}

module.exports = { noCorreSinHistoria, debe, falta, freno, aviso };
