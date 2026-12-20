'use strict';
/**
 * risk-score.js — el puntaje de riesgo del cambio de una ejecución (T-566): un número de 0 a 1 con reglas fijas que se ven.
 *
 * Por qué existe. La persona aprueba el pull request en la ventana de permiso con la evidencia de la ejecución (pruebas,
 * revisores, pase, hallazgos). Le faltaba ver POR QUÉ un cambio es delicado: «toca producción», «cambia código sin
 * pruebas». La idea es el puntaje de riesgo de Kojo (xavidop/kojo), con las reglas del arnés.
 *
 * Las reglas, de la más alta a la más baja. Vale la más alta que se cumple, y se listan todas las que se cumplen:
 *   1,0  `critico-abierto`     quedan hallazgos críticos sin corregir, refutar ni eximir (findings.json de la ejecución);
 *   0,9  `riesgo-alto:<regla>` un archivo cumple la regla de riesgo alto de la historia (risk-paths.js: rutas sensibles,
 *                              superficie compartida, producción, portón o instalador o migración, controles);
 *   0,6  `dependencias`        cambia un manifiesto de dependencias (`esManifiesto` de risk-paths.js);
 *   0,45 `codigo-sin-pruebas`  cambia código y ninguna prueba;
 *   0,3  `superficie`          cambia más de LIMITE_TRIVIAL archivos (el tope de la clase «trivial» de run-change.js);
 *   0,1  `chico`               ninguna de las anteriores.
 * Lo de `.advisors/` lo escribe el pipeline y no cuenta (como en run-change.js).
 *
 * Nunca inventa un número: sin poder leer los archivos de un repo, o sin cambios propios, sale `no_medido` con su motivo.
 * Sin findings.json la regla de críticos no se puede mirar y se dice (`sin_hallazgos`), pero el resto se mide.
 * Es un AVISO: no frena nada. Lo anota el cierre de «Preparar el pull request» (marker-complete-step.js) junto a la foto,
 * y lo muestran la ventana del pedido (save-ok.js, `evidenciaDelPedido`) y el detalle de Ejecuciones.
 *
 *   puntaje({ repos, findings, archivosDe }) → { estado: 'medido', valor, linea, reglas: [{ id, valor, detalle }],
 *     archivos, sin_hallazgos } · { estado: 'no_medido', motivo }
 *   linea(p) → «0,9 — toca riesgo alto (controles: scripts/x.js)» · «no medido (<motivo>)»
 */
const path = require('path');
const { spawnSync } = require('child_process');
const RP = require('./risk-paths.js');
const { slashPath } = require('./path-resolver.js');

const LIMITE_TRIVIAL = 6;
const BASE = 'origin/main';
const DE_LA_EVIDENCIA = /(^|\/)\.advisors\//;
// código: lo que corre (no la documentación, los datos ni la configuración suelta)
const RE_CODIGO = /\.(c|m)?(js|ts)x?$|\.(cs|py|go|java|kt|rb|php|sh|ps1|sql|vue|svelte)$/i;
// una prueba es CÓDIGO con forma de prueba: en una carpeta de pruebas, o con un nombre de prueba de los lenguajes del
// equipo. `specs/` no cuenta como carpeta (ahí viven las historias), y en C# el sufijo va con mayúscula y pegado a otra
// palabra (`UserTests.cs`, no `Latest.cs`)
const RE_FORMA_DE_PRUEBA = /(^|\/)(tests?|__tests__|e2e)\/|\.(test|spec)\.[^/]+$|(^|\/)test_[^/]+\.py$|_(test|spec)\.(go|py|rb)$|[A-Za-z0-9]Tests?\.cs$/;
const esPrueba = (f) => RE_CODIGO.test(f) && RE_FORMA_DE_PRUEBA.test(f);
const VALORES = Object.freeze({ 'critico-abierto': 1, 'riesgo-alto': 0.9, dependencias: 0.6, 'codigo-sin-pruebas': 0.45, superficie: 0.3, chico: 0.1 });
const CERRADO = new Set(['fixed', 'refuted', 'waived']);

/** Los archivos que cambió la rama contra main, más los sin seguimiento: `{ archivos }` o `{ error }`. */
function archivosDeGit(repo) {
  const git = (args) => spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  const mb = git(['merge-base', BASE, 'HEAD']);
  if (mb.status !== 0 || !mb.stdout.trim()) return { error: `no pude ubicar dónde salió la rama de ${BASE}` };
  const d = git(['diff', '--name-only', '-z', '--no-renames', mb.stdout.trim()]);
  if (d.status !== 0) return { error: `no pude leer el cambio contra ${BASE}` };
  const u = git(['ls-files', '-z', '--others', '--exclude-standard']);
  if (u.status !== 0) return { error: 'no pude listar los archivos sin seguimiento' };
  return { archivos: [...new Set([...d.stdout.split('\0'), ...u.stdout.split('\0')].filter(Boolean))] };
}

/** Los críticos abiertos de findings.json (lista o `{ findings }`), o null si no hay de dónde leerlos. */
function criticosAbiertos(findings) {
  const lista = Array.isArray(findings) ? findings : findings && Array.isArray(findings.findings) ? findings.findings : null;
  if (!lista) return null;
  return lista.filter((f) => f && String(f.severity || '').trim().toUpperCase() === 'CRITICAL'
    && f.resolved !== true && !CERRADO.has(String(f.disposition || '').trim().toLowerCase()));
}

const coma = (v) => String(v).replace('.', ',');

/** El renglón del puntaje para la ventana, la descripción del pedido y la vista. */
function linea(p) {
  if (!p || p.estado !== 'medido') return `no medido${p && p.motivo ? ` (${p.motivo})` : ''}`;
  const motivos = p.reglas.filter((r) => r.id !== 'chico').map((r) => r.detalle);
  const extra = p.sin_hallazgos ? '; sin hallazgos que mirar' : '';
  return `${coma(p.valor)} — ${motivos.length ? motivos.join('; ') : 'cambio chico'}${extra}`;
}

/**
 * El puntaje de los repos de la ejecución. `archivosDe(repo)` → `{ archivos }` o `{ error }` (por defecto, git contra main).
 */
function puntaje({ repos = [], findings = null, archivosDe = archivosDeGit } = {}) {
  const porRepo = [];
  for (const repo of repos) {
    let r;
    try { r = archivosDe(repo); } catch (e) { r = { error: e.message }; }
    if (!r || r.error) return { estado: 'no_medido', motivo: `${path.basename(repo)}: ${(r && r.error) || 'sin respuesta'}` };
    // en Windows la ruta puede venir con barra invertida y un `\r` final (un renglón CRLF): se comparan en la forma de git
    porRepo.push({ repo, rutas: (r.archivos || []).map((f) => slashPath(String(f).replace(/\r$/, ''))).filter((f) => f && !DE_LA_EVIDENCIA.test(f)) });
  }
  const todas = porRepo.flatMap((x) => x.rutas);
  if (!todas.length) return { estado: 'no_medido', motivo: 'la ejecución no cambió archivos propios (lo de .advisors/ es del pipeline)' };
  const reglas = [];
  const sumar = (id, detalle) => reglas.push({ id, valor: VALORES[id.split(':')[0]], detalle });

  const criticos = criticosAbiertos(findings);
  if (criticos && criticos.length) sumar('critico-abierto', `${criticos.length} hallazgo${criticos.length === 1 ? '' : 's'} crítico${criticos.length === 1 ? '' : 's'} sin cerrar`);
  for (const x of porRepo) {
    if (!x.rutas.length) continue;
    let ra;
    try { ra = RP.riesgoDeArchivos(x.rutas.map((f) => path.join(x.repo, f)), { repo: x.repo }); } catch (e) {
      ra = { value: true, rule: 'no-pude-saber', file: null, reason: `no pude saber: ${e.message}` };
    }
    if (ra && ra.value) {
      sumar(`riesgo-alto:${ra.rule}`, ra.rule === 'no-pude-saber' ? `riesgo alto en duda (${ra.reason})` : `toca riesgo alto (${ra.rule}: ${ra.file || path.basename(x.repo)})`);
      break;
    }
  }
  const manifiesto = todas.find((f) => RP.esManifiesto(f));
  if (manifiesto) sumar('dependencias', `cambia dependencias (${manifiesto})`);
  const pruebas = todas.filter(esPrueba);
  const codigo = todas.filter((f) => RE_CODIGO.test(f) && !esPrueba(f));
  if (codigo.length && !pruebas.length) sumar('codigo-sin-pruebas', `cambia código sin tocar pruebas (${codigo.length} archivo${codigo.length === 1 ? '' : 's'})`);
  if (todas.length > LIMITE_TRIVIAL) sumar('superficie', `${todas.length} archivos (más de ${LIMITE_TRIVIAL})`);
  if (!reglas.length) sumar('chico', 'cambio chico');
  reglas.sort((a, b) => b.valor - a.valor);
  const p = { estado: 'medido', valor: reglas[0].valor, reglas, archivos: todas.length, sin_hallazgos: criticos === null };
  p.linea = linea(p);
  return p;
}

module.exports = { puntaje, linea, criticosAbiertos, archivosDeGit, esPrueba, VALORES, LIMITE_TRIVIAL, RE_CODIGO };
