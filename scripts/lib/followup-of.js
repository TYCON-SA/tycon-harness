'use strict';
/**
 * followup-of.js — LA lectura de los enlaces entre historias (`followup_of:` y `followed_up_by:`) y del vocabulario
 * de causas del reproceso.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────
 * La lectura vive acá y la importan `lint-story-frontmatter.js`, `metrics/sdlc-stage-metrics.js`, la herramienta de
 * enlaces (`tools/tycon-backfill-followups.js`) y el gancho que avisa al crear una historia
 * (`skills/tycon-story-followup-link/scripts/on-story-create.js`), con la búsqueda de la madre y la comprobación del
 * enlace de vuelta: con una copia en cada uno, un defecto se arregla dos veces y se olvida una. Cuatro trampas que
 * esta lectura cubre:
 *
 *   · una lista YAML **sin indentar** (`-` en la columna 0, estilo válido) tiene que reconocerse: si el
 *       bloque se acota con `after.search(/^\S/m)`, ese regex encuentra el PROPIO guion del primer
 *       item —un `-` es no-blanco— y deja el cuerpo en `''`. La story se evaporaría del conteo sin
 *       error ni aviso, y el invariante seguiría cerrando porque mide el universo ya empobrecido.
 *       🔴 El parser hermano de `followed_up_by:` sí la reconoce: dos formas de leer lo mismo darían
 *       resultados distintos.
 *   · `followup_of: []  # ninguno todavía` no es un seguimiento: comparar con `inline !== '[]'` falla porque el
 *       comentario rompe la igualdad exacta. Inflaría los contadores **y** haría que el lint frenara una story
 *       nueva que no tiene ningún seguimiento.
 *   · el bloque se ubica con `match.index`, no con `indexOf(match[0])`: si el literal
 *       `followup_of:` aparece antes en el frontmatter (dentro de un `title:`, por ejemplo), se
 *       leería el lugar equivocado.
 *   · `typeof j.causes === 'object'` acepta un **array**, y `Object.keys()` de un array devuelve
 *       los índices `"0","1","2"` — que pasarían por vocabulario, en verde.
 *
 * Es 0-deps: git va por la función única del arnés (`clean-git-env.js`, su vecina), y el buscador de historias lo
 * pasa quien llama. Toca disco sólo en `leerCausas`, `naceAhora` y la búsqueda de la madre.
 */

const fs = require('fs');
const path = require('path');
const { gitOrThrow } = require('./clean-git-env.js');

// ── El bloque `followup_of:` ──────────────────────────────────────────────────────────────────

/**
 * Saca el comentario YAML de fin de línea. `[]  # ninguno` → `[]`.
 * Exige espacio antes del `#` para no romper un valor que lo contenga (`a#b`).
 */
function sinComentario(s) {
  return String(s == null ? '' : s).replace(/^\s*#.*$/, '').replace(/\s+#.*$/, '').trim();
}

/**
 * El cuerpo del bloque: desde después de la clave hasta la PRÓXIMA CLAVE de primer nivel.
 *
 * 🔴 «Próxima clave» es `nombre:` en la columna 0 — NO «la próxima línea que no arranca con un
 *    espacio». Un item de lista sin indentar arranca con `-`, que también es no-blanco: ésa es
 *    exactamente la confusión de la lista sin indentar.
 */
function cuerpoBloque(after) {
  const m = /^[A-Za-z_][\w.-]*[ \t]*:/m.exec(after);
  return m ? after.slice(0, m.index) : after;
}

/** `{inline, cuerpo}` del bloque de la clave (`followup_of` o `followed_up_by`), o `null` si la clave no está. */
function bloqueDe(fm, clave) {
  // `exec` para tener `m.index` REAL — `indexOf(m[0])` encuentra la PRIMERA aparición del texto,
  // que puede ser otra.
  const m = new RegExp(`^${clave}:[ \\t]*(.*)$`, 'm').exec(String(fm || ''));
  if (!m) return null;
  const inline = sinComentario(m[1]);
  const after = String(fm).slice(m.index + m[0].length);
  return { inline, cuerpo: inline || cuerpoBloque(after) };
}

const bloqueFollowupOf = (fm) => bloqueDe(fm, 'followup_of');

/**
 * ¿La story declara `followup_of:` NO vacío? Inline (`[x]`) o bloque con al menos un `- item`,
 * indentado o no.
 */
function tieneFollowupOf(fm) {
  const b = bloqueFollowupOf(fm);
  if (!b) return false;
  if (b.inline) return b.inline !== '[]';
  return /^[ \t]*-[ \t]+\S/m.test(b.cuerpo);
}

/** Los `type:` declarados dentro del bloque, en orden. Lista vacía si no hay ninguno. */
function tiposDeFollowupOf(fm) {
  const b = bloqueFollowupOf(fm);
  if (!b || !tieneFollowupOf(fm)) return [];
  return [...b.cuerpo.matchAll(/^[ \t]*-?[ \t]*type:[ \t]*["']?([A-Za-z][A-Za-z-]*)/gm)].map((m) => m[1]);
}

/** `null`, `~` y vacío son el nulo de YAML: no son un id. */
const esNuloYaml = (v) => v === '' || v === '~' || /^null$/i.test(v);
const sinComillas = (x) => String(x).trim().replace(/^["']|["']$/g, '').trim();

/**
 * Los ids de las madres que declara el bloque `followup_of:`, en orden y sin repetir: inline (`[a, b]` o un escalar) o
 * en bloque, con cada item como `- id: x` (con `type:` y `summary:` en cualquier orden) o `- x`. Lista vacía si no
 * declara ninguno. La misma regla que `listaDeIds` de `scripts/nightly/projects/snapshot.js`, que no se puede usar desde
 * el medidor: ese archivo hace `require` de `sdlc-stage-metrics.js`.
 */
function idsDeFollowupOf(fm) {
  if (!tieneFollowupOf(fm)) return [];
  return [...new Set(listaDeEnlaces(fm, 'followup_of').map((e) => e.id))];
}

/** El valor de un escalar: entre comillas, lo de adentro (un `#` adentro es texto); sin comillas, hasta el comentario. */
function valorEscalar(s) {
  const t = String(s == null ? '' : s).trim();
  const m = /^(["'])(.*)\1(?:[ \t]+#.*)?$/.exec(t);
  return m ? m[2].trim() : sinComentario(t);
}

/**
 * Los enlaces que declara la clave (`followup_of` o `followed_up_by`), en orden: `[{id, type?, summary?, date?}]`.
 * Inline (`[a, b]` o un escalar) o en bloque, con cada item como `- id: x` (con `type:`, `summary:` y `date:` en
 * cualquier orden) o `- x`, indentado o no. Un item sin id, o con el nulo de YAML, no cuenta. Lista vacía si la clave
 * no está o no declara ninguno.
 */
function listaDeEnlaces(fm, clave) {
  const b = bloqueDe(fm, clave);
  if (!b || b.inline === '[]') return [];
  let items;
  if (b.inline) {
    const dentro = b.inline.startsWith('[') ? b.inline.replace(/^\[|\]$/g, '') : b.inline;
    items = dentro.split(',').map((x) => ({ id: sinComillas(x) }));
  } else {
    // un item por guion; dentro del item, cada clave en cualquier renglón del item, o el escalar suelto como id
    items = b.cuerpo.split(/^[ \t]*-(?=[ \t]|$)/m).slice(1).map((item) => {
      const valor = (k) => {
        const m = new RegExp(`(?:^|\\n)[ \\t]*${k}:[ \\t]*([^\\n]*)`).exec(item);
        return m ? valorEscalar(m[1]) : null;
      };
      const escalar = sinComentario(item.split('\n')[0]);
      // el id con la limpieza de siempre (sin comentario, después sin comillas): una comilla sin cerrar no lo cambia
      const conClave = /(?:^|\n)[ \t]*id:[ \t]*([^\n]*)/.exec(item);
      const id = conClave ? sinComillas(sinComentario(conClave[1].trim())) : null;
      const e = { id: id !== null ? id : (/^[\w.-]+[ \t]*:/.test(escalar) ? '' : sinComillas(escalar)) };
      for (const k of ['type', 'summary', 'date']) { const v = valor(k); if (v) e[k] = v; }
      return e;
    });
  }
  return items.filter((e) => !esNuloYaml(e.id));
}

// ── La historia madre y el enlace de vuelta ───────────────────────────────────────────────────

/** `{fm, cuerpo, texto}` de una historia: el frontmatter tiene que abrir el archivo (tras un BOM posible). `null` si no. */
function partesDeHistoria(contenido) {
  if (!contenido) return null;
  const texto = String(contenido).replace(/^\uFEFF/, '');
  if (!texto.startsWith('---')) return null;
  const fin = texto.indexOf('\n---', 3);
  if (fin < 0) return null;
  return { fm: texto.slice(3, fin), cuerpo: texto.slice(fin + 4), texto };
}

/** Un escalar de primer nivel del frontmatter (`story:`, `title:`…), sin las comillas dobles. `null` si no está. */
function escalarDe(fm, clave) {
  const m = String(fm || '').match(new RegExp(`^${clave}:\\s*"?([^"\\n]+?)"?\\s*$`, 'm'));
  return m ? m[1].trim() : null;
}

function leer(abs) { try { return fs.readFileSync(abs, 'utf8'); } catch { return null; } }

/** Los `.md` sueltos de una carpeta que declaran `story:`, como `[{id, path}]`, en el orden del disco. */
function historiasSueltas(carpeta) {
  let nombres = [];
  try { nombres = fs.readdirSync(carpeta).filter((f) => f.endsWith('.md')); } catch { return []; }
  const historias = [];
  for (const f of nombres) {
    const abs = path.join(carpeta, f);
    const partes = partesDeHistoria(leer(abs));
    const id = partes && escalarDe(partes.fm, 'story');
    if (id) historias.push({ id, path: abs });
  }
  return historias;
}

/**
 * Las historias bajo `raiz`: `{historias: [{id, path}], avisos, esId}`. Con el buscador de historias del pipeline
 * (`story-discovery.js`, que pasa quien llama: vive con las skills), todas las de abajo, en cualquier carpeta, y
 * `esId` dice si un id tiene forma de número de historia con el criterio del repo (`configRoot`). Sin buscador, sólo
 * los `.md` sueltos de `raiz`, y vale todo id de una sola palabra (una ruta o un texto suelto no). `budgetMs` es el
 * tiempo del buscador; sin él, el suyo de siempre.
 */
function historiasBajo(raiz, buscador, configRoot, budgetMs) {
  if (!buscador) return { historias: historiasSueltas(raiz), avisos: [], esId: (id) => /^[\w.-]+$/.test(id) };
  const r = buscador.discoverStories(raiz, { configRoot: configRoot || buscador.findRepoRoot(raiz) || raiz, budgetMs, cache: false });
  const patron = r.config && r.config.idPattern;
  return { historias: r.stories.map((s) => ({ id: s.id, path: s.path })), avisos: r.warnings, esId: (id) => buscador.isWorkStoryId(id, patron) };
}

/**
 * Las madres que declara una hija: `{donde, encontradas: [{id, path, item}], noEncontradas: [id]}`, en el orden de
 * `items`. Con buscador se busca en todo el repo de la hija y sólo cuentan los ids con forma de número de historia (una
 * ruta o un texto suelto en el campo no es una madre: queda callado). Sin buscador, sólo en la carpeta de la hija.
 */
function buscarMadres(rutaHija, items, buscador) {
  const donde = (buscador && buscador.findRepoRoot(rutaHija)) || path.dirname(rutaHija);
  const { historias, esId } = historiasBajo(donde, buscador);
  const porId = new Map();
  for (const h of historias) if (!porId.has(h.id)) porId.set(h.id, h.path);
  const encontradas = [];
  const noEncontradas = [];
  for (const item of items) {
    if (!esId(item.id)) continue;
    const p = porId.get(item.id);
    if (p) encontradas.push({ id: item.id, path: p, item }); else noEncontradas.push(item.id);
  }
  return { donde, encontradas, noEncontradas };
}

/** ¿La madre ya declara en `followed_up_by:` el enlace de vuelta a la hija? */
function tieneEnlaceDeVuelta(fmMadre, idHija) {
  return listaDeEnlaces(fmMadre, 'followed_up_by').some((e) => e.id === idHija);
}

// ── El vocabulario de causas ──────────────────────────────────────────────────────────────────

/**
 * `{ruta, hash, causas[], motivo}`. Con `motivo` NO se cuenta nada: quien llama publica `null`,
 * jamás un cero — cuatro barras en cero se leerían como «no volvió nada».
 */
function leerCausas(ruta) {
  let hash = null;
  try {
    const txt = fs.readFileSync(ruta, 'utf8');
    hash = require('crypto').createHash('sha256').update(txt).digest('hex').slice(0, 12);
    const j = JSON.parse(txt);
    // 🔴 `!Array.isArray` explícito: en JS un array TAMBIÉN es `typeof 'object'`, y `Object.keys()`
    //    de un array devuelve sus índices — `"0","1","2"` pasarían por vocabulario.
    const obj = j && typeof j.causes === 'object' && j.causes !== null && !Array.isArray(j.causes)
      ? j.causes : null;
    if (!obj) {
      return { ruta, hash, causas: [], motivo: 'el vocabulario de causas del reproceso no trae un objeto `causes` (¿es una lista?)' };
    }
    const causas = Object.keys(obj);
    if (!causas.length) return { ruta, hash, causas: [], motivo: 'el vocabulario de causas del reproceso está vacío' };
    return { ruta, hash, causas, motivo: null };
  } catch (e) {
    return { ruta, hash, causas: [],
      motivo: `no se pudo leer el vocabulario de causas del reproceso (${e.code === 'ENOENT' ? 'ausente' : e.message})` };
  }
}

// ── ¿La story NACE en este commit? ────────────────────────────────────────────────────────────

/**
 * `true` sólo si el archivo no tiene NINGUNA historia previa bajo ninguna identidad.
 *
 * Tres preguntas, en orden de costo. Las dos últimas sólo se hacen si la primera no alcanzó, o sea
 * casi nunca (una story nueva por commit, como mucho):
 *
 *   1. ¿Hay historia en este repo? Sin repo git, sin `git`, o **con el repo recién inicializado y
 *      cero commits** → «no sé» → **existente**. 🔴 Que un repo sin commits cuente como existente
 *      es una DECISIÓN, no el resultado de un `catch` genérico: el día que alguien
 *      importa un repo entero de stories, el primer commit tendría CADA story «naciendo» y el
 *      lint bloquearía la importación completa. Un freno que muerde en el onboarding se apaga.
 *   2. La historia del archivo **siguiendo renombres** (`--follow`).
 *   3. Si aun así no hay historia: ¿existe ya en `HEAD` una story con **el mismo `story:`**? Un
 *      `git mv` acompañado de una reescritura grande hace que git la reporte como borrado+alta en
 *      vez de renombre, y ahí `--follow` tampoco la encuentra. La identidad declarada
 *      sí — es el mismo criterio con el que todo este arnés decide qué es una story.
 *   4. Si HEAD no la conoce y hay un merge en curso: las preguntas 2 y 3 desde cada cabeza del merge
 *      (`MERGE_HEAD`). Traer main a una rama atrasada mete en lo preparado para el commit las historias
 *      que main ya tenía; su historia vive en la cabeza del merge, no en HEAD. Sin merge en curso esto
 *      cuesta una sola llamada (la que ubica `MERGE_HEAD`), y sólo cuando HEAD no alcanzó.
 *
 * Falla siempre hacia **existente** (avisar), nunca hacia **nace ahora** (frenar): un freno que no
 * puede decidir no frena. Un `MERGE_HEAD` que no se lee, o una cabeza que no es un commit del repo,
 * es «no sé».
 */
function naceAhora(abs, storyId) {
  const dir = path.dirname(abs);
  const archivo = path.basename(abs);
  const git = (args, cwd) => gitOrThrow(cwd || dir, args, { timeout: 5000, maxBuffer: 1024 * 1024 });
  // ¿Esta revisión ya conoce la story, por su archivo (2) o por su `story:` (3)? `null` = no se pudo saber.
  // Sin revisión, las preguntas van a HEAD con las mismas llamadas de siempre.
  const laConoce = (rev) => {
    try {
      const log = ['log', '-1', '--follow', '--format=%H', ...(rev ? [rev] : []), '--', archivo];
      if (git(log).trim() !== '') return true;                                       // (2)
    } catch { return null; }
    if (!storyId) return false;
    try {                                                                            // (3)
      const raiz = git(['rev-parse', '--show-toplevel']).trim();
      if (!raiz) return false;
      // Con comillas, la comilla de cierre corta el número. Sin comillas, el número tiene que terminar el renglón (o
      // seguir un comentario): `story: 9.2` no es `story: 9.26`.
      const sinComillas = String(storyId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const busquedas = [
        ['--fixed-strings', `story: "${storyId}"`],
        ['--fixed-strings', `story: '${storyId}'`],
        ['-E', `story: ${sinComillas}[[:space:]]*(#.*)?$`],
      ];
      for (const [modo, patron] of busquedas) {
        let hit = '';
        // `git grep` sale 1 cuando no encuentra: eso es una respuesta. Cualquier otra salida es un error: «no sé».
        try { hit = git(['grep', '-l', modo, '-e', patron, rev || 'HEAD', '--', '*.md'], raiz); } catch (e) {
          if (!e || e.status !== 1) return null;
        }
        if (hit.trim() !== '') return true;
      }
    } catch { return null; }
    return false;
  };

  try { git(['rev-parse', '--verify', 'HEAD']); } catch { return false; }          // (1)

  const enHead = laConoce(null);
  if (enHead !== false) return false;

  const cabezas = cabezasDelMerge(git, dir);                                        // (4)
  if (cabezas === null) return false;
  for (const cabeza of cabezas) {
    try { git(['rev-parse', '--verify', '--quiet', `${cabeza}^{commit}`]); } catch { return false; }
    if (laConoce(cabeza) !== false) return false;
  }
  return true;
}

/**
 * Las cabezas de un merge en curso: un hash por renglón del archivo `MERGE_HEAD`, que se ubica con
 * `git rev-parse --git-path` (en un worktree no está en `<raíz>/.git`). `[]` sin merge en curso (el
 * archivo no existe o está vacío); `null` si no se pudo leer.
 */
function cabezasDelMerge(git, dir) {
  let ruta;
  try { ruta = git(['rev-parse', '--git-path', 'MERGE_HEAD']).trim(); } catch { return null; }
  if (!ruta) return null;
  let raw;
  try { raw = fs.readFileSync(path.resolve(dir, ruta), 'utf8'); } catch (e) { return e && e.code === 'ENOENT' ? [] : null; }
  return raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

module.exports = {
  tieneFollowupOf, tiposDeFollowupOf, idsDeFollowupOf, leerCausas, naceAhora, sinComentario, cuerpoBloque,
  listaDeEnlaces, partesDeHistoria, escalarDe, historiasBajo, buscarMadres, tieneEnlaceDeVuelta,
};
