'use strict';
// contract.js — el contrato de la capa de plataforma: las operaciones del dominio, los motivos con que una contesta que
// no, y qué decide la plataforma de cada operación. Lo comparten el lector de integraciones (que valida los manifiestos
// de los conectores) y la capa (scripts/lib/platform/platform.js), sin requerirse entre ellos.

// Las veintisiete operaciones: seis del pedido de trabajo (crear, cambiar, cerrar, buscar por etiqueta, leer su estado y
// el comentario vivo de la ejecución), siete del pedido de cambio (abrir, votar, listar los abiertos, leer uno por su
// número, sus archivos, traerle la rama destino y el comentario vivo de la ejecución), lo asignado, la CI (leerla, por qué salió en rojo y relanzar lo que falló), la cola,
// los despliegues, la regla de aprobación de una rama, las alertas abiertas del análisis de seguridad y los hallazgos de
// calidad abiertos en la rama principal, los repos de una fuente (listarlos y clonar uno), y los tres de los pendientes del equipo (crear, listar
// los abiertos y cerrar uno: scripts/lib/pending/pending.js, que es la única que los llama). Un conector declara cuáles
// implementa; las demás contestan no_soportado.
const OPERATIONS = Object.freeze([
  'work-item.create', 'work-item.update', 'work-item.close', 'work-item.find', 'work-item.read', 'work-item.status-comment',
  'change-request.open', 'change-request.vote', 'change-request.list', 'change-request.read',
  'change-request.files', 'change-request.update', 'change-request.status-comment',
  'assigned.list', 'ci.read', 'ci.why', 'ci.rerun', 'queue.read', 'deployments.read', 'branch-rules.read', 'security-alerts.list',
  'quality-findings.list', 'repos.list', 'repos.clone',
  'pending.create', 'pending.list', 'pending.close',
]);

// Los motivos de un «no». Una lectura que falló es no_medido: nunca una lista vacía ni un cero.
const REASONS = Object.freeze(['sin_plataforma', 'sin_credencial', 'no_soportado', 'no_encontrado', 'rechazado', 'red', 'no_medido']);

// Las operaciones atadas a un repo: van por la plataforma que declara ese repo en team-repos.json.
const REPO_OPERATIONS = Object.freeze(['change-request.open', 'change-request.vote', 'change-request.list', 'change-request.read', 'change-request.files', 'change-request.update', 'change-request.status-comment', 'ci.read', 'ci.why', 'ci.rerun', 'branch-rules.read', 'security-alerts.list', 'quality-findings.list']);

// Las operaciones de una fuente (un dueño o un grupo de repos que mide la noche, `nightly.sources` de operations.json):
// van por la plataforma de esa fuente (`source.platform`), nunca por el perfil ni por el repo actual.
const SOURCE_OPERATIONS = Object.freeze(['repos.list', 'repos.clone']);

// Las demás las elige el perfil del equipo (`integrations.platform`): por su área, o por el valor por defecto.
// `pending`: los pendientes del equipo. Sin elegirla, viven en el tablero del sitio (pending.js): el valor por defecto
// del perfil no la alcanza.
const AREAS = Object.freeze(['default', 'workItems', 'queue', 'pending']);
const AREA_OF = Object.freeze({
  'work-item.create': 'workItems', 'work-item.update': 'workItems', 'work-item.close': 'workItems',
  'work-item.find': 'workItems', 'work-item.read': 'workItems', 'work-item.status-comment': 'workItems',
  'assigned.list': 'workItems', 'queue.read': 'queue', 'deployments.read': 'default',
  'pending.create': 'pending', 'pending.list': 'pending', 'pending.close': 'pending',
});

/** El área del perfil que elige la plataforma de una operación que no es de un repo (null si es de un repo). */
function areaOf(operation) { return REPO_OPERATIONS.includes(operation) || SOURCE_OPERATIONS.includes(operation) ? null : (AREA_OF[operation] || 'default'); }

// Las que aceptan que quien llama nombre el conector (`connector` en las opciones de la capa): leer lo asignado y una
// tarjeta, que pueden ser de otra herramienta que la del equipo. Las que escriben, no: la lista del equipo es una.
const NAMED_OPERATIONS = Object.freeze(['work-item.read', 'assigned.list']);

const presenteArg = (x) => x !== undefined && x !== null;

/**
 * Si los argumentos de una operación de fuente tienen la forma del contrato. Las dos llevan `source` (un objeto con
 * `platform` y las claves del repo de esa plataforma sin la última, `repo`) y, opcional, `credential` (el token de esa
 * plataforma, que pasa quien llama). `repos.list` contesta `[{ id, name, archived }]`. `repos.clone` lleva además `id`
 * (el que dio la lista), `dest` (una carpeta absoluta) y `sparse` (los patrones del clon liviano, que pone el núcleo) o
 * `depth` (la profundidad del clon completo); con `sparse`, opcional, `history` (pathspecs de git cuyo contenido en todo
 * el historial el conector deja bajado al clonar, mientras tiene la credencial: quien lee el clon después no la tiene);
 * contesta `{ dir }`, y con `history`, `history: 'completa' | 'incompleta' | 'innecesaria'` (con `historyDetail` si
 * quedó incompleta; `innecesaria`: el repo no tiene `.tycon/` ni `.advisors/` y las métricas no lo miden). Devuelve el problema en texto, o null. Qué claves
 * lleva la fuente de cada plataforma lo valida quien la lee (operations-config.js).
 */
function sourceArgsProblem(operation, a) {
  if (a === null || typeof a !== 'object' || Array.isArray(a)) return 'los argumentos no son un objeto';
  const s = a.source;
  if (s === null || typeof s !== 'object' || Array.isArray(s)) return 'falta source: la fuente, con su platform';
  if (!(typeof s.platform === 'string' && /^[a-z][a-z0-9-]*$/.test(s.platform))) return `source.platform tiene que ser el nombre de una plataforma (es ${JSON.stringify(s.platform)})`;
  if (presenteArg(a.credential) && typeof a.credential !== 'string') return 'credential, si viene, es un texto';
  if (operation !== 'repos.clone') return null;
  // el id llega a la dirección del clon: sin opciones disfrazadas, sin `..` ni espacios
  if (!(typeof a.id === 'string' && /^(?![-/])(?!.*\.\.)\S{1,400}$/.test(a.id))) return `id tiene que ser el repo que dio la lista (es ${JSON.stringify(a.id)})`;
  if (!(typeof a.dest === 'string' && (a.dest.startsWith('/') || /^[A-Za-z]:[\\/]/.test(a.dest)))) return 'dest tiene que ser una carpeta absoluta';
  const conSparse = presenteArg(a.sparse); const conDepth = presenteArg(a.depth);
  if (conSparse === conDepth) return 'el clon lleva sparse (los patrones del clon liviano) o depth (la profundidad), uno de los dos';
  if (conSparse && !(Array.isArray(a.sparse) && a.sparse.length && a.sparse.every((p) => typeof p === 'string' && p.trim() && !p.startsWith('-')))) return 'sparse es una lista de patrones';
  if (conDepth && !(Number.isInteger(a.depth) && a.depth >= 1)) return 'depth es un entero mayor que 0';
  if (presenteArg(a.history)) {
    if (!conSparse) return 'history va sólo con sparse (el clon liviano)';
    if (!(Array.isArray(a.history) && a.history.length && a.history.every((p) => typeof p === 'string' && p.trim() && !p.startsWith('-')))) return 'history es una lista de pathspecs';
  }
  return null;
}

/** Si un resultado tiene la forma del contrato: `{ok:true, value}` o `{ok:false, reason, detail}` con un motivo cerrado. */
function shapeProblem(r) {
  if (r === null || typeof r !== 'object' || Array.isArray(r)) return 'la respuesta no es un objeto';
  if (r.ok === true) return Object.prototype.hasOwnProperty.call(r, 'value') ? null : 'dice ok sin traer «value»';
  if (r.ok !== false) return '«ok» no es true ni false';
  if (!REASONS.includes(r.reason)) return `motivo fuera del vocabulario: ${JSON.stringify(r.reason)}`;
  return typeof r.detail === 'string' && r.detail.trim() ? null : 'dice que no sin «detail»';
}

const VEREDICTO = Object.freeze({ succeeded: 'verde', failed: 'rojo', running: 'corriendo', none: 'ninguna' });

/**
 * Lo que un control puede concluir de una lectura de `ci.read` o `queue.read`: `verde`, `rojo`, `corriendo` o `ninguna`
 * (la CI), `medido` (la cola), y `no_medido` para todo lo demás. Cualquier «no» (también `no_soportado`: la plataforma
 * no lo atiende) y cualquier respuesta sin forma es `no_medido`: verde sólo con una corrida que terminó bien.
 */
function verdictOf(r) {
  if (!r || r.ok !== true || !Object.prototype.hasOwnProperty.call(r, 'value')) return 'no_medido';
  if (Array.isArray(r.value)) return 'medido';
  const state = r.value && typeof r.value === 'object' ? r.value.state : undefined;
  return Object.prototype.hasOwnProperty.call(VEREDICTO, state) ? VEREDICTO[state] : 'no_medido';
}

// Las operaciones que llevan la estimación vigente de la historia (`estimate`); las demás la ignoran.
const ESTIMATE_OPERATIONS = Object.freeze(['work-item.create', 'work-item.update']);
const ESTIMATE_UNITS = Object.freeze(['hours', 'days', 'points']);

const positivo = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;
const presente = (x) => x !== undefined && x !== null;

/**
 * Si una estimación tiene la forma del contrato: `{ value, unit, hours?, level?, version? }`, con `value` mayor que 0 y
 * `unit` en horas, días o puntos. Devuelve el problema en texto, o null. Qué campo de la plataforma la recibe lo decide
 * cada conector.
 */
function estimateProblem(e) {
  if (e === null || typeof e !== 'object' || Array.isArray(e)) return 'la estimación no es un objeto { value, unit }';
  if (!positivo(e.value)) return `la estimación tiene que traer value, un número mayor que 0 (es ${JSON.stringify(e.value)})`;
  if (!ESTIMATE_UNITS.includes(e.unit)) return `la unidad de la estimación tiene que ser ${ESTIMATE_UNITS.join(', ')} (es ${JSON.stringify(e.unit)})`;
  if (presente(e.hours) && !positivo(e.hours)) return `las horas de la estimación tienen que ser un número mayor que 0 (son ${JSON.stringify(e.hours)})`;
  // el nivel y la versión llegan al texto de un comentario: una palabra y un entero, nada más
  if (presente(e.level) && !(typeof e.level === 'string' && /^\p{L}{1,20}$/u.test(e.level))) return `el nivel de la estimación tiene que ser una palabra (es ${JSON.stringify(e.level)})`;
  if (presente(e.version) && !(Number.isInteger(e.version) && e.version > 0)) return `la versión de la estimación tiene que ser un entero mayor que 0 (es ${JSON.stringify(e.version)})`;
  return null;
}

// una rama que llega a la línea de comandos de la plataforma: sin opciones disfrazadas (`-x`), sin `..` ni espacios
const RAMA = /^(?!-)(?!.*\.\.)(?!\/)[A-Za-z0-9._\/-]{1,200}$/;
const noNegativo = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;

/**
 * Si los argumentos de `change-request.open` tienen la forma del contrato: `{ sourceBranch, targetBranch, text,
 * deleteSourceBranch, title?, check?, waitMinutes?, pollSeconds?, repoDir? }`. `text` es el mensaje entero (su primera
 * línea es el título si no viene `title`); `check`, el nombre del control que se espera en una plataforma sin entrada
 * automática; `waitMinutes` y `pollSeconds`, los topes de esa espera. Devuelve el problema en texto, o null.
 */
function openProblem(a) {
  if (a === null || typeof a !== 'object' || Array.isArray(a)) return 'los argumentos no son un objeto';
  for (const k of ['sourceBranch', 'targetBranch']) if (!(typeof a[k] === 'string' && RAMA.test(a[k]))) return `${k} tiene que ser el nombre de una rama (es ${JSON.stringify(a[k])})`;
  if (!(typeof a.text === 'string' && a.text.trim())) return 'falta text: el mensaje del pedido (su primera línea es el título)';
  if (typeof a.deleteSourceBranch !== 'boolean') return 'deleteSourceBranch tiene que ser true o false: si la rama se borra al entrar';
  if (presente(a.title) && !(typeof a.title === 'string' && a.title.trim())) return 'title, si viene, es un texto';
  if (!presente(a.title) && !a.text.split('\n', 1)[0].trim()) return 'sin title, la primera línea de text es el título: no puede estar en blanco';
  // el título y el texto van sueltos a la línea de comandos de la plataforma: no pueden parecer una opción («-») ni un
  // archivo para leer («@», que `az` reemplaza por el contenido de ese archivo de la máquina)
  for (const [k, nombre] of [['title', 'el título'], ['text', 'el texto']]) {
    if (presente(a[k]) && /^[-@]/.test(a[k])) return `${nombre} no puede empezar con «${a[k][0]}»: la plataforma lo tomaría como ${a[k][0] === '-' ? 'una opción' : 'un archivo para leer'}`;
  }
  if (presente(a.check) && !(typeof a.check === 'string' && /^[^\n]{1,200}$/.test(a.check))) return 'check, si viene, es el nombre de un control';
  for (const k of ['waitMinutes', 'pollSeconds']) if (presente(a[k]) && !noNegativo(a[k])) return `${k}, si viene, es un número mayor o igual que 0`;
  if (presente(a.repoDir) && typeof a.repoDir !== 'string') return 'repoDir, si viene, es una carpeta';
  return null;
}

/**
 * El comentario vivo de una ejecución (T-521): un solo comentario por destino, que el conector crea la primera vez y
 * después edita. Lo encuentra por la marca oculta con la clave de la ejecución, que el núcleo pone en el texto; edita
 * sólo uno que la lleve. `statusMarker(key)` arma esa marca.
 */
const STATUS_KEY = /^[A-Za-z0-9._-]{1,120}$/;
function statusMarker(key) {
  return `<!-- ${statusToken(key)} -->`;
}

/**
 * La misma marca, sin el comentario HTML que la oculta: para una plataforma que guarda el comentario como HTML saneado
 * o como texto plano, donde un comentario HTML se borra o se ve escrito. Es texto común (letras, números, «.», «_», «-»
 * y «:»), que ningún saneador saca ni escapa; el conector la pone a la vista en lugar de la oculta.
 */
function statusToken(key) {
  return `tycon-run-status:${String(key).replace(/[^A-Za-z0-9._-]/g, '_')}`;
}

/**
 * Si `text` lleva la marca de `key`, oculta o a la vista. La clave termina donde termina la marca: la de `k1` no encaja
 * en un comentario de `k1-2`.
 */
function hasStatusMark(text, key) {
  if (typeof text !== 'string') return false;
  const t = statusToken(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`${t}(?![A-Za-z0-9._-])`).test(text);
}

/**
 * Si los argumentos de `change-request.status-comment` (`{ number, text, key }`) o `work-item.status-comment`
 * (`{ id, text, key }`) tienen la forma del contrato: el texto trae la marca de esa clave. Devuelve el problema, o null.
 */
function statusCommentProblem(operation, a) {
  if (a === null || typeof a !== 'object' || Array.isArray(a)) return 'los argumentos no son un objeto';
  if (!(typeof a.key === 'string' && STATUS_KEY.test(a.key))) return `key tiene que ser la clave de la ejecución (letras, números, «.», «_» y «-»; es ${JSON.stringify(a.key)})`;
  if (!(typeof a.text === 'string' && a.text.includes(statusMarker(a.key)))) return 'text tiene que traer la marca de su clave (statusMarker)';
  if (a.text.length > 65000) return `text pasa el tope de 65000 caracteres (tiene ${a.text.length})`;
  if (operation === 'change-request.status-comment' && !(Number.isInteger(a.number) && a.number > 0)) return `number tiene que ser el número del pedido (es ${JSON.stringify(a.number)})`;
  if (operation === 'work-item.status-comment' && !((Number.isInteger(a.id) && a.id > 0) || (typeof a.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(a.id)))) return `id tiene que ser el del pedido de trabajo (es ${JSON.stringify(a.id)})`;
  return null;
}
const STATUS_OPERATIONS = Object.freeze(['change-request.status-comment', 'work-item.status-comment']);

/**
 * Lo que le falta a la regla de aprobación de una rama (`branch-rules.read`) para frenar un pedido que nadie aprobó:
 * `[]` si sirve. Sirve la que está prendida, bloquea, pide al menos una aprobación, cuenta el voto de quien abrió el
 * pedido y borra los votos con cada empuje nuevo. El voto de quien abre cuenta porque las sesiones abren los pedidos con
 * el usuario del dev: sin eso, el único que podría aprobarlos no puede. `null` (sin regla) falta entera.
 */
function approvalFaults(a) {
  if (a === null || a === undefined) return ['no hay regla de aprobación: un pedido entra sin que nadie lo apruebe'];
  if (typeof a !== 'object' || Array.isArray(a)) return ['la regla de aprobación no se puede leer'];
  const out = [];
  if (a.enabled !== true) out.push('la regla de aprobación está apagada');
  if (a.blocking !== true) out.push('la regla de aprobación no frena el pedido (es opcional)');
  if (!Number.isInteger(a.minimum)) out.push('la regla no dice cuántas aprobaciones pide');
  else if (a.minimum < 1) out.push(`la regla pide ${a.minimum} aprobaciones: tiene que pedir al menos una`);
  if (a.creatorVoteCounts !== true) out.push('no cuenta el voto de quien abrió el pedido: los abre la sesión con el usuario del dev, y nadie más podría aprobarlo');
  if (a.resetOnSourcePush !== true) out.push('una aprobación sigue valiendo después de un empuje nuevo: lo aprobado ya no es lo que entra');
  return out;
}

const esTexto =(x) => typeof x === 'string';
const sonTextos = (x) => Array.isArray(x) && x.every(esTexto);
// lo que una tarjeta leída trae además de `id`, `estado` y `cerrado`, con la forma de cada campo. `asignados` son las
// cuentas en minúsculas; `etiquetas`, sus nombres como están escritos en la plataforma; `proyecto` en null dice que la
// plataforma no tiene uno, y no es una falta
const CARD_FIELDS = Object.freeze({
  titulo: esTexto, descripcion: esTexto, enlace: esTexto,
  asignados: sonTextos, etiquetas: sonTextos, proyecto: (x) => x === null || esTexto(x),
});

/**
 * La tarjeta que contestó `work-item.read`, con sus campos nuevos: el que no vino, o vino con otro tipo, queda en null y
 * `faltan` lo nombra. Un conector anterior, o uno propio de la organización, que contesta sólo el estado sigue sirviendo:
 * lo demás que trajo no se toca.
 */
function completarTarjeta(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  const out = { ...value };
  out.faltan = Object.keys(CARD_FIELDS).filter((k) => !(Object.hasOwn(value, k) && CARD_FIELDS[k](value[k])));
  for (const k of out.faltan) out[k] = null;
  return out;
}

/**
 * Un texto de afuera (el título de una tarjeta) para mostrarlo: en un renglón, hasta `tope` letras y sin caracteres de
 * control ni los que cambian el sentido de la escritura, con los que un título podría disfrazar la línea que lo muestra.
 */
function enUnRenglon(texto, tope = 120) {
  return String(texto === null || texto === undefined ? '' : texto).replace(/[\p{Cc}\s‪-‮⁦-⁩]+/gu, ' ').trim().slice(0, tope).trim();
}

// lo que llega de la plataforma va al contexto de un agente: en una línea, sin invisibles ni `<>` (como el aviso de arranque)
const limpio = (t, n) => String(t || '').replace(/#{2,}/g, '#').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}<>]/gu, '').trim().slice(0, n);

/**
 * Por qué el título de un pedido no deja encolarlo ni traerle main solo, `{ codigo, texto }`, o null. Con «No encolar» al
 * principio, siga lo que siga, alguien lo retiene a propósito: todo lo que toca un pedido sin que se lo pidan, o propone
 * encolarlo, pregunta acá. Sin poder leer el título no se sabe si está retenido, y tampoco.
 */
function retenidoPorTitulo(p) {
  const titulo = p && typeof p.title === 'string' ? limpio(p.title, 200) : '';
  if (!titulo) return { codigo: 'sin-titulo', texto: 'no pude leer su título, y puede decir «No encolar»: sin saberlo no lo encolo' };
  return /^no encolar/i.test(titulo) ? { codigo: 'no-encolar', texto: 'su título dice «No encolar»' } : null;
}

module.exports = { completarTarjeta, enUnRenglon, limpio, retenidoPorTitulo, NAMED_OPERATIONS, OPERATIONS, REASONS, REPO_OPERATIONS, SOURCE_OPERATIONS, sourceArgsProblem, AREAS, AREA_OF, ESTIMATE_OPERATIONS, ESTIMATE_UNITS, areaOf, shapeProblem, verdictOf, estimateProblem, openProblem, approvalFaults, statusMarker, statusToken, hasStatusMark, statusCommentProblem, STATUS_OPERATIONS };
