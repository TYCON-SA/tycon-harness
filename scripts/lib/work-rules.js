#!/usr/bin/env node
'use strict';
/**
 * work-rules.js — las reglas que suman controles: «si el cambio toca <tema>, en estos modos, suma <controles>» (@story-9.9).
 *
 * Qué es. Una regla es un dato del perfil del equipo: la sección `work_rules` de `team-repos.json`, un objeto
 * `{ <id>: <regla> }`, como `work_modes`. Sin la sección valen las nueve de fábrica (`FACTORY_RULES`), aplicadas: cubren
 * todo lo que hoy es riesgo alto («delicada» y el riesgo alto del camino corto). El tamaño no es regla de fábrica: el
 * tope de archivos del camino corto sigue frenando por su cuenta y no suma revisores. La clave hermana `work_rules_factory_baseline` lista los ids de fábrica que la organización ya vio: una regla
 * de fábrica nueva que no está ahí llega sugerida (no suma nada hasta que alguien la aplica), y una borrada
 * (`state: removed`) no vuelve.
 *
 * La forma de una regla (exactamente estas claves):
 *   { version: 1, id, name, topic: <id de un tema de topics.js>, params, modes: «all» | [<id de modo>…],
 *     adds: [«reviewers» | «adversarial-pass» | «live-check» | «human-plan»…], skippable, state: «applied» | «suggested»
 *     | «removed», source: «factory» | «org» | «converted» }
 * `params` es `{ maxFiles }` para `size`, `[{ repo, glob }]` para `folder` y `{}` para los demás temas.
 *
 * Quién valida qué. `team-repos.js` sólo mira la forma de la sección (un objeto de objetos) y de la lista (textos): con
 * otra forma las descarta y el archivo sigue valiendo. Cada regla la valida este archivo: una regla rota queda afuera
 * con su problema y las demás siguen; si tenía el id de una de fábrica, vale la de fábrica.
 *
 * Qué decide cada una. Una regla propia (`source: org`) suma sus controles a un trabajo con modo (`ownHits`): mira una
 * carpeta, la pantalla o el tamaño, lo que se sabe con la lista de archivos. Las de fábrica y las convertidas sólo ponen
 * el nombre: lo que piden lo sigue decidiendo el riesgo alto de hoy. Toda propia se puede saltear en un cambio, con el click
 * de una persona, y ninguna de fábrica: `skippable` sólo se muestra.
 *
 *   readRules({ tree }) → { all, applied, suggested, removed, problems }
 *   validateRule(rule, { key, topics, modes }) → [<problema>, …]
 *   appliesToMode(rule, modeId) → si la regla aplicada vale en ese modo
 *   ownRules(modeId, { tree, choice }) → { rules, problems }: las propias que deciden en ese modo, y lo que no se puede usar
 *   ownHits({ files, repo, modeId, tree, choice }) → { hits: [{ regla, nombre, tema, archivo, por, adds }], unmeasured }
 *   skippedRules(choice) → las propias que una persona salteó en un cambio (`choice`, la elección de su modo); las dos de
 *       arriba no las cuentan. Las escribe work-mode-choice.js `skipRule`, con el click
 *
 * Línea de comandos:
 *   node scripts/lib/work-rules.js check [--tree <carpeta>]          las reglas con su estado y los problemas
 *   node scripts/lib/work-rules.js list --json [--tree <carpeta>]    lo que devuelve readRules
 *   node scripts/lib/work-rules.js convert --tree <perfil> --repo <clon>…
 *       imprime la sección `work_rules` y `work_rules_factory_baseline` con las carpetas de hoy de cada clon
 *       (`concurrency_paths:` y `deep_review_always_paths:` de su `.tycon/advisors.yaml`) pasadas a reglas `folder`. No
 *       escribe nada: lo que imprime va al repo del perfil por un pedido. Con la sección ya escrita, sólo suma las
 *       reglas convertidas que faltan.
 * Sale 0 sin problemas, 1 con problemas y 2 si no puede leer una carpeta (o un uso equivocado).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const PIPELINE_LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const T = require(path.join(PIPELINE_LIB, 'topics.js'));
const { matchGlob } = require(path.join(PIPELINE_LIB, 'match-glob.js'));
const { sameName } = require(path.join(PIPELINE_LIB, 'path-resolver.js'));

const VERSION = 1;
const RULE_KEYS = Object.freeze(['version', 'id', 'name', 'topic', 'params', 'modes', 'adds', 'skippable', 'state', 'source']);
const ADDS = Object.freeze(['reviewers', 'adversarial-pass', 'live-check', 'human-plan']);
// los temas que se saben con la lista de archivos: los que puede mirar una regla propia
const BY_FILES = Object.freeze(['folder', 'screen', 'size']);
const STATES = Object.freeze(['applied', 'suggested', 'removed']);
const SOURCES = Object.freeze(['factory', 'org', 'converted']);
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ID_MAX = 40;
const NAME_MAX = 60;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const show = (v) => JSON.stringify(v);
const isComment = (k) => k.startsWith('__');
const clone = (o) => JSON.parse(JSON.stringify(o));

// las ocho primeras suman lo que hoy: revisores y pase (el riesgo alto del camino corto) y el plan aprobado por una
// persona («delicada»). Lo decidió el dueño el 6/12: no se afloja nada
const FULL = ['reviewers', 'adversarial-pass', 'human-plan'];
const fabrica = (id, name, topic, extra = {}) => ({ version: VERSION, id, name, topic, params: {}, modes: 'all', adds: FULL, skippable: false,
  state: 'applied', source: 'factory', ...extra });
const congelar = (r) => Object.freeze({ ...r, params: Object.freeze(clone(r.params)), adds: Object.freeze([...r.adds]),
  modes: Array.isArray(r.modes) ? Object.freeze([...r.modes]) : r.modes });
const FACTORY_RULES = Object.freeze([
  fabrica('base-de-datos', 'Base de datos', 'database'),
  fabrica('pagos', 'Pagos', 'payments'),
  fabrica('permisos', 'Permisos', 'permissions'),
  fabrica('secretos', 'Secretos y cifrado', 'secrets'),
  fabrica('produccion', 'Producción', 'production'),
  fabrica('controles-del-arnes', 'Controles del arnés', 'harness-controls'),
  fabrica('dependencias', 'Dependencias', 'dependencies'),
  fabrica('concurrencia', 'Concurrencia', 'concurrency'),
  // lo que declara la historia también pide las tres: hoy esa historia es delicada, y una delicada las pide
  fabrica('declarada', 'Declarada por la historia', 'declared'),
].map(congelar));
const FACTORY_IDS = Object.freeze(FACTORY_RULES.map((r) => r.id));

/**
 * Los ids de tema que valen: los del catálogo (el núcleo y los paquetes que activa la organización). Si los paquetes no
 * se pueden leer, sólo los del núcleo, y el motivo (lo dice el problema de una regla con un tema de paquete).
 */
function topicIds() {
  try { return { ids: new Set(T.catalog({ extensions: [] }).topics.map((t) => t.id)), error: null }; } catch (e) {
    return { ids: new Set(T.TOPICS.map((t) => t.id)), error: String((e && e.message) || e).split('\n')[0] };
  }
}
/** Los ids de los modos de `tree`, también los archivados: una regla sigue sumando en un modo que alguien registró antes. */
function modeIds(tree) {
  return new Set(require('./work-modes.js').readModes({ tree }).all.map((m) => m.id));
}

/** Los problemas de `params` para un tema. */
function paramsProblems(topic, params, add) {
  if (topic === 'size') {
    if (!isObject(params) || Object.keys(params).join() !== 'maxFiles' || !Number.isInteger(params.maxFiles) || params.maxFiles < 1) {
      add('params', `el tema size lleva { maxFiles } con un entero mayor o igual que 1 (es ${show(params)})`);
    }
    return;
  }
  if (topic === 'folder') {
    if (!Array.isArray(params) || !params.length) { add('params', `el tema folder lleva una lista no vacía de { repo, glob } (es ${show(params)})`); return; }
    params.forEach((p, i) => {
      if (isObject(p)) for (const k of Object.keys(p)) if (!['repo', 'glob'].includes(k)) add(`params[${i}].${k}`, `clave desconocida (vale ${show(p[k])})`);
      const roto = T.carpetaRota(p);
      if (roto) { add(`params[${i}]`, roto); return; }
      // matchGlob escapa todo y no deja de compilar; el try es por si alguna vez cambia
      try { matchGlob('x', p.glob); } catch (e) { add(`params[${i}]`, `el glob ${show(p.glob)} no compila (${e.message})`); }
    });
    return;
  }
  if (!isObject(params) || Object.keys(params).length) add('params', `el tema ${topic} no lleva parámetros: tiene que ser {} (es ${show(params)})`);
}

/**
 * Los problemas de una regla; `[]` si vale. `key`: su clave en la sección. `topics`: lo que devuelve `topicIds()`;
 * `modes`: los ids de modo que valen (por defecto, los de este arnés).
 */
function validateRule(rule, { key, topics, modes } = {}) {
  const label = `regla «${key || (isObject(rule) && typeof rule.id === 'string' ? rule.id : '?')}»`;
  const out = [];
  const add = (k, m) => out.push(`${label}: ${k ? `${k}: ` : ''}${m}`);
  if (!isObject(rule)) { add('', `tiene que ser un objeto (es ${show(rule)})`); return out; }
  for (const k of Object.keys(rule)) if (!RULE_KEYS.includes(k)) add(k, `clave desconocida (vale ${show(rule[k])})`);
  for (const k of RULE_KEYS) if (rule[k] === undefined) add(k, 'falta');
  if (rule.version !== undefined && rule.version !== VERSION) add('version', `tiene que ser ${VERSION} (es ${show(rule.version)})`);
  if (rule.id !== undefined) {
    if (typeof rule.id !== 'string' || !ID_RE.test(rule.id) || rule.id.length > ID_MAX) add('id', `tiene que ser minúsculas, números y guiones, hasta ${ID_MAX} letras (es ${show(rule.id)})`);
    else if (key !== undefined && rule.id !== key) add('id', `tiene que ser igual a su clave en la sección, «${key}» (es ${show(rule.id)})`);
  }
  if (rule.name !== undefined && (typeof rule.name !== 'string' || !rule.name.trim() || /\p{Cc}/u.test(rule.name) || [...rule.name.normalize('NFC')].length > NAME_MAX)) add('name', `tiene que ser un texto no vacío de hasta ${NAME_MAX} letras, en un renglón (es ${show(rule.name)})`);
  const tps = topics || topicIds();
  if (rule.topic !== undefined) {
    if (typeof rule.topic !== 'string' || !tps.ids.has(rule.topic)) {
      add('topic', `el tema ${show(rule.topic)} no existe${tps.error ? ` (no pude leer los temas de los paquetes: ${tps.error})` : ''}`);
    } else if (rule.params !== undefined) paramsProblems(rule.topic, rule.params, add);
  }
  if (rule.modes !== undefined && rule.modes !== 'all') {
    if (!Array.isArray(rule.modes) || !rule.modes.length || !rule.modes.every((m) => typeof m === 'string')) add('modes', `tiene que ser "all" o una lista de ids de modo (es ${show(rule.modes)})`);
    else {
      const conocidos = modes || modeIds(ROOT);
      for (const m of rule.modes) if (!conocidos.has(m)) add('modes', `el modo «${m}» no existe`);
    }
  }
  if (rule.adds !== undefined) {
    if (!Array.isArray(rule.adds) || !rule.adds.length) add('adds', `tiene que ser una lista no vacía de ${ADDS.join(', ')} (es ${show(rule.adds)})`);
    else {
      for (const a of rule.adds) if (!ADDS.includes(a)) add('adds', `«${a}» no es un control: tiene que ser ${ADDS.join(', ')}`);
      if (new Set(rule.adds).size !== rule.adds.length) add('adds', 'un control está dos veces');
    }
  }
  if (rule.skippable !== undefined && typeof rule.skippable !== 'boolean') add('skippable', `tiene que ser true o false (es ${show(rule.skippable)})`);
  if (rule.state !== undefined && !STATES.includes(rule.state)) add('state', `tiene que ser ${STATES.join(', ')} (es ${show(rule.state)})`);
  if (rule.source !== undefined && !SOURCES.includes(rule.source)) add('source', `tiene que ser ${SOURCES.join(', ')} (es ${show(rule.source)})`);
  return out;
}

/** ¿La regla aplicada vale en este modo? `'all'` incluye a los modos que se creen después. */
function appliesToMode(rule, modeId) {
  return !!rule && rule.state === 'applied' && (rule.modes === 'all' || (Array.isArray(rule.modes) && rule.modes.includes(modeId)));
}

/** El `team-repos.json` de `tree` leído con el lector del arnés: `{ data, sectionProblems }`, o `{ error }`. Sin archivo, `{}`. */
function readTeamRepos(tree) {
  let text;
  try { text = fs.readFileSync(path.join(tree, 'team-repos.json'), 'utf8'); } catch (e) {
    if (e && e.code === 'ENOENT') return { data: null, sectionProblems: {} };
    return { error: `team-repos.json no se pudo leer (${e.code || e.message})` };
  }
  // el que lee el perfil es el del arnés: nunca se ejecuta código de la carpeta del perfil
  const r = require('./team-repos.js').parse(text.replace(/^﻿/, ''));
  if (!r.ok) return { error: `team-repos.json no se pudo leer (${r.problems.map((p) => `${p.path || 'el archivo'}: ${p.message}`).join('; ')})` };
  return { data: r.data, sectionProblems: r.sectionProblems || {} };
}

/** La sección, la lista de fábrica vista y los problemas de su forma. */
function readSection(tree) {
  const r = readTeamRepos(tree);
  if (r.error) return { section: undefined, baseline: undefined, problems: [`${r.error}: valen las reglas de fábrica`] };
  const problems = [];
  for (const [k, que] of [['work_rules', 'la sección no se usa, valen las reglas de fábrica'], ['work_rules_factory_baseline', 'la lista no se usa: las de fábrica que no están en la sección salen sugeridas']]) {
    for (const p of r.sectionProblems[k] || []) problems.push(`team-repos.json: ${p.path}: ${p.message}: ${que}`);
  }
  const data = r.data || {};
  return { section: data.work_rules, baseline: data.work_rules_factory_baseline, problems };
}

/**
 * Las reglas de la organización de `tree` (por defecto, el árbol de este arnés): `all` con su estado, `applied`,
 * `suggested`, `removed` y los problemas. Nunca tira y, sin sección, deja las nueve de fábrica aplicadas.
 */
function readRules({ tree = ROOT } = {}) {
  const { section, baseline, problems } = readSection(tree);
  const conSeccion = isObject(section) && Object.keys(section).some((k) => !isComment(k));
  const factory = (r, state = r.state) => ({ ...clone(r), state });
  let all;
  if (!conSeccion) all = FACTORY_RULES.map((r) => factory(r));
  else {
    const topics = topicIds();
    const modes = modeIds(tree);
    const propias = new Map();
    for (const [key, rule] of Object.entries(section)) {
      if (isComment(key)) continue;
      const ps = validateRule(rule, { key, topics, modes });
      const deFabrica = FACTORY_IDS.includes(key);
      if (ps.length) {
        problems.push(`regla «${key}» no se usa${deFabrica ? ' (queda la de fábrica, aplicada)' : ''}: ${ps.map((p) => p.replace(/^regla «[^»]*»: /, '')).join('; ')}`);
        if (deFabrica) propias.set(key, factory(FACTORY_RULES.find((r) => r.id === key), 'applied'));
        continue;
      }
      propias.set(key, clone(rule));
    }
    // una de fábrica que no está en la sección: sugerida si la organización no la vio (o no se sabe); si la vio y no
    // está, alguien sacó la entrada en lugar de escribir `removed`: sigue aplicada, con el problema
    const vista = Array.isArray(baseline) ? new Set(baseline) : new Set();
    all = FACTORY_RULES.map((r) => {
      if (propias.has(r.id)) return propias.get(r.id);
      if (vista.has(r.id)) {
        problems.push(`la regla de fábrica «${r.id}» no está en la sección y la organización ya la vio: borrar es escribir state: "removed"; vale aplicada`);
        return factory(r, 'applied');
      }
      return factory(r, 'suggested');
    });
    for (const [id, r] of propias) if (!FACTORY_IDS.includes(id)) all.push(r);
  }
  return {
    all,
    applied: all.filter((r) => r.state === 'applied'),
    suggested: all.filter((r) => r.state === 'suggested'),
    removed: all.filter((r) => r.state === 'removed'),
    problems,
  };
}

// ── las reglas propias de la organización ─────────────────────────────────────────────────────────────────────────

/** Las propias que no suman nada, con su motivo: las aplicadas que miran un tema que no se sabe con la lista de archivos. */
const idleRules = (rules) => rules.filter((r) => r.source === 'org' && !BY_FILES.includes(r.topic))
  .map((r) => `regla «${r.id}»: no suma nada: una regla propia mira una carpeta, la pantalla o el tamaño, no el tema «${r.topic}»`);

/**
 * El archivo de las reglas salteadas en un cambio. El cambio es el de la elección de su modo (`choice`: `{ en, huella_modo }`,
 * del registro o de `workMode`): con otro modo, o en otro cambio, no hay ninguna salteada. Está en la carpeta del estado
 * donde van las elecciones, que no se escribe a mano, y en la casa de la cuenta: con otro `HOME` es el mismo archivo.
 */
const skipsFile = (choice, home = require('./real-home.js').casaDeLaCuenta()) => path.join(require(path.join(PIPELINE_LIB, 'state-dir.js')).stateDir(home), 'work-mode-choices', 'skipped-rules',
  `${[choice.en, choice.huella_modo].map((x) => String(x).replace(/\W/g, '')).join('-')}.json`);

/** Las salteadas en ese cambio: `[{ id, name, adds, asked, en, zona }]`. Sin elección, o si el archivo no se lee, ninguna: las reglas corren. */
function skippedRules(choice, { home } = {}) {
  if (!choice || !choice.en || !choice.huella_modo) return [];
  try { return JSON.parse(fs.readFileSync(skipsFile(choice, home), 'utf8')).filter((s) => s && typeof s.id === 'string' && Array.isArray(s.adds)); } catch (_) { return []; }
}

/** Anota `skip` entre las salteadas de ese cambio. Tira si no puede escribir. */
function saveSkip(choice, skip, { home } = {}) {
  const file = skipsFile(choice, home);
  const before = skippedRules(choice, { home });
  if (!before.length && fs.existsSync(file)) process.stderr.write('⚠️  no pude leer qué reglas se saltearon antes en este cambio: ésas vuelven a pedir lo suyo.\n');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify([...before.filter((s) => s.id !== skip.id), skip])}\n`);
}

/**
 * Las reglas propias que deciden en el modo `modeId`, sin las salteadas en el cambio de `choice`, y en `problems` lo que no
 * se puede usar: nunca se calla. Un problema de una de fábrica no va: ésa la decide el riesgo de hoy.
 */
function ownRules(modeId, { tree = ROOT, choice = null, home } = {}) {
  const { applied, problems } = readRules({ tree });
  const skipped = skippedRules(choice, { home }).map((s) => s.id);
  const own = applied.filter((r) => r.source === 'org' && appliesToMode(r, modeId) && !skipped.includes(r.id));
  return { rules: own.filter((r) => BY_FILES.includes(r.topic)),
    problems: [...problems.filter((p) => !FACTORY_IDS.some((id) => p.includes(`«${id}»`))), ...idleRules(own)] };
}

/**
 * Cómo puede nombrar una regla al repo de `dir`. `root`: el nombre de su carpeta principal y, por su `origin`, «repo»,
 * «proyecto/repo» y «organización/repo»: la carpeta cambia de una máquina a otra, y dos proyectos pueden tener un repo que
 * se llama igual. `top` es la raíz del repo. Con `dir` adentro de otro repo, `prefix` es su ruta y `folder` su nombre; las dos
 * son null si git no las dijo. `known`: si se leyó el `origin`.
 */
function repoNames(dir) {
  const { mainOf, gitIn } = require('./sibling-copy.js');
  const id = require('./owner-approval.js').folderRepo(dir);
  const folder = path.basename(path.resolve(dir));
  const place = gitIn(dir, ['rev-parse', '--show-toplevel', '--show-prefix']);
  const [top, prefix = ''] = place.code === 0 ? place.out.split(/\r?\n/) : [null, null];
  return {
    root: [path.basename(mainOf(dir) || path.resolve(dir)), ...(id ? [id.repo, ...[id.project, id.org].filter(Boolean).map((x) => `${x}/${id.repo}`)] : [])],
    top, prefix, folder, known: Boolean(id),
  };
}

/** Si `file` cae en `glob`. Una carpeta escrita sin comodines («docs», «docs/») alcanza todo lo que tiene adentro. */
const reaches = (file, glob) => matchGlob(file, glob) || (!/[*{]/.test(glob) && matchGlob(file, `${glob.replace(/\/+$/, '')}/**`));

/** El primer archivo que cae en una carpeta de la regla, null si ninguno, o undefined si no se sabe si es este repo. */
function inFolder(rule, files, names) {
  const named = (list) => rule.params.filter((p) => list.some((n) => sameName(n, p.repo)));
  const fromRoot = named(names.root);
  const fromHere = names.prefix ? named([names.folder]) : [];
  const file = files.find((f) => fromRoot.some((p) => reaches(fromTop(f, names), p.glob)) || fromHere.some((p) => reaches(f, p.glob)));
  if (file) return file;
  return names.prefix !== null && (names.known || fromRoot.length || fromHere.length) ? null : undefined;
}

/** La ruta de `file` (relativa a la carpeta del trabajo) desde la raíz de su repo; con «../» adelante, está afuera. */
const fromTop = (file, names) => path.posix.normalize(`${names.prefix || ''}${file}`);

/** La ruta de `file` desde la carpeta del trabajo. Una entera se mide contra la raíz que dijo git, que viene sin enlaces. */
function fromWork(file, repo, names) {
  if (!path.isAbsolute(file)) return file;
  const relative = (root) => path.relative(root, file).split(path.sep).join('/');
  const top = names.top ? relative(names.top) : '../';
  return top.startsWith('../') || path.isAbsolute(top) ? relative(path.resolve(repo)) : path.posix.relative(names.prefix, top);
}

/**
 * Lo que suman las reglas propias del modo `modeId` por `files` (relativos a `repo`, o enteros si están afuera de esa
 * carpeta): un hit por regla, con su primer archivo. Mira todo el repo aunque el trabajo sea en una carpeta de adentro; lo
 * de otro repo no lo mira, y lo dice. El tamaño se cuenta por repo. `hasPlan`: si el modo aprueba un plan; sin él, una
 * regla que sólo pide el plan de una persona no suma nada, y se dice.
 */
function ownHits({ files: given, repo, modeId, hasPlan = true, ...of }) {
  if (!modeId) return { hits: [], unmeasured: [] };
  const { rules, problems } = ownRules(modeId, of);
  const unmeasured = [...problems];
  if (!repo || !given.length || !rules.length) return { hits: [], unmeasured };
  const names = repoNames(repo);
  const name = path.basename(path.resolve(repo));
  const all = [...new Set(given.map((f) => fromWork(f, repo, names)))];
  const files = all.filter((f) => !path.isAbsolute(f) && !fromTop(f, names).startsWith('../'));
  const other = all.filter((f) => !files.includes(f));
  if (other.length) unmeasured.push(`las reglas propias no miran ${other[0]}${other.length > 1 ? ` y ${other.length - 1} más` : ''}: queda afuera del repo de este trabajo`);
  const hits = [];
  for (const r of rules) {
    const hit = (archivo, por) => {
      hits.push({ regla: r.id, nombre: r.name, tema: r.topic, archivo, por, adds: [...r.adds] });
      if (!hasPlan && r.adds.every((a) => a === 'human-plan')) unmeasured.push(`regla «${r.id}»: no suma nada: pide que una persona apruebe el plan, y este modo no tiene plan`);
    };
    if (r.topic === 'folder') {
      const file = inFolder(r, files, names);
      if (file === undefined) unmeasured.push(`regla «${r.id}»: no pude saber de qué repo es ${repo}`);
      if (file) hit(file, file);
      continue;
    }
    const seen = T.detect({ files: files.map((file) => ({ repo: name, file })), roots: { [name]: repo }, params: { [r.topic]: r.params },
      catalog: { detectors: T.CORE_DETECTORS.filter((d) => d.topic === r.topic) } }).hits[0];
    if (seen) hit(seen.file, seen.texto);
  }
  return { hits, unmeasured };
}

// ── la conversión de las carpetas de hoy ───────────────────────────────────────────────────────────────────────────

/** El id de un repo para el id de una regla: minúsculas, números y guiones. */
const slug = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/**
 * Las reglas `folder` de un clon: `{ reglas, problemas, avisos }`. Tira si `.tycon/advisors.yaml` o `.tycon/advisors.yml`
 * existe y no se lee. Si git no contesta en el clon, avisa; si además la carpeta es una copia (`<x>--wt-<y>`), es un problema.
 * `concurrency_paths:` hoy se compara con `comoPatron` (batch-scope.js) y una regla `folder` con `matchGlob`: cada ruta
 * se traduce para cubrir lo mismo. `deep_review_always_paths:` ya se compara con `matchGlob`: pasa tal cual.
 */
function convertirRepo(dir) {
  const carpeta = path.basename(path.resolve(dir));
  const avisos = [];
  const problemas = [];
  // una copia de trabajo (`<repo>--wt-<x>`) es el mismo repo: la regla lleva el nombre de la carpeta principal
  let repo = carpeta;
  if (fs.existsSync(path.join(dir, '.git'))) {
    const main = require('./sibling-copy.js').mainOf(dir);
    if (!main) {
      // git no contesta (un puntero roto, `safe.directory`, git fuera del PATH): no se sabe de qué repo es la carpeta
      avisos.push(`repo «${carpeta}»: git no contesta en ${dir}; la regla queda con el nombre de la carpeta`);
      const copia = /^(.+)--wt-.+$/.exec(carpeta);
      if (copia) problemas.push(`repo «${carpeta}»: parece una copia de «${copia[1]}» y git no contesta: la regla quedaría con el nombre de la copia y nunca coincidiría con el repo; convertí el clon principal`);
    } else if (path.basename(main) !== carpeta) {
      repo = path.basename(main);
      avisos.push(`repo «${carpeta}»: es una copia de «${repo}»; la regla queda con el nombre «${repo}»`);
    }
  }
  // un archivo de configuración que existe y no se lee no pasa por «nada que convertir»: tira con su nombre
  for (const n of ['advisors.yaml', 'advisors.yml']) {
    const f = path.join(dir, '.tycon', n);
    try { fs.readFileSync(f, 'utf8'); } catch (e) {
      if (e && e.code === 'ENOENT') continue;
      throw Object.assign(new Error(`no puedo leer .tycon/${n} de ${dir} (${e.code || e.message})`), { code: e.code, conArchivo: true });
    }
  }
  const scope = require(path.join(PIPELINE_LIB, 'batch-scope.js'));
  const { deepReviewAlwaysPaths } = require(path.join(PIPELINE_LIB, 'pipeline-risk.js'));
  const reglas = [];
  const concurrencia = [];
  // una ruta equivocada no pasa callada por «nada que convertir» (la superficie también se lee de advisors.yml)
  if (!['advisors.yaml', 'advisors.yml'].some((n) => fs.existsSync(path.join(dir, '.tycon', n)))) avisos.push(`repo «${repo}»: no tiene .tycon/advisors.yaml: nada que convertir`);
  for (const p of scope.rutasDeConcurrencia(dir)) {
    const yo = `repo «${repo}»: concurrency_paths ${show(p)}`;
    const roto = T.carpetaRota({ repo, glob: p });
    if (roto) { problemas.push(`${yo}: ${roto}`); continue; }
    if (/[?{}]|\*{3,}/.test(p) || (!p.includes('/') && p.includes('*'))) {
      problemas.push(`${yo}: no tiene una traducción exacta (hoy «?» es un carácter, las llaves son literales, «***» cubre otra cosa y un patrón sin «/» mira sólo la raíz): escribila a mano`);
      continue;
    }
    if (!p.includes('/')) {
      concurrencia.push(`${p}/**`);
      avisos.push(`${yo}: pasa a ${show(`${p}/**`)}; un archivo suelto de la raíz llamado ${show(p)} ya no queda cubierto`);
      continue;
    }
    concurrencia.push(...(p.endsWith('**') ? [p] : [p, `${p}/**`]));
  }
  const superficie = [];
  for (const p of deepReviewAlwaysPaths(dir)) {
    const roto = T.carpetaRota({ repo, glob: p });
    if (roto) { problemas.push(`repo «${repo}»: deep_review_always_paths ${show(p)}: ${roto}`); continue; }
    superficie.push(p);
  }
  const s = slug(repo);
  const regla = (pre, name, globs, adds) => {
    const id = `${pre}-${s}`;
    if (!s || id.length > ID_MAX) { problemas.push(`repo «${repo}»: su nombre no da un id de regla de hasta ${ID_MAX} letras (${show(id)}): escribila a mano`); return; }
    // cada regla con su propia lista de controles: modificar una salida no toca las otras ni a `FULL`
    reglas.push({ version: VERSION, id, name: `${name} de ${repo}`.slice(0, NAME_MAX), topic: 'folder',
      params: [...new Set(globs)].map((glob) => ({ repo, glob })), modes: 'all', adds: [...adds], skippable: false, state: 'applied', source: 'converted' });
  };
  // una carpeta de concurrency_paths deja hoy la corrida delicada, y una delicada pide el pase: las tres, como la de superficie
  if (concurrencia.length) regla('concurrencia', 'Concurrencia', concurrencia, FULL);
  if (superficie.length) regla('superficie', 'Superficie compartida', superficie, FULL);
  return { reglas, problemas, avisos };
}

/** La sección convertida para `tree` y los clones de `repos`: `{ salida, problemas, avisos }`, o `{ error }`. */
function convert({ tree, repos }) {
  const r = readTeamRepos(tree);
  if (r.error) return { error: r.error };
  // sin el archivo, la carpeta no es la del perfil (o la ruta está mal tipeada): imprimir las de fábrica para reemplazar
  // la sección perdería lo que la organización escribió
  if (r.data === null) return { error: `no encuentro team-repos.json en ${tree}: ¿es la carpeta del perfil?` };
  // una sección escrita con la forma rota no se reemplaza por la de fábrica: se perdería lo que la organización decidió
  const rotas = ['work_rules', 'work_rules_factory_baseline'].flatMap((k) => (r.sectionProblems[k] || []).map((p) => `${p.path}: ${p.message}`));
  if (rotas.length) return { error: `team-repos.json tiene la sección de reglas con la forma rota (${rotas.join('; ')}): arreglala antes de convertir` };
  const data = r.data || {};
  const problemas = [];
  const avisos = [];
  const convertidas = [];
  const deQuien = new Map();
  for (const dir of repos) {
    let c;
    try { c = convertirRepo(dir); } catch (e) {
      return { error: e && e.conArchivo ? e.message : `no puedo leer .tycon/advisors.yaml de ${dir} (${e.code || e.message})` };
    }
    problemas.push(...c.problemas);
    avisos.push(...c.avisos);
    for (const x of c.reglas) {
      // dos clones con la misma carpeta final darían el mismo id: la segunda se perdería sin decirlo
      if (deQuien.has(x.id)) { problemas.push(`${dir} y ${deQuien.get(x.id)} dan la misma regla «${x.id}» (la misma carpeta final): escribila a mano`); continue; }
      deQuien.set(x.id, dir);
      convertidas.push(x);
    }
  }
  convertidas.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const existente = isObject(data.work_rules) && Object.keys(data.work_rules).some((k) => !isComment(k)) ? data.work_rules : null;
  const work_rules = existente ? clone(existente) : Object.fromEntries(FACTORY_RULES.map((x) => [x.id, clone(x)]));
  // lo ya escrito no se toca; si no cubre lo mismo que el clon de hoy, se dice
  // sin depender del orden de las claves ni del de las entradas: `{ glob, repo }` y `{ repo, glob }` cubren lo mismo
  const ordenado = (v) => (Array.isArray(v) ? v.map(ordenado).map((x) => JSON.stringify(x)).sort().map((x) => JSON.parse(x))
    : isObject(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, ordenado(v[k])])) : v);
  const huella = (x) => JSON.stringify(isObject(x) ? [ordenado(x.params), x.topic] : x);
  for (const x of convertidas) {
    if (!(x.id in work_rules)) work_rules[x.id] = x;
    else if (huella(work_rules[x.id]) !== huella(x)) problemas.push(`la regla «${x.id}» ya está escrita y no cubre lo mismo que ${deQuien.get(x.id)}: no la toco; revisala a mano`);
  }
  // la lista de fábrica vista: la de la organización si ya tenía la sección; si no, las de esta versión
  const baseline = existente ? (Array.isArray(data.work_rules_factory_baseline) ? data.work_rules_factory_baseline : undefined) : [...FACTORY_IDS];
  return { salida: { work_rules, ...(baseline ? { work_rules_factory_baseline: baseline } : {}) }, problemas, avisos };
}

// ── la línea de comandos ─────────────────────────────────────────────────────────────────────────────────────────

/** Si la capa pide una versión del arnés que no conoce las reglas: una máquina vieja rechazaría la capa entera. */
function versionProblems(tree) {
  let doc;
  try { doc = JSON.parse(fs.readFileSync(path.join(tree, 'team-repos.json'), 'utf8').replace(/^﻿/, '')); } catch (_) { return []; }
  if (!isObject(doc) || (doc.work_rules === undefined && doc.work_rules_factory_baseline === undefined)) return [];
  const req = require('./work-modes.js').layerRequires(tree);
  if (!req) return [];
  if (req.error) return [req.error];
  const ORG = require('./org-config.js');
  if (ORG.versionAtLeast(req.version, ORG.WORK_RULES_SINCE)) return [];
  return [`la capa pide el arnés ${req.version} (${req.from}) y work_rules lo conoce desde ${ORG.WORK_RULES_SINCE}: una máquina con un arnés anterior rechazaría la capa entera; subí la versión que pide la capa`];
}

const USO = 'uso: node scripts/lib/work-rules.js check [--tree <carpeta>] | list --json [--tree <carpeta>] | convert --tree <perfil> --repo <clon>…';

/** ¿Se puede leer la carpeta? null si sí; el motivo si no. */
function carpetaIlegible(dir) {
  try {
    if (!fs.statSync(dir).isDirectory()) return 'no es una carpeta';
    fs.readdirSync(dir);
    return null;
  } catch (e) { return e.code || e.message; }
}

function main(argv, { out = (s) => process.stdout.write(`${s}\n`), err = (s) => process.stderr.write(`${s}\n`) } = {}) {
  const [cmd, ...rest] = argv;
  const o = { tree: null, repos: [], json: false, mala: null };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--tree') o.tree = rest[++i];
    else if (rest[i] === '--repo') o.repos.push(rest[++i]);
    else if (rest[i] === '--json') o.json = true;
    else o.mala = rest[i];
  }
  // sin `--tree` mira el árbol del arnés; un `--tree` vacío (una variable sin definir) es uso equivocado
  const usoMalo = !['check', 'list', 'convert'].includes(cmd) || o.mala || (o.tree !== null && !o.tree) || o.repos.some((r) => !r)
    || (cmd === 'convert' && (!o.tree || !o.repos.length)) || (cmd !== 'convert' && o.repos.length) || (cmd === 'list' && !o.json);
  if (usoMalo) { err(USO); return 2; }
  const tree = path.resolve(o.tree || ROOT);
  for (const dir of [tree, ...o.repos]) {
    const m = carpetaIlegible(dir);
    if (m) { err(`work-rules: no puedo leer la carpeta ${dir} (${m})`); return 2; }
  }
  if (cmd === 'convert') {
    const c = convert({ tree, repos: o.repos });
    if (c.error) { err(`work-rules: ${c.error}`); return 2; }
    out(JSON.stringify(c.salida, null, 2));
    for (const a of c.avisos) err(`aviso: ${a}`);
    for (const p of c.problemas) err(`problema: ${p}`);
    return c.problemas.length ? 1 : 0;
  }
  const r = readRules({ tree });
  const problems = [...r.problems, ...idleRules(r.applied), ...versionProblems(tree)];
  if (cmd === 'list') {
    out(JSON.stringify(r, null, 2));
    for (const p of problems.slice(r.problems.length)) err(`work-rules: ${p}`);
    return problems.length ? 1 : 0;
  }
  const estado = { applied: 'aplicada', suggested: 'sugerida', removed: 'borrada' };
  const lines = [`reglas de ${tree}:`];
  for (const x of r.all) {
    const modos = x.modes === 'all' ? 'todos los modos' : x.modes.join(', ');
    lines.push(`  ${x.state === 'applied' ? '·' : x.state === 'suggested' ? '?' : '✕'} ${x.id} — ${x.name} (${estado[x.state]}): tema ${x.topic}, ${modos}, suma ${x.adds.join(', ')}${x.skippable ? ', salteable' : ''}`);
  }
  if (problems.length) {
    lines.push(`${problems.length} problema(s):`);
    for (const p of problems) lines.push(`  ✖ ${p}`);
  } else lines.push('sin problemas');
  out(lines.join('\n'));
  return problems.length ? 1 : 0;
}

module.exports = {
  VERSION, RULE_KEYS, ADDS, STATES, SOURCES, FACTORY_RULES, FACTORY_IDS, validateRule, readRules, appliesToMode, skippedRules, saveSkip, ownRules, ownHits, convert, slug, main,
};

if (require.main === module) process.exitCode = main(process.argv.slice(2));
