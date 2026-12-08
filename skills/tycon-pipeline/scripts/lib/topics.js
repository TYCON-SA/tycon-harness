#!/usr/bin/env node
'use strict';
/**
 * topics.js — los temas que el arnés reconoce en un cambio, por tecnología (@story-9.4).
 *
 * Una regla que suma controles se arma eligiendo temas de una lista cerrada, nunca con texto libre que interpreta un
 * modelo. Un tema sólo se puede elegir donde un detector de verdad lo mira: la lista de un repo dice, tema por tema, qué
 * terminaciones mira y cuáles no. Hoy nadie la usa en la corrida (lo nuevo entra apagado): la leen sus pruebas y su línea
 * de comandos, y la van a leer las reglas.
 *
 *   TOPICS             los siete temas del núcleo, congelados: `content` (se detectan en lo que el cambio toca) o
 *                      `structural` (`size` y `folder`: no dependen de la tecnología).
 *   CORE_DETECTORS     los detectores del núcleo, cada uno con las terminaciones que cubre (`covers`). La débil de
 *                      permisos (el nombre del archivo) marca pero no cubre; pagos no tiene detector en el núcleo.
 *   packDetectors(p)   `{ temas, detectores, avisos }` de un paquete con la forma de `cargarPaquetes`: sus temas
 *                      (`topics`), sus detectores (`topicSignals`) y las señales del camino corto con `topic`. Una entrada
 *                      rota es un aviso con el paquete y la entrada, y no cuenta: el paquete sigue.
 *   catalog(o)         `{ topics, avisos, detectors }`: un renglón por tema con su estado para un repo (`repo`, por
 *                      `git ls-files`) o para una lista de terminaciones (`extensions`, sin clon). Los paquetes son los
 *                      que activa la organización, sin el recorte de `packs:` del repo. Tira si git o un paquete fallan.
 *   detect(o)          `{ hits, avisos }`: los hallazgos de un cambio, un por tema, archivo y renglón. Los archivos de
 *                      prueba no disparan temas de contenido; `size` los cuenta.
 *   changeFromGit(o)   `{ files, lines, avisos }` de un repo contra una base, listo para `detect`.
 *
 * Línea de comandos: `node topics.js list --repo <ruta> [--json]` · `node topics.js detect --repo <ruta> --base <ref>
 * [--json]`. Sale 2 con «no medido» si git no contesta, un paquete está roto o un archivo no se pudo leer.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const SS = require('./source-signals.js');
const { matchGlob } = require('./match-glob.js');

const NUCLEO = 'núcleo';
const TEXTO_MAX = 200;
const SALIDA_MAX = 64 * 1024 * 1024;
const ID_TEMA = /^[a-z][a-z0-9-]*$/;
const ID_DETECTOR = /^[\w-]+$/;

const TOPICS = Object.freeze([
  { id: 'database', name: 'Base de datos', kind: 'content', says: 'lo que toca la base de datos: archivos .sql, migraciones y consultas' },
  { id: 'permissions', name: 'Permisos', kind: 'content', says: 'quién puede ver o hacer qué' },
  { id: 'dependencies', name: 'Dependencias', kind: 'content', says: 'las dependencias del proyecto: manifiestos y archivos de bloqueo' },
  { id: 'payments', name: 'Pagos', kind: 'content', says: 'pagos, cobros y facturación' },
  { id: 'screen', name: 'Pantalla', kind: 'content', says: 'lo que la persona ve en pantalla' },
  { id: 'size', name: 'Tamaño', kind: 'structural', says: 'cuántos archivos toca el cambio' },
  { id: 'folder', name: 'Carpeta', kind: 'structural', says: 'una carpeta del repo' },
].map(Object.freeze));
const DEL_NUCLEO = new Set(TOPICS.map((x) => x.id));
const ESTRUCTURALES = new Set(TOPICS.filter((x) => x.kind === 'structural').map((x) => x.id));

// los manifiestos y archivos de bloqueo de cada ecosistema, con las terminaciones de su código
const ECOSISTEMAS = Object.freeze([
  { re: /^(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/i, covers: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.svelte', '.vue'] },
  { re: /^(?:.+\.csproj|Directory\.Packages\.props|packages\.lock\.json)$/i, covers: ['.cs', '.razor', '.cshtml'] },
  { re: /^(?:go\.mod|go\.sum)$/i, covers: ['.go'] },
  { re: /^(?:requirements[^/]*\.txt|pyproject\.toml|poetry\.lock|Pipfile|Pipfile\.lock)$/i, covers: ['.py'] },
  { re: /^(?:Gemfile|Gemfile\.lock)$/i, covers: ['.rb'] },
  { re: /^(?:pom\.xml|build\.gradle[^/]*)$/i, covers: ['.java', '.kt'] },
]);
const PANTALLA_CUBRE = Object.freeze(['.tsx', '.jsx', '.vue', '.svelte']);
// las que mira pantalla en un repo: las cuatro que cubre y las vistas de .NET, que no tienen detector
const PANTALLA_MIRA = Object.freeze([...PANTALLA_CUBRE, '.razor', '.cshtml']);
const RE_MIGRACION = /(?:^|\/)(?:migrations|drizzle)\//i;
const AVISO_PANTALLA = 'sin el repo, pantalla no lee las carpetas de pantalla que declara: mira .tsx .jsx .vue .svelte y las rutas front-end, src/app/ y src/components/';

/** La terminación de un archivo, en minúsculas y con el punto; '' si no tiene. */
function terminacion(rel) {
  const base = String(rel).replace(/\\/g, '/').split('/').pop();
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i).toLowerCase() : '';
}
/** ¿Un archivo de prueba? La misma regla que las señales del camino corto, más el `exclude` del detector. */
function esDePrueba(rel, exclude = []) {
  return SS.esDePrueba(rel) || (exclude || []).some((g) => matchGlob(rel, g));
}
const corto = (t) => { const x = String(t).trim(); return x.length > TEXTO_MAX ? `${x.slice(0, TEXTO_MAX)}…` : x; };

const congelar = (d) => Object.freeze({ ...d, covers: Object.freeze([...d.covers]), exclude: Object.freeze([...(d.exclude || [])]) });
const CORE_DETECTORS = Object.freeze([
  congelar({ topic: 'database', id: 'archivo-de-base', source: NUCLEO, kind: 'file', covers: ['.sql'], files: null,
    says: 'un archivo de la base de datos (.sql o una migración)',
    match: (rel) => terminacion(rel) === '.sql' || RE_MIGRACION.test(String(rel).replace(/\\/g, '/')) }),
  congelar({ topic: 'dependencies', id: 'manifiesto-de-dependencias', source: NUCLEO, kind: 'file', files: null,
    covers: [...new Set(ECOSISTEMAS.flatMap((e) => e.covers))], says: 'un manifiesto o un archivo de bloqueo de dependencias',
    match: (rel) => { const base = String(rel).replace(/\\/g, '/').split('/').pop(); return ECOSISTEMAS.some((e) => e.re.test(base)); } }),
  congelar({ topic: 'screen', id: 'pantalla', source: NUCLEO, kind: 'screen', covers: PANTALLA_CUBRE, files: null,
    says: 'un archivo de pantalla',
    // la misma regla que los controles del cierre; sin la carpeta del repo no lee sus carpetas de pantalla
    match: (rel, { repo, root }) => require('./ui-signal.js').fileTouchesUi(rel, root || null, 'ui', repo || null) }),
  // la débil del núcleo: marca por el nombre del archivo, pero no cubre (una regla vale sólo donde un detector de verdad mira)
  congelar({ topic: 'permissions', id: SS.DEBILES[0].id, source: NUCLEO, kind: 'file', covers: [], files: null,
    says: SS.DEBILES[0].says,
    match: (rel) => SS.LENGUAJES_CON_DATOS.includes(terminacion(rel)) && new RegExp(SS.DEBILES[0].path, 'i').test(String(rel).replace(/\\/g, '/')) }),
]);

/** Las terminaciones que cubre una lista de globs (`**\/*.cs` → `.cs`, `*.{ts,tsx}` → las dos); sin globs, todas las con datos. */
function coberturaDe(files) {
  if (!files) return [...SS.LENGUAJES_CON_DATOS];
  const out = new Set();
  for (const g of files) {
    const ultimo = String(g).split('/').pop();
    const llaves = /\.\{([^{}]+)\}$/.exec(ultimo);
    if (llaves) { llaves[1].split(',').forEach((e) => { if (/^[A-Za-z0-9]+$/.test(e)) out.add(`.${e.toLowerCase()}`); }); continue; }
    const m = /\.([A-Za-z0-9]+)$/.exec(ultimo);
    if (m) out.add(`.${m[1].toLowerCase()}`);
  }
  return [...out];
}

const esLista = (v) => Array.isArray(v) && v.every((g) => typeof g === 'string' && g);

/**
 * Los temas y los detectores de un paquete (`{ nombre, senales, temas, detectoresDeTema }`). `conocidos`: los ids de
 * tema que existen además de los del núcleo y los del propio paquete (los de los otros paquetes activos).
 */
function packDetectors(paquete, { conocidos = [] } = {}) {
  const nombre = paquete && paquete.nombre;
  const avisos = [];
  const temas = [];
  const crudos = paquete && paquete.temas;
  if (crudos != null && !Array.isArray(crudos)) avisos.push(`paquete «${nombre}»: «topics» no es una lista; no cuenta`);
  (Array.isArray(crudos) ? crudos : []).forEach((x, i) => {
    const id = x && typeof x.id === 'string' ? x.id : `#${i + 1}`;
    const no = (m) => avisos.push(`paquete «${nombre}», tema «${id}»: ${m}; no se suma`);
    if (!x || typeof x !== 'object') return no('no es un objeto');
    if (typeof x.id !== 'string' || !ID_TEMA.test(x.id)) return no('el id tiene que ser minúsculas, dígitos y guiones, empezando con una letra');
    if (DEL_NUCLEO.has(x.id)) return no('ya es un tema del núcleo');
    if (typeof x.name !== 'string' || !x.name.trim()) return no('falta «name»');
    if (temas.some((t) => t.id === x.id)) return no('está dos veces en el paquete');
    temas.push({ id: x.id, name: x.name.trim(), kind: 'content', source: nombre, says: typeof x.says === 'string' && x.says.trim() ? x.says.trim() : x.name.trim() });
  });
  const existe = new Set([...TOPICS.filter((x) => x.kind === 'content').map((x) => x.id), ...temas.map((x) => x.id), ...conocidos]);
  const detectores = [];
  // las señales del camino corto con `topic`: las valida el mismo lector que el freno. Una rota que declara un tema avisa
  // acá también (el freno avisa por su lado): sin el aviso, el tema caería a `none` o `partial` sin explicar por qué
  const crudas = paquete && Array.isArray(paquete.senales) ? paquete.senales : [];
  crudas.forEach((s, i) => {
    if (!s || typeof s !== 'object' || s.topic === undefined) return;
    const id = typeof s.id === 'string' ? s.id : `#${i + 1}`;
    if (typeof s.topic !== 'string' || !s.topic) { avisos.push(`paquete «${nombre}», señal «${id}»: «topic» tiene que ser el id de un tema; no cuenta para el tema`); return; }
    for (const a of SS.validarSenales([s], nombre).avisos) avisos.push(`${a} para el tema «${s.topic}»`);
  });
  for (const s of SS.validarSenales(paquete && paquete.senales, nombre).validas) {
    if (s.topic == null) continue;
    if (!existe.has(s.topic)) { avisos.push(`paquete «${nombre}», señal «${s.id}»: el tema «${s.topic}» no existe o no se detecta en el contenido; no cuenta para el tema`); continue; }
    detectores.push({ topic: s.topic, id: s.id, source: nombre, kind: 'signal', covers: coberturaDe(s.files), files: s.files, exclude: s.exclude || [],
      re: new RegExp(s.pattern), says: s.says });
  }
  const entradas = paquete && paquete.detectoresDeTema;
  if (entradas != null && !Array.isArray(entradas)) avisos.push(`paquete «${nombre}»: «topicSignals» no es una lista; no cuenta`);
  (Array.isArray(entradas) ? entradas : []).forEach((e, i) => {
    const id = e && typeof e.id === 'string' ? e.id : `#${i + 1}`;
    const no = (m) => avisos.push(`paquete «${nombre}», detector de tema «${id}»: ${m}; no cuenta`);
    if (!e || typeof e !== 'object') return no('no es un objeto');
    if (typeof e.id !== 'string' || !ID_DETECTOR.test(e.id)) return no('falta «id»');
    if (typeof e.topic !== 'string' || !e.topic) return no('falta «topic»');
    if (ESTRUCTURALES.has(e.topic)) return no(`«${e.topic}» es un tema estructural: no lleva detectores`);
    if (!existe.has(e.topic)) return no(`el tema «${e.topic}» no existe`);
    // una expresión vacía coincide con todo: cuenta como ausente, y la entrada sin ninguna de las dos es rota
    const conPatron = typeof e.pattern === 'string' && e.pattern !== '';
    const conRuta = typeof e.path === 'string' && e.path !== '';
    if (e.pattern === '' || e.path === '') return no('«pattern» o «path» vacío: coincidiría con todo');
    if (conPatron === conRuta || (e.pattern != null && e.path != null)) return no('lleva exactamente uno de «pattern» o «path»');
    let re;
    // sin la bandera `i`: las mayúsculas las dice la expresión, y así vale un borde de mayúscula
    try { re = new RegExp(conPatron ? e.pattern : e.path); } catch (err) { return no(`«${conPatron ? 'pattern' : 'path'}» no compila (${err.message})`); }
    for (const k of ['files', 'exclude']) if (e[k] != null && !esLista(e[k])) return no(`«${k}» es una lista de rutas`);
    if (typeof e.says !== 'string' || !e.says.trim()) return no('falta «says»');
    detectores.push({ topic: e.topic, id: e.id, source: nombre, kind: conPatron ? 'pattern' : 'path', covers: coberturaDe(e.files || null),
      files: e.files || null, exclude: e.exclude || [], re, says: e.says.trim() });
  });
  return { temas, detectores, avisos };
}

/** Los temas y detectores de los paquetes que activa la organización (sin el recorte del repo), más los del núcleo. */
function cargar({ packsDir } = {}) {
  const packs = require('./packs.js');
  // con las banderas de detectStack: sin ellas, un revisor con `when.detection` vuelve inválido al paquete
  const instalados = packs.cargarPaquetes({ packsDir, banderas: packs.BANDERAS });
  const activos = [...packs.paquetesActivos({ repo: null, instalados, packsDir })].sort((a, b) => (a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : 0));
  const avisos = [];
  // primero los temas de todos (los detectores de un paquete pueden ser de un tema de otro); el primero por nombre gana
  const deTema = new Map();
  const propios = activos.map((p) => packDetectors({ ...p, senales: [], detectoresDeTema: [] }));
  const topics = TOPICS.map((x) => ({ id: x.id, name: x.name, kind: x.kind, source: NUCLEO, says: x.says }));
  propios.forEach((r, i) => {
    avisos.push(...r.avisos);
    for (const t of r.temas) {
      if (deTema.has(t.id)) { avisos.push(`paquete «${activos[i].nombre}», tema «${t.id}»: ya lo declara «${deTema.get(t.id)}»; vale el de «${deTema.get(t.id)}» y sus detectores se suman`); continue; }
      deTema.set(t.id, activos[i].nombre);
      topics.push(t);
    }
  });
  const detectors = [...CORE_DETECTORS];
  for (const p of activos) {
    const r = packDetectors({ ...p, temas: [] }, { conocidos: [...deTema.keys()] });
    avisos.push(...r.avisos);
    detectors.push(...r.detectores);
  }
  return { topics, detectors, avisos };
}

function gitPorDefecto(repo, args) {
  const r = spawnSync('git', ['-C', repo, '-c', 'core.quotepath=false', ...args], { windowsHide: true, encoding: 'utf8', timeout: 10000, maxBuffer: SALIDA_MAX });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`git ${args[0]} en ${repo}: ${String(r.stderr || '').split('\n')[0] || `salió con ${r.status}`}`);
  return r.stdout;
}

/** Las terminaciones que mira cada tema en un repo. */
function miradas(id) {
  if (id === 'dependencies') return SS.LENGUAJES_CON_DATOS.filter((t) => t !== '.sql');
  if (id === 'screen') return [...PANTALLA_MIRA];
  return [...SS.LENGUAJES_CON_DATOS];
}

/**
 * La lista de temas para un repo (`repo`, por `git ls-files`) o para sus terminaciones (`extensions`, sin clon). Tira
 * si git no contesta o un paquete está roto: nunca una lista sin medir.
 */
function catalog({ repo, extensions, packsDir, git = gitPorDefecto } = {}) {
  let delRepo;
  if (repo) {
    delRepo = new Set(git(repo, ['ls-files', '-z']).split('\0').filter(Boolean).map(terminacion).filter(Boolean));
  } else if (Array.isArray(extensions)) {
    delRepo = new Set(extensions.map((e) => String(e).toLowerCase()).map((e) => (e.startsWith('.') ? e : `.${e}`)));
  } else {
    throw new Error('catalog necesita `repo` o `extensions`');
  }
  const { topics, detectors, avisos } = cargar({ packsDir });
  const filas = topics.map((t) => {
    const fila = { id: t.id, name: t.name, kind: t.kind, source: t.source, state: 'covered', covered: [], missing: [], selectable: true, says: t.says };
    if (t.kind === 'structural') return fila;
    const mira = miradas(t.id);
    const enElRepo = [...delRepo].filter((e) => mira.includes(e)).sort();
    if (!enElRepo.length) return { ...fila, state: 'not-applicable', selectable: false, says: 'tu repo no tiene archivos de este tema' };
    const cubre = new Set(detectors.filter((d) => d.topic === t.id).flatMap((d) => d.covers));
    const covered = enElRepo.filter((e) => cubre.has(e));
    const missing = enElRepo.filter((e) => !cubre.has(e));
    if (!covered.length) return { ...fila, state: 'none', covered, missing, selectable: false, says: 'sin detector para tu tecnología' };
    if (missing.length) return { ...fila, state: 'partial', covered, missing, says: `no miro ${missing.join(', ')}: un cambio en esos archivos no dispara la regla` };
    return { ...fila, covered, missing };
  });
  return { topics: filas, avisos, detectors };
}

/** Lo que dice una regla de carpeta rota, o null si está bien. */
function carpetaRota(regla) {
  if (!regla || typeof regla !== 'object') return 'no es un objeto { repo, glob }';
  const g = regla.glob;
  if (typeof g !== 'string' || !g.trim()) return `el glob ${JSON.stringify(g === undefined ? '' : g)} está vacío`;
  if (/^(?:[/\\]|[A-Za-z]:)/.test(g)) return `el glob ${JSON.stringify(g)} es absoluto`;
  if (g.replace(/\\/g, '/').split('/').includes('..')) return `el glob ${JSON.stringify(g)} sale del repo con «..»`;
  if (typeof regla.repo !== 'string' || !regla.repo) return `la regla del glob ${JSON.stringify(g)} no dice el repo`;
  return null;
}

/**
 * Los hallazgos de un cambio. `files`: `[{ repo, file, borrada, error? }]`; `lines`: `[{ repo, file, line, borrada,
 * texto }]`; `roots`: `{ <repo>: <carpeta> }`; `catalog`: lo que devuelve `catalog()` (sin él, sólo el núcleo);
 * `params`: `{ size: { maxFiles }, folder: [{ repo, glob }] }`.
 */
function detect({ files = [], lines = [], roots, catalog: cat, params = {} } = {}) {
  const detectors = cat && Array.isArray(cat.detectors) ? cat.detectors : CORE_DETECTORS;
  const hits = [];
  const avisos = [];
  const vistos = new Set();
  const sumar = (d, repo, file, line, texto) => {
    const k = `${d.topic}\0${repo}\0${file}\0${line}`;
    if (vistos.has(k)) return;
    vistos.add(k);
    hits.push({ topic: d.topic, detector: d.id, source: d.source, repo, file, line, texto: corto(texto), says: d.says });
  };
  const aplica = (d, rel) => !esDePrueba(rel, d.exclude) && (!d.files || d.files.some((g) => matchGlob(rel, g)));
  let pantallaSinRepo = false;
  for (const f of files) {
    if (f.error) avisos.push(`no medido: no pude leer ${f.file} en ${f.repo} (${f.error})`);
    for (const d of detectors) {
      if (!['file', 'path', 'screen'].includes(d.kind) || !aplica(d, f.file)) continue;
      const root = roots && roots[f.repo];
      if (d.kind === 'screen' && !root) pantallaSinRepo = true;
      const ok = d.kind === 'path' ? d.re.test(f.file) : d.match(f.file, { repo: f.repo, root });
      if (ok) sumar(d, f.repo, f.file, null, f.file);
    }
  }
  if (pantallaSinRepo) avisos.push(AVISO_PANTALLA);
  for (const l of lines) {
    for (const d of detectors) {
      if (!['pattern', 'signal'].includes(d.kind) || !aplica(d, l.file)) continue;
      if (d.re.test(l.texto)) sumar(d, l.repo, l.file, l.line, l.texto);
    }
  }
  // los estructurales, sólo con su parámetro
  if (params && params.size != null) {
    const max = params.size && params.size.maxFiles;
    if (!Number.isInteger(max) || max < 1) avisos.push(`regla de tamaño rota: maxFiles tiene que ser un entero mayor o igual que 1 (es ${JSON.stringify(max)})`);
    else {
      const unicos = [...new Map(files.map((f) => [`${f.repo}\0${f.file}`, f])).values()];
      if (unicos.length > max) {
        const porRepo = new Map();
        for (const f of unicos) porRepo.set(f.repo, (porRepo.get(f.repo) || 0) + 1);
        const t = TOPICS.find((x) => x.id === 'size');
        hits.push({ topic: 'size', detector: 'size', source: NUCLEO, repo: null, file: null, line: null,
          texto: `${unicos.length} de ${max} permitidos (${[...porRepo].map(([r, n]) => `${r}: ${n}`).join(', ')})`, says: t.says });
      }
    }
  }
  const reglas = params && params.folder != null ? params.folder : [];
  for (const regla of Array.isArray(reglas) ? reglas : [reglas]) {
    const m = carpetaRota(regla);
    if (m) { avisos.push(`regla de carpeta rota: ${m}`); continue; }
    const d = { topic: 'folder', id: 'folder', source: NUCLEO, says: `la carpeta ${regla.glob} de ${regla.repo}` };
    for (const f of files) if (f.repo === regla.repo && matchGlob(f.file, regla.glob)) sumar(d, f.repo, f.file, null, f.file);
  }
  return { hits, avisos };
}

/** Un cambio de un repo contra `base`, para `detect`: los archivos tocados, sus renglones `+` y `-`, y los nuevos sin seguir. */
function changeFromGit({ repo, base, git = gitPorDefecto } = {}) {
  const nombre = path.basename(path.resolve(repo));
  const files = [];
  const avisos = [];
  // `--relative`: con el repo en una subcarpeta de otro, las rutas del diff se cuentan desde la carpeta, como las de
  // los archivos nuevos de `ls-files --others`
  const t = git(repo, ['diff', '--relative', '--name-status', '-z', '-M', '--no-color', base]).split('\0');
  for (let i = 0; i < t.length && t[i];) {
    const st = t[i];
    if (/^[RC]/.test(st)) { files.push({ repo: nombre, file: t[i + 2], borrada: false }); i += 3; continue; }
    files.push({ repo: nombre, file: t[i + 1], borrada: st.startsWith('D') });
    i += 2;
  }
  const crudas = SS.lineasDelDiff(git(repo, ['diff', '--relative', '-U0', '--no-color', '-M', '--no-ext-diff', '--no-prefix', base]));
  for (const b of crudas.binarios) avisos.push(`${b} es binario: no se buscaron temas en sus renglones`);
  const lines = crudas.map((l) => ({ repo: nombre, ...l }));
  for (const rel of git(repo, ['ls-files', '-z', '--others', '--exclude-standard']).split('\0').filter(Boolean)) {
    const f = { repo: nombre, file: rel, borrada: false };
    files.push(f);
    let buf;
    try { buf = fs.readFileSync(path.join(repo, rel)); } catch (e) { f.error = (e && e.code) || String(e); continue; }
    // un binario nuevo no se lee como texto, igual que uno seguido (git lo reconoce por un byte nulo al principio)
    if (buf.subarray(0, 8000).includes(0)) { avisos.push(`${rel} es binario: no se buscaron temas en sus renglones`); continue; }
    buf.toString('utf8').split('\n').forEach((texto, i) => lines.push({ repo: nombre, file: rel, line: i + 1, borrada: false, texto }));
  }
  return { files, lines, avisos };
}

// ── línea de comandos ───────────────────────────────────────────────────────────────────────────────────────────────
const USO = 'uso: node topics.js list --repo <ruta> [--json] | detect --repo <ruta> --base <ref> [--json]';

function opciones(args) {
  const o = { json: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--json') o.json = true;
    else if (args[i] === '--repo' || args[i] === '--base') o[args[i].slice(2)] = args[++i];
    else o.desconocida = args[i];
  }
  return o;
}

function main(argv, { out = (s) => process.stdout.write(`${s}\n`), err = (s) => process.stderr.write(`${s}\n`) } = {}) {
  const [cmd, ...resto] = argv;
  const o = opciones(resto);
  if (!['list', 'detect'].includes(cmd) || o.desconocida || !o.repo || (cmd === 'detect' && !o.base)) { err(USO); return 1; }
  try {
    if (cmd === 'list') {
      const c = catalog({ repo: o.repo });
      c.avisos.forEach((a) => err(`aviso: ${a}`));
      if (o.json) out(JSON.stringify({ topics: c.topics, avisos: c.avisos }, null, 2));
      else {
        const ancho = Math.max(...c.topics.map((x) => x.name.length));
        out(`${'Tema'.padEnd(ancho)}  ${'Estado'.padEnd(14)}  Qué dice`);
        for (const x of c.topics) out(`${x.name.padEnd(ancho)}  ${x.state.padEnd(14)}  ${x.says}`);
      }
      return 0;
    }
    const cambio = changeFromGit({ repo: o.repo, base: o.base });
    const c = catalog({ repo: o.repo });
    const r = detect({ ...cambio, roots: { [path.basename(path.resolve(o.repo))]: o.repo }, catalog: c });
    const avisos = [...cambio.avisos, ...c.avisos, ...r.avisos];
    avisos.forEach((a) => err(`aviso: ${a}`));
    if (o.json) out(JSON.stringify({ hits: r.hits, avisos }, null, 2));
    else if (!r.hits.length) out('ningún tema');
    else for (const h of r.hits) out(`${h.topic}: ${h.file || ''}${h.line ? `:${h.line}` : ''} — ${h.says}${h.file ? '' : ` (${h.texto})`}`);
    const ilegibles = cambio.files.filter((f) => f.error);
    if (ilegibles.length) { err(`no medido: no pude leer ${ilegibles.map((f) => f.file).join(', ')}`); return 2; }
    return 0;
  } catch (e) {
    err(`no medido: ${String((e && e.message) || e).split('\n')[0]}`);
    return 2;
  }
}

module.exports = { TOPICS, CORE_DETECTORS, esDePrueba, packDetectors, catalog, detect, changeFromGit, main };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
