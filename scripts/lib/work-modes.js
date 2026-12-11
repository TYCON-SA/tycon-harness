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
 * La forma de un modo (exactamente estas claves):
 *   { version: 1, id, name, default, archived, delegate, priority, story: «full» | «short» | «none»,
 *     steps: { <paso>: { on, checks: { <casilla>: <bool> }, max_rounds: 1..6, level, effort } } }
 * Los once pasos están siempre, también los fijos, para que la forma sea una sola. `level` es un nivel de
 * `models.js` (`LEVELS`), nunca el nombre de un modelo: el modo sobrevive a los cambios de modelos.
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
 *   readModes({ tree }) → { all, active, default, defaultSource, problems }
 *   validateMode(mode, { key }) → [<problema>, …]
 *   stepsOf(mode) → los ids de `steps.js` que corren en ese modo, en su orden
 *
 * Línea de comandos:
 *   node scripts/lib/work-modes.js check [--tree <carpeta>]   los modos activos, el predeterminado y los problemas
 *   node scripts/lib/work-modes.js list --json [--tree <carpeta>]   lo que devuelve readModes
 * Sale 0 sin problemas, 1 con problemas (un modo roto, sin predeterminado, la sección con otra forma, la capa pide una
 * versión del arnés que no conoce la sección) y 2 si la carpeta no existe o no se puede leer.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const PIPELINE_LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const { STEPS } = require(path.join(PIPELINE_LIB, 'steps.js'));
const { LEVELS } = require(path.join(PIPELINE_LIB, 'models.js'));

const VERSION = 1;
const MODE_KEYS = Object.freeze(['version', 'id', 'name', 'default', 'archived', 'delegate', 'priority', 'story', 'steps']);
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
 * Los pasos de un modo, en el orden de la ejecución. `runs`: los pasos de `steps.js` que corren si éste está prendido
 * (`plan-review` vive hoy adentro de `approve-plan`, así que no suma uno propio). `core`: no se apaga. `needs`: el paso
 * que tiene que estar prendido. `needsStory`: no se prende en un modo sin historia.
 */
const MODE_STEPS = Object.freeze([
  { id: 'start', name: 'Arranque', runs: ['start'], core: true },
  { id: 'validate-story', name: 'Revisar la historia', runs: ['validate-story'], needsStory: true },
  { id: 'plan', name: 'Armar el plan', runs: ['plan'] },
  { id: 'plan-review', name: 'Revisar el plan', runs: [], needs: 'plan' },
  { id: 'approve-plan', name: 'Aprobar el plan', runs: ['approve-plan'], needs: 'plan' },
  { id: 'implement', name: 'Programar', runs: ['implement'], core: true },
  { id: 'run-tests', name: 'Correr las pruebas de lo tocado', runs: ['run-tests'], core: true },
  { id: 'reviewers', name: 'Revisores automáticos', runs: ['reviewers', 'findings'] },
  { id: 'adversarial-pass', name: 'Revisión a fondo', runs: ['adversarial-pass', 'findings'] },
  { id: 'live-check', name: 'Probar en vivo', runs: ['live-check'] },
  { id: 'prepare-commit', name: 'Guardar el cambio', runs: ['prepare-commit'], core: true },
].map(Object.freeze));
const STEP_IDS = Object.freeze(MODE_STEPS.map((s) => s.id));
/**
 * Los pasos de control: los que revisan o prueban lo hecho. No llevan acciones extra antes ni después: una acción ahí
 * podría tocar lo que el control mide.
 */
const CONTROL_STEPS = Object.freeze(['validate-story', 'plan-review', 'run-tests', 'reviewers', 'adversarial-pass', 'live-check']);
/** Las acciones extra de un paso: los dos momentos, el tope por momento, las claves de un renglón y la forma del nombre. */
const ACTION_MOMENTS = Object.freeze(['before', 'after']);
const ACTIONS_MAX = 5;
const ACTION_ROW_KEYS = Object.freeze(['action', 'stop_on_fail']);
const ACTION_REF_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
/**
 * Las acciones extra del arnés (`harness/<id>`): las integraciones de hoy, cada una con su único momento. Su código no es
 * de un paquete: deciden si la parte de hoy corre (lib/extra-actions.js las sirve a la corrida). Un modo sin historia no
 * las lleva: el camino corto no tiene esas partes.
 */
const HARNESS_PACK = 'harness';
const HARNESS_ACTIONS = Object.freeze([
  { id: 'time-tracking-start', name: 'Abrir el registro de horas', moment: { step: 'start', when: 'after' } },
  { id: 'work-item-activate', name: 'Pasar la tarjeta a activa', moment: { step: 'start', when: 'after' } },
  { id: 'notify-run-closed', name: 'Avisar el cierre de la ejecución', moment: { step: 'prepare-commit', when: 'after' } },
].map((a) => Object.freeze({ ...a, moment: Object.freeze(a.moment) })));
/** Las claves que un modo puede llevar o no: sin ellas vale su valor por omisión (un modo guardado antes sigue válido). */
const OPTIONAL_MODE_KEYS = Object.freeze(['status_comment']);

/**
 * Los controles de adentro de un paso: la casilla, su paso, si necesita historia y, si necesita otra casilla prendida,
 * cuál (`needsCheck`). Sin historia sólo queda la cobertura mínima, que mide lo tocado también en el camino corto.
 */
const MODE_CHECKS = Object.freeze([
  { id: 'story_review', name: 'revisión adversarial de la historia', step: 'validate-story', needsStory: true },
  { id: 'tests_first', name: 'pruebas antes del código', step: 'implement', needsStory: true },
  { id: 'mutation', name: 'chequeo de mutantes', step: 'run-tests', needsStory: true },
  { id: 'coverage_min', name: 'cobertura mínima que frena', step: 'run-tests' },
  { id: 'criteria_matrix', name: 'matriz por criterio', step: 'live-check', needsStory: true },
  { id: 'tester_guide', name: 'guía para el tester', step: 'live-check', needsStory: true },
  { id: 'manual_check', name: 'prueba a mano por una persona', step: 'live-check', needsStory: true, needsCheck: 'tester_guide' },
].map(Object.freeze));
const checksOfStep = (stepId) => MODE_CHECKS.filter((c) => c.step === stepId).map((c) => c.id);

const deepFreeze = (o) => {
  if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); }
  return o;
};

/** Un modo de fábrica: `on` es la lista de pasos que no son del núcleo y van prendidos; `checks`, las casillas prendidas. */
function factoryMode({ id, name, isDefault = false, story, delegate, priority = false, on, checks, rounds = 3, tuned = {}, harness = false }) {
  const steps = {};
  for (const s of MODE_STEPS) {
    const t = tuned[s.id] || {};
    steps[s.id] = {
      on: Boolean(s.core || on.includes(s.id)),
      checks: Object.fromEntries(checksOfStep(s.id).map((c) => [c, checks.includes(c)])),
      max_rounds: rounds,
      level: t.level || 'balanced',
      effort: t.effort || 'medium',
      actions: { before: [], after: [] },
    };
  }
  // las integraciones de hoy, en su momento y sin «frena si falla»: el recorrido de siempre
  if (harness) {
    for (const a of HARNESS_ACTIONS) steps[a.moment.step].actions[a.moment.when].push({ action: `${HARNESS_PACK}/${a.id}`, stop_on_fail: false });
  }
  return { version: VERSION, id, name, default: isDefault, archived: false, delegate, priority, story, steps, status_comment: harness };
}

const ALL_OPTIONAL_STEPS = MODE_STEPS.filter((s) => !s.core).map((s) => s.id);
/** Los cuatro de fábrica, en el orden en que se ofrecen. `new-feature` es el de más controles y el predeterminado. */
const FACTORY_MODES = deepFreeze([
  factoryMode({
    id: 'new-feature', name: 'Funcionalidad nueva', isDefault: true, story: 'full', delegate: true,
    on: ALL_OPTIONAL_STEPS,
    checks: ['story_review', 'tests_first', 'mutation', 'criteria_matrix', 'tester_guide'],
    tuned: { 'plan-review': { level: 'strong', effort: 'high' }, 'adversarial-pass': { level: 'max', effort: 'high' } },
    harness: true,
  }),
  factoryMode({
    id: 'improvement', name: 'Mejora', story: 'short', delegate: true,
    on: ['validate-story', 'plan', 'approve-plan', 'reviewers'],
    checks: ['tests_first', 'mutation'],
    harness: true,
  }),
  factoryMode({ id: 'small-change', name: 'Cambio chico', story: 'none', delegate: false, on: [], checks: [] }),
  factoryMode({ id: 'urgent', name: 'Urgencia', story: 'none', delegate: false, priority: true, on: [], checks: [], rounds: 1 }),
]);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const show = (v) => JSON.stringify(v);
const isComment = (k) => k.startsWith('__');

/**
 * Los problemas de un modo; `[]` si está bien. `key` es su clave en la sección (sin ella, no se compara con el id).
 * Cada problema es un texto que nombra el modo, la clave y el valor: nada se ignora en silencio.
 */
function validateMode(mode, { key } = {}) {
  const label = `modo «${key || (isObject(mode) && typeof mode.id === 'string' ? mode.id : '?')}»`;
  const out = [];
  const add = (where, message) => out.push(`${label}: ${where ? `${where}: ` : ''}${message}`);
  if (!isObject(mode)) { add('', `tiene que ser un objeto (es ${show(mode)})`); return out; }

  for (const k of Object.keys(mode)) if (!MODE_KEYS.includes(k) && !OPTIONAL_MODE_KEYS.includes(k)) add(k, `clave desconocida (vale ${show(mode[k])})`);
  for (const k of MODE_KEYS) if (mode[k] === undefined) add(k, 'falta');
  if (mode.status_comment !== undefined) {
    if (typeof mode.status_comment !== 'boolean') add('status_comment', `tiene que ser true o false (es ${show(mode.status_comment)})`);
    else if (mode.status_comment === true && mode.story === 'none') add('status_comment', 'el camino corto no escribe comentario vivo (story: "none")');
  }

  if (mode.version !== undefined && mode.version !== VERSION) add('version', `tiene que ser ${VERSION} (es ${show(mode.version)})`);
  if (mode.id !== undefined) {
    if (typeof mode.id !== 'string' || !ID_RE.test(mode.id) || mode.id.length > ID_MAX) add('id', `tiene que ser minúsculas, números y guiones, hasta ${ID_MAX} letras (es ${show(mode.id)})`);
    else if (key !== undefined && mode.id !== key) add('id', `tiene que ser igual a su clave en la sección, «${key}» (es ${show(mode.id)})`);
  }
  if (mode.name !== undefined && (typeof mode.name !== 'string' || !mode.name.trim() || [...mode.name.normalize('NFC')].length > NAME_MAX)) add('name', `tiene que ser un texto no vacío de hasta ${NAME_MAX} letras (es ${show(mode.name)})`);
  for (const k of ['default', 'archived', 'delegate', 'priority']) {
    if (mode[k] !== undefined && typeof mode[k] !== 'boolean') add(k, `tiene que ser true o false (es ${show(mode[k])})`);
  }
  if (mode.story !== undefined && !STORY_VALUES.includes(mode.story)) add('story', `tiene que ser ${STORY_VALUES.join(', ')} (es ${show(mode.story)})`);

  if (mode.steps === undefined) return out;
  if (!isObject(mode.steps)) { add('steps', `tiene que ser un objeto con los ${STEP_IDS.length} pasos (es ${show(mode.steps)})`); return out; }
  const before = out.length;
  for (const k of Object.keys(mode.steps)) if (!STEP_IDS.includes(k)) add(`steps.${k}`, `paso desconocido (vale ${show(mode.steps[k])})`);
  for (const s of MODE_STEPS) {
    const at = `steps.${s.id}`;
    const step = mode.steps[s.id];
    if (step === undefined) { add(at, 'falta'); continue; }
    if (!isObject(step)) { add(at, `tiene que ser un objeto con ${STEP_KEYS.join(', ')} (es ${show(step)})`); continue; }
    for (const k of Object.keys(step)) if (!STEP_KEYS.includes(k)) add(`${at}.${k}`, `clave desconocida (vale ${show(step[k])})`);
    for (const k of STEP_KEYS) if (step[k] === undefined) add(`${at}.${k}`, 'falta');
    if (step.on !== undefined && typeof step.on !== 'boolean') add(`${at}.on`, `tiene que ser true o false (es ${show(step.on)})`);
    if (step.max_rounds !== undefined && !(Number.isInteger(step.max_rounds) && step.max_rounds >= ROUNDS_MIN && step.max_rounds <= ROUNDS_MAX)) {
      add(`${at}.max_rounds`, `tiene que ser un entero de ${ROUNDS_MIN} a ${ROUNDS_MAX} (es ${show(step.max_rounds)})`);
    }
    if (step.level !== undefined && !LEVELS.includes(step.level)) add(`${at}.level`, `tiene que ser ${LEVELS.join(', ')} (es ${show(step.level)})`);
    if (step.effort !== undefined && !EFFORTS.includes(step.effort)) add(`${at}.effort`, `tiene que ser ${EFFORTS.join(', ')} (es ${show(step.effort)})`);
    if (step.checks === undefined) continue;
    if (!isObject(step.checks)) { add(`${at}.checks`, `tiene que ser un objeto de casillas (es ${show(step.checks)})`); continue; }
    const own = checksOfStep(s.id);
    for (const c of Object.keys(step.checks)) {
      if (!own.includes(c)) add(`${at}.checks.${c}`, own.length ? `no es una casilla de este paso (las suyas: ${own.join(', ')})` : 'este paso no tiene casillas');
      else if (typeof step.checks[c] !== 'boolean') add(`${at}.checks.${c}`, `tiene que ser true o false (es ${show(step.checks[c])})`);
    }
    for (const c of own) if (step.checks[c] === undefined) add(`${at}.checks.${c}`, 'falta');
  }
  for (const s of MODE_STEPS) {
    const step = mode.steps[s.id];
    if (isObject(step) && step.actions !== undefined) actionProblems(s.id, step.actions, add, { noStory: mode.story === 'none' });
  }
  // las dependencias se miran sólo sobre una forma sana: con un paso mal escrito, el problema ya está dicho
  if (out.length > before) return out;
  out.push(...dependencyProblems(mode, label));
  return out;
}

/**
 * Los problemas de las acciones extra de un paso: `{ before: [...], after: [...] }`, cada renglón
 * `{ action: "<paquete>/<id>", stop_on_fail?: true|false }`, sin repetidas ni más de ACTIONS_MAX por momento, y ninguna
 * en un paso de control. No mira si el paquete está instalado: eso depende de la máquina y se mide al correr.
 */
function actionProblems(stepId, actions, add, { noStory = false } = {}) {
  const at = `steps.${stepId}.actions`;
  if (!isObject(actions)) { add(at, `tiene que ser un objeto con ${ACTION_MOMENTS.join(' y ')} (es ${show(actions)})`); return; }
  for (const k of Object.keys(actions)) if (!ACTION_MOMENTS.includes(k)) add(`${at}.${k}`, `clave desconocida (vale ${show(actions[k])})`);
  let alguna = false;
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
      alguna = true;
      for (const k of Object.keys(row)) if (!ACTION_ROW_KEYS.includes(k)) add(`${w}.${k}`, `clave desconocida (vale ${show(row[k])})`);
      if (typeof row.action !== 'string' || !ACTION_REF_RE.test(row.action)) {
        add(`${w}.action`, `tiene que ser el nombre <paquete>/<id> de una acción, en minúsculas con guiones (es ${show(row.action)})`);
      } else if (vistas.has(row.action)) add(where, `la acción «${row.action}» está repetida en el mismo momento`);
      else {
        vistas.add(row.action);
        const delArnes = harnessProblem(row.action, stepId, momento, noStory);
        if (delArnes) add(`${w}.action`, delArnes);
      }
      if (row.stop_on_fail !== undefined && typeof row.stop_on_fail !== 'boolean') add(`${w}.stop_on_fail`, `tiene que ser true o false (es ${show(row.stop_on_fail)})`);
    });
  }
  if (alguna && CONTROL_STEPS.includes(stepId)) add(at, `${stepId}: es un paso de control: no lleva acciones extra`);
}

/**
 * Lo que está mal de un renglón `harness/<id>` en un paso y un momento, o null (también para una de un paquete): que no
 * sea una acción del arnés, que esté fuera de su único momento, o que esté en un modo sin historia. No mira si está
 * disponible: eso depende de la organización y de la máquina, y se mide al correr.
 */
function harnessProblem(ref, stepId, momento, noStory) {
  const [pack, id] = String(ref).split('/');
  if (pack !== HARNESS_PACK) return null;
  const a = HARNESS_ACTIONS.find((x) => x.id === id);
  if (!a) return `${ref}: no es una acción del arnés (las del arnés: ${HARNESS_ACTIONS.map((x) => `${HARNESS_PACK}/${x.id}`).join(', ')})`;
  if (a.moment.step !== stepId || a.moment.when !== momento) {
    const paso = MODE_STEPS.find((s) => s.id === a.moment.step).name;
    return `${ref}: va sólo ${a.moment.when === 'after' ? 'después' : 'antes'} ${paso === 'Arranque' ? 'del Arranque' : `de ${paso}`}`;
  }
  if (noStory) return `${ref}: el camino corto no tiene esa parte (story: "none")`;
  return null;
}

/** La casilla del comentario vivo de un modo: la suya, o sin ella `true` con historia y `false` sin historia. */
function statusCommentOf(mode) {
  if (mode && typeof mode.status_comment === 'boolean') return mode.status_comment;
  return Boolean(mode && mode.story !== 'none');
}

/** Los pasos y las casillas prendidos que necesitan algo apagado, y los pasos del núcleo apagados. */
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
  return out;
}

/** Los ids de `steps.js` que corren en este modo, en el orden de `STEPS`. `findings` corre si corre alguna revisión. */
function stepsOf(mode) {
  const running = new Set();
  for (const s of MODE_STEPS) if (mode && mode.steps && mode.steps[s.id] && mode.steps[s.id].on === true) s.runs.forEach((r) => running.add(r));
  return STEPS.map((s) => s.id).filter((id) => running.has(id));
}

const clone = (o) => JSON.parse(JSON.stringify(o));
const withSource = (mode, source) => ({ ...clone(mode), source });
const factoryResult = (problems) => {
  const all = FACTORY_MODES.map((m) => withSource(m, 'factory'));
  return { all, active: all, default: all.find((m) => m.id === DEFAULT_ID), defaultSource: 'factory', problems };
};

/** La sección `work_modes` del `team-repos.json` de `tree`, leída con el lector del arnés. */
function readSection(tree) {
  const file = path.join(tree, 'team-repos.json');
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e && e.code === 'ENOENT') return { section: undefined, problems: [] };
    return { section: undefined, problems: [`team-repos.json no se pudo leer (${e.code || e.message}): quedan los cuatro de fábrica`] };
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
 */
function readModes({ tree = ROOT } = {}) {
  const { section, problems } = readSection(tree);
  if (!isObject(section) || !Object.keys(section).some((k) => !isComment(k))) return factoryResult(problems);

  const byId = new Map(FACTORY_MODES.map((m) => [m.id, withSource(m, 'factory')]));
  for (const [key, mode] of Object.entries(section)) {
    if (isComment(key)) continue;
    const ps = validateMode(mode, { key });
    if (ps.length) {
      const kept = byId.has(key) && byId.get(key).source === 'factory' ? ' (queda el de fábrica)' : '';
      problems.push(`modo «${key}» no se usa${kept}: ${ps.map((p) => p.replace(/^modo «[^»]*»: /, '')).join('; ')}`);
      continue;
    }
    byId.set(key, withSource(mode, 'organization'));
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

  let active = all.filter((m) => !m.archived);
  if (!active.length) {
    problems.push(`todos los modos están archivados: queda «${DEFAULT_ID}» de fábrica para que la organización tenga uno`);
    active = [withSource(FACTORY_MODES[0], 'factory')];
  }
  for (const m of all) if (m.archived && m.default) problems.push(`el predeterminado «${m.id}» está archivado`);
  const defaults = active.filter((m) => m.default);
  if (defaults.length === 1) return { all, active, default: defaults[0], defaultSource: defaults[0].source, problems };
  problems.push(defaults.length
    ? `hay ${defaults.length} modos predeterminados (${defaults.map((m) => `«${m.id}»`).join(', ')}): tiene que haber uno solo`
    : 'ningún modo activo es el predeterminado');
  problems.push(`el predeterminado es «${DEFAULT_ID}» de fábrica, el de más controles`);
  return { all, active, default: withSource(FACTORY_MODES[0], 'factory'), defaultSource: 'fallback', problems };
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
  for (const m of r.active) lines.push(`  ${m.id === r.default.id && m.source === r.default.source ? '★' : '·'} ${m.id} — ${m.name} (${m.source === 'factory' ? 'de fábrica' : 'de la organización'})`);
  lines.push(`  predeterminado: ${r.default.id}${r.defaultSource === 'fallback' ? ' (de fábrica, porque el de la organización no vale)' : ''}`);
  if (problems.length) {
    lines.push(`${problems.length} problema(s):`);
    for (const p of problems) lines.push(`  ✖ ${p}`);
  } else lines.push('sin problemas');
  process.stdout.write(`${lines.join('\n')}\n`);
  return problems.length ? 1 : 0;
}

module.exports = {
  VERSION, MODE_KEYS, STEP_KEYS, STORY_VALUES, EFFORTS, MODE_STEPS, MODE_CHECKS, STEP_IDS, FACTORY_MODES, DEFAULT_ID,
  CONTROL_STEPS, ACTION_MOMENTS, ACTIONS_MAX, HARNESS_PACK, HARNESS_ACTIONS, OPTIONAL_MODE_KEYS,
  validateMode, readModes, stepsOf, layerRequires, statusCommentOf,
};

if (require.main === module) process.exitCode = main(process.argv.slice(2));
