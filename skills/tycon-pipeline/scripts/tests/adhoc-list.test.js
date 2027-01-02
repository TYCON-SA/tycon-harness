#!/usr/bin/env node
'use strict';
/**
 * adhoc-list.test.js — la lista de archivos del camino corto.
 *
 *   T27 la lista se guarda normalizada y la firma la muestra
 *   T28 una lista inválida se niega antes de pedir la firma; más código que el tope es pasar el tope
 *   T28d pasar el tope por delegación se niega antes de firmar: el renglón de la lista no se cierra (T-1347)
 *   T28f al cupo cuentan sólo los archivos de implementación, al firmar y al repetir el pedido (T-1946)
 *   T29 el motivo con un salto de línea se niega antes de pedir nada
 *   T30 un motivo con varios temas no lo abre la coordinadora ni una pestaña sin permisos
 *   T31 un motivo vago, tampoco
 *   T32 editar fuera de la lista frena, por la herramienta y por la consola; dentro, pasa
 *   T33 la comparación es por la ruta real
 *   T34 la prueba del archivo pasa sin nombrarla
 *   T35 ampliar la lista vuelve a pedir el sí y, por delegación, contiene la anterior
 *   T36 fuera de un repo, la carpeta personal y la evidencia
 *   T37 un solo carril delegado por repo
 *   T38 al guardar, un archivo fuera de la lista frena y se nombra
 *   T49 el portón de carril es de lo sensible
 *   T50 un commit delegado con algo sensible frena al guardar
 *   T51 la entrada que sale con cambios frena al guardar
 *   T52 el carril viejo sin lista sigue con el tope hasta su próximo set; con el portón apagado
 *   T57 abrir trae la base de cada repo de la lista; sin red abre con «sin traer»; agrandar no la cambia
 *   T65 el laboratorio de un cazador del pase pasa la lista; una carpeta con su nombre y sin su marca, no
 *   T66 un repo de verdad con la marca escrita no pasa por laboratorio: fuera de la raíz de laboratorios, una copia
 *       enlazada (worktree) o un repo/ que es un enlace
 *
 * stable-data: crea repos de git en carpetas temporales con commits propios; nunca toca el repo real.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/adhoc-list.test.js (todo). El portón y el nocturno
 * corren sus partes, adhoc-list.p<k>.test.js (cuáles pruebas, lo dice suite-parts.json de esta carpeta).
 */

const test = require('./lib/suite-parts.js').test;
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const MARKER = path.join(SCRIPTS, 'marker.js');
const io = require(path.join(SCRIPTS, 'lib', 'story-gate-io.js'));
const saveBrake = require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));
const { conVentana } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'window-passed.js'));
// el cambio de casa de las pruebas; adentro de las comillas de NODE_OPTIONS la ruta va con `/`
const ACCOUNT_HOME_STUB = path.join(__dirname, 'lib', 'account-home-stub.js').replace(/\\/g, '/');
// los frenos nombran la ruta entera, en Windows con `\`: se busca en cualquiera de sus formas. En un comando va como la
// lee bash
const { hasPath } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'path-forms.js'));
const { sh } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'shell-path.js'));

const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commitear = (dir, msg = 'x') => git(dir, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', msg);
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const lista = () => require(path.join(SCRIPTS, 'lib', 'adhoc-list.js'));

function repo(raiz, nombre) {
  const origen = path.join(raiz, `${nombre}-origen.git`);
  const dir = path.join(raiz, nombre);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen]);
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  git(dir, 'remote', 'add', 'origin', origen);
  fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  git(dir, 'add', '.');
  commitear(dir, 'base');
  git(dir, 'push', '-q', 'origin', 'main');
  return dir;
}
function escribir(dir, rel, txt = 'x\n') {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), txt);
  return path.join(dir, rel);
}
const estado = (h) => path.join(h, '.claude', '.tycon-pipeline');
function conCarril(home, sid, extra = {}) {
  const state = estado(home);
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const ts = new Date().toISOString();
  const a = { reason: 'arreglo del combo de clientes', maxFiles: 5, files: [], declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio', ...extra };
  fs.writeFileSync(path.join(state, 'adhoc', `${sid}.json`), JSON.stringify(a));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid })}\n`);
  return state;
}
const leerCarril = (h, sid) => JSON.parse(fs.readFileSync(path.join(estado(h), 'adhoc', `${sid}.json`), 'utf8'));
/** El último renglón de apertura o cambio del carril en adhoc.log. */
const ultimoLog = (h) => fs.readFileSync(path.join(estado(h), 'adhoc.log'), 'utf8').split('\n').filter(Boolean)
  .map((l) => { try { return JSON.parse(l); } catch { return {}; } }).filter((o) => /^ADHOC_(SET|UPDATE)$/.test(o.kind)).pop() || {};
// la delegación de estas pruebas es la de un perfil que nombra `adhoc-lane`: la de fábrica abre sólo el de riesgo bajo
// (T-1026). El guion la lee del perfil de su arnés, así que la delegada corre desde una copia con ese perfil
let copiaConPerfil = null;
function markerDelegado() {
  if (!copiaConPerfil) {
    copiaConPerfil = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'harness-copy.js')).harnessCopy();
    fs.writeFileSync(path.join(copiaConPerfil, 'team-profile.json'), JSON.stringify({ approvals: { delegated_signing: ['adhoc-lane'] } }, null, 2));
  }
  return path.join(copiaConPerfil, 'skills', 'tycon-pipeline', 'scripts', 'marker.js');
}
// y la de fábrica, desde otra copia sin perfil: este árbol puede traer el de una organización (el árbol armado del repo
// privado lo trae) que nombra `adhoc-lane`, y entonces lo que correría no es la regla de fábrica
let copiaSinPerfil = null;
function markerDeFabrica() {
  if (!copiaSinPerfil) copiaSinPerfil = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'harness-copy.js')).makeCopy();
  return path.join(copiaSinPerfil, 'skills', 'tycon-pipeline', 'scripts', 'marker.js');
}
let emptyRoot = null;
const emptyReposRoot = () => emptyRoot || (emptyRoot = tmp('sin-repos-'));
// la cuenta que lee el guion, vacía: ahí la persona está. Sin ella, y sin las NODE_OPTIONS de la suite, leería la de la
// máquina: con su marca de «la persona no está» puesta, el modo de trabajo se decide solo y estos casos dan rojo (T-2742)
let emptyAccount = null;
function conCuentaVacia(env) {
  if (!emptyAccount) {
    emptyAccount = tmp('cuenta-');
    process.on('exit', () => fs.rmSync(emptyAccount, { recursive: true, force: true }));
  }
  return { ...env, TYCON_TEST_ACCOUNT_HOME: emptyAccount, NODE_OPTIONS: `--require "${ACCOUNT_HOME_STUB}"` };
}
function marker(h, sid, args, { cwd, ventana, delegadaPor, via, deFabrica = false } = {}) {
  // la raíz de los repos, una carpeta vacía salvo que el caso ponga la suya: los repos de la máquina no cuentan acá
  const env = conCuentaVacia({ ...process.env, HOME: h, USERPROFILE: h, CLAUDE_CODE_SESSION_ID: sid, TYCON_REPOS_ROOT: process.env.TYCON_REPOS_ROOT || emptyReposRoot() });
  const e = ventana || delegadaPor || via ? conVentana(env, delegadaPor ? { delegadaPor } : via ? { via } : {}) : env;
  const guion = !delegadaPor ? MARKER : deFabrica ? markerDeFabrica() : markerDelegado();
  return spawnSync(process.execPath, [guion, ...args], { cwd, encoding: 'utf8', env: e });
}
const pedido = (o) => JSON.stringify({ reason: 'arreglo del combo de clientes', datos: 'sin-cambio', ...o });
const ev = (state, sid, file, cwd) => io.evaluate({ filePath: file, sessionId: sid, cwd, via: 'Edit', stateDir: state, installedRoots: [] });
const porConsola = (state, sid, cwd, command) => bash.handle({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: sid, cwd,
  tool_input: { command } }, { stateDir: state, installedRoots: [] });
const guardar = (dir, sid, home, command = 'git commit -m x') => saveBrake.decidir({ command, cwd: dir, sid, home });

// ── la biblioteca ───────────────────────────────────────────────────────────────────────────────

test('T27 Lista_SeGuardaYSeMuestra — @story-8.174 @ac-25', () => {
  const raiz = tmp('t27-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  const r = marker(h, 's27', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js', './src/b.ts', 'docs/x.md', 'src/a.js'] })], { cwd: dir, ventana: true });
  assert.equal(r.status, 0, r.stderr);
  const a = leerCarril(h, 's27');
  assert.deepStrictEqual(a.allowedFiles, [path.join(dir, 'docs/x.md'), path.join(dir, 'src/a.js'), path.join(dir, 'src/b.ts')]);
  // el resumen de la firma dice cuántos y los primeros; la lista entera sale antes en la terminal y queda en el registro
  assert.match(r.stderr, /3 archivos/);
  assert.match(r.stderr, /src\/a\.js/);
  const log = fs.readFileSync(path.join(estado(h), 'adhoc.log'), 'utf8');
  assert.match(log, /"allowedFiles":\[/);
  // con banderas, en la terminal de la persona: --file repetida
  const { pedidoPorBanderas } = require(path.join(SCRIPTS, 'lib', 'adhoc-screen.js'));
  const p = pedidoPorBanderas(['--reason', 'arreglo del combo de clientes', '--data', 'sin-cambio', '--file', 'src/a.js', '--file', 'src/b.ts', '--terminal']);
  assert.deepStrictEqual(p.payload.allowedFiles, ['src/a.js', 'src/b.ts']);
  assert.match(pedidoPorBanderas(['--reason', 'arreglo del combo', '--file', '--terminal']).problema, /--file/);
});

test('T28 Lista_Invalida_SeNiega — @story-8.174 @ac-25 @ac-26 @ac-27', () => {
  const raiz = tmp('t28-');
  const dir = repo(raiz, 'producto');
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  const malas = [
    [undefined, /lista/], [[], /lista/], [['src/*.js'], /comod/], [['src'], /carpeta/], [['src/'], /carpeta/],
    [['../otro/x.js'], /\.\./], [[path.join(dir, 'src/a.js')], /absoluta/],
    [['src/a.js', 'src/b.js', 'src/c.js'], /c[oó]digo/, 2],
  ];
  for (const [allowedFiles, re, maxFiles] of malas) {
    for (const quien of [{ ventana: true }, { delegadaPor: 'coord' }]) {
      const h = tmp('home-');
      const r = marker(h, 's28', ['adhoc', 'set', pedido({ allowedFiles, ...(maxFiles ? { maxFiles } : {}) })], { cwd: dir, ...quien });
      assert.notEqual(r.status, 0, `${JSON.stringify(allowedFiles)} pasó`);
      assert.match(r.stderr, re, JSON.stringify(allowedFiles));
      // antes de pedir la firma: no dice que la persona no lo aprobó
      assert.doesNotMatch(r.stderr, /no lo aprob/);
      assert.ok(!fs.existsSync(path.join(estado(h), 'adhoc', 's28.json')));
    }
  }
  // una lista válida con más código que el tope de la organización pide pasar el tope (8.181), también sin maxFiles
  const firmas = require(path.join(RAIZ, 'scripts', 'lib', 'signatures.js'));
  const nueve = Array.from({ length: 9 }, (_, i) => `src/f${i}.js`);
  assert.equal(firmas.firmaDelPedidoAdhoc([pedido({ allowedFiles: nueve })], 8, { esCodigo: lista().esCodigoRel }), firmas.SOBRE_CUPO);
  assert.equal(firmas.firmaDelPedidoAdhoc([pedido({ allowedFiles: nueve.slice(0, 8) })], 8, { esCodigo: lista().esCodigoRel }), 'adhoc-lane');
  assert.equal(firmas.firmaDelPedidoAdhoc(['--reason', 'x', ...nueve.flatMap((f) => ['--file', f])], 8, { esCodigo: lista().esCodigoRel }), firmas.SOBRE_CUPO);
  // firmado por la persona, el carril queda con el cupo de la lista y la marca, y la conserva en el set siguiente
  const h = tmp('home-');
  const ok = marker(h, 's28c', ['adhoc', 'set', pedido({ allowedFiles: nueve })], { cwd: dir, ventana: true });
  if (ok.status === 0) {
    const a = leerCarril(h, 's28c');
    assert.equal(a.maxFiles, 9);
    assert.equal(a.sobreCupo, true);
  }
  // sobre cupo con el motivo en dos renglones se niega antes del cuadro
  const ow = require(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'));
  assert.ok(ow.CHEQUEO_ANTES_DEL_CUADRO.has(firmas.SOBRE_CUPO));
});

test('T28d SobreCupo_PorDelegacion_NoFirmaNiCierraElRenglon — T-1347: el control del tope corre antes de la firma', () => {
  // pasar el tope lo elige sólo el click de la persona. Antes, la delegación firmaba (cerraba el renglón de la lista de
  // firmas) y recién después el guion lo negaba: el renglón desaparecía sin decisión. Ahora se niega antes de firmar
  const raiz = tmp('t28d-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  const nueve = Array.from({ length: 9 }, (_, i) => `src/f${i}.js`);
  const r = marker(h, 's28d', ['adhoc', 'set', pedido({ allowedFiles: nueve })], { cwd: dir, delegadaPor: 'coord' });
  assert.notEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /pasar el tope lo aprueba el click de la persona/);
  assert.ok(!fs.existsSync(path.join(estado(h), 'adhoc', 's28d.json')));
  const firmado = (casa) => require('../../../../scripts/lib/signature-log.js').firmas(estado(casa)).firmas.map((f) => f.renglon.name);
  assert.deepStrictEqual(firmado(h), [], 'la delegación no firma lo que el guion niega después');
  // con «hecho y avisado» (pestaña sin permisos), tampoco
  const h2 = tmp('home-');
  const av = marker(h2, 's28e', ['adhoc', 'set', pedido({ allowedFiles: nueve })], { cwd: dir, via: 'avisado' });
  assert.notEqual(av.status, 0, av.stderr);
  assert.deepStrictEqual(firmado(h2), []);
});

// la copia del arnés con las dos mitades de T-1946: el perfil nombra pasar el tope, y team-repos.json, los repos del arnés
let copiaConLasDosMitades = null;
function markerConLasDosMitades() {
  if (!copiaConLasDosMitades) {
    copiaConLasDosMitades = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'harness-copy.js')).harnessCopy();
    fs.writeFileSync(path.join(copiaConLasDosMitades, 'team-profile.json'), JSON.stringify({ approvals: { delegated_signing: ['adhoc-lane', 'adhoc-lane:sobre-cupo'] } }, null, 2));
    const ref = (r) => ({ platform: 'github', org: 'acme', repo: r });
    fs.writeFileSync(path.join(copiaConLasDosMitades, 'team-repos.json'), JSON.stringify({ version: 1, public: ref('tycon-harness'), profile: ref('harness-team-profile'),
      operations: ref('harness-team-operations'), maintainers: ref('harness-maintainers') }, null, 2));
  }
  return path.join(copiaConLasDosMitades, 'skills', 'tycon-pipeline', 'scripts', 'marker.js');
}

test('T28e SobreCupo_PorDelegacion_EnUnRepoDelArnes_LoAbreLaCoordinadora — T-1946, decisión 35 del dueño', () => {
  const raiz = tmp('t28e-');
  const nueve = Array.from({ length: 9 }, (_, i) => `src/f${i}.js`);
  // el origin, con la dirección de la organización; sin red: el fetch de la base falla enseguida y queda sin traer
  const conOrigen = (nombre) => { const dir = repo(raiz, nombre); git(dir, 'remote', 'set-url', 'origin', `https://github.com/acme/${nombre}.git`); return dir; };
  const correr = (h, sid, dir, allowedFiles = nueve) => {
    const env = conCuentaVacia({ ...process.env, HOME: h, USERPROFILE: h, CLAUDE_CODE_SESSION_ID: sid, TYCON_REPOS_ROOT: emptyReposRoot(), GIT_ALLOW_PROTOCOL: 'file' });
    return spawnSync(process.execPath, [markerConLasDosMitades(), 'adhoc', 'set', pedido({ allowedFiles })], { cwd: dir, encoding: 'utf8', env: conVentana(env, { delegadaPor: 'coord' }) });
  };
  // en un repo del arnés, con el perfil que la nombra: la coordinadora pasa el control del tope y lo abre. En vez del aviso
  // a la persona queda el renglón en adhoc.log (T-2200, decisión 99), así que sin canal en la prueba igual abre
  const arnes = conOrigen('tycon-harness');
  const h = tmp('home-');
  const r = correr(h, 's28e', arnes);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /pasar el tope|repos del arn[eé]s|sin aviso a la persona/);
  const renglones = fs.readFileSync(path.join(estado(h), 'adhoc.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepStrictEqual(renglones.filter((e) => e.kind === 'ADHOC_NOTICE_LOGGED').map((e) => e.que), ['abrio']);
  // en un producto, con el mismo perfil, la coordinadora lo intenta y se le niega por el tope, antes del aviso
  const producto = conOrigen('producto');
  const h2 = tmp('home-');
  const p = correr(h2, 's28p', producto);
  assert.notEqual(p.status, 0, p.stderr);
  assert.match(p.stderr, /repos del arn[eé]s/);
  assert.doesNotMatch(p.stderr, /sin aviso a la persona/, 'se niega antes del aviso');
  assert.ok(!fs.existsSync(path.join(estado(h2), 'adhoc', 's28p.json')));
  // con un archivo de riesgo alto en la lista, en el repo del arnés lo abre también la coordinadora (decisión 98, T-2195),
  // y el renglón de adhoc.log nombra la regla y el archivo
  for (const sensible of ['team-repos.json', 'team-profile.json']) {
    const h3 = tmp('home-');
    const s = correr(h3, 's28s', arnes, [...nueve, sensible]);
    assert.equal(s.status, 0, `${sensible}: ${s.stderr}`);
    const abrio = fs.readFileSync(path.join(estado(h3), 'adhoc.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
      .filter((e) => e.kind === 'ADHOC_NOTICE_LOGGED' && e.que === 'abrio');
    assert.equal(abrio.length, 1, sensible);
    assert.ok(abrio[0].riesgo && abrio[0].riesgo.regla && abrio[0].riesgo.archivo === sensible, `${sensible}: ${JSON.stringify(abrio[0])}`);
  }
  // en el producto, el mismo archivo de riesgo alto no lo abre la coordinadora
  const h4 = tmp('home-');
  const ps = correr(h4, 's28q', producto, [...nueve.slice(0, 3), 'team-repos.json']);
  assert.notEqual(ps.status, 0, ps.stderr);
  assert.ok(!fs.existsSync(path.join(estado(h4), 'adhoc', 's28q.json')));
});

test('T28f Cupo_LaMismaCuentaAlFirmarYAlUsar_SinPruebasNiGuias — T-1946 (caso T-1959: «1 de 13, cupo 5» y después «tope de 10»)', () => {
  // la regla escrita: al cupo cuentan sólo los archivos de implementación; las pruebas, los datos y las guías no
  const doce = Array.from({ length: 12 }, (_, i) => `/r/tests/caso${i}.test.js`);
  assert.equal(lista().problemaDeTopes(['/r/src/a.js', ...doce], 5, { esCod: (f) => f.includes('/src/') }), null);
  assert.match(String(lista().problemaDeTopes(['/r/src/a.js', '/r/src/b.js', ...doce], 1, { esCod: (f) => f.includes('/src/') })), /c[oó]digo/);
  // la firma que pide la lista (la que leen el freno, la lista de firmas y el guion) cuenta igual: 13 entradas con 1 de
  // código no pasan el tope de 8; con 9 de código, sí
  const F = require(path.join(RAIZ, 'scripts', 'lib', 'signatures.js'));
  const treceRel = ['src/a.js', ...Array.from({ length: 12 }, (_, i) => `src/a${i}.test.js`)];
  assert.equal(F.firmaDelPedidoAdhoc([pedido({ allowedFiles: treceRel })], 8, { esCodigo: lista().esCodigoRel }), 'adhoc-lane');
  assert.equal(F.firmaDelPedidoAdhoc([pedido({ allowedFiles: [...treceRel, ...Array.from({ length: 8 }, (_, i) => `src/b${i}.js`)] })], 8, { esCodigo: lista().esCodigoRel }), F.SOBRE_CUPO);
  // de punta a punta: una lista de 13 con 1 de código y cupo 5 abre, y repetir el mismo pedido no lo niega por las entradas
  const raiz = tmp('t28f-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  const trece = ['src/a.js', ...Array.from({ length: 12 }, (_, i) => `src/a${i}.test.js`)];
  const primero = marker(h, 's28f', ['adhoc', 'set', pedido({ allowedFiles: trece, maxFiles: 5 })], { cwd: dir, ventana: true });
  assert.equal(primero.status, 0, primero.stderr);
  assert.equal(leerCarril(h, 's28f').maxFiles, 5);
  const otra = marker(h, 's28f', ['adhoc', 'set', pedido({ allowedFiles: trece, maxFiles: 5 })], { cwd: dir, ventana: true });
  assert.doesNotMatch(otra.stderr, /entradas|doble del cupo/);
  assert.equal(otra.status, 0, otra.stderr);
  // y la coordinadora, por delegación, no se frena por las entradas: llega al aviso a la persona (sin canal en la prueba)
  const h2 = tmp('home-');
  const del = marker(h2, 's28g', ['adhoc', 'set', pedido({ allowedFiles: trece })], { cwd: dir, delegadaPor: 'coord' });
  assert.doesNotMatch(del.stderr, /entradas|doble del cupo/);
  assert.match(del.stderr, /sin aviso a la persona/, del.stderr);
});

test('T29 Motivo_ConSaltoDeLinea_SeNiegaAntes — @story-8.174 @ac-27', () => {
  const raiz = tmp('t29-');
  const dir = repo(raiz, 'producto');
  for (const reason of ['arreglo del combo\nde clientes', 'arreglo del combo\rde clientes']) {
    for (const quien of [{}, { ventana: true }, { delegadaPor: 'coord' }]) {
      const h = tmp('home-');
      const r = marker(h, 's29', ['adhoc', 'set', pedido({ reason, allowedFiles: ['src/a.js'] })], { cwd: dir, ...quien });
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, /una l[ií]nea|salto de l[ií]nea/);
      assert.doesNotMatch(r.stderr, /no lo aprob/);
    }
  }
  assert.ok(lista().problemaDelMotivo('arreglo\ndel combo'));
  assert.equal(lista().problemaDelMotivo('arreglo del combo'), null);
});

test('T30 Motivo_VariosTemasOVago_NoLoNiegaLaDelegacion — @T-1971 @T-2115', () => {
  const L = lista();
  // el motivo no se juzga por sus palabras: ni las funciones ni la negativa quedan
  for (const n of ['variosTemas', 'vago', 'sinUnaPersona']) assert.equal(L[n], undefined, n);
  assert.ok(!Object.prototype.hasOwnProperty.call(L.NEGATIVAS_DELEGADAS, 'motivo'));
  const dir = repo(tmp('t30-'), 'producto');
  const ow = require(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'));
  for (const reason of ['combo, login y menú', 'arreglo a; arreglo b', 'combo + login', 'ARREGLOS varios del combo', 'combo etc.']) {
    const del = marker(tmp('home-'), 's30', ['adhoc', 'set', pedido({ reason, allowedFiles: ['src/a.js'] })], { cwd: dir, delegadaPor: 'coord' });
    assert.doesNotMatch(del.stderr, /varios temas|es vago/, reason);
    const negativa = ow.pasaDelCupoDelegado(['marker.js', 'adhoc', 'set', pedido({ reason, allowedFiles: ['src/a.js'] })], 5);
    assert.doesNotMatch(String(negativa || ''), /varios temas|es vago/, reason);
  }
  // un motivo en dos renglones se sigue negando, también por delegación
  const h = tmp('home-');
  const dos = marker(h, 's30b', ['adhoc', 'set', pedido({ reason: 'arreglo del combo\nde clientes', allowedFiles: ['src/a.js'] })], { cwd: dir, delegadaPor: 'coord' });
  assert.notEqual(dos.status, 0);
  assert.ok(!fs.existsSync(path.join(estado(h), 'adhoc', 's30b.json')));
});

// ── el portón al editar ─────────────────────────────────────────────────────────────────────────

test('T32 Lista_FueraFrena_DentroPasa — @story-8.174 @ac-30', () => {
  const raiz = tmp('t32-');
  for (const nombre of ['tycon-harness', 'sin-tycon']) {
    const dir = repo(raiz, nombre);
    if (nombre === 'sin-tycon') { fs.rmSync(path.join(dir, '.tycon'), { recursive: true, force: true }); }
    const h = tmp('home-');
    const state = conCarril(h, 's32', { allowedFiles: [path.join(dir, 'src/a.js')] });
    for (const rel of ['docs/x.md', 'config.json', 'src/b.js']) {
      const r = ev(state, 's32', path.join(dir, rel), dir);
      assert.equal(r.verdict.action, 'block', `${nombre} ${rel}`);
      assert.equal(r.verdict.kind, 'adhoc-out-of-list', `${nombre} ${rel}`);
      assert.ok(hasPath(r.message, path.join(dir, 'src/a.js')), r.message);
      assert.match(r.message, /adhoc set/);
    }
    assert.notEqual(ev(state, 's32', path.join(dir, 'src/a.js'), dir).verdict.kind, 'adhoc-out-of-list');
    for (const command of ["sed -i '' 's/a/b/' docs/x.md", 'echo x | tee docs/x.md', 'echo x > docs/x.md']) {
      escribir(dir, 'docs/x.md');
      const b = porConsola(state, 's32', dir, command);
      assert.ok(b && /FUERA DE LA LISTA/.test(b.block || ''), `${command}: ${JSON.stringify(b)}`);
    }
  }
});

// El arnés se reconoce por su origen (scripts/lib/harness-repo.js): un repo con el origen de este clon es el arnés, y
// ahí el rechazo fuera de la lista conserva la delegación; en un producto habla de vos (P2v52)
// El portón busca ese criterio en el arnés que dice TYCON_GUIDES_DIR o el enlace de la casa, y lo guarda la primera vez
// que lo busca: se evalúa en un proceso aparte con la variable puesta en este clon. Sin ella, con una casa sin el arnés
// (la CI, una HOME vacía), decide el nombre de la carpeta y la prueba mide la máquina, no el portón.
test('T32b FueraDeLaLista_EnElArnes_ConservaLaDelegacion — @story-8.174 @ac-52', (t) => {
  let origen = null;
  try { origen = git(RAIZ, 'remote', 'get-url', 'origin'); } catch (_) { origen = null; }
  if (!origen) { t.skip('este clon no tiene origen: no hay con qué reconocer el arnés'); return; }
  const raiz = tmp('t32b-');
  const dir = repo(raiz, 'copia-del-arnes');
  git(dir, 'remote', 'set-url', 'origin', origen);
  const h = tmp('home-');
  const state = conCarril(h, 's32b', { allowedFiles: [path.join(dir, 'src/a.js')] });
  const pedidoEv = { filePath: path.join(dir, 'docs/x.md'), sessionId: 's32b', cwd: dir, via: 'Edit', stateDir: state, installedRoots: [] };
  const hijo = spawnSync(process.execPath, ['-e', [
    `const r = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'story-gate-io.js'))}).evaluate(${JSON.stringify(pedidoEv)});`,
    'process.stdout.write(JSON.stringify({ verdict: { kind: r.verdict.kind }, message: r.message }));',
  ].join('\n')], { encoding: 'utf8', env: { ...process.env, TYCON_GUIDES_DIR: path.resolve(RAIZ), HOME: h } });
  assert.equal(hijo.status, 0, hijo.stderr);
  const r = JSON.parse(hijo.stdout);
  assert.strictEqual(r.verdict.kind, 'adhoc-out-of-list');
  assert.match(r.message, /por delegación, la lista nueva contiene entera la firmada/, r.message);
  assert.doesNotMatch(r.message, /lo aprueba el dev, como al abrir/);
});

test('T33 Lista_PorLaRutaReal — @story-8.174 @ac-31', () => {
  const raiz = tmp('t33-');
  const dir = repo(raiz, 'producto');
  escribir(dir, 'src/a.js');
  escribir(dir, 'src/secreto.js');
  const h = tmp('home-');
  const state = conCarril(h, 's33', { allowedFiles: [path.join(dir, 'src/a.js')] });
  fs.symlinkSync(path.join(dir, 'src/secreto.js'), path.join(dir, 'src/enlace.js'));
  for (const f of [path.join(dir, 'src/../src/b.js'), path.join(dir, 'src/enlace.js'), path.join(dir, 'src/nuevo.js')]) {
    assert.equal(ev(state, 's33', f, dir).verdict.kind, 'adhoc-out-of-list', f);
  }
  // movido afuera por la consola (la puerta no lo ve): frena al guardar
  escribir(dir, 'src/a.js', 'cambio\n');
  git(dir, 'add', '.');
  commitear(dir, 'a');
  fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
  git(dir, 'mv', 'src/a.js', 'lib/a.js');
  const g = guardar(dir, 's33', h);
  assert.ok(g && g.texto && hasPath(g.texto, path.join(dir, 'lib/a.js')), JSON.stringify(g));
});

test('T34 Lista_PruebaDelArchivoPasa — @story-8.174 @ac-32', () => {
  const raiz = tmp('t34-');
  const dir = repo(raiz, 'producto');
  const otro = repo(raiz, 'otro');
  const h = tmp('home-');
  const state = conCarril(h, 's34', { allowedFiles: [path.join(dir, 'src/x.js')] });
  assert.notEqual(ev(state, 's34', path.join(dir, 'tests/x.test.js'), dir).verdict.kind, 'adhoc-out-of-list');
  assert.notEqual(ev(state, 's34', path.join(dir, 'src/__tests__/x.spec.js'), dir).verdict.kind, 'adhoc-out-of-list');
  assert.equal(ev(state, 's34', path.join(otro, 'tests/x.test.js'), otro).verdict.kind, 'adhoc-out-of-list');
  assert.equal(ev(state, 's34', path.join(dir, 'src/x.test.helper.js'), dir).verdict.kind, 'adhoc-out-of-list');
  assert.equal(ev(state, 's34', path.join(dir, 'tests/y.test.js'), dir).verdict.kind, 'adhoc-out-of-list');
});

test('T35 Lista_Ampliar_ContieneLaAnterior — @story-8.174 @ac-33', () => {
  const raiz = tmp('t35-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  assert.equal(marker(h, 's35', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js'] })], { cwd: dir, ventana: true }).status, 0);
  // más larga, sin firma: vuelve a pedir el sí
  const sin = marker(h, 's35', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js', 'src/b.js'] })], { cwd: dir });
  assert.notEqual(sin.status, 0);
  // por delegación, una lista nueva sin una entrada firmada se niega
  const sinA = marker(h, 's35', ['adhoc', 'set', pedido({ allowedFiles: ['src/b.js'] })], { cwd: dir, delegadaPor: 'coord' });
  assert.notEqual(sinA.status, 0);
  assert.match(sinA.stderr, /src\/a\.js/);
  // la que contiene la firmada no se niega por la lista: llega al aviso a la persona (sin canal en la prueba, ahí frena)
  const con = marker(h, 's35', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js', 'src/b.js'] })], { cwd: dir, delegadaPor: 'coord' });
  assert.doesNotMatch(con.stderr, /saca .*ya estaba firmada/);
  assert.match(con.stderr, /sin aviso a la persona/);
});

test('T36 Lista_FueraDeRepoHomeEvidencia — @story-8.174 @ac-34', () => {
  const raiz = tmp('t36-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  const lista1 = [path.join(dir, 'src/a.js')];
  const state = conCarril(h, 'per', { allowedFiles: lista1 });
  conCarril(h, 'del', { allowedFiles: lista1, via: 'delegacion' });
  const fuera = tmp('suelta-');
  // fuera de un repo, en una carpeta que no es temporal ni la personal: frena
  const suelta = '/opt/tycon-no-existe/x.js';
  assert.notEqual(lista().fueraDeLaLista({ lista: lista1, filePath: suelta, real: suelta, repoRoot: null, home: h, delegado: false }), null);
  // la carpeta temporal pasa
  assert.notEqual(ev(state, 'per', path.join(fuera, 'sonda.js'), fuera).verdict.kind, 'adhoc-out-of-list');
  // la evidencia y los trozos de memoria pasan sin nombrarlos; el resto de .advisors/ y .engram/ no
  for (const rel of ['.advisors/x.json', '.advisors/r/y.jsonl', '.advisors/z.md', '.engram/chunks/a.jsonl.gz', '.engram/manifest.json']) {
    assert.notEqual(ev(state, 'per', path.join(dir, rel), dir).verdict.kind, 'adhoc-out-of-list', rel);
  }
  for (const rel of ['.advisors/x.js', '.engram/config.json']) {
    assert.equal(ev(state, 'per', path.join(dir, rel), dir).verdict.kind, 'adhoc-out-of-list', rel);
  }
  // la carpeta personal: al delegado lo frena, al de una persona no
  assert.equal(lista().fueraDeLaLista({ lista: lista1, filePath: path.join(h, '.zshrc'), real: path.join(h, '.zshrc'), repoRoot: null, home: h, delegado: true }) !== null, true);
  assert.equal(lista().fueraDeLaLista({ lista: lista1, filePath: path.join(h, '.zshrc'), real: path.join(h, '.zshrc'), repoRoot: null, home: h, delegado: false }), null);
});

// 🔴 Falla con: el camino corto delegado que niega escribir en la carpeta de trabajo de la propia sesión, que vive en la
//    carpeta personal, o en una nota. Y con que, al soltarlas, se suelte algo más de la carpeta personal o un repo.
test('T36b Delegado_LaTemporalYLasNotas_Pasan — la configuración, las claves y un repo siguen frenando — @ficha-T-2584', () => {
  const raiz = tmp('t36b-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  const lista1 = [path.join(dir, 'src/a.js')];
  const fuera = (rel) => lista().fueraDeLaLista({ lista: lista1, filePath: path.join(h, rel), real: path.join(h, rel), repoRoot: null, home: h, delegado: true });
  // la tabla entera de rutas, con las de Windows, está en adhoc-list-windows.test.js (W9)
  for (const rel of ['.claude/jobs/ab12/tmp/lab/x/y.log', 'Documents/borradores/historia.md', '.claude/projects/-x/memory/nota.md', '.Trash/viejo/a.js', '.Trash']) assert.equal(fuera(rel), null, rel);
  for (const rel of ['.claude/settings.json', '.ssh/config', '.tycon/state/x.json', 'Documents/CLAUDE.local.md', 'Documents/PowerShell/profile.ps1',
    '.claude/projects/-x/memory/.oculta/a.md', '.Trash/CLAUDE.md']) assert.deepEqual(fuera(rel), { archivo: path.join(h, rel), motivo: 'carpeta personal' }, rel);
  // un repo es un repo donde esté, también sus notas y sus ganchos
  for (const d of ['.claude/jobs/ab12/tmp', 'Documents']) {
    fs.mkdirSync(path.join(h, d), { recursive: true });
    repo(path.join(h, d), 'clon');
    for (const rel of ['src/x.js', 'README.md', 'nueva/nota.md', '.git/hooks/pre-commit']) assert.ok(fuera(path.join(d, 'clon', rel)), `${d}/clon/${rel}`);
  }
  // la carpeta de trabajo de esta sesión, aunque viva en otro lugar de la personal: sólo su `tmp`
  const antes = process.env.CLAUDE_JOB_DIR;
  process.env.CLAUDE_JOB_DIR = path.join(h, 'trabajos', 'ab12');
  try {
    assert.equal(fuera('trabajos/ab12/tmp/medir.js'), null);
    for (const rel of ['trabajos/ab12/state.json', 'trabajos/otra/tmp/medir.js']) assert.equal(fuera(rel).motivo, 'carpeta personal', rel);
  } finally { if (antes === undefined) delete process.env.CLAUDE_JOB_DIR; else process.env.CLAUDE_JOB_DIR = antes; }
  // una copia de trabajo que perdió su repo: git no la reconoce, y su `.git` está
  fs.mkdirSync(path.join(h, 'Documents', 'rota'));
  fs.writeFileSync(path.join(h, 'Documents', 'rota', '.git'), `gitdir: ${path.join(h, 'no-existe')}\n`);
  assert.equal(fuera('Documents/rota/nota.md').motivo, 'carpeta personal', 'copia rota');
  // un enlace que lleva a otro lado vale por adonde lleva, aunque eso todavía no exista: la ruta real la da realPath
  if (process.platform !== 'win32') {
    const { realPath } = require('../lib/installed-tree.js');
    const porEnlace = (rel) => lista().fueraDeLaLista({ lista: lista1, filePath: path.join(h, rel), real: realPath(path.join(h, rel)), repoRoot: null, home: h, delegado: true });
    fs.mkdirSync(path.join(h, '.ssh'));
    for (const d of ['.claude/jobs/ab12/tmp', 'Documents', '.Trash', '.claude/projects/-x/memory']) {
      fs.mkdirSync(path.join(h, d), { recursive: true });
      fs.symlinkSync(path.join(h, '.ssh'), path.join(h, d, 'enlace'));
      fs.symlinkSync(path.join(h, '.zshrc'), path.join(h, d, 'colgado.md'));
      for (const rel of ['enlace/nota.md', 'colgado.md']) assert.equal((porEnlace(path.join(d, rel)) || {}).motivo, 'carpeta personal', `${d}/${rel}`);
    }
  }
});

// 🔴 Falla con: tomar por temporal la carpeta personal entera cuando la temporal es la misma (`HOME=/tmp` en un contenedor, o
//    `TMPDIR=$HOME`) o la tiene adentro: pasarían las claves y la configuración
test('T36c Delegado_LaTemporalEsLaPersonal_Frena — @ficha-T-2584', (t) => {
  const lista1 = [path.join(tmp('t36c-'), 'a.js')];
  const probar = (h, cuando) => {
    const fuera = (rel) => lista().fueraDeLaLista({ lista: lista1, filePath: path.join(h, rel), real: path.join(h, rel), repoRoot: null, home: h, delegado: true });
    for (const rel of ['.ssh/config', '.zshrc', '.claude/settings.json', 'bin/x', 'notas.md']) assert.equal((fuera(rel) || {}).motivo, 'carpeta personal', `${cuando}: ${rel}`);
    for (const rel of ['.claude/jobs/ab12/tmp/x.js', 'Documents/nota.md']) assert.equal(fuera(rel), null, `${cuando}: ${rel}`);
  };
  probar(fs.realpathSync(os.tmpdir()), 'HOME es la temporal');
  const h = tmp('home-');
  const antes = ['TMPDIR', 'TMP', 'TEMP'].map((k) => [k, process.env[k]]);
  t.after(() => { for (const [k, v] of antes) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  for (const [k] of antes) process.env[k] = h;
  probar(h, 'la temporal es HOME');
  // una temporal que vive adentro de la personal, como en Windows, sí cuenta
  for (const [k] of antes) process.env[k] = path.join(h, 'AppData', 'Temp');
  probar(h, 'la temporal está adentro');
  assert.equal(lista().fueraDeLaLista({ lista: lista1, filePath: path.join(h, 'AppData/Temp/x.js'), real: path.join(h, 'AppData/Temp/x.js'), repoRoot: null, home: h, delegado: true }), null);
});

test('T37 Delegado_UnoPorRepo — @story-8.174 @ac-35', () => {
  const raiz = tmp('t37-');
  const dir = repo(raiz, 'producto');
  const otro = repo(raiz, 'otro');
  const h = tmp('home-');
  conCarril(h, 'ya', { allowedFiles: [path.join(dir, 'src/a.js')], via: 'delegacion' });
  const r = marker(h, 'nuevo', ['adhoc', 'set', pedido({ allowedFiles: ['src/b.js'] })], { cwd: dir, delegadaPor: 'coord' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /ya\b/);
  // otro repo, o la ampliación del propio: no se niega por el repo (llega al aviso, que en la prueba no tiene canal)
  for (const [sid, cwd, lista2] of [['n2', otro, ['src/b.js']], ['ya', dir, ['src/a.js', 'src/c.js']]]) {
    const d = marker(h, sid, ['adhoc', 'set', pedido({ allowedFiles: lista2 })], { cwd, delegadaPor: 'coord' });
    assert.doesNotMatch(d.stderr, /ya tiene un camino corto delegado/, sid);
    assert.match(d.stderr, /sin aviso a la persona/, sid);
  }
  // el carril de una persona sobre el mismo repo: pasa
  assert.equal(marker(h, 'n3', ['adhoc', 'set', pedido({ allowedFiles: ['src/b.js'] })], { cwd: dir, ventana: true }).status, 0);
});

// ── lo que encontró el pase adversarial de la 8.245 ─────────────────────────────────────────────

// 🔴 Falla con: otra sesión abierta «hecho y avisado» no cuenta como delegada para el «uno por repo» (clase 10).
test('P10 Delegado_UnoPorRepo_TambienConAvisado — @story-8.174 @ac-35', () => {
  const raiz = tmp('p10-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  conCarril(h, 'ya', { allowedFiles: [path.join(dir, 'src/a.js')], via: 'avisado' });
  const r = marker(h, 'nuevo', ['adhoc', 'set', pedido({ allowedFiles: ['src/b.js'] })], { cwd: dir, delegadaPor: 'coord' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /ya\b/);
  assert.doesNotMatch(r.stderr, /sin aviso a la persona/, 'se niega antes del aviso');
});

// 🔴 Falla con: el mensaje de «fuera de la lista» en un repo de producto, que nombraba la delegación (la prueba en vivo
// del AC 52, 9/11): el portón le pasaba siempre el perfil del arnés.
// El texto lo lee el agente: dice que aprueba el dev y qué hace el agente con su sí (no «lo aprobás vos»).
test('P2v52 FueraDeLaLista_EnUnProducto_ApruebaElDev — @story-8.174 @ac-52', () => {
  const raiz = tmp('p2v52-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  const state = conCarril(h, 's52', { allowedFiles: [path.join(dir, 'src/a.js')] });
  const r = ev(state, 's52', path.join(dir, 'src/otro.js'), dir);
  assert.strictEqual(r.verdict.kind, 'adhoc-out-of-list');
  assert.match(r.message, /lo aprueba el dev, como al abrir\. Preguntale; con su sí, corré este comando solo/);
  assert.doesNotMatch(r.message, /delegación|coordinadora|dueño|lo aprobás vos/);
});

// 🔴 Falla con: una carpeta de carriles que no se lee, que salteaba el «uno por repo» como si no hubiera otros
// (revisor de fallos silenciosos, vuelta 3).
test('P10b Delegado_CarrilesQueNoSeLeen_NoAbre — @story-8.174 @ac-35', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const raiz = tmp('p10b-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  conCarril(h, 'ya', { allowedFiles: [path.join(dir, 'src/a.js')], via: 'delegacion' });
  const carpeta = path.join(estado(h), 'adhoc');
  fs.chmodSync(carpeta, 0o333);
  try {
    const r = marker(h, 'nuevo', ['adhoc', 'set', pedido({ allowedFiles: ['src/b.js'] })], { cwd: dir, delegadaPor: 'coord' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /no pude leer los otros caminos cortos/);
  } finally { fs.chmodSync(carpeta, 0o755); }
});

// 🔴 Falla con: corchetes rechazados como comodín (clase 12), un espacio al final que saca un archivo del tope (clase 6),
// la evidencia del pase que frena el carril (clase 11), o un enlace de la lista que no se edita por su nombre (clase 15).
test('P11 Lista_RutasDinamicas_Espacios_Evidencia_Enlaces — @story-8.174 @ac-25 @ac-26 @ac-34', () => {
  const L = lista();
  const raiz = tmp('p11-');
  const dir = repo(raiz, 'producto');
  escribir(dir, 'app/[id]/page.tsx');
  const r = L.normalizar(['app/[id]/page.tsx', 'app/{grupo}/x.ts'], { cwd: dir });
  assert.ok(r.lista && r.lista.length === 2, JSON.stringify(r));
  assert.ok(L.normalizar(['src/*.js'], { cwd: dir }).problema, 'el asterisco sigue siendo comodín');
  assert.strictEqual(L.esCodigoRel('src/a.js '), true, 'con un espacio al final, cuenta igual');
  assert.strictEqual(L.esCodigoRel('src/a.js\t'), true);
  const firmas = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'signatures.js'));
  const nueve = Array.from({ length: 9 }, (_, k) => `src/f${k}.js `);
  assert.strictEqual(firmas.firmaDelPedidoAdhoc([JSON.stringify({ reason: 'x', allowedFiles: nueve })], firmas.TOPE, { esCodigo: lista().esCodigoRel }), firmas.SOBRE_CUPO, 'nueve con espacio pasan el tope');
  for (const ev2 of ['.advisors/pipeline-runs/x-1/step-05b-probes/caza-a/COMO-SE-CORRIO.txt', '.advisors/pipeline-runs/x-1/step-05b-probes/a-1/probe.js.txt']) {
    assert.strictEqual(L.esPapeleo(ev2), true, ev2);
    assert.strictEqual(L.fueraDeLaLista({ lista: [path.join(dir, 'src/a.js')], filePath: path.join(dir, ev2), repoRoot: dir }), null, ev2);
  }
  assert.strictEqual(L.esPapeleo('.advisors/x.js'), false, 'el código en .advisors/ no es papeleo');
  escribir(dir, 'AGENTS.md');
  fs.symlinkSync('AGENTS.md', path.join(dir, 'CLAUDE.md'));
  const conEnlace = L.normalizar(['CLAUDE.md'], { cwd: dir });
  assert.ok(conEnlace.lista.includes(path.join(dir, 'CLAUDE.md')), JSON.stringify(conEnlace));
  assert.strictEqual(L.fueraDeLaLista({ lista: conEnlace.lista, filePath: path.join(dir, 'CLAUDE.md'), real: path.join(dir, 'AGENTS.md'), repoRoot: dir }), null);
});

// 🔴 Falla con: un renombre que saca de la lista (o de lo sensible) la ruta vieja al guardar (clase 1).
test('P1 Guardar_RenombreCuentaLasDosRutas — @story-8.174 @ac-36 @ac-47', () => {
  const raiz = tmp('p1-');
  const arnes = repo(raiz, 'tycon-harness');
  const h = tmp('home-');
  escribir(arnes, 'scripts/lib/signatures.js', '// x\n');
  escribir(arnes, 'scripts/lib/otro.js', '// y\n');
  git(arnes, 'add', '.');
  commitear(arnes, 'base con los dos');
  git(arnes, 'push', '-q', 'origin', 'main');
  git(arnes, 'mv', 'scripts/lib/signatures.js', 'scripts/lib/nuevo.js');
  const nuevo = path.join(arnes, 'scripts/lib/nuevo.js');
  conCarril(h, 'del', { via: 'delegacion', allowedFiles: [nuevo], files: [nuevo] });
  const g = guardar(arnes, 'del', h);
  assert.ok(g && g.texto && /signatures\.js/.test(g.texto), JSON.stringify(g));
  conCarril(h, 'per', { allowedFiles: [nuevo], files: [nuevo] });
  const p = guardar(arnes, 'per', h);
  assert.ok(p && p.texto && /signatures\.js/.test(p.texto), `la ruta vieja está fuera de la lista: ${JSON.stringify(p)}`);
});

// ── al guardar ──────────────────────────────────────────────────────────────────────────────────

test('T38 Guardar_FueraDeLaLista_Frena — @story-8.174 @ac-36', () => {
  const raiz = tmp('t38-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  const a = escribir(dir, 'src/a.js');
  conCarril(h, 's38', { allowedFiles: [a], files: [a], bases: { [dir]: { sha: git(dir, 'rev-parse', 'HEAD') } } });
  escribir(dir, 'src/otro.js');
  git(dir, 'add', '.');
  for (const command of ['git commit -m x', 'git push origin HEAD', 'gh pr create --fill']) {
    const g = guardar(dir, 's38', h, command);
    assert.ok(g && g.texto && hasPath(g.texto, path.join(dir, 'src/otro.js')) && /lista/.test(g.texto), `${command}: ${JSON.stringify(g)}`);
  }
  // lo exento y la prueba del archivo no frenan
  git(dir, 'reset', '-q');
  fs.rmSync(path.join(dir, 'src/otro.js'));
  escribir(dir, 'tests/a.test.js');
  escribir(dir, '.advisors/e.json', '{}');
  git(dir, 'add', '.');
  const g = guardar(dir, 's38', h);
  assert.ok(!g || !g.texto || !/fuera de la lista/i.test(g.texto), JSON.stringify(g));
});

// ── lo que encontró la segunda vuelta del pase adversarial de la 8.245 ───────────────────────────

// 🔴 Falla con: un borrador suelto que git no sigue frenaba un commit que no lo suma y un push, que no lo sube (clase 10).
test('P2v10 Guardar_BorradorSueltoNoFrena — @story-8.174 @ac-36', () => {
  const raiz = tmp('p2v10-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  const a = escribir(dir, 'docs/a.md');
  conCarril(h, 'sb', { allowedFiles: [a], files: [a], bases: { [dir]: { sha: git(dir, 'rev-parse', 'HEAD') } } });
  git(dir, 'add', 'docs/a.md');
  escribir(dir, 'notas-borrador.txt');
  const c = guardar(dir, 'sb', h, 'git commit -m x -- docs/a.md');
  assert.ok(!c || !c.texto || !/notas-borrador/.test(c.texto), JSON.stringify(c));
  commitear(dir);
  const p = guardar(dir, 'sb', h, 'git push origin HEAD');
  assert.ok(!p || !p.texto || !/notas-borrador/.test(p.texto), JSON.stringify(p));
  // un comando que sube lo que no sigue (suma y empuja en uno) lo sigue contando
  const ap = guardar(dir, 'sb', h, 'git add -A && git commit -m y && git push origin HEAD');
  assert.ok(ap && ap.texto && /notas-borrador/.test(ap.texto), JSON.stringify(ap));
});

// 🔴 Falla con: la prueba de .NET (FooTests.cs) o la de Jest en __tests__/ con el mismo nombre, frenadas como fuera de la
// lista (clase 13).
test('P2v13 Lista_PruebaDeDotnetYJest — @story-8.174 @ac-32', () => {
  const raiz = tmp('p2v13-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  const state = conCarril(h, 'sn', { allowedFiles: [path.join(dir, 'src/Foo.cs'), path.join(dir, 'src/bar.js')] });
  for (const rel of ['tests/FooTests.cs', 'tests/Foo.Tests/FooTests.cs', 'tests/FooTest.cs', 'src/__tests__/bar.js']) {
    assert.notEqual(ev(state, 'sn', path.join(dir, rel), dir).verdict.kind, 'adhoc-out-of-list', rel);
  }
  // otro nombre, o el mismo nombre fuera de __tests__/, sigue fuera
  for (const rel of ['tests/OtroTests.cs', 'src/bar2.js', 'lib/bar.js']) {
    assert.equal(ev(state, 'sn', path.join(dir, rel), dir).verdict.kind, 'adhoc-out-of-list', rel);
  }
});

// 🔴 Falla con: la lista pedida desde una carpeta que no es la del repo, que abría el carril sin aviso con archivos que
// nadie edita, y cada edición real frenaba (clase 15); el comando de la terminal lleva la carpeta.
test('P2v15 Lista_FueraDeTodoRepo_Avisa — @story-8.174 @ac-25', () => {
  const L = lista();
  const suelta = tmp('suelta-');
  assert.deepStrictEqual(L.normalizar(['src/a.js'], { cwd: suelta }).sinRepo, [path.join(suelta, 'src/a.js')]);
  const raiz = tmp('p2v15-');
  const dir = repo(raiz, 'producto');
  assert.deepStrictEqual(L.normalizar(['src/a.js'], { cwd: dir }).sinRepo, [], 'desde el repo, sin aviso');
  assert.deepStrictEqual(L.normalizar(['producto/src/a.js'], { cwd: raiz }).sinRepo, [], 'desde arriba del repo, nombrándolo');
  const h = tmp('home-');
  const avisa = marker(h, 's15a', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js'] })], { cwd: suelta });
  assert.match(avisa.stderr, /no caen dentro de ningún repo/);
  const sin = marker(h, 's15', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js'] })], { cwd: dir });
  assert.notEqual(sin.status, 0);
  assert.doesNotMatch(sin.stderr, /no caen dentro de ningún repo/);
  // la carpeta va en --repo, sin `cd … &&` (8.319, AC 8)
  assert.match(sin.stderr, /adhoc set .* --terminal --for-session \S+ --repo ".*producto"/);
  assert.doesNotMatch(sin.stderr, /&& node /);
});

test('T49 Sensible_ElPortonDeCarril — @story-8.174 @ac-46', () => {
  const firmas = require(path.join(RAIZ, 'scripts', 'lib', 'signatures.js'));
  const sens = firmas.SENSITIVE.join('\n');
  assert.match(sens, /story-gate\.js/);
  assert.match(sens, /story-gate-io\.js/);
  const raiz = tmp('t49-');
  const arnes = repo(raiz, 'tycon-harness');
  const h = tmp('home-');
  const state = conCarril(h, 'del', { via: 'delegacion' });
  for (const rel of ['skills/tycon-pipeline/scripts/lib/story-gate.js', 'skills/tycon-pipeline/scripts/lib/story-gate-io.js']) {
    assert.equal(ev(state, 'del', path.join(arnes, rel), arnes).verdict.kind, 'adhoc-sensitive', rel);
  }
});

test('T50 Guardar_DelegadoConSensible_Frena — @story-8.174 @ac-47', () => {
  const raiz = tmp('t50-');
  const arnes = repo(raiz, 'tycon-harness');
  const h = tmp('home-');
  const f = escribir(arnes, 'scripts/lib/signatures.js', '// x\n');
  conCarril(h, 'del', { via: 'delegacion', allowedFiles: [f], files: [f] });
  git(arnes, 'add', '.');
  const g = guardar(arnes, 'del', h);
  assert.ok(g && g.texto && /sensible/.test(g.texto) && /signatures\.js/.test(g.texto), JSON.stringify(g));
  // el de una persona, con el mismo archivo en la lista, no frena por lo sensible
  conCarril(h, 'per', { allowedFiles: [f], files: [f] });
  const p = guardar(arnes, 'per', h);
  assert.ok(!p || !p.texto || !/sensible/.test(p.texto), JSON.stringify(p));
});

test('T51 Guardar_EntradaQueSale_Frena — @story-8.174 @ac-48', () => {
  const raiz = tmp('t51-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  const a = escribir(dir, 'src/a.js');
  const b = escribir(dir, 'src/b.js');
  git(dir, 'add', '.');
  // la persona sacó src/b.js de la lista y b tenía cambios
  conCarril(h, 's51', { allowedFiles: [a], files: [a, b] });
  const g = guardar(dir, 's51', h);
  assert.ok(g && g.texto && hasPath(g.texto, path.join(dir, 'src/b.js')), JSON.stringify(g));
});

test('T52 CarrilViejoSinLista_ComoHoyHastaElSet — @story-8.174 @ac-49', () => {
  const raiz = tmp('t52-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  const state = conCarril(h, 'viejo');
  // sin lista: no frena por la lista
  assert.notEqual(ev(state, 'viejo', path.join(dir, 'src/a.js'), dir).verdict.kind, 'adhoc-out-of-list');
  // su próximo set sin lista se niega
  const r = marker(h, 'viejo', ['adhoc', 'set', pedido({})], { cwd: dir, ventana: true });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /lista/);
  // con el portón apagado por la configuración del repo: el delegado frena igual por la lista; el de una persona no
  escribir(dir, '.tycon/advisors.yaml', 'pipeline:\n  story_gate: false\n');
  git(dir, 'add', '.');
  commitear(dir, 'portón apagado');
  conCarril(h, 'del', { via: 'delegacion', allowedFiles: [path.join(dir, 'src/a.js')] });
  conCarril(h, 'per', { allowedFiles: [path.join(dir, 'src/a.js')] });
  assert.equal(ev(state, 'del', path.join(dir, 'docs/x.md'), dir).verdict.kind, 'adhoc-out-of-list');
  assert.notEqual(ev(state, 'per', path.join(dir, 'docs/x.md'), dir).verdict.kind, 'adhoc-out-of-list');
});

// El mismo borde por la consola (on-bash-write-gate.js), que T52 cubre sólo por la herramienta de edición.
// 🔴 Falla con: la consola que deja de mandarle al portón lo que no es código de un carril con lista o delegado (con el
// portón apagado, la lista del delegado deja de frenar por la consola), o que deja de contar el tope del carril viejo.
// Que un carril sin lista no frene «fuera de la lista» lo decide el portón compartido: lo cubre también T52.
test('T52b CarrilViejoSinLista_PorLaConsola_ComoHoy — @story-8.174 @ac-49', () => {
  const raiz = tmp('t52b-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  const a = escribir(dir, 'src/a.js');
  const state = conCarril(h, 'viejo', { maxFiles: 1, files: [a] });
  // sin lista: escribir por la consola no frena por la lista
  for (const command of ['echo x > docs/x.md', 'echo x | tee src/a.js']) {
    const r = porConsola(state, 'viejo', dir, command);
    assert.ok(!r || !/FUERA DE LA LISTA/.test(r.block || ''), `${command}: ${JSON.stringify(r)}`);
  }
  // el tope de siempre sigue: con el cupo lleno, un archivo de implementación nuevo frena por el tope
  const tope = porConsola(state, 'viejo', dir, "cat > src/b.js <<'EOF'\nx\nEOF");
  assert.ok(tope && /PASÓ EL TOPE DE ARCHIVOS/.test(tope.block || '') && !/FUERA DE LA LISTA/.test(tope.block), JSON.stringify(tope));
  // con el portón apagado por la configuración del repo: el delegado frena igual por la lista; el de una persona no
  escribir(dir, '.tycon/advisors.yaml', 'pipeline:\n  story_gate: false\n');
  git(dir, 'add', '.');
  commitear(dir, 'portón apagado');
  conCarril(h, 'del', { via: 'delegacion', allowedFiles: [a] });
  conCarril(h, 'per', { allowedFiles: [a] });
  const del = porConsola(state, 'del', dir, 'echo x > docs/x.md');
  assert.ok(del && /FUERA DE LA LISTA/.test(del.block || ''), `delegado: ${JSON.stringify(del)}`);
  const per = porConsola(state, 'per', dir, 'echo x > docs/x.md');
  assert.ok(!per || !/FUERA DE LA LISTA/.test(per.block || ''), `de una persona: ${JSON.stringify(per)}`);
});

// ── el carril trae la base al abrir ─────────────────────────────────────────────────────────────

test('T57 AdhocSet_TraeLaBaseAlAbrir — @story-8.174 @ac-54', () => {
  const raiz = tmp('t57-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  // un carril nuevo anota la base de cada repo de su lista: la punta de `main` del origen
  const r = marker(h, 's57', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js'] })], { cwd: dir, ventana: true });
  assert.equal(r.status, 0, r.stderr);
  const base = leerCarril(h, 's57').bases[dir];
  assert.ok(base && base.traida === true, JSON.stringify(leerCarril(h, 's57').bases));
  assert.equal(base.sha, git(dir, 'rev-parse', 'origin/main'));
  // agrandarlo no cambia una base ya anotada, aunque `main` haya avanzado
  const otro = path.join(raiz, 'otro-clon');
  execFileSync('git', ['clone', '-q', path.join(raiz, 'producto-origen.git'), otro]);
  fs.writeFileSync(path.join(otro, 'b.md'), 'y\n');
  git(otro, 'add', '.');
  commitear(otro, 'avanza main');
  git(otro, 'push', '-q', 'origin', 'HEAD:main');
  const r2 = marker(h, 's57', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js', 'src/b.js'] })], { cwd: dir, ventana: true });
  assert.equal(r2.status, 0, r2.stderr);
  assert.deepStrictEqual(leerCarril(h, 's57').bases[dir], base);
  // sin red (un origen que no contesta): abre igual, con la base «sin traer», y avisa
  const sinRed = repo(raiz, 'sin-red');
  git(sinRed, 'remote', 'set-url', 'origin', path.join(raiz, 'no-existe.git'));
  const h2 = tmp('home-');
  const r3 = marker(h2, 's57b', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js'] })], { cwd: sinRed, ventana: true });
  assert.equal(r3.status, 0, r3.stderr);
  assert.equal(leerCarril(h2, 's57b').bases[sinRed].traida, false);
  assert.match(r3.stderr, /sin traer/);
});

// ── el papeleo del camino corto (8.272) ─────────────────────────────────────────────────────────────────────────────
//
// La constancia del cambio de un control de la lista y el renglón de suites.json de una prueba nueva de la lista no piden
// ampliarla. Todo lo demás, sí: la constancia que nombra otra ruta, el renglón de otra prueba, un renglón viejo tocado.

const SUITES = 'scripts/tests/suites.json';
const SUITES_BASE = { __doc: 'la lista', diarias: [{ raiz: 'arnes', ruta: 'tests/viejo.test.js', requiere: [] }], semanales: [], __raices: { arnes: 'scripts' } };
/** Un repo con suites.json commiteado y la lista de un carril: un control, su prueba nueva y una prueba de las skills. */
function conPapeleo(nombre) {
  const raiz = tmp(`${nombre}-`);
  const dir = repo(raiz, 'arnes');
  escribir(dir, SUITES, `${JSON.stringify(SUITES_BASE, null, 2)}\n`);
  git(dir, 'add', '.');
  commitear(dir, 'suites');
  const listaDelCarril = ['scripts/ci/control.js', 'scripts/tests/nuevo.test.js', 'skills/tycon-pipeline/scripts/tests/otro.test.js'].map((r) => path.join(dir, r));
  const fuera = (rel) => lista().fueraDeLaLista({ lista: listaDelCarril, filePath: path.join(dir, rel), real: path.join(dir, rel), repoRoot: dir });
  const suites = (cambiar) => { const s = JSON.parse(JSON.stringify(SUITES_BASE)); cambiar(s); escribir(dir, SUITES, `${JSON.stringify(s, null, 2)}\n`); };
  return { dir, listaDelCarril, fuera, suites };
}

test('T18 AdhocList_ControlChangeAndSuiteLine_NoWiden @story-8.272 @ac-21', () => {
  const p = conPapeleo('t18');
  // sin cambios todavía (antes de la edición): no pide ampliar
  assert.strictEqual(p.fuera(SUITES), null);
  // el renglón de las pruebas nuevas de la lista, de las dos raíces
  p.suites((s) => { s.diarias.push({ raiz: 'arnes', ruta: 'tests/nuevo.test.js', requiere: [] }); s.semanales.push({ raiz: 'agent-skills', ruta: 'tycon-pipeline/scripts/tests/otro.test.js', requiere: [] }); });
  assert.strictEqual(p.fuera(SUITES), null);
  // la constancia del cambio del control de la lista
  const constancia = '.github/control-changes/abc123.json';
  escribir(p.dir, constancia, JSON.stringify({ hash: 'abc123', rules: [{ path: 'scripts/ci/control.js', blob: 'f00' }], at: '2026-11-14', by: 'dueño' }));
  assert.strictEqual(p.fuera(constancia), null);
  // también por el portón de carril, como una edición de la herramienta
  const h = tmp('home-');
  const state = conCarril(h, 's18', { allowedFiles: p.listaDelCarril });
  assert.notEqual(ev(state, 's18', path.join(p.dir, SUITES), p.dir).verdict.kind, 'adhoc-out-of-list');
});

test('T19 AdhocList_OtherFile_StillWidens @story-8.272 @ac-22', () => {
  const p = conPapeleo('t19');
  // el renglón de una prueba que no está en la lista
  p.suites((s) => s.diarias.push({ raiz: 'arnes', ruta: 'tests/ajena.test.js', requiere: [] }));
  assert.notStrictEqual(p.fuera(SUITES), null);
  // un renglón viejo tocado o sacado, aunque sume uno de la lista
  p.suites((s) => { s.diarias = [{ raiz: 'arnes', ruta: 'tests/nuevo.test.js', requiere: [] }]; });
  assert.notStrictEqual(p.fuera(SUITES), null);
  p.suites((s) => { s.__doc = 'otra cosa'; s.diarias.push({ raiz: 'arnes', ruta: 'tests/nuevo.test.js', requiere: [] }); });
  assert.notStrictEqual(p.fuera(SUITES), null);
  // ilegible
  escribir(p.dir, SUITES, '{ no es json');
  assert.notStrictEqual(p.fuera(SUITES), null);
  // sin versión en el último commit
  const nuevo = repo(tmp('t19b-'), 'arnes');
  escribir(nuevo, SUITES, `${JSON.stringify(SUITES_BASE)}\n`);
  assert.notStrictEqual(lista().fueraDeLaLista({ lista: [path.join(nuevo, 'scripts/tests/viejo.test.js')], filePath: path.join(nuevo, SUITES), repoRoot: nuevo }), null);
  // la constancia que nombra una ruta fuera de la lista, una vacía o una ilegible
  const constancia = '.github/control-changes/def456.json';
  for (const txt of [JSON.stringify({ rules: [{ path: 'scripts/ci/control.js' }, { path: 'scripts/ci/otro.js' }] }), JSON.stringify({ rules: [] }), '{ roto']) {
    escribir(p.dir, constancia, txt);
    assert.notStrictEqual(p.fuera(constancia), null, txt);
  }
  // cualquier otro archivo fuera de la lista, como hoy
  assert.notStrictEqual(p.fuera('README.md'), null);
  assert.notStrictEqual(p.fuera('.github/workflows/ci.yml'), null);
});

// ── los repos hermanos (8.316) ──────────────────────────────────────────────────────────────────────────────────────
//
// Tres repos al lado, cada uno con su remoto local y `origin/HEAD` fijado. El grupo se declara en la rama principal del
// remoto (`subirGrupo`), o sólo en la carpeta o en la rama local para ver que no vale.

const RG = () => require(path.join(SCRIPTS, 'lib', 'repo-group.js'));
const yamlDelGrupo = (nombres, archivo = 'advisors.yaml') => [`.tycon/${archivo}`, `repo_group: [${nombres.join(', ')}]\n`];
/** Commitea el grupo en `dir` y, salvo `local`, lo sube a la rama principal del remoto. */
function subirGrupo(dir, nombres, { local = false, archivo = 'advisors.yaml' } = {}) {
  const [rel, txt] = yamlDelGrupo(nombres, archivo);
  escribir(dir, rel, txt);
  git(dir, 'add', '.');
  commitear(dir, 'grupo');
  if (!local) git(dir, 'push', '-q', 'origin', 'main');
}
/** R, B y F al lado, con remoto y `origin/HEAD`; con `grupo`, se declaran entre los tres en la rama principal del remoto. */
function tresRepos(nombre, { grupo = true } = {}) {
  const raiz = tmp(`${nombre}-`);
  const [R, B, F] = ['R', 'B', 'F'].map((n) => repo(raiz, n));
  for (const d of [R, B, F]) git(d, 'remote', 'set-head', 'origin', 'main');
  if (grupo) {
    subirGrupo(R, ['B', 'F']);
    subirGrupo(B, ['R', 'F']);
    subirGrupo(F, ['R', 'B']);
  }
  return { raiz, R, B, F };
}
const norma = (entradas, cwd) => lista().normalizar(entradas, { cwd });

test('T1 Lista_HermanoDeclarado_SeAcepta — @story-8.316 @ac-1', () => {
  const { R, B, F } = tresRepos('t1-316');
  const h = tmp('home-');
  const r = marker(h, 's1', ['adhoc', 'set', pedido({ allowedFiles: ['B/src/A.cs', 'F/src/x.tsx', 'specs/h.md'] })], { cwd: R, via: 'click' });
  assert.equal(r.status, 0, r.stderr);
  const a = leerCarril(h, 's1');
  assert.deepStrictEqual(a.allowedFiles, [path.join(B, 'src/A.cs'), path.join(F, 'src/x.tsx'), path.join(R, 'specs/h.md')].sort());
  assert.ok(a.allowedFiles[0].startsWith(B + path.sep));
  // la terminal nombra cada archivo con su repo, no con «..»
  assert.match(r.stderr, /B\/src\/A\.cs/);
  assert.doesNotMatch(r.stderr, /\.\.\/B/);
});

test('T2 Grupo_SoloEnCarpetaOEnRamaLocal_SeNiega — @story-8.316 @ac-2', () => {
  // sólo en la carpeta de R
  const c = tresRepos('t2a-316', { grupo: false });
  subirGrupo(c.B, ['R']);
  escribir(c.R, ...yamlDelGrupo(['B']));
  let n = norma(['B/src/A.cs'], c.R);
  assert.match(n.problema || '', /R: no hay \.tycon\/advisors\.yaml en origin\/main/);
  // sólo en la rama local de R (commiteado sin subir)
  const d = tresRepos('t2b-316', { grupo: false });
  subirGrupo(d.B, ['R']);
  subirGrupo(d.R, ['B'], { local: true });
  n = norma(['B/src/A.cs'], d.R);
  assert.match(n.problema || '', /R: no hay \.tycon\/advisors\.yaml en origin\/main/);
  // la vuelta sólo en la rama local de B
  const e = tresRepos('t2c-316', { grupo: false });
  subirGrupo(e.R, ['B']);
  subirGrupo(e.B, ['R'], { local: true });
  n = norma(['B/src/A.cs'], e.R);
  assert.match(n.problema || '', /B: no hay \.tycon\/advisors\.yaml en origin\/main/);
  assert.match(n.problema, /no vale como hermano/);
});

test('T3 Grupo_SinRemotoOSinCommits_SeNiega — @story-8.316 @ac-2', () => {
  // sin origin/HEAD: dice cómo arreglarlo y no lee la carpeta
  const a = tresRepos('t3a-316');
  git(a.R, 'remote', 'set-head', 'origin', '-d');
  let n = norma(['B/src/A.cs'], a.R);
  assert.match(n.problema || '', /refs\/remotes\/origin\/HEAD.*remote set-head origin --auto/);
  // el yaml de la rama principal sin repo_group (el grupo sólo en la carpeta)
  const b = tresRepos('t3b-316', { grupo: false });
  subirGrupo(b.B, ['R']);
  escribir(b.R, '.tycon/advisors.yaml', 'otra: 1\n');
  git(b.R, 'add', '.');
  commitear(b.R, 'sin grupo');
  git(b.R, 'push', '-q', 'origin', 'main');
  escribir(b.R, ...yamlDelGrupo(['B']));
  n = norma(['B/src/A.cs'], b.R);
  assert.match(n.problema || '', /no declara repo_group/);
  // un hermano sin commits, con el grupo en la carpeta
  const c = tresRepos('t3c-316', { grupo: false });
  subirGrupo(c.R, ['V']);
  const V = path.join(c.raiz, 'V');
  execFileSync('git', ['init', '-q', '-b', 'main', V]);
  escribir(V, ...yamlDelGrupo(['R']));
  n = norma(['V/src/A.cs'], c.R);
  assert.match(n.problema || '', /V no tiene commits/);
  // las entradas que no son un nombre suelto: la de «..» y la absoluta
  const d = tresRepos('t3d-316', { grupo: false });
  subirGrupo(d.R, ['../B', path.join(d.raiz, 'F')]);
  subirGrupo(d.B, ['R']);
  subirGrupo(d.F, ['R']);
  n = norma(['B/src/A.cs'], d.R);
  assert.match(n.problema || '', /«\.\.\/B».*va el nombre de la carpeta, solo \(«B»\)/);
  n = norma(['F/src/x.tsx'], d.R);
  assert.match(n.problema || '', /va el nombre de la carpeta, solo \(«F»\)/);
});

test('T4 Grupo_AdvisorsYml_SeLeeIgual — @story-8.316 @ac-2', () => {
  const c = tresRepos('t4-316', { grupo: false });
  subirGrupo(c.R, ['B'], { archivo: 'advisors.yml' });
  subirGrupo(c.B, ['R'], { archivo: 'advisors.yml' });
  const n = norma(['B/src/A.cs'], c.R);
  assert.ok(n.lista, n.problema);
  assert.deepStrictEqual(n.lista, [path.join(c.B, 'src/A.cs')]);
  // y la lista de guiones, como en el aviso
  assert.deepStrictEqual(RG().entradasDe('repo_group:\n  - B\n  - "F"\notra: 1\n'), ['B', 'F']);
});

test('T5 Hermano_NoEsRepoEnlaceOWorktree_SeNiega — @story-8.316 @ac-3', () => {
  const c = tresRepos('t5-316', { grupo: false });
  subirGrupo(c.R, ['N', 'L', 'W', 'R2']);
  // una carpeta que no es repo
  fs.mkdirSync(path.join(c.raiz, 'N', 'src'), { recursive: true });
  assert.match(norma(['N/src/a.cs'], c.R).problema || '', /N no es la raíz de un repo/);
  // un enlace a otra carpeta, fuera del padre
  const lejos = repo(tmp('t5-lejos-'), 'L');
  fs.symlinkSync(lejos, path.join(c.raiz, 'L'));
  assert.match(norma(['L/src/a.cs'], c.R).problema || '', /enlace que lleva fuera/);
  // un worktree enlazado de otro repo (B) y uno del mismo R
  git(c.B, 'worktree', 'add', '-q', '-b', 'w', path.join(c.raiz, 'W'));
  assert.match(norma(['W/src/a.cs'], c.R).problema || '', /W es un worktree/);
  git(c.R, 'worktree', 'add', '-q', '-b', 'r2', path.join(c.raiz, 'R2'));
  assert.match(norma(['R2/src/a.cs'], c.R).problema || '', /R2 es un worktree/);
  // una subcarpeta de un repo: los repos dentro de otro repo, y X sin su propio .git
  const grande = repo(tmp('t5-grande-'), 'G');
  const [R, X] = ['R', 'X'].map((n2) => repo(grande, n2));
  for (const d of [R, X]) git(d, 'remote', 'set-head', 'origin', 'main');
  subirGrupo(R, ['X']);
  fs.rmSync(path.join(X, '.git'), { recursive: true, force: true });
  assert.match(norma(['X/src/a.cs'], R).problema || '', /X no es la raíz de un repo/);
});

test('T6 Hermano_DesdeWorktree_MismosHermanos — @story-8.316 @ac-3', () => {
  const c = tresRepos('t6-316');
  const desdeR = norma(['B/src/A.cs'], c.R).lista;
  assert.ok(desdeR, 'desde R');
  // la sesión en `R--wt-x` y en `R/.claude/worktrees/n`: los mismos hermanos
  const wt1 = path.join(c.raiz, 'R--wt-x');
  git(c.R, 'worktree', 'add', '-q', '-b', 'x', wt1);
  const wt2 = path.join(c.R, '.claude', 'worktrees', 'n');
  git(c.R, 'worktree', 'add', '-q', '-b', 'n', wt2);
  for (const wt of [wt1, wt2]) assert.deepStrictEqual(norma(['B/src/A.cs'], wt).lista, desdeR, wt);
  assert.equal(RG().grupoDelRemoto(wt1).nombre, 'R');
  // B que declara el nombre del worktree en vez de R: no vale
  const d = tresRepos('t6b-316', { grupo: false });
  subirGrupo(d.R, ['B']);
  subirGrupo(d.B, ['R--wt-x']);
  const wt = path.join(d.raiz, 'R--wt-x');
  git(d.R, 'worktree', 'add', '-q', '-b', 'x', wt);
  assert.match(norma(['B/src/A.cs'], wt).problema || '', /B no declara a R/);
});

test('T7 Nombre_RarosSeNiegan_MayusculasYAcentos — @story-8.316 @ac-4', () => {
  for (const n of ['', '.', '..', '.git', '.GIT', '-x', 'a\\b', ' B', 'B ', 'a/b']) assert.ok(RG().problemaDelNombre(n), JSON.stringify(n));
  assert.equal(RG().problemaDelNombre('B'), null);
  // mayúsculas: `b/…` resuelve a B
  const c = tresRepos('t7-316');
  assert.deepStrictEqual(norma(['b/src/A.cs'], c.R).lista, [path.join(c.B, 'src/A.cs')]);
  // un nombre raro en la entrada se niega aunque haya una carpeta así al lado
  fs.mkdirSync(path.join(c.raiz, '-x'));
  assert.match(norma(['-x/a.cs'], c.R).problema || '', /guion/);
  // acentos: un repo `Café` (NFC en el disco) pedido en NFD
  const raiz = tmp('t7b-316-');
  const R = repo(raiz, 'R');
  const cafe = repo(raiz, 'Café');
  for (const d of [R, cafe]) git(d, 'remote', 'set-head', 'origin', 'main');
  subirGrupo(R, ['Café']);
  subirGrupo(cafe, ['R']);
  const n = norma(['Café/src/A.cs'], R);
  assert.ok(n.lista, n.problema);
  assert.ok(n.lista[0].startsWith(fs.realpathSync.native(cafe) + path.sep), n.lista[0]);
});

test('T8 Lista_EnlaceQueSaleDelHermano_SeNiega — @story-8.316 @ac-4', () => {
  const c = tresRepos('t8-316');
  fs.mkdirSync(path.join(c.raiz, 'X'), { recursive: true });
  assert.match(norma(['B/../X/a.cs'], c.R).problema || '', /«\.\.»/);
  fs.mkdirSync(path.join(c.B, 'src'), { recursive: true });
  fs.symlinkSync(path.join(c.raiz, 'X'), path.join(c.B, 'src', 'sale'));
  assert.match(norma(['B/src/sale/a.cs'], c.R).problema || '', /sale de la raíz de B/);
});

test('T9 Lista_Ambigua_YRepoFueraDelGrupo_SeNiegan — @story-8.316 @ac-5', () => {
  const c = tresRepos('t9-316');
  // R con una carpeta `b/`: ¿la de R o el repo B?
  fs.mkdirSync(path.join(c.R, 'b'), { recursive: true });
  assert.match(norma(['B/src/A.cs'], c.R).problema || '', /ambigua/);
  fs.rmSync(path.join(c.R, 'b'), { recursive: true });
  // un repo Z al lado que no está en el grupo
  repo(c.raiz, 'Z');
  assert.match(norma(['Z/src/a.cs'], c.R).problema || '', /Z no está en repo_group de R/);
  // una carpeta propia que no es un hermano pasa como hoy
  assert.deepStrictEqual(norma(['src/a.js'], c.R).lista, [path.join(c.R, 'src/a.js')]);
  // y una carpeta propia con el nombre de un repo de al lado que no es del grupo, también
  fs.mkdirSync(path.join(c.R, 'Z'), { recursive: true });
  assert.deepStrictEqual(norma(['Z/a.md'], c.R).lista, [path.join(c.R, 'Z/a.md')]);
});

// 🔴 Falla con: un enlace de la carpeta propia que lleva a un repo de al lado fuera del grupo y lo mete en la lista, sin
//    que nadie lo frene ahora que varios repos se firman como uno.
test('T9b Lista_EnlaceAUnRepoFueraDelGrupo_SeNiega — @story-8.316 @ac-5', { skip: process.platform === 'win32' }, () => {
  const c = tresRepos('t9b-316');
  const Z = repo(c.raiz, 'Z');
  fs.mkdirSync(path.join(Z, 'src'), { recursive: true });
  fs.writeFileSync(path.join(Z, 'src', 'a.cs'), 'x');
  fs.symlinkSync(Z, path.join(c.R, 'lnk'));
  fs.mkdirSync(path.join(c.R, 'src'), { recursive: true });
  fs.symlinkSync(path.join(Z, 'src', 'a.cs'), path.join(c.R, 'src', 'flink.cs'));
  for (const entradas of [['lnk/src/a.cs'], ['B/src/A.cs', 'lnk/src/a.cs'], ['src/flink.cs']]) {
    assert.match(norma(entradas, c.R).problema || '', /lleva, por un enlace, al repo Z, que no vale como hermano/, entradas.join(', '));
  }
  // por delegación tampoco se abre
  const h = tmp('home-');
  const r = marker(h, 's9b', ['adhoc', 'set', pedido({ allowedFiles: ['B/src/A.cs', 'lnk/src/a.cs'] })], { cwd: c.R, delegadaPor: 'coord' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /no vale como hermano/);
  assert.ok(!fs.existsSync(path.join(estado(h), 'adhoc', 's9b.json')));
  // un enlace colgante (su destino todavía no existe) hacia Z también se niega
  fs.symlinkSync(path.join(Z, 'src', 'nuevo.cs'), path.join(c.R, 'src', 'colgante.cs'));
  assert.match(norma(['src/colgante.cs'], c.R).problema || '', /lleva, por un enlace, al repo Z/);
  // un enlace que lleva a un hermano declarado, o dentro del propio repo, pasa
  fs.symlinkSync(c.B, path.join(c.R, 'alB'));
  assert.deepStrictEqual(norma(['alB/src/A.cs'], c.R).lista, [path.join(c.B, 'src', 'A.cs')]);
  fs.symlinkSync(path.join(c.R, 'src'), path.join(c.R, 'propio'));
  assert.ok(!norma(['propio/x.js'], c.R).problema);
});

// 🔴 Falla con: un enlace creado o reapuntado DESPUÉS de abrir el carril, que el portón de edición resuelve en ese
//    momento y deja editar un repo que la lista no nombraba.
test('T9c Porton_EnlacePosteriorAOtroRepo_Frena — @story-8.316 @ac-15', { skip: process.platform === 'win32' }, () => {
  const c = tresRepos('t9c-316');
  const Z = repo(c.raiz, 'Z');
  fs.mkdirSync(path.join(Z, 'src', 'dd'), { recursive: true });
  fs.writeFileSync(path.join(Z, 'src', 'f.js'), 'x');
  fs.writeFileSync(path.join(Z, 'src', 'dd', 'y.js'), 'x');
  fs.mkdirSync(path.join(c.R, 'd'), { recursive: true });
  fs.writeFileSync(path.join(c.R, 'real.js'), 'x');
  fs.symlinkSync(path.join(c.R, 'real.js'), path.join(c.R, 'adentro.js'));
  const n = norma(['link.js', 'd/y.js', 'adentro.js', 'B/src/A.cs'], c.R);
  assert.ok(n.lista, n.problema);
  const fuera = (filePath) => lista().fueraDeLaLista({ lista: n.lista, filePath, real: fs.existsSync(filePath) ? fs.realpathSync(filePath) : filePath, repoRoot: null, delegado: true });
  // un enlace dentro del propio repo, ya en la lista al abrir: se edita por los dos nombres
  assert.equal(fuera(path.join(c.R, 'adentro.js')), null);
  // después de abrir: link.js pasa a ser un enlace a Z, y la carpeta d, un enlace a una carpeta de Z
  fs.symlinkSync(path.join(Z, 'src', 'f.js'), path.join(c.R, 'link.js'));
  fs.rmSync(path.join(c.R, 'd'), { recursive: true });
  fs.symlinkSync(path.join(Z, 'src', 'dd'), path.join(c.R, 'd'));
  for (const f of [path.join(c.R, 'link.js'), path.join(Z, 'src', 'f.js'), path.join(c.R, 'd', 'y.js'), path.join(Z, 'src', 'dd', 'y.js')]) {
    assert.ok(fuera(f), `${f}: el portón dejó editar un repo que la lista no nombraba`);
  }
  // el hermano de la lista se sigue editando
  assert.equal(fuera(path.join(c.B, 'src', 'A.cs')), null);
});

test('T10 ParaOtraSesion_UsaElGrupoDeLaDestino — @story-8.316 @ac-6', () => {
  const c = tresRepos('t10-316');
  // quien pide está en otro producto, sin grupo; la sesión destino trabaja en R
  const otro = tresRepos('t10b-316', { grupo: false });
  const h = tmp('home-');
  const proj = path.join(h, '.claude', 'projects', 'x');
  fs.mkdirSync(proj, { recursive: true });
  fs.writeFileSync(path.join(proj, 'destino10.jsonl'), `${JSON.stringify({ type: 'user', cwd: c.R })}\n`);
  // la carpeta contra la que resuelven la lista el guion y la ventana: la de la transcripción de la destino
  const carpeta = lista().carpetaDeLaSesion({ casa: h, sesion: 'destino10' });
  assert.equal(carpeta, c.R);
  assert.deepStrictEqual(norma(['B/src/A.cs'], carpeta).lista, [path.join(c.B, 'src/A.cs')]);
  // el guion, pedido desde la otra carpeta: llega a la firma con la lista resuelta (la de la destino), sin rechazarla
  const r = marker(h, 'coord10', ['adhoc', 'set', pedido({ allowedFiles: ['B/src/A.cs'] }), '--for-session', 'destino10'], { cwd: otro.R });
  assert.match(r.stderr, /la lista \(1 archivos\): B\/src\/A\.cs/);
  // desde el repo de quien pide, la misma entrada no vale: allá no hay grupo
  assert.ok(norma(['B/src/A.cs'], otro.R).problema);
});

test('T12 Delegacion_VariosRepos_HermanosDeclarados_SeDelega — @story-8.316 @ac-8', () => {
  const c = tresRepos('t12-316');
  const ow = require(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'));
  const palabras = (allowedFiles) => ['marker.js', 'adhoc', 'set', pedido({ allowedFiles })];
  // dos hermanos declarados por delegación: no se niegan por ser de varios repos, sin el click de la persona. Llegan al
  // aviso a la persona, que en la prueba no tiene canal: ahí frena, y es lo último que mira
  const h = tmp('home-');
  const r = marker(h, 's12', ['adhoc', 'set', pedido({ allowedFiles: ['B/src/A.cs', 'F/src/x.tsx'] })], { cwd: c.R, delegadaPor: 'coord' });
  assert.match(r.stderr, /sin aviso a la persona/);
  assert.doesNotMatch(r.stderr, /varios repos|no por delegación/);
  // y `pasaDelCupoDelegado`, que mira lo mismo antes del cuadro, tampoco la frena por ser de varios repos
  assert.equal(ow.pasaDelCupoDelegado(palabras(['B/src/A.cs', 'F/src/x.tsx']), 3, c.R), null);
  // una ampliación delegada que suma un hermano: contiene entera la firmada, tampoco se niega por los repos
  const h2 = tmp('home-');
  conCarril(h2, 's12b', { allowedFiles: [path.join(c.R, 'docs/a.md')], via: 'delegacion' });
  const amp = marker(h2, 's12b', ['adhoc', 'set', pedido({ allowedFiles: ['docs/a.md', 'B/src/A.cs'] })], { cwd: c.R, delegadaPor: 'coord' });
  assert.match(amp.stderr, /sin aviso a la persona/);
  assert.doesNotMatch(amp.stderr, /varios repos|no por delegación/);
  // un repo al lado que no es hermano declarado no entra por delegación, ni sumado a un hermano
  repo(c.raiz, 'Z');
  const h4 = tmp('home-');
  const z = marker(h4, 's12z', ['adhoc', 'set', pedido({ allowedFiles: ['B/src/A.cs', 'Z/src/a.cs'] })], { cwd: c.R, delegadaPor: 'coord' });
  assert.notEqual(z.status, 0);
  assert.match(z.stderr, /Z no está en repo_group de R/);
  assert.ok(!fs.existsSync(path.join(estado(h4), 'adhoc', 's12z.json')));
  // sin la carpeta de la sesión destino, una entrada `<Nombre>/…` no se puede resolver: el guion no abre nada
  const h3 = tmp('home-');
  const sinCarpeta = marker(h3, 'coord12', ['adhoc', 'set', pedido({ allowedFiles: ['B/src/A.cs'] }), '--for-session', 'desconocida12'], { cwd: c.R, delegadaPor: 'coord12' });
  assert.equal(sinCarpeta.status, 2, sinCarpeta.stderr);
  assert.match(sinCarpeta.stderr, /no sé la carpeta de la sesión desconocida12/);
  assert.ok(!fs.existsSync(path.join(estado(h3), 'adhoc', 'desconocida12.json')));
  // una lista de un solo repo se delega como siempre
  assert.equal(ow.pasaDelCupoDelegado(palabras(['docs/a.md']), 3, c.R), null);
  assert.equal(ow.pasaDelCupoDelegado(palabras(['B/src/A.cs']), 3, c.R), null);
});

test('T13 Firma_VariosRepos_CualquierViaDeLaPersona — @story-8.316 @ac-8', () => {
  const c = tresRepos('t13-316');
  const lista2 = pedido({ allowedFiles: ['B/src/A.cs', 'F/src/x.tsx'] });
  for (const via of ['click', 'terminal', 'ventana', 'mensaje']) {
    const h = tmp('home-');
    const r = marker(h, `s13${via}`, ['adhoc', 'set', lista2], { cwd: c.R, via });
    assert.equal(r.status, 0, `${via}: ${r.stderr}`);
    assert.ok(fs.existsSync(path.join(estado(h), 'adhoc', `s13${via}.json`)), via);
    assert.doesNotMatch(r.stderr, /sólo el click de la persona, nunca la delegación/, via);
  }
});

/** Corre `comando` en una terminal simulada (pty) y contesta «firmo» cuando la pide; null en Windows. */
function enTerminal(home, comando, respuesta = 'firmo') {
  if (process.platform === 'win32') return null;
  const py = [
    'import os, sys, pty, select',
    'resp = os.environ.pop("RESPUESTA_TTY", "")',
    'pid, fd = pty.fork()',
    'if pid == 0:',
    '    os.execvpe(sys.argv[1], sys.argv[1:], os.environ)',
    'out = b""',
    'enviada = False',
    'while True:',
    '    r, _, _ = select.select([fd], [], [], 20)',
    '    if not r: break',
    '    try: d = os.read(fd, 4096)',
    '    except OSError: break',
    '    if not d: break',
    '    out += d',
    '    if not enviada and "firmo".encode() in out:',
    '        os.write(fd, (resp + "\\n").encode()); enviada = True',
    '_, st = os.waitpid(pid, 0)',
    'sys.stdout.write(out.decode("utf8", "replace"))',
    'sys.exit(os.waitstatus_to_exitcode(st))',
  ].join('\n');
  const env = { ...process.env, HOME: home, USERPROFILE: home, RESPUESTA_TTY: respuesta, PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH}` };
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'NODE_OPTIONS', 'CI', 'TF_BUILD', 'GITHUB_ACTIONS']) delete env[k];
  const r = spawnSync('python3', ['-c', py, 'bash', '-c', comando], { encoding: 'utf8', env: conCuentaVacia(env), timeout: 60000, cwd: home });
  return r.error ? null : r;
}

test('T16 Respaldo_PegadoTalCual_SeAcepta — @story-8.316 @ac-11', { skip: process.platform === 'win32' }, () => {
  const c = tresRepos('t16-316');
  const h = tmp('home-');
  // sin la firma: imprime el comando de la terminal, con la forma <Nombre>/<ruta>
  const r = marker(h, 's16', ['adhoc', 'set', pedido({ allowedFiles: ['B/src/A.cs', 'F/src/x.tsx'] })], { cwd: c.R });
  assert.notEqual(r.status, 0);
  const renglon = r.stderr.split('\n').find((l) => /--terminal --for-session s16/.test(l));
  assert.ok(renglon, r.stderr);
  assert.match(renglon, /"allowedFiles":\["B\/src\/A\.cs","F\/src\/x\.tsx"\]/);
  assert.doesNotMatch(renglon, /\.\.\//);
  // pegado tal cual en la terminal de la persona: se acepta y queda declarado. El renglón nombra el guion por su ruta
  // estable de la instalación (8.319), que esta casa de prueba no tiene: se pega apuntando al guion de este repo, con el
  // resto del renglón igual
  const pegado = renglon.trim().replace(/^node\s+("[^"]*marker\.js"|\S*marker\.js)/, `node "${MARKER}"`);
  assert.notStrictEqual(pegado, renglon.trim(), `el renglón no empieza por el guion: ${renglon}`);
  const t = enTerminal(h, pegado);
  if (!t) return;
  assert.equal(t.status, 0, t.stdout);
  // el resumen que lee la persona pone los repos antes del motivo
  const resumen = t.stdout.split('\n').find((l) => /en 2 repos: B \(1\), F \(1\)/.test(l));
  assert.ok(resumen && resumen.indexOf('2 repos') < resumen.indexOf('arreglo del combo'), t.stdout);
  assert.deepStrictEqual(leerCarril(h, 's16').allowedFiles, [path.join(c.B, 'src/A.cs'), path.join(c.F, 'src/x.tsx')]);
  assert.equal(leerCarril(h, 's16').via, 'terminal');
});

test('T17 HermanoConSesionViva_SeNiega — @story-8.316 @ac-12', () => {
  const c = tresRepos('t17-316');
  const h = tmp('home-');
  // otra sesión con su carpeta en B, que anduvo recién
  const dir = path.join(h, '.claude', 'projects', c.B.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'viva17.jsonl'), `${JSON.stringify({ type: 'user', cwd: c.B, message: { role: 'user', content: 'hola' } })}\n`);
  const r = marker(h, 's17', ['adhoc', 'set', pedido({ allowedFiles: ['B/src/A.cs'] })], { cwd: c.R, via: 'click' });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /la sesión viva17 está viva en B.*anduvo hace \d+ min/);
  assert.ok(!fs.existsSync(path.join(estado(h), 'adhoc', 's17.json')));
});

test('T20 Porton_DosRepos_ListaYCupo — @story-8.316 @ac-15', () => {
  const c = tresRepos('t20-316');
  const h = tmp('home-');
  const listaB = path.join(c.B, 'src/a.js');
  const listaF = path.join(c.F, 'src/b.js');
  const state = conCarril(h, 's20', { allowedFiles: [listaB, listaF], maxFiles: 1, cwd: c.R });
  // un archivo no listado de cualquiera de los dos repos frena
  for (const [dir, f] of [[c.B, path.join(c.B, 'src/otro.js')], [c.F, path.join(c.F, 'src/otro.js')]]) {
    const v = ev(state, 's20', f, dir);
    assert.equal(v.verdict.action, 'block', f);
    assert.equal(v.verdict.kind, 'adhoc-out-of-list', f);
    assert.doesNotMatch(v.message, /ampliar la lista no alcanza/);
  }
  // el cupo suma los dos repos: con uno ya tocado en B, el segundo archivo de código (en F) pasa el tope
  escribir(c.B, 'src/a.js', 'cambio\n');
  conCarril(h, 's20', { allowedFiles: [listaB, listaF], maxFiles: 1, files: [listaB], cwd: c.R });
  const cupo = ev(state, 's20', listaF, c.F);
  assert.equal(cupo.verdict.action, 'block', JSON.stringify(cupo.verdict));
  assert.notEqual(cupo.verdict.kind, 'adhoc-out-of-list');
  // un archivo de un repo al lado que no está en el grupo: el texto lo dice
  const Z = repo(c.raiz, 'Z');
  const vz = ev(state, 's20', path.join(Z, 'src/z.js'), Z);
  assert.equal(vz.verdict.kind, 'adhoc-out-of-list');
  assert.match(vz.message, /Ese archivo es de el repo Z, que no vale como hermano de R \(Z no está en repo_group de R.*ampliar la lista no alcanza/);
});

test('T24 Guias_DicenLaForma — @story-8.316 @ac-18', () => {
  const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
  for (const [rel, frases] of [
    ['guides/coordination.md', [/<Nombre>\/<ruta>/, /rama principal del remoto/, /en los dos sentidos/, /se firma y se delega como una de un solo repo/, /no entra por ninguna vía/, /adhoc test --repo/]],
    ['guides/coordination.en.md', [/<Name>\/<path>/, /remote's main branch/, /both\s+ways/, /signed and delegated like a single-repo one/, /gets in by no route/, /adhoc test --repo/]],
    ['guides/owner-signatures.md', [/<Nombre>\/<ruta>/, /rama principal del remoto/, /en los dos\s+sentidos/, /se\s+delega\s+igual/, /no entra en la\s+lista por ninguna vía/, /adhoc test --repo/]],
  ]) {
    const t = leer(rel);
    for (const re of frases) assert.match(t, re, `${rel}: ${re}`);
  }
  // la decisión vieja (sólo el click o la terminal para varios repos) no queda escrita
  for (const rel of ['guides/coordination.md', 'guides/owner-signatures.md']) assert.doesNotMatch(leer(rel), /de más de un repo no se delega|pero no se delega: lo firmás sólo con tu click/, rel);
});

// ── lo que encontró el pase adversarial (8.316) ─────────────────────────────────────────────────────────────────────

test('P1 Grupo_FormasDeYaml_SeLeenTodas — @story-8.316 @ac-2', () => {
  const e = RG().entradasDe;
  assert.deepStrictEqual(e('repo_group:\n- A\n- B\n'), ['A', 'B'], 'guiones sin sangría');
  assert.deepStrictEqual(e('repo_group:\n  - A\n  # el del frente\n  - B\n'), ['A', 'B'], 'un comentario entre guiones');
  assert.deepStrictEqual(e('repo_group:\n  - A\n\n  - B\notra: 1\n'), ['A', 'B'], 'un renglón en blanco');
  assert.deepStrictEqual(e('repo_group:\n  - A  # el back\n  - "B"\n'), ['A', 'B'], 'un comentario al final');
  assert.deepStrictEqual(e('repo_group: # los hermanos\n  - A\n'), ['A'], 'un comentario después de la llave');
  assert.deepStrictEqual(e('repo_group: [A, "B"] # en línea\n'), ['A', 'B']);
  assert.strictEqual(e('otra: 1\n'), null);
  assert.strictEqual(e('repo_group:\notra: 1\n'), null);
});

test('P2 Lista_CarpetaComunAlLado_NoEsUnHermano — @story-8.316 @ac-5', () => {
  const c = tresRepos('p2-316');
  // una carpeta común (no es un repo) al lado de R, fuera del grupo: `docs/nuevo.md` es una carpeta nueva de R
  fs.mkdirSync(path.join(c.raiz, 'docs'));
  assert.deepStrictEqual(norma(['docs/nuevo.md'], c.R).lista, [path.join(c.R, 'docs/nuevo.md')]);
  // y su código se cuenta con el prefijo, como una carpeta de R
  fs.mkdirSync(path.join(c.raiz, 'tests'));
  assert.strictEqual(lista().esCodigoRel('tests/A.cs', { cwd: c.R }), false);
});

test('P3 Lista_PedidaPorUnEnlace_NombraLasRutasDelRepo — @story-8.316 @ac-11', () => {
  const c = tresRepos('p3-316');
  const enlace = path.join(tmp('p3-enlace-'), 'R');
  fs.symlinkSync(c.R, enlace);
  const n = norma(['src/a.js', 'B/src/A.cs'], enlace);
  assert.ok(n.lista, n.problema);
  assert.deepStrictEqual(n.lista.map((f) => lista().relDeLaLista(f, enlace, n.hermanos)).sort(), ['B/src/A.cs', 'src/a.js']);
});

// ── ampliar la lista firmada sin otra firma ─────────────────────────────────────────────

// 🔴 Falla con: ampliar la lista firmada pedía siempre otra firma, aunque la nueva sumara un archivo al mismo repo y no
// nombrara nada sensible. Ahora va sin firma con las tres condiciones y el aviso; si falla una, sigue la firma.
test('T60 AmpliarSinFirma_LasTresCondiciones', () => {
  const raiz = tmp('t60-');
  const dir = repo(raiz, 'producto');
  const otro = repo(raiz, 'otro');
  const L = lista();
  const a = (rel, d = dir) => path.join(d, rel);
  const actual = { reason: 'arreglo del combo de clientes', maxFiles: 5, datos: 'sin-cambio', via: 'ventana', allowedFiles: [a('src/a.js')] };
  const sinRiesgo = () => null;
  const pide = (o = {}) => L.ampliacionSinFirma({ actual, nueva: [a('src/a.js'), a('src/b.js')], reason: actual.reason, datos: 'sin-cambio', riesgo: sinRiesgo, otraSesion: false, firmaVigente: true, ...o });
  // las tres condiciones: pasa, y dice qué suma
  const ok = pide();
  assert.strictEqual(ok.ok, true, ok.motivo);
  assert.deepStrictEqual(ok.agregados, [a('src/b.js')]);
  // también la firmada por delegación de la coordinadora
  assert.strictEqual(pide({ actual: { ...actual, via: 'delegacion' } }).ok, true);
  // no contiene entera a la firmada
  assert.match(pide({ nueva: [a('src/b.js')] }).motivo, /no contiene entera/);
  // más de 5 en total
  assert.match(pide({ nueva: ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => a(`src/${n}.js`)) }).motivo, /5/);
  // algo sensible o de riesgo alto (lo dice la lectura del riesgo de la lista); y si no se puede leer, tampoco
  assert.match(pide({ riesgo: () => ({ regla: 'controles', archivo: a('src/b.js') }) }).motivo, /riesgo alto/);
  assert.match(pide({ riesgo: () => { throw new Error('x'); } }).motivo, /riesgo alto/);
  // lo demás del carril no cambia: el motivo, el cupo, los datos, una maqueta nueva, el sobre cupo
  assert.strictEqual(pide({ reason: 'otro arreglo distinto' }).ok, false);
  assert.strictEqual(pide({ maxFiles: 3 }).ok, false);
  assert.strictEqual(pide({ datos: 'cambia-permisos' }).ok, false);
  assert.strictEqual(pide({ maqueta: { file: 'm.png' } }).ok, false);
  assert.strictEqual(pide({ sobreCupo: true }).ok, false);
  // sin sumar nada, sin lista firmada, o una abierta sin firma («hecho y avisado»)
  assert.strictEqual(pide({ nueva: [a('src/a.js')] }).ok, false);
  assert.strictEqual(pide({ actual: null }).ok, false);
  assert.strictEqual(pide({ actual: { ...actual, via: 'avisado' } }).ok, false);
  // el arreglo de un rojo de CI se agranda sólo con su firma
  assert.match(pide({ actual: { ...actual, ciRojo: { pedido: 12, control: 'pruebas' } } }).motivo, /rojo de CI/);
  // un archivo de otro repo, o fuera de todo repo: sigue la firma
  assert.strictEqual(pide({ nueva: [a('src/a.js'), a('src/x.js', otro)] }).ok, false);
  assert.strictEqual(pide({ nueva: [a('src/a.js'), '/opt/tycon-no-existe/x.js'] }).ok, false);
  // la pide otra sesión (--for-session, la coordinadora), o la lista ya no tiene su firma vigente: sigue la firma
  assert.match(pide({ otraSesion: true }).motivo, /otra sesión/);
  assert.strictEqual(pide({ otraSesion: undefined }).ok, false);
  assert.match(pide({ firmaVigente: false }).motivo, /firma vigente/);
  // un archivo de la CI o del despliegue no se suma sin firma
  for (const rel of ['.github/workflows/ci.yml', 'azure-pipelines.yml', 'pipelines/deploy.yml', '.gitlab-ci.yml']) {
    assert.match(pide({ nueva: [a('src/a.js'), a(rel)] }).motivo, /CI o del despliegue/, rel);
  }
  // la lectura del riesgo de verdad: un archivo de las firmas del arnés no se suma sin firma
  const sensible = L.ampliacionSinFirma({ actual, nueva: [a('src/a.js'), a('scripts/lib/signatures.js')], reason: actual.reason, datos: 'sin-cambio', otraSesion: false, firmaVigente: true });
  assert.strictEqual(sensible.ok, false, 'sumó un archivo sensible sin firma');
});

// La declaración ampliada sin firma conserva la hora de la firma de la lista (el portón la busca en el registro) y anota
// lo que sumó; una firma nueva la cambia.
test('T61 AmpliarSinFirma_ConservaLaFirmaYAnotaLaAmpliacion', () => {
  const L = lista();
  const existing = { firmadaEn: '2026-11-21T10:00:00.000Z', ampliaciones: [{ at: '2026-11-21T10:30:00.000Z', agregados: ['src/b.js'] }] };
  const c = L.camposDeLaFirma({ existing, sinFirma: true, agregados: ['src/c.js'], ahora: '2026-11-21T11:00:00.000Z' });
  assert.strictEqual(c.firmadaEn, '2026-11-21T10:00:00.000Z');
  assert.deepStrictEqual(c.ampliaciones.map((x) => x.agregados), [['src/b.js'], ['src/c.js']]);
  const firmada = L.camposDeLaFirma({ existing, sinFirma: false, ahora: '2026-11-21T11:00:00.000Z' });
  assert.strictEqual(firmada.firmadaEn, '2026-11-21T11:00:00.000Z');
  assert.deepStrictEqual(firmada.ampliaciones, existing.ampliaciones);
  assert.deepStrictEqual(L.camposDeLaFirma({ existing: null, sinFirma: false, ahora: 'x' }), { firmadaEn: 'x' });
});

// Sin aviso entregado a la persona, la ampliación que cumple las tres condiciones sigue pidiendo la firma.
test('T62 AmpliarSinFirma_SinAviso_SigueLaFirma', () => {
  const raiz = tmp('t62-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  assert.equal(marker(h, 's62', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js'] })], { cwd: dir, ventana: true }).status, 0);
  const antes = leerCarril(h, 's62');
  const r = marker(h, 's62', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js', 'src/b.js'] })], { cwd: dir });
  assert.notEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /cumple para ir sin firma, pero el aviso a la persona no salió/);
  assert.deepStrictEqual(leerCarril(h, 's62').allowedFiles, antes.allowedFiles);
});

// 🔴 Falla con: la prueba con guion delante (`test-x.js`, la forma que usa el propio arnés) frenada como fuera de la
// lista del camino corto, aunque sea la prueba de un archivo listado (T-841).
test('T63 Lista_PruebaConGuionDelante_TestX', () => {
  const raiz = tmp('t63-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  const state = conCarril(h, 's63', { allowedFiles: [path.join(dir, 'scripts/mutation-check.js'), path.join(dir, 'src/run.py')] });
  for (const rel of ['scripts/tests/test-mutation-check.js', 'tests/test-run.py', 'tests/test_run.py']) {
    assert.notEqual(ev(state, 's63', path.join(dir, rel), dir).verdict.kind, 'adhoc-out-of-list', rel);
  }
  // otro nombre, o el guion fuera de una carpeta de pruebas, sigue fuera
  for (const rel of ['scripts/tests/test-otro.js', 'scripts/test-mutation-check.js']) {
    assert.equal(ev(state, 's63', path.join(dir, rel), dir).verdict.kind, 'adhoc-out-of-list', rel);
  }
});

// 🔴 Falla con: el carril nuevo de una sesión en otra copia arrastra en `files`, `rutas` y `bases` los del carril
// anterior, con su marca de riesgo y sus constancias: el freno de guardar pide pruebas de la copia equivocada (T-851).
// Abrir en otra copia abre un segundo carril a la par y el de la primera queda entero: no hay reemplazo, ni aviso de
// cambio de copia, ni nada nuevo en el estante. Lo que ya estaba guardado en el estante sigue volviendo al abrir en esa
// copia (T-1284).
test('T64 CarrilNuevoEnOtraCopia_NoArrastraLoDeLaAnterior', () => {
  const raiz = tmp('t64-');
  const a = repo(raiz, 'copia-a');
  const b = repo(raiz, 'copia-b');
  const h = tmp('home-');
  const estante = path.join(estado(h), 'adhoc-shelf');
  const enElEstante = () => { try { return fs.readdirSync(estante); } catch (_) { return []; } };
  assert.equal(marker(h, 's64', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js'] })], { cwd: a, ventana: true }).status, 0);
  const deA = escribir(a, 'src/a.js');
  const deLaCopiaA = { files: [deA], rutas: [deA], riesgoAlto: { regla: 'rutas-sensibles', archivo: path.join(a, 'src/auth/x.js') },
    revisores: { huella: 'de-a' }, pase: { huella: 'de-a' }, pruebas: { huella: 'de-a' }, frenoDatos: { at: 'de-a' }, datosPermitido: { via: 'click', at: 'de-a' } };
  fs.writeFileSync(path.join(estado(h), 'adhoc', 's64.json'), JSON.stringify({ ...leerCarril(h, 's64'), ...deLaCopiaA }));
  const r = marker(h, 's64', ['adhoc', 'set', pedido({ allowedFiles: ['src/b.js'] })], { cwd: b, ventana: true });
  assert.equal(r.status, 0, r.stderr);
  // el segundo carril, con su número `<sesión>~<copia>`, nace limpio
  const elDeB = io.carrilDeLaSesion(estado(h), 's64', { cwd: b });
  assert.ok(elDeB && elDeB.carril && elDeB.numero !== 's64', `abre un segundo carril en la copia b: ${JSON.stringify(elDeB)}`);
  const nuevo = elDeB.carril;
  assert.deepStrictEqual(nuevo.files, [], 'files no trae lo de la otra copia');
  assert.deepStrictEqual(nuevo.rutas || [], [], 'rutas no trae lo de la otra copia');
  assert.ok(!Object.keys(nuevo.bases || {}).includes(a), `bases no trae la otra copia: ${Object.keys(nuevo.bases || {})}`);
  for (const k of ['riesgoAlto', 'revisores', 'pase', 'pruebas', 'frenoDatos', 'datosPermitido']) assert.strictEqual(nuevo[k], undefined, `${k} es del carril de la otra copia`);
  // el de la copia a no se reemplaza: sigue con lo suyo, sin aviso de cambio de copia y sin pasar por el estante
  const primero = leerCarril(h, 's64');
  for (const [k, v] of Object.entries(deLaCopiaA)) assert.deepStrictEqual(primero[k], v, `${k} sigue en el carril de la copia a`);
  assert.doesNotMatch(r.stderr, /cambiás de copia/, 'no hay reemplazo que avisar');
  assert.strictEqual(ultimoLog(h).otraCopia, undefined);
  assert.strictEqual(ultimoLog(h).carril, elDeB.numero, 'adhoc.log nombra el carril nuevo');
  assert.deepStrictEqual(enElEstante(), [], 'el estante no recibe nada nuevo');
  // en la misma copia, agrandar la lista conserva lo anotado (como hasta ahora), en su carril
  const deB = escribir(b, 'src/b.js');
  fs.writeFileSync(elDeB.archivo, JSON.stringify({ ...nuevo, files: [deB], rutas: [deB], revisores: { huella: 'de-b' } }));
  const r2 = marker(h, 's64', ['adhoc', 'set', pedido({ allowedFiles: ['src/b.js', 'src/c.js'] })], { cwd: b, ventana: true });
  assert.equal(r2.status, 0, r2.stderr);
  assert.doesNotMatch(r2.stderr, /cambiás de copia/, 'en la misma copia no avisa');
  assert.strictEqual(ultimoLog(h).otraCopia, undefined);
  const mismo = io.carrilDeLaSesion(estado(h), 's64', { cwd: b });
  assert.strictEqual(mismo.numero, elDeB.numero, 'el mismo carril de la copia b');
  assert.deepStrictEqual(mismo.carril.files, [deB]);
  assert.deepStrictEqual(mismo.carril.rutas, [deB]);
  assert.deepStrictEqual(mismo.carril.revisores, { huella: 'de-b' });
  assert.ok(Object.keys(mismo.carril.bases || {}).includes(b));
  // volver a la copia a es su propio carril, que nunca se fue: conserva todo lo suyo, también lo de los datos
  const r3 = marker(h, 's64', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js'] })], { cwd: a, ventana: true });
  assert.equal(r3.status, 0, r3.stderr);
  const vuelta = leerCarril(h, 's64');
  assert.deepStrictEqual(vuelta.files, [deA], 'lo tocado en la copia sigue');
  for (const k of ['revisores', 'pase', 'pruebas']) assert.deepStrictEqual(vuelta[k], { huella: 'de-a' }, `${k} sigue con su huella`);
  assert.ok(vuelta.riesgoAlto, 'la marca de riesgo sigue');
  for (const k of ['frenoDatos', 'datosPermitido']) assert.deepStrictEqual(vuelta[k], deLaCopiaA[k], `${k} sigue: es de esta copia`);
  assert.deepStrictEqual(io.carrilDeLaSesion(estado(h), 's64', { cwd: b }).carril.revisores, { huella: 'de-b' }, 'el de la copia b sigue con lo suyo');
  assert.deepStrictEqual(enElEstante(), [], 'el estante sigue sin nada nuevo');
  // 🔴 T-1284: lo que ya estaba guardado en el estante (de una versión anterior) vuelve al abrir en esa copia, con su huella;
  // lo de los datos no se guarda ni vuelve. Ya devuelto, sale del estante
  const h2 = tmp('home-');
  fs.mkdirSync(path.join(estado(h2), 'adhoc-shelf'), { recursive: true });
  fs.writeFileSync(path.join(estado(h2), 'adhoc-shelf', 's64v.json'), JSON.stringify([{ repos: [b], at: new Date().toISOString(),
    guardado: { files: [deB], rutas: [deB], riesgoAlto: { regla: 'rutas-sensibles', archivo: path.join(b, 'src/auth/y.js') }, revisores: { huella: 'de-b' }, pase: { huella: 'de-b' }, pruebas: { huella: 'de-b' } } }]));
  const r4 = marker(h2, 's64v', ['adhoc', 'set', pedido({ allowedFiles: ['src/b.js'] })], { cwd: b, ventana: true });
  assert.equal(r4.status, 0, r4.stderr);
  const devuelto = leerCarril(h2, 's64v');
  assert.deepStrictEqual(devuelto.files, [deB], 'lo tocado en la copia vuelve');
  for (const k of ['revisores', 'pase', 'pruebas']) assert.deepStrictEqual(devuelto[k], { huella: 'de-b' }, `${k} vuelve con su huella`);
  assert.ok(devuelto.riesgoAlto, 'la marca de riesgo vuelve');
  for (const k of ['frenoDatos', 'datosPermitido']) assert.strictEqual(devuelto[k], undefined, `${k} no vuelve`);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(estado(h2), 'adhoc-shelf', 's64v.json'), 'utf8')), [], 'ya devuelto, sale del estante');
});

// 🔴 Falla con: la coordinadora que, de fábrica (el perfil no nombra adhoc-lane), abre con el guion un camino corto sobre
// código de un producto; o que no abre uno de riesgo bajo (sólo pruebas y documentación).
test('T-1026 Delegado_DeFabrica_SoloRiesgoBajo — el guion del carril', () => {
  const dir = repo(tmp('tf-'), 'producto');
  const comun = marker(tmp('home-'), 'sf1', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js'] })], { cwd: dir, delegadaPor: 'coord', deFabrica: true });
  assert.notEqual(comun.status, 0);
  assert.match(comun.stderr, /sólo un camino corto de riesgo bajo/);
  // con un perfil que nombra adhoc-lane la coordinadora sí lo abre: la negativa de arriba es la de fábrica
  const nombrado = marker(tmp('home-'), 'sf3', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js'] })], { cwd: dir, delegadaPor: 'coord' });
  assert.doesNotMatch(nombrado.stderr, /riesgo bajo/);
  assert.match(nombrado.stderr, /sin aviso a la persona/, 'llega al mismo lugar que el de riesgo bajo');
  // el de riesgo bajo no se niega por el riesgo: llega al aviso a la persona (sin canal en la prueba, ahí frena)
  const bajo = marker(tmp('home-'), 'sf2', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.test.js', 'docs/a.md'] })], { cwd: dir, delegadaPor: 'coord', deFabrica: true });
  assert.doesNotMatch(bajo.stderr, /riesgo bajo/);
  assert.match(bajo.stderr, /sin aviso a la persona/);
});

// T65 🔴 Falla con: el cazador de un camino corto que no puede escribir su sonda en el `repo/` de su laboratorio (un git
// propio, que la lista tomaba por un repo que no nombra): su lente queda sin medir y el pase sale «no medido» (T-1092)
test('T65 Lista_LaboratorioDelCazador_Pasa — el de hunter-lab pasa; uno con el nombre y sin la marca, no', () => {
  const raiz = tmp('t65-');
  const dir = repo(raiz, 'producto');
  escribir(dir, 'src/a.js');
  git(dir, 'add', '.');
  commitear(dir, 'a');
  const h = tmp('home-');
  const lista1 = [path.join(dir, 'src/a.js')];
  const per = conCarril(h, 'per', { allowedFiles: lista1 });
  const del = conCarril(h, 'del', { allowedFiles: lista1, via: 'delegacion' });
  const hunterLab = require(path.join(SCRIPTS, 'hunter-lab.js'));
  const n = hunterLab.nuevo({ repo: dir, rev: 'HEAD' });
  assert.equal(n.error, undefined, n.error);
  const falso = fs.realpathSync(fs.mkdtempSync(path.join(hunterLab.raizDeLaboratorios(), 'tycon-lab.')));
  execFileSync('git', ['init', '-q', '-b', 'main', path.join(falso, 'repo')]);
  try {
    const sonda = path.join(fs.realpathSync(n.repo), 'src', 'sonda.js');
    for (const [state, sid] of [[per, 'per'], [del, 'del']]) {
      assert.notEqual(ev(state, sid, sonda, dir).verdict.kind, 'adhoc-out-of-list', `${sid}: la sonda en el laboratorio`);
      assert.equal(porConsola(state, sid, dir, sh`echo x > ${sonda}`), null, `${sid}: por la consola también`);
      // un archivo nuevo con el nombre de un laboratorio, adentro de uno: manda el de afuera
      assert.notEqual(ev(state, sid, path.join(fs.realpathSync(n.repo), 'tycon-lab.cfg'), dir).verdict.kind, 'adhoc-out-of-list', `${sid}: tycon-lab.cfg adentro`);
      assert.equal(ev(state, sid, path.join(falso, 'repo', 'a.js'), dir).verdict.kind, 'adhoc-out-of-list', `${sid}: el laboratorio falso frena`);
      // la carpeta de las constancias del pase en el camino corto: evidencia, pasa sin nombrarla
      const constancia = path.join(dir, '.advisors', 'pipeline-runs', 'adversarial-sin-corrida', 'step-05b-probes', 'caza-x', 'COMO-SE-CORRIO.txt');
      assert.notEqual(ev(state, sid, constancia, dir).verdict.kind, 'adhoc-out-of-list', `${sid}: la constancia del cazador`);
    }
    assert.equal(lista().esLaboratorioDeCazador(path.join(falso, 'repo', 'a.js')), false);
  } finally {
    hunterLab.borrar(n.lab);
    fs.rmSync(falso, { recursive: true, force: true });
  }
});

// T66 🔴 Falla con: un repo de verdad (sin remotos) al que alguien le escribe la marca de un laboratorio, y que pasa la
// lista del carril como si fuera uno: la excepción del laboratorio no abre escritura donde no se debe (T-1092)
test('T66 Lista_MarcaEscritaEnUnRepoDeVerdad_Frena — fuera de la raíz, copia enlazada o repo/ enlazado', () => {
  const raiz = tmp('t66-');
  const dir = repo(raiz, 'producto');
  escribir(dir, 'src/a.js');
  git(dir, 'add', '.');
  commitear(dir, 'a');
  const h = tmp('home-');
  const lista1 = [path.join(dir, 'src/a.js')];
  const del = conCarril(h, 'del', { allowedFiles: lista1, via: 'delegacion' });
  const hunterLab = require(path.join(SCRIPTS, 'hunter-lab.js'));
  const marcar = (lab) => fs.writeFileSync(path.join(lab, hunterLab.MARCA), JSON.stringify({ lab: path.basename(lab), at: new Date().toISOString() }));
  // (1) un repo sin remotos con la marca, en una carpeta con el nombre pero fuera de la raíz de laboratorios
  const fueraDeLaRaiz = path.join(raiz, 'tycon-lab.falso1');
  execFileSync('git', ['init', '-q', '-b', 'main', path.join(fueraDeLaRaiz, 'repo')]);
  marcar(fueraDeLaRaiz);
  // (2) una copia enlazada (worktree) del producto puesta en la raíz de laboratorios, con la marca
  const conCopia = fs.realpathSync(fs.mkdtempSync(path.join(hunterLab.raizDeLaboratorios(), 'tycon-lab.')));
  git(dir, 'worktree', 'add', '-q', path.join(conCopia, 'repo'));
  marcar(conCopia);
  // (3) un laboratorio cuyo repo/ es un enlace al producto, con la marca
  const conEnlace = fs.realpathSync(fs.mkdtempSync(path.join(hunterLab.raizDeLaboratorios(), 'tycon-lab.')));
  fs.symlinkSync(dir, path.join(conEnlace, 'repo'));
  marcar(conEnlace);
  const deVerdad = hunterLab.nuevo({ repo: dir, rev: 'HEAD' });
  assert.equal(deVerdad.error, undefined, deVerdad.error);
  try {
    for (const lab of [fueraDeLaRaiz, conCopia, conEnlace]) {
      const destino = path.join(lab, 'repo', 'src', 'b.js');
      assert.equal(lista().esLaboratorioDeCazador(destino), false, `${lab}: no es un laboratorio`);
      assert.equal(ev(del, 'del', destino, dir).verdict.kind, 'adhoc-out-of-list', `${lab}: frena`);
    }
    // (4) adentro del .git de un laboratorio de verdad: el commondir que lo injerta sobre el producto, por la herramienta
    // y por la consola
    const commondir = path.join(fs.realpathSync(deVerdad.repo), '.git', 'commondir');
    assert.equal(lista().esLaboratorioDeCazador(commondir), false, 'el .git del laboratorio');
    assert.equal(ev(del, 'del', commondir, dir).verdict.kind, 'adhoc-out-of-list', 'commondir frena');
    assert.notEqual(porConsola(del, 'del', dir, `echo ${path.join(dir, '.git')} > ${commondir}`), null, 'commondir por la consola frena');
    // (5) una copia enlazada del producto puesta adentro de un laboratorio de verdad, al lado de su repo/
    git(dir, 'worktree', 'add', '-q', path.join(deVerdad.lab, 'wt'));
    const enLaCopia = path.join(fs.realpathSync(deVerdad.lab), 'wt', 'src', 'b.js');
    assert.equal(lista().esLaboratorioDeCazador(enLaCopia), false, 'la copia adentro del laboratorio');
    assert.equal(ev(del, 'del', enLaCopia, dir).verdict.kind, 'adhoc-out-of-list', 'la copia adentro frena');
  } finally {
    git(dir, 'worktree', 'remove', '--force', path.join(conCopia, 'repo'));
    if (fs.existsSync(path.join(deVerdad.lab, 'wt'))) git(dir, 'worktree', 'remove', '--force', path.join(deVerdad.lab, 'wt'));
    for (const d of [conCopia, conEnlace]) fs.rmSync(d, { recursive: true, force: true });
    hunterLab.borrar(deVerdad.lab);
  }
});

// T67 Lista_MayusculasDelDisco_NoCuentan
// 🔴 Falla con: comparar la lista con las letras como vinieron. En Windows y en la Mac el disco no distingue mayúsculas: la
//    lista pedida con `C:\Windows\TEMP\…` (la de `os.tmpdir()`) frenaba el mismo archivo cuando git lo daba como
//    `C:\Windows\Temp\…` (T-1112, bash-write-git-other-copy en Windows). Las dos se llevan a las letras que tiene el disco.
//    En un disco que sí distingue mayúsculas (Linux) no hay nada que probar: la otra forma es otra ruta.
test('T67 Lista_MayusculasDelDisco_NoCuentan', (t) => {
  const { fueraDeLaLista } = require(path.join(SCRIPTS, 'lib', 'adhoc-list.js'));
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mayus-')));
  try {
    const repo = path.join(base, 'RepoMayus');
    fs.mkdirSync(path.join(repo, 'Src'), { recursive: true });
    execFileSync('git', ['init', '-q', repo]);
    const archivo = path.join(repo, 'Src', 'Uno.js');
    fs.writeFileSync(archivo, 'x\n');
    if (!fs.existsSync(archivo.toLowerCase())) { t.skip('el disco distingue mayúsculas'); return; }
    // la lista con otras letras; el archivo y su repo, con las del disco
    assert.equal(fueraDeLaLista({ lista: [archivo.toLowerCase()], filePath: archivo, real: archivo, repoRoot: repo }), null);
    assert.equal(fueraDeLaLista({ lista: [archivo], filePath: archivo.toUpperCase(), real: archivo.toUpperCase(), repoRoot: repo.toUpperCase() }), null);
    // otro archivo del mismo repo sigue afuera
    fs.writeFileSync(path.join(repo, 'Src', 'Dos.js'), 'x\n');
    const fuera = fueraDeLaLista({ lista: [archivo.toLowerCase()], filePath: path.join(repo, 'Src', 'Dos.js'), real: path.join(repo, 'Src', 'Dos.js'), repoRoot: repo });
    assert.ok(fuera && /no está en la lista/.test(fuera.motivo), JSON.stringify(fuera));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('T68 Lista_ConstanciaDelDueño_FirmaLoGuardado_Pasa (T-1181)', () => {
  const p = conPapeleo('t68');
  // una guía del pedido guardada antes del carril: está en la punta y fuera de la lista
  escribir(p.dir, 'guides/guia.md', 'guía\n');
  git(p.dir, 'add', '.');
  commitear(p.dir, 'guía');
  const enLaPunta = git(p.dir, 'rev-parse', 'HEAD:guides/guia.md');
  const huella = (reglas) => require('crypto').createHash('sha256').update(reglas.map((x) => `${x.path}\t${x.blob}\n`).sort().join('')).digest('hex');
  const poner = (reglas, nombre) => {
    const h = huella(reglas);
    const rel = `.github/control-changes/${nombre || h}.json`;
    escribir(p.dir, rel, JSON.stringify({ hash: h, rules: reglas, at: '2026-12-14', by: 'dueño' }));
    return rel;
  };
  // la del dueño: la regla de la lista y la guía con su blob de la punta (y una ruta borrada)
  const buena = [{ path: 'scripts/ci/control.js', blob: 'f00' }, { path: 'guides/guia.md', blob: enLaPunta }, { path: 'scripts/ci/viejo.js', blob: 'borrado' }];
  assert.strictEqual(p.fuera(poner(buena)), null);
  // la guía con otro blob que el de la punta: firma algo que no está guardado
  assert.notStrictEqual(p.fuera(poner([buena[0], { path: 'guides/guia.md', blob: 'abc' }])), null);
  // «borrado» de una ruta que la punta tiene
  assert.notStrictEqual(p.fuera(poner([buena[0], { path: 'guides/guia.md', blob: 'borrado' }])), null);
  // con otro nombre que su hash
  assert.notStrictEqual(p.fuera(poner(buena, 'otro')), null);
  // un hash que sus reglas no dan
  const rel = `.github/control-changes/${'0'.repeat(64)}.json`;
  escribir(p.dir, rel, JSON.stringify({ hash: '0'.repeat(64), rules: buena }));
  assert.notStrictEqual(p.fuera(rel), null);
  // una ruta con un salto de línea que correría las respuestas de git a la regla siguiente
  escribir(p.dir, 'scripts/ci/otro.js', 'otro\n');
  git(p.dir, 'add', '.');
  commitear(p.dir, 'otro');
  const deOtro = git(p.dir, 'rev-parse', 'HEAD:scripts/ci/otro.js');
  assert.notStrictEqual(p.fuera(poner([buena[0], { path: 'guides/guia.md\nHEAD:scripts/ci/otro.js', blob: enLaPunta }, { path: 'guides/ajena.md', blob: deOtro }])), null);
  // sin blob en una regla ajena
  assert.notStrictEqual(p.fuera(poner([buena[0], { path: 'guides/guia.md' }].map((x) => ({ ...x, blob: x.blob || undefined })))), null);
  // «borrado» de una ruta que la punta tiene, escrita de otra forma: git no la encuentra y no es un borrado (el pase)
  for (const otra of ['guides/./guia.md', 'guides//guia.md', 'guides/guia.md/']) {
    assert.notStrictEqual(p.fuera(poner([buena[0], { path: otra, blob: 'borrado' }])), null, otra);
  }
});

// T69 Lista_LoQueLaRamaYaGuardo_SePideAntesDeLaFirma
// 🔴 Falla con: un carril pedido sobre una rama que ya guardó cambios contra main que la lista no nombra: la firma salía con
// la lista corta, y al empujar el freno contaba todo el diff contra main y pedía otra firma sobre cupo y otra por la lista
// (T-1340). Se frena antes de pedir la firma, con la lista completa y el cupo para repedirlo una vez.
test('T69 Lista_LoQueLaRamaYaGuardo_SePideAntesDeLaFirma (T-1340)', () => {
  const raiz = tmp('t69-');
  const dir = repo(raiz, 'producto');
  const h = tmp('home-');
  git(dir, 'checkout', '-q', '-b', 'pedido');
  escribir(dir, 'src/x.js');
  escribir(dir, 'src/y.js');
  git(dir, 'add', '.');
  commitear(dir, 'lo del pedido');
  // lo de la copia principal sin guardar no es de la rama: no se pide (puede ser de la persona)
  escribir(dir, 'src/suelto.js');
  const corta = marker(h, 's69', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js'] })], { cwd: dir, ventana: true });
  assert.equal(corta.status, 2, corta.stderr);
  assert.match(corta.stderr, /la rama ya guardó contra main 2 archivo\(s\) que la lista no nombra/);
  assert.match(corta.stderr, /"allowedFiles": \["src\/a\.js","src\/x\.js","src\/y\.js"\]\n/);
  assert.doesNotMatch(corta.stderr, /cupo de 8|maxFiles/);
  assert.doesNotMatch(corta.stderr, /suelto/);
  assert.ok(!fs.existsSync(path.join(estado(h), 'adhoc', 's69.json')), 'sin firma no abre');
  // lo de la rama con un cupo pedido menor: el pedido para repedir lleva el cupo que hace falta
  const sinCupo = marker(h, 's69', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js'], maxFiles: 1 })], { cwd: dir, ventana: true });
  assert.equal(sinCupo.status, 2, sinCupo.stderr);
  assert.match(sinCupo.stderr, /y un cupo de 3/);
  assert.match(sinCupo.stderr, /"maxFiles": 3/);
  // con todo lo de la rama en la lista, el cupo corto lo frena la lista misma, sin hablar de la rama
  const listaLarga = marker(h, 's69', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js', 'src/x.js', 'src/y.js'], maxFiles: 1 })], { cwd: dir, ventana: true });
  assert.equal(listaLarga.status, 2, listaLarga.stderr);
  assert.doesNotMatch(listaLarga.stderr, /la rama ya guardó/);
  // con la lista completa, abre con una sola firma
  const completa = marker(h, 's69', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js', 'src/x.js', 'src/y.js'] })], { cwd: dir, ventana: true });
  assert.equal(completa.status, 0, completa.stderr);
  assert.equal(leerCarril(h, 's69').allowedFiles.length, 3);
  // desde una subcarpeta con lo guardado más arriba, la lista sugerida va desde la raíz, con --repo: se puede repedir
  // tal cual (Fable, dos vueltas)
  escribir(dir, 'web/w.js');
  const hs = tmp('home-');
  const sub = marker(hs, 's69c', ['adhoc', 'set', pedido({ allowedFiles: ['w.js'] })], { cwd: path.join(dir, 'web'), ventana: true });
  assert.equal(sub.status, 2, sub.stderr);
  assert.doesNotMatch(sub.stderr, /\.\.\//);
  const sugerida = /Lista completa: "allowedFiles": (\[.*\]), con --repo '?([^'\n]*)'?$/m.exec(sub.stderr);
  assert.ok(sugerida, sub.stderr);
  const repedido = marker(hs, 's69c', ['adhoc', 'set', pedido({ allowedFiles: JSON.parse(sugerida[1]) }), '--repo', sugerida[2]], { cwd: path.join(dir, 'web'), ventana: true });
  assert.equal(repedido.status, 0, repedido.stderr);
  fs.rmSync(path.join(dir, 'web'), { recursive: true });
  // lo que ya entró a main en el remoto (sin traer main a mano) no se pide: se trae main antes de medir (Fable)
  git(dir, 'push', '-q', 'origin', 'pedido');
  const otro = path.join(raiz, 'otro');
  execFileSync('git', ['clone', '-q', path.join(raiz, 'producto-origen.git'), otro]);
  git(otro, 'merge', '-q', '--ff-only', 'origin/pedido');
  git(otro, 'push', '-q', 'origin', 'main');
  const yaEntro = marker(tmp('home-'), 's69d', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js'] })], { cwd: dir, ventana: true });
  assert.equal(yaEntro.status, 0, yaEntro.stderr);
  // en main, sin nada guardado contra main, la lista corta abre como siempre
  const h2 = tmp('home-');
  git(dir, 'checkout', '-q', 'main');
  const enMain = marker(h2, 's69b', ['adhoc', 'set', pedido({ allowedFiles: ['src/a.js'] })], { cwd: dir, ventana: true });
  assert.equal(enMain.status, 0, enMain.stderr);
});

// T-1455: una sesión pidió el camino corto con 3 archivos mientras su copia tenía otros 6 cambiados sin guardar; los guardó
// entre el pedido y el click, y la firma de 3 ya no alcanzó: el dueño firmó de nuevo, por 9.
// 🔴 mutación: midiendo sólo lo ya guardado en commits, el primer pedido pasa con la copia cambiada y la firma queda corta.
//    Contándolo también en la copia principal, los cambios sueltos de una persona frenan un pedido que no los toca.
test('T74 Lista_LoCambiadoSinGuardar_SePideAntesDeLaFirma (T-1455)', () => {
  const raiz = tmp('t74-');
  const principal = repo(raiz, 'producto');
  const h = tmp('home-');
  // la copia de trabajo aparte de una tarea: lo que tiene cambiado es de ella
  const dir = path.join(raiz, 'producto--wt-tarea');
  git(principal, 'worktree', 'add', '-q', '-b', 'pedido', dir);
  // uno que git ya sigue, cambiado; y uno nuevo, sin seguir: ninguno guardado todavía
  fs.appendFileSync(path.join(dir, 'README.md'), 'cambiado\n');
  escribir(dir, 'src/nuevo.js');
  const corta = marker(h, 's74', ['adhoc', 'set', pedido({ allowedFiles: ['src/otro.js'] })], { cwd: dir, ventana: true });
  assert.equal(corta.status, 2, corta.stderr);
  assert.match(corta.stderr, /la copia ya tiene cambiados sin guardar 2 archivo\(s\) que la lista no nombra, y el freno los cuenta al guardar: no pedí la firma/);
  assert.match(corta.stderr, /"allowedFiles": \["src\/otro\.js","README\.md","src\/nuevo\.js"\]\n/);
  assert.ok(!fs.existsSync(path.join(estado(h), 'adhoc', 's74.json')), 'sin firma no abre');
  // con la lista completa abre con una firma, y guardar después lo de la copia no pide otra
  const completa = marker(h, 's74', ['adhoc', 'set', pedido({ allowedFiles: ['src/otro.js', 'README.md', 'src/nuevo.js'] })], { cwd: dir, ventana: true });
  assert.equal(completa.status, 0, completa.stderr);
  git(dir, 'add', '.');
  commitear(dir, 'lo que estaba sin guardar');
  // en la copia principal, los cambios sueltos pueden ser de la persona: no se piden, como siempre
  fs.appendFileSync(path.join(principal, 'README.md'), 'de la persona\n');
  escribir(principal, 'src/suelto.js');
  const enLaPrincipal = marker(tmp('home-'), 's74p', ['adhoc', 'set', pedido({ allowedFiles: ['src/otro.js'] })], { cwd: principal, ventana: true });
  assert.equal(enLaPrincipal.status, 0, enLaPrincipal.stderr);
  const otraVez = marker(h, 's74', ['adhoc', 'set', pedido({ allowedFiles: ['src/otro.js', 'README.md', 'src/nuevo.js'] })], { cwd: dir, ventana: true });
  assert.equal(otraVez.status, 0, otraVez.stderr);
});

// T-1459: un camino corto sumó tres controles nuevos; la prueba conjunta pidió después el archivo de los dueños del código
// y el inventario de controles, que no estaban en la lista: dos firmas más del dueño.
// 🔴 mutación: sin el aviso, la lista con un control nuevo y sin esos dos archivos llega a la firma tal cual.
test('T75 Lista_ControlNuevo_PideElInventarioYLosDuenosDesdeElPrincipio (T-1459)', () => {
  const raiz = tmp('t75-');
  const dir = repo(raiz, 'producto');
  const abs = (rel) => path.join(fs.realpathSync(dir), rel);
  const conoce = (r, rel) => rel === 'scripts/ci/viejo.js';
  const riesgo = (rels) => (rels[0].startsWith('scripts/ci/') ? { value: true, rule: 'controles', file: rels[0] } : { value: false });
  const pide = (rels) => lista().loQuePideUnControlNuevo(rels.map(abs), { conoce, riesgo });
  // un repo sin inventario de controles no avisa nada
  assert.strictEqual(pide(['scripts/ci/nuevo.js']), null);
  escribir(dir, 'scripts/ci/controls-from-base.json');
  // un control nuevo sin los dos archivos: los pide
  const r = pide(['scripts/ci/nuevo.js', 'src/a.js']);
  assert.deepStrictEqual(r.controles, [abs('scripts/ci/nuevo.js')]);
  assert.deepStrictEqual(r.faltan, [abs('scripts/ci/controls-from-base.json'), abs('.github/CODEOWNERS')]);
  // con uno de los dos, pide el otro; con los dos, nada
  assert.deepStrictEqual(pide(['scripts/ci/nuevo.js', '.github/CODEOWNERS']).faltan, [abs('scripts/ci/controls-from-base.json')]);
  assert.strictEqual(pide(['scripts/ci/nuevo.js', '.github/CODEOWNERS', 'scripts/ci/controls-from-base.json']), null);
  // un gancho nuevo cuenta aunque la regla del riesgo todavía no lo reconozca; un control que el repo ya conoce, una
  // prueba, una guía o un archivo común nuevo, no
  assert.deepStrictEqual(pide(['scripts/hooks/freno-nuevo.js']).controles, [abs('scripts/hooks/freno-nuevo.js')]);
  assert.strictEqual(pide(['scripts/ci/viejo.js']), null);
  assert.strictEqual(pide(['scripts/tests/nuevo.test.js', 'guides/nueva.md', 'src/nuevo.js']), null);
  // sin poder saber si el repo lo conoce, no avisa
  assert.strictEqual(lista().loQuePideUnControlNuevo([abs('scripts/ci/nuevo.js')], { conoce: () => { throw new Error('git no contestó'); }, riesgo }), null);
  assert.strictEqual(lista().loQuePideUnControlNuevo([abs('scripts/ci/nuevo.js')], {}), null);
  // por el comando: no llega a la firma, y dice la lista para pedirlo una sola vez
  const h = tmp('home-');
  git(dir, 'add', '.');
  commitear(dir, 'el inventario');
  git(dir, 'push', '-q', 'origin', 'main');
  const corta = marker(h, 's75', ['adhoc', 'set', pedido({ allowedFiles: ['scripts/hooks/freno-nuevo.js'] })], { cwd: dir, ventana: true });
  assert.equal(corta.status, 2, corta.stderr);
  assert.match(corta.stderr, /la lista nombra un control nuevo \(scripts\/hooks\/freno-nuevo\.js\) y no nombra scripts\/ci\/controls-from-base\.json ni \.github\/CODEOWNERS: no pedí la firma/);
  assert.match(corta.stderr, /"allowedFiles": \["\.github\/CODEOWNERS","scripts\/ci\/controls-from-base\.json","scripts\/hooks\/freno-nuevo\.js"\]/);
  assert.ok(!fs.existsSync(path.join(estado(h), 'adhoc', 's75.json')), 'sin firma no abre');
});

// ── T70-T73: la lista deja de frenar de más (T-1521, T-1447, T-1519) ────────────────────────────────────────────────

// 🔴 Falla con: tomar un puesto (otra copia del mismo repo, al lado del checkout principal) por un repo de al lado: el
// freno decía «no vale como hermano» y «ampliar la lista no alcanza» de un archivo del propio repo (T-1521).
test('T70 Porton_OtraCopiaDelMismoRepo_NoEsUnRepoDeAlLado (T-1521)', () => {
  const c = tresRepos('t70-316', { grupo: false });
  const slot = path.join(c.raiz, 'R--slot-1');
  git(c.R, 'worktree', 'add', '-q', '-b', 'puesto', slot);
  const h = tmp('home-');
  for (const cwd of [slot, c.R]) {
    const state = conCarril(h, 's70', { allowedFiles: [path.join(slot, 'src/a.js')], cwd });
    const v = ev(state, 's70', path.join(slot, 'src/otro.js'), slot);
    assert.equal(v.verdict.kind, 'adhoc-out-of-list', JSON.stringify(v.verdict));
    assert.doesNotMatch(v.message, /no vale como hermano|ampliar la lista no alcanza/, `desde ${cwd}`);
    // un repo de al lado que no vale como hermano lo sigue diciendo
    const vb = ev(state, 's70', path.join(c.B, 'src/z.js'), c.B);
    assert.match(vb.message, /Ese archivo es de el repo B, que no vale como hermano de R .*ampliar la lista no alcanza/, `desde ${cwd}`);
  }
});

// 🔴 Falla con: pedir en la lista el archivo de diferencias de la maqueta anotada: el freno de guardar manda a declarar
// ahí las diferencias «sin firma», y el portón de edición lo negaba por no estar en la lista (T-1521).
test('T71 Lista_DiferenciasDeLaMaquetaAnotada_Pasan (T-1521)', () => {
  const raiz = tmp('t71-');
  const R = repo(raiz, 'R');
  const h = tmp('home-');
  const mockupFile = escribir(R, 'docs/maqueta.html', '<html></html>\n');
  const differences = path.join(R, 'docs/maqueta-diferencias.md');
  const base = { allowedFiles: [path.join(R, 'src/a.tsx')], cwd: R };
  const state = conCarril(h, 's71', { ...base, mockup: { file: mockupFile } });
  assert.equal(ev(state, 's71', differences, R).verdict.action, 'pass', 'las diferencias de la maqueta anotada pasan');
  // otro archivo con ese final, o el de otra maqueta, sigue la lista
  for (const rel of ['docs/otra-diferencias.md', 'maqueta-diferencias.md', 'docs/maqueta-diferencias.md.js']) {
    assert.equal(ev(state, 's71', path.join(R, rel), R).verdict.kind, 'adhoc-out-of-list', rel);
  }
  // un enlace con ese nombre no es ese archivo: lleva a otro
  if (process.platform !== 'win32') {
    const destino = escribir(R, 'src/b.tsx');
    fs.symlinkSync(destino, differences);
    assert.equal(ev(state, 's71', differences, R).verdict.kind, 'adhoc-out-of-list', 'un enlace con el nombre de las diferencias');
    fs.rmSync(differences);
  }
  // sin maqueta anotada, el archivo es uno más
  conCarril(h, 's71', base);
  assert.equal(ev(state, 's71', differences, R).verdict.kind, 'adhoc-out-of-list', 'sin maqueta anotada');
  // al guardar tampoco cuenta como fuera de la lista
  const L = lista();
  const args = { lista: base.allowedFiles, filePath: differences, real: differences, repoRoot: R };
  assert.equal(L.fueraDeLaLista({ ...args, maqueta: mockupFile }), null);
  assert.ok(L.fueraDeLaLista(args));
  assert.ok(L.fueraDeLaLista({ ...args, maqueta: 'docs/maqueta.html' }), 'una maqueta sin su ruta entera no exime nada');
});

// 🔴 Falla con: frenar la historia del arreglo por estar en otro repo (el de las historias) que no vale como hermano: con
// el camino corto abierto en el repo del código no se podía corregir la historia, y ampliar la lista no alcanzaba (T-1447).
test('T72 Lista_HistoriaDeOtroRepo_Pasa (T-1447)', () => {
  const c = tresRepos('t72-316', { grupo: false });
  const h = tmp('home-');
  const STORY = '---\nstory: "10.9"\nepic: "10"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n';
  const story = escribir(c.B, 'historias/story-10.9.md', STORY);
  const note = escribir(c.B, 'historias/notas.md', '# notas\n');
  const code = escribir(c.B, 'src/z.js');
  const own = escribir(c.R, 'specs/story-1.1.md', STORY);
  git(c.B, 'add', '.');
  commitear(c.B, 'la historia');
  const loose = escribir(c.B, 'historias/story-suelta.md', STORY);
  for (const via of [undefined, 'delegacion']) {
    const state = conCarril(h, 's72', { allowedFiles: [path.join(c.R, 'src/a.js')], cwd: c.R, ...(via ? { via } : {}) });
    assert.equal(ev(state, 's72', story, c.B).verdict.action, 'pass', `la historia de otro repo pasa (${via || 'persona'})`);
    for (const [f, cwd, que] of [[note, c.B, 'un texto que no es una historia'], [code, c.B, 'código de otro repo'],
      [path.join(c.B, 'historias/story-nueva.md'), c.B, 'una historia que todavía no existe'], [loose, c.B, 'una historia que su repo no tiene guardada'], [own, c.R, 'una historia del repo de la lista']]) {
      const v = ev(state, 's72', f, cwd);
      assert.equal(v.verdict.action, 'block', `${que} (${via || 'persona'})`);
      assert.equal(v.verdict.kind, 'adhoc-out-of-list', `${que} (${via || 'persona'})`);
    }
  }
  // otra copia de un repo de la lista es ese repo: su historia sigue la lista
  const copy = path.join(c.raiz, 'R--wt-x');
  git(c.R, 'worktree', 'add', '-q', '-b', 'copia', copy);
  const inCopy = escribir(copy, 'specs/story-1.2.md', STORY);
  const L = lista();
  assert.ok(L.fueraDeLaLista({ lista: [path.join(c.R, 'src/a.js')], filePath: inCopy, real: inCopy, repoRoot: copy }));
  assert.equal(L.fueraDeLaLista({ lista: [path.join(c.R, 'src/a.js')], filePath: story, real: story, repoRoot: c.B }), null);
  // una lista que no cae en ningún repo no exime la historia de nadie
  assert.ok(L.fueraDeLaLista({ lista: [path.join(tmp('suelta-'), 'a.js')], filePath: story, real: story, repoRoot: c.B }));
  // un enlace con nombre de historia no pasa por historia
  if (process.platform !== 'win32') {
    const link = path.join(c.B, 'historias/story-enlace.md');
    fs.symlinkSync(code, link);
    assert.ok(L.fueraDeLaLista({ lista: [path.join(c.R, 'src/a.js')], filePath: link, real: code, repoRoot: c.B }));
  }
});

// 🔴 Falla con: tomar en silencio `<OtroRepo>/<ruta>` por una carpeta nueva del repo cuando ese repo no está al lado: la
// firma del dueño salía con rutas que no existen y la sesión quedaba sin poder editar ni guardar (T-1519).
test('T73 Lista_PrimerTramoEsOtroRepoDeLaMaquina_SeNiegaAntesDeLaFirma (T-1519)', () => {
  const raiz = tmp('t73-');
  const R = repo(raiz, 'R');
  fs.mkdirSync(path.join(raiz, 'grupo'));
  const other = repo(path.join(raiz, 'grupo'), 'Otro--wt-x');
  const h = tmp('home-');
  const L = lista();
  const loose = [{ entrada: 'Otro--wt-x/azure-pipelines.yml', carpeta: 'Otro--wt-x' }, { entrada: 'specs/h.md', carpeta: 'specs' }];
  assert.deepStrictEqual(L.deOtroRepo(loose, { raiz }), [{ ...loose[0], repo: other }]);
  assert.deepStrictEqual(L.deOtroRepo(loose, { raiz: null }), [], 'sin raíz de repos no se niega nada');
  // una raíz que no se puede leer no niega nada, y lo dice
  const notices = [];
  assert.deepStrictEqual(L.deOtroRepo(loose, { raiz: path.join(raiz, 'no-existe'), avisos: notices }), []);
  assert.match(notices.join('\n'), /no pude leer la raíz de los repos .*no-existe/);
  assert.deepStrictEqual(L.normalizar(['Otro--wt-x/azure-pipelines.yml', 'README.md'], { cwd: R }).sinCarpeta, [loose[0]]);
  const before = process.env.TYCON_REPOS_ROOT;
  process.env.TYCON_REPOS_ROOT = raiz;
  try {
    const r = marker(h, 's73', ['adhoc', 'set', pedido({ allowedFiles: ['Otro--wt-x/azure-pipelines.yml', 'src/a.js'] })], { cwd: R, via: 'click' });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /«Otro--wt-x\/azure-pipelines\.yml»: no existe en .*nombre de otro repo .*no está al lado de éste.*sesión parada en ese repo/s);
    assert.ok(!fs.existsSync(path.join(estado(h), 'adhoc', 's73.json')), 'no abre ni firma nada');
    // una carpeta nueva de verdad sigue como siempre
    const fresh = marker(h, 's73', ['adhoc', 'set', pedido({ allowedFiles: ['specs/h.md', 'src/a.js'] })], { cwd: R, via: 'click' });
    assert.equal(fresh.status, 0, fresh.stderr);
    // y con la carpeta creada en el repo, la entrada es de este repo
    fs.mkdirSync(path.join(R, 'Otro--wt-x'));
    const h2 = tmp('home-');
    const made = marker(h2, 's73b', ['adhoc', 'set', pedido({ allowedFiles: ['Otro--wt-x/azure-pipelines.yml', 'src/a.js'] })], { cwd: R, via: 'click' });
    assert.equal(made.status, 0, made.stderr);
  } finally {
    if (before === undefined) delete process.env.TYCON_REPOS_ROOT; else process.env.TYCON_REPOS_ROOT = before;
  }
});

// 🔴 Falla con: las pruebas de la vuelta anterior del pase, que el arnés aparta a `step-05b-probes-anteriores/<hora>/` al
// lanzar la siguiente, contadas fuera de la lista (un `.txt`, un `.ps1.txt`), mientras las de la vigente pasan (T-2136).
// La carpeta apartada vale lo mismo que la vigente, nada más: el código en `.advisors/` fuera de ellas sigue contando.
test('P12 Lista_PruebasDeLaVueltaApartada_SonEvidencia_ElCodigoSueltoNo (T-2136)', () => {
  const L = lista();
  const dir = repo(tmp('p12-'), 'producto');
  const sin = '.advisors/pipeline-runs/adversarial-sin-corrida';
  const enLaLista = [path.join(dir, 'tools/alta.sql')];
  for (const rel of [`${sin}/step-05b-probes-anteriores/2026-12-22T21-25-00/caza-a/COMO-SE-CORRIO.txt`,
    `${sin}/step-05b-probes-anteriores/2026-12-22T21-25-00/caza-a/sonda.ps1.txt`,
    `${sin}/step-05b-probes-anteriores/2026-12-22T21-25-00/verifica-1/sonda.py.txt`,
    `${sin}/step-05b-probes/caza-b/sonda.ps1.txt`]) {
    assert.strictEqual(L.esPapeleo(rel), true, rel);
    assert.strictEqual(L.fueraDeLaLista({ lista: enLaLista, filePath: path.join(dir, rel), repoRoot: dir }), null, rel);
  }
  for (const rel of ['.advisors/consulta.js', '.advisors/borrar.sql', `${sin}/step-05b-probes-anteriores/suelto.txt`,
    `${sin}/otra-carpeta/sonda.ps1`]) {
    assert.strictEqual(L.esPapeleo(rel), false, `${rel}: no es la carpeta de una vuelta`);
    assert.ok(L.fueraDeLaLista({ lista: enLaLista, filePath: path.join(dir, rel), repoRoot: dir }), `${rel} sigue fuera de la lista`);
  }
});
