#!/usr/bin/env node
/**
 * findings-close-pass.test.js — «Hallazgos» no se cierra con el pase adversarial lanzado y sin su resultado.
 *
 * Lo que el pase confirma va a «Hallazgos». Cerrarlo con el pase lanzado y sin resultado anotado deja esos hallazgos
 * afuera, y el freno de guardar lo nota recién al final, cuando hay que volver atrás. Qué fija: (1) con el pase lanzado
 * y sin resultado, o con un resultado no medido, `complete-step findings` frena y dice cómo seguir; (2) con el resultado
 * anotado después del lanzamiento, cierra; (3) sin pase lanzado (el portón todavía no decidió, o lo salteó) cierra como
 * antes: el freno mira sólo un pase exigido, que es el lanzado; (4) «Preparar» sigue pudiendo cerrarse con el pase en
 * curso: lo frena sólo «Hallazgos».
 *
 * Todo corre contra una casa y un repo de juguete, con las variables que tocan la máquina apagadas.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/findings-close-pass.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const MARKER = path.join(SCRIPTS, 'marker.js');
const PIPELINE = path.join(SCRIPTS, 'pipeline.js');
const { stateDir: stateDirOf } = require(path.join(SCRIPTS, 'lib', 'state-dir.js'));
const { casaDePrueba } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));

const SID = 's-fcp';
const GIT_ENV = (env) => ({ ...env, GIT_AUTHOR_DATE: '2026-10-19T12:00:00Z', GIT_COMMITTER_DATE: '2026-10-19T12:00:00Z' });
// stable-data: fechas en orden, a partir de ahora (el marcador arranca con el reloj real)
const at = (seg) => new Date(Date.now() + seg * 1000).toISOString();

/** Un repo con una historia, una casa propia y un marcador en «Hallazgos», con `extra` en el marcador. */
function lab(t, extra = {}) {
  // con su propia casa de la cuenta: la que trae la suite queda afuera de la carpeta temporal de esta casa, y ahí no vale
  const { TYCON_TEST_ACCOUNT_HOME: _deLaSuite, ...deAfuera } = process.env;
  const casa = casaDePrueba('fcp', { env: deAfuera });
  t.after(casa.limpiar);
  const repo = path.join(casa.repos, 'repo');
  const home = casa.home;
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { stdio: 'ignore', env: GIT_ENV(casa.env), windowsHide: true });
  git('init', '-q'); git('config', 'user.email', 'noreply@example.com'); git('config', 'user.name', 'lab');
  const story = path.join(repo, 'specs', 'story-9.93-juguete.md');
  fs.writeFileSync(story, ['---', 'story: "9.93"', 'title: "juguete"', 'status: in-progress', 'files_to_modify:', '  - a.js', '---', '', '# Story 9.93', ''].join('\n'));
  fs.writeFileSync(path.join(repo, 'a.js'), 'module.exports = 1;\n');
  git('add', '.'); git('commit', '-qm', 'base');
  const env = { ...casa.env, CLAUDE_CODE_SESSION_ID: SID, TYCON_LANE_LLM: '0', TYCON_PROFILE: '0',
    TYCON_PACKS_DEFAULT: 'none', TYCON_AUTO_SNAPSHOT: '0', TYCON_PRODUCTION_AUTOINSTALL: '0', TYCON_GUARD_AUTO_UPDATE: '0',
    TYCON_WORKTREE_SWEEP: '0', TYCON_STUCK_PR_NOTICE: '0', TYCON_OFFICE_LINK: '0' };
  delete env.TYCON_HOME; delete env.CODEX_SESSION_ID; delete env.CLAUDE_CONFIG_DIR; delete env.TYCON_STATE_DIR; delete env.DOD_BYPASS;
  const state = stateDirOf(home);
  fs.mkdirSync(path.join(state, 'active'), { recursive: true });
  const marker = {
    storyId: '9.93', storyPath: story, repoPath: repo, sessionId: SID, stepScheme: 2, startedAt: at(-600),
    stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'adversarial-pass'],
    stepsPending: ['findings', 'live-check', 'prepare-commit'], filesTouched: ['a.js'], fileEvents: [], ...extra,
  };
  const markerPath = path.join(state, 'active', `${SID}.json`);
  fs.writeFileSync(markerPath, JSON.stringify(marker, null, 2));
  const runDir = require(PIPELINE).resolveRunDir(repo, '9.93', true, story);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'findings.json'), '[]');
  const cerrar = () => spawnSync(process.execPath, [MARKER, 'complete-step', 'findings'], { cwd: repo, encoding: 'utf8', env, windowsHide: true });
  const gates = () => { try { return fs.readFileSync(path.join(state, 'gates.log'), 'utf8'); } catch { return ''; } };
  return { repo, env, cerrar, gates };
}

const LANZADO = { launchedAtStep: 6, runId: 'wf_1', sessionId: SID, launchedAt: at(-300) };

// 🔴 Falla con: «Hallazgos» que se cierra con el pase lanzado y sin su resultado (los confirmados no llegan a Hallazgos)
test('F1 PaseLanzadoSinResultado_HallazgosNoCierra: frena, dice por qué y cómo seguir', (t) => {
  const l = lab(t, { adversarial: LANZADO });
  const r = l.cerrar();
  assert.notEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /BLOQUEADO/);
  assert.match(r.stderr, /pase adversarial/);
  assert.match(r.stderr, /mark-adversarial-result/);
  assert.match(l.gates(), /"name":"findings-pass"[^\n]*"status":"blocked"/);
});

// 🔴 Falla con: cerrar «Hallazgos» con un pase que no revisó todo
test('F2 PaseNoMedido_HallazgosNoCierra: el último resultado no medido también frena', (t) => {
  const l = lab(t, { adversarial: LANZADO, adversarialPasses: [{ tipo: '5b', ts: at(-60), veredicto: 'no-medido' }] });
  const r = l.cerrar();
  assert.notEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /no medido|no-medido/);
});

// 🔴 Falla con: frenar un pase que ya tiene su resultado
test('F3 PaseConResultado_HallazgosCierra: con el resultado anotado después del lanzamiento, cierra', (t) => {
  const l = lab(t, { adversarial: LANZADO, adversarialPasses: [{ tipo: '5b', ts: at(-60), confirmados: 0 }] });
  const r = l.cerrar();
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.match(l.gates(), /"name":"findings-pass"[^\n]*"status":"ok"/);
});

// 🔴 Falla con: frenar «Hallazgos» con el pase lanzado y abandonado por el dev (la salida que ofrece el pase no medido)
test('F5 PaseAbandonado_HallazgosCierra: el abandono de ese lanzamiento pasa; el de otro lanzamiento no', (t) => {
  const l = lab(t, { adversarial: LANZADO, adversarialSkip: { abandonado: true, runId: 'wf_1', at: at(-30) } });
  const r = l.cerrar();
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const otro = lab(t, { adversarial: LANZADO, adversarialSkip: { abandonado: true, runId: 'wf_viejo', at: at(-30) } });
  assert.notEqual(otro.cerrar().status, 0, 'el abandono de otro lanzamiento no vale para éste');
});

// 🔴 Falla con: frenar «Hallazgos» con un salteo firmado cuando el pase no llegó a lanzarse
test('F6 SalteoFirmadoSinLanzar_HallazgosCierra: sin lanzamiento y con salteo, cierra', (t) => {
  const l = lab(t, { adversarialSkip: { forzado: true, motivo: 'firmado', at: at(-30) } });
  const r = l.cerrar();
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
});

// 🔴 Falla con: frenar «Hallazgos» cuando el pase no se lanzó (el portón puede saltearlo después, por riesgo bajo)
test('F4 SinPaseLanzado_HallazgosCierraComoAntes: sin lanzamiento, el freno no mira', (t) => {
  const l = lab(t);
  const r = l.cerrar();
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
});
