#!/usr/bin/env node
'use strict';
/**
 * story-without-bmad.js — la historia de un repo sin proyecto BMAD (el modo primera vez de tycon-create-story).
 *
 *   node story-without-bmad.js mode  --repo <dir> [--epic-map <ruta del mapa>]
 *   node story-without-bmad.js write --repo <dir> --answers <archivo.json> [--number <1.N>]
 *
 * `mode` decide el modo por lo que hay en el repo, no por lo que infiera el modelo: con `_bmad/bmm/config.yaml` es el
 * flujo de BMAD (`{"mode":"bmad"}`). Sin él, primero mira si `tycon-create-epics` dejó historias que sólo existen en un
 * mapa de épicas (`{"mode":"epics"}`, por `.tycon/epic-maps.jsonl` o buscando; `--epic-map` es el mapa que nombró la
 * persona), y frena si hay historias `backlog` reservadas sin su mapa. Si no, mira si el producto ya tiene historias: las del propio repo con
 * otra numeración (A-1, AP-2), el repo de historias que declara `.tycon/advisors.yaml → stories.repo` (relativo al
 * repo; `stories.remote` dice qué clonar; es opcional) y, si no declara ninguno, los otros repos del mismo producto
 * (lib/product-siblings.js: compañeros declarados, o al lado y en el mismo proyecto de su remoto). Con alguno,
 * `{"mode":"existing", places, ask, message}`: dónde están, cuántas y cómo numeran, y la pregunta cuando hay más de un
 * lugar. Las que un producto tiene en `.specs/`, donde las pone el alta, son `existing` con cualquier numeración. Con el
 * repo declarado sin clonar, sale 2 diciendo qué clonar. Sólo sin nada de eso es el modo primera vez, con la carpeta (la
 * que tiene historias; si no, `.specs/`, `specs/` o `stories/`, la primera que exista, o `stories/`), el número siguiente
 * de la primera épica y la carpeta absoluta.
 * `--this-repo` (cuando la persona dice que este repo arranca solo) no mira los otros repos del producto.
 *
 * El número lo da story-number.js, que mira también las otras copias del repo en la máquina y las ramas remotas: otra sesión
 * pudo haberlo tomado. `mode` lo dice con lo que ya está traído; `write` trae las ramas antes. Con una duda (no pudo traer las
 * ramas, o una nombra un número sin historia), `mode` la da en `doubts` y `write` no escribe: la dice, y la persona elige con
 * `--number`.
 *
 * `write` escribe la historia desde las respuestas ya convertidas en criterios y pruebas. El formato sale de acá y no
 * de la memoria del modelo: así la historia pasa el lint y el recorrido la encuentra. Valida todo antes de escribir
 * (sale 2 con el motivo en llano y sin escribir nada), nunca pisa un archivo y escribe de una vez. Al terminar deja
 * constancia en la carpeta de estado del arnés (`first-time-stories/`): `pipeline.js start` cambia de rama solo
 * únicamente para una historia con la marca `origin: first-time` Y esa constancia, así la marca escrita a mano no
 * alcanza. El agente no escribe en la carpeta de estado (el portón de escrituras lo niega).
 *
 * Formato de las respuestas (JSON):
 *   { title, asA, iWant, soThat,
 *     criteria: [{ given, when, then, failure? }],          // numerados 1..N en ese orden
 *     tests:    [{ name, criterion, level?, scenario, expected }],
 *     outOfScope?: [texto], filesToCreate?: [ruta], filesToModify?: [ruta],
 *     verify?: [comando] }                                 // cómo se corren las pruebas, un comando por renglón
 *
 * La historia nace limpia para el validador de historias: `sprint: 1`, la salvaguarda como primera tarea, «Lo que NO
 * hay que hacer» y «Cómo verificar que funciona» con los comandos. Sin `verify`, el comando sale del repo (`npm test`
 * con un `package.json` que declara `scripts.test`); si no se puede saber, no escribe: un comando inventado es el que
 * después corre el probador en vivo.
 */
const fs = require('fs');
const path = require('path');

const PIPELINE_LIB = path.join(__dirname, '..', '..', 'tycon-pipeline', 'scripts', 'lib');
const { probeStoryFile, declaredStoryId } = require(path.join(PIPELINE_LIB, 'story-discovery.js'));
const { productSiblings } = require(path.join(PIPELINE_LIB, 'product-siblings.js'));
const { writeRecord, RECORD_DIR } = require(path.join(PIPELINE_LIB, 'first-time-record.js'));
const { companionRoots, resolveDeclared } = require(path.join(PIPELINE_LIB, 'companion-repos.js'));
const { nearestGitFolder, realPath, relativeInside } = require(path.join(PIPELINE_LIB, 'path-resolver.js'));
const { collect } = require(path.join(__dirname, 'story-number.js'));

const BMAD_CONFIG = path.join('_bmad', 'bmm', 'config.yaml');
const EPIC = 1;
// Las carpetas de historias de un repo sin BMAD 6, en orden: la única lista, para la carpeta, el número y el mapa de
// épicas. `.specs/` es la que pone el alta de productos: una carpeta por tema, con `epics.md` y `sprint-status.yaml` al lado.
const PRODUCT_DIR = '.specs';
const SPECS_DIRS = [PRODUCT_DIR, 'specs'];
const STORY_DIRS = [...SPECS_DIRS, 'stories'];

class Refusal extends Error {}

function arg(argv, flag) {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : null;
}

function isBmad(repo) {
  return fs.existsSync(path.join(repo, BMAD_CONFIG));
}

// ── Después de la limpieza de BMAD 6 que hace la 7 ───────────────────────────────────────────────────────────────────
// La limpieza de la 7 (`migrate_v6.py --clean`) copia `_bmad/` a `.v6-v7-migration-backup-<fecha>/` y borra
// `_bmad/bmm/config.yaml`. El repo sigue siendo un proyecto BMAD con sus historias: sin esto, el modo caía a «primera
// vez» y, con las historias en la carpeta de salida de BMAD, proponía una 1.1 en `stories/`.
// el nombre que pone la 7: la fecha (`AAAAMMDD-HHMM`), y segundos o un número si se repite. Otro nombre no es un respaldo
const BACKUP_NAME = /^\.v6-v7-migration-backup-\d{8}-\d{4}(?:\d{2})?(?:-\d+)?$/;
// Sin respaldo, las carpetas de historias de la 6 por su nombre. `specs/` cuenta sólo si tiene una historia en el formato
// propio de la 6 (sin cabecera, con `Status:`): también es la carpeta de las historias de primera vez y de las que deja
// `tycon-create-epics` con su `sprint-status.yaml` en un repo con la 7. Unas historias con cabecera, numeradas por épica,
// en `specs/` igual se ven: el modo `existing` las nombra y no propone una 1.1
const V6_STORY_DIRS = ['_bmad-output/implementation-artifacts', 'specs/implementation-artifacts'];

/**
 * La configuración de BMAD 6: `_bmad/bmm/config.yaml` o la del respaldo más nuevo de la limpieza. Un respaldo es una
 * carpeta con el nombre de la 7 y una configuración que se puede leer: otra cosa con un nombre parecido no tapa al bueno.
 */
function v6Config(repo) {
  const own = path.join(repo, BMAD_CONFIG);
  if (fs.existsSync(own)) return { file: own, from: BMAD_CONFIG };
  let names = [];
  try { names = fs.readdirSync(repo).filter((n) => BACKUP_NAME.test(n)); } catch { return null; }
  // con el mismo formato de fecha, el orden de los números es el de la fecha (también `-1200-10` después de `-1200-2`)
  for (const n of names.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).reverse()) {
    try {
      if (!fs.lstatSync(path.join(repo, n)).isDirectory()) continue;
      const file = path.join(repo, n, BMAD_CONFIG);
      fs.readFileSync(file, 'utf8');
      return { file, from: path.join(n, BMAD_CONFIG).split(path.sep).join('/') };
    } catch { /* no es un respaldo que se pueda leer: el anterior */ }
  }
  return null;
}

/** Un valor de la configuración de la 6 (una clave de primer nivel), sin comillas, con `{project-root}` por el repo. */
function v6Value(txt, key, repo) {
  const m = new RegExp(`^${key}\\s*:\\s*(.+?)\\s*(?:#.*)?$`, 'm').exec(txt || '');
  if (!m) return null;
  const v = m[1].trim().replace(/^(['"])(.*)\1$/, '$2').replace(/\{project-root\}/g, repo);
  return v || null;
}

/**
 * ¿Tiene la carpeta, o una de sus subcarpetas, una historia en el formato propio de la 6 (`<e>-<n>-*.md`, sin cabecera
 * y con `Status:`)? El número de épica y el de historia son cortos: una nota con nombre de fecha (`AAAA-MM-DD-…`) no es una historia.
 */
function hasV6FormatStory(dir, without = []) {
  let files = [];
  try { files = markdownFiles(dir).filter((f) => /^\d{1,3}-\d{1,3}-.*\.md$/.test(path.basename(f)) && !underAny(f, without)); } catch { return false; }
  return files.some((f) => {
    const head = (readOrNull(f) || '').slice(0, 2000);
    return !head.startsWith('---') && /^Status\s*:\s*\S/m.test(head);
  });
}

/** ¿Está el archivo dentro de alguna de esas carpetas? */
const underAny = (f, dirs) => dirs.some((d) => f.startsWith(d + path.sep));

/** ¿Tiene la carpeta historias, con la cabecera del arnés o en el formato de la 6, fuera de las carpetas `without`? */
function hasStories(dir, without = []) {
  if (hasV6FormatStory(dir, without)) return true;
  try { return markdownFiles(dir).some((f) => !underAny(f, without) && probeStoryFile(f)); } catch { return false; }
}

/**
 * Los caminos de un repo que la limpieza dejó sin `_bmad/bmm/config.yaml`, o null. Del respaldo, si dice dónde están las
 * historias; si no, de la carpeta de historias de la 6, en un repo con `_bmad/` (la 7, o lo que dejó la 6): la que tiene
 * historias, y con historias en dos, ninguna (`implementation_artifacts: null` y las dos en
 * `implementation_artifacts_candidates`, para que la persona elija). Un repo sin `_bmad/` no es un proyecto BMAD si su
 * respaldo apunta a una carpeta que ya no existe: dejó BMAD.
 */
function cleanedPaths(repo) {
  if (isBmad(repo)) return null;
  const cfg = v6Config(repo);
  const conBmad = fs.existsSync(path.join(repo, '_bmad'));
  if (!cfg && !conBmad) return null;
  let txt = '';
  if (cfg) { try { txt = fs.readFileSync(cfg.file, 'utf8'); } catch { txt = ''; } }
  const abs = (v) => (v ? path.resolve(repo, v) : null);
  let impl = abs(v6Value(txt, 'implementation_artifacts', repo));
  if (impl && !conBmad && !fs.existsSync(impl)) return null;
  let from = impl ? cfg.from : 'carpetas';
  let candidates = null;
  if (!impl) {
    if (!conBmad) return null;
    const dirs = V6_STORY_DIRS.map((d) => path.join(repo, d));
    if (hasV6FormatStory(path.join(repo, 'specs'))) dirs.push(path.join(repo, 'specs'));
    const existing = dirs.filter((d) => fs.existsSync(d));
    // una carpeta contenida en otra es la misma fuente si la de afuera no tiene historias propias fuera de la de adentro:
    // entonces vale la más profunda. Con historias propias en las dos, son dos fuentes y la persona elige
    const conHistorias = existing.filter((c) => hasStories(c));
    const withStories = conHistorias.filter((c) => {
      const hijas = conHistorias.filter((o) => o !== c && o.startsWith(c + path.sep));
      return !hijas.length || hasStories(c, hijas);
    });
    // una carpeta de la 6 vacía vale sólo si las historias no están en otro lado: si una de `STORY_DIRS` tiene, el
    // modo sigue como sin BMAD (las nombra `existing`, o las toma `epics`)
    const elsewhere = () => STORY_DIRS.some((d) => hasStories(path.join(repo, d)));
    if (withStories.length > 1) candidates = withStories;
    else impl = withStories[0] || (existing.length && !elsewhere() ? existing[0] : null);
    if (!impl && !candidates) return null;
  }
  const planning = abs(v6Value(txt, 'planning_artifacts', repo))
    || ['_bmad-output/planning-artifacts', 'specs/planning-artifacts'].map((d) => path.join(repo, d)).find((d) => fs.existsSync(d))
    || path.join(repo, '_bmad-output', 'planning-artifacts');
  const out = { implementation_artifacts: impl, planning_artifacts: planning, project_name: v6Value(txt, 'project_name', repo) || path.basename(repo) };
  if (candidates) out.implementation_artifacts_candidates = candidates;
  for (const k of ['user_name', 'communication_language', 'document_output_language', 'user_skill_level']) {
    const v = v6Value(txt, k, repo);
    if (v) out[k] = v;
  }
  // de dónde salió la carpeta de historias, y de dónde los nombres si salieron de otro lado
  out.from = from;
  if (cfg && from !== cfg.from) out.config_from = cfg.from;
  return out;
}

/** ¿Es un proyecto BMAD 6, con su configuración o con lo que dejó la limpieza de la 7? */
function bmadProject(repo) {
  return isBmad(repo) || cleanedPaths(repo) !== null;
}

/**
 * Los .md de la carpeta y sus subcarpetas, a cualquier profundidad. Lo que no se puede leer frena: un número no se adivina.
 * `above`: las carpetas de arriba, por su ruta real; un enlace que vuelve a una de ellas no se recorre de nuevo.
 */
function markdownFiles(dir, above = []) {
  let entries;
  let real;
  try {
    real = fs.realpathSync(dir);
    if (above.includes(real)) return [];
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT' && !above.length) return [];
    throw new Refusal(`no pude leer ${dir} para saber qué número le toca a la historia (${e.code || e.message})`);
  }
  const out = [];
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    // Un enlace cuenta como lo que apunta: una historia enlazada también tiene número.
    let kind = e;
    if (e.isSymbolicLink()) {
      try { kind = fs.statSync(p); } catch (err) {
        throw new Refusal(`no pude leer ${p} para saber qué número le toca a la historia (${err.code || err.message})`);
      }
    }
    if (kind.isDirectory()) out.push(...markdownFiles(p, [...above, real]));
    else if (kind.isFile() && e.name.endsWith('.md')) {
      try { fs.accessSync(p, fs.constants.R_OK); } catch (err) {
        throw new Refusal(`no pude leer ${p} para saber qué número le toca a la historia (${err.code || err.message})`);
      }
      out.push(p);
    }
  }
  return out;
}

const EPIC_NUMBER = new RegExp(`^${EPIC}\\.(\\d+)$`);
// el número en el nombre del archivo: la épica y la historia separadas por guion o punto, con o sin `story-` delante
// (una épica de dos cifras que termina igual no cuenta)
const EPIC_NUMBER_IN_NAME = new RegExp(`(?:^|\\D)${EPIC}[-.](\\d+)(?=\\D|$)`);
const READ_LIMIT = 256 * 1024;

/**
 * El número de la primera épica que ocupa un .md, o 0. Más tolerante que `probeStoryFile`: acepta el BOM, un `story:`
 * con un comentario al final y una historia sin `status:`. Si el .md dice `story:` y aun así no se lee el número, cuenta
 * el de su nombre: el número siguiente no puede pisar una historia que existe.
 */
function epicNumberOf(file) {
  const s = probeStoryFile(file);
  const probed = s && String(s.id).match(EPIC_NUMBER);
  if (probed) return Number(probed[1]);
  let text;
  try {
    const fd = fs.openSync(file, 'r');
    try { const buf = Buffer.alloc(READ_LIMIT); text = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, READ_LIMIT, 0)); } finally { fs.closeSync(fd); }
  } catch (err) {
    throw new Refusal(`no pude leer ${file} para saber qué número le toca a la historia (${err.code || err.message})`);
  }
  const declared = declaredStoryId(text);
  const own = declared && declared.replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '').trim().match(EPIC_NUMBER);
  if (own) return Number(own[1]);
  if (!/^\s*story\s*:/im.test(text)) return 0;
  const named = path.basename(file, '.md').match(EPIC_NUMBER_IN_NAME);
  return named ? Number(named[1]) : 0;
}

/**
 * La carpeta de las historias y el número siguiente de la primera épica: `{ folder, dir, number, used, doubts }`. Lo da
 * story-number.js, con todas las de `STORY_DIRS` de esta copia, de las otras copias y de las ramas; en las copias se mira
 * también el `story:` de cada .md, que puede no estar en el nombre. Lo que no se puede leer de ésta frena; de otra, es una
 * duda. Un repo sin git no tiene otras copias ni ramas: alcanza con lo suyo. `fetch`: trae antes las ramas remotas.
 */
function nextStory(repo, { fetch = false } = {}) {
  const { folder, dir } = storiesOf(repo);
  const known = STORY_DIRS.flatMap((d) => markdownFiles(path.join(repo, d))).map((f) => ({ n: epicNumberOf(f), where: f })).filter((x) => x.n);
  const root = nearestGitFolder(repo);
  // como lo decide git: una carpeta `.git` sin HEAD no es un repo; en otra copia de trabajo, `.git` es un archivo
  const inGit = root && (fs.existsSync(path.join(root, '.git', 'HEAD')) || fs.statSync(path.join(root, '.git')).isFile());
  if (!inGit) return { folder, dir, number: `${EPIC}.${Math.max(0, ...known.map((x) => x.n)) + 1}`, used: known, doubts: [] };
  const inside = relativeInside(root, realPath(repo)) || '';
  const { next, used, doubts } = collect({ repo: root, epic: EPIC, specs: STORY_DIRS.map((d) => path.posix.join(inside, d)), known, fetch, numberInside: epicNumberOf });
  return { folder, dir, number: next, used, doubts };
}

/** El número de la historia que se va a escribir: el siguiente, o el que eligió la persona si nadie lo tomó. Con duda, no elige. */
function numberToWrite({ number, used, doubts }, asked) {
  if (asked === null) {
    if (!doubts.length) return number;
    const said = doubts.slice(0, 3).map((d) => sane(d).slice(0, 300)).join('; ');
    throw new Refusal(`no escribí la historia: no estoy seguro de qué número le toca, otra sesión pudo haberlo tomado: ${said}${doubts.length > 3 ? `; y ${doubts.length - 3} más` : ''}. Saldría la ${number}. Preguntale a la persona qué número lleva y repetí el comando con --number <número>`);
  }
  if (!/^[1-9]\d{0,2}$/.test(asked.startsWith(`${EPIC}.`) ? asked.slice(`${EPIC}.`.length) : '')) throw new Refusal(`no escribí la historia: --number lleva un número como ${EPIC}.4, y llegó «${shown(asked)}»`);
  const taken = used.find((u) => `${EPIC}.${u.n}` === asked);
  if (taken) throw new Refusal(`no escribí la historia: la ${asked} ya está tomada, en ${shown(taken.where)}. Saldría la ${number}`);
  return asked;
}

// ── Dónde están las historias del producto, antes de decir «primera vez» ─────────────────────────────────────────────
// «Primera vez» no es «este repo no tiene proyecto BMAD»: un repo con historias numeradas a su manera (A-1, AP-2), o
// cuyas historias viven en otro repo del producto, no empieza de cero. Decirle «1.1» a un modelo en ese repo es
// invitarlo a crear una historia duplicada en el lugar equivocado.
const FIRST_TIME_ID = new RegExp(`^${EPIC}\\.\\d+$`);

/**
 * Las historias de la carpeta de historias de un repo: `{ folder, dir, ids, firstTime }`. La carpeta es la primera de
 * `STORY_DIRS` que tiene alguna; sin ninguna, la primera que existe, o `stories/`. `firstTime`: el repo sigue en el modo
 * primera vez, porque todas son de la primera épica; en `.specs/`, además, todas las tiene que haber escrito este guion:
 * otra 1.1 ahí es de un producto que ya se organiza por tema.
 */
function storiesOf(repo) {
  for (const folder of STORY_DIRS) {
    const dir = path.join(repo, folder);
    const found = markdownFiles(dir).map((f) => ({ f, s: probeStoryFile(f) })).filter((x) => x.s);
    if (!found.length) continue;
    const ids = found.map((x) => String(x.s.id).replace(/\s+#.*$/, ''));   // `story: 1.3 # nota`: el comentario no es parte del número
    const firstTime = ids.every((id) => FIRST_TIME_ID.test(id))
      && (folder !== PRODUCT_DIR || found.every((x) => /^origin:\s*first-time\s*$/m.test((readOrNull(x.f) || '').split(/^---\s*$/m)[1])));
    return { folder, dir, ids, firstTime };
  }
  const folder = STORY_DIRS.find((d) => fs.existsSync(path.join(repo, d))) || 'stories';
  return { folder, dir: path.join(repo, folder), ids: [], firstTime: true };
}

const sane = (v) => String(v).replace(/[\u0000-\u001f\u007f`]/g, ' ').replace(/\s+/g, ' ').trim();
/** Un texto del repo (ruta, remoto, número) como va en el mensaje: una línea, sin comillas invertidas ni controles, corto. */
function shown(v) {
  const s = sane(v);
  // se recorta el principio: en una ruta, lo que dice cuál es el repo está al final
  return s.length > 120 ? `…${s.slice(-117)}` : s;
}

/** Cómo numera un lugar, en llano y con ejemplos. */
function numbering(ids) {
  const examples = [...new Set(ids)].sort((a, b) => a.localeCompare(b, 'es', { numeric: true })).slice(0, 3).map((id) => shown(id).slice(0, 20)).join(', ');
  return `${ids.every((id) => /^\d+(\.\d+)+$/.test(id)) ? 'por épica' : 'con su propia numeración'} (${examples}…)`;
}

/** Un lugar con historias: el repo, la carpeta, cuántas, cómo numera, si es BMAD y, si sigue la primera vez, el número. */
function placeOf(repo, own = null) {
  const bmad = bmadProject(repo);
  let s;
  try { s = own || storiesOf(repo); } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    return { repo, dir: null, count: null, numbering: null, bmad, unreadable: e.message };
  }
  const place = { repo, dir: s.dir, count: s.ids.length, numbering: s.ids.length ? numbering(s.ids) : null, bmad };
  if (!bmad && s.ids.length && s.ids.every((id) => FIRST_TIME_ID.test(id))) {
    // si otra carpeta del repo no se puede leer, o hay una duda, el lugar va sin número: no se adivina
    try { const s1 = nextStory(repo); if (!s1.doubts.length) place.next = s1.number; } catch (e) { if (!(e instanceof Refusal)) throw e; }
  }
  return place;
}

/**
 * El repo de historias que declara el repo: `.tycon/advisors.yaml → stories.repo` (relativo a él) y `stories.remote`,
 * en bloque o entre llaves. Un archivo que existe y no se puede leer frena: tomarlo por «sin declaración» devolvería la
 * primera vez a un producto que ya tiene historias.
 */
function declaredStoriesRepo(repo) {
  let txt = null;
  for (const name of ['advisors.yaml', 'advisors.yml']) {
    const f = path.join(repo, '.tycon', name);
    try { txt = fs.readFileSync(f, 'utf8'); break; } catch (e) {
      if (e.code === 'ENOENT') continue;
      throw new Refusal(`no pude leer ${f} para saber dónde están las historias del producto (${e.code || e.message})`);
    }
  }
  if (!txt) return null;
  const unquote = (v) => v.replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2');
  const out = {};
  let inBlock = false; let blockIndent = 0;
  for (const line of txt.split(/\r?\n/)) {
    if (/^\s*#/.test(line) || line.trim() === '') continue;
    const indent = line.length - line.trimStart().length;
    if (!inBlock) {
      const flow = line.match(/^stories\s*:\s*\{(.*)\}\s*(#.*)?$/);
      if (flow) {
        for (const part of flow[1].split(',')) {
          const m = part.match(/^\s*(repo|remote)\s*:\s*(.+?)\s*$/);
          if (m) out[m[1]] = unquote(m[2]);
        }
        break;
      }
      if (/^stories\s*:/.test(line)) { inBlock = true; blockIndent = indent; }
      continue;
    }
    if (indent <= blockIndent) break;
    const m = line.match(/^\s*(repo|remote)\s*:\s*(.+?)\s*$/);
    if (m) out[m[1]] = unquote(m[2]);
  }
  return out.repo ? out : null;
}

/**
 * Los otros repos del mismo producto (declarados como compañeros, o al lado y en el mismo proyecto de su remoto) que
 * tienen historias o proyecto BMAD. Un repo de la misma carpeta que no es del producto no cuenta: la carpeta puede ser
 * la raíz de todos los repos o la temporal.
 */
function siblingStoryRepos(repo) {
  if (!fs.existsSync(path.join(repo, '.git'))) return [];
  const out = [];
  for (const d of productSiblings(repo)) {
    const p = placeOf(d);
    if (p.bmad || p.count === null || p.count > 0) out.push(p);
  }
  return out;
}

/**
 * El repo de historias que declara el repo, ya comprobado: `null` sin declaración, o `{ abs }` (la carpeta, que puede ser
 * el mismo repo). Frena si lo declarado no es un repo al lado de este o no está clonado.
 */
function declaredStoriesPlace(repo) {
  const declared = declaredStoriesRepo(repo);
  if (!declared) return null;
  const abs = path.resolve(repo, declared.repo);
  // lo declarado es un repo del mismo producto: al lado de este o dentro de su carpeta, nunca cualquier carpeta del disco
  const rel = path.relative(path.dirname(repo), abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Refusal(`\`.tycon/advisors.yaml\` dice que las historias están en ${shown(declared.repo)}, que no es un repo al lado de este. Declará la ruta del repo de historias del producto (por ejemplo ../Project).`);
  }
  if (abs !== repo && !fs.existsSync(path.join(abs, '.git'))) {
    throw new Refusal(`Las historias de este producto están en ${shown(declared.remote || declared.repo)}, y no está clonado en ${abs}: clonalo ahí o decime dónde está. No creo la historia en este repo.`);
  }
  return { abs };
}

/** Dónde ya hay historias de este producto: `{ places, siblingsOnly }`. Frena si el repo declarado no está clonado. */
function storyPlaces(repo, { thisRepo = false } = {}) {
  const places = [];
  const own = storiesOf(repo);
  if (!own.firstTime) places.push(placeOf(repo, own));
  const declared = declaredStoriesPlace(repo);
  if (declared) {
    if (declared.abs !== repo) places.push(placeOf(declared.abs));
    return { places, siblingsOnly: false };
  }
  if (thisRepo) return { places, siblingsOnly: false };
  const siblings = siblingStoryRepos(repo);
  return { places: places.concat(siblings), siblingsOnly: places.length === 0 && siblings.length > 0 };
}

/**
 * La carpeta de historias de BMAD que declara el repo (`_bmad/bmm/config.yaml → implementation_artifacts`, con
 * `{project-root}` por la raíz), o null: sin la clave, o con un archivo que no se puede leer, es «no declarado».
 */
function implementationArtifactsDir(repo) {
  const cfg = v6Config(repo);
  if (!cfg) return null;
  let txt;
  try { txt = fs.readFileSync(cfg.file, 'utf8'); } catch { return null; }
  const v = v6Value(txt, 'implementation_artifacts', repo);
  const dir = v ? path.resolve(repo, v) : null;
  // un repo que dejó BMAD (sólo el respaldo, sin `_bmad/` y sin la carpeta) no tiene carpeta de historias de la 6
  if (dir && cfg.from !== BMAD_CONFIG && !fs.existsSync(path.join(repo, '_bmad')) && !fs.existsSync(dir)) return null;
  return dir;
}

// Lo que deja tycon-create-epics: el mapa de épicas (con cada historia) y, salvo con índice generado, el estado del
// sprint con cada historia `backlog`. Anota las dos rutas en `.tycon/epic-maps.jsonl` del repo de historias, un renglón
// por mapa, relativas a ese repo (pueden salir de él: BMAD 7 guarda la salida en `../_bmad-output` cuando el producto
// tiene varios repos). Un renglón por mapa y `merge=union`, como `.tycon/estimates.jsonl`: dos ramas que suman un mapa
// no chocan. Sin registro, se buscan en las carpetas de siempre, para los mapas escritos a mano o antes del registro.
const EPIC_MAPS = path.join('.tycon', 'epic-maps.jsonl');
const MAP_DIRS = [...SPECS_DIRS.flatMap((d) => [`${d}/planning-artifacts`, d]), '_bmad-output/planning-artifacts', '_bmad-output', 'stories', 'docs'];
const SPRINT_DEPTH = 3;
const SKIP_DIRS = new Set(['node_modules', '.git', 'bin', 'obj', 'dist', 'build', 'fixtures', 'templates', 'test', 'tests', '__tests__']);
/** ¿Se saltea la carpeta al buscar historias y estados? Las ocultas también, salvo las de `STORY_DIRS`. */
const skipDir = (name) => SKIP_DIRS.has(name) || (name.startsWith('.') && !STORY_DIRS.includes(name));
const FIX = 'Si sabés dónde quedó el mapa, decímelo y sigo con `mode --epic-map <ruta del mapa>`';

/** Las claves `<épica>-<n>-<título>: backlog` del estado del sprint, en su orden. */
function backlogKeys(text) {
  const out = [];
  const re = /^\s+(\d+)-(\d+)-([a-z0-9-]+)\s*:\s*backlog\s*(?:#.*)?$/gm;
  for (const m of String(text).replace(/\r/g, '').matchAll(re)) out.push({ key: `${m[1]}-${m[2]}-${m[3]}`, epic: m[1], n: m[2] });
  return out;
}

/** Las historias del mapa (`### Story <e>.<n>: <título>`, también `####` y `Historia`), en su orden. */
function mapStories(text) {
  const out = [];
  const re = /^#{3,4}\s+(?:Story|Historia)\s+(\d+)\.(\d+)\s*[:.—-]?\s*(.*?)\s*$/gm;
  for (const m of String(text).replace(/\r/g, '').matchAll(re)) out.push({ key: `${m[1]}-${m[2]}-${slug(m[3] || 'historia')}`, epic: m[1], n: m[2] });
  return out;
}

/** ¿Hay en la carpeta un archivo de esa historia (`story-<e>.<n>-*.md` o `<e>-<n>-*.md`)? */
function hasStoryFile(dir, epic, n) {
  let files = [];
  try { files = fs.readdirSync(dir); } catch { return false; }
  const re = new RegExp(`^(?:story-${epic}\\.${n}|${epic}-${n})-.*\\.md$`);
  return files.some((f) => re.test(f));
}

const readOrNull = (f) => { try { return fs.readFileSync(f, 'utf8').replace(/^﻿/, ''); } catch { return null; } };

/**
 * Las historias que el repo ya tiene, en cualquier carpeta: sus números (`story:` de la cabecera), los nombres de sus
 * archivos sin `.md` y las carpetas donde están. Una historia del mapa que ya tiene archivo no está pendiente, aunque el
 * archivo viva lejos del estado del sprint. Lo que no se puede recorrer no cuenta (la carpeta del estado se mira igual).
 */
function existingStories(repo) {
  const ids = new Set();
  const names = new Set();
  const dirs = new Map();
  const walk = (dir, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 5 && !skipDir(e.name)) walk(p, depth + 1); continue; }
      if (!e.isFile() || !e.name.endsWith('.md')) continue;
      names.add(e.name.slice(0, -3));
      let s = null;
      try { s = probeStoryFile(p); } catch { s = null; }
      if (s && s.id) {
        ids.add(String(s.id).replace(/\s+#.*$/, '').replace(/^"|"$/g, ''));
        dirs.set(dir, (dirs.get(dir) || 0) + 1);
      }
    }
  };
  walk(repo, 0);
  return { ids, names, dirs };
}

const pendingIn = (keys, dir, existing) => keys.filter((k) => !hasStoryFile(dir, k.epic, k.n) && !existing.names.has(k.key) && !existing.ids.has(`${k.epic}.${k.n}`));

/** El plan de un mapa y su estado, o null si no queda ninguna historia sin archivo. */
function planOf(storiesRepo, mapFile, sprintFile, storiesDir, existing) {
  const map = readOrNull(mapFile);
  if (map === null) return null;
  const inMap = mapStories(map);
  const sprint = sprintFile ? readOrNull(sprintFile) : null;
  // con estado del sprint, las `backlog` que el mapa trae; con índice generado (sin estado), las del mapa
  const candidates = sprint === null ? inMap : backlogKeys(sprint).filter((k) => inMap.some((s) => s.epic === k.epic && s.n === k.n));
  const pending = pendingIn(candidates, storiesDir || path.dirname(mapFile), existing);
  if (!pending.length) return null;
  return {
    stories_repo: storiesRepo, sprint_status: sprint === null ? null : sprintFile, epic_map: mapFile,
    stories_dir: storiesDir, planning_artifacts: path.dirname(mapFile), backlog: pending.map((k) => k.key),
  };
}

/**
 * La forma de una ruta para comparar: la del disco si existe (en un disco que no distingue mayúsculas, como el de Mac o
 * el de Windows, `Specs/Mapa.md` y `specs/mapa.md` son el mismo archivo); si no existe, la ruta tal cual.
 */
function sameKey(p) {
  if (!p) return p;
  try { return fs.realpathSync.native(p); } catch { return p; }
}

/** Una ruta del registro, escrita en cualquier sistema: con `\` o `/`, relativa al repo de historias. */
const recordPath = (storiesRepo, v) => path.resolve(storiesRepo, String(v).replace(/\\/g, '/'));

/** ¿La ruta queda dentro del repo? */
const inside = (repo, p) => { const rel = path.relative(repo, p); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };

/**
 * Los renglones del registro, uno por mapa. Un mapa anotado más de una vez con las mismas rutas vale como uno; con rutas
 * distintas es un conflicto (dos ramas que anotaron el mismo mapa y se juntaron con `merge=union`): frena nombrando los
 * renglones y pregunta cuál vale. No se elige por fecha ni por orden: `written_at` es informativo, porque los relojes de
 * dos máquinas no se pueden comparar y el orden después de juntar ramas no dice nada. Un renglón que no se lee, o con la
 * carpeta de historias o el estado del sprint fuera del repo de historias, frena nombrándolo (el mapa sí puede quedar
 * afuera: un registro de antes pudo anotarlo al lado).
 */
function recordLines(storiesRepo) {
  const file = path.join(storiesRepo, EPIC_MAPS);
  const text = readOrNull(file);
  if (text === null) return [];
  const byMap = new Map();
  const lines = text.replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    let m;
    try { m = JSON.parse(line); } catch (e) { throw new Refusal(`${shown(file)}, renglón ${i + 1}, no se puede leer (${e.message}): es el registro que deja tycon-create-epics, un mapa por renglón. Si es un choque de ramas, dejá los renglones de las dos.`); }
    if (!m || typeof m.epic_map !== 'string') continue;
    const mapFile = recordPath(storiesRepo, m.epic_map);
    const sprintFile = typeof m.sprint_status === 'string' ? recordPath(storiesRepo, m.sprint_status) : null;
    const storiesDir = recordPath(storiesRepo, typeof m.stories_dir === 'string' ? m.stories_dir : (sprintFile ? path.dirname(sprintFile) : 'specs'));
    for (const [campo, p] of [['stories_dir', storiesDir], ['sprint_status', sprintFile]]) {
      if (p && !inside(storiesRepo, p)) throw new Refusal(`${shown(file)}, renglón ${i + 1}: \`${campo}\` queda fuera del repo de historias (${shown(m[campo])}). La historia se escribe dentro del repo: cambiá ese renglón por la ruta buena.`);
    }
    const entry = { line: i + 1, raw: m, mapFile, sprintFile, storiesDir, file };
    const key = sameKey(mapFile);
    const prev = byMap.get(key);
    if (!prev) { byMap.set(key, entry); continue; }
    if (sameKey(prev.sprintFile) === sameKey(sprintFile) && sameKey(prev.storiesDir) === sameKey(storiesDir)) continue;
    const there = (p) => (fs.existsSync(p) ? 'está' : 'no está');
    const show = (e) => `renglón ${e.line}: carpeta ${e.raw.stories_dir == null ? '(sin dato)' : shown(e.raw.stories_dir)} (${there(e.storiesDir)}), estado ${e.sprintFile ? `${shown(e.raw.sprint_status)} (${there(e.sprintFile)})` : 'ninguno (índice generado)'}`;
    throw new Refusal(`${shown(file)} anota el mapa ${shown(m.epic_map)} con rutas distintas en los renglones ${prev.line} y ${i + 1}: ${show(prev)} · ${show(entry)}. Pasa al juntar dos ramas: una de las dos puede ser el renglón viejo, que volvió cuando la otra rama sumó un mapa al lado. La que vale suele ser la que está en disco con las historias de ese mapa. Decime cuál vale y saco el otro renglón; no elijo uno por fecha ni por orden.`);
  }
  return [...byMap.values()];
}

/**
 * Los mapas que anotó tycon-create-epics en el repo de historias, con sus pendientes. Un mapa anotado que ya no está
 * frena sólo si su estado del sprint tiene historias `backlog` sin archivo (hay números reservados); si no, se saltea.
 */
function fromRecord(storiesRepo, existing) {
  const plans = [];
  for (const { line, raw: m, mapFile, sprintFile, storiesDir, file } of recordLines(storiesRepo)) {
    const i = line - 1;
    if (!fs.existsSync(mapFile)) {
      const sprint = sprintFile ? readOrNull(sprintFile) : null;
      const reserved = sprint === null ? [] : pendingIn(backlogKeys(sprint), storiesDir, existing);
      if (!reserved.length) continue;
      throw new Refusal(`${shown(file)}, renglón ${i + 1}, dice que el mapa de épicas está en ${shown(m.epic_map)} y ahí no hay nada, con historias \`backlog\` sin archivo (${reserved.slice(0, 3).map((k) => k.key).join(', ')}${reserved.length > 3 ? '…' : ''}). ${FIX}, y cambiá ese renglón por la ruta buena. Si esas historias ya no van, sacá sus líneas \`backlog\` del estado del sprint. No creo una historia nueva en su lugar: su número está reservado.`);
    }
    const plan = planOf(storiesRepo, mapFile, sprintFile && fs.existsSync(sprintFile) ? sprintFile : null, storiesDir, existing);
    if (plan) plans.push(plan);
  }
  return plans;
}

/**
 * En un repo con BMAD 6, los mapas aparte que anotó tycon-create-epics (`epic-map-*.md`, además de `epics.md`): el flujo
 * de BMAD toma de ahí la historia que no está en `epics.md`. Un registro roto ahí no frena el flujo de BMAD: se dice.
 */
function bmadEpicMaps(repo) {
  try {
    const declared = declaredStoriesPlace(repo);
    const repos = declared && declared.abs !== repo ? [repo, declared.abs] : [repo];
    const maps = [];
    for (const r of repos) {
      // sin registro no se recorre nada: el modo bmad contesta como siempre, sin leer el repo
      if (!fs.existsSync(path.join(r, EPIC_MAPS))) continue;
      for (const p of fromRecord(r, existingStories(r))) maps.push({ epic_map: p.epic_map, sprint_status: p.sprint_status, stories_dir: p.stories_dir, backlog: p.backlog });
    }
    return { epic_maps: maps };
  } catch (e) {
    if (e instanceof Refusal) return { epic_maps: [], epic_maps_problem: e.message };
    throw e;
  }
}

/** Los `sprint-status.yaml` del repo, hasta tres carpetas de profundidad, sin los de pruebas ni plantillas. */
function sprintFiles(repo) {
  const out = [];
  const walk = (dir, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isFile() && e.name === 'sprint-status.yaml') out.push(path.join(dir, e.name));
      else if (e.isDirectory() && depth < SPRINT_DEPTH && !skipDir(e.name)) walk(path.join(dir, e.name), depth + 1);
    }
  };
  walk(repo, 0);
  return out.sort();
}

/**
 * La carpeta de historias de un estado del sprint encontrado sin registro: la suya, si tiene historias o el repo no
 * tiene ninguna; si no, null y las carpetas donde el repo sí las tiene, para preguntar.
 */
function storiesDirFor(dir, existing) {
  if (existing.dirs.has(dir) || !existing.dirs.size) return { stories_dir: dir };
  const candidates = [...existing.dirs.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([d]) => d);
  return { stories_dir: null, stories_dir_candidates: [dir, ...candidates] };
}

/** Sin registro: el estado del sprint en cualquier carpeta del repo, y el mapa en las carpetas de planificación de siempre. */
function bySearch(repo, existing, givenMap) {
  const orphan = [];
  for (const sprintFile of sprintFiles(repo)) {
    const dir = path.dirname(sprintFile);
    const pending = pendingIn(backlogKeys(readOrNull(sprintFile) || ''), dir, existing);
    if (!pending.length) continue;
    const mapFiles = [];
    if (givenMap) mapFiles.push(givenMap);
    for (const mrel of MAP_DIRS.concat([path.relative(repo, dir)])) {
      const mdir = path.join(repo, mrel);
      let names = [];
      try { names = fs.readdirSync(mdir).filter((f) => f === 'epics.md' || /^epic-map.*\.md$/.test(f) || /^epics-.*\.md$/.test(f)).sort(); } catch { continue; }
      for (const name of names) mapFiles.push(path.join(mdir, name));
    }
    for (const mapFile of mapFiles) {
      const where = storiesDirFor(dir, existing);
      const plan = planOf(repo, mapFile, sprintFile, where.stories_dir || dir, existing);
      if (plan) return [{ ...plan, ...where }];
    }
    orphan.push({ sprintFile, keys: pending.map((k) => k.key) });
  }
  if (orphan.length) {
    const o = orphan[0];
    throw new Refusal(`${shown(o.sprintFile)} tiene historias \`backlog\` sin archivo (${o.keys.slice(0, 3).join(', ')}${o.keys.length > 3 ? '…' : ''}) y no encuentro el mapa de épicas que las trae. ${FIX}. Si querés una historia que no está en ese mapa, decime su número y su título. No propongo una historia nueva con un número que ya está reservado.`);
  }
  return [];
}

/**
 * Las historias que sólo existen en un mapa de épicas, en el repo de historias (este, o el que declara
 * `.tycon/advisors.yaml`, salvo que ése tenga BMAD 6: lo maneja su propio flujo). null si no hay ninguna; frena si
 * hay historias `backlog` reservadas y no aparece su mapa. `givenMap`: el mapa que nombró la persona.
 */
function epicsPlan(repo, givenMap = null) {
  const declared = declaredStoriesPlace(repo);
  const repos = (declared && declared.abs !== repo ? [declared.abs, repo] : [repo]).filter((r) => r === repo || !bmadProject(r));
  for (const r of repos) {
    const existing = existingStories(r);
    let plans = [];
    if (givenMap) {
      const sprints = sprintFiles(r);
      for (const s of sprints.length ? sprints : [null]) {
        const dir = s ? path.dirname(s) : path.dirname(givenMap);
        const plan = planOf(r, givenMap, s, storiesDirFor(dir, existing).stories_dir || dir, existing);
        if (plan) { plans = [{ ...plan, ...storiesDirFor(dir, existing) }]; break; }
      }
    }
    if (!plans.length) plans = fromRecord(r, existing);
    if (!plans.length) plans = bySearch(r, existing, givenMap);
    if (plans.length) return { mode: 'epics', ...plans[0], maps: plans };
  }
  return null;
}

/**
 * Dónde están las historias de un repo para la oficina: los mismos lugares que `storyPlaces`, sin el filtro de la
 * primera vez (un repo cuyas historias son todas de la primera épica también da su carpeta) y con la carpeta de
 * BMAD, que manda sobre `specs/` o `stories/`. Nunca tira: `{ places, problem }`. `storyPlaces` queda igual para crear
 * historias.
 */
function projectStoryPlaces(repo) {
  try {
    const own = (r) => {
      const bmadDir = implementationArtifactsDir(r);
      if (bmadDir) return { repo: r, dir: bmadDir, count: null, bmad: true };
      const s = storiesOf(r);
      return s.ids.length ? placeOf(r, s) : null;
    };
    const places = [];
    const mine = own(repo);
    if (mine) places.push(mine);
    const declared = declaredStoriesPlace(repo);
    if (declared) {
      if (declared.abs !== repo) places.push(own(declared.abs) || placeOf(declared.abs));
      return { places: places.filter((p) => p.dir), problem: null };
    }
    for (const p of siblingStoryRepos(repo)) {
      const o = own(p.repo);
      if (o || p.dir) places.push(o || p);
    }
    return { places: places.filter((p) => p.dir), problem: null };
  } catch (e) {
    return { places: [], problem: (e && e.message) || String(e) };
  }
}

/** Lo que el agente le dice a la persona cuando ya hay historias: dónde están y, con más de un lugar, la pregunta. */
function placesMessage(places, siblingsOnly) {
  const line = (p) => `${shown(p.dir || p.repo)} (${p.count === null ? `no pude contarlas: ${shown(p.unreadable)}` : `${p.count} historia${p.count === 1 ? '' : 's'}`}${p.numbering ? `, ${p.numbering}` : ''}${p.bmad ? ', con su proyecto BMAD' : ''})`;
  if (siblingsOnly) {
    return `Este producto tiene historias en otro de sus repos: ${places.map(line).join('; ')}. La historia nueva va ahí, salvo que ` +
      'este repo lleve las suyas aparte: en ese caso decímelo y la creo acá. ¿Dónde va la nueva?';
  }
  if (places.length === 1) return `Este producto ya tiene sus historias en ${line(places[0])}. La nueva va ahí, siguiendo su numeración.`;
  return `Este producto tiene historias en ${places.length} lugares: ${places.map(line).join('; ')}. ¿En dónde va la nueva?`;
}

function slug(title) {
  return title.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'historia';
}

const text = (v) => (typeof v === 'string' ? v.trim() : '');
const oneLine = (v) => text(v).replace(/\s*\n\s*/g, ' ');
const cell = (v) => oneLine(v).replace(/\|/g, '\\|');

/** Una ruta relativa al repo que va tal cual en una lista YAML sin cambiar de significado. */
function safeRepoPath(f) {
  return /^[A-Za-z0-9_.][A-Za-z0-9_./-]*$/.test(f) && !f.split('/').includes('..');
}

/** Todo lo que falta o sobra, en llano. Vacío = se puede escribir. */
function problems(a) {
  const out = [];
  if (!a || typeof a !== 'object') return ['las respuestas no son un objeto JSON'];
  if (!text(a.title)) out.push('falta el título');
  if (/["\\\n]/.test(a.title || '')) out.push('el título no puede llevar comillas dobles, barras invertidas ni saltos de línea (usá comillas simples)');
  for (const k of ['asA', 'iWant', 'soThat']) if (!text(a[k])) out.push(`falta «${{ asA: 'como', iWant: 'quiero', soThat: 'para' }[k]}»`);
  // la intención: qué se quiere resolver y qué tiene que pasar (las preguntas, si hubo)
  if (!text(a.problem)) out.push('falta «problem»: qué se quiere resolver');
  if (!text(a.outcome)) out.push('falta «outcome»: qué tiene que pasar cuando esté resuelto');
  if (a.questions !== undefined) {
    if (!Array.isArray(a.questions)) out.push('«questions» tiene que ser una lista');
    else {
      a.questions.forEach((q, i) => {
        for (const k of ['question', 'why', 'who']) {
          if (!text(q && q[k])) out.push(`a la pregunta ${i + 1} le falta «${k}»`);
          // lo que el lector de intenciones toma por un comentario, un bloque de código o una marca rompería la tabla
          // (`--!>` también cierra un comentario en HTML)
          else if (/<!--|--!?>|```|~~~|\[falta:/.test(q[k])) out.push(`la pregunta ${i + 1}: «${k}» no puede llevar «<!--», «-->», «--!>», «\`\`\`», «~~~» ni «[falta:»`);
        }
        if (typeof (q && q.blocks) !== 'boolean') out.push(`la pregunta ${i + 1}: «blocks» va true o false`);
      });
    }
  }
  const criteria = Array.isArray(a.criteria) ? a.criteria : [];
  const tests = Array.isArray(a.tests) ? a.tests : [];
  if (!criteria.length) out.push('no hay ningún criterio de aceptación');
  criteria.forEach((c, i) => {
    for (const k of ['given', 'when', 'then']) if (!text(c && c[k])) out.push(`al criterio ${i + 1} le falta «${k}»`);
  });
  tests.forEach((t, i) => {
    const name = text(t && t.name) || `#${i + 1}`;
    if (!text(t && t.name)) out.push(`a la prueba ${name} le falta el nombre`);
    else if (!/^[A-Za-z0-9_]+$/.test(t.name)) out.push(`el nombre de la prueba ${name} sólo lleva letras sin tilde, números y _`);
    const n = Number(t && t.criterion);
    if (!Number.isInteger(n) || n < 1 || n > criteria.length) out.push(`la prueba ${name} nombra el criterio ${t && t.criterion}, que no existe`);
    for (const k of ['scenario', 'expected']) if (!text(t && t[k])) out.push(`a la prueba ${name} le falta «${k}»`);
  });
  criteria.forEach((_, i) => {
    if (criteria.length && !tests.some((t) => Number(t && t.criterion) === i + 1)) out.push(`el criterio ${i + 1} no tiene ninguna prueba`);
  });
  for (const k of ['outOfScope', 'filesToCreate', 'filesToModify']) {
    if (a[k] !== undefined && (!Array.isArray(a[k]) || a[k].some((x) => !text(x)))) out.push(`«${k}» tiene que ser una lista de textos`);
  }
  // un salto de línea o un ``` sacaría el comando del bloque bash y escribiría en la historia
  if (a.verify !== undefined && (!Array.isArray(a.verify) || a.verify.some((x) => !text(x) || /[\r\n]|```/.test(x)))) {
    out.push('«verify» tiene que ser una lista de comandos, uno por renglón, sin saltos de línea ni ```');
  }
  for (const k of ['filesToCreate', 'filesToModify']) {
    for (const f of Array.isArray(a[k]) ? a[k] : []) {
      if (typeof f === 'string' && !safeRepoPath(f)) out.push(`la ruta «${f}» no sirve: va relativa al repo, sin «..», y sólo con letras sin tilde, números, «/», «.», «_», «-» (sin empezar con «-»)`);
    }
  }
  return out;
}

/** Los comandos de «Cómo verificar que funciona»: los de la respuesta o el que declara el repo. Sin ninguno, frena. */
function verifyCommands(repo, a) {
  if (Array.isArray(a.verify) && a.verify.length) return a.verify.map(oneLine);
  let pkg = null;
  try { pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')); } catch (_e) { /* sin package.json legible */ }
  const t = pkg && pkg.scripts && typeof pkg.scripts.test === 'string' ? pkg.scripts.test.trim() : '';
  // el `test` que deja `npm init` («Error: no test specified» y sale 1) no corre ninguna prueba
  if (t && !/no test specified/i.test(t)) return ['npm test'];
  throw new Refusal('no escribí la historia: falta cómo se corren las pruebas. Agregá a las respuestas «verify» con el comando (por ejemplo ["npm test"]), o preguntale a la persona cómo las corre');
}

function yamlList(key, items) {
  return items.length ? [`${key}:`, ...items.map((x) => `  - ${oneLine(x)}`)] : [`${key}: []`];
}

/** Un renglón de «Lo que NO hay que hacer»: lo que ya empieza con «no» va tal cual, lo demás es «No tocar …». */
function dontTouch(x) {
  const t = oneLine(x).replace(/\.+$/, '');
  return /^no\b/i.test(t) ? `- ${t.charAt(0).toUpperCase()}${t.slice(1)}.` : `- No tocar ${t}.`;
}

/** Lo que la salvaguarda confirma: los archivos a crear no existen y los a modificar sí. */
function safeguard(toCreate, toModify) {
  const parts = [];
  if (toModify.length) parts.push(`existen ${toModify.map((f) => `\`${oneLine(f)}\``).join(', ')}`);
  if (toCreate.length) parts.push(`todavía no existen ${toCreate.map((f) => `\`${oneLine(f)}\``).join(', ')}`);
  return parts.length ? `: ${parts.join('; ')}` : '';
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function render(a, number, verify, exists = () => false) {
  const criteria = a.criteria;
  const tests = a.tests;
  const toCreate = a.filesToCreate || [];
  const toModify = a.filesToModify || [];
  // «Que existe hoy» dice lo que está en el disco, no lo que la respuesta supone
  const present = [...toModify, ...toCreate].filter((f) => exists(f));
  const absent = [...toCreate, ...toModify].filter((f) => !exists(f));
  const principal = criteria.map((c, i) => ({ c, n: i + 1 })).filter((x) => !x.c.failure);
  const failures = criteria.map((c, i) => ({ c, n: i + 1 })).filter((x) => x.c.failure);
  const ac = ({ c, n }) => `${n}. **Given** ${oneLine(c.given)} **When** ${oneLine(c.when)} **Then** ${oneLine(c.then)}`;
  const files = [...toCreate.map((f) => `| Crear | \`${cell(f)}\` |`), ...toModify.map((f) => `| Modificar | \`${cell(f)}\` |`)];
  return [
    '---',
    `epic: ${EPIC}`,
    `story: "${number}"`,
    `title: "${oneLine(a.title)}"`,
    // nace en borrador: la pasa a ready-for-dev quien corre el validador sobre este archivo (first-time.md, paso 4)
    'status: draft',
    `created: ${today()}`,
    'sprint: 1',
    'priority: "P2"',
    'approach: "[CREATE]"',
    'origin: first-time',
    'depends_on: []',
    ...yamlList('files_to_create', toCreate),
    ...yamlList('files_to_modify', toModify),
    '---',
    '',
    `# Story ${number}: ${oneLine(a.title)}`,
    '',
    'Status: draft',
    '',
    '## Story',
    '',
    `Como ${oneLine(a.asA)},`,
    `quiero ${oneLine(a.iWant)},`,
    `para ${oneLine(a.soThat)}.`,
    '',
    '## Acceptance Criteria',
    '',
    '### Lo que tiene que pasar',
    '',
    ...principal.map(ac),
    ...(failures.length ? ['', '### Modos de falla', '', ...failures.map(ac)] : []),
    '',
    `### Tests (${tests.length} verificaciones)`,
    '',
    '| # | Test | AC | Nivel | Escenario | Resultado esperado |',
    '|---|------|----|-------|-----------|--------------------|',
    ...tests.map((t, i) => `| T${i + 1} | \`${t.name}\` | ${Number(t.criterion)} | ${cell(t.level) || 'unit'} | ${cell(t.scenario)} | ${cell(t.expected)} |`),
    '',
    '## Tasks / Subtasks',
    '',
    `- [ ] [SEQ] Task 1: Salvaguarda de estado — verificar que el repo está como dice la historia${safeguard(toCreate, toModify)} (AC: todos)`,
    `- [ ] [SEQ] Task 2: las pruebas T1 a T${tests.length}, en rojo por la causa correcta (AC: todos)`,
    `- [ ] [SEQ] Task 3: el código que las pone en verde (AC: todos)`,
    '',
    '### Task Dependencies',
    '',
    'Task 1 → Task 2 → Task 3 (secuencial)',
    '',
    '## Lo que NO hay que hacer',
    '',
    ...(a.outOfScope || []).map(dontTouch),
    '- No escribir el código antes de ver las pruebas en rojo.',
    '',
    '## Cómo verificar que funciona',
    '',
    '```bash',
    ...verify,
    '```',
    '',
    '## Dev Notes',
    '',
    '### Patron de referencia verificado',
    '',
    'No aplica: historia escrita en el modo primera vez, sin proyecto BMAD.',
    '',
    '### Que existe hoy',
    '',
    ...(present.length ? present.map((f) => `- **Archivo:** \`${cell(f)}\` — ${toModify.includes(f) ? 'lo modifica la historia' : 'ya existe, y la historia dice crearlo: lo confirma la salvaguarda'}`) : []),
    ...(absent.length ? [`- **No existe:** ${absent.map((f) => `\`${cell(f)}\``).join(', ')}`] : []),
    ...(present.length || absent.length ? [] : ['La historia no nombra archivos: los decide el plan del recorrido y los confirma la salvaguarda.']),
    '',
    '### Que hay que hacer (la delta)',
    '',
    ...[...toCreate.map((f) => `Crear \`${cell(f)}\``), ...toModify.map((f) => `Modificar \`${cell(f)}\``)]
      .concat([`Que se cumplan los criterios 1 a ${criteria.length}, con las pruebas T1 a T${tests.length} en verde`])
      .map((x, i) => `${i + 1}. ${x}`),
    '',
    '### Archivos a crear/modificar',
    '',
    ...(files.length ? ['| Accion | Archivo |', '|--------|---------|', ...files] : ['Los decide el plan del recorrido.']),
    '',
    '## Dev Agent Record',
    '',
    '### Agent Model Used',
    '',
    '### Completion Notes List',
    '',
    '### File List',
    '',
  ].join('\n');
}

/** La intención de la historia (story-format.md, «La intención»): en borrador, con las preguntas como filas abiertas. */
function renderIntent(a, id) {
  const qs = a.questions || [];
  return [
    '---',
    `id: ${id}`,
    'status: draft',
    `objective: ${JSON.stringify(oneLine(a.problem))}`,
    'outcomes:',
    `  - ${JSON.stringify(oneLine(a.outcome))}`,
    '---',
    '',
    `# ${oneLine(a.title)}`,
    '',
    '## Preguntas abiertas',
    '',
    ...(qs.length
      ? ['| # | Pregunta | Por qué importa | Quién contesta | Bloquea | Estado | Respuesta | Fuente |', '|---|---|---|---|---|---|---|---|',
        ...qs.map((q, i) => `| Q${i + 1} | ${cell(q.question)} | ${cell(q.why)} | ${cell(q.who)} | ${q.blocks ? 'sí' : 'no'} | abierta |  | — |`)]
      : ['Ninguna.']),
    '',
    '## Decisiones reservadas',
    '',
    'Ninguna.',
    '',
  ].join('\n');
}

/** Escribe `contenido` en `target` sin pisar nada: un archivo temporal y un enlace duro, que falla si el destino existe. */
function writeNew(target, contenido) {
  const tmpFile = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, contenido, { flag: 'wx' });
  try { fs.linkSync(tmpFile, target); } finally {
    // si borrar el temporal falla, no tapa el error del enlace (un «ya existe» tiene que seguir diciéndose así)
    try { fs.unlinkSync(tmpFile); } catch (_e) { /* el temporal queda; no cambia lo que se escribió */ }
  }
}

function write(repo, answersPath, home, { thisRepo = false, asked = null } = {}) {
  if (bmadProject(repo)) throw new Refusal(`este repo es un proyecto BMAD (${isBmad(repo) ? BMAD_CONFIG : 'lo que dejó la limpieza de la 6'}): la historia se crea con el flujo de BMAD, no con el modo primera vez`);
  // un repo que ya tiene historias propias, o cuyo producto las tiene en otro lado, no escribe una de primera vez
  const where = storyPlaces(repo, { thisRepo });
  if (where.places.length) throw new Refusal(`no escribí la historia: este repo ya tiene historias, o su producto las tiene en otro lado. ${placesMessage(where.places, where.siblingsOnly)}`);
  let answers;
  try { answers = JSON.parse(fs.readFileSync(answersPath, 'utf8')); } catch (e) {
    throw new Refusal(`no pude leer las respuestas (${answersPath}): ${e.message}`);
  }
  const bad = problems(answers);
  if (bad.length) throw new Refusal(`no escribí la historia:\n${bad.map((p) => `  - ${p}`).join('\n')}`);
  const verify = verifyCommands(repo, answers);
  const following = nextStory(repo, { fetch: true });
  const { dir } = following;
  const number = numberToWrite(following, asked);
  const name = `story-${number}-${slug(answers.title)}`;
  const target = path.join(dir, `${name}.md`);
  // la intención va al lado, con el mismo nombre (story-format.md, «La intención»)
  const intentTarget = path.join(dir, `${name}.intent.md`);
  for (const t of [target, intentTarget]) if (fs.existsSync(t)) throw new Refusal(`no escribí la historia: ya existe ${t} y no lo piso`);
  fs.mkdirSync(dir, { recursive: true });
  // un archivo nombrado `<Repo>/…` vive en un repo hermano declarado: se busca donde lo buscará el recorrido
  const companions = companionRoots(repo, target);
  const exists = (f) => fs.existsSync(path.join(repo, f)) || resolveDeclared(f, repo, companions).where !== null;
  try { writeNew(target, render(answers, number, verify, exists)); } catch (e) {
    if (e.code === 'EEXIST') throw new Refusal(`no escribí la historia: ya existe ${target} y no lo piso`);
    throw e;
  }
  // Una historia nueva nunca queda sin su intención, ni una intención sin su historia: lo que falla después de escribir
  // la historia se deshace entero.
  const undo = (why, paths) => {
    const left = [];
    for (const p of paths) { try { fs.unlinkSync(p); } catch (err) { if (err.code !== 'ENOENT') left.push(`${p} (${err.code || err.message})`); } }
    if (left.length) throw new Refusal(`${why}, y tampoco pude borrar ${left.join(', ')}: borralos a mano, una historia sin su intención o sin su constancia no arranca`);
    throw new Refusal(`${why}; no dejé nada escrito. Revisalo y volvé a correrlo`);
  };
  try { writeNew(intentTarget, renderIntent(answers, name)); } catch (e) {
    undo(e.code === 'EEXIST' ? `no escribí la intención: ya existe ${intentTarget} y no lo piso` : `no pude escribir la intención ${intentTarget} (${e.code || e.message})`, [target]);
  }
  // Sin constancia la historia no arranca sola: antes que dejarla a medias, no se deja.
  try { writeRecord(home, target, number); } catch (e) {
    undo(`no pude dejar la constancia de la historia en la carpeta de estado del arnés (${e.code || e.message})`, [target, intentTarget]);
  }
  const rel = path.relative(repo, target).split(path.sep).join('/');
  // el cierre viaja en el resultado: lo que va sólo por la salida de errores el agente no lo dice
  const closing = `Listo, tu historia quedó en \`${rel}\`. Para implementarla, pedime: «implementemos la story ${rel}». ` +
    'Si el repo no tiene git o estás en `main`, el recorrido lo prepara solo: crea la rama de trabajo y te lo dice.';
  // `path` va primero: el registro del validador toma el primer "path" de la salida
  return { path: target, intent: intentTarget, story: number, phrase: `implementemos la story ${rel}`, closing };
}

const firstTime = ({ folder, dir, number, doubts }) => ({ mode: 'first-time', folder, dir, number, ...(doubts.length ? { doubts } : {}) });

function main(argv) {
  const cmd = argv[0];
  const repoArg = arg(argv, '--repo');
  if (!['mode', 'write'].includes(cmd) || !repoArg) {
    process.stderr.write('uso: story-without-bmad.js mode --repo <dir> [--this-repo] [--epic-map <ruta>] | write --repo <dir> --answers <archivo.json> [--number <1.N>] [--this-repo]\n');
    return 2;
  }
  const repo = path.resolve(repoArg);
  if (!fs.existsSync(repo) || !fs.statSync(repo).isDirectory()) {
    process.stderr.write(`no encuentro la carpeta del repo: ${repo}\n`);
    return 2;
  }
  try {
    const thisRepo = argv.includes('--this-repo');
    if (cmd === 'mode') {
      let out;
      const paths = cleanedPaths(repo);
      if (isBmad(repo) || paths) {
        const extra = bmadEpicMaps(repo);
        out = extra.epic_maps.length || extra.epic_maps_problem ? { mode: 'bmad', ...extra } : { mode: 'bmad' };
        // sin `_bmad/bmm/config.yaml` (la limpieza de la 6 lo borra): los caminos, del respaldo o de las carpetas
        if (paths) out.paths = paths;
      }
      else if ((out = epicsPlan(repo, arg(argv, '--epic-map') ? path.resolve(arg(argv, '--epic-map')) : null))) { /* historias del mapa de épicas, sin archivo todavía */ }
      else {
        const where = storyPlaces(repo, { thisRepo });
        out = where.places.length
          ? { mode: 'existing', places: where.places, ask: where.places.length > 1 || where.siblingsOnly, message: placesMessage(where.places, where.siblingsOnly) }
          : firstTime(nextStory(repo));
      }
      process.stdout.write(`${JSON.stringify(out)}\n`);
      return 0;
    }
    const answers = arg(argv, '--answers');
    if (!answers) throw new Refusal('falta --answers <archivo.json>');
    if (argv.includes('--number') && !arg(argv, '--number')) throw new Refusal('falta el número después de --number');
    const out = write(repo, path.resolve(answers), require('os').homedir(), { thisRepo, asked: arg(argv, '--number') });
    process.stdout.write(`${JSON.stringify(out)}\n`);
    process.stderr.write(`Historia escrita: ${out.path}\nPara implementarla, pedile a tu agente de código: «${out.phrase}»\n`);
    return 0;
  } catch (e) {
    if (e instanceof Refusal) { process.stderr.write(`${e.message}\n`); return 2; }
    throw e;
  }
}

module.exports = { nextStory, problems, render, verifyCommands, isBmad, RECORD_DIR, storyPlaces, projectStoryPlaces };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
