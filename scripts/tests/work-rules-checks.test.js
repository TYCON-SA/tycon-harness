'use strict';
// work-rules-checks.test.js — los bordes de `convert` de scripts/lib/work-rules.js y del lector de `concurrency_paths:` de
// batch-scope.js (@story-9.26, criterios 10 a 16): la huella sin depender del orden de las claves, cada regla con su
// copia de los controles, un advisors.yml ilegible, las formas del lector, cada rechazo de una regla con su prueba, un
// clon cuyo git no contesta y un perfil sin team-repos.json. Las pruebas de work-rules.test.js quedan como están.
//
// stable-data: sin red; cada prueba arma su carpeta del perfil y sus clones en una temporal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const CLI = path.join(ROOT, 'scripts', 'lib', 'work-rules.js');
const WR = () => require(CLI);
const T = () => require(path.join(LIB, 'topics.js'));
const scope = () => require(path.join(LIB, 'batch-scope.js'));
const NA = require('./lib/no-access.js');

const temps = [];
test.after(() => {
  for (const d of temps) {
    try { execFileSync('chmod', ['-R', 'u+rwX', d]); } catch (_) { /* ya se puede borrar */ }
    fs.rmSync(d, { recursive: true, force: true });
  }
});
const tmp = (p) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))); temps.push(d); return d; };
function escribir(dir, rel, txt = 'x\n') {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), txt);
}
const github = (r) => ({ platform: 'github', org: 'acme', repo: r });
const azure = (r) => ({ platform: 'azure', org: 'acme', project: 'Main Project', repo: r });
const goodTeam = (extra = {}) => ({ version: 1, public: github('harness'), profile: azure('team-profile'), operations: azure('team-operations'), ...extra });
/** Una carpeta del perfil con este team-repos.json (sin él, vacía). */
function perfil(team) {
  const dir = tmp('work-rules-checks-tree-');
  if (team) fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify(team, null, 2));
  return dir;
}
/** Un clon con estos archivos de `.tycon/` (`{ 'advisors.yaml': texto }`), en una carpeta con ese nombre. */
function clon(nombre, tycon = {}) {
  const dir = path.join(tmp('work-rules-checks-clon-'), nombre);
  fs.mkdirSync(dir);
  for (const [f, txt] of Object.entries(tycon)) escribir(dir, `.tycon/${f}`, txt);
  return dir;
}
function cli(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, HOME: tmp('work-rules-checks-home-') } });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
const FULL = ['reviewers', 'adversarial-pass', 'human-plan'];
const convertida = (id, repo, params, adds = ['reviewers', 'human-plan']) => ({ version: 1, id, name: `Concurrencia de ${repo}`, topic: 'folder',
  params, modes: 'all', adds, skippable: false, state: 'applied', source: 'converted' });

// 🔴 Falla con: la huella que depende del orden de las claves o de las entradas, o una huella tan floja que no ve un glob distinto.
test('T12 WorkRules_Convertir_ClavesEnOtroOrden @story-9.26 @ac-10', () => {
  const uno = clon('uno', { 'advisors.yaml': 'concurrency_paths: [src/a]\n' });
  const escrita = convertida('concurrencia-uno', 'uno', [{ glob: 'src/a/**', repo: 'uno' }, { glob: 'src/a', repo: 'uno' }]);
  const r = cli(['convert', '--tree', perfil(goodTeam({ work_rules: { 'concurrencia-uno': escrita } })), '--repo', uno]);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /no cubre lo mismo/);
  assert.deepEqual(JSON.parse(r.stdout).work_rules['concurrencia-uno'], escrita, 'lo escrito no se toca');
  // un glob distinto sí es otra cosa
  const otra = convertida('concurrencia-uno', 'uno', [{ glob: 'src/b', repo: 'uno' }, { glob: 'src/a/**', repo: 'uno' }]);
  const d = cli(['convert', '--tree', perfil(goodTeam({ work_rules: { 'concurrencia-uno': otra } })), '--repo', uno]);
  assert.equal(d.status, 1);
  assert.match(d.stderr, /«concurrencia-uno» ya está escrita y no cubre lo mismo/);
});

// 🔴 Falla con: una regla de la salida que comparte su lista de controles con otra salida o con las de fábrica.
test('T13 WorkRules_Convertir_CadaReglaSuCopia @story-9.26 @ac-11', () => {
  const uno = clon('uno', { 'advisors.yaml': 'deep_review_always_paths: [lib/**]\nconcurrency_paths: [src/w]\n' });
  const tree = perfil(goodTeam());
  const a = WR().convert({ tree, repos: [uno] });
  for (const r of Object.values(a.salida.work_rules)) r.adds.push('live-check');
  const b = WR().convert({ tree, repos: [uno] });
  assert.deepEqual(b.salida.work_rules['superficie-uno'].adds, FULL);
  assert.deepEqual(b.salida.work_rules['concurrencia-uno'].adds, ['reviewers', 'human-plan']);
  assert.deepEqual(b.salida.work_rules['base-de-datos'].adds, FULL);
  for (const r of WR().FACTORY_RULES) assert.ok(!r.adds.includes('live-check'), r.id);
});

// 🔴 Falla con: un advisors.yml que existe y no se lee, convertido como si no tuviera nada.
// el archivo pasa a ser una carpeta con su nombre: leerlo da EISDIR en cualquier sistema, también como root
test('T14 WorkRules_Convertir_AdvisorsYmlIlegible @story-9.26 @ac-12', () => {
  for (const tycon of [{ 'advisors.yml': 'deep_review_always_paths: [lib/**]\n' }, { 'advisors.yaml': 'x: 1\n', 'advisors.yml': 'x: 1\n' }]) {
    const dir = clon('uno', tycon);
    const yml = path.join(dir, '.tycon', 'advisors.yml');
    NA.sinLectura(yml);
    let r;
    try { r = cli(['convert', '--tree', perfil(goodTeam()), '--repo', dir]); } finally { NA.devolver(yml); }
    assert.equal(r.status, 2, `${Object.keys(tycon)}: ${r.stderr}`);
    assert.ok(r.stderr.includes(dir), r.stderr);
    assert.match(r.stderr, /advisors\.yml\b/);
    // sin permiso es EACCES (EPERM en Windows); una carpeta en lugar del archivo, EISDIR
    assert.match(r.stderr, /EACCES|EPERM|EISDIR/);
  }
});

// 🔴 Falla con: la forma escalar, un comentario al margen en medio del bloque o advisors.yml que pierden rutas; o
// advisors.yml que pisa a advisors.yaml.
test('T15 BatchScope_Concurrencia_FormasYComentarios @story-9.26 @ac-13', () => {
  const rutas = (tycon) => scope().rutasDeConcurrencia(clon('r', tycon));
  assert.deepEqual(rutas({ 'advisors.yaml': 'concurrency_paths: src/workers\n' }), ['src/workers']);
  assert.deepEqual(rutas({ 'advisors.yaml': 'concurrency_paths: "src/workers"  # la cola\n' }), ['src/workers']);
  assert.deepEqual(rutas({ 'advisors.yaml': 'concurrency_paths:\n  - src/a\n# lo que sigue es de la cola\n  - src/b\n\n  - src/c\notra: 1\n  - src/no\n' }), ['src/a', 'src/b', 'src/c']);
  // los guiones pegados al margen también son una lista en bloque de YAML; la clave siguiente la corta
  assert.deepEqual(rutas({ 'advisors.yaml': 'concurrency_paths:\n- src/a/**\n- src/b/**\notra: 1\n- src/no\n' }), ['src/a/**', 'src/b/**']);
  assert.deepEqual(rutas({ 'advisors.yaml': 'concurrency_paths:\n- src/a\n# la cola\n\n- src/b\n' }), ['src/a', 'src/b']);
  assert.deepEqual(rutas({ 'advisors.yaml': 'concurrency_paths: [src/a, src/b]\n' }), ['src/a', 'src/b']);
  // un ancla o una marca de YAML en el renglón de la clave no son una ruta: la lista sigue abajo, o en el mismo renglón
  assert.deepEqual(rutas({ 'advisors.yaml': 'concurrency_paths: &conc\n  - src/a\n  - src/b\ndeep_review_always_paths: *conc\n' }), ['src/a', 'src/b']);
  assert.deepEqual(rutas({ 'advisors.yaml': 'concurrency_paths: !!seq\n- src/a\n- src/b\n' }), ['src/a', 'src/b']);
  assert.deepEqual(rutas({ 'advisors.yaml': 'concurrency_paths: &conc !!seq  # la lista de abajo\n  - src/a\n' }), ['src/a']);
  assert.deepEqual(rutas({ 'advisors.yaml': 'concurrency_paths: &conc [src/a, src/b]\n' }), ['src/a', 'src/b']);
  assert.deepEqual(rutas({ 'advisors.yaml': 'concurrency_paths: &conc src/workers\n' }), ['src/workers']);
  assert.deepEqual(rutas({ 'advisors.yaml': 'concurrency_paths: []\n' }), []);
  assert.deepEqual(rutas({ 'advisors.yaml': 'concurrency_paths:\notra: 1\n' }), []);
  assert.deepEqual(rutas({ 'advisors.yml': 'concurrency_paths:\n  - src/yml\n' }), ['src/yml']);
  // con los dos, vale advisors.yaml; si su texto está vacío, advisors.yml (como deepReviewAlwaysPaths)
  assert.deepEqual(rutas({ 'advisors.yaml': 'concurrency_paths: [src/yaml]\n', 'advisors.yml': 'concurrency_paths: [src/yml]\n' }), ['src/yaml']);
  assert.deepEqual(rutas({ 'advisors.yaml': '', 'advisors.yml': 'concurrency_paths: [src/yml]\n' }), ['src/yml']);
  assert.deepEqual(rutas({}), []);
  // convert las convierte
  const dir = clon('uno', { 'advisors.yaml': 'concurrency_paths: src/workers\n' });
  const c = WR().convert({ tree: perfil(goodTeam()), repos: [dir] });
  assert.deepEqual(c.salida.work_rules['concurrencia-uno'].params, [{ repo: 'uno', glob: 'src/workers' }, { repo: 'uno', glob: 'src/workers/**' }]);
  // y «delicada» la ve: sólo suma controles
  const repo = path.join(tmp('work-rules-checks-story-'), 'app');
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q', '-b', 'feat/x', repo]);
  escribir(repo, '.tycon/advisors.yaml', 'concurrency_paths: src/workers\n');
  escribir(repo, 'src/workers/a.cs', 'x\n');
  escribir(repo, 'specs/story-1.1-x.md', '---\nstory: "1.1"\ntitle: x\nstatus: ready-for-dev\nfiles_to_modify:\n  - src/workers/a.cs\n---\n# Story 1.1\n');
  const pipeline = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'pipeline.js'));
  const v = pipeline.computeDelicate({ story: path.join(repo, 'specs', 'story-1.1-x.md'), repo });
  assert.deepEqual([v.value, v.rule], [true, 'concurrencia'], v.reason);
});

// Las formas que el lector de la superficie compartida perdía o leía como ruta (@story-9.20): «K» es la clave.
const FORMAS_920 = {
  'guiones al margen': 'K:\n- src/a/**\n- src/b\notra: 1\n- src/no\n',
  'una nota en la clave': 'K:   # la carpeta de los plugins\n  - src/a/**\n  - src/b\n',
  'un ancla y la lista abajo': 'K: &sup\n  - src/a/**\n  - src/b\n',
  'una marca y guiones al margen': 'K: !!seq\n- src/a/**\n- src/b\n',
  'un ancla y la lista en el renglón': 'K: &sup [src/a/**, src/b]\n',
  'corchetes en varios renglones': 'K: [\n  src/a/**,\n  src/b\n]\notra: 1\n',
  'el corchete en el renglón de abajo': 'K:\n  [src/a/**, src/b]  # las dos\n',
};
// Las formas que hoy los dos lectores leen bien.
const FORMAS_DE_HOY = {
  'en bloque, con comentario y comillas': 'K:\n  - src/a/**   # la cola\n  - "src/b"\n',
  'en línea, con comentario': 'K: [src/a/**, src/b]  # las dos\n',
  'en bloque con comentarios y blancos': 'K:\n  - src/a/**\n# la cola\n\n  - src/b\notra: 1\n  - src/no\n',
};
const conClave = (yaml, clave) => yaml.replace(/^K:/gm, `${clave}:`);
const superficie = (dir) => require(path.join(LIB, 'pipeline-risk.js')).deepReviewAlwaysPaths(dir);
const concurrencia = (dir) => scope().rutasDeConcurrencia(dir);

// 🔴 Falla con: una forma que YAML acepta y que el lector de la superficie compartida pierde o lee como ruta (la nota,
// el ancla o la marca del renglón de la clave), o `convert` que no saca la regla con esas rutas.
test('T1 DeepReviewPaths_GuionesAlMargenYAncla_Convert @story-9.20 @ac-1', () => {
  for (const [forma, yaml] of Object.entries(FORMAS_920)) {
    const dir = clon('uno', { 'advisors.yaml': conClave(yaml, 'deep_review_always_paths') });
    assert.deepEqual(superficie(dir), ['src/a/**', 'src/b'], forma);
    const c = WR().convert({ tree: perfil(goodTeam()), repos: [dir] });
    assert.deepEqual(c.salida.work_rules['superficie-uno'].params, [{ repo: 'uno', glob: 'src/a/**' }, { repo: 'uno', glob: 'src/b' }], forma);
  }
});

// 🔴 Falla con: los dos lectores de .tycon/advisors.yaml que vuelven a separarse: una forma que uno lee y el otro no.
// Con rutas sin barra final ni prefijo de repo: ahí cada uno conserva su limpieza y dan distinto a propósito.
test('T1 Lectores_MismasRutasEnCadaForma @story-9.20 @ac-1', () => {
  for (const [forma, yaml] of Object.entries({ ...FORMAS_920, ...FORMAS_DE_HOY })) {
    const s = superficie(clon('s', { 'advisors.yaml': conClave(yaml, 'deep_review_always_paths') }));
    const c = concurrencia(clon('c', { 'advisors.yaml': conClave(yaml, 'concurrency_paths') }));
    assert.deepEqual(s, c, forma);
    assert.deepEqual(s, ['src/a/**', 'src/b'], forma);
  }
});

// 🔴 Falla con: un lector que deja de leer igual lo que hoy lee bien, o la superficie que pierde la ruta suelta de una
// clave repetida (`listInFrontmatter` guarda sólo la primera).
test('T13 Lectores_FormasDeHoy_SinCambio @story-9.20 @ac-13', () => {
  const leer = (yaml) => ({
    s: superficie(clon('s', { 'advisors.yaml': conClave(yaml, 'deep_review_always_paths') })),
    c: concurrencia(clon('c', { 'advisors.yaml': conClave(yaml, 'concurrency_paths') })),
  });
  for (const [forma, yaml] of Object.entries(FORMAS_DE_HOY)) assert.deepEqual(leer(yaml), { s: ['src/a/**', 'src/b'], c: ['src/a/**', 'src/b'] }, forma);
  // cada uno con su limpieza: la superficie devuelve lo escrito, la concurrencia sin la barra final
  assert.deepEqual(leer('K: src/b/\n'), { s: ['src/b/'], c: ['src/b'] });
  assert.deepEqual(leer('K: "src/b"  # la cola\n'), { s: ['src/b'], c: ['src/b'] });
  // la clave repetida, una ruta suelta en cada una: la superficie suma las dos, como hoy; la concurrencia ahora también
  assert.deepEqual(leer('K: src/a\notra: 1\nK: src/b\n'), { s: ['src/a', 'src/b'], c: ['src/a', 'src/b'] });
  // un `|` o un `>` mandan la lista abajo, como hoy en la concurrencia
  assert.deepEqual(leer('K: |\n  - src/a\n').c, ['src/a']);
  assert.deepEqual(leer('K: >-\n  - src/a\n').c, ['src/a']);
  // `~` y `null` son la lista vacía; `[]` y la clave sin ítems, también
  for (const vacia of ['K: ~\n', 'K: null\n', 'K: []\n', 'K:\notra: 1\n']) assert.deepEqual(leer(vacia), { s: [], c: [] }, vacia);
  // la referencia a otra lista queda como hoy: se toma como ruta
  assert.deepEqual(leer('K: *sup\n'), { s: ['*sup'], c: ['*sup'] });
  // el fin del documento corta la lista: lo de abajo no es una ruta
  assert.deepEqual(leer('K:\n  - src/a\n---\n- src/b\notra: 1\n'), { s: ['src/a'], c: ['src/a'] });
  assert.deepEqual(leer('K:\n  - src/a\n...\n'), { s: ['src/a'], c: ['src/a'] });
});

// 🔴 Falla con: una lista en corchetes mal cerrada que se come la clave siguiente (también una con un punto o entre
// comillas), o una forma de borde del renglón de la clave que se lee vacía.
test('T1 Lectores_BordesDeLaClave @story-9.20 @ac-1', () => {
  const ambos = (yaml) => [superficie(clon('s', { 'advisors.yaml': conClave(yaml, 'deep_review_always_paths') })),
    concurrencia(clon('c', { 'advisors.yaml': conClave(yaml, 'concurrency_paths') }))];
  for (const otra of ['foo.bar:\n  - z\n', '"q": [z]\n']) {
    for (const rutas of ambos(`K: [src/a, src/b\n${otra}`)) {
      assert.ok(rutas.includes('src/a'), JSON.stringify(rutas));
      assert.ok(!rutas.some((r) => /z|q|foo/.test(r)), `la clave siguiente no es una ruta: ${JSON.stringify(rutas)}`);
    }
  }
  // comentarios y blancos entre la clave y el corchete de abajo; un ancla con un `|`
  for (const yaml of ['K:  # las dos\n\n  # la cola\n  [src/a/**, src/b]\n', 'K: &sup |\n  - src/a/**\n  - src/b\n']) {
    for (const rutas of ambos(yaml)) assert.deepEqual(rutas, ['src/a/**', 'src/b'], yaml);
  }
});

// 🔴 Falla con: un rechazo de una regla mal escrita que deja de dar su problema, o convert sin --tree que no sale 2.
test('T16 WorkRules_Rechazos_CadaUnoSuProblema @story-9.26 @ac-14', () => {
  const topics = { ids: new Set(T().TOPICS.map((x) => x.id)), error: null };
  const modes = new Set(['new-feature', 'small-change']);
  const sana = (extra = {}) => ({ version: 1, id: 'r', name: 'Regla', topic: 'database', params: {}, modes: 'all', adds: ['reviewers'], skippable: false,
    state: 'applied', source: 'org', ...extra });
  const problemas = (rule, key = 'r') => WR().validateRule(rule, { key, topics, modes });
  assert.deepEqual(problemas(sana()), [], 'la sana no tiene problemas');
  const casos = [
    // size: maxFiles inválido o claves de más
    [sana({ topic: 'size', params: { maxFiles: 0 } }), /params: el tema size lleva \{ maxFiles \}/],
    [sana({ topic: 'size', params: { maxFiles: 2.5 } }), /params: el tema size lleva \{ maxFiles \}/],
    [sana({ topic: 'size', params: { maxFiles: '6' } }), /params: el tema size lleva \{ maxFiles \}/],
    [sana({ topic: 'size', params: { maxFiles: 6, otra: 1 } }), /params: el tema size lleva \{ maxFiles \}/],
    [sana({ topic: 'size', params: [6] }), /params: el tema size lleva \{ maxFiles \}/],
    // folder: no es lista, vacía, clave desconocida, entrada rota
    [sana({ topic: 'folder', params: { repo: 'a', glob: 'b' } }), /params: el tema folder lleva una lista no vacía/],
    [sana({ topic: 'folder', params: [] }), /params: el tema folder lleva una lista no vacía/],
    [sana({ topic: 'folder', params: [{ repo: 'a', glob: 'src/**', otra: 1 }] }), /params\[0\]\.otra: clave desconocida/],
    [sana({ topic: 'folder', params: ['src/**'] }), /params\[0\]: no es un objeto/],
    [sana({ topic: 'folder', params: [{ repo: 'a', glob: '/etc/**' }] }), /params\[0\]: .*absoluto/],
    // parámetros en otro tema
    [sana({ params: { maxFiles: 6 } }), /params: el tema database no lleva parámetros/],
    // la regla misma
    [null, /tiene que ser un objeto/],
    [['x'], /tiene que ser un objeto/],
    ['regla', /tiene que ser un objeto/],
    [sana({ id: 'otra' }), /id: tiene que ser igual a su clave en la sección, «r»/],
    [sana({ id: 'Mal_Id' }), /id: tiene que ser minúsculas/],
    [sana({ name: '' }), /name: tiene que ser un texto no vacío/],
    [sana({ name: '   ' }), /name: tiene que ser un texto no vacío/],
    [sana({ name: 'x'.repeat(61) }), /name: tiene que ser un texto no vacío de hasta 60/],
    [sana({ name: 7 }), /name: tiene que ser un texto/],
    [sana({ modes: [] }), /modes: tiene que ser "all" o una lista/],
    [sana({ modes: 'algunos' }), /modes: tiene que ser "all" o una lista/],
    [sana({ modes: [1] }), /modes: tiene que ser "all" o una lista/],
    [sana({ modes: ['no-existe'] }), /modes: el modo «no-existe» no existe/],
    [sana({ adds: ['reviewers', 'reviewers'] }), /adds: un control está dos veces/],
    [sana({ adds: [] }), /adds: tiene que ser una lista no vacía/],
    [sana({ adds: ['revisar'] }), /adds: «revisar» no es un control/],
  ];
  for (const [rule, re] of casos) {
    const ps = problemas(rule);
    assert.ok(ps.some((p) => re.test(p)), `${JSON.stringify(rule)} → ${JSON.stringify(ps)}`);
    assert.ok(ps.every((p) => p.startsWith('regla «r»')), `el problema nombra la regla: ${JSON.stringify(ps)}`);
  }
  // convert sin --tree: uso equivocado
  const sinTree = cli(['convert', '--repo', clon('uno')]);
  assert.equal(sinTree.status, 2);
  assert.match(sinTree.stderr, /^uso: /);
});

/** Un clon con un `.git` roto: un archivo que apunta a una carpeta que no existe. */
function clonSinGit(nombre) {
  const dir = clon(nombre, { 'advisors.yaml': 'concurrency_paths: [src/w]\n' });
  fs.writeFileSync(path.join(dir, '.git'), `gitdir: ${path.join(dir, 'no-existe')}\n`);
  return dir;
}

// 🔴 Falla con: un clon cuyo git no contesta convertido callado con el nombre de la carpeta, o una copia que no da problema.
test('T17 WorkRules_Convertir_GitNoContesta @story-9.26 @ac-15', () => {
  const otro = clonSinGit('otro');
  const r = cli(['convert', '--tree', perfil(goodTeam()), '--repo', otro]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /aviso: .*«otro».*git/);
  const copia = clonSinGit('mirepo--wt-uno');
  const c = cli(['convert', '--tree', perfil(goodTeam()), '--repo', copia]);
  assert.equal(c.status, 1, c.stderr);
  assert.match(c.stderr, /aviso: .*«mirepo--wt-uno».*git/);
  assert.match(c.stderr, /problema: .*«mirepo--wt-uno».*copia de «mirepo»/);
});

// 🔴 Falla con: convert que imprime las de fábrica sobre una carpeta sin team-repos.json, o check que deja de valer sin él.
test('T18 WorkRules_Convertir_SinTeamRepos @story-9.26 @ac-16', () => {
  const vacia = perfil(null);
  const r = cli(['convert', '--tree', vacia, '--repo', clon('uno', { 'advisors.yaml': 'concurrency_paths: [src/w]\n' })]);
  assert.equal(r.status, 2, r.stdout);
  assert.equal(r.stdout, '');
  assert.ok(r.stderr.includes(`no encuentro team-repos.json en ${vacia}`), r.stderr);
  const c = cli(['check', '--tree', vacia]);
  assert.equal(c.status, 0, c.stderr);
  assert.match(c.stdout, /base-de-datos/);
});
