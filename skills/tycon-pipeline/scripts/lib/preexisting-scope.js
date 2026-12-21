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
 * Un archivo que no está en el repo de la historia (ni en disco ni en su base) y sí en un repo hermano
 * (`evidence.companion_repos`, lib/companion-repos.js) se coteja contra la base de ese hermano: el repo privado guarda la
 * historia y el código vive en el público, donde el archivo existe. El marcador anota sólo el arranque del repo de la
 * historia; la base del hermano es su rama principal tal como estaba al arrancar la corrida: de su bifurcación con esa
 * rama, el último commit de la línea principal anterior a la hora de arranque. Así, lo que la historia mezcló a la rama
 * principal durante la corrida (una tanda que ya entró) sigue contando como suyo. Un hermano sin commits propios sobre su
 * rama principal (la bifurcación es la punta) no tiene base que separe lo de la historia, y lo suyo queda nuevo. Una ruta
 * que existe en el repo de la historia y en un hermano se coteja en los dos, y es preexistente sólo si lo es en todos; un
 * hermano sin commits propios no opina sobre ella si ese archivo no tiene cambios en su carpeta y su último commit es
 * anterior al arranque. Límite: la base sale de las fechas de commit, así que lo commiteado en el hermano antes de
 * arrancar la corrida cuenta como de antes, igual que en el repo de la historia.
 *
 *   · `comprobar(lista, { repo, marker })` → `{ aceptados: [hallazgos], rechazados: [{ f, motivo }] }`.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { relativeInside } = require('./path-resolver.js');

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

/**
 * La base de un repo hermano: `{ ref }` o `{ error }`. Su rama principal al arrancar la corrida (`desde`, ISO): de su
 * bifurcación con esa rama, el último commit de la línea principal anterior al arranque. Sin commits propios sobre la
 * rama principal (la bifurcación es la punta), o sin la hora de arranque, no hay base.
 */
function baseDelHermano(raiz, desde) {
  const nombre = path.basename(raiz);
  const b = require('./coverage-base.js').bifurcacion(raiz);
  if (!b.sha) return { error: `no encontré la base del repo hermano ${nombre} (${b.motivo})` };
  const head = git(raiz, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
  if (head.error || head.status !== 0) return { error: `no pude leer la punta del repo hermano ${nombre}${head.error ? ` (${head.error})` : ''}` };
  if (head.out.trim() === b.sha) {
    return { sinPropios: true, error: `el repo hermano ${nombre} no tiene commits propios sobre su rama principal (${b.rama}): no hay base que separe lo de la historia` };
  }
  const ms = Date.parse(desde || '');
  if (!Number.isFinite(ms)) return { error: `sin la hora de arranque de la corrida no sé qué del repo hermano ${nombre} es de antes` };
  const r = git(raiz, ['rev-list', '-1', '--first-parent', `--before=@${Math.floor(ms / 1000)}`, b.sha]);
  if (r.error || r.status !== 0) return { error: `no pude leer la rama principal del repo hermano ${nombre} al arrancar la corrida${r.error ? ` (${r.error})` : ''}` };
  const sha = r.out.trim();
  if (!sha) return { error: `la rama principal del repo hermano ${nombre} no tiene commits anteriores al arranque de la corrida` };
  return { ref: sha };
}

/** Si `rel` estaba en `ref` de `raiz`, cuántos renglones tiene hoy y qué renglones cambió la historia (ver `comprobar`). */
function cotejoDe(raiz, ref, rel) {
  // `./`: la ruta desde la carpeta, que puede ser una subcarpeta del repo (un hermano declarado así)
  const enBase = git(raiz, ['cat-file', '-e', `${ref}:./${rel}`]);
  if (enBase.error) return { error: `no pude mirar si ${rel} estaba en la base (${enBase.error})` };
  if (enBase.status !== 0) return { nuevo: true };
  // cuántos renglones tiene hoy (el diff es contra lo que está en disco): un renglón más allá del final no existe
  let renglones = null;
  try { const t = fs.readFileSync(path.join(raiz, rel), 'utf8'); renglones = t === '' ? 0 : t.split('\n').length - (t.endsWith('\n') ? 1 : 0); } catch (_e) { /* sin leerlo, ningún renglón se cree */ }
  return { ...rangosDe(raiz, ref, rel), renglones };
}

/**
 * ¿La historia no tocó `rel` en `raiz`? Sin cambios en la carpeta y con su último commit anterior al arranque (`desde`,
 * ISO). Sin poder leerlo, no.
 */
function sinTocar(raiz, rel, desde) {
  const ms = Date.parse(desde || '');
  if (!Number.isFinite(ms)) return false;
  const st = git(raiz, ['status', '--porcelain', '--', `./${rel}`]);
  if (st.error || st.status !== 0 || st.out.trim()) return false;
  const lg = git(raiz, ['log', '-1', '--format=%ct', '--', `./${rel}`]);
  const ct = Number(lg.error || lg.status !== 0 ? NaN : lg.out.trim());
  return Number.isFinite(ct) && ct > 0 && ct * 1000 < ms;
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
  let real = raiz;
  try { real = fs.realpathSync(raiz); } catch (_e) { /* queda la que dio git */ }
  // los hermanos y sus bases se leen una vez, sólo si hay algo que cotejar
  let hermanos = null;
  const deHermanos = () => {
    if (hermanos) return hermanos;
    try {
      const cr = require('./companion-repos.js');
      hermanos = { cr, roots: cr.companionRoots(raiz, (marker && marker.storyPath) || null, { onMissing: () => {} }) };
    } catch (e) { hermanos = { error: `no pude leer los repos hermanos (${String((e && e.message) || e).split('\n')[0]})` }; }
    return hermanos;
  };
  const bases = new Map();
  const baseDe = (r) => { if (!bases.has(r)) bases.set(r, baseDelHermano(r, marker && marker.startedAt)); return bases.get(r); };
  const cache = new Map();
  const enLaHistoria = new Map();
  /** Lo que da el cotejo en un repo: null si cae fuera de lo que cambió la historia, o el motivo por el que no. */
  const cotejar = ({ raiz: r, ref, rel }, line) => {
    const clave = `${r}\0${rel}`;
    if (!cache.has(clave)) cache.set(clave, cotejoDe(r, ref, rel));
    const c = cache.get(clave);
    if (c.error) return c.error;
    if (c.nuevo) return `${rel} no estaba en la base: lo agregó la historia`;
    const renglon = line !== null && c.renglones !== null && line <= c.renglones ? line : null;
    if (renglon === null) return c.rangos.length ? `sin renglón, en ${rel}, que lo cambió la historia` : null;
    return c.rangos.some(([a, z]) => renglon >= a && renglon <= z) ? `${rel}:${renglon} lo cambió la historia` : null;
  };
  for (const f of lista) {
    const { file, line } = dondeEsta(f);
    if (!file) { rechazados.push({ f, motivo: 'no dice en qué archivo está' }); continue; }
    const abs = path.isAbsolute(file) ? file : path.join(raiz, file);
    // su ruta desde el repo, con `/`: desde la raíz que dio git o, si cae afuera, desde la real
    const desdeLaRaiz = relativeInside(raiz, abs);
    const desdeElRepo = desdeLaRaiz !== null ? desdeLaRaiz : relativeInside(real, abs);
    const adentro = desdeElRepo !== null;
    const rel = adentro ? desdeElRepo : path.relative(real, abs).split(path.sep).join('/');
    // dónde vive: en el repo de la historia (en disco o en su base: uno que la historia borró) y en cada hermano que la tiene
    const donde = [];
    if (adentro) {
      if (!enLaHistoria.has(rel)) {
        let esta = fs.existsSync(path.join(raiz, rel));
        if (!esta) { const c = git(raiz, ['cat-file', '-e', `${b.ref}:${rel}`]); esta = !c.error && c.status === 0; }
        enLaHistoria.set(rel, esta);
      }
      if (enLaHistoria.get(rel)) donde.push({ raiz, ref: b.ref, rel });
    }
    const h = deHermanos();
    if (h.error && !donde.length) { rechazados.push({ f, motivo: `${file} no está en el repo de la historia y ${h.error}` }); continue; }
    let motivo = null;
    for (const c of h.error ? [] : h.roots) {
      let enEl = null;
      if (donde.length) {
        // la misma ruta en el hermano: resolveDeclared se queda con la del repo de la historia
        if (fs.existsSync(path.join(c, rel))) enEl = { root: h.cr.real(c), rel };
      } else {
        const d = h.cr.resolveDeclared(file, raiz, [c]);
        if (d.where === 'companion') enEl = { root: d.root, rel: d.rel };
      }
      if (!enEl) continue;
      const bh = baseDe(enEl.root);
      // la ruta también está en el repo de la historia y la historia no tocó el hermano: ese archivo, ahí, no opina
      if (bh.sinPropios && donde.length && sinTocar(enEl.root, enEl.rel, marker && marker.startedAt)) continue;
      if (bh.error) { motivo = bh.error; break; }
      donde.push({ raiz: enEl.root, ref: bh.ref, rel: enEl.rel });
    }
    if (motivo) { rechazados.push({ f, motivo }); continue; }
    if (!donde.length) {
      if (adentro) donde.push({ raiz, ref: b.ref, rel });
      else { rechazados.push({ f, motivo: `${file} no está en el repo de la historia ni en sus hermanos` }); continue; }
    }
    for (const d of donde) { motivo = cotejar(d, line); if (motivo) break; }
    if (motivo) rechazados.push({ f, motivo });
    else aceptados.push(f);
  }
  return { aceptados, rechazados };
}

module.exports = { comprobar, rangosDe, dondeEsta };
