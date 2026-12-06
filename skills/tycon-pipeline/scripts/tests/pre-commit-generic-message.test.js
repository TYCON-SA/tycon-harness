'use strict';
/**
 * pre-commit-generic-message.test.js — el freno del commit no deja pasar un mensaje que es entero una palabra genérica
 * de la lista cerrada de guides/git-commit-conventions.md (`fix`, `update`, `sync`, `trigger rebuild`, `wip`, `changes`,
 * `merge`). Sólo el mensaje entero: una de esas palabras dentro de un mensaje que dice algo más pasa.
 *
 * Corre el hook DE VERDAD con una HOME temporal, sobre un repo de git temporal; no se hace ningún commit. Decisión del
 * dueño del 6/12 sobre el censo de reglas sin control (docs/censo-reglas-sin-control.md, recomendación 2).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const HOOK = path.resolve(__dirname, '..', 'on-pre-commit.js');
const { mensajeGenerico } = require('../on-pre-commit.js');

function correr(t, command) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-generic-msg-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const repo = path.join(base, 'repo');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', '.'], { cwd: repo, stdio: 'ignore' });
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_CLOSURE_RECORD: 'off', TYCON_ADVISORS_GATE: 'off' };
  delete env.TYCON_HOME; delete env.NODE_TEST_CONTEXT; delete env.GIT_INDEX_FILE;
  return spawnSync(process.execPath, [HOOK], {
    cwd: repo, env, encoding: 'utf8',
    input: JSON.stringify({ session_id: 'generic-msg-test', cwd: repo, tool_name: 'Bash', tool_input: { command } }),
  });
}

// T1 CommitGenerico_Frena @censo-rec-2
// 🔴 Falla con: un freno del commit que no mira el mensaje: `git commit -m wip` pasa.
test('T1 CommitGenerico_Frena @censo-rec-2', (t) => {
  // stable-data: los `git commit …` son el texto del evento que lee el freno; no se corre ningún commit
  for (const cmd of ['git commit -m wip', 'git commit -am "WIP"', 'git commit --message=fix', 'git commit -m "Trigger rebuild."',
    'git commit -m merge -m "Co-Authored-By: Alguien <a@example.invalid>"']) {
    const r = correr(t, cmd);
    assert.strictEqual(r.status, 2, `${cmd}: ${r.stderr}`);
    assert.match(r.stderr, /mensaje genérico/, cmd);
    assert.match(r.stderr, /qué cambió y por qué/, cmd);
  }
});

// T2 CommitDescriptivo_Pasa @censo-rec-2
// 🔴 Falla con: un freno que busca la palabra en cualquier parte del mensaje: `fix(forms): …` frena.
test('T2 CommitDescriptivo_Pasa @censo-rec-2', (t) => {
  for (const cmd of ['git commit -m "fix(forms): corregir la validación del CUIT"', 'git commit -m "wip: guardar la tanda 2 antes de traer main"']) {
    const r = correr(t, cmd);
    assert.strictEqual(r.status, 0, `${cmd}: ${r.stderr}`);
    assert.doesNotMatch(r.stderr, /mensaje genérico/, cmd);
  }
});

// T3 MensajeGenerico_SoloLoQueSeLee @censo-rec-2
// 🔴 Falla con: juzgar un mensaje que no se ve (de un archivo, del editor, armado por el shell) como si fuera vacío o
// genérico.
test('T3 MensajeGenerico_SoloLoQueSeLee @censo-rec-2', () => {
  assert.strictEqual(mensajeGenerico('git commit -m wip'), 'wip');
  assert.strictEqual(mensajeGenerico('cd x && git commit -m"Update"'), 'update');
  assert.strictEqual(mensajeGenerico('git -C /tmp commit --mess=changes'), 'changes');
  assert.strictEqual(mensajeGenerico('git commit -m sync -m "Claude-Session: https://example.invalid/s"'), 'sync');
  for (const cmd of ['git commit', 'git commit -F msg.txt', 'git commit -m "$(cat msg.txt)"', 'git commit -m "$M"',
    'git commit --fixup HEAD -m wip', 'git commit -m wip -m "con el detalle de lo que cambió"', 'git log -m fix', 'echo "git commit -m wip"']) {
    assert.strictEqual(mensajeGenerico(cmd), null, cmd);
  }
});
