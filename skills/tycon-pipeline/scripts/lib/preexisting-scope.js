'use strict';
/**
 * preexisting-scope.js — lo que el revisor marca preexistente se coteja contra lo que cambió la historia.
 *
 * La marca «preexistente» la pone el revisor (lib/reported-criticals.js → aplicarPreexistentes), pero el revisor puede
 * equivocarse. Un hallazgo es preexistente sólo si cae fuera de lo que la historia cambió: el archivo estaba en la base
 * y el renglón no lo tocó el diff (lo commiteado desde la base más lo que está sin commitear). Ante la duda, es nuevo:
 * sin una base que se pueda leer, con un diff que no se pudo leer entero, en un archivo que no estaba en la base, o sin
 * renglón en un archivo que la historia cambió, la marca no se acepta.
 *
 * La base es la que anotó el arranque de la corrida en el marcador (`baseSha`, verificada por lib/coverage-base.js), o la
 * que fija quien llama (`TYCON_COVERAGE_BASE`). La bifurcación con la rama principal no sirve acá: en la misma rama
 * principal es la punta, no ve lo commiteado durante la corrida y haría parecer viejo lo nuevo. `HEAD` tampoco.
 *
 *   · `comprobar(lista, { repo, marker })` → `{ aceptados: [hallazgos], rechazados: [{ f, motivo }] }`.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const BASES_QUE_SIRVEN = new Set(['marcador', 'env']);
const TOPE = 64 * 1024 * 1024;

function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: TOPE, timeout: 120000 });
  if (r.error) return { error: r.error.code || r.error.message };
  return { status: r.status, out: String(r.stdout || '') };
}

/** Los renglones (del lado nuevo) que cambió la historia en un archivo: `{ rangos }` o `{ error }`. */
function rangosDe(repo, base, rel) {
  const d = git(repo, ['diff', '-U0', '--no-color', '--no-ext-diff', base, '--', rel]);
  if (d.error || d.status !== 0) return { error: `no pude leer el diff de ${rel} contra la base${d.error ? ` (${d.error})` : ''}` };
  const rangos = [];
  for (const m of d.out.matchAll(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const quitados = m[1] === undefined ? 1 : Number(m[1]);
    const desde = Number(m[2]);
    const n = m[3] === undefined ? 1 : Number(m[3]);
    // lo que el cambio tocó del lado nuevo y, si borró algo, también el renglón de abajo, que quedó donde estaba lo
    // borrado (si borra una guarda, el hallazgo cae ahí). Un borrado puro (n = 0) cuenta además el de arriba (`desde`)
    if (n === 0) rangos.push([desde, desde + 1]);
    else rangos.push([desde, desde + n - (quitados > n ? 0 : 1)]);
  }
  return { rangos };
}

/**
 * La ruta y el renglón contra los que se coteja un hallazgo: `{ file, line }`, con `line` entero ≥ 1 o null. Los
 * revisores escriben el renglón pegado a la ruta («a.js:42», «a.js:42:7»): si el hallazgo no trae `line`, o trae el
 * mismo, se lee de ahí. Sólo para este cotejo: el hallazgo queda como vino, para que las constancias y las exenciones
 * lo sigan reconociendo. Un renglón 0, uno que no coincide con el de la ruta, o un `line` que el revisor dio y no se
 * pudo usar (`lineaDescartada`, lo marca write-findings), no se cree: queda sin renglón.
 */
function dondeEsta(f) {
  let file = String((f && f.file) || '').trim();
  let line = f && Number.isInteger(f.line) ? f.line : null;
  const m = file.match(/^(.+?):(\d+)(?::\d+)?$/);
  if (m && !/^[a-zA-Z]$/.test(m[1])) {
    file = m[1];
    line = line === null && !(f && f.lineaDescartada) ? Number(m[2]) : (line === Number(m[2]) ? line : null);
  }
  return { file, line: line !== null && line >= 1 ? line : null };
}

function comprobar(lista, { repo, marker = null } = {}) {
  const aceptados = [];
  const rechazados = [];
  const todos = (motivo) => ({ aceptados: [], rechazados: (lista || []).map((f) => ({ f, motivo })) });
  if (!(lista || []).length) return { aceptados, rechazados };
  if (!repo) return todos('no sé en qué repo está la historia: no hay base contra la que comparar');
  const top = git(repo, ['rev-parse', '--show-toplevel']);
  if (top.error || top.status !== 0) return todos('no pude leer el repo de la historia: no hay base contra la que comparar');
  const raiz = top.out.trim();
  let b;
  try { b = require('./coverage-base.js').resolver({ repo: raiz, marker }); } catch (e) { b = { ref: null, descartadas: [{ motivo: e.message }] }; }
  if (!b.ref || !BASES_QUE_SIRVEN.has(b.source) || b.cortado) {
    const porQue = b.cortado || (b.descartadas || []).map((d) => d.motivo).filter(Boolean).join('; ') || 'sin base';
    return todos(`no pude leer la base de la historia (${porQue}): no hay contra qué comparar`);
  }
  const cache = new Map();
  for (const f of lista) {
    const { file, line } = dondeEsta(f);
    if (!file) { rechazados.push({ f, motivo: 'no dice en qué archivo está' }); continue; }
    let real = raiz;
    try { real = fs.realpathSync(raiz); } catch (_e) { /* queda la que dio git */ }
    const abs = path.isAbsolute(file) ? file : path.join(raiz, file);
    let rel = path.relative(raiz, abs);
    if (rel.startsWith('..') || path.isAbsolute(rel)) rel = path.relative(real, abs);
    if (rel.startsWith('..') || path.isAbsolute(rel)) { rechazados.push({ f, motivo: `${file} no está en el repo de la historia` }); continue; }
    rel = rel.split(path.sep).join('/');
    if (!cache.has(rel)) {
      const enBase = git(raiz, ['cat-file', '-e', `${b.ref}:${rel}`]);
      if (enBase.error) cache.set(rel, { error: `no pude mirar si ${rel} estaba en la base (${enBase.error})` });
      else if (enBase.status !== 0) cache.set(rel, { nuevo: true });
      else {
        // cuántos renglones tiene hoy (el diff es contra lo que está en disco): un renglón más allá del final no existe
        let renglones = null;
        try { const t = fs.readFileSync(path.join(raiz, rel), 'utf8'); renglones = t === '' ? 0 : t.split('\n').length - (t.endsWith('\n') ? 1 : 0); } catch (_e) { /* sin leerlo, ningún renglón se cree */ }
        cache.set(rel, { ...rangosDe(raiz, b.ref, rel), renglones });
      }
    }
    const c = cache.get(rel);
    if (c.error) { rechazados.push({ f, motivo: c.error }); continue; }
    if (c.nuevo) { rechazados.push({ f, motivo: `${rel} no estaba en la base: lo agregó la historia` }); continue; }
    const renglon = line !== null && c.renglones !== null && line <= c.renglones ? line : null;
    if (renglon === null) {
      if (c.rangos.length) rechazados.push({ f, motivo: `sin renglón, en ${rel}, que lo cambió la historia` });
      else aceptados.push(f);
      continue;
    }
    if (c.rangos.some(([a, z]) => renglon >= a && renglon <= z)) rechazados.push({ f, motivo: `${rel}:${renglon} lo cambió la historia` });
    else aceptados.push(f);
  }
  return { aceptados, rechazados };
}

module.exports = { comprobar, rangosDe, dondeEsta };
