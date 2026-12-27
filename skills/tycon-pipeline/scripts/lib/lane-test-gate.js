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
  return { codigo, salida, tocado };
}

module.exports = { correr, tocadoDe, baseDelCarril, lanzamientoDelPorton, PORTON };
