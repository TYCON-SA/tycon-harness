'use strict';
// sensitive-parity.test.js — lo sensible es una sola lista, y la CI decide lo mismo que el freno local.
//
// El freno local (skills/tycon-pipeline/scripts/lib/save-ok.js) pide la firma del dueño para lo sensible; la CI
// (scripts/ci/run-base-controls.sh) pide su constancia para lo mismo. Los dos leen scripts/lib/sensitive-paths.json, y
// el juez de la CI repite las dos maneras de comparar porque no carga código del árbol. Esta prueba falla si alguien
// cambia una de las dos de un solo lado.
//
// Nada acá lee la casa real: cada caso arma su repo en una carpeta temporal, con HOME apuntando a otra.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { isRepoArea } = require('./lib/repo-test-area.js');

const ROOT = path.join(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'ci', 'run-base-controls.sh');
const LISTA = path.join(ROOT, 'scripts', 'lib', 'sensitive-paths.json');
const saveOk = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'save-ok.js'));

function lab(nombre) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `sensitive-${nombre}-`)));
  const home = path.join(dir, 'home');
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(home);
  fs.mkdirSync(repo);
  // fecha fija: un commit no cambia entre corridas
  const env = { ...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
  for (const k of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_COMMON_DIR']) delete env[k];
  const git = (...a) => {
    const r = spawnSync('git', ['-C', repo, '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8', env });
    assert.strictEqual(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git('init', '-q', '-b', 'main');
  return { dir, repo, env, git };
}

// La decisión del freno local para un archivo de la copia de trabajo, como `sensibles` de save-ok.js: por la ruta, por la
// ruta real (un enlace), por no poder leerlo (no sé qué carga) o por cargar un archivo de firmas o de avisos.
function decideLocal(repo, rel) {
  if (saveOk.esSensible(rel)) return true;
  const abs = path.join(repo, rel);
  const real = (() => { try { return fs.realpathSync(abs); } catch (_) { return path.resolve(abs); } })();
  const relReal = path.relative(fs.realpathSync(repo), real);
  if (!relReal.startsWith('..') && saveOk.esSensible(relReal)) return true;
  let texto = null;
  try { texto = fs.readFileSync(abs, 'utf8'); } catch (e) { return e.code !== 'ENOENT'; }
  return Boolean(texto && saveOk.requiereSensible(texto));
}

// La decisión de la CI: `run-base-controls.sh sensitive` sobre el commit del repo.
function decideCI(t, rutas) {
  const lista = path.join(t.dir, 'rutas.txt');
  fs.writeFileSync(lista, `${rutas.join('\n')}\n`);
  const r = spawnSync('bash', [SCRIPT, 'sensitive', '--root', t.repo, '--ref', 'HEAD', '--files-from', lista], { encoding: 'utf8', env: t.env, maxBuffer: 64 * 1024 * 1024 });
  assert.strictEqual(r.status, 0, `sensitive salió ${r.status}: ${r.stdout}${r.stderr}`);
  return new Set(JSON.parse(r.stdout.trim().split('\n').pop()).map((x) => x.path));
}

function comparar(t, rutas) {
  const ci = decideCI(t, rutas);
  const distintos = rutas.filter((p) => decideLocal(t.repo, p) !== ci.has(p));
  assert.deepStrictEqual(distintos, [], `la CI y el freno local deciden distinto en: ${distintos.slice(0, 10).join(', ')}`);
  return ci;
}

test('T1 SensitivePaths_DatoUnico_SignaturesLoLee @story-8.347 @ac-1: signatures.js da las dos listas del JSON, congeladas', () => {
  const j = JSON.parse(fs.readFileSync(LISTA, 'utf8'));
  const sig = require(path.join(ROOT, 'scripts', 'lib', 'signatures.js'));
  assert.ok(Array.isArray(j.sensitive) && j.sensitive.every((g) => typeof g.why === 'string' && g.why && Array.isArray(g.paths) && g.paths.length), 'cada grupo trae su motivo y sus rutas');
  assert.deepStrictEqual([...sig.SENSITIVE], j.sensitive.flatMap((g) => g.paths));
  assert.deepStrictEqual([...sig.REQUIERE_SENSIBLE], j.requires_sensitive);
  assert.ok(Object.isFrozen(sig.SENSITIVE) && Object.isFrozen(sig.REQUIERE_SENSIBLE));
});

test('T9 SensitiveParity_CIyFrenoLocal_MismaDecision @story-8.347 @ac-9: la CI y el freno local deciden lo mismo en cada archivo del arnés y en los casos armados', () => {
  // (1) cada archivo del arnés tal como está, copiado a un repo propio (también lo nuevo sin commitear)
  const t = lab('arnes');
  const ls = spawnSync('git', ['-C', ROOT, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.strictEqual(ls.status, 0, ls.stderr);
  const rutas = [];
  // lo versionado: sólo lo que NO está versionado puede ser de otra suite que corre a la vez, y saltearse
  const tracked = spawnSync('git', ['-C', ROOT, 'ls-files', '-z', '--cached'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.strictEqual(tracked.status, 0, tracked.stderr);
  const trackedFiles = new Set(tracked.stdout.split('\0').filter(Boolean));
  const skipped = [];
  for (const rel of [...new Set(ls.stdout.split('\0').filter(Boolean))]) {
    // las carpetas que otras pruebas arman en la raíz del repo mientras corren (scripts/tests/lib/repo-test-area.js; la de
    // prod-saved-scripts.test.sh, con un guion sin permiso de lectura a propósito) no son del arnés: si las dos suites
    // caen en la misma tanda, copiarla da EACCES
    if (isRepoArea(rel) && !trackedFiles.has(rel)) { skipped.push(rel); continue; }
    const src = path.join(ROOT, rel);
    let st;
    try { st = fs.lstatSync(src); } catch (_) { continue; }
    const dst = path.join(t.repo, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    try {
      if (st.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(src), dst);
      else if (st.isFile()) fs.copyFileSync(src, dst);
      else continue;
    } catch (e) {
      // otra suite lo borró o le sacó el permiso entre la lista y la copia: si no está versionado, no es del arnés. Uno
      // versionado que no se puede leer sí frena: podría ser sensible y quedaría fuera de la comparación
      if ((e.code === 'ENOENT' || e.code === 'EACCES') && !trackedFiles.has(rel)) { skipped.push(rel); continue; }
      throw e;
    }
    rutas.push(rel);
  }
  if (skipped.length) console.log(`sensitive-parity: salteé ${skipped.length} archivo(s) sin versionar de otra suite: ${skipped.slice(0, 5).join(', ')}`);
  t.git('add', '-A');
  t.git('commit', '-qm', 'el arnés');
  const ci = comparar(t, rutas);
  assert.ok(ci.has('skills/tycon-pipeline/scripts/marker.js'), 'marker.js es sensible');
  assert.ok(ci.has('scripts/lib/signatures.js'), 'signatures.js es sensible');

  // (2) los casos armados: las formas de cargar, las mayúsculas, los enlaces y un submódulo
  const u = lab('casos');
  const w = (rel, texto) => { const f = path.join(u.repo, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, texto); };
  w('scripts/lib/sensitive-paths.json', fs.readFileSync(LISTA, 'utf8'));
  w('skills/tycon-pipeline/scripts/marker.js', '// el marcador\n');
  w('tools/a.js', "const s = require('../lib/signatures.js');\n");
  w('tools/b.js', 'const a = require("./approvals");\n');
  w('tools/c.mjs', "import x from './notify.js';\n");
  w('tools/d.mjs', 'import y from `../lib/owner-window`;\n');
  w('tools/e.js', "const z = require('./signatures-viejas.js');\n");
  w('Skills/TYCON-Pipeline/Scripts/Marker.js', '// mayúsculas\n');
  w('docs/plano.js', '// nada\n');
  fs.symlinkSync('../skills/tycon-pipeline/scripts/marker.js', path.join(u.repo, 'docs', 'atajo.js'));
  fs.symlinkSync('/etc/hosts', path.join(u.repo, 'docs', 'fuera.js'));
  u.git('add', '-A');
  // un submódulo sin red: la entrada del índice, y su carpeta vacía en la copia de trabajo
  u.git('update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},vendor/extra`);
  fs.mkdirSync(path.join(u.repo, 'vendor', 'extra'), { recursive: true });
  u.git('commit', '-qm', 'casos');
  const casos = ['skills/tycon-pipeline/scripts/marker.js', 'tools/a.js', 'tools/b.js', 'tools/c.mjs', 'tools/d.mjs', 'tools/e.js', 'Skills/TYCON-Pipeline/Scripts/Marker.js', 'docs/plano.js', 'docs/atajo.js', 'docs/fuera.js', 'vendor/extra'];
  const ci2 = comparar(u, casos);
  assert.deepStrictEqual([...ci2].sort(), ['Skills/TYCON-Pipeline/Scripts/Marker.js', 'docs/atajo.js', 'skills/tycon-pipeline/scripts/marker.js', 'tools/a.js', 'tools/b.js', 'tools/c.mjs', 'tools/d.mjs', 'vendor/extra']);
});

test('T10 Inventory_SensitivePaths_SignOnChange @story-8.347 @ac-6: el inventario real pide la constancia en cada cambio de la lista', () => {
  const inv = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'controls-from-base.json'), 'utf8'));
  const bc = inv.controls.find((c) => c.name === 'base-controls');
  assert.ok(bc, 'el control base-controls está en el inventario');
  const regla = bc.rules.find((r) => (typeof r === 'string' ? r : r.path) === 'scripts/lib/sensitive-paths.json');
  assert.ok(regla && regla.sign_on_change === true, 'scripts/lib/sensitive-paths.json es regla de base-controls con sign_on_change');
});

test('T11 SensitivePaths_ScriptsCi_PideConstancia @T-574: todo lo de scripts/ci es sensible, en la máquina y en la CI (el portón de la CI no entraba sin constancia)', () => {
  assert.ok(saveOk.esSensible('scripts/ci/tycon-ci-gate.js'), 'el portón de la CI es sensible');
  assert.ok(saveOk.esSensible('scripts/ci/uno-nuevo.js'), 'un guion nuevo de scripts/ci es sensible');
  assert.ok(saveOk.esSensible('scripts/ci/lib/algo.sh'), 'también lo de sus subcarpetas');
  assert.ok(!saveOk.esSensible('scripts/cio/otro.js'), 'el nombre parecido no cuenta');
  const u = lab('ci');
  const w = (rel, texto) => { const f = path.join(u.repo, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, texto); };
  w('scripts/lib/sensitive-paths.json', fs.readFileSync(LISTA, 'utf8'));
  w('scripts/ci/tycon-ci-gate.js', '// sin cargar nada sensible\n');
  w('scripts/ci/lib/algo.sh', 'echo hola\n');
  w('scripts/cio/otro.js', '// nada\n');
  u.git('add', '-A');
  u.git('commit', '-qm', 'ci');
  const ci = comparar(u, ['scripts/ci/tycon-ci-gate.js', 'scripts/ci/lib/algo.sh', 'scripts/cio/otro.js']);
  assert.deepStrictEqual([...ci].sort(), ['scripts/ci/lib/algo.sh', 'scripts/ci/tycon-ci-gate.js']);
});

test('T11b SensitivePaths_AtajoDelConector_EsSensible @T-737: los dos lectores, la máquina y la CI, clasifican sensible el guion del atajo de la CI, que vive en el conector; el resto del conector no (que un cambio sensible sin constancia salga rojo lo prueba base-controls.test.sh)', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'integrations', 'github', 'scripts', 'ci-fast-path.js')), 'el atajo de la CI vive en esa ruta: si se muda, la lista tiene que mudarse con él');
  assert.ok(saveOk.esSensible('integrations/github/scripts/ci-fast-path.js'), 'el atajo de la CI del conector es sensible');
  assert.ok(saveOk.esSensible('integrations/github/scripts/pr-quality-gate.js'), 'el freno de calidad del pedido (T-862) también');
  assert.ok(!saveOk.esSensible('integrations/github/scripts/repos.js'), 'otro guion del conector no lo es');
  assert.ok(!saveOk.esSensible('integrations/github/scripts/ci-queue.js'), 'ni otro guion de la CI del conector: va el archivo, no un patrón');
  assert.ok(!saveOk.esSensible('integrations/github/scripts/ci-fast-path.js.bak'), 'un nombre que empieza igual no cuenta');
  const u = lab('conector');
  const w = (rel, texto) => { const f = path.join(u.repo, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, texto); };
  w('scripts/lib/sensitive-paths.json', fs.readFileSync(LISTA, 'utf8'));
  w('integrations/github/scripts/ci-fast-path.js', '// sin cargar nada sensible\n');
  w('integrations/github/scripts/pr-quality-gate.js', '// sin cargar nada sensible\n');
  w('integrations/github/scripts/repos.js', '// nada\n');
  w('integrations/github/scripts/ci-queue.js', '// nada\n');
  w('integrations/github/scripts/ci-fast-path.js.bak', '// nada\n');
  u.git('add', '-A');
  u.git('commit', '-qm', 'conector');
  const ci = comparar(u, ['integrations/github/scripts/ci-fast-path.js', 'integrations/github/scripts/pr-quality-gate.js', 'integrations/github/scripts/repos.js', 'integrations/github/scripts/ci-fast-path.js.bak', 'integrations/github/scripts/ci-queue.js']);
  assert.deepStrictEqual([...ci].sort(), ['integrations/github/scripts/ci-fast-path.js', 'integrations/github/scripts/pr-quality-gate.js']);
});

test('T13 SensitivePaths_TablaDeLosPasos_PideConstancia @T-2235: la tabla de los pasos es sensible, en la máquina y en la CI: de ahí sale qué pasos no se apagan', () => {
  assert.ok(saveOk.esSensible('skills/tycon-pipeline/scripts/lib/steps.json'), 'la tabla de los pasos es sensible');
  assert.ok(!saveOk.esSensible('skills/tycon-pipeline/scripts/lib/steps.md'), 'otro archivo con el mismo nombre no cuenta');
  const u = lab('pasos');
  const w = (rel, texto) => { const f = path.join(u.repo, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, texto); };
  w('scripts/lib/sensitive-paths.json', fs.readFileSync(LISTA, 'utf8'));
  w('skills/tycon-pipeline/scripts/lib/steps.json', '{}\n');
  w('skills/tycon-pipeline/scripts/lib/steps.md', 'nada\n');
  u.git('add', '-A');
  u.git('commit', '-qm', 'pasos');
  const ci = comparar(u, ['skills/tycon-pipeline/scripts/lib/steps.json', 'skills/tycon-pipeline/scripts/lib/steps.md']);
  assert.deepStrictEqual([...ci], ['skills/tycon-pipeline/scripts/lib/steps.json']);
});

test('T12 RequiereSensible_RutaArmada_PathJoin @T-574: cargar un archivo de firmas armando la ruta con path.join o path.resolve también cuenta, en la máquina y en la CI', () => {
  const si = [
    "const a = require(path.join(skills, 'tycon-pipeline', 'scripts', 'lib', 'approvals.js'));",
    'const a = require(path.join(__dirname, "..", "lib", "signatures"));',
    "const a = require( path.resolve(os.homedir(), 'x', 'notify.js') );",
    "const a = require(path.join(process.env.D || '', '..', 'lib', 'owner-window.js'));",
    "const a = require(join(RAIZ, 'scripts/lib/delegated-signing.js'));",
    "const a = await import(path.join(RAIZ, 'lib', 'approvals.js'));",
    // el pase adversarial: la coma final de prettier en varias líneas, y dos niveles de llamadas en los argumentos
    "const a = require(path.join(\n  RAIZ,\n  'lib',\n  'approvals.js',\n));",
    "const a = require(path.join(path.dirname(path.resolve(R)), 'lib', 'signatures.js'));",
  ];
  const no = [
    "const a = require(path.join(RAIZ, 'lib', 'approvals-viejas.js'));",
    "const a = path.join(RAIZ, 'lib', 'approvals.js');",
    "const a = require(path.join(RAIZ, 'lib', 'otra.js')); const b = 'approvals.js';",
  ];
  for (const t of si) assert.strictEqual(saveOk.requiereSensible(t), true, `cuenta: ${t}`);
  for (const t of no) assert.strictEqual(saveOk.requiereSensible(t), false, `no cuenta: ${t}`);
  const u = lab('armada');
  const w = (rel, texto) => { const f = path.join(u.repo, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, texto); };
  w('scripts/lib/sensitive-paths.json', fs.readFileSync(LISTA, 'utf8'));
  const rutas = [];
  [...si, ...no].forEach((t, i) => { const rel = `tools/c${i}.js`; w(rel, `${t}\n`); rutas.push(rel); });
  u.git('add', '-A');
  u.git('commit', '-qm', 'armadas');
  const ci = comparar(u, rutas);
  assert.deepStrictEqual([...ci].sort(), rutas.slice(0, si.length).sort());
});
