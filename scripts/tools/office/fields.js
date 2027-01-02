'use strict';
/*
 * fields.js — lo que comparten la máquina y el sitio de la organización: la lista de campos de la foto de la oficina y
 * el protocolo de la conexión. La lista es una sola: lo que la página lee de la foto, con la forma de cada campo. La
 * máquina arma con ella lo que manda (`pick`) y el sitio vuelve a aplicarla a lo que recibe.
 *
 * Un campo que `collect()` suma después no viaja hasta entrar acá o en `LOCAL_ONLY`, con su motivo. Lo que la página
 * calcula sola (la ropa y el pelo de cada persona) no viaja. Los sobres viajan sin texto: el mensaje entero va con la
 * conversación de cada sesión, que sale en su propio mensaje (`charla`, con la forma de `CHARLA`) y sólo a un sitio que
 * la anuncia en su `ack`.
 * Casos: scripts/tests/office-site-link.test.js (T1, T47, T48)
 */
const crypto = require('crypto');
const path = require('path');

const TEXT_MAX = 200;
const MAX_MESSAGE_BYTES = 64 * 1024;
// un mensaje de la conversación viaja entero hasta este largo; la foto corta a TEXT_MAX
const CHARLA_TEXT_MAX = 8000;
// la conversación de una sesión sale a lo sumo una vez por minuto: la de la coordinadora se lee de hasta 64 MB
const CHARLA_EVERY_MS = 60 * 1000;
// entre dos conversaciones que salen, al menos esto: el sitio corta la conexión que pasa de 10 mensajes por segundo
const CHARLA_GAP_MS = 200;
const PR_SITES = ['github', 'azure'];
// una tirada sin espacios más larga (un volcado, un hash, una clave pegada) no viaja: el saneador tarda segundos con miles de
// caracteres seguidos, y cortada podría dejar ver la punta de una clave
const RUN_MAX = 200;
const LONG_RUN = new RegExp(`\\S{${RUN_MAX + 1},}`, 'g');
const runOut = (m) => `[${m.length} caracteres seguidos: no viajan]`;
/** Los primeros `n` caracteres, cortados en un espacio: un corte a mitad de palabra podría partir una clave y dejar pasar su punta. */
function headAtSpace(s, n) {
  if (s.length <= n) return s;
  const head = s.slice(0, n);
  const at = head.search(/\s\S*$/);
  return at > 0 ? head.slice(0, at) : head;
}

const AGENT_STATES = ['trabajando', 'prueba', 'parada', 'espera', 'esperando', 'firma', 'pregunta', 'libre', 'coordina', 'inactiva', 'cerrar'];
const END_CLASSES = ['late', 'early', 'ontime', ''];
const KANBAN_COLUMNS = ['firma', 'curso', 'entrando', 'sinEmpezar', 'hechos'];
const FLOW_BOXES = ['validar', 'planear', 'programar', 'revisar', 'cerrar'];
const LOCAL_HOUR = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)$/;

const text = { form: 'text' };
const folder = { form: 'folder' };
const number = { form: 'number' };
// un porcentaje entero de 0 a 100: `number` sólo mira que el número sea finito
const percent = { form: 'percent' };
// una cuenta: un entero de 0 o más
const count = { form: 'count' };
const flag = { form: 'flag' };
const hour = { form: 'hour' };
const action = { form: 'action' };
const oneOf = (values) => ({ form: 'state', values });
const longText = { form: 'longText' };
// una ruta dentro de un repo (`<repo>/<ruta>`): no pasa por el saneador, que taparía una carpeta del repo llamada Users,
// home o tmp y la otra máquina ya no la emparejaría; viaja sólo entera, relativa, sin «..» ni «~» (validRepoPath)
const repoPath = { form: 'repoPath' };
const REPO_PATH_MAX = 400;
/** Si `value` es una ruta del repo que puede viajar: relativa, sin subir de carpeta, sin caracteres de control y sin cortarse. */
const validRepoPath = (value) => typeof value === 'string' && value.length > 0 && value.length <= REPO_PATH_MAX
  && !/^([\\/]|[A-Za-z]:|~)/.test(value) && !value.split(/[\\/]/).includes('..') && !/[\u0000-\u001f]/.test(value);
const list = (of) => ({ form: 'list', of });
const record = (fields) => ({ form: 'object', fields });
// un objeto cuyas claves son nombres de sesión (como los tokens): la clave se sanea y se corta como un texto
const byName = (of) => ({ form: 'byName', of });
// la cuenta de una plataforma (en Azure DevOps, el correo): el sitio la compara con las identidades de la persona, así que
// un correo entero viaja tal cual; cualquier otra cosa se sanea como un texto
const account = { form: 'account' };
// la dirección web de un pedido: sólo http o https, sin usuario ni clave, sin blancos y hasta 400 caracteres; el saneador
// de texto no pasa por acá porque partiría una dirección legítima (un repo `home` o un dueño `Users`)
const link = { form: 'link' };
const ACCOUNT_EMAIL = /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/;
const LINK_MAX = 400;
const END = record({ hora: text, dif: text, cls: oneOf(END_CLASSES) });
const OTHER_PROJECT = 'Otro proyecto';
// Una fila de una tabla. El título de un trabajo de otro proyecto, o de uno que no se sabe de qué proyecto es, no sale de la
// máquina: ni en la fila ni en sus trabajos.
const tableRow = (fields) => ({ form: 'tableRow', fields });
const TABLE = record({ titulo: text, columnas: list(text), filas: list(tableRow({ grupo: text, que: text, col: text, trabajos: list(record({ titulo: text, numero: text, quien: text, como: text })) })), escrito: text, cruce: text, vacio: text });
// a quién espera la mano levantada de una sesión
const HANDS = ['dueno', 'coordinadora'];
// por qué algo espera al dueño: su riesgo, su pedido y la acción propuesta, sin rutas ni nombres de archivo
const WAIT_CARD = record({ riesgo: text, pedido: text, accion: text, linea: text });

const FIELDS = {
  agents: list(record({
    nombre: text, estado: oneOf(AGENT_STATES), comoTrabaja: text, titulo: text, historia: text, historiaTitulo: text, tarea: text, encargo: text, haciendo: text, renglon: text, haciendoAhora: text, agentesAhora: text, ultimaAccion: action,
    espera: text, parada: text, callada: text, mientras: text, mientrasEstado: oneOf(AGENT_STATES), enPausa: text,
    fin: END, horaPorque: text, estimadaIso: hour, avance: number, carpeta: folder, modo: text, pasos: list(record({ name: text, done: flag, skipped: flag, added: text, addedPart: text })), novedadMs: number, sinPid: flag,
    // a quién espera la mano levantada, y con qué modelo (corto, y el completo para el title) y qué esfuerzo corre la sesión
    ficha: WAIT_CARD, mano: oneOf(HANDS), manoEtiqueta: text, manoPor: text, modelo: text, modeloCompleto: text, esfuerzo: text,
  })),
  kanban: record({
    escrito: text,
    linea: text,
    columnas: list(record({
      id: oneOf(KANBAN_COLUMNS), nombre: text, nota: text,
      tarjetas: list(record({ ficha: WAIT_CARD, titulo: text, numero: text, quien: text, hora: text, grupo: text, espera: text, marca: text, motivo: text, nota: text, otro: flag, cuenta: count, mano: oneOf(HANDS), pedido: record({ numero: number, sitio: oneOf(PR_SITES), ruta: text }) })),
    })),
    medioCamino: list(record({ titulo: text, quien: text, accion: text })),
    medioCaminoNoSe: text,
    medioCaminoLeido: text,
    // el pronóstico de pendientes (historia 8.339): sin modo compartido viaja en cada foto; con modo compartido, una sola
    // vez, del tablero del sitio (8.342). Viaja lo que dibuja el panel: la línea, la curva y la semana
    pronostico: record({ linea: text, puntos: list(record({ dia: text, tareas: count })), semana: record({ altas: count, cierres: count }) }),
  }),
  tablas: record({ hoy: TABLE, pendientes: TABLE, hechos: TABLE }),
  // la vista «Flujo»: cuántas historias de la máquina hay en cada caja del recorrido y cuáles esperan una de las tres firmas
  flujo: record({
    cajas: list(record({ id: oneOf(FLOW_BOXES), nombre: text, pasos: list(text), cantidad: count, firmas: count, historias: list(record({ titulo: text, quien: text, paso: text, firma: text })) })),
    firmas: count,
    firmasLinea: text,
    // el trabajo en curso sin ejecución del pipeline, de las mismas tarjetas de «En curso» del kanban, y el renglón de
    // cada columna que dice cuánto de ella cuenta Flujo: así los números de las dos vistas cierran (T-538)
    sinPipeline: record({ cantidad: count, trabajos: list(record({ titulo: text, quien: text })) }),
    enCurso: record({ total: count, conPipeline: count }),
    cierre: list(record({ id: oneOf(KANBAN_COLUMNS), nombre: text, total: count, delFlujo: count })),
  }),
  meta: record({ esperan: record({ dueno: list(text), main: list(text), sesion: list(text) }), actualizado: text, pedidosLeidos: text, teToca: list(text), tocaAviso: text, trabado: list(record({ titulo: text, filas: list(text) })), extra: number, puestos: list(list(number)), sitio: text, quietMin: number, recorte: text,
    // la memoria y el procesador en uso, para los racks: sólo los dos porcentajes, nada que diga qué máquina es
    maquina: record({ memoria: percent, procesador: percent }),
    // quién corre una ejecución grande y cuántas suites: el nombre de la sesión y la cuenta, sin su proceso ni su carpeta
    turnoPesado: list(record({ sesion: text, suites: count })),
    // la versión del arnés de la máquina (AAAA.MM.DD.N): con el tablero en el sitio, `board.js check` nombra las
    // máquinas que siguen con un arnés de antes del modo compartido (T-718)
    arnes: text }),
  rows: list(record({ work: text, state: text, end: text, session: text, folder })),
  free: list(text),
  unreadable: list(text),
  // las sesiones cerradas, con su nombre y su última novedad; su id no viaja: el sitio no puede quitar nada
  cerradas: list(record({ nombre: text, ultimaNovedad: number })),
  tablero: record({}),
  tokens: byName(record({ contexto: text, consumidos: text, agentes: number, noMedido: flag })),
  sobres: list(record({ id: text, de: text, a: text, at: number })),
  // el tema de cada fila del tablero del sitio, por su número, historia o pedido (nunca por su título): el sitio no tiene
  // modelo para elegirlo y agrupa las filas con éstos
  temasTablero: byName(text),
  // los archivos que declara cada trabajo vivo (shared-files.js `forPhoto`, T-2097): el nombre de la sesión y rutas
  // `<repo>/<ruta>`, nunca de fuera de un repo. El sitio no los dibuja: se los da a las otras máquinas, que avisan si
  // declaran lo mismo
  archivos: list(record({ sesion: text, archivos: list(repoPath) })),
};

/** Lo que la foto trae y no viaja, con por qué. La prueba que compara las listas (T47) exige que cada campo esté acá o arriba. */
const LOCAL_ONLY = Object.freeze({
  items: 'la página lo guarda pero no dibuja ninguno de sus campos: los pendientes le llegan por `kanban`',
  // de cada sesión, lo que `collect()` usa para armar otros campos que sí viajan
  termina: 'es el texto con que se arma `fin`, que viaja: la página dibuja la hora desde `fin`',
  atrasada: 'decide la clase de `fin` (`late`), que viaja: la página no lo lee',
  atrasoMin: 'es la diferencia escrita en `fin.dif`, que viaja: la página no lo lee',
  pronosticoIso: 'es la hora que usa la tabla de /wip; la oficina muestra `fin`, que viaja',
  tipo: 'decide qué sesiones van al panel de pendientes, que viaja ya armado en `kanban`',
  orden: 'el orden de los escritorios es el de la lista `agents`, que viaja en ese orden',
  // los de un lugar solo de la foto van con su ruta: el mismo nombre en otro lugar sí viaja
  'agents.pasos.id': 'la página dibuja cada paso por su nombre y por si está hecho; el identificador del paso no se muestra',
  'agents.pasos.addedFile': 'la ruta del archivo por el que una regla sumó el paso se ve sólo en el cartel de esta máquina: al sitio van la regla y el paso',
  'kanban.anteriores': 'lo terminado otros días llega ya armado en `tablas`, que viaja',
  'kanban.columnas.tarjetas.cls': 'el color de la hora de una tarjeta lo calcula la página desde `hora`; la clase no se usa',
  'tablero.actualizado': 'la hora en que se escribió el tablero llega en `kanban.escrito`, que viaja',
  'tablero.teToca': 'lo que te toca llega en `meta.teToca`, que lo junta con las firmas y viaja',
  // con el tablero en el sitio (historia 8.342) el sitio arma el suyo una vez: cada máquina no lo manda en su foto
  tableroVista: 'el tablero compartido armado en esta máquina: el sitio arma el suyo una vez y no lo repite en cada oficina',
  // las historias de los proyectos de la persona son de cada máquina: ni sus tarjetas ni sus filas ni sus avisos salen
  'kanban.historias': 'las filas y los avisos de las historias de los proyectos de esta máquina: en el sitio no dicen nada de la máquina que mira',
  'kanban.abiertas': 'el número de historias abiertas de los proyectos de esta máquina, por grupo: es de la máquina que lee, no de la que mira',
  'kanban.columnas.tarjetas.local': 'marca la tarjeta de una historia de los proyectos de esta máquina, que no viaja entera',
  'tablas.pendientes.pie': 'los avisos de la lectura de las historias de esta máquina: sus filas tampoco viajan',
  'tablas.pendientes.filas.local': 'marca la fila de un proyecto de esta máquina, que no viaja entera',
  'tablas.pendientes.filas.seccion': 'el título «De tus proyectos» va sólo con las filas de proyecto, que no viajan',
  'flujo.porEmpezar': 'las historias listas de los proyectos de esta máquina, sin sesión: como sus tarjetas del kanban, son de la máquina que lee, no de quien mira',
  'meta.teNecesita': 'la página de lo que te necesita es de la oficina local: desde ella se le contesta a una sesión de esta máquina',
  // el pronóstico de pendientes (historia 8.339): la línea ya dice lo que la página muestra de cada uno
  'kanban.pronostico.estado': 'si baja, crece o está estable lo dice la línea, que viaja',
  'kanban.pronostico.ritmoSemana': 'el ritmo por semana va escrito en la línea, que viaja',
  'kanban.pronostico.vaciaEl': 'la fecha en que se vacía va escrita en la línea, que viaja',
  'kanban.pronostico.esperanFecha': 'cuántas esperan una fecha de afuera va escrito en la línea, que viaja',
  'kanban.pronostico.dias': 'cuántos días con foto hay lo dicen los puntos de la curva, que viajan, y la línea cuando es «sin dato»',
  'kanban.pronostico.saltadas': 'cuántas fotos rotas no cuentan va escrito en la línea, que viaja',
  'kanban.pronostico.aviso': 'el aviso de que el tablero crece viaja en `meta.tocaAviso`, con los otros avisos del tablero',
  'kanban.pronostico.motivo': 'el motivo de un pronóstico sin dato trae el error de leer un archivo de esta máquina; la línea, que viaja, ya dice que no se pudo leer',
  'kanban.pronostico.puntos.altas': 'el panel muestra las altas de la semana, que viajan sumadas en `semana`; las de cada día no se dibujan',
  'kanban.pronostico.puntos.cierres': 'el panel muestra los cierres de la semana, que viajan sumados en `semana`; los de cada día no se dibujan',});

// La conversación de una sesión: lo que devuelve la ruta local de la conversación (`readConversation`), con cada texto
// hasta CHARLA_TEXT_MAX. `recortada`: no entraba en 64 KB y se sacaron los mensajes más viejos.
const MESSAGE = record({ de: text, texto: longText, at: number, propio: flag });
const CHARLA = record({
  sinCoordinadora: flag,
  conCoordinadora: list(MESSAGE),
  arranque: record({ texto: longText, at: number }),
  conVos: list(record({ quien: text, texto: longText, at: number })),
  conSesiones: list(record({ sesion: text, at: number, cerrada: flag, ultimaActividad: number, mensajes: list(MESSAGE) })),
  recortada: flag,
});

// Lo asignado a la persona de la máquina: lo que deja my-assigned.js, con la misma lista blanca que la
// noche. `nota` (el detalle del «no») y `ultimo_medido` no están en la forma: no viajan. `motivo` es sólo un código del
// contrato de la capa de plataforma. Hasta ASSIGNED_MAX pedidos; lo que no entra en 64 KB se corta desde el final. `otras`:
// las demás herramientas de la persona, cada una con la misma forma sin `v`. Un sitio que no la conoce la ignora.
const ASSIGNED_MAX = 200;
const ASSIGNED_STATES = ['medido', 'no_medido'];
const ONE_TOOL = {
  estado: oneOf(ASSIGNED_STATES), motivo: oneOf(require('../../lib/platform/contract.js').REASONS), plataforma: text, medido_en: text, recortado: flag,
  pedidos: list(record({ id: text, proyecto: text, tipo: text, estado: text, asignado: account, dias_en_estado: count, enlace: link, dependencias: flag, titulo: text })),
};
const ASIGNADOS = record({ v: count, ...ONE_TOOL, otras: list(record({ ...ONE_TOOL })) });

function validHour(value) {
  const m = LOCAL_HOUR.exec(value);
  if (!m) return false;
  // en UTC: la hora es local de la máquina, y en la zona de quien valida puede caer justo en un cambio de hora
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && d.getUTCHours() === +m[4] && d.getUTCMinutes() === +m[5];
}

/** Sólo el último tramo de la ruta: una ruta entera dice la carpeta personal y cómo está ordenado el disco. */
const folderName = (value) => value.replace(/[\\/]+$/, '').split(/[\\/]/).pop();

/** De la última acción, qué hizo y a qué hora: el nombre de un archivo puede decir el de un cliente, y el saneador no lo ve. */
const withoutFile = (value) => {
  const parts = value.split(' · ');
  const last = parts[parts.length - 1];
  return parts.length > 1 && /^a las \d\d:\d\d$/.test(last) ? `${parts[0]} · ${last}` : parts[0];
};

/** Lo que viaja de un valor según su forma; `undefined` si no tiene esa forma. Primero se sanea y después se recorta: un corte antes dejaría pasar la punta de una clave. */
function cleaned(spec, value, home, sanitize) {
  if (value === null) return null;
  const cut = (s) => sanitize(s, home).slice(0, TEXT_MAX);
  switch (spec.form) {
    case 'text': return typeof value === 'string' ? cut(value) : undefined;
    // las tiradas largas sin espacios salen antes de sanear (el proceso de la oficina no puede trabarse por un mensaje), y el
    // texto se corta en un espacio; el corte final es sobre lo ya saneado
    case 'longText': return typeof value === 'string' ? sanitize(headAtSpace(value.replace(LONG_RUN, runOut), CHARLA_TEXT_MAX * 2), home).slice(0, CHARLA_TEXT_MAX) : undefined;
    case 'byName': {
      if (typeof value !== 'object' || Array.isArray(value)) return undefined;
      const out = {};
      for (const [k, v] of Object.entries(value)) {
        const c = cleaned(spec.of, v, home, sanitize);
        if (c !== undefined && c !== null) out[cut(k)] = c;
      }
      return out;
    }
    case 'account':
      if (typeof value !== 'string') return undefined;
      return value.length <= TEXT_MAX && ACCOUNT_EMAIL.test(value) ? value : cut(value);
    case 'link': {
      if (typeof value !== 'string' || value.length > LINK_MAX || /[\s"'<>]/.test(value)) return null;
      try {
        const u = new URL(value);
        return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password ? value : null;
      } catch { return null; }
    }
    case 'folder': return typeof value === 'string' ? cut(folderName(value)) : undefined;
    // la carpeta personal no viaja aunque aparezca adentro de una ruta relativa
    case 'repoPath': return validRepoPath(value) && !(home && value.includes(home)) ? value : null;
    case 'action': return typeof value === 'string' ? cut(withoutFile(value)) : undefined;
    case 'number': return Number.isFinite(value) ? value : undefined;
    case 'percent': return Number.isInteger(value) && value >= 0 && value <= 100 ? value : undefined;
    case 'count': return Number.isInteger(value) && value >= 0 ? value : undefined;
    case 'flag': return typeof value === 'boolean' ? value : undefined;
    case 'state': return spec.values.includes(value) ? value : undefined;
    case 'hour': return typeof value === 'string' && validHour(value) ? value : undefined;
    case 'list':
      if (!Array.isArray(value)) return undefined;
      return value.map((v) => cleaned(spec.of, v, home, sanitize)).filter((v) => v !== undefined && v !== null);
    case 'object':
      if (typeof value !== 'object' || Array.isArray(value)) return undefined;
      // lo marcado `local` es de esta máquina (las tarjetas de historia de sus proyectos): no sale
      if (value.local === true) return null;
      return pickFields(spec.fields, value, home, sanitize);
    case 'tableRow': {
      if (typeof value !== 'object' || Array.isArray(value)) return undefined;
      if (value.local === true) return null;
      const row = pickFields(spec.fields, value, home, sanitize);
      if (value.otro !== true) return row;
      // en una fila mezclada se tapa el trabajo que corresponde; la frase de la fila junta títulos, así que se tapa siempre. De
      // «cómo va» queda sólo la columna: lo demás puede ser una nota de ese trabajo
      const works = Array.isArray(value.trabajos) ? value.trabajos : [];
      const marked = works.some((w) => w && w.otro === true);
      const masked = (w) => ({ ...w, titulo: OTHER_PROJECT, ...(typeof w.como === 'string' ? { como: w.como.split(' · ')[0] } : {}) });
      return { ...row, que: OTHER_PROJECT, ...(row.trabajos ? { trabajos: row.trabajos.map((w, i) => (!marked || (works[i] && works[i].otro === true) ? masked(w) : w)) } : {}) };
    }
    default: return undefined;
  }
}

function pickFields(fields, source, home, sanitize) {
  const out = {};
  for (const [name, spec] of Object.entries(fields)) {
    if (!Object.prototype.hasOwnProperty.call(source, name)) continue;
    const v = cleaned(spec, source[name], home, sanitize);
    if (v !== undefined) out[name] = v;
  }
  return out;
}

/**
 * Lo que sale de la máquina: un objeto nuevo sólo con los campos de la lista, cada texto saneado y recortado. `home` es la
 * carpeta personal de la máquina, que el saneador borra. El saneador se carga recién acá: el sitio usa la lista sin él.
 */
function pick(foto, home) {
  const { sanear } = require(path.join(__dirname, '..', '..', 'metrics', 'tokens-digest.js'));
  return pickFields(FIELDS, foto && typeof foto === 'object' ? foto : {}, home, sanear);
}

/**
 * La foto ya armada (`pick`), achicada hasta que entre en `max` bytes como mensaje. El tablero crece más que el tope del
 * sitio, y una foto que no entra no sale: el sitio se quedaba con una de horas antes. Se recorta, en este orden y hasta que
 * entre: las notas de las tarjetas; desde la cola, las tarjetas y filas de hechos; los temas del tablero; y, desde la cola,
 * las tarjetas sin empezar, las filas de pendientes y las de hoy. Si ni así entra, queda lo esencial: los archivos
 * declarados, si entran, y desde la cola las sesiones, las tarjetas en curso, las de la firma y lo que le toca al dueño.
 * Lo recortado se dice en `meta.recorte`. Devuelve `{ data, cut }` (la misma foto, sin copiar, si ya entra) o null si ni
 * lo esencial entra. No cambia la foto que recibe.
 */
const ESSENTIAL = ['agents', 'kanban', 'meta', 'archivos'];
const ESSENTIAL_META = ['actualizado', 'arnes', 'quietMin', 'maquina', 'puestos', 'teToca', 'esperan'];
const keepOnly = (o, names) => { for (const k of Object.keys(o)) if (!names.includes(k)) delete o[k]; };
const RESERVED_FOR_CUT_LINE = 2 * TEXT_MAX;
function fitPhoto(data, max = MAX_MESSAGE_BYTES) {
  const size = (d) => Buffer.byteLength(JSON.stringify({ type: 'foto', data: d }));
  if (size(data) <= max) return { data, cut: [] };
  const d = JSON.parse(JSON.stringify(data));
  const fits = () => size(d) + RESERVED_FOR_CUT_LINE <= max;
  const columns = d.kanban && Array.isArray(d.kanban.columnas) ? d.kanban.columnas : [];
  const column = (id) => columns.find((c) => c && c.id === id && Array.isArray(c.tarjetas)) || null;
  const table = (k) => (d.tablas && d.tablas[k] && Array.isArray(d.tablas[k].filas) ? d.tablas[k] : null);
  const cut = [];
  let notes = 0;
  for (const c of columns) for (const t of (c && Array.isArray(c.tarjetas) ? c.tarjetas : [])) if (t && t.nota) { delete t.nota; notes += 1; }
  if (notes) cut.push(`las notas de ${notes} tarjetas`);
  const trim = (lists) => {
    for (const [name, o, key] of lists) {
      if (fits()) break;
      if (!o || !Array.isArray(o[key])) continue;
      const all = o[key];
      // la mayor cantidad que entra, desde el principio de la lista
      let lo = 0;
      let hi = all.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        o[key] = all.slice(0, mid);
        if (fits()) lo = mid; else hi = mid - 1;
      }
      o[key] = all.slice(0, lo);
      if (lo < all.length) cut.push(`${all.length - lo} de ${all.length} ${name}`);
    }
  };
  trim([['hechos', column('hechos'), 'tarjetas'], ['filas de hechos', table('hechos'), 'filas']]);
  // sin ellos el sitio muestra las mismas filas del tablero, sin agrupar
  if (!fits() && d.temasTablero) { delete d.temasTablero; cut.push('los temas del tablero'); }
  trim([['sin empezar', column('sinEmpezar'), 'tarjetas'], ['filas de pendientes', table('pendientes'), 'filas'], ['filas de hoy', table('hoy'), 'filas']]);
  if (!fits()) {
    keepOnly(d, ESSENTIAL);
    if (d.kanban) keepOnly(d.kanban, ['columnas']);
    if (d.meta) keepOnly(d.meta, ESSENTIAL_META);
    // acá las tarjetas de hechos y las sin empezar ya se recortaron todas
    cut.splice(0, cut.length, 'lo terminado, lo sin empezar, las tablas ni los detalles');
    // sin ellos, la otra máquina no ve qué archivos declara esta (T-2097), pero la foto sale
    if (!fits() && Array.isArray(d.archivos) && d.archivos.length) { delete d.archivos; cut.push('los archivos declarados'); }
    trim([['por entrar', column('entrando'), 'tarjetas'], ['en curso', column('curso'), 'tarjetas'],
      ['sesiones', d, 'agents'], ['tarjetas de tu firma', column('firma'), 'tarjetas'], ['líneas de «Te toca»', d.meta, 'teToca']]);
  }
  if (!fits()) return null;
  d.meta = Object.assign({}, d.meta, { recorte: `foto achicada para el sitio: no viajaron ${cut.join(', ')}`.slice(0, TEXT_MAX) });
  return size(d) <= max ? { data: d, cut } : null;
}

/** La conversación que sale de la máquina: con la forma de `CHARLA`, cada texto saneado y hasta CHARLA_TEXT_MAX. */
function pickCharla(datos, home) {
  const { sanear } = require(path.join(__dirname, '..', '..', 'metrics', 'tokens-digest.js'));
  return pickFields(CHARLA.fields, datos && typeof datos === 'object' && !Array.isArray(datos) ? datos : {}, home, sanear);
}

/** Lo asignado que sale de la máquina: con la forma de `ASIGNADOS`, cada texto saneado y recortado. */
function pickAsignados(datos, home) {
  const { sanear } = require(path.join(__dirname, '..', '..', 'metrics', 'tokens-digest.js'));
  return pickFields(ASIGNADOS.fields, datos && typeof datos === 'object' && !Array.isArray(datos) ? datos : {}, home, sanear);
}

/** El nombre de una sesión como sale en la foto: la conversación se busca en el sitio por ese mismo valor. */
function sessionName(name, home) {
  const { sanear } = require(path.join(__dirname, '..', '..', 'metrics', 'tokens-digest.js'));
  return cleaned(text, String(name), home, sanear);
}

// El protocolo. Lo que la máquina le puede mandar al sitio y lo único que acepta de él. `charla` y `asignados` van sólo a
// un sitio cuyo `ack` trae `puede` con su nombre (CAPABILITIES): uno anterior cierra con 1008 un tipo que no conoce.
const MESSAGES = Object.freeze({ toSite: ['auth', 'foto', 'ping', 'charla', 'asignados'], toMachine: ['challenge', 'ack', 'pong'] });
const CAPABILITIES = Object.freeze(['charla', 'asignados']);
const CLOSE = Object.freeze({ pending: 4401, revoked: 4403, unknown: 4404, displaced: 4409, policy: 1008 });
// lo pone el sitio al contestar sus rutas de la máquina: así se distingue del candado de la plataforma, que va delante
const SITE_HEADER = 'x-tycon-offices';
const SIGNATURE_PREFIX = 'tycon-office-v1';
const NONCE_BYTES = 32;

/** La dirección del sitio tal como entra en la firma: una conversación grabada con otro sitio no sirve para éste. */
const siteAddress = (site) => new URL(site).origin;
/** Lo que firma la máquina: siempre este texto, nunca lo que el sitio mande tal cual. */
const signedText = (site, nonce) => `${SIGNATURE_PREFIX}|${siteAddress(site)}|${nonce}`;
/** ¿El desafío trae un nonce de 32 bytes? */
const validNonce = (nonce) => typeof nonce === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(nonce) && Buffer.from(nonce, 'base64').length === NONCE_BYTES;

// El pedido al tablero compartido (`POST /live/board`, historia 8.340): la máquina firma la dirección del sitio, la hora
// y la huella del cuerpo, y lo manda en tres encabezados. Lo arman la máquina y el sitio con la misma función.
const BOARD_SIGNATURE_PREFIX = 'tycon-board-v1';
const BOARD_HEADERS = Object.freeze({ key: 'x-tycon-board-key', time: 'x-tycon-board-time', signature: 'x-tycon-board-signature' });
/** La huella del cuerpo: sha256 en hexadecimal de sus bytes tal como viajan. */
const bodyHash = (body) => crypto.createHash('sha256').update(Buffer.isBuffer(body) ? body : Buffer.from(String(body))).digest('hex');
/** Lo que firma la máquina para un pedido al tablero: la hora en milisegundos y la huella del cuerpo. */
const boardSignedText = (site, hora, hash) => `${BOARD_SIGNATURE_PREFIX}|${siteAddress(site)}|${hora}|${hash}`;

/** La dirección de la conexión de la máquina, o null si la dirección del sitio no es web. */
function machineUrl(site) {
  try {
    const u = new URL(site);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return `${u.protocol === 'https:' ? 'wss' : 'ws'}://${u.host}/live/machine`;
  } catch { return null; }
}

/** La huella: el sha256 de los 32 bytes de la clave pública, en hexadecimal. */
const fingerprintOf = (publicKey) => crypto.createHash('sha256').update(Buffer.from(publicKey, 'base64')).digest('hex');
/** La huella como la ven las personas: sus primeros 16 caracteres en grupos de cuatro, igual en la máquina y en el sitio. */
const displayFingerprint = (fingerprint) => String(fingerprint).slice(0, 16).match(/.{1,4}/g).join('-');

module.exports = { validRepoPath, FIELDS, LOCAL_ONLY, CHARLA, ASIGNADOS, ASSIGNED_MAX, LINK_MAX, pickAsignados, TEXT_MAX, CHARLA_TEXT_MAX, CHARLA_EVERY_MS, CHARLA_GAP_MS, MAX_MESSAGE_BYTES, AGENT_STATES, validHour, pick, fitPhoto, pickCharla, sessionName, MESSAGES, CAPABILITIES, CLOSE, SITE_HEADER, SIGNATURE_PREFIX, NONCE_BYTES, siteAddress, signedText, validNonce, machineUrl, fingerprintOf, displayFingerprint, BOARD_SIGNATURE_PREFIX, BOARD_HEADERS, bodyHash, boardSignedText };
