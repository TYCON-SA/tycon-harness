'use strict';
/**
 * lane-test-gate.js — las pruebas de un camino corto con un modo sin historia.
 *
 * En «Cambio chico» y «Urgencia» las pruebas no las elige la sesión: `marker.js adhoc test` corre el portón de pruebas
 * (`test-gate.sh <repo> --touched`, la forma del paso «Correr las pruebas»), con la base del carril, y anota en el carril
 * lo tocado: por cada archivo de código tocado, sus líneas tocadas cubiertas y medibles, los archivos sin datos de
 * cobertura y el motivo si no hubo cruce. Lo que se hace con eso lo decide `adhoc-touched-tests.js`, que sólo lee el
 * carril.
 *
 * Vive en la capa del pipeline: la de las decisiones no carga el portón ni su informe.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const PORTON = path.join(__dirname, '..', 'test-gate.sh');
const ES_SHA = /^[0-9a-f]{7,64}$/i;
// las variables con que el portón elige qué correr, cuánto, con qué umbral mide y dónde deja su informe: las suyas, las
// de adentro del guion que lee si vienen puestas (la carpeta que corre, la herramienta, la suite entera) y la que hace
// que bash cargue otro guion antes
const DEL_PORTON = /^(TYCON_(COVERAGE_\w+|TEST_SCOPE|TEST_GATE_\w+|GATE_\w+|FULL_SUITE|EVIDENCE_\w+)|REPO_RUN|GENERICO|BASH_ENV)$/;

/** Lo tocado, sacado del informe del portón (`tests-result.json`): sólo lo que decide el freno. Nunca tira. */
function tocadoDe(resultado) {
  const cov = resultado && typeof resultado === 'object' && resultado.coverage && typeof resultado.coverage === 'object' ? resultado.coverage : null;
  if (!cov) return { porArchivo: {}, sinDatos: [], sinCruce: 'el portón no dejó la cobertura de lo tocado' };
  const per = cov.touched_lines && cov.touched_lines.per_file && typeof cov.touched_lines.per_file === 'object' ? cov.touched_lines.per_file : {};
  const porArchivo = {};
  for (const [f, v] of Object.entries(per)) {
    if (!v || typeof v !== 'object') continue;
    porArchivo[f] = { cubiertas: Number(v.covered) || 0, medibles: Number(v.measurable) || 0 };
  }
  // un archivo tocado que el portón no pudo leer tampoco tiene datos: no se da por probado
  const lista = (x) => (Array.isArray(x) ? x.map(String) : []);
  const sinDatos = [...new Set([...lista(cov.touched_files_without_coverage_data), ...lista(cov.touched_files_unreadable)])];
  const motivo = typeof cov.touched_no_cross_check === 'string' && cov.touched_no_cross_check ? cov.touched_no_cross_check : null;
  // un informe con cobertura pero sin lo tocado no dice que esté probado: cuenta como sin cruce
  const sinCruce = motivo || (!cov.touched_lines && !sinDatos.length ? 'el informe del portón no trae lo tocado' : null);
  return { porArchivo, sinDatos, sinCruce, ...(typeof cov.touched_lines_pct === 'number' ? { porcentaje: cov.touched_lines_pct } : {}) };
}

// decisión 345: lo que una prueba simula cuenta como probado, y una pantalla que el repo no mide o que no tiene pruebas
// no se exige. Las pruebas se buscan en la copia (también las nuevas sin agregar), por el nombre de su archivo
const PRUEBAS = ['*Test*.cs', '*test*.cs', '*.test.*', '*.spec.*', '*__tests__*'];
const PANTALLA = /\.(tsx|jsx|vue|svelte|cshtml|razor)$/i;
// .NET: un doble o una base de prueba; Jest y Vitest: el acceso simulado
const DOBLE_NET = 'Mock<|Substitute\\.For|Fake|UseInMemoryDatabase|Sqlite|Testcontainers|MsSqlContainer';
const DOBLE_JS = "jest\\.mock\\(|vi\\.mock\\(|['\"]msw(/|['\"])";
const TOPE_DE_ARCHIVOS = 50;
const aRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// el código de un proyecto de pantallas (su package.json más cercano usa un framework de pantallas) es parte de la pantalla
const DE_PANTALLAS = /^(react|react-dom|vue|svelte|@angular\/core|next|preact|solid-js)$/;
const CODIGO_JS = /\.[cm]?[jt]sx?$/i;

/**
 * ¿El package.json más cercano a `f`, sin salir de `repo`, usa un framework de pantallas? Uno que no se lee, no; una ruta
 * absoluta o que sube de carpeta, tampoco: no se mira afuera del repo.
 */
function deUnProyectoDePantallas(repo, f) {
  if (path.isAbsolute(f) || f.split(/[\\/]/).includes('..')) return false;
  for (let d = path.dirname(f); ; d = path.dirname(d)) {
    let pkg = null;
    try { pkg = JSON.parse(fs.readFileSync(path.join(repo, d, 'package.json'), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') return false; }
    if (pkg) return [pkg.dependencies, pkg.devDependencies, pkg.peerDependencies].some((x) => x && typeof x === 'object' && Object.keys(x).some((k) => DE_PANTALLAS.test(k)));
    if (d === '.' || d === path.dirname(d)) return false;
  }
}

/**
 * Lo no cubierto de `tocado` que no se exige: `{ simuladas, noExigidas, sinSaber }`. `simuladas`: el archivo .cs cuya
 * clase o interfaz nombra una prueba con un doble o una base de prueba, o el módulo que una prueba importa y cuyo acceso
 * simula. `noExigidas`: la pantalla sin datos de cobertura o que ninguna prueba importa, y el código sin datos de un
 * proyecto de pantallas. `sinSaber`: por qué no se pudo leer las pruebas; entonces no se sabe, y la decisión lo deja
 * escrito sin anotar ningún archivo. Mira hasta `TOPE_DE_ARCHIVOS`: los que pasan el tope se anotan como siempre. Sólo
 * lee con `git grep` y los package.json. Nunca tira.
 */
function loQueNoSeExige({ repo, tocado } = {}) {
  const t = tocado && typeof tocado === 'object' ? tocado : {};
  const porArchivo = t.porArchivo && typeof t.porArchivo === 'object' ? t.porArchivo : {};
  const sinCubrir = Object.keys(porArchivo).filter((f) => (Number(porArchivo[f].medibles) || 0) > 0 && (Number(porArchivo[f].cubiertas) || 0) === 0);
  const sinDatos = Array.isArray(t.sinDatos) ? t.sinDatos.map(String) : [];
  const candidatos = [...new Set([...sinCubrir, ...sinDatos])].sort().slice(0, TOPE_DE_ARCHIVOS);
  const r = { simuladas: [], noExigidas: [], sinSaber: null };
  if (!candidatos.length) return r;
  // `git grep -l` sale con 1 si no encontró nada; con otro código no se pudo leer. Con `-z`, cada ruta tal cual y
  // separada por un nulo: sin él, git cita la ruta con una tilde o una eñe y la segunda búsqueda no la encuentra
  const { runGit } = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js'));
  const grep = (args, en = PRUEBAS) => {
    const g = runGit(repo, ['grep', '-l', '-z', '-I', '--untracked', ...args, '--', ...en], { timeout: 30000, maxBuffer: 64 * 1024 * 1024 });
    if (g.error || (g.status !== 0 && g.status !== 1)) throw new Error(`no pude leer las pruebas de ${path.basename(String(repo))} (${g.err.split('\n')[0] || `salió con ${g.status}`})`);
    return g.ok ? g.out.split('\0').filter(Boolean) : [];
  };
  try {
    for (const f of candidatos) {
      const net = /\.cs$/i.test(f);
      // en .NET, la clase: lo de antes del primer punto (`Servicio.Parte.cs` es la clase parcial `Servicio`); si no, el
      // módulo sin su extensión (`api.service.ts` se importa como `./api.service`)
      const nombre = net ? path.basename(f).split('.')[0] : path.basename(f).replace(/\.[^.]*$/, '');
      if (!nombre) continue;
      if (sinDatos.includes(f) && CODIGO_JS.test(f) && deUnProyectoDePantallas(repo, f)) { r.noExigidas.push(f); continue; }
      if (PANTALLA.test(f)) {
        const importan = sinDatos.includes(f) ? [] : grep(['-E', `[/'"]${aRegex(nombre)}(\\.[a-z]+)?['"]`]);
        if (!importan.length) r.noExigidas.push(f);
        continue;
      }
      // el nombre, como texto literal; las pruebas que lo nombran, como rutas literales (un `[` en el nombre no es patrón)
      const nombran = net ? grep(['-w', '-F', '-e', nombre, '-e', `I${nombre}`]) : grep(['-E', `[/'"]${aRegex(nombre)}(\\.[cm]?[jt]sx?)?['"]`]);
      if (nombran.length && grep(['-E', net ? DOBLE_NET : DOBLE_JS], nombran.map((p) => `:(literal)${p}`)).length) r.simuladas.push(f);
    }
  } catch (e) {
    return { simuladas: [], noExigidas: [], sinSaber: e.message };
  }
  return r;
}

/** La base del carril para el repo, si quedó anotada con un commit; si no, el portón busca la suya. */
function baseDelCarril(carril, repo, mismoRepo = (a, b) => a === b) {
  const bases = (carril && carril.bases) || {};
  const clave = Object.keys(bases).find((k) => mismoRepo(k, repo));
  const sha = clave && bases[clave] && bases[clave].sha;
  return typeof sha === 'string' && ES_SHA.test(sha) ? sha : null;
}

/**
 * Con qué se lanza el portón, sin consola: el guion mismo como programa (`#!/usr/bin/env bash`) y, en Windows, el bash de
 * Git encontrado con el guion de primer argumento: no el primero del PATH, que puede ser el lanzador de WSL y no lee una
 * ruta C:\…. Sin él no se lanza otro. `{ file, args }` o `{ file: null, error }`.
 */
function lanzamientoDelPorton(porton, repo, lanzamiento = {}) {
  const args = [repo, '--touched'];
  if ((lanzamiento.platform || process.platform) !== 'win32') return { file: porton, args };
  const bash = require('./portable-tools.js').gitBashFor({ ...lanzamiento, cwd: repo });
  if (bash.path) return { file: bash.path, args: [porton, ...args] };
  return { file: null, error: `no lanzo el portón en Windows sin el bash de Git for Windows (el primero del PATH puede ser el lanzador de WSL): ${bash.reason || 'sin motivo'}` };
}

/**
 * Corre el portón sobre `repo` con `--touched` y devuelve `{ codigo, salida, tocado }`. `salida` es lo que imprimió;
 * `tocado`, lo que dice su informe (`tocadoDe`). Sin informe (el portón no corrió o salió antes de escribirlo), `tocado`
 * dice por qué. `porton` (otro guion con la misma forma) y `lanzamiento` (lo que recibe `runCheckLaunch`: la plataforma,
 * la búsqueda del bash de Git) son para las pruebas. Nunca tira.
 */
function correr({ repo, base = null, porton = PORTON, lanzamiento = {} } = {}) {
  // lo que decide qué corre el portón y contra qué mide lo pone el carril, nunca el entorno de la sesión: una base, un
  // alcance, una parte o un archivo de salida traídos de afuera podrían dejarlo sin nada tocado
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (DEL_PORTON.test(k)) delete env[k];
  if (base) env.TYCON_COVERAGE_BASE = base;
  const informe = path.join(repo, '.advisors', 'tests-result.json');
  let antes = null;
  try { antes = fs.statSync(informe).mtimeMs; } catch (_) { antes = null; }
  const lanzar = lanzamientoDelPorton(porton, repo, lanzamiento);
  if (!lanzar.file) return { codigo: 127, salida: lanzar.error, tocado: { porArchivo: {}, sinDatos: [], sinCruce: `el portón no se pudo lanzar: ${lanzar.error}` } };
  const r = spawnSync(lanzar.file, lanzar.args, { cwd: repo, env, encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
  const salida = `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}`;
  const codigo = r.error ? 127 : (r.status === null ? 1 : r.status);
  let resultado = null;
  try {
    // un informe que quedó de otra corrida no cuenta: tiene que ser de ésta
    if (fs.statSync(informe).mtimeMs !== antes) resultado = JSON.parse(fs.readFileSync(informe, 'utf8'));
  } catch (_) { resultado = null; }
  const tocado = resultado ? tocadoDe(resultado) : { porArchivo: {}, sinDatos: [], sinCruce: `el portón no dejó su informe (salió con ${codigo})` };
  return { codigo, salida, tocado: { ...tocado, ...loQueNoSeExige({ repo, tocado }) } };
}

module.exports = { correr, tocadoDe, loQueNoSeExige, baseDelCarril, lanzamientoDelPorton, PORTON };
