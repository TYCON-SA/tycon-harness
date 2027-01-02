'use strict';
/*
 * site-mode-log.test.js — «Ver cambios» del sitio: quién cambió qué en los modos de trabajo, y cuándo. Lee la historia de
 * git de un repo del equipo de juguete (scripts/site/mode-log.js), la baja con las fuentes del sitio (sources.js) y la
 * muestra en su página, sólo para quien mantiene. Todo en esta máquina, sin red. Nombres inventados.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const LAB = require('./lib/site-modes-lab.js');
const { ROOT, LEAD, DEV, T, docOf, tmp } = LAB;
const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
const CHANGES = require(path.join(ROOT, 'scripts', 'site', 'mode-changes.js'));
const LOG = require(path.join(ROOT, 'scripts', 'site', 'mode-log.js'));
const PAGE = require(path.join(ROOT, 'scripts', 'site', 'tabs', 'work-modes-page.js'));
const SOURCES = require(path.join(ROOT, 'scripts', 'site', 'sources.js'));
const H = require('./lib/site-harness.js');
const { arrancarEmisor } = require('./lib/fake-oidc.js');
const { tiempoDeProcesador } = require('./lib/time-budget.js');
const { enCastellano, textosVisibles } = require('./lib/spanish-text.js');

const ANA = 'ana@acme.example';
const BRUNO = 'bruno@acme.example';
const MODES = [{ id: 'new-feature', key: 'new-feature', name: 'Funcionalidad nueva' }, { id: 'improvement', key: 'improvement', name: 'Mejora' }, { id: 'urgent', key: 'urgent', name: 'Urgencia' }];
const FILE = 'team-repos.json';

const run = (dir, args, env = {}) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_CONFIG_GLOBAL: path.join(dir, 'no-config'), GIT_CONFIG_NOSYSTEM: '1', ...env } });
const reader = (dir) => async (args) => run(dir, args);

/** Un repo del equipo con su historia: cada guardado avanza una hora. `edit` cambia los modos como los cambia el sitio. */
function teamRepo() {
  const dir = tmp('mode-log-');
  let hour = 0;
  const repo = { dir, section: undefined, more: {} };
  repo.git = (...args) => {
    const date = new Date(Date.UTC(2027, 0, 8, hour)).toISOString();
    const r = run(dir, ['-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'core.autocrlf=false', ...args], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
    assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  repo.text = () => ORG.formatJson(docOf(repo.section, repo.more));
  repo.edit = (edits) => { const r = CHANGES.applyEdits(repo.section, edits); assert.ok(r.section, JSON.stringify(r.problems)); repo.section = r.section; };
  repo.save = (title, author = 'Sitio de la organización', text = repo.text()) => {
    hour += 1;
    fs.writeFileSync(path.join(dir, FILE), text);
    repo.git('add', '-A');
    repo.git('commit', '-q', '-m', title, '--author', `${author} <someone@acme.example>`);
  };
  /** Un pedido: lo que `work` guarda en una rama, y su merge con `title`. */
  repo.merge = (title, work) => { repo.git('checkout', '-q', '-b', 'change'); work(); hour += 1; repo.git('checkout', '-q', 'main'); repo.git('merge', '-q', '--no-ff', '-m', title, 'change'); repo.git('branch', '-q', '-D', 'change'); };
  repo.git('init', '-q', '-b', 'main');
  repo.save('primer guardado', 'Ana Paz');
  return repo;
}
const asked = (mode, email) => `Modo ${mode} — lo pide ${email}`;
const read = async (repo, options) => { const r = await LOG.readLog(reader(repo.dir), options); assert.ok(!r.problem, r.problem); return r; };
const names = (entry) => entry.who.map((w) => `${w.name}${w.site ? '' : ' (a mano)'}`);
const said = (entry) => CHANGES.describe(entry.before, entry.after, 'es').lines;
const html = (log, more = {}) => LOG.renderLog(log, { idioma: 'es', modes: MODES, ...more });
const plain = (text) => text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('Cambios_QuienLosHizo @story-9.16 — del sitio, por cualquier forma de entrar a main, es quien lo pidió; sin su marca, el autor de git', async () => {
  const repo = teamRepo();
  const rounds = (n) => repo.edit({ improvement: { steps: { reviewers: { max_rounds: n } } } });
  // el sitio lo aplica solo: el merge lleva el título
  repo.merge(`${asked('Mejora', ANA)} (aplicado por el sitio)`, () => { rounds(2); repo.save(asked('Mejora', ANA)); });
  // lo completa una persona en Azure DevOps o en GitHub: el título queda en el commit de la rama
  repo.merge('Merge pull request 84 from team-config/repos into main', () => { rounds(4); repo.save(asked('Mejora', BRUNO)); });
  repo.merge('Merged PR 85: otra cosa', () => { rounds(5); repo.save(asked('Mejora', ANA)); });
  // aplastado en un commit solo
  rounds(1); repo.save(`${asked('Mejora', BRUNO)} (#41)`);
  // a mano, y una reversión que cita entre comillas el título del que revierte
  rounds(6); repo.save('más vueltas', 'Carla Ríos');
  rounds(1); repo.save(`Revert "${asked('Mejora', ANA)}"`, 'Bruno Sosa');
  const { entries, cut } = await read(repo);
  assert.deepStrictEqual(entries.map(names), [['Bruno Sosa (a mano)'], ['Carla Ríos (a mano)'], [BRUNO], [ANA], [BRUNO], [ANA]], 'la más nueva primero');
  assert.deepStrictEqual(said(entries[5]), ['Mejora: Revisores: vueltas, de 3 a 2']);
  assert.strictEqual(new Date(entries[5].when).toISOString(), '2027-01-08T03:00:00.000Z', 'cuándo entró a main, no cuándo se pidió');
  assert.strictEqual(cut, false);
});

test('Cambios_DosPersonasEnUnMerge @story-9.16 — sólo quien tocó los modos, y el retoque a mano sumado a un cambio del sitio también', async () => {
  const repo = teamRepo();
  repo.merge('Merge pull request 90 from both into main', () => {
    repo.more = { models: { ceiling: 'sonnet' } }; repo.save('el tope de los modelos', 'Ana Paz');
    repo.edit({ urgent: { priority: false } }); repo.save('Urgencia no pasa primero', 'Carla Ríos');
  });
  repo.merge(`Merged PR 91: ${asked('Mejora', BRUNO)}`, () => {
    repo.edit({ improvement: { name: 'Retoque' } }); repo.save(asked('Mejora', BRUNO));
    repo.edit({ improvement: { purpose: 'Otra frase' } }); repo.save('retoque', 'Carla Ríos');
    repo.edit({ improvement: { purpose: 'La última' } }); repo.save('otro retoque', 'Carla Ríos');
  });
  const { entries } = await read(repo);
  assert.deepStrictEqual(entries.map(names), [[BRUNO, 'Carla Ríos (a mano)'], ['Carla Ríos (a mano)']]);
});

test('Cambios_AManoAlJuntar @story-9.16 — quien cambia los modos al traer main a la rama del pedido sale; quien sólo junta, o resuelve un choque de otra parte, no', async () => {
  // Bruno pide un cambio; mientras, entra otro a main, y Carla lo trae a la rama del pedido con lo que haga `byHand`
  const joined = async (other, byHand) => {
    const repo = teamRepo();
    repo.more = { models: { ceiling: 'haiku' } }; repo.save('otra parte', 'Ana Paz');
    const asWas = JSON.stringify([repo.section, repo.more]);
    repo.git('checkout', '-q', '-b', 'asked'); repo.edit({ improvement: { steps: { reviewers: { max_rounds: 2 } } } }); repo.more = { models: { ceiling: 'sonnet' } }; repo.save(asked('Mejora', BRUNO));
    const inBranch = JSON.stringify([repo.section, repo.more]);
    repo.git('checkout', '-q', 'main'); [repo.section, repo.more] = JSON.parse(asWas); repo.section = repo.section || undefined; other(repo); repo.save('en main', 'Ana Paz');
    repo.git('checkout', '-q', 'asked'); [repo.section, repo.more] = JSON.parse(inBranch);
    run(repo.dir, ['-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid', 'merge', '-q', '--no-commit', 'main']);
    byHand(repo); repo.save('traer main', 'Carla Ríos');
    repo.git('checkout', '-q', 'main'); repo.git('merge', '-q', '--no-ff', '-m', 'Merge pull request 92 from asked into main', 'asked');
    return names((await read(repo)).entries[0]);
  };
  const elsewhere = (repo) => { repo.more = { models: { ceiling: 'opus' } }; };
  assert.deepStrictEqual(await joined(elsewhere, () => {}), [BRUNO], 'resolver un choque de otra parte no es tocar los modos');
  assert.deepStrictEqual(await joined(elsewhere, (repo) => repo.edit({ urgent: { priority: false } })), [BRUNO, 'Carla Ríos (a mano)']);
});

test('Cambios_LoQueNoEsUnCambio @story-9.16 — otra parte del archivo y su permiso no cuentan; un repo sin el archivo da vacío', async (t) => {
  const repo = teamRepo();
  repo.edit({ improvement: { name: 'Retoque' } }); repo.save(asked('Mejora', ANA));
  repo.more = { models: { ceiling: 'opus' } }; repo.save('otra parte', 'Ana Paz');
  if (process.platform === 'win32') t.diagnostic('NO MEDIDO: en Windows un archivo no tiene permiso de ejecución');
  else { fs.chmodSync(path.join(repo.dir, FILE), 0o755); repo.save('permiso', 'Ana Paz'); assert.match(repo.git('show', '--format=', 'HEAD'), /new mode 100755/); }
  const { entries } = await read(repo);
  assert.deepStrictEqual(entries.map(said), [['Mejora: Nombre, de «Mejora» a «Retoque»']]);
  const empty = tmp('mode-log-empty-');
  for (const args of [['init', '-q', '-b', 'main'], ['-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'nada']]) assert.strictEqual(run(empty, args).status, 0);
  assert.deepStrictEqual(await LOG.readLog(reader(empty)), { entries: [], cut: false });
});

test('Cambios_ArchivoRotoOBorrado @story-9.16 — el ilegible se dice, con quién; el siguiente se compara con lo último que se leyó', async () => {
  const repo = teamRepo();
  repo.edit({ improvement: { name: 'Retoque' } }); repo.save(asked('Mejora', ANA));
  repo.save('ajuste', 'Carla Ríos', repo.text().replace('"work_modes": {', '"work_modes": {{'));
  repo.edit({ improvement: { name: 'Ajuste' } }); repo.save('arreglo', 'Bruno Sosa');
  const log = await read(repo);
  assert.deepStrictEqual(log.entries.map((x) => [names(x)[0], x.after === null]), [['Bruno Sosa (a mano)', false], ['Carla Ríos (a mano)', true], [ANA, false]]);
  assert.deepStrictEqual(said(log.entries[0]), ['Retoque: Nombre, de «Retoque» a «Ajuste»']);
  assert.ok(plain(html(log, { mode: 'urgent' })).includes(T('cambiosModos.roto')), 'dejó a todos los modos de fábrica: sale en la lista de cualquiera');
  // un modo sacado a mano del archivo, y el archivo entero borrado
  repo.edit({ '+1': { copy_of: 'small-change', name: 'Prototipo' } }); repo.save(asked('Prototipo', ANA));
  delete repo.section.prototipo; repo.save('sin prototipo', 'Carla Ríos');
  assert.ok(plain(html(await read(repo))).includes('Prototipo: ya no está en el archivo, o quedó mal escrito.'));
  repo.git('rm', '-q', FILE); repo.git('commit', '-q', '-m', 'sin el archivo');
  assert.deepStrictEqual(said((await read(repo)).entries[0]), ['Ajuste: Nombre, de «Ajuste» a «Mejora»'], 'sin el archivo valen los de fábrica');
});

test('Cambios_ArregloQueVuelveAtras @story-9.16 — el arreglo sale aunque deje los modos como estaban; guardarlo otra vez roto no es de quien lo guardó', async () => {
  const repo = teamRepo();
  repo.edit({ improvement: { name: 'Retoque' } }); repo.save(asked('Mejora', ANA));
  const broken = repo.text().replace('"work_modes": {', '"work_modes": {{');
  repo.save('ajuste', 'Carla Ríos', broken);
  repo.save('otra parte', 'Eva Sol', `${broken}\n`);
  repo.save('arreglo', 'Bruno Sosa');
  const log = await read(repo);
  assert.deepStrictEqual(log.entries.map((x) => [names(x)[0], x.after === null, x.fixed]), [['Bruno Sosa (a mano)', false, true], ['Carla Ríos (a mano)', true, false], [ANA, false, false]]);
  for (const mode of [null, 'urgent']) assert.ok(plain(html(log, { mode })).includes(T('cambiosModos.arreglado')), `en la lista de ${mode || 'todos'}`);
});

test('Lista_CambioSinFrase @story-9.16 — un modo mal escrito no se usa, pero quién lo escribió queda a la vista', async () => {
  const repo = teamRepo();
  const write = (modes, title) => repo.save(title, 'Carla Ríos', ORG.formatJson(docOf(modes)));
  write({ hotfix: { name: 'Hotfix', steps: { reviewers: { on: 'yes' } } } }, 'hotfix');
  write({ hotfix: { name: 'Hotfix', steps: { reviewers: { on: 'no' } } } }, 'más hotfix');
  const log = await read(repo);
  assert.strictEqual(plain(html(log)).split(T('cambiosModos.sinFrase')).length - 1, 2);
  assert.ok(!html(log, { mode: 'urgent' }).includes(T('cambiosModos.sinFrase')), 'en la lista de otro modo, no');
  // una acción extra agregada a mano tampoco pasa sin quién la puso
  write({ improvement: { steps: { implement: { actions: { before: [{ action: 'pack/lint', stop_on_fail: true }], after: [] } } } } }, 'una acción');
  const action = await read(repo);
  assert.strictEqual((html(action, { mode: 'improvement' }).match(/Carla Ríos/g) || []).length, 1);
});

test('Cambios_HistoriaIncompleta @story-9.16 — una copia corta no se lee; con más guardados que el tope, el más viejo no se toma por un cambio', async () => {
  const repo = teamRepo();
  for (const n of [1, 2, 4, 5]) { repo.edit({ improvement: { steps: { reviewers: { max_rounds: n } } } }); repo.save(asked('Mejora', ANA)); }
  const short = tmp('mode-log-short-');
  assert.strictEqual(run(repo.dir, ['clone', '-q', '--depth', '1', pathToFileURL(repo.dir).href, path.join(short, 'copy')]).status, 0);
  const lost = await LOG.readLog(reader(path.join(short, 'copy')));
  assert.deepStrictEqual(Object.keys(lost), ['problem']);
  assert.ok(html(lost).includes(T('cambiosModos.sinLeer')) && !html(lost).includes(lost.problem), 'la página no muestra el motivo crudo');
  assert.ok(html(undefined).includes(T('config.perfilBajando')), 'ni una lista vacía si todavía no se leyó');
  const some = await read(repo, { max: 3 });
  assert.deepStrictEqual([some.cut, some.entries.map(said)], [true, [['Mejora: Revisores: vueltas, de 4 a 5'], ['Mejora: Revisores: vueltas, de 2 a 4']]]);
  assert.ok(html(some).includes(T('cambiosModos.recortado', { n: 200 })));
  // si el más viejo que se mira es ilegible, se parte del siguiente: arreglarlo no es haber cambiado los modos
  repo.save('ajuste', 'Carla Ríos', '{'); repo.save('arreglo', 'Bruno Sosa');
  repo.edit({ urgent: { archived: true } }); repo.save(asked('Urgencia', ANA));
  assert.deepStrictEqual((await read(repo, { max: 3 })).entries.map((x) => [names(x)[0], said(x).length]), [[ANA, 1]]);
  // git que falla no es «sin cambios»
  assert.strictEqual((await LOG.readLog(async () => ({ status: 128, stdout: '', stderr: 'algo\nfatal: roto' }))).problem, 'fatal: roto');
});

test('Cambios_TituloArmadoAProposito @story-9.16 — un título, un autor o un archivo con caracteres de control no inventan un cambio ni le pasan una opción a git', async () => {
  const repo = teamRepo();
  const outside = tmp('mode-log-outside-');
  // el principio de otro cambio, con un «padre» que git tomaría por una opción que escribe un archivo
  const fake = (start, sep) => [`${start}${'a'.repeat(40)}`, `--output=${path.join(outside, 'file')} ${'b'.repeat(40)}`, '2027-01-01T00:00:00Z', 'Alguien', 'inventado'].join(sep);
  repo.edit({ improvement: { name: 'Retoque' } });
  repo.save(`x${fake('\x1e', '\x1f')}`, 'Carla\x01Ríos');
  // el contenido del archivo tampoco, con el separador de verdad adentro y al principio de un renglón
  // (en JavaScript un renglón también empieza después de un \r o de un U+2028)
  for (const line of ['\n', '\r', ' ']) { repo.save('raro', 'Carla Ríos', `{"a":${line}${fake('\0', '\0')}\0${line}new file${line}`); repo.save('arreglo', 'Bruno Sosa'); }
  const log = await LOG.readLog(reader(repo.dir));
  assert.deepStrictEqual(fs.readdirSync(outside), [], 'git no escribió ningún archivo');
  assert.ok(!log.problem, log.problem);
  assert.deepStrictEqual(log.entries.map((x) => x.after && said(x)), [[], null, [], null, [], null, ['Mejora: Nombre, de «Mejora» a «Retoque»']]);
  // miles de marcas de choque sin cerrar no traban la lectura
  const marks = teamRepo();
  const inMerge = (text) => marks.merge('Merge pull request 93 from marks into main', () => marks.save('marcas', 'Carla Ríos', text));
  inMerge('<<<<<<< x\n||||||| y\n=======\n'.repeat(6000)); inMerge(marks.text());
  assert.ok(await tiempoDeProcesador(async () => assert.strictEqual((await read(marks)).entries.length, 2)) < 5000, 'en una sola pasada');
  // y si el más viejo que se mira dice «new file» adentro, no por eso creó el archivo
  assert.deepStrictEqual((await read(repo, { max: 2 })).entries, []);
  assert.ok(!html(log).includes('\x01'), 'ningún carácter de control llega a la página');
});

test('Lista_FiltroControlesYEscapado @story-9.16 — por modo, lo que saca un control aparte, en los dos idiomas y sin dejar pasar marcas', async () => {
  const repo = teamRepo();
  repo.edit({ improvement: { steps: { reviewers: { on: false } } } }); repo.save('sin revisores', 'Eva Sol');
  repo.edit({ urgent: { archived: true } }); repo.save(asked('Urgencia', ANA));
  repo.edit({ '+1': { copy_of: 'small-change', name: '<b>Raro</b>' } }); repo.save(asked('Raro', BRUNO));
  const log = await read(repo);
  const all = html(log);
  assert.strictEqual((all.match(/<li class="card">/g) || []).length, 3);
  assert.match(all, /<div class="wm-removes"><h3>Se saca un control<\/h3><ul><li>Mejora: Revisores, de prendido a apagado\. Nadie aparte revisa el código\.<\/li><\/ul><\/div>/);
  assert.ok(all.includes('&lt;b&gt;Raro&lt;/b&gt;: modo nuevo.') && !all.includes('<b>Raro'), 'un nombre con marcas sale escrito, no dibujado');
  assert.match(all, /<a href="\?" aria-current="page">Todos<\/a>/);
  assert.ok(html({ ...log, entries: log.entries.map((x) => ({ ...x, who: [{ name: '<script>', site: false }] })) }).includes('<b>&lt;script&gt;</b>'));
  // con las reglas de hoy, dice si algo lo vuelve a sumar en lo delicado
  assert.ok(html(log, { added: { improvement: ['reviewers'] } }).includes('Nadie aparte revisa el código, salvo que toque algo delicado.'));
  const one = html(log, { mode: 'urgent' });
  assert.ok(one.includes('Urgencia: se archiva.') && !one.includes('Raro') && !one.includes('Revisores,'), 'sólo los de ese modo');
  assert.match(one, /<a href="\?modo=urgent" aria-current="page">Urgencia<\/a>/);
  assert.ok(html(log, { mode: 'new-feature' }).includes(T('cambiosModos.ninguno')));
  const english = LOG.renderLog({ ...log, entries: log.entries.slice(1).map((x) => ({ ...x, who: [{ name: 'someone', site: false }] })) }, { idioma: 'en', modes: [{ id: 'x', key: 'x', name: 'Improvement' }] });
  assert.deepStrictEqual(enCastellano(textosVisibles(english.replace(/Mejora|Urgencia/g, 'Mode'))), []);
});

test('Fuentes_LaHistoriaDelRepoDelEquipo @story-9.16 — el sitio la baja entera, y proponer un cambio en el medio no la pierde', async () => {
  const repo = teamRepo();
  repo.edit({ improvement: { name: 'Retoque' } }); repo.save(asked('Mejora', ANA));
  const logged = [];
  const data = tmp('mode-log-data-');
  // como dirección: con una ruta, git baja todo aunque se le pida menos
  const sources = SOURCES.crearFuentes({ cfg: { operationsRepo: path.join(data, 'missing'), profileRepo: pathToFileURL(repo.dir).href, profileCredencial: { token: 'x' } }, dataDir: data, dirClones: path.join(data, 'clones'), log: (l) => logged.push(l) });
  try {
    await sources.refrescar();
    const profile = () => sources.clones().perfil;
    assert.deepStrictEqual(profile().modeLog.entries.map(names), [[ANA]], logged.join(' | '));
    // lo que hace «proponer» sobre la misma copia (scripts/lib/repo-proposal.js)
    assert.strictEqual(run(profile().dir, ['fetch', '-q', '--depth', '1', '--no-tags', 'origin', 'main']).status, 0);
    repo.edit({ improvement: { name: 'Ajuste' } }); repo.save(asked('Retoque', BRUNO));
    await sources.refrescar();
    assert.deepStrictEqual(profile().modeLog.entries.map(names), [[BRUNO], [ANA]]);
    assert.ok(!logged.some((l) => l.includes('quién cambió los modos')), logged.join(' | '));
  } finally { sources.detener(); }
});

test('Fuentes_LetraPartidaEntreDosTrozos @story-9.16 — una letra con tilde que llega en dos partes no se rompe', async () => {
  const r = await SOURCES.correr(process.execPath, ['-e', 'process.stdout.write(Buffer.from([0x52, 0xc3])); setTimeout(() => process.stdout.write(Buffer.from([0xad, 0x6f])), 150)']);
  assert.strictEqual(r.stdout, 'Río');
});

test('Pagina_VerCambios @story-9.16 — quien mantiene la ve, en todos o en un modo; un dev, 403 sin un nombre; sin repo o si algo falla, el motivo y nunca un 500', async () => {
  const repo = teamRepo();
  repo.edit({ improvement: { name: 'Retoque' } }); repo.save(asked('Mejora', ANA));
  let profile = { dir: repo.dir, modeLog: await read(repo) };
  const issuer = await arrancarEmisor();
  let site;
  try {
    const env = H.envBase({ SITE_OIDC_ISSUER: issuer.issuer, SITE_PROFILE_REPO: 'https://git.acme.example/perfil.git', SITE_PROFILE_TOKEN: 't' });
    const { cfg } = require(path.join(H.SITE, 'server.js')).validarConfiguracion(env);
    const sources = H.fuentesFijas({ config: { version: 1, owners: { default: LEAD }, site: { maintainers: [LEAD] }, people: { machines: { 'maq-a': { person: DEV, reported_sha256: null, confirmed_by: LEAD, confirmed_on: '2026-10-01' } } } } });
    sources.clones = () => ({ operaciones: null, perfil: profile });
    const logged = [];
    site = await H.arrancarSitio({ env, fuentes: sources, rutasExtra: PAGE.crearRutas({ cfg, fuentes: sources, live: true, log: (l) => logged.push(l), runsFor: async (ctx) => ({ runs: [], partial: ctx.quien.rol === 'maintainer' }) }) });
    const enter = async (email) => (await H.ingresar(site, issuer, { sub: `s-${email}`, email, email_verified: true })).sesion;
    const lead = await enter(LEAD);
    const get = (where, cookie = lead) => site.pedir(where, { cookie });
    const URL_ = `${PAGE.BASE}/cambios`;
    assert.ok((await get(PAGE.BASE)).texto.includes(`<a href="${URL_}?modo=new-feature">${T('cambiosModos.ver')}</a>`), 'se llega desde los datos del modo');
    assert.ok((await get(PAGE.BASE)).texto.includes(T('gastoModos.parcial')), 'la página pide las ejecuciones de quien la mira');
    const all = await get(URL_);
    assert.strictEqual(all.status, 200);
    assert.ok(all.texto.includes(ANA) && all.texto.includes('Mejora: Nombre, de «Mejora» a «Retoque»'));
    assert.ok(!(await get(`${URL_}?modo=urgent`)).texto.includes(ANA));
    assert.ok((await get(`${URL_}?modo=no-existe`)).texto.includes(ANA), 'uno que no existe muestra todos');
    const dev = await get(URL_, await enter(DEV));
    assert.deepStrictEqual([dev.status, dev.texto.includes(ANA)], [403, false]);
    assert.ok(!/class="ct-error"/.test(all.texto));
    profile = { ...profile, estado: 'sin_red', motivo: 'el perfil no se pudo leer (sin_red)' };
    const old = await get(URL_);
    assert.ok(old.texto.includes(ANA) && old.texto.includes(T('cambiosModos.viejo', { motivo: profile.motivo })), 'si la última bajada falló, la lista vieja lo dice');
    profile = { dir: repo.dir, estado: 'sin_red', motivo: 'el perfil no se pudo leer (sin_red)' };
    const unread = (await get(URL_)).texto;
    assert.ok(unread.includes(T('cambiosModos.sinLeer')) && !unread.includes(T('config.perfilBajando')), 'sin ninguna lectura buena, no dice que se está bajando');
    profile = { dir: repo.dir, estado: 'medido', motivo: null };
    assert.ok((await get(URL_)).texto.includes(T('cambiosModos.ninguno')), 'el repo de ejemplo de la demo no tiene historia');
    profile = { dir: null, estado: 'pendiente', motivo: 'todavía se está bajando' };
    const waiting = await get(URL_);
    assert.deepStrictEqual([waiting.status, waiting.texto.includes('todavía se está bajando')], [200, true]);
    profile = { dir: repo.dir, modeLog: { entries: [{ who: null }] } };
    const failed = await get(URL_);
    assert.deepStrictEqual([failed.status, /class="ct-error"/.test(failed.texto), logged.length], [200, true, 1]);
    assert.deepStrictEqual(PAGE.crearRutas({ cfg, fuentes: sources, live: false }).filter((r) => r.path === URL_), [], 'con los modos apagados no hay página');
  } finally { await Promise.allSettled([site, issuer].filter(Boolean).map((s) => s.cerrar())); }
});
