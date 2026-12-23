'use strict';
/*
 * pending-connectors.test.js — los pendientes del equipo en GitHub y en Azure DevOps, por la puerta
 * (scripts/lib/pending/pending.js) y la capa de plataforma, contra el gh y el az de mentira de las suites
 * (scripts/tests/lib/fake-gh.js, scripts/tests/lib/fake-az.sh). Sin red ni llaves: cada caso con su casa y su árbol
 * temporales.
 *
 * Lo que no se puede perder:
 *   · crear, listar los abiertos y cerrar (hecho o descartado) en cada plataforma, en el lugar que dice el perfil;
 *   · crear con una clave abierta devuelve ese mismo pendiente, sin otro;
 *   · una lectura cortada es no_medido, nunca una lista vacía, y entonces no se crea nada;
 *   · un pedido de trabajo que no es un pendiente no se lista ni se cierra por esta puerta;
 *   · un título con lo que una consola de Windows interpretaría llega tal cual (en Windows, az va por archivo).
 *
 * T1 GitHub_CrearListarCerrar                 T2 GitHub_ClaveAbierta_NoDuplica
 * T3 GitHub_LecturaCortada_NoMedido_NoCrea    T4 GitHub_NoEsPendiente_NoSeListaNiCierra
 * T5 GitHub_SinLugar_YLugarMalo               T6 GitHub_TituloConCaracteresDeConsola_Windows
 * T7 Ado_CrearListarCerrar                    T8 Ado_ClaveAbierta_NoDuplica
 * T9 Ado_LecturaCortada_NoMedido_NoCrea       T10 Ado_NoEsPendiente_NoSeCierra
 * T11 Ado_SinLugar_YOrganizacion              T12 Ado_Windows_TituloPorArchivo
 * T13 Ado_ProyectoConOtrasMayusculas_YEtiquetaEntera
 * T14 TituloLargo_SeRecortaSinTocarLaClave       T16 ListarDevuelveLaHistoria_GitHubYAdo
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.TYCON_TEST_RUN = '1';
const ROOT = path.resolve(__dirname, '..', '..');
const PD = require(path.join(ROOT, 'scripts', 'lib', 'pending', 'pending.js'));
const FAKE_GH = path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-gh.js');
const FAKE_AZ = path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-az.sh');

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };

/** Un árbol con el perfil que elige la plataforma de los pendientes y su lugar, una casa vacía, y el gh y el az de mentira. */
function mundo({ pending, place, gh = {}, azEstados = null } = {}) {
  const tree = tmp('arbol-');
  const home = tmp('casa-');
  const fixaz = tmp('fixaz-');
  fs.writeFileSync(path.join(tree, 'team-profile.json'), JSON.stringify({ integrations: { platform: { default: 'github', ...(pending ? { pending } : {}), ...(place ? { pending_place: place } : {}) } } }));
  const ghFile = path.join(tmp('gh-'), 'estado.json');
  fs.writeFileSync(ghFile, JSON.stringify({ user: 'arnes-bot', now: '2026-12-06T22:00:00Z', issues: {}, ...gh }));
  const az = path.join(tmp('bin-'), 'az');
  fs.copyFileSync(FAKE_AZ, az);
  fs.chmodSync(az, 0o755);
  require('./lib/fake-tool.js').windowsShim(az); // en Windows Node no lanza un guion sin extensión: el doble lleva su .exe
  if (azEstados) for (const [nombre, filas] of Object.entries(azEstados)) fs.writeFileSync(path.join(fixaz, nombre), JSON.stringify({ count: filas.length, value: filas }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_TREE: tree, TYCON_HOME: path.join(home, '.tycon'), TYCON_ADO_CMD: az, FIXAZ: fixaz, TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: ghFile };
  for (const k of Object.keys(env)) if (/^TYCON_(ADO_ORG|ADO_PROJECT|PLATFORM|PROFILE|INTEGRATIONS_DIR|AZ_FAIL|AZ_GARBAGE|AZ_WITHOUT_SESSION)$|^GH_TOKEN$/.test(k)) delete env[k];
  const opts = { env, home };
  const leerGh = () => JSON.parse(fs.readFileSync(ghFile, 'utf8'));
  const escribirGh = (st) => fs.writeFileSync(ghFile, JSON.stringify(st));
  return { tree, home, fixaz, env, opts, leerGh, escribirGh, run: (op, args, extra = {}) => PD.run(op, args, { ...opts, ...extra, env: { ...env, ...(extra.env || {}) } }) };
}

const REPO = 'acme/pendientes';
const DEUDA = { kind: 'deuda', key: 'DEF-12', title: 'El lector de fotos no avisa si el archivo está roto', detail: 'Se vio el 6/12.', story: '9.4' };

// ── GitHub ──
// 🔴 Falla con: GitHub no declaraba las operaciones de los pendientes y la capa contestaba no_soportado.
test('T1 GitHub_CrearListarCerrar', async () => {
  const m = mundo({ pending: 'github', place: { repo: REPO } });
  const c = await m.run('pending.create', DEUDA);
  assert.strictEqual(c.ok, true, JSON.stringify(c));
  assert.strictEqual(c.connector, 'github');
  assert.strictEqual(c.value.created, true);
  const issue = m.leerGh().issues[REPO][0];
  assert.strictEqual(issue.title, 'DEF-12 · El lector de fotos no avisa si el archivo está roto');
  assert.deepStrictEqual(issue.labels, ['pendiente/deuda']);
  assert.match(issue.body, /Se vio el 6\/12\.[\s\S]*Historia: 9\.4/);
  const otra = await m.run('pending.create', { kind: 'propuesta-guia', key: 'guia-7', title: 'Guía de los pendientes' });
  const l = await m.run('pending.list', {});
  assert.strictEqual(l.ok, true, JSON.stringify(l));
  assert.deepStrictEqual(l.value.map((p) => [p.kind, p.key, p.state]).sort(), [['deuda', 'DEF-12', 'abierto'], ['propuesta-guia', 'guia-7', 'abierto']]);
  assert.deepStrictEqual((await m.run('pending.list', { kind: 'deuda' })).value.map((p) => p.id), [c.value.id]);
  const h = await m.run('pending.close', { id: c.value.id, outcome: 'hecho', reason: 'quedó en el #2401' });
  assert.deepStrictEqual(h.value, { id: c.value.id, outcome: 'hecho' });
  const d = await m.run('pending.close', { id: otra.value.id, outcome: 'descartado', reason: 'ya lo cubre otra guía' });
  assert.strictEqual(d.ok, true, JSON.stringify(d));
  const st = m.leerGh();
  assert.deepStrictEqual(st.issues[REPO].map((i) => [i.state, i.state_reason]), [['closed', 'completed'], ['closed', 'not_planned']]);
  assert.deepStrictEqual(st.comments[`${REPO}#${c.value.id}`].map((k) => k.body), ['Hecho: quedó en el #2401']);
  assert.deepStrictEqual((await m.run('pending.list', {})).value, []);
});

test('T2 GitHub_ClaveAbierta_NoDuplica', async () => {
  const m = mundo({ pending: 'github', place: { repo: REPO } });
  const a = await m.run('pending.create', DEUDA);
  const b = await m.run('pending.create', { ...DEUDA, title: 'Otro título, misma clave' });
  assert.deepStrictEqual(b.value, { id: a.value.id, created: false });
  assert.strictEqual(m.leerGh().issues[REPO].length, 1);
  // la misma clave en otro tipo es otro pendiente; cerrado, la clave se puede volver a abrir
  assert.strictEqual((await m.run('pending.create', { ...DEUDA, kind: 'propuesta-guia' })).value.created, true);
  await m.run('pending.close', { id: a.value.id, outcome: 'hecho', reason: 'listo' });
  assert.strictEqual((await m.run('pending.create', DEUDA)).value.created, true);
});

// 🔴 Falla con: una lectura cortada tomada por «no hay» crearía un duplicado en cada noche.
test('T3 GitHub_LecturaCortada_NoMedido_NoCrea', async () => {
  const m = mundo({ pending: 'github', place: { repo: REPO }, gh: { fail: { [`GET repos/${REPO}/issues`]: { status: 502, message: 'Bad Gateway' } } } });
  const l = await m.run('pending.list', {});
  assert.strictEqual(l.ok, false);
  assert.strictEqual(l.reason, 'no_medido');
  const c = await m.run('pending.create', DEUDA);
  assert.strictEqual(c.reason, 'no_medido');
  assert.deepStrictEqual(m.leerGh().issues[REPO] || [], []);
});

test('T4 GitHub_NoEsPendiente_NoSeListaNiCierra', async () => {
  const m = mundo({ pending: 'github', place: { repo: REPO }, gh: { issuesConPulls: true, issues: { [REPO]: [
    { number: 1, state: 'open', title: 'DEF-1 · Un pedido de trabajo de una historia', labels: ['tipo:Historia'] },
    { number: 2, state: 'open', title: 'sin clave adelante', labels: ['pendiente/deuda'] },
    { number: 3, state: 'closed', title: 'DEF-3 · ya cerrado', labels: ['pendiente/deuda'] },
  ] }, pulls: { [REPO]: [{ number: 4, state: 'open', title: 'DEF-4 · un pull request', head: { ref: 'x' }, base: { repo: { full_name: REPO } }, user: { login: 'a', type: 'User' } }] } } });
  assert.deepStrictEqual((await m.run('pending.list', {})).value, []);
  for (const id of ['1', '2', '3', '4', '99']) {
    const r = await m.run('pending.close', { id, outcome: 'hecho', reason: 'x' });
    assert.strictEqual(r.ok, false, id);
    assert.strictEqual(r.reason, 'no_encontrado', `${id}: ${r.detail}`);
  }
  assert.strictEqual(m.leerGh().issues[REPO][0].state, 'open');
  assert.strictEqual((await m.run('pending.close', { id: 'DEF-1', outcome: 'hecho', reason: 'x' })).reason, 'rechazado');
});

test('T5 GitHub_SinLugar_YLugarMalo', async () => {
  // con la plataforma y sin el lugar, la puerta va al tablero: no llama al conector
  const sin = mundo({ pending: 'github' });
  const w = PD.where(sin.opts);
  assert.strictEqual(w.connector, 'site');
  // un lugar sin repo, o con una ruta que no es la de un repo, no escribe en ningún lado
  for (const place of [{ project: 'acme/x' }, { repo: '../../etc' }, { repo: 'acme/pendientes/../otro' }]) {
    const m = mundo({ pending: 'github', place });
    const r = await m.run('pending.create', DEUDA);
    assert.strictEqual(r.ok, false, JSON.stringify(place));
    assert.strictEqual(r.reason, 'sin_plataforma', JSON.stringify(r));
    assert.deepStrictEqual(m.leerGh().issues, {});
  }
});

// 🔴 Falla con: un título armado por una consola perdería «&», «%» o las comillas; en Windows abriría otro comando.
test('T6 GitHub_TituloConCaracteresDeConsola_Windows @windows', async () => {
  const m = mundo({ pending: 'github', place: { repo: REPO } });
  const raro = 'C:\\Users\\Ana Pérez\\.tycon & "comillas" %PATH% | más';
  const c = await m.run('pending.create', { ...DEUDA, title: raro });
  assert.strictEqual(c.ok, true, JSON.stringify(c));
  assert.strictEqual(m.leerGh().issues[REPO][0].title, `DEF-12 · ${raro}`);
  const l = await m.run('pending.list', { kind: 'deuda' });
  assert.strictEqual(l.value[0].title, raro);
});

// ── Azure DevOps ──
const ADO = { project: 'Producto', org: 'acme' };
const ESTADOS_AGILE = { 'estados-Producto-Task.json': [{ name: 'New', category: 'Proposed' }, { name: 'Active', category: 'InProgress' }, { name: 'Closed', category: 'Completed' }, { name: 'Removed', category: 'Removed' }] };
const ESTADOS_BASIC = { 'estados-Producto-Task.json': [{ name: 'To Do', category: 'Proposed' }, { name: 'Doing', category: 'InProgress' }, { name: 'Done', category: 'Completed' }] };
/** Las llamadas que recibió el az de mentira: `[paso, args]`. */
const llamadasAz = (m) => {
  const f = path.join(m.fixaz, 'llamadas.log');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { const i = l.indexOf('\t'); return [l.slice(0, i), JSON.parse(l.slice(i + 1))]; }) : [];
};
const creado = (m, id) => JSON.parse(fs.readFileSync(path.join(m.fixaz, 'creados', `${id}.json`), 'utf8'));
const estadoDe = (m, id) => { try { return fs.readFileSync(path.join(m.fixaz, `estado-${id}`), 'utf8'); } catch { return creado(m, id).estado; } };

// 🔴 Falla con: Azure DevOps no declaraba las operaciones de los pendientes y la capa contestaba no_soportado.
test('T7 Ado_CrearListarCerrar', async () => {
  const m = mundo({ pending: 'azure-devops', place: ADO, azEstados: ESTADOS_AGILE });
  const c = await m.run('pending.create', DEUDA);
  assert.strictEqual(c.ok, true, JSON.stringify(c));
  assert.strictEqual(c.connector, 'azure-devops');
  const w = creado(m, c.value.id);
  assert.deepStrictEqual([w.proyecto, w.tipo, w.titulo, w.tags], ['Producto', 'Task', 'DEF-12 · El lector de fotos no avisa si el archivo está roto', 'pendiente/deuda']);
  // la descripción va por archivo: az no la lee como opción ni la consola la parte
  const crear = llamadasAz(m).find(([p]) => p === 'crear')[1];
  // la organización, como el argumento entero de --organization (no como un pedazo de un texto)
  assert.strictEqual(crear.args[crear.args.indexOf('--organization') + 1], 'https://dev.azure.com/acme', JSON.stringify(crear.args));
  assert.match(Object.values(crear.archivos).join('\n'), /Se vio el 6\/12\.[\s\S]*Historia: 9\.4/);
  const otra = await m.run('pending.create', { kind: 'propuesta-guia', key: 'guia-3', title: 'Guía de los pendientes en Azure DevOps' });
  const l = await m.run('pending.list', {});
  assert.strictEqual(l.ok, true, JSON.stringify(l));
  assert.deepStrictEqual(l.value.map((p) => [p.kind, p.key, p.state]).sort(), [['deuda', 'DEF-12', 'abierto'], ['propuesta-guia', 'guia-3', 'abierto']]);
  assert.strictEqual((await m.run('pending.close', { id: c.value.id, outcome: 'hecho', reason: 'quedó hecho' })).ok, true);
  assert.strictEqual((await m.run('pending.close', { id: otra.value.id, outcome: 'descartado', reason: 'no aplica' })).ok, true);
  assert.deepStrictEqual([estadoDe(m, c.value.id), estadoDe(m, otra.value.id)], ['Closed', 'Removed']);
  assert.deepStrictEqual((await m.run('pending.list', {})).value, []);
  // Basic no tiene Removed: descartado va a Done, con el motivo en el comentario
  const b = mundo({ pending: 'azure-devops', place: ADO, azEstados: ESTADOS_BASIC });
  const x = await b.run('pending.create', DEUDA);
  fs.writeFileSync(path.join(b.fixaz, `estado-${x.value.id}`), 'To Do');
  assert.strictEqual((await b.run('pending.close', { id: x.value.id, outcome: 'descartado', reason: 'no aplica' })).ok, true);
  assert.strictEqual(estadoDe(b, x.value.id), 'Done');
  const coment = llamadasAz(b).filter(([p]) => p === 'comentario').pop()[1].args;
  assert.strictEqual(coment[coment.indexOf('--discussion') + 1], 'Descartado: no aplica');
});

test('T8 Ado_ClaveAbierta_NoDuplica', async () => {
  const m = mundo({ pending: 'azure-devops', place: ADO, azEstados: ESTADOS_AGILE });
  const a = await m.run('pending.create', DEUDA);
  const b = await m.run('pending.create', DEUDA);
  assert.deepStrictEqual(b.value, { id: a.value.id, created: false });
  assert.strictEqual(llamadasAz(m).filter(([p]) => p === 'crear').length, 1);
});

test('T9 Ado_LecturaCortada_NoMedido_NoCrea', async () => {
  for (const paso of ['wiql', 'lote', 'estados']) {
    const m = mundo({ pending: 'azure-devops', place: ADO, azEstados: ESTADOS_AGILE });
    // uno ya abierto: la lectura tiene algo que leer en cada paso
    assert.strictEqual((await m.run('pending.create', { ...DEUDA, key: 'DEF-1' })).ok, true);
    const r = await m.run('pending.create', DEUDA, { env: { TYCON_AZ_FAIL: paso } });
    assert.strictEqual(r.ok, false, paso);
    assert.strictEqual(r.reason, 'no_medido', `${paso}: ${r.detail}`);
    assert.strictEqual(llamadasAz(m).filter(([p]) => p === 'crear').length, 1, paso);
    assert.strictEqual((await m.run('pending.list', {}, { env: { TYCON_AZ_FAIL: paso } })).reason, 'no_medido', paso);
  }
  // la búsqueda encuentra uno que la lectura no devuelve (borrado entre las dos, o sin permiso): la lista no es entera
  const corta = mundo({ pending: 'azure-devops', place: ADO, azEstados: ESTADOS_AGILE });
  fs.writeFileSync(path.join(corta.fixaz, 'wiql-Producto.json'), JSON.stringify({ workItems: [{ id: 900 }] }));
  const rc = await corta.run('pending.create', DEUDA);
  assert.strictEqual(rc.reason, 'no_medido', rc.detail);
  assert.strictEqual(llamadasAz(corta).filter(([p]) => p === 'crear').length, 0);
  // con algo que no es JSON, tampoco
  const g = mundo({ pending: 'azure-devops', place: ADO, azEstados: ESTADOS_AGILE });
  assert.strictEqual((await g.run('pending.list', {}, { env: { TYCON_AZ_GARBAGE: 'wiql' } })).reason, 'no_medido');
});

test('T10 Ado_NoEsPendiente_NoSeCierra', async () => {
  const m = mundo({ pending: 'azure-devops', place: ADO, azEstados: ESTADOS_AGILE });
  // un pedido de trabajo de una historia (otra etiqueta), uno de otro proyecto, uno ya cerrado
  fs.writeFileSync(path.join(m.fixaz, 'wi-500.json'), JSON.stringify({ id: 500, fields: { 'System.Title': 'DEF-1 · historia', 'System.Tags': 'arnes:abc', 'System.State': 'New', 'System.WorkItemType': 'Task', 'System.TeamProject': 'Producto' } }));
  fs.writeFileSync(path.join(m.fixaz, 'wi-501.json'), JSON.stringify({ id: 501, fields: { 'System.Title': 'DEF-2 · otro', 'System.Tags': 'pendiente/deuda', 'System.State': 'New', 'System.WorkItemType': 'Task', 'System.TeamProject': 'Otro' } }));
  fs.writeFileSync(path.join(m.fixaz, 'wi-502.json'), JSON.stringify({ id: 502, fields: { 'System.Title': 'DEF-3 · cerrado', 'System.Tags': 'pendiente/deuda', 'System.State': 'Closed', 'System.WorkItemType': 'Task', 'System.TeamProject': 'Producto' } }));
  for (const id of ['500', '501', '502']) {
    const r = await m.run('pending.close', { id, outcome: 'hecho', reason: 'x' });
    assert.strictEqual(r.reason, 'no_encontrado', `${id}: ${r.detail}`);
  }
  assert.strictEqual(llamadasAz(m).filter(([p]) => p === 'comentario' || p === 'actualizar').length, 0);
});

test('T11 Ado_SinLugar_YOrganizacion', async () => {
  for (const [place, motivo] of [[{ org: 'acme' }, 'sin_plataforma'], [{ project: 'Producto' }, 'sin_credencial'], [{ project: 'Producto', org: 'https://evil.example.com' }, 'rechazado'], [{ project: 'Pro"ducto', org: 'acme' }, 'rechazado'], [{ project: 'Producto', org: 'acme', type: "Task' OR '1'='1" }, 'rechazado']]) {
    const m = mundo({ pending: 'azure-devops', place, azEstados: ESTADOS_AGILE });
    const r = await m.run('pending.list', {});
    assert.strictEqual(r.reason, motivo, `${JSON.stringify(place)}: ${r.detail}`);
    assert.deepStrictEqual(llamadasAz(m), []);
  }
  // sin org en el lugar, la de la máquina
  const m = mundo({ pending: 'azure-devops', place: { project: 'Producto' }, azEstados: ESTADOS_AGILE });
  fs.mkdirSync(path.join(m.home, '.tycon'), { recursive: true });
  const r = await m.run('pending.list', {}, { env: { TYCON_ADO_ORG: 'acme' } });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
});

// 🔴 Falla con: en Windows az es az.cmd y va por la consola: un título con «&» o comillas abriría otro comando.
test('T12 Ado_Windows_TituloPorArchivo @windows', () => {
  const P = require(path.join(ROOT, 'integrations', 'azure-devops', 'scripts', 'pending.js'));
  const WI = require(path.join(ROOT, 'integrations', 'azure-devops', 'scripts', 'work-items.js'));
  const pedido = P.pedidoDeCrear({ org: 'https://dev.azure.com/acme', project: 'Producto', type: 'Task' }, { ...DEUDA, title: 'rompe & "todo" %PATH%' });
  try {
    const win = WI.azConsoleCall('az', pedido.args, 'win32');
    assert.ok(!win.problem, win.problem);
    assert.strictEqual(win.shell, true);
    const titulo = win.args[win.args.indexOf('"--title"') + 1];
    assert.match(titulo, /^"@.*arg-\d+\.txt"$/, titulo);
    assert.strictEqual(fs.readFileSync(titulo.slice(2, -1), 'utf8'), 'DEF-12 · rompe & "todo" %PATH%');
    win.cleanup();
    // fuera de Windows, la llamada va sin consola y sin archivos
    const mac = WI.azConsoleCall('az', pedido.args, 'darwin');
    assert.strictEqual(mac.shell, false);
    assert.ok(mac.args.includes('DEF-12 · rompe & "todo" %PATH%'));
  } finally { pedido.limpiar(); }
});

// 🔴 Falla con: el perfil decía «producto» y Azure devolvía «Producto»: crear y listar andaban, y cerrar contestaba
// no_encontrado. Y la búsqueda por el prefijo «pendiente/» no encuentra nada en Azure, que compara la etiqueta entera.
test('T13 Ado_ProyectoConOtrasMayusculas_YEtiquetaEntera', async () => {
  const m = mundo({ pending: 'azure-devops', place: { project: 'Producto', org: 'acme', type: 'task' }, azEstados: { 'estados-Producto-task.json': ESTADOS_AGILE['estados-Producto-Task.json'] } });
  const c = await m.run('pending.create', DEUDA);
  assert.strictEqual(c.ok, true, JSON.stringify(c));
  // Azure guarda el tipo con su nombre canónico
  const f = path.join(m.fixaz, 'creados', `${c.value.id}.json`);
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), tipo: 'Task' }));
  const r = await m.run('pending.close', { id: c.value.id, outcome: 'hecho', reason: 'listo' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  // la consulta nombra cada etiqueta entera, nunca el prefijo solo
  const q = llamadasAz(m).filter(([p]) => p === 'wiql').map(([, x]) => Object.values(x.archivos).join(''));
  assert.ok(q.length > 0);
  for (const t of q) {
    assert.match(t, /CONTAINS 'pendiente\/deuda'/);
    assert.doesNotMatch(t, /CONTAINS 'pendiente\/'/);
  }
});

// 🔴 Falla con (T-631, revisión a posteriori del #2416): la consulta traía también los pendientes cerrados y los leía de a
//    200 antes de filtrarlos: crece sin tope con los años, y pasado el límite de resultados de Azure no se crea nada más.
test('T15 Ado_Consulta_SinLosCerrados @T-631', async () => {
  const m = mundo({ pending: 'azure-devops', place: ADO, azEstados: ESTADOS_AGILE });
  const c = await m.run('pending.create', DEUDA);
  assert.strictEqual(c.ok, true, JSON.stringify(c));
  const q = llamadasAz(m).filter(([p]) => p === 'wiql').map(([, x]) => Object.values(x.archivos).join(''));
  assert.ok(q.length > 0);
  for (const t of q) assert.match(t, /AND \[System\.State\] NOT IN \('Closed', 'Removed'\)/, t);
  const consultas = (x) => llamadasAz(x).filter(([p]) => p === 'wiql').map(([, y]) => JSON.parse(Object.values(y.archivos).join('')).query);
  // un estado cerrado con comilla entra con la comilla doblada, como pide la consulta
  const conComilla = mundo({ pending: 'azure-devops', place: ADO, azEstados: { 'estados-Producto-Task.json': [{ name: 'New', category: 'Proposed' }, { name: "Won't fix", category: 'Completed' }] } });
  await conComilla.run('pending.create', DEUDA);
  assert.ok(consultas(conComilla).length > 0);
  for (const t of consultas(conComilla)) assert.ok(t.endsWith("AND [System.State] NOT IN ('Won''t fix')"), t);
  // sin ningún estado de categoría cerrada, la consulta va sin el filtro (un `NOT IN ()` vacío no es una consulta)
  const sinCerrados = mundo({ pending: 'azure-devops', place: ADO, azEstados: { 'estados-Producto-Task.json': [{ name: 'New', category: 'Proposed' }, { name: 'Active', category: 'InProgress' }] } });
  await sinCerrados.run('pending.create', DEUDA);
  assert.ok(consultas(sinCerrados).length > 0);
  for (const t of consultas(sinCerrados)) assert.ok(!/System\.State/.test(t), t);
});

// T14 TituloLargo_SeRecortaSinTocarLaClave
// La puerta acepta títulos más largos que los que admiten GitHub (256 caracteres) y Azure DevOps (255): el título se
// recorta con «…», nunca la clave, y va entero en la descripción, como en GitLab.
// 🔴 Falla con: mandar el título entero (la plataforma lo rechaza y el pendiente no se crea nunca).
test('T14 TituloLargo_SeRecortaSinTocarLaClave', async () => {
  // lo más largo que acepta la puerta (300) pasa del tope de las dos plataformas con la clave adelante
  const largo = `Un título larguísimo ${'con tildes áé y más palabras '.repeat(14)}`.slice(0, 290).trim();
  assert.ok(largo.length > 260 && largo.length <= 300);
  const gh = mundo({ pending: 'github', place: { repo: REPO } });
  const c = await gh.run('pending.create', { ...DEUDA, title: largo });
  assert.strictEqual(c.ok, true, JSON.stringify(c));
  const issue = gh.leerGh().issues[REPO][0];
  assert.ok([...issue.title].length <= 256, `${[...issue.title].length}`);
  assert.ok(issue.title.startsWith('DEF-12 · ') && issue.title.endsWith('…'), issue.title);
  assert.ok(issue.body.includes(largo), 'el título entero en la descripción');
  assert.deepStrictEqual((await gh.run('pending.list', {})).value.map((p) => p.key), ['DEF-12'], 'la clave sigue leyéndose');
  assert.deepStrictEqual((await gh.run('pending.create', { ...DEUDA, title: largo })).value, { id: c.value.id, created: false });
  const ado = mundo({ pending: 'azure-devops', place: ADO, azEstados: ESTADOS_AGILE });
  const a = await ado.run('pending.create', { ...DEUDA, title: largo });
  assert.strictEqual(a.ok, true, JSON.stringify(a));
  const w = creado(ado, a.value.id);
  assert.ok([...w.titulo].length <= 255, `${[...w.titulo].length}`);
  assert.ok(w.titulo.startsWith('DEF-12 · ') && w.titulo.endsWith('…'), w.titulo);
  const crear = llamadasAz(ado).find(([x]) => x === 'crear')[1];
  assert.ok(Object.values(crear.archivos).join('\n').includes(largo), 'el título entero en la descripción');
  // uno que entra no cambia
  const corto = mundo({ pending: 'github', place: { repo: REPO } });
  await corto.run('pending.create', DEUDA);
  assert.strictEqual(corto.leerGh().issues[REPO][0].title, 'DEF-12 · El lector de fotos no avisa si el archivo está roto');
});

// 🔴 Falla con: la historia queda en la descripción al crear y la lista no la devuelve; el revisor de las deudas
// (DEFTR-C1) no encuentra una deuda cuya clave no nombra la historia.
test('T16 ListarDevuelveLaHistoria_GitHubYAdo @T-618', async () => {
  for (const [nombre, m] of [['github', mundo({ pending: 'github', place: { repo: REPO } })], ['azure-devops', mundo({ pending: 'azure-devops', place: ADO, azEstados: ESTADOS_AGILE })]]) {
    assert.strictEqual((await m.run('pending.create', DEUDA)).ok, true, nombre);
    assert.strictEqual((await m.run('pending.create', { kind: 'deuda', key: 'DEF-13', title: 'Otra sin historia', detail: 'nada más' })).ok, true, nombre);
    const l = await m.run('pending.list', {});
    assert.strictEqual(l.ok, true, `${nombre}: ${JSON.stringify(l)}`);
    assert.deepStrictEqual(l.value.map((p) => [p.key, p.story]).sort(), [['DEF-12', '9.4'], ['DEF-13', undefined]], nombre);
    assert.deepStrictEqual(PD.deLaHistoria(l.value, '9.4').map((p) => p.key), ['DEF-12'], `${nombre}: la encuentra aunque la clave no nombre la historia`);
    if (nombre === 'azure-devops') {
      // Azure devuelve sólo los campos pedidos: la lectura por lotes tiene que pedir la descripción
      const lotes = llamadasAz(m).filter(([p]) => p === 'lote').map(([, c]) => JSON.parse(Object.values(c.archivos)[0]));
      assert.ok(lotes.length && lotes.every((c) => c.fields.includes('System.Description')), JSON.stringify(lotes));
    }
  }
});
