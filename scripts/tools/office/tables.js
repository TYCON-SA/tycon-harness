'use strict';
/**
 * tables.js — las tablas de la oficina y las filas del tablero de la coordinadora, sin leer nada.
 *
 * Vive en `scripts/tools/office/` porque la imagen del sitio copia esta carpeta y no `office.js`: el sitio arma con lo
 * mismo el tablero que dibuja la pestaña Oficinas (historia 8.342). `office.js` las importa de acá y las sigue exportando.
 *
 * La zona (`tz`, un nombre IANA) es opcional en todas: sin ella, la del proceso, como en la oficina local. El sitio pasa
 * la de la máquina que cambió el tablero último: «hoy» y las horas no salen de la zona del servidor.
 */
const path = require('path');
const topics = require(path.join(__dirname, 'topics.js'));
const core = require(path.join(__dirname, 'board-core.js'));

const NO_NUMBER = 'sin número';
// una sesión que junta varias filas del tablero por su historia las lleva todas en el `numero` de su tarjeta,
// separadas así («T-7 · T-8»), sin sumar un campo a la foto: el sitio reclama cada una por su número. Quien busca o reclama por número las separa con
// `cardNumbers`; quien sólo lo muestra, lo muestra entero
const NUMBER_SEP = ' · ';
const cardNumbers = (numero) => (typeof numero === 'string' ? numero.split(NUMBER_SEP).map((n) => n.trim()).filter((n) => n && n !== NO_NUMBER) : []);
const addCardNumber = (numero, n) => { const ya = cardNumbers(numero); return ya.includes(n) ? ya.join(NUMBER_SEP) : [...ya, n].join(NUMBER_SEP); };
// el mismo texto que `OVERDUE_HOUR` de work-in-progress.js, que no entra en la imagen del sitio
const OVERDUE = 'se pasó de la hora';
const DAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const LONG_DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const orElse = (v, other) => (v != null ? v : other);

/**
 * Las horas del día en una zona: `hhmm`, el día de la semana, si dos horas caen el mismo día, y la hora de un texto
 * 'YYYY-MM-DDTHH:MM' de esa zona. Sin zona, las del proceso.
 */
function clockOf(tz = null) {
  const zone = tz || null;
  const iso = (ms) => core.localIso(ms, zone);
  const ymd = (ms) => iso(ms).slice(0, 10);
  const hhmm = (ms) => iso(ms).slice(11);
  const weekday = (ms) => { const [y, m, d] = ymd(ms).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
  // cuánto le suma la zona a la hora universal en `ms`
  const offset = (ms) => { const [a, b] = iso(ms).split('T'); const [y, mo, d] = a.split('-').map(Number); const [h, mi] = b.split(':').map(Number); return Date.UTC(y, mo - 1, d, h, mi) - Math.floor(ms / 60000) * 60000; };
  const msAt = (y, mo, d, h, mi) => {
    if (!zone) return new Date(y, mo - 1, d, h, mi).getTime();
    const guess = Date.UTC(y, mo - 1, d, h, mi);
    return guess - offset(guess - offset(guess));
  };
  return { hhmm, ymd, weekday, msAt, sameDay: (a, b) => ymd(a) === ymd(b), dayHhmm: (ms) => `${DAYS[weekday(ms)]} ${hhmm(ms)}` };
}

// ── Las tablas ───────────────────────────────────────────────────────────────────────────────────────────────────────

// Las dos tablas: sus títulos, sus columnas y qué columnas del kanban cuenta cada una.
const TABLES = {
  hoy: { titulo: 'Hoy', columnas: ['Tema', 'Qué tendremos', 'Cómo va'], ids: [['curso', 'En curso'], ['firma', 'Tu firma'], ['entrando', 'Esperan entrar'], ['hechos', 'Terminados hoy']] },
  pendientes: { titulo: 'Pendientes', columnas: ['Tema', 'Qué queda', 'Cuándo'], ids: [['sinEmpezar', 'Sin sesión']] },
};
const HALFWAY_WORD = 'A medio camino';
const COLUMN_WORD = { curso: 'En curso', firma: 'Tu firma', entrando: 'Esperan entrar', hechos: 'Terminado', sinEmpezar: 'Sin sesión', medio: HALFWAY_WORD };
// a una semana o más, el día solo se leería como el de esta semana: lleva la fecha
const FAR_DAYS_MS = 7 * 86400000;
const dayWord = (ms, nowMs, c) => {
  if (c.sameDay(ms, nowMs)) return 'hoy';
  const [, mo, d] = c.ymd(ms).split('-');
  return Math.abs(ms - nowMs) >= FAR_DAYS_MS ? `${LONG_DAYS[c.weekday(ms)]} ${d}/${mo}` : LONG_DAYS[c.weekday(ms)];
};
const capitalized = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const hoursOf = (cards) => cards.map((c) => c.finMs).filter(Number.isFinite);
const nextHour = (hours, nowMs) => { const ahead = hours.filter((h) => h >= nowMs); return ahead.length ? Math.min(...ahead) : null; };
const lateWord = (n) => (n === 1 ? '1 pasó su hora' : `${n} pasaron su hora`);

// Cómo va un tema hoy, contado de sus tarjetas: la fila no lo escribe nadie.
function todayLine(of, nowMs, c) {
  const parts = [];
  if (of.curso.length) {
    const hours = hoursOf(of.curso);
    const next = nextHour(hours, nowMs);
    const late = hours.filter((h) => h < nowMs).length;
    const when = next != null ? `, el próximo termina ${c.sameDay(next, nowMs) ? `a las ${c.hhmm(next)}` : `el ${dayWord(next, nowMs, c)} ${c.hhmm(next)}`}` : late ? `, ${lateWord(late)}` : '';
    parts.push(`${of.curso.length} en curso${when}`);
  }
  const n = of.firma.length;
  if (n) parts.push(n === 1 ? '1 espera tu firma' : `${n} esperan tu firma`);
  const e = of.entrando.length;
  if (e) parts.push(e === 1 ? '1 espera entrar' : `${e} esperan entrar`);
  const h = of.hechos.length;
  if (h) parts.push(h === 1 ? '1 terminado hoy' : `${h} terminados hoy`);
  return parts.join(' · ');
}

// Cuándo, en un tema de lo que no tiene sesión: cuántos pasaron su hora y cuál es la próxima.
function pendingLine(of, nowMs, c) {
  const hours = hoursOf(of.sinEmpezar);
  const late = hours.filter((h) => h < nowMs);
  const next = nextHour(hours, nowMs);
  const parts = [];
  if (late.length) {
    const first = dayWord(Math.min(...late), nowMs, c);
    parts.push(`${lateWord(late.length)}, ${late.length === 1 ? (first === 'hoy' ? 'hoy' : `el ${first}`) : `desde ${first === 'hoy' ? 'hoy' : `el ${first}`}`}`);
  }
  if (next != null) parts.push(`la próxima, ${dayWord(next, nowMs, c)} ${c.hhmm(next)}`);
  // una hora escrita a mano no se puede ordenar, pero es una hora. Es texto libre: la de otro proyecto se cuenta y no se dice
  const written = of.sinEmpezar.filter((x) => !Number.isFinite(x.finMs) && x.hora && !/^sin hora/.test(x.hora));
  const sayable = written.filter((x) => !x.otro && !x.sinSaber);
  if (sayable.length) parts.push(sayable.length === 1 ? sayable[0].hora : `${sayable[0].hora} y ${sayable.length - 1} más`);
  if (written.length > sayable.length) parts.push(`${written.length - sayable.length} con hora`);
  const none = of.sinEmpezar.length - hours.length - written.length;
  if (none) parts.push(`${none} sin hora`);
  if (of.medio.length) parts.push(`${of.medio.length} a medio camino`);
  return capitalized(parts.join(' · '));
}

// Hasta dos trabajos y cuántos más.
function namedWorks(works) {
  // dos tarjetas de un mismo trabajo (lo que espera entrar y la nota de cómo sigue) se nombran una vez
  const all = [...new Set(works.map((w) => w.titulo))];
  const names = all.slice(0, 2);
  if (all.length > 2) names.push(`y ${all.length - 2} más`);
  return names.join('; ');
}

// Un trabajo adentro de su tema: título, quién y cómo va.
function workOfCard(id, c) {
  const hour = !c.hora || c.hora === 'sin hora estimada' ? '' : c.hora;
  return { titulo: c.tituloTrabajo || c.titulo, quien: c.quien || '', como: [COLUMN_WORD[id], c.tituloTrabajo ? c.titulo : '', c.espera, c.motivo, hour].filter(Boolean).join(' · '), ...(c.numero ? { numero: c.numero } : {}), ...(c.otro || c.sinSaber ? { otro: true } : {}) };
}

// La columna «Tema» de una fila sola del tablero: su título ya va en «Qué tendremos», y repetirlo empujaba la tabla
const NO_TOPIC = 'Sin tema';

// Las tarjetas de una tabla, juntas por tema: de más a menos trabajos, y al final «Otro proyecto» y «Otros». Con
// `porFila` (el tablero, que no tiene temas guardados) una tarjeta sin tema es su propia fila, en lugar de ir a «Otros».
function rowsByTopic(entries, ctx, line, nowMs, c, porFila = false) {
  // «Frenos» y «frenos» son un tema, y los dos nombres reservados se escriben siempre igual
  const reserved = new Map([topics.OTHERS, topics.OTHER_PROJECT].map((t) => [topics.topicKey(t), t]));
  const groups = new Map();
  // una fila sola es su propio grupo: la clave de trabajo junta las filas de una misma historia o de un mismo pedido,
  // así que va por su número, o por su lugar si no tiene
  let suelta = 0;
  for (const { id, card } of entries) {
    const tema = topics.topicOf(card, ctx);
    const alone = porFila && tema === topics.OTHERS;
    const key = alone ? `fila:${card.numero && card.numero !== NO_NUMBER ? card.numero : `#${suelta++}`}` : topics.topicKey(tema);
    if (!groups.has(key)) groups.set(key, { grupo: alone ? NO_TOPIC : reserved.get(key) || tema, alone, key, list: [] });
    groups.get(key).list.push({ id, card });
  }
  // una fila sola no es un grupo reservado, aunque su título se llame igual
  const last = (g) => (g.alone ? 0 : g.grupo === topics.OTHERS ? 2 : g.grupo === topics.OTHER_PROJECT ? 1 : 0);
  return [...groups.values()]
    .sort((x, y) => last(x) - last(y) || y.list.length - x.list.length)
    .map(({ grupo, alone, key, list }) => {
      const trabajos = list.map(({ id, card }) => workOfCard(id, card));
      const of = { curso: [], firma: [], entrando: [], hechos: [], sinEmpezar: [], medio: [] };
      for (const { id, card } of list) of[id].push(card);
      // una fila sola lleva su clave: dos filas «Sin tema» se abren cada una por su cuenta
      return { grupo, que: namedWorks(trabajos), col: line(of, nowMs, c), trabajos, ...(alone ? { fila: key } : {}), ...((!alone && grupo === topics.OTHER_PROJECT) || trabajos.some((w) => w.otro) ? { otro: true } : {}) };
    });
}

// Lo que quedó a medio camino, como una tarjeta más: su tema es el del trabajo que era, porque su título nombra una carpeta.
const halfwayWorks = (kanban) => (kanban.medioCamino || []).map((m) => ({ titulo: m.titulo, quien: m.quien, hora: '', clave: topics.workKey({ historia: m.historia, titulo: m.trabajo || m.titulo }), trabajo: m.trabajo, ...(m.proyecto === 'otro' ? { otro: true } : {}), ...(m.proyecto === 'nose' ? { sinSaber: true } : {}) }));

/** Lo que hay que clasificar de la foto: el título de cada trabajo, y de lo que quedó a medio camino, el del trabajo que era. */
function workCards(kanban) {
  // las tarjetas de historia de los proyectos no se clasifican: ya dicen de qué proyecto son
  const cards = kanban.columnas.flatMap((c) => c.tarjetas || []).filter((c) => c.local !== true);
  return [...cards, ...halfwayWorks(kanban).filter((c) => c.trabajo).map((c) => ({ ...c, titulo: c.trabajo }))];
}

const DONE_WORD = 'Lo terminado antes de hoy';
// La tabla «Hechos»: lo terminado antes de hoy. Sus tres datos son qué, quién y cuándo: la página dibuja las tablas por posición,
// y acá la primera es el título.
function doneTable(kanban) {
  const filas = (kanban.anteriores || []).map((c) => ({ grupo: c.titulo, que: c.quien || '', col: c.hora || 'sin hora' }));
  return { titulo: 'Hechos', columnas: ['Qué', 'Quién', 'Cuándo'], filas, escrito: DONE_WORD };
}

/**
 * Las tablas, sin leer nada: salen enteras de las tarjetas del kanban ya calculado, una fila por tema. `temas` es lo guardado;
 * `sinModelo` y `prs`, el respaldo por títulos de pedidos; `nota`, lo que la tabla tiene que decir una vez del modelo.
 * `porFila`: una tarjeta sin tema es su propia fila (el tablero del sitio). `tz`: la zona de las horas.
 */
function buildTables({ kanban, nowMs, temas = {}, sinModelo = false, prs = [], nota = null, porFila = false, tz = null }) {
  const c = clockOf(tz);
  // las tarjetas de historia de los proyectos no son trabajos de un tema: tienen sus propias filas, después
  const column = (id) => ((kanban.columnas.find((x) => x.id === id) || {}).tarjetas || []);
  const cards = (id) => column(id).filter((x) => x.local !== true);
  const entriesOf = (ids) => ids.flatMap(([id]) => cards(id).map((card) => ({ id, card })));
  const stories = kanban.historias || null;
  // «En el kanban, de a uno» cuenta lo que dice el encabezado de cada columna: sin las historias plegadas, que tienen su número
  const inKanban = (ids) => ids.map(([id, nombre]) => `${cards(id).length} ${nombre.toLowerCase()}`).join(' · ');
  const cross = (say) => `Agrupa por tema: una fila puede juntar varios trabajos. En el kanban, de a uno: ${say}.`;
  const armada = `Armada a las ${c.hhmm(nowMs)}`;
  const ctx = { temas, sinModelo, prs };
  const halfway = halfwayWorks(kanban);
  const out = {
    hoy: { titulo: TABLES.hoy.titulo, columnas: TABLES.hoy.columnas, filas: rowsByTopic(entriesOf(TABLES.hoy.ids), ctx, todayLine, nowMs, c, porFila), escrito: nota ? `${armada}. ${nota}` : armada, cruce: cross(inKanban(TABLES.hoy.ids)) },
    pendientes: {
      titulo: TABLES.pendientes.titulo,
      columnas: TABLES.pendientes.columnas,
      filas: [...rowsByTopic([...entriesOf(TABLES.pendientes.ids), ...halfway.map((card) => ({ id: 'medio', card }))], ctx, pendingLine, nowMs, c, porFila), ...((stories && stories.filas) || [])],
      escrito: armada,
      cruce: cross(`${inKanban(TABLES.pendientes.ids)} · ${halfway.length} a medio camino`),
      vacio: 'No hay pendientes',
      ...(stories && stories.pie.length ? { pie: stories.pie } : {}),
    },
    hechos: doneTable(kanban),
  };
  return out;
}

// ── Las filas del tablero ────────────────────────────────────────────────────────────────────────────────────────────

// El tablero que escribe la coordinadora en `<estado>/coordination/tablero.json`: `pendientes` (titulo, estado, grupo,
// orden, quien, nota, estimadaIso, pronosticoIso, realIso, termina, historia, pedido: {repo, numero}) y `meta`
// (actualizado, resumen, teToca). Sus `agentes` no se usan: los escritorios salen de /wip.
const BOARD_GROUPS = ['Hoy', 'Esta semana', 'La semana que viene', 'Más adelante'];
// Las columnas del panel de pendientes, y adónde va cada estado del tablero; uno desconocido, a lo que no arrancó.
const KANBAN_COLUMNS = [['sinEmpezar', 'Sin sesión'], ['curso', 'En curso'], ['firma', 'Tu firma'], ['entrando', 'Esperan entrar'], ['hechos', 'Terminados hoy']];
const BOARD_COLUMN = { firma: 'firma', curso: 'curso', riesgo: 'curso', entrando: 'entrando', espera: 'sinEmpezar', 'sin-empezar': 'sinEmpezar', hecho: 'hechos' };
const BOARD_TEXT_MAX = 300;
const text = (v) => (typeof v === 'string' ? v.trim().slice(0, BOARD_TEXT_MAX) : '');
// la hora de la página del tablero, 'YYYY-MM-DDTHH:MM' en la zona del reloj, como la dice la oficina: «mar 18:00»
const boardMsOf = (c) => (v) => {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(typeof v === 'string' ? v : '');
  if (!m) return null;
  const ms = c.msAt(+m[1], +m[2], +m[3], +m[4], +m[5]);
  return Number.isFinite(ms) ? ms : null;
};

// Una historia y un pedido llegan a cruzarse con una corrida y a una consulta: sólo con su forma. Los ids de historia no
// son sólo números (8.85-E, OC-5, VH-1b) y Azure admite espacios en el nombre de un repo. Lo que no tiene la forma se dice.
const STORY_ID = /^[\p{L}\p{N}]+(?:[.\-_][\p{L}\p{N}]+)*$/u;
const REPO_NAME = /^[\w.-][\w .-]*(?:\/[\w.-][\w .-]*)?$/;
function boardPr(v) {
  if (!v || typeof v !== 'object' || typeof v.repo !== 'string' || !REPO_NAME.test(v.repo.trim())) return null;
  const numero = typeof v.numero === 'string' && /^\d+$/.test(v.numero.trim()) ? Number(v.numero) : v.numero;
  return Number.isInteger(numero) && numero > 0 ? { repo: v.repo.trim(), numero } : null;
}

/**
 * Las filas del tablero para el kanban, sin leer nada; `raw` es el archivo ya leído. Tira si no tiene la forma. `now` y
 * `writtenAt` (la hora del archivo) deciden qué líneas de «Te toca» vencieron: ésas no salen y se avisa cuántas son.
 */
// una fila sin movimiento —ni el guardado del tablero, ni su alta, ni un hecho que la movió— en estos días no cuenta en
// «Sin sesión»: un tablero que nadie toca (el de otra máquina, uno que se dejó) no suma para siempre
const BOARD_QUIET_DAYS = 3;
function buildBoard(raw, { now = Date.now(), writtenAt = null, tz = null } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('no es un objeto');
  if (raw.pendientes != null && !Array.isArray(raw.pendientes)) throw new Error('«pendientes» no es una lista');
  const c = clockOf(tz);
  const boardMs = boardMsOf(c);
  const boardHour = (v) => { const ms = boardMs(v); return ms == null ? '' : c.dayHhmm(ms); };
  const meta = raw.meta && typeof raw.meta === 'object' && !Array.isArray(raw.meta) ? raw.meta : {};
  const rows = (raw.pendientes || []).filter((p) => p && typeof p === 'object' && text(p.titulo));
  // los grupos de la semana van en su orden; los demás, después, en el orden en que aparecen. Dentro de cada grupo, por su orden
  const others = [];
  for (const p of rows) { const g = text(p.grupo); if (!BOARD_GROUPS.includes(g) && !others.includes(g)) others.push(g); }
  const place = (p) => { const g = text(p.grupo); const i = BOARD_GROUPS.indexOf(g); return i < 0 ? BOARD_GROUPS.length + others.indexOf(g) : i; };
  const ord = (p) => (Number.isFinite(p.orden) ? p.orden : Infinity);
  rows.sort((a, b) => place(a) - place(b) || ord(a) - ord(b));
  const avisos = [];
  const filas = rows.map((p) => {
    // si está quieta (ver BOARD_QUIET_DAYS): aparte, sin cambiar la forma de la fila que lee la página
    const quieta = (() => {
      const altaMs = typeof p.alta === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.alta) ? boardMs(`${p.alta}T00:00`) : null;
      const hechoMs = p.ultimoHecho && typeof p.ultimoHecho === 'object' ? boardMs(p.ultimoHecho.at) : null;
      const ultima = Math.max(...[altaMs, hechoMs, writtenAt].filter((x) => Number.isFinite(x)));
      return Number.isFinite(ultima) && now - ultima > BOARD_QUIET_DAYS * 24 * 3600000;
    })();
    return Object.defineProperty(fila(p), 'quieta', { value: quieta });
  });
  function fila(p) {
    const estado = text(p.estado);
    const historia = typeof p.historia === 'string' && STORY_ID.test(p.historia.trim()) ? p.historia.trim() : null;
    if (p.historia != null && p.historia !== '' && !historia) avisos.push(`el tablero: la fila «${text(p.titulo)}» nombra una historia que no reconozco: no se cruzó con su ejecución`);
    const pedido = boardPr(p.pedido);
    if (p.pedido != null && !pedido) avisos.push(`el tablero: la fila «${text(p.titulo)}» nombra un pedido que no reconozco: no se consultó`);
    return {
      titulo: text(p.titulo), quien: text(p.quien), nota: text(p.nota),
      fin: estado === 'hecho' ? boardHour(p.realIso) || 'sin hora' : text(p.termina) || boardHour(p.pronosticoIso) || boardHour(p.estimadaIso) || 'sin hora estimada',
      finAt: estado === 'hecho' || text(p.termina) ? null : orElse(boardMs(p.pronosticoIso), boardMs(p.estimadaIso)),
      realAt: estado === 'hecho' ? boardMs(p.realIso) : null,
      estado, grupo: text(p.grupo), ...(text(p.tema) ? { tema: text(p.tema) } : {}), columna: Object.prototype.hasOwnProperty.call(BOARD_COLUMN, estado) ? BOARD_COLUMN[estado] : 'sinEmpezar', marca: estado === 'riesgo' ? 'riesgo' : null, historia, pedido,
      numero: typeof p.id === 'string' && core.ID.test(p.id) ? p.id : null,
    };
  }
  // lo escribió alguien a mano sin numerar: la oficina no escribe el tablero, lo dice una vez con el comando
  const sinNumero = filas.filter((f) => !f.numero).length;
  if (sinNumero) avisos.push(`el tablero tiene ${sinNumero === 1 ? '1 fila' : `${sinNumero} filas`} sin número: guardalo una vez con board.js save --from <tu archivo aparte>`);
  // la fecha se busca con la línea entera: recién después se corta lo que se muestra
  const toca = core.tocaState(raw, { now, writtenAt, tz });
  const vencidas = toca.vencidas.length;
  // no va a `avisos`: ésos dicen que la oficina no pudo leer algo, y con eso la coordinadora no da por mirado lo del dueño
  const tocaAviso = vencidas === 1 ? 'el tablero: 1 línea de «Te toca» venció (más de 24 h sin confirmar) y no se muestra: la coordinadora la confirma o la saca con board.js due'
    : vencidas ? `el tablero: ${vencidas} líneas de «Te toca» vencieron (más de 24 h sin confirmar) y no se muestran: la coordinadora las confirma o las saca con board.js due` : null;
  // una fila en «firma» espera al dueño: va a «Te toca» con su número y su título sin que nadie la copie en meta.teToca,
  // salvo que una línea vigente ya la nombre por su número. Se compara palabra por palabra (letras, números, `_` y `-`):
  // T-3 no es T-31, y el número nunca arma una expresión regular
  const vigentes = toca.vigentes.map(text).filter(Boolean);
  const palabras = vigentes.map((l) => new Set(l.split(/[^\w-]+/).filter(Boolean)));
  const nombrada = (id) => palabras.some((ws) => ws.has(id));
  const firmas = filas.filter((f) => f.estado === 'firma' && !(f.numero && nombrada(f.numero))).map((f) => ({ fila: f, linea: `Firmar: ${f.numero ? `${f.numero} · ` : ''}${f.titulo}` }));
  // `meta.resumen` no se muestra: la línea de arriba del kanban se arma sola de las tarjetas
  return Object.defineProperties({
    actualizado: boardHour(meta.actualizado) || text(meta.actualizado),
    teToca: [...vigentes, ...firmas.map((x) => x.linea)],
    tocaAviso,
    filas,
    avisos,
  }, {
    // para el pronóstico (historia 8.339): la fecha de arranque y las filas tal como están en el archivo. No enumerables:
    // no viajan ni cambian la forma que lee la página
    pronosticoDesde: { value: typeof meta.pronosticoDesde === 'string' ? meta.pronosticoDesde : (meta.pronosticoDesde == null ? null : String(meta.pronosticoDesde)) },
    crudas: { value: (raw.pendientes || []).filter((p) => p && typeof p === 'object') },
    // «Te toca» por partes, para `tocaDelTablero`: las líneas de meta.teToca y la de cada fila en firma, con su fila
    tocaMeta: { value: vigentes },
    firmas: { value: firmas },
  });
}

/** La línea de las filas quietas: no cuentan en «Sin sesión» y la coordinadora las vuelve a guardar o las cierra. */
const quietLine = (n) => (n ? `el tablero: ${n === 1 ? '1 fila' : `${n} filas`} sin movimiento hace más de ${BOARD_QUIET_DAYS} días no se cuentan en «Sin sesión»: la coordinadora las vuelve a guardar o las cierra con board.js` : null);

/**
 * «Te toca» del tablero: las líneas de meta.teToca y la de cada fila en firma que sigue esperando sola. `enFirma` son las
 * filas (de `buildBoard`) que quedaron en «Tu firma» sin una sesión ni una oficina que ya lo digan: una fila unida a una
 * sesión la dice esa sesión, y una cuya sesión ya no está no espera a nadie. Sin `enFirma`, todas.
 */
function tocaDelTablero(board, enFirma = null) {
  if (!board) return [];
  const meta = board.tocaMeta || board.teToca || [];
  return [...meta, ...(board.firmas || []).filter((x) => !enFirma || enFirma.has(x.fila)).map((x) => x.linea)];
}

// ── El tablero del sitio, dibujado una vez (historia 8.342) ─────────────────────────────────────────────────────────

/**
 * La tarjeta de una fila del tablero en el sitio, que no sabe de sesiones ni de pedidos: el sitio no ve las sesiones. La
 * columna es la de su estado, y una de `curso` va a «Sin sesión», porque en el sitio una fila sin reclamar no tiene quién
 * la haga. Con la hora pasada dice para cuándo estaba. Una de `hecho` que no terminó hoy en la zona `tz` va a
 * `anteriores`. `{ id, card, quieta }`; `clave`, `finMs` y `tema` van sin enumerar, como en la oficina local.
 */
function filaDelSitio(f, { nowMs = Date.now(), tz = null } = {}) {
  const c = clockOf(tz);
  let id = f.columna === 'curso' ? 'sinEmpezar' : f.columna || 'sinEmpezar';
  const late = Number.isFinite(f.finAt) && f.finAt < nowMs;
  const card = { titulo: f.titulo, numero: f.numero || NO_NUMBER, quien: f.quien || '', hora: f.fin, ...(f.nota ? { nota: f.nota } : {}), ...(f.marca ? { marca: f.marca } : {}), ...(f.grupo ? { grupo: f.grupo } : {}) };
  if (late && id === 'sinEmpezar') card.hora = `estaba para ${f.fin}`;
  else if (late && id === 'entrando') card.hora = 'esperando entrar';
  else if (late) { card.hora = OVERDUE; card.cls = 'late'; }
  if (id === 'hechos' && !(Number.isFinite(f.realAt) && c.sameDay(f.realAt, nowMs))) id = 'anteriores';
  const own = (value) => ({ value, writable: true });
  Object.defineProperties(card, { clave: own(topics.workKey({ historia: f.historia, pedido: f.pedido, tarea: f.numero, titulo: f.titulo })), finMs: own(Number.isFinite(f.finAt) ? f.finAt : undefined), tema: own(f.tema || undefined), realAt: own(f.realAt) });
  return { id, card, quieta: id === 'sinEmpezar' && Boolean(f.quieta) };
}

const NO_BOARD = {
  sin_tablero: 'el sitio no tiene tablero',
  // el disco no se pudo leer: hay tablero, o puede haberlo, y no es lo mismo que no tenerlo
  ilegible: 'el sitio no pudo leer el tablero',
  tablero_perdido: 'el sitio perdió el tablero: se recupera con `board.js migrate-to-site --from-copy`',
};

/**
 * El tablero compartido, armado una vez para dibujarlo aparte de las oficinas (`tableroVista`). Con `filas` (las de
 * `buildBoard`, en el sitio) las convierte con `filaDelSitio` y cuenta las quietas; con `tarjetas` (`[{ id, card }]`, la
 * oficina local) usa las que ya armó su kanban; `id` puede ser `anteriores`. `cola`: lo cargado sin red,
 * `[{ pendiente, fila }]`, con su número provisorio. `hora`: la del tablero; `copia`: la hora de la copia que se dibuja sin
 * red. `estado`: `sin_tablero`, `tablero_perdido` o `ilegible` dibujan la vista vacía con su línea. `zonaUtc`: un tablero sin zona
 * guardada, en UTC y dicho. `temas`, `sinModelo` y `prs`: los de `buildTables`, para agrupar las filas por tema.
 */
function boardView({ tarjetas = null, filas = null, estado = null, quietas = 0, teToca = [], tocaAviso = [], hora = null, copia = null, cola = [], pronostico = null, nowMs = Date.now(), tz = null, zonaUtc = false, temas = {}, sinModelo = false, prs = [] } = {}) {
  const zone = zonaUtc ? 'UTC' : tz;
  const c = clockOf(zone);
  const columnas = KANBAN_COLUMNS.map(([id, nombre]) => ({ id, nombre, tarjetas: [] }));
  const anteriores = [];
  const put = (id, card) => (id === 'anteriores' ? anteriores : (columnas.find((x) => x.id === id) || columnas[0]).tarjetas).push(card);
  let quiet = quietas;
  const sinTablero = Object.prototype.hasOwnProperty.call(NO_BOARD, estado);
  if (!sinTablero) {
    if (tarjetas) for (const { id, card } of tarjetas) put(id, card);
    else {
      const site = [];
      for (const f of filas || []) {
        const r = filaDelSitio(f, { nowMs, tz: zone });
        if (r.quieta) { quiet += 1; continue; }
        site.push(r);
      }
      // lo terminado hoy, lo último primero, como en la oficina
      const done = (r) => (r.id === 'hechos' ? r.card.realAt || 0 : 0);
      for (const r of site.sort((a, b) => done(b) - done(a))) put(r.id, r.card);
    }
    for (const p of cola || []) {
      let f = null;
      try { f = buildBoard({ pendientes: [p && p.fila] }, { now: nowMs, tz: zone }).filas[0]; } catch { f = null; }
      if (!f) continue;
      const r = filaDelSitio(f, { nowMs, tz: zone });
      r.card.numero = String(p.pendiente || NO_NUMBER);
      put(r.id, r.card);
    }
  }
  const escrito = Number.isFinite(hora) && !sinTablero ? `Tablero escrito a las ${c.hhmm(hora)}${zonaUtc ? ' (hora UTC)' : ''}` : '';
  // los temas guardados (los que eligió el modelo, por la clave de cada trabajo): sin ellos, cada fila sin `tema` va sola
  const tablas = buildTables({ kanban: { columnas, anteriores, medioCamino: [] }, nowMs, porFila: true, tz: zone, temas, sinModelo, prs });
  // la de Hechos conserva su texto: dice qué junta, no cuándo se armó
  tablas.hoy.escrito = escrito;
  tablas.pendientes.escrito = escrito;
  const copiaLinea = Number.isFinite(copia) ? `copia del sitio de ${c.hhmm(copia)}` : null;
  const linea = sinTablero ? NO_BOARD[estado] : [escrito, copiaLinea, pronostico && pronostico.linea ? `Pendientes: ${pronostico.linea}` : null].filter(Boolean).join(' · ');
  return {
    columnas, anteriores,
    teToca: sinTablero ? [] : (teToca || []).filter(Boolean),
    tablas,
    tocaAviso: [...(tocaAviso || []), quietLine(quiet), pronostico && pronostico.aviso].filter(Boolean),
    quietas: quiet,
    linea, escrito,
    ...(copiaLinea ? { copia: copiaLinea } : {}),
    ...(pronostico && !sinTablero ? { pronostico } : {}),
    ...(estado ? { estado } : {}),
  };
}

module.exports = {
  buildTables, buildBoard, tocaDelTablero, filaDelSitio, boardView, workCards, halfwayWorks, quietLine, clockOf,
  KANBAN_COLUMNS, BOARD_QUIET_DAYS, NO_NUMBER, DAYS, cardNumbers, addCardNumber,
};
