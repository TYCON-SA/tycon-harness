'use strict';
// work-config-log.test.js — el registro de cambios de las reglas y los modos (scripts/lib/work-config-log.js): sale de
// la historia de primer padre de `team-repos.json` en la rama principal, comparando la
// sección antes y después de cada commit; quién lo pidió sale de la marca «— pedido por <quien>» que deja el sitio, con
// cada forma de merge de Azure DevOps y de GitHub (reproducidas en un repo local: sin plataformas reales).
//
// stable-data: sin red; cada prueba arma su repo de git en una temporal, con autores y fechas fijas.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..');
const CLI = path.join(ROOT, 'scripts', 'lib', 'work-config-log.js');
const LOG = () => require(CLI);
const RE = () => require(path.join(ROOT, 'scripts', 'lib', 'rule-editor.js'));
const WR = require(path.join(ROOT, 'scripts', 'lib', 'work-rules.js'));
const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
// git sin las variables de un gancho que lo lance: si no, los commits de la prueba caerían en el repo de quien corre
const { sinGitDelPadre } = require(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js'));

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))); temps.push(d); return d; };
const clone = (o) => JSON.parse(JSON.stringify(o));

const azure = (r) => ({ platform: 'azure', org: 'acme', project: 'Main Project', repo: r });
const github = (r) => ({ platform: 'github', org: 'acme', repo: r });
const goodTeam = (extra = {}) => ({ version: 1, public: github('harness'), profile: azure('team-profile'), operations: azure('team-operations'), ...extra });
const regla = (extra = {}) => ({ version: 1, id: 'mia', name: 'Mía', topic: 'database', params: {}, modes: 'all', adds: ['reviewers'],
  skippable: false, state: 'applied', source: 'org', ...extra });

/**
 * Un repo del perfil de prueba. `commit(doc, mensaje, { autor, fecha, padres })` escribe `team-repos.json` (un texto va
 * tal cual) y deja un commit con esos padres (por defecto, la punta) y lo pone en la punta de `main`; `rama(doc, mensaje)`
 * deja un commit colgado de la punta sin moverla (el de la rama de un pedido).
 */
function perfil() {
  const dir = tmp('work-config-log-');
  let n = 0;
  const git = (args, env = {}) => {
    const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: sinGitDelPadre(env) });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git(['init', '-q', '-b', 'main']);
  const arbol = (doc) => {
    fs.writeFileSync(path.join(dir, 'team-repos.json'), typeof doc === 'string' ? doc : JSON.stringify(doc, null, 2));
    git(['add', 'team-repos.json']);
    return git(['write-tree']);
  };
  const crear = (doc, mensaje, { autor = 'Ana Gómez', fecha, padres } = {}) => {
    n += 1;
    const cuando = fecha || `2026-12-0${Math.min(9, n)}T10:00:00Z`;
    const env = { GIT_AUTHOR_NAME: autor, GIT_AUTHOR_EMAIL: 'ana@example.com', GIT_COMMITTER_NAME: autor, GIT_COMMITTER_EMAIL: 'ana@example.com',
      GIT_AUTHOR_DATE: cuando, GIT_COMMITTER_DATE: cuando };
    const tree = arbol(doc);
    const punta = spawnSync('git', ['-C', dir, 'rev-parse', '-q', '--verify', 'HEAD'], { encoding: 'utf8', env: sinGitDelPadre() }).stdout.trim();
    const ps = padres || (punta ? [punta] : []);
    const [asunto, ...cuerpo] = mensaje.split('\n\n');
    return git(['commit-tree', tree, ...ps.flatMap((p) => ['-p', p]), '-m', asunto, ...(cuerpo.length ? ['-m', cuerpo.join('\n\n')] : [])], env);
  };
  const mover = (sha) => git(['reset', '-q', '--hard', sha]);
  return {
    dir,
    commit: (doc, mensaje, o = {}) => { const sha = crear(doc, mensaje, o); mover(sha); return sha; },
    rama: (doc, mensaje, o = {}) => { const punta = git(['rev-parse', 'HEAD']); const sha = crear(doc, mensaje, o); arbol(JSON.parse(git(['show', `${punta}:team-repos.json`]))); return sha; },
    punta: () => git(['rev-parse', 'HEAD']),
  };
}
const resumen = (e) => ({ via: e.via, quien: e.quien, cambios: e.cambios.map((c) => `${c.id}:${c.accion}`) });

test('T16 WorkConfigLog_LeeLaHistoria @story-9.17 @ac-16', () => {
  const p = perfil();
  const base = goodTeam();
  p.commit(base, 'base');
  const conMia = RE().applyDraft({ doc: base, action: 'save', rule: regla() });
  const c1 = p.commit(conMia, 'agrega mia');
  const salteable = RE().applyDraft({ doc: conMia, action: 'save', rule: regla({ skippable: true }) });
  const c2 = p.commit(salteable, 'mia se puede saltear');
  p.commit({ ...salteable, models: { reviewers: 'balanced' } }, 'cambia los modelos');
  const borrada = RE().applyDraft({ doc: { ...salteable, models: { reviewers: 'balanced' } }, action: 'remove', rule: 'mia' });
  const c4 = p.commit(borrada, 'borra mia');
  const log = LOG().readLog({ repoDir: p.dir, section: 'work_rules' });
  assert.deepEqual(log.map(resumen), [
    { via: 'a mano', quien: 'Ana Gómez', cambios: ['mia:borrada'] },
    { via: 'a mano', quien: 'Ana Gómez', cambios: ['mia:editada'] },
    { via: 'a mano', quien: 'Ana Gómez', cambios: ['mia:agregada'] },
  ], 'el de los modelos no deja entrada, y escribir las de fábrica en el primer guardado no es un cambio');
  assert.deepEqual(log.map((e) => e.commit), [c4, c2, c1]);
  assert.deepEqual(log[1].cambios[0].campos, [{ clave: 'skippable', antes: false, despues: true }]);
  assert.deepEqual(log[0].cambios[0].campos, [{ clave: 'state', antes: 'applied', despues: 'removed' }]);
  assert.equal(log[2].cuando, '2026-12-02T10:00:00.000Z', 'la fecha del commit en la rama principal');
  for (const e of log) assert.deepEqual(Object.keys(e).sort(), ['cambios', 'commit', 'cuando', 'quien', 'seccion', 'via']);
  // volver a poner una borrada, y aplicar una sugerida
  const vuelta = RE().applyDraft({ doc: borrada, action: 'restore', rule: 'mia' });
  p.commit(vuelta, 'vuelve mia');
  const sugerida = clone(vuelta);
  delete sugerida.work_rules.tamano;
  sugerida.work_rules_factory_baseline = sugerida.work_rules_factory_baseline.filter((x) => x !== 'tamano');
  p.commit(sugerida, 'tamano queda sugerida');
  p.commit(RE().applyDraft({ doc: sugerida, action: 'apply-suggested', rule: 'tamano' }), 'aplica tamano');
  assert.deepEqual(LOG().readLog({ repoDir: p.dir, section: 'work_rules' }).slice(0, 3).map((e) => e.cambios.map((c) => `${c.id}:${c.accion}`)),
    [['tamano:aplicada'], ['tamano:editada'], ['mia:vuelta']]);
  // los modos, con la misma lectura
  const mio = { ...clone(WM.FACTORY_MODES.find((m) => m.id === 'improvement')), id: 'mio', name: 'Mío' };
  const conModo = { ...JSON.parse(fs.readFileSync(path.join(p.dir, 'team-repos.json'), 'utf8')), work_modes: { mio } };
  p.commit(conModo, 'agrega el modo mio');
  const otroNombre = clone(conModo);
  otroNombre.work_modes.mio.name = 'Mío de verdad';
  otroNombre.work_modes.mio.steps.reviewers.on = false;
  p.commit(otroNombre, 'renombra mio');
  const modos = LOG().readLog({ repoDir: p.dir, section: 'work_modes' });
  assert.deepEqual(modos.map((e) => e.cambios.map((c) => `${c.id}:${c.accion}`)), [['mio:editada'], ['mio:agregada']]);
  assert.deepEqual(modos[0].cambios[0].campos, [{ clave: 'name', antes: 'Mío', despues: 'Mío de verdad' }, { clave: 'steps.reviewers.on', antes: true, despues: false }]);
  assert.ok(modos.every((e) => e.seccion === 'work_modes'));
  // sin sección pedida, las dos; con `since`, sólo lo de esa fecha en adelante
  assert.equal(LOG().readLog({ repoDir: p.dir }).length, 8);
  assert.equal(LOG().readLog({ repoDir: p.dir, section: 'work_rules', since: '2026-12-05' }).length, 4);
});

test('T17 WorkConfigLog_Quien @story-9.17 @ac-17', () => {
  const p = perfil();
  let doc = goodTeam();
  p.commit(doc, 'base');
  let n = 0;
  /** El documento siguiente: la regla `mia` con otro nombre. */
  const siguiente = () => { n += 1; doc = RE().applyDraft({ doc, action: 'save', rule: regla({ name: `Mía ${n}` }) }); return doc; };
  const titulo = (quien) => `Reglas: guardar mia — pedido por ${quien}`;
  const formas = [];
  // un commit directo con el título (un rebase o un avance rápido)
  formas.push(['rebase', 'a@acme.example', p.commit(siguiente(), titulo('a@acme.example'))]);
  // Azure DevOps, merge: «Merged PR N: <título>», con el commit del sitio como segundo padre
  let rama = p.rama(siguiente(), titulo('b@acme.example'));
  formas.push(['azure merge', 'b@acme.example', p.commit(doc, `Merged PR 7: ${titulo('b@acme.example')}`, { padres: [p.punta(), rama] })]);
  // Azure DevOps, squash: un solo padre, con el mismo asunto
  formas.push(['azure squash', 'c@acme.example', p.commit(siguiente(), `Merged PR 8: ${titulo('c@acme.example')}`)]);
  // Azure DevOps, completado por el sitio: el mensaje que manda aplicarPedido
  rama = p.rama(siguiente(), titulo('d@acme.example'));
  formas.push(['azure auto_apply', 'd@acme.example', p.commit(doc, `${titulo('d@acme.example')} (aplicado por el sitio)`, { padres: [p.punta(), rama] })]);
  // GitHub, merge: el título va en el cuerpo
  rama = p.rama(siguiente(), titulo('e@acme.example'));
  formas.push(['github merge', 'e@acme.example', p.commit(doc, `Merge pull request #9 from acme/team-config/repos-1\n\n${titulo('e@acme.example')}`, { padres: [p.punta(), rama] })]);
  // GitHub, squash: «<título> (#N)»
  formas.push(['github squash', 'f@acme.example', p.commit(siguiente(), `${titulo('f@acme.example')} (#10)`)]);
  // GitHub, completado por el sitio: el commit_title que manda aplicarEnGithub
  rama = p.rama(siguiente(), titulo('g@acme.example'));
  formas.push(['github auto_apply', 'g@acme.example', p.commit(doc, `${titulo('g@acme.example')} (aplicado por el sitio)`, { padres: [p.punta(), rama] })]);
  // un merge cuyo mensaje no trae el título: la marca está en el commit que trae
  rama = p.rama(siguiente(), titulo('h@acme.example'));
  formas.push(['merge sin título', 'h@acme.example', p.commit(doc, "Merge branch 'team-config/repos-2'", { padres: [p.punta(), rama] })]);
  // a mano, sin la marca
  const aMano = p.commit(siguiente(), 'cambio la regla a mano', { autor: 'Beto Ruiz' });
  // un team-repos.json roto, y el arreglo después
  const roto = p.commit('{ "version": 1, "work_rules": ', 'se rompió el archivo', { autor: 'Ceci Paz' });
  const arreglo = p.commit(siguiente(), 'arreglo el archivo', { autor: 'Ceci Paz' });

  const log = LOG().readLog({ repoDir: p.dir, section: 'work_rules' });
  const de = (sha) => log.find((e) => e.commit === sha);
  for (const [forma, quien, sha] of formas) {
    assert.ok(de(sha), `${forma}: tiene su entrada`);
    assert.deepEqual([de(sha).via, de(sha).quien], ['sitio', quien], forma);
    assert.deepEqual(de(sha).cambios.map((c) => `${c.id}:${c.accion}`), ['mia:' + (forma === 'rebase' ? 'agregada' : 'editada')], forma);
  }
  assert.deepEqual([de(aMano).via, de(aMano).quien], ['a mano', 'Beto Ruiz']);
  assert.deepEqual([de(roto).via, de(roto).quien, de(roto).error, de(roto).cambios], ['a mano', 'Ceci Paz', 'no se pudo leer este cambio', []]);
  // después del roto, el arreglo se compara con lo último que se pudo leer
  assert.deepEqual(de(arreglo).cambios.map((c) => `${c.id}:${c.accion}`), ['mia:editada']);
  assert.deepEqual(de(arreglo).cambios[0].campos, [{ clave: 'name', antes: 'Mía 9', despues: 'Mía 10' }]);
  // la historia es la de primer padre: los commits de las ramas de los pedidos no dejan entrada propia
  assert.equal(log.length, formas.length + 3);
});

test('T16 WorkConfigLog_LoQueNoSeLeyo_NuncaEsSinCambios @story-9.17 @ac-16', () => {
  // un repo sin commits no tiene historia: sin cambios, y no es un error
  const vacio = tmp('work-config-log-sin-commits-');
  assert.equal(spawnSync('git', ['-C', vacio, 'init', '-q', '-b', 'main'], { env: sinGitDelPadre() }).status, 0);
  assert.deepEqual(LOG().readLog({ repoDir: vacio }), []);
  const p = perfil();
  p.commit(goodTeam(), 'base');
  // una referencia que no resuelve, en un repo con historia, no es «sin cambios»
  assert.throws(() => LOG().readLog({ repoDir: p.dir, ref: 'master' }), /no se pudo leer la referencia «master»/);
  // un JSON válido que no es un objeto es un archivo roto, no un archivo ausente
  const nulo = p.commit('null', 'quedó null', { autor: 'Ceci Paz' });
  const lista = p.commit('[]', 'quedó una lista', { autor: 'Ceci Paz' });
  p.commit(goodTeam(), 'vuelve el archivo', { autor: 'Ceci Paz' });
  // el nombre de una regla es texto libre: la marca que vale es la última del renglón
  const doble = p.commit(RE().applyDraft({ doc: goodTeam(), action: 'save', rule: regla({ name: 'Ojo — pedido por nadie' }) }),
    'Reglas: guardar Ojo — pedido por nadie — pedido por a@acme.example');
  // un merge sin la marca cuyos commits traídos no se pueden leer: quién no se midió
  const rama = p.rama(RE().applyDraft({ doc: goodTeam(), action: 'save', rule: regla({ name: 'Otra' }) }), 'Reglas: guardar mia — pedido por b@acme.example');
  const merge = p.commit(RE().applyDraft({ doc: goodTeam(), action: 'save', rule: regla({ name: 'Otra' }) }), "Merge branch 'team-config/repos-3'", { padres: [p.punta(), rama] });
  const real = (dir, args) => {
    const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: sinGitDelPadre() });
    return { status: r.status, out: r.stdout || '', err: r.stderr || '' };
  };
  const sinTraidos = (dir, args) => (args[0] === 'log' && args.some((a) => a.includes('..')) ? { status: 128, out: '', err: 'fatal: bad object' } : real(dir, args));
  const log = LOG().readLog({ repoDir: p.dir, section: 'work_rules', git: sinTraidos });
  const de = (sha) => log.find((e) => e.commit === sha);
  for (const sha of [nulo, lista]) assert.deepEqual([de(sha).error, de(sha).cambios], ['no se pudo leer este cambio', []], sha);
  assert.deepEqual([de(doble).via, de(doble).quien], ['sitio', 'a@acme.example']);
  assert.deepEqual([de(merge).via, de(merge).quien], ['no medido', null]);
  assert.match(de(merge).quienNoMedido, /no se pudieron leer los commits que trae el merge/);
  // con git sin fallas, el mismo merge sale del sitio
  assert.equal(LOG().readLog({ repoDir: p.dir, section: 'work_rules' }).find((e) => e.commit === merge).quien, 'b@acme.example');
  // la línea de comandos lo dice
  const texto = spawnSync(process.execPath, [CLI, '--repo', vacio], { encoding: 'utf8', env: sinGitDelPadre() });
  assert.equal(texto.status, 0, texto.stderr);
});

test('T16 WorkConfigLog_ClonSuperficial_NoEsSinCambios @story-9.17 @ac-16', () => {
  const p = perfil();
  p.commit(goodTeam(), 'perfil inicial');
  p.commit(RE().applyDraft({ doc: goodTeam(), action: 'save', rule: regla() }), 'Reglas: guardar mia — pedido por a@acme.example');
  p.commit(RE().applyDraft({ doc: goodTeam(), action: 'save', rule: regla({ name: 'Mía 2' }) }), 'Reglas: editar mia — pedido por b@acme.example');
  // un clon de un solo commit no trae los anteriores: no se sabe qué cambió, así que se dice, no se da la lista corta
  const clonar = (extra) => {
    const copia = tmp('work-config-log-clon-');
    const r = spawnSync('git', ['clone', '-q', ...extra, pathToFileURL(p.dir).href, copia], { encoding: 'utf8', env: sinGitDelPadre() });
    assert.equal(r.status, 0, r.stderr);
    return copia;
  };
  const corta = clonar(['--depth', '1']);
  assert.throws(() => LOG().readLog({ repoDir: corta, section: 'work_rules' }), /es un clon superficial/);
  const cli = spawnSync(process.execPath, [CLI, '--repo', corta], { encoding: 'utf8', env: sinGitDelPadre() });
  assert.equal(cli.status, 3, cli.stdout + cli.stderr);
  assert.match(cli.stderr + cli.stdout, /clon superficial/);
  // el mismo clon entero por la misma vía lee las dos entradas: la diferencia es la profundidad
  const entera = LOG().readLog({ repoDir: clonar([]), section: 'work_rules' });
  assert.deepEqual(entera.map((e) => [e.quien, e.cambios.map((c) => c.accion).join()]), [['b@acme.example', 'editada'], ['a@acme.example', 'agregada']]);
});

test('T16 WorkConfigLog_GitEnCastellano_YSinCarpeta @story-9.17 @ac-16', () => {
  const p = perfil();
  p.commit(goodTeam(), 'perfil inicial');
  p.commit(RE().applyDraft({ doc: goodTeam(), action: 'save', rule: regla() }), 'Reglas: guardar mia — pedido por a@acme.example');
  // un commit que saca team-repos.json: las reglas vuelven a las de fábrica, así que la propia queda borrada
  const env = { ...sinGitDelPadre(), GIT_AUTHOR_NAME: 'Beto Ruiz', GIT_AUTHOR_EMAIL: 'b@example.com', GIT_COMMITTER_NAME: 'Beto Ruiz', GIT_COMMITTER_EMAIL: 'b@example.com' };
  const g = (args) => { const r = spawnSync('git', ['-C', p.dir, ...args], { encoding: 'utf8', env }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  g(['rm', '-q', 'team-repos.json']);
  const sinArchivo = g(['commit-tree', g(['write-tree']), '-p', p.punta(), '-m', 'saco el perfil de reglas']);
  g(['reset', '-q', '--hard', sinArchivo]);
  // el git de otra máquina dice sus errores en castellano: el resultado no puede depender del idioma
  const real = (dir, args) => { const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: sinGitDelPadre() }); return { status: r.status, out: r.stdout || '', err: r.stderr || '' }; };
  const enCastellano = (dir, args) => {
    const r = real(dir, args);
    return r.status === 0 ? r : { ...r, err: "fatal: la ruta 'team-repos.json' no existe en 'HEAD'\n" };
  };
  for (const git of [real, enCastellano]) {
    const e = LOG().readLog({ repoDir: p.dir, section: 'work_rules', git }).find((x) => x.commit === sinArchivo);
    assert.equal(e.error, undefined, git.name);
    assert.deepEqual(e.cambios.map((c) => `${c.id}:${c.accion}`), ['mia:borrada'], git.name);
  }
  // sin la carpeta del perfil no se lee la del proceso
  for (const repoDir of [undefined, '', '   ']) assert.throws(() => LOG().readLog({ repoDir, section: 'work_rules' }), /falta la carpeta del perfil/);
});

test('T16 WorkConfigLog_ReordenarNoEsCambiar_YLaReversion @story-9.17 @ac-16', () => {
  const p = perfil();
  const conMia = RE().applyDraft({ doc: goodTeam(), action: 'save', rule: regla({ topic: 'folder', params: [{ repo: 'portal', glob: 'src/**' }] }) });
  p.commit(conMia, 'Reglas: guardar mia — pedido por a@acme.example');
  // el mismo contenido con las claves en otro orden (un formateador, `jq -S`): no hay cambio
  const ordenar = (v) => (Array.isArray(v) ? v.map(ordenar) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, ordenar(v[k])])) : v);
  const reordenado = p.commit(ordenar(conMia), 'formateo el archivo', { autor: 'Beto Ruiz' });
  // la reversión a mano de un pedido del sitio es de quien la hizo, no de quien pidió el original
  const editado = RE().applyDraft({ doc: conMia, action: 'save', rule: regla({ name: 'Mía 2', topic: 'folder', params: [{ repo: 'portal', glob: 'src/**' }] }) });
  p.commit(editado, 'Reglas: editar mia — pedido por b@acme.example');
  const revertido = p.commit(conMia, 'Revert "Reglas: editar mia — pedido por b@acme.example"\n\nThis reverts commit abc.', { autor: 'Carla Paz' });
  const revertidoSquash = p.commit(editado, 'Revert "Revert "Reglas: editar mia — pedido por b@acme.example"" (#14)', { autor: 'Carla Paz' });
  // la reversión de Azure DevOps, una cita a mano del título y una reversión dicha en el cuerpo
  const ado = p.commit(conMia, 'Merged PR 21: Revert "Merged PR 7: Reglas: editar mia — pedido por b@acme.example"', { autor: 'Carla Paz' });
  const cita = p.commit(editado, 'Vuelvo atrás «Reglas: editar mia — pedido por b@acme.example» porque rompía cobranzas', { autor: 'Carla Paz' });
  const cuerpo = p.commit(conMia, 'Arreglo de reglas\n\nReverts acme/team-profile#7 (Revert "Reglas: editar mia — pedido por b@acme.example")', { autor: 'Carla Paz' });
  // una cita con comillas simples, o sin comillas y con más texto detrás: lo que queda no es una sola palabra
  const simples = p.commit(editado, "Deshago 'Reglas: editar mia — pedido por b@acme.example'", { autor: 'Carla Paz' });
  const conColita = p.commit(conMia, 'Deshago Reglas: editar mia — pedido por b@acme.example, rompía cobranzas', { autor: 'Carla Paz' });
  // un signo pegado al correo: un dominio termina en una letra o un número
  const conPunto = p.commit(editado, 'Deshago Reglas: editar mia — pedido por b@acme.example.', { autor: 'Carla Paz' });
  const conCorchete = p.commit(conMia, 'Deshago [Reglas: editar mia — pedido por b@acme.example]', { autor: 'Carla Paz' });
  // un correo con apóstrofo sigue siendo del sitio
  const apostrofo = p.commit(editado, "Reglas: editar mia — pedido por o'brien@acme.example (aplicado por el sitio)");
  // un dominio escrito en su alfabeto puede terminar en una marca (un signo vocálico), y sigue siendo del sitio
  const bengali = p.commit(conMia, 'Reglas: editar mia — pedido por ana@example.বাংলা (aplicado por el sitio)');
  const log = LOG().readLog({ repoDir: p.dir, section: 'work_rules' });
  assert.equal(log.find((e) => e.commit === reordenado), undefined, 'reordenar las claves no deja entrada');
  assert.deepEqual((({ via, quien }) => [via, quien])(log.find((x) => x.commit === apostrofo)), ['sitio', "o'brien@acme.example"]);
  assert.deepEqual((({ via, quien }) => [via, quien])(log.find((x) => x.commit === bengali)), ['sitio', 'ana@example.বাংলা']);
  for (const sha of [revertido, revertidoSquash, ado, cita, cuerpo, simples, conColita, conPunto, conCorchete]) {
    const e = log.find((x) => x.commit === sha);
    assert.deepEqual([e.via, e.quien], ['a mano', 'Carla Paz'], sha);
  }
});

test('T17 WorkConfigLog_Cli_Salidas @story-9.17 @ac-17', () => {
  const p = perfil();
  p.commit(goodTeam(), 'base');
  p.commit(RE().applyDraft({ doc: goodTeam(), action: 'save', rule: regla() }), 'Reglas: guardar mia — pedido por a@acme.example');
  const correr = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: sinGitDelPadre() });
  const json = correr('--repo', p.dir, '--section', 'work_rules', '--json');
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).map((e) => [e.via, e.quien]), [['sitio', 'a@acme.example']]);
  const texto = correr('--repo', p.dir);
  assert.equal(texto.status, 0, texto.stderr);
  assert.match(texto.stdout, /a@acme\.example \(desde el sitio\).*mia: agregada/s);
  const sinHistoria = correr('--repo', tmp('work-config-log-vacio-'));
  assert.equal(sinHistoria.status, 3);
  assert.match(sinHistoria.stderr, /no medido/);
  for (const malos of [[], ['--repo'], ['--repo', p.dir, '--section', 'models'], ['--repo', p.dir, '--since', 'ayer'], ['--repo', p.dir, '--unknown']]) {
    assert.equal(correr(...malos).status, 2, malos.join(' '));
  }
});
