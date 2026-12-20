'use strict';
/**
 * test-changed.test.js — el comando «probá lo que toqué» (scripts/tools/test-changed.js).
 *
 * POR QUÉ. En modo ágil nada corre las pruebas de lo tocado antes de la CI: el primer aviso de un rojo llegaba entre 30
 * y 70 minutos después de la edición. El comando elige las suites con el criterio de un pedido de la CI pública, las
 * corre por el corredor portable, corre el banco de los ganchos tocados y las reglas del repo, y sale con el código real.
 *
 * CÓMO. Las piezas puras se prueban con datos de juguete (el plan del selector, la lista de suites, los pesos). La lista
 * de cambios, con un repo de git de juguete. La corrida entera (`runAll`), con los procesos reemplazados por funciones
 * que devuelven lo que diría cada uno: ninguna prueba lanza el corredor, el selector ni el banco de verdad. Las del corte
 * por tiempo de T9b corre el comando entero sobre un clon de juguete, con un corredor que imprime y se cuelga.
 *
 * stable-data: el reloj se lee sólo para fijar un tope unos segundos adelante y ver cómo se reparte; ninguna fecha entra.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const tc = require(path.join(RAIZ, 'scripts', 'tools', 'test-changed.js'));
const GUION = path.join(RAIZ, 'scripts', 'tools', 'test-changed.js');
const { stateDir } = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

const QUIEN = ['-c', 'user.name=Mantenedor De Prueba', '-c', 'user.email=4242+mantenedor@users.noreply.github.com', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false'];
const envGit = () => {
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
  for (const k of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE)$/.test(k)) delete env[k];
  return env;
};
function git(cwd, args) {
  const r = spawnSync('git', [...QUIEN, ...args], { cwd, env: envGit(), encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function tmpDir(t, prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

// una lista de suites de juguete: tres portables del arnés (dos con el mismo nombre), una de skills y una que no es portable
const SUITES = {
  diarias: [
    { raiz: 'arnes', ruta: 'tests/a.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/b.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/x/dup.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/y/dup.test.js', requiere: [] },
    { raiz: 'agent-skills', ruta: 'tycon-pipeline/scripts/tests/p.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/az.test.js', requiere: ['az'] },
  ],
  semanales: [],
};
const DIRS = { scriptsDir: '/r/scripts', skillsDir: '/r/skills' };

test('T1 TestChanged_ListaDeCambios_UneRangoYArbol @story-10.3 @ac-1', (t) => {
  const T = tmpDir(t, 'tc-cambios-');
  const remoto = path.join(T, 'remoto.git');
  const repo = path.join(T, 'repo');
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', remoto], { env: envGit() });
  fs.mkdirSync(repo);
  git(repo, ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(repo, 'viejo.js'), 'uno\n');
  fs.writeFileSync(path.join(repo, 'quieto.js'), 'quieto\n');
  fs.writeFileSync(path.join(repo, 'cambia.js'), 'antes\n');
  git(repo, ['add', '-A']); git(repo, ['commit', '-q', '-m', 'base']);
  git(repo, ['remote', 'add', 'origin', remoto]); git(repo, ['push', '-q', 'origin', 'main']);
  git(repo, ['checkout', '-q', '-b', 'trabajo']);
  fs.writeFileSync(path.join(repo, 'commiteado.js'), 'nuevo\n');
  git(repo, ['add', '-A']); git(repo, ['commit', '-q', '-m', 'sobre la base']);
  git(repo, ['mv', 'viejo.js', 'renombrado.js']);
  fs.writeFileSync(path.join(repo, 'cambia.js'), 'después\n');
  fs.writeFileSync(path.join(repo, 'suelto.js'), 'sin seguimiento\n');
  const r = tc.changedFiles({ repo, base: 'origin/main', env: envGit() });
  assert.equal(r.error, undefined);
  assert.deepStrictEqual([...r.files].sort(), ['cambia.js', 'commiteado.js', 'renombrado.js', 'suelto.js', 'viejo.js']);
  const mala = tc.changedFiles({ repo, base: 'no-existe', env: envGit() });
  assert.match(mala.error, /no-existe/);
});

// 🔴 Falla con: un merge de main a medias que cuenta como tocado todo lo que trae main (135 archivos en vez de 6).
test('T1b TestChanged_MergeAMedias_SoloLoDelCambio @story-10.3 @ac-1 @fix-T-1131', (t) => {
  const T = tmpDir(t, 'tc-merge-');
  const remoto = path.join(T, 'remoto.git');
  const repo = path.join(T, 'repo');
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', remoto], { env: envGit() });
  fs.mkdirSync(repo);
  git(repo, ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(repo, 'quieto.js'), 'quieto\n');
  fs.writeFileSync(path.join(repo, 'choca.js'), 'antes\n');
  git(repo, ['add', '-A']); git(repo, ['commit', '-q', '-m', 'base']);
  git(repo, ['remote', 'add', 'origin', remoto]); git(repo, ['push', '-q', 'origin', 'main']);
  git(repo, ['checkout', '-q', '-b', 'trabajo']);
  fs.writeFileSync(path.join(repo, 'mio.js'), 'del cambio\n');
  git(repo, ['add', '-A']); git(repo, ['commit', '-q', '-m', 'el cambio']);
  // main avanza con archivos que no son del cambio
  git(repo, ['checkout', '-q', 'main']);
  for (const f of ['de-main-1.js', 'de-main-2.js', 'de-main-3.js']) fs.writeFileSync(path.join(repo, f), 'main\n');
  git(repo, ['add', '-A']); git(repo, ['commit', '-q', '-m', 'main avanza']); git(repo, ['push', '-q', 'origin', 'main']);
  git(repo, ['checkout', '-q', 'trabajo']);
  git(repo, ['merge', '-q', '--no-commit', '--no-ff', 'origin/main']);
  fs.writeFileSync(path.join(repo, 'suelto.js'), 'sin seguimiento\n');
  const r = tc.changedFiles({ repo, base: 'origin/main', env: envGit() });
  assert.equal(r.error, undefined);
  assert.deepStrictEqual([...r.files].sort(), ['mio.js', 'suelto.js'], 'lo que trae main no es del cambio');
  git(repo, ['merge', '--abort']);
  fs.rmSync(path.join(repo, 'suelto.js'));

  // un merge parado por un choque: el archivo que choca es del cambio; lo demás que trae main, no
  git(repo, ['checkout', '-q', 'main']);
  fs.writeFileSync(path.join(repo, 'choca.js'), 'main dice otra cosa\n');
  fs.writeFileSync(path.join(repo, 'de-main-4.js'), 'main\n');
  git(repo, ['add', '-A']); git(repo, ['commit', '-q', '-m', 'main toca choca']); git(repo, ['push', '-q', 'origin', 'main']);
  git(repo, ['checkout', '-q', 'trabajo']);
  fs.writeFileSync(path.join(repo, 'choca.js'), 'el cambio dice esto\n');
  git(repo, ['add', '-A']); git(repo, ['commit', '-q', '-m', 'el cambio toca choca']);
  const m = spawnSync('git', [...QUIEN, 'merge', '-q', '--no-ff', 'origin/main'], { cwd: repo, env: envGit(), encoding: 'utf8' });
  assert.notStrictEqual(m.status, 0, 'el merge choca');
  const c = tc.changedFiles({ repo, base: 'origin/main', env: envGit() });
  assert.equal(c.error, undefined);
  assert.deepStrictEqual([...c.files].sort(), ['choca.js', 'mio.js']);

  // sin merge, igual que siempre: el rango contra la base y el árbol
  git(repo, ['merge', '--abort']);
  const s = tc.changedFiles({ repo, base: 'origin/main', env: envGit() });
  assert.deepStrictEqual([...s.files].sort(), ['choca.js', 'mio.js']);
});

test('T2 TestChanged_Plan_LasMismasPortablesQueElPedido @story-10.3 @ac-2', () => {
  const plan = ['ROOT\tarnes=/r/scripts', 'RUN\t/r/scripts/tests/a.test.js', 'SKIP\tb.test.js', 'SKIP\tdup.test.js', 'SKIP\tp.test.js', ''].join('\n');
  const r = tc.portablesToRun({ planText: plan, suites: SUITES, ...DIRS });
  // b y p se saltean; dup es de dos portables y no se sabe de cuál habla: corren las dos; a sale RUN
  assert.deepStrictEqual(r.run.sort(), ['tests/a.test.js', 'tests/x/dup.test.js', 'tests/y/dup.test.js']);
  assert.equal(r.all.length, 5, 'la que pide az no es portable');
  assert.equal(r.allSkipped, false);
  // lo que sale RUN nunca se saltea, aunque su nombre también venga en SKIP
  const ambos = tc.portablesToRun({ planText: 'RUN\t/r/scripts/tests/b.test.js\nSKIP\tb.test.js\n', suites: SUITES, ...DIRS });
  assert.ok(ambos.run.includes('tests/b.test.js'), ambos.run.join(' '));
});

test('T3 TestChanged_Selector_LosArgumentosDelPedido @story-10.3 @ac-2', () => {
  const a = tc.selectorArgs({ repo: '/r', skillsRepo: '/r', codeFile: '/t/code.txt', docsFile: '/t/all.txt' });
  const at = (f) => a[a.indexOf(f) + 1];
  assert.ok(a.includes('--direct') && a.includes('--net-queue'));
  assert.equal(at('--changed'), '/t/code.txt');
  assert.equal(at('--changed-with-docs'), '/t/all.txt');
  assert.equal(at('--heavy'), path.join('/r', 'scripts', 'ci', 'heavy-suites.json'));
  assert.equal(at('--skills'), path.join('/r', 'skills'));
  assert.deepStrictEqual(tc.splitLists(['scripts/x.js', 'guides/y.md', 'README.md']), { code: ['scripts/x.js'], all: ['scripts/x.js', 'guides/y.md', 'README.md'] });
});

test('T4 TestChanged_Entorno_CasaVaciaBaseYTmpdir @story-10.3 @ac-3', () => {
  const env = tc.runnerEnv({ PATH: '/bin', HOME: '/h', TMPDIR: '/Users/u/.claude/jobs/x/tmp/', GIT_DIR: '/otro/.git', TYCON_SKILLS_DIR: '/otro', TYCON_PORTABLE_SKIP: 'x' }, { only: ['tests/a.test.js', 'tycon-pipeline/scripts/tests/p.test.js'] });
  assert.equal(env.TYCON_PORTABLE_ONLY, 'tests/a.test.js,tycon-pipeline/scripts/tests/p.test.js');
  assert.equal(env.GIT_DIR, undefined);
  assert.equal(env.TYCON_SKILLS_DIR, undefined);
  assert.equal(env.TYCON_PORTABLE_SKIP, undefined);
  assert.equal(env.TYCON_DIFF_BASE, undefined, 'el corredor no la pasa a las suites: no se promete');
  assert.ok(!/\.claude/.test(env.TMPDIR), env.TMPDIR);
  assert.ok(!env.TMPDIR.endsWith('/') && !env.TMPDIR.includes('//'), env.TMPDIR);
  // el Node que corre el comando va primero (T-1231): el corredor enlaza el primer `node` del PATH
  assert.equal(env.PATH, [path.dirname(process.execPath), '/bin'].join(path.delimiter));
  // la carpeta interna de git que git antepone al PATH (rebase -x, bisect run, un gancho) va al final: el corredor enlaza
  // el primer git, y el de ahí no encuentra sus plantillas
  const conInterna = tc.runnerEnv({ PATH: ['/x/git-core', '/usr/bin'].join(path.delimiter), GIT_EXEC_PATH: '/x/git-core', HOME: '/h' }, { only: ['tests/a.test.js'] });
  assert.equal(conInterna.PATH, [path.dirname(process.execPath), '/usr/bin', '/x/git-core'].join(path.delimiter));
  assert.equal(conInterna.GIT_EXEC_PATH, undefined);
  assert.match(tc.upstreamWarning('origin/wt/otra-rama') || '', /origin\/main/);
  assert.equal(tc.upstreamWarning('origin/main'), null);
  assert.equal(tc.upstreamWarning(null), null);
});

test('T5 TestChanged_Banco_SoloLosGanchosTocados @story-10.3 @ac-4', () => {
  const casos = [
    { hook: 'freno.sh', script: '${TCG}/scripts/hooks/freno.sh' },
    { hook: 'freno.sh (otra forma)', script: '${TCG}/scripts/hooks/freno-otro.sh' },
    { hook: 'post-edit', script: '${SKILLS}/skills/tycon-pipeline/scripts/hook-post-edit.js' },
    { hook: 'aviso', script: '${FIXTURE}/tcg/scripts/hooks/aviso.js' },
    { hook: 'raro', script: '${FIXTURE}/correr.sh' },
  ];
  // la clave de un caso del banco es <archivo del guion>::<id>: se filtra por el archivo, una vez por guion
  const conProsa = casos.concat([{ hook: 'freno.sh (repetido con otra prosa)', script: '${TCG}/scripts/hooks/freno.sh' }]);
  assert.deepStrictEqual(tc.touchedHooks({ hooks: conProsa, files: ['scripts/hooks/freno.sh', 'skills/tycon-pipeline/scripts/hook-post-edit.js', 'scripts/hooks/aviso.js'] }), ['freno.sh', 'hook-post-edit.js', 'aviso.js']);
  assert.deepStrictEqual(tc.touchedHooks({ hooks: casos, files: ['guides/x.md'] }), []);
  const a = tc.benchArgs('freno.sh', '/t/banco.json');
  assert.equal(a[a.indexOf('--only') + 1], 'freno.sh::', 'con el separador: no arrastra los casos de freno-otro.sh ni de otro.freno.sh');
  assert.deepStrictEqual(a.slice(a.indexOf('--tool'), a.indexOf('--tool') + 2), ['--tool', 'claude']);
  assert.deepStrictEqual(a.slice(a.indexOf('--baseline'), a.indexOf('--baseline') + 2), ['--baseline', 'check']);
});

test('T6 TestChanged_ReglasDelRepo_LaListaDelPrePush @story-10.3 @ac-5', () => {
  const { SUITES: deLasReglas } = require(path.join(RAIZ, 'scripts', 'hooks', 'pre-push-repo-rules.js'));
  assert.strictEqual(tc.REPO_RULES, deLasReglas);
  const sinReglas = tc.runAll(OPTS, deps({ runRules: () => ({ code: 0, ran: 0 }) }));
  assert.equal(sinReglas.code, 77, 'sin ninguna regla corrida no puede decir «en verde»');
  assert.match(sinReglas.lines.join('\n'), /reglas del repo/);
});

// la corrida entera con los procesos de juguete: cada uno devuelve lo que se le pida
function deps(over = {}) {
  const llamadas = { runner: [], bench: [], rules: [], gates: [], turn: [] };
  const d = {
    llamadas,
    isHarness: () => true,
    changedFiles: () => ({ files: ['scripts/lib/a.js'] }),
    upstream: () => 'origin/main',
    plan: () => ({ planText: 'RUN\t/r/scripts/tests/a.test.js\nSKIP\tb.test.js\nSKIP\tdup.test.js\nSKIP\tp.test.js\n' }),
    suites: () => SUITES,
    dirs: () => DIRS,
    times: () => ({}),
    weights: () => ({ default: 3, weights: {} }),
    benchHooks: () => [],
    runPortables: (only) => { llamadas.runner.push(only); return { code: 0, green: only, red: [] }; },
    runBench: (hook) => { llamadas.bench.push(hook); return { code: 0, cases: 2 }; },
    runRules: () => { llamadas.rules.push(true); return { code: 0, ran: 4 }; },
    turn: null,
    gates: (line) => llamadas.gates.push(line),
    out: () => {},
    ...over,
  };
  return d;
}
const OPTS = { base: 'origin/main', budget: 120, prePush: false };

test('T7 TestChanged_Turno_ComoLasCorridasChicas @story-10.3 @ac-6', () => {
  const turno = (pase) => {
    const t = { calls: [] };
    t.besidePass = ({ suites }) => { t.calls.push(['beside', suites]); return pase; };
    t.gateStarted = () => { t.calls.push(['gate']); return { file: '/g.json' }; };
    t.gateEnded = () => { t.calls.push(['end']); };
    t.besideRecheck = () => ({ ok: true });
    t.take = (o) => { t.calls.push(['take', o]); return { ok: false, message: 'turno de otra sesión' }; };
    t.release = () => { t.calls.push(['release']); };
    t.BUSY_EXIT = 77;
    return t;
  };
  // menos de 100 suites: se anota como portón, sin turno, y se borra al terminar
  const libre = turno({ ok: true, pass: null });
  const r1 = tc.runAll(OPTS, deps({ turn: libre }));
  assert.equal(r1.code, 0);
  assert.deepStrictEqual(libre.calls.map((c) => c[0]), ['beside', 'gate', 'end']);
  // un pase en vuelo sin memoria: no corre nada, 77
  const sinMemoria = turno({ ok: false, message: 'hay un pase en vuelo y poca memoria' });
  const d2 = deps({ turn: sinMemoria });
  const r2 = tc.runAll(OPTS, d2);
  assert.equal(r2.code, 77);
  assert.equal(d2.llamadas.runner.length, 0);
  assert.match(r2.lines.join('\n'), /no medido/i);
  // 100 suites o más con el turno de otro: 77 sin lanzar nada
  const muchas = { diarias: Array.from({ length: 120 }, (_, i) => ({ raiz: 'arnes', ruta: `tests/s${i}.test.js`, requiere: [] })), semanales: [] };
  const ocupado = turno({ ok: true });
  const d3 = deps({ turn: ocupado, suites: () => muchas, plan: () => ({ planText: muchas.diarias.map((e) => `RUN\t/r/scripts/${e.ruta}`).join('\n') }), weights: () => ({ default: 0.1, weights: {} }) });
  const r3 = tc.runAll(OPTS, d3);
  assert.equal(r3.code, 77);
  assert.equal(d3.llamadas.runner.length, 0);
  assert.ok(ocupado.calls.some((c) => c[0] === 'take'));
  assert.notStrictEqual(ocupado.calls.find((c) => c[0] === 'take')[1].enqueue, false, 'a mano, el 77 la anota en la fila');
  // desde el empuje, el 77 no la anota en la fila: el empuje sale igual y nadie espera el «arrancá» (T-1044)
  const desdeEmpuje = turno({ ok: true });
  const r3b = tc.runAll({ ...OPTS, prePush: true }, deps({ turn: desdeEmpuje, suites: () => muchas, plan: () => ({ planText: muchas.diarias.map((e) => `RUN\t/r/scripts/${e.ruta}`).join('\n') }), weights: () => ({ default: 0.1, weights: {} }) }));
  assert.equal(r3b.code, 77);
  assert.strictEqual(desdeEmpuje.calls.find((c) => c[0] === 'take')[1].enqueue, false);
  // un corte a mitad (el corredor tira): el portón se borra igual
  const corte = turno({ ok: true, pass: null });
  assert.throws(() => tc.runAll(OPTS, deps({ turn: corte, runPortables: () => { throw new Error('cortado'); } })), /cortado/);
  assert.deepStrictEqual(corte.calls.map((c) => c[0]), ['beside', 'gate', 'end']);
  // al lado de una reserva ajena (sin pase en vuelo) también se relee: si otro portón llegó antes, se baja sin correr (T-853)
  const alLado = turno({ ok: true, pass: null, reserve: { what: 'pase', to: 's-mor' } });
  alLado.besideRecheck = () => { alLado.calls.push(['recheck']); return { ok: false, message: 'ya arrancó otro portón' }; };
  const d4 = deps({ turn: alLado });
  const r4 = tc.runAll(OPTS, d4);
  assert.equal(r4.code, 77);
  assert.equal(d4.llamadas.runner.length, 0);
  assert.deepStrictEqual(alLado.calls.map((c) => c[0]), ['beside', 'gate', 'recheck', 'end']);
});

test('T8 TestChanged_Salida_LosCincoCodigos @story-10.3 @ac-7', () => {
  assert.equal(tc.exitCode({ red: 0, left: 0, notMeasured: null }), 0);
  assert.equal(tc.exitCode({ red: 1, left: 3, notMeasured: null }), 1);
  assert.equal(tc.exitCode({ red: 0, left: 2, notMeasured: null }), 3);
  assert.equal(tc.exitCode({ red: 0, left: 0, notMeasured: 'sin base' }), 77);
  const verde = tc.runAll(OPTS, deps());
  assert.equal(verde.code, 0);
  assert.match(verde.lines[verde.lines.length - 1], /verde/);
  // nada tocado contra la base (una punta que ya está en main): lo dice y no corre nada
  const vacio = deps({ changedFiles: () => ({ files: [] }) });
  const rv = tc.runAll(OPTS, vacio);
  assert.equal(rv.code, 0);
  assert.match(rv.lines.join('\n'), /nada tocado/);
  assert.equal(vacio.llamadas.runner.length + vacio.llamadas.rules.length, 0);
  const mal = spawnSync(process.execPath, [GUION, '--verbose', '5'], { encoding: 'utf8' });
  assert.equal(mal.status, 2);
});

test('T8b TestChanged_ErrorPropio_NoMedidoNoRojo @story-10.3 @ac-7 — un error del comando sale 77, no 1', (t) => {
  // un clon del arnés con la lista de suites rota: el comando no puede ni empezar, y eso no es un rojo de las pruebas
  const T = tmpDir(t, 'tc-roto-');
  git(T, ['init', '-q', '-b', 'main']);
  for (const [f, txt] of [['scripts/ci/suites-for-change.js', ''], ['scripts/tests/suites.json', '{ roto'], ['scripts/tests/portable-suites.test.sh', '']]) {
    fs.mkdirSync(path.dirname(path.join(T, f)), { recursive: true });
    fs.writeFileSync(path.join(T, f), txt);
  }
  const r = spawnSync(process.execPath, [GUION, '--repo', T], { encoding: 'utf8', env: { ...envGit(), HOME: T } });
  assert.equal(r.status, 77, r.stderr);
  assert.match(r.stderr, /no medido/);
});

test('T9 TestChanged_Rojo_NombraLaSuiteYComoCorrerlaSola @story-10.3 @ac-8', () => {
  const d = deps({ runPortables: (only) => ({ code: 1, green: [], red: [{ ruta: only[0], tail: 'AssertionError: esperaba 2' }] }) });
  const r = tc.runAll(OPTS, d);
  assert.equal(r.code, 1);
  const texto = r.lines.join('\n');
  assert.match(texto, /tests\/a\.test\.js/);
  assert.match(texto, /AssertionError: esperaba 2/);
  assert.match(texto, /TYCON_PORTABLE_ONLY=tests\/a\.test\.js bash tests\/portable-suites\.test\.sh/);
});

test('T9d TestChanged_Rojo_MuestraLosCasosRojosDelCorredor (T-954)', () => {
  // el corredor pone los casos rojos antes del final de la salida: cortar sólo las últimas 8 líneas los perdía
  // 🔴 mutación: volver a `.slice(-TAIL)` sin buscar «lo que falló».
  const cola = ['     lo que falló (1):', '       ❌ guarda: T25 PeorComando', '     el final de su salida:']
    .concat(Array.from({ length: 12 }, (_, i) => `✅ guarda: caso ${i}`)).join('\n');
  const d = deps({ runPortables: (only) => ({ code: 1, green: [], red: [{ ruta: only[0], tail: cola }] }) });
  const texto = tc.runAll(OPTS, d).lines.join('\n');
  assert.match(texto, /❌ guarda: T25 PeorComando/);
  assert.match(texto, /✅ guarda: caso 11/);
});

/**
 * El comando de verdad sobre un clon de juguete con tres suites: el corredor imprime `salida` y se cuelga, y el tope del
 * empuje lo corta. Devuelve la salida del proceso y la línea que dejó en el registro de portones.
 */
function empujeCortado(t, salida) {
  const T = tmpDir(t, 'tc-corte-');
  const casa = tmpDir(t, 'tc-casa-');
  git(T, ['init', '-q', '-b', 'main']);
  const suites = ['a', 'b', 'c'].map((n) => ({ raiz: 'arnes', ruta: `tests/${n}.test.js`, requiere: [] }));
  for (const [f, txt] of [
    ['scripts/ci/suites-for-change.js', "for (const n of ['a', 'b', 'c']) console.log(`RUN\\t${process.cwd()}/scripts/tests/${n}.test.js`);\n"],
    ['scripts/ci/suites-weights.json', '{ "default": 0.5, "weights": {} }'],
    ['scripts/tests/suites.json', JSON.stringify({ diarias: suites, semanales: [] })],
    ['scripts/tests/portable-suites.test.sh', `cat <<'FIN'\n${salida}\nFIN\nexec sleep 60\n`],
    ['scripts/lib/x.js', 'uno\n'],
  ]) {
    fs.mkdirSync(path.dirname(path.join(T, f)), { recursive: true });
    fs.writeFileSync(path.join(T, f), txt);
  }
  git(T, ['add', '-A']);
  git(T, ['commit', '-q', '-m', 'base']);
  fs.writeFileSync(path.join(T, 'scripts/lib/x.js'), 'dos\n');
  const env = { ...envGit(), HOME: casa, USERPROFILE: casa };
  for (const k of Object.keys(env)) if (/^TYCON_/.test(k)) delete env[k];
  const r = spawnSync(process.execPath, [GUION, '--repo', T, '--base', 'HEAD', '--pre-push', '--budget', '3'], { encoding: 'utf8', env });
  const gates = path.join(stateDir(casa), 'gates.log');
  const linea = fs.existsSync(gates) ? JSON.parse(fs.readFileSync(gates, 'utf8').trim().split('\n').pop()) : null;
  return { r, texto: r.stdout + r.stderr, linea };
}

test('T9b TestChanged_CorteConUnRojoYaVisto_SaleRojoYLoNombra (T-907)', (t) => {
  const { r, texto, linea } = empujeCortado(t, '✅ b.test.js (1s)\n❌ a.test.js — exit 1 (2s)\n     AssertionError: esperaba 2');
  assert.equal(r.status, 1, texto);
  assert.match(texto, /❌ tests\/a\.test\.js/);
  assert.match(texto, /AssertionError: esperaba 2/);
  assert.match(texto, /pasó el tope.*tests\/c\.test\.js/, 'dice qué quedó sin terminar');
  assert.deepStrictEqual([linea.code, linea.ran, linea.red, linea.left, linea.cut], [1, 2, 1, 1, true]);
});

test('T9c TestChanged_CorteConVerdes_CuentaSoloLoQueTermino (T-907)', () => {
  const corte = (salida) => {
    const d = deps({ runPortables: (only) => ({ code: 77, ...tc.readRunner(salida, only), message: 'pasó el tope con las suites corriendo: las corté' }) });
    const r = tc.runAll({ ...OPTS, prePush: true, budget: 90 }, d);
    return { r, texto: r.lines.join('\n'), linea: d.llamadas.gates[0] };
  };
  // las elegidas del juguete: tests/a.test.js y las dos dup
  let { r, texto, linea } = corte('✅ a.test.js (1s)');
  assert.equal(r.code, 3, texto);
  assert.match(texto, /verde en lo que corrió \(1 suite\(s\)\)/);
  assert.deepStrictEqual([linea.ran, linea.red, linea.cut], [1, 0, true]);
  assert.equal(typeof linea.load, 'number', 'la carga de la máquina al empezar');
  // sin nada terminado no hay nada medido
  ({ r, texto, linea } = corte('suites-portables: 4 a la vez'));
  assert.equal(r.code, 77, texto);
  assert.match(texto, /pasó el tope/);
  assert.deepStrictEqual([linea.ran, linea.cut], [0, true]);
  // una «no medida» no es una corrida
  ({ r, texto, linea } = corte('⏭ a.test.js — agent-skills no está en esta máquina: NO MEDIDA'));
  assert.equal(r.code, 77, texto);
  assert.equal(linea.ran, 0);
});

test('T10 TestChanged_Presupuesto_NombraLasQueQuedan @story-10.3 @ac-9', () => {
  const items = [{ ruta: 'tests/a.test.js', ms: 4000 }, { ruta: 'tests/b.test.js', ms: 9000 }, { ruta: 'tests/c.test.js', ms: 20000 }];
  const r = tc.pickByBudget({ items, budgetMs: 10000 });
  assert.deepStrictEqual(r.run, ['tests/a.test.js']);
  assert.deepStrictEqual(r.left, ['tests/b.test.js', 'tests/c.test.js']);
  // en el empuje, además, sólo las de menos de 15 s cada una
  const pp = tc.pickByBudget({ items: [{ ruta: 'r.js', ms: 2000 }, { ruta: 'l.js', ms: 16000 }], budgetMs: 90000, maxEachMs: 15000 });
  assert.deepStrictEqual(pp, { run: ['r.js'], left: ['l.js'] });
  // el tiempo medido en la máquina gana; sin medida, el peso de la CI pública; sin peso, el default
  const w = { default: 3, weights: { 'b.test.js': 50 } };
  assert.equal(tc.estimateMs('tests/a.test.js', { 'tests/a.test.js': [1000, 3000, 2000] }, w), 2000);
  assert.equal(tc.estimateMs('tests/b.test.js', {}, w), 50000);
  assert.equal(tc.estimateMs('tests/z.test.js', {}, w), 3000);
  const d = deps({ weights: () => ({ default: 3, weights: { 'a.test.js': 500 } }) });
  const run = tc.runAll(OPTS, d);
  assert.equal(run.code, 3);
  assert.match(run.lines.join('\n'), /quedan \d+ para la CI/);
  const empuje = deps({ weights: () => ({ default: 3, weights: { 'a.test.js': 20 } }) });
  const rpp = tc.runAll({ ...OPTS, prePush: true, budget: 90 }, empuje);
  assert.equal(rpp.code, 3);
  assert.deepStrictEqual(empuje.llamadas.runner[0].sort(), ['tests/x/dup.test.js', 'tests/y/dup.test.js'], 'en el empuje la de 20 s no corre');
});

test('T10b TestChanged_LoQueSeCorto_SeEstimaPorLoQueLlevaba (T-907)', () => {
  const corrida = (suites, unfinished) => JSON.stringify({ v: 1, ts: '2026-01-01T00:00:00Z', suites: suites.map(([s, ms]) => ({ s, ms, exit: 0 })), ...(unfinished ? { cortada: true, unfinished: unfinished.map(([s, ms]) => ({ s, ms })) } : {}) });
  const w = { default: 3, weights: {} };
  const est = (lineas, s) => tc.estimateMs(s, tc.knownTimes(lineas.join('\n')), w);
  const cortada = corrida([['a', 1000]], [['larga', 88000]]);
  assert.equal(est([cortada], 'larga'), 88000, 'sin medida propia, lo que llevaba');
  assert.equal(est([cortada], 'a'), 1000, 'lo que terminó antes del corte cuenta');
  assert.equal(est([corrida([['larga', 2000]]), cortada], 'larga'), 88000, 'si llevaba más que su medida, se volvió larga');
  assert.equal(est([corrida([['larga', 200000]]), cortada], 'larga'), 200000, 'si llevaba menos, no dice nada');
  assert.equal(est([cortada, corrida([['larga', 4000]])], 'larga'), 4000, 'una medida entera posterior gana');
  assert.equal(est(['{ roto', cortada], 'larga'), 88000, 'un renglón roto no tapa el resto');
  // con la máquina cargada, el mínimo de un corte no le gana a una medida entera; a la que no tiene ninguna, sí
  const cargada = (lineaJson) => JSON.stringify({ ...JSON.parse(lineaJson), carga: 20, nucleos: 8 });
  assert.equal(est([corrida([['corta', 6000]]), cargada(corrida([], [['corta', 21000]]))], 'corta'), 6000);
  assert.equal(est([cargada(cortada)], 'larga'), 88000);
});

test('T10c TestChanged_ElBancoDeLoTocadoVaPrimero_ConSuParteDelTope (T-907)', () => {
  const orden = [];
  const topes = [];
  const armar = (over) => deps({
    changedFiles: () => ({ files: ['scripts/hooks/uno.js', 'scripts/hooks/dos.js'] }),
    benchHooks: () => [{ hook: 'uno.js', script: 'scripts/hooks/uno.js' }, { hook: 'dos.js', script: 'scripts/hooks/dos.js' }],
    runPortables: (only, ms) => { orden.push('suites'); topes.push(ms); return { code: 0, red: [] }; },
    runBench: (hook, ms) => { orden.push(hook); topes.push(ms); return { code: 0, cases: 2 }; },
    ...over,
  });
  const r = tc.runAll({ ...OPTS, prePush: true, budget: 90, deadline: Date.now() + 90000 }, armar());
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepStrictEqual(orden, ['uno.js', 'dos.js', 'suites'], 'el banco no espera a que las suites dejen tiempo');
  assert.ok(topes[0] > 25000 && topes[0] <= 30000 && topes[1] <= 30000, `el banco, un tercio del tope: ${topes}`);
  assert.ok(topes[2] > 80000, `las suites, todo lo que queda: ${topes}`);
  // el banco que se pasa de su parte queda para la CI y las suites corren igual
  orden.length = 0;
  const largo = tc.runAll({ ...OPTS, prePush: true, budget: 90, deadline: Date.now() + 90000 }, armar({ runBench: () => ({ code: 77, cases: 0, message: 'pasó el tope; lo corre la CI' }) }));
  assert.equal(largo.code, 3, largo.lines.join('\n'));
  assert.deepStrictEqual(orden, ['suites']);
  // a mano no hay tope
  topes.length = 0;
  tc.runAll(OPTS, armar());
  assert.deepStrictEqual(topes, [null, null, null]);
});

test('T11 TestChanged_TocaElCorredor_LaCICorreTodas @story-10.3 @ac-10', () => {
  assert.deepStrictEqual(tc.touchesRunner(['scripts/tests/portable-suites.test.sh', 'scripts/lib/x.js']), ['scripts/tests/portable-suites.test.sh']);
  assert.deepStrictEqual(tc.touchesRunner(['skills/tycon-pipeline/scripts/lib/suite-times.js']), ['skills/tycon-pipeline/scripts/lib/suite-times.js']);
  assert.deepStrictEqual(tc.touchesRunner(['scripts/lib/x.js']), []);
  const d = deps({ changedFiles: () => ({ files: ['scripts/tests/portable-suites.test.sh'] }) });
  const r = tc.runAll({ ...OPTS, budget: 7 }, d);
  assert.equal(r.code, 3);
  assert.match(r.lines.join('\n'), /la CI va a correr todas/);
});

test('T12 TestChanged_SinPoderDecidir_NoMedido @story-10.3 @ac-11', () => {
  for (const over of [
    { changedFiles: () => ({ error: 'la base no-existe no resuelve' }) },
    { plan: () => ({ error: 'el selector salió 1' }) },
    { plan: () => ({ planText: '' }) },
  ]) {
    const d = deps(over);
    const r = tc.runAll(OPTS, d);
    assert.equal(r.code, 77, JSON.stringify(over));
    assert.match(r.lines.join('\n'), /no medido/i);
    assert.equal(d.llamadas.runner.length, 0);
  }
  const cortado = tc.runAll(OPTS, deps({ runPortables: () => ({ code: 77, red: [], message: 'pasó el tope con las suites corriendo' }) }));
  assert.equal(cortado.code, 77);
  assert.match(cortado.lines.join('\n'), /pasó el tope/);
});

test('T13 TestChanged_SinPortablesElegidas_ComoLaCI @story-10.3 @ac-12', () => {
  for (const planText of ['SKIP\ta.test.js\n', 'SKIP\ta.test.js\nSKIP\tb.test.js\nSKIP\tdup.test.js\nSKIP\tp.test.js\n']) {
    const d = deps({ plan: () => ({ planText }), weights: () => ({ default: 30, weights: {} }) });
    const r = tc.runAll(OPTS, d);
    assert.equal(r.code, 3, planText);
    assert.match(r.lines.join('\n'), /la CI va a correr todas/);
    assert.equal(d.llamadas.rules.length, 1);
  }
});

test('T14 TestChanged_Argumentos_EstrictosYFueraDelArnes @story-10.3 @ac-13 @ac-14', (t) => {
  assert.equal(tc.parseArgs(['--fast', '5']).ok, false);
  assert.equal(tc.parseArgs(['--base']).ok, false);
  assert.equal(tc.parseArgs(['--budget', 'mucho']).ok, false);
  assert.deepStrictEqual(tc.parseArgs(['--help']), { ok: true, help: true });
  assert.deepStrictEqual(tc.parseArgs(['--base', 'origin/dev', '--budget', '60']).opts.budget, 60);
  const ayuda = spawnSync(process.execPath, [GUION, '--help'], { encoding: 'utf8' });
  assert.equal(ayuda.status, 0);
  assert.match(ayuda.stdout, /Uso:/);
  const T = tmpDir(t, 'tc-fuera-');
  git(T, ['init', '-q', '-b', 'main']);
  const fuera = spawnSync(process.execPath, [GUION, '--repo', T], { encoding: 'utf8', env: { ...envGit(), HOME: T } });
  assert.equal(fuera.status, 2);
  assert.match(fuera.stderr + fuera.stdout, /arnés/);
});

test('T15 TestChanged_AnotaElUso @story-10.3 @ac-15', () => {
  const d = deps();
  tc.runAll(OPTS, d);
  assert.equal(d.llamadas.gates.length, 1);
  const l = d.llamadas.gates[0];
  assert.equal(l.name, 'test-changed');
  assert.equal(l.mode, 'manual');
  assert.equal(l.code, 0);
  assert.equal(typeof l.files, 'number');
  assert.ok(!JSON.stringify(l).includes('scripts/lib/a.js'), 'sin los nombres ni el texto de los archivos');
  const pp = deps();
  tc.runAll({ ...OPTS, prePush: true, budget: 90 }, pp);
  assert.equal(pp.llamadas.gates[0].mode, 'pre-push');
  assert.equal(pp.llamadas.rules.length, 0, 'con --pre-push no repite las cuatro reglas');
});

test('T16 TestChanged_Lane_SoloLasSuitesDeLoTocado (T-1172)', () => {
  const suites = {
    diarias: [
      { raiz: 'arnes', ruta: 'tests/nombra.test.js', requiere: [] },
      { raiz: 'arnes', ruta: 'tests/ajena.test.js', requiere: [] },
      { raiz: 'arnes', ruta: 'tests/tocada.test.js', requiere: [] },
      { raiz: 'arnes', ruta: 'tests/ilegible.test.js', requiere: [] },
      { raiz: 'arnes', ruta: 'tests/grande.p1.test.js', requiere: [] },
      { raiz: 'agent-skills', ruta: 'tycon-pipeline/scripts/tests/p.test.js', requiere: [] },
    ],
    semanales: [],
  };
  const textos = {
    '/r/scripts/tests/nombra.test.js': "require('../lib/a.js');",
    '/r/scripts/tests/ajena.test.js': "require('../lib/otra.js');",
    '/r/scripts/tests/tocada.test.js': "require('../lib/otra.js');",
    '/r/scripts/tests/grande.p1.test.js': "require('./lib/suite-parts.js').runPart(__filename);",
    '/r/scripts/tests/grande.test.js': "const a = require('../lib/a.js');",
    '/r/skills/tycon-pipeline/scripts/tests/p.test.js': "require('../lib/nada.js');",
  };
  const { names } = require(path.join(RAIZ, 'scripts', 'ci', 'suites-for-change.js'));
  const elegir = (files) => tc.laneSuites({
    rutas: suites.diarias.map((e) => e.ruta), files, suites, dirs: DIRS, repo: '/r', names, ambiguous: null,
    read: (abs) => { if (!(abs in textos)) throw new Error('no se deja leer'); return textos[abs]; },
    exists: (abs) => abs in textos,
  });
  // la que nombra lo tocado, la tocada, la que no se deja leer (ante la duda corre) y la partida cuyo entero lo nombra
  assert.deepStrictEqual(elegir(['scripts/lib/a.js', 'scripts/tests/tocada.test.js']),
    ['tests/nombra.test.js', 'tests/tocada.test.js', 'tests/ilegible.test.js', 'tests/grande.p1.test.js']);
  // tocar el entero de una partida elige su parte; la ajena y la de skills no nombran nada de lo tocado
  assert.deepStrictEqual(elegir(['scripts/tests/grande.test.js']), ['tests/ilegible.test.js', 'tests/grande.p1.test.js']);
});

// 🔴 Falla con: la suite que lee una familia de archivos por su forma (el tope de letras de los módulos del freno, que los
//    lista con readdir) no entra en lo tocado al cambiar uno de ellos, y su rojo sale recién en la CI (T-1252).
test('TestChanged_Lane_LaneCoversEligeLaSuiteDeLaFamilia (T-1252)', () => {
  const re = tc.laneCovers("// lane-covers: skills/tycon-pipeline/scripts/lib/bash-gate-*.js\nconst x = 1;");
  assert.strictEqual(re.length, 1);
  assert.ok(re[0].test('skills/tycon-pipeline/scripts/lib/bash-gate-words.js'));
  assert.ok(!re[0].test('skills/tycon-pipeline/scripts/lib/sub/bash-gate-words.js'), 'el comodín no cruza carpetas');
  assert.ok(!re[0].test('skills/tycon-pipeline/scripts/lib/bash-gateXwords.js'), 'el punto es un punto');
  assert.deepStrictEqual(tc.laneCovers('sin declaración'), []);
  // la suite real del tope lo declara, y su patrón cubre cada módulo del freno
  const tope = fs.readFileSync(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'bash-gate-split.test.js'), 'utf8');
  const modulos = fs.readdirSync(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib')).filter((f) => /^bash-gate-.+\.js$/.test(f));
  assert.ok(modulos.length > 0);
  for (const m of modulos) assert.ok(tc.laneCovers(tope).some((r) => r.test(`skills/tycon-pipeline/scripts/lib/${m}`)), m);
});

// 🔴 Falla con: la suite que lee las partes de marker.js por su ayudante (tests/lib/marker-source.js) no entra en lo tocado
//    al cambiar una parte, y su rojo sale recién en la CI (T-1436: how-it-works buscaba un freno que el corte movió).
test('TestChanged_Lane_AyudanteConLaneCovers_EligeLaSuiteQueLoCarga (T-1436)', () => {
  const suites = { diarias: ['lee-partes', 'ajena', 'lee-arnes', 'ilegible'].map((n) => ({ raiz: 'arnes', ruta: `tests/${n}.test.js`, requiere: [] })), semanales: [] };
  const textos = {
    '/r/scripts/tests/lee-partes.test.js': "const fuente = require(path.join(SCRIPTS, 'tests', 'lib', 'marker-source.js'))(SCRIPTS);",
    '/r/scripts/tests/ajena.test.js': "require('./lib/otro-ayudante.js');",
    '/r/scripts/tests/lee-arnes.test.js': "require('./lib/familia.js');",
    '/r/scripts/tests/ilegible.test.js': "require('./lib/roto.js');",
    '/r/skills/tycon-pipeline/scripts/tests/lib/marker-source.js': '// lane-covers: skills/tycon-pipeline/scripts/lib/marker-*.js\nmodule.exports = 1;',
    '/r/scripts/tests/lib/otro-ayudante.js': 'module.exports = 1;',
    '/r/scripts/tests/lib/familia.js': '// lane-covers: scripts/lib/familia-*.js\nmodule.exports = 1;',
  };
  const existen = new Set([...Object.keys(textos), '/r/scripts/tests/lib/roto.js']);
  const { names } = require(path.join(RAIZ, 'scripts', 'ci', 'suites-for-change.js'));
  const elegir = (files) => tc.laneSuites({
    rutas: suites.diarias.map((e) => e.ruta), files, suites, dirs: DIRS, repo: '/r', names, ambiguous: null,
    read: (abs) => { if (!(abs in textos)) throw new Error('no se deja leer'); return textos[abs]; },
    exists: (abs) => existen.has(abs),
  });
  // el ayudante que está pero no se deja leer cubre todo: ante la duda, la suite que lo carga corre
  assert.deepStrictEqual(elegir(['skills/tycon-pipeline/scripts/lib/marker-complete-step.js']), ['tests/lee-partes.test.js', 'tests/ilegible.test.js']);
  assert.deepStrictEqual(elegir(['skills/tycon-pipeline/scripts/lib/otra-cosa.js']), ['tests/ilegible.test.js'], 'lo que el ayudante no declara no la elige');
  // un ayudante de scripts/tests/lib también cuenta
  assert.deepStrictEqual(elegir(['scripts/lib/familia-uno.js']), ['tests/lee-arnes.test.js', 'tests/ilegible.test.js']);
  // los ayudantes reales declaran las familias que leen
  for (const [ayudante, parte] of [['marker-source.js', 'marker-complete-step.js'], ['pipeline-source.js', 'pipeline-findings.js']]) {
    const texto = fs.readFileSync(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', ayudante), 'utf8');
    assert.ok(tc.laneCovers(texto).some((r) => r.test(`skills/tycon-pipeline/scripts/lib/${parte}`)), `${ayudante} declara ${parte}`);
  }
});

// 🔴 Falla con: el camino corto elige sólo por nombre y por `lane-covers`, y con la lista de código: una suite que lee
//    una carpeta entera sin nombrar el archivo no se elige. El #3063 agrandó una ficha de guides/pieces/ por encima de
//    su tope y pieces-cards.test.js no corrió en la máquina; el rojo salió recién en la cola de merge (T-1831).
test('TestChanged_Lane_SuiteQueLeeLaCarpeta_SeElige @T-1831', () => {
  const sel = require(path.join(RAIZ, 'scripts', 'ci', 'suites-for-change.js'));
  const suites = { diarias: ['lee-fichas', 'lee-hooks', 'ajena'].map((n) => ({ raiz: 'arnes', ruta: `tests/${n}.test.js`, requiere: [] })), semanales: [] };
  const textos = {
    '/r/scripts/tests/lee-fichas.test.js': "for (const f of fs.readdirSync(path.join(ROOT, 'guides', 'pieces'))) leer(f);",
    '/r/scripts/tests/lee-hooks.test.js': "for (const f of fs.readdirSync(path.join(ROOT, 'scripts', 'hooks'))) leer(f);",
    '/r/scripts/tests/ajena.test.js': "require('../lib/otra.js');",
  };
  const carpetas = new Set(['/r/guides/pieces', '/r/scripts/hooks']);
  const elegir = (files, docs) => tc.laneSuites({
    rutas: suites.diarias.map((e) => e.ruta), files, docs, suites, dirs: DIRS, repo: '/r', names: sel.names, ambiguous: null,
    readsFolder: sel.readsTouchedFolder,
    read: (abs) => { if (!(abs in textos)) throw new Error('no se deja leer'); return textos[abs]; },
    exists: (abs) => abs in textos || carpetas.has(abs), isDir: (abs) => carpetas.has(abs),
  });
  assert.deepStrictEqual(elegir([], ['guides/pieces/ci.md']), ['tests/lee-fichas.test.js'], 'una ficha: la suite que lee su carpeta');
  // un archivo de código en la carpeta que lee la elige la CI del pedido, no el camino corto (lo multiplicaba por cinco)
  assert.deepStrictEqual(elegir(['scripts/hooks/x.js'], []), [], 'el código no entra en la regla de las carpetas del camino corto');
  assert.deepStrictEqual(elegir([], ['scripts/hooks/LEEME.md']), ['tests/lee-hooks.test.js'], 'un .md en una carpeta de código, sí');
  assert.deepStrictEqual(elegir(['scripts/lib/y.js'], ['guides/otra.md']), [], 'fuera de las carpetas que leen, nada');
  // la suite real de las fichas, con su texto de verdad
  const real = tc.laneSuites({
    rutas: ['tests/pieces-cards.test.js'], files: [], docs: ['guides/pieces/ci.md'], suites: { diarias: [{ raiz: 'arnes', ruta: 'tests/pieces-cards.test.js', requiere: [] }], semanales: [] },
    dirs: { scriptsDir: path.join(RAIZ, 'scripts'), skillsDir: path.join(RAIZ, 'skills') }, repo: RAIZ, names: sel.names, ambiguous: null, readsFolder: sel.readsTouchedFolder,
    read: (abs) => fs.readFileSync(abs, 'utf8'), exists: (abs) => fs.existsSync(abs), isDir: (abs) => { try { return fs.statSync(abs).isDirectory(); } catch (_) { return false; } },
  });
  assert.deepStrictEqual(real, ['tests/pieces-cards.test.js'], 'tocar una ficha de guides/pieces/ elige pieces-cards.test.js');
});

// 🔴 Falla con: un cambio que agrega un lanzamiento de procesos no elige la suite que revisa todos los lanzamientos (la
//    ventana oculta), y su rojo sale recién en la CI (T-1293).
test('TestChanged_Lane_LoTocadoLanzaProcesos_EligeLaSuiteDeLosLanzamientos (T-1293)', () => {
  const suites = { diarias: [{ raiz: 'arnes', ruta: 'tests/lanzamientos.test.js', requiere: [] }, { raiz: 'arnes', ruta: 'tests/ajena.test.js', requiere: [] }], semanales: [] };
  const textos = {
    '/r/scripts/tests/lanzamientos.test.js': '// lane-covers-launches: recorre todo el árbol\nconst x = 1;',
    '/r/scripts/tests/ajena.test.js': "require('../lib/otra.js');",
    '/r/scripts/lib/lanza.js': "const { spawnSync } = require('child_process');",
    '/r/scripts/lib/quieto.js': 'module.exports = 1;',
  };
  const { names } = require(path.join(RAIZ, 'scripts', 'ci', 'suites-for-change.js'));
  const elegir = (files) => tc.laneSuites({
    rutas: suites.diarias.map((e) => e.ruta), files, suites, dirs: DIRS, repo: '/r', names, ambiguous: null,
    read: (abs) => { if (!(abs in textos)) throw new Error('no se deja leer'); return textos[abs]; },
    exists: (abs) => abs in textos,
  });
  assert.deepStrictEqual(elegir(['scripts/lib/lanza.js']), ['tests/lanzamientos.test.js']);
  assert.deepStrictEqual(elegir(['scripts/lib/quieto.js']), []);
  // un archivo borrado (no se deja leer) no lanza nada
  assert.deepStrictEqual(elegir(['scripts/lib/borrado.js']), []);
  // la suite real de la ventana oculta lo declara
  assert.match(fs.readFileSync(path.join(RAIZ, 'scripts', 'tests', 'hidden-window.test.js'), 'utf8'), /lane-covers-launches/);
});

test('T17 TestChanged_Lane_TodasLasDeLoTocadoSinTope_VerdeConLaCIDeRed (T-1172)', () => {
  const pedidas = [];
  const lane = (run) => (rutas, files) => { pedidas.push({ rutas, files }); return { run }; };
  // con pesos que no entrarían en ningún presupuesto: el carril no los mira y corre todas las de lo tocado
  const d = deps({
    changedFiles: () => ({ files: ['scripts/lib/a.js', 'guides/x.md'] }),
    plan: () => ({ planText: 'RUN\t/r/scripts/tests/a.test.js\nRUN\t/r/scripts/tests/b.test.js\n' }),
    weights: () => ({ default: 900, weights: {} }),
    laneSuites: lane(['tests/a.test.js']),
  });
  const r = tc.runAll({ ...OPTS, lane: true }, d);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepStrictEqual(d.llamadas.runner, [['tests/a.test.js']]);
  assert.deepStrictEqual(pedidas[0].files, ['scripts/lib/a.js'], 'los .md no eligen suites');
  assert.ok(pedidas[0].rutas.includes('tests/b.test.js'), 'elige de la lista del pedido');
  assert.match(r.lines.join('\n'), /las demás las corre la CI del pedido/);
  assert.match(r.lines[r.lines.length - 1], /verde .*de lo tocado.*el resto de las pruebas lo corre la CI del pedido/);
  assert.equal(d.llamadas.gates[0].mode, 'lane');
  assert.equal(d.llamadas.gates[0].left, 0);
  // sin ninguna suite de lo tocado no hay con qué guardar: no medido, sin correr nada
  const vacio = deps({ laneSuites: lane([]) });
  const rv = tc.runAll({ ...OPTS, lane: true }, vacio);
  assert.equal(rv.code, 77);
  assert.match(rv.lines.join('\n'), /ninguna suite del pedido nombra lo tocado/);
  assert.equal(vacio.llamadas.runner.length, 0);
  // un rojo de lo tocado sigue siendo rojo
  const rojo = deps({ laneSuites: lane(['tests/a.test.js']), runPortables: () => ({ code: 1, red: [{ ruta: 'tests/a.test.js', tail: 'falló' }] }) });
  assert.equal(tc.runAll({ ...OPTS, lane: true }, rojo).code, 1);
  // lo que esta máquina no puede medir (una suite ⏭, un banco sin casos en este sistema) lo mide la CI: no saca 3
  const aMedias = deps({
    changedFiles: () => ({ files: ['scripts/lib/a.js', 'scripts/hooks/g.sh'] }),
    benchHooks: () => [{ hook: 'g', script: '${TCG}/scripts/hooks/g.sh' }],
    runBench: () => ({ code: 3, cases: 0 }),
    laneSuites: lane(['tests/a.test.js', 'tests/b.test.js']),
    runPortables: () => ({ code: 0, red: [], notMeasured: ['b.test.js'] }),
  });
  const rm = tc.runAll({ ...OPTS, lane: true }, aMedias);
  assert.equal(rm.code, 0, rm.lines.join('\n'));
  assert.match(rm.lines.join('\n'), /las mide la CI del pedido/);
  assert.match(rm.lines.join('\n'), /lo mide la CI del pedido/);
  // sin ninguna medida en esta máquina: no medido
  const ninguna = deps({ laneSuites: lane(['tests/a.test.js']), runPortables: () => ({ code: 0, red: [], notMeasured: ['a.test.js'] }) });
  assert.equal(tc.runAll({ ...OPTS, lane: true }, ninguna).code, 77);
  // T-1207: el corredor sale 1 («cero no es verde») cuando todas quedaron no medidas (topes con la máquina saturada):
  // no es un rojo de lo tocado. 🔴 mutación: sacar `todasSinMedir` (sale 1 con «el corredor portable»).
  const saturadas = deps({ laneSuites: lane(['tests/a.test.js']), runPortables: () => ({ code: 1, red: [], notMeasured: ['a.test.js'], message: '❌ suites-portables: no se corrió ninguna (todas NO MEDIDAS): cero no es verde' }) });
  // otro rojo del corredor con todas no medidas (la foto de skills/ cambiada) sigue siendo rojo
  const otroRojo = deps({ laneSuites: lane(['tests/a.test.js']), runPortables: () => ({ code: 1, red: [], notMeasured: ['a.test.js'], message: '❌ suites-portables: una suite cambió skills/' }) });
  assert.equal(tc.runAll({ ...OPTS, lane: true }, otroRojo).code, 1);
  const rs = tc.runAll({ ...OPTS, lane: true }, saturadas);
  assert.equal(rs.code, 77, rs.lines.join('\n'));
  assert.doesNotMatch(rs.lines.join('\n'), /❌ el corredor portable/);
  // fuera del camino corto sigue igual: lo no medido queda para la CI y sale 3
  assert.equal(tc.runAll(OPTS, deps({ runPortables: () => ({ code: 0, red: [], notMeasured: ['a.test.js'] }) })).code, 3);
});

// 🔴 mutación: perdonar también lo que «no se reproduce» (medido con otro corredor), perdonar sin juez, o no frenar
//    cuando el juez no decide.
test('T10 TestChangedLane_RojoHeredado_NoFrena @story-10.33 @ac-8 — lo rojo antes del cambio avisa; lo nuevo frena', () => {
  const lane = (run) => () => ({ run });
  const rojas = (...rutas) => () => ({ code: 1, red: rutas.map((ruta) => ({ ruta, tail: 'falló' })) });
  const juez = (respuesta) => {
    const pedidos = [];
    const f = (reds) => { pedidos.push(reds.map((r) => r.ruta)); return respuesta; };
    f.pedidos = pedidos;
    return f;
  };
  // la heredada (foto nocturna) avisa; la que no se reproduce sola sigue frenando; la nueva frena
  const j1 = juez({ code: 1, lines: ['ya estaba rojo en el nocturno'], inherited: [{ ruta: 'tests/a.test.js', measured_on: 'snapshot' }, { ruta: 'tests/b.test.js', measured_on: 'branch-alone' }] });
  const r1 = tc.runAll({ ...OPTS, lane: true }, deps({ laneSuites: lane(['tests/a.test.js', 'tests/b.test.js', 'tests/c.test.js']), runPortables: rojas('tests/a.test.js', 'tests/b.test.js', 'tests/c.test.js'), inheritedReds: j1 }));
  assert.equal(r1.code, 1);
  assert.deepStrictEqual(j1.pedidos, [['tests/a.test.js', 'tests/b.test.js', 'tests/c.test.js']]);
  const t1 = r1.lines.join('\n');
  assert.match(t1, /tests\/a\.test\.js ya estaba roja antes del cambio — avisa, no frena/);
  assert.doesNotMatch(t1, /❌ tests\/a\.test\.js/);
  assert.match(t1, /❌ tests\/b\.test\.js/);
  assert.match(t1, /❌ tests\/c\.test\.js/);
  // sólo heredadas (en la foto o en la base): no frena
  const j2 = juez({ code: 0, lines: [], inherited: [{ ruta: 'tests/a.test.js', measured_on: 'base' }] });
  const r2 = tc.runAll({ ...OPTS, lane: true }, deps({ laneSuites: lane(['tests/a.test.js']), runPortables: rojas('tests/a.test.js'), inheritedReds: j2 }));
  assert.equal(r2.code, 0, r2.lines.join('\n'));
  assert.match(r2.lines.join('\n'), /ya estaba roja antes del cambio/);
  // el juez no decide (2 o 10): el rojo frena como hoy
  for (const code of [2, 10]) {
    const j = juez({ code, lines: ['sin foto'], inherited: [{ ruta: 'tests/a.test.js', measured_on: 'snapshot' }] });
    const r = tc.runAll({ ...OPTS, lane: true }, deps({ laneSuites: lane(['tests/a.test.js']), runPortables: rojas('tests/a.test.js'), inheritedReds: j }));
    assert.equal(r.code, 1, `con el juez en ${code}`);
    assert.match(r.lines.join('\n'), /no decidió/);
  }
  // fuera del camino corto no se llama al juez
  const j4 = juez({ code: 0, lines: [], inherited: [{ ruta: 'tests/a.test.js', measured_on: 'base' }] });
  const r4 = tc.runAll(OPTS, deps({ runPortables: rojas('tests/a.test.js'), inheritedReds: j4 }));
  assert.equal(r4.code, 1);
  assert.deepStrictEqual(j4.pedidos, []);
});

// ── El juez de verdad, con el corredor de verdad, sobre un clon de juguete ──
// tmp-de-la-maquina: la suite de juguete deja un archivo a propósito, en la carpeta temporal que le da el corredor bajo
// prueba: se mira que el juez lo cuente como un caso propio.
/**
 * Un clon de juguete con `origin/main` y una suite, `tests/h.test.js`, que imprime los casos rojos de `casos.txt`. Los
 * módulos que el comando busca en el clon (el juez y el lector de casos) son los de este árbol.
 */
function clonDeJuguete(t, casos) {
  const T = fs.realpathSync(tmpDir(t, 'tc-juez-'));
  const repo = path.join(T, 'repo');
  const poner = (rel, texto) => { const f = path.join(repo, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, texto); };
  const copiar = (rel) => poner(rel, fs.readFileSync(path.join(RAIZ, rel)));
  copiar('scripts/tests/portable-suites.test.sh');
  copiar('scripts/lib/lab-home.js');
  for (const m of ['inherited-reds.js', 'run-suites-json.js']) {
    const rel = `skills/tycon-pipeline/scripts/lib/${m}`;
    poner(rel, `module.exports = require(${JSON.stringify(path.join(RAIZ, rel))});\n`);
  }
  poner('scripts/tests/suites.json', JSON.stringify({ diarias: [{ raiz: 'arnes', ruta: 'tests/h.test.js', requiere: [] }], semanales: [] }));
  poner('scripts/tests/h.test.js', `const fs = require('fs'), path = require('path');
const casos = fs.readFileSync(path.join(__dirname, 'casos.txt'), 'utf8').split('\\n').filter(Boolean);
for (const c of casos) { if (c === 'DEJA') fs.writeFileSync(path.join(require('os').tmpdir(), 'quedo.txt'), 'x'); else console.log('✖ ' + c); }
process.exit(casos.length ? 1 : 0);\n`);
  const conCasos = (l) => poner('scripts/tests/casos.txt', `${l.join('\n')}\n`);
  conCasos(casos);
  const remoto = path.join(T, 'remoto.git');
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', remoto], { env: envGit() });
  git(repo, ['init', '-q', '-b', 'main']);
  git(repo, ['add', '-A']); git(repo, ['commit', '-q', '-m', 'base']);
  git(repo, ['remote', 'add', 'origin', remoto]); git(repo, ['push', '-q', 'origin', 'main']);
  git(repo, ['checkout', '-q', '-b', 'trabajo']);
  return { repo, conCasos, poner };
}
/** Corre el corredor y el juez de verdad sobre el clon: `{ corrida, juicio }`. */
function juzgar(t, repo, extra) {
  const antes = { ...process.env };
  Object.assign(process.env, { TYCON_SUITE_TIMES: 'off', TMPDIR: path.dirname(repo), TEMP: path.dirname(repo), TMP: path.dirname(repo) });
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const d = tc.realDeps(repo, process.env);
    t.after(() => fs.rmSync(d.tmpRoot, { recursive: true, force: true }));
    const corrida = d.runPortables(['tests/h.test.js'], null);
    return { corrida, juicio: d.inheritedReds(corrida.red, extra) };
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in antes)) delete process.env[k];
    Object.assign(process.env, antes);
  }
}
const SIN_BASH_POSIX = process.platform === 'win32' && 'el clon de juguete corre el corredor con el bash de la máquina';
const DOCE = Array.from({ length: 12 }, (_, i) => `caso viejo ${i + 1}`);

// 🔴 mutación: leer la clave `suites` de suites.json (no existe: son `diarias` y `semanales`) → nunca se mide en la base.
test('T10d Lane_RojoDeLaBase_AvisaConElJuezDeVerdad @story-10.33 @ac-8', { skip: SIN_BASH_POSIX }, (t) => {
  const { repo, poner } = clonDeJuguete(t, DOCE);
  poner('otro.txt', 'el cambio no toca la suite\n');
  const { corrida, juicio } = juzgar(t, repo);
  assert.deepStrictEqual(corrida.red.map((r) => r.ruta), ['tests/h.test.js'], corrida.message);
  assert.strictEqual(juicio.code, 0, juicio.lines.join('\n'));
  assert.deepStrictEqual(juicio.inherited, [{ ruta: 'tests/h.test.js', measured_on: 'base' }]);
});

// 🔴 mutación: darle al juez los casos del extracto (los primeros diez) o sin lo que la suite dejó → lo nuevo se perdona.
test('T10e Lane_CasoNuevoDespuesDelDecimo_Frena @story-10.33 @ac-8 — un caso nuevo, o algo que ahora deja, no es heredado', { skip: SIN_BASH_POSIX }, (t) => {
  const { repo, conCasos } = clonDeJuguete(t, DOCE);
  conCasos([...DOCE, 'NUEVO roto por el cambio']);
  let { juicio } = juzgar(t, repo);
  assert.strictEqual(juicio.code, 1, juicio.lines.join('\n'));
  assert.deepStrictEqual(juicio.inherited, []);
  assert.match(juicio.lines.join('\n'), /NUEVO roto por el cambio/);
  conCasos([...DOCE, 'DEJA']);
  ({ juicio } = juzgar(t, repo));
  assert.strictEqual(juicio.code, 1, juicio.lines.join('\n'));
  assert.match(juicio.lines.join('\n'), /deja algo en su carpeta temporal/);
});

// 🔴 mutación: dar por heredado lo que main tiene verde, o lo que en main no se pudo medir.
test('T10j Lane_MainVerdeOSinRespuesta_Frena @story-10.33 @ac-8 — con el juez de verdad, sin perdonar nada', { skip: SIN_BASH_POSIX }, (t) => {
  const frena = (repo) => {
    const { corrida, juicio } = juzgar(t, repo);
    assert.deepStrictEqual(corrida.red.map((r) => r.ruta), ['tests/h.test.js'], corrida.message);
    const r = tc.runAll({ ...OPTS, lane: true }, deps({ laneSuites: () => ({ run: ['tests/h.test.js'] }), runPortables: () => corrida, inheritedReds: () => juicio }));
    assert.strictEqual(r.code, 1, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /❌ tests\/h\.test\.js/);
    return juicio;
  };
  // main la tiene verde
  const verde = clonDeJuguete(t, []);
  verde.conCasos(['roto por el cambio']);
  assert.deepStrictEqual(frena(verde.repo).inherited, []);
  // main la tiene roja, pero no hay de dónde leer main
  const sinMain = clonDeJuguete(t, DOCE);
  sinMain.poner('otro.txt', 'x\n');
  git(sinMain.repo, ['remote', 'remove', 'origin']);
  git(sinMain.repo, ['branch', '-D', 'main']);
  const j = frena(sinMain.repo);
  assert.deepStrictEqual(j.inherited, []);
  assert.notStrictEqual(j.code, 0, j.lines.join('\n'));
});

// 🔴 mutación: callar las no medidas, o seguir sin la salida entera o sin el lector de casos → se perdona sin saber.
test('T10f Lane_SinSaberlo_NoPerdona @story-10.33 @ac-8 — suites sin medir, sin la salida entera o sin el lector de casos', { skip: SIN_BASH_POSIX }, (t) => {
  const { repo, poner } = clonDeJuguete(t, DOCE);
  poner('otro.txt', 'x\n');
  const conSinMedir = juzgar(t, repo, { notMeasured: ['z.test.js'] }).juicio;
  assert.strictEqual(conSinMedir.code, 2, conSinMedir.lines.join('\n'));
  const d = tc.realDeps(repo, process.env);
  t.after(() => fs.rmSync(d.tmpRoot, { recursive: true, force: true }));
  const sinSalida = d.inheritedReds([{ ruta: 'tests/h.test.js', tail: '✖ caso viejo 1' }]);
  assert.notStrictEqual(sinSalida.code, 0);
  assert.match(sinSalida.lines.join('\n'), /tests\/h\.test\.js: no tengo su salida entera/);
  poner('skills/tycon-pipeline/scripts/lib/run-suites-json.js', "throw new Error('roto');\n");
  delete require.cache[path.join(repo, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'run-suites-json.js')];
  const sinLector = d.inheritedReds([{ ruta: 'tests/h.test.js', tail: 'x', salida: '✖ caso viejo 1' }]);
  assert.strictEqual(sinLector.code, 10);
  assert.match(sinLector.lines.join('\n'), /roto/);
});

// 🔴 mutación: que runAll no le pase al juez las no medidas del corredor.
test('T10g Lane_ElJuezRecibeLasNoMedidas @story-10.33 @ac-8', () => {
  let extra = null;
  tc.runAll({ ...OPTS, lane: true }, deps({
    laneSuites: () => ({ run: ['tests/a.test.js', 'tests/b.test.js'] }),
    runPortables: () => ({ code: 1, red: [{ ruta: 'tests/a.test.js', tail: 'falló' }], notMeasured: ['b.test.js'] }),
    inheritedReds: (_, e) => { extra = e; return { code: 2, lines: [], inherited: [] }; },
  }));
  assert.deepStrictEqual(extra, { notMeasured: ['b.test.js'] });
});

// 🔴 mutación: lanzar las reglas del repo con la carpeta temporal de la máquina o con las marcas de la sesión.
test('T10h Reglas_ConSuCarpetaYSinMarcas @story-10.33 @ac-1 @ac-2 @ac-4', (t) => {
  const repo = fs.realpathSync(tmpDir(t, 'tc-reglas-'));
  const regla = tc.REPO_RULES[0];
  fs.mkdirSync(path.join(repo, path.dirname(regla)), { recursive: true });
  fs.writeFileSync(path.join(repo, 'scripts', 'tests', 'suites.json'), JSON.stringify({ diarias: [], semanales: [] }));
  const informe = path.join(repo, 'informe.json');
  const cuerpo = `require('fs').writeFileSync(${JSON.stringify(informe)}, JSON.stringify({ tmp: require('os').tmpdir(), marca: process.env.CLAUDE_CODE_SESSION_ID || null }));\n`;
  fs.writeFileSync(path.join(repo, regla), cuerpo);
  const d = tc.realDeps(repo, { ...process.env, CLAUDE_CODE_SESSION_ID: '1' });
  const r = d.runRules();
  assert.strictEqual(r.code, 0, r.tail);
  const v = JSON.parse(fs.readFileSync(informe, 'utf8'));
  assert.strictEqual(v.marca, null);
  assert.ok(v.tmp.startsWith(fs.realpathSync(d.tmpRoot) + path.sep) || v.tmp.startsWith(d.tmpRoot + path.sep), v.tmp);
  assert.ok(!fs.existsSync(v.tmp), 'se borra al terminar');
  fs.writeFileSync(path.join(repo, regla), `${cuerpo}require('fs').writeFileSync(require('path').join(require('os').tmpdir(), 'quedo.txt'), 'x');\n`);
  const sucia = d.runRules();
  assert.strictEqual(sucia.code, 1);
  assert.match(sucia.tail, /dejó 1 entradas en su carpeta temporal: quedo\.txt/);
  fs.rmSync(d.tmpRoot, { recursive: true, force: true });
});

// 🔴 mutación: callar la carpeta de una regla que no se pudo borrar, o dejar sin motivo la regla que no se pudo lanzar.
test('T10i Reglas_LoQueNoSePudo_SeDice @story-10.33 @ac-3', { skip: (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) && 'chmod no impide borrar acá' }, (t) => {
  const repo = fs.realpathSync(tmpDir(t, 'tc-reglas-'));
  const regla = tc.REPO_RULES[0];
  fs.mkdirSync(path.join(repo, path.dirname(regla)), { recursive: true });
  fs.writeFileSync(path.join(repo, 'scripts', 'tests', 'suites.json'), JSON.stringify({ diarias: [], semanales: [] }));
  fs.writeFileSync(path.join(repo, regla), "require('fs').chmodSync(require('path').dirname(require('os').tmpdir()), 0o500);\n");
  const d = tc.realDeps(repo, process.env);
  t.after(() => { fs.chmodSync(d.tmpRoot, 0o700); fs.rmSync(d.tmpRoot, { recursive: true, force: true }); });
  const r = d.runRules();
  assert.strictEqual(r.code, 0, r.tail);
  assert.match(r.notes.join('\n'), /no pude borrar la carpeta temporal de .*(EACCES|EPERM)/);
  fs.chmodSync(d.tmpRoot, 0o700);
  const roto = tc.realDeps(path.join(repo), process.env);
  t.after(() => fs.rmSync(roto.tmpRoot, { recursive: true, force: true }));
  const bin = process.execPath;
  process.execPath = path.join(repo, 'no-hay-node');
  try {
    const sinLanzar = roto.runRules();
    assert.strictEqual(sinLanzar.code, 1);
    assert.match(sinLanzar.tail, /no pude lanzarla: .*ENOENT/);
  } finally { process.execPath = bin; }
});

test('T18 TestChanged_Lane_NoVaConTopeNiConElEmpuje (T-1172)', () => {
  assert.deepStrictEqual(tc.parseArgs(['--lane']), { ok: true, opts: { base: 'origin/main', budget: 120, repo: null, prePush: false, lane: true, all: false } });
  assert.match(tc.parseArgs(['--all']).error, /--all va con --lane/);
  assert.strictEqual(tc.parseArgs(['--lane', '--all']).opts.all, true);
  assert.match(tc.parseArgs(['--lane', '--budget', '600']).error, /--lane .*--budget/);
  assert.match(tc.parseArgs(['--pre-push', '--lane']).error, /--lane .*--pre-push/);
});

test('T19 TestChanged_MismoNodeQueLosGanchos (T-1231)', (t) => {
  // con Node propio del arnés y otro en el PATH: se vuelve a lanzar con el del arnés
  const casa = tmpDir(t, 'tc-node-');
  const bin = require(path.join(RAIZ, 'scripts', 'lib', 'node-floor.js')).harnessBin({ TYCON_HOME: casa });
  const env = { TYCON_HOME: casa };
  const igual = (p) => p;
  assert.deepStrictEqual(tc.harnessNodeChoice({ env, execPath: '/opt/homebrew/bin/node', realpath: igual, exists: () => true }), { relaunch: bin });
  // ya corre con ese (por el enlace `current`): sigue acá
  const real = (p) => (p === bin ? '/v24/bin/node' : p);
  assert.strictEqual(tc.harnessNodeChoice({ env, execPath: '/v24/bin/node', realpath: real, exists: () => true }), null);
  // sin Node propio (la CI): corre con el que arrancó
  assert.strictEqual(tc.harnessNodeChoice({ env, execPath: '/opt/homebrew/bin/node', realpath: igual, exists: () => false }), null);
  // la carpeta de este Node va primera en el PATH de los hijos, sin repetirse
  const d = path.dirname('/v24/bin/node');
  const out = tc.sameNodeFirst({ PATH: ['/opt/homebrew/bin', d, '/usr/bin'].join(path.delimiter), X: '1' }, '/v24/bin/node');
  assert.strictEqual(out.PATH, [d, '/opt/homebrew/bin', '/usr/bin'].join(path.delimiter));
  assert.strictEqual(out.X, '1');
  // el corredor portable recibe el mismo Node que corre el comando
  const re = tc.runnerEnv({ PATH: '/opt/homebrew/bin', HOME: casa }, { only: ['a.test.js'] });
  assert.strictEqual(re.PATH.split(path.delimiter)[0], path.dirname(process.execPath));
});

// T-1446: de 129 suites del camino corto salió roja una sola, de azar, y hubo que repetir las 129 (~25 min) para guardar.
// 🔴 mutación: sin lo anotado, la segunda ejecución corre todas; dando por verde lo que el corredor no nombró, o usando
//    lo anotado con otra huella, se guarda algo que no se midió con lo tocado de ahora.
test('T20 TestChanged_Lane_DespuesDeUnRojo_RepiteSoloLasQueFaltan (T-1446)', () => {
  const lane = () => ({ run: ['tests/a.test.js', 'tests/b.test.js', 'tests/c.test.js'] });
  const store = { rec: null, fp: 'huella-1', clock: 1000000 };
  const record = { fingerprint: () => store.fp, read: () => store.rec, write: (r) => { store.rec = r; }, clear: () => { store.rec = null; } };
  const make = (runPortables) => deps({ laneSuites: lane, laneRecord: record, now: () => store.clock, runPortables });
  // la primera: b en rojo; a y c, nombradas en verde por el corredor
  const first = make((only) => ({ code: 1, green: only.filter((s) => s !== 'tests/b.test.js'), red: [{ ruta: 'tests/b.test.js', tail: 'falló por tiempos' }] }));
  const r1 = tc.runAll({ ...OPTS, lane: true }, first);
  assert.equal(r1.code, 1, r1.lines.join('\n'));
  assert.deepStrictEqual(store.rec, { fingerprint: 'huella-1', at: 1000000, green: ['tests/a.test.js', 'tests/c.test.js'], again: ['tests/b.test.js'], skipped: [] });
  assert.match(r1.lines.join('\n'), /la próxima ejecución repite sólo las 1 que faltan/);
  // la segunda, con lo mismo tocado: corre sólo b, y con b en verde sale 0 y borra lo anotado
  store.clock += 60000;
  const second = make((only) => { second.llamadas.runner.push(only); return { code: 0, green: only, red: [] }; });
  const r2 = tc.runAll({ ...OPTS, lane: true }, second);
  assert.deepStrictEqual(second.llamadas.runner, [['tests/b.test.js']]);
  assert.equal(r2.code, 0, r2.lines.join('\n'));
  assert.match(r2.lines.join('\n'), /repito sólo las 1 que no quedaron en verde; las 2 verdes de esa ejecución valen/);
  assert.match(r2.lines.at(-1), /1 suite\(s\) de lo tocado repetida\(s\) y 2 que ya estaban en verde con lo mismo tocado/);
  assert.strictEqual(store.rec, null);
  assert.strictEqual(second.llamadas.gates.at(-1).kept, 2);
  // sigue roja: sale 1 y lo anotado conserva las verdes de antes
  store.rec = { fingerprint: 'huella-1', at: store.clock, green: ['tests/a.test.js', 'tests/c.test.js'], again: ['tests/b.test.js'] };
  const still = make(() => ({ code: 1, green: [], red: [{ ruta: 'tests/b.test.js', tail: 'falló de nuevo' }] }));
  assert.equal(tc.runAll({ ...OPTS, lane: true }, still).code, 1);
  assert.deepStrictEqual(store.rec.green, ['tests/a.test.js', 'tests/c.test.js']);
  // lo tocado cambió (otra huella): corre las tres
  store.fp = 'huella-2';
  const changed = make((only) => { changed.llamadas.runner.push(only); return { code: 0, green: only, red: [] }; });
  assert.equal(tc.runAll({ ...OPTS, lane: true }, changed).code, 0);
  assert.strictEqual(changed.llamadas.runner[0].length, 3);
  // con --all, o con lo anotado vencido, también las tres
  store.fp = 'huella-1';
  for (const [opts, at] of [[{ all: true }, store.clock], [{}, store.clock - tc.LANE_RECORD_MAX_MS]]) {
    store.rec = { fingerprint: 'huella-1', at, green: ['tests/a.test.js', 'tests/c.test.js'], again: ['tests/b.test.js'] };
    const all = make((only) => { all.llamadas.runner.push(only); return { code: 0, green: only, red: [] }; });
    assert.equal(tc.runAll({ ...OPTS, lane: true, ...opts }, all).code, 0);
    assert.strictEqual(all.llamadas.runner[0].length, 3, JSON.stringify(opts));
  }
  // una suite que el corredor no nombró en verde no se anota como verde: se repite
  store.rec = null;
  const quiet = make(() => ({ code: 1, green: ['tests/a.test.js'], red: [{ ruta: 'tests/b.test.js', tail: 'x' }] }));
  tc.runAll({ ...OPTS, lane: true }, quiet);
  assert.deepStrictEqual(store.rec.again, ['tests/b.test.js', 'tests/c.test.js']);
  // cortado, o con el corredor caído sin nombrar rojas, no se anota nada
  store.rec = null;
  const down = make(() => ({ code: 1, green: ['tests/a.test.js'], red: [], message: 'el corredor se cayó' }));
  assert.equal(tc.runAll({ ...OPTS, lane: true }, down).code, 1);
  assert.strictEqual(store.rec, null);
  // la que esta máquina no pudo medir en la ejecución entera queda para la CI, como siempre, y no se repite
  store.rec = null;
  const skips = make(() => ({ code: 1, green: ['tests/a.test.js'], notMeasured: ['c.test.js'], red: [{ ruta: 'tests/b.test.js', tail: 'x' }] }));
  tc.runAll({ ...OPTS, lane: true }, skips);
  assert.deepStrictEqual([store.rec.again, store.rec.skipped], [['tests/b.test.js'], ['tests/c.test.js']]);
  // en la repetición, la que antes dio rojo y ahora no se puede medir no da verde: no medido (revisión de Fable)
  const unmeasured = make(() => ({ code: 0, green: [], red: [], notMeasured: ['b.test.js'] }));
  const ru = tc.runAll({ ...OPTS, lane: true }, unmeasured);
  assert.equal(ru.code, 77, ru.lines.join('\n'));
  assert.match(ru.lines.at(-1), /no pudo medir 1 de las que se repetían/);
  // si lo anotado no se puede borrar, no queda valiendo: se pisa con uno vacío y se dice (revisor de fallas silenciosas)
  store.rec = { fingerprint: 'huella-1', at: store.clock, green: ['tests/a.test.js', 'tests/c.test.js'], again: ['tests/b.test.js'], skipped: [] };
  const stuck = deps({ laneSuites: lane, now: () => store.clock, runPortables: () => ({ code: 1, green: [], red: [{ ruta: 'tests/a.test.js', tail: 'x' }, { ruta: 'tests/b.test.js', tail: 'x' }, { ruta: 'tests/c.test.js', tail: 'x' }] }),
    laneRecord: { ...record, clear: () => { throw Object.assign(new Error('sin permiso'), { code: 'EACCES' }); } } });
  const rs = tc.runAll({ ...OPTS, lane: true, all: true }, stuck);
  assert.equal(rs.code, 1);
  assert.deepStrictEqual(store.rec, {});
  assert.match(rs.lines.join('\n'), /no pude anotar lo de esta ejecución \(EACCES\): la próxima corre todas/);
  assert.strictEqual(tc.laneRetry({ record: {}, fingerprint: 'huella-1', suites: ['tests/a.test.js'], now: store.clock }), null);
  // lo anotado que no cuadra con las suites de hoy no sirve
  assert.strictEqual(tc.laneRetry({ record: { fingerprint: 'h', at: 5, green: ['x'], again: ['y'] }, fingerprint: 'h', suites: ['x', 'y', 'z'], now: 6 }), null);
  assert.strictEqual(tc.laneRetry({ record: { fingerprint: 'h', at: 5, green: ['x'], again: ['x'] }, fingerprint: 'h', suites: ['x'], now: 6 }), null);
  assert.strictEqual(tc.laneRetry({ record: { fingerprint: 'h', at: 5, green: ['x'], again: ['y'] }, fingerprint: null, suites: ['x', 'y'], now: 6 }), null);
  // el corredor de verdad nombra sus verdes
  assert.deepStrictEqual(tc.readRunner('✅ a.test.js (1 s)\n❌ b.test.js — rojo\n', ['tests/a.test.js', 'tests/b.test.js']).green, ['tests/a.test.js']);
});
