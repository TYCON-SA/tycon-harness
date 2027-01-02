'use strict';
// stable-data: el reloj sólo mide cuánto tarda el empuje (el tope de 90 s); los commits fijan sus fechas y apagan el mantenimiento.
/**
 * pre-push-repo-rules.test.js — las reglas que vigilan todo el repo del arnés corren antes de empujar.
 *
 * POR QUÉ. En la CI pública, cerca del 40 % de las suites rojas eran cuatro reglas que miran el repo entero y tardan
 * segundos; la sesión no las corre porque no nombran ningún archivo tocado. El empuje las corre sobre el commit que viaja.
 *
 * CÓMO. Cada caso arma en una carpeta temporal un repo de juguete con la marca del arnés y suites falsas con los cuatro
 * nombres, que salen verdes o rojas según su contenido; la quinta, el caso T6b de site-server.test.js (T-958), es una
 * prueba de node:test de juguete, para ver que corre sólo ese caso y que el rojo nombra el archivo que falta. Corre `scripts/hooks/pre-push-repo-rules.js` como proceso, con la
 * entrada que da git; T1, T2 y T5 empujan de verdad a un remoto de carpeta, con el gancho global de git. T7 corre el
 * gancho sin Node.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const GUION = path.join(RAIZ, 'scripts', 'hooks', 'pre-push-repo-rules.js');
const GANCHO = path.join(RAIZ, 'scripts', 'hooks', 'git-pre-push-global.sh');
const SUITES = [
  'scripts/tests/node-floor.test.js',
  'scripts/tests/suites-listed.test.js',
  'scripts/tests/suites-coverage.test.js',
  'skills/tycon-pipeline/scripts/tests/test-skill-contract.js',
  'scripts/tests/site-server.test.js',
  'skills/tycon-pipeline/scripts/tests/split-contract.test.js',
  'scripts/tests/first-story.test.js',
  'scripts/tests/tycon-home.test.js',
  'scripts/tests/env-switches.test.js',
];
const { casaDePrueba } = require(path.join(RAIZ, 'scripts', 'lib', 'lab-home.js'));
const { esperarHastaSync } = require('./lib/time-budget.js');
const { CASES, casesInFile } = require(path.join(RAIZ, 'scripts', 'hooks', 'pre-push-repo-rules.js'));
const TODAS_VERDES = `${SUITES.length} de ${SUITES.length} en verde`;
const VERDE = 'console.log("todo en orden");\n';
const ROJA = 'console.log("una línea antes");\nconsole.log("falta registrar scripts/tests/nueva.test.js");\nprocess.exit(1);\n';
const CUELGA = 'setInterval(() => {}, 1000);\n';
const CEROS = '0'.repeat(40);

// git sin la configuración de la máquina: ni ganchos ni identidad ajenos
const envGit = (extra = {}) => {
  const env = {
    ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z', ...extra,
  };
  delete env.NODE_TEST_CONTEXT;
  return env;
};
const QUIEN = ['-c', 'user.name=Mantenedor De Prueba', '-c', 'user.email=4242+mantenedor@users.noreply.github.com', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false'];
function git(cwd, args, extra) {
  const r = spawnSync('git', [...QUIEN, ...args], { cwd, env: envGit(extra), encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/** Un repo del arnés de juguete con un remoto de carpeta. `suites`: ruta → contenido (las que no están, no viajan). */
function laboratorio(t, { suites = Object.fromEntries(SUITES.map((s) => [s, VERDE])), marca = true } = {}) {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'reglas-repo-test-'));
  t.after(() => fs.rmSync(T, { recursive: true, force: true }));
  const repo = path.join(T, 'repo');
  const remoto = path.join(T, 'remoto.git');
  const tmp = path.join(T, 'tmp');
  fs.mkdirSync(repo); fs.mkdirSync(tmp); fs.mkdirSync(path.join(T, 'casa'));
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', remoto], { env: envGit() });
  git(repo, ['init', '-q', '-b', 'main']);
  if (marca) escribir(repo, 'scripts/install-tycon-hooks.sh', '#!/bin/sh\n');
  escribir(repo, 'README.md', 'un repo de juguete\n');
  // una suite de la que corren sólo sus casos tiene que mostrarlos: su verde de juguete son esos casos, que pasan
  for (const [ruta, contenido] of Object.entries(suites)) escribir(repo, ruta, CASES[ruta] && contenido === VERDE ? casosDeJuguete(CASES[ruta]) : contenido);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'base']);
  git(repo, ['remote', 'add', 'origin', remoto]);
  return { T, repo, remoto, tmp, casa: path.join(T, 'casa'), head: () => git(repo, ['rev-parse', 'HEAD']) };
}
function escribir(repo, ruta, contenido) {
  fs.mkdirSync(path.dirname(path.join(repo, ruta)), { recursive: true });
  fs.writeFileSync(path.join(repo, ruta), contenido);
}

/** Corre el guion como lo llama el gancho: parado en el repo, con la entrada de git. */
function correr(lab, { sha = lab.head(), env = {}, input } = {}) {
  const entrada = input !== undefined ? input : `refs/heads/main ${sha} refs/heads/main ${CEROS}\n`;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [GUION, 'origin', lab.remoto], {
    cwd: lab.repo, input: entrada, encoding: 'utf8',
    env: envGit({ HOME: lab.casa, TMPDIR: lab.tmp, TMP: lab.tmp, TEMP: lab.tmp, ...env }),
  });
  return { code: r.status, err: `${r.stderr || ''}${r.stdout || ''}`, ms: Date.now() - t0 };
}

/** Un empuje de verdad, con el gancho global de git y el arnés de este árbol como arnés instalado. */
function empujar(lab, env = {}) {
  const hooks = path.join(lab.T, 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  fs.copyFileSync(GANCHO, path.join(hooks, 'pre-push'));
  fs.chmodSync(path.join(hooks, 'pre-push'), 0o755);
  const t0 = Date.now();
  const r = spawnSync('git', ['-c', `core.hooksPath=${hooks}`, 'push', '-q', 'origin', 'main'], {
    cwd: lab.repo, encoding: 'utf8',
    env: envGit({ HOME: lab.casa, TYCON_GUIDES_DIR: RAIZ, TMPDIR: lab.tmp, ...env }),
  });
  return { code: r.status, err: r.stderr || '', ms: Date.now() - t0 };
}

test('T1 PrePushRules_AllGreen_PushGoes — las cuatro verdes: el empuje sale, en menos de 60 s', (t) => {
  const lab = laboratorio(t);
  const r = empujar(lab);
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(r.ms < 60000, `tardó ${r.ms} ms`);
  assert.strictEqual(git(lab.remoto, ['rev-parse', 'main']), lab.head(), 'el commit no llegó al remoto');
  assert.ok(r.err.includes(TODAS_VERDES), r.err);
});

test('T2 PrePushRules_OneRed_StopsAndNamesIt — una roja: frena con la suite, sus líneas y el comando', (t) => {
  const lab = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), 'scripts/tests/suites-listed.test.js': ROJA } });
  const r = empujar(lab);
  assert.notStrictEqual(r.code, 0, 'el empuje salió con una regla en rojo');
  assert.match(r.err, /scripts\/tests\/suites-listed\.test\.js/);
  assert.match(r.err, /falta registrar scripts\/tests\/nueva\.test\.js/, 'no trae las últimas líneas de la suite');
  assert.match(r.err, /node scripts\/tests\/suites-listed\.test\.js/, 'no trae el comando para correrla sola');
  assert.throws(() => git(lab.remoto, ['rev-parse', '--verify', 'main']), 'el commit llegó al remoto igual');
});

test('T3 PrePushRules_DirtyTreeFixes_StillStops — el arreglo sin commitear no cuenta: mide el commit que viaja', (t) => {
  const lab = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), 'scripts/tests/node-floor.test.js': ROJA } });
  escribir(lab.repo, 'scripts/tests/node-floor.test.js', VERDE);   // el árbol lo arregla, el commit no
  const r = correr(lab);
  assert.notStrictEqual(r.code, 0, 'midió el árbol y no el commit');
  assert.match(r.err, /scripts\/tests\/node-floor\.test\.js/);
});

test('T4 PrePushRules_DirtyTree_TempCopyRemoved — la copia temporal no queda', (t) => {
  const lab = laboratorio(t);
  escribir(lab.repo, 'README.md', 'un cambio sin commitear\n');
  const r = correr(lab);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.err, /copia temporal/, 'con el árbol sucio no dijo que corrió en una copia');
  assert.deepStrictEqual(fs.readdirSync(lab.tmp), [], 'quedó la carpeta de la copia temporal');
  assert.strictEqual(git(lab.repo, ['worktree', 'list']).split('\n').length, 1, 'quedó registrada la copia en git');
});

test('T5 PrePushRules_NotHarness_RunsNothing — un repo que no es del arnés no corre nada', (t) => {
  const lab = laboratorio(t, { marca: false, suites: { 'scripts/tests/suites-listed.test.js': ROJA } });
  const r = empujar(lab);
  assert.strictEqual(r.code, 0, r.err);
  assert.doesNotMatch(r.err, /suites-listed/, 'corrió una regla en un repo que no es del arnés');
});

test('T6 PrePushRules_SuiteMissing_SkippedAndSaid — corre la que viaja y saltea las otras tres, diciéndolo', (t) => {
  const lab = laboratorio(t, { suites: { 'scripts/tests/suites-coverage.test.js': VERDE } });
  const r = correr(lab);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.err, /1 de 1 en verde/);
  for (const s of SUITES.filter((x) => !x.includes('suites-coverage'))) {
    assert.match(r.err, new RegExp(`${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*no viaja`), `no dijo que salteó ${s}`);
  }
});

test('T7 PrePushRules_NoNode_Stops — sin Node, el empuje del arnés frena con el motivo', (t) => {
  const lab = laboratorio(t);
  // un arnés instalado cuyo Node no existe: el gancho no puede correr ni el freno ni las reglas
  const arnes = path.join(lab.T, 'arnes');
  escribir(arnes, 'scripts/hooks/public-push-guard.js', '');
  escribir(arnes, 'scripts/lib/harness-node.sh', 'harness_node_bin() { echo /no/existe/node; }\n');
  const r = empujar(lab, { TYCON_GUIDES_DIR: arnes });
  assert.notStrictEqual(r.code, 0, 'sin Node el empuje del arnés salió sin correr las reglas');
  assert.match(r.err, /falta node/);
  assert.match(r.err, /reglas/);
});

test('T8 PrePushRules_TempCopyFails_Stops — si la copia temporal no se arma, frena con el motivo', (t) => {
  const lab = laboratorio(t);
  escribir(lab.repo, 'README.md', 'un cambio sin commitear\n');   // obliga a la copia
  const r = correr(lab, { env: { TMPDIR: path.join(lab.T, 'no-existe'), TMP: path.join(lab.T, 'no-existe'), TEMP: path.join(lab.T, 'no-existe') } });
  assert.notStrictEqual(r.code, 0, 'sin copia temporal no se midió nada y salió igual');
  assert.match(r.err, /copia temporal/);
});

// 🔴 Falla con: un git que no contesta deja el empuje esperando sin fin (T-1589), o su silencio se lee como «no es un
//    commit» o «no trae las reglas» y el empuje sale sin medir; o al cortarlo queda vivo lo que git había lanzado.
test('T30 PrePushRules_GitHangs_StopsAtItsCapAndSaysIt — un git que no contesta frena al tope, con el motivo, y no deja nada corriendo', { skip: process.platform === 'win32' ? 'el git de mentira es un guion de sh' : false }, (t) => {
  const lab = laboratorio(t);
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  // contesta todo como siempre, menos lo que nombra `pregunta`: ahí lanza un proceso y se queda esperándolo
  const mudo = (nombre, pregunta) => {
    escribir(lab.T, `${nombre}/git`, `#!/bin/sh\ncase "$*" in *'${pregunta}'*) sleep 60 & echo $! > "$HOME/${nombre}.pid"; wait ;; esac\nexec '${real}' "$@"\n`);
    fs.chmodSync(path.join(lab.T, nombre, 'git'), 0o755);
    const r = correr(lab, { env: { TYCON_PRE_PUSH_RULES_CAP_MS: '4000', PATH: `${path.join(lab.T, nombre)}${path.delimiter}${process.env.PATH}` } });
    const pid = Number(fs.readFileSync(path.join(lab.casa, `${nombre}.pid`), 'utf8'));
    t.after(() => { try { process.kill(pid, 'SIGKILL'); } catch (_) { /* ya terminó */ } });
    return { ...r, pid };
  };
  for (const [nombre, pregunta] of [['commit', '^{commit}'], ['reglas', 'cat-file -e']]) {
    const r = mudo(nombre, pregunta);
    assert.strictEqual(r.code, 1, `«${pregunta}» sin respuesta y el empuje salió\n${r.err}`);
    assert.match(r.err, /EMPUJE FRENADO — no pude correr las reglas del repo: git (rev-parse|cat-file) no contestó en 4 s/);
  }
  // armar la copia es lo que tarda y lo que git reparte en otros procesos: se corta con todo lo que lanzó
  const copia = mudo('copia', 'worktree add');
  assert.strictEqual(copia.code, 1, copia.err);
  assert.match(copia.err, /no pude armar la copia temporal del commit [0-9a-f]{8}: git worktree no contestó en 4 s/);
  const sigue = () => { try { process.kill(copia.pid, 0); return true; } catch (_) { return false; } };
  esperarHastaSync(() => !sigue(), { que: 'que termine lo que git había lanzado', tope: 10000 });
  assert.deepStrictEqual(fs.readdirSync(lab.tmp).filter((n) => n.startsWith('tycon-reglas-')), [], 'quedó la copia temporal');
});

test('T10 PrePushRules_NoSuiteTravels_StaysQuiet — ninguna de las cuatro viaja: sale 0 sin una línea', (t) => {
  const lab = laboratorio(t, { suites: {} });
  const r = correr(lab);
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual(r.err, '', 'sin reglas que correr habló igual');
});

test('T11 PrePushRules_HookGitEnv_NotInherited — las suites de la copia no heredan el GIT_DIR que git le pone al gancho', (t) => {
  // la suite falsa sale roja si su git apunta al repo que se empuja y no a la copia
  const MIRA = 'const fs=require("fs");const {execSync}=require("child_process");' +
    'const d=fs.realpathSync(execSync("git rev-parse --absolute-git-dir").toString().trim());' +
    'if(d===fs.realpathSync(process.env.REPO_GIT)){console.log("git ajeno: "+d);process.exit(1)}\n';
  const lab = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), 'scripts/tests/suites-listed.test.js': MIRA } });
  escribir(lab.repo, 'README.md', 'un cambio sin commitear\n');   // obliga a la copia
  const gitDir = path.join(lab.repo, '.git');
  const r = correr(lab, { env: { GIT_DIR: gitDir, REPO_GIT: gitDir } });
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.err, /copia temporal/);
});

test('T12 PrePushRules_RulesMissing_ForeignPushGoes — sin el guion de reglas en el arnés, un empuje ajeno al arnés sale', (t) => {
  const lab = laboratorio(t, { marca: false });
  // un arnés a medio actualizar: el freno (que deja salir) sin las reglas al lado
  const arnes = path.join(lab.T, 'arnes');
  escribir(arnes, 'scripts/hooks/public-push-guard.js', '');
  const r = empujar(lab, { TYCON_GUIDES_DIR: arnes });
  assert.strictEqual(r.code, 0, r.err);
  const lab2 = laboratorio(t);
  escribir(path.join(lab2.T, 'arnes'), 'scripts/hooks/public-push-guard.js', '');
  const r2 = empujar(lab2, { TYCON_GUIDES_DIR: path.join(lab2.T, 'arnes') });
  assert.notStrictEqual(r2.code, 0, 'un empuje del arnés salió sin las reglas');
  assert.match(r2.err, /no encontré las reglas del repo/);
});

test('T13 PrePushRules_HarnessEnv_NotInherited — las suites no heredan las variables del arnés (TYCON_SKILLS_DIR)', (t) => {
  const MIRA = 'if(Object.keys(process.env).some((k)=>/^TYCON_/.test(k))){console.log("heredó "+Object.keys(process.env).filter((k)=>/^TYCON_/.test(k)));process.exit(1)}\n';
  const lab = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), 'scripts/tests/suites-coverage.test.js': MIRA } });
  const r = correr(lab, { env: { TYCON_SKILLS_DIR: path.join(lab.T, 'otra-carpeta') } });
  assert.strictEqual(r.code, 0, r.err);
});

test('T14 PrePushRules_AssumeUnchanged_MeasuresCommit — un archivo marcado assume-unchanged no esconde el rojo del commit', (t) => {
  const lab = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), 'scripts/tests/node-floor.test.js': ROJA } });
  escribir(lab.repo, 'scripts/tests/node-floor.test.js', VERDE);
  git(lab.repo, ['update-index', '--assume-unchanged', 'scripts/tests/node-floor.test.js']);
  assert.strictEqual(git(lab.repo, ['status', '--porcelain']), '', 'el laboratorio no esconde el cambio');
  const r = correr(lab);
  assert.notStrictEqual(r.code, 0, 'midió el disco y no el commit');
  assert.match(r.err, /scripts\/tests\/node-floor\.test\.js/);
});

test('T15 PrePushRules_SameTree_MeasuredOnce — una marca y su rama sobre el mismo commit se miden una vez', (t) => {
  const lab = laboratorio(t);
  git(lab.repo, ['tag', '-a', '-m', 'una marca', 'v1']);
  const marca = git(lab.repo, ['rev-parse', 'v1']);
  const entrada = `refs/heads/main ${lab.head()} refs/heads/main ${CEROS}\nrefs/tags/v1 ${marca} refs/tags/v1 ${CEROS}\n`;
  const r = correr(lab, { input: entrada });
  assert.strictEqual(r.code, 0, r.err);
  assert.strictEqual((r.err.split(TODAS_VERDES).length - 1), 1, r.err);
});

test('T16 PrePushRules_InputUnreadable_HarnessStops — sin poder leer qué se empuja, un árbol del arnés frena', (t) => {
  const lab = laboratorio(t);
  const r = spawnSync(process.execPath, [GUION, 'origin', lab.remoto, '--input-unreadable'], {
    cwd: lab.repo, input: '', encoding: 'utf8', env: envGit({ HOME: lab.casa, TMPDIR: lab.tmp }),
  });
  assert.notStrictEqual(r.status, 0, 'salió sin saber qué se empujaba');
  assert.match(r.stderr, /no pude leer qué se empuja/);
});

test('T9 PrePushRules_OverCap_Stops — pasado el tope, frena y nombra la suite que quedó corriendo', (t) => {
  const lab = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), 'scripts/tests/suites-coverage.test.js': CUELGA } });
  const r = correr(lab, { env: { TYCON_PRE_PUSH_RULES_CAP_MS: '1500' } });
  assert.notStrictEqual(r.code, 0, 'una suite colgada no frenó el empuje');
  assert.match(r.err, /tope/);
  assert.match(r.err, /scripts\/tests\/suites-coverage\.test\.js/);
  assert.ok(r.ms < 20000, `el tope no cortó: tardó ${r.ms} ms`);
});

// ── Las pruebas de lo tocado: con las cuatro en verde, el comando del commit que viaja corre con su tope y
// sólo informa. El comando de juguete anota sus argumentos en la casa del laboratorio y sale con lo que se le pida.
const comandoDeJuguete = (salida) => `const fs = require('fs'); const path = require('path');
fs.writeFileSync(path.join(process.env.HOME, 'test-changed-args.json'), JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }));
${salida === 'cuelga' ? 'setInterval(() => {}, 1000);' : `console.error('salida del comando de juguete'); process.exitCode = ${salida};`}
`;
const conComando = (salida) => ({ suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), 'scripts/tools/test-changed.js': comandoDeJuguete(salida) } });

test('T17 PrePush_PruebasDeLoTocado_SoloRapidasConTope @story-10.3 @ac-16 — T16 de la 10.3: después de las cuatro, el comando con --pre-push y su tope', (t) => {
  // una regla que tarda 5 s: si los dos topes fueran uno, con la máquina holgada al comando le llegarían 85 s o menos
  const conLenta = conComando(0);
  conLenta.suites[SUITES[0]] = `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);\n${VERDE}`;
  const lab = laboratorio(t, conLenta);
  const r = correr(lab);
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(r.err.includes(TODAS_VERDES), r.err);
  const { argv, cwd } = JSON.parse(fs.readFileSync(path.join(lab.casa, 'test-changed-args.json'), 'utf8'));
  assert.ok(argv.includes('--pre-push'), argv.join(' '));
  const presupuesto = Number(argv[argv.indexOf('--budget') + 1]);
  // un tope propio de 90 s, aparte del de las reglas: arranca entero cuando ellas terminan
  assert.ok(presupuesto >= 87 && presupuesto <= 90, `presupuesto ${presupuesto}`);
  // la copia ya se borró: se compara el nombre de su carpeta (cwd sale con el enlace del TMPDIR resuelto y --repo no)
  const repoDir = argv[argv.indexOf('--repo') + 1];
  assert.match(path.basename(repoDir), /^tycon-reglas-/, repoDir);
  assert.strictEqual(path.basename(repoDir), path.basename(cwd), 'no corrió sobre la copia del commit que viaja');
  // colgado: el tope lo corta, el empuje sale y lo dice (la variable de las pruebas baja también este tope)
  // the same cap bounds the four toy rules first, and on Windows they alone take more than 3 s: it comes from what the
  // first run took on this machine (twice that, 3 s at least)
  const cap = Math.max(3000, 2 * r.ms);
  const colgado = laboratorio(t, conComando('cuelga'));
  const c = correr(colgado, { env: { TYCON_PRE_PUSH_RULES_CAP_MS: String(cap) } });
  assert.strictEqual(c.code, 0, c.err);
  assert.match(c.err, /pruebas de lo tocado: pasaron su tope/);
  // the cap bounds the rules and then the touched tests: 20 s as before, or twice the cap plus a margin if it grew
  const limit = Math.max(20000, 2 * cap + 10000);
  assert.ok(c.ms < limit, `el tope no cortó: tardó ${c.ms} ms (primera corrida ${r.ms} ms, tope ${cap} ms, límite ${limit} ms)`);
});

test('T18 PrePush_PruebasDeLoTocado_InformaYDejaSalir @story-10.3 @ac-17 — T17 de la 10.3: un rojo o un no medido no frenan, se dicen', (t) => {
  const rojo = correr(laboratorio(t, conComando(1)));
  assert.strictEqual(rojo.code, 0, rojo.err);
  assert.match(rojo.err, /salida del comando de juguete/, 'la salida del comando no llegó a quien empuja');
  assert.match(rojo.err, /ROJO arriba\. Este empuje lo habría frenado/);
  const sinMedir = correr(laboratorio(t, conComando(77)));
  assert.strictEqual(sinMedir.code, 0, sinMedir.err);
  assert.match(sinMedir.err, /pruebas de lo tocado: no medidas/);
  // un commit sin el comando: las cuatro reglas como siempre, sin una palabra de más
  const sin = correr(laboratorio(t));
  assert.strictEqual(sin.code, 0, sin.err);
  assert.doesNotMatch(sin.err, /pruebas de lo tocado/);
});

test('T19 PrePush_PruebasDeLoTocado_SombraOficial @story-10.3 @ac-26 — T26 de la 10.3: un rojo queda anotado en la sombra y el empuje sale', (t) => {
  const lab = laboratorio(t, conComando(1));
  const r = correr(lab);
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.err, /en sombra/);
  const { stateDir } = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const frenos = path.join(stateDir(lab.casa), 'frenos.jsonl');
  const lineas = fs.readFileSync(frenos, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.ok(lineas.some((l) => l.freno === 'pre-push-repo-rules' && l.regla === 'pruebas-de-lo-tocado' && l.veredicto === 'sombra'),
    `no quedó la línea de la sombra: ${JSON.stringify(lineas)}`);
  const shadow = require(path.join(RAIZ, 'scripts', 'lib', 'shadow-mode.js'));
  // la entrada real: su `from` no puede ser posterior a hoy, o la ficha no contaría lo que se anota desde el merge
  const entrada = shadow.IN_CODE.find((e) => e.guard === 'pre-push-repo-rules');
  assert.ok(entrada, 'la regla no está declarada en sombra en el código');
  const ficha = shadow.report({ home: lab.casa, inCode: [entrada] }).find((f) => f.guard === 'pre-push-repo-rules');
  assert.ok(ficha, 'la regla no está en el informe de la sombra');
  assert.strictEqual(ficha.times, 1);
  // un verde no anota nada
  const verde = laboratorio(t, conComando(0));
  assert.strictEqual(correr(verde).code, 0);
  assert.ok(!fs.existsSync(path.join(stateDir(verde.casa), 'frenos.jsonl')) || !fs.readFileSync(path.join(stateDir(verde.casa), 'frenos.jsonl'), 'utf8').includes('pruebas-de-lo-tocado'));
});

// 🔴 Falla con: git le antepone su carpeta interna (GIT_EXEC_PATH) al PATH del gancho, y las suites la heredaban primera.
// El corredor portable enlazaba el `git` de ahí, que no encuentra sus plantillas: los repos de prueba nacían sin
// `.git/hooks`, y commit-checks-first salía roja sólo dentro de un empuje.
test('T20 PrePushRules_GitExecPath_LastInPath — las reglas y las pruebas de lo tocado reciben la carpeta interna de git al final del PATH', (t) => {
  const interna = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim();
  assert.ok(interna, 'git --exec-path no contestó');
  // el PATH no empieza con la carpeta interna: un git de otra carpeta se encuentra antes
  const ULTIMA = 'const path=require("path");const fs=require("fs");const d=path.resolve(process.env.EXEC_DIR);' +
    'const p=String(process.env.PATH).split(path.delimiter).filter(Boolean);const primera=p.length>1&&path.resolve(p[0])===d;';
  const regla = `${ULTIMA}if(primera){console.log("PATH empieza con "+d);process.exit(1)}\n`;
  const comando = `${ULTIMA}fs.writeFileSync(path.join(process.env.HOME,"path-del-comando.json"),JSON.stringify({primera}));\n`;
  const lab = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), 'scripts/tests/node-floor.test.js': regla, 'scripts/tools/test-changed.js': comando } });
  // el PATH de quien corre la prueba sin la carpeta interna (bajo `git rebase -x` ya la trae), y git la antepone una vez
  const propio = String(process.env.PATH).split(path.delimiter).filter((x) => x && path.resolve(x) !== path.resolve(interna));
  const r = correr(lab, { env: { GIT_EXEC_PATH: interna, EXEC_DIR: interna, PATH: [interna, ...propio].join(path.delimiter) } });
  assert.strictEqual(r.code, 0, r.err);
  const { primera } = JSON.parse(fs.readFileSync(path.join(lab.casa, 'path-del-comando.json'), 'utf8'));
  assert.strictEqual(primera, false, 'las pruebas de lo tocado recibieron el PATH con la carpeta interna primera');
  // al final y no afuera: si es el único git, sigue estando; sin GIT_EXEC_PATH no se toca nada
  const { entornoDeLaCopia } = require(GUION);
  const fuera = entornoDeLaCopia({ GIT_EXEC_PATH: '/x/git-core/', PATH: ['/x/git-core', '/usr/bin', '/bin'].join(path.delimiter), TYCON_A: '1' });
  assert.strictEqual(fuera.PATH, ['/usr/bin', '/bin', '/x/git-core'].join(path.delimiter));
  assert.ok(!('GIT_EXEC_PATH' in fuera) && !('TYCON_A' in fuera));
  assert.strictEqual(entornoDeLaCopia({ PATH: '/x/git-core' }).PATH, '/x/git-core');
  assert.strictEqual(entornoDeLaCopia({ GIT_EXEC_PATH: '/x/git-core', PATH: '/x/git-core' }).PATH, '/x/git-core');
  // sólo se mueve la primera, la que antepuso git: un git compilado con su carpeta interna en /usr/bin deja el PATH en el
  // mismo orden que fuera del empuje
  const D = path.delimiter;
  assert.strictEqual(entornoDeLaCopia({ GIT_EXEC_PATH: '/usr/bin', PATH: ['/usr/bin', '/usr/bin', '/usr/local/bin'].join(D) }).PATH, ['/usr/bin', '/usr/local/bin', '/usr/bin'].join(D));
  assert.strictEqual(entornoDeLaCopia({ GIT_EXEC_PATH: '/x/git-core', PATH: ['/bin', '/x/git-core'].join(D) }).PATH, ['/bin', '/x/git-core'].join(D));
  // Windows: la variable Path, otra mayúscula, comillas y la barra final cuentan como la misma carpeta
  const { gitCoreLast } = require(path.join(RAIZ, 'scripts', 'lib', 'clean-git-env.js'));
  const win = gitCoreLast({ GIT_EXEC_PATH: 'C:\\Git\\mingw64\\libexec\\git-core', Path: '"c:\\git\\mingw64\\libexec\\git-core\\";C:\\Windows' }, { platform: 'win32' });
  assert.strictEqual(win.Path, 'C:\\Windows;"c:\\git\\mingw64\\libexec\\git-core\\"');
});

// el T6b de juguete: el caso de la imagen sale verde o rojo; el otro caso, siempre rojo, no tiene que correr
const imagenDelSitio = (falta) => "const test = require('node:test'); const assert = require('node:assert');\n" +
  `test('T6b Imagen_TodoLoQueCargaElSitioEstaAdentro', () => { assert.deepStrictEqual(${JSON.stringify(falta)}, [], 'el sitio carga estos archivos y el Dockerfile no los copia: ' + ${JSON.stringify(falta.join(', '))}); });\n` +
  "test('T7 OtroCaso_QueNoCorreAlEmpujar', () => { assert.fail('corrió un caso de site-server.test.js que no es T6b'); });\n";

test('T21 PrePushRules_SiteImage_OnlyT6b_NamesMissingFile — la imagen del sitio: corre sólo T6b, y en rojo nombra el archivo y frena (T-958)', (t) => {
  const verde = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), 'scripts/tests/site-server.test.js': imagenDelSitio([]) } });
  const v = correr(verde);
  assert.strictEqual(v.code, 0, `corrió otro caso además de T6b: ${v.err}`);
  assert.ok(v.err.includes(TODAS_VERDES), v.err);
  const lab = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), 'scripts/tests/site-server.test.js': imagenDelSitio(['scripts/nightly/nuevo/lector.js']) } });
  const r = empujar(lab);
  assert.notStrictEqual(r.code, 0, 'el empuje salió con la imagen del sitio sin un archivo que carga');
  const motivo = r.err.slice(r.err.indexOf('site-server.test.js'));
  assert.match(motivo.split('Sus últimas líneas')[0], /el Dockerfile no los copia: scripts\/nightly\/nuevo\/lector\.js/, 'el archivo que falta no va primero en el motivo');
  assert.match(r.err, /node --test "--test-name-pattern=\^T6b " scripts\/tests\/site-server\.test\.js/, 'no trae el comando para correr el caso solo');
  assert.throws(() => git(lab.remoto, ['rev-parse', '--verify', 'main']), 'el commit llegó al remoto igual');
  // un commit cuya suite no trae T6b (anterior al caso, o renombrado): no lo corre, lo dice y deja salir
  const renombrado = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), 'scripts/tests/site-server.test.js': imagenDelSitio([]).replace('T6b Imagen', 'T6c Imagen') } });
  const n = correr(renombrado);
  assert.strictEqual(n.code, 0, n.err);
  assert.match(n.err, /site-server\.test\.js: este commit no trae el caso «T6b»[^\n]*, lo salteo/);
});

// el T39a de juguete: el texto del sitio sin nombres de una nube, verde o rojo; la imagen siempre verde, y el arranque
// (T39b), siempre rojo, no tiene que correr
const sitioSinNube = (malos) => imagenDelSitio([]) +
  `test('T39a Nucleo_SinNube_Texto', () => { assert.deepStrictEqual(${JSON.stringify(malos)}, []); });\n` +
  "test('T39b Nucleo_SinNube_ArrancaSinVariablesDeNube', () => { assert.fail('corrió el arranque al empujar'); });\n";

test('T25 PrePushRules_SiteCloudText_RunsBeforePush_RedStops — el texto del sitio sin nube (T39a) corre al empujar y un rojo frena (T-1034)', (t) => {
  // #2512: un comentario que nombraba la nube en scripts/site/ salió rojo recién en la cola; el selector no elige la
  // suite porque no nombra el archivo tocado
  const verde = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), 'scripts/tests/site-server.test.js': sitioSinNube([]) } });
  const v = correr(verde);
  assert.strictEqual(v.code, 0, v.err);
  assert.ok(v.err.includes(TODAS_VERDES), v.err);
  const lab = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), 'scripts/tests/site-server.test.js': sitioSinNube(['shared-board.js: azure']) } });
  const r = empujar(lab);
  assert.notStrictEqual(r.code, 0, `el empuje salió con un nombre de una nube en el texto del sitio\n${r.err}`);
  assert.ok(r.err.includes('la regla scripts/tests/site-server.test.js salió en rojo'), r.err);
  assert.throws(() => git(lab.remoto, ['rev-parse', '--verify', 'main']), 'el commit llegó al remoto igual');
  // un commit con el T39 de antes (texto y arranque juntos, salteado donde no hay git http-backend): no lo corre, lo
  // dice y deja salir; correrlo levantaría el sitio al empujar, y salteado no se vería pasar
  const viejo = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), 'scripts/tests/site-server.test.js': `${imagenDelSitio([])}test('T39 Nucleo_SinNube', { skip: 'sin git http-backend' }, () => { assert.fail('corrió el T39 de antes'); });\n` } });
  const o = correr(viejo);
  assert.strictEqual(o.code, 0, o.err);
  assert.match(o.err, /site-server\.test\.js: este commit no trae el caso «T39a», lo salteo/);
});

// los casos de juguete de una suite de la que corren sólo algunos: cada uno pasa salvo los de `rojos`; el otro caso,
// siempre rojo, no tiene que correr. Los nombres van entre comillas simples tal cual: sólo letras, cifras, puntos,
// guiones, arrobas y espacios
const casosDeJuguete = (casos, { rojos = [] } = {}) => "const test = require('node:test'); const assert = require('node:assert');\n" +
  casos.map((c) => {
    assert.match(c, /^[A-Za-z0-9_. @-]+$/, `un nombre de caso que no se puede escribir tal cual: ${c}`);
    return `test('${c}Juguete', () => { assert.ok(${rojos.includes(c) ? 'false' : 'true'}, 'el contrato de ${c.trim()} no se cumple'); });\n`;
  }).join('') +
  "test('Z9 OtroCaso_QueNoCorreAlEmpujar', () => { assert.fail('corrió un caso que no es una regla'); });\n";

test('T22 PrePushRules_ContractCases_OnlyTheirCases_RedStops — los contratos de suites largas: corren sólo sus casos, un rojo frena y un caso renombrado no es verde', (t) => {
  // cada suite con casos corre sólo esos (el «otro caso» de juguete fallaría)
  const verde = laboratorio(t);
  const v = correr(verde);
  assert.strictEqual(v.code, 0, v.err);
  assert.ok(v.err.includes(TODAS_VERDES), v.err);
  for (const suite of ['skills/tycon-pipeline/scripts/tests/split-contract.test.js', 'scripts/tests/first-story.test.js', 'scripts/tests/tycon-home.test.js', 'scripts/tests/env-switches.test.js']) {
    assert.ok(CASES[suite] && CASES[suite].length, `${suite} no declara sus casos`);
  }
  // un rojo en el segundo caso de una suite con tres frena el empuje y nombra la regla
  const env = 'scripts/tests/env-switches.test.js';
  const rojo = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), [env]: casosDeJuguete(CASES[env], { rojos: [CASES[env][1]] }) } });
  const r = empujar(rojo);
  assert.notStrictEqual(r.code, 0, 'el empuje salió con un contrato en rojo');
  assert.match(r.err, /la regla scripts\/tests\/env-switches\.test\.js salió en rojo/);
  assert.match(r.err, /Para correrla sola, en la raíz del repo: node --test "--test-name-pattern=\^\(\?:T28 \|/);
  assert.throws(() => git(rojo.remoto, ['rev-parse', '--verify', 'main']), 'el commit llegó al remoto igual');
  // un commit anterior a uno de los tres: corren los otros dos, el que falta se dice y el empuje sale
  const viejo = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), [env]: casosDeJuguete(CASES[env].slice(0, 2)) } });
  const o = correr(viejo);
  assert.strictEqual(o.code, 0, o.err);
  assert.ok(o.err.includes(`este commit no trae el caso «${CASES[env][2].trim()}», lo salteo`), o.err);
  assert.ok(o.err.includes(TODAS_VERDES), o.err);
  // el archivo nombra el caso pero no es una prueba: el filtro no lo encuentra y node sale 0; eso no es verde, y se nombra
  const sinUno = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), [env]: `${casosDeJuguete(CASES[env]).replace(CASES[env][2], 'Renombrado ')}const nombre = '${CASES[env][2]}';\n` } });
  const n = correr(sinUno);
  assert.notStrictEqual(n.code, 0, `salió verde sin correr un caso: ${n.err}`);
  assert.ok(n.err.includes(`sin correr su caso «${CASES[env][2].trim()}»`), n.err);
  // con la salida en colores, el caso que pasó se ve igual
  const color = correr(laboratorio(t), { env: { FORCE_COLOR: '1' } });
  assert.strictEqual(color.code, 0, color.err);
  // cada caso de la lista existe con ese nombre en la suite real: renombrarlo apagaría la regla en silencio
  for (const [suite, casos] of Object.entries(CASES)) {
    assert.deepStrictEqual(casesInFile(suite, fs.readFileSync(path.join(RAIZ, suite), 'utf8')), casos, `${suite} ya no nombra alguno de sus casos de la regla`);
  }
  // un nombre con un punto se toma literal: la prueba «8x54 T20» no pasa por «8.54 T20», que el archivo nombra aparte
  const fs20 = 'scripts/tests/first-story.test.js';
  const parecido = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), [fs20]: `${casosDeJuguete(CASES[fs20]).replace(CASES[fs20][0], CASES[fs20][0].replace('.', 'x'))}const nombre = '${CASES[fs20][0]}';\n` } });
  const p = correr(parecido);
  assert.notStrictEqual(p.code, 0, `tomó un caso parecido por el de la regla: ${p.err}`);
});

// los controles rápidos de todo el árbol (T-1007): sus rojos salían recién en la CI (#2704, #2711)
const TODO_EL_ARBOL = ['scripts/tests/harness-place.test.js', 'scripts/tests/git-language.test.js', 'scripts/tests/test-house.test.js', 'scripts/tests/no-hardcoded-paths.test.js'];

// las reglas que más rojos daban en la CI y recorren archivos o el diff, sin armar procesos (unos 9 s entre las siete),
// y el censo de las comparaciones de rutas de los frenos
const DE_LA_CI = ['scripts/tests/nightly-sources.test.js', 'scripts/tests/hidden-window.test.js', 'scripts/tests/human-words.test.js', 'scripts/tests/repo-papers.test.js', 'skills/tycon-pipeline/scripts/tests/steps-scheme.test.js', 'scripts/tests/home-command.test.js', 'scripts/tests/platform-texts.test.js', 'scripts/tests/brakes-path-shape.test.js',
  // las ocho que cuentan en todo el árbol y ninguna prueba de lo tocado elegía (T-2397)
  'scripts/tests/quality-on-touch.test.js', 'scripts/tests/growth-census.test.js', 'scripts/tests/slow-suites-goal.test.js', 'scripts/tests/team-log-citations.test.js',
  'scripts/tests/pieces-cards.test.js', 'scripts/tests/script-output.test.js', 'scripts/tests/escape-expiry.test.js', 'skills/tycon-pipeline/scripts/tests/topics.test.js'];

// la copia propia del freno de producción (T-1023): un cambio a una compartida la dejaba vieja y lo veía recién la CI
const GUARD_LIBS = 'scripts/production/guard-libs-check.js';
// el control de CODEOWNERS (T-1333), por la entrada de node de run-base-controls.sh y con sus argumentos detrás
const CODE_OWNERS = 'scripts/ci/run-base-controls-window.js';

/** El repo de juguete del arnés, en una casa de prueba (scripts/lib/lab-home.js): HOME, repos y git sin la máquina. */
function laboratorioEnCasa(t, suites) {
  const cp = casaDePrueba('pre-push-repo-rules');
  t.after(cp.limpiar);
  const repo = path.join(cp.repos, 'repo');
  const tmp = path.join(cp.dir, 'tmp');
  fs.mkdirSync(repo); fs.mkdirSync(tmp);
  const env = { ...cp.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp, GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
  delete env.NODE_TEST_CONTEXT;
  const g = (args) => {
    const r = spawnSync('git', args, { cwd: repo, env, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  g(['init', '-q', '-b', 'main']);
  escribir(repo, 'scripts/install-tycon-hooks.sh', '#!/bin/sh\n');
  for (const [ruta, contenido] of Object.entries(suites)) escribir(repo, ruta, contenido);
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'base']);
  const sha = g(['rev-parse', 'HEAD']);
  const r = spawnSync(process.execPath, [GUION, 'origin', path.join(cp.dir, 'remoto.git')], {
    cwd: repo, input: `refs/heads/main ${sha} refs/heads/main ${CEROS}\n`, encoding: 'utf8', env, windowsHide: true,
  });
  return { code: r.status, err: `${r.stderr || ''}${r.stdout || ''}` };
}

test('T23 PrePushRules_WholeTreeChecks_RunBeforePush_RedStops — los controles rápidos de todo el árbol corren al empujar y un rojo frena (T-1007)', (t) => {
  const { SUITES: DEL_GANCHO } = require(GUION);
  for (const suite of TODO_EL_ARBOL) {
    assert.ok(DEL_GANCHO.includes(suite) && CASES[suite] && CASES[suite].length, `${suite} no está entre los casos del empuje`);
    // sólo esa suite viaja, con su último caso en rojo: el empuje frena y nombra la regla (el otro caso de juguete,
    // siempre rojo, no corre)
    const rojo = laboratorioEnCasa(t, { [suite]: casosDeJuguete(CASES[suite], { rojos: [CASES[suite][CASES[suite].length - 1]] }) });
    assert.notStrictEqual(rojo.code, 0, `${suite}: el empuje salió con un control de todo el árbol en rojo\n${rojo.err}`);
    assert.ok(rojo.err.includes(`la regla ${suite} salió en rojo`), rojo.err);
  }
  // todas las del gancho verdes: el empuje sale y las cuenta a todas
  const todas = [...SUITES, ...TODO_EL_ARBOL, ...DE_LA_CI, GUARD_LIBS, CODE_OWNERS];
  assert.deepStrictEqual([...todas].sort(), [...DEL_GANCHO].sort(), 'las suites de esta prueba ya no son las del gancho');
  // con el guion que trae `code-owners`: sin él, esa regla se saltea (T27)
  const verde = laboratorioEnCasa(t, { ...Object.fromEntries(todas.map((s) => [s, CASES[s] ? casosDeJuguete(CASES[s]) : VERDE])),
    'scripts/ci/run-base-controls.sh': "else if (cmd === 'code-owners') cmdCodeowners();\n" });
  assert.strictEqual(verde.code, 0, verde.err);
  assert.ok(verde.err.includes(`${todas.length} de ${todas.length} en verde`), verde.err);
});


/** El freno de juguete con su copia propia de una biblioteca que usa; `compartida`: cómo quedó la del arnés. */
function frenoConCopia(compartida) {
  const copia = 'function usada() { return 1; }\nmodule.exports = { usada };\n';
  const blob = require('crypto').createHash('sha1').update(`blob ${Buffer.byteLength(copia)}\0`).update(copia).digest('hex');
  return {
    [GUARD_LIBS]: fs.readFileSync(path.join(RAIZ, GUARD_LIBS), 'utf8'),
    'scripts/production/guard-libs/lib/compartida.js': copia,
    'scripts/production/guard-libs/sources.json': `${JSON.stringify({ files: [{ copy: 'lib/compartida.js', source: 'scripts/lib/compartida.js', reviewed: blob }] })}\n`,
    'scripts/lib/compartida.js': compartida,
    // lo que corre del freno además de la copia: guard-libs-check.js busca ahí qué usa
    'scripts/hooks/prod-access-guard.js': "const lib = require('../lib/compartida.js');\nlib.usada();\n",
    'scripts/production/production-index.js': '\n',
    'scripts/production/tycon-prod-sql': '\n',
  };
}

test('T24 PrePushRules_GuardLibsStale_Stops — la copia del freno de producción vieja frena el empuje con su arreglo; al día, sale (T-1023)', (t) => {
  const { SUITES: DEL_GANCHO } = require(GUION);
  assert.ok(DEL_GANCHO.includes(GUARD_LIBS), 'guard-libs-check.js no está entre las reglas del empuje');
  // la compartida cambió en lo que el freno usa y nadie lo decidió: lo que veía T34b de install-guard.test.sh en la CI
  const vieja = laboratorioEnCasa(t, frenoConCopia('function usada() { return 2; }\nmodule.exports = { usada };\n'));
  assert.notStrictEqual(vieja.code, 0, `el empuje salió con la copia del freno vieja\n${vieja.err}`);
  assert.ok(vieja.err.includes(`la regla ${GUARD_LIBS} salió en rojo`), vieja.err);
  assert.match(vieja.err, /lib\/compartida\.js: scripts\/lib\/compartida\.js cambió en lo que el freno usa/, 'no dice qué copia quedó vieja');
  assert.match(vieja.err, /guard-libs-check\.js refresh lib\/compartida\.js/, 'no dice cómo arreglarlo');
  // la compartida igual a la copia: el empuje sale
  const alDia = laboratorioEnCasa(t, frenoConCopia('function usada() { return 1; }\nmodule.exports = { usada };\n'));
  assert.strictEqual(alDia.code, 0, alDia.err);
  assert.ok(alDia.err.includes('1 de 1 en verde'), alDia.err);
});

// 🔴 Falla con: el control de CODEOWNERS fuera de la lista del empuje, corrido sin sus argumentos (sin `--check`
//    sólo escribe el archivo y sale 0: un CODEOWNERS viejo pasaba), o corrido en un commit cuyo guion no trae
//    `code-owners` (sale con el uso y frena un empuje sano). El de verdad corre en las reglas del repo real.
test('T27 PrePushRules_CodeOwnersStale_Stops — un CODEOWNERS que no cuadra con los controles frena el empuje y dice cómo correrlo (T-1333)', (t) => {
  const { SUITES: DEL_GANCHO, ARGS } = require(GUION);
  assert.ok(DEL_GANCHO.includes(CODE_OWNERS), 'el control de CODEOWNERS no está entre las reglas del empuje');
  assert.deepStrictEqual(ARGS[CODE_OWNERS], ['code-owners', '--root', '.', '--check', '.github/CODEOWNERS']);
  // de juguete: sale 1 como el de verdad con un CODEOWNERS viejo, salvo que lo llamen sin los argumentos del gancho
  const juguete = (cuadra) => `const a = process.argv.slice(2).join(' ');\n` +
    `if (a !== 'code-owners --root . --check .github/CODEOWNERS') { console.log('sin argumentos: ' + a); process.exit(0); }\n` +
    (cuadra ? `console.log('✅ cuadra');\n` : `console.log('❌ base-controls: .github/CODEOWNERS no cuadra con los controles');\nprocess.exit(1);\n`);
  // el guion que trae `code-owners`: sin él (un commit sin main al día) la regla no corre
  const guion = { 'scripts/ci/run-base-controls.sh': "else if (cmd === 'code-owners') cmdCodeowners();\n" };
  const sinGuion = laboratorioEnCasa(t, { [CODE_OWNERS]: juguete(false) });
  assert.strictEqual(sinGuion.code, 0, `sin code-owners en el commit, la regla frenó\n${sinGuion.err}`);
  assert.ok(sinGuion.err.includes(`${CODE_OWNERS}: este commit no trae lo que la regla usa`), sinGuion.err);
  const viejo = laboratorioEnCasa(t, { ...guion, [CODE_OWNERS]: juguete(false) });
  assert.notStrictEqual(viejo.code, 0, `el empuje salió con el CODEOWNERS viejo\n${viejo.err}`);
  assert.ok(viejo.err.includes(`la regla ${CODE_OWNERS} salió en rojo`), viejo.err);
  assert.ok(viejo.err.includes('.github/CODEOWNERS no cuadra con los controles'), viejo.err);
  assert.ok(viejo.err.includes(`node ${CODE_OWNERS} code-owners --root . --check .github/CODEOWNERS`), 'no dice cómo correrla sola');
  const alDia = laboratorioEnCasa(t, { ...guion, [CODE_OWNERS]: juguete(true) });
  assert.strictEqual(alDia.code, 0, alDia.err);
  assert.ok(alDia.err.includes('1 de 1 en verde'), alDia.err);
});

// 🔴 Falla con: un tope base de 60 s, que frena reglas sanas con la carga en un proceso por núcleo; un tope fijo, que
//    las frena con la máquina cargada (carga 54); o uno que crece sin techo y deja colgado el empuje.
test('T26 PrePushRules_CapGrowsWithLoad — el tope crece con la carga por núcleo, hasta 4 veces, y la variable lo fija (T-1328)', () => {
  const { capFor, topeDicho, BASE_CAP_MS, MAX_LOAD_FACTOR } = require(GUION);
  assert.strictEqual(BASE_CAP_MS, 90000);
  const holgada = capFor({ env: {}, carga: 3, nucleos: 10 });
  assert.strictEqual(holgada.ms, 90000, 'con la máquina holgada, 90 s');
  assert.strictEqual(topeDicho(holgada), '90 s', 'sin crecer, no nombra la carga');
  assert.strictEqual(capFor({ env: {}, carga: 10, nucleos: 10 }).ms, 90000, 'una carga igual a los núcleos no lo cambia');
  const cargada = capFor({ env: {}, carga: 25, nucleos: 10 });
  assert.strictEqual(cargada.ms, 225000, 'carga 2,5 por núcleo: 2,5 veces');
  assert.strictEqual(topeDicho(cargada), '225 s (carga 25 con 10 núcleos)');
  assert.strictEqual(capFor({ env: {}, carga: 54, nucleos: 10 }).ms, BASE_CAP_MS * MAX_LOAD_FACTOR, 'con techo: algo colgado no espera para siempre');
  assert.strictEqual(capFor({ env: {}, carga: NaN, nucleos: 10 }).ms, 90000, 'sin carga medida, el tope de siempre');
  assert.strictEqual(capFor({ env: {}, carga: 30, nucleos: 0 }).ms, 90000, 'sin núcleos medidos, el tope de siempre');
  assert.strictEqual(capFor({ env: { TYCON_PRE_PUSH_RULES_CAP_MS: '1500' }, carga: 54, nucleos: 10 }).ms, 1500, 'la variable de las pruebas lo fija tal cual');
});

// 🔴 Falla con: una de las reglas que más rojos daban en la CI fuera de la lista del empuje (su rojo vuelve a salir recién
//    en el pedido), o corrida entera cuando la regla es sólo su caso (tarda más y frena por casos que no son la regla).
test('T28 PrePushRules_CiRedsRunBeforePush_RedStops — las reglas de la CI que más rojos daban corren al empujar y un rojo frena', (t) => {
  const { SUITES: DEL_GANCHO } = require(GUION);
  for (const suite of DE_LA_CI) {
    assert.ok(DEL_GANCHO.includes(suite), `${suite} no está entre las reglas del empuje`);
    const caso = CASES[suite] ? casosDeJuguete(CASES[suite], { rojos: [CASES[suite][CASES[suite].length - 1]] }) : ROJA;
    const rojo = laboratorioEnCasa(t, { [suite]: caso });
    assert.notStrictEqual(rojo.code, 0, `${suite}: el empuje salió con la regla en rojo\n${rojo.err}`);
    assert.ok(rojo.err.includes(`la regla ${suite} salió en rojo`), rojo.err);
  }
  // sólo su caso: los demás casos de la suite no son la regla
  for (const suite of DE_LA_CI.filter((s) => !/\/(repo-papers|pieces-cards)\.test\.js$/.test(s))) assert.ok(CASES[suite] && CASES[suite].length, `${suite} corre entera`);
});

// 🔴 Falla con: un clon recortado, que no tiene el commit viejo contra el que compara T19 de slow-suites-goal, sin poder
//    empujar; o un caso salteado por cualquier otro motivo que pasa por verde.
test('T29 PrePushRules_ShallowClone_SaysUnmeasured — sin el commit de antes lo dice y no frena; otro salteo sigue frenando (T-2397)', (t) => {
  const suite = 'scripts/tests/slow-suites-goal.test.js';
  const salteado = (motivo) => `require('node:test')('${CASES[suite][0]}Juguete', (t) => t.skip('${motivo}'));\n`;
  const recortado = laboratorioEnCasa(t, { [suite]: salteado('NO MEDIDO: clon recortado, sin el commit de antes (abc). No es un verde.') });
  assert.strictEqual(recortado.code, 0, recortado.err);
  assert.ok(recortado.err.includes(`${suite}: no se midió`) && recortado.err.includes('0 de 0 en verde'), recortado.err);
  const otro = laboratorioEnCasa(t, { [suite]: salteado('hoy no') });
  assert.notStrictEqual(otro.code, 0, `un caso salteado pasó por verde\n${otro.err}`);
  assert.ok(otro.err.includes(`sin correr su caso «${CASES[suite][0].trim()}»`), otro.err);
});

// 🔴 Falla con: un empuje cortado por una señal (un `timeout` delante, un Ctrl-C) que dice que la regla salió en rojo: al
//    recibirla, `node --test` cancela la prueba que corría y sale 1, igual que con un rojo (T-2731). O con un corte que
//    deja salir el empuje, o con un rojo de verdad que se lee como un corte.
test('T31 PrePushRules_CutBySignal_SaysCutNotRed — un corte con una prueba corriendo frena y dice que se cortó, no que salió en rojo', { skip: process.platform === 'win32' ? 'Windows no manda señales a un grupo de procesos' : false }, async (t) => {
  const { spawn } = require('child_process');
  const { esperarHasta } = require('./lib/time-budget.js');
  // la suite avisa que está corriendo y no termina sola
  const avisa = "require('fs').writeFileSync(require('path').join(process.env.HOME, 'corriendo'), '');";
  const conCasos = 'scripts/tests/env-switches.test.js';
  const primero = "test('T28 Juguete', () => { ";
  const casos = casosDeJuguete(CASES[conCasos]);
  assert.ok(casos.includes(primero), casos);
  const cortar = async (suite, contenido) => {
    const lab = laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), [suite]: contenido } });
    // en su propio grupo de procesos: la señal le llega al guion y a la prueba que lanzó, como la manda `timeout`
    const hijo = spawn(process.execPath, [GUION, 'origin', lab.remoto], {
      cwd: lab.repo, detached: true, stdio: ['pipe', 'pipe', 'pipe'], env: envGit({ HOME: lab.casa, TMPDIR: lab.tmp, TMP: lab.tmp, TEMP: lab.tmp }),
    });
    t.after(() => { try { process.kill(-hijo.pid, 'SIGKILL'); } catch (_) { /* ya terminó */ } });
    let err = '';
    for (const s of [hijo.stdout, hijo.stderr]) { s.setEncoding('utf8'); s.on('data', (d) => { err += d; }); }
    const fin = new Promise((ok) => { hijo.on('close', (code) => ok(code)); });
    hijo.stdin.end(`refs/heads/main ${lab.head()} refs/heads/main ${CEROS}\n`);
    await esperarHasta(() => fs.existsSync(path.join(lab.casa, 'corriendo')), { que: `que ${suite} empiece a correr`, tope: 60000 });
    process.kill(-hijo.pid, 'SIGTERM');
    return { code: await fin, err, tmp: lab.tmp };
  };
  for (const [suite, contenido] of [
    [conCasos, casos.replace(primero, `${primero}${avisa} Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000); `)],
    ['scripts/tests/node-floor.test.js', `${avisa}\n${CUELGA}`],
  ]) {
    const r = await cortar(suite, contenido);
    assert.strictEqual(r.code, 1, `${suite}: un corte no es verde\n${r.err}`);
    assert.ok(r.err.includes(`EMPUJE FRENADO — el empuje se cortó con ${suite} corriendo.`), r.err);
    assert.doesNotMatch(r.err, /salió en rojo/);
    assert.deepStrictEqual(fs.readdirSync(r.tmp).filter((n) => n.startsWith('tycon-reglas-')), [], 'quedó la copia temporal');
  }
  // un rojo que sólo nombra ese renglón adentro de otro texto sigue siendo un rojo
  const nombra = correr(laboratorio(t, { suites: { ...Object.fromEntries(SUITES.map((s) => [s, VERDE])), 'scripts/tests/node-floor.test.js': 'console.log("esperaba «Interrupted while running:» y no vino");\nprocess.exit(1);\n' } }));
  assert.strictEqual(nombra.code, 1, nombra.err);
  assert.match(nombra.err, /la regla scripts\/tests\/node-floor\.test\.js salió en rojo/);
});
