#!/usr/bin/env node
'use strict';
/**
 * topics.js — los temas que el arnés reconoce en un cambio, por tecnología (@story-9.4).
 *
 * Una regla que suma controles se arma eligiendo temas de una lista cerrada, nunca con texto libre que interpreta un
 * modelo. Un tema sólo se puede elegir donde un detector de verdad lo mira: la lista de un repo dice, tema por tema, qué
 * terminaciones mira y cuáles no. Hoy la corrida no la usa para decidir (lo nuevo entra apagado): la leen sus pruebas, su
 * línea de comandos y las reglas (scripts/lib/work-rules.js). `risk-paths.js` y `pipeline-risk.js` toman de acá las
 * expresiones de lo que hoy es riesgo alto, para que haya una sola copia.
 *
 *   TOPICS             los doce temas del núcleo, congelados: `content` (se detectan en lo que el cambio toca),
 *                      `structural` (no dependen de la tecnología: `size`, `folder`, `production`, `harness-controls`)
 *                      o `declared` (lo marca la historia; no se elige en el catálogo).
 *   CORE_DETECTORS     los detectores del núcleo, cada uno con las terminaciones que cubre (`covers`). La débil de
 *                      permisos (el nombre del archivo) marca pero no cubre. Los de producción, controles del arnés,
 *                      secretos y concurrencia marcan lo mismo que la regla de hoy, también en las pruebas (`tests`);
 *                      los `read` leen el repo y lo que no pueden leer marca igual, con «no pude leer» y un aviso «no
 *                      medido». Como la regla de hoy, permisos y pagos marcan también por la ruta, y los manifiestos y
 *                      las migraciones también dentro de las pruebas (@story-9.26): esos cuatro marcan pero no cubren.
 *   packDetectors(p)   `{ temas, detectores, avisos }` de un paquete con la forma de `cargarPaquetes`: sus temas
 *                      (`topics`), sus detectores (`topicSignals`) y las señales del camino corto con `topic`. Una entrada
 *                      rota es un aviso con el paquete y la entrada, y no cuenta: el paquete sigue.
 *   catalog(o)         `{ topics, avisos, detectors }`: un renglón por tema con su estado para un repo (`repo`, por
 *                      `git ls-files`) o para una lista de terminaciones (`extensions`, sin clon). Los paquetes son los
 *                      que activa la organización, sin el recorte de `packs:` del repo. Tira si git o un paquete fallan.
 *   detect(o)          `{ hits, avisos }`: los hallazgos de un cambio, un por tema, archivo y renglón. Los archivos de
 *                      prueba no disparan los detectores sin `tests`; `size` los cuenta.
 *   carpetaRota(r)     lo que está mal de una regla de carpeta `{ repo, glob }`, o null.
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
const { recordado } = require('./bash-gate-decision-memo.js');
const { slashPath } = require('./path-resolver.js');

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
  // lo que marca «delicada» (risk-paths.js y la concurrencia de pipeline-risk.js) y ningún otro tema cubre
  { id: 'production', name: 'Producción', kind: 'structural', says: 'lo que llega a producción: su configuración y los pipelines con paso a producción' },
  { id: 'harness-controls', name: 'Controles del arnés', kind: 'structural', says: 'los frenos, las firmas, el portón y el instalador' },
  { id: 'secrets', name: 'Secretos y cifrado', kind: 'content', says: 'secretos, credenciales y cifrado' },
  { id: 'concurrency', name: 'Concurrencia', kind: 'content', says: 'hilos, colas, candados y servicios de fondo' },
  { id: 'declared', name: 'Declarado por la historia', kind: 'declared', says: 'lo marca la historia, no el código' },
].map(Object.freeze));
const DEL_NUCLEO = new Set(TOPICS.map((x) => x.id));
const ESTRUCTURALES = new Set(TOPICS.filter((x) => x.kind === 'structural').map((x) => x.id));

// ── lo que hoy marca riesgo alto (risk-paths.js y pipeline-risk.js lo toman de acá: una sola copia) ─────────────────
// las rutas de secretos, credenciales o cifrado: el tema `secrets` y una parte de las rutas sensibles
const RE_SECRETOS = /crypto|secret|credential/i;
// las otras partes de las rutas sensibles: permisos (auth, security) y pagos (payment), cada una con su tema (@story-9.26)
const RE_RUTA_PERMISOS = /auth|security/i;
const RE_RUTA_PAGOS = /payment/i;
const RE_RUTA_SENSIBLE = new RegExp(`${RE_RUTA_PERMISOS.source}|${RE_RUTA_PAGOS.source}|${RE_SECRETOS.source}`, 'i');
// el portón de CI (también por su nombre suelto), el instalador y los ganchos de git (también la carpeta)
const RE_PORTON_SIN_MIGRACION = /(^|\/)(tycon-ci-gate\.js|guides\/ci-gate(\.en)?\.md|install-tycon-hooks\.[^/]+)$|(^|\/)(scripts\/setup|\.githooks)(\/|$)/i;
// la migración del portón: un .sql o algo bajo una carpeta drizzle
const RE_MIGRACION_DEL_PORTON = /\.sql$|(^|\/)drizzle(\/|$)/i;
// lo mismo, más una migración
const RE_PORTON = new RegExp(`${RE_PORTON_SIN_MIGRACION.source}|${RE_MIGRACION_DEL_PORTON.source}`, 'i');
// las migraciones de `computeRiskClass` (un .sql o algo adentro de drizzle/)
const RE_MIGRACION_SQL = /\.sql$|(^|\/)drizzle\//i;
const RE_PRODUCCION = /(^|\/)\.tycon\/production\.json$|(^|\/)scripts\/production(\/|$)/i;
const RE_PIPELINE_YML = /(^|\/)(azure-pipelines[^/]*|pipelines\/.+)\.ya?ml$/i;
// un paso a producción: `stage|environment|deployment: …prod…` en el mismo renglón, o el entorno en su forma de objeto
// (`environment:` y abajo `name: production`)
const RE_STAGE_PROD = /^\s*-?\s*(stage|environment|deployment)\s*:\s*['"]?[\w.-]*prod|^\s*environment\s*:\s*\r?\n\s+(name\s*:\s*)?['"]?[\w.-]*prod/im;
// lo que delata hilos, colas, candados o servicios de fondo en el código (la versión estricta de la medición de A300:
// sin setInterval ni Promise.all, que están en casi todo y no son concurrencia de datos compartidos)
const CONCURRENCIA = /\b(BackgroundService|IHostedService|worker_threads|SemaphoreSlim|BlockingCollection|Mutex|flock)\b|\bnew Worker\(|\bInterlocked\.|\bConcurrent(Dictionary|Queue|Bag|Stack)\b|\bChannel<|\bParallel\.(For|ForEach|Invoke)\b|\bAtomics\.|(^|[^\w.])lock\s*\(/m;
const CONCURRENCIA_BYTES = 1024 * 1024;

/**
 * El sello de un archivo en disco, o null si no está: cambia si se lo reescribe, aunque quede del mismo largo y le repongan
 * la fecha, con la precisión de fechas del disco.
 */
function selloDe(abs) {
  try { const e = fs.statSync(abs, { bigint: true }); return `${e.ino}:${e.size}:${e.mtimeNs}:${e.ctimeNs}`; } catch (_) { return null; }
}
// raíz → { lista, sellos }: la última lista de controles de cada repo, con el sello de cada archivo que se miró para
// armarla (null: no estaba). Vive en el proceso y vale mientras los sellos no cambien
const LISTAS_DE_CONTROLES = new Map();

/**
 * Los archivos de la constancia de controles de un repo (scripts/ci/controls-from-base.json), o null si no la tiene: lo
 * que la lista nombra, los guiones que nombra el pre-commit y el código que cargan los guiones de control (sus `require`
 * relativos y sus `path.join(__dirname, …)`, sin las pruebas), como el cierre de `run-base-controls.sh`.
 *
 * El riesgo se pregunta archivo por archivo, y leer los cientos de guiones en cada pregunta corta el freno del commit por
 * tiempo: se leen una vez, y mientras ninguno cambie se contesta lo mismo. Cada uno recibe su copia.
 *
 * Saber si alguno cambió es mirarlos a todos, y el freno de escrituras pregunta cientos de veces por un comando: mientras
 * decide uno se miran una sola vez (lib/bash-gate-decision-memo.js): el freno no escribe guiones mientras decide, así que
 * la lista no cambia. Fuera de una decisión se miran en cada pregunta.
 */
function archivosDeControles(raiz) {
  const clave = path.resolve(raiz);
  // sin constancia, o con una lectura que falló de pasada, la próxima pregunta de la decisión vuelve a mirar
  const { lista } = recordado('lista-de-controles', clave, () => listaDeControles(clave), (r) => !!r.lista && !r.incierta);
  return lista && new Set(lista);
}

/** `{ lista, incierta }` de un repo: la última si ninguno de los archivos que se miraron para armarla cambió, o la del disco. */
function listaDeControles(clave) {
  const previa = LISTAS_DE_CONTROLES.get(clave);
  if (previa && [...previa.sellos].every(([abs, sello]) => selloDe(abs) === sello)) return { lista: previa.lista, incierta: false };
  LISTAS_DE_CONTROLES.delete(clave);
  const sellos = new Map();
  const lista = leerArchivosDeControles(clave, sellos);
  // con una lectura que falló por otra cosa que no estar, la lista puede venir incompleta: se contesta y no se recuerda
  if (lista && !sellos.incierta) LISTAS_DE_CONTROLES.set(clave, { lista, sellos });
  return { lista, incierta: !!sellos.incierta };
}

/** La lista leída del disco. Anota en `sellos` cada archivo que mira, antes de leerlo: si cambia en el medio, se relee. */
function leerArchivosDeControles(raiz, sellos) {
  const mirar = (rel) => { const abs = path.join(raiz, rel); if (!sellos.has(abs)) sellos.set(abs, selloDe(abs)); return abs; };
  const noEsta = (e) => { if (!['ENOENT', 'ENOTDIR', 'EISDIR'].includes(e && e.code)) sellos.incierta = true; };
  const f = mirar('scripts/ci/controls-from-base.json');
  if (!fs.existsSync(f)) return null;
  const inv = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (!inv || !Array.isArray(inv.controls)) throw new Error(`${path.relative(raiz, f)} no tiene «controls»`);
  const ruta = (r) => (typeof r === 'string' ? r : r && r.path) || null;
  const todo = new Set(['scripts/ci/controls-from-base.json', inv.hook, ...inv.controls.flatMap((c) => [c.script, ...(c.rules || []).map(ruta)]),
    ...(inv.workflows || []).map(ruta)].filter(Boolean));
  const leer = (rel) => { try { return fs.readFileSync(mirar(rel), 'utf8'); } catch (e) { noEsta(e); return null; } };
  const existe = (rel) => { try { return fs.statSync(mirar(rel)).isFile(); } catch (e) { noEsta(e); return false; } };
  const cola = inv.controls.map((c) => c.script).filter(Boolean);
  const hook = inv.hook ? leer(inv.hook) : null;
  if (hook) for (const m of hook.matchAll(/\$\{?(?:REPO_ROOT|TCG)\}?\/([\w.@/-]+?\.(?:c?js|mjs|sh))(?![\w.])/g)) { todo.add(m[1]); cola.push(m[1]); }
  const vistos = new Set();
  while (cola.length && vistos.size < 2000) {
    const g = cola.shift();
    if (vistos.has(g)) continue;
    vistos.add(g);
    const texto = leer(g);
    if (texto === null) continue;
    const dir = path.posix.dirname(g);
    const nombrados = [...texto.matchAll(/require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)].map((m) => m[1]);
    for (const m of texto.matchAll(/path\.(?:join|resolve)\(\s*__dirname\s*,([^()]*)\)/g)) {
      const lits = [...m[1].matchAll(/(['"`])([^'"`\n$]*)\1/g)].map((x) => x[2]).filter(Boolean);
      if (lits.length) nombrados.push(lits.join('/'));
    }
    for (const n of nombrados) {
      let c = path.posix.normalize(path.posix.join(dir, n));
      if (c.startsWith('..') || /(^|\/)tests?\//.test(c)) continue;
      if (!/\.\w+$/.test(c) && existe(`${c}.js`)) c = `${c}.js`;
      if (!/\.(c?js|mjs|sh)$/.test(c) || !existe(c)) continue;
      todo.add(c);
      cola.push(c);
    }
  }
  return todo;
}

/** Las expresiones de lo sensible del arnés (`SENSITIVE` de scripts/lib/signatures.js), como en save-ok.js. */
function sensiblesDelArnes() {
  const lista = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'signatures.js')).SENSITIVE;
  return lista.map((p) => new RegExp(`^${String(p).toLowerCase()
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\u0001').replace(/\*\*/g, '\u0002').replace(/\*/g, '[^/]*')
    .replace(/\u0001/g, '(?:.*/)?').replace(/\u0002/g, '.*')}$`));
}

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
    match: (rel) => terminacion(rel) === '.sql' || RE_MIGRACION.test(slashPath(String(rel))) }),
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
    match: (rel) => SS.LENGUAJES_CON_DATOS.includes(terminacion(rel)) && new RegExp(SS.DEBILES[0].path, 'i').test(slashPath(String(rel))) }),
  // estos marcan lo mismo que su regla de `risk-paths.js`, con su renglón, y como ella también en las pruebas (`tests`): cada
  // uno hace sólo el salteo de su regla. Los `read` miran el repo (`root`) y devuelven `{ texto }`, `{ noPude }` (marca y
  // avisa), `{ sinMedir }` (sin la carpeta: avisa sin marcar) o null
  congelar({ topic: 'production', id: 'produccion', source: NUCLEO, kind: 'read', tests: true, covers: [], files: null,
    says: 'la configuración de producción o un pipeline con paso a producción',
    match: (rel, { root }) => {
      if (RE_PRODUCCION.test(rel)) return { texto: rel };
      if (!RE_PIPELINE_YML.test(rel)) return null;
      // sin la carpeta, o sin poder leerlo, en duda marca, como hoy; si no es porque no está, además avisa la causa
      if (!root) return { noPude: `${rel}: un pipeline que no pude leer (sin la carpeta del repo)` };
      let txt;
      try { txt = fs.readFileSync(path.join(root, rel), 'utf8'); } catch (e) {
        if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return { texto: `${rel}: un pipeline que no pude leer` };
        return { noPude: `${rel}: un pipeline que no pude leer (${e.code || e.message})` };
      }
      return RE_STAGE_PROD.test(txt) ? { texto: `${rel}: tiene un paso a producción` } : null;
    } }),
  congelar({ topic: 'harness-controls', id: 'porton-e-instalador', source: NUCLEO, kind: 'path', tests: true, covers: [], files: null,
    re: RE_PORTON_SIN_MIGRACION, says: 'el portón de CI, el instalador o los ganchos de git' }),
  congelar({ topic: 'harness-controls', id: 'sensible-del-arnes', source: NUCLEO, kind: 'read', tests: true, covers: [], files: null,
    says: 'las firmas, los frenos o el perfil del arnés',
    // compara la ruta con la lista de lo sensible: no lee el repo, así que no necesita la carpeta
    match: (rel, { cache }) => {
      if (!cache.has('sensibles')) {
        try { cache.set('sensibles', { lista: sensiblesDelArnes() }); } catch (e) { cache.set('sensibles', { error: e.message }); }
      }
      const s = cache.get('sensibles');
      if (s.error) return { noPude: `no pude leer la lista de lo sensible (${s.error})` };
      return s.lista.some((re) => re.test(rel.toLowerCase())) ? { texto: `${rel} (firmas, frenos o perfil)` } : null;
    } }),
  congelar({ topic: 'harness-controls', id: 'archivo-de-control', source: NUCLEO, kind: 'read', tests: true, covers: [], files: null,
    says: 'un archivo de la constancia de controles del repo',
    match: (rel, { repo, root, cache }) => {
      if (!root) return { sinMedir: `sin la carpeta de ${repo}, no leo su constancia de controles` };
      const k = `controles\0${root}`;
      if (!cache.has(k)) {
        try {
          const ctl = archivosDeControles(root);
          cache.set(k, ctl ? { ctl, bases: new Set([...ctl].map((c) => path.posix.basename(c))) } : {});
        } catch (e) { cache.set(k, { error: e.message }); }
      }
      const c = cache.get(k);
      if (c.error) return { noPude: `no pude leer la constancia de controles de ${path.basename(root)} (${c.error})` };
      if (!c.ctl) return null;
      // un nombre suelto (sin carpeta) cuenta si coincide con el de un archivo de control: en duda, marca
      return c.ctl.has(rel) || (!rel.includes('/') && c.bases.has(path.posix.basename(rel))) ? { texto: rel } : null;
    } }),
  congelar({ topic: 'secrets', id: 'ruta-de-secretos', source: NUCLEO, kind: 'path', tests: true, covers: SS.LENGUAJES_CON_DATOS, files: null,
    re: RE_SECRETOS, says: 'una ruta de secretos, credenciales o cifrado' }),
  // lo que la regla de hoy marca y los de arriba dejan afuera (@story-9.26): permisos y pagos por la ruta (las otras
  // partes de `RE_RUTA_SENSIBLE`), y un manifiesto o una migración dentro de las pruebas. Marcan pero no cubren: el
  // estado de un tema en el catálogo no cambia por ellos
  congelar({ topic: 'permissions', id: 'ruta-de-permisos', source: NUCLEO, kind: 'path', tests: true, covers: [], files: null,
    re: RE_RUTA_PERMISOS, says: 'una ruta de autenticación o seguridad' }),
  congelar({ topic: 'payments', id: 'ruta-de-pagos', source: NUCLEO, kind: 'path', tests: true, covers: [], files: null,
    re: RE_RUTA_PAGOS, says: 'una ruta de pagos' }),
  // los manifiestos de la regla de hoy (`esManifiesto` de risk-paths.js, pedido acá adentro: risk-paths.js carga este archivo)
  congelar({ topic: 'dependencies', id: 'manifiesto-en-pruebas', source: NUCLEO, kind: 'file', tests: true, covers: [], files: null,
    says: 'un manifiesto de dependencias dentro de las pruebas',
    match: (rel) => SS.esDePrueba(rel) && require('./risk-paths.js').esManifiesto(rel) }),
  congelar({ topic: 'database', id: 'migracion-en-pruebas', source: NUCLEO, kind: 'file', tests: true, covers: [], files: null,
    says: 'un .sql o una migración dentro de las pruebas',
    match: (rel) => SS.esDePrueba(rel) && RE_MIGRACION_DEL_PORTON.test(slashPath(String(rel))) }),
  congelar({ topic: 'concurrency', id: 'concurrencia', source: NUCLEO, kind: 'read', tests: true,
    covers: SS.LENGUAJES_CON_DATOS.filter((t) => t !== '.sql'), files: null,
    says: 'código que usa hilos, colas, candados o servicios de fondo',
    // sólo el código que no es prueba, leído hasta el primer MB; sin la carpeta no mira y lo avisa; un archivo que no está
    // no cuenta
    match: (rel, { repo, root }) => {
      if (require('./run-size.js').classifyFile(rel).kind !== 'code' || require('./code-files.js').isTestFile(rel)) return null;
      if (!root) return { sinMedir: `sin la carpeta de ${repo}, concurrencia no lee su código` };
      let texto;
      try {
        const fd = fs.openSync(path.join(root, rel), 'r');
        try { const b = Buffer.alloc(CONCURRENCIA_BYTES); texto = b.subarray(0, fs.readSync(fd, b, 0, CONCURRENCIA_BYTES, 0)).toString('utf8'); } finally { fs.closeSync(fd); }
      } catch (e) {
        if (e.code === 'ENOENT' || e.code === 'ENOTDIR' || e.code === 'EISDIR') return null;
        return { noPude: `no pude leer ${rel} para ver si usa hilos o colas (${e.code || e.message})` };
      }
      const m = CONCURRENCIA.exec(texto);
      return m ? { texto: `${rel} usa hilos, colas, candados o servicios de fondo (${m[0].replace(/^[^\w]/, '').trim()})` } : null;
    } }),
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
  if (id === 'dependencies' || id === 'concurrency') return SS.LENGUAJES_CON_DATOS.filter((t) => t !== '.sql');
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
    // lo marca la historia (`sensible:`, `riesgo_alto_por:`): no hay detector que elegir
    if (t.kind === 'declared') return { ...fila, selectable: false };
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
  // un detector con `tests` mira también las pruebas (su regla de hoy no las saltea); su `exclude` vale igual
  const aplica = (d, rel) => (d.tests ? !(d.exclude || []).some((g) => matchGlob(rel, g)) : !esDePrueba(rel, d.exclude))
    && (!d.files || d.files.some((g) => matchGlob(rel, g)));
  let pantallaSinRepo = false;
  const cache = new Map();
  for (const f of files) {
    if (f.error) avisos.push(`no medido: no pude leer ${f.file} en ${f.repo} (${f.error})`);
    for (const d of detectors) {
      if (!['file', 'path', 'screen', 'read'].includes(d.kind) || !aplica(d, f.file)) continue;
      const root = roots && roots[f.repo];
      // la ruta como la compara la regla de hoy: con «/» y sin el «./» del principio
      const rel = slashPath(String(f.file)).replace(/^\.\//, '');
      if (d.kind === 'read') {
        const r = d.match(rel, { repo: f.repo, root: root || null, cache });
        if (r && r.noPude) {
          // marca cada archivo, pero un «no pude» de todo el repo se dice una vez
          if (!avisos.includes(`no medido: ${r.noPude}`)) avisos.push(`no medido: ${r.noPude}`);
          sumar(d, f.repo, f.file, null, r.noPude);
        } else if (r && r.sinMedir) {
          // no marca: sin la carpeta no hay qué leer, pero lo dice una vez
          if (!avisos.includes(`no medido: ${r.sinMedir}`)) avisos.push(`no medido: ${r.sinMedir}`);
        } else if (r) sumar(d, f.repo, f.file, null, r.texto);
        continue;
      }
      if (d.kind === 'screen' && !root) pantallaSinRepo = true;
      const ok = d.kind === 'path' ? d.re.test(rel) : d.match(f.file, { repo: f.repo, root });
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
    // el nombre del repo sale de la carpeta del clon y la regla lo escribe una persona: en macOS las mayúsculas y la
    // forma de los acentos no cambian la carpeta, así que tampoco cambian el repo que nombra la regla
    const suRepo = mismoRepo(regla.repo);
    for (const f of files) if (mismoRepo(f.repo) === suRepo && matchGlob(f.file, regla.glob)) sumar(d, f.repo, f.file, null, f.file);
  }
  return { hits, avisos };
}

/** El nombre de un repo como se compara (sin mayúsculas y con los acentos en una sola forma): el del resolvedor de rutas. */
function mismoRepo(nombre) {
  return require('./path-resolver.js').nameKey(nombre);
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

module.exports = {
  TOPICS, CORE_DETECTORS, esDePrueba, packDetectors, cargar, catalog, detect, changeFromGit, carpetaRota, main,
  RE_RUTA_SENSIBLE, RE_RUTA_PERMISOS, RE_RUTA_PAGOS, RE_MIGRACION_DEL_PORTON, RE_PORTON, RE_MIGRACION_SQL, RE_PRODUCCION, RE_PIPELINE_YML, RE_STAGE_PROD, CONCURRENCIA, CONCURRENCIA_BYTES,
  archivosDeControles, sensiblesDelArnes,
};

if (require.main === module) process.exitCode = main(process.argv.slice(2));
