'use strict';
/**
 * bash-gate-decision-memo.test.js — lo que el freno de escrituras averigua mientras decide un comando se guarda sólo durante esa
 * decisión (T-1106).
 *
 * QUÉ CUIDA: un guion largo con muchos comandos de git hacía cientos de veces las mismas preguntas a git (924 llamadas,
 * 75 distintas, 15 s) y se pasaba del plazo del freno. Dentro de una decisión la respuesta no cambia: se pregunta una
 * vez. Entre dos decisiones el repo sí cambia: la segunda pregunta de nuevo, y fuera de una decisión no se guarda nada.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bash-gate-decision-memo.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const memo = require(path.join(__dirname, '..', 'lib', 'bash-gate-decision-memo.js'));
const { conCarpetaPersonal } = require('./lib/fake-home.js');

test('FueraDeUnaDecision_PreguntaSiempre', () => {
  let n = 0;
  memo.recordado('x', 'k', () => ++n);
  memo.recordado('x', 'k', () => ++n);
  assert.strictEqual(n, 2);
});

test('DentroDeUnaDecision_UnaVezPorClave_YCadaDecisionEmpiezaVacia', () => {
  let n = 0;
  const v = memo.conMemoriaDeUnaDecision(() => [memo.recordado('x', 'k', () => ++n), memo.recordado('x', 'k', () => ++n), memo.recordado('y', 'k', () => ++n)]);
  assert.deepStrictEqual(v, [1, 1, 2], 'la misma clave una vez; otro espacio, aparte');
  memo.conMemoriaDeUnaDecision(() => memo.recordado('x', 'k', () => ++n));
  assert.strictEqual(n, 3, 'la decisión siguiente pregunta de nuevo');
});

test('DecisionAdentroDeOtra_UsaLaMisma_YUnErrorNoDejaMemoria', () => {
  let n = 0;
  memo.conMemoriaDeUnaDecision(() => {
    memo.recordado('x', 'k', () => ++n);
    memo.conMemoriaDeUnaDecision(() => memo.recordado('x', 'k', () => ++n));
  });
  assert.strictEqual(n, 1);
  assert.throws(() => memo.conMemoriaDeUnaDecision(() => { memo.recordado('x', 'k', () => ++n); throw new Error('cae'); }));
  memo.recordado('x', 'k', () => ++n);
  assert.strictEqual(n, 3, 'después del error no quedó memoria');
});

// ── el freno ─────────────────────────────────────────────────────────────────────────────────────────────────────────

function repo() {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'decision-memo-')));
  const fecha = '2026-01-01T00:00:00Z';
  const env = { ...process.env, GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid', GIT_AUTHOR_DATE: fecha, GIT_COMMITTER_DATE: fecha };
  const git = (...a) => cp.execFileSync('git', ['-c', 'maintenance.auto=false', '-C', raiz, ...a], { stdio: 'ignore', env });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(raiz, 'a.txt'), 'a\n');
  git('add', '.');
  git('commit', '-q', '-m', 'uno');
  git('branch', 'otra');
  return { raiz, git };
}

function contarGit(fn) {
  const orig = cp.spawnSync;
  const llamadas = [];
  cp.spawnSync = function (cmd, args) { if (cmd === 'git') llamadas.push((args || []).join(' ')); return orig.apply(this, arguments); };
  try { fn(); } finally { cp.spawnSync = orig; }
  return llamadas;
}

test('Freno_GuionConMuchosGit_PreguntaLaRamaPrincipalUnaVez', (t) => {
  const r = repo();
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'decision-memo-casa-'));
  t.after(() => { for (const d of [r.raiz, casa]) fs.rmSync(d, { recursive: true, force: true }); });
  const bash = require(path.join(__dirname, '..', 'on-bash-write-gate.js'));
  const command = Array.from({ length: 30 }, () => 'git switch -q otra && git switch -q main').join('\n');
  const juzgar = () => conCarpetaPersonal(casa, () => bash.handle({ tool_name: 'Bash', session_id: 'decision-memo', cwd: r.raiz, tool_input: { command } }, { stateDir: path.join(casa, 'estado') }));
  const principal = (ll) => ll.filter((a) => a.includes('refs/remotes/origin/main^{commit}')).length;
  const primera = contarGit(juzgar);
  assert.ok(principal(primera) >= 1, 'la decisión mira la rama principal');
  assert.ok(principal(primera) <= 2, `60 cambios de rama preguntan la rama principal una vez, no una por comando: ${principal(primera)}`);
  // otra decisión, con el repo cambiado: vuelve a preguntar
  r.git('commit', '-q', '--allow-empty', '-m', 'dos');
  const segunda = contarGit(juzgar);
  assert.ok(principal(segunda) >= 1, 'la decisión siguiente no usa lo que guardó la anterior');
});
