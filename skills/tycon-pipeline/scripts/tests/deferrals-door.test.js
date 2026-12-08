'use strict';
/*
 * deferrals-door.test.js — los controles del pipeline que buscan la deuda de una historia la leen por la puerta de los
 * pendientes (T-596): DEFTR-C1 (story-checks.js), «¿quedan deudas?» al cerrar la historia (pipeline-findings.js
 * computeDeferralsOpen) y la sección de deudas del contexto de los revisores (pipeline-advisor-context.js). El
 * `tasks/todo.md` congelado sigue valiendo por lo que se anotó antes. Cada caso usa una casa temporal: ningún caso toca
 * el tablero real.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/deferrals-door.test.js < /dev/null
 *
 * T1 Deudas_DEFTR_C1_LaPuertaTraza_SinElLaEsFantasma_IlegibleEsAmbiguo
 * T2 Deudas_AlCerrar_LaDeLaPuertaEsDeuda_IlegibleEsError
 * T3 Deudas_ContextoDeRevisores_LasDeLaHistoriaONoSePudieronLeer
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.TYCON_TEST_RUN = '1';
const LIB = path.join(__dirname, '..', 'lib');
const ROOT = path.join(__dirname, '..', '..', '..', '..');
const PD = require(path.join(ROOT, 'scripts', 'lib', 'pending', 'pending.js'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };

/** Corre `fn` con una casa temporal (la que usa la puerta por defecto) y sin plataforma elegida por variable. */
async function conCasa(fn, extra = {}) {
  const guardadas = {};
  const casa = tmp('casa-');
  const poner = { HOME: casa, USERPROFILE: casa, TYCON_HOME: undefined, TYCON_TREE: undefined, TYCON_PLATFORM: undefined, ...extra };
  for (const [k, v] of Object.entries(poner)) { guardadas[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { return await fn(casa); } finally {
    for (const [k, v] of Object.entries(guardadas)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

/** Un repo con una historia 9.7 con una tanda pendiente, sin TODO en el código. */
function repoConHistoria() {
  const repo = tmp('repo-');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  const story = path.join(repo, 'specs', 'story-9.7-algo.md');
  fs.writeFileSync(story, [
    '---', 'story: 9.7', 'epic: 9', 'status: review', 'title: Algo',
    'pipelines:', '  - name: B-el-resto', '    status: pending', '    acs_pending: [3]', '    blocked_by: falta la API',
    '---', '', '## Acceptance Criteria', '', '1. Una cosa.', '',
  ].join('\n'));
  return { repo, story };
}

test('T1 Deudas_DEFTR_C1_LaPuertaTraza_SinElLaEsFantasma_IlegibleEsAmbiguo @T-596: una deuda abierta de la historia en los pendientes traza la tanda; sin ella, crítico; sin poder leer los pendientes, ambiguo', async () => {
  const SC = require(path.join(LIB, 'story-checks.js'));
  const { repo, story } = repoConHistoria();
  const c1 = (r) => ({ f: r.findings.filter((x) => x.rule === 'DEFTR-C1'), a: r.ambiguous.filter((x) => x.rule === 'DEFTR-C1'), o: r.ok.filter((x) => x.rule === 'DEFTR-C1') });
  await conCasa(async (casa) => {
    const sin = c1(SC.runStoryChecks({ repo, storyPath: story, files: [] }));
    assert.strictEqual(sin.f.length, 1, 'sin deuda en ningún lado: fantasma');
    assert.match(sin.f[0].detail, /pending\.js" create --kind deuda --key DEF-9\.7-/);
    const a = await PD.run('pending.create', { kind: 'deuda', key: 'DEF-9.7-el-resto', title: 'La tanda B espera la API', story: '9.7' }, { home: casa, connector: 'site' });
    assert.strictEqual(a.ok, true, a.detail);
    const con = c1(SC.runStoryChecks({ repo, storyPath: story, files: [] }));
    assert.deepStrictEqual([con.f.length, con.a.length, con.o.length], [0, 0, 1]);
    assert.match(con.o[0].detail, /deuda por la puerta \(DEF-9\.7-el-resto\)/);
  });
  // una deuda de otra historia que empieza igual no traza
  await conCasa(async (casa) => {
    await PD.run('pending.create', { kind: 'deuda', key: 'DEF-9.71-otra', title: 'de la 9.71' }, { home: casa, connector: 'site' });
    assert.strictEqual(c1(SC.runStoryChecks({ repo, storyPath: story, files: [] })).f.length, 1);
  });
  // los pendientes no se pueden leer: ni fantasma ni trazada, lo decide el revisor
  await conCasa(async () => {
    const r = c1(SC.runStoryChecks({ repo, storyPath: story, files: [] }));
    assert.deepStrictEqual([r.f.length, r.a.length], [0, 1]);
    assert.match(r.a[0].detail, /no pude leer los pendientes \(sin_plataforma/);
  }, { TYCON_PLATFORM: '{roto' });
  // lo anotado antes de la mudanza, en el todo.md congelado, sigue valiendo
  fs.mkdirSync(path.join(repo, 'tasks'));
  fs.writeFileSync(path.join(repo, 'tasks', 'todo.md'), '- [ ] [DEF-9.7-vieja] anotada antes de la mudanza\n');
  await conCasa(async () => {
    const r = c1(SC.runStoryChecks({ repo, storyPath: story, files: [] }));
    assert.strictEqual(r.o.length, 1);
    assert.match(r.o[0].detail, /tasks\/todo\.md/);
  }, { TYCON_PLATFORM: '{roto' });
});

test('T2 Deudas_AlCerrar_LaDeLaPuertaEsDeuda_IlegibleEsError @T-596: computeDeferralsOpen cuenta la deuda abierta de la historia en los pendientes; sin poder leerlos no afirma que no haya deuda', async () => {
  const PF = require(path.join(LIB, 'pipeline-findings.js'));
  const { repo } = repoConHistoria();
  const story = path.join(repo, 'specs', 'story-9.8-sin-tandas.md');
  fs.writeFileSync(story, '---\nstory: 9.8\nepic: 9\nstatus: review\ntitle: Sin tandas\n---\n');
  const sdir = tmp('estado-');
  const opts = { stateDir: sdir, home: tmp('casa-'), connector: 'site' };
  const limpia = PF.computeDeferralsOpen({ story, repo, pendingOpts: opts });
  assert.deepStrictEqual([limpia.open, limpia.deudas], [false, []], JSON.stringify(limpia));
  await PD.run('pending.create', { kind: 'deuda', key: 'DEF-9.8-x', title: 'algo quedó', story: '9.8' }, opts);
  await PD.run('pending.create', { kind: 'deuda', key: 'DEF-9.80-y', title: 'de otra' }, opts);
  const con = PF.computeDeferralsOpen({ story, repo, pendingOpts: opts });
  assert.strictEqual(con.open, true);
  assert.deepStrictEqual(con.deudas.map((d) => d.key), ['DEF-9.8-x']);
  const p = { env: { ...process.env, TYCON_PLATFORM: '{roto' }, home: opts.home };
  const rota = PF.computeDeferralsOpen({ story, repo, pendingOpts: p });
  assert.match(rota.error || '', /no se puede afirmar que no haya deuda/);
});

test('T3 Deudas_ContextoDeRevisores_LasDeLaHistoriaONoSePudieronLeer @T-596: los revisores de sólo lectura reciben las deudas de la historia; una lectura fallida se dice, nunca como «ninguna»', async () => {
  const CTX = require(path.join(LIB, 'pipeline-advisor-context.js'));
  await conCasa(async (casa) => {
    assert.match(CTX.bloqueDeudas('9.7'), /\(ninguna: leída entera/);
    await PD.run('pending.create', { kind: 'deuda', key: 'DEF-9.7-a', title: 'Falta la B', detail: 'AC 3: espera la API', story: '9.7' }, { home: casa, connector: 'site' });
    const b = CTX.bloqueDeudas('9.7');
    assert.match(b, /## Deudas abiertas de la story 9\.7 en los pendientes del equipo/);
    assert.match(b, /DEF-9\.7-a · Falta la B\n {2}AC 3: espera la API/);
    assert.strictEqual(CTX.bloqueDeudas(null), '');
  });
  await conCasa(async () => {
    assert.match(CTX.bloqueDeudas('9.7'), /NO SE PUDIERON LEER \(sin_plataforma/);
  }, { TYCON_PLATFORM: '{roto' });
});
