'use strict';
// work-rules.test.js — las reglas que suman controles como dato (scripts/lib/work-rules.js, @story-9.9 tanda a): la
// forma de una regla, las nueve de fábrica, las sugeridas y las borradas, la conversión de las carpetas de hoy y la línea
// de comandos; los cinco temas nuevos de topics.js; y el bloque «T8 lo de hoy», que fija el veredicto de
// `riesgoDeArchivos`, `computeDelicate` y `computeRiskClass` en las ramas que se mudan a topics.js.
//
// stable-data: sin red; cada prueba arma su carpeta del perfil y sus repos en una temporal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const RP = require(path.join(LIB, 'risk-paths.js'));
const pipeline = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'pipeline.js'));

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
/** Un repo de git con estos archivos (`{ ruta: contenido }`). */
function repo(archivos = {}, prefijo = 'work-rules-') {
  const dir = tmp(prefijo);
  execFileSync('git', ['init', '-q', '-b', 'feat/x', dir]);
  for (const [rel, txt] of Object.entries(archivos)) escribir(dir, rel, txt);
  return dir;
}
/** Un repo con una historia que modifica `modificar`, para `computeDelicate` y `computeRiskClass`. */
function conHistoria(modificar, archivos = {}) {
  const dir = repo(archivos, 'work-rules-story-');
  escribir(dir, 'specs/story-1.1-x.md', ['---', 'story: "1.1"', 'title: x', 'status: ready-for-dev', 'files_to_modify:',
    ...modificar.map((f) => `  - ${f}`), '---', '# Story 1.1', ''].join('\n'));
  return { dir, story: path.join(dir, 'specs', 'story-1.1-x.md') };
}
const sinSuperficie = () => null;
const veredicto = (r) => ({ value: r.value, rule: r.rule, reason: r.reason });

// ── T8 lo de hoy: el veredicto de las ramas que se mudan, fijado antes de mover nada ─────────────────────────────────

test('T8 RiskPaths_MismoVeredicto — riesgoDeArchivos, regla por regla @story-9.9 @ac-8', () => {
  const dir = repo({
    'azure-pipelines.yml': 'stages:\n  - stage: Prod\n',
    'pipelines/build.yml': 'steps:\n  - script: echo hola\n',
    'pipelines/objeto.yml': 'jobs:\n  - deployment: x\n    environment:\n      name: production\n',
  });
  const casos = [
    [['src/crypto/Clave.cs'], 'rutas-sensibles', 'rutas-sensibles: src/crypto/Clave.cs'],
    [['tests/secret-store.test.js'], 'rutas-sensibles', 'rutas-sensibles: tests/secret-store.test.js'],
    [['.tycon/production.json'], 'produccion', 'produccion: .tycon/production.json'],
    [['scripts/production/run.sh'], 'produccion', 'produccion: scripts/production/run.sh'],
    [['azure-pipelines.yml'], 'produccion', 'produccion: azure-pipelines.yml: tiene un paso a producción'],
    [['pipelines/objeto.yml'], 'produccion', 'produccion: pipelines/objeto.yml: tiene un paso a producción'],
    [['pipelines/no-esta.yml'], 'produccion', 'produccion: pipelines/no-esta.yml: un pipeline que no pude leer'],
    [['scripts/setup/x.sh'], 'porton-instalador-migracion', 'porton-instalador-migracion: scripts/setup/x.sh'],
    [['tycon-ci-gate.js'], 'porton-instalador-migracion', 'porton-instalador-migracion: tycon-ci-gate.js'],
    [['scripts/tests/install-tycon-hooks.test.js'], 'porton-instalador-migracion', 'porton-instalador-migracion: scripts/tests/install-tycon-hooks.test.js'],
    [['database/0001_alta.sql'], 'porton-instalador-migracion', 'porton-instalador-migracion: database/0001_alta.sql'],
    [['drizzle/0001.sql'], 'porton-instalador-migracion', 'porton-instalador-migracion: drizzle/0001.sql'],
    [['scripts/lib/signatures.js'], 'controles', 'controles: scripts/lib/signatures.js (firmas, frenos o perfil)'],
    [['scripts/ci/algo.js'], 'controles', 'controles: scripts/ci/algo.js (firmas, frenos o perfil)'],
    // la precedencia: la primera regla que se cumple en algún archivo decide
    [['scripts/setup/x.sh', 'src/auth/a.js'], 'rutas-sensibles', 'rutas-sensibles: src/auth/a.js'],
    [['database/0001.sql', '.tycon/production.json'], 'produccion', 'produccion: .tycon/production.json'],
    [['pipelines/build.yml', 'README.md'], null, 'ninguna'],
  ];
  for (const [files, rule, reason] of casos) {
    assert.deepEqual(veredicto(RP.riesgoDeArchivos(files, { repo: dir, superficie: sinSuperficie })),
      { value: rule !== null, rule, reason }, files.join(', '));
  }
  // sin repo, un pipeline no se puede leer: marca producción
  assert.deepEqual(veredicto(RP.riesgoDeArchivos(['pipelines/build.yml'], { superficie: sinSuperficie })),
    { value: true, rule: 'produccion', reason: 'produccion: pipelines/build.yml: un pipeline que no pude leer' });
  // lo sensible del arnés no necesita raíz
  assert.deepEqual(veredicto(RP.riesgoDeArchivos(['skills/tycon-pipeline/scripts/on-edit.js'], { superficie: sinSuperficie })),
    { value: true, rule: 'controles', reason: 'controles: skills/tycon-pipeline/scripts/on-edit.js (firmas, frenos o perfil)' });
});

test('T8 RiskPaths_MismoVeredicto — archivosDeControles con una constancia de prueba @story-9.9 @ac-8', () => {
  const dir = repo({
    'scripts/ci/controls-from-base.json': JSON.stringify({ hook: '.githooks/pre-commit', controls: [{ script: 'lib/freno.js', rules: ['reglas/una.json'] }] }),
    'lib/freno.js': "require('./ayuda');\nrequire('./tests/no.js');\n",
    'lib/ayuda.js': 'module.exports = 1;\n',
    'lib/tests/no.js': '1;\n',
  });
  const ctl = RP.archivosDeControles(dir);
  assert.deepEqual([...ctl].sort(), ['lib/ayuda.js', 'lib/freno.js', 'reglas/una.json', 'scripts/ci/controls-from-base.json', '.githooks/pre-commit'].sort());
  assert.equal(RP.archivosDeControles(repo()), null, 'sin constancia, null');
  const casos = [
    [['lib/ayuda.js'], 'controles', 'controles: lib/ayuda.js'],
    [['freno.js'], 'controles', 'controles: freno.js'],
    [['lib/tests/no.js'], null, 'ninguna'],
  ];
  for (const [files, rule, reason] of casos) {
    assert.deepEqual(veredicto(RP.riesgoDeArchivos(files, { repo: dir, superficie: sinSuperficie })), { value: rule !== null, rule, reason }, files.join(', '));
  }
  // sin raíz no se mira la constancia
  assert.deepEqual(veredicto(RP.riesgoDeArchivos(['lib/ayuda.js'], { superficie: sinSuperficie })), { value: false, rule: null, reason: 'ninguna' });
  // una constancia rota es «no pude saber»
  const roto = repo({ 'scripts/ci/controls-from-base.json': JSON.stringify({ nada: true }) });
  const r = RP.riesgoDeArchivos(['lib/x.js'], { repo: roto, superficie: sinSuperficie });
  assert.equal(r.rule, 'no-pude-saber');
  assert.match(r.reason, /^no pude saber: no pude leer la constancia de controles de work-rules-[^ ]+ \(scripts[\\/]ci[\\/]controls-from-base\.json no tiene «controls»\)$/);
});

test('T8 RiskPaths_MismoVeredicto — computeDelicate: concurrencia, su tope y lo ilegible @story-9.9 @ac-8', () => {
  const casos = [
    [{ 'src/Worker.cs': 'class W : BackgroundService {}\n' }, ['src/Worker.cs'], 'concurrencia', 'concurrencia: src/Worker.cs usa hilos, colas, candados o servicios de fondo (BackgroundService)'],
    [{ 'src/WorkerTests.cs': 'class W : BackgroundService {}\n' }, ['src/WorkerTests.cs'], null, 'ninguna'],
    [{ 'src/cola.js': 'const x = 1;\nlock (y) {}\n' }, ['src/cola.js'], 'concurrencia', 'concurrencia: src/cola.js usa hilos, colas, candados o servicios de fondo (lock ()'],
    [{ 'docs/hilos.md': 'BackgroundService\n' }, ['docs/hilos.md'], null, 'ninguna'],
    [{}, ['src/Borrado.cs'], null, 'ninguna'],
    // el patrón después del primer MB no cuenta
    [{ 'src/Grande.cs': `${'a'.repeat(1024 * 1024)}\nBackgroundService\n` }, ['src/Grande.cs'], null, 'ninguna'],
    [{ 'src/Grande2.cs': `${'a'.repeat(1024 * 1024 - 40)}\nclass W : BackgroundService {}\n` }, ['src/Grande2.cs'], 'concurrencia', 'concurrencia: src/Grande2.cs usa hilos, colas, candados o servicios de fondo (BackgroundService)'],
  ];
  for (const [archivos, modificar, rule, reason] of casos) {
    const h = conHistoria(modificar, archivos);
    assert.deepEqual(veredicto(pipeline.computeDelicate({ story: h.story, repo: h.dir })), { value: rule !== null, rule, reason }, modificar.join(', '));
  }
  // la ruta declarada en concurrency_paths
  const decl = conHistoria(['src/workers/a.cs'], { 'src/workers/a.cs': 'x\n', '.tycon/advisors.yaml': 'concurrency_paths: [src/workers]\n' });
  assert.deepEqual(veredicto(pipeline.computeDelicate({ story: decl.story, repo: decl.dir })),
    { value: true, rule: 'concurrencia', reason: 'concurrencia: src/workers/a.cs está en concurrency_paths de .tycon/advisors.yaml' });
  // un archivo de código que existe y no se lee: «no pude saber»
  if (process.getuid && process.getuid() !== 0) {
    const ilegible = conHistoria(['src/Cerrado.cs'], { 'src/Cerrado.cs': 'x\n' });
    fs.chmodSync(path.join(ilegible.dir, 'src', 'Cerrado.cs'), 0o000);
    assert.deepEqual(veredicto(pipeline.computeDelicate({ story: ilegible.story, repo: ilegible.dir })),
      { value: true, rule: 'no-pude-saber', reason: 'no pude saber: no pude leer src/Cerrado.cs para ver si usa hilos o colas (EACCES)' });
  }
});

test('T8 RiskPaths_MismoVeredicto — computeRiskClass: las dos expresiones que repetía @story-9.9 @ac-8', () => {
  const h = conHistoria(['README.md'], { 'README.md': 'x\n' });
  const criterio = (files, nombre) => pipeline.computeRiskClass({ story: h.story, repo: h.dir, files }).criteria.find((c) => c.name === nombre).pass;
  const migraciones = [['database/0001.sql', false], ['drizzle/meta/_journal.json', false], ['DRIZZLE/x.ts', false], ['src/drizzle.ts', true], ['docs/sql.md', true]];
  for (const [f, pasa] of migraciones) assert.equal(criterio([f], 'sin-migraciones-sql'), pasa, f);
  const sensibles = [['src/Auth/x.cs', false], ['lib/SECURITY.md', false], ['src/payments.ts', false], ['src/crypto.js', false], ['a/secret', false],
    ['b/credentials.json', false], ['src/AuthorCard.tsx', false], ['src/precio.ts', true]];
  for (const [f, pasa] of sensibles) assert.equal(criterio([f], 'sin-paths-sensibles'), pasa, f);
});

test('T8 RiskPaths_MismoVeredicto — las expresiones que se mudan, letra por letra @story-9.9 @ac-7 @ac-8', () => {
  const igual = (re, source, flags) => assert.deepEqual([re.source, re.flags], [source, flags]);
  igual(RP.RE_RUTA_SENSIBLE, 'auth|security|payment|crypto|secret|credential', 'i');
  igual(RP.RE_PORTON, '(^|\\/)(tycon-ci-gate\\.js|guides\\/ci-gate(\\.en)?\\.md|install-tycon-hooks\\.[^/]+)$|(^|\\/)(scripts\\/setup|\\.githooks)(\\/|$)|\\.sql$|(^|\\/)drizzle(\\/|$)', 'i');
  igual(RP.RE_PRODUCCION, '(^|\\/)\\.tycon\\/production\\.json$|(^|\\/)scripts\\/production(\\/|$)', 'i');
  igual(RP.RE_PIPELINE_YML, '(^|\\/)(azure-pipelines[^/]*|pipelines\\/.+)\\.ya?ml$', 'i');
  igual(RP.RE_STAGE_PROD, '^\\s*-?\\s*(stage|environment|deployment)\\s*:\\s*[\'"]?[\\w.-]*prod|^\\s*environment\\s*:\\s*\\r?\\n\\s+(name\\s*:\\s*)?[\'"]?[\\w.-]*prod', 'im');
});

// ── las reglas como dato ─────────────────────────────────────────────────────────────────────────────────────────────

const WR = () => require(path.join(ROOT, 'scripts', 'lib', 'work-rules.js'));
const TOPICS = () => require(path.join(LIB, 'topics.js'));
const TR = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'));
const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
const CLI = path.join(ROOT, 'scripts', 'lib', 'work-rules.js');

const azure = (r) => ({ platform: 'azure', org: 'acme', project: 'Main Project', repo: r });
const github = (r) => ({ platform: 'github', org: 'acme', repo: r });
const goodTeam = (extra = {}) => ({ version: 1, public: github('harness'), profile: azure('team-profile'), operations: azure('team-operations'), ...extra });
/** Una carpeta del perfil con estos archivos (un texto va tal cual; lo demás, como JSON). */
function perfil(files = {}) {
  const dir = tmp('work-rules-tree-');
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  return dir;
}
const conReglas = (work_rules, extra = {}) => perfil({ 'team-repos.json': goodTeam({ work_rules, ...extra }) });
const FULL = ['reviewers', 'adversarial-pass', 'human-plan'];
/** Una regla de la organización sana, con lo que pise `extra`. */
const regla = (id, extra = {}) => ({ version: 1, id, name: `Regla ${id}`, topic: 'database', params: {}, modes: 'all', adds: ['reviewers'],
  skippable: false, state: 'applied', source: 'org', ...extra });
const porId = (lista) => Object.fromEntries(lista.map((r) => [r.id, r]));
const FABRICA = ['base-de-datos', 'pagos', 'permisos', 'secretos', 'produccion', 'controles-del-arnes', 'dependencias', 'concurrencia', 'declarada'];

test('T1 WorkRules_Forma_ClavesExactas @story-9.9 @ac-1', () => {
  const sana = regla('mi-regla');
  const deMas = regla('de-mas', { extra: 1 });
  const sinAdds = regla('sin-adds');
  delete sinAdds.adds;
  const r = WR().readRules({ tree: conReglas({ 'mi-regla': sana, 'de-mas': deMas, 'sin-adds': sinAdds }, { work_rules_factory_baseline: FABRICA }) });
  assert.ok(r.applied.some((x) => x.id === 'mi-regla' && x.source === 'org'), 'la sana entra');
  assert.ok(!r.all.some((x) => x.id === 'de-mas' || x.id === 'sin-adds'), 'las otras dos quedan afuera');
  assert.ok(r.problems.some((p) => p.includes('«de-mas»') && p.includes('extra')), r.problems.join(' | '));
  assert.ok(r.problems.some((p) => p.includes('«sin-adds»') && p.includes('adds')), r.problems.join(' | '));
  assert.deepEqual(WR().validateRule(sana, { key: 'mi-regla' }), []);
  assert.deepEqual(WR().RULE_KEYS, ['version', 'id', 'name', 'topic', 'params', 'modes', 'adds', 'skippable', 'state', 'source']);
  for (const [k, v] of [['version', 2], ['adds', []], ['adds', ['nada']], ['skippable', 'no'], ['state', 'prendida'], ['source', 'yo'], ['id', 'Con Mayúsculas']]) {
    assert.ok(WR().validateRule({ ...sana, [k]: v }, { key: k === 'id' ? v : 'mi-regla' }).some((p) => p.includes(k)), `${k} = ${JSON.stringify(v)}`);
  }
});

test('T2 WorkRules_Invalidas_NombranElProblema @story-9.9 @ac-2', () => {
  const modos = { viejo: { ...JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === 'improvement'))), id: 'viejo', name: 'Viejo', archived: true } };
  const malas = {
    'sin-tema': regla('sin-tema', { topic: 'no-existe' }),
    'sin-repo': regla('sin-repo', { topic: 'folder', params: [{ glob: 'src/**' }] }),
    'glob-roto': regla('glob-roto', { topic: 'folder', params: [{ repo: 'app', glob: '/abs/**' }] }),
    'modo-raro': regla('modo-raro', { modes: ['no-existe'] }),
    archivado: regla('archivado', { modes: ['viejo'] }),
  };
  const r = WR().readRules({ tree: conReglas(malas, { work_modes: modos, work_rules_factory_baseline: FABRICA }) });
  for (const [id, clave] of [['sin-tema', 'topic'], ['sin-repo', 'params'], ['glob-roto', 'params'], ['modo-raro', 'modes']]) {
    assert.ok(!r.all.some((x) => x.id === id), `${id} afuera`);
    assert.ok(r.problems.some((p) => p.includes(`«${id}»`) && p.includes(clave)), `${id}: ${r.problems.join(' | ')}`);
  }
  assert.ok(r.problems.some((p) => p.includes('«glob-roto»') && p.includes('absoluto')), r.problems.join(' | '));
  assert.ok(r.applied.some((x) => x.id === 'archivado'), 'un modo archivado vale');
});

test('T3 TeamRepos_WorkRules_SoloForma @story-9.9 @ac-3', () => {
  const leer = (extra) => TR.parse(JSON.stringify(goodTeam(extra)));
  const lista = leer({ work_rules: [regla('x')] });
  assert.equal(lista.ok, true, 'el archivo vale');
  assert.equal(lista.data.work_rules, undefined, 'la sección se descarta');
  assert.ok(lista.sectionProblems.work_rules.length);
  const objeto = leer({ work_rules: { x: regla('x') }, work_rules_factory_baseline: ['pagos'] });
  assert.equal(objeto.ok, true);
  assert.deepEqual(Object.keys(objeto.data.work_rules), ['x']);
  assert.deepEqual(objeto.data.work_rules_factory_baseline, ['pagos']);
  const deNoObjetos = leer({ work_rules: { x: 3 } });
  assert.equal(deNoObjetos.data.work_rules, undefined);
  const base = leer({ work_rules: { x: regla('x') }, work_rules_factory_baseline: { pagos: true } });
  assert.equal(base.ok, true);
  assert.equal(base.data.work_rules_factory_baseline, undefined, 'la lista con otra forma se descarta');
  assert.ok(base.data.work_rules, 'y la sección sigue');
  assert.ok(base.sectionProblems.work_rules_factory_baseline.length);
  assert.ok(TR.KEYS.includes('work_rules') && TR.KEYS.includes('work_rules_factory_baseline'));
  // un arnés anterior: la versión que pide el perfil sube por las dos claves
  assert.ok(ORG.versionAtLeast(ORG.WORK_RULES_SINCE, ORG.WORK_MODES_SINCE));
  for (const k of ['work_rules', 'work_rules_factory_baseline']) {
    const v = ORG.versionQuePide(goodTeam({ [k]: k === 'work_rules' ? {} : [] }));
    assert.equal(v.version, ORG.WORK_RULES_SINCE, k);
    assert.ok(v.claves.includes(k), k);
  }
});

test('T4 WorkRules_Fabrica_DiezReglas @story-9.9 @ac-4 — nueve desde la decisión 353: sale tamano', () => {
  for (const dir of [perfil(), perfil({ 'team-repos.json': goodTeam() })]) {
    const r = WR().readRules({ tree: dir });
    assert.deepEqual(r.problems, []);
    assert.deepEqual(r.all.map((x) => x.id), FABRICA);
    assert.deepEqual(r.applied.map((x) => x.id), FABRICA);
    assert.deepEqual([r.suggested, r.removed], [[], []]);
    const f = porId(r.all);
    const esperado = {
      'base-de-datos': ['database', 'all', FULL, false], pagos: ['payments', 'all', FULL, false], permisos: ['permissions', 'all', FULL, false],
      secretos: ['secrets', 'all', FULL, false], produccion: ['production', 'all', FULL, false], 'controles-del-arnes': ['harness-controls', 'all', FULL, false],
      dependencias: ['dependencies', 'all', FULL, false], concurrencia: ['concurrency', 'all', FULL, false], declarada: ['declared', 'all', FULL, false],
    };
    for (const [id, [topic, modes, adds, skippable]] of Object.entries(esperado)) {
      assert.deepEqual([f[id].topic, f[id].modes, f[id].adds, f[id].skippable, f[id].state, f[id].source], [topic, modes, adds, skippable, 'applied', 'factory'], id);
    }
    for (const id of FABRICA) assert.deepEqual(f[id].params, {}, id);
  }
  assert.ok(Object.isFrozen(WR().FACTORY_RULES));
  for (const x of WR().FACTORY_RULES) assert.deepEqual(WR().validateRule(x, { key: x.id }), [], x.id);
});

test('T5 WorkRules_TodosLosModos_IncluyeUnModoNuevo @story-9.9 @ac-5', () => {
  const mio = { ...JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === 'improvement'))), id: 'mio', name: 'Mío' };
  const dir = perfil({ 'team-repos.json': goodTeam({ work_modes: { mio } }) });
  assert.ok(WM.readModes({ tree: dir }).active.some((m) => m.id === 'mio'));
  const pagos = WR().readRules({ tree: dir }).applied.find((x) => x.id === 'pagos');
  assert.equal(WR().appliesToMode(pagos, 'mio'), true);
  // una regla con modos listados no alcanza a un modo nuevo
  const soloDos = { ...pagos, modes: ['small-change', 'urgent'] };
  assert.equal(WR().appliesToMode(soloDos, 'mio'), false);
  assert.equal(WR().appliesToMode(soloDos, 'urgent'), true);
});

/** El catálogo de unas terminaciones, sin los paquetes de la máquina. */
function catalogoSolo(extensions) {
  const packsDir = tmp('work-rules-packs-');
  const antes = process.env.TYCON_PACKS_DEFAULT;
  process.env.TYCON_PACKS_DEFAULT = 'all';
  try {
    require(path.join(LIB, 'packs.js')).resetCache();
    return TOPICS().catalog({ extensions, packsDir });
  } finally {
    if (antes === undefined) delete process.env.TYCON_PACKS_DEFAULT; else process.env.TYCON_PACKS_DEFAULT = antes;
    require(path.join(LIB, 'packs.js')).resetCache();
  }
}

test('T6 Topics_TemasNuevos_EnElCatalogo @story-9.9 @ac-6', () => {
  const c = catalogoSolo(['.cs']);
  const f = porId(c.topics);
  assert.deepEqual(['production', 'harness-controls', 'secrets', 'concurrency', 'declared'].map((id) => [id, f[id].kind, f[id].name]), [
    ['production', 'structural', 'Producción'], ['harness-controls', 'structural', 'Controles del arnés'], ['secrets', 'content', 'Secretos y cifrado'],
    ['concurrency', 'content', 'Concurrencia'], ['declared', 'declared', 'Declarado por la historia']]);
  for (const id of ['production', 'harness-controls', 'secrets', 'concurrency']) assert.deepEqual([f[id].state, f[id].selectable], ['covered', true], id);
  assert.equal(f.declared.selectable, false);
  assert.equal(f.declared.says, 'lo marca la historia, no el código');
  // concurrencia no mira .sql (como dependencias); secretos sí, por la ruta
  const sql = porId(catalogoSolo(['.sql']).topics);
  assert.equal(sql.concurrency.state, 'not-applicable');
  assert.equal(sql.secrets.state, 'covered');
  assert.equal(typeof TOPICS().carpetaRota, 'function');
});

test('T7 Topics_TemasNuevos_MarcanLoDeHoy @story-9.9 @ac-7', () => {
  const dir = repo({
    '.tycon/production.json': '{}\n',
    'pipelines/deploy.yml': 'jobs:\n  - deployment: d\n    environment: prod\n',
    'scripts/setup/x.sh': 'echo\n',
    'src/crypto/Clave.cs': 'class C {}\n',
    'src/Worker.cs': 'class W : BackgroundService {}\n',
    'src/WorkerTests.cs': 'class W : BackgroundService {}\n',
    'tests/Worker.cs': 'class W : BackgroundService {}\n',
    'scripts/tests/install-tycon-hooks.test.js': 'x\n',
    'tests/secret-store.test.js': 'x\n',
    'README.md': 'BackgroundService\n',
    'scripts/ci/controls-from-base.json': JSON.stringify({ controls: [{ script: 'lib/freno.js' }] }),
    'lib/freno.js': '1;\n',
  });
  const archivos = ['.tycon/production.json', 'pipelines/deploy.yml', 'pipelines/no-esta.yml', 'scripts/setup/x.sh', 'src/crypto/Clave.cs', 'src/Worker.cs',
    'src/WorkerTests.cs', 'tests/Worker.cs', 'scripts/tests/install-tycon-hooks.test.js', 'tests/secret-store.test.js', 'README.md', 'lib/freno.js',
    'scripts/lib/signatures.js', 'database/0001.sql'];
  const files = archivos.map((file) => ({ repo: 'app', file, borrada: false }));
  files.push({ repo: 'app', file: 'src/Borrado.cs', borrada: true });
  const r = TOPICS().detect({ files, lines: [], roots: { app: dir } });
  const nuevos = ['production', 'harness-controls', 'secrets', 'concurrency'];
  const vistos = r.hits.filter((h) => nuevos.includes(h.topic)).map((h) => [h.topic, h.detector, h.file, h.texto]).sort();
  assert.deepEqual(vistos, [
    ['concurrency', 'concurrencia', 'src/Worker.cs', 'src/Worker.cs usa hilos, colas, candados o servicios de fondo (BackgroundService)'],
    ['concurrency', 'concurrencia', 'tests/Worker.cs', 'tests/Worker.cs usa hilos, colas, candados o servicios de fondo (BackgroundService)'],
    ['harness-controls', 'archivo-de-control', 'lib/freno.js', 'lib/freno.js'],
    ['harness-controls', 'porton-e-instalador', 'scripts/setup/x.sh', 'scripts/setup/x.sh'],
    ['harness-controls', 'porton-e-instalador', 'scripts/tests/install-tycon-hooks.test.js', 'scripts/tests/install-tycon-hooks.test.js'],
    ['harness-controls', 'sensible-del-arnes', 'scripts/lib/signatures.js', 'scripts/lib/signatures.js (firmas, frenos o perfil)'],
    ['production', 'produccion', '.tycon/production.json', '.tycon/production.json'],
    ['production', 'produccion', 'pipelines/deploy.yml', 'pipelines/deploy.yml: tiene un paso a producción'],
    ['production', 'produccion', 'pipelines/no-esta.yml', 'pipelines/no-esta.yml: un pipeline que no pude leer'],
    ['secrets', 'ruta-de-secretos', 'src/crypto/Clave.cs', 'src/crypto/Clave.cs'],
    ['secrets', 'ruta-de-secretos', 'tests/secret-store.test.js', 'tests/secret-store.test.js'],
  ].sort());
  // la migración no es del portón: es de la base de datos
  assert.ok(!r.hits.some((h) => h.topic === 'harness-controls' && h.file === 'database/0001.sql'));
  // sin raíz: concurrencia no mira, lo sensible del arnés sí
  const sin = TOPICS().detect({ files: files.filter((f) => ['src/Worker.cs', 'scripts/lib/signatures.js', 'lib/freno.js'].includes(f.file)), lines: [] });
  assert.deepEqual(sin.hits.filter((h) => nuevos.includes(h.topic)).map((h) => [h.topic, h.file]), [['harness-controls', 'scripts/lib/signatures.js']]);
  // un archivo de código que existe y no se lee: marca con «no pude leer» y lo avisa
  if (process.getuid && process.getuid() !== 0) {
    fs.chmodSync(path.join(dir, 'src', 'Worker.cs'), 0o000);
    const ilegible = TOPICS().detect({ files: [{ repo: 'app', file: 'src/Worker.cs', borrada: false }], lines: [], roots: { app: dir } });
    assert.deepEqual(ilegible.hits.map((h) => [h.topic, h.texto]), [['concurrency', 'no pude leer src/Worker.cs para ver si usa hilos o colas (EACCES)']]);
    assert.ok(ilegible.avisos.some((a) => a.startsWith('no medido: no pude leer src/Worker.cs')), ilegible.avisos.join(' | '));
    fs.chmodSync(path.join(dir, 'src', 'Worker.cs'), 0o644);
  }
});

// ── la conversión de las carpetas de hoy ───────────────────────────────────────────────────────────────────────────

/** Corre la línea de comandos de work-rules.js. */
function cli(args) {
  const r = require('child_process').spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, HOME: tmp('work-rules-home-') } });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
/** Un clon con su `.tycon/advisors.yaml`, en una carpeta con ese nombre. */
function clon(nombre, advisors) {
  const dir = path.join(tmp('work-rules-clon-'), nombre);
  fs.mkdirSync(dir);
  if (advisors != null) escribir(dir, '.tycon/advisors.yaml', advisors);
  return dir;
}

test('T9 WorkRules_Convertir_CarpetasDeHoy @story-9.9 @ac-9', () => {
  const tree = perfil({ 'team-repos.json': goodTeam() });
  const antes = fs.readFileSync(path.join(tree, 'team-repos.json'), 'utf8');
  const uno = clon('uno', 'concurrency_paths: [src/workers/**]\n');
  const dos = clon('dos', 'deep_review_always_paths:\n  - Services/Plugins/**\n  - core/Host.cs  # el cargador\n');
  const tres = clon('tres', 'deep_review_always_paths: [lib/shared/**, /etc/abs/**]\n');
  const cuatro = clon('cuatro', 'concurrency_paths:\n  - src/workers\n  - workers\n  - "*.cs"\n  - src/{a,b}\n');
  const r = cli(['convert', '--tree', tree, '--repo', uno, '--repo', dos, '--repo', tres, '--repo', cuatro]);
  assert.equal(r.status, 1, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.work_rules_factory_baseline, FABRICA);
  const reglas = out.work_rules;
  for (const id of FABRICA) assert.equal(reglas[id].source, 'factory', id);
  const conv = (id) => [reglas[id].topic, reglas[id].params, reglas[id].adds, reglas[id].state, reglas[id].source, reglas[id].modes, reglas[id].skippable];
  assert.deepEqual(conv('concurrencia-uno'), ['folder', [{ repo: 'uno', glob: 'src/workers/**' }], FULL, 'applied', 'converted', 'all', false]);
  assert.deepEqual(conv('superficie-dos'), ['folder', [{ repo: 'dos', glob: 'Services/Plugins/**' }, { repo: 'dos', glob: 'core/Host.cs' }], FULL, 'applied', 'converted', 'all', false]);
  // el flow convierte igual que el bloque; el glob absoluto da un problema que nombra el repo
  assert.deepEqual(reglas['superficie-tres'].params, [{ repo: 'tres', glob: 'lib/shared/**' }]);
  assert.match(r.stderr, /tres.*\/etc\/abs\/\*\*.*absoluto/);
  // la traducción de concurrency_paths: con «/», las dos; sin «/», la carpeta con aviso; con comodín o llaves, problema
  assert.deepEqual(reglas['concurrencia-cuatro'].params, [{ repo: 'cuatro', glob: 'src/workers' }, { repo: 'cuatro', glob: 'src/workers/**' }, { repo: 'cuatro', glob: 'workers/**' }]);
  assert.match(r.stderr, /aviso: .*cuatro.*workers/);
  assert.match(r.stderr, /cuatro.*\*\.cs/);
  assert.match(r.stderr, /cuatro.*src\/\{a,b\}/);
  for (const id of Object.keys(reglas)) assert.deepEqual(WR().validateRule(reglas[id], { key: id }), [], id);
  // cubre lo mismo que hoy: src/workers/a.cs cae en la regla
  const { matchGlob } = require(path.join(LIB, 'match-glob.js'));
  assert.ok(reglas['concurrencia-cuatro'].params.some((p) => matchGlob('src/workers/a.cs', p.glob)));
  assert.ok(reglas['concurrencia-cuatro'].params.some((p) => matchGlob('workers/b.cs', p.glob)));
  assert.equal(fs.readFileSync(path.join(tree, 'team-repos.json'), 'utf8'), antes, 'el perfil no cambia');
});

test('T10 WorkRules_Convertir_Idempotente @story-9.9 @ac-10', () => {
  const uno = clon('uno', 'concurrency_paths: [src/workers/**]\n');
  const dos = clon('dos', 'deep_review_always_paths: [lib/**]\n');
  const tree = perfil({ 'team-repos.json': goodTeam() });
  const a = cli(['convert', '--tree', tree, '--repo', uno, '--repo', dos]);
  const b = cli(['convert', '--tree', tree, '--repo', dos, '--repo', uno]);
  assert.equal(a.status, 0, a.stderr);
  assert.equal(a.stdout, b.stdout, 'misma salida');
  // con la sección escrita: sólo suma las convertidas que faltan
  const mia = regla('mia');
  const escrita = perfil({ 'team-repos.json': goodTeam({ work_rules: { mia, pagos: { ...WR().FACTORY_RULES.find((x) => x.id === 'pagos'), state: 'removed' } }, work_rules_factory_baseline: ['pagos'] }) });
  const c = cli(['convert', '--tree', escrita, '--repo', uno]);
  assert.equal(c.status, 0, c.stderr);
  const out = JSON.parse(c.stdout);
  assert.deepEqual(Object.keys(out.work_rules).sort(), ['concurrencia-uno', 'mia', 'pagos']);
  assert.deepEqual(out.work_rules.mia, mia);
  assert.equal(out.work_rules.pagos.state, 'removed');
  assert.deepEqual(out.work_rules_factory_baseline, ['pagos'], 'la lista de la organización no cambia');
  const d = cli(['convert', '--tree', escrita, '--repo', uno]);
  assert.equal(d.stdout, c.stdout);
});

test('T11 WorkRules_NuevaDeFabrica_Sugerida @story-9.9 @ac-11', () => {
  const vieja = FABRICA.filter((x) => x !== 'secretos');
  const seccion = Object.fromEntries(WR().FACTORY_RULES.filter((x) => x.id !== 'secretos').map((x) => [x.id, x]));
  const con = WR().readRules({ tree: conReglas(seccion, { work_rules_factory_baseline: vieja }) });
  assert.deepEqual(con.suggested.map((x) => x.id), ['secretos']);
  assert.ok(!con.applied.some((x) => x.id === 'secretos'), 'no suma nada');
  assert.deepEqual(con.applied.map((x) => x.id), vieja);
  // sin la lista (o con la lista descartada): toda regla de fábrica que no está en la sección sale sugerida
  const soloMia = { mia: regla('mia'), pagos: WR().FACTORY_RULES.find((x) => x.id === 'pagos') };
  for (const extra of [{}, { work_rules_factory_baseline: 'pagos' }]) {
    const sin = WR().readRules({ tree: conReglas(soloMia, extra) });
    assert.deepEqual(sin.suggested.map((x) => x.id), FABRICA.filter((x) => x !== 'pagos'), JSON.stringify(extra));
    assert.deepEqual(sin.applied.map((x) => x.id).sort(), ['mia', 'pagos']);
  }
});

test('T12 WorkRules_Borrada_NoVuelve @story-9.9 @ac-12', () => {
  const seccion = Object.fromEntries(WR().FACTORY_RULES.map((x) => [x.id, x.id === 'pagos' ? { ...x, state: 'removed' } : x]));
  for (const extra of [{ work_rules_factory_baseline: FABRICA }, {}]) {
    const r = WR().readRules({ tree: conReglas(seccion, extra) });
    assert.ok(!r.applied.some((x) => x.id === 'pagos'));
    assert.ok(!r.suggested.some((x) => x.id === 'pagos'));
    assert.deepEqual(r.removed.map((x) => x.id), ['pagos']);
  }
});

// 🔴 Falla con: la organización aplica una regla propia sobre un tema que la ejecución no mira, y `check` dice que está bien.
test('T67 WorkRules_ReglaPropiaQueNoSumaNada_SeDice @story-9.17', () => {
  const own = (topic, params, extra = {}) => regla('propia', { topic, params, source: 'org', ...extra });
  const profileWith = (rule) => conReglas({ ...Object.fromEntries(WR().FACTORY_RULES.map((r) => [r.id, r])), propia: rule }, { work_rules_factory_baseline: WR().FACTORY_IDS });
  const check = (rule) => cli(['check', '--tree', profileWith(rule)]);
  const idle = check(own('payments', {}));
  assert.equal(idle.status, 1);
  assert.match(cli(['list', '--json', '--tree', profileWith(own('payments', {}))]).stderr, /work-rules: regla «propia»: no suma nada/);
  assert.match(idle.stdout, /regla «propia»: no suma nada: una regla propia mira una carpeta, la pantalla o el tamaño, no el tema «payments»/);
  assert.equal(check(own('screen', {})).status, 0);
  assert.equal(check(own('payments', {}, { state: 'removed' })).status, 0, 'una borrada no promete nada');
  assert.equal(check(own('payments', {}, { source: 'converted' })).status, 0, 'una convertida la decide el riesgo de hoy');
});

test('T13 WorkRules_Cli_Salidas @story-9.9 @ac-13', () => {
  const sano = perfil({ 'team-repos.json': goodTeam() });
  const roto = conReglas({ mala: regla('mala', { topic: 'no-existe' }) }, { work_rules_factory_baseline: FABRICA });
  const noEsta = path.join(tmp('work-rules-nada-'), 'no-existe');
  assert.equal(cli(['check', '--tree', sano]).status, 0);
  const c = cli(['check', '--tree', roto]);
  assert.equal(c.status, 1);
  assert.match(c.stdout, /mala/);
  assert.equal(cli(['check', '--tree', noEsta]).status, 2);
  const l = cli(['list', '--json', '--tree', sano]);
  assert.equal(l.status, 0);
  const j = JSON.parse(l.stdout);
  assert.deepEqual(Object.keys(j).sort(), ['all', 'applied', 'problems', 'removed', 'suggested']);
  assert.equal(cli(['list', '--json', '--tree', roto]).status, 1);
  assert.equal(cli(['list', '--json', '--tree', noEsta]).status, 2);
  assert.equal(cli(['nada']).status, 2);
});

// 🔴 Falla con: una regla de fábrica rota o borrada a mano que deja de sumar controles, o un perfil ilegible que se lee
// como si no tuviera reglas sin decirlo
test('T2b WorkRules_DeFabricaRotaOBorrada_SigueAplicada @story-9.9 @ac-2 @ac-12', () => {
  const seccion = Object.fromEntries(WR().FACTORY_RULES.map((x) => [x.id, x]));
  seccion.pagos = { ...seccion.pagos, adds: ['nada'] };
  delete seccion.secretos;
  const r = WR().readRules({ tree: conReglas(seccion, { work_rules_factory_baseline: FABRICA }) });
  const pagos = r.applied.find((x) => x.id === 'pagos');
  assert.deepEqual(pagos && pagos.adds, WR().FACTORY_RULES.find((x) => x.id === 'pagos').adds, 'la rota vale como la de fábrica');
  assert.ok(r.problems.some((p) => p.includes('«pagos»') && p.includes('queda la de fábrica, aplicada')), r.problems.join(' | '));
  assert.ok(r.applied.some((x) => x.id === 'secretos'), 'la borrada a mano sigue aplicada');
  assert.ok(r.problems.some((p) => p.includes('«secretos»') && p.includes('state: "removed"')), r.problems.join(' | '));
  // un team-repos.json roto: valen las de fábrica, y lo dice
  const roto = perfil({ 'team-repos.json': '{ esto no es json' });
  const rr = WR().readRules({ tree: roto });
  assert.deepEqual(rr.applied.map((x) => x.id), FABRICA);
  assert.ok(rr.problems.some((p) => p.includes('team-repos.json no se pudo leer') && p.includes('valen las reglas de fábrica')), rr.problems.join(' | '));
  assert.equal(cli(['check', '--tree', roto]).status, 1);
});

// 🔴 Falla con: una capa que pide un arnés que no conoce las reglas, o una conversión que tapa un repo ilegible
test('T13b WorkRules_Cli_CapaViejaYConversionRota @story-9.9 @ac-13 @ac-9', () => {
  const vieja = perfil({ 'team-repos.json': goodTeam({ work_rules: {} }), 'team-layer.json': { requires: { harness: '>=2026.1.1' } } });
  const c = cli(['check', '--tree', vieja]);
  assert.equal(c.status, 1);
  assert.match(c.stdout, /work_rules lo conoce desde/);
  const nueva = perfil({ 'team-repos.json': goodTeam({ work_rules: {} }), 'team-layer.json': { requires: { harness: `>=${ORG.WORK_RULES_SINCE}` } } });
  assert.equal(cli(['check', '--tree', nueva]).status, 0);
  // un id convertido que pasa el largo: problema, no una regla con id inválido
  const largo = clon('r'.repeat(80), 'concurrency_paths:\n  - src/workers\n');
  const cv = WR().convert({ tree: perfil({ 'team-repos.json': goodTeam() }), repos: [largo] });
  assert.ok(!Object.keys(cv.salida.work_rules).some((k) => k.startsWith('concurrencia-')), Object.keys(cv.salida.work_rules).join(','));
  assert.ok(cv.problemas.some((p) => p.includes('escribila a mano')), cv.problemas.join(' | '));
  // un advisors.yaml que existe y no se lee: la conversión entera sale 2
  if (process.getuid && process.getuid() !== 0) {
    const ilegible = clon('ilegible', 'concurrency_paths:\n  - src/workers\n');
    fs.chmodSync(path.join(ilegible, '.tycon', 'advisors.yaml'), 0o000);
    const s = cli(['convert', '--tree', perfil({ 'team-repos.json': goodTeam() }), '--repo', ilegible]);
    assert.equal(s.status, 2);
    assert.match(s.stderr, /advisors\.yaml/);
    fs.chmodSync(path.join(ilegible, '.tycon', 'advisors.yaml'), 0o644);
  }
});

// 🔴 Falla con: los detectores nuevos que leen el repo marcan distinto que la regla de hoy en su tope o en lo ilegible
test('T7b Topics_TemasNuevos_TopeYConstanciaRota @story-9.9 @ac-7', () => {
  const T = TOPICS();
  const relleno = 'x'.repeat(T.CONCURRENCIA_BYTES);
  const dir = repo({ 'src/Tarde.cs': `${relleno}\nclass W : BackgroundService {}\n`, 'src/Temprano.cs': `class W : BackgroundService {}\n${relleno}\n` });
  const r = T.detect({ files: ['src/Tarde.cs', 'src/Temprano.cs'].map((file) => ({ repo: 'app', file, borrada: false })), lines: [], roots: { app: dir } });
  assert.deepEqual(r.hits.filter((h) => h.topic === 'concurrency').map((h) => h.file), ['src/Temprano.cs'], 'después del primer MB no mira');
  // la constancia de controles rota: marca con «no pude» y lo avisa; el nombre suelto cuenta si coincide
  const roto = repo({ 'scripts/ci/controls-from-base.json': '{ roto' });
  const rr = T.detect({ files: [{ repo: 'app', file: 'lib/cualquiera.js', borrada: false }], lines: [], roots: { app: roto } });
  const h = rr.hits.find((x) => x.detector === 'archivo-de-control');
  assert.ok(h && /no pude leer la constancia de controles/.test(h.texto), JSON.stringify(rr.hits));
  assert.ok(rr.avisos.some((a) => a.startsWith('no medido: no pude leer la constancia de controles')), rr.avisos.join(' | '));
  const sano = repo({ 'scripts/ci/controls-from-base.json': JSON.stringify({ controls: [{ script: 'lib/freno.js' }] }), 'lib/freno.js': '1;\n' });
  const suelto = T.detect({ files: [{ repo: 'app', file: 'freno.js', borrada: false }, { repo: 'app', file: 'otro/freno2.js', borrada: false }], lines: [], roots: { app: sano } });
  assert.deepEqual(suelto.hits.filter((x) => x.detector === 'archivo-de-control').map((x) => x.file), ['freno.js']);
  // un pipeline sin la carpeta del repo: en duda marca, como hoy, y avisa la causa
  const sinRaiz = T.detect({ files: [{ repo: 'app', file: 'pipelines/deploy.yml', borrada: false }], lines: [] });
  assert.deepEqual(sinRaiz.hits.filter((x) => x.topic === 'production').map((x) => x.texto), ['pipelines/deploy.yml: un pipeline que no pude leer (sin la carpeta del repo)']);
  assert.ok(sinRaiz.avisos.some((a) => a.includes('pipelines/deploy.yml') && a.startsWith('no medido:')), sinRaiz.avisos.join(' | '));
  // sin la carpeta, concurrencia y la constancia de controles no marcan, pero lo dicen (una vez por repo)
  const sinCarpeta = T.detect({ files: ['src/Worker.cs', 'src/Otro.cs', 'lib/freno.js'].map((file) => ({ repo: 'app', file, borrada: false })), lines: [] });
  assert.ok(!sinCarpeta.hits.some((x) => ['concurrency'].includes(x.topic) || x.detector === 'archivo-de-control'));
  assert.equal(sinCarpeta.avisos.filter((a) => a.includes('concurrencia no lee su código')).length, 1, sinCarpeta.avisos.join(' | '));
  assert.ok(sinCarpeta.avisos.some((a) => a.includes('no leo su constancia de controles')), sinCarpeta.avisos.join(' | '));
  // un pipeline que existe y no se lee: marca y avisa con la causa
  if (process.getuid && process.getuid() !== 0) {
    const conPipe = repo({ 'pipelines/deploy.yml': 'jobs: []\n' });
    fs.chmodSync(path.join(conPipe, 'pipelines', 'deploy.yml'), 0o000);
    const ilegible = T.detect({ files: [{ repo: 'app', file: 'pipelines/deploy.yml', borrada: false }], lines: [], roots: { app: conPipe } });
    assert.deepEqual(ilegible.hits.filter((x) => x.topic === 'production').map((x) => x.texto), ['pipelines/deploy.yml: un pipeline que no pude leer (EACCES)']);
    assert.ok(ilegible.avisos.some((a) => a.includes('EACCES')), ilegible.avisos.join(' | '));
    fs.chmodSync(path.join(conPipe, 'pipelines', 'deploy.yml'), 0o644);
  }
});

// 🔴 Falla con: una conversión que pierde lo escrito sin avisar (la sección rota reemplazada por la de fábrica, dos
// clones con la misma carpeta final, un clon sin advisors.yaml)
test('T9b WorkRules_Convertir_NoPierdeNadaCallado @story-9.9 @ac-9 @ac-10', () => {
  const rota = perfil({ 'team-repos.json': goodTeam({ work_rules: { pagos: 3 } }) });
  const a = clon('api', 'concurrency_paths:\n  - src/workers\n');
  const s = cli(['convert', '--tree', rota, '--repo', a]);
  assert.equal(s.status, 2);
  assert.match(s.stderr, /forma rota/);
  assert.equal(s.stdout, '');
  const b = clon('api', 'concurrency_paths:\n  - src/colas\n');
  const c = WR().convert({ tree: perfil({ 'team-repos.json': goodTeam() }), repos: [a, b] });
  assert.deepEqual(c.salida.work_rules['concurrencia-api'].params.map((p) => p.glob), ['src/workers', 'src/workers/**']);
  assert.ok(c.problemas.some((p) => p.includes('concurrencia-api') && p.includes('misma carpeta final')), c.problemas.join(' | '));
  const vacio = clon('sin-config', null);
  const v = WR().convert({ tree: perfil({ 'team-repos.json': goodTeam() }), repos: [vacio] });
  assert.ok(v.avisos.some((x) => x.includes('sin-config') && x.includes('advisors.yaml')), v.avisos.join(' | '));
});

// 🔴 Falla con: un detector de los controles del arnés que no compara la ruta como la regla de hoy («\» o «./»), o un
// «no pude» de todo el repo repetido una vez por archivo
test('T7c Topics_TemasNuevos_RutaComoHoyYAvisoUnaVez @story-9.9 @ac-7', () => {
  const T = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'topics.js'));
  const dir = repo({});
  const marca = (file) => T.detect({ files: [{ repo: 'r', file, borrada: false }], lines: [], roots: { r: dir } }).hits.some((h) => h.topic === 'harness-controls');
  for (const f of ['scripts\\setup\\x.sh', '.githooks\\pre-commit', './scripts/setup/x.sh']) assert.ok(marca(f), f);
  const roto = repo({ 'scripts/ci/controls-from-base.json': '{ roto' });
  const files = Array.from({ length: 5 }, (_, i) => ({ repo: 'r', file: `src/a${i}.js`, borrada: false }));
  const d = T.detect({ files, lines: [], roots: { r: roto } });
  assert.equal(d.hits.filter((h) => h.topic === 'harness-controls').length, 5);
  assert.equal(d.avisos.filter((a) => a.includes('constancia de controles')).length, 1, d.avisos.join(' | '));
});

// 🔴 Falla con: lo que el pase adversarial reprodujo en la conversión (dos tandas que pierden un clon callado, una
// copia de trabajo con su propio nombre, el aviso falso con advisors.yml, «***» traducido sin aviso, --tree vacío)
test('T9c WorkRules_Convertir_LoQueEncontroElPase @story-9.9 @ac-9 @ac-10', () => {
  const limpio = () => perfil({ 'team-repos.json': goodTeam() });
  // dos tandas: lo escrito no se toca, pero si no cubre lo mismo que el clon de hoy, es un problema
  const front = clon('api', 'concurrency_paths:\n  - src/workers\n');
  const back = clon('api', 'concurrency_paths:\n  - src/colas\n');
  const primera = WR().convert({ tree: limpio(), repos: [front] });
  const tree = perfil({ 'team-repos.json': goodTeam(primera.salida) });
  const segunda = WR().convert({ tree, repos: [back] });
  assert.deepEqual(segunda.salida.work_rules['concurrencia-api'].params.map((p) => p.glob), ['src/workers', 'src/workers/**']);
  assert.ok(segunda.problemas.some((p) => p.includes('concurrencia-api') && p.includes('ya está escrita')), segunda.problemas.join(' | '));
  // el mismo clon otra vez, sin cambios: nada que decir
  assert.deepEqual(WR().convert({ tree, repos: [front] }).problemas, []);
  // una copia de trabajo es el mismo repo
  const principal = repo({ '.tycon/advisors.yaml': 'concurrency_paths:\n  - src/workers\n' }, 'backend-');
  execFileSync('git', ['-C', principal, 'add', '-A']);
  execFileSync('git', ['-C', principal, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base']);
  const copia = `${principal}--wt-x`;
  execFileSync('git', ['-C', principal, 'worktree', 'add', '-q', '-b', 'wt/x', copia]);
  temps.push(copia);
  const c = WR().convert({ tree: limpio(), repos: [copia] });
  const conc = Object.values(c.salida.work_rules).filter((x) => x.id.startsWith('concurrencia-'));
  assert.equal(conc.length, 1, Object.keys(c.salida.work_rules).join(','));
  assert.ok(!conc[0].id.includes('wt-x') && conc[0].params.every((p) => p.repo === path.basename(principal)), JSON.stringify(conc[0]));
  assert.ok(c.avisos.some((a) => a.includes('es una copia de')), c.avisos.join(' | '));
  // advisors.yml: su superficie se convierte y no se dice «nada que convertir»
  const yml = clon('solo-yml', null);
  escribir(yml, '.tycon/advisors.yml', 'deep_review_always_paths:\n  - Services/Plugins/**\n');
  const y = WR().convert({ tree: limpio(), repos: [yml] });
  assert.ok(y.salida.work_rules['superficie-solo-yml']);
  assert.ok(!y.avisos.some((a) => a.includes('nada que convertir')), y.avisos.join(' | '));
  // «***» no tiene una traducción exacta
  const tres = WR().convert({ tree: limpio(), repos: [clon('tres', 'concurrency_paths:\n  - a/***/b\n')] });
  assert.ok(tres.problemas.some((p) => p.includes('a/***/b')), tres.problemas.join(' | '));
  // --tree vacío (una variable sin definir) es uso equivocado, no el árbol del arnés
  for (const args of [['check', '--tree', ''], ['list', '--json', '--tree', ''], ['check', '--tree']]) assert.equal(cli(args).status, 2, args.join(' '));
  // sin --tree mira el árbol del propio arnés, como work-modes.js: las nueve de fábrica
  const sin = cli(['list', '--json']);
  assert.equal(sin.status, 0, sin.stderr);
  assert.equal(JSON.parse(sin.stdout).applied.filter((x) => x.source === 'factory').length, 9, sin.stdout.slice(0, 300));
});
