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
 *   describe(before, after, lang, added, actionNames)
 *                                         { lines, removes, names }: las frases, primero las que sacan un control (`removes` dice
 *                                         cuántas); `added`: los controles que suman las reglas a cada modo si toca algo delicado;
 *                                         `actionNames`: cómo se llama cada acción extra (sin él, va su referencia)
 *   conflictInWords(conflict, doc, lang, actionNames)
 *                                         un valor que cambiaron dos personas: { what, mine, theirs }
 *   newProblems(before, after)            lo que el cambio agrega y el lector de los modos no marca: ningún modo con Revisores,
 *                                         el predeterminado que rige archivado, o un plan que se revisa y no se aprueba (esa
 *                                         revisión no correría)
 *   editable(section, mode)               ¿este modo de la lista se puede cambiar desde la página?
 *   restorable(section, id)               ¿volver este modo a lo de fábrica cambia algo?
 *   TAKES[<paso>].on | .off               ¿el arnés acepta acciones extra en ese paso, prendido o apagado?
 */
const WM = require('../lib/work-modes.js');
const { slug } = require('../lib/work-rules.js');
const TX = require('./texts.js');

const PURPOSE_MAX = 160;
const ID_MAX = 40;
const MODE_FIELDS = ['name', 'purpose', 'priority'];
// lo que toca al modo entero, con el valor que se acepta: el predeterminado no se destilda, se elige otro
const WHOLE = { archived: (v) => typeof v === 'boolean', default: (v) => v === true, factory: (v) => v === true, copy_of: (v) => typeof v === 'string' };
const STEP_FIELDS = ['on', 'max_rounds', 'level', 'effort', 'actions'];
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => isObject(o) && Object.prototype.hasOwnProperty.call(o, k);
const copy = (v) => JSON.parse(JSON.stringify(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const at = (o, keys) => keys.reduce((x, k) => (own(x, k) ? x[k] : undefined), o);
const factory = (id) => WM.FACTORY_MODES.find((m) => m.id === id);
const M = (key, values) => TX.t('es', key, values);

/** Los datos de un modo que esta versión conoce, cada uno con su ruta: los del modo y, por paso, los suyos y sus casillas. */
const PATHS = [...WM.MODE_KEYS.filter((k) => k !== 'steps').map((k) => [k]),
  ...WM.STEP_IDS.flatMap((id) => STEP_FIELDS.map((k) => ['steps', id, k])),
  ...WM.MODE_CHECKS.map((c) => ['steps', c.step, 'checks', c.id])];

function put(o, keys, value) {
  let x = o;
  for (const k of keys.slice(0, -1)) { if (!own(x, k)) x[k] = {}; x = x[k]; }
  x[keys[keys.length - 1]] = copy(value);
}

/** Lo que trae un pedido y la página no sabe cambiar (la historia, un paso inventado), o null. */
function unknownField(edit) {
  if (!isObject(edit) || (own(edit, 'steps') && !isObject(edit.steps))) return '?';
  const rest = Object.keys(edit).find((k) => k !== 'steps' && !MODE_FIELDS.includes(k) && !(own(WHOLE, k) && WHOLE[k](edit[k])));
  if (rest) return rest;
  if (own(edit, 'purpose') && (typeof edit.purpose !== 'string' || [...edit.purpose].length > PURPOSE_MAX)) return 'purpose';
  for (const [id, step] of Object.entries(edit.steps || {})) {
    if (!WM.STEP_IDS.includes(id) || !isObject(step) || (own(step, 'checks') && !isObject(step.checks))) return id;
    const odd = Object.keys(step).find((k) => (k === 'actions' ? !WM.ACTION_MOMENTS.every((w) => isObject(step[k]) && Array.isArray(step[k][w])) : k !== 'checks' && !STEP_FIELDS.includes(k)))
      || Object.keys(step.checks || {}).find((c) => !WM.MODE_CHECKS.some((x) => x.id === c && x.step === id));
    if (odd) return `${id}.${odd}`;
  }
  return null;
}

/** En qué pasos acepta el arnés una acción extra, prendidos (`on`) y apagados (`off`). Contesta su validador: acá no hay otra lista. */
const TAKES = Object.fromEntries(WM.STEP_IDS.map((id) => [id, Object.fromEntries([['on', true], ['off', false]].map(([k, on]) => {
  const mode = copy(WM.FACTORY_MODES[0]);
  Object.assign(mode.steps[id], { on, actions: { before: [{ action: 'a/a' }], after: [] } });
  return [k, !WM.validateMode(mode, { key: mode.id }).some((p) => p.includes(`steps.${id}.actions`))];
}))]));

/** De un paso apagado, sus casillas no se escriben (ni sus acciones, si el arnés no las acepta ahí): se sacan, y el lector las da por apagadas. */
const goesOff = (seen, [first, id, field]) => first === 'steps' && seen.steps[id].on !== true && (field === 'checks' || (field === 'actions' && !TAKES[id].off));

/** El modo como se ve en la página: el de ahora con lo tocado encima. Un paso apagado no lleva casillas. */
function asSeen(current, edit) {
  const out = copy(current);
  for (const k of [...MODE_FIELDS, 'default', 'archived']) if (own(edit, k)) out[k] = edit[k];
  for (const [id, step] of Object.entries(edit.steps || {})) {
    for (const k of STEP_FIELDS) if (own(step, k)) out.steps[id][k] = step[k];
    Object.assign(out.steps[id].checks, step.checks);
  }
  for (const id of WM.STEP_IDS.filter((x) => out.steps[x].on !== true)) {
    if (!TAKES[id].off) out.steps[id].actions = { before: [], after: [] };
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
  const problems = Object.entries(edits).map(([modo, edit]) => ({ modo, dato: unknownField(edit) })).filter((x) => x.dato).map((x) => M('config.modoDatoRaro', x));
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

/** Qué es un dato de un modo y cómo se dice un valor suyo, con los nombres de la página. */
function inWords(path, lang, actionNames = {}) {
  const T = (k, v) => TX.t(lang, k, v);
  const named = (k, v) => (TX.TEXTOS[k] ? T(k, v) : null);
  const raw = (v) => (v === undefined ? T('pantalla.sacado') : isObject(v) ? T('editorModos.conCambios') : String(v));
  const either = (yes, no) => (v) => (v === true ? T(yes) : v === false ? T(no) : raw(v));
  const [first, id, field, check] = path;
  // un modo que falta en el archivo, o una sección sin ninguno, es lo de fábrica
  if (first === undefined) return { what: T('editorModos.elModo'), say: (v) => (v === undefined || same(v, {}) ? T('editorModos.comoDeFabrica') : raw(v)) };
  if (first === 'name') return { what: T('editorModos.nombre'), say: (v) => (v === undefined ? raw(v) : `«${v}»`) };
  if (first === 'purpose') return { what: T('editorModos.paraQue'), say: (v) => (v ? `«${v}»` : T('editorModos.vacio')) };
  if (first === 'story') return { what: T('editorModos.historia'), say: (v) => named(`editorModos.historia.${v}`) || raw(v) };
  const flag = { priority: 'pasaPrimero', default: 'predeterminado', archived: 'archivado', delegate: 'delega' }[first];
  if (flag) return { what: T(`editorModos.${flag}`), say: either('modos.si', 'modos.no') };
  const step = first === 'steps' && id ? named(`paso.${id}`) || id : null;
  if (!step || !field) return { what: step || path.join('.'), say: raw };
  if (field === 'on') return { what: step, say: either('editorModos.valor.prendido', 'editorModos.valor.apagado') };
  if (check === 'by_person') return { what: T('editorModos.quienAprueba'), say: either('editorModos.aprueba.persona', 'editorModos.aprueba.revision') };
  if (field === 'checks' && check) return { what: `${step}: ${inside(named(`editorModos.casilla.${check}`) || check)}`, say: either('editorModos.si', 'editorModos.no') };
  if (field === 'max_rounds') return { what: `${step}: ${T('editorModos.vueltas')}`, say: raw };
  if (field === 'level') return { what: `${step}: ${T('editorModos.nivelDe')}`, say: (v) => named(`pantalla.nivel.${v}`) || raw(v) };
  if (field === 'effort') return { what: `${step}: ${T('editorModos.esfuerzoDe')}`, say: (v) => named(`editorModos.esfuerzo.${v}`) || raw(v) };
  const list = (rows) => (Array.isArray(rows) ? rows.filter(isObject).map((a) => (a.stop_on_fail ? T('editorModos.accionFrena', { accion: actionNames[a.action] || a.action }) : actionNames[a.action] || a.action)).join(', ') || T('editorModos.ninguna') : raw(rows));
  if (check) return { what: T(`editorModos.accion.${check}`, { paso: step }), say: list };
  return { what: `${step}: ${T('editorModos.accionesDe')}`, say: raw };
}

/** ¿Este cambio saca un control? Un paso que revisa o la aprobación del plan que se apagan, o una casilla de un paso que sigue. */
function isRemoval([, id, field, check], was, is) {
  if (was !== true || is !== false) return false;
  if (field === 'on') return id === 'approve-plan' || WM.CONTROL_STEPS.includes(id);
  // las casillas de «Preparar el pull request» arman el pedido: no controlan el cambio
  return Boolean(check) && id !== 'prepare-commit';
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

/**
 * Lo que cambia en las acciones de un paso, en frases: `{ removes, others }`. Sacar una que frena, o que deje de frenar, es
 * sacar un control; en un paso apagado no corre, y la frase lo dice.
 */
function actionLines(path, was, mode, actionNames, T) {
  const out = { removes: [], others: [] };
  const off = (m) => m.steps[path[1]].on === false;
  const rows = (m) => WM.ACTION_MOMENTS.flatMap((w) => at(m, path)[w].map((a) => ({ id: `${w} ${a.action}`, stops: a.stop_on_fail === true,
    words: { modo: was.name, accion: actionNames[a.action] || a.action, cuando: T(`editorModos.accion.${w}`, { paso: T(`paso.${path[1]}`) }) + (off(m) ? T('editorModos.cuandoEstePrendido') : '') } })));
  const [had, has] = [was, mode].map(rows);
  const add = (removes, key, a) => (removes && !off(was) ? out.removes : out.others).push(T(`editorModos.${key}`, a.words));
  for (const a of had) if (!has.some((x) => x.id === a.id)) add(a.stops, 'cambioSacaAccion', a);
  for (const a of has) {
    const old = had.find((x) => x.id === a.id);
    if (!old) add(false, a.stops ? 'cambioSumaAccionFrena' : 'cambioSumaAccion', a);
    else if (old.stops !== a.stops) add(old.stops, old.stops ? 'cambioYaNoFrena' : 'cambioAhoraFrena', a);
  }
  // el orden importa: una que frena corta a las que siguen
  const kept = (list, other) => list.map((x) => x.id).filter((id) => other.some((x) => x.id === id));
  if (!same(kept(had, has), kept(has, had))) out.others.push(T('editorModos.cambioOrdenAcciones', { modo: was.name, paso: T(`paso.${path[1]}`) }));
  return out;
}

/** Las frases de lo que cambia en los modos entre dos archivos ya leídos: lo que de verdad cambia, no lo que se escribió. */
function describe(before, after, lang, added = {}, actionNames = {}) {
  const T = (k, v) => TX.t(lang, k, v);
  const [then, now] = [before, after].map(modesOf);
  const old = new Map(then.all.map((m) => [m.id, m]));
  const removes = [];
  const others = [];
  const names = new Set();
  const stepNames = (ids) => ids.map((id) => T(`paso.${id}`)).join(', ');
  // lo que esta versión no conoce y las notas del archivo: se van sólo al volver un modo a lo de fábrica
  const notes = (doc, id) => WM.completeMode(at(doc, ['work_modes', id]), { key: id }).ignored.length;
  if (then.default.id !== now.default.id) {
    names.add(now.default.name);
    const lacks = WM.CONTROL_STEPS.filter((id) => then.default.steps[id].on === true && now.default.steps[id].on !== true);
    const line = T('editorModos.cambioPredeterminado', { antes: then.default.name, ahora: now.default.name });
    // una acción que frena también es un control que el nuevo puede no traer
    const brakes = (m) => WM.STEP_IDS.filter((id) => m.steps[id].on === true).flatMap((id) => Object.values(m.steps[id].actions).flat()).filter((a) => a.stop_on_fail === true).map((a) => a.action);
    const missing = [...lacks.map((id) => T(`paso.${id}`)), ...[...new Set(brakes(then.default))].filter((x) => !brakes(now.default).includes(x)).map((x) => `«${actionNames[x] || x}»`)];
    if (missing.length) removes.push(T('editorModos.cambioPredeterminadoSin', { frase: line, pasos: missing.join(', ') })); else others.push(line);
  }
  for (const mode of now.all) {
    const was = old.get(mode.id);
    if (!was) {
      names.add(mode.name);
      others.push(T('editorModos.cambioNuevo', { modo: mode.name, pasos: stepNames(WM.STEP_IDS.filter((id) => mode.steps[id].on === true)) }));
      const none = { name: mode.name, steps: Object.fromEntries(WM.STEP_IDS.map((id) => [id, { actions: { before: [], after: [] } }])) };
      for (const id of WM.STEP_IDS) others.push(...actionLines(['steps', id, 'actions'], none, mode, actionNames, T).others);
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
        const said = actionLines(p, was, mode, actionNames, T);
        removes.push(...said.removes); others.push(...said.others);
        continue;
      }
      let line = T('editorModos.cambio', { modo: was.name, que: what, antes: say(at(was, p)), despues: say(at(mode, p)) });
      // las acciones que ya estaban puestas en un paso que se prende o se apaga: dejan de correr con él, o vuelven
      const stay = field === 'on' ? WM.ACTION_MOMENTS.flatMap((w) => was.steps[id].actions[w].filter((a) => mode.steps[id].actions[w].some((x) => x.action === a.action))) : [];
      const stayNames = stay.map((a) => `«${actionNames[a.action] || a.action}»`);
      if (field === 'on' && mode.steps[id].on === true) {
        const checks = [...WM.MODE_CHECKS.filter((c) => c.step === id && mode.steps[id].checks[c.id] === true).map((c) => inside(T(`editorModos.casilla.${c.id}`))), ...stayNames];
        if (checks.length) line = T('editorModos.cambioCon', { frase: line, casillas: checks.join('; ') });
      } else if (stay.length) (stay.some((a) => a.stop_on_fail === true) ? removes : others).push(T('editorModos.cambioAccionesQuietas', { modo: was.name, paso: what, acciones: stayNames.join(', ') }));
      if (field === 'on' && mode.steps[id].on !== true) line = `${line}. ${loss(id, mode, added[mode.id] || [], T)}`;
      (isRemoval(p, at(was, p), at(mode, p)) ? removes : others).push(line);
    }
    if (loses) others.push(T('editorModos.cambioNotas', { modo: was.name }));
  }
  return { lines: [...removes, ...others], removes: removes.length, names: [...names] };
}

function conflictInWords({ camino, tuyo, ahora }, doc, lang, actionNames) {
  const [, id, ...path] = camino;
  const mode = modesOf(doc).all.find((m) => m.id === id);
  const { what, say } = inWords(path, lang, actionNames);
  // sin modo, el choque es sobre la sección entera
  return { what: id ? `${mode ? mode.name : id}: ${what}` : TX.t(lang, 'pantalla.modosTitulo'), mine: say(tuyo), theirs: say(ahora) };
}

module.exports = { applyEdits, describe, conflictInWords, newProblems, editable, restorable, TAKES };
