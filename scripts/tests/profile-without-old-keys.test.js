#!/usr/bin/env node
/**
 * Volver a esta versión con el perfil del equipo ya limpio.
 *
 * Cuando los modos de trabajo salgan, el perfil del equipo deja de tener las claves que ellos reemplazan. Una máquina que
 * vuelve a esta versión lee ese perfil limpio: tiene que quedar con los valores de fábrica, sin decir que la configuración
 * está rota y sin frenar. Y con las claves puestas, vale lo que dicen: así el caso de fábrica no da verde por no mirarlas.
 *
 * Se pregunta con los mismos lectores que usan el pipeline y los ganchos, sobre un arnés de juguete con un perfil
 * inventado. «De fábrica» es lo que contestan sin ningún perfil, no una lista de valores escrita acá.
 *
 * Se borra junto con esas claves, un mes después de prender los modos en los productos.
 *
 * Uso: node --test scripts/tests/profile-without-old-keys.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const PIPELINE_LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const CONFIG = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
const REPOS = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'));
const MODELS = require(path.join(PIPELINE_LIB, 'models.js'));
const PLAN = require(path.join(PIPELINE_LIB, 'plan-review.js'));

// este lector mira la variable del proceso, no un entorno que se le pase: la de la máquina de quien prueba no cuenta
delete process.env.TYCON_PLAN_ROUTINE_APPROVAL;

const repo = (name) => ({ platform: 'github', org: 'acme', repo: name });
const BASE = { version: 1, public: repo('harness'), profile: repo('profile'), operations: repo('operations') };

// Las claves que los modos reemplazan, por archivo, cada una con un valor distinto del de fábrica.
const OLD_REPOS = {
  plan_review: { routine_approval: 'person', routine: 'always', routine_owner_away: 'wait' },
  deep_review: { default: 'always', delicate: 'ask', small_max_files: 9, small_routine_day: 'run', small_routine_owner_away: 'skip', large_routine: 'ask' },
  review: { max_rounds: 5 },
  coverage: { min_touched_lines_pct: 60 },
  control_profiles: { liviano: ['x'] },
  models: { reviewers: 'opus', reviewers_reloop: 'haiku', adversarial: { model: 'haiku', heavy: 'sonnet', story: 'haiku' } },
};
const OLD_PROFILE = {
  short_path: { coordinator_max_files: 3, max_files: 6 },
  pipeline: { status_comment: 'off' },
  qa: { manual_check: 'required' },
  integrations: { engram: true },
  approvals: { delegated_signing: ['plan-approval'], owner_only: ['critical-waiver'] },
};

const temporary = [];
process.on('exit', () => { for (const d of temporary) fs.rmSync(d, { recursive: true, force: true }); });
function tmp(prefix) { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); temporary.push(d); return d; }

/** Un arnés de juguete con ese perfil, o sin ninguno: `{ arnes, home, env }`, como los pide el lector de la configuración. */
function harnessWith(files) {
  const home = tmp('perfil-limpio-casa-');
  const tree = tmp('perfil-limpio-arnes-');
  fs.mkdirSync(path.join(tree, 'scripts'));
  fs.writeFileSync(path.join(tree, 'scripts', 'install-tycon-hooks.sh'), '');
  fs.symlinkSync(path.join(ROOT, 'scripts', 'lib'), path.join(tree, 'scripts', 'lib'), 'junction');
  if (files) {
    fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify({ ...BASE, ...files.repos }));
    fs.writeFileSync(path.join(tree, 'team-profile.json'), JSON.stringify(files.profile));
  }
  return { arnes: tree, home, env: { TYCON_GUIDES_DIR: tree } };
}

/** Lo que vale hoy para cada clave que se retira, preguntado a quien la usa; `complaints`, todo lo que alguno objetó. */
function whatApplies(files) {
  const { arnes: tree, home, env } = harnessWith(files);
  const plan = PLAN.configDeLaOrganizacion({ arnes: tree });
  const rounds = require(path.join(PIPELINE_LIB, 'review-rounds.js')).tope({ env, home });
  const coverage = require(path.join(PIPELINE_LIB, 'test-gate-report.js')).resolverUmbral('', env, home);
  const deep = require(path.join(PIPELINE_LIB, 'pipeline-models.js')).orgDeepReview({ env, home });
  const models = MODELS.readOrgModels({ dir: tree });
  const org = models.data;
  const manual = require(path.join(PIPELINE_LIB, 'manual-checks.js')).prendida({ env, home, arnes: tree });
  const config = CONFIG.cargar({ env, home, arnes: tree });
  const hook = CONFIG.leerParaHook({ env, home, arnes: tree });
  const parsed = files ? REPOS.parse(fs.readFileSync(path.join(tree, 'team-repos.json'), 'utf8')) : { problems: [] };
  const reviewer = (iter) => MODELS.resolveReviewers({ org, set: ['tycon-silent-failure-hunter'], iter, agentsDir: path.join(ROOT, 'agents') })['tycon-silent-failure-hunter'];
  const lane = CONFIG.caminoCorto(config);
  return {
    values: {
      plan: ['routine_approval', 'routine', 'routine_owner_away'].map((k) => plan.values.plan_review[k]),
      deepDefault: deep.value,
      deepReview: plan.values.deep_review,
      maxRounds: [rounds.value, plan.values.review.max_rounds],
      coverage: coverage.threshold,
      reviewer: [reviewer(1).origin, reviewer(2).model],
      adversarial: [false, true].map((heavy) => MODELS.resolveAdversarial({ org, heavy }).model),
      storyReview: MODELS.resolveStoryReview({ org }).model,
      shortPath: [lane.coordinator_max_files.value, lane.max_files.value],
      statusComment: CONFIG.pipelineDe(config).status_comment.value,
      manualCheck: manual.prendida,
      engram: CONFIG.estadoIntegracion(config, 'engram').estado,
      delegated: config.valores.approvals.delegated_signing,
      ownerOnly: config.valores.approvals.owner_only,
    },
    complaints: [
      ...plan.problems, ...rounds.problems, ...coverage.problems, deep.problem, models.problem, manual.motivo,
      ...config.errores, ...config.ignoradas, ...config.retiradas, hook.ok ? null : hook.aviso,
      ...parsed.problems, ...Object.values(parsed.sectionProblems || {}).flat(),
    ].filter(Boolean),
  };
}

const factory = whatApplies(null).values;
const without = (sections) => Object.fromEntries(Object.keys(sections).map((k) => [k, {}]));

test('Rollback_PerfilSinClavesViejas_QuedaDeFabrica', () => {
  // la clave sacada entera, o su sección vacía: las dos formas en que puede quedar un perfil limpio
  for (const [how, files] of [
    ['sin las secciones', { repos: {}, profile: {} }],
    ['con las secciones vacías', { repos: without(OLD_REPOS), profile: without(OLD_PROFILE) }],
  ]) {
    const { values, complaints } = whatApplies(files);
    assert.deepEqual(complaints, [], `${how}: ningún lector dice que la configuración esté mal`);
    assert.deepEqual(values, factory, `${how}: vale lo de fábrica`);
  }
});

test('Rollback_PerfilConClavesViejas_ValeLoQueDicen', () => {
  const { values, complaints } = whatApplies({ repos: OLD_REPOS, profile: OLD_PROFILE });
  assert.deepEqual(complaints, []);
  assert.deepEqual(values, {
    plan: ['person', 'always', 'wait'],
    deepDefault: 'always',
    deepReview: OLD_REPOS.deep_review,
    maxRounds: [5, 5],
    coverage: 60,
    reviewer: ['organization', 'haiku'],
    adversarial: ['haiku', 'sonnet'],
    storyReview: 'haiku',
    shortPath: [3, 6],
    statusComment: 'off',
    manualCheck: true,
    engram: 'prendida',
    delegated: ['plan-approval'],
    ownerOnly: ['critical-waiver'],
  });
  // si lo escrito coincidiera con lo de fábrica, el caso de arriba no distinguiría un perfil limpio de uno sin limpiar
  for (const k of Object.keys(factory)) assert.notDeepEqual(values[k], factory[k], `${k}: lo escrito es distinto de lo de fábrica`);
});

test('Rollback_ClavesYaRetiradas_SeAvisanYNoRompen', () => {
  // las que ya no hacen nada hoy: un perfil que todavía las tiene vale igual
  const retired = CONFIG.cargar(harnessWith({ repos: {}, profile: { adversarial: { model_question: true } } }));
  assert.deepEqual(retired.errores, []);
  assert.deepEqual(retired.retiradas.map((r) => r.clave), ['adversarial.model_question']);
  // el nombre viejo de quién aprueba el plan sigue diciendo lo mismo, con un aviso
  const old = whatApplies({ repos: { plan_review: { coordinator_approves: false } }, profile: {} });
  assert.equal(old.values.plan[0], 'person');
  assert.equal(old.complaints.length, 1);
  assert.match(old.complaints[0].message, /es el nombre viejo/);
});
