'use strict';
// stable-data: los repos de juguete sólo se inicializan (git init), nunca se commitea en ellos; las horas son relativas al
// momento de la prueba (las fechas de los archivos se fijan con utimes).
// live-sessions.test.js — quién más vive en un checkout: por su transcripción (con los subagentes,
// también los de un Workflow) y por su marcador del pipeline (aunque la transcripción esté quieta). Cada caso arma una
// HOME de juguete y repos de juguete; ninguno mira las sesiones reales de la máquina.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const LIB = path.join(__dirname, '..', 'lib', 'live-sessions.js');
const LS = require(LIB);
// niega y devuelve permisos en cualquier sistema: en Windows `chmod` no saca la lectura de una carpeta
const NA = require('./lib/no-access.js');

const MIN = 60 * 1000;
function toy() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lsn-')));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'projects'), { recursive: true });
  return { root, home, state: path.join(home, '.claude', '.tycon-pipeline') };
}
function repo(t, name) {
  const d = path.join(t.root, name);
  fs.mkdirSync(d, { recursive: true });
  execFileSync('git', ['init', '-q', d]);
  return d;
}
const folderOf = (t, cwd) => path.join(t.home, '.claude', 'projects', cwd.replace(/[/\\:]/g, '-'));
const age = (file, ms) => { const when = new Date(Date.now() - ms); fs.utimesSync(file, when, when); };
function transcript(t, cwd, id, { ageMs = 0, prompt = `pedido de ${id}` } = {}) {
  const dir = folderOf(t, cwd);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(file, `${JSON.stringify({ type: 'user', cwd, message: { role: 'user', content: prompt } })}\n`);
  age(file, ageMs);
  return file;
}
function marker(t, sid, fields, { name = `${sid}.json` } = {}) {
  const dir = path.join(t.state, 'active');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof fields === 'string' ? fields : JSON.stringify({ sessionId: sid, storyId: '9.1', stepsPending: ['plan'], lastTouch: new Date().toISOString(), startedAt: new Date(Date.now() - 60 * MIN).toISOString(), ...fields }));
  return file;
}
const others = (t, root, extra = {}) => LS.others({ root, selfSessionId: 'la-mia', home: t.home, now: Date.now(), ...extra });

test('LS1 Transcript_MainQuiet_SubagentFresh_IsAlive @story-8.292 @ac-1', () => {
  // 🔴 mutación: mirar sólo `<carpeta>/*.jsonl` (como hoy) o sólo el primer nivel de `subagents/` (el Workflow anida)
  const t = toy();
  const checkout = repo(t, 'producto');
  transcript(t, checkout, 'aaaa1111-otra', { ageMs: 10 * MIN });
  // (a) un subagente de primer nivel, tocado hace 1 minuto
  const sub = path.join(folderOf(t, checkout), 'aaaa1111-otra', 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  const agent = path.join(sub, 'agent-x.jsonl');
  fs.writeFileSync(agent, '{}\n');
  age(agent, 1 * MIN);
  let r = others(t, checkout);
  assert.deepStrictEqual(r.sessions.map((s) => s.id), ['aaaa1111-otra'], JSON.stringify(r));
  assert.match(r.sessions[0].why, /subagente/);
  // (b) sólo un agente de un Workflow, anidado: el de primer nivel ya es viejo
  age(agent, 30 * MIN);
  const wf = path.join(sub, 'workflows', 'wf_x');
  fs.mkdirSync(wf, { recursive: true });
  const nested = path.join(wf, 'agent-y.jsonl');
  fs.writeFileSync(nested, '{}\n');
  age(nested, 1 * MIN);
  r = others(t, checkout);
  assert.deepStrictEqual(r.sessions.map((s) => s.id), ['aaaa1111-otra'], JSON.stringify(r));
  assert.match(r.sessions[0].why, /subagente/);
  // sin subagentes recientes y la principal quieta, no está viva
  age(nested, 30 * MIN);
  assert.deepStrictEqual(others(t, checkout).sessions, []);
});

test('LS2 Marker_SameRepoPath_IsAlive_EvenQuiet @story-8.292 @ac-1', () => {
  // 🔴 mutación: comparar repoPath sin ruta real, contar el de 30 h, o no contar la corrida dejada a propósito
  const t = toy();
  const checkout = repo(t, 'producto');
  const otraCopia = repo(t, 'producto--wt-x');
  // el repoPath escrito por el enlace (/var y /private/var en macOS; en Linux, un enlace propio)
  const link = path.join(t.root, 'enlace');
  fs.symlinkSync(t.root, link);
  marker(t, 'bbbb2222-otra', { storyId: '9.1', repoPath: path.join(link, 'producto') });
  marker(t, 'cccc3333-copia', { storyId: '9.2', repoPath: otraCopia });
  const vieja = new Date(Date.now() - 30 * 3600 * 1000).toISOString();
  marker(t, 'dddd4444-vieja', { storyId: '9.3', repoPath: checkout, lastTouch: vieja, startedAt: vieja });
  marker(t, 'eeee5555-dejada', { storyId: '9.4', repoPath: checkout, lastTouch: vieja, startedAt: vieja });
  fs.mkdirSync(path.join(t.state, 'parked'), { recursive: true });
  fs.writeFileSync(path.join(t.state, 'parked', 'eeee5555-dejada.json'), JSON.stringify({ story: '9.4', at: new Date().toISOString() }));
  const r = others(t, checkout);
  const ids = r.sessions.map((s) => s.id).sort();
  assert.deepStrictEqual(ids, ['bbbb2222-otra', 'eeee5555-dejada'], JSON.stringify(r));
  assert.strictEqual(r.sessions.find((s) => s.id === 'bbbb2222-otra').story, '9.1');
  // para saber de quién es un archivo cuentan todos, también el de 30 h
  const dueños = LS.claims({ root: checkout, home: t.home }).markers.map((m) => m.sessionId).sort();
  assert.ok(dueños.includes('dddd4444-vieja'), dueños.join(','));
  // la historia en pausa también lo mantiene vivo
  const historia = path.join(t.root, 'story-9.3.md');
  fs.writeFileSync(historia, '---\nstory: "9.3"\npaused_until: 2099-01-01\n---\n');
  marker(t, 'dddd4444-vieja', { storyId: '9.3', repoPath: checkout, lastTouch: vieja, startedAt: vieja, storyPath: historia });
  assert.ok(others(t, checkout).sessions.some((s) => s.id === 'dddd4444-vieja'));
  assert.strictEqual(LS.storyPausedUntil(historia), '2099-01-01');
});

test('LS3 BothSources_OnceAndSelfExcluded @story-8.292 @ac-1', () => {
  // 🔴 mutación: no deduplicar por id, o contar la propia por alguna de las dos fuentes
  const t = toy();
  const checkout = repo(t, 'producto');
  transcript(t, checkout, 'ffff6666-otra');
  marker(t, 'ffff6666-otra', { repoPath: checkout });
  transcript(t, checkout, 'la-mia');
  marker(t, 'la-mia', { repoPath: checkout });
  const r = others(t, checkout);
  assert.deepStrictEqual(r.sessions.map((s) => s.id), ['ffff6666-otra'], JSON.stringify(r));
  // la propia también se reconoce por su transcripción
  const r2 = LS.others({ root: checkout, selfSessionId: 'x', selfTranscript: path.join(folderOf(t, checkout), 'la-mia.jsonl'), home: t.home, now: Date.now() });
  assert.ok(!r2.sessions.some((s) => s.id === 'la-mia'), JSON.stringify(r2));
  // la CLI toma la propia del entorno
  const env = { ...process.env, HOME: t.home, USERPROFILE: t.home, CLAUDE_CODE_SESSION_ID: 'la-mia' };
  delete env.TYCON_HOME;
  const cli = spawnSync(process.execPath, [LIB, '--root', checkout, '--json'], { env, encoding: 'utf8' });
  assert.strictEqual(cli.status, 0, cli.stderr);
  assert.deepStrictEqual(JSON.parse(cli.stdout).sessions.map((s) => s.id), ['ffff6666-otra']);
});

// la carpeta de transcripciones tiene que seguir siendo una carpeta: un archivo en su lugar (ENOTDIR) es «no hay»,
// no «no se pudo leer». Se niega con los permisos, que no frenan como root ni como administrador con respaldo
test('LS4 Unreadable_GoesToProblems @story-8.292 @ac-1 @ac-11', { skip: !NA.frenan() && NA.SIN_FRENO }, () => {
  // 🔴 mutación: callar lo que no se pudo leer, o contar el marcador roto como vivo
  const t = toy();
  const checkout = repo(t, 'producto');
  marker(t, 'roto', '{ esto no es json', { name: 'roto.json' });
  const projects = path.join(t.home, '.claude', 'projects');
  NA.sinLecturaPorPermiso(projects);
  try {
    const r = others(t, checkout);
    assert.deepStrictEqual(r.sessions, []);
    assert.ok(r.problems.some((p) => /transcripciones/.test(p)), r.problems.join('\n'));
    assert.ok(r.problems.some((p) => /roto\.json/.test(p)), r.problems.join('\n'));
  } finally { NA.devolver(projects, 0o755); }
});

test('LS6 Transcript_RepoPathWithUnderscoreOrSpace_IsFound @story-8.292 @ac-1', () => {
  // 🔴 mutación: cambiar sólo separadores y puntos; Claude Code cambia por `-` todo lo que no sea letra o número
  const t = toy();
  for (const nombre of ['mi_repo', 'mi repo', 'mi~repo']) {
    const checkout = repo(t, nombre);
    const dir = path.join(t.home, '.claude', 'projects', checkout.replace(/[^a-zA-Z0-9]/g, '-'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'aaaa1111-otra.jsonl'), `${JSON.stringify({ type: 'user', cwd: checkout, message: { role: 'user', content: 'pedido' } })}\n`);
    assert.deepStrictEqual(others(t, checkout).sessions.map((s) => s.id), ['aaaa1111-otra'], nombre);
  }
});

test('LS5 NoOwnCopy_HarnessCopiesAndAgentSkills @story-8.292 @ac-5', () => {
  // 🔴 mutación: mirar sólo el último tramo de la ruta (no ve la copia --wt- del arnés)
  const t = toy();
  const arnes = repo(t, 'tycon-harness');
  execFileSync('git', ['-C', arnes, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'base']);
  const copia = path.join(t.root, 'tycon-harness--wt-x');
  execFileSync('git', ['-C', arnes, 'worktree', 'add', '-q', '-b', 'wt/x', copia]);
  assert.strictEqual(LS.noOwnCopy(arnes), true);
  assert.strictEqual(LS.noOwnCopy(copia), true);
  assert.strictEqual(LS.noOwnCopy(repo(t, 'agent-skills')), true);
  assert.strictEqual(LS.noOwnCopy(repo(t, 'producto')), false);
  assert.strictEqual(LS.noOwnCopy(repo(t, 'harness-maintainers')), false);
});

// ── el puesto que se soltó (T-595) ──────────────────────────────────────────────────────────────────────────────────

const slotLog = (t, entradas) => {
  fs.mkdirSync(path.join(t.state, 'coordination'), { recursive: true });
  fs.writeFileSync(path.join(t.state, 'coordination', 'slot-log.jsonl'), entradas.map((e) => JSON.stringify(e)).join('\n') + '\n');
};

test('LS7 Slot_ReleasedBySessionStillAlive_NotInside @fix-T-595', () => {
  // 🔴 mutación: contar por la carpeta de arranque aunque la sesión soltó el puesto (frena los commits de quien lo
  // recibió); dejar de contar a la que lo volvió a tomar; no contarla en todo el repo
  const t = toy();
  const puesto = repo(t, 'producto--slot-1');
  // arrancó en el puesto 1, lo soltó y trabaja en otro; sigue viva
  transcript(t, puesto, 'soltó-y-sigue', { ageMs: 1 * MIN });
  // otra que arrancó acá y nunca lo soltó
  transcript(t, puesto, 'sigue-aca', { ageMs: 1 * MIN });
  const otroPuesto = path.join(t.root, 'producto--slot-2');
  // soltó el puesto y no tomó otro: puede seguir en su carpeta (sobre main, o con una rama a mano), y sigue contando
  slotLog(t, [
    { at: 1, action: 'take', slot: puesto, branch: 'wt/a', session: 'soltó-y-sigue', name: null },
    { at: 2, action: 'release', slot: puesto, branch: 'wt/a', session: 'soltó-y-sigue', name: null },
    { at: 3, action: 'take', slot: puesto, branch: 'wt/b', session: null, name: 'Nueva-2' },
  ]);
  assert.deepStrictEqual(others(t, puesto).sessions.map((s) => s.id).sort(), ['sigue-aca', 'soltó-y-sigue'], 'soltar solo no la saca');
  // tomó otro y después soltó ése: quedó sin puesto, en su carpeta, y cuenta otra vez
  slotLog(t, [
    { at: 1, action: 'release', slot: puesto, session: 'soltó-y-sigue' },
    { at: 2, action: 'take', slot: otroPuesto, session: 'soltó-y-sigue' },
    { at: 3, action: 'release', slot: otroPuesto, session: 'soltó-y-sigue' },
  ]);
  assert.deepStrictEqual(others(t, puesto).sessions.map((s) => s.id).sort(), ['sigue-aca', 'soltó-y-sigue'], 'soltó el otro y quedó sin puesto');
  // el otro puesto lo tomó después otra sesión (por nombre): ya no es suyo, y cuenta acá
  slotLog(t, [
    { at: 1, action: 'release', slot: puesto, session: 'soltó-y-sigue' },
    { at: 2, action: 'take', slot: otroPuesto, session: 'soltó-y-sigue' },
    { at: 3, action: 'take', slot: otroPuesto, session: null, name: 'Otra-4' },
  ]);
  assert.deepStrictEqual(others(t, puesto).sessions.map((s) => s.id).sort(), ['sigue-aca', 'soltó-y-sigue'], 'el otro puesto ya no es suyo');
  // tomó el otro ANTES de soltar éste (éste esperaba una firma): tiene el otro, y acá no cuenta
  slotLog(t, [
    { at: 1, action: 'take', slot: puesto, session: 'soltó-y-sigue' },
    { at: 2, action: 'take', slot: otroPuesto, session: 'soltó-y-sigue' },
    { at: 3, action: 'release', slot: puesto, session: 'soltó-y-sigue' },
  ]);
  assert.deepStrictEqual(others(t, puesto).sessions.map((s) => s.id), ['sigue-aca'], 'tiene otro puesto tomado');
  // soltó y después tomó otro: trabaja allá, y acá no cuenta
  slotLog(t, [
    { at: 1, action: 'take', slot: puesto, branch: 'wt/a', session: 'soltó-y-sigue', name: null },
    { at: 2, action: 'release', slot: puesto, branch: 'wt/a', session: 'soltó-y-sigue', name: null },
    { at: 3, action: 'take', slot: puesto, branch: 'wt/b', session: null, name: 'Nueva-2' },
    { at: 4, action: 'take', slot: otroPuesto, branch: 'wt/c', session: 'soltó-y-sigue', name: null },
  ]);
  let r = others(t, puesto);
  assert.deepStrictEqual(r.sessions.map((s) => s.id), ['sigue-aca'], JSON.stringify(r));
  assert.deepStrictEqual(r.problems, []);
  // en todo el repo sigue viva: trabaja en otro puesto
  r = others(t, puesto, { scope: 'repo' });
  assert.deepStrictEqual(r.sessions.map((s) => s.id).sort(), ['sigue-aca', 'soltó-y-sigue']);
  // si lo vuelve a tomar, está otra vez
  slotLog(t, [
    { at: 2, action: 'release', slot: puesto, session: 'soltó-y-sigue' },
    { at: 3, action: 'take', slot: otroPuesto, session: 'soltó-y-sigue' },
    { at: 4, action: 'take', slot: puesto, session: 'soltó-y-sigue' },
  ]);
  assert.deepStrictEqual(others(t, puesto).sessions.map((s) => s.id).sort(), ['sigue-aca', 'soltó-y-sigue']);
  // soltar OTRO puesto no la saca de éste
  slotLog(t, [{ at: 2, action: 'release', slot: path.join(t.root, 'producto--slot-2'), session: 'soltó-y-sigue' }]);
  assert.deepStrictEqual(others(t, puesto).sessions.map((s) => s.id).sort(), ['sigue-aca', 'soltó-y-sigue']);
  // sin registro, o con renglones rotos, cuentan todas como siempre
  fs.writeFileSync(path.join(t.state, 'coordination', 'slot-log.jsonl'), 'no es json\n{"action":"release"}\n');
  assert.deepStrictEqual(others(t, puesto).sessions.map((s) => s.id).sort(), ['sigue-aca', 'soltó-y-sigue']);
  fs.rmSync(path.join(t.state, 'coordination', 'slot-log.jsonl'));
  r = others(t, puesto);
  assert.deepStrictEqual(r.sessions.map((s) => s.id).sort(), ['sigue-aca', 'soltó-y-sigue']);
  assert.deepStrictEqual(r.problems, []);
});

test('LS8 Slot_Windows_SameFolderOtherSpelling @fix-T-595', () => {
  // git anota el puesto como C:/x y realpath lo devuelve como C:\x, con otras mayúsculas: es el mismo puesto
  assert.ok(LS.mismaCarpeta('C:/Src/repo--slot-1', 'c:\\src\\REPO--slot-1\\', 'win32'));
  assert.ok(!LS.mismaCarpeta('C:/Src/repo--slot-1', 'C:\\Src\\repo--slot-2', 'win32'));
  // las mayúsculas cuentan donde el disco las distingue: en Linux sí, en Mac no
  assert.ok(!LS.mismaCarpeta('/src/Repo', '/src/repo', 'linux'));
  assert.ok(LS.mismaCarpeta('/src/Repo', '/src/repo', 'darwin'));
  const t = toy();
  slotLog(t, [{ at: 2, action: 'release', slot: 'C:/Src/repo--slot-1', session: 'soltó' }, { at: 3, action: 'take', slot: 'C:/Src/repo--slot-3', session: 'soltó' }]);
  assert.deepStrictEqual([...LS.soltaronElPuesto('c:\\src\\repo--slot-1', t.home, [], 'win32')], ['soltó']);
  // el otro puesto soltado con otra escritura (barras y mayúsculas) es el mismo: ya no lo tiene
  slotLog(t, [{ at: 2, action: 'release', slot: 'C:/Src/repo--slot-1', session: 'soltó' }, { at: 3, action: 'take', slot: 'C:/Src/repo--slot-3', session: 'soltó' }, { at: 4, action: 'release', slot: 'c:\\src\\REPO--slot-3', session: 'soltó' }]);
  assert.deepStrictEqual([...LS.soltaronElPuesto('c:\\src\\repo--slot-1', t.home, [], 'win32')], []);
  slotLog(t, [{ at: 2, action: 'release', slot: 'C:/Src/repo--slot-1', session: 'soltó' }, { at: 3, action: 'take', slot: 'C:/Src/repo--slot-3', session: 'soltó' }]);
  const problemas = [];
  assert.deepStrictEqual([...LS.soltaronElPuesto('c:\\src\\repo--slot-1', t.home, problemas, 'win32')], ['soltó']);
  assert.deepStrictEqual([...LS.soltaronElPuesto('c:\\src\\repo--slot-1', t.home, problemas, 'darwin')], []);
  assert.deepStrictEqual(problemas, []);
});

// ── plazos en Windows (8/12): git que tarda al arrancar ──────────────────────────────────────────────────────────────
test('RaizDelRepo_GitLentoAlArrancar_SegundoIntento — @fix-plazos', (t) => {
  // 🔴 mutación: un solo intento (el plazo vencido se leía como «no es un repo» y no se miraba a las otras sesiones)
  if (process.platform === 'win32') { t.skip('NO MEDIDO en Windows: el git de juguete es un guion de sh'); return; }
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'live-git-lento-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const bin = path.join(base, 'bin');
  fs.mkdirSync(bin);
  const marca = path.join(base, 'ya');
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nif [ ! -e "${marca}" ]; then : > "${marca}"; /bin/sleep 2; fi\necho "${base}"\n`, { mode: 0o755 });
  const L = require(path.join(__dirname, '..', 'lib', 'live-sessions.js'));
  const antes = { PATH: process.env.PATH, plazos: { ...L.PLAZOS_GIT } };
  process.env.PATH = `${bin}${path.delimiter}${path.dirname(process.execPath)}`;
  t.after(() => { process.env.PATH = antes.PATH; Object.assign(L.PLAZOS_GIT, antes.plazos); });
  Object.assign(L.PLAZOS_GIT, { corto: 500, largo: 5000 });
  assert.strictEqual(L.raizDelRepo(base), base);
});

test('RaizDelRepo_LosSegundosIntentosTienenTope — @fix-plazos', (t) => {
  // 🔴 mutación: reintentar sin tope en cada pregunta (el aviso de arranque pregunta varias veces: 33-60 s con git lento)
  if (process.platform === 'win32') { t.skip('NO MEDIDO en Windows: el git de juguete es un guion de sh'); return; }
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'live-git-tope-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const bin = path.join(base, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\n/bin/sleep 1\necho "${base}"\n`, { mode: 0o755 });
  const L = require(path.join(__dirname, '..', 'lib', 'live-sessions.js'));
  const antes = { PATH: process.env.PATH, plazos: { ...L.PLAZOS_GIT } };
  process.env.PATH = `${bin}${path.delimiter}${path.dirname(process.execPath)}`;
  t.after(() => { process.env.PATH = antes.PATH; Object.assign(L.PLAZOS_GIT, antes.plazos); });
  // un tope chico y sin gastar: alcanza para una sola respuesta de 1 s
  Object.assign(L.PLAZOS_GIT, { corto: 500, largo: 5000, reintentos: 1800, gastado: 0 });
  assert.strictEqual(L.raizDelRepo(base), base, 'el primer segundo intento alcanza');
  assert.strictEqual(L.raizDelRepo(base), null, 'con el tope gastado, la segunda pregunta no alcanza');
});

test('LS9 Transcript_SubagentsOnlyUnderRecentMain @fix-T-814', () => {
  // 🔴 mutación: recorrer los subagentes de toda transcripción (miles de carpetas viejas demoraban el arranque), o no
  // recorrerlos cuando la principal se movió en el día (una sesión quieta con un pase largo en vuelo parecería muerta)
  const t = toy();
  const checkout = repo(t, 'producto');
  const conSub = (id, mainAgeMs) => {
    transcript(t, checkout, id, { ageMs: mainAgeMs });
    const sub = path.join(folderOf(t, checkout), id, 'subagents');
    fs.mkdirSync(sub, { recursive: true });
    const agent = path.join(sub, 'agent-x.jsonl');
    fs.writeFileSync(agent, '{}\n');
    age(agent, 1 * MIN);
  };
  conSub('aaaa1111-del-dia', 23 * 60 * MIN);
  conSub('bbbb2222-de-ayer', 25 * 60 * MIN);
  const leidas = [];
  const orig = fs.readdirSync;
  fs.readdirSync = function (dir, ...rest) { leidas.push(String(dir)); return orig.call(this, dir, ...rest); };
  let r;
  try { r = others(t, checkout); } finally { fs.readdirSync = orig; }
  assert.deepStrictEqual(r.sessions.map((s) => s.id), ['aaaa1111-del-dia'], JSON.stringify(r));
  assert.match(r.sessions[0].why, /subagente/);
  assert.ok(!leidas.some((d) => d.includes('bbbb2222-de-ayer')), `no se recorren los subagentes de la vieja: ${leidas.join(', ')}`);
});

test('LS10 ClaimedByOthers_LivingOnlyAndOwnWins @T-870', () => {
  // 🔴 mutación: contar el marcador muerto, la propia, o sacar de los controles un archivo que la propia también declara
  const t = toy();
  const checkout = repo(t, 'producto');
  const specs = repo(t, 'specs');
  const f = (d, n) => path.join(d, n);
  const vieja = new Date(Date.now() - 30 * 3600 * 1000).toISOString();
  // la otra: dos archivos, uno compartido con la propia, y su historia relativa a su repo, en otro repo
  marker(t, 'bbbb2222-otra', { storyId: '9.26', repoPath: checkout, filesTouched: [f(checkout, 'a.js'), f(checkout, 'comun.js'), 'relativa.js'], storyPath: '../specs/story-9.26.md' });
  marker(t, 'la-mia', { storyId: '9.18', repoPath: checkout, filesTouched: [f(checkout, 'comun.js')] });
  marker(t, 'dddd4444-vieja', { storyId: '9.3', repoPath: checkout, lastTouch: vieja, startedAt: vieja, filesTouched: [f(checkout, 'viejo.js')] });
  const r = LS.claimedByOthers({ selfSessionId: 'la-mia', home: t.home });
  assert.deepStrictEqual([...r.files].sort(), [f(checkout, 'a.js'), f(specs, 'story-9.26.md')].sort(), JSON.stringify([...r.files]));
  assert.deepStrictEqual(r.sessions.map((s) => s.storyId), ['9.26']);
  // sin la propia, lo compartido es de la otra
  assert.ok(LS.claimedByOthers({ selfSessionId: 'nadie', home: t.home }).files.has(f(checkout, 'comun.js')));
  // un marcador ilegible no declara nada y se dice
  marker(t, 'roto', '{', { name: 'roto.json' });
  assert.ok(LS.claimedByOthers({ selfSessionId: 'la-mia', home: t.home }).problems.some((p) => /roto\.json/.test(p)));
});

test('LS11 ClaimedByOthers_NoDateIsNotAlive @T-870', () => {
  // 🔴 mutación: un marcador sin fecha legible cuenta como vivo para siempre y tapa sus archivos a todas las sesiones
  const t = toy();
  const checkout = repo(t, 'producto');
  marker(t, 'ffff6666-sin-fecha', { storyId: '9.5', repoPath: checkout, lastTouch: undefined, filesTouched: [path.join(checkout, 'b.js')] });
  marker(t, 'gggg7777-fecha-rota', { storyId: '9.6', repoPath: checkout, lastTouch: 'ayer', filesTouched: [path.join(checkout, 'c.js')] });
  assert.strictEqual(LS.claimedByOthers({ selfSessionId: 'la-mia', home: t.home }).files.size, 0);
});
