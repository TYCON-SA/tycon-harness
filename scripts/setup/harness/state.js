'use strict';
// state.js — el estado del mecanismo de instalación: ~/.tycon/state/harness-state.json.
//
// Lo que guarda: `schema`, `mode` (managed | developer), `tree` (a qué apunta el enlace), `sources` (una lista: en los
// repos internos son dos —`harness` y `agent_skills`—, en el repo único es una), `channel`, `version`, `managed`
// (las piezas que el aplicador escribió), `hold` (la retención de un rollback), `notice` (el
// aviso pendiente que imprime el hook síncrono), `last_fetch` / `last_apply` / `last_health`, `failed` y `bootstrap` (la
// copia fija de arranque y sus sha256).
//
// También aditivo: `registry_check` (`at`, y `pending`, `problem` o `skipped` si los hubo): cuándo el arranque comparó
// por última vez lo instalado con lo declarado y qué encontró (health.js#registryCheck).
// También aditivos: `api_limited_until` (hasta qué hora —ISO— el arranque no le pide nada a la
// API de GitHub porque contestó su tope) y `api_limited_notice` (la espera de la que ya se avisó: el aviso sale una vez).
// Y `token_expired_notice` (cuándo se avisó que el permiso de GitHub guardado venció y el repo público se
// leyó sin él: el aviso sale una vez mientras siga ese permiso; release.js la borra cuando el permiso sirve o ya no está).
//
// El Node propio del arnés tiene su registro APARTE, en `harness/harness-node.json` (`harnessNodeFile`):
// el último intento (`last_try`), la última falla (`last_failure: { at, reason }`), la versión que no arranca en la máquina
// (`incompatible`) y la anterior que se guarda (`previous`). Lo escribe harness-node.js desde `runApplierOnly`, que corre
// dentro de comandos que ya tienen este estado en memoria y lo escriben después: en este archivo se perdería (mismo
// motivo que update-failures.json).
//
// Más campos ADITIVOS, sin subir el `schema`: `source` (`internal` | `public`: de dónde
// instala la máquina), `sources[].kind` (`tree` | `layer`: el árbol o la capa que se apila encima) y `sources[].reference`
// (sólo en una capa: el clon interno de la persona, si existe; el clon de lectura del mecanismo va en su `dir`). Las
// fuentes se llaman `harness` (el árbol) e `internal` (la capa); la ref de vuelta de la capa sale de la regla de
// siempre (`refs/tycon/previous/<name>`, sources.js). Además `layer` (`manifest`, `version`, `at`, `minimum`,
// `lag_hours`), `migration` (`tree_before`, `journal`) y `migration_hold` (`at`, `reason`): no reusan `tree_before` ni
// `hold`. Un estado sin nada de esto se lee como `source: internal` sin capa; una fuente sin
// `kind` es el árbol (`kindOf`). Leer no escribe: los campos se completan en memoria.
//
// Las dos reglas que importan:
//   · Un estado ILEGIBLE no es «no instalado» (misma regla que la configuración): `read` distingue `missing`
//     (sin archivo: «no instalado», 3) de `broken` / `unsupported_schema` / `tree_missing` (algo está y no sirve: 2, con
//     el motivo). Nunca tira: devuelve `{ status, state, reason }`.
//   · Se escribe ATÓMICO (temporal + rename, tres reintentos ante EPERM/EACCES: Windows reserva el archivo mientras un
//     antivirus lo mira) y SIEMPRE dentro del candado (lock.js), releyendo adentro: dos sesiones nunca se pisan.
//
// Funciones puras respecto del HOME: reciben `home`; sólo `os.homedir()` como valor por defecto.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { stateDir } = require('./tycon-home.js');   // la ruta del estado la sabe una sola pieza

const SCHEMA = 1;
const FILE_NAME = 'harness-state.json';
// de dónde instala la máquina, qué es cada fuente y cómo se llaman las dos
const SOURCE_VALUES = Object.freeze(['internal', 'public']);
// `release` es la versión BAJADA como archivos (sin git), al lado de `tree` (el clon). Una máquina
// con un clon no cambia nada: la forma la decide `isRelease`, y cada comando bifurca al principio.
const KINDS = Object.freeze(['tree', 'layer', 'release']);
const TREE_SOURCE = 'harness';
const LAYER_SOURCE = 'internal';
// los campos aditivos que un estado anterior no trae, y con qué se leen
// `team`: la capa del equipo apilada sobre la versión bajada — `{ repo, ref, commit, tree, etag, name,
// files, applied_at }` o null (una máquina sin capa). Aditivo: ni una sección en config.json ni un
// `kind` nuevo en sources[].
const ADDED_FIELDS = Object.freeze({ source: 'internal', layer: null, migration: null, migration_hold: null, team: null });

/** Dónde vive cada cosa: el estado, la carpeta del mecanismo (candado, registro, copia fija). */
function paths(home = os.homedir()) {
  const dir = stateDir(home);
  const harnessDir = path.join(dir, 'harness');
  return {
    dir,
    file: path.join(dir, FILE_NAME),
    harnessDir,
    lockDir: path.join(harnessDir, 'harness.lock'),
    // desde cuándo y por qué el arranque no pudo actualizar; lo escribe el que NO pudo
    // (también el que encontró el candado tomado, sin tomarlo) y lo borra una actualización sana
    failuresFile: path.join(harnessDir, 'update-failures.json'),
    // el registro del Node propio del arnés (lo escribe harness-node.js)
    harnessNodeFile: path.join(harnessDir, 'harness-node.json'),
    log: path.join(harnessDir, 'startup.log'),
    bootstrapDir: harnessDir,
    // los clones de lectura del mecanismo, uno por fuente `layer` (`sources/<nombre>`, --bare), y
    // el manifiesto de la capa apilada
    sourcesDir: path.join(harnessDir, 'sources'),
    layerManifest: path.join(harnessDir, 'layer.json'),
  };
}

/** El estado completo con los valores de arranque. `version`, si viene, ya derivada por quien instala. */
function defaults({ tree, sources, mode = 'managed', channel = 'stable', version = null, source = ADDED_FIELDS.source } = {}) {
  return {
    schema: SCHEMA,
    mode,
    source,
    tree: tree || null,
    tree_before: null,
    sources: Array.isArray(sources) ? sources.map((s) => Object.assign({ previous: null }, s)) : [],
    channel,
    version: Object.assign({ number: null, installed_at: new Date().toISOString() }, version || {}),
    managed: [],
    hold: null,
    layer: null,
    migration: null,
    migration_hold: null,
    team: null,
    notice: null,
    last_fetch: null,
    last_apply: null,
    last_health: null,
    failed: null,
    api_limited_until: null,
    api_limited_notice: null,
    token_expired_notice: null,
    bootstrap: { version: null, sha256: {} },
    // desde cuándo está instalada la máquina y si era nueva; lo llena quien crea el estado (firstInstall)
    first_install: null,
  };
}

// los rastros de que el pipeline ya corrió en esta máquina. El instalador no crea ninguno. Lo que no se
// puede mirar cuenta como rastro: «no pude leer» nunca es «instalación nueva».
const seen = (fn) => { try { return fn(); } catch (e) { return e.code !== 'ENOENT'; } };
const PRIOR_USE = Object.freeze([
  (dir) => seen(() => fs.readdirSync(path.join(dir, 'timing-history')).length > 0),
  (dir) => seen(() => Boolean(fs.statSync(path.join(dir, 'gates.log')))),
  (dir) => seen(() => Boolean(fs.statSync(path.join(dir, 'advisor-runs')))),
]);

/**
 * La primera instalación de la máquina: `{ at, version, fresh }`, para el estado que se crea de cero.
 * `fresh` es falso si la carpeta del estado ya tenía rastros de uso del pipeline: el arnés corrió acá antes y se
 * reinstaló sin estado, así que «sin corridas cerradas» no querría decir «primera historia».
 */
function firstInstall(home, version) {
  const dir = stateDir(home);
  return { at: new Date().toISOString(), version: version || null, fresh: !PRIOR_USE.some((used) => used(dir)) };
}

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Qué es una fuente: `tree` o `layer`. Una fuente sin `kind` es el árbol. */
function kindOf(source) { return (source && source.kind) || 'tree'; }
/** Las fuentes que son capa (ninguna en un estado sin capa, ni en una máquina de afuera). */
function layerSources(state) { return (state && Array.isArray(state.sources) ? state.sources : []).filter((s) => kindOf(s) === 'layer'); }
/** La fuente `release`, o null: una instalación de versión bajada tiene exactamente una. */
function releaseSource(state) { return (state && Array.isArray(state.sources) ? state.sources : []).find((s) => kindOf(s) === 'release') || null; }
/** ¿La máquina instaló una versión bajada (sin git)? Si no, es un clon: todo sigue como hoy. */
function isRelease(state) { return releaseSource(state) !== null; }

/** El motivo por el que los campos aditivos no sirven, o null. Un valor inventado es un estado roto, no el default. */
function addedFieldsProblem(state) {
  if (state.source !== undefined && !SOURCE_VALUES.includes(state.source)) {
    return `«source» vale ${JSON.stringify(state.source)}; tiene que ser ${SOURCE_VALUES.join(' o ')}`;
  }
  for (const k of ['layer', 'migration', 'migration_hold', 'team']) {
    if (state[k] !== undefined && state[k] !== null && !isObject(state[k])) return `«${k}» tiene que ser un objeto o null (vale ${JSON.stringify(state[k])})`;
  }
  for (const s of state.sources) {
    const name = isObject(s) && s.name ? `«${s.name}»` : 'sin nombre';
    if (isObject(s) && s.kind !== undefined && !KINDS.includes(s.kind)) return `la fuente ${name} tiene «kind» ${JSON.stringify(s.kind)}; tiene que ser ${KINDS.join(' o ')}`;
    if (isObject(s) && s.reference !== undefined && kindOf(s) !== 'layer') return `la fuente ${name} trae «reference» y no es una capa: el clon de la persona va sólo en una fuente layer`;
  }
  return null;
}

/**
 * Lee el estado sin tirar.
 * @returns {{ status: 'ok'|'missing'|'broken'|'unsupported_schema'|'tree_missing', state: object|null, reason: string|null, file: string }}
 */
function read(home = os.homedir()) {
  const { file } = paths(home);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') return { status: 'missing', state: null, reason: null, file };
    return { status: 'broken', state: null, reason: `no se pudo leer (${(e && e.code) || e.message})`, file };
  }
  let state;
  try {
    state = JSON.parse(text.replace(/^﻿/, ''));
  } catch (e) {
    return { status: 'broken', state: null, reason: `JSON ilegible (${e.message})`, file };
  }
  if (!isObject(state)) return { status: 'broken', state: null, reason: 'el contenido tiene que ser un objeto JSON', file };
  if (!Number.isInteger(state.schema) || state.schema < 1) {
    return { status: 'broken', state, reason: `sin «schema» entero (vale ${JSON.stringify(state.schema)})`, file };
  }
  if (state.schema > SCHEMA) {
    return { status: 'unsupported_schema', state, reason: `schema ${state.schema} es más nuevo que el ${SCHEMA} que este programa conoce: actualizá el arnés`, file };
  }
  if (typeof state.tree !== 'string' || !state.tree) {
    return { status: 'broken', state, reason: 'sin «tree» (a qué clon apunta el enlace)', file };
  }
  if (!fs.existsSync(state.tree)) {
    return { status: 'tree_missing', state, reason: `el árbol ${state.tree} no existe`, file };
  }
  if (!Array.isArray(state.sources)) return { status: 'broken', state, reason: '«sources» tiene que ser una lista', file };
  const problem = addedFieldsProblem(state);
  if (problem) return { status: 'broken', state, reason: problem, file };
  // un estado sin esos campos se lee como `source: internal` sin capa: en memoria, sin escribir
  for (const [k, v] of Object.entries(ADDED_FIELDS)) if (state[k] === undefined) state[k] = v;
  return { status: 'ok', state, reason: null, file };
}

const nap = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (_) { /* sin SharedArrayBuffer: sin espera */ } };

/**
 * Escribe un archivo atómico: temporal al lado + rename. Tres reintentos ante EPERM/EACCES (Windows, mientras otro
 * proceso tiene el archivo abierto). Devuelve la ruta escrita; tira si no pudo.
 */
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  fs.writeFileSync(tmp, text, 'utf8');
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return file;
    } catch (e) {
      lastError = e;
      if (!(e && (e.code === 'EPERM' || e.code === 'EACCES')) || attempt === 3) break;
      nap(50 * attempt);
    }
  }
  try { fs.rmSync(tmp, { force: true }); } catch (_) { /* el temporal ya no está */ }
  throw lastError;
}

/** El JSON de `file`, o `fallback` si no está o no se puede leer: no distingue los dos casos y no dice nada. */
function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}

// La guarda del candado la instala `lock.js` al cargarse (este archivo no lo carga: `lock.js` carga éste, y la copia
// fija del programa lleva cada módulo después de los que pide). Quien tomó el candado ya cargó `lock.js`.
let writeGuard = null;
function setWriteGuard(fn) { writeGuard = typeof fn === 'function' ? fn : null; }

/**
 * Escribe el estado (atómico). Sólo dentro de `lock.withLock`: ésa es la regla, no la impone este archivo. Lo que sí
 * mira: si este proceso tomó el candado y otro se lo pisó mientras estaba detenido, tira `TYCON_LOCK_LOST` y no escribe.
 */
function write(home, state) {
  if (writeGuard) writeGuard(home);
  const { file } = paths(home);
  const out = Object.assign({}, state, { schema: Number.isInteger(state.schema) ? state.schema : SCHEMA });
  return writeAtomic(file, `${JSON.stringify(out, null, 2)}\n`);
}

/**
 * El mensaje y el código de salida que un comando usa cuando el estado no sirve.
 * @param {string|{status:string, reason?:string, file?:string}} status — el `status` o el resultado entero de `read`
 */
function fail(status, extra = {}) {
  const r = typeof status === 'string' ? Object.assign({ status }, extra) : status;
  const file = r.file || paths(extra.home || os.homedir()).file;
  const why = r.reason ? `: ${r.reason}` : '';
  switch (r.status) {
    case 'missing':
      return { code: 3, line: 'harness.js: no instalado: harness.js install (primera instalación desde un clon)' };
    case 'unsupported_schema':
      return { code: 2, line: `harness.js: el estado ${file} es de una versión más nueva${why}` };
    case 'tree_missing':
      return { code: 2, line: `harness.js: el estado ${file} apunta a un árbol que no está${why} (link --managed, o install desde otro clon)` };
    case 'broken':
      return { code: 2, line: `harness.js: el estado ${file} no se puede leer${why} — un estado ilegible no se lee como «sin instalar»: arreglalo, o borralo y volvé a correr install` };
    default:
      return { code: 0, line: '' };
  }
}

module.exports = {
  SCHEMA, FILE_NAME, SOURCE_VALUES, KINDS, TREE_SOURCE, LAYER_SOURCE,
  paths, defaults, firstInstall, read, write, writeAtomic, readJson, fail, kindOf, layerSources, releaseSource, isRelease,
  setWriteGuard,
};
