#!/usr/bin/env node
'use strict';
// second-repo-delicate.test.js — lo delicado frena igual en cualquiera de los repos que toca una historia (@T-2684): al
// guardar (lib/batch-scope.js frenoDelCierre) y al cerrar «Preparar» con un modo de trabajo (lib/rule-check.js alCerrar).
//
// stable-data: sin red; dos repos con su remoto local, su historia y su casa en temporales. El repo del arnés sólo se lee.
// Correr: node --test skills/tycon-pipeline/scripts/tests/second-repo-delicate.test.js < /dev/null

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

// la casa de prueba, antes de cargar el arnés: el estado se escribe ahí y nunca en la casa real
const LAB = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'lab-home.js')).casaDePrueba('second-repo');
for (const k of Object.keys(process.env)) if (!(k in LAB.env)) delete process.env[k];
Object.assign(process.env, LAB.env);

const test = require('node:test');
const assert = require('node:assert/strict');

const SCRIPTS = path.join(__dirname, '..');
const ROOT = path.resolve(SCRIPTS, '..', '..', '..');
const BS = require(path.join(SCRIPTS, 'lib', 'batch-scope.js'));
const RC = require(path.join(SCRIPTS, 'lib', 'rule-check.js'));
const RISK = require(path.join(SCRIPTS, 'lib', 'pipeline-risk.js'));
const PLAN = require(path.join(SCRIPTS, 'lib', 'plan-review.js'));
const { sinGitDelPadre } = require(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js'));

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); LAB.limpiar(); });
const GIT_ENV = sinGitDelPadre();
const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'user.name=Dev Uno', '-c', 'user.email=dev@example.com', '-c', 'commit.gpgsign=false', ...args],
    { cwd, encoding: 'utf8', windowsHide: true, env: GIT_ENV });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
/** Lo que `fn` devuelve y lo que dijo por stderr: `{ value, said }`. */
function hear(fn) {
  const real = process.stderr.write;
  let said = '';
  process.stderr.write = (s) => { said += s; return true; };
  try { return { value: fn(), said }; } finally { process.stderr.write = real; }
}
const BRANCH = 'feature/story-1.2-x';
const TS = '2026-12-30T00:00:00.000Z';

/** Un repo con su remoto y su rama de historia. `companions`: los que declara; `surface`: su superficie compartida. */
function makeRepo(root, name, { companions = [], branch = BRANCH, remote = true, surface = 'src/shared' } = {}) {
  const at = path.join(root, name);
  fs.mkdirSync(at, { recursive: true });
  git(at, 'init', '-q', '-b', 'main');
  write(path.join(at, 'src', 'index.ts'), 'export const a = 1;\n');
  write(path.join(at, 'src', 'auth', 'rules.ts'), 'export const v = 1;\n');
  write(path.join(at, '.tycon', 'advisors.yaml'), `${companions.length ? `evidence:\n  companion_repos:\n${companions.map((c) => `    - ../${c}\n`).join('')}` : ''}deep_review_always_paths:\n  - ${surface}/**\n`);
  git(at, 'add', '-A');
  git(at, 'commit', '-qm', 'base');
  if (remote) {
    git(root, 'init', '-q', '--bare', '-b', 'main', `${name}.git`);
    git(at, 'remote', 'add', 'origin', path.join(root, `${name}.git`));
    git(at, 'push', '-q', 'origin', 'main');
  }
  git(at, 'checkout', '-q', '-b', branch);
  return at;
}

/** El producto: `backend` es el repo de la corrida, con la historia; `formularios`, el segundo, con su propia superficie. */
function product({ declared = true, second = {}, withSecond = true, third = null } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'second-repo-')));
  temps.push(root);
  const first = makeRepo(root, 'backend', { companions: [...(declared ? ['formularios'] : []), ...(third ? ['moviles'] : [])] });
  const story = path.join(first, 'specs', 'story-1.2-x.md');
  write(story, '---\nstory: "1.2"\ntitle: "x"\nstatus: in-progress\nfiles_to_modify:\n  - src/index.ts\n---\n# Story 1.2\n');
  git(first, 'add', '-A');
  git(first, 'commit', '-qm', 'historia');
  const other = withSecond ? makeRepo(root, 'formularios', { companions: ['backend'], surface: 'src/comun', ...second }) : path.join(root, 'formularios');
  const last = third ? makeRepo(root, 'moviles', { companions: ['backend'], ...third }) : null;
  return { root, first, other, last, story, baseSha: git(first, 'rev-parse', 'HEAD') };
}

const markerOf = (P, extra = {}) => ({ storyId: '1.2', storyPath: P.story, repoPath: P.first, baseSha: P.baseSha, stepScheme: 2, ...extra });
/** El freno de guardar, con el plan aprobado por la revisión: `{ texto, said, marker, again, notes }`. */
function save(P, extra = {}) {
  const estado = path.join(P.root, 'estado');
  const markerPath = path.join(estado, 'active', 's.json');
  write(markerPath, JSON.stringify(markerOf(P, { stepsCompleted: ['start', 'plan', 'approve-plan', 'implement'], stepsPending: ['prepare-commit'],
    planApproval: { mode: 'revision', at: TS }, ...extra })));
  const run = () => hear(() => BS.frenoDelCierre({ markerPath, estado, sid: 's' }));
  const { value, said } = run();
  const notes = () => fs.readFileSync(path.join(estado, 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.name === 'delicate-to-look-at');
  return { texto: value ? value.texto : null, said, marker: JSON.parse(fs.readFileSync(markerPath, 'utf8')), again: () => run().value, notes };
}
const SHORT = ['start', 'implement', 'run-tests', 'prepare-commit'];
/** El cierre de «Preparar» con «Cambio chico»: los pasos que quedaron y los que sumó una regla, con su renglón. */
function close(P, extra = {}) {
  const m = markerOf(P, { stepsCompleted: ['start', 'implement', 'run-tests'], stepsPending: ['prepare-commit'],
    workMode: { id: 'small-change', nombre: 'Cambio chico', pasos: [...SHORT], checks: {} }, ...extra });
  const out = hear(() => RC.alCerrar(m, { paso: 'prepare-commit', log: () => {} })).value;
  return { same: out === m, steps: out.workMode.pasos, added: out.workMode.sumados || [] };
}
/** Escribe `rel` en `repo`, mide y lo saca: un solo producto sirve para todos los casos. */
function withFile(repo, rel, text, fn) {
  write(path.join(repo, rel), text);
  try { return fn(); } finally { fs.rmSync(path.join(repo, rel)); }
}

// el archivo delicado en el primero y, si no es el mismo, en el segundo
const DELICATE = [
  ['pagos', 'src/payments.ts', 'export const b = 1;\n'],
  ['permisos por el nombre', 'src/auth/session.ts', 'export const b = 1;\n'],
  ['permisos en el código', 'src/Security/Login.cs', '[Authorize]\nclass Login {}\n'],
  ['claves', 'config/secrets.json', '{"a":1}\n'],
  ['base: agrega una columna', 'database/0042.sql', 'ALTER TABLE t ADD x int;\n'],
  ['base: borra una columna', 'database/0043.sql', 'ALTER TABLE t DROP COLUMN x;\n'],
  ['paso a producción', 'azure-pipelines.yml', 'stages:\n- stage: Production\n'],
  ['dependencia nueva', 'package.json', '{"dependencies":{"x":"1"}}\n'],
  ['varias cosas a la vez', 'src/Worker.cs', 'class W { void F() { lock (a) { } } }\n'],
  ['superficie compartida, la de cada repo', 'src/shared/x.ts', 'export const c = 1;\n', 'src/comun/x.ts'],
];

// 🔴 Falla con: el cierre que mide sólo `marker.repoPath`.
test('T1 LoDelicado_FrenaAlGuardar_EnCualquieraDeLosDosRepos', () => {
  const P = product();
  for (const [name, rel, text, inOther = rel] of DELICATE) {
    const first = withFile(P.first, rel, text, () => save(P));
    assert.match(first.texto || '', /diff entero sale delicado/, `${name}, en el primero`);
    assert.doesNotMatch(first.texto, /otro repositorio/, `${name}: el de la corrida no se nombra como otro`);
    const other = withFile(P.other, inOther, text, () => save(P));
    assert.match(other.texto || '', /diff entero sale delicado/, `${name}, en el segundo`);
    assert.match(other.texto, /Está en otro repositorio de la historia: formularios, rama feature\/story-1\.2-x\./, name);
    assert.ok(other.marker.stepsPending.includes('approve-plan') && !other.marker.planApproval, `${name}: el plan vuelve a una persona`);
  }
});

// 🔴 Falla con: `alCerrar` que lista sólo el diff de `marker.repoPath`.
test('T2 LoDelicado_DevuelveRevisoresYRevisionAFondo_EnCualquieraDeLosDos', () => {
  const P = product();
  for (const [name, inFirst, text, inOther = inFirst] of DELICATE) {
    for (const where of ['first', 'other']) {
      const rel = where === 'other' ? inOther : inFirst;
      const r = withFile(P[where], rel, text, () => close(P));
      assert.ok(r.steps.includes('reviewers') && r.steps.includes('findings') && r.steps.includes('adversarial-pass'), `${name}, ${where}: ${r.steps}`);
      const files = r.added.map((a) => a.archivo);
      assert.ok(files.every((f) => f === (where === 'other' ? `(formularios) ${rel}` : rel)), `${name}, ${where}: ${files}`);
    }
  }
});

test('T3 LoNoDelicado_Pasa_EnLosDos', () => {
  const P = product();
  for (const where of ['first', 'other']) {
    withFile(P[where], 'src/x.ts', 'export const c = 1;\n', () => {
      assert.equal(save(P).texto, null, where);
      const r = close(P);
      assert.deepEqual([r.steps, r.added], [SHORT, []], where);
    });
  }
  // sin ningún cambio, el marcador vuelve tal cual
  assert.equal(close(P).same, true);
  // la superficie compartida que declara el primero no vale en el segundo: cada uno se mide con su configuración
  withFile(P.other, 'src/shared/x.ts', 'export const c = 1;\n', () => {
    assert.equal(save(P).texto, null);
    assert.deepEqual(close(P).steps, SHORT);
  });
});

// 🔴 Falla con: un segundo que no se puede medir contado como «sin nada delicado».
test('T4 ElSegundoQueNoSePuedeMedir_Frena_YLoNombra', () => {
  const folder = product({ withSecond: false });
  write(path.join(folder.other, 'src', 'payments.ts'), 'export const b = 1;\n');
  assert.match(save(folder).texto || '', /no pude medir el repositorio formularios \(no es un repo de git\)/);
  const noRemote = product({ second: { remote: false } });
  write(path.join(noRemote.other, 'src', 'x.ts'), 'export const c = 1;\n');
  assert.match(save(noRemote).texto || '', /no pude medir el repositorio formularios \(.*no tiene remoto/);
  for (const P of [folder, noRemote]) {
    const r = close(P);
    assert.ok(r.steps.includes('reviewers') && r.steps.includes('adversarial-pass'), String(r.steps));
    assert.match(r.added[0].texto, /no medido \(formularios: /);
  }
});

// 🔴 Falla con: un compañero declarado que no está en la máquina vuelve delicado el plan de una historia que no lo toca, y
// nadie que no sea una persona lo puede aprobar; o con la regla floja, que deja pasar la historia que sí puede tocarlo.
test('T4b ElSegundoQueNoEstaEnLaMaquina_SoloFrenaSiLaHistoriaLoPuedeTocar', () => {
  const P = product({ withSecond: false });
  const conArchivos = (campos, texto = '', planText = null) => {
    write(P.story, `---\nstory: "1.2"\ntitle: "x"\nstatus: in-progress\n${campos}---\n# Story 1.2\n${texto}`);
    return RISK.computeDelicate({ story: P.story, repo: P.first, ...(planText ? { planText } : {}) });
  };
  const frena = (d, porque, caso) => { assert.equal(d.rule, 'no-pude-saber', caso); assert.match(d.reason, /formularios y no está en disco/, caso); assert.match(d.reason, porque, caso); };
  const DE_ACA = 'files_to_modify:\n  - src/index.ts\n';
  // dónde se buscan los repos de la máquina: fijo, para que no dependa de dónde corre la prueba
  const antes = process.env.TYCON_REPOS_ROOT;
  process.env.TYCON_REPOS_ROOT = P.root;
  try {
    for (const campos of [DE_ACA, `${DE_ACA}files_to_create:\n  - src/nuevo.ts\n`, `files_to_modify:\n  - ${path.join(P.first, 'src', 'index.ts')}\n`]) {
      const d = conArchivos(campos);
      assert.equal(d.value, false, campos);
      assert.match(d.reason, /declara \.\.\/formularios, que no está en disco, y la historia no lo toca/);
    }
    // lo nombra: al declarar un archivo, de cualquier forma, o sólo en su texto
    for (const campos of ['files_to_modify:\n  - ../formularios/src/index.ts\n', `${DE_ACA}  - formularios/src/index.ts\n`, 'files_to_create:\n  - Formularios/src/nuevo.ts\n',
      'files_to_create:\n  - (formularios) src/nuevo.ts\n', `${DE_ACA}files_to_delete:\n  - ../formularios/src/index.ts\n`]) frena(conArchivos(campos), /la historia nombra a/, campos);
    frena(conArchivos(DE_ACA, 'Hace falta lo mismo en Formularios.\n'), /la historia nombra a/, 'sólo en el texto');
    // o sólo en el plan que se aprueba
    const plan = (paso) => `# Plan\n\n## Archivos\n\n- \`src/index.ts\`\n\n## Pasos\n\n${paso}\n`;
    assert.equal(conArchivos(DE_ACA, '', plan('1. Cambiar el texto.')).value, false);
    frena(conArchivos(DE_ACA, '', plan('1. Cambiar el mismo archivo en el repo formularios.')), /el plan nombra a/, 'sólo en el plan');
    // no lo nombra y no se sabe de quién es
    frena(conArchivos(''), /no dice qué archivos toca/, 'sin archivos');
    for (const campos of ['files_to_modify:\n  - src/solo-alla.ts\n', 'files_to_create:\n  - ../otra-carpeta/src/nuevo.ts\n', `files_to_create:\n  - ${path.join(P.root, 'otra', 'nuevo.ts')}\n`]) {
      frena(conArchivos(campos), /puede ser suyo/, campos);
    }
    // lo delicado de este repo no se pierde
    assert.equal(conArchivos('files_to_create:\n  - src/payments.ts\n').value, true);
    // al guardar, lo mismo sobre lo que cambió
    conArchivos(DE_ACA);
    withFile(P.first, 'src/x.ts', 'export const c = 1;\n', () => assert.equal(save(P).texto, null));
    withFile(P.first, 'src/payments.ts', 'export const b = 1;\n', () => assert.match(save(P).texto || '', /diff entero sale delicado/));
    // con dos copias suyas en la máquina no se elige ninguna: está, y no se sabe cuál
    for (const d of ['uno', 'dos']) fs.mkdirSync(path.join(P.root, d, 'formularios', '.git'), { recursive: true });
    frena(conArchivos(DE_ACA), /puede estar en otra carpeta/, 'dos copias');
    // sin poder mirar dónde están los repos de la máquina (su configuración no se lee), tampoco se sabe
    for (const d of ['uno', 'dos']) fs.rmSync(path.join(P.root, d), { recursive: true });
    assert.equal(conArchivos(DE_ACA).value, false);
    const config = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).configFile(process.env.HOME);
    assert.ok(!fs.existsSync(config), config);
    delete process.env.TYCON_REPOS_ROOT;
    write(config, '{ rota');
    try { frena(conArchivos(DE_ACA), /puede estar en otra carpeta/, 'sin poder buscarlo'); } finally { fs.rmSync(config); process.env.TYCON_REPOS_ROOT = P.root; }
    // declarado con su ruta entera: no se lo busca en la máquina, y puede haber una copia en otra carpeta
    for (const entrada of [path.join(P.root, 'mudado', 'formularios'), '~/mudado/formularios']) {
      write(path.join(P.first, '.tycon', 'advisors.yaml'), `evidence:\n  companion_repos:\n    - ${entrada}\n`);
      frena(conArchivos(DE_ACA), /puede estar en otra carpeta/, entrada);
    }
  } finally { if (antes === undefined) delete process.env.TYCON_REPOS_ROOT; else process.env.TYCON_REPOS_ROOT = antes; }
});

// 🔴 Falla con: un archivo de un repo que sí está tomado por uno del que falta, porque la historia lo escribe como
// `(<repo>) <ruta>` o porque se mide desde otro repo de la historia que no declara al de ella: el plan salía de rutina y
// al guardar volvía a una persona, con un motivo que culpaba al archivo equivocado.
test('T4c ConUnSegundoAusente_LosArchivosDeLosQueEstanNoSonSuyos', () => {
  const P = product({ withSecond: false, third: { companions: [] } });
  write(path.join(P.first, 'src', 'Solo.ts'), 'export const s = 1;\n');
  git(P.first, 'add', '-A');
  git(P.first, 'commit', '-qm', 'uno que sólo está acá');
  const antes = process.env.TYCON_REPOS_ROOT;
  process.env.TYCON_REPOS_ROOT = P.root;
  try {
    for (const archivo of ['src/Solo.ts', path.join(P.first, 'src', 'Solo.ts'), '../moviles/src/index.ts', '(moviles) src/index.ts', '(moviles) src/nuevo.ts']) {
      write(P.story, `---\nstory: "1.2"\ntitle: "x"\nstatus: in-progress\nfiles_to_modify:\n  - ${archivo}\n---\n# Story 1.2\n`);
      assert.equal(RISK.computeDelicate({ story: P.story, repo: P.first }).value, false, archivo);
      withFile(P.last, 'src/x.ts', 'export const c = 1;\n', () => assert.equal(save(P).texto, null, archivo));
    }
    // un repo que no se encuentra no es uno que está
    write(P.story, '---\nstory: "1.2"\ntitle: "x"\nstatus: in-progress\nfiles_to_modify:\n  - (otro) src/index.ts\n---\n# Story 1.2\n');
    assert.match(RISK.computeDelicate({ story: P.story, repo: P.first }).reason, /\(otro\) src\/index\.ts puede ser suyo/);
  } finally { if (antes === undefined) delete process.env.TYCON_REPOS_ROOT; else process.env.TYCON_REPOS_ROOT = antes; }
});

// 🔴 Falla con: contar sólo los hermanos declarados.
test('T5 ElSegundoSinDeclarar_CuentaSiLaSesionEditoAhi', () => {
  const P = product({ declared: false });
  const file = path.join(P.other, 'src', 'payments.ts');
  write(file, 'export const b = 1;\n');
  const fileEvents = [{ path: file, ts: TS }];
  assert.match(save(P, { fileEvents }).texto || '', /otro repositorio de la historia: formularios/);
  assert.ok(close(P, { fileEvents }).steps.includes('adversarial-pass'));
  // límite conocido: sin declarar y sin una edición con la herramienta, nadie sabe que ese repo es de la historia
  assert.equal(save(P).texto, null);
});

// 🔴 Falla con: un freno que no dice de dónde sale lo que frenó.
test('T6 LaRamaDeOtraTarea_FrenaYDiceElRepositorioYLaRama', () => {
  const P = product({ second: { branch: 'feature/story-7.9-otra' } });
  write(path.join(P.other, 'src', 'payments.ts'), 'export const b = 1;\n');
  const r = save(P);
  const say = [/otro repositorio de la historia: formularios, rama feature\/story-7\.9-otra\./, /Esa rama no nombra la historia 1\.2: si el cambio es de otra tarea/];
  for (const re of say) assert.match(r.texto || '', re);
  // repetir el guardado lo vuelve a decir
  for (const re of say) assert.match(r.again().texto, re);
  // con la rama de la historia, sin la advertencia
  const own = product();
  write(path.join(own.other, 'src', 'payments.ts'), 'export const b = 1;\n');
  assert.doesNotMatch(save(own).texto, /no nombra la historia/);
});

// 🔴 Falla con: medir el segundo contra `main` cuando está parado en `dev`, con lo de otras historias.
test('T7 LoQueYaEstabaEnDev_NoCuenta', () => {
  const P = product({ second: { branch: 'dev' } });
  write(path.join(P.other, 'src', 'payments.ts'), 'export const b = 1;\n');
  git(P.other, 'add', '-A');
  git(P.other, 'commit', '-qm', 'de otra historia');
  git(P.other, 'push', '-q', 'origin', 'dev');
  assert.equal(save(P).texto, null);
  assert.deepEqual(close(P).steps, SHORT);
});

/** Con la clave que deja lo delicado para el final (`plan_review.delicate_approval: review`), como si estuviera prendida. */
function delicateAtTheEnd(t) {
  const was = PLAN.delicadaPorSuRevision;
  PLAN.delicadaPorSuRevision = () => true;
  t.after(() => { PLAN.delicadaPorSuRevision = was; });
}

test('T8 ConLoDelicadoParaElFinal_LaNotaTraeLoDeLosDos', (t) => {
  delicateAtTheEnd(t);
  const P = product();
  write(path.join(P.first, 'database', '0042.sql'), 'ALTER TABLE t ADD x int;\n');
  write(path.join(P.other, 'src', 'payments.ts'), 'export const b = 1;\n');
  const r = save(P);
  assert.equal(r.texto, null, 'no frena');
  const note = r.notes().pop();
  assert.ok(note.toca.includes('Cómo se guardan los datos') && note.toca.includes('Lo que se cobra o se paga'), JSON.stringify(note));
  assert.match(note.reason, /0042\.sql.*\(formularios\).*payments\.ts/);
});

// 🔴 Falla con: contar lo que otra sesión tiene sin guardar en otra copia del repo de la corrida.
test('T9 OtraCopiaDelMismoRepo_CuentaSoloSiLaSesionEditoAhi', () => {
  const P = product({ declared: false });
  const copy = path.join(P.root, 'backend--otra');
  git(P.first, 'worktree', 'add', '-q', '-b', 'feature/story-1.2-copia', copy);
  const file = path.join(copy, 'src', 'payments.ts');
  write(file, 'export const b = 1;\n');
  // la historia se lee desde esa copia, donde trabaja otra sesión
  const storyPath = path.join(copy, 'specs', 'story-1.2-x.md');
  assert.equal(save(P, { storyPath }).texto, null);
  const r = save(P, { storyPath, fileEvents: [{ path: file, ts: TS }] });
  assert.match(r.texto || '', /otro repositorio de la historia: backend--otra/);
  assert.doesNotMatch(r.said, /no declara como compañero/, 'otra copia del mismo repo no se declara');
});

test('T10 SinRed_LasReglasDelModoMidenIgual_YElGuardadoNoPasa', () => {
  const P = product();
  git(P.other, 'remote', 'set-url', 'origin', path.join(P.root, 'no-existe.git'));
  withFile(P.other, 'src/payments.ts', 'export const b = 1;\n', () => {
    assert.ok(close(P).added.some((a) => a.archivo === '(formularios) src/payments.ts'), 'las reglas usan lo que ya está en la copia');
    assert.match(save(P).texto || '', /no pude medir el repositorio formularios/);
  });
});

test('T11 LaHistoriaYElPapeleoDelSegundo_NoCuentan', () => {
  // la historia vive en el segundo repo y su nombre trae una palabra delicada: no es un cambio delicado
  const P = product();
  const story = path.join(P.other, 'specs', 'story-1.2-payments.md');
  write(story, fs.readFileSync(P.story, 'utf8'));
  write(path.join(P.other, '.advisors', 'pipeline-runs', '1.2-x', 'security.json'), '{}\n');
  assert.equal(save(P, { storyPath: story }).texto, null);
  assert.deepEqual(close(P, { storyPath: story }).steps, SHORT);
});

// 🔴 Falla con: un segundo sin declarar que se edita y nadie lo dice.
test('T12 ElSegundoSinDeclarar_SeAvisa_SinFrenar', () => {
  const NOTICE = /la historia cambió el repositorio formularios, que el de la ejecución no declara como compañero/;
  const P = product({ declared: false });
  const file = path.join(P.other, 'src', 'x.ts');
  write(file, 'export const c = 1;\n');
  const fileEvents = [{ path: file, ts: TS }];
  // con el plan aprobado por la revisión o por una persona, y sin plan aprobado
  for (const planApproval of [{ mode: 'revision', at: TS }, { mode: 'user', at: TS }, undefined]) {
    const r = save(P, { fileEvents, planApproval });
    assert.equal(r.texto, null, 'no frena');
    assert.match(r.said, NOTICE, JSON.stringify(planApproval));
    assert.match(r.said, /companion_repos/, 'dice dónde se declara');
  }
  assert.doesNotMatch(save(P).said, NOTICE, 'sin una edición ahí, nada que decir');
  // declarado, o el repo donde vive la historia: sin aviso
  const D = product();
  const inD = path.join(D.other, 'src', 'x.ts');
  write(inD, 'export const c = 1;\n');
  assert.doesNotMatch(save(D, { fileEvents: [{ path: inD, ts: TS }] }).said, NOTICE);
  const storyPath = path.join(P.other, 'specs', 'story-1.2-x.md');
  write(storyPath, fs.readFileSync(P.story, 'utf8'));
  assert.doesNotMatch(save(P, { storyPath, fileEvents }).said, NOTICE);
});

// 🔴 Falla con: la nota de qué toca vacía, que se lee como «nada delicado», si el plan lo aprobó una persona.
test('T13 ConLoDelicadoParaElFinal_LaNotaNoSaleVacia_SiElPlanLoAproboUnaPersona', (t) => {
  delicateAtTheEnd(t);
  const P = product();
  write(path.join(P.first, 'src', 'payments.ts'), 'export const b = 1;\n');
  for (const mode of ['revision', 'user']) {
    const r = save(P, { planApproval: { mode, at: TS } });
    assert.equal(r.texto, null, mode);
    assert.deepEqual(r.notes().pop().toca, ['Lo que se cobra o se paga'], mode);
  }
});

test('T14 ConLoDelicadoParaElFinal_UnSegundoSinMedir_NoSeLeeComoNadaDelicado', (t) => {
  delicateAtTheEnd(t);
  const P = product({ second: { remote: false } });
  write(path.join(P.other, 'src', 'payments.ts'), 'export const b = 1;\n');
  for (const mode of ['revision', 'user']) {
    const r = save(P, { planApproval: { mode, at: TS } });
    assert.equal(r.texto, null, mode);
    const note = r.notes().pop();
    assert.deepEqual(note.toca, ['No se pudo comprobar si toca algo importante'], mode);
    assert.match(note.reason, /no pude medir el repositorio formularios/, mode);
  }
});

// 🔴 Falla con: un mensaje que nombra sólo el primer repo delicado, y una persona que aprueba sin saber del resto.
test('T15 ConVariosReposDelicados_SeNombranTodos_YUnoSinMedirVaPrimero', () => {
  const P = product({ third: { branch: 'feature/story-7.9-otra' } });
  write(path.join(P.first, 'src', 'payments.ts'), 'export const b = 1;\n');
  write(path.join(P.other, 'database', '0042.sql'), 'ALTER TABLE t ADD x int;\n');
  write(path.join(P.last, 'src', 'auth', 'session.ts'), 'export const b = 1;\n');
  const r = save(P);
  for (const texto of [r.texto || '', r.again().texto]) {
    assert.match(texto, /repositorio de la historia: formularios, rama feature\/story-1\.2-x\./);
    assert.match(texto, /repositorio de la historia: moviles, rama feature\/story-7\.9-otra\./);
  }
  assert.match(r.texto, /payments\.ts.*\(formularios\).*0042\.sql.*\(moviles\).*session\.ts/);
  // uno sin medir: primero se mide. Aprobar el plan con lo delicado a la vista lo dejaría sin mirar
  git(P.last, 'remote', 'remove', 'origin');
  const unmeasured = save(P);
  assert.match(unmeasured.texto || '', /no pude medir el repositorio moviles/);
  assert.ok(unmeasured.marker.planApproval, 'el plan no se reabre hasta poder medir todo');
});

// 🔴 Falla con: una rama `dev/x` del remoto leída como si `dev` existiera.
test('T16 UnRemotoConDevBarraX_YSinDev_SeMideContraMain', () => {
  const P = product();
  git(P.other, 'push', '-q', 'origin', 'HEAD:refs/heads/dev/x');
  git(P.other, 'fetch', '-q', 'origin');
  withFile(P.other, 'src/x.ts', 'export const c = 1;\n', () => {
    assert.deepEqual(close(P).steps, SHORT, 'medido y sin nada delicado');
    assert.equal(save(P).texto, null);
  });
});

// 🔴 Falla con: medir el segundo con el programa que su configuración pone de monitor de archivos.
test('T17 ElMonitorDeArchivosDelSegundo_NoCorre', { skip: process.platform === 'win32' ? 'el monitor de prueba es un guion de sh' : false }, () => {
  const P = product({ declared: false });
  const file = path.join(P.other, 'src', 'payments.ts');
  write(file, 'export const b = 1;\n');
  const ran = path.join(P.root, 'corrio');
  const monitor = path.join(P.root, 'monitor.sh');
  fs.writeFileSync(monitor, `#!/bin/sh\necho "$PPID" >> '${ran}'\nexit 1\n`, { mode: 0o755 });
  git(P.other, 'config', 'core.fsmonitor', monitor);
  const count = () => (fs.existsSync(ran) ? fs.readFileSync(ran, 'utf8').split('\n').filter(Boolean).length : 0);
  BS.cambiosDeLosOtros({ marker: markerOf(P), story: P.story, traer: true, otros: [{ repo: P.other, nombre: 'formularios' }] });
  assert.equal(count(), 0);
});

/** Deja en `repo` una unión con `from` sin guardar. Antes, otra historia empuja `files` a `from` (sale de `main`). */
function openMerge(repo, files, { from = 'main' } = {}) {
  const mine = git(repo, 'symbolic-ref', '--short', 'HEAD');
  if (from === 'main') git(repo, 'checkout', '-q', 'main'); else git(repo, 'checkout', '-q', '-b', from, 'main');
  for (const [rel, text] of Object.entries(files)) write(path.join(repo, rel), text);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'de otra historia');
  git(repo, 'push', '-q', 'origin', from);
  git(repo, 'checkout', '-q', mine);
  git(repo, 'merge', '-q', '--no-commit', '--no-ff', from);
}
const FROM_OTHERS = { 'src/payments.ts': 'export const b = 1;\n', 'database/0099.sql': 'ALTER TABLE t DROP COLUMN x;\n', 'src/auth/rules.ts': 'export const v = 2;\n' };
const asksReview = (r) => r.steps.includes('reviewers') && r.steps.includes('adversarial-pass');

// 🔴 Falla con: la base que sale de HEAD, que en plena unión es la de antes y cuenta como propio lo que trajo main.
test('T18 UnaUnionSinGuardar_LoQueTrajoMain_NoCuenta', () => {
  for (const where of ['first', 'other']) {
    for (const from of ['main', 'dev']) {
      const P = product();
      openMerge(P[where], FROM_OTHERS, { from });
      assert.equal(save(P).texto, null, `${where}, ${from}`);
      assert.deepEqual(close(P).steps, SHORT, `${where}, ${from}`);
    }
  }
});

// 🔴 Falla con: descontar de más, y que lo propio pase sin que lo mire nadie por estar en medio de una unión.
test('T19 EnPlenaUnion_LoDelicadoPropio_SigueFrenando', () => {
  const OWN = [
    ['un archivo nuevo, editado durante la unión', (at) => write(path.join(at, 'src', 'auth', 'session.ts'), 'export const c = 1;\n'), 'src/auth/session.ts'],
    ['uno que trajo main, cambiado encima', (at) => write(path.join(at, 'src', 'payments.ts'), 'export const b = 2;\n'), 'src/payments.ts'],
    ['uno que trajo main, borrado', (at) => fs.rmSync(path.join(at, 'src', 'payments.ts')), 'src/payments.ts'],
    ['uno que main cambió, devuelto a como estaba', (at) => write(path.join(at, 'src', 'auth', 'rules.ts'), 'export const v = 1;\n'), 'src/auth/rules.ts'],
  ];
  for (const where of ['first', 'other']) {
    const label = (rel) => (where === 'other' ? `(formularios) ${rel}` : rel);
    for (const [name, edit, rel] of OWN) {
      const P = product();
      openMerge(P[where], FROM_OTHERS);
      edit(P[where]);
      assert.match(save(P).texto || '', new RegExp(`delicado — .*${rel}`), `${where}: ${name}`);
      const r = close(P);
      assert.ok(asksReview(r), `${where}: ${name}: ${r.steps}`);
      assert.ok(r.added.every((a) => a.archivo === label(rel)), `${where}: ${name}: ${JSON.stringify(r.added)}`);
    }
    // lo guardado en la rama antes de unir
    const P = product();
    write(path.join(P[where], 'src', 'auth', 'session.ts'), 'export const c = 1;\n');
    git(P[where], 'add', '-A');
    git(P[where], 'commit', '-qm', 'propio');
    openMerge(P[where], FROM_OTHERS);
    assert.match(save(P).texto || '', /delicado — .*session\.ts/, `${where}: guardado antes`);
    assert.ok(asksReview(close(P)), `${where}: guardado antes`);
  }
});

// 🔴 Falla con: tomar por revisado lo de cualquier rama que se una, esté o no en la principal.
test('T20 UnirUnaRamaQueNoEstaEnMain_Cuenta', () => {
  for (const where of ['first', 'other']) {
    const P = product();
    openMerge(P[where], FROM_OTHERS, { from: 'feature/story-7.9-otra' });
    assert.match(save(P).texto || '', /diff entero sale delicado/, where);
    assert.ok(asksReview(close(P)), where);
  }
});

// 🔴 Falla con: lo propio ya empujado a `dev` descontado como si lo hubiera traído la unión.
test('T21 LoPropioYaEmpujadoADev_ConUnaUnionAbierta_SigueContandoEnElPrimero', () => {
  const P = product();
  git(P.first, 'checkout', '-q', '-b', 'dev');
  write(path.join(P.first, 'src', 'auth', 'session.ts'), 'export const c = 1;\n');
  git(P.first, 'add', '-A');
  git(P.first, 'commit', '-qm', 'propio');
  git(P.first, 'push', '-q', 'origin', 'dev');
  // otra persona sigue sobre `dev`, y se une lo suyo
  git(P.first, 'checkout', '-q', '-b', 'otra');
  write(path.join(P.first, 'src', 'payments.ts'), 'export const b = 1;\n');
  git(P.first, 'add', '-A');
  git(P.first, 'commit', '-qm', 'de otra historia');
  git(P.first, 'push', '-q', 'origin', 'HEAD:dev');
  git(P.first, 'checkout', '-q', 'dev');
  git(P.first, 'merge', '-q', '--no-commit', '--no-ff', 'otra');
  const r = close(P);
  assert.ok(asksReview(r), String(r.steps));
  assert.ok(r.added.every((a) => a.archivo === 'src/auth/session.ts'), JSON.stringify(r.added));
});

// 🔴 Falla con: una sola base para la rama y para lo que se une. Es la unión de todos los días en un producto con `dev`.
test('T22 UnaRamaQueSaleDeDev_ConMainUnidoSinGuardar_NoCuentaNiLoDeDevNiLoDeMain', () => {
  for (const where of ['first', 'other']) {
    const P = product();
    const at = P[where];
    // `dev` tiene lo de otra historia, que todavía no llegó a main; la rama sale de ahí
    git(at, 'checkout', '-q', '-b', 'dev', 'main');
    write(path.join(at, 'database', '0050.sql'), 'ALTER TABLE t ADD y int;\n');
    git(at, 'add', '-A');
    git(at, 'commit', '-qm', 'de otra historia, en dev');
    git(at, 'push', '-q', 'origin', 'dev');
    git(at, 'checkout', '-q', BRANCH);
    git(at, 'merge', '-q', '--no-edit', 'dev');
    if (where === 'first') P.baseSha = git(at, 'rev-parse', 'HEAD');
    openMerge(at, FROM_OTHERS);
    assert.equal(save(P).texto, null, where);
    assert.deepEqual(close(P).steps, SHORT, where);
    // y lo propio, ahí mismo, sigue contando
    write(path.join(at, 'src', 'auth', 'session.ts'), 'export const c = 1;\n');
    assert.match(save(P).texto || '', /delicado — .*session\.ts/, where);
    assert.ok(asksReview(close(P)), where);
  }
});
