'use strict';
// rule-editor.test.js — el editor de reglas como dato (scripts/lib/rule-editor.js): qué temas
// puede elegir la organización con todos sus repos, la revisión de un borrador y el cambio a la sección `work_rules`
// de `team-repos.json` (sólo esa sección y su lista de fábrica, con las de fábrica escritas en el primer guardado).
//
// stable-data: sin red; cada prueba arma su carpeta de paquetes y su perfil en una temporal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const RE = () => require(path.join(ROOT, 'scripts', 'lib', 'rule-editor.js'));
const WR = require(path.join(ROOT, 'scripts', 'lib', 'work-rules.js'));
const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
const packsLib = require(path.join(LIB, 'packs.js'));

const temps = [];
const ENV_ANTES = process.env.TYCON_PACKS_DEFAULT;
// los paquetes que activa la organización: todos los de la carpeta de la prueba (la máquina del dev puede decir otra cosa)
test.before(() => { process.env.TYCON_PACKS_DEFAULT = 'all'; packsLib.resetCache(); });
test.after(() => {
  if (ENV_ANTES === undefined) delete process.env.TYCON_PACKS_DEFAULT; else process.env.TYCON_PACKS_DEFAULT = ENV_ANTES;
  packsLib.resetCache();
  for (const d of temps) fs.rmSync(d, { recursive: true, force: true });
});
const tmp = (p) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))); temps.push(d); return d; };

/** Una carpeta de paquetes de juguete (la forma de topics.test.js): `{ nombre: { topicSignals? } }`. */
function paquetes(defs) {
  const dir = tmp('rule-editor-packs-');
  for (const [nombre, extra] of Object.entries(defs)) {
    fs.mkdirSync(path.join(dir, nombre, 'agents'), { recursive: true });
    fs.writeFileSync(path.join(dir, nombre, 'agents', `rev-${nombre}.md`), `---\nname: rev-${nombre}\n---\n# rev-${nombre}\n`);
    fs.writeFileSync(path.join(dir, nombre, 'pack.json'), JSON.stringify({ name: nombre, description: 'paquete de la prueba',
      reviewers: [{ agent: `rev-${nombre}`, group: 'base', when: { detection: 'csModified' }, surface: { paths: ['**/*.cs'] }, depth: 'lean', prefixes: [nombre.slice(0, 3).toUpperCase()] }],
      ...extra }));
  }
  packsLib.resetCache();
  return dir;
}
// un detector de pagos por la ruta, sólo para las terminaciones que se le den
const pagosEn = (files) => ({ id: 'pagos-por-ruta', topic: 'payments', files, path: '(^|/)[Pp]agos?(/|$)', says: 'una ruta de pagos' });
const conPagosEnCs = () => paquetes({ 'dotnet-prueba': { topicSignals: [pagosEn(['**/*.cs'])] } });
const fila = (cat, id) => cat.find((x) => x.id === id);
const enRepo = (row, repo) => row.byRepo.find((b) => b.repo === repo);

const azure = (r) => ({ platform: 'azure', org: 'acme', project: 'Main Project', repo: r });
const github = (r) => ({ platform: 'github', org: 'acme', repo: r });
const goodTeam = (extra = {}) => ({ version: 1, public: github('harness'), profile: azure('team-profile'), operations: azure('team-operations'), ...extra });
/** Una carpeta del perfil con este `team-repos.json`. */
function perfil(doc) {
  const dir = tmp('rule-editor-tree-');
  fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify(doc, null, 2));
  return dir;
}
const clone = (o) => JSON.parse(JSON.stringify(o));
const deFabrica = (id) => clone(WR.FACTORY_RULES.find((r) => r.id === id));
const regla = (extra = {}) => ({ version: 1, id: 'mia', name: 'Mía', topic: 'database', params: {}, modes: 'all', adds: ['reviewers'],
  skippable: false, state: 'applied', source: 'org', ...extra });
const ids = (rs) => rs.map((r) => r.id).sort();

// ── qué temas puede elegir la organización ─────────────────────────────────────────────────────────────────────────

test('T1 RuleEditor_OrgCatalog_PorRepo @story-9.17 @ac-1', () => {
  const cat = RE().orgCatalog({ repos: [{ repo: 'cobranzas', extensions: ['.cs'] }, { repo: 'portal', extensions: ['.ts'] }], packsDir: conPagosEnCs() });
  const pagos = fila(cat, 'payments');
  assert.deepEqual(Object.keys(pagos).sort(), ['byRepo', 'id', 'kind', 'name', 'says', 'selectable']);
  assert.equal(pagos.selectable, true, 'un repo lo cubre: se puede elegir');
  assert.equal(enRepo(pagos, 'cobranzas').state, 'covered');
  assert.equal(enRepo(pagos, 'portal').state, 'none');
  assert.match(pagos.says, /en portal no miro \.ts/);
  for (const id of ['size', 'folder']) assert.equal(fila(cat, id).selectable, true, id);
  assert.equal(fila(cat, 'declared').selectable, false, 'lo marca la historia: no se elige');
});

test('T2 RuleEditor_OrgCatalog_SinDetector @story-9.17 @ac-2', () => {
  const sinPagos = RE().orgCatalog({ repos: [{ repo: 'servicio', extensions: ['.go'] }], packsDir: paquetes({}) });
  const pagos = fila(sinPagos, 'payments');
  assert.equal(pagos.selectable, false);
  assert.equal(pagos.says, 'sin detector para tu tecnología; marca sólo por la ruta o el nombre del archivo: una ruta de pagos');
  // un tema sin ningún detector que marque por la ruta lo dice a secas
  const deDatos = RE().orgCatalog({ repos: [{ repo: 'servicio', extensions: ['.vue'] }], packsDir: paquetes({ 'temas-prueba': { topics: [{ id: 'informes', name: 'Informes', says: 'los informes que ve el cliente' }], topicSignals: [{ id: 'informe-cs', topic: 'informes', files: ['**/*.cs'], path: 'informe', says: 'un informe' }] } }) });
  assert.doesNotMatch(fila(deDatos, 'informes').says, /marca sólo por la ruta/);
  // un repo que lo cubre a medias: se elige, y dice qué repo y qué terminación no mira
  const aMedias = RE().orgCatalog({ repos: [{ repo: 'portal', extensions: ['.ts', '.js'] }], packsDir: paquetes({ 'web-prueba': { topicSignals: [pagosEn(['**/*.ts'])] } }) });
  const parcial = fila(aMedias, 'payments');
  assert.equal(parcial.selectable, true);
  assert.equal(enRepo(parcial, 'portal').state, 'partial');
  assert.match(parcial.says, /en portal no miro \.js/);
  // un tema que ningún repo tiene: el texto de «no aplica»
  const pantalla = fila(sinPagos, 'screen');
  assert.equal(pantalla.selectable, false);
  assert.equal(pantalla.says, 'tu repo no tiene archivos de este tema');
});

test('T3 RuleEditor_OrgCatalog_RepoSinLeer @story-9.17 @ac-3', () => {
  const packsDir = conPagosEnCs();
  const uno = RE().orgCatalog({ repos: [{ repo: 'cobranzas', extensions: null }, { repo: 'portal', extensions: ['.ts', '.sql'] }], packsDir });
  const base = fila(uno, 'database');
  assert.equal(enRepo(base, 'cobranzas').state, 'no-medido');
  assert.equal(enRepo(base, 'portal').state, 'partial', 'el repo leído decide');
  assert.equal(base.selectable, true);
  // el sin leer no cuenta como sin detector: pagos sigue sin poder elegirse por portal, y el texto dice que cobranzas
  // no se leyó (podría tenerlo)
  assert.equal(fila(uno, 'payments').selectable, false);
  assert.equal(fila(uno, 'payments').says, 'sin detector en los repos que se pudieron leer (portal); no medido: cobranzas, no se pudo leer su lista de archivos; marca sólo por la ruta o el nombre del archivo: una ruta de pagos');
  const ninguno = RE().orgCatalog({ repos: [{ repo: 'cobranzas', extensions: null }, { repo: 'portal', extensions: null }], packsDir });
  for (const row of ninguno.filter((x) => x.kind === 'content')) {
    assert.equal(row.selectable, false, row.id);
    assert.equal(row.says, 'no medido: no se pudo leer la lista de archivos de los repos', row.id);
    assert.ok(row.byRepo.every((b) => b.state === 'no-medido'), row.id);
  }
  for (const id of ['size', 'folder']) assert.equal(fila(ninguno, id).selectable, true, id);
});

// ── la revisión de un borrador ─────────────────────────────────────────────────────────────────────────────────────

/** Una organización de prueba: los repos, su catálogo, sus modos (con uno archivado) y sus reglas. */
function organizacion(extra = {}) {
  const viejo = { ...clone(WM.FACTORY_MODES.find((m) => m.id === 'improvement')), id: 'viejo', name: 'Viejo', archived: true };
  const tree = perfil(goodTeam({ work_modes: { viejo }, ...extra }));
  const repos = [{ repo: 'cobranzas', extensions: ['.cs', '.sql'] }, { repo: 'portal', extensions: ['.ts'] }];
  return { repos, catalog: RE().orgCatalog({ repos, packsDir: conPagosEnCs() }), modes: WM.readModes({ tree }).all, rules: WR.readRules({ tree }).all };
}
const revisar = (org, draft) => RE().reviewRule(draft, org);

test('T4 RuleEditor_Review_Problemas @story-9.17 @ac-4', () => {
  const org = organizacion();
  assert.deepEqual(revisar(org, regla()).problems, [], 'un borrador sano no tiene problemas');
  const casos = [
    [regla({ topic: 'screen' }), /tema «screen».*no se puede elegir/],
    [regla({ topic: 'folder', params: [{ repo: 'ajeno', glob: 'src/**' }] }), /«ajeno» no es un repo de la organización/],
    [regla({ modes: ['inexistente'] }), /el modo «inexistente» no existe/],
    [regla({ modes: ['viejo'] }), /el modo «viejo» está archivado/],
    [regla({ name: 'pagos' }), /ya hay una regla aplicada que se llama «Pagos»/],
  ];
  for (const [draft, re] of casos) {
    const { problems } = revisar(org, draft);
    assert.equal(problems.length, 1, `${JSON.stringify(draft)}: ${problems.join(' | ')}`);
    assert.match(problems[0], re);
  }
  // un modo archivado que la regla ya tenía no es un problema: se conserva
  const conViejo = organizacion({ work_rules: { ...Object.fromEntries(WR.FACTORY_RULES.map((r) => [r.id, clone(r)])), mia: regla({ modes: ['viejo'] }) }, work_rules_factory_baseline: [...WR.FACTORY_IDS] });
  assert.deepEqual(revisar(conViejo, regla({ modes: ['viejo'], adds: ['reviewers', 'live-check'] })).problems, []);
  // el nombre de la misma regla no se repite consigo misma
  assert.deepEqual(revisar(org, { ...deFabrica('pagos'), adds: ['reviewers'] }).problems, []);
});

test('T4 RuleEditor_Review_LaReglaYaTeniaElTema @story-9.17 @ac-4', () => {
  // sin un paquete que mire pagos, la regla de fábrica igual marca por la ruta: se puede editar la que ya tiene el tema
  const org = organizacion();
  org.catalog = RE().orgCatalog({ repos: org.repos, packsDir: paquetes({}) });
  assert.equal(fila(org.catalog, 'payments').selectable, false, 'el tema no se ofrece');
  assert.deepEqual(revisar(org, { ...deFabrica('pagos'), modes: ['urgent'], skippable: true }).problems, []);
  // una regla nueva con ese tema, o una que cambia a ese tema, sigue siendo un problema
  for (const draft of [regla({ topic: 'payments' }), { ...deFabrica('base-de-datos'), topic: 'payments' }]) {
    const { problems } = revisar(org, draft);
    assert.equal(problems.length, 1, problems.join(' | '));
    assert.match(problems[0], /tema «payments».*no se puede elegir/);
  }
});

test('T8 RuleEditor_Review_DosDelMismoTema @story-9.17 @ac-8', () => {
  const org = organizacion();
  const r = revisar(org, regla({ id: 'pagos-preguntado', name: 'Pagos, preguntando', topic: 'payments', skippable: true }));
  assert.deepEqual(r.problems, []);
  assert.equal(r.warnings.length, 1, r.warnings.join(' | '));
  assert.match(r.warnings[0], /vale la obligatoria: los controles corren aunque se saltee la otra/);
  assert.match(r.warnings[0], /«pagos»/);
  // con otro parámetro no son la misma: sin aviso
  assert.deepEqual(revisar(org, regla({ id: 'chico', name: 'Chico', topic: 'size', params: { maxFiles: 3 }, skippable: true })).warnings, []);
});

test('T9 RuleEditor_LineaDelNucleo @story-9.17 @ac-9', () => {
  const org = organizacion();
  assert.equal(revisar(org, regla({ topic: 'permissions' })).coreLine, 'who-sees-data');
  assert.equal(revisar(org, regla({ topic: 'database' })).coreLine, 'destructive-migration');
  assert.equal(revisar(org, regla({ topic: 'dependencies' })).coreLine, null);
});

// ── el cambio a la sección ─────────────────────────────────────────────────────────────────────────────────────────

test('T5 RuleEditor_ApplyDraft_SoloLasDosClaves @story-9.17 @ac-5', () => {
  const mio = { ...clone(WM.FACTORY_MODES.find((m) => m.id === 'improvement')), id: 'mio', name: 'Mío' };
  // una sección escrita a medias: «tamano» no está ni en la lista vista, así que sale sugerida
  const work_rules = Object.fromEntries(WR.FACTORY_RULES.filter((r) => r.id !== 'tamano').map((r) => [r.id, clone(r)]));
  work_rules.secretos.state = 'removed';
  const doc = goodTeam({ models: { reviewers: 'balanced' }, work_modes: { mio }, work_rules, work_rules_factory_baseline: WR.FACTORY_IDS.filter((x) => x !== 'tamano') });
  const antes = clone(doc);
  const acciones = [
    ['save', regla()],
    ['remove', 'pagos'],
    ['restore', 'secretos'],
    ['apply-suggested', 'tamano'],
    ['dismiss-suggested', 'tamano'],
  ];
  for (const [action, rule] of acciones) {
    const nuevo = RE().applyDraft({ doc, action, rule });
    assert.deepEqual(Object.keys(nuevo), Object.keys(doc), `${action}: las claves y su orden`);
    for (const k of Object.keys(doc)) if (!['work_rules', 'work_rules_factory_baseline'].includes(k)) assert.deepEqual(nuevo[k], doc[k], `${action}: ${k} igual`);
    assert.notDeepEqual(nuevo.work_rules, doc.work_rules, `${action}: la sección cambia`);
  }
  assert.deepEqual(doc, antes, 'el documento de entrada no se toca');
  // sin la sección, las dos claves se suman al final, en ese orden
  const sinSeccion = goodTeam({ models: { reviewers: 'balanced' } });
  const primero = RE().applyDraft({ doc: sinSeccion, action: 'save', rule: regla() });
  assert.deepEqual(Object.keys(primero), [...Object.keys(sinSeccion), 'work_rules', 'work_rules_factory_baseline']);
  assert.throws(() => RE().applyDraft({ doc, action: 'renombrar', rule: 'pagos' }), /acción/);
  assert.throws(() => RE().applyDraft({ doc, action: 'remove', rule: 'no-existe' }), /no-existe/);
});

test('T6 RuleEditor_PrimerGuardado_Baseline @story-9.17 @ac-6', () => {
  const nuevo = RE().applyDraft({ doc: goodTeam(), action: 'save', rule: regla() });
  assert.deepEqual([...nuevo.work_rules_factory_baseline].sort(), [...WR.FACTORY_IDS].sort());
  const r = WR.readRules({ tree: perfil(nuevo) });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(ids(r.applied), [...WR.FACTORY_IDS, 'mia'].sort(), 'las de fábrica siguen aplicadas, más la nueva');
  assert.deepEqual(r.suggested, []);
});

test('T7 RuleEditor_Acciones_NoTocanOtras @story-9.17 @ac-7', () => {
  const leer = (doc) => WR.readRules({ tree: perfil(doc) });
  const sin = (xs, id) => xs.filter((x) => x !== id);
  const doc = goodTeam();
  const antes = ids(leer(doc).applied);

  const borrada = RE().applyDraft({ doc, action: 'remove', rule: 'pagos' });
  const rb = leer(borrada);
  assert.deepEqual(rb.problems, []);
  assert.deepEqual(ids(rb.applied), sin(antes, 'pagos'));
  assert.equal(borrada.work_rules.pagos.state, 'removed', 'borrar escribe removed y no saca la entrada');

  const vuelta = RE().applyDraft({ doc: borrada, action: 'restore', rule: 'pagos' });
  assert.deepEqual(ids(leer(vuelta).applied), antes);
  assert.equal(vuelta.work_rules.pagos.state, 'applied');

  // una sugerida: la de fábrica que no está en la sección ni en la lista vista
  const conSugerida = clone(vuelta);
  delete conSugerida.work_rules.tamano;
  conSugerida.work_rules_factory_baseline = sin(conSugerida.work_rules_factory_baseline, 'tamano');
  assert.deepEqual(ids(leer(conSugerida).suggested), ['tamano']);
  const sinTamano = ids(leer(conSugerida).applied);
  const aplicada = RE().applyDraft({ doc: conSugerida, action: 'apply-suggested', rule: 'tamano' });
  assert.deepEqual(ids(leer(aplicada).applied), [...sinTamano, 'tamano'].sort());
  assert.ok(aplicada.work_rules_factory_baseline.includes('tamano'));
  const descartada = RE().applyDraft({ doc: conSugerida, action: 'dismiss-suggested', rule: 'tamano' });
  const rd = leer(descartada);
  assert.deepEqual(ids(rd.applied), sinTamano);
  assert.equal(descartada.work_rules.tamano.state, 'removed');
  assert.ok(descartada.work_rules_factory_baseline.includes('tamano'));
  assert.deepEqual(rd.problems, []);

  // editar una de fábrica: mismo id y source factory, las demás iguales
  const editada = RE().applyDraft({ doc, action: 'save', rule: { ...deFabrica('pagos'), adds: ['reviewers'], source: 'org' } });
  const re = leer(editada);
  assert.deepEqual(re.problems, []);
  assert.deepEqual(ids(re.applied), antes);
  assert.deepEqual([editada.work_rules.pagos.source, editada.work_rules.pagos.adds], ['factory', ['reviewers']]);
  for (const r of re.applied.filter((x) => x.id !== 'pagos')) assert.deepEqual(r, deFabrica(r.id), r.id);
});

// ── lo que encontró el pase adversarial ────────────────────────────────────────────────────────────────────────────

test('T3 RuleEditor_OrgCatalog_SinArchivosConUnRepoSinLeer @story-9.17 @ac-3', () => {
  // el único repo leído no tiene archivos del tema y otro no se leyó: no se afirma que no haya archivos
  const cat = RE().orgCatalog({ repos: [{ repo: 'docs', extensions: ['.md'] }, { repo: 'cobranzas', extensions: null }], packsDir: conPagosEnCs() });
  const base = fila(cat, 'database');
  assert.equal(base.selectable, false);
  assert.match(base.says, /no medido: cobranzas, no se pudo leer su lista de archivos/);
});

test('T1 RuleEditor_OrgCatalog_ElTextoNoDependeDelOrden @story-9.17 @ac-1', () => {
  // lo que dice un tema elegible sale del tema, no de la fila del primer repo leído
  const packsDir = conPagosEnCs();
  const textos = [
    [{ repo: 'cobranzas', extensions: ['.cs'] }, { repo: 'portal', extensions: ['.ts'] }],
    [{ repo: 'portal', extensions: ['.ts'] }, { repo: 'cobranzas', extensions: ['.cs'] }],
  ].map((repos) => fila(RE().orgCatalog({ repos, packsDir }), 'payments'));
  for (const p of textos) {
    assert.equal(p.selectable, true);
    assert.equal(p.says, 'pagos, cobros y facturación; en portal no miro .ts; ahí marca sólo por la ruta o el nombre del archivo: una ruta de pagos');
  }
  const conDocs = fila(RE().orgCatalog({ repos: [{ repo: 'docs', extensions: ['.md'] }, { repo: 'cobranzas', extensions: ['.cs'] }], packsDir }), 'payments');
  assert.equal(conDocs.selectable, true);
  assert.match(conDocs.says, /^pagos, cobros y facturación/);
  // un tema que declara un paquete, sin ningún repo que lo cubra entero: su texto es el que escribió el paquete
  const conFacturas = paquetes({ acme: {
    topics: [{ id: 'facturas', name: 'Facturas', says: 'la factura electrónica' }],
    topicSignals: [{ id: 'factura-por-ruta', topic: 'facturas', files: ['**/*.cs'], path: '(^|/)[Ff]acturas?(/|$)', says: 'una ruta de facturas' }] } });
  const mixto = { repo: 'mixto', extensions: ['.cs', '.ts'] };
  for (const repos of [[mixto, { repo: 'docs', extensions: ['.md'] }], [{ repo: 'docs', extensions: ['.md'] }, mixto], [{ repo: 'portal', extensions: ['.ts'] }, mixto]]) {
    const f = fila(RE().orgCatalog({ repos, packsDir: conFacturas }), 'facturas');
    assert.equal(f.selectable, true, repos.map((r) => r.repo).join(','));
    assert.match(f.says, /^la factura electrónica/, repos.map((r) => r.repo).join(','));
  }
});

test('T8 RuleEditor_Review_MismosParametrosEnOtroOrden @story-9.17 @ac-8', () => {
  const org = organizacion();
  org.rules = [...org.rules, regla({ id: 'o', name: 'Obligatoria', topic: 'folder', params: [{ repo: 'portal', glob: 'src/**' }] })];
  const draft = regla({ id: 's', name: 'Preguntada', topic: 'folder', params: [{ glob: 'src/**', repo: 'portal' }], skippable: true });
  const r = revisar(org, draft);
  assert.equal(r.warnings.length, 1, r.warnings.join(' | '));
  assert.match(r.warnings[0], /«s» y «o» miran lo mismo/);
});

test('T7 RuleEditor_Acciones_ConLaSeccionRota @story-9.17 @ac-7', () => {
  const leer = (doc) => WR.readRules({ tree: perfil(doc) });
  // la sección que la lectura no usa: cambiarla no tendría efecto, así que no se cambia y se dice por qué
  assert.throws(() => RE().applyDraft({ doc: goodTeam({ work_rules: { vieja: 'texto' } }), action: 'save', rule: regla() }), /la sección «work_rules» no se usa/);
  assert.throws(() => RE().applyDraft({ doc: goodTeam({ work_rules_factory_baseline: 'todas' }), action: 'remove', rule: 'pagos' }), /la sección «work_rules_factory_baseline» no se usa/);
  // la entrada guardada de una de fábrica que no pasa la validación: borrar parte de la de fábrica y se cumple
  const roto = goodTeam({ work_rules: { ...Object.fromEntries(WR.FACTORY_RULES.map((r) => [r.id, clone(r)])), permisos: { ...deFabrica('permisos'), extra: 1 } }, work_rules_factory_baseline: [...WR.FACTORY_IDS] });
  assert.ok(ids(leer(roto).applied).includes('permisos'));
  const borrada = RE().applyDraft({ doc: roto, action: 'remove', rule: 'permisos' });
  assert.ok(!ids(leer(borrada).applied).includes('permisos'));
  assert.deepEqual(borrada.work_rules.permisos, { ...deFabrica('permisos'), state: 'removed' });
  // la guardada nombra un modo que el perfil ya no tiene: la lectura la descarta, así que la acción parte de la de fábrica
  const conModo = RE().applyDraft({ doc: goodTeam({ work_modes: { mio: WM.FACTORY_MODES.map((m) => ({ ...clone(m), id: 'mio', name: 'Mío', default: false }))[0] } }), action: 'save', rule: { ...deFabrica('pagos'), modes: ['mio'], source: 'factory' } });
  const sinModo = { ...conModo };
  delete sinModo.work_modes;
  assert.ok(ids(leer(sinModo).applied).includes('pagos'), 'sin el modo, vale la de fábrica');
  for (const action of ['remove', 'dismiss-suggested']) {
    const despues = RE().applyDraft({ doc: sinModo, action, rule: 'pagos' });
    assert.ok(!ids(leer(despues).applied).includes('pagos'), action);
  }
  // las acciones son de datos: no necesitan una carpeta temporal donde escribir
  const mkdtemp = fs.mkdtempSync;
  const writeFile = fs.writeFileSync;
  fs.mkdtempSync = () => { throw new Error('la acción escribió al disco'); };
  fs.writeFileSync = () => { throw new Error('la acción escribió al disco'); };
  try {
    for (const action of ['remove', 'restore', 'dismiss-suggested']) RE().applyDraft({ doc: sinModo, action, rule: 'pagos' });
  } finally {
    fs.mkdtempSync = mkdtemp;
    fs.writeFileSync = writeFile;
  }
  // una sección con sólo comentarios: el primer guardado escribe las de fábrica y conserva las notas
  const conNota = RE().applyDraft({ doc: goodTeam({ work_rules: { __nota: 'las reglas las decide el equipo de plataforma' } }), action: 'save', rule: regla() });
  assert.equal(conNota.work_rules.__nota, 'las reglas las decide el equipo de plataforma');
  assert.deepEqual(ids(leer(conNota).applied), [...WR.FACTORY_IDS, 'mia'].sort());
});
