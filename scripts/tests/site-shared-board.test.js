'use strict';
/*
 * site-shared-board.test.js — el tablero de la oficina guardado en el sitio y su puerta, /live/board (historia 8.340).
 *
 * Dos niveles: el tablero del sitio solo (scripts/site/shared-board.js), con una carpeta temporal como SITE_DATA_DIR, y
 * el sitio real en memoria con su centro de máquinas, para la firma, los topes y el despliegue. La clave de la máquina
 * es la real de scripts/tools/office/site-link.js.
 *
 * T1 SharedBoard_Add_NumeroDelSitio                T2 SharedBoard_DosALaVez_EnFila
 * T3 SharedBoard_Candado_NoTrabaElSitio            T4 SharedBoard_Historia_PersonaYMaquinaDeLaClave
 * T5 SharedBoard_UnaPersonaDosMaquinas             T6 SharedBoard_SaveConBaseVieja_NoEscribe
 * T7 SharedBoard_DiscoFalla_NoMedioEscrito         T8 SharedBoard_SinDisco_NoOfrece
 * T9 SharedBoard_TableroPerdido_NoArrancaVacio     T10 RowShape_ClaveDesconocida_Rechaza
 * T11 SharedBoard_ReglaRota_NoEscribe              T12 SharedBoard_Sync_AnotaLaMaquina
 * T13 SharedBoard_Sync_AusenciaSoloDeLaPropia      T14 Board_SyncLocal_SinMaquina
 * T15 SharedBoard_Choque_NoPisa                    T16 SharedBoard_Due_Choque
 * T17 SharedBoard_PedidoRepetido_NoDuplica         T18 LiveBoard_FirmaInvalida_SinDatos
 * T19 LiveBoard_FirmaRepetida_Rechaza              T20 LiveBoard_Limitador_PorClaveYDireccion
 * T21 Deploy_LiveBoard_SinCandado                  T22 SiteTexts_Tablero_DosIdiomas
 * T23 SharedBoard_FotoDelDia_YPhotos               T24 NoRegresion_BoardLocalYCanalDeLaOficina
 * T25 SharedBoard_Sync_CuerpoValidado              T26 SharedBoard_Read_YSinTablero
 * T27 SharedBoard_ZonaDeLaMaquina_NoLaDelSitio      T28 Imagen_ReglasDelTableroSinLaMaquina
 * T29 LiveBoard_FirmaNoCanonica_Rechaza             T30 SharedBoard_FirmasVistas_SePodanEnMarcha
 * T31 SharedBoard_Pedidos_ConTopePorClave           T32 SharedBoard_Sync_HoraFueraDeRango
 * T33 SharedBoard_DiscoDeHistoriaYFirmas_NoCallan   T34 SharedBoard_Sync_TipoNoTexto
 * T2097 LiveBoard_Archivos_LaOtraMaquinaVeQuienLosTiene (la misma puerta firmada, sin pasar por el tablero)
 *
 * stable-data: las horas entran por `ahora` fijo; la zona va en cada pedido.
 */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { arrancarEmisor } = require('./lib/fake-oidc.js');
const H = require('./lib/site-harness.js');

const ROOT = path.resolve(H.SITE, '..', '..');
const F = require(path.join(ROOT, 'scripts', 'tools', 'office', 'fields.js'));
const SL = require(path.join(ROOT, 'scripts', 'tools', 'office', 'site-link.js'));
const B = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
const SB = require(path.join(H.SITE, 'shared-board.js'));
const { crearSitio, RUTAS_SIN_SESION } = require(path.join(H.SITE, 'server.js'));
const { crearLlaves } = require(path.join(H.SITE, 'machine-keys.js'));
const { TOPES } = require(path.join(H.SITE, 'live-hub.js'));
const access = require(path.join(H.SITE, 'access.js'));
const { t: texto } = require(path.join(H.SITE, 'texts.js'));

const ZONA = 'America/Argentina/Buenos_Aires';
// 4/12/2026 a las 10:00 de Buenos Aires (UTC-3)
const AHORA = Date.UTC(2026, 11, 4, 13, 0);
const A = 'dev.a@acme.example';
const B_ = 'dev.b@acme.example';
const LEAD = 'lead@acme.example';
const QUIEN_A = { persona: A, maquina: 'maquina-a', huella: 'a'.repeat(64) };
const QUIEN_A2 = { persona: A, maquina: 'maquina-a2', huella: 'c'.repeat(64) };
const QUIEN_B = { persona: B_, maquina: 'maquina-b', huella: 'b'.repeat(64) };

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
let serie = 0;
const id = () => `p-${++serie}`;
const leer = (dir, f) => JSON.parse(fs.readFileSync(path.join(dir, 'board', f), 'utf8'));
const historia = (dir) => fs.readFileSync(path.join(dir, 'board', 'historia.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const fila = (dir, n) => leer(dir, 'tablero.json').pendientes.find((r) => r.id === n);

/** Un tablero ya cargado en el disco del sitio: sus filas, su contador y la constancia de que hubo tablero. */
function sembrar(dir, filas = [], { ultimo = null, meta = null } = {}) {
  const b = path.join(dir, 'board');
  fs.mkdirSync(b, { recursive: true });
  const max = ultimo != null ? ultimo : filas.reduce((n, r) => Math.max(n, Number(String(r.id || 'T-0').slice(2))), 0);
  fs.writeFileSync(path.join(b, 'tablero.json'), `${JSON.stringify({ pendientes: filas, ...(meta ? { meta } : {}) }, null, 2)}\n`);
  fs.writeFileSync(path.join(b, 'tablero-numeros.json'), JSON.stringify({ ultimo: max, dados: Object.fromEntries(filas.map((r) => [r.id, r.titulo])) }));
  fs.writeFileSync(path.join(b, 'estado.json'), JSON.stringify({ hubo: true, ultimo: max, hora: AHORA - 60000 }));
}
const F1 = { id: 'T-1', titulo: 'Una tarea', estado: 'curso', grupo: 'Hoy', alta: '2026-12-01' };
const F2 = { id: 'T-2', titulo: 'Otra tarea', estado: 'sin-empezar', grupo: 'Esta semana', alta: '2026-12-01' };

function tablero(dir, opciones = {}) {
  return SB.crearTableroCompartido({ dataDir: dir, ahora: () => AHORA, log: () => {}, ...opciones });
}
const pide = (tb, cuerpo, quien = QUIEN_A) => tb.atender({ zona: ZONA, pedido: id(), ...cuerpo }, quien);

// ── El tablero en el disco del sitio ─────────────────────────────────────────────────────────────────────────────

test('T1 SharedBoard_Add_NumeroDelSitio @story-8.340 @ac-1', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [F1, F2]);
  const tb = tablero(dir);
  const r = await pide(tb, { comando: 'add', campos: { estado: 'sin-empezar', titulo:'Nueva' } });
  assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
  assert.strictEqual(r.cuerpo.id, 'T-3');
  assert.strictEqual(fila(dir, 'T-3').titulo, 'Nueva');
  assert.strictEqual(leer(dir, 'tablero-numeros.json').ultimo, 3);
  // sacada y vuelta a cargar con el mismo título: un número nuevo, no el de la sacada
  assert.strictEqual((await pide(tb, { comando: 'drop', id: 'T-3', motivo: 'de prueba' })).status, 200);
  const otra = await pide(tb, { comando: 'add', campos: { estado: 'sin-empezar', titulo:'Nueva' } });
  assert.strictEqual(otra.cuerpo.id, 'T-4', 'el sitio no recupera números por título');
  assert.strictEqual(leer(dir, 'estado.json').ultimo, 4);
});

test('T2 SharedBoard_DosALaVez_EnFila @story-8.340 @ac-2', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [F1]);
  const tb = tablero(dir);
  const [a, b] = await Promise.all([pide(tb, { comando: 'add', campos: { estado: 'sin-empezar', titulo:'Uno' } }), pide(tb, { comando: 'add', campos: { estado: 'sin-empezar', titulo:'Dos' } })]);
  assert.deepStrictEqual([a.cuerpo.id, b.cuerpo.id], ['T-2', 'T-3']);
  const [s1, s2] = await Promise.all([
    pide(tb, { comando: 'set', id: 'T-1', campos: { nota: 'primera' } }),
    pide(tb, { comando: 'set', id: 'T-1', campos: { nota: 'segunda' } }),
  ]);
  assert.strictEqual(s1.status, 200);
  assert.strictEqual(s2.status, 200);
  assert.strictEqual(fila(dir, 'T-1').nota, 'segunda');
  const sets = historia(dir).filter((h) => h.comando === 'set');
  assert.deepStrictEqual(sets.map((h) => h.campos.nota[1]), ['primera', 'segunda'], 'los dos en la historia, en orden');
});

test('T3 SharedBoard_Candado_NoTrabaElSitio @story-8.340 @ac-2', async () => {
  const fuente = fs.readFileSync(path.join(H.SITE, 'shared-board.js'), 'utf8');
  assert.doesNotMatch(fuente, /Atomics\.wait|withLock|Sync\(/, 'en el tablero del sitio no hay espera sincrónica');
  const h = await montar({ tableroOpciones: { fsp: lento(400) } });
  try {
    sembrar(h.dir, [F1]);
    const k = h.maquinaAprobada('maquina-a');
    const cambio = h.board(k, { comando: 'add', campos: { estado: 'sin-empezar', titulo:'Tarda' } });
    await pausa(50);
    const t0 = Date.now();
    const vida = await h.pedir('/livez');
    const tardo = Date.now() - t0;
    assert.strictEqual(vida.status, 200);
    assert.ok(tardo < 300, `la otra ruta contesta mientras el cambio escribe (${tardo} ms)`);
    assert.strictEqual((await cambio).status, 200);
  } finally { await h.cerrar(); }
});

test('T4 SharedBoard_Historia_PersonaYMaquinaDeLaClave @story-8.340 @ac-3', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [F1]);
  const tb = tablero(dir);
  await pide(tb, { comando: 'set', id: 'T-1', campos: { nota: 'algo' }, maquina: 'otra-inventada', persona: 'x@y' });
  const [h] = historia(dir);
  assert.strictEqual(h.persona, A);
  assert.strictEqual(h.maquina, 'maquina-a');
  assert.strictEqual(h.comando, 'set');
  assert.strictEqual(h.fila, 'T-1');
  assert.deepStrictEqual(h.campos.nota, [null, 'algo']);
  assert.strictEqual(h.zona, ZONA);
  assert.ok(h.hora);
});

test('T5 SharedBoard_UnaPersonaDosMaquinas @story-8.340 @ac-4', async () => {
  const dir = tmp('tb-');
  sembrar(dir, []);
  const tb = tablero(dir);
  const r = await pide(tb, { comando: 'add', campos: { estado: 'sin-empezar', titulo:'De A' } }, QUIEN_A);
  await pide(tb, { comando: 'close', id: r.cuerpo.id }, QUIEN_A2);
  assert.strictEqual(fila(dir, r.cuerpo.id).estado, 'hecho');
  const hs = historia(dir);
  assert.deepStrictEqual(hs.map((h) => [h.persona, h.maquina]), [[A, 'maquina-a'], [A, 'maquina-a2']]);
});

test('T6 SharedBoard_SaveConBaseVieja_NoEscribe @story-8.340 @ac-5', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [F1, F2], { meta: { teToca: ['Firmar algo'] } });
  const tb = tablero(dir);
  const leido = (await pide(tb, { comando: 'read' })).cuerpo;
  await pide(tb, { comando: 'add', campos: { estado: 'sin-empezar', titulo:'Otra sesión' } }, QUIEN_B);
  const viejo = await pide(tb, { comando: 'save', tablero: { pendientes: [F1, { ...F2, nota: 'mía' }], meta: { base: leido.base } } });
  assert.strictEqual(viejo.status, 409);
  assert.strictEqual(viejo.cuerpo.codigo, 'base_vieja');
  assert.ok(viejo.cuerpo.cambiaron.includes('T-3'), 'nombra la fila que cambió');
  assert.strictEqual(fila(dir, 'T-2').nota, undefined);
  // un pedido anotado no cambia la base; un meta.pedidos del cuerpo no pisa el del sitio
  const fresco = (await pide(tb, { comando: 'read' })).cuerpo;
  await pide(tb, { comando: 'due', accion: 'drop', linea: 'zzzzzz' });
  const pedidosAntes = leer(dir, 'tablero.json').meta.pedidos;
  const ok = await pide(tb, { comando: 'save', tablero: { pendientes: fresco.filas.map((r) => (r.id === 'T-2' ? { ...r, nota: 'mía' } : r)), meta: { base: fresco.base, teToca: fresco.teToca, pedidos: { inventado: {} } } } });
  assert.strictEqual(ok.status, 200, JSON.stringify(ok.cuerpo));
  assert.strictEqual(fila(dir, 'T-2').nota, 'mía');
  const pedidos = leer(dir, 'tablero.json').meta.pedidos;
  assert.ok(!('inventado' in pedidos));
  for (const k of Object.keys(pedidosAntes)) assert.ok(k in pedidos, 'los pedidos del sitio siguen');
  assert.ok(fs.readdirSync(path.join(dir, 'board', 'board-backups')).length >= 1, 'copió antes de reemplazar');
});

test('T7 SharedBoard_DiscoFalla_NoMedioEscrito @story-8.340 @ac-6', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [F1]);
  const antes = fs.readFileSync(path.join(dir, 'board', 'tablero.json'), 'utf8');
  const fsp = { ...fs.promises, rename: async (a, b) => { if (b.endsWith('tablero.json')) throw Object.assign(new Error('lleno'), { code: 'ENOSPC' }); return fs.promises.rename(a, b); } };
  const tb = tablero(dir, { fsp });
  const r = await pide(tb, { comando: 'set', id: 'T-1', campos: { nota: 'no entra' } });
  assert.strictEqual(r.cuerpo.codigo, 'disco');
  assert.match(r.cuerpo.motivo, /ENOSPC/);
  assert.notStrictEqual(r.cuerpo.codigo, 'regla');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'board', 'tablero.json'), 'utf8'), antes, 'el tablero quedó como estaba');
  assert.strictEqual(leer(dir, 'tablero-numeros.json').ultimo, 1, 'el contador volvió');
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'board')).filter((f) => f.endsWith('.tmp')), []);
});

test('T8 SharedBoard_SinDisco_NoOfrece @story-8.340 @ac-7', async () => {
  const tb = SB.crearTableroCompartido({ dataDir: null, ahora: () => AHORA, log: () => {} });
  const r = await pide(tb, { comando: 'read' });
  assert.strictEqual(r.cuerpo.codigo, 'sin_disco');
  assert.match(r.cuerpo.motivo, /el sitio no tiene disco: no guarda el tablero/);
  assert.strictEqual((await pide(tb, { comando: 'add', campos: { estado: 'sin-empezar', titulo:'x' } })).cuerpo.codigo, 'sin_disco');
});

test('T9 SharedBoard_TableroPerdido_NoArrancaVacio @story-8.340 @ac-8', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [F1]);
  fs.unlinkSync(path.join(dir, 'board', 'tablero.json'));
  const tb = tablero(dir);
  const r = await pide(tb, { comando: 'read' });
  assert.strictEqual(r.cuerpo.codigo, 'tablero_perdido');
  assert.match(r.cuerpo.motivo, /el tablero no está en el disco/);
  assert.strictEqual((await pide(tb, { comando: 'add', campos: { estado: 'sin-empezar', titulo:'x' } })).cuerpo.codigo, 'tablero_perdido');
  assert.ok(!fs.existsSync(path.join(dir, 'board', 'tablero.json')), 'no arrancó uno vacío');
});

// ── La forma de una fila ────────────────────────────────────────────────────────────────────────────────────────────

test('T10 RowShape_ClaveDesconocida_Rechaza @story-8.340 @ac-9', async () => {
  const malas = [
    { id: 'T-1', titulo: 'x', estado: 'curso', ejecutar: 'rm' },
    { id: 'T-2', titulo: { a: 1 }, estado: 'curso' },
    { id: 'T-3', titulo: 'y'.repeat(3000), estado: 'curso' },
    { id: 'T-4', titulo: 'z', estado: 'curso', ultimoHecho: { clave: 'k', at: '2026-12-04T10:00', otra: 1 } },
  ];
  for (const m of malas) assert.ok(B.rowShape(m).length > 0, `rechaza ${JSON.stringify(m).slice(0, 60)}`);
  assert.deepStrictEqual(B.rowShape({ ...F1, ultimoHecho: { clave: 'k', at: '2026-12-04T10:00', maquina: 'm' } }), []);
  // rowProblems sobre las mismas filas da lo de hoy: la clave inventada no es una regla suya
  assert.deepStrictEqual(B.rowProblems([malas[0]], { ultimo: 4 }), []);
  const dir = tmp('tb-');
  sembrar(dir, [{ ...F1, ultimoHecho: { clave: 'curso:x', at: '2026-12-04T09:00', maquina: 'maquina-a' } }]);
  const tb = tablero(dir);
  const add = await pide(tb, { comando: 'add', campos: { estado: 'sin-empezar', titulo:'x', ultimoHecho: { clave: 'k', at: '2026-12-04T10:00' } } });
  assert.strictEqual(add.cuerpo.codigo, 'regla');
  const leido = (await pide(tb, { comando: 'read' })).cuerpo;
  const save = await pide(tb, { comando: 'save', tablero: { pendientes: [{ ...leido.filas[0], ultimoHecho: { clave: 'inventada', at: '2026-12-04T10:00', maquina: 'maquina-z' } }], meta: { base: leido.base } } });
  assert.strictEqual(save.status, 200, JSON.stringify(save.cuerpo));
  assert.strictEqual(fila(dir, 'T-1').ultimoHecho.maquina, 'maquina-a', 'el ultimoHecho del sitio, no el del cuerpo');
  const conClave = await pide(tb, { comando: 'save', tablero: { pendientes: [{ ...F1, ejecutar: 'rm' }], meta: { base: (await pide(tb, { comando: 'read' })).cuerpo.base } } });
  assert.strictEqual(conClave.cuerpo.codigo, 'regla');
});

test('T11 SharedBoard_ReglaRota_NoEscribe @story-8.340 @ac-10', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [F1]);
  const antes = fs.readFileSync(path.join(dir, 'board', 'tablero.json'), 'utf8');
  const r = await pide(tablero(dir), { comando: 'set', id: 'T-1', campos: { estado: 'inventado' } });
  assert.strictEqual(r.cuerpo.codigo, 'regla');
  assert.match(JSON.stringify(r.cuerpo.reglas), /el estado «inventado» no es uno de/);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'board', 'tablero.json'), 'utf8'), antes);
});

// ── Los hechos y la máquina de cada fila ──────────────────────────────────────────────────────────────────────────

const hecho = (tipo, extra = {}) => ({ tipo, clave: `${tipo}:${extra.historia || extra.tarea || 'x'}:${serie++}`, at: AHORA - 60000, ...extra });

test('T12 SharedBoard_Sync_AnotaLaMaquina @story-8.340 @ac-11', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [{ ...F1, estado: 'sin-empezar', historia: '9.1' }]);
  const r = await pide(tablero(dir), { comando: 'sync', facts: [hecho('curso', { historia: '9.1', quien: 'Sesion' })] });
  assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
  const u = fila(dir, 'T-1').ultimoHecho;
  assert.strictEqual(u.maquina, 'maquina-a');
  assert.ok(u.clave && u.at);
});

test('T13 SharedBoard_Sync_AusenciaSoloDeLaPropia @story-8.340 @ac-12', async () => {
  const dir = tmp('tb-');
  const uh = (m) => ({ clave: `curso:${m}`, at: '2026-12-04T09:00', maquina: m });
  sembrar(dir, [
    { id: 'T-1', titulo: 'de A', estado: 'curso', tarea: undefined, ultimoHecho: uh('maquina-a') },
    { id: 'T-2', titulo: 'de B', estado: 'curso', ultimoHecho: uh('maquina-b') },
    { id: 'T-3', titulo: 'sin máquina', estado: 'curso' },
    { id: 'T-4', titulo: 'hecha de A', estado: 'hecho', realIso: '2026-12-03T10:00', ultimoHecho: uh('maquina-a') },
  ]);
  const tb = tablero(dir);
  await pide(tb, { comando: 'sync', facts: ['T-1', 'T-2', 'T-3'].map((t) => hecho('abandonado', { tarea: t })) }, QUIEN_B);
  assert.strictEqual(fila(dir, 'T-1').estado, 'curso');
  assert.strictEqual(fila(dir, 'T-2').estado, 'riesgo');
  assert.strictEqual(fila(dir, 'T-3').estado, 'curso');
  await pide(tb, { comando: 'sync', facts: [hecho('merge', { tarea: 'T-4' })] }, QUIEN_B);
  assert.strictEqual(fila(dir, 'T-4').ultimoHecho.maquina, 'maquina-a', 'una fila hecha no cambia, tampoco su máquina');
});

test('T14 Board_SyncLocal_SinMaquina @story-8.340 @ac-13', () => {
  const sdir = tmp('local-');
  fs.mkdirSync(path.join(sdir, 'coordination'), { recursive: true });
  fs.writeFileSync(path.join(sdir, 'coordination', 'tablero.json'), JSON.stringify({ pendientes: [{ id: 'T-1', titulo: 'x', estado: 'sin-empezar', historia: '9.1' }] }));
  fs.writeFileSync(path.join(sdir, 'coordination', 'tablero-numeros.json'), JSON.stringify({ ultimo: 1, dados: { 'T-1': 'x' } }));
  const r = B.sync(sdir, [{ tipo: 'curso', clave: 'curso:9.1', historia: '9.1', at: AHORA }], { now: AHORA, live: [] });
  assert.strictEqual(r.code, 0);
  const row = JSON.parse(fs.readFileSync(path.join(sdir, 'coordination', 'tablero.json'), 'utf8')).pendientes[0];
  assert.strictEqual(row.estado, 'curso');
  assert.deepStrictEqual(Object.keys(row.ultimoHecho).sort(), ['at', 'clave'], 'sin máquina en modo local');
  assert.deepStrictEqual(B.rowShape({ ...row, ultimoHecho: { ...row.ultimoHecho, maquina: 'm' } }), [], 'rowShape la acepta si viene');
});

// ── Los choques ───────────────────────────────────────────────────────────────────────────────────────────────────

test('T15 SharedBoard_Choque_NoPisa @story-8.340 @ac-14', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [{ ...F1, nota: 'la de ahora' }, F2, { id: 'T-3', titulo: 'hecha', estado: 'hecho', realIso: '2026-12-03T10:00' }], { ultimo: 4 });
  const tb = tablero(dir);
  const viejo = await pide(tb, { comando: 'set', id: 'T-1', campos: { nota: 'mía' }, antes: { nota: 'la de antes' } });
  assert.strictEqual(viejo.cuerpo.codigo, 'choque');
  assert.strictEqual(viejo.cuerpo.ahora.nota, 'la de ahora');
  const sacada = await pide(tb, { comando: 'close', id: 'T-4' });
  assert.strictEqual(sacada.cuerpo.codigo, 'choque');
  const yaEstaba = await pide(tb, { comando: 'close', id: 'T-3' });
  assert.strictEqual(yaEstaba.status, 200);
  assert.strictEqual(yaEstaba.cuerpo.codigo, 'ya_estaba');
  assert.strictEqual(fila(dir, 'T-1').nota, 'la de ahora');
});

test('T16 SharedBoard_Due_Choque @story-8.340 @ac-15', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [F1], { meta: { teToca: ['Firmar algo'], teTocaDesde: { 'Firmar algo': '2026-12-04T08:00' } } });
  const tb = tablero(dir);
  const lineaId = crypto.createHash('sha256').update('Firmar algo').digest('hex').slice(0, 6);
  assert.strictEqual((await pide(tb, { comando: 'due', accion: 'confirm', linea: 'ffffff' })).cuerpo.codigo, 'choque');
  const drop = await pide(tb, { comando: 'due', accion: 'drop', linea: 'ffffff' });
  assert.strictEqual(drop.status, 200);
  assert.strictEqual(drop.cuerpo.codigo, 'ya_no_estaba');
  assert.strictEqual((await pide(tb, { comando: 'due', accion: 'confirm', linea: lineaId })).status, 200);
  assert.strictEqual((await pide(tb, { comando: 'due', accion: 'confirm', linea: lineaId })).status, 200, 'un confirm repetido no es choque');
  assert.strictEqual(leer(dir, 'tablero.json').meta.teTocaDesde['Firmar algo'], '2026-12-04T10:00', 'cuenta desde la hora del sitio, en la zona');
});

test('T17 SharedBoard_PedidoRepetido_NoDuplica @story-8.340 @ac-16', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [F1]);
  const cuerpo = { zona: ZONA, pedido: 'mismo-id', comando: 'add', campos: { estado: 'sin-empezar', titulo:'Una vez' } };
  const r1 = await tablero(dir).atender(cuerpo, QUIEN_A);
  // el sitio se reinicia: otro tablero sobre el mismo disco
  const r2 = await tablero(dir).atender(cuerpo, QUIEN_A);
  assert.deepStrictEqual(r2, r1);
  assert.strictEqual(leer(dir, 'tablero.json').pendientes.filter((r) => r.titulo === 'Una vez').length, 1);
  const otraClave = await tablero(dir).atender(cuerpo, QUIEN_B);
  assert.notStrictEqual(otraClave.cuerpo.id, r1.cuerpo.id, 'desde otra clave es otro pedido');
  const sinId = await tablero(dir).atender({ zona: ZONA, comando: 'add', campos: { estado: 'sin-empezar', titulo:'x' } }, QUIEN_A);
  assert.strictEqual(sinId.status, 400);
  assert.strictEqual(sinId.cuerpo.codigo, 'pedido_sin_id');
  const leido = (await tablero(dir).atender({ zona: ZONA, comando: 'read' }, QUIEN_A)).cuerpo;
  assert.ok(!('pedidos' in (leido.meta || {})) && !JSON.stringify(leido).includes('mismo-id'), 'la lectura no devuelve los pedidos');
  // a las 24 h se borra
  const despues = SB.crearTableroCompartido({ dataDir: dir, ahora: () => AHORA + 25 * 3600 * 1000, log: () => {} });
  await despues.atender({ zona: ZONA, pedido: id(), comando: 'set', id: 'T-1', campos: { nota: 'x' } }, QUIEN_A);
  assert.ok(!Object.keys(leer(dir, 'tablero.json').meta.pedidos).some((k) => k.endsWith(':mismo-id')));
});

// ── La puerta: firma, topes y despliegue ────────────────────────────────────────────────────────────────────────

const sha = (c) => crypto.createHash('sha256').update(c).digest('hex');
const confirmada = (person) => ({ person, reported_sha256: sha(person), confirmed_by: LEAD, confirmed_on: '2026-10-15' });
function ops({ machines, hidden } = {}) {
  return {
    version: 1,
    owners: { default: LEAD },
    site: { access: [{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: [A] }, { role: 'dev', emails: [B_] }], mailbox: { provider: 'azure-blob', account: 'cuentax', container: 'runs' } },
    people: { machines: machines || { 'maquina-a': confirmada(A), 'maquina-b': confirmada(B_), 'maquina-c': confirmada(B_) }, ...(hidden ? { hidden_machines: hidden } : {}) },
  };
}
const personasDe = () => ({ informados: H.informados({ 'maquina-a': A, 'maquina-b': B_, 'maquina-c': B_ }), repos: null });
const puertoLibre = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
function par() { const d = tmp('clave-'); const k = SL.ensureKey(d); fs.rmSync(d, { recursive: true, force: true }); return k; }
const lento = (ms) => ({ ...fs.promises, rename: async (a, b) => { await pausa(ms); return fs.promises.rename(a, b); } });

/** El cuerpo firmado como lo manda la máquina: la huella, la hora y la firma en encabezados. */
function firmado(base, key, cuerpo, { hora = Date.now(), huella = key.fingerprint } = {}) {
  const texto = JSON.stringify(cuerpo);
  const firma = crypto.sign(null, Buffer.from(F.boardSignedText(base, hora, F.bodyHash(texto))), crypto.createPrivateKey(key.privateKey)).toString('base64');
  return { texto, headers: { 'content-type': 'application/json', [F.BOARD_HEADERS.key]: huella, [F.BOARD_HEADERS.time]: String(hora), [F.BOARD_HEADERS.signature]: firma } };
}

/** El sitio real con su centro, sus claves y un disco temporal. */
async function montar({ config = ops(), cargado = true, tableroOpciones = {}, sinDisco = false, conLlaves = true, env = {} } = {}) {
  const emisor = await arrancarEmisor();
  const puerto = await puertoLibre();
  const base = `http://127.0.0.1:${puerto}`;
  const fuentes = H.fuentesFijas({ config, personas: personasDe(), cargado });
  fuentes.st.huellas = { medido: true, carpetas: {} };
  const dir = tmp('sitio-');
  const registro = [];
  const log = (l) => registro.push(l);
  const crear = () => {
    const llaves = conLlaves ? crearLlaves({ dataDir: dir, log }) : null;
    const sitio = crearSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer, SITE_PUBLIC_URL: base, ...(sinDisco ? {} : { SITE_DATA_DIR: dir }), ...env }), fuentes, llaves, centroOpciones: { repartoMs: 40 }, tableroOpciones, log });
    return { sitio, llaves };
  };
  let { sitio, llaves } = crear();
  const escuchar = async () => { await sitio.iniciar(); await new Promise((r) => sitio.server.listen(puerto, '127.0.0.1', r)); };
  await escuchar();
  const h = {
    base, fuentes, registro, dir,
    get llaves() { return llaves; },
    pedir: (ruta, o) => H.pedirA(base, ruta, o),
    reglas: () => access.crearReglas({ config: fuentes.st.config, modelo: {}, personas: personasDe() }),
    /** Una clave pedida y aprobada para `maquina`, como lo hace quien mantiene. */
    maquinaAprobada(maquina) {
      const k = par();
      llaves.pedir({ publicKey: k.publicKey, fingerprint: k.fingerprint, nombre: maquina, direccion: '10.9.9.9' });
      const carpetas = { ...fuentes.st.huellas.carpetas, [maquina]: { huellas: [k.fingerprint], llena: false } };
      fuentes.st.huellas = { medido: true, carpetas };
      const r = llaves.aprobar(k.fingerprint, LEAD, { huellas: fuentes.st.huellas, reglas: h.reglas(), conBuzon: true });
      assert.strictEqual(r.ok, true, `no se pudo aprobar: ${r.motivo}`);
      return k;
    },
    board(key, cuerpo, o = {}) {
      const f = firmado(base, key, { zona: ZONA, pedido: id(), ...cuerpo }, o);
      return H.pedirA(base, '/live/board', { method: 'POST', headers: { ...f.headers, ...(o.headers || {}) }, body: f.texto });
    },
    async reiniciar() { await sitio.cerrar(); ({ sitio, llaves } = crear()); await escuchar(); },
    async cerrar() { await sitio.cerrar(); await emisor.cerrar(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
  return h;
}

const sinDatos = (r) => { assert.ok(!/T-1|Una tarea|pendientes|filas/.test(r.texto), `sin datos del tablero: ${r.texto.slice(0, 120)}`); };

test('T18 LiveBoard_FirmaInvalida_SinDatos @story-8.340 @ac-17', async () => {
  const h = await montar();
  try {
    sembrar(h.dir, [F1]);
    const ka = h.maquinaAprobada('maquina-a');
    const ok = await h.board(ka, { comando: 'read' });
    assert.strictEqual(ok.status, 200, ok.texto);
    assert.strictEqual(ok.headers[F.SITE_HEADER], '1');
    // sin firma
    const sin = await h.pedir('/live/board', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.strictEqual(sin.status, 401); sinDatos(sin);
    // clave pendiente (pedida, sin aprobar)
    const kp = par();
    h.llaves.pedir({ publicKey: kp.publicKey, fingerprint: kp.fingerprint, nombre: 'p', direccion: '10.9.9.8' });
    const pend = await h.board(kp, { comando: 'read' });
    assert.strictEqual(pend.status, 403); sinDatos(pend);
    // rechazada
    const kr = par();
    h.llaves.pedir({ publicKey: kr.publicKey, fingerprint: kr.fingerprint, nombre: 'r', direccion: '10.9.9.7' });
    h.llaves.rechazar(kr.fingerprint, LEAD);
    assert.strictEqual((await h.board(kr, { comando: 'read' })).status, 403);
    // máquina de baja
    const kb = h.maquinaAprobada('maquina-b');
    const plazoAntes = h.llaves.clave(kb.fingerprint).ultimaConexion || null;
    assert.strictEqual((await h.board(kb, { comando: 'read' })).status, 200);
    assert.strictEqual(h.llaves.clave(kb.fingerprint).ultimaConexion || null, plazoAntes, 'el pedido al tablero no renueva el plazo de la clave');
    h.llaves.darDeBaja('maquina-b', LEAD);
    const baja = await h.board(kb, { comando: 'read' });
    assert.strictEqual(baja.status, 403); sinDatos(baja);
    // oculta
    const kc = h.maquinaAprobada('maquina-c');
    h.fuentes.st.config = ops({ hidden: { 'maquina-c': { reason: 'hidden', hidden_by: LEAD, hidden_on: '2026-11-08' } } });
    assert.strictEqual((await h.board(kc, { comando: 'read' })).status, 403);
    // desconfirmada: la máquina deja de estar confirmada
    h.fuentes.st.config = ops({ machines: { 'maquina-b': confirmada(B_) } });
    const desc = await h.board(ka, { comando: 'read' });
    assert.strictEqual(desc.status, 403); sinDatos(desc);
    h.fuentes.st.config = ops();
    // hora corrida 6 minutos
    const corrida = await h.board(ka, { comando: 'read' }, { hora: Date.now() - 6 * 60 * 1000 });
    assert.strictEqual(corrida.status, 401); sinDatos(corrida);
    // cargando
    h.fuentes.st.cargado = false; h.fuentes.st.navegable = false;
    const cargando = await h.board(ka, { comando: 'read' });
    assert.strictEqual(cargando.status, 503);
    assert.ok(cargando.headers['retry-after']);
    h.fuentes.st.cargado = true; h.fuentes.st.navegable = true;
    // sin saber quién es quién
    h.fuentes.st.personas = { informados: null, repos: null };
    assert.strictEqual((await h.board(ka, { comando: 'read' })).status, 503);
    h.fuentes.st.personas = personasDe();
    assert.ok(h.registro.some((l) => /tablero: .*(401|403)/.test(l)), 'lo anota en el registro');
  } finally { await h.cerrar(); }
});

test('T19 LiveBoard_FirmaRepetida_Rechaza @story-8.340 @ac-18', async () => {
  const h = await montar();
  try {
    sembrar(h.dir, [F1]);
    const ka = h.maquinaAprobada('maquina-a');
    const f = firmado(h.base, ka, { zona: ZONA, pedido: 'uno', comando: 'read' });
    const mandar = () => h.pedir('/live/board', { method: 'POST', headers: f.headers, body: f.texto });
    assert.strictEqual((await mandar()).status, 200);
    await h.reiniciar();
    const otra = await mandar();
    assert.strictEqual(otra.status, 401, 'la firma ya vista se rechaza, también tras un reinicio');
    sinDatos(otra);
    assert.ok(fs.existsSync(path.join(h.dir, 'board', 'firmas-vistas.jsonl')));
  } finally { await h.cerrar(); }
});

test('T20 LiveBoard_Limitador_PorClaveYDireccion @story-8.340 @ac-19', async () => {
  const h = await montar({ env: { SITE_TRUST_PROXY: '1' } });
  try {
    sembrar(h.dir, [F1]);
    const ka = h.maquinaAprobada('maquina-a');
    const deDir = (d) => ({ headers: { 'x-forwarded-for': d } });
    // firmas inválidas con la huella de A desde otra dirección: no gastan el cupo de A
    const otra = par();
    const malas = await Promise.all(Array.from({ length: TOPES.mensajesPorSegundo + 1 }, () => h.board(otra, { comando: 'read' }, { huella: ka.fingerprint, ...deDir('20.0.0.1') })));
    assert.ok(malas.every((r) => r.status === 401 || r.status === 429), malas.map((r) => r.status).join(','));
    // de a uno (dentro del mismo segundo): en paralelo los frenaría el tope de 2 en vuelo por dirección, que es otra regla
    const buenas = [];
    for (let i = 0; i < TOPES.mensajesPorSegundo; i++) buenas.push(await h.board(ka, { comando: 'read' }, deDir('30.0.0.1')));
    assert.ok(buenas.every((r) => r.status === 200), `A conserva su cupo entero: ${buenas.map((r) => r.status)}`);
    const pasada = await h.board(ka, { comando: 'read' }, deDir('30.0.0.1'));
    assert.strictEqual(pasada.status, 429);
    assert.ok(pasada.headers['retry-after']);
    sinDatos(pasada);
    // tres sin autenticar en vuelo de una dirección: el tercero no entra
    const lentos = [0, 1, 2].map(() => new Promise((resolve) => {
      const req = http.request(new URL('/live/board', h.base), { method: 'POST', headers: { 'x-forwarded-for': '40.0.0.1', 'content-type': 'application/json', [F.BOARD_HEADERS.key]: ka.fingerprint, [F.BOARD_HEADERS.time]: String(Date.now()), [F.BOARD_HEADERS.signature]: 'x', 'transfer-encoding': 'chunked' } }, (res) => { res.resume(); resolve({ status: res.statusCode, req }); });
      req.write('{');
      setTimeout(() => req.end('}'), 300);
    }));
    const estados = (await Promise.all(lentos)).map((x) => x.status);
    assert.ok(estados.includes(429), `uno de los tres sin autenticar se frena: ${estados}`);
    // Content-Length de más del tope del tablero (512 KB): 413 sin leer
    const pasa = TOPES.bytesTablero + 1024;
    // con la conexión abierta, como el programa real: si se cierra, el 413 sin leer el cuerpo corta al que todavía escribe (EPIPE)
    const grande = await h.pedir('/live/board', { method: 'POST', headers: { ...firmado(h.base, ka, { a: 1 }).headers, connection: 'keep-alive', 'content-length': String(pasa) }, body: 'x'.repeat(pasa) });
    assert.strictEqual(grande.status, 413);
    // un save de más del tope firmado, sin Content-Length (por partes): 413, y dice qué hacer (add y set), no la migración
    const save = firmado(h.base, ka, { zona: ZONA, pedido: id(), comando: 'save', tablero: { pendientes: [{ titulo: 'x'.repeat(pasa) }] } });
    const saveR = await new Promise((resolve) => {
      const req = http.request(new URL('/live/board', h.base), { method: 'POST', headers: { ...save.headers, 'transfer-encoding': 'chunked', 'x-forwarded-for': '50.0.0.1' } }, (res) => { let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, texto: t })); });
      req.on('error', () => resolve({ status: 413, texto: 'cortado' }));
      req.end(save.texto);
    });
    assert.strictEqual(saveR.status, 413);
    if (saveR.texto !== 'cortado') {
      assert.match(saveR.texto, /board\.js add y set/);
      assert.doesNotMatch(saveR.texto, /migraci/);
    }
  } finally { await h.cerrar(); }
});

test('T-603 LiveBoard_SaveDeUnTableroGrande_Entra @T-603', async () => {
  // 255 filas como las del tablero de hoy pasan de 110 KB: el save entra (antes el tope era el de la oficina, 64 KB)
  assert.ok(TOPES.bytesTablero >= 4 * 110 * 1024, 'el tope del tablero deja unas cuatro veces el de hoy');
  // la lectura (las filas y los títulos dados) tiene que entrar en lo que la máquina acepta de respuesta
  assert.ok(Number.isInteger(SL.BOARD_REPLY_MAX), 'site-link.js declara BOARD_REPLY_MAX');
  assert.ok(TOPES.bytesTablero * 2 <= SL.BOARD_REPLY_MAX, 'el save aceptado deja lugar a la lectura');
  assert.strictEqual(TOPES.bytesAutenticada, 64 * 1024, 'el de los mensajes de la oficina sigue en 64 KB');
  const h = await montar();
  try {
    // el sitio ya tiene el tablero de 255 filas; la máquina lo guarda entero con una nota cambiada
    const filas = [F1, ...Array.from({ length: 254 }, (_, i) => ({ id: `T-${i + 2}`, titulo: `Una fila de trabajo número ${i + 2} ${'n'.repeat(180)}`, estado: 'sin-empezar', grupo: 'Más adelante', nota: 'r'.repeat(200), alta: '2026-12-01' }))];
    sembrar(h.dir, filas);
    const ka = h.maquinaAprobada('maquina-a');
    const leido = await h.board(ka, { comando: 'read' });
    assert.strictEqual(leido.status, 200);
    const base = JSON.parse(leido.texto).base;
    const cambiadas = filas.map((r) => (r.id === 'T-7' ? { ...r, nota: 'cambiada' } : r));
    const cuerpo = { comando: 'save', tablero: { pendientes: cambiadas, meta: { base } }, allowShrink: false };
    assert.ok(Buffer.byteLength(JSON.stringify(cuerpo)) > 110 * 1024, 'el pedido pasa de 110 KB');
    const r = await h.board(ka, cuerpo);
    assert.strictEqual(r.status, 200, r.texto);
    const guardado = JSON.parse(fs.readFileSync(path.join(h.dir, 'board', 'tablero.json'), 'utf8')).pendientes;
    assert.strictEqual(guardado.length, 255);
    assert.strictEqual(guardado.find((x) => x.id === 'T-7').nota, 'cambiada');
  } finally { await h.cerrar(); }
});

test('T21 Deploy_LiveBoard_SinCandado @story-8.340 @ac-20', async () => {
  assert.ok(RUTAS_SIN_SESION.includes('/live/board'));
  const azure = fs.readFileSync(path.join(H.SITE, 'deploy', 'azure-container-apps.js'), 'utf8');
  assert.match(azure, /'--excluded-paths', RUTAS_SIN_SESION\.join\(','\)/);
  const { rutasDeLaMaquina, FALTA_TABLERO } = require(path.join(H.SITE, 'check-deploy.js'));
  // un candado que deja pasar /live/machine y /live/enroll pero tapa /live/board: el aviso nombra el tablero (T-585)
  const real = await montar();
  let modo401 = false;
  const candado = http.createServer((req, res) => {
    if (req.url.startsWith('/live/board') && modo401) { res.writeHead(401, { 'www-authenticate': 'Bearer', 'x-ms-middleware-request-id': 'candado' }); res.end(); return; }
    if (req.url.startsWith('/live/board')) { res.writeHead(302, { location: '/.auth/login/aad' }); res.end(); return; }
    // sólo las dos rutas de la máquina, de una lista fija: el pedido nunca arma la dirección de destino
    const ruta = ['/live/machine', '/live/enroll'].find((r) => r === req.url);
    if (!ruta) { res.writeHead(404); res.end(); return; }
    const p = http.request(new URL(ruta, real.base), { method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    req.pipe(p);
  });
  await new Promise((r) => candado.listen(0, '127.0.0.1', r));
  try {
    const bien = await rutasDeLaMaquina(new URL(real.base));
    assert.strictEqual(bien.aviso, null, bien.capa);
    assert.strictEqual(bien.medido, true);
    const mal = await rutasDeLaMaquina(new URL(`http://127.0.0.1:${candado.address().port}`));
    assert.strictEqual(mal.aviso, FALTA_TABLERO, mal.capa);
    // el candado de Azure contesta /live/board con un 401 a un pedido que no parece de navegador (el caso de T-585)
    modo401 = true;
    const mal401 = await rutasDeLaMaquina(new URL(`http://127.0.0.1:${candado.address().port}`));
    assert.strictEqual(mal401.aviso, FALTA_TABLERO, mal401.capa);
    assert.match(FALTA_TABLERO, /^el tablero no llega al sitio: .*\/live\/board/);
  } finally { await new Promise((r) => candado.close(r)); await real.cerrar(); }
  // sin centro de máquinas: 404 propio, sin pasar a las rutas con sesión
  const sinCentro = await montar({ conLlaves: false });
  try {
    sembrar(sinCentro.dir, [F1]);
    const k = par();
    const f = firmado(sinCentro.base, k, { zona: ZONA, pedido: 'x', comando: 'read' });
    const r = await sinCentro.pedir('/live/board', { method: 'POST', headers: f.headers, body: f.texto });
    assert.strictEqual(r.status, 404);
    assert.strictEqual(r.texto, '');
    assert.ok(!r.headers.location, 'no manda al inicio de sesión');
  } finally { await sinCentro.cerrar(); }
  // el sitio de demostración
  const demoDir = tmp('demo-');
  const { crearSitioDemo } = require(path.join(H.SITE, 'server.js'));
  let demo = null;
  try {
    demo = crearSitioDemo({ env: { SITE_DEMO: '1', PORT: '8080' }, dir: demoDir, log: () => {} });
    await demo.iniciar();
    await new Promise((r) => demo.server.listen(0, '127.0.0.1', r));
    const r = await H.pedirA(`http://127.0.0.1:${demo.server.address().port}`, '/live/board', { method: 'POST', body: '{}' });
    assert.strictEqual(r.status, 404);
  } finally { if (demo) await demo.cerrar(); fs.rmSync(demoDir, { recursive: true, force: true }); }
});

test('T22 SiteTexts_Tablero_DosIdiomas @story-8.340 @ac-22', () => {
  const { TEXTOS } = require(path.join(H.SITE, 'texts.js'));
  const claves = Object.keys(TEXTOS).filter((k) => k.startsWith('tablero.'));
  assert.ok(claves.length >= 4, `claves del tablero: ${claves.join(', ')}`);
  for (const k of claves) {
    assert.ok(TEXTOS[k].es && TEXTOS[k].en, `${k} en los dos idiomas`);
    assert.notStrictEqual(texto('en', k), texto('es', k));
  }
  for (const g of ['organization-site.md', 'organization-site.en.md']) assert.match(fs.readFileSync(path.join(ROOT, 'guides', g), 'utf8'), /\/live\/board/, `${g} nombra la puerta del tablero`);
});

test('T23 SharedBoard_FotoDelDia_YPhotos @story-8.340 @ac-23', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [F1]);
  const tb = tablero(dir);
  const r = await pide(tb, { comando: 'add', campos: { estado: 'sin-empezar', titulo:'Hoy' } });
  await pide(tb, { comando: 'close', id: r.cuerpo.id });
  const fotos = leer(dir, 'tablero-fotos.json');
  assert.deepStrictEqual(Object.keys(fotos), ['2026-12-04']);
  assert.deepStrictEqual({ filas: fotos['2026-12-04'].filas, tareas: fotos['2026-12-04'].tareas }, B.leftOf([F1]));
  const esperado = B.photoOf({}, [F1], AHORA, { tz: ZONA });
  assert.deepStrictEqual(Object.keys(fotos['2026-12-04']).sort(), Object.keys(esperado['2026-12-04']).sort(), 'la forma de keepPhoto');
  const photos = await pide(tb, { comando: 'photos' });
  assert.deepStrictEqual(photos.cuerpo.fotos, fotos);
});

test('T24 NoRegresion_BoardLocalYCanalDeLaOficina @story-8.340 @ac-21', () => {
  const tests = path.join(ROOT, 'scripts', 'tests');
  // sin la marca del node --test que corre esta prueba: con ella, el hijo no corre como una suite propia ni imprime su resumen
  const { NODE_TEST_CONTEXT: _marca, ...env } = process.env;
  const corridas = (out) => Number((/^ℹ pass (\d+)/m.exec(out) || /^# pass (\d+)/m.exec(out) || [])[1] || 0);
  const r = spawnSync(process.execPath, ['--test', ...['office-board.test.js', 'office-task-numbers.test.js', 'office-board-forecast.test.js'].map((f) => path.join(tests, f))], { encoding: 'utf8', timeout: 300000, env: { ...env, TYCON_TEST_RUN: '1' } });
  assert.strictEqual(r.status, 0, `${r.stdout.slice(-2000)}\n${r.stderr.slice(-1000)}`);
  assert.ok(corridas(r.stdout) > 100, `las pruebas del tablero local corrieron: ${r.stdout.slice(-500)}`);
  const c = spawnSync(process.execPath, ['--test', '--test-name-pattern', 'CanalDeVuelta_Cerrado', path.join(tests, 'office-site-link.test.js')], { encoding: 'utf8', timeout: 120000, env });
  assert.strictEqual(c.status, 0, `${c.stdout.slice(-2000)}`);
  assert.ok(corridas(c.stdout) >= 1, `CanalDeVuelta_Cerrado corrió: ${c.stdout.slice(-500)}`);
});

test('T25 SharedBoard_Sync_CuerpoValidado @story-8.340 @ac-24 @ac-12', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [
    { id: 'T-1', titulo: 'de A', estado: 'sin-empezar', historia: '9.1', ultimoHecho: { clave: 'k0', at: '2026-12-04T08:00', maquina: 'maquina-a' } },
    { id: 'T-2', titulo: 'con pedido', estado: 'curso', pedido: { repo: 'arnes', numero: 77 } },
  ]);
  const facts = [
    hecho('curso', { historia: '9.1', quien: 'Sesion B' }),
    hecho('inventado', { historia: '9.1' }),
    hecho('curso', { historia: '9.9', titulo: 'y'.repeat(3000) }),
    hecho('merge', { pedido: { repo: 'arnes', numero: 77 } }),
    hecho('merge', { pedido: { repo: 'arnes', numero: 'no' } }),
  ];
  const r = await pide(tablero(dir), { comando: 'sync', facts, complete: true }, QUIEN_B);
  assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
  assert.strictEqual(r.cuerpo.descartados.length, 3, JSON.stringify(r.cuerpo.descartados));
  assert.strictEqual(fila(dir, 'T-1').estado, 'curso');
  assert.strictEqual(fila(dir, 'T-1').ultimoHecho.maquina, 'maquina-b', 'la fila de A pasa a B');
  assert.strictEqual(fila(dir, 'T-2').estado, 'hecho', 'el merge se ubicó por su pedido');
  assert.ok(!leer(dir, 'tablero.json').pendientes.some((x) => x.historia === '9.9'));
  const muchos = await pide(tablero(dir), { comando: 'sync', facts: Array.from({ length: 201 }, () => hecho('curso', { historia: '9.1' })) });
  assert.strictEqual(muchos.cuerpo.codigo, 'regla');
});

test('T26 SharedBoard_Read_YSinTablero @story-8.340 @ac-25', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [F1], { meta: { teToca: ['Firmar algo'] } });
  const tb = tablero(dir);
  await pide(tb, { comando: 'set', id: 'T-1', campos: { nota: 'n' } });
  const r = (await pide(tb, { comando: 'read' })).cuerpo;
  assert.deepStrictEqual(r.filas.map((x) => x.id), ['T-1']);
  assert.deepStrictEqual(r.teToca, ['Firmar algo']);
  assert.match(r.base, /^[0-9a-f]{64}$/);
  assert.strictEqual(r.proximo, 'T-2');
  assert.ok(r.ultimoCambio);
  assert.ok(!JSON.stringify(r).includes('pedidos'));
  const vacio = tmp('tb-');
  const s = await pide(tablero(vacio), { comando: 'read' });
  assert.strictEqual(s.cuerpo.codigo, 'sin_tablero');
  assert.match(s.cuerpo.motivo, /sin tablero, listo para migrar/);
  assert.notStrictEqual(s.status, 404);
  assert.strictEqual((await pide(tablero(vacio), { comando: 'add', campos: { estado: 'sin-empezar', titulo:'x' } })).cuerpo.codigo, 'sin_tablero');
});

test('T27 SharedBoard_ZonaDeLaMaquina_NoLaDelSitio @story-8.340 @ac-26', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [F1], { meta: { teToca: ['Firmar algo'] } });
  // 4/12 a las 23:30 de Buenos Aires: en UTC ya es el 5
  const tarde = Date.UTC(2026, 11, 5, 2, 30);
  // el guion es fijo: los datos van como argumentos, nunca dentro del código que se evalúa
  const guion = `
    const [modulo, dataDir, tardeTxt, zona, linea] = process.argv.slice(1);
    const SB = require(modulo);
    const tb = SB.crearTableroCompartido({ dataDir, ahora: () => Number(tardeTxt), log: () => {} });
    const q = { persona: 'a@x', maquina: 'maquina-a', huella: 'a'.repeat(64) };
    (async () => {
      const out = [];
      out.push(await tb.atender({ zona, pedido: 'z1', comando: 'close', id: 'T-1' }, q));
      out.push(await tb.atender({ zona, pedido: 'z2', comando: 'add', campos: { estado: 'sin-empezar', titulo: 'tarde' } }, q));
      out.push(await tb.atender({ zona, pedido: 'z3', comando: 'due', accion: 'confirm', linea }, q));
      out.push(await tb.atender({ pedido: 'z4', comando: 'add', campos: { estado: 'sin-empezar', titulo: 'sin zona' } }, q));
      out.push(await tb.atender({ zona: 'Marte/Olimpo', pedido: 'z5', comando: 'add', campos: { estado: 'sin-empezar', titulo: 'marte' } }, q));
      process.stdout.write(JSON.stringify(out));
    })();`;
  const linea = crypto.createHash('sha256').update('Firmar algo').digest('hex').slice(0, 6);
  const r = spawnSync(process.execPath, ['-e', guion, path.join(H.SITE, 'shared-board.js'), dir, String(tarde), ZONA, linea], { encoding: 'utf8', env: { ...process.env, TZ: 'UTC' } });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepStrictEqual(out.slice(0, 3).map((x) => x.status), [200, 200, 200]);
  assert.strictEqual(fila(dir, 'T-1').realIso, '2026-12-04T23:30');
  assert.strictEqual(fila(dir, out[1].cuerpo.id).alta, '2026-12-04');
  assert.strictEqual(leer(dir, 'tablero.json').meta.teTocaDesde['Firmar algo'], '2026-12-04T23:30');
  assert.ok(leer(dir, 'tablero-fotos.json')['2026-12-04'], 'la foto del día, en el día de Buenos Aires');
  assert.strictEqual(out[3].cuerpo.codigo, 'regla');
  assert.strictEqual(out[4].cuerpo.codigo, 'regla');
  assert.ok(!leer(dir, 'tablero.json').pendientes.some((x) => x.titulo === 'sin zona' || x.titulo === 'marte'));
});

test('T28 Imagen_ReglasDelTableroSinLaMaquina @story-8.340 @ac-21 — el sitio carga board-core.js, y board-core.js no arrastra el lector de sesiones de la máquina', () => {
  const OFFICE = path.join(ROOT, 'scripts', 'tools', 'office');
  const sitio = fs.readFileSync(path.join(H.SITE, 'shared-board.js'), 'utf8');
  assert.match(sitio, /require\('\.\.\/tools\/office\/board-core\.js'\)/, 'el sitio carga las reglas, no la herramienta de la máquina');
  assert.doesNotMatch(sitio, /office\/board\.js'\)/, 'el sitio no carga board.js');
  // lo que board-core.js carga, siguiendo sus require relativos y sus path.join(__dirname, …)
  const vistos = new Set();
  const pila = [path.join(OFFICE, 'board-core.js')];
  while (pila.length) {
    const f = pila.pop();
    if (vistos.has(f)) continue;
    vistos.add(f);
    const t = fs.readFileSync(f, 'utf8');
    const dir = path.dirname(f);
    const destinos = [];
    for (const m of t.matchAll(/require\(\s*'(\.{1,2}\/[^']+)'\s*\)/g)) destinos.push(path.resolve(dir, m[1]));
    for (const m of t.matchAll(/path\.join\(\s*__dirname\s*((?:,\s*'[^']*'\s*)+)\)/g)) destinos.push(path.resolve(dir, ...[...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1])));
    for (const d of destinos) { const js = fs.existsSync(d) && fs.statSync(d).isFile() ? d : (fs.existsSync(`${d}.js`) ? `${d}.js` : null); if (js && js.endsWith('.js')) pila.push(js); }
  }
  const nombres = [...vistos].map((f) => path.relative(ROOT, f).split(path.sep).join('/'));
  assert.ok(!nombres.includes('scripts/tools/work-in-progress.js'), `board-core.js no carga el lector de sesiones: ${nombres.join(', ')}`);
  assert.ok(!nombres.includes('scripts/tools/office/board.js'), 'board-core.js no carga board.js');
  // la herramienta de la máquina sigue dando lo mismo: las reglas son las de board-core.js, y suma las sesiones vivas
  const core = require(path.join(OFFICE, 'board-core.js'));
  const board = require(path.join(OFFICE, 'board.js'));
  for (const k of ['prepare', 'changes', 'factsChange', 'rowShape', 'photoOf', 'validZone', 'write', 'main']) assert.strictEqual(board[k], core[k], `board.js reexporta ${k}`);
  assert.strictEqual(typeof board.liveSessions, 'function', 'board.js sigue dando las sesiones vivas de la máquina');
  assert.strictEqual(core.liveSessions, undefined, 'board-core.js no las da');
});

// ── Los hallazgos de la revisión (vuelta 1) ──────────────────────────────────────────────────────────────────────

test('T29 LiveBoard_FirmaNoCanonica_Rechaza @story-8.340 @ac-18 — la misma firma escrita de otra forma no pasa como nueva', async () => {
  const h = await montar();
  try {
    sembrar(h.dir, [F1]);
    const ka = h.maquinaAprobada('maquina-a');
    const f = firmado(h.base, ka, { zona: ZONA, pedido: 'uno', comando: 'read' });
    const firma = f.headers[F.BOARD_HEADERS.signature];
    const con = (s) => h.pedir('/live/board', { method: 'POST', headers: { ...f.headers, [F.BOARD_HEADERS.signature]: s }, body: f.texto });
    assert.match(firma, /=$/, 'la firma de 64 bytes lleva relleno');
    const sinRelleno = await con(firma.replace(/=+$/, ''));
    assert.strictEqual(sinRelleno.status, 401, 'sin el relleno no vale'); sinDatos(sinRelleno);
    assert.strictEqual(JSON.parse(sinRelleno.texto).codigo, 'firma');
    const conBasura = await con(`${firma}!!`);
    assert.strictEqual(conBasura.status, 401, 'con basura al final no vale'); sinDatos(conBasura);
    const conDeMas = await con(`${firma}=`);
    assert.strictEqual(conDeMas.status, 401, 'con relleno de más no vale');
    assert.strictEqual((await con(firma)).status, 200, 'la canónica, una vez');
    const repetida = await con(firma);
    assert.strictEqual(repetida.status, 401);
    assert.strictEqual(JSON.parse(repetida.texto).codigo, 'firma_repetida');
  } finally { await h.cerrar(); }
});

test('T30 SharedBoard_FirmasVistas_SePodanEnMarcha @story-8.340 @ac-18 — el archivo no crece con las firmas vencidas, sin reiniciar', async () => {
  const dir = tmp('tb-');
  let t = AHORA;
  const tb = tablero(dir, { ahora: () => t });
  for (let i = 0; i < 150; i += 1) assert.strictEqual(await tb.yaVista(`firma-${i}`), false);
  const archivo = path.join(dir, 'board', 'firmas-vistas.jsonl');
  const renglones = () => fs.readFileSync(archivo, 'utf8').split('\n').filter(Boolean).length;
  assert.ok(renglones() >= 100, 'las vigentes quedan anotadas');
  t += 11 * 60 * 1000;
  assert.strictEqual(await tb.yaVista('firma-nueva'), false);
  assert.ok(renglones() <= 2, `las vencidas salen del archivo sin reiniciar: quedan ${renglones()}`);
  assert.strictEqual(await tb.yaVista('firma-nueva'), true, 'la vigente sigue contando');
});

test('T31 SharedBoard_Pedidos_ConTopePorClave @story-8.340 @ac-16 — los pedidos guardados no crecen sin tope, y una máquina no saca los de otra', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [F1]);
  const tb = tablero(dir, { pedidosPorClave: 3 });
  const ids = [];
  for (let i = 0; i < 5; i += 1) {
    const pedido = `a-${i}`;
    ids.push(pedido);
    const r = await tb.atender({ zona: ZONA, pedido, comando: 'add', campos: { titulo: `fila ${i}`, estado: 'sin-empezar' } }, QUIEN_A);
    assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
  }
  assert.strictEqual((await tb.atender({ zona: ZONA, pedido: 'b-0', comando: 'add', campos: { titulo: 'de B', estado: 'sin-empezar' } }, QUIEN_B)).status, 200);
  const claves = Object.keys(leer(dir, 'tablero.json').meta.pedidos);
  assert.deepStrictEqual(claves.filter((k) => k.startsWith(QUIEN_A.huella)).sort(), ['a-2', 'a-3', 'a-4'].map((p) => `${QUIEN_A.huella}:${p}`), 'de A quedan los 3 más nuevos');
  assert.ok(claves.includes(`${QUIEN_B.huella}:b-0`), 'el de B no lo saca A');
  const filas = leer(dir, 'tablero.json').pendientes.length;
  const otra = await tb.atender({ zona: ZONA, pedido: 'a-4', comando: 'add', campos: { titulo: 'fila 4', estado: 'sin-empezar' } }, QUIEN_A);
  assert.strictEqual(otra.status, 200);
  assert.strictEqual(leer(dir, 'tablero.json').pendientes.length, filas, 'el más nuevo repetido no se aplica dos veces');
  // la respuesta de un sync trae a lo sumo 20 descartados, y cuántos más hubo: lo que se guarda tiene tope
  const malos = Array.from({ length: 150 }, (_, i) => ({ tipo: 'inventado', clave: `m-${i}`, at: AHORA - 60000 }));
  const s = await pide(tb, { comando: 'sync', facts: malos }, QUIEN_B);
  assert.strictEqual(s.status, 200, JSON.stringify(s.cuerpo).slice(0, 200));
  assert.strictEqual(s.cuerpo.descartados.length, 20);
  assert.strictEqual(s.cuerpo.descartadosMas, 130);
});

test('T32 SharedBoard_Sync_HoraFueraDeRango @story-8.340 @ac-24 — un hecho con una hora imposible se descarta solo, no tumba el lote', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [{ id: 'T-1', titulo: 'de A', estado: 'sin-empezar', historia: '9.1' }]);
  const r = await pide(tablero(dir), { comando: 'sync', facts: [hecho('curso', { historia: '9.2', at: 1e300 }), hecho('curso', { historia: '9.1', quien: 'Sesion A' })] });
  assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
  assert.strictEqual(r.cuerpo.descartados.length, 1);
  assert.match(r.cuerpo.descartados[0].motivo, /hora/);
  assert.strictEqual(fila(dir, 'T-1').estado, 'curso', 'el hecho válido se aplica');
  // en el borde del rango de Date el año no cabe en cuatro cifras: un merge así rompería la regla de realIso del lote
  const dir2 = tmp('tb-');
  sembrar(dir2, [{ id: 'T-1', titulo: 'uno', estado: 'curso', historia: 'H1' }, { id: 'T-2', titulo: 'dos', estado: 'curso', historia: 'H2' }]);
  const borde = await pide(tablero(dir2), { comando: 'sync', facts: [
    { tipo: 'merge', clave: 'lejos', at: 8.64e15, historia: 'H1' },
    { tipo: 'merge', clave: 'antes', at: -1, historia: 'H1' },
    { tipo: 'merge', clave: 'bien', at: AHORA - 60000, historia: 'H2' },
  ] });
  assert.strictEqual(borde.status, 200, JSON.stringify(borde.cuerpo));
  assert.deepStrictEqual(borde.cuerpo.descartados.map((d) => d.hecho), ['lejos', 'antes']);
  assert.strictEqual(fila(dir2, 'T-2').estado, 'hecho', 'el hecho bueno del mismo lote se aplica');
  assert.strictEqual(fila(dir2, 'T-1').estado, 'curso');
});

test('T34 SharedBoard_Sync_TipoNoTexto @story-8.340 @ac-24 — un tipo que no es texto se descarta con su motivo, no queda callado', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [{ id: 'T-1', titulo: 'uno', estado: 'sin-empezar', historia: 'H1' }]);
  const r = await pide(tablero(dir), { comando: 'sync', facts: [{ tipo: ['curso'], clave: 'k1', at: AHORA - 60000, historia: 'H1' }] });
  assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
  assert.strictEqual(r.cuerpo.descartados.length, 1);
  assert.match(r.cuerpo.descartados[0].motivo, /tipo/);
});

test('T33 SharedBoard_DiscoDeHistoriaYFirmas_NoCallan @story-8.340 @ac-3 @ac-18 — sin historia lo dice; sin poder anotar la firma, no atiende', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [F1]);
  const roto = (cual) => ({ ...fs.promises, appendFile: async (file, ...resto) => { if (path.basename(String(file)) === cual) { const e = new Error('disco lleno'); e.code = 'ENOSPC'; throw e; } return fs.promises.appendFile(file, ...resto); } });
  const r = await pide(tablero(dir, { fsp: roto('historia.jsonl') }), { comando: 'set', id: 'T-1', campos: { nota: 'algo' } });
  assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
  assert.strictEqual(r.cuerpo.historia, false, 'la respuesta dice que la historia no quedó anotada');
  assert.strictEqual(fila(dir, 'T-1').nota, 'algo', 'el cambio sí quedó');
  // la firma que no se puede anotar: no se atiende (fallar cerrado)
  await assert.rejects(tablero(dir, { fsp: roto('firmas-vistas.jsonl') }).yaVista('una-firma'), (e) => e.codigo === 'firmas');
  const h = await montar({ tableroOpciones: { fsp: roto('firmas-vistas.jsonl') } });
  try {
    sembrar(h.dir, [F1]);
    const ka = h.maquinaAprobada('maquina-a');
    const x = await h.board(ka, { comando: 'read' });
    assert.strictEqual(x.status, 503, x.texto); sinDatos(x);
    assert.strictEqual(JSON.parse(x.texto).codigo, 'firmas');
    assert.ok(x.headers['retry-after']);
  } finally { await h.cerrar(); }
});

// ── Un renombre a medias en el disco compartido no pierde el tablero ────────────────────────────────────────────
// En el disco compartido de Azure (y en Windows), renombrar el temporal encima de tablero.json falla con EACCES, EPERM o
// EBUSY si otro tiene el archivo abierto, y el destino puede quedar borrado igual. Casos: los cuatro de abajo.

/** Un fsp cuyo rename sobre tablero.json falla `veces` veces con `code` (`borra`: antes borra el destino, como SMB). */
function renombreQueFalla({ veces = Infinity, code = 'EACCES', borra = false } = {}) {
  let fallas = 0;
  return {
    ...fs.promises,
    rename: async (a, b) => {
      if (b.endsWith(`${path.sep}tablero.json`) && fallas < veces) {
        fallas++;
        if (borra) { try { fs.unlinkSync(b); } catch { /* ya no estaba */ } }
        throw Object.assign(new Error('archivo abierto por otro'), { code });
      }
      return fs.promises.rename(a, b);
    },
    fallas: () => fallas,
  };
}
/** Un fsp cuyo rename sobre tablero.json se hace, pero la primera vez avisa EACCES igual (el disco compartido lo hace). */
function renombreQueSeHaceYAvisa() {
  let avisos = 0;
  return { ...fs.promises, rename: async (a, b) => { await fs.promises.rename(a, b); if (b.endsWith(`${path.sep}tablero.json`) && avisos++ === 0) throw Object.assign(new Error('avisa igual'), { code: 'EACCES' }); } };
}
const temporales = (dir) => fs.readdirSync(path.join(dir, 'board')).filter((f) => f.endsWith('.tmp'));

test('T35 SharedBoard_RenombreOcupado_Reintenta @story-8.340 @ac-6', async () => {
  // 🔴 rojo si: un EACCES pasajero del disco compartido hace fallar el cambio en vez de reintentar el renombre
  for (const code of ['EACCES', 'EPERM', 'EBUSY']) {
    const dir = tmp('tb-');
    sembrar(dir, [F1]);
    const fsp = renombreQueFalla({ veces: 2, code });
    const r = await pide(tablero(dir, { fsp }), { comando: 'set', id: 'T-1', campos: { nota: 'entra al tercer intento' } });
    assert.strictEqual(r.status, 200, `${code}: ${JSON.stringify(r.cuerpo)}`);
    assert.strictEqual(fila(dir, 'T-1').nota, 'entra al tercer intento', code);
    assert.strictEqual(fsp.fallas(), 2, code);
    assert.deepStrictEqual(temporales(dir), [], code);
  }
});

test('T36 SharedBoard_RenombreBorraElDestino_NoDiceQuedoComoEstaba_YSeRecupera @story-8.340 @ac-6', async () => {
  // 🔴 rojo si: el renombre que falla después de borrar tablero.json deja el sitio sin tablero, borra el temporal o le
  // contesta al cliente «quedó como estaba»
  const dir = tmp('tb-');
  sembrar(dir, [F1]);
  const r = await pide(tablero(dir, { fsp: renombreQueFalla({ borra: true }) }), { comando: 'set', id: 'T-1', campos: { nota: 'el cambio' } });
  assert.strictEqual(r.cuerpo.codigo, 'disco');
  assert.doesNotMatch(r.cuerpo.motivo, /quedó como estaba/);
  assert.match(r.cuerpo.motivo, /EACCES.*temporal/);
  assert.ok(!fs.existsSync(path.join(dir, 'board', 'tablero.json')), 'el disco compartido lo borró');
  assert.strictEqual(temporales(dir).length, 1, 'el temporal con el tablero queda');
  // la próxima lectura lo recupera: el tablero vuelve, con el cambio, y sin temporales
  const logs = [];
  const tb = tablero(dir, { log: (l) => logs.push(l) });
  const leido = await pide(tb, { comando: 'read' });
  assert.strictEqual(leido.status, 200, JSON.stringify(leido.cuerpo));
  assert.strictEqual(leido.cuerpo.filas.find((x) => x.id === 'T-1').nota, 'el cambio');
  assert.deepStrictEqual(temporales(dir), []);
  assert.ok(logs.some((l) => /recuperé tablero\.json del temporal/.test(l)), logs.join('\n'));
  assert.ok(historia(dir).some((h) => h.comando === 'recuperado'), 'la recuperación queda en la historia');
  assert.strictEqual(leer(dir, 'estado.json').temporal, undefined, 'el estado ya no lo anota');
  // la máquina que repite el mismo pedido recibe la respuesta guardada, sin aplicarlo dos veces
  const repetido = tablero(dir, { fsp: renombreQueFalla({ borra: true }) });
  const r1 = await repetido.atender({ zona: ZONA, pedido: 'el-mismo', comando: 'set', id: 'T-1', campos: { nota: 'repetido' } }, QUIEN_A);
  assert.strictEqual(r1.cuerpo.codigo, 'disco');
  const r2 = await tablero(dir).atender({ zona: ZONA, pedido: 'el-mismo', comando: 'set', id: 'T-1', campos: { nota: 'repetido' } }, QUIEN_A);
  assert.strictEqual(r2.status, 200, JSON.stringify(r2.cuerpo));
  assert.strictEqual(fila(dir, 'T-1').nota, 'repetido');
  // un alta que queda en el temporal no devuelve su número: recuperada, el próximo número es otro
  const alta = tmp('tb-');
  sembrar(alta, [F1]);
  const nueva = await pide(tablero(alta, { fsp: renombreQueFalla({ borra: true }) }), { comando: 'add', campos: { estado: 'sin-empezar', titulo: 'Nueva' } });
  assert.strictEqual(nueva.cuerpo.codigo, 'disco');
  assert.strictEqual(leer(alta, 'tablero-numeros.json').ultimo, 2, 'el contador no vuelve');
  const tbAlta = tablero(alta);
  assert.ok((await pide(tbAlta, { comando: 'read' })).cuerpo.filas.some((x) => x.id === 'T-2'));
  assert.strictEqual((await pide(tbAlta, { comando: 'add', campos: { estado: 'sin-empezar', titulo: 'Otra' } })).cuerpo.id, 'T-3');
  // la vista que dibuja la oficina también lo recupera
  const otro = tmp('tb-');
  sembrar(otro, [F1]);
  await pide(tablero(otro, { fsp: renombreQueFalla({ borra: true }) }), { comando: 'set', id: 'T-1', campos: { nota: 'otro cambio' } });
  const v = await tablero(otro).vista();
  assert.strictEqual(v.estado, 'cargado');
  assert.strictEqual(v.raw.pendientes.find((x) => x.id === 'T-1').nota, 'otro cambio');
});

test('T37 SharedBoard_RenombreFallaConElDestinoIntacto_QuedoComoEstaba @story-8.340 @ac-6', async () => {
  // 🔴 rojo si: con el renombre fallando siempre y tablero.json intacto, el sitio no dice que quedó como estaba, o deja
  // el temporal; y un temporal viejo no pisa un tablero que está
  const dir = tmp('tb-');
  sembrar(dir, [F1]);
  const antes = fs.readFileSync(path.join(dir, 'board', 'tablero.json'), 'utf8');
  const r = await pide(tablero(dir, { fsp: renombreQueFalla() }), { comando: 'set', id: 'T-1', campos: { nota: 'no entra' } });
  assert.strictEqual(r.cuerpo.codigo, 'disco');
  assert.match(r.cuerpo.motivo, /EACCES.*quedó como estaba/);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'board', 'tablero.json'), 'utf8'), antes);
  assert.deepStrictEqual(temporales(dir), []);
  fs.writeFileSync(path.join(dir, 'board', 'tablero.json.999.abcd1234.tmp'), JSON.stringify({ pendientes: [] }));
  const leido = await pide(tablero(dir), { comando: 'read' });
  assert.deepStrictEqual(leido.cuerpo.filas.map((x) => x.id), ['T-1'], 'con tablero.json en el disco, el temporal no se usa');
  // un temporal que nadie anotó no resucita un tablero perdido: el sitio dice que lo perdió
  fs.unlinkSync(path.join(dir, 'board', 'tablero.json'));
  assert.strictEqual((await pide(tablero(dir), { comando: 'read' })).cuerpo.codigo, 'tablero_perdido');
  // y con el tablero de vuelta, la primera escritura buena borra los temporales viejos
  const otro = tmp('tb-');
  sembrar(otro, [F1]);
  fs.writeFileSync(path.join(otro, 'board', 'tablero.json.999.abcd1234.tmp'), JSON.stringify({ pendientes: [] }));
  assert.strictEqual((await pide(tablero(otro), { comando: 'set', id: 'T-1', campos: { nota: 'buena' } })).status, 200);
  assert.deepStrictEqual(temporales(otro), []);
});

test('T38 SharedBoard_Vista_EsperaLaEscritura @story-8.340 @ac-6', async () => {
  // 🔴 rojo si: la vista de la oficina lee tablero.json mientras una escritura lo renombra (el archivo abierto es lo que
  // hace fallar el renombre en el disco compartido)
  const dir = tmp('tb-');
  sembrar(dir, [F1]);
  let soltar;
  const espera = new Promise((res) => { soltar = res; });
  const fsp = { ...fs.promises, rename: async (a, b) => { if (b.endsWith(`${path.sep}tablero.json`)) await espera; return fs.promises.rename(a, b); } };
  const tb = tablero(dir, { fsp });
  const cambio = pide(tb, { comando: 'set', id: 'T-1', campos: { nota: 'durante la vista' } });
  await new Promise((res) => setTimeout(res, 20));
  let vista = null;
  const v = tb.vista().then((x) => { vista = x; });
  await new Promise((res) => setTimeout(res, 20));
  assert.strictEqual(vista, null, 'la vista espera a que termine la escritura');
  soltar();
  await cambio;
  await v;
  assert.strictEqual(vista.raw.pendientes.find((x) => x.id === 'T-1').nota, 'durante la vista');
});

test('T39 SharedBoard_RenombreHechoQueAvisaError_EsExito @story-8.340 @ac-6', async () => {
  // 🔴 rojo si: un renombre que se hizo pero avisó EACCES se toma por falla, el contador vuelve y el tablero queda con un
  // número más alto que el último dado (desde ahí, todo alta y todo cambio se rechaza)
  const dir = tmp('tb-');
  sembrar(dir, [F1]);
  const r = await pide(tablero(dir, { fsp: renombreQueSeHaceYAvisa() }), { comando: 'add', campos: { estado: 'sin-empezar', titulo: 'Nueva' } });
  assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
  assert.strictEqual(r.cuerpo.id, 'T-2');
  assert.strictEqual(leer(dir, 'tablero-numeros.json').ultimo, 2);
  const tb = tablero(dir);
  assert.strictEqual((await pide(tb, { comando: 'add', campos: { estado: 'sin-empezar', titulo: 'Otra' } })).cuerpo.id, 'T-3');
  assert.strictEqual((await pide(tb, { comando: 'set', id: 'T-2', campos: { nota: 'anda' } })).status, 200);
});

test('T718a SharedBoard_Read_TraeLaVersionDelArnesDeCadaOficina @t-718', async () => {
  // 🔴 mutación: la lectura sin `arneses` (board.js check no puede nombrar las máquinas atrasadas), o una lista que
  // falla y tumba la lectura entera
  const dir = tmp('tb-');
  sembrar(dir, [F1]);
  const registro = [];
  const tb = tablero(dir, { log: (l) => registro.push(l) });
  // sin centro de oficinas, la lectura sale como siempre, sin la lista
  assert.ok(!Object.hasOwn((await pide(tb, { comando: 'read' })).cuerpo, 'arneses'), 'sin centro no hay lista');
  const lista = [{ maquina: 'maquina-a', version: '2026.12.10.1', conectada: true }, { maquina: 'maquina-b', version: null, conectada: false }];
  const pidieron = [];
  tb.conArneses((quien) => { pidieron.push(quien); return lista; });
  const r = await pide(tb, { comando: 'read' });
  assert.deepStrictEqual(pidieron, [QUIEN_A], 'la lista se pide para la clave que lee: cada una ve sólo las oficinas que le tocan');
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.cuerpo.arneses, lista);
  assert.deepStrictEqual(r.cuerpo.filas.map((x) => x.id), ['T-1']);
  // si el centro falla, la lectura sale igual, sin la lista y diciendo que no supo (no es un sitio viejo), y queda anotado
  tb.conArneses(() => { throw new Error('se rompió'); });
  const s = await pide(tb, { comando: 'read' });
  assert.strictEqual(s.status, 200);
  assert.ok(!Object.hasOwn(s.cuerpo, 'arneses'));
  assert.strictEqual(s.cuerpo.arnesesNoSe, 'el sitio no pudo leer las oficinas');
  assert.ok(registro.some((l) => /no pude leer las versiones de las oficinas \(se rompió\)/.test(l)), registro.join('\n'));
  // lo mismo si lo que devuelve no es una lista
  tb.conArneses(() => ({ no: 'lista' }));
  const n = await pide(tb, { comando: 'read' });
  assert.ok(!Object.hasOwn(n.cuerpo, 'arneses'));
  assert.strictEqual(n.cuerpo.arnesesNoSe, 'el sitio no pudo leer las oficinas');
  assert.ok(registro.some((l) => /no vinieron como una lista/.test(l)), registro.join('\n'));
});

test('T718b LiveBoard_LaFotoDiceSuVersion_LaLecturaLaDevuelve @t-718', async () => {
  // 🔴 mutación: el centro de las oficinas no le pasa al tablero la versión de cada foto (la lectura sale sin ella o
  // con null), la foto pierde `meta.arnes` al limpiarse en el sitio, o la lista no respeta quién ve qué oficinas
  const WS = require(path.join(ROOT, 'scripts', 'tools', 'office', 'vendor', 'ws'));
  const hasta = async (fn, ms, que) => {
    const t0 = Date.now();
    for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`no llegó ${que}`); await pausa(25); }
  };
  const h = await montar();
  const abiertas = [];
  /** La máquina conectada a las oficinas con su clave: `{ k, foto(data) }`. */
  const conectar = async (nombre) => {
    const k = h.maquinaAprobada(nombre);
    const ws = new WS(`${h.base.replace('http', 'ws')}/live/machine`);
    abiertas.push(ws);
    const msgs = [];
    ws.on('message', (m) => { try { msgs.push(JSON.parse(String(m))); } catch { /* no es JSON */ } });
    ws.on('error', () => {});
    const reto = await hasta(() => msgs.find((m) => m.type === 'challenge'), 3000, 'el desafío');
    const firma = crypto.sign(null, Buffer.from(F.signedText(h.base, reto.nonce)), crypto.createPrivateKey(k.privateKey)).toString('base64');
    ws.send(JSON.stringify({ type: 'auth', publicKey: k.publicKey, fingerprint: k.fingerprint, signature: firma }));
    await hasta(() => msgs.some((m) => m.type === 'ack'), 3000, 'el ack');
    return { k, foto: (data) => ws.send(JSON.stringify({ type: 'foto', data: { agents: [], free: [], unreadable: [], ...data } })) };
  };
  const lista = async (k) => (await h.board(k, { comando: 'read' })).json.arneses;
  try {
    sembrar(h.dir, [F1]);
    const a = await conectar('maquina-a');
    // antes de la primera foto, la máquina no tiene oficina: la lista está vacía
    assert.deepStrictEqual(await lista(a.k), []);
    a.foto({ meta: { arnes: '2026.12.10.1' } });
    const arneses = await hasta(async () => { const l = await lista(a.k); return l && l.length ? l : null; }, 3000, 'la versión en la lectura');
    assert.deepStrictEqual(arneses, [{ maquina: 'maquina-a', version: '2026.12.10.1', conectada: true }]);
    // la máquina de otra persona: con la perilla en «maintainers», cada una ve sólo las suyas, como en la página
    const b = await conectar('maquina-b');
    b.foto({});
    await hasta(async () => { const l = await lista(b.k); return l && l.length ? l : null; }, 3000, 'la foto de la otra');
    assert.deepStrictEqual(await lista(b.k), [{ maquina: 'maquina-b', version: null, conectada: true }], 'una foto sin la versión (un arnés de antes) sale con null');
    assert.deepStrictEqual((await lista(a.k)).map((x) => x.maquina), ['maquina-a'], 'la de otra persona no le llega');
    // con la perilla abierta a todos, las dos
    h.fuentes.st.config = { ...h.fuentes.st.config, site: { ...h.fuentes.st.config.site, offices: { visibility: 'everyone' } } };
    assert.deepStrictEqual((await lista(a.k)).map((x) => x.maquina), ['maquina-a', 'maquina-b']);
    // la que se desconecta sigue en la lista, sin conexión
    abiertas[1].close();
    const sinConexion = await hasta(async () => { const l = await lista(a.k); const x = l.find((y) => y.maquina === 'maquina-b'); return x && x.conectada === false ? x : null; }, 3000, 'la desconexión');
    assert.deepStrictEqual(sinConexion, { maquina: 'maquina-b', version: null, conectada: false });
  } finally { for (const ws of abiertas) ws.close(); await h.cerrar(); }
});

test('T2097 LiveBoard_Archivos_LaOtraMaquinaVeQuienLosTiene @ficha-T-2097', async () => {
  // 🔴 mutación: el sitio manda el pedido al tablero (lo rechaza como comando desconocido), devuelve los archivos de la
  // propia máquina, o los de una oficina que la persona de la clave no ve
  const WS = require(path.join(ROOT, 'scripts', 'tools', 'office', 'vendor', 'ws'));
  const hasta = async (fn, ms, que) => {
    const t0 = Date.now();
    for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`no llegó ${que}`); await pausa(25); }
  };
  const h = await montar();
  const abiertas = [];
  const conectar = async (nombre) => {
    const k = h.maquinaAprobada(nombre);
    const ws = new WS(`${h.base.replace('http', 'ws')}/live/machine`);
    abiertas.push(ws);
    const msgs = [];
    ws.on('message', (m) => { try { msgs.push(JSON.parse(String(m))); } catch { /* no es JSON */ } });
    ws.on('error', () => {});
    const reto = await hasta(() => msgs.find((m) => m.type === 'challenge'), 3000, 'el desafío');
    const firma = crypto.sign(null, Buffer.from(F.signedText(h.base, reto.nonce)), crypto.createPrivateKey(k.privateKey)).toString('base64');
    ws.send(JSON.stringify({ type: 'auth', publicKey: k.publicKey, fingerprint: k.fingerprint, signature: firma }));
    await hasta(() => msgs.some((m) => m.type === 'ack'), 3000, 'el ack');
    return { k, foto: (data) => ws.send(JSON.stringify({ type: 'foto', data: { agents: [], free: [], unreadable: [], ...data } })) };
  };
  const archivos = async (k) => { const r = await h.board(k, { comando: 'archivos' }); assert.strictEqual(r.status, 200, r.texto); return r.json.value; };
  try {
    sembrar(h.dir, [F1]);
    // con la perilla abierta a todos, como una organización donde las máquinas son de la misma persona o se ven
    h.fuentes.st.config = { ...h.fuentes.st.config, site: { ...h.fuentes.st.config.site, offices: { visibility: 'everyone' } } };
    const a = await conectar('maquina-a');
    const b = await conectar('maquina-b');
    assert.deepStrictEqual(await archivos(a.k), [], 'sin fotos con archivos, nada');
    a.foto({ archivos: [{ sesion: 'Pepe', archivos: ['Backend/src/a.js'] }] });
    b.foto({ archivos: [{ sesion: 'Kiko', archivos: ['Backend/src/app.js'] }] });
    const deA = await hasta(async () => { const v = await archivos(a.k); return v.length ? v : null; }, 3000, 'los archivos de B');
    assert.deepStrictEqual(deA, [{ maquina: 'maquina-b', sesiones: [{ sesion: 'Kiko', archivos: ['Backend/src/app.js'] }] }], 'sólo los de la otra');
    assert.deepStrictEqual(await archivos(b.k), [{ maquina: 'maquina-a', sesiones: [{ sesion: 'Pepe', archivos: ['Backend/src/a.js'] }] }]);
    // con la perilla en «maintainers», la máquina de otra persona no recibe los de una oficina que no ve
    h.fuentes.st.config = { ...h.fuentes.st.config, site: { ...h.fuentes.st.config.site, offices: { visibility: 'maintainers' } } };
    assert.deepStrictEqual(await archivos(b.k), []);
    // el tablero no se tocó: la lectura sigue con su fila
    const leido = await h.board(a.k, { comando: 'read' });
    assert.strictEqual(leido.status, 200, leido.texto);
  } finally { for (const ws of abiertas) ws.close(); await h.cerrar(); }
});

// ── El mismo hecho, mandado por varias máquinas con claves distintas ─────────────────────────────────────────────

test('T1633a SharedBoard_Sync_SinDeclararDeVariasMaquinas_NoVaYViene @T-1633: una ficha de la puerta atada a una historia recibe el mismo «sin-declarar» de tres máquinas con claves distintas, vuelta tras vuelta: conserva su detalle y su historia, el aviso entra una vez por pedido y después el sitio no la mueve más', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [{ id: 'T-1', titulo: 'Una deuda', estado: 'sin-empezar', grupo: 'Más adelante', tema: 'pendiente/deuda', alta: '2026-12-01', nota: 'lo que falta · [nota 03/12 09:00, Mas-7] la ató a la historia 10.36 · historia 10.36' }]);
  const tb = tablero(dir);
  const corto = { tipo: 'sin-declarar', tarea: 'T-1', clave: 'sin-declarar:repo-a#3003', pedido: { repo: 'repo-a', numero: 3003 }, at: AHORA - 120000 };
  const largo = { tipo: 'sin-declarar', tarea: 'T-1', clave: 'sin-declarar:repo-a#3001,repo-a#3003', pedido: { repo: 'repo-a', numero: 3001 }, at: AHORA - 60000 };
  const movidas = [];
  for (let vuelta = 0; vuelta < 4; vuelta++) {
    for (const [f, quien] of [[corto, QUIEN_A], [largo, QUIEN_B], [corto, QUIEN_A2]]) {
      const r = await pide(tb, { comando: 'sync', facts: [f] }, quien);
      assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
      movidas.push(r.cuerpo.movidas);
    }
  }
  assert.deepStrictEqual(movidas, [1, 1, ...Array(10).fill(0)], 'cada pedido avisa una vez; lo ya dicho no mueve la fila');
  const f = fila(dir, 'T-1');
  assert.match(f.nota, /^lo que falta · \[nota 03\/12 09:00, Mas-7\] la ató a la historia 10\.36 · \[nota 04\/12 09:58, oficina\] entró #3003 sin declararla: cerrala o seguila · \[nota 04\/12 09:59, oficina\] entró #3001 sin declararla: cerrala o seguila · historia 10\.36$/);
  assert.deepStrictEqual([f.estado, f.ultimoHecho.clave, f.ultimoHecho.maquina], ['riesgo', 'sin-declarar:repo-a#3001,repo-a#3003', 'maquina-b']);
  assert.strictEqual(leer(dir, 'tablero-hechos.json').length, 2, 'el registro de hechos del sitio no se llena con el mismo hecho');
  // la persona la sigue a mano: lo ya dicho no la vuelve a frenar, desde ninguna máquina
  assert.strictEqual((await pide(tb, { comando: 'set', id: 'T-1', campos: { estado: 'curso' } })).status, 200);
  for (const [h, quien] of [[corto, QUIEN_A], [largo, QUIEN_B]]) assert.strictEqual((await pide(tb, { comando: 'sync', facts: [h] }, quien)).cuerpo.movidas, 0);
  assert.strictEqual(fila(dir, 'T-1').estado, 'curso');
  // otro pedido que entra sin declararla sí es un hecho nuevo, aunque dos máquinas lo cuenten con listas que no se contienen
  const otroA = { ...corto, clave: 'sin-declarar:repo-a#3003,repo-a#3050', pedido: { repo: 'repo-a', numero: 3050 }, at: AHORA - 30000 };
  const otroB = { ...largo, clave: 'sin-declarar:repo-a#3001,repo-a#3050', pedido: { repo: 'repo-a', numero: 3050 }, at: AHORA - 30000 };
  const tras = [];
  for (const [h, quien] of [[otroA, QUIEN_A], [otroB, QUIEN_B], [otroA, QUIEN_A], [otroB, QUIEN_B]]) tras.push((await pide(tb, { comando: 'sync', facts: [h] }, quien)).cuerpo.movidas);
  assert.deepStrictEqual(tras, [1, 0, 0, 0]);
  const g = fila(dir, 'T-1');
  assert.deepStrictEqual([g.estado, g.ultimoHecho.clave], ['riesgo', 'sin-declarar:repo-a#3001,repo-a#3003,repo-a#3050']);
  assert.match(g.nota, /^lo que falta · .* · \[nota 04\/12 09:59, oficina\] entró #3050 sin declararla: cerrala o seguila · historia 10\.36$/);
  assert.strictEqual(g.nota.split('entró #3050').length, 2, 'una sola vez');
});

test('T1633b SharedBoard_Sync_SinDeclararDeVariasMaquinas_FilaDeTrabajo @T-1633: en una fila de trabajo el mismo «sin-declarar» con claves distintas tampoco va y viene', async () => {
  const dir = tmp('tb-');
  sembrar(dir, [{ ...F1, estado: 'curso' }]);
  const tb = tablero(dir);
  const hechoDe = (clave, numero) => ({ tipo: 'sin-declarar', tarea: 'T-1', clave: `sin-declarar:${clave}`, pedido: { repo: 'repo-a', numero }, at: AHORA - 60000 });
  const movidas = [];
  for (const [h, quien] of [[hechoDe('repo-a#7,repo-a#9', 9), QUIEN_A], [hechoDe('repo-a#9', 9), QUIEN_B], [hechoDe('repo-a#7,repo-a#9', 9), QUIEN_A], [hechoDe('repo-a#7', 7), QUIEN_B]]) movidas.push((await pide(tb, { comando: 'sync', facts: [h] }, quien)).cuerpo.movidas);
  assert.deepStrictEqual(movidas, [1, 0, 0, 0]);
  const f = fila(dir, 'T-1');
  assert.deepStrictEqual([f.estado, f.nota, f.ultimoHecho.clave, f.ultimoHecho.maquina], ['riesgo', 'entró #9 sin declararla: cerrala o seguila', 'sin-declarar:repo-a#7,repo-a#9', 'maquina-a']);
});

// ── El renombre que falla en tablero.json y en estado.json no hace decir «sin tablero, migralo» (T-2087) ──────────

/** Un fsp cuyo rename sobre cualquiera de `nombres` borra el destino y falla con EACCES, como el disco compartido. */
function renombreQueBorraYFalla(nombres) {
  return {
    ...fs.promises,
    rename: async (a, b) => {
      if (nombres.includes(path.basename(b))) {
        try { fs.unlinkSync(b); } catch { /* ya no estaba */ }
        throw Object.assign(new Error('archivo abierto por otro'), { code: 'EACCES' });
      }
      return fs.promises.rename(a, b);
    },
  };
}

test('T2087a SharedBoard_RenombreFallaEnTableroYEstado_LaLecturaTraeElTablero @T-2087', async () => {
  // 🔴 rojo si: con tablero.json y estado.json borrados por el renombre que falla (el temporal quedó sin anotar), la
  // lectura siguiente contesta «sin tablero» o «perdido» en vez de traer el tablero del temporal
  const casos = [
    [{ comando: 'set', id: 'T-1', campos: { nota: 'el cambio' } }, (filas) => filas.find((x) => x.id === 'T-1').nota === 'el cambio'],
    [{ comando: 'add', campos: { estado: 'sin-empezar', titulo: 'Nueva' } }, (filas) => filas.some((x) => x.id === 'T-2')],
  ];
  for (const [cambio, trae] of casos) {
    const dir = tmp('tb-');
    sembrar(dir, [F1]);
    const r = await pide(tablero(dir, { fsp: renombreQueBorraYFalla(['tablero.json', 'estado.json']) }), cambio);
    assert.strictEqual(r.cuerpo.codigo, 'disco', cambio.comando);
    for (const n of ['tablero.json', 'estado.json']) assert.ok(!fs.existsSync(path.join(dir, 'board', n)), `${cambio.comando}: el disco borró ${n}`);
    assert.strictEqual(temporales(dir).length, 1, cambio.comando);
    const tb = tablero(dir);
    const leido = await pide(tb, { comando: 'read' });
    assert.strictEqual(leido.status, 200, `${cambio.comando}: ${JSON.stringify(leido.cuerpo)}`);
    assert.ok(trae(leido.cuerpo.filas), `${cambio.comando}: trae el cambio`);
    assert.deepStrictEqual(temporales(dir), [], cambio.comando);
    assert.ok(historia(dir).some((h) => h.comando === 'recuperado'), `${cambio.comando}: queda en la historia`);
    if (cambio.comando === 'add') assert.strictEqual((await pide(tb, { comando: 'add', campos: { estado: 'sin-empezar', titulo: 'Otra' } })).cuerpo.id, 'T-3', 'el número no se repite');
  }
  // la vista de la oficina también lo trae
  const otro = tmp('tb-');
  sembrar(otro, [F1]);
  await pide(tablero(otro, { fsp: renombreQueBorraYFalla(['tablero.json', 'estado.json']) }), { comando: 'set', id: 'T-1', campos: { nota: 'otro' } });
  assert.strictEqual((await tablero(otro).vista()).estado, 'cargado');
  // un temporal sin anotar más viejo que el contador, o dos, no se toman: el sitio dice que lo perdió
  const viejo = tmp('tb-');
  sembrar(viejo, [F1], { ultimo: 5 });
  fs.unlinkSync(path.join(viejo, 'board', 'tablero.json'));
  fs.unlinkSync(path.join(viejo, 'board', 'estado.json'));
  fs.writeFileSync(path.join(viejo, 'board', 'tablero.json.1.0badc0de.tmp'), JSON.stringify({ pendientes: [F1] }));
  assert.strictEqual((await pide(tablero(viejo), { comando: 'read' })).cuerpo.codigo, 'tablero_perdido', 'más viejo que el contador');
  // uno de antes de un cambio que sí entró (un borrado de temporales que falló) tampoco: la historia es más nueva
  const huerfano = tmp('tb-');
  sembrar(huerfano, [F1]);
  const tbH = tablero(huerfano);
  const tmpH = path.join(huerfano, 'board', 'tablero.json.1.0badc0de.tmp');
  fs.writeFileSync(tmpH, JSON.stringify({ pendientes: [F1] }));
  fs.utimesSync(tmpH, new Date(Date.now() - 3600000), new Date(Date.now() - 3600000));
  await tbH.atender({ zona: ZONA, pedido: id(), comando: 'set', id: 'T-1', campos: { nota: 'entró' } }, QUIEN_A);
  fs.writeFileSync(tmpH, JSON.stringify({ pendientes: [F1] }));
  fs.utimesSync(tmpH, new Date(Date.now() - 3600000), new Date(Date.now() - 3600000));
  fs.unlinkSync(path.join(huerfano, 'board', 'tablero.json'));
  fs.unlinkSync(path.join(huerfano, 'board', 'estado.json'));
  assert.strictEqual((await pide(tablero(huerfano), { comando: 'read' })).cuerpo.codigo, 'tablero_perdido', 'más viejo que el último cambio');
  fs.writeFileSync(path.join(viejo, 'board', 'tablero.json.1.0badc0df.tmp'), JSON.stringify({ pendientes: [F1, { ...F2, id: 'T-5' }] }));
  const dos = await pide(tablero(viejo), { comando: 'read' });
  assert.strictEqual(dos.cuerpo.codigo, 'tablero_perdido', 'con dos no elige');
  assert.match(dos.cuerpo.motivo, /2 temporales/);
  assert.strictEqual(temporales(viejo).length, 2, 'no borra ninguno');
});

test('T2087b SharedBoard_ConRastros_NuncaOfreceMigrar @T-2087', async () => {
  // 🔴 rojo si: sin tablero.json ni estado.json, pero con un rastro de que hubo tablero, el sitio contesta «sin tablero,
  // listo para migrar»: seguir ese consejo desde una máquina con un tablero viejo pisa el del sitio
  const rastros = {
    'tablero-numeros.json': JSON.stringify({ ultimo: 5, dados: {} }),
    'historia.jsonl': '{"comando":"add"}\n',
    'migracion.json': '{}',
    'tablero.json.1.0badc0de.tmp': '{ roto',
  };
  for (const [nombre, contenido] of Object.entries(rastros)) {
    const dir = tmp('tb-');
    fs.mkdirSync(path.join(dir, 'board'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'board', nombre), contenido);
    const tb = tablero(dir);
    const r = await pide(tb, { comando: 'read' });
    assert.strictEqual(r.cuerpo.codigo, 'tablero_perdido', nombre);
    assert.doesNotMatch(r.cuerpo.motivo, /listo para migrar/, nombre);
    assert.strictEqual((await pide(tb, { comando: 'add', campos: { estado: 'sin-empezar', titulo: 'x' } })).cuerpo.codigo, 'tablero_perdido', nombre);
    assert.strictEqual((await tb.vista()).estado, 'tablero_perdido', nombre);
    assert.ok(!fs.existsSync(path.join(dir, 'board', 'tablero.json')), `${nombre}: no arrancó uno vacío`);
  }
  // y la migración de un tablero con el contador menor que el que quedó en el disco no entra
  const dir = tmp('tb-');
  fs.mkdirSync(path.join(dir, 'board'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'board', 'tablero-numeros.json'), JSON.stringify({ ultimo: 5, dados: {} }));
  const tb = tablero(dir);
  const t = `${JSON.stringify({ pendientes: [F1] }, null, 2)}\n`;
  const n = `${JSON.stringify({ ultimo: 1, dados: {} })}\n`;
  const indice = { tablero: { sha256: sha(t), bytes: Buffer.byteLength(t) }, numeros: { sha256: sha(n), bytes: Buffer.byteLength(n) } };
  assert.strictEqual((await pide(tb, { comando: 'migrar-parte', id: 'm1', n: 1, total: 2, archivo: 'tablero', trozo: t, huella: sha(t), indice })).status, 200);
  assert.strictEqual((await pide(tb, { comando: 'migrar-parte', id: 'm1', n: 2, total: 2, archivo: 'numeros', trozo: n, huella: sha(n) })).status, 200);
  const armado = await pide(tb, { comando: 'migrar-armar', id: 'm1' });
  assert.strictEqual(armado.cuerpo.codigo, 'regla', JSON.stringify(armado.cuerpo));
  assert.match(armado.cuerpo.reglas.join(' '), /T-1\).*menor.*T-5/);
});
