'use strict';
/*
 * outside-door.js — los pendientes que alguien escribió fuera de la puerta (T-596).
 *
 * Desde la mudanza, un pendiente del equipo se anota sólo por scripts/lib/pending/pending.js (el tablero, o la plataforma
 * que elija el perfil). Los dos archivos donde se escribían antes quedaron congelados: `tasks/todo.md` (las deudas, un
 * renglón `- [ ] [CLAVE] …` por pendiente abierto) y `guides/guide-update-proposals.md` (las propuestas de guías, una
 * sección `## <clave> — … — ⏳ PENDIENTE` por propuesta). Este módulo mira los commits de un repo y dice cuáles abrieron
 * un pendiente en uno de esos archivos.
 *
 * Qué cuenta como abrir: comparado con el commit anterior, aparece una clave abierta que no estaba abierta (un renglón
 * nuevo, o uno tachado que vuelve a `- [ ]`), un renglón abierto más con una clave que ya estaba abierta (un código, un
 * pendiente), o una sección de propuesta pendiente con una clave que el archivo no tenía.
 * No cuentan: reescribir el texto de un pendiente que ya estaba, cerrarlo, moverlo de lugar, los pasos de un pendiente
 * (con dos espacios o más adelante), ni cambiarle el estado a una propuesta. Por eso se compara por clave y no por
 * renglones agregados del diff. Un renglón abierto sin clave cuenta por su texto.
 *
 * Sólo cuentan los archivos congelados: los que llevan la marca `<!-- congelado: T-596 -->` (la escribe la mudanza,
 * scripts/tools/move-pending.js del privado) antes o después del commit. Un `tasks/todo.md` de un producto que guarda el
 * plan de una sesión no está congelado y no se mira.
 *
 * Los fines de renglón de Windows (`\r\n`) se leen igual que los de Unix.
 *
 * Uso desde otro módulo: `detect(repo, { since })` → `{ ok: true, hits: [{ sha, date, file, kind, key }], commits }` o
 * `{ ok: false, motivo }` (sin git, un repo que no se pudo leer: «no medido», nunca «ninguno»).
 * Casos: scripts/tests/pending-outside-door.test.js
 */
const { spawnGit, idiomaFijo } = require('../clean-git-env.js');

const TODO = 'tasks/todo.md';
const PROPOSALS = 'guides/guide-update-proposals.md';
// una casilla abierta de primer nivel (hasta un espacio adelante), con cualquiera de las tres viñetas y uno o más
// espacios o tabuladores después de la viñeta y de la casilla: la lectura que tenía el control de las aprobaciones de
// la lista, retirado en T-639
const ABIERTA = /^ ?[-*+][ \t]+\[ \][ \t]+(.*)$/;
const CLAVE = /^\[([A-Za-z0-9._:-]+)\]/;
const SECCION = /^## (.+)$/;
// la marca que deja la mudanza en un archivo congelado
const MARCA = '<!-- congelado: T-596 -->';
const congelado = (...textos) => textos.some((t) => String(t || '').includes(MARCA));

const lineas = (t) => String(t || '').split(/\r?\n/);
const normal = (t) => t.replace(/\s+/g, ' ').trim().slice(0, 200);

/** Cuántos renglones abiertos tiene cada clave de un `todo.md`: `Map<clave, cantidad>`. */
function cuentasDeTodo(texto) {
  const out = new Map();
  for (const l of lineas(texto)) {
    const m = l.match(ABIERTA);
    if (!m) continue;
    const c = m[1].match(CLAVE);
    const k = c ? c[1] : `texto:${normal(m[1])}`;
    out.set(k, (out.get(k) || 0) + 1);
  }
  return out;
}

/** Las claves abiertas de un `todo.md`: la clave entre corchetes, o el texto del renglón si no tiene. */
const abiertasDeTodo = (texto) => new Set(cuentasDeTodo(texto).keys());

// el estado de una propuesta va al final del título, después del último « — »: cambiarlo no la hace otra
const ESTADO = /⏳|✅|❌|🟡|📝|PENDIENTE|DESCARTAD|IMPLEMENTAD|CERRAD|RESUELT|TENTATIVA/;

/** Las secciones de la lista de propuestas: `Map<clave, pendiente>`. La clave es el título sin su estado del final. */
function seccionesDePropuestas(texto) {
  const out = new Map();
  for (const l of lineas(texto)) {
    const m = l.match(SECCION);
    if (!m) continue;
    const titulo = m[1].trim();
    const i = titulo.lastIndexOf(' — ');
    const conEstado = i > 0 && ESTADO.test(titulo.slice(i));
    const clave = normal(conEstado ? titulo.slice(0, i) : titulo);
    const pendiente = /⏳|PENDIENTE/.test(titulo) && !/✅|❌|DESCARTAD|IMPLEMENTAD|CERRAD/.test(titulo);
    out.set(clave, (out.get(clave) || false) || pendiente);
  }
  return out;
}

/** Lo que abrió un cambio de `antes` a `despues` en un archivo. `[{ kind, key }]`. */
function abiertos(file, antes, despues) {
  if (file.endsWith(PROPOSALS)) {
    const a = seccionesDePropuestas(antes);
    const d = seccionesDePropuestas(despues);
    return [...d].filter(([k, pend]) => pend && !a.has(k)).map(([k]) => ({ kind: 'propuesta-guia', key: k }));
  }
  // un código, un pendiente: un segundo renglón abierto con la clave de uno que ya estaba también abre uno
  const a = cuentasDeTodo(antes);
  return [...cuentasDeTodo(despues)].filter(([k, n]) => n > (a.get(k) || 0)).map(([k]) => ({ kind: 'deuda', key: k }));
}

function git(repo, args) {
  // el error se lee por su texto (`contenido`): git en inglés, en cualquier máquina
  // String(): una carpeta que no es texto llega a git como palabra y falla; sin `-C`, git contestaría por la carpeta del proceso
  const r = spawnGit(String(repo), args, { maxBuffer: 256 * 1024 * 1024, timeout: 60000, env: idiomaFijo() });
  if (r.error) return { ok: false, motivo: r.error.code || r.error.message };
  return r.status === 0 ? { ok: true, out: r.stdout } : { ok: false, motivo: (r.stderr || '').split('\n')[0] || `salió ${r.status}` };
}

/** El contenido de `file` en `rev`: '' si el archivo no existía ahí, null si git no pudo leerlo (no es «vacío»). */
function contenido(repo, rev, file) {
  const r = git(repo, ['show', `${rev}:${file}`]);
  if (r.ok) return r.out;
  return /does not exist|exists on disk, but not in|bad revision|invalid object name|unknown revision/i.test(r.motivo) ? '' : null;
}

/**
 * Los commits de `repo` (los de HEAD, sin merges) desde `since` (una fecha que entiende git) que abrieron un pendiente
 * en un `tasks/todo.md` o en la lista de propuestas. `until` opcional.
 */
function detect(repo, { since, until = null } = {}) {
  // una fecha sola, git la toma a la hora de ahora de ese día: desde el principio del día
  const dia = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? `${d}T00:00:00` : d);
  since = dia(since);
  until = until ? dia(until) : until;
  const args = ['log', '--no-merges', '--format=%H%x09%cI', '--name-only', `--since=${since}`, ...(until ? [`--until=${until}`] : []), 'HEAD', '--',
    ':(glob)**/tasks/todo.md', `:(glob)**/${PROPOSALS}`];
  const r = git(repo, args);
  if (!r.ok) return { ok: false, motivo: `no pude leer la historia de ${repo}: ${r.motivo}` };
  // en un clon superficial el primer commit traído parece no tener padre, y todo lo abierto parecería nuevo
  const sup = git(repo, ['rev-parse', '--is-shallow-repository']);
  if (!sup.ok || sup.out.trim() !== 'false') return { ok: false, motivo: `${repo} es un clon superficial (o no pude saberlo): no puedo comparar con el commit anterior` };
  const commits = [];
  let actual = null;
  for (const l of lineas(r.out)) {
    const m = l.match(/^([0-9a-f]{40})\t(\S+)$/);
    if (m) { actual = { sha: m[1], date: m[2], files: [] }; commits.push(actual); continue; }
    if (l.trim() && actual) actual.files.push(l.trim());
  }
  const hits = [];
  for (const c of commits) {
    for (const f of c.files) {
      if (!(f.endsWith(TODO) || f.endsWith(PROPOSALS))) continue;
      const antes = contenido(repo, `${c.sha}^`, f);
      const despues = contenido(repo, c.sha, f);
      // un padre que no se pudo leer (un clon superficial) haría parecer nuevo todo lo abierto: no medido
      if (antes === null || despues === null) return { ok: false, motivo: `no pude leer ${f} en ${c.sha.slice(0, 8)} o en su padre (¿un clon superficial?)` };
      if (!congelado(antes, despues)) continue;
      for (const h of abiertos(f, antes, despues)) hits.push({ sha: c.sha, date: c.date, file: f, ...h });
    }
  }
  return { ok: true, hits, commits: commits.length };
}

module.exports = { detect, abiertos, abiertasDeTodo, seccionesDePropuestas, congelado, TODO, PROPOSALS, MARCA };
