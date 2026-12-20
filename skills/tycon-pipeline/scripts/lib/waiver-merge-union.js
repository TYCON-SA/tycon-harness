'use strict';
/**
 * waiver-merge-union.js — cerrar el choque de un merge en `.tycon/runtime-waivers.jsonl` con la unión de las dos puntas.
 *
 * POR QUÉ EXISTE. El archivo de las exenciones en vivo no se escribe a mano: cada renglón lo anota `marker.js
 * runtime-waiver` con la firma de una persona, y el freno de edición frena toda escritura (story-gate.js). Cuando dos
 * ramas firman una exención cada una, traer main a la rama choca en ese archivo, y la resolución correcta deja los dos
 * renglones. Con el freno entero, esa resolución no se podía escribir y el pedido quedaba trabado (T-508).
 *
 * QUÉ PASA. Una escritura (Write o Edit, el texto que dejaría) del archivo con un merge en curso en su repo, cuyo
 * resultado es exactamente la unión de los renglones del archivo en HEAD y en MERGE_HEAD:
 *   · cada renglón está, letra por letra, en una de las dos puntas (nada nuevo ni cambiado; las marcas del choque no);
 *   · cada renglón de las dos puntas está (nada sacado);
 *   · ninguno aparece más veces que en la punta que más lo tiene (nada repetido);
 *   · los renglones de cada punta van en el orden de esa punta (nada reordenado);
 *   · la cadena de firmas (runtime-waiver.js `verifyChain`) no descarta ningún renglón que era válido en su punta.
 * Todo lo demás sigue frenando como siempre: sin merge en curso, con otro archivo, con un enlace en el lugar del archivo,
 * con un Edit que no se puede aplicar, o si git no contesta.
 *
 * Sin escribir nada: lee el archivo, el `MERGE_HEAD` y las dos versiones con `git show`.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { relativeInside, slashPath } = require('./path-resolver.js');

const ARCHIVO = /(^|\/)\.tycon\/runtime-waivers\.jsonl$/i;
const GIT_TIMEOUT_MS = 5000;

/** Los renglones no vacíos de un texto, como los lee la cadena (sin la marca de orden de bytes ni el `\r` final). */
function renglonesDe(texto) {
  let s = String(texto);
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  return s.split('\n').map((l) => l.replace(/\r$/, '')).filter(Boolean);
}

/** Reemplaza `viejo` por `nuevo` en `texto` como lo hace la herramienta Edit, o null si no se puede aplicar. */
function aplicarUno(texto, viejo, nuevo, todos) {
  if (typeof viejo !== 'string' || typeof nuevo !== 'string' || !viejo) return null;
  const veces = texto.split(viejo).length - 1;
  if (!veces || (veces > 1 && !todos)) return null;
  return todos ? texto.split(viejo).join(nuevo) : texto.replace(viejo, () => nuevo);
}

/**
 * El texto que dejaría la herramienta sobre `actual` (el archivo como está): `content` de Write, los reemplazos de Edit
 * o de MultiEdit. null si no se sabe (otra herramienta, una entrada sin la forma esperada, un reemplazo que no aplica).
 */
function textoResultante(tool, entrada, actual) {
  const ti = entrada && typeof entrada === 'object' ? entrada : {};
  if (tool === 'Write') return typeof ti.content === 'string' ? ti.content : null;
  if (typeof actual !== 'string') return null;
  if (tool === 'Edit') return aplicarUno(actual, ti.old_string, ti.new_string, ti.replace_all === true);
  if (tool === 'MultiEdit' && Array.isArray(ti.edits) && ti.edits.length) {
    let t = actual;
    for (const e of ti.edits) {
      t = aplicarUno(t, e && e.old_string, e && e.new_string, Boolean(e && e.replace_all === true));
      if (t === null) return null;
    }
    return t;
  }
  return null;
}

/** ¿`sub` aparece en `todos` en el mismo orden (por la primera aparición de cada renglón)? */
function enOrden(sub, todos) {
  const primera = new Map();
  todos.forEach((l, i) => { if (!primera.has(l)) primera.set(l, i); });
  let antes = -1;
  for (const l of new Set(sub)) {
    const i = primera.get(l);
    if (i === undefined || i < antes) return false;
    antes = i;
  }
  return true;
}

/**
 * ¿`resultado` es la unión de `head` y `merge` (los textos del archivo en cada punta)? `{ ok: true }` o
 * `{ ok: false, motivo }`. `verifyChain(texto)`: la cadena de un texto (runtime-waiver.js).
 */
function esLaUnion({ resultado, head, merge, verifyChain }) {
  const R = renglonesDe(resultado);
  const H = renglonesDe(head);
  const M = renglonesDe(merge);
  const cuenta = (xs) => xs.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());
  const cH = cuenta(H);
  const cM = cuenta(M);
  const cR = cuenta(R);
  for (const [l, n] of cR) {
    const tope = Math.max(cH.get(l) || 0, cM.get(l) || 0);
    if (!tope) return { ok: false, motivo: 'trae un renglón que no está firmado en ninguna de las dos puntas' };
    if (n > tope) return { ok: false, motivo: 'repite un renglón' };
  }
  for (const l of [...H, ...M]) if (!cR.has(l)) return { ok: false, motivo: 'saca un renglón firmado de una de las dos puntas' };
  if (!enOrden(H, R) || !enOrden(M, R)) return { ok: false, motivo: 'cambia el orden de los renglones de una de las dos puntas' };
  const validos = new Set();
  for (const t of [head, merge]) for (const e of verifyChain(t).entries) validos.add(e.chain);
  const perdidas = verifyChain(resultado).discarded.filter((d) => d.entry && validos.has(d.entry.chain));
  if (perdidas.length) return { ok: false, motivo: 'la cadena de firmas descarta un renglón que era válido en su punta' };
  return { ok: true };
}

function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, ...args], { windowsHide: true, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  return r.error || r.status !== 0 ? null : String(r.stdout);
}

/**
 * ¿La escritura `tool` + `entrada` sobre `abs` cierra un merge con la unión de las dos puntas? `{ ok: true, repo, rel }`
 * o `{ ok: false, motivo }`. Lo usa el freno de edición (story-gate-io.js `evaluate`) antes de frenar el archivo.
 */
function cierraElMergeConLaUnion({ abs, tool, entrada }) {
  if (!ARCHIVO.test(slashPath(abs))) return { ok: false, motivo: 'no es el archivo de las exenciones en vivo' };
  let st = null;
  try { st = fs.lstatSync(abs); } catch (_) { /* sin archivo: no hay choque que cerrar */ }
  if (!st || !st.isFile()) return { ok: false, motivo: 'el archivo no está, o en su lugar hay un enlace' };
  const repo = (git(path.dirname(abs), ['rev-parse', '--show-toplevel']) || '').trim();
  if (!repo) return { ok: false, motivo: 'no está en un repo de git' };
  const rel = relativeInside(fs.realpathSync(repo), fs.realpathSync(abs));
  if (rel === null || !ARCHIVO.test(rel)) return { ok: false, motivo: 'el archivo no es el de su repo' };
  if (!(git(repo, ['rev-parse', '--verify', '-q', 'MERGE_HEAD^{commit}']) || '').trim()) return { ok: false, motivo: 'no hay un merge en curso' };
  let actual;
  try { actual = fs.readFileSync(abs, 'utf8'); } catch (_) { return { ok: false, motivo: 'no pude leer el archivo' }; }
  const resultado = textoResultante(tool, entrada, actual);
  if (resultado === null) return { ok: false, motivo: 'no sé qué texto dejaría la escritura' };
  // una punta sin el archivo cuenta como vacía; que git no conteste, no
  const enPunta = (ref) => {
    if (git(repo, ['cat-file', '-e', `${ref}:${rel}`]) === null) return git(repo, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]) === null ? null : '';
    return git(repo, ['show', `${ref}:${rel}`]);
  };
  const head = enPunta('HEAD');
  const merge = enPunta('MERGE_HEAD');
  if (head === null || merge === null) return { ok: false, motivo: 'no pude leer el archivo en las dos puntas' };
  const { verifyChain } = require('./runtime-waiver.js');
  const r = esLaUnion({ resultado, head, merge, verifyChain: (texto) => verifyChain(null, { texto }) });
  return r.ok ? { ok: true, repo, rel } : r;
}

module.exports = { cierraElMergeConLaUnion, esLaUnion, textoResultante, renglonesDe };
