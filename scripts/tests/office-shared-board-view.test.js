'use strict';
/*
 * office-shared-board-view.test.js — con el tablero en el sitio, las oficinas lo dibujan una vez (historia 8.342).
 *
 * La foto de cada máquina sale sin las filas del tablero; el tablero se arma aparte (`tableroVista`) con las mismas
 * tablas, en la oficina local y en la pestaña Oficinas del sitio.
 *
 * T1 Office_Compartido_KanbanSoloSesionesPropias      T2 Office_Compartido_TeTocaSinLineasDelTablero
 * T3 Office_Compartido_TablasDeLaFoto                 T4 Fields_TableroVista_NoViaja
 * T5 TableroVista_ArmaFilasTeTocaYTablas              T6 Tables_Movida_MismoResultado
 * T10 TableroVista_PronosticoUnaVez                   T11 Office_SinCompartido_ComoHoy
 * T14 Office_Compartido_EscritoLineaYAvisoAparte
 * T652a LiveHub_PrimeraLecturaIlegible_NoDiceQueNoHayTablero  T652b Sitio_ElNavegadorDejaDeVerElTablero_RecibeNull
 * T648 Oficinas_PendientesVacioDeUnaOficina_NoContradiceAlTablero  T651 Compartido_UnaSesionConVariasFilasDeSuHistoria_LasReclamaTodas
 * TT1 TeToca_LasFilasEnFirma_SeSuman                TT2 Temas_ElSitioUsaLosQueMandanLasOficinas
 * TT3 Temas_LaOficinaLocal_ClasificaYMandaLosDelTablero
 *
 * stable-data: las horas salen de NOW y de una zona fija; T5 corre además con el proceso en otra zona.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const X = require('./lib/office-fixtures.js');

const { NOW, wip, buildOffice, collect, toyMachine, runMarkerFile, sessionWith, BEFORE_PLAN, atIso, KANBAN_FOR_TABLES } = X;
const OFFICE = require(X.OFFICE);
const TABLES_FILE = path.join(path.dirname(X.OFFICE), 'office', 'tables.js');
const TB = () => require(TABLES_FILE);
const F = require(path.join(path.dirname(X.OFFICE), 'office', 'fields.js'));

// NOW es el domingo 18/10/2026 a las 14:00 UTC: las 11:00 en Buenos Aires
const Z = 'America/Argentina/Buenos_Aires';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const col = (k, id) => (k.columnas.find((c) => c.id === id) || { tarjetas: [] }).tarjetas;
const titlesOf = (k, id) => col(k, id).map((c) => c.titulo);
const allCards = (k) => [...k.columnas.flatMap((c) => c.tarjetas), ...(k.anteriores || [])];

// ── tables.js: lo movido y la vista del tablero ─────────────────────────────────────────────────────────────────

test('T6 Tables_Movida_MismoResultado — @story-8.342 @ac-5 @ac-10', () => {
  // carga sola, sin office.js: una ayuda que quedó atrás se ve acá y no en el sitio
  const alone = spawnSync(process.execPath, ['-e', `const t = require(${JSON.stringify(TABLES_FILE)}); for (const k of ['buildTables', 'buildBoard', 'filaDelSitio', 'boardView']) if (typeof t[k] !== 'function') { console.error(k); process.exit(3); }`], { encoding: 'utf8' });
  assert.strictEqual(alone.status, 0, alone.stderr);
  const T = TB();
  assert.strictEqual(OFFICE.buildTables, T.buildTables, 'office.js sigue exportando la misma');
  assert.strictEqual(OFFICE.buildBoard, T.buildBoard);
  // sin la opción nueva, el mismo resultado que hoy
  const before = T.buildTables({ kanban: KANBAN_FOR_TABLES, nowMs: NOW });
  assert.deepStrictEqual(T.buildTables({ kanban: KANBAN_FOR_TABLES, nowMs: NOW, porFila: false }), before);
  assert.deepStrictEqual(before.pendientes.filas.map((r) => r.grupo), ['Otros'], 'sin tema ni temas guardados, a «Otros», como siempre');
  // las propiedades del pronóstico siguen en buildBoard, sin enumerar
  const b = T.buildBoard({ pendientes: [{ titulo: 'A', estado: 'curso' }], meta: { pronosticoDesde: '2026-10-01' } }, { now: NOW });
  assert.strictEqual(b.pronosticoDesde, '2026-10-01');
  assert.strictEqual(b.crudas.length, 1);
  assert.ok(!Object.keys(b).includes('crudas'));
});

// el tablero del sitio: siete filas, una línea de «Te toca» y una cola con un alta sin red
const SITE_ROWS = [
  { id: 'T-1', titulo: 'Arreglo A', estado: 'curso', grupo: 'Hoy', quien: 'Ana', pronosticoIso: '2026-10-18T09:00', alta: '2026-10-17' },
  { id: 'T-2', titulo: 'Firma B', estado: 'firma', grupo: 'Hoy', alta: '2026-10-17' },
  { id: 'T-3', titulo: 'Hecho hoy', estado: 'hecho', realIso: '2026-10-18T10:00', alta: '2026-10-17' },
  { id: 'T-4', titulo: 'Hecho antes', estado: 'hecho', realIso: '2026-10-10T10:00', alta: '2026-10-01' },
  { id: 'T-6', titulo: 'Frenos uno', estado: 'sin-empezar', tema: 'Frenos', alta: '2026-10-17' },
  { id: 'T-7', titulo: 'Frenos dos', estado: 'espera', tema: 'Frenos', alta: '2026-10-17' },
  { id: 'T-8', titulo: 'Suelta', estado: 'sin-empezar', alta: '2026-10-17' },
];
function siteView() {
  const T = TB();
  const hora = NOW - HOUR;
  const board = T.buildBoard({ pendientes: SITE_ROWS, meta: { teToca: ['Firmar el plan de X'] } }, { now: NOW, writtenAt: hora, tz: Z });
  return T.boardView({ filas: board.filas, teToca: board.teToca, tocaAviso: [board.tocaAviso], hora, copia: NOW - HOUR / 2, cola: [{ pendiente: 'pendiente-1', fila: { titulo: 'Sin red', estado: 'sin-empezar' } }], nowMs: NOW, tz: Z });
}

test('T5 TableroVista_ArmaFilasTeTocaYTablas — @story-8.342 @ac-5', () => {
  const v = siteView();
  // la de curso sin sesión va a «Sin sesión», y con la hora pasada dice para cuándo estaba
  const a = col(v, 'sinEmpezar').find((c) => c.titulo === 'Arreglo A');
  assert.ok(a, 'la fila en curso, sin sesión');
  assert.deepStrictEqual([a.numero, a.quien, a.hora], ['T-1', 'Ana', 'estaba para dom 09:00']);
  assert.deepStrictEqual(titlesOf(v, 'firma'), ['Firma B']);
  assert.deepStrictEqual(titlesOf(v, 'hechos'), ['Hecho hoy'], 'terminado hoy en la zona del tablero');
  assert.deepStrictEqual(v.anteriores.map((c) => c.titulo), ['Hecho antes']);
  const sinRed = col(v, 'sinEmpezar').find((c) => c.titulo === 'Sin red');
  assert.strictEqual(sinRed && sinRed.numero, 'pendiente-1', 'lo cargado sin red, con su número provisorio');
  assert.deepStrictEqual(v.teToca, ['Firmar el plan de X', 'Firmar: T-2 · Firma B'], 'la fila en firma también');
  // las tablas: la hora es la del tablero; una fila sin tema es su propia fila; con tema, por tema
  assert.strictEqual(v.tablas.hoy.escrito, 'Tablero escrito a las 10:00');
  assert.strictEqual(v.tablas.pendientes.escrito, 'Tablero escrito a las 10:00');
  assert.strictEqual(v.tablas.hechos.escrito, 'Lo terminado antes de hoy', 'la de Hechos conserva su texto');
  assert.deepStrictEqual(v.tablas.hechos.filas.map((r) => r.grupo), ['Hecho antes']);
  const grupos = v.tablas.pendientes.filas.map((r) => r.grupo);
  assert.ok(grupos.includes('Frenos'), grupos.join(' | '));
  assert.strictEqual(v.tablas.pendientes.filas.find((r) => r.grupo === 'Frenos').trabajos.length, 2);
  assert.ok(!grupos.includes('Otros'), `ninguna fila del tablero cae en «Otros»: ${grupos.join(' | ')}`);
  assert.strictEqual(grupos.filter((g) => g !== 'Frenos').length, 3, 'Arreglo A, Suelta y Sin red, una fila cada una');
  assert.match(v.linea, /Tablero escrito a las 10:00/);
  assert.strictEqual(v.copia, 'copia del sitio de 10:30');
});

test('T5b TableroVista_LaZonaDelTablero_NoLaDelProceso — @story-8.342 @ac-5', () => {
  const was = process.env.TZ;
  try {
    process.env.TZ = 'UTC';
    const enUtc = JSON.stringify(siteView());
    process.env.TZ = 'Asia/Tokyo';
    const enTokio = JSON.stringify(siteView());
    assert.strictEqual(enTokio, enUtc, 'la zona del proceso no cambia la vista');
    assert.match(enTokio, /estaba para dom 09:00/);
  } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
});

test('T5c TableroVista_SinTablero_LoDice — @story-8.342 @ac-7', () => {
  const T = TB();
  const sin = T.boardView({ estado: 'sin_tablero', nowMs: NOW, tz: Z });
  assert.deepStrictEqual(sin.columnas.flatMap((c) => c.tarjetas), []);
  assert.match(sin.linea, /el sitio no tiene tablero/);
  const perdido = T.boardView({ estado: 'tablero_perdido', nowMs: NOW, tz: Z });
  assert.match(perdido.linea, /el sitio perdió el tablero: se recupera con `board\.js migrate-to-site --from-copy`/);
  // T-652: un disco ilegible no es un sitio sin tablero
  const ilegible = T.boardView({ estado: 'ilegible', nowMs: NOW, tz: Z });
  assert.deepStrictEqual(ilegible.columnas.flatMap((c) => c.tarjetas), []);
  assert.strictEqual(ilegible.linea, 'el sitio no pudo leer el tablero');
  // sin zona guardada (un estado de antes), la hora va en UTC y lo dice
  const utc = T.boardView({ filas: [], hora: NOW, nowMs: NOW, tz: null, zonaUtc: true });
  assert.match(utc.linea, /Tablero escrito a las 14:00 \(hora UTC\)/);
});

// ── office.js en modo compartido ────────────────────────────────────────────────────────────────────────────────

// una sesión viva (Ana) con su arreglo; el tablero con una fila suya por número, una sin sesión, una que espera su
// pedido, una unida a lo que dejó una sesión cerrada, una terminada otro día y dos líneas de «Te toca»
const BOARD_ROWS = [
  { id: 'T-1', titulo: 'El arreglo de Ana', estado: 'curso', quien: 'Ana', alta: '2026-10-17' },
  { id: 'T-2', titulo: 'Suelta', estado: 'sin-empezar', alta: '2026-10-17' },
  { id: 'T-3', titulo: 'Espera su pedido', estado: 'entrando', pedido: { repo: 'tycon-harness', numero: 100 }, alta: '2026-10-17' },
  { id: 'T-4', titulo: 'Otro nombre', historia: '9.9', estado: 'espera', alta: '2026-10-17' },
  { id: 'T-5', titulo: 'Terminada el lunes', estado: 'hecho', realIso: '2026-10-12T10:00', alta: '2026-10-01' },
];
function sharedOffice({ rows = BOARD_ROWS, meta = { teToca: ['Decidir lo de X', 'Mirar lo de Y'] }, writtenAt = NOW - 600000, compartido = { hora: NOW - 600000 }, pronostico = null } = {}) {
  const board = OFFICE.buildBoard({ pendientes: rows, meta }, { now: NOW, writtenAt });
  return buildOffice({
    wip: wip([{ session: 'Ana', sid: 'a', status: 'busy', extra: { kind: 'loose', text: 'T-1 · el arreglo de Ana' } }], { halfwayItems: [
      { kind: 'run', text: 'Con historia cruzada', sid: 'cccc3333-x', name: 'cccc3333', storyId: '9.9', mark: 'En pausa hasta el 04/11' },
    ] }),
    signatures: [{ id: 'f1', title: 'saltar el pase de 5.2 en el pedido #900' }],
    board,
    openPrs: [{ repoName: 'tycon-harness', number: 100, mark: '#', branch: 'fix/t3', title: 'el pedido de T-3', inQueue: true, waiting: true }],
    nowMs: NOW,
    compartido,
    pronostico,
  }).data;
}

test('T1 Office_Compartido_KanbanSoloSesionesPropias — @story-8.342 @ac-1', () => {
  const data = sharedOffice();
  const numeros = allCards(data.kanban).map((c) => c.numero).filter(Boolean);
  // la tarjeta de la sesión, con su número; la unida a lo que dejó una sesión cerrada de esta máquina, como reclamada
  assert.ok(numeros.includes('T-1'), 'la sesión con su número');
  assert.ok(numeros.includes('T-4'), 'la fila unida a lo que quedó a medio camino se queda en la foto');
  for (const n of ['T-2', 'T-3', 'T-5']) assert.ok(!numeros.includes(n), `${n} es del tablero, no de la foto`);
  assert.ok(!allCards(data.kanban).some((c) => /T-3/.test(c.titulo || '') || /#100/.test(c.quien || '')), 'el pedido de una fila no aparece suelto');
  assert.ok(!data.kanban.anteriores.some((c) => c.titulo === 'Terminada el lunes'), 'lo terminado otro día tampoco viaja');
  assert.deepStrictEqual(Object.keys(data.kanban).filter((k) => k === 'quietas'), []);
  // la vista del tablero trae lo que salió, y no lo reclamado
  const v = data.tableroVista;
  assert.ok(v, 'la vista del tablero');
  const enVista = allCards(v).map((c) => c.numero);
  for (const n of ['T-2', 'T-3', 'T-5']) assert.ok(enVista.includes(n), `${n} en la vista`);
  assert.ok(!enVista.includes('T-4') && !enVista.includes('T-1'), 'lo reclamado no se repite en la vista');
  assert.deepStrictEqual(v.anteriores.map((c) => c.numero), ['T-5']);
});

test('T2 Office_Compartido_TeTocaSinLineasDelTablero — @story-8.342 @ac-2', () => {
  const data = sharedOffice();
  assert.ok(!data.meta.teToca.some((l) => /Decidir lo de X|Mirar lo de Y/.test(l)), data.meta.teToca.join(' | '));
  assert.ok(data.meta.teToca.length >= 1, 'la firma de la máquina sigue');
  assert.deepStrictEqual(data.meta.teNecesita.filter((n) => n.clase === 'tablero').map((n) => n.que), ['Decidir lo de X', 'Mirar lo de Y'], 'lo que necesita del dueño sigue con el tablero');
  assert.deepStrictEqual(data.tableroVista.teToca, ['Decidir lo de X', 'Mirar lo de Y']);
});

test('T3 Office_Compartido_TablasDeLaFoto — @story-8.342 @ac-3', () => {
  const data = sharedOffice();
  const tablas = OFFICE.buildTables({ kanban: data.kanban, nowMs: NOW });
  const said = JSON.stringify(tablas);
  for (const t of ['Suelta', 'Espera su pedido', 'Terminada el lunes']) assert.ok(!said.includes(t), `las tablas de la foto sin «${t}»`);
  assert.ok(JSON.stringify(data.tableroVista.tablas).includes('Suelta'));
});

test('T4 Fields_TableroVista_NoViaja — @story-8.342 @ac-4', () => {
  assert.ok('tableroVista' in F.LOCAL_ONLY, 'decidido: no viaja');
  assert.ok(F.LOCAL_ONLY.tableroVista.length > 20, 'con su motivo');
  const data = sharedOffice();
  const sent = F.pick(data, '/home/nadie');
  assert.ok(!('tableroVista' in sent));
  assert.ok(!JSON.stringify(sent).includes('Suelta'), 'ninguna fila del tablero en lo que viaja');
});

test('T14 Office_Compartido_EscritoLineaYAvisoAparte — @story-8.342 @ac-13', () => {
  // un tablero escrito hace cinco días: dos filas quietas y una línea de «Te toca» vencida
  // (T-1 es de Ana, que lo nombra: no cuenta como quieta)
  const rows = [{ id: 'T-2', titulo: 'Quieta uno', estado: 'sin-empezar', alta: '2026-10-01' }, { id: 'T-3', titulo: 'Quieta dos', estado: 'espera', alta: '2026-10-01' }];
  const pronostico = { linea: 'a este ritmo se vacía el 31/12', puntos: [], semana: { altas: 1, cierres: 2 }, aviso: 'el tablero crece hace 7 fotos' };
  const data = sharedOffice({ rows, meta: { teToca: ['Vieja'] }, writtenAt: NOW - 5 * DAY, compartido: { hora: NOW - 5 * DAY }, pronostico });
  assert.ok(!data.kanban.escrito, 'la foto no dice la hora del tablero');
  assert.doesNotMatch(data.kanban.linea, /Tablero escrito|Pendientes:/);
  assert.strictEqual(data.kanban.pronostico, undefined, 'el pronóstico va una vez, en la vista');
  assert.ok(!(data.meta.tocaAviso || []).some((l) => /tablero|crece/.test(l)), 'el aviso de la foto es sólo de la máquina');
  const v = data.tableroVista;
  assert.strictEqual(v.quietas, 2);
  assert.strictEqual(v.tocaAviso.length, 3, v.tocaAviso.join(' | '));
  assert.ok(v.tocaAviso.some((l) => /venció/.test(l)));
  assert.ok(v.tocaAviso.some((l) => /2 filas sin movimiento/.test(l)));
  assert.ok(v.tocaAviso.includes('el tablero crece hace 7 fotos'));
});

test('T10 TableroVista_PronosticoUnaVez — @story-8.342 @ac-9', () => {
  const pronostico = { linea: 'a este ritmo se vacía el 31/12', puntos: [{ dia: '2026-10-18', tareas: 4 }], semana: { altas: 1, cierres: 2 } };
  const data = sharedOffice({ pronostico });
  assert.strictEqual(data.kanban.pronostico, undefined);
  assert.deepStrictEqual(data.tableroVista.pronostico, pronostico);
  assert.match(data.tableroVista.linea, /Pendientes: a este ritmo se vacía el 31\/12/);
});

test('T11 Office_SinCompartido_ComoHoy — @story-8.342 @ac-10', () => {
  const data = sharedOffice({ compartido: null });
  assert.strictEqual(data.tableroVista, undefined, 'sin modo compartido no hay vista aparte');
  const numeros = allCards(data.kanban).map((c) => c.numero);
  for (const n of ['T-1', 'T-2', 'T-3', 'T-4', 'T-5']) assert.ok(numeros.includes(n), `${n} en el kanban, como hoy`);
  assert.ok(data.meta.teToca.includes('Decidir lo de X'));
});

test('T1b Collect_Compartido_LaLecturaDelTableroLoDice — @story-8.342 @ac-1 @ac-13', async () => {
  const m = toyMachine();
  runMarkerFile(m, 's', '7.3', 'La corrida', BEFORE_PLAN.concat('approve-plan'), { lastTouch: atIso(NOW) });
  sessionWith(m, 's', 'Eva', 'busy');
  const writtenAt = NOW - 600000;
  const board = OFFICE.buildBoard({ pendientes: [{ id: 'T-1', titulo: 'La corrida', historia: '7.3', estado: 'curso' }, { id: 'T-2', titulo: 'Suelta', estado: 'sin-empezar', alta: '2026-10-17' }] }, { now: NOW, writtenAt });
  const opts = { stateDir: m.state, sessionsDir: m.sessions, home: m.root, now: atIso(NOW), siteUrl: async () => ({ code: 3, out: '' }), quietMinutes: async () => ({ code: 3, out: '' }) };
  const shared = await collect({ ...opts, boardRead: () => ({ board, writtenAt, compartido: true, copiaHora: null }) });
  assert.deepStrictEqual(allCards(shared.kanban).map((c) => c.numero).filter(Boolean), ['T-1']);
  assert.ok(!shared.kanban.escrito);
  assert.doesNotMatch(shared.kanban.linea, /Tablero escrito/);
  assert.ok(!JSON.stringify(shared.tablas).includes('Suelta'));
  assert.ok(allCards(shared.tableroVista).some((c) => c.numero === 'T-2'));
  assert.strictEqual(shared.tablero, null, 'lo del tablero no viaja en la foto');
  // sin modo compartido, la misma lectura dibuja todo como hoy
  const local = await collect({ ...opts, boardRead: () => ({ board, writtenAt, compartido: false }) });
  assert.ok(allCards(local.kanban).some((c) => c.numero === 'T-2'));
  assert.match(local.kanban.escrito, /Tablero escrito a las/);
  assert.strictEqual(local.tableroVista, undefined);
});

// ── La página: la oficina local junta la foto y el tablero; en Oficinas, cada oficina lo suyo ─────────────────────

const PAGE_SRC = () => X.PAGE_CODE();
// una función de la página, fuera del navegador
function pageFn(name) {
  const src = PAGE_SRC();
  const at = src.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `la página trae ${name}`);
  const end = src.indexOf('\nfunction ', at + 1);
  return src.slice(at, end < 0 ? undefined : end);
}
const pageConst = (name) => { const line = PAGE_SRC().split('\n').find((l) => l.startsWith(`const ${name}=`)); assert.ok(line, `la página trae ${name}`); return line; };
const conTablero = () => new Function(`${pageConst('numerosDe')}\n${pageConst('TABLA_IDS')}\n${pageFn('cruceDe')}\n${pageFn('conTablero')}\nreturn conTablero;`)();

// la foto local con la tarjeta de una sesión que reclama T-5, y la vista del tablero con T-5 y T-6
function localData() {
  const T = TB();
  const v = T.boardView({ filas: T.buildBoard({ pendientes: [{ id: 'T-5', titulo: 'La de Ana', estado: 'sin-empezar' }, { id: 'T-6', titulo: 'Sin nadie', estado: 'firma' }], meta: { teToca: ['Decidir lo de X'] } }, { now: NOW }).filas, teToca: ['Decidir lo de X'], tocaAviso: ['el tablero: 1 línea venció'], hora: NOW - HOUR, nowMs: NOW });
  const kanban = { columnas: [{ id: 'sinEmpezar', nombre: 'Sin sesión', tarjetas: [] }, { id: 'curso', nombre: 'En curso', tarjetas: [{ titulo: 'La de Ana', numero: 'T-5', quien: 'Ana', hora: '15:00' }] }, { id: 'firma', nombre: 'Tu firma', tarjetas: [{ titulo: 'Firma de la máquina', quien: 'Ana', hora: '' }] }, { id: 'entrando', nombre: 'Esperan entrar', tarjetas: [] }, { id: 'hechos', nombre: 'Terminados hoy', tarjetas: [] }], anteriores: [], medioCamino: [], linea: 'Sale primero: T-5 La de Ana · Ana · 15:00' };
  return { agents: [], kanban, tablas: OFFICE.buildTables({ kanban, nowMs: NOW }), meta: { teToca: ['Firmar lo de Ana'], tocaAviso: 'la máquina avisa algo' }, tableroVista: v };
}

test('T7 Page_Local_SumaElTableroSinRepetir — @story-8.342 @ac-6', () => {
  const d = conTablero()(localData());
  const cards = [...d.kanban.columnas.flatMap((c) => c.tarjetas), ...d.kanban.anteriores];
  assert.strictEqual(cards.filter((c) => c.numero === 'T-5').length, 1, 'T-5 una sola vez: la tarjeta de la sesión');
  assert.strictEqual(cards.find((c) => c.numero === 'T-5').quien, 'Ana');
  assert.deepStrictEqual(d.kanban.columnas.find((c) => c.id === 'firma').tarjetas.map((c) => c.numero || c.titulo), ['Firma de la máquina', 'T-6'], 'T-6 en su columna');
  assert.deepStrictEqual(d.meta.teToca, ['Firmar lo de Ana', 'Decidir lo de X']);
  assert.match(d.meta.tocaAviso, /la máquina avisa algo · el tablero: 1 línea venció/);
  assert.match(d.kanban.linea, /Sale primero: T-5 La de Ana .* · Tablero escrito a las/);
  // las tablas: las filas de las dos, sin repetir lo reclamado, y el cruce contado sobre el kanban entero
  const said = JSON.stringify(d.tablas.hoy.filas) + JSON.stringify(d.tablas.pendientes.filas);
  assert.ok(said.includes('Sin nadie'), 'la fila del tablero en la tabla');
  const trabajos = [...d.tablas.hoy.filas, ...d.tablas.pendientes.filas].flatMap((r) => r.trabajos || []);
  assert.strictEqual(trabajos.filter((w) => w.numero === 'T-5').length, 1, 'la reclamada una vez');
  assert.match(d.tablas.hoy.cruce, /1 en curso · 2 tu firma · 0 esperan entrar · 0 terminados hoy/);
  // sin vista, la foto queda como vino
  const plain = { kanban: { columnas: [] }, meta: { teToca: [] } };
  assert.strictEqual(conTablero()(plain), plain);
});

// ── El sitio: el tablero se arma una vez y va aparte de las oficinas ──────────────────────────────────────────────

const H = require('./lib/site-harness.js');
const SITE_ROOT = path.resolve(H.SITE, '..', '..');
const LV = () => require(path.join(H.SITE, 'live-hub.js'));
// una foto de máquina con la tarjeta de una sesión que reclama T-1
const fotoCon = (numero, titulo = 'La de la sesión') => ({ agents: [{ nombre: 'Sesion Uno', estado: 'trabajando', titulo }], free: [], unreadable: [], kanban: { columnas: [{ id: 'curso', nombre: 'En curso', tarjetas: [{ titulo, numero, quien: 'Sesion Uno', hora: '15:00' }] }] } });
const LEIDO = { estado: 'cargado', raw: { pendientes: [{ id: 'T-1', titulo: 'La de la sesión', estado: 'curso', alta: '2026-10-17' }, { id: 'T-2', titulo: 'Del tablero', estado: 'sin-empezar', alta: '2026-10-17' }], meta: { teToca: ['Decidir lo de X'] } }, hora: NOW - HOUR, zona: Z };

test('T8 LiveHub_Oficinas_UnSoloTablero — @story-8.342 @ac-7', () => {
  const { vistaDelTablero, veElTablero } = LV();
  const v = vistaDelTablero(LEIDO, [fotoCon('T-1')], { nowMs: NOW });
  const numeros = allCards(v).map((c) => c.numero);
  assert.deepStrictEqual(numeros, ['T-2'], 'la reclamada por una oficina no se repite');
  assert.deepStrictEqual(v.teToca, ['Decidir lo de X']);
  assert.match(v.linea, /Tablero escrito a las 10:00/, 'en la zona del último cambio');
  // sin zona guardada, en UTC y dicho
  assert.match(vistaDelTablero({ ...LEIDO, zona: null }, [], { nowMs: NOW }).linea, /13:00 \(hora UTC\)/);
  // sin tablero o perdido: vacío, con su línea
  assert.match(vistaDelTablero({ estado: 'tablero_perdido' }, [], { nowMs: NOW }).linea, /perdió el tablero/);
  // quién lo ve: quien mantiene siempre; una persona sólo con la perilla abierta a todos
  assert.strictEqual(veElTablero({ rol: 'maintainer' }, 'maintainers'), true);
  assert.strictEqual(veElTablero({ rol: 'person' }, 'maintainers'), false);
  assert.strictEqual(veElTablero({ rol: 'person' }, 'everyone'), true);
  assert.strictEqual(veElTablero({ rol: 'none' }, 'everyone'), false);
});

test('T9 LiveHub_FotoVieja_SeDibujaComoHoy — @story-8.342 @ac-8', () => {
  // una máquina sin la historia manda las filas del tablero en su kanban: su foto pasa como hoy, y esas filas cuentan
  // como reclamadas, así el bloque del tablero no las repite
  const vieja = fotoCon('T-2', 'Del tablero');
  const limpia = LV().limpiarFoto(vieja);
  assert.ok(limpia.ok, 'no se descarta');
  assert.strictEqual(limpia.foto.kanban.columnas[0].tarjetas[0].numero, 'T-2');
  const v = LV().vistaDelTablero(LEIDO, [limpia.foto], { nowMs: NOW });
  assert.deepStrictEqual(allCards(v).map((c) => c.numero), ['T-1']);
});

// ── Lo que confirmó el pase adversarial ──────────────────────────────────────────────────────────────────────────

test('T16 Compartido_HechaDeOtroDia_UnaSolaVez — @story-8.342 @ac-7', () => {
  // una fila terminada otro día, cruzada con lo que dejó una sesión cerrada: la máquina no la guarda en su foto (lo de
  // días anteriores no viaja), así que la lleva el tablero, y Oficinas la ve una vez
  const rows = [
    { id: 'T-1', titulo: 'El arreglo de Ana', estado: 'curso', quien: 'Ana', alta: '2026-10-17' },
    { id: 'T-4', titulo: 'Otro nombre', historia: '9.9', estado: 'hecho', realIso: '2026-10-12T10:00', alta: '2026-10-01' },
  ];
  const board = OFFICE.buildBoard({ pendientes: rows, meta: {} }, { now: NOW, writtenAt: NOW - 600000 });
  const data = buildOffice({
    wip: wip([{ session: 'Ana', sid: 'a', status: 'busy', extra: { kind: 'loose', text: 'T-1 · el arreglo de Ana' } }], { halfwayItems: [
      { kind: 'run', text: 'Con historia cruzada', sid: 'cccc3333-x', name: 'cccc3333', storyId: '9.9', mark: 'En pausa hasta el 04/11' },
    ] }),
    signatures: [], board, openPrs: [], nowMs: NOW, compartido: { hora: NOW - 600000 },
  }).data;
  assert.ok(!(data.kanban.anteriores || []).some((c) => c.numero === 'T-4'), 'la foto no la guarda donde no viaja');
  assert.ok(allCards(data.tableroVista).some((c) => c.numero === 'T-4'), 'la lleva la vista del tablero');
  data.tablas = OFFICE.buildTables({ kanban: data.kanban, nowMs: NOW });
  const sent = LV().limpiarFoto(F.pick(data, '/home/nadie')).foto;
  assert.deepStrictEqual(((sent.tablas && sent.tablas.hechos && sent.tablas.hechos.filas) || []).map((f) => f.grupo), [], 'la oficina no la cuenta');
  const v = LV().vistaDelTablero({ estado: 'cargado', raw: { pendientes: rows, meta: {} }, hora: NOW - HOUR, zona: Z }, [sent], { nowMs: NOW });
  assert.deepStrictEqual(allCards(v).filter((c) => c.numero === 'T-4').length, 1, 'el tablero la muestra una vez');
});

test('T17 TableroVista_FilasSinTema_UnaPorFila — @story-8.342 @ac-5', () => {
  // dos filas de la misma historia, o del mismo pedido, sin tema: cada una es su fila de la tabla
  const raw = { pendientes: [
    { id: 'T-1', titulo: 'Uno', estado: 'curso', historia: '8.342' },
    { id: 'T-2', titulo: 'Dos', estado: 'sin-empezar', historia: '8.342' },
    { id: 'T-3', titulo: 'Tres', estado: 'sin-empezar', pedido: { repo: 'arnes', numero: 7 } },
    { id: 'T-4', titulo: 'Cuatro', estado: 'sin-empezar', pedido: { repo: 'arnes', numero: 7 } },
  ] };
  const v = LV().vistaDelTablero({ estado: 'cargado', raw, hora: NOW - HOUR, zona: Z }, [], { nowMs: NOW });
  // T-587: el título va en «Qué tendremos» y no se repite en «Tema»; cada fila lleva su clave, para abrirse por su cuenta
  assert.deepStrictEqual(v.tablas.pendientes.filas.map((f) => f.que).sort(), ['Cuatro', 'Dos', 'Tres', 'Uno']);
  assert.deepStrictEqual([...new Set(v.tablas.pendientes.filas.map((f) => f.grupo))], ['Sin tema']);
  assert.deepStrictEqual(v.tablas.pendientes.filas.map((f) => f.fila).sort(), ['fila:T-1', 'fila:T-2', 'fila:T-3', 'fila:T-4']);
  // una fila sin tema que se llama como el grupo reservado no pasa a ser «otro proyecto»
  const w = LV().vistaDelTablero({ estado: 'cargado', raw: { pendientes: [{ id: 'T-9', titulo: 'Otro proyecto', estado: 'sin-empezar' }] }, hora: NOW - HOUR, zona: Z }, [], { nowMs: NOW });
  assert.strictEqual(w.tablas.pendientes.filas[0].otro, undefined);
});

test('T18 LiveHub_Pronostico_DelSitio — @story-8.342 @ac-9', () => {
  // el sitio arma el pronóstico una vez, con las fotos que guarda del tablero, y va en la vista
  const fotos = {};
  for (let i = 1; i <= 7; i++) fotos[`2026-10-${String(10 + i).padStart(2, '0')}`] = { filas: 20 - i, tareas: 20 - i };
  const raw = { pendientes: [{ id: 'T-1', titulo: 'Uno', estado: 'sin-empezar' }], meta: { pronosticoDesde: '2026-10-01' } };
  const v = LV().vistaDelTablero({ estado: 'cargado', raw, hora: NOW - HOUR, zona: Z, fotos }, [], { nowMs: NOW });
  assert.ok(v.pronostico && v.pronostico.linea, 'trae el pronóstico');
  assert.match(v.linea, /Pendientes: /);
  // sin fotos legibles, lo dice
  const sin = LV().vistaDelTablero({ estado: 'cargado', raw, hora: NOW - HOUR, zona: Z, fotosError: 'EACCES' }, [], { nowMs: NOW });
  assert.match(sin.pronostico.linea, /sin dato/);
});

test('T19 LiveHub_DiscoIlegible_NoPisaElTablero — @story-8.342 @ac-7', async () => {
  // si el disco falla al releer, Oficinas sigue con el último tablero que leyó y no dice que no hay tablero; y una
  // relectura vieja que termina tarde no pisa la nueva
  const { crearCentro } = LV();
  const respuestas = [];
  const tablero = { vista: () => new Promise((r) => respuestas.push(r)), alCambiar: () => {} };
  // unas llaves sin máquinas: el centro sólo las mira al arrancar
  const llaves = { alCambiar: () => {}, recientes: () => [], vista: () => ({ maquinas: [] }) };
  const centro = crearCentro({ cfg: {}, fuentes: {}, llaves, sesionDe: () => null, log: () => {}, repartoMs: 3600000 });
  centro.usarTablero(tablero);
  await new Promise((r) => setImmediate(r));
  respuestas.shift()({ estado: 'cargado', raw: { pendientes: [{ id: 'T-1', titulo: 'Uno', estado: 'sin-empezar' }] }, hora: NOW, zona: Z });
  await new Promise((r) => setImmediate(r));
  const uno = centro.tableroLeido();
  assert.strictEqual(uno.estado, 'cargado');
  centro.releerTablero();
  centro.releerTablero();
  await new Promise((r) => setImmediate(r));
  const [vieja, nueva] = respuestas.splice(0);
  nueva({ estado: 'ilegible', motivo: 'EIO' });
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(centro.tableroLeido(), uno, 'ilegible no pisa el último bueno');
  vieja({ estado: 'sin_tablero' });
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(centro.tableroLeido(), uno, 'la relectura vieja que termina tarde no cuenta');
  await centro.detener();
});

test('T652a LiveHub_PrimeraLecturaIlegible_NoDiceQueNoHayTablero — @T-652', async () => {
  // si la primera lectura del disco falla, Oficinas dice que no pudo leerlo, no que el sitio no tiene tablero
  const { crearCentro, vistaDelTablero } = LV();
  assert.strictEqual(vistaDelTablero({ estado: 'ilegible', motivo: 'EIO' }, [], { nowMs: NOW }).linea, 'el sitio no pudo leer el tablero');
  assert.strictEqual(vistaDelTablero({ estado: 'sin_tablero' }, [], { nowMs: NOW }).linea, 'el sitio no tiene tablero');
  assert.strictEqual(vistaDelTablero(null, [], { nowMs: NOW }).linea, 'el sitio no tiene tablero');
  // y en el centro: la primera lectura ilegible queda como leída (no hay uno bueno que conservar), y la siguiente buena la pisa
  const respuestas = [];
  const tablero = { vista: () => new Promise((r) => respuestas.push(r)), alCambiar: () => {} };
  const llaves = { alCambiar: () => {}, recientes: () => [], vista: () => ({ maquinas: [] }) };
  const centro = crearCentro({ cfg: {}, fuentes: {}, llaves, sesionDe: () => null, log: () => {}, repartoMs: 3600000 });
  centro.usarTablero(tablero);
  await new Promise((r) => setImmediate(r));
  respuestas.shift()({ estado: 'ilegible', motivo: 'EIO' });
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(centro.tableroLeido().estado, 'ilegible');
  centro.releerTablero();
  await new Promise((r) => setImmediate(r));
  respuestas.shift()({ estado: 'cargado', raw: { pendientes: [] }, hora: NOW, zona: Z });
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(centro.tableroLeido().estado, 'cargado');
  await centro.detener();
});

test('T652b Sitio_ElNavegadorDejaDeVerElTablero_RecibeNull — @T-652', async () => {
  // una persona ve el tablero con la perilla abierta a todos; si se cierra con la conexión abierta, le llega `tablero: null`
  const S = require('./lib/office-shared-site.js');
  const h = await S.montar({ visibility: 'everyone', tablero: { raw: { pendientes: LEIDO.raw.pendientes.map(({ alta, ...r }) => r), meta: LEIDO.raw.meta }, hora: Date.now() - HOUR, zona: Z } });
  try {
    const m = await S.maquina(h, 'maquina-a');
    m.ws.send(JSON.stringify({ type: 'foto', data: fotoCon('T-1') }));
    const dev = await S.navegador(h, S.A);
    const ultimo = () => dev.msgs.filter((x) => x.type === 'tablero').pop();
    await S.hasta(() => { const t = ultimo(); return t && t.tablero; }, 3000, 'el tablero para la persona');
    h.fuentes.st.config = { ...h.fuentes.st.config, site: { ...h.fuentes.st.config.site, offices: { visibility: 'maintainers' } } };
    // el reparto mira la perilla cuando algo cambia: una foto nueva de la máquina
    m.ws.send(JSON.stringify({ type: 'foto', data: fotoCon('T-1', 'Otra vez') }));
    await S.hasta(() => { const t = ultimo(); return t && t.tablero === null; }, 3000, 'el tablero vacío');
    assert.ok(dev.cerro === null, 'la conexión sigue abierta');
    dev.ws.close(); m.ws.close();
  } finally { await h.cerrar(); }
});

test('T8b Sitio_ElNavegadorRecibeElTableroAparte — @story-8.342 @ac-7', async () => {
  const S = require('./lib/office-shared-site.js');
  // stable-data: el sitio corre con el reloj real; la hora del tablero, una hora antes, y sin alta: ninguna fila quieta
  const h = await S.montar({ tablero: { raw: { pendientes: LEIDO.raw.pendientes.map(({ alta, ...r }) => r), meta: LEIDO.raw.meta }, hora: Date.now() - HOUR, zona: Z } });
  try {
    const m = await S.maquina(h, 'maquina-a');
    m.ws.send(JSON.stringify({ type: 'foto', data: fotoCon('T-1') }));
    const lead = await S.navegador(h, S.LEAD);
    await S.hasta(() => lead.msgs.some((x) => x.type === 'tablero') && S.oficinas(lead).size === 1, 3000, 'el tablero y la oficina');
    await S.hasta(() => { const t = lead.msgs.filter((x) => x.type === 'tablero').pop(); return t && !allCards(t.tablero).some((c) => c.numero === 'T-1'); }, 3000, 'el tablero sin la reclamada');
    const t = lead.msgs.filter((x) => x.type === 'tablero').pop().tablero;
    assert.deepStrictEqual(allCards(t).map((c) => c.numero), ['T-2']);
    assert.ok(!JSON.stringify(lead.msgs.filter((x) => x.type === 'oficinas')).includes('Del tablero'), 'las oficinas sin las filas del tablero');
    // una persona con la regla de fábrica no lo recibe
    const dev = await S.navegador(h, S.A);
    await S.hasta(() => S.oficinas(dev).size === 1, 3000, 'su oficina');
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(!dev.msgs.some((x) => x.type === 'tablero'), 'una persona no ve el tablero de todos');
    lead.ws.close(); dev.ws.close(); m.ws.close();
  } finally { await h.cerrar(); }
});

test('T12 SiteLink_OficinaSinCambios — @story-8.342 @ac-11', () => {
  // el canal de la máquina no cambia: lo que no es ack, pong ni el desafío cierra con 1008, y la foto tiene su tope de
  // 64 KB (los casos están en office-site-link.test.js, T7 y T3); el tablero no viaja por ese canal
  const src = fs.readFileSync(path.join(SITE_ROOT, 'scripts', 'tools', 'office', 'site-link.js'), 'utf8');
  assert.doesNotMatch(src, /tableroVista|type === 'tablero'/);
  const tests = fs.readFileSync(path.join(__dirname, 'office-site-link.test.js'), 'utf8');
  assert.match(tests, /test\('T7 CanalDeVuelta_Cerrado/);
  assert.match(tests, /test\('T3 Foto_TopeDe64KB/);
});

test('T13 Textos_TableroCompartido_DosIdiomas — @story-8.342 @ac-12', () => {
  const m = /\/\/ idioma: desde\n([\s\S]*?)\/\/ idioma: hasta\n/.exec(PAGE_SRC());
  assert.ok(m, 'el bloque del idioma');
  const { traducir } = new Function('RAIZ', 'SOURCE', 'CON_OFICINAS', 'navigator', `${m[1]}; return { traducir };`)({ lang: 'en', dataset: { source: 'site' } }, 'site', true, { language: 'en-US' });
  const T = TB();
  const sin = T.boardView({ estado: 'sin_tablero', nowMs: NOW }).linea;
  const perdido = T.boardView({ estado: 'tablero_perdido', nowMs: NOW }).linea;
  const ilegible = T.boardView({ estado: 'ilegible', nowMs: NOW }).linea;
  const utc = T.boardView({ filas: [], hora: NOW, nowMs: NOW, zonaUtc: true, copia: NOW }).linea;
  const textos = ['El tablero del equipo', 'Nada por ahora en el tablero.', sin, perdido, ilegible, ...utc.split(' · ')];
  for (const es of textos) {
    const en = traducir(es);
    assert.notStrictEqual(en, es, `«${es}» sin inglés`);
    assert.doesNotMatch(en, /[áéíóúñ]|tablero|sitio|hora|copia/i, `«${en}» todavía en castellano`);
  }
  // los textos del bloque nuevo de la página también tienen su inglés
  const html = fs.readFileSync(path.join(path.dirname(X.OFFICE), 'office', 'page.html'), 'utf8');
  assert.match(html, />El tablero del equipo</);
});

test('T15 Page_Sala3D_TeToca — @story-8.342 @ac-14', () => {
  // la oficina local junta todo al recibir los datos: la sala y el panel cuentan la unión
  assert.match(pageFn('setData'), /conTablero\(/, 'setData junta la foto y el tablero');
  assert.strictEqual(conTablero()(localData()).meta.teToca.length, 2);
  // en Oficinas, cada sala lee la foto de su máquina, que no trae el tablero: cuenta sólo lo suyo
  const sala = pageFn('arrancarOficinas');
  assert.match(sala, /meta:\(\)=>foto\(\)\.meta\|\|null/);
  assert.doesNotMatch(sala.slice(sala.indexOf('function crearSala('), sala.indexOf('function pintarDetalle(')), /conTablero/);
  // el tablero llega en su propio mensaje y se dibuja una vez, en su bloque, con las mismas tablas y el mismo kanban
  assert.match(sala, /m\.type==="tablero"\)\{pintarTableroCompartido\(m\.tablero\)/);
  const pinta = pageFn('pintarTableroCompartido');
  assert.match(pinta, /renderTablas\.destino="tableroTablas";renderBoard\.destino="tableroKanban"/);
  assert.match(pinta, /finally\{DATA=datos;renderTablas\.destino=renderBoard\.destino=null;\}/);
  const html = fs.readFileSync(path.join(path.dirname(X.OFFICE), 'office', 'page.html'), 'utf8');
  for (const id of ['tableroCompartido', 'tableroLinea', 'tableroAviso', 'tableroToca', 'tableroTablas', 'tableroKanban']) assert.match(html, new RegExp(`id="${id}"`));
});

test('T648 Oficinas_PendientesVacioDeUnaOficina_NoContradiceAlTablero — @T-648', () => {
  // en Oficinas, la tabla «Pendientes» de una oficina cuenta sólo lo suyo; si está vacía y el tablero del equipo se ve
  // arriba con sus filas y su «Pendientes: N», no dice «No hay pendientes»: dice dónde están
  const pagina = (conOficinas) => new Function('CON_OFICINAS', `var tableroCargado=false;\n${pageFn('marcarTablero')}\n${pageFn('vacioDe')}\nreturn { marcarTablero, vacioDe };`)(conOficinas);
  const t = 'No hay pendientes';
  const aviso = 'Ninguno en esta oficina: los del equipo están en «El tablero del equipo», arriba.';
  const sitio = pagina(true);
  assert.strictEqual(sitio.vacioDe('pendientes', t, null), 'No hay pendientes', 'sin tablero todavía, como siempre');
  // llega el tablero con filas: cambia, la tabla se redibuja y nombra el tablero
  assert.strictEqual(sitio.marcarTablero({ columnas: [], tablas: {} }), true);
  assert.strictEqual(sitio.vacioDe('pendientes', t, null), aviso);
  assert.strictEqual(sitio.marcarTablero({ columnas: [], tablas: {} }), false, 'el mismo estado no redibuja');
  // el bloque del tablero, dibujado con las mismas tablas, conserva su texto; «Hoy» también
  assert.strictEqual(sitio.vacioDe('pendientes', t, 'tableroTablas'), 'No hay pendientes');
  assert.strictEqual(sitio.vacioDe('hoy', undefined, null), 'Nada');
  // el sitio sin tablero, que lo perdió o no lo pudo leer: el bloque se ve con su línea, pero no tiene a dónde mandar
  for (const estado of ['sin_tablero', 'tablero_perdido', 'ilegible']) {
    sitio.marcarTablero({ columnas: [] });
    assert.strictEqual(sitio.marcarTablero({ estado, columnas: [] }), true, `${estado} redibuja`);
    assert.strictEqual(sitio.vacioDe('pendientes', t, null), 'No hay pendientes', estado);
  }
  // una persona que deja de ver el tablero
  sitio.marcarTablero({ columnas: [] });
  assert.strictEqual(sitio.marcarTablero(null), true);
  assert.strictEqual(sitio.vacioDe('pendientes', t, null), 'No hay pendientes');
  // la oficina local no cambia nunca
  const local = pagina(false);
  assert.strictEqual(local.marcarTablero({ columnas: [] }), false);
  assert.strictEqual(local.vacioDe('pendientes', t, null), 'No hay pendientes');
  // la página usa los dos al dibujar, y el texto nuevo tiene su inglés
  assert.match(pageFn('pintarTableroCompartido'), /if\(marcarTablero\(V\)\)renderTablas\(\)/);
  assert.match(pageFn('renderTablas'), /vacioDe\(k,t\.vacio,renderTablas\.destino\)/);
  const m = /\/\/ idioma: desde\n([\s\S]*?)\/\/ idioma: hasta\n/.exec(PAGE_SRC());
  const { traducir } = new Function('RAIZ', 'SOURCE', 'CON_OFICINAS', 'navigator', `${m[1]}; return { traducir };`)({ lang: 'en', dataset: { source: 'site' } }, 'site', true, { language: 'en-US' });
  assert.doesNotMatch(traducir(aviso), /[áéíóúñ]|oficina|tablero/i);
});

test('T651 Compartido_UnaSesionConVariasFilasDeSuHistoria_LasReclamaTodas — @T-651', () => {
  // una sesión viva que hace la historia 8.342 junta sus dos filas: su tarjeta lleva los dos números, el sitio no repite
  // ninguna en «Sin sesión», y la búsqueda por número encuentra la tarjeta con cualquiera de los dos
  const rows = [
    { id: 'T-7', titulo: 'Primera de la historia', historia: '8.342', estado: 'sin-empezar', alta: '2026-10-17' },
    { id: 'T-8', titulo: 'Segunda de la historia', historia: '8.342', estado: 'espera', alta: '2026-10-17' },
    { id: 'T-9', titulo: 'Otra', estado: 'sin-empezar', alta: '2026-10-17' },
  ];
  const board = OFFICE.buildBoard({ pendientes: rows, meta: {} }, { now: NOW, writtenAt: NOW - 600000 });
  const data = buildOffice({
    wip: wip([{ session: 'Pepa', sid: 's-pepa', status: 'busy', work: '8.342 · Tres', extra: { kind: 'pipeline', title: 'Tres', storyId: '8.342', current: 'implement' } }]),
    signatures: [], board, openPrs: [], nowMs: NOW, compartido: { hora: NOW - 600000 },
  }).data;
  const suya = allCards(data.kanban).filter((c) => c.quien === 'Pepa');
  assert.deepStrictEqual(suya.map((c) => c.numero), ['T-7 · T-8'], 'una tarjeta, con los dos números');
  assert.deepStrictEqual(allCards(data.tableroVista).map((c) => c.numero), ['T-9'], 'la oficina local no las repite');
  // el sitio: ninguna de las dos sale en el tablero del equipo
  data.tablas = OFFICE.buildTables({ kanban: data.kanban, nowMs: NOW });
  const sent = LV().limpiarFoto(F.pick(data, '/home/nadie')).foto;
  const v = LV().vistaDelTablero({ estado: 'cargado', raw: { pendientes: rows, meta: {} }, hora: NOW - HOUR, zona: Z }, [sent], { nowMs: NOW });
  assert.deepStrictEqual(allCards(v).map((c) => c.numero), ['T-9']);
  // «¿cómo va la T-7?» y la T-8: las dos dan con la tarjeta de la sesión
  for (const n of ['T-7', 'T-8']) assert.strictEqual(OFFICE.findTask(data, n).card, suya[0], `${n} da con la tarjeta`);
  assert.strictEqual(OFFICE.findTask(data, 'T-78').code, 1, 'T-7 no es T-78');
  // la página separa igual que la máquina y el sitio
  const T = TB();
  const numerosDe = new Function(`${pageConst('numerosDe')}\nreturn numerosDe;`)();
  for (const n of ['T-7 · T-8', 'T-9', 'sin número', 'T-7 · sin número · T-8', ' T-7 ·  T-8 ', '', undefined, 7]) assert.deepStrictEqual(numerosDe(n), T.cardNumbers(n), `«${n}»`);
  // «¿cómo va la T-8?» en la página: abre la tarjeta que la lleva, la marca y la busca por palabra en el kanban
  const busqueda = (data) => {
    const abiertas = [];
    const pedidos = [];
    const doc = { getElementById: (id) => (id === 'buscarAviso' ? { textContent: '' } : null), querySelector: (q) => { pedidos.push(q); return null; }, querySelectorAll: () => [], activeElement: null };
    const buscar = new Function('document', 'DATA', 'abrirTarjeta', 'guardarVista', 'pintarVista', `${pageConst('numerosDe')}\nvar numeroMarcado="",vista="";\n${pageFn('numeroBuscado')}\n${pageFn('buscarTarea')}\nreturn (t)=>{buscarTarea(t);return numeroMarcado;};`)(doc, data, (i) => abiertas.push(i), () => {}, () => {});
    return { buscar, abiertas, pedidos };
  };
  const enLaPagina = busqueda({ kanban: { columnas: [{ tarjetas: [{ titulo: 'Tres', numero: 'T-7 · T-8' }, { titulo: 'Otra', numero: 'T-9' }] }], anteriores: [{ titulo: 'Vieja', numero: 'T-3 · T-4' }] } });
  assert.strictEqual(enLaPagina.buscar('8'), 'T-8');
  assert.strictEqual(enLaPagina.abiertas.pop().titulo, 'Tres');
  assert.deepStrictEqual(enLaPagina.pedidos, ['#boardBody [data-numero~="T-8"]']);
  assert.strictEqual(enLaPagina.buscar('T-9'), 'T-9');
  assert.strictEqual(enLaPagina.abiertas.pop().titulo, 'Otra');
  enLaPagina.buscar('T-4');
  assert.strictEqual(enLaPagina.abiertas.pop().titulo, 'Vieja', 'una terminada otro día, por cualquiera de sus números');
  enLaPagina.buscar('T-78');
  assert.strictEqual(enLaPagina.abiertas.length, 0, 'T-7 no es T-78');
  // la oficina local junta el tablero sin repetir las dos
  const local = conTablero()({ agents: [], kanban: { columnas: [{ id: 'curso', nombre: 'En curso', tarjetas: [{ titulo: 'Tres', numero: 'T-7 · T-8', quien: 'Pepa' }] }], anteriores: [] }, tablas: {}, meta: {}, tableroVista: { columnas: [{ id: 'sinEmpezar', tarjetas: [{ titulo: 'Primera', numero: 'T-7' }, { titulo: 'Segunda', numero: 'T-8' }] }], anteriores: [] } });
  assert.deepStrictEqual(local.kanban.columnas.flatMap((c) => c.tarjetas).map((c) => c.numero), ['T-7 · T-8']);
  // los ayudantes: no repiten un número, y uno vacío arranca la lista
  assert.strictEqual(T.addCardNumber('T-7 · T-8', 'T-7'), 'T-7 · T-8');
  assert.strictEqual(T.addCardNumber('T-7', 'T-8'), 'T-7 · T-8');
  assert.strictEqual(T.addCardNumber(undefined, 'T-7'), 'T-7');
  assert.deepStrictEqual(T.cardNumbers(undefined), []);
});

// ── T-587: el tablero del equipo, a pedido ──────────────────────────────────────────────────────────────────────────

test('T587a Oficinas_TableroEnUnaLinea_NoSeAbreSolo — @T-587', () => {
  // la línea de resumen: cuántos te tocan y cuántos trabajos hay hoy y pendientes; lo que te toca la destaca
  const code = pageFn('lineaTablero');
  const trabajos = PAGE_SRC().match(/const trabajosDe=[^\n]*/)[0];
  const linea = new Function(`${trabajos};${code};return lineaTablero;`)();
  const V = { teToca: ['Firmar el plan de X'], tablas: {
    hoy: { filas: [{ grupo: 'Frenos', trabajos: [{ titulo: 'A' }, { titulo: 'B' }] }, { grupo: 'Sin tema', trabajos: [] }] },
    pendientes: { filas: [{ grupo: 'Sin tema', trabajos: [{ titulo: 'C' }] }] },
  } };
  assert.deepStrictEqual(linea(V), { texto: 'El tablero del equipo · Te toca: 1 · Hoy: 3 · Pendientes: 1', pide: true });
  assert.deepStrictEqual(linea({ teToca: [], linea: 'el sitio no tiene tablero' }), { texto: 'El tablero del equipo: el sitio no tiene tablero', pide: false });
  // el bloque arranca cerrado y no se abre solo aunque algo te toque: lo primero que se ve son las oficinas
  const pinta = pageFn('pintarResumenTablero');
  assert.match(PAGE_SRC(), /let tableroAbierto=false;/);
  assert.doesNotMatch(pinta, /tableroAbierto=(?:true|r\.pide)/, 'lo que te toca no lo abre');
  assert.match(pinta, /cuerpo\.hidden=!tableroAbierto/);
  assert.match(pageFn('pintarTableroCompartido'), /pintarResumenTablero\(V\)/);
  const html = fs.readFileSync(path.join(path.dirname(X.OFFICE), 'office', 'page.html'), 'utf8');
  assert.match(html, /<button type="button" class="resumen-linea" id="tableroResumen" aria-expanded="false" aria-controls="tableroCuerpo"><\/button>/);
  assert.match(html, /<div id="tableroCuerpo" hidden>[\s\S]*id="tableroTablas"[\s\S]*id="tableroKanban"[\s\S]*<\/div>\s*<\/section>/, 'Te toca, las tablas y el kanban, adentro del bloque plegado');
  assert.ok(html.indexOf('id="tableroCompartido"') < html.indexOf('id="offices"'), 'la línea va arriba de las oficinas');
});

test('T587b Oficinas_TablasEnUnaLinea_NoSeSalenDeLaPantalla — @T-587', () => {
  // las tres columnas con ancho fijo y cada celda en una línea: una fila larga no empuja la tabla a la derecha
  const html = fs.readFileSync(path.join(path.dirname(X.OFFICE), 'office', 'page.html'), 'utf8');
  assert.match(html, /\.tablas table\{min-width:0;width:100%;table-layout:fixed;margin-top:6px\}/);
  assert.match(html, /\.tablas td\{white-space:nowrap;overflow:hidden;text-overflow:ellipsis\}/);
  assert.match(html, /\.tablas tr\[data-abierta="1"\] td,\.tablas \.temaTrabajos td\{white-space:normal;overflow:visible\}/);
  assert.doesNotMatch(html, /\.tablas table\{min-width:520px/, 'sin el ancho mínimo que la sacaba de la pantalla');
  assert.doesNotMatch(html, /\.tablas td:first-child\{white-space:nowrap\}/, 'sin el tema que no se cortaba');
});

// ── «Te toca» sale de las filas en firma, y el tablero agrupa por los temas guardados ─────────────────────────────────
// Una fila del tablero en «firma» espera al dueño: aparece en «Te toca» con su número y su título, en el sitio y en la
// oficina local, sin que la coordinadora la copie a mano en meta.teToca. Una línea de meta.teToca que ya la nombra por su
// número no se repite. Las filas del tablero se agrupan por el tema que eligió el modelo, que la oficina guarda y manda
// con su foto (sólo por número, historia o pedido): el sitio, sin modelo, lo usa. El `tema` de la fila gana.
// 🔴 Falla con: «Te toca» sólo de meta.teToca, una firma repetida o tapada por otro número que la contiene, las filas
// del tablero sin clasificar o sin los temas guardados, o un título del tablero que viaja como clave.

const FIRMAS = [
  { id: 'T-2', titulo: 'Firma B', estado: 'firma', alta: '2026-10-17' },
  { id: 'T-3', titulo: 'Firma C', estado: 'firma', alta: '2026-10-17' },
  { id: 'T-31', titulo: 'Firma nombrada', estado: 'firma', alta: '2026-10-17' },
  { id: 'T-4', titulo: 'En curso', estado: 'curso', alta: '2026-10-17' },
];

test('TT1 TeToca_LasFilasEnFirma_SeSuman', () => {
  const T = TB();
  const board = T.buildBoard({ pendientes: FIRMAS, meta: { teToca: ['Firmar el plan de X', 'T-31: firmar ya'] } }, { now: NOW, writtenAt: NOW - HOUR, tz: Z });
  assert.deepStrictEqual(board.teToca, ['Firmar el plan de X', 'T-31: firmar ya', 'Firmar: T-2 · Firma B', 'Firmar: T-3 · Firma C']);
  const sola = ['Firmar: T-2 · Firma B', 'Firmar: T-3 · Firma C', 'Firmar: T-31 · Firma nombrada'];
  // una línea la nombra por su número entre signos, barras o al final; un número que lo contiene no la nombra, y los
  // signos de una línea no arman nada
  const conLinea = (l) => T.buildBoard({ pendientes: FIRMAS, meta: { teToca: [l] } }, { now: NOW, writtenAt: NOW - HOUR, tz: Z }).teToca;
  assert.deepStrictEqual(conLinea('Firmá (T-3) ya'), ['Firmá (T-3) ya', 'Firmar: T-2 · Firma B', 'Firmar: T-31 · Firma nombrada']);
  assert.deepStrictEqual(conLinea('ver\\T-3\\'), ['ver\\T-3\\', 'Firmar: T-2 · Firma B', 'Firmar: T-31 · Firma nombrada']);
  assert.deepStrictEqual(conLinea('T-311 y T-3x [.*+?]'), ['T-311 y T-3x [.*+?]', ...sola]);
  assert.deepStrictEqual(T.buildBoard({ pendientes: FIRMAS }, { now: NOW, writtenAt: NOW - HOUR, tz: Z }).teToca, sola, 'sin meta.teToca');
  // el sitio: «Te toca» y su cuenta en la línea del tablero salen de la misma lista
  const v = LV().vistaDelTablero({ estado: 'cargado', raw: { pendientes: FIRMAS }, hora: NOW - HOUR, zona: Z }, [], { nowMs: NOW });
  assert.deepStrictEqual(v.teToca, sola);
  // la fila en firma que reclama una oficina la dice esa oficina: el tablero no la cuenta otra vez
  assert.deepStrictEqual(LV().vistaDelTablero({ estado: 'cargado', raw: { pendientes: FIRMAS }, hora: NOW - HOUR, zona: Z }, [fotoCon('T-2', 'Firma B')], { nowMs: NOW }).teToca, sola.slice(1));
  // la oficina local, con el tablero en el sitio y sin él: una vez cada una
  const rows = [...BOARD_ROWS, { id: 'T-9', titulo: 'Espera la firma', estado: 'firma', alta: '2026-10-17' }];
  const veces = (lista, linea) => lista.filter((l) => l === linea).length;
  assert.strictEqual(veces(sharedOffice({ rows }).tableroVista.teToca, 'Firmar: T-9 · Espera la firma'), 1);
  const local = sharedOffice({ rows, compartido: null });
  assert.strictEqual(veces(local.meta.teToca, 'Firmar: T-9 · Espera la firma'), 1);
  // «Te necesita» la cuenta una vez, como firma
  assert.strictEqual(local.meta.teNecesita.filter((n) => /Espera la firma/.test(n.que)).length, 1, JSON.stringify(local.meta.teNecesita));
});

test('TT1b TeToca_LaFilaDeUnaSesion_LaDiceLaSesion', () => {
  // T-1 la hace Ana (va en su tarjeta): su fila en firma no suma otra línea. T-8 la esperaba una sesión que ya no está:
  // el kanban la pasa a «Sin sesión» y no le toca al dueño
  const rows = BOARD_ROWS.map((r) => (r.id === 'T-1' ? { ...r, estado: 'firma' } : r)).concat({ id: 'T-8', titulo: 'De una que se fue', estado: 'firma', quien: 'Zorzal', alta: '2026-10-17' });
  for (const compartido of [undefined, null]) {
    const data = sharedOffice({ rows, compartido });
    const toca = [...data.meta.teToca, ...((data.tableroVista && data.tableroVista.teToca) || [])];
    assert.ok(!toca.some((l) => /T-1 ·|T-8 ·/.test(l)), toca.join(' | '));
  }
});

test('TT1c TeToca_FilaUnidaAUnaSesionCerrada_LaDiceLaFoto', () => {
  // T-4 (historia 9.9) queda unida a lo que dejó una sesión cerrada: con el tablero en el sitio, la foto la reclama y la
  // dice su «Te toca»; el tablero no. Sin compartir, la dice la oficina una vez
  const rows = BOARD_ROWS.map((r) => (r.id === 'T-4' ? { ...r, estado: 'firma' } : r));
  const linea = 'Firmar: T-4 · Otro nombre';
  const shared = sharedOffice({ rows });
  assert.strictEqual(shared.meta.teToca.filter((l) => l === linea).length, 1, shared.meta.teToca.join(' | '));
  assert.ok(!shared.tableroVista.teToca.includes(linea));
  const local = sharedOffice({ rows, compartido: null });
  assert.strictEqual(local.meta.teToca.filter((l) => l === linea).length, 1, local.meta.teToca.join(' | '));
});

test('TT2 Temas_ElSitioUsaLosQueMandanLasOficinas', () => {
  const raw = { pendientes: [
    { id: 'T-1', titulo: 'Uno', estado: 'sin-empezar', alta: '2026-10-17' },
    { id: 'T-2', titulo: 'Dos', estado: 'sin-empezar', historia: '8.342', alta: '2026-10-17' },
    { id: 'T-3', titulo: 'Tres', estado: 'sin-empezar', tema: 'Manual', alta: '2026-10-17' },
    { id: 'T-4', titulo: 'Cuatro', estado: 'sin-empezar', alta: '2026-10-17' },
  ] };
  const foto = { ...fotoCon('T-99'), temasTablero: { 'tarea:t-1': 'Frenos', 'historia:8.342': 'Frenos', 'tarea:t-3': 'Otro' } };
  const limpia = LV().limpiarFoto(foto);
  assert.ok(limpia.ok);
  assert.deepStrictEqual(limpia.foto.temasTablero, foto.temasTablero, 'los temas viajan con la foto');
  const v = LV().vistaDelTablero({ estado: 'cargado', raw, hora: NOW - HOUR, zona: Z }, [limpia.foto], { nowMs: NOW });
  const filas = v.tablas.pendientes.filas;
  assert.strictEqual((filas.find((f) => f.grupo === 'Frenos') || { trabajos: [] }).trabajos.length, 2, filas.map((f) => f.grupo).join(' | '));
  assert.ok(filas.some((f) => f.grupo === 'Manual'), 'el tema de la fila gana sobre el de la foto');
  assert.deepStrictEqual(filas.filter((f) => f.grupo === 'Sin tema').map((f) => f.que), ['Cuatro'], 'sin tema, sólo la que nadie clasificó');
});

test('TT3 Temas_LaOficinaLocal_ClasificaYMandaLosDelTablero', async () => {
  const m = toyMachine();
  const writtenAt = NOW - 600000;
  const TOPICS = require(path.join(path.dirname(X.OFFICE), 'office', 'topics.js'));
  TOPICS.saveTopics(m.state, { 'tarea:t-2': 'Frenos', 'tarea:t-3': 'Frenos', 'titulo:sin numero': 'Frenos' }, NOW);
  const board = OFFICE.buildBoard({ pendientes: [
    { id: 'T-2', titulo: 'Suelta', estado: 'sin-empezar', alta: '2026-10-17' },
    { id: 'T-3', titulo: 'Otra suelta', estado: 'espera', alta: '2026-10-17' },
    { id: 'T-4', titulo: 'Nueva sin tema', estado: 'sin-empezar', alta: '2026-10-17' },
    { titulo: 'Sin numero', estado: 'sin-empezar', alta: '2026-10-17' },
  ] }, { now: NOW, writtenAt });
  const data = await collect({ envelopes: X.createEnvelopes(), stateDir: m.state, sessionsDir: m.sessions, home: m.root, now: atIso(NOW), siteUrl: async () => ({ code: 3, out: '' }), quietMinutes: async () => ({ code: 3, out: '' }), boardRead: () => ({ board, writtenAt, compartido: true, copiaHora: null }) });
  const filas = data.tableroVista.tablas.pendientes.filas;
  // en la oficina local agrupa también la fila sin número, por su título
  assert.strictEqual((filas.find((f) => f.grupo === 'Frenos') || { trabajos: [] }).trabajos.length, 3, filas.map((f) => f.grupo).join(' | '));
  // las tablas de la foto siguen con su hora
  assert.match(data.tablas.hoy.escrito, /\d\d:\d\d/, data.tablas.hoy.escrito);
  assert.doesNotMatch(JSON.stringify(data.tablas), /NaN/);
  // la fila nueva del tablero queda para clasificar
  assert.ok(TOPICS.readPending(m.state).some((w) => w.clave === 'tarea:t-4'), JSON.stringify(TOPICS.readPending(m.state)));
  // viajan los temas de las filas del tablero, por número, y nunca un título
  const sent = F.pick(data, m.root);
  assert.deepStrictEqual(sent.temasTablero, { 'tarea:t-2': 'Frenos', 'tarea:t-3': 'Frenos' });
  assert.ok(!JSON.stringify(sent).includes('Suelta'), 'ninguna fila del tablero en lo que viaja');
});
