'use strict';
/*
 * pending-door.test.js — la puerta de los pendientes (T-596, scripts/lib/pending/pending.js) y su conector por defecto,
 * el tablero (site-connector.js). Cada caso usa su carpeta de estado y su casa temporales: ninguno toca el tablero real.
 *
 * T1 Pendientes_Argumentos_FueraDelContrato_Rechazados   T2 Pendientes_Tablero_CrearListarCerrar
 * T3 Pendientes_DondeViven_SoloElAreaPendingLosMueve     T4 Pendientes_ConectorFueraDelContrato_NoMedido
 * T5 Pendientes_Contrato_TresOperacionesYSuArea           T6 Pendientes_ElLugarLoPoneLaPuerta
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
  const h = await PD.run('pending.create', { kind: 'hallazgo-vigilante', key: 'vig:abc123', title: 'Un 500 en el portal' }, m);
  assert.strictEqual(h.value.created, true);
  // una fila de trabajo del tablero no es un pendiente
  const B = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  assert.strictEqual(B.add(m.stateDir, ['titulo=Trabajo común', 'estado=sin-empezar'], { home: m.home }).code, 0);

  const todos = await PD.run('pending.list', {}, m);
  assert.strictEqual(todos.ok, true);
  assert.deepStrictEqual(todos.value.map((p) => [p.kind, p.key, p.title, p.state]).sort(), [
    ['deuda', 'DEF-12', 'Falta la prueba del caso Windows', 'abierto'],
    ['hallazgo-vigilante', 'vig:abc123', 'Un 500 en el portal', 'abierto'],
  ]);
  assert.deepStrictEqual((await PD.run('pending.list', { kind: 'deuda' }, m)).value.map((p) => p.id), [a.value.id]);
  const fila = B.readBoardRaw(m.stateDir).raw.pendientes.find((r) => r.id === a.value.id);
  assert.strictEqual(fila.tema, 'pendiente/deuda');
  assert.strictEqual(fila.historia, '8.3');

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
  for (const perfil of [{}, { integrations: { platform: { default: 'github' } } }, { integrations: { platform: { default: 'github', workItems: 'clickup' } } }]) {
    const { env, home } = conPerfil(perfil);
    assert.deepStrictEqual(PD.where({ env, home }), { connector: 'site' }, JSON.stringify(perfil));
  }
  // la plataforma con su lugar: el conector, con el lugar del perfil
  const con = conPerfil({ integrations: { platform: { default: 'github', pending: 'gitlab', pending_place: { project: 'acme/pendientes' } } } });
  assert.deepStrictEqual(PD.where({ env: con.env, home: con.home }), { connector: 'gitlab', place: { project: 'acme/pendientes' } });
  // la plataforma sin el lugar: el tablero, con el aviso (nunca el .tycon/work-items.yaml de la carpeta)
  const sin = conPerfil({ integrations: { platform: { default: 'github', pending: 'gitlab' } } });
  const w0 = PD.where({ env: sin.env, home: sin.home });
  assert.strictEqual(w0.connector, 'site');
  assert.match(w0.aviso, /no dice dónde \(integrations\.platform\.pending_place\): van al tablero/);
  // un perfil roto, o con el lugar sin forma, no es «sin elegir»: no se escribe en ninguno
  for (const malo of ['{ esto no es json', { integrations: { platform: { pending: 'gitlab', pending_place: 'acme/pendientes' } } }, { integrations: { platform: { pending: 'gitlab', pending_place: { project: 7 } } } }]) {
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
  const m = conPerfil({ integrations: { platform: { default: 'github', pending: 'forja', pending_place: { repo: 'acme/pendientes' } } } });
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
