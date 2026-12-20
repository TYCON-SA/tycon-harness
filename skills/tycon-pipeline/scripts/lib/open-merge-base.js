'use strict';
/**
 * open-merge-base.js — el punto en común de la carpeta con una punta (la de main, o la de otro clon), mirando una mezcla
 * sin cerrar.
 *
 * Con una mezcla abierta (`MERGE_HEAD`: un choque resuelto antes del commit, o un `git merge --no-commit`) `HEAD` sigue
 * siendo el de antes de la mezcla, pero lo que trae ya está en la carpeta. `git merge-base HEAD <punta>` da el punto en
 * común viejo, y lo que sólo trajo main cuenta como del cambio: archivos sin declarar, señales, cobertura o rojos que no
 * son de la rama, y firmas o exenciones de más. Vale el punto en común de la mezcla (`merge-base MERGE_HEAD <punta>`) si
 * es más nuevo, es decir, si tiene al de `HEAD` por ancestro. Es la misma regla de `puntoComunConMain` (frozen-tree.js)
 * y de `puntoComun` (compare-previous.js).
 *
 * Sirve sólo a quien compara ese punto contra la carpeta o lo preparado, que ya tienen lo traído. Quien compara contra
 * `HEAD` (`<base>..HEAD`, lo commiteado) sigue con el de `HEAD`: con el de la mezcla, lo traído saldría al revés.
 *
 * Cada quien llama con su propio git (`run`), para conservar su entorno, sus topes y sus avisos: `run(args)` devuelve
 * `{ ok, out, err }`, con `out` sin el fin de línea.
 */

const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/**
 * El punto en común de `HEAD` con `punta`, o el de la mezcla abierta si es más nuevo. → `{ sha, enMezcla }` o
 * `{ error }` en una línea (sin historia común, o git que no contesta).
 */
function mergeBaseWithOpenMerge(punta, run) {
  const mb = run(['merge-base', 'HEAD', punta]);
  if (!mb || !mb.ok) return { error: `git merge-base HEAD ${punta}: ${unaLinea((mb && mb.err) || 'sin ancestro común')}` };
  const desdeHead = String(mb.out || '').trim();
  if (!SHA.test(desdeHead)) return { error: `git merge-base HEAD ${punta} no devolvió un commit` };
  const hayMezcla = run(['rev-parse', '--verify', '-q', 'MERGE_HEAD^{commit}']);
  if (!hayMezcla || !hayMezcla.ok) return { sha: desdeHead, enMezcla: false };
  const m = run(['merge-base', 'MERGE_HEAD', punta]);
  const desdeMezcla = m && m.ok ? String(m.out || '').trim() : '';
  if (SHA.test(desdeMezcla) && desdeMezcla !== desdeHead) {
    const despues = run(['merge-base', '--is-ancestor', desdeHead, desdeMezcla]);
    if (despues && despues.ok) return { sha: desdeMezcla, enMezcla: true };
  }
  return { sha: desdeHead, enMezcla: false };
}

function unaLinea(s) {
  return String(s || '').trim().split('\n').pop() || 'sin detalle';
}

module.exports = { mergeBaseWithOpenMerge };
