'use strict';
// convert-to-modes.test.js — el programa que pasa las opciones viejas de una organización a sus modos de trabajo
// (scripts/tools/convert-to-modes.js): qué escribe cada opción, qué dice en vez de inventar, que nunca borra y que el
// recorrido de una corrida queda igual.
//
// stable-data: sin red; cada caso arma el perfil inventado de «acme» en una carpeta temporal y corre la herramienta con
// un HOME temporal. Ninguna prueba lee ni escribe un perfil de verdad.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const TOOL = path.join(ROOT, 'scripts', 'tools', 'convert-to-modes.js');
const C = require(TOOL);
const LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
const TR = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'));
const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
const M = require(path.join(LIB, 'models.js'));
const RM = require(path.join(LIB, 'run-mode.js'));
const SR = require(path.join(LIB, 'step-runners.js'));
const POLICY = require(path.join(LIB, 'review-policy.js'));
const { fakeHomeEnv } = require(path.join(LIB, '..', 'tests', 'lib', 'fake-home.js'));

const temps = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-modes-')); temps.push(d); return d; };
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });

const repo = (name) => ({ platform: 'github', org: 'acme', repo: name });
const team = (extra = {}) => ({ version: 1, __nota: 'el perfil de acme', public: repo('harness'), profile: repo('team-profile'), operations: repo('team-operations'), ...extra });
const LAYER = { name: 'acme', requires: { harness: '>= 2026.10.13.10' } };

/** El clon del perfil de acme: `extra` va a team-repos.json; `files` suma o reemplaza archivos (null no lo escribe). */
function profile(extra = {}, files = {}) {
  const dir = tmp();
  for (const [name, v] of Object.entries({ 'team-repos.json': team(extra), 'team-layer.json': LAYER, ...files })) {
    if (v !== null) fs.writeFileSync(path.join(dir, name), typeof v === 'string' ? v : ORG.formatJson(v));
  }
  return dir;
}
const read = (dir, name = 'team-repos.json') => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const bytes = (dir) => Object.fromEntries(fs.readdirSync(dir).sort().map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
// sin PATH: el programa no llama a git ni a ningún otro
function run(dir, ...args) {
  const r = spawnSync(process.execPath, [TOOL, '--profile', dir, ...args], { encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(tmp()), PATH: '' }, timeout: 60000 });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
/** Corre con --write y devuelve `work_modes` como quedó, con lo que dijo. */
function written(extra, files) {
  const dir = profile(extra, files);
  const r = run(dir, '--write');
  assert.equal(r.code, 0, r.err || r.out);
  assert.deepEqual(WM.readModes({ tree: dir }).problems, [], 'los modos escritos valen');
  return { dir, modes: read(dir).work_modes, out: r.out };
}
const step = (id, value) => ({ steps: { [id]: value } });

test('Convert_SinWrite_MuestraYNoToca', () => {
  const dir = profile({ review: { max_rounds: 5 } });
  const before = bytes(dir);
  const r = run(dir);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /review\.max_rounds: 5 → «Funcionalidad nueva» · Revisores: 5 vueltas/);
  assert.match(r.out, /No toqué nada/);
  assert.deepEqual(bytes(dir), before);
});

test('Convert_MaxRounds_VaARevisoresYRevisarElPlan', () => {
  const { modes } = written({ review: { max_rounds: 5 } });
  assert.deepEqual(modes, {
    'new-feature': { steps: { reviewers: { max_rounds: 5 }, 'plan-review': { max_rounds: 5 } } },
    improvement: step('reviewers', { max_rounds: 5 }),
  }, 'sólo el dato que cambia, y sólo en los modos que tienen el paso');
});

test('Convert_ModelsReviewers_VaAlNivelDeRevisores', () => {
  // con el nombre de Claude o con el nivel, da lo mismo
  for (const value of ['opus', 'strong']) {
    const { modes } = written({ models: { reviewers: value } });
    assert.deepEqual(modes, { 'new-feature': step('reviewers', { level: 'strong' }), improvement: step('reviewers', { level: 'strong' }) }, value);
  }
});

test('Convert_ModeloQueNoEsDeNingunNivel_NoEscribeYLoDice', () => {
  const dir = profile({ models: { reviewers: 'otro-modelo' } });
  const before = bytes(dir);
  const r = run(dir, '--write');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /models\.reviewers: .*no se convierte/);
  assert.deepEqual(bytes(dir), before);
});

test('Convert_Adversarial_VaALaRevisionAFondoYALaHistoria', () => {
  const { modes, out } = written({ models: { adversarial: { model: 'strong', story: 'strong' } } });
  assert.deepEqual(modes, { 'new-feature': { steps: { 'adversarial-pass': { level: 'strong' }, 'validate-story': { level: 'strong' } } } },
    '«Mejora» no tiene revisión a fondo ni revisión adversarial de la historia');
  assert.match(out, /el nivel de «Validar la historia» también lo usa el validador/, 'y lo dice con el nombre del paso');
});

test('Convert_NivelMaximo_DiceQueEnUnModoLoPideElDev', () => {
  const { modes, out } = written({ models: { reviewers: 'max' } });
  assert.equal(modes.improvement.steps.reviewers.level, 'max');
  assert.match(out, /máximo.*corre en potente/);
});

test('Convert_ManualCheck_PrendeLaCasillaDondeHayGuia', () => {
  for (const name of ['team-profile.json', 'perfil-equipo.json']) {
    const { modes } = written({}, { [name]: { qa: { manual_check: 'required' } } });
    assert.deepEqual(modes, { 'new-feature': step('live-check', { checks: { manual_check: true } }) }, name);
  }
  assert.equal(written({}, { 'team-profile.json': { qa: { manual_check: 'off' } } }).modes, undefined);
  const on = { 'team-profile.json': { qa: { manual_check: 'required' } } };
  assert.match(run(profile({}, on)).out, /sin «Probar en vivo».*no se pide la prueba a mano/, 'dice dónde deja de pedirse');
  // una casilla que el modo declara apagada no se pisa
  const declared = { 'new-feature': step('live-check', { checks: { manual_check: false } }) };
  const r = written({ work_modes: declared }, on);
  assert.deepEqual(r.modes, declared);
  assert.match(r.out, /la opción dice prueba a mano prendida y el modo dice prueba a mano apagada: manda el modo/);
  // un valor que no es ninguno de los dos se dice
  const odd = written({}, { 'team-profile.json': { qa: { manual_check: 'requird' } } });
  assert.equal(odd.modes, undefined);
  assert.match(odd.out, /qa\.manual_check: requird → no es off ni required/);
});

test('Convert_DeepReviewAlways_PrendeLaRevisionAFondoEnLosModosConHistoria', () => {
  const { modes } = written({ deep_review: { default: 'always' } });
  assert.deepEqual(modes, { improvement: step('adversarial-pass', { on: true }) });
  assert.equal(written({ deep_review: { default: 'auto' } }).modes, undefined);
});

test('Convert_PlanReviewAlways_PrendeRevisarElPlanEnLosModosConHistoria', () => {
  const { modes } = written({ plan_review: { routine: 'always' }, review: { max_rounds: 4 } });
  assert.deepEqual(modes.improvement.steps, { 'plan-review': { on: true, max_rounds: 4 }, reviewers: { max_rounds: 4 } }, 'el paso recién prendido recibe el tope');
  assert.equal(written({ plan_review: { routine: 'ask' } }).modes, undefined);
});

/** Las miradas prendidas de un modo ya completado, con el nombre que usa la opción vieja. */
const lensesOf = (mode) => WM.MODE_CHECKS.filter((c) => c.lens && mode.steps[c.step].checks[c.id] === true).map((c) => c.lens);

// 🔴 Falla con: la opción vieja de las miradas que no pasa a los modos, y desde que hay modos deja de valer sin aviso.
test('Convert_Miradas_VanALosModosQueRevisanElPlan @story-9.10 @ac-27', () => {
  // ninguna de las dos de fábrica: el modo no queda sin miradas en ningún momento
  const one = written({ plan_review: { lenses: ['prueba-que-falta'] } });
  assert.deepEqual(one.modes, { 'new-feature': step('plan-review', { checks: { prueba_que_falta: true, suposicion_falsa: false, demasiado_complicado: false } }) },
    'sólo lo que cambia, y sólo en el modo que revisa el plan');
  assert.match(one.out, /plan_review\.lenses: prueba-que-falta → «Funcionalidad nueva» · Revisar el plan: mirada: prueba que falta, prendida/);
  assert.match(one.out, /mirada: suposición falsa, apagada \(hoy el modo dice mirada: suposición falsa, prendida\)/);
  // cada lista posible queda igual en el modo de fábrica y en uno propio, que sin escribirlas las trae todas
  const work_modes = { propio: { name: 'Propio' } };
  for (const lenses of [...POLICY.PLAN_LENSES.map((l) => [l]), ['riesgo-sin-defensa', 'ac-sin-cubrir'], [...POLICY.PLAN_LENSES]]) {
    const { active } = WM.readModes({ tree: written({ plan_review: { lenses }, work_modes }).dir });
    for (const id of ['new-feature', 'propio']) assert.deepEqual(lensesOf(active.find((m) => m.id === id)), POLICY.PLAN_LENSES.filter((l) => lenses.includes(l)), `${id}: ${lenses}`);
  }
  // el paso que prende otra opción también las recibe
  const { active } = WM.readModes({ tree: written({ plan_review: { routine: 'always', lenses: ['ac-sin-cubrir'] } }).dir });
  assert.deepEqual(lensesOf(active.find((m) => m.id === 'improvement')), ['ac-sin-cubrir']);
  // en un modo sin «Revisar el plan», la revisión que suma una regla sigue mirando lo de la opción
  assert.match(one.out, /plan_review\.lenses: prueba-que-falta → en un modo sin «Revisar el plan», la revisión que suma una regla sigue mirando lo que dice la opción/);
});

test('Convert_Miradas_NingunModoRevisaElPlan_LoDiceUnaVez @story-9.10 @ac-27', () => {
  const work_modes = { 'new-feature': { steps: { 'plan-review': { on: false, checks: { suposicion_falsa: false, demasiado_complicado: false } }, 'approve-plan': { checks: { by_person: true } } } } };
  const { modes, out } = written({ plan_review: { lenses: ['ac-sin-cubrir'] }, work_modes });
  assert.deepEqual(modes, work_modes, 'no escribe nada');
  assert.equal(out.split('\n').filter((l) => /plan_review\.lenses: ac-sin-cubrir → ningún modo tiene dónde ponerlo/.test(l)).length, 1, out);
});

test('Convert_Miradas_NoPisaLoQueElModoDice @story-9.10 @ac-27', () => {
  const work_modes = { 'new-feature': step('plan-review', { checks: { suposicion_falsa: true, prueba_que_falta: false } }) };
  const { modes, out } = written({ plan_review: { lenses: ['prueba-que-falta', 'ac-sin-cubrir'] }, work_modes });
  assert.deepEqual(modes, { 'new-feature': step('plan-review', { checks: { suposicion_falsa: true, prueba_que_falta: false, ac_sin_cubrir: true, demasiado_complicado: false } }) });
  assert.match(out, /la opción dice mirada: suposición falsa, apagada y el modo dice mirada: suposición falsa, prendida: manda el modo/);
  assert.match(out, /la opción dice mirada: prueba que falta, prendida y el modo dice mirada: prueba que falta, apagada: manda el modo/);
  // el modo apaga la única que pide la opción: no queda sin miradas, y dice cuál no pudo apagar
  const only = written({ plan_review: { lenses: ['prueba-que-falta'] }, work_modes: { 'new-feature': step('plan-review', { checks: { prueba_que_falta: false } }) } });
  assert.deepEqual(only.modes, { 'new-feature': step('plan-review', { checks: { prueba_que_falta: false, suposicion_falsa: false } }) });
  assert.match(only.out, /prueba que falta, prendida y el modo dice mirada: prueba que falta, apagada: manda el modo/);
  assert.match(only.out, /Revisar el plan: no se puede: /);
  // lo mismo dos veces no escribe nada nuevo
  const { dir } = written({ plan_review: { lenses: ['prueba-que-falta'] } });
  const after = bytes(dir);
  assert.match(run(dir, '--write').out, /No hay nada que escribir/);
  assert.deepEqual(bytes(dir), after);
});

test('Convert_Miradas_UnaListaQueNoVale_NoSeConvierteYLoDice @story-9.10 @ac-27', () => {
  for (const lenses of [[], ['otra'], ['suposicion-falsa', 'suposicion-falsa'], 'suposicion-falsa']) {
    const { modes, out } = written({ plan_review: { lenses } });
    assert.equal(modes, undefined, JSON.stringify(lenses));
    assert.match(out, /plan_review\.lenses: .*no se convierte/, JSON.stringify(lenses));
  }
});

// 🔴 Falla con: un perfil sin la opción vieja que ve un renglón o un dato nuevo.
test('Convert_SinLaOpcionDeMiradas_LaSalidaNoCambia @story-9.10 @ac-27', () => {
  assert.equal(run(profile()).out, 'No hay nada que escribir: los modos quedan como están.\n');
  assert.equal(run(profile({ plan_review: { routine: 'ask' } })).out, 'No hay nada que escribir: los modos quedan como están.\n');
  assert.equal(run(profile({ deep_review: { default: 'always' }, work_modes: { improvement: step('adversarial-pass', { on: true, level: 'strong' }) } }, { 'team-layer.json': { requires: { harness: '>= 2027.01.01.1' } } })).out,
    ['Las opciones viejas y en qué modo quedan:',
      '  deep_review.default: always → «Funcionalidad nueva» · Revisión a fondo: prendido, ya está así',
      '  deep_review.default: always → «Mejora» · Revisión a fondo: prendido, ya está así',
      'Lo que no tiene un destino igual:',
      '  la revisión a fondo de una historia común: hoy en nivel equilibrado → «Funcionalidad nueva», nivel potente; «Mejora», nivel potente',
      'No hay nada que escribir: los modos quedan como están.', ''].join('\n'));
});

test('Convert_PasoQueNecesitaOtroApagado_NoLoPrendeYLoDice', () => {
  const work_modes = { corto: { name: 'Corto', story: 'short', steps: { plan: { on: false } } } };
  const dir = profile({ plan_review: { routine: 'always' }, work_modes });
  const r = run(dir, '--write');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(read(dir).work_modes.corto, work_modes.corto);
  assert.match(r.out, /«Corto» · Revisar el plan: no se puede/);
});

test('Convert_NingunModoTieneElPaso_LoDice', () => {
  const work_modes = { 'new-feature': step('adversarial-pass', { on: false }) };
  const { modes, out } = written({ models: { adversarial: { model: 'strong' } }, work_modes });
  assert.deepEqual(modes, work_modes);
  assert.match(out, /models\.adversarial\.model: strong → ningún modo tiene dónde ponerlo/);
});

test('Convert_SinDestinoIgual_LoDiceYNoInventa', () => {
  const cases = [
    [{ models: { reviewers_reloop: 'economy' } }, /models\.reviewers_reloop/],
    [{ models: { adversarial: { heavy: 'strong' } } }, /models\.adversarial\.heavy/],
    [{ coverage: { min_touched_lines_pct: 80 } }, /coverage\.min_touched_lines_pct/],
  ];
  for (const [extra, says] of cases) {
    const dir = profile(extra);
    const before = bytes(dir);
    const r = run(dir, '--write');
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, says);
    assert.deepEqual(bytes(dir), before, String(says));
  }
});

test('Convert_DiceElNivelQueCambia_AunqueNadieLoHayaDeclarado', () => {
  const says = (extra, re) => assert.match(run(profile(extra)).out, re, JSON.stringify(extra));
  const quiet = (extra, re) => assert.doesNotMatch(run(profile(extra)).out, re, JSON.stringify(extra));
  // sin declararlas, hoy las vueltas siguientes de revisores y las historias pesadas corren con su valor de fábrica
  says({ models: { reviewers: 'strong' } }, /los revisores, desde la segunda vuelta: hoy en nivel equilibrado → .*«Mejora», nivel potente/);
  says({ models: { adversarial: { model: 'balanced' } } }, /una historia pesada: hoy en nivel potente → «Funcionalidad nueva», nivel equilibrado/);
  // prender un paso también le pone el nivel del modo: la historia común sube y la pesada baja
  says({ deep_review: { default: 'always' } }, /una historia común: hoy en nivel equilibrado → «Funcionalidad nueva», nivel potente\n/);
  says({ deep_review: { default: 'always' } }, /una historia pesada: hoy en nivel potente → «Mejora», nivel equilibrado\n/);
  says({ plan_review: { routine: 'always' } }, /la revisión del plan: hoy en nivel potente → «Mejora», nivel equilibrado\n/);
  // el revisor con modelo propio no sigue al nivel del modo, salvo que la organización lo fije
  says({ models: { reviewers: 'balanced' } }, /tycon-spec-first-checker: hoy en nivel equilibrado → .*potente/);
  quiet({ models: { reviewers: 'balanced', reviewer: { 'tycon-spec-first-checker': 'balanced' } } }, /tycon-spec-first-checker/);
  // con el techo obligatorio, tampoco cambia
  quiet({ models: { reviewers: 'balanced', ceiling: 'balanced', mandatory_ceiling: true } }, /tycon-spec-first-checker/);
  // las vueltas siguientes, con su nivel propio o con un revisor aparte
  says({ models: { reviewers_reloop: 'strong' } }, /tycon-spec-first-checker, desde la segunda vuelta: hoy en nivel potente → .*equilibrado/);
  says({ models: { reviewers: 'economy', reviewer: { 'tycon-plugin-security-basics': 'strong' } } }, /tycon-plugin-security-basics, desde la segunda vuelta: hoy en nivel equilibrado → .*económico/);
  // y si el nivel no cambia, no lo dice
  quiet({ models: { reviewers: 'economy' } }, /los revisores/);
});

test('Convert_LasVueltas_DiceCuandoDecideUnaPersonaYElAjusteDelRepo', () => {
  const five = run(profile({ review: { max_rounds: 5 } })).out;
  assert.match(five, /review\.max_rounds: 5 → .*plan que no converge.*hoy en la vuelta 3.*«Funcionalidad nueva», en la 5/);
  assert.match(five, /advisors\.yaml/);
  // con modo, el tope del repo sigue mandando en las vueltas de revisores (T-2396): la nota no dice lo contrario
  assert.match(five, /tope propio de un repo \(\.tycon\/advisors\.yaml\) sigue mandando en las vueltas de revisores/);
  assert.doesNotMatch(five, /no vale el tope propio de un repo/);
  // 3 es la vuelta de hoy: no cambia
  assert.doesNotMatch(run(profile({ review: { max_rounds: 3 } })).out, /no converge/);
});

test('Convert_PruebaAManoApagada_DiceElModoQueLaPide', () => {
  const off = { 'team-profile.json': { qa: { manual_check: 'off' } } };
  assert.match(run(profile({ work_modes: { propio: { name: 'Propio' } } }, off)).out, /qa\.manual_check: off → .*sí se pide en «Propio»/);
  assert.doesNotMatch(run(profile({}, off)).out, /sí se pide/);
});

test('Convert_DosVeces_DaLoMismo', () => {
  const { dir } = written({ review: { max_rounds: 5 }, models: { reviewers: 'strong' }, deep_review: { default: 'always' } });
  const after = bytes(dir);
  const r = run(dir, '--write');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /No hay nada que escribir/);
  assert.deepEqual(bytes(dir), after);
});

test('Convert_UnDatoQueElModoDeclara_NoSePisaYMuestraLaDiferencia', () => {
  const work_modes = { improvement: step('reviewers', { max_rounds: 3 }), 'new-feature': { steps: { reviewers: { max_rounds: 2 }, 'plan-review': { max_rounds: 2 } } } };
  const dir = profile({ review: { max_rounds: 5 }, deep_review: { default: 'always' }, work_modes });
  const r = run(dir, '--write');
  assert.equal(r.code, 0, r.err);
  const now = read(dir).work_modes;
  assert.equal(now.improvement.steps.reviewers.max_rounds, 3);
  assert.deepEqual(now['new-feature'], work_modes['new-feature']);
  assert.match(r.out, /«Mejora» · Revisores: la opción dice 5 vueltas y el modo dice 3 vueltas: manda el modo/);
  assert.deepEqual(now.improvement.steps['adversarial-pass'], { on: true }, 'lo que el modo no declara sí se suma');
});

test('Convert_NuncaBorra', () => {
  const extra = {
    review: { max_rounds: 6, blocking_prefixes: ['ACME'] }, coverage: { min_touched_lines_pct: 70 },
    models: { reviewers: 'opus', reviewers_reloop: 'sonnet', adversarial: { model: 'sonnet', heavy: 'opus', story: 'opus' } },
    deep_review: { default: 'always', small_max_files: 9 }, plan_review: { routine: 'always', delicate: 'ask' },
    wait_notice: { minutes: 'mal escrito' },
    work_modes: { __nota: 'los de acme', propio: { name: 'Propio', story: 'none', clave_nueva: 1 }, improvement: { name: 'Mejora de acme' } },
  };
  const qa = { qa: { manual_check: 'required' }, response: { otra: true } };
  const { dir } = written(extra, { 'team-profile.json': qa });
  const keeps = (before, now, at) => {
    if (before === null || typeof before !== 'object' || Array.isArray(before)) { assert.deepEqual(now, before, at); return; }
    for (const k of Object.keys(before)) { assert.ok(now && k in now, `falta ${at}.${k}`); keeps(before[k], now[k], `${at}.${k}`); }
  };
  keeps(team(extra), read(dir), 'team-repos');
  assert.equal(read(dir).work_modes.improvement.steps.reviewers.max_rounds, 6, 'y escribió lo suyo');
  assert.deepEqual(read(dir, 'team-profile.json'), qa);
  keeps({ ...LAYER, requires: {} }, read(dir, 'team-layer.json'), 'team-layer');
  // no hay opción para borrar: una que no conoce sale 2 sin tocar nada
  const before = bytes(dir);
  for (const flag of ['--delete', '--remove', '--prune', '--clean']) assert.equal(run(dir, '--write', flag).code, 2, flag);
  assert.deepEqual(bytes(dir), before);
});

test('Convert_MismoRecorrido', () => {
  for (const value of ['economy', 'balanced', 'strong']) {
    const extra = {
      review: { max_rounds: 5 }, deep_review: { default: 'always' }, plan_review: { routine: 'always' },
      models: { reviewers: value, reviewers_reloop: value, adversarial: { model: value, heavy: value, story: value } },
    };
    const { dir, out } = written(extra, { 'team-profile.json': { qa: { manual_check: 'required' } } });
    const org = M.toClaudeModels(TR.parse(JSON.stringify(team(extra))).data.models);
    const level = (mode, id) => SR.modeLevel({ copia: mode, step: id }).model;
    const modes = WM.readModes({ tree: dir }).active;
    assert.notEqual(extra.review.max_rounds, POLICY.DEFAULTS.review.max_rounds, 'el caso mide algo: 5 no es el valor de fábrica');
    for (const id of ['new-feature', 'improvement']) {
      const mode = modes.find((m) => m.id === id);
      const caps = RM.topesOf(mode);
      assert.deepEqual([caps.reviewers, caps['plan-review']], [5, 5], `${id}: las vueltas`);
      for (const r of ['tycon-plugin-security-basics', 'tycon-spec-first-checker']) {
        for (const iter of [1, 2]) {
          const model = (o) => M.resolveReviewers({ org, set: [r], iter, ...o })[r].model;
          // el mismo modelo, o el programa dice que ese revisor cambia
          if (model({ modeModel: level(mode, 'reviewers') }) !== model({})) assert.match(out, new RegExp(r), `${id}, ${value}, vuelta ${iter}: ${r} cambia y no lo dice`);
        }
      }
      const plain = (o) => M.resolveReviewers({ org, set: ['tycon-plugin-security-basics'], iter: 1, ...o })['tycon-plugin-security-basics'].model;
      assert.equal(plain({ modeModel: level(mode, 'reviewers') }), plain({}), `${id}, ${value}: los revisores`);
      for (const heavy of [false, true]) {
        assert.equal(M.resolveAdversarial({ org, heavy, modeModel: level(mode, 'adversarial-pass') }).model, M.resolveAdversarial({ org, heavy }).model, `${id}, ${value}: la revisión a fondo`);
      }
      assert.ok(RM.stepsFor(mode).includes('adversarial-pass'), `${id}: la revisión a fondo corre siempre`);
    }
    const full = modes.find((m) => m.id === 'new-feature');
    assert.equal(M.resolveStoryReview({ org, modeModel: level(full, 'validate-story') }).model, M.resolveStoryReview({ org }).model, value);
    assert.equal(full.steps['live-check'].checks.manual_check, true);
  }
});

test('Convert_CadaCombinacion_LoQueCambiaDeNivelSeDice', () => {
  // lo que se compara es lo mismo que decide una ejecución; el texto se lee como lo lee una persona
  const LEVEL = { haiku: 'económico', sonnet: 'equilibrado', opus: 'potente', fable: 'máximo' };
  const some = [undefined, 'economy', 'balanced', 'strong', 'max'];
  const cases = [];
  for (const reviewers of some) for (const reviewers_reloop of some) for (const own of [undefined, 'strong']) cases.push({ models: { reviewers, reviewers_reloop, reviewer: own && { 'tycon-plugin-security-basics': own } } });
  for (const model of some) for (const heavy of some) for (const deep of ['auto', 'always']) cases.push({ models: { adversarial: { model, heavy } }, deep_review: { default: deep } });
  for (const c of cases.slice()) cases.push({ ...c, models: { ...c.models, ceiling: 'balanced', mandatory_ceiling: true } });
  const work_modes = { propio: { name: 'Propio' } };
  const { active } = WM.readModes({ tree: profile({ work_modes }) });
  let changed = 0;
  for (const c of cases) {
    const data = TR.parse(JSON.stringify(team({ ...c, work_modes }))).data;
    const options = C.optionsOf(data);
    const { modes } = C.convert(team({ ...c, work_modes }), options, active);
    const notes = C.notesOf(options, modes);
    const org = M.toClaudeModels(data.models);
    const check = (what, step, decide) => {
      for (const mode of modes.filter((m) => m.steps[step].on)) {
        const [today, then] = [decide(undefined), decide(SR.modeLevel({ copia: mode, step }).model)];
        const line = notes.find((n) => n.startsWith(`${what}: hoy en nivel ${LEVEL[today]} → `) && n.includes(`«${mode.name}», nivel ${LEVEL[then]}`));
        if (today !== then) changed += 1;
        assert.equal(Boolean(line), today !== then, `${JSON.stringify(c)} · ${mode.name} · ${what}: hoy ${today}, con modo ${then}\n${notes.join('\n')}`);
      }
    };
    const m = data.models || {};
    if (m.reviewers || m.reviewers_reloop || Object.keys(m.reviewer || {}).length) {
      for (const r of ['tycon-spec-first-checker', ...Object.keys(m.reviewer || {})]) for (const iter of [1, 2]) {
        check(`${r}${iter > 1 ? ', desde la segunda vuelta' : ''}`, 'reviewers', (modeModel) => M.resolveReviewers({ org, set: [r], iter, modeModel })[r].model);
      }
    }
    const a = m.adversarial || {};
    if (a.model || a.heavy || (data.deep_review || {}).default === 'always') {
      for (const heavy of [false, true]) check(`la revisión a fondo de una historia ${heavy ? 'pesada' : 'común'}`, 'adversarial-pass', (modeModel) => M.resolveAdversarial({ org, heavy, modeModel }).model);
    }
  }
  assert.ok(changed > 50, `el caso mide algo: ${changed} cambios`);
});

test('Convert_SubeLaVersionQuePideElPerfil', () => {
  const { dir, out } = written({ review: { max_rounds: 5 } });
  assert.equal(ORG.profileGateProblem(fs.readFileSync(path.join(dir, 'team-layer.json'), 'utf8'), read(dir)), null);
  assert.equal(read(dir, 'team-layer.json').requires.harness, `>= ${ORG.WORK_MODES_SINCE}`);
  assert.match(out, /team-layer\.json/);
  // con los modos ya escritos y la versión vieja (una corrida cortada), la siguiente la sube
  fs.writeFileSync(path.join(dir, 'team-layer.json'), ORG.formatJson(LAYER));
  assert.equal(run(dir, '--write').code, 0);
  assert.equal(read(dir, 'team-layer.json').requires.harness, `>= ${ORG.WORK_MODES_SINCE}`);
  // si ya pide una más nueva, no la baja
  const newer = { name: 'acme', requires: { harness: '>= 2027.01.01.1' } };
  assert.deepEqual(read(written({ review: { max_rounds: 5 } }, { 'team-layer.json': newer }).dir, 'team-layer.json'), newer);
});

test('Convert_NoEscribe_SiElPerfilNoEstaSano', () => {
  const max = { review: { max_rounds: 5 } };
  const cases = {
    'un modo roto': [profile({ ...max, work_modes: { improvement: step('reviewers', { max_rounds: 99 }) } }), 1],
    'team-repos.json que no es JSON': [profile({}, { 'team-repos.json': '{' }), 1],
    'sin team-layer.json: no es el clon del perfil': [profile(max, { 'team-layer.json': null }), 1],
    'una versión que no se entiende': [profile(max, { 'team-layer.json': { requires: { harness: 'la última' } } }), 1],
    'requires que no es un objeto': [profile(max, { 'team-layer.json': { requires: '>= 2026.10.13.10' } }), 1],
    'team-profile.json ilegible': [profile(max, { 'team-profile.json': '{' }), 1],
    'sin team-repos.json': [profile(max, { 'team-repos.json': null }), 2],
  };
  for (const [name, [dir, code]] of Object.entries(cases)) {
    const before = bytes(dir);
    const r = run(dir, '--write');
    assert.equal(r.code, code, `${name}: ${r.out}${r.err}`);
    assert.ok(r.err.trim(), `${name}: dice por qué`);
    assert.deepEqual(bytes(dir), before, name);
  }
  assert.equal(spawnSync(process.execPath, [TOOL], { encoding: 'utf8' }).status, 2, 'sin --profile');
});

test('Convert_NoPuedeEscribir_LoDiceSinDejarNadaAMedias', () => {
  const dir = profile({ review: { max_rounds: 5 } });
  const before = bytes(dir);
  // la escritura de team-repos.json falla: la versión de la capa tampoco cambia
  const out = spawnSync(process.execPath, ['-e', `
    const fs = require('fs'); const real = fs.writeFileSync;
    fs.writeFileSync = (f, ...a) => { if (String(f).endsWith('team-repos.json')) throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return real(f, ...a); };
    process.exitCode = require(process.argv[1]).main(['--profile', process.argv[2], '--write']);`, TOOL, dir], { encoding: 'utf8' });
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stderr, /no pude escribir.*EACCES/);
  assert.deepEqual(bytes(dir), before);
});

test('Convert_SinOpcionesViejas_NoHayNadaQueConvertir', () => {
  const dir = profile();
  const before = bytes(dir);
  const r = run(dir, '--write');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /No hay nada que escribir/);
  assert.deepEqual(bytes(dir), before);
});

/**
 * Cada opción de la organización, por su ruta, y qué le pasa con modos. `MOVES`: el programa la escribe en los modos, con un
 * valor que cambia algo. `SAYS`: no tiene un destino igual, y el programa dice por qué. `STAYS`: sigue decidiendo con modos,
 * con el motivo. Una opción nueva se anota en una de las tres.
 */
const MOVES = {
  'review.max_rounds': { review: { max_rounds: 5 } },
  'models.reviewers': { models: { reviewers: 'strong' } },
  'models.adversarial.model': { models: { adversarial: { model: 'balanced' } } },
  'models.adversarial.story': { models: { adversarial: { story: 'strong' } } },
  'deep_review.default': { deep_review: { default: 'always' } },
  'plan_review.routine': { plan_review: { routine: 'always' } },
  'plan_review.lenses': { plan_review: { lenses: ['riesgo-sin-defensa'] } },
  'qa.manual_check': { qa: { manual_check: 'required' } },
};
const SAYS = {
  'models.reviewers_reloop': { models: { reviewers_reloop: 'economy' } },
  'models.adversarial.heavy': { models: { adversarial: { heavy: 'strong' } } },
  'coverage.min_touched_lines_pct': { coverage: { min_touched_lines_pct: 80 } },
};
const STAYS = Object.fromEntries([
  ['qué archivo es y dónde vive cada repo', ['version', 'public', 'profile', 'operations', 'maintainers', 'harness_copies', 'merge_suites', 'story_index']],
  ['un aviso o una cuenta: no es un control de una ejecución', ['wait_notice', 'context_notice', 'weekly_review', 'estimates']],
  ['qué es código y con qué se prueba, igual en todos los modos', ['stack']],
  ['con qué programa corre la revisión, no si corre', ['review_runner']],
  ['es de los modos: los define, dice qué les suma una regla o dónde se prenden', ['work_modes', 'work_rules', 'work_rules_factory_baseline', 'modes_in_cloud']],
  ['una regla en sombra anota y no frena, con cualquier modo', ['shadow']],
  ['ya no hace nada', ['control_profiles', 'models.adversarial.fable_question']],
  ['el techo y los proveedores mandan también sobre el nivel del modo', ['models.mandatory_ceiling', 'models.ceiling', 'models.effort_ceiling', 'models.providers', 'models.allowed', 'models.codex_reviewers']],
  ['el modelo propio de un revisor le gana al nivel del modo', ['models.reviewer']],
  ['un modelo que ningún paso de un modo elige', ['models.helpers', 'models.session.low', 'models.session.normal', 'models.session.heavy', 'models.nightly']],
  ['qué hallazgo frena: un modo no lo elige', ['review.blocking_prefixes', 'review.blocking_severity']],
  ['cuándo se revisa a fondo, según el tamaño y la persona presente', ['deep_review.delicate', 'deep_review.small_max_files', 'deep_review.small_routine_day', 'deep_review.small_routine_owner_away', 'deep_review.large_routine']],
  ['quién aprueba el plan y cuánto se lo espera', ['plan_review.delicate', 'plan_review.routine_owner_away', 'plan_review.routine_approval', 'plan_review.coordinator_approves',
    'plan_review.rejected_reaches_owner', 'plan_review.owner_away_minutes', 'plan_review.coordinator_wait_minutes']],
  ['con un modo decide sólo en la nube de Claude', ['plan_review.delicate_approval']],
].flatMap(([why, paths]) => paths.map((p) => [p, why])));
// las secciones que un modo puede decidir van opción por opción; las demás, enteras
const SECTIONS = ['review', 'models', 'deep_review', 'plan_review', 'coverage'];

/** Las opciones que aceptan los lectores de hoy, por su ruta. */
function optionPaths() {
  // team-repos.js no exporta las claves de cada sección: se leen de donde las declara
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'), 'utf8');
  const declared = (name) => { const m = src.split('\n').find((l) => l.startsWith(`const ${name} = `)); assert.ok(m, `team-repos.js ya no declara ${name}`); return vm.runInNewContext(`(${m.slice(`const ${name} = `.length).replace(/;\s*$/, '')})`); };
  const sub = declared('MODELS_SUBKEYS');
  const keys = {
    review: declared('REVIEW_KEYS'), deep_review: declared('DEEP_REVIEW_KEYS'), coverage: declared('COVERAGE_KEYS'), plan_review: Object.keys(POLICY.DEFAULTS.plan_review),
    models: declared('MODELS_KEYS').flatMap((k) => (sub[k] ? sub[k].map((s) => `${k}.${s}`) : [k])),
    qa: Object.keys(require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js')).VOCABULARIO.qa),
  };
  return [...TR.KEYS.filter((k) => !SECTIONS.includes(k)), ...Object.entries(keys).flatMap(([section, list]) => list.map((k) => `${section}.${k}`))];
}
/** Lo que no está anotado en ningún lado, y lo anotado que ya no existe o está dos veces. */
const unlisted = (paths) => paths.filter((p) => !(p in MOVES) && !(p in SAYS) && !(p in STAYS));
const stale = (paths) => [...Object.keys(MOVES), ...Object.keys(SAYS), ...Object.keys(STAYS)].filter((p, i, all) => !paths.includes(p) || all.indexOf(p) !== i);

test('Convert_CadaOpcionTieneDestinoOMotivo @story-9.24 @ac-18', () => {
  const paths = optionPaths();
  assert.ok(paths.length > 40, `miró las opciones: ${paths.length}`);
  assert.deepEqual(unlisted(paths), [], 'una opción de la organización que nadie anotó: ¿la decide un modo? sumala a convert-to-modes.js y a MOVES o SAYS; si no, a STAYS con su motivo');
  assert.deepEqual(stale(paths), [], 'una opción anotada que ya no existe, o anotada dos veces');
  // una que alguien suma sin anotarla se ve
  assert.deepEqual(unlisted([...paths, 'review.inventada', 'seccion_inventada']), ['review.inventada', 'seccion_inventada']);

  const said = ({ qa, ...extra }) => {
    const { active } = WM.readModes({ tree: profile() });
    const options = C.optionsOf(TR.parse(JSON.stringify(team(extra))).data, (qa || {}).manual_check);
    const { rows, writes, modes } = C.convert(team(extra), options, active);
    return { rows, writes, notes: C.notesOf(options, modes) };
  };
  for (const [option, extra] of Object.entries(MOVES)) {
    const { rows, writes } = said(extra);
    assert.ok(writes > 0 && rows.length > 0 && rows.every((r) => r.startsWith(`${option}: `)), `${option}: la escribe en algún modo\n${rows.join('\n')}`);
  }
  for (const [option, extra] of Object.entries(SAYS)) {
    const { rows, writes, notes } = said(extra);
    assert.deepEqual([rows, writes], [[], 0], `${option}: no inventa un destino`);
    assert.ok(notes.some((n) => n.startsWith(`${option}: `) && / → .{10,}/.test(n)), `${option}: dice por qué\n${notes.join('\n')}`);
  }
});

test('OpcionVieja_ConModo_NoDecideYSigueGuardada @story-9.24 @ac-19', () => {
  // la instalación de juguete es el perfil ya convertido: el tope de vueltas lo lee de ahí, como en una máquina
  const { dir } = written({ review: { max_rounds: 5 } });
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.writeFileSync(path.join(dir, 'scripts', 'install-tycon-hooks.sh'), '');
  const RR = require(path.join(LIB, 'review-rounds.js'));
  const mode = WM.readModes({ tree: dir }).active.find((m) => m.id === 'improvement');
  const cap = (marker) => { const { value, source, problems } = RR.tope({ env: { TYCON_GUIDES_DIR: dir }, home: tmp(), marker }); assert.deepEqual(problems, []); return [value, source]; };
  const withMode = { storyId: '1.1', workMode: { id: mode.id, topes: RM.topesOf(mode) } };
  assert.deepEqual([cap(withMode), cap(null)], [[5, 'modo'], [5, 'organizacion']], 'recién convertido, dicen lo mismo');
  // la organización la cambia después: el modo no se entera, y sin modo vale la nueva
  const doc = read(dir);
  doc.review.max_rounds = 2;
  fs.writeFileSync(path.join(dir, 'team-repos.json'), ORG.formatJson(doc));
  assert.deepEqual(WM.readModes({ tree: dir }).active.find((m) => m.id === 'improvement'), mode, 'cambiarla no cambia los modos');
  assert.deepEqual([cap(withMode), cap(null)], [[5, 'modo'], [2, 'organizacion']], 'con modo manda el modo; sin modo, la opción');
  const parsed = TR.parse(fs.readFileSync(path.join(dir, 'team-repos.json'), 'utf8'));
  assert.deepEqual([parsed.ok, (parsed.sectionProblems || {}).review || [], parsed.data.review.max_rounds], [true, [], 2], 'sigue guardada y sigue siendo válida');
});

test('ConvertAndLaunch_Neutral @story-9.24 @ac-24', () => {
  const NEUTRAL = require(path.join(ROOT, 'scripts', 'ci', 'check-core-neutrality.js'));
  const connectors = fs.readdirSync(path.join(ROOT, 'integrations')).map((d) => path.join(ROOT, 'integrations', d, 'integration.json')).filter((f) => fs.existsSync(f))
    .map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))).filter((m) => m.kind === 'platform');
  const organization = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'public-remotes.json'), 'utf8')).remotes.map((url) => url.split(/[/:]/).slice(-2)[0]);
  const names = [...new Set([...connectors.flatMap((m) => [m.name, m.label]), ...organization].filter(Boolean).map((n) => n.toLowerCase()))];
  const signals = NEUTRAL.signalsOf(ROOT);
  const named = (text) => [...names.filter((n) => text.toLowerCase().includes(n)), ...signals.filter((s) => text.split('\n').some((l) => s.re.test(l))).map((s) => s.source)];
  assert.ok(connectors.length > 1 && organization.length > 0 && signals.length > 1, 'hay con qué comparar');
  for (const n of names) assert.ok(named(`// va por ${n}`).length, `el caso mide algo: ${n}`);
  for (const file of ['scripts/tools/convert-to-modes.js', 'scripts/lib/modes-launch.js']) assert.deepEqual(named(fs.readFileSync(path.join(ROOT, file), 'utf8')), [], file);
});
