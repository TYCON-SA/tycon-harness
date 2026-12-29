'use strict';
require('../../skills/tycon-pipeline/scripts/tests/lib/own-tmp.js');

/**
 * session-copies.test.js — de las copias de prueba de una sesión terminada se borra sólo lo que está en un servidor
 * (scripts/lib/session-copies.js y su lugar en scripts/hooks/temp-sweep.js).
 *
 * La prueba que manda es S1: un archivo que no está en ningún servidor sobrevive siempre, también con el clon
 * desactualizado, con un git que no contesta, sin clones o con un remoto que no es un servidor. Las demás prueban una
 * protección cada una: el estado de la sesión, el plazo, los procesos vivos, el `.git` con algo propio, los parches, los
 * `.tar`, la nota que rearma una copia recortada, el corte a la mitad y el gancho como proceso.
 *
 * Todo pasa en casas de prueba, con sesiones de mentira: nunca se mira la carpeta de sesiones de la máquina. «El servidor»
 * es un clon con un remoto de servidor inventado y su rama principal: nada sale a la red.
 *
 * Correr: node --test scripts/tests/session-copies.test.js
 */
// stable-data: «viejo» se arma corriendo para adelante la fecha contra la que mide la función; ningún caso compara contra una hora fija.
// reloj: la hora límite de la pasada es un parámetro de la función, siempre holgado o ya vencido; ningún caso afirma cuánto tarda.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { casaDePrueba } = require('../lib/lab-home.js');
const { systemBash } = require('./lib/real-shell.js');

const REPO = path.resolve(__dirname, '..', '..');
const HOOK = path.join(REPO, 'scripts', 'hooks', 'temp-sweep.js');
const { claudeDir, stateDir } = require(path.join(REPO, 'scripts', 'setup', 'harness', 'tycon-home.js'));
const { inspect, remove, othersWrite } = require(HOOK);
const { sweepCopies, NOTE } = require(path.join(REPO, 'scripts', 'lib', 'session-copies.js'));

const WIN = process.platform === 'win32';
const ROOT_USER = !WIN && process.getuid() === 0;
const HOUR = 60 * 60 * 1000;
const JOB = 'aaaaaaaa';
const SESSION = `${JOB}-0000-4000-8000-000000000001`;

const houses = [];
const newHouse = () => { const h = casaDePrueba('session-copies'); houses.push(h); return h; };
test.after(() => { for (const h of houses) h.limpiar(); });
const house = newHouse();
// los git que lanza la biblioteca en este proceso, sin la configuración de la máquina
Object.assign(process.env, { GIT_CONFIG_GLOBAL: house.gitconfig, GIT_CONFIG_NOSYSTEM: '1' });

const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const slash = (p) => p.split(path.sep).join('/');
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
      if (k.isDirectory()) walk(p); else out[slash(path.relative(dir, p))] = k.isSymbolicLink() ? `-> ${fs.readlinkSync(p)}` : fs.readFileSync(p, 'utf8');
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

const UPLOADED = { '.gitignore': 'node_modules\n', 'src/a.js': 'uno\n', 'src/b.js': 'dos\n', 'guides/leer.md': '# leer\n' };

/** Una casa de prueba nueva: el clon donde trabajó la sesión, con `files` en la rama principal del servidor, y una sesión terminada. */
function place({ files = UPLOADED, name = 'clone' } = {}) {
  const { dir: base, home, env } = newHouse();
  const clone = path.join(base, name);
  fs.mkdirSync(clone, { recursive: true });
  git(clone, 'init', '-q', '-b', 'main');
  for (const [name, text] of Object.entries(files)) write(path.join(clone, name), text);
  git(clone, 'add', '-A', '-f');
  git(clone, 'commit', '-q', '-m', 'uno');
  git(clone, 'remote', 'add', 'origin', 'https://servidor.example.invalid/acme/app.git');
  git(clone, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const jobs = path.join(claudeDir(home), 'jobs');
  const L = { base, clone, home, env, jobs, tmp: path.join(jobs, JOB, 'tmp') };
  session(L, JOB);
  return L;
}

/** Una sesión de fondo de mentira, con su ficha, su conversación y una nota suelta. */
function session(L, id, { state = 'done', cwd = L.clone, ...rest } = {}) {
  const dir = path.join(L.jobs, id);
  const now = new Date().toISOString();
  write(path.join(dir, 'state.json'), JSON.stringify({ state, sessionId: `${id}${SESSION.slice(8)}`, name: 'Prueba', cwd, updatedAt: now, createdAt: now, ...rest }));
  write(path.join(dir, 'timeline.jsonl'), '{}\n');
  write(path.join(dir, 'tmp', 'notas.md'), 'lo que aprendí\n');
  if (!WIN) for (const d of [L.jobs, dir, path.join(dir, 'tmp')]) fs.chmodSync(d, 0o700);
}

/** Una copia sin git en el `tmp` de la sesión: `files` más lo de `own`. */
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
  return sweepCopies({ jobsDir: L.jobs, now: Date.now() + 72 * HOUR, minBytes: 1, deadline: Date.now() + 60 * 1000, uid: WIN ? null : process.getuid(), life: LIFE(), live: () => [], erase: true, win: false, inspect, remove, othersWrite, free: () => true, ...extra });
}

/** Un git que contesta de verdad, salvo a lo que `refuses(args)` diga. */
const gitThat = (refuses) => (repo, args, { input, binary } = {}) => {
  if (refuses(args)) return null;
  const r = spawnSync('git', ['-C', repo, ...args], { input, encoding: binary ? 'buffer' : 'utf8', env: house.env, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
};

test('S1 un archivo que no está en ningún servidor sobrevive siempre', () => {
  const OWN = { 'src/arreglo.js': 'el arreglo que nadie guardó\n', 'src/a.js': 'uno, cambiado\n' };
  const commitOwn = (L) => { for (const [n, t] of Object.entries(OWN)) write(path.join(L.clone, n), t); git(L.clone, 'add', '-A'); git(L.clone, 'commit', '-q', '-m', 'dos'); };
  const asked = new Set();
  // `knows`: ¿se sabe qué está subido? Si no, la copia queda entera y se dice
  const cases = {
    'el clon al día': { knows: true, git: gitThat((a) => { asked.add(a.find((x) => !x.startsWith('--'))); return false; }) },
    'lo propio está sólo en una rama de trabajo subida': { knows: true, before: (L) => { git(L.clone, 'checkout', '-q', '-b', 'wt/x'); commitOwn(L); git(L.clone, 'update-ref', 'refs/remotes/origin/wt/x', 'HEAD'); } },
    'lo propio está commiteado en el clon y sin subir': { knows: true, before: commitOwn },
    'el clon está desactualizado: conoce sólo un commit viejo': { before: (L) => { git(L.clone, 'checkout', '-q', '--orphan', 'viejo'); git(L.clone, 'rm', '-rfq', '--cached', '.'); git(L.clone, 'commit', '-q', '--allow-empty', '-m', 'viejo'); git(L.clone, 'update-ref', 'refs/remotes/origin/main', 'HEAD'); } },
    'sin ningún clon': { before: (L) => fs.rmSync(L.clone, { recursive: true, force: true }) },
    'el clon está roto': { before: (L) => fs.rmSync(path.join(L.clone, '.git', 'objects'), { recursive: true, force: true }) },
    'el remoto del clon es una carpeta de la máquina': { before: (L) => git(L.clone, 'remote', 'set-url', 'origin', L.base) },
    'el clon no tiene remoto': { before: (L) => git(L.clone, 'remote', 'remove', 'origin') },
    'git no contesta nada': { git: () => null },
    'git no contesta la historia': { git: gitThat((a) => a[0] === 'rev-list') },
    'git no calcula las huellas': { git: gitThat((a) => a.includes('hash-object')) },
    'git contesta una huella de menos': { git: (repo, args, o) => { const out = gitThat(() => false)(repo, args, o); return args.includes('hash-object') ? out.slice(41) : out; } },
  };
  for (const [name, c] of Object.entries(cases)) {
    const L = place();
    const copy = exported(L, 'copia', OWN);
    if (c.before) c.before(L);
    const res = pass(L, c.git ? { git: c.git } : {});
    const left = contents(copy);
    for (const [n, text] of Object.entries(OWN)) assert.strictEqual(left[n], text, `${name}: ${n} queda como estaba`);
    if (c.knows) {
      assert.deepStrictEqual(res.kept.map((k) => k.files.map(slash).sort()), [Object.keys(OWN).sort()], `${name}: se nombra`);
      assert.ok(!left['src/b.js'], `${name}: lo subido se saca`);
    } else {
      assert.deepStrictEqual(left, { ...UPLOADED, ...OWN }, `${name}: queda entera`);
      assert.match(res.whole[0].why, /no sé de qué repo es|huella/, `${name}: se dice`);
    }
  }
  // sin red da lo mismo: sólo se le pregunta a git por lo que ya está en la máquina
  assert.deepStrictEqual([...asked].filter((v) => !['config', 'rev-parse', 'rev-list', 'ls-files', 'hash-object'].includes(v)), []);
});

// 🔴 Falla con: a un clon le faltan objetos viejos, y sus copias salen como «no sé de qué repo es», que manda a buscar mal
test('S1b un clon que no se puede leer entero se nombra, no se toca, y los demás siguen sirviendo', () => {
  const L = place();
  const copy = exported(L, 'copia');
  const other = place({ files: { '.gitignore': 'x\n', 'otro.js': 'otro repo\n' } });
  session(L, 'bbbbbbbb', { cwd: other.clone });
  const fine = exported(L, 'del-otro', {}, { '.gitignore': 'x\n', 'otro.js': 'otro repo\n' });
  const tree = git(L.clone, 'rev-parse', 'HEAD^{tree}');
  fs.rmSync(path.join(L.clone, '.git', 'objects', tree.slice(0, 2), tree.slice(2)), { force: true });
  const res = pass(L);
  assert.deepStrictEqual(res.whole.map((w) => w.path), [copy]);
  assert.ok(res.whole[0].why.startsWith(`no pude leer el clon ${git(L.clone, 'rev-parse', '--path-format=absolute', '--git-common-dir')}`), res.whole[0].why);
  assert.deepStrictEqual(contents(copy), UPLOADED);
  assert.ok(!fs.existsSync(fine));
});

test('S2 la copia de otro repo queda entera y se dice, aunque repita algún archivo y diga que está subida', () => {
  const L = place({ files: { ...UPLOADED, LICENSE: 'la licencia que usan todos\n' } });
  const other = { LICENSE: 'la licencia que usan todos\n', '.gitignore': 'build\n', 'main.c': 'int main;\n', 'util.c': 'int util;\n' };
  const dir = exported(L, 'afuera', {}, other);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'de otro');
  git(dir, 'remote', 'add', 'origin', 'https://otro.example.invalid/x/y.git');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const loose = exported(L, 'afuera-sin-git', {}, other);
  const res = pass(L);
  assert.deepStrictEqual([contents(dir), contents(loose)], [other, other]);
  assert.deepStrictEqual([res.cleared, res.whole.map((w) => /no sé de qué repo es/.test(w.why))], [[], [true, true]]);
  // si una sesión trabajó en un clon de ese repo, sí se sabe, y dice contra qué commit lo comprobó
  const clone = path.join(L.base, 'su-clon');
  git(L.base, 'clone', '-q', dir, clone);
  git(clone, 'remote', 'set-url', 'origin', 'https://otro.example.invalid/x/y.git');
  session(L, 'cccccccc', { cwd: clone });
  const again = pass(L);
  assert.deepStrictEqual(again.cleared.map((c) => c.against), Array(2).fill(`${git(clone, 'rev-parse', '--path-format=absolute', '--git-common-dir')}, commit ${git(clone, 'rev-parse', 'HEAD')}`));
  assert.ok(!fs.existsSync(dir) && !fs.existsSync(loose));
});

test('S3 una copia con todo subido se va entera; las notas, los sueltos, la ficha y la conversación quedan', () => {
  const L = place();
  const copy = exported(L, 'copia');
  const withGit = cloned(L, 'clon');
  const inner = path.join(L.tmp, 'revision', 'arbol');
  for (const [n, t] of Object.entries(UPLOADED)) write(path.join(inner, n), t);
  write(path.join(L.tmp, 'revision', 'informe.md'), 'lo que vi\n');
  // no son copias, aunque su contenido esté en un servidor
  write(path.join(L.tmp, 'capturas', 'a.log'), 'uno\n');
  write(path.join(L.tmp, 'laboratorio', 'node_modules', 'paquete', '.gitignore'), 'node_modules\n');
  if (!WIN) for (const n of ['revision', 'capturas', 'laboratorio']) fs.chmodSync(path.join(L.tmp, n), 0o700);
  const files = ['state.json', 'timeline.jsonl', 'tmp/notas.md'].map((n) => path.join(L.jobs, JOB, n));
  const before = files.map((f) => [fs.readFileSync(f, 'utf8'), fs.statSync(f).mtimeMs]);
  const res = pass(L);
  assert.deepStrictEqual(res.cleared.map((c) => slash(path.relative(L.tmp, c.path))).sort(), ['clon', 'copia', 'revision/arbol'], JSON.stringify(res));
  assert.deepStrictEqual([res.kept, res.whole], [[], []]);
  for (const d of [copy, withGit, inner]) assert.ok(!fs.existsSync(d), `${d} se va`);
  assert.deepStrictEqual(contents(L.tmp), { 'notas.md': 'lo que aprendí\n', 'revision/informe.md': 'lo que vi\n', 'capturas/a.log': 'uno\n', 'laboratorio/node_modules/paquete/.gitignore': 'node_modules\n' });
  assert.deepStrictEqual(files.map((f) => [fs.readFileSync(f, 'utf8'), fs.statSync(f).mtimeMs]), before, 'lo que usa relaunch queda intacto');
});

test('S4 sin la marca de borrar sólo lista: no cambia nada, ni siquiera deja la nota', () => {
  const L = place();
  exported(L, 'copia', { 'propio.js': 'propio\n' });
  cloned(L, 'clon');
  git(L.clone, 'archive', '--format=tar', '-o', path.join(L.tmp, 'todo.tar'), 'HEAD');
  const before = contents(L.jobs);
  for (const erase of [undefined, false, 'si', 1]) {
    assert.strictEqual(pass(L, { erase }).cleared.length, 3);
    assert.deepStrictEqual(contents(L.jobs), before, `con erase ${erase}`);
    assert.ok(fs.existsSync(path.join(L.tmp, 'clon', '.git', 'HEAD')));
  }
});

test('S5 sólo sesiones terminadas, hace más de dos días y sin nada vivo', () => {
  const kept = (name, prepare, extra = {}) => {
    const L = place();
    const copy = exported(L, 'copia');
    if (prepare) prepare(L);
    const res = pass(L, extra);
    assert.deepStrictEqual([contents(copy), res.cleared], [UPLOADED, []], `${name}: queda`);
    return res;
  };
  for (const state of ['working', 'blocked', 'idle', '']) kept(`estado «${state}»`, (L) => session(L, JOB, { state }));
  kept('terminada hace 47 horas', null, { now: Date.now() + 47 * HOUR });
  kept('un plazo más corto que dos días no vale', null, { now: Date.now() + 30 * HOUR, idleMs: HOUR });
  kept('un plazo más largo sí', null, { idleMs: 96 * HOUR });
  kept('con un proceso vivo de la sesión', null, { life: { ...LIFE(), alive: new Set([SESSION]) } });
  kept('con un proceso vivo de su trabajo de fondo', null, { life: { ...LIFE(), jobs: new Set([JOB]) } });
  kept('con un marcador abierto', null, { life: { ...LIFE(), open: new Set([SESSION]) } });
  assert.match(kept('sin poder leer las sesiones', null, { life: { ...LIFE(), error: 'no pude leer las sesiones' } }).blocked, /no pude leer/);
  assert.match(kept('con la ficha rota', (L) => write(path.join(L.jobs, JOB, 'state.json'), '{ a medias')).whole[0].why, /no pude leer su ficha/);
  assert.match(kept('con una ficha sin fecha', (L) => session(L, JOB, { updatedAt: 'ayer' })).whole[0].why, /no pude leer su ficha/);
  kept('con una ficha tocada después de lo que dice', (L) => {
    session(L, JOB, { updatedAt: '2020-01-01T00:00:00Z' });
    const recent = new Date(Date.now() + 71 * HOUR);
    fs.utimesSync(path.join(L.jobs, JOB, 'state.json'), recent, recent);
  });
  for (const state of ['done', 'stopped', 'failed']) {
    const L = place();
    session(L, JOB, { state });
    const copy = exported(L, 'copia');
    pass(L);
    assert.ok(!fs.existsSync(copy), state);
  }
});

test('S6 la carpeta en uso, la cambiada hace poco y la que otra sesión necesita para volver quedan', () => {
  const L = place();
  const copy = exported(L, 'copia');
  const stays = (name, extra) => { const r = pass(L, extra); assert.deepStrictEqual(contents(copy), UPLOADED, name); return r; };
  assert.strictEqual(stays('un proceso adentro', { live: () => [path.join(copy, 'src')] }).inUse, 1);
  assert.match(stays('sin saber qué usan los procesos', { live: () => null }).whole[0].why, /procesos vivos/);
  assert.strictEqual(stays('en Windows, el sistema no deja cambiarle el nombre', { free: () => false }).inUse, 1);
  const recent = new Date(Date.now() + 71 * HOUR);
  fs.utimesSync(path.join(copy, 'src', 'a.js'), recent, recent);
  assert.strictEqual(stays('un archivo de adentro cambió dentro del plazo').inUse, 1);
  const old = new Date(Date.now() - HOUR);
  fs.utimesSync(path.join(copy, 'src', 'a.js'), old, old);
  session(L, 'bbbbbbbb', { state: 'stopped', cwd: path.join(copy, 'src') });
  assert.strictEqual(stays('la carpeta de trabajo de otra sesión').inUse, 1);
  session(L, 'bbbbbbbb', { state: 'stopped' });
  assert.strictEqual(stays('la sesión volvió a arrancar mientras se miraba', { git: gitThat(() => { session(L, JOB, { state: 'working' }); return false; }) }).inUse, 1);
  session(L, JOB);
  // el archivo que cambió después de mirarlo queda, y lo demás se va
  pass(L, { live: () => { write(path.join(copy, 'src', 'a.js'), 'cambió recién\n'); return []; } });
  assert.deepStrictEqual([Object.keys(contents(copy)).sort(), contents(copy)['src/a.js']], [[NOTE, 'src/a.js'], 'cambió recién\n']);
});

test('S7 una carpeta que no se deja leer, un enlace y lo que otro alcanza no se tocan', { skip: WIN || ROOT_USER }, () => {
  const L = place();
  const copy = exported(L, 'copia');
  const whole = (name) => assert.deepStrictEqual(contents(copy), UPLOADED, name);
  fs.chmodSync(path.join(copy, 'src'), 0o300);
  try { assert.match(pass(L).whole[0].why, /no pude leer/); } finally { fs.chmodSync(path.join(copy, 'src'), 0o755); }
  whole('una carpeta ilegible');
  for (const dir of [copy, L.tmp]) {
    fs.chmodSync(dir, 0o777);
    pass(L);
    fs.chmodSync(dir, 0o700);
    whole('otro escribe ahí');
  }
  // otro llega a la copia, y puede escribir en una carpeta de adentro
  fs.chmodSync(copy, 0o755);
  fs.chmodSync(path.join(copy, 'src'), 0o777);
  assert.match(pass(L).whole[0].why, /otro usuario puede escribir ahí/);
  whole('otro escribe adentro');
  fs.chmodSync(path.join(copy, 'src'), 0o755);
  // que escriba el grupo propio del usuario, el de su mismo número, no es que escriba otro
  assert.deepStrictEqual([[0o775, 1000], [0o775, 20], [0o757, 1000], [0o755, 20]].map(([mode, gid]) => othersWrite({ mode, gid }, 1000)), [false, true, true, false]);
  const outside = path.join(L.base, 'afuera');
  fs.renameSync(L.tmp, outside);
  fs.symlinkSync(outside, L.tmp);
  assert.deepStrictEqual(pass(L).cleared, []);
  fs.unlinkSync(L.tmp);
  fs.renameSync(outside, L.tmp);
  whole('un tmp que es un enlace');
  // un enlace de adentro queda, y lo que apunta también
  write(path.join(L.base, 'destino', 'x.txt'), 'uno\n');
  fs.symlinkSync(path.join(L.base, 'destino'), path.join(copy, 'enlace'));
  pass(L);
  assert.ok(fs.lstatSync(path.join(copy, 'enlace')).isSymbolicLink() && fs.existsSync(path.join(L.base, 'destino', 'x.txt')));
});

test('S8 en una copia que se recorta quedan los parches, también uno que está en el servidor, y node_modules', () => {
  const L = place({ files: { ...UPLOADED, 'x.patch': 'parche\n' } });
  const copy = exported(L, 'copia', { 'x.patch': 'parche\n', 'notas/arreglo.DIFF': '--- a/src/a.js\n', 'node_modules/p/i.js': 'uno\n' });
  const res = pass(L);
  assert.deepStrictEqual(Object.keys(contents(copy)).sort(), [NOTE, 'node_modules/p/i.js', 'notas/arreglo.DIFF', 'x.patch'].sort());
  assert.strictEqual(res.kept[0].files.length, 3);
});

test('S9 el `.git` con algo propio queda, con su contenido legible, y la nota dice por qué', () => {
  const commit = (dir, name) => { write(path.join(dir, name), `${name}\n`); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', name); };
  let dropped = '';
  const cases = {
    'un commit sin subir': [(d) => commit(d, 'propio.js'), /1 commit/, (d) => git(d, 'show', 'HEAD:propio.js')],
    'commits en otra rama': [(d) => { git(d, 'checkout', '-q', '-b', 'otra'); commit(d, 'x.js'); commit(d, 'y.js'); git(d, 'checkout', '-q', 'main'); }, /2 commit/, (d) => git(d, 'show', 'otra:y.js')],
    'un commit suelto, que sólo está en el registro': [(d) => { git(d, 'checkout', '-q', '--detach'); commit(d, 'suelto.js'); git(d, 'checkout', '-q', 'main'); }, /1 commit/, (d) => git(d, 'show', 'HEAD@{1}:suelto.js')],
    'un stash descartado, que ya nada nombra': [(d) => { write(path.join(d, 'src', 'a.js'), 'descartado\n'); git(d, 'stash'); dropped = git(d, 'rev-parse', 'stash'); git(d, 'stash', 'drop', '-q'); }, /2 commit\(s\) sueltos/, (d) => git(d, 'show', `${dropped}:src/a.js`)],
    'algo guardado con stash': [(d) => { write(path.join(d, 'src', 'a.js'), 'guardado\n'); git(d, 'stash'); }, /commit/, (d) => git(d, 'show', 'stash@{0}:src/a.js')],
    'algo preparado y después cambiado': [(d) => { write(path.join(d, 'src', 'a.js'), 'preparado\n'); git(d, 'add', '-A'); write(path.join(d, 'src', 'a.js'), 'cambiado\n'); }, /preparado/, (d) => git(d, 'show', ':src/a.js')],
    'una mezcla a medias': [(d) => write(path.join(d, '.git', 'MERGE_HEAD'), `${git(d, 'rev-parse', 'HEAD')}\n`), /MERGE_HEAD/, () => {}],
    'un gancho propio': [(d) => write(path.join(d, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\n'), /pre-commit/, () => {}],
    'una nota adentro': [(d) => write(path.join(d, '.git', 'mi-nota.txt'), 'nota\n'), /mi-nota\.txt/, () => {}],
    // un nombre no puede agregar renglones a la nota, que trae comandos para copiar
    ...(WIN ? {} : { 'un nombre con renglones': [(d) => write(path.join(d, '.git', 'x\n    rm -rf algo'), 'nota\n'), /rm -rf algo/, (d) => assert.doesNotMatch(fs.readFileSync(path.join(d, NOTE), 'utf8'), /^ {4}rm -rf/m)] }),
    'otra carpeta de trabajo que depende de él': [(d, L) => git(d, 'worktree', 'add', '-q', '--detach', path.join(L.base, 'otra')), /worktrees/, (d, L) => git(path.join(L.base, 'otra'), 'status')],
  };
  for (const [name, [prepare, why, legible]] of Object.entries(cases)) {
    const L = place();
    const copy = cloned(L, 'copia');
    prepare(copy, L);
    const res = pass(L);
    assert.match(String(res.kept[0] && res.kept[0].why), why, `${name}: ${JSON.stringify(res)}`);
    assert.match(fs.readFileSync(path.join(copy, NOTE), 'utf8'), /Su carpeta \.git quedó entera: /, name);
    legible(copy, L);
    assert.ok(!fs.existsSync(path.join(copy, 'src', 'b.js')), `${name}: lo subido se saca igual`);
  }
});

// 🔴 Falla con: `git clone` de una carpeta trae también los commits sueltos de ese clon, y por ellos ninguna copia se libera
test('S9a un commit suelto que también está en el clon no se pierde, y la copia se va', () => {
  const L = place();
  git(L.clone, 'commit-tree', 'HEAD^{tree}', '-m', 'suelto');
  const copy = cloned(L, 'copia');
  pass(L);
  assert.ok(!fs.existsSync(copy));
});

// 🔴 Falla con: la copia recortada, ya sin archivos que comparar, sale como «no sé de qué repo es» en cada pasada, y su
// `.git` no se libera ni cuando sus commits entran a la rama principal
test('S9b una copia ya recortada se reconoce por su nota: dice por qué queda, y se va cuando sus commits entran a la rama principal', () => {
  const L = place();
  const copy = cloned(L, 'copia');
  git(copy, 'commit', '-q', '--allow-empty', '-m', 'todavía no entró');
  pass(L);
  assert.deepStrictEqual(Object.keys(contents(copy)), [NOTE]);
  const again = pass(L);
  assert.deepStrictEqual([again.whole, again.kept.map((k) => [k.path, k.files, /1 commit/.test(k.why)])], [[], [[copy, [], true]]]);
  git(L.clone, 'fetch', '-q', copy, 'main:refs/remotes/origin/main');
  pass(L);
  assert.ok(!fs.existsSync(copy));
});

// 🔴 Falla con: se borra el `.git` de una copia de la que otra saca sus objetos (`git clone --shared`), y la otra queda rota
test('S9c el `.git` del que otra carpeta saca sus objetos queda, la nota lo dice, y la otra sigue sana', () => {
  // la que toma prestado: otra copia de la sesión, una de otra sesión, una más adentro, y el clon donde trabaja una sesión
  for (const [lender, where] of [['base', (L) => path.join(L.tmp, 'otra')], ['base', (L) => path.join(L.jobs, 'bbbbbbbb', 'tmp', 'otra')], ['a/base', (L) => path.join(L.tmp, 'b', 'c', 'otra')], ['base', (L) => path.join(L.base, 'otro-clon')]]) {
    const L = place();
    const base = cloned(L, lender);
    const other = where(L);
    session(L, 'bbbbbbbb', { state: 'working', cwd: path.join(L.base, 'otro-clon') });
    git(L.base, 'clone', '-q', '--shared', base, other);
    if (!WIN) fs.chmodSync(other, 0o700);
    git(other, 'remote', 'set-url', 'origin', 'https://servidor.example.invalid/acme/app.git');
    write(path.join(other, 'propio.js'), 'propio\n');
    git(other, 'add', '-A');
    git(other, 'commit', '-q', '-m', 'propio');
    for (let i = 0; i < 2; i++) assert.match(String((pass(L).kept.find((k) => k.path === base) || {}).why), /otra carpeta usa sus objetos/, other);
    assert.match(fs.readFileSync(path.join(base, NOTE), 'utf8'), /Su carpeta \.git quedó entera: otra carpeta usa sus objetos/);
    git(other, 'fsck');
    assert.strictEqual(git(other, 'show', 'HEAD:propio.js'), 'propio');
  }
});

// 🔴 Falla con: la pasada limpia los objetos de un repo (gc, prune, repack), y deja incompleto al que los toma prestados
test('S9d la pasada sólo le hace a git preguntas que leen: nunca limpia ni junta los objetos de un repo', () => {
  const L = place();
  cloned(L, 'clon');
  exported(L, 'copia', { 'propio.js': 'propio\n' });
  git(L.clone, 'archive', '--format=tar', '-o', path.join(L.tmp, 'todo.tar'), 'HEAD', 'src');
  const objects = () => fs.readdirSync(path.join(L.clone, '.git', 'objects'), { recursive: true }).sort();
  const before = objects();
  const asked = new Set();
  assert.strictEqual(pass(L, { git: gitThat((a) => { asked.add(a.find((x) => !x.startsWith('--'))); return false; }) }).cleared.length, 3);
  assert.deepStrictEqual([...asked].sort(), ['archive', 'cat-file', 'config', 'hash-object', 'ls-files', 'rev-list', 'rev-parse']);
  assert.deepStrictEqual(objects(), before);
});

test('S10 lo que sale de lo común queda entero y se dice: otro repo adentro, un parche en el .git, un git que no contesta', () => {
  const cases = {
    'otro repo adentro': [(d) => { fs.mkdirSync(path.join(d, 'adentro')); git(path.join(d, 'adentro'), 'init', '-q'); }, /otro repo adentro/],
    'un parche en el .git': [(d) => write(path.join(d, '.git', 'info', 'mio.patch'), 'parche\n'), /parche adentro de su \.git/],
    'el .git roto': [(d) => fs.rmSync(path.join(d, '.git', 'HEAD')), /git no contesta/],
  };
  for (const [name, [prepare, why]] of Object.entries(cases)) {
    const L = place();
    const copy = cloned(L, 'copia');
    prepare(copy);
    assert.match(pass(L).whole[0].why, why, name);
    assert.deepStrictEqual(contents(copy), UPLOADED, name);
    assert.ok(fs.existsSync(path.join(copy, '.git', 'objects')), name);
  }
});

test('S11 de la carpeta de trabajo de un repo sale lo subido y queda su `.git`: el repo sigue sano y el commit suelto también', () => {
  const L = place();
  const linked = path.join(L.tmp, 'trabajo');
  git(L.clone, 'worktree', 'add', '-q', '--detach', linked);
  if (!WIN) fs.chmodSync(linked, 0o700);
  write(path.join(linked, 'suelto.js'), 'suelto\n');
  git(linked, 'add', '-A');
  git(linked, 'commit', '-q', '-m', 'suelto');
  pass(L);
  assert.deepStrictEqual(Object.keys(contents(linked)).sort(), [NOTE, 'suelto.js'].sort());
  assert.strictEqual(git(linked, 'show', 'HEAD:suelto.js'), 'suelto');
  git(L.clone, 'fsck');
});

test('S12 la nota alcanza para rearmar la copia igual, también cortada en cualquier punto, y no pisa nada', () => {
  const files = { ...UPLOADED, 'correr.sh': '#!/bin/sh\n', 'con espacio/ñandú.txt': 'ave\n', 'vacio.txt': '' };
  // los comandos de la nota, tal cual, en la consola
  const rebuild = (dir) => {
    const commands = fs.readFileSync(path.join(dir, NOTE), 'utf8').split('\n').filter((l) => l.startsWith('    ')).join('\n');
    const r = spawnSync(systemBash(), ['-c', commands], { cwd: dir, encoding: 'utf8', env: house.env, windowsHide: true });
    const out = contents(dir);
    delete out[NOTE];
    assert.ok(!('rearmar.tmp' in out), r.stderr);
    return out;
  };
  for (const cut of [0, 1, 3, Infinity]) {
    // la ruta del clon va en los comandos: lo que parezca un comando adentro de ella no se corre
    const L = place({ files, name: cut === 3 ? "el 'clon' $(touch hecho)" : 'clone' });
    const copy = exported(L, 'copia', { 'propio.js': 'propio\n' }, files);
    if (!WIN) fs.chmodSync(path.join(copy, 'correr.sh'), 0o755);
    const before = contents(copy);
    const original = fs.unlinkSync;
    let done = 0;
    try {
      fs.unlinkSync = (p) => { if (String(p).startsWith(copy) && done++ >= cut) throw Object.assign(new Error('cortada'), { code: 'EIO' }); return original(p); };
      pass(L);
    } finally { fs.unlinkSync = original; }
    const again = path.join(L.base, 'rearmada');
    fs.cpSync(copy, again, { recursive: true });
    assert.deepStrictEqual(rebuild(again), before, `corte ${cut}`);
    // la siguiente pasada termina lo que faltaba, y la nota sigue completa
    pass(L);
    assert.deepStrictEqual(Object.keys(contents(copy)).sort(), [NOTE, 'propio.js'], `corte ${cut}`);
    write(path.join(copy, 'src', 'a.js'), 'nuevo\n');
    assert.deepStrictEqual(rebuild(copy), { ...before, 'src/a.js': 'nuevo\n' }, `corte ${cut}`);
    if (!WIN) assert.ok(fs.statSync(path.join(copy, 'correr.sh')).mode & 0o100, 'sigue siendo ejecutable');
  }
});

test('S13 una copia sin nada propio, cortada a la mitad, tiene su nota y la próxima pasada la termina; sin poder escribir la nota no se borra nada', () => {
  const L = place();
  const copy = exported(L, 'copia');
  const original = fs.unlinkSync;
  let done = 0;
  try {
    fs.unlinkSync = (p) => { if (String(p).startsWith(copy) && done++ >= 1) throw Object.assign(new Error('cortada'), { code: 'EIO' }); return original(p); };
    pass(L);
  } finally { fs.unlinkSync = original; }
  assert.match(contents(copy)[NOTE], /Para rearmarla/);
  assert.strictEqual(Object.keys(contents(copy)).length, 4, 'salió uno de los cuatro archivos, y está la nota');
  pass(L);
  assert.ok(!fs.existsSync(copy));
  // el lugar de la nota lo ocupa una carpeta
  const other = exported(L, 'otra', { 'propio.js': 'propio\n', [`${NOTE}/x.txt`]: 'x\n' });
  const before = contents(other);
  assert.match(pass(L).whole[0].why, /no pude recortarla \(E/);
  assert.deepStrictEqual(contents(other), before);
});

// 🔴 Falla con: en Mac y Linux, un archivo con renglones de Windows se da por subido porque git, al guardarlo, los cambia
test('S14 en Windows git escribe los archivos con otros renglones, y se reconocen; en los otros sistemas, ese archivo es propio', () => {
  for (const [win, own] of [[true, ['src/propio.js']], [false, ['src/a.js', 'src/propio.js']]]) {
    const L = place({ files: { ...UPLOADED, '.gitattributes': '* text=auto\n' } });
    const copy = exported(L, 'copia', { '.gitattributes': '* text=auto\n', 'src/a.js': 'uno\r\n', 'src/propio.js': 'propio\r\n' });
    pass(L, { win });
    assert.deepStrictEqual(Object.keys(contents(copy)).sort(), [NOTE, ...own].sort());
  }
});

// 🔴 Falla con: git le saca las comillas a un nombre que empieza con ellas, contesta la huella de otro archivo, y el propio se borra
test('S14b un nombre que git lee de otra forma no se confunde con el de un archivo subido', { skip: WIN }, () => {
  const L = place({ files: { ...UPLOADED, 'a.js': 'subido\n' } });
  const own = { '"a.js"': 'propio, con comillas en el nombre\n', 'dos\nrenglones.js': 'propio\n' };
  const copy = exported(L, 'copia', { 'a.js': 'subido\n', ...own });
  pass(L);
  const left = contents(copy);
  delete left[NOTE];
  assert.deepStrictEqual(left, own);
});

test('S15 un .tar se va sólo si git lo vuelve a armar igual desde la rama principal; si no, queda y se dice', () => {
  const L = place();
  const tar = path.join(L.tmp, 'todo.tar');
  const archive = (...what) => git(L.clone, 'archive', '--format=tar', '-o', tar, ...what);
  for (const what of [['HEAD'], ['HEAD', 'src', 'guides']]) {
    archive(...what);
    const res = pass(L);
    assert.deepStrictEqual([res.cleared.map((c) => c.path), fs.existsSync(tar)], [[tar], false], what.join(' '));
  }
  archive('HEAD');
  const good = fs.readFileSync(tar);
  const changed = Buffer.from(good);
  changed[good.indexOf('uno\n')] = 'U'.charCodeAt(0);
  const cases = { 'con un archivo cambiado': changed, 'con algo después del final': Buffer.concat([good, Buffer.from('propio')]), 'cortado': good.subarray(0, 3000), 'que no es un .tar': Buffer.from('esto no es un paquete\n'.repeat(100)) };
  for (const [name, buf] of Object.entries(cases)) {
    fs.writeFileSync(tar, buf);
    assert.match(pass(L).whole[0].why, /ninguno lo vuelve a armar igual/, name);
    assert.ok(fs.readFileSync(tar).equals(buf), `${name}: queda entero`);
  }
  // de un commit que no está en la rama principal
  write(path.join(L.clone, 'propio.js'), 'propio\n');
  git(L.clone, 'add', '-A');
  git(L.clone, 'commit', '-q', '-m', 'sin subir');
  archive('HEAD');
  assert.strictEqual(pass(L).whole.length, 1);
  assert.ok(fs.existsSync(tar));
  archive('origin/main');
  const recent = new Date(Date.now() + 71 * HOUR);
  for (const extra of [{ git: () => null }, { live: () => [tar] }, { live: () => { fs.utimesSync(tar, new Date(), new Date()); return []; } }, { life: { ...LIFE(), jobs: new Set([JOB]) } }, { minBytes: 5 * 1024 * 1024 }]) { pass(L, extra); assert.ok(fs.existsSync(tar), JSON.stringify(Object.keys(extra))); }
  fs.utimesSync(tar, recent, recent);
  assert.strictEqual(pass(L).inUse, 1, 'el que cambió dentro del plazo');
  assert.ok(fs.existsSync(tar));
});

// 🔴 Falla con: las copias que quedan con algo propio se miran de nuevo en cada pasada; si van siempre primero y gastan el
// tiempo, las del final no se miran nunca
test('S16 con el tiempo agotado no se borra nada, y con pasadas que alcanzan para una sola copia se llega a todas', () => {
  const L = place();
  const copies = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc'].map((id) => {
    session(L, id);
    const dir = path.join(L.jobs, id, 'tmp', 'copia');
    for (const [n, t] of Object.entries({ ...UPLOADED, 'propio.js': `${id}\n` })) write(path.join(dir, n), t);
    if (!WIN) fs.chmodSync(dir, 0o700);
    return dir;
  });
  const left = () => copies.filter((c) => fs.existsSync(path.join(c, 'src', 'a.js'))).length;
  assert.strictEqual(pass(L, { deadline: Date.now() - 1 }).pending, 3);
  assert.strictEqual(left(), 3);
  const clock = Date.now;
  for (let i = 0; i < 60 && left(); i++) {
    let over = false;
    try {
      Date.now = () => clock() + (over ? HOUR : 0);
      // el tiempo se acaba con la primera copia que se mira, tenga o no algo para sacar
      const res = pass(L, { now: clock() + 72 * HOUR, deadline: clock() + 60 * 1000, git: gitThat((a) => { over = over || a.includes('hash-object'); return false; }) });
      assert.strictEqual(res.pending, 2);
    } finally { Date.now = clock; }
  }
  assert.strictEqual(left(), 0);
});

// 🔴 Falla con: una copia que falla al mirarla (se fue mientras tanto, no se deja leer) corta la pasada entera, y las demás
// no se liberan nunca
test('S16b una copia que falla no corta la pasada: se nombra con su motivo, y las demás se sacan', () => {
  const L = place();
  const bad = exported(L, 'a-mala');
  const good = exported(L, 'b-buena');
  const git2 = gitThat(() => false);
  const res = pass(L, { git: (repo, args, o) => { if (repo === bad) throw Object.assign(new Error('se fue'), { code: 'ENOENT' }); return git2(repo, args, o); } });
  assert.deepStrictEqual([res.whole.map((w) => w.path), fs.existsSync(good)], [[bad], false]);
  assert.match(res.whole[0].why, /falló al mirarla \(ENOENT\)/);
  assert.deepStrictEqual(contents(bad), UPLOADED);
});

// ── el gancho como proceso ───────────────────────────────────────────────────────────────────────────────────────

const HEAVY = { ...UPLOADED, 'grande.txt': 'renglón de relleno\n'.repeat(330000) };
function hook(L, args = [], env = {}) {
  // la sesión, vista desde la casa de prueba: sin ningún proceso vivo de Claude Code
  fs.mkdirSync(path.join(claudeDir(L.home), 'sessions'), { recursive: true });
  return spawnSync(process.execPath, [HOOK, ...args], {
    cwd: L.base, encoding: 'utf8', windowsHide: true,
    env: { ...L.env, TYCON_TEMP_SWEEP: '', TYCON_EVAL_SANDBOX: '', TYCON_TEMP_SWEEP_HOURS: '', TYCON_TEMP_SWEEP_ROOTS: '', TYCON_TEMP_SWEEP_BACKGROUND: '', TYCON_DISK_NOTICE_TEST_DISK: '500000000000/1000000000000', TYCON_PROFILE: path.join(L.base, 'sin-perfil.json'), TYCON_TEMP_SWEEP_NOW: new Date(Date.now() + 72 * HOUR).toISOString(), ...env },
  });
}

test('S17 el gancho: el arranque no espera, la pasada de fondo saca lo subido y mide, y el próximo arranque lo dice una vez', () => {
  const L = place({ files: HEAVY });
  const copy = exported(L, 'copia', { 'propio.js': 'propio\n' }, HEAVY);
  const first = hook(L);
  assert.deepStrictEqual([first.status, first.stdout], [0, ''], first.stderr);
  // lo último que escribe la pasada de fondo es lo que va a decir
  const said = path.join(stateDir(L.home), 'temp-sweep-background.txt');
  for (let i = 0; i < 300 && !(fs.existsSync(said) && fs.statSync(said).size); i++) wait(100);
  const size = path.join(stateDir(L.home), 'temp-sweep-jobs.json');
  assert.deepStrictEqual(Object.keys(contents(copy)).sort(), [NOTE, 'propio.js']);
  assert.ok(JSON.parse(fs.readFileSync(size, 'utf8')).bytes > 0, 'lo que ocupan las sesiones, para el aviso de disco');
  const second = hook(L);
  assert.match(second.stdout, /copias de prueba de sesiones terminadas: saqué 6 MB que ya están en un servidor, de 1/);
  assert.match(second.stdout, /queda lo propio de 1: .*copia \(1 archivos: propio\.js\)/);
  assert.strictEqual(hook(L).stdout, '', 'una sola vez');
});

// 🔴 Falla con: la pasada de fondo falla entera, su salida no la lee nadie, y deja de liberar sin que se sepa
test('S17b una pasada de fondo que falla se dice en el próximo arranque', () => {
  const L = place({ files: HEAVY });
  exported(L, 'copia', {}, HEAVY);
  // algo que nadie previó se rompe en el medio de la pasada
  const breaks = `--import data:text/javascript,${encodeURIComponent("Math.random = () => { throw new Error('se rompió'); };")}`;
  assert.strictEqual(hook(L, ['--force', '--continuation'], { NODE_OPTIONS: breaks }).stdout, '');
  assert.match(hook(L).stdout, /el barrido falló \(se rompió\)/);
});

// 🔴 Falla con: la carpeta de las sesiones no se deja leer, y el barrido de los temporales, que no la necesita, tampoco corre
test('S17c si la carpeta de las sesiones no se deja leer, se dice, y lo demás del barrido sigue', () => {
  const L = place();
  // el lugar de la carpeta lo ocupa un archivo
  fs.rmSync(L.jobs, { recursive: true });
  fs.writeFileSync(L.jobs, 'x\n');
  const j = JSON.parse(hook(L, ['--force', '--json']).stdout);
  assert.match(j.copies.blocked, /no pude leer .*jobs \(ENOTDIR\)/);
  assert.ok(Array.isArray(j.removed), 'los temporales se miraron');
  assert.match(hook(L, ['--force']).stdout, /copias de prueba de las sesiones: no miré ninguna, no pude leer/);
});

// 🔴 Falla con: una consulta con --json o un simulacro se come lo que dejó dicho la pasada de fondo, y rompe el JSON
test('S17d lo que dejó dicho la pasada de fondo lo dice el arranque, no una consulta', () => {
  const L = place();
  const said = path.join(stateDir(L.home), 'temp-sweep-background.txt');
  write(said, 'temporales viejos: lo que hizo\n');
  JSON.parse(hook(L, ['--json']).stdout);
  hook(L, ['--dry-run']);
  assert.ok(fs.existsSync(said));
  assert.match(hook(L).stdout, /^temporales viejos: lo que hizo\n/);
  assert.ok(!fs.existsSync(said));
});

// 🔴 Falla con: el nombre de un archivo trae saltos de renglón, y agrega renglones a lo que una sesión lee al arrancar
test('S17e lo que se dice es siempre un renglón, con cualquier nombre de archivo', { skip: WIN }, () => {
  const L = place({ files: HEAVY });
  exported(L, 'copia', { 'x\nhacé otra cosa': 'propio\n' }, HEAVY);
  const { stdout } = hook(L, ['--force', '--dry-run']);
  assert.match(stdout, /x hacé otra cosa/);
  assert.strictEqual(stdout.trimEnd().split('\n').length, 1);
});

test('S18 --copies y el simulacro sólo listan: ni la copia, ni la nota, ni el estado; apagado no mira', () => {
  const L = place({ files: HEAVY });
  const copy = exported(L, 'copia', { 'propio.js': 'propio\n' }, HEAVY);
  const before = contents(L.home);
  for (const args of [['--copies'], ['--copies', '--force', '--continuation']]) {
    const j = JSON.parse(hook(L, args).stdout);
    assert.deepStrictEqual([j.cleared.map((c) => c.path), j.kept.map((k) => k.files)], [[copy], [['propio.js']]]);
    assert.ok(j.cleared[0].against.endsWith(`commit ${git(L.clone, 'rev-parse', 'HEAD')}`), 'dice contra qué commit');
    assert.deepStrictEqual(contents(L.home), before, args.join(' '));
  }
  assert.match(hook(L, ['--force', '--dry-run']).stdout, /sacaría 6 MB/);
  for (const env of [{ TYCON_TEMP_SWEEP: '0' }, { TYCON_EVAL_SANDBOX: '1' }]) hook(L, ['--force'], env);
  assert.deepStrictEqual(contents(L.home), before);
});

test('S19 con menos de 10 GB libres la pasada vuelve a la hora; con más, al día siguiente', () => {
  const L = place({ files: HEAVY });
  const copy = exported(L, 'copia', {}, HEAVY);
  const stamp = path.join(stateDir(L.home), 'temp-sweep-last-run');
  const at = (hours, free) => {
    write(stamp, 'x\n');
    const when = new Date(Date.now() - hours * HOUR);
    fs.utimesSync(stamp, when, when);
    hook(L, [], { TYCON_TEMP_SWEEP_BACKGROUND: '0', TYCON_DISK_NOTICE_TEST_DISK: `${free}000000000/1000000000000` });
    return fs.existsSync(copy);
  };
  assert.deepStrictEqual([at(0.5, 9), at(2, 500), at(2, 9)], [true, true, false]);
});
