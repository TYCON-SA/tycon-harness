#!/usr/bin/env node
'use strict';

/**
 * suites-for-change.js — qué suites de `scripts/tests/suites.json` corre el control de cada cambio en Azure.
 *
 * POR QUÉ: el control de `main` (pipelines/azure-pipelines-maintainers-pr.yml) corre las ~190 suites una por una y
 * se pasa de su tope de 45 minutos. Dos suites se llevan casi la mitad: la copia pública de verdad
 * (`export-real.test.sh`, ~14 min) y las skills de terceros reales (`third-party-real.test.sh`, ~2 min). Las dos
 * declaran `gate_only_when_touching`, que respeta el portón de cada story. Con esto, en
 * el control corren sólo si el cambio toca alguna de sus carpetas o la suite misma. El banco nocturno las corre
 * todas las noches igual: no se pierde la medición, se mueve a la noche.
 *
 * LA REGLA de `gate_only_when_touching` es la del portón de las stories, leída de agent-skills
 * (`tycon-pipeline/scripts/lib/touched-files.js`): cada patrón es `<carpeta>/**`, relativo a la raíz del repo, sin
 * comodines antes del `/**` final. Un patrón con otra forma no se interpreta y la suite corre; sin esa regla, corre todo.
 *
 * LAS DOS MÁS LARGAS (`--heavy`): `export-real.test.sh` (~24 min en el nocturno) y
 * `clean-machine.test.sh` (~7 min cuando mide) corren en el control SÓLO si el cambio toca lo que ellas miden. El
 * criterio vive en scripts/ci/heavy-suites.json (suite → patrones, con su motivo) y, para esas suites, MANDA sobre su
 * `gate_only_when_touching`, que es más angosto y sigue siendo el del portón de cada story. No depende de la regla de
 * agent-skills: sus patrones son `<carpeta>/**`, `*` (un tramo sin barras) o la ruta exacta de un archivo. Un archivo
 * roto no apaga nada: se avisa y corre todo.
 * Una suite con `"shared": false` no hereda los patrones comunes. Así la copia
 * pública de verdad, que se lleva ~28 de los ~40 minutos de cada validación, corre
 * en la rama sólo si el cambio toca el exportador o la prueba misma, y todas las noches en el banco nocturno.
 *
 * «NO PUDE MIRAR» CORRE TODO: sin lista de cambios (no se pudo calcular el diff, el archivo no existe o no se lee) no
 * se difiere ninguna suite, y se dice por qué. Nunca se corre menos por no saber.
 *
 * LA RAÍZ `agent-skills` SALE DE LA FUNCIÓN, NO DE QUIEN LLAMA: en el repo unido las suites con raíz `agent-skills`
 * viven en `<repo>/skills`. Con la raíz escrita en el
 * YAML (`$HOME/.tycon/harness/skills`), en un clon de trabajo se listarían las suites INSTALADAS en la máquina:
 * el control daba verde sin haber corrido el cambio. Sin `--skills`, la raíz es la que contesta `resolveSkillsDirs()`
 * de scripts/lib/skills-dir.js (la variable › el propio clon si es unido › lo instalado), la misma que usan los demás
 * lectores de suites.json; la línea `ROOT` dice cuál fue y de qué regla salió. `--skills` sigue valiendo para quien
 * la quiera fijar a mano. Una raíz que NO existe no saca sus suites de la lista (sería un salteo en silencio): siguen
 * como `RUN`, quien corre la lista las marca «NO se midió» y las cuenta como falla, y acá se dice el motivo.
 *
 * POR DEPENDENCIAS (`--deps`, para que la validación dure 15 min): una suite que no declara
 * criterio propio corre sólo si el cambio toca algo de lo que usa su código (scripts/ci/suite-deps.js); las demás, el
 * banco nocturno. Ante la duda corre (ver el bloque de `--deps` en main), y sin foto nocturna completa y reciente
 * (`--nightly`) no se saltea nada. Los .md no eligen (`--changed` es la lista de código), salvo para la pesada que
 * declara `reads_md` en heavy-suites.json, que se elige con la lista entera (`--changed-with-docs`), y con `--direct`
 * para la suite que lee la carpeta donde cae el .md (readsTouchedFolder).
 * Las pesadas también. Una pesada corre si el cambio toca sus patrones, la red de `shared` (que
 * quedó sólo con lo que el lector no puede calcular) o lo que usa su código, según su `deps` en heavy-suites.json: sin
 * poner, el grafo entero; `false`, sólo sus patrones; `"graph"`, el grafo sin el «depende de todo» (su ls-files o su
 * grep son sobre un repo de juguete). Sin --deps utilizable corren todas: sus patrones no alcanzan solos.
 * `--over-limit` trae scripts/ci/suites-over-limit.json, la lista de las suites que pasan de 45 s
 * en el agente con lo que se decidió de cada una. La que va al nocturno (`"nightly": true`) sale `SKIP` aunque el cambio
 * la toque; la que lleva una excepción firmada corre como siempre. Sin saber qué cambió corren todas, y una lista que no
 * se deja leer no saltea ninguna.
 *
 * LAS DE CENSO (`"census": true` en suites.json) no se saltean nunca, ni con `--deps` ni con `--direct`: cuentan algo
 * en el árbol real (las comparaciones de rutas de cada freno, los casos de las suites vigiladas) contra una línea de base,
 * una lista o una regla, y llegan a los archivos por esa lista, por lo que cargan o recorriendo carpetas, sin nombrarlos.
 * Un cambio en uno de esos archivos las pone en rojo sin que su código lo nombre: salteadas en el pedido, el rojo sale
 * recién en la cola (T-1846, T-2145). Cada una tarda pocos segundos: corre en todos los pedidos.
 *
 * POR UN COMANDO O UNA COPIA (con `--direct`): una suite que corre `pipeline.js write-findings` usa la parte que atiende
 * ese comando sin nombrarla, y una que copia `scripts/lib` a un arnés de juguete se rompe si un programa de ahí pasa a
 * cargar algo de otra carpeta. Las dos corren (`reach`, en scripts/ci/suite-deps.js: la tabla de los comandos se lee de
 * pipeline.js y marker.js, no hay lista a mano). Cuando lo tocado es una biblioteca que carga una de sus partes no se
 * sabe qué suite llega a usarla, y seguir todo lo que carga cada programa elegiría unas 500 más por pedido: no corren, y
 * un renglón dice cuántas son (T-2661).
 *
 * LA COLA COMO RED (`--net-queue`, con `--direct`): en un pedido del repo público la red de lo salteado no es la noche
 * sino la cola de merge, que corre todas las suites antes de que el pedido entre a main. Con esta opción `--direct`
 * saltea sin foto nocturna, como si la red hubiera medido todas. La pasa sólo la CI pública en un `pull_request`
 * (scripts/ci/public-ci.sh); en la cola y en main no se pasa, y ahí corren todas. Lo demás de `--direct` sigue igual:
 * si el cambio toca cómo se eligen o corren las pruebas, corre todo.
 *
 * Uso:  node suites-for-change.js --suites <suites.json> --scripts <raíz scripts del arnés>
 *            [--skills <carpeta de skills>] [--changed <archivo con un cambio por línea>] [--heavy <heavy-suites.json>]
 *            [--changed-with-docs <la lista entera, con los .md>] [--deps|--direct [--nightly <ultimo-suites.json>|--net-queue] [--added-removed <archivo>]]
 *            [--over-limit <suites-over-limit.json>]
 * Salida (stdout): `ROOT\tagent-skills\t<carpeta>\t<de dónde salió>\t<ok|missing>` (una línea; de dónde salió:
 *        variable | own-clone | installed | --skills), `RUN\t<ruta absoluta>` por suite a correr, en el orden de
 *        suites.json (diarias y semanales), y `SKIP\t<nombre>\t<motivo>` por suite diferida. Avisos a stderr.
 * Sale 0 con la lista escrita · 2 si suites.json no se deja leer o no se pudo resolver la raíz de las skills.
 */

const fs = require('fs');
const path = require('path');

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : null;
}

// La regla es UNA: la del portón de las stories, que vive en agent-skills (una copia a mano divergiría en los
// espacios). Sin ella no se difiere nada: corre todo.
function gateRule(skillsRoot) {
  try {
    const lib = require(path.join(skillsRoot, 'tycon-pipeline', 'scripts', 'lib', 'touched-files.js'));
    if (typeof lib.isValidPattern === 'function' && typeof lib.touches === 'function') return lib;
    return { missing: 'touched-files.js no exporta isValidPattern y touches' };
  } catch (e) {
    return { missing: `no encontré la regla del portón de las stories en ${skillsRoot} (${e.code || e.message})` };
  }
}

function readChanged(file) {
  if (!file) return { known: false, reason: 'no hay lista de cambios' };
  try {
    return { known: true, files: fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean) };
  } catch (e) {
    return { known: false, reason: `la lista de cambios no se deja leer (${e.code || e.message})` };
  }
}

/**
 * La red de `--deps`: lo que la rama saltea lo mide el banco nocturno. Sin su última foto
 * (`scripts/controls-bench/ultimo-suites.json` de origin/main), con `complete` distinto de true o con más de 36 h, esa red
 * no está. Devuelve el motivo por el que no hay red, o null si la hay.
 */
const NIGHTLY_MAX_HOURS = 36;
function nightlyNet(file, now = Date.now()) {
  if (!file) return 'no hay foto nocturna (--nightly)';
  let photo;
  try {
    photo = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return `la foto nocturna ${file} no se deja leer (${e.code || e.message})`;
  }
  if (!photo || photo.complete !== true) return `la foto nocturna dice complete: ${JSON.stringify(photo && photo.complete)}`;
  const at = Date.parse(photo.ts);
  if (!Number.isFinite(at)) return `la foto nocturna no trae una hora legible (ts: ${JSON.stringify(photo.ts)})`;
  const hours = (now - at) / 3600000;
  if (hours > NIGHTLY_MAX_HOURS) return `la foto nocturna es de hace ${Math.round(hours)} h (más de ${NIGHTLY_MAX_HOURS})`;
  return null;
}

/**
 * La red de `--direct`, suite por suite: lo que el pedido saltea lo mide la noche. Hace falta una foto de las últimas
 * 36 h que diga qué corrió (`ran`); una suite que la noche no corrió, o que quedó sin medir (`unmeasured`), no tiene red y
 * corre en el pedido. La foto entera no tiene que estar completa. Devuelve `{ problem }` o `{ measured }` (nombres).
 */
function nightlyMeasured(file, now = Date.now()) {
  if (!file) return { problem: 'no hay foto nocturna (--nightly)' };
  let photo;
  try {
    photo = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return { problem: `la foto nocturna ${file} no se deja leer (${e.code || e.message})` };
  }
  const at = Date.parse(photo && photo.ts);
  if (!Number.isFinite(at)) return { problem: `la foto nocturna no trae una hora legible (ts: ${JSON.stringify(photo && photo.ts)})` };
  const hours = (now - at) / 3600000;
  if (hours > NIGHTLY_MAX_HOURS) return { problem: `la foto nocturna es de hace ${Math.round(hours)} h (más de ${NIGHTLY_MAX_HOURS})` };
  if (hours < -1) return { problem: 'la foto nocturna dice ser de una hora posterior a ahora' };
  if (!Array.isArray(photo.ran)) return { problem: 'la foto nocturna no dice qué suites corrió (ran)' };
  const bare = (n) => String(n).replace(/\(no-medida\)$/, '');
  const unmeasured = new Set((Array.isArray(photo.unmeasured) ? photo.unmeasured : []).map(bare));
  return { measured: new Set(photo.ran.map(bare).filter((n) => !unmeasured.has(n))) };
}

// Con `--direct`, además de cómo se eligen las suites, corre todo si el cambio toca lo que corre las pruebas o las
// deja pasar: el pipeline (también el de la CI pública, que elige las pruebas del pedido público), el instalador
// (también el del freno de producción), el portón de CI y la regla con que elige las carpetas, o los ganchos de git.
const DIRECT_RUNS_ALL = /^(pipelines\/|scripts\/setup\/|\.githooks\/)|^\.github\/workflows\/ci\.yml$|(^|\/)install-tycon-hooks\.[^/]+$|(^|\/)tycon-ci-gate\.js$|^scripts\/production\/install-guard\.[^/]+$|^skills\/tycon-pipeline\/scripts\/lib\/touched-files\.js$/;
// Los YAML de `pipelines/` que no eligen ni corren las pruebas de un pedido, ni lo dejan pasar: los nocturnos, el
// semanal de las sondas de comportamiento, el de Windows (se lanza a mano sobre una rama), el de los índices (corre al
// empujar a main) y los de operaciones. Siguen la regla común: corren las suites que los nombran. La lista es la de los
// que NO, cerrada: un YAML que no está acá (el de la validación del pedido, el pre-commit que exige la política de rama,
// las plantillas, uno nuevo) corre todo.
const DIRECT_PIPELINE_OWN_SUITES = /^pipelines\/(operations\/|azure-pipelines(-(banco|comportamiento|dependencias|indices|public-leak-check|tablero|vigilante|windows))?\.yml$)/;
const runsAllDirect = (f) => DIRECT_RUNS_ALL.test(f) && !DIRECT_PIPELINE_OWN_SUITES.test(f);
// el código de una suite que nombra la carpeta `pipelines` (`pipelines/…` o `'pipelines'` armado con path.join)
const WALKS_PIPELINES = /(^|[^A-Za-z0-9_-])pipelines(\/|['"`])/;
// el código que lee el contenido de una carpeta (en Node): lo que recorre sin nombrar cada archivo
const READS_FOLDER = /\b(readdirSync|readdir|opendirSync|opendir|globSync)\s*\(/;
const READS_FOLDER_ALL = new RegExp(READS_FOLDER.source, 'g');

/**
 * Las carpetas que lee el código de una suite (`text`, en `rel`), para la regla de las carpetas. `wide`: las que nombra
 * en cualquier lugar de un código que lee carpetas (la lista de carpetas que recorre un `for`). `inCall`: las escritas
 * dentro de la misma llamada que lee (`readdirSync(path.join(ROOT, 'guides'))`). Desde la raíz del repo o desde la
 * carpeta de la suite; sin las demasiado amplias de suite-deps.js, que son el comienzo de un `path.join` con variables.
 */
function foldersRead(text, rel, D) {
  const wide = new Set();
  const inCall = new Set();
  if (!READS_FOLDER.test(text)) return { wide: [], inCall: [] };
  const add = (set, c) => {
    // la barra de adelante es la de una suma (`ROOT + '/scripts/hooks'`): la ruta sigue siendo del repo
    const limpia = c.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').replace(/\/+$/, '');
    if (!limpia) return;
    for (const cand of [limpia, path.posix.join(path.posix.dirname(rel), limpia)]) {
      const dirRel = path.posix.normalize(cand);
      if (!dirRel || dirRel === '.' || dirRel.startsWith('..') || D.TOO_BROAD.test(dirRel)) continue;
      set.add(dirRel);
    }
  };
  for (const c of D.candidates(text)) add(wide, c);
  for (const m of text.matchAll(READS_FOLDER_ALL)) {
    // lo que va entre los paréntesis de la llamada, con los paréntesis de adentro (`path.join(…)`)
    let i = m.index + m[0].length;
    let depth = 1;
    const start = i;
    for (; i < text.length && depth > 0; i++) {
      if (text[i] === '(') depth++;
      else if (text[i] === ')') depth--;
    }
    // de `path.join(ROOT, 'guides', 'pieces')` vale `guides/pieces`, no cada tramo suelto: un tramo que empieza otra
    // ruta de la misma llamada no es la carpeta que lee
    const cands = [...D.candidates(text.slice(start, i - 1))];
    for (const c of cands) if (!cands.some((o) => o.startsWith(`${c}/`))) add(inCall, c);
  }
  return { wide: [...wide], inCall: [...inCall] };
}

/**
 * ¿La suite lee una carpeta donde cae algo del cambio? Un archivo de código (`code`) cuenta en cualquier carpeta que su
 * código nombra (T-801). Un .md (`docs`) cuenta en las que nombra con dos tramos o más (`guides/pieces`) o en la escrita
 * dentro de la llamada que lee: `guides` suelta la nombran decenas de suites para armar la ruta de una sola guía, y con
 * esa regla cualquier guía elegía unas 45 (T-1831). `docs` en null es «no sé qué .md cambiaron»: corre si lee alguna
 * carpeta que puede tener uno. `isDir(relDir)` dice si la carpeta está; al disco se le pregunta sólo por las que tienen
 * algo del cambio. `cache` guarda las carpetas de cada suite.
 */
function readsTouchedFolder({ text, rel, code = [], docs = [], isDir, cache = null, D = require('./suite-deps.js') }) {
  if (!READS_FOLDER.test(text)) return false;
  let f = cache ? cache.get(rel) : null;
  if (!f) {
    f = foldersRead(text, rel, D);
    if (cache) cache.set(rel, f);
  }
  const inside = (file, dirs) => dirs.some((d) => file.startsWith(`${d}/`) && isDir(d));
  if (code.some((x) => inside(x, f.wide))) return true;
  const forMd = [...new Set([...f.wide.filter((d) => d.includes('/')), ...f.inCall])];
  if (docs === null) return forMd.some((d) => isDir(d));
  return docs.some((x) => inside(x, forMd));
}

/**
 * ¿El código de la suite (`text`, en `rel`) nombra el archivo `f`? Su ruta, su nombre con extensión, o su nombre sin
 * extensión si tiene 4 letras o más (`w` suelta no nombra `w.js`); cada uno como palabra entera, no pegado a una letra, un
 * dígito, `_` ni `-`: `DATABASE` no nombra un archivo `BASE`, ni `estate.js` a `state.js`.
 * El nombre sin extensión cuenta sólo escrito como el de un archivo: después de una barra o una comilla, y antes de una
 * comilla, un punto o una barra (`require('../lib/state')`, `'state.json'` nombran a `state.js`). Suelto es una palabra
 * más: `repos` aparece en cientos de suites que no leen `repos.json`, y las hacía correr a todas.
 * Si en el repo hay otro archivo con el mismo nombre (`ambiguous`), el nombre solo no alcanza: tiene que venir con su
 * carpeta (`dependencies/repos.json`), o la carpeta nombrada como palabra en la suite (lo que arma `path.join`), o la
 * suite en la misma carpeta que el archivo. La ruta entera nombra siempre.
 */
function names(text, f, { rel = null, ambiguous = null } = {}) {
  if (nombraEntero(text, f)) return true;
  const base = path.posix.basename(f);
  const stem = base.replace(/\.[^.]+$/, '');
  const hit = nombraEntero(text, base) || (stem !== base && stem.length >= 4 && nombraComoArchivo(text, stem));
  if (!hit) return false;
  if (!ambiguous || !ambiguous.has(base)) return true;
  const dir = path.posix.dirname(f);
  if (dir === '.') return true;
  const parent = path.posix.basename(dir);
  if (nombraEntero(text, `${parent}/${base}`) || nombraEntero(text, parent)) return true;
  if (rel === null) return false;
  if (path.posix.dirname(rel) === dir) return true;
  return relativeRefs(text).some((r) => path.posix.join(path.posix.dirname(rel), r) === f || path.posix.join(path.posix.dirname(rel), `${r}.js`) === f);
}

// La suite que revisa todos los lanzamientos de procesos del arnés (la ventana oculta en Windows) lo declara con un renglón
// `lane-covers-launches` en un comentario: no nombra los archivos que revisa, así que sus dependencias no la eligen.
const COVERS_LAUNCHES = /lane-covers-launches\b/;

/**
 * ¿Corre la suite de texto `text` porque el cambio lanza procesos? Sí si la suite lo declara (`lane-covers-launches`) y un
 * archivo de código tocado (`files`, rutas del repo) carga `child_process`. `read(f)` da el texto de un archivo tocado; uno
 * que no se deja leer (borrado) no lanza nada. `memo` (un objeto) guarda la respuesta del cambio entre suites. La usan el
 * camino corto (test-changed.js) y la CI del pedido: es una sola regla, y sólo suma suites.
 */
function coversTouchedLaunches(text, files, read, memo = null) {
  if (!COVERS_LAUNCHES.test(String(text || ''))) return false;
  if (memo && typeof memo.launches === 'boolean') return memo.launches;
  const launches = files.some((f) => {
    if (!/\.(c|m)?js$/.test(f)) return false;
    try { return /child_process/.test(read(f)); } catch (_) { return false; }
  });
  if (memo) memo.launches = launches;
  return launches;
}

// las rutas relativas entre comillas (`'../state.js'`, `"./lib/x"`): resueltas desde la suite, dicen qué archivo es
function relativeRefs(text) {
  return [...text.matchAll(/['"`](\.\.?\/[^'"`\s]+)['"`]/g)].map((m) => m[1]);
}

// el nombre sin extensión escrito como el de un archivo: `/state'`, `'state.`, `"state/`
function nombraComoArchivo(text, stem) {
  if (!text.includes(stem)) return false;
  const esc = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`[/'"\`]${esc}['"\`./]`).test(text);
}

/**
 * Los nombres de archivo que se repiten en el repo (`git ls-files`): ahí el nombre solo no dice cuál es. Sin git, ninguno
 * (null): el nombre solo sigue alcanzando, como antes, y corre de más.
 */
function repeatedNames(repoRoot) {
  const r = require('../lib/clean-git-env.js').spawnGit(String(repoRoot), ['-c', 'core.quotePath=false', 'ls-files'], { timeout: 'none', maxBuffer: 1 << 28 });
  if (r.status !== 0 || typeof r.stdout !== 'string') return null;
  const seen = new Set();
  const twice = new Set();
  for (const f of r.stdout.split('\n')) {
    if (!f) continue;
    const b = path.posix.basename(f);
    if (seen.has(b)) twice.add(b); else seen.add(b);
  }
  return twice;
}

function nombraEntero(text, s) {
  if (!s || !text.includes(s)) return false;
  const esc = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_-])${esc}([^A-Za-z0-9_-]|$)`).test(text);
}

/**
 * Lo que hay que buscar en el código de una suite para saber si usaba un archivo que el cambio borró o movió: su nombre (`state.js`); su nombre sin extensión pegado a una barra y a una
 * comilla, como lo escribe un `require` (`/state'`); y cada carpeta que lo contenía y ya no está en el disco
 * (`scripts/widgets`), de dos tramos o más —`scripts` sola nombraría casi todo—.
 */
function missingNeedles(missing, repoRoot) {
  const out = new Set();
  for (const m of missing) {
    const base = path.posix.basename(m);
    out.add(base);
    const stem = base.replace(/\.[^.]+$/, '');
    if (stem && stem !== base) for (const q of ["'", '"', '`']) out.add(`/${stem}${q}`);
    for (let d = path.posix.dirname(m); d.includes('/'); d = path.posix.dirname(d)) {
      if (fs.existsSync(path.join(repoRoot, d))) break;
      out.add(d);
    }
  }
  return [...out];
}

// La raíz `agent-skills`: `--skills` si se pasó; si no, LA función que usan todos los lectores de suites.json.
function skillsRootOf(argv) {
  const given = arg(argv, '--skills');
  if (given) return { dir: given, source: '--skills' };
  const d = require('../lib/skills-dir.js').resolveSkillsDirs(process.env.TYCON_SKILLS_DIR || '');
  return { dir: d.skills, source: d.source };
}

const realDir = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } };

/**
 * Un patrón de heavy-suites.json como expresión regular sobre la ruta relativa de un archivo del cambio: `**` es
 * cualquier cosa (también barras), `*` un tramo sin barras, el resto literal. null si no es un patrón aceptable (vacío,
 * absoluto, con `..` o con barras invertidas).
 */
function heavyPattern(text) {
  if (typeof text !== 'string' || !text || text.startsWith('/') || text.includes('\\') || text.split('/').includes('..')) return null;
  const body = text.split('**').map((part) => part.split('*').map((lit) => lit.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*');
  return new RegExp(`^${body}$`);
}

/**
 * Las suites de heavy-suites.json, cada una con sus patrones (los de `shared` más los suyos; con `"shared": false`,
 * sólo los suyos). `problem` si el archivo no se deja leer o trae algo que no se puede interpretar: entonces no se
 * difiere ninguna (corre todo).
 */
function readHeavy(file) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return { problem: `${file} no se deja leer (${e.code || e.message})` };
  }
  const group = (entry, name) => {
    if (entry === undefined && name === 'shared') return [];
    if (!entry || !Array.isArray(entry.patterns)) return `«${name}» no trae una lista «patterns»`;
    const bad = entry.patterns.filter((x) => heavyPattern(x) === null);
    return bad.length ? `«${name}» trae patrones que no se pueden interpretar: ${JSON.stringify(bad)}` : entry.patterns.map(heavyPattern);
  };
  const shared = group(data && data.shared, 'shared');
  if (typeof shared === 'string') return { problem: `${file}: ${shared}` };
  if (!data.suites || typeof data.suites !== 'object' || Array.isArray(data.suites)) return { problem: `${file} no trae «suites»` };
  // `deps_ignore`: carpetas de datos que no viajan ni se instalan y que el código de las
  // pesadas nombra en rutas de juguete (el laboratorio, los avisos de los hooks). No eligen pesadas por el grafo; una
  // pesada que lea datos reales de ahí los pone en sus patrones. Sin la clave, no se ignora nada
  const ignore = data.deps_ignore === undefined ? [] : group(data.deps_ignore, 'deps_ignore');
  if (typeof ignore === 'string') return { problem: `${file}: ${ignore}` };
  // `groups`: un criterio con nombre que varias suites comparten.
  // La suite que lo nombra (`"group": "<nombre>"`) corre SÓLO si el cambio toca los patrones del grupo o los suyos: no
  // hereda `shared` ni se elige por lo que usa su código. Nació para las suites del laboratorio del instalador, que
  // corren en la rama sólo cuando el cambio toca el instalador (el grupo `installer` dice su costo aceptado). Un grupo
  // mal escrito, o una suite que nombra uno que no existe, deja el archivo sin leer: corre todo.
  if (data.groups !== undefined && (!data.groups || typeof data.groups !== 'object' || Array.isArray(data.groups))) return { problem: `${file}: «groups» no es un objeto de grupos` };
  const groups = new Map();
  for (const [name, entry] of Object.entries(data.groups || {})) {
    const patterns = group(entry, name);
    if (typeof patterns === 'string') return { problem: `${file}: el grupo ${patterns}` };
    // Un grupo sin ningún patrón no elige nada: las suites que lo nombran quedarían sólo con su propio archivo, y un
    // cambio en lo que el grupo decía cuidar las saltearía sin aviso. Lista vacía = mal escrito
    if (!patterns.length) return { problem: `${file}: el grupo «${name}» trae la lista «patterns» vacía` };
    groups.set(name, patterns);
  }
  const suites = new Map();
  const readsMd = new Set();
  const depsMode = new Map();
  const graphLines = new Map();
  const grouped = new Map();
  for (const [name, entry] of Object.entries(data.suites)) {
    const own = group(entry, name);
    if (typeof own === 'string') return { problem: `${file}: ${own}` };
    // `group`: el nombre de un grupo de `groups`. Con grupo, el criterio entero es el del grupo más lo propio: no admite
    // `shared`, `deps` ni las claves del grafo (dirían otra cosa a la vez). Otro valor no se adivina
    if (entry.group !== undefined) {
      if (typeof entry.group !== 'string' || !entry.group) return { problem: `${file}: «${name}» trae «group» que no es el nombre de un grupo (${JSON.stringify(entry.group)})` };
      if (!groups.has(entry.group)) return { problem: `${file}: «${name}» nombra el grupo «${entry.group}», que no está en «groups»` };
      const extra = ['shared', 'deps', 'graph_whole_lines', 'graph_whole_sha', 'reads_md'].filter((k) => entry[k] !== undefined);
      if (extra.length) return { problem: `${file}: «${name}» nombra un grupo y además trae ${extra.map((k) => `«${k}»`).join(', ')}: con grupo, el criterio es el del grupo` };
      depsMode.set(name, false);
      grouped.set(name, entry.group);
      suites.set(name, [...groups.get(entry.group), ...own]);
      continue;
    }
    // `shared` de una suite: sin poner o true, hereda; false, no. Otro valor no se adivina
    if (entry.shared !== undefined && typeof entry.shared !== 'boolean') return { problem: `${file}: «${name}» trae «shared» que no es true ni false (${JSON.stringify(entry.shared)})` };
    // `reads_md`: la pesada mira también los .md del cambio (la copia pública los publica). Otro valor no se adivina
    if (entry.reads_md !== undefined && typeof entry.reads_md !== 'boolean') return { problem: `${file}: «${name}» trae «reads_md» que no es true ni false (${JSON.stringify(entry.reads_md)})` };
    // `deps`: sin poner o true, también lo que usa su código; false, sólo sus patrones; "graph", lo
    // que usa sin el «depende de todo» (su ls-files o su grep son sobre un repo de juguete). Otro valor no se adivina
    if (![undefined, true, false, 'graph'].includes(entry.deps)) return { problem: `${file}: «${name}» trae «deps» que no es true, false ni "graph" (${JSON.stringify(entry.deps)})` };
    // `graph_whole_lines`: cuántas líneas de su código recorren el repo, según quien revisó el «graph». Otro valor no se adivina
    if (entry.graph_whole_lines !== undefined && !(Number.isInteger(entry.graph_whole_lines) && entry.graph_whole_lines >= 0)) {
      return { problem: `${file}: «${name}» trae «graph_whole_lines» que no es un entero desde 0 (${JSON.stringify(entry.graph_whole_lines)})` };
    }
    // `graph_whole_sha`: la huella de esas líneas (12 hexadecimales). Otro valor no se adivina
    if (entry.graph_whole_sha !== undefined && !(typeof entry.graph_whole_sha === 'string' && /^[0-9a-f]{12}$/.test(entry.graph_whole_sha))) {
      return { problem: `${file}: «${name}» trae «graph_whole_sha» que no son 12 caracteres hexadecimales (${JSON.stringify(entry.graph_whole_sha)})` };
    }
    if (entry.reads_md === true) readsMd.add(name);
    depsMode.set(name, entry.deps === undefined ? true : entry.deps);
    if (entry.graph_whole_lines !== undefined) graphLines.set(name, { lines: entry.graph_whole_lines, sha: entry.graph_whole_sha });
    suites.set(name, entry.shared === false ? own : [...shared, ...own]);
  }
  return { suites, readsMd, depsMode, graphLines, ignore, grouped, groups };
}

// Lo que, si el cambio lo toca, hace correr todo: cómo se eligen las suites.
// Lo que define el criterio de un grupo: tocarlo corre las suites del grupo aunque el cambio no toque sus patrones.
const GROUP_CRITERION = ['scripts/ci/suites-for-change.js', 'scripts/ci/heavy-suites.json'];

const SELECTION_ITSELF = ['scripts/ci/suites-for-change.js', 'scripts/ci/suite-deps.js', 'scripts/ci/heavy-suites.json',
  'scripts/ci/suites-over-limit.json', 'pipelines/azure-pipelines-maintainers-pr.yml', 'pipelines/templates/run-suites.yml'];

/**
 * El criterio de un grupo de heavy-suites.json para quien corre suites fuera de este guion (el portón de las stories,
 * lib/run-suites-json.js): `skips(name, files)` dice si la suite `name` del grupo se puede dejar para el banco nocturno
 * porque el cambio (`files`, rutas del repo) no toca los patrones del grupo, los suyos ni cómo se eligen las suites.
 * Una suite que no es del grupo nunca se saltea, y `skips` no dice si lo es: eso lo dice `incluye(name)`, para quien
 * necesita saber qué suites del grupo vuelven a correr aunque una completa anterior las haya diferido o medido.
 * `problem` si el archivo no se deja leer: entonces no se saltea ninguna.
 */
function groupCriterion(file, groupName) {
  const heavy = readHeavy(file);
  if (heavy.problem) return { problem: heavy.problem };
  return {
    incluye(name) {
      return heavy.grouped.get(name) === groupName;
    },
    skips(name, files) {
      if (heavy.grouped.get(name) !== groupName) return false;
      const norm = files.map((f) => String(f).replace(/\\/g, '/'));
      if (norm.some((f) => SELECTION_ITSELF.includes(f))) return false;
      return !norm.some((f) => heavy.suites.get(name).some((re) => re.test(f)));
    },
  };
}

/**
 * Lo compartido de heavy-suites.json (`shared.patterns`, la red común de las pesadas) para quien corre suites fuera de este
 * guion (el portón de las stories, después de una completa verde): `touched(files)` devuelve el primer archivo del cambio
 * que lo toca, o null. `problem` si el archivo no se deja leer: entonces quien pregunta corre todo.
 */
function sharedCriterion(file) {
  const heavy = readHeavy(file);
  if (heavy.problem) return { problem: heavy.problem };
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const patterns = ((data.shared && data.shared.patterns) || []).map(heavyPattern);
  return {
    touched(files) {
      return files.map((f) => String(f).replace(/\\/g, '/')).find((f) => patterns.some((re) => re.test(f))) || null;
    },
  };
}

/**
 * El piso del instalador (la parte installer-floor de scripts/ci/public-ci.sh): si el cambio toca lo que leen sus
 * suites. Eso es lo que el repo ya declara: los patrones del grupo `installer` de heavy-suites.json, y por cada suite del
 * piso su propio archivo, sus patrones en heavy-suites.json y su `gate_only_when_touching` de suites.json. Tocar cómo
 * se elige también la corre. `problem` si algo no se deja leer: entonces corre.
 */
function floorCriterion(heavyFile, suitesFile, rutas) {
  const heavy = readHeavy(heavyFile);
  if (heavy.problem) return { problem: heavy.problem };
  if (!heavy.groups.has('installer')) return { problem: `${heavyFile} no trae el grupo «installer»` };
  let entries;
  try {
    const s = JSON.parse(fs.readFileSync(suitesFile, 'utf8'));
    entries = [...(s.diarias || []), ...(s.semanales || [])];
  } catch (e) {
    return { problem: `${suitesFile} no se deja leer (${e.code || e.message})` };
  }
  const patterns = [...heavy.groups.get('installer')];
  for (const ruta of rutas) {
    patterns.push(heavyPattern(`scripts/${ruta}`), ...(heavy.suites.get(path.basename(ruta)) || []));
    const entry = entries.find((e) => e && e.raiz === 'arnes' && e.ruta === ruta);
    for (const g of (entry && entry.gate_only_when_touching) || []) {
      const re = heavyPattern(g);
      if (!re) return { problem: `${suitesFile}: «${ruta}» trae un patrón que no se puede interpretar: ${JSON.stringify(g)}` };
      patterns.push(re);
    }
  }
  const itself = [...SELECTION_ITSELF, 'scripts/ci/public-ci.sh', '.github/workflows/ci.yml', 'scripts/tests/suites.json'];
  return {
    touched(files) {
      return files.map((f) => String(f).replace(/\\/g, '/')).find((f) => itself.includes(f) || patterns.some((re) => re && re.test(f))) || null;
    },
  };
}

// ── Las que pasan del límite en la validación de una rama ───────────────────────────────
// scripts/ci/suites-over-limit.json dice, por suite, qué se decidió: `"nightly": true` (la rama no la corre nunca: la
// corre el banco nocturno) o `"exception"` firmada (corre como siempre, y alguien se hizo cargo). Una entrada mal
// formada deja el archivo ENTERO sin leer: una excepción sin firma no cuenta, y media lista leída saltearía suites con
// una decisión que nadie tomó. Las `legacy-names-*` no entran: son nombres en retiro.
const LEGACY_NAMES = /^legacy-names-/;
const filled = (x) => typeof x === 'string' && x.trim() !== '';
function readOverLimit(file) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return { problem: `${file} no se deja leer (${e.code || e.message})` }; }
  const bad = (why) => ({ problem: `${file}: ${why}` });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('no es un objeto');
  if (typeof raw.limit_seconds !== 'number' || !(raw.limit_seconds > 0)) return bad('«limit_seconds» no es un número mayor que 0');
  if (!filled(raw.weight_set)) return bad('falta «weight_set», el juego de pesos con que se mide');
  if (!raw.suites || typeof raw.suites !== 'object' || Array.isArray(raw.suites)) return bad('«suites» no es un objeto');
  const suites = new Map();
  const nightly = new Set();
  for (const [name, e] of Object.entries(raw.suites)) {
    if (LEGACY_NAMES.test(name)) return bad(`${name} no puede tener entrada: las legacy-names-* no se tocan, se retiran con la story 8.15`);
    if (!e || typeof e !== 'object' || Array.isArray(e)) return bad(`${name}: su entrada no es un objeto`);
    const toNightly = e.nightly !== undefined;
    const excepted = e.exception !== undefined;
    if (toNightly === excepted) return bad(`${name}: lleva «nightly» o «exception», una sola de las dos`);
    if (toNightly) {
      if (e.nightly !== true) return bad(`${name}: «nightly» sólo puede ser true`);
      if (!filled(e.why)) return bad(`${name}: va al nocturno sin decir por qué («why»)`);
      nightly.add(name);
    } else {
      const x = e.exception;
      if (!x || typeof x !== 'object' || Array.isArray(x)) return bad(`${name}: «exception» no es un objeto`);
      if (!filled(x.signed_by)) return bad(`${name}: una excepción sin firma no cuenta («signed_by»)`);
      if (typeof x.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x.date)) return bad(`${name}: la excepción no dice cuándo se firmó («date», AAAA-MM-DD)`);
      if (!filled(x.why)) return bad(`${name}: la excepción no dice por qué («why»)`);
      if (x.until !== undefined && !filled(x.until)) return bad(`${name}: «until» no es un texto`);
    }
    suites.set(name, e);
  }
  return { limit: raw.limit_seconds, weightSet: raw.weight_set, suites, nightly };
}
/**
 * Lo que falta decidir y lo que sobra: cada suite de `weights` (nombre → segundos en el agente) que pasa del límite tiene
 * que tener entrada, y cada entrada tiene que ser de una suite de la lista que hoy pasa del límite.
 * Lo que pide decisión se juzga parte por parte: partir una suite es la forma de que cada parte entre en el límite.
 * Pero la excepción firmada de una parte NO sobra si la suite entera (la suma de sus partes) pasa del límite: el grupo del
 * laboratorio del instalador de scripts/ci/heavy-suites.json juzga entera la suite partida («el criterio es el de la
 * suite entera») y su control exige la decisión en cada parte. Sin esto las dos reglas se contradirían (dos partes de
 * 27 y 35 s, con la suite entera en 62 s, saldrían «la entrada sobra» acá y «sin decisión» allá). Sólo la
 * excepción: una parte liviana mandada «al nocturno» se sigue juzgando sola, porque esa decisión la saca de la validación.
 */
const SPLIT_PART = /^(.*)\.p[1-9]\d*\.test\.(js|sh)$/;
function wholeWeights(weights) {
  const whole = (n) => { const m = SPLIT_PART.exec(n); return m ? `${m[1]}.test.${m[2]}` : n; };
  const sum = {};
  for (const [n, w] of Object.entries(weights || {})) {
    const k = whole(n);
    sum[k] = typeof w === 'number' && (sum[k] === undefined || typeof sum[k] === 'number') ? (sum[k] || 0) + w : null;
  }
  return Object.fromEntries(Object.keys(weights || {}).map((n) => [n, sum[whole(n)] === null ? (weights || {})[n] : sum[whole(n)]]));
}
function overLimitProblems(cfg, weights, suiteNames) {
  const out = [];
  const judged = wholeWeights(weights);
  const shown = (n) => (judged[n] === (weights || {})[n] ? `${judged[n]} s` : `${judged[n]} s entera, ${weights[n]} s esta parte`);
  for (const [name, w] of Object.entries(weights || {})) {
    if (typeof w !== 'number' || w <= cfg.limit || LEGACY_NAMES.test(name)) continue;
    if (!cfg.suites.has(name)) out.push(`${name} pasa de ${cfg.limit} s (${w} s) y nadie decidió qué hacer: se parte, va al nocturno o lleva una excepción firmada`);
  }
  for (const name of cfg.suites.keys()) {
    if (!suiteNames.has(name)) out.push(`${name} tiene una decisión y no está en suites.json: si se renombró o se partió, la entrada sobra`);
    else if (typeof (weights || {})[name] !== 'number') out.push(`${name} tiene una decisión y no tiene peso medido en el juego de la validación: la entrada sobra`);
    else if ((cfg.suites.get(name) || {}).exception ? judged[name] <= cfg.limit : weights[name] <= cfg.limit) {
      out.push(`${name} tiene una decisión y ya no pasa de ${cfg.limit} s (${(cfg.suites.get(name) || {}).exception ? shown(name) : `${weights[name]} s`}): la entrada sobra`);
    }
  }
  return out;
}

// los renglones de las que pueden usar lo tocado y no corren, y de lo que no se pudo leer: `test-changed.js` los busca
// para repetirlos en la máquina
const LOOSE_NOTE = 'suite(s) pueden usar lo tocado por un comando y no corren acá';
const UNREAD_NOTE = 'no pude leer';

function main(argv) {
  const suitesFile = arg(argv, '--suites');
  const scriptsRoot = arg(argv, '--scripts');
  if (!suitesFile || !scriptsRoot) {
    process.stderr.write('uso: suites-for-change.js --suites <suites.json> --scripts <dir> [--skills <dir>] [--changed <archivo>] [--changed-with-docs <archivo>] [--heavy <heavy-suites.json>] [--deps|--direct [--nightly <ultimo-suites.json>|--net-queue] [--added-removed <archivo>]] [--groups-alone] [--over-limit <suites-over-limit.json>]\n');
    return 2;
  }
  let root;
  try {
    root = skillsRootOf(argv);
  } catch (e) {
    process.stderr.write(`❌ no pude resolver la raíz de las skills (${e.code || e.message}): sin ella no sé de dónde corren las suites de agent-skills\n`);
    return 2;
  }
  const skillsRoot = root.dir;
  let suites;
  try {
    suites = JSON.parse(fs.readFileSync(suitesFile, 'utf8'));
  } catch (e) {
    process.stderr.write(`❌ ${suitesFile} no se deja leer (${e.message}): sin la lista de suites no sé qué correr\n`);
    return 2;
  }
  let changed = readChanged(arg(argv, '--changed'));
  // La lista tal cual, antes de mirar la regla del portón: el criterio de las dos más largas no depende de ella.
  const listed = changed;
  const heavyFile = arg(argv, '--heavy');
  let heavy = heavyFile ? readHeavy(heavyFile) : { suites: new Map(), readsMd: new Set(), depsMode: new Map(), graphLines: new Map(), ignore: [], grouped: new Map() };
  if (heavy.problem) {
    process.stderr.write(`⚠️  ${heavy.problem}: no difiero ninguna suite, corre todo\n`);
    changed = { known: false, reason: `el criterio de las suites largas (${heavyFile}) no se pudo leer` };
    heavy = { suites: new Map(), readsMd: new Set(), depsMode: new Map(), graphLines: new Map(), ignore: [], grouped: new Map() };
  }
  const rule = gateRule(skillsRoot);
  if (changed.known && rule.missing) changed = { known: false, reason: rule.missing };
  if (!changed.known) process.stderr.write(`ℹ️  ${changed.reason}: corre todo\n`);
  const { isValidPattern, touches } = rule;
  // Las que pasan del límite y van al nocturno: la rama no las corre aunque el cambio las toque. Sin saber qué
  // cambió corre todo, también ellas; y si la lista no se deja leer no se saltea ninguna por el límite, y se dice.
  const overFile = arg(argv, '--over-limit');
  let toNightly = { limit: 0, names: new Set() };
  if (overFile) {
    const over = readOverLimit(overFile);
    if (over.problem) process.stderr.write(`⚠️  ${over.problem}: no salteo ninguna por el límite\n`);
    else if (changed.known) toNightly = { limit: over.limit, names: over.nightly };
  }
  const overSkip = (name) => `SKIP\t${name}\tpasa de ${toNightly.limit} s: la corre el nocturno`;
  const all = [...(suites.diarias || []), ...(suites.semanales || [])].filter((s) => s && typeof s.ruta === 'string');
  const rootExists = isDir(skillsRoot);
  const out = [`ROOT\tagent-skills\t${skillsRoot}\t${root.source}\t${rootExists ? 'ok' : 'missing'}`];
  const fromSkills = all.filter((s) => s.raiz === 'agent-skills').length;
  if (!rootExists && fromSkills) {
    process.stderr.write(`⚠️  la raíz «agent-skills» no existe: ${skillsRoot} (salió de: ${root.source}) — sus ${fromSkills} suite(s) salen NO MEDIDAS: siguen en la lista y quien la corre no las va a encontrar\n`);
  }
  // «La propia suite», como ruta del repo: scripts/<ruta> para las del arnés y, en el repo unido, skills/<ruta> para
  // las de agent-skills. Con dos repos físicos la de agent-skills queda fuera del repo y no hay ruta que comparar.
  // Para las de agent-skills se prueban DOS formas: con la
  // RAÍZ resuelta a su ruta real, y con el ARCHIVO entero resuelto. La segunda cubre `--skills`
  // apuntando a una carpeta real con un enlace por skill (la forma de `~/.claude/skills`): ahí la raíz resuelta es ella
  // misma, la ruta daría `../…` y la suite editada se diferiría. La primera se conserva porque un archivo que ya no está
  // en disco (la suite que el cambio borró) no se puede resolver. Alcanza con que una figure en el cambio: sumar una
  // forma sólo puede hacer correr una suite, nunca diferirla.
  const repoRoot = realDir(path.dirname(path.resolve(scriptsRoot)));
  const skillsReal = realDir(skillsRoot);
  const insideRepo = (abs) => {
    const rel = path.relative(repoRoot, abs).split(path.sep).join('/');
    return rel.startsWith('../') || path.isAbsolute(rel) ? null : rel;
  };
  // Una suite PARTIDA es un archivo entero con todas sus pruebas y N partes de una línea,
  // `<suite>.p<k>.test.<js|sh>`, que son lo registrado. «La propia suite» de una parte es también su archivo entero —ahí
  // viven sus casos— y lo que la reparte: el registro de duraciones y la biblioteca. Y su CÓDIGO, para leer de qué depende,
  // es el del entero (`codePath`): leído desde la parte, el entero queda un nivel más abajo, sin su «recorre el repo» ni
  // lo que nombran los guiones que nombra. Sin esto, editar el entero de una partida con criterio propio
  // saltearía todas sus partes, y una partida sin criterio dejaría de correr con cambios en lo que usa.
  // Qué ES una parte lo dicen su nombre Y su contenido: la línea que carga el entero (`runPart` en Node, `SUITE_PART=k/n`
  // con el nombre del entero en consola). Sólo por el nombre, una suite común que se llamara `x.p1.test.js` al lado de
  // un `x.test.js` ajeno se leería por las dependencias de ése, y saldría SKIP con un cambio en lo que ella sí usa. Una parte que no está o no se deja leer se toma por el nombre: sólo puede hacerla
  // correr de más. El entero cuenta como propio esté o no en disco: si el cambio lo borró o lo movió, sus partes
  // quedaron sin qué cargar y tienen que correr y salir rojas, no saltearse hasta el nocturno. El código, en cambio, se
  // lee del entero sólo si está (`codePath`); si no, de la parte. Vale para las dos raíces.
  const PART = /^(.*)\.p[1-9]\d*\.test\.(js|sh)$/;
  const wholeNames = new Map();
  const wholeNameOf = (rel) => {
    if (!rel) return null;
    if (wholeNames.has(rel)) return wholeNames.get(rel);
    const m = rel.match(PART);
    let whole = m ? `${m[1]}.test.${m[2]}` : null;
    if (whole) {
      let text = null;
      try { text = fs.readFileSync(path.join(repoRoot, rel), 'utf8'); } catch (_) { text = null; }
      const loads = m[2] === 'js' ? /suite-parts\.js['"`]\s*\)\s*\.runPart\(/ : /(^|\s)SUITE_PART=\d+\/\d+\s/;
      if (text !== null && !(loads.test(text) && (m[2] === 'js' || text.includes(path.posix.basename(whole))))) whole = null;
    }
    wholeNames.set(rel, whole);
    return whole;
  };
  const ownPaths = (s) => {
    const own = s.raiz === 'agent-skills'
      ? [path.join(skillsReal, s.ruta), realDir(path.join(skillsRoot, s.ruta))].map(insideRepo).filter(Boolean)
      : [`scripts/${s.ruta}`];
    for (const rel of [...own]) {
      const whole = wholeNameOf(rel);
      if (!whole) continue;
      const dir = path.posix.dirname(rel);
      own.push(whole, ...(whole.endsWith('.js') ? [`${dir}/suite-parts.json`, `${dir}/lib/suite-parts.js`] : [`${dir}/lib/suite-parts.sh`]));
    }
    return own;
  };
  const codePath = (s) => {
    const rel = ownPaths(s)[0];
    const whole = wholeNameOf(rel);
    return whole && fs.existsSync(path.join(repoRoot, whole)) ? whole : rel;
  };
  // --deps: una suite que no declara criterio propio corre sólo si el cambio toca
  // algo de lo que su código usa (scripts/ci/suite-deps.js). Ante la duda, corre:
  //  (a) el cambio toca cómo se elige (este archivo, el lector de dependencias, el criterio de las pesadas, la lista de
  //      las que pasan de 45 s o el pipeline) → corre todo. La lista de suites no: casi toda story suma una suite, y la
  //      nueva viene en el cambio y se corre a sí misma; las que leen la lista dependen de ella como de cualquier archivo.
  //  (b) un archivo borrado o movido no tiene dependencias que leer: corre toda suite cuyo código nombre su nombre (con
  //      extensión, sin ella dentro de comillas —`require('./state')`— o la carpeta que se fue con él).
  //  (c) una suite que no está en disco corre, y quien la corre dice «NO se midió»; una que está y no se deja leer (o
  //      algo de lo que carga), también corre.
  //  (g) sin foto nocturna completa y de las últimas 36 h no hay red para lo salteado: no se saltea nada.
  // Las de `gate_only_when_touching` siguen con su criterio: `--deps` no las mira. Las pesadas (`--heavy`),
  // sí: corren si el cambio toca sus patrones, la red de `shared` o lo que usa su código (según su `deps`), y sin
  // `--deps` utilizable corren todas, porque sus patrones no alcanzan solos (salvo las de un grupo con `--groups-alone`).
  const itself = listed.known ? listed.files.map((f) => f.replace(/\\/g, '/')).filter((f) => SELECTION_ITSELF.includes(f)) : [];
  // --groups-alone: las suites de un grupo se eligen por los patrones del grupo y los suyos aunque no haya --deps
  // utilizable, porque ése es todo su criterio. Es para la CI de GitHub, que no tiene foto nocturna; la red es el banco
  // nocturno, que las corre siempre. Con --direct pasa lo mismo: cuando el cambio toca el pipeline o cómo corren las
  // pruebas, corre todo menos el grupo, que corre sólo si el cambio toca sus patrones (las del laboratorio del
  // instalador eran ~115 de los 325 minutos de ese «corre todo»). Si el cambio toca el criterio del grupo
  // (`GROUP_CRITERION`), o no se sabe qué cambió, corren.
  const direct = argv.includes('--direct');
  // quién corre lo salteado, para el motivo de cada SKIP: la noche, o la cola de merge con `--net-queue`
  const quienCorre = argv.includes('--net-queue') ? 'la corre la cola de merge antes de main' : 'la corre el banco nocturno';
  // las de un grupo (las del instalador) que el cambio no toca tampoco corren en la cola (public-ci.sh las saltea ahí con
  // --groups-alone): ésas las sigue corriendo el banco nocturno
  const quienDelGrupo = (name) => (heavy.grouped.has(name) ? 'la corre el banco nocturno' : quienCorre);
  const criterion = listed.known ? listed.files.map((f) => f.replace(/\\/g, '/')).filter((f) => GROUP_CRITERION.includes(f)) : [];
  const wantsGroups = argv.includes('--groups-alone') || direct;
  const groupsAlone = wantsGroups && listed.known && !criterion.length;
  if (wantsGroups && criterion.length) process.stderr.write(`ℹ️  el cambio toca cómo se eligen las suites de los grupos (${criterion.join(', ')}): las de los grupos corren\n`);
  let depsSel = null;
  if (direct && listed.known && changed.known) {
    const files = listed.files.map((f) => f.replace(/\\/g, '/'));
    const all = [...new Set([...itself, ...files.filter(runsAllDirect)])];
    // la cola de merge corre todas antes de main: con ella de red, toda suite cuenta como medida
    const net = argv.includes('--net-queue') ? { measured: { has: () => true } } : nightlyMeasured(arg(argv, '--nightly'));
    if (argv.includes('--net-queue')) process.stderr.write('ℹ️  la red de lo salteado es la cola de merge: corre todas las suites antes de main\n');
    if (all.length) process.stderr.write(`ℹ️  el cambio toca cómo se eligen o corren las pruebas (${all.join(', ')}): corre todo\n`);
    else if (net.problem) process.stderr.write(`ℹ️  --direct no saltea nada: no hay red para lo salteado (${net.problem})\n`);
    else {
      // Una suite que recorre el repo (un censo, un barrido de comentarios, el que busca direcciones públicas) mira el
      // contenido de cada archivo sin nombrarlo: un archivo cambiado, nuevo o borrado cambia lo que ve. Corren siempre;
      // con sólo las altas y bajas (`--added-removed`, que se sigue aceptando), un archivo modificado que rompe el
      // barrido pasaría sin la suite que lo frena.
      const structural = true;
      process.stderr.write('ℹ️  corren las suites que recorren el repo: miran el contenido de cada archivo\n');
      const ambiguous = repeatedNames(repoRoot);
      if (!ambiguous) process.stderr.write('ℹ️  no pude listar el repo con git: un nombre de archivo repetido cuenta igual que uno único\n');
      const D = require('./suite-deps.js');
      depsSel = { direct: true, files, measured: net.measured, texts: new Map(), folders: new Map(), structural, D, cache: new Map(), ambiguous, reach: D.reach(repoRoot, files), loose: 0 };
    }
  } else if (argv.includes('--deps') && listed.known && changed.known) {
    const files = listed.files.map((f) => f.replace(/\\/g, '/'));
    const noNet = nightlyNet(arg(argv, '--nightly'));
    if (itself.length) process.stderr.write(`ℹ️  el cambio toca cómo se eligen las suites (${itself.join(', ')}): corre todo\n`);
    else if (noNet) process.stderr.write(`ℹ️  --deps no saltea nada: el nocturno no midió todo: no hay red para lo salteado (${noNet})\n`);
    else {
      const D = require('./suite-deps.js');
      const missing = files.filter((f) => !fs.existsSync(path.join(repoRoot, f)));
      depsSel = { D, files, needles: missingNeedles(missing, repoRoot), needlesBy: new Map(), cache: new Map(), texts: new Map() };
    }
  }
  // ¿Se puede saltear `s` porque el cambio (`files`) no toca nada de lo que usa su código? `ignoreWhole`: la pesada con
  // `deps: "graph"`, cuyo ls-files o grep es sobre un repo de juguete — no depende de todo por eso.
  // la suite de los lanzamientos: una vez por lista de archivos, si el cambio carga child_process; sólo entonces se lee el
  // texto de cada suite
  const launchesMemo = new Map();
  const readTouched = (f) => fs.readFileSync(path.join(repoRoot, f), 'utf8');
  const launchesSkipNot = (s, files) => {
    const rel = codePath(s);
    if (!rel || !files) return false;
    const key = files.join('\n');
    if (!launchesMemo.has(key)) launchesMemo.set(key, {});
    const memo = launchesMemo.get(key);
    if (!coversTouchedLaunches('lane-covers-launches', files, readTouched, memo)) return false;
    let text = null;
    try { text = fs.readFileSync(path.join(repoRoot, rel), 'utf8'); } catch (_) { return false; }
    return coversTouchedLaunches(text, files, readTouched, memo);
  };
  const depsSkip = (s, files = depsSel && depsSel.files, ignoreWhole = false) => {
    if (!depsSel) return false;
    // una suite de censo (`census: true`) cuenta en el árbol real contra una línea de base: no se saltea nunca
    if (s.census === true) return false;
    // la que revisa todos los lanzamientos corre si el cambio lanza procesos (la misma regla que el camino corto)
    if (launchesSkipNot(s, files)) return false;
    if (depsSel.direct) return directSkip(s, files);
    const rel = codePath(s);
    if (!rel) return false;   // fuera del repo (skills instaladas): no hay código que leer, corre
    // no está —ella, o la parte registrada aunque su entero esté—: corre, y quien la corre dice «NO se midió»
    if (!fs.existsSync(path.join(repoRoot, rel)) || !fs.existsSync(path.join(repoRoot, ownPaths(s)[0]))) return false;
    const read = depsSel.D.suiteDeps(repoRoot, rel, depsSel.cache);
    const deps = ignoreWhole ? { ...read, wholeRepo: false } : read;
    // (c) algo de la suite que no se deja leer: no se sabe qué usa, corre (y se dice)
    for (const u of deps.unreadable) process.stderr.write(`⚠️  ${path.posix.basename(rel)}: no se deja leer ${u.rel} (${u.reason}) — corre\n`);
    if (depsSel.D.touchedBy(deps, files) || ownPaths(s).some((own) => files.includes(own))) return false;
    // lo borrado o movido de ESTA lista: una pesada que mira .md se evalúa con la lista entera, y un .md borrado que su
    // código lee también cuenta (no sólo lo de la lista de código)
    let needles = depsSel.needles;
    if (files !== depsSel.files) {
      const key = files.join('\n');
      if (!depsSel.needlesBy.has(key)) depsSel.needlesBy.set(key, missingNeedles(files.filter((f) => !fs.existsSync(path.join(repoRoot, f))), repoRoot));
      needles = depsSel.needlesBy.get(key);
    }
    if (needles.length) {
      // (b) lo borrado o movido: corre si lo que usa la suite lo nombra — por su nombre, sin extensión dentro de un
      // `require` o por una carpeta que ya no está. Un archivo que no se deja leer cuenta como que lo nombra.
      const view = (f) => {
        if (!depsSel.texts.has(f)) {
          let v = null;
          try { const t = fs.readFileSync(path.join(repoRoot, f), 'utf8'); v = { t, c: depsSel.D.candidates(t) }; } catch (_) { v = null; }
          depsSel.texts.set(f, v);
        }
        return depsSel.texts.get(f);
      };
      const names = (f) => { const v = view(f); return !v || needles.some((n) => v.t.includes(n) || v.c.has(n)); };
      if ([...deps.files].some(names)) return false;
    }
    return true;
  };
  // `--direct`: se saltea sólo si la noche la midió y su propio código no nombra nada de lo que tocó el cambio. Ante la
  // duda (no está en disco, no se deja leer, fuera del repo), corre.
  function directSkip(s, files) {
    if (!depsSel.measured.has(path.basename(s.ruta))) return false;
    const own = ownPaths(s);
    if (own.some((o) => files.includes(o))) return false;
    const rels = [...new Set([codePath(s), ...own].filter(Boolean))];
    if (!rels.length) return false;
    const textOf = (rel) => {
      if (!depsSel.texts.has(rel)) {
        let t = null;
        try { t = fs.readFileSync(path.join(repoRoot, rel), 'utf8'); } catch (_) { t = null; }
        depsSel.texts.set(rel, t);
      }
      return depsSel.texts.get(rel);
    };
    if (depsSel.structural) {
      // alcanza con el texto de la suite: armar además todo lo que usa tardaba más que correr las pruebas elegidas
      const code = codePath(s);
      const t = code ? textOf(code) : null;
      if (t === null || depsSel.D.wholeRepoLines(t) > 0) return false;
    }
    for (const rel of rels) {
      const t = textOf(rel);
      if (t === null || files.some((f) => names(t, f, { rel, ambiguous: depsSel.ambiguous }))) return false;
      // un YAML de la lista de los que siguen la regla común: corre también la suite que recorre la carpeta `pipelines`
      // sin nombrar cada archivo (la que arma los nombres por partes o lee la carpeta entera, como la que fija que
      // ningún pipeline sube a main desde otra rama)
      if (pipelineYaml && WALKS_PIPELINES.test(t)) return false;
      if (depsSel.structural && walksTouchedFolder(t, rel, files)) return false;
      // lo que usa sin nombrarlo: un comando de una parte tocada, o una copia del arnés a la que le va a faltar un archivo
      if (depsSel.reach.elects(t, rel)) return false;
    }
    if (rels.some((rel) => depsSel.reach.loose(textOf(rel)))) depsSel.loose += 1;
    return true;
  }
  // Una suite que lee una carpeta con `readdir` (la de las palabras, que barre los programas de scripts/lib y
  // otras) mira cada archivo de adentro sin nombrarlo: con algo del cambio dentro de una carpeta que lee, corre. También
  // un .md de la lista entera (la ficha de guides/pieces/ que lee pieces-cards, T-1831). La regla, en readsTouchedFolder.
  function walksTouchedFolder(t, rel, files) {
    // al disco se le pregunta sólo por las que tienen algo del cambio: son pocas, y las nombradas, miles
    const isDir = (d) => { try { return fs.statSync(path.join(repoRoot, d)).isDirectory(); } catch (_) { return false; } };
    return readsTouchedFolder({ text: t, rel, code: files, docs: depsSel.docs, isDir, cache: depsSel.folders, D: depsSel.D });
  }
  const pipelineYaml = depsSel && depsSel.direct && depsSel.files.some((f) => DIRECT_PIPELINE_OWN_SUITES.test(f));
  // Las pesadas que miran .md (`reads_md`) se eligen con la lista ENTERA (`--changed-with-docs`); las demás, y todo lo
  // que no es pesada, con `--changed`, que en la 170 es la lista de código (los .md no eligen suites).
  // Pedida y no legible: las que miran .md no saben qué .md cambiaron, y corren (sin lista, como en «no pude mirar»).
  const docsFile = arg(argv, '--changed-with-docs');
  let withDocs = readChanged(docsFile);
  if (docsFile && !withDocs.known) {
    process.stderr.write(`⚠️  --changed-with-docs ${docsFile} no se deja leer (${withDocs.reason}): las suites que miran .md corren\n`);
    withDocs = { known: false, unreadable: true };
  }
  // con --direct, los .md del cambio también eligen por la regla de las carpetas: lo de la lista entera que no está en la
  // de código. Sin la lista entera, ninguno (como antes); pedida y no legible, no se sabe cuáles (null)
  if (depsSel && depsSel.direct) {
    const code = new Set(depsSel.files);
    depsSel.docs = withDocs.known ? withDocs.files.map((f) => f.replace(/\\/g, '/')).filter((f) => !code.has(f)) : (withDocs.unreadable ? null : []);
  }
  const seen = new Set();
  const lines = [];
  const heavyWithoutDeps = [];
  // ¿El «graph» de esta pesada sigue revisado? Sólo si su código tiene hoy las mismas líneas que recorren el repo que
  // cuando alguien lo revisó (`graph_whole_lines`). Si no, depende de todo hasta que la revisen, y se dice (si no, un recorrido real del repo agregado después se
  // saltearía en silencio).
  const graphStillReviewed = (s, name) => {
    const rel = codePath(s);
    let now = null;
    let sha = null;
    try {
      const text = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      now = depsSel.D.wholeRepoLines(text);
      sha = depsSel.D.wholeRepoSha(text);
    } catch (_) { now = null; }
    const said = heavy.graphLines.get(name) || {};
    if (now === null || said.lines !== now) {
      process.stderr.write(`⚠️  ${name}: graph_whole_lines dice ${said.lines === undefined ? 'nada' : said.lines} y su código tiene ${now === null ? '¿?' : now} línea(s) que recorren el repo: depende de todo hasta que alguien la revise (${heavyFile})\n`);
      return false;
    }
    // mismo número, otras líneas: una reemplazada por otra también se vuelve a mirar
    if (said.sha !== sha) {
      process.stderr.write(`⚠️  ${name}: las líneas que recorren el repo cambiaron (graph_whole_sha): depende de todo hasta que alguien la revise (${heavyFile}, ahora ${sha})\n`);
      return false;
    }
    return true;
  };
  for (const s of all) {
    const abs = s.raiz === 'agent-skills' ? path.join(skillsRoot, s.ruta) : path.join(scriptsRoot, s.ruta);
    const name = path.basename(s.ruta);
    const heavyPatterns = s.raiz === 'agent-skills' ? null : heavy.suites.get(name);
    if (toNightly.names.has(name)) {
      if (heavyPatterns) seen.add(name);
      lines.push(overSkip(name));
      continue;
    }
    if (heavyPatterns) {
      seen.add(name);
      // Sin lista de cambios no se sabe qué tocó: corre.
      const list = heavy.readsMd.has(name) && (withDocs.known || withDocs.unreadable) ? withDocs : listed;
      const files = list.known ? list.files.map((f) => f.replace(/\\/g, '/')) : null;
      const mode = heavy.depsMode.get(name);
      // (lo propio de una parte —su archivo entero, el reparto— la corre aunque sus patrones no lo nombren)
      if (files && !files.some((f) => heavyPatterns.some((re) => re.test(f))) && !ownPaths(s).some((own) => files.includes(own))) {
        // los patrones solos no alcanzan: la red de `shared` trae sólo lo que el lector no puede calcular. Sin `--deps` utilizable corre, como
        // cualquier suite cuando --deps no saltea nada; con `deps: false`, sus patrones son todo su criterio; si no, se
        // saltea sólo si tampoco usa nada del cambio.
        if (!depsSel && !(groupsAlone && heavy.grouped.has(name))) heavyWithoutDeps.push(name);
        // con --direct la red es por suite: la que la noche no midió corre, también la que se elige sólo por sus patrones
        else if (depsSel && depsSel.direct && !depsSel.measured.has(name)) { /* sin red: corre */ }
        else if (mode === false) {
          lines.push(`SKIP\t${name}\tel cambio no toca lo que mide (${heavyFile}): ${quienDelGrupo(name)}`);
          continue;
        } else if (depsSkip(s, files.filter((f) => !heavy.ignore.some((re) => re.test(f))), !depsSel.direct && mode === 'graph' && graphStillReviewed(s, name))) {
          lines.push(depsSel.direct
            ? `SKIP\t${name}\tel cambio no toca lo que mide (${heavyFile}) y su código no nombra nada de lo que tocó: ${quienDelGrupo(name)}`
            : `SKIP\t${name}\tel cambio no toca lo que mide (${heavyFile}) ni nada de lo que usa su código (scripts/ci/suite-deps.js): ${quienDelGrupo(name)}`);
          continue;
        }
      }
      lines.push(`RUN\t${abs}`);
      continue;
    }
    const gate = s.gate_only_when_touching;
    if (gate !== undefined && changed.known) {
      if (!Array.isArray(gate) || !gate.length || !gate.every(isValidPattern)) {
        process.stderr.write(`⚠️  ${s.ruta}: «gate_only_when_touching» no es una lista de «<carpeta>/**» (${JSON.stringify(gate)}) — corre\n`);
      } else {
        if (!touches(changed.files, gate) && !ownPaths(s).some((own) => changed.files.includes(own))) {
          lines.push(`SKIP\t${path.basename(s.ruta)}\tel cambio no toca ${gate.join(', ')}: ${quienCorre}`);
          continue;
        }
      }
    }
    if (gate === undefined && depsSkip(s)) {
      lines.push(depsSel.direct
        ? `SKIP\t${name}\tsu código no nombra nada de lo que tocó el cambio: ${quienCorre}`
        : `SKIP\t${name}\tel cambio no toca nada de lo que usa su código (scripts/ci/suite-deps.js): ${quienCorre}`);
      continue;
    }
    lines.push(`RUN\t${abs}`);
  }
  if (heavyWithoutDeps.length) {
    process.stderr.write(`ℹ️  sin --deps utilizable, ${heavyWithoutDeps.length} pesada(s) que no tocan lo que miden corren igual: sus patrones ya no alcanzan solos (${heavyWithoutDeps.join(', ')})\n`);
  }
  for (const name of heavy.suites.keys()) {
    if (!seen.has(name)) process.stderr.write(`⚠️  ${heavyFile} nombra ${name}, que no está en suites.json: si se renombró, renombrala también ahí\n`);
  }
  if (depsSel && depsSel.direct && depsSel.reach.unread.size) {
    process.stderr.write(`ℹ️  ${UNREAD_NOTE} ${[...depsSel.reach.unread].join(', ')}: ante la duda, las suites que lo usan corren o se cuentan entre las que pueden usarlo\n`);
  }
  // (f) si con --deps no queda ninguna suite que correr, corre todo: un cambio de código que nadie usa no es un «nada
  // que medir», y un plan vacío la 170 lo cuenta como «no se midió» (rojo)
  if (depsSel && !lines.some((l) => l.startsWith('RUN\t'))) {
    process.stderr.write(`ℹ️  con ${depsSel.direct ? '--direct' : '--deps'} no quedaba ninguna suite: corre todo\n`);
    lines.length = 0;
    for (const s of all) {
      const name = path.basename(s.ruta);
      lines.push(toNightly.names.has(name) ? overSkip(name) : `RUN\t${s.raiz === 'agent-skills' ? path.join(skillsRoot, s.ruta) : path.join(scriptsRoot, s.ruta)}`);
    }
  } else if (depsSel && depsSel.loose) {
    // lo que no se puede saber leyendo textos: un comando carga lo tocado, y no se ve si esa suite llega a usarlo
    process.stderr.write(`ℹ️  ${depsSel.loose} ${LOOSE_NOTE}: ${argv.includes('--net-queue') ? 'las corre la cola de merge antes de main' : 'las corre el banco nocturno'}\n`);
  }
  out.push(...lines);
  process.stdout.write(out.join('\n') + (out.length ? '\n' : ''));
  return 0;
}

// 🔴 `process.exitCode`, no `process.exit()`: escrita a una tubería, la salida es asincrónica y `process.exit()` la corta
// a los 8 KB (con la lista real quedan 140 de 219 líneas, sin la copia pública ni la máquina limpia). En
// el pipeline va a un archivo y no muerde; a quien la lea por una tubería, sí.
if (require.main === module) process.exitCode = main(process.argv.slice(2));
// `names`, `repeatedNames`, `readsTouchedFolder` y `reach` también los usa `test-changed.js --lane` (las suites que
// nombran lo tocado, leen su carpeta o lo usan por un comando o una copia): la misma regla
module.exports = { main, nightlyNet, readOverLimit, overLimitProblems, groupCriterion, floorCriterion, sharedCriterion, names, repeatedNames, readsTouchedFolder, coversTouchedLaunches, reach: (repoRoot, files) => require('./suite-deps.js').reach(repoRoot, files), LANE_NOTES: [UNREAD_NOTE, LOOSE_NOTE] };
