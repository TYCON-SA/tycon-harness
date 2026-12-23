'use strict';
// fails-on-base.test.js — a fix proves itself only if its test fails on the base and passes with the change (T-513).
// Every case builds a toy repo with a base and a head commit and asks scripts/tools/fails-on-base.js about them.
// Nothing here reads the real HOME or the real repo.
// stable-data: the commit dates of the toy repo are fixed; the runs compare exit codes and test names, never dates.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const TOOL = path.join(__dirname, '..', 'tools', 'fails-on-base.js');
const ENV = { ...process.env, GIT_AUTHOR_DATE: '2026-12-05T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-05T12:00:00Z', GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid' };
const git = (dir, ...a) => {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-C', dir, ...a], { encoding: 'utf8', env: ENV });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const write = (repo, rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
const commit = (repo, msg) => { git(repo, 'add', '-A'); git(repo, 'commit', '-qm', msg); return git(repo, 'rev-parse', 'HEAD'); };

const ADD_BUG = "module.exports = (a, b) => a - b;\n";
const ADD_OK = "module.exports = (a, b) => a + b;\n";
const addTest = (name) => `const test = require('node:test');\nconst assert = require('node:assert');\nconst add = require('../lib/add.js');\ntest('${name}', () => { assert.strictEqual(add(2, 2), 4); });\n`;

function lab(t) {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fob-')));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  git(repo, 'init', '-q', '-b', 'main');
  write(repo, 'scripts/lib/add.js', ADD_BUG);
  write(repo, 'scripts/tests/other.test.js', "require('node:test')('otra', () => {});\n");
  const base = commit(repo, 'base');
  return { repo, base };
}
const ask = (repo, base, head, extra = [], env = {}) => {
  const r = spawnSync(process.execPath, [TOOL, '--repo', repo, '--base', base, '--head', head, '--json', ...extra], { encoding: 'utf8', env: { ...ENV, ...env }, timeout: 120000, windowsHide: true });
  let out = null;
  try { out = JSON.parse(r.stdout); } catch { out = null; }
  return { code: r.status, out, stderr: r.stderr, stdout: r.stdout };
};

test('T1 Reproduces @T-513: el arreglo con una prueba que falla en la base y pasa con el cambio, reproduce', (t) => {
  const { repo, base } = lab(t);
  write(repo, 'scripts/lib/add.js', ADD_OK);
  write(repo, 'scripts/tests/add.test.js', addTest('suma bien'));
  const head = commit(repo, 'fix');
  const r = ask(repo, base, head);
  assert.strictEqual(r.code, 0, r.stderr + r.stdout);
  assert.strictEqual(r.out.verdict, 'reproduce');
  assert.deepStrictEqual(r.out.files.map((f) => [f.file, f.verdict]), [['scripts/tests/add.test.js', 'reproduce']]);
  assert.deepStrictEqual(r.out.files[0].reproduced, ['suma bien']);
});

test('T2 PassesOnBase @T-513: la prueba que ya pasaba en la base no prueba el arreglo', (t) => {
  const { repo, base } = lab(t);
  write(repo, 'scripts/lib/add.js', ADD_OK);
  write(repo, 'scripts/tests/add.test.js', "const test = require('node:test');\ntest('no mira nada', () => {});\n");
  const head = commit(repo, 'fix sin prueba de verdad');
  const r = ask(repo, base, head);
  assert.strictEqual(r.code, 1, r.stderr + r.stdout);
  assert.strictEqual(r.out.verdict, 'no-reproduce');
  assert.strictEqual(r.out.files[0].verdict, 'no-reproduce');
});

test('T3 NoTests @T-513: un arreglo sin pruebas tocadas no reproduce nada, y lo dice', (t) => {
  const { repo, base } = lab(t);
  write(repo, 'scripts/lib/add.js', ADD_OK);
  const head = commit(repo, 'fix sin prueba');
  const r = ask(repo, base, head);
  assert.strictEqual(r.code, 1);
  assert.strictEqual(r.out.verdict, 'sin-pruebas');
});

test('T4 FailsWithTheChange @T-513: la prueba que falla también con el cambio no prueba nada: el arreglo no arregla', (t) => {
  const { repo, base } = lab(t);
  write(repo, 'scripts/tests/add.test.js', addTest('suma bien'));
  const head = commit(repo, 'sólo la prueba');
  const r = ask(repo, base, head);
  assert.strictEqual(r.code, 1);
  assert.strictEqual(r.out.files[0].verdict, 'falla-con-el-cambio');
});

test('T5 HumanText_And_Usage @T-513: sin --json lo dice en llano; sin la base, el uso y código 2', (t) => {
  const { repo, base } = lab(t);
  write(repo, 'scripts/lib/add.js', ADD_OK);
  write(repo, 'scripts/tests/add.test.js', addTest('suma bien'));
  const head = commit(repo, 'fix');
  const r = spawnSync(process.execPath, [TOOL, '--repo', repo, '--base', base, '--head', head], { encoding: 'utf8', env: ENV, timeout: 120000 });
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout, /reproduce: scripts\/tests\/add\.test\.js falla en la base y pasa con el cambio \(suma bien\)/);
  const u = spawnSync(process.execPath, [TOOL, '--repo', repo], { encoding: 'utf8', env: ENV });
  assert.strictEqual(u.status, 2);
  assert.match(u.stderr, /uso:/);
  assert.ok(!git(repo, 'worktree', 'list').includes('fob-copia'), 'no deja copias temporales');
});

// ── T-2019: la base primero, varias a la vez y un tope para el total ─────────────────────────────────────────────
const suitesJson = (entries) => `${JSON.stringify({ diarias: entries, semanales: [] }, null, 2)}\n`;
// passes on the base (where add subtracts) and fails with the change (where it adds)
const greenOnBaseTest = "const test = require('node:test');\nconst assert = require('node:assert');\nconst add = require('../lib/add.js');\ntest('resta', () => { assert.strictEqual(add(2, 2), 0); });\n";

test('T6 BaseGreen_TheSuitesRunIt_SkipsTheChange @T-2019: verde en la base y la corre el trabajo de las suites: no se corre con el cambio', (t) => {
  const { repo, base } = lab(t);
  write(repo, 'scripts/lib/add.js', ADD_OK);
  write(repo, 'scripts/tests/add.test.js', greenOnBaseTest);
  write(repo, 'scripts/tests/suites.json', suitesJson([{ raiz: 'arnes', ruta: 'tests/add.test.js', requiere: [] }]));
  const head = commit(repo, 'fix');
  const r = ask(repo, base, head);
  assert.strictEqual(r.code, 1, r.stderr + r.stdout);
  assert.strictEqual(r.out.verdict, 'no-reproduce');
  assert.deepStrictEqual(r.out.files.map((f) => [f.file, f.verdict, f.changeRun]), [['scripts/tests/add.test.js', 'no-reproduce', false]]);
});

test('T7 BaseGreen_TheSuitesDoNotRunIt_StillRunsTheChange @T-2019: verde en la base y la CI no la corre (pide red, o no está en la lista): se corre con el cambio', (t) => {
  for (const entries of [[{ raiz: 'arnes', ruta: 'tests/add.test.js', requiere: ['red'] }], []]) {
    const { repo, base } = lab(t);
    write(repo, 'scripts/lib/add.js', ADD_OK);
    write(repo, 'scripts/tests/add.test.js', greenOnBaseTest);
    write(repo, 'scripts/tests/suites.json', suitesJson(entries));
    const head = commit(repo, 'fix');
    const r = ask(repo, base, head);
    assert.strictEqual(r.code, 1, r.stderr + r.stdout);
    assert.strictEqual(r.out.verdict, 'falla-con-el-cambio', JSON.stringify(entries));
  }
});

// Each toy test leaves a running-<name>-<pid> mark while it runs. A normal one waits until it sees another one running
// (and writes met.txt); the exclusive one writes whether it was alone. All of them write the temp folder they got.
const meetingTest = (name, exclusive) => [
  "const test = require('node:test');",
  "const assert = require('node:assert');",
  "const fs = require('fs');",
  "const os = require('os');",
  "const path = require('path');",
  "const add = require('../lib/add.js');",
  'const meet = process.env.FOB_MEET;',
  `const me = '${name}';`,
  'const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);',
  "const others = () => fs.readdirSync(meet).filter((n) => n.startsWith('running-') && !n.startsWith('running-' + me + '-'));",
  `test('${name}', () => {`,
  "  const mark = path.join(meet, 'running-' + me + '-' + process.pid);",
  "  fs.writeFileSync(mark, '');",
  // tmp-de-la-maquina: la prueba de juguete anota la carpeta temporal que le dio el control; eso es lo que se mide
  "  fs.appendFileSync(path.join(meet, 'tmp.txt'), os.tmpdir() + '\\n');",
  exclusive
    ? "  fs.appendFileSync(path.join(meet, 'alone.txt'), (others().length ? 'no' : 'si') + '\\n');"
    : "  for (let i = 0; i < 100 && !others().length; i += 1) pause(100);\n  if (others().length) fs.appendFileSync(path.join(meet, 'met.txt'), me + '\\n');\n  pause(300);",
  '  fs.unlinkSync(mark);',
  '  assert.strictEqual(add(2, 2), 4);',
  '});',
  '',
].join('\n');

test('T8 Parallel_OwnTemp_ExclusiveAlone @T-2019: varias a la vez, cada corrida con su carpeta temporal, y la exclusiva sola al final', (t) => {
  const { repo, base } = lab(t);
  const meet = fs.mkdtempSync(path.join(os.tmpdir(), 'fob-meet-'));
  t.after(() => fs.rmSync(meet, { recursive: true, force: true }));
  write(repo, 'scripts/lib/add.js', ADD_OK);
  write(repo, 'scripts/tests/a.test.js', meetingTest('a', false));
  write(repo, 'scripts/tests/b.test.js', meetingTest('b', false));
  write(repo, 'scripts/tests/c.test.js', meetingTest('c', true));
  write(repo, 'scripts/tests/suites.json', suitesJson([{ raiz: 'arnes', ruta: 'tests/c.test.js', requiere: [], exclusive: true }]));
  const head = commit(repo, 'fix');
  const r = ask(repo, base, head, [], { FOB_MEET: meet, TYCON_SUITES_MAX_WORKERS: '3' });
  assert.strictEqual(r.code, 0, r.stderr + r.stdout);
  assert.deepStrictEqual(r.out.files.map((f) => f.verdict), ['reproduce', 'reproduce', 'reproduce']);
  assert.strictEqual(r.out.workers, 3);
  const read = (n) => fs.readFileSync(path.join(meet, n), 'utf8').split('\n').filter(Boolean);
  assert.ok(read('met.txt').length >= 1, 'a y b corrieron a la vez');
  assert.deepStrictEqual(read('alone.txt'), ['si', 'si'], 'la exclusiva corrió sola, en la base y con el cambio');
  const temps = read('tmp.txt');
  assert.strictEqual(temps.length, 6);
  assert.strictEqual(new Set(temps).size, 6, 'cada corrida tuvo su carpeta temporal');
  assert.ok(!temps.includes(os.tmpdir()), 'ninguna usó la carpeta temporal de quien la llama');
});

test('T9 TotalCap @T-2019: al llegar al tope total no empieza otra; las que faltan salen no-pude con su motivo, nunca buenas', (t) => {
  const { repo, base } = lab(t);
  const slow = (name) => `const test = require('node:test');\nconst assert = require('node:assert');\nconst add = require('../lib/add.js');\ntest('${name}', () => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500); assert.strictEqual(add(2, 2), 4); });\n`;
  write(repo, 'scripts/lib/add.js', ADD_OK);
  write(repo, 'scripts/tests/slow1.test.js', slow('uno'));
  write(repo, 'scripts/tests/slow2.test.js', slow('dos'));
  const head = commit(repo, 'fix');
  const env = { TYCON_SUITES_MAX_WORKERS: '1' };
  const r = ask(repo, base, head, ['--total-ms', '1000'], env);
  assert.strictEqual(r.code, 2, r.stderr + r.stdout);
  assert.strictEqual(r.out.verdict, 'no-pude');
  assert.strictEqual(r.out.measured, 0);
  assert.deepStrictEqual(r.out.outOfTime, ['scripts/tests/slow1.test.js', 'scripts/tests/slow2.test.js']);
  for (const f of r.out.files) {
    assert.strictEqual(f.verdict, 'no-pude');
    assert.match(f.why, /^se acabó el tope total de 1 s/);
  }
  const human = spawnSync(process.execPath, [TOOL, '--repo', repo, '--base', base, '--head', head, '--total-ms', '1000'], { encoding: 'utf8', env: { ...ENV, ...env }, timeout: 120000, windowsHide: true });
  assert.strictEqual(human.status, 2);
  const lines = human.stdout.trim().split('\n');
  assert.strictEqual(lines[lines.length - 1], 'no pude: el tope total de 1 s: medí 0 de 2; 2 quedaron sin medir');
  const bad = spawnSync(process.execPath, [TOOL, '--repo', repo, '--base', base, '--total-ms', 'mucho'], { encoding: 'utf8', env: ENV, windowsHide: true });
  assert.strictEqual(bad.status, 2);
  assert.match(bad.stderr, /--total-ms «mucho» no es un entero positivo/);
});

test('T11 GrandchildHoldsTheOutput @T-2019: una prueba que pasa su tope, o que termina y deja un nieto con la salida, no cuelga al control', { skip: process.platform === 'win32' && 'en Windows no hay grupo de procesos aparte' }, (t) => {
  const { repo, base } = lab(t);
  write(repo, 'scripts/lib/add.js', ADD_OK);
  // The sleeps outlast the 120 s that ask() waits: a control that waits for them gets killed there, and its code is null.
  // past its own limit: bash dies at the limit, its sleep would keep the output open
  write(repo, 'scripts/tests/hang.test.sh', 'sleep 600\nexit 1\n');
  // done on time, but a sleep in the background keeps the output open
  write(repo, 'scripts/tests/leaves.test.sh', 'sleep 600 &\nexit 1\n');
  const head = commit(repo, 'fix');
  const timed = (file, timeoutMs) => {
    const r = ask(repo, base, head, ['--tests', file, '--timeout-ms', timeoutMs]);
    assert.notStrictEqual(r.code, null, `el control quedó colgado con ${file}: esperó a los nietos`);
    return r.out.files[0];
  };
  const hang = timed('scripts/tests/hang.test.sh', '1000');
  assert.deepStrictEqual([hang.verdict, hang.why], ['no-pude', 'pasó los 1 s']);
  // a roomy limit: the case is the grandchild, not a slow start of bash
  assert.strictEqual(timed('scripts/tests/leaves.test.sh', '30000').verdict, 'falla-con-el-cambio');
});

test('T10 SuitesInfo @T-2019: qué corre la CI y qué es exclusivo, también por las partes de un archivo partido', () => {
  const { suitesInfo } = require(TOOL);
  const info = suitesInfo(JSON.stringify({
    diarias: [
      { raiz: 'arnes', ruta: 'tests/x.p1.test.js', requiere: [] },
      { raiz: 'arnes', ruta: 'tests/x.p2.test.js', requiere: [], exclusive: true },
      { raiz: 'arnes', ruta: 'tests/net.test.sh', requiere: ['red'] },
      { raiz: 'agent-skills', ruta: 'tycon-pipeline/scripts/tests/s.test.js', requiere: ['agent-skills'] },
    ],
    semanales: [{ raiz: 'arnes', ruta: 'tests/y.p1.test.js', requiere: ['docker'] }],
  }));
  assert.deepStrictEqual(info('scripts/tests/x.test.js'), { byCi: true, exclusive: true });
  assert.deepStrictEqual(info('scripts/tests/net.test.sh'), { byCi: false, exclusive: false });
  assert.deepStrictEqual(info('skills/tycon-pipeline/scripts/tests/s.test.js'), { byCi: true, exclusive: false });
  assert.deepStrictEqual(info('scripts/tests/y.test.js'), { byCi: false, exclusive: false });
  assert.deepStrictEqual(info('scripts/tests/nada.test.js'), { byCi: false, exclusive: false });
  assert.deepStrictEqual(suitesInfo('no es json')('scripts/tests/x.test.js'), { byCi: false, exclusive: false });
});
