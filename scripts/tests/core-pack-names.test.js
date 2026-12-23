'use strict';
// core-pack-names.test.js — el techo de paquetes y productos del núcleo (scripts/ci/core-pack-names.js). Sale de la
// auditoría del 3/12 de lo de TYCON en el núcleo (T-410, tanda 5f): lo que las tandas limpian no vuelve a subir.
// stable-data: ninguna prueba depende del día; los commits del laboratorio usan una identidad de prueba.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'ci', 'core-pack-names.js');
const NEUTRALITY = path.join(ROOT, 'scripts', 'ci', 'check-core-neutrality.js');
const cpn = require(SCRIPT);

function lab(files, ceilings = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'core-pack-names-'));
  const g = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  g('init', '-q', '-b', 'main');
  const all = {
    'scripts/ci/core-pack-names.json': JSON.stringify({ products: ['Zorblax', 'Quimbo'], ceilings }),
    'packs/propio/pack.json': '{}',
    ...files,
  };
  for (const [rel, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  }
  // el control carga el de plataformas de al lado (su regla de qué es núcleo) y la función única de git
  fs.mkdirSync(path.join(repo, 'scripts', 'lib'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js'), path.join(repo, 'scripts', 'lib', 'clean-git-env.js'));
  fs.copyFileSync(NEUTRALITY, path.join(repo, 'scripts', 'ci', 'check-core-neutrality.js'));
  fs.copyFileSync(SCRIPT, path.join(repo, 'scripts', 'ci', 'core-pack-names.js'));
  g('add', '-A');
  return repo;
}
const run = (repo) => spawnSync(process.execPath, [path.join(repo, 'scripts', 'ci', 'core-pack-names.js'), '--repo', repo], { encoding: 'utf8' });

test('T1 Linea_PaqueteDeAfueraYProducto @T-410 — cuenta packs/<de afuera>/ y los productos con sufijo, no el paquete propio ni palabras parecidas', () => {
  const m = cpn.lineMatcher(['Zorblax', 'Quimbo'], new Set(['propio']));
  for (const l of ['lee packs/ajeno/guides/x.md', 'ZorblaxBackend', 'el caso QUIMBO', 'zorblax-ordenes']) assert.ok(m(l), l);
  for (const l of ['lee packs/propio/guides/x.md', 'packs/<paquete>/pack.json', 'AntiZorblax', 'nada que ver']) assert.ok(!m(l), l);
});

test('T2 Techo_FrenaLoNuevoYLoQueSube_AvisaLoQueBaja @T-410', () => {
  const r = cpn.compare({ 'a.md': 2, 'b.md': 5, 'c.md': 1 }, { 'b.md': 4, 'c.md': 3, 'd.md': 2 });
  assert.deepStrictEqual(r.problems.length, 2);
  assert.match(r.problems.join('\n'), /a\.md: .*no está/);
  assert.match(r.problems.join('\n'), /b\.md: 5 líneas y su techo es 4/);
  assert.match(r.notices.join('\n'), /c\.md: va 1 y su techo es 3: bajalo a 1/);
  assert.match(r.notices.join('\n'), /d\.md: ya no nombra ninguno: sacalo/);
});

test('T3 Repo_ElControlDeVerdad @T-410 — frena lo nuevo, deja pasar lo que está en el techo, no cuenta pruebas ni paquetes', () => {
  const sucio = lab({ 'guides/x.md': 'ver packs/ajeno/guides/y.md\nel caso Zorblax\n', 'scripts/tests/x.test.js': 'Zorblax', 'packs/propio/x.md': 'packs/ajeno/z' });
  try {
    const r = run(sucio);
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /guides\/x\.md: nombra 2/);
    assert.doesNotMatch(r.stderr, /x\.test\.js|packs\/propio\/x\.md/);
  } finally { fs.rmSync(sucio, { recursive: true, force: true }); }
  const enTecho = lab({ 'guides/x.md': 'el caso Zorblax\n' }, { 'guides/x.md': 1 });
  try {
    const r = run(enTecho);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /1 línea\(s\) en 1 archivo\(s\)/);
  } finally { fs.rmSync(enTecho, { recursive: true, force: true }); }
  const limpio = lab({ 'guides/x.md': 'neutro\n' }, { 'guides/x.md': 3 });
  try {
    const r = run(limpio);
    assert.strictEqual(r.status, 0, 'lo que bajó no frena a la tanda que lo limpia');
    assert.match(r.stdout, /ya no nombra ninguno/);
  } finally { fs.rmSync(limpio, { recursive: true, force: true }); }
});

test('T4 Reglas_MalEscritas_NoPudeMirar @T-410', () => {
  const repo = lab({}, { 'x.md': 0 });
  try {
    assert.strictEqual(run(repo).status, 2);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('T6 OtroArbol_NadaQueContar @T-410 — un repo sin el control ni sus reglas (el de un producto, el laboratorio de otra prueba) pasa; uno con el control y sin las reglas, no', () => {
  const ajeno = fs.mkdtempSync(path.join(os.tmpdir(), 'core-pack-names-ajeno-'));
  try {
    spawnSync('git', ['-C', ajeno, 'init', '-q', '-b', 'main']);
    fs.writeFileSync(path.join(ajeno, 'x.md'), 'el caso Ceibo\n');
    spawnSync('git', ['-C', ajeno, 'add', '-A']);
    const r = spawnSync(process.execPath, [SCRIPT, '--repo', ajeno], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /no trae el control/);
  } finally { fs.rmSync(ajeno, { recursive: true, force: true }); }
  const sinReglas = lab({});
  try {
    spawnSync('git', ['-C', sinReglas, 'rm', '-q', '--cached', 'scripts/ci/core-pack-names.json']);
    assert.strictEqual(run(sinReglas).status, 2, 'borrar las reglas no apaga el control');
  } finally { fs.rmSync(sinReglas, { recursive: true, force: true }); }
});

test('T7 TablasDePublicacion_NoCuentan @T-410 — la tabla de reemplazos y la de denegación nombran los productos por definición: no cuentan', () => {
  const repo = lab({
    'scripts/publishing/replacements.json': '{"pares":[{"real":"X","formas":[{"texto":"X","anonimo":"Zorblax"}]}]}',
    'scripts/publishing/denylist.json': '{"terminos":[{"patron":"Quimbo"}]}',
  });
  try {
    const r = run(repo);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('T5 Nucleo_DentroDelTecho @T-410 — el núcleo de este repo está dentro de su techo', () => {
  const r = spawnSync(process.execPath, [SCRIPT, '--repo', ROOT], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});

test('T8 MantenimientoAdelgazado_ConSkipThin_NoCuenta — el repo de mantenimiento no se publica: sus historias y registros nombran productos con derecho', () => {
  const historias = { 'specs/story-1.1-vieja.md': 'el caso Zorblax\nver packs/ajeno/x.md\n', 'tasks/todo.md': 'Quimbo\n' };
  const thin = lab({ ...historias, '.tycon/internal-forms.json': JSON.stringify({ layout: 'thin' }) });
  const publico = lab(historias);
  const conBandera = (repo) => spawnSync(process.execPath, [path.join(repo, 'scripts', 'ci', 'core-pack-names.js'), '--repo', repo, '--skip-thin'], { encoding: 'utf8' });
  try {
    const salteado = conBandera(thin);
    assert.strictEqual(salteado.status, 0, salteado.stdout + salteado.stderr);
    assert.match(salteado.stdout, /adelgazado no se publica/);
    assert.strictEqual(run(thin).status, 1, 'sin la bandera, el mismo árbol frena: la pide quien llama');
    const enElPublico = conBandera(publico);
    assert.strictEqual(enElPublico.status, 1, `con la bandera en un árbol que no es adelgazado, frena:\n${enElPublico.stderr}`);
    assert.match(enElPublico.stderr, /specs\/story-1\.1-vieja\.md: nombra 2/);
  } finally {
    for (const d of [thin, publico]) fs.rmSync(d, { recursive: true, force: true });
  }
});
