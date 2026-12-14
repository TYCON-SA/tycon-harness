'use strict';
/**
 * story-index.test.js — los dos índices de historias (`specs/epics.md` y `specs/sprint-status.yaml`) salen del
 * frontmatter de cada historia, y nadie los edita a mano.
 *
 * El caso: dos ramas que suman una historia cada una chocaban en esos dos archivos aunque cada una sólo sumó su renglón,
 * y el índice escrito a mano se desfasaba del frontmatter. `scripts/tools/story-index.js` los arma; el pre-commit del
 * repo de historias frena el índice editado a mano en una rama (`--guard`), y main los regenera después de cada merge
 * (`--regenerate-on-main`).
 *
 * El repo de juguete vive en `fixtures/story-index/`: sus historias son `.md.tpl` (así no cuentan como historias del
 * arnés) y cada prueba las copia a una carpeta temporal como `.md`. Los esperados están escritos a mano y se comparan
 * byte por byte.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { emptyGitConfig } = require('./lib/empty-git-config.js');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..');
const TOOL = path.join(REPO, 'scripts', 'tools', 'story-index.js');
const FIXTURE = path.join(__dirname, 'fixtures', 'story-index');
const NUMBER = path.join(REPO, 'skills', 'tycon-create-story', 'scripts', 'story-number.js');
const TR = require(path.join(REPO, 'scripts', 'lib', 'team-repos.js'));
const { sinGitDelPadre } = require(path.join(REPO, 'scripts', 'lib', 'clean-git-env.js'));

const FECHA = '2026-11-06T12:00:00Z';
const EPICS = 'specs/epics.md';
const SPRINT = 'specs/sprint-status.yaml';
const AZURE_URL = 'https://dev.azure.com/acme/arnes/_git/historias';

function tmp(nombre) { return fs.mkdtempSync(path.join(os.tmpdir(), `story-index-${nombre}-`)); }

/** El entorno de un laboratorio: su HOME, sin la configuración de la máquina ni las variables de un hook de git. */
function entorno(home, extra = {}) {
  const env = sinGitDelPadre();
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_HOME', 'TYCON_STORY_SCAN_BUDGET_MS']) delete env[k];
  return {
    ...env, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: emptyGitConfig(),
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
    GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA, ...extra,
  };
}

function git(cwd, args, home) {
  const r = spawnSync('git', ['-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { cwd, env: entorno(home), encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/** Copia el juguete a una carpeta temporal: las historias pierden el `.tpl`. Devuelve la carpeta. */
function juguete(nombre, { sinEsperados = true } = {}) {
  const dir = tmp(nombre);
  fs.mkdirSync(path.join(dir, 'specs'), { recursive: true });
  for (const f of fs.readdirSync(path.join(FIXTURE, 'specs'))) {
    fs.copyFileSync(path.join(FIXTURE, 'specs', f), path.join(dir, 'specs', f.replace(/\.tpl$/, '')));
  }
  if (!sinEsperados) {
    fs.copyFileSync(path.join(FIXTURE, 'expected-epics.md'), path.join(dir, EPICS));
    fs.copyFileSync(path.join(FIXTURE, 'expected-sprint-status.yaml'), path.join(dir, SPRINT));
  }
  return dir;
}

function correr(args, { home, cwd, env } = {}) {
  const h = home || tmp('home');
  const r = spawnSync(process.execPath, [TOOL, ...args], { cwd: cwd || REPO, env: entorno(h, env), encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

const leer = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const esperado = (nombre) => fs.readFileSync(path.join(FIXTURE, nombre), 'utf8');
const historia = (epic, story, title, status) => `---\nepic: ${epic}\nstory: "${story}"\ntitle: "${title}"\nstatus: ${status}\n---\n\n# Story ${story}: ${title}\n`;

test('StoryIndex_BuildsBothIndexesFromFrontmatter (T1) @story-8.226 @ac-1', () => {
  const dir = juguete('t1');
  const r = correr(['--repo', dir, '--write']);
  assert.strictEqual(r.code, 0, r.out);
  const sprint = leer(dir, SPRINT);
  assert.match(sprint, /^ {2}1-2-alfa: done$/m);
  assert.match(sprint, /^ {2}2-17-1-epsilon: in-progress$/m, 'la 2.17.1 queda 2-17-1-<slug>');
  assert.match(sprint, /^ {2}1-10-beta: draft$/m, 'draft sigue siendo draft');
  assert.match(sprint, /^ {2}1-9-gamma: backlog$/m, 'backlog sigue siendo backlog');
  assert.match(leer(dir, EPICS), /\| 1\.2 \| Alfa \| done \| `specs\/story-1\.2-alfa\.md` \|/);
});

test('StoryIndex_SkipsIntents (T48) @story-8.258 @ac-9', () => {
  const dir = juguete('t48');
  // la intención va al lado de su historia, con su mismo nombre y `.intent.md`; no declara `story:`
  fs.writeFileSync(path.join(dir, 'specs', 'story-1.10-beta.intent.md'),
    '---\nid: story-1.10-beta\nstatus: draft\nobjective: "o"\noutcomes:\n  - "o"\n---\n\n## Preguntas abiertas\n\nNinguna.\n\n## Decisiones reservadas\n\nNinguna.\n');
  const r = correr(['--repo', dir, '--write']);
  assert.strictEqual(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /intent\.md/, 'la intención no figura, ni como historia ilegible');
  assert.strictEqual(leer(dir, EPICS).match(/specs\/story-1\.10-beta\.md/g).length, 1, 'la 1.10 sale una vez');
  assert.doesNotMatch(leer(dir, EPICS), /\.intent\.md/);
});

test('StoryIndex_FixedOrderMatchesExpectedOutput (T2) @story-8.226 @ac-2', () => {
  const dir = juguete('t2');
  assert.strictEqual(correr(['--repo', dir, '--write']).code, 0);
  assert.strictEqual(leer(dir, EPICS), esperado('expected-epics.md'));
  assert.strictEqual(leer(dir, SPRINT), esperado('expected-sprint-status.yaml'));
  const orden = leer(dir, SPRINT).split('\n').filter((l) => /^ {2}\d/.test(l)).map((l) => l.trim().split(':')[0]);
  assert.deepStrictEqual(orden.slice(0, 3), ['1-2-alfa', '1-9-gamma', '1-10-beta'], '1.9 antes que 1.10');
  assert.ok(orden.indexOf('2-17-delta') < orden.indexOf('2-17-1-epsilon'), '2.17.1 después de 2.17');
  assert.strictEqual(correr(['--repo', dir, '--write']).code, 0);
  assert.strictEqual(leer(dir, EPICS), esperado('expected-epics.md'), 'dos corridas dan lo mismo');
});

test('StoryIndex_EpicProseComesFromIntroFile (T3) @story-8.226 @ac-3', () => {
  const dir = juguete('t3');
  assert.strictEqual(correr(['--repo', dir, '--write']).code, 0);
  const epics = leer(dir, EPICS);
  assert.match(epics, /## Épica 1 — Uno\n\nLa épica uno junta lo primero\.\nTiene dos renglones de prosa\.\n/);
  assert.match(epics, /## Épica 2\n\n> sin introducción: falta en specs\/epics-intro\.md\n/);
  assert.ok(leer(dir, SPRINT).startsWith('# Generado por scripts/tools/story-index.js'), 'la cabecera la escribe el guion');
});

test('StoryIndex_CheckReportsWhetherIndexIsCurrent (T4) @story-8.226 @ac-4', () => {
  const dir = juguete('t4', { sinEsperados: false });
  assert.strictEqual(correr(['--repo', dir, '--check']).code, 0, 'al día');
  fs.writeFileSync(path.join(dir, 'specs', 'story-1.2-alfa.md'), historia(1, '1.2', 'Alfa', 'review'));
  const r = correr(['--repo', dir, '--check']);
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /1-2-alfa/, 'nombra la diferencia');
});

test('StoryIndex_UnreadableOrPartialScanDoesNotWrite (T5) @story-8.226 @ac-5 @ac-5.1', () => {
  const casos = [
    ['sin-status', 'story-1.20-rota.md', '---\nepic: 1\nstory: "1.20"\ntitle: "Rota"\n---\n', /story-1\.20-rota\.md.*status/],
    ['sin-epic', 'story-1.21-sin.md', '---\nstory: "1.21"\ntitle: "Sin"\nstatus: draft\n---\n', /story-1\.21-sin\.md.*epic/],
    ['fuera', 'story-ev-1.md', '---\nepic: 1\nstory: "EV-1"\ntitle: "Insumo"\nstatus: draft\n---\n', /story-ev-1\.md.*fuera del patrón/],
  ];
  for (const [nombre, archivo, texto, motivo] of casos) {
    const dir = juguete(`t5-${nombre}`);
    fs.writeFileSync(path.join(dir, 'specs', archivo), texto);
    const r = correr(['--repo', dir, '--write']);
    assert.strictEqual(r.code, 1, `${nombre}: ${r.out}`);
    assert.match(r.out, motivo, nombre);
    assert.ok(!fs.existsSync(path.join(dir, EPICS)) && !fs.existsSync(path.join(dir, SPRINT)), `${nombre}: no escribe nada`);
  }
  const dir = juguete('t5-partial', { sinEsperados: false });
  const w = correr(['--repo', dir, '--write'], { env: { TYCON_STORY_SCAN_BUDGET_MS: '-1' } });
  assert.strictEqual(w.code, 1, w.out);
  assert.match(w.out, /escaneo quedó incompleto/);
  const c = correr(['--repo', dir, '--check'], { env: { TYCON_STORY_SCAN_BUDGET_MS: '-1' } });
  assert.strictEqual(c.code, 1, 'incompleto no es «al día»');
  assert.strictEqual(leer(dir, EPICS), esperado('expected-epics.md'), 'no tocó lo escrito');
});

test('StoryIndex_ExistingReadersKeepWorking (T6) @story-8.226 @ac-6', () => {
  const home = tmp('home');
  const numero = (dir) => {
    git(dir, ['init', '-q'], home); git(dir, ['add', '-A'], home); git(dir, ['commit', '-qm', 'juguete'], home);
    const r = spawnSync(process.execPath, [NUMBER, 'next', '--repo', dir, '--epic', '1', '--no-fetch'], { env: entorno(home), encoding: 'utf8' });
    return JSON.parse(r.stdout).next;
  };
  const generado = juguete('t6-gen');
  assert.strictEqual(correr(['--repo', generado, '--write']).code, 0);
  const aMano = juguete('t6-esp', { sinEsperados: false });
  const n = numero(generado);
  assert.strictEqual(n, numero(aMano), 'el mismo número con el índice generado que con el esperado');
  assert.strictEqual(String(n), '1.12', 'la historia mínima 1.11 reserva su número');
  assert.match(leer(generado, EPICS), /^## Épica 1\b/m, 'el encabezado que lee el tablero nocturno');
});

// ── el freno del pre-commit del repo de historias ────────────────────────────────────────────────

/** El perfil instalado de juguete: team-repos.json con la clave del repo de historias. */
function perfil(modo) {
  const f = path.join(tmp('perfil'), 'team-repos.json');
  const repo = (r) => ({ platform: 'azure', org: 'acme', project: 'arnes', repo: r });
  fs.writeFileSync(f, JSON.stringify({ version: 1, public: { platform: 'github', org: 'acme', repo: 'arnes' }, profile: repo('perfil'), operations: repo('ops'),
    ...(modo ? { story_index: { repos: [{ repo: repo('historias'), mode: modo }] } } : {}) }));
  return f;
}

/** Un repo de historias con main y su índice generado, y su origin en Azure. */
function repoConIndice(nombre, home) {
  const dir = juguete(nombre);
  assert.strictEqual(correr(['--repo', dir, '--write']).code, 0);
  git(dir, ['init', '-q'], home); git(dir, ['remote', 'add', 'origin', AZURE_URL], home);
  git(dir, ['add', '-A'], home); git(dir, ['commit', '-qm', 'base'], home);
  return dir;
}

const guard = (dir, home, teamRepos) => correr(['--repo', dir, '--guard', ...(teamRepos ? ['--team-repos', teamRepos] : [])], { home, cwd: dir });

test('PreCommit_GeneratedIndexIsNotHandEditedOnBranch (T9) @story-8.226 @ac-8', () => {
  const home = tmp('home');
  const tr = perfil('generated');
  const dir = repoConIndice('t9', home);
  git(dir, ['checkout', '-qb', 'story/x'], home);
  fs.appendFileSync(path.join(dir, SPRINT), '  1-99-a-mano: draft\n');
  git(dir, ['add', SPRINT], home);
  let r = guard(dir, home, tr);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /story-index\.js --repo .* --write/, 'dice el comando que los regenera');
  // igual al generado: pasa
  git(dir, ['checkout', '-q', 'HEAD', '--', SPRINT], home);
  fs.writeFileSync(path.join(dir, 'specs', 'story-1.30-nueva.md'), historia(1, '1.30', 'Nueva', 'draft'));
  assert.strictEqual(correr(['--repo', dir, '--write']).code, 0);
  git(dir, ['add', '-A'], home);
  assert.strictEqual(guard(dir, home, tr).code, 0, 'el regenerado pasa');
  // un merge en curso pasa
  fs.appendFileSync(path.join(dir, EPICS), 'a mano\n'); git(dir, ['add', EPICS], home);
  fs.writeFileSync(path.join(dir, '.git', 'MERGE_HEAD'), `${git(dir, ['rev-parse', 'HEAD'], home)}\n`);
  assert.strictEqual(guard(dir, home, tr).code, 0, 'merge en curso');
  fs.rmSync(path.join(dir, '.git', 'MERGE_HEAD'));
  // main pasa; una rama desprendida cuenta como rama
  git(dir, ['stash', '-q'], home); git(dir, ['checkout', '-q', 'main'], home); git(dir, ['stash', 'pop', '-q', '--index'], home);
  assert.match(git(dir, ['diff', '--cached', '--name-only'], home), /epics\.md/, 'el índice a mano sigue preparado');
  assert.strictEqual(guard(dir, home, tr).code, 0, 'en main pasa');
  git(dir, ['checkout', '-q', '--detach'], home);
  assert.match(git(dir, ['diff', '--cached', '--name-only'], home), /epics\.md/);
  assert.strictEqual(guard(dir, home, tr).code, 1, 'desprendida cuenta como rama');
  // --mode dice el modo del repo (lo lee la skill que crea historias)
  assert.match(correr(['--repo', dir, '--mode', '--team-repos', tr], { home, cwd: dir }).out, /^generated$/m);
  assert.match(correr(['--repo', dir, '--mode', '--team-repos', perfil('manual')], { home, cwd: dir }).out, /^manual$/m);
  // sin perfil legible avisa y no frena; con manual no hace nada
  r = guard(dir, home, path.join(tmp('nada'), 'team-repos.json'));
  assert.strictEqual(r.code, 0); assert.match(r.out, /no pude leer/);
  assert.strictEqual(guard(dir, home, perfil('manual')).code, 0);
});

test('PreCommit_TwoBranchesEachAddAStoryWithoutConflict (T9) @story-8.226 @ac-8', () => {
  const home = tmp('home');
  const dir = repoConIndice('t9b', home);
  for (const [rama, n] of [['a', '1.40'], ['b', '1.41']]) {
    git(dir, ['checkout', '-qb', rama, 'main'], home);
    fs.writeFileSync(path.join(dir, 'specs', `story-${n}-r${rama}.md`), historia(1, n, `R${rama}`, 'draft'));
    git(dir, ['add', '-A'], home); git(dir, ['commit', '-qm', rama], home);
  }
  git(dir, ['checkout', '-q', 'main'], home);
  git(dir, ['merge', '-q', '--no-edit', 'a'], home);
  git(dir, ['merge', '-q', '--no-edit', 'b'], home);
  assert.strictEqual(correr(['--repo', dir, '--write']).code, 0);
  assert.match(leer(dir, SPRINT), /1-40-ra: draft\n {2}1-41-rb: draft/, 'las dos ramas entran sin choque y main regenera');
});

// ── la regeneración en main ──────────────────────────────────────────────────────────────────────

/** Un remoto desnudo con main y su índice al día, y un clon que hace de máquina del pipeline. */
function remotoYClon(nombre, home) {
  const semilla = repoConIndice(nombre, home);
  const remoto = `${tmp(`${nombre}-remoto`)}/r.git`;
  git(path.dirname(remoto), ['clone', '-q', '--bare', semilla, remoto], home);
  const clon = `${tmp(`${nombre}-clon`)}/c`;
  git(path.dirname(clon), ['clone', '-q', remoto, clon], home);
  return { semilla, remoto, clon };
}
const regenerar = (clon, home, extra = []) => correr(['--repo', clon, '--regenerate-on-main', ...extra], { home, cwd: clon });

test('StoryIndex_RegenerationOnMain (T16) @story-8.226 @ac-9', () => {
  const home = tmp('home');
  const { remoto, clon } = remotoYClon('t16', home);
  const antes = git(clon, ['ls-remote', remoto, 'main'], home);
  let r = regenerar(clon, home);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(git(clon, ['ls-remote', remoto, 'main'], home), antes, 'sin cambios no commitea');
  fs.writeFileSync(path.join(clon, 'specs', 'story-2.18-nueva.md'), historia(2, '2.18', 'Nueva', 'draft'));
  git(clon, ['add', '-A'], home); git(clon, ['commit', '-qm', 'merge de la historia'], home); git(clon, ['push', '-q', 'origin', 'main'], home);
  r = regenerar(clon, home);
  assert.strictEqual(r.code, 0, r.out);
  const msg = git(clon, ['log', '-1', '--format=%s', 'origin/main'], home);
  assert.match(msg, /\[skip ci\]/);
  assert.deepStrictEqual(git(clon, ['show', '--name-only', '--format=', 'origin/main'], home).split('\n').sort(), [EPICS, SPRINT]);
  fs.writeFileSync(path.join(clon, 'specs', 'story-2.19-rota.md'), '---\nepic: 2\nstory: "2.19"\n---\n');
  git(clon, ['add', '-A'], home); git(clon, ['commit', '-qm', 'rota'], home); git(clon, ['push', '-q', 'origin', 'main'], home);
  const tope = git(clon, ['ls-remote', remoto, 'main'], home);
  r = regenerar(clon, home);
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /story-2\.19-rota\.md/);
  assert.strictEqual(git(clon, ['ls-remote', remoto, 'main'], home), tope, 'un frontmatter ilegible no escribe');
});

test('StoryIndex_RegenerationOnMainSkipsHandWrittenIndex (T16) @story-8.226 @ac-9', () => {
  const home = tmp('home');
  const { remoto, clon } = remotoYClon('t16b', home);
  fs.writeFileSync(path.join(clon, SPRINT), 'development_status:\n  1-2-alfa: done   # escrito a mano\n');
  fs.writeFileSync(path.join(clon, 'specs', 'story-2.18-nueva.md'), historia(2, '2.18', 'Nueva', 'draft'));
  git(clon, ['add', '-A'], home); git(clon, ['commit', '-qm', 'todavía a mano'], home); git(clon, ['push', '-q', 'origin', 'main'], home);
  const tope = git(clon, ['ls-remote', remoto, 'main'], home);
  const r = regenerar(clon, home);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /todavía se escribe a mano/);
  assert.strictEqual(git(clon, ['ls-remote', remoto, 'main'], home), tope, 'un índice sin migrar no se pisa');
});

test('StoryIndex_TwoMergesInARow (T17) @story-8.226 @ac-9', () => {
  const home = tmp('home');
  const { remoto, clon } = remotoYClon('t17', home);
  fs.writeFileSync(path.join(clon, 'specs', 'story-2.20-a.md'), historia(2, '2.20', 'A', 'draft'));
  git(clon, ['add', '-A'], home); git(clon, ['commit', '-qm', 'a'], home); git(clon, ['push', '-q', 'origin', 'main'], home);
  // otro merge entra después de que el clon trajo main: el primer empuje choca
  const otro = `${tmp('t17-otro')}/o`;
  git(path.dirname(otro), ['clone', '-q', remoto, otro], home);
  fs.writeFileSync(path.join(otro, 'specs', 'story-2.21-b.md'), historia(2, '2.21', 'B', 'draft'));
  git(otro, ['add', '-A'], home); git(otro, ['commit', '-qm', 'b'], home);
  const r = regenerar(clon, home, ['--before-push', `git -C ${JSON.stringify(otro)} push -q origin main`]);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(git(clon, ['show', 'origin/main:specs/sprint-status.yaml'], home), /2-20-a: draft\n {2}2-21-b: draft/);
  // otro merge entra antes de cada empuje: al tercer choque deja el índice como estaba
  fs.writeFileSync(path.join(clon, 'specs', 'story-2.22-c.md'), historia(2, '2.22', 'C', 'draft'));
  git(clon, ['add', '-A'], home); git(clon, ['commit', '-qm', 'c'], home); git(clon, ['push', '-q', 'origin', 'main'], home);
  const o = JSON.stringify(otro);
  const siempre = `git -C ${o} pull -q --rebase origin main && git -C ${o} commit -q --allow-empty -m otro && git -C ${o} push -q origin main`;
  const res = regenerar(clon, home, ['--before-push', siempre]);
  assert.strictEqual(res.code, 1, res.out);
  assert.match(res.out, /3 intentos/);
  git(clon, ['fetch', '-q', 'origin'], home);
  assert.doesNotMatch(git(clon, ['show', 'origin/main:specs/sprint-status.yaml'], home), /2-22-c/, 'el índice queda como estaba');
});

// ── la migración y la clave del repo ─────────────────────────────────────────────────────────────

test('StoryIndex_MigrationReport (T18) @story-8.226 @ac-11', () => {
  const dir = juguete('t18');
  fs.writeFileSync(path.join(dir, SPRINT), [
    '# a mano', 'development_status:', '  epic-1: in-progress',
    '  1-2-alfa: in-progress   # se cerró en la demo', '  1-9-gamma: backlog', '1-50-perdida: ready-for-dev   # quedó sin archivo', '',
  ].join('\n'));
  const informe = path.join(dir, 'specs', 'qa', 'migracion.md');
  const r = correr(['--repo', dir, '--migrate', '--report', informe]);
  assert.strictEqual(r.code, 0, r.out);
  const txt = fs.readFileSync(informe, 'utf8');
  assert.match(txt, /1-2-alfa.*in-progress.*done/, 'estado distinto: gana el frontmatter');
  assert.match(txt, /1-50-perdida/, 'entrada sin archivo');
  const minima = leer(dir, 'specs/story-1.50-perdida.md');
  assert.match(minima, /^story: "1\.50"$/m);
  assert.match(minima, /^status: ready-for-dev$/m);
  assert.match(minima, /quedó sin archivo/, 'la nota pasa a su Change Log');
  assert.match(leer(dir, 'specs/story-1.2-alfa.md'), /## Change Log\n\n- .*se cerró en la demo/, 'la nota de una historia con archivo también');
  assert.match(leer(dir, SPRINT), /^ {2}1-50-perdida: ready-for-dev$/m, 'los índices quedan regenerados');
  assert.match(leer(dir, SPRINT), /^ {2}1-2-alfa: done$/m);
});

test('TeamRepos_StoryIndexKeyPerRepo (T19) @story-8.226 @ac-7 @ac-8', () => {
  const repo = { platform: 'azure', org: 'acme', project: 'arnes', repo: 'historias' };
  const base = { version: 1, public: { platform: 'github', org: 'acme', repo: 'arnes' }, profile: { ...repo, repo: 'perfil' }, operations: { ...repo, repo: 'ops' } };
  const ok = TR.parse(JSON.stringify({ ...base, story_index: { repos: [{ repo, mode: 'generated' }] } }));
  assert.deepStrictEqual(ok.problems, []);
  assert.strictEqual(TR.storyIndexFor(ok.data, repo).mode, 'generated');
  assert.strictEqual(TR.storyIndexFor(ok.data, { ...repo, repo: 'otro' }).mode, 'manual', 'sin entrada: manual');
  const mal = TR.parse(JSON.stringify({ ...base, story_index: { repos: [{ repo, mode: 'automagico' }] } }));
  assert.ok(mal.ok, 'un modo mal escrito no invalida el archivo entero');
  assert.ok((mal.sectionProblems.story_index || []).some((p) => p.path === 'story_index.repos.0.mode'), 'otro valor es un problema');
  assert.strictEqual(TR.storyIndexFor(mal.data, repo).mode, 'manual', 'y cae a manual');
  // el perfil que declara la clave pide la versión del arnés que la lee: un lector anterior descartaría el archivo entero
  const ORG = require(path.join(REPO, 'scripts', 'lib', 'org-config.js'));
  const pide = ORG.versionQuePide({ ...base, story_index: { repos: [{ repo, mode: 'generated' }] } });
  assert.ok(pide.claves.includes('story_index'));
  assert.strictEqual(pide.version, ORG.STORY_INDEX_SINCE);
});

// ── los bordes que encontró el pase adversarial ──────────────────────────────────────────────────

test('StoryIndex_GuardSeesRenamesAndBlankLines (T9) @story-8.226 @ac-8', () => {
  const home = tmp('home');
  const tr = perfil('generated');
  const dir = repoConIndice('t9-bordes', home);
  git(dir, ['checkout', '-qb', 'story/x'], home);
  git(dir, ['mv', EPICS, 'specs/epics-viejo.md'], home);
  assert.strictEqual(guard(dir, home, tr).code, 1, 'renombrar el índice es sacarlo');
  git(dir, ['mv', 'specs/epics-viejo.md', EPICS], home);
  fs.appendFileSync(path.join(dir, SPRINT), '\n\n\n');
  git(dir, ['add', SPRINT], home);
  assert.strictEqual(guard(dir, home, tr).code, 1, 'renglones en blanco de más tampoco son el generado');
});

test('StoryIndex_GuardComparesWithStagedStories (T9) @story-8.226 @ac-8', () => {
  const home = tmp('home');
  const tr = perfil('generated');
  const dir = repoConIndice('t9-preparado', home);
  git(dir, ['checkout', '-qb', 'story/x'], home);
  fs.writeFileSync(path.join(dir, 'specs', 'story-1.2-alfa.md'), historia(1, '1.2', 'Alfa', 'review'));
  assert.strictEqual(correr(['--repo', dir, '--write']).code, 0);
  git(dir, ['add', EPICS, SPRINT], home);
  assert.strictEqual(guard(dir, home, tr).code, 1, 'el índice tiene que ser el de las historias que se commitean, no el del disco');
  git(dir, ['add', '-A'], home);
  assert.strictEqual(guard(dir, home, tr).code, 0);
  // un borrador sin seguir en specs/ no entra en lo que se compara
  fs.writeFileSync(path.join(dir, 'specs', 'story-1.60-borrador.md'), historia(1, '1.60', 'Borrador', 'draft'));
  assert.strictEqual(guard(dir, home, tr).code, 0, 'lo que no está preparado no cuenta');
});

test('StoryIndex_GuardWithUnreadableRemoteDoesNotBlock (T9) @story-8.226 @ac-8', () => {
  const home = tmp('home');
  const dir = repoConIndice('t9-remoto', home);
  git(dir, ['remote', 'remove', 'origin'], home);
  git(dir, ['checkout', '-qb', 'story/x'], home);
  fs.appendFileSync(path.join(dir, SPRINT), '  1-99-a-mano: draft\n');
  git(dir, ['add', SPRINT], home);
  const r = guard(dir, home, perfil('generated'));
  assert.strictEqual(r.code, 0, 'sin remoto no sé qué repo es: manual');
});

test('StoryIndex_IncoherentIdsAreReported (T5) @story-8.226 @ac-5', () => {
  const casos = [
    ['otra-epica', 'story-9.3-b.md', historia(1, '9.3', 'B', 'draft'), /story-9\.3-b\.md.*épica/],
    ['guiones', 'story-2-10-c.md', historia(2, '2-10', 'C', 'draft'), /story-2-10-c\.md.*épica/],
    ['fuera-sin-nombre', 'material.md', '---\nepic: 1\nstory: "EV-2"\ntitle: "Insumo"\nstatus: draft\n---\n', /material\.md.*fuera del patrón/],
  ];
  for (const [nombre, archivo, texto, motivo] of casos) {
    const dir = juguete(`t5-${nombre}`);
    fs.writeFileSync(path.join(dir, 'specs', archivo), texto);
    const r = correr(['--repo', dir, '--write']);
    assert.strictEqual(r.code, 1, `${nombre}: ${r.out}`);
    assert.match(r.out, motivo, nombre);
  }
  const dir = juguete('t5-repetida');
  fs.writeFileSync(path.join(dir, 'specs', 'story-2.17-1-epsilon.md'), historia(2, '2.17', 'Otra', 'draft'));
  const r = correr(['--repo', dir, '--write']);
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /2-17-1-epsilon.*repetida/, 'dos historias con la misma clave');
});

test('StoryIndex_UnreadableInputsDoNotWrite (T5) @story-8.226 @ac-5', { skip: process.platform === 'win32' || process.getuid?.() === 0 ? 'los permisos de archivo no frenan en Windows ni como root' : false }, () => {
  const dir = juguete('t5-intro', { sinEsperados: false });
  fs.chmodSync(path.join(dir, 'specs', 'epics-intro.md'), 0o000);
  try {
    const r = correr(['--repo', dir, '--write']);
    assert.strictEqual(r.code, 1, r.out);
    assert.match(r.out, /epics-intro\.md/, 'una introducción que no se puede leer no es «sin introducción»');
    assert.strictEqual(leer(dir, EPICS), esperado('expected-epics.md'), 'no escribió');
  } finally { fs.chmodSync(path.join(dir, 'specs', 'epics-intro.md'), 0o644); }
  const idx = require(TOOL);
  fs.chmodSync(path.join(dir, SPRINT), 0o000);
  try {
    assert.strictEqual(idx.handWritten(dir), SPRINT, 'un índice que no se puede leer se trata como a mano: no se pisa');
    const m = correr(['--repo', dir, '--migrate', '--report', path.join(dir, 'specs', 'qa', 'm.md')]);
    assert.strictEqual(m.code, 1, `la migración no toma por vacío un índice que no se lee: ${m.out}`);
    assert.match(m.out, /sprint-status\.yaml/);
    assert.ok(!fs.existsSync(path.join(dir, 'specs', 'qa', 'm.md')), 'no escribió el informe');
  } finally { fs.chmodSync(path.join(dir, SPRINT), 0o644); }
});

test('StoryIndex_RegenerationOnMainSkipsHandWrittenEpics (T16) @story-8.226 @ac-9', () => {
  const home = tmp('home');
  const { remoto, clon } = remotoYClon('t16c', home);
  fs.rmSync(path.join(clon, SPRINT));
  fs.writeFileSync(path.join(clon, EPICS), '# Épicas\n\nLa prosa a mano.\n');
  git(clon, ['add', '-A'], home); git(clon, ['commit', '-qm', 'epics a mano'], home); git(clon, ['push', '-q', 'origin', 'main'], home);
  const tope = git(clon, ['ls-remote', remoto, 'main'], home);
  const r = regenerar(clon, home);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /todavía se escribe a mano/);
  assert.strictEqual(git(clon, ['ls-remote', remoto, 'main'], home), tope);
});

test('StoryIndex_MigrationEdgeCases (T18) @story-8.226 @ac-11', () => {
  const dir = juguete('t18-bordes');
  // un nombre propio de esta corrida: el de afuera de specs/ cae en la carpeta temporal compartida
  const fuera = `fuera-${path.basename(dir)}`;
  // una historia con CRLF recibe su nota en su Change Log, sin otro encabezado
  fs.writeFileSync(path.join(dir, 'specs', 'story-1.2-alfa.md'), '---\r\nepic: 1\r\nstory: "1.2"\r\ntitle: "Alfa"\r\nstatus: done\r\n---\r\n\r\n## Change Log\r\n\r\n- antes\r\n');
  // un archivo que ya existe con el nombre de la historia mínima no se pisa
  fs.writeFileSync(path.join(dir, 'specs', 'story-1.70-ocupada.md'), 'no es una historia\n');
  fs.writeFileSync(path.join(dir, SPRINT), [
    'development_status:',
    '  1-2-alfa: done   # nota de alfa',
    '  1-70-ocupada: backlog',
    '  1-80-2-factores: backlog   # ambigua: 1.80 o 1.80.2',
    `  1-91-a/../../../${fuera}: backlog   # un slug que saldría de specs/`,
    '',
  ].join('\n'));
  const informe = path.join(dir, 'specs', 'qa', 'm.md');
  const r = correr(['--repo', dir, '--migrate', '--report', informe]);
  assert.strictEqual(r.code, 1, `un archivo ocupado frena la migración: ${r.out}`);
  assert.match(r.out, /story-1\.70-ocupada\.md/, 'nombra el archivo ocupado');
  assert.strictEqual(leer(dir, 'specs/story-1.70-ocupada.md'), 'no es una historia\n', 'no lo pisó');
  fs.rmSync(path.join(dir, 'specs', 'story-1.70-ocupada.md'));
  const ok = correr(['--repo', dir, '--migrate', '--report', informe]);
  assert.strictEqual(ok.code, 0, ok.out);
  const alfa = leer(dir, 'specs/story-1.2-alfa.md');
  assert.strictEqual((alfa.match(/## Change Log/g) || []).length, 1, 'con CRLF encontró su Change Log');
  assert.match(alfa, /nota de alfa/);
  const txt = fs.readFileSync(informe, 'utf8');
  assert.match(txt, /1-80-2-factores.*ambigu/, 'una clave ambigua va al informe');
  assert.ok(!fs.readdirSync(path.join(dir, 'specs')).some((f) => f.startsWith('story-1.80')), 'y no inventa una historia');
  assert.match(txt, new RegExp(`1-91-a/\\.\\./\\.\\./\\.\\./${fuera}.*no va en un nombre de archivo`), 'un slug con / o .. va al informe');
  assert.ok(!fs.existsSync(path.join(dir, '..', `${fuera}.md`)) && !fs.existsSync(path.join(dir, `${fuera}.md`)), 'y no escribe fuera de specs/');
});

test('StoryIndex_TableCellEscapesBackslashBeforePipe @story-8.226', () => {
  const SI = require(TOOL);
  const out = SI.render([{ epic: '1', story: '1.1', title: 'a\\|b', status: 'draft', rel: 'specs/story-1.1-a.md', slug: 'a' }], new Map());
  // el texto `a\|b` queda `a\\\|b`: la barra escapada y la `|` escapada, una celda sola
  assert.ok(out[SI.EPICS].includes('| a\\\\\\|b |'), out[SI.EPICS]);
});

test('StoryIndex_OldEntriesParsesLongDashRunsInLinearTime @story-8.226', () => {
  const SI = require(TOOL);
  const malo = `0-${'!-'.repeat(50000)}`;
  const t0 = process.hrtime.bigint();
  assert.deepEqual(SI.oldEntries(malo), []);
  assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 2000, 'tardó demasiado: el patrón retrocede');
  assert.deepEqual(SI.oldEntries('  8-17-1-foo: done  # nota').map((e) => e.ids.map((i) => i.id)), [['8.17', '8.17.1']]);
});

// ── el índice no calla sus fallas: número repetido, carpeta que falta o no se lee, título en bloque ──────

test('StoryIndex_MismoNumeroOtroNombre_Avisa (T1) @story-8.282 @ac-1 @ac-27', () => {
  const dir = juguete('t1-repetido');
  fs.writeFileSync(path.join(dir, 'specs', 'story-1.2-otra.md'), historia(1, '1.2', 'Otra con el mismo número', 'draft'));
  const r = correr(['--repo', dir, '--write']);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /el número 1\.2 está repetido: specs\/story-1\.2-alfa\.md, specs\/story-1\.2-otra\.md/);
  assert.ok(!fs.existsSync(path.join(dir, EPICS)) && !fs.existsSync(path.join(dir, SPRINT)), 'no escribe nada');
  // el repo sano da lo mismo que hoy
  const sano = juguete('t1-sano');
  const w = correr(['--repo', sano, '--write']);
  assert.strictEqual(w.code, 0, w.out);
  assert.strictEqual(leer(sano, EPICS), esperado('expected-epics.md'));
  assert.strictEqual(leer(sano, SPRINT), esperado('expected-sprint-status.yaml'));
});

test('StoryIndex_SinSpecs_CreaLaCarpeta (T2) @story-8.282 @ac-2', () => {
  const dir = tmp('t2-sin-specs');
  const r = correr(['--repo', dir, '--write']);
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(fs.existsSync(path.join(dir, EPICS)) && fs.existsSync(path.join(dir, SPRINT)), 'escribió los dos');
  assert.match(leer(dir, SPRINT), /^development_status:$/m);
});

test('StoryIndex_EpicaConEspacioFinal_LaReconoce (T3) @story-8.282 @ac-3', () => {
  const dir = tmp('t3-intro');
  fs.mkdirSync(path.join(dir, 'specs'));
  fs.writeFileSync(path.join(dir, 'specs', 'epics-intro.md'), '# Intro\n\n## Épica 8 — El título \nLa prosa.\n\n## Épica 9 \nOtra.\n');
  const intro = require(TOOL).readIntro(dir);
  assert.deepStrictEqual(intro.get('8'), { title: 'El título', body: 'La prosa.' });
  assert.deepStrictEqual(intro.get('9'), { title: '', body: 'Otra.' });
});

test('StoryIndex_CarpetaIlegible_NoEsAlDia (T4) @story-8.282 @ac-4 @ac-2', { skip: process.platform === 'win32' || process.getuid?.() === 0 ? 'los permisos de archivo no frenan en Windows ni como root' : false }, () => {
  const dir = juguete('t4-ilegible');
  const specs = path.join(dir, 'specs');
  fs.chmodSync(specs, 0o000);
  try {
    for (const modo of ['--write', '--check']) {
      const r = correr(['--repo', dir, modo]);
      assert.strictEqual(r.code, 2, `${modo}: ${r.out}`);
      assert.match(r.out, /no se puede leer la carpeta specs \(EACCES\)/, modo);
      assert.doesNotMatch(r.out, /al día/, modo);
    }
    // los otros caminos que leen las historias también frenan (la regeneración en main usa build; la migración, collect)
    const SI = require(TOOL);
    assert.match(SI.build(dir).problems.join('\n'), /no se puede leer la carpeta specs/);
    assert.match(SI.collect(dir).problems.join('\n'), /no se puede leer la carpeta specs/);
    const m = correr(['--repo', dir, '--migrate', '--report', path.join(dir, 'informe.md')]);
    assert.strictEqual(m.code, 1, m.out);
    assert.ok(!fs.existsSync(path.join(dir, 'informe.md')), 'no migró');
  } finally { fs.chmodSync(specs, 0o755); }
  assert.ok(!fs.existsSync(path.join(dir, EPICS)) && !fs.existsSync(path.join(dir, SPRINT)), 'no escribió ningún índice');
  // una carpeta que no existe sigue siendo «sin historias» y se escribe
  const vacio = tmp('t4-sin-carpeta');
  assert.strictEqual(correr(['--repo', vacio, '--write']).code, 0);
});

test('StoryDiscovery_TituloEnBloque_LoLee (T5) @story-8.282 @ac-5', () => {
  const D = require(path.join(REPO, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-discovery.js'));
  const dir = tmp('t5-bloque');
  const probar = (cabecera) => {
    const f = path.join(dir, 'story-9.1-x.md');
    fs.writeFileSync(f, `---\nepic: 9\nstory: "9.1"\n${cabecera}\nstatus: draft\n---\n\n# x\n`);
    return D.probeStoryFile(f).title;
  };
  assert.strictEqual(probar('title: |\n  El título en bloque'), 'El título en bloque');
  assert.strictEqual(probar('title: |-\n  Dos\n  renglones'), 'Dos\nrenglones');
  assert.strictEqual(probar('title: >\n  Plegado\n  en uno'), 'Plegado en uno');
  assert.strictEqual(probar('title: >-\n  Otro'), 'Otro');
  // un indicador de bloque sin renglones con sangría no tiene valor: null, no «|»
  assert.strictEqual(probar('title: |'), null);
  assert.strictEqual(probar('title: "En línea"'), 'En línea', 'el título en línea, como hoy');
  // un renglón vacío es parte del bloque: no lo corta (el pase de la 8.282 A lo confirmó)
  assert.strictEqual(probar('title: |\n  Uno\n\n  Dos'), 'Uno\n\nDos');
  assert.strictEqual(probar('title: >\n  primera parte\n\n  segunda parte'), 'primera parte\nsegunda parte');
  assert.strictEqual(probar('title: |\n\n  texto'), 'texto', 'un renglón vacío antes del texto no lo vacía');
  // el indicador con comentario o con su sangría explícita sigue siendo un bloque
  assert.strictEqual(probar('title: | # comentario\n  uno'), 'uno');
  assert.strictEqual(probar('title: |2\n  uno'), 'uno');
  // entre comillas no es un indicador: es el texto
  assert.strictEqual(probar('title: "|"'), '|');
  // sólo el título se lee en bloque: las demás claves, como las leen los otros lectores del arnés
  const f = path.join(dir, 'story-9.2-y.md');
  fs.writeFileSync(f, '---\nepic: 9\nstory: "9.2"\ntitle: x\nstatus: >-\n  draft\n---\n');
  assert.strictEqual(D.probeStoryFile(f).status, '>-');
});

// ── El texto a mano de los índices, al migrar ────────────────────────────────────────────────────
// Un índice a mano guarda más que la nota de cada renglón. Cada renglón de ese texto termina en un solo lugar, y el
// informe cuenta cuántos fueron a cada uno.

/** Un juguete sin introducción de épicas, con los dos índices escritos a mano. */
function jugueteAMano(nombre, { sprint, epics }) {
  const dir = juguete(nombre);
  fs.rmSync(path.join(dir, 'specs', 'epics-intro.md'));
  fs.writeFileSync(path.join(dir, SPRINT), sprint.join('\n'));
  if (epics) fs.writeFileSync(path.join(dir, EPICS), epics.join('\n'));
  return dir;
}
const SPRINT_A_MANO = [
  '# Este archivo lo lee bmad-create-story.', '# Una nota general sin historia.', '',
  'generated: "2026-09-05"', 'last_updated: 2026-11-12   # una nota en una clave de arriba', 'development_status:', '',
  '  # ═══════════════════════════', '  # Épica 1: Lo primero', '  # ═══════════════════════════', '  epic-1: in-progress',
  '  # Prosa de la épica, escrita después de su renglón.', '  1-9-gamma: backlog',
  '  # La 1.2 se cerró después de la demo.', '  # Decisión del dev.', '  1-2-alfa: done',
  '  # Un comentario encima de una sin archivo.', '  1-50-perdida: backlog', '  epic-1-retrospective: optional', '',
  '  # Un comentario al final, de nadie.', '',
];
const EPICS_A_MANO = [
  '# Épicas del arnés', '', '> Índice mínimo.', '', '## Épica 1 — Uno', '', 'La prosa de la épica uno.', 'Sigue acá.', '',
  '| Story | Título | Depende de | Ficha |', '|---|---|---|---|',
  '| 1.2 | Alfa | — | ✅ **hecha** (2026-09-15) · `specs/story-1.2-alfa.md` |', '| 1.9 | Gamma | 1.2 | `specs/story-1.9-gamma.md` |',
  '| 1.77 | Fantasma | — | sin archivo |', '',
];

test('Migrate_CommentBlockAboveARowGoesToItsChangeLog (T20) @story-8.227 @ac-1', () => {
  const dir = jugueteAMano('t20', { sprint: SPRINT_A_MANO });
  const r = correr(['--repo', dir, '--migrate', '--report', path.join(dir, 'specs', 'qa', 'm.md')]);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(leer(dir, 'specs/story-1.2-alfa.md'), /comentario de su renglón en sprint-status\.yaml \(del índice\).*La 1\.2 se cerró después de la demo\. Decisión del dev\./);
  // el de encima de un renglón sin archivo va a la historia mínima que reserva su número
  assert.match(leer(dir, 'specs/story-1.50-perdida.md'), /Un comentario encima de una sin archivo\./);
});

test('Migrate_EpicsMdColumnsGoToTheChangeLog (T21) @story-8.227 @ac-1', () => {
  const dir = jugueteAMano('t21', { sprint: ['development_status:', '  1-2-alfa: done', '  1-9-gamma: backlog', ''], epics: EPICS_A_MANO });
  const r = correr(['--repo', dir, '--migrate', '--report', path.join(dir, 'specs', 'qa', 'm.md')]);
  assert.strictEqual(r.code, 0, r.out);
  const alfa = leer(dir, 'specs/story-1.2-alfa.md');
  assert.match(alfa, /notas de su renglón en epics\.md \(del índice\).*Ficha: ✅ \*\*hecha\*\* \(2026-09-15\)/);
  assert.doesNotMatch(alfa, /notas de su renglón.*specs\/story-1\.2-alfa\.md/, 'la ruta de la historia no es una nota: la arma el generado');
  assert.doesNotMatch(alfa, /Depende de: —/, 'una columna vacía (una raya) no es una nota');
  assert.match(leer(dir, 'specs/story-1.9-gamma.md'), /Depende de: 1\.2/);
});

test('Migrate_EpicProseStatusAndRetroGoToIntro (T22) @story-8.227 @ac-1', () => {
  const dir = jugueteAMano('t22', { sprint: SPRINT_A_MANO, epics: EPICS_A_MANO });
  const r = correr(['--repo', dir, '--migrate', '--report', path.join(dir, 'specs', 'qa', 'm.md')]);
  assert.strictEqual(r.code, 0, r.out);
  const intro = leer(dir, 'specs/epics-intro.md');
  assert.match(intro, /^## Épica 1 — Uno$/m);
  assert.match(intro, /La prosa de la épica uno\.\nSigue acá\./);
  assert.match(intro, /Estado de la épica en el índice a mano: in-progress; retrospectiva: optional\./);
  assert.match(intro, /> Épica 1: Lo primero/, 'el encabezado de la épica del sprint-status');
  assert.doesNotMatch(intro, /═/, 'un renglón de adorno no es texto');
  // la prosa vuelve en el índice generado
  assert.match(leer(dir, EPICS), /La prosa de la épica uno\./);
});

test('Migrate_LooseNotesInTheReportAndTheCountAddsUp (T23) @story-8.227 @ac-1 @ac-2', () => {
  const dir = jugueteAMano('t23', { sprint: SPRINT_A_MANO, epics: EPICS_A_MANO });
  const informe = path.join(dir, 'specs', 'qa', 'm.md');
  const r = correr(['--repo', dir, '--migrate', '--report', informe]);
  assert.strictEqual(r.code, 0, r.out);
  const txt = fs.readFileSync(informe, 'utf8');
  for (const suelto of ['Este archivo lo lee bmad-create-story.', 'Una nota general sin historia.', 'Un comentario al final, de nadie.', '> Índice mínimo.', 'Ficha: sin archivo', 'Título: Fantasma', 'una nota en una clave de arriba']) {
    assert.ok(txt.split('## Notas sin historia')[1].includes(suelto), `«${suelto}» va a Notas sin historia`);
  }
  const m = /a mano en los dos índices: (\d+)\. Al Change Log de su historia: (\d+)\. A\n\S+: (\d+)\. A «Notas sin historia»: (\d+)\./.exec(txt);
  assert.ok(m, txt);
  const [total, cl, intro, sin] = m.slice(1).map(Number);
  assert.strictEqual(cl + intro + sin, total, 'la suma da el total');
  // la cuenta es la de verdad. A los Change Logs (6): 2 + 1 comentarios, la ficha de alfa, y de gamma su dependencia y
  // su título a mano («Gamma», no el de la historia). A la introducción (4): dos de prosa, el título del sprint-status y
  // la prosa escrita después de `epic-1:`. Sueltos (8): las dos generales, la nota de `last_updated`, la del final del
  // sprint-status, el título y la cita de epics.md, y el título y la ficha de la fantasma, sin archivo
  assert.strictEqual(cl, 6);
  assert.strictEqual(intro, 4);
  assert.strictEqual(sin, 8);
  assert.match(txt, /Renglones de adorno \(═══, ───\), que no son\ntexto: 2\./);
});

test('Migrate_TwoReadingsThatExist_TheFileNameDecides (T25) @story-8.227 @ac-3', () => {
  // `2-17-1-epsilon` puede ser delta con slug «1-epsilon» o epsilon con slug «epsilon»: las dos existen
  const dir = jugueteAMano('t25', { sprint: ['development_status:', '  # la de epsilon, no la de delta', '  2-17-1-epsilon: backlog   # nota de epsilon', ''] });
  const informe = path.join(dir, 'specs', 'qa', 'm.md');
  const r = correr(['--repo', dir, '--migrate', '--report', informe]);
  assert.strictEqual(r.code, 0, r.out);
  const epsilon = leer(dir, 'specs/story-2.17.1-epsilon.md');
  assert.match(epsilon, /nota de epsilon/);
  assert.match(epsilon, /la de epsilon, no la de delta/);
  assert.doesNotMatch(leer(dir, 'specs/story-2.17-delta.md'), /epsilon/);
  assert.match(fs.readFileSync(informe, 'utf8'), /## Ambiguos \(no se tocan\)\n\n- ninguno/);
});

test('Migrate_SecondRunRefuses_HandTitleKept_EpicTextAfterItsLine_HeaderlessTable (T26) @story-8.227 @ac-1', () => {
  const dir = jugueteAMano('t26', { sprint: SPRINT_A_MANO, epics: [...EPICS_A_MANO, '## Épica 2 — Dos', '', '| 2.17 | Delta a mano | una nota sin cabecera |', ''] });
  const informe = path.join(dir, 'specs', 'qa', 'm.md');
  assert.strictEqual(correr(['--repo', dir, '--migrate', '--report', informe]).code, 0);
  // el título a mano que no es el de la historia va a su Change Log; el que coincide, no
  assert.match(leer(dir, 'specs/story-1.9-gamma.md'), /Título: Gamma;/);
  assert.doesNotMatch(leer(dir, 'specs/story-1.2-alfa.md'), /Título: Alfa/);
  // lo escrito después de `epic-1:` y antes de su primera historia es de la épica
  assert.match(leer(dir, 'specs/epics-intro.md'), /> Prosa de la épica, escrita después de su renglón\./);
  assert.doesNotMatch(leer(dir, 'specs/story-1.9-gamma.md'), /Prosa de la épica/);
  // una tabla sin cabecera no pierde su primera fila
  assert.match(leer(dir, 'specs/story-2.17-delta.md'), /Título: Delta a mano; columna 3: una nota sin cabecera/);
  // otra corrida sobre los índices ya generados no hace nada
  const antes = leer(dir, 'specs/story-1.2-alfa.md');
  const otra = correr(['--repo', dir, '--migrate', '--report', informe]);
  assert.strictEqual(otra.code, 1, otra.out);
  assert.match(otra.out, /ya son los generados/);
  assert.strictEqual(leer(dir, 'specs/story-1.2-alfa.md'), antes, 'no toca ninguna historia');
});

test('Migrate_SkippedByRequest_NoMinimalStory_TextInTheReport (T27) @story-8.227 @ac-1 @ac-3', () => {
  const dir = jugueteAMano('t27', { sprint: ['development_status:', '  # comentario de la salteada', '  1-50-perdida: done   # nota de la salteada', '  1-2-alfa: done', ''] });
  const informe = path.join(dir, 'specs', 'qa', 'm.md');
  const r = correr(['--repo', dir, '--migrate', '--report', informe, '--skip', '1.50']);
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(!fs.existsSync(path.join(dir, 'specs', 'story-1.50-perdida.md')), 'no crea su historia mínima');
  const txt = fs.readFileSync(informe, 'utf8');
  assert.match(txt, /## Salteadas a pedido[^\n]*\n\n- `1-50-perdida`: done/);
  assert.match(txt, /salteado a pedido\): nota de la salteada/, 'su nota va entera al informe');
  assert.match(txt, /encima de `1-50-perdida`: comentario de la salteada/, 'y el comentario encima de su renglón también');
  assert.doesNotMatch(leer(dir, SPRINT), /1-50-perdida/, 'queda fuera del índice generado');
});

test('Migrate_ExistingIntroIsNotOverwritten (T24) @story-8.227 @ac-1', () => {
  const dir = juguete('t24');
  const antes = leer(dir, 'specs/epics-intro.md');
  fs.writeFileSync(path.join(dir, SPRINT), ['development_status:', '  # Épica 1: un título viejo', '  epic-1: done', '  1-2-alfa: done', ''].join('\n'));
  const informe = path.join(dir, 'specs', 'qa', 'm.md');
  const r = correr(['--repo', dir, '--migrate', '--report', informe]);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(leer(dir, 'specs/epics-intro.md'), antes, 'la introducción que ya estaba no cambia');
  assert.match(fs.readFileSync(informe, 'utf8'), /la épica 1 \(ya tiene su introducción.*\): Épica 1: un título viejo/, 'lo del índice va al informe, entero');
});

test('Migrate_BlockThatNamesTheFirstStoryOfItsEpic_GoesToThatStory (T28) @story-8.227 @ac-1', () => {
  // encima de la primera historia de una épica, la prosa de la épica y la nota de la historia vienen en un solo bloque:
  // desde el renglón que arranca con el número de la historia, el bloque es de ella
  const sprint = ['development_status:', '  # Épica 1: Lo primero', '  epic-1: in-progress',
    '  # Prosa de la épica, escrita después de su renglón.', '  # 1.2 ESTACIONADA el 2026-09-18 (decisión del dev).',
    '  # Lo que falta: la medición.', '  1-2-alfa: backlog', '  1-9-gamma: backlog', ''];
  const dir = jugueteAMano('t28', { sprint });
  const r = correr(['--repo', dir, '--migrate', '--report', path.join(dir, 'specs', 'qa', 'm.md')]);
  assert.strictEqual(r.code, 0, r.out);
  const alfa = leer(dir, 'specs/story-1.2-alfa.md');
  assert.match(alfa, /1\.2 ESTACIONADA el 2026-09-18 \(decisión del dev\)\. Lo que falta: la medición\./);
  const intro = leer(dir, 'specs/epics-intro.md');
  assert.match(intro, /Prosa de la épica, escrita después de su renglón\./, 'lo de antes sigue siendo de la épica');
  assert.doesNotMatch(intro, /ESTACIONADA|Lo que falta/, 'y la nota de la historia no queda en la épica');
  // una barra invertida en la nota no cambia a quién va ni se pierde
  const barra = jugueteAMano('t28d', { sprint: ['development_status:', '  epic-1: in-progress', '  # Prosa de la épica.',
    '  # 1.2 la ruta C:\\dir\\a.md quedó así.', '  1-2-alfa: backlog', ''] });
  assert.strictEqual(correr(['--repo', barra, '--migrate', '--report', path.join(barra, 'specs', 'qa', 'm.md')]).code, 0);
  assert.ok(leer(barra, 'specs/story-1.2-alfa.md').includes('1.2 la ruta C:\\dir\\a.md quedó así.'), 'la nota con la barra va entera a la historia');
  assert.ok(!leer(barra, 'specs/epics-intro.md').includes('C:\\dir'), 'y no queda en la épica');
  // un número que sigue con otro dígito es otra historia: el número tiene que terminar ahí
  const otra = jugueteAMano('t28b', { sprint: ['development_status:', '  epic-1: in-progress', '  # 1.20 es otra historia.', '  1-2-alfa: backlog', ''] });
  assert.strictEqual(correr(['--repo', otra, '--migrate', '--report', path.join(otra, 'specs', 'qa', 'm.md')]).code, 0);
  assert.match(leer(otra, 'specs/epics-intro.md'), /1\.20 es otra historia\./);
  // salteada a pedido: la nota que la nombra va entera al informe, no a la épica
  const salt = jugueteAMano('t28c', { sprint: ['development_status:', '  epic-1: in-progress', '  # 1.x: lo de la épica.',
    '  # 1.50 se sigue en el plan.', '  1-50-perdida: done', '  1-2-alfa: done', ''] });
  const informe = path.join(salt, 'specs', 'qa', 'm.md');
  assert.strictEqual(correr(['--repo', salt, '--migrate', '--report', informe, '--skip', '1.50']).code, 0);
  assert.match(fs.readFileSync(informe, 'utf8'), /encima de `1-50-perdida`: 1\.50 se sigue en el plan\./);
  const introSalt = leer(salt, 'specs/epics-intro.md');
  assert.match(introSalt, /1\.x: lo de la épica\./);
  assert.doesNotMatch(introSalt, /1\.50 se sigue/);
});

test('Migrate_ChangeLogOfAnotherLevel_IsUsed_NotDuplicated (T29) @story-8.227 @ac-1', () => {
  const dir = jugueteAMano('t29', { sprint: ['development_status:', '  1-2-alfa: done   # nota de alfa', ''] });
  fs.writeFileSync(path.join(dir, 'specs', 'story-1.2-alfa.md'),
    `${historia(1, '1.2', 'Alfa', 'done')}\n## Dev Agent Record\n\n### Change Log\n\n- antes\n\n## Review Follow-ups\n\n- nada\n`);
  const r = correr(['--repo', dir, '--migrate', '--report', path.join(dir, 'specs', 'qa', 'm.md')]);
  assert.strictEqual(r.code, 0, r.out);
  const alfa = leer(dir, 'specs/story-1.2-alfa.md');
  assert.strictEqual((alfa.match(/^#+ Change Log$/gm) || []).length, 1, 'un solo Change Log: el que ya estaba');
  assert.match(alfa, /### Change Log\n\n[^\n]*nota de alfa[^\n]*\n- antes\n\n## Review Follow-ups/, 'la nota arriba, en el de nivel 3');
});
