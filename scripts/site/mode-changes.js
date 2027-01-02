'use strict';
/**
 * mode-changes.js — un cambio de un modo de trabajo hecho en la página «Modos de trabajo»: lo pasa a la sección
 * `work_modes` de team-repos.json y dice en palabras qué cambia. Lo usa Configuración (tabs/config.js), que es quien
 * revisa y propone; acá no se lee ni se escribe ningún archivo.
 *
 * Se escribe sobre la sección tal como está en el archivo, y sólo lo que cambió: los comentarios, los modos rotos y las
 * claves que esta versión no conoce quedan igual, y lo que la organización no tocó sigue mejorando con el arnés.
 *
 * Lo que el lector completa depende de qué está prendido: en «Mejora», escribir sólo que se revisa el plan sacaría a la
 * persona que lo aprueba. Por eso, después de escribir, se vuelve a leer el modo y se escribe también cada dato que no
 * quedó como se ve en la página.
 *
 * Un cambio puede además tocar el modo entero: `archived` (deja de ofrecerse, no se borra); `default: true` (el que lo era
 * deja de serlo en el mismo cambio); `factory: true` (vuelve a lo de fábrica, y conserva si es el predeterminado y si está
 * archivado); `copy_of` (un modo nuevo copiado de otro: se escribe entero, con un id que sale de su nombre, y no depende
 * más del otro).
 *
 *   applyEdits(section, edits)            { section } o { problems: [<texto>] }; `edits`: { <modo>: { name, purpose, priority, steps,
 *                                         archived, default, factory, copy_of } }
 *   describe(before, after, lang, added)  { lines, removes, names }: las frases, primero las que sacan un control (`removes` dice
 *                                         cuántas); `added`: los controles que suman las reglas a cada modo si toca algo delicado
 *   conflictInWords(conflict, doc, lang)  un valor que cambiaron dos personas: { what, mine, theirs }
 *   newProblems(before, after)            lo que el cambio agrega y el lector de los modos no marca: ningún modo con Revisores,
 *                                         el predeterminado que rige archivado, o un plan que se revisa y no se aprueba (esa
 *                                         revisión no correría)
 *   editable(section, mode)               ¿este modo de la lista se puede cambiar desde la página?
 *   restorable(section, id)               ¿volver este modo a lo de fábrica cambia algo?
 */
const WM = require('../lib/work-modes.js');
const { slug } = require('../lib/work-rules.js');
const TX = require('./texts.js');

const PURPOSE_MAX = 160;
const ID_MAX = 40;
const MODE_FIELDS = ['name', 'purpose', 'priority'];
// lo que toca al modo entero, con el valor que se acepta: el predeterminado no se destilda, se elige otro
const WHOLE = { archived: (v) => typeof v === 'boolean', default: (v) => v === true, factory: (v) => v === true, copy_of: (v) => typeof v === 'string' };
const STEP_FIELDS = ['on', 'max_rounds', 'level', 'effort'];
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => isObject(o) && Object.prototype.hasOwnProperty.call(o, k);
const copy = (v) => JSON.parse(JSON.stringify(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const at = (o, keys) => keys.reduce((x, k) => (own(x, k) ? x[k] : undefined), o);
const factory = (id) => WM.FACTORY_MODES.find((m) => m.id === id);
const M = (key, values) => TX.t('es', key, values);

/** Los datos de un modo que esta versión conoce, cada uno con su ruta: los del modo y, por paso, los suyos y sus casillas. */
const PATHS = [...WM.MODE_KEYS.filter((k) => k !== 'steps').map((k) => [k]),
  ...WM.STEP_IDS.flatMap((id) => [...STEP_FIELDS, 'actions'].map((k) => ['steps', id, k])),
  ...WM.MODE_CHECKS.map((c) => ['steps', c.step, 'checks', c.id])];

function put(o, keys, value) {
  let x = o;
  for (const k of keys.slice(0, -1)) { if (!own(x, k)) x[k] = {}; x = x[k]; }
  x[keys[keys.length - 1]] = copy(value);
}

/**
 * Lo que trae un pedido y la página no sabe cambiar (la historia, un paso inventado), o null. `section`, la de ahora: el
 * «para qué» de un modo copiado puede ser tan largo como el del otro, que en el archivo no tiene tope.
 */
function unknownField(edit, section) {
  if (!isObject(edit) || (own(edit, 'steps') && !isObject(edit.steps))) return '?';
  const rest = Object.keys(edit).find((k) => k !== 'steps' && !MODE_FIELDS.includes(k) && !(own(WHOLE, k) && WHOLE[k](edit[k])));
  if (rest) return rest;
  if (own(edit, 'name') && typeof edit.name !== 'string') return 'name';
  const inherited = () => String(at(section, [edit.copy_of, 'purpose']) || '').trim();
  if (own(edit, 'purpose') && (typeof edit.purpose !== 'string' || ([...edit.purpose].length > PURPOSE_MAX && edit.purpose !== inherited()))) return 'purpose';
  for (const [id, step] of Object.entries(edit.steps || {})) {
    if (!WM.STEP_IDS.includes(id) || !isObject(step) || (own(step, 'checks') && !isObject(step.checks))) return id;
    const odd = Object.keys(step).find((k) => k !== 'checks' && !STEP_FIELDS.includes(k))
      || Object.keys(step.checks || {}).find((c) => !WM.MODE_CHECKS.some((x) => x.id === c && x.step === id));
    if (odd) return `${id}.${odd}`;
  }
  return null;
}

/** De un paso apagado, sus casillas no se escriben: se sacan, y el lector las da por apagadas. Sus acciones quedan puestas. */
const goesOff = (seen, [first, id, field]) => first === 'steps' && seen.steps[id].on !== true && field === 'checks';

/** El modo como se ve en la página: el de ahora con lo tocado encima. Un paso apagado no lleva casillas; sus acciones quedan para cuando se prenda. */
function asSeen(current, edit) {
  const out = copy(current);
  for (const k of [...MODE_FIELDS, 'default', 'archived']) if (own(edit, k)) out[k] = edit[k];
  for (const [id, step] of Object.entries(edit.steps || {})) {
    for (const k of STEP_FIELDS) if (own(step, k)) out.steps[id][k] = step[k];
    Object.assign(out.steps[id].checks, step.checks);
  }
  for (const id of WM.STEP_IDS.filter((x) => out.steps[x].on !== true)) {
    for (const c of WM.MODE_CHECKS) if (c.step === id) out.steps[id].checks[c.id] = false;
  }
  return out;
}

/** El id de un modo nuevo, sacado de su nombre: ninguno de la sección, tampoco uno roto o archivado, ni de fábrica. */
function freshId(section, name) {
  const cut = (n) => slug(name).slice(0, n).replace(/-$/, '') || 'mode';
  let id = cut(ID_MAX);
  for (let n = 2; id in section || factory(id); n += 1) id = `${cut(ID_MAX - `-${n}`.length)}-${n}`;
  return id;
}

/** Los pedidos con lo que arrastra elegir un predeterminado: los que hoy lo son dejan de serlo. */
function withOneDefault(section, edits) {
  if (!Object.values(edits).some((e) => e.default === true)) return edits;
  const out = { ...edits };
  for (const id of new Set([...WM.FACTORY_MODES.map((m) => m.id), ...Object.keys(section)])) {
    const read = own(section, id) ? WM.completeMode(section[id], { key: id }) : null;
    // de uno de fábrica mal escrito a mano vale el de fábrica: si es el predeterminado, primero hay que arreglarlo
    const mode = read && !read.problems.length ? read.mode : factory(id);
    if (mode && mode.default && !(own(edits, id) && edits[id].default)) out[id] = { ...out[id], default: false };
  }
  return out;
}

function applyEdits(section, edits) {
  if ((section !== undefined && !isObject(section)) || !isObject(edits) || !Object.keys(edits).length) return { problems: [M('config.modosSinCambio')] };
  const was = section === undefined ? {} : section;
  const problems = Object.entries(edits).map(([modo, edit]) => ({ modo, dato: unknownField(edit, was) })).filter((x) => x.dato).map((x) => M('config.modoDatoRaro', x));
  if (problems.length) return { problems };
  const out = copy(was);
  for (const [key, edit] of Object.entries(withOneDefault(was, edits))) {
    const isNew = own(edit, 'copy_of');
    const id = isNew ? edit.copy_of : key;
    const original = factory(id);
    const written = own(was, id) ? WM.completeMode(was[id], { key: id }) : null;
    if ((written ? written.problems.length : !original) || (edit.factory && !original)) { problems.push(M('config.modoNoSeEdita', { modo: id })); continue; }
    const current = written ? written.mode : original;
    const start = edit.factory ? { ...original, default: current.default, archived: current.archived } : current;
    const seen = asSeen(isNew ? { ...start, default: false, archived: false } : start, edit);
    // lo pedido sobre un paso que mientras tanto se apagó no entra callado
    const dropped = PATHS.find((p) => at(edit, p) !== undefined && !same(at(edit, p), at(seen, p)));
    if (dropped) { problems.push(M('config.modoNoQueda', { modo: id, dato: dropped.join('.') })); continue; }
    if (seen.default && seen.archived) { problems.push(M('config.modoPredeterminadoArchivado', { modo: seen.name })); continue; }
    if (isNew) {
      // las notas del archivo hablan del otro modo: no se copian. El id no se escribe: es su clave
      out[freshId(out, seen.name)] = JSON.parse(JSON.stringify({ ...seen, id: undefined }), (k, v) => (k.startsWith('__') ? undefined : v));
      continue;
    }
    if (same(seen, edit.factory ? original : current)) { if (edit.factory) delete out[id]; continue; }
    const raw = own(out, id) && !edit.factory ? out[id] : {};
    // escribir un dato puede cambiar lo que el lector completa en otro: se vuelve a leer hasta que dé lo que se ve
    const pending = () => { const read = WM.completeMode(raw, { key: id }).mode; return PATHS.filter((p) => !same(at(read, p), at(seen, p))); };
    let missing = pending();
    for (let round = 0; missing.length && round <= PATHS.length; round += 1) {
      for (const p of missing) if (goesOff(seen, p)) delete (at(raw, p.slice(0, -1)) || {})[p[p.length - 1]]; else put(raw, p, at(seen, p));
      missing = pending();
    }
    if (missing.length) { problems.push(M('config.modoNoQueda', { modo: id, dato: missing[0].join('.') })); continue; }
    out[id] = raw;
  }
  return problems.length ? { problems } : { section: out };
}

/** Un modo de la lista de la página se cambia si es el del archivo, o el de fábrica sin nada escrito con su id. */
const editable = (section, mode) => mode.key === mode.id && (mode.source === 'organization' || !own(section, mode.id));

/** ¿Hay algo que perder al volver a lo de fábrica? Uno propio no tiene a qué volver; ser el predeterminado o estar archivado no se pierde. */
function restorable(section, id) {
  if (!own(section, id) || !factory(id)) return false;
  const { mode, ignored, problems } = WM.completeMode(section[id], { key: id });
  return !problems.length && (ignored.length > 0 || PATHS.some((p) => !['default', 'archived'].includes(p[0]) && !same(at(mode, p), at(factory(id), p))));
}

const modesOf = (doc) => WM.readModes({ text: JSON.stringify(isObject(doc) ? doc : {}) });
function newProblems(before, after) {
  const [was, is] = [before, after].map(modesOf);
  const reviewed = (r) => r.active.some((m) => m.steps.reviewers.on === true);
  // si el archivo no dice ninguno rige el de fábrica, que tampoco puede quedar archivado
  const hidden = (r) => r.all.some((m) => m.archived && m.id === r.default.id);
  const idle = (m) => m.steps['plan-review'].on === true && m.steps['approve-plan'].on !== true;
  return [...(reviewed(was) && !reviewed(is) ? [M('config.modosSinRevisores')] : []),
    ...(hidden(is) && !hidden(was) ? [M('config.modoPredeterminadoArchivado', { modo: is.default.name })] : []),
    ...is.active.filter((m) => idle(m) && !was.active.some((x) => x.id === m.id && idle(x))).map((m) => M('config.modosSinAprobar', { modo: m.name }))];
}

// ── en palabras ──

/** Un texto de la página adentro de una frase: sin la mayúscula del principio. */
const inside = (text) => text.charAt(0).toLowerCase() + text.slice(1);

/** Qué es un dato de un modo y cómo se dice un valor suyo, con los nombres de la página. `builtIn`: hay uno de fábrica atrás. */
function inWords(path, lang, builtIn = false) {
  const T = (k, v) => TX.t(lang, k, v);
  const named = (k, v) => (TX.TEXTOS[k] ? T(k, v) : null);
  const raw = (v) => (v === undefined ? T('pantalla.sacado') : isObject(v) ? T('editorModos.conCambios') : String(v));
  const either = (yes, no) => (v) => (v === true ? T(yes) : v === false ? T(no) : raw(v));
  const [first, id, field, check] = path;
  // lo que falta entero en el archivo (un modo, sus pasos, un paso, sus casillas, o una sección sin ningún modo) es lo de fábrica,
  // salvo en un modo propio, que no tiene
  const whole = (v) => (builtIn && (v === undefined || same(v, {})) ? T('editorModos.comoDeFabrica') : raw(v));
  if (first === undefined || (first === 'steps' && !id)) return { what: T('editorModos.elModo'), say: whole };
  if (first === 'name') return { what: T('editorModos.nombre'), say: (v) => (v === undefined ? raw(v) : `«${v}»`) };
  if (first === 'purpose') return { what: T('editorModos.paraQue'), say: (v) => (v ? `«${v}»` : T('editorModos.vacio')) };
  if (first === 'story') return { what: T('editorModos.historia'), say: (v) => named(`editorModos.historia.${v}`) || raw(v) };
  const flag = { priority: 'pasaPrimero', default: 'predeterminado', archived: 'archivado', delegate: 'delega' }[first];
  if (flag) return { what: T(`editorModos.${flag}`), say: either('modos.si', 'modos.no') };
  const step = first === 'steps' && id ? named(`paso.${id}`) || id : null;
  if (!step) return { what: path.join('.'), say: raw };
  if (!field) return { what: step, say: whole };
  if (field === 'checks' && !check) return { what: `${step}: ${inside(T('editorModos.casillas'))}`, say: whole };
  if (field === 'on') return { what: step, say: either('editorModos.valor.prendido', 'editorModos.valor.apagado') };
  if (check === 'by_person') return { what: T('editorModos.quienAprueba'), say: either('editorModos.aprueba.persona', 'editorModos.aprueba.revision') };
  if (field === 'checks' && check) return { what: `${step}: ${inside(named(`editorModos.casilla.${check}`) || check)}`, say: either('editorModos.si', 'editorModos.no') };
  if (field === 'max_rounds') return { what: `${step}: ${T('editorModos.vueltas')}`, say: raw };
  if (field === 'level') return { what: `${step}: ${T('editorModos.nivelDe')}`, say: (v) => named(`pantalla.nivel.${v}`) || raw(v) };
  if (field === 'effort') return { what: `${step}: ${T('editorModos.esfuerzoDe')}`, say: (v) => named(`editorModos.esfuerzo.${v}`) || raw(v) };
  return { what: `${step}: ${T('editorModos.accionesDe')}`, say: raw };
}

/** ¿El paso `id` controla el cambio? Los que revisan o prueban, y la aprobación del plan. */
const controls = (id) => id === 'approve-plan' || WM.CONTROL_STEPS.includes(id);

/** ¿Este cambio saca un control? Un paso que revisa o la aprobación del plan que se apagan, o una casilla de un paso que sigue. */
function isRemoval([, id, field, check], was, is) {
  if (was !== true || is !== false) return false;
  if (field === 'on') return controls(id);
  // las casillas de «Arranque» y de «Preparar el pull request» avisan y arman el pedido: no controlan el cambio
  return Boolean(check) && !['start', 'prepare-commit'].includes(id);
}

/** Qué se pierde al apagar el paso `id`, en una frase; si una regla lo vuelve a sumar en lo delicado, también se dice. */
function loss(id, mode, added, T) {
  const deep = mode.steps['adversarial-pass'].on === true;
  const text = id === 'reviewers' && deep ? T('editorModos.pierde.reviewersConFondo', { paso: T('paso.adversarial-pass') }) : T(`editorModos.pierde.${id}`);
  // la regla que pide una persona para el plan trae también su revisión (plan-review.js, `sumaRevision`)
  const back = id === 'plan-review' ? added.includes('human-plan') && mode.steps['approve-plan'].on === true
    : added.includes(id) || (id === 'reviewers' && !deep && added.includes('adversarial-pass'));
  return back ? T('editorModos.salvoDelicado', { frase: text }) : `${text}.`;
}

/** Las frases de lo que cambia en los modos entre dos archivos ya leídos: lo que de verdad cambia, no lo que se escribió. */
function describe(before, after, lang, added = {}) {
  const T = (k, v) => TX.t(lang, k, v);
  const [then, now] = [before, after].map(modesOf);
  const old = new Map(then.all.map((m) => [m.id, m]));
  const removes = [];
  const others = [];
  const names = new Set();
  const stepNames = (ids) => ids.map((id) => T(`paso.${id}`)).join(', ');
  // las acciones que el paso `id` de `mode` lleva: corren si está prendido; si no, quedan guardadas
  const tellActions = (mode, id, name) => {
    const key = mode.steps[id].on === true ? 'editorModos.cambioCorreAccion' : 'editorModos.cambioGuardaAccion';
    for (const a of Object.values(mode.steps[id].actions).flat()) others.push(T(key, { modo: name, accion: a.action, que: T(`paso.${id}`) }));
  };
  // lo que esta versión no conoce y las notas del archivo: se van sólo al volver un modo a lo de fábrica
  const notes = (doc, id) => WM.completeMode(at(doc, ['work_modes', id]), { key: id }).ignored.length;
  // sin un predeterminado que valga en el archivo rige el de fábrica: con el mismo id, puede no ser el de la organización
  const spare = (r) => r.defaultSource === 'fallback';
  if (then.default.id !== now.default.id || spare(then) !== spare(now)) {
    const called = (r) => (then.default.id === now.default.id && spare(r) ? `${r.default.name}, ${T('editorModos.comoDeFabrica')}` : r.default.name);
    names.add(now.default.name);
    const lacks = WM.STEP_IDS.filter((id) => controls(id) && then.default.steps[id].on === true && now.default.steps[id].on !== true);
    const line = T('editorModos.cambioPredeterminado', { antes: called(then), ahora: called(now) });
    if (lacks.length) removes.push(T('editorModos.cambioPredeterminadoSin', { frase: line, pasos: stepNames(lacks) })); else others.push(line);
  }
  for (const mode of now.all) {
    const was = old.get(mode.id);
    if (!was) {
      names.add(mode.name);
      others.push(T('editorModos.cambioNuevo', { modo: mode.name, pasos: stepNames(WM.STEP_IDS.filter((id) => mode.steps[id].on === true)) }));
      for (const id of WM.STEP_IDS) tellActions(mode, id, mode.name);
      continue;
    }
    const changed = PATHS.filter((p) => p[0] !== 'default' && !same(at(was, p), at(mode, p)));
    const loses = notes(before, mode.id) > notes(after, mode.id);
    if (!changed.length && !loses) continue;
    names.add(mode.name);
    for (const p of changed) {
      const [first, id, field] = p;
      if (first === 'archived') { others.push(T(mode.archived ? 'editorModos.cambioArchiva' : 'editorModos.cambioVuelve', { modo: was.name })); continue; }
      const turned = first === 'steps' && was.steps[id].on !== mode.steps[id].on;
      // las casillas de un paso que se prende o se apaga van con el paso; sus acciones que se sacan, aparte
      if (turned && field === 'checks') continue;
      const { what, say } = inWords(p, lang);
      if (field === 'actions') {
        for (const a of Object.values(at(was, p)).flat()) others.push(T('editorModos.cambioSacaAccion', { modo: was.name, accion: a.action, que: inWords(['steps', id, 'on'], lang).what }));
        continue;
      }
      let line = T('editorModos.cambio', { modo: was.name, que: what, antes: say(at(was, p)), despues: say(at(mode, p)) });
      if (field === 'on' && mode.steps[id].on === true) {
        const checks = WM.MODE_CHECKS.filter((c) => c.step === id && mode.steps[id].checks[c.id] === true).map((c) => inside(T(`editorModos.casilla.${c.id}`)));
        if (checks.length) line = T('editorModos.cambioCon', { frase: line, casillas: checks.join('; ') });
      }
      if (field === 'on' && mode.steps[id].on !== true) line = `${line}. ${loss(id, mode, added[mode.id] || [], T)}`;
      (isRemoval(p, at(was, p), at(mode, p)) ? removes : others).push(line);
      if (field === 'on') tellActions(mode, id, was.name);
    }
    if (loses) others.push(T('editorModos.cambioNotas', { modo: was.name }));
  }
  return { lines: [...removes, ...others], removes: removes.length, names: [...names] };
}

function conflictInWords({ camino, tuyo, ahora }, doc, lang) {
  const [, id, ...path] = camino;
  const mode = modesOf(doc).all.find((m) => m.id === id);
  // sin modo, el choque es sobre la sección entera
  const { what, say } = inWords(path, lang, id === undefined || Boolean(factory(id)));
  return { what: id ? `${mode ? mode.name : id}: ${what}` : TX.t(lang, 'pantalla.modosTitulo'), mine: say(tuyo), theirs: say(ahora) };
}

module.exports = { applyEdits, describe, conflictInWords, newProblems, editable, restorable };
