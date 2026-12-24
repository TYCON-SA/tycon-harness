'use strict';

/**
 * new-names.test.js — el freno de nombres reales nuevos en lo que se publica.
 *
 * Lo que no se puede perder:
 *   · Que en el clon del repo público un commit que mete un nombre de la lista de la máquina no se cree, y que el
 *     mensaje diga dónde y la categoría, nunca el nombre (T79).
 *   · Que no frene lo que ya estaba: retocar, mover o renombrar una línea que ya tenía el nombre.
 *   · Que en el repo de mantenimiento adelgazado diga «no aplica» y deje pasar, y que cualquier otro árbol con la lista o
 *     el perfil del equipo sea «no pude mirar»: nunca un verde callado.
 *   · Que «no pude mirar» frene, y que apagado lo diga en cada commit.
 *
 * Arma en un temporal clones DE LABORATORIO con git de verdad y listas SINTÉTICAS (AcmeCorp, Globex, Initech,
 * Vandelay…): nunca lee la lista de denegación real, que es privada. Los registros van a una HOME temporal.
 */


const test = require('./lib/suite-parts.js').test;   // se corre por partes: lib/suite-parts.js
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const NEW_NAMES = path.join(RAIZ, 'scripts', 'publishing', 'new-names.js');
// el guion de los controles del pre-commit según el layout: `.githooks/pre-commit` sólo llama a
// `.githooks/pre-commit-checks`, que es el de verdad (lo elige scripts/tests/lib/pre-commit-hook.js)
const { preCommitHook } = require('./lib/pre-commit-hook.js');
const HOOK = preCommitHook('harness', RAIZ);

// ── git del laboratorio: sin la configuración de la máquina ni las variables que git le pasa a sus hooks ───────
function cleanEnv(extra = {}) {
  const e = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('GIT_') && !k.startsWith('TYCON_')) e[k] = v;
  return {
    ...e, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Lab', GIT_AUTHOR_EMAIL: 'lab@example.com', GIT_COMMITTER_NAME: 'Lab', GIT_COMMITTER_EMAIL: 'lab@example.com',
    ...extra,
  };
}
function git(dir, args, { tolerate = false } = {}) {
  const r = spawnSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', ...args], { env: cleanEnv(), encoding: 'utf8' });
  if (r.status !== 0 && !tolerate) throw new Error(`git ${args.join(' ')} (${dir}): ${r.stderr}`);
  return tolerate ? r : r.stdout.trim();
}
function write(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    if (content === null) { fs.rmSync(abs, { recursive: true, force: true }); continue; }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`);
  }
}
const stage = (repo, files) => { write(repo, files); git(repo, ['add', '-A']); };
const commit = (repo, msg) => { git(repo, ['commit', '-q', '-m', msg]); return git(repo, ['rev-parse', 'HEAD']); };
const clone = (x) => JSON.parse(JSON.stringify(x));

const DENIED = {
  terminos: [
    { patron: 'AcmeCorp', categoria: 'cliente', palabra: true },
    { patron: 'Globex', categoria: 'cliente', palabra: true },
    { patron: 'Initech', categoria: 'cliente', palabra: true },
    { patron: 'Vandelay', categoria: 'persona', palabra: true },
  ],
  permitidos: [{ archivo: 'guides/permitido.md', patron: '^Initech$', motivo: 'prueba: una excepción que ya estaba' }],
};

const agent = (name, body) => `---\nname: ${name}\ndescription: Revisor de laboratorio\n---\n\n${body}\n`;

// ── el árbol del equipo de laboratorio: el perfil y la lista; cada prueba trabaja sobre su copia ──────────────────
let template = null;
function buildTemplate() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'new-names-template-'));
  const arnes = path.join(dir, 'arnes');
  const skills = path.join(dir, 'agent-skills');
  for (const d of [arnes, skills]) { fs.mkdirSync(d, { recursive: true }); git(d, ['init', '-q', '-b', 'main']); }
  write(arnes, {
    'README.md': '# Arnés de laboratorio\n',
    'scripts/publishing/denylist.json': DENIED,
    'guides/x.md': '# Guía\n\nPrimera línea.\nSegunda línea.\n',
    'guides/permitido.md': '# Permitido\n',
    'perfil-equipo.json': '{}\n',
  });
  git(arnes, ['add', '-A']); commit(arnes, 'la configuración');
  write(skills, { 'skills/tycon-x/SKILL.md': '# Skill\n', 'README.md': '# Interno\n' });
  git(skills, ['add', '-A']); commit(skills, 'base');
  return { dir };
}

const created = [];
function lab() {
  if (!template) template = buildTemplate();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'new-names-'));
  created.push(dir);
  fs.cpSync(template.dir, dir, { recursive: true });
  fs.mkdirSync(path.join(dir, 'home'));
  return { dir, arnes: path.join(dir, 'arnes'), skills: path.join(dir, 'agent-skills'), home: path.join(dir, 'home') };
}

/** Corre el freno como lo corre el hook: parado en el repo, con el otro repo y la HOME del laboratorio. */
function brake(l, { repo = l.arnes, args = [], env = {} } = {}) {
  const r = spawnSync(process.execPath, [NEW_NAMES, '--repo', repo, ...args], {
    cwd: repo, encoding: 'utf8',
    env: cleanEnv({ TYCON_GUIDES_DIR: l.arnes, TYCON_SKILLS_DIR: l.skills, HOME: l.home, ...env }),
  });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, stdout: r.stdout || '', stderr: r.stderr || '' };
}
const resetLab = (repo) => { git(repo, ['reset', '-q', '--hard']); git(repo, ['clean', '-qfd']); };
const withNameText = '# Guía\n\nPrimera línea.\nLo usa AcmeCorp.\n';

// ── el repo de mantenimiento adelgazado: no publica nada por copia ──────────────────────────────────────────────
// Lo que viaja al público se escribe y se mira en el repo público. Acá el freno lo dice y deja pasar, lo stageado y por
// rango, aunque el árbol traiga la lista y un nombre de ella.
test('NewNames_ThinRepo_NotApplicable_StagedAndRange', () => {
  const l = lab();
  write(l.arnes, { '.tycon/internal-forms.json': { layout: 'thin', own: {} } });
  git(l.arnes, ['add', '-A']); commit(l.arnes, 'el repo adelgazado');
  stage(l.arnes, { 'guides/x.md': withNameText });
  let r = brake(l);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /no aplica en el repo de mantenimiento adelgazado/);
  commit(l.arnes, 'un nombre en lo propio');
  r = brake(l, { args: ['--range', 'HEAD~1...HEAD', '--json'] });
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(JSON.parse(r.stdout).outcome, 'not-applicable');
  r = brake(l, { args: ['--range', 'HEAD~1...HEAD', '--source', 'agent-skills'] });
  assert.strictEqual(r.code, 0, r.out);
  // una lista del adelgazado que no dice «thin» no es el adelgazado: el árbol del equipo sigue siendo «no pude mirar»
  stage(l.arnes, { '.tycon/internal-forms.json': { layout: 'full' } }); commit(l.arnes, 'ya no es el adelgazado');
  stage(l.arnes, { 'guides/otra.md': withNameText });
  r = brake(l);
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /no pude mirar[^\n]*perfil-equipo\.json/);
});

// ── la marca del adelgazado que llega con el mismo cambio no cuenta ──────────────────────────────────────────────
// Se lee del commit de antes: un árbol del equipo no pasa a «no aplica» con sólo agregar la marca junto al nombre, ni
// al commitear (lo stageado) ni por rango.
test('NewNames_ThinMarkArrivingWithTheChange_DoesNotSilence', () => {
  const l = lab();
  stage(l.arnes, { '.tycon/internal-forms.json': { layout: 'thin', own: {} }, 'guides/x.md': withNameText });
  let r = brake(l);
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /no pude mirar[^\n]*perfil-equipo\.json/);
  commit(l.arnes, 'la marca y un nombre juntos');
  r = brake(l, { args: ['--range', 'HEAD~1...HEAD', '--json'] });
  assert.doesNotMatch(r.stdout, /"outcome":\s*"not-applicable"/, r.out);
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /perfil-equipo\.json/);
  // una marca que está en el commit de antes y no se lee: «no pude mirar» con el archivo, nunca un verde
  write(l.arnes, { '.tycon/internal-forms.json': '{ roto' }); git(l.arnes, ['add', '-A']); commit(l.arnes, 'la marca rota');
  stage(l.arnes, { 'guides/y.md': withNameText });
  r = brake(l);
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /internal-forms\.json[^\n]*no es JSON válido/);
});

// ── el árbol del equipo (el perfil o la lista, sin ser el público ni el adelgazado): no sé qué se publica ──────────
test('NewNames_TeamTree_CouldNotLook_NamesWhatItCarries', () => {
  const l = lab();
  stage(l.arnes, { 'guides/x.md': withNameText });
  let r = brake(l);
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /no pude mirar[^\n]*perfil-equipo\.json[^\n]*no sé qué se publica/);
  assert.match(r.out, /el commit no se crea/);
  // por rango, lo mismo
  commit(l.arnes, 'un nombre');
  r = brake(l, { args: ['--range', 'HEAD~1...HEAD'] });
  assert.strictEqual(r.code, 2, r.out);
  // sin el perfil, la lista sola también: un árbol que la trae no es un laboratorio
  git(l.arnes, ['rm', '-q', 'perfil-equipo.json']); commit(l.arnes, 'sin el perfil');
  stage(l.arnes, { 'guides/y.md': withNameText });
  r = brake(l);
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /no pude mirar[^\n]*scripts\/publishing\/denylist\.json/);
  // y el perfil con su nombre de hoy (team-profile.json) dice cuál trae
  resetLab(l.arnes);
  write(l.arnes, { 'team-profile.json': '{}\n' });
  stage(l.arnes, { 'guides/y.md': withNameText });
  r = brake(l);
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /no pude mirar[^\n]*team-profile\.json/);
});

// ── los nombres pegados a un identificador (`<Término>Backend`): el borde de palabra los dejaría pasar ──────────
test('NewNames_GluedNames_PrefixForAll_AnyPositionWithoutCase_AllowanceByFileAndIdentifier', () => {
  const { nombresPegados } = require(NEW_NAMES);
  const terms = [{ patron: 'Acme', categoria: 'cliente', palabra: true }, { patron: 'ZQ', categoria: 'cliente', palabra: true, mayusculas: true }];
  const found = (text, permitidos) => nombresPegados([['guides/x.md', text]], terms, permitidos).map((h) => [h.linea, h.identificador]);
  assert.deepStrictEqual(found('Uno.\nEl AcmeBackend y el ProjectAcme.\n'), [[2, 'AcmeBackend'], [2, 'ProjectAcme']]);
  assert.deepStrictEqual(found('Lo usa Acme.\n'), [], 'suelto no es pegado: ése lo ve el detector');
  assert.deepStrictEqual(found('ZQService y zqservice y ElZQ.\n'), [[1, 'ZQService']], 'el que distingue caja, sólo como prefijo');
  const permitidos = [{ archivo: /^guides\/x\.md$/, patron: /^AcmeBackend$/ }];
  assert.deepStrictEqual(found('AcmeBackend y AcmeFront.\n', permitidos), [[1, 'AcmeFront']], 'la excepción vale para ese archivo y ese identificador');
});


test('NewNames_PublicCopyLabAndProfile', () => {
  const l = lab();
  const mini = (name, { profile = false, script = false } = {}) => {
    const repo = path.join(l.dir, name);
    fs.mkdirSync(path.join(repo, '.githooks'), { recursive: true });
    fs.copyFileSync(HOOK, path.join(repo, '.githooks', 'pre-commit'));
    if (profile) write(repo, { 'perfil-equipo.json': '{}\n' });
    if (script) {
      // el freno, el exportador y el detector, en su carpeta
      for (const f of ['publishing/new-names.js', 'publishing/export.js', 'publishing/detector.js']) {
        fs.mkdirSync(path.dirname(path.join(repo, 'scripts', f)), { recursive: true });
        fs.copyFileSync(path.join(RAIZ, 'scripts', f), path.join(repo, 'scripts', f));
      }
      fs.cpSync(path.join(RAIZ, 'scripts', 'lib'), path.join(repo, 'scripts', 'lib'), { recursive: true });
    }
    git(repo, ['init', '-q', '-b', 'main']);
    git(repo, ['add', '-A']); commit(repo, 'base');
    stage(repo, { 'guides/x.txt': 'Lo usa AcmeCorp.\n' });
    const r = spawnSync('bash', [path.join(repo, '.githooks', 'pre-commit')], {
      cwd: repo, encoding: 'utf8', env: cleanEnv({ TYCON_SKILLS_DIR: l.skills, HOME: l.home }),
    });
    return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
  };
  let r = mini('copia-publica');
  assert.strictEqual(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /nombres/i, 'sin lista, sin perfil y sin el guion: no dice nada');
  r = mini('perfil-sin-lista', { profile: true, script: true });
  assert.notStrictEqual(r.code, 0, r.out);
  assert.match(r.out, /no pude mirar/);
  r = mini('perfil-sin-guion', { profile: true });
  assert.notStrictEqual(r.code, 0, r.out);
  assert.match(r.out, /no pude mirar/);
});

// ── T16 ──────────────────────────────────────────────────────────────────────────────────────────────
test('NewNames_Disabled_SaysItEveryTime', () => {
  const l = lab();
  for (const n of [1, 2]) {
    stage(l.arnes, { [`guides/n${n}.md`]: `Lo usa AcmeCorp (${n}).\n` });
    const r = brake(l, { env: { TYCON_NEW_NAMES: '0' } });
    assert.strictEqual(r.code, 0, r.out);
    assert.match(r.out, /apagado[\s\S]*no se miró si entran nombres/i, `commit ${n}`);
    commit(l.arnes, `commit ${n} con el freno apagado`);
  }
});


// ══ T79 — el árbol que ES la forma publicada ═══════════════════════════════════════════════════════════════════
// Quien mantiene commitea en un clon del repo PÚBLICO: ese árbol no trae la lista, la tabla ni el perfil, y si el freno
// callara («ahí no hay lista por diseño»), el nombre se vería recién al empujar, con el commit ya hecho. Acá se arma un
// clon del público DE JUGUETE (trae scripts/setup/public-remotes.json y los guiones; nunca una lista), una máquina de
// laboratorio (HOME y TYCON_HOME propios: la configuración real queda fuera de alcance) y un clon de mantenimiento de
// juguete con una lista SINTÉTICA. Corre el freno del propio clon de juguete, como en el hook: «el arnés desde el que
// corre» es el árbol que se commitea, y su lista —si alguien la planta— no puede valer.
const T79 = 'T79 MaintainerMachine_CommitLooksWithMachineList_DoctorNamesGuard_HooksPathElsewhereWarned_StaleListWarned';
const TYCON_HOME_LIB = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'tycon-home.js'));
const MACHINE_LIST = {
  terminos: [
    { patron: 'AcmeCorp', categoria: 'cliente', palabra: true },
    { patron: 'Vandelay', categoria: 'persona', palabra: true },
  ],
  permitidos: [{ archivo: 'guides/permitido.md', patron: '^AcmeCorp$', motivo: 'prueba: una excepción de la lista de la máquina' }],
};
const LIST_REL = 'scripts/publishing/denylist.json';
const MARK_REL = 'scripts/setup/public-remotes.json';
const withName = '# Guía\n\nPrimera línea.\nLo usa AcmeCorp.\n';

let publishedTemplate = null;
function buildPublishedTemplate() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'new-names-published-template-'));
  created.push(dir);   // se borra al final, con los laboratorios
  const pub = path.join(dir, 'pub');
  // lo que el freno necesita para correr, que la copia publicada trae: sus guiones (el freno, el exportador, el detector),
  // el freno antes de publicar y quien sabe dónde vive el arnés. Nunca un .json de scripts/publishing/ (en el clon del
  // equipo ahí viven la lista y la tabla de verdad). Sin los demás controles del pre-commit: los que no están, no corren.
  fs.cpSync(path.join(RAIZ, 'scripts', 'lib'), path.join(pub, 'scripts', 'lib'), { recursive: true });
  for (const f of ['publishing/new-names.js', 'publishing/export.js', 'publishing/detector.js', 'hooks/public-push-guard.js', 'setup/harness/tycon-home.js']) {
    fs.mkdirSync(path.dirname(path.join(pub, 'scripts', f)), { recursive: true });
    fs.copyFileSync(path.join(RAIZ, 'scripts', f), path.join(pub, 'scripts', f));
  }
  // la regla de rutas, que carga el freno antes de publicar
  fs.mkdirSync(path.join(pub, 'skills', 'tycon-pipeline', 'scripts', 'lib'), { recursive: true });
  for (const f of ['path-shape.js', 'path-resolver.js']) {
    fs.copyFileSync(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', f), path.join(pub, 'skills', 'tycon-pipeline', 'scripts', 'lib', f));
  }
  // el pre-commit como viaja en la copia: el despachador y sus dos guiones
  fs.mkdirSync(path.join(pub, '.githooks'));
  for (const f of fs.readdirSync(path.join(RAIZ, '.githooks'))) {
    fs.copyFileSync(path.join(RAIZ, '.githooks', f), path.join(pub, '.githooks', f));
    fs.chmodSync(path.join(pub, '.githooks', f), 0o755);
  }
  write(pub, {
    [MARK_REL]: { __doc: 'De laboratorio: sólo existe en la copia publicada.', remotes: [] },
    'README.md': '# Copia publicada de laboratorio\n',
    'guides/x.md': '# Guía\n\nPrimera línea.\nSegunda línea.\n',
    'guides/ya-nombra.md': '# Ya nombra\n\nEsto lo usa AcmeCorp desde siempre.\nOtra línea.\n',
    'guides/permitido.md': '# Permitido\n',
    'skills/tycon-x/SKILL.md': '# Skill\n',
    'agents/revisor-nucleo.md': agent('revisor-nucleo', 'Revisa el núcleo.'),
  });
  git(pub, ['init', '-q', '-b', 'main']);
  git(pub, ['add', '-A']); commit(pub, 'la copia publicada');
  const maint = path.join(dir, 'maint');
  write(maint, { [LIST_REL]: MACHINE_LIST, 'README.md': '# Clon de mantenimiento de laboratorio\n' });
  git(maint, ['init', '-q', '-b', 'main']);
  git(maint, ['add', '-A']); commit(maint, 'la lista');
  return { dir };
}
/**
 * Una máquina de laboratorio con su clon del público. `maintainers`: la máquina declara su clon de mantenimiento
 * (`paths.maintainers`); `team`: su arnés instalado (una versión bajada, en TYCON_HOME) trae el perfil del equipo.
 */
function publishedLab({ maintainers = true, team = false } = {}) {
  if (!publishedTemplate) publishedTemplate = buildPublishedTemplate();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'new-names-published-'));
  created.push(dir);
  fs.cpSync(publishedTemplate.dir, dir, { recursive: true });
  const l = { dir, pub: path.join(dir, 'pub'), maint: path.join(dir, 'maint'), home: path.join(dir, 'home'), tycon: path.join(dir, 'tycon') };
  fs.mkdirSync(l.home);
  fs.mkdirSync(l.tycon);
  if (maintainers) write(l.tycon, { 'config.json': { paths: { maintainers: l.maint } } });
  if (team) write(l.tycon, { 'harness/perfil-equipo.json': '{}\n' });
  return l;
}
/** El freno del clon de juguete, como lo corre su hook: parado en el repo, con la máquina del laboratorio. */
function pubBrake(l, { repo = l.pub, args = [], env = {} } = {}) {
  const r = spawnSync(process.execPath, [path.join(repo, 'scripts', 'publishing', 'new-names.js'), '--repo', repo, ...args], {
    cwd: repo, encoding: 'utf8', env: cleanEnv({ HOME: l.home, TYCON_HOME: l.tycon, ...env }),
  });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}
const stateFileOf = (l, name) => [path.join(l.tycon, 'state', name), path.join(l.home, '.claude', '.tycon-pipeline', name)].find((f) => fs.existsSync(f)) || null;
const jsonl = (file) => (file ? fs.readFileSync(file, 'utf8').trim().split('\n').map((x) => JSON.parse(x)) : []);
/** `git commit` de verdad en el clon de juguete, con SU pre-commit cableado (el despachador y sus dos guiones). */
function pubCommit(l, repo, args) {
  const r = spawnSync('git', ['-C', repo, '-c', `core.hooksPath=${path.join(repo, '.githooks')}`, 'commit', '-q', ...args], {
    encoding: 'utf8', env: cleanEnv({ HOME: l.home, TYCON_HOME: l.tycon }),
  });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}
const commitsIn = (repo) => Number(git(repo, ['rev-list', '--count', 'HEAD']));
/** El clon de mantenimiento queda atrás: su rama principal remota conocida trae OTRA lista (un término más). */
function leaveMaintBehind(l) {
  git(l.maint, ['checkout', '-q', '-b', 'adelante']);
  write(l.maint, { [LIST_REL]: { ...MACHINE_LIST, terminos: [...MACHINE_LIST.terminos, { patron: 'Globex', categoria: 'cliente', palabra: true }] } });
  git(l.maint, ['add', '-A']); commit(l.maint, 'un término más');
  git(l.maint, ['update-ref', 'refs/remotes/origin/main', 'adelante']);
  git(l.maint, ['checkout', '-q', 'main']);
}

// --preview: el aviso al escribir (on-publish-write.js) mira igual que el commit y no deja nada en los registros
test('NewNames_Preview_SameVerdict_NoRecord — con --preview el hallazgo es el mismo y no se anota', () => {
  const l = publishedLab();
  stage(l.pub, { 'guides/x.md': withName });
  const r = pubBrake(l, { args: ['--preview'] });
  assert.strictEqual(r.code, 1, `el mismo veredicto que el commit\n${r.out}`);
  assert.match(r.out, /guides\/x\.md:4\b[^\n]*\[cliente\]/, 'archivo, línea y categoría, como en el commit');
  assert.strictEqual(stateFileOf(l, 'new-names.jsonl'), null, 'sin línea de conteos');
  assert.strictEqual(stateFileOf(l, 'frenos.jsonl'), null, 'sin línea en el registro de frenos: un aviso no es un freno');
  // el mismo commit, sin --preview, sí anota (la prueba no pasa con un registro roto)
  assert.strictEqual(pubBrake(l).code, 1);
  assert.strictEqual(jsonl(stateFileOf(l, 'frenos.jsonl')).length, 1);
});

// a
test(`${T79} — a · un término de la lista de la máquina en un archivo cualquiera frena, y dice archivo y línea, no el término`, () => {
  const l = publishedLab();
  stage(l.pub, { 'guides/x.md': withName });
  const r = pubBrake(l);
  assert.strictEqual(r.code, 1, `un hallazgo es 1 (2 es «no pude mirar»)\n${r.out}`);
  assert.match(r.out, /guides\/x\.md:4\b[^\n]*\[cliente\]/, 'archivo, línea y categoría');
  assert.doesNotMatch(r.out, /AcmeCorp|Vandelay/, 'nunca el texto encontrado ni otro término de la lista');
  assert.match(r.out, /permitidos/, 'cómo salir de un freno falso: la excepción con motivo en la lista privada');
  assert.match(r.out, /TYCON_NEW_NAMES=0/, 'y el apagado, que lo dice');
  // deja su línea de conteos: fue el modo de la forma publicada, y de dónde salió la lista (la fuente, nunca su contenido)
  const own = jsonl(stateFileOf(l, 'new-names.jsonl'));
  assert.strictEqual(own.length, 1, JSON.stringify(own));
  assert.strictEqual(own[0].form, 'published');
  assert.strictEqual(own[0].list, 'maintainers');
  assert.strictEqual(own[0].blocked, true);
  assert.strictEqual(own[0].findings.cliente, 1, 'conteos por categoría');
  assert.doesNotMatch(JSON.stringify(own), /AcmeCorp|guides\/x\.md/, 'ni el texto encontrado ni la ruta');
  assert.deepStrictEqual(jsonl(stateFileOf(l, 'frenos.jsonl')).map((x) => [x.freno, x.veredicto]), [['new-names', 'bloqueo']]);
  // el espejo: una línea limpia pasa callada (un freno que rechaza todo también está roto)
  resetLab(l.pub);
  stage(l.pub, { 'guides/x.md': '# Guía\n\nPrimera línea.\nOtra línea limpia.\n' });
  const ok = pubBrake(l);
  assert.strictEqual(ok.code, 0, ok.out);
  assert.strictEqual(ok.out, '', 'limpio: no dice nada');
  // y un término de OTRA categoría, en un archivo que no es una guía
  resetLab(l.pub);
  stage(l.pub, { 'scripts/lib/nuevo.js': "'use strict';\n// lo pidió Vandelay\nmodule.exports = 1;\n" });
  const p = pubBrake(l);
  assert.strictEqual(p.code, 1, p.out);
  assert.match(p.out, /scripts\/lib\/nuevo\.js:2\b[^\n]*\[persona\]/);
});

// b · «no pude mirar» nunca es verde
test(`${T79} — b · la máquina declara su clon de mantenimiento y la lista no está, o no se deja leer: no pude mirar (2)`, () => {
  const l = publishedLab();
  stage(l.pub, { 'guides/x.md': withName });
  // declarada, y ahí no hay lista
  fs.rmSync(path.join(l.maint, LIST_REL));
  let r = pubBrake(l);
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /no pude mirar/);
  assert.match(r.out, /paths\.maintainers/, 'dice qué lugar declarado quedó sin lista');
  // la carpeta declarada no está
  write(l.tycon, { 'config.json': { paths: { maintainers: path.join(l.dir, 'no-existe') } } });
  r = pubBrake(l);
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /no pude mirar/);
  // está y no se deja leer (un término sin categoría): el motivo no cita un pedazo de la lista
  write(l.tycon, { 'config.json': { paths: { maintainers: l.maint } } });
  write(l.maint, { [LIST_REL]: { terminos: [{ patron: 'Umbrellacorp' }] } });
  r = pubBrake(l);
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /no pude mirar/);
  assert.doesNotMatch(r.out, /Umbrellacorp|AcmeCorp/, 'el mensaje no cita la lista privada');
  // la configuración de la máquina no se deja leer: no se sabe dónde declaró la lista
  write(l.maint, { [LIST_REL]: MACHINE_LIST });
  write(l.tycon, { 'config.json': '{ "paths": { "maintainers": ' });
  r = pubBrake(l);
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /no pude mirar/);
  // cada «no pude mirar» queda anotado como un bloqueo
  const brakes = jsonl(stateFileOf(l, 'frenos.jsonl'));
  assert.ok(brakes.length === 4 && brakes.every((x) => x.freno === 'new-names' && x.veredicto === 'bloqueo' && x.regla === 'could-not-look'), JSON.stringify(brakes));
});

// c · sin declarar nada
test(`${T79} — c · sin lista en ningún lugar: la máquina del equipo lo dice en una línea y deja pasar; la de afuera calla`, () => {
  // alguien de afuera con su copia: no hay lista por diseño
  const l = publishedLab({ maintainers: false });
  stage(l.pub, { 'guides/x.md': withName });
  let r = pubBrake(l);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(r.out, '', 'calla');
  assert.strictEqual(stateFileOf(l, 'new-names.jsonl'), null, 'y no deja registro');
  // la misma máquina con el arnés instalado del equipo, en sus dos formas: una versión bajada, y un clon
  const installed = { release: path.join(l.tycon, 'harness'), clone: TYCON_HOME_LIB.placePath(l.home) };
  for (const team of ['release', 'clone']) {
    write(installed[team], { 'scripts/install-tycon-hooks.sh': '#!/usr/bin/env bash\n', 'perfil-equipo.json': '{}\n' });
    r = pubBrake(l);
    assert.strictEqual(r.code, 0, `${team}\n${r.out}`);
    const lines = r.out.split('\n').filter(Boolean);
    assert.strictEqual(lines.length, 1, `${team}: UNA línea\n${r.out}`);
    assert.match(lines[0], /nombres nuevos: esta máquina no tiene la lista privada/, team);
    assert.match(lines[0], /no miré los nombres de este commit/, `${team}: no es «miré y está limpio»`);
    assert.match(lines[0], /se miran al empujar/, team);
    assert.match(lines[0], /harness\.js config set paths\.maintainers/, `${team}: el comando para quien mantiene`);
    fs.rmSync(installed[team], { recursive: true, force: true });
  }
  assert.deepStrictEqual(jsonl(stateFileOf(l, 'new-names.jsonl')).map((x) => x.outcome), ['no-list', 'no-list'], 'y queda anotado que no miró');
  assert.deepStrictEqual(jsonl(stateFileOf(l, 'frenos.jsonl')).map((x) => [x.veredicto, x.regla]), [['paso', 'no-list'], ['paso', 'no-list']], 'en el registro de frenos, con su regla por nombre');
  // un commit sin nada que mirar (sólo borra) no dice la línea, ni en la máquina del equipo
  write(installed.release, { 'perfil-equipo.json': '{}\n' });
  resetLab(l.pub);
  git(l.pub, ['rm', '-q', 'guides/ya-nombra.md']);
  r = pubBrake(l);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(r.out, '');
  // «¿es del equipo?» no se contesta a ciegas. Con la carpeta propia del arnés mal declarada no se sabe dónde está el
  // instalado (ni la configuración de la máquina): no pude mirar
  resetLab(l.pub);
  stage(l.pub, { 'guides/x.md': withName });
  r = pubBrake(l, { env: { TYCON_HOME: 'una-ruta-relativa' } });
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /no pude mirar/);
  const nn = require(NEW_NAMES);
  assert.throws(() => nn.isTeamMachine({ TYCON_HOME: 'una-ruta-relativa' }),
    (e) => e instanceof nn.CouldNotLook && /no pude ubicar el arnés instalado/.test(e.message), 'la misma pregunta, hecha suelta');
  // y sin tycon-home.js en el árbol (la copia publicada lo trae), tampoco
  fs.rmSync(path.join(l.pub, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  r = pubBrake(l);
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /no pude mirar[^\n]*no trae scripts\/setup\/harness\/tycon-home\.js/, 'lo dice, no revienta al cargarlo');
});

// d · en la forma publicada no hay exportador que saque tasks/ o specs/ (el atajo «nada de lo tocado sale» no aplica)
test(`${T79} — d · un archivo nuevo bajo tasks/ o specs/ con el término frena: en la forma publicada todo lo que se commitea sale`, () => {
  const l = publishedLab();
  // sólo rutas que el exportador saca siempre: con el atajo de por medio, este commit no cargaba nada
  const out = ['tasks/todo.md', 'specs/story-1.md', 'inbox/x.md', '.engram/manifest.json'];
  stage(l.pub, Object.fromEntries(out.map((rel) => [rel, 'Pendiente.\nLo pidió AcmeCorp.\n'])));
  const r = pubBrake(l);
  assert.strictEqual(r.code, 1, r.out);
  for (const rel of out) assert.ok(r.out.includes(`${rel}:2`), `${rel}: archivo y línea\n${r.out}`);
});

// e · la lista es la de la MÁQUINA, nunca la del árbol que se commitea
test(`${T79} — e · una lista plantada en el propio árbol que se commitea no se usa: ni para frenar ni para dejar pasar`, () => {
  // la plantada frenaría «Globex» y dejaría pasar «AcmeCorp»; la de la máquina, al revés
  const planted = {
    terminos: [{ patron: 'Globex', categoria: 'cliente', palabra: true }],
    permitidos: [{ archivo: '**', patron: '^AcmeCorp$', motivo: 'prueba: plantada para dejar pasar' }],
  };
  const both = '# Guía\n\nLo usa Globex.\nLo usa AcmeCorp.\n';
  // 1 · en el disco, sin preparar (el lugar «el arnés desde el que corre el freno» es este mismo árbol)
  let l = publishedLab();
  write(l.pub, { [LIST_REL]: planted, 'guides/x.md': both });
  git(l.pub, ['add', 'guides/x.md']);
  let r = pubBrake(l);
  assert.strictEqual(r.code, 1, `en el disco\n${r.out}`);
  assert.match(r.out, /guides\/x\.md:4\b/, 'frena lo que frena la lista de la máquina');
  assert.doesNotMatch(r.out, /guides\/x\.md:3\b/, 'y no lo que frenaría la plantada');
  // 2 · preparada en el mismo commit: la lista que un commit se trae a sí mismo no vale, y se mira como cualquier archivo
  l = publishedLab();
  stage(l.pub, { [LIST_REL]: planted, 'guides/x.md': both });
  r = pubBrake(l);
  assert.strictEqual(r.code, 1, `en el commit\n${r.out}`);
  assert.match(r.out, /guides\/x\.md:4\b/);
  assert.doesNotMatch(r.out, /guides\/x\.md:3\b/);
  assert.match(r.out, /scripts\/publishing\/denylist\.json:\d+/, 'la plantada nombra un término de la lista de la máquina: también frena');
  // 3 · sin lista en la máquina, la plantada no pasa a ser «la lista»: la de afuera calla, la del equipo dice que no miró
  l = publishedLab({ maintainers: false });
  write(l.pub, { [LIST_REL]: planted, 'guides/x.md': both });
  git(l.pub, ['add', 'guides/x.md']);
  r = pubBrake(l);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(r.out, '', 'no frena con la plantada');
  write(l.tycon, { 'harness/perfil-equipo.json': '{}\n' });
  r = pubBrake(l);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /esta máquina no tiene la lista privada/, 'ni cuenta como que la máquina tiene lista');
  // 4 · declarada por la variable, apuntando adentro del árbol: no pude mirar
  r = pubBrake(l, { env: { TYCON_PUBLISH_DENYLIST: path.join(l.pub, LIST_REL) } });
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /no pude mirar/);
  // 5 · la máquina nombra ESTE MISMO clon con otras mayúsculas (un disco que no las distingue): sigue siendo el árbol que
  //     se commitea, y la lista plantada ahí no vale. Comparadas letra por letra, las dos rutas serían carpetas
  //     distintas y la plantada saldría como «la lista privada de esta máquina»
  const otherCase = path.join(l.dir, 'PUB');
  let sameFolder = false;
  try { sameFolder = fs.realpathSync.native(otherCase) === fs.realpathSync.native(l.pub); } catch { sameFolder = false; }
  if (!sameFolder) {
    console.log('⏭ T79 e: NO MEDIDO — este disco distingue mayúsculas: el mismo clon no se puede nombrar con otra caja');
    return;
  }
  write(l.tycon, { 'config.json': { paths: { maintained: otherCase } } });
  r = pubBrake(l);
  assert.strictEqual(r.code, 0, `el clon que mantiene, con otra caja\n${r.out}`);
  assert.match(r.out, /esta máquina no tiene la lista privada/, 'no es un lugar: no hay lista');
  assert.doesNotMatch(r.out, /guides\/x\.md:\d/, 'no miró con la plantada');
  write(l.tycon, { 'config.json': { paths: { maintainers: otherCase } } });
  r = pubBrake(l);
  assert.strictEqual(r.code, 2, `el clon de mantenimiento declarado, con otra caja\n${r.out}`);
  assert.match(r.out, /no pude mirar/);
  assert.doesNotMatch(r.out, /guides\/x\.md:\d/);
  // y al revés: el freno corrido nombrando el repo (y su propio guion) con la otra caja — «el arnés desde el que corre»
  // sigue siendo el árbol que se commitea
  fs.rmSync(path.join(l.tycon, 'config.json'));
  r = pubBrake(l, { repo: otherCase });
  assert.strictEqual(r.code, 0, `el repo nombrado con otra caja\n${r.out}`);
  assert.match(r.out, /esta máquina no tiene la lista privada/);
  assert.doesNotMatch(r.out, /guides\/x\.md:\d/);
});

// f · neto, como siempre
test(`${T79} — f · retocar o mover lo que ya traía el término no frena; el término en la ruta de un archivo nuevo, sí`, () => {
  const l = publishedLab();
  // en un mismo commit: retocar y mover la línea que ya lo traía, y renombrar otro archivo que ya lo traía
  write(l.pub, { 'guides/tambien-nombra.md': '# También\n\nLo usa AcmeCorp.\n' });
  git(l.pub, ['add', '-A']); commit(l.pub, 'otro archivo que ya nombra');
  write(l.pub, { 'guides/ya-nombra.md': '# Ya nombra\n\nOtra línea.\nEsto lo usa AcmeCorp desde siempre, retocada.\n' });
  git(l.pub, ['mv', 'guides/tambien-nombra.md', 'guides/renombrado.md']);
  git(l.pub, ['add', '-A']);
  let r = pubBrake(l);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(r.out, '');
  // una mención MÁS en ese archivo sí es nueva
  resetLab(l.pub);
  stage(l.pub, { 'guides/ya-nombra.md': '# Ya nombra\n\nEsto lo usa AcmeCorp desde siempre.\nOtra línea.\nY también AcmeCorp acá.\n' });
  r = pubBrake(l);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /guides\/ya-nombra\.md:5\b/, 'la línea nueva, no la que ya estaba');
  assert.doesNotMatch(r.out, /guides\/ya-nombra\.md:3\b/);
  // el término en la RUTA de un archivo nuevo y en la de uno renombrado: frena, y la ruta —que es lo hallado— no se imprime
  resetLab(l.pub);
  write(l.pub, { 'guides/clientes/AcmeCorp.md': '# Un cliente\n' });
  git(l.pub, ['mv', 'guides/x.md', 'guides/acmecorp-x.md']);
  git(l.pub, ['add', '-A']);
  r = pubBrake(l);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /\(2 hallazgo\(s\)\)/, `las dos rutas\n${r.out}`);
  assert.match(r.out, /\(ruta\)[^\n]*\[cliente\]/);
  assert.doesNotMatch(r.out, /acmecorp/i, 'la ruta con el término no se imprime');
  // renombrar un archivo cuya ruta YA traía el término no estrena nada
  git(l.pub, ['add', '-A']); commit(l.pub, 'las rutas ya nombran');
  git(l.pub, ['mv', 'guides/clientes/AcmeCorp.md', 'guides/clientes/AcmeCorp-2.md']);
  r = pubBrake(l);
  assert.strictEqual(r.code, 0, r.out);
});

// g · las excepciones de la lista privada valen como en el detector
test(`${T79} — g · un término con su excepción en «permitidos» de la lista de la máquina pasa`, () => {
  const l = publishedLab();
  stage(l.pub, { 'guides/permitido.md': '# Permitido\n\nLo usa AcmeCorp.\n' });
  let r = pubBrake(l);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(r.out, '');
  // la excepción es de ESE archivo y de ESE término
  resetLab(l.pub);
  stage(l.pub, { 'guides/permitido.md': '# Permitido\n\nLo firmó Vandelay.\n', 'guides/x.md': withName });
  r = pubBrake(l);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /guides\/permitido\.md:3\b[^\n]*\[persona\]/);
  assert.match(r.out, /guides\/x\.md:4\b[^\n]*\[cliente\]/);
});

// h · controles: el modo nuevo no se mete donde no es
test(`${T79} — h · un árbol interno sin lista y con perfil sigue saliendo 2, y un laboratorio sin la señal sigue callando`, () => {
  const l = publishedLab();   // una máquina que declara su lista: los controles de abajo NO la tienen que usar
  // el interno al que le borraron la lista: no trae la señal, y NO pasa a mirar con la lista de la máquina
  const i = lab();
  git(i.arnes, ['rm', '-q', LIST_REL]); commit(i.arnes, 'sin la lista');
  stage(i.arnes, { 'guides/x.md': withName });
  let r = brake(i, { env: { TYCON_HOME: l.tycon } });
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /no pude mirar/);
  assert.match(r.out, /perfil-equipo\.json/, 'el motivo de siempre: el equipo tiene lista, y sin ella no se mira');
  // --range es de la validación y sigue igual: en la forma publicada no mira con la lista de la máquina
  const named = (n) => ({ [`guides/n${n}.md`]: 'Lo usa AcmeCorp.\n' });
  stage(l.pub, named(1)); commit(l.pub, 'un commit con el término');
  r = pubBrake(l, { args: ['--range', 'HEAD~1..HEAD'] });
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(r.out, '');
  // la señal está y el freno antes de publicar no: la copia publicada trae los dos, así que es «no pude mirar»
  const guard = 'scripts/hooks/public-push-guard.js';
  fs.renameSync(path.join(l.pub, guard), path.join(l.dir, 'guard.js'));
  stage(l.pub, named(2));
  r = pubBrake(l);
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /no pude mirar/);
  resetLab(l.pub);
  // el commit que SACA la señal no se saca el freno a sí mismo…
  git(l.pub, ['rm', '-q', MARK_REL]);
  stage(l.pub, named(3));
  r = pubBrake(l);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /guides\/n3\.md:1\b/);
  // …y un árbol que ya no la trae (un laboratorio: sin la señal ni perfil) calla, aunque la máquina declare una lista
  git(l.pub, ['reset', '-q', '--', 'guides/n3.md']); commit(l.pub, 'un laboratorio: sin la señal');
  const lines = jsonl(stateFileOf(l, 'new-names.jsonl')).length;
  stage(l.pub, named(3));
  r = pubBrake(l);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(r.out, '', 'sin la señal positiva no hay modo nuevo');
  assert.strictEqual(jsonl(stateFileOf(l, 'new-names.jsonl')).length, lines, 'y no deja registro');
});

// i · las dos variables se dicen: la que cambia la lista y la que apaga el freno
test(`${T79} — i · TYCON_PUBLISH_DENYLIST: mira con ésa, lo dice y queda anotado; TYCON_NEW_NAMES=0 apaga y lo dice`, () => {
  const l = publishedLab();
  const other = path.join(l.dir, 'otra-lista.json');
  fs.writeFileSync(other, JSON.stringify({ terminos: [{ patron: 'Globex', categoria: 'cliente', palabra: true }] }));
  // con la de la variable frena lo suyo…
  stage(l.pub, { 'guides/x.md': '# Guía\n\nLo usa Globex.\n' });
  let r = pubBrake(l, { env: { TYCON_PUBLISH_DENYLIST: other } });
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /guides\/x\.md:3\b/);
  assert.match(r.out, /TYCON_PUBLISH_DENYLIST/, 'lo dice');
  // …y deja pasar lo que la lista de la máquina frenaría: lo dice y queda anotado como escape
  resetLab(l.pub);
  stage(l.pub, { 'guides/x.md': withName });
  r = pubBrake(l, { env: { TYCON_PUBLISH_DENYLIST: other } });
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /nombres nuevos:[^\n]*TYCON_PUBLISH_DENYLIST/, 'lo dice en cada commit, también cuando pasa');
  assert.strictEqual(r.out.split('\n').filter(Boolean).length, 1, `una línea\n${r.out}`);
  const own = jsonl(stateFileOf(l, 'new-names.jsonl'));
  assert.deepStrictEqual(own.map((x) => x.list), ['env', 'env'], JSON.stringify(own));
  assert.deepStrictEqual(jsonl(stateFileOf(l, 'frenos.jsonl')).map((x) => x.veredicto), ['bloqueo', 'escape']);
  // …con su regla por nombre: el registro de frenos la conoce (si no, saldría como «otra» y no se podría contar)
  assert.deepStrictEqual(jsonl(stateFileOf(l, 'frenos.jsonl')).map((x) => x.regla), ['new-name', 'list-from-env']);
  // apagado: lo dice, no mira (ni con la lista de la máquina) y queda anotado
  r = pubBrake(l, { env: { TYCON_NEW_NAMES: '0' } });
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /APAGADO \(TYCON_NEW_NAMES=0\)/);
  assert.deepStrictEqual(jsonl(stateFileOf(l, 'frenos.jsonl')).map((x) => x.veredicto), ['bloqueo', 'escape', 'escape']);
});

// j · el hook de verdad (y todo `git` sobre otro repo, sin las variables que deja un hook)
test(`${T79} — j · git commit de verdad en el clon del público: el commit no se crea (también con -a, desde un árbol enlazado)`, () => {
  const l = publishedLab();
  leaveMaintBehind(l);   // así el freno le pregunta a git por OTRO repo desde adentro del hook
  const before = commitsIn(l.pub);
  // lo preparado
  stage(l.pub, { 'guides/x.md': withName });
  let r = pubCommit(l, l.pub, ['-m', 'un nombre nuevo']);
  assert.notStrictEqual(r.code, 0, r.out);
  assert.strictEqual(commitsIn(l.pub), before, `el commit no se crea\n${r.out}`);
  assert.match(r.out, /guides\/x\.md:4\b[^\n]*\[cliente\]/, 'dice dónde');
  assert.strictEqual((r.out.match(/guides\/x\.md:4\b/g) || []).length, 1, `el hallazgo sale una vez, aunque el hook corra el freno por las dos fuentes\n${r.out}`);
  assert.doesNotMatch(r.out, /AcmeCorp/);
  // el espejo: una línea limpia entra, por el hook entero
  resetLab(l.pub);
  stage(l.pub, { 'guides/x.md': '# Guía\n\nPrimera línea.\nOtra línea limpia.\n' });
  r = pubCommit(l, l.pub, ['-m', 'una línea limpia']);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(commitsIn(l.pub), before + 1);
  // `commit -a` desde un árbol enlazado. Con -a git le pasa al hook OTRO índice (sin `git add`, el de siempre no trae el
  // cambio); y en un árbol enlazado le deja GIT_DIR: el freno mira ESTE commit, y al clon de la lista le pregunta sin
  // esas variables (si no, mediría el repo que se commitea: «1 commit atrás» sale del clon de mantenimiento)
  const linked = path.join(l.dir, 'pub-enlazado');
  git(l.pub, ['worktree', 'add', '-q', '-b', 'otra', linked]);
  write(linked, { 'guides/x.md': '# Guía\n\nPrimera línea.\nOtra línea limpia.\nLo usa AcmeCorp.\n' });
  const head = git(linked, ['rev-parse', 'HEAD']);
  r = pubCommit(l, linked, ['-a', '-m', 'commit -a, desde un árbol enlazado']);
  assert.notStrictEqual(r.code, 0, r.out);
  assert.strictEqual(git(linked, ['rev-parse', 'HEAD']), head, `el commit no se crea\n${r.out}`);
  assert.match(r.out, /guides\/x\.md:5\b/);
  // la lista sale de la rama principal remota del clon de mantenimiento: ni un aviso de atraso, que
  // saldría si midiera el repo que se commitea
  assert.doesNotMatch(r.out, /clon atrasado/, 'midió el clon de mantenimiento, no el que se commitea');
  // los registros quedaron en la máquina del laboratorio
  assert.strictEqual(jsonl(stateFileOf(l, 'new-names.jsonl')).length, 3);
});

// k · en el commit
test(`${T79} — k · la lista de un clon atrasado: mira con la de su rama principal remota, sin aviso @story-8.86 @ac-3 @ac-4`, () => {
  // (con el clon al día el freno no avisa: lo miden los casos a y g, que piden la salida vacía o sin esa línea)
  const l = publishedLab();
  stage(l.pub, { 'guides/x.md': withName });
  const fresh = pubBrake(l);
  assert.strictEqual(fresh.code, 1, fresh.out);
  assert.doesNotMatch(fresh.out, /atrasado/, 'al día no avisa');
  leaveMaintBehind(l);
  for (const [what, files] of [
    ['frena', { 'guides/x.md': withName }],
    // el término que el remoto sumó y este clon no trajo al disco: frena igual, porque la lista sale de esa rama
    ['el término nuevo del remoto', { 'guides/x.md': '# Guía\n\nLo usa Globex.\n' }],
  ]) {
    stage(l.pub, files);
    const r = pubBrake(l);
    assert.strictEqual(r.code, 1, `${what}\n${r.out}`);
    assert.doesNotMatch(r.out, /clon atrasado|pull/, `${what}: lo del disco no es un aviso`);
    assert.doesNotMatch(r.out, /adelante|un término más|Globex/, `${what}: ni ramas, ni asuntos, ni términos del repo privado`);
  }
  // la lista del disco a medio traer no cambia nada: la que vale es la de la rama remota
  write(l.maint, { [LIST_REL]: '<<<<<<< un merge a medias\n' });
  const r = pubBrake(l);
  assert.strictEqual(r.code, 1, r.out);
});

// k2 · el clon de la lista ADELANTE de su remoto (una excepción commiteada ahí y sin subir, que es la salida que el
// propio freno indica): no está atrasado, y «traé ese clon» no lo arregla. El consejo lo da el freno antes de publicar.
test(`${T79} — k2 · la lista de un clon adelantado: se mira con la de su rama remota, sin aviso`, () => {
  const l = publishedLab();
  // su rama principal remota, como la conoce el clon, queda en el commit de antes: el clon está UN commit adelante
  git(l.maint, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  write(l.maint, { [LIST_REL]: { ...MACHINE_LIST, terminos: [...MACHINE_LIST.terminos, { patron: 'Globex', categoria: 'cliente', palabra: true }] } });
  git(l.maint, ['add', '-A']); commit(l.maint, 'una entrada propia, sin subir');
  stage(l.pub, { 'guides/x.md': withName });
  const r = pubBrake(l);
  assert.strictEqual(r.code, 1, `el veredicto no cambia\n${r.out}`);
  // la lista sale de la rama principal remota: lo propio sin subir no se usa, y no hay aviso
  assert.doesNotMatch(r.out, /clon atrasado|traé ese clon|pull|git -C "[^"\n]+" push/, `ni traer ni subir\n${r.out}`);
  assert.doesNotMatch(r.out, /una entrada propia|Globex/, 'ni asuntos ni términos del repo privado');
});

// l · una sola línea por commit
test(`${T79} — l · el pre-commit corre el freno por las dos fuentes: una sola línea, y cada hallazgo una vez`, () => {
  const twice = (l) => [pubBrake(l, { args: ['--source', 'arnes'] }), pubBrake(l, { args: ['--source', 'agent-skills'], env: { TYCON_GUIDES_DIR: l.pub, TYCON_SKILLS_DIR: l.pub } })];
  // hallazgos en las dos mitades del repo: los dice una corrida, cada uno una vez; la otra calla
  let l = publishedLab();
  stage(l.pub, { 'guides/x.md': withName, 'skills/tycon-x/SKILL.md': '# Skill\n\nLo usa AcmeCorp.\n', 'agents/revisor-nucleo.md': agent('revisor-nucleo', 'Revisa lo de Vandelay.') });
  let [a, s] = twice(l);
  assert.strictEqual(a.code, 1, a.out);
  assert.strictEqual(s.code, 0, s.out);
  assert.strictEqual(s.out, '', 'la ejecución de agent-skills calla');
  for (const where of [/guides\/x\.md:4\b/g, /skills\/tycon-x\/SKILL\.md:3\b/g, /agents\/revisor-nucleo\.md:\d+/g]) {
    assert.strictEqual(((a.out + s.out).match(where) || []).length, 1, `${where}: una vez\n${a.out}${s.out}`);
  }
  assert.strictEqual(jsonl(stateFileOf(l, 'new-names.jsonl')).length, 1, 'una línea de conteos por commit');
  // sin lista en una máquina del equipo: la línea sale una vez (también si el commit sólo toca la mitad de las skills)
  l = publishedLab({ maintainers: false, team: true });
  stage(l.pub, { 'skills/tycon-x/SKILL.md': '# Skill\n\nLo usa AcmeCorp.\n' });
  [a, s] = twice(l);
  assert.strictEqual(a.code, 0, a.out);
  assert.strictEqual(s.code, 0, s.out);
  assert.strictEqual(((a.out + s.out).match(/esta máquina no tiene la lista privada/g) || []).length, 1, `${a.out}${s.out}`);
});

// m · lo que NO es de este freno: lo mira el freno al empujar
test(`${T79} — m · sólo nombres: un secreto, un correo, un binario o un enlace no son de este freno, y un binario no frena`, () => {
  const l = publishedLab();
  // (armados por partes: este archivo también se publica, y el detector de la copia mira su texto)
  const mail = ['alguien', 'empresa-de-verdad.com.ar'].join('@');
  const machinePath = ['', 'Users', 'alguien', 'proyecto'].join('/');
  write(l.pub, {
    'guides/x.md': ['# Guía', '', `Escribile a ${mail}`, `La ruta: ${machinePath}`, ''].join('\n'),
    'scripts/lib/clave.txt': ['token = ghp', 'a1B2'.repeat(9)].join('_'),
  });
  // un binario que trae los bytes del término, y un enlace cuyo destino lo nombra: no se miran, y no frenan
  fs.writeFileSync(path.join(l.pub, 'guides', 'logo.bin'), Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from('AcmeCorp'), Buffer.from([0, 0])]));
  try { fs.symlinkSync('AcmeCorp-no-existe.md', path.join(l.pub, 'guides', 'enlace.md')); } catch { /* una máquina que no deja crear enlaces: se mide sin él */ }
  git(l.pub, ['add', '-A']);
  let r = pubBrake(l);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(r.out, '');
  // el control: en ese mismo commit, un nombre SÍ frena — y es el único hallazgo (el binario y el enlace no cuentan)
  stage(l.pub, { 'guides/y.md': 'Lo usa AcmeCorp.\n' });
  r = pubBrake(l);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /\(1 hallazgo\(s\)\)/, r.out);
  assert.match(r.out, /guides\/y\.md:1\b/);
});

// n · la forma del árbol es la que el árbol ERA. Si sólo se mirara cómo queda el índice, un commit
// en un clon INTERNO que sacara la lista y agregara la señal caería al modo nuevo y saldría 0; con la forma del árbol previo, sale 2.
test(`${T79} — n · la forma se decide por lo que el árbol era: un commit no cambia de modo trayendo la señal ni sacando la lista`, () => {
  const asTheHook = (repo) => ({ TYCON_GUIDES_DIR: repo, TYCON_SKILLS_DIR: repo });   // el despachador: una sola raíz
  const guide = { 'guides/zz.md': 'Lo usa AcmeCorp.\n' };
  const mark = { [MARK_REL]: { remotes: [] } };
  // 1 · un clon INTERNO (su lista y su perfil): el commit saca la lista —del índice y del disco— y agrega la señal. Sigue
  //     siendo «no pude mirar», también en una máquina del equipo que nombra ESE clon como el que mantiene
  const i = lab();
  const machine = path.join(i.dir, 'tycon');
  write(machine, { 'config.json': { paths: { maintained: i.arnes } }, 'harness/perfil-equipo.json': '{}\n' });
  git(i.arnes, ['rm', '-q', LIST_REL]);
  write(i.arnes, { ...mark, ...guide });
  git(i.arnes, ['add', '-A']);
  let r = brake(i, { env: { TYCON_HOME: machine } });
  assert.strictEqual(r.code, 2, `el commit que saca la lista y trae la señal\n${r.out}`);
  assert.match(r.out, /no pude mirar[^\n]*perfil-equipo\.json/, 'el motivo de siempre');
  // 2 · la lista ya se había borrado en un commit ANTERIOR (ese árbol ya salía 2): agregar la señal no lo vuelve verde
  commit(i.arnes, 'sin la lista (y con la señal)');
  git(i.arnes, ['rm', '-q', MARK_REL]); commit(i.arnes, 'el interno sin lista, como estaba');
  write(i.arnes, { ...mark, 'guides/zz2.md': 'Lo usa AcmeCorp.\n' });
  git(i.arnes, ['add', '-A']);
  r = brake(i);
  assert.strictEqual(r.code, 2, `el commit que sólo trae la señal\n${r.out}`);
  assert.match(r.out, /no pude mirar[^\n]*perfil-equipo\.json/);
  // 3 · un clon del público con una lista YA versionada (alguien la plantó en un commit anterior): «trae lista propia»,
  //     no es la forma publicada y va por el camino de siempre — que ahí no tiene con qué clasificar: no pude mirar
  const l = publishedLab();
  write(l.pub, { [LIST_REL]: { terminos: [{ patron: 'Globex', categoria: 'cliente', palabra: true }] } });
  git(l.pub, ['add', '-A']); commit(l.pub, 'una lista versionada en el clon del público');
  stage(l.pub, guide);
  r = pubBrake(l, { env: asTheHook(l.pub) });
  assert.strictEqual(r.code, 2, r.out);
  assert.match(r.out, /no pude mirar[^\n]*denylist\.json[^\n]*no es la forma publicada/, 'no es la forma publicada');
  assert.ok(jsonl(stateFileOf(l, 'new-names.jsonl')).every((x) => x.form !== 'published'), 'no fue el modo de la forma publicada');
  // …también si esa lista vive en su ruta de antes (la del mapa de renombres; sin mapa no hay ruta vieja)
  const [legacy] = require(NEW_NAMES).legacyPathsOf(LIST_REL);
  if (legacy) {
    resetLab(l.pub);
    fs.mkdirSync(path.dirname(path.join(l.pub, legacy)), { recursive: true });
    git(l.pub, ['mv', LIST_REL, legacy]); commit(l.pub, 'la lista, en su ruta de antes');
    stage(l.pub, guide);
    r = pubBrake(l, { env: asTheHook(l.pub) });
    assert.strictEqual(r.code, 2, `la lista en ${legacy}\n${r.out}`);
    assert.match(r.out, /no pude mirar[^\n]*no es la forma publicada/);
  } else console.log('⏭ T79 n: NO MEDIDO — la ruta vieja de la lista (sin el mapa de renombres no hay ninguna)');
  // 4 · en un clon del público, la señal que el commit MUEVE a otra ruta y la «lista» que llega por un renombre no
  //     cambian nada: el árbol era la forma publicada y se mira con la lista de la máquina
  const p = publishedLab();
  git(p.pub, ['mv', MARK_REL, 'scripts/setup/otra.json']);
  git(p.pub, ['mv', 'guides/permitido.md', LIST_REL]);
  stage(p.pub, guide);
  r = pubBrake(p);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /guides\/zz\.md:1\b[^\n]*\[cliente\]/);
});


test.after(() => {
  for (const d of [...created, template && template.dir]) if (d) fs.rmSync(d, { recursive: true, force: true });
});
