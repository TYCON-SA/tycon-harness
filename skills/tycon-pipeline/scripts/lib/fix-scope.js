'use strict';
/**
 * fix-scope.js — los revisores de un arreglo no ensanchan su alcance.
 *
 * Desde la segunda vuelta de revisores, lo que se revisa es un arreglo: lo que cambió entre el sello de la vuelta
 * anterior y el de la última (lib/frozen-tree.js). Un hallazgo de esa vuelta sobre líneas que el arreglo no tocó no es
 * del arreglo: va a seguimiento (`disposition: deferred`, `deuda: fuera-del-arreglo`) y no abre otra vuelta. Un crítico
 * también, y el cierre lo muestra primero: no se pierde, pero no frena el arreglo.
 *
 * Ante la duda, es del arreglo: un hallazgo sin vuelta anotada (`iter`), de la primera vuelta, sin archivo, de un repo
 * que la vuelta no selló o con un diff que no se pudo leer sigue como vino. Uno sin línea en un archivo que el arreglo
 * cambió, también.
 *
 *   · `alcanceDelArreglo({ stateDir, sid, story, marker })` → `{ iter, repos: [{ repo, desde, hasta }] }` o null (sin dos vueltas).
 *   · `aplicar(records, alcance)` → `{ records, fuera: [records movidos] }`.
 */
const path = require('path');
const { relativeInside, slashPath } = require('./path-resolver.js');

/** Las dos últimas vueltas de revisores de la historia en la ejecución (con `marker`; sin él, en la sesión), como alcance; null si hay menos de dos. */
function alcanceDelArreglo({ stateDir, sid, story, marker = null }) {
  const ft = require('./frozen-tree.js');
  // de toda la ejecución: después de adopt-session, las vueltas anteriores las selló la sesión de antes
  const todas = ft.vueltasDelMarcador(stateDir, marker || null, sid).filter((v) => v.tipo === 'revisores' && String(v.story) === String(story));
  // una vuelta sellada dos veces (el set pedido de nuevo) cuenta una: vale su último sello
  const porEtiqueta = new Map();
  for (const v of todas) { porEtiqueta.delete(v.etiqueta); porEtiqueta.set(v.etiqueta, v); }
  const vs = [...porEtiqueta.values()];
  if (vs.length < 2) return null;
  const [antes, ahora] = vs.slice(-2);
  const repos = (ahora.repos || []).map((r) => ({ repo: r.repo, hasta: r.tree, desde: ((antes.repos || []).find((x) => x.repo === r.repo) || {}).tree || null }))
    .filter((r) => r.repo && r.hasta && r.desde);
  return { iter: vs.length, repos };
}

/** Las líneas (del lado nuevo) que cambió el arreglo en un archivo: `{ cambio: bool, rangos: [[desde, hasta]] }` o null. */
function lineasDelArreglo(r, rel) {
  const d = require('../../../../scripts/lib/clean-git-env.js').gitOut(r.repo, ['diff', '-U0', '--no-color', r.desde, r.hasta, '--', rel], { maxBuffer: 64 * 1024 * 1024 });
  if (d === null) return null;
  const rangos = [];
  for (const m of d.matchAll(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const quitados = m[1] === undefined ? 1 : Number(m[1]);
    const desde = Number(m[2]);
    const n = m[3] === undefined ? 1 : Number(m[3]);
    // lo que el cambio tocó del lado nuevo y, si borró algo, también el renglón de abajo, que quedó donde estaba lo
    // borrado (si borra una guarda, el hallazgo cae ahí). Un borrado puro (n = 0) cuenta además el de arriba (`desde`)
    if (n === 0) rangos.push([desde, desde + 1]);
    else rangos.push([desde, desde + n - (quitados > n ? 0 : 1)]);
  }
  return { cambio: rangos.length > 0, rangos };
}

/** ¿El archivo está en el árbol sellado de la vuelta? null si git no contestó. */
function enElSello(r, rel) {
  const sale = require('../../../../scripts/lib/clean-git-env.js').gitOut(r.repo, ['ls-tree', '--full-tree', '--name-only', r.hasta, '--', rel], { maxBuffer: 1024 * 1024 });
  return sale === null ? null : sale !== '';
}

/** ¿El hallazgo cae fuera del arreglo? true sólo cuando se pudo medir y no toca nada de lo que el arreglo cambió. */
function estaFuera(f, alcance) {
  if (!alcance || !Number.isInteger(f.iter) || f.iter < 2 || f.iter !== alcance.iter || !f.file) return false;
  // con la ruta relativa y varios repos, el repo del hallazgo es el único cuyo sello tiene ese archivo; si son varios o
  // ninguno, o si git no contestó en alguno, no se sabe de cuál es, y ante la duda es del arreglo
  let candidatos = alcance.repos;
  if (!path.isAbsolute(f.file)) {
    const rel = slashPath(String(f.file));
    const esta = alcance.repos.map((r) => enElSello(r, rel));
    candidatos = alcance.repos.filter((_r, i) => esta[i]);
    if (candidatos.length !== 1 || esta.includes(null)) return false;
  }
  for (const r of candidatos) {
    const abs = path.isAbsolute(f.file) ? f.file : path.join(r.repo, f.file);
    // la ruta desde el repo, con `/`; null si el archivo queda afuera
    const rel = relativeInside(r.repo, abs);
    if (rel === null) continue;
    const l = lineasDelArreglo(r, rel);
    if (!l) return false;
    if (!l.cambio) return true;
    if (!Number.isInteger(f.line)) return false;
    return !l.rangos.some(([a, b]) => f.line >= a && f.line <= b);
  }
  return false;
}

const CRITICO = (f) => /critical/i.test(String(f.severity || ''));

/** Los hallazgos abiertos de la vuelta del arreglo que caen fuera de él pasan a seguimiento; los críticos, primero. */
function aplicar(records, alcance) {
  const fuera = [];
  const out = records.map((f) => {
    if (f.disposition !== 'open' || !estaFuera(f, alcance)) return f;
    const movido = { ...f, disposition: 'deferred', deuda: 'fuera-del-arreglo' };
    fuera.push(movido);
    return movido;
  });
  return { records: out, fuera: [...fuera.filter(CRITICO), ...fuera.filter((f) => !CRITICO(f))] };
}

module.exports = { alcanceDelArreglo, aplicar, estaFuera, lineasDelArreglo };
