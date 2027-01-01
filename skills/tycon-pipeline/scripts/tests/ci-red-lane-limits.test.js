'use strict';
/**
 * ci-red-lane-limits.test.js — los huecos del arreglo de la CI en rojo (historia 9.2, T-555): el carril sin revisores no
 * abre sobre la lista completa de riesgo alto, lo pida quien lo pida; un pedido no tiene más de 2 arreglos por este carril
 * ni más de 3 archivos entre todos; y el cierre de un camino corto común lanza de fondo la espera de la CI de su rama.
 * Cada caso arma su casa, su repo y su origen en carpetas temporales: nada lee la casa real ni sale a la red.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

process.env.TYCON_PACKS_DEFAULT = 'all';
const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const lane = require(path.join(SCRIPTS, 'lib', 'ci-red-lane.js'));
const espera = require(path.join(SCRIPTS, 'lib', 'pr-build-wait.js'));
const saveBrake = require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
const firmas = require(path.join(RAIZ, 'scripts', 'lib', 'signatures.js'));
const { conVentana } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'window-passed.js'));
const MARKER = path.join(SCRIPTS, 'marker.js');
// Niega la lectura en todos los sistemas, y la escritura donde los permisos frenan.
const NA = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'no-access.js'));

const FECHA = '2026-12-06T10:00:00Z';
const git = (d, ...a) => spawnSync('git', ['-C', d, '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', '-c', 'maintenance.auto=false', ...a],
  { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA } });
function tmp(t, p) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
  // `adhoc clear` deja de fondo la espera de la CI, que nace parada en el repo y lee su remoto. En Windows no se borra una
  // carpeta con un proceso adentro (EPERM): se reintenta hasta que la espera termina, unos segundos
  t.after(() => { try { fs.chmodSync(d, 0o755); } catch (_) { /* ya no está */ } fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  return d;
}
function escribir(dir, rel, txt = 'x\n') {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), txt);
}

/**
 * Un repo con su origen y la rama del pedido ya empujada, con `archivos` en la base; una casa con la espera de la
 * compilación de `s1` en rojo sobre el pedido `numero`. `nombre`: la carpeta del repo (dos mundos pueden llamarse igual).
 */
function mundo(t, { numero = 17, nombre = 'backend', archivos = {} } = {}) {
  const raiz = tmp(t, 'ci-topes-');
  const origen = path.join(raiz, `${nombre}-origen.git`);
  const repo = path.join(raiz, nombre);
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', origen]);
  spawnSync('git', ['init', '-q', '-b', 'main', repo]);
  git(repo, 'remote', 'add', 'origin', origen);
  escribir(repo, 'plugin.json', JSON.stringify({ name: 'X', version: '1.0.0' }));
  for (const n of ['a', 'b', 'c', 'd']) escribir(repo, `src/${n}.js`);
  for (const [rel, txt] of Object.entries(archivos)) escribir(repo, rel, txt);
  escribir(repo, '.tycon/ci-local-checks.json', JSON.stringify({ checks: [{ name: 'Manifest check', run: ['node', '$TYCON_HARNESS_DIR/scripts/ci/check-plugin-manifests.js', '--repo', '.'] }] }));
  git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'base'); git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'checkout', '-q', '-b', 'story/9.2');
  escribir(repo, 'src/e.js');
  git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'la historia'); git(repo, 'push', '-q', 'origin', 'story/9.2');
  const commit = git(repo, 'rev-parse', 'HEAD').stdout.trim();
  const home = tmp(t, 'ci-topes-casa-');
  const state = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'pr-build-wait'), { recursive: true });
  fs.writeFileSync(path.join(state, 'pr-build-wait', 's1-resultado.json'), JSON.stringify({ storyId: '9.2', estado: 'rojo',
    pedidos: [{ repo, nombre, numero, rama: 'story/9.2', commit, veredicto: 'rojo', etapa: 'Backend CI · Package' }] }));
  return { repo, home, state, commit, numero };
}
const abs = (m, ...rels) => rels.map((r) => path.join(m.repo, r));
const abrir = (m, rels, o = {}) => lane.validarApertura({ stateDir: m.state, sesion: 's1', pedido: m.numero, control: 'Manifest check', allowedFiles: abs(m, ...rels), tope: firmas.TOPE_CI_ROJO, ...o });
const entorno = (m, sid = 's1') => { const env = { ...process.env, HOME: m.home, USERPROFILE: m.home, CLAUDE_CODE_SESSION_ID: sid }; delete env.NODE_OPTIONS; return env; };
/** `marker.js adhoc set --ci-red` con la ventana de una persona (o la delegación de `delegadaPor`). */
function pedirPorTerminal(m, rels, { delegadaPor } = {}) {
  const args = [MARKER, 'adhoc', 'set', '--ci-red', String(m.numero), '--check', 'Manifest check', '--reason', 'arregla el manifiesto del pedido', '--data', 'sin-cambio'];
  for (const r of rels) args.push('--file', r);
  return spawnSync(process.execPath, args, { cwd: m.repo, encoding: 'utf8', env: conVentana(entorno(m), delegadaPor ? { delegadaPor } : {}) });
}
const carril = (m, sid = 's1') => { try { return JSON.parse(fs.readFileSync(path.join(m.state, 'adhoc', `${sid}.json`), 'utf8')); } catch (_) { return null; } };
const renglones = (m, archivo) => { try { return fs.readFileSync(path.join(m.state, archivo), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };
const registro = (m) => lane.leerRegistro(m.state, m.repo, m.numero);
const POR_OTRO_LADO = /esto no va por el arreglo de la CI: abrilo como camino corto común, que pide revisores y pase/;

// ── riesgo alto ──────────────────────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: abrir el arreglo sin revisores con una migración porque lo pidió una persona.
test('CiRedLane_Migracion_ConPersona_NoAbre (T1) @story-9.2 @ac-1', (t) => {
  const m = mundo(t, { archivos: { 'db/migrations/0042_x.sql': 'ALTER TABLE t ADD c int;\n' } });
  const r = pedirPorTerminal(m, ['db/migrations/0042_x.sql']);
  assert.notStrictEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /db\/migrations\/0042_x\.sql/);
  assert.match(r.stderr, /regla: porton-instalador-migracion/);
  assert.match(r.stderr, POR_OTRO_LADO);
});

// 🔴 Falla con: una regla de la lista completa de riesgo alto que el carril deja pasar (sólo base de datos, permisos y
//    pagos), o una lectura que falla tomada como «sin riesgo».
test('CiRedLane_ListaCompletaDeRiesgoAlto_NoAbre (T2) @story-9.2 @ac-1', (t) => {
  const PROD = 'stages:\n  - stage: prod\n    jobs: []\n';
  const m = mundo(t, { archivos: {
    'src/payment/Cobro.cs': '// x\n', 'config/credentials.json': '{}\n', 'scripts/production/deploy.js': '// x\n',
    'pipelines/deploy.yml': PROD, 'build/pipelines/deploy.yml': PROD, '.githooks/pre-commit': '#!/bin/sh\n',
    'src/core/loader.js': '// x\n', 'tools/controles/check-x.js': '// x\n', 'scripts/ci/check-y.js': '// x\n', 'scripts/lib/signatures.js': '// x\n',
    '.tycon/advisors.yaml': 'deep_review_always_paths: [src/core/**]\n',
    'scripts/ci/controls-from-base.json': JSON.stringify({ controls: [{ script: 'tools/controles/check-x.js' }] }),
  } });
  // pagos, por delegación de la coordinadora: no abre, con la regla y el archivo
  const pago = pedirPorTerminal(m, ['src/payment/Cobro.cs'], { delegadaPor: 'coordinadora' });
  assert.notStrictEqual(pago.status, 0, pago.stderr);
  assert.match(pago.stderr, /regla: rutas-sensibles, src\/payment\/Cobro\.cs/);
  // una regla por archivo: cada uno llega hasta `riesgoDeArchivos` y dice la suya
  for (const [rel, regla, nombra] of [['config/credentials.json', 'rutas-sensibles', 'config/credentials.json'], ['build/pipelines/deploy.yml', 'produccion', 'build/pipelines/deploy.yml'],
    ['.githooks/pre-commit', 'porton-instalador-migracion', '.githooks/pre-commit'], ['src/core/loader.js', 'superficie-compartida', 'src/core/loader.js'],
    ['tools/controles/check-x.js', 'controles', 'tools/controles/check-x.js']]) {
    const r = abrir(m, [rel]);
    assert.ok(!r.ciRojo, `${rel} abrió el carril sin revisores`);
    assert.strictEqual(r.regla, regla, `${rel}: ${r.problema}`);
    assert.ok(r.problema.includes(nombra), r.problema);
    assert.match(r.problema, POR_OTRO_LADO);
  }
  // lo de producción en su carpeta, un pipeline en la raíz y lo sensible del arnés ya los frena antes su control propio
  // (lo sensible va con su firma de control; la compilación del repo no se toca por acá): tampoco abren
  assert.match(abrir(m, ['scripts/production/deploy.js']).problema, /la lista toca lo sensible \(scripts\/production\/deploy\.js\)/);
  // desde la T-574 todo scripts/ci es sensible
  assert.match(abrir(m, ['scripts/ci/check-y.js']).problema, /la lista toca lo sensible \(scripts\/ci\/check-y\.js\)/);
  assert.match(abrir(m, ['scripts/lib/signatures.js']).problema, /la lista toca lo sensible \(scripts\/lib\/signatures\.js\)/);
  assert.match(abrir(m, ['pipelines/deploy.yml']).problema, /la lista toca la compilación o los controles del repo \(pipelines\/deploy\.yml\)/);
  // una lectura que falla es riesgo alto: sin medir no abre. El archivo pasa a ser una carpeta (leerlo da EISDIR en
  // todos los sistemas, también con root)
  NA.sinLectura(path.join(m.repo, '.tycon', 'advisors.yaml'));
  t.after(() => { try { NA.devolver(path.join(m.repo, '.tycon', 'advisors.yaml'), 0o644); } catch (_) { /* ya se borró */ } });
  const sinLeer = abrir(m, ['src/a.js']);
  assert.strictEqual(sinLeer.regla, 'no-pude-saber', sinLeer.problema);
  assert.match(sinLeer.problema, /no pude saber si la lista toca riesgo alto/);
});

// 🔴 Falla con: la copia exacta de una plantilla oficial que abre el carril sin revisores. Esa copia sólo deja de contar al
//    medir los commits que salen en un empuje o un pedido (T-1731); el carril se abre sobre una lista de archivos.
test('CiRedLane_CopiaExactaDePlantillaOficial_NoAbre (T-1731)', (t) => {
  const riskPaths = require(path.join(SCRIPTS, 'lib', 'risk-paths.js'));
  const { ruta } = riskPaths.COPIAS_OFICIALES[0];
  const plantilla = `packs/equipo-juguete/${riskPaths.COPIAS_OFICIALES[0].plantilla}`;
  const contenido = '#!/bin/sh\n# gancho de historias de prueba\n';
  const arnes = tmp(t, 'ci-topes-arnes-');
  escribir(arnes, plantilla, contenido);
  const blob = git(arnes, 'hash-object', '--no-filters', path.join(arnes, plantilla)).stdout.trim();
  fs.writeFileSync(path.join(arnes, '.tycon-team.json'), JSON.stringify({ files: [{ path: plantilla, mode: '100644', blob }] }));
  const real = riskPaths.riesgoDeArchivos;
  riskPaths.riesgoDeArchivos = (f, o = {}) => real(f, o.salida ? { ...o, salida: { ...o.salida, arnes } } : o);
  t.after(() => { riskPaths.riesgoDeArchivos = real; });
  const m = mundo(t, { archivos: { [ruta]: contenido } });
  const r = abrir(m, [ruta]);
  assert.ok(!r.ciRojo, 'la copia exacta abrió el carril sin revisores');
  assert.strictEqual(r.regla, 'porton-instalador-migracion', r.problema);
  assert.match(r.problema, POR_OTRO_LADO);
});

// 🔴 Falla con: un pedido negado que deja el carril abierto, una apertura anotada o la negativa sin su regla.
test('CiRedLane_RiesgoAlto_NoDejaMarcadorNiApertura (T3) @story-9.2 @ac-2', (t) => {
  const m = mundo(t, { archivos: { 'db/migrations/0042_x.sql': '-- x\n' } });
  const r = pedirPorTerminal(m, ['db/migrations/0042_x.sql']);
  assert.notStrictEqual(r.status, 0, r.stderr);
  assert.strictEqual(carril(m), null, 'quedó el carril abierto');
  assert.ok(!renglones(m, 'adhoc.log').some((x) => /ADHOC_SET|ADHOC_UPDATE/.test(x.kind)), 'se anotó una apertura en adhoc.log');
  assert.deepStrictEqual(registro(m).registro.aperturas, [], 'se anotó una apertura en el pedido');
  const negadas = renglones(m, 'gates.log').filter((x) => x.name === 'ci-red-lane' && x.status === 'denied');
  assert.strictEqual(negadas.length, 1, JSON.stringify(renglones(m, 'gates.log')));
  assert.deepStrictEqual([negadas[0].reason, negadas[0].rule], ['riesgo-alto', 'porton-instalador-migracion']);
});

// ── los topes por pedido ─────────────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: un tercer arreglo sobre el mismo pedido, o una reapertura sobre el carril abierto que no cuenta.
test('CiRedLane_TercerArreglo_NoAbre (T4) @story-9.2 @ac-3', (t) => {
  const m = mundo(t);
  const uno = pedirPorTerminal(m, ['plugin.json']);
  assert.strictEqual(uno.status, 0, uno.stderr);
  // la reapertura sobre el carril ya abierto también es un arreglo
  const dos = pedirPorTerminal(m, ['plugin.json']);
  assert.strictEqual(dos.status, 0, dos.stderr);
  assert.strictEqual(registro(m).registro.aperturas.length, 2);
  const tres = abrir(m, ['plugin.json']);
  assert.ok(!tres.ciRojo);
  assert.match(tres.problema, /llegó al tope de 2 arreglos de la CI en este pedido \(#17\); lo mira una persona/);
});

// 🔴 Falla con: contar el tope de 3 archivos por arreglo y no por pedido (dos de 2 son 4 sin revisores).
test('CiRedLane_AcumuladoPasaDeTres_NoAbre (T5) @story-9.2 @ac-4', (t) => {
  const m = mundo(t);
  const uno = abrir(m, ['src/a.js', 'src/b.js']);
  assert.ok(uno.ciRojo, uno.problema);
  assert.strictEqual(lane.anotarApertura({ stateDir: m.state, ciRojo: uno.ciRojo, archivos: uno.archivos }).ok, true);
  const dos = abrir(m, ['src/c.js', 'src/d.js']);
  assert.ok(!dos.ciRojo, 'abrió con 4 archivos en el pedido');
  assert.match(dos.problema, /pasaría de 3 archivos en el pedido #17/);
  assert.match(dos.problema, /src\/a\.js, src\/b\.js/);
});

// 🔴 Falla con: comparar las rutas como se escribieron (absoluta y relativa cuentan como dos) y negar un arreglo que no pasa de 3.
test('CiRedLane_AcumuladoRepiteArchivos_Abre (T6) @story-9.2 @ac-4 @ac-9', (t) => {
  const m = mundo(t);
  const uno = abrir(m, ['src/a.js', 'src/b.js']);
  lane.anotarApertura({ stateDir: m.state, ciRojo: uno.ciRojo, archivos: uno.archivos });
  const dos = abrir(m, ['src/b.js', 'src/c.js']);
  assert.ok(dos.ciRojo, dos.problema);
  assert.deepStrictEqual(dos.archivos, ['src/b.js', 'src/c.js']);
  assert.deepStrictEqual(registro(m).registro.aperturas[0].archivos, ['src/a.js', 'src/b.js']);
});

// 🔴 Falla con: un tope que se borra al cerrar el carril, o el registro de un repo que pisa el de otro con el mismo nombre.
test('CiRedLane_Registro_SobreviveAlCierreYNoMezclaRepos (T7) @story-9.2 @ac-5', (t) => {
  const m = mundo(t);
  assert.strictEqual(pedirPorTerminal(m, ['plugin.json']).status, 0);
  const clear = spawnSync(process.execPath, [MARKER, 'adhoc', 'clear'], { cwd: m.repo, encoding: 'utf8', env: entorno(m) });
  assert.strictEqual(clear.status, 0, clear.stderr);
  assert.strictEqual(carril(m), null);
  const r = registro(m).registro;
  assert.deepStrictEqual([r.v, r.pedido, r.repo, r.aperturas.length, r.aperturas[0].commit, r.aperturas[0].archivos], [1, 17, m.repo, 1, m.commit, ['plugin.json']]);
  assert.match(lane.archivoDelRegistro(m.state, m.repo, 17), /[\\/]ci-red-lane[\\/][0-9a-f]{12}-17\.json$/);
  // otro repo con el mismo nombre y el mismo número de pedido, en otra carpeta: su registro es otro
  const otro = mundo(t);
  assert.notStrictEqual(lane.archivoDelRegistro(m.state, otro.repo, 17), lane.archivoDelRegistro(m.state, m.repo, 17));
  assert.deepStrictEqual(lane.leerRegistro(m.state, otro.repo, 17).registro.aperturas, []);
});

// 🔴 Falla con: tomar un registro roto como «sin arreglos anteriores», o abrir el carril sin poder anotar el arreglo.
test('CiRedLane_RegistroIlegibleOSinEscribir_NoAbre (T8) @story-9.2 @ac-5 @ac-6', (t) => {
  const m = mundo(t);
  const archivo = lane.archivoDelRegistro(m.state, m.repo, 17);
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  fs.writeFileSync(archivo, '{ roto');
  const roto = abrir(m, ['plugin.json']);
  assert.ok(!roto.ciRojo);
  assert.match(roto.problema, /no pude leer los arreglos anteriores de este pedido/);
  fs.rmSync(archivo);
  // negar escribir en una carpeta depende de los permisos: donde no frenan, esta parte no se mide
  if (!NA.frenan()) { t.diagnostic(`NO MEDIDO: ${NA.SIN_FRENO}`); return; }
  NA.sinEscritura(path.dirname(archivo));
  let r;
  try {
    const ok = abrir(m, ['plugin.json']);
    assert.match(lane.anotarApertura({ stateDir: m.state, ciRojo: ok.ciRojo, archivos: ok.archivos }).problema || '', /no pude anotar este arreglo en el pedido/);
    r = pedirPorTerminal(m, ['plugin.json']);
  } finally { NA.devolver(path.dirname(archivo), 0o755); }
  assert.notStrictEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /no pude anotar este arreglo en el pedido/);
  assert.strictEqual(carril(m), null, 'abrió el carril sin anotar el arreglo');
});

// ── la espera de la CI en el camino corto común ──────────────────────────────────────────────────────────────────────

/** El carril de un camino corto común de `sid`, escrito como lo deja `adhoc set`, con un archivo tocado en `m.repo`. */
function caminoComun(m, sid, extra = {}) {
  fs.mkdirSync(path.join(m.state, 'adhoc'), { recursive: true });
  // stable-data: el carril tiene que ser de ahora o el freno lo da por vencido
  const ts = new Date().toISOString();
  fs.writeFileSync(path.join(m.state, 'adhoc', `${sid}.json`), JSON.stringify({ reason: 'arregla el texto del botón', maxFiles: 3,
    files: [path.join(m.repo, 'src/a.js')], allowedFiles: [path.join(m.repo, 'src/a.js')], declaredAt: ts, lastTouch: ts, via: 'ventana', ...extra }));
}

// 🔴 Falla con: un camino corto que empuja a un pedido y cierra sin que nadie espere su CI, o un aviso que dice
//    «Historia undefined» y no trae el comando del arreglo.
test('AdhocClear_ConPedido_LanzaEsperaYAvisaElRojo (T9) @story-9.2 @ac-7', async (t) => {
  const m = mundo(t);
  caminoComun(m, 's2');
  const clear = spawnSync(process.execPath, [MARKER, 'adhoc', 'clear'], { cwd: m.repo, encoding: 'utf8', env: entorno(m, 's2') });
  assert.strictEqual(clear.status, 0, clear.stderr);
  assert.match(clear.stderr, /lancé de fondo la espera de la CI de esta rama/);
  const lanzada = renglones(m, 'gates.log').find((x) => x.name === 'pr-build-wait' && x.status === 'launched');
  assert.ok(lanzada, JSON.stringify(renglones(m, 'gates.log')));
  assert.deepStrictEqual([lanzada.origen, lanzada.ramas], ['adhoc', [{ repo: m.repo, nombre: 'backend', rama: 'story/9.2' }]]);
  // lo que hace de fondo, con la plataforma y la CI simuladas: busca el pedido abierto de la rama y lo espera
  const listar = async () => ({ ok: true, value: [{ number: 16, sourceBranch: 'otra' }, { number: 17, sourceBranch: 'story/9.2' }] });
  const leer = async () => ({ ok: true, value: { state: 'failed', stages: [{ pipeline: 'Backend CI', name: 'Package', result: 'failed' }] } });
  const r = await espera.esperarRamas({ lista: { session: 's2', ramas: lanzada.ramas }, stateDir: m.state, listar, leer, puntaDe: () => ({ sha: m.commit }), topeMs: 1000, esperaMs: 2000, cadaMs: 1, notificar: false });
  assert.strictEqual(r.estado, 'rojo');
  const resultado = JSON.parse(fs.readFileSync(path.join(m.state, 'pr-build-wait', 's2-adhoc-resultado.json'), 'utf8'));
  assert.strictEqual(resultado.origen, 'adhoc');
  assert.deepStrictEqual(resultado.pedidos.map((p) => [p.numero, p.commit, p.veredicto]), [[17, m.commit, 'rojo']]);
  assert.match(resultado.texto, /^Camino corto \(rama story\/9\.2\)/);
  assert.doesNotMatch(resultado.texto, /Historia undefined/);
  assert.match(resultado.texto, /--ci-red 17/);
  const registrado = renglones(m, 'gates.log').find((x) => x.name === 'pr-build' && x.session === 's2');
  assert.strictEqual(registrado.origen, 'adhoc');
});

// 🔴 Falla con: esperar algo sin pedido, sin empujar o sin respuesta (o colgarse esperándola), o lanzar una espera
//    para el arreglo de un rojo, que ya espera con `adhoc ci-wait`.
test('AdhocClear_NiPedidoNiRedNiArregloDelRojo_NoEspera (T10) @story-9.2 @ac-8', async (t) => {
  const m = mundo(t);
  const ramas = [{ repo: m.repo, nombre: 'backend', rama: 'story/9.2' }];
  const leer = async () => assert.fail('esperó una CI sin pedido');
  const casos = [
    ['sin-empujar', { puntaDe: () => ({ falta: true }), listar: async () => assert.fail('buscó el pedido de una rama sin empujar') }],
    ['sin-pedido', { puntaDe: () => ({ sha: m.commit }), listar: async () => ({ ok: true, value: [{ number: 16, sourceBranch: 'otra' }] }) }],
    ['no-medido', { puntaDe: () => ({ sha: m.commit }), listar: () => new Promise(() => {}) }],
    ['no-medido', { puntaDe: () => ({ problema: 'git no contestó' }), listar: async () => assert.fail('buscó el pedido sin saber la punta') }],
  ];
  for (const [reason, o] of casos) {
    fs.rmSync(path.join(m.state, 'gates.log'), { force: true });
    const inicio = Date.now();
    const r = await espera.esperarRamas({ lista: { session: 's3', ramas }, stateDir: m.state, leer, topeMs: 50, esperaMs: 2000, cadaMs: 1, notificar: false, ...o });
    assert.ok(Date.now() - inicio < 5000, 'se colgó esperando a la plataforma');
    assert.strictEqual(r.estado, 'sin-pedidos', reason);
    const saltada = renglones(m, 'gates.log').filter((x) => x.name === 'pr-build-wait' && x.status === 'skipped');
    assert.deepStrictEqual(saltada.map((x) => [x.reason, x.rama]), [[reason, 'story/9.2']], reason);
  }
  assert.ok(!fs.existsSync(path.join(m.state, 'pr-build-wait', 's3-adhoc-resultado.json')), 'dejó un resultado sin pedido que esperar');
  // el arreglo de un rojo ya espera con ci-wait: su cierre no lanza otra espera
  fs.rmSync(path.join(m.state, 'gates.log'), { force: true });
  caminoComun(m, 's4', { ciRojo: { pedido: 17, control: 'Manifest check', repo: m.repo, nombre: 'backend', rama: 'story/9.2', puntas: { [m.repo]: m.commit } } });
  const clear = spawnSync(process.execPath, [MARKER, 'adhoc', 'clear'], { cwd: m.repo, encoding: 'utf8', env: entorno(m, 's4') });
  assert.strictEqual(clear.status, 0, clear.stderr);
  assert.doesNotMatch(clear.stderr, /lancé de fondo/);
  assert.ok(!renglones(m, 'gates.log').some((x) => x.name === 'pr-build-wait'), 'lanzó una espera para el arreglo de un rojo');
});

// ── no-regresión ─────────────────────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: un arreglo sin riesgo alto, primero del pedido, que deja de abrir, o que abre sin anotar el arreglo.
test('CiRedLane_ArregloComun_AbreComoHoy (T11) @story-9.2 @ac-9', (t) => {
  const m = mundo(t);
  const r = pedirPorTerminal(m, ['plugin.json', 'src/a.js']);
  assert.strictEqual(r.status, 0, r.stderr);
  const c = carril(m);
  assert.deepStrictEqual([c.ciRojo.pedido, c.ciRojo.control, c.maxFiles], [17, 'Manifest check', firmas.TOPE_CI_ROJO]);
  assert.deepStrictEqual(registro(m).registro.aperturas.map((a) => a.archivos), [['plugin.json', 'src/a.js']]);
  assert.ok(renglones(m, 'gates.log').some((x) => x.name === 'ci-red-lane' && x.status === 'open' && x.pedido === 17));
});

// 🔴 Falla con: un camino corto común con riesgo alto que deja de abrir o que guarda sin revisores, o el arreglo de un
//    rojo que no se cierra con el verde.
test('CaminoComunConRiesgoYCierreConVerde_SinCambios (T12) @story-9.2 @ac-10 @ac-11', (t) => {
  const m = mundo(t, { archivos: { 'db/0042_x.sql': '-- x\n' } });
  // el camino corto común mide desde main: parado en main, lo único cambiado es la migración
  git(m.repo, 'checkout', '-q', 'main');
  const pedido = JSON.stringify({ reason: 'corrige la columna de la migración', datos: 'sin-cambio', allowedFiles: ['db/0042_x.sql'] });
  const abierto = spawnSync(process.execPath, [MARKER, 'adhoc', 'set', pedido], { cwd: m.repo, encoding: 'utf8', env: conVentana(entorno(m, 's5')) });
  assert.strictEqual(abierto.status, 0, abierto.stderr);
  escribir(m.repo, 'db/0042_x.sql', '-- cambiado\n');
  git(m.repo, 'add', '-A');
  const d = saveBrake.decidir({ command: 'git commit -m arreglo', cwd: m.repo, sid: 's5', home: m.home });
  assert.ok(d && d.texto, 'guardó una migración sin revisores');
  assert.match(d.texto, /faltan los revisores y el pase/);
  // el arreglo de un rojo, con la CI en verde: la espera lo cierra en nombre de la sesión
  caminoComun(m, 's6', { ciRojo: { pedido: 17, control: 'Manifest check', repo: m.repo, nombre: 'backend', rama: 'story/9.2', puntas: { [m.repo]: m.commit } } });
  const antes = process.env.HOME;
  process.env.HOME = m.home;
  try { assert.strictEqual(espera.cerrarArreglo('s6', { pedido: 17, stateDir: m.state }), true); } finally { process.env.HOME = antes; }
  assert.strictEqual(carril(m, 's6'), null, 'el arreglo quedó abierto con el verde');
});

// 🔴 Falla con: que la espera del camino corto común escriba el mismo archivo que la espera de la corrida: un camino corto
//    de la misma sesión con su pedido en verde pisaba el rojo, y el arreglo de ese rojo ya no abría. El rojo del camino
//    corto también se arregla por esta vía.
test('CiRedLane_EsperaDelCaminoCorto_NoPisaElRojo (T13) @story-9.2 @ac-7', async (t) => {
  const m = mundo(t);
  const listar = async () => ({ ok: true, value: [{ number: 7, sourceBranch: 'story/9.2' }] });
  const verde = async () => ({ ok: true, value: { state: 'succeeded', stages: [] } });
  const r = await espera.esperarRamas({ lista: { session: 's1', ramas: [{ repo: m.repo, nombre: 'backend', rama: 'story/9.2' }] }, stateDir: m.state, listar, leer: verde, puntaDe: () => ({ sha: m.commit }), topeMs: 1000, esperaMs: 2000, cadaMs: 1, notificar: false });
  assert.strictEqual(r.estado, 'listos');
  const abierto = abrir(m, ['src/a.js']);
  assert.ok(abierto.ciRojo, `el rojo de la corrida sigue abriendo: ${abierto.problema}`);
  // el rojo que vio la espera del camino corto, en una sesión sin espera de la corrida, también abre
  const rojo = async () => ({ ok: true, value: { state: 'failed', stages: [{ pipeline: 'Backend CI', name: 'Package', result: 'failed' }] } });
  const listar17 = async () => ({ ok: true, value: [{ number: 17, sourceBranch: 'story/9.2' }] });
  await espera.esperarRamas({ lista: { session: 's9', ramas: [{ repo: m.repo, nombre: 'backend', rama: 'story/9.2' }] }, stateDir: m.state, listar: listar17, leer: rojo, puntaDe: () => ({ sha: m.commit }), topeMs: 1000, esperaMs: 2000, cadaMs: 1, notificar: false });
  const delCamino = abrir(m, ['src/a.js'], { sesion: 's9' });
  assert.ok(delCamino.ciRojo, `el rojo del camino corto abre: ${delCamino.problema}`);
  // la espera de después de empujar el arreglo (`closeAdhoc`) deja un archivo por pedido: no pisa el rojo de la corrida
  // ni el de otro arreglo
  const otro = mundo(t, { nombre: 'frontend' });
  const sufijo = (w, numero) => espera.sufijoDeLaLista({ closeAdhoc: true, pedidos: [{ repo: w.repo, numero }] });
  assert.match(sufijo(m, 20), /^ci-red-[0-9a-f]{12}-20$/);
  assert.notStrictEqual(sufijo(m, 17), sufijo(otro, 17), 'el mismo número en dos repos, dos archivos');
  assert.strictEqual(espera.sufijoDeLaLista({ pedidos: [{ numero: 17 }] }), null, 'la de la corrida, el archivo de siempre');
  const antes = fs.readFileSync(path.join(m.state, 'pr-build-wait', 's1-resultado.json'), 'utf8');
  const enRojo = (w, nombre, numero) => ({ estado: 'rojo', pedidos: [{ repo: w.repo, nombre, numero, rama: 'story/9.2', commit: w.commit, veredicto: 'rojo', etapa: 'CI · Build' }] });
  for (const [w, nombre, numero] of [[m, 'backend', 20], [m, 'backend', 21], [otro, 'frontend', 20]]) {
    espera.avisar({ stateDir: m.state, session: 's1', storyId: '9.2', resultado: enRojo(w, nombre, numero), sufijo: sufijo(w, numero), notificar: false });
  }
  // un archivo de otra sesión cuyo nombre empieza igual no se lee
  espera.avisar({ stateDir: m.state, session: 's10', storyId: '9.2', resultado: enRojo(m, 'backend', 22), sufijo: sufijo(m, 22), notificar: false });
  assert.strictEqual(fs.readFileSync(path.join(m.state, 'pr-build-wait', 's1-resultado.json'), 'utf8'), antes);
  // el arreglo lee los rojos de las esperas de después de empujar: el segundo intento de cada pedido abre, también el #20
  // de cada repo
  for (const numero of [20, 21]) {
    const r = abrir(m, ['src/a.js'], { pedido: numero });
    assert.ok(r.ciRojo, `#${numero}: ${r.problema}`);
    assert.strictEqual(r.ciRojo.nombre, 'backend');
  }
  const delOtro = lane.validarApertura({ stateDir: m.state, sesion: 's1', pedido: 20, control: 'Manifest check', allowedFiles: [path.join(otro.repo, 'src/a.js')], tope: firmas.TOPE_CI_ROJO });
  assert.strictEqual(delOtro.ciRojo && delOtro.ciRojo.nombre, 'frontend', delOtro.problema);
  assert.match(String(abrir(m, ['src/a.js'], { pedido: 22 }).problema), /no es de la espera de compilación de esta sesión/, 'el de la otra sesión');
  assert.ok(abrir(m, ['src/a.js']).ciRojo, 'y el rojo de la corrida sigue');
});

// 🔴 Falla con: elegir entre dos esperas que vieron el mismo pedido sin mirar qué leyó cada una: una espera más nueva que
//    cortó sin leerlo tapaba el rojo, o se tomaba la lectura vieja en vez de la nueva.
test('CiRedLane_MismoPedidoEnDosEsperas_LaLecturaFirmeYNueva (T17) @story-9.2 @ac-7', (t) => {
  const m = mundo(t);
  const escribirEspera = (archivo, ts, veredicto, commit) => fs.writeFileSync(path.join(m.state, 'pr-build-wait', archivo),
    JSON.stringify({ ts, storyId: '9.2', estado: veredicto === 'rojo' ? 'rojo' : 'no-medido', pedidos: [{ repo: m.repo, nombre: 'backend', numero: 17, rama: 'story/9.2', commit, veredicto, etapa: 'CI · Build' }] }));
  escribirEspera('s1-resultado.json', '2026-12-07T10:00:00Z', 'rojo', m.commit);
  escribirEspera('s1-adhoc-resultado.json', '2026-12-07T11:00:00Z', 'sin-leer', m.commit);
  assert.ok(abrir(m, ['src/a.js']).ciRojo, 'una espera nueva que no leyó no tapa el rojo');
  escribirEspera('s1-adhoc-resultado.json', '2026-12-07T11:00:00Z', 'rojo', 'f'.repeat(40));
  assert.match(String(abrir(m, ['src/a.js']).problema), /no es la que dio rojo \(ffffffffffff\)/, 'entre dos rojos, el más nuevo');
});

// 🔴 Falla con: un resultado que se escribe en su propio archivo: mientras se llena, quien lo lee lo encuentra vacío.
test('PrBuildWait_Resultado_NuncaSeVeAMedioEscribir (T21) — T-2755', (t) => {
  const estado = tmp(t, 'ci-medio-');
  const archivo = path.join(estado, 'pr-build-wait', 's1-resultado.json');
  const vistas = [];
  // lo que ve otro proceso que abre el resultado en ese momento
  const mirar = () => {
    let txt;
    try { txt = fs.readFileSync(archivo, 'utf8'); } catch (e) { vistas.push(e.code); return; }
    try { vistas.push(JSON.parse(txt).estado); } catch (_) { vistas.push(`a medio escribir (${txt.length} letras)`); }
  };
  // la misma escritura de node en sus dos tiempos (abrir, que vacía el archivo, y llenar), con una mirada en cada uno
  const escribirDeVerdad = fs.writeFileSync;
  const enDosTiempos = (destino, txt, ...opciones) => {
    if (path.dirname(String(destino)) !== path.dirname(archivo)) return escribirDeVerdad(destino, txt, ...opciones);
    const fd = fs.openSync(destino, 'w');
    try { mirar(); fs.writeSync(fd, txt); mirar(); } finally { fs.closeSync(fd); }
  };
  const dejar = (veredicto) => espera.avisar({ stateDir: estado, session: 's1', storyId: '9.9', notificar: false, resultado: { estado: veredicto, pedidos: [] } });
  fs.writeFileSync = enDosTiempos;
  try { dejar('rojo'); dejar('listos'); } finally { fs.writeFileSync = escribirDeVerdad; }
  mirar();
  assert.deepStrictEqual(vistas, ['ENOENT', 'ENOENT', 'rojo', 'rojo', 'listos']);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(archivo)), ['s1-resultado.json'], 'quedó el archivo de paso');
});

// 🔴 Falla con: una lista de la compilación que sólo mira los archivos principales de cada plataforma: las plantillas de
//    Azure DevOps (`.azure-pipelines/`, `azure-pipelines/`, `.pipelines/`, `templates/*.yml`) y lo que incluye GitLab
//    (`.gitlab/`) se podían editar por el arreglo de un rojo, que apagaría el control en vez de arreglarlo.
test('CiRedLane_PlantillasDeLaCompilacion_NoAbre (T14) @story-9.2 @ac-1', (t) => {
  const m = mundo(t);
  for (const rel of ['.azure-pipelines/ci.yml', 'azure-pipelines/steps.yml', '.pipelines/ci.yml', 'templates/build.yml', 'templates/steps/build.yml',
    'ci/templates/steps.yaml', 'ci/templates/jobs/x.yml', 'build/templates/a.yml', '.gitlab/ci/test.yml']) {
    assert.match(String(abrir(m, [rel]).problema), /la compilación o los controles del repo/, rel);
  }
  // los `templates/` de más adentro (un chart de Helm) no son de la compilación
  assert.doesNotMatch(String(abrir(m, ['charts/app/templates/deployment.yaml']).problema), /la compilación o los controles del repo/);
});

// 🔴 Falla con: buscar el pedido sólo por número: con dos repos de la historia que tienen un pedido con el mismo número,
//    se tomaba el primero aunque los archivos fueran del otro.
test('CiRedLane_MismoNumeroEnDosRepos_ElDeLosArchivos (T15) @story-9.2 @ac-1', (t) => {
  const m = mundo(t);
  const otro = mundo(t, { nombre: 'frontend' });
  const pedido = (w, nombre) => ({ repo: w.repo, nombre, numero: 17, rama: 'story/9.2', commit: w.commit, veredicto: 'rojo', etapa: 'CI · Build' });
  fs.writeFileSync(path.join(m.state, 'pr-build-wait', 's1-resultado.json'), JSON.stringify({ storyId: '9.2', estado: 'rojo', pedidos: [pedido(otro, 'frontend'), pedido(m, 'backend')] }));
  const r = abrir(m, ['src/a.js']);
  assert.ok(r.ciRojo, r.problema);
  assert.strictEqual(r.ciRojo.nombre, 'backend', 'el pedido del repo de los archivos');
  const mezcla = lane.validarApertura({ stateDir: m.state, sesion: 's1', pedido: 17, control: 'Manifest check', allowedFiles: [path.join(m.repo, 'src/a.js'), path.join(otro.repo, 'src/a.js')], tope: firmas.TOPE_CI_ROJO });
  assert.match(String(mezcla.problema), /hay 2 pedidos #17 .*nombrá archivos de un solo repo/);
});

// 🔴 Falla con: resolver los enlaces sólo de una carpeta que existe (un archivo nuevo en una carpeta nueva, nombrado por una
//    ruta con un enlace como /tmp en la Mac, quedaba fuera del repo), o tomar por fuera una carpeta que se llama «..algo».
test('CiRedLane_FueraDelRepo_EnlacesYPuntos (T16) @story-9.2 @ac-1', (t) => {
  const m = mundo(t);
  const enlace = path.join(tmp(t, 'ci-topes-enlace-'), 'repo');
  fs.symlinkSync(m.repo, enlace);
  assert.strictEqual(lane.fueraDelRepo(m.repo, path.join(enlace, 'src', 'nueva', 'x.js')), false, 'archivo nuevo en carpeta nueva, por el enlace');
  assert.strictEqual(lane.fueraDelRepo(m.repo, path.join(m.repo, '..cache', 'x.js')), false, 'una carpeta «..cache» es del repo');
  assert.strictEqual(lane.fueraDelRepo(m.repo, path.join(m.repo, '..', 'fuera.js')), true, 'lo de afuera sigue afuera');
  assert.strictEqual(lane.fueraDelRepo(m.repo, path.join(path.dirname(m.repo), 'otro', 'x.js')), true);
  // un enlace del repo que apunta afuera sigue afuera, también para un archivo nuevo debajo
  const afuera = tmp(t, 'ci-topes-afuera-');
  fs.symlinkSync(afuera, path.join(m.repo, 'afuera'));
  assert.strictEqual(lane.fueraDelRepo(m.repo, path.join(m.repo, 'afuera', 'nuevo', 'x.js')), true, 'un enlace hacia afuera');
  assert.doesNotMatch(String(abrir(m, [], { allowedFiles: [path.join(enlace, 'src', 'nueva', 'x.js')] }).problema), /no son del repo/);
});

// 🔴 Falla con: el resultado de la CI de un camino corto del arnés que sale por los canales con la coordinadora viva, o el
//    de un producto (solo o mezclado con uno del arnés), sin repo, sin coordinadora viva o sin poder leer que deja de salir;
//    o el renglón de gates.log de un producto que cambia (T-2200).
test('CiRedLane_CiDelCaminoCortoDelArnes_SoloAlCuidador (T18) — T-2200', async (t) => {
  const m = mundo(t);
  const delArnes = (repos) => (repos.every((r) => r === m.repo) ? null : 'no es uno de los repos del arnés');
  const viva = () => ({ sesion: 'coord' });
  const P = [{ repo: m.repo, numero: 7 }];
  assert.strictEqual(espera.soloAlCuidador(P, { porQueNo: delArnes, viva }), true, 'del arnés con coordinadora viva');
  assert.strictEqual(espera.soloAlCuidador(P, { porQueNo: delArnes, viva: () => null }), false, 'sin coordinadora viva');
  assert.strictEqual(espera.soloAlCuidador([...P, { repo: path.join(m.home, 'producto'), numero: 8 }], { porQueNo: delArnes, viva }), false, 'mezclado con un producto');
  assert.strictEqual(espera.soloAlCuidador([{ repo: path.join(m.home, 'producto'), numero: 8 }], { porQueNo: delArnes, viva }), false, 'un producto');
  assert.strictEqual(espera.soloAlCuidador([{ numero: 7 }], { porQueNo: delArnes, viva }), false, 'sin repo');
  assert.strictEqual(espera.soloAlCuidador([], { porQueNo: delArnes, viva }), false, 'sin pedidos');
  assert.strictEqual(espera.soloAlCuidador(P, { porQueNo: () => { throw new Error('no se lee'); }, viva }), false, 'sin poder leer');
  // la espera del arreglo de un rojo es de un camino corto; la de una corrida avisa siempre
  assert.strictEqual(espera.alCuidadorDeLaLista({ closeAdhoc: true, pedidos: P }, { porQueNo: delArnes, viva }), true, 'el arreglo de un rojo');
  assert.strictEqual(espera.alCuidadorDeLaLista({ storyId: '9.2', pedidos: P }, { porQueNo: delArnes, viva }), false, 'la corrida de una historia');
  // los avisos, espiados: notify.js reemplazado en la caché, así ninguno sale de verdad
  const rutaNotify = require.resolve(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'notify.js'));
  const enviados = [];
  const previo = require.cache[rutaNotify];
  require.cache[rutaNotify] = { id: rutaNotify, filename: rutaNotify, loaded: true, exports: { canalesListos: () => ({ canales: ['espia'] }), avisar: (o) => { enviados.push(o.texto); } } };
  t.after(() => { if (previo) require.cache[rutaNotify] = previo; else delete require.cache[rutaNotify]; });
  // la espera: con el cuidador, el renglón lo dice y no sale por los canales; la de un producto avisa y deja el renglón de siempre
  const listar = async () => ({ ok: true, value: [{ number: 7, sourceBranch: 'story/9.2' }] });
  const verde = async () => ({ ok: true, value: { state: 'succeeded', stages: [] } });
  const ramas = [{ repo: m.repo, nombre: 'backend', rama: 'story/9.2' }];
  const comun = { stateDir: m.state, listar, leer: verde, puntaDe: () => ({ sha: m.commit }), topeMs: 1000, esperaMs: 2000, cadaMs: 1 };
  // la casa de la prueba en las dos variables: en Windows os.homedir() lee USERPROFILE
  const antes = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = m.home;
  process.env.USERPROFILE = m.home;
  try {
    await espera.esperarRamas({ ...comun, lista: { session: 's1', ramas }, cuidador: () => true });
    assert.deepStrictEqual(enviados, [], 'con el cuidador no sale ningún aviso');
    await espera.esperarRamas({ ...comun, lista: { session: 's2', ramas }, cuidador: () => false });
    assert.strictEqual(enviados.length, 1, 'un producto avisa como siempre');
    assert.match(enviados[0], /Camino corto \(rama story\/9\.2\)/);
    // la coordinadora viva la lee de verdad: en una casa sin coordinadora, avisa
    assert.strictEqual(espera.soloAlCuidador(P, { porQueNo: () => null }), false, 'sin coordinadora en la casa');
  } finally {
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  const renglones = fs.readFileSync(path.join(m.state, 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.name === 'pr-build');
  assert.deepStrictEqual(renglones.map((x) => [x.session, x.aviso]), [['s1', 'cuidador'], ['s2', undefined]]);
  assert.deepStrictEqual(Object.keys(renglones[1]), ['ts', 'session', 'name', 'story', 'origen', 'estado', 'pedidos'], 'el renglón de siempre');
});

// ── lo que falla al abrir y al cerrar ────────────────────────────────────────────────────────────────────────────────

const { llave } = require('./lib/mode-run.js');
/** El entorno de `sid` con los modos apagados o prendidos: la fecha la pone la prueba. */
const conLosModos = (t, m, sid, prendida) => ({ ...entorno(m, sid), ...llave({ dir: tmp(t, 'ci-topes-modos-'), prendida }) });

// 🔴 Falla con: escribir el marcador antes que el registro del pedido: un arreglo que no llegó a abrir no contaría, y el
//    tope de 2 dejaría pasar un intento de más.
test('CiRedLane_MarcadorSinEscribir_ElIntentoCuenta (T19) @story-9.2 @ac-5', (t) => {
  for (const prendida of [false, true]) {
    const m = mundo(t);
    // escribir el marcador del carril falla y lo demás se escribe como siempre, sin depender de los permisos del sistema
    const falla = path.join(tmp(t, 'ci-topes-falla-'), 'sin-marcador.js');
    fs.writeFileSync(falla, [
      "'use strict';",
      "const fs = require('fs');",
      "const path = require('path');",
      'const real = fs.writeFileSync;',
      'fs.writeFileSync = (f, ...r) => {',
      "  const esElMarcador = typeof f === 'string' && path.basename(path.dirname(f)) === 'adhoc' && path.basename(f).startsWith('s1.json');",
      "  if (esElMarcador) throw Object.assign(new Error('EIO: el marcador no se escribe'), { code: 'EIO' });",
      '  return real(f, ...r);',
      '};',
      '',
    ].join('\n'));
    const pedir = (env) => spawnSync(process.execPath, [MARKER, 'adhoc', 'set', '--ci-red', String(m.numero), '--check', 'Manifest check', '--reason', 'arregla el manifiesto del pedido', '--data', 'sin-cambio', '--file', 'plugin.json'],
      { cwd: m.repo, encoding: 'utf8', env: conVentana(env) });
    const env = conLosModos(t, m, 's1', prendida);
    const uno = pedir({ ...env, NODE_OPTIONS: `${env.NODE_OPTIONS} --require "${falla.replace(/\\/g, '/')}"` });
    assert.notStrictEqual(uno.status, 0, uno.stderr);
    assert.match(uno.stderr, /EIO: el marcador no se escribe/);
    assert.strictEqual(carril(m), null, 'no abrió');
    assert.deepStrictEqual(registro(m).registro.aperturas.map((a) => [a.commit, a.archivos]), [[m.commit, ['plugin.json']]], 'el intento quedó contado');
    // con el marcador de vuelta abre el segundo, y el tercero ya pasa el tope: el que falló contó
    const dos = pedir(env);
    assert.strictEqual(dos.status, 0, dos.stderr);
    assert.match(String(abrir(m, ['plugin.json']).problema), /llegó al tope de 2 arreglos de la CI en este pedido \(#17\)/);
  }
});

// 🔴 Falla con: un cierre que sale en rojo porque no pudo lanzar la espera, o que lo calla y deja creer que alguien mira la
//    CI del pedido.
test('AdhocClear_SinPoderLanzarLaEspera_CierraYLoDice (T20) @story-9.2 @ac-8', (t) => {
  for (const prendida of [false, true]) {
    const m = mundo(t);
    caminoComun(m, 's7');
    // donde va la carpeta de las esperas hay un archivo: `lanzarDeFondo` no puede escribir la lista
    const esperas = path.join(m.state, 'pr-build-wait');
    fs.rmSync(esperas, { recursive: true });
    fs.writeFileSync(esperas, 'no es una carpeta');
    const clear = spawnSync(process.execPath, [MARKER, 'adhoc', 'clear'], { cwd: m.repo, encoding: 'utf8', env: conLosModos(t, m, 's7', prendida) });
    assert.strictEqual(clear.status, 0, clear.stderr);
    assert.match(clear.stdout, /adhoc: cleared/);
    assert.match(clear.stderr, /no pude lanzar la espera de la CI de esta rama \(E[A-Z]+: .*\); su pedido no está listo hasta ver su CI en verde/);
    assert.doesNotMatch(clear.stderr, /lancé de fondo/);
    assert.strictEqual(carril(m, 's7'), null, 'el camino corto quedó cerrado');
    assert.ok(!renglones(m, 'gates.log').some((x) => x.name === 'pr-build-wait' && x.status === 'launched'), 'anotó una espera que no lanzó');
  }
});
