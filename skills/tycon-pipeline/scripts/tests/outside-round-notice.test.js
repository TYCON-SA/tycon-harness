'use strict';
/**
 * outside-round-notice.test.js — el aviso de un revisor lanzado por fuera de `pipeline.js advisors` (gancho
 * on-advisor-run.js).
 *
 * POR QUÉ. Un revisor del catálogo lanzado a mano, con la corrida abierta y sin la ronda pedida en ella, se anotaba
 * callado: no cuenta para el conteo de revisores (no hay set esperado), y recién lo decía `check-count`, después de
 * gastar el lanzamiento. Ahora se avisa en el momento, una vez por corrida, sin frenar el lanzamiento.
 *
 * QUÉ MIDE. T1: con la corrida abierta y sin ronda, el aviso sale (a la persona y al agente) y nombra
 * `pipeline.js advisors`. T2: una vez por corrida. T3: con la ronda pedida, no sale. T4: sin corrida, no sale. T5: un
 * agente que no revisa código no lo recibe. T6: una corrida nueva lo vuelve a decir.
 *
 * Corre el gancho de verdad sobre un repo de juguete, con HOME temporal. 0 deps.
 *
 * stable-data: las horas del registro y del marcador se arman relativas al reloj real (hace N segundos) porque el gancho
 * anota con el reloj real; ningún caso compara contra una fecha fija.
 *
 * Correr:   node --test skills/tycon-pipeline/scripts/tests/outside-round-notice.test.js
 */
require('../../../../scripts/tests/lib/without-team-profile.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

process.env.TYCON_PACKS_DEFAULT = (process.env.TYCON_PACKS_DEFAULT || '').trim() || 'all';

const HOOK = path.join(__dirname, '..', 'on-advisor-run.js');
const SID = 'test-fuera-de-ronda';
const REVISOR = 'tycon-plugin-security-basics';
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const hace = (seg) => new Date(Date.now() - seg * 1000).toISOString();

/** Un repo con una story; con `corrida`, el marcador de la sesión la tiene abierta. */
function laboratorio({ corrida = true } = {}) {
  const repo = tmp('orn-repo-');
  const home = tmp('orn-home-');
  execFileSync('git', ['-C', repo, 'init', '-q'], { stdio: 'ignore' });
  const story = path.join(repo, 'story.md');
  fs.writeFileSync(story, ['---', 'story: 9.9', 'epic: 9', 'status: in-progress', '---', ''].join('\n'));
  const state = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'active'), { recursive: true });
  fs.mkdirSync(path.join(state, 'advisor-runs'), { recursive: true });
  if (corrida) {
    fs.writeFileSync(path.join(state, 'active', `${SID}.json`), JSON.stringify({ storyId: '9.9', storyPath: story, repoPath: repo,
      sessionId: SID, startedAt: hace(600), stepsCompleted: [0, 1, 2, 3, 4], stepsPending: [5], iterations: {}, fileEvents: [], checks: {} }));
  }
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: SID, TYCON_AUTO_SNAPSHOT: '0', TYCON_REVIEW_ROSTER: '0' };
  for (const k of ['TYCON_SPAWN_GOVERNANCE', 'TYCON_GUIDES_DIR', 'NODE_TEST_CONTEXT', 'TYCON_REVIEW_MAX_ROUNDS']) delete env[k];
  const log = path.join(state, 'advisor-runs', `${SID}.jsonl`);
  return {
    repo, home, log,
    registro: (lineas) => fs.appendFileSync(log, lineas.map((l) => JSON.stringify(l)).join('\n') + '\n'),
    // lanza el gancho y devuelve { persona, agente }: lo que ve cada uno ('' si no hubo aviso)
    lanzar: (agente = REVISOR) => {
      const r = spawnSync(process.execPath, [HOOK], { encoding: 'utf8', cwd: repo, env,
        input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Agent', session_id: SID, cwd: repo, tool_input: { subagent_type: agente, prompt: 'revisá' } }) });
      assert.equal(r.status, 0, r.stderr);
      if (!r.stdout.trim()) return { persona: '', agente: '' };
      const o = JSON.parse(r.stdout);
      return { persona: o.systemMessage || '', agente: (o.hookSpecificOutput && o.hookSpecificOutput.additionalContext) || '' };
    },
  };
}

test('T1 un revisor lanzado a mano con la corrida abierta y sin ronda: avisa en el momento, a la persona y al agente', () => {
  // 🔴 mutación: anotarlo callado (el conteo lo dice recién en check-count, con el lanzamiento ya gastado)
  const l = laboratorio();
  const r = l.lanzar();
  assert.match(r.persona, /no va a contar/);
  assert.match(r.persona, /pipeline\.js advisors/);
  assert.match(r.agente, /no va a contar/);
  assert.match(r.agente, /pipeline\.js advisors/);
  // no frena: el lanzamiento quedó anotado
  assert.ok(fs.readFileSync(l.log, 'utf8').split('\n').filter(Boolean).some((x) => JSON.parse(x).advisor === REVISOR));
});

test('T2 una vez por corrida: el segundo lanzamiento a mano ya no lo repite', () => {
  const l = laboratorio();
  assert.match(l.lanzar().persona, /no va a contar/);
  assert.doesNotMatch(l.lanzar().persona, /no va a contar/);
  assert.doesNotMatch(l.lanzar('tycon-silent-failure-hunter').persona, /no va a contar/);
});

test('T3 con la ronda pedida en la corrida, no avisa', () => {
  const l = laboratorio();
  l.registro([{ ts: hace(60), event: 'step5-start', expected: [REVISOR] }]);
  assert.doesNotMatch(l.lanzar().persona, /no va a contar/);
  // una ronda pedida en una corrida anterior no cuenta para ésta
  const l2 = laboratorio();
  l2.registro([{ ts: hace(120), event: 'step5-start', expected: [REVISOR] }, { ts: hace(60), event: 'run-start' }]);
  assert.match(l2.lanzar().persona, /no va a contar/);
});

test('T4 sin corrida abierta, no avisa', () => {
  const l = laboratorio({ corrida: false });
  assert.doesNotMatch(l.lanzar().persona, /no va a contar/);
});

test('T5 un agente que no revisa código no recibe el aviso', () => {
  const l = laboratorio();
  assert.doesNotMatch(l.lanzar('tycon-story-validator').persona, /no va a contar/);
  // y no gasta el aviso de la corrida
  assert.match(l.lanzar().persona, /no va a contar/);
});

test('T6 una corrida nueva lo vuelve a decir', () => {
  const l = laboratorio();
  assert.match(l.lanzar().persona, /no va a contar/);
  l.registro([{ ts: new Date().toISOString(), event: 'run-start' }]);
  assert.match(l.lanzar().persona, /no va a contar/);
});
