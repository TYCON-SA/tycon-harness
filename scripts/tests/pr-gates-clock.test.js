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
const { fakeTool } = require('./lib/fake-tool.js');
const { shellPath } = require('./lib/shell-path.js');

const ROOT = path.join(__dirname, '..', '..');
const PRE_COMMIT = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'on-pre-commit.js');
const AUTO_COMPLETE = path.join(ROOT, 'scripts', 'hooks', 'pr-auto-complete-guard.js');
const WRITE_GATE = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js');
const PUBLIC_PUSH = path.join(ROOT, 'scripts', 'hooks', 'public-push-guard.js');
// un freno trabado espera esto antes de que la prueba lo corte: con reloj de 2 s tiene que salir mucho antes
const CORTE_MS = 25000;

function lab(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reloj-frenos-')));
  // con reintentos: en Windows, un proceso recién cortado suelta la carpeta un instante después
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const casa = path.join(dir, 'casa');
  const estado = path.join(casa, '.claude', '.tycon-pipeline');
  fs.mkdirSync(estado, { recursive: true });
  const env = (extra = {}) => {
    const e = { ...process.env, HOME: casa, USERPROFILE: casa, ...extra };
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
  const pids = path.join(bin, 'pids');
  // cada uno anota su número de proceso y se duerme con un hijo propio (`sleep`): lo que el reloj tiene que cortar al
  // frenar es el árbol entero. En Windows lo hace un guion de node: los números que da el bash de Git no son los de Windows,
  // y `vivos` los daría por terminados sin mirarlos
  const cuerpo = process.platform === 'win32'
    ? `#!/usr/bin/env node
const hijo = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', windowsHide: true });
require('fs').appendFileSync(${JSON.stringify(pids)}, process.pid + '\\n' + hijo.pid + '\\n');
setTimeout(() => {}, 60000);
`
    : `#!/bin/sh\necho $$ >> "${pids}"\nsleep 60 &\necho $! >> "${pids}"\nwait\n`;
  for (const p of ['git', 'gh', 'az']) fakeTool(bin, p, cuerpo);
  return `${bin}${path.delimiter}${process.env.PATH}`;
}

/**
 * Los procesos que lanzó el git falso y siguen vivos. Un proceso recién cortado puede quedar un instante como zombi (en
 * Linux, hasta que el proceso que lo heredó lo recoge): ya no corre, pero `kill(pid, 0)` lo sigue viendo. No cuenta como
 * vivo, y se espera hasta 2 s a que los demás terminen de irse antes de decir que quedan. Si ninguno anotó su número
 * todavía, también se espera: uno cortado antes de anotarse no aparece, y uno que siguió vivo se anota en ese rato.
 */
function vivos(dir) {
  const anotados = () => {
    try { return fs.readFileSync(path.join(dir, 'bin-trabado', 'pids'), 'utf8').split('\n').filter(Boolean).map(Number); } catch (_) { return []; }
  };
  const zombi = (pid) => { try { return /^\d+ \(.*\) Z /.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch (_) { return false; } };
  const corre = (pid) => { try { process.kill(pid, 0); } catch (_) { return false; } return !zombi(pid); };
  const hasta = Date.now() + 2000;
  for (;;) {
    const pids = anotados();
    const quedan = pids.filter(corre);
    if ((pids.length && !quedan.length) || Date.now() >= hasta) return quedan;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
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
// 🔴 Falla con: un freno que espera al programa colgado más allá de su reloj, o que no frena al vencerlo
test('T1b FourGates_ProgramHangs_BlockWithinTheirClock @story-8.308 — con un programa colgado, cada uno de los cuatro frenos frena a tiempo y lo dice', (t) => {
  const casos = [
    ['escrituras', WRITE_GATE, 'echo hola > specs/a.md', 'TYCON_BASH_GATE_TIMEOUT_S', /el freno de escrituras no alcanzó a decidir/],
    ['commit', PRE_COMMIT, 'git commit -m x', 'TYCON_PRE_COMMIT_TIMEOUT_S', /el freno del commit no alcanzó a decidir/],
    ['publicación', PUBLIC_PUSH, 'gh pr merge 5 --auto --merge', 'TYCON_PUBLIC_GUARD_TIMEOUT_S', /el freno de publicación no alcanzó a revisar/],
    ['auto-completar', AUTO_COMPLETE, 'az repos pr update --id 5 --draft false', 'TYCON_PR_AUTO_COMPLETE_TIMEOUT_S', /el freno de auto-completar no alcanzó a decidir/],
  ];
  for (const [nombre, guion, command, variable, dice] of casos) {
    const L = lab(t);
    const r = L.correr(guion, command, { PATH: binTrabado(L.dir), [variable]: '2' });
    assert.strictEqual(r.code, 2, `${nombre}: frena (salió ${r.code} en ${r.ms} ms): ${r.err.slice(0, 200)}`);
    assert.ok(r.ms < 12000, `${nombre}: frena a tiempo (${r.ms} ms)`);
    assert.match(r.err, dice, `${nombre}: dice que no alcanzó`);
    const quedan = vivos(L.dir);
    for (const pid of quedan) { try { process.kill(pid, 'SIGKILL'); } catch (_) { /* ya no está */ } }
    assert.deepStrictEqual(quedan, [], `${nombre}: al frenar no queda vivo nada de lo que lanzó el freno`);
  }
});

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

// ── el freno de un pedido por repo reparte su reloj entre las consultas ──
const ONE_PER_REPO = path.join(ROOT, 'scripts', 'hooks', 'pr-one-per-repo-guard.js');
const RELOJ_S = '15';
const SIN_RELOJ = /no alcanzó a decidir/;

/** Un `az` con `pedidos` abiertos al instante y la política de cada uno después de `demora` segundos; `lista` es la de la lista. */
function binLento(dir, { pedidos = [], construyen = [], demora = 2, lista = 0 } = {}) {
  const bin = path.join(dir, 'bin-lento');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'lista.json'), JSON.stringify(pedidos.map((n) => ({ pullRequestId: n, title: `pedido ${n}`, sourceRefName: `refs/heads/otra/${n}` }))));
  const politica = (s) => JSON.stringify([{ configuration: { type: { displayName: 'Build' } }, status: s }]);
  fakeTool(bin, 'az', `#!/bin/sh
case " $* " in
  *" policy "*)
    for n in ${construyen.join(' ') || 'ninguno'}; do case " $* " in *" --id $n "*) echo '${politica('running')}'; exit 0;; esac; done
    sleep ${demora}; echo '${politica('approved')}';;
  *) [ "${lista}" = 0 ] || exec sleep ${lista}; cat "${shellPath(path.join(bin, 'lista.json'))}";;
esac
`);
  fakeTool(bin, 'gh', '#!/bin/sh\nexec sleep 60\n');
  return `${bin}${path.delimiter}${process.env.PATH}`;
}
const crearAz = (repo) => `az repos pr create --org https://dev.azure.com/acme --project p --repository ${repo} --source-branch feat/x --target-branch main --title t`;
const conFreno = (PATH) => ({ PATH, TYCON_PR_ONE_PER_REPO: '1', TYCON_PR_ONE_PER_REPO_TIMEOUT_S: RELOJ_S });

// 🔴 Falla con: cada consulta con su plazo de 30 s y sin tope entre todas: con muchos pedidos abiertos no decide a tiempo,
//    el reloj frena, y reintentar da lo mismo
test('T5 OnePerRepo_ManyOpenPrsSlowPlatform_PassesNamingTheUnseen @T-808 — con muchos pedidos y la plataforma lenta, deja pasar y nombra lo que no miró', (t) => {
  const L = lab(t);
  const pedidos = Array.from({ length: 12 }, (_, i) => 301 + i);
  const r = L.correr(ONE_PER_REPO, crearAz('r1'), conFreno(binLento(L.dir, { pedidos })));
  assert.strictEqual(r.code, 0, `deja pasar (salió ${r.code} en ${r.ms} ms): ${r.err.slice(0, 300)}`);
  assert.doesNotMatch(r.err, SIN_RELOJ);
  assert.match(r.err, /no alcancé a mirar .*312.*NO verifiqué/, r.err);
  assert.ok(!/no alcancé a mirar .*301/.test(r.err), 'el primero sí lo miró');
  assert.doesNotMatch(r.err, /no pude ver el estado/, 'el que se cortó por el tiempo se cuenta con los que no alcanzó a mirar');
});

// 🔴 Falla con: al acabarse el tiempo, soltar también lo que ya encontró construyendo
test('T6 OnePerRepo_FoundBuildingBeforeTimeRunsOut_StillBlocks @T-808 — lo que ya encontró construyendo frena igual', (t) => {
  const L = lab(t);
  const pedidos = Array.from({ length: 12 }, (_, i) => 301 + i);
  const r = L.correr(ONE_PER_REPO, crearAz('r1'), conFreno(binLento(L.dir, { pedidos, construyen: [301] })));
  assert.strictEqual(r.code, 2, r.err.slice(0, 300));
  assert.match(r.err, new RegExp(`YA TIENE 1 pull request CONSTRUYENDO:\\s+· PR ${pedidos[0]}`), r.err);
  assert.doesNotMatch(r.err, SIN_RELOJ);
});

// 🔴 Falla con: una lista trabada que gasta sola el tiempo de la segunda creación
test('T7 OnePerRepo_TwoCreationsHungPlatform_PassesSayingBoth @T-808 — dos creaciones encadenadas con la plataforma trabada: pasa y lo dice de las dos', (t) => {
  const L = lab(t);
  const r = L.correr(ONE_PER_REPO, `${crearAz('r1')} && ${crearAz('r2')}`, conFreno(binLento(L.dir, { lista: 60 })));
  assert.strictEqual(r.code, 0, `deja pasar (salió ${r.code} en ${r.ms} ms): ${r.err.slice(0, 300)}`);
  assert.doesNotMatch(r.err, SIN_RELOJ);
  for (const repo of ['r1', 'r2']) assert.match(r.err, new RegExp(`p/${repo} .*NO verifiqué`), r.err);
});

// 🔴 Falla con: la consulta por la capa de plataforma sin el tope del freno (la suya es de 120 s)
test('T8 OnePerRepo_LayerHung_PassesSayingIt @T-808 — un pedido que se mira por la capa de plataforma, trabada: pasa y lo dice', (t) => {
  const L = lab(t);
  const PATH = binLento(L.dir);
  const r = L.correr(ONE_PER_REPO, `gh pr create --repo acme/widgets --base main --head feat/x --title t --body b && ${crearAz('r1')}`, conFreno(PATH));
  assert.strictEqual(r.code, 0, `deja pasar (salió ${r.code} en ${r.ms} ms): ${r.err.slice(0, 300)}`);
  assert.doesNotMatch(r.err, SIN_RELOJ);
  // esperó a la plataforma hasta el tope: una consulta que falla por otra cosa también diría «NO verifiqué»
  assert.match(r.err, /acme\/widgets \(tope: gh tardó más de lo que había\).*NO verifiqué/, r.err);
  assert.match(r.err, /p\/r1 .*NO verifiqué/, r.err);
});

// 🔴 Falla con: una hora límite con decimales que la consulta no acepta (se cae antes de salir), o una que no la corta
test('T9 Connectors_DeadlineOfTheCaller_CutsTheQuery @T-808 — la consulta de cada conector se corta en la hora límite de quien llama', (t) => {
  const L = lab(t);
  const colgado = path.join(L.dir, 'colgado.js');
  const sano = path.join(L.dir, 'sano.js');
  fs.writeFileSync(colgado, 'setTimeout(() => {}, 60000);\n');
  fs.writeFileSync(sano, 'process.stdout.write(\'{"si":true}\');\n');
  const { gh } = require(path.join(ROOT, 'integrations', 'github', 'scripts', 'gh-api.js'));
  const { glab } = require(path.join(ROOT, 'integrations', 'gitlab', 'scripts', 'glab-api.js'));
  for (const [nombre, llamar] of [['gh', (cmd, deadlineMs) => gh({ env: { ...process.env, TYCON_GH_CMD: cmd }, deadlineMs }, 'GET', 'user')],
    ['glab', (cmd, deadlineMs) => glab({ env: { ...process.env, TYCON_GLAB_CMD: cmd }, deadlineMs }, 'gitlab.example.com', 'GET', 'user')]]) {
    // stable-data: la hora límite se mide contra el reloj de ahora; no es una fecha
    const t0 = Date.now();
    assert.match(llamar(colgado, t0 + 700.5).problem.detail, /^tope: .* tardó más de lo que había/, nombre);
    assert.ok(Date.now() - t0 < 20000, `${nombre}: se cortó a tiempo`);
    assert.match(llamar(sano, Date.now() - 1).problem.detail, /^tope: se acabó el tiempo/, nombre);
    assert.deepStrictEqual(llamar(sano, Date.now() + 60000.5).value, { si: true }, `${nombre}: con tiempo, contesta`);
    assert.deepStrictEqual(llamar(sano, null).value, { si: true }, `${nombre}: sin hora límite, como siempre`);
  }
});
