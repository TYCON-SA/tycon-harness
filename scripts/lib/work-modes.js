#!/usr/bin/env node
'use strict';
/**
 * work-modes.js — los modos de trabajo: qué pasos de la ejecución se hacen y, adentro de cada paso, qué controles corren.
 *
 * Qué es. Un modo es un dato del perfil del equipo: la sección `work_modes` de `team-repos.json`, un objeto
 * `{ <id>: <modo> }`. Sin la sección, o con la sección vacía, valen los cuatro de fábrica (`FACTORY_MODES`):
 * «Funcionalidad nueva» (el predeterminado), «Mejora», «Cambio chico» y «Urgencia». Un modo de la organización con el
 * id de uno de fábrica lo reemplaza; uno con otro id se suma. Un modo archivado no se ofrece, pero conserva su historial.
 *
 * La forma de un modo:
 *   { version: 1, id, name, default, archived, delegate, priority, offered_in?: ["local", "cloud"], story: «full» | «short» | «none»,
 *     steps: { <paso>: { on, checks: { <casilla>: <bool> }, max_rounds: 1..6, level, effort, actions } } }
 * `offered_in` dice dónde aparece el modo para elegir, y sólo eso: lo que el modo hace es lo mismo en los dos lados.
 * Los once pasos están siempre, también los fijos, para que la forma sea una sola. `level` es un nivel de
 * `models.js` (`LEVELS`), nunca el nombre de un modelo: el modo sobrevive a los cambios de modelos.
 *
 * Un modo escrito por otra versión del arnés sigue valiendo (`completeMode`). Lo que le falta entra con el valor del modo
 * de fábrica del mismo id; en un modo inventado por la organización, con el valor que cuida (`cuida` de cada paso y de
 * cada casilla, `CARE` para las demás claves). Lo que el modo no puede tener, porque le falta la historia, el paso o la
 * casilla que necesita, entra apagado. Lo que esta versión no conoce se ignora. `check` dice las dos cosas. Lo que conoce y
 * está mal escrito sigue siendo un problema. Adentro de `actions` no se completa ni se ignora nada: una opción mal escrita
 * ahí podría dejar de frenar sin que nadie lo note.
 *
 * Quién valida qué. `team-repos.js` sólo mira la forma de la sección (un objeto de objetos): con otra forma la descarta
 * entera y el archivo sigue valiendo. Cada modo lo valida este archivo: un modo roto queda afuera y los demás siguen.
 * El validador mira sólo las dependencias de la tabla de pasos de acá (`MODE_STEPS`, `MODE_CHECKS`), no el orden de
 * `steps.js`: el orden por modo lo resuelve la ejecución que hace correr un modo.
 *
 * Nada del arnés actúa según los modos todavía: los va a leer la ejecución cuando corra según un modo. Hasta entonces
 * los leen sus pruebas, esta línea de comandos y «Corrió con» (scripts/lib/ran-with.js), que sólo anota cuáles estaban
 * activos al arrancar una ejecución.
 *
 *   readModes({ tree, text }) → { all, active, default, defaultSource, problems, completed: [{ modo, ruta, valor }], ignored: [{ modo, ruta }] }
 *   completeMode(mode, { key }) → { mode, completed: [{ ruta, valor }], ignored: [{ ruta }], problems }
 *   validateMode(mode, { key }) → [<problema>, …], los del modo ya completado
 *   stepsOf(mode) → los ids de `steps.js` que corren en ese modo, en su orden
 *   priceLine(mode, o)  lo que cuesta el modo, en una frase (`conLaFila: false` calla «pasa primero en la fila»)
 *   offeredIn(mode, place, def) → ¿aparece para elegir en `place`?   placeNow() → `local` o `cloud`, donde corre esto
 *
 * Línea de comandos:
 *   node scripts/lib/work-modes.js check [--tree <carpeta>]   los modos activos, el predeterminado, lo completado, lo ignorado y los problemas
 *   node scripts/lib/work-modes.js list --json [--tree <carpeta>]   lo que devuelve readModes
 * Sale 0 sin problemas, 1 con problemas (un modo roto, sin predeterminado, la sección con otra forma, la capa pide una
 * versión del arnés que no conoce la sección) y 2 si la carpeta no existe o no se puede leer.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const PIPELINE_LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
// los pasos de la ejecución, de los datos de los pasos (sin dependencias), los mismos que lee la tabla del pipeline
const { steps: STEPS } = require(path.join(PIPELINE_LIB, 'steps.json'));
const { LEVELS } = require(path.join(PIPELINE_LIB, 'models.js'));

const VERSION = 1;
// `purpose`: para qué conviene el modo, en una frase (la leen el cuadro, la terminal de Codex y la página de los modos).
// Es opcional y no se completa: un modo de la organización sin la suya no toma la de fábrica. `offered_in` tampoco: los de
// fábrica no lo traen, y sin él un modo se ofrece en los dos lados
const MODE_KEYS = Object.freeze(['version', 'id', 'name', 'purpose', 'default', 'archived', 'delegate', 'priority', 'offered_in', 'story', 'steps']);
const SIN_COMPLETAR = Object.freeze(['steps', 'purpose']);
/** Los lados donde se puede ofrecer un modo, con su nombre. */
const PLACES = Object.freeze({ local: 'una computadora', cloud: 'la nube' });
const STEP_KEYS = Object.freeze(['on', 'checks', 'max_rounds', 'level', 'effort', 'actions']);
const STORY_VALUES = Object.freeze(['full', 'short', 'none']);
const EFFORTS = Object.freeze(['low', 'medium', 'high', 'max']);
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ID_MAX = 40;
const NAME_MAX = 40;
const ROUNDS_MIN = 1;
const ROUNDS_MAX = 6;
const DEFAULT_ID = 'new-feature';

/**
 * Los pasos de un modo, en el orden de la ejecución, sacados de los datos de los pasos (steps.json, `mode` y `modePart`). `runs`: los
 * pasos de `steps.js` que corren si éste está prendido (`plan-review` vive hoy adentro de `approve-plan`, así que no suma
 * uno propio). `core`: no se apaga. `needs`: el paso que tiene que estar prendido. `needsStory`: no se prende sin historia.
 * `cuida`: cómo entra en un modo de la organización que no lo escribe.
 */
const modeStep = (id, m, runs) => Object.freeze({ id, name: m.name, runs, ...(m.core ? { core: true } : {}), ...(m.needs ? { needs: m.needs } : {}),
  ...(m.needsStory ? { needsStory: true } : {}), cuida: m.cuida });
const MODE_STEPS = Object.freeze(STEPS.flatMap((s) => [...(s.modePart ? [modeStep(s.modePart.id, s.modePart, [])] : []),
  ...(s.mode ? [modeStep(s.id, s.mode, [s.id, ...(s.mode.alsoRuns || [])])] : [])]));
const STEP_IDS = Object.freeze(MODE_STEPS.map((s) => s.id));
/** Los pasos de control (`control` en los datos): los que revisan o prueban lo hecho. */
const CONTROL_STEPS = Object.freeze(STEPS.flatMap((s) => [s.modePart, s]).filter((s) => s && s.control).map((s) => s.id));
/** Las acciones extra de un paso: los dos momentos, el tope por momento, las claves de un renglón y la forma del nombre. */
const ACTION_MOMENTS = Object.freeze(['before', 'after']);
const ACTIONS_MAX = 5;
const ACTION_ROW_KEYS = Object.freeze(['action', 'stop_on_fail']);
const ACTION_REF_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Los controles de adentro de un paso (las casillas) viven con lo que lee una corrida, en run-facts.js: el freno
// que pregunta si una casilla corre los necesita sin subir hasta acá. Es el mismo objeto.
const { MODE_CHECKS } = require(path.join(PIPELINE_LIB, 'run-facts.js'));
const checksOfStep = (stepId) => MODE_CHECKS.filter((c) => c.step === stepId).map((c) => c.id);

const deepFreeze = (o) => {
  if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); }
  return o;
};

// las integraciones entran prendidas en un modo con historia, como en una ejecución sin modo; sin historia, sólo las horas
const integrationsOf = (story) => MODE_CHECKS.filter((c) => c.integration && (story !== 'none' || c.withoutStory)).map((c) => c.id);
/** Un modo de fábrica: `on` es la lista de pasos que no son del núcleo y van prendidos; `checks`, las casillas prendidas. */
function factoryMode({ id, name, purpose, isDefault = false, story, delegate, priority = false, on, checks, rounds = 3, tuned = {} }) {
  const steps = {};
  for (const s of MODE_STEPS) {
    const t = tuned[s.id] || {};
    steps[s.id] = {
      on: Boolean(s.core || on.includes(s.id)),
      checks: Object.fromEntries(checksOfStep(s.id).map((c) => [c, checks.includes(c) || integrationsOf(story).includes(c)])),
      max_rounds: rounds,
      level: t.level || 'balanced',
      effort: t.effort || 'medium',
      actions: { before: [], after: [] },
    };
  }
  return { version: VERSION, id, name, purpose, default: isDefault, archived: false, delegate, priority, story, steps };
}

const ALL_OPTIONAL_STEPS = MODE_STEPS.filter((s) => !s.core).map((s) => s.id);
// «Arreglar la verificación sola» va prendida en los cuatro de fábrica (decisión 342 del dueño): ninguno pierde el
// arreglo sin click de hoy. Sacar un modo de esta lista es apagarla en ese modo.
const CI_FIX_EN = Object.freeze(['new-feature', 'improvement', 'small-change', 'urgent']);
const conCiFix = (id, checks) => (CI_FIX_EN.includes(id) ? [...checks, 'ci_fix'] : checks);
/** Los cuatro de fábrica, en el orden en que se ofrecen. `new-feature` es el de más controles y el predeterminado. Ninguno delega. */
const FACTORY_MODES = deepFreeze([
  factoryMode({
    id: 'new-feature', name: 'Funcionalidad nueva', purpose: 'Para algo nuevo que va a usar alguien.', isDefault: true, story: 'full', delegate: false,
    on: ALL_OPTIONAL_STEPS,
    checks: conCiFix('new-feature', ['story_review', 'suposicion_falsa', 'demasiado_complicado', 'tests_first', 'mutation', 'criteria_matrix', 'tester_guide', 'final_summary']),
    tuned: { 'plan-review': { level: 'strong', effort: 'high' }, 'adversarial-pass': { level: 'max', effort: 'high' } },
  }),
  factoryMode({
    id: 'improvement', name: 'Mejora', purpose: 'Para mejorar algo que ya existe y ya se usa.', story: 'short', delegate: false,
    on: ['validate-story', 'plan', 'approve-plan', 'reviewers'],
    checks: conCiFix('improvement', ['by_person', 'tests_first', 'mutation', 'final_summary']),
  }),
  factoryMode({ id: 'small-change', name: 'Cambio chico', purpose: 'Para un arreglo chico que no necesita historia.', story: 'none', delegate: false, on: [], checks: conCiFix('small-change', ['final_summary']) }),
  factoryMode({ id: 'urgent', name: 'Urgencia', purpose: 'Para algo roto que no puede esperar: pasa primero.', story: 'none', delegate: false, priority: true, on: [], checks: conCiFix('urgent', []), rounds: 1 }),
]);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const show = (v) => JSON.stringify(v);
const isComment = (k) => k.startsWith('__');
const clone = (o) => JSON.parse(JSON.stringify(o));

/** Lo que vale cada clave que un modo inventado por la organización no escribe. El `id` es su clave en la sección, y el nombre, el id. */
const CARE = deepFreeze({
  mode: { version: VERSION, default: false, archived: false, delegate: false, priority: false, story: 'full' },
  step: { max_rounds: 3, level: 'balanced', effort: 'medium', actions: { before: [], after: [] } },
});

/**
 * Lo que vale una casilla que no escribe un modo con el id de uno de fábrica: lo de ese modo. Quién aprueba el plan y qué
 * miradas lo revisan dependen de «Revisar el plan», que la organización pudo cambiar: sin revisión aprueba una persona, y
 * con una que fábrica no trae corren las miradas del modo predeterminado.
 */
function factoryCheck(factory, c, reviewsPlan) {
  if (c.id === 'by_person') return !reviewsPlan;
  const from = c.lens && !factory.steps[c.step].on ? FACTORY_MODES[0] : factory;
  return from.steps[c.step].checks[c.id];
}

/**
 * Una copia de `mode` con lo que le falta, lo que se completó, lo que esta versión no conoce y los problemas que quedan.
 * Un paso que falta entero es un solo renglón. Lo que no se conoce queda en la copia: la puede leer una versión que sí.
 */
function completeMode(mode, { key } = {}) {
  const completed = [];
  const ignored = [];
  if (!isObject(mode)) return { mode, completed, ignored, problems: problemsOf(mode, { key }) };
  const out = clone(mode);
  const id = key === undefined ? out.id : key;
  const factory = FACTORY_MODES.find((m) => m.id === id);
  const fill = (o, k, ruta, valor, list = completed) => {
    if (o[k] !== undefined || valor === undefined) return;
    o[k] = clone(valor);
    list.push({ ruta, valor: o[k] });
  };
  const ignore = (o, known, at) => { for (const k of Object.keys(o)) if (!known.includes(k)) ignored.push({ ruta: `${at}${k}` }); };

  ignore(out, MODE_KEYS, '');
  const base = factory || { ...CARE.mode, id, name: id };
  for (const k of MODE_KEYS) if (!SIN_COMPLETAR.includes(k)) fill(out, k, k, base[k]);
  if (out.steps === undefined) out.steps = {};
  if (isObject(out.steps)) {
    ignore(out.steps, STEP_IDS, 'steps.');
    const noStory = (x) => Boolean(x.needsStory) && out.story === 'none';
    for (const s of MODE_STEPS) {
      const at = `steps.${s.id}`;
      const whole = out.steps[s.id] === undefined;
      if (whole) out.steps[s.id] = {};
      const step = out.steps[s.id];
      if (!isObject(step)) continue;
      const list = whole ? [] : completed;
      const from = factory && factory.steps[s.id];
      // `needs` nombra un paso anterior de la lista, que ya está completo
      const can = s.core || !(noStory(s) || (s.needs && !(isObject(out.steps[s.needs]) && out.steps[s.needs].on === true)));
      fill(step, 'on', `${at}.on`, can && (from ? from.on : s.cuida), list);
      ignore(step, STEP_KEYS, `${at}.`);
      for (const k of STEP_KEYS) if (k !== 'checks') fill(step, k, `${at}.${k}`, (from || CARE.step)[k], list);
      if (step.checks === undefined) step.checks = {};
      if (isObject(step.checks)) {
        ignore(step.checks, MODE_CHECKS.map((c) => c.id), `${at}.checks.`);
        for (const c of MODE_CHECKS.filter((x) => x.step === s.id)) {
          const canCheck = step.on === true && !noStory(c) && (!c.integration || integrationsOf(out.story).includes(c.id)) && (!c.needsCheck || step.checks[c.needsCheck] === true);
          fill(step.checks, c.id, `${at}.checks.${c.id}`, canCheck && (factory ? factoryCheck(factory, c, isObject(out.steps['plan-review']) && out.steps['plan-review'].on === true) : c.cuida), list);
        }
      }
      if (whole) completed.push({ ruta: at, valor: step });
    }
  }
  return { mode: out, completed, ignored, problems: problemsOf(out, { key }) };
}

const validateMode = (mode, o) => completeMode(mode, o).problems;

/** Dónde va un paso o una casilla que esta versión conoce; `null` si no lo conoce. */
function placeOf(name) {
  if (STEP_IDS.includes(name)) return `steps.${name}`;
  const c = MODE_CHECKS.find((x) => x.id === name);
  return c ? `steps.${c.step}.checks.${name}` : null;
}

/**
 * Los problemas de un modo ya completado; `[]` si está bien. `key` es su clave en la sección (sin ella, no se compara con
 * el id). Cada problema es un texto que nombra el modo, la clave y el valor.
 */
function problemsOf(mode, { key } = {}) {
  const label = `modo «${key || (isObject(mode) && typeof mode.id === 'string' ? mode.id : '?')}»`;
  const out = [];
  const add = (where, message) => out.push(`${label}: ${where ? `${where}: ` : ''}${message}`);
  if (!isObject(mode)) { add('', `tiene que ser un objeto (es ${show(mode)})`); return out; }
  // un paso o una casilla que se conoce, escrito en otro lugar, está mal escrito: no es de una versión más nueva
  const misplaced = (o, known, at) => {
    for (const k of Object.keys(o)) if (!known.includes(k) && placeOf(k)) add(`${at}${k}`, `no va acá: su lugar es ${placeOf(k)}`);
  };

  misplaced(mode, MODE_KEYS, '');
  if (mode.version !== VERSION) add('version', `tiene que ser ${VERSION} (es ${show(mode.version)})`);
  if (typeof mode.id !== 'string' || !ID_RE.test(mode.id) || mode.id.length > ID_MAX) add('id', `tiene que ser minúsculas, números y guiones, hasta ${ID_MAX} letras (es ${show(mode.id)})`);
  else if (key !== undefined && mode.id !== key) add('id', `tiene que ser igual a su clave en la sección, «${key}» (es ${show(mode.id)})`);
  if (typeof mode.name !== 'string' || !mode.name.trim() || [...mode.name.normalize('NFC')].length > NAME_MAX) add('name', `tiene que ser un texto no vacío de hasta ${NAME_MAX} letras (es ${show(mode.name)})`);
  for (const k of ['default', 'archived', 'delegate', 'priority']) {
    if (typeof mode[k] !== 'boolean') add(k, `tiene que ser true o false (es ${show(mode[k])})`);
  }
  if (!STORY_VALUES.includes(mode.story)) add('story', `tiene que ser ${STORY_VALUES.join(', ')} (es ${show(mode.story)})`);
  const where = mode.offered_in;
  if (Array.isArray(where) && !where.length) add('offered_in', 'la lista está vacía: para que no se ofrezca en ningún lado, archivalo');
  else if (where !== undefined && !(Array.isArray(where) && where.every((p, i) => Object.keys(PLACES).includes(p) && where.indexOf(p) === i))) {
    add('offered_in', `tiene que ser una lista con "local", "cloud" o los dos, sin repetir (es ${show(where)})`);
  }

  if (!isObject(mode.steps)) { add('steps', `tiene que ser un objeto con los ${STEP_IDS.length} pasos (es ${show(mode.steps)})`); return out; }
  const before = out.length;
  misplaced(mode.steps, STEP_IDS, 'steps.');
  for (const s of MODE_STEPS) {
    const at = `steps.${s.id}`;
    const step = mode.steps[s.id];
    if (!isObject(step)) { add(at, `tiene que ser un objeto con ${STEP_KEYS.join(', ')} (es ${show(step)})`); continue; }
    misplaced(step, STEP_KEYS, `${at}.`);
    if (typeof step.on !== 'boolean') add(`${at}.on`, `tiene que ser true o false (es ${show(step.on)})`);
    if (!(Number.isInteger(step.max_rounds) && step.max_rounds >= ROUNDS_MIN && step.max_rounds <= ROUNDS_MAX)) {
      add(`${at}.max_rounds`, `tiene que ser un entero de ${ROUNDS_MIN} a ${ROUNDS_MAX} (es ${show(step.max_rounds)})`);
    }
    if (!LEVELS.includes(step.level)) add(`${at}.level`, `tiene que ser ${LEVELS.join(', ')} (es ${show(step.level)})`);
    if (!EFFORTS.includes(step.effort)) add(`${at}.effort`, `tiene que ser ${EFFORTS.join(', ')} (es ${show(step.effort)})`);
    if (!isObject(step.checks)) { add(`${at}.checks`, `tiene que ser un objeto de casillas (es ${show(step.checks)})`); continue; }
    const own = checksOfStep(s.id);
    misplaced(step.checks, MODE_CHECKS.map((c) => c.id), `${at}.checks.`);
    for (const k of STEP_KEYS) if (k in step.checks) add(`${at}.checks.${k}`, `no va acá: su lugar es ${at}.${k}`);
    for (const { id: c } of MODE_CHECKS) {
      if (step.checks[c] === undefined) continue;
      // una casilla de otro paso se conoce y está mal puesta: no es una de una versión más nueva
      if (!own.includes(c)) add(`${at}.checks.${c}`, own.length ? `no es una casilla de este paso (las suyas: ${own.join(', ')})` : 'este paso no tiene casillas');
      else if (typeof step.checks[c] !== 'boolean') add(`${at}.checks.${c}`, `tiene que ser true o false (es ${show(step.checks[c])})`);
    }
  }
  for (const s of MODE_STEPS) if (isObject(mode.steps[s.id])) actionProblems(s.id, mode.steps[s.id], add);
  // las dependencias se miran sólo sobre una forma sana: con un paso mal escrito, el problema ya está dicho
  if (out.length > before) return out;
  out.push(...dependencyProblems(mode, label));
  return out;
}

/**
 * Los problemas de las acciones extra de un paso: `{ before: [...], after: [...] }`, cada renglón
 * `{ action: "<paquete>/<id>", stop_on_fail?: true|false }`, sin repetidas ni más de ACTIONS_MAX por momento. Van en
 * cualquier paso; las de uno apagado quedan puestas y corren cuando se prende. No mira si el paquete está instalado: eso
 * depende de la máquina y se mide al correr.
 */
function actionProblems(stepId, { actions }, add) {
  const at = `steps.${stepId}.actions`;
  if (!isObject(actions)) { add(at, `tiene que ser un objeto con ${ACTION_MOMENTS.join(' y ')} (es ${show(actions)})`); return; }
  for (const k of Object.keys(actions)) if (!ACTION_MOMENTS.includes(k)) add(`${at}.${k}`, `clave desconocida (vale ${show(actions[k])})`);
  for (const momento of ACTION_MOMENTS) {
    const lista = actions[momento];
    const where = `${at}.${momento}`;
    if (lista === undefined) { add(where, 'falta'); continue; }
    if (!Array.isArray(lista)) { add(where, `tiene que ser una lista de acciones (es ${show(lista)})`); continue; }
    if (lista.length > ACTIONS_MAX) add(where, `hasta ${ACTIONS_MAX} acciones por momento (son ${lista.length})`);
    const vistas = new Set();
    lista.forEach((row, i) => {
      const w = `${where}[${i}]`;
      if (!isObject(row)) { add(w, `tiene que ser un objeto con action y, si hace falta, stop_on_fail (es ${show(row)})`); return; }
      for (const k of Object.keys(row)) if (!ACTION_ROW_KEYS.includes(k)) add(`${w}.${k}`, `clave desconocida (vale ${show(row[k])})`);
      if (typeof row.action !== 'string' || !ACTION_REF_RE.test(row.action)) {
        add(`${w}.action`, `tiene que ser el nombre <paquete>/<id> de una acción, en minúsculas con guiones (es ${show(row.action)})`);
      } else if (vistas.has(row.action)) add(where, `la acción «${row.action}» está repetida en el mismo momento`);
      else vistas.add(row.action);
      if (row.stop_on_fail !== undefined && typeof row.stop_on_fail !== 'boolean') add(`${w}.stop_on_fail`, `tiene que ser true o false (es ${show(row.stop_on_fail)})`);
    });
  }
}

/**
 * Los pasos y las casillas prendidos que necesitan algo apagado, los pasos del núcleo apagados, y un plan que nadie
 * miraría: revisado sin ninguna mirada, o sin revisar y sin una persona que lo apruebe.
 */
function dependencyProblems(mode, label) {
  const out = [];
  const on = (id) => mode.steps[id].on === true;
  const noStory = mode.story === 'none';
  for (const s of MODE_STEPS) {
    if (s.core && !on(s.id)) out.push(`${label}: steps.${s.id}.on: el paso «${s.id}» es del núcleo: no se apaga`);
    if (!on(s.id)) continue;
    if (s.needs && !on(s.needs)) out.push(`${label}: steps.${s.id}.on: el paso «${s.id}» está prendido y necesita «${s.needs}», que está apagado`);
    if (s.needsStory && noStory) out.push(`${label}: steps.${s.id}.on: el paso «${s.id}» está prendido en un modo sin historia (story: "none"): revisa la historia`);
  }
  for (const c of MODE_CHECKS) {
    if (mode.steps[c.step].checks[c.id] !== true) continue;
    if (c.needsStory && noStory) out.push(`${label}: steps.${c.step}.checks.${c.id}: la casilla «${c.id}» está prendida en un modo sin historia (story: "none"): necesita una historia`);
    if (!on(c.step)) out.push(`${label}: steps.${c.step}.checks.${c.id}: la casilla «${c.id}» está prendida y su paso «${c.step}» está apagado: no correría`);
    if (c.needsCheck) {
      const otra = MODE_CHECKS.find((x) => x.id === c.needsCheck);
      if (mode.steps[otra.step].checks[otra.id] !== true) {
        out.push(`${label}: steps.${c.step}.checks.${c.id}: la casilla «${c.id}» está prendida y necesita «${otra.id}» (${otra.name}), que está apagada`);
      }
    }
  }
  const lenses = MODE_CHECKS.filter((c) => c.lens);
  if (on('plan-review') && !lenses.some((c) => mode.steps[c.step].checks[c.id] === true)) {
    out.push(`${label}: steps.plan-review.checks: «Revisar el plan» sin ninguna mirada no revisa nada: prendé al menos una (${lenses.map((c) => c.id).join(', ')})`);
  }
  if (on('approve-plan') && !on('plan-review') && mode.steps['approve-plan'].checks.by_person !== true) {
    out.push(`${label}: steps.approve-plan.checks.by_person: la revisión automática no puede aprobar un plan que el modo no revisa: prendé «Revisar el plan» (steps.plan-review.on) o «lo aprueba una persona» (by_person)`);
  }
  return out;
}

/** Los ids de `steps.js` que corren en este modo, en el orden de `STEPS`. `findings` corre si corre alguna revisión. */
function stepsOf(mode) {
  const running = new Set();
  for (const s of MODE_STEPS) if (mode && mode.steps && mode.steps[s.id] && mode.steps[s.id].on === true) s.runs.forEach((r) => running.add(r));
  return STEPS.map((s) => s.id).filter((id) => running.has(id));
}

/**
 * Lo que cuesta un modo ya completado, en una frase: «9 pasos · no trae Revisar el plan, Revisión a fondo ni Probar en
 * vivo». Un modo con prioridad lo dice primero.
 */
function priceLine(mode, { conLaFila = true } = {}) {
  const missing = MODE_STEPS.filter((s) => CONTROL_STEPS.includes(s.id) && mode.steps[s.id].on !== true).map((s) => s.name);
  const last = missing.length - 1;
  const not = last > 0 ? `${missing.slice(0, last).join(', ')} ni ${missing[last]}` : missing[0];
  return [...(mode.priority && conLaFila ? ['pasa primero en la fila'] : []), `${stepsOf(mode).length} pasos`, ...(not ? [`no trae ${not}`] : [])].join(' · ');
}

/**
 * ¿El modo aparece para elegir en `place`? `def`, el predeterminado que rige (`readModes().default`), siempre: ningún lado se
 * queda sin modos. Lo pregunta sólo quien ofrece modos; los pasos de una ejecución, los frenos y el portón no, y por eso la
 * marca no cambia qué hace un modo.
 */
const isSame = (a, b) => a.id === b.id && a.source === b.source;
const offeredIn = (mode, place, def) => isSame(mode, def) || !mode.offered_in || mode.offered_in.includes(place);
/**
 * Dónde corre esto: la nube de Claude es Linux con su variable, las dos cosas; todo lo demás es una computadora, también
 * la CI. En una Mac o en Windows la variable la puede poner cualquier comando. `PLATFORM` la cambian sólo las pruebas.
 */
const placeNow = () => (module.exports.PLATFORM === 'linux' && process.env.CLAUDE_CODE_REMOTE === 'true' ? 'cloud' : 'local');

const withSource = (mode, source) => ({ ...clone(mode), source });
const factoryResult = (problems) => {
  const all = FACTORY_MODES.map((m) => withSource(m, 'factory'));
  return { all, active: all, default: all.find((m) => m.id === DEFAULT_ID), defaultSource: 'factory', problems, completed: [], ignored: [] };
};

/** La sección `work_modes` del `team-repos.json` de `tree`, leída con el lector del arnés. */
function readSection(tree, given) {
  let text = given;
  if (text === undefined) {
    try { text = fs.readFileSync(path.join(tree, 'team-repos.json'), 'utf8'); } catch (e) {
      if (e && e.code === 'ENOENT') return { section: undefined, problems: [] };
      return { section: undefined, problems: [`team-repos.json no se pudo leer (${e.code || e.message}): quedan los cuatro de fábrica`] };
    }
  }
  // el que lee el perfil es el del arnés: nunca se ejecuta código de la carpeta del perfil
  const TR = require('./team-repos.js');
  const r = TR.parse(text.replace(/^﻿/, ''));
  if (!r.ok) {
    const why = r.problems.map((p) => `${p.path || 'el archivo'}: ${p.message}`).join('; ');
    return { section: undefined, problems: [`team-repos.json no se pudo leer (${why}): quedan los cuatro de fábrica`] };
  }
  const sp = r.sectionProblems && r.sectionProblems.work_modes;
  if (sp && sp.length) {
    return { section: undefined, problems: sp.map((p) => `team-repos.json: ${p.path}: ${p.message}: la sección no se usa, quedan los cuatro de fábrica`) };
  }
  return { section: r.data.work_modes, problems: [] };
}

/**
 * Los modos de la organización de `tree` (por defecto, el árbol de este arnés): `all` con los archivados, `active` sin
 * ellos, el predeterminado y los problemas. Nunca tira y nunca deja a la organización sin modos ni sin predeterminado.
 * `text`: el contenido de un `team-repos.json` que todavía no está en ninguna carpeta; se lee igual que el archivo.
 */
function readModes({ tree = ROOT, text } = {}) {
  const { section, problems } = readSection(tree, text);
  if (!isObject(section) || !Object.keys(section).some((k) => !isComment(k))) return factoryResult(problems);

  const completed = [];
  const ignored = [];
  const byId = new Map(FACTORY_MODES.map((m) => [m.id, withSource(m, 'factory')]));
  for (const [key, mode] of Object.entries(section)) {
    if (isComment(key)) continue;
    const { problems: ps, ...r } = completeMode(mode, { key });
    if (ps.length) {
      const kept = byId.has(key) && byId.get(key).source === 'factory' ? ' (queda el de fábrica)' : '';
      problems.push(`modo «${key}» no se usa${kept}: ${ps.map((p) => p.replace(/^modo «[^»]*»: /, '')).join('; ')}`);
      continue;
    }
    byId.set(key, withSource(r.mode, 'organization'));
    completed.push(...r.completed.map((c) => ({ modo: key, ...c })));
    ignored.push(...r.ignored.map((c) => ({ modo: key, ...c })));
  }

  // un nombre repetido entre los activos confundiría a quien elige: el segundo queda afuera. Se comparan sin mayúsculas,
  // con los espacios juntados y cada letra en la misma forma (una «é» de un carácter y una «e» con la tilde aparte son
  // la misma). Si el que queda afuera reemplazaba a uno de fábrica, vuelve el de fábrica, como con un modo inválido, sólo
  // si su nombre no lo usa ningún otro modo activo: no desplaza a uno que vale.
  const nameKey = (name) => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
  const factoryById = new Map(FACTORY_MODES.map((m) => [m.id, m]));
  const all = [];
  const names = new Map();
  for (const m of byId.values()) {
    let mode = m;
    const n = nameKey(mode.name);
    if (!mode.archived && names.has(n)) {
      const factory = mode.source === 'organization' ? factoryById.get(mode.id) : null;
      const usado = (k) => names.has(k) || [...byId.values()].some((x) => x !== m && !x.archived && nameKey(x.name) === k);
      const back = Boolean(factory) && !usado(nameKey(factory.name));
      problems.push(`modo «${mode.id}» no se usa${back ? ' (queda el de fábrica)' : ''}: se llama igual que «${names.get(n)}» («${mode.name}»); los nombres de los modos activos no se repiten`);
      if (!back) continue;
      mode = withSource(factory, 'factory');
    }
    if (!mode.archived) names.set(nameKey(mode.name), mode.id);
    all.push(mode);
  }

  // lo que se completó o se ignoró se dice sólo de los modos que quedaron
  const kept = ({ modo }) => all.some((m) => m.id === modo && m.source === 'organization');
  const seen = { completed: completed.filter(kept), ignored: ignored.filter(kept) };

  let active = all.filter((m) => !m.archived);
  if (!active.length) {
    problems.push(`todos los modos están archivados: queda «${DEFAULT_ID}» de fábrica para que la organización tenga uno`);
    active = [withSource(FACTORY_MODES[0], 'factory')];
  }
  for (const m of all) if (m.archived && m.default) problems.push(`el predeterminado «${m.id}» está archivado`);
  const defaults = active.filter((m) => m.default);
  if (defaults.length === 1) return { all, active, default: defaults[0], defaultSource: defaults[0].source, problems, ...seen };
  problems.push(defaults.length
    ? `hay ${defaults.length} modos predeterminados (${defaults.map((m) => `«${m.id}»`).join(', ')}): tiene que haber uno solo`
    : 'ningún modo activo es el predeterminado');
  problems.push(`el predeterminado es «${DEFAULT_ID}» de fábrica, el de más controles`);
  return { all, active, default: withSource(FACTORY_MODES[0], 'factory'), defaultSource: 'fallback', problems, ...seen };
}

// ── la línea de comandos ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * La versión del arnés que pide la capa de `tree`: en el repo del perfil, `requires.harness` de `team-layer.json`
 * («>= AAAA.MM.DD.N»); en un árbol instalado, `requires` de `.tycon-team.json`. `null` sin ninguno de los dos.
 */
function layerRequires(tree) {
  const read = (name) => {
    try { return { json: JSON.parse(fs.readFileSync(path.join(tree, name), 'utf8').replace(/^﻿/, '')) }; } catch (e) {
      return e && e.code === 'ENOENT' ? null : { error: `${name} no se pudo leer (${e.code || e.message.split('\n')[0]})` };
    }
  };
  const layer = read('team-layer.json');
  if (layer) {
    if (layer.error) return { error: layer.error };
    const raw = isObject(layer.json) && isObject(layer.json.requires) ? layer.json.requires.harness : undefined;
    const m = /^>=\s*(\S+)$/.exec(String(raw || '').trim());
    return m ? { version: m[1], from: 'team-layer.json' } : { error: `team-layer.json no dice qué versión pide (requires.harness es ${show(raw)})` };
  }
  const installed = read('.tycon-team.json');
  if (installed) {
    if (installed.error) return { error: installed.error };
    const v = isObject(installed.json) ? installed.json.requires : undefined;
    return typeof v === 'string' && v.trim() ? { version: v.trim(), from: '.tycon-team.json' } : { error: `.tycon-team.json no dice qué versión pide (requires es ${show(v)})` };
  }
  return null;
}

/** Si la capa pide una versión del arnés que no conoce la sección: una máquina vieja rechazaría la capa entera. */
function versionProblems(tree) {
  let doc;
  try { doc = JSON.parse(fs.readFileSync(path.join(tree, 'team-repos.json'), 'utf8').replace(/^﻿/, '')); } catch (_) { return []; }
  if (!isObject(doc) || doc.work_modes === undefined) return [];
  const req = layerRequires(tree);
  if (!req) return [];
  if (req.error) return [req.error];
  const ORG = require('./org-config.js');
  if (ORG.versionAtLeast(req.version, ORG.WORK_MODES_SINCE)) return [];
  return [`la capa pide el arnés ${req.version} (${req.from}) y work_modes lo conoce desde ${ORG.WORK_MODES_SINCE}: una máquina con un arnés anterior rechazaría la capa entera; subí la versión que pide la capa`];
}

/** Un valor completado para quien mantiene: prendido o apagado (de un paso entero, si corre), o el valor tal cual. */
function sayValue(valor) {
  const v = isObject(valor) && 'on' in valor ? valor.on : valor;
  return typeof v === 'boolean' ? (v ? 'prendido' : 'apagado') : show(v);
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const at = rest.indexOf('--tree');
  const tree = at >= 0 ? rest[at + 1] : ROOT;
  if (!['check', 'list'].includes(cmd) || (at >= 0 && !tree)) {
    process.stderr.write('uso: node scripts/lib/work-modes.js check [--tree <carpeta>] | list --json [--tree <carpeta>]\n');
    return 2;
  }
  try {
    if (!fs.statSync(tree).isDirectory()) throw new Error('no es una carpeta');
    fs.readdirSync(tree);
  } catch (e) {
    process.stderr.write(`work-modes: no puedo leer la carpeta ${tree} (${e.code || e.message})\n`);
    return 2;
  }
  const r = readModes({ tree: path.resolve(tree) });
  if (cmd === 'list') {
    process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
    // imprime lo que devuelve readModes, y sale como check: también con la versión que pide la capa, que dice en el
    // error porque no es parte de los modos
    const version = versionProblems(tree);
    for (const p of version) process.stderr.write(`work-modes: ${p}\n`);
    return r.problems.length || version.length ? 1 : 0;
  }
  const problems = [...r.problems, ...versionProblems(tree)];
  const lines = [`modos de trabajo de ${path.resolve(tree)}:`];
  const places = (m) => Object.keys(PLACES).filter((p) => offeredIn(m, p, r.default));
  for (const m of r.active) {
    const only = places(m).length === 1 ? `, sólo en ${PLACES[places(m)[0]]}` : '';
    lines.push(`  ${isSame(m, r.default) ? '★' : '·'} ${m.id} — ${m.name} (${m.source === 'factory' ? 'de fábrica' : 'de la organización'})${only}`);
  }
  lines.push(`  predeterminado: ${r.default.id}${r.defaultSource === 'fallback' ? ' (de fábrica, porque el de la organización no vale)' : ''}`);
  if ((r.default.offered_in || []).length === 1) lines.push(`  el predeterminado se ofrece siempre en los dos lados: la marca «offered_in» de «${r.default.id}» no rige mientras lo sea`);
  for (const c of r.completed) lines.push(`  el modo «${c.modo}» no tiene «${c.ruta}»: vale ${sayValue(c.valor)} hasta que el perfil lo escriba`);
  for (const c of r.ignored) lines.push(`  el modo «${c.modo}» trae «${c.ruta}», que esta versión no conoce: lo ignoro`);
  if (problems.length) {
    lines.push(`${problems.length} problema(s):`);
    for (const p of problems) lines.push(`  ✖ ${p}`);
  } else lines.push('sin problemas');
  // las claves y los valores los escribe el perfil: un renglón es uno solo, y sin `##` ni `::`, con que una compilación
  // recibe órdenes de lo que se imprime
  const seguro = (l) => l.replace(/[\r\n\p{Zl}\p{Zp}]+/gu, ' ').replace(/#{2,}/g, '#').replace(/:{2,}/g, ':');
  process.stdout.write(`${lines.map(seguro).join('\n')}\n`);
  return problems.length ? 1 : 0;
}

module.exports = {
  PLACES, offeredIn, placeNow, PLATFORM: process.platform,
  VERSION, MODE_KEYS, STEP_KEYS, STORY_VALUES, EFFORTS, MODE_STEPS, MODE_CHECKS, STEP_IDS, FACTORY_MODES, DEFAULT_ID,
  CONTROL_STEPS, ACTION_MOMENTS, ACTIONS_MAX,
  completeMode, validateMode, readModes, stepsOf, priceLine, layerRequires,
};

if (require.main === module) process.exitCode = main(process.argv.slice(2));
