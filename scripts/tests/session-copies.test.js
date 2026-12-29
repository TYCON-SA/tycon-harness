'use strict';
require('../../skills/tycon-pipeline/scripts/tests/lib/own-tmp.js');

/**
 * session-copies.test.js — de las copias de prueba de una sesión terminada se borra sólo lo que está en un servidor
 * (scripts/lib/session-copies.js y su lugar en scripts/hooks/temp-sweep.js).
 *
 * La prueba que manda es S1: un archivo que no está en ningún servidor sobrevive siempre, también con el clon
 * desactualizado, con un git que no contesta, sin clones o con un remoto fingido. Las demás prueban una protección cada
 * una: el estado de la sesión, el plazo, los procesos vivos, el `.git` con algo propio, los parches, los `.tar`, la nota
 * que permite rearmar una copia recortada, el corte a la mitad y el gancho como proceso.
 *
 * Todo pasa en una casa de prueba, con sesiones de mentira: nunca se mira la carpeta de sesiones de la máquina. «El
 * servidor» es un clon con un remoto de servidor inventado y su rama principal: nada sale a la red.
 *
 * Correr: node --test scripts/tests/session-copies.test.js
 */
// stable-data: «viejo» se arma corriendo para adelante la fecha contra la que mide la función; ningún caso compara contra una hora fija.
// reloj: la hora límite de la pasada es un parámetro de la función, siempre holgado o ya vencido; ningún caso afirma cuánto tarda.

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { casaDePrueba } = require('../lib/lab-home.js');

const REPO = path.resolve(__dirname, '..', '..');
const HOOK = path.join(REPO, 'scripts', 'hooks', 'temp-sweep.js');
const LIB = path.join(REPO, 'scripts', 'lib', 'session-copies.js');
const { claudeDir, stateDir } = require(path.join(REPO, 'scripts', 'setup', 'harness', 'tycon-home.js'));
const { inspect, remove, othersWrite } = require(HOOK);
const { sweepCopies, hasWork, rebuild, missingInTar, NOTE } = require(LIB);

const WIN = process.platform === 'win32';
const ROOT_USER = !WIN && process.getuid() === 0;
const UID = WIN ? null : process.getuid();
const HOUR = 60 * 60 * 1000;
const MB = 1024 * 1024;
const JOB = 'aaaaaaaa';
const SESSION = `${JOB}-0000-4000-8000-000000000001`;

const houses = [];
const newHouse = () => { const h = casaDePrueba('session-copies'); houses.push(h); return h; };
test.after(() => { for (const h of houses) h.limpiar(); });
const house = newHouse();
// los git que lanza la biblioteca en este proceso, sin la configuración de la máquina
Object.assign(process.env, { GIT_CONFIG_GLOBAL: house.gitconfig, GIT_CONFIG_NOSYSTEM: '1' });

const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const blobId = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: house.env, windowsHide: true });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

function write(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }

/** Todos los archivos de una carpeta con su contenido (el destino, en un enlace), sin lo de `.git`. */
function contents(dir) {
  const out = {};
  const walk = (d) => {
    for (const k of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, k.name);
      if (k.name === '.git') continue;
      if (k.isDirectory()) walk(p); else out[path.relative(dir, p).split(path.sep).join('/')] = k.isSymbolicLink() ? `-> ${fs.readlinkSync(p)}` : fs.readFileSync(p, 'utf8');
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

const UPLOADED = { '.gitignore': 'node_modules\n', 'src/a.js': 'uno\n', 'src/b.js': 'dos\n', 'guides/leer.md': '# leer\n', 'vacio.txt': '' };

/** Una casa de prueba nueva: el clon donde trabajó la sesión, con lo de `UPLOADED` en la rama principal del servidor, y una sesión terminada. */
function place({ files = UPLOADED, state = 'done' } = {}) {
  const { dir: base, home, env } = newHouse();
  const clone = path.join(base, 'clone');
  fs.mkdirSync(clone, { recursive: true });
  git(clone, 'init', '-q', '-b', 'main');
  for (const [name, text] of Object.entries(files)) write(path.join(clone, name), text);
  git(clone, 'add', '-A', '-f');
  git(clone, 'commit', '-q', '-m', 'uno');
  git(clone, 'remote', 'add', 'origin', 'https://servidor.example.invalid/acme/app.git');
  git(clone, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const jobs = path.join(claudeDir(home), 'jobs');
  const L = { base, clone, home, env, jobs, tmp: path.join(jobs, JOB, 'tmp') };
  session(L, JOB, { state });
  return L;
}

/** Una sesión de fondo de mentira, con su ficha, su conversación y una nota suelta. */
function session(L, id, { state = 'done', cwd = L.clone, ...rest } = {}) {
  const dir = path.join(L.jobs, id);
  fs.mkdirSync(path.join(dir, 'tmp'), { recursive: true });
  const now = new Date().toISOString();
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ state, sessionId: `${id}${SESSION.slice(8)}`, name: 'Prueba', cwd, updatedAt: now, createdAt: now, respawnFlags: ['--model', 'opus'], ...rest }));
  fs.writeFileSync(path.join(dir, 'timeline.jsonl'), '{}\n');
  fs.writeFileSync(path.join(dir, 'tmp', 'notas.md'), 'lo que aprendí\n');
  if (!WIN) for (const d of [L.jobs, dir, path.join(dir, 'tmp')]) fs.chmodSync(d, 0o700);
  return dir;
}

/** Una copia sin git en el `tmp` de la sesión: lo subido más lo de `own`. */
function exported(L, name, own = {}, files = UPLOADED) {
  const dir = path.join(L.tmp, name);
  for (const [n, text] of Object.entries({ ...files, ...own })) write(path.join(dir, n), text);
  if (!WIN) fs.chmodSync(dir, 0o700);
  return dir;
}

/** Un clon del clon, con lo mismo, en el `tmp` de la sesión. */
function cloned(L, name) {
  const dir = path.join(L.tmp, name);
  git(L.base, 'clone', '-q', L.clone, dir);
  if (!WIN) fs.chmodSync(dir, 0o700);
  return dir;
}

const LIFE = () => ({ alive: new Set(), open: new Set(), jobs: new Set(), error: null });
/** La pasada tres días después, sin peso mínimo y con la marca de borrar. */
function pass(L, extra = {}) {
  return sweepCopies({ jobsDir: L.jobs, now: Date.now() + 72 * HOUR, minBytes: 1, deadline: Date.now() + 60 * 1000, uid: UID, life: LIFE(), live: () => [], erase: true, win: false, inspect, remove, othersWrite, free: () => true, ...extra });
}

test('S1 un archivo que no está en ningún servidor sobrevive siempre', () => {
  const OWN = { 'src/arreglo.js': 'el arreglo que nadie guardó\n', 'src/a.js': 'uno, cambiado\n' };
  const refused = () => ({ ok: false, status: 128, out: '' });
  const only = (verb) => (repo, args, opts) => (args[0] === verb ? refused() : realGit(repo, args, opts));
  const realGit = (repo, args) => { const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: house.env, windowsHide: true, maxBuffer: 64 * MB }); return { ok: r.status === 0, status: r.status, out: r.status === 0 ? r.stdout : '' }; };
  const asked = new Set();
  const watched = (repo, args, opts) => { asked.add(args[0]); return realGit(repo, args, opts); };
  // cada caso prepara el lugar y dice si lo subido se conoce igual (`knows`): lo propio queda en todos
  const cases = {
    'el clon al día': { extra: { git: watched }, knows: true },
    'el clon está desactualizado: conoce sólo un commit viejo': { before: (L) => git(L.clone, 'update-ref', 'refs/remotes/origin/main', git(L.clone, 'commit-tree', '-m', 'viejo', git(L.clone, 'hash-object', '-t', 'tree', '-w', '--stdin'))), knows: false },
    'sin ningún clon': { before: (L) => fs.rmSync(L.clone, { recursive: true, force: true }), knows: false },
    'git no contesta nada': { extra: { git: refused }, knows: false },
    'git no contesta la historia': { extra: { git: only('rev-list') }, knows: false },
    'git no contesta los remotos': { extra: { git: only('config') }, knows: false },
    'el clon está roto': { before: (L) => fs.rmSync(path.join(L.clone, '.git', 'objects'), { recursive: true, force: true }), knows: false },
    'el remoto del clon es una carpeta de la máquina': { before: (L) => git(L.clone, 'remote', 'set-url', 'origin', L.base), knows: false },
    'el clon no tiene remoto': { before: (L) => git(L.clone, 'remote', 'remove', 'origin'), knows: false },
    'lo propio está sólo en una rama de trabajo subida': { before: (L) => { git(L.clone, 'checkout', '-q', '-b', 'wt/x'); for (const [n, t] of Object.entries(OWN)) write(path.join(L.clone, n), t); git(L.clone, 'add', '-A'); git(L.clone, 'commit', '-q', '-m', 'dos'); git(L.clone, 'update-ref', 'refs/remotes/origin/wt/x', 'HEAD'); }, knows: true },
    'lo propio está commiteado en el clon y sin subir': { before: (L) => { for (const [n, t] of Object.entries(OWN)) write(path.join(L.clone, n), t); git(L.clone, 'add', '-A'); git(L.clone, 'commit', '-q', '-m', 'dos'); }, knows: true },
    'el clon está en una carpeta temporal': { extra: (L) => ({ untrusted: [L.base] }), knows: false },
  };
  for (const [name, c] of Object.entries(cases)) {
    const L = place();
    const copy = exported(L, 'copia', OWN);
    if (c.before) c.before(L);
    const res = pass(L, typeof c.extra === 'function' ? c.extra(L) : c.extra);
    const left = contents(copy);
    for (const [n, text] of Object.entries(OWN)) assert.strictEqual(left[n], text, `${name}: ${n} queda como estaba`);
    assert.strictEqual(fs.existsSync(path.join(copy, 'src', 'b.js')), !c.knows, `${name}: ${JSON.stringify(res)}`);
    if (!c.knows) {
      assert.match(res.unknown[0].why, /no sé de qué repo es/, `${name}: se dice`);
      assert.strictEqual(Object.keys(left).length, Object.keys({ ...UPLOADED, ...OWN }).length, `${name}: queda entera`);
      continue;
    }
    assert.strictEqual(res.kept.length, 1, `${name}: se dice`);
    for (const n of Object.keys(OWN)) assert.ok(res.kept[0].files.map((f) => f.split(path.sep).join('/')).includes(n), `${name}: nombra ${n}`);
  }
  // sin red da lo mismo: sólo se le pregunta a git por lo que ya está en la máquina
  assert.deepStrictEqual([...asked].filter((v) => !['config', 'symbolic-ref', 'rev-parse', 'rev-list', 'ls-files'].includes(v)), []);
});

test('S1b la copia de otro repo queda entera y se dice, aunque repita algún archivo con los que se conocen', () => {
  const L = place({ files: { ...UPLOADED, LICENSE: 'la licencia que usan todos\n' } });
  // un producto o una herramienta de afuera: lo único que comparte es la licencia
  const other = { LICENSE: 'la licencia que usan todos\n', '.gitignore': 'build\n', 'main.c': 'int main;\n', 'util.c': 'int util;\n' };
  const dir = path.join(L.tmp, 'afuera');
  for (const [n, t] of Object.entries(other)) write(path.join(dir, n), t);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'de otro');
  git(dir, 'remote', 'add', 'origin', 'https://otro.example.invalid/x/y.git');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const loose = path.join(L.tmp, 'afuera-sin-git');
  for (const [n, t] of Object.entries(other)) write(path.join(loose, n), t);
  if (!WIN) for (const d of [dir, loose]) fs.chmodSync(d, 0o700);
  const res = pass(L);
  assert.deepStrictEqual([contents(dir), contents(loose)], [other, other]);
  assert.deepStrictEqual(res.cleared, []);
  assert.strictEqual(res.unknown.filter((u) => /no sé de qué repo es/.test(u.why)).length, 2);
  // si alguna sesión trabajó en un clon de ese repo, sí se sabe
  const clone = path.join(L.base, 'su-clon');
  git(L.base, 'clone', '-q', dir, clone);
  git(clone, 'remote', 'set-url', 'origin', 'https://otro.example.invalid/x/y.git');
  session(L, 'cccccccc', { cwd: clone });
  assert.strictEqual(pass(L).cleared.length, 2);
  assert.ok(!fs.existsSync(dir) && !fs.existsSync(loose));
});

test('S2 una copia cuyo propio remoto dice que todo está subido no convence: puede ser de un laboratorio', () => {
  const L = place();
  const copy = cloned(L, 'copia');
  write(path.join(copy, 'src', 'propio.js'), 'propio\n');
  git(copy, 'add', '-A');
  git(copy, 'commit', '-q', '-m', 'propio');
  git(copy, 'remote', 'set-url', 'origin', 'https://servidor.example.invalid/acme/app.git');
  git(copy, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const res = pass(L);
  assert.strictEqual(contents(copy)['src/propio.js'], 'propio\n');
  assert.ok(fs.existsSync(path.join(copy, '.git')));
  assert.match(res.kept[0].why.join(), /1 commit sin subir/);
  assert.strictEqual(git(copy, 'show', 'HEAD:src/propio.js'), 'propio');
});

test('S3 una copia con todo subido se va entera; las notas, los sueltos, la ficha y la conversación quedan', () => {
  const L = place();
  const copy = exported(L, 'copia');
  const withGit = cloned(L, 'clon');
  const inner = path.join(L.tmp, 'revision', 'arbol');
  for (const [n, t] of Object.entries(UPLOADED)) write(path.join(inner, n), t);
  write(path.join(L.tmp, 'revision', 'informe.md'), 'lo que vi\n');
  write(path.join(L.tmp, 'capturas', 'a.log'), 'uno\n');
  if (!WIN) for (const n of ['revision', 'capturas']) fs.chmodSync(path.join(L.tmp, n), 0o700);
  const files = ['state.json', 'timeline.jsonl', 'tmp/notas.md'].map((n) => path.join(L.jobs, JOB, n));
  const before = files.map((f) => [fs.readFileSync(f, 'utf8'), fs.statSync(f).mtimeMs]);
  const res = pass(L);
  assert.deepStrictEqual(res.cleared.map((c) => path.relative(L.tmp, c.path)).sort(), ['clon', 'copia', path.join('revision', 'arbol')].sort(), JSON.stringify(res));
  assert.ok(res.cleared.every((c) => c.bytes > 0));
  assert.deepStrictEqual([res.kept, res.unknown], [[], []]);
  for (const d of [copy, withGit, inner]) assert.ok(!fs.existsSync(d), `${d} se va`);
  assert.deepStrictEqual(contents(path.join(L.tmp, 'revision')), { 'informe.md': 'lo que vi\n' }, 'la nota de al lado queda');
  // lo que no es una copia no se mira, aunque su contenido esté en un servidor
  assert.deepStrictEqual(contents(path.join(L.tmp, 'capturas')), { 'a.log': 'uno\n' });
  assert.deepStrictEqual(files.map((f) => [fs.readFileSync(f, 'utf8'), fs.statSync(f).mtimeMs]), before, 'lo que usa relaunch queda intacto');
});

test('S4 sin la marca de borrar sólo lista: no cambia nada, ni siquiera deja la nota', () => {
  const L = place();
  exported(L, 'copia', { 'propio.js': 'propio\n' });
  cloned(L, 'clon');
  git(L.clone, 'archive', '--format=tar', '-o', path.join(L.tmp, 'todo.tar'), 'HEAD');
  const before = contents(L.jobs);
  for (const erase of [undefined, false, 'si', 1]) {
    const res = pass(L, { erase, live: () => { throw new Error('no hace falta'); } });
    assert.strictEqual(res.cleared.length, 3, JSON.stringify(res));
    assert.deepStrictEqual(contents(L.jobs), before, `con erase ${erase}`);
    assert.ok(fs.existsSync(path.join(L.tmp, 'clon', '.git', 'HEAD')));
  }
});

test('S5 sólo sesiones terminadas, hace más de dos días y sin nada vivo', () => {
  const kept = (name, prepare, extra = {}) => {
    const L = place();
    const copy = exported(L, 'copia');
    const opts = { ...(prepare ? prepare(L) : {}), ...extra };
    const res = pass(L, opts);
    assert.ok(fs.existsSync(path.join(copy, 'src', 'a.js')), `${name}: queda (${JSON.stringify(res)})`);
    assert.deepStrictEqual(res.cleared, [], name);
    return res;
  };
  for (const state of ['working', 'blocked', 'idle', '']) kept(`estado «${state}»`, (L) => { session(L, JOB, { state }); });
  kept('terminada hace 47 horas', null, { now: Date.now() + 47 * HOUR });
  kept('un plazo más corto que dos días no vale', null, { now: Date.now() + 30 * HOUR, idleMs: HOUR });
  kept('un plazo más largo sí', null, { idleMs: 96 * HOUR });
  kept('con un proceso vivo de la sesión', null, { life: { ...LIFE(), alive: new Set([SESSION]) } });
  kept('con un proceso vivo de su trabajo de fondo', null, { life: { ...LIFE(), jobs: new Set([JOB]) } });
  kept('con un marcador abierto', null, { life: { ...LIFE(), open: new Set([SESSION]) } });
  assert.match(kept('sin poder leer las sesiones', null, { life: { ...LIFE(), error: 'no pude leer las sesiones' } }).blocked, /no pude leer/);
  assert.match(kept('con la ficha rota', (L) => { fs.writeFileSync(path.join(L.jobs, JOB, 'state.json'), '{ a medias'); }).unknown[0].why, /no pude leer su ficha/);
  assert.match(kept('con una ficha sin fecha', (L) => { session(L, JOB, { updatedAt: 'ayer' }); }).unknown[0].why, /no dice en qué estado/);
  kept('con una ficha tocada después de lo que dice', (L) => {
    session(L, JOB, { updatedAt: '2020-01-01T00:00:00Z' });
    const recent = new Date(Date.now() + 71 * HOUR);
    fs.utimesSync(path.join(L.jobs, JOB, 'state.json'), recent, recent);
  });
  for (const state of ['done', 'stopped', 'failed']) {
    const L = place({ state });
    const copy = exported(L, 'copia');
    assert.strictEqual(pass(L).cleared.length, 1, state);
    assert.ok(!fs.existsSync(copy), state);
  }
});

test('S6 la carpeta en uso, la cambiada hace poco y la que otra sesión necesita para volver quedan', () => {
  const L = place();
  const copy = exported(L, 'copia');
  const whole = () => assert.deepStrictEqual(contents(copy), Object.fromEntries(Object.entries(UPLOADED)));
  assert.strictEqual(pass(L, { live: () => [path.join(copy, 'src')] }).inUse, 1);
  whole();
  assert.match(pass(L, { live: () => null }).unknown[0].why, /procesos vivos/);
  whole();
  assert.strictEqual(pass(L, { free: () => false }).inUse, 1, 'en Windows, el sistema no deja cambiarle el nombre');
  whole();
  // un archivo de adentro cambió dentro del plazo
  const recent = new Date(Date.now() + 71 * HOUR);
  fs.utimesSync(path.join(copy, 'src', 'a.js'), recent, recent);
  assert.strictEqual(pass(L).inUse, 1);
  whole();
  const old = new Date(Date.now() - HOUR);
  fs.utimesSync(path.join(copy, 'src', 'a.js'), old, old);
  // la carpeta de trabajo de otra sesión, y la que nombra una de sus opciones
  session(L, 'bbbbbbbb', { state: 'stopped', cwd: path.join(copy, 'src') });
  assert.strictEqual(pass(L).inUse, 1);
  whole();
  session(L, 'bbbbbbbb', { state: 'stopped', respawnFlags: [`--plugin-dir=${copy}`] });
  assert.strictEqual(pass(L).inUse, 1);
  whole();
  session(L, 'bbbbbbbb', { state: 'stopped' });
  // la sesión volvió a arrancar mientras se miraba
  const wakes = (repo, args) => { session(L, JOB, { state: 'working' }); const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: house.env, windowsHide: true }); return { ok: r.status === 0, status: r.status, out: r.stdout }; };
  assert.strictEqual(pass(L, { git: wakes }).inUse, 1);
  whole();
  session(L, JOB);
  assert.strictEqual(pass(L).cleared.length, 1, 'sin nada de eso, se va');
  assert.ok(!fs.existsSync(copy));
});

test('S7 una carpeta que no se deja leer, un enlace y lo que otro alcanza no se tocan', { skip: WIN || ROOT_USER }, () => {
  const L = place();
  const copy = exported(L, 'copia');
  fs.chmodSync(path.join(copy, 'src'), 0o300);
  try {
    assert.match(pass(L).unknown[0].why, /no pude leer src/);
  } finally { fs.chmodSync(path.join(copy, 'src'), 0o755); }
  assert.ok(fs.existsSync(path.join(copy, 'guides', 'leer.md')));
  // una carpeta donde otro escribe
  fs.chmodSync(copy, 0o777);
  pass(L);
  assert.ok(fs.existsSync(path.join(copy, 'guides', 'leer.md')));
  fs.chmodSync(copy, 0o700);
  // el `tmp` donde otro escribe: podría cambiar una carpeta por un enlace mientras se borra
  fs.chmodSync(L.tmp, 0o777);
  assert.strictEqual(pass(L).checked, 0);
  fs.chmodSync(L.tmp, 0o700);
  assert.ok(fs.existsSync(path.join(copy, 'guides', 'leer.md')));
  // que escriba el grupo propio del usuario, el de su mismo número, no es que escriba otro
  assert.deepStrictEqual([[0o775, 1000], [0o775, 20], [0o757, 1000], [0o755, 20]].map(([mode, gid]) => othersWrite({ mode, gid }, 1000)), [false, true, true, false]);
  // un `tmp` que es un enlace a otro lado
  const outside = path.join(L.base, 'afuera');
  fs.renameSync(L.tmp, outside);
  fs.symlinkSync(outside, L.tmp);
  assert.deepStrictEqual(pass(L).cleared, []);
  assert.ok(fs.existsSync(path.join(outside, 'copia', 'src', 'a.js')));
  fs.unlinkSync(L.tmp);
  fs.renameSync(outside, L.tmp);
  // un enlace de adentro: se saca el enlace si está subido, nunca lo que apunta
  const target = path.join(L.base, 'destino');
  write(path.join(target, 'x.txt'), 'uno\n');
  fs.symlinkSync(target, path.join(copy, 'enlace'));
  pass(L);
  assert.ok(fs.existsSync(path.join(target, 'x.txt')));
  assert.ok(fs.lstatSync(path.join(copy, 'enlace')).isSymbolicLink(), 'un enlace que no está en un servidor queda');
});

test('S8 un parche no se borra nunca, tampoco uno que está en el servidor', () => {
  const L = place({ files: { ...UPLOADED, 'x.patch': 'parche\n', 'sub/y.DIFF': 'parche\n' } });
  const copy = exported(L, 'copia', { 'x.patch': 'parche\n', 'sub/y.DIFF': 'parche\n' });
  const res = pass(L);
  assert.deepStrictEqual(Object.keys(contents(copy)).sort(), [NOTE, 'sub/y.DIFF', 'x.patch'].sort());
  assert.strictEqual(res.kept[0].files.length, 2);
  // un parche propio adentro de una copia que se recorta
  const trimmed = exported(L, 'recortada', { 'notas/arreglo.patch': '--- a/src/a.js\n+++ b/src/a.js\n' });
  pass(L);
  assert.deepStrictEqual(contents(trimmed)['notas/arreglo.patch'], '--- a/src/a.js\n+++ b/src/a.js\n');
  assert.ok(!fs.existsSync(path.join(trimmed, 'src', 'a.js')));
  const dir = cloned(L, 'clon');
  write(path.join(dir, '.git', 'info', 'mio.patch'), 'parche\n');
  assert.match(pass(L).kept.find((k) => k.path === dir).why.join(), /parche adentro/);
  assert.ok(fs.existsSync(path.join(dir, '.git', 'info', 'mio.patch')));
});

test('S9 el `.git` con algo propio queda, con su contenido legible', () => {
  const commit = (dir, name) => { write(path.join(dir, name), `${name}\n`); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', name); };
  const cases = {
    'un commit sin subir': [(d) => commit(d, 'propio.js'), /1 commit sin subir/, (d) => git(d, 'show', 'HEAD:propio.js')],
    'commits en otra rama': [(d) => { git(d, 'checkout', '-q', '-b', 'otra'); commit(d, 'x.js'); commit(d, 'y.js'); git(d, 'checkout', '-q', 'main'); }, /2 commits sin subir/, (d) => git(d, 'show', 'otra:y.js')],
    'un commit suelto, que sólo está en el registro': [(d) => { git(d, 'checkout', '-q', '--detach'); commit(d, 'suelto.js'); git(d, 'checkout', '-q', 'main'); }, /1 commit sin subir/, (d) => git(d, 'show', 'HEAD@{1}:suelto.js')],
    'algo guardado con stash': [(d) => { write(path.join(d, 'src', 'a.js'), 'guardado\n'); git(d, 'stash'); }, /commits? sin subir/, (d) => git(d, 'show', 'stash@{0}:src/a.js')],
    'algo preparado y después cambiado': [(d) => { write(path.join(d, 'src', 'a.js'), 'preparado\n'); git(d, 'add', '-A'); write(path.join(d, 'src', 'a.js'), 'cambiado\n'); }, /preparado para un commit/, (d) => git(d, 'show', ':src/a.js')],
    'una mezcla a medias': [(d) => fs.writeFileSync(path.join(d, '.git', 'MERGE_HEAD'), `${git(d, 'rev-parse', 'HEAD')}\n`), /no es de git: MERGE_HEAD/, () => {}],
    'un gancho propio': [(d) => write(path.join(d, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\n'), /no es de git: hooks\/pre-commit/, () => {}],
    'una nota adentro': [(d) => write(path.join(d, '.git', 'mi-nota.txt'), 'nota\n'), /no es de git: mi-nota\.txt/, () => {}],
    'otra carpeta de trabajo que depende de él': [(d, L) => git(d, 'worktree', 'add', '-q', '--detach', path.join(L.base, 'otra-carpeta')), /otra carpeta de trabajo depende/, (d, L) => git(path.join(L.base, 'otra-carpeta'), 'status')],
    'otro clon que usa sus objetos': [(d, L) => git(L.base, 'clone', '-q', '--shared', d, path.join(L.tmp, 'prestado')), /otro clon usa sus objetos/, () => {}],
  };
  for (const [name, [prepare, why, legible]] of Object.entries(cases)) {
    const L = place();
    const copy = cloned(L, 'copia');
    prepare(copy, L);
    const res = pass(L);
    const said = res.kept.find((k) => k.path === copy);
    assert.ok(said, `${name}: ${JSON.stringify(res)}`);
    assert.match(said.why.join(), why, name);
    assert.ok(fs.existsSync(path.join(copy, '.git', 'HEAD')), `${name}: el .git queda`);
    legible(copy, L);
    assert.ok(!fs.existsSync(path.join(copy, 'src', 'b.js')), `${name}: lo subido se saca igual`);
  }
});

test('S9b un archivo cambiado queda siempre, aunque ese contenido exista en el servidor; sin ningún commit, manda el contenido', () => {
  const L = place({ files: { ...UPLOADED, 'src/viejo.js': 'uno, de otra época\n' } });
  const copy = cloned(L, 'copia');
  // todo lo de acá abajo tiene un contenido que está en el servidor: cambiado, agregado, preparado y movido
  write(path.join(copy, 'src', 'a.js'), 'uno, de otra época\n');
  write(path.join(copy, 'nuevo.js'), 'dos\n');
  write(path.join(copy, 'carpeta', 'con espacio.js'), 'dos\n');
  write(path.join(copy, 'src', 'preparado.js'), 'uno\n');
  git(copy, 'add', 'src/preparado.js');
  git(copy, 'mv', 'guides/leer.md', 'guides/movido.md');
  const own = ['carpeta/con espacio.js', 'guides/movido.md', 'nuevo.js', 'src/a.js', 'src/preparado.js'];
  const before = contents(copy);
  const res = pass(L);
  assert.deepStrictEqual(res.kept[0].files.map((f) => f.split(path.sep).join('/')).sort(), own, JSON.stringify(res));
  const after = contents(copy);
  assert.deepStrictEqual(Object.keys(after).sort(), [NOTE, ...own].sort());
  for (const n of own) assert.strictEqual(after[n], before[n], n);
  assert.ok(!fs.existsSync(path.join(copy, '.git')), 'sus commits están en el servidor');
  // una carpeta de trabajo, igual
  const linked = path.join(L.tmp, 'trabajo');
  git(L.clone, 'worktree', 'add', '-q', '--detach', linked);
  if (!WIN) fs.chmodSync(linked, 0o700);
  write(path.join(linked, 'src', 'a.js'), 'uno, de otra época\n');
  pass(L);
  assert.deepStrictEqual(Object.keys(contents(linked)).sort(), [NOTE, 'src/a.js'].sort());
  // `git init` y `git add`, sin commits: para git todo es nuevo, y no hay contra qué comparar
  const init = exported(L, 'sin-commits', { 'propio.js': 'propio\n' });
  git(init, 'init', '-q', '-b', 'main');
  git(init, 'add', '-A');
  pass(L);
  assert.deepStrictEqual(Object.keys(contents(init)).sort(), [NOTE, 'propio.js'].sort());
  // si git no puede decir qué cambió, la copia queda entera
  const other = cloned(L, 'otra');
  const refuses = (repo, args) => { const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: L.env, windowsHide: true }); return { ok: r.status === 0 && args[0] !== 'status', status: r.status, out: r.stdout }; };
  assert.match(pass(L, { git: refuses }).unknown.find((u) => u.path === other).why, /git no contesta/);
  assert.ok(fs.existsSync(path.join(other, 'src', 'b.js')));
});

test('S9c la nota dice en qué commit y en qué ramas estaba la copia, y por qué quedó su .git', () => {
  const L = place();
  const gone = cloned(L, 'copia');
  git(gone, 'branch', 'wt/idea');
  write(path.join(gone, 'propio.js'), 'propio\n');
  const head = git(gone, 'rev-parse', 'HEAD');
  const stays = cloned(L, 'con-historial');
  git(stays, 'checkout', '-q', '-b', 'wt/propia');
  write(path.join(stays, 'x.js'), 'x\n');
  git(stays, 'add', '-A');
  git(stays, 'commit', '-q', '-m', 'el por qué de este cambio');
  pass(L);
  assert.ok(!fs.existsSync(path.join(gone, '.git')));
  const note = fs.readFileSync(path.join(gone, NOTE), 'utf8');
  assert.ok(note.includes(`Estaba en el commit ${head}`) && note.includes(`wt/idea ${head}`) && note.includes(`main ${head}`), note);
  assert.match(fs.readFileSync(path.join(stays, NOTE), 'utf8'), /Su carpeta \.git quedó entera: 1 commit sin subir\./);
  assert.match(git(stays, 'log', '-1', '--format=%s', 'wt/propia'), /el por qué de este cambio/);
  // con el .git adentro, git también la rearma
  git(stays, 'checkout', '-q', '-f', 'wt/propia');
  assert.strictEqual(contents(stays)['src/a.js'], 'uno\n');
});

test('S9d una pasada que no llega al final dice por dónde seguir, y la siguiente empieza ahí y da la vuelta', () => {
  const L = place();
  const ids = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc'];
  const copies = ids.map((id) => {
    session(L, id);
    const dir = path.join(L.jobs, id, 'tmp', 'copia');
    for (const [n, t] of Object.entries(UPLOADED)) write(path.join(dir, n), t);
    if (!WIN) fs.chmodSync(dir, 0o700);
    return dir;
  });
  // el tiempo se acaba justo antes de borrar la copia de la sesión `at`
  const cutAt = (at, from) => {
    const clock = Date.now;
    let over = false;
    const gitCuts = (repo, args) => { const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: L.env, windowsHide: true }); return { ok: r.status === 0, status: r.status, out: r.stdout }; };
    try {
      Date.now = () => clock() + (over ? HOUR : 0);
      return pass(L, { from, git: gitCuts, deadline: clock() + 60 * 1000, now: clock() + 72 * HOUR, free: (p) => { if (p === copies[at]) over = true; return true; } });
    } finally { Date.now = clock; }
  };
  const first = cutAt(1, null);
  assert.deepStrictEqual([first.cleared.map((c) => c.path), first.next], [[copies[0]], 'bbbbbbbb'], JSON.stringify(first));
  assert.strictEqual(cutAt(1, 'bbbbbbbb').next, 'cccccccc', 'si la primera se come la pasada entera, la próxima sigue por la de al lado');
  const last = pass(L, { from: 'cccccccc' });
  assert.deepStrictEqual([last.cleared.map((c) => c.path), last.next], [[copies[2], copies[1]], null], 'empieza donde le dijeron y da la vuelta');
  assert.strictEqual(pass(L, { from: 'ffffffff' }).next, null, 'una que ya no está no rompe nada');
});

test('S10 si git no contesta sobre un repo de la copia, la copia queda entera; si uno queda, quedan todos', () => {
  const L = place();
  const broken = exported(L, 'rota');
  write(path.join(broken, '.git'), 'gitdir: /no/existe\n');
  const before = contents(broken);
  assert.match(pass(L).unknown[0].why, /git no contesta en su raíz/);
  assert.deepStrictEqual(contents(broken), before);
  fs.rmSync(broken, { recursive: true });
  // un repo de adentro con un commit propio protege también al de afuera
  const copy = cloned(L, 'copia');
  const nested = path.join(copy, 'adentro');
  fs.mkdirSync(nested);
  git(nested, 'init', '-q', '-b', 'main');
  write(path.join(nested, 'n.js'), 'n\n');
  git(nested, 'add', '-A');
  git(nested, 'commit', '-q', '-m', 'n');
  const res = pass(L);
  assert.match(res.kept[0].why.join(), /adentro.\.git: 1 commit sin subir/);
  assert.ok(fs.existsSync(path.join(copy, '.git', 'HEAD')) && fs.existsSync(path.join(nested, '.git', 'HEAD')));
});

test('S11 la carpeta de trabajo de un repo: limpia se va y el repo sigue sano; con un commit suelto o marcada, su `.git` queda', () => {
  const L = place();
  const linked = path.join(L.tmp, 'trabajo');
  const add = () => { git(L.clone, 'worktree', 'prune'); git(L.clone, 'worktree', 'add', '-q', '--detach', linked); if (!WIN) fs.chmodSync(linked, 0o700); };
  add();
  assert.strictEqual(pass(L).cleared.length, 1);
  assert.ok(!fs.existsSync(linked));
  git(L.clone, 'fsck');
  add();
  write(path.join(linked, 'suelto.js'), 'suelto\n');
  git(linked, 'add', '-A');
  git(linked, 'commit', '-q', '-m', 'suelto');
  assert.match(pass(L).kept[0].why.join(), /1 commit sin subir/);
  assert.strictEqual(git(linked, 'show', 'HEAD:suelto.js'), 'suelto');
  // y aunque ya no esté parada ahí: el commit suelto sólo lo nombra su registro
  git(linked, 'checkout', '-q', '-f', '--detach', 'main');
  assert.match(pass(L).kept[0].why.join(), /1 commit sin subir/);
  assert.strictEqual(git(linked, 'show', 'HEAD@{1}:suelto.js'), 'suelto');
  fs.rmSync(linked, { recursive: true, force: true });
  add();
  git(L.clone, 'worktree', 'lock', linked);
  assert.match(pass(L).kept[0].why.join(), /marcó para conservar/);
  assert.ok(fs.existsSync(path.join(linked, '.git')));
});

test('S12 la copia recortada queda con la nota, y la nota alcanza para rearmarla igual', () => {
  const files = { ...UPLOADED, 'correr.sh': '#!/bin/sh\n', 'con espacio/ñandú.txt': 'ave\n', 'dos-renglones.txt': 'uno\ndos\n' };
  const L = place({ files });
  const copy = exported(L, 'copia', { 'propio.js': 'propio\n', 'dos-renglones.txt': 'uno\r\ndos\r\n', 'mezclados.txt': 'uno\r\ndos\n' }, files);
  if (!WIN) fs.chmodSync(path.join(copy, 'correr.sh'), 0o755);
  const before = contents(copy);
  const res = pass(L);
  assert.deepStrictEqual(Object.keys(contents(copy)).sort(), [NOTE, 'mezclados.txt', 'propio.js'].sort(), JSON.stringify(res));
  const note = fs.readFileSync(path.join(copy, NOTE), 'utf8');
  assert.match(note, /ya está guardado en un servidor: 8 archivos/);
  assert.ok(note.includes(`rebuild "${copy}"`) && note.includes(path.join(L.clone, '.git')), note);
  // el archivo que se volvió a crear después no se pisa
  write(path.join(copy, 'src', 'a.js'), 'nuevo\n');
  const r = spawnSync(process.execPath, [LIB, 'rebuild', copy], { encoding: 'utf8', env: house.env, windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /Puse 7 archivos; 1 ya estaban/);
  const after = contents(copy);
  delete after[NOTE];
  assert.deepStrictEqual(after, { ...before, 'src/a.js': 'nuevo\n' });
  if (!WIN) assert.ok(fs.statSync(path.join(copy, 'correr.sh')).mode & 0o100, 'sigue siendo ejecutable');
  // sin el clon, lo dice y no inventa; con otro clon, sí
  fs.rmSync(path.join(copy, 'src'), { recursive: true });
  const none = rebuild(copy, { repos: [] });
  assert.deepStrictEqual([none.restored, none.missing.length], [0, 2]);
  assert.strictEqual(rebuild(copy, { repos: [L.clone] }).restored, 2);
  // una nota tocada a mano no escribe afuera de la copia
  fs.appendFileSync(path.join(copy, NOTE), `100644 ${blobId(Buffer.from('uno\n'))}\t../afuera.txt\n`);
  assert.deepStrictEqual(rebuild(copy, { repos: [L.clone] }).missing, ['../afuera.txt']);
  assert.ok(!fs.existsSync(path.join(L.tmp, 'afuera.txt')));
});

test('S13 una pasada cortada en cualquier punto se rearma igual, y la siguiente termina', () => {
  for (let cut = 0; cut <= 5; cut++) {
    const L = place();
    const copy = exported(L, 'copia', { 'propio.js': 'propio\n' });
    const before = contents(copy);
    const original = fs.unlinkSync;
    let done = 0;
    try {
      fs.unlinkSync = (p) => { if (String(p).startsWith(copy) && done++ >= cut) throw Object.assign(new Error('cortada'), { code: 'EIO' }); return original(p); };
      pass(L);
    } finally { fs.unlinkSync = original; }
    const half = contents(copy);
    assert.strictEqual(half['propio.js'], 'propio\n', `corte ${cut}`);
    const again = path.join(L.base, 'rearmada');
    fs.cpSync(copy, again, { recursive: true });
    rebuild(again, { repos: [L.clone] });
    const whole = contents(again);
    delete whole[NOTE];
    assert.deepStrictEqual(whole, before, `corte ${cut}: se rearma igual`);
    pass(L);
    assert.deepStrictEqual(Object.keys(contents(copy)).sort(), [NOTE, 'propio.js'].sort(), `corte ${cut}: la siguiente termina`);
    rebuild(copy, { repos: [L.clone] });
    const last = contents(copy);
    delete last[NOTE];
    assert.deepStrictEqual(last, before, `corte ${cut}: y la nota sigue completa`);
  }
});

test('S13b una copia sin nada propio, cortada a la mitad, se reconoce y la próxima pasada la termina; un paquete bajado no es una copia', () => {
  const L = place();
  const copy = exported(L, 'copia');
  write(path.join(L.tmp, 'laboratorio', 'node_modules', 'paquete', '.gitignore'), 'node_modules\n');
  const original = fs.unlinkSync;
  let done = 0;
  try {
    fs.unlinkSync = (p) => { if (String(p).startsWith(copy) && done++ >= 1) throw Object.assign(new Error('cortada'), { code: 'EIO' }); return original(p); };
    pass(L);
  } finally { fs.unlinkSync = original; }
  assert.ok(fs.existsSync(path.join(copy, '.gitignore')), 'lo que dice que es una copia se borra al final');
  const res = pass(L);
  assert.ok(!fs.existsSync(copy));
  assert.strictEqual(res.checked, 1, 'el paquete no se mira');
  assert.ok(fs.existsSync(path.join(L.tmp, 'laboratorio', 'node_modules', 'paquete', '.gitignore')));
});

test('S14 sin poder escribir la nota no se borra nada; el archivo que cambió después de mirarlo queda', () => {
  const L = place();
  const copy = exported(L, 'copia', { 'propio.js': 'propio\n' });
  // el lugar de la nota lo ocupa una carpeta
  write(path.join(copy, NOTE, 'x.txt'), 'x\n');
  const before = contents(copy);
  assert.match(pass(L).unknown[0].why, /no pude escribir su nota/);
  assert.deepStrictEqual(contents(copy), before);
  fs.rmSync(path.join(copy, NOTE), { recursive: true });
  const changes = () => { write(path.join(copy, 'src', 'a.js'), 'cambió recién\n'); return []; };
  pass(L, { live: changes });
  assert.strictEqual(contents(copy)['src/a.js'], 'cambió recién\n');
  assert.ok(!fs.existsSync(path.join(copy, 'src', 'b.js')));
});

/** Un `.tar` armado a mano: `[{ name, type, body, link, pax }]`. */
function tarOf(entries, { end = true, tail = null } = {}) {
  const block = (name, type, body, link = '') => {
    const h = Buffer.alloc(512);
    h.write(name.slice(0, 100), 0); h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124); h.write('00000000000\0', 136); h.write('        ', 148);
    h.write(type, 156); h.write(link, 157); h.write('ustar\0' + '00', 257);
    h.write(`${h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 148);
    return Buffer.concat([h, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
  };
  const pair = (k, v) => { let n = `${k}=${v}\n`.length + 1; while (`${n} ${k}=${v}\n`.length !== n) n++; return `${n} ${k}=${v}\n`; };
  const out = [];
  for (const e of entries) {
    if (e.pax) out.push(block('pax', 'x', Buffer.from(Object.entries(e.pax).map(([k, v]) => pair(k, v)).join(''))));
    if (e.long) out.push(block('././@LongLink', 'L', Buffer.from(`${e.long}\0`)));
    out.push(block(e.name, e.type || '0', Buffer.from(e.body || ''), e.link));
  }
  if (end) out.push(Buffer.alloc(1024));
  if (tail) out.push(tail);
  return Buffer.concat(out);
}

test('S15 un .tar se va sólo si todo lo de adentro está en un servidor; si no, queda entero y se dice qué falta', () => {
  const L = place();
  const tar = path.join(L.tmp, 'todo.tar');
  const again = () => git(L.clone, 'archive', '--format=tar', '-o', tar, 'HEAD');
  again();
  const res = pass(L);
  assert.deepStrictEqual(res.cleared.map((c) => c.path), [tar]);
  assert.ok(!fs.existsSync(tar));
  const known = { name: 'a.js', body: 'uno\n' };
  const long = `${'carpeta/'.repeat(20)}propio.js`;
  const cases = {
    'con un archivo propio': [tarOf([known, { name: 'propio.js', body: 'propio\n' }]), { kept: ['propio.js'] }],
    'con un nombre largo': [tarOf([known, { name: 'x', long, body: 'propio\n' }]), { kept: [long] }],
    'con un nombre largo en su cabecera': [tarOf([known, { name: 'x', pax: { path: long }, body: 'propio\n' }]), { kept: [long] }],
    'con un enlace propio': [tarOf([known, { name: 'enlace', type: '2', link: '/a/otro/lado' }]), { kept: ['enlace'] }],
    'cortado': [tarOf([known, known], { end: false }), { unknown: /está cortado/ }],
    'cortado en un archivo': [tarOf([known, { name: 'b', body: 'x'.repeat(600) }]).subarray(0, 1800), { unknown: /no se puede leer entero/ }],
    'con algo después del final': [tarOf([known], { tail: Buffer.concat([Buffer.from('propio'), Buffer.alloc(506)]) }), { unknown: /después del final/ }],
    'con un tipo que no se conoce': [tarOf([known, { name: 'raro', type: 'S', body: 'uno\n' }]), { unknown: /no es un archivo: raro/ }],
    'con datos que no se comprueban': [tarOf([{ ...known, pax: { 'SCHILY.xattr.user.nota': 'propia' } }]), { unknown: /no se comprueban/ }],
    'que no es un .tar': [Buffer.from('esto no es un paquete\n'.repeat(100)), { unknown: /no se puede leer entero/ }],
  };
  for (const [name, [buf, want]] of Object.entries(cases)) {
    fs.writeFileSync(tar, buf);
    const r = pass(L);
    assert.ok(fs.readFileSync(tar).equals(buf), `${name}: queda entero`);
    if (want.kept) assert.deepStrictEqual(r.kept[0].files, want.kept, name); else assert.match(r.unknown[0].why, want.unknown, name);
  }
  // el clon no contesta, el archivo está en uso, es reciente o la sesión sigue: queda
  again();
  for (const extra of [{ git: () => ({ ok: false, status: 1, out: '' }) }, { live: () => [tar] }, { now: Date.now() + HOUR }, { life: { ...LIFE(), jobs: new Set([JOB]) } }]) {
    pass(L, extra);
    assert.ok(fs.existsSync(tar), JSON.stringify(extra));
  }
  const recent = new Date(Date.now() + 71 * HOUR);
  fs.utimesSync(tar, recent, recent);
  assert.strictEqual(pass(L).inUse, 1, 'el que cambió dentro del plazo');
  assert.ok(fs.existsSync(tar));
  assert.deepStrictEqual(missingInTar(tar, new Set(), Date.now() - 1), { timeout: true });
  assert.strictEqual(pass(L, { minBytes: 5 * MB }).checked, 0, 'uno chico no se mira');
});

test('S16 con el tiempo agotado no se borra nada y se cuenta como pendiente', () => {
  const L = place();
  const copy = exported(L, 'copia');
  git(L.clone, 'archive', '--format=tar', '-o', path.join(L.tmp, 'todo.tar'), 'HEAD');
  const before = contents(L.jobs);
  const res = pass(L, { deadline: Date.now() - 1 });
  assert.ok(res.pending >= 2, JSON.stringify(res));
  assert.deepStrictEqual(contents(L.jobs), before);
  assert.ok(fs.existsSync(copy));
});

test('S17 hasWork: sólo hay algo para mirar con una sesión terminada hace más que el plazo y algo en su tmp', () => {
  const L = place();
  const at = { now: Date.now() + 72 * HOUR, uid: UID, othersWrite, life: LIFE() };
  assert.strictEqual(hasWork(L.jobs, at), false, 'sólo hay una nota suelta');
  exported(L, 'copia');
  assert.strictEqual(hasWork(L.jobs, at), true);
  assert.strictEqual(hasWork(L.jobs, { ...at, now: Date.now() }), false);
  assert.strictEqual(hasWork(path.join(L.base, 'no-existe'), at), false);
});

// ── el gancho como proceso ───────────────────────────────────────────────────────────────────────────────────────

const HEAVY = { ...UPLOADED, 'grande.txt': `${'renglón de relleno\n'.repeat(330000)}` };
function hook(L, args = [], env = {}) {
  // la sesión, vista desde la casa de prueba: sin ningún proceso vivo de Claude Code
  fs.mkdirSync(path.join(claudeDir(L.home), 'sessions'), { recursive: true });
  const roots = path.join(L.base, 'temporales');
  fs.mkdirSync(roots, { recursive: true, mode: 0o700 });
  return spawnSync(process.execPath, [HOOK, ...args], {
    cwd: L.base, encoding: 'utf8', windowsHide: true,
    env: { ...L.env, TYCON_TEMP_SWEEP: '', TYCON_EVAL_SANDBOX: '', TYCON_TEMP_SWEEP_HOURS: '', TYCON_TEMP_SWEEP_BACKGROUND: '', TYCON_DISK_NOTICE_TEST_DISK: '500000000000/1000000000000', TYCON_PROFILE: path.join(L.base, 'sin-perfil.json'), CLAUDE_PROJECT_DIR: '', TYCON_TEMP_SWEEP_ROOTS: roots, TYCON_TEMP_SWEEP_NOW: new Date(Date.now() + 72 * HOUR).toISOString(), ...env },
  });
}
const ends = (what, ok) => { for (let i = 0; i < 300 && !ok(); i++) wait(100); assert.ok(ok(), what); };

test('S18 el gancho: el arranque no espera, la pasada de fondo saca lo subido, y el próximo arranque lo dice una vez', () => {
  const L = place({ files: HEAVY });
  const copy = exported(L, 'copia', { 'propio.js': 'propio\n' }, HEAVY);
  const first = hook(L);
  assert.strictEqual(first.status, 0, first.stderr);
  assert.strictEqual(first.stdout, '', 'el arranque no dice nada: todavía no miró');
  const said = path.join(stateDir(L.home), 'temp-sweep-background.json');
  ends('la pasada de fondo terminó', () => fs.existsSync(said));
  assert.deepStrictEqual(Object.keys(contents(copy)).sort(), [NOTE, 'propio.js'].sort());
  const second = hook(L);
  assert.match(second.stdout, /copias de prueba de sesiones terminadas: saqué \d+(,\d)? MB que ya están en un servidor, de 1/);
  assert.match(second.stdout, /queda lo que no está en ningún servidor: .*copia \(1 archivo: propio\.js\)/);
  assert.strictEqual(hook(L).stdout, '', 'una sola vez');
});

test('S19 --copies sólo lista: ni la copia, ni el sello, ni la nota; y lo dice', () => {
  const L = place({ files: HEAVY });
  exported(L, 'copia', { 'propio.js': 'propio\n' }, HEAVY);
  const before = contents(L.home);
  const r = hook(L, ['--copies']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Sólo miré: no borré nada\.\n/);
  assert.match(r.stdout, /Se pueden sacar 6 MB, de 1: ya están en un servidor\./);
  assert.match(r.stdout, /· queda: .*copia \(1 archivo: propio\.js\)/);
  const main = git(L.clone, 'rev-parse', 'HEAD');
  assert.match(r.stdout, new RegExp(`· sale: .*copia, 6 MB\\. Comprobado contra .*clone.*: origin/main ${main}`), 'dice contra qué commit');
  // ni pidiendo que fuerce la pasada
  const j = JSON.parse(hook(L, ['--copies', '--json', '--force', '--continuation']).stdout);
  assert.strictEqual(j.cleared.length, 1);
  assert.deepStrictEqual(contents(L.home), before);
  assert.ok(!fs.existsSync(path.join(stateDir(L.home), 'temp-sweep-last-run')));
});

test('S19b el gancho guarda por dónde seguir y la próxima pasada empieza ahí', () => {
  const L = place({ files: HEAVY });
  exported(L, 'copia', {}, HEAVY);
  const next = path.join(stateDir(L.home), 'temp-sweep-copies.json');
  // sin tiempo: lo que quedó sin mirar se anota
  hook(L, ['--force', '--budget-seconds', '0'], { TYCON_TEMP_SWEEP_BACKGROUND: '0' });
  assert.strictEqual(JSON.parse(fs.readFileSync(next, 'utf8')).next, JOB);
  // dos sesiones, y la pasada empieza por la segunda
  session(L, 'bbbbbbbb');
  const other = path.join(L.jobs, 'bbbbbbbb', 'tmp', 'copia');
  fs.cpSync(path.join(L.tmp, 'copia'), other, { recursive: true });
  fs.writeFileSync(next, JSON.stringify({ ts: 1, next: 'bbbbbbbb' }));
  const j = JSON.parse(hook(L, ['--force', '--json']).stdout);
  assert.deepStrictEqual(j.copies.cleared.map((c) => path.basename(path.dirname(path.dirname(c.path)))), ['bbbbbbbb', JOB]);
  assert.strictEqual(JSON.parse(fs.readFileSync(next, 'utf8')).next, null, 'llegó al final');
});

test('S20 con menos de 10 GB libres la pasada vuelve a la hora; con más, al día siguiente', () => {
  const L = place({ files: HEAVY });
  const copy = exported(L, 'copia', {}, HEAVY);
  const stamp = path.join(stateDir(L.home), 'temp-sweep-last-run');
  const env = { TYCON_TEMP_SWEEP_BACKGROUND: '0' };
  const low = { ...env, TYCON_DISK_NOTICE_TEST_DISK: '9000000000/1000000000000' };
  const sealed = (hours) => { write(stamp, 'x\n'); const at = new Date(Date.now() - hours * HOUR); fs.utimesSync(stamp, at, at); };
  sealed(0.5);
  hook(L, [], low);
  assert.ok(fs.existsSync(copy), 'a la media hora, todavía no');
  sealed(2);
  hook(L, [], env);
  assert.ok(fs.existsSync(copy), 'con lugar, a las dos horas tampoco');
  hook(L, [], low);
  assert.ok(!fs.existsSync(copy), 'con el disco casi lleno, a las dos horas sí');
});

test('S21 los interruptores: apagado no mira nada; un simulacro no borra', () => {
  const L = place({ files: HEAVY });
  const copy = exported(L, 'copia', {}, HEAVY);
  for (const env of [{ TYCON_TEMP_SWEEP: '0' }, { TYCON_EVAL_SANDBOX: '1' }]) { hook(L, ['--force'], env); assert.ok(fs.existsSync(path.join(copy, 'src', 'a.js'))); }
  const r = hook(L, ['--force', '--dry-run']);
  assert.match(r.stdout, /se pueden sacar \d+(,\d)? MB que ya están en un servidor, de 1/);
  assert.ok(fs.existsSync(path.join(copy, 'src', 'a.js')));
  hook(L, ['--force']);
  assert.ok(!fs.existsSync(copy), 'y sin el simulacro, sí');
});
