'use strict';
// El reloj de los dos frenos de consola que protegen lo que no se deshace y no lo tenían: el del commit
// (on-pre-commit.js) y el de auto-completar (pr-auto-complete-guard.js). Corren su análisis en un hilo con
// lib/gate-clock.js: si se traban, frenan en vez de dejar pasar cuando la herramienta los corta. Historia 8.308.
// Todo aislado: casa temporal, un git falso que se duerme, y una copia del árbol con una pieza que se cuelga.
// Correr: cd scripts/tests && HOME=$(mktemp -d) node --test pr-gates-clock.test.js < /dev/null

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const PRE_COMMIT = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'on-pre-commit.js');
const AUTO_COMPLETE = path.join(ROOT, 'scripts', 'hooks', 'pr-auto-complete-guard.js');
// un freno trabado espera esto antes de que la prueba lo corte: con reloj de 2 s tiene que salir mucho antes
const CORTE_MS = 25000;

function lab(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reloj-frenos-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const casa = path.join(dir, 'casa');
  const estado = path.join(casa, '.claude', '.tycon-pipeline');
  fs.mkdirSync(estado, { recursive: true });
  const env = (extra = {}) => {
    const e = { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_GUIDES_HEAL: '0', ...extra };
    for (const k of ['TYCON_HOME', 'CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID']) if (!(k in extra)) delete e[k];
    return e;
  };
  const correr = (guion, command, extra = {}) => {
    const input = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'reloj', tool_name: 'Bash', cwd: dir, tool_input: { command } });
    // stable-data: lo que se mide es cuánto tardó el freno en salir; no es una fecha
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [guion], { input, encoding: 'utf8', env: env(extra), cwd: dir, timeout: CORTE_MS });
    return { code: r.status, err: r.stderr || '', out: r.stdout || '', ms: Date.now() - t0 };
  };
  const registro = () => { try { return fs.readFileSync(path.join(estado, 'hook-errors.log'), 'utf8'); } catch (_) { return ''; } };
  return { dir, casa, correr, registro };
}

/** Un `git` (y `gh`, `az`) que se duerme: lo que deja trabado a un freno que les pregunta. */
function binTrabado(dir) {
  const bin = path.join(dir, 'bin-trabado');
  fs.mkdirSync(bin, { recursive: true });
  // cada uno anota su número de proceso y se duerme con un hijo propio (`sleep`): lo que el reloj tiene que cortar al
  // frenar es el árbol entero
  for (const p of ['git', 'gh', 'az']) {
    fs.writeFileSync(path.join(bin, p), `#!/bin/sh\necho $$ >> "${path.join(bin, 'pids')}"\nsleep 60 &\necho $! >> "${path.join(bin, 'pids')}"\nwait\n`);
    fs.chmodSync(path.join(bin, p), 0o755);
  }
  return `${bin}${path.delimiter}${process.env.PATH}`;
}

/**
 * Los procesos que lanzó el git falso y siguen vivos. Un proceso recién cortado puede quedar un instante como zombi (en
 * Linux, hasta que el proceso que lo heredó lo recoge): ya no corre, pero `kill(pid, 0)` lo sigue viendo. No cuenta como
 * vivo, y se espera hasta 2 s a que los demás terminen de irse antes de decir que quedan.
 */
function vivos(dir) {
  let pids = [];
  try { pids = fs.readFileSync(path.join(dir, 'bin-trabado', 'pids'), 'utf8').split('\n').filter(Boolean).map(Number); } catch (_) { return []; }
  const zombi = (pid) => { try { return /^\d+ \(.*\) Z /.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch (_) { return false; } };
  const corre = (pid) => { try { process.kill(pid, 0); } catch (_) { return false; } return !zombi(pid); };
  const hasta = Date.now() + 2000;
  let quedan = pids.filter(corre);
  while (quedan.length && Date.now() < hasta) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    quedan = quedan.filter(corre);
  }
  return quedan;
}

/**
 * Una copia del árbol del arnés donde `scripts/lib/<pieza>` se cuelga al cargarse: el resto son enlaces al de verdad,
 * y el freno de auto-completar es una copia (su `../lib/` es el de la copia).
 */
function arbolConPiezaColgada(dir, pieza, cuerpo = 'for (;;) {}\n') {
  const arbol = path.join(dir, 'arnes');
  fs.mkdirSync(path.join(arbol, 'scripts', 'hooks'), { recursive: true });
  fs.mkdirSync(path.join(arbol, 'scripts', 'lib'), { recursive: true });
  for (const d of fs.readdirSync(ROOT)) if (d !== 'scripts' && d !== '.git') fs.symlinkSync(path.join(ROOT, d), path.join(arbol, d));
  for (const d of fs.readdirSync(path.join(ROOT, 'scripts'))) {
    if (d !== 'hooks' && d !== 'lib') fs.symlinkSync(path.join(ROOT, 'scripts', d), path.join(arbol, 'scripts', d));
  }
  for (const f of fs.readdirSync(path.join(ROOT, 'scripts', 'lib'))) {
    if (f !== pieza) fs.symlinkSync(path.join(ROOT, 'scripts', 'lib', f), path.join(arbol, 'scripts', 'lib', f));
  }
  fs.writeFileSync(path.join(arbol, 'scripts', 'lib', pieza), cuerpo);
  const guion = path.join(arbol, 'scripts', 'hooks', 'pr-auto-complete-guard.js');
  fs.copyFileSync(AUTO_COMPLETE, guion);
  return guion;
}

// 🔴 Falla con: el freno del commit sin reloj espera al git trabado y, cuando la herramienta lo corta, el commit corre
//    (medido sin reloj: 94 s y deja pasar). stable-data: «git commit» es el texto que recibe el freno; el git es falso
test('T1 PreCommit_GitHangs_BlocksWithinItsClock @story-8.308 — con git trabado, el freno del commit frena a los 2 s', (t) => {
  const L = lab(t);
  const r = L.correr(PRE_COMMIT, 'git commit -m x', { PATH: binTrabado(L.dir), TYCON_PRE_COMMIT_TIMEOUT_S: '2' });
  assert.strictEqual(r.code, 2, `frena (salió ${r.code} en ${r.ms} ms): ${r.err.slice(0, 200)}`);
  assert.ok(r.ms < 15000, `frena a tiempo (${r.ms} ms)`);
  assert.match(r.err, /el freno del commit no alcanzó a decidir/);
  assert.match(L.registro(), /on-pre-commit FRENÓ POR FALLA: no contestó en 2 s/);
  // 🔴 Falla con (lo encontró la revisión): el freno sale y el git trabado, con su hijo, sigue vivo
  const quedan = vivos(L.dir);
  for (const pid of quedan) { try { process.kill(pid, 'SIGKILL'); } catch (_) { /* ya no está */ } }
  assert.deepStrictEqual(quedan, [], 'al frenar no queda vivo nada de lo que lanzó el freno');
});

// 🔴 Falla con: el freno de auto-completar sin reloj, colgado al cargar una pieza, espera hasta que la herramienta lo corta.
test('T2 AutoComplete_PieceHangs_BlocksWithinItsClock @story-8.308 — colgado por dentro, el freno de auto-completar frena a los 2 s', (t) => {
  const L = lab(t);
  const guion = arbolConPiezaColgada(L.dir, 'legacy-names.js');
  const r = L.correr(guion, 'gh pr merge 5 --merge', { TYCON_PR_AUTO_COMPLETE_TIMEOUT_S: '2' });
  assert.strictEqual(r.code, 2, `frena (salió ${r.code} en ${r.ms} ms): ${r.err.slice(0, 200)}`);
  assert.ok(r.ms < 15000, `frena a tiempo (${r.ms} ms)`);
  assert.match(r.err, /el freno de auto-completar no alcanzó a decidir/);
  assert.match(L.registro(), /pr-auto-complete-guard FRENÓ POR FALLA: no contestó en 2 s/);
});

// 🔴 Falla con: el reloj que cambia lo que hace el freno al caerse (sin reloj, una pieza rota deja pasar).
test('T3 AutoComplete_PieceThrows_PassesNotedAndSaid @story-8.308 — una pieza rota deja pasar como sin reloj, anotado y dicho', (t) => {
  const L = lab(t);
  const guion = arbolConPiezaColgada(L.dir, 'guard-record.js', "throw new Error('pieza rota de juguete');\n");
  const r = L.correr(guion, 'gh pr merge 5 --merge', { TYCON_PR_AUTO_COMPLETE_TIMEOUT_S: '5' });
  assert.notStrictEqual(r.code, 2, `no frena por la caída (${r.err.slice(0, 200)})`);
  assert.match(r.err + L.registro(), /pieza rota de juguete/, 'la caída queda dicha o anotada');
});

// 🔴 Falla con: el reloj que cambia lo que el freno decide cuando no se traba.
test('T4 BothGates_Normal_DecideAsAlways @story-8.308 — sin trabarse, cada freno decide como siempre', (t) => {
  const L = lab(t);
  for (const g of [PRE_COMMIT, AUTO_COMPLETE]) assert.strictEqual(L.correr(g, 'ls -la').code, 0, `${path.basename(g)}: ls pasa`);
  assert.strictEqual(L.correr(AUTO_COMPLETE, 'gh pr merge 5 --merge').code, 0, 'un merge normal pasa');
  const armado = L.correr(AUTO_COMPLETE, 'az repos pr create --source-branch feat --target-branch main');
  assert.strictEqual(armado.code, 2, 'un pedido a main sin sus banderas frena');
  assert.match(armado.err, /A MANO/, 'con su motivo de siempre');
  assert.strictEqual(L.registro(), '', 'nada anotado');
});
