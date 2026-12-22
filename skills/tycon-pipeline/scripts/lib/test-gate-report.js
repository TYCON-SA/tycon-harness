#!/usr/bin/env node
'use strict';
/**
 * test-gate-report.js — el informe de test-gate.sh: lee lo que dejó el corredor de pruebas y escribe
 * `.advisors/tests-result.json`.
 *
 * POR QUÉ ESTÁ EN NODE
 * Corre en Node porque `python3` no es requisito del arnés en Windows (Node sí): sin él, el gate corre la suite
 * y no deja artefacto, y la matriz de cierre marca todo NOT-RUN con la suite en verde. El artefacto, la copia que
 * viaja y la línea de gates.log son los mismos. La prueba (tests/test-gate-report.test.js) compara la salida contra
 * una referencia fijada sobre las mismas entradas, guardadas en tests/fixtures/test-gate-report/.
 *
 * Tampoco depende de `timeout` ni de `realpath` (en un Git Bash pueden faltar): el tiempo máximo de cada `git` lo
 * pone spawnSync y la ruta real la resuelve `rutaReal()`, que hace lo que `os.path.realpath` de Python —resuelve lo que
 * existe y deja el resto como está—.
 *
 * Uso (argumentos posicionales; los últimos son opcionales):
 *   node test-gate-report.js <runner> <repo> <repo_run> <results_dir> <out_file> <suite_exit> <story_id> <cov_min>
 *        <ts> [test_project_count] [scope] [scope_source] [declared_new] [code_state_json] [base_ref] [base_json]
 *
 * Exit 0 aunque falte algo: cada problema queda DICHO en el artefacto (totals_error, parse_error,
 * no_cross_check, touched_no_cross_check). Sale ≠0 sólo si no pudo escribir el artefacto, y test-gate.sh lo avisa.
 *
 * El formato del JSON sigue la semántica de Python, y estas reglas lo mantienen idéntico:
 *   - `dict.get(k, def)` devuelve el default sólo si la clave FALTA; un null presente queda null (`get()`).
 *   - el redondeo a un decimal es el de Python: el más cercano al valor exacto, y en un empate exacto (x,25 · x,75)
 *     el par (`redondear1()`);
 *   - el glob recursivo no entra a carpetas ocultas ni toma archivos ocultos (`buscarArchivos()`);
 *   - `cls.iter("line")` cuenta TODAS las `<line>` de la clase, también las de `<methods>` (`descendientes()`);
 *   - `max()` se queda con el primero salvo que el segundo sea mayor (`pyMax()`).
 */
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const os = require('os');
const path = require('path');
const { stateDir: stateDirOf } = require('./state-dir.js');   // la carpeta del estado, de una sola pieza
const { spawnSync } = require('child_process');
const { readLcov } = require('./node-coverage.js');   // el lcov del corredor de suites.json

const codeFiles = require('./code-files.js');
/** ¿Archivo fuente que cuenta para la cobertura de los archivos nuevos? */
function isCodeFile(f, { extra } = {}) {
  const ex = extra !== undefined ? extra : require('./stack-config.js').orgExtra();
  return codeFiles.isSource(f, { extra: ex });
}
const isTestFile = codeFiles.isTestFile;

/**
 * La cobertura de una herramienta de lib/test-runners.js, a la forma del lcov: `{ ok, map, unresolved, reason }`. Sin
 * cobertura declarada, sin el archivo, o con pytest corrido sin pytest-cov, `ok: false` con el motivo.
 */
function coberturaGenerica(def, { repoRun, resultsDir }) {
  const sinCov = path.join(resultsDir, 'sin-cobertura.txt');
  if (existe(sinCov)) return { ok: false, reason: `sin cobertura: ${fs.readFileSync(sinCov, 'utf8').trim()}` };
  const cov = def.coverage;
  if (!cov) return { ok: false, reason: def.noCoverageReason || `${def.name} no declara cobertura` };
  const archivos = reportesDe(cov, { repoRun, resultsDir });
  if (!archivos.length) return { ok: false, reason: `${def.name} no dejó reporte de cobertura (${cov.path})${cov.optional ? ': el proyecto no tiene el plugin que la mide' : ''}` };
  const lectores = require('./coverage-readers.js');
  const leer = {
    cobertura: (f) => lectores.readCobertura(f, { projectDir: repoRun }),
    jacoco: (f) => lectores.readJacoco(f, { projectDir: repoRun }),
    'go-cover': (f) => lectores.readGoCover(f, { projectDir: repoRun }),
    lcov: (f) => readLcov(f, { base: repoRun, within: repoRun, label: path.basename(f), realpath: (p) => rutaReal(p).split('\\').join('/') }),
  }[cov.format];
  if (!leer) return { ok: false, reason: `cobertura en formato ${cov.format}: esta puerta todavía no la lee` };
  const map = new Map(); const unresolved = [];
  for (const f of archivos) {
    const r = leer(f);
    if (!r.ok) return { ok: false, reason: r.reason };
    for (const [ruta, lineas] of r.map) {
      // la misma forma que la búsqueda de lo tocado (coverageKey): los lectores dan la ruta del sistema, «C:\…» en Windows
      const clave = coverageKey(ruta);
      if (!map.has(clave)) map.set(clave, new Map());
      for (const [n, h] of lineas) map.get(clave).set(n, (map.get(clave).get(n) || 0) + (Number(h) || 0));
    }
    for (const u of r.unresolved || []) if (!unresolved.includes(u)) unresolved.push(u);
  }
  return { ok: true, map, unresolved, sourceUnreadable: [] };
}

/**
 * Los archivos de un reporte o de una cobertura: una ruta fija, o un patrón con `*` / `**` relativo a la carpeta de la
 * corrida de la herramienta. Con `writtenDuringRun`, sólo los escritos después de la marca de inicio (Karma escribe
 * donde su configuración diga; un reporte viejo de otra corrida no cuenta).
 */
function reportesDe(def, { repoRun, resultsDir }) {
  if (!def || typeof def.path !== 'string') return [];
  const patrones = [def.path, def.alt].filter((p) => typeof p === 'string' && p);
  const inicio = (() => { try { return fs.statSync(path.join(resultsDir, '.inicio')).mtimeMs; } catch (_) { return 0; } })();
  const out = new Set();
  for (const pat of patrones) {
    const abs = path.isAbsolute(pat) ? pat : path.join(repoRun, pat);
    if (!/[*]/.test(abs)) {
      // una ruta fija también: un jacoco.xml de otra corrida que ésta no reescribió no es de ésta
      if (existe(abs) && (!def.writtenDuringRun || fs.statSync(abs).mtimeMs >= inicio)) out.add(abs);
      continue;
    }
    const base = abs.slice(0, abs.search(/[^/\\]*[*]/));
    const rel = abs.slice(base.length).split('\\').join('/');
    // `**/` = cualquier cantidad de carpetas (también ninguna); `*` = cualquier cosa dentro de un nombre
    const cuerpo = rel.split('**/').map((parte) => parte.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('(?:.*/)?');
    const re = new RegExp(`^${cuerpo}$`);
    for (const f of buscarArchivos(base, () => true)) {
      const relF = path.relative(base, f).split('\\').join('/');
      if (/(^|\/)node_modules\//.test(relF)) continue;
      if (re.test(relF) && (!def.writtenDuringRun || fs.statSync(f).mtimeMs >= inicio)) out.add(f);
    }
  }
  return [...out].sort();
}
const OBS_HASTA = '2026-10-06';
const COVERAGE_DEFAULT = 75;

/**
 * El umbral de cobertura y de dónde salió. El piso es `coverage.min_touched_lines_pct` de la organización
 * (team-repos.json del árbol del arnés, leído con scripts/lib/team-repos.js), o 75 sin él. `TYCON_COVERAGE_MIN` de la
 * máquina (test-gate.sh lo pasa como <cov_min>) sólo lo sube: uno menor, desde la fecha de corte de la lista única de
 * interruptores, no se usa; antes, se usa con aviso y un renglón COVERAGE_BELOW_FLOOR por sesión y día. Un valor que no
 * sirve no se usa, y el motivo queda en `problems`. `opciones.today`: la fecha de hoy, para las pruebas.
 * `{ threshold, source: 'maquina' | 'organizacion' | 'por_defecto', problems }`.
 */
function resolverUmbral(covMinTxt, env = process.env, homeDir = os.homedir(), { today = new Date() } = {}) {
  const problems = [];
  const piso = umbralDeLaOrganizacion(env, homeDir, problems);
  const crudo = covMinTxt === undefined || covMinTxt === null ? '' : String(covMinTxt).trim();
  if (!crudo) return { ...piso, problems };
  const n = Number(crudo);
  if (!(Number.isFinite(n) && n > 0 && n <= 100)) {
    problems.push(`TYCON_COVERAGE_MIN: tiene que ser un porcentaje de 1 a 100 (es ${JSON.stringify(crudo).slice(0, 40)}); no se usa`);
    return { ...piso, problems };
  }
  if (n >= piso.threshold) return { threshold: n, source: 'maquina', problems };
  const de = piso.source === 'organizacion' ? 'el de la organización' : 'el de fábrica';
  const debajoDe = piso.source === 'organizacion' ? 'del de la organización' : 'del de fábrica';
  const ES = require('./controls-off.js').listaDeInterruptores();
  if (ES.antesDelCorte('TYCON_COVERAGE_MIN', today)) {
    problems.push(`TYCON_COVERAGE_MIN=${n} baja el umbral por debajo ${debajoDe} (${piso.threshold}): desde ${ES.corteDe('TYCON_COVERAGE_MIN')} la máquina no baja el umbral y se usa ${piso.threshold}`);
    ES.anotarEscape({ home: homeDir, sessionId: ES.sesionDe(env), kind: 'COVERAGE_BELOW_FLOOR', variable: 'TYCON_COVERAGE_MIN', unaVez: 'TYCON_COVERAGE_MIN',
      ahora: today instanceof Date ? today : new Date(today), valor: n, piso: piso.threshold });
    return { threshold: n, source: 'maquina', problems };
  }
  problems.push(`TYCON_COVERAGE_MIN=${n} es menor que ${de} (${piso.threshold}): la máquina sólo sube el umbral; no se usa`);
  return { ...piso, problems };
}

/** El umbral de la organización, o el de fábrica: `{ threshold, source }`. Lo que no se pudo leer va a `problems`. */
function umbralDeLaOrganizacion(env, homeDir, problems) {
  try {
    const tree = require('./harness-path.js').rutaArnesHook({ env, home: homeDir }).dir;
    const file = tree ? path.join(tree, 'team-repos.json') : null;
    const reader = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'team-repos.js');
    if (file && fs.existsSync(file) && fs.existsSync(reader)) {
      const r = require(reader).parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
      const sec = r.sectionProblems && r.sectionProblems.coverage;
      if (!r.ok) problems.push(`${file}: no se pudo usar (${r.problems.map((p) => `${p.path || '(archivo)'}: ${p.message}`).join('; ').slice(0, 200)})`);
      else if (sec && sec.length) problems.push(`${sec[0].path}: ${sec[0].message}; no se usa`);
      else if (r.data && r.data.coverage && Number.isInteger(r.data.coverage.min_touched_lines_pct)) {
        return { threshold: r.data.coverage.min_touched_lines_pct, source: 'organizacion' };
      }
    }
  } catch (e) {
    problems.push(`no pude leer el umbral de la organización (${e && e.message ? e.message : e})`);
  }
  return { threshold: COVERAGE_DEFAULT, source: 'por_defecto' };
}

// ── utilidades con la semántica de Python ────────────────────────────────────────────────────────────────────

const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const get = (o, k, def) => (esObjeto(o) && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : def);
const pyMax = (a, b) => (b > a ? b : a);
// `str.splitlines()`: corta en \n, \r\n, \r y los demás separadores de línea de Unicode.
const SPLITLINES = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/;
const splitlines = (s) => { const p = String(s).split(SPLITLINES); if (p.length && p[p.length - 1] === '') p.pop(); return p; };
const pyStrip = (s) => String(s).replace(/^[\s\x1c-\x1f\x85]+|[\s\x1c-\x1f\x85]+$/g, '');
const ordenar = (arr) => arr.slice().sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** round(x, 1) de Python: el decimal más cercano al valor EXACTO del double; en un empate exacto, el par. */
function redondear1(x) {
  if (!Number.isFinite(x)) return x;
  const cuartos = x * 4; // exacto en binario
  if (Number.isInteger(cuartos) && Math.abs(cuartos) % 2 === 1) {
    // |x| termina en ,25 o ,75 exactos: empate entre dos décimos, y Python se queda con el de cifra par (,2 u ,8)
    const entero = Math.trunc(Math.abs(x));
    const v = Number(`${entero}.${Math.abs(x) - entero === 0.25 ? 2 : 8}`);
    return x < 0 ? -v : v;
  }
  return Number(x.toFixed(1));
}

/** int() de Python sobre lo que puede venir en un JSON o un atributo; lanza como Python si no se puede. */
/** El filtro de la corrida, de `TYCON_TEST_GATE_FILTER` (el JSON de lib/touched-filter.js), o null sin filtro. */
function leerFiltro(txt) {
  if (!txt) return null;
  try {
    const j = JSON.parse(txt);
    if (!j || j.mode !== 'filtered') return null;
    return { files: Array.isArray(j.files) ? j.files : [], ...(Array.isArray(j.classes) ? { classes: j.classes } : {}), describe: j.describe || null };
  } catch (_) { return null; }
}

function pyInt(v) {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') {
    if (Number.isNaN(v)) throw new Error('cannot convert float NaN to integer');
    if (!Number.isFinite(v)) throw new Error('cannot convert float infinity to integer');
    return Math.trunc(v);
  }
  if (typeof v === 'string') {
    const t = pyStrip(v).replace(/_/g, '');
    if (/^[+-]?\d+$/.test(t)) return parseInt(t, 10);
    const e = new Error(`invalid literal for int() with base 10: '${v}'`); e.valueError = true; throw e;
  }
  const e = new TypeError(`int() argument must be a string, a bytes-like object or a real number, not '${v === null ? 'NoneType' : typeof v}'`);
  e.typeError = true; throw e;
}

/** float() de Python sobre un atributo de texto. */
function pyFloat(v) {
  const t = pyStrip(String(v)).replace(/_/g, '');
  if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return Number(t);
  if (/^[+-]?nan$/i.test(t)) return NaN;
  if (/^[+-]?inf(inity)?$/i.test(t)) return t.startsWith('-') ? -Infinity : Infinity;
  throw new Error(`could not convert string to float: '${v}'`);
}

/** len() de Python: un null presente no tiene largo. */
function pyLen(v) {
  if (Array.isArray(v) || typeof v === 'string') return v.length;
  if (esObjeto(v)) return Object.keys(v).length;
  throw new TypeError(`object of type '${v === null ? 'NoneType' : typeof v}' has no len()`);
}

const leerJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const esArchivo = (f) => { try { return fs.statSync(f).isFile(); } catch (_) { return false; } };
const existe = (f) => { try { fs.statSync(f); return true; } catch (_) { return false; } };

/**
 * La ruta real, como `os.path.realpath` de Python: absoluta, con los enlaces resueltos en la parte que existe y el
 * resto tal cual. Es el reemplazo propio del comando `realpath`, que en un Git Bash puede faltar.
 */
function rutaReal(p) {
  let abs = path.resolve(p);
  const resto = [];
  const real = process.platform === 'win32' ? fs.realpathSync.native : fs.realpathSync;
  for (;;) {
    try {
      const base = real(abs);
      return resto.length ? path.join(base, ...resto) : base;
    } catch (_) {
      const arriba = path.dirname(abs);
      if (arriba === abs) return path.resolve(p);
      resto.unshift(path.basename(abs));
      abs = arriba;
    }
  }
}

/**
 * La forma en que se comparan las rutas de la cobertura con las líneas tocadas: real y con «/». Las claves del reporte y
 * la búsqueda pasan por esta misma función; en Windows los lectores dan «C:\…» y la búsqueda «C:/…», y sin pasar las dos
 * por acá ningún archivo tocado cruzaba.
 */
function coverageKey(p) {
  try { return rutaReal(p).split('\\').join('/'); } catch (_) { return String(p).split('\\').join('/'); }
}

/**
 * glob.glob(os.path.join(dir, "**", nombre), recursive=True): el archivo en `dir` y en cualquier subcarpeta, sin
 * entrar a las carpetas ocultas ni tomar archivos ocultos. `coincide(nombre)` decide el nombre del archivo.
 */
/**
 * Los totales de uno o más TRX de vstest (`dotnet test --logger trx` o `vstest.console /Logger:trx`): la suma de sus
 * `Counters`. `{ total, passed, failed, executed }`. La usan la rama de .NET y la de una herramienta con reporte `trx`.
 */
// Lo que no corrió: la salteada, y lo que vstest no llegó a correr (no se pudo, quedó pendiente o se cortó).
const NO_CORRIO = new Set(['NotExecuted', 'NotRunnable', 'Pending', 'Disconnected']);
function contarTrx(archivos, sinResumen = []) {
  const tot = { total: 0, passed: 0, failed: 0, executed: 0 };
  // Las salteadas salen de cada resultado, no del resumen: con xUnit, una salteada (`outcome="NotExecuted"`) no suma en
  // el `notExecuted` ni en el `total` del resumen, y una corrida con 17 salteadas se leía «353 de 353». Cada una con su
  // motivo (el `Message` de su `ErrorInfo`, o su salida).
  const salteadas = [];
  let resultados = 0;
  for (const tf of archivos) {
    const t = leerXml(fs.readFileSync(tf, 'utf8'));
    // `{ns}` de la raíz, como en ElementTree de Python: `.//x:Counters` con el espacio de nombres de la raíz
    const ns = t.tag.split('}')[0].replace(/^\{+|\{+$/g, '');
    const buscado = `{${ns}}Counters`;
    const c = descendientes(t, buscado).find((e) => e !== t);
    if (c) for (const k of Object.keys(tot)) tot[k] += pyInt(atributo(c, k, 0));
    else sinResumen.push(tf);
    // sólo los resultados de primer nivel (los hijos de `Results`): las filas de datos de MSTest van en `InnerResults`
    // dentro de su madre, y contarlas sumaría la madre y cada fila
    const enResults = descendientes(t, `{${ns}}Results`).find((e) => e !== t);
    const deArriba = enResults ? enResults.children.filter((e) => e.tag === `{${ns}}UnitTestResult`) : [];
    for (const r of deArriba) {
      resultados += 1;
      if (!NO_CORRIO.has(String(atributo(r, 'outcome', '')))) continue;
      // el motivo de la salteada: el `Message` de su `ErrorInfo` (donde lo deja xUnit), nunca su salida, que puede traer
      // rutas o cadenas de la máquina y va a la copia del informe que viaja
      const salida = r.children.find((e) => e.tag === `{${ns}}Output`);
      const info = salida && salida.children.find((e) => e.tag === `{${ns}}ErrorInfo`);
      const msj = info && info.children.find((e) => e.tag === `{${ns}}Message`);
      salteadas.push({ nombre: String(atributo(r, 'testName', '') || '?'), motivo: msj ? pyStrip(msj.text || '') : '' });
    }
  }
  if (resultados) {
    // el resumen de xUnit deja afuera las salteadas: el total es el de los resultados si es mayor
    tot.total = Math.max(tot.total, resultados);
    tot.executed = tot.total - salteadas.length;
    tot.skipped = salteadas.length;
    tot.skipped_tests = salteadas;
  }
  return tot;
}

// Una salteada cuenta como NO medida si no dice por qué, o si su motivo dice que no se pudo medir (le faltó la base de
// prueba, una variable de entorno, un servicio): eso no es verde. Una salteada a propósito, con su motivo, no frena,
// pero se dice siempre.
// Lo que cuenta como «no se pudo medir»: una variable, una base, un servicio o una conexión que faltó. Un motivo que no
// encaja queda verde y listado aparte: el texto decide el color, nunca si se dice.
const NO_SE_MIDIO = new RegExp([
  'no se (pudo )?midi[oó]', 'not (been )?measured',
  'falta (la variable|la base|el servicio|la conexi[oó]n|[A-Z][A-Z0-9]*_[A-Z0-9_]+)', 'sin (la )?base de prueba',
  'missing (env|environment|variable|connection)', 'requires? (the |a )?(env|environment) variable',
  'requires? (a |the )?(sql( server)?|database|db)\\b', '(database|db|sql server) (is )?(not available|unavailable)',
  'no connection string', '\\bset [A-Z][A-Z0-9]*_[A-Z0-9_]+ to run',
].join('|'), 'i');
function clasificarSalteadas(salteadas) {
  const noMedidas = [];
  const aProposito = [];
  for (const s of salteadas || []) {
    if (!String(s.motivo || '').trim() || NO_SE_MIDIO.test(s.motivo)) noMedidas.push(s);
    else aProposito.push(s);
  }
  return { noMedidas, aProposito };
}

// Lo que en un trx es una prueba que falló: la que falló, la que dio error, la que se cortó por tiempo o se abortó.
const FALLO_TRX = new Set(['Failed', 'Error', 'Timeout', 'Aborted']);
const TOPE_NOMBRES = 100;
/**
 * El nombre de cada prueba que falló: `{ failed_tests: [{ file?, name, outcome?, did_not_run?, file_failed? }],
 * failed_tests_more }`. Del trx, los resultados de primer nivel (como `contarTrx`) con su `testName` y su `outcome`: el
 * total de fallas del trx (`Counters.failed`) no suma las que dieron error o se cortaron, y la lista sí. Del json de jest
 * o vitest, el nombre completo de cada aserción fallida (o sus títulos de arriba con el suyo) y el archivo relativo a la
 * carpeta que se prueba, las dos por su ruta real (jest escribe la real; la carpeta puede venir por un enlace). Un archivo
 * que falló sin ninguna aserción fallida se nombra igual: `did_not_run` si no trae ninguna (no llegó a correr),
 * `file_failed` si las trae y pasaron (falló algo del archivo, como un `afterAll`). Hasta `TOPE_NOMBRES`.
 */
function nombresDeFallas({ trxFiles = [], jestJson = null, repoRun = '' }) {
  const out = [];
  for (const tf of trxFiles) {
    const t = leerXml(fs.readFileSync(tf, 'utf8'));
    const ns = t.tag.split('}')[0].replace(/^\{+|\{+$/g, '');
    const enResults = descendientes(t, `{${ns}}Results`).find((e) => e !== t);
    for (const r of enResults ? enResults.children.filter((e) => e.tag === `{${ns}}UnitTestResult`) : []) {
      const outcome = String(atributo(r, 'outcome', ''));
      if (FALLO_TRX.has(outcome)) out.push({ name: String(atributo(r, 'testName', '') || '?'), outcome });
    }
  }
  const raiz = repoRun ? rutaReal(repoRun) : '';
  const archivoDe = (n) => {
    const s = String(n || '?');
    if (!raiz || !path.isAbsolute(s)) return s.split(path.sep).join('/');
    const rel = path.relative(raiz, rutaReal(s));
    // fuera de la carpeta que se prueba (otra unidad, otro repo): la ruta tal como vino
    return (rel.startsWith('..') || path.isAbsolute(rel) ? s : rel).split(path.sep).join('/');
  };
  for (const f of (jestJson && Array.isArray(jestJson.testResults) ? jestJson.testResults : [])) {
    if (!f || typeof f !== 'object') continue;
    const todas = Array.isArray(f.assertionResults) ? f.assertionResults : [];
    const falladas = todas.filter((a) => a && a.status === 'failed');
    for (const a of falladas) {
      const nombre = a.fullName || [...(Array.isArray(a.ancestorTitles) ? a.ancestorTitles : []), a.title].filter(Boolean).join(' ');
      out.push({ file: archivoDe(f.name), name: nombre || '?' });
    }
    if (!falladas.length && f.status === 'failed') out.push({ file: archivoDe(f.name), name: null, ...(todas.length ? { file_failed: true } : { did_not_run: true }) });
  }
  return { failed_tests: out.slice(0, TOPE_NOMBRES), failed_tests_more: Math.max(0, out.length - TOPE_NOMBRES) };
}

/** Un TRX con la forma del lector de JUnit (`readJunit`): `{ ok, total, passed, failed, skipped, files }` o `{ ok:false, reason }`. */
function trxComoReporte(archivos) {
  if (!archivos.length) return { ok: false, reason: 'la herramienta no dejó ningún reporte TRX en esta corrida: sin él la puerta no puede contar las pruebas' };
  try {
    const sinResumen = [];
    const t = contarTrx(archivos, sinResumen);
    // un TRX sin su resumen (Counters) no dice cuántas corrieron: eso es «no pude contar», no «cero pruebas»
    if (sinResumen.length) return { ok: false, reason: `${sinResumen.length} reporte(s) TRX sin su resumen de pruebas (Counters): ${sinResumen.map((f) => path.basename(f)).join(', ')}` };
    return { ok: true, total: t.total, passed: t.passed, failed: t.failed, skipped: Math.max(0, t.total - t.executed), files: archivos.length,
      ...(t.skipped_tests ? { skipped_tests: t.skipped_tests } : {}) };
  } catch (e) {
    return { ok: false, reason: `no pude leer el reporte TRX (${e && e.message ? e.message : e})` };
  }
}

function buscarArchivos(dir, coincide) {
  const out = [];
  const visitar = (d) => {
    let entradas;
    try { entradas = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entradas) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(d, e.name);
      let esDir = e.isDirectory();
      if (e.isSymbolicLink()) { try { esDir = fs.statSync(full).isDirectory(); } catch (_) { esDir = false; } }
      if (esDir) visitar(full);
      else if (coincide(e.name)) out.push(full);
    }
  };
  visitar(dir);
  return out;
}

// ── XML: lo justo para un trx y un cobertura, con la forma de ElementTree ─────────────────────────────────────

const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodificar(s, donde) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z][\w.-]*);/g, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    if (ENTIDADES[e] !== undefined) return ENTIDADES[e];
    throw new Error(`undefined entity &${e};: ${donde()}`);
  });
}
// Las expresiones se aplican en la posición exacta (bandera `y`): nada de copiar el resto del archivo en cada paso.
const RE_CIERRE = /<\/([^\s>/]+)\s*>/y;
const RE_NOMBRE = /<([A-Za-z_][\w.:-]*)/y;
const RE_ATRIBUTO = /([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
const RE_BLANCOS = /\s*/y;

/**
 * Lee un XML y devuelve la raíz: { tag, attrs, children, text }. `tag` lleva el espacio de nombres como lo escribe
 * ElementTree (`{ns}local`). Un XML mal formado lanza, como `ET.parse`.
 */
function leerXml(texto) {
  let i = 0;
  const n = texto.length;
  const pila = [];
  let raiz = null;
  const donde = () => { const antes = texto.slice(0, i); const l = antes.split('\n').length; return `line ${l}, column ${i - antes.lastIndexOf('\n') - 1}`; };
  const error = (m) => { throw new Error(`${m}: ${donde()}`); };
  const agregarTexto = (t) => {
    if (!pila.length) { if (pyStrip(t)) error('junk after document element'); return; }
    const el = pila[pila.length - 1];
    if (el.children.length) { const ult = el.children[el.children.length - 1]; ult.tail = (ult.tail || '') + t; } else el.text = (el.text || '') + t;
  };
  if (texto.charCodeAt(0) === 0xfeff) i = 1;
  while (i < n) {
    const lt = texto.indexOf('<', i);
    if (lt < 0) { agregarTexto(decodificar(texto.slice(i), donde)); i = n; break; }
    if (lt > i) agregarTexto(decodificar(texto.slice(i, lt), donde));
    i = lt;
    if (texto.startsWith('<!--', i)) { const f = texto.indexOf('-->', i + 4); if (f < 0) error('unclosed token'); i = f + 3; continue; }
    if (texto.startsWith('<![CDATA[', i)) { const f = texto.indexOf(']]>', i + 9); if (f < 0) error('unclosed token'); agregarTexto(texto.slice(i + 9, f)); i = f + 3; continue; }
    if (texto.startsWith('<?', i)) { const f = texto.indexOf('?>', i + 2); if (f < 0) error('unclosed token'); i = f + 2; continue; }
    if (texto.startsWith('<!', i)) {
      // DOCTYPE, con o sin subconjunto interno entre corchetes
      let prof = 0; let j = i + 2;
      for (; j < n; j++) { const ch = texto[j]; if (ch === '[') prof++; else if (ch === ']') prof--; else if (ch === '>' && prof <= 0) break; }
      if (j >= n) error('unclosed token');
      i = j + 1; continue;
    }
    if (texto[i + 1] === '/') {
      RE_CIERRE.lastIndex = i;
      const m = RE_CIERRE.exec(texto);
      if (!m) error('not well-formed (invalid token)');
      const el = pila.pop();
      if (!el || el.qname !== m[1]) error('mismatched tag');
      i += m[0].length;
      if (!pila.length) raiz = raiz || el;
      continue;
    }
    // etiqueta de apertura
    RE_NOMBRE.lastIndex = i;
    const mNombre = RE_NOMBRE.exec(texto);
    if (!mNombre) error('not well-formed (invalid token)');
    if (raiz && !pila.length) error('junk after document element');
    let j = i + mNombre[0].length;
    const crudos = [];
    let cerrada = false;
    for (;;) {
      RE_BLANCOS.lastIndex = j;
      RE_BLANCOS.exec(texto);
      j = RE_BLANCOS.lastIndex;
      if (j >= n) error('unclosed token');
      if (texto[j] === '>') { j++; break; }
      if (texto[j] === '/' && texto[j + 1] === '>') { j += 2; cerrada = true; break; }
      RE_ATRIBUTO.lastIndex = j;
      const mAttr = RE_ATRIBUTO.exec(texto);
      if (!mAttr) error('not well-formed (invalid token)');
      crudos.push([mAttr[1], decodificar(mAttr[2] !== undefined ? mAttr[2] : mAttr[3], donde)]);
      j += mAttr[0].length;
    }
    const padre = pila[pila.length - 1];
    // el mapa de espacios de nombres se copia sólo si el elemento declara alguno; si no, es el del padre
    let ns = padre ? padre.ns : {};
    if (crudos.some(([k]) => k === 'xmlns' || k.startsWith('xmlns:'))) {
      ns = Object.assign({}, ns);
      for (const [k, v] of crudos) {
        if (k === 'xmlns') ns[''] = v;
        else if (k.startsWith('xmlns:')) ns[k.slice(6)] = v;
      }
    }
    const nombrar = (q, esAtributo) => {
      const p = q.indexOf(':');
      if (p < 0) return esAtributo || !ns[''] ? q : `{${ns['']}}${q}`;
      const pre = q.slice(0, p);
      if (pre === 'xml') return `{http://www.w3.org/XML/1998/namespace}${q.slice(p + 1)}`;
      if (ns[pre] === undefined) error('unbound prefix');
      return `{${ns[pre]}}${q.slice(p + 1)}`;
    };
    const attrs = {};
    for (const [k, v] of crudos) if (k !== 'xmlns' && !k.startsWith('xmlns:')) attrs[nombrar(k, true)] = v;
    const el = { qname: mNombre[1], tag: nombrar(mNombre[1], false), attrs, children: [], text: null, tail: null, ns };
    if (padre) padre.children.push(el);
    i = j;
    if (cerrada) { if (!padre) raiz = el; } else pila.push(el);
  }
  if (pila.length || !raiz) error('no element found');
  return raiz;
}

/** element.iter(tag): el elemento mismo y todos sus descendientes con ese tag, en orden de documento. */
function descendientes(el, tag) {
  const out = [];
  const visitar = (e) => { if (e.tag === tag) out.push(e); for (const c of e.children) visitar(c); };
  visitar(el);
  return out;
}
const atributo = (el, k, def) => (Object.prototype.hasOwnProperty.call(el.attrs, k) ? el.attrs[k] : def);

// ── git, con su propio tiempo máximo (spawnSync, no el comando `timeout`) ───────────────────────────────────────

function correrGit(args, timeoutMs) {
  const r = spawnSync('git', args, { windowsHide: true, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 256 * 1024 * 1024 });
  if (r.error) {
    if (r.error.code === 'ETIMEDOUT') throw new Error(`Command '${['git', ...args].join(' ')}' timed out after ${timeoutMs / 1000} seconds`);
    throw r.error;
  }
  return { returncode: r.status === null ? -1 : r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

/**
 * Cuántas pruebas corrieron de verdad según los totales de cada corredor; null si no se pudo contar. Las `todo` no
 * corren: se descuentan (una suite hecha sólo de `it.todo` no puede salir verde).
 */
function pruebasCorridas(runner, t, todo = 0) {
  if (!esObjeto(t) || !Object.keys(t).length) return null;
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  if (runner === 'dotnet') return num(t.executed) !== null ? t.executed : num(t.total);
  if (runner === 'suites-json') return num(t.suites);
  if (runner === 'node-test') return num(t.executed) === null ? null : Math.max(0, t.executed - todo);
  const total = num(t.total);
  return total === null ? null : Math.max(0, total - (num(t.skipped) || 0) - todo);
}

/** El texto sin las secuencias de control de la terminal (colores y movimientos del cursor, `ESC [ … letra`). */
const sinAnsi = (s) => String(s).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');

/** La consola de la corrida de una herramienta de fábrica (run.log), sin colores; vacía si no está. */
function leerRunLog(resultsDir) {
  try { return sinAnsi(fs.readFileSync(path.join(resultsDir, 'run.log'), 'utf8')); } catch (_) { return ''; }
}

/**
 * Lo que Karma dice en la consola: la última línea «<navegador>: Executed N of M (K FAILED) (skipped S)» de CADA corrida
 * de cada navegador, sumadas. `ng test` de un espacio de trabajo con varios proyectos corre Karma una vez por proyecto
 * con el mismo navegador: una corrida nueva empieza cuando cambia el total o la cuenta vuelve atrás. `{ total, executed,
 * failed, skipped }`, o null si no lo dijo. Una corrida cortada (`DISCONNECTED`) no cuenta lo que no corrió como salteado.
 */
function karmaPorConsola(log) {
  const ultima = new Map();
  const terminadas = [];
  // el reportero de progreso reescribe la línea con \r: cada tramo es una línea
  for (const tramo of log.split(/[\r\n]+/)) {
    const m = /(.*?)Executed (\d+) of (\d+)((?: \((?:\d+ FAILED|skipped \d+)\))*)/.exec(tramo);
    if (!m) continue;
    const navegador = m[1].replace(/:\s*$/, '').trim();
    const antes = ultima.get(navegador);
    if (antes && (+m[3] !== +antes[3] || +m[2] < +antes[2])) terminadas.push(antes);
    ultima.set(navegador, m);
  }
  if (!ultima.size) return null;
  const t = { total: 0, executed: 0, failed: 0, skipped: 0 };
  for (const m of [...terminadas, ...ultima.values()]) {
    const f = /\((\d+) FAILED\)/.exec(m[4]);
    const s = /\(skipped (\d+)\)/.exec(m[4]);
    t.executed += +m[2]; t.total += +m[3]; t.failed += f ? +f[1] : 0; t.skipped += s ? +s[1] : 0;
  }
  return t;
}

// las firmas de una herramienta que no arrancó: el servidor de Karma, el navegador, un paquete de la herramienta que
// falta, el plugin de Angular CLI fuera de `ng test`, el MD4 de un Angular viejo sobre OpenSSL 3
const NO_ARRANCO = /Server start failed|Cannot start \w+|No binary for|Cannot find module '(?:karma|@angular-devkit|@angular\/cli|puppeteer)|could not determine executable|command not found|meant to be used from within Angular CLI|0308010C/;
/** La línea que explica por qué no arrancó: la primera con un error; si no hay, la última. */
function lineaDelError(log) {
  const lineas = log.split('\n').map((l) => l.trim()).filter(Boolean);
  const l = lineas.find((x) => /error|failed|no binary|not found|cannot/i.test(x)) || lineas[lineas.length - 1] || 'no dejó salida';
  return l.length > 240 ? `${l.slice(0, 240)}…` : l;
}

/**
 * Una línea: qué Node instalar para el Angular del repo (el de su época), y el atajo para la falla de OpenSSL; null si
 * no es el caso. Las dos firmas de un Angular viejo sobre un Node nuevo: el MD4 que OpenSSL 3 ya no trae (0308010C), y
 * el servidor de archivos de webpack-dev-middleware 3 que muere tras la primera prueba (reading 'range').
 */
function nodeDeSuEpoca(repoRun, log) {
  let pkg = '';
  try { pkg = fs.readFileSync(path.join(repoRun, 'package.json'), 'utf8'); } catch (_) { /* sin package.json: sin versión */ }
  const v = /"@angular\/(?:core|cli)"\s*:\s*"[^\d"]*(\d+)/.exec(pkg);
  const angular = v ? +v[1] : null;
  // sólo un Angular de antes de la 13 (o uno sin versión legible); `reading 'range'` sólo con la versión a la vista
  const firma = /0308010C/.test(log) || (angular !== null && /reading 'range'/.test(log));
  if (!firma || !/"@angular\//.test(pkg) || (angular !== null && angular > 12)) return null;
  const era = angular === null ? 16 : angular <= 8 ? 10 : angular <= 11 ? 12 : angular === 12 ? 14 : 16;
  const quien = angular === null ? 'Angular de antes de la 13' : `Angular ${angular}`;
  const openssl = /0308010C/.test(log) ? '; sólo para la falla de OpenSSL alcanza con NODE_OPTIONS=--openssl-legacy-provider' : '';
  return `${quien} no corre sus pruebas con Node ${process.versions.node.split('.')[0]}: instalá Node ${era}, el de su época (nvm install ${era} && nvm use ${era})${openssl}.`;
}

const METRICA = Object.freeze({ lines: 'líneas', statements: 'sentencias', branches: 'ramas', functions: 'funciones' });
/** Los mínimos globales de cobertura que el repo pide y no se cumplieron, como los escriben jest y vitest. */
function umbralesDelRepo(resultsDir) {
  const log = leerRunLog(resultsDir);
  const out = new Map();
  for (const m of log.matchAll(/Jest: "global" coverage threshold for (\w+) \(([\d.]+)%\) not met: ([\d.]+)%/g)) out.set(m[1], { metric: m[1], threshold: +m[2], actual: +m[3] });
  for (const m of log.matchAll(/Coverage for (\w+) \(([\d.]+)%\) does not meet global threshold \(([\d.]+)%\)/g)) out.set(m[1], { metric: m[1], threshold: +m[3], actual: +m[2] });
  return [...out.values()];
}

/**
 * sum() de Python sobre números de punto flotante es una suma compensada (Neumaier) desde Python 3.12, y el promedio de
 * cobertura tiene que dar el mismo número: con una suma simple, 70,1 + 92,8 + 62,1 da 224,99999999999997 y un
 * promedio de 75 «no llega» al umbral de 75. Misma cuenta que CPython.
 */
function pySum(vals) {
  let s = 0; let c = 0;
  for (const x of vals) {
    const t = s + x;
    if (Math.abs(s) >= Math.abs(x)) c += (s - t) + x; else c += (x - t) + s;
    s = t;
  }
  return c && Number.isFinite(c) ? s + c : s;
}

// ── el informe ────────────────────────────────────────────────────────────────────────────────────────────────

function informe(argv) {
  const [runner, repo, repoRun, resultsDir, outFile, suiteExitTxt, storyId, covMinTxt, ts] = argv.slice(0, 9);
  if (argv.length < 9) throw new Error('faltan argumentos: <runner> <repo> <repo_run> <results_dir> <out_file> <suite_exit> <story_id> <cov_min> <ts>');
  const arg = (k) => (argv.length > k ? argv[k] : undefined);
  const testProjectCount = arg(9) !== undefined && /^\d+$/.test(arg(9)) ? parseInt(arg(9), 10) : 0;
  const scope = arg(10) !== undefined ? arg(10) : '';
  const scopeSource = arg(11) !== undefined ? arg(11) : '';
  const declaredNew = splitlines(arg(12) !== undefined ? arg(12) : '').map(pyStrip).filter(Boolean);
  let codeState;
  try {
    codeState = arg(13) !== undefined && pyStrip(arg(13)) ? JSON.parse(arg(13)) : { git: false };
  } catch (_) {
    codeState = { git: false };
  }
  const suiteExit = pyInt(suiteExitTxt);
  const umbral = resolverUmbral(covMinTxt);
  const covMin = umbral.threshold;

  const result = {
    ts, story_id: storyId, runner, repo: repoRun,
    suite_exit: suiteExit, suite_green: suiteExit === 0,
    // `scope` = qué proyecto se miró; `scope_source` = quién lo decidió (explicito | story | diff). Sin esto, un
    // artefacto verde no dice QUÉ midió.
    scope: scope || null, scope_source: scope ? scopeSource : null,
    halted: false,
    totals: {},
    coverage: {
      per_new_file: {}, new_files_pct: null, threshold: covMin, threshold_source: umbral.source,
      ...(umbral.problems.length ? { threshold_problems: umbral.problems } : {}),
      meets_threshold: null,
    },
    provenance: 'test-gate.sh (run real, exit code capturado por marker.js run-check)',
    // la procedencia de la corrida (historia 8.161): corrida, sello del árbol probado, commit, entorno y quién
    cmd: runner, exit: suiteExit,
    ...require('./frozen-tree.js').procedencia(repoRun || repo, { proceso: 'test-gate.sh' }),
    // Huella del código medido — la lee `suite-freshness.js check` («Revisores, otra vuelta») para saber si este verde sigue
    // describiendo el working tree o quedó viejo tras iteraciones de fix.
    code_state: codeState,
  };
  // Con filtro (`test-gate.sh --touched`, lib/touched-filter.js): corrieron sólo las pruebas de lo tocado. La constancia
  // lo dice, y suite-freshness.js y «Preparar el pull request» piden la completa antes de cerrar.
  const filtro = leerFiltro(process.env.TYCON_TEST_GATE_FILTER);
  if (filtro) result.filtered_run = { ...filtro, full_suite_pending: true };

  // ── Totales ──
  // Las pruebas `todo` se cuentan aparte: no corren, pero jest y vitest las suman al total (y vitest, a las pasadas).
  // No van a `totals`, que conserva su formato; sólo las descuenta `pruebasCorridas()`.
  let todo = 0;
  // Una herramienta de lib/test-runners.js (pytest, Go, Maven, Gradle, Karma o una de la organización): test-gate.sh
  // deja su definición en runner.json; de ahí salen qué reporte y qué cobertura leer.
  const generico = (() => {
    const f = path.join(resultsDir, 'runner.json');
    if (!existe(f)) return null;
    try { return get(leerJson(f), 'runner', null); } catch (_) { return null; }
  })();
  if (generico) result.runner_source = generico.source || null;
  try {
    if (generico) {
      const { readJunit } = require('./junit-report.js');
      const archivos = reportesDe(generico.results, { repoRun, resultsDir });
      const formato = generico.results && generico.results.format;
      const j = formato === 'junit' ? readJunit(archivos)
        : formato === 'trx' ? trxComoReporte(archivos)
          : { ok: false, reason: `formato de reporte ${formato} sin lector en esta puerta` };
      const sinPruebas = path.join(resultsDir, 'sin-pruebas.txt');
      if (existe(sinPruebas)) result.no_tests_run = `${fs.readFileSync(sinPruebas, 'utf8').trim()}: eso no es verde`;
      if (j.ok) {
        result.totals = { total: j.total, passed: j.passed, failed: j.failed, skipped: j.skipped, executed: j.total - j.skipped,
          ...(j.skipped_tests ? { skipped_tests: j.skipped_tests } : {}) };
        result.report_files = j.files;
        // una herramienta que sale 0 con fallas en el reporte (Maven con testFailureIgnore) no es verde
        if (j.failed > 0 && result.suite_green) {
          result.suite_green = false;
          result.failed_in_report = `${j.failed} prueba(s) fallida(s) en el reporte aunque la herramienta salió 0`;
        }
      } else if (generico.name === 'karma' && !archivos.length && karmaPorConsola(leerRunLog(resultsDir))) {
        // sin karma-junit-reporter (un Angular de fábrica no lo trae), Karma igual dice en la consola cuántas corrió
        const k = karmaPorConsola(leerRunLog(resultsDir));
        result.totals = { total: k.total, passed: k.executed - k.failed, failed: k.failed, skipped: k.skipped, executed: k.executed };
        if (k.executed + k.skipped < k.total) result.incomplete = `Karma corrió ${k.executed} de ${k.total}: la corrida se cortó`;
        result.totals_source = 'consola de Karma';
        if (k.failed > 0 && result.suite_green) {
          result.suite_green = false;
          result.failed_in_report = `${k.failed} prueba(s) fallida(s) en la consola aunque la herramienta salió 0`;
        }
      } else {
        result.totals_error = generico.name === 'karma' && !archivos.length
          ? 'Karma sin reporte JUnit: configurá karma-junit-reporter en karma.conf.js (sin él la puerta no puede contar las pruebas)'
          : j.reason;
        // con la herramienta caída, el motivo es ése (abajo, «no arrancó»), no el reporte que falta
        if (suiteExit === 0 || generico.name !== 'karma') process.stderr.write(`[test-gate] 🔴 ${result.totals_error}\n`);
      }
      // Karma salió con error sin correr ninguna prueba y sin un error del código: la herramienta no arrancó (un plugin
      // que no carga, un navegador que no está). No es un rojo de las pruebas: test-gate.sh lo deja «sin medir».
      // Sólo con una firma conocida de la herramienta y sin ninguna línea «Executed» (el navegador nunca arrancó): todo
      // lo demás (no compila, un spec que tira al cargar) es un rojo del código.
      const log = generico.name === 'karma' && suiteExit !== 0 && !archivos.length ? leerRunLog(resultsDir) : '';
      if (log && !/Executed \d+ of/.test(log) && NO_ARRANCO.test(log)) result.not_started = { reason: lineaDelError(log) };
      // Angular de antes de la 13 sobre Node 17 o más nuevo: sólo cuando falló con esa firma, con qué Node instalar
      const hint = generico.name === 'karma' && suiteExit !== 0 ? nodeDeSuEpoca(repoRun, leerRunLog(resultsDir)) : null;
      if (hint) {
        result.node_hint = hint;
        process.stderr.write(`[test-gate] 🟡 ${hint}\n`);
      }
    } else if (runner === 'dotnet') {
      // Con corrida secuencial por proyecto hay UN trx por ensamblado: se suman TODOS.
      const trx = buscarArchivos(resultsDir, (nm) => nm.endsWith('.trx'));
      if (trx.length) {
        const sinResumen = [];
        result.totals = contarTrx(trx, sinResumen);
        // un TRX sin su resumen no dice cuántas corrieron: se dice, en vez de sumar cero en silencio
        if (sinResumen.length) {
          result.totals_error = `${sinResumen.length} reporte(s) TRX sin su resumen de pruebas (Counters): ${sinResumen.map((f) => path.basename(f)).join(', ')}`;
          process.stderr.write(`[test-gate] 🔴 ${result.totals_error}\n`);
          result.suite_green = false;
        }
        result.trx_files = trx.length;
        // trx_files < test_projects = corrida PARCIAL (un proyecto falló y la cadena && cortó antes de los siguientes).
        if (testProjectCount) {
          result.test_projects = testProjectCount;
          result.partial_run = trx.length < testProjectCount;
        }
      }
    } else if (runner === 'suites-json') {
      const sj = path.join(resultsDir, 'suites.json');
      if (existe(sj)) {
        const r = leerJson(sj);
        // «Sin acotar» (salida 7): la corrida del repo hermano no pudo acotarse a lo tocado y no corrió nada. No es verde
        // (suite_green ya es false) ni un rojo de pruebas: la cubre la CI del pedido. `merge_requires_ci` lo deja dicho
        // en el informe; ningún guion de la máquina lo hace cumplir.
        const sinAcotar = get(r, 'unscoped', null);
        if (suiteExit === 7 && sinAcotar) {
          result.unscoped = true;
          result.unscoped_reason = get(sinAcotar, 'reason', null);
          result.merge_requires_ci = true;
        }
        // Acotada por el repo (`test_gate` de .test-gate.yaml): en la máquina corrió sólo lo que lee lo tocado; la
        // suite completa la corre la CI que el repo declaró (dicho, no comprobado, en `merge_requires_ci`).
        const acotada = get(r, 'scoped', null);
        if (acotada && get(acotada, 'by', null) === 'repo') {
          result.scoped_by_repo = { full_suite_by: get(acotada, 'full_suite_by', null), none_touched: get(acotada, 'none_touched', false) === true };
          result.merge_requires_ci = true;
        }
        if (get(r, 'no_medido')) {
          result.totals_error = r.no_medido;
        } else {
          const fallas = get(r, 'fallas', []);
          result.totals = {
            suites: get(r, 'corridas', 0), passed: get(r, 'verdes', 0),
            failed: pyLen(fallas), missing: pyLen(get(r, 'ausentes', [])),
            failures: fallas.map((f) => path.basename(f.ruta)),
            // La entrada de suites.json de cada falla, la que recibe `--suite`: la repetición verde busca por ella, no
            // por el nombre corto, que dos suites de carpetas distintas pueden compartir (lib/failed-first.js).
            failure_entries: fallas.filter((f) => f && f.entrada && typeof f.entrada.ruta === 'string')
              .map((f) => ({ raiz: f.entrada.raiz || null, ruta: f.entrada.ruta })),
            missing_paths: get(r, 'ausentes', []),
            // Lo que NO corrió a propósito (con el motivo), y cómo corrió el resto.
            deferred: pyLen(get(r, 'deferred_suites', [])),
            deferred_suites: get(r, 'deferred_suites', []),
            workers: get(r, 'workers', null),
            wall_ms: get(r, 'wall_ms', null),
            // qué eligió el corredor y desde qué base (run-suites-json.js)
            ...(get(r, 'seleccion', null) ? { seleccion: r.seleccion } : {}),
          };
          // Lo que ya estaba rojo en el nocturno salió de las fallas: acá queda cuáles, para que la cuenta cierre.
          const heredadas = get(get(r, 'inherited', {}) || {}, 'suites', []);
          if (pyLen(heredadas)) {
            result.totals.inherited = pyLen(heredadas);
            result.totals.inherited_suites = heredadas.map((s) => path.basename(s.ruta));
            result.totals.inherited_snapshot_ts = get(r.inherited, 'snapshot_ts', null);
            // las que salieron rojas también en la base, sin el cambio (lib/inherited-reds.js)
            if (get(r.inherited, 'base', null)) result.totals.inherited_base = r.inherited.base;
          }
          // lo que se midió en la base, con el veredicto y el motivo de cada suite
          if (get(r, 'base_check', null)) result.totals.base_check = r.base_check;
          // las rojas de la corrida completa que pasan solas en la base y en la rama (orden o carga): avisan y no frenan,
          // y quedan nombradas para que el aviso no se pierda
          const noReproduce = (get(r.base_check || {}, 'suites', []) || []).filter((s) => s && s.verdict === 'no-reproduce');
          if (pyLen(noReproduce)) result.totals.not_reproduced_alone = noReproduce.map((s) => s.ruta);
          // Las no medidas ya cuentan como ausentes; acá va su motivo (sólo si hay alguna: el informe de siempre no cambia).
          const noMedidas = get(r, 'unmeasured_suites', []);
          if (pyLen(noMedidas)) Object.assign(result.totals, { unmeasured: pyLen(noMedidas), unmeasured_suites: noMedidas });
          // las que no ejecutaron ninguna prueba y lo habían declarado (requiere, o la lista de su plataforma): no frenan,
          // pero no son verdes, y el informe las nombra con su motivo
          const sinEjecutar = get(r, 'not_run_suites', []);
          if (pyLen(sinEjecutar)) Object.assign(result.totals, { not_run: pyLen(sinEjecutar), not_run_suites: sinEjecutar });
        }
      } else {
        result.totals_error = 'el runner de suites.json no dejó su resumen';
      }
    } else if (runner === 'node-test') {
      // `node --test` imprime el resumen como `ℹ tests N` / `ℹ pass N` / `ℹ fail N` / `ℹ skipped N`. Vale la ÚLTIMA
      // aparición de cada clave (con varios archivos hay resúmenes parciales y el global va al final). Si el formato
      // cambiara, `totals` queda {} y el artefacto lo dice — nunca se inventa un número.
      const nt = path.join(resultsDir, 'node-test.txt');
      if (existe(nt)) {
        // Sin las secuencias de color de la terminal (ANSI): con FORCE_COLOR, el `node --test` de Node ≥23 pinta el
        // resumen (`\x1b[34mℹ tests 2\x1b[39m`), la expresión no lo leería y una suite verde saldría como «no se pudo contar».
        const txt = sinAnsi(fs.readFileSync(nt, 'utf8'));
        const ult = (clave) => {
          const todas = [...txt.matchAll(new RegExp(`^\\s*(?:ℹ|#)\\s*${clave}\\s+(\\d+)\\s*$`, 'gm'))];
          return todas.length ? parseInt(todas[todas.length - 1][1], 10) : null;
        };
        const total = ult('tests'); const passed = ult('pass'); const failed = ult('fail'); const skipped = ult('skipped');
        todo = ult('todo') || 0;
        if (total !== null) {
          result.totals = { total, passed: passed || 0, failed: failed || 0, skipped: skipped || 0, executed: total - (skipped || 0) };
        } else {
          result.totals_error = 'no se pudo leer el resumen de `node --test` en node-test.txt';
        }
      }
    } else {
      // vitest y jest escriben el MISMO formato (vitest copió el reporter json de jest): una sola rama.
      const vj = [path.join(resultsDir, 'vitest.json'), path.join(resultsDir, 'jest.json')].find(existe);
      if (vj) {
        const d = leerJson(vj);
        const nTodo = get(d, 'numTodoTests', 0);
        todo = typeof nTodo === 'number' && Number.isFinite(nTodo) ? nTodo : 0;
        result.totals = {
          total: get(d, 'numTotalTests', 0), passed: get(d, 'numPassedTests', 0),
          failed: get(d, 'numFailedTests', 0), skipped: get(d, 'numPendingTests', 0),
        };
      }
    }
  } catch (e) {
    result.totals_error = String(e && e.message !== undefined ? e.message : e);
  }

  // ── El nombre de cada prueba que falló ──
  // Los totales dicen cuántas; esto dice cuáles, para poder compararlas con las que ya fallaban antes del cambio. Sólo
  // cuando el reporte los trae (el trx de .NET o de otra herramienta, el json de jest o vitest): sin fallas, no hay campo.
  try {
    const trxDeLaCorrida = runner === 'dotnet' ? buscarArchivos(resultsDir, (nm) => nm.endsWith('.trx'))
      : generico && generico.results && generico.results.format === 'trx' ? reportesDe(generico.results, { repoRun, resultsDir }) : [];
    const vj = ['jest', 'vitest'].includes(runner) ? [path.join(resultsDir, 'vitest.json'), path.join(resultsDir, 'jest.json')].find(existe) : null;
    const n = nombresDeFallas({ runner, trxFiles: trxDeLaCorrida, jestJson: vj ? leerJson(vj) : null, repoRun });
    if (n.failed_tests.length) {
      result.failed_tests = n.failed_tests;
      if (n.failed_tests_more) result.failed_tests_more = n.failed_tests_more;
    }
  } catch (e) {
    result.failed_tests_error = `no pude leer el nombre de las pruebas que fallaron (${e && e.message ? e.message : e})`;
  }

  // ── Lo que ya fallaba en la base (lib/inherited-cases.js) ──
  // El juez de los repos de producto deja su veredicto en la carpeta de resultados. Con todo heredado (salió 0) y el
  // portón en 0, es verde por eso y sólo por eso: `suite_green_by: "heredadas"`. Si queda algo del cambio o sin medir,
  // el veredicto se informa igual (qué era heredado y qué frena), y el color no cambia.
  try {
    const hc = path.join(resultsDir, 'inherited-cases.json');
    if (existe(hc)) {
      const v = leerJson(hc);
      result.inherited_cases = { exit: v.exit, ...(v.base ? { base: v.base } : {}), inherited: v.inherited || [], blocking: v.blocking || [],
        ...(v.partial_run ? { partial_run: true } : {}), ...(v.reason ? { reason: v.reason } : {}) };
      if (v.exit === 0 && suiteExit === 0 && !v.partial_run && !(v.blocking || []).length) {
        result.suite_green = true;
        result.suite_green_by = 'heredadas';
        delete result.failed_in_report;
      }
    }
  } catch (e) {
    result.inherited_cases_error = `no pude leer el veredicto de lo heredado (${e && e.message ? e.message : e})`;
  }

  // ── El mínimo de cobertura del propio repo (jest `coverageThreshold`, vitest `thresholds`) ──
  // La herramienta sale 1 con todas las pruebas en verde: se dice cuál mínimo y cuánto falta, no un rojo sin motivo.
  // sólo con la suite en rojo: con salida 0 no hay mínimo que falte, y una prueba que imprime esa forma no lo inventa.
  // La salida 0 por heredadas la puso el portón sobre una corrida roja: ahí el mínimo se mira igual, y si falta, no es verde
  const porHeredadas = result.suite_green_by === 'heredadas';
  const umbralRepo = suiteExit !== 0 || porHeredadas ? umbralesDelRepo(resultsDir) : [];
  if (umbralRepo.length && porHeredadas) {
    result.suite_green = false;
    delete result.suite_green_by;
  }
  if (umbralRepo.length) {
    result.coverage_threshold_failed = umbralRepo;
    const t = result.totals || {};
    const detalle = umbralRepo.map((u) => `${METRICA[u.metric] || u.metric} ${u.actual} % de ${u.threshold} % (faltan ${+(u.threshold - u.actual).toFixed(2)} puntos)`).join('; ');
    const pasan = t.passed > 0 && !t.failed ? `las ${t.passed} pruebas pasan; ` : '';
    process.stderr.write(`[test-gate] 🔴 ${pasan}falta cobertura: ${detalle}. Es el mínimo que pide el propio repo, y la `
      + 'puerta lo respeta: escribí pruebas para el código que no cubren.\n');
  }

  // ── Cero pruebas corridas no es verde ──
  // Acá el informe no da verde con cualquier salida 0. Ejemplo: lanzada desde una prueba de `node --test`,
  // el hijo hereda NODE_TEST_CONTEXT, la suite escribe en el formato
  // interno de Node, no se cuenta nada… y quedaría `suite_green: true`. La salida real de la suite se conserva.
  // La excepción: acotada por el repo y ninguna suite lee lo tocado. No corrió nada a propósito y lo respalda la CI
  // del pedido, que el repo declaró (que salga verde antes del merge lo mira quien mergea, no esta máquina).
  const nadaQueLea = Boolean(result.scoped_by_repo && result.scoped_by_repo.none_touched && runner === 'suites-json');
  if (result.suite_green && !nadaQueLea) {
    const corridas = pruebasCorridas(runner, result.totals, todo);
    if (filtro && corridas === 0) {
      // ninguna prueba lee lo tocado: con filtro no es un rojo, y la completa de la salida de los revisores lo mide todo
      result.filtered_run.none_matched = true;
      process.stderr.write('[test-gate] con filtro: ninguna prueba lee lo tocado; la suite completa corre al salir de los revisores\n');
    } else if (!(corridas > 0)) {
      result.suite_green = false;
      result.no_tests_run = corridas === 0
        ? `la suite salió 0 pero no corrió ninguna prueba (${runner}): eso no es verde`
        : `la suite salió 0 pero no se pudo contar ninguna prueba corrida (${runner}${result.totals_error ? `: ${result.totals_error}` : ', no dejó su resumen'}): eso no es verde`;
      process.stderr.write(`[test-gate] 🔴 ${result.no_tests_run}\n`);
    }
  }

  // ── Las salteadas: nunca calladas ──
  // Con su lista (hoy, la de un TRX), una salteada sin motivo o que no se pudo medir deja el veredicto en «N sin
  // correr», no en verde; una a propósito, con su motivo, no frena, pero queda listada en un renglón aparte.
  const salteadas = esObjeto(result.totals) && Array.isArray(result.totals.skipped_tests) ? result.totals.skipped_tests : [];
  if (salteadas.length) {
    const { noMedidas, aProposito } = clasificarSalteadas(salteadas);
    const lista = (xs) => xs.slice(0, 5).map((s) => `${s.nombre}${s.motivo ? ` («${String(s.motivo).split('\n')[0].slice(0, 120)}»)` : ' (sin motivo)'}`).join('; ')
      + (xs.length > 5 ? `; y ${xs.length - 5} más` : '');
    if (noMedidas.length) {
      result.totals.not_run = noMedidas.length;
      result.not_run = `${noMedidas.length} prueba(s) sin correr: salteadas sin motivo o porque no se pudieron medir — ${lista(noMedidas)}. Eso no es verde`;
      result.suite_green = false;
      process.stderr.write(`[test-gate] 🔴 ${result.not_run}\n`);
    }
    if (aProposito.length) {
      result.totals.skipped_on_purpose = aProposito.length;
      process.stderr.write(`[test-gate] 🟡 ${aProposito.length} prueba(s) salteada(s) a propósito, con su motivo: ${lista(aProposito)}\n`);
    }
  }

  // ── Archivos NUEVOS del diff (agregados + sin seguimiento, sólo código) ──
  const nuevos = new Set();
  try {
    for (const w of correrGit(['-C', repo, 'diff', 'HEAD', '--name-only', '--diff-filter=A'], 20000).stdout.split(/\s+/)) if (w) nuevos.add(w);
    for (const w of correrGit(['-C', repo, 'ls-files', '--others', '--exclude-standard'], 20000).stdout.split(/\s+/)) if (w) nuevos.add(w);
  } catch (_) { /* sin git: no hay archivos nuevos que mirar */ }
  // La cobertura se mide sobre archivos FUENTE (lib/code-files.js, con lo que sume la organización): un guion `.sh` o
  // un `.csproj` no aparecen en ningún informe de cobertura.
  const codeRe = { test: (f) => isCodeFile(f) };
  // `.test.`/`.spec.` en cualquier lugar del nombre (`x.test.helpers.ts` es de pruebas)
  const testRe = { test: (f) => isTestFile(f) || /(\.test\.|\.spec\.|__tests__|test-utils)/.test(f) };
  // En el arnés, todo lo que vive en una carpeta de pruebas es prueba: los ayudantes (`scripts/tests/lib/`) y las suites
  // que no llevan `.test.` en el nombre (`test-*.js`). Con el lcov del corredor, contarlos como código mueve el número.
  const esPrueba = (f) => testRe.test(f) || (runner === 'suites-json' && /(^|\/)tests?\//.test(f));
  let newFiles = ordenar([...nuevos].filter((f) => codeRe.test(f) && !esPrueba(f)));
  let newFilesSource = newFiles.length ? 'git' : null;

  // Respaldo post-commit: apenas la story se commitea, `--diff-filter=A` no reporta nada; se cae a los
  // archivos que la story declara CREAR y se dice de dónde salió la lista.
  if (!newFiles.length && declaredNew.length) {
    const cand = ordenar([...new Set(declaredNew.map((f) => f.split('\\').join('/')))].filter((f) => codeRe.test(f) && !esPrueba(f)));
    const existentes = cand.filter((f) => esArchivo(path.join(repo, f)));
    if (existentes.length) {
      newFiles = existentes;
      newFilesSource = 'story:files_to_create';
    }
    const faltantes = cand.filter((f) => !existentes.includes(f));
    if (faltantes.length) result.coverage.declared_not_found = faltantes;
  }

  // ── Cobertura por archivo nuevo ──
  const perFile = new Map();
  // El lcov que dejó el corredor de suites.json con la cobertura pedida: rutas relativas a la carpeta de
  // la corrida; lo de fuera de ella (los hooks de git del arnés instalado, por ejemplo) no cuenta.
  // En el motivo va el nombre dentro de la carpeta de la corrida, que es temporal y cambia en cada una.
  const lcovFile = path.join(resultsDir, 'coverage', 'lcov.info');
  const lcovLabel = 'coverage/lcov.info (el lcov del corredor de suites.json)';
  const lcov = runner === 'suites-json'
    ? (existe(lcovFile) ? readLcov(lcovFile, { base: repoRun, within: repoRun, label: lcovLabel, realpath: (p) => rutaReal(p).split('\\').join('/') })
      : { ok: false, reason: 'la corrida de suites.json no dejó reporte de cobertura (falta coverage/lcov.info: el corredor lo deja con --coverage)' })
    : generico ? coberturaGenerica(generico, { repoRun, resultsDir }) : null;
  if (generico && lcov.ok && lcov.unresolved && lcov.unresolved.length) result.coverage.report_files_not_in_project = lcov.unresolved;
  if (runner === 'suites-json') {
    // lo que el número no cubre, dicho en el artefacto (rutas relativas: la copia que viaja no lleva las de la máquina)
    const rel = (p) => (typeof p === 'string' && p ? path.relative(rutaReal(repoRun), rutaReal(p)).split('\\').join('/') : null);
    const resumenSuites = (() => { try { return leerJson(path.join(resultsDir, 'suites.json')); } catch (_) { return null; } })();
    const sc = resumenSuites && esObjeto(resumenSuites.coverage) ? resumenSuites.coverage : null;
    // cerrada con lo guardado de una completa roja (lib/failed-first.js): la cobertura no es de una sola corrida, y se dice
    if (sc && typeof sc.juntada === 'string' && sc.juntada) result.coverage.joined = sc.juntada;
    // cerrada con lo guardado de una completa verde: de qué hora es esa completa y qué cambió después, para
    // que nadie tome la acotada por una completa nueva
    const cerrada = resumenSuites && esObjeto(resumenSuites.cerrada) ? resumenSuites.cerrada : null;
    if (cerrada && cerrada.origen === 'verde') {
      result.completa_at = cerrada.completa || null;
      result.changed_since_full = Array.isArray(cerrada.cambiados) ? cerrada.cambiados : [];
      if (result.suite_green) result.suite_green_by = 'completa-guardada';
    }
    if (sc) {
      result.coverage.suites_without_coverage = {
        without_data: (Array.isArray(sc.without_data) ? sc.without_data : []).map(rel),
        unreadable: (Array.isArray(sc.unreadable) ? sc.unreadable : []).map((u) => ({ ruta: rel(get(u, 'ruta', '')), motivo: get(u, 'motivo', null) })),
      };
    }
    if (lcov.ok && lcov.sourceUnreadable.length) result.coverage.lcov_sources_unreadable = lcov.sourceUnreadable.map(rel);
  }
  try {
    if (runner === 'suites-json' || generico) {
      if (lcov.ok) {
        for (const [ruta, lineas] of lcov.map) {
          const vals = [...lineas.values()];
          if (vals.length) perFile.set(ruta, (vals.filter(Boolean).length / vals.length) * 100);
        }
      }
    } else if (runner === 'dotnet') {
      // SUMAR líneas por archivo DENTRO de cada cobertura (en C# cada método async es una clase aparte con el
      // mismo archivo), y recién ahí max() ENTRE coberturas distintas (un ensamblado que no tocó el archivo lo
      // reporta en 0).
      for (const cobf of buscarArchivos(resultsDir, (nm) => nm === 'coverage.cobertura.xml')) {
        const root = leerXml(fs.readFileSync(cobf, 'utf8'));
        const local = new Map(); // archivo → [líneas cubiertas, líneas totales, mejor line-rate]
        for (const cls of descendientes(root, 'class')) {
          const fn = String(atributo(cls, 'filename', '') || '').split('\\').join('/');
          const lr = atributo(cls, 'line-rate', null);
          if (!fn || lr === null) continue;
          let cov = 0; let tot = 0;
          for (const ln of descendientes(cls, 'line')) {
            tot += 1;
            try {
              if (pyInt(atributo(ln, 'hits', '0') || 0) > 0) cov += 1;
            } catch (e) {
              if (!e.valueError) throw e;
            }
          }
          if (!local.has(fn)) local.set(fn, [0, 0, 0.0]);
          const acc = local.get(fn);
          acc[0] += cov;
          acc[1] += tot;
          acc[2] = pyMax(acc[2], pyFloat(lr) * 100);
        }
        for (const [fn, [cov, tot, bestLr]] of local) {
          // Sin líneas medibles (interfaces, records sin cuerpo): se cae al line-rate declarado, no a un 0 inventado.
          const pct = tot ? (cov / tot) * 100 : bestLr;
          perFile.set(fn, pyMax(perFile.has(fn) ? perFile.get(fn) : 0, pct));
        }
      }
    } else {
      const covf = path.join(repoRun, 'coverage', 'coverage-final.json');
      // sin el paquete de la cobertura, test-gate.sh corrió las pruebas sin ella: quien lee el informe ve por qué
      const faltaCob = process.env.TYCON_TEST_GATE_COVERAGE_MISSING;
      if (!existe(covf) && faltaCob) result.coverage.not_measured = `cobertura no medida: falta ${faltaCob} (instalalo en el repo: npm i -D ${faltaCob})`;
      if (existe(covf)) {
        const d = leerJson(covf);
        for (const [ruta, entry] of Object.entries(d)) {
          const s = get(entry, 's', {});
          if (s && pyLen(s)) {
            const vals = Object.values(s);
            const covered = vals.filter((v) => v > 0).length;
            perFile.set(ruta.split('\\').join('/'), (covered / vals.length) * 100);
          }
        }
      }
    }
  } catch (e) {
    result.coverage.parse_error = String(e && e.message !== undefined ? e.message : e);
  }

  const matched = {};
  for (const nf of newFiles) {
    const base = nf.split('\\').join('/');
    let hit = null;
    // Con una herramienta de lib/test-runners.js el proyecto puede ser una subcarpeta del repo, y git da las rutas desde
    // la raíz del repo o desde la carpeta según el comando: se busca por terminación, como con los demás corredores.
    if (runner === 'suites-json') {
      // las claves del lcov son rutas reales absolutas: sólo calza la del archivo, no un homónimo de otra carpeta
      const objetivo = rutaReal(path.join(repoRun, base)).split('\\').join('/');
      if (perFile.has(objetivo)) hit = perFile.get(objetivo);
    } else {
      for (const [f, pct] of perFile) { if (calzaPorTerminacion(f, base)) { hit = pct; break; } }
    }
    matched[nf] = hit !== null ? redondear1(hit) : null;
  }
  const coveredVals = Object.values(matched).filter((v) => v !== null);
  result.coverage.per_new_file = matched;
  result.coverage.new_files_source = newFilesSource;
  result.coverage.new_files_without_coverage_data = Object.keys(matched).filter((k) => matched[k] === null);
  if (coveredVals.length) {
    const avg = pySum(coveredVals) / coveredVals.length;
    result.coverage.new_files_pct = redondear1(avg);
    result.coverage.meets_threshold = avg >= covMin;
  } else if ((runner === 'suites-json' || generico) && !lcov.ok) {
    // sin el lcov del corredor (no se pidió la cobertura, o quedó vacío o ilegible): se dice cuál y por qué
    result.coverage.no_cross_check = `sin cruce de cobertura: ${lcov.reason}`;
  } else if (!newFiles.length) {
    result.coverage.no_cross_check = 'sin cruce de cobertura: git no reporta archivos nuevos'
      + (declaredNew.length ? ' y la story no declara `files_to_create` existentes'
        : storyId && storyId !== 'unknown' ? ' y la story no declara `files_to_create`'
          : ' y no se pasó la ruta de la story (\\$2) para caer a `files_to_create`');
  } else {
    result.coverage.no_cross_check = 'sin cruce de cobertura: hay archivos nuevos pero ninguno aparece en el reporte de cobertura';
  }

  // ── Cobertura de las LÍNEAS TOCADAS ──
  // El denominador son las líneas que la story agregó o modificó desde la BASE (argumentos 15 y 16) que el reporte
  // lista como ejecutables. Una línea que el reporte no lista no entra; un archivo tocado sin datos se lista aparte;
  // sin base, sin diff, sin reporte o con un corredor sin cobertura → null CON MOTIVO; no frena hasta OBS_HASTA.
  const baseRef = arg(14) !== undefined ? arg(14) : null; // null = llamada sin base
  let baseInfoError = null;
  let baseInfo;
  try {
    baseInfo = arg(15) !== undefined && pyStrip(arg(15)) ? JSON.parse(arg(15)) : {};
    if (!esObjeto(baseInfo)) {
      baseInfoError = 'la descripción de la base no es un objeto JSON';
      baseInfo = {};
    }
  } catch (e) {
    baseInfoError = `la descripción de la base es ilegible (${e.message})`;
    baseInfo = {};
  }
  const cov = result.coverage;
  cov.touched_lines_pct = null;
  cov.touched_lines = null;
  cov.touched_files_without_coverage_data = [];
  const descartadasCrudas = get(baseInfo, 'descartadas') || [];
  cov.touched_base = {
    ref: baseRef || null, source: get(baseInfo, 'source', null),
    descartadas: typeof descartadasCrudas === 'string' ? Array.from(descartadasCrudas)
      : Array.isArray(descartadasCrudas) ? descartadasCrudas.slice() : Object.keys(descartadasCrudas),
  };
  if (baseInfoError) cov.touched_base.descartadas.push({ source: 'test-gate', motivo: baseInfoError });
  cov.touched_files_ambiguous = [];
  cov.touched_files_unreadable = [];
  cov.observacion = {
    frena: false, hasta: OBS_HASTA,
    nota: 'el 75 % sobre las líneas tocadas se observa sin frenar; cada corrida deja en gates.log si habría frenado',
  };
  let touchedMotivo = null;

  const git = (top, args) => correrGit(['-C', top, '-c', 'core.quotePath=false', ...args], 30000);
  const real = coverageKey;
  const resolverClave = (k, bases) => {
    if (path.isAbsolute(k)) return real(k);
    for (const b of bases) { const cand = path.join(b, k); if (existe(cand)) return real(cand); }
    return k;
  };

  /** {ruta relativa al toplevel: Set(líneas)} con lo agregado/modificado desde `ref` + lo no trackeado. */
  const lineasTocadas = (repoDir, ref, ilegibles) => {
    let r = git(repoDir, ['rev-parse', '--show-toplevel']);
    if (r.returncode !== 0) throw new Error('la carpeta medida no es un repo git');
    const top = pyStrip(r.stdout);
    // Con detección de renombres (-M): un archivo movido aporta sólo lo que cambió. Los prefijos `a/` y `b/` de siempre,
    // aunque la máquina diga otra cosa (`diff.noprefix`, `diff.mnemonicPrefix`).
    r = git(top, ['-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', 'diff', '--no-color', '--no-ext-diff', '-M', '-U0', ref, '--']);
    if (r.returncode !== 0) throw new Error(`git diff contra ${ref.slice(0, 12)} falló: ${pyStrip(r.stderr || '').slice(0, 200)}`);
    const out = new Map();
    let actual = null;
    for (const ln of splitlines(r.stdout)) {
      if (ln.startsWith('+++ ')) {
        // con un espacio en la ruta, git cierra la línea con un TAB
        const dest = ln.slice(4).replace(/\t$/, '');
        actual = dest === '/dev/null' ? null : (dest.startsWith('b/') ? dest.slice(2) : dest);
      } else if (ln.startsWith('@@') && actual) {
        const m = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(ln);
        if (m) {
          const ini = parseInt(m[1], 10); const cant = m[2] !== undefined ? parseInt(m[2], 10) : 1;
          if (cant > 0) {
            if (!out.has(actual)) out.set(actual, new Set());
            for (let k = ini; k < ini + cant; k++) out.get(actual).add(k);
          }
        }
      }
    }
    r = git(top, ['ls-files', '--others', '--exclude-standard', '-z']);
    if (r.returncode !== 0) throw new Error(`git ls-files falló: ${pyStrip(r.stderr || '').slice(0, 200)}`);
    for (const f of r.stdout.split('\0').filter(Boolean)) {
      let nLineas;
      try {
        const txt = fs.readFileSync(path.join(top, f), 'utf8');
        // las líneas como las cuenta Python al iterar un archivo de texto: \n, \r\n y \r cortan
        nLineas = txt === '' ? 0 : (txt.match(/\r\n|\r|\n/g) || []).length + (/[\r\n]$/.test(txt) ? 0 : 1);
      } catch (_) {
        // No se cuenta, pero se NOMBRA: un archivo nuevo que no se pudo leer no desaparece en silencio.
        ilegibles.push(f);
        continue;
      }
      if (nLineas) out.set(f, new Set(Array.from({ length: nLineas }, (_, k) => k + 1)));
    }
    return { top, tocadas: out };
  };

  /** Las líneas tocadas de los dos repos del árbol armado, cada uno contra su base; `top` es el árbol. */
  const treeTouchedLines = (archivo, repoDir, ilegibles) => {
    let bases;
    try { bases = JSON.parse(fs.readFileSync(archivo, 'utf8')).bases; } catch (e) {
      throw new Error(`no pude leer las bases del árbol armado (${archivo}): ${e.message}`);
    }
    if (!Array.isArray(bases) || !bases.length) throw new Error(`${archivo} no trae las bases de los dos repos`);
    const out = new Map();
    for (const b of bases) {
      if (!b || !b.repo || !b.ref) throw new Error(`no hay base contra la que comparar en ${(b && b.repo) || 'un repo del árbol'}`);
      for (const [f, ls] of lineasTocadas(b.repo, b.ref, ilegibles).tocadas) {
        if (!out.has(f)) out.set(f, new Set());
        for (const l of ls) out.get(f).add(l);
      }
    }
    const r = git(repoDir, ['rev-parse', '--show-toplevel']);
    if (r.returncode !== 0) throw new Error('el árbol armado no es un repo git');
    return { top: pyStrip(r.stdout), tocadas: out };
  };

  /** {ruta del reporte: Map(línea → cubierta)}. Lanza si el reporte existe y no se puede leer. */
  const mapaDeLineas = () => {
    if (runner === 'suites-json' || generico) {
      if (!lcov.ok) throw new Error(lcov.reason);
      return lcov.map;
    }
    const mapa = new Map();
    if (runner === 'dotnet') {
      const cobs = buscarArchivos(resultsDir, (nm) => nm === 'coverage.cobertura.xml');
      if (!cobs.length) throw new Error('la corrida no dejó reporte de cobertura (coverage.cobertura.xml)');
      for (const cobf of cobs) {
        const root = leerXml(fs.readFileSync(cobf, 'utf8'));
        const fuentes = descendientes(root, 'source').map((x) => pyStrip(x.text || '')).filter(Boolean);
        for (const cls of descendientes(root, 'class')) {
          const fn = String(atributo(cls, 'filename', '') || '').split('\\').join('/');
          if (!fn) continue;
          const clave = resolverClave(fn, fuentes);
          if (!mapa.has(clave)) mapa.set(clave, new Map());
          const dst = mapa.get(clave);
          for (const l of descendientes(cls, 'line')) {
            let nro; let hit;
            try {
              nro = pyInt(atributo(l, 'number', null));
              hit = pyInt(atributo(l, 'hits', '0') || 0) > 0;
            } catch (e) {
              if (e.valueError || e.typeError) continue;
              throw e;
            }
            // entre clases y entre ensamblados: una línea está cubierta si ALGUNO la ejecutó
            dst.set(nro, (dst.has(nro) ? dst.get(nro) : false) || hit);
          }
        }
      }
    } else {
      const covf = path.join(repoRun, 'coverage', 'coverage-final.json');
      // sin el paquete de la cobertura, test-gate.sh corrió las pruebas sin ella: se dice cuál falta
      const falta = process.env.TYCON_TEST_GATE_COVERAGE_MISSING;
      if (!existe(covf)) throw new Error(falta ? `cobertura no medida: falta ${falta} (instalalo en el repo: npm i -D ${falta})` : 'la corrida no dejó reporte de cobertura (coverage/coverage-final.json)');
      const d = leerJson(covf);
      for (const [ruta, entry] of Object.entries(d)) {
        const sm = get(entry, 'statementMap') || {};
        const s = get(entry, 's') || {};
        const dst = new Map();
        // Igual que istanbul: una línea es medible si una sentencia EMPIEZA en ella.
        for (const [k, loc] of Object.entries(sm)) {
          let nro;
          try {
            if (!esObjeto(loc) || !esObjeto(loc.start) || !('line' in loc.start)) continue;
            nro = pyInt(loc.start.line);
          } catch (e) {
            if (e.valueError || e.typeError) continue;
            throw e;
          }
          dst.set(nro, (dst.has(nro) ? dst.get(nro) : false) || (get(s, k, 0) || 0) > 0);
        }
        if (dst.size) mapa.set(resolverClave(ruta.split('\\').join('/'), [repoRun]), dst);
      }
    }
    return mapa;
  };

  /**
   * (datos, "ok") · (null, "sin-datos") · (null, "ambiguo"). Una clave ABSOLUTA sólo calza por igualdad exacta; una
   * relativa que no se pudo ubicar calza sólo si CONTIENE toda la ruta tocada y es la ÚNICA candidata.
   */
  const buscar = (mapa, top, rel) => {
    const objetivo = real(path.join(top, rel));
    if (mapa.has(objetivo)) return [mapa.get(objetivo), 'ok'];
    if (mapa.has(rel)) return [mapa.get(rel), 'ok'];
    const cands = [...mapa.keys()].filter((k) => !path.isAbsolute(k) && k.endsWith('/' + rel));
    if (cands.length === 1) return [mapa.get(cands[0]), 'ok'];
    if (cands.length > 1) return [null, 'ambiguo'];
    return [null, 'sin-datos'];
  };

  if (baseRef === null) {
    touchedMotivo = 'sin cruce de líneas tocadas: test-gate no pasó una base al parser';
  } else if (runner === 'node-test') {
    touchedMotivo = `sin cruce de líneas tocadas: el runner ${runner} no produce cobertura`;
  } else if (!baseRef) {
    const razones = cov.touched_base.descartadas.filter(esObjeto).map((x) => String(get(x, 'motivo', ''))).join('; ');
    touchedMotivo = 'sin cruce de líneas tocadas: no hay base contra la que comparar' + (razones ? ` (${razones})` : '');
  } else {
    try {
      const ilegibles = [];
      // En el árbol armado del privado adelgazado (lo público encima de la punta del privado), el diff contra
      // la base del privado trae el público entero como «tocado». Las líneas se cuentan en cada repo contra SU base
      // (las de lib/private-tree.js touched) y se miran en el árbol, donde las rutas son las mismas.
      const touched = process.env.TYCON_TEST_GATE_TREE_TOUCHED
        ? treeTouchedLines(process.env.TYCON_TEST_GATE_TREE_TOUCHED, repoRun, ilegibles)
        : lineasTocadas(repoRun, baseRef, ilegibles);
      const { top } = touched;
      const todas = touched.tocadas;
      cov.touched_files_unreadable = ordenar(ilegibles);
      // El alcance es la carpeta que se TESTEÓ (repo_run), no el contenedor.
      const pref = path.relative(rutaReal(top), rutaReal(repoRun)).split('\\').join('/');
      const tocadas = new Map([...todas].filter(([f]) => codeRe.test(f) && !esPrueba(f)
        && (pref === '.' || pref === '' || f.startsWith(pref + '/'))));
      if (!tocadas.size) {
        touchedMotivo = `sin cruce de líneas tocadas: no hay líneas de código tocadas desde ${cov.touched_base.source || 'la base'} (${baseRef.slice(0, 12)})`;
      } else {
        const mapa = mapaDeLineas();
        const per = {}; const sinDatos = []; const ambiguos = [];
        let cTot = 0; let mTot = 0;
        for (const f of ordenar([...tocadas.keys()])) {
          const [lm, como] = buscar(mapa, top, f);
          if (lm === null) {
            sinDatos.push(f);
            if (como === 'ambiguo') ambiguos.push(f);
            continue;
          }
          const med = [...tocadas.get(f)].filter((l) => lm.has(l));
          const cub = med.filter((l) => lm.get(l)).length;
          per[f] = { covered: cub, measurable: med.length, pct: med.length ? redondear1((cub / med.length) * 100) : null };
          cTot += cub;
          mTot += med.length;
        }
        cov.touched_files_without_coverage_data = sinDatos;
        cov.touched_files_ambiguous = ambiguos;
        cov.touched_lines = { covered: cTot, measurable: mTot, per_file: per };
        if (mTot) cov.touched_lines_pct = redondear1((cTot / mTot) * 100);
        else if (!Object.keys(per).length) touchedMotivo = 'sin cruce de líneas tocadas: ninguno de los archivos tocados aparece en el reporte de cobertura';
        else touchedMotivo = 'sin cruce de líneas tocadas: el reporte no lista como ejecutable ninguna de las líneas tocadas';
      }
    } catch (e) {
      cov.touched_lines = null;
      touchedMotivo = `sin cruce de líneas tocadas: ${e && e.message !== undefined ? e.message : e}`;
    }
  }

  // las suites de la historia no corrieron: el código de la historia saldría de la cuenta y el porcentaje mentiría
  if (process.env.TYCON_TEST_GATE_AFTER_MAIN === '1') {
    cov.touched_lines = null;
    cov.touched_lines_pct = null;
    touchedMotivo = 'sin cruce de líneas tocadas: esta corrida eligió sólo lo que trajo main; la cobertura de la historia la midió la corrida anterior';
  }
  if (touchedMotivo) cov.touched_no_cross_check = touchedMotivo;
  if (cov.touched_lines_pct !== null) {
    cov.threshold_basis = 'touched_lines';
    cov.meets_threshold = cov.touched_lines_pct >= covMin;
  } else if (get(cov, 'new_files_pct') !== null && get(cov, 'new_files_pct') !== undefined) {
    cov.threshold_basis = 'new_files';
  } else {
    cov.threshold_basis = null;
  }

  // Constancia de la observación en gates.log — sólo nombre y estado (lo único que lee el reductor), más el repo.
  // Ni porcentajes ni rutas de archivos. Una llamada sin base no escribe: no es una corrida del gate.
  if (baseRef !== null) {
    try {
      const estado = cov.touched_lines_pct === null ? 'no-medido' : (cov.meets_threshold ? 'cumple' : 'habria-frenado');
      const sd = path.join(stateDirOf(os.homedir()));
      fs.mkdirSync(sd, { recursive: true });
      const linea = {
        ts: new Date().toISOString().replace(/\.\d{3}Z$/, '.000Z'),
        // Si bash no pudo resolverla, la MISMA cadena que lib/session-id.js (Claude → banco → Codex).
        sessionId: process.env.GATE_SESSION_ID || process.env.CLAUDE_CODE_SESSION_ID
          || process.env.TYCON_SESSION_ID || process.env.CODEX_SESSION_ID || '_nosession',
        repoPath: repo, name: 'cobertura-tocada', status: estado, storyId,
      };
      fs.appendFileSync(path.join(sd, 'gates.log'), JSON.stringify(linea) + '\n', 'utf8');
    } catch (e) {
      process.stderr.write(`[test-gate] ⚠️  no pude dejar la constancia de cobertura-tocada en gates.log (${e.message})\n`);
    }
  }

  fs.writeFileSync(outFile, JSON.stringify(result, null, 2), 'utf8');
  process.stdout.write(`[test-gate] Artefacto: ${outFile}\n`);

  // La copia que VIAJA: `.advisors/tests-result.json` está en el .gitignore, así que se pierde con
  // cualquier limpieza y no existe en otra máquina ni en CI; sin él runtime-matrix.js no cuenta ningún test como
  // evidencia. La copia va al evidence-dir de la story y lleva SÓLO lo que la matriz lee.
  const claveCopia = process.env.TYCON_EVIDENCE_KEY || storyId;
  // La clave nombra un archivo: sólo letras, números y `. _ + ~ -`, sin `..` (una barra la escribiría afuera).
  const claveSegura = !!claveCopia && /^[A-Za-z0-9][A-Za-z0-9._+~-]*$/.test(String(claveCopia)) && !String(claveCopia).includes('..');
  if (storyId && !claveSegura) {
    process.stderr.write(`[test-gate] ⚠️  la copia sellada NO se escribe: «${claveCopia}» no sirve para nombrar evidencia\n`);
  } else if (storyId && process.env.TYCON_EVIDENCE_KEY_FAILED) {
    process.stderr.write(`[test-gate] ⚠️  la copia sellada NO se escribe: no se pudo calcular la clave de la evidencia (${process.env.TYCON_EVIDENCE_KEY_FAILED.trim()})\n`);
  } else if (storyId) {
    try {
      const evDir = process.env.TYCON_EVIDENCE_DIR || path.join(repo, '.advisors', 'dod-runtime');
      fs.mkdirSync(evDir, { recursive: true });
      const sellada = {
        kind: 'tests-result-sellado',
        story_id: storyId,
        ts: get(result, 'ts', null),
        runner: get(result, 'runner', null),
        suite_exit: get(result, 'suite_exit', null),
        suite_green: get(result, 'suite_green', null),
        halted: get(result, 'halted', null),
        totals: get(result, 'totals', null),
        coverage: get(result, 'coverage', null),
        provenance: get(result, 'provenance', null),
        _por_que: 'copia que VIAJA de .advisors/tests-result.json, que git ignora. Sin ella, en otra '
          + 'máquina o tras una limpieza ningún test de la tabla cuenta como evidencia y la story '
          + 'no se puede cerrar (caso 2026-09-06, stories 2.2 y 2.3 del arnés). Sólo los campos '
          + 'que runtime-matrix.js lee: sin rutas absolutas ni datos de la máquina.',
      };
      // Nombrada con la CLAVE de la evidencia, que test-gate.sh calcula desde la ruta de la
      // story y deja en TYCON_EVIDENCE_KEY: con un número repetido en el repo, `<id>-tests-result.json`
      // sería de cualquiera de las stories que lo comparten. Sin la variable, el id.
      const dest = path.join(evDir, `${claveCopia}-tests-result.json`);
      fs.writeFileSync(dest, JSON.stringify(sellada, null, 2), 'utf8');
      process.stdout.write(`[test-gate] Copia que viaja: ${dest}\n`);
    } catch (e) { // nunca rompe el gate: el artefacto original ya está escrito
      process.stderr.write(`[test-gate] ⚠️  no pude dejar la copia que viaja (${e.message})\n`);
    }
  }
  process.stdout.write(`[test-gate] suite_exit=${suiteExit} totals=${JSON.stringify(result.totals)} new_files_pct=${result.coverage.new_files_pct} touched_lines_pct=${cov.touched_lines_pct}`
    + (newFilesSource ? ` (archivos nuevos: ${newFilesSource})` : '') + '\n');
  if (result.coverage.no_cross_check) process.stderr.write(`[test-gate] ⚠️  ${result.coverage.no_cross_check}\n`);
  if (cov.touched_no_cross_check) process.stderr.write(`[test-gate] ⚠️  ${cov.touched_no_cross_check}\n`);
  return result;
}

// OBS_HASTA sale de acá y de ningún otro lado: el tablero la importa para decir si la observación venció.
/** Una ruta termina en la otra en un límite de carpeta: `web/src/a.js` calza con `src/a.js`, `mysrc/a.js` no. */
function calzaPorTerminacion(a, b) {
  return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
}

module.exports = { informe, coberturaGenerica, coverageKey, calzaPorTerminacion, nombresDeFallas, leerXml, descendientes, redondear1, rutaReal, buscarArchivos, contarTrx, clasificarSalteadas, OBS_HASTA, isCodeFile, resolverUmbral };

if (require.main === module) {
  try {
    informe(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`[test-gate] el informe falló: ${e && e.stack ? e.stack : e}\n`);
    process.exit(1);
  }
}
