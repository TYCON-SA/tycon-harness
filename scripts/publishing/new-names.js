#!/usr/bin/env node
'use strict';
// new-names.js — el freno de nombres reales NUEVOS en lo que se publica
//
// POR QUÉ EXISTE: el núcleo se escribe sin nombres reales, y sin freno eso lo cuidaría sólo quien escribe; limpiar lo
// ya escrito no dura si después entra otro tanto. Este freno corre al commitear y no deja entrar un nombre NUEVO.
//
// CÓMO FALLA: exit 0 = pasa · 1 = hallazgos (el commit no se crea) · 2 = no pude mirar (tampoco se crea). «No pude
// mirar» nunca es verde. `TYCON_NEW_NAMES=0` lo apaga y lo dice en cada commit. Cada commit que tuvo algo que mirar
// deja una línea de conteos —nunca un texto encontrado— en ~/.tycon/state/new-names.jsonl y en el registro
// de frenos.
//
// EN EL REPO DE MANTENIMIENTO ADELGAZADO (y en el árbol que se arma con el público encima) no aplica: lo que se
// publica se escribe y se mira en el repo público. Un árbol sin la lista de denegación ni el perfil del equipo (un
// laboratorio, un `--range` sobre el público) no dice nada: ahí no hay lista por diseño. Cualquier otro árbol que
// traiga la lista o el perfil es «no pude mirar».
//
// EN EL ÁRBOL QUE ES LA FORMA PUBLICADA. Quien mantiene el arnés commitea en un clon del repo PÚBLICO. Ese árbol no
// trae la lista, la tabla ni el perfil —son privados—, y sin un modo aparte el freno callaría («no hay lista por
// diseño»): un nombre real se vería recién al empujar, con el commit ya hecho. Ahí corre un modo aparte:
//   · CUÁNDO: el árbol que se commitea trae scripts/setup/public-remotes.json (sólo existe en la copia publicada) y no
//     trae lista propia. Es una señal positiva: «sin lista ni perfil» también lo cumple cualquier laboratorio de prueba.
//     La forma es la que el árbol ERA —el commit de antes; el índice, sólo si no hay ninguno—: un commit no cambia de
//     modo borrando la señal, trayéndola, ni sacando o trayendo una lista. Sólo con lo preparado: `--range` es de la
//     validación. Un árbol interno al que le falta la lista NO cae acá: sigue siendo «no pude mirar».
//   · CON QUÉ LISTA: la de la MÁQUINA, nunca la del árbol que se commitea (el commit elegiría con qué lista se lo mira).
//     Los lugares y la regla son los del freno antes de publicar (scripts/hooks/public-push-guard.js): la variable
//     TYCON_PUBLISH_DENYLIST, el clon de mantenimiento que la máquina declara (`paths.maintainers`) y el clon que
//     mantiene (`paths.maintained`). Declarada y ausente, o ilegible: «no pude mirar». Si sale de la variable, se dice en
//     cada commit y el que pasa queda anotado como un escape. Si la lista vive en un clon atrasado, se avisa (sin salir a
//     la red) y el veredicto no cambia.
//   · SIN LISTA EN NINGÚN LUGAR: si la máquina es del equipo (su arnés INSTALADO trae el perfil), lo dice en una línea
//     —«no miré», que no es «miré y está limpio»— y deja pasar: lo mira el freno al empujar. Si no (alguien de afuera con
//     su copia), calla.
//   · QUÉ MIRA: lo que el commit agrega, neto y archivo por archivo, y la ruta de un archivo nuevo o renombrado. TODO lo
//     tocado cuenta como que sale tal cual —también `tasks/` o `specs/`: ahí no hay exportador que los saque—, sin
//     transformaciones ni tabla de reemplazos. Las excepciones de la lista (`permitidos`) valen como en el detector.
//   · QUÉ NO MIRA: secretos, correos, rutas de máquina, binarios y enlaces. Este freno es de nombres; lo demás lo mira el
//     freno al empujar, con el detector completo. Un binario, un enlace o un submódulo no se leen, y NO frenan. Tampoco
//     corre lo que es del árbol interno: el techo del termómetro, los pares, los productos, la excepción que viaja en el
//     mismo commit.
//   · QUÉ DICE: dónde (archivo y línea) y la categoría; nunca el texto encontrado, ni una ruta que lo traiga. De un freno
//     falso se sale con una excepción con motivo en `permitidos` de la lista privada, o con `TYCON_NEW_NAMES=0`.
//   · UNA VEZ: el pre-commit lo corre por las dos fuentes; la del arnés mira todo y la otra calla.
//
// A mano:
//   node scripts/publishing/new-names.js [--repo <dir>] [--source arnes|agent-skills]            (lo stageado)
//   node scripts/publishing/new-names.js --range <base>...<punta> [--config-from tip|disk] [--json]
// Guía: guides/maintaining/mirror-publishing.md §«El núcleo sin nombres»
const fs = require('fs');
const os = require('os');
const path = require('path');
// la carpeta del estado la sabe scripts/setup/harness/tycon-home.js. Se carga SI ESTÁ, por su ruta: los
// laboratorios copian carpetas sueltas de scripts/ sin scripts/setup/; ahí vale la ruta de siempre, que es la misma (T5 de
// scripts/tests/tycon-home.test.js). Si está y no carga, tira.
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();
const { spawnSync } = require('child_process');
const exporter = require('../publishing/export.js');
const detector = require('./detector.js');

const HARNESS_ROOT = path.resolve(__dirname, '..', '..');
const SOURCES = ['arnes', 'agent-skills'];
const NAME_CATEGORIES = new Set(['cliente', 'persona', 'host-interno', 'maquina', 'interno']);
const CONFIG = {
  list: 'scripts/publishing/allowlist.json',
  table: 'scripts/publishing/replacements.json',
  denied: 'scripts/publishing/denylist.json',
  exporter: 'scripts/publishing/export.js',
  ceiling: 'scripts/publishing/names-ceiling.json',
  parity: 'scripts/ci/product-parity.json',   // su ruta anterior sale del mapa (legacyPathsOf)
  profile: 'team-profile.json',
  legacyProfile: 'perfil-equipo.json',   // el nombre anterior del perfil: sigue diciendo «este árbol es del equipo»
};
/** El perfil que trae `dir` (el nombre de hoy primero), o undefined. */
const profileIn = (dir) => [CONFIG.profile, CONFIG.legacyProfile].find((n) => fs.existsSync(path.join(dir, n)));
const hasProfile = (dir) => Boolean(profileIn(dir));
// En una foto de antes de la mudanza, la configuración vive en su ruta vieja, que sale del mapa de renombres —nunca
// escrita acá—. Sin mapa (la copia pública) no hay rutas viejas.
const legacyNames = require('../lib/legacy-names.js');
// La configuración tiene ruta nueva (y también la lista, la tabla y la de denegación): una foto de antes de la mudanza
// —la base de un `--range`, el HEAD de un pre-commit— la tiene en su ruta vieja. La vieja sale del mapa, nunca escrita
// acá: la entrada `file` con ese nombre nuevo, o la `folder` que lo contiene. Primero la ruta nueva; la vieja, sólo si en
// esa foto no está. Sin mapa (la copia pública) no hay rutas viejas.
function legacyPathsOf(ruta, map = legacyNames.loadMap()) {
  const files = [];
  const folders = [];
  for (const e of legacyNames.usableEntries(map)) {
    if ((e.repo || 'arnes') !== 'arnes' || typeof e.old !== 'string' || typeof e.new !== 'string') continue;
    if (e.kind === 'file' && e.new === ruta) files.push(e.old);
    else if (e.kind === 'folder' && ruta.startsWith(`${e.new}/`)) folders.push(`${e.old}/${ruta.slice(e.new.length + 1)}`);
  }
  return [...new Set([...files, ...folders])].filter((x) => x !== ruta);
}
const CONFIG_LEGACY = new Map(Object.values(CONFIG).map((ruta) => [ruta, legacyPathsOf(ruta)]));
/** La ruta con que una foto (un Map ruta → entrada) tiene esa configuración: la nueva, o la vieja del mapa; null si ninguna. */
function configPathIn(harness, ruta) {
  for (const r of [ruta, ...(CONFIG_LEGACY.get(ruta) || legacyPathsOf(ruta))]) {
    const e = harness.get(r);
    if (e && e.tipo === 'blob') return r;
  }
  return null;
}
/** ¿`p` es esa configuración, por su ruta nueva o por una vieja del mapa? Un rango cuya punta es de antes de la mudanza
 *  (repetir un rango histórico con el código actual) la toca por la vieja: lo tocado se reconoce por las dos. */
const legacyOf = (ruta) => CONFIG_LEGACY.get(ruta) || legacyPathsOf(ruta);
const isConfigPath = (ruta, p) => typeof p === 'string' && (p === ruta || legacyOf(ruta).includes(p));

class CouldNotLook extends Error {}
const say = (s) => process.stderr.write(`${s}\n`);

const azure = () => /^true$/i.test(process.env.TF_BUILD || '');
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ── git ──────────────────────────────────────────────────────────────────────────────────────────────────────────
// Dos gits: el del HOOK (con el entorno que git le pasa, para leer el índice del commit en curso: `GIT_INDEX_FILE`) y
// el AISLADO del exportador (sin ningún `GIT_*`), para leer objetos por sha. El aislado no sirve para el índice: borra
// `GIT_INDEX_FILE` y con `git commit -a` no vería nada.
function hookGit(dir, args) {
  const r = spawnSync('git', args, { windowsHide: true, cwd: dir, env: process.env, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 });
  if (r.error) throw new CouldNotLook(`no pude correr git ${args[0]} (${r.error.code || r.error.message})`);
  if (r.status !== 0) throw new CouldNotLook(`git ${args.join(' ')} falló en ${dir}: ${String(r.stderr).trim() || `salió ${r.status}`}`);
  return r.stdout;
}
function isolated(dir, args, { tolerate = false, input } = {}) {
  const r = exporter.git(dir, args, { input });
  if (!tolerate && r.status !== 0) throw new CouldNotLook(`git ${args.join(' ')} falló en ${dir}: ${String(r.stderr).trim()}`);
  return r;
}
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

function indexTree(dir) {
  const out = hookGit(dir, ['ls-files', '-s', '-z']);
  const entries = [];
  for (const rec of out.split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    const [modo, obj, stage] = rec.slice(0, tab).split(' ');
    if (stage !== '0') throw new CouldNotLook(`el índice tiene conflictos sin resolver (${rec.slice(tab + 1)})`);
    entries.push({ modo, tipo: modo === '160000' ? 'commit' : 'blob', obj, ruta: rec.slice(tab + 1) });
  }
  return entries;
}
const commitTree = (dir, sha) => (sha ? exporter.listarArbol({ dir }, sha) : []);

/** Cambios de `name-status -z -M`: `[{ status, path, oldPath }]`. */
function parseChanges(out) {
  const t = out.split('\0');
  const changes = [];
  for (let i = 0; i < t.length && t[i];) {
    const status = t[i][0];
    if (status === 'R' || status === 'C') { changes.push({ status, oldPath: t[i + 1], path: t[i + 2] }); i += 3; } else { changes.push({ status, path: t[i + 1] }); i += 2; }
  }
  return changes;
}

// ── argumentos ───────────────────────────────────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const a = { mode: 'staged', source: 'arnes', configFrom: null, json: false };
  const value = (i, flag) => {
    if (i >= argv.length || argv[i] === '' || argv[i].startsWith('--')) throw new CouldNotLook(`${flag} necesita un valor`);
    return argv[i];
  };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--repo') a.repo = value(++i, x);
    else if (x === '--source') a.source = value(++i, x);
    else if (x === '--staged') a.mode = 'staged';
    else if (x === '--range') { a.mode = 'range'; a.range = value(++i, x); } else if (x === '--config-from') a.configFrom = value(++i, x);
    else if (x === '--json') a.json = true;
    else if (x === '--preview') a.preview = true;   // el aviso al escribir (on-publish-write.js): mira igual y no anota
    else throw new CouldNotLook(`opción desconocida: ${x}`);
  }
  if (!SOURCES.includes(a.source)) throw new CouldNotLook(`--source es arnes o agent-skills (no «${a.source}»)`);
  a.configFrom = a.configFrom || (a.mode === 'staged' ? 'index' : 'tip');
  const valid = a.mode === 'staged' ? ['index', 'disk'] : ['tip', 'disk'];
  if (!valid.includes(a.configFrom)) throw new CouldNotLook(`--config-from ${a.configFrom} no vale con ${a.mode === 'staged' ? 'lo stageado' : '--range'} (${valid.join(' | ')})`);
  return a;
}

// ── los repos y sus fotos ────────────────────────────────────────────────────────────────────────────────────────
const expand = (p) => path.resolve(p.replace(/^~(?=$|[\\/])/, os.homedir()));
const realOr = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
// La ruta real COMO LA NOMBRA EL DISCO. `fs.realpathSync` sigue los enlaces pero deja las mayúsculas como se las pasaron;
// en un disco que no las distingue (macOS, Windows) la misma carpeta escrita con otra caja «era» otra para quien compara
// letra por letra. La usa el modo de la forma publicada para decir cuál es el árbol que se commitea.
const realNative = (p) => { try { return fs.realpathSync.native(p); } catch { return realOr(p); } };

/** El otro repo, por su HEAD. null = no está (aviso fuerte y se deja pasar). */
function otherRepo(source) {
  const dir = source === 'arnes'
    ? require('../lib/skills-dir.js').resolveSkillsDirs(process.env.TYCON_SKILLS_DIR || '').repo
    : (process.env.TYCON_GUIDES_DIR && process.env.TYCON_GUIDES_DIR.trim() ? expand(process.env.TYCON_GUIDES_DIR.trim()) : HARNESS_ROOT);
  if (!fs.existsSync(dir)) return { dir, missing: true };
  const r = isolated(dir, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { tolerate: true });
  if (r.status !== 0) return { dir, missing: true };
  return { dir: realOr(dir), head: r.stdout.trim() };
}

// ── el repo unido: una fuente física, dos lógicas partidas por ruta ───────────────────────────────────
// Desde que el arnés y agent-skills son UN repo, su pre-commit corre este freno dos veces sobre la misma raíz, una por
// fuente. Cada corrida mira lo de SU fuente lógica y arma «el otro repo» con la otra mitad del mismo árbol: no lee
// ningún otro clon y no hay «other-repo-missing». Las rutas de agent-skills son las de siempre, porque entró con cada
// archivo en su lugar. Sin esto, la corrida de agent-skills vería cada carpeta del arnés como «sin clasificar» y la del
// arnés lo mismo con `skills/`: ningún commit que agregara un archivo se podría crear.
const SKILLS_FOLDERS = /^(?:agents|skills|packs)\//;
const SKILLS_FILES = new Set(['.tycon/post-commit-ignore', '.githooks/pre-commit-skills']);
/** La fuente lógica de una ruta del repo unido. */
const sourceOfPath = (ruta) => (SKILLS_FOLDERS.test(ruta) || SKILLS_FILES.has(ruta) ? 'agent-skills' : 'arnes');
/** El árbol de un commit (o el índice) del repo unido, partido en sus dos fuentes lógicas. */
function splitTree(tree) {
  const out = { arnes: [], 'agent-skills': [] };
  for (const e of tree) out[sourceOfPath(e.ruta)].push(e);
  return out;
}
/** Los cambios que le tocan a una fuente. Un renombre que cruza de una a la otra es, para cada una, un alta o una baja. */
/**
 * ¿Este checkout es el repo unido? El arnés del equipo —trae la lista blanca y el perfil— con agent-skills adentro (el
 * criterio de `isSingleRepo`: skills/tycon-pipeline y agents/ en su raíz). La copia pública no entra acá: no tiene
 * perfil, y ahí todo lo del repo cuenta como que sale. El clon viejo de agent-skills tampoco: no trae la lista.
 */
function unifiedCheckout(repo) {
  return require('../lib/canonical-path.js').isSingleRepo(repo)
    && fs.existsSync(path.join(repo, CONFIG.list)) && hasProfile(repo);
}
/**
 * ¿El repo de mantenimiento adelgazado? Lo dice su lista de lo que repite del público, leída del commit `commit` (el de
 * antes de lo que se mira), no del disco: una marca que llega con el mismo cambio no apaga el freno. Sin commit o sin
 * el archivo, no lo es; el archivo que está y no se lee es «no pude mirar», nunca un «no lo es» callado.
 */
function thinLayout(repo, commit = 'HEAD') {
  if (!commit) return false;
  const r = exporter.git(repo, ['show', `${commit}:.tycon/internal-forms.json`]);
  if (r.status !== 0) return false;
  try { return JSON.parse(r.stdout).layout === 'thin'; } catch {
    throw new CouldNotLook(`.tycon/internal-forms.json del commit ${String(commit).slice(0, 7)} no es JSON válido: no sé si es el repo adelgazado`);
  }
}
/**
 * La misma marca, leída del disco: sólo dice DÓNDE buscar (el árbol armado trae las dos fuentes en su raíz, aunque no
 * esté commiteado). Nunca decide si un freno mira o no: eso lo hace `thinLayout`.
 */
function thinMarkOnDisk(repo) {
  try { return JSON.parse(fs.readFileSync(path.join(repo, '.tycon', 'internal-forms.json'), 'utf8')).layout === 'thin'; } catch { return false; }
}

/** Un lector de objetos por sha, con memoria, por repo. */
function blobReader(dirs) {
  const read = (source, obj) => exporter.leerObjetos({ dir: dirs[source] }, [obj]).get(obj);   // recuerda lo ya leído
  // muchos de una vez, a la misma memoria: dos procesos de git por tanda en vez de dos por objeto
  read.prefetch = (source, objs) => { if (objs.length) exporter.leerObjetos({ dir: dirs[source] }, objs); };
  return read;
}

// Las dos listas privadas y el registro de productos: su contenido NUNCA sale en un mensaje. El error de parseo de V8
// puede traer un pedazo del texto, y los errores de validación nombran los valores; la terminal del commit y el log del
// pipeline de PR no son canales privados (revisor de seguridad, vuelta 3). Se dice el archivo y la posición, y dónde verlo.
const PRIVATE = [CONFIG.denied, CONFIG.table, CONFIG.parity];
const isPrivate = (what) => PRIVATE.some((f) => String(what).startsWith(f));
function parseJson(text, what) {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new CouldNotLook(isPrivate(what)
      ? `${what} no es JSON válido — el detalle no se imprime (es privado): miralo en tu terminal, por ejemplo abriéndolo en el editor`
      : `${what} no es JSON válido (${e.message})`);
  }
}

// ── lo que se encuentra en un texto ──────────────────────────────────────────────────────────────────────────────
const PATHS_LIST = 'rutas-de-la-copia.txt';   // el nombre con que se miran las rutas (el mismo que usa el exportador)
const reviewed = new Map();   // detector → rel → texto → hallazgos: la foto de antes y la de después comparten mucho texto
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** El borde de palabra deja pasar `<Término>Project`: el detector usa el mismo, así que un nombre pegado lo pasaría.
 *  Prefijo de identificador para todos; cualquier posición para los que no distinguen caja.
 *  Para los que distinguen caja, prefijo es lo que sigue con mayúscula o dígito (`<Término>Project`, `<TÉRMINO>2`): con
 *  una minúscula es otra palabra —`Cam` no es el prefijo de «Camino»—.
 *  `permitidos` son las excepciones ya compiladas de la lista de denegación: un pegado deja de ser
 *  hallazgo sólo si una nombra su archivo y su identificador ENTERO (el nombre funcional del sitio de un servidor, que
 *  lleva pegado el de un repo y tiene que quedar). Una excepción sin `patron` —un archivo entero— acá no cuenta, y el
 *  identificador se compara EN SU CAJA: el detector compila los `patron` sin distinguir mayúsculas, pero acá la
 *  excepción nombra un identificador, y el mismo nombre en otra caja es otro hallazgo.
 *  `rutasDe(archivo)` da las rutas con que se compara el archivo (la de la copia y la de su repo); sin ella, la clave. */
function nombresPegados(textos, terminos, permitidos = [], rutasDe = null) {
  const exactos = (permitidos || []).filter((p) => p && p.archivo && p.patron)
    .map((p) => ({ archivo: p.archivo, patron: new RegExp(p.patron.source, p.patron.flags.replace(/[gi]/g, '')) }));
  const permitido = (archivo, identificador) => {
    if (!exactos.length) return false;
    const rutas = rutasDe ? rutasDe(archivo) : [archivo];
    return exactos.some((p) => rutas.some((r) => p.archivo.test(r)) && p.patron.test(identificador));
  };
  const reglas = terminos.filter((t) => t && t.palabra && t.patron).map((t) => {
    const e = esc(t.patron);
    const flags = t.mayusculas ? 'g' : 'gi';
    const res = [t.mayusculas ? new RegExp(`(?<![A-Za-z0-9])${e}(?=[A-Z0-9])`, flags) : new RegExp(`(?<=[A-Za-z0-9])${e}|${e}(?=[A-Za-z0-9])`, flags)];
    // Un término con tilde, escrito sin ella y pegado (`AlmacenService` de `Almacén`): sólo en el borde de
    // un CamelCase, con la inicial en mayúscula (con caja: Node 20 no tiene `(?-i:…)`). En cualquier posición y sin caja
    // sería cada palabra que lo empieza («almacenamiento»): con la tilde eso no pasa, sin ella sí.
    const sinTilde = t.patron.normalize('NFD').replace(/\p{M}/gu, '');
    if (!t.mayusculas && sinTilde !== t.patron && /^[A-Za-z]+$/.test(sinTilde)) {
      const cap = esc(sinTilde[0].toUpperCase() + sinTilde.slice(1).toLowerCase());
      res.push(new RegExp(`(?<=[a-z0-9])${cap}(?:es|s)?(?![a-z])|(?<![A-Za-z])${cap}(?:es|s)?(?=[A-Z][a-z0-9])`, 'g'));
    }
    return { termino: t.patron, res };
  });
  const hallazgos = [];
  for (const [archivo, texto] of textos) {
    texto.split(/\r?\n/).forEach((linea, i) => {
      for (const r of reglas) for (const re of r.res) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(linea)) !== null) {
          let a = m.index;
          let b = m.index + m[0].length;
          while (a > 0 && /[A-Za-z0-9_]/.test(linea[a - 1])) a--;
          while (b < linea.length && /[A-Za-z0-9_]/.test(linea[b])) b++;
          const identificador = linea.slice(a, b);
          // adentro de una imagen o una fuente incrustada en base64 una sigla aparece por azar: no es un nombre
          if (detector.enArchivoIncrustado(linea, m.index, m[0].length)) continue;
          if (permitido(archivo, identificador)) continue;
          hallazgos.push({ archivo, linea: i + 1, termino: r.termino, identificador });
        }
      }
    });
  }
  return hallazgos;
}

/**
 * El nombre de la regla que se puede decir en el aviso: el de un patrón de la lista (`host-de-base-de-datos`), que alguien
 * escribió como nombre de la regla. El de un término nunca: su nombre es el nombre real. null si no es un patrón.
 */
function reglaQueSeDice(det, regla) {
  const nombre = String(regla || '').split(' ')[0];
  return det && Array.isArray(det.reglas) && det.reglas.some((r) => r.deLista && !r.variantes && r.nombre === nombre) ? nombre : null;
}
function namesIn(pieces, det, terms, rel) {
  const out = [];
  for (const piece of pieces) {
    if (!reviewed.has(det)) reviewed.set(det, new Map());
    const byRel = reviewed.get(det);
    const key = `${rel}\0${piece.text}`;
    if (byRel.has(key)) { out.push(...byRel.get(key)); continue; }
    const start = out.length;
    const lines = piece.text.split(/\r?\n/);
    for (const h of detector.reviewText(det, piece.text, rel, { categorias: NAME_CATEGORIES }).hallazgos) {
      if (!NAME_CATEGORIES.has(h.categoria)) continue;
      out.push({ key: `${h.categoria}\0${h.texto.toLowerCase()}`, category: h.categoria, text: h.texto, line: h.linea, lineText: lines[h.linea - 1],
        rule: reglaQueSeDice(det, h.regla) });
    }
    // con las mismas excepciones exactas que respeta el exportador: un pegado declarado no es nombre
    // nuevo. En una RUTA no hay excepción, igual que allá: un nombre pegado en una ruta se arregla renombrando.
    for (const g of nombresPegados([[rel, piece.text]], terms, rel === PATHS_LIST ? [] : det && det.permitidos)) {
      const term = terms.find((t) => t.patron === g.termino) || {};
      out.push({ key: `glued\0${g.identificador.toLowerCase()}`, category: term.categoria || 'cliente', text: g.identificador, term: g.termino, glued: true, line: g.linea, lineText: lines[g.linea - 1] });
    }
    byRel.set(key, out.slice(start));
  }
  return out;
}

/** Lo que el después agrega sobre el antes (en un merge, sobre el máximo de los padres), con las líneas más probables. */
function netNew(after, befores) {
  const count = (list) => list.reduce((m, f) => m.set(f.key, (m.get(f.key) || 0) + 1), new Map());
  const a = count(after);
  const bs = befores.map(count);
  const out = [];
  for (const [key, n] of a) {
    let max = 0;
    let most = -1;
    bs.forEach((b, i) => { if ((b.get(key) || 0) > max) { max = b.get(key); most = i; } });
    if (n <= max) continue;
    const mine = after.filter((f) => f.key === key);
    // las ocurrencias cuya línea no estaba antes (en el padre que más tenía) son las nuevas; si no alcanzan, las últimas
    const old = new Map();
    for (const f of most < 0 ? [] : befores[most].filter((x) => x.key === key)) old.set(f.lineText, (old.get(f.lineText) || 0) + 1);
    const fresh = [];
    const stale = [];
    for (const f of mine) {
      const k = old.get(f.lineText) || 0;
      if (k > 0) { old.set(f.lineText, k - 1); stale.push(f); } else fresh.push(f);
    }
    out.push(...[...fresh, ...stale.reverse()].slice(0, n - max));
  }
  return out;
}

// ── la forma publicada ─────────────────────────────────────────────────────────
// El porqué, qué mira y qué no, en la cabecera («EN EL ÁRBOL QUE ES LA FORMA PUBLICADA»). Acá, las tres piezas: cuándo
// aplica (`isPublishedForm`), si la máquina es del equipo (`isTeamMachine`) y la corrida (`publishedRun`).
const PUBLISHED_MARK = 'scripts/setup/public-remotes.json';   // sólo existe en la copia publicada (lo pone el exportador)
const PUSH_GUARD = path.join(__dirname, '..', 'hooks', 'public-push-guard.js');
const HOME_LIB = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js');
const MODE_LINK = '120000';

/**
 * ¿El árbol que se commitea ES la forma publicada del arnés? Una señal POSITIVA: trae `PUBLISHED_MARK` y no trae lista
 * propia (ni en su ruta vieja). «No tiene lista ni perfil» no alcanza: eso también lo cumple cualquier laboratorio de
 * prueba, que en la máquina de quien mantiene pasaría a mirarse con la lista de verdad. Un árbol interno al que le
 * borraron la lista no cae acá (no trae la señal): sigue saliendo «no pude mirar».
 *
 * La forma es la que el árbol ERA: la del commit de antes (cada padre), y la del índice sólo cuando no hay ninguno. Un
 * commit no cambia de modo con lo que él mismo trae o saca:
 *   · no se saca el freno borrando la señal, ni elige con qué lista se lo mira trayéndose una (la que trae se mira como
 *     cualquier archivo): alcanza con que algún padre trajera la señal;
 *   · y el antes VETA: si algún padre traía lista propia —un árbol interno, o uno al que ya le plantaron una—, no es la
 *     forma publicada y sigue el camino de siempre. Mirando sólo cómo queda el índice, un commit en un
 *     clon interno que sacara la lista y agregara la señal saldría 0, cuando el freno de siempre dice «no pude mirar»;
 *   · por lo mismo, la señal que llega con el commit no cuenta: un árbol interno que ya perdió su lista (y sale
 *     2) pasaría a 0 con sólo agregar ese archivo.
 * El antes sale de deshacer los cambios que `run` ya leyó: no le cuesta otra pregunta a git.
 */
function isPublishedForm(repo, parents) {
  const lists = [CONFIG.denied, ...legacyOf(CONFIG.denied)];
  // (rutas tal cual, desde la raíz —`hookGit` corre parado ahí—: sin magia de git, que una variable de ambiente puede apagar)
  const staged = new Set(hookGit(repo, ['ls-files', '-z', '--', PUBLISHED_MARK, ...lists]).split('\0').filter(Boolean));
  const published = (has) => has(PUBLISHED_MARK) && !lists.some(has);
  // el antes de cada padre: lo que hay en el índice, deshaciendo lo que el commit le hace a esas rutas
  const befores = parents.filter((p) => p.sha).map((p) => (ruta) => {
    const now = p.changes.find((c) => c.path === ruta);
    if (now) return !['A', 'R', 'C'].includes(now.status);   // llega con este commit; si no (cambia o se borra), ya estaba
    if (p.changes.some((c) => c.oldPath === ruta)) return true;   // el commit lo mueve a otra ruta: estaba
    return staged.has(ruta);
  });
  if (!befores.length) return published((ruta) => staged.has(ruta));   // el primer commit de un repo: no hay antes, vale el índice
  if (befores.some((had) => lists.some(had))) return false;            // el veto: traía lista propia
  return befores.some((had) => had(PUBLISHED_MARK));
}

/**
 * ¿La máquina es del equipo? Lo dice su arnés INSTALADO, si trae el perfil. No sirve la regla del freno antes de publicar
 * tal cual: mira el perfil en su propia raíz, que acá es el clon del público que se commitea (sin perfil, por diseño).
 * El instalado se le pide a tycon-home.js en sus dos formas: la versión bajada (la carpeta propia del arnés) y el clon
 * (el lugar del arnés).
 */
function isTeamMachine(env) {
  if (!fs.existsSync(HOME_LIB)) throw new CouldNotLook('este árbol es la forma publicada del arnés y no trae scripts/setup/harness/tycon-home.js: sin él no sé dónde está el arnés instalado de esta máquina');
  const home = require(HOME_LIB);
  const places = [];
  try { places.push(home.ownPaths({ env }).harness); } catch (e) { throw new CouldNotLook(`no pude ubicar el arnés instalado de esta máquina (${e.message})`); }
  const placed = home.harnessDir(os.homedir());
  if (placed) places.push(placed);
  return places.some((dir) => hasProfile(dir));
}

/** El aviso de la lista atrasada, si lo hay (una línea). Sin red: un commit no sale a la red. Nunca cambia el veredicto. */
function staleListNote(guard, file, env, readFrom) {
  try {
    const f = guard.listFreshness(file, { env, readFrom });
    const t = guard.freshnessText(f);
    if (t.level !== 'warn') return [];
    // qué hacer lo dice el freno antes de publicar (`advice`: traerlo · mirarlo primero · subir lo propio), que es quien
    // midió: un «traé ese clon» fijo no sirve para un clon que está ADELANTE de su remoto
    const why = t.kind === 'ahead' ? 'Los demás, y la validación del pedido, miran con la lista que tiene el remoto'
      : 'Con una lista vieja se escapa un término que se sumó después, y frena lo que ya tiene su excepción';
    return [`⚠️  nombres nuevos: ${t.text}. ${why}: ${t.advice}.`];
  } catch (_) {
    return [];   // es un aviso: si no se puede medir, el veredicto es el mismo
  }
}

/**
 * La corrida en la forma publicada. TODO lo tocado sale tal cual: sin la clasificación del exportador, sin
 * transformaciones y sin tabla de reemplazos. Mira lo que el commit agrega, neto y archivo por archivo, y la ruta de un
 * archivo nuevo o renombrado; sólo nombres. La lista es la de la MÁQUINA (los lugares y la regla del freno antes de
 * publicar), nunca la del árbol que se commitea.
 * → { outcome: 'quiet' } | { published: true, outcome: 'no-list' | 'clean' | 'blocked', list, label, findings, files, notes }
 */
function publishedRun(args, repo, parents, afterTree) {
  // El pre-commit corre el freno una vez por fuente (el arnés y agent-skills, que en la copia son un solo repo): esta
  // corrida mira TODO lo tocado y la otra calla. Una línea por commit, cada hallazgo una vez.
  if (args.source !== 'arnes') return { outcome: 'quiet' };

  // qué se mira: lo que cambió contra TODOS los padres (en un merge, lo que no viene de ninguno)
  const changedIn = parents.map((p) => new Map(p.changes.map((c) => [c.path, c])));
  const looked = [];
  for (const c of parents[0].changes) {
    if (c.status === 'D') continue;
    if (!changedIn.every((m) => m.has(c.path) && m.get(c.path).status !== 'D')) continue;
    looked.push({ ruta: c.path, beforePaths: changedIn.map((m) => { const x = m.get(c.path); return x.status === 'A' ? null : (x.oldPath || c.path); }) });
  }
  if (!looked.length) return { outcome: 'quiet' };   // un commit que sólo borra (o vacío) no agrega nada

  // la lista de la máquina. `pushing` con la raíz de este repo descarta todo lugar que caiga ADENTRO de él: el último
  // lugar del freno es «el arnés desde el que corre», que acá es el propio árbol que se commitea.
  if (!fs.existsSync(PUSH_GUARD)) {
    throw new CouldNotLook(`este árbol es la forma publicada del arnés (trae ${PUBLISHED_MARK}) y no trae el freno antes de publicar `
      + '(scripts/hooks/public-push-guard.js), que es quien sabe dónde está la lista privada de esta máquina');
  }
  const guard = require(PUSH_GUARD);
  const env = process.env;
  let list;
  try {
    // la raíz, como la nombra el disco (`realNative`): el freno descarta por ruta lo que cae adentro de este árbol
    list = guard.resolveList(realNative(repo), env, { pushing: true, optional: true });
  } catch (e) {
    if (!(e instanceof guard.Blind)) throw e;
    // el motivo del freno no cita nada privado (ni un término, ni un pedazo de la lista, ni de la configuración)
    const blind = new CouldNotLook(`${String(e.message).replace('que se empuja', 'que se commitea')} (este árbol es la forma publicada del arnés: se mira con la `
      + 'lista privada de esta máquina. Si la declaración quedó vieja: harness.js config set paths.maintainers <clon de mantenimiento>)');
    blind.extra = { form: 'published', list: e.listSource || null };
    blind.notes = e.listFile ? staleListNote(guard, e.listFile, env, e.listReadFrom) : [];
    throw blind;
  }
  if (list.generic) {
    // ningún lugar da la lista. En una máquina del equipo se DICE (no es «miré y está limpio») y pasa: lo mira el freno
    // al empujar. Alguien de afuera con su copia no tiene lista por diseño: calla, como siempre.
    return isTeamMachine(env) ? { published: true, outcome: 'no-list', list: null, findings: [], files: 0, notes: [] } : { outcome: 'quiet' };
  }
  // los términos tal como están escritos (los pide el control de nombres pegados); el freno ya validó que la lista se lee
  let terms;
  // los que leyó el freno (de la rama principal remota del clon, o del disco); un freno viejo no los trae
  if (Array.isArray(list.termList)) terms = list.termList;
  else try { terms = JSON.parse(fs.readFileSync(list.file, 'utf8')).terminos; } catch (_) { terms = null; }
  if (!Array.isArray(terms)) throw new CouldNotLook(`la lista de ${list.label} no se puede leer (no es una lista válida)`);
  const det = list.cfg;

  // el después (el índice que git le pasa al hook) y un antes por padre; todo lo que se va a leer, en una sola lectura
  const after = new Map(afterTree().map((e) => [e.ruta, e]));
  const befores = parents.map((p) => new Map(commitTree(repo, p.sha).map((e) => [e.ruta, e])));
  const read = blobReader({ arnes: repo });
  const isFile = (e) => !!e && e.tipo === 'blob' && e.modo !== MODE_LINK;   // un enlace y un submódulo no son de este freno
  const wanted = new Set();
  for (const x of looked) {
    if (isFile(after.get(x.ruta))) wanted.add(after.get(x.ruta).obj);
    x.beforePaths.forEach((bp, i) => { const e = bp && befores[i].get(bp); if (isFile(e)) wanted.add(e.obj); });
  }
  if (wanted.size) exporter.leerObjetos({ dir: repo }, [...wanted]);
  // un binario no se mira (y no frena): no hay texto contra el cual comparar
  const textOf = (e) => {
    if (!isFile(e)) return null;
    const buf = read('arnes', e.obj);
    return detector.esBinario(buf) ? null : buf.toString('utf8');
  };

  const findings = [];
  let files = 0;
  for (const x of looked.sort((a, b) => byCode(a.ruta, b.ruta))) {
    // la ruta: la de antes descuenta (renombrar lo que ya traía el nombre en su ruta no frena)
    const inPath = namesIn([{ text: x.ruta }], det, terms, PATHS_LIST);
    const pathNet = inPath.length ? netNew(inPath, x.beforePaths.map((bp) => (bp ? namesIn([{ text: bp }], det, terms, PATHS_LIST) : []))) : [];
    // una ruta que trae un nombre ES lo hallado: no se imprime, tampoco al decir en qué línea está otro hallazgo
    const masked = inPath.length > 0;
    for (const f of pathNet) findings.push({ ...f, kind: 'path', source: 'arnes', ruta: x.ruta, masked });
    // el contenido, neto contra cada padre
    const text = textOf(after.get(x.ruta));
    if (text === null) continue;
    files++;
    const now = namesIn([{ text }], det, terms, x.ruta);
    if (!now.length) continue;
    const was = x.beforePaths.map((bp, i) => {
      const t = bp ? textOf(befores[i].get(bp)) : null;
      return t === null ? [] : namesIn([{ text: t }], det, terms, bp);
    });
    for (const f of netNew(now, was)) findings.push({ ...f, kind: 'name', source: 'arnes', ruta: x.ruta, masked });
  }

  const notes = [];
  // la variable cambia con qué lista se mira sin que nada más lo diga: como apagar el freno, se dice en cada commit
  if (list.source === 'env') notes.push('⚠️  nombres nuevos: se miró con la lista de TYCON_PUBLISH_DENYLIST, no con la que declara esta máquina — queda anotado.');
  notes.push(...staleListNote(guard, list.file, env, list.readFrom));
  return { published: true, outcome: findings.length ? 'blocked' : 'clean', list: list.source, label: list.label, findings, files, notes };
}

/** El mensaje de un freno en la forma publicada: dónde (archivo y línea) y la categoría; NUNCA el texto encontrado. */
function publishedReport(result) {
  const lines = new Map();
  for (const f of result.findings) {
    const glued = f.glued ? ' (pegado a otra palabra)' : '';
    const line = f.kind === 'path' ? `  (ruta) un archivo nuevo o renombrado, cuya ruta no se imprime  [${f.category}]${glued}`
      : `  ${f.masked ? 'un archivo cuya ruta no se imprime' : f.ruta}:${f.line}  [${f.category}${f.rule ? `, regla ${f.rule}` : ''}]${glued}`;
    lines.set(line, (lines.get(line) || 0) + 1);
  }
  const l = [`🛑 nombres reales nuevos en lo que se publica — el commit no se crea (${result.findings.length} hallazgo(s)):`, ''];
  for (const [line, n] of lines) l.push(n > 1 ? `${line}  ×${n}` : line);
  l.push('',
    'Este árbol es la forma publicada del arnés: todo lo que se commitea acá se publica.',
    result.list === 'env' ? 'Se miró con la lista de TYCON_PUBLISH_DENYLIST.' : `Se miró con la lista privada de esta máquina: ${result.label}.`,
    'El texto encontrado no se imprime: está en la línea que se nombra. De una ruta que no se imprime, `git status` dice',
    'cuáles son los archivos nuevos o renombrados.',
    '', 'Cómo salir, en este orden:',
    '  (a) Un nombre neutro: `acme` o «Cliente A» para un cliente, `example.com` para un dominio, «el dev» para una persona,',
    '      o un sujeto genérico («un cliente», «un servidor interno»). Que no conserve del real ni la inicial ni el rubro.',
    '  (b) Si es un freno falso —el texto no es un nombre real, o tiene que quedar—: una excepción con motivo en «permitidos»',
    '      de la lista privada, en su clon (nunca en este árbol), mergeada en su rama principal: se lee de ahí.',
    '  (c) TYCON_NEW_NAMES=0 apaga el freno para ese commit, y lo dice. El freno al empujar lo mira igual.',
    '', 'Guía: guides/maintaining/mirror-publishing.md §«El núcleo sin nombres».');
  return l.join('\n');
}

// ── la corrida ───────────────────────────────────────────────────────────────────────────────────────────────────
function run(args) {
  const source = args.source;
  const startDir = args.repo ? path.resolve(args.repo) : process.cwd();
  if (!fs.existsSync(startDir)) throw new CouldNotLook(`--repo ${startDir} no existe`);
  const repo = realOr(hookGit(startDir, ['rev-parse', '--show-toplevel']).trim());

  // 1 · qué cambia, contra cada padre
  let parents;   // [{ sha|null, changes }]
  let afterTree;
  if (args.mode === 'range') {
    const m = /^(.+?)(\.{2,3})(.+)$/.exec(args.range);
    if (!m) throw new CouldNotLook(`--range ${args.range}: tiene que ser <base>...<punta> o <base>..<punta>`);
    const rev = (ref) => {
      const r = isolated(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { tolerate: true });
      if (r.status !== 0) throw new CouldNotLook(`no encuentro el commit «${ref}» en ${repo}`);
      return r.stdout.trim();
    };
    const tip = rev(m[3]);
    const base = m[2] === '...' ? isolated(repo, ['merge-base', rev(m[1]), tip]).stdout.trim() : rev(m[1]);
    const commits = Number(isolated(repo, ['rev-list', '--count', `${base}..${tip}`]).stdout.trim());
    if (!commits) return { outcome: 'not-measured', message: `nombres: no medido: el rango no trae commits (${args.range}) — la red de esta ejecución es el termómetro nocturno` };
    parents = [{ sha: base, changes: parseChanges(isolated(repo, ['diff', '-M', '-z', '--name-status', base, tip]).stdout) }];
    afterTree = () => commitTree(repo, tip);
  } else {
    const head = spawnSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { windowsHide: true, cwd: repo, env: process.env, encoding: 'utf8' });
    const shas = head.status === 0 ? [head.stdout.trim()] : [null];
    const mergeFile = hookGit(repo, ['rev-parse', '--git-path', 'MERGE_HEAD']).trim();
    const mergeAbs = path.resolve(repo, mergeFile);
    if (shas[0] && fs.existsSync(mergeAbs)) shas.push(...fs.readFileSync(mergeAbs, 'utf8').split('\n').map((x) => x.trim()).filter(Boolean));
    parents = shas.map((sha) => ({ sha, changes: parseChanges(hookGit(repo, ['diff-index', '--cached', '-M', '-z', '--name-status', sha || EMPTY_TREE])) }));
    afterTree = () => indexTree(repo);
    // el árbol que ES la forma publicada se mira aparte, con la lista de la máquina. Se decide
    // ACÁ, antes del atajo «nada de lo tocado sale» del paso 2: ahí no hay exportador que saque `tasks/` o `specs/`, todo
    // lo que se commitea se publica. Sólo con lo preparado: `--range` es de la validación, que trae su configuración.
    if (isPublishedForm(repo, parents)) return publishedRun(args, repo, parents, afterTree);
  }
  // 2 · el repo de mantenimiento adelgazado (y el árbol que se arma con el público encima) no publica nada por copia
  const harnessDisk = source === 'arnes' || unifiedCheckout(repo) ? repo : otherRepo(source).dir;
  if (thinLayout(repo, parents[0].sha) || (harnessDisk !== repo && thinLayout(harnessDisk))) return { outcome: 'not-applicable' };
  // 3 · sin la lista de denegación ni el perfil del equipo no hay lista por diseño (un laboratorio, el público por rango)
  const lists = [CONFIG.denied, ...legacyOf(CONFIG.denied)];
  const inTree = configPathIn(new Map(afterTree().map((e) => [e.ruta, e])), CONFIG.denied);
  const profile = profileIn(harnessDisk);
  if (!profile && !inTree && !lists.some((r) => fs.existsSync(path.join(harnessDisk, r)))) return { outcome: 'quiet' };
  throw new CouldNotLook(`este árbol trae ${profile || CONFIG.denied} y no es la forma publicada ni el repo de mantenimiento adelgazado: no sé qué se publica de él`);
}

// ── los registros: conteos y huella, nunca un texto encontrado ───────────────────────────────────────────
// `extra`: en la forma publicada, `{ form: 'published', list }` — de qué lugar salió la lista (`maintainers`,
// `maintained`, `env`, `harness`; null si no hubo), nunca su contenido ni su ruta.
function record(args, { outcome, verdict, rule, files = 0, findings = [], ms = 0, extra = null }) {
  if (args.mode !== 'staged') return;   // el pull request y las repeticiones no son commits de una máquina
  if (args.preview) return;   // el aviso al escribir no es un commit: anotarlo contaría un freno que no frenó
  const counts = {};
  const other = {};
  for (const f of findings) {
    if (f.kind === 'name' || f.kind === 'path' || f.kind === 'exception') counts[f.category] = (counts[f.category] || 0) + 1;
    else other[f.kind] = (other[f.kind] || 0) + 1;
  }
  try {
    const dir = path.join(stateDirOf(os.homedir()));
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'new-names.jsonl'), `${JSON.stringify({
      ts: new Date().toISOString(), repo: args.source, mode: args.mode, files, findings: counts, other, blocked: verdict === 'bloqueo', outcome, ms, ...(extra || {}),
    })}\n`);
  } catch { /* medir nunca rompe el commit */ }
  const print = JSON.stringify([args.source, findings.map((f) => [f.kind, f.source || '', f.ruta || f.entry || '', f.line || 0, f.category || ''])]);
  try {
    require('../lib/guard-record.js').anotar({ freno: 'new-names', regla: rule, veredicto: verdict, cmd: print });
  } catch { /* es ayuda, no evidencia */ }
}

/** El cierre de una corrida en la forma publicada: los mismos códigos (0 pasa · 1 hallazgos), su línea en el registro. */
function finishPublished(args, result, t0) {
  const ms = Date.now() - t0;
  const extra = { form: 'published', list: result.list };
  const json = (outcome, blocked, more = {}) => { if (args.json) process.stdout.write(`${JSON.stringify({ outcome, blocked, ...more, ...extra, ms })}\n`); };
  if (result.outcome === 'no-list') {
    say('⚠️  nombres nuevos: esta máquina no tiene la lista privada: no miré los nombres de este commit; se miran al empujar. '
      + 'Si mantenés el arnés: harness.js config set paths.maintainers <clon de mantenimiento>');
    record(args, { outcome: 'no-list', verdict: 'paso', rule: 'no-list', ms, extra });
    json('no-list', false);
    return 0;
  }
  const blocked = result.findings.length > 0;
  // con la lista de la variable, un commit que pasa no pasó por la lista de la máquina: se anota como un escape
  const escaped = !blocked && result.list === 'env';
  record(args, {
    outcome: blocked ? 'blocked' : 'clean', verdict: blocked ? 'bloqueo' : escaped ? 'escape' : 'paso',
    rule: blocked ? 'new-name' : escaped ? 'list-from-env' : 'clean', files: result.files, findings: result.findings, ms, extra,
  });
  const counts = {};
  for (const f of result.findings) counts[f.category] = (counts[f.category] || 0) + 1;
  json(blocked ? 'blocked' : 'clean', blocked, { files: result.files, findings: counts });
  if (blocked) say(publishedReport(result));
  for (const note of result.notes) say(note);
  return blocked ? 1 : 0;
}

function main() {
  const t0 = Date.now();
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    say(`⛔ nombres nuevos: no pude mirar — ${e.message}`);
    return 2;
  }
  if (process.env.TYCON_NEW_NAMES === '0') {
    // (se decide antes de saber qué árbol es: la línea vale para el repo del equipo y para un clon del público)
    say('⚠️  nombres nuevos: APAGADO (TYCON_NEW_NAMES=0) — no se miró si entran nombres reales en lo que se publica. Lo que entre así queda para el control siguiente: el termómetro nocturno en el repo del equipo, el freno al empujar en un clon del público.');
    record(args, { outcome: 'disabled', verdict: 'escape', rule: 'disabled', ms: Date.now() - t0 });
    return 0;
  }
  let result;
  try {
    result = run(args);
  } catch (e) {
    const known = e instanceof CouldNotLook || e instanceof exporter.NoPudo || e instanceof detector.ErrorDeConfig;
    say(`⛔ nombres nuevos: no pude mirar — ${known ? e.message : (e && e.stack) || e}. No poder mirar no es verde: el commit no se crea.`);
    for (const note of (e && e.notes) || []) say(note);   // la forma publicada: la lista ilegible de un clon atrasado
    record(args, { outcome: 'could-not-look', verdict: 'bloqueo', rule: 'could-not-look', ms: Date.now() - t0, extra: (e && e.extra) || null });
    if (args.json) process.stdout.write(`${JSON.stringify({ outcome: 'could-not-look', blocked: true, ms: Date.now() - t0 })}\n`);
    return 2;
  }
  if (result.published) return finishPublished(args, result, t0);
  if (result.outcome === 'not-measured') {
    say(`${azure() ? '##vso[task.logissue type=warning]' : '⚠️  '}${result.message}`);
    if (args.json) process.stdout.write(`${JSON.stringify({ outcome: 'not-measured', blocked: false, ms: Date.now() - t0 })}\n`);
    return 0;
  }
  if (result.outcome === 'quiet') {
    if (args.json) process.stdout.write(`${JSON.stringify({ outcome: 'quiet', blocked: false, ms: Date.now() - t0 })}\n`);
    return 0;
  }
  if (result.outcome === 'not-applicable') {
    say('nombres nuevos: no aplica en el repo de mantenimiento adelgazado: lo que se publica se mira en el repo público.');
    if (args.json) process.stdout.write(`${JSON.stringify({ outcome: 'not-applicable', blocked: false, ms: Date.now() - t0 })}\n`);
    return 0;
  }
  // run() no devuelve otra cosa: lo que no reconoce no es verde
  say(`⛔ nombres nuevos: no pude mirar — resultado desconocido (${result.outcome})`);
  return 2;
}

if (require.main === module) process.exitCode = main();

module.exports = {
  parseArgs, netNew, parseChanges, reglaQueSeDice, nombresPegados, thinLayout, thinMarkOnDisk,
  // las dos preguntas del modo de la forma publicada, para poder hacerlas sueltas en las pruebas
  isPublishedForm, isTeamMachine,
  // el freno de nombres en castellano (spanish-names.js) y la capa del instalador leen los repos con lo mismo
  CouldNotLook, CONFIG, legacyPathsOf, configPathIn, isConfigPath, SOURCES, EMPTY_TREE, hookGit, isolated, indexTree, commitTree, otherRepo, blobReader,
  parseJson, realOr,
  // el repo unido, partido por ruta (lo reusa spanish-names.js)
  sourceOfPath, splitTree, unifiedCheckout,
};
