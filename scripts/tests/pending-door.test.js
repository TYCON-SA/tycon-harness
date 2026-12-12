'use strict';
/*
 * pending-door.test.js — la puerta de los pendientes (T-596, scripts/lib/pending/pending.js) y su conector por defecto,
 * el tablero (site-connector.js). Cada caso usa su carpeta de estado y su casa temporales: ninguno toca el tablero real.
 *
 * stable-data: el reloj sólo fecha «hace un rato» el estado del sitio de prueba; ningún caso depende del día.
 *
 * T1 Pendientes_Argumentos_FueraDelContrato_Rechazados   T2 Pendientes_Tablero_CrearListarCerrar
 * T3 Pendientes_DondeViven_SoloElAreaPendingLosMueve     T4 Pendientes_ConectorFueraDelContrato_NoMedido
 * T5 Pendientes_Contrato_TresOperacionesYSuArea           T6 Pendientes_ElLugarLoPoneLaPuerta
 * T7 Pendientes_EnElSitio_SinDuplicarNiTomarOtroNumero    T8 Pendientes_Historias_UnaIlegible_NoMedido
 * T9 Pendientes_ListaSinEspera_LaMismaQueLaPuerta        T10 Pendientes_DeLaHistoria_PorCampoOClave
 * T11 Pendientes_Comando_CrearListarCerrar
 * T18 a T21: tomar una ficha (T-956).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.TYCON_TEST_RUN = '1';
const ROOT = path.resolve(__dirname, '..', '..');
const PD = require(path.join(ROOT, 'scripts', 'lib', 'pending', 'pending.js'));
const C = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'contract.js'));

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
/** Una máquina sin sitio: el tablero es el de su carpeta de estado. */
function maquina() {
  const home = tmp('casa-');
  return { home, stateDir: tmp('estado-'), connector: 'site' };
}
/** Un árbol con su perfil del equipo: lo que elige `where`. */
function conPerfil(perfil) {
  const tree = tmp('arbol-');
  const home = tmp('casa-');
  fs.writeFileSync(path.join(tree, 'team-profile.json'), typeof perfil === 'string' ? perfil : JSON.stringify(perfil));
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_TREE: tree, TYCON_HOME: path.join(home, '.tycon') };
  for (const k of Object.keys(env)) if (/^TYCON_(ADO_ORG|PLATFORM|PROFILE)$/.test(k)) delete env[k];
  return { env, home };
}

test('T1 Pendientes_Argumentos_FueraDelContrato_Rechazados @T-596', async () => {
  const m = maquina();
  const malos = [
    ['pending.create', { kind: 'otra-cosa', key: 'DEF-1', title: 'x' }, /kind/],
    // instintos, vigilante y dependencias tienen su ciclo propio: el tablero los lee, no se escriben por la puerta
    ['pending.create', { kind: 'propuesta-instinto', key: 'I-1', title: 'x' }, /kind/],
    ['pending.create', { kind: 'hallazgo-vigilante', key: 'vig:1', title: 'x' }, /kind/],
    ['pending.create', { kind: 'hallazgo-dependencias', key: 'dep:1', title: 'x' }, /kind/],
    ['pending.create', { kind: 'deuda', key: 'con espacio', title: 'x' }, /key/],
    ['pending.create', { kind: 'deuda', key: 'DEF-1', title: 'dos\nlíneas' }, /title/],
    ['pending.create', { kind: 'deuda', key: 'DEF-1', title: 'x', detail: 'y'.repeat(2001) }, /detail/],
    ['pending.list', { kind: 'nada' }, /kind/],
    ['pending.close', { id: 'T-1', outcome: 'cerrado', reason: 'x' }, /outcome/],
    ['pending.close', { id: 'T-1', outcome: 'hecho' }, /reason/],
    ['pending.borrar', {}, /operación desconocida/],
  ];
  for (const [op, a, re] of malos) {
    const r = await PD.run(op, a, m);
    assert.strictEqual(r.ok, false, `${op} ${JSON.stringify(a)}`);
    assert.strictEqual(r.reason, 'rechazado');
    assert.match(r.detail, re);
  }
  assert.ok(!fs.existsSync(path.join(m.stateDir, 'coordination', 'tablero.json')), 'no escribió nada');
});

test('T2 Pendientes_Tablero_CrearListarCerrar @T-596', async () => {
  const m = maquina();
  // sin tablero todavía: ningún pendiente, medido
  assert.deepStrictEqual(await PD.run('pending.list', {}, m), { ok: true, value: [], connector: 'site' });
  const a = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-12', title: 'Falta la prueba del caso Windows', detail: 'de la historia 8.3', story: '8.3' }, m);
  assert.strictEqual(a.ok, true, a.detail);
  assert.match(a.value.id, /^T-\d+$/);
  assert.strictEqual(a.value.created, true);
  // la misma clave abierta: el mismo pendiente, no otro
  const otra = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-12', title: 'otro título' }, m);
  assert.deepStrictEqual(otra.value, { id: a.value.id, created: false });
  const h = await PD.run('pending.create', { kind: 'propuesta-guia', key: 'guia:abc123', title: 'Una guía para el portal' }, m);
  assert.strictEqual(h.value.created, true);
  // una fila de trabajo del tablero no es un pendiente; la de la historia 8.3 tampoco, y no choca con el pendiente
  const B = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  assert.strictEqual(B.add(m.stateDir, ['corto=c', 'titulo=Trabajo común', 'estado=sin-empezar'], { home: m.home }).code, 0);
  const deLaHistoria = B.add(m.stateDir, ['corto=c', 'titulo=La historia 8.3', 'estado=curso', 'historia=8.3'], { home: m.home });
  assert.strictEqual(deLaHistoria.code, 0, deLaHistoria.lines.join('\n'));
  const conHistoria = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-13', title: 'Otra deuda de 8.3', story: '8.3' }, m);
  assert.strictEqual(conHistoria.ok, true, conHistoria.detail);
  assert.strictEqual((await PD.run('pending.close', { id: conHistoria.value.id, outcome: 'descartado', reason: 'era de prueba' }, m)).ok, true);

  const todos = await PD.run('pending.list', {}, m);
  assert.strictEqual(todos.ok, true);
  assert.deepStrictEqual(todos.value.map((p) => [p.kind, p.key, p.title, p.state]).sort(), [
    ['deuda', 'DEF-12', 'Falta la prueba del caso Windows', 'abierto'],
    ['propuesta-guia', 'guia:abc123', 'Una guía para el portal', 'abierto'],
  ]);
  assert.deepStrictEqual((await PD.run('pending.list', { kind: 'deuda' }, m)).value.map((p) => p.id), [a.value.id]);
  const fila = B.readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.id === a.value.id);
  assert.strictEqual(fila.tema, 'pendiente/deuda');
  // la historia va en la nota: el campo `historia` es de la fila de su trabajo
  assert.strictEqual(fila.historia, undefined);
  assert.strictEqual(fila.nota, 'de la historia 8.3 · historia 8.3');

  // cerrar: hecho pasa por «hecho»; descartado sale con su motivo
  assert.deepStrictEqual((await PD.run('pending.close', { id: a.value.id, outcome: 'hecho', reason: 'se escribió la prueba' }, m)).value, { id: a.value.id, outcome: 'hecho' });
  assert.deepStrictEqual((await PD.run('pending.close', { id: h.value.id, outcome: 'descartado', reason: 'falso positivo' }, m)).value, { id: h.value.id, outcome: 'descartado' });
  assert.deepStrictEqual((await PD.run('pending.list', {}, m)).value, []);
  // ni uno ya cerrado ni una fila de trabajo se cierran por esta puerta
  const trabajo = B.readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.titulo === 'Trabajo común');
  for (const id of [a.value.id, trabajo.id]) {
    const r = await PD.run('pending.close', { id, outcome: 'hecho', reason: 'x' }, m);
    assert.strictEqual(r.reason, 'no_encontrado', id);
  }
  // cerrado, la misma clave vuelve a abrir uno nuevo
  const de2 = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-12', title: 'volvió' }, m);
  assert.strictEqual(de2.value.created, true);
  assert.notStrictEqual(de2.value.id, a.value.id);
});

test('T3 Pendientes_DondeViven_SoloElAreaPendingLosMueve @T-596', () => {
  // sin perfil que elija el área, el tablero, aunque el código viva en otra plataforma
  for (const perfil of [{}, { integrations: { platform: { default: 'forja-codigo' } } }, { integrations: { platform: { default: 'forja-codigo', workItems: 'forja-tarjetas' } } }]) {
    const { env, home } = conPerfil(perfil);
    assert.deepStrictEqual(PD.where({ env, home }), { connector: 'site' }, JSON.stringify(perfil));
  }
  // la plataforma con su lugar: el conector, con el lugar del perfil
  const con = conPerfil({ integrations: { platform: { default: 'forja-codigo', pending: 'forja-pendientes', pending_place: { project: 'acme/pendientes' } } } });
  assert.deepStrictEqual(PD.where({ env: con.env, home: con.home }), { connector: 'forja-pendientes', place: { project: 'acme/pendientes' } });
  // la plataforma sin el lugar: el tablero, con el aviso (nunca el .tycon/work-items.yaml de la carpeta)
  const sin = conPerfil({ integrations: { platform: { default: 'forja-codigo', pending: 'forja-pendientes' } } });
  const w0 = PD.where({ env: sin.env, home: sin.home });
  assert.strictEqual(w0.connector, 'site');
  assert.match(w0.aviso, /no dice dónde \(integrations\.platform\.pending_place\): van al tablero/);
  // un perfil roto, o con el lugar sin forma, no es «sin elegir»: no se escribe en ninguno
  for (const malo of ['{ esto no es json', { integrations: { platform: { pending: 'forja-pendientes', pending_place: 'acme/pendientes' } } }, { integrations: { platform: { pending: 'forja-pendientes', pending_place: { project: 7 } } } }]) {
    const r = conPerfil(malo);
    const w = PD.where({ env: r.env, home: r.home });
    assert.ok(w.problem, `${JSON.stringify(malo)}: ${JSON.stringify(w)}`);
  }
});

test('T6 Pendientes_ElLugarLoPoneLaPuerta @T-596', async () => {
  // un conector de mentira que devuelve lo que recibió
  const ints = tmp('ints-');
  const dir = path.join(ints, 'forja');
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'integration.json'), JSON.stringify({ name: 'forja', label: 'Forja', kind: 'platform', connector: 'scripts/connector.js', operations: ['pending.create', 'pending.list', 'pending.close'] }));
  fs.writeFileSync(path.join(dir, 'scripts', 'connector.js'), `'use strict';
module.exports = { run(op, args) {
  if (op === 'pending.create') return { ok: true, value: { id: 'F-1', created: true, lugar: args.place } };
  if (op === 'pending.list') return { ok: false, reason: 'no_medido', detail: 'la lectura se cortó' };
  return { ok: true, value: { id: args.id, outcome: args.outcome } };
} };
`);
  const m = conPerfil({ integrations: { platform: { default: 'forja-codigo', pending: 'forja', pending_place: { repo: 'acme/pendientes' } } } });
  const opts = { env: { ...m.env, TYCON_INTEGRATIONS_DIR: ints }, home: m.home };
  const c = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-1', title: 'x' }, opts);
  assert.strictEqual(c.ok, true, c.detail);
  assert.strictEqual(c.connector, 'forja');
  assert.deepStrictEqual(c.value.lugar, { repo: 'acme/pendientes' });
  // una lectura cortada sigue siendo no_medido, nunca una lista vacía
  const l = await PD.run('pending.list', {}, opts);
  assert.deepStrictEqual([l.ok, l.reason], [false, 'no_medido']);
  // quien llama no elige el lugar
  const r = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-1', title: 'x', place: { repo: 'otro/repo' } }, opts);
  assert.deepStrictEqual([r.ok, r.reason], [false, 'rechazado']);
  assert.match(r.detail, /place no se pasa/);
  // una historia con espacios no se podría leer al listar: se rechaza al crear (T-618)
  const s = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-2', title: 'x', story: '9.4 login' }, opts);
  assert.deepStrictEqual([s.ok, s.reason], [false, 'rechazado']);
  assert.match(s.detail, /sin espacios/);
});

test('T4 Pendientes_ConectorFueraDelContrato_NoMedido @T-596', () => {
  assert.strictEqual(PD.valueProblem('pending.list', [{ id: 'T-1', kind: 'deuda', key: 'D', title: 't', state: 'abierto' }]), null);
  assert.match(PD.valueProblem('pending.list', { filas: [] }), /lista/);
  assert.match(PD.valueProblem('pending.list', [{ id: 'T-1', kind: 'deuda', key: 'D', title: 't', state: 'cerrado' }]), /sin la forma/);
  assert.match(PD.valueProblem('pending.create', { id: 'T-1' }), /created/);
  assert.match(PD.valueProblem('pending.close', { id: 'T-1', outcome: 'otro' }), /outcome/);
});

test('T5 Pendientes_Contrato_TresOperacionesYSuArea @T-596', () => {
  for (const op of PD.OPS) {
    assert.ok(C.OPERATIONS.includes(op), `${op} está en el contrato de la capa`);
    assert.strictEqual(C.areaOf(op), 'pending', op);
  }
  assert.ok(C.AREAS.includes('pending'));
});

/**
 * El sitio de prueba en un hilo aparte (las funciones de board.js corren board.js como proceso hijo, sincrónico): verifica
 * la firma como /live/board y atiende con el tablero real del sitio. `caido(true)` corta cada pedido.
 */
async function sitioEnHilo() {
  const { Worker } = require('worker_threads');
  const dataDir = tmp('sitio-');
  const codigo = `
    const { parentPort, workerData } = require('worker_threads');
    const http = require('http');
    const crypto = require('crypto');
    const F = require(workerData.fields);
    const SB = require(workerData.board);
    const claves = new Map();
    const tablero = SB.crearTableroCompartido({ dataDir: workerData.dataDir, log: () => {} });
    let base = '';
    let caido = false;
    const server = http.createServer((req, res) => {
      if (caido) { req.socket.destroy(); return; }
      const partes = [];
      req.on('data', (c) => partes.push(c));
      req.on('end', async () => {
        const texto = Buffer.concat(partes).toString('utf8');
        const con = (status, cuerpo) => { res.writeHead(status, { 'content-type': 'application/json', [F.SITE_HEADER]: '1' }); res.end(JSON.stringify(cuerpo)); };
        const k = claves.get(req.headers[F.BOARD_HEADERS.key]);
        if (!k) return con(401, { ok: false, codigo: 'clave_desconocida', motivo: 'no conozco la clave' });
        const firma = Buffer.from(String(req.headers[F.BOARD_HEADERS.signature] || ''), 'base64');
        if (!crypto.verify(null, Buffer.from(F.boardSignedText(base, Number(req.headers[F.BOARD_HEADERS.time]), F.bodyHash(texto))), crypto.createPublicKey(k.privateKey), firma)) return con(401, { ok: false, codigo: 'firma', motivo: 'la firma no vale' });
        const r = await tablero.atender(JSON.parse(texto), { persona: k.persona, maquina: k.maquina, huella: k.fingerprint });
        con(r.status, r.cuerpo);
      });
    });
    parentPort.on('message', (m) => {
      if (m.registrar) { claves.set(m.registrar.fingerprint, m.registrar); parentPort.postMessage({ registrado: m.registrar.fingerprint }); }
      if (m.caido !== undefined) { caido = m.caido; parentPort.postMessage({ caido }); }
      if (m.cerrar) server.close(() => parentPort.postMessage({ cerrado: true }));
    });
    server.listen(0, '127.0.0.1', () => { base = 'http://127.0.0.1:' + server.address().port; parentPort.postMessage({ base }); });
  `;
  const w = new Worker(codigo, { eval: true, workerData: { dataDir, fields: path.join(ROOT, 'scripts', 'tools', 'office', 'fields.js'), board: path.join(ROOT, 'scripts', 'site', 'shared-board.js') } });
  const esperar = (pred) => new Promise((r) => { const fn = (m) => { if (pred(m)) { w.off('message', fn); r(m); } }; w.on('message', fn); });
  const { base } = await esperar((m) => m.base);
  return {
    dataDir, base,
    registrar: (key, quien) => { const p = esperar((m) => m.registrado === key.fingerprint); w.postMessage({ registrar: { fingerprint: key.fingerprint, privateKey: key.privateKey, ...quien } }); return p; },
    caido: (v) => { const p = esperar((m) => m.caido === v); w.postMessage({ caido: v }); return p; },
    cerrar: async () => { const p = esperar((m) => m.cerrado); w.postMessage({ cerrar: true }); await p; await w.terminate(); },
  };
}

test('T7 Pendientes_EnElSitio_SinDuplicarNiTomarOtroNumero @T-596', async () => {
  const SL = require(path.join(ROOT, 'scripts', 'tools', 'office', 'site-link.js'));
  const BR = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board-remote.js'));
  const sitio = await sitioEnHilo();
  try {
    // el sitio ya tiene su tablero; dos máquinas aprobadas que ya lo leyeron
    const b = path.join(sitio.dataDir, 'board');
    fs.mkdirSync(b, { recursive: true });
    fs.writeFileSync(path.join(b, 'tablero.json'), JSON.stringify({ pendientes: [{ id: 'T-1', titulo: 'Una tarea', estado: 'curso', grupo: 'Hoy', alta: '2026-12-01' }] }));
    fs.writeFileSync(path.join(b, 'tablero-numeros.json'), JSON.stringify({ ultimo: 1, dados: { 'T-1': 'Una tarea' } }));
    fs.writeFileSync(path.join(b, 'estado.json'), JSON.stringify({ hubo: true, ultimo: 1, hora: Date.now() - 60000 }));
    const dos = [];
    for (const nombre of ['maquina-a', 'maquina-b']) {
      const sdir = tmp('maquina-');
      const k = SL.ensureKey(sdir);
      SL.writeLinkState(sdir, 'aprobada');
      await sitio.registrar(k, { persona: `${nombre}@acme.example`, maquina: nombre });
      const r = await BR.run(['check', '--state-dir', sdir], { site: sitio.base, out: () => {}, err: () => {}, pausa: async () => {} });
      assert.strictEqual(r, 0);
      assert.strictEqual(BR.sharedMode(sdir), true);
      dos.push({ stateDir: sdir, home: tmp('casa-'), connector: 'site' });
    }
    const [a, bm] = dos;
    // A suma DEF-12; B, con su copia de antes, no lo duplica: lee el sitio antes de crear
    const ca = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-12', title: 'Desde A' }, a);
    assert.strictEqual(ca.ok, true, ca.detail);
    const cb = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-12', title: 'Desde B' }, bm);
    assert.deepStrictEqual(cb.value, { id: ca.value.id, created: false });
    // sin red, A deja otro en la cola; con la red de vuelta, el próximo create vacía la cola antes de sumar el suyo, y
    // el número que devuelve es el del suyo, no el de lo que salió de la cola
    await sitio.caido(true);
    const enCola = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-20', title: 'Sin red' }, a);
    assert.strictEqual(enCola.ok, true, enCola.detail);
    assert.match(enCola.value.id, /^pendiente-\d+$/);
    await sitio.caido(false);
    const nuevo = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-21', title: 'Con red' }, a);
    assert.strictEqual(nuevo.ok, true, nuevo.detail);
    const filas = JSON.parse(fs.readFileSync(path.join(b, 'tablero.json'), 'utf8')).pendientes;
    const del21 = filas.find((r) => r.titulo === 'DEF-21 · Con red');
    assert.ok(del21, JSON.stringify(filas.map((r) => r.titulo)));
    assert.strictEqual(nuevo.value.id, del21.id);
    assert.ok(filas.some((r) => r.titulo === 'DEF-20 · Sin red'), 'lo de la cola llegó');
  } finally { await sitio.cerrar(); }

  // una máquina aprobada que nunca leyó el sitio (y no lo puede leer) no tiene lista: no lee su tablero local
  const viejaHome = process.env.HOME;
  const viejoTycon = process.env.TYCON_HOME;
  const casa = tmp('casa-');
  process.env.HOME = casa;
  process.env.TYCON_HOME = path.join(casa, '.tycon');
  try {
    const sdir = tmp('maquina-');
    SL.ensureKey(sdir);
    SL.writeLinkState(sdir, 'aprobada');
    const r = await PD.run('pending.list', {}, { stateDir: sdir, home: casa, connector: 'site' });
    assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r));
  } finally {
    if (viejaHome === undefined) delete process.env.HOME; else process.env.HOME = viejaHome;
    if (viejoTycon === undefined) delete process.env.TYCON_HOME; else process.env.TYCON_HOME = viejoTycon;
  }
});

test('T8 Pendientes_Historias_UnaIlegible_NoMedido @T-596', () => {
  const repo = tmp('repo-');
  fs.mkdirSync(path.join(repo, 'specs'));
  fs.writeFileSync(path.join(repo, 'specs', 'story-1-1.md'), '---\nstory: 1.1\nepic: 1\nstatus: done\ntitle: Una\n---\n');
  const bien = PD.readStories(repo);
  assert.strictEqual(bien.ok, true, bien.detail);
  assert.deepStrictEqual(bien.value.map((s) => [s.id, s.status]), [['1.1', 'done']]);
  // una sin épica no está en la lista: la lista ya no es entera
  fs.writeFileSync(path.join(repo, 'specs', 'story-1-2.md'), '---\nstory: 1.2\nstatus: review\n---\n');
  const mal = PD.readStories(repo);
  assert.deepStrictEqual([mal.ok, mal.reason], [false, 'no_medido']);
  assert.match(mal.detail, /story-1-2\.md/);
});

// ── La mudanza (T-596, paso 2, tercera parte): los lectores que no esperan, las deudas de una historia y el comando ──

test('T9 Pendientes_ListaSinEspera_LaMismaQueLaPuerta @T-596: listSync contesta lo mismo que pending.list, con la historia y el detalle del tablero; un perfil roto es sin_plataforma', async () => {
  const m = maquina();
  await PD.run('pending.create', { kind: 'deuda', key: 'DEF-8.3-a', title: 'Una', detail: 'con · un punto medio', story: '8.3' }, m);
  await PD.run('pending.create', { kind: 'propuesta-guia', key: 'revision-semanal:2026-12-08:1', title: 'Otra' }, m);
  const conEspera = await PD.run('pending.list', { kind: 'deuda' }, m);
  const sin = PD.listSync({ kind: 'deuda' }, m);
  assert.deepStrictEqual(sin, conEspera);
  assert.deepStrictEqual(sin.value.map((p) => [p.key, p.story, p.detail]), [['DEF-8.3-a', '8.3', 'con · un punto medio']]);
  assert.deepStrictEqual(PD.listSync({ kind: 'nada' }, m).reason, 'rechazado');
  const p = conPerfil('{ roto');
  const roto = PD.listSync({}, { env: p.env, home: p.home });
  assert.deepStrictEqual([roto.ok, roto.reason], [false, 'sin_plataforma']);
});

test('T10 Pendientes_DeLaHistoria_PorCampoOClave @T-596: las deudas de la 8.3 son las de su campo o su clave; no las de la 8.31 ni las de la 8.3.1, ni una de otra historia que la nombra en el título', () => {
  const lista = [
    { id: 'T-1', key: 'DEF-8.3-a', title: 'x' },
    { id: 'T-2', key: 'DEF-8.31-b', title: 'x' },
    { id: 'T-3', key: 'DEF-8.3.1-c', title: 'x' },
    { id: 'T-4', key: 'otra', title: 'nada que ver', story: '8.3' },
    { id: 'T-5', key: 'DEF-4.7-x', title: 'espera a que la 8.3 entre', story: '4.7' },
    { id: 'T-6', key: 'DEF-18.3-d', title: 'x' },
  ];
  assert.deepStrictEqual(PD.deLaHistoria(lista, '8.3').map((p) => p.id), ['T-1', 'T-4']);
  assert.deepStrictEqual(PD.deLaHistoria(lista, ''), []);
  assert.deepStrictEqual(PD.deLaHistoria(null, '8.3'), []);
});

test('T11 Pendientes_Comando_CrearListarCerrar @T-596: el comando anota, no duplica, lista por historia, cierra y sale 2 con un uso malo; un detalle escrito en Windows (\\r\\n) entra sin \\r al final', () => {
  const casa = tmp('casa-');
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_TEST_RUN: '1' };
  for (const k of Object.keys(env)) if (/^TYCON_(HOME|TREE|PLATFORM|ADO_ORG|PROFILE)$/.test(k)) delete env[k];
  const CLI = path.join(ROOT, 'scripts', 'tools', 'pending.js');
  const correr = (...a) => require('child_process').spawnSync(process.execPath, [CLI, ...a], { env, encoding: 'utf8' });
  const detalle = path.join(tmp('detalle-'), 'detalle.txt');
  fs.writeFileSync(detalle, 'renglón uno\r\nrenglón dos\r\n');
  const a = correr('create', '--kind', 'deuda', '--key', 'DEF-9.1-a', '--title', 'Falta el caso', '--detail-file', detalle, '--story', '9.1', '--json');
  assert.strictEqual(a.status, 0, a.stderr);
  const creado = JSON.parse(a.stdout);
  assert.strictEqual(creado.value.created, true);
  assert.strictEqual(JSON.parse(correr('create', '--kind', 'deuda', '--key', 'DEF-9.1-a', '--title', 'otra vez', '--json').stdout).value.created, false);
  const l = JSON.parse(correr('list', '--kind', 'deuda', '--story', '9.1', '--json').stdout);
  assert.deepStrictEqual(l.value.map((p) => [p.key, p.story, p.detail]), [['DEF-9.1-a', '9.1', 'renglón uno\r\nrenglón dos']]);
  assert.match(correr('list', '--story', '9.10').stdout, /ningún pendiente abierto de la historia 9\.10/);
  const c = correr('close', '--id', creado.value.id, '--outcome', 'hecho', '--reason', 'se pagó');
  assert.strictEqual(c.status, 0, c.stderr);
  assert.match(correr('list').stdout, /ningún pendiente abierto/);
  assert.strictEqual(correr('create', '--kind', 'nada', '--key', 'x', '--title', 'y').status, 2);
  assert.strictEqual(correr('borrar').status, 2);
  assert.strictEqual(correr('create', '--detail', 'a', '--detail-file', detalle, '--kind', 'deuda', '--key', 'k', '--title', 't').status, 2);
});

test('T12 Pendientes_Tablero_NotaDentroDelTope @T-596: un detalle en el tope de la puerta con su historia no pasa del tope de la nota del sitio; se corta el detalle, la historia queda', async () => {
  const m = maquina();
  const a = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-9.4-largo', title: 'Largo', detail: 'x'.repeat(2000), story: '9.4' }, m);
  assert.strictEqual(a.ok, true, a.detail);
  const fila = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js')).readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.id === a.value.id);
  assert.ok(fila.nota.length <= 2000, `la nota mide ${fila.nota.length}`);
  assert.match(fila.nota, /…\s·\shistoria 9\.4$/);
  const l = PD.listSync({ kind: 'deuda' }, m);
  assert.strictEqual(l.value[0].story, '9.4');
});

test('T13 Pendientes_DeudaEnlazada_SeCierraConSuFila @T-596: cerrar la fila de trabajo cierra en el mismo cambio sus deudas «enlazada a T-n»; al leer, una enlazada a una fila hecha no cuenta, sin escribir; crearla de nuevo no duplica; la marca va al principio', async () => {
  const m = maquina();
  const B = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const fila = (titulo, extra = []) => { assert.strictEqual(B.add(m.stateDir, ['corto=c', `titulo=${titulo}`, 'estado=curso', ...extra], { home: m.home }).code, 0); return B.readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.titulo === titulo).id; };
  const trabajo = fila('El trabajo de la 8.7', ['historia=8.7']);
  const crear = (key, detail) => PD.run('pending.create', { kind: 'deuda', key, title: key, detail }, m);
  const d = await crear('DEF-8.7-x', `enlazada a ${trabajo} · lo que falta`);
  const huerfana = await crear('DEF-8.8-y', 'enlazada a T-999 · su fila no está');
  const enMedio = await crear('DEF-8.9-z', `ya no está enlazada a ${trabajo}: la marca va al principio`);
  for (const x of [d, huerfana, enMedio]) assert.strictEqual(x.ok, true, x.detail);
  const claves = async () => (await PD.run('pending.list', { kind: 'deuda' }, m)).value.map((p) => p.key).sort();
  assert.deepStrictEqual(await claves(), ['DEF-8.7-x', 'DEF-8.8-y', 'DEF-8.9-z']);
  const c = B.close(m.stateDir, trabajo, { home: m.home });
  assert.strictEqual(c.code, 0, c.lines.join('\n'));
  assert.ok(c.lines.some((l) => /cerré también 1 deuda\(s\) enlazada\(s\)/.test(l)), c.lines.join('\n'));
  const filas = B.readBoardRaw(m.stateDir).raw.pendientes;
  assert.strictEqual(filas.find((r) => r.id === d.value.id).estado, 'hecho', 'cerrada en el mismo cambio, en el tablero');
  assert.notStrictEqual(filas.find((r) => r.id === enMedio.value.id).estado, 'hecho', 'la marca en medio del texto no enlaza');
  assert.deepStrictEqual(await claves(), ['DEF-8.8-y', 'DEF-8.9-z'], 'la de una fila que no está sigue abierta');
  // una enlazada a una fila que ya estaba hecha nace cerrada en el tablero, y crear devuelve su número
  const tarde = await crear('DEF-8.7-tarde', `enlazada a ${trabajo}`);
  assert.deepStrictEqual([tarde.ok, tarde.value && tarde.value.created], [true, true], tarde.detail);
  assert.strictEqual(B.readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.id === tarde.value.id).estado, 'hecho');
  const antes = fs.readFileSync(path.join(m.stateDir, 'coordination', 'tablero.json'), 'utf8');
  assert.ok(!(await claves()).includes('DEF-8.7-tarde'));
  assert.strictEqual(fs.readFileSync(path.join(m.stateDir, 'coordination', 'tablero.json'), 'utf8'), antes, 'leer no escribe');
  // pasar una fila de trabajo a hecho con set cierra también su enlazada
  const otro = fila('Otro trabajo');
  const e2 = await crear('DEF-8.10-a', `enlazada a ${otro}`);
  const st = B.set(m.stateDir, otro, ['estado=hecho', 'realIso=2026-12-07T10:00'], { home: m.home });
  assert.strictEqual(st.code, 0, st.lines.join('\n'));
  assert.strictEqual(B.readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.id === e2.value.id).estado, 'hecho', 'set a hecho la cierra');
});

test('T14 Pendientes_DeudaEnlazada_SeCierraConElMergeDeSync @T-596: cuando sync da por hecha la fila de una historia con un merge, sus deudas enlazadas se cierran en el mismo cambio', () => {
  const core = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board-core.js'));
  const raw = { pendientes: [
    { id: 'T-1', titulo: 'El trabajo de la 8.7', historia: '8.7', estado: 'curso', grupo: 'Hoy' },
    { id: 'T-2', titulo: 'DEF-8.7-x · falta', tema: 'pendiente/deuda', estado: 'sin-empezar', grupo: 'Más adelante', nota: 'enlazada a T-1 · lo que falta' },
    { id: 'T-3', titulo: 'DEF-8.7-y · otra', tema: 'pendiente/deuda', estado: 'sin-empezar', grupo: 'Más adelante', nota: 'enlazada a T-12 · de otra fila' },
  ] };
  const at = Date.parse('2026-12-07T15:00:00Z');
  const out = core.factsChange(raw, [{ tipo: 'merge', historia: '8.7', clave: 'merge:abc', at }], { now: at });
  assert.ok(out.raw, JSON.stringify(out));
  const por = (id) => out.raw.pendientes.find((r) => r.id === id);
  assert.strictEqual(por('T-1').estado, 'hecho');
  assert.strictEqual(por('T-2').estado, 'hecho', 'la enlazada a T-1 se cierra con el merge');
  assert.strictEqual(por('T-3').estado, 'sin-empezar', 'la enlazada a T-12 no');
});

test('T-731P1 Pendientes_TituloCorto @t-731 — el pendiente nace con su título corto: short, o el título si entra en 70 letras; más largo y sin short, recortado y avisado', async () => {
  const m = maquina();
  const corto = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-1', title: 'Falta la prueba de Windows' }, m);
  assert.strictEqual(corto.ok, true, corto.detail);
  const largo = 'Falta la prueba del caso de Windows con el usuario nuevo y la carpeta compartida del equipo';
  // un guion de la noche no manda short: no se frena, va recortado en una palabra entera y se avisa
  const sin = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-4', title: largo }, m);
  assert.strictEqual(sin.ok, true, sin.detail);
  assert.match(sin.aviso, /el título corto salió recortado/);
  const con = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-2', title: largo, short: 'Probar Windows con un usuario nuevo' }, m);
  assert.strictEqual(con.ok, true, con.detail);
  const malo = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-3', title: 'x', short: 'a'.repeat(71) }, m);
  assert.deepStrictEqual([malo.ok, malo.reason], [false, 'rechazado']);
  const filas = JSON.parse(fs.readFileSync(path.join(m.stateDir, 'coordination', 'tablero.json'), 'utf8')).pendientes;
  assert.deepStrictEqual(filas.map((r) => r.corto), ['Falta la prueba de Windows', 'Falta la prueba del caso de Windows con el usuario nuevo y la…', 'Probar Windows con un usuario nuevo']);
  assert.ok(filas.every((r) => Array.from(r.corto).length <= 70));
});

test('T15 Pendientes_FilaQueNoEsDeLaPuerta_SeDiceComoEs @T-632: cerrar una fila del tablero que no anotó pending.js dice que existe y cómo se cierra; el comando, al listar, dice cuántas filas abiertas no muestra', async () => {
  // 🔴 rojo si: cerrar una fila cargada en el tablero sin pasar por la puerta dice «no hay un pendiente» (la fila está y
  // se cierra con board.js), manda a descartar con drop una fila de una historia (el tablero lo rechaza), o la lista calla
  // las filas abiertas que no muestra
  const m = maquina();
  const B = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const fila = (titulo, estado, extra = []) => { const r = B.add(m.stateDir, ['corto=c', `titulo=${titulo}`, `estado=${estado}`, ...extra], { home: m.home }); assert.strictEqual(r.code, 0, r.lines.join('\n')); return B.readBoardRaw(m.stateDir).raw.pendientes.find((x) => x.titulo === titulo).id; };
  const enEspera = fila('Una tarea cargada a mano', 'espera');
  const hecha = fila('Otra tarea', 'curso');
  assert.strictEqual(B.close(m.stateDir, hecha, { home: m.home }).code, 0);
  const deHistoria = fila('La historia 9.4', 'curso', ['historia=9.4']);
  const deuda = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-1', title: 'Una deuda' }, m);

  const cerrar = (id, outcome = 'hecho') => PD.run('pending.close', { id, outcome, reason: 'x' }, m);
  const r = await cerrar(enEspera);
  assert.strictEqual(r.reason, 'no_encontrado');
  assert.match(r.detail, new RegExp(`${enEspera} está en el tablero, pero no es un pendiente de la puerta`));
  assert.match(r.detail, new RegExp(`board\\.js" close ${enEspera}$`));
  assert.doesNotMatch(r.detail, /no hay un pendiente/);
  assert.match((await cerrar(enEspera, 'descartado')).detail, new RegExp(`board\\.js" drop ${enEspera} --reason "<por qué sale>"$`));
  assert.match((await cerrar(deHistoria, 'descartado')).detail, new RegExp(`board\\.js" close ${deHistoria}$`), 'una fila de una historia se cierra con close');
  assert.match((await cerrar(enEspera.toLowerCase())).detail, new RegExp(`^${enEspera} está en el tablero`), 'el número como lo lee el tablero');
  assert.match((await cerrar(hecha)).detail, new RegExp(`${hecha} está en el tablero y ya está hecha`));
  assert.match((await cerrar('T-999')).detail, /T-999 no está en el tablero/);
  // un pendiente abierto se cierra también con su número como lo lee el tablero, y no se dice cerrado si no lo está
  const otra = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-2', title: 'Otra deuda' }, m);
  assert.deepStrictEqual((await cerrar(otra.value.id.toLowerCase())).value, { id: otra.value.id, outcome: 'hecho' });
  assert.strictEqual((await cerrar(deuda.value.id)).ok, true);
  assert.match((await cerrar(deuda.value.id)).detail, new RegExp(`el pendiente ${deuda.value.id} ya está cerrado`));
  assert.strictEqual(B.readBoardRaw(m.stateDir).raw.pendientes.find((x) => x.id === enEspera).estado, 'espera', 'la fila de afuera no se tocó');

  // la respuesta de la puerta no lleva las filas de afuera (la lee la revisión de la semana); el comando las cuenta
  const SC = require(path.join(ROOT, 'scripts', 'lib', 'pending', 'site-connector.js'));
  const l = await PD.run('pending.list', {}, m);
  assert.deepStrictEqual(l, { ok: true, value: [], connector: 'site' });
  assert.strictEqual(SC.filasAjenasAbiertas(m), 2, 'la de espera y la de la historia; la hecha no');
  const { texto } = require(path.join(ROOT, 'scripts', 'tools', 'pending.js'));
  assert.match(texto('list', l, {}, 2), /ningún pendiente abierto\nℹ️ el tablero tiene además 2 filas abiertas que no son pendientes de la puerta .*se ven en el tablero$/);
  assert.match(texto('list', l, {}, 1), /además 1 fila abierta que no es un pendiente de la puerta/);
  assert.doesNotMatch(texto('list', l, {}, 0), /además/);
  assert.doesNotMatch(texto('list', l, {}, null), /además/);
  assert.doesNotMatch(texto('list', l, {}, 2), /close/, 'no invita a cerrar filas de trabajo');
});

test('T16 Pendientes_Comando_DiceLasFilasQueNoMuestra @T-632: el comando, al listar en texto, dice cuántas filas abiertas del tablero no son pendientes; con --json no las lleva', () => {
  // 🔴 rojo si: el renglón de las filas que no muestra se pierde del comando (el cableado de main), o entra en el JSON
  const casa = tmp('casa-');
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_TEST_RUN: '1' };
  for (const k of Object.keys(env)) if (/^TYCON_(HOME|TREE|PLATFORM|ADO_ORG|PROFILE)$/.test(k)) delete env[k];
  const CLI = path.join(ROOT, 'scripts', 'tools', 'pending.js');
  const correr = (...a) => require('child_process').spawnSync(process.execPath, [CLI, ...a], { env, encoding: 'utf8' });
  assert.strictEqual(correr('create', '--kind', 'deuda', '--key', 'DEF-1', '--title', 'Una deuda').status, 0);
  assert.doesNotMatch(correr('list').stdout, /además/, 'sin filas de afuera no lo dice');
  const sdir = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(casa);
  const B = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  assert.strictEqual(B.add(sdir, ['corto=c', 'titulo=Trabajo', 'estado=curso'], { home: casa }).code, 0);
  const l = correr('list');
  assert.strictEqual(l.status, 0, l.stderr);
  assert.match(l.stdout, /DEF-1 · Una deuda\nℹ️ el tablero tiene además 1 fila abierta que no es un pendiente de la puerta/);
  const j = JSON.parse(correr('list', '--json').stdout);
  assert.strictEqual(j.ok, true);
  assert.ok(!('aviso' in j), 'la respuesta de la puerta no lo lleva');
});

test('T17 Pendientes_HistoriaDeLaDescripcion @T-618: la historia sale del renglón «Historia: <id>» con que termina la descripción, en texto o en HTML; uno en el medio no cuenta', () => {
  // 🔴 rojo si: un conector de plataforma no puede devolver la historia al listar, o toma un «Historia:» del medio del detalle
  const h = PD.historiaDeLaDescripcion;
  assert.strictEqual(h('el detalle\n\nHistoria: 9.4'), '9.4');
  assert.strictEqual(h('Historia: 9.4'), '9.4');
  assert.strictEqual(h('el detalle\r\n\r\nHistoria: 8.3.1  \n'), '8.3.1');
  assert.strictEqual(h('<div>el detalle</div><div>Historia: 9.4</div>'), '9.4', 'Azure DevOps la guarda en HTML si alguien la edita');
  assert.strictEqual(h('el detalle<br>Historia: 9.4<br/>'), '9.4');
  assert.strictEqual(h('Historia: 9.4\n\nY otra cosa después'), null);
  assert.strictEqual(h('el detalle sin historia'), null);
  assert.strictEqual(h(''), null);
  assert.strictEqual(h(null), null);
  assert.strictEqual(h(undefined), null);
  assert.strictEqual(h(`Historia: ${'x'.repeat(81)}`), null, 'más larga que el id de una historia no es una historia');
  // la web de Azure DevOps: el primer renglón suelto y cada bloque abierto es un renglón nuevo
  assert.strictEqual(h('detalle<div>Historia: 9.4</div>'), '9.4');
  assert.strictEqual(h('<h2>Título</h2>Historia: 9.4'), '9.4');
  assert.strictEqual(h('<p>detalle</p><p><b>Historia:</b> 9.4</p>'), '9.4');
  // ClickUp puede devolver el markdown con la puntuación escapada
  assert.strictEqual(h('el detalle\n\nHistoria\\: 9\\.4'), '9.4');
  // una frase después de «Historia:» no es un id
  assert.strictEqual(h('el detalle\n\nHistoria: fue larga y la cuento acá'), null);
  // la web de Azure DevOps puede juntar el detalle y la historia en un solo bloque
  assert.strictEqual(h('<div>el detalle Historia: 9.4</div>'), '9.4');
  // el espacio duro, como carácter o como entidad
  assert.strictEqual(h('el detalle\n\nHistoria:\u00a09.4'), '9.4');
  assert.strictEqual(h('<p>Historia: 9.4</p><p>&#160;</p>'), '9.4');
  // una palabra que termina en «historia:» no abre la historia
  assert.strictEqual(h('el detalle\n\nPrehistoria: 9.4'), null);
});

test('T18 Pendientes_TomarUnaFicha_DejaQuienYMaquina @T-956: tomar una ficha libre la deja en curso con la sesión y la máquina; otra sesión no la pisa y se entera de quién la tiene; la misma sesión puede repetirlo; una cerrada o de trabajo no se toma', async () => {
  const m = maquina();
  const a = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-take', title: 'Una deuda para tomar' }, m);
  assert.strictEqual(a.ok, true, a.detail);
  const id = a.value.id;
  const t = await PD.run('pending.take', { id, session: 'Carpincho', machine: 'macbook' }, m);
  assert.strictEqual(t.ok, true, t.detail);
  assert.deepStrictEqual(t.value, { id, quien: 'Carpincho (macbook)', taken: true });
  const B = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const fila = B.readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.id === id);
  assert.deepStrictEqual([fila.estado, fila.quien], ['curso', 'Carpincho (macbook)']);
  // la lista dice quién la tiene
  const l = await PD.run('pending.list', {}, m);
  assert.strictEqual(l.value.find((p) => p.id === id).quien, 'Carpincho (macbook)');
  // la misma sesión en la misma máquina: ya era suya
  assert.deepStrictEqual((await PD.run('pending.take', { id, session: 'Carpincho', machine: 'macbook' }, m)).value, { id, quien: 'Carpincho (macbook)', taken: false });
  // otra sesión, u otra máquina: no la pisa, y dice quién la tiene.
  // Límite conocido, sin caso: el sitio rechaza un cambio si la fila ya no está como la vio la máquina, pero la máquina
  // arma lo que vio con la copia que relee justo antes de escribir, no con la lectura de la toma. Si dos sesiones
  // escriben en ese medio segundo, las dos creen tenerla. Cerrarlo pide cambiar cómo escribe la máquina en el sitio.
  for (const [session, machine] of [['Guanaco', 'macbook'], ['Carpincho', 'macmini']]) {
    const o = await PD.run('pending.take', { id, session, machine }, m);
    assert.strictEqual(o.ok, false, `${session} (${machine})`);
    assert.strictEqual(o.reason, 'ocupada');
    assert.match(o.detail, /ya la tiene Carpincho \(macbook\)/);
  }
  assert.strictEqual(B.readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.id === id).quien, 'Carpincho (macbook)', 'no la pisó');
  // un `quien` viejo en una ficha sin empezar no es dueño; una en firma sin dueño se toma y sigue en firma
  const vieja = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-vieja', title: 'Con un quien viejo' }, m);
  assert.strictEqual(B.set(m.stateDir, vieja.value.id, ['quien=Guanaco'], { home: m.home }).code, 0);
  assert.strictEqual((await PD.run('pending.take', { id: vieja.value.id, session: 'Carpincho', machine: 'macbook' }, m)).ok, true);
  const enFirma = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-firma', title: 'Esperando firma' }, m);
  assert.strictEqual(B.set(m.stateDir, enFirma.value.id, ['estado=firma'], { home: m.home }).code, 0);
  assert.strictEqual((await PD.run('pending.take', { id: enFirma.value.id, session: 'Carpincho', machine: 'macbook' }, m)).ok, true);
  assert.strictEqual(B.readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.id === enFirma.value.id).estado, 'firma');
  // en firma o entrando con dueño, es de su dueño
  for (const estado of ['firma', 'entrando']) {
    assert.strictEqual(B.set(m.stateDir, enFirma.value.id, [`estado=${estado}`], { home: m.home }).code, 0);
    assert.strictEqual((await PD.run('pending.take', { id: enFirma.value.id, session: 'Guanaco', machine: 'macbook' }, m)).reason, 'ocupada', estado);
  }
  // una cerrada, una que no está y una fila de trabajo no se toman
  const c = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-cerrada', title: 'Ya cerrada' }, m);
  await PD.run('pending.close', { id: c.value.id, outcome: 'hecho', reason: 'x' }, m);
  assert.strictEqual(B.add(m.stateDir, ['corto=c', 'titulo=Trabajo común', 'estado=sin-empezar'], { home: m.home }).code, 0);
  const trabajo = B.readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.titulo === 'Trabajo común').id;
  for (const otro of [c.value.id, 'T-9999', trabajo]) {
    const r = await PD.run('pending.take', { id: otro, session: 'Carpincho', machine: 'macbook' }, m);
    assert.strictEqual(r.reason, 'no_encontrado', otro);
    // el motivo no manda a correr un comando que cierra la fila
    assert.doesNotMatch(r.detail, /board\.js|close/, otro);
  }
  // los argumentos: sesión y máquina de un renglón, sin paréntesis (los usa el «quien»)
  for (const malo of [{ id }, { id, session: 'a(b)', machine: 'x' }, { id, session: 'a', machine: 'dos\nrenglones' }, { session: 'a', machine: 'x' }]) {
    assert.strictEqual((await PD.run('pending.take', malo, m)).reason, 'rechazado', JSON.stringify(malo));
  }
});

test('T19 Pendientes_TomarUnaFicha_FueraDelTablero_NoSoportado @T-956: con los pendientes en otra plataforma, tomar una ficha no se intenta', async () => {
  const r = await PD.run('pending.take', { id: 'T-1', session: 'Carpincho', machine: 'macbook' }, { connector: 'github', place: { repo: 'a/b' } });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'no_soportado');
  assert.match(r.detail, /tablero/);
});

test('T20 Pendientes_Comando_Tomar @T-956: el comando toma la ficha con el nombre de esta máquina, sale 1 si la tiene otra sesión y lo dice, y la lista en texto dice quién la tiene', () => {
  const casa = tmp('casa-');
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_TEST_RUN: '1' };
  for (const k of Object.keys(env)) if (/^TYCON_(HOME|TREE|PLATFORM|ADO_ORG|PROFILE)$/.test(k)) delete env[k];
  const CLI = path.join(ROOT, 'scripts', 'tools', 'pending.js');
  const correr = (...a) => require('child_process').spawnSync(process.execPath, [CLI, ...a], { env, encoding: 'utf8' });
  const id = JSON.parse(correr('create', '--kind', 'deuda', '--key', 'DEF-cli-take', '--title', 'Para tomar', '--json').stdout).value.id;
  const maq = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js')).machineName();
  const t = correr('take', '--id', id, '--session', 'Carpincho');
  assert.strictEqual(t.status, 0, t.stderr + t.stdout);
  assert.match(t.stdout, new RegExp(`✅ ${id} es de Carpincho \\(${maq.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`));
  const o = correr('take', '--id', id, '--session', 'Guanaco');
  assert.strictEqual(o.status, 1);
  assert.match(o.stdout + o.stderr, /ya la tiene Carpincho/);
  assert.match(correr('list').stdout, new RegExp(`${id} .*· la tiene Carpincho`));
  assert.strictEqual(correr('take', '--id', id).status, 2, 'sin --session es un uso malo');
});

test('T21 Pendientes_TomarUnaFicha_TableroIlegible_NuncaDiceTomada @T-956: sin poder leer el tablero, tomar sale con error y no escribe', async () => {
  const m = maquina();
  const a = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-ilegible', title: 'Para un tablero roto' }, m);
  const archivo = path.join(m.stateDir, 'coordination', 'tablero.json');
  fs.writeFileSync(archivo, '{ "pendientes": "no es una lista" }');
  const r = await PD.run('pending.take', { id: a.value.id, session: 'Carpincho', machine: 'macbook' }, m);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'no_medido');
  assert.strictEqual(fs.readFileSync(archivo, 'utf8'), '{ "pendientes": "no es una lista" }', 'no escribió nada');
});

test('T22 Pendientes_TomarUnaFicha_ConLaOficina @T-956: el nombre pelado que escribe la oficina es de la misma sesión (se le suma la máquina); la oficina no le saca la máquina; parar la sesión la suelta y otra la puede tomar', async () => {
  const m = maquina();
  const B = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const a = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-oficina', title: 'Con la oficina' }, m);
  const id = a.value.id;
  const fila = () => B.readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.id === id);
  // la oficina la vio primero: «Carpincho», sin máquina
  assert.strictEqual(B.set(m.stateDir, id, ['quien=Carpincho', 'estado=curso'], { home: m.home }).code, 0);
  const t = await PD.run('pending.take', { id, session: 'Carpincho', machine: 'macbook' }, m);
  assert.deepStrictEqual(t.value, { id, quien: 'Carpincho (macbook)', taken: false }, t.detail);
  assert.strictEqual(fila().quien, 'Carpincho (macbook)');
  // la foto siguiente de la oficina trae a Carpincho trabajando en la ficha: la máquina queda
  const raw = B.readBoardRaw(m.stateDir).raw;
  B.factsChange(raw, [{ tipo: 'curso', tarea: id, quien: 'Carpincho', clave: 'k1', at: Date.now() }]);
  assert.strictEqual(raw.pendientes.find((r) => r.id === id).quien, 'Carpincho (macbook)');
  // el aviso de la sesión que no dice su número en lo que hace sigue viendo a Carpincho
  assert.match(B.quienWarnings([fila()], [{ nombre: 'Carpincho', texto: 'otra cosa' }]).join('\n'), /Carpincho no dice/);
  // parar la sesión suelta la ficha, y otra la puede tomar
  const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
  const viejaHome = process.env.TYCON_HOME;
  process.env.TYCON_HOME = path.join(m.home, '.tycon');
  try {
    const sdirReal = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(m.home);
    fs.mkdirSync(path.dirname(path.join(sdirReal, 'coordination', 'x')), { recursive: true });
    fs.cpSync(path.join(m.stateDir, 'coordination'), path.join(sdirReal, 'coordination'), { recursive: true });
    assert.match(C.freeRows({ home: m.home, name: 'Carpincho' }), new RegExp(id));
    const libre = B.readBoardRaw(sdirReal).raw.pendientes.find((r) => r.id === id);
    assert.strictEqual(libre.quien, 'Sin sesión');
    const g = await PD.run('pending.take', { id, session: 'Guanaco', machine: 'macmini' }, { stateDir: sdirReal, home: m.home, connector: 'site' });
    assert.strictEqual(g.ok, true, g.detail);
    const tomada = B.readBoardRaw(sdirReal).raw.pendientes.find((r) => r.id === id);
    assert.deepStrictEqual([tomada.quien, tomada.estado, tomada.falta], ['Guanaco (macmini)', 'curso', undefined]);
  } finally { if (viejaHome === undefined) delete process.env.TYCON_HOME; else process.env.TYCON_HOME = viejaHome; }
});

test('T23 Pendientes_TomarUnaFicha_SoloDiceTomadaSiLaRelee @T-956: con un tablero que no escribe, que falla o que escribe a otro, nunca dice tomada; y pide no dejarla en la cola', async () => {
  const m = maquina();
  const Real = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const a = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-relee', title: 'Para releer' }, m);
  const id = a.value.id;
  const pedidos = [];
  const con = (set) => ({ ...Real, set: (sdir, i, pares, o) => { pedidos.push(o); return set(sdir, i, pares, o); } });
  const tomar = (board) => PD.run('pending.take', { id, session: 'Carpincho', machine: 'macbook' }, { ...m, board });
  // dice que escribió y no escribió
  let r = await tomar(con(() => ({ code: 0, lines: ['✅'] })));
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r));
  assert.strictEqual(pedidos[0].sinCola, true, 'sin red no la deja en la cola');
  // falla al escribir
  r = await tomar(con(() => ({ code: 2, lines: ['⛔ sin red'] })));
  assert.deepStrictEqual([r.ok, r.reason], [false, 'rechazado']);
  // otra sesión escribió en el medio
  r = await tomar(con((sdir, i, _p, o) => Real.set(sdir, i, ['quien=Guanaco (macmini)', 'estado=curso'], o)));
  assert.deepStrictEqual([r.ok, r.reason], [false, 'ocupada']);
  assert.match(r.detail, /Guanaco \(macmini\) al mismo tiempo/);
});

test('T24 Pendientes_TomarUnaFicha_EnElSitio @T-956: dos máquinas contra el sitio; la segunda se entera de quién la tiene; sin red no se toma y no queda nada en la cola', async () => {
  const SL = require(path.join(ROOT, 'scripts', 'tools', 'office', 'site-link.js'));
  const BR = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board-remote.js'));
  const sitio = await sitioEnHilo();
  try {
    const b = path.join(sitio.dataDir, 'board');
    fs.mkdirSync(b, { recursive: true });
    fs.writeFileSync(path.join(b, 'tablero.json'), JSON.stringify({ pendientes: [{ id: 'T-1', titulo: 'DEF-1 · Una deuda', corto: 'Una deuda', tema: 'pendiente/deuda', estado: 'sin-empezar', grupo: 'Más adelante', alta: '2026-12-01' }, { id: 'T-2', titulo: 'DEF-2 · Otra deuda', corto: 'Otra deuda', tema: 'pendiente/deuda', estado: 'sin-empezar', grupo: 'Más adelante', alta: '2026-12-01' }] }));
    fs.writeFileSync(path.join(b, 'tablero-numeros.json'), JSON.stringify({ ultimo: 2, dados: { 'T-1': 'DEF-1 · Una deuda', 'T-2': 'DEF-2 · Otra deuda' } }));
    fs.writeFileSync(path.join(b, 'estado.json'), JSON.stringify({ hubo: true, ultimo: 2, hora: Date.now() - 60000 }));
    const dos = [];
    for (const nombre of ['maquina-a', 'maquina-b']) {
      const sdir = tmp('maquina-');
      const k = SL.ensureKey(sdir);
      SL.writeLinkState(sdir, 'aprobada');
      await sitio.registrar(k, { persona: `${nombre}@acme.example`, maquina: nombre });
      assert.strictEqual(await BR.run(['check', '--state-dir', sdir], { site: sitio.base, out: () => {}, err: () => {}, pausa: async () => {} }), 0);
      dos.push({ stateDir: sdir, home: tmp('casa-'), connector: 'site' });
    }
    const [a, bm] = dos;
    const ta = await PD.run('pending.take', { id: 'T-1', session: 'Carpincho', machine: 'maquina-a' }, a);
    assert.strictEqual(ta.ok, true, ta.detail);
    const delSitio = () => JSON.parse(fs.readFileSync(path.join(b, 'tablero.json'), 'utf8')).pendientes;
    assert.strictEqual(delSitio().find((r) => r.id === 'T-1').quien, 'Carpincho (maquina-a)');
    const tb = await PD.run('pending.take', { id: 'T-1', session: 'Guanaco', machine: 'maquina-b' }, bm);
    assert.deepStrictEqual([tb.ok, tb.reason], [false, 'ocupada']);
    assert.match(tb.detail, /Carpincho \(maquina-a\)/);
    // sin red: no la toma, no queda en la cola, y con la red de vuelta sigue libre
    await sitio.caido(true);
    const sinRed = await PD.run('pending.take', { id: 'T-2', session: 'Guanaco', machine: 'maquina-b' }, bm);
    assert.strictEqual(sinRed.ok, false, JSON.stringify(sinRed));
    await sitio.caido(false);
    assert.match(BR.porElHijo(bm.stateDir, ['queue']).lines.join('\n'), /la cola está vacía/);
    assert.strictEqual((await PD.run('pending.list', {}, bm)).value.find((p) => p.id === 'T-2').quien, undefined);
  } finally { await sitio.cerrar(); }
});

test('T25 Pendientes_TomarUnaFicha_LoQueLaRevisionPidio @T-956: el nombre pelado de otra sesión no es propio; una espera de firma no le saca la máquina; la relectura con el nombre pelado no es tomada; una escritura que falló pero entró es tomada; una en espera con dueño no se pisa; soltar a Carpincho no suelta a Carpincho-2; la máquina sin paréntesis; --no-queue a mano en una máquina sin sitio escribe', async () => {
  const m = maquina();
  const B = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const nueva = async (key) => (await PD.run('pending.create', { kind: 'deuda', key, title: key }, m)).value.id;
  const tomar = (id, session = 'Carpincho', machine = 'macbook', extra = {}) => PD.run('pending.take', { id, session, machine }, { ...m, ...extra });
  const fila = (id) => B.readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.id === id);
  // la oficina anotó a Guanaco, sin máquina: no es de Carpincho
  const deGuanaco = await nueva('DEF-g');
  assert.strictEqual(B.set(m.stateDir, deGuanaco, ['quien=Guanaco', 'estado=curso'], { home: m.home }).code, 0);
  assert.strictEqual((await tomar(deGuanaco)).reason, 'ocupada');
  // en espera con dueño tampoco se pisa
  assert.strictEqual(B.set(m.stateDir, deGuanaco, ['estado=espera'], { home: m.home }).code, 0);
  assert.strictEqual((await tomar(deGuanaco)).reason, 'ocupada');
  // una espera de firma de la misma sesión no le saca la máquina
  const propia = await nueva('DEF-p');
  assert.strictEqual((await tomar(propia)).ok, true);
  const raw = B.readBoardRaw(m.stateDir).raw;
  B.factsChange(raw, [{ tipo: 'firma', tarea: propia, quien: 'Carpincho', clave: 'k2', at: Date.now() }]);
  assert.deepStrictEqual(['estado', 'quien'].map((k) => raw.pendientes.find((r) => r.id === propia)[k]), ['firma', 'Carpincho (macbook)']);
  // la relectura dice el nombre pelado (otro escribió sin máquina): no se da por tomada
  const Real = B;
  const pelada = await nueva('DEF-r');
  const r1 = await tomar(pelada, 'Carpincho', 'macbook', { board: { ...Real, set: (sdir, i, _p, o) => Real.set(sdir, i, ['quien=Carpincho', 'estado=curso'], o) } });
  assert.deepStrictEqual([r1.ok, r1.reason], [false, 'no_medido'], JSON.stringify(r1));
  // la escritura contestó error pero entró (la respuesta se cortó): es tomada
  const cortada = await nueva('DEF-c');
  const r2 = await tomar(cortada, 'Carpincho', 'macbook', { board: { ...Real, set: (sdir, i, p, o) => { Real.set(sdir, i, p, o); return { code: 2, lines: ['⛔ no sé si el sitio lo aplicó'] }; } } });
  assert.deepStrictEqual(r2.value, { id: cortada, quien: 'Carpincho (macbook)', taken: true }, JSON.stringify(r2));
  // soltar a Carpincho no suelta lo de Carpincho-2
  const otra = await nueva('DEF-o');
  assert.strictEqual((await tomar(otra, 'Carpincho-2')).ok, true);
  const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
  C.freeRows({ home: m.home, name: 'Carpincho', board: { ...B, readBoardRaw: () => B.readBoardRaw(m.stateDir), set: (_s, i, p, o) => B.set(m.stateDir, i, p, o) } });
  assert.strictEqual(fila(otra).quien, 'Carpincho-2 (macbook)');
  assert.strictEqual(fila(propia).quien, 'Sin sesión', 'la propia sí');
  // la máquina, sin los paréntesis que separan la sesión
  const CLI = require(path.join(ROOT, 'scripts', 'tools', 'pending.js'));
  assert.deepStrictEqual([CLI.maquina('Mac de casa (2)'), CLI.maquina('()'), CLI.maquina('macbook')], ['Mac de casa 2', 'esta máquina', 'macbook']);
  // --no-queue a mano en una máquina sin sitio: el tablero local no tiene cola, y escribe
  const casa = tmp('casa-');
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_TEST_RUN: '1' };
  for (const k of Object.keys(env)) if (/^TYCON_(HOME|TREE|PLATFORM|ADO_ORG|PROFILE)$/.test(k)) delete env[k];
  const BOARD = path.join(ROOT, 'scripts', 'tools', 'office', 'board.js');
  const h = require('child_process').spawnSync(process.execPath, [BOARD, 'set', propia, 'nota=a mano', '--no-queue', '--state-dir', m.stateDir], { env, encoding: 'utf8' });
  assert.strictEqual(h.status, 0, h.stdout + h.stderr);
  assert.strictEqual(fila(propia).nota, 'a mano');
  // una máquina aprobada en un sitio que no puede leer cae al tablero local: con --no-queue no escribe ahí
  const SL = require(path.join(ROOT, 'scripts', 'tools', 'office', 'site-link.js'));
  const aprobada = tmp('maquina-');
  SL.ensureKey(aprobada);
  SL.writeLinkState(aprobada, 'aprobada');
  const sinSitio = require('child_process').spawnSync(process.execPath, [BOARD, 'set', 'T-1', 'nota=x', '--no-queue', '--state-dir', aprobada], { env, encoding: 'utf8' });
  assert.strictEqual(sinSitio.status, 2, sinSitio.stdout + sinSitio.stderr);
  assert.match(sinSitio.stdout + sinSitio.stderr, /no lo escribí en el tablero local/);
});

test('T26 Pendientes_TomarUnaFicha_TerceraRevision @T-956: sin respuesta del sitio y sin poder confirmarla, no medido; la dueña retoma la suya en espera y vuelve a curso; parar «Alonso (2)» suelta sus filas', async () => {
  const m = maquina();
  const B = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const id = (await PD.run('pending.create', { kind: 'deuda', key: 'DEF-t3', title: 'Tercera' }, m)).value.id;
  const fila = () => B.readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.id === id);
  // con el tablero en el sitio, una escritura fallada que la relectura no confirma no se sabe si entró (la relectura puede
  // ser la copia de antes); con el tablero local, no la tomó
  const BR = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board-remote.js'));
  const falla = { ...B, set: () => ({ code: 2, lines: ['⛔ board.js no corrió (tardó demasiado)'] }) };
  const enElSitio = BR.usaElSitio;
  BR.usaElSitio = () => true;
  let r;
  try { r = await PD.run('pending.take', { id, session: 'Carpincho', machine: 'macbook' }, { ...m, board: falla }); } finally { BR.usaElSitio = enElSitio; }
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r));
  assert.strictEqual((await PD.run('pending.take', { id, session: 'Carpincho', machine: 'macbook' }, { ...m, board: falla })).reason, 'rechazado');
  // la dueña retoma la suya en espera: vuelve a curso
  assert.strictEqual((await PD.run('pending.take', { id, session: 'Carpincho', machine: 'macbook' }, m)).ok, true);
  for (const estado of ['espera', 'riesgo']) {
    assert.strictEqual(B.set(m.stateDir, id, [`estado=${estado}`], { home: m.home }).code, 0);
    const t = await PD.run('pending.take', { id, session: 'Carpincho', machine: 'macbook' }, m);
    assert.deepStrictEqual(t.value, { id, quien: 'Carpincho (macbook)', taken: false }, estado);
    assert.strictEqual(fila().estado, 'curso', estado);
  }
  // la retoma con la escritura fallada no dice «ya lo era»
  assert.strictEqual(B.set(m.stateDir, id, ['estado=espera'], { home: m.home }).code, 0);
  assert.strictEqual((await PD.run('pending.take', { id, session: 'Carpincho', machine: 'macbook' }, { ...m, board: falla })).ok, false);
  assert.strictEqual(fila().estado, 'espera');
  // una sesión cuyo nombre termina en paréntesis suelta sus filas al pararse
  assert.strictEqual(B.set(m.stateDir, id, ['quien=Alonso (2)'], { home: m.home }).code, 0);
  const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
  C.freeRows({ home: m.home, name: 'Alonso (2)', board: { ...B, readBoardRaw: () => B.readBoardRaw(m.stateDir), set: (_s, i, p, o) => B.set(m.stateDir, i, p, o) } });
  assert.strictEqual(fila().quien, 'Sin sesión');
});
