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
 * T27 a T32: soltar, pasar y anotar una ficha, y la oficina que no la toma por nombrarla (T-1014).
 * T33 a T35: la ficha con las notas llenas no rechaza una nota: las más viejas pasan al historial de la máquina (T-1399).
 * T43 a T45: atar una ficha que ya existe a una historia, o desatarla, sin cerrarla (T-1601).
 * T46 a T49: los bordes de atar una ficha: el tablero ilegible, la ficha llena, los textos del comando y la forma de la
 * respuesta (T-1606).
 * T50 y T51: la nota con la respuesta cortada se vuelve a leer, y el nombre de una sesión sin «]» ni «·» (T-1607).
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
const SC = require(path.join(ROOT, 'scripts', 'lib', 'pending', 'site-connector.js'));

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
 * la firma como /live/board y atiende con el tablero real del sitio. `caido(true)` corta cada pedido; `cortarUnAlta()`
 * corta sólo el próximo alta, sin aplicarlo (un corte de un pedido: la red sigue); `rechazarUnAlta()` contesta el alta
 * siguiente a ésa con un 422.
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
    let cortarAlta = false;
    let rechazarAlta = 0;
    const server = http.createServer((req, res) => {
      if (caido) { req.socket.destroy(); return; }
      const partes = [];
      req.on('data', (c) => partes.push(c));
      req.on('end', async () => {
        const texto = Buffer.concat(partes).toString('utf8');
        if (cortarAlta && JSON.parse(texto).comando === 'add') { cortarAlta = false; req.socket.destroy(); return; }
        const con = (status, cuerpo) => { res.writeHead(status, { 'content-type': 'application/json', [F.SITE_HEADER]: '1' }); res.end(JSON.stringify(cuerpo)); };
        const k = claves.get(req.headers[F.BOARD_HEADERS.key]);
        if (!k) return con(401, { ok: false, codigo: 'clave_desconocida', motivo: 'no conozco la clave' });
        const firma = Buffer.from(String(req.headers[F.BOARD_HEADERS.signature] || ''), 'base64');
        if (!crypto.verify(null, Buffer.from(F.boardSignedText(base, Number(req.headers[F.BOARD_HEADERS.time]), F.bodyHash(texto))), crypto.createPublicKey(k.privateKey), firma)) return con(401, { ok: false, codigo: 'firma', motivo: 'la firma no vale' });
        if (rechazarAlta && JSON.parse(texto).comando === 'add' && --rechazarAlta === 0) return con(422, { ok: false, codigo: 'invalido', motivo: 'el sitio no acepta esta fila' });
        const r = await tablero.atender(JSON.parse(texto), { persona: k.persona, maquina: k.maquina, huella: k.fingerprint });
        con(r.status, r.cuerpo);
      });
    });
    parentPort.on('message', (m) => {
      if (m.registrar) { claves.set(m.registrar.fingerprint, m.registrar); parentPort.postMessage({ registrado: m.registrar.fingerprint }); }
      if (m.caido !== undefined) { caido = m.caido; parentPort.postMessage({ caido }); }
      if (m.cortarAlta) { cortarAlta = true; parentPort.postMessage({ cortarAlta: true }); }
      if (m.rechazarAlta) { rechazarAlta = 1; parentPort.postMessage({ rechazarAlta: true }); }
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
    rechazarUnAlta: () => { const p = esperar((m) => m.rechazarAlta); w.postMessage({ rechazarAlta: true }); return p; },
    cortarUnAlta: () => { const p = esperar((m) => m.cortarAlta); w.postMessage({ cortarAlta: true }); return p; },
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
    assert.match(enCola.aviso || '', /provisorio que sólo conoce esta máquina/, 'dice que el número es provisorio');
    await sitio.caido(false);
    const nuevo = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-21', title: 'Con red' }, a);
    assert.strictEqual(nuevo.ok, true, nuevo.detail);
    const filas = JSON.parse(fs.readFileSync(path.join(b, 'tablero.json'), 'utf8')).pendientes;
    const del21 = filas.find((r) => r.titulo === 'DEF-21 · Con red');
    assert.ok(del21, JSON.stringify(filas.map((r) => r.titulo)));
    assert.strictEqual(nuevo.value.id, del21.id);
    assert.ok(filas.some((r) => r.titulo === 'DEF-20 · Sin red'), 'lo de la cola llegó');
    // un corte de un solo pedido (la red sigue) deja el alta en la cola; antes de contestar, create vacía la cola y
    // devuelve el T-n que le dio el sitio, no el pendiente-n provisorio que nadie más conoce
    await sitio.cortarUnAlta();
    const cortado = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-22', title: 'Con un corte' }, a);
    assert.strictEqual(cortado.ok, true, cortado.detail);
    const filas22 = JSON.parse(fs.readFileSync(path.join(b, 'tablero.json'), 'utf8')).pendientes;
    const del22 = filas22.find((r) => r.titulo === 'DEF-22 · Con un corte');
    assert.ok(del22, 'el alta llegó al sitio al vaciar la cola');
    assert.strictEqual(cortado.value.id, del22.id, 'devuelve el número del sitio, no el de la cola');
    // si el sitio rechaza el alta al vaciar la cola, no devuelve el número de otro pendiente de la misma clave ya cerrado
    const viejo = await PD.run('pending.close', { id: cortado.value.id, outcome: 'hecho', reason: 'listo' }, a);
    assert.strictEqual(viejo.ok, true, viejo.detail);
    await sitio.cortarUnAlta();
    await sitio.rechazarUnAlta();
    const rechazada = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-22', title: 'Con un corte' }, a);
    assert.deepStrictEqual([rechazada.ok, rechazada.reason], [false, 'rechazado'], JSON.stringify(rechazada));
    assert.match(rechazada.detail, /pendiente-\d+ y el sitio no la aceptó/);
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
  const falla = { ...B, set: () => ({ code: 2, lines: ['⛔ board.js no corrió (tardó demasiado)'] }) };
  const r = await PD.run('pending.take', { id, session: 'Carpincho', machine: 'macbook' }, { ...m, board: falla, conSitio: true });
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r));
  assert.match(r.detail, /no sé si el sitio la tomó/);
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

// ── Soltar, pasar y anotar una ficha (T-1014) ───────────────────────────────────────────────────────────────────────

// la hora de las notas de estos casos: el 12/12 a las 20:40, en la zona de quien corre
const NOTA_AT = new Date(2026, 11, 12, 20, 40).getTime();
const COORD_SID = 'coord-0000-1111';
/** Un ambiente de quien corre: una persona en su terminal (sin sesión) o la sesión `sid`. */
function quienCorre(sid) {
  const env = { ...process.env };
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.CODEX_SESSION_ID;
  if (sid) env.CLAUDE_CODE_SESSION_ID = sid;
  return env;
}
/** La máquina de prueba con su coordinadora designada en el registro del arnés de su casa. */
function conCoordinadora(m) {
  const state = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(m.home);
  fs.mkdirSync(state, { recursive: true });
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts: new Date(NOTA_AT).toISOString(), name: 'relay-designation', status: 'ok', sesion: COORD_SID, rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' })}\n`);
  return m;
}

test('T27 Pendientes_SoltarUnaFicha @T-1014: la suelta su dueña con su máquina, o la coordinadora o una persona (con la nota de quién la tenía); otra sesión no; una libre ya lo estaba; una en firma sigue en firma', async () => {
  const m = conCoordinadora(maquina());
  const B = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const fila = (id) => B.readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.id === id);
  const a = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-soltar', title: 'Para soltar', detail: 'el detalle de antes', story: '8.3' }, m);
  const id = a.value.id;
  const tomar = (session, machine) => PD.run('pending.take', { id, session, machine }, m);
  assert.strictEqual((await tomar('Carpincho', 'macbook')).ok, true);
  // la dueña la suelta
  const s = await PD.run('pending.release', { id, session: 'Carpincho', machine: 'macbook' }, { ...m, env: quienCorre('una-sesion') });
  assert.deepStrictEqual(s.value, { id, released: true, antes: 'Carpincho (macbook)' }, s.detail);
  assert.deepStrictEqual([fila(id).estado, fila(id).quien], ['sin-empezar', undefined]);
  assert.strictEqual((await PD.run('pending.list', {}, m)).value.find((p) => p.id === id).notas, undefined, 'la dueña no deja nota');
  // ya estaba libre
  assert.deepStrictEqual((await PD.run('pending.release', { id }, { ...m, env: quienCorre() })).value, { id, released: false });
  // otra sesión no la suelta, aunque se llame igual en otra máquina
  assert.strictEqual((await tomar('Carpincho', 'macbook')).ok, true);
  for (const args of [{ id }, { id, session: 'Guanaco', machine: 'macbook' }, { id, session: 'Carpincho', machine: 'macmini' }]) {
    const o = await PD.run('pending.release', args, { ...m, env: quienCorre('otra-sesion') });
    assert.deepStrictEqual([o.ok, o.reason], [false, 'ajena'], JSON.stringify(args));
    assert.match(o.detail, /la tiene Carpincho \(macbook\)/);
  }
  assert.strictEqual(fila(id).quien, 'Carpincho (macbook)', 'no la tocó');
  // la coordinadora la suelta, y la nota dice quién la tenía; el detalle y la historia no cambian
  const c = await PD.run('pending.release', { id }, { ...m, env: quienCorre(COORD_SID), now: NOTA_AT });
  assert.deepStrictEqual(c.value, { id, released: true, antes: 'Carpincho (macbook)' }, c.detail);
  const libre = (await PD.run('pending.list', {}, m)).value.find((p) => p.id === id);
  assert.deepStrictEqual([libre.quien, libre.detail, libre.story, libre.title], [undefined, 'el detalle de antes', '8.3', 'Para soltar']);
  assert.deepStrictEqual(libre.notas, [{ cuando: '12/12 20:40', autor: 'la coordinadora', texto: 'la soltó; la tenía Carpincho (macbook)' }]);
  // una persona en su terminal también; una en firma sigue en firma, sin dueña
  assert.strictEqual((await tomar('Guanaco', 'macmini')).ok, true);
  assert.strictEqual(B.set(m.stateDir, id, ['estado=firma'], { home: m.home }).code, 0);
  const p = await PD.run('pending.release', { id }, { ...m, env: quienCorre(), now: NOTA_AT });
  assert.strictEqual(p.value.released, true, p.detail);
  assert.deepStrictEqual([fila(id).estado, fila(id).quien], ['firma', undefined]);
  assert.match((await PD.run('pending.list', {}, m)).value.find((x) => x.id === id).notas[1].autor, /una persona/);
  // una que no es de la puerta, o fuera del tablero, no se suelta; la sesión sin máquina es un uso malo
  assert.strictEqual((await PD.run('pending.release', { id: 'T-9999' }, { ...m, env: quienCorre() })).reason, 'no_encontrado');
  assert.strictEqual((await PD.run('pending.release', { id: 'T-1' }, { connector: 'github', place: { repo: 'a/b' } })).reason, 'no_soportado');
  assert.strictEqual((await PD.run('pending.release', { id, session: 'Carpincho' }, m)).reason, 'rechazado');
});

test('T28 Pendientes_PasarUnaFicha @T-1014: take con replace se la pasa a otra sesión si lo pide la coordinadora o una persona, con la nota de quién la tenía; otra sesión no; sin replace sigue sin pisarla y dice cómo se pasa', async () => {
  const m = conCoordinadora(maquina());
  const a = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-pasar', title: 'Para pasar', detail: 'detalle' }, m);
  const id = a.value.id;
  assert.strictEqual((await PD.run('pending.take', { id, session: 'Ortega-6', machine: 'macmini' }, m)).ok, true);
  const pasar = (env) => PD.run('pending.take', { id, session: 'MACBOOK', machine: 'macbook', replace: true }, { ...m, env, now: NOTA_AT });
  // sin replace: ocupada, y dice que la pasa su coordinadora
  const sin = await PD.run('pending.take', { id, session: 'MACBOOK', machine: 'macbook' }, { ...m, env: quienCorre(COORD_SID) });
  assert.strictEqual(sin.reason, 'ocupada');
  assert.match(sin.detail, /take --replace/);
  // otra sesión no la pasa
  const otra = await pasar(quienCorre('otra-sesion'));
  assert.deepStrictEqual([otra.ok, otra.reason], [false, 'ocupada']);
  assert.match(otra.detail, /la coordinadora o una persona/);
  // la coordinadora sí
  const c = await pasar(quienCorre(COORD_SID));
  assert.deepStrictEqual(c.value, { id, quien: 'MACBOOK (macbook)', taken: true, antes: 'Ortega-6 (macmini)' }, c.detail);
  const p = (await PD.run('pending.list', {}, m)).value.find((x) => x.id === id);
  assert.deepStrictEqual([p.quien, p.detail], ['MACBOOK (macbook)', 'detalle']);
  assert.deepStrictEqual(p.notas, [{ cuando: '12/12 20:40', autor: 'la coordinadora', texto: 'pasó de Ortega-6 (macmini) a MACBOOK (macbook)' }]);
  // una persona en su terminal también, y con el pase a la misma dueña no hay nada que pasar
  const vuelta = await PD.run('pending.take', { id, session: 'Ortega-6', machine: 'macmini', replace: true }, { ...m, env: quienCorre(), now: NOTA_AT });
  assert.strictEqual(vuelta.value.antes, 'MACBOOK (macbook)', vuelta.detail);
  assert.deepStrictEqual((await PD.run('pending.take', { id, session: 'Ortega-6', machine: 'macmini', replace: true }, { ...m, env: quienCorre() })).value, { id, quien: 'Ortega-6 (macmini)', taken: false });
  // con replace, una libre se toma como siempre, sin nota de pase
  const b = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-libre', title: 'Libre' }, m);
  assert.deepStrictEqual((await PD.run('pending.take', { id: b.value.id, session: 'Guanaco', machine: 'macbook', replace: true }, { ...m, env: quienCorre('otra-sesion') })).value, { id: b.value.id, quien: 'Guanaco (macbook)', taken: true });
  assert.strictEqual((await PD.run('pending.take', { id, session: 'a', machine: 'b', replace: 'si' }, m)).reason, 'rechazado');
});

test('T29 Pendientes_NotaSobreUnaFicha @T-1014: cualquier sesión suma una nota fechada y firmada a una ficha abierta; el título, el detalle y la historia no cambian; las notas vuelven en orden; una con « · » no se escribe', async () => {
  const m = maquina();
  const a = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-8.236', title: 'Sin el click real', detail: 'renglón uno\nrenglón dos', story: '8.236' }, m);
  const id = a.value.id;
  assert.strictEqual((await PD.run('pending.take', { id, session: 'Aimar-4', machine: 'macmini' }, m)).ok, true);
  const n1 = await PD.run('pending.note', { id, session: 'Labruna-8', text: 'Fable halló que el click no guarda la casa' }, { ...m, now: NOTA_AT });
  assert.deepStrictEqual(n1.value, { id }, n1.detail);
  await PD.run('pending.note', { id, session: 'Aimar-4', text: 'medido el AC 8' }, { ...m, now: NOTA_AT + 5 * 60000 });
  const p = (await PD.run('pending.list', {}, m)).value.find((x) => x.id === id);
  assert.deepStrictEqual([p.title, p.detail, p.story, p.quien], ['Sin el click real', 'renglón uno\nrenglón dos', '8.236', 'Aimar-4 (macmini)']);
  assert.deepStrictEqual(p.notas, [
    { cuando: '12/12 20:40', autor: 'Labruna-8', texto: 'Fable halló que el click no guarda la casa' },
    { cuando: '12/12 20:45', autor: 'Aimar-4', texto: 'medido el AC 8' },
  ]);
  // las deudas de la historia la siguen encontrando
  assert.deepStrictEqual(PD.deLaHistoria((await PD.run('pending.list', {}, m)).value, '8.236').map((x) => x.id), [id]);
  // sin detalle ni historia, la nota sola
  const b = await PD.run('pending.create', { kind: 'propuesta-guia', key: 'G-1', title: 'Una guía' }, m);
  await PD.run('pending.note', { id: b.value.id, session: 'Guanaco', text: 'hace falta un caso' }, { ...m, now: NOTA_AT });
  const q = (await PD.run('pending.list', {}, m)).value.find((x) => x.id === b.value.id);
  assert.deepStrictEqual([q.detail, q.story, q.notas.length], [undefined, undefined, 1]);
  // el texto: un renglón, sin el separador; la ficha abierta y de la puerta
  for (const text of ['dos\nrenglones', 'con · separador', '', 'x'.repeat(501)]) assert.strictEqual((await PD.run('pending.note', { id, session: 'Guanaco', text }, m)).reason, 'rechazado', JSON.stringify(text.slice(0, 20)));
  assert.strictEqual((await PD.run('pending.note', { id, text: 'sin sesión' }, m)).reason, 'rechazado');
  await PD.run('pending.close', { id: b.value.id, outcome: 'hecho', reason: 'x' }, m);
  assert.strictEqual((await PD.run('pending.note', { id: b.value.id, session: 'Guanaco', text: 'tarde' }, m)).reason, 'no_encontrado');
});

test('T30 Pendientes_Comando_SoltarPasarAnotar @T-1014: el comando suelta, pasa con --replace y anota; otra sesión sale 1; la lista en texto cuenta las notas; los usos malos salen 2', () => {
  const casa = tmp('casa-');
  const base = { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_TEST_RUN: '1' };
  for (const k of Object.keys(base)) if (/^TYCON_(HOME|TREE|PLATFORM|ADO_ORG|PROFILE)$/.test(k)) delete base[k];
  const CLI = path.join(ROOT, 'scripts', 'tools', 'pending.js');
  delete base.CLAUDE_CODE_SESSION_ID;
  delete base.CODEX_SESSION_ID;
  const correr = (env, ...a) => require('child_process').spawnSync(process.execPath, [CLI, ...a], { env: { ...base, ...env }, encoding: 'utf8', windowsHide: true });
  // una persona en su terminal, y una sesión que no es la coordinadora
  const comoPersona = (...a) => correr({}, ...a);
  const comoSesion = (...a) => correr({ CLAUDE_CODE_SESSION_ID: 'otra-sesion' }, ...a);
  const id = JSON.parse(comoPersona('create', '--kind', 'deuda', '--key', 'DEF-cli-1014', '--title', 'Para el comando', '--json').stdout).value.id;
  assert.strictEqual(comoPersona('take', '--id', id, '--session', 'Ortega-6').status, 0);
  // otra sesión no la suelta ni la pasa
  const r1 = comoSesion('release', '--id', id);
  assert.strictEqual(r1.status, 1, r1.stdout + r1.stderr);
  assert.match(r1.stderr, /la tiene Ortega-6/);
  assert.strictEqual(comoSesion('take', '--id', id, '--session', 'MACBOOK', '--replace').status, 1);
  // una persona la pasa
  const t = comoPersona('take', '--id', id, '--session', 'MACBOOK', '--replace');
  assert.strictEqual(t.status, 0, t.stderr);
  assert.match(t.stdout, new RegExp(`✅ ${id} es de MACBOOK .*\\(era de Ortega-6 `));
  // cualquiera anota, y la lista lo cuenta
  const n = comoSesion('note', '--id', id, '--session', 'Labruna-8', '--text', 'un hallazgo de Fable');
  assert.strictEqual(n.status, 0, n.stderr);
  assert.match(n.stdout, new RegExp(`✅ nota sumada a ${id}`));
  assert.match(comoPersona('list').stdout, new RegExp(`${id} .*· la tiene MACBOOK.* · 2 notas`));
  assert.strictEqual(JSON.parse(comoPersona('list', '--json').stdout).value.find((p) => p.id === id).notas[1].autor, 'Labruna-8');
  // la dueña la suelta, y después ya estaba libre
  const s = comoSesion('release', '--id', id, '--session', 'MACBOOK');
  assert.strictEqual(s.status, 0, s.stderr);
  assert.match(s.stdout, new RegExp(`✅ ${id} quedó libre \\(era de MACBOOK `));
  assert.match(comoSesion('release', '--id', id).stdout, new RegExp(`ℹ️ ${id} ya estaba libre`));
  // usos malos
  for (const a of [['release'], ['note', '--id', id, '--session', 'x'], ['note', '--id', id, '--text', 't'], ['release', '--id', id, '--replace'], ['note', '--id', id, '--session', 'x', '--text', 'a · b']]) {
    assert.strictEqual(comoPersona(...a).status, 2, a.join(' '));
  }
});

test('T31 Oficina_NombrarUnaFicha_NoLaToma @T-1014: la sesión que nombra una ficha de la puerta en lo que hace no la toma ni se la saca a su dueña; la dueña la sigue moviendo, aunque otra la cite en la misma foto; la que se paró la retoma al volver; una fila de trabajo se mueve como siempre', () => {
  const B = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const raw = { pendientes: [
    { id: 'T-1010', titulo: 'lector-comun-tanda-2 · Lector común', tema: 'pendiente/deuda', estado: 'sin-empezar', grupo: 'Más adelante' },
    { id: 'T-1011', titulo: 'DEF-x · Tomada', tema: 'pendiente/deuda', estado: 'curso', quien: 'MACBOOK (macbook)', grupo: 'Más adelante' },
    { id: 'T-1012', titulo: 'DEF-y · De Carpincho', tema: 'pendiente/deuda', estado: 'curso', quien: 'Carpincho (macmini)', grupo: 'Más adelante' },
    { id: 'T-1013', titulo: 'Trabajo común', estado: 'sin-empezar', grupo: 'Hoy' },
    { id: 'T-1015', titulo: 'DEF-z · De Ana', tema: 'pendiente/deuda', estado: 'espera', quien: 'Ana (mac)', grupo: 'Más adelante' },
    { id: 'T-1016', titulo: 'DEF-w · Suelta al parar', tema: 'pendiente/deuda', estado: 'espera', quien: 'Sin sesión', falta: 'Sin sesión: se paró Alonso. Hay que darle otra.', grupo: 'Más adelante' },
    { id: 'T-1017', titulo: 'DEF-v · Suelta por otra', tema: 'pendiente/deuda', estado: 'espera', quien: 'Sin sesión', falta: 'Sin sesión: se paró Alonso-2. Hay que darle otra.', grupo: 'Más adelante' },
  ] };
  const at = NOTA_AT;
  B.factsChange(raw, [
    { tipo: 'curso', clave: 'curso:ortega', tarea: 'T-1010', quien: 'Ortega-6', at },
    { tipo: 'curso', clave: 'curso:ortega2', tarea: 'T-1011', quien: 'Ortega-6', at },
    { tipo: 'firma', clave: 'firma:carpincho', tarea: 'T-1012', quien: 'Carpincho', at },
    { tipo: 'curso', clave: 'curso:guanaco', tarea: 'T-1013', quien: 'Guanaco', at },
    // la dueña y otra que la cita, en la misma foto: la ajena (de más peso, o de clave menor) no le gana
    { tipo: 'curso', clave: 'curso:zzz', tarea: 'T-1015', quien: 'Ana', at },
    { tipo: 'firma', clave: 'firma:aaa', tarea: 'T-1015', quien: 'Beto', at },
    // la que se paró, relanzada, la retoma; otra de nombre parecido no
    { tipo: 'curso', clave: 'curso:alonso', tarea: 'T-1016', quien: 'Alonso', at },
    { tipo: 'curso', clave: 'curso:alonso-b', tarea: 'T-1017', quien: 'Alonso', at },
  ]);
  const f = (id) => raw.pendientes.find((r) => r.id === id);
  assert.deepStrictEqual([f('T-1010').estado, f('T-1010').quien], ['sin-empezar', undefined], 'nombrarla no la toma');
  assert.deepStrictEqual([f('T-1011').estado, f('T-1011').quien], ['curso', 'MACBOOK (macbook)'], 'ni se la saca a su dueña');
  assert.deepStrictEqual([f('T-1012').estado, f('T-1012').quien], ['firma', 'Carpincho (macmini)'], 'la dueña la sigue moviendo, con su máquina');
  assert.deepStrictEqual([f('T-1013').estado, f('T-1013').quien], ['curso', 'Guanaco'], 'una fila de trabajo, como siempre');
  assert.deepStrictEqual([f('T-1015').estado, f('T-1015').quien], ['curso', 'Ana (mac)'], 'la cita ajena no tapa el hecho de la dueña');
  assert.deepStrictEqual([f('T-1016').estado, f('T-1016').quien, f('T-1016').falta], ['curso', 'Alonso', undefined], 'la que se paró la retoma');
  assert.deepStrictEqual([f('T-1017').estado, f('T-1017').quien], ['espera', 'Sin sesión'], 'Alonso no retoma la de Alonso-2');
});

test('T32 Pendientes_SoltarYAnotar_EnElSitio @T-1014: con el tablero en el sitio, la nota y la suelta llegan al sitio; sin red no se suelta y no queda nada en la cola', async () => {
  const SL = require(path.join(ROOT, 'scripts', 'tools', 'office', 'site-link.js'));
  const BR = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board-remote.js'));
  const sitio = await sitioEnHilo();
  try {
    const b = path.join(sitio.dataDir, 'board');
    fs.mkdirSync(b, { recursive: true });
    fs.writeFileSync(path.join(b, 'tablero.json'), JSON.stringify({ pendientes: [{ id: 'T-1', titulo: 'DEF-1 · Una deuda', corto: 'Una deuda', tema: 'pendiente/deuda', estado: 'sin-empezar', grupo: 'Más adelante', alta: '2026-12-01', nota: 'el detalle · historia 8.3' }] }));
    fs.writeFileSync(path.join(b, 'tablero-numeros.json'), JSON.stringify({ ultimo: 1, dados: { 'T-1': 'DEF-1 · Una deuda' } }));
    fs.writeFileSync(path.join(b, 'estado.json'), JSON.stringify({ hubo: true, ultimo: 1, hora: Date.now() - 60000 }));
    const sdir = tmp('maquina-');
    const k = SL.ensureKey(sdir);
    SL.writeLinkState(sdir, 'aprobada');
    await sitio.registrar(k, { persona: 'maquina-a@acme.example', maquina: 'maquina-a' });
    assert.strictEqual(await BR.run(['check', '--state-dir', sdir], { site: sitio.base, out: () => {}, err: () => {}, pausa: async () => {} }), 0);
    const m = { stateDir: sdir, home: tmp('casa-'), connector: 'site' };
    const delSitio = () => JSON.parse(fs.readFileSync(path.join(b, 'tablero.json'), 'utf8')).pendientes.find((r) => r.id === 'T-1');
    assert.strictEqual((await PD.run('pending.take', { id: 'T-1', session: 'Carpincho', machine: 'maquina-a' }, m)).ok, true);
    const n = await PD.run('pending.note', { id: 'T-1', session: 'Guanaco', text: 'una nota' }, { ...m, now: NOTA_AT });
    assert.strictEqual(n.ok, true, n.detail);
    assert.strictEqual(delSitio().nota, 'el detalle · [nota 12/12 20:40, Guanaco] una nota · historia 8.3');
    // sin red: no la suelta, y no queda en la cola
    await sitio.caido(true);
    const sinRed = await PD.run('pending.release', { id: 'T-1', session: 'Carpincho', machine: 'maquina-a' }, m);
    assert.strictEqual(sinRed.ok, false, JSON.stringify(sinRed));
    // sin red la nota no llega a la ficha, pero no se pierde: queda en el historial de la máquina, y lo dice
    const notaSinRed = await PD.run('pending.note', { id: 'T-1', session: 'Guanaco', text: 'decisión del dueño' }, { ...m, now: NOTA_AT });
    assert.strictEqual(notaSinRed.ok, false, JSON.stringify(notaSinRed));
    assert.match(notaSinRed.detail, /historial/);
    // con el sitio no se sabe si entró (T-1607): queda con ese motivo, no con «no subió»
    assert.deepStrictEqual(SC.historial('T-1', m).map((e) => [e.autor, e.texto, e.motivo]), [['Guanaco', 'decisión del dueño', 'sin-saber']]);
    await sitio.caido(false);
    assert.match(BR.porElHijo(sdir, ['queue']).lines.join('\n'), /la cola está vacía/);
    const s = await PD.run('pending.release', { id: 'T-1', session: 'Carpincho', machine: 'maquina-a' }, m);
    assert.deepStrictEqual(s.value, { id: 'T-1', released: true, antes: 'Carpincho (maquina-a)' }, s.detail);
    assert.deepStrictEqual([delSitio().quien, delSitio().estado], [undefined, 'sin-empezar']);
  } finally { await sitio.cerrar(); }
});

// ── La ficha con las notas llenas (T-1399) ──────────────────────────────────────────────────────────────────────────

/** Una ficha con su detalle y notas hasta casi el tope de 2000 letras de la nota del sitio. */
async function fichaLlena(m, key = 'DEF-llena') {
  const a = await PD.run('pending.create', { kind: 'deuda', key, title: 'Llena', detail: 'el detalle', story: '9.4' }, m);
  const id = a.value.id;
  for (let i = 1; i <= 4; i++) {
    const n = await PD.run('pending.note', { id, session: `S-${i}`, text: `nota ${i} ${'x'.repeat(440)}` }, { ...m, now: NOTA_AT + i * 60000 });
    assert.strictEqual(n.ok, true, n.detail);
  }
  return id;
}
const notaDe = (m, id) => require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js')).readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.id === id).nota;

test('T33 Pendientes_NotasLlenas_LaNuevaEntraYLasViejasPasanAlHistorial @T-1399: la nota nueva entra siempre; las más viejas pasan al historial de la máquina, enteras; la ficha dice cuántas y cómo verlas; el detalle y la historia no cambian', async () => {
  const m = maquina();
  const id = await fichaLlena(m);
  const decision = 'Dueño 16/12 11:35: diseño por aprobación en la plataforma, no constancia';
  const n = await PD.run('pending.note', { id, session: 'MB-notas', text: decision }, { ...m, now: NOTA_AT + 10 * 60000 });
  assert.deepStrictEqual(n.value, { id }, n.detail);
  assert.ok(notaDe(m, id).length <= 2000, `la nota mide ${notaDe(m, id).length}`);
  const p = (await PD.run('pending.list', {}, m)).value.find((x) => x.id === id);
  assert.deepStrictEqual([p.detail, p.story], ['el detalle', '9.4']);
  // la primera es la que dice cuántas pasaron al historial; la última, la nueva
  assert.strictEqual(p.notas[0].autor, 'historial');
  assert.match(p.notas[0].texto, new RegExp(`^1 nota más vieja en el historial de .+: pending\\.js history --id ${id}$`));
  assert.deepStrictEqual(p.notas.slice(1).map((x) => x.autor), ['S-2', 'S-3', 'S-4', 'MB-notas']);
  assert.strictEqual(p.notas[p.notas.length - 1].texto, decision);
  // la que salió está entera en el historial, con su fecha y su autor
  const h = SC.historial(id, m);
  assert.deepStrictEqual(h.map((e) => [e.cuando, e.autor, e.texto, e.motivo]), [['12/12 20:41', 'S-1', `nota 1 ${'x'.repeat(440)}`, 'llena']]);
  // otra más: la cuenta del historial suma, y el renglón del historial no se duplica
  await PD.run('pending.note', { id, session: 'MB-notas', text: `otra ${'y'.repeat(440)}` }, { ...m, now: NOTA_AT + 11 * 60000 });
  const q = (await PD.run('pending.list', {}, m)).value.find((x) => x.id === id);
  assert.deepStrictEqual(q.notas.filter((x) => x.autor === 'historial').length, 1);
  assert.match(q.notas[0].texto, /^2 notas más viejas en el historial de /);
  assert.deepStrictEqual(SC.historial(id, m).map((e) => e.autor), ['S-1', 'S-2']);
  assert.ok(notaDe(m, id).length <= 2000);
});

test('T34 Pendientes_NotasLlenas_ElPaseYLaSueltaDejanConstancia @T-1399: con la ficha llena, take --replace y release de la coordinadora dejan su nota; ya no avisan que no quedó anotado', async () => {
  const m = conCoordinadora(maquina());
  const id = await fichaLlena(m, 'DEF-llena-pase');
  assert.strictEqual((await PD.run('pending.take', { id, session: 'Ortega-6', machine: 'macmini' }, m)).ok, true);
  const c = await PD.run('pending.take', { id, session: 'MB-notas', machine: 'macbook', replace: true }, { ...m, env: quienCorre(COORD_SID), now: NOTA_AT + 20 * 60000 });
  assert.strictEqual(c.ok, true, c.detail);
  assert.strictEqual(c.aviso, undefined, c.aviso);
  let p = (await PD.run('pending.list', {}, m)).value.find((x) => x.id === id);
  assert.strictEqual(p.notas[p.notas.length - 1].texto, 'pasó de Ortega-6 (macmini) a MB-notas (macbook)');
  const s = await PD.run('pending.release', { id }, { ...m, env: quienCorre(COORD_SID), now: NOTA_AT + 21 * 60000 });
  assert.strictEqual(s.ok, true, s.detail);
  assert.strictEqual(s.aviso, undefined, s.aviso);
  p = (await PD.run('pending.list', {}, m)).value.find((x) => x.id === id);
  assert.strictEqual(p.notas[p.notas.length - 1].texto, 'la soltó; la tenía MB-notas (macbook)');
  assert.ok(notaDe(m, id).length <= 2000);
});

test('T35 Pendientes_NotasLlenas_SoloElDetalle_SeCortaYQuedaEnteroEnElHistorial @T-1399: si sin notas viejas igual no entra, el detalle se corta y queda entero en el historial; el comando history lo muestra', async () => {
  // la carpeta de estado es la de su casa: así la encuentra el comando
  const casa = tmp('casa-');
  const m = { home: casa, stateDir: require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(casa), connector: 'site' };
  const a = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-detalle-largo', title: 'Larga', detail: `${'d'.repeat(1960)} fin`, story: '9.4' }, m);
  const id = a.value.id;
  const n = await PD.run('pending.note', { id, session: 'MB-notas', text: 'una decisión que tiene que entrar' }, { ...m, now: NOTA_AT });
  assert.strictEqual(n.ok, true, n.detail);
  assert.ok(notaDe(m, id).length <= 2000, `la nota mide ${notaDe(m, id).length}`);
  const p = (await PD.run('pending.list', {}, m)).value.find((x) => x.id === id);
  assert.strictEqual(p.story, '9.4');
  assert.match(p.detail, /… \(sigue en el historial\)$/);
  assert.strictEqual(p.notas[p.notas.length - 1].texto, 'una decisión que tiene que entrar');
  // la ficha dice en qué máquina quedó el detalle entero
  assert.deepStrictEqual(p.notas[0].autor, 'historial');
  assert.match(p.notas[0].texto, new RegExp(`^el detalle entero en el historial de .+: pending\\.js history --id ${id}$`));
  // otra nota que no entra: las cuentas se suman sin perder el detalle
  await PD.run('pending.note', { id, session: 'MB-notas', text: `otra ${'z'.repeat(400)}` }, { ...m, now: NOTA_AT + 60000 });
  await PD.run('pending.note', { id, session: 'MB-notas', text: `y otra ${'z'.repeat(400)}` }, { ...m, now: NOTA_AT + 120000 });
  const p2 = (await PD.run('pending.list', {}, m)).value.find((x) => x.id === id);
  assert.match(p2.notas[0].texto, /^\d+ notas? más viejas? y el detalle entero en el historial de /);
  assert.strictEqual(p2.notas.filter((x) => x.autor === 'historial').length, 1);
  assert.ok(notaDe(m, id).length <= 2000);
  const h = SC.historial(id, m).filter((e) => e.autor === 'detalle');
  assert.deepStrictEqual(h.map((e) => [e.autor, e.texto, e.motivo]), [['detalle', `${'d'.repeat(1960)} fin`, 'llena']]);
  // el comando lo muestra, y sin historial lo dice
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_TEST_RUN: '1' };
  for (const k of Object.keys(env)) if (/^TYCON_(HOME|TREE|PLATFORM|ADO_ORG|PROFILE)$/.test(k)) delete env[k];
  const cli = path.join(ROOT, 'scripts', 'tools', 'pending.js');
  const run = (...args) => require('child_process').spawnSync(process.execPath, [cli, ...args], { env, encoding: 'utf8', windowsHide: true });
  const r = run('history', '--id', id);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /detalle/);
  // con el número solo, o en minúscula, es la misma ficha
  assert.match(run('history', '--id', id.replace('T-', 't-')).stdout, /detalle/);
  assert.match(run('history', '--id', id.replace('T-', '')).stdout, /detalle/);
  const vacio = run('history', '--id', 'T-9999');
  assert.strictEqual(vacio.status, 0, vacio.stderr);
  assert.match(vacio.stdout, /sin historial/);
  assert.strictEqual(run('history').status, 2);
});

// ── T36 a T41: el tablero no pisa lo que escribió otra máquina, dice qué regla rompe y avisa una ficha parecida ─────

/** El sitio de prueba con un tablero de dos fichas y dos máquinas que ya lo leyeron. */
async function sitioConDosMaquinas() {
  const SL = require(path.join(ROOT, 'scripts', 'tools', 'office', 'site-link.js'));
  const BR = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board-remote.js'));
  const sitio = await sitioEnHilo();
  const b = path.join(sitio.dataDir, 'board');
  fs.mkdirSync(b, { recursive: true });
  const fila = (n) => ({ id: `T-${n}`, titulo: `DEF-${n} · Deuda ${n}`, corto: `Deuda ${n}`, tema: 'pendiente/deuda', estado: 'sin-empezar', grupo: 'Más adelante', alta: '2026-12-01' });
  fs.writeFileSync(path.join(b, 'tablero.json'), JSON.stringify({ pendientes: [fila(1), fila(2)] }));
  fs.writeFileSync(path.join(b, 'tablero-numeros.json'), JSON.stringify({ ultimo: 2, dados: { 'T-1': 'DEF-1 · Deuda 1', 'T-2': 'DEF-2 · Deuda 2' } }));
  fs.writeFileSync(path.join(b, 'estado.json'), JSON.stringify({ hubo: true, ultimo: 2, hora: Date.now() - 60000 }));
  const maquinas = [];
  for (const nombre of ['maquina-a', 'maquina-b']) {
    const sdir = tmp('maquina-');
    const k = SL.ensureKey(sdir);
    SL.writeLinkState(sdir, 'aprobada');
    await sitio.registrar(k, { persona: `${nombre}@acme.example`, maquina: nombre });
    assert.strictEqual(await BR.run(['check', '--state-dir', sdir], { site: sitio.base, out: () => {}, err: () => {}, pausa: async () => {} }), 0);
    maquinas.push({ stateDir: sdir, home: tmp('casa-'), connector: 'site' });
  }
  const delSitio = () => JSON.parse(fs.readFileSync(path.join(b, 'tablero.json'), 'utf8')).pendientes;
  return { sitio, b, BR, maquinas, delSitio };
}

test('T36 Pendientes_LoQueSeLeyoViajaConElCambio @T-1536: lo que otra máquina escribe entre la lectura y la escritura no se pisa: una toma no le gana a otra, ni reabre una cerrada, ni una nota pisa otra', async () => {
  const { sitio, BR, maquinas: [a, bm], delSitio } = await sitioConDosMaquinas();
  try {
    const Real = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
    // B escribe la fila justo antes de que A escriba la suya, con la lectura de A ya hecha
    const enElMedio = (argv) => ({ ...Real, set: (sdir, i, pares, o) => { BR.porElHijo(bm.stateDir, argv(i)); return Real.set(sdir, i, pares, o); } });
    // dos tomas a la vez: la segunda no le gana a la primera
    const dos = await PD.run('pending.take', { id: 'T-1', session: 'Carpincho', machine: 'maquina-a' }, { ...a, board: enElMedio((i) => ['set', i, 'quien=Guanaco (maquina-b)', 'estado=curso']) });
    assert.deepStrictEqual([dos.ok, dos.reason], [false, 'ocupada'], JSON.stringify(dos));
    assert.strictEqual(delSitio().find((r) => r.id === 'T-1').quien, 'Guanaco (maquina-b)', 'el sitio sigue diciendo B');
    // una cerrada en el medio no se vuelve a abrir
    const cerrada = await PD.run('pending.take', { id: 'T-2', session: 'Carpincho', machine: 'maquina-a' }, { ...a, board: enElMedio((i) => ['close', i]) });
    assert.strictEqual(cerrada.ok, false, JSON.stringify(cerrada));
    assert.strictEqual(delSitio().find((r) => r.id === 'T-2').estado, 'hecho', 'la ficha cerrada sigue cerrada');
    // una nota de B en el medio no se pierde: la de A no la pisa
    const nota = await PD.run('pending.note', { id: 'T-1', session: 'Carpincho', text: 'de A' }, { ...a, board: enElMedio((i) => ['set', i, 'nota=[nota 17/12 10:00, Guanaco] de B']) });
    assert.strictEqual(nota.ok, false, JSON.stringify(nota));
    assert.match(delSitio().find((r) => r.id === 'T-1').nota, /de B/);
  } finally { await sitio.cerrar(); }
});

test('T37 Pendientes_CerrarSinRed_NoDiceCerrado @T-1537: sin red el cierre no queda en la cola ni contesta cerrado; con la red de vuelta la ficha sigue abierta y se cierra', async () => {
  const { sitio, BR, maquinas: [a], delSitio } = await sitioConDosMaquinas();
  try {
    await sitio.caido(true);
    const sinRed = await PD.run('pending.close', { id: 'T-1', outcome: 'hecho', reason: 'listo' }, a);
    const descartada = await PD.run('pending.close', { id: 'T-2', outcome: 'descartado', reason: 'no va' }, a);
    await sitio.caido(false);
    assert.strictEqual(sinRed.ok, false, JSON.stringify(sinRed));
    assert.strictEqual(descartada.ok, false, JSON.stringify(descartada));
    assert.match(BR.porElHijo(a.stateDir, ['queue']).lines.join('\n'), /la cola está vacía/);
    assert.strictEqual(delSitio().find((r) => r.id === 'T-1').estado, 'sin-empezar');
    const conRed = await PD.run('pending.close', { id: 'T-1', outcome: 'hecho', reason: 'listo' }, a);
    assert.strictEqual(conRed.ok, true, conRed.detail);
    assert.strictEqual(delSitio().find((r) => r.id === 'T-1').estado, 'hecho');
  } finally { await sitio.cerrar(); }
});

test('T38 Pendientes_DosAltasDeLaMismaClave_UnaSolaFicha @T-1532: el sitio no suma otra ficha abierta de la misma clave y tema: contesta el número de la que está; una de otro tema o ya cerrada no cuenta', async () => {
  const { sitio, BR, maquinas: [a, bm], delSitio } = await sitioConDosMaquinas();
  try {
    const alta = (m, tema = 'pendiente/deuda') => BR.porElHijo(m.stateDir, ['add', 'titulo=DEF-9 · Desde una', 'corto=Desde una', `tema=${tema}`, 'estado=sin-empezar', 'grupo=Más adelante']);
    const r1 = alta(a);
    assert.strictEqual(r1.code, 0, r1.lines.join('\n'));
    const r2 = alta(bm);
    assert.strictEqual(r2.code, 0, r2.lines.join('\n'));
    assert.match(r2.lines.join('\n'), /T-3: ya estaba abierta con esa clave/);
    assert.strictEqual(delSitio().filter((r) => /^DEF-9 · /.test(r.titulo)).length, 1);
    // la puerta, al recibir eso, contesta el número de la que está y que no la creó
    const otra = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-9', title: 'Desde la otra' }, bm);
    assert.deepStrictEqual(otra.value, { id: 'T-3', created: false });
    // de otro tema es otra fila
    assert.strictEqual(alta(a, 'pendiente/propuesta-guia').code, 0);
    assert.strictEqual(delSitio().filter((r) => /^DEF-9 · /.test(r.titulo)).length, 2);
    // cerrada la ficha, la misma clave vuelve a darse de alta
    assert.strictEqual((await PD.run('pending.close', { id: 'T-3', outcome: 'hecho', reason: 'listo' }, a)).ok, true);
    const nueva = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-9', title: 'Otra vez' }, a);
    assert.strictEqual(nueva.value.created, true, JSON.stringify(nueva));
    assert.notStrictEqual(nueva.value.id, 'T-3');
  } finally { await sitio.cerrar(); }
});

test('T39 Pendientes_ReglaRota_SeDiceCual @T-1541: cuando el tablero rechaza un cambio por una regla, la puerta dice cuál, en texto y en --json', async () => {
  const m = maquina();
  const Real = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const a = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-regla', title: 'Una regla' }, m);
  const rechaza = () => ({ code: 2, lines: ['⛔ el cambio rompe una regla del tablero: no escribí nada', '   · T-5: corto va con hasta 70 letras', '   · T-6: una sola fila abierta por historia'] });
  const r = await PD.run('pending.close', { id: a.value.id, outcome: 'descartado', reason: 'no va' }, { ...m, board: { ...Real, drop: rechaza, close: rechaza } });
  assert.deepStrictEqual([r.ok, r.reason], [false, 'rechazado'], JSON.stringify(r));
  assert.match(r.detail, /rompe una regla del tablero: no escribí nada \(T-5: corto va con hasta 70 letras; T-6: una sola fila abierta por historia\)/);
  // sin reglas, el primer renglón solo
  const sola = await PD.run('pending.close', { id: a.value.id, outcome: 'hecho', reason: 'listo' }, { ...m, board: { ...Real, close: () => ({ code: 2, lines: ['⛔ otra cosa'] }) } });
  assert.match(sola.detail, /el tablero no lo cerró: ⛔ otra cosa$/);
});

test('T40 Pendientes_SitioSinTablero_SeDiceLaCaida @T-1533 @T-2087: con el sitio sin tablero, una máquina que leía el tablero del sitio deja la ficha en la cola y lo dice (un disco vacío contesta igual que uno sin migrar); una que nunca lo leyó sigue con su tablero local, y se dice una vez en vez de callarlo', async () => {
  const { sitio, b, BR, maquinas: [a] } = await sitioConDosMaquinas();
  const nueva = { stateDir: tmp('maquina-'), home: tmp('casa-'), connector: 'site' };
  try {
    fs.rmSync(b, { recursive: true, force: true });
    const r = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-cola', title: 'Va a la cola' }, a);
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.match(JSON.stringify(r), /quedó en la cola de esta máquina/);
    assert.strictEqual(BR.sharedMode(a.stateDir), true, 'la máquina sigue con el sitio');
    assert.ok(!fs.existsSync(path.join(a.stateDir, 'coordination', 'tablero.json')), 'no escribe el tablero local');
    // una máquina con la clave aprobada que nunca leyó el tablero del sitio: su tablero es el local, y se dice
    const SL = require(path.join(ROOT, 'scripts', 'tools', 'office', 'site-link.js'));
    SL.writeLinkState(nueva.stateDir, 'aprobada');
    await sitio.registrar(SL.ensureKey(nueva.stateDir), { persona: 'maquina-c@acme.example', maquina: 'maquina-c' });
    const dijo = [];
    assert.strictEqual(await BR.run(['check', '--state-dir', nueva.stateDir], { site: sitio.base, out: (x) => dijo.push(x), err: (x) => dijo.push(x), pausa: async () => {} }), 0);
    assert.match(dijo.join('\n'), /el tablero es el local: el sitio no tiene tablero todavía/);
    const n = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-local', title: 'Va al local' }, nueva);
    assert.strictEqual(n.ok, true, JSON.stringify(n));
    assert.strictEqual(BR.sharedMode(nueva.stateDir), false);
    assert.ok(fs.existsSync(path.join(nueva.stateDir, 'coordination', 'tablero.json')), 'escribe su tablero local');
    // la caída se dice una vez: check ya la dijo, y la puerta no la repite
    assert.strictEqual(n.aviso, undefined, JSON.stringify(n.aviso));
    const l = await PD.run('pending.list', {}, nueva);
    assert.strictEqual(l.aviso, undefined, JSON.stringify(l.aviso));
  } finally {
    await sitio.cerrar();
    for (const d of [nueva.stateDir, nueva.home]) fs.rmSync(d, { recursive: true, force: true });
  }
});

test('T41 Pendientes_FichasParecidas @T-1547: una ficha que dice casi lo mismo con otra clave se avisa al anotarla y la lista related; dos que comparten pocas palabras no', async () => {
  const fichas = [
    { id: 'T-1', kind: 'deuda', key: 'banco-windows-rojo-pre-bash', title: 'Posible hueco en Windows: 29 casos del banco de controles de pre-bash.js salen en rojo' },
    { id: 'T-2', kind: 'deuda', key: 'banco-windows-rojo-on-pre-commit', title: 'Posible hueco en Windows: 27 casos del banco de controles de on-pre-commit.js salen en rojo' },
    { id: 'T-3', kind: 'deuda', key: 'tablero-dos-altas', title: 'Dos altas de la misma clave dejan dos fichas abiertas en el tablero' },
  ];
  assert.deepStrictEqual(PD.similarTo(fichas[0], fichas).map((p) => p.id), ['T-2']);
  assert.deepStrictEqual(PD.similarTo(fichas[2], fichas), []);
  assert.deepStrictEqual(PD.similarTo({ ...fichas[0], id: undefined }, fichas).map((p) => p.id), ['T-2'], 'la de la misma clave no cuenta como parecida');
  // al anotar: el alta queda y avisa
  const m = maquina();
  const uno = await PD.run('pending.create', { kind: 'deuda', key: fichas[0].key, title: fichas[0].title }, m);
  const dos = await PD.run('pending.create', { kind: 'deuda', key: fichas[1].key, title: fichas[1].title }, m);
  assert.strictEqual(dos.value.created, true);
  assert.match(dos.aviso || '', new RegExp(`se parece a ${uno.value.id} `));
  const tres = await PD.run('pending.create', { kind: 'deuda', key: fichas[2].key, title: fichas[2].title }, m);
  assert.strictEqual(tres.aviso, undefined, 'una que no se parece no avisa');
  // related, para el pedido
  const CLI = require(path.join(ROOT, 'scripts', 'tools', 'pending.js'));
  assert.deepStrictEqual(CLI.pedido('related', { id: '12, t-13' }), { parecidas: ['T-12', 'T-13'] });
  assert.ok(CLI.pedido('related', {}).error);
  const rel = await CLI.parecidas([uno.value.id, 'T-999'], m);
  assert.deepStrictEqual(rel.value.map((p) => [p.id, p.like]), [[dos.value.id, uno.value.id]]);
  assert.match(rel.aviso, /T-999 no está abierta/);
  assert.match(CLI.textoParecidas(rel, [uno.value.id]), /se parece a[\s\S]*«Cierra:»/);
  // el comando entero, en una máquina sin sitio con su casa de prueba
  const casa = tmp('casa-');
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_HOME: path.join(casa, '.tycon') };
  const cli = (...x) => require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'pending.js'), ...x], { env, encoding: 'utf8', windowsHide: true });
  const c1 = JSON.parse(cli('create', '--kind', 'deuda', '--key', fichas[0].key, '--title', fichas[0].title, '--json').stdout);
  const c2 = JSON.parse(cli('create', '--kind', 'deuda', '--key', fichas[1].key, '--title', fichas[1].title, '--json').stdout);
  const j = cli('related', '--id', c1.value.id, '--json');
  assert.strictEqual(j.status, 0, j.stderr);
  assert.deepStrictEqual(JSON.parse(j.stdout).value.map((p) => p.id), [c2.value.id]);
  const t = cli('related', '--id', c1.value.id);
  assert.match(t.stdout, new RegExp(`${c2.value.id}[^\\n]*se parece a ${c1.value.id}`));
  assert.strictEqual(cli('related').status, 2);
});

test('T42 Pendientes_CarrerasConElSitio @T-1532 @T-1536 @T-1537 @T-1547: un alta que otra máquina gana en el medio contesta la que está; con el sitio, el alta parecida avisa; una suelta no le quita la ficha a quien la tomó en el medio; tomar y soltar sin red no quedan en la cola', async () => {
  const { sitio, BR, maquinas: [a, bm], delSitio } = await sitioConDosMaquinas();
  try {
    const Real = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
    // B da de alta la misma clave después de la lectura de A y antes de su alta
    const ganaB = { ...Real, add: (sdir, pares, o) => { BR.porElHijo(bm.stateDir, ['add', 'titulo=DEF-7 · Desde B', 'corto=Desde B', 'tema=pendiente/deuda', 'estado=sin-empezar', 'grupo=Más adelante']); return Real.add(sdir, pares, o); } };
    const alta = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-7', title: 'Desde A' }, { ...a, board: ganaB });
    assert.strictEqual(alta.ok, true, alta.detail);
    assert.strictEqual(alta.value.created, false, JSON.stringify(alta));
    assert.strictEqual(delSitio().filter((r) => /^DEF-7 · /.test(r.titulo)).length, 1);
    // con el sitio, una que dice casi lo mismo con otra clave avisa y queda
    const t1 = 'Posible hueco en Windows: 29 casos del banco de controles de pre-bash.js salen en rojo';
    const t2 = 'Posible hueco en Windows: 27 casos del banco de controles de on-pre-commit.js salen en rojo';
    const p1 = await PD.run('pending.create', { kind: 'deuda', key: 'banco-rojo-pre-bash', title: t1 }, a);
    const p2 = await PD.run('pending.create', { kind: 'deuda', key: 'banco-rojo-on-pre-commit', title: t2 }, bm);
    assert.strictEqual(p2.value.created, true, JSON.stringify(p2));
    assert.match(p2.aviso || '', new RegExp(`se parece a ${p1.value.id} `));
    // A la tiene; B la toma justo antes de que A la suelte: la suelta no se la saca
    assert.strictEqual((await PD.run('pending.take', { id: 'T-1', session: 'Carpincho', machine: 'maquina-a' }, a)).ok, true);
    const enElMedio = { ...Real, set: (sdir, i, pares, o) => { BR.porElHijo(bm.stateDir, ['set', i, 'quien=Guanaco (maquina-b)', 'estado=curso']); return Real.set(sdir, i, pares, o); } };
    const suelta = await PD.run('pending.release', { id: 'T-1', session: 'Carpincho', machine: 'maquina-a' }, { ...a, board: enElMedio });
    assert.deepStrictEqual([suelta.ok, suelta.reason], [false, 'ocupada'], JSON.stringify(suelta));
    assert.strictEqual(delSitio().find((r) => r.id === 'T-1').quien, 'Guanaco (maquina-b)');
    // sin red, ni la toma ni la suelta quedan en la cola para después
    assert.strictEqual((await PD.run('pending.take', { id: 'T-2', session: 'Carpincho', machine: 'maquina-a' }, a)).ok, true);
    await sitio.caido(true);
    const toma = await PD.run('pending.take', { id: 'T-1', session: 'Carpincho', machine: 'maquina-a' }, a);
    const soltar = await PD.run('pending.release', { id: 'T-2', session: 'Carpincho', machine: 'maquina-a' }, a);
    await sitio.caido(false);
    assert.strictEqual(toma.ok, false, JSON.stringify(toma));
    assert.strictEqual(soltar.ok, false, JSON.stringify(soltar));
    assert.match(BR.porElHijo(a.stateDir, ['queue']).lines.join('\n'), /la cola está vacía/);
    assert.strictEqual(delSitio().find((r) => r.id === 'T-2').quien, 'Carpincho (maquina-a)');
  } finally { await sitio.cerrar(); }
});

test('T43 Pendientes_AtarUnaFichaAUnaHistoria @T-1601: una ficha abierta se ata a una historia sin cerrarla ni cambiar su dueño ni su detalle; una nota firmada dice el cambio; se cambia de historia y se desata con null; ya atada no escribe; una cerrada no se ata; los argumentos fuera de forma se rechazan; con otra plataforma no se intenta', async () => {
  const m = maquina();
  const a = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-suelta', title: 'Ficha suelta', detail: 'lo que falta' }, m);
  const id = a.value.id;
  assert.strictEqual((await PD.run('pending.take', { id, session: 'Aimar-4', machine: 'macmini' }, m)).ok, true);
  const ficha = async () => (await PD.run('pending.list', {}, m)).value.find((x) => x.id === id);
  // atarla: sigue abierta, con su dueño y su detalle, y la lista la da con su historia
  const r1 = await PD.run('pending.link', { id, story: '10.3', session: 'Mas-7' }, { ...m, now: NOTA_AT });
  assert.deepStrictEqual(r1.value, { id, story: '10.3', linked: true }, JSON.stringify(r1));
  let p = await ficha();
  assert.deepStrictEqual([p.story, p.detail, p.quien, p.state], ['10.3', 'lo que falta', 'Aimar-4 (macmini)', 'abierto']);
  assert.deepStrictEqual(p.notas, [{ cuando: '12/12 20:40', autor: 'Mas-7', texto: 'la ató a la historia 10.3' }]);
  assert.deepStrictEqual(PD.deLaHistoria((await PD.run('pending.list', {}, m)).value, '10.3').map((x) => x.id), [id]);
  // repetirlo no escribe otra nota
  assert.deepStrictEqual((await PD.run('pending.link', { id, story: '10.3', session: 'Mas-7' }, m)).value, { id, story: '10.3', linked: false });
  assert.strictEqual((await ficha()).notas.length, 1);
  // pasarla a otra historia: la de antes ya no la encuentra
  const r2 = await PD.run('pending.link', { id, story: '10.4', session: 'Mas-7' }, { ...m, now: NOTA_AT + 60000 });
  assert.deepStrictEqual(r2.value, { id, story: '10.4', linked: true, antes: '10.3' });
  const lista = (await PD.run('pending.list', {}, m)).value;
  assert.deepStrictEqual([PD.deLaHistoria(lista, '10.3').length, PD.deLaHistoria(lista, '10.4').length], [0, 1]);
  assert.strictEqual((await ficha()).notas[1].texto, 'la ató a la historia 10.4 (antes, a la 10.3)');
  // desatarla con null: sin historia, y la nota lo dice; una nota que nombra la historia no la vuelve a atar
  const r3 = await PD.run('pending.link', { id, story: null, session: 'Mas-7' }, { ...m, now: NOTA_AT + 120000 });
  assert.deepStrictEqual(r3.value, { id, story: null, linked: true, antes: '10.4' });
  p = await ficha();
  assert.deepStrictEqual([p.story, p.detail, p.notas.length, p.notas[2].texto], [undefined, 'lo que falta', 3, 'la desató de la historia 10.4']);
  assert.deepStrictEqual((await PD.run('pending.link', { id, story: null, session: 'Mas-7' }, m)).value, { id, story: null, linked: false });
  // una creada con su historia también se cambia; una creada sin detalle se ata igual
  const b = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-con-historia', title: 'Con historia', story: '8.2' }, m);
  assert.deepStrictEqual((await PD.run('pending.link', { id: b.value.id, story: '10.1', session: 'Mas-7' }, m)).value, { id: b.value.id, story: '10.1', linked: true, antes: '8.2' });
  const c = await PD.run('pending.create', { kind: 'propuesta-guia', key: 'G-pelada', title: 'Sin nada' }, m);
  assert.strictEqual((await PD.run('pending.link', { id: c.value.id, story: '10.1', session: 'Mas-7' }, m)).value.linked, true);
  assert.deepStrictEqual(PD.deLaHistoria((await PD.run('pending.list', {}, m)).value, '10.1').map((x) => x.id).sort(), [b.value.id, c.value.id].sort());
  // argumentos: la historia sin espacios, dicha a propósito (null la desata), y la sesión
  for (const args of [{ id, session: 'Mas-7' }, { id, story: '10 3', session: 'Mas-7' }, { id, story: '', session: 'Mas-7' }, { id, story: 'x'.repeat(81), session: 'Mas-7' }, { id, story: '10.3' }, { id, story: '10.3', session: 'a (b)' }, { story: '10.3', session: 'Mas-7' }]) {
    assert.strictEqual((await PD.run('pending.link', args, m)).reason, 'rechazado', JSON.stringify(args));
  }
  // una cerrada no se ata, ni una que no está
  await PD.run('pending.close', { id: c.value.id, outcome: 'hecho', reason: 'x' }, m);
  assert.strictEqual((await PD.run('pending.link', { id: c.value.id, story: '10.2', session: 'Mas-7' }, m)).reason, 'no_encontrado');
  assert.strictEqual((await PD.run('pending.link', { id: 'T-999', story: '10.2', session: 'Mas-7' }, m)).reason, 'no_encontrado');
  // con los pendientes en otra plataforma, no se intenta
  const fuera = await PD.run('pending.link', { id: 'T-1', story: '10.2', session: 'Mas-7' }, { connector: 'github', place: { repo: 'a/b' } });
  assert.deepStrictEqual([fuera.reason, /tablero/.test(fuera.detail)], ['no_soportado', true]);
});

test('T44 Pendientes_AtarUnaFicha_SoloDiceAtadaSiLaRelee @T-1601: con un tablero que no escribe, que falla o que escribe otra nota en el medio, nunca dice atada; y pide no dejarla en la cola', async () => {
  const m = maquina();
  const Real = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const id = (await PD.run('pending.create', { kind: 'deuda', key: 'DEF-atar-relee', title: 'Para releer' }, m)).value.id;
  const pedidos = [];
  const con = (set) => ({ ...Real, set: (sdir, i, pares, o) => { pedidos.push(o); return set(sdir, i, pares, o); } });
  const atar = (board) => PD.run('pending.link', { id, story: '10.3', session: 'Mas-7' }, { ...m, board });
  let r = await atar(con(() => ({ code: 0, lines: ['✅'] })));
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r));
  assert.strictEqual(pedidos[0].sinCola, true, 'sin red no la deja en la cola');
  assert.deepStrictEqual(Object.keys(pedidos[0].visto).sort(), ['estado', 'nota']);
  r = await atar(con(() => ({ code: 2, lines: ['⛔ sin red'] })));
  assert.deepStrictEqual([r.ok, r.reason], [false, 'rechazado']);
  r = await atar(con(() => ({ code: 1, lines: ['⛔ no sé si el sitio lo aplicó'] })));
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido']);
  // con el sitio, una escritura fallada que no se ve al releer no se sabe: no es un «no la ató»
  r = await PD.run('pending.link', { id, story: '10.3', session: 'Mas-7' }, { ...m, conSitio: true, board: con(() => ({ code: 1, lines: ['⛔ board.js no corrió (spawnSync node ETIMEDOUT)'] })) });
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r));
  r = await atar(con((sdir, i, _p, o) => Real.set(sdir, i, ['nota=[nota 17/12 10:00, Guanaco] de otra'], o)));
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido']);
  assert.match(r.detail, /otra sesión la cambió/);
  // la escritura que entró aunque la respuesta se cortó: al releer está, y es atada
  r = await atar(con((sdir, i, pares, o) => { Real.set(sdir, i, pares, o); return { code: 1, lines: ['⛔ board.js no corrió (spawnSync node ETIMEDOUT)'] }; }));
  assert.deepStrictEqual(r.value, { id, story: '10.3', linked: true }, JSON.stringify(r));
});

test('T45 Pendientes_Comando_Atar @T-1601: el comando ata varias fichas a la vez sin cerrarlas, list --story las muestra, --story none las desata; una que no se pudo no frena a las otras y sale 1; con --json un renglón por ficha; los usos malos salen 2', () => {
  const casa = tmp('casa-');
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_TEST_RUN: '1' };
  for (const k of Object.keys(env)) if (/^TYCON_(HOME|TREE|PLATFORM|ADO_ORG|PROFILE)$/.test(k)) delete env[k];
  const CLI = path.join(ROOT, 'scripts', 'tools', 'pending.js');
  const correr = (...a) => require('child_process').spawnSync(process.execPath, [CLI, ...a], { env, encoding: 'utf8', windowsHide: true });
  const alta = (key) => JSON.parse(correr('create', '--kind', 'deuda', '--key', key, '--title', `Ficha ${key}`, '--json').stdout).value.id;
  const [x, y] = [alta('DEF-cli-a'), alta('DEF-cli-b')];
  const n = (t) => t.replace(/^T-/, '');
  // varias a la vez, con y sin la T
  const r = correr('link', '--id', `${x},${n(y)}`, '--story', '10.5', '--session', 'Mas-7');
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`✅ ${x} atada a la historia 10\\.5\\n✅ ${y} atada a la historia 10\\.5`));
  const deLa = correr('list', '--story', '10.5');
  assert.match(deLa.stdout, new RegExp(`${x} .*\\(historia 10\\.5\\)`));
  assert.match(deLa.stdout, new RegExp(`${y} .*\\(historia 10\\.5\\)`));
  // repetirlo no cambia nada
  assert.match(correr('link', '--id', x, '--story', '10.5', '--session', 'Mas-7').stdout, new RegExp(`ℹ️ ${x} ya estaba atada a la historia 10\\.5`));
  // una que no está no frena a la otra: sale 1, y la otra quedó
  const parcial = correr('link', '--id', `T-999,${x}`, '--story', 'none', '--session', 'Mas-7', '--json');
  assert.strictEqual(parcial.status, 1, parcial.stdout + parcial.stderr);
  const renglones = parcial.stdout.trim().split('\n').map((l) => JSON.parse(l));
  assert.deepStrictEqual(renglones.map((o) => [o.ok, o.id || o.value.id]), [[false, 'T-999'], [true, x]]);
  assert.deepStrictEqual(renglones[1].value, { id: x, story: null, linked: true, antes: '10.5' });
  assert.match(correr('list', '--story', '10.5').stdout, new RegExp(`^${y} `));
  assert.doesNotMatch(correr('list', '--story', '10.5').stdout, new RegExp(x));
  // sigue abierta, con la nota del cambio
  const p = JSON.parse(correr('list', '--json').stdout).value.find((o) => o.id === x);
  assert.deepStrictEqual(p.notas.map((o) => o.texto), ['la ató a la historia 10.5', 'la desató de la historia 10.5']);
  // usos malos
  for (const a of [['link', '--id', x, '--story', '10.5'], ['link', '--id', x, '--session', 'Mas-7'], ['link', '--story', '10.5', '--session', 'Mas-7'], ['link', '--id', `${x},${x}`, '--story', '10.5', '--session', 'Mas-7'], ['link', '--id', x, '--story', '10 5', '--session', 'Mas-7']]) {
    assert.strictEqual(correr(...a).status, 2, a.join(' '));
  }
});

// ── Los bordes de atar una ficha (T-1606) ───────────────────────────────────────────────────────────────────────────

const TABLERO_ROTO = '{ "pendientes": "no es una lista" }';

test('T46 Pendientes_AtarUnaFicha_TableroIlegible_NoMedido @T-1606: sin poder leer el tablero antes de atar, no escribe y es no_medido; si después de escribir no lo puede volver a leer, también, y dice que no sabe si quedó atada', async () => {
  const m = maquina();
  const Real = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const id = (await PD.run('pending.create', { kind: 'deuda', key: 'DEF-atar-ilegible', title: 'Tablero roto' }, m)).value.id;
  const archivo = path.join(m.stateDir, 'coordination', 'tablero.json');
  const sano = fs.readFileSync(archivo, 'utf8');
  // ilegible antes de atar: no escribe
  fs.writeFileSync(archivo, TABLERO_ROTO);
  let escrituras = 0;
  const contando = { ...Real, set: (...a) => { escrituras++; return Real.set(...a); } };
  const antes = await PD.run('pending.link', { id, story: '10.3', session: 'Mas-7' }, { ...m, board: contando });
  assert.deepStrictEqual([antes.ok, antes.reason, escrituras], [false, 'no_medido', 0], JSON.stringify(antes));
  assert.strictEqual(fs.readFileSync(archivo, 'utf8'), TABLERO_ROTO, 'no escribió nada');
  // escribe, y al volver a leer el tablero está ilegible
  fs.writeFileSync(archivo, sano);
  const rompe = { ...Real, set: (sdir, i, pares, o) => { const r = Real.set(sdir, i, pares, o); fs.writeFileSync(archivo, TABLERO_ROTO); return r; } };
  const despues = await PD.run('pending.link', { id, story: '10.3', session: 'Mas-7' }, { ...m, board: rompe });
  assert.deepStrictEqual([despues.ok, despues.reason], [false, 'no_medido'], JSON.stringify(despues));
  assert.match(despues.detail, /^la escribí y no pude volver a leerla, así que no sé si quedó atada/);
});

test('T47 Pendientes_AtarUnaFicha_NotasLlenas @T-1606: atar una ficha con las notas al tope pasa las más viejas al historial, deja la nota del cambio y la historia nueva al final; si el historial no se puede guardar, no la ata y la ficha queda como estaba', async () => {
  // la ficha llena hasta 5 letras del tope: la nota del cambio ya no entra sin sacar una vieja
  const alTope = async (m, key) => {
    const id = await fichaLlena(m, key);
    const falta = 1995 - notaDe(m, id).length - ' · [nota 12/12 20:45, S-5] '.length;
    assert.ok(falta > 0 && falta <= 500, `faltan ${falta}`);
    assert.strictEqual((await PD.run('pending.note', { id, session: 'S-5', text: 'z'.repeat(falta) }, { ...m, now: NOTA_AT + 5 * 60000 })).ok, true);
    assert.strictEqual(SC.historial(id, m).length, 0, 'todavía no sacó ninguna');
    return id;
  };
  const m = maquina();
  const id = await alTope(m);
  const r = await PD.run('pending.link', { id, story: '10.7', session: 'Mas-7' }, { ...m, now: NOTA_AT + 10 * 60000 });
  assert.deepStrictEqual(r.value, { id, story: '10.7', linked: true, antes: '9.4' }, JSON.stringify(r));
  const nota = notaDe(m, id);
  assert.ok(nota.length <= 2000, `la nota mide ${nota.length}`);
  assert.match(nota, / · historia 10\.7$/);
  const p = (await PD.run('pending.list', {}, m)).value.find((x) => x.id === id);
  assert.deepStrictEqual([p.story, p.detail, p.notas[0].autor], ['10.7', 'el detalle', 'historial']);
  assert.deepStrictEqual(p.notas[p.notas.length - 1], { cuando: '12/12 20:50', autor: 'Mas-7', texto: 'la ató a la historia 10.7 (antes, a la 9.4)' });
  assert.deepStrictEqual(SC.historial(id, m).map((e) => [e.autor, e.motivo]), [['S-1', 'llena']]);
  // el historial no se puede escribir (en su lugar hay una carpeta): no la ata, para no perder la nota que saldría
  const m2 = maquina();
  const id2 = await alTope(m2, 'DEF-llena-2');
  const antes = notaDe(m2, id2);
  fs.mkdirSync(path.join(m2.stateDir, 'pendientes-historial.jsonl'));
  const sin = await PD.run('pending.link', { id: id2, story: '10.7', session: 'Mas-7' }, { ...m2, now: NOTA_AT + 10 * 60000 });
  assert.deepStrictEqual([sin.ok, sin.reason], [false, 'no_medido'], JSON.stringify(sin));
  assert.match(sin.detail, /no la até$/);
  assert.strictEqual(notaDe(m2, id2), antes);
});

test('T48 Pendientes_Comando_Atar_Textos @T-1606: sin --json, el comando dice que ya estaba sin historia, de qué historia a cuál pasó y que quedó desatada; una que no se pudo va por stderr con la ficha y el motivo, y sale 1', () => {
  const casa = tmp('casa-');
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_TEST_RUN: '1' };
  for (const k of Object.keys(env)) if (/^TYCON_(HOME|TREE|PLATFORM|ADO_ORG|PROFILE)$/.test(k)) delete env[k];
  const CLI = path.join(ROOT, 'scripts', 'tools', 'pending.js');
  const correr = (...a) => require('child_process').spawnSync(process.execPath, [CLI, ...a], { env, encoding: 'utf8', windowsHide: true });
  const x = JSON.parse(correr('create', '--kind', 'deuda', '--key', 'DEF-cli-textos', '--title', 'Ficha de textos', '--json').stdout).value.id;
  const atar = (story) => correr('link', '--id', x, '--story', story, '--session', 'Mas-7');
  let r = atar('none');
  assert.deepStrictEqual([r.status, r.stderr], [0, ''], r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`^ℹ️ ${x} ya estaba sin historia`));
  assert.strictEqual(atar('10.5').status, 0);
  r = atar('10.6');
  assert.match(r.stdout, new RegExp(`^✅ ${x} atada a la historia 10\\.6 \\(antes, a la 10\\.5\\)`));
  r = atar('none');
  assert.match(r.stdout, new RegExp(`^✅ ${x} desatada de la historia 10\\.6`));
  // la que no está: nada por stdout, el motivo por stderr
  r = correr('link', '--id', 'T-999', '--story', '10.5', '--session', 'Mas-7');
  assert.deepStrictEqual([r.status, r.stdout], [1, ''], r.stderr);
  assert.match(r.stderr, /^⛔ T-999: no_encontrado: /);
});

test('T49 Pendientes_ConectorFueraDelContrato_Atar @T-1606: lo que el conector devuelve a pending.link sin la forma { id, story, linked, antes? } no es una respuesta de la puerta', () => {
  for (const v of [{ id: 'T-1', story: '10.3', linked: true }, { id: 'T-1', story: null, linked: false }, { id: 'T-1', story: '10.4', linked: true, antes: '10.3' }]) {
    assert.strictEqual(PD.valueProblem('pending.link', v), null, JSON.stringify(v));
  }
  for (const v of [null, 'T-1', { story: '10.3', linked: true }, { id: 1, story: '10.3', linked: true }, { id: 'T-1', linked: true }, { id: 'T-1', story: 10.3, linked: true }, { id: 'T-1', story: '10.3', linked: 'si' }, { id: 'T-1', story: '10.3', linked: true, antes: 9 }]) {
    assert.match(PD.valueProblem('pending.link', v), /link devuelve \{ id, story, linked, antes\? \}/, JSON.stringify(v));
  }
});

// ── La nota con la respuesta cortada y el nombre de la sesión (T-1607) ──────────────────────────────────────────────

test('T50 Pendientes_NotaConLaRespuestaCortada @T-1607: con la escritura fallada la nota se vuelve a leer: si entró, es anotada una sola vez y no queda para repetir; con el sitio, si no se ve, no_medido y la nota en el historial; sin el sitio, rechazado; sin poder releer, no_medido', async () => {
  const m = maquina();
  const Real = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const id = (await PD.run('pending.create', { kind: 'deuda', key: 'DEF-nota-cortada', title: 'Para anotar' }, m)).value.id;
  const CORTADA = { code: 1, lines: ['⛔ board.js no corrió (spawnSync node ETIMEDOUT)'] };
  const anotar = (board, extra) => PD.run('pending.note', { id, session: 'Guanaco', text: 'decisión del dueño' }, { ...m, board, ...extra });
  const notas = async () => (await PD.run('pending.list', {}, m)).value.find((x) => x.id === id).notas || [];
  // entró y la respuesta se cortó: anotada, una sola vez, sin copia en el historial
  let r = await anotar({ ...Real, set: (sdir, i, pares, o) => { Real.set(sdir, i, pares, o); return CORTADA; } }, { now: NOTA_AT, conSitio: true });
  assert.deepStrictEqual(r.value, { id }, JSON.stringify(r));
  assert.deepStrictEqual((await notas()).map((x) => x.texto), ['decisión del dueño']);
  assert.deepStrictEqual(SC.historial(id, m), [], 'la que entró no queda para repetir');
  // con el sitio, no entró y no se ve: no se sabe, y la nota queda en el historial
  const falla = (lines) => ({ ...Real, set: () => ({ code: 1, lines }) });
  r = await anotar(falla(CORTADA.lines), { now: NOTA_AT + 60000, conSitio: true });
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r));
  assert.match(r.detail, /historial de esta máquina/);
  assert.match(r.detail, /list --json: si ya entró, repetirla la duplica/);
  // con su motivo: el historial no dice «no subió» de una que quizás entró
  assert.deepStrictEqual(SC.historial(id, m).map((e) => [e.cuando, e.texto, e.motivo]), [['12/12 20:41', 'decisión del dueño', 'sin-saber']]);
  // el tablero dice que no sabe si el sitio la aplicó: tampoco se sabe
  r = await anotar(falla(['⛔ no sé si el sitio lo aplicó']), { now: NOTA_AT + 2 * 60000, conSitio: false });
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r));
  // sin el sitio, el tablero la rechazó: rechazado, y se repite cuando vuelva
  r = await anotar({ ...Real, set: () => ({ code: 2, lines: ['⛔ sin red'] }) }, { now: NOTA_AT + 3 * 60000, conSitio: false });
  assert.deepStrictEqual([r.ok, r.reason], [false, 'rechazado'], JSON.stringify(r));
  assert.match(r.detail, /repetila cuando vuelva el tablero$/);
  assert.deepStrictEqual(SC.historial(id, m).map((e) => e.motivo), ['sin-saber', 'sin-saber', 'sin-subir']);
  // falló y el tablero quedó ilegible: no_medido, sin decir rechazado
  const archivo = path.join(m.stateDir, 'coordination', 'tablero.json');
  r = await anotar({ ...Real, set: () => { fs.writeFileSync(archivo, TABLERO_ROTO); return CORTADA; } }, { now: NOTA_AT + 4 * 60000, conSitio: false });
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_medido'], JSON.stringify(r));
  assert.match(r.detail, /no pude volver a leerla, así que no sé si quedó anotada/);
});

test('T51 Pendientes_NombreSinCorcheteNiPunto @T-1607: una sesión o una máquina con «]» o «·» se rechaza al tomar, soltar, anotar y atar, sin escribir una nota que parezca de otra; el comando le saca a la máquina lo que la puerta no acepta', async () => {
  const m = maquina();
  const id = (await PD.run('pending.create', { kind: 'deuda', key: 'DEF-nombre-falso', title: 'Nombres' }, m)).value.id;
  for (const s of ['Guanaco] falsa · [nota 01/01 00:00, Otra', 'Guanaco]', 'a · b', 'a·b']) {
    for (const [op, args] of [['pending.note', { id, session: s, text: 'hola' }], ['pending.take', { id, session: s, machine: 'mac' }], ['pending.take', { id, session: 'Guanaco', machine: s }], ['pending.link', { id, story: '10.3', session: s }], ['pending.release', { id, session: s, machine: 'mac' }]]) {
      const r = await PD.run(op, args, m);
      assert.strictEqual(r.reason, 'rechazado', `${op} ${JSON.stringify(args)}`);
      assert.match(r.detail, /sin paréntesis, «\]» ni «·»/);
    }
  }
  const p = (await PD.run('pending.list', {}, m)).value.find((x) => x.id === id);
  assert.deepStrictEqual([p.notas, p.quien, p.story], [undefined, undefined, undefined]);
  // un nombre de siempre sigue andando
  assert.deepStrictEqual((await PD.run('pending.note', { id, session: 'DiStefano-8', text: 'hola' }, { ...m, now: NOTA_AT })).value, { id });
  assert.strictEqual(require(path.join(ROOT, 'scripts', 'tools', 'pending.js')).maquina('mac]mini·1 (b)'), 'macmini1 b');
});

test('T52 Pendientes_AtadaSigueAtada_ConCualquierNotaDespues @T-1616: una ficha atada sigue atada, con su detalle, después de que la oficina la marca en riesgo (entró sin declararla, pedido abandonado), de una nota, de tomarla y de soltarla; en una ficha llena se acorta lo de antes y la historia queda', async () => {
  const m = maquina();
  const BOARD = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const id = (await PD.run('pending.create', { kind: 'deuda', key: 'DEF-atada', title: 'Atada', detail: 'lo que falta' }, m)).value.id;
  assert.strictEqual((await PD.run('pending.link', { id, story: '10.36', session: 'Mas-7' }, { ...m, now: NOTA_AT })).value.linked, true);
  const ficha = async () => (await PD.run('pending.list', {}, m)).value.find((x) => x.id === id);
  const atada = async (cuando) => {
    const p = await ficha();
    assert.deepStrictEqual([p.story, p.detail], ['10.36', 'lo que falta'], `${cuando}: ${notaDe(m, id)}`);
    assert.match(notaDe(m, id), / · historia 10\.36$/, `${cuando}: la historia sigue al final`);
    return p;
  };
  // la oficina: entró un pedido de la ficha sin declararla; el aviso es una nota más, y la ficha queda en riesgo
  const s = BOARD.sync(m.stateDir, [{ tipo: 'sin-declarar', tarea: id, clave: 'sin-declarar:repo-a#3001', pedido: { repo: 'repo-a', numero: 3001 }, at: NOTA_AT + 60000 }], { now: NOTA_AT + 60000 });
  assert.strictEqual(s.code, 0, JSON.stringify(s));
  let p = await atada('con el aviso de la oficina');
  assert.deepStrictEqual(p.notas.map((x) => [x.autor, x.texto]), [['Mas-7', 'la ató a la historia 10.36'], ['oficina', 'entró #3001 sin declararla: cerrala o seguila']]);
  assert.strictEqual(BOARD.readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.id === id).estado, 'riesgo');
  // una nota, tomarla, otro aviso de la oficina y soltarla
  assert.strictEqual((await PD.run('pending.note', { id, session: 'Onega-8', text: 'queda abierta' }, { ...m, now: NOTA_AT + 120000 })).ok, true);
  await atada('con una nota');
  assert.strictEqual((await PD.run('pending.take', { id, session: 'Aimar-4', machine: 'macmini' }, m)).ok, true);
  await atada('tomada');
  BOARD.sync(m.stateDir, [{ tipo: 'abandonado', tarea: id, clave: 'abandonado:repo-a#3002', pedido: { repo: 'repo-a', numero: 3002 }, at: NOTA_AT + 180000 }], { now: NOTA_AT + 180000, complete: true });
  p = await atada('con el pedido abandonado');
  assert.strictEqual(p.notas[p.notas.length - 1].texto, `pedido abandonado a las ${new Date(NOTA_AT + 180000).toTimeString().slice(0, 5)}`);
  const suelta = await PD.run('pending.release', { id, session: 'Aimar-4', machine: 'macmini' }, m);
  assert.strictEqual(suelta.ok, true, JSON.stringify(suelta));
  await atada('soltada');
  // el detalle de una ficha llena se acorta por el final y la historia queda
  const llena = (await PD.run('pending.create', { kind: 'deuda', key: 'DEF-llena-atada', title: 'Llena', detail: 'enlazada a T-9 '.padEnd(1990, 'x'), story: '10.37' }, m)).value.id;
  BOARD.sync(m.stateDir, [{ tipo: 'sin-declarar', tarea: llena, clave: 'sin-declarar:repo-a#3003', pedido: { repo: 'repo-a', numero: 3003 }, at: NOTA_AT + 300000 }], { now: NOTA_AT + 300000 });
  const n = notaDe(m, llena);
  assert.ok(Array.from(n).length <= 2000, `${Array.from(n).length}`);
  assert.match(n, /^enlazada a T-9 x+… · \[nota \d\d\/\d\d \d\d:\d\d, oficina\] entró #3003 sin declararla: cerrala o seguila · historia 10\.37$/);
  assert.strictEqual((await PD.run('pending.list', {}, m)).value.find((x) => x.id === llena).story, '10.37');
});

test('T53 Pendientes_AtadaSigueAtada_ConElMismoAvisoRepetido @T-1633: el mismo «sin-declarar» que llega otra vez con otra clave (otra máquina recuerda otros pedidos de la ficha) no suma otro aviso ni acorta el detalle; un aviso de la oficina que ya está en la nota no se repite', async () => {
  const m = maquina();
  const BOARD = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const CORE = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board-core.js'));
  const id = (await PD.run('pending.create', { kind: 'deuda', key: 'DEF-vaiven', title: 'Vaivén', detail: 'enlazada a T-9 '.padEnd(1900, 'x'), story: '10.36' }, m)).value.id;
  const hechoDe = (clave, numero) => ({ tipo: 'sin-declarar', tarea: id, clave: `sin-declarar:${clave}`, pedido: { repo: 'repo-a', numero }, at: NOTA_AT + 60000 });
  assert.match(BOARD.sync(m.stateDir, [hechoDe('repo-a#3001,repo-a#3003', 3001)], { now: NOTA_AT + 60000 }).lines.join(' '), /moví 1 fila/);
  const una = notaDe(m, id);
  assert.match(una, /^enlazada a T-9 x+ · \[nota \d\d\/\d\d \d\d:\d\d, oficina\] entró #3001 sin declararla: cerrala o seguila · historia 10\.36$/);
  for (let i = 0; i < 30; i++) {
    const r = BOARD.sync(m.stateDir, [hechoDe(i % 2 ? 'repo-a#3001,repo-a#3003' : 'repo-a#3003', i % 2 ? 3001 : 3003)], { now: NOTA_AT + 120000 + i });
    assert.deepStrictEqual(r.lines, ['sin hechos nuevos'], `vuelta ${i}`);
  }
  assert.strictEqual(notaDe(m, id), una);
  const p = (await PD.run('pending.list', {}, m)).value.find((x) => x.id === id);
  assert.deepStrictEqual([p.story, p.notas.length], ['10.36', 1]);
  // el mismo aviso por otro camino (una fila sin su último hecho, como la que vuelve de una copia): no se repite
  const raw = { pendientes: [{ id: 'T-1', titulo: 'x', estado: 'curso', tema: 'pendiente/deuda', nota: una }] };
  const out = CORE.factsChange(raw, [hechoDe('repo-a#3001', 3001)].map((f) => ({ ...f, tarea: 'T-1' })), { now: NOTA_AT + 300000 });
  assert.deepStrictEqual([out.applied.length, raw.pendientes[0].estado, raw.pendientes[0].nota], [1, 'riesgo', una]);
});
