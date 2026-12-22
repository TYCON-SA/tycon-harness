'use strict';
/**
 * brake-windows-case.test.js — un freno que entra o cambia trae su caso de Windows con una ruta del bash de Git
 * (scripts/ci/check-brake-windows-case.js, historia 10.25, criterio 31).
 *
 * Sobre un repo de git de juguete con su lista de ganchos y sus casos del banco: el pedido que cambia un freno sin un
 * caso `/c/…` que corra en Windows es rojo y lo nombra; con el caso, verde; uno que cambia el freno de producción (todos
 * sus «debe frenar» sólo `darwin`) pasa y queda listado aparte; sin rango mira todos y lo dice. Además, qué cuenta como
 * caso (la variable del banco o la ruta escrita, en un caso que corre en Windows) y que el árbol real se lee entero.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const SCRIPT = path.join(ROOT, 'scripts', 'ci', 'check-brake-windows-case.js');
const B = require(SCRIPT);

const LIST = {
  hooks: [
    { event: 'PreToolUse', matcher: 'Bash', spec: '@tcg:sin-caso-guard.js', effect: 'blocks' },
    { event: 'PreToolUse', matcher: 'Bash', spec: '@tcg:con-caso-guard.js', effect: 'blocks' },
    { event: 'SessionStart', matcher: '', spec: '@tcg:un-aviso.js', effect: 'notifies' },
  ],
};
const bloque = (script, cases) => ({ hook: script, script: `\${TCG}/scripts/hooks/${script}`, event: 'PreToolUse', cases });
const CASES = {
  hooks: [
    bloque('sin-caso-guard.js', [
      { id: 'frena-nativo', type: 'must-block', stdin: { cwd: '${FIXTURE}' } },
      // la forma del bash de Git, pero declarada sólo para Linux: no corre en Windows y no cuenta
      { id: 'frena-msys-en-linux', type: 'must-block', so: ['linux'], stdin: { cwd: '${FIXTURE_MSYS}' } },
    ]),
    bloque('con-caso-guard.js', [
      { id: 'frena-msys', type: 'must-block', so: ['win32'], stdin: { cwd: '${FIXTURE_MSYS}' } },
      { id: 'pasa-msys', type: 'must-not-block', so: ['win32'], stdin: { cwd: '${FIXTURE_MSYS}/otra' } },
    ]),
    bloque('prod-guard.js', [
      { id: 'frena-prod', type: 'must-block', so: ['darwin'], stdin: { cwd: '${FIXTURE}' } },
    ]),
  ],
};

function toyRepo(t) {
  const casa = casaDePrueba('brake-windows-case');
  t.after(() => casa.limpiar());
  const repo = path.join(casa.dir, 'repo');
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
  put('scripts/setup/hooks-list.json', JSON.stringify(LIST, null, 2));
  put('scripts/controls-bench/cases/hooks/10-juguete.json', JSON.stringify(CASES, null, 2));
  for (const g of ['sin-caso-guard.js', 'con-caso-guard.js', 'un-aviso.js', 'prod-guard.js']) put(`scripts/hooks/${g}`, '// v1\n');
  const env = { ...casa.env, GIT_AUTHOR_DATE: '2026-12-21T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-21T12:00:00Z' };
  const git = (...a) => {
    const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-C', repo, ...a], { encoding: 'utf8', env, windowsHide: true });
    assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  // cada pedido sale de la base, en su rama: devuelve el rango que la CI le pasaría
  const pedido = (rama, cambios) => {
    git('checkout', '-q', '-b', rama, base);
    for (const [rel, text] of Object.entries(cambios)) put(rel, text);
    git('add', '-A');
    git('commit', '-qm', rama);
    return `${base}...${git('rev-parse', 'HEAD')}`;
  };
  const run = (...a) => spawnSync(process.execPath, [SCRIPT, '--root', repo, ...a], { encoding: 'utf8', env, windowsHide: true });
  return { pedido, run };
}

test('T30 ControlCasoWindows_FrenoCambiadoSinCaso_Rojo @story-10.25 @ac-31', (t) => {
  const { pedido, run } = toyRepo(t);

  // el pedido que cambia un freno sin un caso /c/ que corra en Windows: rojo, nombrando el freno
  const sinCaso = run('--range', pedido('sin-caso', { 'scripts/hooks/sin-caso-guard.js': '// v2\n' }));
  assert.equal(sinCaso.status, 1, sinCaso.stdout + sinCaso.stderr);
  assert.match(sinCaso.stdout, /^❌ brake-windows-case: sin-caso-guard\.js \(scripts\/hooks\/sin-caso-guard\.js\) cambia y no tiene un caso del banco «debe frenar» que corra en Windows/m);
  assert.match(sinCaso.stdout, /1 freno\(s\) mirado\(s\) \(los que el rango suma o cambia\); 1 sin su caso de Windows/);

  // con el caso: verde
  const conCaso = run('--range', pedido('con-caso', { 'scripts/hooks/con-caso-guard.js': '// v2\n' }));
  assert.equal(conCaso.status, 0, conCaso.stdout + conCaso.stderr);
  assert.doesNotMatch(conCaso.stdout, /❌/);

  // el freno de producción (todos sus «debe frenar» sólo darwin): verde, y listado aparte
  const prod = run('--range', pedido('prod', { 'scripts/hooks/prod-guard.js': '// v2\n' }));
  assert.equal(prod.status, 0, prod.stdout + prod.stderr);
  assert.match(prod.stdout, /^ℹ️ brake-windows-case: prod-guard\.js: fuera de Windows por declaración \(sus casos «debe frenar» son sólo de darwin\)/m);

  // un freno que entra a la lista sin su caso: rojo, aunque su guion ya estaba
  const lista = JSON.parse(JSON.stringify(LIST));
  lista.hooks[2].effect = 'blocks';
  const entra = run('--range', pedido('entra', { 'scripts/setup/hooks-list.json': JSON.stringify(lista, null, 2) }));
  assert.equal(entra.status, 1, entra.stdout + entra.stderr);
  assert.match(entra.stdout, /^❌ brake-windows-case: un-aviso\.js \(scripts\/hooks\/un-aviso\.js\) entra y no tiene/m);

  // lo que no es un freno (un aviso) no se mira
  const aviso = run('--range', pedido('aviso', { 'scripts/hooks/un-aviso.js': '// v2\n' }));
  assert.equal(aviso.status, 0, aviso.stdout + aviso.stderr);
  assert.match(aviso.stdout, /0 freno\(s\) mirado\(s\)/);

  // sin base: mira todos los frenos y lo dice
  const sinBase = run();
  assert.equal(sinBase.status, 1, sinBase.stdout + sinBase.stderr);
  assert.match(sinBase.stdout, /sin base \(sin --range\): miro todos los frenos/);
  assert.match(sinBase.stdout, /❌ brake-windows-case: sin-caso-guard\.js .* está y no tiene/);
  assert.match(sinBase.stdout, /2 freno\(s\) mirado\(s\); 1 sin su caso de Windows/);

  // sin poder leer el rango: no pudo correr (2), nunca verde
  const malRango = run('--range', 'no-existe...tampoco');
  assert.equal(malRango.status, 2, malRango.stdout + malRango.stderr);
  assert.match(malRango.stdout, /brake-windows-case: no pude correr: git diff no listó el rango/);
});

test('T30b ControlCasoWindows_QueCuentaComoCaso @story-10.25 @ac-31', () => {
  const facts = B.benchFacts([
    bloque('variable.js', [{ id: 'a', type: 'must-block', stdin: { cwd: '${SANDBOX_HOME_MSYS}/x' } }]),
    bloque('escrita.js', [{ id: 'a', type: 'must-block', stdin: { tool_input: { command: 'git -C /c/Users/x push' } } }]),
    bloque('nativa.js', [{ id: 'a', type: 'must-block', stdin: { cwd: '/a/b' }, so: ['linux', 'darwin'] }, { id: 'b', type: 'must-block', stdin: { cwd: '${FIXTURE_SLASH}' } }]),
    bloque('mac.js', [{ id: 'a', type: 'must-block', so: ['darwin'], stdin: { cwd: '${FIXTURE_MSYS}' } }, { id: 'b', type: 'must-not-block', stdin: { cwd: '${FIXTURE}' } }]),
    // no cuentan: la ruta sólo en la nota o en lo que prepara el caso, una letra que no es una unidad, o sólo un «pasa»
    bloque('nota.js', [{ id: 'a', type: 'must-block', __doc: 'falta /c/Users', setup: ['cd ${FIXTURE_MSYS}'], stdin: { cwd: '${FIXTURE}' } }]),
    bloque('letra.js', [{ id: 'a', type: 'must-block', stdin: { tool_input: { command: 'cat /a/b.txt && sed -e /x/d f' } } }]),
    bloque('pasa.js', [{ id: 'a', type: 'must-not-block', stdin: { cwd: '${FIXTURE_MSYS}' } }]),
  ]);
  assert.deepEqual([...facts.withCase].sort(), ['escrita.js', 'variable.js']);
  // afuera, sólo si TODOS sus «debe frenar» declaran otro sistema: nativa.js tiene uno que corre en todos
  assert.deepEqual([...facts.declaredOut], [['mac.js', 'darwin']]);
  // el guion de la lista, de sus dos formas; otra forma no se adivina
  assert.equal(B.specPath('@tcg:x-guard.js'), 'scripts/hooks/x-guard.js');
  assert.equal(B.specPath('tycon-pipeline/scripts/on-x.js'), 'skills/tycon-pipeline/scripts/on-x.js');
  assert.equal(B.specPath('@int:algo/x.js'), null);
  assert.equal(B.brakesOf(JSON.stringify({ hooks: [{ spec: '@int:algo/x.js', effect: 'blocks' }] }), 'lista').ok, false);
});

test('T30c ControlCasoWindows_ElArbolReal_SeLeeEntero @story-10.25 @ac-31', () => {
  // la lista y los casos de verdad se leen; cada freno de la lista vive donde dice, y la entrada de la consola no es uno
  const list = B.brakesOf(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'hooks-list.json'), 'utf8'), 'hooks-list.json');
  assert.ok(list.ok, list.error);
  assert.ok(list.brakes.size >= 10, `frenos: ${list.brakes.size}`);
  for (const [name, rel] of list.brakes) assert.ok(fs.existsSync(path.join(ROOT, rel)), `${name}: no está en ${rel}`);
  assert.ok(!list.brakes.has('pre-bash.js'));
  const cases = B.readCases(ROOT);
  assert.ok(cases.ok, cases.error);
  const facts = B.benchFacts(cases.defs);
  // el de producción queda afuera por declaración (sus casos son sólo de macOS, criterio 17)
  assert.equal(facts.declaredOut.get('prod-access-guard.js'), 'darwin');
  // un freno de rutas con sus filas de las tres formas tiene su caso
  assert.ok(facts.withCase.has('public-push-guard.js'));
});
