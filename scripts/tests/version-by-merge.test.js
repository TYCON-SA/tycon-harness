'use strict';

/**
 * version-by-merge.test.js — el número de versión lo pone una etiqueta, una por día, no cada pedido.
 *
 * Una máquina instalada compara números `AAAA.MM.DD.N` para saber si hay algo nuevo. Con `numbering: "merge-tag"` en
 * `version.json`, el número de un commit es el de su etiqueta `v<número>` (la pone .github/workflows/version-tag.yml
 * con scripts/ci/version-tag.js cuando la noche de Windows sobre main dio entera en verde); el `version` del archivo
 * queda fijo como piso, que es lo que mira una máquina con el código de antes. Lo que no puede pasar:
 *   · que dos merges tomen el mismo número, o que el número baje (un reloj atrasado, el piso, la etiqueta de ayer);
 *   · que una máquina quede sin actualizarse: la vieja (mira el archivo) ve el piso subir una vez; la nueva lee la
 *     etiqueta, y una punta que todavía no la tiene espera en silencio —y lo dice si la espera pasa de unas horas—;
 *   · que una punta que se miró antes de su etiqueta quede recordada con el piso y no se baje nunca;
 *   · que un pedido toque el número cuando lo pone la etiqueta, o que saque la marca;
 *   · que el workflow que etiqueta cambie de forma sin que se diga, o que aparezca otro con permiso de escritura.
 *
 * Todo corre sobre repos de juguete (git de verdad) y clientes de mentira: no sale a la red.
 *
 * stable-data: T13 y T20 miden la espera de la etiqueta contra el reloj de verdad a propósito (es lo que hace la máquina:
 * «hace cuántas horas»), con márgenes de horas; los commits igual llevan fecha fija y el mantenimiento de git apagado.
 *
 * Correr: node --test scripts/tests/version-by-merge.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const VO = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'version-order.js'));
const PG = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'public-git.js'));
const SRC = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'sources.js'));
const RL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'release.js'));
const REPORT = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'report.js'));
const VT = require(path.join(ROOT, 'scripts', 'ci', 'version-tag.js'));
const WF = require(path.join(ROOT, 'scripts', 'ci', 'check-public-workflow.js'));
const TOOL = path.join(ROOT, 'scripts', 'ci', 'version-tag.js');

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'version-by-merge-'));
test.after(() => { fs.rmSync(SCRATCH, { recursive: true, force: true }); });

// un git sin la configuración de la máquina (sus hooks globales, su firma) ni la del proceso que corre la prueba
const EMPTY_CONFIG = path.join(SCRATCH, 'gitconfig-vacio');
fs.writeFileSync(EMPTY_CONFIG, '');
// commits con fecha fija (el sha sale siempre igual) y sin el mantenimiento automático de git, que queda corriendo
// desprendido y toca el `.git` del laboratorio
const ENV = (() => {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/.test(k)) env[k] = v;
  return Object.assign(env, { GIT_CONFIG_GLOBAL: EMPTY_CONFIG, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'maintenance.auto', GIT_CONFIG_VALUE_0: 'false',
    GIT_AUTHOR_DATE: '2030-01-15T12:00:00Z', GIT_COMMITTER_DATE: '2030-01-15T12:00:00Z',
    GIT_AUTHOR_NAME: 'Prueba', GIT_AUTHOR_EMAIL: 'prueba@example.invalid', GIT_COMMITTER_NAME: 'Prueba', GIT_COMMITTER_EMAIL: 'prueba@example.invalid' });
})();
const git = (dir, args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const FLOOR = '2030.01.15.7';
const marked = (version) => `${JSON.stringify({ version, numbering: 'merge-tag', source: { harness: 'x' }, transformed: [] }, null, 2)}\n`;
const plain = (version) => `${JSON.stringify({ version, source: { harness: 'x' }, transformed: [] }, null, 2)}\n`;

let serial = 0;
/** Un remoto desnudo y un clon con un primer commit; `text` es el version.json. */
function toy(text = marked(FLOOR)) {
  const base = path.join(SCRATCH, `r${serial += 1}`);
  const pub = path.join(base, 'pub.git');
  const work = path.join(base, 'work');
  fs.mkdirSync(base, { recursive: true });
  execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', pub], { env: ENV });
  execFileSync('git', ['init', '--quiet', '--initial-branch=main', work], { env: ENV });
  fs.writeFileSync(path.join(work, 'version.json'), text);
  git(work, ['add', '-A']);
  git(work, ['commit', '--quiet', '-m', 'inicio']);
  git(work, ['remote', 'add', 'origin', pub]);
  git(work, ['push', '--quiet', 'origin', 'main']);
  return { pub, work };
}
/** Un commit más en main, empujado (lo que deja la cola al mergear). */
function merge(work, name) {
  fs.writeFileSync(path.join(work, `${name}.txt`), `${name}\n`);
  git(work, ['add', '-A']);
  git(work, ['commit', '--quiet', '-m', name]);
  git(work, ['push', '--quiet', 'origin', 'main']);
  return git(work, ['rev-parse', 'HEAD']);
}
const tagCli = (work, sha, today, extra = []) => spawnSync(process.execPath, [TOOL, 'tag', '--root', work, '--sha', sha, '--today', today, ...extra], { encoding: 'utf8', env: ENV });
const remoteTags = (pub) => git(pub, ['tag', '--list', 'v*']).split('\n').filter(Boolean).sort();

// ── el número por etiqueta, en la librería compartida ────────────────────────────────────────────────────────────────
test('T1 VersionOrder_TagHelpers_OnlyNumberedTagsCount', () => {
  assert.strictEqual(VO.fromTag('v2030.01.15.3'), '2030.01.15.3');
  assert.strictEqual(VO.fromTag('refs/tags/v2030.01.15.3'), '2030.01.15.3');
  for (const bad of ['2030.01.15.3', 'v2030.1.15.3', 'v2030.01.15.0', 'vX', 'release-1', '', null]) assert.strictEqual(VO.fromTag(bad), null, `${bad} no es un número`);
  assert.strictEqual(VO.tagName('2030.01.15.3'), 'v2030.01.15.3');
  assert.strictEqual(VO.bestTag(['v2030.01.15.9', 'v2030.01.15.10', 'otra', 'v2030.01.14.99']), '2030.01.15.10', 'por partes numéricas, no como texto');
  assert.strictEqual(VO.bestTag([]), null);
  assert.strictEqual(VO.numberedByTag({ version: FLOOR, numbering: 'merge-tag' }), true);
  assert.strictEqual(VO.numberedByTag({ version: FLOOR }), false);
  assert.strictEqual(VO.numberedByTag(null), false);
});

test('T2 ParseInfoRefs_ReadsTags_AnnotatedPeeled', () => {
  const pkt = (t) => `${(Buffer.byteLength(t, 'latin1') + 4).toString(16).padStart(4, '0')}${t}`;
  const advert = (lines) => Buffer.from(`${pkt('# service=git-upload-pack\n')}0000${lines.map(pkt).join('')}0000`, 'latin1');
  const [A, B, T] = ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)];
  const r = PG.parseInfoRefs(advert([
    `${A} refs/heads/main\0multi_ack agent=x\n`,
    `${A} refs/tags/v2030.01.15.8\n`,
    `${T} refs/tags/v2030.01.15.9\n`,
    `${B} refs/tags/v2030.01.15.9^{}\n`,
  ]));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.heads, { main: A });
  assert.deepStrictEqual(r.tags, { 'v2030.01.15.8': A }, 'sólo las livianas (las del merge): una anotada no numera, igual que en la API y en un clon');
  assert.strictEqual(B.length, 40);
});

// ── el número que sigue ──────────────────────────────────────────────────────────────────────────────────────────────
test('T3 NextNumber_AboveTagsAndFloor_NeverBackwards', () => {
  assert.strictEqual(VT.nextNumber({ today: '2030.01.15', tags: [], floor: FLOOR }), '2030.01.15.8', 'el mismo día que el piso: arriba del piso');
  assert.strictEqual(VT.nextNumber({ today: '2030.01.16', tags: [], floor: FLOOR }), '2030.01.16.1');
  assert.strictEqual(VT.nextNumber({ today: '2030.01.16', tags: ['v2030.01.16.1', 'v2030.01.16.2'], floor: FLOOR }), '2030.01.16.3');
  // un reloj atrasado (o una corrida que tardó) no da un número menor que el último
  assert.strictEqual(VT.nextNumber({ today: '2030.01.14', tags: ['v2030.01.16.4'], floor: FLOOR }), '2030.01.16.5');
  assert.strictEqual(VT.nextNumber({ today: '2030.01.14', tags: [], floor: FLOOR }), '2030.01.15.8');
  // las etiquetas que no son de número no cuentan
  assert.strictEqual(VT.nextNumber({ today: '2030.01.16', tags: ['release', 'v1'], floor: FLOOR }), '2030.01.16.1');
});

test('T4 Decide_TaggedOrOlderThanATag_DoesNothing_OffMainRefuses', () => {
  const sha = 'd'.repeat(40);
  const base = { sha, onMain: true, today: '2030.01.16', tags: [], floor: FLOOR };
  assert.deepStrictEqual(VT.decide(base), { action: 'tag', name: 'v2030.01.16.1', version: '2030.01.16.1' });
  const tagged = VT.decide({ ...base, ownTags: ['v2030.01.16.1'], laterTags: ['v2030.01.16.1'], tags: ['v2030.01.16.1'] });
  assert.strictEqual(tagged.action, 'skip');
  assert.match(tagged.reason, /ya tiene su número/);
  const old = VT.decide({ ...base, laterTags: ['v2030.01.16.1'], tags: ['v2030.01.16.1'] });
  assert.strictEqual(old.action, 'skip');
  assert.match(old.reason, /adentro de una versión más nueva \(v2030\.01\.16\.1\)/);
  const off = VT.decide({ ...base, onMain: false });
  assert.strictEqual(off.action, 'refuse');
});

// 🔴 Falla con: numerar la punta en vez del commit que la noche probó; un número más alto en un commit más viejo; o un número
// en un commit que no está en main
test('T5 TagCli_RealRepos_NumbersTheTestedCommit_NeverAnOlderOne_NeverOffMain', () => {
  const { pub, work } = toy();
  const first = git(work, ['rev-parse', 'HEAD']);
  const a = tagCli(work, first, '2030.01.16');
  assert.strictEqual(a.status, 0, a.stderr);
  assert.match(a.stdout, /v2030\.01\.16\.1/);
  // otra vez sobre el mismo commit: nada
  const again = tagCli(work, first, '2030.01.16');
  assert.strictEqual(again.status, 0);
  assert.match(again.stdout, /ya tiene su número/);
  // la noche probó `third`, y mientras tanto entró otro merge: numera el probado, no la punta
  const second = merge(work, 'b');
  const third = merge(work, 'c');
  const tip = merge(work, 'd');
  assert.strictEqual(tagCli(work, third, '2030.01.17').status, 0);
  assert.strictEqual(git(pub, ['rev-list', '-n', '1', 'v2030.01.17.1']), third);
  // uno anterior al numerado no recibe un número más alto
  const late = tagCli(work, second, '2030.01.17');
  assert.strictEqual(late.status, 0);
  assert.match(late.stdout, /versión más nueva/);
  assert.deepStrictEqual(remoteTags(pub), ['v2030.01.16.1', 'v2030.01.17.1']);
  // una por día: la segunda, sólo aprobada. --dry-run no crea ni empuja
  for (const extra of [[], ['--approved', 'false'], ['--approved', '']]) assert.match(tagCli(work, tip, '2030.01.17', extra).stdout, /hoy ya salió v2030\.01\.17\.1/);
  assert.deepStrictEqual(remoteTags(pub), ['v2030.01.16.1', 'v2030.01.17.1']);
  assert.match(tagCli(work, tip, '2030.01.17', ['--approved', 'true', '--dry-run']).stdout, /pondría v2030\.01\.17\.2/);
  assert.match(tagCli(work, tip, '2030.01.18', ['--dry-run']).stdout, /pondría v2030\.01\.18\.1/);
  // un commit que no está en main: no pude (2), sin etiqueta
  git(work, ['checkout', '--quiet', '-b', 'otra']);
  fs.writeFileSync(path.join(work, 'x.txt'), 'x\n');
  git(work, ['add', '-A']);
  git(work, ['commit', '--quiet', '-m', 'fuera de main']);
  const off = tagCli(work, git(work, ['rev-parse', 'HEAD']), '2030.01.17');
  assert.strictEqual(off.status, 2);
  assert.match(off.stderr, /no está en main/);
  assert.deepStrictEqual(remoteTags(pub), ['v2030.01.16.1', 'v2030.01.17.1']);
  // un sha que no es un commit completo: no pude (2), nunca un verde
  assert.strictEqual(tagCli(work, 'abc', '2030.01.16').status, 2);
});

// ── la noche entera, antes de numerar ───────────────────────────────────────────────────────────────────────────────
const NIGHTLY = '.github/workflows/windows-nightly.yml';
const TOY_NIGHTLY = ['name: windows-nightly', 'on:', '  schedule:', 'jobs:',
  ...[['scenarios', 'Noche · ${{ matrix.scenario }}', 'a, b'], ['rehearsal', 'Noche · instalador · ${{ matrix.scenario }}', 'a']].flatMap(([id, name, list]) => [
    `  ${id}:`, '    if: ${{ !inputs.suites }}', `    name: ${name}`, '    strategy:', '      matrix:', `        scenario: [${list}]`, '']),
  '  named:', '    if: ${{ inputs.suites }}', '    name: Suelta · ${{ matrix.scenario }} (parcial, no cuenta como noche)', '    strategy:', '      matrix:', '        scenario: [x]', ''].join('\n');
const TOY_JOBS = ['Noche · a', 'Noche · b', 'Noche · instalador · a'];
const job = (name, conclusion = 'success', status = 'completed') => ({ name, conclusion, status });
const nightRun = (sha, over = {}) => ({ id: 7, path: NIGHTLY, head_sha: sha, head_branch: 'main', event: 'schedule', status: 'completed', conclusion: 'success', ...over });

// 🔴 Falla con: una lista de trabajos con menos de los que corren de noche: la versión saldría sin haber probado todo
test('NightlyJobNames_RealFile_EveryScenarioOfTheThreeJobs_NotThePartial', () => {
  const file = path.join(ROOT, NIGHTLY);
  if (!fs.existsSync(file)) return;   // el repo del equipo no lleva la carpeta
  const W = require(path.join(ROOT, 'scripts', 'ci', 'windows-pr.js'));
  const R = require(path.join(ROOT, 'scripts', 'ci', 'windows-rehearsal.js'));
  const names = VT.nightlyJobNames(fs.readFileSync(file, 'utf8'));
  const own = [...W.SUITE_SCENARIOS, ...W.SCENARIOS.filter((x) => !W.BRAKE_SCENARIOS.includes(x)), ...W.BENCH_SCENARIOS].map((s) => `Windows de noche · ${s}`);
  assert.deepStrictEqual([...names].sort(), [...own, ...R.SCENARIOS.map((s) => `Windows de noche · instalador · ${s}`)].sort());
  assert.strictEqual(names.length, 39);
  // la marca de la corrida parcial es la que se reconoce
  assert.match(fs.readFileSync(file, 'utf8'), /^ {4}name: Windows · .*\(parcial, no cuenta como noche\)$/m);
  assert.deepStrictEqual(VT.nightlyJobNames(TOY_NIGHTLY), TOY_JOBS);
  assert.deepStrictEqual(VT.nightlyJobNames(TOY_NIGHTLY.replace(/\n/g, '\r\n')), TOY_JOBS);
  for (const bad of ['', 'jobs:\n', TOY_NIGHTLY.replace('scenario: [a, b]', 'scenario: ${{ fromJSON(x) }}'), TOY_NIGHTLY.replace('Noche · instalador ·', 'Noche ·')]) assert.throws(() => VT.nightlyJobNames(bad));
});

// 🔴 Falla con: numerar con un trabajo que falta, salteado, cancelado o en rojo; con la corrida de otra rama, otro commit u otro
// workflow; o poner en rojo una corrida parcial
test('NightlyVerdict_EveryJobGreen_OrNoNumber', () => {
  const sha = 'a'.repeat(40);
  const of = (jobs, over) => VT.nightlyVerdict({ run: nightRun(sha, over), jobs, expected: TOY_JOBS, sha });
  const all = TOY_JOBS.map((n) => job(n));
  assert.deepStrictEqual(of(all), { full: true });
  assert.deepStrictEqual(of([...all, job('Suelta · ${{ matrix.scenario }} (parcial, no cuenta como noche)', 'skipped')], { event: 'workflow_dispatch' }), { full: true });
  assert.match(of(all.slice(1)).problem, /faltan 1 de 3 trabajos \(Noche · a\)/);
  for (const c of ['skipped', 'cancelled', 'failure', 'neutral', null]) assert.match(of([...all.slice(1), job('Noche · a', c)]).problem, /no está en verde: Noche · a/, String(c));
  assert.match(of([...all.slice(1), job('Noche · a', null, 'in_progress')]).pending, /^no medido: .*Noche · a$/, 'sin resultado todavía no es un rojo');
  assert.match(of([job('Noche · a', null, 'in_progress'), job('Noche · b', 'failure'), all[2]]).problem, /no está en verde: Noche · b/, 'un rojo gana');
  assert.match(of([...all, job('Noche · a', 'failure')]).problem, /no está en verde/, 'uno verde y uno rojo con el mismo nombre');
  assert.deepStrictEqual(of([job('Suelta · x (parcial, no cuenta como noche)'), job('Noche · ${{ matrix.scenario }}', 'skipped')]), { partial: true });
  assert.match(of([]).problem, /faltan 3 de 3/, 'sin trabajos y sin la marca de parcial: no se supone parcial');
  for (const over of [{ head_sha: 'b'.repeat(40) }, { head_branch: 'otra' }, { event: 'pull_request' }, { path: '.github/workflows/ci.yml' }, { conclusion: 'failure' }, { status: 'in_progress', conclusion: null }]) {
    assert.match(of(all, over).problem, /no sirve para numerar/, JSON.stringify(over));
  }
});

// 🔴 Falla con: una segunda versión el mismo día sin que nadie la apruebe; o numerar cuando GitHub no dio los trabajos
test('Plan_FirstOfTheDayTags_SecondAsks_PartialNothing_NoAnswerThrows', async () => {
  const { work } = toy();
  fs.mkdirSync(path.join(work, path.dirname(NIGHTLY)), { recursive: true });
  fs.writeFileSync(path.join(work, NIGHTLY), TOY_NIGHTLY);
  const first = merge(work, 'a');
  const all = TOY_JOBS.map((n) => job(n));
  const github = (sha, jobs = all, total = jobs.length) => async (_m, route) => ({ status: 200, json: route.endsWith('/7') ? nightRun(sha) : { total_count: total, jobs } });
  const ask = (sha, today, api = github(sha)) => VT.plan(work, { sha, run: '7', today, api, wait: async () => {} });
  assert.strictEqual((await ask(first, '2030.01.16')).next, 'tag');
  assert.strictEqual((await ask(first, '2030.01.16', github(first, [job('Suelta · x (parcial, no cuenta como noche)')]))).next, 'none');
  assert.strictEqual(tagCli(work, first, '2030.01.16').status, 0);
  assert.strictEqual((await ask(first, '2030.01.16')).next, 'none', 'ya tiene su número');
  const second = merge(work, 'b');
  const again = await ask(second, '2030.01.16');
  assert.strictEqual(again.next, 'approval');
  assert.match(again.why, /hoy ya salió v2030\.01\.16\.1/);
  assert.strictEqual((await ask(second, '2030.01.17')).next, 'tag', 'al otro día, sin pedir nada');
  // sin la lista entera, sin respuesta o con un trabajo de menos: no se numera
  await assert.rejects(ask(second, '2030.01.17', github(second, all, 140)), /lista entera/);
  await assert.rejects(ask(second, '2030.01.17', github(second, all.slice(1))), /no corrió entera/);
  let calls = 0;
  await assert.rejects(ask(second, '2030.01.17', async () => { calls += 1; return { status: 502, json: null }; }), /no contestó .*HTTP 502/);
  assert.strictEqual(calls, 3, 'un 502 se reintenta');
  calls = 0;
  await assert.rejects(ask(second, '2030.01.17', async () => { calls += 1; return { status: 403, json: null }; }), /HTTP 403/);
  assert.strictEqual(calls, 1, 'un 403 no');
  calls = 0;
  await assert.rejects(ask(second, '2030.01.17', async () => { calls += 1; return { status: 429, json: null }; }), /^Error: no medido: .*HTTP 429/);
  assert.strictEqual(calls, 3, 'un 429 se reintenta');
  for (const empty of [{}, []]) await assert.rejects(ask(second, '2030.01.17', async () => ({ status: 200, json: empty })), /no medido: la plataforma no dio los datos/);
  // un trabajo que figura sin terminar: se vuelve a preguntar, y si sigue igual, no medido
  const late = [job(TOY_JOBS[0], null, 'in_progress'), ...all.slice(1)];
  let asked = 0;
  const settles = async (m, route) => { if (!route.endsWith('/7')) asked += 1; return github(second, asked < 2 ? late : all)(m, route); };
  assert.strictEqual((await ask(second, '2030.01.17', settles)).next, 'tag');
  await assert.rejects(ask(second, '2030.01.17', github(second, late)), /no medido: la plataforma todavía no da el resultado/);
  await assert.rejects(VT.plan(work, { sha: second, run: 'x', today: '2030.01.17', api: github(second) }), /número de la ejecución/);
  // por la consola, sin el ambiente de Actions: 2, nunca un verde
  const cli = spawnSync(process.execPath, [TOOL, 'plan', '--root', work, '--sha', second, '--run', '7'], { encoding: 'utf8', env: { ...ENV, GITHUB_TOKEN: '', GITHUB_OUTPUT: '' } });
  assert.strictEqual(cli.status, 2, cli.stderr);
});

// 🔴 Falla con: una consulta mal armada (la dirección, el permiso) o un paso que no deja su respuesta en la salida: el trabajo que
// etiqueta lee `next`, y sin ella no sale ninguna versión
test('PlanCli_ToyServer_WritesNext_OnlyWhenItCould', async () => {
  const { work } = toy();
  fs.mkdirSync(path.join(work, path.dirname(NIGHTLY)), { recursive: true });
  fs.writeFileSync(path.join(work, NIGHTLY), TOY_NIGHTLY);
  const sha = merge(work, 'a');
  const seen = [];
  let jobs = TOY_JOBS.map((n) => job(n));
  const server = require('http').createServer((req, res) => {
    seen.push(`${req.headers.authorization} ${req.url}`);
    const body = req.url === '/repos/acme/x/actions/runs/7' ? nightRun(sha) : req.url === '/repos/acme/x/actions/runs/7/jobs?per_page=100' ? { total_count: jobs.length, jobs } : null;
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const run = (name) => new Promise((resolve) => {
    const output = path.join(path.dirname(work), `${name}.out`);
    fs.writeFileSync(output, '');
    const env = { ...ENV, GITHUB_TOKEN: 'de-juguete', GITHUB_REPOSITORY: 'acme/x', GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: '' };
    const c = require('child_process').spawn(process.execPath, [TOOL, 'plan', '--root', work, '--sha', sha, '--run', '7', '--today', '2030.01.16'], { env });
    let err = '';
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (status) => resolve({ status, err, next: fs.readFileSync(output, 'utf8') }));
  });
  try {
    const ok = await run('verde');
    assert.deepStrictEqual([ok.status, ok.next], [0, 'next=tag\n'], ok.err);
    assert.ok(seen.length === 2 && seen.every((l) => l.startsWith('Bearer de-juguete ')), seen.join('\n'));
    jobs = jobs.slice(1);
    const bad = await run('falta');
    assert.deepStrictEqual([bad.status, bad.next], [2, ''], bad.err);
    assert.match(bad.err, /no corrió entera/);
  } finally { server.close(); }
});

// 🔴 Falla con: una consulta sin tope (el trabajo espera hasta que lo cortan), o un corte o una página de error tomados por respuesta
test('Client_HangCutOrNotJson_NeverAnAnswer', async () => {
  const server = require('http').createServer((req, res) => {
    if (req.url.endsWith('/html')) { res.writeHead(200); res.end('<html>'); return; }
    if (req.url.endsWith('/cut')) { res.writeHead(200, { 'content-length': '100' }); res.write('{"a":'); setTimeout(() => res.destroy(), 20); return; }
    if (req.url.endsWith('/half')) { res.writeHead(200); res.write('{'); }   // y /hang: nunca contesta
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  try {
    const api = VT.client({ token: 'x', repo: 'acme/x', base: `http://127.0.0.1:${server.address().port}`, capMs: 300 });
    assert.deepStrictEqual(await api('GET', '/html'), { status: 200, json: null });
    for (const route of ['/cut', '/half', '/hang']) await assert.rejects(api('GET', route), undefined, route);
  } finally { server.closeAllConnections(); server.close(); }
});

// ── el paso `version` de la CI pública ───────────────────────────────────────────────────────────────────────────────
test('T6 CheckPr_WithMark_NumberUntouched_WithoutMark_MustRise', () => {
  const m = (version) => ({ version, numbering: 'merge-tag' });
  assert.strictEqual(VT.checkPr(m(FLOOR), m(FLOOR)).ok, true);
  const bumped = VT.checkPr(m(FLOOR), m('2030.01.15.8'));
  assert.strictEqual(bumped.ok, false);
  assert.match(bumped.line, /lo pone una etiqueta, una por día/);
  const unmarked = VT.checkPr(m(FLOOR), { version: FLOOR });
  assert.strictEqual(unmarked.ok, false);
  assert.match(unmarked.line, /marca/);
  // sin la marca en la base (antes de la transición): como siempre, el número sube
  assert.strictEqual(VT.checkPr({ version: FLOOR }, m('2030.01.15.8')).ok, true, 'el pedido de la transición: trae la marca y sube');
  assert.match(VT.checkPr({ version: FLOOR }, { version: FLOOR }).line, /cada pedido sube la versión/);
  assert.strictEqual(VT.checkPr(null, m(FLOOR)).ok, true, 'la base no numera versiones');
  assert.strictEqual(VT.checkPr(m(FLOOR), null).blocked, true, 'la punta sin version.json: no pude');
});

test('T7 CheckPrCli_ReadsBothCommits', () => {
  const { work } = toy();
  const base = git(work, ['rev-parse', 'HEAD']);
  const same = merge(work, 'x');
  const run = (tip) => spawnSync(process.execPath, [TOOL, 'check-pr', '--root', work, '--base', base, '--tip', tip], { encoding: 'utf8', env: ENV });
  assert.strictEqual(run(same).status, 0);
  fs.writeFileSync(path.join(work, 'version.json'), marked('2030.01.15.8'));
  git(work, ['commit', '--quiet', '-am', 'sube']);
  const r = run(git(work, ['rev-parse', 'HEAD']));
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /el pedido no toca version\.json/);
});

// ── las máquinas con clon ────────────────────────────────────────────────────────────────────────────────────────────
test('T8 Sources_VersionAt_TagWins_UntaggedIsPending', () => {
  const { work } = toy();
  const head = git(work, ['rev-parse', 'HEAD']);
  const before = SRC.versionAt(work, head, { env: ENV });
  assert.deepStrictEqual([before.status, before.version, Boolean(before.tagged), Boolean(before.pending)], ['ok', FLOOR, false, true], 'sin etiqueta: el piso, esperando');
  git(work, ['tag', 'v2030.01.16.4', head]);
  const after = SRC.versionAt(work, head, { env: ENV });
  assert.deepStrictEqual([after.status, after.version, Boolean(after.tagged), Boolean(after.pending)], ['ok', '2030.01.16.4', true, false]);
  // un commit de antes (sin la marca): su archivo, como siempre, con la misma forma de respuesta que antes
  const { work: old } = toy(plain(FLOOR));
  assert.deepStrictEqual(SRC.versionAt(old, 'HEAD', { env: ENV }), { status: 'ok', version: FLOOR, reason: null });
});

test('T9 Sources_Assess_PendingTipIsUpToDate_TaggedTipIsNew', () => {
  const { work } = toy();
  const installed = git(work, ['rev-parse', 'HEAD']);
  git(work, ['tag', 'v2030.01.16.1', installed]);
  const tip = merge(work, 'b');
  const src = { name: 'harness', dir: work, rewrites: true };
  const waiting = SRC.assess(src, installed, tip, { env: ENV });
  assert.deepStrictEqual([waiting.status, waiting.pending], ['up_to_date', true], 'la punta todavía sin etiqueta: no se aplica, y no es «más vieja»');
  git(work, ['tag', 'v2030.01.16.2', tip]);
  const now = SRC.assess(src, installed, tip, { env: ENV });
  assert.deepStrictEqual([now.status, now.numbers], ['new', { from: '2030.01.16.1', to: '2030.01.16.2' }]);
  // una máquina en un commit de antes de la transición (su archivo dice un número menor): la punta etiquetada es nueva
  const { work: w2 } = toy(plain('2030.01.15.6'));
  const before = git(w2, ['rev-parse', 'HEAD']);
  fs.writeFileSync(path.join(w2, 'version.json'), marked(FLOOR));
  git(w2, ['commit', '--quiet', '-am', 'la transición']);
  const transition = git(w2, ['rev-parse', 'HEAD']);
  assert.strictEqual(SRC.assess({ name: 'harness', dir: w2, rewrites: true }, before, transition, { env: ENV }).status, 'up_to_date', 'la transición sin etiqueta todavía espera');
  git(w2, ['tag', 'v2030.01.15.8', transition]);
  assert.strictEqual(SRC.assess({ name: 'harness', dir: w2, rewrites: true }, before, transition, { env: ENV }).status, 'new');
});

test('T10 Sources_Fetch_BringsTheTags', () => {
  const { pub, work } = toy();
  const clone = path.join(SCRATCH, `c${serial += 1}`);
  execFileSync('git', ['clone', '--quiet', '--no-tags', pub, clone], { env: ENV });
  const tip = merge(work, 'b');
  git(work, ['tag', 'v2030.01.16.1', tip]);
  git(work, ['push', '--quiet', 'origin', 'refs/tags/v2030.01.16.1']);
  const f = SRC.fetch({ name: 'harness', dir: clone, ref: 'main', rewrites: true }, { env: ENV, budgetS: 30 });
  assert.strictEqual(f.ok, true, f.reason);
  assert.strictEqual(SRC.versionAt(clone, 'refs/remotes/origin/main', { env: ENV }).version, '2030.01.16.1');
});

test('T11 Report_Derive_NumberIsTheTagAtHead', () => {
  const { work } = toy();
  const state = { tree: work, sources: [] };
  assert.strictEqual(REPORT.derive(state, { env: ENV }).number, FLOOR, 'sin etiqueta: el piso');
  git(work, ['tag', 'v2030.01.16.3', 'HEAD']);
  assert.strictEqual(REPORT.derive(state, { env: ENV }).number, '2030.01.16.3');
});

// ── las máquinas sin clon ────────────────────────────────────────────────────────────────────────────────────────────
/** Un cliente de mentira: el raw contesta el version.json que se le dé; la API no se usa (si se usa, la prueba falla). */
function fakeClient(rawByCommit) {
  const asked = [];
  return {
    asked,
    public: PG.bases({}),
    deadline: Date.now() + 60000,
    getPublic(url) {
      asked.push(url);
      const sha = Object.keys(rawByCommit).find((s) => url.includes(s));
      return sha ? { ok: true, status: 200, body: Buffer.from(rawByCommit[sha]) } : { ok: true, status: 404, body: Buffer.alloc(0) };
    },
    get(route) { throw new Error(`la API no se tenía que usar: ${route}`); },
  };
}

test('T12 Release_NumberAt_TagFirst_PendingIsNotRemembered', () => {
  const [A, B] = ['a'.repeat(40), 'b'.repeat(40)];
  const c = fakeClient({ [A]: marked(FLOOR), [B]: plain('2030.01.15.6') });
  const tips = {};
  const pending = RL.numberAt(c, 'o/n', A, tips, {});
  assert.deepStrictEqual([pending.version, pending.pending, Boolean(pending.tagged)], [FLOOR, true, false]);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(tips, A), false, 'la punta sin etiqueta no se recuerda con el piso');
  // llega la etiqueta: su número, sin pedir el raw
  const before = c.asked.length;
  const tagged = RL.numberAt(c, 'o/n', A, tips, { 'v2030.01.16.2': A });
  assert.deepStrictEqual([tagged.version, tagged.tagged], ['2030.01.16.2', true]);
  assert.strictEqual(c.asked.length, before, 'la etiqueta viene en info/refs: ningún pedido más');
  assert.strictEqual(tips[A], '2030.01.16.2');
  // aun si una mirada vieja dejó el piso recordado, la etiqueta gana
  assert.strictEqual(RL.numberAt(c, 'o/n', A, { [A]: FLOOR }, { 'v2030.01.16.2': A }).version, '2030.01.16.2');
  // un commit de antes (sin la marca): su archivo, recordado como siempre
  const old = RL.numberAt(c, 'o/n', B, tips, {});
  assert.deepStrictEqual([old.version, old.pending], ['2030.01.15.6', false]);
  assert.strictEqual(tips[B], '2030.01.15.6');
});

test('T13 Release_PendingTag_QuietFirst_SaysItAfterHours', () => {
  const t = { ref: 'main', commit: 'a'.repeat(40) };
  const src = { version: '2030.01.16.1', etags: {} };
  const quiet = RL.pendingTag(src, t, []);
  assert.deepStrictEqual([quiet.status, quiet.code], ['up_to_date', 0]);
  assert.match(quiet.lines[0], /todavía no tiene su número/);
  assert.strictEqual(src.etags.pending.sha, t.commit);
  // la misma punta, horas después: ya no es «recién entró»
  src.etags.pending.since = new Date(Date.now() - RL.PENDING_TAG_SAY_MS - 60000).toISOString();
  const loud = RL.pendingTag(src, t, []);
  assert.deepStrictEqual([loud.status, loud.code], ['blocked', 2]);
  assert.match(loud.lines[0], /ninguna máquina se actualiza/);
  // otra punta, también sin etiqueta: la cuenta NO vuelve a empezar (con merges seguidos el aviso saldría nunca)
  const other = RL.pendingTag(src, { ref: 'main', commit: 'b'.repeat(40) }, []);
  assert.strictEqual(other.status, 'blocked');
  // una mirada que ya no espera (la punta tiene su número) borra la racha: la próxima espera arranca de cero
  delete src.etags.pending;
  assert.strictEqual(RL.pendingTag(src, { ref: 'main', commit: 'c'.repeat(40) }, []).status, 'up_to_date');
});

// La racha de puntas sin etiqueta sigue sólo mientras la punta pendiente anterior siga sin la suya (issue #2051): una
// máquina que miró justo después de un merge, quedó apagada y vuelve a mirar justo después de otro merge no ve una
// racha, ve dos esperas cortas.
// 🔴 Falla con: el «since» de la punta anterior, que ya recibió su número, arrastrado a la punta nueva: el aviso dice
// «lleva 65 h sin su número» de una punta que entró recién.
test('T13b Release_PendingTag_PreviousTipGotItsTag_StartsOver', () => {
  const A = 'a'.repeat(40);
  const B = 'b'.repeat(40);
  const viejo = new Date(Date.now() - 65 * 3600000).toISOString();
  // A ya tiene su etiqueta: la racha se cortó y B recién entró
  let src = { version: '2030.01.16.1', etags: { pending: { sha: A, since: viejo } } };
  let r = RL.pendingTag(src, { ref: 'main', commit: B, tags: { 'v2030.01.16.2': A } }, []);
  assert.deepStrictEqual([r.status, r.code], ['up_to_date', 0]);
  assert.match(r.lines[0], /todavía no tiene su número/);
  assert.notStrictEqual(src.etags.pending.since, viejo, 'la espera arranca de nuevo');
  // también si A está entre las puntas vistas con número
  src = { version: '2030.01.16.1', etags: { pending: { sha: A, since: viejo }, tips: { [A]: '2030.01.16.2' } } };
  assert.strictEqual(RL.pendingTag(src, { ref: 'main', commit: B, tags: {} }, []).status, 'up_to_date');
  // A sigue sin etiqueta: la racha sigue y el aviso sale (el proceso que etiqueta no corre)
  src = { version: '2030.01.16.1', etags: { pending: { sha: A, since: viejo } } };
  r = RL.pendingTag(src, { ref: 'main', commit: B, tags: { 'v2030.01.16.1': 'c'.repeat(40) } }, []);
  assert.deepStrictEqual([r.status, src.etags.pending.since], ['blocked', viejo]);
});

test('T14 Release_TagsByApi_OnlyLightweightNumberedTags', () => {
  const c = {
    get(route) {
      assert.match(route, /\/git\/matching-refs\/tags\/v$/);
      return { ok: true, status: 200, json: [
        { ref: 'refs/tags/v2030.01.16.1', object: { type: 'commit', sha: 'a'.repeat(40) } },
        { ref: 'refs/tags/v2030.01.16.2', object: { type: 'tag', sha: 'f'.repeat(40) } },
      ] };
    },
  };
  const t = RL.tagsByApi(c, 'o/n');
  assert.deepStrictEqual(t, { ok: true, tags: { 'v2030.01.16.1': 'a'.repeat(40) } });
  assert.strictEqual(RL.tagNumberOf(t.tags, 'a'.repeat(40)), '2030.01.16.1');
  assert.strictEqual(RL.tagNumberOf(t.tags, 'b'.repeat(40)), null);
});

// ── los workflows del repo público ───────────────────────────────────────────────────────────────────────────────────
test('T15 Workflows_OnlyCiAndTagger_TaggerHasItsExactShape', () => {
  const dir = path.join(ROOT, '.github', 'workflows');
  if (!fs.existsSync(dir)) return;   // el repo del equipo no lleva la carpeta: la mira la copia pública
  // la lista cerrada: la CI, el que etiqueta, el que publica el instalador de npm y el de la imagen del sitio
  assert.deepStrictEqual([...WF.WORKFLOWS].sort(), ['ci.yml', 'code-scanning.yml', 'npm-publish.yml', 'site-image.yml', 'version-tag.yml', 'windows-nightly.yml']);
  assert.deepStrictEqual(WF.strayWorkflows(fs.readdirSync(dir)), [], 'en .github/workflows/ sólo la CI, el que etiqueta, el que publica en npm, el de la imagen del sitio y el análisis de CodeQL');
  assert.deepStrictEqual(WF.strayWorkflows(['ci.yml', 'version-tag.yml', 'npm-publish.yml', 'otro.yml']), ['otro.yml']);
  assert.deepStrictEqual(WF.check(fs.readFileSync(path.join(dir, 'npm-publish.yml'), 'utf8'), { publisher: true }), [], 'el que publica cumple su forma');
  const text = fs.readFileSync(path.join(dir, 'version-tag.yml'), 'utf8');
  assert.deepStrictEqual(WF.check(text, { tagger: true }), [], 'el workflow que etiqueta cumple su forma');
  const broken = (from, to) => WF.check(text.replace(from, to), { tagger: true }).map((b) => b.rule);
  assert.ok(broken('  contents: read\n', '  contents: write\n').includes('permissions'), 'escritura para todo el workflow: rojo');
  assert.ok(broken('cancel-in-progress: false', 'cancel-in-progress: true').includes('tag-gate'), 'cortar una ejecución en fila: rojo');
  assert.ok(broken('  workflow_dispatch:\n', '  pull_request_target:\n  workflow_dispatch:\n').includes('pull-request-target'));
  // la versión sale sólo con la noche en verde, o con la prueba corta y la aprobación: sin eso, rojo
  for (const [from, to, rule = 'tag-gate'] of [
    ["(needs.plan.outputs.next == 'tag' || ", "(github.event.workflow_run.conclusion == 'success' || "],
    ["needs.plan.outputs.next == 'approval'", "needs.plan.outputs.next == 'tag'"],
    [' --approved "${APPROVED}"', ' --approved true'], ['      actions: read\n', '      actions: write\n', 'permissions'],
    [" || needs.urgent-approval.result == 'success'", " || github.event_name == 'workflow_dispatch'"],
    ['    needs: [plan, windows-short]\n', '    needs: [plan]\n'], ['    environment: urgent-version\n', ''],
    ['    branches: [main]\n', '', 'triggers'], ['--run "${RUN_ID}"', '--run "${GITHUB_RUN_ID}"'],
    // una noche parcial numeraría: la respuesta escrita a mano, el verde de la ejecución en vez de «plan», u otro commit
    ['next: ${{ steps.plan.outputs.next }}', 'next: tag'],
    [" && github.event.workflow_run.conclusion == 'success'\n", '\n'],
    ['      TAG_SHA: ${{ github.event.workflow_run.head_sha }}\n', '      TAG_SHA: ${{ github.sha }}\n'],
    ["APPROVED: ${{ needs.urgent-approval.result == 'success' }}", 'APPROVED: true'],
    // el único trabajo que escribe no corre otra cosa, y ningún otro escribe ni lleva variables propias
    ['      - name: La etiqueta con el número de esta versión\n', '      - run: git push origin HEAD:main\n      - name: La etiqueta con el número de esta versión\n'],
    ['          MAINTAINER_LOGINS: ', '          NODE_OPTIONS: --require ./x.js\n          MAINTAINER_LOGINS: '],
    ['  windows-short:\n', '  windows-short:\n    permissions:\n      contents: write\n', 'permissions'],
    ['  windows-short:\n', '  windows-short:\n    env:\n      SHELLOPTS: noexec\n', 'plain-form'],
    ['  windows-short:\n', '  windows-short:\n    continue-on-error: true\n', 'plain-form'],
    ['      - name: La prueba corta de Windows\n', '      - name: La prueba corta de Windows\n        continue-on-error: true\n', 'aggregate-job'],
    ['  windows-short:\n', '  public-ci:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hola\n  windows-short:\n', 'aggregate-job'],
  ]) {
    assert.ok(text.includes(from), from);
    assert.ok(broken(from, to).includes(rule), `${from.trim()} → ${to.trim() || 'nada'}: rojo en ${rule}`);
  }
  // adentro del trabajo que etiqueta, tampoco en el paso que lee el Node ni en el checkout
  const tagAt = text.indexOf('\n  tag:\n');
  for (const [from, to] of [['        run: |\n', '        run: |\n          git push origin HEAD:main\n'], ['          fetch-depth: 0\n', '          fetch-depth: 0\n          ref: otra\n']]) {
    const changed = text.slice(0, tagAt) + text.slice(tagAt).replace(from, to);
    assert.deepStrictEqual(WF.check(changed, { tagger: true }).map((b) => b.rule), ['tag-gate'], `en el trabajo que etiqueta, ${to.trim()}: rojo`);
  }
  assert.match(text, /windows-pr\.js --scenario "\$env:SCENARIO" --work "\$env:WORK" --mode block\n {10}exit \$LASTEXITCODE\n/, 'una falla nueva de la prueba corta frena');
  // los escenarios de la prueba corta existen, y la noche que se espera se llama así
  const short = /scenario: \[([^\]]*)\]/.exec(text)[1].split(', ');
  for (const sc of short) assert.ok(require(path.join(ROOT, 'scripts', 'ci', 'windows-pr.js')).SCENARIOS.includes(sc), sc);
  assert.match(fs.readFileSync(path.join(dir, 'windows-nightly.yml'), 'utf8'), /^name: windows-nightly$/m);
  assert.match(text, /^    workflows: \[windows-nightly\]$/m);
  // una acción por su tag, que alguien puede mover, es rojo
  const checkout = /actions\/checkout@[0-9a-f]{40}/.exec(text)[0];
  assert.ok(broken(checkout, 'actions/checkout@v7').includes('uses-by-sha'), 'una acción por tag: rojo');
  assert.ok(broken('run: node scripts/ci/version-tag.js tag', 'env:\n          T: ${{ secrets.X }}\n        run: node scripts/ci/version-tag.js tag').includes('secrets'));
  // la versión de la semana va DESPUÉS de etiquetar, y lleva el token de la corrida, como el que mira la noche (crear una release es
  // una llamada a la API): en el paso que etiqueta, o con otro nombre, es rojo
  const tagStep = text.indexOf('node scripts/ci/version-tag.js tag');
  assert.ok(tagStep > 0 && text.indexOf('node scripts/ci/weekly-release.js --sha "${TAG_SHA}"') > tagStep, 'la versión de la semana, después de etiquetar');
  assert.ok(broken('run: node scripts/ci/version-tag.js tag', 'env:\n          GITHUB_TOKEN: ${{ github.token }}\n        run: node scripts/ci/version-tag.js tag').includes('secrets'), 'el token en el paso que etiqueta: rojo');
  assert.ok(broken('GITHUB_TOKEN: ${{ github.token }}', 'GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}').includes('secrets'), 'el token por el contexto de secretos: rojo');
  assert.ok(broken('MAINTAINER_LOGINS: ${{ vars.MAINTAINER_LOGINS }}', 'MAINTAINER_LOGINS: ${{ github.token }}').includes('secrets'), 'el token en otro renglón: rojo');
  // el control de la CI sigue igual
  assert.deepStrictEqual(WF.check(fs.readFileSync(path.join(dir, 'ci.yml'), 'utf8')), []);
});

test('T16 RealVersionJson_CarriesTheMark', () => {
  if (!fs.existsSync(path.join(ROOT, 'version.json'))) return;   // el repo de mantenimiento no lo lleva: lo mira el público
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
  assert.strictEqual(VO.numberedByTag(j), true, 'version.json dice que el número lo pone la etiqueta');
  assert.strictEqual(VO.isOrdered(j.version), true, 'y su piso tiene forma de número');
});

// ── lo que encontró la revisión de la transición ─────────────────────────────────────────────────────────────────────
test('T17 Release_CachedTip_KeepsTheTagMark_OldEntriesNotTrusted', () => {
  // la punta recordada con su ETag vuelve con su marca (un 304 no la pierde: sin ella la bajada se negaba)
  const fresh = { etag: '"e1"', sha: 'a'.repeat(40), version: '2030.01.16.1', tagged: true };
  assert.strictEqual(RL.trustedCache(fresh), true);
  assert.deepStrictEqual([RL.fromCache(fresh, 'main').version, RL.fromCache(fresh, 'main').tagged], ['2030.01.16.1', true]);
  // una entrada del código de antes (sin `tagged`): su número puede ser el piso; no se usa, se vuelve a mirar
  assert.strictEqual(RL.trustedCache({ etag: '"e1"', sha: 'a'.repeat(40), version: FLOOR }), false);
  assert.strictEqual(RL.trustedCache(null), false);
});

test('T18 Release_TreeNumber_FloorWithMark_ExactWithout', () => {
  const m = { version: FLOOR, numbering: 'merge-tag' };
  assert.strictEqual(RL.treeNumberOk(m, '2030.01.16.1'), true, 'la etiqueta, por encima del piso del árbol');
  assert.strictEqual(RL.treeNumberOk(m, FLOOR), true, 'la punta todavía sin etiqueta se baja con el piso');
  assert.strictEqual(RL.treeNumberOk(m, '2030.01.15.6'), false, 'un número menor que el piso del árbol: no cierra');
  assert.strictEqual(RL.treeNumberOk({ version: FLOOR }, FLOOR), true, 'sin la marca, el mismo número, como siempre');
  assert.strictEqual(RL.treeNumberOk({ version: FLOOR }, '2030.01.16.1'), false);
  assert.strictEqual(RL.treeNumberOk(null, FLOOR), false);
});

test('T19 Release_SameCommitGetsItsTag_AdoptsTheNumber', () => {
  const src = { version: FLOOR };
  const state = { version: { number: FLOOR } };
  assert.strictEqual(RL.adoptTag(src, state, { tagged: true, version: '2030.01.16.1' }), true);
  assert.deepStrictEqual([src.version, state.version.number], ['2030.01.16.1', '2030.01.16.1']);
  assert.strictEqual(RL.adoptTag(src, state, { tagged: true, version: '2030.01.16.1' }), false, 'ya lo tiene');
  assert.strictEqual(RL.adoptTag(src, state, { tagged: false, version: FLOOR }), false, 'sin etiqueta no cambia nada');
});

test('T20 Sources_Check_PendingTip_QuietWhenFresh_SaysItWhenOld', () => {
  for (const [hoursAgo, quiet] of [[0, true], [8, false]]) {
    // ninguna versión numerada en la rama: no hay qué seguir mientras la punta espera
    const { pub, work } = toy();
    const clone = path.join(SCRATCH, `c${serial += 1}`);
    execFileSync('git', ['clone', '--quiet', pub, clone], { env: ENV });
    // el merge siguiente, sin etiqueta, hecho hace `hoursAgo` horas
    const when = new Date(Date.now() - hoursAgo * 3600000).toISOString();
    fs.writeFileSync(path.join(work, 'b.txt'), 'b\n');
    git(work, ['add', '-A']);
    execFileSync('git', ['-C', work, 'commit', '--quiet', '-m', 'b'], { env: Object.assign({}, ENV, { GIT_COMMITTER_DATE: when, GIT_AUTHOR_DATE: when }) });
    git(work, ['push', '--quiet', 'origin', 'main']);
    const r = SRC.check({ name: 'harness', dir: clone, ref: 'main', rewrites: true }, { env: ENV, channel: 'stable', budgetS: 30 });
    if (quiet) {
      assert.strictEqual(r.status, 'up_to_date', JSON.stringify(r));
      assert.match(r.note, /todavía no tiene su número/);
    } else {
      assert.strictEqual(r.status, 'unknown', JSON.stringify(r));
      assert.match(r.reason, /sin su número .* ninguna máquina se actualiza/);
    }
  }
});

// ── la última versión numerada, cuando la punta no tiene número ──────────────────────────────────────────────────────
// 🔴 Falla con: un clon que espera a la punta (no se actualiza nunca si no todos los commits reciben número), que baja la
// punta sin número, o que retrocede a una versión que ya contiene
test('Sources_UntaggedTip_FollowsTheLastNumbered_NeverTheTip_NeverBack', () => {
  const { pub, work } = toy();
  const installed = git(work, ['rev-parse', 'HEAD']);
  git(work, ['tag', 'v2030.01.16.1', installed]);
  const clone = path.join(SCRATCH, `c${serial += 1}`);
  execFileSync('git', ['clone', '--quiet', pub, clone], { env: ENV });
  git(clone, ['checkout', '--quiet', '-B', SRC.INSTALLED_BRANCH]);
  const numbered = merge(work, 'b');
  git(work, ['tag', 'v2030.01.16.2', numbered]);
  // una etiqueta más alta en un commit que main no contiene no cuenta
  git(work, ['checkout', '--quiet', '-b', 'otra']);
  fs.writeFileSync(path.join(work, 'x.txt'), 'x\n');
  git(work, ['add', '-A']);
  git(work, ['commit', '--quiet', '-m', 'fuera de main']);
  git(work, ['tag', 'v2030.01.16.9', 'HEAD']);
  git(work, ['checkout', '--quiet', 'main']);
  git(work, ['push', '--quiet', 'origin', '--tags']);
  const tip = merge(work, 'c');
  const src = { name: 'harness', dir: clone, ref: 'main', rewrites: true, commit: installed };
  const look = () => SRC.check(src, { env: ENV, channel: 'stable', budgetS: 30 });
  const c = look();
  assert.deepStrictEqual([c.status, c.to, c.numbers.to], ['new', numbered, '2030.01.16.2'], JSON.stringify(c));
  const a = SRC.advance(src, { env: ENV, home: SCRATCH });
  assert.strictEqual(a.ok, true, a.reason);
  assert.strictEqual(git(clone, ['rev-parse', 'HEAD']), numbered, 'va a la numerada, no a la punta');
  const again = look();
  assert.strictEqual(again.status, 'up_to_date', JSON.stringify(again));
  assert.match(again.note, /todavía no tiene su número: la última versión numerada es 2030\.01\.16\.2/);
  assert.strictEqual(SRC.plan(src, { env: ENV, home: SCRATCH }).upToDate, true);
  // con días de merges sin número, lo dice: los commits de juguete se fechan hace 8 días
  const old = new Date(Date.now() - 8 * 86400000).toISOString();
  const dated = path.join(SCRATCH, `c${serial += 1}`);
  execFileSync('git', ['clone', '--quiet', pub, dated], { env: ENV });
  git(dated, ['checkout', '--quiet', '-B', 'main', numbered]);
  execFileSync('git', ['-C', dated, 'commit', '--quiet', '--allow-empty', '-m', 'viejo'], { env: Object.assign({}, ENV, { GIT_COMMITTER_DATE: old }) });
  git(dated, ['push', '--quiet', '--force', 'origin', 'main']);
  const late = look();
  assert.strictEqual(late.status, 'unknown', JSON.stringify(late));
  assert.match(late.reason, /lleva 8 días con merges sin número .* ninguna máquina se actualiza/);
  git(work, ['push', '--quiet', '--force', 'origin', 'main']);
  // instalada la punta sin número (quedó con el piso): ya contiene la numerada, no se vuelve atrás
  git(clone, ['reset', '--quiet', '--hard', tip]);
  merge(work, 'd');
  assert.strictEqual(look().status, 'up_to_date');
  assert.strictEqual(SRC.advance(src, { env: ENV, home: SCRATCH }).unchanged, true);
  assert.strictEqual(git(clone, ['rev-parse', 'HEAD']), tip);
});

// 🔴 Falla con: una etiqueta puesta en un commit que no está en main, instalada en todas las máquinas; o una que no se pudo
// comprobar, dada por buena
test('Release_UntaggedTip_FollowsTheLastNumbered_OnlyIfMainHasIt', () => {
  const [TIP, GOOD, BAD, OLD] = ['a', 'b', 'c', 'd'].map((x) => x.repeat(40));
  const tags = { 'v2030.01.16.1': OLD, 'v2030.01.16.2': GOOD, 'v2030.01.16.10': BAD };
  const client = (compare) => {
    const asked = [];
    return { asked, get(route) { asked.push(route); const st = compare(route); return typeof st === 'number' ? { ok: true, status: st, headers: {}, json: null } : { ok: true, status: 200, headers: {}, json: { status: st } }; } };
  };
  const tip = () => ({ status: 'ok', ref: 'main', commit: TIP, version: FLOOR, tagged: false, pending: true, tags, note: null });
  const real = (route) => (route.includes(BAD) ? 'diverged' : 'ahead');
  const good = RL.followNumbered(client(real), 'o/n', tip(), tags, '2030.01.16.1');
  assert.deepStrictEqual([good.commit, good.version, good.pending, good.etag], [GOOD, '2030.01.16.2', false, null], 'la de afuera de main se saltea');
  assert.match(good.note, /la última versión numerada es 2030\.01\.16\.2/);
  // lo que no es más nuevo que lo instalado no gasta la API
  const quiet = client(real);
  assert.strictEqual(RL.followNumbered(quiet, 'o/n', tip(), { 'v2030.01.16.2': GOOD }, '2030.01.16.2').commit, GOOD);
  assert.deepStrictEqual(quiet.asked, []);
  // sin poder comprobarlo, sin ninguna etiqueta o con todas afuera: la punta, esperando
  for (const [c, t] of [[client(() => 500), tags], [client(real), {}], [client(() => 'diverged'), tags]]) {
    const r = RL.followNumbered(c, 'o/n', tip(), t, null);
    assert.deepStrictEqual([r.commit, r.pending], [TIP, true]);
  }
  // una punta con su número no cambia
  const numbered = { status: 'ok', commit: TIP, pending: false };
  assert.strictEqual(RL.followNumbered(client(real), 'o/n', numbered, tags, null), numbered);
});

test('T21 Sources_AnnotatedTag_DoesNotNumber', () => {
  const { work } = toy();
  execFileSync('git', ['-C', work, 'tag', '-a', '-m', 'a mano', 'v2030.01.16.9', 'HEAD'], { env: ENV });
  const v = SRC.versionAt(work, 'HEAD', { env: ENV });
  assert.deepStrictEqual([v.version, Boolean(v.tagged), Boolean(v.pending)], [FLOOR, false, true], 'una anotada no numera: igual que por info/refs y la API');
});

test('T22 Release_TagLookupFails_DoesNotBlock_InstallWithFloor_UpdateWaitsAndSays', () => {
  const sha = 'a'.repeat(40);
  const content = Buffer.from(marked(FLOOR)).toString('base64');
  for (const failure of ['sin red', 404, 500, 'tope']) {
    const c = {
      public: null, bases: null, token: 'x', deadline: Date.now() + 60000, limitedUntil: null, expiredToken: false,
      get(route) {
        if (/\/git\/ref\/heads\/main$/.test(route)) return { ok: true, status: 200, headers: {}, json: { object: { sha } } };
        if (/\/contents\/version\.json/.test(route)) return { ok: true, status: 200, headers: {}, json: { content } };
        if (/matching-refs/.test(route)) {
          if (failure === 'sin red') return { ok: false, kind: 'network', message: 'sin red' };
          if (failure === 'tope') return { ok: true, status: 403, headers: { 'x-ratelimit-remaining': '0' }, json: null };
          return { ok: true, status: failure, headers: {}, json: null };
        }
        return { ok: true, status: 401, headers: {}, json: null };
      },
      getPublic() { return { ok: false, kind: 'network', message: 'sin red' }; },
    };
    const t = RL.resolveChannel(c, 'o/n', 'stable');
    assert.strictEqual(t.status, 'ok', `${failure}: no se frena (${t.reason || ''})`);
    assert.deepStrictEqual([t.version, Boolean(t.tagged), Boolean(t.pending)], [FLOOR, false, true], `${failure}: sigue con el piso, esperando el número`);
    assert.match(t.note, /no pude leer las etiquetas/, `${failure}: y lo dice`);
  }
});

test('T23 InternalClone_AzureOrNoTags_UpdatesByAncestry', () => {
  // una organización con el arnés en su propio servidor (Azure DevOps, sin el workflow que etiqueta): su clon no se
  // reescribe y decide por ancestría, así que la marca sin etiquetas no la deja quieta
  const { work } = toy();
  const installed = git(work, ['rev-parse', 'HEAD']);
  const tip = merge(work, 'b');
  const a = SRC.assess({ name: 'harness', dir: work, rewrites: false }, installed, tip, { env: ENV });
  assert.strictEqual(a.status, 'new');
  assert.strictEqual(SRC.assess({ name: 'harness', dir: work, rewrites: false }, tip, installed, { env: ENV }).status, 'up_to_date');
});

// ── la copia instalada dice su número ────────────────────────────────────────────────────────────────────────────────
// El version.json de git dice el piso: quien leía a mano el de la copia instalada (npx) veía un número de octubre. La
// bajada de una versión con etiqueta lo estampa con el número de la etiqueta, y el manifiesto queda con su contenido.
test('T24 Release_StampVersion_InstalledCopySaysItsTag', () => {
  const GH = require(path.join(ROOT, 'scripts', 'lib', 'git-tree-hash.js'));
  const dir = fs.mkdtempSync(path.join(SCRATCH, 'estampa-'));
  const original = `${JSON.stringify({ version: FLOOR, numbering: 'merge-tag', source: { harness: 'a'.repeat(40) } }, null, 2)}\n`;
  fs.writeFileSync(path.join(dir, 'version.json'), original);
  const files = [{ path: 'version.json', mode: '100644', blob: GH.blobSha(Buffer.from(original)) }];
  assert.strictEqual(RL.stampVersion(dir, files, '2030.01.16.3'), true);
  const texto = fs.readFileSync(path.join(dir, 'version.json'), 'utf8');
  const j = JSON.parse(texto);
  assert.deepStrictEqual([j.version, j.floor, j.numbering, j.source.harness], ['2030.01.16.3', FLOOR, 'merge-tag', 'a'.repeat(40)]);
  assert.match(j.installed, /v2030\.01\.16\.3/);
  assert.strictEqual(files[0].blob, GH.blobSha(Buffer.from(texto)), 'el manifiesto anota lo estampado: doctor no lo ve editado');
  // la estampa sigue cerrando con el número de la versión
  assert.strictEqual(RL.treeNumberOk(j, '2030.01.16.3'), true);
  // sin la marca, con el mismo número o ilegible: queda como vino
  for (const [nombre, contenido, numero] of [['sin marca', JSON.stringify({ version: FLOOR }), '2030.01.16.3'], ['mismo número', original, FLOOR], ['ilegible', '{', '2030.01.16.3']]) {
    const d = fs.mkdtempSync(path.join(SCRATCH, 'sin-estampa-'));
    fs.writeFileSync(path.join(d, 'version.json'), contenido);
    assert.strictEqual(RL.stampVersion(d, [], numero), false, nombre);
    assert.strictEqual(fs.readFileSync(path.join(d, 'version.json'), 'utf8'), contenido, nombre);
  }
});

test('T25 RealVersionJson_SaysItIsTheFloor', () => {
  if (!fs.existsSync(path.join(ROOT, 'version.json'))) return;   // el repo de mantenimiento no lo lleva: lo mira el público
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
  assert.match(String(j.note || ''), /piso/, 'quien lo lee a mano sabe que en git es el piso');
  assert.match(String(j.note || ''), /etiqueta/, 'y que el número real es la etiqueta');
});
