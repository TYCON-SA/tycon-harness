'use strict';
// plan-travels.test.js — el plan aprobado de cada corrida (`step-02-bmad-plan.md`) viaja por git, como el registro de
// revisores.
//
// Por qué: en un equipo, quien revisa el pedido, quien retoma la historia en otra máquina y quien audita una historia
// cerrada leen sólo lo que viaja por git. El plan quedaba en la máquina de quien corrió el pipeline: el bloque canónico
// ignora todo lo de la carpeta de la corrida salvo el registro de revisores, los hallazgos y las aprobaciones. Sólo el
// plan viaja: los informes de cada revisor y los volcados siguen siendo efímeros. Que el portón exija el plan queda
// fuera.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const LINEA = '!**/.advisors/pipeline-runs/*/step-02-bmad-plan.md';
const CORRIDA = '.advisors/pipeline-runs/9.95-20991231120000';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const git = (repo, ...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
const ignorado = (repo, rel) => git(repo, 'check-ignore', '-q', '--', rel).status === 0;

test('T1 BloqueCanonico_DejaViajarSoloElPlan', () => {
  const pipeline = require(path.join(SCRIPTS, 'pipeline.js'));
  assert.ok(pipeline.GITIGNORE_ADVISORS.includes(LINEA), 'el bloque canónico trae la línea del plan');
  const repo = tmp('plan-gi-');
  git(repo, 'init', '-q');
  fs.writeFileSync(path.join(repo, '.gitignore'), pipeline.GITIGNORE_ADVISORS.join('\n') + '\n');
  assert.equal(ignorado(repo, `${CORRIDA}/step-02-bmad-plan.md`), false, 'el plan viaja');
  assert.equal(ignorado(repo, `${CORRIDA}/review-roster.json`), false, 'el registro de revisores sigue viajando');
  for (const efimero of ['step-01-start.md', 'step-06-consolidated-report.md', 'step-05-advisor-reports/sec.md', 'timing-dump-1.json']) {
    assert.equal(ignorado(repo, `${CORRIDA}/${efimero}`), true, `${efimero} sigue sin viajar`);
  }
  fs.rmSync(repo, { recursive: true, force: true });
});

test('T2 Arranque_RepoConElBloqueViejo_AgregaSoloLaLineaDelPlan', () => {
  const pipeline = require(path.join(SCRIPTS, 'pipeline.js'));
  const aplicar = (repo) => {
    const gi = path.join(repo, '.gitignore');
    const { append } = pipeline.computeGitignoreNeeds(pipeline.gitIgnoraProbe(repo), { gitignore: fs.readFileSync(gi, 'utf8') });
    if (append.length) fs.appendFileSync(gi, append.join('\n') + '\n');
    return append;
  };
  // El bloque de antes de esta línea: el plan no viaja, y el arranque agrega sólo su línea, una vez.
  const viejo = tmp('plan-gi-');
  git(viejo, 'init', '-q');
  fs.writeFileSync(path.join(viejo, '.gitignore'), [...pipeline.GITIGNORE_ADVISORS.filter((l) => l !== LINEA), '.dashboard/'].join('\n') + '\n');
  assert.equal(ignorado(viejo, `${CORRIDA}/step-02-bmad-plan.md`), true);
  assert.deepEqual(aplicar(viejo).filter((l) => !l.startsWith('#')), [LINEA]);
  assert.equal(ignorado(viejo, `${CORRIDA}/step-02-bmad-plan.md`), false);
  assert.equal(ignorado(viejo, `${CORRIDA}/step-01-start.md`), true, 'agregar el plan no suelta lo efímero');
  assert.deepEqual(aplicar(viejo), [], 'idempotente');
  // Un repo que decidió ignorar `.advisors/` entero no se toca: es su decisión.
  const todo = tmp('plan-gi-');
  git(todo, 'init', '-q');
  fs.writeFileSync(path.join(todo, '.gitignore'), '.advisors/\n.dashboard/\n');
  assert.deepEqual(aplicar(todo), []);
  for (const d of [viejo, todo]) fs.rmSync(d, { recursive: true, force: true });
});

// La línea se agrega sólo sobre el bloque canónico reconocible: un bloque editado a mano (le falta una línea, o decide
// algo propio sobre el plan) es una decisión del repo, y la negación al final la pisaría. Ahí se avisa y no se toca.
test('T2b Arranque_BloqueEditadoAMano_NoAgregaYAvisa', () => {
  const pipeline = require(path.join(SCRIPTS, 'pipeline.js'));
  const sinPlan = pipeline.GITIGNORE_ADVISORS.filter((l) => l !== LINEA);
  const casos = {
    'el plan, ignorado a propósito': [...sinPlan, '**/.advisors/pipeline-runs/*/step-02-*.md', '.dashboard/'],
    'sin la línea de los hallazgos': [...sinPlan.filter((l) => l !== '!**/.advisors/pipeline-runs/*/findings.json'), '.dashboard/'],
  };
  for (const [nombre, lineas] of Object.entries(casos)) {
    const repo = tmp('plan-gi-');
    git(repo, 'init', '-q');
    const texto = lineas.join('\n') + '\n';
    fs.writeFileSync(path.join(repo, '.gitignore'), texto);
    assert.equal(ignorado(repo, `${CORRIDA}/step-02-bmad-plan.md`), true, nombre);
    const r = pipeline.computeGitignoreNeeds(pipeline.gitIgnoraProbe(repo), { gitignore: texto });
    assert.ok(!r.append.includes(LINEA), `${nombre}: no agrega la línea`);
    assert.ok(r.notices.some((n) => /step-02-bmad-plan\.md/.test(n)), `${nombre}: avisa que el plan no viaja: ${JSON.stringify(r.notices)}`);
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

// Sólo el plan APROBADO: la copia corre también al escribir el registro de revisores, antes de «Aprobar el plan». Un plan
// sin su línea en el registro de aprobaciones no se copia.
test('T3b PrepararElCommit_PlanSinAprobar_NoSeCopia', () => {
  const { projectRunToStoryRepo } = require(path.join(SCRIPTS, 'pipeline.js'));
  const proyecto = tmp('plan-story-');
  const codigo = tmp('plan-code-');
  for (const d of [proyecto, codigo]) git(d, 'init', '-q');
  fs.mkdirSync(path.join(proyecto, 'specs'), { recursive: true });
  const story = path.join(proyecto, 'specs', '9-95.md');
  fs.writeFileSync(story, '---\nstory: "9.95"\n---\n');
  const runDir = path.join(codigo, CORRIDA);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'review-roster.json'), '{"version":1}');
  fs.writeFileSync(path.join(runDir, 'step-02-bmad-plan.md'), '# Plan sin aprobar\n');
  const dest = path.join(proyecto, CORRIDA);
  const r = projectRunToStoryRepo(runDir, story);
  assert.ok(!r.copied.includes('step-02-bmad-plan.md'), JSON.stringify(r.copied));
  assert.ok(!fs.existsSync(path.join(dest, 'step-02-bmad-plan.md')), 'sin registro de aprobaciones');
  // con el registro, pero sin la línea del plan (sólo la maqueta): tampoco
  fs.writeFileSync(path.join(runDir, 'approvals.jsonl'), JSON.stringify({ que: 'maqueta', tipo: 'manual' }) + '\n');
  projectRunToStoryRepo(runDir, story);
  assert.ok(!fs.existsSync(path.join(dest, 'step-02-bmad-plan.md')), 'con el registro y sin el plan aprobado');
  for (const d of [proyecto, codigo]) fs.rmSync(d, { recursive: true, force: true });
});

test('T3 PrepararElCommit_ProyectaElPlanAlRepoDeLaHistoria', () => {
  const { projectRunToStoryRepo } = require(path.join(SCRIPTS, 'pipeline.js'));
  const proyecto = tmp('plan-story-');
  const codigo = tmp('plan-code-');
  for (const d of [proyecto, codigo]) git(d, 'init', '-q');
  fs.mkdirSync(path.join(proyecto, 'specs'), { recursive: true });
  const story = path.join(proyecto, 'specs', '9-95.md');
  fs.writeFileSync(story, '---\nstory: "9.95"\n---\n');
  const runDir = path.join(codigo, CORRIDA);
  fs.mkdirSync(path.join(runDir, 'step-05-advisor-reports'), { recursive: true });
  fs.writeFileSync(path.join(runDir, 'review-roster.json'), '{"version":1}');
  fs.writeFileSync(path.join(runDir, 'step-02-bmad-plan.md'), '# Plan\n\n1. Hacer lo aprobado.\n');
  fs.writeFileSync(path.join(runDir, 'approvals.jsonl'), JSON.stringify({ que: 'plan', tipo: 'manual' }) + '\n');
  fs.writeFileSync(path.join(runDir, 'step-05-advisor-reports', 'sec.md'), 'pesado');
  const r = projectRunToStoryRepo(runDir, story);
  const dest = path.join(proyecto, CORRIDA);
  assert.equal(r.projected, true);
  assert.ok(r.copied.includes('step-02-bmad-plan.md'), JSON.stringify(r.copied));
  assert.equal(fs.readFileSync(path.join(dest, 'step-02-bmad-plan.md'), 'utf8'), '# Plan\n\n1. Hacer lo aprobado.\n');
  assert.ok(!fs.existsSync(path.join(dest, 'step-05-advisor-reports')), 'la carpeta no viaja: sólo el plan');
  // una corrida sin plan (cortada antes de «Armar el plan») proyecta lo demás igual
  fs.unlinkSync(path.join(runDir, 'step-02-bmad-plan.md'));
  fs.rmSync(dest, { recursive: true, force: true });
  const sinPlan = projectRunToStoryRepo(runDir, story);
  assert.equal(sinPlan.projected, true);
  assert.ok(!sinPlan.copied.includes('step-02-bmad-plan.md'));
  for (const d of [proyecto, codigo]) fs.rmSync(d, { recursive: true, force: true });
});

// El .gitignore del arnés no la lleva: ignora la carpeta de corridas entera (tampoco deja viajar el registro de
// revisores), y con la línea publicaría en el repo público los planes de las corridas del propio arnés.
test('T4 LaGuia_TraeLaLinea', () => {
  for (const g of ['guides/ci-gate.md', 'guides/ci-gate.en.md']) {
    assert.ok(fs.readFileSync(path.join(RAIZ, g), 'utf8').split(/\r?\n/).includes(LINEA), g);
  }
});
