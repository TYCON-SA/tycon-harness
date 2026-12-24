'use strict';
/**
 * rule-editor.js — el editor de reglas como dato: qué temas puede elegir la organización, la revisión de un borrador y
 * el cambio a la sección `work_rules` de `team-repos.json`.
 *
 * Qué hace. Una regla «si el cambio toca <tema>, en estos modos, suma <controles>» (scripts/lib/work-rules.js) se arma
 * eligiendo un tema de la lista cerrada de topics.js. Un tema sólo se ofrece donde un detector de verdad lo mira en
 * algún repo de la organización; esta pieza junta la lista de cada repo, revisa el borrador con el validador de
 * work-rules.js más lo que sólo sabe el editor (los repos, los modos archivados, los nombres), y arma el documento nuevo
 * tocando sólo la sección y su lista de fábrica. No escribe nada: el documento va al repo del perfil por un pedido.
 *
 *   orgCatalog({ repos: [{ repo, extensions }], packsDir }) → [{ id, name, kind, selectable, says, byRepo }]
 *       `byRepo: [{ repo, state, says, covered, missing }]`; `extensions: null` (la lista de archivos no se pudo leer)
 *       deja el repo `no-medido`. El `says` de un tema dice también lo que marca sólo por la ruta o el nombre del archivo.
 *       Tira si un paquete está roto, como `catalog` de topics.js.
 *   reviewRule(draft, { modes, repos, catalog, rules }) → { problems, warnings, coreLine }
 *       `modes`: los modos de la organización con los archivados (`readModes().all`); `repos`: los de producto
 *       (`[{ repo }]` o nombres); `catalog`: lo de `orgCatalog`; `rules`: las de hoy (`readRules().all`).
 *   applyDraft({ doc, action, rule }) → el documento nuevo
 *       `action`: `save` (con la regla entera), `remove`, `restore`, `apply-suggested`, `dismiss-suggested` (con el id).
 *       Sin la sección, el primer cambio escribe las diez de fábrica y la lista vista entera: si no, `readRules` las daría
 *       como sugeridas y el primer guardado las apagaría.
 */
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const T = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'topics.js'));
const WR = require('./work-rules.js');

const NO_MEDIDO = 'no-medido';
const SIN_REPOS = 'no medido: no se pudo leer la lista de archivos de los repos';
// el punto del núcleo que corre siempre para un tema, aunque la regla se borre: quién ve qué dato, y la migración que
// borra o cambia datos
const CORE_LINES = Object.freeze({ permissions: 'who-sees-data', database: 'destructive-migration' });
const ACTIONS = Object.freeze(['save', 'remove', 'restore', 'apply-suggested', 'dismiss-suggested']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (o) => JSON.parse(JSON.stringify(o));
const isComment = (k) => k.startsWith('__');
/** El texto de un valor con las claves ordenadas: dos objetos iguales con las claves en otro orden dan lo mismo. */
const canonico = (v) => JSON.stringify(v, (k, x) => (isObject(x) ? Object.fromEntries(Object.keys(x).sort().map((c) => [c, x[c]])) : x));
const nameKey = (s) => String(s).normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

// ── qué temas puede elegir la organización ─────────────────────────────────────────────────────────────────────────

/** Lo que dice un tema elegible sobre los repos que no lo miran entero («en portal no miro .ts»). */
function noMira(byRepo, porLaRuta) {
  const partes = byRepo.filter((b) => (b.state === 'none' || b.state === 'partial') && b.missing.length)
    .map((b) => `en ${b.repo} no miro ${b.missing.join(', ')}`);
  if (partes.length && porLaRuta) partes.push(`ahí ${porLaRuta}`);
  const sinLeer = byRepo.filter((b) => b.state === NO_MEDIDO).map((b) => `en ${b.repo} no medido (no se pudo leer su lista de archivos)`);
  return [...partes, ...sinLeer];
}

/**
 * Qué marca un tema sin mirar el contenido: los detectores de la ruta o el nombre que no se limitan a ciertos archivos
 * disparan en cualquier repo, aunque el catálogo diga que el tema no tiene detector. Vacío si no hay ninguno.
 */
function marcaPorLaRuta(detectores, tema) {
  const dicen = detectores.filter((d) => d.topic === tema && ['path', 'file'].includes(d.kind) && !d.files).map((d) => d.says);
  return dicen.length ? `marca sólo por la ruta o el nombre del archivo: ${[...new Set(dicen)].join('; ')}` : '';
}

function orgCatalog({ repos = [], packsDir } = {}) {
  const leidos = [];
  const sinLeer = [];
  for (const r of repos) {
    if (Array.isArray(r.extensions)) leidos.push({ repo: r.repo, cat: T.catalog({ extensions: r.extensions, packsDir }) });
    else sinLeer.push(r.repo);
  }
  // los temas salen del catálogo (el núcleo y los paquetes que activa la organización), aunque no se haya leído ningún repo
  const temas = leidos.length ? leidos[0].cat.topics : T.catalog({ extensions: [], packsDir }).topics;
  const { topics: deLaLista, detectors } = T.cargar({ packsDir });
  return temas.map((t) => {
    const porLaRuta = marcaPorLaRuta(detectors, t.id);
    const conRuta = (dice) => (porLaRuta ? `${dice}; ${porLaRuta}` : dice);
    const byRepo = [];
    for (const { repo, cat } of leidos) {
      const f = cat.topics.find((x) => x.id === t.id);
      byRepo.push({ repo, state: f.state, says: f.says, covered: [...f.covered], missing: [...f.missing] });
    }
    for (const repo of sinLeer) byRepo.push({ repo, state: NO_MEDIDO, says: 'no se pudo leer la lista de archivos de este repo', covered: [], missing: [] });
    // lo que dice el tema: el `says` de cada fila por repo cambia con el estado de ese repo, así que sale de la lista de
    // temas sin el recorte de ningún repo (el núcleo y los paquetes que activa la organización)
    const delTema = (deLaLista.find((x) => x.id === t.id) || t).says;
    const fila = { id: t.id, name: t.name, kind: t.kind, selectable: true, says: delTema, byRepo };
    if (t.kind === 'structural') return fila;
    if (t.kind === 'declared') return { ...fila, selectable: false, says: 'lo marca la historia, no se elige' };
    if (!leidos.length) return { ...fila, selectable: false, says: SIN_REPOS };
    const medidos = byRepo.filter((b) => b.state !== NO_MEDIDO);
    if (medidos.some((b) => b.state === 'covered' || b.state === 'partial')) {
      const dice = noMira(byRepo, porLaRuta);
      return { ...fila, says: dice.length ? `${delTema}; ${dice.join('; ')}` : delTema };
    }
    // nadie lo mira: sin detector, o ningún repo tiene archivos de este tema
    // un repo sin leer podría tenerlo: el texto lo dice en vez de afirmar que no hay detector en ninguno
    if (medidos.some((b) => b.state === 'none')) {
      if (!sinLeer.length) return { ...fila, selectable: false, says: conRuta('sin detector para tu tecnología') };
      const leidosSinDetector = medidos.filter((b) => b.state === 'none').map((b) => b.repo);
      return { ...fila, selectable: false, says: conRuta(`sin detector en los repos que se pudieron leer (${leidosSinDetector.join(', ')}); no medido: ${sinLeer.join(', ')}, no se pudo leer su lista de archivos`) };
    }
    const noLeidos = sinLeer.length ? `; no medido: ${sinLeer.join(', ')}, no se pudo leer su lista de archivos` : '';
    return { ...fila, selectable: false, says: conRuta(`${medidos[0].says}${noLeidos}`) };
  });
}

// ── la revisión de un borrador ─────────────────────────────────────────────────────────────────────────────────────

const listaDeModos = (modes) => (Array.isArray(modes) ? modes : (modes && Array.isArray(modes.all) ? modes.all : []));
const nombreDeRepo = (r) => (typeof r === 'string' ? r : r && r.repo);

function reviewRule(draft, { modes, repos = [], catalog = [], rules = [] } = {}) {
  const id = isObject(draft) && typeof draft.id === 'string' ? draft.id : '?';
  const label = `regla «${id}»`;
  const modos = listaDeModos(modes);
  const problems = WR.validateRule(draft, { key: id, topics: { ids: new Set(catalog.map((x) => x.id)), error: null }, modes: new Set(modos.map((m) => m.id)) });
  const warnings = [];
  if (!isObject(draft)) return { problems, warnings, coreLine: null };
  const antes = rules.find((r) => r.id === id);
  const fila = catalog.find((x) => x.id === draft.topic);
  // la regla que ya tenía el tema se puede editar: sigue marcando por la ruta, o la organización ya la aplica
  if (fila && !fila.selectable && !(antes && antes.topic === draft.topic)) problems.push(`${label}: el tema «${draft.topic}» no se puede elegir: ${fila.says}`);
  if (draft.topic === 'folder' && Array.isArray(draft.params)) {
    const propios = new Set(repos.map(nombreDeRepo));
    for (const p of draft.params) {
      // «proyecto/repo» se compara por el nombre del repo
      const nombre = isObject(p) && typeof p.repo === 'string' ? p.repo.split('/').pop() : null;
      if (nombre && !propios.has(nombre)) problems.push(`${label}: la carpeta ${JSON.stringify(p.glob)}: «${p.repo}» no es un repo de la organización`);
    }
  }
  if (Array.isArray(draft.modes)) {
    for (const m of draft.modes) {
      const modo = modos.find((x) => x.id === m);
      const loTenia = antes && Array.isArray(antes.modes) && antes.modes.includes(m);
      if (modo && modo.archived && !loTenia) problems.push(`${label}: el modo «${m}» está archivado: una regla nueva no puede sumarlo`);
    }
  }
  if (typeof draft.name === 'string' && draft.name.trim()) {
    const igual = rules.find((r) => r.id !== id && r.state === 'applied' && nameKey(r.name) === nameKey(draft.name));
    if (igual) problems.push(`${label}: ya hay una regla aplicada que se llama «${igual.name}» («${igual.id}»): los nombres no se repiten`);
  }
  // dos reglas aplicadas del mismo tema y los mismos parámetros, una obligatoria y otra que se pregunta: vale la obligatoria
  if (draft.state === 'applied') {
    const misma = (r) => r.id !== id && r.state === 'applied' && r.topic === draft.topic && canonico(r.params) === canonico(draft.params);
    for (const r of rules.filter(misma)) {
      if (r.skippable !== draft.skippable) {
        const [obligatoria, otra] = draft.skippable ? [r, draft] : [draft, r];
        warnings.push(`«${otra.id}» y «${obligatoria.id}» miran lo mismo; vale la obligatoria: los controles corren aunque se saltee la otra («${obligatoria.id}» no se saltea)`);
      }
    }
  }
  return { problems, warnings, coreLine: CORE_LINES[draft.topic] || null };
}

// ── el cambio a la sección ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * La regla de hoy con ese id en la sección, o la de fábrica si no está escrita. Una de fábrica escrita que no pasa la
 * validación no se usa (vale la de fábrica): la acción parte de la de fábrica, si no la entrada rota se repetiría y la
 * acción no tendría efecto. Se valida con los modos del mismo documento (`modos`), como la valida la lectura: una que
 * nombra un modo que el perfil ya no tiene también se descarta.
 */
function actual(section, id, modos) {
  const f = WR.FACTORY_RULES.find((r) => r.id === id);
  if (isObject(section) && isObject(section[id])) {
    const escrita = section[id];
    if (!f || !WR.validateRule(escrita, { key: id, modes: modos }).length) return clone(escrita);
  }
  return f ? clone(f) : null;
}

/**
 * Los ids de los modos que valen con este documento, leídos como los lee el arnés (`readModes` sobre el texto de este
 * `team-repos.json`): así la acción juzga la regla guardada con lo mismo que después la juzga la lectura.
 */
function modosDelDoc(doc) {
  return new Set(require('./work-modes.js').readModes({ text: JSON.stringify(doc) }).all.map((m) => m.id));
}

/** Las secciones de las reglas que la lectura descarta: cambiarlas no tendría efecto. */
function seccionesQueNoSeUsan(doc) {
  const r = require('./team-repos.js').parse(JSON.stringify(doc));
  const out = [];
  for (const k of ['work_rules', 'work_rules_factory_baseline']) {
    const ps = (r.sectionProblems && r.sectionProblems[k]) || [];
    if (ps.length) out.push(`la sección «${k}» no se usa (${ps.map((p) => `${p.path}: ${p.message}`).join('; ')})`);
  }
  return out;
}

function applyDraft({ doc, action, rule } = {}) {
  if (!isObject(doc)) throw new Error('applyDraft: el documento tiene que ser el objeto de team-repos.json');
  if (!ACTIONS.includes(action)) throw new Error(`applyDraft: la acción ${JSON.stringify(action)} no existe (tiene que ser ${ACTIONS.join(', ')})`);
  const id = action === 'save' ? (isObject(rule) ? rule.id : undefined) : (isObject(rule) ? rule.id : rule);
  if (typeof id !== 'string' || !id) throw new Error(`applyDraft: ${action} necesita ${action === 'save' ? 'la regla entera' : 'el id de una regla'}`);
  const rotas = seccionesQueNoSeUsan(doc);
  if (rotas.length) throw new Error(`applyDraft: ${rotas.join('; ')}: hay que arreglarla antes de cambiar una regla`);
  const conSeccion = isObject(doc.work_rules) && Object.keys(doc.work_rules).some((k) => !isComment(k));
  // sin la sección, valen las diez de fábrica: el primer cambio las escribe todas y la lista vista entera; las notas
  // (`__…`) de una sección con sólo notas se conservan
  const notas = isObject(doc.work_rules) ? Object.fromEntries(Object.entries(doc.work_rules).filter(([k]) => isComment(k)).map(([k, v]) => [k, clone(v)])) : {};
  const section = conSeccion ? clone(doc.work_rules) : { ...notas, ...Object.fromEntries(WR.FACTORY_RULES.map((r) => [r.id, clone(r)])) };
  const vista = conSeccion ? (Array.isArray(doc.work_rules_factory_baseline) ? [...doc.work_rules_factory_baseline] : []) : [...WR.FACTORY_IDS];
  const deFabrica = WR.FACTORY_IDS.includes(id);
  const ver = () => { if (deFabrica && !vista.includes(id)) vista.push(id); };
  if (action === 'save') {
    section[id] = { ...clone(rule), ...(deFabrica ? { source: 'factory' } : {}) };
    ver();
  } else {
    const r = actual(section, id, modosDelDoc(doc));
    if (!r) throw new Error(`applyDraft: la regla «${id}» no existe`);
    if (action === 'apply-suggested' || action === 'dismiss-suggested') {
      if (!deFabrica) throw new Error(`applyDraft: «${id}» no es una regla de fábrica: no puede estar sugerida`);
      ver();
    }
    section[id] = { ...r, state: action === 'remove' || action === 'dismiss-suggested' ? 'removed' : 'applied' };
  }
  // las demás claves quedan iguales y en su orden; las dos de la sección van donde estaban (o al final)
  const out = {};
  for (const k of Object.keys(doc)) {
    if (k === 'work_rules') out.work_rules = section;
    else if (k === 'work_rules_factory_baseline') out.work_rules_factory_baseline = vista;
    else out[k] = clone(doc[k]);
  }
  if (!('work_rules' in out)) out.work_rules = section;
  if (!('work_rules_factory_baseline' in out)) out.work_rules_factory_baseline = vista;
  return out;
}

module.exports = { orgCatalog, reviewRule, applyDraft, ACTIONS, CORE_LINES };
