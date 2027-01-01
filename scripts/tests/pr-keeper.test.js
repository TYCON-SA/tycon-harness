'use strict';
require('../../skills/tycon-pipeline/scripts/tests/lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
// pr-keeper.test.js — el cuidador de pedidos (scripts/tools/pr-keeper.js), y cómo lo leen el aviso de arranque, el turno
// de la coordinadora y `coordination.js pr-wait`. Casas y árboles temporales; la lectura de la plataforma se inyecta, y la
// prueba de punta a punta usa el GitHub de juguete (scripts/tests/lib/fake-gh.js). Nunca la casa real ni pedidos reales.
// stable-data: cada fecha es «ahora» o «ahora menos N minutos», la misma cuenta que hace el cuidador con su reloj; el
// resultado no depende del día en que corre.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { deadPid } = require('./lib/dead-process.js');

const ROOT = path.resolve(__dirname, '..', '..');
const KEEPER = path.join(ROOT, 'scripts', 'tools', 'pr-keeper.js');
const FAKE_GH = path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-gh.js');
const K = require(KEEPER);
const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
// pr-wait lee de la casa el estado del cuidador de pedidos (si corre y qué pedidos vio): cada llamada de prueba lleva
// una casa propia y vacía, así el resultado no depende del cuidador de la máquina de quien la corre (T-957). La que
// necesita otra casa la pasa.
const prWait = (f, o = {}) => C.prWait(f, { home: fs.mkdtempSync(path.join(os.tmpdir(), 'prwait-casa-')), ...o });
const { stateDir } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const REPO = 'acme/harness';

/** Un mundo: casa temporal y árbol con un solo repo del arnés, en GitHub (los cuatro lugares lo nombran). */
function mundo() {
  const home = tmp('prk-home-');
  const tree = tmp('prk-tree-');
  fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify({ version: 1, ...Object.fromEntries(['public', 'profile', 'operations', 'maintainers'].map((k) => [k, { platform: 'github', org: 'acme', repo: 'harness' }])) }));
  return { home, tree };
}

/** Un pedido como lo deja la lista de la capa de plataforma. */
const pr = (n, o = {}) => ({ number: n, draft: false, autoComplete: false, inQueue: false, mergeState: 'clean', mergeStatus: 'CLEAN',
  ciState: 'SUCCESS', sourceBranch: `wt/${n}`, sourceCommit: 'a'.repeat(40), baseBranch: 'main', title: `pedido ${n}`, author: 'alguien', ...o });

/** La lectura de fondo de mentira: deja la foto que dejaría la de verdad. */
// `mios`: los números de los pedidos de la persona de esta máquina, que la lectura deja en own-prs.json (todos, si no
// se dice)
const conFoto = (w, prs, ok = true, mios = prs.map((p) => p.number)) => async () => {
  fs.mkdirSync(stateDir(w.home), { recursive: true });
  fs.writeFileSync(path.join(stateDir(w.home), 'stuck-prs-photo.json'), JSON.stringify({ at: new Date().toISOString(), repos: [REPO],
    lecturas: { [REPO]: ok ? { ok: true, value: prs } : { ok: false, reason: 'no_medido', detail: 'la red' } } }));
  fs.writeFileSync(path.join(stateDir(w.home), 'own-prs.json'), JSON.stringify({ at: new Date().toISOString(), fallos: [],
    lecturas: { [REPO]: { ok: true, value: mios.map((number) => ({ number })) } } }));
};
const sinLeer = async () => { throw new Error('no debía leer'); };
// las operaciones con que arregla, de mentira: por defecto, una plataforma que no las tiene (avisa sin arreglar)
const NO_SOPORTADO = async () => ({ ok: false, reason: 'no_soportado', detail: 'de prueba' });
const sinArreglos = { files: NO_SOPORTADO, update: NO_SOPORTADO, why: NO_SOPORTADO, rerun: NO_SOPORTADO };
// si la rama del pedido está en el clon de esta máquina lo averigua `pass` mirando la raíz de repos real (los registros de
// sesiones y un clon con el nombre del repo): sin decirlo, el resultado dependía de los repos de quien corre la prueba
// (T-961). Por defecto «no se sabe», como en una máquina sin ese clon; la prueba de la rama de otra máquina pasa el suyo.
// el cierre de las fichas de un pedido que entró va a la puerta de los pendientes de verdad: por defecto, uno que no cierra
// nada; las pruebas del cierre pasan el suyo
const pasar = (o) => K.pass({ ops: sinArreglos, enEstaMaquina: () => null, cerrarFichas: async () => [], ...o });

/** Un cuidador vivo en la casa: este mismo proceso, latiendo recién. */
function cuidadorVivo(w, extra = {}) {
  fs.mkdirSync(K.dirDe(w.home), { recursive: true });
  fs.writeFileSync(path.join(K.dirDe(w.home), 'keeper.json'), JSON.stringify({ pid: process.pid, interval: 540, beatAt: new Date().toISOString(), ...extra }));
}

test('PrKeeper_Pass_WritesOneStatePerOpenPr', async () => {
  const w = mundo();
  const r = await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(7), pr(8, { draft: true })]), readOne: sinLeer });
  assert.ok(r.ok, r.problems.join(' · '));
  assert.strictEqual(r.open, 2);
  const e = JSON.parse(fs.readFileSync(K.archivoDe(w.home, REPO, 7), 'utf8'));
  assert.strictEqual(e.state, 'open');
  assert.strictEqual(e.head, 'a'.repeat(40));
  assert.deepStrictEqual(e.causes, []);
});

test('PrKeeper_Notices_OncePerPrCauseAndHead', async () => {
  const w = mundo();
  const choca = [pr(7, { mergeState: 'conflict', ciState: 'FAILURE' })];
  const r1 = await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, choca), readOne: sinLeer });
  assert.strictEqual(r1.notices, 2);
  const lineas = K.takeNotices({ home: w.home });
  assert.strictEqual(lineas.length, 2, lineas.join('\n'));
  assert.match(lineas[0], /pedido 7 \(harness\) choca con su destino: traé main a su rama y resolvé el choque · wt\/7$/);
  assert.match(lineas[1], /pedido 7 \(harness\) tiene sus comprobaciones en rojo: mirá qué comprobación falló en su punta · wt\/7$/);
  // la misma causa con la misma punta no se repite
  const r2 = await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, choca), readOne: sinLeer });
  assert.strictEqual(r2.notices, 0);
  assert.deepStrictEqual(K.takeNotices({ home: w.home }), []);
  // con una punta nueva y la misma causa, es otra noticia
  const r3 = await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(7, { mergeState: 'conflict', sourceCommit: 'b'.repeat(40) })]), readOne: sinLeer });
  assert.strictEqual(r3.notices, 1);
});

test('PrKeeper_Notices_BehindAndCodeql', async () => {
  const w = mundo();
  await pasar({ home: w.home, tree: w.tree, readOne: sinLeer,
    refresh: conFoto(w, [pr(9, { mergeStatus: 'BEHIND', codeScanning: { estado: 'rojo', motivo: 'una alerta abierta' } })]) });
  const lineas = K.takeNotices({ home: w.home });
  assert.match(lineas[0], /pedido 9 \(harness\) le falta lo último de su destino: traé main a su rama · wt\/9$/);
  assert.match(lineas[1], /pedido 9 \(harness\) tiene su análisis de CodeQL en rojo \(una alerta abierta\)/);
});

test('PrKeeper_DraftOrBot_NoNotice', async () => {
  const w = mundo();
  const r = await pasar({ home: w.home, tree: w.tree, readOne: sinLeer, refresh: conFoto(w, [
    pr(10, { draft: true, mergeState: 'conflict' }), pr(11, { author: 'dependabot[bot]', ciState: 'FAILURE' })]) });
  assert.strictEqual(r.notices, 0);
});

test('PrKeeper_GonePr_ReadAndRecordedMerged', async () => {
  const w = mundo();
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(12)]), readOne: sinLeer });
  const leidos = [];
  const r = await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, []),
    readOne: async (repo, n) => { leidos.push(`${repo.org}/${repo.repo}#${n}`); return { ok: true, value: { state: 'merged', mergeCommit: 'c'.repeat(40) } }; } });
  assert.deepStrictEqual(leidos, ['acme/harness#12']);
  assert.strictEqual(r.closed, 1);
  const e = JSON.parse(fs.readFileSync(K.archivoDe(w.home, REPO, 12), 'utf8'));
  assert.strictEqual(e.state, 'merged');
  // la próxima vuelta no lo vuelve a leer
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, []), readOne: sinLeer });
});

test('T-1604 PrKeeper_MergedPr_ClosesItsItemsAndNoticesWhatFailed — al ver que entró, cierra sus fichas y avisa lo que no pudo', async () => {
  // 🔴 mutación: no llamar al cierre en la rama de un pedido que entró (las fichas quedan abiertas sin aviso), o no
  //    avisar a la coordinadora los renglones que devuelve.
  const w = mundo();
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(14), pr(15)]), readOne: sinLeer });
  const pedidos = [];
  const valor = (n) => ({ state: n === 14 ? 'merged' : 'closed', mergeCommit: n === 14 ? 'c'.repeat(40) : null, commitMessages: n === 14 ? ['fix: x\n\nCierra: T-5'] : null });
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, []), readOne: async (repo, n) => ({ ok: true, value: valor(n) }),
    cerrarFichas: async ({ number, valor: v }) => { pedidos.push([number, v.commitMessages]); return ['T-5: no la cerré (rechazado: la puerta no contestó)']; } });
  assert.deepStrictEqual(pedidos, [[14, ['fix: x\n\nCierra: T-5']]], 'cierra sólo el que entró, con los mensajes que dio la plataforma');
  const lineas = K.takeNotices({ home: w.home });
  assert.deepStrictEqual(lineas, ['pedido 14 (harness) entró, y sus fichas: T-5: no la cerré (rechazado: la puerta no contestó)']);
  assert.strictEqual(JSON.parse(fs.readFileSync(K.archivoDe(w.home, REPO, 14), 'utf8')).state, 'merged');
});

test('T-1604 PrKeeper_MergedPr_MessagesNull_RetriesTwoPassesThenCloses — sin los mensajes de sus commits, lo relee y recién a la tercera avisa', async () => {
  // 🔴 mutación: anotarlo entrado en la primera vuelta sin los mensajes (un corte de la plataforma deja sus fichas sin
  //    cerrar para siempre), o reintentar sin tope.
  const w = mundo();
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(17)]), readOne: sinLeer });
  const llamadas = [];
  const vuelta = () => pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, []), readOne: async () => ({ ok: true, value: { state: 'merged', mergeCommit: 'c'.repeat(40), commitMessages: null } }),
    cerrarFichas: async ({ number }) => { llamadas.push(number); return ['no pude leer qué fichas declara']; } });
  for (const n of [1, 2]) {
    const r = await vuelta();
    assert.strictEqual(r.closed, 0, `vuelta ${n}: sigue esperando los mensajes`);
    assert.strictEqual(JSON.parse(fs.readFileSync(K.archivoDe(w.home, REPO, 17), 'utf8')).state, 'open');
  }
  assert.deepStrictEqual(llamadas, []);
  const r3 = await vuelta();
  assert.strictEqual(r3.closed, 1);
  assert.deepStrictEqual(llamadas, [17]);
  assert.deepStrictEqual(K.takeNotices({ home: w.home }), ['pedido 17 (harness) entró, y sus fichas: no pude leer qué fichas declara']);
});

test('T-1604 PrKeeper_MergedPr_CloseCrashes_NoticesAndStillRecordsMerged — si el cierre se cae, lo avisa y el pedido queda anotado', async () => {
  // 🔴 mutación: dejar que el error del cierre corte la vuelta (el pedido no se anota y la falla no se avisa).
  const w = mundo();
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(16)]), readOne: sinLeer });
  const r = await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, []), readOne: async () => ({ ok: true, value: { state: 'merged', mergeCommit: 'c'.repeat(40), commitMessages: [] } }),
    cerrarFichas: async () => { throw new Error('se rompió la puerta'); } });
  assert.strictEqual(r.closed, 1);
  const [linea] = K.takeNotices({ home: w.home });
  assert.match(linea, /^pedido 16 \(harness\) entró, y sus fichas: el cierre de sus fichas se cayó \(se rompió la puerta\): cerralas con pending\.js close$/);
});

test('T-1604 CerrarFichasDelPedido_AvisaLoQueNoCerroYCallaLoYaCerrado — una ya cerrada no es una falla; sin mensajes, lo dice', async () => {
  // 🔴 mutación: avisar también la que ya estaba cerrada (el latido o una persona la cerró antes: ruido en cada pedido),
  //    o tomar «la plataforma no dio los mensajes» como «no declara nada» y callar.
  const casa = tmp('prk-fichas-');
  const cerradas = [];
  const run = async (op, a) => {
    assert.strictEqual(op, 'pending.close');
    cerradas.push(a.id);
    if (a.id === 'T-5') return { ok: true, value: { id: a.id } };
    if (a.id === 'T-6') return { ok: false, reason: 'no_encontrado', detail: 'el pendiente T-6 ya está cerrado en el tablero' };
    // una ficha del tablero que no anotó la puerta, ya hecha: también está cerrada
    if (a.id === 'T-8') return { ok: false, reason: 'no_encontrado', detail: 'T-8 está en el tablero y ya está hecha; además no es un pendiente de la puerta (no la anotó pending.js)' };
    return { ok: false, reason: 'rechazado', detail: 'la ficha cambió en el medio' };
  };
  const lineas = await K.cerrarFichasDelPedido({ home: casa, number: 21, run,
    valor: { state: 'merged', mergeCommit: 'd'.repeat(40), commitMessages: ['fix: uno\n\nCierra: T-5, T-6, T-8', 'fix: dos\n\nCierra: T-7'] } });
  assert.deepStrictEqual(cerradas, ['T-5', 'T-6', 'T-8', 'T-7']);
  assert.deepStrictEqual(lineas, ['T-7: no la cerré (rechazado: la ficha cambió en el medio)']);
  const sin = await K.cerrarFichasDelPedido({ home: casa, number: 22, run, valor: { state: 'merged', mergeCommit: null, commitMessages: null } });
  assert.strictEqual(sin.length, 1);
  assert.match(sin[0], /no pude leer qué fichas declara con «Cierra:»/);
  assert.deepStrictEqual(cerradas, ['T-5', 'T-6', 'T-8', 'T-7'], 'sin mensajes no intenta cerrar nada');
});

test('T-1604 CerrarFichasDelPedido_AvisaLasNombradasSinCierra — las abiertas que el título o los commits nombran y no declara se avisan', async () => {
  // 🔴 mutación: no mirar el título ni los commits (el pedido que nombró fichas en su título sin «Cierra:» las deja
  //    abiertas sin aviso), o avisar también las declaradas o las ya cerradas.
  const casa = tmp('prk-nombradas-');
  const ops = [];
  const run = async (op, a) => {
    ops.push(op === 'pending.close' ? `close ${a.id}` : op);
    if (op === 'pending.list') return { ok: true, value: [{ id: 'T-1416', state: 'abierto' }, { id: 'T-1418', state: 'abierto' }, { id: 'T-9', state: 'abierto' }] };
    return { ok: true, value: { id: a.id } };
  };
  const lineas = await K.cerrarFichasDelPedido({ home: casa, number: 2991, run,
    valor: { state: 'merged', mergeCommit: 'e'.repeat(40), title: 'fix(informes): T-1416, T-1418 y T-1419', commitMessages: ['fix: la tabla de T-1416\n\nCierra: T-9'] } });
  assert.deepStrictEqual(ops, ['close T-9', 'pending.list'], 'cierra la declarada y lee la lista una vez');
  assert.deepStrictEqual(lineas, ['nombra T-1416, T-1418 sin «Cierra:» y siguen abiertas: si las resolvió, cerralas con pending.js close; si no, no hace falta nada'],
    'T-1419 ya no está abierta y T-9 se declaró: no se avisan');
  // sin poder leer la lista, las nombra igual y lo dice
  const sinLista = await K.cerrarFichasDelPedido({ home: casa, number: 2992, run: async () => ({ ok: false, reason: 'no_medido', detail: 'sin red' }),
    valor: { state: 'merged', mergeCommit: 'e'.repeat(40), title: 'fix: T-77', commitMessages: ['fix: x'] } });
  assert.deepStrictEqual(sinLista, ['nombra T-77 sin «Cierra:», y no pude ver si siguen abiertas (sin red): si las resolvió, cerralas con pending.js close']);
});

test('PrKeeper_GonePr_ReadFails_StaysOpenAndSaysSo', async () => {
  const w = mundo();
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(13)]), readOne: sinLeer });
  const r = await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, []), readOne: async () => ({ ok: false, reason: 'red', detail: 'sin red' }) });
  assert.strictEqual(r.ok, false);
  assert.match(r.problems.join(' · '), /pedido 13 \(harness\): no pude leer si entró \(sin red\)/);
  assert.strictEqual(JSON.parse(fs.readFileSync(K.archivoDe(w.home, REPO, 13), 'utf8')).state, 'open');
});

test('PrKeeper_FailedRead_NoMeasureNoChange', async () => {
  const w = mundo();
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(14)]), readOne: sinLeer });
  const r = await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [], false), readOne: sinLeer });
  assert.strictEqual(r.ok, false);
  assert.match(r.problems[0], /harness: la red/);
  assert.strictEqual(JSON.parse(fs.readFileSync(K.archivoDe(w.home, REPO, 14), 'utf8')).state, 'open');
});

test('PrKeeper_Alive_NeedsLiveProcessAndRecentBeat', () => {
  const w = mundo();
  assert.strictEqual(K.alive({ home: w.home }), null);
  cuidadorVivo(w);
  assert.strictEqual(K.alive({ home: w.home }).pid, process.pid);
  assert.strictEqual(K.alive({ home: w.home, vivo: () => false }), null, 'proceso muerto');
  cuidadorVivo(w, { beatAt: new Date(Date.now() - 30 * 60000).toISOString() });
  assert.strictEqual(K.alive({ home: w.home }), null, 'latido de hace 30 min con vueltas de 9');
});

test('PrKeeper_PrState_OnlyFromALiveKeeperThatSawItRecently', async () => {
  const w = mundo();
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(15)]), readOne: sinLeer });
  assert.strictEqual(K.prState({ home: w.home, repo: REPO, number: 15 }), null, 'sin cuidador vivo');
  cuidadorVivo(w);
  assert.strictEqual(K.prState({ home: w.home, repo: REPO, number: 15 }).state, 'open');
  assert.strictEqual(K.prState({ home: w.home, repo: REPO, number: 99 }), null, 'uno que no mira');
  assert.strictEqual(K.prState({ home: w.home, repo: REPO, number: 15, now: Date.now() + 40 * 60000, vivo: () => true }), null, 'visto hace demasiado');
});

test('PrKeeper_Run_OnePerMachine', async () => {
  const w = mundo();
  // el puesto lo tiene otro proceso vivo: aunque todavía no haya latido, no se lanza otro
  assert.strictEqual(K.reserve({ home: w.home, pid: process.ppid }), true);
  const r = await K.run({ home: w.home, maquina: () => ({ otra: false }), vuelta: async () => { throw new Error('no debía dar vueltas'); }, coordinadora: () => true, vueltas: 1 });
  assert.match(r.text, new RegExp(`ya hay un cuidador en esta máquina \\(proceso ${process.ppid}\\)`));
});

test('PrKeeper_Reserve_IsAtomicAndTakesOverADeadOne', () => {
  const w = mundo();
  assert.strictEqual(K.reserve({ home: w.home, pid: process.pid }), true, 'el primero lo toma');
  assert.strictEqual(K.reserve({ home: w.home, pid: process.ppid }), false, 'el segundo, con el primero vivo, no');
  assert.strictEqual(K.reserve({ home: w.home, pid: process.ppid, vivo: () => false }), true, 'el del puesto murió: lo toma');
  assert.strictEqual(K.reserve({ home: w.home, pid: process.pid }), false, 'y ya es del segundo');
});

test('PrKeeper_StaleRefresh_IsAFailedReadNotACurrentOne', async () => {
  const w = mundo();
  // una foto vieja con el pedido 7 abierto, y una lectura que no deja foto nueva: no se procesa como de ahora
  fs.mkdirSync(stateDir(w.home), { recursive: true });
  fs.writeFileSync(path.join(stateDir(w.home), 'stuck-prs-photo.json'), JSON.stringify({ at: new Date(Date.now() - 20 * 60000).toISOString(), repos: [REPO],
    lecturas: { [REPO]: { ok: true, value: [pr(7, { mergeState: 'conflict' })] } } }));
  for (const refresh of [async () => {}, async () => { throw new Error('GitHub no contesta'); }]) {
    const r = await pasar({ home: w.home, tree: w.tree, refresh, readOne: sinLeer });
    assert.strictEqual(r.ok, false);
    assert.match(r.problems.join(' · '), /la lectura de esta vuelta no se hizo/);
    assert.strictEqual(r.open, 0);
    assert.ok(!fs.existsSync(K.archivoDe(w.home, REPO, 7)), 'no lo da por visto ahora');
  }
  // un aviso por cada falla distinta (la segunda dice además por qué se cayó), y la misma no se repite
  const avisos = K.takeNotices({ home: w.home });
  assert.strictEqual(avisos.length, 2, avisos.join('\n'));
  for (const a of avisos) assert.match(a, /el cuidador de pedidos no pudo leer: .*la lectura de esta vuelta no se hizo/);
  assert.match(avisos[1], /la lectura se cayó \(GitHub no contesta\)/);
  await pasar({ home: w.home, tree: w.tree, refresh: async () => {}, readOne: sinLeer });
  assert.strictEqual(K.takeNotices({ home: w.home }).length, 1, 'vuelve la primera falla después de otra distinta: es otra noticia');
});

test('PrKeeper_Notices_NeverDroppedOverTwenty', async () => {
  const w = mundo();
  const muchos = Array.from({ length: 25 }, (_, i) => pr(100 + i, { mergeState: 'conflict' }));
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, muchos), readOne: sinLeer });
  const primero = K.takeNotices({ home: w.home });
  assert.strictEqual(primero.length, 21, primero.join('\n'));
  assert.match(primero[20], /\(\+5 avisos más del cuidador: salen en el próximo turno\)/);
  const segundo = K.takeNotices({ home: w.home });
  assert.strictEqual(segundo.length, 5, segundo.join('\n'));
  assert.deepStrictEqual(K.takeNotices({ home: w.home }), []);
});

test('PrKeeper_RepoWithoutReading_SaysSo', async () => {
  const w = mundo();
  const sinRepo = async () => { fs.mkdirSync(stateDir(w.home), { recursive: true }); fs.writeFileSync(path.join(stateDir(w.home), 'stuck-prs-photo.json'), JSON.stringify({ at: new Date().toISOString(), repos: [], lecturas: {} })); };
  const r1 = await pasar({ home: w.home, tree: w.tree, refresh: sinRepo, readOne: sinLeer });
  assert.strictEqual(r1.ok, false);
  assert.match(r1.problems.join(' · '), /harness: la lectura no lo trae/);
  const noSoportado = async () => { fs.writeFileSync(path.join(stateDir(w.home), 'stuck-prs-photo.json'), JSON.stringify({ at: new Date().toISOString(), repos: [REPO], lecturas: { [REPO]: { ok: false, reason: 'no_soportado', detail: 'x' } } })); };
  const r2 = await pasar({ home: w.home, tree: w.tree, refresh: noSoportado, readOne: sinLeer });
  assert.match(r2.problems.join(' · '), /harness: su plataforma no lista pedidos, no lo miro/);
  // una lectura del repo que quedó en la foto aunque la foto ya no lo declara: no se toma
  const residual = async () => { fs.writeFileSync(path.join(stateDir(w.home), 'stuck-prs-photo.json'), JSON.stringify({ at: new Date().toISOString(), repos: [], lecturas: { [REPO]: { ok: true, value: [pr(30)] } } })); };
  const r3 = await pasar({ home: w.home, tree: w.tree, refresh: residual, readOne: sinLeer });
  assert.match(r3.problems.join(' · '), /harness: la lectura no lo trae/);
  assert.strictEqual(r3.open, 0);
});

test('PrKeeper_PhotoFromJustBeforeThePass_IsNotCurrent', async () => {
  const w = mundo();
  // la foto anterior es de medio segundo antes de la vuelta, y la lectura de esta vuelta no deja otra
  fs.mkdirSync(stateDir(w.home), { recursive: true });
  fs.writeFileSync(path.join(stateDir(w.home), 'stuck-prs-photo.json'), JSON.stringify({ at: new Date(Date.now() - 500).toISOString(), repos: [REPO],
    lecturas: { [REPO]: { ok: true, value: [pr(31)] } } }));
  const r = await pasar({ home: w.home, tree: w.tree, refresh: async () => {}, readOne: sinLeer });
  assert.strictEqual(r.ok, false);
  assert.match(r.problems.join(' · '), /la lectura de esta vuelta no se hizo/);
  assert.strictEqual(r.open, 0);
});

test('PrKeeper_GonePrs_AtMostTenReadsPerPass', async () => {
  const w = mundo();
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, Array.from({ length: 15 }, (_, i) => pr(200 + i))), readOne: sinLeer });
  let leidos = 0;
  const entro = async () => { leidos += 1; return { ok: true, value: { state: 'merged' } }; };
  const r1 = await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, []), readOne: entro });
  assert.strictEqual(leidos, 10, 'tope de lecturas por vuelta');
  assert.strictEqual(r1.closed, 10);
  assert.ok(r1.ok, 'los que no se leyeron esperan la próxima vuelta: no es una falla');
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, []), readOne: entro });
  assert.strictEqual(leidos, 15, 'la vuelta siguiente lee el resto');
});

test('PrKeeper_Notices_DeletedOnlyAfterDelivery', async () => {
  const w = mundo();
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(32, { mergeState: 'conflict' })]), readOne: sinLeer });
  const { lines, ack } = K.peekNotices({ home: w.home });
  assert.strictEqual(lines.length, 1);
  // un turno que se corta después de leerlos y antes de confirmar: siguen ahí
  assert.strictEqual(K.peekNotices({ home: w.home }).lines.length, 1);
  ack();
  assert.strictEqual(K.peekNotices({ home: w.home }).lines.length, 0);
});

test('PrKeeper_Run_EndsAfterThreePassesWithoutCoordinator', async () => {
  const w = mundo();
  let n = 0;
  const r = await K.run({ home: w.home, maquina: () => ({ otra: false }), intervalo: 1, sleep: async () => {}, coordinadora: () => false,
    vuelta: async () => { n += 1; return { ok: true, problems: [], open: 0, notices: 0 }; } });
  assert.strictEqual(n, 3);
  assert.match(r.text, /sin coordinadora confirmada en 3 vueltas seguidas/);
  assert.strictEqual(K.alive({ home: w.home }), null, 'al terminar suelta su latido');
});

// 🔴 Falla con (T-831): el freno de firmas frena con el cuidador vivo, y la coordinadora lo paraba y lo relanzaba en cada
// firma. Ahora el freno le pide una pausa y el cuidador saltea sus vueltas mientras dura; y mientras corre una vuelta,
// lo dice, para que el freno espere.
test('T-831 PrKeeper_Run_PausaDeLaFirma_SalteaLaVuelta @T-831', async () => {
  const PAUSA = require(path.join(ROOT, 'scripts', 'lib', 'pr-keeper-pause.js'));
  const w = mundo();
  let n = 0;
  let enLaVuelta = null;
  const vuelta = async () => { n += 1; enLaVuelta = PAUSA.enVuelta({ home: w.home }); return { ok: true, problems: [], open: 0, notices: 0 }; };
  const correr = () => K.run({ home: w.home, maquina: () => ({ otra: false }), intervalo: 1, sleep: async () => {}, coordinadora: () => true, vuelta, vueltas: 1 });
  await correr();
  assert.deepStrictEqual([n, enLaVuelta], [1, true], 'sin pausa da la vuelta, y mientras corre se la ve en curso');
  assert.strictEqual(PAUSA.enVuelta({ home: w.home }), false, 'al terminar la vuelta lo borra');
  PAUSA.pedir({ home: w.home });
  // entre las dos vueltas pausadas, el estado dice por qué no dio la vuelta
  let visto = '';
  await K.run({ home: w.home, maquina: () => ({ otra: false }), intervalo: 1, coordinadora: () => true, vuelta, vueltas: 2, sleep: async () => { visto = K.statusText(K.status({ home: w.home })); } });
  assert.strictEqual(n, 1, 'con la pausa vigente no da la vuelta');
  assert.match(visto, /vuelta salteada a las .*: pausado mientras el dueño firma/, visto);
  assert.strictEqual(PAUSA.enVuelta({ home: w.home }), false);
  // vencida, sigue solo
  PAUSA.pedir({ home: w.home, now: Date.now() - PAUSA.PAUSA_MS - 1000 });
  await correr();
  assert.strictEqual(n, 2, 'con la pausa vencida vuelve a dar vueltas');
  // una anotación de un proceso muerto no cuenta como vuelta en curso
  fs.writeFileSync(PAUSA.vueltaDe(w.home), JSON.stringify({ pid: 1, at: new Date().toISOString() }));
  assert.strictEqual(PAUSA.enVuelta({ home: w.home, vivo: () => false }), false);
  fs.writeFileSync(PAUSA.vueltaDe(w.home), '{roto');
  assert.strictEqual(PAUSA.enVuelta({ home: w.home }), true, 'ilegible, en duda: en curso');
});

test('PrKeeper_PrWait_UsesTheKeeperAndNeverTheNetwork', async () => {
  const vistos = ['open', 'merged'];
  const r = await prWait({ rest: [], repo: REPO, number: '15', interval: '1' }, {
    cuidador: () => ({ state: vistos.shift() }), leer: async () => { throw new Error('no debía leer'); },
    codeChanged: () => false, sleep: async () => {} });
  assert.deepStrictEqual(r, { code: 0, text: 'merged' });
});

test('PrKeeper_PrWait_WithoutKeeper_ReadsAsBefore', async () => {
  let lecturas = 0;
  const r = await prWait({ rest: [], repo: REPO, number: '15', interval: '1' }, {
    cuidador: () => null, leer: async () => { lecturas += 1; return { ok: true, value: { state: 'closed' } }; },
    codeChanged: () => false, sleep: async () => {} });
  assert.deepStrictEqual(r, { code: 0, text: 'closed' });
  assert.strictEqual(lecturas, 1);
});

test('T957 PrKeeper_PrWait_ReadsTheKeeperOfItsOwnHome (T-957) — la espera toma la lectura del cuidador de la casa que recibe, no la de la máquina', async () => {
  // 🔴 rojo si: prWait recibe una casa pero consulta al cuidador de la casa real; con uno vivo en la máquina, la espera
  //    toma su lectura (o la ignora) según la máquina de quien la corre
  const w = mundo();
  const dir = path.join(stateDir(w.home), 'pr-keeper');
  fs.mkdirSync(path.join(dir, 'prs'), { recursive: true });
  const ahora = new Date().toISOString();
  fs.writeFileSync(path.join(dir, 'keeper.json'), JSON.stringify({ pid: process.pid, interval: 3600, beatAt: ahora }));
  fs.writeFileSync(path.join(dir, 'prs', `${encodeURIComponent(REPO)}#21.json`), JSON.stringify({ state: 'merged', seenAt: ahora, closedAt: ahora }));
  const r = await C.prWait({ rest: [], repo: REPO, number: '21', interval: '1' }, {
    home: w.home, tree: w.tree, leer: async () => { throw new Error('con el cuidador vivo en su casa no lee'); }, codeChanged: () => false, sleep: async () => {} });
  assert.deepStrictEqual(r, { code: 0, text: 'merged' });
});

test('PrKeeper_CoordinatorTurn_NoticesOnceAndLaunchCommand', async () => {
  const w = mundo();
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(16, { mergeState: 'conflict' })]), readOne: sinLeer });
  const problemas = [];
  const l1 = C.keeperLines({ home: w.home, arnes: w.tree, keeperMachine: () => ({ otra: false }) }, problemas);
  assert.deepStrictEqual(problemas, []);
  assert.match(l1[0], /^Coordinación: pedido 16 \(harness\) choca con su destino/);
  assert.match(l1[1], /^Coordinación: el cuidador de pedidos no corre: lanzalo de fondo con node ".*pr-keeper\.js" run$/);
  cuidadorVivo(w);
  // el aviso vigente sigue en los renglones: decirlo una vez a cada coordinadora lo cuida su turno (T-1402)
  assert.deepStrictEqual(C.keeperLines({ home: w.home, arnes: w.tree }, problemas), [l1[0]], 'el cuidador corre: sin la línea de lanzarlo');
  assert.deepStrictEqual(K.peekNotices({ home: w.home }).lines, [], 'entregado: ya no espera en notices/');
  // el choque se fue: el aviso deja de ser vigente
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(16)]), readOne: sinLeer });
  assert.deepStrictEqual(K.currentNotices({ home: w.home }), []);
  assert.deepStrictEqual(C.keeperLines({ home: w.home, arnes: w.tree }, problemas), []);
});

test('PrKeeper_RequeueRule_NeverForAPrThatNeverAskedToEnter', () => {
  // el re-encolado que conserva el cuidador (decisión del 30/11): sólo uno que ya pidió entrar
  const SPN = require(path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js'));
  const repos = [{ platform: 'github', org: 'acme', repo: 'harness' }];
  const listo = { reviewDecision: 'APPROVED', mergeStatus: 'CLEAN', ciState: 'SUCCESS', nodeId: 'PR_x', headCommittedAt: '2026-11-30T10:00:00Z',
    constancia: { estado: 'no-hace-falta', punta: 'a'.repeat(40) } };
  // el autor de `pr` es `alguien`: para re-encolar tiene que figurar en el equipo (T-529)
  // y main sin hallazgos de calidad abiertos (T-1002)
  const equipo = { equipo: { cuentas: ['alguien'] }, calidad: { [REPO]: { ok: true, value: [] } } };
  const nunca = SPN.paraReencolar(repos, { [REPO]: { ok: true, value: [pr(17, { ...listo, lastQueueDrop: null, autoComplete: false })] } }, {}, Date.now(), equipo);
  assert.deepStrictEqual(nunca.encolar, [], 'nunca pidió entrar: no se encola');
  const pidio = SPN.paraReencolar(repos, { [REPO]: { ok: true, value: [pr(18, { ...listo, autoComplete: true, autoMergeSince: '2026-11-30T09:00:00Z' })] } }, {}, Date.now(), equipo);
  assert.deepStrictEqual(pidio.encolar.map((e) => e.number), [18], 'tenía auto-merge antes del empuje: vuelve');
});

test('PrKeeper_Once_EndToEnd_WithToyGithub', () => {
  const w = mundo();
  const gh = path.join(tmp('prk-gh-'), 'estado.json');
  fs.writeFileSync(gh, JSON.stringify({ pulls: { [REPO]: [{ number: 21, state: 'open', title: 'choca', head: { ref: 'wt/21', sha: 'd'.repeat(40) },
    base: { repo: { full_name: REPO } }, user: { login: 'alguien', type: 'User' }, mergeable: false, mergeable_state: 'dirty', created_at: '2026-11-30T10:00:00Z' }] } }));
  const env = { PATH: process.env.PATH, HOME: w.home, USERPROFILE: w.home, TYCON_TREE: w.tree, TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: gh, TYCON_PROFILE: '0',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  const r = spawnSync(process.execPath, [KEEPER, 'once'], { env, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /1 abiertos, 0 cerrados, 1 avisos nuevos/, r.stdout);
  const e = JSON.parse(fs.readFileSync(K.archivoDe(w.home, REPO, 21), 'utf8'));
  assert.deepStrictEqual(e.causes, ['conflict']);
});

test('PrKeeper_StartupNotice_UsesTheKeeperPhotoWithoutNetwork', () => {
  const w = mundo();
  cuidadorVivo(w);
  const hace15 = new Date(Date.now() - 15 * 60000).toISOString();
  fs.writeFileSync(path.join(stateDir(w.home), 'stuck-prs-photo.json'), JSON.stringify({ at: hace15, repos: [REPO], lecturas: { [REPO]: { ok: true, value: [] } } }));
  for (const f of ['outside-contributions.json', 'main-security-alerts.json']) {
    fs.writeFileSync(path.join(stateDir(w.home), f), JSON.stringify(f.startsWith('outside')
      ? { at: new Date().toISOString(), repo: REPO, medicion: { ok: true, prs: [], issues: [], capped: false } } : { at: new Date().toISOString(), lecturas: {} }));
  }
  const cwd = tmp('prk-repo-');
  spawnSync('git', ['init', '-q', cwd]);
  spawnSync('git', ['-C', cwd, 'remote', 'add', 'origin', 'https://github.com/acme/harness.git']);
  // un gh que falla si lo llaman: el arranque no tiene que salir a la red
  const gh = path.join(tmp('prk-gh-'), 'estado.json');
  fs.writeFileSync(gh, JSON.stringify({ fail: { 'POST graphql': { status: 500, message: 'no debía salir a la red' } } }));
  const env = { PATH: process.env.PATH, HOME: w.home, USERPROFILE: w.home, TYCON_TREE: w.tree, TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: gh, TYCON_PROFILE: '0',
    TYCON_HARNESS_IDENTITIES: 'https://github.com/acme/harness', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js')], { input: JSON.stringify({ source: 'startup', cwd }), env, encoding: 'utf8', timeout: 30000 });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /pedidos trabados: con la lectura del cuidador de hace 15 min/, r.stdout);
  assert.doesNotMatch(r.stdout, /no medido/, r.stdout);
  assert.ok(!fs.existsSync(path.join(stateDir(w.home), 'stuck-prs-refresh.lock')), 'no lanza la lectura de fondo');
});

// ── fase 2: lo que arregla solo ──

/** Operaciones de mentira que anotan cada llamada; `x` reemplaza la respuesta de cada una. */
function opsDePrueba(x = {}) {
  const llamadas = [];
  const op = (n, porDefecto) => async (repo, args) => { llamadas.push(`${n} ${JSON.stringify(args)}`); return x[n] || porDefecto; };
  return { llamadas, ops: {
    files: op('files', { ok: true, value: ['scripts/a.js'] }),
    update: op('update', { ok: true, value: { updated: true } }),
    why: op('why', { ok: true, value: { kind: 'azar', text: 'ningún trabajo en rojo dice por qué (Node 24 · checks)', jobs: [], runs: [11] } }),
    rerun: op('rerun', { ok: true, value: { rerun: [11] } }),
  } };
}

test('PrKeeper_Behind_BringsTheTargetOncePerHead', async () => {
  const w = mundo();
  const { llamadas, ops } = opsDePrueba();
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(40, { mergeStatus: 'BEHIND' })]), readOne: sinLeer });
  assert.deepStrictEqual(llamadas, ['files {"number":40}', `update {"number":40,"expectedHead":"${'a'.repeat(40)}"}`]);
  assert.match(K.takeNotices({ home: w.home })[0], /pedido 40 \(harness\) le faltaba lo último de su destino: lo traje a su rama \(lo hizo el cuidador/);
  // la misma punta otra vez (antes de que la plataforma la mueva): no se repite
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(40, { mergeStatus: 'BEHIND' })]), readOne: sinLeer });
  assert.strictEqual(llamadas.filter((l) => l.startsWith('update')).length, 1);
});

test('PrKeeper_Behind_WithAControlRecord_OnlyNotices', async () => {
  const w = mundo();
  const { llamadas, ops } = opsDePrueba({ files: { ok: true, value: ['.github/control-changes/2026-11-30-x.json', 'scripts/a.js'] } });
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(41, { mergeStatus: 'BEHIND' })]), readOne: sinLeer });
  assert.ok(!llamadas.some((l) => l.startsWith('update')), 'con constancia no trae main');
  assert.match(K.takeNotices({ home: w.home })[0], /pedido 41 \(harness\) le falta lo último de su destino y lleva constancia: traer main pide volver a firmar\. .*run-base-controls\.sh pending/);
});

test('PrKeeper_Behind_FilesUnreadable_DoesNotBringIt', async () => {
  const w = mundo();
  const { llamadas, ops } = opsDePrueba({ files: { ok: false, reason: 'red', detail: 'sin red' } });
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(42, { mergeStatus: 'BEHIND' })]), readOne: sinLeer });
  assert.ok(!llamadas.some((l) => l.startsWith('update')), 'sin saber si lleva constancia, no lo trae');
  assert.match(K.takeNotices({ home: w.home })[0], /no lo traigo solo porque no pude ver si lleva constancia \(sin red\)/);
});

// 🔴 mutación: el cuidador que no mira el título le trae main solo a un pedido que alguien retiene, y corre su CI de nuevo.
test('PrKeeper_HeldByTitle_NeverBringsMain @T-2749 — con «No encolar» al principio del título no se le trae main, atrasado ni antes de relanzar; su choque y su rojo se avisan igual', async () => {
  const title = 'No encolar: espera la medición';
  const w = mundo();
  const a = opsDePrueba();
  await pasar({ home: w.home, tree: w.tree, ops: a.ops, refresh: conFoto(w, [pr(46, { mergeStatus: 'BEHIND', title })]), readOne: sinLeer });
  assert.deepStrictEqual(a.llamadas, [], 'atrasado: no lo toca');
  assert.deepStrictEqual(K.takeNotices({ home: w.home }), [], 'ni pide traerle main');
  // al soltarlo, con la misma punta, lo trae y lo dice
  await pasar({ home: w.home, tree: w.tree, ops: a.ops, refresh: conFoto(w, [pr(46, { mergeStatus: 'BEHIND' })]), readOne: sinLeer });
  assert.strictEqual(a.llamadas.filter((l) => l.startsWith('update')).length, 1);
  assert.match(K.takeNotices({ home: w.home })[0], /pedido 46 .*lo traje a su rama/);
  // un rojo que la CI no explica: relanza sin traerle main antes
  const w2 = mundo();
  const b = opsDePrueba();
  await pasar({ home: w2.home, tree: w2.tree, ops: b.ops, refresh: conFoto(w2, [pr(47, { ciState: 'FAILURE', title })]), readOne: sinLeer });
  assert.deepStrictEqual(b.llamadas.map((l) => l.split(' ')[0]), ['why', 'rerun']);
  assert.match(K.takeNotices({ home: w2.home })[0], /pedido 47 .*relancé lo que falló/);
  // el rojo del pedido, el choque y el análisis, como siempre
  const w3 = mundo();
  const c = opsDePrueba({ why: { ok: true, value: { kind: 'suites', text: 'en rojo: x.test.js', jobs: [] } } });
  await pasar({ home: w3.home, tree: w3.tree, ops: c.ops, readOne: sinLeer,
    refresh: conFoto(w3, [pr(48, { ciState: 'FAILURE', mergeState: 'conflict', codeScanning: { estado: 'rojo', motivo: 'una alerta' }, title })]) });
  const lineas = K.takeNotices({ home: w3.home }).join('\n');
  for (const dice of [/pedido 48 .*choca con su destino/, /pedido 48 .*rojo del pedido: en rojo: x\.test\.js/, /pedido 48 .*CodeQL en rojo/]) assert.match(lineas, dice);
  // sin poder leer el título no se sabe si está retenido: no se trae, y se dice
  const w4 = mundo();
  const d = opsDePrueba();
  await pasar({ home: w4.home, tree: w4.tree, ops: d.ops, refresh: conFoto(w4, [pr(49, { mergeStatus: 'BEHIND', title: '' })]), readOne: sinLeer });
  assert.ok(!d.llamadas.some((l) => l.startsWith('update')), d.llamadas.join('\n'));
  assert.match(K.takeNotices({ home: w4.home })[0], /pedido 49 .*no lo traigo solo porque no pude leer su título/);
});

// lo que contesta GitHub al traer main a una rama que ya lo tiene (historia 10.9: antes de relanzar, el cuidador lo intenta)
const YA_AL_DIA = { ok: false, reason: 'rechazado', detail: 'gh: There are no new commits on the base branch. (HTTP 422)' };

test('PrKeeper_FlakyRed_RerunOnceThenNotices', async () => {
  const w = mundo();
  const { llamadas, ops } = opsDePrueba({ update: YA_AL_DIA });
  const rojo = [pr(43, { ciState: 'FAILURE' })];
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, rojo), readOne: sinLeer });
  // relanza sólo la ejecución cuyo rojo clasificó
  assert.deepStrictEqual(llamadas.filter((l) => l.startsWith('rerun')), [`rerun {"number":43,"commit":"${'a'.repeat(40)}","runs":[11]}`]);
  assert.match(K.takeNotices({ home: w.home })[0], /pedido 43 \(harness\) tenía un rojo que la CI no explica .*: relancé lo que falló/);
  // corre de nuevo, y vuelve a salir en rojo con la misma punta: no se relanza otra vez, se avisa
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(43, { ciState: 'PENDING' })]), readOne: sinLeer });
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, rojo), readOne: sinLeer });
  assert.strictEqual(llamadas.filter((l) => l.startsWith('rerun')).length, 1, 'una vez por punta');
  const avisos = K.takeNotices({ home: w.home });
  assert.strictEqual(avisos.length, 1, avisos.join('\n'));
  assert.match(avisos[0], /pedido 43 \(harness\) volvió a salir en rojo después de relanzarlo: no es azar, miralo/);
});

test('PrKeeper_RedOfThePr_NoticesWhyAndNeverReruns', async () => {
  const w = mundo();
  for (const [n, kind, text, espera] of [
    [44, 'suites', 'en rojo: x.test.js', /pedido 44 \(harness\) tiene un rojo del pedido: en rojo: x\.test\.js/],
    [45, 'constancia', 'falta la constancia', /pedido 45 \(harness\) tiene la CI en rojo porque falta la constancia del dueño: en su copia, bash scripts\/ci\/run-base-controls\.sh pending/],
  ]) {
    const { llamadas, ops } = opsDePrueba({ why: { ok: true, value: { kind, text, jobs: [] } } });
    await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(n, { ciState: 'FAILURE' })]), readOne: sinLeer });
    assert.ok(!llamadas.some((l) => l.startsWith('rerun')), `${kind}: no se relanza`);
    assert.match(K.takeNotices({ home: w.home })[0], espera);
  }
});

test('PrKeeper_Fixes_CappedPerPassAndPerHour', async () => {
  const w = mundo();
  const { llamadas, ops } = opsDePrueba();
  const atras = Array.from({ length: 5 }, (_, i) => pr(50 + i, { mergeStatus: 'BEHIND' }));
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, atras), readOne: sinLeer });
  assert.strictEqual(llamadas.filter((l) => l.startsWith('update')).length, 3, 'tres por vuelta');
  // una punta nueva del mismo pedido dentro de la hora: espera
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(50, { mergeStatus: 'BEHIND', sourceCommit: 'c'.repeat(40) })]), readOne: sinLeer });
  assert.strictEqual(llamadas.filter((l) => l.startsWith('update')).length, 3, 'uno por pedido por hora');
  // pasada la hora, sí
  await pasar({ home: w.home, tree: w.tree, ops, now: Date.now() + 61 * 60000, refresh: conFoto(w, [pr(50, { mergeStatus: 'BEHIND', sourceCommit: 'c'.repeat(40) })]), readOne: sinLeer });
  assert.strictEqual(llamadas.filter((l) => l.startsWith('update')).length, 4);
});

test('PrKeeper_Conflict_IsNeverFixed', async () => {
  const w = mundo();
  const { llamadas, ops } = opsDePrueba();
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(46, { mergeState: 'conflict', ciState: 'FAILURE' })]), readOne: sinLeer });
  // lee el motivo del rojo, pero un choque no lo arregla ni lo relanza: lo decide una persona
  assert.deepStrictEqual(llamadas.filter((l) => /^(update|rerun|files)/.test(l)), [], llamadas.join('\n'));
});

test('PrFixes_GithubConnector_WithToyGithub', async () => {
  const d = tmp('prk-toy-');
  const head = 'a'.repeat(40);
  const st = path.join(d, 'st.json');
  const registro = '2026-11-30T10:00:00.000Z ❌ base-controls: rojo — afloja un control sin la constancia del dueño';
  fs.writeFileSync(st, JSON.stringify({
    // `updated_sha`: traerle el destino deja la misma punta, y relanzar (que mira la punta del pedido) sigue en ella
    pulls: { [REPO]: [{ number: 5, state: 'open', head: { ref: 'wt/5', sha: head }, updated_sha: head, files: ['.github/control-changes/x.json', 'a.js'] }] },
    runs: { [REPO]: [{ id: 11, head_sha: head, status: 'completed', conclusion: 'failure' }, { id: 12, head_sha: 'b'.repeat(40), status: 'completed', conclusion: 'failure' }] },
    jobs: { 11: [{ id: 22, name: 'public-ci', conclusion: 'failure' }, { id: 21, name: 'Node 24 · checks', conclusion: 'failure' }] },
    job_logs: { 21: registro, 22: 'nada que decir' },
  }));
  const P = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
  const o = { env: { ...process.env, HOME: d, TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: st }, repo: { platform: 'github', org: 'acme', repo: 'harness' } };
  assert.deepStrictEqual((await P.run('change-request.files', { number: 5 }, o)).value, ['.github/control-changes/x.json', 'a.js']);
  const por = await P.run('ci.why', { commit: head }, o);
  assert.strictEqual(por.value.kind, 'constancia', JSON.stringify(por));
  const mal = await P.run('change-request.update', { number: 5, expectedHead: 'b'.repeat(40) }, o);
  assert.deepStrictEqual([mal.ok, mal.reason], [false, 'rechazado'], 'con otra punta no lo trae');
  assert.strictEqual((await P.run('change-request.update', { number: 5, expectedHead: head }, o)).ok, true);
  assert.deepStrictEqual(por.value.runs, [11], 'dice qué ejecución clasificó');
  const sinCuales = await P.run('ci.rerun', { commit: head }, o);
  assert.deepStrictEqual([sinCuales.ok, sinCuales.reason], [false, 'rechazado'], 'sin decir cuáles, no relanza nada');
  const otra = await P.run('ci.rerun', { number: 5, commit: head, runs: [11, 12] }, o);
  assert.deepStrictEqual(otra.value, { rerun: [11] }, 'sólo las de esa punta');
  const ya = JSON.parse(fs.readFileSync(st, 'utf8'));
  assert.deepStrictEqual([ya.updated, ya.reruns], [[`${REPO}#5`], [11]]);
  // un rojo que ningún trabajo explica es azar
  fs.writeFileSync(st, JSON.stringify({ ...ya, runs: { [REPO]: [{ id: 13, head_sha: head, status: 'completed', conclusion: 'failure' }] }, jobs: { 13: [{ id: 31, name: 'Windows · all', conclusion: 'failure' }] }, job_logs: { 31: 'The runner has received a shutdown signal.' } }));
  const azar = await P.run('ci.why', { commit: head }, o);
  assert.strictEqual(azar.value.kind, 'azar', JSON.stringify(azar));
  assert.match(azar.value.text, /Windows · all/);
});

test('T1070 PrKeeper_QualityFindingInTheLog_IsTheRedOfThePr @T-1070 — un hallazgo de calidad que el registro nombra no se relanza', async () => {
  // 🔴 mutación: sacar la línea de calidad de motivoDelRegistro (el cuidador lo toma por azar y relanza el mismo rojo)
  const dir = tmp('prk-calidad-');
  const head = 'a'.repeat(40);
  const statePath = path.join(dir, 'st.json');
  const esc = String.fromCharCode(27);
  // las últimas líneas del registro del trabajo «Calidad del pedido» del pedido #2772 (13/12): el guion repetido trae un
  // «::error::» que no es el rojo, y la línea genérica del final tampoco
  const finding = '1 hallazgo(s) de calidad nuevo(s) en los renglones del pedido: js/useless-assignment-to-local en scripts/setup/harness/harness-node.js:686. Arreglalo en su renglón y empujá';
  const qualityLog = [
    `2026-12-13T17:13:42.5159570Z ${esc}[36;1mBASE="$(git rev-parse --verify "\${BASE_SHA:-origin/\${BASE_REF}}^{commit}")" || { echo "::error::no pude correr: no encuentro la base"; exit 1; }${esc}[0m`,
    `2026-12-13T17:13:43.7623043Z ##[error]${finding}`,
    '2026-12-13T17:13:43.7688696Z ##[error]Process completed with exit code 1.',
  ].join('\n');
  const unexplainedLog = [
    '2026-12-13T17:13:43.7000000Z el análisis terminó',
    '2026-12-13T17:13:43.7688696Z ##[error]Process completed with exit code 1.',
  ].join('\n');
  const world = (log) => fs.writeFileSync(statePath, JSON.stringify({
    runs: { [REPO]: [{ id: 41, head_sha: head, status: 'completed', conclusion: 'failure' }] },
    jobs: { 41: [{ id: 51, name: 'Calidad del pedido', conclusion: 'failure' }, { id: 52, name: 'public-ci', conclusion: 'failure' }] },
    job_logs: { 51: log, 52: 'nada que decir' },
  }));
  const P = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
  const opts = { env: { ...process.env, HOME: dir, TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: statePath }, repo: { platform: 'github', org: 'acme', repo: 'harness' } };
  world(qualityLog);
  const quality = await P.run('ci.why', { commit: head }, opts);
  assert.deepStrictEqual([quality.value.kind, quality.value.text], ['calidad', finding], JSON.stringify(quality));
  // T-2091: la calidad es un paso de public-ci; su rojo está en el registro de public-ci, que se lee después de los
  // otros rojos (acá, checks sin una línea que diga por qué)
  fs.writeFileSync(statePath, JSON.stringify({
    runs: { [REPO]: [{ id: 41, head_sha: head, status: 'completed', conclusion: 'failure' }] },
    jobs: { 41: [{ id: 52, name: 'public-ci', conclusion: 'failure' }, { id: 53, name: 'Node 24 · checks', conclusion: 'failure' }] },
    job_logs: { 52: qualityLog, 53: unexplainedLog },
  }));
  const asStep = await P.run('ci.why', { commit: head }, opts);
  assert.deepStrictEqual([asStep.value.kind, asStep.value.text], ['calidad', finding], `el rojo de la calidad dentro de public-ci: ${JSON.stringify(asStep)}`);
  // los otros rojos del pedido que dice el control, y la orden tal como la escribe (sin pasar por el registro)
  const { motivoDelRegistro } = require(path.join(ROOT, 'integrations', 'github', 'scripts', 'change-requests.js'));
  for (const line of [
    '2026-12-13T17:13:43.7623043Z ##[error]la cuenta del análisis no es cero y sus avisos no están (la ejecución 9): mirá el resumen de esa ejecución, arreglá el renglón y empujá',
    '2026-12-13T17:13:43.7623043Z ##[error]el análisis tiene 100 anotaciones o más y se leyó una página: no sé si hay hallazgos',
    `::error title=Calidad del pedido::${finding}`,
  ]) assert.strictEqual((motivoDelRegistro(line) || {}).kind, 'calidad', line);
  // que la calidad no se midió no es del pedido
  assert.strictEqual(motivoDelRegistro('##[error]la calidad del pedido no se midió: el análisis de JavaScript terminó en failure (la ejecución 9). Volvé a correr esa ejecución y después este trabajo'), null);
  // el cuidador lo avisa con el renglón exacto, como un rojo del pedido, y no lo relanza
  const w = mundo();
  const fromLog = opsDePrueba({ why: quality });
  await pasar({ home: w.home, tree: w.tree, ops: fromLog.ops, refresh: conFoto(w, [pr(47, { ciState: 'FAILURE' })]), readOne: sinLeer });
  assert.ok(!fromLog.llamadas.some((l) => l.startsWith('rerun')), fromLog.llamadas.join('\n'));
  assert.match(K.takeNotices({ home: w.home })[0], /pedido 47 \(harness\) tiene un rojo del pedido: 1 hallazgo\(s\) de calidad nuevo\(s\) .*js\/useless-assignment-to-local en scripts\/setup\/harness\/harness-node\.js:686/);
  // el mismo trabajo sin una línea que diga por qué sigue siendo azar, y ése sí se relanza
  world(unexplainedLog);
  const chance = await P.run('ci.why', { commit: head }, opts);
  assert.strictEqual(chance.value.kind, 'azar', JSON.stringify(chance));
  const w2 = mundo();
  const unexplained = opsDePrueba({ why: chance, update: YA_AL_DIA });
  await pasar({ home: w2.home, tree: w2.tree, ops: unexplained.ops, refresh: conFoto(w2, [pr(48, { ciState: 'FAILURE' })]), readOne: sinLeer });
  assert.deepStrictEqual(unexplained.llamadas.filter((l) => l.startsWith('rerun')), [`rerun {"number":48,"commit":"${head}","runs":[41]}`]);
});

// ── fase 2, revisión 1 ──

test('PrKeeper_Fixes_OnlyThePrsOfThisMachinesPerson', async () => {
  const w = mundo();
  const { llamadas, ops } = opsDePrueba();
  // el pedido 60 es de otra persona: no está entre los de la persona de esta máquina
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(60, { mergeStatus: 'BEHIND', author: 'otra' }), pr(61, { ciState: 'FAILURE', author: 'otra' })], true, []), readOne: sinLeer });
  assert.ok(!llamadas.some((l) => /^(update|rerun)/.test(l)), llamadas.join('\n'));
  const avisos = K.takeNotices({ home: w.home });
  assert.ok(avisos.some((a) => /pedido 60 \(harness\) le falta lo último de su destino: .*no es de la persona de esta máquina, no lo toco/.test(a)), avisos.join('\n'));
  // sin saber cuáles son de la persona (la lectura de los propios falló o es vieja), tampoco
  const w2 = mundo();
  const viejos = async () => {
    await conFoto(w2, [pr(62, { mergeStatus: 'BEHIND' })])();
    fs.writeFileSync(path.join(stateDir(w2.home), 'own-prs.json'), JSON.stringify({ at: new Date(Date.now() - 3600000).toISOString(), fallos: [], lecturas: { [REPO]: { ok: true, value: [{ number: 62 }] } } }));
  };
  const o2 = opsDePrueba();
  await pasar({ home: w2.home, tree: w2.tree, ops: o2.ops, refresh: viejos, readOne: sinLeer });
  assert.ok(!o2.llamadas.some((l) => l.startsWith('update')), 'sin la lista de esta vuelta no lo trae');
});

test('T887 PrKeeper_BranchOfAnotherMachine_SilentHere @T-887 — un pedido de la misma persona con la rama en otra máquina lo avisa la otra', async () => {
  // 🔴 mutación: sacar `ajeno` de pass (las dos máquinas avisan el mismo pedido, y en una la rama no está)
  const why = { ok: true, value: { kind: 'constancia', text: 'falta la constancia', jobs: [] } };
  const prs = [pr(70, { ciState: 'FAILURE' }), pr(71, { ciState: 'FAILURE' }), pr(72, { mergeStatus: 'BEHIND' }), pr(73, { mergeState: 'conflict' })];
  const enEstaMaquina = (repo, p) => Number(p.number) === 71;
  const w = mundo();
  const { llamadas, ops } = opsDePrueba({ why });
  const base = { home: w.home, tree: w.tree, ops, readOne: sinLeer };
  const r = await pasar({ ...base, refresh: conFoto(w, prs), enEstaMaquina, designada: false });
  assert.strictEqual(r.ok, true, r.problems.join('\n'));
  let avisos = K.takeNotices({ home: w.home });
  assert.strictEqual(avisos.length, 1, avisos.join('\n'));
  assert.match(avisos[0], /pedido 71 \(harness\) tiene la CI en rojo porque falta la constancia/);
  assert.ok(!llamadas.some((l) => /^(update|rerun)/.test(l)), 'lo de la otra máquina lo arregla la otra');
  assert.strictEqual(r.open, 4, 'el estado de cada pedido se guarda igual');
  // la rama llega a esta máquina: ahí sí se avisa
  await pasar({ ...base, refresh: conFoto(w, prs), enEstaMaquina: () => true, designada: false });
  avisos = K.takeNotices({ home: w.home });
  assert.ok(avisos.some((a) => /pedido 70 /.test(a)) && avisos.some((a) => /pedido 73 /.test(a)), avisos.join('\n'));
  assert.ok(!avisos.some((a) => /pedido 71 /.test(a)), 'el ya avisado no se repite');
});

test('T961 PrKeeper_Pass_SinDecirlo_MiraElClonDeLaRaizDeRepos (T-961) — sin `enEstaMaquina`, la vuelta mira el clon del repo en la raíz de repos: sin la rama, calla; con ella, avisa', async (t) => {
  // las demás pruebas le dicen «no se sabe» (el ayudante `pasar`): ésta mira el valor de verdad, con una raíz de juguete
  // 🔴 mutación: que el valor por defecto calle siempre, o que nunca mire el clon
  const raiz = tmp('prk-raiz-');
  const clon = path.join(raiz, 'harness');
  fs.mkdirSync(clon);
  const g = (...a) => require('child_process').execFileSync('git', ['-C', clon, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'ignore' });
  g('init', '-q', '-b', 'main');
  g('commit', '-q', '--allow-empty', '-m', 'x');
  g('branch', 'wt/81');
  const antes = process.env.TYCON_REPOS_ROOT;
  process.env.TYCON_REPOS_ROOT = raiz;
  t.after(() => { if (antes === undefined) delete process.env.TYCON_REPOS_ROOT; else process.env.TYCON_REPOS_ROOT = antes; });
  const w = mundo();
  await K.pass({ ops: sinArreglos, home: w.home, tree: w.tree, refresh: conFoto(w, [pr(80, { ciState: 'FAILURE' })]), readOne: sinLeer, designada: false });
  assert.doesNotMatch(K.takeNotices({ home: w.home }).join('\n'), /pedido 80 /, 'la rama no está en el clon de esta máquina: la avisa la máquina que la tiene');
  const w2 = mundo();
  await K.pass({ ops: sinArreglos, home: w2.home, tree: w2.tree, refresh: conFoto(w2, [pr(81, { ciState: 'FAILURE' })]), readOne: sinLeer, designada: false });
  assert.match(K.takeNotices({ home: w2.home }).join('\n'), /pedido 81 /, 'la rama está acá: avisa');
});

test('T887b PrKeeper_BranchUnknownOrOfAnotherPerson_StillNotices @T-887 — sin saber dónde está la rama, o si es de otra persona, se avisa', async () => {
  // 🔴 mutación: callar con `!enEstaMaquina(...)` en vez de `=== false`, o callar también lo de otra persona
  const w = mundo();
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(74, { ciState: 'FAILURE' })]), readOne: sinLeer, enEstaMaquina: () => null, designada: false });
  assert.match(K.takeNotices({ home: w.home }).join('\n'), /pedido 74 /);
  const w2 = mundo();
  await pasar({ home: w2.home, tree: w2.tree, refresh: conFoto(w2, [pr(75, { ciState: 'FAILURE', author: 'otra' })], true, []), readOne: sinLeer, enEstaMaquina: () => false, designada: false });
  assert.match(K.takeNotices({ home: w2.home }).join('\n'), /pedido 75 /);
});

test('T887d PrKeeper_QuietHasALimit @T-887 — si la otra máquina no lo resolvió en el plazo, se avisa acá', async () => {
  // 🔴 mutación: sacar el plazo (la rama borrada, o la otra máquina apagada: nadie avisa nunca)
  const w = mundo();
  const { ops } = opsDePrueba({ why: { ok: true, value: { kind: 'constancia', text: 'falta la constancia', jobs: [] } } });
  const t0 = Date.now();
  const vuelta = (minutos, o = {}) => pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(78, { ciState: 'FAILURE', ...o })]), readOne: sinLeer, enEstaMaquina: () => false, designada: false, now: t0 + minutos * 60000 });
  await vuelta(0);
  await vuelta(K.CALLA_MS / 60000 - 1);
  assert.deepStrictEqual(K.takeNotices({ home: w.home }), [], 'dentro del plazo calla');
  await vuelta(K.CALLA_MS / 60000 + 1);
  const avisos = K.takeNotices({ home: w.home });
  assert.strictEqual(avisos.length, 1, avisos.join('\n'));
  assert.match(avisos[0], /pedido 78 .*su rama no está en esta máquina/);
  // una punta nueva es que alguien lo está trabajando: el plazo empieza de nuevo
  await vuelta(K.CALLA_MS / 60000 + 2, { sourceCommit: 'b'.repeat(40) });
  assert.deepStrictEqual(K.takeNotices({ home: w.home }), []);
});

test('T887e PrKeeper_QuietSurvivesARerun @T-887 — la CI que corre de nuevo, o la punta que trajo el cuidador, no empiezan el plazo otra vez', async () => {
  // 🔴 mutación: contar el plazo sólo mientras hay causas, o tomar por ajena la punta que trajo este cuidador
  const t0 = Date.now();
  const limite = K.CALLA_MS / 60000;
  const armar = () => {
    const w = mundo();
    const { ops } = opsDePrueba({ why: { ok: true, value: { kind: 'prueba', text: 'una prueba en rojo', jobs: [] } } });
    const vuelta = (minutos, o) => pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(79, o)]), readOne: sinLeer, enEstaMaquina: () => false, designada: false, now: t0 + minutos * 60000 });
    return { vuelta, avisos: () => K.takeNotices({ home: w.home }) };
  };
  const a = armar();
  await a.vuelta(0, { ciState: 'FAILURE' });
  await a.vuelta(60, { ciState: 'PENDING' });
  await a.vuelta(limite + 1, { ciState: 'FAILURE' });
  assert.strictEqual(a.avisos().length, 1, 'la CI corrió de nuevo en la misma punta: el plazo siguió');
  // en verde se resolvió: un rojo posterior estrena su plazo
  const b = armar();
  await b.vuelta(0, { ciState: 'FAILURE' });
  await b.vuelta(60, { ciState: 'SUCCESS' });
  await b.vuelta(limite + 1, { ciState: 'FAILURE' });
  assert.deepStrictEqual(b.avisos(), [], 'pasó por verde: el plazo empieza de nuevo');
  // vencido el plazo, el cuidador trae el destino: la punta nueva es suya
  const c = armar();
  await c.vuelta(0, { mergeStatus: 'BEHIND' });
  await c.vuelta(limite + 1, { mergeStatus: 'BEHIND' });
  assert.match(c.avisos().join('\n'), /lo traje a su rama/);
  await c.vuelta(limite + 20, { sourceCommit: 'b'.repeat(40), ciState: 'FAILURE' });
  assert.strictEqual(c.avisos().length, 1, 'la punta la trajo el cuidador: nadie la está trabajando');
});

test('T887c PrKeeper_DesignatedKeeper_SaysTheBranchIsElsewhere @T-887 — el único cuidador de la organización no calla: dice que la rama está en otra máquina', async () => {
  // 🔴 mutación: callar también con un cuidador designado (nadie más lo avisa)
  const w = mundo();
  const { ops } = opsDePrueba({ why: { ok: true, value: { kind: 'constancia', text: 'falta la constancia', jobs: [] } } });
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(76, { ciState: 'FAILURE' }), pr(77, { mergeState: 'conflict' })]), readOne: sinLeer, enEstaMaquina: () => false, designada: true });
  const avisos = K.takeNotices({ home: w.home });
  assert.strictEqual(avisos.length, 2, avisos.join('\n'));
  for (const a of avisos) assert.match(a, /su rama no está en esta máquina/);
});

test('PrKeeper_Cancelled_IsNeverRerun', async () => {
  const w = mundo();
  const { llamadas, ops } = opsDePrueba({ why: { ok: true, value: { kind: 'cancelado', text: 'la ejecución se canceló', jobs: [] } } });
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(63, { ciState: 'FAILURE' })]), readOne: sinLeer });
  assert.ok(!llamadas.some((l) => l.startsWith('rerun')));
  assert.match(K.takeNotices({ home: w.home })[0], /pedido 63 \(harness\) tiene la CI cancelada: no la relanzo/);
});

test('PrKeeper_ControlRecord_UsesTheControlsList', async () => {
  const w = mundo();
  // el árbol declara sus constancias como los controles: un registro .jsonl también cuenta
  fs.mkdirSync(path.join(w.tree, 'scripts', 'ci'), { recursive: true });
  fs.writeFileSync(path.join(w.tree, 'scripts', 'ci', 'controls-from-base.json'), JSON.stringify({ approvals: ['.github/control-changes/', '.tycon/control-changes.jsonl'] }));
  const { llamadas, ops } = opsDePrueba({ files: { ok: true, value: ['.tycon/control-changes.jsonl', 'a.js'] } });
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(64, { mergeStatus: 'BEHIND' })]), readOne: sinLeer });
  assert.ok(!llamadas.some((l) => l.startsWith('update')), 'lleva constancia según la lista de los controles');
  // sin la lista de los controles no se sabe: no lo trae
  const w2 = mundo();
  fs.mkdirSync(path.join(w2.tree, 'scripts', 'ci'), { recursive: true });
  fs.writeFileSync(path.join(w2.tree, 'scripts', 'ci', 'controls-from-base.json'), '{ roto');
  const o2 = opsDePrueba();
  await pasar({ home: w2.home, tree: w2.tree, ops: o2.ops, refresh: conFoto(w2, [pr(65, { mergeStatus: 'BEHIND' })]), readOne: sinLeer });
  assert.ok(!o2.llamadas.some((l) => l.startsWith('update')), 'sin la lista, no lo trae');
  assert.match(K.takeNotices({ home: w2.home }).join('\n'), /no pude leer qué archivos son constancias/);
});

test('PrKeeper_HourlyCap_IsPerKindOfFix', async () => {
  const w = mundo();
  const { llamadas, ops } = opsDePrueba({ update: YA_AL_DIA });
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(66, { ciState: 'FAILURE' })]), readOne: sinLeer });
  assert.strictEqual(llamadas.filter((l) => l.startsWith('rerun')).length, 1);
  // dentro de la hora, una punta nueva que quedó atrás: traer el destino es otro arreglo, con su propio tope
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(66, { mergeStatus: 'BEHIND', sourceCommit: 'd'.repeat(40) })]), readOne: sinLeer });
  // el primero es el intento de traer main antes de relanzar (historia 10.9): no gasta el tope de traer el destino
  assert.strictEqual(llamadas.filter((l) => l.startsWith('update')).length, 2);
});

test('PrFixes_Cancelled_NotFlakyAndNotRerun', async () => {
  const d = tmp('prk-toy-');
  const head = 'a'.repeat(40);
  const st = path.join(d, 'st.json');
  fs.writeFileSync(st, JSON.stringify({
    pulls: { [REPO]: [{ number: 5, state: 'open', head: { ref: 'wt/5', sha: head } }] },
    runs: { [REPO]: [{ id: 14, head_sha: head, status: 'completed', conclusion: 'cancelled' }] },
    jobs: { 14: [{ id: 41, name: 'Node 24 · checks', conclusion: 'cancelled' }] },
    job_logs: { 41: 'The operation was canceled.' },
  }));
  const P = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
  const o = { env: { ...process.env, HOME: d, TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: st }, repo: { platform: 'github', org: 'acme', repo: 'harness' } };
  const por = await P.run('ci.why', { commit: head }, o);
  assert.strictEqual(por.value.kind, 'cancelado', JSON.stringify(por));
  const otra = await P.run('ci.rerun', { number: 5, commit: head, runs: [14] }, o);
  assert.deepStrictEqual([otra.ok, otra.reason], [false, 'no_encontrado'], 'una ejecución cancelada no se relanza');
  assert.strictEqual(JSON.parse(fs.readFileSync(st, 'utf8')).reruns, undefined);
});

// ── fase 2, revisión 2 ──

test('PrKeeper_BehindAndRed_StillReadsWhyButNeverReruns', async () => {
  const w = mundo();
  const { llamadas, ops } = opsDePrueba({ why: { ok: true, value: { kind: 'constancia', text: 'falta la constancia', jobs: [], runs: [11] } } });
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(70, { mergeStatus: 'BEHIND', ciState: 'FAILURE' })]), readOne: sinLeer });
  assert.ok(llamadas.some((l) => l.startsWith('why')), 'lee el motivo del rojo aunque esté atrasado');
  assert.ok(!llamadas.some((l) => l.startsWith('rerun')), 'atrasado: no relanza');
  assert.match(K.takeNotices({ home: w.home }).join('\n'), /pedido 70 \(harness\) tiene la CI en rojo porque falta la constancia del dueño/);
  // un rojo por azar con el pedido atrasado: lo dice, y no lo relanza (traer el destino corre la CI de nuevo)
  const w2 = mundo();
  const o2 = opsDePrueba();
  await pasar({ home: w2.home, tree: w2.tree, ops: o2.ops, refresh: conFoto(w2, [pr(71, { mergeStatus: 'BEHIND', ciState: 'FAILURE' })]), readOne: sinLeer });
  assert.ok(!o2.llamadas.some((l) => l.startsWith('rerun')));
  assert.match(K.takeNotices({ home: w2.home }).join('\n'), /pedido 71 \(harness\) tiene un rojo que la CI no explica .*no lo relanzo porque le falta lo último de su destino/);
});

test('PrFixes_OnlyTheNewestRunOfEachWorkflowCounts', async () => {
  const d = tmp('prk-toy-');
  const head = 'a'.repeat(40);
  const st = path.join(d, 'st.json');
  // del mismo flujo, una fallida vieja y una cancelada nueva: cuenta la nueva, cancelada
  fs.writeFileSync(st, JSON.stringify({
    pulls: { [REPO]: [{ number: 5, state: 'open', head: { ref: 'wt/5', sha: head } }] },
    runs: { [REPO]: [
      { id: 15, workflow_id: 1, head_sha: head, status: 'completed', conclusion: 'failure', created_at: '2026-11-30T10:00:00Z' },
      { id: 16, workflow_id: 1, head_sha: head, status: 'completed', conclusion: 'cancelled', created_at: '2026-11-30T11:00:00Z' },
    ] },
    jobs: { 15: [{ id: 51, name: 'Node 24 · checks', conclusion: 'failure' }] },
    job_logs: { 51: 'The runner has received a shutdown signal.' },
  }));
  const P = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
  const o = { env: { ...process.env, HOME: d, TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: st }, repo: { platform: 'github', org: 'acme', repo: 'harness' } };
  assert.strictEqual((await P.run('ci.why', { commit: head }, o)).value.kind, 'cancelado');
  const r = await P.run('ci.rerun', { number: 5, commit: head, runs: [15] }, o);
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_encontrado'], 'la vieja no se relanza');
  assert.strictEqual(JSON.parse(fs.readFileSync(st, 'utf8')).reruns, undefined);
});

// ── T-600: un solo cuidador para la organización ──────────────────────────────────────────────────────────────────────
test('T600 PrKeeper_Run_OtherMachineDesignated_DoesNotStart @T-600 — con el cuidador designado en otra máquina, no toma el puesto ni da vueltas', async () => {
  // 🔴 mutación: sacar el chequeo de `maquina().otra` de run (las dos máquinas miran los mismos pedidos)
  const w = mundo();
  const r = await K.run({ home: w.home, maquina: () => ({ designada: 'mac-mini-1', esta: 'macbook-2', otra: true }),
    vuelta: async () => { throw new Error('no debía dar vueltas'); }, coordinadora: () => true, vueltas: 1 });
  assert.match(r.text, /corre en la máquina mac-mini-1 \(coordination\.pr_keeper_machine\): en ésta no lanzo otro/);
  assert.strictEqual(fs.existsSync(path.join(stateDir(w.home), 'pr-keeper', 'keeper.lock')), false, 'no tomó el puesto');
  // en la máquina designada sí corre
  let n = 0;
  await K.run({ home: w.home, maquina: () => ({ designada: 'mac-mini-1', esta: 'mac-mini-1', otra: false }), intervalo: 1, sleep: async () => {},
    coordinadora: () => true, vueltas: 1, vuelta: async () => { n += 1; return { ok: true, problems: [], open: 0, notices: 0 }; } });
  assert.strictEqual(n, 1);
});

test('T600b PrKeeper_MachineFromTheProfile @T-600 — la máquina sale del perfil del equipo; sin clave o sin nombre propio, corre como antes', () => {
  const w = mundo();
  const arnes = tmp('prk-arnes-');
  fs.writeFileSync(path.join(arnes, 'team-profile.json'), JSON.stringify({ coordination: { pr_keeper_machine: 'Mac-Mini-1' } }));
  // sin las variables del entorno: TYCON_PROFILE (la CI lo pone) leería otro perfil
  const env = {};
  assert.deepStrictEqual(K.maquinaDelCuidador({ home: w.home, env, arnes, nombre: () => 'macbook-2' }), { designada: 'Mac-Mini-1', esta: 'macbook-2', otra: true });
  assert.strictEqual(K.maquinaDelCuidador({ home: w.home, env, arnes, nombre: () => 'mac-mini-1' }).otra, false, 'la misma, sin importar mayúsculas');
  // 🔴 mutación: comparar el nombre con su código final (un código regenerado deja a la organización sin cuidador)
  const conCodigo = tmp('prk-arnes-');
  fs.writeFileSync(path.join(conCodigo, 'team-profile.json'), JSON.stringify({ coordination: { pr_keeper_machine: 'mac-mini-b274e100' } }));
  assert.strictEqual(K.maquinaDelCuidador({ home: w.home, env, arnes: conCodigo, nombre: () => 'mac-mini-0c0ffee1' }).otra, false, 'el mismo nombre con otro código');
  assert.strictEqual(K.maquinaDelCuidador({ home: w.home, env, arnes: conCodigo, nombre: () => 'macbook-0c0ffee1' }).otra, true);
  assert.strictEqual(K.maquinaDelCuidador({ home: w.home, env, arnes, nombre: () => null }).otra, false, 'sin saber su nombre, corre');
  const sinClave = tmp('prk-arnes-');
  fs.writeFileSync(path.join(sinClave, 'team-profile.json'), JSON.stringify({}));
  // sin la clave no pregunta el nombre de ésta: en macOS sale de `scutil`, y el aviso de la coordinadora corre en cada turno
  let preguntas = 0;
  assert.deepStrictEqual(K.maquinaDelCuidador({ home: w.home, env, arnes: sinClave, nombre: () => { preguntas += 1; return 'macbook-2'; } }), { designada: null, esta: null, otra: false });
  assert.strictEqual(preguntas, 0, 'sin máquina designada preguntó el nombre de ésta');
});

test('T600c Coordinadora_NoPideLanzarElCuidadorEnOtraMaquina @T-600 — el turno no pide lanzar el cuidador si está designado en otra máquina', () => {
  const w = mundo();
  const pide = (keeperMachine) => C.keeperLines({ home: w.home, arnes: w.tree, keeperMachine }, []).some((l) => /el cuidador de pedidos no corre/.test(l));
  assert.strictEqual(pide(() => ({ otra: false })), true, 'sin designar otra, lo pide como antes');
  assert.strictEqual(pide(() => ({ otra: true })), false);
  // cuando la línea no saldría (un árbol sin repos del arnés declarados), no pregunta qué máquina es ésta: en macOS
  // eso lanza `scutil`, y el aviso corre en cada turno
  let preguntas = 0;
  C.keeperLines({ home: w.home, arnes: tmp('prk-arnes-'), keeperMachine: () => { preguntas += 1; return { otra: false }; } }, []);
  assert.strictEqual(preguntas, 0, 'preguntó la máquina sin que la línea fuera a salir');
});

// T-665: en una máquina sin el programa de una plataforma, cada repo de esa plataforma dice lo mismo. 🔴 Falla con: un
// renglón por repo con el mismo motivo, o un aviso nuevo en cada vuelta mientras siga faltando.
test('PrKeeper_SameReasonInSeveralRepos_SaidOnceWithTheList', async () => {
  const home = tmp('prk-home-');
  const tree = tmp('prk-tree-');
  // con nombres del largo de los repos del arnés, como los textos: el aviso entero tiene que entrar en su tope
  const repos = { public: { platform: 'github', org: 'acme', repo: 'tycon-harness' }, profile: { platform: 'github', org: 'acme', repo: 'harness-team-profile' },
    operations: { platform: 'azure', org: 'acme', project: 'Ops', repo: 'harness-team-operations' }, maintainers: { platform: 'azure', org: 'acme', project: 'Ops', repo: 'harness-maintainers' } };
  fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify({ version: 1, ...repos }));
  // con el largo de los textos de los conectores: el aviso entero tiene que entrar en su tope
  const missingGh = 'falta gh en esta máquina: se instala con «brew install gh» (Mac), «winget install --id GitHub.cli» (Windows) o con el paquete gh de la distribución (Linux)';
  const missingAz = 'falta az en esta máquina: se instala con «brew install azure-cli» (Mac), «winget install -e --id Microsoft.AzureCLI» (Windows) o con el paquete azure-cli de Microsoft (Linux)';
  const failed = (detail) => ({ ok: false, reason: 'no_medido', detail });
  const photo = async () => {
    fs.mkdirSync(stateDir(home), { recursive: true });
    fs.writeFileSync(path.join(stateDir(home), 'stuck-prs-photo.json'), JSON.stringify({ at: new Date().toISOString(),
      repos: ['acme/tycon-harness', 'acme/harness-team-profile', 'acme/Ops/harness-team-operations', 'acme/Ops/harness-maintainers'],
      lecturas: { 'acme/tycon-harness': failed(missingGh), 'acme/harness-team-profile': failed(missingGh), 'acme/Ops/harness-team-operations': failed(missingAz), 'acme/Ops/harness-maintainers': failed(missingAz) } }));
  };
  const first = await pasar({ home, tree, refresh: photo, readOne: sinLeer });
  assert.strictEqual(first.ok, false);
  assert.deepStrictEqual(first.problems, [`tycon-harness y harness-team-profile: ${missingGh}`, `harness-team-operations y harness-maintainers: ${missingAz}`]);
  assert.strictEqual(first.notices, 1);
  const second = await pasar({ home, tree, refresh: photo, readOne: sinLeer });
  assert.strictEqual(second.notices, 0, 'mientras siga faltando, no se avisa de nuevo');
  const notices = fs.readdirSync(path.join(K.dirDe(home), 'notices'));
  assert.strictEqual(notices.length, 1);
  const line = JSON.parse(fs.readFileSync(path.join(K.dirDe(home), 'notices', notices[0]), 'utf8')).line;
  assert.match(line, /^el cuidador de pedidos no pudo leer: tycon-harness y harness-team-profile: falta gh .* · harness-team-operations y harness-maintainers: falta az /);
  assert.ok(line.endsWith(missingAz), 'el aviso no se corta: entra entero con los dos motivos');
});

// T-665: el doctor dice los problemas de la última vuelta del cuidador, como aviso y sólo con el cuidador vivo (la
// máquina que coordina). 🔴 Falla con: un rojo por eso, un aviso en una máquina que no coordina o con el latido de un
// cuidador muerto de golpe, o un doctor que no lo llama.
test('PrKeeper_Doctor_WarnsOnlyWithALiveKeeperThatHadProblems', () => {
  const H = require(path.join(ROOT, 'scripts', 'setup', 'harness.js'));
  const dead = deadPid();
  const itemsFor = (lastPass, { env = {}, pid = process.pid } = {}) => {
    const home = tmp('prk-home-');
    if (lastPass !== undefined) {
      fs.mkdirSync(K.dirDe(home), { recursive: true });
      fs.writeFileSync(path.join(K.dirDe(home), 'keeper.json'), JSON.stringify({ pid, interval: 540, beatAt: new Date().toISOString(), lastPass }));
    }
    const items = [];
    H.doctorPrKeeperItems({ env, home }, ROOT, (level, text) => items.push({ level, text }));
    return items;
  };
  const recent = new Date(Date.now() - 60000).toISOString();
  const missing = 'harness y profile: falta gh en esta máquina: se instala con «brew install gh» (Mac)';
  const warned = itemsFor({ at: recent, ok: false, problems: [missing] });
  assert.deepStrictEqual(warned.map((i) => i.level), ['warn']);
  assert.match(warned[0].text, /^cuidador de pedidos: su última vuelta .* tuvo problemas: harness y profile: falta gh/);
  assert.deepStrictEqual(itemsFor(undefined), [], 'sin cuidador en la máquina: no coordina, no dice nada');
  assert.deepStrictEqual(itemsFor({ at: recent, ok: true, problems: [] }), [], 'una vuelta sin problemas');
  assert.deepStrictEqual(itemsFor({ at: recent, ok: false, problems: [missing] }, { pid: dead }), [], 'el latido de un cuidador muerto de golpe');
  assert.deepStrictEqual(itemsFor({ at: recent, ok: false, problems: [missing] }, { env: { TYCON_HARNESS_HEALTH: '1' } }), [], 'la comprobación de salud juzga el árbol');
  // el doctor lo llama en sus dos caminos (con el estado de siempre y con el de una instalación a medias)
  const doctor = fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'harness.js'), 'utf8');
  const body = doctor.slice(doctor.indexOf('function cmdDoctor('), doctor.indexOf('\nfunction ', doctor.indexOf('function cmdDoctor(') + 1));
  assert.strictEqual((body.match(/doctorPrKeeperItems\(ctx, tree, add\)/g) || []).length, 2);
});

test('T943 PrKeeper_DesdeUnaCopia_MaquinaDelMismoArbolQueLosRepos (T-943) — sin árbol nombrado, la máquina designada sale del perfil del arnés instalado, del que salen los repos', (t) => {
  // 🔴 rojo si: lanzado desde una copia de trabajo, el cuidador ve los repos del arnés instalado pero busca la máquina
  //    designada en el perfil de la copia, que no lo trae, y corre en una máquina que no es la designada
  const propios = ['team-repos.json', 'team-profile.json', 'perfil-equipo.json'].some((n) => fs.existsSync(path.join(ROOT, n)));
  if (propios) { t.skip('este árbol trae sus propios archivos del equipo: no es una copia de trabajo'); return; }
  const w = mundo();
  const instalado = tmp('prk-instalado-');
  fs.writeFileSync(path.join(instalado, 'team-profile.json'), JSON.stringify({ coordination: { pr_keeper_machine: 'Mac-Mini-1' } }));
  fs.mkdirSync(path.join(instalado, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(instalado, 'scripts', 'install-tycon-hooks.sh'), '#!/bin/sh\n');
  fs.mkdirSync(path.join(w.home, '.claude'), { recursive: true });
  fs.symlinkSync(instalado, path.join(w.home, '.claude', 'tycon-harness'));
  const env = { HOME: w.home };
  assert.deepStrictEqual(K.maquinaDelCuidador({ home: w.home, env, nombre: () => 'macbook-2' }), { designada: 'Mac-Mini-1', esta: 'macbook-2', otra: true });
});

// El traspaso (T-980): la sesión de una ficha deja su pedido al cuidador y termina. Se anota sólo si alguien lo va a mirar.
// La lectura del pedido en la plataforma se inyecta (`leer`).
const leido = (o = {}) => async () => ({ ok: true, value: { number: 7, state: 'open', draft: false, ...o } });

// 🔴 Falla con: el traspaso se anota sin cuidador vivo, con el cuidador en otra máquina, para un repo que no mira, para un
//    borrador que el cuidador todavía no vio o para un pedido que no se pudo leer, y la sesión se cierra con su pedido sin
//    que nadie lo mire (revisión de Fable de T-980).
test('T980 PrKeeper_Handoff_OnlyWhenSomeoneWatches @T-980 — sin cuidador, en otra máquina, otro repo, un borrador o sin leer el pedido, no se anota y la sesión sigue', async () => {
  const w = mundo();
  const folder = tmp('prk-copia-');
  const base = { home: w.home, arbol: w.tree, maquina: () => ({ otra: false }), folder, session: 'Ana', task: 'T-1', leer: leido() };
  const malo = await K.handoff({ ...base, repo: 'acme', number: 7 });
  assert.strictEqual(malo.code, 2);
  assert.match(malo.text, /seguí vos con tu pedido/);
  assert.strictEqual((await K.handoff({ ...base, repo: REPO, number: 'siete' })).code, 2);
  const sinCuidador = await K.handoff({ ...base, repo: REPO, number: 7 });
  assert.strictEqual(sinCuidador.code, 1);
  assert.match(sinCuidador.text, /no corre en esta máquina: no lo traspasé: seguí vos .*pr-wait --repo "acme\/harness" --number 7 --ci/);
  cuidadorVivo(w);
  const enOtra = await K.handoff({ ...base, maquina: () => ({ otra: true, designada: 'mac-mini' }), repo: REPO, number: 7 });
  assert.strictEqual(enOtra.code, 1);
  assert.match(enOtra.text, /corre en la máquina mac-mini/);
  const otroRepo = await K.handoff({ ...base, repo: 'acme/producto', number: 7 });
  assert.strictEqual(otroRepo.code, 1);
  assert.match(otroRepo.text, /no mira acme\/producto \(mira acme\/harness\)/);
  // el borrador recién abierto, que el cuidador todavía no vio
  assert.strictEqual((await K.handoff({ ...base, leer: leido({ draft: true }), repo: REPO, number: 7 })).code, 1);
  assert.strictEqual((await K.handoff({ ...base, leer: async () => ({ ok: false, reason: 'no_medido', detail: 'sin red' }), repo: REPO, number: 7 })).code, 1);
  const entro = await K.handoff({ ...base, leer: leido({ state: 'merged' }), repo: REPO, number: 7 });
  assert.strictEqual(entro.code, 0);
  assert.match(entro.text, /ya está adentro: no hay nada que traspasar/);
  assert.deepStrictEqual(K.handoffs({ home: w.home }), []);
  // la clave sin distinguir mayúsculas
  const ok = await K.handoff({ ...base, repo: 'ACME/Harness', number: 7, sid: 's-ana' });
  assert.strictEqual(ok.code, 0, ok.text);
  assert.match(ok.text, /^traspaso anotado: el cuidador mira el pedido 7 de acme\/harness/);
  const [t] = K.handoffs({ home: w.home });
  assert.deepStrictEqual({ repo: t.repo, number: t.number, folder: t.folder, session: t.session, sid: t.sid, task: t.task },
    { repo: REPO, number: 7, folder: path.resolve(folder), session: 'Ana', sid: 's-ana', task: 'T-1' });
});

// 🔴 Falla con: el traspaso no anota la rama de la carpeta, y close no puede saber que la sigue el cuidador (T-1127); o
//    anota una rama que no es la del pedido, y close cerraría una sesión con trabajo que nadie mira.
test('T1127c PrKeeper_Handoff_AnotaLaRamaDelPedido @T-1127 — la rama de la carpeta, sólo si es la del pedido', async () => {
  const w = mundo();
  cuidadorVivo(w);
  const folder = tmp('prk-rama-');
  spawnSync('git', ['-c', 'maintenance.auto=false', 'init', '-q', '-b', 'wt/7', folder]);
  const base = { home: w.home, arbol: w.tree, maquina: () => ({ otra: false }), folder, session: 'Ana', task: 'T-1', repo: REPO };
  assert.strictEqual((await K.handoff({ ...base, number: 7, leer: leido({ sourceBranch: 'refs/heads/wt/7' }) })).code, 0);
  assert.strictEqual(K.handoffs({ home: w.home }).find((t) => t.number === 7).branch, 'wt/7');
  assert.strictEqual((await K.handoff({ ...base, number: 8, leer: async () => ({ ok: true, value: { number: 8, state: 'open', draft: false, sourceBranch: 'wt/otra' } }) })).code, 0);
  assert.strictEqual(K.handoffs({ home: w.home }).find((t) => t.number === 8).branch, null);
});

// 🔴 Falla con: la sesión traspasa desde su carpeta un pedido que salió de otra copia del mismo repo, y queda anotada la
//    carpeta de la sesión: un rojo después manda la sesión nueva a una carpeta que no tiene el pedido (T-1545).
test('T1545 PrKeeper_Handoff_AnotaLaCopiaDelPedido @T-1545 — desde otra copia del repo, la carpeta anotada es la que tiene la rama del pedido', async () => {
  const w = mundo();
  cuidadorVivo(w);
  const g = (dir, ...args) => { const r = spawnSync('git', ['-C', dir, '-c', 'maintenance.auto=false', '-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid', ...args], { windowsHide: true, encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr); };
  const principal = fs.realpathSync(tmp('prk-principal-'));
  spawnSync('git', ['-c', 'maintenance.auto=false', 'init', '-q', '-b', 'main', principal], { windowsHide: true });
  g(principal, 'commit', '-q', '--allow-empty', '-m', 'base');
  const delPedido = path.join(fs.realpathSync(tmp('prk-copias-')), 'del-pedido');
  const deLaSesion = path.join(path.dirname(delPedido), 'de-la-sesion');
  g(principal, 'worktree', 'add', '-q', '-b', 'wt/7', delPedido);
  g(principal, 'worktree', 'add', '-q', '-b', 'wt/sesion', deLaSesion);
  const base = { home: w.home, arbol: w.tree, maquina: () => ({ otra: false }), session: 'Ana', task: 'T-1', repo: REPO };
  const conRama = (rama, numero) => async () => ({ ok: true, value: { number: numero, state: 'open', draft: false, sourceBranch: rama } });
  const de = (numero) => K.handoffs({ home: w.home }).find((t) => t.number === numero);
  // desde la carpeta de la sesión: queda la copia que tiene la rama del pedido, con su rama, y el texto lo dice
  const r = await K.handoff({ ...base, folder: deLaSesion, number: 7, leer: conRama('refs/heads/wt/7', 7) });
  assert.strictEqual(r.code, 0, r.text);
  assert.deepStrictEqual({ folder: de(7).folder, branch: de(7).branch, main: de(7).main }, { folder: delPedido, branch: 'wt/7', main: principal });
  assert.ok(r.text.includes(`Quedó anotada ${delPedido}, la copia que tiene la rama wt/7 del pedido`), r.text);
  // desde la copia del pedido: como siempre, sin el renglón de más
  const mismo = await K.handoff({ ...base, folder: delPedido, number: 7, leer: conRama('wt/7', 7) });
  assert.strictEqual(de(7).folder, delPedido);
  assert.doesNotMatch(mismo.text, /Quedó anotada|ninguna copia/);
  // ninguna copia tiene la rama del pedido: queda la carpeta dada, sin rama, y se dice cómo corregirlo
  const sin = await K.handoff({ ...base, folder: deLaSesion, number: 8, leer: conRama('wt/de-otra-maquina', 8) });
  assert.strictEqual(sin.code, 0, sin.text);
  assert.deepStrictEqual({ folder: de(8).folder, branch: de(8).branch }, { folder: deLaSesion, branch: null });
  assert.match(sin.text, /no está en la rama wt\/de-otra-maquina del pedido y ninguna copia de este repo la tiene.*--folder <esa carpeta>/);
  // la copia que tenía la rama ya no está en el disco: no se anota una carpeta que no existe
  fs.rmSync(delPedido, { recursive: true, force: true });
  await K.handoff({ ...base, folder: deLaSesion, number: 7, leer: conRama('wt/7', 7) });
  assert.deepStrictEqual({ folder: de(7).folder, branch: de(7).branch }, { folder: deLaSesion, branch: null });
});

// 🔴 Falla con: un repo de Azure DevOps (org/proyecto/repo, con espacios en el proyecto) no se puede traspasar, o
//    <org>/<repo> no lo encuentra.
test('T980e PrKeeper_Handoff_AzureKey @T-980 — la clave de tres partes con espacios, y <org>/<repo> si un solo repo declarado la tiene', async () => {
  const w = mundo();
  fs.writeFileSync(path.join(w.tree, 'team-repos.json'), JSON.stringify({ version: 1, ...Object.fromEntries(['public', 'profile', 'operations', 'maintainers'].map((k) => [k, { platform: 'azure', org: 'acme', project: 'Custom Forms', repo: 'harness' }])) }));
  cuidadorVivo(w);
  const base = { home: w.home, arbol: w.tree, maquina: () => ({ otra: false }), folder: tmp('prk-copia-'), leer: leido() };
  const tres = await K.handoff({ ...base, repo: 'acme/Custom Forms/harness', number: 7 });
  assert.strictEqual(tres.code, 0, tres.text);
  const dos = await K.handoff({ ...base, repo: 'acme/harness', number: 8 });
  assert.strictEqual(dos.code, 0, dos.text);
  assert.deepStrictEqual(K.handoffs({ home: w.home }).map((t) => t.repo).sort(), ['acme/Custom Forms/harness', 'acme/Custom Forms/harness']);
});

// 🔴 Falla con: el traspaso que no se anota sugiere `pr-wait --repo` con el repo tal como se escribió (<proyecto>/<repo>
//    de Azure DevOps, que pr-wait no puede leer sin la organización), y la espera falla tres veces sin medir (T-2412).
test('T2412b PrKeeper_Handoff_SugiereUnaEsperaQuePrWaitLee @T-2412 — el comando que sugiere el traspaso, corrido, lee el pedido con su identidad entera', async (t) => {
  // un equipo en Azure DevOps (proyecto con espacios o con acento) y uno en GitHub, cada uno con su plataforma por defecto
  const equipos = [
    { plataforma: 'azure', defecto: 'azure-devops', proyecto: 'Custom Forms', sinComando: ['Custom Forms/harness', 'Producto/Backend'], texto: [] },
    { plataforma: 'azure', defecto: 'azure-devops', proyecto: 'Gestión', sinComando: ['Gestión/harness', 'Producto/Backend'], texto: [] },
    // en GitHub, un repo sin declarar se lee como texto `org/repo`: el traspaso lo sugiere tal cual
    { plataforma: 'github', defecto: 'github', proyecto: undefined, sinComando: [], texto: ['Producto/Backend'] },
  ];
  // la plataforma por defecto sale del perfil de cada equipo: la corrida de las portables lo apaga (TYCON_PROFILE=0)
  const perfilAntes = process.env.TYCON_PROFILE;
  delete process.env.TYCON_PROFILE;
  t.after(() => { if (perfilAntes === undefined) delete process.env.TYCON_PROFILE; else process.env.TYCON_PROFILE = perfilAntes; });
  for (const eq of equipos) {
    const w = mundo();
    fs.writeFileSync(path.join(w.tree, 'team-profile.json'), JSON.stringify({ integrations: { platform: { default: eq.defecto } } }));
    fs.writeFileSync(path.join(w.tree, 'team-repos.json'), JSON.stringify({ version: 1, ...Object.fromEntries(['public', 'profile', 'operations', 'maintainers'].map((k) => [k, { platform: eq.plataforma, org: 'acme', project: eq.proyecto, repo: 'harness' }])) }));
    const base = { home: w.home, arbol: w.tree, maquina: () => ({ otra: false }), folder: tmp('prk-copia-'), leer: leido({ draft: true }) };
    // (revisor de seguridad) un repo con comillas, `$` o un JSON no sale entre las comillas de un comando que lee un agente
    const raros = ['a/b" ; x #', '{"platform":"github","org":"$(x)/y","repo":"z"}', '../x', 'a/../c'];
    eq.sinComando.push(...raros);
    const escritos = [...(eq.proyecto ? [`acme/${eq.proyecto}/harness`, 'acme/harness', `${eq.proyecto}/harness`, 'Producto/Backend', 'acme/Producto/Backend'] : ['acme/harness', 'Producto/Backend']), ...raros];
    // con el cuidador apagado, prendido (el repo no es suyo) y con el pedido en borrador
    for (const vivo of [false, true]) {
      if (vivo) cuidadorVivo(w);
      for (const escrito of escritos) {
        const que = `${eq.defecto} ${eq.proyecto || ''} «${escrito}»`;
        const r = await K.handoff({ ...base, repo: escrito, number: 7 });
        assert.strictEqual(r.code, 1, `${que}: ${r.text}`);
        const literal = /pr-wait --repo "([^"]+)" --number 7 --ci\)/.exec(r.text);
        if (!literal) {
          // un repo que pr-wait no sabría leer no se sugiere como comando: se pide entero
          assert.ok(eq.sinComando.includes(escrito), `${que} no sugirió un comando: ${r.text}`);
          assert.match(r.text, /pr-wait --repo <organización>\/<proyecto>\/<repo> --number 7 --ci/, r.text);
          assert.ok(r.text.includes(`«${escrito}»`), r.text);
          continue;
        }
        assert.ok(!eq.sinComando.includes(escrito), `${que} sugirió ${literal[1]}, que pr-wait no lee`);
        // el que se sugiere, pr-wait lo acepta y lo lee: con su identidad entera, o como texto donde la plataforma lo nombra así
        const vistos = [];
        const leer = async (number, repo) => { vistos.push(repo); return { ok: true, value: { number, state: 'merged' } }; };
        const espera = await prWait({ rest: [], repo: literal[1], number: '7', ci: true }, { leer, tree: w.tree, codeChanged: () => false });
        assert.deepStrictEqual(espera, { code: 0, text: 'merged' }, `${que} → ${literal[1]}`);
        if (eq.texto.includes(escrito)) assert.strictEqual(vistos[0], escrito, que);
        else assert.ok(vistos[0] && vistos[0].org && vistos[0].repo && (eq.plataforma !== 'azure' || vistos[0].project), `${que} → ${literal[1]} se leyó sin identidad: ${JSON.stringify(vistos[0])}`);
      }
    }
  }
});

// 🔴 Falla con: el rojo o el choque de un pedido traspasado llega a la coordinadora sin decir dónde arreglarlo, el aviso
//    manda a una carpeta que ya tomó otra ficha, lo avisado antes del traspaso no se repite con él, el borrador traspasado
//    calla, o el traspaso queda anotado después de que el pedido entró.
test('T980b PrKeeper_HandedOffPr_NoticeSaysWhereToFixAndForgetsItWhenMerged @T-980 — el aviso dice quién lo dejó y cómo abrir la sesión que lo arregla', async () => {
  const w = mundo();
  const folder = tmp('prk-copia-');
  cuidadorVivo(w);
  const choca = [pr(7, { mergeState: 'conflict', ciState: 'FAILURE' }), pr(9, { mergeState: 'conflict' })];
  // avisado antes del traspaso
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, choca), readOne: sinLeer, ramaDe: () => 'wt/7' });
  assert.strictEqual(K.takeNotices({ home: w.home }).length, 3);
  assert.strictEqual((await K.handoff({ home: w.home, arbol: w.tree, maquina: () => ({ otra: false }), leer: leido(), folder, session: 'Ana', task: 'T-1', repo: REPO, number: 7 })).code, 0);
  // entre el traspaso y la vuelta siguiente, lo entregado del 7 ya no sale (vuelve con el traspaso); el del 9, sí (T-1402)
  assert.deepStrictEqual(K.currentNotices({ home: w.home }).map((l) => l.split(' ')[1]), ['9']);
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, choca), readOne: sinLeer, ramaDe: () => 'wt/7' });
  const lineas = K.takeNotices({ home: w.home });
  const del7 = lineas.filter((l) => /^pedido 7 /.test(l));
  assert.strictEqual(del7.length, 2, lineas.join('\n'));
  for (const l of del7) {
    assert.ok(l.includes(` · wt/7 · lo traspasó Ana (T-1) al abrirlo: si ya cerró, el arreglo va a una sesión nueva en su carpeta — node "${path.join(ROOT, 'scripts', 'tools', 'coordination.js')}" open --cwd "${path.resolve(folder)}" -- <qué arreglar>`), l);
  }
  // el de otro pedido, ya avisado, no se repite
  assert.strictEqual(lineas.some((l) => /^pedido 9 /.test(l)), false, lineas.join('\n'));
  // los vigentes que oye una coordinadora nueva (T-1402): los del 7 son los de ahora, con el traspaso, no los de antes
  const vigentes = K.currentNotices({ home: w.home });
  assert.deepStrictEqual(vigentes.filter((l) => /^pedido 7 /.test(l)).sort(), del7.slice().sort(), vigentes.join('\n'));
  assert.strictEqual(vigentes.filter((l) => /^pedido 9 /.test(l)).length, 1);
  // con el cuidador parado, sent.json no se pone al día: no se dicen
  const latido = path.join(K.dirDe(w.home), 'keeper.json');
  const conLatido = fs.readFileSync(latido, 'utf8');
  fs.rmSync(latido);
  assert.deepStrictEqual(K.currentNotices({ home: w.home }), []);
  fs.writeFileSync(latido, conLatido);
  // la carpeta tomó otra ficha: el aviso no la ofrece
  const t = K.handoffs({ home: w.home })[0];
  fs.writeFileSync(path.join(K.dirDe(w.home), 'handoffs', `${encodeURIComponent(REPO)}#7.json`), JSON.stringify({ ...t, main: '/repos/harness' }));
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(7, { mergeState: 'conflict', sourceCommit: 'b'.repeat(40) })]), readOne: sinLeer, ramaDe: () => 'wt/otra' });
  const [otra] = K.takeNotices({ home: w.home });
  assert.ok(otra.endsWith('en una copia nueva de su rama (su carpeta ya no está en wt/7) — node "' + path.join(ROOT, 'scripts', 'tools', 'coordination.js') + '" open --repo "/repos/harness" --branch wt/7 -- <qué arreglar>'), otra);
  // pasó a borrador: se avisa que nadie lo mira
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(7, { draft: true, sourceCommit: 'c'.repeat(40) })]), readOne: sinLeer, ramaDe: () => 'wt/7' });
  const [borrador] = K.takeNotices({ home: w.home });
  assert.match(borrador, /^pedido 7 \(harness\) está en borrador y su sesión lo traspasó: el cuidador no mira borradores/);
  // entró: el traspaso se olvida
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, []), readOne: async () => ({ ok: true, value: { state: 'merged', mergeCommit: 'c'.repeat(40) } }) });
  assert.deepStrictEqual(K.handoffs({ home: w.home }), []);
});

// ── historia 10.9: antes de relanzar la CI por un rojo de azar, el cuidador trae main ──

test('T14 Keeper_RandomRed_UpdatesBeforeRerun — trae main antes de relanzar; al día relanza; si no puede, avisa @story-10.9 @ac-15 @ac-18', async () => {
  // traer main sale bien: corre la CI de nuevo, así que no relanza además
  const w = mundo();
  const a = opsDePrueba();
  await pasar({ home: w.home, tree: w.tree, ops: a.ops, refresh: conFoto(w, [pr(90, { ciState: 'FAILURE' })]), readOne: sinLeer });
  assert.deepStrictEqual(a.llamadas.filter((l) => !l.startsWith('why')), ['files {"number":90}', `update {"number":90,"expectedHead":"${'a'.repeat(40)}"}`]);
  assert.match(K.takeNotices({ home: w.home })[0], /pedido 90 \(harness\) tenía un rojo que la CI no explica .*: traje main a su rama antes de relanzar \(lo hizo el cuidador; corre su CI de nuevo\)/);
  // ya estaba al día: relanza como siempre
  const w2 = mundo();
  const b = opsDePrueba({ update: YA_AL_DIA });
  await pasar({ home: w2.home, tree: w2.tree, ops: b.ops, refresh: conFoto(w2, [pr(91, { ciState: 'FAILURE' })]), readOne: sinLeer });
  assert.deepStrictEqual(b.llamadas.filter((l) => l.startsWith('rerun')), [`rerun {"number":91,"commit":"${'a'.repeat(40)}","runs":[11]}`]);
  assert.match(K.takeNotices({ home: w2.home })[0], /relancé lo que falló/);
  // traer main falla por otra cosa: no relanza y dice qué hacer
  const w3 = mundo();
  const c = opsDePrueba({ update: { ok: false, reason: 'rechazado', detail: 'gh: merge conflict between base and head (HTTP 422)' } });
  await pasar({ home: w3.home, tree: w3.tree, ops: c.ops, refresh: conFoto(w3, [pr(92, { ciState: 'FAILURE' })]), readOne: sinLeer });
  assert.ok(!c.llamadas.some((l) => l.startsWith('rerun')), c.llamadas.join('\n'));
  assert.match(K.takeNotices({ home: w3.home })[0], /pedido 92 \(harness\) tiene un rojo que la CI no explica .* y no pude traer main antes de relanzarlo \(gh: merge conflict.*\): traelo a mano y empujá/);
});

test('T15 Keeper_RandomRed_WithApproval_NoUpdate — con constancia no trae main y relanza @story-10.9 @ac-16', async () => {
  const w = mundo();
  const { llamadas, ops } = opsDePrueba({ files: { ok: true, value: ['.github/control-changes/2026-12-16-x.json', 'scripts/a.js'] } });
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(93, { ciState: 'FAILURE' })]), readOne: sinLeer });
  assert.ok(!llamadas.some((l) => l.startsWith('update')), 'con constancia no trae main');
  assert.deepStrictEqual(llamadas.filter((l) => l.startsWith('rerun')).length, 1);
  // sin poder ver los archivos tampoco lo trae: relanza
  const w2 = mundo();
  const b = opsDePrueba({ files: { ok: false, reason: 'red', detail: 'sin red' } });
  await pasar({ home: w2.home, tree: w2.tree, ops: b.ops, refresh: conFoto(w2, [pr(94, { ciState: 'FAILURE' })]), readOne: sinLeer });
  assert.ok(!b.llamadas.some((l) => l.startsWith('update')));
  assert.strictEqual(b.llamadas.filter((l) => l.startsWith('rerun')).length, 1);
});

test('Keeper_RandomRed_BringMainOnce_ThenNotices (10.9) — trae main una vez; si la punta nueva vuelve en rojo, avisa @story-10.9 @ac-15 @ac-18', async () => {
  // 🔴 mutación: traer main sin contarlo como el relanzamiento (traía main en cada vuelta y nunca avisaba)
  const w = mundo();
  const a = opsDePrueba();
  await pasar({ home: w.home, tree: w.tree, ops: a.ops, refresh: conFoto(w, [pr(95, { ciState: 'FAILURE' })]), readOne: sinLeer });
  K.takeNotices({ home: w.home });
  await pasar({ home: w.home, tree: w.tree, ops: a.ops, refresh: conFoto(w, [pr(95, { ciState: 'FAILURE', sourceCommit: 'e'.repeat(40) })]), readOne: sinLeer });
  assert.strictEqual(a.llamadas.filter((l) => l.startsWith('update')).length, 1, a.llamadas.join('\n'));
  assert.ok(!a.llamadas.some((l) => l.startsWith('rerun')));
  assert.ok(K.takeNotices({ home: w.home }).some((x) => /pedido 95 \(harness\) volvió a salir en rojo después de traer main.*no es azar, miralo/.test(x)));
  // traer main falló: en la vuelta siguiente, con la misma punta, tampoco relanza
  const w2 = mundo();
  const b = opsDePrueba({ update: { ok: false, reason: 'red', detail: 'ECONNRESET' } });
  for (let i = 0; i < 2; i++) await pasar({ home: w2.home, tree: w2.tree, ops: b.ops, refresh: conFoto(w2, [pr(96, { ciState: 'FAILURE' })]), readOne: sinLeer });
  assert.ok(!b.llamadas.some((l) => l.startsWith('rerun')), b.llamadas.join('\n'));
});

test('Keeper_RandomRed_GreenAfterBring_NextRedIsNew (10.9) — si traer main dejó la CI en verde, un rojo de azar posterior vuelve a contar como azar @story-10.9 @ac-17', async () => {
  const w = mundo();
  const a = opsDePrueba();
  const t0 = Date.now();
  await pasar({ home: w.home, tree: w.tree, now: t0, ops: a.ops, refresh: conFoto(w, [pr(90, { ciState: 'FAILURE', sourceCommit: 'a'.repeat(40) })]), readOne: sinLeer });
  await pasar({ home: w.home, tree: w.tree, now: t0 + 3600e3, ops: a.ops, refresh: conFoto(w, [pr(90, { ciState: 'SUCCESS', sourceCommit: 'b'.repeat(40) })]), readOne: sinLeer });
  K.takeNotices({ home: w.home });
  a.llamadas.length = 0;
  await pasar({ home: w.home, tree: w.tree, now: t0 + 3 * 86400e3, ops: a.ops, refresh: conFoto(w, [pr(90, { ciState: 'FAILURE', sourceCommit: 'c'.repeat(40) })]), readOne: sinLeer });
  const avisos = JSON.stringify(K.takeNotices({ home: w.home }));
  assert.doesNotMatch(avisos, /no es azar/, avisos);
  assert.ok(a.llamadas.some((l) => l.startsWith('update') || l.startsWith('rerun')), a.llamadas.join('\n'));
});

// 🔴 Falla con: al entrar el pedido traspasado, la carpeta de la sesión que lo traspasó quedaba en el disco para siempre;
// se juntaban decenas y la oficina las recorría con git (T-1905).
test('T-1905 PrKeeper_PedidoTraspasadoQueEntro_MandaSuCarpetaALaPapelera @ficha-T-1905 — al verlo entrar pide mandar su carpeta a la Papelera; uno cerrado sin entrar, no', async () => {
  const w = mundo();
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(31), pr(32)]), readOne: sinLeer });
  const traspasos = path.join(K.dirDe(w.home), 'handoffs');
  fs.mkdirSync(traspasos, { recursive: true });
  for (const n of [31, 32]) fs.writeFileSync(path.join(traspasos, `${encodeURIComponent(REPO)}#${n}.json`), JSON.stringify({ repo: REPO, number: n, folder: `/repos/harness--wt-${n}`, branch: `wt/${n}`, session: `S${n}`, at: new Date().toISOString() }));
  const pedidas = [];
  const r = await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, []),
    readOne: async (repo, n) => ({ ok: true, value: { state: n === 31 ? 'merged' : 'closed', mergeCommit: n === 31 ? 'c'.repeat(40) : null, commitMessages: [] } }),
    aLaPapelera: (folder, o) => { pedidas.push({ folder, home: o.home }); return { trashed: true }; } });
  assert.ok(r.ok, r.problems.join(' · '));
  assert.deepStrictEqual(pedidas, [{ folder: '/repos/harness--wt-31', home: w.home }]);
  // la falla al moverla se dice y no corta la vuelta
  await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(33)]), readOne: sinLeer });
  fs.writeFileSync(path.join(traspasos, `${encodeURIComponent(REPO)}#33.json`), JSON.stringify({ repo: REPO, number: 33, folder: '/repos/harness--wt-33', branch: 'wt/33', at: new Date().toISOString() }));
  const r2 = await pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, []),
    readOne: async () => ({ ok: true, value: { state: 'merged', mergeCommit: 'd'.repeat(40), commitMessages: [] } }),
    aLaPapelera: () => { throw new Error('disco lleno'); } });
  assert.strictEqual(r2.closed, 1);
  assert.match(r2.problems.join(' · '), /pedido 33: no pude mandar su carpeta a la Papelera \(disco lleno\)/);
});

// ── T-2045, T-2047 y T-2042: la punta, la CI y el código vigentes ───────────────────────────────────────────────────
test('T2045 PrFixes_Rerun_HeadMoved_DoesNotRerunTheOldOne @T-2045 — si la punta del pedido cambió, no relanza la corrida vieja', async () => {
  // 🔴 mutación: sacar la lectura de la punta en relanzar (la corrida vieja comparte el grupo de concurrencia con la de la
  //    punta nueva y la cancela: #3216, 22/12)
  const d = tmp('prk-toy-');
  const vieja = 'a'.repeat(40);
  const nueva = 'c'.repeat(40);
  const st = path.join(d, 'st.json');
  fs.writeFileSync(st, JSON.stringify({
    pulls: { [REPO]: [{ number: 5, state: 'open', head: { ref: 'wt/5', sha: nueva } }] },
    runs: { [REPO]: [{ id: 11, workflow_id: 1, head_sha: vieja, status: 'completed', conclusion: 'failure', created_at: '2026-12-22T09:00:00Z' }] },
  }));
  const P = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
  const o = { env: { ...process.env, HOME: d, TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: st }, repo: { platform: 'github', org: 'acme', repo: 'harness' } };
  const r = await P.run('ci.rerun', { number: 5, commit: vieja, runs: [11] }, o);
  assert.deepStrictEqual([r.ok, r.reason], [false, 'rechazado'], JSON.stringify(r));
  assert.match(r.detail, /la punta del pedido #5 cambió \(aaaaaaaaa → ccccccccc\)/);
  const sinNumero = await P.run('ci.rerun', { commit: vieja, runs: [11] }, o);
  assert.deepStrictEqual([sinNumero.ok, sinNumero.reason], [false, 'rechazado'], 'sin el número no sabe si sigue siendo la punta');
  assert.strictEqual(JSON.parse(fs.readFileSync(st, 'utf8')).reruns, undefined, 'no relanzó nada');
  // con la punta igual, sí
  const ya = JSON.parse(fs.readFileSync(st, 'utf8'));
  ya.pulls[REPO][0].head.sha = vieja;
  fs.writeFileSync(st, JSON.stringify(ya));
  assert.deepStrictEqual((await P.run('ci.rerun', { number: 5, commit: vieja, runs: [11] }, o)).value, { rerun: [11] });
});

test('T2047 PrFixes_ManualRun_IsNotTheCiOfThePr @T-2047 — una corrida a mano en rojo no es un rojo del pedido', async () => {
  // 🔴 mutación: sacar el filtro de `workflow_dispatch` de vigentesDe (la parcial de Windows en rojo sale «azar», y el
  //    cuidador trae main y relanza la CI entera de un pedido cuya CI se canceló a propósito: #3228, 22/12)
  const d = tmp('prk-toy-');
  const head = 'a'.repeat(40);
  const st = path.join(d, 'st.json');
  fs.writeFileSync(st, JSON.stringify({
    pulls: { [REPO]: [{ number: 5, state: 'open', head: { ref: 'wt/5', sha: head } }] },
    runs: { [REPO]: [
      { id: 17, workflow_id: 1, event: 'pull_request', head_sha: head, status: 'completed', conclusion: 'cancelled', created_at: '2026-12-22T10:00:00Z' },
      { id: 18, workflow_id: 2, event: 'workflow_dispatch', head_sha: head, status: 'completed', conclusion: 'failure', created_at: '2026-12-22T09:00:00Z' },
    ] },
    jobs: { 18: [{ id: 81, name: 'Windows · named-suites-1-of-2 (parcial, no cuenta como noche)', conclusion: 'failure' }] },
    job_logs: { 81: 'The runner has received a shutdown signal.' },
  }));
  const P = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
  const o = { env: { ...process.env, HOME: d, TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: st }, repo: { platform: 'github', org: 'acme', repo: 'harness' } };
  const por = await P.run('ci.why', { commit: head }, o);
  assert.strictEqual(por.value.kind, 'cancelado', JSON.stringify(por));
  const r = await P.run('ci.rerun', { number: 5, commit: head, runs: [18] }, o);
  assert.deepStrictEqual([r.ok, r.reason], [false, 'no_encontrado'], 'la corrida a mano no se relanza');
  assert.strictEqual(JSON.parse(fs.readFileSync(st, 'utf8')).reruns, undefined);
});

test('T2047 PrKeeper_CancelledCi_DoesNotBringMain @T-2047 — atrasado y con la CI cancelada, no trae main', async () => {
  // 🔴 mutación: sacar el caso `cancelado` antes de traer el destino (traerlo corre la CI que alguien cortó a propósito)
  const w = mundo();
  const { llamadas, ops } = opsDePrueba({ why: { ok: true, value: { kind: 'cancelado', text: 'las ejecuciones en rojo de esa punta se cancelaron', jobs: [] } } });
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(72, { mergeStatus: 'BEHIND', ciState: 'FAILURE' })]), readOne: sinLeer });
  assert.deepStrictEqual(llamadas.filter((l) => /^(update|rerun)/.test(l)), [], llamadas.join('\n'));
  assert.match(K.takeNotices({ home: w.home }).join('\n'), /pedido 72 \(harness\) le falta lo último de su destino y tiene la CI cancelada: no traigo main/);
  // atrasado y en verde, sí lo trae: el caso nuevo es sólo el de la CI cancelada
  const w2 = mundo();
  const o2 = opsDePrueba();
  await pasar({ home: w2.home, tree: w2.tree, ops: o2.ops, refresh: conFoto(w2, [pr(73, { mergeStatus: 'BEHIND' })]), readOne: sinLeer });
  assert.strictEqual(o2.llamadas.filter((l) => l.startsWith('update')).length, 1, o2.llamadas.join('\n'));
});

test('T2042 PrKeeper_Run_CodeChanged_LeavesAndSaysWhy @T-2042 — si su código cambió en el disco, suelta el puesto y dice por qué', async () => {
  // 🔴 mutación: sacar el chequeo de `codigoCambio` de run (el cuidador sigue días con el código del día en que arrancó)
  const w = mundo();
  let vueltas = 0;
  let mirado = 0;
  const r = await K.run({ home: w.home, maquina: () => ({ otra: false }), intervalo: 1, sleep: async () => {}, coordinadora: () => true,
    vuelta: async () => { vueltas += 1; return { ok: true, problems: [], open: 0, closed: 0, notices: 0 }; },
    codigoCambio: () => { mirado += 1; return mirado > 1; }, vueltas: 5 });
  assert.strictEqual(vueltas, 1, 'la vuelta siguiente no corre con el código viejo');
  assert.strictEqual(r.code, 0);
  assert.match(r.text, /mi código cambió en el disco.*no es una caída/);
  assert.strictEqual(K.alive({ home: w.home }), null, 'soltó el puesto: el próximo arranque lo toma');
  // sin pasarle la función, usa la de la espera de pedidos: un módulo cargado que cambia de fecha la dispara
  const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
  const mod = path.join(tmp('prk-codigo-'), 'm.js');
  fs.writeFileSync(mod, 'module.exports = 1;\n');
  require(mod);
  const cambio = C.codeChangedSince();
  assert.strictEqual(cambio(), false);
  fs.utimesSync(mod, new Date(), new Date(Date.now() + 60000));
  assert.strictEqual(cambio(), true);
});

test('T2045 PrFixes_Rerun_HeadUnread_DoesNotRerun @T-2045 — sin poder leer la punta del pedido, no relanza: no la da por igual', async () => {
  // 🔴 mutación: tomar una punta sin leer como «no cambió» (relanzaría a ciegas la corrida de una punta que pudo quedar vieja)
  const d = tmp('prk-toy-');
  const head = 'a'.repeat(40);
  const st = path.join(d, 'st.json');
  fs.writeFileSync(st, JSON.stringify({
    // el pedido 5 viene con una punta que no es un commit (el gh de juguete la toma de `shas`); el 6 no existe (la lectura falla)
    pulls: { [REPO]: [{ number: 5, state: 'open', head: { ref: 'wt/5' } }] },
    shas: { 'wt/5': 'sin-punta' },
    runs: { [REPO]: [{ id: 11, workflow_id: 1, head_sha: head, status: 'completed', conclusion: 'failure', created_at: '2026-12-22T09:00:00Z' }] },
  }));
  const P = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
  const o = { env: { ...process.env, HOME: d, TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: st }, repo: { platform: 'github', org: 'acme', repo: 'harness' } };
  const sinPunta = await P.run('ci.rerun', { number: 5, commit: head, runs: [11] }, o);
  assert.deepStrictEqual([sinPunta.ok, sinPunta.reason], [false, 'no_medido'], JSON.stringify(sinPunta));
  assert.match(sinPunta.detail, /el pedido #5 sin su punta/);
  const noSeLee = await P.run('ci.rerun', { number: 6, commit: head, runs: [11] }, o);
  assert.strictEqual(noSeLee.ok, false, JSON.stringify(noSeLee));
  assert.strictEqual(JSON.parse(fs.readFileSync(st, 'utf8')).reruns, undefined, 'no relanzó nada');
});

test('T2047 PrKeeper_WhyFails_BehindStillBringsMain @T-2047 — sin poder leer por qué está en rojo, el atrasado se trae como antes', async () => {
  // 🔴 mutación: tratar un `why` que falla como CI cancelada (el pedido atrasado se quedaría sin traer main)
  const w = mundo();
  const { llamadas, ops } = opsDePrueba({ why: { ok: false, reason: 'red', detail: 'GitHub no contestó' } });
  await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(74, { mergeStatus: 'BEHIND', ciState: 'FAILURE' })]), readOne: sinLeer });
  assert.strictEqual(llamadas.filter((l) => l.startsWith('why')).length, 1, 'lo intentó leer una vez');
  assert.strictEqual(llamadas.filter((l) => l.startsWith('update')).length, 1, llamadas.join('\n'));
  assert.ok(!llamadas.some((l) => l.startsWith('rerun')), 'sin saber por qué, no relanza');
});

// 🔴 mutación: que el traspaso borre de sent.json lo ya avisado (la vuelta en curso lo vuelve a escribir con lo que leyó
// al empezar, y el rojo del traspasado no se avisa más).
test('PrKeeper_HandoffDuringALap_TheRedIsNoticedAgain — el traspaso cae en medio de una vuelta: lo ya avisado sale de nuevo, una sola vez y con el traspaso', async () => {
  const w = mundo();
  cuidadorVivo(w);
  const choca = [pr(7, { mergeState: 'conflict' })];
  const vuelta = (refresh = conFoto(w, choca)) => pasar({ home: w.home, tree: w.tree, refresh, readOne: sinLeer, ramaDe: () => 'wt/7' });
  await vuelta();
  assert.strictEqual(K.takeNotices({ home: w.home }).length, 1);
  await vuelta(async () => {
    await conFoto(w, choca)();
    const t = await K.handoff({ home: w.home, arbol: w.tree, maquina: () => ({ otra: false }), leer: leido(), folder: tmp('prk-copia-'), session: 'Ana', repo: REPO, number: 7 });
    assert.strictEqual(t.code, 0, t.text);
  });
  await vuelta();
  await vuelta();
  const avisos = K.takeNotices({ home: w.home });
  assert.strictEqual(avisos.length, 1, avisos.join('\n'));
  assert.match(avisos[0], /^pedido 7 .*lo traspasó Ana/);
});

// 🔴 mutación: anotar en el traspaso la hora en que empezó deja sin repetir lo que avisó una vuelta mientras se leía el pedido.
test('PrKeeper_LapDuringTheHandoff_TheRedIsNoticedAgain — una vuelta entera cae mientras el traspaso lee el pedido: su aviso sale de nuevo con el traspaso', async () => {
  const w = mundo();
  cuidadorVivo(w);
  const vuelta = () => pasar({ home: w.home, tree: w.tree, refresh: conFoto(w, [pr(7, { mergeState: 'conflict' })]), readOne: sinLeer, ramaDe: () => 'wt/7' });
  const leer = async (...a) => { await new Promise((r) => { setTimeout(r, 5); }); await vuelta(); return leido()(...a); };
  const t = await K.handoff({ home: w.home, arbol: w.tree, maquina: () => ({ otra: false }), leer, folder: tmp('prk-copia-'), session: 'Ana', repo: REPO, number: 7 });
  assert.strictEqual(t.code, 0, t.text);
  assert.doesNotMatch(K.takeNotices({ home: w.home }).join('\n'), /lo traspasó/);
  await vuelta();
  await vuelta();
  const avisos = K.takeNotices({ home: w.home });
  assert.strictEqual(avisos.length, 1, avisos.join('\n'));
  assert.match(avisos[0], /^pedido 7 .*lo traspasó Ana/);
});

// 🔴 mutación: esperar a ver la CI corriendo entre las dos vueltas calla el rojo que volvió antes de la siguiente.
test('PrKeeper_RerunFailsBeforeTheNextLap_Notices — lo relanzado vuelve a fallar entre dos vueltas: se avisa una vez', async () => {
  const w = mundo();
  const { llamadas, ops } = opsDePrueba({ update: YA_AL_DIA });
  const vuelta = () => pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(43, { ciState: 'FAILURE' })]), readOne: sinLeer });
  await vuelta();
  assert.match(K.takeNotices({ home: w.home })[0], /relancé lo que falló/);
  await vuelta();
  await vuelta();
  assert.strictEqual(llamadas.filter((l) => l.startsWith('rerun')).length, 1, 'una vez por punta');
  const avisos = K.takeNotices({ home: w.home });
  assert.strictEqual(avisos.length, 1, avisos.join('\n'));
  assert.match(avisos[0], /volvió a salir en rojo después de relanzarlo: no es azar, miralo/);
});

// 🔴 mutación: contar como relanzado lo que la plataforma no dejó relanzar dice «volvió a salir en rojo» de algo que no corrió.
test('PrKeeper_RerunRefused_NeverSaysItCameBackRed — lo que no se pudo relanzar no «volvió a salir en rojo»', async () => {
  const w = mundo();
  const { ops } = opsDePrueba({ update: YA_AL_DIA, rerun: { ok: false, reason: 'red', detail: 'ECONNRESET' } });
  for (let i = 0; i < 2; i++) await pasar({ home: w.home, tree: w.tree, ops, refresh: conFoto(w, [pr(44, { ciState: 'FAILURE' })]), readOne: sinLeer });
  const avisos = K.takeNotices({ home: w.home });
  assert.strictEqual(avisos.length, 1, avisos.join('\n'));
  assert.match(avisos[0], /no pude relanzarlo \(ECONNRESET\)/);
});
