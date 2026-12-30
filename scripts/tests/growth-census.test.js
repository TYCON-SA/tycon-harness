'use strict';
// growth-census.test.js — el censo del arnés (scripts/ci/growth-census.js): ningún contador pasa su techo, en el árbol
// real; y el que cuenta sabe contar, en árboles de juguete con su propio git. Sin red.
// stable-data: ninguna prueba depende del día; los commits del laboratorio usan una identidad de prueba.
//
// El censo lee todo el código versionado y unos archivos de datos: el camino corto elige esta suite al tocar cualquiera
// (una prueba de abajo mira que alcance).
// lane-covers: *.js lane-covers: */*.js lane-covers: */*/*.js lane-covers: */*/*/*.js lane-covers: */*/*/*/*.js
// lane-covers: */*/*/*/*/*.js lane-covers: */*/*/*/*/*/*.js lane-covers: */*/*/*/*/*/*/*.js lane-covers: *.cjs
// lane-covers: */*.cjs lane-covers: */*/*.cjs lane-covers: */*/*/*.cjs lane-covers: */*/*/*/*.cjs
// lane-covers: */*/*/*/*/*.cjs lane-covers: */*/*/*/*/*/*.cjs lane-covers: */*/*/*/*/*/*/*.cjs lane-covers: *.mjs
// lane-covers: */*.mjs lane-covers: */*/*.mjs lane-covers: */*/*/*.mjs lane-covers: */*/*/*/*.mjs
// lane-covers: */*/*/*/*/*.mjs lane-covers: */*/*/*/*/*/*.mjs lane-covers: */*/*/*/*/*/*/*.mjs lane-covers: *.sh
// lane-covers: */*.sh lane-covers: */*/*.sh lane-covers: */*/*/*.sh lane-covers: */*/*/*/*.sh
// lane-covers: */*/*/*/*/*.sh lane-covers: */*/*/*/*/*/*.sh lane-covers: */*/*/*/*/*/*/*.sh lane-covers: *.ps1
// lane-covers: */*.ps1 lane-covers: */*/*.ps1 lane-covers: */*/*/*.ps1 lane-covers: */*/*/*/*.ps1
// lane-covers: */*/*/*/*/*.ps1 lane-covers: */*/*/*/*/*/*.ps1 lane-covers: */*/*/*/*/*/*/*.ps1
// lane-covers: scripts/ci/growth-census.json lane-covers: scripts/ci/controls-from-base.json
// lane-covers: scripts/setup/hooks-list.json lane-covers: scripts/lib/sensitive-paths.json

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'ci', 'growth-census.js');
const census = require(SCRIPT);

// sin la limpieza que git lanza de fondo tras un commit: escribe en .git mientras la prueba borra su carpeta
const git = (repo, ...args) => spawnSync('git', ['-C', repo, '-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid',
  '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' });
const write = (repo, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), text);
};
/** Los techos de juguete: 99999 salvo `over`, y una sola capa que toma todo salvo otras `layers` (null: sin capas). */
const ceilingsFile = (over = {}, layers = [{ name: 'todo', paths: ['**'] }]) => `{\n  "counters": {\n${Object.keys(census.COUNTERS)
  .map((id) => `    "${id}": { "ceiling": ${over[id] ?? 99999} }`).join(',\n\n')}\n  }${layers ? `,\n  "layers": ${JSON.stringify(layers)}` : ''}\n}\n`;

/** Un árbol mínimo que el censo puede contar entero, con los `files` de más. */
function lab(t, files = {}, ceilings = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'growth-census-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  git(repo, 'init', '-q', '-b', 'main');
  const all = {
    [census.CEILINGS]: ceilingsFile(ceilings),
    'scripts/ci/controls-from-base.json': JSON.stringify({ controls: [{ name: 'a', rules: ['x', { path: 'y', sign_on_change: true }] }] }),
    'scripts/setup/hooks-list.json': JSON.stringify({ hooks: [{ event: 'SessionStart' }, { event: 'SessionStart', dispatch: 'startup' }, { event: 'SessionStart', dispatch: 'startup' }, { event: 'Stop' }] }),
    // el aplicador es el que sabe qué se registra: el gancho único en lugar de los avisos que corre
    'scripts/setup/apply-hooks.js': "module.exports = { startupDispatchOn: () => true, withStartupDispatch: (d, { on }) => ({ decision: { active: on ? [{ event: 'SessionStart' }, ...d.active.filter((h) => !h.dispatch)] : d.active } }) };\n",
    'scripts/lib/signatures.js': 'module.exports = { ids: () => ["uno", "dos"] };\n',
    ...files,
  };
  for (const [rel, text] of Object.entries(all)) write(repo, rel, text);
  git(repo, 'add', '-A');
  return repo;
}
const run = (repo, ...args) => spawnSync(process.execPath, [SCRIPT, '--root', repo, ...args], { encoding: 'utf8' });
const numbered = (n, prefix) => Array.from({ length: n }, (_, i) => `${prefix}(${i});`).join('\n');

/**
 * En el árbol armado (una copia propia del árbol con el público encima: trae `.tycon/internal-forms.json`), el código
 * que trajo el público: lo que el commit local de la superposición agregó o cambió. Los techos son del arnés que se
 * publica; lo que esa copia tiene sólo para ella no es ese arnés. Fuera del árbol armado, null: se cuenta todo.
 * Límite: un archivo del público idéntico al que ya traía la copia no sale en ese commit y no se cuenta; en el árbol
 * público, que cuenta todo en cada pedido, sí.
 * Un árbol armado cuyo último commit no es el de la superposición falla: sin él no se sabe qué es del público.
 */
function publicCodeOfAssembledTree() {
  if (!fs.existsSync(path.join(ROOT, '.tycon', 'internal-forms.json'))) return null;
  const subject = git(ROOT, 'log', '-1', '--format=%s').stdout.trim();
  assert.match(subject, /^arnés de GitHub [0-9a-f]{40} sobre la punta /, `el árbol armado no termina en el commit de la superposición («${subject}»): no sé qué trajo el público`);
  const r = git(ROOT, 'diff', '--name-only', '--no-renames', '--diff-filter=AM', '-z', 'HEAD^', 'HEAD');
  assert.strictEqual(r.status, 0, `no pude leer lo que trajo el público: ${r.stderr}`);
  return new Set(r.stdout.split('\0').filter(Boolean));
}

let real = null;
/** El censo del árbol real, contado una sola vez porque tarda segundos: `counts`, `ceilings` y las rutas que leyó. */
function realCensus() {
  if (real) return real;
  const files = new Set();
  const { readFileSync } = fs;
  const publicCode = publicCodeOfAssembledTree();
  fs.readFileSync = (file, ...rest) => {
    const rel = typeof file === 'string' ? path.relative(ROOT, file).split(path.sep).join('/') : null;
    if (rel) files.add(rel);
    // el código que no trajo el público se lee vacío: no suma renglones, copias, funciones ni cargas
    if (publicCode && rel && /\.(js|cjs|mjs|sh|ps1)$/.test(rel) && !publicCode.has(rel)) return '';
    return readFileSync(file, ...rest);
  };
  try { real = { counts: census.count(ROOT), ceilings: census.readCeilings(ROOT), files: [...files] }; } finally { fs.readFileSync = readFileSync; }
  return real;
}

test('Arbol_NingunContadorPasaSuTecho — el arnés real no crece: subir un techo es aflojar un control', (t) => {
  const { over, under } = census.compare(realCensus().counts, realCensus().ceilings);
  for (const line of under) t.diagnostic(`se puede bajar (node scripts/ci/growth-census.js --lower): ${line}`);
  assert.deepStrictEqual(over, [], 'el arnés creció: sacá o juntá algo en este mismo pedido');
});

test('TechoSubido_VuelveConElRetiro — sin guiones de productos en scripts/ci, el techo de renglones no puede quedar por encima de 475930', () => {
  // sin la lista del retiro tampoco quedan guiones: el rojo tiene que pedir el techo, no un módulo que falta
  const list = path.join(ROOT, 'scripts', 'ci', 'product-scripts-retire.js');
  const SCRIPTS = fs.existsSync(list) ? require(list).SCRIPTS : [];
  // 475930: lo de antes del plazo más los 341 renglones de la página «Modos de trabajo» del sitio y los 3.380 de los
  // trabajos que esperaban entrar cuando se subió el techo
  const pending = (left, { ceiling, margin }) => left.length === 0 && (ceiling > 475930 || margin > 2000);
  // mira lo que hay en el árbol, no la fecha: el que saca los guiones devuelve el lugar en ese mismo pedido
  assert.strictEqual(pending([], { ceiling: 475931, margin: 2000 }), true);
  assert.strictEqual(pending([], { ceiling: 475930, margin: 2001 }), true);
  assert.strictEqual(pending([], { ceiling: 475930, margin: 2000 }), false);
  assert.strictEqual(pending(['run-base.sh'], { ceiling: 480000, margin: 9000 }), false);
  const left = SCRIPTS.filter((n) => fs.existsSync(path.join(ROOT, 'scripts', 'ci', n)));
  assert.strictEqual(pending(left, realCensus().ceilings['code-lines']), false, `los guiones ya salieron: en ${census.CEILINGS}, «code-lines» vuelve a 475930 con margen 2000`);
});

test('Censo_LaneCoversAlcanza — los renglones «lane-covers:» de esta suite cubren cada archivo que el censo lee', () => {
  const { laneCovers } = require(path.join(ROOT, 'scripts', 'tools', 'test-changed.js'));
  const covers = laneCovers(fs.readFileSync(__filename, 'utf8'));
  const { files } = realCensus();
  for (const f of [census.CEILINGS, 'scripts/ci/controls-from-base.json', 'scripts/setup/hooks-list.json', 'scripts/ci/growth-census.js']) {
    assert.ok(files.includes(f), `no se vio leer ${f}: la lista no es la del censo`);
  }
  const uncovered = files.filter((f) => !covers.some((re) => re.test(f)));
  assert.deepStrictEqual(uncovered, [], `sumá un renglón «lane-covers:» para: ${uncovered.join(', ')}`);
});

test('Comparar_FrenaLoQuePasaYLoQueNadieCuenta — en el techo entra; uno más, sin techo o sin contador, no', () => {
  const top = (n) => ({ ceiling: n });
  assert.deepStrictEqual(census.compare({ controls: 32 }, { controls: top(32) }), { over: [], under: [] });
  assert.match(census.compare({ controls: 33 }, { controls: top(32) }).over[0], /33, y su techo es 32; sobran 1/);
  assert.match(census.compare({ controls: 1 }, {}).over[0], /no tiene techo/);
  assert.match(census.compare({}, { viejo: top(3) }).over[0], /nadie lo cuenta/);
  assert.match(census.compare({ controls: 30 }, { controls: top(32) }).under[0], /30, y su techo es 32/);
});

test('Copiado_BloquesDe12 — cuenta los dos lados de una copia; 11 renglones, comentarios y cierres no hacen una', () => {
  const twelve = numbered(12, 'paso');
  assert.strictEqual(census.copiedLines(new Map([['a.js', twelve], ['b.js', `propio();\n${twelve}`]])), 24);
  assert.strictEqual(census.copiedLines(new Map([['a.js', numbered(11, 'paso')], ['b.js', numbered(11, 'paso')]])), 0);
  const noise = `// nota\n/* otra\n   nota */\n${twelve.replace('paso(5);', 'paso(5);\n\n}\n// en el medio')}`;
  assert.strictEqual(census.copiedLines(new Map([['a.js', twelve], ['b.js', noise]])), 24);
});

test('Repetidas_MismoCuerpoConOtroNombre — un grupo por cuerpo; las cortas y las distintas no cuentan', () => {
  const fn = (name, n, call = 'paso') => `function ${name}() {\n${numbered(n, `  ${call}`)}\n}\n`;
  assert.strictEqual(census.repeatedFunctions(new Map([['a.js', fn('uno', 8)], ['b.js', fn('dos', 8) + fn('tres', 8)]])), 1);
  assert.strictEqual(census.repeatedFunctions(new Map([['a.js', fn('uno', 3)], ['b.js', fn('dos', 3)]])), 0);
  assert.strictEqual(census.repeatedFunctions(new Map([['a.js', fn('uno', 8)], ['b.js', fn('dos', 8, 'otro')]])), 0);
});

test('Contar_CadaCosaEnSuLugar — pruebas, vendor y lo que no está en git no cuentan', (t) => {
  const repo = lab(t, {
    'scripts/hooks/a.js': "spawnSync('git', ['status']);\nconst F = 'save-signed';\n",
    'scripts/hooks/lib/no-es-gancho.js': 'x();\n',
    'scripts/tests/a.test.js': "spawnSync('git');\n",
    'scripts/lib/vendor/b.js': "spawnSync('git');\n",
    'scripts/lib/shell-parse.js': '// lector\n',
    'scripts/production/guard-libs/shell-parse.js': 'x();\n',
    'skills/tycon-pipeline/scripts/on-bash-write-gate.js': "require('../../../scripts/lib/shell-parse.js');\n",
    'skills/tycon-pipeline/scripts/on-bash-write-after.js': 'x();\n',
    'skills/tycon-pipeline/scripts/lib/bash-gate-uno.js': 'x();\ny();\n',
    'scripts/ci/viejo.sh': '#!/bin/sh\n# tycon-legacy-shim: nuevo.sh\n',
  });
  write(repo, 'scripts/hooks/sin-sumar.js', 'x();\n');
  const n = census.count(repo);
  const expected = {
    'code-lines': 13, 'direct-git-files': 1, 'legacy-shims': 1, controls: 1, 'signature-files': 1, 'signature-types': 2,
    'signed-line-readers': 1, 'hook-files': 1, 'startup-hooks': 2, 'write-guards': 2, 'write-guard-libraries': 1, 'write-guard-lines': 3,
    'command-reader-copies': 2, 'giant-command-reader': 1, 'giant-coordination': 0,
  };
  assert.deepStrictEqual(Object.fromEntries(Object.keys(expected).map((id) => [id, n[id]])), expected);
});

test('Capas_SoloLaDireccion — cuenta cada par que carga para arriba una vez; para abajo, en la misma capa y en un comentario no; --pairs los nombra', (t) => {
  const layers = [{ name: 'base', paths: ['scripts/lib/base*.js'] }, { name: 'medio', paths: ['scripts/lib/**'] }, { name: 'arriba', paths: ['**'] }];
  const files = {
    [census.CEILINGS]: ceilingsFile({}, layers),
    // el mismo nombre en dos funciones: cada carga usa el que se armó antes que ella
    'scripts/lib/base.js': "function a() { const LIB = path.join(__dirname, '..', 'hooks'); return require(path.join(LIB, 'gancho.js')); }\n"
      + "function b() { const LIB = path.resolve(__dirname); return [require(path.join(LIB, 'medio.js')), require('./medio')]; }\n"
      + "// require('./otro.js')\n",
    // un nombre que se vuelve a armar con algo que no se lee deja de valer
    'scripts/lib/base-dos.js': "require('./base.js');\nfunction c() { const LIB = path.join(__dirname); }\n"
      + "function d() { const LIB = path.join(raiz, 'medio.js'); return require(LIB); }\n",
    'scripts/lib/medio.js': "require('./base.js'); require('./otro.js');\n",
    'scripts/lib/otro.js': '',
    'scripts/hooks/gancho.js': "require('../lib/medio.js'); require(process.env.X); require(path.join(raiz, 'a.js')); require('fs');\n"
      + "require(path.join(path.dirname(x), 'a.js'));\nrequire(path.join(__dirname,\n'b.js'));\n",
  };
  const repo = lab(t, files);
  const n = census.count(repo);
  assert.deepStrictEqual([n['upward-dependencies'], n['unread-loads']], [2, 5]);
  assert.strictEqual(run(repo, '--pairs').stdout, 'scripts/lib/base.js → scripts/hooks/gancho.js\nscripts/lib/base.js → scripts/lib/medio.js\n');
  const over = census.compare({ 'upward-dependencies': 3 }, { 'upward-dependencies': { ceiling: 2 } }).over[0];
  assert.match(over, /sobran 1; para ver cuál: node scripts\/ci\/growth-census\.js --pairs, acá y en main/);
  const none = run(lab(t, { [census.CEILINGS]: ceilingsFile({}, null) }));
  assert.strictEqual(none.status, 2, none.stdout);
  assert.match(none.stderr, /no pude contar «upward-dependencies»/);
});

test('Comando_Salidas — 0 dentro, 1 pasado con el nombre del contador, 2 si no pudo contar', (t) => {
  assert.strictEqual(run(lab(t)).status, 0);
  const over = run(lab(t, {}, { controls: 0 }));
  assert.strictEqual(over.status, 1, over.stderr);
  assert.match(over.stderr, /controls \(controles del inventario\): 1, y su techo es 0/);
  assert.match(over.stdout, /techo +0 +libres +-1 .*controles del inventario/);
  const blind = lab(t);
  fs.rmSync(path.join(blind, 'scripts', 'setup', 'hooks-list.json'));
  const r = run(blind);
  assert.strictEqual(r.status, 2, r.stdout);
  assert.match(r.stderr, /no pude contar «startup-hooks»/);
  assert.strictEqual(run(lab(t), '--other').status, 2);
  const notNumber = run(lab(t, { 'scripts/lib/signatures.js': 'module.exports = { ids: () => new Set() };\n' }));
  assert.strictEqual(notNumber.status, 2, notNumber.stdout);
  assert.match(notNumber.stderr, /«signature-types».*dio undefined/);
  const empty = lab(t);
  git(empty, 'rm', '-rq', '--cached', '.');
  const none = run(empty);
  assert.strictEqual(none.status, 2, none.stdout);
  assert.match(none.stderr, /no hay código versionado/);
});

test('Bajar_NuncaSube — --lower baja el que sobra y deja en rojo el que falta; --take lo pone en lo de hoy', (t) => {
  const repo = lab(t, {}, { controls: 0, 'signature-types': 9 });
  const ceiling = (id) => census.readCeilings(repo)[id].ceiling;
  assert.strictEqual(run(repo, '--lower').status, 1);
  assert.deepStrictEqual([ceiling('controls'), ceiling('signature-types')], [0, 2]);
  assert.strictEqual(run(repo, '--take').status, 0);
  assert.strictEqual(ceiling('controls'), 1);
});

test('Margen_DejaLugar — usar el margen no frena ni pide bajar; --lower deja el techo en lo contado más el margen y nunca lo sube', (t) => {
  const entry = (n) => ({ controls: { ceiling: n, margin: 5 } });
  const none = { over: [], under: [] };
  assert.deepStrictEqual([census.compare({ controls: 32 }, entry(37)), census.compare({ controls: 37 }, entry(37))], [none, none]);
  assert.strictEqual(census.compare({ controls: 38 }, entry(37)).over.length, 1);
  assert.strictEqual(census.compare({ controls: 31 }, entry(37)).under.length, 1);
  const repo = lab(t);
  const after = (top, mode) => {
    write(repo, census.CEILINGS, ceilingsFile().replace('"controls": { "ceiling": 99999 }', `"controls": { "ceiling": ${top}, "margin": 5 }`));
    run(repo, mode);
    return census.readCeilings(repo).controls.ceiling;
  };
  assert.deepStrictEqual([after(20, '--lower'), after(4, '--lower'), after(4, '--take')], [6, 4, 6]);
});

test('Techos_DosPedidosNoChocan — cada contador en su renglón, y bajar dos vecinos en ramas distintas se junta solo', (t) => {
  const repo = lab(t);
  write(repo, census.CEILINGS, fs.readFileSync(path.join(ROOT, census.CEILINGS), 'utf8'));
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'base');
  const ids = Object.keys(census.readCeilings(repo));
  assert.deepStrictEqual(ids, Object.keys(census.COUNTERS));
  const lower = (branch, id) => {
    git(repo, 'checkout', '-q', '-b', branch, 'main');
    write(repo, census.CEILINGS, census.withCeilings(fs.readFileSync(path.join(repo, census.CEILINGS), 'utf8'), { [id]: 7 }));
    assert.strictEqual(git(repo, 'commit', '-qam', branch).status, 0);
  };
  lower('uno', ids[0]);
  lower('dos', ids[1]);
  const m = git(repo, 'merge', '-q', '--no-edit', 'uno');
  assert.strictEqual(m.status, 0, m.stdout + m.stderr);
  const after = census.readCeilings(repo);
  assert.deepStrictEqual([after[ids[0]].ceiling, after[ids[1]].ceiling], [7, 7]);
});
