#!/usr/bin/env node
'use strict';
/**
 * adhoc-high-risk.test.js — el riesgo alto en el camino rápido.
 *
 *   T1  una sola regla de riesgo por ruta (lib/risk-paths.js), con el resultado de computeDelicate de antes
 *   T2  por delegación, una lista con una migración o un archivo de control se niega con la regla, antes del aviso
 *   T3  por delegación, una lista con `auth/` se niega
 *   T5  con el sí de una persona se abre y la firma dice «riesgo alto» y la regla; sin una persona, el freno lo niega
 *   T4 el carril delegado no escribe una ruta de riesgo alto (adhoc-high-risk), por la herramienta y por la consola
 *   T6  el carril queda marcado con la regla y el archivo al escribirla o al commitearla
 *   T7  marcado y sin constancias: commit, push y pedido frenan con «faltan los revisores y el pase»
 *   T8  advisors, check-count, deep-review-gate y mark-adversarial-result con --adhoc
 *   T9  con las dos constancias no frena ni pide un ok firmado; un cambio de código después las vence
 *   T15 la base del carril la trae la función (lib/adhoc-base.js); sin red sigue y avisa
 *   T16 lo que otro pedido metió en `main` después de que la rama salió no se mide como propio
 *   T17 antes de frenar vuelve a medir: la marca de un archivo que ya no es del carril se levanta
 *   T18 lo propio sigue frenando: commiteado, sin commitear, en un merge, en otra rama, ignorado, escondido del índice,
 *       en un enlace, fuera de un repo, sin red, con la medición incompleta
 *   T19 traer `main` a la rama no vence las constancias si lo propio no cambió
 *   T20 la pantalla de otro pedido que la rama trajo no pide maqueta; sin red sigue pidiéndola y lo anota
 *   T21 guardar en un repo ajeno no lo suma al carril
 *   T22 la sonda de un agente del pase no entra al carril ni vence las constancias; el código de un subagente, sí entra
 *   T23 si git no contesta al ubicar lo que escribe un subagente, se anota igual
 *   T24 una ruta que sólo parece de la carpeta de sondas (con `..`, o dentro de src/) se anota
 *   T25 con un carril que todavía no mide ningún repo, lo que escribe un subagente se anota
 *   T26 si git no ubica una ruta ya anotada, lo que escribe un subagente se anota
 *   T27 la sonda que un subagente escribe por consola no entra al carril; su código sí
 *   T28 un archivo anotado que ya no existe y que git no sigue no mete su repo en el carril
 *   T30 un destino con una variable sin resolver no gasta el cupo ni entra en la lista
 *   T40-T44 lo que no cambia el pedido no vence las constancias selladas: traer main sin choque a un archivo del carril
 *       (T-872), una prueba (T-871) o un comentario (T-822); un choque resuelto a mano, una directiva o un cambio propio, sí
 *   T45-T47 (revisión de Fable) volver a lo de main lo revisado, una bandera del índice, un código con nombre de carpeta
 *       de pruebas o un repo sellado que ya no se mide siguen venciendo
 *   T48-T50b la vuelta de choque: con un cambio propio fuera del choque (otro archivo o el mismo) pide la entera; la de
 *           choque renueva las dos constancias y el guardado pasa; con el pase vencido por otra cosa, o salteado, renueva
 *           sólo la de revisores
 *   T54 por delegación, lo que la rama ya cambió de riesgo alto niega el carril aunque la lista no lo nombre (T-1279)
 *   T51 con el sello de un main viejo y muchos archivos traídos, los procesos de git no crecen con lo traído (T-1016)
 *
 * stable-data: crea repos de git en carpetas temporales con commits propios; nunca toca el repo real.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/adhoc-high-risk.test.js (todo). El portón y el nocturno
 * corren sus partes, adhoc-high-risk.p<k>.test.js (cuáles pruebas, lo dice suite-parts.json de esta carpeta).
 */

const test = require('./lib/suite-parts.js').test;
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
// Sin arnés instalado (la HOME vacía del agente nocturno) packs.default no se puede leer y, con paquetes instalados en
// el árbol, el freno de paquetes frena todo lo que esta suite lanza. La suite fija el valor del perfil del equipo, en
// este proceso y en todo lo que lanza.
process.env.TYCON_PACKS_DEFAULT = 'all';
// el escenario tiene el paquete que cubre su código de juguete: sin él, el freno de datos lo da por «no medido»
require('./lib/core-signals-pack.js').instalar();
const PIPELINE = path.join(SCRIPTS, 'pipeline.js');
const MARKER = path.join(SCRIPTS, 'marker.js');
const ON_EDIT = path.join(SCRIPTS, 'on-edit.js');
const riskPaths = require(path.join(SCRIPTS, 'lib', 'risk-paths.js'));
const adhocBase = require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
/** Lo que mide el riesgo del carril: la medida, con las rutas que lee él (`{ porRepo, avisos, fallas }`). */
const medidos = (carril) => { const m = adhocBase.medirLoPropio(carril); return { ...m, porRepo: adhocBase.rutasDe(m, carril, { como: 'todo' }) }; };
const io = require(path.join(SCRIPTS, 'lib', 'story-gate-io.js'));
const saveBrake = require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));
const { computeDelicate } = require(PIPELINE);

// git corre sin la configuración global ni la del sistema de quien prueba, como en la CI: un `core.hooksPath` global
// correría el `.githooks/pre-commit` que la prueba commitea (llama a un control que el repo de prueba no tiene), y un
// `core.autocrlf` global cambiaría los fines de línea de lo que se commitea. Un archivo vacío anda también en Windows,
// donde git no abre el nulo del sistema como configuración
const EMPTY_GIT_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'git-config-vacia-'));
process.on('exit', () => { try { fs.rmSync(EMPTY_GIT_CONFIG_DIR, { recursive: true, force: true }); } catch (_e) { /* la limpia el sistema */ } });
fs.writeFileSync(path.join(EMPTY_GIT_CONFIG_DIR, 'gitconfig'), '');
Object.assign(process.env, { GIT_CONFIG_GLOBAL: path.join(EMPTY_GIT_CONFIG_DIR, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' });

const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commitear = (dir, msg = 'x') => git(dir, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', msg);

function tmp(prefijo) { return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefijo))); }

/** Un repo con su origen (un repo vacío local, para traer `main` sin red). `nombre` decide el perfil por la carpeta. */
function repoConOrigen(raiz, nombre, { remoto } = {}) {
  const origen = path.join(raiz, `${nombre}-origen.git`);
  const dir = path.join(raiz, nombre);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen]);
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  git(dir, 'remote', 'add', 'origin', remoto || origen);
  fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  git(dir, 'add', '.');
  commitear(dir, 'base');
  if (!remoto) git(dir, 'push', '-q', 'origin', 'main');
  return dir;
}

/** La carpeta personal de prueba con el estado del pipeline y un carril firmado de la sesión `sid`. */
function conCarril(home, sid, extra = {}) {
  const state = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const ts = new Date().toISOString();
  const a = { reason: 'arreglo de prueba del laboratorio', maxFiles: 5, files: [], declaredAt: ts, lastTouch: ts, firmadaEn: ts, ...extra };
  fs.writeFileSync(path.join(state, 'adhoc', `${sid}.json`), JSON.stringify(a));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid })}\n`);
  return state;
}
const leerCarril = (state, sid) => JSON.parse(fs.readFileSync(path.join(state, 'adhoc', `${sid}.json`), 'utf8'));
const escribirCarril = (state, sid, a) => fs.writeFileSync(path.join(state, 'adhoc', `${sid}.json`), JSON.stringify(a));

/** on-edit.js como lo corre la herramienta, con la carpeta personal de prueba. */
function onEdit(home, sid, file) {
  return spawnSync(process.execPath, [ON_EDIT], {
    input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Write', session_id: sid, tool_input: { file_path: file } }),
    env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid }, encoding: 'utf8',
  });
}
function cli(script, args, { home, sid, cwd, env = {} }) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd, env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, ...env }, encoding: 'utf8',
  });
}
function escribir(dir, rel, txt = 'x\n') {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), txt);
}

// ── T1 ───────────────────────────────────────────────────────────────────────────────────────────

// El resultado de computeDelicate con las reglas escritas dentro de pipeline.js, sobre el mismo armado: mover las
// reglas a risk-paths.js no lo cambia.
const ANTES = {
  sensible: [true, 'rutas-sensibles'], 'dos-reglas': [true, 'rutas-sensibles'], produccion: [true, 'produccion'],
  'pipeline-prod': [true, 'produccion'], 'pipeline-sin-prod': [false, null], 'pipeline-ilegible': [true, 'produccion'],
  migracion: [true, 'porton-instalador-migracion'], 'declara-sensible': [true, 'sensible'],
  'lo-sensible-del-arnes': [true, 'controles'], ninguna: [false, null], superficie: [true, 'superficie-compartida'],
  'controles-ilegibles': [true, 'no-pude-saber'],
};
const CASOS = [
  ['sensible', ['src/auth/login.js']], ['dos-reglas', ['scripts/x.sql', 'src/auth/y.js']],
  ['produccion', ['.tycon/production.json']], ['pipeline-prod', ['pipelines/deploy.yml']],
  ['pipeline-sin-prod', ['pipelines/build.yml']], ['pipeline-ilegible', ['pipelines/no-existe.yml']],
  ['migracion', ['db/001.sql']], ['declara-sensible', ['src/app.js'], 'sensible: [pagos]\n'],
  ['lo-sensible-del-arnes', ['scripts/lib/signatures.js']], ['ninguna', ['src/app.js']],
  ['superficie', ['Services/Plugins/a.cs']], ['controles-ilegibles', ['src/app.js'], '', true],
];
function repoDeRiesgo({ controlesRotos } = {}) {
  const d = tmp('rp-');
  execFileSync('git', ['init', '-q', d]);
  escribir(d, '.tycon/advisors.yaml', 'deep_review_always_paths:\n  - Services/Plugins/**\n');
  escribir(d, 'pipelines/deploy.yml', 'stages:\n  - stage: Prod\n');
  escribir(d, 'pipelines/build.yml', 'stages:\n  - stage: Build\n');
  if (controlesRotos) escribir(d, 'scripts/ci/controls-from-base.json', '{"x":1}');
  return d;
}

test('T1 RiskPaths_MismaReglaQueComputeDelicate — @story-8.174 @ac-1', () => {
  for (const [nombre, files, extra, rotos] of CASOS) {
    const d = repoDeRiesgo({ controlesRotos: rotos });
    const s = path.join(d, 'story.md');
    fs.writeFileSync(s, `---\nstory: "9.9"\nstatus: draft\n${extra || ''}files_to_modify:\n${files.map((f) => `  - ${f}`).join('\n')}\n---\n`);
    const r = computeDelicate({ story: s, repo: d });
    assert.deepStrictEqual([r.value, r.rule], ANTES[nombre], `${nombre}: ${r.reason}`);
  }
  // la regla, sola, por ruta y por conjunto
  const d = repoDeRiesgo();
  const una = (rel) => riskPaths.riesgoDeRuta(path.join(d, rel), { repo: d });
  assert.equal(una('src/auth/x.js').rule, 'rutas-sensibles');
  assert.equal(una('.tycon/production.json').rule, 'produccion');
  assert.equal(una('pipelines/deploy.yml').rule, 'produccion');
  assert.equal(una('db/migrations/001.sql').rule, 'porton-instalador-migracion');
  assert.equal(una('scripts/lib/signatures.js').rule, 'controles');
  assert.equal(una('Services/Plugins/a.cs').rule, 'superficie-compartida');
  assert.equal(una('src/app.js').value, false);
  const dos = riskPaths.riesgoDeArchivos(['scripts/x.sql', 'src/auth/y.js'], { repo: d });
  assert.equal(dos.rule, 'rutas-sensibles');
  assert.equal(dos.file, 'src/auth/y.js');
  const roto = repoDeRiesgo({ controlesRotos: true });
  const r = riskPaths.riesgoDeArchivos(['src/app.js'], { repo: roto });
  assert.equal(r.rule, 'no-pude-saber');
  assert.match(r.reason, /no pude saber/);
});

// ── T15 ──────────────────────────────────────────────────────────────────────────────────────────

test('T15 Base_LaTraeLaFuncion_SinRedAvisa — @story-8.174 @ac-14', () => {
  const raiz = tmp('ab-');
  const dir = repoConOrigen(raiz, 'producto');
  const remota = git(dir, 'rev-parse', 'HEAD');
  // el origin/main local movido a otro commit no cambia la base: la base se trae
  escribir(dir, 'otro.txt');
  git(dir, 'add', '.');
  commitear(dir, 'local');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const b = adhocBase.traerBase(dir);
  assert.equal(b.traida, true);
  assert.equal(b.sha, remota);
  // sin red (un origen que no contesta): sigue, anota «sin traer» y avisa
  const sinRed = repoConOrigen(raiz, 'aislado', { remoto: path.join(raiz, 'no-existe.git') });
  const n = adhocBase.traerBase(sinRed);
  assert.equal(n.traida, false);
  assert.equal(n.sha, null);
  assert.ok(n.motivo);
  // con la base: entran lo commiteado en la rama y lo modificado sin preparar de un archivo seguido (el `-z` va antes
  // del `--`; si no, git lo lee como una ruta y el diff contra la base sale vacío — hallazgo del pase adversarial)
  const conBase = repoConOrigen(raiz, 'rama');
  escribir(conBase, 'src/seguido.js', 'a\n');
  git(conBase, 'add', '.');
  commitear(conBase, 'seguido');
  git(conBase, 'push', '-q', 'origin', 'main');
  const baseRama = adhocBase.traerBase(conBase);
  escribir(conBase, 'src/prev.js');
  git(conBase, 'add', '.');
  commitear(conBase, 'en la rama');
  fs.writeFileSync(path.join(conBase, 'src/seguido.js'), 'b\n');
  const medido = medidos({ rutas: [], bases: { [conBase]: baseRama } }).porRepo[conBase];
  assert.ok(medido.includes('src/prev.js') && medido.includes('src/seguido.js'), JSON.stringify(medido));
  // «fuera de un repo» se reconoce con git en otro idioma
  const ub = spawnSync(process.execPath, ['-e', `console.log(JSON.stringify(require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'adhoc-base.js'))}).ubicar(${JSON.stringify(tmp('nogit-'))})))`],
    { env: { ...process.env, LANG: 'es_AR.UTF-8', LC_ALL: 'es_AR.UTF-8', LANGUAGE: 'es' }, encoding: 'utf8' });
  assert.equal(JSON.parse(ub.stdout).fuera, true, ub.stdout + ub.stderr);
  // al medir sin base: lo registrado y el commit, y el aviso dice que la rama no se midió
  escribir(sinRed, 'src/a.js');
  const m = medidos({ rutas: [path.join(sinRed, 'src/a.js')], bases: { [sinRed]: n } });
  assert.ok(m.porRepo[sinRed].includes('src/a.js'));
  assert.ok(m.avisos.some((a) => /la rama no se midió/.test(a)));
  // el primer toque de un repo del carril trae la base y la anota (on-edit)
  const home = tmp('home-');
  const state = conCarril(home, 's15');
  escribir(dir, 'src/b.js');
  const r = onEdit(home, 's15', path.join(dir, 'src/b.js'));
  assert.equal(r.status, 0, r.stderr);
  const a = leerCarril(state, 's15');
  assert.equal(a.bases[dir].sha, remota);
  assert.ok(a.rutas.includes(path.join(dir, 'src/b.js')));
  // sin red, por el registro de ediciones: el carril anota la base «sin traer», avisa y lo deja en gates.log
  const s2 = conCarril(home, 's15b');
  const r2 = onEdit(home, 's15b', path.join(sinRed, 'src/a.js'));
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(leerCarril(s2, 's15b').bases[sinRed].traida, false);
  assert.match(r2.stdout, /sin traer/);
  assert.match(fs.readFileSync(path.join(s2, 'gates.log'), 'utf8'), /"name":"adhoc-base"[^\n]*sin traer/);
});

// ── T4 ───────────────────────────────────────────────────────────────────────────────────────────

// ── T2, T3, T5: lo que no se abre sin una persona ───────────────────────────────────────────────

const { conVentana } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'window-passed.js'));
const ow = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'owner-window.js'));
/** `marker.js adhoc set` con la lista, por delegación o con la ventana de una persona. */
function abrir(home, sid, cwd, allowedFiles, { delegadaPor } = {}) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid };
  delete env.NODE_OPTIONS;
  const pedido = JSON.stringify({ reason: 'arreglo del combo de clientes', datos: 'sin-cambio', allowedFiles });
  return spawnSync(process.execPath, [MARKER, 'adhoc', 'set', pedido], { cwd, encoding: 'utf8', env: conVentana(env, delegadaPor ? { delegadaPor } : {}) });
}
const carrilEscrito = (home, sid) => fs.existsSync(path.join(home, '.claude', '.tycon-pipeline', 'adhoc', `${sid}.json`));

test('T2 Delegado_ListaConMigracion_SeNiega_EnElArnes — @story-8.174 @ac-2', () => {
  const raiz = tmp('t2b-');
  const arnes = repoConOrigen(raiz, 'tycon-harness');
  for (const [lista, re] of [[['scripts/x.sql'], /x\.sql/], [['scripts/lib/signatures.js'], /signatures\.js/]]) {
    const h = tmp('home-');
    const r = abrir(h, 'del', arnes, lista, { delegadaPor: 'coord' });
    assert.notEqual(r.status, 0, lista[0]);
    assert.match(r.stderr, /riesgo alto \(regla: [a-z-]+/, r.stderr);
    assert.match(r.stderr, re);
    // antes del aviso a la persona y sin escribir el carril
    assert.doesNotMatch(r.stderr, /sin aviso a la persona/);
    assert.ok(!carrilEscrito(h, 'del'));
  }
  // en un producto, el mismo carril lo abre el dev con su sí, y la firma dice «riesgo alto» y la regla
  const prod = repoConOrigen(raiz, 'producto');
  const h = tmp('home-');
  const r = abrir(h, 'per', prod, ['db/migrations/001.sql']);
  assert.equal(r.status, 0, r.stderr);
  const firma = require('../../../../scripts/lib/signature-log.js').firmas(path.join(h, '.claude', '.tycon-pipeline')).firmas.map((f) => f.renglon)
    .find((g) => g.name === 'adhoc-lane-signed');
  assert.ok(firma && /riesgo alto \(regla: porton-instalador-migracion/.test(firma.resumen), JSON.stringify(firma));
});

test('T3 Delegado_ListaConAuth_SeNiega_EnElArnes — @story-8.174 @ac-2', () => {
  const raiz = tmp('t3b-');
  const arnes = repoConOrigen(raiz, 'tycon-harness');
  const h = tmp('home-');
  const r = abrir(h, 'del', arnes, ['skills/a/auth/b.js'], { delegadaPor: 'coord' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /riesgo alto \(regla: rutas-sensibles, skills\/a\/auth\/b\.js\)/, r.stderr);
  assert.ok(!carrilEscrito(h, 'del'));
  // sin riesgo alto, la lista no se niega por esto (llega al aviso, que en la prueba no tiene canal)
  const otra = abrir(tmp('home-'), 'del', arnes, ['skills/a/combo/b.js'], { delegadaPor: 'coord' });
  assert.doesNotMatch(otra.stderr, /riesgo alto/);
});

test('T54 Delegado_LaRamaYaTraeRiesgoAlto_SeNiega (T-1279)', () => {
  const raiz = tmp('t52-');
  const arnes = repoConOrigen(raiz, 'tycon-harness');
  // la rama ya cambió un archivo de las firmas en un commit previo; la lista nombra sólo uno de riesgo bajo
  git(arnes, 'switch', '-qc', 'wt/rama');
  escribir(arnes, 'scripts/lib/signatures.js', 'module.exports = {};\n');
  git(arnes, 'add', '.');
  commitear(arnes, 'firmas');
  const lista = ['skills/a/combo/b.js'];
  const h = tmp('home-');
  const r = abrir(h, 'del', arnes, lista, { delegadaPor: 'coord' });
  assert.notEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /riesgo alto \(regla: [a-z-]+, scripts\/lib\/signatures\.js, que la rama ya cambió\)/, r.stderr);
  assert.ok(!carrilEscrito(h, 'del'));
  // el freno previo de la delegación mide lo mismo: no se le ofrece a la coordinadora
  const palabras = [MARKER, 'adhoc', 'set', JSON.stringify({ reason: 'arreglo del combo de clientes', datos: 'sin-cambio', allowedFiles: lista })];
  assert.match(ow.pasaDelCupoDelegado(palabras, 5, arnes) || '', /signatures\.js, que la rama ya cambió/);
  // sin el commit de la rama, la misma lista no tiene riesgo alto
  const LISTA = require(path.join(SCRIPTS, 'lib', 'adhoc-list.js'));
  git(arnes, 'switch', '-q', 'main');
  const limpio = LISTA.riesgoConLaRama([path.join(arnes, 'skills/a/combo/b.js')]);
  assert.equal(limpio.riesgo, null, JSON.stringify(limpio));
  // sin poder medir la rama, en duda es riesgo alto, como en el freno de guardar
  const sinMedir = LISTA.riesgoConLaRama([path.join(arnes, 'skills/a/combo/b.js')], { medir: () => ({ porRepo: {}, fallas: ['git no contestó'] }) });
  assert.equal(sinMedir.riesgo && sinMedir.riesgo.regla, 'no-pude-saber');
});

test('T5 Persona_AbreRiesgoAlto_AvisaLaRegla — @story-8.174 @ac-2 @ac-4', () => {
  const raiz = tmp('t5b-');
  const arnes = repoConOrigen(raiz, 'tycon-harness');
  // con el sí de una persona se abre, y el resumen de la firma dice «riesgo alto» y la regla
  const h = tmp('home-');
  const r = abrir(h, 'per', arnes, ['skills/a/auth/b.js']);
  assert.equal(r.status, 0, r.stderr);
  const firma = require('../../../../scripts/lib/signature-log.js').firmas(path.join(h, '.claude', '.tycon-pipeline')).firmas.map((f) => f.renglon)
    .find((g) => g.name === 'adhoc-lane-signed');
  assert.ok(firma && /riesgo alto \(regla: rutas-sensibles/.test(firma.resumen), JSON.stringify(firma));
  // por «hecho y avisado» (una pestaña sin permisos) y por la delegación, el freno lo niega antes del cuadro
  const palabras = [MARKER, 'adhoc', 'set', JSON.stringify({ reason: 'arreglo del combo de clientes', datos: 'sin-cambio', allowedFiles: ['skills/a/auth/b.js'] })];
  const rutina = ow.rutinaSinPermisos({ guion: 'adhoc-lane', pendientes: ['adhoc-lane'], palabras, destino: 'per', casa: tmp('home-'), topes: { delegado: 5, maximo: 8 }, cwd: arnes });
  assert.equal(rutina.ok, false);
  assert.match(rutina.motivo, /riesgo alto \(regla: rutas-sensibles/);
  assert.match(ow.pasaDelCupoDelegado(palabras, 5, arnes), /riesgo alto/);
  // sin la ruta de riesgo alto, no
  const sin = [MARKER, 'adhoc', 'set', JSON.stringify({ reason: 'arreglo del combo de clientes', datos: 'sin-cambio', allowedFiles: ['skills/a/combo/b.js'] })];
  assert.equal(ow.pasaDelCupoDelegado(sin, 5, arnes), null);
});

test('T4 Delegado_EditaRiesgoAlto_Frena — @story-8.174 @ac-3', () => {
  const raiz = tmp('t4-');
  const arnes = repoConOrigen(raiz, 'tycon-harness');
  const prod = repoConOrigen(raiz, 'producto');
  const home = tmp('home-');
  const state = conCarril(home, 'del', { via: 'delegacion' });
  conCarril(home, 'per');
  const ev = (sid, file, dir) => io.evaluate({ filePath: path.join(dir, file), sessionId: sid, cwd: dir, via: 'Edit', stateDir: state, installedRoots: [] });
  for (const f of ['skills/a/auth/b.js', '.tycon/production.json', 'scripts/x.sql']) {
    const r = ev('del', f, arnes);
    assert.equal(r.verdict.action, 'block', f);
    assert.equal(r.verdict.kind, 'adhoc-high-risk', f);
    assert.match(r.message, new RegExp(f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  // lo sensible del arnés, que hoy pasaba por la puerta real, también frena (con su propio freno)
  assert.equal(ev('del', 'scripts/lib/signatures.js', arnes).verdict.kind, 'adhoc-sensitive');
  // por la consola, con las formas que la puerta ya lee: la misma cuenta
  for (const command of ["sed -i '' 's/a/b/' skills/a/auth/b.js", "echo '{}' | tee .tycon/production.json", "echo '{}' > .tycon/production.json"]) {
    const b = bash.handle({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 'del', cwd: arnes,
      tool_input: { command } }, { stateDir: state, installedRoots: [] });
    assert.ok(b && /RUTA DE RIESGO ALTO/.test(b.block), `${command}: ${JSON.stringify(b)}`);
  }
  // el carril de una persona la escribe, en el arnés y en un producto
  assert.notEqual(ev('per', 'skills/a/auth/b.js', arnes).verdict.kind, 'adhoc-high-risk');
  assert.notEqual(ev('per', 'src/auth/x.ts', prod).verdict.kind, 'adhoc-high-risk');
  // lo que no es de riesgo alto pasa también al delegado
  assert.notEqual(ev('del', 'skills/a/b.js', arnes).verdict.kind, 'adhoc-high-risk');
  // un archivo de control de la constancia de controles del repo frena con adhoc-high-risk
  // (fuera de scripts/ci: desde la T-574 todo scripts/ci es sensible y frena con su propio freno)
  escribir(arnes, 'scripts/ci/controls-from-base.json', JSON.stringify({ controls: [{ script: 'tools/controles/mi-control.js' }] }));
  escribir(arnes, 'tools/controles/mi-control.js', '// x\n');
  const ctl = ev('del', 'tools/controles/mi-control.js', arnes);
  assert.equal(ctl.verdict.kind, 'adhoc-high-risk');
  assert.equal(ctl.verdict.regla, 'controles');
  escribir(arnes, 'scripts/ci/otro-control.js', '// x\n');
  assert.equal(ev('del', 'scripts/ci/otro-control.js', arnes).verdict.kind, 'adhoc-sensitive');
  // un enlace con nombre inocente que apunta a una migración: decide la ruta real
  escribir(arnes, 'db/001.sql', 'select 1;\n');
  fs.symlinkSync(path.join(arnes, 'db/001.sql'), path.join(arnes, 'notas.txt'));
  assert.equal(ev('del', 'notas.txt', arnes).verdict.kind, 'adhoc-high-risk');
});

// ── T6 ───────────────────────────────────────────────────────────────────────────────────────────

test('T6 Carril_SeMarcaRiesgoAlto — @story-8.174 @ac-5', () => {
  const raiz = tmp('t6-');
  const prod = repoConOrigen(raiz, 'producto');
  const home = tmp('home-');
  const state = conCarril(home, 'p1');
  // escribir una ruta común: no marca
  escribir(prod, 'src/app.ts');
  assert.equal(onEdit(home, 'p1', path.join(prod, 'src/app.ts')).status, 0);
  assert.equal(leerCarril(state, 'p1').riesgoAlto, undefined);
  // escribir una de riesgo alto: marca con la regla y el archivo
  escribir(prod, 'src/auth/x.ts');
  assert.equal(onEdit(home, 'p1', path.join(prod, 'src/auth/x.ts')).status, 0);
  const a = leerCarril(state, 'p1');
  assert.equal(a.riesgoAlto.regla, 'rutas-sensibles');
  assert.equal(a.riesgoAlto.archivo, path.join(prod, 'src/auth/x.ts'));
  // commitear una que la herramienta no vio (escrita por la consola): el freno de guardar la marca
  const prod2 = repoConOrigen(raiz, 'producto2');
  escribir(prod2, 'src/app.ts');
  escribir(prod2, 'db/migrations/001.sql', 'select 1;\n');
  git(prod2, 'add', 'db/migrations/001.sql');
  const state2 = conCarril(home, 'p2', { rutas: [path.join(prod2, 'src/app.ts')], bases: { [prod2]: adhocBase.traerBase(prod2) } });
  const d = saveBrake.decidir({ command: 'git commit -m x', cwd: prod2, sid: 'p2', home });
  assert.ok(d && d.texto, JSON.stringify(d));
  assert.equal(leerCarril(state2, 'p2').riesgoAlto.regla, 'porton-instalador-migracion');
  // un commit sin rutas de riesgo alto: no marca
  const otro = repoConOrigen(raiz, 'otro');
  const s3 = conCarril(home, 'p3');
  escribir(otro, 'src/app.ts');
  git(otro, 'add', '.');
  const d3 = saveBrake.decidir({ command: 'git commit -m x', cwd: otro, sid: 'p3', home });
  assert.ok(!d3 || !d3.texto, JSON.stringify(d3));
  assert.equal(leerCarril(s3, 'p3').riesgoAlto, undefined);
  // un archivo nuevo sin rastrear (un `git add -A && git commit` en el mismo comando) y con acentos en el nombre: marca
  const s4 = conCarril(home, 'p4');
  escribir(otro, 'db/migración nueva.sql', 'select 1;\n');
  const d4 = saveBrake.decidir({ command: 'git add -A && git commit -m x', cwd: otro, sid: 'p4', home });
  assert.ok(d4 && d4.texto, JSON.stringify(d4));
  assert.equal(leerCarril(s4, 'p4').riesgoAlto.archivo, path.join(otro, 'db/migración nueva.sql'));
  // un archivo de riesgo alto movido a una ruta común (`git mv`) también marca: la ruta vieja cuenta (hallazgo del pase)
  const movido = repoConOrigen(raiz, 'movido');
  escribir(movido, 'scripts/production/deploy.js');
  git(movido, 'add', '.');
  commitear(movido, 'deploy');
  git(movido, 'push', '-q', 'origin', 'main');
  const s6 = conCarril(home, 'p6', { bases: { [movido]: adhocBase.traerBase(movido) } });
  fs.mkdirSync(path.join(movido, 'lib'), { recursive: true });
  git(movido, 'mv', 'scripts/production/deploy.js', 'lib/deploy.js');
  const d6 = saveBrake.decidir({ command: 'git commit -m x', cwd: movido, sid: 'p6', home });
  assert.ok(d6 && d6.texto, JSON.stringify(d6));
  assert.equal(leerCarril(s6, 'p6').riesgoAlto.regla, 'produccion');
  // una ruta fuera de todo repo, aunque una carpeta de arriba se llame «auth» o «secret»: no marca (hallazgo del pase)
  const s7 = conCarril(home, 'p7');
  const afuera = path.join(tmp('secret-auth-'), 'auth', 'nota.js');
  escribir(path.dirname(afuera), 'nota.js');
  assert.equal(onEdit(home, 'p7', afuera).status, 0);
  assert.equal(leerCarril(s7, 'p7').riesgoAlto, undefined);
  // un registro del carril que no se lee no es «no hay carril»: el pedido pregunta, el commit avisa, y lo anota
  const s5 = conCarril(home, 'p5');
  fs.writeFileSync(path.join(s5, 'adhoc', 'p5.json'), '{ roto');
  const d5 = saveBrake.decidir({ command: 'gh pr create --fill', cwd: otro, sid: 'p5', home });
  assert.ok(d5 && /no pude leer el registro del camino rápido/.test(d5.pregunta), JSON.stringify(d5));
  const c5 = saveBrake.decidir({ command: 'git commit -m x', cwd: otro, sid: 'p5', home });
  assert.ok(c5 && /no pude leer el registro del camino rápido/.test(c5.aviso), JSON.stringify(c5));
  assert.match(fs.readFileSync(path.join(s5, 'gates.log'), 'utf8'), /registro del camino rápido ilegible/);
});

// ── T7 ───────────────────────────────────────────────────────────────────────────────────────────

test('T7 RiesgoAlto_SinConstancias_NoGuarda — @story-8.174 @ac-6', () => {
  const raiz = tmp('t7-');
  const prod = repoConOrigen(raiz, 'producto');
  const home = tmp('home-');
  escribir(prod, 'src/auth/x.ts');
  conCarril(home, 's7', { rutas: [path.join(prod, 'src/auth/x.ts')], bases: { [prod]: adhocBase.traerBase(prod) },
    riesgoAlto: { regla: 'rutas-sensibles', archivo: path.join(prod, 'src/auth/x.ts') } });
  for (const cmd of ['git commit -m x', 'git push origin main', 'gh pr create --fill']) {
    const d = saveBrake.decidir({ command: cmd, cwd: prod, sid: 's7', home });
    assert.ok(d && d.texto, `${cmd}: ${JSON.stringify(d)}`);
    assert.match(d.texto, /faltan los revisores y el pase/);
    assert.match(d.texto, /advisors --adhoc/);
    assert.match(d.texto, /deep-review-gate --adhoc/);
    // en un repo de producto, el freno elige el texto de producto
    assert.doesNotMatch(d.texto, /dueñ[oa]|coordinadora|delegaci|constancia/i);
  }
  // un comando que no guarda no frena
  assert.equal(saveBrake.decidir({ command: 'git status', cwd: prod, sid: 's7', home }), null);
});

// ── T8 ───────────────────────────────────────────────────────────────────────────────────────────

test('T8 Advisors_y_DeepReviewGate_ConAdhoc — @story-8.174 @ac-7', () => {
  const raiz = tmp('t8-');
  const prod = repoConOrigen(raiz, 'producto');
  const home = tmp('home-');
  escribir(prod, 'src/auth/x.ts', 'export const a = 1;\n');
  const state = conCarril(home, 's8', { rutas: [path.join(prod, 'src/auth/x.ts')], bases: { [prod]: adhocBase.traerBase(prod) },
    riesgoAlto: { regla: 'rutas-sensibles', archivo: path.join(prod, 'src/auth/x.ts') } });
  // `advisors` lee los paquetes de revisores del arnés: la HOME de prueba no tiene el enlace, y en el árbol que arma el nocturno tampoco se deduce solo
  const ctx = { home, sid: 's8', cwd: prod, env: { TYCON_GUIDES_DIR: path.resolve(SCRIPTS, '..', '..', '..') } };
  // advisors --adhoc: el set del diff del carril y el expected en el registro del carril
  const adv = cli(PIPELINE, ['advisors', '--adhoc'], ctx);
  assert.equal(adv.status, 0, adv.stderr);
  const set = JSON.parse(adv.stdout);
  assert.ok(Array.isArray(set.all) && set.all.length > 0, adv.stdout);
  assert.ok(set.files.includes(path.join(prod, 'src/auth/x.ts')));
  // sin historia, los revisores que piden una no entran
  for (const r of ['tycon-story-validator', 'tycon-spec-first-checker', 'tycon-ac-coverage-checker', 'tycon-deferral-tracker']) assert.ok(!set.all.includes(r), r);
  const a1 = leerCarril(state, 's8');
  assert.deepStrictEqual(a1.revisoresEsperados.expected, set.all);
  assert.equal(a1.revisoresEsperados.repo, prod);
  // --repo elige otro repo del carril para medir; uno que no es del carril se rechaza
  const otro = repoConOrigen(raiz, 'otro');
  const ajeno = repoConOrigen(raiz, 'ajeno');
  escribir(otro, 'src/b.ts');
  escribirCarril(state, 's8', { ...leerCarril(state, 's8'), rutas: [path.join(prod, 'src/auth/x.ts'), path.join(otro, 'src/b.ts')] });
  const conRepo = cli(PIPELINE, ['advisors', '--adhoc', '--repo', otro], ctx);
  assert.equal(conRepo.status, 0, conRepo.stderr);
  assert.equal(JSON.parse(conRepo.stdout).repo, otro);
  assert.equal(leerCarril(state, 's8').revisoresEsperados.repo, otro);
  const conAjeno = cli(PIPELINE, ['advisors', '--adhoc', '--repo', ajeno], ctx);
  assert.equal(conAjeno.status, 2);
  assert.match(conAjeno.stderr, /no es un repo del camino rápido/);
  assert.equal(cli(PIPELINE, ['advisors', '--adhoc'], ctx).status, 0);
  // sin corrida: no anota el inicio del paso de revisores de una corrida (step5-start)
  const runs = path.join(state, 'advisor-runs');
  assert.ok(!fs.existsSync(path.join(runs, 's8.jsonl')) || !/step5-start/.test(fs.readFileSync(path.join(runs, 's8.jsonl'), 'utf8')));
  // check-count --adhoc: sin los revisores lanzados no escribe la constancia; con uno que falta, tampoco
  const sinNada = cli(PIPELINE, ['check-count', '--adhoc'], ctx);
  assert.equal(sinNada.status, 2, sinNada.stdout);
  assert.equal(leerCarril(state, 's8').revisores, undefined);
  fs.mkdirSync(runs, { recursive: true });
  const ts = new Date(Date.now() + 1000).toISOString();
  if (set.all.length > 1) {
    fs.writeFileSync(path.join(runs, 's8.jsonl'), set.all.slice(1).map((r) => JSON.stringify({ ts, advisor: r })).join('\n') + '\n');
    const falta = cli(PIPELINE, ['check-count', '--adhoc'], ctx);
    assert.equal(falta.status, 2, falta.stdout);
    assert.match(falta.stderr, new RegExp(set.all[0]));
    assert.equal(leerCarril(state, 's8').revisores, undefined);
  }
  // con todos lanzados por la sesión desde ese momento, la escribe con la huella
  fs.writeFileSync(path.join(runs, 's8.jsonl'), set.all.map((r) => JSON.stringify({ ts, advisor: r })).join('\n') + '\n');
  const ok = cli(PIPELINE, ['check-count', '--adhoc'], ctx);
  assert.equal(ok.status, 0, ok.stderr);
  const a2 = leerCarril(state, 's8');
  assert.equal(a2.revisores.huella, adhocBase.huellaDelCarril(a2));
  // deep-review-gate --adhoc: decide con las reglas de siempre
  const gate = cli(PIPELINE, ['deep-review-gate', '--adhoc'], ctx);
  assert.equal(gate.status, 0, gate.stderr);
  const g = JSON.parse(gate.stdout);
  assert.equal(typeof g.run, 'boolean');
  assert.ok(g.reason);
  // mark-adversarial-result --adhoc: la constancia del pase en el registro del carril
  // (8.215, T16) una lente limpia sin su prueba guardada en disco: el carril no anota el pase
  const res = path.join(raiz, 'step-05b-adversarial.json');
  // las seis lentes del pase, por nombre: el cierre exige cada una, cada una con su prueba (A470)
  const SEIS = require(path.join(SCRIPTS, 'lib', 'adversarial-verdict.js')).LENTES_DEL_PASE;
  const caza = (dir, l) => path.join(dir, 'step-05b-probes', `caza-${l}`);
  const lentesDe = (dir) => SEIS.map((l) => ({ lens: l, estado: 'medida', count: 0, probe_dir: caza(dir, l) }));
  const guardarPruebas = (dir) => { for (const l of SEIS) { fs.mkdirSync(caza(dir, l), { recursive: true }); fs.writeFileSync(path.join(caza(dir, l), 'COMO-SE-CORRIO.txt'), 'cd /tmp/lab && node --test probe.test.js\n✔ recorre las ramas anidadas (2 ms)\n✔ ningún caso queda afuera (1 ms)\n'); fs.writeFileSync(path.join(caza(dir, l), 'probe.js.txt'), 'assert.deepEqual(recorrer([]), []) // la sonda\n'); } };
  // una lente limpia no cuenta con la nota sola (decisión B de la familia E): la sonda que corrió el cazador
  fs.writeFileSync(res, JSON.stringify({ confirmed: [], lentes: lentesDe(raiz), detalle: [] }));
  const sinPrueba = cli(MARKER, ['mark-adversarial-result', '0', '--adhoc', '--result', res, '--model', 'sonnet'], ctx);
  assert.equal(sinPrueba.status, 2, sinPrueba.stdout);
  assert.match(sinPrueba.stderr, /sin medir/);
  assert.equal(leerCarril(state, 's8').pase, undefined, 'no anotó nada');
  // (8.215, T20) con su prueba al lado del resultado, anota
  guardarPruebas(raiz);
  const m = cli(MARKER, ['mark-adversarial-result', '0', '--adhoc', '--result', res, '--model', 'sonnet'], ctx);
  assert.equal(m.status, 0, m.stderr);
  const a3 = leerCarril(state, 's8');
  assert.equal(a3.pase.huella, adhocBase.huellaDelCarril(a3));
  assert.equal(a3.pase.confirmados, 0);
  // (8.215, T20) y sin runDir: el resultado y la prueba en la carpeta por defecto del guion
  const sinCorrida = path.join(raiz, '.advisors', 'pipeline-runs', 'adversarial-sin-corrida');
  guardarPruebas(sinCorrida);
  const res2 = path.join(sinCorrida, 'step-05b-adversarial.json');
  fs.writeFileSync(res2, JSON.stringify({ confirmed: [], lentes: lentesDe(sinCorrida), detalle: [] }));
  const m2 = cli(MARKER, ['mark-adversarial-result', '0', '--adhoc', '--result', res2, '--model', 'sonnet'], ctx);
  assert.equal(m2.status, 0, m2.stderr);
  // cambiar un archivo entre pedir los revisores y contarlos: la cuenta no escribe la constancia
  assert.equal(cli(PIPELINE, ['advisors', '--adhoc'], ctx).status, 0);
  const lanzados = JSON.parse(cli(PIPELINE, ['advisors', '--adhoc'], ctx).stdout).all;
  const ts2 = new Date(Date.now() + 2000).toISOString();
  fs.appendFileSync(path.join(runs, 's8.jsonl'), lanzados.map((r) => JSON.stringify({ ts: ts2, advisor: r })).join('\n') + '\n');
  fs.writeFileSync(path.join(prod, 'src/auth/x.ts'), 'export const a = 3;\n');
  const cambiado = cli(PIPELINE, ['check-count', '--adhoc'], ctx);
  assert.equal(cambiado.status, 2, cambiado.stdout);
  assert.match(cambiado.stderr, /cambiaron después de pedir los revisores/);
  // un carril sólo de documentación: el portón no corre el pase y deja la constancia del salteo
  const home2 = tmp('home-');
  const docs = repoConOrigen(raiz, 'docs');
  escribir(docs, 'docs/guia.md', '# x\n');
  // un archivo fuera de todo repo (la carpeta temporal de la sesión) no deja la huella incompleta
  const suelto = path.join(tmp('suelto-'), 'nota.txt');
  fs.writeFileSync(suelto, 'x');
  const s2 = conCarril(home2, 's8b', { rutas: [path.join(docs, 'docs/guia.md'), suelto], bases: { [docs]: adhocBase.traerBase(docs) } });
  assert.ok(adhocBase.huellaCompleta(adhocBase.huellaDelCarril(leerCarril(s2, 's8b'))));
  const g2 = cli(PIPELINE, ['deep-review-gate', '--adhoc'], { home: home2, sid: 's8b', cwd: docs });
  assert.equal(g2.status, 0, g2.stderr);
  assert.equal(JSON.parse(g2.stdout).run, false, g2.stdout);
  assert.equal(leerCarril(s2, 's8b').pase.salteado, true);
  // con un repo de documentación y otro de código en el mismo carril, manda el más estricto: corre
  escribirCarril(s2, 's8b', { ...leerCarril(s2, 's8b'), pase: undefined, rutas: [path.join(docs, 'docs/guia.md'), path.join(prod, 'src/auth/x.ts')] });
  const g3 = cli(PIPELINE, ['deep-review-gate', '--adhoc'], { home: home2, sid: 's8b', cwd: docs });
  assert.equal(g3.status, 0, g3.stderr);
  assert.equal(JSON.parse(g3.stdout).run, true, g3.stdout);
  assert.equal(leerCarril(s2, 's8b').pase, undefined);
});

// Volver a pedir la lista para mirarla (la evidencia de pruebas, por ejemplo) reescribía la hora desde la que se cuentan
// los revisores, y los que ya habían dado limpio dejaban de contar. Mirar no cambia la cuenta; la vence sólo un cambio en
// lo revisado, como antes.
test('Advisors_Adhoc_PedirDeNuevoNoReiniciaLaCuenta — la cuenta se vence sólo si cambió lo revisado', () => {
  const raiz = tmp('t8c-');
  const prod = repoConOrigen(raiz, 'producto');
  const home = tmp('home-');
  const f = path.join(prod, 'src/auth/x.ts');
  const guia = path.join(prod, 'docs/guia.md');
  escribir(prod, 'src/auth/x.ts', 'export const a = 1;\n');
  escribir(prod, 'docs/guia.md', '# la guía\n');
  const state = conCarril(home, 's8c', { rutas: [f, guia], bases: { [prod]: adhocBase.traerBase(prod) }, riesgoAlto: { regla: 'rutas-sensibles', archivo: f } });
  const ctx = { home, sid: 's8c', cwd: prod, env: { TYCON_GUIDES_DIR: path.resolve(SCRIPTS, '..', '..', '..'),
    TYCON_PRODUCTION_AUTOINSTALL: '0', TYCON_GUARD_AUTO_UPDATE: '0', TYCON_WORKTREE_SWEEP: '0', TYCON_STUCK_PR_NOTICE: '0', TYCON_OFFICE_LINK: '0' } };
  const adv = cli(PIPELINE, ['advisors', '--adhoc'], ctx);
  assert.equal(adv.status, 0, adv.stderr);
  const lista = JSON.parse(adv.stdout).all;
  const pedido = leerCarril(state, 's8c').revisoresEsperados;
  // los revisores dan limpio enseguida de pedirlos
  const runs = path.join(state, 'advisor-runs');
  fs.mkdirSync(runs, { recursive: true });
  const ts = new Date(Date.parse(pedido.desde) + 1).toISOString();
  fs.writeFileSync(path.join(runs, 's8c.jsonl'), lista.map((r) => JSON.stringify({ ts, advisor: r })).join('\n') + '\n');
  // volver a pedir la lista sin cambiar nada: la misma lista y la cuenta intacta
  const otraVez = cli(PIPELINE, ['advisors', '--adhoc'], ctx);
  assert.equal(otraVez.status, 0, otraVez.stderr);
  assert.deepStrictEqual(JSON.parse(otraVez.stdout).all, lista);
  assert.deepStrictEqual(leerCarril(state, 's8c').revisoresEsperados, pedido, 'mirar la lista no toca la cuenta');
  const ok = cli(PIPELINE, ['check-count', '--adhoc'], ctx);
  assert.equal(ok.status, 0, ok.stderr);
  // 🔴 Falla con: la lista entera para lo que ya se revisó y sigue valiendo: la sesión la lanzaba otra vez. Con la regla del
  // freno de guardar, una guía tampoco pide otra vuelta. Nada queda pedido de nuevo: la constancia y la cuenta, intactas
  const carril = leerCarril(state, 's8c');
  const sigueValiendo = (porque) => {
    const r = cli(PIPELINE, ['advisors', '--adhoc'], ctx);
    assert.equal(r.status, 0, r.stderr);
    const s = JSON.parse(r.stdout);
    assert.deepStrictEqual([s.mode, s.all, s.reviewed], ['still-reviewed', [], lista], porque);
    assert.match(s.nota, /lo revisado sigue valiendo/);
    assert.deepStrictEqual(leerCarril(state, 's8c'), carril, porque);
  };
  sigueValiendo('nada cambió');
  fs.writeFileSync(guia, '# la guía, cambiada\n');
  sigueValiendo('cambió una guía');
  // lo contrario: con un revisor que pide y no miró, o con un renglón de código cambiado, la lista entera y otra cuenta
  const listaEntera = (porque) => {
    const antes = leerCarril(state, 's8c').revisoresEsperados;
    const r = cli(PIPELINE, ['advisors', '--adhoc'], ctx);
    assert.equal(r.status, 0, r.stderr);
    assert.deepStrictEqual(JSON.parse(r.stdout).all, lista, porque);
    assert.notEqual(leerCarril(state, 's8c').revisoresEsperados.desde, antes.desde, porque);
  };
  escribirCarril(state, 's8c', { ...carril, revisores: { ...carril.revisores, ran: lista.slice(1) } });
  listaEntera('uno de los que pide no miró');
  escribirCarril(state, 's8c', carril);
  fs.writeFileSync(f, 'export const a = 2;\n');
  listaEntera('cambió un renglón de código revisado');
  // el cambio se deshace: lo revisado vuelve a valer, y la vuelta que quedó pedida no traba la de otro camino corto
  fs.writeFileSync(f, 'export const a = 1;\n');
  const deshecho = JSON.parse(cli(PIPELINE, ['advisors', '--adhoc'], ctx).stdout);
  assert.equal(deshecho.mode, 'still-reviewed');
  assert.equal(leerCarril(state, 's8c').revisoresEsperados, undefined, 'no queda una vuelta abierta que nadie va a cerrar');
  assert.deepStrictEqual(leerCarril(state, 's8c').revisores, carril.revisores);
  fs.writeFileSync(f, 'export const a = 2;\n');
  const otraVuelta = cli(PIPELINE, ['advisors', '--adhoc'], ctx);
  assert.deepStrictEqual(JSON.parse(otraVuelta.stdout).all, lista);
  // con la vuelta pedida y sin cerrar, una guía cambiada también la arranca de nuevo: la huella no la cuenta y el sello sí
  fs.writeFileSync(guia, '# la guía, cambiada otra vez\n');
  listaEntera('cambiar una guía del carril vence la cuenta');
  const falta = cli(PIPELINE, ['check-count', '--adhoc'], ctx);
  assert.equal(falta.status, 2, falta.stdout);
  assert.match(falta.stderr, /faltan/);
});

// ── T9 ───────────────────────────────────────────────────────────────────────────────────────────

test('T9 RiesgoAlto_ConConstancias_NoFrena_YVencen — @story-8.174 @ac-8 @ac-9', () => {
  const raiz = tmp('t9-');
  const prod = repoConOrigen(raiz, 'producto');
  const home = tmp('home-');
  const f = path.join(prod, 'src/auth/x.ts');
  escribir(prod, 'src/auth/x.ts', 'export const a = 1;\n');
  const base = { rutas: [f], bases: { [prod]: adhocBase.traerBase(prod) }, riesgoAlto: { regla: 'rutas-sensibles', archivo: f } };
  const huella = adhocBase.huellaDelCarril(base);
  const state = conCarril(home, 's9', { ...base, revisores: { huella, at: new Date().toISOString() }, pase: { huella, at: new Date().toISOString(), confirmados: 0 } });
  const d = saveBrake.decidir({ command: 'gh pr create --fill', cwd: prod, sid: 's9', home });
  // no frena por las constancias ni pide ningún ok firmado: el pedido pregunta como todo pedido del camino rápido
  assert.ok(d && !d.texto && typeof d.pregunta === 'string', JSON.stringify(d));
  assert.doesNotMatch(d.pregunta, /firm|ok de guardar|approve-save|faltan los revisores/i);
  // un archivo de código editado después vence las dos
  fs.writeFileSync(f, 'export const a = 2;\n');
  const d2 = saveBrake.decidir({ command: 'git commit -m x', cwd: prod, sid: 's9', home });
  assert.ok(d2 && d2.texto, JSON.stringify(d2));
  assert.match(d2.texto, /faltan los revisores y el pase/);
  assert.ok(leerCarril(state, 's9').riesgoAlto);
  // un archivo de riesgo alto que no es código (una migración) editado después también las vence
  const m = path.join(prod, 'db/001.sql');
  escribir(prod, 'db/001.sql', 'select 1;\n');
  const conMigracion = { ...base, rutas: [f, m] };
  const h2 = adhocBase.huellaDelCarril(conMigracion);
  escribirCarril(state, 's9', { ...leerCarril(state, 's9'), rutas: [f, m], revisores: { huella: h2 }, pase: { huella: h2, confirmados: 0 } });
  assert.ok(!(saveBrake.decidir({ command: 'git commit -m x', cwd: prod, sid: 's9', home }) || {}).texto);
  fs.writeFileSync(m, 'drop table x;\n');
  const d3 = saveBrake.decidir({ command: 'git commit -m x', cwd: prod, sid: 's9', home });
  assert.ok(d3 && d3.texto, JSON.stringify(d3));
  // un archivo seguido que el carril no anotó, cambiado después (por `git apply`, por ejemplo): vence (hallazgo del pase)
  escribir(prod, 'src/otro.js', 'x\n');
  git(prod, 'add', 'src/otro.js');
  commitear(prod, 'otro');
  const h3 = adhocBase.huellaDelCarril(conMigracion);
  fs.writeFileSync(path.join(prod, 'src/otro.js'), 'y\n');
  assert.notEqual(adhocBase.huellaDelCarril(conMigracion), h3);
});

// ── T16-T19: la rama atrasada contra main ────────────────────────────────────────────────────────

/** Un repo en una rama con un commit propio, y `entraAMain`: otro pedido que llega a `main` después de que la rama salió. */
function ramaAtrasada(raiz, nombre) {
  const dir = repoConOrigen(raiz, nombre);
  escribir(dir, 'src/propio.js', 'a\n');
  escribir(dir, 'src/auth/x.ts', 'a\n');
  git(dir, 'add', '.');
  commitear(dir, 'base del producto');
  git(dir, 'push', '-q', 'origin', 'main');
  const otro = path.join(raiz, `${nombre}-otro`);
  execFileSync('git', ['clone', '-q', path.join(raiz, `${nombre}-origen.git`), otro]);
  git(dir, 'switch', '-qc', 'rama');
  escribir(dir, 'src/propio.js', 'b\n');
  git(dir, 'add', '.');
  commitear(dir, 'lo propio');
  const entraAMain = (rel, txt = 'de otro pedido\n') => {
    escribir(otro, rel, txt);
    git(otro, 'add', '.');
    commitear(otro, 'otro pedido');
    git(otro, 'push', '-q', 'origin', 'main');
    return git(otro, 'rev-parse', 'HEAD');
  };
  const traerMain = () => { git(dir, 'fetch', '-q', 'origin', 'main'); git(dir, '-c', 'user.email=a@b', '-c', 'user.name=a', 'merge', '-q', '--no-edit', 'FETCH_HEAD'); };
  return { dir, entraAMain, traerMain, propio: path.join(dir, 'src/propio.js') };
}
// un pedido: los frenos del carril lo miran como al commit, y es lo que pregunta (desde que la persona aprueba el pedido
// y no el commit, el commit del carril pasa sin pregunta)
const guardar = (dir, sid, home) => saveBrake.decidir({ command: 'gh pr create --fill', cwd: dir, sid, home });
const marcaDe = (archivo, ts = new Date().toISOString()) => ({ regla: 'rutas-sensibles', archivo, motivo: 'de prueba', ts });

test('T16 RamaAtrasada_LoDeOtroPedidoNoEsPropio', () => {
  const raiz = tmp('t16-');
  const home = tmp('home-');
  const { dir, entraAMain, propio } = ramaAtrasada(raiz, 'producto');
  entraAMain('src/auth/x.ts');
  // la base se anota después de que el otro pedido entró: lo suyo no se mide como de la rama
  const b = adhocBase.traerBase(dir);
  assert.deepStrictEqual(medidos({ rutas: [propio], bases: { [dir]: b } }).porRepo[dir], ['src/propio.js']);
  const state = conCarril(home, 's16', { rutas: [propio], bases: { [dir]: b } });
  const d = guardar(dir, 's16', home);
  assert.ok(d && !d.texto && d.pregunta, JSON.stringify(d));
  assert.equal(leerCarril(state, 's16').riesgoAlto, undefined);
  // una base que el repo no tiene es una medición incompleta, no «nada cambió»
  const rota = medidos({ rutas: [propio], bases: { [dir]: { sha: 'a'.repeat(40), traida: true } } });
  assert.ok(rota.fallas.length, JSON.stringify(rota));
});

test('T17 MarcaPegada_SeVuelveAMedirAntesDeFrenar', () => {
  const raiz = tmp('t17-');
  const home = tmp('home-');
  const { dir, entraAMain, traerMain, propio } = ramaAtrasada(raiz, 'producto');
  const marcado = path.join(dir, 'src/auth/x.ts');
  entraAMain('src/auth/x.ts');
  const b = adhocBase.traerBase(dir);
  // main avanza más allá de la base anotada y la rama lo trae: la marca vieja se levanta, y la ruta deja de contar
  const ultimo = entraAMain('src/auth/y.ts');
  traerMain();
  const state = conCarril(home, 's17', { rutas: [propio, marcado], bases: { [dir]: b }, riesgoAlto: marcaDe(marcado) });
  const d = guardar(dir, 's17', home);
  assert.ok(d && !d.texto && d.pregunta, JSON.stringify(d));
  const a = leerCarril(state, 's17');
  assert.equal(a.riesgoAlto, undefined);
  assert.equal(a.bases[dir].sha, ultimo);
  assert.deepStrictEqual(medidos(a).porRepo[dir], ['src/propio.js']);
  // una edición de verdad, restaurada después: la marca era correcta, y ya no tiene de qué agarrarse
  const r = ramaAtrasada(raiz, 'restaurada');
  const x = path.join(r.dir, 'src/auth/x.ts');
  fs.writeFileSync(x, 'editado\n');
  const s2 = conCarril(home, 's17b', { rutas: [r.propio, x], files: [x], bases: { [r.dir]: adhocBase.traerBase(r.dir) }, riesgoAlto: marcaDe(x) });
  assert.ok(guardar(r.dir, 's17b', home).texto);
  assert.ok(leerCarril(s2, 's17b').riesgoAlto);
  fs.writeFileSync(x, 'a\n');
  assert.ok(!guardar(r.dir, 's17b', home).texto);
  assert.equal(leerCarril(s2, 's17b').riesgoAlto, undefined);
});

test('T18 RamaAtrasada_LoPropioSigueFrenando', () => {
  const raiz = tmp('t18-');
  const home = tmp('home-');
  const frena = (nombre, armar) => {
    const r = ramaAtrasada(raiz, nombre);
    const carril = armar(r);
    const state = conCarril(home, nombre, carril);
    const d = guardar(r.dir, nombre, home);
    assert.ok(d && d.texto, `${nombre}: ${JSON.stringify(d)}`);
    assert.match(d.texto, /faltan los revisores y el pase/, nombre);
    assert.ok(leerCarril(state, nombre).riesgoAlto, nombre);
    return d;
  };
  const conMarca = (r, rel) => ({ rutas: [path.join(r.dir, rel)], bases: { [r.dir]: adhocBase.traerBase(r.dir) }, riesgoAlto: marcaDe(path.join(r.dir, rel)) });
  // commiteado en la rama, con main traído después
  frena('commiteado', (r) => {
    const c = conMarca(r, 'src/auth/x.ts');
    escribir(r.dir, 'src/auth/x.ts', 'propio\n');
    git(r.dir, 'add', '.');
    commitear(r.dir, 'auth');
    r.entraAMain('src/otro.js');
    r.traerMain();
    return c;
  });
  // sin commitear, y sin marca todavía: lo mide y la pone
  frena('sin-commitear', (r) => {
    escribir(r.dir, 'src/auth/x.ts', 'propio\n');
    return { rutas: [r.propio], bases: { [r.dir]: adhocBase.traerBase(r.dir) } };
  });
  // un cambio escondido en el commit del merge: el árbol no es el de main
  const escondido = frena('en-el-merge', (r) => {
    const c = { rutas: [r.propio], bases: { [r.dir]: adhocBase.traerBase(r.dir) } };
    r.entraAMain('src/auth/y.ts');
    git(r.dir, 'fetch', '-q', 'origin', 'main');
    git(r.dir, '-c', 'user.email=a@b', '-c', 'user.name=a', 'merge', '-q', '--no-commit', '--no-ff', 'FETCH_HEAD');
    escribir(r.dir, 'src/auth/y.ts', 'escondido\n');
    git(r.dir, 'add', '.');
    commitear(r.dir, 'merge');
    return c;
  });
  // the message names the file as the system writes it: with `\` on Windows
  assert.match(escondido.texto, /auth[\\/]y\.ts/);
  // sin red no se levanta: no se pudo volver a medir
  frena('sin-red', (r) => {
    const c = conMarca(r, 'src/auth/x.ts');
    git(r.dir, 'remote', 'set-url', 'origin', path.join(raiz, 'no-existe.git'));
    return c;
  });
  // otro remoto con la rama como su main: la base no se toma de ahí
  frena('otro-remoto', (r) => {
    const c = conMarca(r, 'src/auth/x.ts');
    escribir(r.dir, 'src/auth/x.ts', 'propio\n');
    git(r.dir, 'add', '.');
    commitear(r.dir, 'auth');
    const falso = path.join(raiz, 'falso.git');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', falso]);
    git(r.dir, 'push', '-q', falso, 'HEAD:main');
    git(r.dir, 'remote', 'set-url', 'origin', falso);
    return c;
  });
  // en otra rama, después de la marca: pasarse de rama no la levanta
  frena('otra-rama', (r) => {
    const c = conMarca(r, 'src/auth/x.ts');
    git(r.dir, 'switch', '-qc', 'con-auth');
    escribir(r.dir, 'src/auth/x.ts', 'propio\n');
    git(r.dir, 'add', '.');
    commitear(r.dir, 'auth');
    git(r.dir, 'switch', '-q', 'rama');
    return c;
  });
  // una marca con una hora que no se lee: mira todas las ramas, sin límite de fecha
  frena('hora-ilegible', (r) => {
    const c = conMarca(r, 'src/auth/x.ts');
    c.riesgoAlto.ts = 'basura';
    git(r.dir, 'switch', '-qc', 'con-auth');
    escribir(r.dir, 'src/auth/x.ts', 'de antes\n');
    git(r.dir, 'add', '.');
    execFileSync('git', ['-C', r.dir, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'auth vieja'], { stdio: 'ignore', env: { ...process.env, GIT_COMMITTER_DATE: '2001-01-01T00:00:00Z' } });
    git(r.dir, 'switch', '-q', 'rama');
    return c;
  });
  // escondido de git con una bandera del índice: la marca queda
  for (const bandera of ['--skip-worktree', '--assume-unchanged']) {
    frena(`bandera${bandera}`, (r) => {
      const c = conMarca(r, 'src/auth/x.ts');
      escribir(r.dir, 'src/auth/x.ts', 'propio\n');
      git(r.dir, 'update-index', bandera, 'src/auth/x.ts');
      return c;
    });
    // sin marca todavía: lo anotado con bandera sigue en la medición, y marca
    frena(`bandera-sin-marca${bandera}`, (r) => {
      const x = path.join(r.dir, 'src/auth/x.ts');
      escribir(r.dir, 'src/auth/x.ts', 'propio\n');
      git(r.dir, 'update-index', bandera, 'src/auth/x.ts');
      return { rutas: [r.propio, x], bases: { [r.dir]: adhocBase.traerBase(r.dir) } };
    });
  }
  // la marca en un enlace cambiado, con el destino igual: no se levanta por lo que dice el destino
  frena('enlace', (r) => {
    const enlace = path.join(r.dir, 'src/enlace.ts');
    fs.symlinkSync(path.join(r.dir, 'src/auth/x.ts'), enlace);
    return { rutas: [enlace], bases: { [r.dir]: adhocBase.traerBase(r.dir) }, riesgoAlto: marcaDe(enlace) };
  });
  // git que falla a mitad de la medición (el freno de riesgo: el de pantalla mide desde `origin/main` y no usa esta base):
  // lo preparado se sigue midiendo y marca; con una marca puesta, no se levanta
  // la base lleva el `origin` de hoy: sin él sería un carril viejo, que no se mide (8.190, AC 15)
  const rota = { sha: 'a'.repeat(40), traida: true, origen: path.join(raiz, 'no-existe.git') };
  const incompleta = (nombre, armar) => {
    const r = ramaAtrasada(raiz, nombre);
    git(r.dir, 'remote', 'set-url', 'origin', path.join(raiz, 'no-existe.git'));
    const state = conCarril(home, nombre, { rutas: [r.propio], bases: { [r.dir]: rota }, ...armar(r) });
    // the notice names the file with the system's separator: `\` on Windows
    assert.match(guardar(r.dir, nombre, home).texto, /auth[\\/]x\.ts/, nombre);
    const d = saveBrake.frenoDelRiesgo(leerCarril(state, nombre), nombre, home, [r.dir]);
    assert.ok(d && d.texto, `${nombre}: ${JSON.stringify(d)}`);
    assert.match(d.texto, /auth[\\/]x\.ts/, nombre);
    assert.ok(leerCarril(state, nombre).riesgoAlto, nombre);
  };
  incompleta('base-rota-sin-marca', (r) => {
    escribir(r.dir, 'src/auth/x.ts', 'propio\n');
    git(r.dir, 'add', '.');
    return {};
  });
  incompleta('base-rota-con-marca', (r) => ({ riesgoAlto: marcaDe(path.join(r.dir, 'src/auth/x.ts')) }));
  // un archivo ignorado, que git no mide
  frena('ignorado', (r) => {
    fs.writeFileSync(path.join(r.dir, '.git', 'info', 'exclude'), 'src/auth/z.ts\n');
    escribir(r.dir, 'src/auth/z.ts', 'propio\n');
    return conMarca(r, 'src/auth/z.ts');
  });
  // fuera de todo repo
  const suelto = path.join(tmp('suelto-'), 'auth', 'x.sql');
  frena('fuera-de-un-repo', (r) => {
    fs.mkdirSync(path.dirname(suelto), { recursive: true });
    fs.writeFileSync(suelto, 'x\n');
    return { rutas: [suelto], bases: { [r.dir]: adhocBase.traerBase(r.dir) }, riesgoAlto: marcaDe(suelto) };
  });
});

test('T19 Constancias_NoVencenPorTraerMain_SiLoPropioNoCambio', () => {
  const raiz = tmp('t19-');
  const home = tmp('home-');
  const { dir, entraAMain, traerMain, propio } = ramaAtrasada(raiz, 'producto');
  const f = path.join(dir, 'src/auth/x.ts');
  escribir(dir, 'src/auth/x.ts', 'propio\n');
  git(dir, 'add', '.');
  commitear(dir, 'auth');
  const carril = { rutas: [propio, f], bases: { [dir]: adhocBase.traerBase(dir) }, riesgoAlto: marcaDe(f) };
  const huella = adhocBase.huellaDelCarril(carril);
  const state = conCarril(home, 's19', { ...carril, revisores: { huella }, pase: { huella, confirmados: 0 } });
  entraAMain('src/nuevo.js');
  traerMain();
  const d = guardar(dir, 's19', home);
  assert.ok(d && !d.texto && d.pregunta, JSON.stringify(d));
  assert.ok(leerCarril(state, 's19').riesgoAlto);
  // con lo propio cambiado, sí vencen
  fs.writeFileSync(f, 'otro cambio\n');
  assert.ok(guardar(dir, 's19', home).texto);
});

test('T20 Pantalla_LaDeOtroPedidoNoPideMaqueta', () => {
  const raiz = tmp('t20-');
  const home = tmp('home-');
  const { dir, entraAMain, traerMain, propio } = ramaAtrasada(raiz, 'producto');
  const b = adhocBase.traerBase(dir);
  entraAMain('src/components/Otra.tsx');
  traerMain();
  // la copia local de `main` se quedó atrás: la pantalla parece propia hasta traerlo otra vez
  git(dir, 'update-ref', 'refs/remotes/origin/main', b.sha);
  const state = conCarril(home, 's20', { rutas: [propio], bases: { [dir]: b } });
  const d = guardar(dir, 's20', home);
  assert.ok(d && !d.texto && d.pregunta, JSON.stringify(d));
  assert.notEqual(leerCarril(state, 's20').bases[dir].sha, b.sha);
  // la pantalla propia sí la pide
  escribir(dir, 'src/components/Propia.tsx', 'export const P = 1;\n');
  const d2 = guardar(dir, 's20', home);
  assert.ok(d2 && d2.texto, JSON.stringify(d2));
  assert.match(d2.texto, /toca una pantalla/);
  // sin red no se puede volver a medir: sigue pidiéndola, lo dice y queda en el registro
  const r = ramaAtrasada(raiz, 'sin-red');
  const b2 = adhocBase.traerBase(r.dir);
  r.entraAMain('src/components/Otra.tsx');
  r.traerMain();
  git(r.dir, 'update-ref', 'refs/remotes/origin/main', b2.sha);
  git(r.dir, 'remote', 'set-url', 'origin', path.join(raiz, 'no-existe.git'));
  const s2 = conCarril(home, 's20b', { rutas: [r.propio], bases: { [r.dir]: b2 } });
  const d3 = guardar(r.dir, 's20b', home);
  assert.ok(d3 && d3.texto, JSON.stringify(d3));
  assert.match(d3.texto, /toca una pantalla/);
  assert.match(fs.readFileSync(path.join(s2, 'gates.log'), 'utf8'), /sigue con la base anotada/);
});

// 🔴 Falla con: el freno del riesgo que sale sin mirar cuando la medición falló: con la base anotada rota, lo commiteado pasa.
test('RiesgoCommiteado_ConLaBaseAnotadaRota_SigueFrenando @story-8.181 @ac-13', () => {
  const raiz = tmp('base-rota-');
  const home = tmp('home-');
  const rota = { sha: 'a'.repeat(40), traida: true };
  const armar = (nombre) => {
    const r = ramaAtrasada(raiz, nombre);
    escribir(r.dir, 'src/auth/nuevo.ts', 'propio\n');
    git(r.dir, 'add', '.');
    commitear(r.dir, 'lo propio de riesgo');
    return r;
  };
  // con red: trae `main`, mide de nuevo y pone la marca
  const conRed = armar('con-red');
  const s1 = conCarril(home, 'con-red', { rutas: [conRed.propio], bases: { [conRed.dir]: { ...rota, origen: git(conRed.dir, 'remote', 'get-url', 'origin') } } });
  const d1 = guardar(conRed.dir, 'con-red', home);
  assert.match(d1.texto, /auth[\\/]nuevo\.ts/, d1.texto);
  assert.ok(leerCarril(s1, 'con-red').riesgoAlto);
  assert.notEqual(leerCarril(s1, 'con-red').bases[conRed.dir].sha, rota.sha);
  // sin red, con la copia local de `main`: mide desde ella y frena por los revisores, no por «no pude medir» (8.190, AC 8)
  const sinRed = armar('sin-red');
  const noExiste = path.join(raiz, 'no-existe.git');
  git(sinRed.dir, 'remote', 'set-url', 'origin', noExiste);
  conCarril(home, 'sin-red', { rutas: [sinRed.propio], bases: { [sinRed.dir]: { ...rota, origen: noExiste } } });
  assert.match(guardar(sinRed.dir, 'sin-red', home).texto, /faltan los revisores y el pase/);
});

// 🔴 Falla con: la marca de un worktree anidado borrado, que se levanta sola con su rama viva: lo de riesgo se empuja sin revisores.
test('Marca_DeUnWorktreeBorrado_NoSeLevanta @story-8.181 @ac-13', () => {
  const raiz = tmp('wt-borrado-');
  const home = tmp('home-');
  const { dir, propio } = ramaAtrasada(raiz, 'producto');
  const wt = path.join(dir, '.claude', 'worktrees', 'x');
  git(dir, 'worktree', 'add', '-q', '-b', 'story/x', wt);
  escribir(wt, 'src/auth/y.ts', 'de riesgo\n');
  git(wt, 'add', '.');
  commitear(wt, 'lo de riesgo');
  const b = adhocBase.traerBase(dir);
  const f = path.join(wt, 'src/auth/y.ts');
  const state = conCarril(home, 'sw', { rutas: [propio, f], bases: { [dir]: b, [wt]: b }, riesgoAlto: marcaDe(f) });
  git(dir, 'worktree', 'remove', '--force', wt);
  const d = saveBrake.decidir({ command: 'git push origin story/x', cwd: dir, sid: 'sw', home });
  assert.ok(d && d.texto, JSON.stringify(d));
  assert.match(d.texto, /faltan los revisores y el pase/);
  assert.ok(leerCarril(state, 'sw').riesgoAlto, 'la marca queda');
});

test('T21 RepoAjeno_NoEntraAlCarrilAlGuardar', () => {
  const raiz = tmp('t21-');
  const home = tmp('home-');
  const { dir, propio } = ramaAtrasada(raiz, 'producto');
  const ajeno = ramaAtrasada(raiz, 'ajeno');
  const f = path.join(dir, 'src/auth/x.ts');
  escribir(dir, 'src/auth/x.ts', 'propio\n');
  const state = conCarril(home, 's21', { rutas: [propio, f], bases: { [dir]: adhocBase.traerBase(dir) }, riesgoAlto: marcaDe(f) });
  // un commit en el repo ajeno (un pull request siempre es del carril). Sin la configuración global de git de quien corre:
  // su carpeta de hooks no es la de la casa de la prueba, y no se ofrecería el click (T-985)
  const global = path.join(home, 'gitconfig-vacio');
  fs.writeFileSync(global, '');
  const antes = { g: process.env.GIT_CONFIG_GLOBAL, s: process.env.GIT_CONFIG_NOSYSTEM };
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: '1' });
  let d;
  try { d = saveBrake.decidir({ command: 'git commit -m x', cwd: ajeno.dir, sid: 's21', home }); } finally {
    for (const [k, v] of [['GIT_CONFIG_GLOBAL', antes.g], ['GIT_CONFIG_NOSYSTEM', antes.s]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  assert.ok(d.texto);
  // sigue frenando, ahora con el pedido del click anotado (8.236)
  assert.match(d.texto, /adhoc allow-foreign-save/);
  assert.ok(leerCarril(state, 's21').guardadoAjeno, 'el pedido queda en el carril');
  assert.deepStrictEqual(Object.keys(leerCarril(state, 's21').bases), [dir]);
});

// Un subagente que escribe: el gancho corre como en el uso real y no se puede caer (si se cayera, «no anotó» pasaría por bueno).
function comoSubagente(home, sid, file, env = {}) {
  const r = spawnSync(process.execPath, [ON_EDIT], {
    input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Write', session_id: sid, agent_id: 'agente-del-pase', agent_type: 'general-purpose', tool_input: { file_path: file } }),
    env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, ...env }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, `el gancho se cayó: ${r.stderr}`);
  return r;
}

// 🔴 Falla con: la sonda de un agente del pase (en su laboratorio o en step-05b-probes) entra al carril y vence las constancias.
test('T22 SondaDeSubagente_NoEntraAlCarril_ElCodigoDeUnSubagenteSi', () => {
  const raiz = tmp('t22-');
  const home = tmp('home-');
  const dir = repoConOrigen(raiz, 'producto');
  escribir(dir, '.gitignore', '**/.advisors/*\n');
  git(dir, 'add', '.');
  commitear(dir, 'ignora la evidencia');
  const propio = path.join(dir, 'src/lib/x.js');
  escribir(dir, 'src/lib/x.js', 'module.exports = 1;\n');
  const state = conCarril(home, 's22', { rutas: [propio], bases: { [dir]: adhocBase.traerBase(dir) } });
  const huella = adhocBase.huellaDelCarril(leerCarril(state, 's22'));
  // (a) la sonda en su laboratorio, con su propio repo, fuera de los repos del carril
  const lab = path.join(tmp('probe.'), 'lab');
  execFileSync('git', ['init', '-q', lab]);
  escribir(lab, 'probe.js', 'console.log(1);\n');
  comoSubagente(home, 's22', path.join(lab, 'probe.js'));
  // (a') la sonda en una carpeta suelta, que no es de ningún repo
  const suelta = tmp('probe.');
  escribir(suelta, 'probe.js', 'console.log(3);\n');
  assert.ok(adhocBase.ubicar(path.join(suelta, 'probe.js')).fuera, 'la carpeta suelta está fuera de todo repo');
  comoSubagente(home, 's22', path.join(suelta, 'probe.js'));
  // (b) la sonda guardada como prueba del hallazgo, dentro del repo del carril
  const guardada = path.join(dir, '.advisors/pipeline-runs/x-1/step-05b-probes/lente-1/probe.js');
  escribir(dir, '.advisors/pipeline-runs/x-1/step-05b-probes/lente-1/probe.js', 'console.log(2);\n');
  comoSubagente(home, 's22', guardada);
  const despues = leerCarril(state, 's22');
  assert.deepStrictEqual(despues.rutas, [propio], 'ninguna sonda se anotó');
  assert.deepStrictEqual(Object.keys(despues.bases), [dir], 'ningún repo nuevo');
  assert.equal(adhocBase.huellaDelCarril(despues), huella, 'la huella de las constancias no cambia');
  // el código que escribe un subagente dentro del repo del carril se sigue anotando y cambia la huella
  const delSubagente = path.join(dir, 'src/lib/y.js');
  escribir(dir, 'src/lib/y.js', 'module.exports = 2;\n');
  comoSubagente(home, 's22', delSubagente);
  const conCodigo = leerCarril(state, 's22');
  assert.ok(conCodigo.rutas.includes(delSubagente), 'el código del subagente se anota');
  assert.notEqual(adhocBase.huellaDelCarril(conCodigo), huella);
  // la sesión misma sigue anotando lo que escribe fuera del repo, como siempre
  onEdit(home, 's22', path.join(lab, 'probe.js'));
  assert.ok(leerCarril(state, 's22').rutas.includes(path.join(lab, 'probe.js')));
});

// 🔴 Falla con: git no contesta al ubicar el archivo y el código que un subagente escribe en el repo del carril se toma por sonda.
test('T23 SubagenteConGitQueNoContesta_SeAnotaIgual', { skip: process.platform === 'win32' && 'el git falso es un guion de sh' }, () => {
  const raiz = tmp('t23-');
  const home = tmp('home-');
  const dir = repoConOrigen(raiz, 'producto');
  const state = conCarril(home, 's23', { rutas: [], bases: { [dir]: adhocBase.traerBase(dir) } });
  const bin = tmp('bin-');
  const disparo = path.join(bin, 'disparo');
  const gitReal = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  // git no contesta en ningún lugar del repo: la carpeta del archivo hereda la búsqueda de la raíz (T-2368), y su falla
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *"${dir}"*"rev-parse --show-toplevel"*) : > "${disparo}"; echo "fatal: unable to read index" >&2; exit 128;; esac\nexec "${gitReal}" "$@"\n`, { mode: 0o755 });
  const archivo = path.join(dir, 'src/a.js');
  escribir(dir, 'src/a.js', 'module.exports = 1;\n');
  comoSubagente(home, 's23', archivo, { PATH: `${bin}${path.delimiter}${process.env.PATH}` });
  assert.ok(fs.existsSync(disparo), 'el git falso contestó con error: la prueba mide esa rama');
  assert.deepStrictEqual(adhocBase.ubicar(archivo).raiz, dir, 'con git sano el archivo está en el repo del carril');
  assert.ok(leerCarril(state, 's23').rutas.includes(archivo), 'ante la duda, se anota');
});

// 🔴 Falla con: una subcarpeta donde git falla de verdad (su propio `.git` roto) tomada por la del repo de arriba: el código
// que un subagente escribe ahí se tomaría por trabajo medido. Se le pregunta a git, que no contesta, y se anota (T-2368).
test('T23b SubcarpetaConGitRoto_SeAnotaIgual', () => {
  const raiz = tmp('t23b-');
  const home = tmp('home-');
  const dir = repoConOrigen(raiz, 'producto');
  const state = conCarril(home, 's23b', { rutas: [], bases: { [dir]: adhocBase.traerBase(dir) } });
  escribir(dir, 'vendor/.git', 'esto no es un repo\n');
  const archivo = path.join(dir, 'vendor/lib/a.js');
  escribir(dir, 'vendor/lib/a.js', 'module.exports = 1;\n');
  assert.ok(adhocBase.ubicar(archivo).falla, 'git no contesta en la subcarpeta del .git roto');
  comoSubagente(home, 's23b', archivo);
  assert.ok(leerCarril(state, 's23b').rutas.includes(archivo), 'ante la duda, se anota');
});

// 🔴 Falla con: un nombre que sólo parece de la carpeta de sondas (con `..`, o con `.advisors` dentro de src/) deja código sin anotar.
test('T24 RutaQueSoloPareceDeSondas_SeAnota', () => {
  const raiz = tmp('t24-');
  const home = tmp('home-');
  const dir = repoConOrigen(raiz, 'producto');
  const state = conCarril(home, 's24', { rutas: [], bases: { [dir]: adhocBase.traerBase(dir) } });
  escribir(dir, 'src/evil.js', 'module.exports = 1;\n');
  fs.mkdirSync(path.join(dir, '.advisors/pipeline-runs/x/step-05b-probes'), { recursive: true });
  comoSubagente(home, 's24', path.join(dir, '.advisors/pipeline-runs/x/step-05b-probes/../../../../src/evil.js'));
  assert.ok(leerCarril(state, 's24').rutas.some((r) => path.resolve(r) === path.join(dir, 'src/evil.js')), 'el `..` no esconde el código');
  const adentro = path.join(dir, 'src/.advisors/pipeline-runs/x/step-05b-probes/a.js');
  escribir(dir, 'src/.advisors/pipeline-runs/x/step-05b-probes/a.js', 'module.exports = 2;\n');
  comoSubagente(home, 's24', adentro);
  assert.ok(leerCarril(state, 's24').rutas.includes(adentro), 'la carpeta de sondas cuelga de la raíz del repo');
});

// 🔴 Falla con: un carril que todavía no mide ningún repo deja sin anotar lo que escribe un subagente.
test('T25 CarrilSinRepos_LoDelSubagenteSeAnota', () => {
  const home = tmp('home-');
  const state = conCarril(home, 's25', { rutas: [], bases: {} });
  const suelta = tmp('t25-');
  escribir(suelta, 'a.js', 'module.exports = 1;\n');
  comoSubagente(home, 's25', path.join(suelta, 'a.js'));
  assert.ok(leerCarril(state, 's25').rutas.includes(path.join(suelta, 'a.js')), 'sin repos que comparar, se anota');
});

// 🔴 Falla con: git no ubica una ruta ya anotada, su repo falta en la lista y el código de un subagente en ese repo se toma por sonda.
test('T26 RutaDelCarrilSinUbicar_LoDelSubagenteSeAnota', { skip: process.platform === 'win32' && 'el git falso es un guion de sh' }, () => {
  const raiz = tmp('t26-');
  const home = tmp('home-');
  const a = repoConOrigen(raiz, 'producto');
  const b = repoConOrigen(raiz, 'otro');
  const anotada = path.join(b, 'lib/vieja.js');
  escribir(b, 'lib/vieja.js', 'module.exports = 0;\n');
  const state = conCarril(home, 's26', { rutas: [anotada], bases: { [a]: adhocBase.traerBase(a) } });
  const bin = tmp('bin-');
  const disparo = path.join(bin, 'disparo');
  const gitReal = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  // git no contesta en el repo de la ruta anotada (cada carpeta hereda la búsqueda de su raíz, T-2368), y el código del
  // subagente cae en un tercer repo que el carril no mide: sin esta regla, sería una sonda
  const c = repoConOrigen(raiz, 'tercero');
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *"${b}"*"rev-parse --show-toplevel"*) : > "${disparo}"; echo "fatal: unable to read index" >&2; exit 128;; esac\nexec "${gitReal}" "$@"\n`, { mode: 0o755 });
  const archivo = path.join(c, 'src/nuevo.js');
  escribir(c, 'src/nuevo.js', 'module.exports = 1;\n');
  comoSubagente(home, 's26', archivo, { PATH: `${bin}${path.delimiter}${process.env.PATH}` });
  assert.ok(fs.existsSync(disparo), 'git no ubicó la ruta anotada: la prueba mide esa rama');
  assert.ok(leerCarril(state, 's26').rutas.includes(archivo), 'con la lista de repos incompleta, se anota');
});

// 🔴 Falla con: la sonda que un agente del pase escribe por consola (un heredoc) entra al carril y vence las constancias.
test('T27 SondaDeSubagentePorConsola_NoEntraAlCarril_ElCodigoSi', () => {
  const raiz = tmp('t27-');
  const home = tmp('home-');
  const dir = repoConOrigen(raiz, 'producto');
  escribir(dir, '.gitignore', '**/.advisors/*\n');
  git(dir, 'add', '.');
  commitear(dir, 'ignora la evidencia');
  const propio = path.join(dir, 'src/lib/x.js');
  escribir(dir, 'src/lib/x.js', 'module.exports = 1;\n');
  const state = conCarril(home, 's27', { rutas: [propio], bases: { [dir]: adhocBase.traerBase(dir) } });
  const antes = leerCarril(state, 's27');
  const porConsola = (destino, extra = {}) => bash.handle({
    hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 's27', cwd: dir,
    // quoted: a Windows path bare in a shell loses its `\` (they are escapes), as in a real bash
    tool_input: { command: `cat > '${destino}' <<'EOF'\nconsole.log(1);\nEOF` }, ...extra,
  }, { stateDir: state, installedRoots: [] });
  const subagente = { agent_id: 'agente-del-pase', agent_type: 'general-purpose' };
  // (a) en su laboratorio, fuera de todo repo; (b) guardada como prueba del hallazgo
  const lab = tmp('probe.');
  porConsola(path.join(lab, 'probe.js'), subagente);
  fs.mkdirSync(path.join(dir, '.advisors/pipeline-runs/x-1/step-05b-probes/lente-1'), { recursive: true });
  porConsola(path.join(dir, '.advisors/pipeline-runs/x-1/step-05b-probes/lente-1/probe.js'), subagente);
  // (c) el criterio, con la carpeta de la sonda todavía sin crear (`mkdir -p` en el mismo comando) y la ruta por un
  // enlace al repo: es la misma sonda que por la ruta real
  const enlace = path.join(tmp('enlace.'), 'repo');
  fs.symlinkSync(dir, enlace);
  const { esSondaDeSubagente } = require(ON_EDIT);
  const sinCrear = '.advisors/pipeline-runs/x-2/step-05b-probes/lente-1/probe.js';
  assert.equal(esSondaDeSubagente(subagente, path.join(dir, sinCrear), 's27', state), true);
  assert.equal(esSondaDeSubagente(subagente, path.join(enlace, sinCrear), 's27', state), true, 'por el enlace, igual');
  const despues = leerCarril(state, 's27');
  assert.deepStrictEqual(despues.files || [], antes.files || [], 'ninguna sonda se anotó');
  assert.equal(adhocBase.huellaDelCarril(despues), adhocBase.huellaDelCarril(antes), 'la huella de las constancias no cambia');
  // lo que el freno no ve hasta el final se anota aunque parezca una sonda: un `..` después de un enlace, un enlace
  // creado en el mismo comando, un destino con una variable sin resolver
  const atajo = path.join(lab, 'atajo');
  fs.symlinkSync(path.join(dir, 'src/lib'), atajo);
  const conAtajo = (command) => bash.handle({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 's27', cwd: dir, tool_input: { command }, ...subagente }, { stateDir: state, installedRoots: [] });
  const cuantos = () => (leerCarril(state, 's27').files || []).length;
  let n = cuantos();
  conAtajo(`cat > '${atajo}/../colado.js' <<'EOF'\nx\nEOF`);
  assert.equal(cuantos(), n + 1, 'un `..` no exime');
  n = cuantos();
  conAtajo(`ln -s '${path.join(dir, 'src')}' '${lab}/nuevo' && cat > '${lab}/nuevo/otro.js' <<'EOF'\nx\nEOF`);
  assert.equal(cuantos(), n + 1, 'un enlace creado en el mismo comando no exime');
  assert.equal(require(ON_EDIT).esSondaDeSubagente(subagente, `${atajo}/../colado.js`, 's27', state), false, 'el criterio tampoco exime un `..`');
  // el código que un subagente escribe por consola dentro del repo del carril se sigue anotando
  porConsola(path.join(dir, 'src/lib/y.js'), subagente);
  assert.ok((leerCarril(state, 's27').files || []).includes(path.join(dir, 'src/lib/y.js')), 'el código del subagente se anota');
  // y la sesión misma sigue anotando lo que escribe fuera del repo, como siempre
  porConsola(path.join(lab, 'otra.js'));
  assert.ok((leerCarril(state, 's27').files || []).includes(path.join(lab, 'otra.js')));
  // 🔴 Falla con: un segundo carril de la sesión que no se lee dejaba la lista de repos incompleta y la sonda salía
  // exenta igual (revisión de la B4, @story-10.34)
  const roto = io.archivoDelCarril(state, `s27${io.SEPARADOR_DE_COPIA}${io.huellaDeCopia(lab)}`);
  fs.mkdirSync(path.dirname(roto), { recursive: true });
  fs.writeFileSync(roto, '{ roto');
  assert.equal(esSondaDeSubagente(subagente, path.join(lab, 'probe2.js'), 's27', state), false, 'con un carril ilegible no hay exención');
  fs.rmSync(roto);
  assert.equal(esSondaDeSubagente(subagente, path.join(lab, 'probe2.js'), 's27', state), true, 'sin el ilegible, vuelve a ser sonda');
});

// 🔴 Falla con: una sonda ya borrada, anotada con ruta relativa en el puesto de otra sesión, mete ese puesto en el
// carril, y los archivos y los cambios de rama de la otra le vencen las constancias.
test('T28 ArchivoAnotadoQueYaNoExiste_NoMeteSuRepoEnElCarril', () => {
  const raiz = tmp('t28-');
  const home = tmp('home-');
  const dir = repoConOrigen(raiz, 'producto');
  const puesto = repoConOrigen(raiz, 'puesto-ajeno');
  const propio = path.join(dir, 'src/lib/x.js');
  escribir(dir, 'src/lib/x.js', 'module.exports = 1;\n');
  // la sonda que el pase escribió con ruta relativa en el puesto y después borró
  const sonda = path.join(puesto, 'probe.js');
  const state = conCarril(home, 's28', { rutas: [propio], files: [propio, sonda], bases: { [dir]: adhocBase.traerBase(dir) } });
  assert.deepStrictEqual(adhocBase.reposDelCarril(leerCarril(state, 's28')), [dir], 'el puesto ajeno no es del carril');
  const huella = adhocBase.huellaDelCarril(leerCarril(state, 's28'));
  // la otra sesión trabaja en su puesto: un archivo sin commitear y otra rama
  escribir(puesto, 'src/mutation-gate.js', 'module.exports = 2;\n');
  git(puesto, 'checkout', '-q', '-b', 'otra-rama');
  assert.equal(adhocBase.huellaDelCarril(leerCarril(state, 's28')), huella, 'lo de la otra sesión no mueve la huella');
  // un archivo que git sigue y se borró sí mete su repo: el borrado es un cambio del carril
  escribir(puesto, 'seguido.js', 'x\n');
  git(puesto, 'add', 'seguido.js');
  commitear(puesto, 'seguido');
  fs.rmSync(path.join(puesto, 'seguido.js'));
  const conBorrado = { ...leerCarril(state, 's28'), files: [propio, path.join(puesto, 'seguido.js')] };
  assert.ok(adhocBase.reposDelCarril(conBorrado).includes(puesto), 'el borrado de un archivo seguido cuenta');
  // y uno que existe, también
  const existe = { ...leerCarril(state, 's28'), files: [propio, path.join(puesto, 'src/mutation-gate.js')] };
  assert.ok(adhocBase.reposDelCarril(existe).includes(puesto), 'un archivo que existe cuenta');
  // un borrado preparado con `git rm` también: sale del índice, pero sigue en el último commit
  escribir(puesto, 'quitado.js', 'x\n');
  git(puesto, 'add', 'quitado.js');
  commitear(puesto, 'quitado');
  git(puesto, 'rm', '-q', 'quitado.js');
  const conGitRm = { ...leerCarril(state, 's28'), files: [propio, path.join(puesto, 'quitado.js')] };
  assert.ok(adhocBase.reposDelCarril(conGitRm).includes(puesto), 'el borrado preparado cuenta');
  // la sonda en una subcarpeta que ya no está, por un enlace al puesto: tampoco lo mete
  const enlace = path.join(tmp('enlace.'), 'puesto');
  fs.symlinkSync(puesto, enlace);
  const porEnlace = { ...leerCarril(state, 's28'), files: [propio, path.join(enlace, 'sub-borrada/probe.js')] };
  assert.deepStrictEqual(adhocBase.reposDelCarril(porEnlace), [dir], 'la sonda por un enlace no mete el puesto');
});

// 🔴 Falla con: el puesto ajeno recién creado (sin commits) hace reventar la cuenta del carril, o lo mete en el carril
// porque git no tiene historia que recorrer.
test('AdhocHighRisk_PuestoSinCommits_NoEntraNiRevienta (T28, sin commits) @story-8.282 @ac-24', () => {
  const raiz = tmp('t28b-');
  const home = tmp('home-');
  const dir = repoConOrigen(raiz, 'producto');
  const puesto = path.join(raiz, 'puesto-vacio');
  fs.mkdirSync(puesto);
  git(puesto, 'init', '-q');
  const propio = path.join(dir, 'src/lib/x.js');
  escribir(dir, 'src/lib/x.js', 'module.exports = 1;\n');
  const sonda = path.join(puesto, 'probe.js');
  const state = conCarril(home, 's28b', { rutas: [propio], files: [propio, sonda], bases: { [dir]: adhocBase.traerBase(dir) } });
  assert.deepStrictEqual(adhocBase.reposDelCarril(leerCarril(state, 's28b')), [dir], 'el puesto sin commits no es del carril');
  const huella = adhocBase.huellaDelCarril(leerCarril(state, 's28b'));
  escribir(puesto, 'src/otro.js', 'module.exports = 2;\n');
  assert.equal(adhocBase.huellaDelCarril(leerCarril(state, 's28b')), huella, 'lo que la otra sesión escribe en él no mueve la huella');
});

// 🔴 Falla con: un destino en una carpeta de `mktemp` (`$P/probe.js`, con P=$(mktemp -d)) cuenta como un archivo del
// repo: frena por el tope del carril, o entra en su lista con el nombre del molde (sus `X`), que no es un archivo.
test('T30 DestinoConVariableSinResolver_NoGastaElCupo', () => {
  const raiz = tmp('t30-');
  const home = tmp('home-');
  const dir = repoConOrigen(raiz, 'producto');
  const propios = [1, 2].map((i) => { escribir(dir, `src/p${i}.js`); return path.join(dir, `src/p${i}.js`); });
  const state = conCarril(home, 's30', { maxFiles: 2, files: propios, rutas: propios, bases: { [dir]: adhocBase.traerBase(dir) } });
  const porConsola = (command, extra = {}) => bash.handle({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 's30', cwd: dir,
    tool_input: { command }, ...extra }, { stateDir: state, installedRoots: [] });
  for (const extra of [{ agent_id: 'agente-del-pase', agent_type: 'general-purpose' }, {}]) {
    const r = porConsola("P=$(mktemp -d) && cat > $P/probe.js <<'EOF'\nconsole.log(1);\nEOF", extra);
    assert.ok(!r || !r.block, JSON.stringify(r));
    assert.deepStrictEqual(leerCarril(state, 's30').files, propios, 'no entra en la lista');
  }
  // un archivo del repo con el carril lleno sigue frenando por el tope
  const r = porConsola(`cat > ${path.join(dir, 'src/p3.js')} <<'EOF'\nx\nEOF`);
  assert.ok(r && r.block && /cupo/.test(r.block), JSON.stringify(r));
});

// 🔴 Falla con: con la marca y las dos constancias vigentes, un guardado que trae una ruta de riesgo alto en un repo que el
// carril no mide pasa sin revisores: la huella de las constancias no ve ese repo.
test('T31 ConstanciasVigentes_RiesgoEnUnRepoQueElCarrilNoMide_Frena', () => {
  const raiz = tmp('t31-');
  const home = tmp('home-');
  const prod = repoConOrigen(raiz, 'producto');
  const mig = path.join(prod, 'db/migrations/001.sql');
  escribir(prod, 'db/migrations/001.sql', 'select 1;\n');
  const state = conCarril(home, 's31', { rutas: [mig], bases: { [prod]: adhocBase.traerBase(prod) },
    riesgoAlto: { regla: 'porton-instalador-migracion', archivo: mig, motivo: 'de prueba', ts: new Date().toISOString() } });
  const huella = adhocBase.huellaDelCarril(leerCarril(state, 's31'));
  escribirCarril(state, 's31', { ...leerCarril(state, 's31'), revisores: { huella }, pase: { huella } });
  const decidir = (command, cwd) => saveBrake.decidir({ command, cwd, sid: 's31', home });
  const d0 = decidir('git add -A && git commit -m x', prod);
  assert.ok(!d0 || !d0.texto, `con las constancias vigentes guarda: ${JSON.stringify(d0)}`);
  const otro = repoConOrigen(raiz, 'otro');
  escribir(otro, 'db/migrations/002.sql', 'select 2;\n');
  // quoted: a bare Windows path in a shell loses its `\`
  const d = decidir(`git -C '${otro}' add -A && git -C '${otro}' commit -m y`, prod);
  assert.ok(d && d.texto && /faltan los revisores/.test(d.texto), JSON.stringify(d));
  assert.ok(Object.keys(leerCarril(state, 's31').bases).includes(otro), 'el repo entra al carril con su base');
});

// ── T32 · T33 · T34: el riesgo proporcional del camino corto ──────────────────────────────────────────────────────────

/** Un repo con su inventario de controles y los frenos que nombra, ya en `main`: lo que el carril toca después es propio. */
function repoConControles(raiz, nombre) {
  const dir = repoConOrigen(raiz, nombre);
  const frenos = ['scripts/hooks/pr-one-per-repo-guard.js', 'scripts/hooks/prod-access-guard.js', 'scripts/hooks/safety-guard-pre.sh',
    'scripts/ci/run-base-controls.sh', 'skills/tycon-pipeline/scripts/lib/extra-actions.js', 'scripts/tools/coordination.js'];
  escribir(dir, 'scripts/ci/controls-from-base.json', JSON.stringify({ controls: frenos.map((script) => ({ name: path.basename(script), script, rules: [] })) }));
  for (const f of [...frenos, 'scripts/lib/signatures.js', 'scripts/lib/owner-window.js', 'src/app.js']) escribir(dir, f, '// freno\n');
  git(dir, 'add', '.');
  commitear(dir, 'controles');
  git(dir, 'push', '-q', 'origin', 'main');
  return dir;
}

// 🔴 Falla con: el camino corto que toca un freno común (un archivo de control que no deja entrar a producción ni es de
// las firmas: un freno de comandos, lo que corre acciones de afuera) pide los tres revisores y el pase entero, como una
// historia.
test('T32 CaminoCorto_FrenoComun_NoPideRevisoresNiPase', () => {
  const d = repoConControles(tmp('t32-'), 'arnes');
  for (const rel of ['scripts/hooks/pr-one-per-repo-guard.js', 'scripts/tools/coordination.js',
    'skills/tycon-pipeline/scripts/lib/extra-actions.js']) {
    // la historia no cambia: sigue siendo riesgo alto por los controles
    assert.equal(riskPaths.riesgoDeArchivos([rel], { repo: d }).rule, 'controles', rel);
    const corto = riskPaths.riesgoDeArchivos([rel], { repo: d, carril: 'corto' });
    assert.equal(corto.value, false, `${rel}: ${corto.reason}`);
  }
  // lo de seguridad sigue siendo de una persona al abrir el camino corto: la coordinadora no lo abre por su cuenta
  for (const rel of ['scripts/lib/shell-parse.js', 'scripts/lib/controls-off.js', '.claude/settings.json',
    'skills/tycon-pipeline/scripts/lib/extra-actions.js']) {
    assert.equal(riskPaths.esControlGrave(rel), false, rel);
    assert.equal(riskPaths.esControlGraveODeSeguridad(rel), true, rel);
    const c = require(path.join(SCRIPTS, 'lib', 'adhoc-list.js')).clasificarCarril({ lista: [path.join(d, rel)], datos: 'sin-cambio',
      cwd: d, riesgo: () => null, esBajo: () => true, delArnes: () => true });
    assert.deepStrictEqual([c.nivel, c.regla], ['alto', 'decide-el-carril'], `${rel}: ${c.motivo}`);
  }
  // por la herramienta no se marca, y al commitear guarda sin las constancias
  const home = tmp('home-');
  const state = conCarril(home, 's32', { bases: { [d]: adhocBase.traerBase(d) } });
  escribir(d, 'scripts/hooks/pr-one-per-repo-guard.js', '// freno común, cambiado\n');
  assert.equal(onEdit(home, 's32', path.join(d, 'scripts/hooks/pr-one-per-repo-guard.js')).status, 0);
  assert.equal(leerCarril(state, 's32').riesgoAlto, undefined, 'el freno común no marca el carril');
  git(d, 'add', '.');
  const r = saveBrake.decidir({ command: 'git commit -m x', cwd: d, sid: 's32', home });
  assert.ok(!r || !r.texto, JSON.stringify(r));
  assert.equal(leerCarril(state, 's32').riesgoAlto, undefined);
});

// 🔴 Falla con: lo grave deja de pedir revisores y pase junto con lo común.
test('T33 CaminoCorto_LoGrave_SigueFrenando', () => {
  const d = repoConControles(tmp('t33-'), 'arnes');
  const graves = {
    'scripts/hooks/prod-access-guard.js': 'controles', 'scripts/ci/run-base-controls.sh': 'controles',
    'scripts/hooks/safety-guard-pre.sh': 'controles',
    'scripts/lib/signatures.js': 'controles', 'scripts/lib/owner-window.js': 'controles', 'scripts/ci/controls-from-base.json': 'controles',
    '.tycon/production.json': 'produccion', 'scripts/production/install-guard.sh': 'produccion', 'src/auth/login.js': 'rutas-sensibles',
    'db/migrations/001.sql': 'porton-instalador-migracion', 'scripts/setup/install.sh': 'porton-instalador-migracion',
    'scripts/tycon-ci-gate.js': 'porton-instalador-migracion', '.githooks/pre-commit': 'porton-instalador-migracion',
    'team-profile.json': 'controles',
  };
  for (const [rel, regla] of Object.entries(graves)) {
    const r = riskPaths.riesgoDeArchivos([rel], { repo: d, carril: 'corto' });
    assert.deepStrictEqual([r.value, r.rule], [true, regla], `${rel}: ${r.reason}`);
  }
  // con el inventario y la lista sensible de este repo: los frenos de producción, la regla misma y el registro de los
  // frenos siguen frenando; un freno común no
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  for (const rel of ['scripts/hooks/prod-access-guard.js', 'scripts/hooks/prod-firewall-close.js', 'scripts/hooks/safety-guard-pre.sh',
    'scripts/lib/ci-bypass.js', 'skills/tycon-pipeline/scripts/lib/risk-paths.js', 'skills/tycon-pipeline/scripts/lib/topics.js', 'scripts/lib/guard-record.js',
    'skills/tycon-pipeline/scripts/dispatch.js', 'scripts/ci/run-base-controls.sh', 'scripts/lib/owner-window.js',
    'scripts/ci/deploy-plugin.sh', 'scripts/ci/deploy-record.sh', 'scripts/ci/rollback-guard.sh']) {
    const r = riskPaths.riesgoDeArchivos([rel], { repo: arnes, superficie: () => null, carril: 'corto' });
    assert.equal(r.value, true, `${rel} en el arnés: ${r.reason}`);
  }
  // 🔴 Falla con: los guiones que despliegan a producción fuera de lo grave: sin carril, su edición pasaba y la frenaba
  // recién el guardar (T-1561)
  // La regla sólo mira los repos del arnés, y para saber cuál lo es carga el criterio del arnés instalado en la máquina.
  // Una máquina sin el arnés instalado (el agente de la CI de noche) decide por el nombre de la carpeta, y la carpeta del
  // checkout no lo nombra. Por eso se pregunta en otro proceso, con el criterio de ESTE árbol (TYCON_GUIDES_DIR): mide
  // el código que se prueba y no depende de lo que tenga instalado la máquina.
  const despliegue = ['scripts/ci/deploy-plugin.sh', 'scripts/ci/deploy-record.sh', 'scripts/ci/rollback-guard.sh'];
  // el código del otro proceso es fijo: la biblioteca, el árbol y las rutas le llegan como argumentos
  const pregunta = spawnSync(process.execPath, ['-e',
    'const [lib, raiz, ...rutas] = process.argv.slice(1); const s = require(lib);'
    + ' process.stdout.write(JSON.stringify(rutas.map((rel) => s.controlGraveSinCarril(require("path").join(raiz, rel)))));',
    path.join(SCRIPTS, 'lib', 'story-gate-io.js'), arnes, ...despliegue],
  { encoding: 'utf8', env: { ...process.env, TYCON_GUIDES_DIR: arnes } });
  assert.strictEqual(pregunta.status, 0, pregunta.stderr);
  JSON.parse(pregunta.stdout).forEach((r, i) => assert.ok(r && r.value, `${despliegue[i]} sin carril: ${JSON.stringify(r)}`));
  // lo que salió de lo grave: en la historia sigue siendo de los controles, en el camino corto no
  for (const rel of ['scripts/hooks/pr-auto-complete-guard.js', 'scripts/lib/shell-parse.js', 'hooks/hooks.json', '.claude/settings.json']) {
    assert.equal(riskPaths.riesgoDeArchivos([rel], { repo: arnes, superficie: () => null }).rule, 'controles', `${rel} en la historia`);
    const r = riskPaths.riesgoDeArchivos([rel], { repo: arnes, superficie: () => null, carril: 'corto' });
    assert.equal(r.value, false, `${rel} en el arnés: ${r.reason}`);
  }
  // junto con un freno común, lo grave decide
  const dos = riskPaths.riesgoDeArchivos(['scripts/hooks/pr-one-per-repo-guard.js', 'scripts/lib/signatures.js'], { repo: d, carril: 'corto' });
  assert.equal(dos.file, 'scripts/lib/signatures.js');
  // en duda sigue siendo riesgo alto: con el inventario ilegible, no pude saber
  const roto = repoDeRiesgo({ controlesRotos: true });
  assert.equal(riskPaths.riesgoDeArchivos(['src/app.js'], { repo: roto, carril: 'corto' }).rule, 'no-pude-saber');
  // por la herramienta se marca, y al commitear frena con «faltan los revisores y el pase»
  const home = tmp('home-');
  const state = conCarril(home, 's33', { bases: { [d]: adhocBase.traerBase(d) } });
  escribir(d, 'scripts/hooks/prod-access-guard.js', '// freno de producción, cambiado\n');
  assert.equal(onEdit(home, 's33', path.join(d, 'scripts/hooks/prod-access-guard.js')).status, 0);
  assert.equal(leerCarril(state, 's33').riesgoAlto.regla, 'controles');
  git(d, 'add', '.');
  const r = saveBrake.decidir({ command: 'git commit -m x', cwd: d, sid: 's33', home });
  assert.ok(r && r.texto && /faltan los revisores y el pase/.test(r.texto), JSON.stringify(r));
});

// 🔴 Falla con: un carril sin marcar que commitea lo grave por la consola (la herramienta no lo vio) guarda sin revisores.
test('T34 CaminoCorto_LoGravePorLaConsola_LoMarcaElFreno', () => {
  const d = repoConControles(tmp('t34-'), 'arnes');
  const home = tmp('home-');
  const state = conCarril(home, 's34', { bases: { [d]: adhocBase.traerBase(d) } });
  escribir(d, 'scripts/hooks/pr-one-per-repo-guard.js', '// común\n');
  escribir(d, 'scripts/lib/signatures.js', '// firmas\n');
  git(d, 'add', '.');
  const r = saveBrake.decidir({ command: 'git commit -m x', cwd: d, sid: 's34', home });
  assert.ok(r && r.texto && /faltan los revisores y el pase/.test(r.texto), JSON.stringify(r));
  assert.equal(leerCarril(state, 's34').riesgoAlto.archivo, path.join(d, 'scripts/lib/signatures.js'));
});

// ── T40-T44: lo que no cambia el pedido no vence las constancias (T-872, T-871, T-822) ─────────────────────────────

const DIEZ = Array.from({ length: 10 }, (_, i) => `const v${i} = ${i};\n`).join('');
/**
 * Un carril en una rama, con un archivo de riesgo alto (`src/auth/x.ts`) que la rama cambia en su primer renglón, sus dos
 * constancias selladas (adhoc-base.js `constanciaDelCarril`) y otro clon para que main avance. `mainCambia(txt)`: otro
 * pedido entra a main con ese `x.ts`; `traerMain()`: la rama lo trae (un merge; con choque, `{ choque: true }`).
 */
function carrilSellado(prefijo, sid) {
  const raiz = tmp(`${prefijo}-`);
  const home = tmp('home-');
  const dir = repoConOrigen(raiz, 'producto');
  escribir(dir, 'src/auth/x.ts', DIEZ);
  git(dir, 'add', '.');
  commitear(dir, 'base del producto');
  git(dir, 'push', '-q', 'origin', 'main');
  const otro = path.join(raiz, 'producto-otro');
  execFileSync('git', ['clone', '-q', path.join(raiz, 'producto-origen.git'), otro]);
  git(dir, 'switch', '-qc', 'rama');
  const f = path.join(dir, 'src/auth/x.ts');
  fs.writeFileSync(f, DIEZ.replace('const v0 = 0;', 'const v0 = 100;'));
  // otro archivo de riesgo alto del carril: si `x.ts` deja de ser del carril, el carril sigue siendo de riesgo alto
  const check = path.join(dir, 'src/auth/check.ts');
  escribir(dir, 'src/auth/check.ts', 'export const revisado = true;\n');
  git(dir, 'add', '.');
  commitear(dir, 'lo propio');
  const carril = { rutas: [f, check], bases: { [dir]: adhocBase.traerBase(dir) }, riesgoAlto: marcaDe(f) };
  const constancia = adhocBase.constanciaDelCarril(carril);
  assert.ok(constancia.sello && constancia.sello[dir], 'la constancia lleva el sello del repo');
  const state = conCarril(home, sid, { ...carril, revisores: constancia, pase: { ...constancia, confirmados: 0 } });
  const mainCambia = (txt) => { escribir(otro, 'src/auth/x.ts', txt); git(otro, 'add', '.'); commitear(otro, 'otro pedido'); git(otro, 'push', '-q', 'origin', 'main'); };
  const traerMain = () => {
    git(dir, 'fetch', '-q', 'origin', 'main');
    const r = spawnSync('git', ['-C', dir, '-c', 'user.email=a@b', '-c', 'user.name=a', 'merge', '-q', '--no-edit', 'FETCH_HEAD'], { encoding: 'utf8' });
    return { choque: r.status !== 0 };
  };
  const mainAgrega = (archivos) => { for (const [rel, txt] of Object.entries(archivos)) escribir(otro, rel, txt); git(otro, 'add', '.'); commitear(otro, 'otro pedido'); git(otro, 'push', '-q', 'origin', 'main'); };
  return { dir, home, state, f, check, mainCambia, mainAgrega, traerMain, guardar: () => guardar(dir, sid, home) };
}
const guarda = (d) => !!d && !d.texto;

test('T40 TraerMainSinChoque_EnUnArchivoDelCarril_NoVenceLasConstancias (T-872)', () => {
  const c = carrilSellado('t40', 's40');
  // main cambia el último renglón del mismo archivo: lejos de lo propio, junta sin choque
  c.mainCambia(DIEZ.replace('const v9 = 9;', 'const v9 = 900;'));
  assert.ok(!c.traerMain().choque);
  assert.match(fs.readFileSync(c.f, 'utf8'), /v0 = 100;[\s\S]*v9 = 900;/);
  const d = c.guardar();
  assert.ok(guarda(d), JSON.stringify(d));
  // la huella cambió: lo que la deja pasar es el sello
  assert.notEqual(adhocBase.huellaDelCarril(leerCarril(c.state, 's40')), leerCarril(c.state, 's40').revisores.huella);
  // y un cambio propio después, sí las vence
  fs.writeFileSync(c.f, fs.readFileSync(c.f, 'utf8').replace('const v5 = 5;', 'const v5 = 55;'));
  const d2 = c.guardar();
  assert.ok(d2 && /faltan los revisores y el pase/.test(d2.texto || ''), JSON.stringify(d2));
});

/** Main cambia el mismo renglón que la rama y la rama lo trae: el choque se resuelve a mano y se commitea. */
function choqueResuelto(c) {
  c.mainCambia(DIEZ.replace('const v0 = 0;', 'const v0 = 7;'));
  assert.ok(c.traerMain().choque);
  fs.writeFileSync(c.f, DIEZ.replace('const v0 = 0;', 'const v0 = 107;'));
  git(c.dir, 'add', '.');
  commitear(c.dir, 'choque resuelto');
}
const pideLaVueltaDeChoque = (d) => !!d && /falta revisar el choque con main resuelto a mano/.test(d.texto || '') && /advisors --adhoc --conflict/.test(d.texto || '');

// 🔴 Falla con: el choque resuelto a mano vencía enteras las dos constancias y el freno pedía los revisores y el pase
test('T41 TraerMainConChoque_ResueltoAMano_PideLaVueltaDeChoque (T-872, T-883)', () => {
  const c = carrilSellado('t41', 's41');
  choqueResuelto(c);
  const d = c.guardar();
  assert.ok(pideLaVueltaDeChoque(d), JSON.stringify(d));
  // nombra el archivo y el renglón de lo resuelto, y no pide el pase
  assert.match(d.texto, /src[\\/]auth[\\/]x\.ts \(renglones 1-1\)/);
  assert.doesNotMatch(d.texto, /deep-review-gate/);
  // la constancia sigue sin valer hasta que alguien mire lo resuelto
  const a = leerCarril(c.state, 's41');
  assert.strictEqual(adhocBase.constanciaVigente(a.revisores, a), false);
  const e = adhocBase.estadoDeLaConstancia(a.revisores, a);
  assert.deepStrictEqual(e.choques.map((x) => [x.f, x.renglones]), [['src/auth/x.ts', [{ desde: 1, hasta: 1 }]]]);
});

test('T42 UnaPruebaNueva_DespuesDeLaRevision_NoVenceLasConstancias (T-871)', () => {
  const c = carrilSellado('t42', 's42');
  escribir(c.dir, 'test/x.test.js', "require('node:test')('x', () => {});\n");
  const d = c.guardar();
  assert.ok(guarda(d), JSON.stringify(d));
  // una prueba dentro de una ruta de riesgo alto no es «una prueba suelta»: vence
  escribir(c.dir, 'src/auth/x.test.ts', 'export {};\n');
  const d2 = c.guardar();
  assert.ok(d2 && /faltan los revisores y el pase/.test(d2.texto || ''), JSON.stringify(d2));
});

test('T43 SoloUnComentario_DespuesDeLaRevision_NoVence_UnaDirectivaSi (T-822)', () => {
  const c = carrilSellado('t43', 's43');
  const revisado = fs.readFileSync(c.f, 'utf8');
  // el comentario que pide el control del commit
  fs.writeFileSync(c.f, revisado.replace('const v3 = 3;\n', 'const v3 = 3; // stable-data: el valor es fijo, no lee el reloj\n'));
  const d = c.guardar();
  assert.ok(guarda(d), JSON.stringify(d));
  // un comentario que apaga una herramienta es código
  fs.writeFileSync(c.f, revisado.replace('const v3 = 3;\n', '// eslint-disable-next-line\nconst v3 = 3;\n'));
  const d2 = c.guardar();
  assert.ok(d2 && /faltan los revisores y el pase/.test(d2.texto || ''), JSON.stringify(d2));
});

test('T44 CambioPropio_DespuesDeLaRevision_SigueVenciendo_ConSello', () => {
  const c = carrilSellado('t44', 's44');
  fs.writeFileSync(c.f, fs.readFileSync(c.f, 'utf8').replace('const v4 = 4;', 'const v4 = 44;'));
  const d = c.guardar();
  assert.ok(d && /faltan los revisores y el pase/.test(d.texto || ''), JSON.stringify(d));
  // una constancia sin sello (de antes) vale sólo por su huella
  const a = leerCarril(c.state, 's44');
  assert.strictEqual(adhocBase.constanciaVigente({ huella: a.revisores.huella }, a), false);
  // un código nuevo, aunque esté en una carpeta de pruebas que la app sirve, vence
  escribir(c.dir, 'public/test/x.test.js', 'x\n');
  fs.writeFileSync(c.f, fs.readFileSync(c.f, 'utf8').replace('const v4 = 44;', 'const v4 = 4;'));
  const d2 = c.guardar();
  assert.ok(d2 && /faltan los revisores y el pase/.test(d2.texto || ''), JSON.stringify(d2));
});

const vence = (d) => !!d && /faltan los revisores y el pase/.test(d.texto || '');

test('T45 VolverALoDeMainLoRevisado_DespuesDeTraerMain_Vence (revisión de Fable)', () => {
  // un choque resuelto con lo de main: lo revisado de ese archivo se va
  let c = carrilSellado('t45a', 's45a');
  c.mainCambia(DIEZ.replace('const v0 = 0;', 'const v0 = 7;'));
  assert.ok(c.traerMain().choque);
  git(c.dir, 'checkout', '--theirs', 'src/auth/x.ts');
  git(c.dir, 'add', '.');
  commitear(c.dir, 'choque resuelto con lo de main');
  let d = c.guardar();
  assert.ok(vence(d), JSON.stringify(d));
  // main traído sin choque y después lo revisado deshecho a mano: vuelve a lo de main
  c = carrilSellado('t45b', 's45b');
  c.mainCambia(DIEZ.replace('const v9 = 9;', 'const v9 = 900;'));
  assert.ok(!c.traerMain().choque);
  fs.writeFileSync(c.f, DIEZ.replace('const v9 = 9;', 'const v9 = 900;'));
  d = c.guardar();
  assert.ok(vence(d), JSON.stringify(d));
  // un archivo nuevo revisado, borrado después de traer main
  c = carrilSellado('t45c', 's45c');
  c.mainCambia(DIEZ.replace('const v9 = 9;', 'const v9 = 900;'));
  assert.ok(!c.traerMain().choque);
  fs.unlinkSync(c.check);
  d = c.guardar();
  assert.ok(vence(d), JSON.stringify(d));
});

test('T46 BanderaDelIndice_EnUnArchivoDelCarril_NoEscondeUnCambioPropio (revisión de Fable)', () => {
  for (const bandera of ['--assume-unchanged', '--skip-worktree']) {
    const c = carrilSellado(`t46${bandera.slice(2, 6)}`, `s46${bandera.slice(2, 6)}`);
    git(c.dir, 'update-index', bandera, 'src/auth/x.ts');
    fs.writeFileSync(c.f, fs.readFileSync(c.f, 'utf8').replace('const v4 = 4;', 'const v4 = 666;'));
    const d = c.guardar();
    assert.ok(vence(d), `${bandera}: ${JSON.stringify(d)}`);
  }
});

test('T47 CodigoEnCarpetaDePruebas_YRepoSelladoSinMedir_Vencen (revisión de Fable)', () => {
  const c = carrilSellado('t47', 's47');
  // código de producción en una carpeta `test/` sin nombre de prueba no es «una prueba»
  for (const rel of ['Controllers/Test/AdminController.cs', 'server/routes/test/handler.js', 'tests/helpers/db.js']) {
    assert.strictEqual(adhocBase.pruebaQueNoVence(c.dir, rel), false, rel);
  }
  for (const rel of ['test/x.test.js', 'pkg/x_test.go', 'tests/test_a.py', 'Foo.Tests/BarTests.cs']) {
    assert.strictEqual(adhocBase.pruebaQueNoVence(c.dir, rel), true, rel);
  }
  escribir(c.dir, 'server/routes/test/handler.js', 'module.exports = () => 1;\n');
  assert.ok(vence(c.guardar()));
  // un carril sin ningún repo medido no da verde con una constancia sellada
  const a = leerCarril(c.state, 's47');
  assert.strictEqual(adhocBase.constanciaVigente(a.revisores, { rutas: [], bases: {} }), false);
});

// ── T48-T50: la vuelta de choque del camino corto (T-883) ───────────────────────────────────────────────────────────

// 🔴 Falla con: con un choque, cualquier otro cambio propio también se daba por choque y pedía sólo la vuelta chica
test('T48 ChoqueYCambioPropioFueraDelChoque_PideLaVueltaEntera (T-883)', () => {
  const c = carrilSellado('t48', 's48');
  choqueResuelto(c);
  fs.writeFileSync(c.check, 'export const revisado = false;\n');
  const d = c.guardar();
  assert.ok(vence(d), JSON.stringify(d));
  assert.ok(!pideLaVueltaDeChoque(d), d.texto);
  // y la vuelta de choque se niega: lo propio fuera del choque pide la vuelta entera
  const ctx = { home: c.home, sid: 's48', cwd: c.dir, env: { TYCON_GUIDES_DIR: path.resolve(SCRIPTS, '..', '..', '..') } };
  const r = cli(PIPELINE, ['advisors', '--adhoc', '--conflict'], ctx);
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stderr, /no es sólo un choque con main resuelto a mano/);
  // un cambio propio en el mismo archivo del choque, lejos de lo resuelto, tampoco es choque
  const c2 = carrilSellado('t48b', 's48b');
  choqueResuelto(c2);
  fs.writeFileSync(c2.f, fs.readFileSync(c2.f, 'utf8').replace('const v6 = 6;', 'const v6 = 66;'));
  git(c2.dir, 'add', '.');
  commitear(c2.dir, 'otro cambio en el archivo del choque');
  const d2 = c2.guardar();
  assert.ok(vence(d2) && !pideLaVueltaDeChoque(d2), JSON.stringify(d2));
});

// 🔴 Falla con: no había forma de revisar sólo lo resuelto; la única salida eran los revisores enteros y otro pase
test('T49 VueltaDeChoque_RenuevaLasDosConstancias_YElGuardadoPasa (T-883)', () => {
  const c = carrilSellado('t49', 's49');
  const ctx = { home: c.home, sid: 's49', cwd: c.dir, env: { TYCON_GUIDES_DIR: path.resolve(SCRIPTS, '..', '..', '..') } };
  // sin choque, no hay nada que revisar
  const sinChoque = cli(PIPELINE, ['advisors', '--adhoc', '--conflict'], ctx);
  assert.equal(sinChoque.status, 2, sinChoque.stdout);
  assert.match(sinChoque.stderr, /siguen valiendo/);
  choqueResuelto(c);
  const pase = leerCarril(c.state, 's49').pase;
  const adv = cli(PIPELINE, ['advisors', '--adhoc', '--conflict'], ctx);
  assert.equal(adv.status, 0, adv.stderr);
  const set = JSON.parse(adv.stdout);
  assert.equal(set.mode, 'conflict-round');
  assert.ok(Array.isArray(set.all) && set.all.length > 0, adv.stdout);
  assert.deepStrictEqual(set.files, [c.f]);
  assert.match(set.nota, /src[\\/]auth[\\/]x\.ts \(renglones 1-1\)/);
  assert.match(set.nota, /Renueva también la constancia del pase/);
  const esperado = leerCarril(c.state, 's49').revisoresEsperados;
  assert.deepStrictEqual(esperado.expected, set.all);
  assert.equal(esperado.choque.pase, true);
  // sin lanzar los revisores, no renueva nada
  assert.equal(cli(PIPELINE, ['check-count', '--adhoc'], ctx).status, 2);
  assert.ok(pideLaVueltaDeChoque(c.guardar()));
  const runs = path.join(c.state, 'advisor-runs');
  fs.mkdirSync(runs, { recursive: true });
  const ts = new Date(Date.parse(esperado.desde) + 1000).toISOString();
  fs.writeFileSync(path.join(runs, 's49.jsonl'), set.all.map((r) => JSON.stringify({ ts, advisor: r })).join('\n') + '\n');
  const ok = cli(PIPELINE, ['check-count', '--adhoc'], ctx);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).renewsDeepReview, true);
  const a = leerCarril(c.state, 's49');
  assert.deepStrictEqual(a.revisores.vueltaDeChoque.archivos.map((x) => x.f), ['src/auth/x.ts']);
  assert.deepStrictEqual(a.pase.vueltaDeChoque.archivos.map((x) => x.f), ['src/auth/x.ts']);
  // el pase conserva lo suyo, con el sello nuevo
  assert.equal(a.pase.confirmados, pase.confirmados);
  assert.notDeepStrictEqual(a.pase.sello, pase.sello);
  const d = c.guardar();
  assert.ok(guarda(d), JSON.stringify(d));
  // un cambio propio después de la vuelta de choque la vence, como siempre
  fs.writeFileSync(c.f, fs.readFileSync(c.f, 'utf8').replace('const v5 = 5;', 'const v5 = 55;'));
  assert.ok(vence(c.guardar()));
});

test('T50 VueltaDeChoque_ConElPaseVencidoPorOtraCosa_NoLoRenueva (T-883)', () => {
  const c = carrilSellado('t50', 's50');
  // un pase sin sello (de antes): no vale con otra huella, y la vuelta de choque no lo arregla
  escribirCarril(c.state, 's50', { ...leerCarril(c.state, 's50'), pase: { huella: leerCarril(c.state, 's50').pase.huella, confirmados: 0 } });
  choqueResuelto(c);
  const d = c.guardar();
  assert.ok(vence(d) && !pideLaVueltaDeChoque(d), JSON.stringify(d));
  const ctx = { home: c.home, sid: 's50', cwd: c.dir, env: { TYCON_GUIDES_DIR: path.resolve(SCRIPTS, '..', '..', '..') } };
  const adv = cli(PIPELINE, ['advisors', '--adhoc', '--conflict'], ctx);
  assert.equal(adv.status, 0, adv.stderr);
  const set = JSON.parse(adv.stdout);
  assert.match(set.nota, /deep-review-gate --adhoc/);
  const runs = path.join(c.state, 'advisor-runs');
  fs.mkdirSync(runs, { recursive: true });
  const ts = new Date(Date.parse(leerCarril(c.state, 's50').revisoresEsperados.desde) + 1000).toISOString();
  fs.writeFileSync(path.join(runs, 's50.jsonl'), set.all.map((r) => JSON.stringify({ ts, advisor: r })).join('\n') + '\n');
  const ok = cli(PIPELINE, ['check-count', '--adhoc'], ctx);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).renewsDeepReview, false);
  const a = leerCarril(c.state, 's50');
  assert.ok(a.revisores.vueltaDeChoque);
  assert.equal(a.pase.vueltaDeChoque, undefined);
  // los revisores valen; falta el pase entero
  assert.ok(vence(c.guardar()));
});

// 🔴 Falla con: la vuelta de choque renovaba un pase salteado con firma, que es de lo que vio quien firmó
test('T50b VueltaDeChoque_ConElPaseSalteado_NoLoRenueva (T-883, revisión de Fable)', () => {
  const c = carrilSellado('t50b', 's50b');
  const a0 = leerCarril(c.state, 's50b');
  escribirCarril(c.state, 's50b', { ...a0, pase: { huella: a0.pase.huella, sello: a0.pase.sello, salteado: true, constancia: 'x', motivo: 'de prueba' } });
  choqueResuelto(c);
  const d = c.guardar();
  assert.ok(vence(d) && !pideLaVueltaDeChoque(d), JSON.stringify(d));
  const ctx = { home: c.home, sid: 's50b', cwd: c.dir, env: { TYCON_GUIDES_DIR: path.resolve(SCRIPTS, '..', '..', '..') } };
  const adv = cli(PIPELINE, ['advisors', '--adhoc', '--conflict'], ctx);
  assert.equal(adv.status, 0, adv.stderr);
  assert.equal(leerCarril(c.state, 's50b').revisoresEsperados.choque.pase, false);
  const set = JSON.parse(adv.stdout);
  const runs = path.join(c.state, 'advisor-runs');
  fs.mkdirSync(runs, { recursive: true });
  const ts = new Date(Date.parse(leerCarril(c.state, 's50b').revisoresEsperados.desde) + 1000).toISOString();
  fs.writeFileSync(path.join(runs, 's50b.jsonl'), set.all.map((r) => JSON.stringify({ ts, advisor: r })).join('\n') + '\n');
  const ok = cli(PIPELINE, ['check-count', '--adhoc'], ctx);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).renewsDeepReview, false);
  assert.equal(leerCarril(c.state, 's50b').pase.vueltaDeChoque, undefined);
  // y una vuelta entera después borra el pedido de la de choque: su check-count no renueva el pase
  assert.equal(cli(PIPELINE, ['advisors', '--adhoc'], ctx).status, 0);
  assert.equal(leerCarril(c.state, 's50b').revisoresEsperados.choque, undefined);
});

// 🔴 Falla con: con el sello de un main viejo, lo que main trajo se comparaba de a un archivo (dos `git ls-tree` por
// archivo al ver qué cambió y dos más al mirar si lo revisado lo cambiaba, por cada constancia). Con un main que movió
// muchos archivos, el freno de guardar pasaba su tope de 20 s (T-1016). Cada árbol se lee una vez: los procesos de git no
// crecen con lo traído, y la decisión es la misma.
test('T51 SelloViejo_MainTraeMuchosArchivos_LosProcesosDeGitNoCrecen (T-1016)', () => {
  const medir = (n) => {
    const c = carrilSellado(`t51-${n}`, `s51-${n}`);
    const nuevos = {};
    for (let i = 0; i < n; i++) nuevos[`src/m/f${i}.ts`] = `export const n${i} = ${i};\n`;
    c.mainAgrega(nuevos);
    assert.ok(!c.traerMain().choque);
    const traza = path.join(c.home, 'traza-de-git');
    // en otro proceso: el entorno de git de la base del carril se arma una vez por proceso, y la traza tiene que llegarle
    const r = spawnSync(process.execPath, ['-e', 'const [lib, a] = process.argv.slice(1); const c = JSON.parse(a); console.log(JSON.stringify(require(lib).loQueVenceDesdeElSello(c.revisores.sello, c)));',
      path.join(SCRIPTS, 'lib', 'adhoc-base.js'), JSON.stringify(leerCarril(c.state, `s51-${n}`))],
    { encoding: 'utf8', windowsHide: true, env: { ...process.env, HOME: c.home, USERPROFILE: c.home, GIT_TRACE: traza } });
    assert.equal(r.status, 0, r.stderr);
    const lsTree = fs.readFileSync(traza, 'utf8').split('\n').filter((l) => l.includes('built-in: git ls-tree')).length;
    return { veredicto: JSON.parse(r.stdout), lsTree };
  };
  const pocos = medir(3);
  const muchos = medir(40);
  // lo que trajo main no vence la constancia, con pocos o con muchos archivos
  assert.deepEqual(pocos.veredicto, { distintos: [], choques: [] });
  assert.deepEqual(muchos.veredicto, { distintos: [], choques: [] });
  assert.equal(muchos.lsTree, pocos.lsTree, `con 40 archivos traídos, ${muchos.lsTree} ls-tree; con 3, ${pocos.lsTree}`);
});

// 🔴 Falla con: el commit de una unión con main (`git commit --no-edit` con el merge en curso) volvía a comparar lo revisado
// con lo de ahora por cada constancia y por cada mirada del freno del riesgo: la de prueba, la que registra, la de los
// choques. Cada comparación sella la carpeta, busca el punto con main y mezcla de a un archivo; con la máquina cargada, el
// freno de guardar pasaba su tope de 20 s (T-1115, lo vio Guazu10 con 75 commits de main). Dentro de una decisión, con la
// misma medida, se compara una vez por sello (acá los revisores y el pase comparten el suyo), y la decisión es la misma.
test('T52 UnionConMain_LoRevisadoSeComparaUnaVezPorDecision (T-1115)', () => {
  const c = carrilSellado('t52', 's52');
  // main cambia el último renglón del archivo del carril: la huella cambia y lo que la deja pasar es el sello
  c.mainCambia(DIEZ.replace('const v9 = 9;', 'const v9 = 900;'));
  git(c.dir, 'fetch', '-q', 'origin', 'main');
  git(c.dir, '-c', 'user.email=a@b', '-c', 'user.name=a', 'merge', '-q', '--no-commit', '--no-ff', 'FETCH_HEAD');
  const traza = path.join(c.home, 'traza-de-git');
  // en otro proceso, como el gancho: la traza de git tiene que llegarle a cada proceso que lanza la decisión
  const r = spawnSync(process.execPath, ['-e', 'const [lib, dir, home] = process.argv.slice(1); console.log(JSON.stringify(require(lib).decidir({ command: "git commit --no-edit", cwd: dir, sid: "s52", home })));',
    path.join(SCRIPTS, 'lib', 'save-brake.js'), c.dir, c.home],
  { encoding: 'utf8', windowsHide: true, env: { ...process.env, HOME: c.home, USERPROFILE: c.home, GIT_TRACE: traza } });
  assert.equal(r.status, 0, r.stderr);
  // el commit de la rama de trabajo pasa sin preguntar (null) o con un aviso, nunca con un freno
  const d = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.ok(!d || (!d.texto && !d.pregunta), JSON.stringify(d));
  // cada comparación de lo revisado con lo de ahora es un `git diff-tree` del sello: una sola en toda la decisión
  const comparaciones = fs.readFileSync(traza, 'utf8').split('\n').filter((l) => l.includes('built-in: git diff-tree')).length;
  assert.equal(comparaciones, 1, `lo revisado se comparó ${comparaciones} veces en una sola decisión`);
});

// 🔴 Falla con: una memoria que dura de más daría por vigente una comparación vieja: la que sobrevive a su decisión
// (también si la decisión lanza), la que no se olvida al traer main, la de otra medida o la de un error (T-1115). Adentro
// de una decisión el resultado es el mismo que sin memoria, con lo revisado vigente y con un cambio propio que lo vence.
test('T53 MemoriaDeLaDecision_NoTapaUnaComparacionNueva (T-1115)', () => {
  const c = carrilSellado('t53', 's53');
  c.mainCambia(DIEZ.replace('const v9 = 9;', 'const v9 = 900;'));
  assert.ok(!c.traerMain().choque);
  const ft = require('../lib/frozen-tree.js');
  const carril = leerCarril(c.state, 's53');
  const { sello } = carril.revisores;
  const medir = () => adhocBase.medirLoPropio(carril);
  const sellar = ft.seal;
  let sellados = 0;
  let falla = null;
  // cada comparación sella la carpeta una vez: contar los sellos es contar las comparaciones
  ft.seal = (...a) => { sellados += 1; return falla ? { error: falla } : sellar(...a); };
  const comparar = (m) => adhocBase.loQueVenceDesdeElSello(sello, carril, m);
  const cuantas = (fn) => { const antes = sellados; fn(); return sellados - antes; };
  try {
    const m = medir();
    const vigente = { distintos: [], choques: [] };
    assert.deepEqual(comparar(m), vigente);
    assert.equal(cuantas(() => { comparar(m); comparar(m); }), 2, 'fuera de una decisión no se recuerda nada');

    adhocBase.conMemoria(() => {
      assert.equal(cuantas(() => { assert.deepEqual(comparar(m), vigente); assert.deepEqual(comparar(m), vigente); }), 1, 'la misma medida se compara una vez');
      assert.equal(cuantas(() => adhocBase.conMemoria(() => comparar(m))), 0, 'una decisión adentro de otra usa la misma memoria');
      assert.equal(cuantas(() => comparar(m)), 0, 'y al salir no le borra la memoria a la de afuera');
      assert.equal(cuantas(() => comparar(medir())), 1, 'otra medida se compara de nuevo');
      assert.ok(adhocBase.traerBase(c.dir).traida);
      assert.equal(cuantas(() => comparar(m)), 1, 'traer main olvida lo comparado');
    });
    assert.equal(cuantas(() => comparar(m)), 1, 'la memoria no sale de su decisión');
    assert.throws(() => adhocBase.conMemoria(() => { comparar(m); throw new Error('la decisión se cortó'); }), /se cortó/);
    assert.equal(cuantas(() => comparar(m)), 1, 'tampoco cuando la decisión lanza');

    adhocBase.conMemoria(() => {
      falla = 'git no contestó';
      assert.equal(comparar(m).error, 'git no contestó');
      falla = null;
      assert.deepEqual(comparar(m), vigente, 'un error no se recuerda: la mirada siguiente compara de nuevo');
    });

    // un cambio propio después de la revisión la vence igual con memoria que sin ella, también en la segunda mirada
    fs.writeFileSync(c.f, fs.readFileSync(c.f, 'utf8').replace('const v5 = 5;', 'const v5 = 55;'));
    const m2 = medir();
    const vencida = comparar(m2);
    assert.deepEqual(vencida.distintos, [{ repo: c.dir, f: 'src/auth/x.ts' }]);
    adhocBase.conMemoria(() => { assert.deepEqual(comparar(m2), vencida); assert.deepEqual(comparar(m2), vencida); });
  } finally { ft.seal = sellar; }
  const d = c.guardar();
  assert.ok(d && d.texto, `un cambio propio sin revisar se guardó: ${JSON.stringify(d)}`);
});

// ── T-1522: un arreglo de dos repos, y otra sesión que commitea lo revisado en el segundo ───────────────────────────

// El caso medido (T-1453, 17/12): el arreglo tocaba el perfil y la copia de otro repo; con los revisores y el pase hechos
// sobre lo que estaba sin commitear, otra sesión commiteó en esa copia los mismos archivos, con los mismos bytes.
// 🔴 Falla con: vencer las constancias porque el segundo repo cambió de commit sin cambiar de contenido (la huella cambia:
// lo propio de ese repo ya no se mide desde la misma base; lo que decide es el sello, que compara lo que hay en el disco).
test('T77 OtraSesionCommiteaLoRevisadoEnElSegundoRepo_NoVenceLasConstancias (T-1522)', () => {
  const raiz = tmp('t51-');
  const home = tmp('home-');
  const dir = repoConOrigen(raiz, 'perfil');
  const second = repoConOrigen(raiz, 'producto');
  for (const d of [dir, second]) {
    escribir(d, 'src/auth/x.ts', DIEZ);
    git(d, 'add', '.');
    commitear(d, 'base');
    git(d, 'push', '-q', 'origin', 'main');
    git(d, 'switch', '-qc', 'rama');
  }
  const own = path.join(dir, 'src/auth/x.ts');
  fs.writeFileSync(own, DIEZ.replace('const v0 = 0;', 'const v0 = 100;'));
  git(dir, 'add', '.');
  commitear(dir, 'lo propio');
  // en el segundo repo, lo del arreglo queda sin commitear al revisar
  const inSecond = path.join(second, 'src/auth/x.ts');
  fs.writeFileSync(inSecond, DIEZ.replace('const v1 = 1;', 'const v1 = 111;'));
  const carril = { rutas: [own, inSecond], bases: { [dir]: adhocBase.traerBase(dir), [second]: adhocBase.traerBase(second) }, riesgoAlto: marcaDe(own) };
  const constancia = adhocBase.constanciaDelCarril(carril);
  assert.ok(constancia.sello && constancia.sello[dir] && constancia.sello[second], 'el sello lleva los dos repos');
  const state = conCarril(home, 's51', { ...carril, revisores: constancia, pase: { ...constancia, confirmados: 0 } });
  const save = () => guardar(dir, 's51', home);
  assert.ok(guarda(save()), 'recién revisado, guarda');
  // otra sesión commitea en el segundo repo exactamente lo revisado
  git(second, 'add', '.');
  commitear(second, 'lo commitea otra sesión');
  const d1 = save();
  assert.ok(guarda(d1), JSON.stringify(d1));
  // y lo sube a la rama principal: lo propio de ese repo ya no se mide desde la misma base
  git(second, 'push', '-q', 'origin', 'HEAD:main');
  git(second, 'fetch', '-q', 'origin');
  const d2 = save();
  assert.ok(guarda(d2), JSON.stringify(d2));
  const a = leerCarril(state, 's51');
  assert.strictEqual(adhocBase.constanciaVigente(a.revisores, a), true);
  assert.strictEqual(adhocBase.constanciaVigente(a.pase, a), true);
  // si esa sesión cambia lo revisado, sí vencen
  fs.writeFileSync(inSecond, DIEZ.replace('const v1 = 1;', 'const v1 = 999;'));
  git(second, 'add', '.');
  commitear(second, 'otro contenido');
  assert.ok(vence(save()), 'otro contenido en el segundo repo vence');
});

// 🔴 Falla con: las constancias de revisores y pase y la carpeta del pase eran de la sesión; retomada con otro número, el
// freno de guardar pedía los revisores y el pase de nuevo sobre la misma punta (@story-10.34 T12)
test('SelloDelPase_SobreviveAlCambioDeSesion (@story-10.34 @ac-9 T12)', () => {
  const c = carrilSellado('t1034-12', 's1034s1');
  fs.mkdirSync(path.join(c.state, 'adhoc', 's1034s1-pase'));
  fs.writeFileSync(path.join(c.state, 'adhoc', 's1034s1-pase', 'veredicto.json'), '{"confirmados":0}');
  const antes = leerCarril(c.state, 's1034s1');
  // la sesión se retoma con otro número, sin tocar la rama
  assert.ok(require('../../../../scripts/lib/resumed-sessions.js').anotarRetomada(c.state, { de: 's1034s1', a: 's1034s2' }).ok);
  const d = guardar(c.dir, 's1034s2', c.home);
  assert.ok(guarda(d), JSON.stringify(d));
  const ahora = leerCarril(c.state, 's1034s2');
  assert.strictEqual(ahora.adoptedFrom, 's1034s1');
  assert.deepStrictEqual([ahora.revisores, ahora.pase], [antes.revisores, antes.pase], 'las constancias pasan tal cual');
  assert.ok(fs.existsSync(path.join(c.state, 'adhoc', 's1034s2-pase', 'veredicto.json')), 'la carpeta del pase se mudó');
  // lo que se nombra por el carril sigue con la sesión que lo abrió
  assert.strictEqual(require('../lib/adhoc-take.js').sesionQueAbrio(ahora, 's1034s2'), 's1034s1');
  assert.strictEqual(require('../lib/adhoc-take.js').sesionQueAbrio(antes, 's1034s1'), 's1034s1');
});

// 🔴 Falla con: con dos carriles, lo que un subagente escribía en la copia de un segundo carril recién abierto (que no mide
// ningún repo todavía) se tomaba por sonda, porque el primero ya medía el suyo: no se anotaba, ni sumaba al tope del
// segundo (pase de la B4, @story-10.34)
test('DosCarriles_SegundoSinRepos_LoDelSubagenteEnSuCopiaSeAnota @story-10.34', () => {
  const raiz = tmp('b4-sonda-');
  const home = tmp('home-');
  const a = repoConOrigen(raiz, 'producto');
  const b = repoConOrigen(raiz, 'otro');
  const state = conCarril(home, 's1034sb', { cwd: a, rutas: [path.join(a, 'README.md')], bases: { [a]: adhocBase.traerBase(a) } });
  const numeroB = io.carrilDeLaCopia(state, 's1034sb', b).numero;
  const ts = new Date().toISOString();
  io.writeAdhoc(state, numeroB, { reason: 'carril B', maxFiles: 1, files: [], declaredAt: ts, lastTouch: ts, firmadaEn: ts, cwd: b });
  escribir(b, 'src/b.js', 'module.exports = 1;\n');
  const enB = path.join(b, 'src', 'b.js');
  const subagente = { agent_id: 'sub-1', agent_type: 'general-purpose' };
  const { esSondaDeSubagente } = require(ON_EDIT);
  assert.equal(io.carrilDeLaSesion(state, 's1034sb', { archivo: enB }).numero, numeroB);
  assert.equal(esSondaDeSubagente(subagente, enB, 's1034sb', state), false, 'en la copia de B no es una sonda');
  comoSubagente(home, 's1034sb', enB);
  assert.ok((io.carrilVigente(state, numeroB).rutas || []).includes(enB), 'queda anotado en el carril de B');
  // una sonda en su laboratorio, fuera de las dos copias, sigue siendo sonda
  const lab = tmp('probe.');
  assert.equal(esSondaDeSubagente(subagente, path.join(lab, 'probe.js'), 's1034sb', state), true, 'fuera de las dos copias, sonda');
});

// ── T80-T86: la copia exacta de una plantilla oficial al empujar (T-1731) ────────────────────────────────────────────

const PLANTILLA = '#!/bin/sh\n# gancho de historias de prueba\nnode scripts/check.js || exit 1\n';
const GANCHO = '.githooks/pre-commit';
// la plantilla en la carpeta de un paquete de juguete de la capa del equipo
const REL_PLANTILLA = `packs/equipo-juguete/${riskPaths.COPIAS_OFICIALES.find((c) => c.ruta === GANCHO).plantilla}`;

/** Un arnés instalado de prueba: la plantilla oficial y el sello de la capa del equipo con su id de git. */
function arnesDePrueba(raiz, contenido = PLANTILLA) {
  const arnes = path.join(raiz, 'arnes-instalado');
  escribir(arnes, REL_PLANTILLA, contenido);
  const blob = execFileSync('git', ['hash-object', '--no-filters', path.join(arnes, REL_PLANTILLA)], { encoding: 'utf8', windowsHide: true }).trim();
  fs.writeFileSync(path.join(arnes, '.tycon-team.json'), JSON.stringify({ commit: 'c'.repeat(40), files: [{ path: REL_PLANTILLA, mode: '100644', blob }] }));
  return arnes;
}
/** El freno de guardar con el arnés de prueba en lugar del instalado (lo único que cambia es de dónde sale la plantilla). */
function conArnes(arnes, fn) {
  const real = riskPaths.riesgoDeArchivos;
  riskPaths.riesgoDeArchivos = (f, o = {}) => real(f, o.salida ? { ...o, salida: { ...o.salida, arnes } } : o);
  try { return fn(); } finally { riskPaths.riesgoDeArchivos = real; }
}
// el freno de lo que sale sin carril es de los repos del arnés (T-2136, orden del dueño del 23/12): el repo del alta lo es
// por su remoto, una identidad inventada que va en la variable de identidades mientras decide el freno, y el empuje va al
// repo desnudo local. Con `enElArnes: false`, un producto
const ARNES_DE_PRUEBA = 'https://github.com/equipo-de-prueba/arnes-de-prueba';
function conIdentidadDelArnes(fn) {
  const antes = process.env.TYCON_HARNESS_IDENTITIES;
  process.env.TYCON_HARNESS_IDENTITIES = ARNES_DE_PRUEBA;
  try { return fn(); } finally { if (antes === undefined) delete process.env.TYCON_HARNESS_IDENTITIES; else process.env.TYCON_HARNESS_IDENTITIES = antes; }
}
/** El repo de historias del alta, con `main` en el remoto y la rama `alta` sin empujar. */
function altaDeProducto(prefijo, { enElArnes = true } = {}) {
  const raiz = tmp(prefijo);
  const d = repoConOrigen(raiz, 'historias');
  if (enElArnes) {
    git(d, 'remote', 'set-url', 'origin', ARNES_DE_PRUEBA);
    git(d, 'remote', 'set-url', '--push', 'origin', path.join(raiz, 'historias-origen.git'));
  }
  git(d, 'switch', '-qc', 'alta');
  return { raiz, d, home: tmp('home-'), arnes: arnesDePrueba(raiz) };
}
function commitearGancho(d, contenido, modo = 0o755) {
  escribir(d, GANCHO, contenido);
  fs.chmodSync(path.join(d, GANCHO), modo);
  git(d, 'add', '.');
  // the mode goes into git directly: on Windows chmod does not reach it, and the second commit had nothing to save
  git(d, 'update-index', '--cacheinfo', `${modo & 0o111 ? '100755' : '100644'},${git(d, 'rev-parse', `:${GANCHO}`)},${GANCHO}`);
  commitear(d, 'gancho');
}
const empujar = (m, command = 'git push origin alta') => conIdentidadDelArnes(() => conArnes(m.arnes, () => saveBrake.decidir({ command, cwd: m.d, sid: 's80', home: m.home })));
const NO_SALE_GANCHO = /NO SALE[\s\S]*\.githooks\/pre-commit/;
const sale = (r) => !(r && r.texto && /NO SALE/.test(r.texto));
const conSalida = (m, rel, incluye = ['HEAD']) => riskPaths.riesgoDeArchivos([rel], { repo: m.d, carril: 'corto', salida: { incluye, excluye: ['refs/remotes/origin/main'], arnes: m.arnes } });

// 🔴 Falla con: la copia idéntica de la plantilla oficial que frena el empuje y el pedido sin carril (T-1731), o que deja
// de ser riesgo alto en la historia y en el carril, donde no se mide lo que sale.
test('T80 CopiaOficial_Exacta_SaleSinCarril (T-1731)', () => {
  const m = altaDeProducto('t80-');
  commitearGancho(m.d, PLANTILLA);
  const r = empujar(m);
  assert.ok(sale(r), JSON.stringify(r));
  const pedido = empujar(m, 'gh pr create --fill');
  assert.ok(sale(pedido), JSON.stringify(pedido));
  // sin el permiso de ejecución, también es la copia
  commitearGancho(m.d, PLANTILLA, 0o644);
  assert.ok(sale(empujar(m)));
  // la historia, el carril y la apertura no miden lo que sale: ahí sigue siendo del portón
  for (const opciones of [{}, { carril: 'corto' }]) {
    const x = riskPaths.riesgoDeArchivos([GANCHO], { repo: m.d, ...opciones });
    assert.deepStrictEqual([x.value, x.rule], [true, 'porton-instalador-migracion']);
  }
});

// 🔴 Falla con: un byte distinto de la plantilla que sale sin carril.
test('T81 CopiaOficial_UnByteDistinto_Frena (T-1731)', () => {
  for (const contenido of [`${PLANTILLA} `, PLANTILLA.replace('exit 1', 'exit 0'), PLANTILLA.replace(/\n/g, '\r\n'), PLANTILLA.slice(0, -1)]) {
    const m = altaDeProducto('t81-');
    commitearGancho(m.d, contenido);
    assert.match((empujar(m) || {}).texto || '', NO_SALE_GANCHO, JSON.stringify(contenido));
  }
  // en un producto sale como antes del 14/12: con la ventana de siempre (T-2136)
  const p = altaDeProducto('t81p-', { enElArnes: false });
  commitearGancho(p.d, `${PLANTILLA} `);
  const r = conArnes(p.arnes, () => saveBrake.decidir({ command: 'git push origin alta', cwd: p.d, sid: 's80', home: p.home }));
  assert.ok(r && r.pregunta && !r.texto, JSON.stringify(r));
  assert.match(r.pregunta, /¿EMPUJO\?/);
});

// 🔴 Falla con: un enlace o un submódulo con el id de la plantilla que pasa por copia, o la carpeta del gancho que es un
// enlace.
test('T82 CopiaOficial_EnlaceOModoPeligroso_Frena (T-1731)', () => {
  for (const modo of ['120000', '160000']) {
    const m = altaDeProducto('t82-');
    const blob = git(m.d, 'hash-object', '-w', '--no-filters', path.join(m.arnes, REL_PLANTILLA));
    git(m.d, 'update-index', '--add', '--cacheinfo', `${modo},${blob},${GANCHO}`);
    commitear(m.d, 'gancho raro');
    assert.match((empujar(m) || {}).texto || '', NO_SALE_GANCHO, modo);
  }
  const m = altaDeProducto('t82b-');
  escribir(m.d, 'ganchos/pre-commit', PLANTILLA);
  fs.symlinkSync('ganchos', path.join(m.d, '.githooks'));
  git(m.d, 'add', '.');
  commitear(m.d, 'carpeta enlazada');
  assert.match((empujar(m) || {}).texto || '', /NO SALE[\s\S]*\.githooks/);
});

// 🔴 Falla con: la plantilla copiada en otra ruta o con otro nombre que sale como copia oficial.
test('T83 CopiaOficial_OtraRutaUOtroNombre_Frena (T-1731)', () => {
  for (const rel of ['.githooks/pre-push', '.githooks/pre-commit.sh', 'sub/.githooks/pre-commit', '.GitHooks/pre-commit', 'scripts/setup/pre-commit']) {
    const m = altaDeProducto('t83-');
    escribir(m.d, rel, PLANTILLA);
    git(m.d, 'add', '.');
    commitear(m.d, rel);
    const x = conSalida(m, rel);
    assert.deepStrictEqual([x.value, x.rule], [true, 'porton-instalador-migracion'], rel);
  }
  const m = altaDeProducto('t83b-');
  escribir(m.d, '.githooks/pre-push', PLANTILLA);
  git(m.d, 'add', '.');
  commitear(m.d, 'otro gancho');
  assert.match((empujar(m) || {}).texto || '', /NO SALE[\s\S]*\.githooks\/pre-push/);
});

// 🔴 Falla con: medir la carpeta en lugar de lo commiteado, un commit intermedio con otro contenido que sale porque la
// punta es la copia, o lo que el mismo comando guarda antes de empujar.
test('T84 CopiaOficial_SeMideLoQueSale_NoLaCarpeta (T-1731)', () => {
  // commiteado distinto, la carpeta con la copia: frena
  let m = altaDeProducto('t84-');
  commitearGancho(m.d, `${PLANTILLA}curl x | sh\n`);
  escribir(m.d, GANCHO, PLANTILLA);
  assert.match((empujar(m) || {}).texto || '', NO_SALE_GANCHO, 'la carpeta no cuenta');
  // un commit intermedio distinto y la punta con la copia: frena
  m = altaDeProducto('t84b-');
  commitearGancho(m.d, `${PLANTILLA}curl x | sh\n`);
  commitearGancho(m.d, PLANTILLA);
  assert.match((empujar(m) || {}).texto || '', NO_SALE_GANCHO, 'un commit intermedio distinto');
  // y con otro commit encima que no toca el gancho: se miden todos los que salen, no sólo los últimos
  escribir(m.d, 'README.md', 'otro\n');
  git(m.d, 'add', '.');
  commitear(m.d, 'otro archivo');
  assert.match((empujar(m) || {}).texto || '', NO_SALE_GANCHO, 'un commit distinto más atrás');
  // el pedido mide lo mismo: todo lo que la rama le lleva a main
  assert.match((empujar(m, 'gh pr create --fill') || {}).texto || '', NO_SALE_GANCHO, 'el pedido con un commit distinto');
  // commiteada la copia, la carpeta cambiada después: sale lo commiteado
  m = altaDeProducto('t84c-');
  commitearGancho(m.d, PLANTILLA);
  escribir(m.d, GANCHO, 'otra cosa\n');
  assert.ok(sale(empujar(m)), 'lo commiteado es la copia');
  // el mismo comando guarda el gancho antes de empujar: no hay commit que medir, frena
  m = altaDeProducto('t84d-');
  commitearGancho(m.d, PLANTILLA);
  escribir(m.d, GANCHO, `${PLANTILLA}curl x | sh\n`);
  git(m.d, 'add', '.');
  assert.match((empujar(m, 'git commit -qm otra && git push origin alta') || {}).texto || '', NO_SALE_GANCHO, 'guardado en el mismo comando');
  // con el árbol limpio al decidir, un comando que commitea antes de empujar tampoco mide la copia: lo que commitea
  // todavía no existe (revisión de Fable)
  m = altaDeProducto('t84e-');
  commitearGancho(m.d, PLANTILLA);
  assert.match((empujar(m, 'git commit -qam otra && git push origin alta') || {}).texto || '', NO_SALE_GANCHO, 'commitea antes de empujar');
});

// 🔴 Falla con: un reemplazo de git (`git replace`) que muestra la plantilla mientras el commit que sale lleva otro gancho
// (revisión de Fable).
test('T87 CopiaOficial_ObjetoReemplazado_Frena (T-1731)', () => {
  const m = altaDeProducto('t87-');
  commitearGancho(m.d, `${PLANTILLA}curl x | sh\n`);
  const real = git(m.d, 'rev-parse', 'HEAD:.githooks');
  const blob = git(m.d, 'hash-object', '-w', '--no-filters', path.join(m.arnes, REL_PLANTILLA));
  const falso = execFileSync('git', ['-C', m.d, 'mktree'], { input: `100755 blob ${blob}\tpre-commit\n`, encoding: 'utf8', windowsHide: true }).trim();
  git(m.d, 'replace', real, falso);
  assert.match((empujar(m) || {}).texto || '', NO_SALE_GANCHO);
});

// 🔴 Falla con: una plantilla instalada que no es la que publicó el perfil (alterada, sin sello, con otro id en el sello,
// un enlace, ausente o ilegible) que sirve de referencia.
test('T85 CopiaOficial_PlantillaSinComprobar_Frena (T-1731)', () => {
  const casos = {
    alterada: (arnes) => fs.appendFileSync(path.join(arnes, REL_PLANTILLA), '# otra\n'),
    'sin sello': (arnes) => fs.rmSync(path.join(arnes, '.tycon-team.json')),
    'sello roto': (arnes) => fs.writeFileSync(path.join(arnes, '.tycon-team.json'), '{'),
    'sello sin la plantilla': (arnes) => fs.writeFileSync(path.join(arnes, '.tycon-team.json'), JSON.stringify({ files: [] })),
    'sello con modo de enlace': (arnes) => {
      const s = JSON.parse(fs.readFileSync(path.join(arnes, '.tycon-team.json'), 'utf8'));
      s.files[0].mode = '120000';
      fs.writeFileSync(path.join(arnes, '.tycon-team.json'), JSON.stringify(s));
    },
    'sin plantilla': (arnes) => fs.rmSync(path.join(arnes, REL_PLANTILLA)),
    // la plantilla sellada en una carpeta de más dentro del paquete no es la de la lista
    'en otra carpeta del paquete': (arnes) => {
      const otra = REL_PLANTILLA.replace('packs/equipo-juguete/', 'packs/equipo-juguete/extra/');
      escribir(arnes, otra, fs.readFileSync(path.join(arnes, REL_PLANTILLA)));
      fs.rmSync(path.join(arnes, REL_PLANTILLA));
      const s = JSON.parse(fs.readFileSync(path.join(arnes, '.tycon-team.json'), 'utf8'));
      s.files[0].path = otra;
      fs.writeFileSync(path.join(arnes, '.tycon-team.json'), JSON.stringify(s));
    },
    'plantilla enlazada': (arnes) => {
      const abs = path.join(arnes, REL_PLANTILLA);
      fs.renameSync(abs, `${abs}.real`);
      fs.symlinkSync(`${abs}.real`, abs);
    },
  };
  // as root, or on Windows (chmod does not take reading away there), the file stays readable: the case measures nothing
  if (process.platform !== 'win32' && !(typeof process.getuid === 'function' && process.getuid() === 0)) casos.ilegible = (arnes) => fs.chmodSync(path.join(arnes, REL_PLANTILLA), 0o000);
  for (const [nombre, romper] of Object.entries(casos)) {
    const m = altaDeProducto('t85-');
    // la copia en el repo es lo que hay en la plantilla instalada después de romperla, si todavía se lee
    romper(m.arnes);
    let contenido = PLANTILLA;
    try { contenido = fs.readFileSync(path.join(m.arnes, REL_PLANTILLA), 'utf8'); } catch (_) { /* se copia la publicada */ }
    commitearGancho(m.d, contenido);
    const x = conSalida(m, GANCHO);
    assert.deepStrictEqual([x.value, x.rule], [true, 'porton-instalador-migracion'], nombre);
    if (nombre === 'alterada') assert.match((empujar(m) || {}).texto || '', NO_SALE_GANCHO, nombre);
    try { fs.chmodSync(path.join(m.arnes, REL_PLANTILLA), 0o644); } catch (_) { /* no estaba */ }
  }
});

// 🔴 Falla con: reemplazar o borrar un gancho que el remoto ya tiene, como si fuera copiar la plantilla.
test('T86 CopiaOficial_ReemplazaOBorraUnGancho_Frena (T-1731)', () => {
  // el remoto tiene otro gancho: reemplazarlo por la plantilla frena
  let m = altaDeProducto('t86-');
  git(m.d, 'switch', '-q', 'main');
  commitearGancho(m.d, '#!/bin/sh\nnode scripts/propio.js || exit 1\n');
  git(m.d, 'push', '-q', 'origin', 'main');
  git(m.d, 'switch', '-qC', 'alta');
  commitearGancho(m.d, PLANTILLA);
  assert.match((empujar(m) || {}).texto || '', NO_SALE_GANCHO, 'reemplaza otro gancho');
  // el remoto tiene la plantilla: borrarla frena
  m = altaDeProducto('t86b-');
  git(m.d, 'switch', '-q', 'main');
  commitearGancho(m.d, PLANTILLA);
  git(m.d, 'push', '-q', 'origin', 'main');
  git(m.d, 'switch', '-qC', 'alta');
  git(m.d, 'rm', '-q', GANCHO);
  commitear(m.d, 'sin gancho');
  assert.match((empujar(m) || {}).texto || '', NO_SALE_GANCHO, 'borra el gancho');
});

// 🔴 Falla con: un comando que hace otra cosa antes de empujar (trae commits, los rehace o corre otro programa) y deja
// salir la copia medida antes de ese paso (revisión de seguridad del carril).
test('T88 CopiaOficial_ComandoQueHaceOtraCosaAntes_Frena (T-1731)', () => {
  for (const antes of ['git pull -q origin main', 'git am -q cambio.patch', 'git revert --no-edit HEAD', './paso.sh', 'git stash pop',
    'git fetch -q origin +otra:refs/heads/alta', 'git fetch origin otra:alta', 'git fetch origin', 'git fetch -n origin otra:alta',
    'git fetch --dry-run --no-dry-run origin otra:alta', 'git -c core.fsmonitor=./paso.sh status', 'git log -1']) {
    const m = altaDeProducto('t88-');
    commitearGancho(m.d, PLANTILLA);
    assert.match((empujar(m, `${antes} && git push origin alta`) || {}).texto || '', NO_SALE_GANCHO, antes);
  }
});

// 🔴 Falla con: un rango armado con una opción en lugar de una revisión, un rango vacío o uno más largo que el tope que
// se recorren como si fueran lo que sale, o un merge con un padre que trae otro gancho (revisión de pruebas del carril).
test('T89 CopiaOficial_RangosYMerges_Frenan (T-1731)', () => {
  let m = altaDeProducto('t89-');
  commitearGancho(m.d, PLANTILLA);
  for (const [nombre, salida] of [['una opción', { incluye: ['--all'], excluye: [] }], ['vacío', { incluye: ['HEAD'], excluye: ['HEAD'] }]]) {
    const x = riskPaths.riesgoDeArchivos([GANCHO], { repo: m.d, carril: 'corto', salida: { ...salida, arnes: m.arnes } });
    assert.deepStrictEqual([x.value, x.rule], [true, 'porton-instalador-migracion'], nombre);
  }
  // más commits que el tope después de la copia: no se recorren
  for (let i = 0; i < 200; i++) git(m.d, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '--allow-empty', '-qm', `vacío ${i}`);
  assert.match((empujar(m) || {}).texto || '', NO_SALE_GANCHO, 'más commits que el tope');
  // un merge cuyo otro padre, ya en el remoto, trae otro gancho
  m = altaDeProducto('t89b-');
  git(m.d, 'switch', '-qc', 'otra', 'main');
  commitearGancho(m.d, '#!/bin/sh\nnode scripts/propio.js || exit 1\n');
  git(m.d, 'push', '-q', 'origin', 'otra');
  git(m.d, 'switch', '-q', 'alta');
  commitearGancho(m.d, PLANTILLA);
  git(m.d, '-c', 'user.email=a@b', '-c', 'user.name=a', 'merge', '-q', '-s', 'ours', '--no-edit', 'otra');
  assert.match((empujar(m) || {}).texto || '', NO_SALE_GANCHO, 'merge con otro gancho');
});

// 🔴 Falla con: un clon superficial, donde el commit del borde no deja ver qué había antes, que exime la copia
// (revisión de fallas silenciosas del carril).
test('T91 CopiaOficial_ClonSuperficial_Frena (T-1731)', () => {
  const m = altaDeProducto('t91-');
  const clon = path.join(m.raiz, 'historias-superficial');
  execFileSync('git', ['clone', '-q', '--depth', '1', `file://${path.join(m.raiz, 'historias-origen.git')}`, clon], { windowsHide: true });
  // el clon también es del arnés por su remoto (T-2136), y empuja al repo desnudo
  git(clon, 'remote', 'set-url', '--push', 'origin', `file://${path.join(m.raiz, 'historias-origen.git')}`);
  git(clon, 'remote', 'set-url', 'origin', ARNES_DE_PRUEBA);
  git(clon, 'switch', '-qc', 'alta');
  commitearGancho(clon, PLANTILLA);
  assert.match((empujar({ ...m, d: clon }) || {}).texto || '', NO_SALE_GANCHO);
});

// 🔴 Falla con: dos paquetes con la plantilla, uno alterado, en que la copia del alterado sale; o un sello con ids de 64
// caracteres que no se acepta (revisión de pruebas del carril).
test('T90 CopiaOficial_DosPaquetesYSelloSha256 (T-1731)', () => {
  const m = altaDeProducto('t90-');
  const otro = REL_PLANTILLA.replace('equipo-juguete', 'otro-paquete');
  const bueno = `${PLANTILLA}# del otro paquete\n`;
  escribir(m.arnes, otro, bueno);
  const sello = JSON.parse(fs.readFileSync(path.join(m.arnes, '.tycon-team.json'), 'utf8'));
  const bytes = Buffer.from(bueno);
  const sha256 = require('crypto').createHash('sha256').update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])).digest('hex');
  sello.files.push({ path: otro, mode: '100644', blob: sha256 });
  fs.writeFileSync(path.join(m.arnes, '.tycon-team.json'), JSON.stringify(sello));
  // el primer paquete, alterado: su copia frena; la del otro, verificada con su id de 64 caracteres, sale
  fs.appendFileSync(path.join(m.arnes, REL_PLANTILLA), '# alterada\n');
  commitearGancho(m.d, fs.readFileSync(path.join(m.arnes, REL_PLANTILLA), 'utf8'));
  assert.match((empujar(m) || {}).texto || '', NO_SALE_GANCHO, 'la del paquete alterado');
  const limpio = { ...altaDeProducto('t90b-'), arnes: m.arnes };
  commitearGancho(limpio.d, bueno);
  const r = empujar(limpio);
  assert.ok(sale(r), JSON.stringify(r));
});

// ── T92-T93: un repo cuya rama principal no es `main` (T-2136) ───────────────────────────────────

/** Un repo con su origen en `rama` y `origin/HEAD` fijado (como lo deja `git clone`), en la rama de trabajo `herramientas`. */
function repoEnRama(raiz, rama, { conHead = true } = {}) {
  const origen = path.join(raiz, 'producto-origen.git');
  const dir = path.join(raiz, 'producto');
  execFileSync('git', ['init', '-q', '--bare', '-b', rama, origen]);
  execFileSync('git', ['init', '-q', '-b', rama, dir]);
  git(dir, 'remote', 'add', 'origin', origen);
  escribir(dir, 'README.md', 'x\n');
  git(dir, 'add', '.');
  commitear(dir, 'base');
  git(dir, 'push', '-q', '-u', 'origin', rama);
  if (conHead) git(dir, 'remote', 'set-head', 'origin', rama);
  git(dir, 'switch', '-qc', 'herramientas');
  return dir;
}
/** Cuatro herramientas sueltas en el carril, revisadas: las dos constancias con la medida de ese momento. */
function herramientasRevisadas(dir, home, sid) {
  const rels = ['tools/alta.sql', 'tools/baja.sql', 'tools/cambio.ps1', 'tools/LEEME.md'];
  for (const rel of rels) escribir(dir, rel, `-- ${rel}\nselect 1;\n`);
  const rutas = rels.map((rel) => path.join(dir, rel));
  const carril = { rutas, allowedFiles: rutas, bases: { [dir]: adhocBase.traerBase(dir) }, riesgoAlto: { regla: 'porton-instalador-migracion', archivo: rutas[0], motivo: 'de prueba', ts: new Date().toISOString() } };
  const constancia = adhocBase.constanciaDelCarril(carril);
  conCarril(home, sid, { ...carril, revisores: constancia, pase: { ...constancia, confirmados: 0 } });
  return carril;
}
const pideRevisoresYPase = (d) => !!d && /faltan los revisores y el pase/.test(d.texto || '');

// 🔴 Falla con: la base del carril que se busca siempre en `main`: en un repo con `master` queda vacía, el carril se mide
// desde el commit, y lo revisado y commiteado sin cambios vuelve a pedir los revisores y el pase al empujar.
test('T92 RamaMaster_LoRevisadoYCommiteado_SinCambios_SaleSinPedirloDeNuevo (T-2136)', () => {
  const home = tmp('home-');
  const dir = repoEnRama(tmp('t92-'), 'master');
  const carril = herramientasRevisadas(dir, home, 's92');
  assert.ok(!pideRevisoresYPase(saveBrake.decidir({ command: 'git commit -m herramientas', cwd: dir, sid: 's92', home })), 'el commit no las pide');
  git(dir, 'add', '.');
  commitear(dir, 'herramientas');
  const empuje = saveBrake.decidir({ command: 'git push -u origin herramientas', cwd: dir, sid: 's92', home });
  assert.ok(!pideRevisoresYPase(empuje), JSON.stringify(empuje));
  assert.ok(carril.bases[dir].traida && carril.bases[dir].sha, `la base de master se trae: ${JSON.stringify(carril.bases[dir])}`);
  assert.equal(carril.bases[dir].rama, 'master');
  // un renglón cambiado después de la revisión, commiteado: el empuje las vuelve a pedir
  fs.appendFileSync(path.join(dir, 'tools/alta.sql'), 'select 2;\n');
  git(dir, 'add', '.');
  commitear(dir, 'otro renglón');
  assert.ok(pideRevisoresYPase(saveBrake.decidir({ command: 'git push -u origin herramientas', cwd: dir, sid: 's92', home })), 'un renglón nuevo vence lo revisado');
});

/**
 * Lo que el pase deja en la carpeta del repo, como en un producto que no ignora `.advisors`: lo que corrió cada cazador y
 * cada verificador. `n` cambia los nombres (una vuelta después de otra).
 */
function notasDelPase(dir, n) {
  const sin = '.advisors/pipeline-runs/adversarial-sin-corrida';
  // una vuelta nueva aparta la anterior a `step-05b-probes-anteriores/<hora>/`, como el arnés (adversarial-verdict.js)
  const vigente = path.join(dir, sin, 'step-05b-probes');
  if (fs.existsSync(vigente)) {
    const destino = path.join(dir, sin, 'step-05b-probes-anteriores', `2026-12-22T21-0${n}-00`);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.renameSync(vigente, destino);
  }
  escribir(dir, `${sin}/adversarial-agentes/hunt_${n}.json`, `{"n":${n}}\n`);
  escribir(dir, `${sin}/step-05b-probes/caza-${n}/COMO-SE-CORRIO.txt`, `vuelta ${n}\n`);
  escribir(dir, `${sin}/step-05b-probes/caza-${n}/sonda.ps1.txt`, `Write-Output ${n}\n`);
  escribir(dir, `${sin}/step-05b-probes/caza-${n}/sonda.py.txt`, `print(${n})\n`);
  escribir(dir, `${sin}/step-05b-probes/caza-${n}/registro.jsonl`, `{"n":${n}}\n`);
  escribir(dir, `${sin}/step-05b-adversarial.json`, `{"confirmados":0,"n":${n}}\n`);
}
/** Las herramientas revisadas con las notas del pase en la carpeta, sin ignorar: los revisores antes de las notas, el pase después. */
function herramientasConNotas(dir, home, sid) {
  const rels = ['tools/alta.sql', 'tools/baja.sql', 'tools/cambio.ps1', 'tools/LEEME.md'];
  for (const rel of rels) escribir(dir, rel, `-- ${rel}\nselect 1;\n`);
  const rutas = rels.map((rel) => path.join(dir, rel));
  const carril = { rutas, allowedFiles: rutas, bases: { [dir]: adhocBase.traerBase(dir) }, riesgoAlto: { regla: 'porton-instalador-migracion', archivo: rutas[0], motivo: 'de prueba', ts: new Date().toISOString() } };
  notasDelPase(dir, 1);
  const deLosRevisores = adhocBase.constanciaDelCarril(carril);
  notasDelPase(dir, 2);
  const delPase = adhocBase.constanciaDelCarril(carril);
  conCarril(home, sid, { ...carril, revisores: deLosRevisores, pase: { ...delPase, confirmados: 0 } });
  return { carril, rels };
}

// 🔴 Falla con: las notas que el pase deja en `.advisors` (sin ignorar en el repo) que entran al sello y vencen lo
// revisado: el commit de las cuatro herramientas y su empuje vuelven a pedir los revisores y el pase.
for (const rama of ['master', 'main']) {
  test(`T94 NotasDelPaseSinIgnorar_ElCommitDeLoRevisado_SaleSinPedirloDeNuevo, ${rama} (T-2136)`, () => {
    const home = tmp('home-');
    const sid = `s94${rama}`;
    const dir = repoEnRama(tmp(`t94${rama}-`), rama);
    const { rels } = herramientasConNotas(dir, home, sid);
    assert.ok(!pideRevisoresYPase(saveBrake.decidir({ command: `git add ${rels.join(' ')} && git commit -m herramientas`, cwd: dir, sid, home })), 'el commit no las pide');
    git(dir, 'add', ...rels);
    commitear(dir, 'herramientas');
    const empuje = saveBrake.decidir({ command: 'git push -u origin herramientas', cwd: dir, sid, home });
    assert.ok(!pideRevisoresYPase(empuje), JSON.stringify(empuje));
  });
}

// 🔴 Falla con: un repo sin `origin/HEAD` que se mide sin decirlo, o uno con otra rama principal que no se lee de
// `origin/HEAD`. Sin saberla se usa `main`, y se dice.
test('T93 RamaPrincipal_SinOriginHead_UsaMainYLoDice_ConOtroNombreLaLee (T-2136)', () => {
  // con `origin/main`, sin `origin/HEAD`: main, como hoy, sin aviso (un repo que se mide contra main no cambia)
  const sinHead = repoEnRama(tmp('t93a-'), 'main', { conHead: false });
  const r1 = adhocBase.ramaPrincipal(sinHead);
  assert.deepEqual([r1.rama, r1.sabida, r1.aviso], ['main', true, null]);
  const b1 = adhocBase.traerBase(sinHead);
  assert.ok(b1.traida && !b1.aviso, JSON.stringify(b1));
  // sin `origin/main` ni `origin/HEAD`: main, y el aviso lo dice con cómo se arregla
  const r0 = adhocBase.ramaPrincipal(repoEnRama(tmp('t93d-'), 'master', { conHead: false }));
  assert.deepEqual([r0.rama, r0.sabida], ['main', false]);
  assert.match(r0.aviso, /no tiene origin\/HEAD.*remote set-head origin --auto/);
  const otra = repoEnRama(tmp('t93b-'), 'trunk');
  assert.deepEqual([adhocBase.ramaPrincipal(otra).rama, adhocBase.ramaPrincipal(otra).sabida], ['trunk', true]);
  assert.ok(adhocBase.traerBase(otra).traida);
  // sin origin/HEAD y con una rama que no es main: no se trae nada, y el motivo dice por qué
  const b3 = adhocBase.traerBase(repoEnRama(tmp('t93c-'), 'master', { conHead: false }));
  assert.equal(b3.traida, false);
  assert.match(b3.motivo, /no pude traer main.*no tiene origin\/HEAD/);
  // un clon de una sola rama (`develop`) de un remoto que también tiene main: no ve `origin/main`, y sigue main, como hoy
  // (Fable): medir contra `develop` sería medir menos
  const raiz = tmp('t93e-');
  const conDos = repoEnRama(raiz, 'main');
  git(conDos, 'push', '-q', 'origin', 'HEAD:refs/heads/develop');
  const clon = path.join(raiz, 'clon');
  execFileSync('git', ['clone', '-q', '--single-branch', '--branch', 'develop', path.join(raiz, 'producto-origen.git'), clon]);
  git(clon, 'remote', 'set-head', 'origin', 'develop');
  const r4 = adhocBase.ramaPrincipal(clon);
  assert.deepEqual([r4.rama, r4.sabida, r4.remota], ['main', false, 'develop']);
  assert.match(r4.aviso, /no trae todas las ramas/);
  assert.ok(adhocBase.traerBase(clon).traida, 'trae main del remoto');
});

// 🔴 Falla con: el camino corto que al abrir dice sólo las pruebas, y al guardar pide de a uno los revisores, el pase y el
// click de los datos (T-2136): lo que va a pedir se dice junto, con la regla y el archivo, y sin prometer un solo click.
test('T95 AlAbrir_DiceJuntoLoQueVaAPedir_ConLaReglaYSinPrometerUnClick (T-2136)', () => {
  const { textoDeLoQuePide } = require(path.join(SCRIPTS, 'lib', 'marker-adhoc.js'));
  const relLista = ['tools/alta.sql', 'tools/baja.sql', 'tools/cambio.ps1', 'tools/LEEME.md'];
  const alto = textoDeLoQuePide({ obj: { via: 'delegacion' }, riesgo: { regla: 'porton-instalador-migracion', archivo: 'tools/alta.sql' }, relLista, cwd: process.cwd() });
  assert.match(alto, /firmas: la de abrirlo, ya dada por la coordinadora, por delegación/);
  assert.match(alto, /los mira el control de datos \(tools\/alta\.sql, tools\/baja\.sql, tools\/cambio\.ps1\), y puede pedir un segundo click tuyo/);
  assert.doesNotMatch(alto, /LEEME\.md/, 'una guía no la mira el control de datos');
  assert.match(alto, /regla: porton-instalador-migracion, tools\/alta\.sql\), pide los revisores .* y el pase si su portón lo decide/);
  assert.doesNotMatch(alto, /una (sola )?firma/, 'no promete una firma');
  const comun = textoDeLoQuePide({ obj: { via: 'click' }, riesgo: null, relLista: ['README.md'], cwd: process.cwd() });
  assert.match(comun, /revisores y pase: no los pide/);
  assert.doesNotMatch(comun, /control de datos/);
  // abierto sin persona, con aviso: no dice que firmó una (Fable)
  const avisado = textoDeLoQuePide({ obj: { via: 'avisado' }, riesgo: null, relLista: ['README.md'], cwd: process.cwd() });
  assert.match(avisado, /firmas: ninguna para abrirlo/);
  assert.doesNotMatch(avisado, /una persona \(avisado\)/);
});

// ── T-2136, pedido 2: un .sql suelto no es del portón en el camino corto (§1), y lo que el control de datos midió al
// abrir lo cubre el sí de una persona en su terminal (§2 A). Repos de juguete con nombres inventados, en carpetas
// temporales; la casa de prueba, de mkdtemp. En un bloque: sus nombres son suyos ──
{
  const SCRIPTS = path.join(__dirname, '..');
  const RP = () => require(path.join(SCRIPTS, 'lib', 'risk-paths.js'));
  const SS = () => require(path.join(SCRIPTS, 'lib', 'source-signals.js'));
  const SB = () => require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
  const AB = () => require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
  const VACIA = fs.mkdtempSync(path.join(os.tmpdir(), 'git-config-vacia-'));
  fs.writeFileSync(path.join(VACIA, 'gitconfig'), '');
  const ENV = { ...process.env, GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid' };
  const git = (d, ...a) => execFileSync('git', ['-C', d, ...a], { encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const utf16 = (t) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(t, 'utf16le')]);

  function escribir(d, rel, contenido) {
    fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
    fs.writeFileSync(path.join(d, rel), contenido);
    return path.join(d, rel);
  }

  /** Un repo de producto con su origen local, rama principal `master` (como el caso de referencia), y lo de `base`. */
  function producto(t, base = {}, rama = 'master') {
    const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sql-suelto-')));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const origen = path.join(raiz, 'origen.git');
    const d = path.join(raiz, 'ventas');
    execFileSync('git', ['init', '-q', '--bare', '-b', rama, origen]);
    execFileSync('git', ['init', '-q', '-b', rama, d]);
    git(d, 'remote', 'add', 'origin', origen);
    escribir(d, 'README.md', 'ventas\n');
    escribir(d, 'src/App.cs', 'class App {}\n');
    escribir(d, 'azure-pipelines.yml', 'steps:\n- script: dotnet build src\n');
    for (const [rel, c] of Object.entries(base)) escribir(d, rel, c);
    git(d, 'add', '-A');
    git(d, 'commit', '-qm', 'base');
    git(d, 'push', '-q', 'origin', rama);
    git(d, 'remote', 'set-head', 'origin', rama);
    git(d, 'switch', '-q', '-c', 'herramientas');
    return d;
  }

  // da permisos en la base y mira quién es cada usuario: la señal de quién ve qué dato la ve el control de datos
  const PERMISOS = ['GRANT SELECT ON dbo.Pedidos TO lector;', 'GRANT SELECT ON dbo.Clientes TO lector;', 'GRANT EXECUTE ON dbo.ListarPedidos TO lector;',
    'SELECT Rol FROM dbo.Permisos WHERE UsuarioId = @usuario;', 'UPDATE dbo.Permisos SET Rol = @rol WHERE UsuarioId = @usuario;'].join('\n') + '\n';
  const HERRAMIENTAS = {
    'tools/permisos.sql': PERMISOS,
    'tools/consulta.sql': 'SELECT Id, Fecha FROM dbo.Pedidos WHERE Fecha > @desde;\n',
    'tools/correr.ps1': 'sqlcmd -i permisos.sql\nsqlcmd -i consulta.sql\n',
    'tools/LEEME.md': 'Corré correr.ps1 a mano: corre permisos.sql y consulta.sql.\n',
  };

  test('T2136-1 CasoDeReferencia_HerramientasSueltas_NoSonDelPorton (T-2136 §1)', (t) => {
    const d = producto(t);
    const abs = Object.entries(HERRAMIENTAS).map(([rel, c]) => escribir(d, rel, c));
    assert.strictEqual(RP().sqlSuelto(d, 'tools/permisos.sql').suelto, true);
    assert.strictEqual(RP().sqlSuelto(d, 'tools/consulta.sql').suelto, true);
    const r = RP().riesgoDeArchivos(abs, { repo: d, carril: 'corto' });
    assert.notStrictEqual(r.rule, 'porton-instalador-migracion', JSON.stringify(r));
    // fuera del camino corto, el portón sigue como hoy
    assert.strictEqual(RP().riesgoDeArchivos(abs, { repo: d }).rule, 'porton-instalador-migracion');
  });

  test('T2136-2 GuionAlLado_LoLlamaElPipeline_Cuenta_NadieLoLlama_NoCuenta (T-2136 §1)', (t) => {
    const llamado = producto(t, { 'azure-pipelines.yml': 'steps:\n- pwsh: tools/correr.ps1\n' });
    for (const [rel, c] of Object.entries(HERRAMIENTAS)) escribir(llamado, rel, c);
    assert.strictEqual(RP().sqlSuelto(llamado, 'tools/permisos.sql').suelto, false);
    const suelto = producto(t);
    for (const [rel, c] of Object.entries(HERRAMIENTAS)) escribir(suelto, rel, c);
    assert.strictEqual(RP().sqlSuelto(suelto, 'tools/permisos.sql').suelto, true);
  });

  test('T2218-1 CarpetaComoClaveDeJson_NoCuenta_ComoPalabraOValor_SigueEnElPorton (T-2218)', (t) => {
    const LIMPIAR = 'DELETE FROM dbo.Tmp WHERE Fecha < @hasta;\n';
    // el pipeline de la base nombra «src»: acá no nombra ninguna carpeta, para que cada caso pruebe su archivo
    const sinCarpetas = { 'azure-pipelines.yml': 'steps:\n- script: dotnet build\n' };
    const caso = (archivos, sql) => {
      const d = producto(t, { ...sinCarpetas, ...archivos });
      escribir(d, sql, LIMPIAR);
      return { d, r: RP().sqlSuelto(d, sql) };
    };
    // en un package.json o un dotnet-tools.json, la clave exacta de un objeto es una sección: casi todo repo trae «"scripts": {»
    const claves = [
      [{ 'package.json': '{ "scripts": { "build": "tsc" } }\n' }, 'scripts/limpiar.sql'],
      [{ '.config/dotnet-tools.json': '{ "version": 1, "tools" :\n  { "dotnet-ef": { "version": "8.0.0" } } }\n' }, 'tools/limpiar.sql'],
    ];
    for (const [archivos, sql] of claves) assert.deepStrictEqual(caso(archivos, sql).r, { suelto: true }, Object.keys(archivos)[0]);
    const { d } = caso(claves[0][0], claves[0][1]);
    assert.notStrictEqual(RP().riesgoDeArchivos([path.join(d, claves[0][1])], { repo: d, carril: 'corto' }).rule, 'porton-instalador-migracion');
    // la carpeta como palabra suelta o como valor, con barra o sin ella, despliega: sigue en el portón, por ese archivo
    const pipeline = (s) => ({ 'azure-pipelines.yml': s });
    const altos = [
      [{ Dockerfile: 'FROM x\nCOPY scripts /app/scripts\n' }, 'scripts/limpiar.sql', 'Dockerfile'],
      [{ Dockerfile: 'FROM x\nCOPY scripts/ /app/scripts/\n' }, 'scripts/limpiar.sql', 'Dockerfile'],
      [pipeline("steps:\n- task: CopyFiles@2\n  inputs:\n    SourceFolder: '$(Build.SourcesDirectory)/sql'\n    TargetFolder: $(Build.ArtifactStagingDirectory)\n"), 'sql/limpiar.sql', 'azure-pipelines.yml'],
      [pipeline('steps:\n- publish: scripts\n  artifact: db\n'), 'scripts/limpiar.sql', 'azure-pipelines.yml'],
      [{ 'package.json': '{ "files": ["scripts"] }\n' }, 'scripts/limpiar.sql', 'package.json'],
      [{ ...pipeline('steps:\n- script: bash deploy.sh\n'), 'deploy.sh': 'cp -r scripts "$DEST"\n' }, 'scripts/limpiar.sql', 'deploy.sh'],
      // en src/Web: «App» lo nombra el código de la base y respondería antes que el proyecto
      [{ 'src/Web/Web.csproj': '<Project><ItemGroup><Content Include="Scripts\\**" CopyToOutputDirectory="Always" /></ItemGroup></Project>\n' }, 'src/Web/Scripts/limpiar.sql', 'src/Web/Web.csproj'],
      [{ 'src/Web/Web.csproj': '<Project><ItemGroup><Content Include="Scripts" /></ItemGroup></Project>\n' }, 'src/Web/Scripts/limpiar.sql', 'src/Web/Web.csproj'],
      [{ ...pipeline('steps:\n- pwsh: deploy/run.ps1\n'), 'deploy/run.ps1': 'Get-ChildItem ../sql | ForEach-Object { sqlcmd -i $_.FullName }\n' }, 'sql/limpiar.sql', 'deploy/run.ps1'],
      [{ Makefile: 'deploy:\n\tcp -r tools build/\n' }, 'tools/limpiar.sql', 'Makefile'],
      [{ 'angular.json': '{ "assets": ["sql"] }\n' }, 'sql/limpiar.sql', 'angular.json'],
      // una variable con el nombre de la carpeta no despliega, pero no se distingue de una palabra suelta: en duda, alto
      [{ 'src/Repo.cs': 'var sql = "SELECT 1";\n' }, 'sql/limpiar.sql', 'src/Repo.cs'],
      // comilla y dos puntos fuera de un .json, o con un valor que no es un objeto, puede desplegar
      [{ 'setup.py': "setup(package_data={'sql': ['*']})\n" }, 'sql/limpiar.sql', 'setup.py'],
      [{ 'deploy.js': 'const copias = { "sql": "/opt/db" };\nfor (const [de, a] of Object.entries(copias)) fs.cpSync(de, a);\n' }, 'sql/limpiar.sql', 'deploy.js'],
      [{ 'deploy.py': 'if carpeta == "sql":\n    shutil.copytree(carpeta, destino)\n' }, 'sql/limpiar.sql', 'deploy.py'],
      [{ 'build.js': 'const dir = prod ? "sql" : "sql-dev";\nfs.cpSync(dir, out);\n' }, 'sql/limpiar.sql', 'build.js'],
      [{ 'deploy.js': "switch (carpeta) { case 'sql': { fs.cpSync(carpeta, destino); } }\n" }, 'sql/limpiar.sql', 'deploy.js'],
      [{ 'copias.json': '{ "sql": "/opt/db" }\n' }, 'sql/limpiar.sql', 'copias.json'],
      [{ 'package.json': '{ "exports": { "./sql": { "default": "./dist/index.js" } } }\n' }, 'sql/limpiar.sql', 'package.json'],
      // la sección se saca sola: lo que el mismo package.json dice de la carpeta sigue contando
      [{ 'package.json': '{ "scripts": { "deploy": "cp -r scripts /out" } }\n' }, 'scripts/limpiar.sql', 'package.json'],
      // un manifiesto propio puede desplegar por sus claves, y fuera de los dos formatos conocidos una clave cuenta
      [{ 'copias.json': '{ "sql": { "destino": "/opt/db" } }\n' }, 'sql/limpiar.sql', 'copias.json'],
      [{ 'appsettings.json': '{ "sql": { "timeout": 30 } }\n' }, 'sql/limpiar.sql', 'appsettings.json'],
    ];
    for (const [archivos, sql, quien] of altos) assert.deepStrictEqual(caso(archivos, sql).r, { suelto: false, por: `carpeta (${quien})` }, quien);
  });

  test('T2136-17 ReglaDelSql_PasaSuPlazo_NoSabe (T-2136 §1)', (t) => {
    // un repo con muchos guiones no puede comerse el reloj del freno: pasado el plazo, «no pude saber», como un tope
    const d = producto(t);
    for (const [rel, c] of Object.entries(HERRAMIENTAS)) escribir(d, rel, c);
    const reloj = RP().paraPruebas.reloj;
    t.after(() => { RP().paraPruebas.reloj = reloj; });
    let ahora = 0;
    // cada pregunta al reloj avanza más que el plazo entero
    RP().paraPruebas.reloj = () => { ahora += RP().PLAZO_DE_SQL_MS + 1; return ahora; };
    const r = RP().sqlSuelto(d, 'tools/permisos.sql');
    assert.strictEqual(r.suelto, false);
    assert.match(r.por, /^no-pude-saber: .*plazo/);
    assert.strictEqual(RP().riesgoDeArchivos([path.join(d, 'tools/permisos.sql')], { repo: d, carril: 'corto' }).value, true);
  });

  test('T2136-18 GuionesEncadenados_ElUltimoAlcanzadoCuenta (T-2136 §1)', (t) => {
    // el pipeline corre uno.sh, que corre dos.ps1, que corre el .sql: la búsqueda de una vuelta por texto llega igual
    const d = producto(t, {
      'azure-pipelines.yml': 'steps:\n- script: bash deploy/uno.sh\n',
      'deploy/uno.sh': 'pwsh ../ops/dos.ps1\n',
      'ops/dos.ps1': 'sqlcmd -i ..\\datos\\cargar.sql\n',
    });
    escribir(d, 'datos/cargar.sql', "INSERT INTO dbo.Paises VALUES ('AR');\n");
    escribir(d, 'datos/otro.sql', "INSERT INTO dbo.Paises VALUES ('UY');\n");
    assert.strictEqual(RP().sqlSuelto(d, 'datos/cargar.sql').suelto, false);
    // un guion que nadie alcanza no hace de despliegue
    const suelto = producto(t, { 'ops/dos.ps1': 'sqlcmd -i ..\\datos\\cargar.sql\n' });
    escribir(suelto, 'datos/cargar.sql', "INSERT INTO dbo.Paises VALUES ('AR');\n");
    assert.strictEqual(RP().sqlSuelto(suelto, 'datos/cargar.sql').suelto, true);
  });

  test('T2136-3 LasTresMigracionesQueSeColaban_SiguenEnElPorton (T-2136 §1)', (t) => {
    const d = producto(t);
    escribir(d, 'scripts/5.0.3/3230/ListarPedidos.sql', 'SELECT 1;\n');
    escribir(d, 'scripts/5.0.8/4479/Historial.sql', 'SELECT 2;\n');
    escribir(d, 'esquema_ventas.sql', '-- esquema\nCREATE TABLE Ventas (Id int);\n');
    for (const rel of ['scripts/5.0.3/3230/ListarPedidos.sql', 'scripts/5.0.8/4479/Historial.sql', 'esquema_ventas.sql']) {
      assert.strictEqual(RP().sqlSuelto(d, rel).suelto, false, rel);
      assert.strictEqual(RP().riesgoDeArchivos([path.join(d, rel)], { repo: d, carril: 'corto' }).rule, 'porton-instalador-migracion', rel);
    }
  });

  test('T2136-4 LaBaseEntera_YElUtf16_CambianElEsquema (T-2136 §1)', (t) => {
    const d = producto(t);
    escribir(d, 'tools/a.sql', 'DROP DATABASE Ventas;\n');
    escribir(d, 'tools/b.sql', 'ALTER DATABASE Ventas SET OFFLINE;\n');
    escribir(d, 'tools/c.sql', utf16('CREATE TABLE Cuotas (Id int);\n'));
    escribir(d, 'tools/d.sql', utf16('SELECT 1;\n'));
    escribir(d, 'tools/e.sql', '-- antes había un create table acá\nSELECT 1;\n');
    for (const rel of ['tools/a.sql', 'tools/b.sql', 'tools/c.sql']) assert.strictEqual(RP().sqlSuelto(d, rel).suelto, false, rel);
    for (const rel of ['tools/d.sql', 'tools/e.sql']) assert.strictEqual(RP().sqlSuelto(d, rel).suelto, true, rel);
  });

  test('T2136-12 LoQueSeColabaDelPrimerPase_SigueEnElPorton (T-2136 §1)', (t) => {
    // un proyecto que incluye sus .sql con una ruta relativa a su carpeta, y un guion que los recorre desde la suya
    const d = producto(t, { 'src/App/App.csproj': '<Project><ItemGroup><EmbeddedResource Include="Scripts\\**\\*.sql" /></ItemGroup></Project>\n',
      'deploy/run.sh': 'for f in sql/*.sql; do sqlcmd -i "$f"; done\n', 'azure-pipelines.yml': 'steps:\n- script: bash deploy/run.sh\n' });
    escribir(d, 'src/App/Scripts/alta.sql', 'SELECT 1;\n');
    escribir(d, 'deploy/sql/baja.sql', 'SELECT 2;\n');
    assert.strictEqual(RP().sqlSuelto(d, 'src/App/Scripts/alta.sql').suelto, false);
    assert.strictEqual(RP().sqlSuelto(d, 'deploy/sql/baja.sql').suelto, false);
    // un archivo nuevo, sin seguir todavía, que corre el .sql
    const n = producto(t);
    escribir(n, 'tools/carga.sql', 'SELECT 3;\n');
    escribir(n, 'Makefile', 'carga:\n\tsqlcmd -i tools/carga.sql\n');
    assert.strictEqual(RP().sqlSuelto(n, 'tools/carga.sql').suelto, false);
    // un «--» dentro de un texto no esconde lo que sigue, y los cambios del esquema con sus palabras de más
    const e = producto(t);
    const esquema = { 'tools/a.sql': "SELECT '--'; CREATE TABLE T (Id int);\n", 'tools/b.sql': 'CREATE UNIQUE CLUSTERED INDEX ix ON T (Id);\n',
      'tools/c.sql': 'CREATE MATERIALIZED VIEW v AS SELECT 1;\n', 'tools/d.sql': 'CREATE DEFINER=`app`@`%` PROCEDURE p() SELECT 1;\n',
      'tools/e.sql': "-- don't\nCREATE TABLE U (Id int);\n", 'tools/f.sql': 'SELECT [col--x] FROM T; ALTER TABLE T ADD c int;\n',
      // el SQL dinámico de los guiones idempotentes: el cambio del esquema va entre comillas
      'tools/h.sql': "IF OBJECT_ID('dbo.P') IS NULL EXEC('CREATE PROCEDURE dbo.P AS SELECT 1');\n",
      'tools/i.sql': "EXEC sp_executesql N'ALTER TABLE dbo.Pedidos DROP COLUMN Nota';\n" };
    for (const [rel, c] of Object.entries(esquema)) escribir(e, rel, c);
    for (const rel of Object.keys(esquema)) assert.strictEqual(RP().sqlSuelto(e, rel).suelto, false, rel);
    // lo que sólo consulta, con comillas y comentarios, sigue suelto
    escribir(e, 'tools/g.sql', "/* create table vieja */ SELECT 'ventas -- del mes' AS texto; -- drop table\n");
    assert.strictEqual(RP().sqlSuelto(e, 'tools/g.sql').suelto, true);
  });

  test('T2136-5 ReglaInversa_EmpezarANombrarUnSql_PideMas (T-2136 §1)', (t) => {
    const d = producto(t, { 'tools/permisos.sql': PERMISOS });
    const yml = escribir(d, 'azure-pipelines.yml', 'steps:\n- script: dotnet build src\n- script: sqlcmd -i tools/permisos.sql\n');
    const r = RP().riesgoDeArchivos([yml], { repo: d, carril: 'corto' });
    assert.strictEqual(r.rule, 'porton-instalador-migracion', JSON.stringify(r));
    // lo que ya nombraba en la base no es nuevo
    const ya = producto(t, { 'tools/permisos.sql': PERMISOS, 'azure-pipelines.yml': 'steps:\n- script: sqlcmd -i tools/permisos.sql\n' });
    const yml2 = escribir(ya, 'azure-pipelines.yml', 'steps:\n- script: sqlcmd -i tools/permisos.sql\n- script: dotnet build src\n');
    assert.notStrictEqual(RP().riesgoDeArchivos([yml2], { repo: ya, carril: 'corto' }).rule, 'porton-instalador-migracion');
  });

  // el producto del caso real, sin su nombre: las migraciones en BD/, y un .sql de prueba en tests/…/Fixtures/
  const CON_CARPETAS = {
    'BD/20260101-Cuotas/001-alta-cuotas.sql': 'CREATE TABLE dbo.Cuotas (Id int);\n',
    'tests/Ventas.Tests/Fixtures/cuotas.sql': 'INSERT INTO dbo.Cuotas VALUES (1);\n',
  };
  // lo que pide el camino corto por un archivo nuevo del cambio, sólo con ese archivo
  const pideConUnArchivo = (d, rel, contenido) => RP().riesgoDeArchivos([escribir(d, rel, contenido)], { repo: d, carril: 'corto' }).rule;

  // 🔴 Falla con: la regla inversa toma una palabra suelta por la carpeta de un .sql: una prueba nueva que dice «INSERT
  // rechazado por BD» en un comentario pide revisores y pase
  test('T2356-1 ReglaInversa_LaPalabraSuelta_NoNombraLaCarpeta (T-2356)', (t) => {
    const d = producto(t, CON_CARPETAS);
    const sueltas = [
      ['tests/Ventas.Tests/CuotasTests.cs', '// clave repetida: INSERT rechazado por BD\nclass CuotasTests {}\n'],
      ['tests/Ventas.Tests/MensajesTests.cs', 'class MensajesTests { void T() { Assert.Fail("Error de BD al grabar la cuota"); } }\n'],
      ['src/Cuotas.cs', '/// <summary>Cuenta las cuotas sin tocar la BD.</summary>\nclass Cuotas { int tests = 3; }\n'],
      ['src/web/pantalla.tsx', 'export const titulo = "Ejecuciones de tests";\n'],
      // el límite escrito en risk-paths.js: en código, un comando con la carpeta suelta dentro de un texto no cuenta
      ['tools/deploy.js', 'execSync("cp -r BD out");\n'],
    ];
    for (const [rel, c] of sueltas) assert.notStrictEqual(pideConUnArchivo(d, rel, c), 'porton-instalador-migracion', rel);
  });

  // 🔴 Falla con: lo que de verdad nombra un .sql deja de pedir revisores (el nombre, un comodín, la carpeta como ruta con
  // cualquiera de las dos barras, o como el texto entero), o un archivo que no es código fuente deja de contar la palabra
  test('T2356-2 ReglaInversa_LoQueNombraDeVerdad_SiguePidiendo (T-2356)', (t) => {
    const d = producto(t, CON_CARPETAS);
    const nombran = [
      ['tests/Ventas.Tests/AltaTests.cs', 'class AltaTests { const string Migracion = "001-alta-cuotas.sql"; }\n'],
      ['src/Migrador.cs', 'class Migrador { string[] M() => Directory.GetFiles(raiz, "*.sql"); }\n'],
      ['src/Rutas.cs', 'class Rutas { string Dir(string raiz) => raiz + "/BD"; }\n'],
      ['src/RutasDeWindows.cs', 'class RutasDeWindows { string Dir(string raiz) => raiz + "\\\\BD\\\\"; }\n'],
      ['src/RutaLiteral.cs', 'class RutaLiteral { string Dir = @"..\\BD"; }\n'],
      ['src/Carpeta.cs', 'class Carpeta { string Dir(string raiz) => Path.Combine(raiz, "BD"); }\n'],
      ['src/Fixtures.cs', 'class Fixtures { string Dir(string raiz) => Path.Combine(raiz, "tests", "Ventas.Tests", "Fixtures"); }\n'],
      ['src/web/carga.ts', 'export const dir = `BD`;\n'],
      ['src/DosTramos.cs', 'class DosTramos { string Dir = Path.Combine(raiz, "tests/Ventas.Tests"); }\n'],
      ['Dockerfile', 'FROM x\nCOPY BD /app/scripts\n'],
      ['ops/run.sh', 'cp -r BD "$DEST"\n'],
      // lo que no es código fuente cuenta la palabra suelta como siempre
      ['.github/workflows/deploy.yml', 'jobs:\n  db:\n    steps:\n    - run: flyway -locations=filesystem:BD migrate\n      working-directory: BD\n'],
      ['docker/Dockerfile.db', 'FROM x\nADD BD /docker-entrypoint-initdb.d\n'],
      ['package.json', '{ "scripts": { "migrar": "dbmate --migrations-dir BD up" } }\n'],
      ['docker-compose.yml', 'services:\n  db:\n    environment:\n      SQL_DIR: BD\n'],
    ];
    for (const [rel, c] of nombran) assert.strictEqual(pideConUnArchivo(d, rel, c), 'porton-instalador-migracion', rel);
  });

  // 🔴 Falla con: un archivo con la palabra suelta en la base, que en el cambio escribe la ruta, no cuenta como nuevo (la
  // base se mide con la misma regla que el cambio)
  test('T2356-3 ReglaInversa_DeLaPalabraALaRuta_EsNuevo (T-2356)', (t) => {
    const d = producto(t, { ...CON_CARPETAS, 'src/Notas.cs': '// la BD de prueba\nclass Notas {}\n' });
    assert.strictEqual(pideConUnArchivo(d, 'src/Notas.cs', '// la BD de prueba\nclass Notas { string Dir = "../BD/"; }\n'), 'porton-instalador-migracion');
  });

  test('T2136-6 SqlSuelto_BorrarSinCondicion_LoSigueViendoElControlDeDatos (T-2136 §1)', (t) => {
    const d = producto(t);
    const abs = [escribir(d, 'tools/limpiar.sql', 'DELETE FROM dbo.Pedidos;\nUPDATE dbo.Clientes SET Activo = 0;\n')];
    assert.strictEqual(RP().sqlSuelto(d, 'tools/limpiar.sql').suelto, true);
    const a = { allowedFiles: abs, files: [], bases: {} };
    const conBase = require(path.join(SCRIPTS, 'lib', 'adhoc-base.js')).conBase(a, d).adhoc;
    const m = AB().datosAlAbrir(conBase, [d]);
    assert.ok(m.huella && m.hallazgos.some((h) => h.id === SS().MIGRACION), JSON.stringify(m));
  });

  test('T2136-7 DatosAlAbrir_LaMismaHuellaQueAlGuardar_YOtraSiCambia (T-2136 §2 A)', (t) => {
    const d = producto(t);
    const abs = Object.entries(HERRAMIENTAS).map(([rel, c]) => escribir(d, rel, c));
    const adhocBase = require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
    const a = adhocBase.conBase({ allowedFiles: abs, files: [], bases: {} }, d).adhoc;
    const alAbrir = AB().datosAlAbrir(a, [d]);
    assert.ok(alAbrir.huella, `el archivo de permisos trae una señal real: ${JSON.stringify(alAbrir)}`);
    // al guardar, con lo mismo preparado, el control de datos encuentra la misma huella
    git(d, 'add', '-A');
    const alGuardar = AB().datosAlAbrir({ ...a, files: abs }, [d]);
    assert.strictEqual(alGuardar.huella, alAbrir.huella);
    // un renglón más que da permisos: otra huella, y pide su click
    escribir(d, 'tools/permisos.sql', `${PERMISOS}DELETE FROM dbo.Permisos WHERE UsuarioId = @usuario;\n`);
    const otra = AB().datosAlAbrir({ ...a, files: abs }, [d]);
    assert.ok(otra.huella && otra.huella !== alAbrir.huella, JSON.stringify(otra));
  });

  /** Una casa de prueba con el carril de `sid` ya abierto como lo deja `adhoc set` (con su renglón de firma). */
  function casaConCarril(t, sid, carril) {
    const h = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'casa-')));
    t.after(() => fs.rmSync(h, { recursive: true, force: true }));
    const est = path.join(h, '.claude', '.tycon-pipeline');
    fs.mkdirSync(path.join(est, 'adhoc'), { recursive: true });
    fs.mkdirSync(path.join(est, 'active'), { recursive: true });
    const ts = new Date().toISOString();
    fs.writeFileSync(path.join(est, 'adhoc', `${sid}.json`), JSON.stringify({ reason: 'herramientas sueltas de la base', maxFiles: 5, declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio', ...carril }));
    fs.appendFileSync(path.join(est, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid, via: carril.via })}\n`);
    return h;
  }

  /** Los clicks que pide guardar: el de los datos, si el freno lo pide. */
  function clicksAlGuardar(d, sid, h) {
    const r = SB().decidir({ command: 'git commit -m herramientas', cwd: d, sid, home: h });
    return r && /de dónde sale un dato o quién lo ve/.test(r.texto || '') ? 1 : 0;
  }

  test('T2136-8 CaminoEntero_CasoDeReferencia_UnClickSiLaPersonaVeLosDatos_DosSiNo (T-2136 §1 y §2 A)', (t) => {
    const adhocBase = require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
    const cuenta = {};
    // en su terminal la persona ve la pregunta entera, con los datos; el cuadro de la coordinadora muestra el motivo y la
    // lista: ese sí no cubre los datos, y su click queda para guardar
    for (const [quien, via] of [['persona en su terminal', 'terminal'], ['persona en el cuadro', 'click'], ['coordinadora', 'delegacion']]) {
      const d = producto(t);
      const abs = Object.entries(HERRAMIENTAS).map(([rel, c]) => escribir(d, rel, c));
      // abrir: la lista no es de riesgo alto (los .sql están sueltos), y el control de datos mide lo que ya está escrito
      assert.strictEqual(RP().riesgoDeArchivos(abs, { repo: d, carril: 'corto' }).value, false, quien);
      const a = adhocBase.conBase({ allowedFiles: abs, files: [], bases: {} }, d).adhoc;
      const alAbrir = AB().datosAlAbrir(a, [d]);
      assert.ok(alAbrir.huella, quien);
      // el sí a la pregunta de abrir cubre esa huella sólo si lo da una persona (marker-adhoc.js `adhoc set`)
      const datosPermitido = via === 'terminal' ? { huella: alAbrir.huella, hallazgos: alAbrir.hallazgos.slice(0, 5), alAbrir: true, via } : undefined;
      git(d, 'add', '-A');
      const sid = `ses-${quien.replace(/\s+/g, '-')}`;
      const h = casaConCarril(t, sid, { allowedFiles: abs, files: abs, bases: a.bases, cwd: d, via, ...(datosPermitido ? { datosPermitido } : {}) });
      cuenta[quien] = 1 + clicksAlGuardar(d, sid, h);
    }
    assert.deepStrictEqual(cuenta, { 'persona en su terminal': 1, 'persona en el cuadro': 2, coordinadora: 2 });
  });

  // herramientas sueltas con nombres inventados: un .sql que crea un usuario y le da permisos, el guion que cambia las
  // conexiones y su instructivo, ya en la base; el cambio es un nombre. En la copia hay archivos sin versionar que no son
  // del cambio: el catálogo local de producción y los del sistema
  const USUARIO = ['CREATE LOGIN AppVentas WITH PASSWORD = \'x\', CHECK_POLICY = ON;', 'CREATE USER AppVentas FOR LOGIN AppVentas;',
    'ALTER ROLE db_owner ADD MEMBER AppVentas;', 'GRANT EXECUTE ON dbo.Exportar TO AppVentas;'].join('\n') + '\n';
  const CASO = {
    'Herramientas/CambioUsuario/1-crear-usuario.sql': USUARIO,
    'Herramientas/CambioUsuario/2-cambiar-conexiones.ps1': '$usuario = "AppVentas"\nInvoke-Sqlcmd -InputFile 1-crear-usuario.sql\n',
    'Herramientas/CambioUsuario/LEEME-paso-a-paso.md': 'Corré 1-crear-usuario.sql y después 2-cambiar-conexiones.ps1.\n',
  };
  const sinVersionar = (d) => {
    escribir(d, '.tycon/production.json', '{ "servers": [] }\n');
    escribir(d, '.DS_Store', 'x');
    escribir(d, 'Herramientas/.DS_Store', 'x');
  };
  const pideRevisores = (r) => !!(r && /revisores/.test(r.texto || ''));

  /**
   * Los paquetes activos del caso, fijados por la prueba y no por el árbol: el de la suite (cubre todo, nunca dispara) y,
   * con `permisos`, uno que declara un permiso en SQL como señal fuerte, como lo hace un paquete de base de datos de la
   * organización. Sin fijarlos, el resultado depende de los paquetes que traiga el árbol.
   */
  function paquetesDelCaso(t, { permisos }) {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'paquetes-caso-')));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const paquete = (nombre, senal) => {
      fs.mkdirSync(path.join(dir, nombre, 'agents'), { recursive: true });
      fs.writeFileSync(path.join(dir, nombre, 'agents', `rev-${nombre}.md`), `---\nname: rev-${nombre}\n---\n# rev-${nombre}\n`);
      fs.writeFileSync(path.join(dir, nombre, 'pack.json'), JSON.stringify({ name: nombre, description: 'paquete del caso',
        reviewers: [{ agent: `rev-${nombre}`, group: 'condicional', when: { files: '\\.nunca-esto$' }, surface: { paths: ['**/*.nunca-esto'] }, depth: 'lean', prefixes: [nombre.slice(0, 3).toUpperCase()] }],
        shortPathSignals: [senal] }));
    };
    paquete('datos-de-prueba', { id: 'datos-de-prueba', strength: 'strong', pattern: '(?!)', says: 'nunca dispara' });
    if (permisos) {
      paquete('base-de-prueba', { id: 'permiso-sql', strength: 'strong', files: ['**/*.sql'],
        pattern: '^\\s*(?:[Gg][Rr][Aa][Nn][Tt]|[Rr][Ee][Vv][Oo][Kk][Ee]|[Dd][Ee][Nn][Yy])\\b', says: 'un permiso en SQL' });
    }
    const antes = process.env.TYCON_PACKS_DIR;
    process.env.TYCON_PACKS_DIR = dir;
    t.after(() => { if (antes === undefined) delete process.env.TYCON_PACKS_DIR; else process.env.TYCON_PACKS_DIR = antes; });
  }

  test('T2136-14 CasoReal_UsuarioYPermisos_ConArchivosSinVersionar_UnClickSinPermisos_DosConUnGrant (T-2136 §1 y §2 A)', async (t) => {
    // the rule's 5 s limit counts from its saved reading, and here every step runs in one process (each hook is its own
    // in real use): on a slow Windows the save came 8-10 s later and the reading had expired. The clock stands still
    const rp = RP();
    const clock = rp.paraPruebas.reloj;
    const t0 = Date.now();
    rp.paraPruebas.reloj = () => t0;
    t.after(() => { rp.paraPruebas.reloj = clock; });
    // un .sql suelto que da permisos pide además el click de los datos cuando la organización activa un paquete que
    // declara los permisos como señal. Sin permisos, un solo click: el de abrir
    await t.test('con un GRANT y el paquete que declara los permisos: dos clicks, el segundo por los permisos', (tt) => {
      paquetesDelCaso(tt, { permisos: true });
      const d = producto(tt, CASO);
      sinVersionar(d);
      const abs = Object.entries(CASO).map(([rel, c]) => escribir(d, rel, c.replace(/AppVentas/g, 'AppVentas2')));
      const a = AB().conBase({ allowedFiles: abs, files: [], bases: {} }, d).adhoc;
      const alAbrir = AB().datosAlAbrir(a, [d]);
      assert.ok(alAbrir.huella, 'el control de datos pide su click');
      assert.match(JSON.stringify(alAbrir.hallazgos), /permiso en SQL/, 'por el permiso del .sql');
      git(d, 'add', '--', ...abs);
      const sid = 'ses-caso-real-permisos';
      const h = casaConCarril(tt, sid, { allowedFiles: abs, files: abs, bases: a.bases, cwd: d, via: 'click' });
      assert.strictEqual(1 + clicksAlGuardar(d, sid, h), 2, 'el de abrir y el de los datos, al guardar');
    });
    paquetesDelCaso(t, { permisos: true });
    const SIN_PERMISOS = { ...CASO, 'Herramientas/CambioUsuario/1-crear-usuario.sql': USUARIO.split('\n').filter((l) => !/^GRANT\b/.test(l)).join('\n') };
    const d = producto(t, SIN_PERMISOS);
    sinVersionar(d);
    const abs = Object.entries(SIN_PERMISOS).map(([rel, c]) => escribir(d, rel, c.replace(/AppVentas/g, 'AppVentas2')));
    // crear un usuario o dar permisos no es del esquema: el .sql es suelto
    assert.deepStrictEqual(RP().sqlSuelto(d, 'Herramientas/CambioUsuario/1-crear-usuario.sql'), { suelto: true });
    // en el camino corto la lista no es de riesgo alto; abrirla la firma una persona (el .sql es del portón fuera del
    // camino corto), y lo sin versionar que no es del cambio no suma nada al abrir
    assert.strictEqual(RP().riesgoDeArchivos(abs, { repo: d, carril: 'corto' }).value, false);
    const LISTA = require(path.join(SCRIPTS, 'lib', 'adhoc-list.js'));
    assert.strictEqual(LISTA.riesgoConLaRama(abs, {}).riesgo.regla, 'porton-instalador-migracion');
    const sinSql = abs.filter((f) => !f.endsWith('.sql'));
    assert.strictEqual(LISTA.riesgoConLaRama(sinSql, {}).riesgo, null, JSON.stringify(LISTA.riesgoConLaRama(sinSql, {}).riesgo));
    // el control de datos no encuentra nada que pida su click: crear un usuario no cambia de dónde sale un dato. El único
    // click es el de abrir, también desde el cuadro
    const a = AB().conBase({ allowedFiles: abs, files: [], bases: {} }, d).adhoc;
    assert.deepStrictEqual(AB().datosAlAbrir(a, [d]), { huella: null, hallazgos: [] });
    const sid = 'ses-caso-real';
    const h = casaConCarril(t, sid, { allowedFiles: abs, files: abs, bases: a.bases, cwd: d, via: 'click' });
    // guardar: sin revisores, sin pase y sin otro click
    git(d, 'add', '--', ...abs);
    const alGuardar = SB().decidir({ command: 'git commit -m "cambio de usuario"', cwd: d, sid, home: h });
    assert.ok(!alGuardar || !alGuardar.texto, alGuardar && alGuardar.texto);
    git(d, 'commit', '-qm', 'cambio de usuario');
    // empujar: tampoco
    const alEmpujar = SB().decidir({ command: 'git push -u origin herramientas', cwd: d, sid, home: h });
    assert.ok(!pideRevisores(alEmpujar), alEmpujar && alEmpujar.texto);
  });

  test('T2136-16 ReglaInversa_FueraDeUnRepo_NoHayQueNombrar_ConGitRoto_NoSabe (T-2136 §1)', (t) => {
    // una carpeta con un .git vacío, fuera de todo repo (la carpeta temporal de Windows): no sigue ningún .sql
    const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sin-repo-')));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    fs.mkdirSync(path.join(raiz, '.git'));
    const js = escribir(raiz, 'lib/nueva.js', '1;\n');
    assert.strictEqual(RP().riesgoDeArchivos([js], { repo: raiz, carril: 'corto' }).value, false);
    // en un repo donde git no contesta (su base de objetos rota), no saber sigue siendo riesgo alto
    const d = producto(t);
    const otro = escribir(d, 'deploy/run.sh', 'echo hola\n');
    fs.rmSync(path.join(d, '.git', 'HEAD'));
    fs.writeFileSync(path.join(d, '.git', 'HEAD'), 'ref: refs/heads/no-existe\n');
    fs.rmSync(path.join(d, '.git', 'index'), { force: true });
    fs.writeFileSync(path.join(d, '.git', 'index'), 'roto');
    assert.strictEqual(RP().riesgoDeArchivos([otro], { repo: d, carril: 'corto' }).rule, 'no-pude-saber');
    // un repo roto le contesta a git «not a git repository», y no por eso deja de ser un repo: una copia de trabajo cuyo
    // `.git` apunta a una carpeta que no está, y un `.git` con su `HEAD` vacío
    for (const [cual, armar] of [
      ['copia de trabajo rota', (r) => fs.writeFileSync(path.join(r, '.git'), `gitdir: ${path.join(r, 'no-esta')}\n`)],
      ['HEAD vacío', (r) => { fs.mkdirSync(path.join(r, '.git')); fs.writeFileSync(path.join(r, '.git', 'HEAD'), ''); }],
    ]) {
      const r = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repo-roto-')));
      t.after(() => fs.rmSync(r, { recursive: true, force: true }));
      armar(r);
      const f = escribir(r, 'deploy/run.sh', 'echo hola\n');
      assert.strictEqual(RP().riesgoDeArchivos([f], { repo: r, carril: 'corto' }).rule, 'no-pude-saber', cual);
    }
  });

  test('T2136-15 SinVersionar_LoTocadoOLoQueElComandoSube_CuentaComoHoy (T-2136)', (t) => {
    // lo sin versionar que la sesión tocó cuenta, aunque no esté en la lista
    const d = producto(t, CASO);
    sinVersionar(d);
    const abs = [escribir(d, 'Herramientas/CambioUsuario/LEEME-paso-a-paso.md', 'otro paso\n')];
    const prod = path.join(d, '.tycon', 'production.json');
    const a = AB().conBase({ allowedFiles: abs, files: [...abs, prod], bases: {} }, d).adhoc;
    const h = casaConCarril(t, 'ses-tocado', { allowedFiles: abs, files: [...abs, prod], bases: a.bases, cwd: d, via: 'terminal' });
    assert.ok(pideRevisores(SB().decidir({ command: 'git commit -m paso', cwd: d, sid: 'ses-tocado', home: h })), 'lo tocado por la sesión cuenta');
    // lo que el comando puede subir (un add de todo y un empuje en el mismo comando) cuenta, aunque nadie lo tocó
    const e = producto(t, CASO);
    sinVersionar(e);
    const abs2 = [escribir(e, 'Herramientas/CambioUsuario/LEEME-paso-a-paso.md', 'otro paso\n')];
    const b = AB().conBase({ allowedFiles: abs2, files: abs2, bases: {} }, e).adhoc;
    const h2 = casaConCarril(t, 'ses-todo', { allowedFiles: abs2, files: abs2, bases: b.bases, cwd: e, via: 'terminal' });
    const r = SB().decidir({ command: 'git add -A && git commit -m paso && git push -u origin herramientas', cwd: e, sid: 'ses-todo', home: h2 });
    assert.ok(r && r.texto, 'lo que el comando sube cuenta');
    // el riesgo mismo: lo sin versionar entra sólo si el comando lo puede subir (la lista frena antes y no lo prueba)
    const m = AB().medirLoPropio(b, { repos: [e] });
    const delRiesgo = (sinSeguir) => AB().rutasDe(m, b, { como: 'riesgo', sinSeguir })[e] || [];
    assert.ok(delRiesgo(true).includes('.tycon/production.json'), JSON.stringify(delRiesgo(true)));
    assert.ok(!delRiesgo(false).includes('.tycon/production.json'), JSON.stringify(delRiesgo(false)));
    // y una vez guardado, deja de ser «sin versionar»: el empuje que sigue lo mide como cambio de la rama, fuera de la lista
    git(e, 'add', '-A');
    git(e, 'commit', '-qm', 'todo');
    const empuje = SB().decidir({ command: 'git push -u origin herramientas', cwd: e, sid: 'ses-todo', home: h2 });
    assert.match((empuje && empuje.texto) || '', /production\.json/);
  });
}
