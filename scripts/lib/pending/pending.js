'use strict';
/*
 * pending.js — la puerta de los pendientes (T-596): el único camino para escribir, listar y cerrar un pendiente del
 * equipo: una deuda o una propuesta de guía. Nadie escribe un pendiente en un archivo propio: pasa por acá, y acá se
 * elige dónde vive. Las propuestas de instintos y las fichas del vigilante y de dependencias no son de esta puerta:
 * tienen su ciclo propio (la pestaña Aprendizajes, sus pedidos): el tablero las lee sin copiarlas, para que no haya
 * dos lugares donde decidirlas.
 *
 * Dónde vive: en el tablero del sitio (board.js, que decide sitio o máquina), salvo que el perfil del equipo elija otra
 * plataforma para el área `pending` (`integrations.platform.pending`) Y diga dónde dentro de ella
 * (`integrations.platform.pending_place`: el repo, el proyecto, la lista). Entonces va por la capa de plataforma
 * (scripts/lib/platform/platform.js) a su conector, con las mismas tres operaciones y el lugar en `args.place`: ningún
 * conector lee el perfil por su cuenta, ni el .tycon/work-items.yaml de la carpeta actual (un proceso de la noche puede
 * correr en cualquier carpeta). Con la plataforma y sin el lugar, el tablero, con un aviso. El valor por defecto del
 * perfil no cuenta: un equipo con otra plataforma para el código sigue con los pendientes en el tablero hasta que elija.
 *
 * Además lee, sin copiar, lo que tiene otro dueño: el estado de las historias (su frontmatter), los pedidos abiertos de un
 * repo (su plataforma) y la lista de firmas (la escriben los frenos en la máquina).
 *
 * El contrato de las tres operaciones (lo cumple cada conector; los argumentos los valida esta puerta antes de llamarlo;
 * un conector de plataforma recibe además `place`, el lugar del perfil, y valida su forma):
 *   pending.create { kind, key, title, detail?, story?, short? }  → { id, created, warnings? }   (con la misma clave abierta: la misma, created:false;
 *                                                             warnings: lo que una persona tiene que saber del alta, en textos; la puerta lo suma a `aviso`.
 *                                                             El tablero avisa ahí si una abierta dice casi lo mismo con otra clave: `similarTo`)
 *   pending.list   { kind? }                              → [{ id, kind, key, title, state: 'abierto' }]   (sólo los abiertos; cada uno
 *                                                             trae además, si el conector los sabe, `story` y `detail`;
 *                                                             los de plataforma leen `story` con historiaDeLaDescripcion)
 *   pending.close  { id, outcome: 'hecho'|'descartado', reason } → { id, outcome }
 * Y tres que sólo atiende el tablero, porque escriben en la fila quién la tiene o una nota (otra plataforma contesta
 * no_soportado):
 *   pending.take    { id, session, machine, replace? }    → { id, quien, taken, antes? }   (quien: «<sesión> (<máquina>)»; taken:false si ya
 *                                                             era de esa sesión en esa máquina; si la tiene otra, `ocupada` y quién.
 *                                                             Con `replace`, la coordinadora o una persona se la pasa: `antes` es quien la tenía)
 *   pending.release { id, session?, machine? }            → { id, released, antes? }   (la suelta la sesión que la tiene, o la coordinadora
 *                                                             o una persona; otra sesión oye `ajena`. released:false si ya estaba libre)
 *   pending.note    { id, session, text }                 → { id }   (una nota fechada y firmada, después del detalle: el título y el
 *                                                             detalle no cambian; al listar vuelven en `notas`; nunca se rechaza
 *                                                             por el tope: las más viejas pasan al historial de la máquina)
 *   pending.link    { id, story: <id>|null, session }     → { id, story, linked, antes? }   (ata una ficha abierta a una historia, o la
 *                                                             desata con null, sin cerrarla; una nota firmada por `session` lo
 *                                                             deja dicho. linked:false si ya estaba así; antes: la historia de antes)
 * Respuestas: `{ ok:true, value }` o `{ ok:false, reason, detail }` con los motivos de la capa. Una lista que no se pudo
 * leer entera es `no_medido`, nunca una lista vacía.
 *
 * Diseño para quien suma un conector: docs/pendientes-la-puerta.md. Casos: scripts/tests/pending-door.test.js
 */
const path = require('path');

// sólo lo que se escribe por el tablero; lo que el tablero lee de otro dueño no es un tipo de pendiente
const KINDS = Object.freeze(['deuda', 'propuesta-guia']);
const OUTCOMES = Object.freeze(['hecho', 'descartado']);
const OPS = Object.freeze(['pending.create', 'pending.list', 'pending.close']);
// las que sólo atiende el tablero: no son del contrato de la capa de plataforma
const BOARD_OPS = Object.freeze(['pending.take', 'pending.release', 'pending.note', 'pending.link']);
// el nombre de una sesión o de una máquina en el «quien» de una ficha: un renglón, sin los paréntesis que los separan,
// y sin «]» ni «·»: la sesión firma la nota como «[nota <hora>, <sesión>]», y las notas se separan con « · »; con ellos,
// una sesión armaría una nota que parece de otra
const NAME = /^[^\r\n()\]·]{1,40}$/;
// una nota sobre una ficha: un renglón, sin el « · » que separa las notas del detalle y de la historia en la nota de la fila
const NOTE_MAX = 500;
// la clave identifica el pendiente en su origen (DEF-12, el id de un hallazgo): sin espacios ni separadores del título
const KEY = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/;
// el id de una historia: al listar se lee del último renglón de la nota, y un espacio lo corta
const storyProblem = (v) => (typeof v === 'string' && v.trim() !== '' && v.length <= 80 && !/\s/.test(v) ? null
  : 'story, si viene, es el id de la historia, sin espacios (al listar se lee del último renglón y un espacio lo corta)');
const TEXT_MAX = 2000;

const no = (reason, detail) => ({ ok: false, reason, detail });
const texto = (v, max = TEXT_MAX) => typeof v === 'string' && v.trim() !== '' && v.length <= max;

/** Si los argumentos de una operación tienen la forma del contrato. El problema en texto, o null. */
function argsProblem(op, a) {
  if (!OPS.includes(op) && !BOARD_OPS.includes(op)) return `operación desconocida: ${op} (van ${OPS.concat(BOARD_OPS).join(', ')})`;
  if (a === null || typeof a !== 'object' || Array.isArray(a)) return 'los argumentos no son un objeto';
  // el lugar lo pone la puerta desde el perfil: uno que llega de quien llama escribiría donde el equipo no eligió
  if (Object.prototype.hasOwnProperty.call(a, 'place')) return 'place no se pasa: lo pone la puerta desde integrations.platform.pending_place del perfil';
  if (op === 'pending.create') {
    if (!KINDS.includes(a.kind)) return `kind tiene que ser uno de ${KINDS.join(', ')} (es ${JSON.stringify(a.kind)})`;
    if (!(typeof a.key === 'string' && KEY.test(a.key))) return `key es la clave del pendiente en su origen, sin espacios (es ${JSON.stringify(a.key)})`;
    if (!texto(a.title, 300) || /[\r\n]/.test(a.title)) return 'title es un texto de una línea, de hasta 300 caracteres';
    if (a.detail != null && !texto(a.detail)) return `detail, si viene, es un texto de hasta ${TEXT_MAX} caracteres`;
    if (a.story != null && storyProblem(a.story)) return storyProblem(a.story);
    if (a.short != null && (!texto(a.short, 70) || /[\r\n]/.test(a.short))) return 'short, si viene, es el pendiente en castellano llano: un renglón de hasta 70 caracteres';
    return null;
  }
  if (BOARD_OPS.includes(op)) {
    if (!(typeof a.id === 'string' && a.id.trim())) return 'id es el de la ficha, como lo dio pending.create o pending.list';
    const nombre = (k) => typeof a[k] === 'string' && a[k].trim() && NAME.test(a[k]);
    const malNombre = (k) => `${k} es un nombre de un renglón, de hasta 40 caracteres, sin paréntesis, «]» ni «·»`;
    // la sesión que la suelta va con su máquina, como al tomarla: la del mismo nombre en otra máquina es otra sesión
    if (op === 'pending.release') return a.session == null ? null : !nombre('session') ? malNombre('session') : nombre('machine') ? null : malNombre('machine');
    if (op === 'pending.link') {
      if (!nombre('session')) return malNombre('session');
      // null la desata: se dice a propósito, no se deduce de que falte
      if (!Object.prototype.hasOwnProperty.call(a, 'story')) return 'story es la historia a la que se ata la ficha, o null para desatarla';
      return a.story === null ? null : storyProblem(a.story);
    }
    if (op === 'pending.note') {
      if (!nombre('session')) return malNombre('session');
      if (!texto(a.text, NOTE_MAX) || /[\r\n]/.test(a.text) || /\s·\s/.test(a.text)) return `text es la nota: un renglón de hasta ${NOTE_MAX} caracteres, sin « · » (separa las notas del detalle)`;
      return null;
    }
    for (const k of ['session', 'machine']) if (!nombre(k)) return malNombre(k);
    return a.replace == null || typeof a.replace === 'boolean' ? null : 'replace, si viene, es true o false';
  }
  if (op === 'pending.list') return a.kind == null || KINDS.includes(a.kind) ? null : `kind, si viene, es uno de ${KINDS.join(', ')}`;
  if (!(typeof a.id === 'string' && a.id.trim())) return 'id es el del pendiente, como lo dio pending.create o pending.list';
  if (!OUTCOMES.includes(a.outcome)) return `outcome tiene que ser ${OUTCOMES.join(' o ')}`;
  return texto(a.reason, 500) ? null : 'reason dice por qué se cierra, en un texto de hasta 500 caracteres';
}

/** Si un resultado de un conector cumple lo que promete su operación. El problema en texto, o null. */
function valueProblem(op, v) {
  if (op === 'pending.create') {
    if (!(v && typeof v.id === 'string' && v.id && typeof v.created === 'boolean')) return 'create devuelve { id, created }';
    return v.warnings === undefined || (Array.isArray(v.warnings) && v.warnings.every((x) => typeof x === 'string')) ? null : 'los warnings de create son una lista de textos';
  }
  if (op === 'pending.close') return v && typeof v.id === 'string' && OUTCOMES.includes(v.outcome) ? null : 'close devuelve { id, outcome }';
  if (op === 'pending.take') return v && typeof v.id === 'string' && typeof v.quien === 'string' && typeof v.taken === 'boolean' && (v.antes == null || typeof v.antes === 'string') ? null : 'take devuelve { id, quien, taken, antes? }';
  if (op === 'pending.release') return v && typeof v.id === 'string' && typeof v.released === 'boolean' && (v.antes == null || typeof v.antes === 'string') ? null : 'release devuelve { id, released, antes? }';
  if (op === 'pending.note') return v && typeof v.id === 'string' ? null : 'note devuelve { id }';
  if (op === 'pending.link') return v && typeof v.id === 'string' && (v.story === null || typeof v.story === 'string') && typeof v.linked === 'boolean' && (v.antes == null || typeof v.antes === 'string') ? null : 'link devuelve { id, story, linked, antes? }';
  if (!Array.isArray(v)) return 'list devuelve una lista';
  const mala = v.find((x) => !(x && typeof x.id === 'string' && KINDS.includes(x.kind) && typeof x.key === 'string' && typeof x.title === 'string' && x.state === 'abierto'));
  return mala ? `list trae un pendiente sin la forma { id, kind, key, title, state: 'abierto' }: ${JSON.stringify(mala).slice(0, 120)}` : null;
}

/**
 * Dónde viven los pendientes: `{ connector: 'site' }`; `{ connector: <nombre>, place }` (el perfil eligió la plataforma
 * del área `pending` y su lugar); `{ connector: 'site', aviso }` (eligió la plataforma sin decir el lugar); o
 * `{ problem }` si el perfil no se pudo leer: un perfil roto pudo haber elegido otra plataforma, y entonces no se escribe
 * en ninguna.
 */
function where(opts = {}) {
  if (opts.connector) return { connector: opts.connector, ...(opts.place ? { place: opts.place } : {}) };
  const p = require('../platform/platform.js').profileChoice(opts);
  if (p.problem) return { problem: p.problem };
  const v = p.value && typeof p.value === 'object' ? p.value : {};
  const elegida = typeof v.pending === 'string' && v.pending && v.pending !== 'site' ? v.pending : null;
  if (!elegida) return { connector: 'site' };
  const place = v.pending_place && typeof v.pending_place === 'object' && Object.keys(v.pending_place).length ? v.pending_place : null;
  if (!place) return { connector: 'site', aviso: `el perfil elige ${elegida} para los pendientes pero no dice dónde (integrations.platform.pending_place): van al tablero` };
  return { connector: elegida, place };
}

/** Lo que contestó un conector, contra el contrato: la respuesta tal cual, `no_medido` si se salió de la forma. */
function revisada(op, r, w) {
  if (!r || (r.ok !== true && r.ok !== false)) return no('no_medido', `el conector ${w.connector} contestó sin la forma del contrato`);
  if (r.ok) {
    const vp = valueProblem(op, r.value);
    if (vp) return no('no_medido', `el conector ${w.connector} contestó fuera del contrato: ${vp}`);
  }
  // lo que el conector avisa de un alta (el pendiente quedó sin su etiqueta y no se va a encontrar) sale por `aviso`, que
  // es lo que quien llama le muestra a una persona: en `value.warnings` sólo lo ve quien lo busca
  // (lo mismo con lo que avisa un pase o una suelta que no quedó anotada en la ficha)
  const delAlta = r.ok && ['pending.create', 'pending.take', 'pending.release'].includes(op) && Array.isArray(r.value.warnings) ? r.value.warnings : [];
  // lo que el conector avisa fuera del valor (el tablero que dejó de ir al sitio) también va a `aviso`
  const avisos = [w.aviso, r.aviso, ...delAlta].filter((x) => typeof x === 'string' && x.trim());
  return { ...r, connector: w.connector, ...(avisos.length ? { aviso: avisos.join(' · ') } : {}) };
}
const falla = (w, e) => no('no_medido', `el conector ${w.connector} falló (${String((e && e.message) || e).split('\n')[0]})`);

/**
 * La puerta: valida, elige el conector y le pasa el pedido. `opts`: los de la capa de plataforma (`env`, `home`, …) y,
 * para el sitio, `stateDir`; `connector` fuerza uno (las pruebas).
 */
async function run(op, args = {}, opts = {}) {
  const p = argsProblem(op, args);
  if (p) return no('rechazado', p);
  const w = where(opts);
  if (w.problem) return no('sin_plataforma', `no sé dónde viven los pendientes: ${w.problem}. No escribí ni leí nada`);
  if (BOARD_OPS.includes(op) && w.connector !== 'site') return no('no_soportado', `tomar, soltar, anotar o atar a una historia una ficha lo hace sólo el tablero, y los pendientes viven en ${w.connector}: no escribí nada`);
  let r;
  try {
    r = w.connector === 'site'
      ? await require('./site-connector.js').run(op, args, opts)
      : await require('../platform/platform.js').run(op, { ...args, place: w.place }, opts);
  } catch (e) {
    return falla(w, e);
  }
  return revisada(op, r, w);
}

/**
 * `pending.list` sin esperar, para los lectores que no son asíncronos (los controles del pipeline). El tablero se lee
 * acá mismo; otra plataforma, por el comando `scripts/tools/pending.js list --json` en un proceso aparte, que espera a
 * su conector. Misma respuesta y mismos motivos que `run`.
 */
function listSync(args = {}, opts = {}) {
  const p = argsProblem('pending.list', args);
  if (p) return no('rechazado', p);
  const w = where(opts);
  if (w.problem) return no('sin_plataforma', `no sé dónde viven los pendientes: ${w.problem}. No leí nada`);
  let r;
  try {
    if (w.connector === 'site') r = require('./site-connector.js').run('pending.list', args, opts);
    else {
      const cli = path.join(__dirname, '..', '..', 'tools', 'pending.js');
      const sal = require('child_process').spawnSync(process.execPath, [cli, 'list', '--json', ...(args.kind ? ['--kind', args.kind] : [])],
        // el tope de Node para leer es 1 MB: una lista más larga cae en falla; 16 MB, como sus vecinos
        { env: opts.env || process.env, encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 16 * 1024 * 1024 });
      if (sal.error) throw sal.error;
      try { r = JSON.parse(sal.stdout); } catch (_) { return no('no_medido', `el comando de los pendientes no contestó JSON (salió ${sal.status})`); }
      // el comando ya pasó por la puerta: su conector es el de su respuesta
      return r && typeof r === 'object' ? r : no('no_medido', 'el comando de los pendientes no contestó un objeto');
    }
  } catch (e) {
    return falla(w, e);
  }
  return revisada('pending.list', r, w);
}

/**
 * La historia que un conector de plataforma escribió al crear, en el último renglón de la descripción
 * (`Historia: <id>`), o null: así la devuelve al listar sin otro campo en la plataforma. La descripción puede llegar en
 * HTML (Azure DevOps la guarda así si alguien la edita en la web: cada bloque es un renglón) o en markdown con la
 * puntuación escapada (`Historia\: 9\.4`). Si el editor de la web junta el detalle y la historia en un solo bloque,
 * «Historia: <id>» al final del texto vale igual. Un «Historia:» en el medio del detalle, o seguido de una frase, no
 * cuenta: el id de una historia no lleva espacios. El espacio duro (U+00A0, `&nbsp;`, `&#160;`) cuenta como espacio.
 */
/** El texto sin etiquetas HTML: se repite hasta que no cambie, así los restos de dos etiquetas no arman otra. */
function sinEtiquetas(s) {
  let t = s;
  for (let antes = null; antes !== t;) { antes = t; t = t.replace(/<[^<>]*>/g, ''); }
  return t;
}

function historiaDeLaDescripcion(texto) {
  const t = sinEtiquetas(String(texto == null ? '' : texto)
    .replace(/<br\s*\/?>|<\/?(?:div|p|li|ul|ol|h[1-6]|tr|table|blockquote|pre)\b[^>]*>/gi, '\n'))
    .replace(/&nbsp;|&#160;|&#xa0;|\u00a0/gi, ' ').replace(/&amp;/g, '&').replace(/\\([\\`*_{}[\]()#+\-.!:|>~])/g, '$1')
    .replace(/\r/g, '').replace(/\s+$/, '');
  const m = t.match(/(?:^|\s)Historia:[ \t]*(\S+)[ \t]*$/);
  return m && m[1].length <= 80 ? m[1] : null;
}

/**
 * Los pendientes de una lista que son de la historia `storyId`: por su campo `story` (el tablero lo da), o porque la
 * clave la nombra entera (un número de historia más largo, o con un nivel más, es de otra historia). El título no
 * cuenta: una deuda de una historia puede nombrar a otra al contar de qué depende.
 */
function deLaHistoria(lista, storyId) {
  const id = String(storyId || '').trim();
  if (!id || !Array.isArray(lista)) return [];
  const re = new RegExp(`(^|[^\\w.])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w]|\\.\\d)`);
  return lista.filter((x) => x && (String(x.story || '') === id || re.test(String(x.key || ''))));
}

// ── Las fichas que se parecen ───────────────────────────────────────────────────────────────────────────────────────

// las palabras que no dicen de qué trata una ficha
const EMPTY_WORDS = new Set(('para pero como cuando donde desde hasta entre sobre sino esta este esto estos estas tiene tienen puede pueden '
  + 'hace hacen queda quedan sigue dice dicen aunque porque algo otra otro otras otros cada todo toda todos todas mismo misma tambien solo sola '
  + 'antes despues ahora nunca siempre deja dejan sale salen falta ficha fichas with that this from when').split(' '));
// cuántas palabras en común y qué parte de la ficha más corta: sobre un tablero de 181 fichas abiertas marca 24 pares,
// casi todos de una tanda de fichas hechas con un molde; con 3 palabras y 0,6 marcaba 81, demasiados para leerlos
const SIMILAR_MIN_WORDS = 4;
const SIMILAR_MIN_SHARE = 0.8;

/** Las palabras de la clave y el título de una ficha: en minúscula, sin tildes, de cuatro letras o más. */
function wordsOf(p) {
  const t = `${(p && p.key) || ''} ${(p && p.title) || ''}`.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return new Set((t.match(/[\p{L}\p{N}]+/gu) || []).filter((w) => w.length >= 4 && !EMPTY_WORDS.has(w)));
}

/**
 * Las fichas de `lista` que dicen casi lo mismo que `p` (por las palabras de su clave y su título), de la más parecida a
 * la menos. No cuenta la propia (mismo `id`, o mismo tipo y clave). Es un aviso para una persona, no una decisión: dos
 * sesiones anotan la misma falla con claves distintas, y la clave sola no las junta.
 */
function similarTo(p, lista) {
  const mias = wordsOf(p);
  if (!mias.size || !Array.isArray(lista)) return [];
  const out = [];
  for (const x of lista) {
    if (!x || (p.id && x.id === p.id) || (x.kind === p.kind && x.key === p.key)) continue;
    const suyas = wordsOf(x);
    let comunes = 0;
    for (const w of mias) if (suyas.has(w)) comunes += 1;
    const parte = comunes / Math.max(1, Math.min(mias.size, suyas.size));
    if (comunes >= SIMILAR_MIN_WORDS && parte >= SIMILAR_MIN_SHARE) out.push({ x, parte, comunes });
  }
  return out.sort((a, b) => b.parte - a.parte || b.comunes - a.comunes).map((o) => o.x);
}

// ── Lo que el tablero lee y no copia ────────────────────────────────────────────────────────────────────────────────

/** Las historias de un repo, desde su frontmatter: `[{ id, title, status, rel }]`, o no_medido si alguna no se pudo leer. */
function readStories(repoDir) {
  let r;
  try { r = require(path.join(__dirname, '..', '..', 'tools', 'story-index.js')).collect(repoDir); } catch (e) {
    return no('no_medido', `no pude leer las historias de ${repoDir} (${String((e && e.message) || e).split('\n')[0]})`);
  }
  // una historia que no se pudo leer entera no está en la lista: la lista ya no es entera
  const problemas = r.problems || [];
  if (problemas.length) return no('no_medido', `${problemas[0]}${problemas.length > 1 ? ` (y ${problemas.length - 1} más)` : ''}`);
  return { ok: true, value: (r.stories || []).map((s) => ({ id: String(s.id), title: s.title, status: s.status, rel: s.rel })) };
}

/** Los pedidos abiertos de un repo, de su plataforma (`change-request.list`). La respuesta de la capa, tal cual. */
function readOpenRequests(repo, opts = {}) {
  return require('../platform/platform.js').run('change-request.list', {}, { ...opts, repo });
}

/** Lo que espera la firma de la persona, de la lista que escriben los frenos en la máquina. `{ ok, value: { filas, problemas } }`. */
function readSignatures(home, opts = {}) {
  try { return { ok: true, value: require('../signature-list.js').abiertos(home, opts) }; } catch (e) {
    return no('no_medido', `no pude leer la lista de firmas (${String((e && e.message) || e).split('\n')[0]})`);
  }
}

module.exports = { KINDS, OUTCOMES, OPS, BOARD_OPS, KEY, NOTE_MAX, argsProblem, valueProblem, where, run, listSync, deLaHistoria, similarTo, readStories, readOpenRequests, readSignatures, historiaDeLaDescripcion };
