#!/usr/bin/env node
'use strict';
/**
 * suite-deps.js — de qué archivos y carpetas del repo depende cada suite, leído de su código (sin correrla).
 *
 * POR QUÉ: la validación de cada cambio tiene que durar 15 min o menos, los agentes de Azure tienen 2 núcleos y no se
 * compran más. Correr las ~240 suites con cualquier cambio son ~40 min de trabajo. Con esto,
 * scripts/ci/suites-for-change.js corre en la validación sólo las suites que dependen de algo que el cambio toca; las
 * demás las corre el banco nocturno. Lo que no se deja leer queda en `unreadable` y la suite corre siempre (leerlo
 * como texto vacío la haría saltearse).
 *
 * CÓMO: desde el archivo de la suite, un recorrido por lo que nombra su código —las cadenas que son rutas del repo
 * (también las armadas con `path.join(…)` de pedazos literales) y los `require` relativos—. Un archivo de código
 * nombrado se recorre igual; uno de datos (`.json`, `.md`, `.yml`…) cuenta como dependencia sin recorrerse; una carpeta
 * nombrada hace depender de todo lo que tenga adentro. Si algo del recorrido lista los archivos del repo entero
 * (`git ls-files`, `git grep`) la suite depende de TODO.
 *
 * ANTE LA DUDA, CORRE. El recorrido puede ver de más (una ruta en un comentario) y eso sólo hace correr una suite de más.
 * Lo que no puede es ver de menos sin decirlo: lo que no sabe leer —una ruta armada con variables— lo cubre la carpeta
 * de la suite y lo que sí nombra, y el banco nocturno corre todas cada noche. Las carpetas de primer nivel nombradas
 * solas (`scripts`, `skills`) no cuentan como carpeta: son el comienzo de un `path.join` que sigue con variables, y
 * contarlas haría depender a casi todas de todo; la suite que de verdad recorre una de ellas entera la lista con
 * `ls-files`, y eso sí cuenta.
 *
 * Uso (para mirar a mano):  node scripts/ci/suite-deps.js <repo> <ruta de la suite relativa al repo> [--changed <archivo>]
 *   imprime sus dependencias y, con --changed, si el cambio la toca. La función la usa suites-for-change.js.
 */
const fs = require('fs');
const path = require('path');

const CODE = /\.(c?js|mjs|sh|bash|ps1|py)$/;
// Carpetas que nombradas enteras no dicen nada: el comienzo de un `path.join` que sigue con variables (`scripts`,
// `skills`), la carpeta de TODAS las suites (cambiar una suite haría correr otras 82) y la memoria del equipo, que cambia
// en cada commit (126). Un archivo puntual de adentro sigue contando.
const TOO_BROAD = /^(scripts|skills|\.engram|scripts\/tests|skills\/[^/]+\/scripts\/tests)$/;
const WHOLE_REPO = /\bls-files\b|\bgit\b[^\n]{0,40}\bgrep\b|['"]grep['"]/;
const MAX_FILE = 2 * 1024 * 1024;

const slash = (p) => p.split(path.sep).join('/');

/** Las cadenas candidatas a ruta de un texto de código: literales, `path.join` de literales y palabras con barra. */
function candidates(text) {
  const out = new Set();
  for (const m of text.matchAll(/path\.(?:join|resolve)\(([^()]*)\)/g)) {
    const lits = [...m[1].matchAll(/(['"`])([^'"`\n$]*)\1/g)].map((x) => x[2]).filter(Boolean);
    if (lits.length) out.add(lits.join('/'));
  }
  // lo que sigue a una variable (`$RAIZ/guides/x`, `${TCG}/scripts/y`) es relativo a lo que la variable nombra: sin la
  // barra de adelante
  const pieces = (s) => s.split(/\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*/).map((p, i) => (i ? p.replace(/^\/+/, '') : p));
  for (const m of text.matchAll(/(['"`])((?:\\.|(?!\1)[^\n\\])*)\1/g)) for (const piece of pieces(m[2])) if (piece.length > 1) out.add(piece);
  for (const m of text.matchAll(/[\w.@~${}-]*\/[\w.@/${}-]+/g)) for (const piece of pieces(m[0])) if (piece.length > 1) out.add(piece);
  return out;
}

function makeResolver(repoRoot) {
  const kind = new Map();
  const statOf = (rel) => {
    if (kind.has(rel)) return kind.get(rel);
    let k = null;
    try { const s = fs.statSync(path.join(repoRoot, rel)); k = s.isDirectory() ? 'dir' : s.isFile() ? 'file' : null; } catch (_) { k = null; }
    kind.set(rel, k);
    return k;
  };
  /** Una cadena → la ruta del repo que nombra (o null), probando desde la carpeta del archivo, la raíz, scripts/ y skills/. */
  return (raw, fromDir) => {
    const c = raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
    if (!c || c.length > 300 || /^[a-z]+:\/\//i.test(c) || c.startsWith('/')) return null;
    const tries = [path.posix.join(fromDir, c), c, `scripts/${c}`, `skills/${c}`];
    for (const [i, t] of tries.entries()) {
      const rel = path.posix.normalize(t);
      if (rel.startsWith('..') || rel === '.' || rel === '') continue;
      const k = statOf(rel);
      // una palabra suelta (`'ci'`, el pedazo de un path.join o un valor cualquiera) que sólo es carpeta con `scripts/`
      // o `skills/` delante no la nombra: la ruta armada entera ya cuenta por su lado
      if (k === 'dir' && i >= 2 && !c.includes('/')) continue;
      if (k) return { rel, kind: k };
    }
    return null;
  };
}

/**
 * Lo que carga un módulo, como rutas del repo: `require('./x')` y `require(path.join(__dirname, …))`.
 */
function loadsOf(text, fromDir, resolve) {
  const out = [];
  for (const m of text.matchAll(/require\(\s*(?:(['"`])(\.{1,2}\/[^'"`]+)\1|path\.join\(\s*__dirname\s*,([^()]*)\))\s*\)/g)) {
    const raw = m[2] || [...m[3].matchAll(/(['"`])([^'"`$]+)\1/g)].map((x) => x[2]).join('/');
    for (const cand of [raw, `${raw}.js`, `${raw}/index.js`]) { const r = resolve(cand, fromDir); if (r && r.kind === 'file') { out.push(r.rel); break; } }
  }
  return out;
}

/**
 * Las dependencias de una suite. `cache` (opcional, compartido entre suites) guarda lo leído de cada archivo.
 * Devuelve { files: Set<rel>, dirs: Set<rel>, wholeRepo: bool }.
 */
function suiteDeps(repoRoot, suiteRel, cache = new Map()) {
  const resolve = cache.resolve || (cache.resolve = makeResolver(repoRoot));
  const read = (rel) => {
    if (cache.has(rel)) return cache.get(rel);
    // Lo que no se deja leer (sin permiso, o más grande que MAX_FILE) no es «no nombra nada»: queda anotado y la suite
    // corre. Leerlo como texto vacío haría que la suite se saltee.
    let text = '';
    let unreadable = null;
    try {
      const abs = path.join(repoRoot, rel);
      const size = fs.statSync(abs).size;
      if (size <= MAX_FILE) text = fs.readFileSync(abs, 'utf8');
      else unreadable = `pesa ${size} bytes, más que los ${MAX_FILE} que se leen`;
    } catch (e) { unreadable = e.code || e.message; }
    const fromDir = path.posix.dirname(rel);
    const mentions = [];
    for (const c of candidates(text)) { const r = resolve(c, fromDir); if (r) mentions.push(r); }
    // su grafo de módulos se sigue entero
    const out = { mentions, requires: loadsOf(text, fromDir, resolve), whole: WHOLE_REPO.test(text), unreadable };
    cache.set(rel, out);
    return out;
  };
  const files = new Set();
  const dirs = new Set();
  const add = (r) => { if (r.kind === 'dir') { if (!TOO_BROAD.test(r.rel)) dirs.add(r.rel); } else files.add(r.rel); };
  // Nivel 0, la suite: lo que nombra cuenta, y cada archivo de código que nombra se mira un nivel (es lo que la suite
  // ejecuta). Desde ahí sólo se sigue el grafo de módulos: seguir cada ruta nombrada por cualquier guion terminaría en
  // el repo entero (el instalador nombra cien guiones) y no dejaría saltear nada.
  const suite = read(suiteRel);
  const wholeRepo = suite.whole;
  const unreadable = [];
  if (suite.unreadable) unreadable.push({ rel: suiteRel, reason: suite.unreadable });
  files.add(suiteRel);
  const queue = [];
  for (const r of suite.mentions) { add(r); if (r.kind === 'file' && CODE.test(r.rel)) queue.push(r.rel); }
  queue.push(...suite.requires);
  const seen = new Set([suiteRel]);
  while (queue.length) {
    const rel = queue.shift();
    if (seen.has(rel)) continue;
    seen.add(rel);
    files.add(rel);
    if (!CODE.test(rel)) continue;
    const r = read(rel);
    if (r.unreadable) unreadable.push({ rel, reason: r.unreadable });
    for (const m of r.mentions) add(m);
    queue.push(...r.requires);
  }
  // la carpeta de la suite (sus fixtures y vecinos que arma con variables), salvo que sea la de todas las suites
  const own = path.posix.dirname(suiteRel);
  if (own !== '.' && !TOO_BROAD.test(own)) dirs.add(own);
  return { files, dirs, wholeRepo, unreadable };
}

/**
 * ¿Algún archivo del cambio es una dependencia (o está dentro de una carpeta dependencia)? Una suite con algo que no
 * se pudo leer corre siempre: no se sabe qué usa.
 */
function touchedBy(deps, changed) {
  if (deps.wholeRepo || (deps.unreadable && deps.unreadable.length)) return true;
  return changed.some((f) => deps.files.has(f) || [...deps.dirs].some((d) => f === d || f.startsWith(`${d}/`)));
}

// ── Lo que una suite usa sin nombrarlo ───────────────────────────────────────────────────────────────────────────
// La CI de un pedido elige las suites por su texto: las que nombran el archivo tocado. Una suite que corre
// `pipeline.js write-findings` usa lib/pipeline-findings.js sin nombrarlo, y una que copia scripts/lib a un arnés de
// juguete usa todo lo de esa carpeta: con lo tocado ahí, su rojo salía recién en la cola de merge (T-2661).

// Los programas que reparten sus comandos en partes de su carpeta lib/ (`pipeline-*.js`, `marker-*.js`). Las partes de
// otro programa se eligen sólo por su nombre: para sumarlo acá, `commandTable` tiene que saber leer su reparto.
const DISPATCHERS = ['skills/tycon-pipeline/scripts/pipeline.js', 'skills/tycon-pipeline/scripts/marker.js'];
const DISPATCHER_PART = /^skills\/tycon-pipeline\/scripts\/lib\/(pipeline|marker)-[\w-]+\.js$/;
// donde viven los ayudantes de las pruebas: una suite usa también los comandos que corre su ayudante
const HELPER_DIRS = ['scripts/tests/lib', 'skills/tycon-pipeline/scripts/tests/lib'];
// una copia de carpeta entera: `cpSync(` en Node, `cp -R`, `cp -r` o `cp -a` en consola
const COPIES_FOLDER = /\bcpSync\s*\(|\bcp\s+-[A-Za-z]*[Rra]/;
// lo que copia: el `path.join(…)` de Node, o lo escrito en consola hasta el fin de la orden
const COPY_CALL = /\bcpSync\s*\(\s*(?:path\.(?:join|resolve)\(([^()]*)\))?|\bcp\s+-[A-Za-z]*[Rra][A-Za-z]*\s+([^\n;&|]*)/g;
// cuántos renglones antes de la copia se miran cuando la carpeta viene en una variable (la lista de un `for`)
const COPY_LINES_BEFORE = 3;

/**
 * Qué parte atiende cada comando de un despachador, leído de su texto: `[{ command, part }]`. Las tres formas que usan:
 * `cmd === 'x') … cargar('parte.js')` y `['x', 'y'].includes(cmd)) { cargar('parte.js')` (pipeline.js), y
 * `case 'x':` con un `cmdX(` definido arriba como `const cmdX = … require('./lib/parte.js')` (marker.js). La prueba
 * compara la tabla con los comandos de los programas: uno escrito de otra forma la pone en rojo.
 */
function commandTable(program, text) {
  const lib = `${path.posix.dirname(program)}/lib`;
  const out = [];
  for (const m of text.matchAll(/cmd === '([\w-]+)'\)[^\n]*?cargar\('([\w.-]+)'\)/g)) out.push({ command: m[1], part: `${lib}/${m[2]}` });
  for (const m of text.matchAll(/\[([^\]\n]*)\]\.includes\(cmd\)\)\s*\{\s*cargar\('([\w.-]+)'\)/g)) {
    for (const c of m[1].matchAll(/'([\w-]+)'/g)) out.push({ command: c[1], part: `${lib}/${m[2]}` });
  }
  const handlers = new Map([...text.matchAll(/const (cmd\w+) = [^\n]*?\('\.\/lib\/([\w.-]+)'\)/g)].map((m) => [m[1], m[2]]));
  for (const m of text.matchAll(/\n {2}case '([\w-]+)':([\s\S]*?)(?=\n {2}(?:case |default))/g)) {
    for (const h of m[2].matchAll(/\b(cmd\w+)\(/g)) if (handlers.has(h[1])) out.push({ command: m[1], part: `${lib}/${handlers.get(h[1])}` });
  }
  return out;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Los comandos escritos en un texto: entre comillas (`'set'`, `'set 1.2'`) o después del programa o de una variable. */
function commandsPattern(program, commands) {
  if (!commands.size) return null;
  const any = [...commands].map(escapeRe).join('|');
  return new RegExp(`['"\`](?:${any})(?=['"\`\\s])|(?:${escapeRe(path.posix.basename(program))}|\\$\\w+|\\})["'\`]?[ \\t]+(?:${any})(?![\\w-])`);
}

/**
 * Las carpetas que copia un texto (`rel` es su archivo): las escritas en cada llamada que copia y, de dos tramos o más,
 * las de su renglón y los de antes: `for (const d of ['scripts/lib', 'scripts/setup']) fs.cpSync(path.join(ROOT, d), …)`.
 * Una carpeta nombrada en otra parte del texto no cuenta: la suite que arma una ruta con ella no la copia.
 */
function copiedFolders(text, rel) {
  // `scripts/lib/.` (el contenido de la carpeta, en `cp`) es la misma carpeta
  const clean = (n) => n.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/\.$/, '').replace(/^\/+|\/+$/g, '');
  const names = [];
  for (const m of text.matchAll(COPY_CALL)) {
    if (m[1] !== undefined) names.push(clean([...m[1].matchAll(/(['"`])([^'"`$]+)\1/g)].map((x) => x[2]).join('/')));
    // en consola, lo último que se escribe es adónde va la copia, no lo que se copia
    else if (m[2] !== undefined) names.push(...[...candidates(m[2].replace(/\s*\d?>\S*/g, '').trim().split(/\s+/).slice(0, -1).join(' '))].map(clean));
    let from = m.index;
    for (let i = 0; i <= COPY_LINES_BEFORE && from > 0; i++) from = text.lastIndexOf('\n', from - 1);
    const end = text.indexOf('\n', m.index);
    names.push(...[...candidates(text.slice(Math.max(0, from), end < 0 ? text.length : end))].map(clean).filter((c) => c.includes('/')));
  }
  const skill = /^skills\/[^/]+\//.exec(rel);
  const out = new Set(names.filter(Boolean));
  // `scripts/lib` en una suite de una skill es también la de la skill
  if (skill) for (const c of [...out]) out.add(skill[0] + c);
  return [...out];
}

/**
 * Lo que alcanza un cambio (`files`, rutas del repo) por un comando o por una copia. Devuelve:
 *   elects(text, rel)  ¿la suite de texto `text` corre? Sí si usa, ella o un ayudante suyo, un comando de una parte
 *                      tocada (o de una que carga directo la parte tocada); o si copia, ella o un ayudante, la carpeta de
 *                      un programa tocado sin copiar ni nombrar un archivo de otra carpeta que ese programa carga: en la
 *                      copia va a faltar. Ante la duda corre: si a un despachador no se le lee ningún comando, todas las
 *                      que lo nombran; si no se lee un ayudante, las que lo usan.
 *   loose(text)        ¿usa un comando de una parte que llega a lo tocado por otro lado (una biblioteca que carga, o que
 *                      carga lo que ella carga)? No la elige: serían casi todas las que usan el programa. Quien elige dice
 *                      cuántas quedan sin correr.
 *   unread             lo que está y no se pudo leer (un Set que se llena al elegir): quien elige lo dice.
 */
function reach(repoRoot, files) {
  const resolve = makeResolver(repoRoot);
  // lo que está y no se deja leer (sin permiso, o más grande que MAX_FILE) no es «no usa nada»: hace correr de más
  const unread = new Set();
  const read = (rel) => {
    const abs = path.join(repoRoot, rel);
    try {
      if (fs.statSync(abs).size <= MAX_FILE) return fs.readFileSync(abs, 'utf8');
      unread.add(rel);
    } catch (e) { if (e.code !== 'ENOENT') unread.add(rel); }
    return '';
  };
  const programs = files.filter((f) => /\.c?js$/.test(f) && !/(^|\/)tests\//.test(f));
  const known = new Map();   // archivo → { loads, touched: si nombra algo tocado }: lo que comparten las partes se lee una vez
  // cómo termina el nombre de algo tocado dentro de comillas: con extensión, o sin ella después de una barra (`'./kit'`)
  const ends = programs.flatMap((f) => ["'", '"', '`'].flatMap((q) => [path.posix.basename(f) + q, `/${path.posix.basename(f).replace(/\.c?js$/, '')}${q}`]));
  const about = (rel) => {
    if (!known.has(rel)) {
      const text = read(rel);
      // una biblioteca se carga también con la ruta armada (`path.join(RAIZ, 'scripts', 'lib', 'x.js')`): alcanza el nombre
      known.set(rel, { loads: loadsOf(text, path.posix.dirname(rel), resolve), touched: unread.has(rel) || ends.some((e) => text.includes(e)) });
    }
    return known.get(rel);
  };
  const loads = (rel) => about(rel).loads;
  // ¿una parte llega a algo tocado por lo que carga, a cualquier distancia?
  const mayUse = (part) => {
    const seen = new Set([part]);
    for (const f of seen) {
      if (about(f).touched) return true;
      for (const next of loads(f)) seen.add(next);
    }
    return false;
  };
  const byCommand = [];
  for (const program of programs.length ? DISPATCHERS : []) {
    const text = read(program);
    const table = commandTable(program, text);
    // está y no se le leyó ningún comando: no se sabe qué parte atiende a quién. Con una parte tocada corren todas las que
    // lo nombran; con otra cosa tocada, se cuentan
    if (!table.length && (text || unread.has(program))) {
      const part = programs.some((f) => DISPATCHER_PART.test(f));
      byCommand.push({ name: path.posix.basename(program), own: part ? /(?:)/ : null, loose: part ? null : /(?:)/ });
      unread.add(program);
      continue;
    }
    const touched = new Map();   // parte → 'own' (es ella o carga una parte tocada) | 'loose' (llega a otra cosa tocada)
    for (const part of new Set(table.map((t) => t.part))) {
      if (programs.includes(part) || loads(part).some((f) => programs.includes(f) && DISPATCHER_PART.test(f)) || unread.has(part)) touched.set(part, 'own');
      else if (mayUse(part)) touched.set(part, 'loose');
    }
    const of = (kind) => new Set(table.filter((t) => touched.get(t.part) === kind).map((t) => t.command));
    if (touched.size) byCommand.push({ name: path.posix.basename(program), own: commandsPattern(program, of('own')), loose: commandsPattern(program, of('loose')) });
  }
  // lo que cada programa tocado carga de otra carpeta; null, si no se lee y no se sabe qué carga
  const outside = programs.flatMap((f) => {
    const far = loads(f).filter((t) => !t.startsWith(`${path.posix.dirname(f)}/`)).map((t) => [f, t]);
    return unread.has(f) ? [[f, null]] : far;
  });
  // qué despachadores nombra un texto y qué comandos tocados usa; con los ayudantes que nombra, y los que nombran ellos
  const factsOf = (text) => byCommand.map((b) => ({ named: text.includes(b.name), own: Boolean(b.own && b.own.test(text)), loose: Boolean(b.loose && b.loose.test(text)) }));
  let helpers = null;   // nombre del ayudante → { rel, text, facts, dirs }; lo suyo se calcula una vez
  let anyHelper = null;
  const helpersIn = (text) => {
    if (!helpers) {
      helpers = new Map();
      for (const dir of HELPER_DIRS) {
        let names = [];
        // una carpeta que está y no se deja leer sube el error: el selector falla y corren todas
        try { names = fs.readdirSync(path.join(repoRoot, dir)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
        for (const n of names) {
          if (!CODE.test(n)) continue;
          const rel = `${dir}/${n}`;
          const same = helpers.get(n) || { text: '', lost: false };   // dos carpetas con un ayudante del mismo nombre: valen los dos
          helpers.set(n, { rel, text: `${same.text}\n${read(rel)}`, lost: same.lost || unread.has(rel), facts: null, dirs: null });
        }
      }
      // una sola expresión con todos los nombres: de a uno, sobre el texto de todas las suites, son varios segundos
      if (helpers.size) anyHelper = new RegExp(`[/'"\`](${[...helpers.keys()].map(escapeRe).join('|')})`, 'g');
    }
    return new Set(anyHelper ? [...text.matchAll(anyHelper)].map((m) => m[1]) : []);
  };
  const helpersOf = (text) => {
    const seen = helpersIn(text);
    for (const n of seen) for (const other of helpersIn(helpers.get(n).text)) seen.add(other);
    return [...seen].map((n) => helpers.get(n));
  };
  const uses = (kind, text) => {
    if (!byCommand.some((b) => b[kind])) return false;
    const used = helpersOf(text);
    if (used.some((h) => h.lost)) return true;   // un ayudante que no se lee: no se sabe qué corre
    const facts = [factsOf(text), ...used.map((h) => (h.facts = h.facts || factsOf(h.text)))];
    return byCommand.some((_, i) => facts.some((f) => f[i].named) && facts.some((f) => f[i][kind]));
  };
  const copyLacks = (text, rel) => {
    if (!outside.length) return false;
    const foldersOf = (t, at) => (COPIES_FOLDER.test(t) ? copiedFolders(t, at) : []);
    const copies = [{ text, dirs: foldersOf(text, rel) }, ...helpersOf(text)];
    if (copies.some((c) => c.lost)) return true;   // ni qué copia
    for (const c of copies) c.dirs = c.dirs || foldersOf(c.text, c.rel);
    const inside = (f, dirs) => dirs.some((d) => f.startsWith(`${d}/`));
    // lo que falta lo trae otra copia de la suite, o lo nombra ella o el que copia
    const brought = (t, c) => t !== null && (copies.some((x) => inside(t, x.dirs)) || [text, c.text].some((x) => x.includes(path.posix.basename(t))));
    return outside.some(([f, t]) => copies.some((c) => inside(f, c.dirs) && !brought(t, c)));
  };
  // una suite más grande que lo que se lee corre: recorrerla con estas expresiones puede no terminar
  const huge = (text) => (byCommand.length > 0 || outside.length > 0) && text.length > MAX_FILE;
  return { elects: (text, rel) => huge(text) || uses('own', text) || copyLacks(text, rel), loose: (text) => uses('loose', text), unread };
}

function main(argv) {
  const [repo, suite] = argv;
  if (!repo || !suite) { process.stderr.write('uso: suite-deps.js <repo> <suite relativa al repo> [--changed <archivo>]\n'); return 2; }
  const d = suiteDeps(path.resolve(repo), slash(suite));
  process.stdout.write(`${suite}: ${d.files.size} archivo(s), ${d.dirs.size} carpeta(s)${d.wholeRepo ? ', TODO el repo (lista los archivos)' : ''}\n`);
  for (const u of d.unreadable) process.stdout.write(`  no se deja leer  ${u.rel} (${u.reason}): corre siempre\n`);
  for (const x of [...d.dirs].sort()) process.stdout.write(`  carpeta  ${x}/\n`);
  for (const x of [...d.files].sort()) process.stdout.write(`  archivo  ${x}\n`);
  const i = argv.indexOf('--changed');
  if (i > 0) {
    const changed = fs.readFileSync(argv[i + 1], 'utf8').split('\n').map((l) => l.trim().replace(/\\/g, '/')).filter(Boolean);
    process.stdout.write(`el cambio ${touchedBy(d, changed) ? 'la toca: corre' : 'no la toca'}\n`);
  }
  return 0;
}

/**
 * Cuántas líneas de un texto disparan el «depende de todo». Una pesada con `deps: "graph"` anota
 * este número en heavy-suites.json cuando alguien revisó que esas líneas recorren un repo de juguete; si cambia, vuelve
 * a depender de todo hasta que la revisen de nuevo.
 */
function wholeRepoLines(text) {
  return String(text).split('\n').filter((l) => WHOLE_REPO.test(l)).length;
}

/** La huella de esas líneas: los 12 primeros caracteres del sha1 de su texto, en orden. Ve una línea reemplazada por otra. */
function wholeRepoSha(text) {
  const lines = String(text).split('\n').filter((l) => WHOLE_REPO.test(l));
  return require('crypto').createHash('sha1').update(lines.join('\n')).digest('hex').slice(0, 12);
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { suiteDeps, touchedBy, candidates, wholeRepoLines, wholeRepoSha, reach, commandTable, DISPATCHERS, TOO_BROAD };
