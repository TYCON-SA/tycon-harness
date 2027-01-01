'use strict';

/**
 * team-repos.test.js — los dos lectores de la configuración de una organización:
 * scripts/lib/team-repos.js (`team-repos.json`, en el perfil del equipo: dónde vive cada repo del arnés) y
 * scripts/lib/operations-config.js (`operations.json`, en el repo de operaciones: responsables, revisores y
 * quién es quién — `people`, con la huella del correo informado y nunca el correo en claro). `team-repos.json`
 * trae además `merge_suites`: dónde corren las suites completas al mergear cada repo. El lector
 * dice además qué trabajo declarado pasa el tope obligatorio y qué pasa con un repo sin pipeline.
 *
 * Lo que no se puede perder: un archivo válido da sus datos; uno con problemas no da datos a medias y cada problema
 * trae la ruta de su clave (la página de configuración marca cada campo con ella); «no pude leer» no es «no hay repo»;
 * y la lista de responsables no entra en el archivo que llega a todas las máquinas. Sin red ni repos: sólo textos.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const TEAM = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'));
const OPS = require(path.join(ROOT, 'scripts', 'lib', 'operations-config.js'));

const azure = (repo, project = 'Main Project') => ({ platform: 'azure', org: 'acme', project, repo });
const github = (repo) => ({ platform: 'github', org: 'acme', repo });
const goodTeam = () => ({
  __doc: 'un comentario',
  version: 1,
  public: github('harness'),
  profile: azure('team-profile'),
  operations: azure('team-operations'),
  maintainers: azure('maintainers'),
  harness_copies: [azure('old-harness'), azure('maintainers')],
});
const paths = (r) => r.problems.map((p) => p.path).sort();

test('TeamRepos_Valid_GivesItsData', () => {
  const r = TEAM.parse(JSON.stringify(goodTeam()));
  assert.deepStrictEqual(r.problems, []);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.data.operations.repo, 'team-operations');
  // y una organización sólo en GitHub, sin mantenimiento ni copias
  const gh = { version: 1, public: github('harness'), profile: github('team-profile'), operations: github('team-operations') };
  assert.strictEqual(TEAM.parse(JSON.stringify(gh)).ok, true);
});

test('TeamRepos_Problems_CarryTheKeyPath_AndNoPartialData', () => {
  const doc = goodTeam();
  delete doc.profile;
  doc.version = 2;
  doc.public.project = 'nope';
  doc.operations = { platform: 'bitbucket', org: 'acme', repo: 'x' };
  doc.harness_copies[1].repo = '';
  doc.maintainers.org = 'a/b';
  doc.extra = true;
  const r = TEAM.parse(JSON.stringify(doc));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.data, null, 'con un problema no hay datos a medias');
  assert.deepStrictEqual(paths(r), ['extra', 'harness_copies.1.repo', 'maintainers.org', 'operations.platform', 'profile', 'public.project', 'version']);
});

test('TeamRepos_AzureNamesWithAccents_AreValid_GitHubOnesAreNot', () => {
  const doc = goodTeam();
  doc.operations = azure('operaciones', 'Arnés del equipo');
  assert.strictEqual(TEAM.parse(JSON.stringify(doc)).ok, true, 'Azure acepta tildes y eñes');
  assert.strictEqual(TEAM.url(doc.operations), 'https://dev.azure.com/acme/Arn%C3%A9s%20del%20equipo/_git/operaciones');
  doc.public = github('arnés');
  assert.deepStrictEqual(paths(TEAM.parse(JSON.stringify(doc))), ['public.repo'], 'GitHub, sólo ASCII');
});

test('TeamRepos_Owners_AreRejectedHere — la lista de responsables no llega a todas las máquinas', () => {
  const r = TEAM.parse(JSON.stringify({ ...goodTeam(), owners: ['someone'] }));
  assert.deepStrictEqual(paths(r), ['owners']);
  assert.match(r.problems[0].message, /operations\.json/);
});

test('TeamRepos_BrokenText_IsAProblemOfTheWholeFile', () => {
  for (const text of ['{', '[]', 'null', '"x"']) {
    const r = TEAM.parse(text);
    assert.strictEqual(r.ok, false, text);
    assert.deepStrictEqual(paths(r), [''], text);
  }
});

test('TeamRepos_Load_CouldNotReadIsNotNoRepo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-repos-'));
  try {
    const missing = TEAM.load(path.join(dir, 'team-repos.json'));
    assert.strictEqual(missing.ok, false);
    assert.strictEqual(missing.couldNotRead, true);
    const file = path.join(dir, 'team-repos.json');
    fs.writeFileSync(file, JSON.stringify(goodTeam()));
    const read = TEAM.load(file);
    assert.strictEqual(read.ok, true);
    assert.strictEqual(read.couldNotRead, false);
    // a mano: 0 válido, 1 con problemas, 2 no pude leer
    const cli = (f) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lib', 'team-repos.js'), f], { encoding: 'utf8' }).status;
    assert.strictEqual(cli(file), 0);
    fs.writeFileSync(file, '{"version":1}');
    assert.strictEqual(cli(file), 1);
    assert.strictEqual(cli(path.join(dir, 'no-such.json')), 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('TeamRepos_Url_AndPrivateRepoRef', () => {
  const d = goodTeam();
  assert.strictEqual(TEAM.url(d.profile), 'https://dev.azure.com/acme/Main%20Project/_git/team-profile');
  assert.strictEqual(TEAM.url(d.public), 'https://github.com/acme/harness');
  assert.strictEqual(TEAM.privateRepoRef(d), 'Main Project/_git/maintainers');
  delete d.maintainers;
  assert.strictEqual(TEAM.privateRepoRef(d), null);
});

test('TeamRepos_HarnessCopies_MeasuresOnlyMaintainers (DEF-8.30-copias-del-arnes-en-team-repos)', () => {
  // Las métricas de la noche saben qué repos son copias del arnés por lo que dice este archivo: de las copias se mide
  // sólo la de mantenimiento, comparada sin mayúsculas y con su organización; las demás se saltean.
  const d = goodTeam();
  d.harness_copies = [azure('Old-Harness'), { ...azure('MAINTAINERS'), org: 'ACME' }, azure('maintainers', 'Other Project'), github('mirror')];
  assert.deepStrictEqual(TEAM.harnessCopies(d, 'azure'), [
    { id: 'Main Project/Old-Harness', measured: false },
    { id: 'Main Project/MAINTAINERS', measured: true },
    { id: 'Other Project/maintainers', measured: false },
  ]);
  assert.deepStrictEqual(TEAM.harnessCopies(d, 'github'), [{ id: 'acme/mirror', measured: false }], 'GitHub: <org>/<repo>, sólo las de esa plataforma');
  // sin mantenimiento declarado, ninguna se mide; sin copias, la lista está vacía
  delete d.maintainers;
  assert.ok(TEAM.harnessCopies(d, 'azure').every((c) => !c.measured));
  delete d.harness_copies;
  assert.deepStrictEqual(TEAM.harnessCopies(d, 'azure'), []);
  assert.deepStrictEqual(TEAM.harnessCopies(null, 'azure'), []);
  // a mano (lo que corren los pipelines): la lista por la salida; con problemas, nada en la salida y el motivo aparte
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-repos-copies-'));
  try {
    const file = path.join(dir, 'team-repos.json');
    fs.writeFileSync(file, JSON.stringify(goodTeam()));
    const cli = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lib', 'team-repos.js'), ...a], { encoding: 'utf8' });
    let r = cli(file, '--harness-copies', 'azure');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout, 'skip\tMain Project/old-harness\nmeasure\tMain Project/maintainers\n');
    r = cli('--harness-copies', 'github', file);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout, '', 'ninguna copia en GitHub');
    fs.writeFileSync(file, JSON.stringify({ ...goodTeam(), harness_copies: [azure('')] }));
    r = cli(file, '--harness-copies', 'azure');
    assert.strictEqual(r.status, 1);
    assert.strictEqual(r.stdout, '', 'con un problema no hay lista a medias');
    assert.match(r.stderr, /harness_copies\.0\.repo/);
    assert.strictEqual(cli(path.join(dir, 'no-such.json'), '--harness-copies', 'azure').status, 2, '«no pude leer» no es «no hay copias»');
    assert.strictEqual(cli(file, '--harness-copies', 'bitbucket').status, 2, 'una plataforma desconocida es un error de uso');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('OperationsConfig_Valid_AndOwnerFor', () => {
  const doc = { version: 1, owners: { default: 'lead@acme.example', by_project: { 'Project A': 'a@acme.example' } }, reviewers: { dependencies: ['r@acme.example'], watcher: [] } };
  const r = OPS.parse(JSON.stringify(doc));
  assert.deepStrictEqual(r.problems, []);
  assert.strictEqual(OPS.ownerFor(r.data, 'Project A'), 'a@acme.example');
  assert.strictEqual(OPS.ownerFor(r.data, 'Project B'), 'lead@acme.example', 'sin uno propio, el de respaldo');
  assert.strictEqual(OPS.parse(JSON.stringify({ version: 1, owners: { default: 'octocat' } })).ok, true, 'un usuario de GitHub también es una identidad');
});

test('OperationsConfig_Problems_CarryTheKeyPath', () => {
  const r = OPS.parse(JSON.stringify({ version: 1, owners: { by_project: { P: 'with space' } }, reviewers: { watcher: 'x', other: [] }, extra: 1 }));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.data, null);
  assert.deepStrictEqual(paths(r), ['extra', 'owners.by_project.P', 'owners.default', 'reviewers.other', 'reviewers.watcher']);
  assert.deepStrictEqual(paths(OPS.parse('{')), ['']);
  assert.strictEqual(OPS.load(path.join(os.tmpdir(), 'no-such-operations.json')).couldNotRead, true);
});

// ── quién es quién. `people` ata cada máquina a una persona (la confirma un mantenedor) y corrige dónde
// trabaja cada una. Guarda la huella del correo que informa la máquina, nunca el correo en claro.
const HUELLA = (correo) => require('crypto').createHash('sha256').update(String(correo).trim().toLowerCase()).digest('hex');
const opsWith = (people) => ({ version: 1, owners: { default: 'lead@acme.example' }, ...(people === undefined ? {} : { people }) });
// la ruta de un problema bajo people.projects lleva el correo adentro; se arma pegando el correo de ejemplo, así el texto
// de la prueba no trae «<correo>.remove», que el freno del remoto público lee como un dominio real
const enProyectos = (correo, resto) => ['people', 'projects', correo, resto].join('.');
const goodPeople = () => ({
  __doc: 'un comentario',
  machines: {
    'maq-uno-1a2b3c4d': { person: 'dev.uno@acme.example', reported_sha256: HUELLA('Dev.Uno@Acme.example'), confirmed_by: 'lead@acme.example', confirmed_on: '2026-10-15' },
    'maq-dos.local_2': { person: 'dev.dos@acme.example', reported_sha256: null, confirmed_by: 'lead@acme.example', confirmed_on: '2026-02-28' },
  },
  projects: {
    'dev.uno@acme.example': { add: ['Gama'], remove: ['Beta'] },
    'dev.dos@acme.example': { add: [] },
  },
});

test('T5 OperationsConfig_People_FormaAceptada (2.28, AC 5 y 21)', () => {
  const full = OPS.parse(JSON.stringify(opsWith(goodPeople())));
  assert.deepStrictEqual(full.problems, [], 'people completo: con huella de 64 hexadecimales y con huella null');
  assert.strictEqual(full.ok, true);
  assert.strictEqual(full.data.people.machines['maq-dos.local_2'].reported_sha256, null);
  for (const people of [{}, { machines: {} }, { projects: {} }]) {
    assert.deepStrictEqual(OPS.parse(JSON.stringify(opsWith(people))).problems, [], `people ${JSON.stringify(people)}: las dos partes son opcionales`);
  }
  assert.strictEqual(OPS.parse(JSON.stringify(opsWith(undefined))).ok, true, 'un operations.json sin people sigue validando');
  assert.ok(OPS.KEYS.includes('people'), 'people es una clave conocida de la raíz');
});

test('T6 OperationsConfig_People_ProblemasConRuta (2.28, AC 6)', () => {
  const p = goodPeople();
  const m = p.machines['maq-uno-1a2b3c4d'];
  p.machines['maq-a'] = { ...m, person: 'sin-arroba' };                         // un correo sin forma de correo
  p.machines['Maq A'] = { ...m };                                                // una máquina con mayúsculas y espacios
  p.machines['maq-b'] = { ...m, confirmed_on: '15/10/2026' };                    // una fecha que no es AAAA-MM-DD
  p.machines['maq-c'] = { ...m, foo: 1 };                                        // una clave desconocida
  p.projects['dev.uno@acme.example'] = { add: ['Gama', 'Beta'], remove: ['Beta'] }; // el mismo producto en add y remove
  p.machines['maq-d'] = { ...m, reported_sha256: 'dev.uno@acme.example' };      // el correo en claro en vez de la huella
  const r = OPS.parse(JSON.stringify(opsWith(p)));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.data, null, 'con un problema no hay datos a medias');
  assert.deepStrictEqual(paths(r), [
    'people.machines.Maq A',
    'people.machines.maq-a.person',
    'people.machines.maq-b.confirmed_on',
    'people.machines.maq-c.foo',
    'people.machines.maq-d.reported_sha256',
    enProyectos('dev.uno@acme.example', 'remove.0'),
  ].sort(), 'seis problemas, cada uno con su ruta');
  const sha = r.problems.find((x) => x.path === 'people.machines.maq-d.reported_sha256');
  assert.ok(!sha.message.includes('dev.uno@acme.example'), 'el mensaje no repite el correo en claro');

  // y los demás bordes: una fecha con forma pero que no existe, una huella en mayúsculas, lo que falta, lo que no es objeto
  const q = goodPeople();
  q.extra = true;
  q.machines['maq-e'] = { ...m, confirmed_on: '2026-02-30', reported_sha256: m.reported_sha256.toUpperCase() };
  q.machines['maq-f'] = { person: 'dev.uno@acme.example' };
  q.machines['maq-g'] = 'dev.uno@acme.example';
  q.projects['no-es-correo'] = { add: ['Gama'] };
  q.projects['dev.dos@acme.example'] = { add: 'Gama', remove: [''], otra: [] };
  assert.deepStrictEqual(paths(OPS.parse(JSON.stringify(opsWith(q)))), [
    'people.extra',
    'people.machines.maq-e.confirmed_on',
    'people.machines.maq-e.reported_sha256',
    'people.machines.maq-f.confirmed_by',
    'people.machines.maq-f.confirmed_on',
    'people.machines.maq-f.reported_sha256',
    'people.machines.maq-g',
    enProyectos('dev.dos@acme.example', 'add'),
    enProyectos('dev.dos@acme.example', 'otra'),
    enProyectos('dev.dos@acme.example', 'remove.0'),
    'people.projects.no-es-correo',
  ].sort());
  // dos claves de projects que son el mismo correo con otras mayúsculas o espacios: una se perdería en silencio
  // 🔴 Si validara, `dondeTrabaja` aplicaría una sola de las dos correcciones.
  const r2 = goodPeople();
  r2.projects['Dev.Uno@Acme.Example'] = { remove: ['Beta'] };
  assert.deepStrictEqual(paths(OPS.parse(JSON.stringify(opsWith(r2)))), ['people.projects.Dev.Uno@Acme.Example']);
  assert.deepStrictEqual(paths(OPS.parse(JSON.stringify(opsWith([])))), ['people']);
  assert.deepStrictEqual(paths(OPS.parse(JSON.stringify(opsWith({ machines: [], projects: 'x' })))), ['people.machines', 'people.projects']);
});

test('T21 EjemplosPublicos_TraenPeopleInventado_YValidan (2.28, AC 20)', () => {
  const dir = path.join(ROOT, 'pipelines', 'operations');
  for (const rel of ['examples/operations.json', 'examples/github/operations.json']) {
    const r = OPS.load(path.join(dir, rel));
    assert.deepStrictEqual(r.problems, [], `${rel} valida`);
    const people = r.data.people;
    assert.ok(people && Object.keys(people.machines || {}).length, `${rel} trae people.machines`);
    assert.ok(people.projects && Object.keys(people.projects).length, `${rel} trae people.projects`);
    const text = JSON.stringify(people);
    const correos = text.match(/[^\s"@]+@[^\s"@]+/g) || [];
    assert.ok(correos.length, `${rel}: hay correos de ejemplo`);
    for (const c of correos) assert.match(c, /@acme\.example$/, `${rel}: «${c}» es inventado (acme.example)`);
    const huellas = Object.values(people.machines).map((e) => e.reported_sha256).filter((h) => h !== null);
    assert.ok(huellas.length, `${rel}: trae una huella de ejemplo`);
    for (const h of huellas) {
      assert.match(h, /^[0-9a-f]{64}$/);
      assert.ok(correos.some((c) => HUELLA(c) === h), `${rel}: la huella es la de un correo inventado del ejemplo, normalizado`);
    }
  }
  for (const rel of ['README.md', 'github/README.md']) {
    const text = fs.readFileSync(path.join(dir, rel), 'utf8');
    assert.match(text, /`people`/, `${rel} describe la clave people`);
    assert.match(text, /reported_sha256/, `${rel} dice que se guarda la huella`);
    assert.match(text, /createHash\('sha256'\)/, `${rel} da el comando de la huella`);
  }
});

test('T23 OperationsConfig_FormaMaquina_IgualQueUploadRuns (2.28, AC 5)', () => {
  const forma = (rel) => {
    const m = /^const FORMA_MAQUINA = (\/.+\/[a-z]*);/m.exec(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    assert.ok(m, `${rel} declara FORMA_MAQUINA`);
    return m[1];
  };
  assert.strictEqual(forma('scripts/lib/operations-config.js'), forma('scripts/metrics/upload-runs.js'), 'la copia del lector es igual a la de la subida');
  assert.strictEqual(String(OPS.FORMA_MAQUINA), forma('scripts/lib/operations-config.js'), 'y es la que exporta el lector');
  // el lector viaja solo: no carga nada fuera de fs (tampoco people.js ni upload-runs.js)
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'operations-config.js'), 'utf8');
  const requires = [...src.matchAll(/require\(\s*['"`]([^'"`]+)['"`]\s*\)/g)].map((x) => x[1]);
  assert.deepStrictEqual(requires, ['fs']);
  assert.doesNotMatch(src, /require\(\s*[^'"`\s]/, 'ningún require con una ruta armada');
});

// La clave `site` (mantenedores, buzón y refresco del sitio de la organización)
const goodSite = () => ({
  maintainers: ['lead@acme.example', 'Second@Acme.Example'],
  mailbox: { provider: 'azure-blob', account: 'acmeruns', container: 'runs', threads: false },
  refresh_minutes: 15,
});
const opsWithSite = (site) => ({ version: 1, owners: { default: 'lead@acme.example' }, ...(site === undefined ? {} : { site }) });

test('2.23-T3 OperationsConfig_SiteValido', () => {
  for (const site of [goodSite(), {}, undefined]) {
    const r = OPS.parse(JSON.stringify(opsWithSite(site)));
    assert.deepStrictEqual(r.problems, [], JSON.stringify(site));
    assert.strictEqual(r.ok, true);
  }
  assert.deepStrictEqual(OPS.parse(JSON.stringify(opsWithSite(goodSite()))).data.site, goodSite(), 'los datos salen tal cual');
  assert.ok(OPS.KEYS.includes('site'));
});

test('2.23-T4 OperationsConfig_SiteConSecretoEsProblema', () => {
  const casos = [
    [{ mailbox: { ...goodSite().mailbox, sas: 'sv=x' } }, ['site.mailbox.sas']],
    [{ token: 'x' }, ['site.token']],
    [{ oidc: { secret: 'x' } }, ['site.oidc', 'site.oidc.secret']],
    [{ maintainers: ['sin-arroba'] }, ['site.maintainers.0']],
    [{ maintainers: ['a@acme.example', 'con espacio@acme.example'] }, ['site.maintainers.1']],
    [{ maintainers: 'a@acme.example' }, ['site.maintainers']],
    [{ refresh_minutes: 1 }, ['site.refresh_minutes']],
    [{ refresh_minutes: 500 }, ['site.refresh_minutes']],
    [{ refresh_minutes: 7.5 }, ['site.refresh_minutes']],
    // la cuenta y el contenedor arman el host al que va la credencial: sólo la forma de Azure Storage (revisión de seguridad)
    [{ mailbox: { provider: 'azure-blob', account: 'host.malo/x?', container: 'runs' } }, ['site.mailbox.account']],
    [{ mailbox: { provider: 'azure-blob', account: 'acmeruns', container: '../x' } }, ['site.mailbox.container']],
    [{ mailbox: { provider: 'azure-blob', account: 'AB', container: 'r' } }, ['site.mailbox.account', 'site.mailbox.container']],
    [{ mailbox: { provider: 's3', account: 'acmeruns', container: 'runs' } }, ['site.mailbox.provider']],
    [{ mailbox: { provider: 'azure-blob' } }, ['site.mailbox.account', 'site.mailbox.container']],
    [{ mailbox: { ...goodSite().mailbox, threads: 'si' } }, ['site.mailbox.threads']],
    [{ mailbox: { ...goodSite().mailbox, password: 'x', SharedKey: 'y' } }, ['site.mailbox.SharedKey', 'site.mailbox.password']],
    // `site.url` existe, pero sólo https y sin usuario ni clave (T17 lo prueba entero)
    [{ url: 'http://x.example' }, ['site.url']],
    ['no', ['site']],
  ];
  for (const [site, esperado] of casos) {
    const r = OPS.parse(JSON.stringify(opsWithSite(site)));
    assert.strictEqual(r.ok, false, JSON.stringify(site));
    assert.strictEqual(r.data, null);
    assert.deepStrictEqual(paths(r), esperado, JSON.stringify(site));
  }
  // la clave con forma de secreto se nombra como secreto, no sólo como desconocida
  const sas = OPS.parse(JSON.stringify(opsWithSite({ mailbox: { ...goodSite().mailbox, sas: 'x' } })));
  assert.match(sas.problems[0].message, /secreto/);
  // un comentario `__` con la palabra no es una clave de secreto
  assert.strictEqual(OPS.parse(JSON.stringify(opsWithSite({ __token_doc: 'se explica acá', ...goodSite() }))).ok, true);
});

// ── el canal del aviso (`notify`) y la dirección del sitio (`site.url`) ─────────────────────────────────────────────
const opsWithExtra = (extra) => ({ version: 1, owners: { default: 'lead@acme.example' }, ...extra });

test('T16 OperationsConfig_NotifyYSiteUrl @story-2.30 @ac-14', () => {
  for (const channel of ['telegram', 'slack', 'teams']) {
    const r = OPS.parse(JSON.stringify(opsWithExtra({ notify: { channel } })));
    assert.deepStrictEqual(r.problems, [], channel);
    assert.strictEqual(r.data.notify.channel, channel);
  }
  const conUrl = OPS.parse(JSON.stringify(opsWithExtra({ site: { ...goodSite(), url: 'https://sitio.acme.example' } })));
  assert.deepStrictEqual(conUrl.problems, []);
  assert.strictEqual(conUrl.data.site.url, 'https://sitio.acme.example');
  // un comentario `__` dentro de notify no es problema
  assert.strictEqual(OPS.parse(JSON.stringify(opsWithExtra({ notify: { channel: 'slack', __doc: 'el webhook va en secretos' } }))).ok, true);
  assert.ok(OPS.KEYS.includes('notify'), 'la clave nace con su lector');
  assert.ok(OPS.SITE_KEYS.includes('url'));
  assert.deepStrictEqual(OPS.NOTIFY_CHANNELS, ['telegram', 'slack', 'teams', 'mail']);
  // el correo de la noche: el remitente y los destinatarios, direcciones de la organización (no credenciales)
  const correo = OPS.parse(JSON.stringify(opsWithExtra({ notify: { channel: 'mail', mail_from: 'avisos@acme.example', mail_to: 'lead@acme.example, dev@acme.example' } })));
  assert.deepStrictEqual(correo.problems, []);
  assert.deepStrictEqual(OPS.parse(JSON.stringify(opsWithExtra({ notify: { mail_to: 'lead@acme.example' } }))).problems, [], 'sin canal viejo: los canales los elige el perfil');
  assert.deepStrictEqual(OPS.parse(JSON.stringify(opsWithExtra({ notify: { channel: 'mail', mail_to: 'no-es-correo' } }))).problems.map((p) => p.path), ['notify.mail_to']);
  assert.deepStrictEqual(OPS.parse(JSON.stringify(opsWithExtra({ notify: { channel: 'mail', mail_to: '' } }))).problems.map((p) => p.path), ['notify.mail_to']);
});

test('T17 OperationsConfig_NotifySinSecretos @story-2.30 @ac-14', () => {
  const casos = [
    [{ notify: { channel: 'slack', webhook_url: 'https://hooks.example/x' } }, ['notify.webhook_url']],
    [{ notify: { channel: 'telegram', token: 'x' } }, ['notify.token']],
    [{ notify: { channel: 'telegram', chat_id: '123' } }, ['notify.chat_id']],
    [{ notify: { channel: 'email' } }, ['notify.channel']],
    [{ notify: {} }, ['notify.channel']],
    [{ notify: { channel: 'slack', otra: 1 } }, ['notify.otra']],
    [{ notify: 'telegram' }, ['notify']],
    [{ site: { url: 'http://sitio.acme.example' } }, ['site.url']],
    [{ site: { url: 'https://u:p@sitio.acme.example' } }, ['site.url']],
    [{ site: { url: 'https://u@sitio.acme.example' } }, ['site.url']],
    [{ site: { url: 'no es una dirección' } }, ['site.url']],
    [{ site: { url: 42 } }, ['site.url']],
  ];
  for (const [extra, esperado] of casos) {
    const r = OPS.parse(JSON.stringify(opsWithExtra(extra)));
    assert.strictEqual(r.ok, false, JSON.stringify(extra));
    assert.deepStrictEqual(paths(r), esperado, JSON.stringify(extra));
  }
  // el destino se nombra como secreto, no sólo como clave desconocida
  const wh = OPS.parse(JSON.stringify(opsWithExtra({ notify: { channel: 'slack', webhook_url: 'https://hooks.example/x' } })));
  assert.match(wh.problems[0].message, /secreto/);
  assert.doesNotMatch(JSON.stringify(wh.problems), /hooks\.example/, 'el problema no repite el valor');
});

// ── dónde corren las suites completas al mergear (`merge_suites`) ─────────────────────────────────────────
const withSuites = (merge_suites) => Object.assign(goodTeam(), { merge_suites });

test('T17 TeamRepos_MergeSuites_ValidAbsentAndProblemsWithPath @story-7.28 @ac-11', () => {
  const full = {
    __doc: 'un comentario',
    default: 'automatico',
    repos: [
      { repo: azure('Backend', 'Ventas'), rule: 'confiar-en-el-servidor', full_tests_pipeline: 94 },
      { repo: azure('Front', 'Ventas'), full_tests_pipeline: 'Ventas Front' },
      { repo: github('widgets'), rule: 'siempre-en-la-maquina' },
      { repo: github('harness'), full_tests_pipeline: 'ci-completo' },
    ],
  };
  const ok = TEAM.parse(JSON.stringify(withSuites(full)));
  assert.deepStrictEqual(ok.problems, []);
  assert.strictEqual(ok.data.merge_suites.repos[0].full_tests_pipeline, 94);
  assert.deepStrictEqual(TEAM.MERGE_RULES, ['automatico', 'siempre-en-la-maquina', 'confiar-en-el-servidor']);
  // vacío y sin la clave: válidos
  assert.strictEqual(TEAM.parse(JSON.stringify(withSuites({}))).ok, true);
  assert.strictEqual(TEAM.parse(JSON.stringify(goodTeam())).ok, true);

  const casos = [
    ['no', ['merge_suites']],
    [{ default: 'auto' }, ['merge_suites.default']],
    [{ repos: 'x' }, ['merge_suites.repos']],
    [{ otra: 1 }, ['merge_suites.otra']],
    [{ repos: ['x'] }, ['merge_suites.repos.0']],
    [{ repos: [{ repo: github('a'), rule: 'automatico', extra: 1 }] }, ['merge_suites.repos.0.extra']],
    [{ repos: [{ repo: github('a') }] }, ['merge_suites.repos.0']],
    [{ repos: [{ repo: { platform: 'github', org: 'acme' }, rule: 'automatico' }] }, ['merge_suites.repos.0.repo.repo']],
    [{ repos: [{ repo: github('a'), rule: 'nunca' }] }, ['merge_suites.repos.0.rule']],
    [{ repos: [{ repo: github('a'), full_tests_pipeline: '' }] }, ['merge_suites.repos.0.full_tests_pipeline']],
    [{ repos: [{ repo: github('a'), full_tests_pipeline: true }] }, ['merge_suites.repos.0.full_tests_pipeline']],
    [{ repos: [{ repo: github('a'), full_tests_pipeline: 7 }] }, ['merge_suites.repos.0.full_tests_pipeline']],
    [{ repos: [{ repo: azure('a'), full_tests_pipeline: 0 }] }, ['merge_suites.repos.0.full_tests_pipeline']],
    [{ repos: [{ repo: azure('a'), full_tests_pipeline: 1.5 }] }, ['merge_suites.repos.0.full_tests_pipeline']],
    // 🔴 En Azure un texto de dígitos es un id, y «0» (o «00») no es ninguno
    [{ repos: [{ repo: azure('a'), full_tests_pipeline: '0' }] }, ['merge_suites.repos.0.full_tests_pipeline']],
    [{ repos: [{ repo: azure('a'), full_tests_pipeline: '00' }] }, ['merge_suites.repos.0.full_tests_pipeline']],
    [{ repos: [{ repo: github('Widgets'), rule: 'automatico' }, { repo: github('widgets'), full_tests_pipeline: 'x' }] }, ['merge_suites.repos.1.repo']],
  ];
  for (const [value, esperado] of casos) {
    const r = TEAM.parse(JSON.stringify(withSuites(value)));
    assert.strictEqual(r.ok, false, JSON.stringify(value));
    assert.strictEqual(r.data, null, 'con un problema no hay datos a medias');
    assert.deepStrictEqual(paths(r), esperado, JSON.stringify(value));
  }
});

test('T18 TeamRepos_MergeSuitesFor_DeclaredEntryDefaultAndMatch @story-7.28 @ac-6 @ac-11', () => {
  const data = withSuites({
    default: 'confiar-en-el-servidor',
    repos: [
      { repo: azure('Backend', 'Ventas Norte'), rule: 'siempre-en-la-maquina', full_tests_pipeline: '94' },
      { repo: github('widgets'), full_tests_pipeline: 'ci-completo' },
    ],
  });
  const azureId = { platform: 'azure', org: 'ACME', project: 'ventas%20norte', repo: 'backend' };
  assert.deepStrictEqual(TEAM.mergeSuitesFor(data, azureId), { declared: true, rule: 'siempre-en-la-maquina', ruleFrom: 'repo', pipeline: '94' });
  assert.deepStrictEqual(TEAM.mergeSuitesFor(data, { platform: 'github', org: 'Acme', repo: 'WIDGETS' }),
    { declared: true, rule: 'confiar-en-el-servidor', ruleFrom: 'organization', pipeline: 'ci-completo' });
  // un repo sin entrada usa el default; la misma ruta en otra plataforma no es la entrada
  assert.deepStrictEqual(TEAM.mergeSuitesFor(data, { platform: 'github', org: 'acme', repo: 'otro' }),
    { declared: true, rule: 'confiar-en-el-servidor', ruleFrom: 'organization', pipeline: null });
  assert.deepStrictEqual(TEAM.mergeSuitesFor(data, { platform: 'azure', org: 'acme', project: 'x', repo: 'widgets' }).pipeline, null);
  // `{}` declara (sin regla: automático); sin la clave, no declara
  assert.deepStrictEqual(TEAM.mergeSuitesFor(withSuites({}), azureId), { declared: true, rule: 'automatico', ruleFrom: 'default', pipeline: null });
  assert.deepStrictEqual(TEAM.mergeSuitesFor(goodTeam(), azureId), { declared: false, rule: null, ruleFrom: null, pipeline: null });
});

// ── la clave `models` (los modelos de cada trabajo del pipeline) ───────────────────────────────────────
const withModels = (models, base = goodTeam()) => Object.assign(base, { models });
const githubTeam = () => ({ version: 1, public: github('harness'), profile: github('harness-profile'), operations: github('harness-ops') });

test('T20 TeamRepos_Models_ValidoAusenteYProblemasDeSeccion @story-7.29 @ac-3', () => {
  const full = {
    mandatory_ceiling: true, ceiling: 'opus', reviewers: 'sonnet', reviewer: { 'mi-revisor-2': 'haiku', __nota: 'x' },
    reviewers_reloop: 'sonnet', adversarial: { model: 'sonnet', heavy: 'opus', fable_question: 'never' },
    helpers: 'haiku', session: { low: 'haiku', normal: 'sonnet', heavy: 'opus' }, __doc: 'comentario',
  };
  // válido con el perfil en Azure y en GitHub: los datos traen `models`
  for (const base of [goodTeam(), githubTeam()]) {
    const r = TEAM.parse(JSON.stringify(withModels(full, base)));
    assert.equal(r.ok, true, JSON.stringify(r.problems));
    assert.deepStrictEqual(r.data.models, full);
    assert.equal(r.sectionProblems, undefined, 'sin problemas de sección no hay sectionProblems');
  }
  // sin `models`: la versión no cambia
  const sin = TEAM.parse(JSON.stringify(goodTeam()));
  assert.equal(sin.ok, true);
  assert.equal('models' in sin.data, false);
  assert.equal(TEAM.VERSION, 1);
  // cada problema, con su ruta, aparte: ok y data como sin models, y data sin models
  const casos = [
    [[], 'models'],
    [{ ceiling: 'sonnet' }, 'models.ceiling'],
    [{ mandatory_ceiling: true }, 'models.mandatory_ceiling'],
    [{ mandatory_ceiling: 'si', ceiling: 'sonnet' }, 'models.mandatory_ceiling'],
    [{ reviewers: 'Opus' }, 'models.reviewers'],
    [{ reviewers: 'claude-opus-5' }, 'models.reviewers'],
    [{ reviewer: { 'mi-revisor': 'gpt' } }, 'models.reviewer.mi-revisor'],
    [{ reviewer: { 'Mi Revisor': 'opus' } }, 'models.reviewer.Mi Revisor'],
    [{ reviewer: [] }, 'models.reviewer'],
    [{ session: { heavy: 'xl' } }, 'models.session.heavy'],
    [{ session: { enorme: 'opus' } }, 'models.session.enorme'],
    [{ adversarial: { otro: 'opus' } }, 'models.adversarial.otro'],
    [{ budget: 3 }, 'models.budget'],
  ];
  for (const [models, ruta] of casos) {
    const r = TEAM.parse(JSON.stringify(withModels(models)));
    assert.equal(r.ok, true, `${ruta}: un problema de models no invalida el archivo`);
    assert.ok(r.data && !('models' in r.data), `${ruta}: data sin models`);
    assert.deepStrictEqual(r.problems, []);
    assert.ok(r.sectionProblems && r.sectionProblems.models.some((p) => p.path === ruta), `${ruta}: ${JSON.stringify(r.sectionProblems)}`);
  }
  // la pregunta de Fable ya no hace nada: un perfil viejo que la tiene, con cualquier valor, sigue validando entero (el
  // aviso lo da el pipeline al leerla)
  for (const v of ['ask', 'never', 'quizas']) {
    const r = TEAM.parse(JSON.stringify(withModels({ adversarial: { heavy: 'opus', fable_question: v } })));
    assert.equal(r.ok, true, v);
    assert.equal(r.sectionProblems, undefined, `${v}: nunca un problema`);
    assert.deepStrictEqual(r.data.models.adversarial, { heavy: 'opus', fable_question: v }, `${v}: se conserva tal cual`);
  }
  // un problema fuera de models sigue dejando data: null, y el de models igual sale aparte
  const doble = withModels({ reviewers: 'xl' });
  delete doble.operations.project;
  const rd = TEAM.parse(JSON.stringify(doble));
  assert.equal(rd.ok, false);
  assert.equal(rd.data, null);
  assert.deepStrictEqual(paths(rd), ['operations.project']);
  assert.ok(rd.sectionProblems.models.some((p) => p.path === 'models.reviewers'));
  // la capa se apila: validateTeamRepos con un problema sólo en models da ok
  const { validateTeamRepos } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'team.js'));
  assert.deepStrictEqual(validateTeamRepos(JSON.stringify(withModels({ reviewers: 'Opus' })), { readerTree: ROOT }), { ok: true });
});

test('T21 TeamRepos_NombresDeModelos_IgualesAModelsJs @story-7.29 @ac-3', () => {
  const { resolveSkillsDirs } = require(path.join(ROOT, 'scripts', 'lib', 'skills-dir.js'));
  const MODELS = require(path.join(resolveSkillsDirs().skills, 'tycon-pipeline', 'scripts', 'lib', 'models.js')).MODELS;
  assert.deepStrictEqual(TEAM.MODEL_NAMES, MODELS);
  // los niveles también son copia, en el mismo orden
  const LEVELS = require(path.join(resolveSkillsDirs().skills, 'tycon-pipeline', 'scripts', 'lib', 'models.js')).LEVELS;
  assert.deepStrictEqual(TEAM.MODEL_LEVELS, LEVELS);
});

// ── `deployments` (de qué sistema se leen los despliegues de cada producto) ─────────────────────────────
const opsWithDeployments = (deployments) => ({ version: 1, owners: { default: 'lead@acme.example' }, deployments });

test('T1 OperationsConfig_DeploymentsFormaValida (2.22, AC 1)', () => {
  const azureDoc = opsWithDeployments({ provider: 'azure', products: {
    Acme: { staging: [{ pipeline: 'Proyecto A/Acme CI', stages: ['EtapaX', 'EtapaZ'] }], production: [{ pipeline: 'Proyecto A/Acme Prod', stages: ['EtapaY'] }] },
    Beta: { production: [{ pipeline: 'B/Beta Prod', stages: ['EtapaY'] }] },
  } });
  const r = OPS.parse(JSON.stringify(azureDoc));
  assert.deepStrictEqual(r.problems, []);
  assert.ok(r.ok);
  const githubDoc = opsWithDeployments({ provider: 'github', products: {
    Acme: { staging: [{ repo: 'acme/app', environment: 'stg', workflow: 'ci.yml' }], production: [{ repo: 'acme/app', environment: 'prd' }] },
  } });
  assert.deepStrictEqual(OPS.parse(JSON.stringify(githubDoc)).problems, []);
  assert.ok(OPS.KEYS.includes('deployments'));
});

test('T2 OperationsConfig_DeploymentsProblemasEnSuRuta (2.22, AC 1)', () => {
  const r1 = OPS.parse(JSON.stringify(opsWithDeployments({ provider: 'gitlab', products: {} })));
  assert.deepStrictEqual(paths(r1), ['deployments.provider']);
  const r2 = OPS.parse(JSON.stringify(opsWithDeployments({ provider: 'azure', products: {
    Acme: { production: [{ pipeline: 'P/x', stages: [] }, { stages: ['EtapaY'] }], staging: [] },
  } })));
  assert.deepStrictEqual(paths(r2), ['deployments.products.Acme.production.0.stages', 'deployments.products.Acme.production.1.pipeline', 'deployments.products.Acme.staging']);
  assert.strictEqual(r2.data, null);
  const r3 = OPS.parse(JSON.stringify(opsWithDeployments({ provider: 'github', products: {
    Acme: { production: [{ repo: 'acme/app', environment: 'prd', workflow: 'ci.yml' }], otra: [] },
  } })));
  assert.deepStrictEqual(paths(r3), ['deployments.products.Acme.otra', 'deployments.products.Acme.production.0.workflow']);
  const r4 = OPS.parse(JSON.stringify(opsWithDeployments({ provider: 'azure', products: { Acme: { production: [{ pipeline: 'sinproyecto', stages: ['EtapaY'] }] } } })));
  assert.deepStrictEqual(paths(r4), ['deployments.products.Acme.production.0.pipeline']);
});

test('T11 7.31-Coverage_ValidaSuSeccion @story-7.31 @ac-10 — el umbral de cobertura de la organización, con su sección aparte', () => {
  // 🔴 rojo: un umbral mal escrito invalida todo el archivo, o pasa como válido.
  const ok = TEAM.parse(JSON.stringify(Object.assign(goodTeam(), { coverage: { min_touched_lines_pct: 80, __doc: 'x' } })));
  assert.equal(ok.ok, true, JSON.stringify(ok.problems));
  assert.deepStrictEqual(ok.data.coverage, { min_touched_lines_pct: 80, __doc: 'x' });
  assert.equal(ok.sectionProblems, undefined);
  const casos = [
    [{ min_touched_lines_pct: 0 }, 'coverage.min_touched_lines_pct'],
    [{ min_touched_lines_pct: 101 }, 'coverage.min_touched_lines_pct'],
    [{ min_touched_lines_pct: '80' }, 'coverage.min_touched_lines_pct'],
    [{ min_touched_lines_pct: 80.5 }, 'coverage.min_touched_lines_pct'],
    [{ min_touched_lines_pct: 80, otra: 1 }, 'coverage.otra'],
    [80, 'coverage'],
  ];
  for (const [coverage, ruta] of casos) {
    const r = TEAM.parse(JSON.stringify(Object.assign(goodTeam(), { coverage })));
    assert.equal(r.ok, true, `${ruta}: un problema de coverage no invalida el archivo`);
    assert.deepStrictEqual(r.problems, []);
    assert.ok(r.data && !('coverage' in r.data), `${ruta}: data sin coverage`);
    assert.equal(r.data.operations.repo, 'team-operations', `${ruta}: el resto sigue valiendo`);
    assert.ok(r.sectionProblems && r.sectionProblems.coverage.some((p) => p.path === ruta), `${ruta}: ${JSON.stringify(r.sectionProblems)}`);
  }
  // con otro problema de sección a la vez, cada uno en la suya
  const dos = TEAM.parse(JSON.stringify(Object.assign(goodTeam(), { coverage: { min_touched_lines_pct: 0 }, wait_notice: { minutes: 0 } })));
  assert.deepStrictEqual(Object.keys(dos.sectionProblems).sort(), ['coverage', 'wait_notice']);
});

test('T14 Review_ValidaSuSeccion @story-7.37 @ac-4 — el tope de vueltas y los prefijos de seguridad o datos, con su sección aparte', () => {
  // 🔴 rojo: un tope o un prefijo mal escrito invalida todo el archivo, o pasa como válido.
  const ok = TEAM.parse(JSON.stringify(Object.assign(goodTeam(), { review: { max_rounds: 6, blocking_prefixes: ['PAGOS', 'SIGNALR-C', 'A1-W'], _nota: 'x' } })));
  assert.equal(ok.ok, true, JSON.stringify(ok.problems));
  assert.deepStrictEqual(ok.data.review.max_rounds, 6);
  assert.equal(ok.sectionProblems, undefined);
  const casos = [
    [{ max_rounds: 0 }, 'review.max_rounds'],
    [{ max_rounds: 7 }, 'review.max_rounds'],
    [{ max_rounds: '2' }, 'review.max_rounds'],
    [{ max_rounds: 2.5 }, 'review.max_rounds'],
    [{ blocking_prefixes: 'SEC' }, 'review.blocking_prefixes'],
    [{ blocking_prefixes: ['sec'] }, 'review.blocking_prefixes.0'],
    [{ blocking_prefixes: ['SEC-'] }, 'review.blocking_prefixes.0'],
    [{ blocking_prefixes: ['1SEC'] }, 'review.blocking_prefixes.0'],
    [{ blocking_prefixes: [5] }, 'review.blocking_prefixes.0'],
    [{ blocking_prefixes: ['PAGOS', 'PAGOS'] }, 'review.blocking_prefixes.1'],
    [{ max_rounds: 2, otra: 1 }, 'review.otra'],
    [3, 'review'],
  ];
  for (const [review, ruta] of casos) {
    const r = TEAM.parse(JSON.stringify(Object.assign(goodTeam(), { review })));
    assert.equal(r.ok, true, `${ruta}: un problema de review no invalida el archivo`);
    assert.deepStrictEqual(r.problems, []);
    // cae sólo la clave mala: las demás de la sección siguen
    const clave = ruta.split('.')[1];
    assert.ok(r.data && (!r.data.review || !(clave in r.data.review)), `${ruta}: data sin esa clave`);
    if (ruta === 'review.otra') assert.deepStrictEqual(r.data.review, { max_rounds: 2 });
    assert.ok(r.sectionProblems && r.sectionProblems.review.some((p) => p.path === ruta), `${ruta}: ${JSON.stringify(r.sectionProblems)}`);
  }
});

test('T2b OperationsConfig_DeploymentsRepoConPuntosYProductoVacio (2.22, revisores)', () => {
  const r = OPS.parse(JSON.stringify(opsWithDeployments({ provider: 'github', products: {
    Acme: { production: [{ repo: '../..', environment: 'prd' }, { repo: 'acme/..', environment: 'prd' }, { repo: 'acme/.app', environment: 'prd' }] }, Vacio: {},
  } })));
  assert.deepStrictEqual(paths(r), ['deployments.products.Acme.production.0.repo', 'deployments.products.Acme.production.1.repo', 'deployments.products.Vacio']);
});

test('T12 OperationsConfig_UnderscoreComment_NotUnknown @story-7.35 @ac-7 — un «_» en un objeto de campos fijos es un comentario; en un nombre de dato, no', () => {
  // campos fijos: el lado de un producto y la raíz de deployments
  const r = OPS.parse(JSON.stringify(opsWithDeployments({ _comment: 'dónde se despliega', provider: 'github', products: {
    Acme: { _comment: 'el sitio', production: [{ repo: 'acme/app', environment: 'prd' }] },
  } })));
  assert.deepStrictEqual(paths(r), []);
  // un nombre de producto es un dato: «_x» se sigue leyendo (y un producto vacío sigue siendo un problema)
  const dato = OPS.parse(JSON.stringify(opsWithDeployments({ provider: 'github', products: { _x: {} } })));
  assert.deepStrictEqual(paths(dato), ['deployments.products._x']);
  // la clave con forma de secreto no se esconde detrás de un «_»
  const secreto = OPS.parse(JSON.stringify({ version: 1, owners: { default: 'octocat' }, notify: { channel: 'telegram', _token: 'x' } }));
  assert.deepStrictEqual(paths(secreto), ['notify._token']);
  // ni el destino del aviso: un «_webhook» o un «_chat» con texto es una credencial, no un comentario
  const destino = OPS.parse(JSON.stringify({ version: 1, owners: { default: 'octocat' }, notify: { channel: 'telegram', _webhook: 'x', _chat: 'y' } }));
  assert.deepStrictEqual(paths(destino), ['notify._chat', 'notify._webhook']);
  // un «_» con forma de secreto, o que guarda un objeto, se revisa como cualquier clave
  const tokenEnCampos = OPS.parse(JSON.stringify(opsWithDeployments({ provider: 'github', products: {
    Acme: { _token: 'x', production: [{ repo: 'acme/app', environment: 'prd' }] },
  } })));
  assert.deepStrictEqual(paths(tokenEnCampos), ['deployments.products.Acme._token']);
  const objetoEnSitio = OPS.parse(JSON.stringify({ version: 1, owners: { default: 'octocat' }, site: { _comment: { token: 'x' } } }));
  assert.ok(paths(objetoEnSitio).includes('site._comment.token'), JSON.stringify(objetoEnSitio.problems));
  // «__» sigue siendo comentario con cualquier valor...
  const viejo = OPS.parse(JSON.stringify(opsWithDeployments({ __doc: { a: 1 }, __notas_sobre_tasas: 3, provider: 'github', products: {
    Acme: { __doc: null, production: [{ repo: 'acme/app', environment: 'prd' }] },
  } })));
  assert.deepStrictEqual(paths(viejo), []);
  // (con «__» un nombre que nombra la palabra sigue siendo un comentario: lo cuida la prueba SiteConSecretoEsProblema de este archivo)
});

test('T13 TeamRepos_UnderscoreComment_NotUnknown @story-7.35 @ac-8 — un «_» en coverage, wait_notice, stack y la raíz es un comentario', () => {
  const r = TEAM.parse(JSON.stringify(Object.assign(goodTeam(), {
    _lea_esto_primero: 'x',
    coverage: { min_touched_lines_pct: 80, _comment: 'x' },
    wait_notice: { minutes: 10, _comment: 'x' },
    stack: { code_extensions: ['.ex'], _comment: 'x', rules: { _comment: 'x' } },
  })));
  assert.deepStrictEqual(r.problems, []);
  assert.strictEqual(r.ok, true);
  // un «_» con forma de secreto, o que guarda un objeto, se revisa como cualquier clave (cazador de fallas silenciosas)
  const malas = TEAM.parse(JSON.stringify(Object.assign(goodTeam(), { coverage: { min_touched_lines_pct: 80, _token: 'x', _x: { a: 1 } } })));
  // los problemas de una sección van aparte (sectionProblems): una sección mal escrita no invalida el archivo entero
  assert.deepStrictEqual(((malas.sectionProblems || {}).coverage || []).map((p) => p.path).sort(), ['coverage._token', 'coverage._x']);
  // «__» con cualquier valor sigue siendo comentario
  const viejo = TEAM.parse(JSON.stringify(Object.assign(goodTeam(), { __meta: { a: 1 }, coverage: { min_touched_lines_pct: 80, __nota: 3 } })));
  assert.deepStrictEqual(viejo.problems, []);
  assert.strictEqual(viejo.sectionProblems, undefined, JSON.stringify(viejo.sectionProblems));
});

test('T4 Modelos_PorEncimaDelTope @story-2.59 @ac-4 — el lector dice qué trabajo declarado pasa el tope, sin anular el archivo', () => {
  const conTope = { mandatory_ceiling: true, ceiling: 'opus' };
  const models = { ...conTope, reviewers: 'sonnet', reviewers_reloop: 'fable', helpers: 'haiku', adversarial: { model: 'opus', heavy: 'fable', fable_question: 'ask' },
    session: { low: 'sonnet', heavy: 'fable' }, reviewer: { 'tycon-silent-failure-hunter': 'fable', 'tycon-spec-first-checker': 'opus' } };
  assert.deepStrictEqual(TEAM.modelsAboveCeiling(models).map((p) => p.path).sort(),
    ['models.adversarial.heavy', 'models.reviewer.tycon-silent-failure-hunter', 'models.reviewers_reloop', 'models.session.heavy']);
  // el tope se nombra por su nivel
  for (const p of TEAM.modelsAboveCeiling(models)) assert.match(p.message, /^pasa el tope obligatorio \(strong\)$/, p.path);
  // un trabajo que no se declara (queda el por defecto) no se marca; sin tope, o con el tope apagado, nada
  assert.deepStrictEqual(TEAM.modelsAboveCeiling({ ...conTope }), []);
  assert.deepStrictEqual(TEAM.modelsAboveCeiling({ reviewers: 'fable' }), []);
  assert.deepStrictEqual(TEAM.modelsAboveCeiling({ mandatory_ceiling: false, ceiling: 'haiku', reviewers: 'fable' }), []);
  // lo que el lector no entiende (un modelo inventado, otra forma) lo dicen sus otros problemas, no éste
  assert.deepStrictEqual(TEAM.modelsAboveCeiling({ ...conTope, reviewers: 'gpt', session: 'opus', adversarial: { heavy: 3 } }), []);
  assert.deepStrictEqual(TEAM.modelsAboveCeiling('opus'), []);
  // no-regresión de las máquinas: el archivo con un modelo por encima del tope sigue siendo válido y se lee entero
  const doc = Object.assign(goodTeam(), { models: { ...conTope, adversarial: { heavy: 'fable' } } });
  const r = TEAM.parse(JSON.stringify(doc));
  assert.deepStrictEqual([r.ok, r.problems, r.sectionProblems], [true, [], undefined]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tope-'));
  fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify(doc));
  const MOD = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'models.js'));
  assert.deepStrictEqual(MOD.readOrgModels({ dir, teamRepos: TEAM }), { declared: true, data: doc.models, problem: null }, 'la máquina lee lo mismo y baja al tope');
});

test('T13 Repos_SinPipelineQuePasa @story-2.59 @ac-13 — qué pasa sin pipeline, por regla', () => {
  assert.strictEqual(TEAM.suitesWithoutPipeline('automatico'), 'machine');
  assert.strictEqual(TEAM.suitesWithoutPipeline('siempre-en-la-maquina'), 'machine');
  assert.strictEqual(TEAM.suitesWithoutPipeline('confiar-en-el-servidor'), 'server-if-any-check');
  assert.strictEqual(TEAM.suitesWithoutPipeline(undefined), null);
  // cada regla que el lector acepta tiene su respuesta
  for (const r of TEAM.MERGE_RULES) assert.notStrictEqual(TEAM.suitesWithoutPipeline(r), null, r);
});

// ── los niveles neutros de modelo ────────────────────────────────────────────────────────────────────────
const conModels = (models) => TEAM.parse(JSON.stringify(Object.assign(goodTeam(), { models })));
const problemasDeModels = (models) => ((conModels(models).sectionProblems || {}).models || []);

test('T5 Models_LevelsValid @story-2.70 @ac-1', () => {
  for (const nivel of ['economy', 'balanced', 'strong', 'max']) {
    const models = { reviewers: nivel, reviewer: { 'tycon-spec-first-checker': nivel }, reviewers_reloop: nivel,
      adversarial: { model: nivel, heavy: nivel }, helpers: nivel, session: { low: nivel, normal: nivel, heavy: nivel },
      mandatory_ceiling: true, ceiling: 'max' };
    const r = conModels(models);
    assert.deepStrictEqual(problemasDeModels(models), [], nivel);
    assert.deepStrictEqual(r.data.models, models, `${nivel}: el lector no lo descarta`);
  }
});

test('T5b Models_CodexReviewersInherit — «codex_reviewers» acepta sólo «inherit», y no cuenta para el tope', () => {
  const models = { reviewers: 'balanced', codex_reviewers: 'inherit', mandatory_ceiling: true, ceiling: 'strong' };
  assert.deepStrictEqual(problemasDeModels(models), []);
  assert.deepStrictEqual(conModels(models).data.models, models, 'el lector no lo descarta');
  assert.deepStrictEqual(TEAM.modelsAboveCeiling(models), [], 'no es un modelo: el tope no lo mira');
  for (const malo of ['balanced', 'gpt-oss', true, { reviewers: 'inherit' }]) {
    const p = problemasDeModels({ codex_reviewers: malo });
    assert.strictEqual(p.length, 1, JSON.stringify(malo));
    assert.strictEqual(p[0].path, 'models.codex_reviewers');
    assert.match(p[0].message, /inherit/);
  }
});

test('T6 Models_MixedAndCeilingByLevel @story-2.70 @ac-3', () => {
  const mezclado = { reviewers: 'balanced', helpers: 'haiku', adversarial: { model: 'sonnet', heavy: 'strong' } };
  assert.deepStrictEqual(problemasDeModels(mezclado), []);
  assert.deepStrictEqual(TEAM.modelsAboveCeiling(mezclado), [], 'sin tope, ninguno');
  // tope en nivel con un nombre declarado arriba, y tope en nombre con un nivel arriba: la misma comparación
  const arriba = TEAM.modelsAboveCeiling({ mandatory_ceiling: true, ceiling: 'strong', reviewers: 'fable', helpers: 'opus' });
  assert.deepStrictEqual(arriba.map((p) => p.path), ['models.reviewers']);
  assert.match(arriba[0].message, /^pasa el tope obligatorio \(strong\)$/);
  const alReves = TEAM.modelsAboveCeiling({ mandatory_ceiling: true, ceiling: 'opus', reviewers: 'max', helpers: 'strong' });
  assert.deepStrictEqual(alReves.map((p) => p.path), ['models.reviewers']);
  assert.match(alReves[0].message, /\(strong\)$/);
});

test('T7 Models_UnknownValueListsLevels @story-2.70 @ac-4', () => {
  for (const malo of ['gpt-5.6-luna', 'medio']) {
    const ps = problemasDeModels({ reviewers: malo });
    assert.deepStrictEqual(ps.map((p) => p.path), ['models.reviewers'], malo);
    assert.match(ps[0].message, /«economy», «balanced», «strong», «max»/);
    assert.ok(ps[0].message.includes(JSON.stringify(malo)), ps[0].message);
  }
});

// ── los modelos por proveedor ──────────────────────────────────────────────────────────────
const TABLAS = { ollama: { economy: 'gemma4:31b-cloud', balanced: 'inherit' }, openai: { strong: 'gpt-5.6-terra' } };
const conModelsEn = (perfil, models) => TEAM.parse(JSON.stringify(Object.assign(goodTeam(), { profile: perfil, models })));

test('T1 Providers_Valido @story-2.73 @ac-1', () => {
  for (const perfil of [azure('team-profile', 'Ventas'), github('harness-profile')]) {
    const models = { providers: TABLAS, reviewers: 'balanced' };
    const r = conModelsEn(perfil, models);
    assert.deepStrictEqual(((r.sectionProblems || {}).models || []), [], perfil.platform);
    assert.deepStrictEqual(r.data.models.providers, TABLAS, `${perfil.platform}: la tabla tal cual`);
  }
  // nombres con «.», «:», «/», «@», «+» y «_»
  const raros = { ollama: { economy: 'hf.co/acme/model_x:Q4+k@v1', max: 'inherit' }, cursor: { balanced: 'acme-1.0' } };
  assert.deepStrictEqual(problemasDeModels({ providers: raros }), []);
});

test('T2 Providers_Problemas @story-2.73 @ac-1 @ac-2', () => {
  const casos = [
    [{ gemma: { economy: 'x' } }, 'models.providers.gemma'],
    [{ ollama: { mid: 'x' } }, 'models.providers.ollama.mid'],
    [{ ollama: { economy: 'a b' } }, 'models.providers.ollama.economy'],
    [{ ollama: { economy: 'x'.repeat(101) } }, 'models.providers.ollama.economy'],
    [{ ollama: { economy: '' } }, 'models.providers.ollama.economy'],
  ];
  for (const [providers, ruta] of casos) {
    const ps = problemasDeModels({ providers });
    assert.deepStrictEqual(ps.map((p) => p.path), [ruta], JSON.stringify(providers));
  }
  const fija = problemasDeModels({ providers: { anthropic: { economy: 'haiku' } } });
  assert.deepStrictEqual(fija.map((p) => p.path), ['models.providers.anthropic']);
  assert.match(fija[0].message, /la tabla de Anthropic es fija \(haiku, sonnet, opus, fable\); no se declara/);
  assert.deepStrictEqual(problemasDeModels({ providers: 'ollama' }).map((p) => p.path), ['models.providers']);
});

test('T3 Allowed_ValidoYVacia @story-2.73 @ac-3', () => {
  assert.deepStrictEqual(problemasDeModels({ allowed: { ollama: ['gemma4:31b-cloud', 'gpt-oss:120b-cloud'] } }), []);
  const vacia = problemasDeModels({ allowed: { ollama: [] } });
  assert.deepStrictEqual(vacia.map((p) => p.path), ['models.allowed.ollama']);
  assert.match(vacia[0].message, /una lista vacía no permite nada: sacá la clave/);
  assert.deepStrictEqual(problemasDeModels({ allowed: { gemma: ['x'] } }).map((p) => p.path), ['models.allowed.gemma']);
  assert.deepStrictEqual(problemasDeModels({ allowed: { ollama: ['ok', 'a b'] } }).map((p) => p.path), ['models.allowed.ollama.1']);
});

test('T4 Nightly_ValidoYProblemas @story-2.73 @ac-4', () => {
  assert.deepStrictEqual(problemasDeModels({ nightly: { provider: 'ollama' } }), [], 'el nivel por defecto');
  assert.deepStrictEqual(problemasDeModels({ nightly: { provider: 'anthropic', level: 'strong' } }), []);
  for (const [nightly, ruta] of [
    [{ provider: 'cursor' }, 'models.nightly.provider'],
    [{ provider: 'openai' }, 'models.nightly.provider'],
    [{ provider: 'ollama', level: 'mid' }, 'models.nightly.level'],
    [{ provider: 'ollama', model: 'x' }, 'models.nightly.model'],
  ]) assert.deepStrictEqual(problemasDeModels({ nightly }).map((p) => p.path), [ruta], JSON.stringify(nightly));
});

test('T5 ModelsFueraDeLaLista_SoloElSitio @story-2.73 @ac-5', () => {
  const models = { providers: { ollama: { economy: 'gemma4:31b-cloud', balanced: 'gpt-oss:120b-cloud' } }, allowed: { ollama: ['gpt-oss:120b-cloud'] }, nightly: { provider: 'ollama', level: 'economy' } };
  const r = conModels(models);
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(((r.sectionProblems || {}).models || []), [], 'no es un problema del lector');
  assert.deepStrictEqual(r.data.models, models, 'la máquina sigue leyendo todo');
  const fuera = TEAM.modelsOutsideAllowed(models);
  assert.deepStrictEqual(fuera.map((p) => p.path), ['models.providers.ollama.economy', 'models.nightly']);
  for (const p of fuera) assert.match(p.message, /gemma4:31b-cloud no está entre los permitidos de ollama/);
  assert.deepStrictEqual(TEAM.modelsOutsideAllowed({ providers: models.providers }), [], 'sin lista, nada');
  assert.deepStrictEqual(TEAM.modelsOutsideAllowed({ providers: { ollama: { economy: 'inherit' } }, allowed: { ollama: ['x'] } }), [], '«inherit» siempre vale');
});

test('T5b ModelsFueraDeLaLista_NocheConTope @story-2.73 @ac-5 @ac-25 — la lista mira el modelo del nivel ya recortado al tope, como la noche', () => {
  // Anthropic: con tope economy, una noche en balanced corre con haiku, que la lista permite
  const anthropic = { mandatory_ceiling: true, ceiling: 'economy', allowed: { anthropic: ['haiku'] }, nightly: { provider: 'anthropic', level: 'balanced' } };
  assert.deepStrictEqual(TEAM.modelsOutsideAllowed(anthropic), [], 'no es un falso positivo');
  // al revés: tope balanced, noche en strong → sonnet, que la lista no trae
  const fuera = TEAM.modelsOutsideAllowed({ mandatory_ceiling: true, ceiling: 'balanced', allowed: { anthropic: ['opus'] }, nightly: { provider: 'anthropic', level: 'strong' } });
  assert.deepStrictEqual(fuera.map((p) => p.path), ['models.nightly']);
  assert.match(fuera[0].message, /^sonnet no está entre los permitidos de anthropic/);
  // Ollama: el modelo del nivel recortado
  const ollama = { mandatory_ceiling: true, ceiling: 'economy', providers: { ollama: { economy: 'ok-model', strong: 'otro' } }, allowed: { ollama: ['ok-model'] }, nightly: { provider: 'ollama', level: 'strong' } };
  assert.deepStrictEqual(TEAM.modelsOutsideAllowed(ollama).map((p) => p.path), ['models.providers.ollama.strong'], 'la tabla se mira entera; la noche, recortada');
});

test('T15 TeamRepos_NightlyChoice_TwoShapes @story-4.15 @ac-10', () => {
  // la forma nueva, una por cada combinación que existe
  for (const nightly of [
    { access: 'subscription', provider: 'anthropic', model: 'haiku' },
    { access: 'api_key', provider: 'anthropic', model: 'claude-sonnet-5-5' },
    { access: 'api_key', provider: 'anthropic', model: 'fable' },
    { access: 'api_key', provider: 'openai', model: 'gpt-5-mini' },
    { access: 'api_key', provider: 'ollama', model: 'gemma4:31b-cloud' },
    { access: 'local', provider: 'ollama', model: 'llama3:8b' },
    { access: 'local', provider: 'ollama', model: 'llama3:8b', url: 'https://ollama.interno:11434' },
  ]) assert.deepStrictEqual(problemasDeModels({ nightly }), [], JSON.stringify(nightly));
  // la vieja sigue valiendo
  assert.deepStrictEqual(problemasDeModels({ nightly: { provider: 'ollama', level: 'economy' } }), []);
  for (const [nightly, ruta] of [
    [{ access: 'api_key', provider: 'ollama', model: 'gemma4:31b', level: 'economy' }, 'models.nightly.level'],
    [{ access: 'local', provider: 'anthropic', model: 'haiku' }, 'models.nightly.access'],
    [{ access: 'subscription', provider: 'openai', model: 'gpt-5-mini' }, 'models.nightly.access'],
    [{ access: 'subscription', provider: 'ollama', model: 'gemma4:31b' }, 'models.nightly.access'],
    [{ access: 'nube', provider: 'ollama', model: 'gemma4:31b' }, 'models.nightly.access'],
    [{ access: 'api_key', provider: 'cursor', model: 'x' }, 'models.nightly.provider'],
    [{ access: 'api_key', provider: 'ollama' }, 'models.nightly.model'],
    [{ access: 'api_key', provider: 'ollama', model: 'a b' }, 'models.nightly.model'],
    [{ access: 'api_key', provider: 'anthropic', model: 'gpt-5-mini' }, 'models.nightly.model'],
    [{ access: 'api_key', provider: 'ollama', model: 'gemma4:31b', url: 'http://x:11434' }, 'models.nightly.url'],
    [{ access: 'local', provider: 'ollama', model: 'gemma4:31b', url: 'ftp://x' }, 'models.nightly.url'],
  ]) assert.deepStrictEqual(problemasDeModels({ nightly }).map((p) => p.path), [ruta], JSON.stringify(nightly));

  // los permitidos miden el modelo de la elección, no el de una tabla por nivel
  const adentro = { allowed: { ollama: ['gemma4:31b-cloud'] }, nightly: { access: 'api_key', provider: 'ollama', model: 'gemma4:31b-cloud' } };
  assert.deepStrictEqual(TEAM.modelsOutsideAllowed(adentro), []);
  const afuera = TEAM.modelsOutsideAllowed({ allowed: { openai: ['gpt-5-mini'] }, nightly: { access: 'api_key', provider: 'openai', model: 'gpt-5' } });
  assert.deepStrictEqual(afuera.map((p) => p.path), ['models.nightly']);
  assert.match(afuera[0].message, /^gpt-5 no está entre los permitidos de openai/);
  // con el tope, un apodo de Anthropic baja al del tope antes de mirar la lista
  assert.deepStrictEqual(TEAM.modelsOutsideAllowed({ mandatory_ceiling: true, ceiling: 'economy', allowed: { anthropic: ['haiku'] }, nightly: { access: 'api_key', provider: 'anthropic', model: 'opus' } }), []);
  // el nivel de la noche: el del modelo si está en una tabla; si no, ninguno
  assert.strictEqual(TEAM.nightlyLevel({ nightly: { access: 'api_key', provider: 'anthropic', model: 'sonnet' } }), 'balanced');
  assert.strictEqual(TEAM.nightlyLevel({ providers: { ollama: { strong: 'qwen3:480b-cloud' } }, nightly: { access: 'api_key', provider: 'ollama', model: 'qwen3:480b-cloud' } }), 'strong');
  assert.strictEqual(TEAM.nightlyLevel({ nightly: { access: 'local', provider: 'ollama', model: 'sin-tabla' } }), null);
});

test('R3 TeamRepos_NightlyChoice_InheritNotAllowed @story-4.15 @ac-10 — regresión del pase adversarial: «inherit» no es un modelo de la noche', () => {
  for (const nightly of [{ access: 'api_key', provider: 'ollama', model: 'inherit' }, { access: 'api_key', provider: 'openai', model: 'inherit' }, { access: 'local', provider: 'ollama', model: 'inherit' }]) {
    const p = problemasDeModels({ nightly });
    assert.deepStrictEqual(p.map((x) => x.path), ['models.nightly.model'], JSON.stringify(nightly));
    assert.match(p[0].message, /inherit/);
  }
});

test('T6 Providers_NombresIgualesAModelsJs @story-2.73 @ac-1', () => {
  const { resolveSkillsDirs } = require(path.join(ROOT, 'scripts', 'lib', 'skills-dir.js'));
  const M = require(path.join(resolveSkillsDirs().skills, 'tycon-pipeline', 'scripts', 'lib', 'models.js'));
  assert.deepStrictEqual(TEAM.PROVIDERS, M.PROVIDERS);
  assert.deepStrictEqual(TEAM.PROVIDERS, ['anthropic', 'openai', 'ollama', 'cursor']);
});

test('2.75-T22 Estimates_ValidoYProblemas @story-2.75 @ac-21 — la unidad y sus tasas: lo válido pasa, cada error con su ruta', () => {
  // 🔴 rojo: hours_per_day fuera de 1 a 24 pasa sin motivo, o el lector descarta el archivo entero por la sección.
  const con = (estimates) => TEAM.parse(JSON.stringify({ ...goodTeam(), estimates }));
  for (const bien of [{ unit: 'points', hours_per_point: 6 }, { unit: 'days', hours_per_day: 24 }, { unit: 'days', hours_per_day: 1 }, {}]) {
    const r = con(bien);
    assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
    assert.deepStrictEqual((r.sectionProblems && r.sectionProblems.estimates) || [], [], JSON.stringify(bien));
    assert.deepStrictEqual(r.data.estimates, bien);
  }
  for (const [mal, ruta] of [[{ unit: 'weeks' }, 'estimates.unit'], [{ hours_per_day: 30 }, 'estimates.hours_per_day'], [{ hours_per_day: 0.5 }, 'estimates.hours_per_day'],
    [{ hours_per_point: 0 }, 'estimates.hours_per_point'], [{ unit: 'hours', otra: 1 }, 'estimates.otra']]) {
    const r = con(mal);
    assert.strictEqual(r.ok, true, 'una sección mal escrita no deja sin el archivo');
    assert.deepStrictEqual(r.sectionProblems.estimates.map((p) => p.path), [ruta], JSON.stringify(mal));
    assert.strictEqual(r.data.estimates, undefined, 'la sección mal escrita no llega a quien la lee');
  }
  assert.match(con({ hours_per_day: 30 }).sectionProblems.estimates[0].message, /de 1 a 24/);
  // estimates.js con un lector anterior a la regla: 30 horas por día no pasa callado (sale 3 con el motivo)
  const arbol = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-275-t22-'));
  try {
    fs.mkdirSync(path.join(arbol, 'scripts', 'lib'), { recursive: true });
    fs.writeFileSync(path.join(arbol, 'team-repos.json'), '{}');
    fs.writeFileSync(path.join(arbol, 'scripts', 'lib', 'team-repos.js'),
      'module.exports = { parse: () => ({ ok: true, data: { estimates: { unit: "days", hours_per_day: 30 } }, problems: [] }) };');
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'lib', 'estimates.js'), 'report', '--repo', arbol, '--epic', '3', '--org-config', path.join(arbol, 'team-repos.json'), '--json'], { encoding: 'utf8' });
    assert.strictEqual(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stdout, /hours_per_day/);
  } finally { fs.rmSync(arbol, { recursive: true, force: true }); }
});

test('ContextNotice_EditableOnSite_Validation @story-7.54 @ac-3 — el umbral del aviso de contexto, de 100.000 a 900.000, con su sección aparte', () => {
  // 🔴 rojo: la clave no existe, un valor fuera de rango invalida el archivo, o pasa como válido.
  const ok = TEAM.parse(JSON.stringify(Object.assign(goodTeam(), { context_notice: { tokens: 250000 } })));
  assert.equal(ok.ok, true, JSON.stringify(ok.problems));
  assert.deepStrictEqual(ok.data.context_notice, { tokens: 250000 });
  assert.equal(ok.sectionProblems, undefined);
  for (const borde of [100000, 900000]) {
    const r = TEAM.parse(JSON.stringify(Object.assign(goodTeam(), { context_notice: { tokens: borde } })));
    assert.equal(r.sectionProblems, undefined, `${borde} vale`);
  }
  const casos = [
    [{ tokens: 99999 }, 'context_notice.tokens'],
    [{ tokens: 900001 }, 'context_notice.tokens'],
    [{ tokens: '300000' }, 'context_notice.tokens'],
    [{ tokens: 300000.5 }, 'context_notice.tokens'],
    [{ tokens: 300000, otra: 1 }, 'context_notice.otra'],
    [5, 'context_notice'],
  ];
  for (const [cn, ruta] of casos) {
    const r = TEAM.parse(JSON.stringify(Object.assign(goodTeam(), { context_notice: cn })));
    assert.equal(r.ok, true, `${ruta}: un problema de context_notice no invalida el archivo`);
    assert.ok(r.data && !('context_notice' in r.data), `${ruta}: data sin context_notice`);
    assert.ok(r.sectionProblems && r.sectionProblems.context_notice.some((p) => p.path === ruta), `${ruta}: ${JSON.stringify(r.sectionProblems)}`);
  }
  const fuera = TEAM.parse(JSON.stringify(Object.assign(goodTeam(), { context_notice: { tokens: 50000 } })));
  assert.match(fuera.sectionProblems.context_notice[0].message, /100\.000 a 900\.000/);
});

test('DeepReviewDefault_EditableOnSite_NoOff_Validation @story-7.54 @ac-6 — la política del pase: always o auto; off se rechaza con el motivo de la firma', () => {
  // 🔴 rojo: la clave no existe, `off` pasa, o se rechaza sin decir que saltear el pase lo firma el dueño.
  for (const v of ['always', 'auto']) {
    const r = TEAM.parse(JSON.stringify(Object.assign(goodTeam(), { deep_review: { default: v } })));
    assert.equal(r.ok, true, JSON.stringify(r.problems));
    assert.deepStrictEqual(r.data.deep_review, { default: v });
    assert.equal(r.sectionProblems, undefined, v);
  }
  const off = TEAM.parse(JSON.stringify(Object.assign(goodTeam(), { deep_review: { default: 'off' } })));
  assert.equal(off.ok, true, 'un off no invalida el archivo');
  assert.ok(!('deep_review' in off.data), 'el off no llega a las máquinas');
  const p = off.sectionProblems.deep_review.find((x) => x.path === 'deep_review.default');
  assert.ok(p, JSON.stringify(off.sectionProblems));
  assert.match(p.message, /firma/);
  assert.match(p.message, /dueño/);
  for (const [dr, ruta] of [[{ default: 'nunca' }, 'deep_review.default'], [{ default: 'auto', otra: 1 }, 'deep_review.otra'], ['always', 'deep_review']]) {
    const r = TEAM.parse(JSON.stringify(Object.assign(goodTeam(), { deep_review: dr })));
    assert.ok(r.sectionProblems && r.sectionProblems.deep_review.some((x) => x.path === ruta), `${ruta}: ${JSON.stringify(r.sectionProblems)}`);
  }
});

test('TeamRepos_ReviewRunnerSeValida (T8) @story-8.221 @ac-8 @ac-26 @ac-45 @ac-46 — cada clave mala cae sola, con su problema', () => {
  const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
  const con = (extra) => TEAM.parse(JSON.stringify(Object.assign(goodTeam(), extra)));
  // lo bueno pasa entero
  const bien = con({ review_runner: { order: ['codex', 'claude', 'custom'], custom_command: 'mi-revisor --json', verifiers: 'per_finding' },
    plan_review: { delicate: 'ask', routine: 'always', routine_owner_away: 'wait', coordinator_approves: false, rejected_reaches_owner: true, owner_away_minutes: 30, lenses: ['suposicion-falsa', 'ac-sin-cubrir'] },
    deep_review: { default: 'auto', delicate: 'ask', small_max_files: 8, small_routine_day: 'run', small_routine_owner_away: 'wait', large_routine: 'ask' },
    review: { max_rounds: 4, blocking_severity: 'robustness' } });
  assert.equal(bien.ok, true, JSON.stringify(bien.problems));
  assert.equal(bien.sectionProblems, undefined, JSON.stringify(bien.sectionProblems));
  // review_runner: lista vacía, repetidos, desconocido, custom sin comando, verifiers desconocido
  for (const [rr, ruta] of [[{ order: [] }, 'review_runner.order'], [{ order: ['claude', 'claude'] }, 'review_runner.order'], [{ order: ['otro'] }, 'review_runner.order'],
    [{ order: ['custom'] }, 'review_runner.custom_command'], [{ verifiers: 'muchos' }, 'review_runner.verifiers']]) {
    const r = con({ review_runner: { ...rr, ...(ruta === 'review_runner.verifiers' ? { order: ['codex'] } : {}) } });
    assert.equal(r.ok, true);
    assert.ok(r.sectionProblems && r.sectionProblems.review_runner.some((x) => x.path === ruta), `${ruta}: ${JSON.stringify(r.sectionProblems)}`);
    // las otras claves de la sección siguen
    if (ruta === 'review_runner.verifiers') assert.deepStrictEqual(r.data.review_runner, { order: ['codex'] });
  }
  // deep_review: un corte malo no tira la política
  const deep = con({ deep_review: { default: 'always', small_max_files: 99, large_routine: 'nunca' } });
  assert.deepStrictEqual(deep.data.deep_review, { default: 'always' });
  assert.deepStrictEqual(deep.sectionProblems.deep_review.map((x) => x.path).sort(), ['deep_review.large_routine', 'deep_review.small_max_files']);
  // review: un tope malo no tira la gravedad, y al revés
  const rev = con({ review: { max_rounds: 9, blocking_severity: 'bug' } });
  assert.deepStrictEqual(rev.data.review, { blocking_severity: 'bug' });
  assert.ok(con({ review: { blocking_severity: 'todo' } }).sectionProblems.review.some((x) => x.path === 'review.blocking_severity'));
  // T58: una gravedad mala no le quita el tope válido de la misma sección
  assert.deepStrictEqual(con({ review: { max_rounds: 2, blocking_severity: 'todo' } }).data.review, { max_rounds: 2 });
  // plan_review: una lente desconocida, minutos fuera de rango
  const plan = con({ plan_review: { routine: 'always', lenses: ['otra'], owner_away_minutes: 2 } });
  assert.deepStrictEqual(plan.data.plan_review, { routine: 'always' });
  assert.deepStrictEqual(plan.sectionProblems.plan_review.map((x) => x.path).sort(), ['plan_review.lenses', 'plan_review.owner_away_minutes']);
  // story_index y plan_review mal escritos en el mismo archivo: cada uno cae solo, con sus problemas en su lista
  const juntas = con({ story_index: 'todo', plan_review: { routine: 'always', lenses: ['otra'] } });
  assert.ok(juntas.ok, 'una sección mala no invalida el archivo');
  assert.equal(juntas.data.story_index, undefined);
  assert.deepStrictEqual(juntas.data.plan_review, { routine: 'always' });
  assert.deepStrictEqual(juntas.sectionProblems.story_index.map((x) => x.path), ['story_index']);
  assert.deepStrictEqual(juntas.sectionProblems.plan_review.map((x) => x.path), ['plan_review.lenses']);
  // la versión: review_runner y plan_review piden la suya, y cada clave nueva de deep_review y review también
  const v = (doc) => ORG.versionQuePide(doc).version;
  assert.equal(v({ review_runner: { order: ['claude'] } }), ORG.REVIEW_RUNNER_SINCE);
  assert.equal(v({ plan_review: { routine: 'ask' } }), ORG.PLAN_REVIEW_SINCE);
  assert.equal(v({ deep_review: { small_max_files: 6 } }), ORG.DEEP_REVIEW_MATRIX_SINCE);
  assert.equal(v({ review: { blocking_severity: 'bug' } }), ORG.REVIEW_SEVERITY_SINCE);
  assert.notEqual(v({ deep_review: { default: 'always' } }), ORG.DEEP_REVIEW_MATRIX_SINCE, 'sólo la política vieja pide la de antes');
});

// 🔴 Falla con: el núcleo (team-repos.js) declara la forma del repo de cada plataforma —sus claves y qué nombre
// vale—, y sumar una plataforma obliga a tocarlo; la forma es del conector, en su integration.json
test('TeamRepos_LaFormaDelRepoLaDeclaraCadaConector: claves y nombre salen del integration.json de su conector', () => {
  const INT = require(path.join(ROOT, 'scripts', 'lib', 'integrations.js'));
  const dir = path.join(ROOT, 'integrations');
  for (const platform of TEAM.PLATFORMS) {
    const m = INT.find(TEAM.connectorOf(platform), { kind: 'platform', dir });
    assert.ok(m && m.repoShape, `el conector de ${platform} declara repoShape`);
    assert.deepStrictEqual(TEAM.repoShape(platform).keys, m.repoShape.keys, `${platform}: las claves son las del conector`);
    assert.strictEqual(m.repoShape.keys[m.repoShape.keys.length - 1], 'repo', 'la última clave es el nombre del repo');
  }
  // el núcleo no las escribe: ni la lista de claves de una plataforma ni su expresión de nombres
  const fuente = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'), 'utf8');
  assert.doesNotMatch(fuente, /\['org', 'project', 'repo'\]|azure: \/\^/, 'team-repos.js no declara la forma de una plataforma');
  // un conector de plataforma con una forma rota no pasa la validación de su manifiesto (sin forma, sí: no la usa nadie)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forma-repo-'));
  for (const [nombre, forma] of [['rota', { keys: ['org'], name: '(' }], ['sin-repo', { keys: ['org', 'nombre'], name: '^a$', nameHint: 'a' }]]) {
    const d = path.join(tmp, nombre, 'acme');
    fs.mkdirSync(path.join(d, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(d, 'scripts', 'connector.js'), '');
    fs.writeFileSync(path.join(d, 'integration.json'), JSON.stringify({ name: 'acme', label: 'Acme', kind: 'platform', connector: 'scripts/connector.js', operations: ['ci.read'], ...(forma ? { repoShape: forma } : {}) }));
    const r = INT.listManifests({ dir: path.join(tmp, nombre) });
    assert.ok(r.problems.some((p) => p.reasons.some((x) => /repoShape/.test(x))), `${nombre}: ${JSON.stringify(r.problems)}`);
  }
  // y la validación de un repo sigue igual: Azure con project y tildes, GitHub sin project ni tildes
  assert.deepStrictEqual(TEAM.repoProblems(azure('arnés'), 'x'), []);
  assert.ok(TEAM.repoProblems(github('arnés'), 'x').length);
  assert.ok(TEAM.repoProblems({ ...github('h'), project: 'p' }, 'x').some((p) => /no lleva project/.test(p.message)));
});

// 🔴 Falla con: la forma de GitLab —el namespace con subgrupos, el servidor opcional— vuelve a escribirse a mano en el
// núcleo, o la del manifiesto no valida lo mismo: cada tramo del namespace, sin tramos vacíos, y el servidor sin esquema
test('TeamRepos_LaFormaDeGitLabLaDeclaraSuConector: namespace por tramos y host opcional, desde su integration.json', () => {
  const fuente = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'), 'utf8');
  assert.doesNotMatch(fuente, /\['namespace', 'repo'\]|OPTIONAL_REPO_KEYS|HOST_NAME|namespaceProblem/, 'team-repos.js no declara la forma de GitLab');
  const forma = TEAM.repoShape('gitlab');
  assert.deepStrictEqual([forma.keys, forma.optional], [['namespace', 'repo'], ['host']]);
  const todas = { platforms: TEAM.PLATFORMS };
  const gl = (extra) => ({ platform: 'gitlab', namespace: 'grupo/sub-grupo/equipo', repo: 'arnes', ...extra });
  const problemas = (r) => TEAM.repoProblems(r, 'x', todas);
  assert.deepStrictEqual(problemas(gl()), [], 'un namespace con subgrupos vale, y sin host no es problema');
  assert.deepStrictEqual(problemas(gl({ host: 'gitlab.example.com' })), [], 'un host válido');
  for (const ns of ['grupo//sub', '/grupo', 'grupo/']) {
    const p = problemas(gl({ namespace: ns }));
    assert.strictEqual(p.length, 1, ns);
    assert.match(p[0].message, /separados por «\/», sin «\/» al principio ni al final y sin «\/\/»/, `${ns}: un tramo vacío`);
  }
  const malTramo = problemas(gl({ namespace: 'grupo/.oculto' }));
  assert.deepStrictEqual(malTramo.map((p) => p.message), ['«.oculto» no va en un namespace de gitlab: cada grupo lleva letras sin tilde, números, punto, guion o guion bajo, y no empieza con punto ni con guion (por ejemplo «grupo/subgrupo»)']);
  for (const host of ['https://gitlab.example.com', 'gitlab.example.com/ruta', '-x', 5]) {
    const p = problemas(gl({ host }));
    assert.deepStrictEqual(p.map((x) => x.path), ['x.host'], `host ${JSON.stringify(host)}`);
    assert.match(p[0].message, /^tiene que ser el nombre del servidor, sin «https:\/\/» ni ruta/);
  }
  assert.match(problemas(gl({ org: 'acme' }))[0].message, /lleva namespace y repo, y host si hace falta/);
  // el host opcional va delante en la identidad: sin él y con él son dos repos distintos
  assert.strictEqual(TEAM.identityKey(gl()), 'gitlab//grupo/sub-grupo/equipo/arnes');
  assert.notStrictEqual(TEAM.identityKey(gl()), TEAM.identityKey(gl({ host: 'gitlab.example.com' })));
});

// 🔴 Falla con: un conector declara `optional` o `rules` mal escritos y su manifiesto pasa igual: la forma no se podría
// aplicar y el error aparecería recién al leer team-repos.json
test('TeamRepos_RepoShapeConOptionalORulesMalEscritos_ElManifiestoNoVale', () => {
  const INT = require(path.join(ROOT, 'scripts', 'lib', 'integrations.js'));
  const base = { keys: ['grupo', 'repo'], name: '^[a-z]+$', nameHint: 'minúsculas' };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'forma-repo-reglas-'));
  try {
    const malas = {
      'optional-no-lista': { optional: 'host' },
      'optional-repite': { optional: ['repo'] },
      'optional-plataforma': { optional: ['platform'] },
      'rules-no-objeto': { rules: ['host'] },
      'rules-clave-ajena': { rules: { host: { name: '^a$', nameHint: 'a' } } },
      'rules-los-dos': { optional: ['host'], rules: { host: { name: '^a$', parts: '/', nameHint: 'a' } } },
      'rules-ninguno': { rules: { grupo: { nameHint: 'a' } } },
      'rules-sin-hint': { rules: { grupo: { parts: '/', partsHint: 'tramos' } } },
      'rules-no-compila': { optional: ['host'], rules: { host: { name: '^($', nameHint: 'a' } } },
      'rules-sin-anclas': { optional: ['host'], rules: { host: { name: 'a', nameHint: 'a' } } },
      'rules-parts-letra': { rules: { grupo: { parts: 'x', partsHint: 'tramos', nameHint: 'a' } } },
      'rules-parts-sin-hint': { rules: { grupo: { parts: '/', nameHint: 'a' } } },
    };
    for (const [nombre, extra] of Object.entries({ ...malas, buena: { optional: ['host'], rules: { host: { name: '^[a-z.]+$', nameHint: 'un servidor' }, grupo: { parts: '/', partsHint: 'tramos con «/»', nameHint: 'minúsculas' } } } })) {
      const d = path.join(tmp, nombre, 'acme');
      fs.mkdirSync(path.join(d, 'scripts'), { recursive: true });
      fs.writeFileSync(path.join(d, 'scripts', 'connector.js'), '');
      fs.writeFileSync(path.join(d, 'integration.json'), JSON.stringify({ name: 'acme', label: 'Acme', kind: 'platform', connector: 'scripts/connector.js', operations: ['ci.read'], repoShape: { ...base, ...extra } }));
      const r = INT.listManifests({ dir: path.join(tmp, nombre) });
      const deForma = r.problems.flatMap((p) => p.reasons).filter((x) => /repoShape/.test(x));
      if (nombre === 'buena') assert.deepStrictEqual(deForma, [], 'una forma con optional y rules bien escritos vale');
      else assert.strictEqual(deForma.length, 1, `${nombre}: ${JSON.stringify(r.problems)}`);
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// 🔴 Falla con: una copia del arnés sin la carpeta de los conectores (la copia fija del arranque, una copia de prueba)
// rechaza el team-repos.json entero porque no sabe la forma del repo; sin ella valida lo que vale para toda plataforma,
// no rechaza el archivo y lo dice una sola vez
test('TeamRepos_SinConectores_NoRechazaYAvisaUnaVez: sin integrations/ valida las claves, no los nombres, y lo dice', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sin-conectores-'));
  fs.cpSync(path.join(ROOT, 'scripts', 'lib'), path.join(tmp, 'scripts', 'lib'), { recursive: true });
  const prog = `const T = require(${JSON.stringify(path.join(tmp, 'scripts', 'lib', 'team-repos.js'))});
    const doc = { version: 1, public: { platform: 'github', org: 'acme', repo: 'arnés con tilde' }, profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'perfil' }, operations: { platform: 'github', org: 'acme', repo: 'ops' } };
    const r = T.parse(JSON.stringify(doc));
    const malo = T.repoProblems({ platform: 'github', org: '', repo: 'x' }, 'x');
    const iguales = T.identityKey({ platform: 'github', org: 'ACME', repo: 'Ops' }) === T.identityKey({ platform: 'github', org: 'acme', repo: 'ops' });
    process.stdout.write(JSON.stringify({ ok: r.ok, malo: malo.map((p) => p.path), iguales }));`;
  const r = spawnSync(process.execPath, ['-e', prog], { encoding: 'utf8' });
  try {
    assert.strictEqual(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.ok, true, 'el archivo no se rechaza: el nombre con tilde no se puede validar sin el conector');
    assert.deepStrictEqual(out.malo, ['x.org'], 'una clave vacía sigue siendo un problema');
    assert.strictEqual(out.iguales, true, 'la identidad de un repo sale de sus propias claves');
    assert.strictEqual(r.stderr.split('\n').filter((l) => /sin conectores: no se validan los nombres de los repos/.test(l)).length, 1, `el aviso, una vez: ${r.stderr}`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// La tabla de precios del costo estimado de la pestaña «Horas y tokens»: dólares por millón, con su fuente y su fecha
test('OH9 OperationsConfig_SitePrices — cada modelo con sus tres precios, la fuente y la fecha; lo demás es un problema', () => {
  const precio = (extra = {}) => ({ lectura: 4, escritura: 20, cache: 0.2, fuente: 'https://precios.example/claude', fecha: '2026-11-27', ...extra });
  const buenos = { 'claude-opus-5-5': precio(), 'gpt-5.6-terra': precio({ lectura: 2, escritura: 12 }), 'kimi-k2.7-code:cloud': precio({ lectura: 0, escritura: 0, cache: 0 }) };
  const r = OPS.parse(JSON.stringify(opsWithSite({ prices: buenos })));
  assert.deepStrictEqual(r.problems, []);
  assert.deepStrictEqual(r.data.site.prices, buenos, 'los precios salen tal cual');
  const casos = [
    [{ prices: [] }, ['site.prices']],
    [{ prices: { 'claude-opus-5-5': precio({ lectura: -1 }) } }, ['site.prices.claude-opus-5-5.lectura']],
    [{ prices: { 'claude-opus-5-5': precio({ cache: '0.2' }) } }, ['site.prices.claude-opus-5-5.cache']],
    [{ prices: { 'claude-opus-5-5': { lectura: 4, escritura: 20, cache: 0.2 } } }, ['site.prices.claude-opus-5-5.fecha', 'site.prices.claude-opus-5-5.fuente']],
    [{ prices: { 'claude-opus-5-5': precio({ fuente: 'http://precios.example' }) } }, ['site.prices.claude-opus-5-5.fuente']],
    [{ prices: { 'claude-opus-5-5': precio({ fecha: '27/11/2026' }) } }, ['site.prices.claude-opus-5-5.fecha']],
    [{ prices: { 'claude-opus-5-5': precio({ moneda: 'ARS' }) } }, ['site.prices.claude-opus-5-5.moneda']],
    [{ prices: { 'con espacio': precio() } }, ['site.prices.con espacio']],
  ];
  for (const [site, esperado] of casos) {
    const m = OPS.parse(JSON.stringify(opsWithSite(site)));
    assert.strictEqual(m.ok, false, JSON.stringify(site));
    assert.deepStrictEqual(paths(m), esperado, JSON.stringify(site));
  }
});

test('OH18 OperationsConfig_PrecioDeEscrituraDeCache — los dos precios de escritura de caché son opcionales y números de cero en adelante', () => {
  const precio = (extra = {}) => ({ lectura: 4, escritura: 20, cache: 0.2, fuente: 'https://precios.example/claude', fecha: '2026-11-27', ...extra });
  const bueno = OPS.parse(JSON.stringify(opsWithSite({ prices: { 'claude-opus-5-5': precio({ cache_escrita_5m: 5, cache_escrita_1h: 8 }) } })));
  assert.deepStrictEqual(bueno.problems, []);
  const malo = OPS.parse(JSON.stringify(opsWithSite({ prices: { 'claude-opus-5-5': precio({ cache_escrita_5m: -1, cache_escrita_1h: '8' }) } })));
  assert.deepStrictEqual(paths(malo), ['site.prices.claude-opus-5-5.cache_escrita_1h', 'site.prices.claude-opus-5-5.cache_escrita_5m']);
});

// ── la sección `work_modes` (los modos de trabajo; cada modo lo valida lib/work-modes.js) ─────────────
const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
const unModo = () => JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === 'urgent')));

test('T8 TeamRepos_WorkModes_ClaveConocida @story-9.1 @ac-6', () => {
  const r = TEAM.parse(JSON.stringify({ ...goodTeam(), work_modes: { urgent: unModo() } }));
  assert.strictEqual(r.ok, true, JSON.stringify(r.problems));
  assert.deepStrictEqual(r.problems, []);
  assert.strictEqual(r.sectionProblems, undefined);
  assert.deepStrictEqual(r.data.work_modes, { urgent: unModo() });
  assert.ok(TEAM.KEYS.includes('work_modes'));
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'), 'utf8'), /^\/\/ {5}"work_modes": \{/m, 'la cabecera dice la sección');
});

test('T9 TeamRepos_WorkModes_FormaMala_SoloCaeLaSeccion @story-9.1 @ac-6 @ac-10', () => {
  const formas = { lista: [unModo()], texto: 'urgente', 'un modo que es un número': { urgent: 3 } };
  for (const [caso, work_modes] of Object.entries(formas)) {
    const r = TEAM.parse(JSON.stringify({ ...goodTeam(), work_modes }));
    assert.strictEqual(r.ok, true, caso);
    assert.ok(r.sectionProblems && r.sectionProblems.work_modes.length, caso);
    assert.strictEqual(r.data.work_modes, undefined, caso);
    assert.deepStrictEqual(r.data, goodTeam(), `${caso}: el resto igual`);
  }
  assert.strictEqual(TEAM.parse(JSON.stringify({ ...goodTeam(), work_modes: { urgent: 3 } })).sectionProblems.work_modes[0].path, 'work_modes.urgent');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-repos-work-modes-'));
  try {
    fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify({ ...goodTeam(), work_modes: formas.lista }));
    const modos = WM.readModes({ tree: dir });
    assert.deepStrictEqual(modos.active.map((m) => m.id), ['new-feature', 'improvement', 'small-change', 'urgent']);
    assert.ok(modos.problems.some((p) => /work_modes: tiene que ser un objeto de modos/.test(p)), JSON.stringify(modos.problems));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('TeamRepos_ModesInCloud_SoloSiONo_YPideLaVersionQueLaConoce', () => {
  const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
  const con = (doc) => TEAM.parse(JSON.stringify({ ...goodTeam(), ...doc }));
  for (const valor of [true, false]) {
    const r = con({ modes_in_cloud: valor });
    assert.deepStrictEqual([r.ok, r.problems, r.sectionProblems, r.data.modes_in_cloud], [true, [], undefined, valor]);
  }
  // otro valor cae solo, con su problema, y el resto del archivo sigue
  for (const valor of ['si', 'true', 1, 0, null, {}, []]) {
    const r = con({ modes_in_cloud: valor });
    assert.strictEqual(r.ok, true, JSON.stringify(valor));
    assert.deepStrictEqual(r.data, goodTeam(), `${JSON.stringify(valor)}: el resto igual`);
    assert.deepStrictEqual(r.sectionProblems.modes_in_cloud, [{ path: 'modes_in_cloud', message: `tiene que ser true o false (es ${JSON.stringify(valor)})` }]);
  }
  // el nombre mal escrito es una clave desconocida, como cualquier otra
  assert.deepStrictEqual(con({ modes_in_clud: true }).problems, [{ path: 'modes_in_clud', message: 'clave desconocida' }]);
  // un lector anterior rechaza el archivo entero: el perfil pide la versión que la trae
  assert.deepStrictEqual(ORG.versionQuePide({ ...goodTeam(), modes_in_cloud: false }), { version: ORG.MODES_IN_CLOUD_SINCE, claves: ['modes_in_cloud'] });
  assert.ok(ORG.versionAtLeast(ORG.MODES_IN_CLOUD_SINCE, ORG.WORK_RULES_SINCE));
});
