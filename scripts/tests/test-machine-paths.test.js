'use strict';
/**
 * test-machine-paths.test.js — una prueba que queda en el repo del proyecto no carga nada de esta máquina ni del arnés.
 *
 * QUÉ EVITA. El pipeline escribe pruebas que quedan en el repo del proyecto (la evidencia de una capa de la maqueta, por
 * ejemplo). Si una de ellas carga un ayudante desde la carpeta del arnés o desde una ruta de la máquina
 * (`/home/<persona>/.tycon/harness/…`), pasa en esa máquina y en la CI del proyecto da `Cannot find module`: la suite
 * queda roja y el despliegue no sale. `scripts/ci/check-test-machine-paths.js` lo frena en el commit; el ayudante se
 * copia al repo con `qa-guide.js vendor-layer-probe`.
 *
 *   T1 · Frena_LaPruebaQueCargaDelArnes: un `require` de la ruta absoluta del arnés en un `*.spec.js` preparado frena,
 *        y la salida dice archivo, renglón y cómo copiar el ayudante.
 *   T2 · Frena_RutasDeMaquinaYDelArnes: `/Users/…`, `C:\Users\…`, `~/.tycon/harness/…` en un `import` o en un texto
 *        armado con `path.join`, en una prueba; y no frena lo que no es una ruta de máquina (`/src/…` de Vite, una ruta
 *        relativa, un archivo que no es de prueba, un renglón que no se agrega).
 *   T3 · NoAplica_EnElRepoDelArnes: el repo del arnés prueba sus propias rutas: ahí no frena.
 *   T4 · ElFrenoDelCommit_LoCorre: el freno de commit global corre el control y rechaza el commit; con la emergencia
 *        firmada, pasa y la gasta.
 *   T5 · ElPortonDeCI_LoCorre (A428): el portón de CI del proyecto (tycon-ci-gate.js) corre el control sobre lo que el
 *        pedido agrega y frena; en el pre-commit no (ahí lo corre el freno de commit global, y saldría dos veces).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const CHK = path.join(RAIZ, 'scripts', 'ci', 'check-test-machine-paths.js');
// las rutas de máquina de los casos se arman acá: escritas enteras, el freno de publicación las frena en el repo público
const CASA = ['', 'home', 'persona'].join('/');
const MAC = ['', 'Users', 'persona'].join('/');
const WIN = ['C:', 'Users', 'persona'].join('\\\\');
const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

// fechas fijas y sin mantenimiento automático: los commits del laboratorio dan siempre lo mismo
const ENV_GIT = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-12-02T00:00:00Z', GIT_COMMITTER_DATE: '2026-12-02T00:00:00Z' };
function git(cwd, args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', ...args], { cwd, encoding: 'utf8', env: ENV_GIT });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}
/** Un repo con un commit base; `poner` escribe y prepara archivos. */
function repo() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tmp-paths-'));
  dirs.push(d);
  git(d, ['init', '-q', '-b', 'main']);
  git(d, ['config', 'user.email', 'lab@example.invalid']); git(d, ['config', 'user.name', 'lab']);
  fs.writeFileSync(path.join(d, 'README.md'), '# x\n');
  git(d, ['add', '-A']); git(d, ['-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'base']);
  return d;
}
function poner(d, archivos) {
  for (const [f, t] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
    fs.writeFileSync(path.join(d, f), t);
  }
  git(d, ['add', '-A']);
}
const correr = (d) => spawnSync(process.execPath, [CHK, '--staged', '--repo', d], { encoding: 'utf8' });

test('T1 Frena_LaPruebaQueCargaDelArnes', () => {
  const d = repo();
  poner(d, { 'tests/unit/capa.spec.js': [
    "const requerir = globalThis.process.getBuiltinModule('node:module').createRequire(import.meta.url)",
    `const lp = requerir('${CASA}/.tycon/harness/skills/tycon-pipeline/scripts/lib/layer-probe.js')`,
    '',
  ].join('\n') });
  const r = correr(d);
  assert.strictEqual(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /tests\/unit\/capa\.spec\.js:2/);
  assert.match(r.stderr, /vendor-layer-probe --to/, 'dice cómo copiar el ayudante al repo');
});

test('T2 Frena_RutasDeMaquinaYDelArnes', () => {
  const frenan = {
    'test/a.test.ts': `import lp from '${MAC}/.tycon/harness/skills/x.js'\n`,
    'e2e/b.spec.mjs': `const lp = require('${WIN}\\\\x.js')\n`,
    'src/__tests__/c.test.js': "const p = path.join(os.homedir(), '.tycon/harness/skills/tycon-pipeline/scripts/lib/layer-probe.js')\n",
    'tests/d.spec.js': "const lp = await import('~/.claude/agent-skills/skills/x.js')\n",
    'cypress/e2e/capa.cy.tsx': `const lp = require('${CASA}/x/layer-probe.js')\n`,
    'src/capa_test.js': `import lp from '${MAC}/x/layer-probe.js'\n`,
    // lo que arma createRequire, con el nombre que sea
    'tests/requerir.spec.js': `const lp = requerir('${CASA}/x/layer-probe.js')\n`,
  };
  for (const [f, t] of Object.entries(frenan)) {
    const d = repo();
    poner(d, { [f]: t });
    const r = correr(d);
    assert.strictEqual(r.status, 1, `${f}: ${r.stdout}${r.stderr}`);
  }
  const d = repo();
  poner(d, {
    'tests/vite.spec.js': "import x from '/src/components/X.vue'\nimport lp from './utils/layer-probe.js'\n",
    // el alias de la raíz de Nuxt, Vite o Remix no es la casa
    'tests/nuxt.spec.ts': "import Foo from '~/components/Foo.vue'\n",
    // una ruta de máquina como dato, no como lo que se carga
    'tests/datos.test.js': `expect(require('path').basename('${CASA}/f.txt')).toBe('f.txt')\nrequest(require('../app')).get('/home/feed')\n`,
    // un comentario con el comando que imprime el propio control
    'tests/comentario.spec.js': `// node "${CASA}/.tycon/harness/skills/tycon-pipeline/scripts/qa-guide.js" vendor-layer-probe\n`,
    // un nombre o una URL como texto (no la del repo público: ésa sólo va en los archivos con su excepción)
    'tests/texto.spec.js': "expect(url).toBe('https://github.com/acme/arnes-de-ejemplo')\nexpect(msg).toContain('~/.tycon/harness')\n",
    // una función que se llama parecido a require no carga nada
    'tests/auth.spec.js': `requireAuth('${CASA}/x')\n`,
    'src/config.js': `const lp = require('${CASA}/.tycon/harness/x.js')\n`,
    'docs/guia.md': `require('${CASA}/.tycon/harness/x.js')\n`,
  });
  const r = correr(d);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  // un renglón que ya estaba no se mira: sólo lo que el commit agrega
  const v = repo();
  poner(v, { 'tests/viejo.spec.js': `const lp = require('${CASA}/.tycon/harness/x.js')\n` });
  git(v, ['-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'viejo']);
  poner(v, { 'tests/viejo.spec.js': `const lp = require('${CASA}/.tycon/harness/x.js')\n// otro renglón\n` });
  assert.strictEqual(correr(v).status, 0);
});

test('T2b UnaComillaSinCerrar_NoCuelgaElCommit', () => {
  const d = repo();
  poner(d, { 'tests/raro.spec.js': `const s = '${'\\\\'.repeat(60)}\n` });
  // con el tope del proceso, no con el reloj: colgado, spawnSync lo corta y el estado sale null
  const r = spawnSync(process.execPath, [CHK, '--staged', '--repo', d], { encoding: 'utf8', timeout: 5000 });
  assert.strictEqual(r.status, 0, `se colgó o falló: ${r.signal || ''} ${r.stdout}${r.stderr}`);
});

test('T3 NoAplica_EnElRepoDelArnes', () => {
  const d = repo();
  poner(d, { 'scripts/install-tycon-hooks.sh': '#!/usr/bin/env bash\n', 'scripts/tests/x.test.js': "const p = path.join(HOME, '.tycon/harness/x.js')\n" });
  const r = correr(d);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});

test('T4 ElFrenoDelCommit_LoCorre', () => {
  const d = repo();
  const hooks = fs.mkdtempSync(path.join(os.tmpdir(), 'tmp-paths-hooks-'));
  dirs.push(hooks);
  fs.copyFileSync(path.join(RAIZ, 'scripts', 'hooks', 'git-pre-commit-global.sh'), path.join(hooks, 'pre-commit'));
  fs.chmodSync(path.join(hooks, 'pre-commit'), 0o755);
  // el arnés de la prueba: el control de verdad, y una emergencia de mentira que anota cómo la llamaron
  const arnes = fs.mkdtempSync(path.join(os.tmpdir(), 'tmp-paths-arnes-'));
  dirs.push(arnes);
  fs.mkdirSync(path.join(arnes, 'scripts', 'ci'), { recursive: true });
  fs.mkdirSync(path.join(arnes, 'scripts', 'lib'), { recursive: true });
  fs.copyFileSync(CHK, path.join(arnes, 'scripts', 'ci', 'check-test-machine-paths.js'));
  fs.copyFileSync(path.join(RAIZ, 'scripts', 'lib', 'clean-git-env.js'), path.join(arnes, 'scripts', 'lib', 'clean-git-env.js'));
  fs.writeFileSync(path.join(arnes, 'scripts', 'lib', 'harness-sign.js'),
    "require('fs').appendFileSync(process.env.SIGN_LOG, `${process.argv[2]}\\n`); process.exit(process.env.HAS_PERMIT === '1' ? 0 : 1);\n");
  poner(d, { 'tests/capa.spec.js': `const lp = require('${CASA}/.tycon/harness/skills/tycon-pipeline/scripts/lib/layer-probe.js')\n` });
  const log = path.join(arnes, 'sign.log');
  const commit = (permiso) => spawnSync('git', ['-c', 'maintenance.auto=false', '-c', `core.hooksPath=${hooks}`, 'commit', '-q', '-m', 'capa'], {
    cwd: d, encoding: 'utf8',
    env: { ...ENV_GIT, TYCON_GUIDES_DIR: arnes, SIGN_LOG: log, HAS_PERMIT: permiso },
  });
  let r = commit('0');
  assert.notStrictEqual(r.status, 0, 'sin emergencia, el commit no se crea');
  assert.match(r.stderr, /tests\/capa\.spec\.js:1/);
  r = commit('1');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(log, 'utf8'), /consume-commit/, 'con la emergencia firmada pasa, y la gasta');
});

test('T5 ElPortonDeCI_LoCorre', () => {
  const gate = require(path.join(RAIZ, 'scripts', 'ci', 'tycon-ci-gate.js'));
  const d = repo();
  const base = git(d, ['rev-parse', 'HEAD']).trim();
  poner(d, { 'tests/capa.spec.js': `const lp = require('${CASA}/.tycon/harness/skills/tycon-pipeline/scripts/lib/layer-probe.js')\n` });
  git(d, ['-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'capa']);
  const r = gate.revisar({ repo: d, base, hoy: '2026-12-02' });
  const h = (r.hallazgos || []).filter((x) => x.regla === 'prueba-con-ruta-de-maquina');
  assert.strictEqual(h.length, 1, JSON.stringify(r.hallazgos));
  assert.strictEqual(h[0].archivo, 'tests/capa.spec.js');
  assert.match(h[0].mensaje, /vendor-layer-probe --to/);
  assert.deepStrictEqual((r.verificacion || []).filter((v) => v.chequeo === 'pruebas-sin-rutas-de-maquina').map((v) => v.nivel), ['verificado-por-el-servidor']);
  // un texto del pedido con órdenes para el registro de la CI sale desarmado
  const o = repo();
  const baseO = git(o, ['rev-parse', 'HEAD']).trim();
  poner(o, { 'tests/orden.spec.js': `const lp = require('${CASA}/x.js') // ##vso[task.setvariable variable=x]1\n` });
  git(o, ['-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'orden']);
  const ho = gate.revisar({ repo: o, base: baseO, hoy: '2026-12-02' }).hallazgos.filter((x) => x.regla === 'prueba-con-ruta-de-maquina');
  assert.strictEqual(ho.length, 1);
  assert.doesNotMatch(ho[0].mensaje, /##vso/);
  // con una base que el clon no tiene: no medido, con el porqué, y un aviso propio (no el de las historias)
  const nm = gate.revisar({ repo: o, base: '0123456789abcdef0123456789abcdef01234567', hoy: '2026-12-02' });
  const v = (nm.verificacion || []).filter((x) => x.chequeo === 'pruebas-sin-rutas-de-maquina');
  assert.ok(nm.error || (v.length === 1 && v[0].nivel === 'no-medido' && v[0].detalle), JSON.stringify(nm.verificacion));
  // por línea de comando sale distinto de 0
  const cli = spawnSync(process.execPath, [path.join(RAIZ, 'scripts', 'ci', 'tycon-ci-gate.js'), '--repo', d, '--base', base], { encoding: 'utf8', env: ENV_GIT });
  assert.notStrictEqual(cli.status, 0, cli.stdout + cli.stderr);
  assert.match(cli.stdout + cli.stderr, /tests\/capa\.spec\.js/);
  // en el pre-commit no corre: lo corre el freno de commit global
  const p = repo();
  poner(p, { 'tests/capa.spec.js': `const lp = require('${CASA}/.tycon/harness/x.js')\n` });
  const s = gate.revisar({ repo: p, staged: true, hoy: '2026-12-02' });
  assert.deepStrictEqual((s.hallazgos || []).filter((x) => x.regla === 'prueba-con-ruta-de-maquina'), []);
  // un pedido limpio no frena
  const l = repo();
  const baseL = git(l, ['rev-parse', 'HEAD']).trim();
  poner(l, { 'tests/capa.spec.js': "const lp = require('./utils/layer-probe.js')\n" });
  git(l, ['-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'capa']);
  assert.deepStrictEqual((gate.revisar({ repo: l, base: baseL, hoy: '2026-12-02' }).hallazgos || []).filter((x) => x.regla === 'prueba-con-ruta-de-maquina'), []);
});
