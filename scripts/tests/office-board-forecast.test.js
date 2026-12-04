'use strict';
// office-board-forecast.test.js — what the board keeps so a forecast of what is left can be made: the day each row was
// added, how many tasks a grouped card holds, and one photo per day of how many are left (T-134).
// Nothing reads the real HOME: every case gets its own toy state folder.
// stable-data: every date comes in by argument.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const board = require(path.join(__dirname, '..', 'tools', 'office', 'board.js'));

const NOW = new Date(2026, 10, 21, 10, 40).getTime();
const DAY = 24 * 3600 * 1000;

function stateDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'board-forecast-'));
  fs.mkdirSync(path.join(dir, 'coordination'), { recursive: true });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const readRows = (sdir) => JSON.parse(fs.readFileSync(path.join(sdir, 'coordination', 'tablero.json'), 'utf8')).pendientes;
const readPhotos = (sdir) => JSON.parse(fs.readFileSync(board.paths(sdir).photos, 'utf8'));
const row = (titulo, more = {}) => ({ titulo, estado: 'espera', grupo: 'Hoy', ...more });
const byTitle = (rows, t) => rows.find((r) => r.titulo === t);

test('T1 Add_WritesTheDayItWasAdded — una fila nueva lleva su fecha de alta, y set no la cambia', (t) => {
  const sdir = stateDir(t);
  assert.strictEqual(board.add(sdir, ['titulo=Nueva', 'estado=espera'], { now: NOW }).code, 0);
  assert.strictEqual(byTitle(readRows(sdir), 'Nueva').alta, '2026-11-21');
  const id = byTitle(readRows(sdir), 'Nueva').id;
  assert.strictEqual(board.set(sdir, id, ['nota=algo'], { now: NOW + 3 * DAY }).code, 0);
  assert.strictEqual(byTitle(readRows(sdir), 'Nueva').alta, '2026-11-21', 'la fecha de alta no se mueve');
});

test('T2 OldRows_TakeTheDateOfTheirNote — una fila vieja sin fecha toma la de su nota; sin fecha en la nota, queda sin', (t) => {
  const sdir = stateDir(t);
  const r = board.save(sdir, { pendientes: [row('Con fecha', { nota: 'Decisión del dueño 10/11 20:05: para la semana próxima.' }), row('Sin fecha', { nota: 'falta medir' }),
    row('Del año pasado', { nota: 'pedido del 28/12' }), row('Con alta', { alta: '2026-11-01', nota: 'del 15/11' })] }, { now: NOW });
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  const rows = readRows(sdir);
  assert.strictEqual(byTitle(rows, 'Con fecha').alta, '2026-11-10');
  assert.strictEqual(byTitle(rows, 'Sin fecha').alta, undefined, 'no se inventa una fecha');
  assert.strictEqual(byTitle(rows, 'Del año pasado').alta, '2025-12-28', 'una fecha que caería en el futuro es del año anterior');
  assert.strictEqual(byTitle(rows, 'Con alta').alta, '2026-11-01', 'la que ya tiene fecha la conserva');
});

// Pase adversarial (21/11): la primera fecha que no existe cortaba la búsqueda, y una fecha con su año se salteaba.
test('T8 OldRows_SkipImpossibleDates_AndReadTheYear — una fecha que no existe no corta la búsqueda; dd/mm/aaaa vale con su año', (t) => {
  const sdir = stateDir(t);
  const r = board.save(sdir, { pendientes: [row('Fracción', { nota: 'chance 50/50, pedida el 18/11' }), row('Imposible', { nota: '31/11 no existe, alta 12/11' }),
    row('Con año', { nota: 'creada 10/11/2026; revisar 20/11' }), row('Año corto', { nota: 'del 3/10/25' }), row('Año futuro', { nota: 'para el 1/12/2026' })] }, { now: NOW });
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  const rows = readRows(sdir);
  assert.strictEqual(byTitle(rows, 'Fracción').alta, '2026-11-18');
  assert.strictEqual(byTitle(rows, 'Imposible').alta, '2026-11-12');
  assert.strictEqual(byTitle(rows, 'Con año').alta, '2026-11-10');
  assert.strictEqual(byTitle(rows, 'Año corto').alta, '2025-10-03');
  assert.strictEqual(byTitle(rows, 'Año futuro').alta, undefined, 'una fecha con año que todavía no llegó no es su alta');
});

// Pase adversarial (21/11): con el cambio de hora a medianoche (America/Santiago), ese día no tenía 00:00 y se rechazaba.
test('T9 Alta_DayWithoutMidnight_IsAValidDay — un día sin medianoche por el cambio de hora sigue siendo un día', () => {
  const { spawnSync } = require('child_process');
  const code = `const b=require(${JSON.stringify(path.join(__dirname, '..', 'tools', 'office', 'board.js'))});`
    + 'console.log(JSON.stringify(b.rowProblems([{titulo:"x",estado:"espera",alta:"2026-09-06"}],{ultimo:0})))';
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', env: { ...process.env, TZ: 'America/Santiago' } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout), []);
});

test('T3 Alta_BadForm_NotSaved — una fecha de alta que no existe no se guarda', (t) => {
  const sdir = stateDir(t);
  const r = board.save(sdir, { pendientes: [row('Mala', { alta: '2026-02-30' })] }, { now: NOW });
  assert.strictEqual(r.code, 2);
  assert.match(r.lines.join('\n'), /alta/);
});

test('T4 GroupedCard_CountsEachLineOfItsNote — una tarjeta agrupada cuenta un pendiente por renglón de su nota', () => {
  assert.strictEqual(board.taskCount(row('Una')), 1);
  assert.strictEqual(board.taskCount(row('Vacía', { nota: '  \n ' })), 1);
  assert.strictEqual(board.taskCount(row('Tres', { nota: '- el aviso\n- la prueba\n\n- el texto' })), 3);
  assert.strictEqual(board.taskCount(row('Hecha', { estado: 'hecho', realIso: '2026-11-20T10:00', nota: 'a\nb' })), 0, 'una hecha no queda');
});

test('T5 EachWrite_KeepsTodaysPhoto — cada guardado deja la foto del día con cuántas filas y tareas quedan; otro día, otra foto', (t) => {
  const sdir = stateDir(t);
  board.save(sdir, { pendientes: [row('A', { nota: 'x\ny' }), row('B'), row('C', { estado: 'hecho', realIso: '2026-11-21T09:00' })] }, { now: NOW });
  assert.deepStrictEqual(readPhotos(sdir)['2026-11-21'], { filas: 2, tareas: 3, hora: '2026-11-21T10:40' });
  const b = byTitle(readRows(sdir), 'B').id;
  board.close(sdir, b, { now: NOW + 60 * 1000 });
  assert.strictEqual(readPhotos(sdir)['2026-11-21'].tareas, 2, 'la del día queda con lo último');
  board.add(sdir, ['titulo=D', 'estado=espera'], { now: NOW + DAY });
  const photos = readPhotos(sdir);
  assert.deepStrictEqual(Object.keys(photos).sort(), ['2026-11-21', '2026-11-22']);
  assert.strictEqual(photos['2026-11-22'].tareas, 3);
});

test('T6 Photo_WithoutChanges_TakenByTheOffice — sin cambios en el tablero, la foto del día sale igual (la pide la oficina)', (t) => {
  const sdir = stateDir(t);
  board.save(sdir, { pendientes: [row('A'), row('B')] }, { now: NOW });
  const r = board.photo(sdir, { now: NOW + 2 * DAY });
  assert.strictEqual(r.written, true);
  assert.strictEqual(readPhotos(sdir)['2026-11-23'].filas, 2);
  assert.strictEqual(board.photo(sdir, { now: NOW + 2 * DAY + 60000 }).written, false, 'la misma cuenta el mismo día no se reescribe');
});

test('T7 Photo_UnreadableBoard_NotTaken — con el tablero ilegible no deja una foto en cero', (t) => {
  const sdir = stateDir(t);
  fs.writeFileSync(path.join(sdir, 'coordination', 'tablero.json'), '{ roto');
  const r = board.photo(sdir, { now: NOW });
  assert.strictEqual(r.written, false);
  assert.ok(r.aviso, 'dice por qué');
  assert.ok(!fs.existsSync(board.paths(sdir).photos));
});

// ── El pronóstico (historia 8.339): la cuenta, sin disco ─────────────────────────────────────────────────────────────

const { forecast } = require(path.join(__dirname, '..', 'tools', 'office', 'forecast.js'));

// la mañana del 20/12/2026: las series de abajo terminan antes, así la foto de hoy no se mezcla
const FNOW = new Date(2026, 11, 20, 9, 0).getTime();
const dayOf = (t) => `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
// una foto por día desde `start` (AAAA-MM-DD), con estos pendientes; `skip` saltea esos índices (días sin foto)
function series(start, values, { skip = [] } = {}) {
  const [y, m, d] = start.split('-').map(Number);
  const out = {};
  values.forEach((tareas, i) => {
    if (skip.includes(i)) return;
    const day = dayOf(new Date(y, m - 1, d + i, 12, 0));
    out[day] = { filas: tareas, tareas, hora: `${day}T12:00` };
  });
  return out;
}
const down2 = () => series('2026-12-01', [60, 58, 56, 54, 52, 50, 48, 46, 44, 42]);

test('T10 Forecast_Falling_SaysWhenItEmpties — baja 2 por día: se vacía 21 días después del último @story-8.339 @ac-1', () => {
  const f = forecast({ fotos: down2(), now: FNOW });
  assert.strictEqual(f.estado, 'baja');
  assert.strictEqual(f.ritmoSemana, 14);
  assert.strictEqual(f.vaciaEl, '2026-12-31');
  assert.strictEqual(f.linea, 'a este ritmo se vacía el 31/12');
  assert.strictEqual(f.dias, 10);
});

test('T11 Forecast_Rising_SaysPerWeek — sube 2 por día: crece 14 por semana @story-8.339 @ac-2', () => {
  const f = forecast({ fotos: series('2026-12-05', [40, 42, 44, 46, 48, 50, 52, 54]), now: FNOW });
  assert.strictEqual(f.estado, 'crece');
  assert.strictEqual(f.ritmoSemana, 14);
  assert.strictEqual(f.vaciaEl, null);
  assert.strictEqual(f.linea, 'crece 14 por semana');
});

test('T12 Forecast_FewerThanSeven_NoData — con 5 días, sin dato y cuántos hay @story-8.339 @ac-3', () => {
  const f = forecast({ fotos: series('2026-12-10', [9, 8, 7, 6, 5]), now: FNOW });
  assert.strictEqual(f.estado, 'sin-dato');
  assert.strictEqual(f.linea, 'sin dato: 5 de 7 días');
  assert.strictEqual(f.ritmoSemana, null);
  assert.strictEqual(f.vaciaEl, null);
  assert.strictEqual(f.puntos.length, 5, 'los puntos que hay se dibujan igual');
});

test('T13 Forecast_Flat_AndFarDate_SayStable — menos de 1 por semana es estable; una fecha lejana dice el ritmo sin fecha @story-8.339 @ac-4', () => {
  const flat = forecast({ fotos: series('2026-12-01', [30, 30, 31, 30, 30, 31, 30, 30]), now: FNOW });
  assert.strictEqual(flat.estado, 'estable');
  assert.strictEqual(flat.linea, 'estable');
  // 40 pendientes que bajan 1 por semana (de a uno cada 7 fotos): se vaciaría en más de 90 días
  const slow = series('2026-12-06', [40, 40, 40, 40, 40, 40, 40, 39, 39, 39, 39, 39, 39, 39].map((v, i) => 40 - i / 7).map(Math.round));
  const s = forecast({ fotos: slow, now: FNOW });
  assert.strictEqual(s.estado, 'baja');
  assert.strictEqual(s.ritmoSemana, 1);
  assert.strictEqual(s.vaciaEl, null);
  assert.strictEqual(s.linea, 'baja 1 por semana');
});

test('T14 Forecast_Window_FromStartAndLastFourteen — entran las fotos desde la fecha de arranque y sólo las 14 últimas; los huecos no se rellenan @story-8.339 @ac-5', () => {
  const fotos = series('2026-11-25', Array.from({ length: 22 }, (_, i) => 100 - i), { skip: [10, 11] });
  const days = Object.keys(fotos).sort();
  assert.strictEqual(days.length, 20);
  const f = forecast({ fotos, desde: days[3], now: FNOW });
  assert.strictEqual(f.dias, 14, 'las 14 últimas con foto');
  assert.deepStrictEqual(f.puntos.map((p) => p.dia), days.slice(-14));
  // con la fecha de arranque cerca del final, quedan menos de 7
  const tarde = forecast({ fotos, desde: days[15], now: FNOW });
  assert.strictEqual(tarde.estado, 'sin-dato');
  assert.strictEqual(tarde.linea, 'sin dato: 5 de 7 días');
  // un día sin foto no es un día sin cambios: la recta usa la fecha real, y la serie baja 1 por día
  const huecos = forecast({ fotos: series('2026-12-01', [50, 49, 48, 47, 46, 45, 44, 43, 42, 41], { skip: [3, 4] }), now: FNOW });
  assert.strictEqual(huecos.dias, 8);
  assert.strictEqual(huecos.ritmoSemana, 7);
});

test('T15 Forecast_ExternalWaits_CountedApart — sólo las filas en espera con fecha en «termina» @story-8.339 @ac-6', () => {
  const rows = [
    { titulo: 'a', estado: 'espera', termina: 'antes del 7/12' },
    { titulo: 'b', estado: 'espera', termina: '10/12/2026' },
    { titulo: 'c', estado: 'espera', termina: '2026-12-15' },
    { titulo: 'd', estado: 'espera', termina: 'cuando conteste' },
    { titulo: 'e', estado: 'curso', termina: '12/12' },
    { titulo: 'f', estado: 'espera', termina: '45/99' },
  ];
  const f = forecast({ fotos: down2(), rows, now: FNOW });
  assert.strictEqual(f.esperanFecha, 3);
  assert.strictEqual(f.linea, 'a este ritmo se vacía el 31/12 · 3 esperan una fecha de afuera');
  const one = forecast({ fotos: down2(), rows: rows.slice(0, 1), now: FNOW });
  assert.strictEqual(one.linea, 'a este ritmo se vacía el 31/12 · 1 espera una fecha de afuera');
  const none = forecast({ fotos: down2(), rows: rows.slice(3), now: FNOW });
  assert.strictEqual(none.esperanFecha, 0);
  assert.strictEqual(none.linea, 'a este ritmo se vacía el 31/12');
});

test('T20 Notice_GrowingSevenDays_ComesAndGoes — 7 subidas seguidas traen el aviso; 6, o una baja al final, no @story-8.339 @ac-11', () => {
  const up7 = forecast({ fotos: series('2026-12-01', [30, 31, 32, 33, 34, 35, 36, 37]), now: FNOW });
  assert.strictEqual(up7.aviso, 'el tablero crece hace 7 días seguidos');
  assert.strictEqual(forecast({ fotos: series('2026-12-01', [30, 31, 32, 33, 34, 35, 36]), now: FNOW }).aviso, null);
  assert.strictEqual(forecast({ fotos: series('2026-12-01', [30, 31, 32, 33, 34, 35, 36, 37, 36]), now: FNOW }).aviso, null);
  assert.strictEqual(forecast({ fotos: series('2026-12-01', [30, 31, 32, 33, 34, 35, 36, 37, 38]), now: FNOW }).aviso, 'el tablero crece hace 8 días seguidos');
  // se cuentan fotos, no días corridos: un hueco no corta la racha
  const gap = forecast({ fotos: series('2026-12-01', [30, 31, 32, 33, 34, 35, 36, 37, 38], { skip: [4] }), now: FNOW });
  assert.strictEqual(gap.aviso, 'el tablero crece hace 7 días seguidos');
  // las de antes de la fecha de arranque no cuentan
  assert.strictEqual(forecast({ fotos: series('2026-12-01', [30, 31, 32, 33, 34, 35, 36, 37]), desde: '2026-12-02', now: FNOW }).aviso, null);
});

test('T21 Forecast_SiteShapedPhotos_SameResult — las fotos con la forma del sitio dan lo mismo; en modo compartido, la línea dice de dónde son @story-8.339 @ac-12', () => {
  const disco = down2();
  // la forma de SITE_DATA_DIR/board/tablero-fotos.json (8.340): el mismo mapa por día, leído del JSON del sitio
  const sitio = JSON.parse(JSON.stringify(disco));
  assert.deepStrictEqual(forecast({ fotos: sitio, now: FNOW }), forecast({ fotos: disco, now: FNOW }));
  const comp = forecast({ fotos: disco, now: FNOW, origen: 'maquina-en-compartido' });
  assert.strictEqual(comp.linea, 'a este ritmo se vacía el 31/12 · con las fotos de esta máquina');
});

test('T23 Forecast_UnreadablePhotos_NoDataWithReason — sin fotos legibles, sin dato con su motivo; una foto rota se saltea y se cuenta @story-8.339 @ac-14', () => {
  const roto = forecast({ error: 'no pude leer las fotos del tablero (rota)', now: FNOW });
  assert.strictEqual(roto.estado, 'sin-dato');
  assert.strictEqual(roto.linea, 'sin dato: no pude leer las fotos del tablero');
  assert.strictEqual(roto.motivo, 'no pude leer las fotos del tablero (rota)');
  const fotos = down2();
  fotos['2026-12-03'] = { filas: 1, tareas: -1, hora: 'x' };
  fotos['2026-12-04'] = { filas: 1, tareas: 2.5, hora: 'x' };
  fotos['2026-12-05'] = { filas: 1, tareas: 3, altas: 'dos', hora: 'x' };
  fotos['no-es-dia'] = { filas: 1, tareas: 3 };
  const f = forecast({ fotos, now: FNOW });
  assert.strictEqual(f.saltadas, 4);
  assert.strictEqual(f.dias, 7);
  assert.ok(f.linea.endsWith(' · 4 fotos rotas no cuentan'), f.linea);
  assert.strictEqual(forecast({ fotos: 'no es un mapa', now: FNOW }).estado, 'sin-dato');
});

test('T24 Forecast_BadStartDate_CountsAllAndSaysIt — una fecha de arranque que no existe: cuenta todas y lo dice @story-8.339 @ac-15', () => {
  const f = forecast({ fotos: down2(), desde: '2026-13-01', now: FNOW });
  assert.strictEqual(f.dias, 10);
  assert.strictEqual(f.linea, 'a este ritmo se vacía el 31/12 · la fecha de arranque del pronóstico no vale: cuento todo');
  assert.strictEqual(forecast({ fotos: down2(), desde: '2026-02-30', now: FNOW }).dias, 10);
});

test('Forecast_TodayFromTheBoardNow — la cuenta de ahora reemplaza la foto de hoy, y las altas y los cierres de la semana se suman @story-8.339 @ac-7 @ac-10', () => {
  const fotos = series('2026-12-11', [60, 58, 56, 54, 52, 50, 48, 46, 44, 99]);
  fotos['2026-12-18'] = { ...fotos['2026-12-18'], altas: 2, cierres: 3 };
  fotos['2026-12-10'] = { filas: 1, tareas: 62, altas: 9, cierres: 9, hora: 'x' };
  const f = forecast({ fotos, hoy: { filas: 42, tareas: 42, altas: 1, cierres: 0 }, now: FNOW });
  assert.strictEqual(f.puntos.at(-1).dia, '2026-12-20');
  assert.strictEqual(f.puntos.at(-1).tareas, 42);
  assert.strictEqual(f.estado, 'baja');
  assert.deepStrictEqual(f.semana, { altas: 3, cierres: 3 }, 'los últimos 7 días, contando hoy');
  assert.strictEqual(forecast({ fotos: down2(), now: FNOW }).semana, null, 'sin fotos con altas y cierres, no se inventan');
});

// ── El pronóstico en la página: el panel Pendientes y la pared ───────────────────────────────────────────────────────

const fx = require(path.join(__dirname, 'lib', 'office-fixtures.js'));

const withForecast = (data, f) => ({ ...data, kanban: { ...data.kanban, pronostico: f } });

test('T19 WallPanel_DrawsTheCurveAndTheLine — el detalle trae un punto por día, la línea y la semana; con «sin dato», los puntos que hay @story-8.339 @ac-10', () => {
  const nine = { ...series('2026-12-01', [60, 58, 56, 54, 52, 50, 48, 46, 44]) };
  nine['2026-12-09'] = { ...nine['2026-12-09'], altas: 2, cierres: 4 };
  const f9 = forecast({ fotos: nine, now: FNOW });
  const panel = fx.openWallPanel(withForecast(fx.firmaOffice(), f9));
  const box = fx.all(panel, (n) => n.className === 'pronostico')[0];
  assert.ok(box, 'el panel trae el pronóstico');
  assert.strictEqual(fx.all(box, (n) => n.tag === 'circle').length, 9, 'un punto por día con foto');
  assert.ok(fx.textOf(box).includes(f9.linea), fx.textOf(box));
  assert.ok(fx.textOf(box).includes('Esta semana: 2 altas · 4 cierres'), fx.textOf(box));
  const f4 = forecast({ fotos: series('2026-12-01', [9, 8, 7, 6]), now: FNOW });
  const four = fx.all(fx.openWallPanel(withForecast(fx.firmaOffice(), f4)), (n) => n.className === 'pronostico')[0];
  assert.strictEqual(fx.all(four, (n) => n.tag === 'circle').length, 4);
  assert.ok(fx.textOf(four).includes('sin dato: 4 de 7 días'));
  assert.ok(!fx.textOf(four).includes('Esta semana'), 'sin altas ni cierres, no se dicen');
  // sin pronóstico (una oficina vieja, o el sitio sin el dato), el panel queda como estaba
  assert.strictEqual(fx.all(fx.openWallPanel(fx.firmaOffice()), (n) => n.className === 'pronostico').length, 0);
});

test('T27 Guide_SaysHowTheForecastIsRead — la guía de coordinación, en los dos idiomas, dice qué significa cada línea y cuándo dice «sin dato» @story-8.339 @ac-9 @ac-10', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', 'guides', f), 'utf8');
  const section = (text, title) => { const i = text.indexOf(`### ${title}`); assert.ok(i >= 0, `falta «${title}»`); const j = text.indexOf('\n#', i + 4); return text.slice(i, j < 0 ? undefined : j); };
  const es = section(read('coordination.md'), 'El pronóstico de pendientes');
  for (const said of ['a este ritmo se vacía el', 'crece N por semana', 'baja N por semana', 'estable', 'sin dato: N de 7 días', 'esperan una fecha de afuera', 'con las fotos de esta máquina', 'board.js set-meta pronosticoDesde', 'el tablero crece hace N días seguidos']) {
    assert.ok(es.includes(said), `la guía no dice «${said}»`);
  }
  const en = section(read('coordination.en.md'), 'The forecast of what is left');
  for (const said of ['a este ritmo se vacía el', 'crece N por semana', 'sin dato: N de 7 días', 'board.js set-meta pronosticoDesde', 'el tablero crece hace N días seguidos']) {
    assert.ok(en.includes(said), `the guide does not say «${said}»`);
  }
});

test('T25 Counters_UnchangedByTheForecast — con el pronóstico, los números de las columnas y de la pared no cambian (T-418) @story-8.339 @ac-16', () => {
  const plain = fx.firmaOffice();
  const fore = withForecast(plain, forecast({ fotos: down2(), now: FNOW }));
  assert.deepStrictEqual(fx.wallTexts(fore), fx.wallTexts(plain), 'la pared dice lo mismo');
  const counts = (d) => fx.all(fx.openWallPanel(d), (n) => n.className === 'cnt').map(fx.textOf);
  assert.deepStrictEqual(counts(fore), counts(plain), 'los contadores del detalle, iguales');
});
