'use strict';
/**
 * check-publishable-tree.test.js — el control del repo interno que cuida la verificación de lo publicado (T20).
 *
 * POR QUÉ. Una máquina sin git instala el arnés bajando el comprimido de un commit publicado y lo
 * da por bueno si el árbol que trae es el del commit. Tres cosas del repo rompen eso sin que nadie lo note hasta la
 * primera instalación: un `export-ignore` o `export-subst` en un `.gitattributes` (el comprimido no trae lo que el
 * commit trae, o lo trae cambiado), un enlace simbólico (`120000`) o un submódulo (`160000`) en una ruta publicada (el
 * lector propio los rechaza antes de escribir). El control frena eso en el pre-commit y en la validación de cada rama.
 *
 * Qué fija:
 *   · frena las cuatro cosas en rutas PUBLICADAS (lo deciden la lista blanca y las exclusiones fijas del control); la misma
 *     cosa en una ruta privada (specs/) pasa;
 *   · sale 0 con el repo limpio, 1 con hallazgos, 2 si no pudo mirar (sin git, lista blanca ilegible);
 *   · `--staged` mira sólo lo que el commit en curso agrega o cambia.
 * 🔴 Todo en un repo de juguete en el temporal.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const CHECK = path.join(ROOT, 'scripts', 'ci', 'check-publishable-tree.js');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const git = (dir, args, extra = {}) => spawnSync('git', ['-C', dir, ...args], Object.assign({ encoding: 'utf8', env: Object.assign({}, process.env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Lab', GIT_AUTHOR_EMAIL: 'lab@example.com', GIT_COMMITTER_NAME: 'Lab', GIT_COMMITTER_EMAIL: 'lab@example.com' }) }, extra));
const run = (args) => spawnSync(process.execPath, [CHECK, ...args], { encoding: 'utf8' });

/** Un repo de juguete con una lista blanca propia: scripts/** y la raíz se publican; specs/** no. */
function toyRepo() {
  const dir = tmp('publishable-');
  git(dir, ['init', '-q', '-b', 'main']);
  fs.mkdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'), '# juguete\n');
  fs.writeFileSync(path.join(dir, 'scripts', 'lib', 'a.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(dir, 'specs', 'story.md'), '# privada\n');
  const allowlist = path.join(dir, 'allowlist.json');
  fs.writeFileSync(allowlist, JSON.stringify({ packages: { core: { arnes: { in: ['README.md', '.gitattributes', 'scripts/**'], out: ['scripts/privado/**'] } } } }));
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'limpio']);
  return { dir, allowlist };
}
const base = (r, extra = []) => ['--repo', r.dir, '--allowlist', r.allowlist, ...extra];

test('T20 · el repo limpio sale 0 y no dice nada', () => {
  const r = toyRepo();
  const out = run(base(r));
  assert.strictEqual(out.status, 0, out.stdout + out.stderr);
});

test('T20 · export-ignore y export-subst, un enlace y un submódulo en rutas publicadas frenan; los mismos en una privada pasan', () => {
  const r = toyRepo();
  fs.writeFileSync(path.join(r.dir, '.gitattributes'), '* text=auto\nguides/** export-ignore\n');
  fs.writeFileSync(path.join(r.dir, 'scripts', '.gitattributes'), 'lib/a.js export-subst\n');
  fs.writeFileSync(path.join(r.dir, 'specs', '.gitattributes'), '* export-ignore\n');
  fs.symlinkSync('lib/a.js', path.join(r.dir, 'scripts', 'enlace.js'));
  fs.symlinkSync('story.md', path.join(r.dir, 'specs', 'enlace.md'));
  // en una ruta que la lista blanca deja AFUERA (out) tampoco frena
  fs.mkdirSync(path.join(r.dir, 'scripts', 'privado'));
  fs.symlinkSync('../lib/a.js', path.join(r.dir, 'scripts', 'privado', 'x.js'));
  git(r.dir, ['add', '-A']);
  // un submódulo (gitlink 160000) en una ruta publicada y otro en una privada, sin clonar nada: directo al índice,
  // DESPUÉS del add (un `add -A` saca del índice lo que no está en el disco)
  const sha = git(r.dir, ['rev-parse', 'HEAD']).stdout.trim();
  git(r.dir, ['update-index', '--add', '--cacheinfo', `160000,${sha},scripts/vendor`]);
  git(r.dir, ['update-index', '--add', '--cacheinfo', `160000,${sha},specs/vendor`]);
  const out = run(base(r));
  assert.strictEqual(out.status, 1, out.stdout + out.stderr);
  const text = out.stdout + out.stderr;
  assert.match(text, /\.gitattributes.*export-ignore/, 'el export-ignore de la raíz');
  assert.match(text, /scripts\/\.gitattributes.*export-subst/, 'el export-subst publicado');
  assert.match(text, /scripts\/enlace\.js.*enlace/, 'el enlace publicado');
  assert.match(text, /scripts\/vendor.*subm[oó]dulo/, 'el submódulo publicado');
  assert.doesNotMatch(text, /specs\//, 'nada de specs/ (privada)');
  assert.doesNotMatch(text, /scripts\/privado/, 'nada de lo que la lista deja afuera');
  const n = (text.match(/^ {2}[·-] |^❌/gm) || []).length;
  assert.strictEqual((text.match(/hallazgo/g) || []).length >= 1, true);
  void n;
});

test('T20 · --staged mira sólo lo que el commit agrega o cambia', () => {
  const r = toyRepo();
  // un enlace YA commiteado en una ruta publicada: con --staged no se reclama (no es de este commit); sin --staged sí
  fs.symlinkSync('lib/a.js', path.join(r.dir, 'scripts', 'viejo.js'));
  git(r.dir, ['add', '-A']);
  git(r.dir, ['commit', '-q', '-m', 'un enlace viejo']);
  fs.writeFileSync(path.join(r.dir, 'scripts', 'lib', 'b.js'), 'module.exports = 2;\n');
  git(r.dir, ['add', '-A']);
  const staged = run(base(r, ['--staged']));
  assert.strictEqual(staged.status, 0, staged.stdout + staged.stderr);
  const all = run(base(r));
  assert.strictEqual(all.status, 1);
  assert.match(all.stdout + all.stderr, /scripts\/viejo\.js/);
  // y lo que este commit agrega sí se reclama
  fs.writeFileSync(path.join(r.dir, 'scripts', '.gitattributes'), 'lib/b.js export-subst\n');
  git(r.dir, ['add', '-A']);
  const staged2 = run(base(r, ['--staged']));
  assert.strictEqual(staged2.status, 1, staged2.stdout + staged2.stderr);
  assert.match(staged2.stdout + staged2.stderr, /scripts\/\.gitattributes.*export-subst/);
  assert.doesNotMatch(staged2.stdout + staged2.stderr, /viejo\.js/);
});

test('T20 · --staged también ve un archivo que pasa a ser enlace (T), y mira todo si el commit toca la lista blanca', () => {
  const r = toyRepo();
  // a.js deja de ser archivo y pasa a ser enlace: para git es un cambio de TIPO, no A/M
  fs.rmSync(path.join(r.dir, 'scripts', 'lib', 'a.js'));
  fs.writeFileSync(path.join(r.dir, 'scripts', 'lib', 'real.js'), 'module.exports = 1;\n');
  fs.symlinkSync('real.js', path.join(r.dir, 'scripts', 'lib', 'a.js'));
  git(r.dir, ['add', '-A']);
  const staged = run(base(r, ['--staged']));
  assert.strictEqual(staged.status, 1, staged.stdout + staged.stderr);
  assert.match(staged.stdout + staged.stderr, /scripts\/lib\/a\.js.*enlace/);
  git(r.dir, ['reset', '-q', '--hard']);
  // un enlace viejo en scripts/privado/ (que la lista dejaba AFUERA) se vuelve publicado porque ESTE commit amplía la
  // lista blanca: sin mirar el índice entero, el pre-commit no lo vería
  fs.mkdirSync(path.join(r.dir, 'scripts', 'privado'));
  fs.symlinkSync('../lib/a.js', path.join(r.dir, 'scripts', 'privado', 'enlace.js'));
  git(r.dir, ['add', '-A']);
  git(r.dir, ['commit', '-q', '-m', 'enlace privado']);
  assert.strictEqual(run(base(r)).status, 0, 'afuera de la lista no se reclama');
  fs.writeFileSync(r.allowlist, JSON.stringify({ packages: { core: { arnes: { in: ['README.md', 'scripts/**'] } } } }));
  git(r.dir, ['add', '-A']);
  const widened = run(base(r, ['--staged']));
  assert.strictEqual(widened.status, 1, widened.stdout + widened.stderr);
  assert.match(widened.stdout + widened.stderr, /índice entero/);
  assert.match(widened.stdout + widened.stderr, /scripts\/privado\/enlace\.js/);
});

test('T20 · nombres que Windows no escribe, dos rutas que sólo difieren en mayúsculas, y atributos que cambian bytes frenan; un # en el medio del patrón no es comentario', () => {
  const r = toyRepo();
  fs.writeFileSync(path.join(r.dir, '.gitattributes'), '*.sh eol=crlf\n*.js ident\n# scripts/** export-ignore\nscripts/#raro.js export-ignore\n*.md filter=lfs\n');
  git(r.dir, ['add', '-A', '--', '.gitattributes']);
  // con:dos.js va directo al índice, como llegaría desde un commit hecho en Mac o Linux: en Windows ese nombre no se
  // puede escribir en el disco (NTFS lo toma como un flujo alterno de «con» y git no lo ve), y git para Windows lo
  // rechaza en el índice salvo con core.protectNTFS apagado, sólo para esta llamada
  const blobConDos = git(r.dir, ['hash-object', '-w', '--stdin'], { input: 'module.exports = 4;\n' }).stdout.trim();
  const conDos = git(r.dir, ['-c', 'core.protectNTFS=false', 'update-index', '--add', '--cacheinfo', `100644,${blobConDos},scripts/lib/con:dos.js`]);
  assert.strictEqual(conDos.status, 0, `con:dos.js no entró al índice: ${conDos.stderr}`);
  // A.js junto a a.js: en un disco que no distingue mayúsculas (este Mac) una pisa a la otra, así que va directo al
  // índice, como llegaría desde un commit hecho en Linux. («.git» como segmento lo rechaza git mismo: no hace falta probarlo)
  const blob = git(r.dir, ['hash-object', '-w', '--stdin'], { input: 'module.exports = 3;\n' }).stdout.trim();
  git(r.dir, ['update-index', '--add', '--cacheinfo', `100644,${blob},scripts/lib/A.js`]);
  const out = run(base(r));
  const text = out.stdout + out.stderr;
  assert.strictEqual(out.status, 1, text);
  assert.match(text, /con:dos\.js.*Windows/);
  assert.match(text, /A\.js.*mayúsculas.*a\.js/);
  assert.match(text, /eol=crlf/);
  assert.match(text, /«ident»/);
  assert.match(text, /filter=lfs/);
  assert.match(text, /#raro\.js export-ignore/, 'el # en el medio es parte del patrón');
  assert.doesNotMatch(text, /:3 — /, 'la línea que empieza con # es comentario');
});

test('T20 · sin lista blanca legible, o sin repo git, sale 2: no medido no es verde', () => {
  const r = toyRepo();
  fs.writeFileSync(r.allowlist, '{ roto');
  assert.strictEqual(run(base(r)).status, 2);
  const noRepo = tmp('publishable-norepo-');
  const out = run(['--repo', noRepo, '--allowlist', path.join(ROOT, 'scripts', 'publishing', 'allowlist.json')]);
  assert.strictEqual(out.status, 2);
});

test('T20 · sobre el repo del arnés, con su propia lista blanca, hoy sale 0', () => {
  const out = run(['--repo', ROOT]);
  assert.strictEqual(out.status, 0, out.stdout + out.stderr);
});

// La exclusión fija de pipelines/ deja salir los modelos de operaciones (la carpeta sólo existe en el repo público) y nada
// más que la validación nombrada: un pipeline del equipo sigue afuera solo, y una carpeta que sólo empieza igual también.
// 🔴 sin la carpeta en el `salvo`, una guía pública que cita un modelo cuenta como ruta del equipo.
test('PipelinesSalvo_OperationsModelsShip_TeamPipelinesStayOut', () => {
  const control = require(path.join(ROOT, 'scripts', 'ci', 'check-publishable-tree.js'));
  const x = control.ALWAYS_EXCLUDED.find((r) => r.glob === 'pipelines/**');
  assert.ok(x, 'la exclusión fija de pipelines/ existe');
  const sale = (p) => !control.coversFixed(x, p);
  assert.ok(sale('pipelines/operations/team-dashboard.yml') && sale('pipelines/operations/examples/product-parity.json'), 'los modelos de operaciones salen');
  // la validación de cada pedido es del repo privado: no sale
  assert.ok(!sale('pipelines/azure-pipelines-maintainers-pr.yml') && !sale('pipelines/templates/run-suites.yml'), 'la validación del privado no sale');
  assert.ok(!sale('pipelines/azure-pipelines-banco.yml'), 'un pipeline del equipo sigue afuera');
  assert.ok(!sale('pipelines/operationsX/a.yml') && !sale('pipelines/operations'), 'una carpeta que sólo empieza igual, o la ruta suelta, no');
});

// El control de lo publicable lee la misma excepción: un enlace en un modelo de operaciones frena (se publica); el mismo
// enlace en un pipeline del equipo, no (la exclusión fija lo deja afuera aunque la lista diga pipelines/**).
// 🔴 con el `salvo` de archivos exactos, el modelo de operaciones cuenta como privado y su enlace pasa.
test('PipelinesSalvo_PublishableTree_SeesOperationsModelsAsPublished', () => {
  const r = toyRepo();
  fs.writeFileSync(r.allowlist, JSON.stringify({ packages: { core: { arnes: { in: ['README.md', '.gitattributes', 'scripts/**', 'pipelines/**'], out: [] } } } }));
  fs.mkdirSync(path.join(r.dir, 'pipelines', 'operations'), { recursive: true });
  fs.mkdirSync(path.join(r.dir, 'pipelines', 'equipo'), { recursive: true });
  fs.writeFileSync(path.join(r.dir, 'pipelines', 'operations', 'modelo.yml'), 'steps: []\n');
  fs.symlinkSync('modelo.yml', path.join(r.dir, 'pipelines', 'operations', 'enlace.yml'));
  fs.writeFileSync(path.join(r.dir, 'pipelines', 'equipo', 'nocturno.yml'), 'steps: []\n');
  fs.symlinkSync('nocturno.yml', path.join(r.dir, 'pipelines', 'equipo', 'enlace.yml'));
  git(r.dir, ['add', '-A']);
  const out = run(base(r));
  const text = out.stdout + out.stderr;
  assert.strictEqual(out.status, 1, text);
  assert.match(text, /pipelines\/operations\/enlace\.yml/, 'el enlace del modelo de operaciones, que se publica');
  assert.doesNotMatch(text, /pipelines\/equipo\/enlace\.yml/, 'el del pipeline del equipo no: sigue afuera');
});

// La tabla «Exclusiones fijas» de la guía de la publicación (y su traducción) dice lo mismo que ALWAYS_EXCLUDED: cada
// exclusión de cada repo, y ninguna de más. En la celda, sólo lo que va entre backticks es un glob; `x/` es `x/**`.
// 🔴 mutación: sacar una entrada de ALWAYS_EXCLUDED, o una de la tabla, y la prueba nombra cuál falta.
test('FixedExclusions_GuideTable_MatchesAlwaysExcluded', () => {
  const control = require(path.join(ROOT, 'scripts', 'ci', 'check-publishable-tree.js'));
  const expected = new Set(control.ALWAYS_EXCLUDED.map((x) => `${x.source} ${x.glob}`));
  const guides = [['mirror-publishing.md', '| Repo | Nunca sale | Por qué |'], ['mirror-publishing.en.md', '| Repo | Never goes out | Why |']];
  for (const [guide, header] of guides) {
    const lines = fs.readFileSync(path.join(ROOT, 'guides', 'maintaining', guide), 'utf8').split('\n');
    const start = lines.indexOf(header);
    assert.ok(start >= 0, `${guide}: no encuentro la tabla de las exclusiones fijas`);
    const found = new Set();
    for (const line of lines.slice(start + 2)) {
      if (!line.startsWith('|')) break;
      const [, repo, cell] = line.split('|').map((c) => c.trim());
      if (repo !== 'arnes' && repo !== 'agent-skills') continue;
      for (const m of cell.matchAll(/`([^`]+)`/g)) found.add(`${repo} ${m[1].endsWith('/') ? `${m[1]}**` : m[1]}`);
    }
    assert.deepStrictEqual([...expected].filter((e) => !found.has(e)), [], `${guide}: exclusiones del control que la tabla no nombra`);
    assert.deepStrictEqual([...found].filter((e) => !expected.has(e)), [], `${guide}: la tabla nombra exclusiones que el control no tiene`);
  }
});
