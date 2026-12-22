#!/usr/bin/env node
'use strict';
/**
 * marker-adhoc.test.js — `marker.js adhoc test` corre los controles del commit antes de las pruebas y después del
 * verde (T-822, T-1263).
 *
 * En el camino corto, las pruebas en verde son lo que habilita revisar y guardar. Un control del commit que frena se veía
 * recién al commitear, después de revisar: el arreglo cambiaba la huella y la revisión se repetía. Ahora, con las pruebas
 * en verde, `adhoc test` corre los controles sobre lo que hay en el disco y sale 1 con lo que dijeron. El registro de las
 * pruebas queda como fue: pasaron.
 *
 * Nunca toca la casa real: una casa y un repo de juguete, y git sin la configuración de la persona.
 * stable-data: la hora sólo firma el carril de juguete; no se compara con nada guardado.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/marker-adhoc.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { emptyGitConfig } = require('../../../../scripts/tests/lib/empty-git-config.js');
const { execFileSync, spawnSync } = require('child_process');

// sin arnés instalado packs.default no se puede leer: la suite fija el valor del perfil del equipo, como la del carril
process.env.TYCON_PACKS_DEFAULT = 'all';

const MARKER = path.join(__dirname, '..', 'marker.js');
const ENV_GIT = { GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const git = (dir, ...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', dir, ...a], { encoding: 'utf8', env: { ...process.env, ...ENV_GIT } }).trim();

/** Un repo con un commit, un gancho pre-commit que frena `prohibido.txt` y un carril abierto y firmado sobre `src/a.js`. */
function escenario(sid) {
  const home = tmp('tycon-adhoc-home-');
  const dir = tmp('tycon-adhoc-repo-');
  git(dir, 'init', '-q', '--template=', '-b', 'feat/x');
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  git(dir, 'add', '.');
  git(dir, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'base');
  fs.mkdirSync(path.join(dir, '.git', 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.git', 'hooks', 'pre-commit'),
    '#!/bin/sh\nif git diff --cached --name-only | grep prohibido >/dev/null; then echo "⛔ historia interna en un comentario de prohibido.txt" >&2; exit 1; fi\nexit 0\n', { mode: 0o755 });
  fs.mkdirSync(path.join(dir, 'src'));
  const a = path.join(dir, 'src', 'a.js');
  fs.writeFileSync(a, 'module.exports = 1;\n');
  const state = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const ts = new Date().toISOString();
  fs.writeFileSync(path.join(state, 'adhoc', `${sid}.json`), JSON.stringify({ reason: 'arreglo del combo de clientes', maxFiles: 5, files: [a], allowedFiles: [a],
    declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio', bases: { [dir]: { sha: git(dir, 'rev-parse', 'HEAD'), traida: true } } }));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid })}\n`);
  const correr = (args) => {
    const env = { ...process.env, ...ENV_GIT, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid };
    delete env.NODE_OPTIONS;
    delete env.TYCON_COMMIT_CHECKS_FIRST;
    return spawnSync(process.execPath, [MARKER, ...args], { cwd: fs.existsSync(dir) ? dir : home, encoding: 'utf8', env });
  };
  const carril = () => JSON.parse(fs.readFileSync(path.join(state, 'adhoc', `${sid}.json`), 'utf8'));
  const guardar = (c) => fs.writeFileSync(path.join(state, 'adhoc', `${sid}.json`), JSON.stringify(c));
  return { home, dir, correr, carril, guardar };
}

const VERDE = ['adhoc', 'test', '--', process.execPath, '-e', 'process.exit(0)'];

// 🔴 Falla con: el control del commit pide un arreglo (un comentario) recién después de una corrida verde, y el
//    arreglo la vence: hay que repetir la corrida entera (T-1263). Ahora mira antes de correr y no corre nada.
test('T-822 T-1263 AdhocTest_ControlDelCommitFrena_AntesDeCorrer_SaleUnoConElMotivo @T-822', () => {
  const E = escenario('s822adhoc');
  fs.writeFileSync(path.join(E.dir, 'src', 'prohibido.txt'), 'x\n');
  const marca = path.join(E.home, 'corrio');
  const r = E.correr(['adhoc', 'test', '--', process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(marca)}, '')`]);
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /no corrí las pruebas/);
  assert.match(r.stderr, /historia interna en un comentario de prohibido\.txt/, 'dice qué dijo el control');
  assert.match(r.stderr, /volvé a correr `adhoc test`/, 'dice qué hacer después');
  assert.ok(!fs.existsSync(marca), 'las pruebas no corrieron');
  assert.equal(E.carril().pruebas, undefined, 'no queda una corrida anotada');
  assert.equal(git(E.dir, 'diff', '--cached', '--name-only'), '', 'el índice de la persona queda como estaba');
  // arreglado, sale 0
  fs.rmSync(path.join(E.dir, 'src', 'prohibido.txt'));
  const ok = E.correr(VERDE);
  assert.equal(ok.status, 0, ok.stderr);
});

test('T-822 AdhocTestRojo_NoCorreLosControlesDespues @T-822', () => {
  const E = escenario('s822rojo');
  const r = E.correr(['adhoc', 'test', '--', process.execPath, '-e', 'process.exit(3)']);
  assert.equal(r.status, 3, 'sale con el código de las pruebas, sin sumar los controles');
  assert.doesNotMatch(r.stderr, /las pruebas pasaron, pero/);
  assert.equal(E.carril().pruebas.codigo, 3, 'la corrida roja queda anotada como fue');
});

// 🔴 Falla con: un repo del carril que ya no está en disco (una copia retirada) haciendo salir 1 a cada verde, sin nada
// que la sesión pueda arreglar.
test('T-822 AdhocTestVerde_RepoDelCarrilQueYaNoEsta_AvisaYSigue @T-822', () => {
  const E = escenario('s822ido');
  const ido = tmp('tycon-adhoc-ido-');
  git(ido, 'init', '-q', '--template=', '-b', 'feat/x');
  const c = E.carril();
  // la copia retirada es de la lista del carril: los repos del carril son los de su lista
  E.guardar({ ...c, allowedFiles: [...c.allowedFiles, path.join(ido, 'src', 'b.js')], bases: { ...c.bases, [ido]: { sha: 'abc', traida: true } } });
  fs.rmSync(ido, { recursive: true, force: true });
  const r = E.correr(VERDE);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stderr, /ya no es un repo \(no está en disco o perdió su \.git\): sus controles del commit no se corrieron/);
  assert.doesNotMatch(r.stderr, /las pruebas pasaron, pero/);
});

// 🔴 Falla con: un carril sin ningún repo en disco dando el verde sin decir que los controles del commit no corrieron.
test('T-822 AdhocTestVerde_SinNingunRepo_LoDiceYLoAnota @T-822', () => {
  const E = escenario('s822ninguno');
  fs.rmSync(E.dir, { recursive: true, force: true });
  const r = E.correr(VERDE);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stderr, /el carril no tiene ningún repo en disco: los controles del commit no se corrieron/);
  const log = fs.readFileSync(path.join(E.home, '.claude', '.tycon-pipeline', 'adhoc.log'), 'utf8');
  assert.match(log, /"kind":"ADHOC_COMMIT_CHECKS"[^\n]*"sinRepos":true/, 'queda anotado');
});

// 🔴 Falla con: `--repo` ignorado al correr los controles: en un carril de dos repos, el verde de uno frena por lo que
// falta en el otro.
test('T-897 AdhocTestConRepo_CarrilDeDosRepos_MiraSoloElPedido @T-897', () => {
  const E = escenario('s897repo');
  const otro = escenario('s897otro');
  fs.writeFileSync(path.join(otro.dir, 'src', 'prohibido.txt'), 'x\n');
  const c = E.carril();
  const b = path.join(otro.dir, 'src', 'a.js');
  E.guardar({ ...c, files: [...c.files, b], allowedFiles: [...c.allowedFiles, b], bases: { ...c.bases, ...otro.carril().bases } });
  const uno = E.correr(['adhoc', 'test', '--repo', path.basename(E.dir), '--', process.execPath, '-e', 'process.exit(0)']);
  assert.equal(uno.status, 0, uno.stderr + uno.stdout);
  assert.doesNotMatch(uno.stderr, /las pruebas pasaron, pero/);
  assert.doesNotMatch(uno.stderr, /no se corrieron/, 'los controles corrieron en el repo pedido');
  // sin `--repo`, los dos: frena lo del otro
  const todos = E.correr(VERDE);
  assert.equal(todos.status, 1, todos.stderr + todos.stdout);
  assert.match(todos.stderr, /historia interna en un comentario de prohibido\.txt/);
});

// ── @story-10.34: el trabajo se identifica por repo y rama, no por la sesión ────────────────────────────────────────
const { conVentana } = require('../../../../scripts/tests/lib/window-passed.js');
const io = require('../lib/story-gate-io.js');
const toma = require('../lib/adhoc-take.js');
const { trabajoDe } = require('../lib/work-id.js');
const retomadas = require('../../../../scripts/lib/resumed-sessions.js');
const finished = require('../lib/finished-open.js');

const MUERTO = 2147483646;
const lineas = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };

/**
 * Una casa y una copia de juguete (rama `feat/x`), con el carril firmado de la sesión `vieja` sobre `src/a.js`, la
 * carpeta de su pase y su estante de copias. `vida`: 'muerta' (registro con un pid que no corre), 'viva' (el de esta
 * prueba), 'ilegible' (la carpeta de registros es un archivo) o 'sin' (sin registro).
 */
function trabajo(vieja, { vida = 'muerta', conClave = true, cwd = null } = {}) {
  const E = escenario(vieja);
  const state = path.join(E.home, '.claude', '.tycon-pipeline');
  const t = trabajoDe(E.dir);
  const c = E.carril();
  E.guardar({ ...c, cwd: cwd || E.dir, ...(conClave ? { trabajo: { clave: t.clave, repo: t.repo, rama: t.rama }, llevaDesde: c.declaredAt } : {}) });
  fs.mkdirSync(path.join(state, 'adhoc', `${vieja}-pase`));
  fs.writeFileSync(path.join(state, 'adhoc', `${vieja}-pase`, 'resultado.json'), '{"sello":"x"}');
  fs.mkdirSync(path.join(state, 'adhoc-shelf'), { recursive: true });
  fs.writeFileSync(path.join(state, 'adhoc-shelf', `${vieja}.json`), '[]');
  const sesiones = path.join(E.home, '.claude', 'sessions');
  if (vida === 'ilegible') fs.writeFileSync(sesiones, 'no es una carpeta');
  else if (vida !== 'sin') {
    fs.mkdirSync(sesiones, { recursive: true });
    fs.writeFileSync(path.join(sesiones, '1.json'), JSON.stringify({ sessionId: vieja, pid: vida === 'viva' ? process.pid : MUERTO }));
  }
  const como = (sid, args, { cwd: donde = E.dir, env = {} } = {}) => {
    const e = { ...process.env, ...ENV_GIT, HOME: E.home, USERPROFILE: E.home, CLAUDE_CODE_SESSION_ID: sid, ...env };
    for (const k of Object.keys(e)) if (/^TYCON_(?!PACKS_DEFAULT)|^CODEX_SESSION_ID$|^NODE_OPTIONS$/.test(k) && !(k in env)) delete e[k];
    return spawnSync(process.execPath, [MARKER, ...args], { cwd: donde, encoding: 'utf8', env: e, input: '', timeout: 60000 });
  };
  const archivo = (sid) => path.join(state, 'adhoc', `${sid}.json`);
  const leerCarril = (sid) => JSON.parse(fs.readFileSync(archivo(sid), 'utf8'));
  return { ...E, state, t, como, archivo, leerCarril };
}

// 🔴 Falla con: el carril no decía de qué trabajo era, sólo de qué sesión; la sesión retomada con otro número lo perdía
test('Carril_LlevaLaClaveDelTrabajo_EnElArchivoDeLaSesion (@story-10.34 @ac-5 @ac-20 @ac-21 T8)', () => {
  const E = escenario('s1034t8');
  const pedido = JSON.stringify({ reason: 'arreglo del texto del botón', datos: 'sin-cambio', allowedFiles: ['src/a.js'] });
  // abrir el carril sigue pidiendo la firma de la persona: sin la ventana de permiso no abre (criterio 20)
  const sinVentana = spawnSync(process.execPath, [MARKER, 'adhoc', 'set', pedido], { cwd: E.dir, encoding: 'utf8', input: '', timeout: 60000,
    env: { ...process.env, ...ENV_GIT, HOME: E.home, USERPROFILE: E.home, CLAUDE_CODE_SESSION_ID: 's1034t8c' } });
  assert.notEqual(sinVentana.status, 0, sinVentana.stderr + sinVentana.stdout);
  assert.ok(!fs.existsSync(path.join(E.home, '.claude', '.tycon-pipeline', 'adhoc', 's1034t8c.json')), 'sin firma no hay carril');
  const env = conVentana({ ...process.env, ...ENV_GIT, HOME: E.home, USERPROFILE: E.home, CLAUDE_CODE_SESSION_ID: 's1034t8b' });
  // el marcador de la ejecución (`active/`) no cambia al abrir un carril con clave (T22, criterio 21)
  const activos = path.join(E.home, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activos, { recursive: true });
  fs.writeFileSync(path.join(activos, 's1034t8b.json'), '{"storyId":"9.9"}');
  const foto = () => fs.readdirSync(activos).map((f) => `${f}:${fs.readFileSync(path.join(activos, f), 'utf8')}`).sort();
  const antes = foto();
  const r = spawnSync(process.execPath, [MARKER, 'adhoc', 'set', pedido], { cwd: E.dir, encoding: 'utf8', input: '', timeout: 60000, env });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.deepEqual(foto(), antes, 'active/ queda igual');
  const c = JSON.parse(fs.readFileSync(path.join(E.home, '.claude', '.tycon-pipeline', 'adhoc', 's1034t8b.json'), 'utf8'));
  const t = trabajoDe(E.dir);
  assert.deepEqual(c.trabajo, { clave: t.clave, repo: t.repo, rama: 'feat/x' });
  assert.ok(Date.parse(c.llevaDesde), 'dice desde cuándo lo lleva la sesión');
});

test('CabezaSuelta_NoAbreCarril (@story-10.34 @ac-16 T19): adhoc set en un commit suelto sale 2 y no escribe', () => {
  const E = escenario('s1034t19');
  git(E.dir, 'checkout', '-q', '--detach');
  const pedido = JSON.stringify({ reason: 'arreglo del texto del botón', datos: 'sin-cambio', allowedFiles: ['src/a.js'] });
  const env = conVentana({ ...process.env, ...ENV_GIT, HOME: E.home, USERPROFILE: E.home, CLAUDE_CODE_SESSION_ID: 's1034t19b' });
  const r = spawnSync(process.execPath, [MARKER, 'adhoc', 'set', pedido], { cwd: E.dir, encoding: 'utf8', input: '', timeout: 60000, env });
  assert.equal(r.status, 2, r.stderr + r.stdout);
  assert.match(r.stderr, /no sé de qué trabajo es/);
  assert.match(r.stderr, /rama/);
  assert.ok(!fs.existsSync(path.join(E.home, '.claude', '.tycon-pipeline', 'adhoc', 's1034t19b.json')), 'no hay archivo por sesión');
});

/** Un git que no contesta al leer el repo y deja pasar lo demás al de verdad: una carpeta para poner primera en el PATH. */
function gitQueNoContesta() {
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  const dir = tmp('git-mudo-');
  fs.writeFileSync(path.join(dir, 'git'), `#!/bin/sh\ncase "$*" in *--git-common-dir*) echo "fatal: algo raro" >&2; exit 129;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
  return dir;
}

// 🔴 Falla con: git que no contesta se tomaba como «no es un repo» y el carril se abría sin clave
test('GitQueNoContesta_NoMedido_NoAbreCarril (@story-10.34 @ac-17 T20)', { skip: process.platform === 'win32' ? 'el git de juguete es un guion de shell' : false }, () => {
  const E = escenario('s1034t20');
  const pedido = JSON.stringify({ reason: 'arreglo del texto del botón', datos: 'sin-cambio', allowedFiles: ['src/a.js'] });
  const env = conVentana({ ...process.env, ...ENV_GIT, HOME: E.home, USERPROFILE: E.home, CLAUDE_CODE_SESSION_ID: 's1034t20b', PATH: `${gitQueNoContesta()}${path.delimiter}${process.env.PATH}` });
  const r = spawnSync(process.execPath, [MARKER, 'adhoc', 'set', pedido], { cwd: E.dir, encoding: 'utf8', input: '', timeout: 60000, env });
  assert.equal(r.status, 2, r.stderr + r.stdout);
  assert.match(r.stderr, /no sé de qué trabajo es este camino corto: git no contestó.*\(no medido\)/);
  assert.ok(!fs.existsSync(path.join(E.home, '.claude', '.tycon-pipeline', 'adhoc', 's1034t20b.json')), 'el carril no se abre');
  // con git que no contesta a nada, el freno de guardar frena el pedido del carril abierto: su lista queda sin medir
  const mudo = tmp('git-mudo-del-todo-');
  fs.writeFileSync(path.join(mudo, 'git'), '#!/bin/sh\necho "fatal: algo raro" >&2\nexit 129\n', { mode: 0o755 });
  const antes = process.env.PATH;
  process.env.PATH = `${mudo}${path.delimiter}${antes}`;
  let d;
  try { d = require('../lib/save-brake.js').decidir({ command: 'gh pr create --fill', cwd: E.dir, sid: 's1034t20', home: E.home }); } finally { process.env.PATH = antes; }
  assert.match(String(d && d.texto), /no pude medir este camino corto .*fatal: algo raro.*Sin medir no guarda/);
});

// 🔴 Falla con: con el registro de retomadas ilegible, `adhoc set` abría otro carril a ciegas y dejaba huérfano el viejo
test('AdhocSet_RegistroDeRetomadasIlegible_NoAbreACiegas (@story-10.34)', () => {
  const E = escenario('s1034ri');
  fs.mkdirSync(path.join(E.home, '.claude', '.tycon-pipeline', 'coordination', 'resumed.jsonl'), { recursive: true });
  const pedido = JSON.stringify({ reason: 'arreglo del texto del botón', datos: 'sin-cambio', allowedFiles: ['src/a.js'] });
  const env = conVentana({ ...process.env, ...ENV_GIT, HOME: E.home, USERPROFILE: E.home, CLAUDE_CODE_SESSION_ID: 's1034rib' });
  const r = spawnSync(process.execPath, [MARKER, 'adhoc', 'set', pedido], { cwd: E.dir, encoding: 'utf8', input: '', timeout: 60000, env });
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /no pude leer el registro de retomadas/);
  assert.ok(!fs.existsSync(path.join(E.home, '.claude', '.tycon-pipeline', 'adhoc', 's1034rib.json')));
});

// 🔴 Falla con: la sesión que seguía el trabajo tenía que correr `adhoc adopt`, o esperar a que la coordinadora la
// nombrara sucesora; si no, pedía otro click por lo que el dueño ya había aprobado
test('SesionRetomada_EncuentraSuCarril_SinAdoptar (@story-10.34 @ac-6 T9)', () => {
  const T = trabajo('s1034t9a');
  const r = T.como('s1034t9b', ['adhoc', 'get']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(!fs.existsSync(T.archivo('s1034t9a')), 'la vieja queda sin el carril');
  const c = T.leerCarril('s1034t9b');
  assert.equal(c.adoptedFrom, 's1034t9a');
  assert.equal(c.trabajo.clave, T.t.clave);
  assert.ok(io.adhocFirmado(T.state, 's1034t9b', c), 'la firma del dueño sigue valiendo');
  assert.ok(fs.existsSync(path.join(T.state, 'adhoc', 's1034t9b-pase', 'resultado.json')), 'la carpeta del pase se mudó');
  assert.ok(fs.existsSync(path.join(T.state, 'adhoc-shelf', 's1034t9b.json')), 'el estante se mudó');
  assert.ok(!fs.existsSync(path.join(T.state, 'adhoc', 's1034t9a-pase')));
  const tomas = lineas(path.join(T.state, 'adhoc.log')).filter((l) => l.kind === 'ADHOC_TAKE');
  assert.deepEqual(tomas.map((l) => [l.de, l.a, l.via]), [['s1034t9a', 's1034t9b', 'clave']]);
  for (const sub of ['adopt', 'successor']) {
    const viejo = T.como('s1034t9c', ['adhoc', sub, 's1034t9a']);
    assert.equal(viejo.status, 2, `${sub}: ${viejo.stderr}`);
    assert.match(viejo.stderr, /toma su camino corto sola/);
  }
});

test('SesionViva_NoLeSacanElTrabajo (@story-10.34 @ac-7 T10)', () => {
  for (const [vida, dice] of [['viva', /s1034t10a.*viva.*cerrala primero/], ['ilegible', /no pude saber si la sesión s1034t10a sigue viva/],
    // sin registro de vida ni conversación de Claude: puede ser de Codex y seguir viva
    ['sin', /s1034t10a no tiene registro ni conversación de Claude/]]) {
    const T = trabajo('s1034t10a', { vida });
    const r = T.como('s1034t10b', ['adhoc', 'get']);
    assert.equal(r.status, 1, `${vida}: ${r.stderr}`);
    assert.match(r.stderr, dice, vida);
    // dice qué sesión lo lleva y desde cuándo
    assert.ok(r.stderr.includes(`s1034t10a (desde ${T.leerCarril('s1034t10a').llevaDesde})`), `${vida}: ${r.stderr}`);
    assert.ok(fs.existsSync(T.archivo('s1034t10a')), `${vida}: el carril sigue de la vieja`);
    assert.ok(!fs.existsSync(T.archivo('s1034t10b')), vida);
  }
  // una sesión que ya lleva un carril no toma otro: ni por la cadena ni por la clave, y la toma directa se niega
  const T = trabajo('s1034t10c');
  const propio = { ...T.leerCarril('s1034t10c'), reason: 'otro arreglo de la sesión nueva' };
  fs.writeFileSync(T.archivo('s1034t10d'), JSON.stringify(propio));
  require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'resumed-sessions.js')).anotarRetomada(T.state, { de: 's1034t10c', a: 's1034t10d' });
  const r = T.como('s1034t10d', ['adhoc', 'get']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(T.leerCarril('s1034t10d').reason, 'otro arreglo de la sesión nueva', 'sigue con el suyo');
  assert.ok(fs.existsSync(T.archivo('s1034t10c')), 'el de la vieja no se toca');
  const directa = require('../lib/adhoc-take.js').tomarTrabajo({ stateDir: T.state, propio: 's1034t10d', viejo: 's1034t10c', via: 'cadena' });
  assert.equal(directa.codigo, 1);
  assert.match(directa.motivo, /ya tiene un camino corto abierto: no tomo otro/);
});

// 🔴 Falla con: una toma que fallaba a mitad dejaba la carpeta del pase a nombre de la nueva, sin decirlo
test('Toma_FallaAMitad_VuelveAtrasYLoDice (@story-10.34)', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) ? 'sin permisos de carpeta que frenen el renombre' : false }, () => {
  const T = trabajo('s1034fa');
  const toma = require('../lib/adhoc-take.js');
  const estante = path.join(T.state, 'adhoc-shelf');
  // el estante no se puede mudar: la carpeta del pase ya se mudó y tiene que volver
  fs.chmodSync(estante, 0o500);
  let r;
  try { r = toma.tomarTrabajo({ stateDir: T.state, propio: 's1034fb', viejo: 's1034fa', via: 'cadena' }); } finally { fs.chmodSync(estante, 0o755); }
  assert.equal(r.codigo, 1);
  assert.match(r.motivo, /no pude mudar el camino corto de s1034fa .*no lo tomé/);
  assert.ok(fs.existsSync(T.archivo('s1034fa')), 'el carril sigue de la vieja');
  assert.ok(!fs.existsSync(T.archivo('s1034fb')), 'la nueva no queda con uno a medias');
  assert.ok(fs.existsSync(path.join(T.state, 'adhoc', 's1034fa-pase', 'resultado.json')), 'la carpeta del pase volvió');
  assert.ok(!fs.existsSync(path.join(T.state, 'adhoc', 's1034fb-pase')));
  assert.ok(lineas(path.join(T.state, 'adhoc.log')).some((l) => l.kind === 'ADHOC_TAKE_FAILED' && l.de === 's1034fa'), 'queda anotado');
});

// 🔴 Falla con: cortada la toma S1 → S2 y relanzada S2 como S3, la que tomaba S3 nunca terminaba la de S1, y el carril de
// S1 se podía volver a tomar por la clave con la firma vieja, sin un click nuevo (pase adversarial, recorrido de la historia)
test('TomaCortadaYRelanzada_LaTerminaLaUltima_YNadieMasTomaElViejo (@story-10.34 @ac-6)', () => {
  const T = trabajo('s1034hca');
  const toma = require('../lib/adhoc-take.js');
  const R = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'resumed-sessions.js'));
  fs.writeFileSync(T.archivo('s1034hcb'), JSON.stringify({ ...T.leerCarril('s1034hca'), adoptedFrom: 's1034hca', adoptedAt: new Date().toISOString() }));
  R.anotarRetomada(T.state, { de: 's1034hca', a: 's1034hcb' });
  R.anotarRetomada(T.state, { de: 's1034hcb', a: 's1034hcc' });
  const r = toma.tomarPorLaCadena(T.state, 's1034hcc');
  assert.ok(r && r.tomado, JSON.stringify(r));
  // mientras queda el de S1, ya es de S3: nadie lo toma por la clave
  assert.ok(fs.existsSync(T.archivo('s1034hca')), 'la toma de S2 no terminó la cortada de S1: queda para la próxima lectura');
  assert.strictEqual(toma.tomadoPor(T.state, 's1034hca', T.leerCarril('s1034hca')), 's1034hcc');
  // la próxima lectura de S3 termina la toma cortada de S1
  assert.strictEqual(toma.tomarPorLaCadena(T.state, 's1034hcc'), null);
  assert.ok(!fs.existsSync(T.archivo('s1034hca')), 'el de S1 no queda para tomar con su firma vieja');
  assert.ok(fs.existsSync(path.join(T.state, 'adhoc', 's1034hcc-pase', 'resultado.json')), 'la carpeta del pase llegó a S3');
});

// 🔴 Falla con: con la toma en curso (el carril nuevo escrito y el viejo todavía sin borrar), otra lectura la daba por
// cortada y la terminaba en paralelo (pase adversarial, contratos)
test('TomaEnCurso_ConSuCandadoVivo_NoSeDaPorCortada (@story-10.34 @ac-6)', () => {
  const T = trabajo('s1034eca');
  const toma = require('../lib/adhoc-take.js');
  fs.writeFileSync(T.archivo('s1034ecb'), JSON.stringify({ ...T.leerCarril('s1034eca'), adoptedFrom: 's1034eca', adoptedAt: new Date().toISOString() }));
  fs.writeFileSync(toma.candadoDe(T.state, 's1034eca'), JSON.stringify({ pid: process.pid, hora: new Date().toISOString(), de: 's1034eca', a: 's1034ecb' }));
  assert.strictEqual(toma.terminarTomaCortada(T.state, 's1034ecb'), false);
  assert.ok(fs.existsSync(T.archivo('s1034eca')), 'la toma en curso la termina quien la empezó');
  assert.ok(fs.existsSync(path.join(T.state, 'adhoc', 's1034eca-pase')));
  // sin el candado, sí está cortada
  fs.unlinkSync(toma.candadoDe(T.state, 's1034eca'));
  assert.strictEqual(toma.terminarTomaCortada(T.state, 's1034ecb'), true);
  assert.ok(!fs.existsSync(T.archivo('s1034eca')));
});

// 🔴 Falla con: el carril que volvía a la sesión que lo abrió (S1 → S2 → S1) la sacaba de su historia, y la constancia
// del salteo del pase cambiaba de nombre (pase adversarial, orden y contratos)
test('CarrilQueVuelveAQuienLoAbrio_SiguieNombradoPorElla (@story-10.34 @ac-9)', () => {
  const T = trabajo('s1034vaa');
  const toma = require('../lib/adhoc-take.js');
  assert.strictEqual(toma.tomarTrabajo({ stateDir: T.state, propio: 's1034vab', viejo: 's1034vaa', via: 'cadena' }).codigo, 0);
  assert.strictEqual(toma.sesionQueAbrio(T.leerCarril('s1034vab'), 's1034vab'), 's1034vaa');
  const vuelta = toma.tomarTrabajo({ stateDir: T.state, propio: 's1034vaa', viejo: 's1034vab', via: 'cadena' });
  assert.strictEqual(vuelta.codigo, 0, vuelta.motivo);
  assert.strictEqual(toma.sesionQueAbrio(T.leerCarril('s1034vaa'), 's1034vaa'), 's1034vaa');
  // y con una tercera en el medio (S1 → S2 → S3 → S1), también
  assert.strictEqual(toma.tomarTrabajo({ stateDir: T.state, propio: 's1034vac', viejo: 's1034vaa', via: 'cadena' }).codigo, 0);
  assert.strictEqual(toma.tomarTrabajo({ stateDir: T.state, propio: 's1034vaa', viejo: 's1034vac', via: 'cadena' }).codigo, 0);
  assert.strictEqual(toma.sesionQueAbrio(T.leerCarril('s1034vaa'), 's1034vaa'), 's1034vaa');
});

// 🔴 Falla con: adhoc get contaba como dos caminos cortos el de una sesión viva y el de una terminada, y no tomaba
// ninguno; adhoc set, con la misma copia, decía que había uno para tomar (pase adversarial, falsos positivos)
test('DosCarrilesUnoVivo_GetTomaElQueSePuede_ComoSet (@story-10.34 @ac-7)', () => {
  const T = trabajo('s1034dva');
  fs.writeFileSync(T.archivo('s1034dvb'), JSON.stringify({ ...T.leerCarril('s1034dva'), reason: 'el de la sesión viva', declaredAt: new Date().toISOString() }));
  fs.writeFileSync(path.join(T.home, '.claude', 'sessions', '2.json'), JSON.stringify({ sessionId: 's1034dvb', pid: process.pid }));
  const r = T.como('s1034dvc', ['adhoc', 'get']);
  assert.equal(r.status, 0, r.stderr);
  assert.strictEqual(T.leerCarril('s1034dvc').adoptedFrom, 's1034dva', 'toma el de la sesión terminada');
  assert.ok(fs.existsSync(T.archivo('s1034dvb')), 'el de la viva sigue suyo');
  // el que dejó se dice, en la salida y en el registro
  assert.match(r.stderr, /quedan otros caminos cortos, que no tomé: s1034dvb.*viva/);
  assert.ok(fs.readFileSync(path.join(T.state, 'adhoc.log'), 'utf8').includes('ADHOC_TAKE_LEFT'));
  // con dos que se pueden tomar (dos sesiones terminadas en el mismo trabajo), no toma ninguno y lo dice
  const D = trabajo('s1034dtA');
  fs.writeFileSync(D.archivo('s1034dtB'), JSON.stringify({ ...D.leerCarril('s1034dtA'), reason: 'el otro de la sesión terminada', declaredAt: new Date().toISOString() }));
  fs.writeFileSync(path.join(D.home, '.claude', 'sessions', '2.json'), JSON.stringify({ sessionId: 's1034dtB', pid: MUERTO }));
  const dos = D.como('s1034dtC', ['adhoc', 'get']);
  assert.equal(dos.status, 1, dos.stderr);
  assert.match(dos.stderr, /más de un camino corto, de s1034dt[AB].* y de s1034dt[AB].*no tomo ninguno/);
  assert.ok(!fs.existsSync(D.archivo('s1034dtC')));
});

// 🔴 Falla con: la toma cortada que no se podía terminar quedaba a medias sin que nadie lo supiera
test('TomaCortada_NoSePuedeTerminar_LoDice (@story-10.34)', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) ? 'sin permisos de carpeta que frenen el renombre' : false }, () => {
  const T = trabajo('s1034tca');
  const toma = require('../lib/adhoc-take.js');
  // la toma se cortó después de escribir el carril nuevo y antes de mudar el estante
  fs.writeFileSync(T.archivo('s1034tcb'), JSON.stringify({ ...T.leerCarril('s1034tca'), adoptedFrom: 's1034tca', adoptedAt: new Date().toISOString() }));
  const estante = path.join(T.state, 'adhoc-shelf');
  fs.chmodSync(estante, 0o500);
  let r;
  try { r = toma.tomarPorLaCadena(T.state, 's1034tcb'); } finally { fs.chmodSync(estante, 0o755); }
  assert.match(String(r && r.motivo), /no pude terminar de tomar el camino corto de s1034tca .*sigue a medias, y nadie más lo toma/);
  assert.ok(fs.existsSync(T.archivo('s1034tca')), 'el viejo sigue, nadie lo pierde');
  assert.ok(lineas(path.join(T.state, 'adhoc.log')).some((l) => l.kind === 'ADHOC_TAKE_DONE' && l.ok === false && l.de === 's1034tca'));
  // con el estante libre, la próxima lectura la termina
  assert.strictEqual(toma.tomarPorLaCadena(T.state, 's1034tcb'), null);
  assert.ok(!fs.existsSync(T.archivo('s1034tca')));
});

// 🔴 Falla con: un candado de una toma muerta trababa para siempre el carril
test('Toma_CandadoVencido_SeReemplaza (@story-10.34)', () => {
  const T = trabajo('s1034ca');
  const toma = require('../lib/adhoc-take.js');
  const candado = toma.candadoDe(T.state, 's1034ca');
  // uno vivo (este proceso, recién) frena la toma y lo dice
  fs.writeFileSync(candado, JSON.stringify({ pid: process.pid, hora: new Date().toISOString(), de: 's1034ca', a: 'otra' }));
  const frenada = toma.tomarTrabajo({ stateDir: T.state, propio: 's1034cb', viejo: 's1034ca', via: 'cadena' });
  assert.deepEqual([frenada.codigo, frenada.enCurso], [1, true]);
  assert.match(frenada.motivo, /otra toma del camino corto de s1034ca está en curso \(hacia otra\)/);
  // uno de una toma vieja (fuera de hora) se reemplaza y la toma sigue
  fs.writeFileSync(candado, JSON.stringify({ pid: process.pid, hora: new Date(Date.now() - toma.CANDADO_VENCE_MS - 1000).toISOString(), de: 's1034ca', a: 'otra' }));
  const r = toma.tomarTrabajo({ stateDir: T.state, propio: 's1034cb', viejo: 's1034ca', via: 'cadena' });
  assert.equal(r.codigo, 0, r.motivo);
  assert.ok(fs.existsSync(T.archivo('s1034cb')));
  assert.ok(!fs.existsSync(candado), 'el candado se suelta al terminar');
});

// 🔴 Falla con: `adhoc get` elegía el único carril tomable por la clave y, si la toma fallaba después (el estante del
// viejo no se podía mudar), callaba la falla o no decía quién lo lleva ni por qué, o dejaba a la sesión con un carril a
// medias y al viejo sin su pase (T-1921)
test('AdhocGet_TomaPorLaClaveFallaDespuesDeElegir_DiceQuienYPorQue_YNoMueveNada (@story-10.34 T-1921)', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) ? 'sin permisos de carpeta que frenen el renombre' : false }, () => {
  const T = trabajo('s1034fga');
  const antes = fs.readFileSync(T.archivo('s1034fga'), 'utf8');
  const { llevaDesde } = JSON.parse(antes);
  const estante = path.join(T.state, 'adhoc-shelf');
  // el único candidato se elige (sesión terminada, vigente, con la clave de esta copia) y la mudanza del estante falla
  fs.chmodSync(estante, 0o500);
  let r;
  try { r = T.como('s1034fgb', ['adhoc', 'get']); } finally { fs.chmodSync(estante, 0o755); }
  assert.equal(r.status, 1, r.stderr + r.stdout);
  // nombra quién lo lleva (y desde cuándo) y el motivo de la falla de la toma
  assert.ok(r.stderr.includes(`adhoc: no tomé el camino corto: el camino corto de tu trabajo lo lleva s1034fga (desde ${llevaDesde}): no pude mudar el camino corto de s1034fga`), r.stderr);
  assert.match(r.stderr, /no lo tomé/);
  assert.doesNotMatch(r.stderr, /esta sesión tomó el camino corto/);
  // el carril viejo queda donde estaba, igual, con su pase y su estante
  assert.equal(fs.readFileSync(T.archivo('s1034fga'), 'utf8'), antes, 'el carril viejo no se movió ni se borró');
  assert.ok(fs.existsSync(path.join(T.state, 'adhoc', 's1034fga-pase', 'resultado.json')), 'su pase volvió');
  assert.ok(fs.existsSync(path.join(estante, 's1034fga.json')), 'su estante sigue');
  // la sesión propia no queda con carril
  assert.ok(!fs.existsSync(T.archivo('s1034fgb')), 'la nueva no queda con uno a medias');
  assert.deepEqual(io.carrilesQueLleva(T.state, 's1034fgb').carriles, []);
  assert.ok(!fs.existsSync(path.join(T.state, 'adhoc', 's1034fgb-pase')));
  assert.equal(r.stdout.trim(), 'null');
  assert.ok(lineas(path.join(T.state, 'adhoc.log')).some((l) => l.kind === 'ADHOC_TAKE_FAILED' && l.de === 's1034fga' && l.via === 'clave'), 'queda anotado');
});

// 🔴 Falla con: con el segundo carril de la sesión roto, `adhoc get` daba el primero como si fuera el único y no decía
// nada, mientras el portón frenaba lo de la otra copia nombrando el ilegible (Fable, B4)
test('AdhocGet_SegundoCarrilIlegible_LoDice (@story-10.34)', () => {
  const T = trabajo('s1034ilg', { vida: 'viva' });
  const roto = io.archivoDelCarril(T.state, `s1034ilg${io.SEPARADOR_DE_COPIA}abcdef123456`);
  fs.mkdirSync(path.dirname(roto), { recursive: true });
  fs.writeFileSync(roto, '{roto');
  const r = T.como('s1034ilg', ['adhoc', 'get']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(JSON.parse(r.stdout).reason, T.leerCarril('s1034ilg').reason, 'el sano se sigue dando');
  assert.ok(r.stderr.includes('no pude leer el camino corto') && r.stderr.includes(roto), r.stderr);
  fs.rmSync(roto);
  const sano = T.como('s1034ilg', ['adhoc', 'get']);
  assert.doesNotMatch(sano.stderr, /no pude leer el camino corto/, 'sin el roto, no avisa');
});

// 🔴 Falla con: un carril del formato de antes, sin clave, no lo encontraba nadie por el trabajo
test('CarrilViejoSinClave_LaRecibeAlTomarlo (@story-10.34 @ac-12 T15)', () => {
  const T = trabajo('s1034t15a', { conClave: false });
  assert.ok(io.readAdhoc(T.state, 's1034t15a'), 'la vieja lo seguía leyendo como hoy');
  const r = T.como('s1034t15b', ['adhoc', 'get']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(T.leerCarril('s1034t15b').trabajo.clave, T.t.clave);
  assert.ok(lineas(path.join(T.state, 'adhoc.log')).some((l) => l.kind === 'ADHOC_MIGRATE' && l.clave === T.t.clave));
  // otro, con su carpeta borrada: no se toma por la carpeta, y lo nombra el aviso de huérfanos
  const B = trabajo('s1034t15c', { conClave: false });
  fs.rmSync(B.dir, { recursive: true, force: true });
  const otra = B.como('s1034t15d', ['adhoc', 'get'], { cwd: B.home });
  assert.equal(otra.status, 1, otra.stderr);
  assert.ok(fs.existsSync(B.archivo('s1034t15c')));
  const aviso = finished.machine({ home: B.home, stateDir: B.state, markerJs: 'marker.js' }).lines.join('\n');
  assert.match(aviso, /s1034t15.*su copia .* ya no está/);
  assert.match(aviso, /adhoc clear-orphan s1034t15c/);
});

test('RamaRenombrada_TrabajoHuerfanoNombrado (@story-10.34 @ac-18 T21)', () => {
  const T = trabajo('s1034t21a');
  git(T.dir, 'branch', '-m', 'feat/x', 'feat/y');
  const r = T.como('s1034t21b', ['adhoc', 'get']);
  assert.equal(r.status, 1, r.stderr);
  assert.ok(fs.existsSync(T.archivo('s1034t21a')), 'no lo toma por la clave nueva');
  const aviso = finished.machine({ home: T.home, stateDir: T.state, markerJs: 'marker.js' }).lines.join('\n');
  assert.match(aviso, /su rama feat\/x ya no está/);
  assert.match(aviso, /adhoc clear-orphan s1034t21a/);
  // y clear-orphan lo cierra, como hoy, con el carril viejo de horas
  const c = T.leerCarril('s1034t21a');
  const viejo = new Date(Date.now() - 30 * 3600 * 1000).toISOString();
  fs.writeFileSync(T.archivo('s1034t21a'), JSON.stringify({ ...c, lastTouch: viejo, declaredAt: viejo }));
  const cierre = T.como('s1034t21b', ['adhoc', 'clear-orphan', 's1034t21a']);
  assert.equal(cierre.status, 0, cierre.stderr + cierre.stdout);
  assert.ok(!fs.existsSync(T.archivo('s1034t21a')));
});

// 🔴 Falla con: relaunch dejaba a la vieja con su registro de vida y la retomada no podía tomar nada: «está viva»
test('Relaunch_ViejaAunFiguraViva_LaRetomadaToma (@story-10.34 @ac-6 @ac-7 T24)', () => {
  const T = trabajo('s1034t24a', { vida: 'viva' });
  assert.ok(retomadas.anotarRetomada(T.state, { de: 's1034t24a', a: 's1034t24b', por: 'coord' }).ok);
  const r = T.como('s1034t24b', ['adhoc', 'get'], { cwd: T.home });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(T.leerCarril('s1034t24b').adoptedFrom, 's1034t24a');
  assert.ok(lineas(path.join(T.state, 'adhoc.log')).some((l) => l.kind === 'ADHOC_TAKE' && l.via === 'cadena'));
});

test('RetomadaEnCadena_TomaSuCarril (@story-10.34 @ac-6 T29)', () => {
  const otra = tmp('tycon-adhoc-otra-copia-');
  const T = trabajo('s1034t29a', { vida: 'viva', cwd: otra });
  retomadas.anotarRetomada(T.state, { de: 's1034t29a', a: 's1034t29b' });
  retomadas.anotarRetomada(T.state, { de: 's1034t29b', a: 's1034t29c' });
  // un gancho de S2, que no es la última de la cadena, no lo toma
  assert.equal(io.readAdhoc(T.state, 's1034t29b', { tomar: true }), null);
  assert.ok(fs.existsSync(T.archivo('s1034t29a')));
  // el de S3 lo toma, desde el portón, sin git
  const c = io.readAdhoc(T.state, 's1034t29c', { tomar: true });
  assert.ok(c && c.adoptedFrom === 's1034t29a', JSON.stringify(c));
  assert.ok(!fs.existsSync(T.archivo('s1034t29a')));
  // una retomada sin renglón, con la vieja cerrada: sólo desde la copia del trabajo, por la clave
  const U = trabajo('s1034t29d');
  const desdeOtra = U.como('s1034t29e', ['adhoc', 'get'], { cwd: U.home });
  assert.equal(desdeOtra.status, 1, desdeOtra.stderr);
  assert.ok(fs.existsSync(U.archivo('s1034t29d')));
  const desdeLaCopia = U.como('s1034t29e', ['adhoc', 'get']);
  assert.equal(desdeLaCopia.status, 0, desdeLaCopia.stderr);
  assert.equal(U.leerCarril('s1034t29e').adoptedFrom, 's1034t29d');
});

test('TomaCortadaAMitad_LaTerminaLaRetomada_YNadieMasTomaElViejo (@story-10.34 @ac-6 T30)', async () => {
  const T = trabajo('s1034t30a');
  // la toma de S1 a S2 se cortó después de escribir el carril nuevo y antes de borrar el viejo
  const c = T.leerCarril('s1034t30a');
  fs.writeFileSync(T.archivo('s1034t30b'), JSON.stringify({ ...c, adoptedFrom: 's1034t30a', adoptedAt: new Date().toISOString() }));
  const tercera = T.como('s1034t30c', ['adhoc', 'get']);
  assert.equal(tercera.status, 1, tercera.stderr);
  assert.ok(!fs.existsSync(T.archivo('s1034t30c')), 'la tercera no toma el viejo');
  // la próxima lectura de S2 termina la mudanza
  assert.ok(io.readAdhoc(T.state, 's1034t30b', { tomar: true }));
  assert.ok(!fs.existsSync(T.archivo('s1034t30a')));
  assert.ok(fs.existsSync(path.join(T.state, 'adhoc', 's1034t30b-pase', 'resultado.json')));
  assert.ok(lineas(path.join(T.state, 'adhoc.log')).some((l) => l.kind === 'ADHOC_TAKE_DONE' && l.ok === true));
  // dos tomas a la vez del mismo carril: una gana y la otra no escribe nada
  const U = trabajo('s1034t30d');
  const codigo = (a) => `const t=require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'adhoc-take.js'))});`
    + `const r=t.tomarTrabajo({stateDir:${JSON.stringify(U.state)},propio:${JSON.stringify(a)},viejo:'s1034t30d',via:'cadena'});process.exit(r.codigo)`;
  const correr = (a) => new Promise((ok) => {
    const p = require('child_process').spawn(process.execPath, ['-e', codigo(a)], { stdio: 'ignore' });
    p.on('exit', (cod) => ok(cod));
  });
  const salidas = await Promise.all([correr('s1034t30e'), correr('s1034t30f')]);
  const escritos = ['s1034t30e', 's1034t30f'].filter((s) => fs.existsSync(U.archivo(s)));
  assert.equal(escritos.length, 1, `una sola toma: ${salidas} · ${escritos}`);
  assert.deepEqual([...salidas].sort(), [0, 1]);
  assert.ok(!fs.existsSync(U.archivo('s1034t30d')));
  // un candado vivo de otra toma: no escribe nada
  const V = trabajo('s1034t30g');
  fs.writeFileSync(toma.candadoDe(V.state, 's1034t30g'), JSON.stringify({ pid: process.pid, hora: new Date().toISOString(), de: 's1034t30g', a: 'otra' }));
  const r = toma.tomarTrabajo({ stateDir: V.state, propio: 's1034t30h', viejo: 's1034t30g', via: 'cadena' });
  assert.equal(r.codigo, 1);
  assert.ok(r.enCurso, JSON.stringify(r));
  assert.ok(!fs.existsSync(V.archivo('s1034t30h')));
});

// ── @story-10.34 B4: dos trabajos por sesión, uno por copia ─────────────────────────────────────────────────────────

/**
 * Un repo `R` con dos copias en ramas propias (`R--wt-a` en `feat/a`, `R--wt-b` en `feat/b`), cada una con `src/a.js`,
 * y una casa de juguete. `abrir(sid, cwd, pedido, args)` corre `marker.js adhoc set` con la ventana de permiso dada;
 * `marker(sid, args, cwd)`, cualquier otro comando, sin ventana.
 */
function dosCopias() {
  const base = tmp('tycon-adhoc-dos-copias-');
  const home = path.join(base, 'home');
  const state = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const repo = path.join(base, 'R');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '--template=', '-b', 'main');
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'module.exports = 1;\n');
  git(repo, 'add', '.');
  git(repo, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'base');
  const a = path.join(base, 'R--wt-a');
  const b = path.join(base, 'R--wt-b');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/a', a);
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/b', b);
  const envDe = (sid, extra = {}) => {
    const e = { ...process.env, ...ENV_GIT, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, ...extra };
    for (const k of Object.keys(e)) if (/^TYCON_(?!PACKS_DEFAULT)|^CODEX_SESSION_ID$|^NODE_OPTIONS$/.test(k) && !(k in extra)) delete e[k];
    return e;
  };
  const abrir = (sid, cwd, pedido, args = []) => spawnSync(process.execPath, [MARKER, 'adhoc', 'set', JSON.stringify(pedido), ...args],
    { cwd, encoding: 'utf8', input: '', timeout: 60000, env: conVentana(envDe(sid)) });
  const marker = (sid, args, cwd) => spawnSync(process.execPath, [MARKER, ...args], { cwd, encoding: 'utf8', input: '', timeout: 60000, env: envDe(sid) });
  // otro guion del arnés con la misma casa y la misma sesión
  const nodo = (sid, args, cwd) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8', input: '', timeout: 60000, env: envDe(sid) });
  const gancho = (script, sid, evento, cwd) => spawnSync(process.execPath, [path.join(__dirname, '..', script)], {
    cwd, encoding: 'utf8', timeout: 60000, env: envDe(sid), input: JSON.stringify({ session_id: sid, cwd, ...evento }),
  });
  const primero = (sid) => path.join(state, 'adhoc', `${sid}.json`);
  const leer = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
  return { base, home, state, repo, a, b, abrir, marker, nodo, gancho, primero, leer };
}

/** El almacén exporta el lector del carril: sin él, la prueba dice qué falta en vez de tropezar con un `undefined`. */
function exigeElAlmacen(...nombres) {
  const faltan = nombres.filter((n) => typeof io[n] !== 'function');
  assert.deepStrictEqual(faltan, [], `el almacén (story-gate-io.js) no exporta: ${faltan.join(', ')}`);
}

// 🔴 Falla con: una sesión que abría un camino corto en otra copia del repo reemplazaba el primero; el segundo heredaba
// la respuesta de datos y el tope del primero, y lo que se editaba en una copia sumaba al carril de la otra
test('DosCopias_DosTrabajos_NoSeMezclan (@story-10.34 @ac-13 T16)', { skip: process.platform === 'win32' ? 'la carpeta sin repo y los permisos de juguete son de un sistema POSIX' : false }, () => {
  const D = dosCopias();
  const S = 's1034t16a';
  const enA = path.join(D.a, 'src', 'a.js');
  const enB = path.join(D.b, 'src', 'a.js');
  try {
    // A: su lista, su tope y su respuesta de datos
    const abreA = D.abrir(S, D.a, { reason: 'arreglo del botón en la copia A', datos: 'sin-cambio', maxFiles: 2, allowedFiles: ['src/a.js'] });
    assert.equal(abreA.status, 0, abreA.stderr + abreA.stdout);
    // B no hereda la respuesta de datos de A: sin ella no abre, y A queda como estaba
    const sinDatos = D.abrir(S, D.b, { reason: 'arreglo del combo en la copia B', maxFiles: 4, allowedFiles: ['src/a.js'] });
    assert.equal(sinDatos.status, 2, `abrir B no hereda los datos de A: ${sinDatos.stderr}${sinDatos.stdout}`);
    assert.match(sinDatos.stderr, /falta "datos"/);
    assert.equal(D.leer(D.primero(S)).reason, 'arreglo del botón en la copia A', 'A sigue siendo A');
    const abreB = D.abrir(S, D.b, { reason: 'arreglo del combo en la copia B', datos: 'sin-cambio', maxFiles: 4, allowedFiles: ['src/a.js'] });
    assert.equal(abreB.status, 0, abreB.stderr + abreB.stdout);

    // dos carriles: el primero en adhoc/<S>.json, el segundo en adhoc/trabajos/<S>/<copia-b>.json
    const A = D.leer(D.primero(S));
    assert.equal(A.reason, 'arreglo del botón en la copia A', 'abrir B no reemplaza A');
    assert.deepEqual([A.maxFiles, A.datos, A.allowedFiles], [2, 'sin-cambio', [enA]]);
    exigeElAlmacen('carrilesQueLleva', 'carrilDeLaCopia', 'archivoDelCarril');
    const lleva = io.carrilesQueLleva(D.state, S);
    assert.equal(lleva.carriles.length, 2, JSON.stringify(lleva));
    const deB = lleva.carriles.find((c) => c.numero !== S);
    const h = /^s1034t16a~([\w-]{12})$/.exec(deB.numero);
    assert.ok(h, `el número del segundo es <sesión>~<copia>: ${deB.numero}`);
    assert.equal(deB.archivo, path.join(D.state, 'adhoc', 'trabajos', S, `${h[1]}.json`));
    assert.equal(io.carrilDeLaCopia(D.state, S, D.b).numero, deB.numero);
    const B = D.leer(deB.archivo);
    assert.deepEqual([B.reason, B.maxFiles, B.datos, B.allowedFiles], ['arreglo del combo en la copia B', 4, 'sin-cambio', [enB]]);

    // parada en la copia A, una edición de la copia B suma al tope de B y no al de A
    fs.writeFileSync(enB, 'module.exports = 2;\n');
    const edita = D.gancho('on-edit.js', S, { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: enB } }, D.a);
    assert.equal(edita.status, 0, edita.stderr);
    assert.ok((D.leer(deB.archivo).files || []).includes(enB), 'suma a B');
    assert.ok(!(D.leer(D.primero(S)).files || []).includes(enB), 'no suma a A');

    // un archivo de ninguna de las dos copias (el checkout principal de R): lo frena la lista de cualquiera (la de B,
    // delegado, frena aunque el portón del repo esté apagado)
    fs.writeFileSync(deB.archivo, JSON.stringify({ ...D.leer(deB.archivo), via: 'delegacion' }));
    const porton = D.gancho('on-story-gate.js', S, { tool_name: 'Edit', tool_input: { file_path: path.join(D.repo, 'src', 'a.js') } }, D.a);
    assert.equal(porton.status, 2, `un archivo de ninguna copia lo frena la lista de cualquiera: ${porton.stderr}${porton.stdout}`);

    // sin carpeta, con dos carriles, el carril de la sesión no se adivina
    assert.equal(io.readAdhoc(D.state, S), null);

    // adhoc clear --repo <B> cierra sólo B, aunque se corra desde A
    const cierra = D.marker(S, ['adhoc', 'clear', '--repo', D.b], D.a);
    assert.equal(cierra.status, 0, cierra.stderr + cierra.stdout);
    assert.ok(!fs.existsSync(deB.archivo), 'B cerrado');
    assert.equal(D.leer(D.primero(S)).reason, 'arreglo del botón en la copia A', 'A sigue abierto');

    // abrir otro cuya lista pisa la copia de A se niega, y A queda como estaba: desde la carpeta de arriba (que no es un
    // repo), una lista con un archivo de A tiene por copias esa carpeta y A
    const antesA = fs.readFileSync(D.primero(S), 'utf8');
    const pisa = D.abrir(S, D.base, { reason: 'arreglo de las dos copias a la vez', datos: 'sin-cambio', allowedFiles: ['R--wt-a/src/a.js'] });
    assert.notEqual(pisa.status, 0, pisa.stderr + pisa.stdout);
    assert.match(pisa.stderr, /R--wt-a/, 'dice qué copia pisa');
    assert.equal(fs.readFileSync(D.primero(S), 'utf8'), antesA);
    assert.deepEqual(io.carrilesQueLleva(D.state, S).carriles.map((c) => c.numero), [S]);

    // un carril sin repo va a la par de uno con repo
    const sinRepo = path.join(D.base, 'sin-repo');
    fs.mkdirSync(sinRepo);
    fs.writeFileSync(path.join(sinRepo, 'notas.txt'), 'x\n');
    const abreSinRepo = D.abrir(S, sinRepo, { reason: 'arreglo de las notas sueltas', datos: 'sin-cambio', allowedFiles: ['notas.txt'] });
    assert.equal(abreSinRepo.status, 0, abreSinRepo.stderr + abreSinRepo.stdout);
    const dos = io.carrilesQueLleva(D.state, S).carriles;
    assert.equal(dos.length, 2, JSON.stringify(dos));
    const deSinRepo = dos.find((c) => c.numero !== S);
    assert.equal(D.leer(deSinRepo.archivo).reason, 'arreglo de las notas sueltas');
    assert.equal(D.leer(D.primero(S)).reason, 'arreglo del botón en la copia A');

    // S2, retomada de S, toma los dos; el estante y la carpeta del pase de cada uno van con su carril
    const copia = deSinRepo.numero.slice(`${S}~`.length);
    // el estante sale del número con el mismo nombre que le da adhoc-base.js (que cambia el `~` por `_`)
    const shelf = (n) => require(path.join(__dirname, '..', 'lib', 'adhoc-base.js')).estanteDe(D.state, n);
    const pase = (n) => path.join(D.state, 'adhoc', `${n}-pase`);
    fs.mkdirSync(path.join(D.state, 'adhoc-shelf'), { recursive: true });
    fs.writeFileSync(shelf(S), '[{"marca":"A"}]');
    fs.writeFileSync(shelf(deSinRepo.numero), '[{"marca":"sin-repo"}]');
    for (const [n, marca] of [[S, 'A'], [deSinRepo.numero, 'sin-repo']]) {
      fs.mkdirSync(pase(n));
      fs.writeFileSync(path.join(pase(n), 'resultado.json'), JSON.stringify({ marca }));
    }
    const S2 = 's1034t16b';
    assert.ok(retomadas.anotarRetomada(D.state, { de: S, a: S2 }).ok);
    const get = D.marker(S2, ['adhoc', 'get'], D.a);
    assert.equal(get.status, 0, get.stderr + get.stdout);
    assert.deepEqual(io.carrilesQueLleva(D.state, S).carriles, [], 'S ya no lleva nada');
    const deS2 = io.carrilesQueLleva(D.state, S2).carriles;
    assert.deepEqual(deS2.map((c) => c.numero).sort(), [S2, `${S2}~${copia}`].sort());
    assert.equal(D.leer(D.primero(S2)).reason, 'arreglo del botón en la copia A');
    assert.equal(D.leer(io.archivoDelCarril(D.state, `${S2}~${copia}`)).reason, 'arreglo de las notas sueltas');
    assert.equal(fs.readFileSync(shelf(S2), 'utf8'), '[{"marca":"A"}]');
    assert.equal(fs.readFileSync(shelf(`${S2}~${copia}`), 'utf8'), '[{"marca":"sin-repo"}]', 'el estante del segundo va con su carril');
    assert.equal(D.leer(path.join(pase(S2), 'resultado.json')).marca, 'A');
    assert.equal(D.leer(path.join(pase(`${S2}~${copia}`), 'resultado.json')).marca, 'sin-repo');
    assert.ok(!fs.existsSync(shelf(S)) && !fs.existsSync(shelf(deSinRepo.numero)));
  } finally { fs.rmSync(D.base, { recursive: true, force: true }); }
});

// 🔴 Falla con: un carril que no se podía leer (JSON roto, o la carpeta de carriles sin permiso) contaba como «no hay»,
// y la búsqueda por la clave tomaba otro a ciegas: el ilegible podía ser de este mismo trabajo (T-1730)
test('CarrilesIlegibles_NoSeTomaPorLaClave_YLoDice (@story-10.34 @ac-6 T31 T-1730)', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) ? 'sin permisos de carpeta que frenen la lectura' : false }, () => {
  const casos = [
    ['un carril que no es JSON en adhoc/', (state) => {
      const f = path.join(state, 'adhoc', 's1034t31x.json');
      fs.writeFileSync(f, 'esto no es json');
      return f;
    }],
    ['un carril que no es JSON en trabajos/', (state) => {
      const f = path.join(state, 'adhoc', 'trabajos', 's1034t31y', 'abcdefabcdef.json');
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, '{ roto');
      return f;
    }],
    ['trabajos/ sin permiso de lectura', (state) => {
      const d = path.join(state, 'adhoc', 'trabajos');
      fs.mkdirSync(d, { recursive: true });
      fs.chmodSync(d, 0o000);
      return d;
    }],
    // 🔴 Falla con: la carpeta de una sesión en trabajos/ que no se podía mirar se salteaba en silencio (revisión de la B4)
    ['trabajos/ se lista pero la carpeta de una sesión no se puede mirar', (state) => {
      const d = path.join(state, 'adhoc', 'trabajos');
      fs.mkdirSync(path.join(d, 's1034t31z'), { recursive: true });
      fs.chmodSync(d, 0o444);
      return path.join(d, 's1034t31z');
    }],
  ];
  for (const [caso, romper] of casos) {
    const T = trabajo('s1034t31a');
    const ruta = romper(T.state);
    let r;
    try { r = T.como('s1034t31b', ['adhoc', 'get']); } finally { try { fs.chmodSync(path.join(T.state, 'adhoc', 'trabajos'), 0o755); } catch (_) { /* no estaba */ } }
    assert.notEqual(r.status, 0, `${caso}: ${r.stderr}${r.stdout}`);
    assert.ok(fs.existsSync(T.archivo('s1034t31a')), `${caso}: el carril de la vieja no se toma`);
    assert.ok(!fs.existsSync(T.archivo('s1034t31b')), `${caso}: la nueva no queda con ninguno`);
    assert.ok(r.stderr.includes(ruta), `${caso}: dice la ruta: ${r.stderr}`);
    assert.ok(lineas(path.join(T.state, 'adhoc.log')).some((l) => l.kind === 'ADHOC_TAKE_REFUSED' && String(l.motivo).includes(ruta)), `${caso}: deja ADHOC_TAKE_REFUSED con la ruta`);
  }
});

/** Escribe un carril de la sesión `S` en `trabajos/<S>/<nombre>.json`, legible (un objeto) o roto (un texto). */
function carrilEnTrabajos(D, S, nombre, contenido) {
  const f = path.join(D.state, 'adhoc', 'trabajos', S, `${nombre}.json`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, typeof contenido === 'string' ? contenido : JSON.stringify(contenido));
  return f;
}
const SIN_WINDOWS = { skip: process.platform === 'win32' ? 'las copias de juguete son de un sistema POSIX' : false };

// 🔴 Falla con: tras una vuelta atrás (el primero y uno de trabajos/ de la misma copia), `adhoc clear` borraba el primero
// y después buscaba los sobrantes sin él: no encontraba ninguno, y el de trabajos/ quedaba como carril de la sesión con
// su firma y su lista viejas (revisión de la B4)
test('AdhocClear_PrimeroYSobranteDeLaMismaCopia_LaSesionQuedaSinCarril (@story-10.34)', SIN_WINDOWS, () => {
  const D = dosCopias();
  const S = 's1034sob';
  const enA = path.join(D.a, 'src', 'a.js');
  try {
    const ts = new Date().toISOString();
    const carril = (reason) => ({ reason, maxFiles: 3, files: [], allowedFiles: [enA], cwd: D.a, declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio' });
    fs.writeFileSync(D.primero(S), JSON.stringify(carril('el de ahora en la copia A')));
    const sobrante = carrilEnTrabajos(D, S, 'aaaaaaaaaaaa', carril('el de antes en la copia A'));
    const r = D.marker(S, ['adhoc', 'clear'], D.a);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(!fs.existsSync(D.primero(S)), 'el primero se cierra');
    assert.ok(!fs.existsSync(sobrante), 'el sobrante de la misma copia también');
    assert.deepEqual(io.carrilesQueLleva(D.state, S, { todos: true }).carriles, [], 'la sesión queda sin carril');
    assert.ok(lineas(path.join(D.state, 'adhoc.log')).some((l) => l.kind === 'ADHOC_LEFTOVER_CLEARED'), 'el borrado del sobrante queda anotado');
  } finally { fs.rmSync(D.base, { recursive: true, force: true }); }
});

// 🔴 Falla con: un segundo carril que no se leía contaba como «no hay»: con un solo carril legible, la edición en la copia
// del ilegible se medía y se contaba con el legible (revisión de la B4)
test('CarrilIlegible_EdicionEnSuCopia_FrenaYLoNombra_YNoSumaAlOtro (@story-10.34)', SIN_WINDOWS, () => {
  const D = dosCopias();
  const S = 's1034ile';
  const enA = path.join(D.a, 'src', 'a.js');
  const enB = path.join(D.b, 'src', 'a.js');
  try {
    const abreA = D.abrir(S, D.a, { reason: 'arreglo del botón en la copia A', datos: 'sin-cambio', maxFiles: 3, allowedFiles: ['src/a.js'] });
    assert.equal(abreA.status, 0, abreA.stderr + abreA.stdout);
    const roto = carrilEnTrabajos(D, S, 'bbbbbbbbbbbb', '{ roto');
    // el lector: en la copia de A, A; en otra, un problema que nombra el ilegible
    assert.equal(io.carrilDeLaSesion(D.state, S, { archivo: enA }).numero, S);
    const deB = io.carrilDeLaSesion(D.state, S, { archivo: enB });
    assert.ok(deB && deB.problema && deB.problema.includes(roto), JSON.stringify(deB));
    // el portón frena la edición de la copia de B y nombra el ilegible
    const porton = D.gancho('on-story-gate.js', S, { tool_name: 'Edit', tool_input: { file_path: enB } }, D.b);
    assert.equal(porton.status, 2, porton.stderr + porton.stdout);
    assert.ok(`${porton.stderr}${porton.stdout}`.includes(roto), `nombra el ilegible: ${porton.stderr}${porton.stdout}`);
    // una edición en la copia de B no suma al tope de A
    fs.writeFileSync(enB, 'module.exports = 2;\n');
    const edita = D.gancho('on-edit.js', S, { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: enB } }, D.b);
    assert.equal(edita.status, 0, edita.stderr);
    assert.ok(!(D.leer(D.primero(S)).files || []).includes(enB), 'no suma a A');
  } finally { fs.rmSync(D.base, { recursive: true, force: true }); }
});

// 🔴 Falla con: con sólo un segundo carril que no se leía, `adhoc clear` decía que cerró y no cerraba nada: la sesión
// quedaba trabada con el ilegible (revisión de la B4)
test('AdhocClear_SoloUnSegundoCarrilIlegible_LoBorraYLoDice (@story-10.34)', SIN_WINDOWS, () => {
  const D = dosCopias();
  const S = 's1034cil';
  try {
    // sin primero: el único es el roto de trabajos/
    const roto = carrilEnTrabajos(D, S, 'bbbbbbbbbbbb', 'esto no es json');
    const r = D.marker(S, ['adhoc', 'clear'], D.b);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(!fs.existsSync(roto), 'el ilegible se borra');
    assert.ok(r.stderr.includes(roto), `lo dice: ${r.stderr}`);
    assert.deepEqual(io.carrilesQueLleva(D.state, S, { todos: true }), { carriles: [], ilegibles: [] });
    // con el primero legible en A: desde la copia de B se borra el ilegible y A sigue abierto
    const S2 = 's1034cil2';
    const ts = new Date().toISOString();
    fs.writeFileSync(D.primero(S2), JSON.stringify({ reason: 'arreglo del botón en la copia A', maxFiles: 3, files: [], allowedFiles: [path.join(D.a, 'src', 'a.js')], cwd: D.a, declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio' }));
    const roto2 = carrilEnTrabajos(D, S2, 'bbbbbbbbbbbb', '{ roto');
    const r2 = D.marker(S2, ['adhoc', 'clear'], D.b);
    assert.equal(r2.status, 0, r2.stderr + r2.stdout);
    assert.ok(!fs.existsSync(roto2), 'el ilegible se borra');
    assert.ok(r2.stderr.includes(roto2), `lo dice: ${r2.stderr}`);
    assert.equal(D.leer(D.primero(S2)).reason, 'arreglo del botón en la copia A', 'A sigue abierto');
  } finally { fs.rmSync(D.base, { recursive: true, force: true }); }
});

// 🔴 Falla con: con el primero ilegible, `adhoc clear` desde la copia de ése tomaba al único legible como «el carril» sin
// mirar la carpeta, y cerraba el camino corto sano de la otra copia (revisión de la B4, vuelta 2)
test('AdhocClear_PrimeroIlegibleDesdeSuCopia_LoBorraYDejaElDeLaOtra (@story-10.34)', SIN_WINDOWS, () => {
  const D = dosCopias();
  const S = 's1034pil';
  try {
    fs.writeFileSync(D.primero(S), '{ roto');
    const ts = new Date().toISOString();
    const deB = carrilEnTrabajos(D, S, 'bbbbbbbbbbbb', { reason: 'arreglo del combo en la copia B', maxFiles: 3, files: [], allowedFiles: [path.join(D.b, 'src', 'a.js')], cwd: D.b, declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio' });
    const r = D.marker(S, ['adhoc', 'clear', '--repo', D.a], D.base);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(!fs.existsSync(D.primero(S)), 'el ilegible se borra');
    assert.ok(r.stderr.includes(D.primero(S)), `lo dice: ${r.stderr}`);
    assert.equal(D.leer(deB).reason, 'arreglo del combo en la copia B', 'el de B sigue abierto');
    assert.ok(r.stderr.includes(deB), `dice que el de B sigue: ${r.stderr}`);
  } finally { fs.rmSync(D.base, { recursive: true, force: true }); }
});

// 🔴 Falla con: la toma apartaba en silencio el primero ilegible de la sesión que toma (lo pisaba con el carril tomado y
// mudaba su pase a un lado): un camino corto propio se perdía sin decirlo (revisión de la B4, vuelta 2)
test('Toma_PrimeroPropioIlegible_LaNiegaConLaRuta (@story-10.34)', () => {
  const T = trabajo('s1034tpi');
  const propio = T.archivo('s1034tpj');
  fs.writeFileSync(propio, '{ roto');
  const r = toma.tomarTrabajo({ stateDir: T.state, propio: 's1034tpj', viejo: 's1034tpi', via: 'cadena' });
  assert.equal(r.codigo, 1, JSON.stringify(r));
  assert.ok(String(r.motivo).includes(propio), `nombra la ruta: ${r.motivo}`);
  assert.equal(fs.readFileSync(propio, 'utf8'), '{ roto', 'el ilegible queda como estaba');
  assert.ok(fs.existsSync(T.archivo('s1034tpi')), 'el de la vieja no se toma');
  // por la cadena, la negativa queda anotada con la ruta
  assert.ok(retomadas.anotarRetomada(T.state, { de: 's1034tpi', a: 's1034tpj', por: 'coord' }).ok);
  io.readAdhoc(T.state, 's1034tpj', { tomar: true });
  assert.equal(fs.readFileSync(propio, 'utf8'), '{ roto', 'la lectura con toma tampoco lo pisa');
  assert.ok(fs.existsSync(T.archivo('s1034tpi')));
  assert.ok(lineas(path.join(T.state, 'adhoc.log')).some((l) => l.kind === 'ADHOC_TAKE_REFUSED' && String(l.motivo).includes(propio)), 'deja ADHOC_TAKE_REFUSED con la ruta');
});

test('Toma_SegundoPropioIlegibleEnElMismoLugar_LaNiegaConLaRuta (@story-10.34)', () => {
  const T = trabajo('s1034tsi');
  // la que toma lleva un primero sano en otra carpeta, y un segundo roto justo en el lugar de la copia del de la vieja
  const otra = fs.mkdtempSync(path.join(os.tmpdir(), 'b4-otra-'));
  fs.writeFileSync(T.archivo('s1034tsj'), JSON.stringify({ reason: 'el primero sano', cwd: otra, declaredAt: new Date().toISOString() }));
  const copia = io.copiaPrincipal(T.leerCarril('s1034tsi'));
  const segundo = io.archivoDelCarril(T.state, `s1034tsj${io.SEPARADOR_DE_COPIA}${io.huellaDeCopia(copia)}`);
  fs.mkdirSync(path.dirname(segundo), { recursive: true });
  fs.writeFileSync(segundo, '{ roto');
  const r = toma.tomarTrabajo({ stateDir: T.state, propio: 's1034tsj', viejo: 's1034tsi', via: 'cadena' });
  assert.equal(r.codigo, 1, JSON.stringify(r));
  assert.ok(String(r.motivo).includes(segundo), `nombra la ruta: ${r.motivo}`);
  assert.equal(fs.readFileSync(segundo, 'utf8'), '{ roto', 'el ilegible queda como estaba');
  assert.ok(fs.existsSync(T.archivo('s1034tsi')), 'el de la vieja no se toma');
});

// 🔴 Falla con: la toma miraba sólo la copia principal del carril viejo: uno de dos repos (carpeta en X, lista en X y en
// Y) pasaba a una sesión que ya llevaba un carril en Y, y quedaban dos carriles de la sesión en la misma copia. El portón
// juzgaba con el primero lo firmado en el tomado, y el próximo adhoc set en Y lo borraba como sobrante (pase de la B4)
test('Toma_CarrilViejoDeDosRepos_UnaCopiaYaEsDeLaSesion_SeNiega (@story-10.34)', () => {
  const base = tmp('tycon-b4-toma-dos-repos-');
  try {
    const state = path.join(base, 'state');
    const repoFalso = (n) => { const r = path.join(base, n); fs.mkdirSync(path.join(r, '.git'), { recursive: true }); return r; };
    const X = repoFalso('X');
    const Y = repoFalso('Y');
    const ts = new Date().toISOString();
    const carril = (cwd, files) => ({ reason: `carril de ${path.basename(cwd)}`, declaredAt: ts, lastTouch: ts, firmadaEn: ts, maxFiles: 5, cwd, allowedFiles: files, files: [] });
    io.writeAdhoc(state, 's1034dra', carril(X, [path.join(X, 'a.js'), path.join(Y, 'y.js')]));
    io.writeAdhoc(state, 's1034drb', carril(Y, [path.join(Y, 'b.js')]));
    const r = toma.tomarTrabajo({ stateDir: state, propio: 's1034drb', viejo: 's1034dra', via: 'cadena' });
    assert.equal(r.codigo, 1, JSON.stringify(r));
    assert.match(String(r.motivo), /misma copia/);
    const numeros = () => io.carrilesQueLleva(state, 's1034drb').carriles.map((c) => c.numero);
    assert.deepEqual(numeros(), ['s1034drb'], 'la sesión sigue con un solo carril');
    assert.ok(io.carrilVigente(state, 's1034dra'), 'el de la vieja no se toma');
    // por la cadena de retomadas, tampoco
    assert.ok(retomadas.anotarRetomada(state, { de: 's1034dra', a: 's1034drb', por: 'coord' }).ok);
    const porCadena = toma.tomarPorLaCadena(state, 's1034drb');
    assert.ok(!porCadena || !porCadena.tomados, JSON.stringify(porCadena));
    assert.deepEqual(numeros(), ['s1034drb'], 'la cadena tampoco suma un segundo carril en la copia Y');
    assert.ok(io.carrilVigente(state, 's1034dra'));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

// 🔴 Falla con: los sobrantes se medían contra el primero de la sesión aunque estuviera vencido: un segundo carril
// vigente que sumó un archivo de la copia del primero quedaba como sobrante. `adhoc get` no lo mostraba y `adhoc clear`
// desde una copia de ninguno lo borraba, en vez de negarse con dos carriles (pase de la B4)
test('PrimeroVencido_SegundoVigenteConSuCopia_NoEsSobrante (@story-10.34)', SIN_WINDOWS, () => {
  const D = dosCopias();
  const S = 's1034pvs';
  try {
    const ts = new Date().toISOString();
    // stable-data: el primero lleva 7 h sin tocarse para que venza (a las 6 h); ninguna prueba compara la hora
    const hace7h = new Date(Date.now() - 7 * 3600e3).toISOString();
    fs.writeFileSync(D.primero(S), JSON.stringify({ reason: 'el primero, vencido, en la copia A', maxFiles: 3, files: [], allowedFiles: [path.join(D.a, 'src', 'a.js')], cwd: D.a,
      declaredAt: hace7h, lastTouch: hace7h, firmadaEn: hace7h, datos: 'sin-cambio' }));
    const deB = { reason: 'el segundo, vigente, en la copia B', maxFiles: 3, files: [], allowedFiles: [path.join(D.b, 'src', 'a.js'), path.join(D.a, 'src', 'c.js')], cwd: D.b,
      declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio' };
    const segundo = carrilEnTrabajos(D, S, 'bbbbbbbbbbbb', deB);
    const get = D.marker(S, ['adhoc', 'get'], D.b);
    assert.equal(get.status, 0, get.stderr + get.stdout);
    assert.equal(JSON.parse(get.stdout).reason, deB.reason, '`adhoc get` muestra el segundo');
    assert.doesNotMatch(get.stderr, /sobra el camino corto/);
    const deNinguno = D.marker(S, ['adhoc', 'clear'], D.repo);
    assert.equal(deNinguno.status, 2, deNinguno.stderr + deNinguno.stdout);
    assert.ok(fs.existsSync(segundo) && fs.existsSync(D.primero(S)), 'desde una copia de ninguno no cierra nada');
    const elVencido = D.marker(S, ['adhoc', 'clear'], D.a);
    assert.equal(elVencido.status, 0, elVencido.stderr + elVencido.stdout);
    assert.ok(!fs.existsSync(D.primero(S)), 'desde su copia se cierra el vencido');
    assert.equal(D.leer(segundo).reason, deB.reason, 'el segundo, vigente, sigue abierto');
  } finally { fs.rmSync(D.base, { recursive: true, force: true }); }
});

// 🔴 Falla con: con dos carriles, el carril de `adhoc test` se elegía también por un `--repo` del comando de pruebas
// (después de `--`): la corrida iba al carril de otra copia, o fallaba con «no tiene un camino corto abierto» (pase de la B4)
test('AdhocTest_RepoDelComandoDePruebas_NoEligeElCarril (@story-10.34)', SIN_WINDOWS, () => {
  const D = dosCopias();
  const S = 's1034atr';
  try {
    const ts = new Date().toISOString();
    fs.writeFileSync(D.primero(S), JSON.stringify({ reason: 'arreglo del botón en la copia A', maxFiles: 3, files: [], allowedFiles: [path.join(D.a, 'src', 'a.js')], cwd: D.a,
      declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio' }));
    fs.appendFileSync(path.join(D.state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: S })}\n`);
    // el de B, sin firma: si el comando lo eligiera, no correría nada
    const segundo = carrilEnTrabajos(D, S, 'bbbbbbbbbbbb', { reason: 'arreglo del combo en la copia B', maxFiles: 3, files: [], allowedFiles: [path.join(D.b, 'src', 'a.js')], cwd: D.b,
      declaredAt: ts, lastTouch: ts, datos: 'sin-cambio' });
    const r = D.marker(S, ['adhoc', 'test', '--', process.execPath, '-e', 'process.exit(0)', '--', '--repo', D.b], D.a);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(D.leer(D.primero(S)).pruebas, 'la corrida queda en el carril de la carpeta (A)');
    assert.equal(D.leer(segundo).pruebas, undefined, 'no en el de B');
  } finally { fs.rmSync(D.base, { recursive: true, force: true }); }
});

/** Una carpeta con repos de juguete (sólo su `.git`) y un estado: `{ base, state, repos: { nombre: ruta } }`. */
function reposDeJuguete(prefijo, ...nombres) {
  const base = tmp(prefijo);
  const repos = {};
  for (const n of nombres) { repos[n] = path.join(base, n); fs.mkdirSync(path.join(repos[n], '.git'), { recursive: true }); }
  return { base, state: path.join(base, 'state'), repos };
}
const carrilDeJuguete = (cwd, files, reason = `carril de ${path.basename(cwd)}`, ts = new Date().toISOString()) => ({ reason, declaredAt: ts, lastTouch: ts, firmadaEn: ts, maxFiles: 5, cwd, allowedFiles: files, files: [] });

// 🔴 Falla con: un árbol de trabajo dentro del repo (`<repo>/.claude/worktrees/<w>`) que se borraba con su carril abierto
// pasaba a ser del repo que lo contenía: el carril muerto, si era el primero, le ganaba al carril vivo de ese repo (pase
// de la B4)
test('CopiaAnidadaBorrada_SuCarrilNoPasaAlRepoQueLaContenia (@story-10.34)', () => {
  const J = reposDeJuguete('tycon-b4-anidada-', 'R');
  const R = J.repos.R;
  const w = path.join(R, '.claude', 'worktrees', 'w');
  try {
    fs.mkdirSync(path.join(w, 'src'), { recursive: true });
    fs.writeFileSync(path.join(w, '.git'), 'gitdir: ../../../.git/worktrees/w\n');
    io.writeAdhoc(J.state, 's1034can', carrilDeJuguete(w, [path.join(w, 'src', 'bar.js')], 'carril en w'));
    const deR = io.carrilDeLaCopia(J.state, 's1034can', R).numero;
    assert.notEqual(deR, 's1034can');
    io.writeAdhoc(J.state, deR, carrilDeJuguete(R, [path.join(R, 'src', 'foo.js')], 'carril en R'));
    assert.equal(io.carrilDeLaSesion(J.state, 's1034can', { archivo: path.join(R, 'src', 'foo.js') }).numero, deR, 'con w en disco, el de R');
    fs.rmSync(w, { recursive: true, force: true });
    assert.equal(io.carrilDeLaSesion(J.state, 's1034can', { archivo: path.join(R, 'src', 'foo.js') }).numero, deR, 'con w borrado, sigue el de R');
    assert.equal(io.carrilDeLaCopia(J.state, 's1034can', R).numero, deR, '`adhoc set` en R escribe en el de R');
  } finally { fs.rmSync(J.base, { recursive: true, force: true }); }
});

// 🔴 Falla con: con dos carriles, el de un árbol de trabajo borrado dentro de otro repo no lo elegía ninguna ruta, ni la
// de su propia carpeta: `adhoc clear --repo <w>` decía «no es de ninguno» y el carril sólo se iba al vencer (Fable, B4)
test('CopiaAnidadaBorrada_SuCarpetaLoSigueEligiendo (@story-10.34)', () => {
  const J = reposDeJuguete('tycon-b4-anidada2-', 'R', 'B');
  const R = J.repos.R;
  const w = path.join(R, '.claude', 'worktrees', 'x');
  try {
    fs.mkdirSync(path.join(w, 'src'), { recursive: true });
    fs.writeFileSync(path.join(w, '.git'), 'gitdir: ../../../.git/worktrees/x\n');
    io.writeAdhoc(J.state, 's1034cab', carrilDeJuguete(J.repos.B, [path.join(J.repos.B, 'src', 'b.js')], 'carril en B'));
    const deW = io.carrilDeLaCopia(J.state, 's1034cab', w).numero;
    assert.notEqual(deW, 's1034cab');
    io.writeAdhoc(J.state, deW, carrilDeJuguete(w, [path.join(w, 'src', 'x.js')], 'carril en x'));
    fs.rmSync(w, { recursive: true, force: true });
    assert.equal(io.carrilDeLaSesion(J.state, 's1034cab', { cwd: w }).numero, deW, 'su carpeta borrada lo elige');
    assert.equal(io.carrilDeLaSesion(J.state, 's1034cab', { archivo: path.join(w, 'src', 'x.js') }).numero, deW, 'un archivo de su lista lo elige');
    const deR = io.carrilDeLaSesion(J.state, 's1034cab', { archivo: path.join(R, 'src', 'foo.js') });
    assert.ok(!deR.numero && /no es de ninguno/.test(deR.problema), `el repo que lo contenía no lo elige: ${JSON.stringify(deR)}`);
    assert.equal(io.carrilDeLaSesion(J.state, 's1034cab', { cwd: J.repos.B }).numero, 's1034cab', 'B sigue con el suyo');
  } finally { fs.rmSync(J.base, { recursive: true, force: true }); }
});

// 🔴 Falla con: con el primer carril en el repo R y el segundo en un árbol de trabajo borrado dentro de R, la carpeta
// borrada la contenían los dos y ganaba el de R: el de la copia borrada no lo elegía nadie, y `adhoc clear --repo <x>`
// cerraba sin avisar el carril vivo de R (Fable, vuelta 2)
test('CopiaAnidadaBorrada_ConElRepoQueLaConteniaConCarril_GanaLaBorrada (@story-10.34)', () => {
  const J = reposDeJuguete('tycon-b4-anidada3-', 'R');
  const R = J.repos.R;
  const w = path.join(R, '.claude', 'worktrees', 'x');
  const S = 's1034cr';
  try {
    fs.mkdirSync(path.join(w, 'src'), { recursive: true });
    fs.writeFileSync(path.join(w, '.git'), 'gitdir: ../../../.git/worktrees/x\n');
    io.writeAdhoc(J.state, S, carrilDeJuguete(R, [path.join(R, 'src', 'foo.js')], 'carril en R'));
    const deW = io.carrilDeLaCopia(J.state, S, w).numero;
    assert.notEqual(deW, S);
    io.writeAdhoc(J.state, deW, carrilDeJuguete(w, [path.join(w, 'src', 'x.js')], 'carril en x'));
    fs.rmSync(w, { recursive: true, force: true });
    assert.equal(io.carrilDeLaSesion(J.state, S, { cwd: w }).numero, deW, 'su carpeta borrada lo elige, no el de R');
    assert.equal(io.carrilDeLaCopia(J.state, S, w).numero, deW, '`adhoc set` en x escribe en el de x');
    assert.equal(io.carrilDeLaSesion(J.state, S, { cwd: R }).numero, S, 'R sigue con el suyo');
    assert.equal(io.carrilDeLaSesion(J.state, S, { archivo: path.join(R, 'src', 'foo.js') }).numero, S, 'un archivo de R, el de R');
  } finally { fs.rmSync(J.base, { recursive: true, force: true }); }
});

// 🔴 Falla con: al tomar por la cadena, el carril de un árbol de trabajo borrado dentro de R parecía de la misma copia que
// el de R (la carpeta borrada subía por `.git` hasta R): la sesión retomada se quedaba con el de R y el otro quedaba
// huérfano en la anterior, sin aviso (Fable, vuelta 3)
test('CopiaAnidadaBorrada_NoComparteCopiaConElRepoQueLaContenia (@story-10.34)', () => {
  const J = reposDeJuguete('tycon-b4-anidada4-', 'R');
  const R = J.repos.R;
  const w = path.join(R, '.claude', 'worktrees', 'x');
  const { compartenCopia } = require('../lib/adhoc-take.js');
  try {
    fs.mkdirSync(path.join(w, 'src'), { recursive: true });
    fs.writeFileSync(path.join(w, '.git'), 'gitdir: ../../../.git/worktrees/x\n');
    const enR = carrilDeJuguete(R, [path.join(R, 'src', 'foo.js')], 'carril en R');
    const enX = carrilDeJuguete(w, [path.join(w, 'src', 'x.js')], 'carril en x');
    fs.rmSync(w, { recursive: true, force: true });
    assert.equal(compartenCopia(io, enR, enX), null, 'el de x borrado no comparte copia con el de R');
    assert.equal(compartenCopia(io, enX, enR), null, 'ni al revés');
    assert.ok(compartenCopia(io, enX, carrilDeJuguete(w, [path.join(w, 'src', 'y.js')], 'otro en x')), 'dos de la misma copia borrada sí la comparten');
    assert.ok(compartenCopia(io, enR, carrilDeJuguete(R, [path.join(R, 'src', 'bar.js')], 'otro en R')), 'dos de R sí la comparten');
  } finally { fs.rmSync(J.base, { recursive: true, force: true }); }
});

// 🔴 Falla con: una ruta de ninguna copia renovaba la hora de cada carril con su propio reloj: «el más reciente» que
// muestran la oficina y el tablero dependía de si las escrituras cruzaban un milisegundo (pase de la B4)
test('RutaDeNingunCarril_RenuevaTodosConLaMismaHora (@story-10.34)', () => {
  const J = reposDeJuguete('tycon-b4-hora-', 'A', 'B', 'C', 'D');
  const S = 's1034hra';
  const Real = Date;
  try {
    // stable-data: los carriles se tocaron hace un minuto, para que estén vigentes; ninguna prueba compara esa hora
    const ts = new Date(Date.now() - 60000).toISOString();
    io.writeAdhoc(J.state, S, carrilDeJuguete(J.repos.A, [path.join(J.repos.A, 'a.js')], 'en A', ts));
    for (const n of ['B', 'C']) io.writeAdhoc(J.state, io.carrilDeLaCopia(J.state, S, J.repos[n]).numero, carrilDeJuguete(J.repos[n], [path.join(J.repos[n], 'a.js')], `en ${n}`, ts));
    assert.equal(io.carrilesQueLleva(J.state, S).carriles.length, 3);
    // un reloj que avanza un milisegundo en cada lectura: lo que pasa cuando las escrituras cruzan un milisegundo
    let tic = 0;
    global.Date = class extends Real {
      // stable-data: el reloj de la prueba parte de la hora real y sólo avanza; ninguna prueba compara con una hora guardada
      constructor(...a) { if (a.length) super(...a); else super(Real.now() + (tic += 1)); }
    };
    try { io.anotarRutaDelCarril(J.state, S, path.join(J.repos.D, 'src', 'f.js')); } finally { global.Date = Real; }
    const horas = io.carrilesQueLleva(J.state, S).carriles.map((c) => c.carril.lastTouch);
    assert.equal(new Set(horas).size, 1, `una sola hora para los tres: ${horas.join(', ')}`);
    assert.equal(io.carrilDeLaSesion(J.state, S, { paraMostrar: true }).numero, S, 'con la misma hora, se muestra el primero');
  } finally { global.Date = Real; fs.rmSync(J.base, { recursive: true, force: true }); }
});

// 🔴 Falla con: el número de un carril nuevo en una copia podía ser el de un carril vigente que se mudó a otra (su número
// se fija al abrirse): `adhoc set` lo tomaba por nuevo y lo reemplazaba, y la sesión perdía su carril en la otra copia
// (pase de la B4)
test('NumeroNuevo_NoPisaUnCarrilVigenteMudado (@story-10.34)', () => {
  const J = reposDeJuguete('tycon-b4-numero-', 'A', 'B', 'C');
  const S = 's1034nnu';
  try {
    io.writeAdhoc(J.state, S, carrilDeJuguete(J.repos.C, [path.join(J.repos.C, 'x.js')], 'primero en C'));
    const deA = io.carrilDeLaCopia(J.state, S, J.repos.A).numero;
    // el carril que se abrió en A y hoy vive en B
    io.writeAdhoc(J.state, deA, carrilDeJuguete(J.repos.B, [path.join(J.repos.B, 'x.js')], 'segundo, hoy en B'));
    const nuevo = io.carrilDeLaCopia(J.state, S, J.repos.A);
    assert.equal(nuevo.carril, null, 'en A no hay carril');
    assert.notEqual(nuevo.numero, deA, 'el número de uno nuevo en A no es el del carril de B');
    assert.equal(io.carrilVigente(J.state, nuevo.numero), null, 'su lugar está libre');
    assert.equal(io.carrilVigente(J.state, deA).reason, 'segundo, hoy en B');
  } finally { fs.rmSync(J.base, { recursive: true, force: true }); }
});

// 🔴 Falla con: la toma armaba el número `<sesión>~<copia del número viejo>` sin mirar si estaba libre: escribía el carril
// tomado encima de uno vigente de la sesión que toma (pase de la B4)
test('Toma_NumeroOcupadoPorUnCarrilPropio_NoLoPisa (@story-10.34)', () => {
  const J = reposDeJuguete('tycon-b4-toma-ocupado-', 'A', 'B', 'C');
  try {
    const hA = io.huellaDeCopia(io.copiaPrincipal({ cwd: J.repos.A }));
    io.writeAdhoc(J.state, 's1034top', carrilDeJuguete(J.repos.C, [path.join(J.repos.C, 'x.js')], 'P primero en C'));
    io.writeAdhoc(J.state, `s1034top~${hA}`, carrilDeJuguete(J.repos.A, [path.join(J.repos.A, 'x.js')], 'P segundo en A'));
    io.writeAdhoc(J.state, `s1034tov~${hA}`, carrilDeJuguete(J.repos.B, [path.join(J.repos.B, 'x.js')], 'V segundo, hoy en B'));
    const r = toma.tomarTrabajo({ stateDir: J.state, propio: 's1034top', viejo: `s1034tov~${hA}`, via: 'cadena' });
    assert.equal(r.codigo, 0, JSON.stringify(r));
    assert.notEqual(r.numero, `s1034top~${hA}`, 'no usa el número ocupado');
    assert.equal(io.carrilVigente(J.state, `s1034top~${hA}`).reason, 'P segundo en A', 'el carril propio en A sigue');
    assert.equal(io.carrilVigente(J.state, r.numero).reason, 'V segundo, hoy en B', 'el tomado queda en su número');
  } finally { fs.rmSync(J.base, { recursive: true, force: true }); }
});

// 🔴 Falla con: `clear-orphan <sesión>` cerraba todos los carriles de la sesión: la lista de viejos (uno por número) salía
// con error en el segundo, y el primero no se podía cerrar solo mientras otro de la sesión no venciera (pase de la B4)
test('ClearOrphan_PorNumero_CierraSoloEse (@story-10.34)', SIN_WINDOWS, () => {
  const D = dosCopias();
  try {
    // stable-data: los carriles de la sesión muerta llevan días u horas sin tocarse; ninguna prueba compara la hora
    const hace = (h) => new Date(Date.now() - h * 3600e3).toISOString();
    const viejo = (cwd, h) => carrilDeJuguete(cwd, [path.join(cwd, 'src', 'a.js')], `viejo en ${path.basename(cwd)}`, hace(h));
    fs.writeFileSync(D.primero('s1034cod'), JSON.stringify(viejo(D.a, 960)));
    const segundo = carrilEnTrabajos(D, 's1034cod', 'bbbbbbbbbbbb', viejo(D.b, 960));
    // como la lista que da finished-open: un renglón por número, en el orden del almacén
    for (const n of ['s1034cod', 's1034cod~bbbbbbbbbbbb']) {
      const r = D.marker('s1034coc', ['adhoc', 'clear-orphan', '--only', n], D.repo);
      assert.equal(r.status, 0, `${n}: ${r.stderr}${r.stdout}`);
    }
    assert.ok(!fs.existsSync(D.primero('s1034cod')) && !fs.existsSync(segundo), 'los dos se cerraron, cada uno por su número');
    // el primero, vencido, se cierra solo aunque el otro de la sesión todavía no venció
    fs.writeFileSync(D.primero('s1034coe'), JSON.stringify(viejo(D.a, 30)));
    const joven = carrilEnTrabajos(D, 's1034coe', 'bbbbbbbbbbbb', viejo(D.b, 1));
    const r = D.marker('s1034coc', ['adhoc', 'clear-orphan', 's1034coe', '--only'], D.repo);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(!fs.existsSync(D.primero('s1034coe')), 'el primero se cerró');
    assert.ok(fs.existsSync(joven), 'el joven sigue');
  } finally { fs.rmSync(D.base, { recursive: true, force: true }); }
});

// 🔴 Falla con: workflow-lite elegía el carril del pase por `repo` de los args o la carpeta del proceso, y los args del
// camino corto traen `repos` y `runDir`: el pase de B lanzado desde A quedaba anotado en A (pase de la B4)
test('WorkflowLite_CarrilDelPase_PorLasCopiasDeLosArgs (@story-10.34)', () => {
  const wl = require('../workflow-lite.js');
  assert.equal(typeof wl.carpetaDelCarril, 'function', 'workflow-lite elige la carpeta del carril con carpetaDelCarril');
  assert.equal(wl.carpetaDelCarril({ repos: [{ repo: '/x/B' }], runDir: '/x/B/.advisors/pipeline-runs/p' }, '/x/B/.advisors/pipeline-runs/p/r.json', '/x/A'), '/x/B');
  assert.equal(wl.carpetaDelCarril({ repo: '/x/C', repos: [{ repo: '/x/B' }] }, null, '/x/A'), '/x/C', 'el repo de los args manda');
  assert.equal(wl.carpetaDelCarril({ runDir: '/x/B/run' }, null, '/x/A'), '/x/B/run');
  assert.equal(wl.carpetaDelCarril({}, '/x/B/run/r.json', '/x/A'), path.resolve('/x/B/run'));
  assert.equal(wl.carpetaDelCarril({}, null, '/x/A'), '/x/A', 'sin nada, la carpeta del proceso');
});

// 🔴 Falla con: `juntar` elegía el lanzamiento por la carpeta del proceso y no aceptaba --repo: con dos carriles, el pase
// de B juntado desde A se comparaba con el lanzamiento de A y mandaba a relanzar el pase entero (pase de la B4)
test('Juntar_DosCarriles_UsaElLanzamientoDelCarrilDelPase (@story-10.34)', SIN_WINDOWS, () => {
  const D = dosCopias();
  const S = 's1034jtr';
  const av = require('../lib/adversarial-verdict.js');
  try {
    // stable-data: la firma y el lanzamiento son de hace un minuto, antes de los resultados; ninguna prueba compara la hora
    const ts = new Date(Date.now() - 60000).toISOString();
    fs.appendFileSync(path.join(D.state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: S })}\n`);
    const VACIA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const carril = (cwd, huella) => ({ ...carrilDeJuguete(cwd, [path.join(cwd, 'src', 'a.js')], `arreglo en ${path.basename(cwd)}`, ts), datos: 'sin-cambio', paseLanzado: { huella, at: ts } });
    io.writeAdhoc(D.state, S, carril(D.a, 'a'.repeat(64)));
    io.writeAdhoc(D.state, io.carrilDeLaCopia(D.state, S, D.b).numero, carril(D.b, VACIA));
    // el carril de B está en el código de su lanzamiento (sin cambios: la huella vacía); se mide en procesos aparte, porque
    // otra prueba de este archivo corre git de juguete dentro de este proceso
    const L = av.LENTES_DEL_PASE;
    const resultados = (dir) => {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'step-05b-adversarial.json'), JSON.stringify({ lentes: L.map((k, i) => ({ lens: k, estado: i === 0 ? 'sin-medir' : 'medida', count: 0 })), huella_del_carril: VACIA, base_del_pase: null }));
      fs.writeFileSync(path.join(dir, 'repeticion-del-pase.json'), JSON.stringify({ solo_lentes: [L[0]], lentes: [{ lens: L[0], estado: 'medida', count: 0 }], huella_del_carril: VACIA, base_del_pase: null }));
      return [path.join(dir, 'step-05b-adversarial.json'), path.join(dir, 'repeticion-del-pase.json')];
    };
    const AV = path.join(__dirname, '..', 'lib', 'adversarial-verdict.js');
    // el resultado en la carpeta de la ejecución de B: desde A, junta con el lanzamiento de B
    const [p1, r1] = resultados(path.join(D.b, '.advisors', 'pipeline-runs', 'adversarial-sin-corrida'));
    const enB = D.nodo(S, [AV, 'juntar', p1, r1, '--out', path.join(path.dirname(p1), 'juntado.json')], D.a);
    assert.equal(enB.status, 3, `junta (no medido, como se espera): ${enB.stderr}${enB.stdout}`);
    // el resultado fuera de las copias: con --repo B, también
    const [p2, r2] = resultados(path.join(D.base, 'pase-de-B'));
    const conRepo = D.nodo(S, [AV, 'juntar', p2, r2, '--out', path.join(D.base, 'pase-de-B', 'juntado.json'), '--repo', D.b], D.a);
    assert.equal(conRepo.status, 3, `con --repo junta: ${conRepo.stderr}${conRepo.stdout}`);
  } finally { fs.rmSync(D.base, { recursive: true, force: true }); }
});
