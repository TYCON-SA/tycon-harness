'use strict';
/**
 * pre-push-ci-queue.test.js — el freno de empujes (scripts/hooks/pre-push-ci-queue.js) y su lugar en el pre-push global.
 *
 * EL CASO. Con muchos empujes a la vez, la CI apila ejecuciones y ningún pedido termina (21/11, 23/11 y 7/12, con 24
 * esperando y la cola una hora quieta). Con 3 pedidos del arnés con la CI en marcha, una rama más no sale.
 *
 * QUÉ FIJA:
 *   · qué cuenta: pedidos abiertos distintos con alguna ejecución en cola o en curso, también las que nombran el pedido y
 *     no la rama; no main, ni la cola de merge, ni un pedido cerrado; el pedido de la rama que se empuja no suma una
 *     ejecución, pero ocupa su lugar para las demás ramas del mismo empuje; la de un pedido en borrador cuenta sólo en
 *     curso (en cola no, y sin estado sí);
 *   · con 3 no sale y el aviso dice cuántos y cuáles; con 2, sale callado; un empuje con más ramas que el tope dice que
 *     se empuje de a menos;
 *   · el tope sale del perfil del equipo (`coordination.max_running_prs`): con 8, el cuarto sale y el aviso dice 8; sin
 *     la clave, con un valor que no es un entero de 1 a 50 o sin perfil, 3 (lo rechazado queda en ci-queue.log); el
 *     archivo de la máquina no lo sube;
 *   · una ejecución en cola hace más de 2 horas, con otra más nueva ya en curso, está colgada y no cuenta: su pedido no
 *     ocupa lugar, la rama que se empuja con sólo una colgada suma como nueva, el aviso las nombra y el empuje que sale
 *     por no contar las de otros lo dice; una en curso, una sin hora, una de menos de 2 horas, cualquiera si no hay otra
 *     más nueva en curso o si el reloj no es de fiar, cuentan como siempre;
 *   · otro repo, otra organización, borrar una rama o empujar sólo una marca no lo tocan, y no se le pregunta a nadie;
 *   · sin poder preguntar (el repo no declarado, la plataforma que no contesta, ejecuciones que no dicen de qué son),
 *     sale con una línea de aviso, que queda en ci-queue.log;
 *   · pregunta por la capa de plataforma: la cola con el conector del repo y los pedidos sin leer sus controles;
 *   · la cuenta guardada 60 segundos sólo dice que no: si con ella el empuje saldría, se pregunta de nuevo; un «no pude
 *     contar» no se guarda; el archivo de paso que dejó un proceso cortado se borra; el tope de 15 segundos, y el corte
 *     del empuje por una señal, cortan también a los procesos que la pregunta lanzó;
 *   · de punta a punta sobre un árbol con la forma del arnés instalado (sin .git), sin inyectar nada: reconoce el repo
 *     y la máquina, cuenta, frena con el código de espera y deja el registro;
 *   · el pre-push global lo llama antes de las reglas del repo; su «espera» frena el empuje y un error suyo no.
 * Nada sale a la red: el programa de la plataforma es de mentira (y en las pruebas de una sola función, también la capa
 * de plataforma), igual que el arnés del cableado; todo en carpetas de mkdtemp.
 * Correr: node --test scripts/tests/pre-push-ci-queue.test.js   (~12 s)
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { emptyGitConfig } = require('./lib/empty-git-config.js');
const { spawn, spawnSync } = require('child_process');

const Q = require('../hooks/pre-push-ci-queue.js');
const RAIZ = path.join(__dirname, '..', '..');
const DISPATCHER = path.join(RAIZ, 'scripts', 'hooks', 'git-pre-push-global.sh');

const SHA = 'a'.repeat(40);
const ZERO = '0'.repeat(40);
const push = (branch, sha = SHA) => `refs/heads/${branch} ${sha} refs/heads/${branch} ${ZERO}\n`;
const abierto = (number, sourceBranch) => ({ number, sourceBranch });
const tmp = (nombre) => fs.mkdtempSync(path.join(os.tmpdir(), `ci-queue-${nombre}-`));
const borrar = (dir) => fs.rmSync(dir, { recursive: true, force: true });

test('pushedBranches_SoloLasRamasQueSeEmpujan', () => {
  const input = push('wt/a') + `refs/heads/vieja ${ZERO} refs/heads/vieja ${SHA}\n` + `refs/tags/v1 ${SHA} refs/tags/v1 ${ZERO}\n\n`;
  assert.deepStrictEqual(Q.pushedBranches(input), ['wt/a'], 'ni la rama que se borra ni la marca');
  // una ref local con espacios (HEAD@{1 minute ago}) se lee igual: los campos se toman desde el final
  assert.deepStrictEqual(Q.pushedBranches(`HEAD@{1 minute ago} ${SHA} refs/heads/wt/x ${ZERO}\n`), ['wt/x']);
});

test('countRunning_CuentaPedidosDistintosConEjecucionEnMarcha', () => {
  const open = [abierto(10, 'wt/a'), abierto(11, 'wt/b'), abierto(12, 'wt/c'), abierto(13, 'wt/yo')];
  const runs = [
    { branch: 'wt/a' }, { branch: 'wt/a', changeRequest: 10 },   // dos del mismo pedido: uno
    { changeRequest: 11 },                                         // nombra el pedido y no la rama
    { branch: 'main' }, { branch: 'cola', mergeQueue: true, changeRequest: 12 },   // main sin pedido y la cola de merge, no
    { branch: 'wt/yo' }, { changeRequest: 13 },                    // el pedido de la rama que se empuja, no
    { branch: 'wt/cerrado' }, { changeRequest: 99 },               // sin pedido abierto, no
    { state: 'queued' },                                           // no dice de qué es: se cuenta aparte
  ];
  assert.deepStrictEqual(Q.countRunning({ runs, open, pushed: ['wt/yo', 'wt/nueva'] }), {
    running: [{ number: 10, branch: 'wt/a' }, { number: 11, branch: 'wt/b' }], mine: ['wt/yo'], unknown: 1,
  }, 'de las ramas que se empujan, dice cuáles ya tienen la CI en marcha');
});

test('countRunning_EjecucionDeMainQueNoNombraUnPedido_NoCuenta_YQuedaLaPrimeraHora', () => {
  // un pedido abierto desde el `main` de una copia ajena del repo: la ejecución de cada merge a main no es suya
  const open = [abierto(20, 'main'), abierto(21, 'wt/a')];
  assert.deepStrictEqual(Q.countRunning({ runs: [{ branch: 'main' }], open, pushed: ['wt/yo'] }), { running: [], mine: [], unknown: 0 });
  assert.deepStrictEqual(Q.countRunning({ runs: [{ branch: 'main', changeRequest: 20 }], open, pushed: ['wt/yo'] }).running, [{ number: 20, branch: 'main' }],
    'si la ejecución nombra el pedido, sí cuenta');
  const conHora = [{ branch: 'wt/a', since: '2026-12-07T10:30:00Z' }, { changeRequest: 21, since: '2026-12-07T10:00:00Z' }, { branch: 'wt/a', since: 'no es una hora' }];
  assert.deepStrictEqual(Q.countRunning({ runs: conHora, open, pushed: [] }).running, [{ number: 21, branch: 'wt/a', since: '2026-12-07T10:00:00Z' }]);
});

// 🔴 Falla con: una ejecución que la plataforma deja en cola sin máquina (8/12: dos, «queued» desde el día anterior, que
//    no se pueden cancelar) ocupando un lugar del tope para siempre. La que lleva más de 2 horas en cola, con otra más
//    nueva ya en curso, no cuenta.
test('countRunning_UnaEnColaHaceMasDeDosHorasConOtraMasNuevaEnCursoNoCuenta @T-623', () => {
  const NOW = Date.parse('2026-12-08T12:00:00Z');
  const open = [abierto(30, 'wt/a'), abierto(31, 'wt/b'), abierto(32, 'wt/c'), abierto(33, 'wt/yo'), abierto(34, 'wt/d')];
  const longAgo = '2026-12-07T22:20:00Z';
  const runs = [
    { branch: 'wt/a', state: 'queued', since: longAgo },                              // colgada: su pedido no cuenta
    { changeRequest: 31, state: 'queued', since: '2026-12-08T09:59:00Z' },            // colgada por un minuto, nombra el pedido
    { branch: 'wt/b', state: 'queued', since: longAgo },                              // …y otra más vieja del mismo pedido
    { branch: 'wt/c', state: 'queued', since: longAgo }, { branch: 'wt/c', state: 'running', since: '2026-12-08T11:50:00Z' },   // una colgada y una viva: cuenta
    { branch: 'wt/yo', state: 'queued', since: longAgo },                             // la rama que se empuja, con sólo una colgada
    { branch: 'wt/d', state: 'running', since: longAgo },                             // en curso hace horas: no es una colgada
    { state: 'queued', since: longAgo },                                              // no dice de qué es: se cuenta aparte, como siempre
  ];
  assert.deepStrictEqual(Q.countRunning({ runs, open, pushed: ['wt/yo'], now: NOW }), {
    running: [{ number: 32, branch: 'wt/c', since: '2026-12-08T11:50:00Z' }, { number: 34, branch: 'wt/d', since: longAgo }], mine: [], unknown: 1,
    stuck: [{ number: 30, branch: 'wt/a', since: longAgo }, { number: 31, branch: 'wt/b', since: longAgo }, { number: 33, branch: 'wt/yo', since: longAgo }],
  });
  assert.strictEqual(Q.STUCK_MS, 2 * 60 * 60 * 1000);
  // justo 2 horas, sin hora, con una hora que no se lee o sin estado: cuentan como siempre (ante la duda, cuenta)
  const moving = { branch: 'main', state: 'running', since: '2026-12-08T11:55:00Z' };
  const live = [
    { branch: 'wt/a', state: 'queued', since: '2026-12-08T10:00:00Z' }, { branch: 'wt/b', state: 'queued' },
    { branch: 'wt/c', state: 'queued', since: 'ayer' }, { branch: 'wt/d', since: longAgo }, moving,
  ];
  const counted = Q.countRunning({ runs: live, open, pushed: [], now: NOW });
  assert.deepStrictEqual(counted.running.map((p) => p.number), [30, 31, 32, 34]);
  assert.ok(!('stuck' in counted), 'sin colgadas, la clave no viene');
  // 🔴 la plataforma trabada entera: toda la cola espera hace horas y nada nuevo entró en curso. Ninguna está colgada:
  //    es justo cuando el tope hace falta
  const jammed = [0, 1, 2].map((i) => ({ branch: ['wt/a', 'wt/b', 'wt/c'][i], state: 'queued', since: longAgo }));
  assert.deepStrictEqual(Q.countRunning({ runs: jammed, open, pushed: [], now: NOW }).running.map((p) => p.number), [30, 31, 32], 'sin nada en curso, cuentan');
  const olderRunning = [...jammed, { branch: 'wt/d', state: 'running', since: '2026-12-07T20:00:00Z' }];
  assert.deepStrictEqual(Q.countRunning({ runs: olderRunning, open, pushed: [], now: NOW }).running.map((p) => p.number), [30, 31, 32, 34], 'con una en curso más vieja, también');
  // la prueba de que la plataforma reparte vale de cualquier clase: una de main o de la cola de merge más nueva y en curso
  for (const proof of [moving, { branch: 'cola', mergeQueue: true, state: 'running', since: '2026-12-08T11:55:00Z' }]) {
    assert.deepStrictEqual(Q.countRunning({ runs: [...jammed, proof], open, pushed: [], now: NOW }).stuck.map((p) => p.number), [30, 31, 32]);
  }
  // una hora posterior a la de esta máquina: el reloj no es de fiar y nada se da por colgado
  const ahead = [...jammed, { branch: 'main', state: 'running', since: '2026-12-08T12:30:00Z' }];
  assert.deepStrictEqual(Q.countRunning({ runs: ahead, open, pushed: [], now: NOW }).running.map((p) => p.number), [30, 31, 32]);
  // la rama que se empuja con una colgada y otra viva: es suya y la reemplaza; su colgada no se nombra
  const mineBoth = [{ branch: 'wt/yo', state: 'queued', since: longAgo }, { branch: 'wt/yo', state: 'running', since: '2026-12-08T11:50:00Z' }];
  assert.deepStrictEqual(Q.countRunning({ runs: mineBoth, open, pushed: ['wt/yo'], now: NOW }), { running: [], mine: ['wt/yo'], unknown: 0 });
});

const base = (extra = {}) => ({ remoteUrl: 'https://plataforma.invalid/acme/arnes.git', input: push('wt/yo'), top: '/r',
  repoOf: () => ({ platform: 'x', org: 'acme', repo: 'arnes' }), isOwner: () => true, ...extra });
const respuesta = (n, extra = [], abiertos = []) => ({ ok: true, open: [...Array.from({ length: n }, (_, i) => abierto(100 + i, `wt/p${i}`)), ...abiertos],
  runs: [...Array.from({ length: n }, (_, i) => ({ branch: `wt/p${i}` })), ...extra] });
const enMarcha = (n, extra = [], abiertos = []) => async () => respuesta(n, extra, abiertos);

test('decide_ConTresNoSaleYDiceCualesConDosSaleCallado', async () => {
  const tres = await Q.decide(base({ ask: enMarcha(3) }));
  assert.strictEqual(tres.code, 1);
  assert.match(tres.lines[0], /^⛔ EMPUJE EN ESPERA — hay 3 pedidos del arnés con su CI corriendo o esperando máquina, y el tope es 3: #100 \(wt\/p0\), #101 \(wt\/p1\), #102 \(wt\/p2\)\./);
  assert.ok(tres.lines.some((l) => /turno de la coordinadora/.test(l)));
  assert.ok(tres.lines.some((l) => /Nada salió/.test(l)));
  assert.deepStrictEqual(await Q.decide(base({ ask: enMarcha(2) })), { code: 0, lines: [] });
  assert.strictEqual(Q.MAX_RUNNING, 3);
  // con 2 y ejecuciones que no dicen de qué son: sale, y lo dice
  const dudosa = await Q.decide(base({ ask: enMarcha(2, [{ state: 'queued' }]) }));
  assert.strictEqual(dudosa.code, 0);
  assert.match(dudosa.lines[0], /1 ejecución\(es\) no dicen de qué pedido son/);
  // el aviso dice desde cuándo corre cada uno, si la plataforma lo dio
  const now = Date.parse('2026-12-07T12:00:00Z');
  const conHora = await Q.decide(base({ now, ask: async () => ({ ...respuesta(3), runs: [0, 1, 2].map((i) => ({ branch: `wt/p${i}`, since: '2026-12-07T10:25:00Z' })) }) }));
  assert.match(conHora.lines[0], /#100 \(wt\/p0, hace 95 min\), #101 \(wt\/p1, hace 95 min\)/);
});

// 🔴 Falla con: dos pedidos con una ejecución colgada y uno vivo: el tope daba 3 y nadie podía empujar durante horas.
test('decide_LasColgadasNoOcupanLugarYElAvisoLasNombra @T-623', async () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  const longAgo = '2026-12-07T22:20:00Z';
  const dir = tmp('colgadas');
  try {
    // dos colgadas y una viva: sale, lo dice y queda en el registro
    const twoHung = async () => ({ ok: true, open: [abierto(100, 'wt/p0'), abierto(101, 'wt/p1'), abierto(102, 'wt/p2')],
      runs: [{ branch: 'wt/p0', state: 'queued', since: longAgo }, { branch: 'wt/p1', state: 'queued', since: longAgo }, { branch: 'wt/p2', state: 'running', since: '2026-12-08T11:40:00Z' }] });
    const out = await Q.decide(base({ now, stateDir: dir, ask: twoHung }));
    assert.strictEqual(out.code, 0);
    assert.strictEqual(out.lines.length, 1);
    assert.match(out.lines[0], /^ℹ el freno de empujes no contó 2 pedido\(s\) con una ejecución que doy por colgada \(más de 2 horas en cola, con otras más nuevas ya en curso\): #100 \(wt\/p0, en cola hace 13 h\), #101 \(wt\/p1, en cola hace 13 h\)\. El empuje sale\./);
    assert.match(fs.readFileSync(path.join(dir, Q.LOG), 'utf8'), /salió wt\/yo sin contar colgadas: #100 /);
    // una colgada que no cambia nada (con ella tampoco se llegaba al tope): sale callado
    const oneHung = async () => ({ ok: true, open: [abierto(100, 'wt/p0'), abierto(101, 'wt/p1')],
      runs: [{ branch: 'wt/p0', state: 'queued', since: longAgo }, { branch: 'wt/p1', state: 'running', since: '2026-12-08T11:40:00Z' }] });
    assert.deepStrictEqual(await Q.decide(base({ now, stateDir: dir, ask: oneHung })), { code: 0, lines: [] });
    // tres vivas y una colgada: no sale, y el aviso dice cuál no contó
    const full = async () => ({ ok: true, open: [abierto(100, 'wt/p0'), abierto(101, 'wt/p1'), abierto(102, 'wt/p2'), abierto(103, 'wt/p3')],
      runs: [...[0, 1, 2].map((i) => ({ branch: `wt/p${i}`, state: 'running', since: '2026-12-08T11:40:00Z' })), { branch: 'wt/p3', state: 'queued', since: longAgo }] });
    const held = await Q.decide(base({ now, stateDir: dir, ask: full }));
    assert.strictEqual(held.code, 1);
    assert.match(held.lines[0], /hay 3 pedidos del arnés .* y el tope es 3: #100 \(wt\/p0, hace 20 min\)/);
    assert.ok(!/#103/.test(held.lines[0]), 'la colgada no está entre las que cuentan');
    assert.ok(held.lines.some((l) => /No cuento 1 con una ejecución que doy por colgada \(más de 2 horas en cola, con otras más nuevas ya en curso\): #103 \(wt\/p3, en cola hace 13 h\)\./.test(l)), held.lines.join(' | '));
    // la rama que se empuja con sólo una colgada arranca una ejecución de verdad: suma como nueva y espera con 3
    const mineHung = async () => ({ ok: true, open: [abierto(100, 'wt/p0'), abierto(101, 'wt/p1'), abierto(102, 'wt/p2'), abierto(200, 'wt/yo')],
      runs: [...[0, 1, 2].map((i) => ({ branch: `wt/p${i}`, state: 'running', since: '2026-12-08T11:40:00Z' })), { branch: 'wt/yo', state: 'queued', since: longAgo }] });
    const mineHeld = await Q.decide(base({ now, stateDir: dir, ask: mineHung }));
    assert.strictEqual(mineHeld.code, 1, 'con la colgada como propia, salía sin contar');
    assert.ok(mineHeld.lines.some((l) => /#200 \(wt\/yo, en cola hace 13 h; es la de este empuje, que por eso pide un lugar\)/.test(l)), mineHeld.lines.join(' | '));
    // la misma rama con 2 ajenos vivos: entra en el tope como cualquier rama nueva, y sale callada. Su colgada no le
    // liberó un lugar a nadie: ni el aviso ni el registro dicen que salió «sin contar colgadas»
    const mineHungTwo = async () => ({ ok: true, open: [abierto(100, 'wt/p0'), abierto(101, 'wt/p1'), abierto(200, 'wt/yo')],
      runs: [...[0, 1].map((i) => ({ branch: `wt/p${i}`, state: 'running', since: '2026-12-08T11:40:00Z' })), { branch: 'wt/yo', state: 'queued', since: longAgo }] });
    const logBefore = fs.readFileSync(path.join(dir, Q.LOG), 'utf8');
    assert.deepStrictEqual(await Q.decide(base({ now, stateDir: dir, ask: mineHungTwo })), { code: 0, lines: [] });
    assert.strictEqual(fs.readFileSync(path.join(dir, Q.LOG), 'utf8'), logBefore, 'no anota una salida que no pasó el tope');
    // la plataforma trabada entera (tres en cola hace horas, nada en curso): el tope se sostiene
    const jammed = async () => ({ ok: true, open: [abierto(100, 'wt/p0'), abierto(101, 'wt/p1'), abierto(102, 'wt/p2')],
      runs: [0, 1, 2].map((i) => ({ branch: `wt/p${i}`, state: 'queued', since: longAgo })) });
    const stillHeld = await Q.decide(base({ now, stateDir: dir, ask: jammed }));
    assert.strictEqual(stillHeld.code, 1, 'con toda la cola esperando y nada en curso, no sale');
    assert.ok(!stillHeld.lines.some((l) => /colgada/.test(l)), stillHeld.lines.join(' | '));
    // con la propia en cola hace poco, la reemplaza y no suma: sale
    const mineFresh = async () => ({ ok: true, open: [abierto(100, 'wt/p0'), abierto(101, 'wt/p1'), abierto(102, 'wt/p2'), abierto(200, 'wt/yo')],
      runs: [...[0, 1, 2].map((i) => ({ branch: `wt/p${i}`, state: 'running', since: '2026-12-08T11:40:00Z' })), { branch: 'wt/yo', state: 'queued', since: '2026-12-08T11:30:00Z' }] });
    assert.deepStrictEqual(await Q.decide(base({ now, stateDir: dir, ask: mineFresh })), { code: 0, lines: [] });
  } finally { borrar(dir); }
});

test('decide_ElTopeLoDiceElPerfil_ConOchoSaleElCuartoYElAvisoDiceOcho', async () => {
  // con el tope de fábrica, 3 en marcha frenan; con 8 en el perfil, la misma cola deja salir el cuarto
  assert.strictEqual((await Q.decide(base({ ask: enMarcha(3) }))).code, 1);
  assert.deepStrictEqual(await Q.decide(base({ ask: enMarcha(3), maxOf: () => 8 })), { code: 0, lines: [] });
  assert.deepStrictEqual(await Q.decide(base({ ask: enMarcha(7), maxOf: () => 8 })), { code: 0, lines: [] });
  const ocho = await Q.decide(base({ ask: enMarcha(8), maxOf: () => 8 }));
  assert.strictEqual(ocho.code, 1);
  assert.match(ocho.lines[0], /^⛔ EMPUJE EN ESPERA — hay 8 pedidos del arnés con su CI corriendo o esperando máquina, y el tope es 8: /);
  const nueve = await Q.decide(base({ ask: enMarcha(0), maxOf: () => 8, input: Array.from({ length: 9 }, (_, i) => push(`wt/r${i}`)).join('') }));
  assert.match(nueve.lines[0], /y el tope de pedidos con la CI en marcha es 8: así no sale nunca\./);
  // el tope se lee recién cuando el freno va a contar: otro repo no lo pide
  let pedido = 0;
  await Q.decide(base({ repoOf: () => null, ask: enMarcha(3), maxOf: () => { pedido += 1; return 8; } }));
  assert.strictEqual(pedido, 0);
});

test('maxRunning_DelPerfilDelEquipo_SinClaveOConBasuraEsTres_YLaMaquinaNoLoSube', () => {
  const tyconHome = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const T = tmp('tope');
  try {
    const casa = path.join(T, 'casa');
    fs.mkdirSync(casa);
    const env = { HOME: casa, USERPROFILE: casa };
    const conPerfil = (perfil) => { fs.writeFileSync(path.join(T, 'team-profile.json'), JSON.stringify(perfil)); return Q.maxRunning({ arnes: T, home: casa, env }); };
    assert.strictEqual(Q.MAX_RUNNING, 3);
    assert.strictEqual(conPerfil({}), 3, 'sin la clave, el de fábrica');
    assert.strictEqual(conPerfil({ coordination: { max_running_prs: 8 } }), 8);
    for (const basura of ['muchos', 0, -2, 2.5, 51, null, true]) {
      assert.strictEqual(conPerfil({ coordination: { max_running_prs: basura } }), 3, `con ${JSON.stringify(basura)}`);
    }
    // la máquina no se lo sube: el archivo de la máquina no cuenta, aunque el perfil no diga nada
    const archivo = tyconHome.configFile(casa);
    fs.mkdirSync(path.dirname(archivo), { recursive: true });
    fs.writeFileSync(archivo, JSON.stringify({ coordination: { max_running_prs: 10 } }));
    assert.strictEqual(conPerfil({}), 3);
    const c = require(path.join(RAIZ, 'scripts', 'lib', 'tycon-config.js')).cargar({ arnes: T, home: casa, env });
    assert.strictEqual(c.shadowed['coordination.max_running_prs'].by, 'solo-perfil', 'lo de la máquina queda tapado');
    assert.strictEqual(conPerfil({ coordination: { max_running_prs: 8 } }), 8, 'el perfil manda');
    // otro perfil por variable tampoco: la clave sale del perfil del árbol del arnés
    const otro = path.join(T, 'otro-perfil.json');
    fs.writeFileSync(otro, JSON.stringify({ coordination: { max_running_prs: 50 } }));
    fs.writeFileSync(path.join(T, 'team-profile.json'), '{}');
    assert.strictEqual(Q.maxRunning({ arnes: T, home: casa, env: { ...env, TYCON_PROFILE: otro } }), 3);
    assert.strictEqual(Q.maxRunning({ arnes: T, home: casa, env: { ...env, TYCON_PROFILE: '0' } }), 3);
    // sin el perfil del equipo, el de fábrica
    fs.rmSync(path.join(T, 'team-profile.json'));
    assert.strictEqual(Q.maxRunning({ arnes: T, home: casa, env }), 3);
    // volver al de fábrica por un valor rechazado o un perfil ilegible queda en el registro, con el motivo; sin la clave, no
    const stateDir = path.join(T, 'estado');
    const logged = () => { try { return fs.readFileSync(path.join(stateDir, Q.LOG), 'utf8'); } catch (_) { return ''; } };
    fs.writeFileSync(path.join(T, 'team-profile.json'), JSON.stringify({ coordination: { max_running_prs: 51 } }));
    assert.strictEqual(Q.maxRunning({ arnes: T, home: casa, env, stateDir }), 3);
    assert.match(logged(), /tope de fábrica 3: coordination\.max_running_prs rechazada \(.*51/);
    fs.writeFileSync(path.join(T, 'team-profile.json'), '{roto');
    assert.strictEqual(Q.maxRunning({ arnes: T, home: casa, env, stateDir }), 3);
    assert.strictEqual(logged().trim().split('\n').length, 2, logged());
    assert.match(logged(), /tope de fábrica 3: el perfil del equipo no se pudo leer \(/);
    // la sección entera mal escrita (no es un objeto): también queda el motivo
    fs.writeFileSync(path.join(T, 'team-profile.json'), JSON.stringify({ coordination: 8 }));
    assert.strictEqual(Q.maxRunning({ arnes: T, home: casa, env, stateDir }), 3);
    assert.strictEqual(logged().trim().split('\n').length, 3, logged());
    fs.writeFileSync(path.join(T, 'team-profile.json'), JSON.stringify({ coordination: { max_running_prs: 8 } }));
    assert.strictEqual(Q.maxRunning({ arnes: T, home: casa, env, stateDir }), 8);
    fs.writeFileSync(path.join(T, 'team-profile.json'), '{}');
    assert.strictEqual(Q.maxRunning({ arnes: T, home: casa, env, stateDir }), 3);
    assert.strictEqual(logged().trim().split('\n').length, 3, 'con 8 o sin la clave no anota nada');
  } finally { borrar(T); }
});

test('decide_UnBorradorSaleYVariasRamasSumanCadaUna', async () => {
  const yoEnBorrador = [{ number: 200, sourceBranch: 'wt/yo', draft: true }];
  assert.deepStrictEqual(await Q.decide(base({ ask: enMarcha(3, [], yoEnBorrador) })), { code: 0, lines: [] }, 'el pedido de la rama está en borrador: su CI no corre');
  const dos = await Q.decide(base({ ask: enMarcha(2), input: push('wt/yo') + push('wt/otra') }));
  assert.strictEqual(dos.code, 1, 'con 2 en marcha, dos ramas nuevas pasan el tope');
  assert.match(dos.lines[0], /este empuje suma 2/);
});

// 🔴 Falla con: una ejecución en cola de un pedido en borrador ocupaba un lugar entero, y con 7 más un empuje listo esperaba.
test('decide_LaEjecucionEnColaDeUnBorradorNoOcupaLugar_LaEnCursoSi @T-2000', async () => {
  const siete = [0, 1, 2, 3, 4, 5, 6].map((i) => abierto(100 + i, `wt/p${i}`));
  const corren = siete.map((p) => ({ branch: p.sourceBranch, state: 'running' }));
  const borrador = { number: 300, sourceBranch: 'wt/borrador', draft: true };
  const cola = (state) => async () => ({ ok: true, open: [...siete, borrador], runs: [...corren, { branch: 'wt/borrador', ...(state ? { state } : {}) }] });
  // 8 ejecuciones, una de un borrador en cola, y el empuje de otra rama: sale
  assert.deepStrictEqual(await Q.decide(base({ ask: cola('queued'), maxOf: () => 8 })), { code: 0, lines: [] });
  assert.deepStrictEqual(Q.countRunning({ runs: [{ branch: 'wt/borrador', state: 'queued' }], open: [borrador], pushed: [] }), { running: [], mine: [], unknown: 0 });
  // también la que nombra el pedido y no la rama
  assert.deepStrictEqual(Q.countRunning({ runs: [{ changeRequest: 300, state: 'queued' }], open: [borrador], pushed: [] }).running, []);
  // en curso sigue usando máquinas (pudo arrancar antes de pasar a borrador): cuenta, y el empuje espera
  const enCurso = await Q.decide(base({ ask: cola('running'), maxOf: () => 8 }));
  assert.strictEqual(enCurso.code, 1);
  assert.match(enCurso.lines[0], /hay 8 pedidos .*#300 \(wt\/borrador\)\./);
  // sin estado no se sabe si corre: cuenta, como todo lo que el freno no sabe
  assert.strictEqual((await Q.decide(base({ ask: cola(null), maxOf: () => 8 }))).code, 1);
  // el mismo pedido sin borrador, en cola: cuenta
  const listo = async () => ({ ok: true, open: [...siete, { ...borrador, draft: false }], runs: [...corren, { branch: 'wt/borrador', state: 'queued' }] });
  assert.strictEqual((await Q.decide(base({ ask: listo, maxOf: () => 8 }))).code, 1);
  // empujar el borrador junto con otra rama: su ejecución en cola no lo pone en `mine` ni ocupa lugar; la otra entra
  assert.deepStrictEqual(Q.countRunning({ runs: [{ branch: 'wt/borrador', state: 'queued' }], open: [borrador], pushed: ['wt/borrador', 'wt/nueva'] }), { running: [], mine: [], unknown: 0 });
  assert.deepStrictEqual(await Q.decide(base({ ask: cola('queued'), maxOf: () => 8, input: push('wt/borrador') + push('wt/nueva') })), { code: 0, lines: [] });
  // en cola hace más de 2 horas, con otra más nueva en curso: tampoco se nombra colgada (no ocupaba lugar igual)
  const NOW = Date.parse('2026-12-22T12:00:00Z');
  const vieja = [{ branch: 'wt/borrador', state: 'queued', since: '2026-12-22T08:00:00Z' }, { branch: 'main', state: 'running', since: '2026-12-22T11:50:00Z' }];
  assert.deepStrictEqual(Q.countRunning({ runs: vieja, open: [borrador], pushed: [], now: NOW }), { running: [], mine: [], unknown: 0 });
});

// 🔴 Falla con: con la CI de tres pedidos cortada, sus análisis de calidad en espera los seguían contando y el empuje esperó
test('decide_UnaEjecucionQueNoEsLaCiDelPedido_NoOcupaLugar_SinElDatoCuenta @T-2112', async () => {
  const siete = [0, 1, 2, 3, 4, 5, 6].map((i) => abierto(100 + i, `wt/p${i}`));
  const corren = siete.map((p) => ({ branch: p.sourceBranch, state: 'running', changeRequestCi: true }));
  const cortado = abierto(300, 'wt/cortado');
  const cola = (extra) => async () => ({ ok: true, open: [...siete, cortado], runs: [...corren, { changeRequest: 300, state: 'queued', ...extra }] });
  // 7 con su CI y un análisis en espera del octavo, que no es su CI: hay lugar
  assert.deepStrictEqual(await Q.decide(base({ ask: cola({ changeRequestCi: false }), maxOf: () => 8 })), { code: 0, lines: [] });
  assert.deepStrictEqual(Q.countRunning({ runs: [{ changeRequest: 300, state: 'queued', changeRequestCi: false }], open: [cortado], pushed: [] }), { running: [], mine: [], unknown: 0 });
  // tampoco pone en `mine` a la rama que se empuja: ese empuje arranca su CI de verdad
  assert.deepStrictEqual(Q.countRunning({ runs: [{ branch: 'wt/cortado', state: 'running', changeRequestCi: false }], open: [cortado], pushed: ['wt/cortado'] }), { running: [], mine: [], unknown: 0 });
  // la que sí es su CI cuenta, y la que no lo dice también: lo que no se sabe ocupa lugar
  assert.strictEqual((await Q.decide(base({ ask: cola({ changeRequestCi: true }), maxOf: () => 8 }))).code, 1);
  assert.strictEqual((await Q.decide(base({ ask: cola({}), maxOf: () => 8 }))).code, 1);
  // una que no dice de qué pedido es sigue contando como desconocida aunque diga que no es una CI de pedido
  assert.strictEqual(Q.countRunning({ runs: [{ state: 'queued', changeRequestCi: false }], open: [cortado], pushed: [] }).unknown, 1);
});

test('decide_LaRamaCuyoPedidoYaCorreNoSumaYCuatroRamasNoSalenNunca', async () => {
  // con 3 ajenos en marcha y el mío también: mi empuje reemplaza su ejecución, no suma una
  const elMioCorre = enMarcha(3, [{ branch: 'wt/yo' }], [abierto(200, 'wt/yo')]);
  assert.deepStrictEqual(await Q.decide(base({ ask: elMioCorre })), { code: 0, lines: [] });
  // la misma cola, con otra rama más en el empuje: ésa sí suma
  assert.strictEqual((await Q.decide(base({ ask: elMioCorre, input: push('wt/yo') + push('wt/otra') }))).code, 1);
  // con 2 ajenos y el mío en marcha ya hay 3: otra rama en el mismo empuje espera, igual que si se empujara sola
  const dosYElMio = enMarcha(2, [{ branch: 'wt/yo' }], [abierto(200, 'wt/yo')]);
  const mezclado = await Q.decide(base({ ask: dosYElMio, input: push('wt/yo') + push('wt/otra') }));
  assert.strictEqual(mezclado.code, 1);
  assert.match(mezclado.lines[0], /hay 3 pedidos del arnés .* y el tope es 3: #100 \(wt\/p0\), #101 \(wt\/p1\), #200 \(wt\/yo, que este empuje reemplazaría\)\./);
  assert.strictEqual((await Q.decide(base({ ask: dosYElMio, input: push('wt/otra') }))).code, 1, 'la misma rama, empujada sola');
  assert.strictEqual((await Q.decide(base({ ask: dosYElMio }))).code, 0, 'la mía sola no suma');
  // más ramas nuevas que el tope: con la cola vacía tampoco sale, y el aviso no manda a esperar
  const cuatro = await Q.decide(base({ ask: enMarcha(0), input: ['a', 'b', 'c', 'd'].map((b) => push(`wt/${b}`)).join('') }));
  assert.strictEqual(cuatro.code, 1);
  assert.match(cuatro.lines[0], /^⛔ EMPUJE EN ESPERA — este empuje lleva 4 ramas que arrancan su CI o ya la tienen en marcha, y el tope de pedidos con la CI en marcha es 3: así no sale nunca\./);
  assert.match(cuatro.lines[1], /Empujá de a menos ramas \(ahora hay 0 en marcha\)/);
  assert.ok(!cuatro.lines.some((l) => /cuando baje/.test(l)));
  // lo mismo si una de las cuatro ya tiene la CI en marcha: esperar a que termine no lo arregla
  const unaCorre = await Q.decide(base({ ask: enMarcha(0, [{ branch: 'wt/a' }], [abierto(300, 'wt/a')]), input: ['a', 'b', 'c', 'd'].map((b) => push(`wt/${b}`)).join('') }));
  assert.strictEqual(unaCorre.code, 1);
  assert.match(unaCorre.lines[0], /este empuje lleva 4 ramas que arrancan su CI o ya la tienen en marcha/);
  assert.match(unaCorre.lines[1], /Empujá de a menos ramas \(ahora hay 1 en marcha\)/);
  // si la que ya corre es de un pedido en borrador, su ejecución termina y no vuelve: quedan 3 nuevas, que entran en el
  // tope. Espera, pero no es «no sale nunca»
  const enBorrador = await Q.decide(base({ ask: enMarcha(0, [{ branch: 'wt/a' }], [{ number: 300, sourceBranch: 'wt/a', draft: true }]), input: ['a', 'b', 'c', 'd'].map((b) => push(`wt/${b}`)).join('') }));
  assert.strictEqual(enBorrador.code, 1);
  assert.match(enBorrador.lines[0], /hay 1 pedidos del arnés .*\(este empuje suma 3\): #300 \(wt\/a, en borrador: su ejecución termina sola\)\./);
  assert.ok(!enBorrador.lines.some((l) => /no sale nunca/.test(l)), enBorrador.lines.join(' | '));
  // dos pedidos abiertos de la misma rama (uno desde una copia ajena del repo): el aviso nombra el que tiene la CI en
  // marcha, no el último de la lista
  const dosDeLaMisma = enMarcha(2, [{ changeRequest: 200 }], [abierto(200, 'wt/yo'), abierto(201, 'wt/yo')]);
  const cual = await Q.decide(base({ ask: dosDeLaMisma, input: push('wt/yo') + push('wt/otra') }));
  assert.strictEqual(cual.code, 1);
  assert.match(cual.lines[0], /#200 \(wt\/yo, que este empuje reemplazaría\)/);
  // una ejecución de la cola de merge que nombra al otro pedido no lo elige: no es la de su CI
  const conCola = enMarcha(2, [{ branch: 'wt/yo' }, { changeRequest: 200, mergeQueue: true }], [abierto(200, 'wt/yo'), abierto(201, 'wt/yo')]);
  assert.match((await Q.decide(base({ ask: conCola, input: push('wt/yo') + push('wt/otra') }))).lines[0], /#201 \(wt\/yo, que este empuje reemplazaría\)/);
});

test('decide_OtroRepoOtraOrganizacionUnBorradoOUnaMarca_NoLoTocan', async () => {
  let preguntas = 0;
  const ask = async () => { preguntas++; return respuesta(5); };
  assert.strictEqual((await Q.decide(base({ ask, repoOf: () => null }))).code, 0, 'otro repo');
  assert.strictEqual((await Q.decide(base({ ask, isOwner: () => false }))).code, 0, 'otra organización');
  assert.strictEqual((await Q.decide(base({ ask, input: `refs/heads/x ${ZERO} refs/heads/x ${SHA}\n` }))).code, 0, 'borrar una rama');
  assert.strictEqual((await Q.decide(base({ ask, input: `refs/tags/v1 ${SHA} refs/tags/v1 ${ZERO}\n` }))).code, 0, 'sólo una marca');
  assert.strictEqual((await Q.decide(base({ ask, input: push('main') }))).code, 0, 'main no es una rama de pedido');
  assert.strictEqual(preguntas, 0, 'en ninguno le pregunta a la plataforma');
});

test('decide_SinPoderPreguntar_SaleConAvisoYQuedaEnElRegistro', async () => {
  const st = tmp('registro');
  try {
    const aviso = (d) => { assert.strictEqual(d.code, 0); assert.strictEqual(d.lines.length, 1); return d.lines[0]; };
    assert.match(aviso(await Q.decide(base({ stateDir: st, ask: async () => ({ ok: false, why: 'la cola de la CI: red' }) }))),
      /^⚠ no pude contar los pedidos con la CI en marcha \(la cola de la CI: red\): el empuje sale igual\.$/);
    assert.match(aviso(await Q.decide(base({ ask: async () => { throw new Error('se cayó'); } }))), /se cayó/);
    assert.match(aviso(await Q.decide(base({ repoOf: () => ({ undeclared: 'acme/arnes' }) }))), /no está declarado en team-repos\.json/);
    assert.match(aviso(await Q.decide(base({ repoOf: () => ({ undeclared: 'acme/arnes', why: 'no carga' }) }))), /\(la capa de plataforma falló: no carga\)/);
    assert.match(aviso(await Q.decide(base({ ask: async () => ({ ok: true, runs: 'x' }) }))), /no tiene la forma esperada/);
    await Q.decide(base({ stateDir: st, ask: enMarcha(3) }));
    // un error que nadie atajó: la línea de aviso, y su renglón
    assert.strictEqual(Q.crashed(new Error('reventó\nmás'), { stateDir: st, now: 0 }), '⚠ el freno de empujes no pudo correr (reventó): el empuje sale igual.');
    const registro = fs.readFileSync(path.join(st, Q.LOG), 'utf8').trim().split('\n');
    assert.strictEqual(registro.length, 3, registro.join(' | '));
    assert.match(registro[2], /^1970-01-01T00:00:00\.000Z no pudo correr \(reventó\)$/);
    assert.match(registro[0], /^\d{4}-\d\d-\d\dT[\d:.]+Z no pude contar \(la cola de la CI: red\); salió wt\/yo$/);
    assert.match(registro[1], /Z frenado: wt\/yo con 3 en marcha$/);
  } finally { borrar(st); }
});

test('askPlatform_PreguntaLaColaConElConectorDelRepoYLosPedidosSinControles', async () => {
  const llamadas = [];
  const repo = { platform: 'x', org: 'acme', repo: 'arnes' };
  const corrida = { id: 7, requestedBy: 'alguien', repo: 'acme/arnes', state: 'queued', since: '2026-12-07T10:00:00Z', branch: 'wt/a' };
  const P = {
    connector: (name) => (name === 'conector-x' ? { manifest: { label: 'X' } } : { problem: `sin ${name}` }),
    nameOf: (r) => `${r.org}/${r.repo}`,
    call: async (m, op, args, opts) => { llamadas.push([op, args, opts.repo]); return { ok: true, value: [corrida, { changeRequest: 4, mergeQueue: true }, { state: 'queued' }] }; },
    run: async (op, args, opts) => { llamadas.push([op, args, opts.repo]); return { ok: true, value: [{ ...abierto(1, 'wt/a'), title: 'un título', author: 'alguien' }] }; },
  };
  const TR = { connectorOf: (p) => (p === 'x' ? 'conector-x' : null) };
  const g = await Q.askPlatform(repo, { env: {}, P, TR });
  assert.deepStrictEqual(g, { ok: true, runs: [{ branch: 'wt/a', since: '2026-12-07T10:00:00Z', state: 'queued' }, { changeRequest: 4, mergeQueue: true }, { state: 'queued' }],
    open: [{ ...abierto(1, 'wt/a'), draft: false }] }, 'de cada ejecución y de cada pedido, sólo lo que se cuenta (con su estado: en cola o en curso)');
  assert.deepStrictEqual(llamadas, [['queue.read', { repos: ['acme/arnes'] }, repo], ['change-request.list', { checks: false }, repo]]);
  // cada forma de no poder
  assert.match((await Q.askPlatform({ ...repo, platform: 'y' }, { env: {}, P, TR })).why, /sin/);
  assert.match((await Q.askPlatform(repo, { env: {}, P: { ...P, call: async () => ({ ok: false, reason: 'red', detail: 'sin red' }) }, TR })).why, /la cola de la CI: sin red/);
  assert.match((await Q.askPlatform(repo, { env: {}, P: { ...P, run: async () => ({ ok: false, reason: 'no_medido', detail: 'tope' }) }, TR })).why, /los pedidos abiertos: tope/);
  assert.match((await Q.askPlatform(repo, { env: {}, P: { ...P, call: async () => ({ ok: true, value: {} }) }, TR })).why, /no entiendo/);
});

test('harnessRepo_ElRepoPublicoQueElArnesDeclara_AunqueNoSeaUnClon', () => {
  // un arnés instalado no es un clon (no tiene origin): se reconoce por lo que declara, como el freno de publicación
  const id = (u) => (/acme\/arnes/.test(u) ? { host: 'h', ruta: 'acme/arnes' } : /otro/.test(u) ? { host: 'h', ruta: 'otro/repo' } : null);
  const H = { identidadRemoto: id, declaradas: () => ({ publicas: [{ host: 'h', ruta: 'acme/arnes' }] }), mismaIdentidad: (a, b) => a.host === b.host && a.ruta === b.ruta };
  const declarado = { platform: 'x', org: 'acme', repo: 'arnes' };
  assert.deepStrictEqual(Q.harnessRepo('https://h/acme/arnes.git', { H, P: { identityByName: () => declarado } }), declarado);
  assert.deepStrictEqual(Q.harnessRepo('https://h/acme/arnes.git', { H, P: { identityByName: () => null } }), { undeclared: 'acme/arnes' });
  assert.deepStrictEqual(Q.harnessRepo('https://h/acme/arnes.git', { H, P: { identityByName: () => { throw new Error('no carga'); } } }), { undeclared: 'acme/arnes', why: 'no carga' },
    'si la capa de plataforma falla, lo dice: no le echa la culpa a team-repos.json');
  // otro repo: sale antes de tocar la capa de plataforma
  const noSeToca = { identityByName: () => { throw new Error('la capa de plataforma no se toca para otro repo'); } };
  assert.strictEqual(Q.harnessRepo('https://h/otro/repo', { H, P: noSeToca }), null);
  assert.strictEqual(Q.harnessRepo('no es una dirección', { H, P: noSeToca }), null);
  assert.strictEqual(Q.harnessRepo('https://h/acme/arnes.git', { H: { ...H, declaradas: () => ({ publicas: [] }) }, P: noSeToca }), null, 'sin declararlo público, no');
});

// ── la cuenta guardada y el tope de tiempo ─────────────────────────────────────────────────────────────────────────
const REPO = { platform: 'x', org: 'acme', repo: 'arnes' };
// la pregunta de mentira: anota cada vez que corre y con qué opciones
const pregunta = (contesta) => { const f = async (file, args, opts) => { f.veces++; f.opciones = opts; f.args = args; return contesta(); }; f.veces = 0; return f; };
const sale = (g) => ({ status: 0, stdout: JSON.stringify(g) });

test('askWithLimit_GuardaLaRespuestaEntera60SegundosYElTopeViajaALaPregunta', async () => {
  const st = tmp('cuenta');
  try {
    const bien = pregunta(() => sale(respuesta(1)));
    assert.deepStrictEqual(await Q.askWithLimit(REPO, { stateDir: st, now: 1000, run: bien }), respuesta(1), 'la que se acaba de preguntar no dice cached');
    assert.strictEqual(bien.opciones.timeout, 15000, 'el tope de 15 segundos viaja a la pregunta');
    assert.strictEqual(Q.ASK_TIMEOUT_MS, 15000);
    assert.deepStrictEqual(bien.args.slice(1), ['--ask', JSON.stringify(REPO)]);
    assert.deepStrictEqual(await Q.askWithLimit(REPO, { stateDir: st, now: 1000 + 59000, run: bien }), { ...respuesta(1), cached: true });
    assert.strictEqual(bien.veces, 1, 'dentro de los 60 segundos sale de lo guardado, y lo dice');
    await Q.askWithLimit(REPO, { stateDir: st, now: 1000 + 59000, fresh: true, run: bien });
    assert.strictEqual(bien.veces, 2, 'con fresh no se lee lo guardado');
    await Q.askWithLimit(REPO, { stateDir: st, now: 1000 + 59000 + 60000, run: bien });
    assert.strictEqual(bien.veces, 3, 'pasados los 60 segundos, vuelve a preguntar');
    await Q.askWithLimit(REPO, { stateDir: st, now: 500, run: bien });
    assert.strictEqual(bien.veces, 4, 'una cuenta con hora del futuro no vale');
    await Q.askWithLimit({ ...REPO, repo: 'otro' }, { stateDir: st, now: 1000 + 59000 + 60000, run: bien });
    assert.strictEqual(bien.veces, 5, 'la cuenta de otro repo no vale');
    assert.deepStrictEqual(fs.readdirSync(st), [Q.CACHE], 'no queda el archivo de paso');
    // el archivo de paso de un proceso que murió antes de renombrarlo: el viejo se borra al guardar, el reciente no
    const viejo = path.join(st, `${Q.CACHE}.viejo.tmp`);
    const reciente = path.join(st, `${Q.CACHE}.reciente.tmp`);
    fs.writeFileSync(viejo, 'x'); fs.writeFileSync(reciente, 'x');
    fs.utimesSync(viejo, 1000, 1000);
    await Q.askWithLimit(REPO, { stateDir: st, now: 9e6, fresh: true, run: bien });
    assert.deepStrictEqual(fs.readdirSync(st).sort(), [Q.CACHE, `${Q.CACHE}.reciente.tmp`]);
    fs.rmSync(reciente);
    // un archivo a medias o con otra forma no se deja leer: se pregunta
    for (const roto of ['{"key":', JSON.stringify({ key: JSON.stringify(REPO), at: 1000, value: { ok: true, runs: 'x', open: [] } })]) {
      fs.writeFileSync(path.join(st, Q.CACHE), roto);
      const otra = pregunta(() => sale(respuesta(0)));
      await Q.askWithLimit(REPO, { stateDir: st, now: 1000, run: otra });
      assert.strictEqual(otra.veces, 1, `con el archivo «${roto.slice(0, 12)}…» pregunta`);
    }
  } finally { borrar(st); }
});

test('askWithLimit_UnNoPudeContarNoSeGuarda', async () => {
  const st = tmp('no');
  try {
    const formas = [
      [() => ({ error: Object.assign(new Error('tope de tiempo'), { code: 'ETIMEDOUT' }) }), /no contestó en 15 segundos/],
      [() => ({ error: new Error('no arrancó') }), /no arrancó/],
      [() => ({ status: 1, stdout: 'x' }), /salió 1 sin respuesta legible/],
      [() => ({ status: null, signal: 'SIGKILL', stdout: '' }), /se cortó \(SIGKILL\) sin respuesta legible/],
      [() => sale({ ok: false, why: 'la cola de la CI: red' }), /la cola de la CI: red/],
      [() => sale({ ok: true, runs: [] }), /no entiendo/],
      [() => sale(null), /no devolvió nada/],
      [() => { throw new Error('reventó'); }, /reventó/],
    ];
    for (const [contesta, why] of formas) {
      const mal = pregunta(contesta);
      const g = await Q.askWithLimit(REPO, { stateDir: st, now: 1000, run: mal });
      assert.strictEqual(g.ok, false);
      assert.match(g.why, why);
      const g2 = await Q.askWithLimit(REPO, { stateDir: st, now: 2000, run: mal });
      assert.strictEqual(g2.cached, undefined);
      assert.strictEqual(mal.veces, 2, `${why}: la segunda vuelve a preguntar`);
      assert.ok(!fs.existsSync(path.join(st, Q.CACHE)), `${why}: no se guarda`);
    }
  } finally { borrar(st); }
});

test('decide_LaCuentaGuardadaSoloDiceQueNo', async () => {
  const st = tmp('guardada');
  try {
    // con 2 en marcha: cada empuje del mismo minuto pregunta de nuevo (el anterior ya puede estar en la cola)
    let cola = 2;
    const run = pregunta(() => sale(respuesta(cola)));
    const empuje = (now) => Q.decide(base({ stateDir: st, now, ask: (r, o) => Q.askWithLimit(r, { stateDir: st, run, now, ...o }) }));
    assert.strictEqual((await empuje(1000)).code, 0);
    assert.strictEqual(run.veces, 1);
    cola = 3;   // el empuje anterior ya arrancó su CI
    const segundo = await empuje(2000);
    assert.strictEqual(run.veces, 2, 'con la cuenta guardada saldría: pregunta de nuevo');
    assert.strictEqual(segundo.code, 1, 'y la respuesta nueva lo frena');
    // con la cola llena, los reintentos del mismo minuto comparten la cuenta
    assert.strictEqual((await empuje(3000)).code, 1);
    assert.strictEqual((await empuje(30000)).code, 1);
    assert.strictEqual(run.veces, 2, 'un «no» sale de lo guardado, sin preguntar');
    cola = 0;
    assert.strictEqual((await empuje(2000 + 61000)).code, 0);
    assert.strictEqual(run.veces, 3, 'pasado el minuto, pregunta');
    // si la pregunta nueva no contesta, sale con aviso: lo guardado no se usa para dejar salir callado
    const caida = pregunta(() => ({ error: Object.assign(new Error('x'), { code: 'ETIMEDOUT' }) }));
    const d = await Q.decide(base({ stateDir: st, now: 2000 + 62000, ask: (r, o) => Q.askWithLimit(r, { stateDir: st, run: caida, now: 2000 + 62000, ...o }) }));
    assert.strictEqual(caida.veces, 1);
    assert.strictEqual(d.code, 0);
    assert.match(d.lines[0], /no contestó en 15 segundos/);
  } finally { borrar(st); }
});

// un proceso que lanza otro y se queda esperándolo, como el conector con el programa de la plataforma. El último late:
// escribe en un archivo cada 50 ms, y «ya no corre» es que el archivo deje de cambiar (no depende de quién recoja al
// proceso muerto). Si nadie lo corta, se va solo al minuto
function procesosQueEsperan(T, nombre) {
  const latido = path.join(T, `${nombre}.latido`);
  const nieto = path.join(T, `${nombre}-nieto.js`);
  const hijo = path.join(T, `${nombre}-hijo.js`);
  fs.writeFileSync(nieto, `let n = 0;\nsetInterval(() => { if (++n > 1200) process.exit(0); require('fs').writeFileSync(${JSON.stringify(latido)}, String(n)); }, 50);\n`);
  fs.writeFileSync(hijo, `require('child_process').spawnSync(process.execPath, [${JSON.stringify(nieto)}], { windowsHide: true });\n`);
  return { latido, hijo };
}
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
const leer = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return null; } };
async function aparece(f, ms) { for (let t = 0; t < ms; t += 100) { if (leer(f)) return true; await espera(100); } return Boolean(leer(f)); }
async function dejaDeLatir(f) {
  for (let i = 0; i < 20; i++) { const a = leer(f); await espera(400); if (leer(f) === a) return true; }
  return false;
}

test('runWithLimit_AlVencerCortaElProcesoYLosQueLanzo', async () => {
  const T = tmp('tope');
  const escuchaban = process.listenerCount('SIGTERM');
  try {
    const p = procesosQueEsperan(T, 'tope');
    const t0 = performance.now();   // cuánto tarda, no qué hora es
    // un tope largo para la prueba: los dos procesos tienen que haber arrancado antes de que venza, con la máquina cargada
    const r = await Q.runWithLimit(process.execPath, [p.hijo], { timeout: 5000 });
    assert.strictEqual(r.error && r.error.code, 'ETIMEDOUT');
    assert.ok(performance.now() - t0 < 20000, 'vuelve al vencer el tope, no cuando el proceso termina');
    assert.ok(leer(p.latido) !== null, 'el proceso que la pregunta lanza no llegó a arrancar antes del tope: la máquina está muy cargada, y así no se puede medir el corte');
    assert.ok(await dejaDeLatir(p.latido), 'el proceso que lanzó no queda vivo');
    // sin vencer: la salida entera y el código
    const largo = await Q.runWithLimit(process.execPath, ['-e', 'process.stdout.write("x".repeat(300000), () => process.exit(3))'], { timeout: 20000 });
    assert.deepStrictEqual([largo.status, largo.signal, largo.stdout.length], [3, null, 300000]);
    assert.strictEqual((await Q.runWithLimit(path.join(T, 'no-existe'), [], { timeout: 5000 })).error.code, 'ENOENT');
    assert.strictEqual(process.listenerCount('SIGTERM'), escuchaban, 'al terminar no deja nada escuchando las señales');
  } finally { borrar(T); }
});

test('runWithLimit_SiCortanElEmpujeCortaTambienLaPregunta', { skip: process.platform === 'win32' ? 'las señales se prueban en Mac y Linux' : false }, async () => {
  const T = tmp('corte');
  try {
    // la pregunta corre en su propio grupo: el corte de la terminal no le llega sola
    const p = procesosQueEsperan(T, 'corte');
    const padre = path.join(T, 'padre.js');
    fs.writeFileSync(padre, `require(${JSON.stringify(path.join(RAIZ, 'scripts', 'hooks', 'pre-push-ci-queue.js'))}).runWithLimit(process.execPath, [${JSON.stringify(p.hijo)}], { timeout: 60000 });\n`);
    const proceso = spawn(process.execPath, [padre], { stdio: 'ignore', windowsHide: true });
    const fin = new Promise((ok) => proceso.on('close', (status, signal) => ok({ status, signal })));
    try {
      assert.ok(await aparece(p.latido, 15000), 'la pregunta de mentira no arrancó');
      proceso.kill('SIGTERM');
      assert.deepStrictEqual(await fin, { status: null, signal: 'SIGTERM' }, 'termina como lo cortaron');
      assert.ok(await dejaDeLatir(p.latido), 'lo que la pregunta lanzó no queda vivo');
    } finally { proceso.kill('SIGKILL'); }
  } finally { borrar(T); }
});

// ── de punta a punta, sobre un árbol con la forma del arnés instalado ──────────────────────────────────────────────
// Un arnés instalado no es un clon: no tiene .git ni origin, y trae el perfil del equipo, sus repos y el remoto público
// que declara. Nada se inyecta: corre el guion de verdad, con su capa de plataforma y su conector, contra un programa
// de la plataforma de mentira. Es el caso que una prueba con las costuras inyectadas no ve.
const GH_FALSO = `'use strict';
const fs = require('fs');
const ruta = process.argv[process.argv.length - 1];
fs.appendFileSync(process.env.FAKE_CALLS, ruta + '\\n');
if (process.env.FAKE_DOWN) { process.stderr.write('HTTP 500: se cayó'); process.exit(1); }
const pedidos = Number(process.env.FAKE_REQUESTS || 0);
const cadaUno = Number(process.env.FAKE_RUNS || 1);
const relleno = 'r'.repeat(Number(process.env.FAKE_PADDING || 0));
const pagina = Number((/[?&]page=(\\d+)/.exec(ruta) || [])[1] || 1);
const rama = (i) => 'wt/p' + i + relleno;
let out;
// las ejecuciones están en curso (una en curso no se da por colgada, por vieja que sea su fecha). Con FAKE_QUEUED
// están en cola: «viejas», desde esa fecha y con una de main más nueva ya en curso (colgadas); «recientes», desde ahora
const enCola = process.env.FAKE_QUEUED || '';
const estado = enCola ? 'queued' : 'in_progress';
// stable-data: de punta a punta el freno corre con el reloj real y no deja inyectar la fecha; «recién encolada» sólo se
// puede decir contra ese reloj, y la prueba mira nada más que cuenta (el código de espera)
const desde = enCola === 'recientes' ? new Date().toISOString() : '2026-12-07T10:00:00Z';
const pedido = (/\\/actions\\/runs\\?status=(queued|in_progress)/.exec(ruta) || [])[1];
if (pedido) {
  const todas = [];
  if (pedido === estado) for (let i = 0; i < pedidos; i++) for (let j = 0; j < cadaUno; j++) todas.push({ id: i * 100000 + j + 1, status: estado, event: 'pull_request', head_branch: rama(i), created_at: desde, actor: { login: 'alguien' } });
  if (pedido === 'in_progress' && enCola === 'viejas') todas.push({ id: 9000001, status: 'in_progress', event: 'push', head_branch: 'main', created_at: '2026-12-07T11:00:00Z', actor: { login: 'alguien' } });
  out = { workflow_runs: todas.slice((pagina - 1) * 100, pagina * 100) };
}
else if (/\\/pulls\\?state=open/.test(ruta)) out = pagina === 1 ? Array.from({ length: pedidos }, (_, i) => ({ number: 100 + i, state: 'open', draft: false, head: { ref: rama(i), sha: 'b'.repeat(40) } })) : [];
else { process.stderr.write('HTTP 404: ' + ruta); process.exit(1); }
process.stdout.write(JSON.stringify(out));
`;

function arbolInstalado() {
  const T = tmp('instalado');
  const arnes = path.join(T, 'arnes');
  for (const d of [['scripts', 'lib'], ['scripts', 'hooks'], ['scripts', 'setup'], ['integrations', 'github']]) {
    fs.cpSync(path.join(RAIZ, ...d), path.join(arnes, ...d), { recursive: true });
  }
  fs.writeFileSync(path.join(arnes, 'scripts', 'setup', 'public-remotes.json'), JSON.stringify({ remotes: ['https://github.com/acme/arnes'] }));
  fs.writeFileSync(path.join(arnes, 'team-profile.json'), '{}\n');
  // todos en la plataforma del único conector que se copia: el árbol no trae otro para decir la forma de sus repos
  const repo = (nombre) => ({ platform: 'github', org: 'acme', repo: nombre });
  fs.writeFileSync(path.join(arnes, 'team-repos.json'), JSON.stringify({ version: 1, public: repo('arnes'),
    profile: repo('perfil'), operations: repo('operaciones'), maintainers: repo('mantenimiento') }));
  const gh = path.join(T, 'gh-falso.js');
  fs.writeFileSync(gh, GH_FALSO);
  const casa = path.join(T, 'casa');
  const trabajo = path.join(T, 'trabajo');
  fs.mkdirSync(casa); fs.mkdirSync(trabajo);
  // el entorno se arma de cero: nada de lo que tenga puesto quien corre la prueba (su casa, su arnés, su sesión de la
  // plataforma, las opciones de su node) llega al guion
  const basico = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'windir', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR'].filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
  const env = { ...basico, HOME: casa, USERPROFILE: casa, TYCON_HOME: path.join(casa, '.tycon'), TYCON_GH_CMD: gh, GIT_CEILING_DIRECTORIES: T, GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1' };
  // se empuja desde un repo de verdad, como en la máquina: el guion le pregunta a git dónde está parado
  const repoDeTrabajo = spawnSync('git', ['init', '-q'], { cwd: trabajo, env, windowsHide: true, encoding: 'utf8' });
  assert.strictEqual(repoDeTrabajo.status, 0, `git init en la carpeta desde la que se empuja: ${repoDeTrabajo.stderr}`);
  const llamadas = path.join(T, 'llamadas.txt');
  const empujar = (extra = {}, remoto = 'https://github.com/acme/arnes.git') => {
    fs.rmSync(llamadas, { force: true });
    const r = spawnSync(process.execPath, [path.join(arnes, 'scripts', 'hooks', 'pre-push-ci-queue.js'), 'origin', remoto], {
      cwd: trabajo, input: push('wt/yo'), encoding: 'utf8', windowsHide: true,
      env: { ...env, FAKE_CALLS: llamadas, ...extra },
    });
    let hechas = []; try { hechas = fs.readFileSync(llamadas, 'utf8').trim().split('\n'); } catch (_) { /* ninguna */ }
    return { status: r.status, stderr: r.stderr, stdout: r.stdout, llamadas: hechas };
  };
  // un archivo del estado, esté donde lo ponga el arnés en una casa nueva
  const delEstado = (nombre) => {
    const pila = [casa];
    while (pila.length) {
      const d = pila.pop();
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) pila.push(path.join(d, e.name));
        else if (e.name === nombre) return path.join(d, e.name);
      }
    }
    return null;
  };
  return { T, arnes, empujar, delEstado };
}

test('instalado_SinGitNiInyectarNada_ReconoceElRepoCuentaYFrena', () => {
  const a = arbolInstalado();
  try {
    assert.ok(!fs.existsSync(path.join(a.arnes, '.git')), 'el árbol no es un clon');
    const tres = a.empujar({ FAKE_REQUESTS: '3' });
    assert.strictEqual(tres.status, Q.WAIT_EXIT, `con 3 espera: ${tres.stderr}`);
    assert.strictEqual(Q.WAIT_EXIT, 75);
    assert.match(tres.stderr, /^⛔ EMPUJE EN ESPERA — hay 3 pedidos del arnés con su CI corriendo o esperando máquina, y el tope es 3: #100 \(wt\/p0, hace \d+ min\), #101 /);
    assert.deepStrictEqual(tres.llamadas.map((l) => l.replace(/[?&]per_page=\d+|[?&]page=\d+/g, '')),
      ['repos/acme/arnes/actions/runs?status=queued', 'repos/acme/arnes/actions/runs?status=in_progress', 'repos/acme/arnes/pulls?state=open'],
      'le pregunta a la plataforma por la cola y por los pedidos abiertos del repo declarado');
    const guardada = JSON.parse(fs.readFileSync(a.delEstado(Q.CACHE), 'utf8'));
    assert.strictEqual(guardada.value.runs.length, 3, 'la cuenta queda en la carpeta del estado');
    assert.match(fs.readFileSync(a.delEstado(Q.LOG), 'utf8'), /frenado: wt\/yo con 3 en marcha/);
    // el reintento del mismo minuto no vuelve a preguntar: el «no» sale de lo guardado
    const otra = a.empujar({ FAKE_REQUESTS: '0' });
    assert.deepStrictEqual([otra.status, otra.llamadas], [Q.WAIT_EXIT, []]);
    // con 2 sale callado (y pregunta, aunque haya una cuenta guardada: lo guardado no deja salir)
    fs.rmSync(a.delEstado(Q.CACHE));
    const dos = a.empujar({ FAKE_REQUESTS: '2' });
    assert.deepStrictEqual([dos.status, dos.stderr], [0, '']);
    assert.strictEqual(a.empujar({ FAKE_REQUESTS: '2' }).llamadas.length, 3);
    // tres pedidos con su ejecución en cola desde hace más de 2 horas, y una de main más nueva ya en curso: están
    // colgadas, no cuentan, y el empuje sale diciéndolo (T-623)
    const hung = a.empujar({ FAKE_REQUESTS: '3', FAKE_QUEUED: 'viejas' });
    assert.strictEqual(hung.status, 0, `con tres colgadas sale: ${hung.stderr}`);
    assert.match(hung.stderr, /^ℹ el freno de empujes no contó 3 pedido\(s\) con una ejecución que doy por colgada \(más de 2 horas en cola, con otras más nuevas ya en curso\): #100 \(wt\/p0, en cola hace \d+ h\), #101 /);
    assert.match(fs.readFileSync(a.delEstado(Q.LOG), 'utf8'), /salió wt\/yo sin contar colgadas: #100 /);
    // tres recién encoladas (lo que deja cada empuje apenas sale): cuentan, y el empuje siguiente espera
    fs.rmSync(a.delEstado(Q.CACHE));
    const fresh = a.empujar({ FAKE_REQUESTS: '3', FAKE_QUEUED: 'recientes' });
    assert.strictEqual(fresh.status, Q.WAIT_EXIT, `con tres recién encoladas espera: ${fresh.stderr}`);
    fs.rmSync(a.delEstado(Q.CACHE));
    // otro remoto: ni mira ni pregunta
    const ajeno = a.empujar({ FAKE_REQUESTS: '5' }, 'https://github.com/otra/cosa.git');
    assert.deepStrictEqual([ajeno.status, ajeno.stderr, ajeno.llamadas], [0, '', []]);
    // la plataforma caída: sale con aviso, y queda en el registro
    const caida = a.empujar({ FAKE_DOWN: '1' });
    assert.strictEqual(caida.status, 0);
    assert.match(caida.stderr, /^⚠ no pude contar los pedidos con la CI en marcha \(la cola de la CI: .*\): el empuje sale igual\.\n$/);
    assert.match(fs.readFileSync(a.delEstado(Q.LOG), 'utf8'), /no pude contar \(la cola de la CI: .*\); salió wt\/yo/);
  } finally { borrar(a.T); }
});

test('instalado_ConOchoEnElPerfilSaleElCuarto', () => {
  const a = arbolInstalado();
  try {
    fs.writeFileSync(path.join(a.arnes, 'team-profile.json'), JSON.stringify({ coordination: { max_running_prs: 8 } }));
    const cuarto = a.empujar({ FAKE_REQUESTS: '3' });
    assert.deepStrictEqual([cuarto.status, cuarto.stderr], [0, ''], 'con 8 en el perfil, 3 en marcha no frenan');
    const lleno = a.empujar({ FAKE_REQUESTS: '8' });
    assert.strictEqual(lleno.status, Q.WAIT_EXIT, lleno.stderr);
    assert.match(lleno.stderr, /y el tope es 8: /);
  } finally { borrar(a.T); }
});

test('instalado_SinElPerfilDelEquipoNoMira', () => {
  const a = arbolInstalado();
  try {
    fs.rmSync(path.join(a.arnes, 'team-profile.json'));
    const d = a.empujar({ FAKE_REQUESTS: '5' });
    assert.deepStrictEqual([d.status, d.stderr, d.llamadas], [0, '', []], 'una máquina sin el perfil del equipo que mantiene el arnés no pregunta');
  } finally { borrar(a.T); }
});

// 🔴 Falla con: el freno espera sin fin a un git que no contesta en qué carpeta está el repo (T-1589), o sigue callado.
test('instalado_UnGitQueNoContesta_LoDiceYCuentaIgual', { skip: process.platform === 'win32' ? 'el git de mentira es un guion de sh' : false }, () => {
  const a = arbolInstalado();
  try {
    // el tope, más corto en la copia: se mide que corte y qué dice, no cuánto espera de fábrica
    const guion = path.join(a.arnes, 'scripts', 'hooks', 'pre-push-ci-queue.js');
    fs.writeFileSync(guion, leer(guion).replace(/const GIT_TIMEOUT_MS = \d+/, 'const GIT_TIMEOUT_MS = 1000'));
    const bin = path.join(a.T, 'git-mudo');
    fs.mkdirSync(bin);
    const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *--show-toplevel*) exec sleep 60 ;; esac\nexec '${real}' "$@"\n`, { mode: 0o755 });
    const mudo = a.empujar({ FAKE_REQUESTS: '3', PATH: `${bin}${path.delimiter}${process.env.PATH}` });
    assert.match(mudo.stderr, /^⚠ freno de empujes: git no contestó en 1 s en qué carpeta está el repo; cuento los pedidos sin ese dato\.\n/);
    assert.strictEqual(mudo.status, Q.WAIT_EXIT, `con 3 en marcha espera igual: ${mudo.stderr}`);
    assert.match(fs.readFileSync(a.delEstado(Q.LOG), 'utf8'), /git no contestó en 1 s en qué carpeta está el repo/);
  } finally { borrar(a.T); }
});

test('instalado_UnaRespuestaLargaLlegaEntera', () => {
  const a = arbolInstalado();
  try {
    // 3 pedidos con 300 ejecuciones cada uno y ramas de nombre largo: la respuesta de la pregunta pasa lo que entra en
    // una tubería, y si el proceso saliera antes de terminar de escribirla llegaría cortada («sin respuesta legible»)
    const d = a.empujar({ FAKE_REQUESTS: '3', FAKE_RUNS: '300', FAKE_PADDING: '230' });
    assert.strictEqual(d.status, Q.WAIT_EXIT, d.stderr);
    assert.ok(fs.statSync(a.delEstado(Q.CACHE)).size > 200000, 'la respuesta guardada es larga');
  } finally { borrar(a.T); }
});

// ── el cableado: el pre-push global lo llama antes de las reglas del repo, y su «espera» frena el empuje ────────────
test('cableado_ElPrePushGlobalLoLlamaAntesDeLasReglas', { skip: process.platform === 'win32' ? 'el despachador se prueba con bash' : false }, () => {
  const T = tmp('cableado');
  try {
    const hooks = path.join(T, 'arnes', 'scripts', 'hooks');
    fs.mkdirSync(hooks, { recursive: true });
    const anota = (nombre, rcVar) => `require("fs").appendFileSync(${JSON.stringify(path.join(T, 'llamadas.txt'))}, ${JSON.stringify(nombre)} + "\\n");\nprocess.exit(Number(process.env.${rcVar} || 0));\n`;
    fs.writeFileSync(path.join(hooks, 'public-push-guard.js'), anota('freno', 'RC_FRENO'));
    fs.writeFileSync(path.join(hooks, 'pre-push-repo-rules.js'), anota('reglas', 'RC_REGLAS'));
    fs.writeFileSync(path.join(hooks, 'pre-push-ci-queue.js'), anota('turno', 'RC_TURNO'));
    const repo = path.join(T, 'repo');
    fs.mkdirSync(repo);
    spawnSync('git', ['init', '-q'], { cwd: repo, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
    const correr = (rcs) => {
      fs.rmSync(path.join(T, 'llamadas.txt'), { force: true });
      const r = spawnSync('bash', [DISPATCHER, 'origin', 'https://plataforma.invalid/x/y.git'], {
        cwd: repo, input: push('wt/yo'), encoding: 'utf8',
        env: { PATH: process.env.PATH, HOME: path.join(T, 'casa'), TYCON_GUIDES_DIR: path.join(T, 'arnes'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...rcs },
      });
      let llamadas = []; try { llamadas = fs.readFileSync(path.join(T, 'llamadas.txt'), 'utf8').trim().split('\n'); } catch (_) { /* nadie */ }
      return { status: r.status, llamadas, stderr: r.stderr };
    };
    const sinAviso = (r) => { assert.doesNotMatch(r.stderr, /freno de empujes/); return { status: r.status, llamadas: r.llamadas }; };
    assert.deepStrictEqual(sinAviso(correr({})), { status: 0, llamadas: ['freno', 'turno', 'reglas'] }, 'el turno va antes de las reglas: es lo barato');
    assert.deepStrictEqual(sinAviso(correr({ RC_TURNO: '75' })), { status: 1, llamadas: ['freno', 'turno'] }, 'su «espera» frena el empuje y las reglas no corren');
    assert.deepStrictEqual(sinAviso(correr({ RC_REGLAS: '1' })), { status: 1, llamadas: ['freno', 'turno', 'reglas'] });
    assert.deepStrictEqual(sinAviso(correr({ RC_FRENO: '1' })), { status: 1, llamadas: ['freno'] }, 'con el freno de publicación en rojo no pregunta');
    // un error del propio guion (a medio escribir, un node que muere) no es una «espera»: se dice y el empuje sigue
    const roto = correr({ RC_TURNO: '1' });
    assert.deepStrictEqual([roto.status, roto.llamadas], [0, ['freno', 'turno', 'reglas']]);
    assert.match(roto.stderr, /⚠ el freno de empujes no pudo correr \(salió 1\): el empuje sale igual\./);
    fs.writeFileSync(path.join(hooks, 'pre-push-ci-queue.js'), 'esto no es un guion {\n');
    const aMedias = correr({});
    assert.deepStrictEqual([aMedias.status, aMedias.llamadas], [0, ['freno', 'reglas']]);
    assert.match(aMedias.stderr, /el freno de empujes no pudo correr/);
  } finally { borrar(T); }
});
