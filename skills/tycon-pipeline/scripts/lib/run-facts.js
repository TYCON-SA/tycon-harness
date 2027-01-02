'use strict';
/**
 * run-facts.js — lo que se lee de una corrida sin decidir nada: si un paso está hecho o pendiente, de qué esquema es el
 * marcador, cuándo cerraron los revisores, si el modo tiene un paso, su tope y si una casilla está prendida.
 *
 * Sólo mira el marcador que le pasan y la tabla de pasos (`steps.json`). No lee el disco, no llama a git, no carga otro
 * archivo de código y no escribe: quien quiera anotar algo le pasa dónde (`checkOn` pide `log`). Por eso lo pueden cargar
 * los frenos y las firmas sin subir al pipeline.
 *
 * `steps.js`, `run-mode.js` y `work-modes.js` devuelven estos mismos objetos: preguntarle a cualquiera da la misma
 * respuesta.
 */

const DATA = require('./steps.json');

const SCHEME = 2;
const STEPS = DATA.steps;
// Corre aparte, después del merge (`/tycon-pipeline close`): no está en la numeración.
const CLOSE_STEP = DATA.close;

// Los pasos del marcador viejo, por su número de entonces. Sólo para leer ejecuciones en vuelo y volcados guardados.
const OLD_IDS = ['0', '0b', '0c', '1', '2', '3', '4', '5', '5b', '6', '7', '7b', '7c', '8', '9'];
// Sus sub-pasos se daban por hechos con una bandera, como hoy el pase adversarial y la prueba en vivo.
const OLD_FLAG = { '0b': ['workSignalStarted', 'clockiStarted'], '0c': ['adoMarkedActive'], '5b': ['deepReviewDone'], '7c': ['dodRuntimeChecked'] };

const byId = (id) => STEPS.find((s) => s.id === String(id)) || (String(id) === CLOSE_STEP.id ? CLOSE_STEP : null);

/** 2 si el marcador es nuevo, 1 si es viejo, `null` si no es ninguno de los dos (ilegible o de un esquema desconocido). */
function schemeOf(marker) {
  if (!marker || typeof marker !== 'object' || Array.isArray(marker)) return null;
  const listas = [marker.stepsCompleted, marker.stepsPending].filter((l) => l !== undefined);
  if (listas.some((l) => !Array.isArray(l))) return null;
  const items = listas.flat().map(String);
  if (marker.stepScheme === SCHEME) return items.every((x) => byId(x)) ? 2 : null;
  if (marker.stepScheme !== undefined) return null;
  return items.every((x) => OLD_IDS.includes(x)) ? 1 : null;
}

const viejoHecho = (marker, oldId) => {
  if (OLD_FLAG[oldId] && OLD_FLAG[oldId].some((f) => marker[f] === true)) return true;
  return (marker.stepsCompleted || []).map(String).includes(oldId);
};

/** ¿Está hecho el paso `id` (nombre de máquina), en un marcador de cualquiera de los dos esquemas? */
function isDone(marker, id) {
  const s = byId(id);
  if (!marker || !s) return false;
  if (s.flag && marker[s.flag] === true) return true;
  if (schemeOf(marker) === 2) return (marker.stepsCompleted || []).map(String).includes(s.id);
  // el viejo, con la equivalencia: el Arranque con el 0; Hallazgos con el 6 y el 7; los revisores con el 5
  const old = s.id === 'start' ? ['0'] : s.id === 'reviewers' ? ['5'] : s.old;
  return old.every((o) => viejoHecho(marker, o));
}

/** ¿Está pendiente el paso `id`? Sin marcador, o con uno ilegible, nada está pendiente. */
function isPending(marker, id) {
  if (!marker || !byId(id)) return false;
  // una corrida con modo de trabajo no tiene pendiente un paso que su modo no hace
  if (marker.workMode && Array.isArray(marker.workMode.pasos) && byId(id) !== CLOSE_STEP && !marker.workMode.pasos.includes(id)) return false;
  // y uno que el modo sí hace y no está hecho está pendiente, aunque el marcador lo haya perdido de su lista
  if (marker.workMode && Array.isArray(marker.workMode.pasos) && schemeOf(marker) === 2 && !byId(id).flag && marker.workMode.pasos.includes(id)) return !isDone(marker, id);
  const sc = schemeOf(marker);
  // los que se cierran con su bandera no van en la lista de pendientes (ninguna bandera la vaciaría): están pendientes
  // mientras la ejecución tenga pasos abiertos y su bandera no esté puesta
  if (sc !== null && byId(id).flag) return !isDone(marker, id) && Array.isArray(marker.stepsPending) && marker.stepsPending.length > 0;
  if (sc === 2) return (marker.stepsPending || []).map(String).includes(id) && !isDone(marker, id);
  if (sc === 1) {
    const s = byId(id);
    const old = s.id === 'reviewers' ? ['5'] : s.old;
    const pend = (marker.stepsPending || []).map(String);
    return old.some((o) => pend.includes(o)) && !isDone(marker, id);
  }
  return false;
}

/** Los pasos pendientes de un marcador, como nombres de máquina, en el orden de la tabla. */
function pendingSteps(marker) {
  return [...STEPS, CLOSE_STEP].filter((s) => isPending(marker, s.id)).map((s) => s.id);
}

/** El último cierre de los revisores, en milisegundos: `completedAt` guarda el de la primera vuelta. */
function reviewersClose(marker) {
  const t = ((marker && marker.stepTimings) || {}).reviewers || {};
  const cierre = Date.parse(t.lastCompletedAt || t.completedAt || '');
  return Number.isFinite(cierre) ? cierre : null;
}

// --- el modo de la corrida (`marker.workMode`, que escribe run-mode.js) -------------------------------------------------

/** `{ value, source: 'modo' }` con el tope del modo para `paso`, o null. */
function capOf(marker, paso) {
  const v = marker && marker.workMode && marker.workMode.topes ? marker.workMode.topes[paso] : undefined;
  return Number.isInteger(v) ? { value: v, source: 'modo' } : null;
}

/** ¿La corrida hace ese paso? Sin modo, sí. */
function has(marker, paso) {
  const wm = marker && marker.workMode;
  if (!wm || !Array.isArray(wm.pasos)) return true;
  return wm.pasos.includes(paso);
}

/**
 * Los controles de adentro de un paso: la casilla, su paso, si necesita historia y, si necesita otra casilla prendida,
 * cuál del mismo paso, escrita antes (`needsCheck`). Sin historia quedan la cobertura mínima, que mide lo tocado también
 * en el camino corto, la maqueta de la pantalla y las dos de «Guardar el cambio». `cuida`: cómo entra en un modo inventado
 * por la organización que no la escribe: prendida, salvo una casilla que afloje; en un modo con el id de uno de fábrica
 * entra como en ése (work-modes.js `completeMode`).
 * `lens`: la mirada de la revisión del plan que prende (`PLAN_LENSES` de review-policy.js). `onlyData`: el modo la guarda y
 * todavía no decide nada, así que no se muestra ni cuenta para subir o bajar de modo (hoy ninguna la lleva). `integration`:
 * prende una integración, no un control: no cuenta para subir o bajar de modo ni se dice como un control que falta.
 * `withoutStory`: la integración que entra prendida también en un modo sin historia; las demás, ahí, entran apagadas.
 * `everyFactory`: viene prendida en los cuatro modos de fábrica, sin nombrarla en cada uno.
 */
const MODE_CHECKS = Object.freeze([
  { id: 'story_review', name: 'segunda revisión de la historia', step: 'validate-story', needsStory: true, cuida: true },
  { id: 'ac_sin_cubrir', name: 'mirada: criterio sin cubrir', step: 'plan-review', lens: 'ac-sin-cubrir', cuida: true },
  { id: 'suposicion_falsa', name: 'mirada: suposición falsa', step: 'plan-review', lens: 'suposicion-falsa', cuida: true },
  { id: 'riesgo_sin_defensa', name: 'mirada: riesgo sin defensa', step: 'plan-review', lens: 'riesgo-sin-defensa', cuida: true },
  { id: 'prueba_que_falta', name: 'mirada: prueba que falta', step: 'plan-review', lens: 'prueba-que-falta', cuida: true },
  { id: 'demasiado_complicado', name: 'mirada: demasiado complicado', step: 'plan-review', lens: 'demasiado-complicado', cuida: true },
  // apagada no saca a la persona de lo delicado (producción, borrar datos, quién ve qué) ni de una pantalla: sólo deja que
  // un plan de rutina lo apruebe la revisión automática
  { id: 'by_person', name: 'lo aprueba una persona', step: 'approve-plan', cuida: true },
  { id: 'tests_first', name: 'pruebas antes del código', step: 'implement', needsStory: true, cuida: true },
  // en un paso que ningún modo apaga y sin pedir historia: también la pide un modo sin plan, y un arreglo sin historia
  { id: 'screen_mockup', name: 'maqueta aprobada de la pantalla', step: 'implement', everyFactory: true, cuida: true },
  { id: 'mutation', name: 'chequeo de mutantes', step: 'run-tests', needsStory: true, cuida: true },
  { id: 'coverage_min', name: 'un mínimo de código probado', step: 'run-tests', cuida: true },
  { id: 'criteria_matrix', name: 'matriz por criterio', step: 'live-check', needsStory: true, cuida: true },
  { id: 'tester_guide', name: 'guía para el tester', step: 'live-check', needsStory: true, cuida: true },
  { id: 'manual_check', name: 'prueba a mano por una persona', step: 'live-check', needsStory: true, needsCheck: 'tester_guide', cuida: true },
  // las dos de «Guardar el cambio» no piden historia: un modo sin historia también guarda, y también le llega un rojo
  { id: 'ci_fix', name: 'arreglar la verificación sola', step: 'prepare-commit', cuida: true },
  { id: 'final_summary', name: 'resumen con lo difícil de deshacer', step: 'prepare-commit', cuida: true },
  // si una de estas cuatro falla, el trabajo sigue y se cierra igual; lo que apaga la máquina sigue apagado
  { id: 'time_tracking', name: 'abrir el registro de horas', step: 'start', integration: true, withoutStory: true, cuida: true },
  { id: 'card_active', name: 'pasar la tarjeta a activa', step: 'start', integration: true, cuida: true },
  { id: 'close_notice', name: 'avisar el cierre', step: 'prepare-commit', integration: true, cuida: true },
  { id: 'status_comment', name: 'comentario con el estado en el pull request', step: 'prepare-commit', integration: true, cuida: true },
].map(Object.freeze));

const checkDef = (id) => MODE_CHECKS.find((c) => c.id === id);
/** Una casilla que no es de `MODE_CHECKS` es un error de quien llama, nunca un `false` callado. */
function exigirCasilla(casilla) {
  if (!checkDef(casilla)) throw new Error(`run-mode: «${casilla}» no es una casilla de MODE_CHECKS (${MODE_CHECKS.map((c) => c.id).join(', ')})`);
}

/**
 * ¿La corrida con el modo `wm` tiene el paso de una casilla? «Revisar el plan» corre adentro de «Aprobar el plan» y no
 * figura en `pasos`: apagado, su tope es `null`.
 */
function modeHasStep(wm, step) {
  if (!byId(step)) return !(wm.topes && wm.topes[step] === null);
  return !Array.isArray(wm.pasos) || wm.pasos.includes(step);
}

/**
 * ¿Corre la casilla en esta corrida? `true` o `false` con `workMode`; `null` sin él (el freno hace lo de hoy). Un
 * `workMode` sin `checks` (un marcador de antes), o con `checks` sin esa casilla o con un valor que no es booleano (un
 * marcador a medio escribir), cuenta como prendida y lo anota con `log`: ante la duda, cerrado. `log` es obligatorio,
 * porque dónde se anota lo decide quien llama (run-mode.js lo anota en `gates.log`).
 */
function checkOn(marker, casilla, { log } = {}) {
  if (typeof log !== 'function') throw new Error('run-facts: checkOn necesita `log`, la función que anota una casilla faltante');
  exigirCasilla(casilla);
  const wm = marker && marker.workMode;
  if (!wm) return null;
  const faltante = () => {
    log({ name: 'mode-checks-missing', status: 'warning', casilla, repo: marker.repoPath || null, modo: wm.id || null });
    return true;
  };
  if (!wm.checks || typeof wm.checks !== 'object' || Array.isArray(wm.checks)) return faltante();
  if (!modeHasStep(wm, checkDef(casilla).step)) return false;
  if (typeof wm.checks[casilla] !== 'boolean') return faltante();
  return wm.checks[casilla];
}

/**
 * ¿El modo pide `casilla`, una de un paso que ningún modo apaga? Siempre `true` o `false`, y `false` sólo si está escrita
 * apagada: sin modo, sin la casilla o con un modo que no se entiende, la pide. Con `{ mode }`, un modo del perfil o la
 * copia que guarda un registro: mira sólo ese objeto, sin disco ni registro. Con `{ marker }`, una corrida o un camino
 * corto con su `workMode`; `log` recibe la casilla que falta.
 */
function modeAsks(casilla, { mode, marker, log = () => {} } = {}) {
  exigirCasilla(casilla);
  if (marker !== undefined) return checkOn(marker, casilla, { log }) !== false;
  const step = mode && mode.steps && mode.steps[checkDef(casilla).step];
  return !(step && step.checks && step.checks[casilla] === false);
}

/** ¿El modo pide la maqueta si el cambio toca una pantalla? (`modeAsks`). Si la toca lo dice mockup.js `screenStory`. */
const asksMockup = (q) => modeAsks('screen_mockup', q);

module.exports = {
  SCHEME, STEPS, CLOSE_STEP, OLD_IDS, OLD_FLAG, byId, schemeOf, isDone, isPending, pendingSteps, reviewersClose,
  capOf, has, MODE_CHECKS, checkDef, exigirCasilla, checkOn, modeAsks, asksMockup,
};
