'use strict';
/*
 * site-connector.js — el conector de los pendientes por defecto: el tablero (board.js). board.js decide si escribe en
 * el sitio o en la máquina, y con el sitio sin red deja el cambio en su cola; acá no se decide nada de eso.
 *
 * Cómo queda un pendiente en el tablero, sólo con campos que el sitio ya acepta:
 *   titulo  «<clave> · <título>»       la clave adelante: así se encuentra el mismo pendiente y no se duplica
 *   corto   `short`, o el título si entra en 70 letras: toda fila nueva del tablero lo lleva (T-731). Un título más
 *           largo sin `short` va recortado en una palabra entera, y el alta lo avisa: un guion de la noche no se frena
 *   tema    «pendiente/<kind>»          lo marca como pendiente; la oficina agrupa por tema, así quedan juntos por tipo
 *   estado  sin-empezar, grupo «Más adelante», nota = detail y «historia <id>» (no el campo `historia`: es de su trabajo)
 * Al listar, la nota vuelve como `detail` y `story`: los campos de más que el contrato permite.
 * Una deuda cuyo detalle empieza por «enlazada a T-n» acompaña a esa fila de trabajo. El tablero la cierra en el mismo
 * cambio que cierra la fila (board-core.js, `cerrarEnlazadas`); y al listar, sin escribir nada, una enlazada cuya fila ya
 * está hecha no cuenta como abierta (por si el cierre se hizo con un tablero que todavía no la cerraba). Si la fila no
 * está, la deuda sigue abierta: no se adivina.
 * Cerrar con `hecho` es `close` (pasa por «hecho»); con `descartado` es `drop`, con el motivo en el registro de hechos.
 * Tomar una ficha la pasa a «en curso» con `quien` = «<sesión> (<máquina>)»: así el tablero y la lista dicen de quién es
 * desde que se toma, no desde que hay un pedido. Una que ya tiene otro `quien` en curso, firma o entrando no se pisa.
 * Después de escribir se vuelve a leer: si dos la tomaron a la vez, la que lee otro nombre se entera de que la perdió.
 * Límite: el sitio no escribe «sólo si sigue libre», así que si las dos escriben entre la lectura y la relectura de la
 * otra, las dos creen tenerla (pending-door.test.js T18 lo dice). Sin poder leer o escribir el tablero, nunca dice tomada.
 * Una fila del tablero que no tiene la forma de un pendiente (trabajo, o cargada sin pasar por la puerta) no se cierra
 * por acá: cerrarla dice que la fila está y que se cierra con board.js. `filasAjenasAbiertas` cuenta las de ésas que
 * siguen abiertas, para que el comando lo diga al listar (la respuesta de la puerta no lo lleva: la lee también la
 * revisión de la semana, y sería un aviso de todos los días).
 *
 * Contrato y motivos: scripts/lib/pending/pending.js. Casos: scripts/tests/pending-door.test.js
 */
const path = require('path');

const TEMA = 'pendiente/';
const SEP = ' · ';
// el tope de la nota de una fila en el sitio
const NOTA_MAX = 2000;
// la fila de trabajo que acompaña una deuda enlazada: al principio de la nota, como la escribe quien la enlaza
const ENLACE = /^enlazada a (T-\d+)(?![\w-])/;
// la historia al final de la nota, como la escribe `crear`
const HISTORIA = /(?:^|\s·\s)historia (\S+)$/;
// los estados en que una fila tiene dueño
const TOMADA = ['curso', 'firma', 'entrando'];

const no = (reason, detail) => ({ ok: false, reason, detail });
const board = () => require(path.join(__dirname, '..', '..', 'tools', 'office', 'board.js'));
const sdirDe = (opts) => opts.stateDir || require(path.join(__dirname, '..', '..', 'setup', 'harness', 'tycon-home.js')).stateDir(opts.home);
const BOARD_JS = path.join(__dirname, '..', '..', 'tools', 'office', 'board.js');
/** Las filas del tablero tal cual, o null si no se pueden leer: para decir qué hay fuera de los pendientes. */
function filasDelTablero(sdir) {
  try { const raw = board().readBoardRaw(sdir).raw; return raw && Array.isArray(raw.pendientes) ? raw.pendientes : null; } catch { return null; }
}
/**
 * Cuántas filas abiertas del tablero no son pendientes de la puerta (trabajo, o cargadas sin pending.js), o null si el
 * tablero no se puede leer. Lee la copia que dejó la última lista: no escribe.
 */
function filasAjenasAbiertas(opts = {}) {
  const filas = filasDelTablero(sdirDe(opts));
  return filas ? filas.filter((r) => r && r.estado !== 'hecho' && !comoPendiente(r)).length : null;
}
/** Por qué `id` no es un pendiente abierto de la puerta, dicho como es: la fila puede no estar, estar cerrada o ser de afuera. */
function porQueNoEsta(sdir, id, outcome) {
  const f = (filasDelTablero(sdir) || []).find((r) => r && r.id === id);
  if (!f) return `${id} no está en el tablero`;
  if (comoPendiente(f)) return f.estado === 'hecho' ? `el pendiente ${id} ya está cerrado en el tablero` : `${id} está en el tablero pero no la pude leer como un pendiente abierto: mirala con board.js`;
  if (f.estado === 'hecho') return `${id} está en el tablero y ya está hecha; además no es un pendiente de la puerta (no la anotó pending.js)`;
  // una fila de una historia no se descarta: el tablero la saca sólo con close
  const como = outcome === 'hecho' || f.historia ? `close ${id}` : `drop ${id} --reason "<por qué sale>"`;
  return `${id} está en el tablero, pero no es un pendiente de la puerta (no la anotó pending.js): se cierra con node "${BOARD_JS}" ${como}`;
}
const primera = (r) => String((r && r.lines && r.lines.find((l) => l && l.trim())) || `salió ${r && r.code}`);

/** Una fila del tablero como pendiente, o null si no es un pendiente. */
function comoPendiente(r) {
  if (!r || typeof r !== 'object' || typeof r.tema !== 'string' || !r.tema.startsWith(TEMA)) return null;
  const kind = r.tema.slice(TEMA.length);
  const t = typeof r.titulo === 'string' ? r.titulo : '';
  const i = t.indexOf(SEP);
  if (i <= 0 || typeof r.id !== 'string') return null;
  const p = { id: r.id, kind, key: t.slice(0, i), title: t.slice(i + SEP.length), state: r.estado === 'hecho' ? 'hecho' : 'abierto' };
  // quién la tiene: sólo mientras está en curso, en firma o entrando; un `quien` de antes en una fila sin empezar no cuenta
  if (TOMADA.includes(r.estado) && typeof r.quien === 'string' && r.quien.trim()) p.quien = r.quien.trim();
  // la nota es «<detalle> · historia <id>» (crear): los lectores que buscan las deudas de una historia la necesitan
  const nota = typeof r.nota === 'string' ? r.nota : '';
  const h = nota.match(HISTORIA);
  const detail = (h ? nota.slice(0, h.index) : nota).trim();
  return { ...p, ...(h ? { story: h[1] } : {}), ...(detail ? { detail } : {}) };
}

/**
 * Los pendientes abiertos del tablero, enteros. `{ ok, value }` o no_medido. Con `fresco`, y el tablero en el sitio,
 * antes lee el sitio (board.js check deja la copia al día): sin eso, un pendiente que otra máquina sumó después de la
 * última lectura no se ve y se duplicaría. Una máquina cuyo tablero vive en el sitio y todavía no lo pudo leer no tiene
 * lista: leería el tablero local, que no es el del equipo.
 */
/** ¿La deuda de la fila `r` acompaña a una fila de trabajo que ya está hecha? Sin esa fila en el tablero, no. */
function enlazadaTerminada(r, filas) {
  const e = r && r.tema === `${TEMA}deuda` && typeof r.nota === 'string' ? r.nota.match(ENLACE) : null;
  const f = e ? filas.find((x) => x && x.id === e[1]) : null;
  return !!(f && f.estado === 'hecho');
}

/** Las filas de pendiente que siguen abiertas en el tablero (sin mirar enlaces): con ellas, crear no duplica. */
function filasAbiertas(filas) {
  return filas.map(comoPendiente).filter((p) => p && p.state === 'abierto');
}

function abiertos(sdir, { fresco = false, todas = false } = {}) {
  const BR = require(path.join(__dirname, '..', '..', 'tools', 'office', 'board-remote.js'));
  // una copia que dice «local» desde hace rato también se vuelve a preguntar: la organización pudo migrar al sitio
  if (fresco && (BR.usaElSitio(sdir) || BR.localPorRevisar(sdir))) BR.porElHijo(sdir, ['check']);
  if (BR.usaElSitio(sdir) && !BR.sharedMode(sdir)) return no('no_medido', 'el tablero vive en el sitio y no lo pude leer (board.js check dice por qué): no escribí ni leí el local');
  let read;
  try { read = board().readBoardRaw(sdir); } catch (e) { return no('no_medido', `no pude leer el tablero (${String((e && e.message) || e).split('\n')[0]})`); }
  // sin tablero todavía no hay pendientes; uno que está y no tiene la forma no es «ninguno»
  if (read.text === null) return { ok: true, value: [] };
  const filas = read.raw && Array.isArray(read.raw.pendientes) ? read.raw.pendientes : null;
  if (!filas) return no('no_medido', 'el tablero no tiene la forma de un tablero');
  if (todas) return { ok: true, value: filasAbiertas(filas) };
  const ids = new Set(filas.filter((r) => !enlazadaTerminada(r, filas)).map((r) => r && r.id));
  return { ok: true, value: filasAbiertas(filas).filter((p) => ids.has(p.id)) };
}

function crear(a, opts) {
  const sdir = sdirDe(opts);
  const hay = abiertos(sdir, { fresco: true, todas: true });
  if (!hay.ok) return hay;
  const esta = (p) => p.kind === a.kind && p.key === a.key;
  const igual = hay.value.find(esta);
  if (igual) return { ok: true, value: { id: igual.id, created: false } };
  const titulo = `${a.key}${SEP}${a.title}`;
  const max = board().CORTO_MAX;
  const letras = Array.from(a.title.trim());
  const recortado = a.short == null && letras.length > max;
  const corto = a.short != null ? a.short.trim() : !recortado ? a.title.trim() : `${letras.slice(0, max - 1).join('').replace(/\s+\S*$/, '')}…`;
  const pares = [`titulo=${titulo}`, `corto=${corto}`, 'estado=sin-empezar', 'grupo=Más adelante', `tema=${TEMA}${a.kind}`];
  // la historia va en la nota y no en `historia`: el tablero admite una sola fila abierta por historia, y la de su
  // trabajo la mueven sync y el merge
  // la nota entera entra en el tope del sitio: lo que no entra se corta del detalle, nunca de la historia
  const cola = a.story ? `historia ${a.story}` : null;
  const lugar = NOTA_MAX - (cola ? cola.length + SEP.length : 0);
  const detalle = a.detail && a.detail.length > lugar ? `${a.detail.slice(0, lugar - 1)}…` : a.detail;
  const nota = [detalle, cola].filter(Boolean).join(SEP);
  if (nota) pares.push(`nota=${nota}`);
  const r = board().add(sdir, pares, { home: opts.home });
  const aviso = recortado ? { warnings: [`el título corto salió recortado («${corto}»): ponelo en llano con board.js set <T-n> corto="…", o pasá short al anotarlo`] } : {};
  if (r.code !== 0) return no('rechazado', `el tablero no lo sumó: ${primera(r)}`);
  // el número sale del tablero y no de la salida: en el sitio, la salida trae antes lo que se vació de la cola (otros
  // T-n y pendiente-n). Sin red, la cola lo da como pendiente-n
  for (const fresco of [false, true]) {
    const otra = abiertos(sdir, { fresco, todas: true });
    const fila = otra.ok ? otra.value.find(esta) : null;
    if (fila) return { ok: true, value: { id: fila.id, created: true, ...aviso } };
  }
  // una deuda enlazada a una fila de trabajo ya terminada nace cerrada en el tablero: su número está igual
  try {
    const filas = (board().readBoardRaw(sdir).raw || {}).pendientes || [];
    const fila = [...filas].reverse().map(comoPendiente).find((p) => p && esta(p));
    if (fila) return { ok: true, value: { id: fila.id, created: true, ...aviso } };
  } catch { /* sin el tablero legible, el número no se sabe */ }
  return no('no_medido', 'lo sumé al tablero pero no encontré su número');
}

function cerrar(a, opts) {
  const sdir = sdirDe(opts);
  const hay = abiertos(sdir, { fresco: true, todas: true });
  if (!hay.ok) return hay;
  // el número como lo lee el tablero (`t-5` y `5` son T-5); uno que no es de esa forma (`pendiente-n`, de la cola) va tal cual
  const B = board();
  const id = B.taskId(a.id) || a.id;
  // sólo se cierra un pendiente: una fila de trabajo del tablero no se toca por esta puerta
  if (!hay.value.some((p) => p.id === id)) return no('no_encontrado', porQueNoEsta(sdir, id, a.outcome));
  const r = a.outcome === 'hecho' ? B.close(sdir, id, { home: opts.home }) : B.drop(sdir, id, a.reason, { home: opts.home });
  return r.code === 0 ? { ok: true, value: { id, outcome: a.outcome } } : no('rechazado', `el tablero no lo cerró: ${primera(r)}`);
}

function tomar(a, opts) {
  const sdir = sdirDe(opts);
  const B = board();
  const id = B.taskId(a.id) || a.id;
  const quien = `${a.session.trim()} (${a.machine.trim()})`;
  const leer = () => abiertos(sdir, { fresco: true, todas: true });
  const hay = leer();
  if (!hay.ok) return hay;
  const p = hay.value.find((x) => x.id === id);
  if (!p) return no('no_encontrado', porQueNoEsta(sdir, id, 'hecho').replace(/se cierra con/, 'se toma con'));
  if (p.quien === quien) return { ok: true, value: { id, quien, taken: false } };
  if (p.quien) return no('ocupada', `${id} ya la tiene ${p.quien}: no la pisé; hablalo con quien la tiene o con su coordinadora`);
  const r = B.set(sdir, id, [`quien=${quien}`, 'estado=curso'], { home: opts.home });
  if (r.code !== 0) return no('rechazado', `el tablero no la tomó: ${primera(r)}`);
  // se vuelve a leer: otra sesión pudo tomarla entre la lectura y la escritura
  const otra = leer();
  if (!otra.ok) return no('no_medido', `la escribí pero no pude volver a leerla, así que no sé si es tuya: ${otra.detail}`);
  const ahora = otra.value.find((x) => x.id === id);
  if (ahora && ahora.quien === quien) return { ok: true, value: { id, quien, taken: true } };
  if (ahora && ahora.quien) return no('ocupada', `${id} la tomó ${ahora.quien} al mismo tiempo: es suya`);
  return no('no_medido', `la escribí pero al volver a leerla ${ahora ? 'no tiene dueño' : 'ya no está abierta'}`);
}

function run(op, args, opts = {}) {
  if (op === 'pending.take') return tomar(args, opts);
  if (op === 'pending.create') return crear(args, opts);
  if (op === 'pending.list') {
    const r = abiertos(sdirDe(opts), { fresco: true });
    return r.ok && args.kind ? { ok: true, value: r.value.filter((p) => p.kind === args.kind) } : r;
  }
  if (op === 'pending.close') return cerrar(args, opts);
  return no('no_soportado', `el tablero no atiende ${op}`);
}

module.exports = { run, comoPendiente, filasAjenasAbiertas, TEMA, SEP };
