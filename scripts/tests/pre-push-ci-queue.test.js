'use strict';
/**
 * pre-push-ci-queue.test.js — el freno de empujes (scripts/hooks/pre-push-ci-queue.js) y su lugar en el pre-push global.
 *
 * EL CASO. Con muchos empujes a la vez, la CI apila ejecuciones y ningún pedido termina (21/11, 23/11 y 7/12, con 24
 * esperando y la cola una hora quieta). Con 3 pedidos del arnés con la CI en marcha, una rama más no sale.
 *
 * QUÉ FIJA:
 *   · qué cuenta: pedidos abiertos distintos con alguna ejecución en cola o en curso, también las que nombran el pedido y
 *     no la rama; no el pedido de la rama que se empuja, ni main, ni la cola de merge, ni un pedido cerrado;
 *   · con 3 no sale y el aviso dice cuántos y cuáles; con 2, sale callado;
 *   · otro repo, otra organización, borrar una rama o empujar sólo una marca no lo tocan, y no se le pregunta a nadie;
 *   · sin poder preguntar (el repo no declarado, la plataforma que no contesta, ejecuciones que no dicen de qué son),
 *     sale con una línea de aviso;
 *   · pregunta por la capa de plataforma: la cola con el conector del repo y los pedidos sin leer sus controles;
 *   · el pre-push global lo llama sólo si las reglas del repo dejaron salir, y su «no» frena el empuje.
 * Nada sale a la red: la capa de plataforma y el arnés del cableado son de mentira, en carpetas de mkdtemp.
 * Correr: node --test scripts/tests/pre-push-ci-queue.test.js   (~1 s)
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const Q = require('../hooks/pre-push-ci-queue.js');
const DISPATCHER = path.join(__dirname, '..', 'hooks', 'git-pre-push-global.sh');

const SHA = 'a'.repeat(40);
const ZERO = '0'.repeat(40);
const push = (branch, sha = SHA) => `refs/heads/${branch} ${sha} refs/heads/${branch} ${ZERO}\n`;
const abierto = (number, sourceBranch) => ({ number, sourceBranch });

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
  assert.deepStrictEqual(Q.countRunning({ runs, open, pushed: ['wt/yo'] }), {
    running: [{ number: 10, branch: 'wt/a' }, { number: 11, branch: 'wt/b' }], unknown: 1,
  });
});

const base = (extra = {}) => ({ remoteUrl: 'https://plataforma.invalid/acme/arnes.git', input: push('wt/yo'), top: '/r',
  repoOf: () => ({ platform: 'x', org: 'acme', repo: 'arnes' }), isOwner: () => true, ...extra });
const enMarcha = (n, extra = []) => async () => ({ ok: true, open: Array.from({ length: n }, (_, i) => abierto(100 + i, `wt/p${i}`)),
  runs: [...Array.from({ length: n }, (_, i) => ({ branch: `wt/p${i}` })), ...extra] });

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
});

test('decide_UnBorradoSaleYVariasRamasSumanCadaUna', async () => {
  const conBorrador = async () => ({ ok: true, runs: [0, 1, 2].map((i) => ({ branch: `wt/p${i}` })),
    open: [...[0, 1, 2].map((i) => abierto(100 + i, `wt/p${i}`)), { number: 200, sourceBranch: 'wt/yo', draft: true }] });
  assert.strictEqual((await Q.decide(base({ ask: conBorrador }))).code, 0, 'el pedido de la rama está en borrador: su CI no corre');
  const dos = await Q.decide(base({ ask: enMarcha(2), input: push('wt/yo') + push('wt/otra') }));
  assert.strictEqual(dos.code, 1, 'con 2 en marcha, dos ramas nuevas pasan el tope');
  assert.match(dos.lines[0], /este empuje suma 2/);
});

test('decide_OtroRepoOtraOrganizacionUnBorradoOUnaMarca_NoLoTocan', async () => {
  let preguntas = 0;
  const ask = async () => { preguntas++; return enMarcha(5)(); };
  assert.strictEqual((await Q.decide(base({ ask, repoOf: () => null }))).code, 0, 'otro repo');
  assert.strictEqual((await Q.decide(base({ ask, isOwner: () => false }))).code, 0, 'otra organización');
  assert.strictEqual((await Q.decide(base({ ask, input: `refs/heads/x ${ZERO} refs/heads/x ${SHA}\n` }))).code, 0, 'borrar una rama');
  assert.strictEqual((await Q.decide(base({ ask, input: `refs/tags/v1 ${SHA} refs/tags/v1 ${ZERO}\n` }))).code, 0, 'sólo una marca');
  assert.strictEqual((await Q.decide(base({ ask, input: push('main') }))).code, 0, 'main no es una rama de pedido');
  assert.strictEqual(preguntas, 0, 'en ninguno le pregunta a la plataforma');
});

test('decide_SinPoderPreguntar_SaleConAviso', async () => {
  const aviso = (d) => { assert.strictEqual(d.code, 0); assert.strictEqual(d.lines.length, 1); return d.lines[0]; };
  assert.match(aviso(await Q.decide(base({ ask: async () => ({ ok: false, why: 'la cola de la CI: red' }) }))),
    /^⚠ no pude contar los pedidos con la CI en marcha \(la cola de la CI: red\): el empuje sale igual\.$/);
  assert.match(aviso(await Q.decide(base({ ask: async () => { throw new Error('se cayó'); } }))), /se cayó/);
  assert.match(aviso(await Q.decide(base({ repoOf: () => ({ undeclared: 'acme/arnes' }) }))), /no está declarado en team-repos\.json/);
});

test('askPlatform_PreguntaLaColaConElConectorDelRepoYLosPedidosSinControles', async () => {
  const llamadas = [];
  const repo = { platform: 'x', org: 'acme', repo: 'arnes' };
  const P = {
    connector: (name) => (name === 'conector-x' ? { manifest: { label: 'X' } } : { problem: `sin ${name}` }),
    nameOf: (r) => `${r.org}/${r.repo}`,
    call: async (m, op, args, opts) => { llamadas.push([op, args, opts.repo]); return { ok: true, value: [{ branch: 'wt/a' }] }; },
    run: async (op, args, opts) => { llamadas.push([op, args, opts.repo]); return { ok: true, value: [abierto(1, 'wt/a')] }; },
  };
  const TR = { connectorOf: (p) => (p === 'x' ? 'conector-x' : null) };
  const g = await Q.askPlatform(repo, { env: {}, P, TR });
  assert.deepStrictEqual(g, { ok: true, runs: [{ branch: 'wt/a' }], open: [{ ...abierto(1, 'wt/a'), draft: false }] }, 'de cada pedido, sólo el número, la rama y si es borrador');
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
  assert.strictEqual(Q.harnessRepo('https://h/otro/repo', { H, P: { identityByName: () => declarado } }), null);
  assert.strictEqual(Q.harnessRepo('no es una dirección', { H, P: { identityByName: () => declarado } }), null);
  assert.strictEqual(Q.harnessRepo('https://h/acme/arnes.git', { H: { ...H, declaradas: () => ({ publicas: [] }) }, P: { identityByName: () => declarado } }), null, 'sin declararlo público, no');
});

// De punta a punta sobre un árbol con la forma del instalado (sin .git): el remoto público declarado, el perfil del
// equipo dueño y la pregunta de mentira. Es el caso que una prueba que inyecta todo no ve.
test('decide_EnUnArbolComoElInstalado_Cuenta', async () => {
  const d = await Q.decide({ remoteUrl: 'https://github.com/TYCON-SA/tycon-harness.git', input: push('wt/yo'), top: null,
    isOwner: () => true, ask: enMarcha(3) });
  // el árbol de esta copia declara el repo público (scripts/setup/public-remotes.json); si su team-repos.json no está,
  // avisa que no está declarado: en los dos casos no sale callado
  assert.ok(d.code === 1 || /no está declarado/.test(d.lines[0] || ''), JSON.stringify(d));
});

// ── el cableado: el pre-push global lo llama después de las reglas del repo, y su «no» frena el empuje ──────────────
test('cableado_ElPrePushGlobalLoLlamaAntesDeLasReglas', { skip: process.platform === 'win32' ? 'el despachador se prueba con bash' : false }, () => {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-queue-'));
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
      return { status: r.status, llamadas };
    };
    assert.deepStrictEqual(correr({}), { status: 0, llamadas: ['freno', 'turno', 'reglas'] }, 'el turno va antes de las reglas: es lo barato');
    assert.deepStrictEqual(correr({ RC_TURNO: '1' }), { status: 1, llamadas: ['freno', 'turno'] }, 'su «no» frena el empuje y las reglas no corren');
    assert.deepStrictEqual(correr({ RC_REGLAS: '1' }), { status: 1, llamadas: ['freno', 'turno', 'reglas'] });
    assert.deepStrictEqual(correr({ RC_FRENO: '1' }), { status: 1, llamadas: ['freno'] }, 'con el freno de publicación en rojo no pregunta');
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
});

test('askWithLimit_TopeDeTiempoYCuentaCompartida60Segundos', () => {
  const st = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-queue-st-'));
  try {
    let corridas = 0;
    const bien = () => { corridas++; return { status: 0, stdout: JSON.stringify({ ok: true, runs: [], open: [] }) }; };
    const repo = { platform: 'x', org: 'acme', repo: 'arnes' };
    assert.deepStrictEqual(Q.askWithLimit(repo, { stateDir: st, now: 1000, run: bien }), { ok: true, runs: [], open: [] });
    Q.askWithLimit(repo, { stateDir: st, now: 1000 + 59000, run: bien });
    assert.strictEqual(corridas, 1, 'dentro de los 60 segundos usa la cuenta guardada');
    Q.askWithLimit(repo, { stateDir: st, now: 1000 + 61000, run: bien });
    assert.strictEqual(corridas, 2, 'pasados, vuelve a preguntar');
    assert.match(Q.askWithLimit({ ...repo, repo: 'otro' }, { stateDir: st, now: 1000, run: () => ({ error: { code: 'ETIMEDOUT' } }) }).why, /no contestó en 15 segundos/);
    assert.match(Q.askWithLimit({ ...repo, repo: 'otro' }, { stateDir: st, now: 1000, run: () => ({ status: 1, stdout: 'x' }) }).why, /sin respuesta legible/);
  } finally { fs.rmSync(st, { recursive: true, force: true }); }
});
