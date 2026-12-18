'use strict';
/*
 * office-my-assigned.test.js — lo asignado a la persona de la máquina, leído con su propio token (my-assigned.js), y
 * cuándo lo consulta el proceso de la oficina (office/server.js). También la oficina local: «asignada a vos» en las
 * historias de tus proyectos (project-stories.js).
 *
 * El archivo `<estado>/office/my-assigned.json` lleva sólo la lista blanca de la noche, nunca el token ni el texto del
 * «no» de la plataforma, y una falla nunca se escribe como una lista vacía. Las pruebas del proceso usan un lector de
 * juguete (TYCON_OFFICE_ASSIGNED_READ) y relojes cortos que valen sólo con TYCON_OFFICE_TEST=1.
 * stable-data: las fechas salen del reloj del proceso o de valores fijos; las esperas son cortas y acotadas.
 *
 * T1 MyAssigned_Medido_ListaBlanca · T2 MyAssigned_NuncaElToken · T3 MyAssigned_Falla_NoEsCero ·
 * T4 MyAssigned_EnlaceSoloHttp · T11 Office_Asignados_CadaIntervalo · T12 Office_Asignados_TresMomentos ·
 * T13 Office_Asignados_PisoYEspera · T14 Office_Asignados_Apagado · T23 ProjectStories_AsignadaAVos ·
 * T29 ProjectStories_PedidoConElLectorDelArnes · T30 MyAssigned_DosEspaciosDeTrabajo_Recortada ·
 * T31 MyAssigned_ApagadoNoSeSalteaConVariable
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const MY = path.join(ROOT, 'scripts', 'tools', 'office', 'my-assigned.js');
const OFFICE = path.join(ROOT, 'scripts', 'tools', 'office.js');
const VENDOR_WS = path.join(ROOT, 'scripts', 'tools', 'office', 'vendor', 'ws');
const { stateDir, claudeDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const { rutaMaquina } = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
const MA = () => require(MY);
const PS = () => require(path.join(ROOT, 'scripts', 'tools', 'office', 'project-stories.js'));

const dirs = [];
const started = new Set();
const killStarted = () => { for (const pid of started) { try { process.kill(pid, 'SIGKILL'); } catch { /* ya salió */ } } started.clear(); };
test.afterEach(killStarted);
test.after(() => { killStarted(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (cond()) return true; await sleep(40); } return cond(); };

/** Una máquina de juguete: casa, estado, un árbol sin perfil (o con el que se le dé) y el entorno. */
function maquina({ perfil = null, more = {} } = {}) {
  const home = tmp('mia-casa-');
  const tree = tmp('mia-arbol-');
  if (perfil) fs.writeFileSync(path.join(tree, 'team-profile.json'), JSON.stringify(perfil));
  fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify({ version: 1 }));
  const sdir = stateDir(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_HOME: path.join(home, '.tycon'), TYCON_TREE: tree, ...more };
  for (const k of ['TYCON_PROFILE', 'TYCON_ASSIGNED_LIVE', 'TYCON_ASSIGNED_EVERY_MINUTES', 'GH_TOKEN', 'GITHUB_TOKEN', 'TYCON_ADO_ORG', 'TYCON_INTEGRATIONS_DIR']) if (!(k in more)) delete env[k];
  return { home, tree, sdir, env };
}
const leerArchivo = (m) => JSON.parse(fs.readFileSync(MA().fileOf(m.sdir), 'utf8'));
/** Una plataforma de mentira: elige `prueba` y contesta lo que se le diga. */
const plataforma = (respuestas) => {
  const pedidos = [];
  return { pedidos, choose: () => ({ ok: true, value: { connector: 'prueba', origin: 'perfil:workItems' } }), run: async (op, args) => { pedidos.push({ op, args }); return respuestas.shift(); } };
};

// ── La lectura en la máquina ─────────────────────────────────────────────────────────────────

test('T1 MyAssigned_Medido_ListaBlanca @story-8.343 @ac-1: el archivo trae sólo la lista blanca, id como texto, plataforma y medido_en', async () => {
  const m = maquina();
  const p = plataforma([{ ok: true, value: [
    { id: 11, proyecto: 'Proyecto X', tipo: 'Task', estado: 'Active', asignado: 'Dev.A@Acme.Example', dias_en_estado: 3, enlace: 'https://dev.azure.com/prueba/x/_workitems/edit/11', dependencias: false, titulo: '  un   titulo\n largo ', nombre: 'NOMBRE-VISIBLE', descripcion: 'DESCRIPCION-PRIVADA' },
    { tipo: 'historia', id: 'a1b2', titulo: 'de clickup', estado: 'Open', asignado: 'ana', enlace: 'https://app.clickup.com/t/a1b2' },
  ] }]);
  const doc = await MA().refresh({ sdir: m.sdir, env: m.env, home: m.home, tree: m.tree, platform: p, now: Date.parse('2026-12-05T15:00:00Z') });
  assert.deepStrictEqual(p.pedidos, [{ op: 'assigned.list', args: p.pedidos[0].args }]);
  assert.strictEqual(p.pedidos[0].args.mine, true, 'pide lo de la persona del token');
  const f = leerArchivo(m);
  assert.deepStrictEqual(f, doc);
  assert.strictEqual(f.v, 1);
  assert.strictEqual(f.estado, 'medido');
  assert.strictEqual(f.motivo, null);
  assert.strictEqual(f.plataforma, 'prueba');
  assert.strictEqual(f.medido_en, '2026-12-05T15:00:00.000Z');
  assert.strictEqual(f.recortado, false);
  assert.deepStrictEqual(f.pedidos, [
    { id: '11', proyecto: 'Proyecto X', tipo: 'Task', estado: 'Active', asignado: 'dev.a@acme.example', dias_en_estado: 3, enlace: 'https://dev.azure.com/prueba/x/_workitems/edit/11', dependencias: false, titulo: 'un titulo largo' },
    { id: 'a1b2', proyecto: null, tipo: 'historia', estado: 'Open', asignado: 'ana', dias_en_estado: null, enlace: 'https://app.clickup.com/t/a1b2', dependencias: false, titulo: 'de clickup' },
  ]);
  const texto = fs.readFileSync(MA().fileOf(m.sdir), 'utf8');
  assert.ok(!texto.includes('NOMBRE-VISIBLE') && !texto.includes('DESCRIPCION-PRIVADA'), 'nada fuera de la lista blanca');
  assert.ok(!fs.readdirSync(path.dirname(MA().fileOf(m.sdir))).some((x) => /\.tmp/.test(x)), 'escritura atómica: no queda el temporal');
});

test('T2 MyAssigned_NuncaElToken @story-8.343 @ac-2: el token y el texto del «no» no salen; motivo es un código', () => {
  const SECRETO = `ghp_${'Zq7'.repeat(12)}`;
  const m = maquina({ perfil: { integrations: { platform: { workItems: 'github' } } } });
  const estado = path.join(m.home, 'gh.json');
  fs.writeFileSync(estado, JSON.stringify({ user: 'dev-a', fail: { 'GET issues': { status: 401, message: `Bad credentials ${SECRETO}` } } }));
  const env = { ...m.env, TYCON_GH_CMD: path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-gh.js'), FAKE_GH_STATE: estado, GH_TOKEN: SECRETO };
  const r = spawnSync(process.execPath, [MY, '--refresh'], { env, encoding: 'utf8', timeout: 30000 });
  assert.strictEqual(r.status, 1, `no medido sale 1: ${r.stderr}`);
  const texto = fs.readFileSync(MA().fileOf(m.sdir), 'utf8');
  const f = JSON.parse(texto);
  assert.strictEqual(f.estado, 'no_medido');
  assert.strictEqual(f.motivo, 'sin_credencial', 'sólo el código del contrato');
  assert.ok(require(path.join(ROOT, 'scripts', 'lib', 'platform', 'contract.js')).REASONS.includes(f.motivo));
  assert.ok(!texto.includes(SECRETO), 'el token no está en el archivo');
  assert.ok(typeof f.nota === 'string' && /oculto/.test(f.nota), `la nota queda limpia: ${f.nota}`);
  assert.ok(!`${r.stdout}${r.stderr}`.includes(SECRETO), 'ni en la salida');
  const datos = MA().forSite(f);
  assert.ok(!('nota' in datos) && !JSON.stringify(datos).includes('Bad credentials'), 'al sitio no viaja el detalle');
  const log = path.join(m.sdir, 'office', 'site-link.log');
  assert.ok(!fs.existsSync(log) || !fs.readFileSync(log, 'utf8').includes(SECRETO), 'ni en el registro');
});

test('T3 MyAssigned_Falla_NoEsCero @story-8.343 @ac-3: una falla es no_medido con su motivo, sin pedidos, y conserva la última buena', async () => {
  const m = maquina();
  const p = plataforma([
    { ok: true, value: [{ id: 5, titulo: 'el de antes', estado: 'Active', asignado: 'dev.a@acme.example', enlace: 'https://dev.azure.com/prueba/x/_workitems/edit/5' }] },
    { ok: false, reason: 'red', detail: 'getaddrinfo ENOTFOUND dev.azure.com' },
  ]);
  await MA().refresh({ sdir: m.sdir, env: m.env, home: m.home, tree: m.tree, platform: p, now: Date.parse('2026-12-05T15:00:00Z') });
  const f = await MA().refresh({ sdir: m.sdir, env: m.env, home: m.home, tree: m.tree, platform: p, now: Date.parse('2026-12-05T15:05:00Z') });
  assert.strictEqual(f.estado, 'no_medido');
  assert.strictEqual(f.motivo, 'red');
  assert.ok(!('pedidos' in f), 'una falla nunca se escribe como una lista vacía');
  assert.strictEqual(f.medido_en, '2026-12-05T15:05:00.000Z');
  assert.strictEqual(f.ultimo_medido.medido_en, '2026-12-05T15:00:00.000Z');
  assert.deepStrictEqual(f.ultimo_medido.pedidos.map((x) => x.id), ['5']);
  // una lista vacía medida quiere decir «no tenés nada asignado»
  const vacia = await MA().refresh({ sdir: m.sdir, env: m.env, home: m.home, tree: m.tree, platform: plataforma([{ ok: true, value: [] }]), now: Date.parse('2026-12-05T15:10:00Z') });
  assert.strictEqual(vacia.estado, 'medido');
  assert.deepStrictEqual(vacia.pedidos, []);
  // una plataforma que no responde con una lista tampoco es «nada»
  const rara = await MA().refresh({ sdir: m.sdir, env: m.env, home: m.home, tree: m.tree, platform: plataforma([{ ok: true, value: { no: 'lista' } }]), now: Date.parse('2026-12-05T15:15:00Z') });
  assert.strictEqual(rara.estado, 'no_medido');
  assert.strictEqual(rara.motivo, 'no_medido');
});

test('T4 MyAssigned_EnlaceSoloHttp @story-8.343 @ac-1: un enlace que no es http ni https no se guarda', async () => {
  const m = maquina();
  const p = plataforma([{ ok: true, value: [
    { id: 1, titulo: 'malo', enlace: 'javascript:alert(1)' }, { id: 2, titulo: 'archivo', enlace: 'file:///etc/passwd' }, { id: 3, titulo: 'bueno', enlace: 'http://x.example/3' },
  ] }]);
  const f = await MA().refresh({ sdir: m.sdir, env: m.env, home: m.home, tree: m.tree, platform: p, now: Date.parse('2026-12-05T15:00:00Z') });
  assert.deepStrictEqual(f.pedidos.map((x) => [x.id, x.enlace]), [['1', null], ['2', null], ['3', 'http://x.example/3']]);
});

// ── Cuándo consulta el proceso de la oficina ────────────────────────────────────────────────

/** Una oficina de juguete con una sesión viva y un lector de lo asignado que anota cada corrida. */
function oficina({ perfil = null, more = {} } = {}) {
  const m = maquina({ perfil, more });
  for (const d of ['active', 'adhoc', 'doing']) fs.mkdirSync(path.join(m.sdir, d), { recursive: true });
  const sessions = path.join(claudeDir(m.home), 'sessions');
  fs.mkdirSync(sessions, { recursive: true });
  fs.writeFileSync(path.join(sessions, 's1.json'), JSON.stringify({ pid: process.pid, sessionId: 's1', name: 'Alfa', status: 'busy', statusUpdatedAt: Date.now() }));
  const script = path.join(m.home, 'lector-asignados.js');
  const log = `${script}.log`;
  const code = `${script}.code`;
  fs.writeFileSync(script, `const fs = require('fs');
fs.appendFileSync(${JSON.stringify(log)}, Date.now() + '\\n');
let c = 0; try { c = Number(fs.readFileSync(${JSON.stringify(code)}, 'utf8')) || 0; } catch {}
process.exit(c);`);
  m.reader = script;
  m.runs = () => { try { return fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(Number); } catch { return []; } };
  m.failWith = (n) => fs.writeFileSync(code, String(n));
  return m;
}
function abrir(m, more = {}) {
  const env = { ...m.env, TYCON_OFFICE_NO_BROWSER: '1', TYCON_OFFICE_TEST: '1', TYCON_OFFICE_LINK: '0', TYCON_OFFICE_ASSIGNED_READ: m.reader, ...more };
  const r = spawnSync(process.execPath, [OFFICE, '--open'], { input: '', env, encoding: 'utf8', timeout: 20000 });
  let lock = null;
  try { lock = JSON.parse(fs.readFileSync(path.join(m.sdir, 'office', 'server.json'), 'utf8')); } catch { /* abajo */ }
  assert.ok(lock && lock.pid, `la oficina arrancó: ${r.stderr}`);
  started.add(lock.pid);
  return lock;
}
function pagina(lock) {
  const WebSocket = require(VENDOR_WS);
  const ws = new WebSocket(`ws://127.0.0.1:${lock.port}/live?t=${lock.token}`, { origin: `http://127.0.0.1:${lock.port}`, headers: { host: `127.0.0.1:${lock.port}` } });
  ws.fotos = [];
  ws.on('message', (raw) => ws.fotos.push(JSON.parse(String(raw))));
  ws.on('error', () => { /* el cierre lo dice */ });
  ws.opened = new Promise((resolve) => ws.on('open', resolve));
  return ws;
}
function aviso(lock, type) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ type });
    const req = http.request({ host: '127.0.0.1', port: lock.port, path: `/event?t=${lock.token}`, method: 'POST', headers: { host: `127.0.0.1:${lock.port}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject);
    req.end(body);
  });
}

test('T11 Office_Asignados_CadaIntervalo @story-8.343 @ac-8: con alguien mirando lee en cada intervalo; sin nadie, no', async () => {
  const m = oficina();
  const lock = abrir(m, { TYCON_WAIT_TIMES: 'office.assigned_ms=400,office.assigned_gap_ms=50' });
  assert.ok(await until(() => m.runs().length >= 1), 'la primera, al arrancar');
  await sleep(1300);
  assert.strictEqual(m.runs().length, 1, 'sin páginas ni sitio no lee cada intervalo');
  const p = pagina(lock);
  await p.opened;
  await sleep(1500);
  const conPagina = m.runs().length;
  assert.ok(conPagina >= 4 && conPagina <= 7, `con una página lee en cada intervalo (${conPagina})`);
  p.close();
  await sleep(500);
  const cerrada = m.runs().length;
  await sleep(1200);
  assert.strictEqual(m.runs().length, cerrada, 'sin nadie mirando deja de leer');

  // el intervalo: la variable, si no el archivo de la máquina, si no el perfil; nunca menos de un minuto
  const n = maquina({ perfil: { assigned: { every_minutes: 30 } } });
  assert.strictEqual(MA().everyMinutes({ env: n.env, home: n.home, tree: n.tree }), 30, 'el del perfil');
  fs.mkdirSync(path.dirname(rutaMaquina(n.home)), { recursive: true });
  fs.writeFileSync(rutaMaquina(n.home), JSON.stringify({ assigned: { every_minutes: 20 } }));
  assert.strictEqual(MA().everyMinutes({ env: n.env, home: n.home, tree: n.tree }), 20, 'la máquina le gana al perfil');
  assert.strictEqual(MA().everyMinutes({ env: { ...n.env, TYCON_ASSIGNED_EVERY_MINUTES: '10' }, home: n.home, tree: n.tree }), 10, 'la variable le gana a los dos');
  assert.strictEqual(MA().everyMinutes({ env: maquina().env, home: tmp('casa-'), tree: tmp('arbol-') }), 5, 'sin valor, 5');
  // las variables de prueba valen sólo con TYCON_OFFICE_TEST=1
  assert.deepStrictEqual(MA().timings({ TYCON_WAIT_TIMES: 'office.assigned_ms=400,office.assigned_gap_ms=50' }, 5), { everyMs: 5 * 60000, gapMs: 60000 });
  assert.deepStrictEqual(MA().timings({ TYCON_OFFICE_TEST: '1', TYCON_WAIT_TIMES: 'office.assigned_ms=400,office.assigned_gap_ms=50' }, 5), { everyMs: 400, gapMs: 50 });
  assert.deepStrictEqual(MA().timings({}, 0), { everyMs: 60000, gapMs: 60000 }, 'piso de un minuto');
});

test('T12 Office_Asignados_TresMomentos @story-8.343 @ac-9: al arrancar, con una sesión nueva, con la primera página y cuando una ejecución toma o suelta una historia', async () => {
  const m = oficina();
  const lock = abrir(m, { TYCON_WAIT_TIMES: 'office.assigned_ms=3600000,office.assigned_gap_ms=50' });
  assert.ok(await until(() => m.runs().length === 1), 'una al arrancar');
  assert.strictEqual(await aviso(lock, 'session'), 204);
  assert.ok(await until(() => m.runs().length === 2), 'una con la sesión nueva');
  const p = pagina(lock);
  await p.opened;
  assert.ok(await until(() => m.runs().length === 3), 'una al abrir la oficina');
  // una ejecución toma una historia: aparece el marcador de la sesión con su historia
  const story = path.join(m.home, 'story-9.1.md');
  fs.writeFileSync(story, '---\nstory: "9.1"\ntitle: "La que se toma"\n---\n# Story\n');
  fs.writeFileSync(path.join(m.sdir, 'active', 's1.json'), JSON.stringify({ sessionId: 's1', storyId: '9.1', storyPath: story, stepsCompleted: ['start'], stepsPending: ['validate-story'] }));
  assert.ok(await until(() => m.runs().length === 4), `una cuando la toma (${m.runs().length})`);
  await sleep(400);
  fs.rmSync(path.join(m.sdir, 'active', 's1.json'));
  assert.ok(await until(() => m.runs().length === 5), `una cuando la suelta (${m.runs().length})`);
  await sleep(600);
  assert.strictEqual(m.runs().length, 5, 'nada más');
  p.close();
});

test('T13 Office_Asignados_PisoYEspera @story-8.343 @ac-10: una por vez, el plazo entre dos y la espera que se duplica tras una falla', async () => {
  const m = oficina();
  const lock = abrir(m, { TYCON_WAIT_TIMES: 'office.assigned_ms=3600000,office.assigned_gap_ms=1500' });
  assert.ok(await until(() => m.runs().length === 1), 'la de arranque');
  // tres pedidos dentro del plazo: no corre ninguno antes; el pendiente corre una sola vez al terminar el plazo
  for (let i = 0; i < 3; i++) { await aviso(lock, 'session'); await sleep(100); }
  await sleep(300);
  assert.strictEqual(m.runs().length, 1, 'ninguna dentro del plazo');
  assert.ok(await until(() => m.runs().length === 2, 4000), 'la pendiente, al terminar el plazo');
  const [a, b] = m.runs();
  assert.ok(b - a >= 1400, `respetó el plazo (${b - a} ms)`);
  await sleep(1800);
  assert.strictEqual(m.runs().length, 2, 'los tres pedidos fueron una sola lectura');

  // la espera tras una falla: el doble de la anterior, con tope, nunca menos que el intervalo; vuelve tras una buena
  const S = MA().schedule;
  const MIN = 60000;
  let w = S.nextWait({ everyMs: 5 * MIN, prevWaitMs: null, ok: false });
  assert.strictEqual(w, 10 * MIN, 'la primera falla, el doble del intervalo');
  w = S.nextWait({ everyMs: 5 * MIN, prevWaitMs: w, ok: false });
  assert.strictEqual(w, 20 * MIN);
  w = S.nextWait({ everyMs: 5 * MIN, prevWaitMs: 40 * MIN, ok: false });
  assert.strictEqual(w, 60 * MIN, 'tope de 60 minutos');
  assert.strictEqual(S.nextWait({ everyMs: 120 * MIN, prevWaitMs: null, ok: false }), 120 * MIN, 'nunca menos que el intervalo');
  assert.strictEqual(S.nextWait({ everyMs: 5 * MIN, prevWaitMs: 60 * MIN, ok: true }), 5 * MIN, 'una buena vuelve al intervalo');

  // con el proceso: dos fallas seguidas se espacian más que el intervalo
  const n = oficina();
  n.failWith(1);
  const l2 = abrir(n, { TYCON_WAIT_TIMES: 'office.assigned_ms=300,office.assigned_gap_ms=50' });
  const p = pagina(l2);
  await p.opened;
  assert.ok(await until(() => n.runs().length >= 3, 6000), 'sigue intentando');
  const r = n.runs();
  const gaps = r.slice(1).map((t, i) => t - r[i]);
  assert.ok(gaps[gaps.length - 1] >= 550, `tras dos fallas la espera crece (${gaps.join(', ')})`);
  p.close();
});

test('T14 Office_Asignados_Apagado @story-8.343 @ac-11: apagado en el perfil (aunque la máquina diga on) o con la variable, nada', async () => {
  for (const caso of ['perfil', 'variable']) {
    const m = oficina(caso === 'perfil' ? { perfil: { assigned: { live: 'off' } } } : { more: { TYCON_ASSIGNED_LIVE: '0' } });
    if (caso === 'perfil') {
      fs.mkdirSync(path.dirname(rutaMaquina(m.home)), { recursive: true });
      fs.writeFileSync(rutaMaquina(m.home), JSON.stringify({ assigned: { live: 'on' } }));
    }
    const viejo = { v: 1, estado: 'medido', motivo: null, plataforma: 'prueba', medido_en: new Date().toISOString(), recortado: false, pedidos: [{ id: '7', proyecto: null, tipo: null, estado: null, asignado: 'ana', dias_en_estado: null, enlace: null, dependencias: false, titulo: 'de antes' }] };
    fs.mkdirSync(path.join(m.sdir, 'office'), { recursive: true });
    fs.writeFileSync(MA().fileOf(m.sdir), JSON.stringify(viejo));
    assert.strictEqual(MA().liveSwitch({ env: m.env, home: m.home, tree: m.tree }).on, false, caso);
    assert.strictEqual(MA().readMine(m.sdir, { env: m.env, home: m.home, tree: m.tree }), null, `${caso}: el archivo de antes no cuenta`);
    // la lectura sola tampoco consulta ni escribe
    const antes = fs.readFileSync(MA().fileOf(m.sdir), 'utf8');
    const r = spawnSync(process.execPath, [MY, '--refresh'], { env: { ...m.env, TYCON_GH_CMD: '/no/existe' }, encoding: 'utf8', timeout: 20000 });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(fs.readFileSync(MA().fileOf(m.sdir), 'utf8'), antes, `${caso}: no escribe`);
    // el proceso no lanza la lectura
    const lock = abrir(m, { TYCON_WAIT_TIMES: 'office.assigned_ms=200,office.assigned_gap_ms=50' });
    const p = pagina(lock);
    await p.opened;
    await aviso(lock, 'session');
    await sleep(900);
    assert.deepStrictEqual(m.runs(), [], `${caso}: ninguna consulta`);
    p.close();
    killStarted();
  }
  // la máquina sola puede apagarlo, no prenderlo
  const solo = maquina();
  fs.mkdirSync(path.dirname(rutaMaquina(solo.home)), { recursive: true });
  fs.writeFileSync(rutaMaquina(solo.home), JSON.stringify({ assigned: { live: 'off' } }));
  assert.strictEqual(MA().liveSwitch({ env: solo.env, home: solo.home, tree: solo.tree }).on, false, 'la máquina lo apaga');
  assert.strictEqual(MA().liveSwitch(maquina()).on, true, 'sin nada, prendido');
});

// ── La oficina local: el dueño real de la historia ──────────────────────────────────────────

test('T23 ProjectStories_AsignadaAVos @story-8.343 @ac-19: «asignada a vos» si su pedido está en tu lista; el de otro repo no cruza', () => {
  const ahora = Date.parse('2026-12-05T15:00:00Z');
  const snap = { at: new Date(ahora).toISOString(), proyectos: [
    { nombre: 'Acme', remoto: 'github/acme/historias', traidoAt: null, deTuCopia: true, sinLeer: 0, historias: [
      { id: '1.1', archivo: 'story-1.1.md', titulo: 'La mía', estado: 'ready-for-dev', trabajo: '#41' },
      { id: '1.2', archivo: 'story-1.2.md', titulo: 'De otra', estado: 'ready-for-dev', trabajo: '42' },
      { id: '1.3', archivo: 'story-1.3.md', titulo: 'Sin pedido', estado: 'ready-for-dev' },
    ] },
    { nombre: 'Otra', remoto: 'github/otra/repo', traidoAt: null, deTuCopia: true, sinLeer: 0, historias: [
      { id: '2.1', archivo: 'story-2.1.md', titulo: 'Mismo número, otro repo', estado: 'ready-for-dev', trabajo: '41' },
    ] },
  ], sinHistorias: [] };
  const fila = (id, proyecto) => ({ id, proyecto, tipo: 'issue', estado: 'open', asignado: 'dev-a', dias_en_estado: null, enlace: null, dependencias: false, titulo: 't' });
  const mine = { v: 1, estado: 'medido', motivo: null, plataforma: 'github', medido_en: new Date(ahora - 60000).toISOString(), recortado: false, pedidos: [fila('41', 'Acme/Historias')] };
  const quien = (v, id) => [...v.rows.flatMap((r) => r.trabajos), ...v.cards].find((x) => String(x.numero || x.titulo).includes(id)).quien;
  const v = PS().view({ snap, now: ahora, mine, workPlatform: 'github' });
  assert.strictEqual(quien(v, '1.1'), 'asignada a vos');
  assert.strictEqual(quien(v, '1.2'), 'no está asignada a vos');
  assert.strictEqual(quien(v, '1.3'), 'sin asignar', 'sin pedido, como hoy');
  assert.strictEqual(quien(v, '2.1'), 'no está asignada a vos', 'el mismo número de otro repo no cruza');
  const tarjeta = v.cards.find((c) => c.titulo.startsWith('1.1'));
  assert.strictEqual(tarjeta.quien, 'asignada a vos', 'la tarjeta también');
  assert.strictEqual(tarjeta.local, true, 'no viaja: es de la máquina');
  // recortada: lo que no está no se puede decir
  const recortada = PS().view({ snap, now: ahora, mine: { ...mine, recortado: true }, workPlatform: 'github' });
  assert.strictEqual(quien(recortada, '1.2'), 'sin asignar');
  // de otra plataforma que la del perfil, sin lista medida o vieja: como hoy
  for (const [m, plat] of [[mine, 'azure-devops'], [{ ...mine, estado: 'no_medido' }, 'github'], [null, 'github']]) {
    const w = PS().view({ snap, now: ahora, mine: m, workPlatform: plat });
    assert.strictEqual(quien(w, '1.1'), 'sin asignar');
  }
  const hoy = PS().view({ snap, now: ahora });
  assert.strictEqual(quien(hoy, '1.1'), 'sin asignar', 'sin la pieza, como hoy');
  // Azure y ClickUp cruzan por id
  const az = PS().view({ snap: { ...snap, proyectos: [{ ...snap.proyectos[0], remoto: 'azure/org/p/r' }] }, now: ahora, mine: { ...mine, plataforma: 'azure-devops', pedidos: [fila('42', 'P')] }, workPlatform: 'azure-devops' });
  assert.strictEqual(quien(az, '1.2'), 'asignada a vos');
  assert.strictEqual(quien(az, '1.1'), 'no está asignada a vos');
  // la lectura del archivo: más de 24 horas no cuenta
  const m = maquina();
  fs.mkdirSync(path.join(m.sdir, 'office'), { recursive: true });
  fs.writeFileSync(MA().fileOf(m.sdir), JSON.stringify({ ...mine, medido_en: new Date(Date.now() - 25 * 3600e3).toISOString() }));
  assert.strictEqual(MA().readMine(m.sdir, { env: m.env, home: m.home, tree: m.tree }), null);
  fs.writeFileSync(MA().fileOf(m.sdir), JSON.stringify({ ...mine, medido_en: new Date(Date.now() - 3600e3).toISOString() }));
  assert.strictEqual(MA().readMine(m.sdir, { env: m.env, home: m.home, tree: m.tree }).estado, 'medido');
});

// ── Regresiones del pase adversarial ─────────────────────────────────────────────────────────

test('T29 ProjectStories_PedidoConElLectorDelArnes @story-8.343 @ac-19: TBD, null y ~ son «sin pedido», y vale el nombre viejo del campo', () => {
  const historia = (campo) => PS().parseStory(`---\nstory: "1.2"\nstatus: ready-for-dev\n${campo}\n---\ncuerpo\n`, 'story-1.2.md').story;
  for (const vacio of ['work_item: TBD', 'work_item: null', 'work_item: ~']) assert.strictEqual(historia(vacio).trabajo, null, vacio);
  assert.strictEqual(historia('ado_work_item: 4571').trabajo, '4571', 'el nombre viejo del campo');
  assert.strictEqual(historia('work_item: "A1b2"').trabajo, 'A1b2', 'entre comillas, tal cual');
  const mine = { v: 1, estado: 'medido', motivo: null, plataforma: 'azure-devops', medido_en: new Date().toISOString(), recortado: false, pedidos: [{ id: '4571', proyecto: 'P' }] };
  const cruce = PS().assignedMatcher(mine, 'azure-devops');
  assert.strictEqual(cruce(historia('work_item: TBD'), { remoto: 'azure/org/p/r' }), null, 'sin pedido no dice «no»: como hoy');
  assert.strictEqual(cruce(historia('ado_work_item: 4571'), { remoto: 'azure/org/p/r' }), 'yes', 'el campo viejo también cruza');
});

test('T30 MyAssigned_DosEspaciosDeTrabajo_Recortada @story-8.343 @ac-4 @ac-19: con carpetas de dos espacios se lee uno, y la lista va como recortada', async () => {
  const m = maquina();
  const repoA = tmp('mia-a-');
  const repoB = tmp('mia-b-');
  for (const [dir, org] of [[repoA, '111'], [repoB, '222']]) {
    fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.tycon', 'work-items.yaml'), `platform: clickup\norg: "${org}"\n`);
  }
  const ps = PS();
  const original = ps.sessionFolders;
  try {
    ps.sessionFolders = () => new Set([repoB, repoA]);
    const p = plataforma([{ ok: true, value: [{ id: 'task111', titulo: 'del primero', estado: 'Open', asignado: 'ana', enlace: 'https://app.clickup.com/t/task111' }] }]);
    const doc = await MA().refresh({ sdir: m.sdir, env: m.env, home: m.home, tree: m.tree, platform: p, now: Date.now() });
    assert.strictEqual(p.pedidos.length, 1, 'una sola consulta');
    assert.strictEqual(p.pedidos[0].args.repoDir, [repoA, repoB].sort()[0], 'la primera en orden');
    assert.strictEqual(doc.estado, 'medido');
    assert.strictEqual(doc.recortado, true, 'la del otro espacio no se leyó: no es la lista entera');
    const cruce = ps.assignedMatcher({ ...doc, plataforma: 'clickup' }, 'clickup');
    assert.strictEqual(cruce({ trabajo: 'task222' }, { remoto: 'clickup/x' }), null, 'no dice «no está asignada a vos»');
    // con un solo espacio (o los dos iguales), la lista es entera
    fs.writeFileSync(path.join(repoB, '.tycon', 'work-items.yaml'), 'platform: clickup\norg: "111"\n');
    const entera = await MA().refresh({ sdir: m.sdir, env: m.env, home: m.home, tree: m.tree, platform: plataforma([{ ok: true, value: [] }]), now: Date.now() });
    assert.strictEqual(entera.recortado, false);
  } finally { ps.sessionFolders = original; }
});

test('T31 MyAssigned_ApagadoNoSeSalteaConVariable @story-8.343 @ac-11: TYCON_PROFILE no prende lo que el perfil del árbol apagó', () => {
  for (const valor of ['0', '/no/existe/team-profile.json']) {
    const m = maquina({ perfil: { assigned: { live: 'off' } }, more: { TYCON_PROFILE: valor } });
    const s = MA().liveSwitch({ env: m.env, home: m.home, tree: m.tree });
    assert.strictEqual(s.on, false, `TYCON_PROFILE=${valor}`);
    assert.match(s.porque, /perfil del equipo/);
  }
  const roto = maquina();
  fs.writeFileSync(path.join(roto.tree, 'team-profile.json'), '{ no es json');
  assert.strictEqual(MA().liveSwitch({ env: { ...roto.env, TYCON_PROFILE: '0' }, home: roto.home, tree: roto.tree }).on, false, 'un perfil del árbol que no se lee: apagado');
  assert.strictEqual(MA().liveSwitch(maquina()).on, true, 'sin perfil, prendido como antes');
});
