'use strict';
// platform-clickup.test.js — el conector de ClickUp (integrations/clickup/): la tarjeta de cada historia como una tarea de
// ClickUp, por la misma capa de plataforma que usan los demás conectores (scripts/lib/platform/platform.js).
//
// Lo que no se puede perder:
//   · sin token no se llama a la API: la respuesta dice cómo cargarlo;
//   · una lectura de varias páginas que se corta es «no medido», nunca la lista de las primeras;
//   · un cierre que falla a mitad de camino dice qué quedó hecho; uno cuya entrada de tiempo falla no hace nada más;
//   · un estado que la lista no tiene no llega a la API, y una tarea cerrada no se reabre sin pedirlo.
//
// stable-data: no toca la red; habla con scripts/tests/lib/fake-clickup.js, un servidor local.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const P = () => require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
const { arrancarClickupFalso } = require(path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-clickup.js'));
const CLICKUP = path.join(ROOT, 'integrations', 'clickup');

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };

const TOKEN = ['pk', '7001', 'prueba'].join('_');
const EQUIPO = '1234567';
const L = { story: '900100000001', bug: '900100000002', epic: '900100000003', otra: '900100000009' };
const ESTADOS = [{ status: 'Open', type: 'open' }, { status: 'in progress', type: 'custom' }, { status: 'done', type: 'done' }, { status: 'Closed', type: 'closed' }];
const YAML = `org: "${EQUIPO}"\nstate_active: "in progress"\nlists:\n  story: "${L.story}"\n  bug: "${L.bug}"\n  epic: "${L.epic}"\n`;

/** Una tarea de juguete. */
const tarea = (id, { lista = L.story, estado = 'Open', tags = [], asignados = [], parent = null } = {}) => ({
  id, name: `tarea ${id}`, status: { ...ESTADOS.find((s) => s.status === estado) }, list: { id: lista },
  tags: tags.map((name) => ({ name })), assignees: asignados, parent, url: `https://app.clickup.com/t/${id}`, time_estimate: null,
});

/**
 * Un árbol cuyo perfil manda los pedidos de trabajo a ClickUp, una casa vacía, la carpeta de integraciones con el
 * conector, el servidor de ClickUp de mentira y una carpeta de historias con su configuración.
 */
async function mundo(t, { st = {}, yaml = YAML, token = true } = {}) {
  const tree = tmp('arbol-');
  const home = tmp('casa-');
  const ints = tmp('plataformas-');
  if (fs.existsSync(CLICKUP)) fs.cpSync(CLICKUP, path.join(ints, 'clickup'), { recursive: true });
  fs.writeFileSync(path.join(tree, 'team-profile.json'), JSON.stringify({ integrations: { platform: { workItems: 'clickup' } } }));
  fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify({ version: 1 }));
  const historias = tmp('historias-');
  fs.mkdirSync(path.join(historias, '.tycon'));
  fs.writeFileSync(path.join(historias, '.tycon', 'work-items.yaml'), yaml);
  st.listas = st.listas || { [L.story]: { statuses: ESTADOS }, [L.bug]: { statuses: ESTADOS }, [L.epic]: { statuses: ESTADOS }, [L.otra]: { statuses: ESTADOS } };
  st.equipo = EQUIPO;
  const api = await arrancarClickupFalso({ token: TOKEN, st });
  t.after(() => api.cerrar());
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_HOME: path.join(home, '.tycon'), TYCON_INTEGRATIONS_DIR: ints, TYCON_TREE: tree, TYCON_CLICKUP_API_URL: api.base };
  for (const k of Object.keys(env)) if (/^TYCON_(ADO_ORG|PLATFORM|PROFILE|CLICKUP_TOKEN)$/.test(k)) delete env[k];
  if (token) env.TYCON_CLICKUP_TOKEN = TOKEN;
  const pedir = (op, args = {}) => P().run(op, { repoDir: historias, ...args }, { env });
  const de = (method, re) => api.llamadas.filter((l) => l.method === method && re.test(l.ruta));
  return { env, api, st: api.st, pedir, de, historias };
}

test('T1 ClickUp_CreaHistoria_EnListaDeHistorias @story-1.9 @ac-1', async (t) => {
  const m = await mundo(t);
  const r = await m.pedir('work-item.create', { type: 'Historia', title: 'Conector nuevo', description: 'qué hace', acceptance: '1. algo', tags: ['story-1.9', 'arnes'], estimate: { value: 16, unit: 'hours' } });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const posts = m.de('POST', /^\/list\/[^/]+\/task$/);
  assert.strictEqual(posts.length, 1);
  assert.strictEqual(posts[0].ruta, `/list/${L.story}/task`, 'a la lista de historias');
  assert.strictEqual(posts[0].auth, TOKEN, 'con el token en la cabecera');
  assert.strictEqual(posts[0].cuerpo.time_estimate, 16 * 3600 * 1000, 'la estimación en milisegundos');
  assert.deepStrictEqual([...posts[0].cuerpo.tags].sort(), ['arnes', 'story-1.9']);
  assert.match(posts[0].cuerpo.markdown_description, /qué hace[\s\S]*1\. algo/, 'la descripción lleva los criterios');
  assert.strictEqual(posts[0].cuerpo.status, undefined, 'el estado inicial lo pone la lista');
  assert.strictEqual(typeof r.value.id, 'string');
  assert.ok(m.st.tareas[r.value.id], 'la respuesta trae el id de la tarea creada');
  assert.strictEqual(r.value.estimateAs, 'field');
  assert.match(r.summary, new RegExp(`#${r.value.id} creado en ClickUp`));
});

test('T2 ClickUp_CreaError_EnListaDeErrores @story-1.9 @ac-2', async (t) => {
  const m = await mundo(t);
  const r = await m.pedir('work-item.create', { type: 'Error', title: 'Algo roto' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(m.de('POST', /^\/list\/[^/]+\/task$/).map((l) => l.ruta), [`/list/${L.bug}/task`]);
  const e = await m.pedir('work-item.create', { type: 'Bug', title: 'Otro roto' });
  assert.strictEqual(e.ok, true);
  assert.strictEqual(m.de('POST', /^\/list\/[^/]+\/task$/)[1].ruta, `/list/${L.bug}/task`, 'Bug también va a la de errores');
});

test('T3 ClickUp_Epico_EnlazaTarea @story-1.9 @ac-3', async (t) => {
  const m = await mundo(t, { st: { tareas: { ep001: tarea('ep001', { lista: L.epic }) } }, yaml: `${YAML}epic_links:\n  "4": "ep001"\n` });
  // por su id
  const a = await m.pedir('work-item.create', { title: 'con épico', epic: 'ep001' });
  assert.strictEqual(a.ok, true, JSON.stringify(a));
  assert.deepStrictEqual(m.st.enlaces, [{ de: a.value.id, a: 'ep001' }], 'un enlace entre tareas');
  assert.strictEqual(m.st.tareas[a.value.id].parent, null, 'no es subtarea');
  // por el número de la épica, que epic_links traduce
  const b = await m.pedir('work-item.create', { title: 'con épica 4', epic: 4 });
  assert.strictEqual(b.ok, true);
  assert.deepStrictEqual(m.st.enlaces[1], { de: b.value.id, a: 'ep001' });
  // un épico que no existe: la tarea igual se crea, y el aviso lo dice
  const c = await m.pedir('work-item.create', { title: 'épico perdido', epic: 'zz999' });
  assert.strictEqual(c.ok, true);
  assert.ok(m.st.tareas[c.value.id], 'la tarea existe');
  assert.ok(c.value.warnings.some((w) => /zz999/.test(w)), JSON.stringify(c.value.warnings));
  assert.strictEqual(m.st.enlaces.length, 2);
  // un enlace que la API rechaza: aviso, y la tarea queda con su id
  m.st.fallar.push({ method: 'POST', ruta: /^\/task\/[^/]+\/link\/ep001$/, status: 500 });
  const d = await m.pedir('work-item.create', { title: 'enlace roto', epic: 'ep001' });
  assert.strictEqual(d.ok, true, JSON.stringify(d));
  assert.ok(m.st.tareas[d.value.id]);
  assert.ok(d.value.warnings.some((w) => /ep001/.test(w) && new RegExp(d.value.id).test(w)), JSON.stringify(d.value.warnings));
});

test('T4 ClickUp_Update_PasaAEstadoActivo @story-1.9 @ac-4', async (t) => {
  const m = await mundo(t, { st: { tareas: { a1: tarea('a1') } } });
  const r = await m.pedir('work-item.update', { id: 'a1', state: 'in progress' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const puts = m.de('PUT', /^\/task\/a1$/);
  assert.strictEqual(puts.length, 1);
  assert.strictEqual(puts[0].cuerpo.status, 'in progress');
  assert.strictEqual(r.value.previo, 'Open');
  assert.strictEqual(r.value.estado, 'in progress');
  assert.strictEqual(r.value.changed, true);
  // sin estado en el pedido, el de la configuración (state_active)
  m.st.tareas.a2 = tarea('a2');
  const s = await m.pedir('work-item.update', { id: 'a2' });
  assert.strictEqual(s.ok, true);
  assert.strictEqual(m.st.tareas.a2.status.status, 'in progress');
});

test('T5 ClickUp_Close_RegistraHorasSinCambiarEstado @story-1.9 @ac-5', async (t) => {
  const m = await mundo(t, { st: { tareas: { a1: tarea('a1', { estado: 'in progress' }) } } });
  const r = await m.pedir('work-item.close', { id: 'a1', hours: 3.5, comment: 'Historia cerrada' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(m.st.entradas.length, 1);
  assert.strictEqual(m.st.entradas[0].tid, 'a1');
  assert.strictEqual(m.st.entradas[0].duration, 3.5 * 3600 * 1000, 'la duración en milisegundos');
  assert.strictEqual(m.st.entradas[0].equipo, EQUIPO, 'en el workspace de la configuración');
  assert.deepStrictEqual(m.st.comentarios, [{ tarea: 'a1', texto: 'Historia cerrada' }]);
  // en este orden: las horas, después el comentario
  const orden = m.api.llamadas.map((l) => l.ruta).filter((x) => /time_entries|comment/.test(x));
  assert.deepStrictEqual(orden, [`/team/${EQUIPO}/time_entries`, '/task/a1/comment']);
  assert.strictEqual(m.de('PUT', /^\/task\//).length, 0, 'sin state_closed, el estado no cambia');
  assert.strictEqual(r.value.hoursAs, 'field');
  assert.strictEqual(r.value.hours, 3.5);
});

test('T6 ClickUp_Close_ConStateClosed_CambiaEstado @story-1.9 @ac-5', async (t) => {
  const m = await mundo(t, { st: { tareas: { a1: tarea('a1', { estado: 'in progress' }) } }, yaml: `${YAML}state_closed: "Closed"\n` });
  const r = await m.pedir('work-item.close', { id: 'a1', hours: 2, comment: 'cerrada' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(m.st.entradas.length, 1);
  const puts = m.de('PUT', /^\/task\/a1$/);
  assert.strictEqual(puts.length, 1);
  assert.strictEqual(puts[0].cuerpo.status, 'Closed');
  assert.strictEqual(m.st.tareas.a1.status.status, 'Closed');
  // el cambio de estado es el último paso
  const ultimo = m.api.llamadas.filter((l) => l.method !== 'GET').pop();
  assert.strictEqual(ultimo.method, 'PUT');
});

test('T7 ClickUp_Find_TodasLasPaginas @story-1.9 @ac-6', async (t) => {
  const tareas = {
    f1: tarea('f1', { tags: ['story-1.9'] }), f2: tarea('f2', { tags: ['story-1.9'], estado: 'done' }),
    f3: tarea('f3', { tags: ['story-1.9'], estado: 'Closed' }), f4: tarea('f4', { tags: ['story-1.9'], parent: 'f1' }),
    f5: tarea('f5', { tags: ['story-1.9'], lista: L.bug }), x1: tarea('x1', { tags: ['otra'] }),
  };
  const m = await mundo(t, { st: { tareas, porPagina: 2 } });
  const r = await m.pedir('work-item.find', { tag: 'story-1.9' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual([...r.value.ids].sort(), ['f1', 'f2', 'f3', 'f4', 'f5']);
  const lecturas = m.de('GET', new RegExp(`^/team/${EQUIPO}/task$`));
  assert.deepStrictEqual(lecturas.map((l) => l.query.page[0]), ['0', '1', '2'], 'las tres páginas');
  for (const l of lecturas) {
    assert.deepStrictEqual(l.query.include_closed, ['true'], 'pide las cerradas');
    assert.deepStrictEqual(l.query.subtasks, ['true'], 'pide las subtareas');
    assert.deepStrictEqual(l.query['tags[]'], ['story-1.9']);
  }
});

test('T8 ClickUp_Find_PaginaQueFalla_NoMedido @story-1.9 @ac-7', async (t) => {
  const tareas = { f1: tarea('f1', { tags: ['story-1.9'] }), f2: tarea('f2', { tags: ['story-1.9'] }), f3: tarea('f3', { tags: ['story-1.9'] }) };
  const m = await mundo(t, { st: { tareas, porPagina: 2, fallar: [{ method: 'GET', ruta: `/team/${EQUIPO}/task`, page: 1, status: 500 }] } });
  const r = await m.pedir('work-item.find', { tag: 'story-1.9' });
  assert.strictEqual(r.ok, false, JSON.stringify(r));
  assert.strictEqual(r.reason, 'no_medido');
  assert.match(r.detail, /página/);
});

test('T9 ClickUp_Read_EstadoYCerrado @story-1.9 @ac-8', async (t) => {
  const m = await mundo(t, { st: { tareas: { d1: tarea('d1', { estado: 'done' }), c1: tarea('c1', { estado: 'Closed' }), p1: tarea('p1', { estado: 'in progress' }) } } });
  const d = await m.pedir('work-item.read', { id: 'd1' });
  assert.strictEqual(d.ok, true, JSON.stringify(d));
  assert.deepStrictEqual([d.value.estado, d.value.cerrado], ['done', true]);
  const c = await m.pedir('work-item.read', { id: 'c1' });
  assert.deepStrictEqual([c.value.estado, c.value.cerrado], ['Closed', true]);
  const p = await m.pedir('work-item.read', { id: 'p1' });
  assert.deepStrictEqual([p.value.estado, p.value.cerrado], ['in progress', false]);
  // como la API real: un id que nunca existió contesta 401 «Team not authorized», y no es un token rechazado
  const n = await m.pedir('work-item.read', { id: 'nope1' });
  assert.strictEqual(n.ok, false);
  assert.strictEqual(n.reason, 'no_encontrado', JSON.stringify(n));
  assert.doesNotMatch(n.detail, /token no tiene acceso|venció/, n.detail);
  assert.strictEqual(m.de('GET', /^\/task\/nope1$/).length, 1, 'se pidió a la API');
  // una que se borró contesta 404: también no_encontrado
  m.st.borradas.push('gone1');
  const b = await m.pedir('work-item.read', { id: 'gone1' });
  assert.strictEqual(b.reason, 'no_encontrado', JSON.stringify(b));
  // un token que no anda sigue siendo rechazado, también en una ruta de tarea
  const malo = await P().run('work-item.read', { repoDir: m.historias, id: 'd1' }, { env: { ...m.env, TYCON_CLICKUP_TOKEN: 'pk_otro' } });
  assert.strictEqual(malo.reason, 'rechazado', JSON.stringify(malo));
});

test('T10 ClickUp_SinToken_SinCredencial @story-1.9 @ac-9', async (t) => {
  const m = await mundo(t, { token: false, st: { tareas: { a1: tarea('a1') } } });
  const pedidos = [
    ['work-item.create', { title: 'x' }], ['work-item.update', { id: 'a1', state: 'in progress' }], ['work-item.close', { id: 'a1', hours: 1 }],
    ['work-item.find', { tag: 'story-1.9' }], ['work-item.read', { id: 'a1' }], ['assigned.list', {}],
  ];
  for (const [op, args] of pedidos) {
    const r = await m.pedir(op, args);
    assert.strictEqual(r.ok, false, `${op}: ${JSON.stringify(r)}`);
    assert.strictEqual(r.reason, 'sin_credencial', op);
    assert.match(r.detail, /harness\.js config set clickup\.token/, `${op} dice cómo cargarlo`);
  }
  assert.deepStrictEqual(m.api.llamadas, [], 'ninguna llamada a la API');
});

test('T11 ClickUp_EstadoInexistente_Rechazado @story-1.9 @ac-10', async (t) => {
  const m = await mundo(t, { st: { tareas: { a1: tarea('a1') } } });
  const r = await m.pedir('work-item.update', { id: 'a1', state: 'en QA' });
  assert.strictEqual(r.ok, false, JSON.stringify(r));
  assert.strictEqual(r.reason, 'rechazado');
  assert.match(r.detail, /en QA/);
  for (const s of ESTADOS) assert.ok(r.detail.includes(s.status), `nombra «${s.status}»: ${r.detail}`);
  assert.strictEqual(m.de('PUT', /^\/task\//).length, 0, 'la tarea no cambia');
  assert.strictEqual(m.st.tareas.a1.status.status, 'Open');
});

test('T12 ClickUp_Asignadas_Filas @story-1.9 @ac-11', async (t) => {
  const ana = { id: 7001, username: 'Ana' };
  const otro = { id: 7002, username: 'beto' };
  const tareas = {
    h1: tarea('h1', { asignados: [ana] }), e1: tarea('e1', { lista: L.bug, asignados: [ana], estado: 'in progress' }),
    p1: tarea('p1', { lista: L.epic, asignados: [ana] }), o1: tarea('o1', { lista: L.otra, asignados: [ana] }),
    b1: tarea('b1', { asignados: [otro] }), c1: tarea('c1', { asignados: [ana], estado: 'done' }),
  };
  const m = await mundo(t, { st: { tareas, porPagina: 2, user: ana } });
  const r = await m.pedir('assigned.list', {});
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const filas = [...r.value].sort((a, b) => a.id.localeCompare(b.id));
  assert.deepStrictEqual(filas, [
    { tipo: 'error', id: 'e1', titulo: 'tarea e1', estado: 'in progress', asignado: 'ana', enlace: 'https://app.clickup.com/t/e1', etiquetas: [] },
    { tipo: 'historia', id: 'h1', titulo: 'tarea h1', estado: 'Open', asignado: 'ana', enlace: 'https://app.clickup.com/t/h1', etiquetas: [] },
    { tipo: 'tarea', id: 'o1', titulo: 'tarea o1', estado: 'Open', asignado: 'ana', enlace: 'https://app.clickup.com/t/o1', etiquetas: [] },
    { tipo: 'épica', id: 'p1', titulo: 'tarea p1', estado: 'Open', asignado: 'ana', enlace: 'https://app.clickup.com/t/p1', etiquetas: [] },
  ]);
  const lecturas = m.de('GET', new RegExp(`^/team/${EQUIPO}/task$`));
  assert.ok(lecturas.length >= 2, 'lee todas las páginas');
  for (const l of lecturas) assert.deepStrictEqual(l.query['assignees[]'], ['7001'], 'las de la persona del token');
});

test('T16 ClickUp_Update_TareaCerrada_PideReabrir @story-1.9 @ac-14', async (t) => {
  const m = await mundo(t, { st: { tareas: { d1: tarea('d1', { estado: 'done' }) } } });
  const r = await m.pedir('work-item.update', { id: 'd1', state: 'in progress' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.value.pideReabrir, true);
  assert.strictEqual(r.value.changed, false);
  assert.strictEqual(r.value.estado, 'done');
  assert.strictEqual(m.de('PUT', /^\/task\//).length, 0, 'sin reopen no la toca');
  const s = await m.pedir('work-item.update', { id: 'd1', state: 'in progress', reopen: true });
  assert.strictEqual(s.ok, true, JSON.stringify(s));
  assert.strictEqual(m.de('PUT', /^\/task\/d1$/).length, 1);
  assert.strictEqual(m.st.tareas.d1.status.status, 'in progress');
  assert.strictEqual(s.value.changed, true);
});

test('T17 ClickUp_Estimacion_DiasOPuntos @story-1.9 @ac-15', async (t) => {
  const m = await mundo(t, { st: { tareas: { a1: tarea('a1') } } });
  const d = await m.pedir('work-item.create', { title: 'en días', estimate: { value: 2, unit: 'days', hours: 16 } });
  assert.strictEqual(d.ok, true, JSON.stringify(d));
  assert.strictEqual(m.de('POST', /^\/list\/[^/]+\/task$/)[0].cuerpo.time_estimate, 16 * 3600 * 1000, 'las horas de la estimación');
  const p = await m.pedir('work-item.create', { title: 'en puntos', estimate: { value: 5, unit: 'points' } });
  assert.strictEqual(p.ok, true, JSON.stringify(p));
  assert.ok(m.st.tareas[p.value.id], 'la tarea se crea igual');
  assert.strictEqual(m.de('POST', /^\/list\/[^/]+\/task$/)[1].cuerpo.time_estimate, undefined);
  const u = (p.value.unsupported || []).find((x) => x.field === 'estimate');
  assert.ok(u && u.reason === 'no_soportado' && /puntos/.test(u.detail), JSON.stringify(p.value.unsupported));
  // en un update también
  const up = await m.pedir('work-item.update', { id: 'a1', state: 'in progress', estimate: { value: 3, unit: 'points' } });
  assert.strictEqual(up.ok, true);
  assert.ok((up.value.unsupported || []).some((x) => x.field === 'estimate'));
  assert.strictEqual(m.de('PUT', /^\/task\/a1$/)[0].cuerpo.time_estimate, undefined);
});

test('T18 ClickUp_Asignadas_PaginaQueFalla_NoMedido @story-1.9 @ac-16', async (t) => {
  const ana = { id: 7001, username: 'ana' };
  const tareas = { h1: tarea('h1', { asignados: [ana] }), h2: tarea('h2', { asignados: [ana] }), h3: tarea('h3', { asignados: [ana] }) };
  const m = await mundo(t, { st: { tareas, porPagina: 2, user: ana, fallar: [{ method: 'GET', ruta: `/team/${EQUIPO}/task`, page: 1, status: 500 }] } });
  const r = await m.pedir('assigned.list', {});
  assert.strictEqual(r.ok, false, JSON.stringify(r));
  assert.strictEqual(r.reason, 'no_medido');
});

test('T19 ClickUp_Close_ResultadoParcial @story-1.9 @ac-17', async (t) => {
  // el comentario falla después de registrar las horas: ok, con el aviso
  const m = await mundo(t, { st: { tareas: { a1: tarea('a1'), a2: tarea('a2') }, fallar: [{ method: 'POST', ruta: '/task/a1/comment', status: 500 }] }, yaml: `${YAML}state_closed: "Closed"\n` });
  const r = await m.pedir('work-item.close', { id: 'a1', hours: 1.5, comment: 'cerrada' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(m.st.entradas.length, 1, 'las horas quedaron');
  assert.ok(r.value.warnings.some((w) => /comentario/.test(w)), JSON.stringify(r.value.warnings));
  assert.strictEqual(m.st.tareas.a1.status.status, 'Closed', 'el cambio de estado sigue');
  // el cambio de estado falla: ok, con el aviso
  m.st.fallar.push({ method: 'PUT', ruta: '/task/a2', status: 500 });
  const s = await m.pedir('work-item.close', { id: 'a2', hours: 1, comment: 'cerrada' });
  assert.strictEqual(s.ok, true, JSON.stringify(s));
  assert.ok(s.value.warnings.some((w) => /Closed/.test(w)), JSON.stringify(s.value.warnings));
  // la entrada de tiempo falla: nada más, y el «no» de esa falla
  const n = await mundo(t, { st: { tareas: { a1: tarea('a1') }, fallar: [{ method: 'POST', ruta: `/team/${EQUIPO}/time_entries`, status: 500 }] }, yaml: `${YAML}state_closed: "Closed"\n` });
  const x = await n.pedir('work-item.close', { id: 'a1', hours: 2, comment: 'cerrada' });
  assert.strictEqual(x.ok, false, JSON.stringify(x));
  assert.strictEqual(x.reason, 'no_medido');
  assert.deepStrictEqual(n.st.comentarios, [], 'ningún comentario');
  assert.strictEqual(n.de('PUT', /^\/task\//).length, 0, 'ningún cambio de estado');
});

test('T20 ClickUp_Asignadas_SinPersona_NoMedido @story-1.9 @ac-11', async (t) => {
  const m = await mundo(t, { st: { tareas: { h1: tarea('h1') }, fallar: [{ method: 'GET', ruta: '/user', status: 500 }] } });
  const r = await m.pedir('assigned.list', {});
  assert.strictEqual(r.ok, false, JSON.stringify(r));
  assert.strictEqual(r.reason, 'no_medido');
  assert.strictEqual(m.de('GET', /^\/team\//).length, 0, 'ninguna lectura de tareas');
});

test('T21 ClickUp_Raiz_SoloHttpsOLocal_SinCredenciales @story-1.9 — el token sólo viaja cifrado o a esta máquina, y nunca en la dirección', () => {
  const { raiz, PUBLICA } = require(path.join(CLICKUP, 'scripts', 'clickup-api.js'));
  const base = (v) => raiz({ TYCON_CLICKUP_API_URL: v });
  assert.deepStrictEqual(raiz(undefined), { base: PUBLICA }, 'sin nada, la pública');
  assert.deepStrictEqual(base('  '), { base: PUBLICA }, 'en blanco, la pública');
  assert.deepStrictEqual(base('https://api.clickup.com/api/v2//'), { base: 'https://api.clickup.com/api/v2' }, 'la de ClickUp, sin la barra final');
  for (const local of ['http://127.0.0.1:9/api/v2', 'http://localhost/api/v2', 'http://[::1]:3/api/v2', 'https://127.0.0.1:9/api/v2']) {
    assert.deepStrictEqual(base(local), { base: local }, `http a esta máquina vale: ${local}`);
  }
  const rechazo = (v, como) => {
    const r = base(v);
    assert.ok(r.problem && !r.base, `${v} no vale: ${JSON.stringify(r)}`);
    assert.strictEqual(r.problem.reason, 'no_medido', v);
    assert.match(r.problem.detail, como, v);
  };
  rechazo('http://clickup.example/api/v2', /no es https/);
  // otro servidor https: el token sólo va a ClickUp
  rechazo('https://clickup.example/api/v2', /no es api\.clickup\.com/);
  rechazo('https://api.clickup.com.example/api/v2', /no es api\.clickup\.com/);
  rechazo('https://api.clickup.com:8443/api/v2', /no es api\.clickup\.com/);
  rechazo('ftp://localhost/api', /no es https/); // un nombre local con otro protocolo no es «local»
  rechazo('https://yo:clave@clickup.example/api/v2', /usuario ni clave/);
  rechazo('https://yo@clickup.example/api/v2', /usuario ni clave/);
  rechazo('https://:clave@clickup.example/api/v2', /usuario ni clave/);
  rechazo('no es una dirección', /no es una dirección/);
});

test('T22 ClickUp_TopeDeTiempo_DeLaVariableOElDeFabrica @story-1.9 — vencido el tope no se pide nada; un tope inválido vuelve al de fábrica', async (t) => {
  const { cliente } = require(path.join(CLICKUP, 'scripts', 'clickup-api.js'));
  const api = await arrancarClickupFalso({ token: TOKEN });
  t.after(() => api.cerrar());
  const espera = () => new Promise((r) => setTimeout(r, 20));
  const vencido = cliente(TOKEN, { TYCON_CLICKUP_API_URL: api.base, TYCON_CLICKUP_DEADLINE_MS: '1' });
  await espera();
  const r = await vencido.pedir('GET', '/user', undefined, 'la persona');
  assert.strictEqual(r.ok, false, JSON.stringify(r));
  assert.match(r.detail, /tope de tiempo/);
  assert.strictEqual(api.llamadas.length, 0, 'con el tope vencido no se llamó a la API');
  for (const malo of ['-5', '0', 'mucho']) {
    const c = cliente(TOKEN, { TYCON_CLICKUP_API_URL: api.base, TYCON_CLICKUP_DEADLINE_MS: malo });
    await espera();
    const ok = await c.pedir('GET', '/user', undefined, 'la persona');
    assert.strictEqual(ok.ok, true, `tope «${malo}»: vuelve al de fábrica y pide (${JSON.stringify(ok)})`);
  }
  assert.strictEqual(api.llamadas.length, 3, 'una llamada por cada tope inválido');
  assert.ok(api.llamadas.every((l) => l.tipo === null), 'un pedido sin cuerpo no declara tipo');
  // y uno con cuerpo lo declara como JSON (lo que conteste el servidor de juguete no importa acá)
  await cliente(TOKEN, { TYCON_CLICKUP_API_URL: api.base }).pedir('PUT', '/task/h1', { name: 'x' }, 'la tarea h1');
  assert.strictEqual(api.llamadas[3].tipo, 'application/json', 'con cuerpo, el tipo es JSON');
});

test('T23 ClickUp_MarcarActiva_IdConLetras @story-1.9 — el arranque manda el id de ClickUp tal cual; uno de sólo dígitos sigue yendo como número', () => {
  const FLAGS = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'external-flags.js'));
  const lab = tmp('cu-flags-');
  const capa = path.join(lab, 'platform.js');
  const log = path.join(lab, 'args.log');
  fs.writeFileSync(capa, [
    "const fs = require('fs');",
    `fs.appendFileSync(${JSON.stringify(log)}, process.argv[process.argv.indexOf('--args') + 1] + '\\n');`,
    "process.stdout.write(JSON.stringify({ ok: true, value: { changed: true }, summary: 'activa' }) + '\\n');",
  ].join('\n'));
  for (const workItem of ['86abc12', 5284, ' 5285 ']) FLAGS.adoMarkActive({ workItem, repoDir: lab, platformJs: capa });
  const ids = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l).id);
  assert.deepStrictEqual(ids, ['86abc12', 5284, 5285], 'con letras, tal cual; sólo dígitos, como número');
  // A430: un id fuera de la regla de work-item-field.js no llega al conector
  for (const workItem of ['a b', '-x', '86abc\nwork_item: 1', 'x'.repeat(65)]) {
    const r = FLAGS.adoMarkActive({ workItem, repoDir: lab, platformJs: capa });
    assert.strictEqual(r.code, 1, JSON.stringify(workItem));
    assert.strictEqual(r.marked, false);
    assert.match(r.line, /no es un id/);
  }
  assert.strictEqual(fs.readFileSync(log, 'utf8').trim().split('\n').length, 3, 'ninguno de los malos se mandó');
  // con una regla junto a la capa (como en la instalación: platform.js y work-item-field.js en la misma carpeta), manda
  // la de ahí, no la copia de external-flags.js
  fs.writeFileSync(path.join(lab, 'work-item-field.js'), 'module.exports = { ID: /^[0-9]{1,3}$/ };\n');
  const r = FLAGS.adoMarkActive({ workItem: '86abc12', repoDir: lab, platformJs: capa });
  assert.strictEqual(r.code, 1, 'la regla de al lado no acepta letras');
  assert.match(r.line, /no es un id/);
  assert.strictEqual(fs.readFileSync(log, 'utf8').trim().split('\n').length, 3, 'y no se mandó');
});

test('T25 ClickUp_SenalesDuras (A430) — la neutralidad del núcleo reconoce la API de ClickUp y el candado la lee desde la base', () => {
  const manifiesto = JSON.parse(fs.readFileSync(path.join(ROOT, 'integrations', 'clickup', 'integration.json'), 'utf8'));
  assert.ok(Array.isArray(manifiesto.hardSignals) && manifiesto.hardSignals.length, 'declara sus señales duras');
  for (const t of ['https://api.clickup.com/api/v2/task/86abc', 'https://app.clickup.com/t/86abc']) {
    assert.ok(manifiesto.hardSignals.some((s) => new RegExp(s).test(t)), `ninguna señal reconoce «${t}»`);
  }
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'controls-from-base.json'), 'utf8'));
  const entrada = (base.controls || base.entries || Object.values(base).find(Array.isArray)).find((c) => c.name === 'core-neutrality');
  assert.ok(entrada.rules.includes('integrations/clickup/integration.json'));
  const r = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'ci', 'check-core-neutrality.js'), '--repo', ROOT], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});

test('T24 ClickUp_Find_EtiquetaConEspacios @story-1.9 @ac-6 — lo que la creación etiqueta, la búsqueda lo encuentra', async (t) => {
  const m = await mundo(t, { st: { tareas: { e1: tarea('e1', { tags: ['story 1.9'] }), e2: tarea('e2', { tags: ['otra'] }) } } });
  const r = await m.pedir('work-item.find', { tag: 'story 1.9' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(r.value.ids, ['e1']);
  for (const mala of ['a\nb', 'a,b', 'a;b', ' borde', '', 'x'.repeat(101)]) {
    const no = await m.pedir('work-item.find', { tag: mala });
    assert.strictEqual(no.ok, false, `${JSON.stringify(mala)} no se busca`);
    assert.strictEqual(no.reason, 'rechazado', JSON.stringify(mala));
  }
});

test('T25 ClickUp_Config_IdsLargosComoTexto @story-1.9 — un id de lista largo o con ceros adelante no cambia al leerse', () => {
  const C = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'work-items-config.js'));
  const repo = tmp('cu-cfg-');
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.writeFileSync(path.join(repo, '.tycon', 'work-items.yaml'), `org: 1234567\nlists:\n  story: 901100123456789012\n  bug: 007123\n  epic: 900100000003\n`);
  const c = C.read(repo);
  assert.strictEqual(c.config.lists.story, '901100123456789012', 'largo: como texto, entero');
  assert.strictEqual(c.config.lists.bug, '007123', 'con ceros adelante: como texto');
  assert.strictEqual(c.config.lists.epic, 900100000003, 'uno que entra entero sigue siendo número');
  assert.strictEqual(c.config.org, 1234567);
});

test('T26 ClickUp_RespuestaCortada_NoSeSabeSiSeHizo @story-1.9 @ac-1 — una creación cortada no se informa como «no es JSON», y dice que la tarea pudo crearse', async (t) => {
  const m = await mundo(t, { st: { tareas: { r1: tarea('r1') } } });
  m.st.cortar.push({ method: 'POST', ruta: /^\/list\/[^/]+\/task$/ });
  const c = await m.pedir('work-item.create', { type: 'Historia', title: 'cortada', tags: ['story-1.9'] });
  assert.strictEqual(c.ok, false, JSON.stringify(c));
  assert.strictEqual(c.reason, 'no_medido');
  assert.match(c.detail, /^a medias: no sé si se creó/, c.detail);
  assert.match(P().summary('work-item.create', c), /quedó a medias/, 'el resumen no dice «no se tocó»');
  assert.match(c.detail, /antes de reintentar/, c.detail);
  assert.doesNotMatch(c.detail, /no es JSON/, c.detail);
  assert.strictEqual(Object.values(m.st.tareas).filter((x) => x.name === 'cortada').length, 1, 'la tarea se creó en ClickUp aunque la respuesta se cortó');
  // una lectura cortada: no_medido, sin decir que la respuesta no es JSON ni que algo pudo hacerse
  m.st.cortar.push({ method: 'GET', ruta: '/task/r1' });
  const r = await m.pedir('work-item.read', { id: 'r1' });
  assert.strictEqual(r.reason, 'no_medido', JSON.stringify(r));
  assert.match(r.detail, /se cortó/, r.detail);
  assert.doesNotMatch(r.detail, /no es JSON|no sé si/, r.detail);
  // un cambio de estado cortado también dice que no se sabe si se hizo
  m.st.cortar.push({ method: 'PUT', ruta: '/task/r1' });
  m.st.cortar.splice(m.st.cortar.findIndex((f) => f.method === 'GET'), 1);
  const u = await m.pedir('work-item.update', { id: 'r1', state: 'in progress' });
  assert.strictEqual(u.ok, false, JSON.stringify(u));
  assert.match(u.detail, /^a medias: .*no sé si ClickUp lo hizo/, u.detail);
  m.st.cortar.length = 0;
  // la conexión se cae antes de que llegue la respuesta, sin vencer el tope: también puede haberla creado
  m.st.colgar.push({ method: 'POST', ruta: /^\/list\/[^/]+\/task$/ });
  const h = await m.pedir('work-item.create', { type: 'Historia', title: 'colgada', tags: ['story-1.9'] });
  assert.strictEqual(h.ok, false, JSON.stringify(h));
  assert.strictEqual(h.reason, 'red');
  assert.match(h.detail, /^a medias: no sé si se creó/, h.detail);
  assert.strictEqual(Object.values(m.st.tareas).filter((x) => x.name === 'colgada').length, 1, 'la tarea se creó aunque la conexión se cayó');
  m.st.colgar.length = 0;
  // un 200 sin JSON al crear: ClickUp la aceptó, pero no dijo cuál es
  m.st.sinJson.push({ method: 'POST', ruta: /^\/list\/[^/]+\/task$/ });
  const j = await m.pedir('work-item.create', { type: 'Historia', title: 'sin json', tags: ['story-1.9'] });
  assert.match(j.detail, /^a medias: no sé si se creó/, j.detail);
  m.st.sinJson.length = 0;
  // sin servidor el pedido no sale: es red, sin «a medias»
  const libre = await new Promise((r) => { const srv = require('net').createServer().listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => r(port)); }); });
  const sinServidor = await P().run('work-item.create', { repoDir: m.historias, type: 'Historia', title: 'x' }, { env: { ...m.env, TYCON_CLICKUP_API_URL: `http://127.0.0.1:${libre}/api/v2` } });
  assert.strictEqual(sinServidor.reason, 'red', JSON.stringify(sinServidor));
  assert.doesNotMatch(sinServidor.detail, /a medias|no sé si/, sinServidor.detail);
});

// ── la descripción en markdown y la épica sin mapeo (historia 1.11, criterio 6) ──
const DESC_HTML = '<h2>Contexto</h2><p>Hola <strong>mundo</strong> y <b>negrita</b>, <em>énfasis</em> e <i>itálica</i>.</p>'
  + '<p>línea uno<br>línea dos<br/>línea tres</p><ul>\n  <li>uno</li>\n  <li>dos</li>\n</ul>'
  + '<p>Ver <a href="https://ejemplo.com/a?b=1&amp;c=2">el enlace</a> y <code>npm test</code>.</p>'
  + '<h1>T1</h1><h3>T3</h3><h4>T4</h4><p>&lt;tag&gt; &quot;citado&quot; &#39;simple&#39; a&nbsp;b &amp; c</p>';
const DESC_MD = [
  '## Contexto', '', 'Hola **mundo** y **negrita**, *énfasis* e *itálica*.', '', 'línea uno\nlínea dos\nlínea tres', '',
  '- uno\n- dos', '', 'Ver [el enlace](https://ejemplo.com/a?b=1&c=2) y `npm test`.', '', '# T1', '', '### T3', '', '#### T4', '',
  '<tag> "citado" \'simple\' a b & c',
].join('\n');
const LISTADAS = /<\/?(?:p|br|ol|ul|li|strong|b|em|i|code|a|h[1-4])(?=[\s>/])/i;
const creadas = (m) => m.de('POST', /^\/list\/[^/]+\/task$/);

test('T27 ClickUp_Descripcion_HtmlAMarkdown @story-1.11 @ac-6 — el HTML que arma la skill llega a ClickUp en markdown', async (t) => {
  const m = await mundo(t);
  const enlaces = '<p><a>sin dirección</a> y <a href=\'https://x.test/s\'>con comillas simples</a></p>';
  const r = await m.pedir('work-item.create', { type: 'Historia', title: 'con html', description: DESC_HTML + enlaces, acceptance: '<ol><li>Uno</li><li>Dos</li></ol>' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const md = creadas(m)[0].cuerpo.markdown_description;
  assert.doesNotMatch(md, LISTADAS, md);
  // un enlace sin dirección deja su texto; con comillas simples, la dirección igual
  assert.strictEqual(md, `${DESC_MD}\n\nsin dirección y [con comillas simples](https://x.test/s)\n\n## Criterios de aceptación\n\n1. Uno\n2. Dos`);
});

test('T28 ClickUp_Descripcion_MarkdownSinTocar @story-1.11 @ac-6 — un texto que ya es markdown llega igual', async (t) => {
  const m = await mundo(t);
  const d = 'Texto con **negrita**, a < b y c > d, y &amp; literal.\n\n- uno\n- dos\n\n<u>no es de la lista</u>';
  const a = '1. Uno\n2. Dos';
  const r = await m.pedir('work-item.create', { type: 'Historia', title: 'en markdown', description: d, acceptance: a });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(creadas(m)[0].cuerpo.markdown_description, `${d}\n\n## Criterios de aceptación\n\n${a}`);
});

test('T29 ClickUp_Descripcion_EtiquetaDesconocidaQuedaComoTexto @story-1.11 @ac-6 — una etiqueta fuera de la lista no se pierde', async (t) => {
  const m = await mundo(t);
  const d = '<p>antes <u>subrayado</u> después</p><table><tr><td>celda</td></tr></table><p><strong>fin</strong></p>';
  const r = await m.pedir('work-item.create', { type: 'Historia', title: 'etiqueta rara', description: d });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(creadas(m)[0].cuerpo.markdown_description, 'antes <u>subrayado</u> después\n\n<table><tr><td>celda</td></tr></table>\n\n**fin**');
});

test('T30 ClickUp_EpicaSinMapeo_NoLlamaYAvisaLaRuta @story-1.11 @ac-6 — una épica numérica sin epic_links no se busca como tarea', async (t) => {
  for (const yaml of [YAML, `${YAML}epic_links:\n  "4": "ep001"\n`]) {
    for (const epic of [1, '1']) {
      const m = await mundo(t, { st: { tareas: { ep001: tarea('ep001', { lista: L.epic }) } }, yaml });
      const r = await m.pedir('work-item.create', { title: 'épica sin mapeo', epic });
      assert.strictEqual(r.ok, true, JSON.stringify(r));
      assert.ok(m.st.tareas[r.value.id], 'la tarea se creó');
      assert.deepStrictEqual(m.de('GET', /^\/task\//), [], 'no busca la épica en ClickUp');
      assert.deepStrictEqual(m.de('POST', /\/link\//), [], 'no la enlaza');
      const w = r.value.warnings.find((x) => /épica 1\b/.test(x));
      assert.ok(w, JSON.stringify(r.value.warnings));
      assert.match(w, /epic_links/);
      assert.match(w, /\.tycon\/work-items\.yaml/);
      assert.match(w, new RegExp(`#${r.value.id} quedó suelta`));
      assert.doesNotMatch(r.value.warnings.join(' '), /permiso/i);
    }
  }
  // un id de sólo dígitos pasado directo, sin epic_links, también queda suelto (la nota «Qué cuenta como épica numérica»)
  const m = await mundo(t, { st: { tareas: { 987654321: tarea('987654321', { lista: L.epic }) } } });
  const d = await m.pedir('work-item.create', { title: 'id de dígitos directo', epic: '987654321' });
  assert.strictEqual(d.ok, true, JSON.stringify(d));
  assert.deepStrictEqual(m.de('GET', /^\/task\//), []);
  assert.ok(d.value.warnings.some((w) => /la épica 987654321 no está en epic_links/.test(w)), JSON.stringify(d.value.warnings));
});

test('T31 ClickUp_Epico_MapeadoODirecto_SigueEnlazando @story-1.11 @ac-6 — un número de epic_links o un id directo se enlazan como antes', async (t) => {
  const tareas = { ep001: tarea('ep001', { lista: L.epic }), 987654321: tarea('987654321', { lista: L.epic }) };
  const m = await mundo(t, { st: { tareas }, yaml: `${YAML}epic_links:\n  "4": "ep001"\n  "7": "987654321"\n` });
  const a = await m.pedir('work-item.create', { title: 'por epic_links', epic: 4 });
  const b = await m.pedir('work-item.create', { title: 'directo', epic: 'ep001' });
  const c = await m.pedir('work-item.create', { title: 'a un id de dígitos', epic: '7' });
  for (const x of [a, b, c]) assert.strictEqual(x.ok, true, JSON.stringify(x));
  assert.deepStrictEqual(m.st.enlaces, [{ de: a.value.id, a: 'ep001' }, { de: b.value.id, a: 'ep001' }, { de: c.value.id, a: '987654321' }]);
  assert.ok([a, b, c].every((x) => !x.value.warnings.some((w) => /epic_links/.test(w))), 'sin el aviso de la épica sin mapeo');
});

// ── historia 1.11: listas anidadas, ítems con párrafo, enlaces y apóstrofes (pedido #2203) ──
const { htmlAMarkdown } = require(path.join(CLICKUP, 'scripts', 'html-to-markdown.js'));

test('T32 ClickUp_Markdown_ListaAnidadaSinEtiquetas @story-1.11 @ac-1 — una lista dentro de un ítem va sangrada, sin etiquetas', () => {
  const md = htmlAMarkdown('<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>');
  assert.doesNotMatch(md, LISTADAS, md);
  assert.strictEqual(md, '- a\n  - b\n- c');
  // dos niveles: la sublista de la sublista va sangrada con el ancho de su marcador
  assert.strictEqual(htmlAMarkdown('<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li><li>d</li></ul>'), '- a\n  - b\n    - c\n- d');
});

test('T33 ClickUp_Markdown_OlDentroDeUlYUlDentroDeOl @story-1.11 @ac-1 — cada lista numera la suya', () => {
  assert.strictEqual(htmlAMarkdown('<ul><li>a<ol><li>x</li><li>y</li></ol></li><li>c</li></ul>'), '- a\n  1. x\n  2. y\n- c');
  assert.strictEqual(htmlAMarkdown('<ol><li>a<ul><li>b</li></ul></li><li>c</li></ol>'), '1. a\n   - b\n2. c');
  // con diez ítems, la sublista del décimo se sangra con el ancho de «10. »
  const diez = Array.from({ length: 9 }, (_, i) => `<li>${i + 1}</li>`).join('');
  assert.strictEqual(htmlAMarkdown(`<ol>${diez}<li>diez<ul><li>z</li></ul></li></ol>`).split('\n').slice(-2).join('\n'), '10. diez\n    - z');
});

test('T34 ClickUp_Markdown_ItemConParrafoEnUnRenglon @story-1.11 @ac-2 — <li><p>x</p></li> sale como «- x»', () => {
  assert.strictEqual(htmlAMarkdown('<ul><li><p>x</p></li><li><p>y</p></li></ul>'), '- x\n- y');
  assert.strictEqual(htmlAMarkdown('<ol>\n  <li>\n    <p>uno</p>\n  </li>\n</ol>'), '1. uno');
});

test('T35 ClickUp_Markdown_HrefSinComillasYCaracteresQueCortan @story-1.11 @ac-3 — la dirección llega entera', () => {
  assert.strictEqual(htmlAMarkdown('<p><a href=https://x.com/a>t</a></p>'), '[t](https://x.com/a)');
  assert.strictEqual(htmlAMarkdown('<p><a href=https://x.com/a target=_blank>t</a></p>'), '[t](https://x.com/a)');
  assert.strictEqual(htmlAMarkdown('<p><a href="https://x.com/(a)">t</a></p>'), '[t](https://x.com/%28a%29)');
  assert.strictEqual(htmlAMarkdown('<p><a href="https://x.com/a b">t</a></p>'), '[t](https://x.com/a%20b)');
});

test('T36 ClickUp_Markdown_ApostrofesConvertidos @story-1.11 @ac-4 — &apos; y &#x27; son un apóstrofe', () => {
  assert.strictEqual(htmlAMarkdown('<p>&apos;a&#x27;b&#X27;</p>'), "'a'b'");
});

test('T37 ClickUp_Markdown_EtiquetaEnMarkdownConvierteEntero @story-1.11 @ac-5 — un markdown con una etiqueta de la lista se convierte entero', () => {
  // comportamiento conocido y aceptado: una etiqueta de la lista basta para tratar el texto como HTML
  assert.strictEqual(htmlAMarkdown('| a | b |\n|---|---|\n| x<br>y | z |'), '| a | b |\n|---|---|\n| x\ny | z |');
  assert.strictEqual(htmlAMarkdown('```\n<p>hola</p>\n```'), '```\n\nhola\n\n```');
});

test('T38 ClickUp_Pruebas_EtiquetaDeHistoriaPropia @story-1.11 @ac-6 — las pruebas de ClickUp no usan la etiqueta de otra historia', () => {
  const fuente = fs.readFileSync(__filename, 'utf8');
  // la etiqueta vieja se arma partida, para que esta línea no se cuente a sí misma
  assert.doesNotMatch(fuente, new RegExp(['@story-1', '\\.10\\b'].join('')));
  for (const n of [27, 28, 29, 30, 31]) assert.match(fuente, new RegExp(`test\\('T${n} \\S+ @story-1\\.11 @ac-6 `));
});

// ── los pendientes del equipo (T-596) ───────────────────────────────────────────────────────────────────────────────

// 🔴 Mutaciones: crear sin buscar la clave abierta (duplica en cada noche); devolver la lista cortada; cerrar una tarea
// que no es un pendiente o que es de otra lista; tomar el lugar de la carpeta actual en vez del que elige el perfil.
const PENDIENTES = '900100000077';
const tareaPendiente = (id, kind, nombre, { estado = 'Open', lista = PENDIENTES } = {}) => ({ ...tarea(id, { lista, estado, tags: [`pendiente/${kind}`] }), name: nombre });
async function mundoDePendientes(t, { st = {}, token = true } = {}) {
  st.listas = { [PENDIENTES]: { statuses: ESTADOS }, [L.story]: { statuses: ESTADOS } };
  st.tareas = st.tareas || {};
  const m = await mundo(t, { st, token });
  fs.writeFileSync(path.join(m.env.TYCON_TREE, 'team-profile.json'), JSON.stringify({ integrations: { platform: { workItems: 'clickup', pending: 'clickup' } } }));
  const pendiente = (op, args = {}) => P().run(op, { place: { list: PENDIENTES }, ...args }, { env: m.env });
  return { ...m, pendiente };
}

test('T39 ClickUp_Pending_CreateOnceListClose @fix-T-596', async (t) => {
  const m = await mundoDePendientes(t, { st: { tareas: { otra1: tarea('otra1') } } });
  const a = await m.pendiente('pending.create', { kind: 'deuda', key: 'DEF-12', title: 'falta la prueba', detail: 'el detalle', story: '9.5' });
  assert.deepStrictEqual([a.ok, a.value && a.value.created], [true, true], JSON.stringify(a));
  const creada = m.st.tareas[a.value.id];
  assert.deepStrictEqual([creada.name, creada.list.id, creada.tags.map((x) => x.name)], ['DEF-12 · falta la prueba', PENDIENTES, ['pendiente/deuda']]);
  assert.match(creada.markdown_description, /el detalle[\s\S]*Historia: 9\.5/);
  // la misma clave abierta: el mismo pendiente, sin crear otro
  const b = await m.pendiente('pending.create', { kind: 'deuda', key: 'DEF-12', title: 'otra redacción' });
  assert.deepStrictEqual(b.value, { id: a.value.id, created: false });
  assert.strictEqual(m.de('POST', /^\/list\/[^/]+\/task$/).length, 1);
  // la lectura pide también las subtareas y las tareas agregadas desde otra lista: un pendiente movido ahí no se duplica
  const lecturas = m.de('GET', new RegExp(`^/list/${PENDIENTES}/task$`));
  assert.ok(lecturas.length && lecturas.every((x) => (x.query.subtasks || [])[0] === 'true' && (x.query.include_timl || [])[0] === 'true'), JSON.stringify(lecturas.map((x) => x.query)));
  await m.pendiente('pending.create', { kind: 'propuesta-guia', key: 'G-4', title: 'una guía' });
  let l = await m.pendiente('pending.list', {});
  assert.strictEqual(l.ok, true, JSON.stringify(l));
  assert.deepStrictEqual(l.value.map((x) => `${x.kind} ${x.key} ${x.title} ${x.state}`).sort(), ['deuda DEF-12 falta la prueba abierto', 'propuesta-guia G-4 una guía abierto']);
  // la historia vuelve al listar: crear la escribe al final de la descripción
  assert.deepStrictEqual(l.value.map((x) => [x.key, x.story]).sort(), [['DEF-12', '9.5'], ['G-4', undefined]]);
  // con la puntuación escapada en el markdown, la historia se lee igual
  m.st.escapaMarkdown = true;
  const escapada = await m.pendiente('pending.list', {});
  assert.deepStrictEqual(escapada.value.map((x) => [x.key, x.story]).sort(), [['DEF-12', '9.5'], ['G-4', undefined]]);
  m.st.escapaMarkdown = false;
  l = await m.pendiente('pending.list', { kind: 'propuesta-guia' });
  assert.deepStrictEqual(l.value.map((x) => x.key), ['G-4']);
  // cerrar: comenta el motivo y la pasa al estado cerrado de su lista; ya no se lista, y otra vez no falla
  const c = await m.pendiente('pending.close', { id: a.value.id, outcome: 'descartado', reason: 'ya no aplica' });
  assert.deepStrictEqual(c.value, { id: a.value.id, outcome: 'descartado' }, JSON.stringify(c));
  assert.strictEqual(m.st.tareas[a.value.id].status.status, 'Closed');
  assert.deepStrictEqual(m.de('POST', /^\/task\/[^/]+\/comment$/).map((x) => x.cuerpo.comment_text), ['Cerrado como descartado: ya no aplica']);
  assert.deepStrictEqual((await m.pendiente('pending.list', { kind: 'deuda' })).value, []);
  assert.strictEqual((await m.pendiente('pending.close', { id: a.value.id, outcome: 'hecho', reason: 'otra vez' })).ok, true);
  // una tarea de la lista sin la etiqueta, una con otra lista o una sin etiqueta: no se cierran por esta puerta
  m.st.tareas.ajena9 = tareaPendiente('ajena9', 'deuda', 'DEF-9 · de otra lista', { lista: L.story });
  m.st.tareas.suelta8 = { ...tarea('suelta8', { lista: PENDIENTES }), name: 'DEF-8 · sin etiqueta' };
  for (const id of ['otra1', 'ajena9', 'suelta8']) {
    const r = await m.pendiente('pending.close', { id, outcome: 'hecho', reason: 'no' });
    assert.deepStrictEqual([r.ok, r.reason], [false, 'rechazado'], id);
  }
  assert.strictEqual(m.st.tareas.otra1.status.status, 'Open');
  assert.strictEqual(m.st.tareas.suelta8.status.status, 'Open');
});

test('T40 ClickUp_Pending_PlaceTokenAndCutRead @fix-T-596', async (t) => {
  // sin lugar no se escribe en ninguna lista, ni en las del .tycon/work-items.yaml de la carpeta
  let m = await mundoDePendientes(t);
  for (const place of [undefined, {}, { list: '' }]) {
    const r = await P().run('pending.create', { kind: 'deuda', key: 'DEF-1', title: 't', place }, { env: m.env });
    assert.deepStrictEqual([r.ok, r.reason], [false, 'sin_plataforma'], JSON.stringify(r));
  }
  assert.strictEqual((await m.pendiente('pending.list', { place: { list: '../x' } })).reason, 'rechazado');
  assert.deepStrictEqual(m.api.llamadas, []);
  // sin token, no se llama a la API
  m = await mundoDePendientes(t, { token: false });
  const s = await m.pendiente('pending.list', {});
  assert.deepStrictEqual([s.ok, s.reason], [false, 'sin_credencial']);
  assert.deepStrictEqual(m.api.llamadas, []);
  // una lista cortada en la segunda página es no_medido; crear tampoco sigue sin haberla leído entera
  const tareas = {};
  for (let i = 1; i <= 5; i++) tareas[`p${i}`] = tareaPendiente(`p${i}`, 'deuda', `DEF-${i} · t`);
  m = await mundoDePendientes(t, { st: { tareas, porPagina: 2, fallar: [{ method: 'GET', ruta: `/list/${PENDIENTES}/task`, page: 1, status: 500 }] } });
  for (const r of [await m.pendiente('pending.list', { kind: 'deuda' }), await m.pendiente('pending.create', { kind: 'deuda', key: 'DEF-500', title: 't' })]) {
    assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r));
    assert.strictEqual(r.value, undefined);
  }
  assert.deepStrictEqual(m.de('POST', /^\/list\/[^/]+\/task$/), [], 'no creó nada');
  // entera, en varias páginas, trae todos
  m = await mundoDePendientes(t, { st: { tareas, porPagina: 2 } });
  assert.deepStrictEqual((await m.pendiente('pending.list', { kind: 'deuda' })).value.map((x) => x.key).sort(), ['DEF-1', 'DEF-2', 'DEF-3', 'DEF-4', 'DEF-5']);
});

test('T41 ClickUp_Pending_WindowsHomeToken @fix-T-596', async (t) => {
  // en Windows el token guardado en el archivo de secretos de la casa del arnés lleva el \r\n de un editor de Windows.
  // HOME, USERPROFILE y TYCON_HOME quedan en la casa de juguete: sin HOME la capa caería a la casa real de la máquina
  const m = await mundoDePendientes(t, { token: false });
  m.env.USERPROFILE = m.env.HOME;
  for (const k of ['HOME', 'USERPROFILE', 'TYCON_HOME']) assert.ok(m.env[k] && m.env[k].startsWith(os.tmpdir()), `${k} es la casa de juguete`);
  fs.mkdirSync(path.join(m.env.TYCON_HOME, 'secrets'), { recursive: true });
  fs.writeFileSync(path.join(m.env.TYCON_HOME, 'secrets', 'clickup.json'), JSON.stringify({ token: `${TOKEN}\r\n` }));
  const a = await m.pendiente('pending.create', { kind: 'deuda', key: 'DEF-41', title: 'lodash · vulnerable' });
  assert.strictEqual(a.ok, true, JSON.stringify(a));
  assert.ok(m.api.llamadas.every((x) => x.auth === TOKEN), 'el token sin el fin de línea de Windows');
  const l = await m.pendiente('pending.list', { kind: 'deuda' });
  assert.deepStrictEqual(l.value.map((x) => [x.key, x.title]), [['DEF-41', 'lodash · vulnerable']]);
});

test('T42 ClickUp_Pending_ThroughTheDoor @fix-T-596', async (t) => {
  // por la puerta: el perfil elige ClickUp y su lista, y la puerta la pasa al conector
  const PD = require(path.join(ROOT, 'scripts', 'lib', 'pending', 'pending.js'));
  const m = await mundoDePendientes(t);
  fs.writeFileSync(path.join(m.env.TYCON_TREE, 'team-profile.json'), JSON.stringify({ integrations: { platform: { workItems: 'clickup', pending: 'clickup', pending_place: { list: PENDIENTES } } } }));
  const a = await PD.run('pending.create', { kind: 'propuesta-guia', key: 'G-42', title: 'por la puerta' }, { env: m.env });
  assert.deepStrictEqual([a.ok, a.connector, a.value && a.value.created], [true, 'clickup', true], JSON.stringify(a));
  assert.strictEqual(m.st.tareas[a.value.id].list.id, PENDIENTES);
  const b = await PD.run('pending.create', { kind: 'propuesta-guia', key: 'G-42', title: 'otra vez' }, { env: m.env });
  assert.deepStrictEqual(b.value, { id: a.value.id, created: false });
  assert.deepStrictEqual((await PD.run('pending.list', {}, { env: m.env })).value.map((x) => x.key), ['G-42']);
  const c = await PD.run('pending.close', { id: a.value.id, outcome: 'descartado', reason: 'no va' }, { env: m.env });
  assert.deepStrictEqual(c.value, { id: a.value.id, outcome: 'descartado' }, JSON.stringify(c));
});

// ── T-631: lo que encontró la revisión a posteriori del #2404 ─────────────────────────────────────────────────────────

// 🔴 Falla con: la lista trae las tareas de otra lista agregadas a la de los pendientes (`include_timl`), pero cerrar
//    exigía que la lista propia de la tarea fuera ésa: un pendiente movido se listaba abierto y no se podía cerrar.
test('T43 ClickUp_Pending_AddedFromAnotherList_Closes @T-631', async (t) => {
  const m = await mundoDePendientes(t);
  m.st.tareas.movida7 = { ...tareaPendiente('movida7', 'deuda', 'DEF-7 · movida desde la lista de historias', { lista: L.story }), locations: [{ id: PENDIENTES }] };
  // su lista propia cierra con otro nombre de estado que la de los pendientes
  m.st.listas[L.story] = { statuses: [{ status: 'Open', type: 'open' }, { status: 'Terminada', type: 'closed' }] };
  const r = await m.pendiente('pending.close', { id: 'movida7', outcome: 'hecho', reason: 'listo' });
  assert.deepStrictEqual(r.value, { id: 'movida7', outcome: 'hecho' }, JSON.stringify(r));
  assert.strictEqual(m.st.tareas.movida7.status.status, 'Terminada');
  // el estado cerrado sale de la lista propia de la tarea, no de la de los pendientes
  assert.ok(m.de('GET', new RegExp(`^/list/${L.story}$`)).length, 'leyó los estados de su lista propia');
  // una de otra lista que NO está agregada a ésta sigue sin cerrarse
  m.st.tareas.ajena6 = tareaPendiente('ajena6', 'deuda', 'DEF-6 · de otra lista', { lista: L.story });
  const a = await m.pendiente('pending.close', { id: 'ajena6', outcome: 'hecho', reason: 'no' });
  assert.deepStrictEqual([a.ok, a.reason], [false, 'rechazado']);
});

// 🔴 Falla con: una cuenta que no puede poner etiquetas crea la tarea sin ella y el conector no avisa: el pendiente no se
//    encuentra por su etiqueta y el proceso de la noche lo crea otra vez cada noche.
test('T44 ClickUp_Pending_TagDropped_Warns @T-631', async (t) => {
  const m = await mundoDePendientes(t, { st: { sinEtiquetas: true } });
  const a = await m.pendiente('pending.create', { kind: 'deuda', key: 'DEF-21', title: 'sin etiqueta' });
  assert.strictEqual(a.ok, true, JSON.stringify(a));
  assert.ok((a.value.warnings || []).some((w) => /quedó sin la etiqueta pendiente\/deuda/.test(w)), JSON.stringify(a.value));
  // con la etiqueta, ningún aviso
  const n = await mundoDePendientes(t);
  const b = await n.pendiente('pending.create', { kind: 'deuda', key: 'DEF-22', title: 'con etiqueta' });
  assert.deepStrictEqual(b.value.warnings, []);
  // por la puerta el aviso sale en `aviso`, lo que quien llama le muestra a una persona; sin aviso, el campo no está
  const PD = require(path.join(ROOT, 'scripts', 'lib', 'pending', 'pending.js'));
  const perfil = JSON.stringify({ integrations: { platform: { workItems: 'clickup', pending: 'clickup', pending_place: { list: PENDIENTES } } } });
  fs.writeFileSync(path.join(m.env.TYCON_TREE, 'team-profile.json'), perfil);
  const c = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-23', title: 'sin etiqueta, por la puerta' }, { env: m.env });
  assert.strictEqual(c.ok, true, JSON.stringify(c));
  assert.match(String(c.aviso), /quedó sin la etiqueta pendiente\/deuda/, JSON.stringify(c));
  fs.writeFileSync(path.join(n.env.TYCON_TREE, 'team-profile.json'), perfil);
  const d = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-24', title: 'con etiqueta, por la puerta' }, { env: n.env });
  assert.deepStrictEqual([d.ok, 'aviso' in d], [true, false], JSON.stringify(d));
});
