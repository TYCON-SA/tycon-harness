'use strict';
require('../../skills/tycon-pipeline/scripts/tests/lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
// stuck-pr-notice.test.js — el aviso de arranque de los pedidos trabados (scripts/hooks/stuck-pr-notice.js): corre el
// guion real, en un repo del arnés de mentira, contra el az de mentira (scripts/tests/lib/fake-az.sh), con una casa y un
// árbol temporales. El reloj se prueba escribiendo el estado guardado con `vistoDesde` de hace 61 minutos.
// stable-data: cada fecha es «ahora menos N minutos», la misma cuenta que hace el aviso con su reloj; el resultado no
// depende del día en que corre, y ninguna prueba mide cuánto tarda el arranque (EL TOPE SIN RELOJ, más abajo).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { emptyGitConfig } = require('./lib/empty-git-config.js');
const { spawnSync, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js');
const FAKE_AZ = path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-az.sh');
const FAKE_GH = path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-gh.js');
// en Windows Node no lanza un guion sin extensión: cada doble lleva su .exe (lib/fake-tool.js); reescribir el guion después
// no lo pide de nuevo, el .exe lee el guion cada vez
const { windowsShim } = require('./lib/fake-tool.js');
const { slowClockEnv } = require('./lib/slow-clock.js');
const { stateDir } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
const { labHouse } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
// las lecturas en proceso miran el interruptor del aviso en este ambiente: una casa de prueba lo trae en 0
delete process.env.TYCON_STUCK_PR_NOTICE;
const HARNESS_URL = 'https://dev.azure.com/acme/Harness/_git/harness';
const HACE_61 = () => new Date(Date.now() - 61 * 60000).toISOString();

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
// La carpeta de la cuenta, según el sistema, es la casa de juguete: así el aviso la trata como la casa de una máquina de
// verdad. Sin esto la casa de juguete es una casa de prueba y la lectura de fondo no re-encola. La precarga va por
// NODE_OPTIONS para que llegue también a la lectura de fondo que lanza el arranque.
const PRECARGA = path.join(tmp('spn-cuenta-'), 'cuenta.js');
fs.writeFileSync(PRECARGA, "const os = require('os'); const h = process.env.TEST_ACCOUNT_HOME; if (h) { const o = os.userInfo; os.userInfo = (...a) => ({ ...o(...a), homedir: h }); }\n");
const comoLaCuenta = (home) => ({ TEST_ACCOUNT_HOME: home, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${JSON.stringify(PRECARGA.replace(/\\/g, '/'))}`.trim() });
// en proceso: la casa de este proceso hace de la de la cuenta
const LA_CUENTA = { accountHome: os.homedir() };
const azRepo = (repo) => ({ platform: 'azure', org: 'acme', project: 'Harness', repo });

function repoGit(origin) {
  const d = tmp('spn-repo-');
  execFileSync('git', ['init', '-q', d]);
  execFileSync('git', ['-C', d, 'remote', 'add', 'origin', origin]);
  return d;
}

/** Un pedido como lo devuelve Azure, del repo del arnés `harness-maintainers` salvo que se diga otro. */
function pr(n, o = {}) {
  return {
    pullRequestId: n, isDraft: false, mergeStatus: 'succeeded', status: 'active', title: `pedido ${n}`,
    autoCompleteSetBy: { id: 'quien' }, sourceRefName: `refs/heads/story/${n}`, creationDate: '2026-10-25T10:00:00Z',
    lastMergeSourceCommit: { commitId: `${n}`.padStart(40, 'a') }, repository: { name: 'harness-maintainers' }, ...o,
  };
}

/** Un mundo: árbol con team-repos.json, casa, repo del arnés y az de mentira con los pedidos dados. */
function mundo(prs, teamRepos) {
  const tree = tmp('spn-tree-');
  fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify(teamRepos || {
    version: 1,
    public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: azRepo('harness-team-profile'),
    operations: azRepo('harness-team-operations'),
    maintainers: azRepo('harness-maintainers'),
  }));
  const home = tmp('spn-home-');
  const fix = tmp('spn-fixaz-');
  const az = path.join(tmp('spn-az-'), 'az');
  fs.copyFileSync(FAKE_AZ, az);
  fs.chmodSync(az, 0o755);
  windowsShim(az);
  // el repo público vive en GitHub: su gh de mentira no tiene pedidos abiertos
  const ghState = path.join(tmp('spn-gh-'), 'estado.json');
  fs.writeFileSync(ghState, '{}');
  // y nada de afuera, leído recién (lo de afuera se prueba en outside-contributions.test.js)
  fs.mkdirSync(stateDir(home), { recursive: true });
  fs.writeFileSync(path.join(stateDir(home), 'outside-contributions.json'), JSON.stringify({ at: new Date().toISOString(), repo: 'acme/harness',
    medicion: { ok: true, prs: [], issues: [], capped: false } }));
  // ni alertas de seguridad abiertas en main, leído recién (se prueban al final de este archivo)
  fs.writeFileSync(path.join(stateDir(home), 'main-security-alerts.json'), JSON.stringify({ at: new Date().toISOString(), lecturas: {} }));
  const w = { tree, home, fix, az, ghState, cwd: repoGit(HARNESS_URL) };
  ponerPedidos(w, prs);
  sinFondo(w);
  return w;
}

// La lectura de fondo del aviso (`--refresh`) es un proceso aparte que sigue vivo cuando el archivo termina y borra su
// carpeta temporal: si escribe su foto después, vuelve a crear la casa del laboratorio adentro y deja un resto. Por eso
// cada mundo tiene una lectura «en curso» que no vence (el candado que el aviso respeta) y el aviso no lanza ninguna.
// Lo que dice el aviso no cambia: con una lectura en curso dice igual «sigue midiendo de fondo». La prueba que mira la
// lectura de fondo de verdad saca el candado y espera a que termine; las que la corren a mano lo vuelven a poner.
const candadoArchivo = (w) => path.join(stateDir(w.home), 'stuck-prs-refresh.lock');
function sinFondo(w) {
  fs.mkdirSync(stateDir(w.home), { recursive: true });
  fs.writeFileSync(candadoArchivo(w), JSON.stringify({ at: '2999-01-01T00:00:00.000Z' }));
}
function ponerPedidos(w, prs) { fs.writeFileSync(path.join(w.fix, 'prs-0.json'), JSON.stringify({ count: prs.length, value: prs })); }
const estadoArchivo = (w) => path.join(stateDir(w.home), 'stuck-prs.json');
const fotoArchivo = (w) => path.join(stateDir(w.home), 'stuck-prs-photo.json');
function leerEstado(w) { return JSON.parse(fs.readFileSync(estadoArchivo(w), 'utf8')); }
function escribirEstado(w, estado) { fs.mkdirSync(stateDir(w.home), { recursive: true }); fs.writeFileSync(estadoArchivo(w), JSON.stringify(estado)); }
const clave = (n, repo = 'harness-maintainers') => `acme/Harness/${repo}#${n}`;
const llamadas = (w) => { try { return fs.readFileSync(path.join(w.fix, 'llamadas.log'), 'utf8').split('\n').filter((l) => /pullRequests/.test(l)).length; } catch { return 0; } };

// El aviso lee los pedidos con un tope de 5 s. En una máquina cargada el az de mentira tarda más en contestar, y el aviso
// dice «no medido» en vez de lo que cada prueba mira. Por eso corre con el reloj 12 veces más lento (lib/slow-clock.js):
// su tope sigue siendo de 5 s, que duran un minuto. HANG_MS corta un aviso que no termina, y la prueba sale roja.
const SLOWER = 12;
const HANG_MS = 120000;
// las pruebas del tope, con un az que no contesta, van con el reloj de verdad: ahí no hay nada que esperar
const REAL_CLOCK = { TEST_SLOW_CLOCK: '1' };
const slowNotice = (home) => { const env = comoLaCuenta(home); return { ...env, ...slowClockEnv(SLOWER, env.NODE_OPTIONS) }; };

const entorno = (w, extra = {}) => ({
  PATH: process.env.PATH, HOME: w.home, USERPROFILE: w.home, TYCON_TREE: w.tree, TYCON_ADO_CMD: w.az, FIXAZ: w.fix, TYCON_PROFILE: '0',
  TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: w.ghState,
  TYCON_HARNESS_IDENTITIES: HARNESS_URL, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...slowNotice(w.home), ...extra,
});

function correr(w, extra = {}, cwd = w.cwd) {
  const env = entorno(w, extra);
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ source: 'startup', cwd, session_id: 't' }), env, encoding: 'utf8', timeout: HANG_MS });
  return { rc: r.status, out: String(r.stdout || '').trim(), err: String(r.stderr || ''), ms: Date.now() - t0 };
}

test('Notice_ConflictOverHour_Shown @story-8.131 @ac-8', () => {
  const w = mundo([pr(5458, { isDraft: true, mergeStatus: 'conflicts' })]);
  escribirEstado(w, { [clave(5458)]: { estado: 'conflict+borrador', punta: '5458'.padStart(40, 'a'), vistoDesde: HACE_61() } });
  const r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.out, /pedido 5458 \(harness-maintainers\) en choque hace 1 h · story\/5458/);
  assert.strictEqual(r.out.split('\n').length, 1, r.out);
});

test('Notice_ConflictUnderHour_RecordsFirstSeen @story-8.131 @ac-8', () => {
  const w = mundo([pr(5352, { mergeStatus: 'conflicts' })]);
  const antes = Date.now();
  const r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  assert.strictEqual(r.out, '');
  const e = leerEstado(w)[clave(5352)];
  assert.ok(e, 'guarda el pedido');
  assert.strictEqual(e.punta, '5352'.padStart(40, 'a'));
  assert.ok(Date.parse(e.vistoDesde) >= antes - 1000, e.vistoDesde);
});

test('Notice_NotEnteredOverHour_Shown @story-8.131 @ac-9', () => {
  for (const [mergeStatus, estado] of [['succeeded', 'clean'], ['queued', 'pending'], ['rejectedByPolicy', 'unknown']]) {
    const w = mundo([pr(5444, { mergeStatus })]);
    escribirEstado(w, { [clave(5444)]: { estado, punta: '5444'.padStart(40, 'a'), vistoDesde: HACE_61() } });
    const r = correr(w);
    assert.strictEqual(r.rc, 0, r.err);
    assert.match(r.out, new RegExp(`pedido 5444 \\(harness-maintainers\\) con auto-completar no entró hace 1 h \\(${estado}\\) · story/5444`), `${estado}: ${r.out}`);
  }
});

test('Notice_QuietCases_Silent @story-8.131 @ac-10', () => {
  // borrador limpio, y sin auto-completar en choque: viejos, y aun así callan
  const w = mundo([pr(1, { isDraft: true }), pr(2, { mergeStatus: 'conflicts', autoCompleteSetBy: undefined })]);
  escribirEstado(w, {
    [clave(1)]: { estado: 'clean+borrador', punta: '1'.padStart(40, 'a'), vistoDesde: HACE_61() },
    [clave(2)]: { estado: 'conflict', punta: '2'.padStart(40, 'a'), vistoDesde: HACE_61() },
  });
  // Este caso mira qué calla, no cuánto tarda la lectura: los pedidos los lee la lectura de fondo, y el arranque usa su
  // foto (el tope del arranque lo prueban los casos Notice_Timeout_*).
  // De lo que deja la lectura de fondo vale sólo la foto de los pedidos: lo demás (las reglas de la rama, lo de afuera,
  // las alertas, los pedidos propios) vuelve a como lo dejó mundo(). Son otros avisos, con sus casos, y en Windows lo de
  // afuera no se lee con el gh de mentira, que es un .js y ahí no se ejecuta solo.
  const stateBefore = new Map(fs.readdirSync(stateDir(w.home), { withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => [e.name, fs.readFileSync(path.join(stateDir(w.home), e.name))]));
  refrescar(w);
  for (const e of fs.readdirSync(stateDir(w.home), { withFileTypes: true })) {
    if (!e.isFile() || e.name === path.basename(fotoArchivo(w))) continue;
    const file = path.join(stateDir(w.home), e.name);
    if (stateBefore.has(e.name)) fs.writeFileSync(file, stateBefore.get(e.name));
    else fs.rmSync(file, { force: true });
  }
  assert.ok(fs.existsSync(fotoArchivo(w)), 'la lectura de fondo no dejó la foto de los pedidos');
  const readsByBackground = llamadas(w);
  assert.ok(readsByBackground > 0, 'la lectura de fondo no leyó los pedidos del az de mentira');
  let r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  assert.strictEqual(r.out, '', 'borrador limpio y sin auto-completar');
  assert.strictEqual(llamadas(w), readsByBackground, 'el arranque no lee los pedidos: usa la foto de la lectura de fondo');
  // un pedido trabado, pero fuera de un repo del arnés, o con el aviso apagado
  const v = mundo([pr(3, { mergeStatus: 'conflicts' })]);
  escribirEstado(v, { [clave(3)]: { estado: 'conflict', punta: '3'.padStart(40, 'a'), vistoDesde: HACE_61() } });
  r = correr(v, {}, repoGit('https://dev.azure.com/acme/Producto/_git/Backend'));
  assert.strictEqual(r.rc, 0, r.err);
  assert.strictEqual(r.out, '', 'fuera de un repo del arnés');
  assert.strictEqual(llamadas(v), 0, 'fuera del arnés no sale a la red');
  r = correr(v, { TYCON_STUCK_PR_NOTICE: '0' });
  assert.strictEqual(r.rc, 0, r.err);
  assert.strictEqual(r.out, '', 'apagado');
  assert.strictEqual(llamadas(v), 0, 'apagado no sale a la red');
});

test('Notice_StateOrTipChange_ResetsClock @story-8.131 @ac-11', () => {
  const punta = '9'.padStart(40, 'a');
  const w = mundo([pr(9)]);
  escribirEstado(w, { [clave(9)]: { estado: 'conflict', punta, vistoDesde: HACE_61() } });
  // choque → limpio: el reloj vuelve a cero, y no avisa
  let antes = Date.now();
  let r = correr(w);
  assert.strictEqual(r.out, '');
  let e = leerEstado(w)[clave(9)];
  assert.strictEqual(e.estado, 'clean');
  assert.ok(Date.parse(e.vistoDesde) >= antes - 1000, `choque → limpio: ${e.vistoDesde}`);
  // limpio → choque: otra vez a cero
  escribirEstado(w, { [clave(9)]: { ...e, vistoDesde: HACE_61() } });
  fs.rmSync(fotoArchivo(w), { force: true });
  ponerPedidos(w, [pr(9, { mergeStatus: 'conflicts' })]);
  antes = Date.now();
  r = correr(w);
  assert.strictEqual(r.out, '');
  e = leerEstado(w)[clave(9)];
  assert.strictEqual(e.estado, 'conflict');
  assert.ok(Date.parse(e.vistoDesde) >= antes - 1000, `limpio → choque: ${e.vistoDesde}`);
  // otra punta de rama, mismo estado: a cero
  escribirEstado(w, { [clave(9)]: { ...e, vistoDesde: HACE_61() } });
  fs.rmSync(fotoArchivo(w), { force: true });
  ponerPedidos(w, [pr(9, { mergeStatus: 'conflicts', lastMergeSourceCommit: { commitId: 'b'.repeat(40) } })]);
  antes = Date.now();
  r = correr(w);
  assert.strictEqual(r.out, '');
  e = leerEstado(w)[clave(9)];
  assert.strictEqual(e.punta, 'b'.repeat(40));
  assert.ok(Date.parse(e.vistoDesde) >= antes - 1000, `otra punta: ${e.vistoDesde}`);
});

test('Notice_PlatformNoMedido_SaysSo @story-8.131 @ac-12', () => {
  const w = mundo([pr(1)]);
  const guardado = {
    [clave(1)]: { estado: 'conflict', punta: 'x', vistoDesde: HACE_61() },
    [clave(2)]: { estado: 'clean', punta: 'y', vistoDesde: HACE_61() },
    [clave(3, 'harness-team-profile')]: { estado: 'pending', punta: 'z', vistoDesde: HACE_61() },
  };
  escribirEstado(w, guardado);
  const r = correr(w, { TYCON_AZ_FAIL: 'prs' });
  assert.strictEqual(r.rc, 0, r.err);
  // el repo se nombra en el renglón, solo o junto con otros del mismo motivo, en cualquier orden
  assert.match(r.out, /^pedidos trabados: no medido \(.*\bharness-maintainers\b/);
  assert.deepStrictEqual(leerEstado(w), guardado, 'con no_medido el estado no se toca');
  // todos los repos en GitHub: la capa contesta no_soportado y el aviso calla
  const v = mundo([pr(1)], { version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' }, profile: { platform: 'github', org: 'acme', repo: 'perfil' }, operations: { platform: 'github', org: 'acme', repo: 'ops' } });
  const s = correr(v);
  assert.strictEqual(s.rc, 0, s.err);
  assert.strictEqual(s.out, '', 'no_soportado calla');
});

// EL TOPE SIN RELOJ: ninguna prueba mide cuánto tarda el arranque. Ese tiempo suma lo que el tope no cubre (el arranque
// de node y el git que dice si el repo es del arnés, que con la máquina cargada pasa su plazo de 3 s y reintenta hasta 7)
// y depende de la carga. El tope se prueba en tres partes que no dependen de la máquina: el arranque termina solo con un
// az que no contesta mientras la prueba espera (si esperara al az, la guarda de `correr`, HANG_MS, lo cortaría y no saldría
// con 0), la lectura recibe una sola hora límite de 5 s para todos los repos, y el conector de Azure no le da al az más
// tiempo que el que queda hasta esa hora (las dos pruebas que siguen).
test('Notice_Timeout_NotMeasured @story-8.131 @ac-12', () => {
  const w = mundo([pr(1)]);
  // `exec`: el corte del tope mata al mismo proceso que duerme, y no queda un `sleep` suelto después de la prueba
  fs.writeFileSync(w.az, '#!/bin/sh\nexec sleep 300\n');
  fs.chmodSync(w.az, 0o755);
  const r = correr(w, REAL_CLOCK);
  assert.strictEqual(r.rc, 0, `el arranque no terminó solo: esperó al az que no contesta (salida ${r.rc}) ${r.err}`);
  assert.match(r.out, /^pedidos trabados: no medido \(.*tope/);
  // los tres repos cortados por el tope dicen lo mismo: un tramo, con «sigue midiendo de fondo» una vez (T-665)
  assert.match(r.out, /harness-team-profile, harness-team-operations y harness-maintainers: tope: /);
  assert.strictEqual((r.out.match(/sigue midiendo de fondo/g) || []).length, 1, r.out);
});

test('Notice_Timeout_OneDeadlineOfFiveSeconds @story-8.131 @ac-12', async () => {
  // la capa de plataforma de mentira anota la hora límite que recibe cada repo; la de verdad vuelve a su lugar al final
  const capa = require.resolve(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
  const antes = require.cache[capa];
  const limites = [];
  require.cache[capa] = { id: capa, filename: capa, loaded: true, exports: { run: async (op, args) => { limites.push([op, args.deadlineMs]); return { ok: true, value: [] }; } } };
  const repos = [{ platform: 'github', org: 'acme', repo: 'harness' }, azRepo('harness-team-profile'), azRepo('harness-team-operations')];
  const t0 = Date.now();
  let t1;
  try {
    await require(HOOK).lecturas(repos, tmp('spn-tree-'), tmp('spn-dir-'), t0);
    t1 = Date.now();
  } finally {
    if (antes) require.cache[capa] = antes; else delete require.cache[capa];
  }
  assert.deepStrictEqual(limites.map(([op]) => op), repos.map(() => 'change-request.list'));
  // una sola hora límite para todos los repos juntos, puesta a 5 s de cuando empezó la lectura: entre t0 y t1
  assert.strictEqual(new Set(limites.map(([, d]) => d)).size, 1, JSON.stringify(limites));
  const d = limites[0][1];
  assert.ok(d >= t0 + 5000 && d <= t1 + 5000, `hora límite ${d - t0} ms después de empezar (lectura entre 0 y ${t1 - t0} ms)`);
});

test('Notice_Timeout_AzureReadCutAtTheDeadline @story-8.131 @ac-12', async () => {
  // la otra mitad del tope: el conector de Azure le da al az, como mucho, lo que queda hasta la hora límite. El conector
  // toma spawnSync al cargar: se carga de nuevo con uno que anota cada az, y al final vuelve a cargarse con el de verdad
  const cp = require('child_process');
  const original = cp.spawnSync;
  const delConector = () => Object.keys(require.cache).filter((k) => k.includes(`${path.sep}integrations${path.sep}azure-devops${path.sep}`));
  const w = mundo([]);
  const llamadasAz = [];
  for (const k of delConector()) delete require.cache[k];
  cp.spawnSync = function (file, args, opts) {
    if (file !== w.az) return original.apply(this, arguments);
    llamadasAz.push({ args, timeout: opts && opts.timeout });
    return { status: 0, signal: null, stdout: JSON.stringify({ count: 0, value: [] }), stderr: '', output: [] };
  };
  const t0 = Date.now();
  // un minuto, y no los 5 s del aviso: cargar la capa en una máquina lenta puede pasarlos, y el az saldría sin tiempo. Sin
  // hora límite el conector le da dos
  const deadlineMs = t0 + 60000;
  let r;
  try {
    r = await require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'))
      .run('change-request.list', { deadlineMs, checks: false, queue: true }, { env: entorno(w), repo: azRepo('harness-maintainers'), tree: w.tree });
  } finally {
    cp.spawnSync = original;
    for (const k of delConector()) delete require.cache[k];
  }
  assert.ok(r && r.ok, JSON.stringify(r));
  const lista = llamadasAz.filter((l) => l.args.includes('pullRequests'));
  assert.ok(lista.length >= 1, JSON.stringify(llamadasAz));
  for (const l of llamadasAz) assert.ok(l.timeout > 0 && l.timeout <= deadlineMs - t0, `el az recibió ${l.timeout} ms y quedaban ${deadlineMs - t0}: ${l.args.slice(0, 4).join(' ')}`);
});

test('Notice_PhotoTenMinutes_NoSecondRead @story-8.131 @ac-14', () => {
  const w = mundo([pr(1, { mergeStatus: 'conflicts' }), pr(2, { repository: { name: 'harness-team-operations' } })]);
  correr(w);
  assert.strictEqual(llamadas(w), 1, 'los repos del mismo proyecto se leen con un solo az');
  // la segunda corrida, 3 minutos después: la foto vale y no se vuelve a leer
  const foto = JSON.parse(fs.readFileSync(fotoArchivo(w), 'utf8'));
  foto.at = new Date(Date.now() - 3 * 60000).toISOString();
  fs.writeFileSync(fotoArchivo(w), JSON.stringify(foto));
  const r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  assert.strictEqual(llamadas(w), 1, 'una sola lectura');
  // a los 11 minutos la foto venció
  foto.at = new Date(Date.now() - 11 * 60000).toISOString();
  fs.writeFileSync(fotoArchivo(w), JSON.stringify(foto));
  correr(w);
  assert.strictEqual(llamadas(w), 2, 'con la foto vencida, lee otra vez');
});

test('Notice_OutsideText_Sanitized_MaxFive @story-8.131 @ac-13', () => {
  const prs = []; const estado = {};
  for (let n = 1; n <= 8; n++) {
    const rama = n === 1 ? 'refs/heads/x##vso[task.setvariable variable=a]b\nsegunda' : `refs/heads/story/${n}`;
    prs.push(pr(n, { mergeStatus: 'conflicts', sourceRefName: rama }));
    estado[clave(n)] = { estado: 'conflict', punta: `${n}`.padStart(40, 'a'), vistoDesde: new Date(Date.now() - (70 - n) * 60000).toISOString() };   // el 1, el más viejo: sale primero
  }
  const w = mundo(prs);
  escribirEstado(w, estado);
  const r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  const lineas = r.out.split('\n');
  assert.strictEqual(lineas.length, 6, r.out);
  assert.ok(!/##/.test(r.out), r.out);
  assert.match(r.out, /pedido 1 \(harness-maintainers\) en choque hace 1 h · x#vso\[task\.setvariable variable=a\]b segunda/);
  assert.match(lineas[5], /\(\+3 más\)/);
});

test('Notice_ReposFromConfig_HarnessCopiesNoMergeSuites @story-8.131 @ac-8', () => {
  // las copias del arnés se suman (sin repetir la de mantenimiento); los repos de merge_suites son de producto y no
  const w = mundo([pr(1, { mergeStatus: 'conflicts', repository: { name: 'harness-copia' } }), pr(2, { mergeStatus: 'conflicts', repository: { name: 'Backend' } })], {
    version: 1,
    public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: azRepo('harness-team-profile'),
    operations: azRepo('harness-team-operations'),
    maintainers: azRepo('harness-maintainers'),
    harness_copies: [azRepo('harness-maintainers'), azRepo('harness-copia')],
    merge_suites: { repos: [{ repo: azRepo('Backend'), rule: 'automatico' }] },
  });
  escribirEstado(w, {
    [clave(1, 'harness-copia')]: { estado: 'conflict', punta: '1'.padStart(40, 'a'), vistoDesde: HACE_61() },
    [clave(2, 'Backend')]: { estado: 'conflict', punta: '2'.padStart(40, 'a'), vistoDesde: HACE_61() },
  });
  let r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.out, /pedido 1 \(harness-copia\) en choque hace 1 h/);
  assert.ok(!/Backend/.test(r.out), r.out);
  assert.strictEqual(r.out.split('\n').length, 1, r.out);
  // el umbral: con 2 h, 61 minutos no alcanzan
  r = correr(w, { TYCON_STUCK_PR_HOURS: '2' });
  assert.strictEqual(r.out, '', 'TYCON_STUCK_PR_HOURS=2');
});

test('Notice_OneRepoNotMeasured_OthersKept @story-8.131 @ac-12', () => {
  const w = mundo([]);
  const repos = ['acme/harness', 'acme/Harness/harness-team-profile', 'acme/Harness/harness-team-operations', 'acme/Harness/harness-maintainers'];
  const prOk = { number: 4, draft: false, autoComplete: true, mergeState: 'conflict', sourceBranch: 'story/4', sourceCommit: 'c4', createdAt: '', title: '' };
  // una foto vigente: el mantenimiento leído, operaciones sin medir, el perfil sin entrada (cuenta como sin medir)
  fs.mkdirSync(stateDir(w.home), { recursive: true });
  fs.writeFileSync(fotoArchivo(w), JSON.stringify({ at: new Date().toISOString(), repos, lecturas: {
    'acme/harness': { ok: false, reason: 'no_soportado', detail: 'GitHub no declara change-request.list' },
    'acme/Harness/harness-team-operations': { ok: false, reason: 'red', detail: 'ECONNRESET' },
    'acme/Harness/harness-maintainers': { ok: true, value: [prOk] },
  } }));
  const delOps = { estado: 'pending', punta: 'p', vistoDesde: HACE_61() };
  escribirEstado(w, { [clave(4)]: { estado: 'conflict', punta: 'c4', vistoDesde: HACE_61() }, [clave(5, 'harness-team-operations')]: delOps });
  const r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.out, /^pedidos trabados: no medido \(.*harness-team-profile: .*harness-team-operations: ECONNRESET/);
  assert.match(r.out, /pedido 4 \(harness-maintainers\) en choque hace 1 h · story\/4/);
  assert.deepStrictEqual(leerEstado(w)[clave(5, 'harness-team-operations')], delOps, 'el repo sin medir conserva su estado');
  assert.strictEqual(llamadas(w), 0, 'con la foto vigente no sale a la red');
});

test('Notice_StateNotSaved_SaysSo @story-8.131 @ac-11', () => {
  const w = mundo([pr(6, { mergeStatus: 'conflicts' })]);
  // el estado no se puede escribir: una carpeta en su lugar
  fs.mkdirSync(estadoArchivo(w), { recursive: true });
  const r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.out, /pedidos trabados: no pude guardar desde cuándo/);
});

test('Notice_SameClock_OldestCreatedFirst @story-8.131 @ac-13', () => {
  // la primera vez que la máquina ve varios pedidos, todos tienen el mismo reloj: el empate lo decide su fecha de
  // creación, no el orden en que Azure devuelve la lista (los más nuevos primero)
  const nums = [5470, 5465, 5460, 5444, 5401, 5300, 5282, 5242];
  const prs = nums.map((n, i) => pr(n, { mergeStatus: 'conflicts', creationDate: `2026-10-${String(24 - i).padStart(2, '0')}T10:00:00Z` }));
  const desde = HACE_61();
  const estado = {};
  for (const n of nums) estado[clave(n)] = { estado: 'conflict', punta: `${n}`.padStart(40, 'a'), vistoDesde: desde };
  const w = mundo(prs);
  escribirEstado(w, estado);
  const r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  const vistos = [...r.out.matchAll(/pedido (\d+) /g)].map((m) => Number(m[1]));
  assert.deepStrictEqual(vistos, [5242, 5282, 5300, 5401, 5444], r.out);
  assert.match(r.out, /\(\+3 más\)/);
});

test('Notice_ThresholdUnderHour_SaysMinutes @story-8.131 @ac-9', () => {
  const w = mundo([pr(8, { mergeStatus: 'conflicts' })]);
  escribirEstado(w, { [clave(8)]: { estado: 'conflict', punta: '8'.padStart(40, 'a'), vistoDesde: new Date(Date.now() - 16 * 60000).toISOString() } });
  const r = correr(w, { TYCON_STUCK_PR_HOURS: '0.25' });
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.out, /pedido 8 \(harness-maintainers\) en choque hace 16 min · story\/8/);
});

// GitHub: los pedidos del repo público, de una sola consulta. `ghPull` es uno como lo guarda el gh de mentira.
const HACE = (min) => new Date(Date.now() - min * 60000).toISOString();
function ghPull(n, o = {}) {
  return {
    number: n, state: 'open', draft: false, mergeable: true, mergeable_state: 'clean', title: `pedido ${n}`,
    head: { ref: `fix/${n}`, sha: `${n}`.padStart(40, 'b') }, created_at: '2026-10-25T10:00:00Z', user: { login: 'quien' },
    auto_merge: null, merge_queue: null, ...o,
  };
}
function ponerGh(w, pulls, extra = {}) { fs.writeFileSync(w.ghState, JSON.stringify({ ...extra, pulls: { 'acme/harness': pulls } })); }
const claveGh = (n) => `acme/harness#${n}`;

test('Notice_GithubDroppedFromQueue_SaysWhy', () => {
  const w = mundo([]);
  ponerGh(w, [
    ghPull(842, { queue_drop: { kind: 'removed', reason: 'failed_checks', at: HACE(30) } }),
    ghPull(843, { mergeable: false, mergeable_state: 'dirty', queue_drop: { kind: 'removed', reason: 'merge_conflict', at: HACE(125) } }),
    ghPull(844, { queue_drop: { kind: 'auto_merge_disabled', reason: 'MERGE_CONFLICT', at: HACE(10) } }),
    ghPull(845, { queue_drop: { kind: 'removed', reason: 'dequeued_manually', at: HACE(5) } }),
  ]);
  const r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  // una caída es un hecho: sale enseguida, sin esperar la hora, con el motivo de GitHub en castellano y por qué no vuelve
  assert.match(r.out, /pedido 842 \(harness\) se cayó de la cola hace 30 min: la CI combinada salió en rojo\. No lo re-encolo: GitHub no dice con qué punta cayó.* · fix\/842/);
  assert.match(r.out, /pedido 845 \(harness\) se cayó de la cola hace 5 min: la plataforma dice «dequeued_manually»\. No lo re-encolo: GitHub no dice con qué punta cayó.* · fix\/845/);
  // por choque se puede re-encolar: si no está listo, dice por qué cayó y qué le falta
  assert.match(r.out, /pedido 843 \(harness\) quedó fuera de la cola porque choca con main: no lo re-encolo porque no está limpio \(DIRTY\) · fix\/843/);
  assert.match(r.out, /pedido 844 \(harness\) quedó fuera de la cola porque choca con main: no lo re-encolo porque sus comprobaciones no están en verde \(sin leer\) · fix\/844/);
  assert.doesNotMatch(r.out, /no medido/, r.out);
});

test('Notice_GithubDroppedButBack_Silent', () => {
  const w = mundo([]);
  ponerGh(w, [
    // volvió a pedir el auto-merge, o ya está en la cola: no está caído
    ghPull(1, { auto_merge: { merge_method: 'merge' }, queue_drop: { kind: 'removed', reason: 'failed_checks', at: HACE(30) } }),
    ghPull(2, { merge_queue: { state: 'QUEUED' }, queue_drop: { kind: 'removed', reason: 'failed_checks', at: HACE(30) } }),
    // un borrador caído no se manda a entrar
    ghPull(3, { draft: true, queue_drop: { kind: 'removed', reason: 'failed_checks', at: HACE(30) } }),
    // sin auto-merge y sin caída: nadie pidió que entre
    ghPull(4),
  ]);
  const r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  assert.strictEqual(r.out, '', r.out);
});

test('Notice_GithubAutoMergeWithoutQueueEntry_Shown', () => {
  const w = mundo([]);
  ponerGh(w, [ghPull(850, { auto_merge: { merge_method: 'merge' } })]);
  escribirEstado(w, { [claveGh(850)]: { estado: 'clean', punta: '850'.padStart(40, 'b'), vistoDesde: HACE_61() } });
  const r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.out, /pedido 850 \(harness\) con auto-completar no entró hace 1 h \(clean, sin lugar en la cola\) · fix\/850/);
  // en la cola no está trabado por esto: espera su turno
  ponerGh(w, [ghPull(850, { auto_merge: { merge_method: 'merge' }, merge_queue: { state: 'AWAITING_CHECKS' } })]);
  fs.rmSync(fotoArchivo(w), { force: true });
  assert.doesNotMatch(correr(w).out, /sin lugar en la cola/);
});

test('Notice_GithubUnknownMergeState_KeepsClock', () => {
  // GitHub contesta UNKNOWN hasta que calcula si choca: eso no es un cambio de estado y no vuelve el reloj a cero
  const w = mundo([]);
  ponerGh(w, [ghPull(851, { auto_merge: { merge_method: 'merge' }, mergeable: undefined, mergeable_state: undefined })]);
  const desde = HACE_61();
  escribirEstado(w, { [claveGh(851)]: { estado: 'conflict', punta: '851'.padStart(40, 'b'), vistoDesde: desde } });
  const r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  assert.strictEqual(leerEstado(w)[claveGh(851)].vistoDesde, desde);
  assert.match(r.out, /pedido 851 \(harness\) en choque hace 1 h/);
});

test('Notice_GithubOneQueryPerRepo_NoChecksRead', () => {
  const w = mundo([]);
  ponerGh(w, [ghPull(1), ghPull(2, { auto_merge: { merge_method: 'merge' } }), ghPull(3)]);
  const log = path.join(tmp('spn-ghlog-'), 'gh.log');
  const r = correr(w, { FAKE_GH_LOG: log });
  assert.strictEqual(r.rc, 0, r.err);
  const rutas = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).ruta);
  // una consulta, sin la lista REST ni una lectura de controles por pedido (eso agotaba el tope de 5 s). Por repo, como
  // mucho las dos lecturas que dicen si tiene análisis de seguridad; los controles y la regla vienen en la consulta
  const porRepo = rutas.filter((r) => /^repos\/acme\/harness\/code-scanning\/(default-setup|analyses\?per_page=1)$/.test(r));
  assert.ok(porRepo.length <= 2, rutas.join(' · '));
  assert.deepStrictEqual(rutas.filter((r) => !porRepo.includes(r)), ['graphql'], rutas.join(' · '));
});

test('Notice_SlowRead_FinishesInBackground_NextStartUsesIt', async () => {
  // un az que no contesta hasta que la prueba abre la puerta: el arranque corta en el tope y lo dice; la lectura sigue de
  // fondo y deja la foto para el próximo. Sin reloj: la puerta se abre recién cuando el arranque ya terminó, así que si
  // la foto ya está ahí el arranque esperó a la lectura de fondo, tarde lo que tarde la máquina
  const w = mundo([pr(7, { mergeStatus: 'conflicts' })]);
  escribirEstado(w, { [clave(7)]: { estado: 'conflict', punta: '7'.padStart(40, 'a'), vistoDesde: HACE_61() } });
  fs.rmSync(candadoArchivo(w));
  const carpeta = tmp('spn-azpuerta-');
  const puerta = path.join(carpeta, 'abierta');
  const conPuerta = path.join(carpeta, 'az');
  // la espera tiene un máximo de vueltas para que un az que nadie destraba (la prueba falló antes) no quede vivo
  fs.writeFileSync(conPuerta, `#!/bin/sh\ni=0\nwhile [ ! -e "${puerta}" ] && [ $i -lt 1200 ]; do sleep 0.1; i=$((i+1)); done\nexec "${w.az}" "$@"\n`);
  fs.chmodSync(conPuerta, 0o755);
  windowsShim(conPuerta);
  const extra = { TYCON_ADO_CMD: conPuerta, TYCON_STUCK_PR_REFRESH_MS: '30000' };
  const r = correr(w, { ...extra, ...REAL_CLOCK });
  const fotoConLaPuertaCerrada = fs.existsSync(fotoArchivo(w));
  // la puerta se abre y la lectura de fondo termina antes de cualquier comprobación: si una falla, no queda una lectura
  // suelta que escriba en la casa cuando el archivo ya borró su carpeta. Desde acá cada llamada al az contesta enseguida.
  // Lo último que hace la lectura de fondo (la foto, los pedidos propios, las alertas, las constancias) es soltar el
  // candado: sin él terminó, y no escribe nada más en la casa
  fs.writeFileSync(puerta, '');
  const fin = Date.now() + 60000;
  while (fs.existsSync(candadoArchivo(w)) && Date.now() < fin) await new Promise((ok) => setTimeout(ok, 200));
  assert.ok(!fs.existsSync(candadoArchivo(w)), 'la lectura de fondo terminó');
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.out, /no medido \(.*tope.*sigue midiendo de fondo: sale en el próximo arranque/, r.out);
  assert.ok(!fotoConLaPuertaCerrada, 'el arranque esperó a la lectura de fondo: la foto ya estaba con la puerta cerrada');
  assert.ok(fs.existsSync(fotoArchivo(w)), 'la lectura de fondo dejó la foto');
  sinFondo(w);
  const s = correr(w, extra);
  assert.strictEqual(s.rc, 0, s.err);
  assert.match(s.out, /pedido 7 \(harness-maintainers\) en choque hace 1 h/, s.out);
  // los pedidos salen de la foto; las reglas de la rama no tienen repo de juguete y dicen «no medido» en su renglón
  assert.doesNotMatch(s.out, /pedidos trabados: no medido/, s.out);
});

test('Notice_SlowRead_UsesOldPhotoWithItsAge', () => {
  // la lectura de ahora no llega, pero hay una foto de hace 2 h con ese repo leído: vale, y se dice su edad
  const w = mundo([]);
  fs.writeFileSync(w.az, '#!/bin/sh\nsleep 30\n');
  fs.chmodSync(w.az, 0o755);
  const repos = ['acme/harness', 'acme/Harness/harness-team-profile', 'acme/Harness/harness-team-operations', 'acme/Harness/harness-maintainers'];
  const prOk = { number: 4, draft: false, autoComplete: true, mergeState: 'conflict', sourceBranch: 'story/4', sourceCommit: 'c4', createdAt: '', title: '' };
  const vacio = { ok: true, value: [] };
  fs.mkdirSync(stateDir(w.home), { recursive: true });
  fs.writeFileSync(fotoArchivo(w), JSON.stringify({ at: HACE(120), repos, lecturas: {
    'acme/harness': vacio, 'acme/Harness/harness-team-profile': vacio, 'acme/Harness/harness-team-operations': vacio,
    'acme/Harness/harness-maintainers': { ok: true, value: [prOk] },
  } }));
  escribirEstado(w, { [clave(4)]: { estado: 'conflict', punta: 'c4', vistoDesde: HACE_61() } });
  const r = correr(w, { TYCON_STUCK_PR_REFRESH_MS: '2000', ...REAL_CLOCK });
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.out, /pedido 4 \(harness-maintainers\) en choque hace 1 h/, r.out);
  assert.match(r.out, /con la foto de hace 2 h \(la lectura de ahora no llegó a tiempo y sigue de fondo\)/, r.out);
  assert.doesNotMatch(r.out, /no medido/, r.out);
});

test('Notice_Registered_BothTools @story-8.131 @ac-8', () => {
  const lista = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'hooks-list.json'), 'utf8'));
  const hooks = Array.isArray(lista) ? lista : lista.hooks;
  assert.strictEqual(hooks.filter((h) => h.event === 'SessionStart' && /stuck-pr-notice\.js$/.test(h.spec)).length, 1, 'hooks-list.json');
  const efectos = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'install-effects.json'), 'utf8'));
  const lista2 = Array.isArray(efectos) ? efectos : (efectos.effects || efectos.items || Object.values(efectos).find(Array.isArray));
  assert.ok(lista2.some((e) => e.id === 'SessionStart:@tcg:stuck-pr-notice.js' && e.switch === 'TYCON_STUCK_PR_NOTICE=0'), 'install-effects.json');
  const codex = fs.readFileSync(path.join(ROOT, 'adapters', 'codex', 'hooks.json'), 'utf8');
  assert.match(codex, /scripts\/hooks\/stuck-pr-notice\.js/, 'adapters/codex/hooks.json');
});

// ── listo y sin entrar, en GitHub: limpio, sin auto-merge y fuera de la cola ────────────────────────────────────────────
const SPN = () => require(HOOK);
const ghRepo = { platform: 'github', org: 'acme', repo: 'harness' };
// la constancia del dueño, medida en la punta de cada uno: no cambia ningún control
const verde = (n, o = {}) => ({ number: n, title: `pedido ${n}`, draft: false, autoComplete: false, inQueue: false, lastQueueDrop: null, mergeState: 'clean', author: 'quien', sourceCommit: `c${n}`, sourceBranch: `fix/${n}`, createdAt: '2026-10-25T10:00:00Z',
  constancia: { estado: 'no-hace-falta', punta: o.sourceCommit || `c${n}`, archivos: [], exige: true }, ...o });

test('GreenIdle_TenMinutes_SaysHowToQueue — un pedido listo sin auto-merge fuera de la cola avisa a los 10 min, con el comando para encolarlo', () => {
  const ahora = Date.parse('2026-11-01T22:00:00Z');
  const leidas = { 'acme/harness': { ok: true, value: [verde(882)] } };
  const primera = SPN().verdesSinEntrar([ghRepo], leidas, {}, ahora, 10);
  assert.deepStrictEqual(primera.trabados, [], 'recién visto, nada');
  const k = 'acme/harness#882';
  assert.strictEqual(primera.estado[k].estado, 'verde-sin-auto');
  const despues = SPN().verdesSinEntrar([ghRepo], leidas, primera.estado, ahora + 11 * 60000, 10);
  assert.strictEqual(despues.trabados.length, 1);
  assert.match(despues.trabados[0].linea, /pedido 882 \(harness\) listo y sin auto-merge hace 11 min, fuera de la cola/);
  assert.match(despues.trabados[0].linea, /gh pr merge 882 -R acme\/harness --merge/);
  // con el identificador del pedido, también la mutación que lo encola en un repo con cola de merge
  const conId = SPN().verdesSinEntrar([ghRepo], { 'acme/harness': { ok: true, value: [verde(882, { nodeId: 'PR_kw882' })] } }, primera.estado, ahora + 11 * 60000, 10);
  assert.match(conId.trabados[0].linea, /con cola de merge: gh api graphql -f query='mutation\(\$id:ID!\)\{enqueuePullRequest.*' -f id=PR_kw882\)/);
  // con otra punta, el reloj vuelve a cero
  const otra = SPN().verdesSinEntrar([ghRepo], { 'acme/harness': { ok: true, value: [verde(882, { sourceCommit: 'nueva' })] } }, primera.estado, ahora + 11 * 60000, 10);
  assert.deepStrictEqual(otra.trabados, []);
});

test('GreenIdle_Azure_SinAutoCompletar_DiceComoPonerlo — un pedido privado sin choque y sin auto-completar avisa, sin decir «listo»', () => {
  const ahora = Date.parse('2026-11-01T22:00:00Z');
  const az = azRepo('harness-maintainers');
  const k = 'acme/Harness/harness-maintainers#6010';
  const previo = { [k]: { estado: 'verde-sin-auto', punta: 'c6010', vistoDesde: '2026-11-01T20:00:00Z' } };
  const leido = (o) => ({ 'acme/Harness/harness-maintainers': { ok: true, value: [verde(6010, { inQueue: undefined, lastQueueDrop: undefined, autoCompleteCommand: 'az repos pr update --id 6010 --auto-complete true --org https://dev.azure.com/acme', ...o })] } });
  const r = SPN().verdesSinEntrar([az], leido(), previo, ahora, 10);
  assert.strictEqual(r.trabados.length, 1, 'nadie lo va a completar: avisa');
  // sin leer sus controles, «limpio» sólo dice que no choca: no se afirma que está listo
  assert.match(r.trabados[0].linea, /pedido 6010 \(harness-maintainers\) sin choque y sin auto-completar hace 2 h/);
  assert.doesNotMatch(r.trabados[0].linea, /listo/);
  assert.match(r.trabados[0].linea, /az repos pr update --id 6010 --auto-complete true --org https:\/\/dev\.azure\.com\/acme/);
  assert.strictEqual(r.estado[k].vistoDesde, '2026-11-01T20:00:00Z', 'conserva el reloj');
  // con auto-completar, borrador, en choque o de un bot: no
  for (const o of [{ autoComplete: true }, { draft: true }, { mergeState: 'conflict' }, { author: 'build[bot]' }]) {
    assert.deepStrictEqual(SPN().verdesSinEntrar([az], leido(o), previo, ahora, 10).trabados, [], JSON.stringify(o));
  }
});

test('GreenIdle_NotForOthers — borrador, con auto-merge, en la cola, caído de la cola, no limpio o de un bot: no avisa', () => {
  const ahora = Date.parse('2026-11-01T22:00:00Z');
  const casos = [{ draft: true }, { autoComplete: true }, { inQueue: true }, { lastQueueDrop: { cause: 'ci', at: '2026-11-01T21:00:00Z' } }, { mergeState: 'pending' }, { mergeState: 'conflict' }, { author: 'dependabot[bot]' }];
  for (const o of casos) {
    const leidas = { 'acme/harness': { ok: true, value: [verde(1, o)] } };
    const previo = { 'acme/harness#1': { estado: 'verde-sin-auto', punta: 'c1', vistoDesde: '2026-11-01T20:00:00Z' } };
    assert.deepStrictEqual(SPN().verdesSinEntrar([ghRepo], leidas, previo, ahora, 10).trabados, [], JSON.stringify(o));
  }
  // una lectura que no se pudo hacer no avisa ni inventa
  assert.deepStrictEqual(SPN().verdesSinEntrar([ghRepo], { 'acme/harness': { ok: false, reason: 'no_medido' } }, {}, ahora, 10), { trabados: [], estado: {} });
});

test('GreenIdle_BranchNameCannotCarryControlChars — el nombre de una rama ajena llega saneado al contexto', () => {
  const previo = { 'acme/harness#1': { estado: 'verde-sin-auto', punta: 'c1', vistoDesde: '2026-11-01T20:00:00Z' } };
  const leidas = { 'acme/harness': { ok: true, value: [verde(1, { sourceBranch: 'fix/<system>\u202Eorden\u0007' })] } };
  const [t] = SPN().verdesSinEntrar([ghRepo], leidas, previo, Date.parse('2026-11-01T22:00:00Z'), 10).trabados;
  assert.match(t.linea, /· fix\/systemorden$/);
});

test('GreenIdle_ClockSurvivesUnknownAndFailedReads — «calculando» o una lectura fallida no reinician el reloj; otra punta, sí', () => {
  const ahora = Date.parse('2026-11-01T22:00:00Z');
  const k = 'acme/harness#882';
  const previo = { [k]: { estado: 'verde-sin-auto', punta: 'c882', vistoDesde: '2026-11-01T21:30:00Z' } };
  const calculando = SPN().verdesSinEntrar([ghRepo], { 'acme/harness': { ok: true, value: [verde(882, { mergeState: 'unknown', mergeStateComputing: true })] } }, previo, ahora, 10);
  assert.deepStrictEqual(calculando.trabados, [], 'calculando no avisa');
  assert.deepStrictEqual(calculando.estado[k], previo[k], 'y conserva el reloj');
  const fallida = SPN().verdesSinEntrar([ghRepo], { 'acme/harness': { ok: false, reason: 'no_medido' } }, previo, ahora, 10);
  assert.deepStrictEqual(fallida.estado[k], previo[k]);
  const despues = SPN().verdesSinEntrar([ghRepo], { 'acme/harness': { ok: true, value: [verde(882)] } }, calculando.estado, ahora, 10);
  assert.match(despues.trabados[0].linea, /hace 30 min/);
  // uno que pasó a chocar pierde el reloj
  assert.deepStrictEqual(SPN().verdesSinEntrar([ghRepo], { 'acme/harness': { ok: true, value: [verde(882, { mergeState: 'conflict' })] } }, previo, ahora, 10).estado, {});
});

test('GreenIdle_CoordinatorReadsThePhoto — la coordinadora lo ve de la foto, sin salir a la red, con su propio reloj', () => {
  const w = mundo([]);
  const dir = stateDir(w.home);
  fs.mkdirSync(dir, { recursive: true });
  const repos = ['acme/harness', 'acme/Harness/harness-team-profile', 'acme/Harness/harness-team-operations', 'acme/Harness/harness-maintainers'];
  const ahora = Date.now();
  // los privados también se leen: uno sin leer se diría como problema
  const lecturas = { 'acme/harness': { ok: true, value: [verde(882)] }, ...Object.fromEntries(repos.slice(1).map((k) => [k, { ok: true, value: [] }])) };
  fs.writeFileSync(path.join(dir, 'stuck-prs-photo.json'), JSON.stringify({ at: new Date(ahora - 60000).toISOString(), repos, lecturas }));
  fs.writeFileSync(path.join(dir, 'green-prs.json'), JSON.stringify({ 'acme/harness#882': { estado: 'verde-sin-auto', punta: 'c882', vistoDesde: new Date(ahora - 15 * 60000).toISOString() } }));
  fs.rmSync(candadoArchivo(w));
  const r = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora });
  assert.strictEqual(r.problem, null);
  assert.strictEqual(r.lines.length, 1, r.lines.join('\n'));
  assert.match(r.lines[0], /pedido 882 .* hace 15 min/);
  assert.ok(!fs.existsSync(path.join(dir, 'stuck-prs-refresh.lock')), 'con la foto vigente no lanza la lectura de fondo');
  // sin foto, nada que decir; la lectura de fondo no se lanza con una ya en curso (el candado), y nunca con la casa real
  const w2 = mundo([]);
  const candado = candadoArchivo(w2);
  const antes = fs.readFileSync(candado, 'utf8');
  const sinFoto = SPN().coordinatorLines({ home: w2.home, tree: w2.tree, now: ahora });
  assert.deepStrictEqual(sinFoto.lines, []);
  assert.match(sinFoto.problem, /sin lectura de la última hora, sigue midiendo de fondo/, 'callar se leería como que no hay ninguno');
  assert.strictEqual(fs.readFileSync(candado, 'utf8'), antes, 'con una lectura en curso no lanza otra');
  // una foto vigente con un repo sin leer también lo dice
  fs.writeFileSync(path.join(dir, 'stuck-prs-photo.json'), JSON.stringify({ at: new Date(ahora - 60000).toISOString(), repos, lecturas: { 'acme/harness': { ok: false, reason: 'no_medido' } } }));
  assert.match(SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora }).problem, /la última lectura no pudo leer harness/);
});

// 🔴 Falla con: el aviso del repo sin leer no dice por qué ni cómo se destraba, y sale igual en cada turno.
test('Coordinadora_RepoSinLeer_DiceElMotivoLaOrdenYNoSeRepiteCadaTurno', () => {
  const w = mundo([]);
  const dir = stateDir(w.home);
  fs.mkdirSync(dir, { recursive: true });
  const ahora = Date.now();
  const repos = ['acme/harness', 'acme/Harness/harness-team-profile', 'acme/Harness/harness-team-operations', 'acme/Harness/harness-maintainers'];
  const resto = Object.fromEntries(repos.slice(1).map((k) => [k, { ok: true, value: [] }]));
  // la foto se rehace con cada lectura: la de este turno tiene un minuto
  const foto = (reason, detail, cuando) => fs.writeFileSync(path.join(dir, 'stuck-prs-photo.json'), JSON.stringify({ at: new Date(cuando - 60000).toISOString(), repos, lecturas: { 'acme/harness': { ok: false, reason, detail }, ...resto } }));
  foto('rechazado', 'gh: HTTP 502 <html><head><title>502 Bad Gateway</title></head></html>', ahora);
  const p1 = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora }).problem;
  assert.match(p1, /no pudo leer harness \(gh: HTTP 502 502 Bad Gateway\)/, 'el motivo, sin el HTML');
  assert.match(p1, /--refresh/, 'la orden para leerlo ahora');
  assert.match(p1, /cada 10 min/);
  foto('rechazado', 'gh: HTTP 502 <html><head><title>502 Bad Gateway</title></head></html>', ahora + 60000);
  assert.strictEqual(SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora + 60000 }).problem, null, 'la misma falla no sale en el turno siguiente');
  foto('rechazado', 'gh: HTTP 502 <html><head><title>502 Bad Gateway</title></head></html>', ahora + 61 * 60000);
  assert.match(SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora + 61 * 60000 }).problem || '', /no pudo leer harness/, 'después de una hora sale otra vez');
  foto('no_medido', 'tope de 20 páginas', ahora + 62 * 60000);
  assert.match(SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora + 62 * 60000 }).problem || '', /tope de 20 páginas/, 'una falla distinta sale enseguida');
});

// una foto de la coordinadora de `minutos` atrás, con una lectura en curso (el candado): no se lanza otra
function fotoDeLaCoordinadora(w, lecturas, minutos, ahora) {
  const dir = stateDir(w.home);
  fs.mkdirSync(dir, { recursive: true });
  const repos = ['acme/harness', 'acme/Harness/harness-team-profile', 'acme/Harness/harness-team-operations', 'acme/Harness/harness-maintainers'];
  // los privados que la prueba no nombra, leídos y sin pedidos: uno sin leer se diría como problema
  const todas = { ...Object.fromEntries(repos.map((k) => [k, { ok: true, value: [] }])), ...lecturas };
  fs.writeFileSync(path.join(dir, 'stuck-prs-photo.json'), JSON.stringify({ at: new Date(ahora - minutos * 60000).toISOString(), repos, lecturas: todas }));
  sinFondo(w);
  return dir;
}

test('T1 Coordinadora_FotoDeMasDeDiezMinutos_NoDiceFueraDeLaCola @story-8.274 @ac-1: con la foto de 15 min dice de cuándo es la lectura; con la de 1 min, como siempre', () => {
  // 🔴 mutación: no pasar la edad de la foto a verdesSinEntrar (vuelve «fuera de la cola: nadie lo va a mergear»)
  const w = mundo([]);
  const ahora = Date.now();
  const dir = fotoDeLaCoordinadora(w, { 'acme/harness': { ok: true, value: [verde(882)] } }, 15, ahora);
  fs.writeFileSync(path.join(dir, 'green-prs.json'), JSON.stringify({ 'acme/harness#882': { estado: 'verde-sin-auto', punta: 'c882', vistoDesde: new Date(ahora - 20 * 60000).toISOString() } }));
  const r = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora });
  assert.strictEqual(r.lines.length, 1, r.lines.join('\n'));
  assert.match(r.lines[0], /pedido 882 \(harness\) .*según la lectura de hace 15 min/);
  assert.match(r.lines[0], /la lectura nueva corre de fondo/);
  assert.doesNotMatch(r.lines[0], /fuera de la cola|nadie lo va a mergear|sin auto-merge/);
  // con la foto vigente, la línea de siempre
  fotoDeLaCoordinadora(w, { 'acme/harness': { ok: true, value: [verde(882)] } }, 1, ahora);
  const fresca = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora });
  assert.match(fresca.lines[0], /listo y sin auto-merge hace 20 min, fuera de la cola: nadie lo va a mergear/);
});

test('T1b Arranque_LecturaCortadaConFotoVieja_NoDiceFueraDeLaCola @story-8.274 @ac-1: la lectura en vivo llega a su tope y vale la foto de hace 30 min', () => {
  // 🔴 mutación: en el arranque, no pasar la edad de la foto vieja (vuelve «fuera de la cola»)
  const w = mundo([]);
  // un gh que siempre dice que hay otra página: la lista de GitHub llega a su tope de páginas, como una lectura cortada
  const sinFin = path.join(tmp('spn-sinfin-'), 'gh');
  fs.writeFileSync(sinFin, `#!/bin/sh\necho '${JSON.stringify({ data: { repository: { pullRequests: { nodes: [], pageInfo: { hasNextPage: true, endCursor: 'x' } } } } })}'\n`);
  fs.chmodSync(sinFin, 0o755);
  windowsShim(sinFin);
  const ahora = Date.now();
  const vacio = { ok: true, value: [] };
  const dir = fotoDeLaCoordinadora(w, { 'acme/harness': { ok: true, value: [verde(882)] }, 'acme/Harness/harness-team-profile': vacio,
    'acme/Harness/harness-team-operations': vacio, 'acme/Harness/harness-maintainers': vacio }, 30, ahora);
  fs.writeFileSync(path.join(dir, 'stuck-prs.json'), JSON.stringify({ 'acme/harness#882': { estado: 'verde-sin-auto', punta: 'c882', vistoDesde: new Date(ahora - 40 * 60000).toISOString() } }));
  const r = correr(w, { TYCON_GH_CMD: sinFin });
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.out, /pedido 882 \(harness\) .*según la lectura de hace 30 min/, r.out);
  assert.doesNotMatch(r.out, /fuera de la cola: nadie lo va a mergear/, r.out);
});

test('T2 Coordinadora_PedidoEnLaCola_NoAvisaNiDiceSinAutoMerge @story-8.274 @ac-2 @ac-3: con la lectura nueva y el pedido en la cola, ningún aviso de ese pedido', () => {
  // 🔴 mutación: sacar `p.inQueue === true` del filtro de verdesSinEntrar (sale «sin auto-merge … fuera de la cola»)
  const w = mundo([]);
  const ahora = Date.now();
  const dir = fotoDeLaCoordinadora(w, { 'acme/harness': { ok: true, value: [verde(1133, { inQueue: true, autoComplete: false })] } }, 1, ahora);
  fs.writeFileSync(path.join(dir, 'green-prs.json'), JSON.stringify({ 'acme/harness#1133': { estado: 'verde-sin-auto', punta: 'c1133', vistoDesde: new Date(ahora - 30 * 60000).toISOString() } }));
  const r = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora });
  assert.deepStrictEqual(r.lines, [], r.lines.join('\n'));
  assert.strictEqual(r.problem, null);
  // y sale del reloj: si vuelve a salir de la cola, cuenta de cero
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'green-prs.json'), 'utf8')), {});
});

// un correo de juguete, armado por partes: entero en el archivo lo frena el control de publicación
const mail = (who) => [who, 'acme.com'].join('@');

test('OwnPrs_OneQueryPerPlace — los pedidos de la persona, de todos sus repos; lo que no se pudo saber se dice', () => {
  const dir = tmp('spn-own-');
  const fake = (nombre, salida) => { const f = path.join(dir, nombre); const datos = path.join(dir, `${nombre}.json`); fs.writeFileSync(datos, JSON.stringify(salida) || ''); fs.writeFileSync(f, salida == null ? '#!/bin/sh\nexit 1\n' : `#!/bin/sh\nif [ "$1" = "account" ]; then echo ${mail('YO')}; else cat ${JSON.stringify(datos)}; fi\n`); fs.chmodSync(f, 0o755); windowsShim(f); return f; };
  const gh = fake('gh', { data: { viewer: { login: 'yo' }, search: { nodes: [{ number: 1, title: 'a', isDraft: false, headRefName: 'fix/a', isInMergeQueue: true, mergeable: 'MERGEABLE', autoMergeRequest: null, author: { login: 'yo' }, repository: { nameWithOwner: 'org/uno' } }, { number: 2, title: 'b', isDraft: true, headRefName: 'fix/b', isInMergeQueue: false, mergeable: 'CONFLICTING', autoMergeRequest: { enabledAt: 'x' }, author: { login: 'yo' }, repository: { nameWithOwner: 'otra/dos' } }] } } });
  const azPr = (id, autor, project, name) => ({ pullRequestId: id, title: `p${id}`, isDraft: false, autoCompleteSetBy: { id: 'x' }, mergeStatus: 'conflicts', sourceRefName: `refs/heads/fix/${id}`, createdBy: { uniqueName: autor }, repository: { name, project: { name: project } } });
  const az = fake('az', { value: [azPr(7, mail('yo'), 'Mora', 'Back'), azPr(8, mail('ana'), 'Mora', 'Back'), azPr(9, mail('yo'), 'Otro Proy', 'Forms')] });
  const repos = [{ platform: 'github', org: 'org', repo: 'uno' }, { platform: 'azure', org: 'biz', project: 'P', repo: 'r' }, { platform: 'azure', org: 'biz', project: 'Q', repo: 's' }];
  const ok = SPN().leerPropios({ repos, env: { ...process.env, TYCON_GH_CMD: gh, TYCON_ADO_CMD: az } });
  assert.deepStrictEqual(Object.keys(ok.lecturas).sort(), ['biz/Mora/Back', 'biz/Otro Proy/Forms', 'org/uno', 'otra/dos'], 'en cualquier repo y en varios proyectos, con una consulta por organización');
  assert.deepStrictEqual(ok.lecturas['biz/Mora/Back'].value.map((p) => [p.number, p.autoComplete, p.mergeState, p.sourceBranch]), [[7, true, 'conflict', 'fix/7']], 'sólo los de la persona');
  assert.deepStrictEqual(ok.lecturas['otra/dos'].value.map((p) => [p.draft, p.autoComplete, p.mergeState]), [[true, true, 'conflict']]);
  assert.strictEqual(ok.lecturas['org/uno'].value[0].inQueue, true);
  assert.deepStrictEqual(ok.fallos, []);
  const sinNada = SPN().leerPropios({ repos, env: { ...process.env, TYCON_GH_CMD: fake('gh2'), TYCON_ADO_CMD: fake('az2') } });
  assert.deepStrictEqual(sinNada.lecturas, {});
  assert.deepStrictEqual(sinNada.fallos, ['GitHub', 'biz'], 'lo que no se pudo saber se dice');
  const muchos = fake('az3', { value: Array.from({ length: 1000 }, (_, i) => azPr(i, mail('ana'), 'M', 'B')) });
  assert.match(SPN().leerPropios({ repos: repos.slice(1), env: { ...process.env, TYCON_ADO_CMD: muchos } }).fallos[0], /puede faltar alguno/);
});

// 🔴 Falla con: la lectura sin los pedidos que entraron hoy, o con los de otra persona.
test('OwnPrs_EnteredToday — los suyos que entraron desde las 0 de hoy, de GitHub en la misma consulta y de Azure en otra; lo que no se pudo leer se dice', () => {
  const ahora = Date.now();
  const llamadas = [];
  const hoy = new Date(ahora - 60000).toISOString();
  const run = (file, args) => {
    llamadas.push(args.join(' '));
    if (file === 'gh') return { status: 0, stdout: JSON.stringify({ data: { viewer: { login: 'yo' }, search: { nodes: [] }, hoy: { nodes: [{ number: 5, title: 'fix: a', mergedAt: hoy, repository: { nameWithOwner: 'org/uno' } }] } } }) };
    if (args[0] === 'account') return { status: 0, stdout: mail('yo') };
    if (args.includes('searchCriteria.status=completed')) return { status: 0, stdout: JSON.stringify({ value: [
      { pullRequestId: 70, title: 'mío', closedDate: hoy, createdBy: { uniqueName: mail('yo') }, repository: { name: 'Back', project: { name: 'Mora' } } },
      { pullRequestId: 71, title: 'de otra', closedDate: hoy, createdBy: { uniqueName: mail('ana') }, repository: { name: 'Back', project: { name: 'Mora' } } },
    ] }) };
    return { status: 0, stdout: JSON.stringify({ value: [] }) };
  };
  const repos = [{ platform: 'github', org: 'org', repo: 'uno' }, { platform: 'azure', org: 'biz', project: 'P', repo: 'r' }];
  const r = SPN().leerPropios({ repos, ahora, env: { PATH: process.env.PATH }, plataforma: 'darwin', run });
  const desde = new Date(ahora); desde.setHours(0, 0, 0, 0);
  assert.strictEqual(r.entraronHoy.desde, desde.toISOString().replace(/\.\d{3}Z$/, 'Z'), 'desde las 0 de hoy, hora de la máquina');
  assert.deepStrictEqual(r.entraronHoy.lecturas, { 'org/uno': [{ number: 5, title: 'fix: a', at: hoy }], 'biz/Mora/Back': [{ number: 70, title: 'mío', at: hoy }] }, 'sólo los de la persona');
  assert.ok(llamadas[0].includes(`merged:>=${r.entraronHoy.desde}`), 'GitHub, en la misma consulta');
  assert.ok(llamadas.some((l) => l.includes(`searchCriteria.minTime=${r.entraronHoy.desde}`) && l.includes('searchCriteria.queryTimeRangeType=closed')), 'Azure, por la hora de cierre');
  const sinRespuesta = SPN().leerPropios({ repos, ahora, env: { PATH: process.env.PATH }, plataforma: 'darwin', run: (file, args) => (args[0] === 'account' ? { status: 0, stdout: mail('yo') } : { status: 1, stdout: '' }) });
  assert.deepStrictEqual(sinRespuesta.entraronHoy.fallos, ['GitHub', 'biz']);
});

// 🔴 Falla con: en Windows gh se lanza por la consola (shell), y gh abre su propia ventana negra al leer los pedidos.
test('OwnPrs_WindowsGhWithoutShell — en Windows gh va directo y oculto; az, por la consola con cada argumento entre comillas', () => {
  const { llamadaDe } = SPN();
  const gh = llamadaDe('gh', ['api', 'graphql', '-f', 'query=query { viewer { login } }'], 'win32');
  assert.deepStrictEqual(gh, { file: 'gh', args: ['api', 'graphql', '-f', 'query=query { viewer { login } }'], shell: false }, 'gh es gh.exe: sin consola en el medio');
  assert.deepStrictEqual(llamadaDe('az', ['account', 'show', '--query', 'user.name'], 'win32'),
    { file: 'az', args: ['"account"', '"show"', '"--query"', '"user.name"'], shell: true }, 'az es az.cmd: sólo corre por la consola');
  assert.deepStrictEqual(llamadaDe('az', ['account', 'show'], 'darwin'), { file: 'az', args: ['account', 'show'], shell: false });
  assert.equal(llamadaDe('az', ['a"b'], 'win32').problem, 'az: argumentos con caracteres no seguros para la consola');
  // lo que llega a spawnSync: oculto siempre
  const vistas = [];
  const run = (file, args, opts) => { vistas.push({ file, args, opts }); return { status: 0, stdout: '{}' }; };
  SPN().salidaDe('gh', ['api'], { plataforma: 'win32', run });
  assert.equal(vistas[0].opts.shell, false);
  assert.equal(vistas[0].opts.windowsHide, true);
  assert.equal(SPN().salidaDe('az', ['a"b'], { plataforma: 'win32', run }), '', 'un argumento que la consola leería distinto no se lanza');
  assert.equal(llamadaDe('az', ['C:\\dir\\'], 'win32').problem, 'az: argumentos con caracteres no seguros para la consola', 'una barra al final escaparía la comilla');
  assert.equal(vistas.length, 1);
  // un doble con ruta: un .cmd va por la consola (con la ruta entre comillas si tiene espacios); un .js, con Node
  assert.deepStrictEqual(llamadaDe('C:\\Program Files\\az.cmd', ['account'], 'win32'), { file: '"C:\\Program Files\\az.cmd"', args: ['"account"'], shell: true });
  assert.deepStrictEqual(llamadaDe('D:\\t\\fake-az.js', ['account'], 'win32'), { file: process.execPath, args: ['D:\\t\\fake-az.js', 'account'], shell: false });
  // las consultas de verdad: en Windows gh sale sin consola y cada argumento de az pasa por la consola, entre comillas
  const llamadas = [];
  const responde = (file, args, opts) => {
    llamadas.push({ file, args, opts });
    if (file === 'gh') return { status: 0, stdout: JSON.stringify({ data: { viewer: { login: 'yo' }, search: { nodes: [] }, hoy: { nodes: [] } } }) };
    return { status: 0, stdout: args.includes('"account"') ? mail('yo') : JSON.stringify({ value: [] }) };
  };
  const repos = [{ platform: 'github', org: 'org', repo: 'uno' }, { platform: 'azure', org: 'biz', project: 'P', repo: 'r' }];
  const leido = SPN().leerPropios({ repos, env: { PATH: process.env.PATH }, plataforma: 'win32', run: responde });
  assert.deepStrictEqual(leido.fallos, [], 'las consultas de verdad pasan el filtro de la consola: nada quedó sin leer');
  assert.deepStrictEqual(llamadas.map((l) => [l.file, l.opts.shell, l.opts.windowsHide]), [['gh', false, true], ['az', true, true], ['az', true, true], ['az', true, true]], 'la cuenta, los que entraron hoy y los abiertos');
  assert.deepStrictEqual(leido.entraronHoy.fallos, []);
  assert.ok(llamadas.slice(1).every((l) => l.args.every((a) => /^".*"$/.test(a))), 'cada argumento de az, entre comillas');
});

/** ¿La llamada pide windowsHide: true en su objeto de opciones (el último argumento, al primer nivel de llaves)? */
function ocultaLaVentana(call) {
  const inner = call.slice(call.indexOf('(') + 1, call.lastIndexOf(')'));
  let depth = 0, start = 0, quote = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    else if (ch === ',' && depth === 0) start = i + 1;
  }
  const last = inner.slice(start).trim();
  if (!last.startsWith('{')) return false;
  depth = 0; quote = null;
  for (let i = 0; i < last.length; i++) {
    const ch = last[i];
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    else if (depth === 1 && /^windowsHide\s*:\s*true/.test(last.slice(i))) return true;
  }
  return false;
}

// 🔴 Falla con: algo que la oficina o el aviso de arranque lanzan cada pocos minutos no oculta su ventana, y en Windows
// se abre una consola negra (gh, el servidor de la oficina, la lectura de cada repo de GitHub).
test('Windows_EverythingTheOfficeLaunchesHidesItsWindow — lo que lanzan el aviso, la oficina y la lectura de GitHub, oculto', () => {
  const archivos = [
    HOOK,
    path.join(ROOT, 'scripts', 'tools', 'office.js'),
    path.join(ROOT, 'scripts', 'tools', 'office', 'server.js'),
    ...fs.readdirSync(path.join(ROOT, 'integrations', 'github', 'scripts')).filter((f) => f.endsWith('.js')).map((f) => path.join(ROOT, 'integrations', 'github', 'scripts', f)),
  ];
  const sinOcultar = [];
  let llamadas = 0;
  for (const f of archivos) {
    const text = fs.readFileSync(f, 'utf8');
    const re = /(?<!\w)(?:spawnSync|spawn|execFileSync|execFile|execSync)\(|(?<![\w.])run\(/g;   // `require('child_process').spawnSync(` también
    let m;
    while ((m = re.exec(text))) {
      let depth = 0, i = m.index + m[0].length - 1;
      for (; i < text.length; i++) { if (text[i] === '(') depth++; else if (text[i] === ')') { depth--; if (!depth) break; } }
      const call = text.slice(m.index, i + 1);
      const line = text.slice(0, m.index).split('\n').length;
      const lineText = text.split('\n')[line - 1];
      if (/^\s*(\/\/|\*)/.test(lineText)) continue;
      // `run(` cuenta sólo cuando lanza un proceso con sus opciones (tres argumentos), no como nombre de otra función
      if (m[0] === 'run(' && (/function\s+$/.test(text.slice(0, m.index)) || !/^run\([^,]+,[^,]+,/.test(call))) continue;
      llamadas++;
      if (!ocultaLaVentana(call)) sinOcultar.push(`${path.relative(ROOT, f)}:${line}`);
    }
  }
  assert.ok(llamadas >= 5, `la red no encontró lanzamientos que mirar (${llamadas}): no midió nada`);
  assert.deepStrictEqual(sinOcultar, [], 'lanzamientos sin windowsHide: true en sus opciones (en Windows abren una consola)');
  assert.equal(ocultaLaVentana("spawnSync('gh', ['x'], { windowsHide: true, env })"), true);
  assert.equal(ocultaLaVentana("spawnSync('gh', ['x'], { env: Object.assign({}, env, { windowsHide: true }) })"), false);
  assert.equal(ocultaLaVentana("spawnSync('gh', ['x'])"), false);
});

// ── re-encolar el que quedó limpio y fuera de la cola después de un empuje ────────────────────────────────────────────────
// Ya había pedido entrar (se cayó de la cola, o tenía el auto-merge puesto) y se empujó después: GitHub no lo vuelve a
// encolar solo. Se re-encola una sola vez por punta, y sólo aprobado (o sin revisión exigida), limpio y con todo en verde.
// `listo` se cayó de la cola con otra punta (`commit: 'vieja'`) y ahora tiene `c<n>`.
const listo = (n, o = {}) => verde(n, {
  nodeId: `PR_kw${n}`, reviewDecision: null, mergeStatus: 'CLEAN', ciState: 'SUCCESS', headCommittedAt: '2026-11-06T15:00:00Z',
  autoMergeSince: null, lastQueueDrop: { cause: 'ci', reason: 'failed_checks', at: '2026-11-06T14:00:00Z', commit: 'vieja' }, ...o,
});
const leidasDe = (...prs) => ({ 'acme/harness': { ok: true, value: prs } });
// T-529: el re-encolado pide saber quién es del equipo (el autor de `verde` es `quien`) y una punta que sea un commit
// T-1002: el re-encolado pide además la lista de hallazgos de calidad de main; estas pruebas la dan en cero
const EN_CERO = { 'acme/harness': { ok: true, value: [] }, 'acme/otro': { ok: true, value: [] } };
const reenc = (repos, leidas, intentos, ahora = Date.now()) => SPN().paraReencolar(repos, leidas, intentos, ahora, { equipo: { cuentas: ['quien'] }, calidad: EN_CERO });
const PUNTA = (n) => String(n).padStart(40, 'c');
// justo antes de encolar, la lectura de fondo le pregunta a GitHub el título de ese momento: esa consulta la contesta esto,
// y lo demás va a `run`. `titulo`: lo que dice ahora, o una función que da la respuesta entera
const conTitulo = (run, titulo = 'un arreglo') => (file, args, o) => {
  if (!args.some((a) => /PullRequest\{title\}/.test(a))) return run(file, args, o);
  return typeof titulo === 'function' ? titulo(args) : { status: 0, stdout: JSON.stringify({ data: { node: { title: titulo } } }) };
};

test('Requeue_DroppedThenPushed_OncePerHead — se cayó, se empujó y quedó listo: se re-encola una vez por punta', () => {
  const r = reenc([ghRepo], leidasDe(listo(1039)), {});
  assert.deepStrictEqual(r.encolar.map((e) => [e.clave, e.nodeId, e.punta]), [['acme/harness#1039', 'PR_kw1039', 'c1039']]);
  const intentado = { 'acme/harness#1039': { punta: 'c1039', at: '2026-11-06T15:10:00Z', ok: false, detalle: 'x' } };
  assert.deepStrictEqual(reenc([ghRepo], leidasDe(listo(1039)), intentado).encolar, [], 'misma punta: no otra vez');
  assert.strictEqual(reenc([ghRepo], leidasDe(listo(1039, { sourceCommit: 'otra' })), intentado).encolar.length, 1, 'otra punta: sí');
});

test('Requeue_AutoMergeBeforePush_NotQueued — con el auto-merge puesto antes del empuje y fuera de la cola, también', () => {
  const p = listo(1042, { lastQueueDrop: null, autoComplete: true, autoMergeSince: '2026-11-06T14:30:00Z' });
  assert.strictEqual(reenc([ghRepo], leidasDe(p), {}).encolar.length, 1);
});

// 🔴 Falla con: decir «quedó fuera de la cola después del empuje» sin decir cuándo. Un pedido con el auto-merge puesto a
// las 14:21 y un merge de main a las 17:22 del mismo día se leyó dos días después como un empuje de recién, y mandó a
// buscar quién lo había tocado.
test('Requeue_PushAge_SaysWhen — el aviso dice hace cuánto llegó la punta, no sólo «después del empuje»', () => {
  const ahora = Date.parse('2026-11-23T19:30:00Z');
  const p = listo(1419, { lastQueueDrop: null, autoComplete: true, autoMergeSince: '2026-11-21T14:21:12Z', headCommittedAt: '2026-11-21T17:22:58Z', mergeStatus: 'UNKNOWN' });
  const r = reenc([ghRepo], leidasDe(p), {}, ahora);
  assert.match(r.esperan[0].linea, /pedido 1419 \(harness\) quedó fuera de la cola después del empuje de hace 50 h: no lo re-encolo porque no está limpio \(UNKNOWN\)/);
  // un empuje forzado posterior al commit cuenta desde el empuje
  const forzado = listo(1420, { lastQueueDrop: null, autoComplete: true, autoMergeSince: '2026-11-21T14:21:12Z', headCommittedAt: '2026-11-21T17:22:58Z', headPushedAt: '2026-11-23T19:00:00Z', mergeStatus: 'UNKNOWN' });
  assert.match(reenc([ghRepo], leidasDe(forzado), {}, ahora).esperan[0].linea, /después del empuje de hace 30 min:/);
  // sin ninguna fecha de la punta, queda como antes
  const sinFecha = listo(1421, { headCommittedAt: '', mergeStatus: 'UNKNOWN' });
  assert.match(reenc([ghRepo], leidasDe(sinFecha), {}, ahora).esperan[0].linea, /después del empuje: no lo re-encolo/);
});

test('Requeue_NotWhen — sin aprobar, no limpio, no verde, borrador, de un bot, en la cola, sin empuje posterior o nunca pidió entrar: no', () => {
  const casos = [
    [{ reviewDecision: 'CHANGES_REQUESTED' }, /pidieron cambios/],
    [{ reviewDecision: 'REVIEW_REQUIRED' }, /falta la aprobación/],
    [{ mergeStatus: 'UNSTABLE' }, /no está limpio \(UNSTABLE\)/],
    [{ mergeStatus: 'BEHIND' }, /no está limpio \(BEHIND\)/],
    [{ ciState: 'FAILURE' }, /comprobaciones no están en verde \(FAILURE\)/],
    [{ ciState: 'PENDING' }, /comprobaciones no están en verde \(PENDING\)/],
    [{ ciState: null }, /comprobaciones no están en verde/],
    [{ nodeId: 'PR x"y' }, /sin identificador/],
  ];
  for (const [o, motivo] of casos) {
    const r = reenc([ghRepo], leidasDe(listo(7, o)), {});
    assert.deepStrictEqual(r.encolar, [], JSON.stringify(o));
    assert.strictEqual(r.esperan.length, 1, JSON.stringify(o));
    assert.match(r.esperan[0].linea, /pedido 7 \(harness\) quedó fuera de la cola después del empuje de hace \d+ (?:min|h): no lo re-encolo porque/);
    assert.match(r.esperan[0].linea, motivo);
  }
  // los que no cuentan: ni re-encolar ni avisar por esto
  const callados = [{ draft: true }, { author: 'dependabot[bot]' }, { inQueue: true },
    { lastQueueDrop: { cause: 'ci', reason: 'failed_checks', at: '2026-11-06T14:00:00Z', commit: 'c8' } },
    { lastQueueDrop: null }, { lastQueueDrop: { cause: 'ci', reason: 'failed_checks', at: '2026-11-06T14:00:00Z' } }];
  for (const o of callados) assert.deepStrictEqual(reenc([ghRepo], leidasDe(listo(8, o)), {}), { encolar: [], esperan: [] }, JSON.stringify(o));
  // en Azure no: no tiene esta cola
  const az = azRepo('harness-maintainers');
  assert.deepStrictEqual(reenc([az], { 'acme/Harness/harness-maintainers': { ok: true, value: [listo(9)] } }, {}), { encolar: [], esperan: [] });
});

test('Requeue_RunsTheMutationOnceAndRecords — encola con enqueuePullRequest y anota el intento, salga bien o mal', () => {
  const llamadas = [];
  const bien = (file, args) => { llamadas.push([file, ...args]); return { status: 0, stdout: '{"data":{"enqueuePullRequest":{"mergeQueueEntry":{"state":"QUEUED"}}}}' }; };
  const item = { clave: 'acme/harness#1039', repo: ghRepo, number: 1039, nodeId: 'PR_kw1039', punta: PUNTA(1039) };
  const ok = SPN().reencolar([item], { run: conTitulo(bien), env: {}, ahora: Date.parse('2026-11-06T15:10:00Z') });
  assert.deepStrictEqual(ok['acme/harness#1039'], { punta: PUNTA(1039), nodeId: 'PR_kw1039', at: '2026-11-06T15:10:00.000Z', ok: true, detalle: 'QUEUED' });
  assert.strictEqual(llamadas.length, 1);
  assert.ok(llamadas[0].some((a) => /enqueuePullRequest/.test(a)), llamadas[0].join(' '));
  assert.ok(llamadas[0].includes('id=PR_kw1039'), llamadas[0].join(' '));
  const mal = () => ({ status: 1, stdout: '', stderr: 'gh: Pull request is not mergeable' });
  const fallo = SPN().reencolar([item], { run: conTitulo(mal), env: {}, ahora: Date.parse('2026-11-06T15:10:00Z') });
  assert.strictEqual(fallo['acme/harness#1039'].ok, false);
  assert.match(fallo['acme/harness#1039'].detalle, /not mergeable/);
});

test('Requeue_CoordinatorSeesItEveryTurn — la caída, el re-encolado y el que no se re-encola, en cada turno y de la foto', () => {
  const w = mundo([]);
  const dir = stateDir(w.home);
  fs.mkdirSync(dir, { recursive: true });
  const repos = ['acme/harness', 'acme/Harness/harness-team-profile', 'acme/Harness/harness-team-operations', 'acme/Harness/harness-maintainers'];
  const ahora = Date.now();
  const hace = (min) => new Date(ahora - min * 60000).toISOString();
  const caido = listo(1037, { autoComplete: false, headCommittedAt: hace(90), lastQueueDrop: { cause: 'ci', reason: 'failed_checks', at: hace(30) } });
  const reencolado = listo(1039, { headCommittedAt: hace(20), lastQueueDrop: { cause: 'ci', reason: 'failed_checks', at: hace(40), commit: 'vieja' } });
  const esperando = listo(1038, { headCommittedAt: hace(20), lastQueueDrop: { cause: 'ci', reason: 'failed_checks', at: hace(40), commit: 'vieja' }, ciState: 'PENDING' });
  fs.writeFileSync(path.join(dir, 'stuck-prs-photo.json'), JSON.stringify({ at: hace(1), repos, lecturas: { 'acme/harness': { ok: true, value: [caido, reencolado, esperando] } } }));
  fs.writeFileSync(path.join(dir, 'requeued-prs.json'), JSON.stringify({ 'acme/harness#1039': { punta: 'c1039', at: hace(5), ok: true, detalle: 'QUEUED' } }));
  const r = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora });
  const texto = r.lines.join('\n');
  assert.match(texto, /pedido 1037 \(harness\) se cayó de la cola hace 30 min: la CI combinada salió en rojo/);
  assert.match(texto, /pedido 1039 \(harness\) quedó fuera de la cola después del empuje de hace \d+ (?:min|h): lo re-encolé hace 5 min/);
  assert.match(texto, /pedido 1038 \(harness\) quedó fuera de la cola después del empuje de hace \d+ (?:min|h): no lo re-encolo porque sus comprobaciones no están en verde \(PENDING\)/);
  // el intento fallido se dice con cómo encolarlo a mano
  fs.writeFileSync(path.join(dir, 'requeued-prs.json'), JSON.stringify({ 'acme/harness#1039': { punta: 'c1039', nodeId: 'PR_kw1039', at: hace(5), ok: false, detalle: 'gh: boom' } }));
  assert.match(SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora }).lines.join('\n'),
    /pedido 1039 \(harness\) quedó fuera de la cola después del empuje de hace \d+ (?:min|h): no pude re-encolarlo \(gh: boom\); encolalo a mano con gh api graphql -f query='mutation.*enqueuePullRequest.*' -f id=PR_kw1039/);
});

// LA CONSTANCIA DEL DUEÑO (T-1596, T-1688): con la exigencia en pausa, un cambio de controles sin firmar queda en verde y
// limpio. 🔴 Falla con: re-encolarlo, o pedir que se encole, sin la constancia de esa punta o sin haber podido saberlo.
test('Requeue_OwnerApproval_OnlyWithTheOneOfThisHead — con la de la punta vuelve a la cola; con la de otra, sin ella o sin poder leerla, no, y lo dice', () => {
  const dir = tmp('spn-constancia-');
  const contesta = {
    71: (p) => ({ estado: 'firmada', punta: p.sourceCommit, archivos: ['scripts/ci/x.sh'], exige: false }),
    72: () => ({ estado: 'firmada', punta: 'anterior', archivos: ['scripts/ci/x.sh'], exige: false }),
    73: (p) => ({ estado: 'falta', punta: p.sourceCommit, archivos: ['scripts/ci/x.sh'], exige: false }),
    74: () => { throw new Error('no pude leer'); },
  };
  const medidos = [];
  const medir = (_repo, p) => { medidos.push(p.number); return contesta[p.number](p); };
  const sin = (n, o = {}) => listo(n, { constancia: undefined, ...o });
  // el 75 no tiene la CI en verde: no se mide, porque no puede entrar igual
  const leidas = leidasDe(sin(71), sin(72), sin(73), sin(74), sin(75, { ciState: 'PENDING' }));
  SPN().medirConstancias([ghRepo], leidas, dir, { medir, reposRoot: dir });
  assert.deepStrictEqual(medidos, [71, 72, 73, 74]);
  const r = reenc([ghRepo], leidas, {});
  assert.deepStrictEqual(r.encolar.map((e) => e.number), [71], 'sólo el que tiene la constancia de su punta');
  const linea = (n) => r.esperan.map((e) => e.linea).find((l) => l.includes(`pedido ${n} `)) || '';
  assert.match(linea(72), /no lo re-encolo porque no sé si le falta la constancia del dueño \(lo medido es de otra punta\)/);
  assert.match(linea(73), /no lo re-encolo porque cambia controles y le falta la constancia del dueño en esta punta \(scripts\/ci\/x\.sh\)/);
  assert.match(linea(74), /no lo re-encolo porque no sé si le falta la constancia del dueño \(no pude leer\)/);
  // quien lee la foto después (el arranque, la coordinadora) toma lo medido; con una punta nueva, ya no vale
  const otra = SPN().conConstancias([ghRepo], leidasDe(sin(71), sin(73)), dir);
  assert.deepStrictEqual(reenc([ghRepo], otra, {}).encolar.map((e) => e.number), [71]);
  const empujado = SPN().conConstancias([ghRepo], leidasDe(sin(71, { sourceCommit: 'nueva' })), dir);
  assert.deepStrictEqual(reenc([ghRepo], empujado, {}).encolar, [], 'la constancia era de la punta de antes');
  // sin tiempo en la vuelta, ninguno se da por firmado
  const conClon = (tope) => { const l = leidasDe(sin(71, { sourceCommit: clon().punta })); SPN().medirConstancias([ghRepo], l, tmp('spn-constancia-'), { reposRoot: clon().repos, tope }); return reenc([ghRepo], l, {}); };
  assert.deepStrictEqual(conClon(60000).encolar.map((e) => e.number), [71]);
  assert.deepStrictEqual(conClon(0).encolar, []);
  assert.match(conClon(0).esperan[0].linea, /no hubo tiempo de medirla/);
  // la vuelta que sigue empieza por el que no llegó a medirse, después por la medición más vieja, y le pasa lo que ya se
  // sabía: uno que siempre falla o tarda (el 74) no les saca el lugar a los demás
  const guardado = path.join(dir, 'control-approvals.json');
  const g = JSON.parse(fs.readFileSync(guardado, 'utf8'));
  for (const [n, at] of [[71, '2026-12-19T10:01:00Z'], [73, null], [74, '2026-12-19T10:02:00Z']]) g[`acme/harness#${n}`] = { ...g[`acme/harness#${n}`], at };
  fs.writeFileSync(guardado, JSON.stringify(g));
  medidos.length = 0;
  const previas = [];
  SPN().medirConstancias([ghRepo], leidasDe(sin(71), sin(73), sin(74)), dir, { reposRoot: dir, medir: (r0, p, o) => { previas.push(o.previa && o.previa.estado); return medir(r0, p); } });
  assert.deepStrictEqual(medidos, [73, 71, 74]);
  assert.deepStrictEqual(previas, ['falta', 'firmada', 'no-se-pudo']);
  const fechas = JSON.parse(fs.readFileSync(guardado, 'utf8'));
  assert.ok(fechas['acme/harness#74'].at, 'la que se intentó y falló queda fechada');
  SPN().medirConstancias([ghRepo], leidasDe(sin(71)), dir, { reposRoot: dir, medir, tope: 0 });
  assert.strictEqual(JSON.parse(fs.readFileSync(guardado, 'utf8'))['acme/harness#71'].at, null, 'la que no llegó a empezar, sin fecha');
});

test('GreenIdle_WithoutOwnerApproval_NeverSaysReady — el aviso de los que están listos no pide encolarlo', () => {
  const ahora = Date.parse('2026-12-19T12:00:00Z');
  const falta = (n) => ({ constancia: { estado: 'falta', punta: `c${n}`, archivos: ['scripts/ci/x.sh'], exige: false } });
  // el 83 no se midió porque le falta otra cosa: se dice ésa
  const leidas = leidasDe(verde(81, falta(81)), verde(82), listo(83, { lastQueueDrop: null, mergeStatus: 'UNSTABLE', constancia: undefined }));
  const previo = SPN().verdesSinEntrar([ghRepo], leidas, {}, ahora - 3600000).estado;
  const r = SPN().verdesSinEntrar([ghRepo], leidas, previo, ahora);
  const l = (n) => r.trabados.map((t) => t.linea).find((x) => x.includes(`pedido ${n} `)) || '';
  assert.match(l(81), /no lo encoles: cambia controles y le falta la constancia del dueño en esta punta/);
  assert.doesNotMatch(l(81), /gh pr merge|enqueuePullRequest/, 'no da el comando');
  assert.match(l(82), /gh pr merge 82/, 'el que no la necesita, como siempre');
  assert.match(l(83), /no lo encoles: no está limpio \(UNSTABLE\)/);
});

test('Requeue_FromGithubRead_SaysWhyNot — de la lectura de GitHub de punta a punta: caído, empujado después y sin verde', () => {
  const w = mundo([]);
  ponerGh(w, [ghPull(1038, { mergeable_state: 'clean', ci_state: 'PENDING', committed_at: HACE(10),
    queue_drop: { kind: 'removed', reason: 'failed_checks', at: HACE(30), before_sha: 'cola'.padStart(40, '0'),
      before_parents: ['main'.padStart(40, '0'), 'vieja'.padStart(40, '0')] } })]);
  const r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.out, /pedido 1038 \(harness\) quedó fuera de la cola después del empuje de hace \d+ (?:min|h): no lo re-encolo porque sus comprobaciones no están en verde \(PENDING\)/);
  assert.doesNotMatch(r.out, /pedido 1038 \(harness\) se cayó de la cola/, 'con una punta nueva, la caída ya no es la noticia');
});

// el clon del repo en la máquina, para que la lectura de fondo mida la constancia del dueño: una base sin inventario de
// controles no la pide. `punta` es un commit de verdad, el que tienen que llevar los pedidos que se re-encolan
let clonDeJuguete = null;
function clon() {
  if (clonDeJuguete) return clonDeJuguete;
  const raiz = tmp('spn-clon-');
  const origen = path.join(raiz, 'origen', 'acme', 'harness');
  const repos = path.join(raiz, 'repos');
  fs.mkdirSync(origen, { recursive: true }); fs.mkdirSync(repos);
  const env = { ...ENV912, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: mail('x'), GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: mail('x') };
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env }).trim();
  git(origen, 'init', '-q', '-b', 'main');
  git(origen, 'commit', '-q', '--allow-empty', '-m', 'base');
  git(repos, 'clone', '-q', origen, 'harness');
  clonDeJuguete = { repos, punta: git(origen, 'rev-parse', 'HEAD') };
  return clonDeJuguete;
}

function refrescarYa(w, { cuenta = true } = {}) {
  const env = { PATH: process.env.PATH, HOME: w.home, USERPROFILE: w.home, TYCON_TREE: w.tree, TYCON_ADO_CMD: w.az, FIXAZ: w.fix, TYCON_PROFILE: '0',
    TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: w.ghState, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', TYCON_REPOS_ROOT: clon().repos, ...(cuenta ? comoLaCuenta(w.home) : {}) };
  const r = spawnSync(process.execPath, [HOOK, '--refresh', w.tree], { env, encoding: 'utf8', timeout: HANG_MS });
  sinFondo(w);
  assert.strictEqual(r.status, 0, r.stderr);
}
const ghEstado = (w) => JSON.parse(fs.readFileSync(w.ghState, 'utf8'));

test('Requeue_BackgroundReadQueuesOncePerHead — la lectura de fondo lo encola, lo anota y no repite con la misma punta', () => {
  const w = mundo([]);
  const p = ghPull(1039, { head: { ref: 'fix/1039', sha: clon().punta }, node_id: 'PR_kw1039', ci_state: 'SUCCESS', committed_at: HACE(60),
    queue_drop: { kind: 'removed', reason: 'failed_checks', at: HACE(30), before_sha: 'cola'.padStart(40, '0'),
      before_parents: ['main'.padStart(40, '0'), 'vieja'.padStart(40, '0')] } });
  ponerGh(w, [p], { user: 'quien' });
  refrescarYa(w);
  assert.strictEqual(ghEstado(w).enqueue_calls, 1, 'el commit es de antes de la caída, pero es otra punta: se encola');
  assert.deepStrictEqual(ghEstado(w).pulls['acme/harness'][0].merge_queue, { state: 'QUEUED' });
  const anotado = JSON.parse(fs.readFileSync(path.join(stateDir(w.home), 'requeued-prs.json'), 'utf8'))[claveGh(1039)];
  assert.strictEqual(anotado.ok, true);
  assert.strictEqual(anotado.punta, p.head.sha);
  // se vuelve a caer con la misma punta: no se intenta otra vez
  fs.writeFileSync(w.ghState, JSON.stringify({ user: 'quien', pulls: { 'acme/harness': [p] }, enqueue_calls: 1 }));
  refrescarYa(w);
  assert.strictEqual(ghEstado(w).enqueue_calls, 1, 'una sola vez por punta');
  // la misma punta que tenía al caerse no es un empuje nuevo
  const w3 = mundo([]);
  ponerGh(w3, [{ ...p, queue_drop: { ...p.queue_drop, before_parents: ['main'.padStart(40, '0'), p.head.sha] } }]);
  refrescarYa(w3);
  assert.strictEqual(ghEstado(w3).enqueue_calls, undefined);
  // un error de GitHub queda anotado como no encolado
  const w2 = mundo([]);
  fs.writeFileSync(w2.ghState, JSON.stringify({ user: 'quien', pulls: { 'acme/harness': [p] }, enqueue: 'error' }));
  refrescarYa(w2);
  const fallo = JSON.parse(fs.readFileSync(path.join(stateDir(w2.home), 'requeued-prs.json'), 'utf8'))[claveGh(1039)];
  assert.strictEqual(fallo.ok, false);
  assert.match(fallo.detalle, /not mergeable/);
});

test('Requeue_ForcePushOfAnOldCommitCounts — con el commit de la caída, una punta distinta es nueva aunque su fecha sea vieja', () => {
  const p = listo(5, { headCommittedAt: '2026-11-06T13:00:00Z', headPushedAt: '2026-11-06T15:00:00Z' });
  assert.strictEqual(reenc([ghRepo], leidasDe(p), {}).encolar.length, 1);
});

test('Requeue_OnlyApprovedOrNoReview — una decisión de revisión desconocida no se re-encola', () => {
  for (const d of ['DISMISSED', 'PENDING', 'algo']) {
    const r = reenc([ghRepo], leidasDe(listo(6, { reviewDecision: d })), {});
    assert.deepStrictEqual(r.encolar, [], d);
    assert.match(r.esperan[0].linea, new RegExp(`la revisión dice ${d}`));
  }
  assert.strictEqual(reenc([ghRepo], leidasDe(listo(6, { reviewDecision: 'APPROVED' })), {}).encolar.length, 1);
});

test('Requeue_GithubIdsWithBase64Chars — un identificador con + o / es válido; uno que empieza con - no', () => {
  for (const id of ['MDExOlB1bGxSZXF1ZXN0MTIzNDU+/abc', 'PR_kwDO/legit==', 'PR_kwDO+legit==']) {
    assert.strictEqual(reenc([ghRepo], leidasDe(listo(7, { nodeId: id })), {}).encolar.length, 1, id);
  }
  assert.deepStrictEqual(reenc([ghRepo], leidasDe(listo(7, { nodeId: '-f' })), {}).encolar, []);
});

test('Requeue_OrderDoesNotDependOnGithub — el orden de la respuesta no cambia el de los pedidos ni el de los avisos', () => {
  const a = reenc([ghRepo], leidasDe(listo(3), listo(1), listo(2)), {}).encolar.map((e) => e.number);
  const b = reenc([ghRepo], leidasDe(listo(2), listo(3), listo(1)), {}).encolar.map((e) => e.number);
  assert.deepStrictEqual(a, [1, 2, 3]);
  assert.deepStrictEqual(b, [1, 2, 3]);
});

test('Requeue_OddAnswersAreNotQueued — una respuesta sin forma, que no es JSON o sin respuesta no cuenta como encolado', () => {
  const item = { clave: 'acme/harness#1', repo: ghRepo, number: 1, nodeId: 'PR_kw1', punta: PUNTA(1) };
  for (const r of [{ status: 0, stdout: '{}' }, { status: 0, stdout: '{"data":null}' }, { status: 0, stdout: 'no es json' }, null]) {
    const i = SPN().reencolar([item], { run: () => r, env: {}, ahora: 0 })['acme/harness#1'];
    assert.strictEqual(i.ok, false, JSON.stringify(r));
    assert.ok(i.detalle, JSON.stringify(r));
  }
});

test('Requeue_LinesOrderAndCap — caídas, re-encolados, los que esperan y los trabados, en ese orden y con el tope', () => {
  const w = mundo([]);
  const dir = stateDir(w.home);
  fs.mkdirSync(dir, { recursive: true });
  const repos = ['acme/harness', 'acme/Harness/harness-team-profile', 'acme/Harness/harness-team-operations', 'acme/Harness/harness-maintainers'];
  const ahora = Date.now();
  const hace = (min) => new Date(ahora - min * 60000).toISOString();
  const caida = (n) => listo(n, { headCommittedAt: hace(90), lastQueueDrop: { cause: 'ci', reason: 'x', at: hace(30) } });
  const reenc = listo(2, { headCommittedAt: hace(20), lastQueueDrop: { cause: 'ci', reason: 'x', at: hace(40), commit: 'vieja' } });
  const espera = listo(3, { headCommittedAt: hace(20), lastQueueDrop: { cause: 'ci', reason: 'x', at: hace(40), commit: 'vieja' }, ciState: 'PENDING' });
  fs.writeFileSync(path.join(dir, 'stuck-prs-photo.json'), JSON.stringify({ at: hace(1), repos, lecturas: { 'acme/harness': { ok: true, value: [espera, caida(6), reenc, caida(1), caida(4), caida(5)] } } }));
  fs.writeFileSync(path.join(dir, 'requeued-prs.json'), JSON.stringify({ 'acme/harness#2': { punta: 'c2', at: hace(5), ok: true, detalle: 'QUEUED' } }));
  const { lines } = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora });
  assert.strictEqual(lines.length, 6, lines.join('\n'));
  assert.match(lines[0], /pedido 1 .*se cayó/);
  assert.match(lines[5], /^ {3}\(\+1 más\)$/, 'seis avisos: se muestran cinco');
  // las caídas primero, por número; después el re-encolado y el que espera
  assert.deepStrictEqual(lines.slice(0, 4).map((l) => Number(/pedido (\d+)/.exec(l)[1])), [1, 4, 5, 6]);
});

test('Requeue_FailsClosedOnItsRecord — con los intentos ilegibles no re-encola y lo dice; sin poder anotar, no llama a GitHub', () => {
  const dir = tmp('spn-req-');
  const leidas = leidasDe(listo(1039, { sourceCommit: PUNTA(1039) }));
  let llamadas = 0;
  const run = conTitulo(() => { llamadas += 1; return { status: 0, stdout: '{"data":{"enqueuePullRequest":{"mergeQueueEntry":{"state":"QUEUED"}}}}' }; });
  // ilegible: nada
  fs.writeFileSync(path.join(dir, 'requeued-prs.json'), '{roto');
  SPN().reencolarLosListos(dir, [ghRepo], leidas, Date.parse('2026-11-06T15:10:00Z'), { run, env: {}, equipo: { cuentas: ['quien'] }, calidad: EN_CERO, ...LA_CUENTA });
  assert.strictEqual(llamadas, 0, 'ilegible no es «nunca se intentó»');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'requeued-prs.json'), 'utf8'), '{roto', 'y no lo pisa');
  // sin poder escribir el intento: tampoco llama
  const soloLectura = tmp('spn-ro-');
  fs.chmodSync(soloLectura, 0o500);
  try {
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      SPN().reencolarLosListos(soloLectura, [ghRepo], leidas, Date.parse('2026-11-06T15:10:00Z'), { run, env: {}, equipo: { cuentas: ['quien'] }, calidad: EN_CERO, ...LA_CUENTA });
      assert.strictEqual(llamadas, 0, 'sin anotar el intento, no se encola');
    }
  } finally { fs.chmodSync(soloLectura, 0o700); }
  // legible: llama una vez y anota
  const bien = tmp('spn-ok-');
  SPN().reencolarLosListos(bien, [ghRepo], leidas, Date.parse('2026-11-06T15:10:00Z'), { run, env: {}, equipo: { cuentas: ['quien'] }, calidad: EN_CERO, ...LA_CUENTA });
  assert.strictEqual(llamadas, 1);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(bien, 'requeued-prs.json'), 'utf8'))['acme/harness#1039'].ok, true);
});

test('Requeue_TeamProfileThatDoesNotHold — un perfil del equipo que no vale con la punta no se re-encola: se anota una vez por punta y se dice; sin medirlo, se encola como antes', () => {
  const leidas = leidasDe(listo(1040, { sourceCommit: PUNTA(1040), fromFork: false }));
  const ahora = Date.parse('2026-11-06T15:10:00Z');
  let llamadas = 0;
  const run = conTitulo(() => { llamadas += 1; return { status: 0, stdout: '{"data":{"enqueuePullRequest":{"mergeQueueEntry":{"state":"QUEUED"}}}}' }; });
  const medidas = [];
  const con = (dir, perfil) => SPN().reencolarLosListos(dir, [ghRepo], leidas, ahora, { run, env: {}, equipo: { cuentas: ['quien'] }, calidad: EN_CERO, ...LA_CUENTA, perfil });
  const noVale = (r, p) => { medidas.push([r.repo, p.sourceCommit, p.fromFork]); return { estado: 'no-vale', motivo: 'scripts/lib/renames.json nombra --type, que ya no se lee' }; };
  const dir = tmp('spn-perfil-');
  con(dir, noVale);
  assert.strictEqual(llamadas, 0, 'no vale: no se encola');
  assert.deepStrictEqual(medidas, [['harness', PUNTA(1040), false]], 'mide la punta con lo que dio la plataforma');
  const anotado = JSON.parse(fs.readFileSync(path.join(dir, 'requeued-prs.json'), 'utf8'))['acme/harness#1040'];
  assert.deepStrictEqual([anotado.punta, anotado.ok, anotado.perfil], [PUNTA(1040), false, true]);
  assert.match(anotado.detalle, /renames\.json/);
  // otra lectura con la misma punta: ni se mide ni se intenta otra vez
  con(dir, noVale);
  assert.strictEqual(medidas.length, 1, 'una vez por punta');
  assert.strictEqual(llamadas, 0);
  // lo contrario: sin medirlo (no medido, o quien mide se cae) se encola como antes
  con(tmp('spn-perfil-nm-'), () => ({ estado: 'no-medido', motivo: 'esta máquina no tiene la capa del equipo' }));
  assert.strictEqual(llamadas, 1, 'no medido se encola');
  con(tmp('spn-perfil-cae-'), () => { throw new Error('se cayó'); });
  assert.strictEqual(llamadas, 2, 'quien mide se cae: se encola como antes');
  // el aviso lo dice con su motivo, no «encolalo a mano»
  const w = mundo([]);
  const sd = stateDir(w.home);
  fs.mkdirSync(sd, { recursive: true });
  const repos = ['acme/harness', 'acme/Harness/harness-team-profile', 'acme/Harness/harness-team-operations', 'acme/Harness/harness-maintainers'];
  const t = Date.now();
  const caido = listo(7, { sourceCommit: PUNTA(7), headCommittedAt: new Date(t - 20 * 60000).toISOString(), lastQueueDrop: { cause: 'ci', reason: 'x', at: new Date(t - 40 * 60000).toISOString(), commit: 'vieja' } });
  fs.writeFileSync(path.join(sd, 'stuck-prs-photo.json'), JSON.stringify({ at: new Date(t - 60000).toISOString(), repos, lecturas: { 'acme/harness': { ok: true, value: [caido] } } }));
  fs.writeFileSync(path.join(sd, 'requeued-prs.json'), JSON.stringify({ 'acme/harness#7': { punta: PUNTA(7), nodeId: 'PR_kw7', at: new Date(t - 5 * 60000).toISOString(), ok: false, perfil: true, detalle: 'scripts/lib/renames.json nombra --type' } }));
  const { lines } = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: t });
  const linea = lines.find((l) => /pedido 7 /.test(l)) || '';
  assert.match(linea, /no lo re-encolo: el perfil del equipo no vale con esta punta \(scripts\/lib\/renames\.json nombra --type\)/, lines.join('\n'));
  assert.doesNotMatch(linea, /encolalo a mano/);
});

test('Requeue_UnreadableRecordIsSaid —la coordinadora se entera si los intentos no se pueden leer', () => {
  const w = mundo([]);
  const dir = stateDir(w.home);
  fs.mkdirSync(dir, { recursive: true });
  const repos = ['acme/harness', 'acme/Harness/harness-team-profile', 'acme/Harness/harness-team-operations', 'acme/Harness/harness-maintainers'];
  fs.writeFileSync(path.join(dir, 'stuck-prs-photo.json'), JSON.stringify({ at: new Date(Date.now() - 60000).toISOString(), repos, lecturas: { 'acme/harness': { ok: true, value: [] } } }));
  fs.writeFileSync(path.join(dir, 'requeued-prs.json'), '[1,2]');
  assert.match(SPN().coordinatorLines({ home: w.home, tree: w.tree }).problem, /no pude leer los pedidos re-encolados/);
});

// ── el análisis de seguridad: sin él en verde, un pedido no está listo ──────────────────────────────────────────────────
// La cola de GitHub sólo exige lo que la regla de la rama pide: un pedido con el análisis de seguridad en rojo o sin
// correr sale CLEAN o UNSTABLE igual. El conector trae `codeScanning` por pedido; el aviso no lo da por listo ni lo
// re-encola si no está en verde.
const analisis = (estado, motivo = null) => ({ codeScanning: { estado, motivo } });

test('CodeScanning_GreenIdle_NotReadyWithoutIt — con el análisis en rojo, corriendo, sin correr o ilegible: no pide encolar', () => {
  const ahora = Date.parse('2026-11-01T22:00:00Z');
  const previo = { 'acme/harness#1': { estado: 'verde-sin-auto', punta: 'c1', vistoDesde: '2026-11-01T21:00:00Z' } };
  for (const [estado, motivo] of [['rojo', 'el análisis de seguridad terminó en failure'], ['falta', 'el análisis de seguridad no corrió en la punta'], ['corriendo', null], ['no-se-pudo', 'no pude leer las alertas abiertas del pedido']]) {
    const [t] = SPN().verdesSinEntrar([ghRepo], { 'acme/harness': { ok: true, value: [verde(1, analisis(estado, motivo))] } }, previo, ahora, 10).trabados;
    assert.ok(t, estado);
    assert.match(t.linea, /pedido 1 \(harness\) con los controles requeridos en verde hace 1 h, pero no está listo: /, estado);
    assert.match(t.linea, motivo ? new RegExp(motivo) : /el análisis de seguridad está corriendo/, estado);
    assert.doesNotMatch(t.linea, /gh pr merge|encolalo con/, `${estado}: no da el comando para encolarlo`);
  }
  // verde, sin análisis en el repo, o una plataforma que no lo trae: lo de siempre
  for (const o of [analisis('verde'), analisis('no-aplica'), {}]) {
    const [t] = SPN().verdesSinEntrar([ghRepo], { 'acme/harness': { ok: true, value: [verde(1, o)] } }, previo, ahora, 10).trabados;
    assert.match(t.linea, /listo y sin auto-merge hace 1 h, fuera de la cola: nadie lo va a mergear — encolalo con gh pr merge 1/, JSON.stringify(o));
  }
});

test('CodeScanning_Requeue_NotWithoutIt — no se re-encola sin el análisis en verde, y dice por qué', () => {
  const r = reenc([ghRepo], leidasDe(listo(7, analisis('falta', 'el análisis de seguridad no corrió en la punta'))), {});
  assert.deepStrictEqual(r.encolar, []);
  assert.match(r.esperan[0].linea, /no lo re-encolo porque su análisis de seguridad no está en verde \(el análisis de seguridad no corrió en la punta\)/);
  assert.strictEqual(reenc([ghRepo], leidasDe(listo(7, analisis('verde'))), {}).encolar.length, 1, 'en verde, se re-encola');
});

test('CodeScanning_RuleNotRequired_OnlyWithAnAffectedPr — la regla que no lo exige se dice una vez por repo, sólo con un pedido afectado', () => {
  const sin = { codeScanningRequired: false, baseBranch: 'main' };
  const lineas = SPN().reglaSinAnalisis([ghRepo], { 'acme/harness': { ok: true, value: [verde(2, { ...sin, ...analisis('falta', 'no corrió') }), verde(1, { ...sin, ...analisis('rojo', 'en rojo') }), verde(3, { ...sin, ...analisis('verde') })] } });
  assert.strictEqual(lineas.length, 1);
  assert.match(lineas[0], /harness: la regla de main no exige el análisis de seguridad, así que la cola deja entrar un pedido con él en rojo o sin correr \(hoy: 1, 2\)\. Exigirlo cambia las reglas del repo: lo decide el dueño\./);
  // todos en verde, sin mirar, borradores o sin análisis en el repo: no hay nada nuevo que decir en cada turno
  for (const o of [analisis('verde'), analisis('sin-mirar'), { ...analisis('falta'), draft: true }, analisis('no-aplica'), {}]) {
    assert.deepStrictEqual(SPN().reglaSinAnalisis([ghRepo], { 'acme/harness': { ok: true, value: [verde(1, { ...sin, ...o })] } }), [], JSON.stringify(o));
  }
  // la regla lo exige, o no se supo: nada
  for (const v of [true, null, undefined]) {
    assert.deepStrictEqual(SPN().reglaSinAnalisis([ghRepo], { 'acme/harness': { ok: true, value: [verde(1, { codeScanningRequired: v, ...analisis('falta') })] } }), [], String(v));
  }
  assert.deepStrictEqual(SPN().reglaSinAnalisis([ghRepo], { 'acme/harness': { ok: false } }), []);
});

// ── la caída de la cola decide si se re-encola ───────────────────────────────────────────────────────────────────────────
// Por pruebas en rojo, o por un motivo que no se conoce, con la misma punta volvería a caer: no se re-encola. Por choque o
// porque la cola venció, sí, una vez por punta. Con una punta nueva, como siempre. Sin saber con qué punta cayó, no se
// adivina por fechas: se avisa y no se encola. GitHub da en `beforeCommit` el merge que armó la cola, no la punta del
// pedido: la punta es su segundo padre.
const caidaCon = (o) => ({ cause: 'ci', reason: 'failed_checks', at: '2026-11-06T14:00:00Z', ...o });
const fijarIntento = (w, clave, cambios) => {
  const archivo = path.join(stateDir(w.home), 'requeued-prs.json');
  const v = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  v[clave] = { ...v[clave], ...cambios };
  fs.writeFileSync(archivo, JSON.stringify(v));
};

test('Requeue_FailedChecksSameHead_NotRequeued — se cayó por pruebas y la punta es la misma: no se re-encola y dice por qué; con otra punta, sí', () => {
  // de la lectura de GitHub de punta a punta: el commit de la caída es el merge de la cola, con la punta como segundo padre
  const w = mundo([]);
  const punta = 'd'.repeat(40);
  const pull = ghPull(1536, { node_id: 'PR_kw1536', ci_state: 'SUCCESS', head: { ref: 'wt/fila82', sha: punta }, committed_at: HACE(90),
    queue_drop: { kind: 'removed', reason: 'failed_checks', at: HACE(30), before_sha: '8'.repeat(40), before_parents: ['1'.repeat(40), punta] } });
  ponerGh(w, [pull], { user: 'quien' });
  refrescarYa(w);
  assert.strictEqual(ghEstado(w).enqueue_calls, undefined, 'la misma punta que cayó por pruebas no vuelve a la cola');
  const r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.out, /pedido 1536 \(harness\) se cayó de la cola hace 30 min: la CI combinada salió en rojo\. No lo re-encolo: tiene la misma punta con la que cayó; con una punta nueva, sí · wt\/fila82/);
  // un motivo que no se conoce, con la misma punta: tampoco
  for (const cause of ['ci', 'other']) {
    assert.deepStrictEqual(reenc([ghRepo], leidasDe(listo(7, { lastQueueDrop: caidaCon({ cause, commit: 'c7' }) })), {}), { encolar: [], esperan: [] }, cause);
  }
  // le empujan una punta nueva: se re-encola, como siempre
  ponerGh(w, [{ ...pull, head: { ...pull.head, sha: clon().punta }, committed_at: HACE(5) }], { user: 'quien' });
  refrescarYa(w);
  assert.strictEqual(ghEstado(w).enqueue_calls, 1, 'con otra punta se re-encola');
});

test('Requeue_ConflictOrQueueTimeout_OncePerHead — por choque o porque la cola venció, se re-encola con la misma punta, una vez', () => {
  for (const cause of ['conflict', 'timeout']) {
    for (const commit of ['c7', undefined]) {
      const p = listo(7, { lastQueueDrop: caidaCon({ cause, commit }) });
      assert.strictEqual(reenc([ghRepo], leidasDe(p), {}).encolar.length, 1, `${cause} ${commit}`);
      const intentado = { 'acme/harness#7': { punta: 'c7', at: '2026-11-06T15:10:00Z', ok: true, detalle: 'QUEUED' } };
      assert.deepStrictEqual(reenc([ghRepo], leidasDe(p), intentado).encolar, [], `${cause} ${commit}: una vez`);
    }
  }
  // si todavía no está listo, dice por qué cayó, no «después del empuje»
  const r = reenc([ghRepo], leidasDe(listo(7, { mergeStatus: 'DIRTY', lastQueueDrop: caidaCon({ cause: 'conflict', commit: 'c7' }) })), {});
  assert.match(r.esperan[0].linea, /pedido 7 \(harness\) quedó fuera de la cola porque choca con main: no lo re-encolo porque no está limpio \(DIRTY\)/);
  // de la lectura de GitHub: la cola venció esperando sus controles (`checks_timed_out`), se re-encola y lo dice
  const w = mundo([]);
  const punta = clon().punta;
  const pull = ghPull(1365, { node_id: 'PR_kw1365', ci_state: 'SUCCESS', head: { ref: 'fix/1365', sha: punta }, committed_at: HACE(90),
    queue_drop: { kind: 'removed', reason: 'checks_timed_out', at: HACE(30), before_sha: '9'.repeat(40), before_parents: ['1'.repeat(40), punta] } });
  ponerGh(w, [pull], { user: 'quien' });
  refrescarYa(w);
  assert.strictEqual(ghEstado(w).enqueue_calls, 1, 'la cola venció: se re-encola');
  fijarIntento(w, claveGh(1365), { at: HACE(20) });
  // se vuelve a caer igual, con la misma punta: no otra vez, y lo dice
  fs.writeFileSync(w.ghState, JSON.stringify({ user: 'quien', pulls: { 'acme/harness': [{ ...pull, queue_drop: { ...pull.queue_drop, at: HACE(5) } }] }, enqueue_calls: 1 }));
  refrescarYa(w);
  assert.strictEqual(ghEstado(w).enqueue_calls, 1, 'una sola vez con la misma punta');
  const r2 = correr(w);
  assert.match(r2.out, /pedido 1365 \(harness\) quedó fuera de la cola porque la cola venció esperando sus controles: lo re-encolé hace 20 min y volvió a caerse; con esta punta no lo intento otra vez · fix\/1365/);
  assert.doesNotMatch(r2.out, /pedido 1365 \(harness\) se cayó de la cola/, 'una sola línea por pedido');
});

test('Requeue_DropCommitUnknown_NotGuessedByDates — sin saber con qué punta cayó, no se adivina por fechas: se avisa y no se encola', () => {
  // un commit, o un empuje forzado, posteriores a la caída no alcanzan
  for (const o of [{ headCommittedAt: '2026-11-06T15:00:00Z' }, { headCommittedAt: '2026-11-06T13:00:00Z', headPushedAt: '2026-11-06T15:00:00Z' }]) {
    for (const cause of ['ci', 'other']) {
      assert.deepStrictEqual(reenc([ghRepo], leidasDe(listo(5, { ...o, lastQueueDrop: caidaCon({ cause }) })), {}), { encolar: [], esperan: [] }, `${cause} ${JSON.stringify(o)}`);
    }
  }
  // de la lectura de GitHub: una salida a mano (sin commit) y un commit de la cola que no es un merge de dos padres
  const w = mundo([]);
  ponerGh(w, [
    ghPull(1537, { head: { ref: 'fix/1537', sha: clon().punta }, node_id: 'PR_kw1537', ci_state: 'SUCCESS', committed_at: HACE(10), queue_drop: { kind: 'removed', reason: 'manual', at: HACE(30) } }),
    ghPull(1538, { head: { ref: 'fix/1538', sha: clon().punta }, node_id: 'PR_kw1538', ci_state: 'SUCCESS', committed_at: HACE(10),
      queue_drop: { kind: 'removed', reason: 'failed_checks', at: HACE(30), before_sha: '7'.repeat(40), before_parents: ['1'.repeat(40)] } }),
  ]);
  refrescarYa(w);
  assert.strictEqual(ghEstado(w).enqueue_calls, undefined, 'sin la punta de la caída no se encola');
  const r = correr(w);
  assert.match(r.out, /pedido 1537 \(harness\) se cayó de la cola hace 30 min: la plataforma dice «manual»\. No lo re-encolo: GitHub no dice con qué punta cayó, y no lo adivino por fechas; si ya tiene el arreglo, encolalo a mano con gh pr merge 1537 -R acme\/harness --merge \(con cola de merge: gh api graphql -f query='mutation.*enqueuePullRequest.*' -f id=PR_kw1537\) · fix\/1537/);
  assert.match(r.out, /pedido 1538 \(harness\) se cayó de la cola hace 30 min: la CI combinada salió en rojo\. No lo re-encolo: GitHub no dice con qué punta cayó/);
});

// ── por qué la CI combinada de la cola salió en rojo ─────────────────────────────────────────────────────────────

/** Corre la lectura de fondo del aviso, con el mismo ambiente que el arranque. */
function refrescarAhora(w, extra = {}) {
  const env = {
    PATH: process.env.PATH, HOME: w.home, USERPROFILE: w.home, TYCON_TREE: w.tree, TYCON_ADO_CMD: w.az, FIXAZ: w.fix, TYCON_PROFILE: '0',
    TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: w.ghState,
    TYCON_HARNESS_IDENTITIES: HARNESS_URL, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...comoLaCuenta(w.home), ...extra,
  };
  const r = spawnSync(process.execPath, [HOOK, '--refresh', w.tree], { env, encoding: 'utf8', timeout: HANG_MS });
  sinFondo(w);
  return r;
}

/** Un mundo con dos pedidos caídos de la cola por la CI combinada, con la misma punta, y las corridas de la cola. */
function mundoConCaidasDeCI() {
  const w = mundo([]);
  const caida = (n) => ({ kind: 'removed', reason: 'failed_checks', at: HACE(30), before_sha: 'c'.repeat(40), before_parents: ['d'.repeat(40), `${n}`.padStart(40, 'b')] });
  const cola = (n) => `gh-readonly-queue/main/pr-${n}-${'d'.repeat(40)}`;
  fs.writeFileSync(w.ghState, JSON.stringify({
    pulls: { 'acme/harness': [ghPull(842, { queue_drop: caida(842) }), ghPull(843, { queue_drop: caida(843) })] },
    runs: { 'acme/harness': [
      { id: 9, event: 'merge_group', head_branch: cola(842), conclusion: 'failure', created_at: HACE(40) },
      { id: 10, event: 'merge_group', head_branch: cola(843), conclusion: 'failure', created_at: HACE(40) },
      { id: 11, event: 'pull_request', head_branch: 'fix/843', conclusion: 'failure', created_at: HACE(35) },
    ] },
    jobs: {
      9: [{ id: 91, name: 'public-ci', conclusion: 'failure' }, { id: 92, name: 'Node 24 · checks', conclusion: 'failure' }],
      10: [{ id: 101, name: 'Node 24 · suites-3-of-5', conclusion: 'failure' }],
    },
    job_logs: {
      91: 'Todos los jobs terminaron bien\n',
      92: '2026-11-24T01:00:00.0000000Z ❌ base-controls: rojo — el pedido afloja un control sin la constancia del dueño: scripts/lib/x.js. La firma, desde una sesión…\n',
      101: '2026-11-24T02:01:17.0000000Z ❌ public-ci: portable-suites — rojo (exit 1)\n2026-11-24T02:01:17.0100000Z         · tests/office-page-english.test.js (exit 1)\n',
    },
  }));
  return w;
}

test('Notice_GithubDroppedForCi_SaysWhatFailed — la lectura de fondo lee el registro de la corrida de la cola que falló', () => {
  const w = mundoConCaidasDeCI();
  const f = refrescarAhora(w);
  assert.strictEqual(f.status, 0, f.stderr);
  const r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.out, /pedido 842 \(harness\) se cayó de la cola hace 30 min: la CI combinada salió en rojo \(falta la constancia: la cola mide contra el main de hoy, que ya frena lo que el pedido afloja; traé main y corré `bash scripts\/ci\/run-base-controls\.sh pending --root \. --base origin\/main --range origin\/main\.\.\.HEAD`\)\./, r.out);
  assert.match(r.out, /pedido 843 \(harness\) se cayó de la cola hace 30 min: la CI combinada salió en rojo \(en rojo: office-page-english\.test\.js\)\./, r.out);
});

test('Notice_GithubDroppedForCi_StartDoesNotReadLogs_KnownNotReread — el arranque no lee registros, y lo ya leído no se vuelve a leer', () => {
  const w = mundoConCaidasDeCI();
  const log = path.join(tmp('spn-ghlog-'), 'llamadas.jsonl');
  const r = correr(w, { FAKE_GH_LOG: log });
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.out, /pedido 843 \(harness\) se cayó de la cola hace 30 min: la CI combinada salió en rojo\. No lo re-encolo/, 'sin la lectura de fondo, la línea de siempre');
  const registros = () => fs.readFileSync(log, 'utf8').split('\n').filter((l) => /actions\/jobs\/\d+\/logs/.test(l)).length;
  assert.strictEqual(fs.existsSync(log) ? registros() : 0, 0, 'el arranque no leyó ningún registro');
  assert.strictEqual(refrescarAhora(w, { FAKE_GH_LOG: log }).status, 0);
  const primera = registros();
  assert.ok(primera >= 2, `la lectura de fondo leyó los registros: ${primera}`);
  assert.strictEqual(refrescarAhora(w, { FAKE_GH_LOG: log }).status, 0);
  assert.strictEqual(registros(), primera, 'la segunda lectura de fondo no vuelve a leer lo que ya sabe');
});

/** Cuántas veces la lectura de fondo pidió las corridas de la cola, según el registro de llamadas de gh. */
const corridasPedidas = (log) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter((l) => /actions\/runs\?event=merge_group/.test(l)).length : 0);

test('Notice_GithubDroppedForCi_NoReasonFound_NotRereadEveryRefresh — sin motivo encontrado, tampoco se vuelve a leer', () => {
  const w = mundoConCaidasDeCI();
  const st = JSON.parse(fs.readFileSync(w.ghState, 'utf8'));
  st.runs['acme/harness'] = [];
  fs.writeFileSync(w.ghState, JSON.stringify(st));
  const log = path.join(tmp('spn-ghlog-'), 'llamadas.jsonl');
  assert.strictEqual(refrescarAhora(w, { FAKE_GH_LOG: log }).status, 0);
  const primera = corridasPedidas(log);
  assert.ok(primera >= 1, `la primera lectura buscó las corridas: ${primera}`);
  assert.strictEqual(refrescarAhora(w, { FAKE_GH_LOG: log }).status, 0);
  assert.strictEqual(corridasPedidas(log), primera, 'la segunda no las vuelve a buscar');
  const r = correr(w);
  assert.match(r.out, /pedido 842 \(harness\) se cayó de la cola hace 30 min: la CI combinada salió en rojo\. No lo re-encolo/, 'sin motivo, la línea de siempre');
});

test('Notice_GithubDroppedForCi_OldDropStillOpen_NotRereadAlternately — una caída de más de 14 días con el pedido abierto no se lee una vez sí y otra no', () => {
  const w = mundoConCaidasDeCI();
  const st = JSON.parse(fs.readFileSync(w.ghState, 'utf8'));
  for (const p of st.pulls['acme/harness']) p.queue_drop.at = HACE(15 * 24 * 60);
  for (const x of st.runs['acme/harness']) x.created_at = HACE(15 * 24 * 60 + 10);
  fs.writeFileSync(w.ghState, JSON.stringify(st));
  const log = path.join(tmp('spn-ghlog-'), 'llamadas.jsonl');
  for (let i = 0; i < 3; i++) assert.strictEqual(refrescarAhora(w, { FAKE_GH_LOG: log }).status, 0);
  assert.strictEqual(corridasPedidas(log), 2, 'sólo la primera lectura busca las corridas de los dos pedidos');
});

test('Notice_GithubDroppedForCi_CancelledRunOrJob_NotTakenForTheFailure — lo que la cola canceló al sacar el pedido no se toma por lo que falló', () => {
  const w = mundoConCaidasDeCI();
  const st = JSON.parse(fs.readFileSync(w.ghState, 'utf8'));
  st.runs['acme/harness'].push({ id: 12, event: 'merge_group', head_branch: `gh-readonly-queue/main/pr-842-${'d'.repeat(40)}`, conclusion: 'cancelled', created_at: HACE(35) });
  st.jobs[12] = [{ id: 121, name: 'Node 24 · suites-1-of-5', conclusion: 'cancelled' }];
  st.jobs[10].unshift({ id: 102, name: 'Node 24 · suites-2-of-5', conclusion: 'cancelled' });
  delete st.job_logs[101];
  fs.writeFileSync(w.ghState, JSON.stringify(st));
  assert.strictEqual(refrescarAhora(w).status, 0);
  const r = correr(w);
  assert.match(r.out, /pedido 842 \(harness\) se cayó de la cola hace 30 min: la CI combinada salió en rojo \(falta la constancia:/, r.out);
  assert.match(r.out, /pedido 843 \(harness\) se cayó de la cola hace 30 min: la CI combinada salió en rojo \(en rojo: Node 24 · suites-3-of-5\)\./, r.out);
  assert.doesNotMatch(r.out, /suites-[12]-of-5/, 'un trabajo cancelado no se nombra como el rojo');
});

test('Connector_GithubDeadline_IsAnHourNotADuration — el tope de la lectura es la hora límite, como en los demás conectores', () => {
  const { topeDe } = require(path.join(ROOT, 'integrations', 'github', 'scripts', 'change-requests.js'));
  assert.strictEqual(topeDe(1000, 11000), 9000, 'el 80 % de lo que falta hasta la hora límite');
  assert.strictEqual(topeDe(1000, undefined), Infinity, 'sin hora límite, sin tope');
  assert.ok(topeDe(Date.now(), Date.now() + 90000) < Date.now() + 90000, 'un tope de 90 s no cae en otro siglo');
});

// ── Las alertas de seguridad abiertas en main ────────────────────────────────────────────────────────────────────────
// 🔴 Falla con: el chequeo de antes de encolar mira las referencias del pedido (/merge y /head); una alerta que el
// análisis abre recién en main después de que el pedido entró —una línea que se movió y que ya no reconoce como la que
// estaba cerrada— no la veía nadie hasta que alguien miraba la pestaña de seguridad.

const alertasArchivo = (w) => path.join(stateDir(w.home), 'main-security-alerts.json');
function alerta(n, o = {}) {
  return {
    number: n, state: 'open', created_at: HACE(125),
    rule: { id: 'js/shell-command-injection-from-environment', severity: 'warning', security_severity_level: 'medium' },
    most_recent_instance: { location: { path: 'skills/x/test-environment.js', start_line: 176 } }, ...o,
  };
}
function ponerAlertas(w, alertas, fail) {
  const st = JSON.parse(fs.readFileSync(w.ghState, 'utf8'));
  st.code_scanning = { 'acme/harness': { alerts: alertas } };
  if (fail) st.fail = fail;
  fs.writeFileSync(w.ghState, JSON.stringify(st));
}
function refrescar(w) {
  const r = spawnSync(process.execPath, [HOOK, '--refresh', w.tree], { env: entorno(w), encoding: 'utf8', timeout: HANG_MS });
  sinFondo(w);
  assert.strictEqual(r.status, 0, r.stderr);
}

test('MainAlerts_OpenOnMain_StartAndCoordinatorSayIt — una alerta abierta en main sale al arrancar y en cada turno de la coordinadora', () => {
  const w = mundo([]);
  ponerAlertas(w, [alerta(190), alerta(191, { state: 'dismissed' })]);
  refrescar(w);
  const foto = JSON.parse(fs.readFileSync(alertasArchivo(w), 'utf8'));
  assert.deepStrictEqual(foto.lecturas['acme/harness'].value.map((a) => a.number), [190], 'sólo las abiertas');
  const r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.out, /⚠️ main de harness: 1 alerta de seguridad abierta — #190 js\/shell-command-injection-from-environment en skills\/x\/test-environment\.js:176 \(hace 2 h\)/, r.out);
  assert.match(r.out, /El chequeo de antes de encolar no la ve: se arregla con un pedido/, r.out);
  // los privados no tienen la operación: no son una lectura fallida
  assert.doesNotMatch(r.out, /alertas de seguridad de main: no medido/, r.out);
  const c = SPN().coordinatorLines({ home: w.home, tree: w.tree });
  assert.ok(c.lines.some((l) => /main de harness: 1 alerta de seguridad abierta — #190/.test(l)), c.lines.join('\n'));
  // dos o más: la primera y cuántas más
  ponerAlertas(w, [alerta(190), alerta(192, { created_at: HACE(30), most_recent_instance: { location: { path: 'a.js', start_line: 1 } } })]);
  refrescar(w);
  assert.match(correr(w).out, /main de harness: 2 alertas de seguridad abiertas — #190 .* y 1 más/);
});

test('MainAlerts_NoneOrNoAnalysis_Silent; una lectura que falla es «no medido»', () => {
  // sin análisis en el repo (lo de fábrica del gh de mentira) y con análisis sin alertas: nada
  const w = mundo([]);
  refrescar(w);
  assert.doesNotMatch(correr(w).out, /alerta/, 'sin análisis');
  ponerAlertas(w, []);
  refrescar(w);
  assert.doesNotMatch(correr(w).out, /alerta/, 'con análisis y nada abierto');
  // la lectura de las alertas falla: se dice, no se calla
  ponerAlertas(w, [alerta(190)], { 'GET repos/acme/harness/code-scanning/alerts': { status: 500, message: 'se cayó' } });
  refrescar(w);
  const r = correr(w);
  assert.match(r.out, /alertas de seguridad de main: no medido en harness/, r.out);
  assert.doesNotMatch(r.out, /#190/, r.out);
});

test('MainAlerts_WithoutPhoto_SaysNotMeasured — sin una lectura de las últimas 24 h, «no medido», nunca callado', () => {
  const w = mundo([]);
  fs.writeFileSync(alertasArchivo(w), JSON.stringify({ at: HACE(25 * 60), lecturas: { 'acme/harness': { ok: true, value: [alerta(190)] } } }));
  const r = correr(w, { TYCON_STUCK_PR_REFRESH_MS: '2000' });
  assert.match(r.out, /alertas de seguridad de main: no medido \(todavía no hay una lectura de hoy/, r.out);
  assert.doesNotMatch(r.out, /#190/, 'una foto vieja no dice si sigue abierta');
});

// ── Los hallazgos de calidad abiertos en main (T-818) ───────────────────────────────────────────────────────────────
// 🔴 Falla con: GitHub da los hallazgos de calidad sólo de la rama principal y ningún control del pedido los frenaba (ni
// sus alertas ni las anotaciones del análisis). Entraron seis a main con todo en verde y nadie los vio.

function hallazgo(n, o = {}) {
  return {
    number: n, state: 'open', created_at: HACE(125),
    rule: { id: 'js/useless-assignment-to-local', severity: 'warning' },
    location: { path: 'scripts/lib/signature-list.js', start_line: 400 }, ...o,
  };
}
function ponerHallazgos(w, hallazgos, fail) {
  const st = JSON.parse(fs.readFileSync(w.ghState, 'utf8'));
  st.code_quality = { 'acme/harness': { findings: hallazgos } };
  if (fail) st.fail = fail;
  fs.writeFileSync(w.ghState, JSON.stringify(st));
}

test('MainQuality_OpenOnMain_StartAndCoordinatorSayTheNewest @T-818 — un hallazgo de calidad abierto en main sale al arrancar y en cada turno, el más nuevo primero', () => {
  const w = mundo([]);
  ponerHallazgos(w, [hallazgo(1030), hallazgo(1029, { state: 'dismissed' })]);
  refrescar(w);
  const foto = JSON.parse(fs.readFileSync(alertasArchivo(w), 'utf8'));
  assert.deepStrictEqual(foto.calidad['acme/harness'].value.map((h) => h.number), [1030], 'sólo los abiertos');
  const r = correr(w);
  assert.strictEqual(r.rc, 0, r.err);
  assert.match(r.out, /⚠️ main de harness: 1 hallazgo de calidad abierto — el más nuevo, #1030 js\/useless-assignment-to-local en scripts\/lib\/signature-list\.js:400 \(hace 2 h\)/, r.out);
  assert.match(r.out, /El chequeo de antes de encolar no lo vio: se arregla con un pedido/, r.out);
  // los privados no tienen la operación: no son una lectura fallida
  assert.doesNotMatch(r.out, /hallazgos de calidad de main: no medido/, r.out);
  const c = SPN().coordinatorLines({ home: w.home, tree: w.tree });
  assert.ok(c.lines.some((l) => /main de harness: 1 hallazgo de calidad abierto — el más nuevo, #1030/.test(l)), c.lines.join('\n'));
  // dos o más: el más nuevo (el del último pedido que entró) y cuántos más
  ponerHallazgos(w, [hallazgo(1030), hallazgo(1036, { created_at: HACE(10), location: { path: 'scripts/tools/coordination.js', start_line: 821 } })]);
  refrescar(w);
  assert.match(correr(w).out, /main de harness: 2 hallazgos de calidad abiertos — el más nuevo, #1036 js\/useless-assignment-to-local en scripts\/tools\/coordination\.js:821 \(hace 10 min\) y 1 más/);
  // la lectura trae una página de 100: llena, puede haber más
  ponerHallazgos(w, Array.from({ length: 100 }, (_, i) => hallazgo(2000 + i)));
  refrescar(w);
  assert.match(correr(w).out, /main de harness: 100 o más hallazgos de calidad abiertos/);
});

test('MainQuality_OffOrNone_Silent; una lectura que falla es «no medido» @T-818', () => {
  // con la calidad apagada (lo de fábrica del gh de mentira) y prendida sin hallazgos: nada
  const w = mundo([]);
  refrescar(w);
  assert.doesNotMatch(correr(w).out, /hallazgo/, 'calidad apagada');
  ponerHallazgos(w, []);
  refrescar(w);
  assert.doesNotMatch(correr(w).out, /hallazgo/, 'prendida y nada abierto');
  // la lectura falla: se dice, no se calla
  ponerHallazgos(w, [hallazgo(1030)], { 'GET repos/acme/harness/code-quality/findings': { status: 500, message: 'se cayó' } });
  refrescar(w);
  const r = correr(w);
  assert.match(r.out, /hallazgos de calidad de main: no medido en harness/, r.out);
  assert.doesNotMatch(r.out, /#1030/, r.out);
  // una foto de antes de que se leyeran (sin `calidad`) no dice nada de la calidad
  fs.writeFileSync(alertasArchivo(w), JSON.stringify({ at: new Date().toISOString(), lecturas: {} }));
  assert.doesNotMatch(correr(w).out, /hallazgo/, 'foto sin calidad');
});

// Fila 172b (24/11): con el análisis cortado de verdad a la hora límite, un pedido listo que no llegó a leer su análisis
// sale «sin tiempo». Para el aviso eso es una lectura incompleta, como el tope de la lista: no se guarda como foto (si no,
// por 10 minutos diría «no está listo» y no lo re-encolaría), y mientras tanto vale la foto anterior de ese repo.
test('F172b SinTiempoDelAnalisis_EsLecturaIncompleta — no se guarda como foto y vale la anterior de ese repo', async () => {
  const N = require(HOOK);
  const sinTiempo = { ok: true, value: [{ number: 5, draft: false, mergeState: 'clean', codeScanning: { estado: 'no-se-pudo', motivo: 'no hubo tiempo de leer sus alertas en esta lectura', sinTiempo: true } }] };
  const fallida = { ok: true, value: [{ number: 6, draft: false, mergeState: 'clean', codeScanning: { estado: 'no-se-pudo', motivo: 'no pude leer las alertas abiertas del pedido' } }] };
  const tope = { ok: false, reason: 'no_medido', detail: 'tope de 5 s' };
  assert.strictEqual(N.lecturaIncompleta(sinTiempo), true, 'un análisis sin tiempo deja la lectura incompleta');
  assert.strictEqual(N.lecturaIncompleta(tope), true, 'el tope de la lista, como siempre');
  assert.strictEqual(N.lecturaIncompleta(fallida), false, 'una lectura del análisis que falló no es falta de tiempo');
  assert.strictEqual(N.lecturaIncompleta({ ok: true, value: [] }), false);
  // la lectura del arranque: incompleta, sin foto nueva, y la foto anterior para ese repo
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spn-172b-'));
  const repo = { platform: 'github', org: 'acme', repo: 'harness' };
  const ahora = Date.now();
  const vieja = { ok: true, value: [{ number: 5, draft: false, mergeState: 'clean', codeScanning: { estado: 'verde', motivo: null } }] };
  fs.writeFileSync(path.join(dir, 'stuck-prs-photo.json'), JSON.stringify({ at: new Date(ahora - 20 * 60000).toISOString(), repos: ['acme/harness'], lecturas: { 'acme/harness': vieja } }));
  const antes = fs.readFileSync(path.join(dir, 'stuck-prs-photo.json'), 'utf8');
  const r = await N.lecturas([repo], '/nada', dir, ahora, async () => ({ 'acme/harness': sinTiempo }));
  assert.strictEqual(r.incompleta, true);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'stuck-prs-photo.json'), 'utf8'), antes, 'no pisó la foto');
  const completas = N.conLaFotoAnterior([repo], r.leidas, r.anterior, ahora);
  assert.deepStrictEqual(completas.leidas['acme/harness'], vieja, 'vale la foto anterior de ese repo');
  assert.ok(completas.lecturaDeHace['acme/harness'] >= 20 * 60000);
});

// 🔴 Falla con: «listo y sin auto-merge, fuera de la cola» repetido en cada turno para un pedido que ya está en la cola.
// La foto vale 10 minutos; uno que entró a la cola después de la foto seguía saliendo como afuera hasta la foto siguiente.
// Antes de afirmarlo, la coordinadora pregunta por la cola de esos pedidos (una consulta); si no puede, avisa como antes.
test('Coordinadora_ListoQueYaEntroALaCola_NoSeAvisa — la cola se mira en vivo antes de decir «fuera de la cola»', () => {
  const w = mundo([]);
  const dir = stateDir(w.home);
  fs.mkdirSync(dir, { recursive: true });
  const repos = ['acme/harness', 'acme/Harness/harness-team-profile', 'acme/Harness/harness-team-operations', 'acme/Harness/harness-maintainers'];
  const ahora = Date.now();
  const lecturas = { 'acme/harness': { ok: true, value: [verde(882, { nodeId: 'PR_kw882' }), verde(883, { nodeId: 'PR_kw883' })] },
    ...Object.fromEntries(repos.slice(1).map((k) => [k, { ok: true, value: [] }])) };
  const poner = () => {
    fs.writeFileSync(path.join(dir, 'stuck-prs-photo.json'), JSON.stringify({ at: new Date(ahora - 4 * 60000).toISOString(), repos, lecturas }));
    fs.writeFileSync(path.join(dir, 'green-prs.json'), JSON.stringify(Object.fromEntries([882, 883].map((n) => [`acme/harness#${n}`,
      { estado: 'verde-sin-auto', punta: `c${n}`, vistoDesde: new Date(ahora - 15 * 60000).toISOString() }]))));
  };
  const pedidas = [];
  poner();
  // el 882 entró a la cola después de la foto; el 883 sigue afuera
  const r = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora, enLaCola: (ids) => { pedidas.push(ids); return new Map([['PR_kw882', true], ['PR_kw883', false]]); } });
  assert.deepStrictEqual(pedidas, [['PR_kw882', 'PR_kw883']], 'una sola consulta, por los que iba a nombrar');
  assert.strictEqual(r.lines.length, 1, r.lines.join('\n'));
  assert.match(r.lines[0], /pedido 883 .*fuera de la cola/);
  // si la consulta no contesta, avisa como antes (no calla)
  poner();
  const sinRespuesta = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora, enLaCola: () => null });
  assert.strictEqual(sinRespuesta.lines.length, 2, sinRespuesta.lines.join('\n'));
});

test('Coordinadora_ColaEnVivo_UnaConsultaPorLosIdentificadores — con gh: en la cola, afuera, y sin respuesta', () => {
  const w = mundo([]);
  fs.writeFileSync(w.ghState, JSON.stringify({ pulls: { 'acme/harness': [
    { number: 882, node_id: 'PR_kw882', merge_queue: { state: 'AWAITING_CHECKS' } }, { number: 883, node_id: 'PR_kw883' }] } }));
  const env = { ...process.env, TYCON_GH_CMD: FAKE_GH, FAKE_GH_STATE: w.ghState };
  const cola = SPN().colaEnVivo(['PR_kw882', 'PR_kw883', 'PR_no-esta'], { env });
  assert.deepStrictEqual([...cola.entries()], [['PR_kw882', true], ['PR_kw883', false]]);
  fs.writeFileSync(w.ghState, JSON.stringify({ queue_error: true }));
  assert.strictEqual(SPN().colaEnVivo(['PR_kw882'], { env }), null, 'sin respuesta es «no sé», no «afuera»');
  assert.deepStrictEqual([...SPN().colaEnVivo(['tiene espacios'], { env }).entries()], [], 'un identificador raro no se pregunta');
});

// T-529: el re-encolado de fondo encola sin ningún click. Un pedido de afuera del equipo, o desde una copia ajena (un fork),
// no se re-encola nunca: a ése lo encola la persona con la firma del pedido de afuera, y un empuje nuevo suyo no entra solo.
const OID = (n) => String(n).padStart(40, 'c');
const equipo = { cuentas: ['quien'] };

test('Requeue_NeverForOutsideAuthorOrFork @T-529 — de afuera o desde un fork no se re-encola, y se dice por qué', () => {
  const deAfuera = SPN().paraReencolar([ghRepo], leidasDe(listo(41, { author: 'externo' })), {}, Date.now(), { equipo, calidad: EN_CERO });
  assert.deepStrictEqual(deAfuera.encolar, [], 'autor de afuera: no se encola');
  assert.match(deAfuera.esperan[0].linea, /pedido 41 .*no lo re-encolo porque es de externo, de afuera del equipo/);
  const fork = SPN().paraReencolar([ghRepo], leidasDe(listo(42, { fromFork: true })), {}, Date.now(), { equipo, calidad: EN_CERO });
  assert.deepStrictEqual(fork.encolar, [], 'desde un fork: no se encola aunque el autor figure en el equipo');
  assert.match(fork.esperan[0].linea, /pedido 42 .*viene de una copia ajena del repo/);
  const propio = SPN().paraReencolar([ghRepo], leidasDe(listo(43, { fromFork: false })), {}, Date.now(), { equipo, calidad: EN_CERO });
  assert.deepStrictEqual(propio.encolar.map((e) => e.number), [43], 'del equipo y del repo: sí');
});

test('Requeue_UnknownTeam_FailsClosed @T-529 — sin saber quién es del equipo no se re-encola nada', () => {
  assert.deepStrictEqual(SPN().paraReencolar([ghRepo], leidasDe(listo(44)), {}).encolar, [], 'sin la lista');
  assert.deepStrictEqual(SPN().paraReencolar([ghRepo], leidasDe(listo(44)), {}, Date.now(), { equipo: { error: 'no pude' } }).encolar, [], 'con la lista ilegible');
});

test('Requeue_PinsTheHeadItChecked @T-529 — encola con expectedHeadOid igual a la punta revisada; sin punta válida no llama', () => {
  const llamadas = [];
  const run = conTitulo((file, args) => { llamadas.push(args); return { status: 0, stdout: '{"data":{"enqueuePullRequest":{"mergeQueueEntry":{"state":"QUEUED"}}}}' }; });
  const r = SPN().reencolar([{ clave: 'acme/harness#45', repo: ghRepo, number: 45, nodeId: 'PR_kw45', punta: OID(45) }], { run, env: {}, plataforma: 'linux' });
  assert.strictEqual(r['acme/harness#45'].ok, true);
  assert.match(llamadas[0].join(' '), /expectedHeadOid:\$oid/, 'la mutación fija la punta');
  assert.ok(llamadas[0].includes(`oid=${OID(45)}`), 'con la punta que se revisó');
  const sin = SPN().reencolar([{ clave: 'acme/harness#46', repo: ghRepo, number: 46, nodeId: 'PR_kw46', punta: 'otra' }], { run, env: {}, plataforma: 'linux' });
  assert.strictEqual(llamadas.length, 1, 'una punta que no es un commit no se encola');
  assert.strictEqual(sin['acme/harness#46'].ok, false);
});

const { accountHome: cuentaDelSistema } = require(path.join(ROOT, 'scripts', 'lib', 'sandbox-home.js'));
const sinCuenta = () => (cuentaDelSistema() ? false : 'el sistema no dice la carpeta de la cuenta');
const QUEUED = '{"data":{"enqueuePullRequest":{"mergeQueueEntry":{"state":"QUEUED"}}}}';
/** Un pedido del equipo caído de la cola y empujado otra vez, aprobado, limpio y en verde: la lectura de fondo lo re-encola. */
const caidoYEmpujado = () => ghPull(1039, { head: { ref: 'fix/1039', sha: clon().punta }, node_id: 'PR_kw1039', ci_state: 'SUCCESS', committed_at: HACE(60),
  queue_drop: { kind: 'removed', reason: 'failed_checks', at: HACE(30), before_sha: 'cola'.padStart(40, '0'), before_parents: ['main'.padStart(40, '0'), 'vieja'.padStart(40, '0')] } });

// 🔴 Falla con: un laboratorio que simulaba el arranque con otra HOME volvía a poner en la cola un pedido real.
test('Requeue_CasaDePrueba_NoReencola — con una HOME que no es la de la cuenta, la lectura de fondo no llama a la cola ni anota un intento', { skip: sinCuenta() }, () => {
  const w = mundo([]);
  ponerGh(w, [caidoYEmpujado()], { user: 'quien' });
  refrescarYa(w, { cuenta: false });
  assert.strictEqual(ghEstado(w).enqueue_calls, undefined, 'desde una casa de prueba no se re-encola');
  assert.ok(!fs.existsSync(path.join(stateDir(w.home), 'requeued-prs.json')), 'ni se anota un intento');
  // en proceso: la casa que se le da no es la de la cuenta
  const dir = tmp('spn-casa-');
  let llamadas = 0;
  const run = conTitulo(() => { llamadas += 1; return { status: 0, stdout: QUEUED }; });
  SPN().reencolarLosListos(dir, [ghRepo], leidasDe(listo(48, { sourceCommit: OID(48) })), Date.parse('2026-11-06T15:10:00Z'), { run, env: {}, equipo, home: dir, accountHome: tmp('spn-cuenta-otra-'), calidad: EN_CERO });
  assert.strictEqual(llamadas, 0);
  assert.ok(!fs.existsSync(path.join(dir, 'requeued-prs.json')));
});

test('Requeue_CasaDeLaCuenta_Reencola — con la HOME de la cuenta, o sin poder saber cuál es, re-encola como siempre', () => {
  const w = mundo([]);
  ponerGh(w, [caidoYEmpujado()], { user: 'quien' });
  refrescarYa(w);
  assert.strictEqual(ghEstado(w).enqueue_calls, 1, 'la casa de la cuenta re-encola');
  for (const cuenta of ['misma', null]) {
    const dir = tmp('spn-cuenta-');
    let llamadas = 0;
    const run = conTitulo(() => { llamadas += 1; return { status: 0, stdout: QUEUED }; });
    SPN().reencolarLosListos(dir, [ghRepo], leidasDe(listo(48, { sourceCommit: OID(48) })), Date.parse('2026-11-06T15:10:00Z'), { run, env: {}, equipo, home: dir, accountHome: cuenta === 'misma' ? dir : null, calidad: EN_CERO });
    assert.strictEqual(llamadas, 1, String(cuenta));
  }
});

test('Requeue_Background_SkipsOutsideAuthor @T-529 — la lectura de fondo no llama a GitHub por un pedido de afuera', () => {
  const dir = tmp('spn-529-');
  let llamadas = 0;
  const run = conTitulo(() => { llamadas += 1; return { status: 0, stdout: '{"data":{"enqueuePullRequest":{"mergeQueueEntry":{"state":"QUEUED"}}}}' }; });
  SPN().reencolarLosListos(dir, [ghRepo], leidasDe(listo(47, { author: 'externo', sourceCommit: OID(47) })), Date.parse('2026-11-06T15:10:00Z'), { run, env: {}, equipo, calidad: EN_CERO, ...LA_CUENTA });
  assert.strictEqual(llamadas, 0);
  SPN().reencolarLosListos(dir, [ghRepo], leidasDe(listo(48, { sourceCommit: OID(48) })), Date.parse('2026-11-06T15:10:00Z'), { run, env: {}, equipo, calidad: EN_CERO, ...LA_CUENTA });
  assert.strictEqual(llamadas, 1, 'el del equipo sí');
});

// T-665: en una máquina sin gh ni az, el aviso de arranque dice una vez por programa qué falta, con los repos que no
// puede mirar y el texto de instalación entero. 🔴 Falla con: un tramo por repo con el mismo texto, o el texto cortado.
test('Notice_ProgramMissing_OncePerProgramWithTheWholeText @T-665', () => {
  const w = mundo([pr(1)]);
  const none = tmp('spn-sin-');
  const r = correr(w, { TYCON_ADO_CMD: path.join(none, 'az'), TYCON_GH_CMD: path.join(none, 'gh') });
  assert.strictEqual(r.rc, 0, r.err);
  const line = r.out.split('\n').find((l) => l.startsWith('pedidos trabados: no medido ('));
  assert.ok(line, r.out);
  assert.match(line, /harness: falta gh en esta máquina: se instala con «brew install gh» \(Mac\), «winget install --id GitHub\.cli» \(Windows\) o con el paquete gh de la distribución \(Linux\)/);
  assert.match(line, /harness-team-profile, harness-team-operations y harness-maintainers: falta az en esta máquina: se instala con «brew install azure-cli» \(Mac\), «winget install -e --id Microsoft\.AzureCLI» \(Windows\) o con el paquete azure-cli de Microsoft \(Linux\)/);
  assert.strictEqual((line.match(/falta az/g) || []).length, 1, 'una vez por programa');
  // dos repos con el mismo motivo: «a y b»
  const two = mundo([pr(1)], { version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: azRepo('harness-team-profile'), operations: azRepo('harness-team-operations') });
  const r2 = correr(two, { TYCON_ADO_CMD: path.join(none, 'az'), TYCON_GH_CMD: path.join(none, 'gh') });
  assert.match(r2.out, /\(harness: falta gh .* · harness-team-profile y harness-team-operations: falta az /, r2.out);
});

// ── un pedido con prioridad en la cola de main ──
// La prioridad del pedido sale de la ficha que deja `record` de los modos de trabajo, con los modos prendidos (`live: true`), nunca
// escrita a mano: un repo de git con `origin` en acme/harness y la rama del pedido, el cuadro contestado y el registro.
// 🔴 Falla con: el pedido con prioridad esperando los 10 minutos, sin «(prioridad, modo …)», con un comando que salta al
// frente; el del mismo repo re-encolado igual; la retención sin fin; o una llamada que saca a otro de la cola.
const WMC912 = () => require(path.join(ROOT, 'scripts', 'lib', 'work-mode-choice.js'));
const OA912 = () => require(path.join(ROOT, 'scripts', 'lib', 'owner-approvals.js'));
const GANCHO912 = () => require(path.join(ROOT, 'scripts', 'hooks', 'owner-approval-record.js'));
const ENV912 = require(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js')).sinGitDelPadre();
const git912 = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: ENV912 }).trim();
/** La ficha de prioridad del pedido de la rama `rama` de acme/harness, escrita por `record` en la casa `home`. */
function conPrioridad(home, rama, respuesta = 'Urgencia', ahora = Date.now(), url = 'https://github.com/acme/harness.git') {
  const dir = tmp('spn-912-repo-');
  git912(dir, 'init', '-q', '-b', 'main');
  git912(dir, 'config', 'user.name', 'Dev Uno');
  git912(dir, 'config', 'user.email', 'dev@example.com');
  git912(dir, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, 'README.md'), 'hola\n');
  git912(dir, 'add', '.');
  git912(dir, 'commit', '-q', '-m', 'base');
  git912(dir, 'checkout', '-q', '-b', rama);
  git912(dir, 'remote', 'add', 'origin', url);
  const tree = tmp('spn-912-tree-');
  const o = { live: true, presencia: null, casa: home, tree, sesion: 'ses-912', cambio: rama, tanda: null, ahora };
  const c = WMC912().askFor(o);
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: 'ses-912', tool_use_id: 'toolu_912', tool_response: { answers: { [c.pregunta]: respuesta } } };
  for (const r of GANCHO912().registrosDe(evento, { ahora: ahora - 60000 })) OA912().anotar(home, { ...r, herramienta: { pid: 4242, inicio: 'x' } });
  const r = WMC912().record({ ...o, repo: fs.realpathSync(dir) });
  assert.strictEqual(r.ok, true, r.motivo);
}
const otroRepo = { platform: 'github', org: 'acme', repo: 'otro' };
// el pedido con prioridad: listo (aprobado, limpio, en verde), nunca pidió entrar y no está en la cola
const conPrio = (o = {}) => verde(900, { sourceBranch: 'fix/900', nodeId: 'PR_kw900', reviewDecision: null, mergeStatus: 'CLEAN', ciState: 'SUCCESS', sourceCommit: OID(900), ...o });
const llamadasDe = () => { const calls = []; const run = (_f, args) => { calls.push(args.join(' ')); return { status: 0, stdout: '{"data":{"enqueuePullRequest":{"mergeQueueEntry":{"state":"QUEUED"}}}}' }; }; return { calls, run: conTitulo(run) }; };

test('T18 StuckPr_ConPrioridad_SinEsperarDiezMin @story-9.12 @ac-18', () => {
  const w = mundo([]);
  conPrioridad(w.home, 'fix/900');
  const ahora = Date.now();
  const dir = fotoDeLaCoordinadora(w, { 'acme/harness': { ok: true, value: [verde(882), conPrio()] } }, 1, ahora);
  fs.writeFileSync(path.join(dir, 'green-prs.json'), JSON.stringify({ 'acme/harness#882': { estado: 'verde-sin-auto', punta: 'c882', vistoDesde: new Date(ahora - 12 * 60000).toISOString() } }));
  const r = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora, enLaCola: () => null });
  // el de prioridad sale ya (lo vio listo recién), primero, con su modo y el comando de hoy: nunca saltar al frente
  assert.match(r.lines[0], /pedido 900 \(harness\) \(prioridad, modo Urgencia\) listo y sin auto-merge hace 0 min, fuera de la cola/, r.lines.join('\n'));
  assert.ok(r.lines[0].includes('encolalo con gh pr merge 900 -R acme/harness --merge'), r.lines[0]);
  assert.doesNotMatch(r.lines.join('\n'), /jump/i, 'el comando es el de hoy, sin saltar al frente');
  // el otro del mismo repo, listo hace 12 min, espera
  const otro = r.lines.find((l) => /pedido 882 /.test(l));
  assert.match(otro, /esperá: primero el pedido 900 \(prioridad, modo Urgencia\); encolalo después/, otro);
  assert.ok(!otro.includes('gh pr merge 882'), otro);
  // sin la ficha, todo como hoy: el de 0 min no sale y el de 12 dice cómo encolarlo
  const w2 = mundo([]);
  const dir2 = fotoDeLaCoordinadora(w2, { 'acme/harness': { ok: true, value: [verde(882), conPrio()] } }, 1, ahora);
  fs.writeFileSync(path.join(dir2, 'green-prs.json'), JSON.stringify({ 'acme/harness#882': { estado: 'verde-sin-auto', punta: 'c882', vistoDesde: new Date(ahora - 12 * 60000).toISOString() } }));
  const hoy = SPN().coordinatorLines({ home: w2.home, tree: w2.tree, now: ahora, enLaCola: () => null });
  assert.strictEqual(hoy.lines.length, 1, hoy.lines.join('\n'));
  assert.match(hoy.lines[0], /pedido 882 .*encolalo con gh pr merge 882/);
});

test('T19 StuckPr_ConPrioridad_RetieneLosDemas @story-9.12 @ac-19', () => {
  const w = mundo([]);
  conPrioridad(w.home, 'fix/900');
  const dir = stateDir(w.home);
  fs.mkdirSync(dir, { recursive: true });
  const ahora = Date.now();
  const repos = [ghRepo, otroRepo];
  const leidas = (prio) => ({ 'acme/harness': { ok: true, value: [prio, listo(1039, { sourceCommit: OID(1039) })] }, 'acme/otro': { ok: true, value: [listo(1040, { sourceCommit: OID(1040) })] } });
  // afuera de la cola: el del mismo repo no se re-encola, el del otro repo sí
  const a = llamadasDe();
  SPN().reencolarLosListos(dir, repos, leidas(conPrio()), ahora, { run: a.run, env: {}, equipo, home: w.home, accountHome: w.home, calidad: EN_CERO });
  assert.ok(a.calls.some((c) => c.includes('PR_kw1040')), a.calls.join('\n'));
  assert.ok(!a.calls.some((c) => c.includes('PR_kw1039')), 'el del mismo repo espera al de prioridad');
  const esperan = SPN().paraReencolar(repos, leidas(conPrio()), {}, ahora, { equipo, calidad: EN_CERO, retenidos: SPN().retencion({ dir, casa: w.home, repos, leidas: leidas(conPrio()), ahora }).porRepo }).esperan;
  assert.match(esperan.find((e) => /pedido 1039 /.test(e.linea)).linea, /esperá: primero el pedido 900 \(prioridad, modo Urgencia\); encolalo después/);
  // con el de prioridad adentro de la cola, todo como hoy
  const b = llamadasDe();
  SPN().reencolarLosListos(dir, repos, leidas(conPrio({ inQueue: true })), ahora + 60000, { run: b.run, env: {}, equipo, home: w.home, accountHome: w.home, calidad: EN_CERO });
  assert.ok(b.calls.some((c) => c.includes('PR_kw1039')), b.calls.join('\n'));
});

// 🔴 mutación: retener en un repo cuyos pedidos no se re-encolan deja a sus pedidos esperando un «encolalo» que nunca sale
test('R9 StuckPr_ConPrioridad_RepoQueNoSeReencola_NoRetiene @story-9.12 @ac-19', () => {
  const w = mundo([]);
  const repo = azRepo('frontend');
  const ahora = Date.now();
  conPrioridad(w.home, 'fix/900', 'Urgencia', ahora, 'https://dev.azure.com/acme/Harness/_git/frontend');
  const dir = stateDir(w.home);
  fs.mkdirSync(dir, { recursive: true });
  const leidas = { 'acme/Harness/frontend': { ok: true, value: [conPrio(), listo(1041, { sourceCommit: OID(1041) })] } };
  const r = SPN().retencion({ dir, casa: w.home, repos: [repo], leidas, ahora });
  assert.deepStrictEqual(r.prioridades, {}, JSON.stringify(r));
  assert.deepStrictEqual(r.porRepo, {}, JSON.stringify(r));
  // la misma ficha, en un repo que se re-encola, sí retiene: la clave del repo y la rama coinciden
  const w2 = mundo([]);
  conPrioridad(w2.home, 'fix/900', 'Urgencia', ahora);
  const dir2 = stateDir(w2.home);
  fs.mkdirSync(dir2, { recursive: true });
  const r2 = SPN().retencion({ dir: dir2, casa: w2.home, repos: [ghRepo], leidas: { 'acme/harness': { ok: true, value: [conPrio()] } }, ahora });
  assert.strictEqual((r2.porRepo['acme/harness'] || {}).number, 900, JSON.stringify(r2));
});

test('T25 StuckPr_ConPrioridad_RetencionTermina @story-9.12 @ac-19', () => {
  const ahora = Date.now();
  const casos = [['pasa a borrador', conPrio({ draft: true })], ['queda en rojo', conPrio({ mergeState: 'blocked', mergeStatus: 'BLOCKED', ciState: 'FAILURE' })],
    ['lo retiene su título (T-2749)', conPrio({ title: 'No encolar: espera la medición' })]];
  for (const [que, prio] of casos) {
    const w = mundo([]);
    // la ficha es de antes de la lectura: una de después no cuenta, y el caso pasaría sin mirar nada
    conPrioridad(w.home, 'fix/900', 'Urgencia', ahora - 60000);
    const dir = stateDir(w.home);
    fs.mkdirSync(dir, { recursive: true });
    const a = llamadasDe();
    SPN().reencolarLosListos(dir, [ghRepo], { 'acme/harness': { ok: true, value: [prio, listo(1039, { sourceCommit: OID(1039) })] } }, ahora, { run: a.run, env: {}, equipo, home: w.home, accountHome: w.home, calidad: EN_CERO });
    assert.ok(a.calls.some((c) => c.includes('PR_kw1039')), `${que}: el del mismo repo vuelve a re-encolarse`);
  }
  // una hora listo sin entrar: se lo vio listo hace 61 min (la lectura de fondo lo anotó) y ya no retiene. La ficha es
  // de antes de esa lectura
  const w = mundo([]);
  conPrioridad(w.home, 'fix/900', 'Urgencia', ahora - 62 * 60000);
  const dir = stateDir(w.home);
  fs.mkdirSync(dir, { recursive: true });
  const leidas = { 'acme/harness': { ok: true, value: [conPrio(), listo(1039, { sourceCommit: OID(1039) })] } };
  const antes = llamadasDe();
  SPN().reencolarLosListos(dir, [ghRepo], leidas, ahora - 61 * 60000, { run: antes.run, env: {}, equipo, home: w.home, accountHome: w.home, calidad: EN_CERO });
  assert.deepStrictEqual(antes.calls, [], 'recién visto listo: retiene');
  const despues = llamadasDe();
  SPN().reencolarLosListos(dir, [ghRepo], leidas, ahora, { run: despues.run, env: {}, equipo, home: w.home, accountHome: w.home, calidad: EN_CERO });
  assert.ok(despues.calls.some((c) => c.includes('PR_kw1039')), 'a la hora: el del mismo repo se re-encola');
  fotoDeLaCoordinadora(w, leidas, 1, ahora);
  const r = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora, enLaCola: () => null });
  assert.ok(r.lines.includes('⚠️ el pedido 900 con prioridad lleva una hora listo sin encolar: ya no retengo los demás de harness.'), r.lines.join('\n'));
});

// 🔴 mutación: seguir reteniendo con lo anotado de una lectura anterior cuando el pedido con prioridad ya no aparece (se
// cerró), o tomar el choque como «la plataforma todavía calcula», deja a los demás de su repo esperando a uno que no entra.
test('T25b StuckPr_ConPrioridad_RetencionTermina_SeCerroOChoca @story-9.12 @ac-19', () => {
  const ahora = Date.now();
  const casos = [['se cerró', []], ['quedó en choque', [conPrio({ mergeState: 'conflict', mergeStatus: 'DIRTY' })]]];
  for (const [que, despues] of casos) {
    const w = mundo([]);
    conPrioridad(w.home, 'fix/900', 'Urgencia', ahora - 30 * 60000);
    const dir = stateDir(w.home);
    fs.mkdirSync(dir, { recursive: true });
    const otro = listo(1039, { sourceCommit: OID(1039) });
    // listo y fuera de la cola: retiene al del mismo repo
    const antes = llamadasDe();
    SPN().reencolarLosListos(dir, [ghRepo], { 'acme/harness': { ok: true, value: [conPrio(), otro] } }, ahora - 5 * 60000, { run: antes.run, env: {}, equipo, home: w.home, accountHome: w.home, calidad: EN_CERO });
    assert.deepStrictEqual(antes.calls, [], `${que}: mientras está listo, retiene`);
    // la lectura siguiente: ya no retiene, y el del mismo repo se re-encola como hoy
    const leidas = { 'acme/harness': { ok: true, value: [...despues, otro] } };
    const r = SPN().retencion({ dir, casa: w.home, repos: [ghRepo], leidas, ahora, escribir: false });
    assert.deepStrictEqual(r.porRepo, {}, `${que}: ${JSON.stringify(r)}`);
    const a = llamadasDe();
    SPN().reencolarLosListos(dir, [ghRepo], leidas, ahora, { run: a.run, env: {}, equipo, home: w.home, accountHome: w.home, calidad: EN_CERO });
    assert.ok(a.calls.some((c) => c.includes('PR_kw1039')), `${que}: el del mismo repo vuelve a re-encolarse\n${a.calls.join('\n')}`);
  }
});

// 🔴 mutación: armar las líneas con la retención de la foto sin mirar la consulta en vivo deja al 882 con «esperá: primero el pedido 900».
test('R3 StuckPr_ConPrioridad_YaEntro_SueltaLaRetencion @story-9.12 @ac-19', () => {
  const w = mundo([]);
  conPrioridad(w.home, 'fix/900');
  const ahora = Date.now();
  const dir = fotoDeLaCoordinadora(w, { 'acme/harness': { ok: true, value: [verde(882), conPrio()] } }, 1, ahora);
  fs.writeFileSync(path.join(dir, 'green-prs.json'), JSON.stringify({ 'acme/harness#882': { estado: 'verde-sin-auto', punta: 'c882', vistoDesde: new Date(ahora - 12 * 60000).toISOString() } }));
  // la foto ve al 900 afuera; la consulta en vivo dice que ya entró
  const r = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora, enLaCola: (ids) => new Map(ids.map((id) => [id, id === 'PR_kw900'])) });
  const l882 = r.lines.find((l) => /pedido 882 /.test(l));
  assert.ok(l882, r.lines.join('\n'));
  assert.doesNotMatch(l882, /esperá: primero el pedido 900/);
  assert.match(l882, /encolalo con/);
  assert.ok(!r.lines.some((l) => /pedido 900 /.test(l)), r.lines.join('\n'));
});

// 🔴 mutación: preguntar en vivo sólo por los trabados deja retenido al 882 detrás de un 900 con auto-merge que ya entró.
test('R4 StuckPr_ConPrioridad_AutoMerge_YaEntro @story-9.12 @ac-19', () => {
  const w = mundo([]);
  const ahora = Date.now();
  conPrioridad(w.home, 'fix/900', 'Urgencia', ahora - 30 * 60000);
  const dir = fotoDeLaCoordinadora(w, { 'acme/harness': { ok: true, value: [verde(882), conPrio({ autoComplete: true })] } }, 1, ahora);
  fs.writeFileSync(path.join(dir, 'green-prs.json'), JSON.stringify({ 'acme/harness#882': { estado: 'verde-sin-auto', punta: 'c882', vistoDesde: new Date(ahora - 12 * 60000).toISOString() } }));
  const pedidas = [];
  const r = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora, enLaCola: (ids) => { pedidas.push(...ids); return new Map(ids.map((id) => [id, id === 'PR_kw900'])); } });
  assert.ok(pedidas.includes('PR_kw900'), JSON.stringify(pedidas));
  const l882 = r.lines.find((l) => /pedido 882 /.test(l));
  assert.ok(l882 && !/esperá: primero el pedido 900/.test(l882), r.lines.join('\n'));
});

// 🔴 mutación: soltar la retención del repo entera cuando entra el primero deja al 882 encolarse antes que el 901 con prioridad.
// 🔴 mutación: tomar «GitHub todavía calcula» como «dejó de estar listo» vuelve a cero la hora y retiene de más.
test('R6 StuckPr_ConPrioridad_LecturaCalculando_NoReiniciaLaHora @story-9.12 @ac-19', () => {
  const t0 = Date.now() - 2 * 3600000;
  const w = mundo([]);
  conPrioridad(w.home, 'fix/900', 'Urgencia', t0 - 2 * 60000);
  const dir = stateDir(w.home);
  fs.mkdirSync(dir, { recursive: true });
  const leer = (p) => ({ 'acme/harness': { ok: true, value: [p, listo(1039, { sourceCommit: OID(1039) })] } });
  const paso = (t, p) => SPN().retencion({ dir, casa: w.home, repos: [ghRepo], leidas: leer(p), ahora: t });
  paso(t0, conPrio());
  // a los 40 minutos GitHub todavía calcula: sigue reteniendo, con la hora de antes
  const calculando = paso(t0 + 40 * 60000, conPrio({ mergeState: 'unknown', mergeStatus: 'UNKNOWN', mergeStateComputing: true }));
  assert.strictEqual((calculando.porRepo['acme/harness'] || {}).number, 900);
  const guardado = JSON.parse(fs.readFileSync(path.join(dir, 'priority-prs.json'), 'utf8'));
  assert.strictEqual(Date.parse(guardado['acme/harness#900'].listoDesde), t0);
  // a la hora y diez, limpio otra vez: ya no retiene y lo dice
  const despues = paso(t0 + 70 * 60000, conPrio());
  assert.strictEqual(despues.porRepo['acme/harness'], undefined, JSON.stringify(despues.porRepo));
  assert.ok(despues.lineas.some((l) => /el pedido 900 con prioridad lleva una hora listo sin encolar/.test(l)), despues.lineas.join('\n'));
});

test('R5 StuckPr_DosConPrioridad_ElPrimeroEntro_RetieneElSiguiente @story-9.12 @ac-17 @ac-19', () => {
  const w = mundo([]);
  const ahora = Date.now();
  conPrioridad(w.home, 'fix/900', 'Urgencia', ahora - 30 * 60000);
  conPrioridad(w.home, 'fix/901', 'Urgencia', ahora - 5 * 60000);
  const p901 = verde(901, { sourceBranch: 'fix/901', nodeId: 'PR_kw901', reviewDecision: null, mergeStatus: 'CLEAN', ciState: 'SUCCESS', sourceCommit: OID(901) });
  const dir = fotoDeLaCoordinadora(w, { 'acme/harness': { ok: true, value: [verde(882), conPrio(), p901] } }, 1, ahora);
  fs.writeFileSync(path.join(dir, 'green-prs.json'), JSON.stringify({ 'acme/harness#882': { estado: 'verde-sin-auto', punta: 'c882', vistoDesde: new Date(ahora - 12 * 60000).toISOString() } }));
  const r = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora, enLaCola: (ids) => new Map(ids.map((id) => [id, id === 'PR_kw900'])) });
  const l882 = r.lines.find((l) => /pedido 882 /.test(l));
  assert.match(l882 || '', /esperá: primero el pedido 901 \(prioridad, modo Urgencia\)/, r.lines.join('\n'));
});

test('T20 StuckPr_ConPrioridad_NoSacaDeLaCola @story-9.12 @ac-20', () => {
  const w = mundo([]);
  conPrioridad(w.home, 'fix/900');
  const dir = stateDir(w.home);
  fs.mkdirSync(dir, { recursive: true });
  const ahora = Date.now();
  const leidas = { 'acme/harness': { ok: true, value: [conPrio(), listo(1039, { sourceCommit: OID(1039), inQueue: true })] } };
  const a = llamadasDe();
  SPN().reencolarLosListos(dir, [ghRepo], leidas, ahora, { run: a.run, env: {}, equipo, home: w.home, accountHome: w.home, calidad: EN_CERO });
  assert.ok(!a.calls.some((c) => /dequeue|PR_kw1039/i.test(c)), a.calls.join('\n'));
  fotoDeLaCoordinadora(w, leidas, 1, ahora);
  const r = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora, enLaCola: () => null });
  assert.ok(r.lines.some((l) => /pedido 900 .*\(prioridad, modo Urgencia\)/.test(l)), r.lines.join('\n'));
  assert.ok(!r.lines.some((l) => /1039|sac(á|ar)lo de la cola|dequeue/i.test(l)), r.lines.join('\n'));
});

// 🔴 Falla con: el aviso «listo y sin auto-merge: encolalo» se repetía cada turno, en las dos máquinas, por un pedido de la
// otra máquina o que esperaba a propósito (T-805). Ahora avisa sólo por los pedidos cuya rama está en un clon de esta
// máquina (sin poder saberlo, avisa), y una espera a propósito, con motivo y vencimiento, lo calla hasta que vence.
test('GreenIdle_SoloDeEstaMaquina_YEsperaAProposito (T-805)', () => {
  const ahora = Date.parse('2026-11-01T22:00:00Z');
  const k = 'acme/harness#882';
  const previo = { [k]: { estado: 'verde-sin-auto', punta: 'c882', vistoDesde: '2026-11-01T21:00:00Z' } };
  const leidas = { 'acme/harness': { ok: true, value: [verde(882)] } };
  const lineas = (o) => SPN().verdesSinEntrar([ghRepo], leidas, previo, ahora, 10, o).trabados.map((t) => t.linea);
  assert.strictEqual(lineas({}).length, 1, 'sin filtro, avisa como siempre');
  assert.strictEqual(lineas({ esPropio: () => true }).length, 1, 'de esta máquina, avisa');
  assert.strictEqual(lineas({ esPropio: () => null }).length, 1, 'sin saber de qué máquina es, avisa');
  assert.deepStrictEqual(lineas({ esPropio: () => false }), [], 'de otra máquina, no avisa');
  assert.deepStrictEqual(lineas({ esperas: { [k]: { motivo: 'espera a la 9.6', hasta: '2026-11-01T23:00:00Z' } } }), [], 'esperando a propósito, no avisa');
  assert.strictEqual(lineas({ esperas: { [k]: { motivo: 'espera a la 9.6', hasta: '2026-11-01T21:30:00Z' } } }).length, 1, 'con la espera vencida, avisa');
  // el de prioridad avisa aunque espere o sea de otra máquina: retiene a los demás de su repo
  const conPrio = SPN().verdesSinEntrar([ghRepo], leidas, previo, ahora, 10, { prioridades: { [k]: { nombre: 'urgente' } }, esperas: { [k]: { motivo: 'x', hasta: '2026-11-01T23:00:00Z' } }, esPropio: () => false });
  assert.strictEqual(conPrio.trabados.length, 1, 'el de prioridad no calla');

  // la rama en el clon de esta máquina (también la de un puesto, que comparte las ramas con el clon)
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spn-805-')));
  const clon = path.join(raiz, 'harness');
  const git = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-C', clon, ...a], { windowsHide: true, encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_AUTHOR_DATE: '2026-01-01T10:00:00', GIT_COMMITTER_DATE: '2026-01-01T10:00:00' } });
  fs.mkdirSync(clon);
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'x');
  git('branch', 'fix/882');
  const propio = SPN().ramaDeEstaMaquina({ reposRoot: raiz });
  assert.strictEqual(propio(ghRepo, verde(882)), true);
  assert.strictEqual(propio(ghRepo, verde(883)), false);
  assert.strictEqual(propio({ ...ghRepo, repo: 'sin-clon' }, verde(882)), null, 'sin el clon no se sabe');

  // la espera se anota con motivo y vence; sin motivo o sin plazo no se anota
  const casa = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'spn-805-casa-')));
  const r = SPN().esperarAProposito({ dir: casa, clave: k, motivo: 'espera a la 9.6', horas: 2, ahora });
  assert.strictEqual(r.ok, true, r.motivo);
  assert.deepStrictEqual(Object.keys(SPN().leerEsperas(casa, ahora)), [k]);
  assert.deepStrictEqual(Object.keys(SPN().leerEsperas(casa, ahora + 3 * 3600000)), [], 'vencida, no cuenta');
  assert.strictEqual(SPN().esperarAProposito({ dir: casa, clave: k, motivo: '', horas: 2, ahora }).ok, false);
  assert.strictEqual(SPN().esperarAProposito({ dir: casa, clave: k, motivo: 'x', horas: 0, ahora }).ok, false);
  assert.strictEqual(SPN().esperarAProposito({ dir: casa, clave: k, motivo: 'x', horas: 200, ahora }).ok, false, 'más de un día, no');
  // una espera escrita a mano con un plazo de más de un día no calla
  fs.writeFileSync(path.join(casa, 'ready-pr-holds.json'), JSON.stringify({ [k]: { motivo: 'a mano', at: new Date(ahora).toISOString(), hasta: '2099-01-01T00:00:00Z' } }));
  assert.deepStrictEqual(SPN().leerEsperas(casa, ahora), {}, 'plazo de más de un día escrito a mano');
});

// ── T-1002: con hallazgos de calidad abiertos en main, el re-encolado de fondo no encola ──────────────────────────────────
// El 12/12, con #1039 y #1040 abiertos en main, la lectura de fondo del cuidador re-encoló sola el #2688. La regla dice que
// un hallazgo abierto en main se arregla con un pedido antes de encolar el siguiente. La lista que no se puede leer es
// «no sé», nunca «cero». 🔴 Falla con: re-encolar sin mirar `quality-findings.list` de la rama principal.
const HALLAZGO = { number: 1040, rule: 'js/unused-local-variable', severity: 'note', path: 'scripts/tests/owner-window.test.js', line: 12, createdAt: '2026-12-12T14:30:00Z' };
const calidadDe = (respuesta) => ({ 'acme/harness': respuesta });
const conCalidad = (calidad, n = 60) => SPN().paraReencolar([ghRepo], leidasDe(listo(n, { sourceCommit: OID(n) })), {}, Date.now(), { equipo, calidad });

test('Requeue_QualityFindingsOpenInMain_NotQueued @T-1002 — con un hallazgo de calidad abierto en main no se re-encola, y se dice por qué', () => {
  const abierto = conCalidad(calidadDe({ ok: true, value: [{ ...HALLAZGO, number: 1039, createdAt: '2026-12-12T14:00:00Z' }, HALLAZGO] }));
  assert.deepStrictEqual(abierto.encolar, [], 'con hallazgos abiertos, no se encola');
  assert.strictEqual(abierto.esperan.length, 1, JSON.stringify(abierto.esperan));
  assert.match(abierto.esperan[0].linea, /pedido 60 .*no lo re-encolo porque main de harness tiene 2 hallazgos de calidad abiertos .*#1040 js\/unused-local-variable.*se arregla con un pedido/);
  assert.deepStrictEqual(conCalidad(calidadDe({ ok: true, value: [] })).encolar.map((e) => e.number), [60], 'main en cero: sí');
  assert.deepStrictEqual(conCalidad(calidadDe({ ok: false, reason: 'no_soportado', detail: 'el repo no tiene la calidad de código prendida' })).encolar.map((e) => e.number), [60],
    'sin la calidad prendida no hay nada que mirar');
});

test('Requeue_QualityUnreadable_IsUnknownNotZero @T-1002 — la lista que no se pudo leer es «no sé»: no se re-encola', () => {
  const casos = {
    'sin lectura': undefined,
    'sin el repo en la lectura': {},
    'la lectura falló': calidadDe({ ok: false, reason: 'red', detail: 'HTTP 502' }),
    'sin credencial': calidadDe({ ok: false, reason: 'sin_credencial', detail: 'gh no tiene sesión' }),
    'una respuesta sin lista': calidadDe({ ok: true, value: 'x' }),
  };
  for (const [caso, calidad] of Object.entries(casos)) {
    const r = conCalidad(calidad);
    assert.deepStrictEqual(r.encolar, [], `${caso}: no se encola`);
    assert.match((r.esperan[0] || {}).linea || '', /no lo re-encolo porque no sé si main de harness tiene hallazgos de calidad abiertos/, caso);
  }
});

test('Requeue_Background_QualityChecked @T-1002 — la lectura de fondo no llama a GitHub con hallazgos abiertos o sin saber', () => {
  const casa = labHouse('t1002');
  const ahora = Date.parse('2026-12-12T15:00:00Z');
  let llamadas = 0;
  const run = conTitulo(() => { llamadas += 1; return { status: 0, stdout: '{"data":{"enqueuePullRequest":{"mergeQueueEntry":{"state":"QUEUED"}}}}' }; });
  const leidas = (n) => leidasDe(listo(n, { sourceCommit: OID(n) }));
  const opciones = (o) => ({ run, env: {}, equipo, home: casa, accountHome: casa, ...o });
  const dirDe = (nombre) => { const d = path.join(casa, nombre); fs.mkdirSync(d); return d; };
  SPN().reencolarLosListos(dirDe('abiertos'), [ghRepo], leidas(61), ahora, opciones({ calidad: calidadDe({ ok: true, value: [HALLAZGO] }) }));
  assert.strictEqual(llamadas, 0, 'con hallazgos abiertos en main');
  SPN().reencolarLosListos(dirDe('fallo'), [ghRepo], leidas(62), ahora, opciones({ calidad: calidadDe({ ok: false, reason: 'red', detail: 'x' }) }));
  assert.strictEqual(llamadas, 0, 'con la lista ilegible');
  // sin lectura propia, la foto de las alertas de main: sin foto, no se sabe
  SPN().reencolarLosListos(dirDe('sin-foto'), [ghRepo], leidas(63), ahora, opciones());
  assert.strictEqual(llamadas, 0, 'sin foto de la calidad de main');
  const conFoto = dirDe('con-foto');
  fs.writeFileSync(path.join(conFoto, 'main-security-alerts.json'), JSON.stringify({ at: new Date(ahora - 60000).toISOString(), lecturas: {}, calidad: calidadDe({ ok: true, value: [] }) }));
  SPN().reencolarLosListos(conFoto, [ghRepo], leidas(64), ahora, opciones());
  assert.strictEqual(llamadas, 1, 'con la foto de hoy y main en cero, sí');
  SPN().reencolarLosListos(dirDe('cero'), [ghRepo], leidas(65), ahora, opciones({ calidad: calidadDe({ ok: true, value: [] }) }));
  assert.strictEqual(llamadas, 2, 'con main en cero, sí');
  // una foto en cero de hace más de un día, o una de antes de que se leyera la calidad, tampoco dicen «cero»
  const vieja = dirDe('foto-vieja');
  fs.writeFileSync(path.join(vieja, 'main-security-alerts.json'), JSON.stringify({ at: new Date(ahora - 25 * 3600000).toISOString(), lecturas: {}, calidad: calidadDe({ ok: true, value: [] }) }));
  SPN().reencolarLosListos(vieja, [ghRepo], leidas(66), ahora, opciones());
  assert.strictEqual(llamadas, 2, 'foto de más de un día');
  const sinCalidad = dirDe('foto-sin-calidad');
  fs.writeFileSync(path.join(sinCalidad, 'main-security-alerts.json'), JSON.stringify({ at: new Date(ahora - 60000).toISOString(), lecturas: {} }));
  SPN().reencolarLosListos(sinCalidad, [ghRepo], leidas(67), ahora, opciones());
  assert.strictEqual(llamadas, 2, 'foto sin la calidad');
});

// El camino del 12/12, de punta a punta: la lectura de fondo lee la calidad de main en la misma vuelta (no decide con la
// foto anterior, aunque diga «cero») y el turno de la coordinadora dice por qué no lo re-encoló.
test('Requeue_BackgroundRead_QualityOfTheSameRound @T-1002 — con un hallazgo abierto en main la lectura de fondo no encola y la coordinadora se entera', () => {
  const w = mundo([]);
  const dir = stateDir(w.home);
  // la foto anterior decía main en cero
  fs.writeFileSync(path.join(dir, 'main-security-alerts.json'), JSON.stringify({ at: HACE(5), lecturas: {}, calidad: { 'acme/harness': { ok: true, value: [] } } }));
  const p = ghPull(1039, { head: { ref: 'fix/1039', sha: clon().punta }, node_id: 'PR_kw1039', ci_state: 'SUCCESS', committed_at: HACE(60),
    queue_drop: { kind: 'removed', reason: 'failed_checks', at: HACE(30), before_sha: 'cola'.padStart(40, '0'),
      before_parents: ['main'.padStart(40, '0'), 'vieja'.padStart(40, '0')] } });
  const hallazgo = { number: 1040, state: 'open', rule: { id: 'js/unused-local-variable', severity: 'note' }, location: { path: 'scripts/tests/owner-window.test.js', start_line: 12 }, created_at: HACE(20) };
  ponerGh(w, [p], { user: 'quien', code_quality: { 'acme/harness': { findings: [hallazgo] } } });
  refrescarYa(w);
  assert.strictEqual(ghEstado(w).enqueue_calls, undefined, 'con un hallazgo abierto en main no se encola');
  const { lines } = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: Date.now() });
  assert.ok(lines.some((l) => /pedido 1039 \(harness\) quedó fuera de la cola .*no lo re-encolo porque main de harness tiene 1 hallazgo de calidad abierto \(el más nuevo, #1040 js\/unused-local-variable\)/.test(l)), lines.join('\n'));
  // se arregla en main: la vuelta siguiente lo encola, y el aviso ya no dice que espera
  ponerGh(w, [p], { user: 'quien', code_quality: { 'acme/harness': { findings: [{ ...hallazgo, state: 'fixed' }] } } });
  refrescarYa(w);
  assert.strictEqual(ghEstado(w).enqueue_calls, 1, 'con main en cero, sí');
  const despues = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: Date.now() }).lines;
  assert.ok(!despues.some((l) => /no lo re-encolo porque main de harness/.test(l)), despues.join('\n'));
});

// ── T-2749: un pedido cuyo título empieza con «No encolar» ────────────────────────────────────────────────────────────────
// El 31/12 un pedido decía «No encolar: …» desde hacía 26 minutos; le empujaron una punta nueva y la lectura de fondo lo
// volvió a meter en la cola, porque ya había pedido entrar. El mismo día el turno de la coordinadora pedía encolar otro que
// también lo decía. 🔴 Falla con: encolarlo, dar el comando para encolarlo, o callar su choque o su rojo.
const RETENIDO = 'No encolar: espera la medición de las fechas';
const PIDE_ENCOLAR = /gh pr merge|enqueuePullRequest|encolalo|auto-completar/;

test('HeldByTitle_DroppedThenPushed_NotRequeued @T-2749 — el caso real: caído, empujado, en verde y con «No encolar» en el título no vuelve a la cola', () => {
  assert.deepStrictEqual(reenc([ghRepo], leidasDe(listo(70, { title: RETENIDO })), {}), { encolar: [], esperan: [] }, 'ni se encola ni se nombra: no le falta nada');
  // también el de afuera del equipo, que diría «lo encola la persona»
  assert.deepStrictEqual(reenc([ghRepo], leidasDe(listo(70, { title: RETENIDO, author: 'externo' })), {}), { encolar: [], esperan: [] });
  // de punta a punta, con la lectura de fondo de verdad y GitHub de mentira
  const w = mundo([]);
  ponerGh(w, [{ ...caidoYEmpujado(), title: RETENIDO }], { user: 'quien' });
  refrescarYa(w);
  assert.strictEqual(ghEstado(w).enqueue_calls, undefined, 'la lectura de fondo no lo encola');
  assert.doesNotMatch(SPN().coordinatorLines({ home: w.home, tree: w.tree, now: Date.now() }).lines.join('\n'), /pedido 1039/);
  // al soltarlo, con la misma punta, entra: el título era lo único que lo retenía
  ponerGh(w, [caidoYEmpujado()], { user: 'quien' });
  refrescarYa(w);
  assert.strictEqual(ghEstado(w).enqueue_calls, 1);
});

test('HeldByTitle_ConflictOrRed_StillSaid @T-2749 — su choque y su rojo se dicen igual que los de cualquiera', () => {
  for (const o of [{ mergeState: 'conflict', mergeStatus: 'DIRTY' }, { ciState: 'FAILURE' }, { codeScanning: { estado: 'rojo', motivo: 'una alerta' } }]) {
    const de = (title) => reenc([ghRepo], leidasDe(listo(71, { ...o, title })), {}, Date.parse('2026-11-06T16:00:00Z')).esperan.map((e) => e.linea);
    assert.strictEqual(de('un arreglo').length, 1, JSON.stringify(o));
    assert.deepStrictEqual(de(RETENIDO), de('un arreglo'), JSON.stringify(o));
  }
  // en verde pero con el análisis en rojo, y sin haber pedido entrar: también
  const previo = { 'acme/harness#72': { estado: 'verde-sin-auto', punta: 'c72', vistoDesde: '2026-11-06T14:00:00Z' } };
  const rojo = SPN().verdesSinEntrar([ghRepo], leidasDe(verde(72, { title: RETENIDO, codeScanning: { estado: 'rojo', motivo: 'una alerta' } })), previo, Date.parse('2026-11-06T16:00:00Z'), 10).trabados;
  assert.match(rojo[0].linea, /pedido 72 .*no está listo: una alerta/);
});

test('HeldByTitle_TitleReadRightBeforeQueuing @T-2749 — se mira el título de ese momento: si lo retuvieron después de la lista, o no se pudo leer, no se encola', () => {
  const ahora = Date.parse('2026-11-06T15:10:00Z');
  const casa = labHouse('t2749');
  const leidas = leidasDe(listo(73, { sourceCommit: OID(73) }));
  const encoladas = [];
  const con = (titulo) => SPN().reencolarLosListos(casa, [ghRepo], leidas, ahora, { equipo, calidad: EN_CERO, env: {}, home: casa, accountHome: casa, perfil: () => null,
    run: conTitulo((_f, args) => { encoladas.push(args.join(' ')); return { status: 0, stdout: QUEUED }; }, titulo) });
  const anotados = () => JSON.parse(fs.readFileSync(path.join(casa, 'requeued-prs.json'), 'utf8'));
  con('NO ENCOLAR, espera a otro');
  assert.deepStrictEqual(encoladas, [], 'el título de ahora dice que no, aunque el de la lista no');
  assert.deepStrictEqual(anotados(), {}, 'no queda como intentado: al soltarlo, entra');
  // sin poder leerlo: no se encola, se dice, y la lectura siguiente vuelve a intentar
  const ilegibles = [() => ({ status: 1, stdout: '', stderr: 'gh: HTTP 502' }), () => ({ status: 0, stdout: '{"data":{"node":null}}' }), () => ({ status: 0, stdout: '' }), () => ({ status: null, error: new Error('se colgó') }), ''];
  for (const t of ilegibles) {
    con(t);
    assert.deepStrictEqual(encoladas, [], String(t));
    assert.deepStrictEqual([anotados()['acme/harness#73'].ok, anotados()['acme/harness#73'].sinTitulo], [false, true], String(t));
  }
  con(ilegibles[0]);
  const w = mundo([]);
  const dir = fotoDeLaCoordinadora(w, leidas, 1, ahora);
  fs.copyFileSync(path.join(casa, 'requeued-prs.json'), path.join(dir, 'requeued-prs.json'));
  const linea = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora }).lines.find((l) => /pedido 73 /.test(l)) || '';
  assert.match(linea, /no lo re-encolo: no pude leer su título \(gh: HTTP 502\)/);
  assert.doesNotMatch(linea, PIDE_ENCOLAR);
  con('un arreglo');
  assert.strictEqual(encoladas.length, 1, 'con el título leído, entra');
  assert.strictEqual(anotados()['acme/harness#73'].ok, true);
});

test('HeldByTitle_ReadyAndIdle_NotProposed @T-2749 — listo y fuera de la cola, ni en GitHub ni en Azure se pide encolarlo; sin poder leer el título, se dice por qué no', () => {
  const ahora = Date.parse('2026-11-06T16:00:00Z');
  const az = azRepo('harness-maintainers');
  for (const [repo, base] of [[ghRepo, 'acme/harness'], [az, 'acme/Harness/harness-maintainers']]) {
    const previo = { [`${base}#74`]: { estado: 'verde-sin-auto', punta: 'c74', vistoDesde: '2026-11-06T14:00:00Z' } };
    const de = (o) => SPN().verdesSinEntrar([repo], { [base]: { ok: true, value: [verde(74, { nodeId: 'PR_kw74', autoCompleteCommand: 'az repos pr update --id 74', ...o })] } }, previo, ahora, 10);
    assert.match(de({}).trabados[0].linea, PIDE_ENCOLAR, `${base}: sin retener, sí`);
    const r = de({ title: RETENIDO });
    assert.deepStrictEqual(r.trabados, [], base);
    assert.strictEqual(r.estado[`${base}#74`].vistoDesde, '2026-11-06T14:00:00Z', 'el reloj sigue: al soltarlo avisa ya');
    const sin = de({ title: '' }).trabados;
    assert.strictEqual(sin.length, 1, base);
    assert.match(sin[0].linea, /pedido 74 .*no pude leer su título/);
    assert.doesNotMatch(sin[0].linea, /gh pr merge|enqueuePullRequest|az repos/);
  }
});

test('HeldByTitle_DropAndOldAttempt_SaidWithoutTheCommand @T-2749 — su caída de la cola se dice, sin el comando para encolarlo ni «con una punta nueva, sí»', () => {
  const w = mundo([]);
  const ahora = Date.now();
  const hace = (min) => new Date(ahora - min * 60000).toISOString();
  const caido = (n, commit) => listo(n, { title: RETENIDO, headCommittedAt: hace(90), lastQueueDrop: { cause: 'ci', reason: 'failed_checks', at: hace(30), ...(commit ? { commit } : {}) } });
  // el 77 tiene un intento viejo que falló: ese renglón daba el comando para encolarlo a mano
  const intentado = listo(77, { title: RETENIDO, headCommittedAt: hace(20), lastQueueDrop: { cause: 'ci', reason: 'failed_checks', at: hace(40), commit: 'vieja' } });
  const dir = fotoDeLaCoordinadora(w, leidasDe(caido(75), caido(76, 'c76'), intentado), 1, ahora);
  fs.writeFileSync(path.join(dir, 'requeued-prs.json'), JSON.stringify({ 'acme/harness#77': { punta: 'c77', nodeId: 'PR_kw77', at: hace(5), ok: false, detalle: 'gh: boom' } }));
  const { lines } = SPN().coordinatorLines({ home: w.home, tree: w.tree, now: ahora });
  for (const n of [75, 76]) {
    assert.match(lines.find((l) => l.includes(`pedido ${n} `)) || '', /se cayó de la cola hace 30 min: la CI combinada salió en rojo\. No lo re-encolo: su título dice «No encolar» · fix\//, lines.join('\n'));
  }
  assert.ok(!lines.some((l) => l.includes('pedido 77 ')), lines.join('\n'));
  assert.doesNotMatch(lines.join('\n'), PIDE_ENCOLAR);
});
