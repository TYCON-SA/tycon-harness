'use strict';
// on-publish-write.js — el aviso temprano de los frenos de nombres al escribir un archivo del arnés.
// Laboratorio: un repo de juguete con la marca del arnés y controles de mentira en scripts/publishing/, que anotan con qué
// los corrieron (opciones, índice, lo que ese índice cambia) y salen con el código que la prueba les pide. Así se mira el
// handler solo: el índice aparte, el código que avisa y los que callan. Lo que miran los controles de verdad lo prueban
// sus propias suites (también su --preview). La casa de prueba del arnés en cada laboratorio.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { casaDePrueba } = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));

const HANDLER = path.join(__dirname, '..', 'on-publish-write.js');
// commits con fecha fija y sin el mantenimiento automático de git: el mismo laboratorio da siempre los mismos objetos
const FIXED_DATES = { GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
const CHECK_NAMES = ['spanish-names.js', 'new-names.js', 'internal-history.js'];

// el control de mentira: anota una línea JSON por corrida y sale con el código de `.fake-codes.json` (por script)
const FAKE_CHECK = `'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const name = path.basename(__filename);
const top = process.argv[process.argv.indexOf('--repo') + 1];
const staged = spawnSync('git', ['diff', '--cached', '--name-only'], { cwd: top, encoding: 'utf8', windowsHide: true }).stdout.trim().split('\\n').filter(Boolean);
fs.appendFileSync(path.join(top, '.fake-log.jsonl'), JSON.stringify({ name, argv: process.argv.slice(2), index: process.env.GIT_INDEX_FILE || null, staged }) + '\\n');
const codes = JSON.parse(fs.readFileSync(path.join(top, '.fake-codes.json'), 'utf8'));
const code = codes[name] || 0;
if (code === 1) process.stdout.write('hallazgo de ' + name + ' en ' + staged.join(',') + ':1\\n');
process.exitCode = code;
`;

function git(l, args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid', ...args],
    { cwd: l.repo, env: { ...l.env, ...FIXED_DATES }, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

function lab(t, { harness = true } = {}) {
  const house = casaDePrueba('publish-write');
  t.after(house.limpiar);
  const root = fs.realpathSync(house.dir);
  const repo = path.join(root, 'repo');
  const l = { root, repo, env: house.env };
  fs.mkdirSync(path.join(repo, 'scripts', 'publishing'), { recursive: true });
  if (harness) fs.writeFileSync(path.join(repo, 'scripts', 'install-tycon-hooks.sh'), '#!/bin/sh\n');
  for (const n of CHECK_NAMES) fs.writeFileSync(path.join(repo, 'scripts', 'publishing', n), FAKE_CHECK);
  fs.writeFileSync(path.join(repo, '.gitignore'), '.fake-log.jsonl\n.fake-codes.json\nignored.txt\n');
  fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
  fs.writeFileSync(path.join(repo, '.fake-codes.json'), '{}');
  git(l, ['init', '-q']);
  git(l, ['add', '-A']);
  git(l, ['commit', '-q', '-m', 'base']);
  return l;
}

/** Corre el handler en otro proceso, en la casa de prueba. Devuelve el reminder (o null). */
function runHandler(l, file) {
  const script = `const h = require(${JSON.stringify(HANDLER)}); const r = h.handle({ tool_input: { file_path: ${JSON.stringify(file)} } }); process.stdout.write(JSON.stringify(r));`;
  const r = spawnSync(process.execPath, ['-e', script], { cwd: l.repo, env: l.env, encoding: 'utf8', windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout || 'null');
  return out && out.reminder ? out.reminder : null;
}

const logOf = (l) => {
  const f = path.join(l.repo, '.fake-log.jsonl');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').map((x) => JSON.parse(x)) : [];
};

test('PublishWrite_Finding_Warns_WithTheCheckOutput', (t) => {
  const l = lab(t);
  fs.writeFileSync(path.join(l.repo, '.fake-codes.json'), JSON.stringify({ 'spanish-names.js': 1 }));
  fs.writeFileSync(path.join(l.repo, 'tool.js'), 'console.log(1);\n');
  const reminder = runHandler(l, path.join(l.repo, 'tool.js'));
  assert.ok(reminder, 'con un hallazgo, avisa');
  assert.match(reminder, /aviso temprano/);
  assert.match(reminder, /tool\.js/);
  assert.match(reminder, /nombres en castellano/);
  assert.match(reminder, /hallazgo de spanish-names\.js en tool\.js:1/, 'lo que dijo el control');
  assert.match(reminder, /sólo avisa/, 'y que no frena');
});

test('PublishWrite_SeparateIndex_OnlyThisFile_Preview_PersonIndexUntouched', (t) => {
  const l = lab(t);
  // la persona tiene otro archivo preparado: el aviso no lo mira ni toca su índice
  fs.writeFileSync(path.join(l.repo, 'other.md'), '# otro\n');
  git(l, ['add', 'other.md']);
  const indexBefore = git(l, ['diff', '--cached', '--name-only']);
  fs.writeFileSync(path.join(l.repo, 'tool.js'), 'console.log(1);\n');
  assert.strictEqual(runHandler(l, path.join(l.repo, 'tool.js')), null, 'sin hallazgos, calla');
  const log = logOf(l);
  assert.strictEqual(log.length, 6, 'los controles del commit: los de nombres con sus dos fuentes, internal-history en sus dos zonas');
  for (const run of log) {
    assert.ok(run.argv.includes('--preview'), `${run.name}: con --preview (no anota)`);
    assert.ok(run.index && !run.index.startsWith(l.repo), `${run.name}: con un índice aparte`);
    assert.deepStrictEqual(run.staged, ['tool.js'], `${run.name}: sólo el archivo escrito`);
  }
  assert.deepStrictEqual(log.filter((x) => x.name === 'internal-history.js').map((x) => x.argv.includes('comment')), [false, true]);
  for (const name of ['spanish-names.js', 'new-names.js']) {
    assert.deepStrictEqual(log.filter((x) => x.name === name).map((x) => x.argv.includes('agent-skills')), [false, true], `${name}: las dos fuentes, como el commit`);
  }
  assert.strictEqual(git(l, ['diff', '--cached', '--name-only']), indexBefore, 'el índice de la persona, igual');
});

test('PublishWrite_CouldNotLook_Clean_Silent', (t) => {
  const l = lab(t);
  fs.writeFileSync(path.join(l.repo, 'tool.js'), 'console.log(1);\n');
  fs.writeFileSync(path.join(l.repo, '.fake-codes.json'), JSON.stringify({ 'new-names.js': 2 }));
  assert.strictEqual(runHandler(l, path.join(l.repo, 'tool.js')), null, '«no pude mirar» calla: lo dice el commit');
});

test('PublishWrite_NotHarness_Ignored_Outside_Silent', (t) => {
  const notHarness = lab(t, { harness: false });
  fs.writeFileSync(path.join(notHarness.repo, '.fake-codes.json'), JSON.stringify({ 'spanish-names.js': 1 }));
  fs.writeFileSync(path.join(notHarness.repo, 'tool.js'), 'console.log(1);\n');
  assert.strictEqual(runHandler(notHarness, path.join(notHarness.repo, 'tool.js')), null, 'un repo que no es el arnés no es asunto del aviso');
  assert.strictEqual(logOf(notHarness).length, 0, 'ni corre los controles');
  const l = lab(t);
  fs.writeFileSync(path.join(l.repo, '.fake-codes.json'), JSON.stringify({ 'spanish-names.js': 1 }));
  fs.writeFileSync(path.join(l.repo, 'ignored.txt'), 'x\n');
  assert.strictEqual(runHandler(l, path.join(l.repo, 'ignored.txt')), null, 'git lo ignora: no se publica');
  const outside = path.join(l.root, 'outside.txt');
  fs.writeFileSync(outside, 'x\n');
  assert.strictEqual(runHandler(l, outside), null, 'fuera de un repo');
  assert.strictEqual(logOf(l).length, 0);
});
