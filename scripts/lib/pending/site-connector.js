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
 * Cerrar va sin cola, como tomar y anotar: sin red dice que no cerró, y con la respuesta cortada, que no sabe.
 * Tomar una ficha la pasa a «en curso» con `quien` = «<sesión> (<máquina>)»: así el tablero y la lista dicen de quién es
 * desde que se toma, no desde que hay un pedido. Una que ya tiene otro `quien` (en curso, firma, entrando, espera o
 * trabada, salvo el «Sin sesión» de una sesión parada) no se pisa.
 * Es suya también si `quien` es el nombre pelado de la sesión (lo escribe la oficina al verla trabajar): se le suma la
 * máquina. Una en firma o entrando no baja a «en curso». Sin red no se toma: el cambio no queda en la cola (`sinCola`).
 * Después de escribir se vuelve a leer: si dos la tomaron a la vez, la que lee otro nombre se entera de que la perdió.
 * Tomar, soltar, anotar y cerrar mandan con el cambio lo que leyeron de la fila (`visto`): el sitio lo rechaza si otra
 * máquina la escribió después de esa lectura, así ninguna pisa a la otra ni escribe sobre una ficha que se cerró en el
 * medio. Con el tablero en la máquina no hay esa comparación. Un límite: el nombre pelado es de cualquier
 * máquina, así que dos sesiones del mismo nombre en dos máquinas se confunden (la toma se la lleva). Sin red, con la
 * copia vieja, la que ya la tenía oye «ya lo era» aunque en el sitio la haya tomado otra. Sin poder leer el tablero o
 * sin confirmar la escritura, nunca dice tomada.
 * Soltar una ficha le saca el dueño (y la vuelve a «sin empezar» si estaba en curso, en espera o trabada): la suelta la
 * sesión que la tiene, o la coordinadora designada o una persona en su terminal, la misma regla que cerrar o parar otra
 * sesión. Tomarla con `replace` es pasarla a otra sesión, con esa misma regla. En los dos casos, si no la soltó su dueña,
 * una nota en la ficha dice quién la tenía. Una nota es «[nota dd/mm hh:mm, <quién>] <texto>» al final de la nota de la
 * fila, antes de la historia: el detalle no cambia, y al listar las notas vuelven aparte (`notas`). Una nota nunca se
 * rechaza por el tope de la nota del sitio (T-1399): las más viejas pasan al historial de la máquina
 * (`pendientes-historial.jsonl` de la carpeta de estado, `pending.js history --id`), y la ficha dice cuántas y dónde. No va
 * a un campo nuevo de la fila: las máquinas sin actualizar rechazarían el tablero entero del sitio al leerlo.
 * Atar una ficha abierta a una historia (`link`) cambia sólo el «historia <id>» del final de la nota (con null lo saca):
 * la ficha sigue abierta y con su dueño, y una nota firmada por la sesión dice de qué historia a cuál pasó, así el cambio
 * queda en la ficha y se ve al listar. Como anotar: sin red no queda en la cola, y sólo dice atada si al volver a leer la
 * nota es la que escribió.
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
// el número provisorio de un alta que espera en la cola de la máquina
const EN_COLA = /^pendiente-\d+$/;
// la historia al final de la nota, como la escribe `crear`
const HISTORIA = /(?:^|\s·\s)historia (\S+)$/;
// los estados en que una fila tiene dueño, si su `quien` no es el «Sin sesión» que deja una sesión parada
const TOMADA = ['curso', 'firma', 'entrando', 'espera', 'riesgo'];
// los que tomarla no cambia: siguen esperando lo mismo, ahora con dueño
const SIGUE = ['firma', 'entrando'];
// una nota sobre la ficha, después del detalle y antes de la historia: «[nota dd/mm hh:mm, <sesión>] <texto>»
const MARCA_NOTA = /(?:^|\s·\s)\[nota (\d\d\/\d\d \d\d:\d\d), ([^\]\r\n]{1,40})\] /g;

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
/**
 * Por qué el tablero no hizo un cambio: su primer renglón y, si el sitio dijo qué reglas rompe (vienen en los renglones
 * de abajo, «   · fila: regla»), cada una. Sin ellas, «rompe una regla del tablero» no dice cuál.
 */
function primera(r) {
  const ls = (r && Array.isArray(r.lines) ? r.lines : []).filter((l) => l && l.trim());
  if (!ls.length) return `salió ${r && r.code}`;
  const reglas = ls.slice(1).filter((l) => /^\s+·\s/.test(l)).map((l) => l.replace(/^\s+·\s*/, '').trim());
  return reglas.length ? `${ls[0]} (${reglas.join('; ')})` : String(ls[0]);
}
/**
 * Lo que se leyó de la fila antes de decidir un cambio: su estado y los campos que el cambio va a escribir. Va con el
 * cambio (`visto`), y el sitio lo rechaza si otra máquina escribió la fila después de esa lectura.
 */
const vistoDe = (fila, campos = []) => Object.fromEntries(['estado', ...campos].map((k) => [k, fila[k] === undefined ? null : fila[k]]));
const camposDe = (pares) => pares.map((p) => p.slice(0, p.indexOf('=')));
// el tablero dijo que no pudo saber si el sitio aplicó el cambio (la respuesta se cortó)
const NO_SE_SABE = /no sé si el sitio lo aplicó/;

/** Una fila del tablero como pendiente, o null si no es un pendiente. */
function comoPendiente(r) {
  if (!r || typeof r !== 'object' || typeof r.tema !== 'string' || !r.tema.startsWith(TEMA)) return null;
  const kind = r.tema.slice(TEMA.length);
  const t = typeof r.titulo === 'string' ? r.titulo : '';
  const i = t.indexOf(SEP);
  if (i <= 0 || typeof r.id !== 'string') return null;
  const p = { id: r.id, kind, key: t.slice(0, i), title: t.slice(i + SEP.length), state: r.estado === 'hecho' ? 'hecho' : 'abierto' };
  // quién la tiene: sólo mientras está en curso, firma, entrando, espera o trabada; un `quien` de antes en una fila sin
  // empezar no cuenta, ni el «Sin sesión» de una sesión parada
  if (TOMADA.includes(r.estado) && typeof r.quien === 'string' && r.quien.trim() && !/^sin sesión$/i.test(r.quien.trim())) p.quien = r.quien.trim();
  // la nota es «<detalle> · historia <id>» (crear): los lectores que buscan las deudas de una historia la necesitan
  const nota = typeof r.nota === 'string' ? r.nota : '';
  const h = nota.match(HISTORIA);
  // las notas sumadas después (`anotar`) no son del detalle: vuelven aparte, y el detalle queda como se anotó
  const { detalle, notas } = separarNotas(h ? nota.slice(0, h.index) : nota);
  const detail = detalle.trim();
  return { ...p, ...(h ? { story: h[1] } : {}), ...(detail ? { detail } : {}), ...(notas.length ? { notas } : {}) };
}

/** El texto de la nota de una fila partido en su detalle y las notas sumadas: `{ detalle, notas: [{ cuando, autor, texto }] }`. */
function separarNotas(texto) {
  const marcas = [...texto.matchAll(MARCA_NOTA)];
  if (!marcas.length) return { detalle: texto, notas: [] };
  const notas = marcas.map((m, k) => ({ cuando: m[1], autor: m[2], texto: texto.slice(m.index + m[0].length, k + 1 < marcas.length ? marcas[k + 1].index : texto.length).trim() }));
  return { detalle: texto.slice(0, marcas[0].index), notas };
}

// el renglón que dice cuántas notas viejas pasaron al historial: una nota firmada por «historial», siempre la primera
const AUTOR_HISTORIAL = 'historial';
const MARCA_HISTORIAL = /^(?:(\d+) notas? más viejas?)?(?:(?: y )?(el detalle entero))? en el historial de (.+): pending\.js history --id \S+$/;
// el final de un detalle que no entraba: el entero quedó en el historial
const DETALLE_CORTADO = ' … (sigue en el historial)';
const HISTORIAL_ARCHIVO = 'pendientes-historial.jsonl';

const horaDeNota = (now) => {
  const d = new Date(now);
  const dos = (x) => String(x).padStart(2, '0');
  return `${dos(d.getDate())}/${dos(d.getMonth() + 1)} ${dos(d.getHours())}:${dos(d.getMinutes())}`;
};
const renglon = (n) => `[nota ${n.cuando}, ${n.autor}] ${n.texto}`;

/**
 * La nota de la fila con una nota más, al final de las notas y antes de la historia: `{ nota, movidas }`. La nueva entra
 * siempre (T-1399): si con ella la nota pasa del tope del sitio, las notas más viejas salen de la ficha, de a una, a
 * `movidas` (las guarda el historial de la máquina), y la primera nota pasa a ser la que dice cuántas hay ahí y cómo
 * verlas. Si sin ninguna vieja igual no entra, se corta el final del detalle y el detalle entero va a `movidas`. La
 * historia queda como estaba. `maquina`: dónde queda el historial, para decirlo en la ficha.
 */
function conNota(nota, autor, texto, now, { id = '', maquina = 'esta máquina' } = {}) {
  const n = typeof nota === 'string' ? nota : '';
  const h = n.match(HISTORIA);
  const cuerpo = h ? n.slice(0, h.index) : n;
  const linea = renglon({ cuando: horaDeNota(now), autor, texto });
  const cola = !h ? '' : h.index === 0 ? `${SEP}${n}` : n.slice(h.index);
  const simple = `${cuerpo ? `${cuerpo}${SEP}` : ''}${linea}${cola}`;
  if (simple.length <= NOTA_MAX) return { nota: simple, movidas: [] };
  const { detalle, notas } = separarNotas(cuerpo);
  // el renglón del historial de antes no es una nota: su cuenta y sus máquinas siguen en el nuevo
  let antes = 0;
  let detalleAntes = false;
  const maquinas = [];
  const propias = [];
  for (const x of notas) {
    const m = x.autor === AUTOR_HISTORIAL ? x.texto.match(MARCA_HISTORIAL) : null;
    if (!m) { propias.push(x); continue; }
    antes += Number(m[1] || 0);
    if (m[2]) detalleAntes = true;
    for (const q of m[3].split(', ')) if (q && !maquinas.includes(q)) maquinas.push(q);
  }
  if (!maquinas.includes(maquina)) maquinas.push(maquina);
  const movidas = [];
  let det = detalle;
  const armar = () => {
    const cuantas = antes + movidas.filter((x) => x.autor !== 'detalle').length;
    const conDetalle = detalleAntes || movidas.some((x) => x.autor === 'detalle');
    const que = [cuantas ? `${cuantas} nota${cuantas === 1 ? '' : 's'} más vieja${cuantas === 1 ? '' : 's'}` : '', conDetalle ? 'el detalle entero' : ''].filter(Boolean).join(' y ');
    const marca = que ? [renglon({ cuando: horaDeNota(now), autor: AUTOR_HISTORIAL, texto: `${que} en el historial de ${maquinas.join(', ')}: pending.js history --id ${id}` })] : [];
    const partes = [...marca, ...propias.map(renglon), linea];
    return `${det ? `${det}${SEP}` : ''}${partes.join(SEP)}${cola}`;
  };
  let nueva = armar();
  while (nueva.length > NOTA_MAX && propias.length) {
    movidas.push(propias.shift());
    nueva = armar();
  }
  if (nueva.length > NOTA_MAX && det) {
    // lo que sobra sale del final del detalle, en una palabra entera; el entero queda en el historial
    // uno ya cortado tiene el entero en el historial: no se guarda otra vez, y su final no se repite
    if (det.endsWith(DETALLE_CORTADO)) det = det.slice(0, -DETALLE_CORTADO.length);
    else movidas.push({ cuando: horaDeNota(now), autor: 'detalle', texto: det.trim() });
    // se mide con el renglón del historial ya puesto: ahora también dice «el detalle entero»
    const sobra = armar().length - NOTA_MAX + DETALLE_CORTADO.length;
    let corto = det.slice(0, Math.max(0, det.length - sobra));
    // sin partir una letra de dos unidades (un emoji) por la mitad
    if (/[\uD800-\uDBFF]$/.test(corto)) corto = corto.slice(0, -1);
    const espacio = corto.lastIndexOf(' ');
    if (espacio > corto.length - 40) corto = corto.slice(0, espacio);
    det = corto.trimEnd() ? `${corto.trimEnd()}${DETALLE_CORTADO}` : '';
    nueva = armar();
  }
  return { nota: nueva, movidas };
}

/** El archivo del historial de las fichas en esta máquina: un renglón JSON por nota que salió de una ficha. */
const archivoHistorial = (sdir) => path.join(sdir, HISTORIAL_ARCHIVO);

/** Lo que salió de la ficha `id` en esta máquina, en el orden en que salió: `[{ id, cuando, autor, texto, motivo, at }]`. */
function historial(idDado, opts = {}) {
  // como al tomarla: «12» o «t-12» es T-12
  let id = idDado;
  try { id = board().taskId(idDado) || idDado; } catch { /* sin el tablero, tal cual */ }
  let raw = '';
  try { raw = require('fs').readFileSync(archivoHistorial(sdirDe(opts)), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const out = [];
  for (const l of raw.split('\n')) {
    if (!l.trim()) continue;
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    if (e && e.id === id) out.push(e);
  }
  return out;
}

/**
 * Guarda en el historial de la máquina lo que sale de una ficha, antes de escribirla: si la escritura falla, la nota
 * sigue en la ficha y además en el historial, pero nunca en ninguno. Una que ya está (un reintento) no se repite.
 * Devuelve null o el problema en texto.
 */
function guardarEnHistorial(sdir, id, notas, motivo, now) {
  if (!notas.length) return null;
  const fs = require('fs');
  try {
    const ya = new Set(historial(id, { stateDir: sdir }).map((e) => `${e.cuando}\u0000${e.autor}\u0000${e.texto}`));
    const nuevas = notas.filter((x) => !ya.has(`${x.cuando}\u0000${x.autor}\u0000${x.texto}`));
    if (!nuevas.length) return null;
    fs.mkdirSync(sdir, { recursive: true });
    const at = new Date(now).toISOString();
    fs.appendFileSync(archivoHistorial(sdir), nuevas.map((x) => `${JSON.stringify({ id, cuando: x.cuando, autor: x.autor, texto: x.texto, motivo, at })}\n`).join(''));
    return null;
  } catch (e) {
    return `no pude guardar el historial de ${id} en ${archivoHistorial(sdir)} (${e.code || e.message})`;
  }
}

/** El nombre de esta máquina para decir dónde quedó el historial. */
function estaMaquina(opts) {
  if (opts.machine) return String(opts.machine);
  try { return String(require(path.join(__dirname, '..', '..', 'tools', 'coordination.js')).machineName()).replace(/[(),\]]/g, '').trim() || 'esta máquina'; } catch { return 'esta máquina'; }
}

/**
 * La nota de la fila con una nota más, con lo que sale ya guardado en el historial: `{ nota }` o `{ problema }` (no se
 * pudo guardar lo que salía: entonces no se escribe la ficha, para no perderlo).
 */
function notaNueva(sdir, id, fila, autor, texto, opts) {
  const now = opts.now || Date.now();
  const r = conNota(fila.nota, autor, texto, now, { id, maquina: estaMaquina(opts) });
  const problema = guardarEnHistorial(sdir, id, r.movidas, 'llena', now);
  return problema ? { problema } : { nota: r.nota };
}

/**
 * ¿Quien corre esto puede soltar o pasar la ficha de otra sesión? La regla de cerrar o parar otra sesión
 * (coordination.js, namedSession): la coordinadora designada o una persona en su terminal, nunca otra sesión.
 * `{ ok: true, como }`, `{ ok: false }`, o `{ ok: false, problema }` si no se pudo saber cuál es la coordinadora.
 */
function mandaSobreOtra(opts) {
  const env = opts.env || process.env;
  const llama = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  if (!llama) return { ok: true, como: 'una persona' };
  let d;
  try { d = require(path.join(__dirname, '..', '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'critical-waivers.js')).designacionVigente({ home: opts.home }); } catch (e) {
    return { ok: false, problema: String((e && e.message) || e).split('\n')[0] };
  }
  if (d && d.error) return { ok: false, problema: d.error };
  return d && d.sesion === llama ? { ok: true, como: 'la coordinadora' } : { ok: false };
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

// la caída al tablero local que vio la última lectura: el hijo `check` la marca una sola vez, así que la dice la
// operación que la vio, sea cual sea (`run` la pone en su respuesta)
let caidaVista = null;

function abiertos(sdir, { fresco = false, todas = false, B = null } = {}) {
  const BR = require(path.join(__dirname, '..', '..', 'tools', 'office', 'board-remote.js'));
  // una copia que dice «local» desde hace rato también se vuelve a preguntar: la organización pudo migrar al sitio
  let caida = null;
  if (fresco && (BR.usaElSitio(sdir) || BR.localPorRevisar(sdir))) {
    const antes = BR.sharedMode(sdir);
    const c = BR.porElHijo(sdir, ['check']);
    // la máquina trabajaba con el sitio y el sitio dijo que el tablero es el local (sin tablero, sin centro, sin disco):
    // desde ahora numera su tablero local, y eso se dice en la respuesta; en la salida del hijo nadie lo ve
    const l = antes && !BR.sharedMode(sdir) ? (c.lines || []).find((x) => /^el tablero es el local: /.test(String(x))) : null;
    if (l) caida = `${String(l).replace(/^el tablero es el local: /, 'el tablero dejó de ir al sitio (')}): desde ahora es el de esta máquina, y sus T-n pueden repetir los del sitio`;
    if (caida) caidaVista = caida;
  }
  if (BR.usaElSitio(sdir) && !BR.sharedMode(sdir)) return no('no_medido', 'el tablero vive en el sitio y no lo pude leer (board.js check dice por qué): no escribí ni leí el local');
  let read;
  try { read = (B || board()).readBoardRaw(sdir); } catch (e) { return no('no_medido', `no pude leer el tablero (${String((e && e.message) || e).split('\n')[0]})`); }
  // sin tablero todavía no hay pendientes; uno que está y no tiene la forma no es «ninguno»
  const con = caida ? { aviso: caida } : {};
  if (read.text === null) return { ok: true, value: [], ...con };
  const filas = read.raw && Array.isArray(read.raw.pendientes) ? read.raw.pendientes : null;
  if (!filas) return no('no_medido', 'el tablero no tiene la forma de un tablero');
  if (todas) return { ok: true, value: filasAbiertas(filas), ...con };
  const ids = new Set(filas.filter((r) => !enlazadaTerminada(r, filas)).map((r) => r && r.id));
  return { ok: true, value: filasAbiertas(filas).filter((p) => ids.has(p.id)), ...con };
}

function crear(a, opts) {
  const sdir = sdirDe(opts);
  // `opts.board`: sólo las pruebas, para un alta que otra máquina gana entre la lectura y la escritura
  const B = opts.board || board();
  const hay = abiertos(sdir, { fresco: true, todas: true, B });
  if (!hay.ok) return hay;
  const esta = (p) => p.kind === a.kind && p.key === a.key;
  const igual = hay.value.find(esta);
  if (igual) return { ok: true, value: { id: igual.id, created: false } };
  const titulo = `${a.key}${SEP}${a.title}`;
  const max = B.CORTO_MAX;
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
  const r = B.add(sdir, pares, { home: opts.home });
  const aviso = recortado ? { warnings: [`el título corto salió recortado («${corto}»): ponelo en llano con board.js set <T-n> corto="…", o pasá short al anotarlo`] } : {};
  if (r.code !== 0) return no('rechazado', `el tablero no lo sumó: ${primera(r)}`);
  // otra máquina la dio de alta entre la lectura y el alta: el sitio no sumó otra y devolvió la que está
  const yaEstaba = (r.lines || []).map((l) => /^ℹ️ (T-\d+): ya estaba abierta con esa clave/.exec(String(l))).find(Boolean);
  if (yaEstaba) return { ok: true, value: { id: yaEstaba[1], created: false } };
  // una abierta que dice casi lo mismo con otra clave: se avisa, y el alta queda (un guion de la noche no se frena)
  const parecen = require('./pending.js').similarTo(a, hay.value).slice(0, 3);
  if (parecen.length) (aviso.warnings = aviso.warnings || []).push(`se parece a ${parecen.map((p) => `${p.id} («${Array.from(p.title).slice(0, 60).join('')}»)`).join(', ')}: si es la misma falla, cerrá ésta con close --outcome descartado y sumale una nota a aquélla`);
  // el número sale del tablero y no de la salida: en el sitio, la salida trae antes lo que se vació de la cola (otros
  // T-n y pendiente-n). Un alta que quedó en la cola (un pedido cortado, o el sitio frenando por ritmo) es un pendiente-n
  // que sólo conoce esta máquina: antes de contestar se vuelve a leer el sitio, que vacía la cola, y se da el T-n que el
  // sitio le dio a ese pendiente-n. Sólo si sigue en la cola va el pendiente-n, dicho como provisorio
  const BR = require(path.join(__dirname, '..', '..', 'tools', 'office', 'board-remote.js'));
  let enCola = null;
  for (const fresco of [false, true]) {
    const otra = abiertos(sdir, { fresco, todas: true });
    const fila = otra.ok ? otra.value.find(esta) : null;
    if (fila && !EN_COLA.test(fila.id)) return { ok: true, value: { id: fila.id, created: true, ...aviso } };
    if (fila) enCola = enCola || fila.id;
  }
  if (enCola) {
    // el número que recibió ese pendiente-n al salir, esté abierto o haya nacido cerrado; no una fila de la misma clave,
    // que puede ser otra (un pendiente viejo ya cerrado)
    let dado = null;
    try { dado = (BR.leerNombres(sdir)[enCola] || {}).id || null; } catch { /* sin los nombres, se sigue mirando la cola */ }
    if (dado) return { ok: true, value: { id: dado, created: true, ...aviso } };
    // la cola dice si ese pendiente-n sigue esperando o el sitio lo frenó (aunque la relectura haya fallado)
    let renglon = null;
    try { renglon = BR.pendientesDeCola(sdir).find((p) => p.pendiente === enCola) || null; } catch { /* sin la cola legible, no se sabe */ }
    const frenada = renglon && renglon.estado !== 'pendiente' ? renglon : null;
    if (frenada) return no('rechazado', `el alta esperó en la cola como ${enCola} y el sitio no la aceptó (quedó ${frenada.estado}): node "${BOARD_JS}" queue dice por qué`);
    if (renglon) {
      const nota = `el sitio no la recibió todavía: quedó en la cola de esta máquina como ${enCola}, un número provisorio que sólo conoce esta máquina; sale sola, y entonces pending.js list la muestra con su T-n (clave ${a.key})`;
      return { ok: true, value: { id: enCola, created: true, warnings: [...(aviso.warnings || []), nota] } };
    }
    return no('no_medido', `el alta esperó en la cola como ${enCola} y salió, pero no encontré qué número le dio el sitio`);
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
  // `opts.board`: sólo las pruebas, como al tomarla
  const B = opts.board || board();
  const id = B.taskId(a.id) || a.id;
  // sólo se cierra un pendiente: una fila de trabajo del tablero no se toca por esta puerta
  if (!hay.value.some((p) => p.id === id)) return no('no_encontrado', porQueNoEsta(sdir, id, a.outcome));
  // como al tomarla: sin red no queda en la cola. Un cierre diferido sale con el estado de la copia, y si otra máquina
  // movió la ficha mientras tanto choca al salir y queda en la cola para siempre, con «cerrado» ya contestado
  const como = { home: opts.home, sinCola: true, visto: vistoDe(filaDe(B, sdir, id)) };
  const r = a.outcome === 'hecho' ? B.close(sdir, id, como) : B.drop(sdir, id, a.reason, como);
  if (r && r.code === 0) return { ok: true, value: { id, outcome: a.outcome } };
  // el sitio pudo aplicarlo y cortarse la respuesta: se vuelve a leer antes de decir que no
  const otra = abiertos(sdir, { fresco: true, todas: true, B });
  if (otra.ok && !otra.value.some((p) => p.id === id)) {
    const f = (filasDelTablero(sdir) || []).find((x) => x && x.id === id);
    if (a.outcome === 'hecho' ? f && f.estado === 'hecho' : !f) return { ok: true, value: { id, outcome: a.outcome } };
    return no('no_encontrado', `${porQueNoEsta(sdir, id, a.outcome)} (lo hizo otra sesión mientras lo cerrabas)`);
  }
  if (!otra.ok || NO_SE_SABE.test((r && r.lines ? r.lines : []).join('\n'))) return no('no_medido', `no sé si el tablero lo cerró (${primera(r)}): repetí el close, y si sigue, mirá la ficha en el tablero`);
  return no('rechazado', `el tablero no lo cerró: ${primera(r)}`);
}

/**
 * ¿El `quien` de una ficha es de la sesión `session` en la máquina `machine`? Con su máquina, o con el nombre pelado de
 * la sesión (lo escribe la oficina al verla trabajar); con otra máquina es otra sesión.
 */
function esDe(q, session, machine, B) {
  const norma = (x) => String(x || '').trim().toLowerCase();
  return norma(q) === norma(`${session.trim()} (${machine.trim()})`) || (B.sessionOfQuien(q) === String(q || '').trim() && B.sameSession(q, session));
}
const filaDe = (B, sdir, id) => ((B.readBoardRaw(sdir).raw || {}).pendientes || []).find((r) => r && r.id === id) || {};

function tomar(a, opts) {
  const sdir = sdirDe(opts);
  // `opts.board`: sólo las pruebas, para ver qué hace con un tablero que escribe mal
  const B = opts.board || board();
  const id = B.taskId(a.id) || a.id;
  const quien = `${a.session.trim()} (${a.machine.trim()})`;
  const suya = (q) => esDe(q, a.session, a.machine, B);
  const leer = () => abiertos(sdir, { fresco: true, todas: true, B });
  const hay = leer();
  if (!hay.ok) return hay;
  const p = hay.value.find((x) => x.id === id);
  if (!p) return no('no_encontrado', porQueNoSeToma(sdir, id, B));
  // la de otra sesión no se pisa; con `replace`, la coordinadora o una persona se la pasa, y la nota dice de quién era
  let pase = null;
  if (p.quien && !suya(p.quien)) {
    if (!a.replace) return no('ocupada', `${id} ya la tiene ${p.quien}: no la pisé; hablalo con quien la tiene o con su coordinadora (ella la pasa con take --replace)`);
    const m = mandaSobreOtra(opts);
    if (m.problema) return no('no_medido', `no pude saber cuál es la coordinadora (${m.problema}): no la pasé`);
    if (!m.ok) return no('ocupada', `${id} la tiene ${p.quien}: pasarla a otra sesión lo hace la coordinadora o una persona en su terminal; no la pisé`);
    pase = { antes: p.quien, como: m.como };
  }
  const fila = filaDe(B, sdir, id);
  // la propia en espera o trabada: retomarla la vuelve a «en curso»
  if (p.quien === quien && SIGUE.concat('curso').includes(fila.estado)) return { ok: true, value: { id, quien, taken: false } };
  const pares = [`quien=${quien}`];
  // una en firma o entrando sigue así: tomarla no la baja a «en curso»
  if (!SIGUE.includes(fila.estado)) pares.push('estado=curso');
  // lo que dejó una sesión que se paró («Sin sesión: …») ya no es lo que falta
  if (/^Sin sesión:/.test(String(fila.falta || ''))) pares.push('falta=');
  if (pase) {
    const n = notaNueva(sdir, id, fila, pase.como, `pasó de ${pase.antes} a ${quien}`, opts);
    if (n.problema) return no('no_medido', `${n.problema}: no la pasé`);
    pares.push(`nota=${n.nota}`);
  }
  const r = B.set(sdir, id, pares, { home: opts.home, sinCola: true, visto: vistoDe(fila, camposDe(pares)) });
  const escrita = !!r && r.code === 0;
  // se vuelve a leer: otra sesión pudo tomarla entre la lectura y la escritura; y con la escritura fallada también,
  // porque el sitio pudo aplicarla y cortarse la respuesta
  const otra = leer();
  if (!otra.ok) return no('no_medido', `${escrita ? 'la escribí' : `el tablero contestó con error (${primera(r)})`} y no pude volver a leerla, así que no sé si es tuya: ${otra.detail}`);
  const ahora = otra.value.find((x) => x.id === id);
  // la retoma de la propia sólo vale si escribió: si no, la fila sigue como estaba
  if (ahora && ahora.quien === quien && (escrita || p.quien !== quien)) return { ok: true, value: { id, quien, taken: !p.quien || !!pase, ...(pase ? { antes: pase.antes } : {}) } };
  // con el pase, la que sigue con su dueña de antes es un pase que no entró, no otra toma
  if (ahora && ahora.quien && !suya(ahora.quien) && !(pase && ahora.quien === pase.antes)) return no('ocupada', `${id} la tomó ${ahora.quien} al mismo tiempo: es suya`);
  // otra sesión la cerró entre la lectura y la escritura: el tablero rechazó la toma, y la ficha sigue cerrada
  if (!escrita && !ahora) return no('no_encontrado', porQueNoSeToma(sdir, id, B));
  // con el sitio, una escritura fallada puede haber entrado (sin respuesta, lento, cortado), y la relectura puede ser la
  // copia de antes: no se sabe
  let conSitio = false;
  // `opts.conSitio`: sólo las pruebas
  try { conSitio = typeof opts.conSitio === 'boolean' ? opts.conSitio : require(path.join(__dirname, '..', '..', 'tools', 'office', 'board-remote.js')).usaElSitio(sdir); } catch { conSitio = true; }
  if (!escrita && conSitio) return no('no_medido', `no sé si el sitio la tomó (${primera(r)}): repetí el take, y si sigue, mirá la ficha en el tablero`);
  if (!escrita) return no('rechazado', `el tablero no la tomó: ${primera(r)}`);
  return no('no_medido', `la escribí pero al volver a leerla ${ahora ? 'no dice que sea tuya' : 'ya no está abierta'}`);
}

/**
 * Suelta una ficha: queda sin dueño y, si estaba en curso, en espera o trabada, sin empezar (una en firma o entrando sigue
 * así). La suelta la sesión que la tiene, o la coordinadora o una persona (la nota dice quién la tenía). Como al tomarla,
 * sin red no se suelta, y sólo dice suelta si al volver a leerla ya no tiene dueño.
 */
function soltar(a, opts) {
  const sdir = sdirDe(opts);
  const B = opts.board || board();
  const id = B.taskId(a.id) || a.id;
  const leer = () => abiertos(sdir, { fresco: true, todas: true, B });
  const hay = leer();
  if (!hay.ok) return hay;
  const p = hay.value.find((x) => x.id === id);
  if (!p) return no('no_encontrado', porQueNoSeToma(sdir, id, B));
  if (!p.quien) return { ok: true, value: { id, released: false } };
  let como = null;
  if (!(a.session && esDe(p.quien, a.session, a.machine, B))) {
    const m = mandaSobreOtra(opts);
    if (m.problema) return no('no_medido', `no pude saber cuál es la coordinadora (${m.problema}): no la solté`);
    if (!m.ok) return no('ajena', `${id} la tiene ${p.quien}: la suelta ella, su coordinadora o una persona en su terminal; no la toqué`);
    como = m.como;
  }
  const fila = filaDe(B, sdir, id);
  const pares = ['quien='];
  if (!SIGUE.includes(fila.estado)) pares.push('estado=sin-empezar');
  if (/^Sin sesión:/.test(String(fila.falta || ''))) pares.push('falta=');
  if (como) {
    const n = notaNueva(sdir, id, fila, como, `la soltó; la tenía ${p.quien}`, opts);
    if (n.problema) return no('no_medido', `${n.problema}: no la solté`);
    pares.push(`nota=${n.nota}`);
  }
  const r = B.set(sdir, id, pares, { home: opts.home, sinCola: true, visto: vistoDe(fila, camposDe(pares)) });
  const escrita = !!r && r.code === 0;
  const otra = leer();
  if (!otra.ok) return no('no_medido', `${escrita ? 'la escribí' : `el tablero contestó con error (${primera(r)})`} y no pude volver a leerla, así que no sé si quedó libre: ${otra.detail}`);
  const ahora = otra.value.find((x) => x.id === id);
  if (ahora && !ahora.quien) return { ok: true, value: { id, released: true, antes: p.quien } };
  if (ahora && ahora.quien !== p.quien) return no('ocupada', `${id} la tomó ${ahora.quien} mientras la soltabas: es suya`);
  if (!ahora) return no('no_medido', `${escrita ? 'la escribí' : 'no la escribí'} y al volver a leerla ya no está abierta`);
  return no(escrita ? 'no_medido' : 'rechazado', escrita ? `la escribí pero al volver a leerla sigue siendo de ${p.quien}` : `el tablero no la soltó: ${primera(r)}`);
}

/**
 * Suma una nota fechada y firmada a una ficha abierta, sin tocar su título: va al final de las notas, antes de la
 * historia. La puede sumar cualquier sesión, tenga o no la ficha. Nunca se rechaza por el tope (T-1399): si no entra,
 * las notas más viejas pasan al historial de la máquina (`pending.js history`). Sin red no se anota en la ficha, pero
 * la nota queda en ese historial y la respuesta lo dice. Sólo dice anotada si al volver a leer la nota es la que escribió;
 * con la escritura fallada también vuelve a leer, y con el sitio, una que no se ve es no_medido, no rechazada.
 */
function anotar(a, opts) {
  const sdir = sdirDe(opts);
  const B = opts.board || board();
  const id = B.taskId(a.id) || a.id;
  const hay = abiertos(sdir, { fresco: true, todas: true, B });
  if (!hay.ok) return hay;
  if (!hay.value.some((x) => x.id === id)) return no('no_encontrado', porQueNoSeToma(sdir, id, B));
  const autor = a.session.trim();
  const texto = a.text.trim();
  const fila = filaDe(B, sdir, id);
  const n = notaNueva(sdir, id, fila, autor, texto, opts);
  if (n.problema) return no('no_medido', `${n.problema}: no escribí la nota`);
  // como al tomarla: sin red no queda en la cola (la nota se arma con la de ahora, y una diferida pisaría otra), y se
  // vuelve a leer para ver que quedó como se escribió
  // con la nota y el estado que se leyeron: si otra sesión anotó o cerró la ficha en el medio, no se pisa
  const r = B.set(sdir, id, [`nota=${n.nota}`], { home: opts.home, sinCola: true, visto: vistoDe(fila, ['nota']) });
  const escrita = !!r && r.code === 0;
  // se vuelve a leer también con la escritura fallada, como al tomarla: el sitio pudo aplicarla y cortarse la respuesta,
  // y una nota que entró y se contesta «rechazado» se repite y queda dos veces (T-1607)
  const otra = abiertos(sdir, { fresco: true, todas: true, B });
  if (otra.ok && filaDe(B, sdir, id).nota === n.nota) return { ok: true, value: { id } };
  if (escrita && !otra.ok) return no('no_medido', `la escribí y no pude volver a leerla: ${otra.detail}`);
  if (escrita) return no('no_medido', `la escribí pero al volver a leer ${id} su nota no es la que dejé (otra sesión la cambió a la vez): mirala con pending.js list --json y repetila si falta`);
  // con el sitio, la relectura puede ser la copia de antes: no se sabe
  let conSitio = false;
  // `opts.conSitio`: sólo las pruebas
  try { conSitio = typeof opts.conSitio === 'boolean' ? opts.conSitio : require(path.join(__dirname, '..', '..', 'tools', 'office', 'board-remote.js')).usaElSitio(sdir); } catch { conSitio = true; }
  const sinSaber = !otra.ok || conSitio || NO_SE_SABE.test((r && r.lines ? r.lines : []).join('\n'));
  // la nota no se pierde: queda en el historial de la máquina, para repetirla cuando el tablero vuelva; la que no se sabe
  // si entró queda con su propio motivo, para que el historial no diga «no subió» de una que quizás está en la ficha
  const g = guardarEnHistorial(sdir, id, [{ cuando: horaDeNota(opts.now || Date.now()), autor, texto }], sinSaber ? 'sin-saber' : 'sin-subir', opts.now || Date.now());
  const guardada = g ? `, y ${g}` : `: quedó guardada en el historial de esta máquina (pending.js history --id ${id})`;
  const antesDeRepetir = 'antes de repetirla mirá la ficha con pending.js list --json: si ya entró, repetirla la duplica';
  if (!otra.ok) return no('no_medido', `el tablero contestó con error (${primera(r)}) y no pude volver a leerla, así que no sé si quedó anotada${guardada}; ${antesDeRepetir}`);
  if (sinSaber) return no('no_medido', `no sé si el tablero la anotó (${primera(r)})${guardada}; ${antesDeRepetir}`);
  return no('rechazado', `el tablero no la anotó (${primera(r)})${guardada}; repetila cuando vuelva el tablero`);
}

/** La nota de la fila con la historia `story` al final en lugar de la que tenía (o sin ninguna, con null). */
function conHistoria(nota, story) {
  const n = typeof nota === 'string' ? nota : '';
  const h = n.match(HISTORIA);
  const cuerpo = h ? n.slice(0, h.index) : n;
  return story ? `${cuerpo ? `${cuerpo}${SEP}` : ''}historia ${story}` : cuerpo;
}

/**
 * Ata una ficha abierta a la historia `story`, o la desata con null, sin cerrarla ni cambiar su dueño: sólo cambia el
 * «historia <id>» del final de la nota, y suma una nota firmada que dice el cambio. La puede atar cualquier sesión, como
 * anotarla. Ya atada a esa historia, no escribe nada (`linked: false`).
 */
function enlazar(a, opts) {
  const sdir = sdirDe(opts);
  const B = opts.board || board();
  const id = B.taskId(a.id) || a.id;
  const hay = abiertos(sdir, { fresco: true, todas: true, B });
  if (!hay.ok) return hay;
  const p = hay.value.find((x) => x.id === id);
  if (!p) return no('no_encontrado', porQueNoSeToma(sdir, id, B));
  const antes = p.story || null;
  const story = a.story ? a.story.trim() : null;
  if (antes === story) return { ok: true, value: { id, story, linked: false } };
  const fila = filaDe(B, sdir, id);
  // la nota del cambio va con la historia nueva ya puesta: conNota la deja al final y mide el tope con ella
  const texto = story ? `la ató a la historia ${story}${antes ? ` (antes, a la ${antes})` : ''}` : `la desató de la historia ${antes}`;
  const n = notaNueva(sdir, id, { ...fila, nota: conHistoria(fila.nota, story) }, a.session.trim(), texto, opts);
  if (n.problema) return no('no_medido', `${n.problema}: no la até`);
  const r = B.set(sdir, id, [`nota=${n.nota}`], { home: opts.home, sinCola: true, visto: vistoDe(fila, ['nota']) });
  const escrita = !!r && r.code === 0;
  const atada = { ok: true, value: { id, story, linked: true, ...(antes ? { antes } : {}) } };
  // se vuelve a leer también con la escritura fallada, como al tomarla: el sitio pudo aplicarla y cortarse la respuesta
  const otra = abiertos(sdir, { fresco: true, todas: true, B });
  if (!otra.ok) return no('no_medido', `${escrita ? 'la escribí' : `el tablero contestó con error (${primera(r)})`} y no pude volver a leerla, así que no sé si quedó atada: ${otra.detail}`);
  if (filaDe(B, sdir, id).nota === n.nota) return atada;
  if (escrita) return no('no_medido', `la escribí pero al volver a leer ${id} su nota no es la que dejé (otra sesión la cambió a la vez): mirala con pending.js list --json y repetí el link si falta`);
  // con el sitio, la relectura puede ser la copia de antes: no se sabe
  let conSitio = false;
  // `opts.conSitio`: sólo las pruebas
  try { conSitio = typeof opts.conSitio === 'boolean' ? opts.conSitio : require(path.join(__dirname, '..', '..', 'tools', 'office', 'board-remote.js')).usaElSitio(sdir); } catch { conSitio = true; }
  if (conSitio || NO_SE_SABE.test((r && r.lines ? r.lines : []).join('\n'))) return no('no_medido', `no sé si el tablero la ató (${primera(r)}): repetí el link (ya atada no escribe nada), y si sigue, mirá la ficha con pending.js list --json`);
  return no('rechazado', `el tablero no la ató (${primera(r)})`);
}

/** Por qué `id` no es una ficha abierta de la puerta que se pueda tomar. Sin comandos: el que sirve depende de qué es. */
function porQueNoSeToma(sdir, id, B) {
  let f = null;
  try { f = (((B.readBoardRaw(sdir).raw || {}).pendientes) || []).find((r) => r && r.id === id) || null; } catch { /* sin el tablero, como si no estuviera */ }
  if (!f) return `${id} no está en el tablero`;
  if (f.estado === 'hecho') return `${id} ya está cerrada en el tablero`;
  return `${id} es una fila de trabajo del tablero, no una ficha de la puerta (no la anotó pending.js): se la encarga su coordinadora`;
}

function run(op, args, opts = {}) {
  caidaVista = null;
  const r = atender(op, args, opts);
  const caida = caidaVista;
  caidaVista = null;
  if (!caida || !r || r.aviso === caida) return r;
  // con la respuesta, sea cual sea la operación; en un rechazo, en su detalle
  return r.ok ? { ...r, aviso: r.aviso ? `${r.aviso} · ${caida}` : caida } : { ...r, detail: r.detail ? `${r.detail} · ${caida}` : caida };
}

function atender(op, args, opts) {
  if (op === 'pending.take') return tomar(args, opts);
  if (op === 'pending.release') return soltar(args, opts);
  if (op === 'pending.note') return anotar(args, opts);
  if (op === 'pending.link') return enlazar(args, opts);
  if (op === 'pending.create') return crear(args, opts);
  if (op === 'pending.list') {
    const r = abiertos(sdirDe(opts), { fresco: true });
    return r.ok && args.kind ? { ...r, value: r.value.filter((p) => p.kind === args.kind) } : r;
  }
  if (op === 'pending.close') return cerrar(args, opts);
  return no('no_soportado', `el tablero no atiende ${op}`);
}

module.exports = { run, comoPendiente, filasAjenasAbiertas, historial, TEMA, SEP };
