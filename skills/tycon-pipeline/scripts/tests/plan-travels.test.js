'use strict';
// plan-travels.test.js — el plan aprobado de cada corrida (`step-02-bmad-plan.md`) viaja por git, como el registro de
// revisores.
//
// Por qué: en un equipo, quien revisa el pedido, quien retoma la historia en otra máquina y quien audita una historia
// cerrada leen sólo lo que viaja por git. El plan quedaba en la máquina de quien corrió el pipeline: el bloque canónico
// ignora todo lo de la carpeta de la corrida salvo el registro de revisores, los hallazgos y las aprobaciones. Sólo el
// plan viaja: los informes de cada revisor y los volcados siguen siendo efímeros. Que el portón exija el plan queda
// fuera.
//
// Viaja una COPIA con nombre propio, `step-02-plan-aprobado.md`, que se escribe al anotar la aprobación del plan. El
// borrador, `step-02-bmad-plan.md`, sigue siempre ignorado: un plan sin aprobar no viaja, ni con `git add -A`.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const LINEA = '!**/.advisors/pipeline-runs/*/step-02-plan-aprobado.md';
const BORRADOR = 'step-02-bmad-plan.md';
const APROBADO = 'step-02-plan-aprobado.md';
const aprobar = (runDir) => require(path.join(SCRIPTS, 'lib', 'approvals.js')).anotar(runDir, { que: 'plan', tipo: 'manual', quien: 'ana@example.com', via: 'chat', cita: 'dale, aprobado' });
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
  assert.equal(ignorado(repo, `${CORRIDA}/${APROBADO}`), false, 'el plan aprobado viaja');
  assert.equal(ignorado(repo, `${CORRIDA}/${BORRADOR}`), true, 'el borrador no viaja');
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
  assert.equal(ignorado(viejo, `${CORRIDA}/${APROBADO}`), true);
  assert.deepEqual(aplicar(viejo).filter((l) => !l.startsWith('#')), [LINEA]);
  assert.equal(ignorado(viejo, `${CORRIDA}/${APROBADO}`), false);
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
    assert.equal(ignorado(repo, `${CORRIDA}/${APROBADO}`), true, nombre);
    const r = pipeline.computeGitignoreNeeds(pipeline.gitIgnoraProbe(repo), { gitignore: texto });
    assert.ok(!r.append.includes(LINEA), `${nombre}: no agrega la línea`);
    assert.ok(r.notices.some((n) => /step-02-plan-aprobado\.md/.test(n)), `${nombre}: avisa que el plan no viaja: ${JSON.stringify(r.notices)}`);
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

// Sólo el plan APROBADO: la copia corre también al escribir el registro de revisores, antes de «Aprobar el plan». Un plan
// sin su línea en el registro de aprobaciones no se copia.
test('T3b PrepararElPullRequest_PlanSinAprobar_NoSeCopia', () => {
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
  assert.ok(!r.copied.some((c) => /step-02/.test(c)), JSON.stringify(r.copied));
  assert.ok(!fs.existsSync(path.join(dest, BORRADOR)) && !fs.existsSync(path.join(dest, APROBADO)), 'sin registro de aprobaciones');
  // con el registro, pero sin la línea del plan (sólo la maqueta): tampoco
  require(path.join(SCRIPTS, 'lib', 'approvals.js')).anotar(runDir, { que: 'maqueta', tipo: 'manual', quien: 'ana@example.com' });
  projectRunToStoryRepo(runDir, story);
  assert.ok(!fs.existsSync(path.join(dest, APROBADO)), 'con el registro y sin el plan aprobado');
  assert.ok(!fs.existsSync(path.join(runDir, APROBADO)), 'la maqueta aprobada no escribe la copia del plan');
  for (const d of [proyecto, codigo]) fs.rmSync(d, { recursive: true, force: true });
});

test('T3 PrepararElPullRequest_ProyectaElPlanAlRepoDeLaHistoria', () => {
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
  aprobar(runDir);
  assert.equal(fs.readFileSync(path.join(runDir, APROBADO), 'utf8'), '# Plan\n\n1. Hacer lo aprobado.\n', 'aprobar escribe la copia');
  fs.writeFileSync(path.join(runDir, 'step-05-advisor-reports', 'sec.md'), 'pesado');
  const r = projectRunToStoryRepo(runDir, story);
  const dest = path.join(proyecto, CORRIDA);
  assert.equal(r.projected, true);
  assert.ok(r.copied.includes(APROBADO), JSON.stringify(r.copied));
  assert.ok(!r.copied.includes(BORRADOR), 'el borrador no se copia');
  assert.equal(fs.readFileSync(path.join(dest, APROBADO), 'utf8'), '# Plan\n\n1. Hacer lo aprobado.\n');
  assert.ok(!fs.existsSync(path.join(dest, 'step-05-advisor-reports')), 'la carpeta no viaja: sólo el plan');
  // una corrida sin plan (cortada antes de «Armar el plan») proyecta lo demás igual
  for (const p of [BORRADOR, APROBADO]) fs.unlinkSync(path.join(runDir, p));
  fs.rmSync(dest, { recursive: true, force: true });
  const sinPlan = projectRunToStoryRepo(runDir, story);
  assert.equal(sinPlan.projected, true);
  assert.ok(!sinPlan.copied.some((c) => /step-02/.test(c)));
  for (const d of [proyecto, codigo]) fs.rmSync(d, { recursive: true, force: true });
});

// Mismo repo para el código y la historia: una corrida abandonada antes de aprobar deja su borrador, y un `git add -A`
// no lo suma. Aprobado, entra la copia y el borrador sigue afuera.
test('T5 MismoRepo_CorridaAbandonada_AddTodoNoSumaElPlan', () => {
  const pipeline = require(path.join(SCRIPTS, 'pipeline.js'));
  const repo = tmp('plan-add-');
  git(repo, 'init', '-q');
  fs.writeFileSync(path.join(repo, '.gitignore'), pipeline.GITIGNORE_ADVISORS.join('\n') + '\n');
  const runDir = path.join(repo, CORRIDA);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, BORRADOR), '# Plan sin aprobar\n');
  fs.writeFileSync(path.join(runDir, 'review-roster.json'), '{"version":1}');
  const enElIndice = () => git(repo, 'ls-files', '--', CORRIDA).stdout.split('\n').filter(Boolean).map((p) => path.basename(p)).sort();
  assert.equal(git(repo, 'add', '-A').status, 0);
  assert.deepEqual(enElIndice(), ['review-roster.json'], 'sin aprobar, el plan no entra');
  aprobar(runDir);
  assert.equal(git(repo, 'add', '-A').status, 0);
  assert.deepEqual(enElIndice(), ['approvals.jsonl', APROBADO, 'review-roster.json'].sort(), 'aprobado, entra la copia y el borrador no');
  fs.rmSync(repo, { recursive: true, force: true });
});

// Si el plan cambia después de aprobado, viaja la copia aprobada, que quedó vieja: «Preparar el pull request» lo avisa en una
// línea y no frena. Sin copia (no se aprobó) o con las dos iguales, nada.
test('T6 PrepararElPullRequest_PlanCambiadoDespuesDeAprobar_Avisa', () => {
  const approvals = require(path.join(SCRIPTS, 'lib', 'approvals.js'));
  assert.equal(typeof approvals.avisoDelPlanCambiado, 'function', 'falta avisoDelPlanCambiado');
  const runDir = path.join(tmp('plan-cambio-'), CORRIDA);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, BORRADOR), '# Plan\n');
  assert.equal(approvals.avisoDelPlanCambiado(runDir), null, 'sin aprobar: nada');
  aprobar(runDir);
  assert.equal(approvals.avisoDelPlanCambiado(runDir), null, 'recién aprobado: nada');
  fs.writeFileSync(path.join(runDir, BORRADOR), '# Plan\n\n2. Algo nuevo.\n');
  const aviso = approvals.avisoDelPlanCambiado(runDir);
  assert.match(String(aviso), /el plan cambió después de aprobarlo; viaja el aprobado: aprobá de nuevo si el cambio vale/);
  aprobar(runDir);
  assert.equal(approvals.avisoDelPlanCambiado(runDir), null, 'aprobado de nuevo: nada');
  // el cierre de «Preparar el pull request» lo imprime
  const cierre = fs.readFileSync(path.join(SCRIPTS, 'lib', 'marker-complete-step.js'), 'utf8');
  assert.match(cierre, /avisoDelPlanCambiado\(/, 'el cierre del paso no lo llama');
});

// El .gitignore del arnés no la lleva: ignora la carpeta de corridas entera (tampoco deja viajar el registro de
// revisores), y con la línea publicaría en el repo público los planes de las corridas del propio arnés.
test('T4 LaGuia_TraeLaLinea', () => {
  for (const g of ['guides/ci-gate.md', 'guides/ci-gate.en.md']) {
    assert.ok(fs.readFileSync(path.join(RAIZ, g), 'utf8').split(/\r?\n/).includes(LINEA), g);
  }
});
