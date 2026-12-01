'use strict';
// bash-write-shell-syntax-check.test.js — el freno de escrituras con un shell que sólo revisa la sintaxis (A367).
//
// `bash -n guion.sh` (o `-o noexec`, también en `sh`, `zsh`, `dash` y `ksh`) lee el guion y no corre nada: lo que el
// guion escribiría no se escribe. El freno lo tomaba como correr el guion y frenaba por lo que el guion nombra. Un `-n`
// después del guion es un argumento del guion, que sí corre.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const GATE = path.join(__dirname, '..', 'on-bash-write-gate.js');

/** Un repo con una historia, una HOME propia y un guion de shell en el disco que escribe una constancia y la historia. */
function corral(t) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'freno-bash-n-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const home = path.join(raiz, 'home');
  const dir = path.join(raiz, 'repo');
  fs.mkdirSync(home, { recursive: true });
  for (const d of ['.git', '.tycon', 'specs', 'scripts']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.writeFileSync(path.join(dir, 'specs', 'story-1.1.md'), '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n');
  fs.writeFileSync(path.join(dir, 'scripts', 'guion.sh'), '#!/usr/bin/env bash\necho x > .github/control-changes/c.json\necho y > specs/story-1.1.md\n');
  return { home, dir };
}

/** El freno de verdad, en su proceso: la salida y lo que dijo. */
function correr({ home, dir }, command) {
  const base = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('TYCON_')) base[k] = v;
  const r = spawnSync(process.execPath, [GATE], {
    input: JSON.stringify({ tool_name: 'Bash', session_id: 's-bash-n', cwd: dir, tool_input: { command } }),
    env: { ...base, HOME: home, USERPROFILE: home, TYCON_NO_RUN_CHANGE: '1' }, encoding: 'utf8', timeout: 30000,
  });
  return { salida: r.status, stderr: String(r.stderr) };
}

// 🔴 Falla con: el shell que sólo revisa la sintaxis tomado como correr el guion (frena por lo que el guion nombra).
test('T1 ShellSyntaxCheck_DoesNotRunTheScript_Passes @fila-A367 — bash -n (y sus formas) no corre el guion: pasa', (t) => {
  const c = corral(t);
  for (const cmd of ['bash -n scripts/guion.sh', 'sh -n scripts/guion.sh', 'zsh -n scripts/guion.sh', 'bash -en scripts/guion.sh',
    'bash -o noexec scripts/guion.sh', 'bash -n -- scripts/guion.sh', 'bash -n scripts/guion.sh && echo listo']) {
    const r = correr(c, cmd);
    assert.strictEqual(r.salida, 0, `${cmd}: pasa (${r.stderr.split('\n')[0]})`);
  }
});

// de guardia: el guion que corre de verdad sigue frenando
test('T2 ShellRunsTheScript_StillBlocks @fila-A367 — si el guion corre, frena: sin -n, con -n después del guion, o corrido después', (t) => {
  const c = corral(t);
  for (const cmd of ['bash scripts/guion.sh', 'bash scripts/guion.sh -n', 'bash -n scripts/guion.sh && bash scripts/guion.sh',
    'bash -e scripts/guion.sh', 'bash -o errexit scripts/guion.sh', 'bash +n scripts/guion.sh',
    // el `-n` como valor de la opción anterior (lo encontró la revisión): el guion corre
    'bash --rcfile -n scripts/guion.sh', 'bash --init-file -n scripts/guion.sh', 'bash -O -n scripts/guion.sh', 'bash -o -n scripts/guion.sh']) {
    const r = correr(c, cmd);
    assert.strictEqual(r.salida, 2, `${cmd}: frena (${r.stderr.split('\n')[0]})`);
  }
});

