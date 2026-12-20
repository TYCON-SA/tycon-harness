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
