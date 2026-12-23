#!/usr/bin/env node
/**
 * companion-repos.test.js — las stories de dos repos. Cuando una story vive en un repo y cambia otro
 * declarado en `.tycon/advisors.yaml → evidence.companion_repos` (el repo hermano), el pipeline lo sigue: al elegir
 * revisores, al armarles el contexto, al correr las pruebas, al calcular las vueltas y al anotar las pruebas del pase
 * adversarial.
 *
 * Caso que cubre: una story que vive en el Backend y cambia el FrontEnd. Si seis puntos miran sólo el repo de la
 * story, el revisor de React queda afuera, el contexto llega con el diff vacío («is outside repository» tira el diff
 * de TODOS los archivos), la suite del hermano no la corre nadie, las vueltas 2 y 3 no ven los arreglos del hermano
 * y `(<repo>) <ruta>` da «no existe».
 *
 * Cada prueba arma un laboratorio de dos repos git efímeros (`Back` y `Front`, hermanos en la misma carpeta) y corre los
 * comandos de verdad con una HOME temporal. Las que cubren un defecto fallan sin la guarda.
 *
 * Correr: env -u NODE_TEST_CONTEXT node --test skills/tycon-pipeline/scripts/tests/companion-repos.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFile, execFileSync } = require('child_process');
const { promisify } = require('util');

const SCRIPTS = path.join(__dirname, '..');
const PIPELINE = path.join(SCRIPTS, 'pipeline.js');
// Los revisores de React y de cableado viven en el paquete del stack, que viaja con el perfil del equipo. En
// la copia pública (sin él) los casos que los esperan en el set no se pueden medir, y se dice.
const { SKIP_PUBLIC } = require('./lib/public-copy.js');
const CON_PAQUETE = SKIP_PUBLIC ? { skip: `${SKIP_PUBLIC}: este caso espera un revisor del paquete del stack — NO MEDIDO acá` } : {};
const MARKER = path.join(SCRIPTS, 'marker.js');
const TEST_GATE = path.join(SCRIPTS, 'test-gate.sh');
const NA = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'no-access.js'));

// Variables del entorno de quien corre la suite que cambian un veredicto o el lugar del estado: fuera, siempre.
const DEL_ENTORNO = ['NODE_TEST_CONTEXT', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'TYCON_NO_DEEP_REVIEW', 'DOD_BYPASS',
  'TYCON_TEST_SCOPE', 'TYCON_TEST_GATE', 'TYCON_TEST_GATE_COMPANION', 'TYCON_EVIDENCE_DIR', 'TYCON_EVIDENCE_KEY',
  'TYCON_EVIDENCE_KEY_FAILED', 'TYCON_COVERAGE_BASE', 'STOP_AUTONOMY', 'TYCON_SNAPSHOT_GUARD', 'TYCON_PACKS_DIR',
  'TYCON_GATE_ALL_SUITES'];

function entorno(home, sid, extra) {
  const env = { ...process.env };
  for (const k of DEL_ENTORNO) delete env[k];
  // Sin perfil, `packs.default` no activa paquetes; esta suite cuenta con los instalados.
  return { ...env, HOME: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_PACKS_DEFAULT: 'all', ...(extra || {}) };
}

function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
function escribir(raiz, rel, texto) {
  const abs = path.join(raiz, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, texto);
  return abs;
}
function repoGit(dir, archivos) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [rel, texto] of Object.entries(archivos)) escribir(dir, rel, texto);
  git(dir, 'init', '-q', '-b', 'main');
  // con rutas largas también en Windows (el laboratorio de la fila 215 trae una de más de 260 caracteres). Queda en la
  // configuración del repo, como en un repo real con rutas largas: con la opción sólo al agregar, el `git status` de
  // después no encuentra el archivo largo y el repo cuenta como cambiado
  git(dir, 'config', 'core.longpaths', 'true');
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.email=lab@lab', '-c', 'user.name=lab', 'commit', '-q', '-m', 'base');
  return dir;
}
function casa() { return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-home-'))); }

const STORY = (archivos = {}) => {
  const lista = (clave, xs) => (xs && xs.length ? [`${clave}:`, ...xs.map((x) => `  - ${x}`)] : [`${clave}: []`]);
  return ['---', 'epic: 9', 'story: "9.26"', 'title: "laboratorio de dos repos"', 'status: in-progress',
    ...lista('files_to_create', archivos.crear), ...lista('files_to_modify', archivos.modificar), '---', '',
    '# Story 9.26', '', '## Acceptance Criteria', '', '1. **Given** algo **When** pasa **Then** se ve', '',
    '### Tests', '', '| # | Test | AC | Nivel | Escenario | Resultado esperado |', '|---|---|---|---|---|---|',
    '| T1 | `prueba` | 1 | unit | x | y |', ''].join('\n');
};

/**
 * El laboratorio de §Medición previa de la story: `Back` (un .cs) y `Front` (React en `app/`), los dos con cambios sin
 * commitear. `declarar`: Back declara a Front como hermano (commiteado, como en un repo real).
 */
function laboratorio({ declarar = true, frontBase = 'export const X = () => null;\n', story, frontPaquete } = {}) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-lab-')));
  const back = repoGit(path.join(raiz, 'Back'), {
    'src/A.cs': 'class A {}\n',
    'specs/s.md': story || STORY({ modificar: ['src/A.cs', 'app/src/X.tsx'] }),
    ...(declarar ? { '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - Front\n' } : {}),
  });
  const front = repoGit(path.join(raiz, 'Front'), {
    'app/package.json': JSON.stringify(frontPaquete || { name: 'app', version: '1.0.0', dependencies: { react: '18.3.1' } }, null, 2) + '\n',
    'app/src/X.tsx': frontBase,
  });
  fs.writeFileSync(path.join(back, 'src', 'A.cs'), 'class A { void M() {} }\n');
  fs.appendFileSync(path.join(front, 'app', 'src', 'X.tsx'), 'export const Y = () => 1;\n');
  return { raiz, back, front, story: path.join(back, 'specs', 's.md') };
}

function advisors(lab, home, sid, files, extra = []) {
  const r = spawnSync(process.execPath, [PIPELINE, 'advisors', '--repo', lab.back, '--story', lab.story, '--files', ...files, ...extra],
    { encoding: 'utf8', env: entorno(home, sid), cwd: lab.back });
  assert.equal(r.status, 0, `advisors salió ${r.status}\n${r.stderr}`);
  return JSON.parse(r.stdout);
}
function expectedPersistido(home, sid) {
  const p = path.join(home, '.claude', '.tycon-pipeline', 'advisor-runs', `${sid}.jsonl`);
  const lineas = fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return lineas.filter((l) => l.event === 'step5-start').pop().expected;
}

// ── Qué es un repo hermano ─────────────────────────────────────────────────────────────────────────────

test('companionRoots: une los hermanos del repo y del repo de la story, sin el propio repo', () => {
  const { companionRoots } = require(path.join(SCRIPTS, 'lib', 'companion-repos.js'));
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-raices-')));
  const a = repoGit(path.join(raiz, 'A'), { '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - B\n    - NoExiste\n' });
  const b = repoGit(path.join(raiz, 'B'), { 'x.txt': 'b\n' });
  const c = repoGit(path.join(raiz, 'C'), { 'x.txt': 'c\n' });
  const s = repoGit(path.join(raiz, 'S'), {
    '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - C\n    - A\n',
    'specs/s.md': STORY(),
  });
  assert.deepEqual(companionRoots(a, path.join(s, 'specs', 's.md')), [b, c]);
  assert.deepEqual(companionRoots(a, null), [b], 'sin story, sólo los del repo');
  assert.deepEqual(companionRoots(b, null), [], 'sin bloque evidence, ninguno');
});

// ── Revisores ────────────────────────────────────────────────────────────────────────────────────

test('advisors: el package.json del hermano detecta React y no avisa detección ciega', CON_PAQUETE, () => {
  const lab = laboratorio();
  for (const [i, xtsx] of [['rel', '../Front/app/src/X.tsx'], ['abs', path.join(lab.front, 'app', 'src', 'X.tsx')]]) {
    const home = casa();
    const out = advisors(lab, home, `t2-${i}`, ['src/A.cs', xtsx]);
    assert.equal(out.detection.hasReact, true, `${i}: ${JSON.stringify(out.detection)}`);
    assert.equal(out.detection.warning, undefined, `${i}: no avisa detección ciega`);
    assert.ok(out.all.includes('tycon-feature-wiring-checker'), `${i}: ${out.all}`);
  }
});

// Caso: la story vive en el backend y el formulario en el repo hermano declara React SÓLO en
// peerDependencies (lo provee el host de Bizuit). El package.json se encuentra bien; lo que hay que leer es esa sección.
test('advisors: un formulario hermano con React sólo en peerDependencies trae al revisor de React', CON_PAQUETE, () => {
  const lab = laboratorio({ frontPaquete: { name: 'app', version: '1.0.0', peerDependencies: { react: '^18.3.1' }, dependencies: { dayjs: '1.11.0' } } });
  const out = advisors(lab, casa(), 't2-peer', ['src/A.cs', path.join(lab.front, 'app', 'src', 'X.tsx')]);
  assert.equal(out.detection.hasReact, true, JSON.stringify(out.detection));
  assert.equal(out.detection.warning, undefined, 'no avisa detección ciega');
  assert.ok(out.all.includes('tycon-plugin-react-conventions'), `${out.all}`);
});

test('advisors: un .tsx sin React detectable trae al revisor de cableado; con Next no', CON_PAQUETE, () => {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-wiring-')));
  const sinPkg = repoGit(path.join(raiz, 'SinPkg'), { 'src/P.tsx': 'export const P = () => null;\n', 'specs/s.md': STORY() });
  fs.appendFileSync(path.join(sinPkg, 'src', 'P.tsx'), 'export const Q = () => 2;\n');
  const home = casa();
  const out = advisors({ back: sinPkg, story: path.join(sinPkg, 'specs', 's.md') }, home, 't3-a', ['src/P.tsx']);
  assert.ok(out.all.includes('tycon-feature-wiring-checker'), JSON.stringify(out.all));
  assert.ok(expectedPersistido(home, 't3-a').includes('tycon-feature-wiring-checker'), 'y entra al expected[] que mira check-count');

  const conNext = repoGit(path.join(raiz, 'ConNext'), {
    'package.json': JSON.stringify({ name: 'n', version: '1.0.0', dependencies: { next: '14.2.0', react: '18.3.1' } }) + '\n',
    'src/app/page.tsx': 'export default function P() { return null; }\n', 'specs/s.md': STORY(),
  });
  fs.appendFileSync(path.join(conNext, 'src', 'app', 'page.tsx'), 'export const Z = 1;\n');
  const out2 = advisors({ back: conNext, story: path.join(conNext, 'specs', 's.md') }, casa(), 't3-b', ['src/app/page.tsx']);
  assert.ok(!out2.all.includes('tycon-feature-wiring-checker'), JSON.stringify(out2.all));
});

test('advisors: las líneas agregadas del hermano salen de su git diff', () => {
  const lab = laboratorio({ frontBase: 'export function f() { try { return 1; } catch (e) { return 0; } }\n' });
  const out = advisors(lab, casa(), 't4', ['src/A.cs', '../Front/app/src/X.tsx']);
  assert.ok(!out.all.includes('tycon-silent-failure-hunter'),
    `el try viejo del hermano no es línea agregada: ${JSON.stringify(out.all)}`);
  // El gemelo: una línea AGREGADA del hermano con un catch sí lo trae (el disparador mira las líneas del hermano).
  fs.appendFileSync(path.join(lab.front, 'app', 'src', 'X.tsx'), 'export function g() { try { return 1; } catch (e) { return 0; } }\n');
  const out2 = advisors(lab, casa(), 't4b', ['src/A.cs', '../Front/app/src/X.tsx']);
  assert.ok(out2.all.includes('tycon-silent-failure-hunter'), JSON.stringify(out2.all));
});

// ── Contexto de los revisores ───────────────────────────────────────────────────────────────────────

test('contexto: el diff de cada repo llega, el del hermano en su sección y con (<nombre>)', () => {
  const lab = laboratorio();
  const out = advisors(lab, casa(), 't5', ['src/A.cs', '../Front/app/src/X.tsx']);
  const ctx = fs.readFileSync(out.context_file, 'utf8');
  assert.match(ctx, /\+class A \{ void M\(\) \{\} \}/, 'el hunk del repo');
  assert.match(ctx, /Diff del repo hermano `Front`/, 'la sección del hermano');
  assert.match(ctx, /\+export const Y = \(\) => 1;/, 'el hunk del hermano');
  assert.match(ctx, /- \(Front\) app\/src\/X\.tsx/, 'el archivo del hermano listado con (<nombre>)');
  assert.doesNotMatch(ctx, /git diff no disponible/);
});

test('contexto: un archivo nuevo del hermano entra con su contenido', () => {
  const lab = laboratorio();
  escribir(lab.front, 'app/src/Nuevo.tsx', 'export const NUEVO_MARCA = 42;\n');
  const out = advisors(lab, casa(), 't6', ['src/A.cs', '../Front/app/src/X.tsx', '../Front/app/src/Nuevo.tsx']);
  const ctx = fs.readFileSync(out.context_file, 'utf8');
  assert.match(ctx, /NUEVO_MARCA = 42/);
  assert.match(ctx, /\(Front\) app\/src\/Nuevo\.tsx \(archivo NUEVO/);
});

test('contexto: si git falla en un repo, el texto dice cuál y por qué, y el otro repo conserva su diff', () => {
  const lab = laboratorio();
  fs.writeFileSync(path.join(lab.front, '.git', 'HEAD'), 'esto no es una referencia\n');
  const out = advisors(lab, casa(), 't7', ['src/A.cs', '../Front/app/src/X.tsx']);
  const ctx = fs.readFileSync(out.context_file, 'utf8');
  assert.match(ctx, /\+class A \{ void M\(\) \{\} \}/, 'el repo conserva su diff');
  assert.match(ctx, /`Front`[^\n]*git falló — (fatal|error): \S/, 'nombra al hermano y trae la primera línea del error de git');
  assert.match(ctx, /repo hermano `Front`: git no pudo listar sus archivos nuevos/, 'y dice que no pudo listar sus nuevos (AC 17)');
  assert.doesNotMatch(ctx, /repo sin git/);
});

// ── Pruebas ─────────────────────────────────────────────────────────────────────────────────────

const PKG_NODE_TEST = JSON.stringify({ name: 'p', version: '1.0.0', scripts: { test: 'node --test' } }) + '\n';
const PRUEBA_VERDE = "const {test}=require('node:test');test('ok',()=>{});\n";
const PRUEBA_ROJA = "const {test}=require('node:test');const assert=require('node:assert');test('rojo',()=>{assert.equal(1,2);});\n";

/** Laboratorio de pruebas: Back (con o sin suite `node --test`) y Front con `app/` de `node --test`. */
function laboratorioDePruebas({ backConSuite = false, frontRoja = false, frontDeclaraBack = false, story, backExtra = {}, xCommiteado = false } = {}) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-gate-')));
  const historia = story || STORY({ crear: ['app/src/x.js'], modificar: ['Front/app/tests/x.test.js', 'src/A.cs'] });
  const back = repoGit(path.join(raiz, 'Back'), {
    'src/A.cs': 'class A {}\n', 'specs/s.md': historia,
    '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - Front\n',
    ...(backConSuite ? { 'package.json': PKG_NODE_TEST, 'test/b.test.js': PRUEBA_VERDE } : {}),
    ...backExtra,
  });
  const front = repoGit(path.join(raiz, 'Front'), {
    'app/package.json': PKG_NODE_TEST,
    'app/tests/x.test.js': frontRoja ? PRUEBA_ROJA : PRUEBA_VERDE,
    ...(frontDeclaraBack ? { '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - Back\n' } : {}),
    // Commiteado, git no lo reporta como nuevo y el cruce de cobertura cae a lo que la story declara crear.
    ...(xCommiteado ? { 'app/src/x.js': 'module.exports = 1;\n' } : {}),
  });
  if (!xCommiteado) escribir(front, 'app/src/x.js', 'module.exports = 1;\n');
  return { raiz, back, front, story: path.join(back, 'specs', 's.md') };
}
function testGate(lab, home, sid) {
  return spawnSync('bash', [TEST_GATE, lab.back, lab.story], { encoding: 'utf8', env: entorno(home, sid), cwd: lab.back });
}
function artefacto(repo) { return JSON.parse(fs.readFileSync(path.join(repo, '.advisors', 'tests-result.json'), 'utf8')); }
function markerFalso(home, sid, repo, story) {
  const dir = path.join(home, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify({
    storyId: '9.26', storyPath: story, repoPath: repo, sessionId: sid, startedAt: new Date().toISOString(),
    lastTouch: new Date().toISOString(), stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5, 6, 7, 8],
    filesTouched: [], iterations: {}, fileEvents: [], checks: {},
  }));
  return path.join(dir, `${sid}.json`);
}

test('test-gate: corre la suite del hermano que la story toca y la anota en companions', () => {
  const lab = laboratorioDePruebas();
  const r = testGate(lab, casa(), 't8');
  assert.equal(r.status, 0, `esperaba 0 (el repo no tiene suite, el hermano sí y en verde)\n${r.stdout}\n${r.stderr}`);
  const art = artefacto(lab.back);
  assert.ok(Array.isArray(art.companions) && art.companions.length === 1, JSON.stringify(art.companions));
  const h = art.companions[0];
  assert.equal(h.root, lab.front);
  assert.equal(h.exit, 0);
  assert.equal(h.green, true);
  assert.deepEqual(h.files.sort(), ['app/src/x.js', 'app/tests/x.test.js']);
  assert.equal(art.all_green, true);
  const delHermano = artefacto(lab.front);
  assert.equal(delHermano.runner, 'node-test');
  assert.ok(!(delHermano.coverage.declared_not_found || []).includes('app/src/x.js'),
    'el cruce del hermano encuentra lo que la story declara crear ahí');
});

test('test-gate: hermano rojo con el repo verde → sale con el código del hermano y el check tests en rojo', () => {
  const lab = laboratorioDePruebas({ backConSuite: true, frontRoja: true });
  const home = casa();
  const archivoMarker = markerFalso(home, 't9', lab.back, lab.story);
  const r = testGate(lab, home, 't9');
  assert.notEqual(r.status, 0, `el hermano está en rojo\n${r.stdout}\n${r.stderr}`);
  const m = JSON.parse(fs.readFileSync(archivoMarker, 'utf8'));
  assert.match(String(m.checks.tests), /^red/, `checks.tests=${m.checks.tests}`);
  assert.equal(m.checksProvenance.tests, 'test-gate');
  const art = artefacto(lab.back);
  assert.equal(art.suite_green, true, 'la suite del repo sí está verde');
  assert.equal(art.all_green, false);
  assert.equal(art.companions[0].green, false);
  assert.ok(!(art.coverage.declared_not_found || []).includes('app/src/x.js'),
    'lo declarado en el hermano no es «declarado que no existe» en el repo');
});

test('test-gate: la corrida del hermano no sigue a los hermanos del hermano ni escribe la copia sellada', () => {
  const lab = laboratorioDePruebas({ backConSuite: true, frontDeclaraBack: true });
  const r = testGate(lab, casa(), 't10');
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const corridas = (r.stdout.match(/\[test-gate\] node --test \(1 sola corrida/g) || []).length;
  assert.equal(corridas, 2, `una corrida por repo, sin ciclo:\n${r.stdout}`);
  const evidencia = path.join(lab.front, '.advisors', 'dod-runtime');
  const sellada = fs.existsSync(evidencia) ? fs.readdirSync(evidencia).filter((f) => /tests-result\.json$/.test(f)) : [];
  assert.deepEqual(sellada, [], 'la copia sellada es la de la story, en su repo');
});

test('test-gate: sin archivos en hermanos el artefacto queda como hoy', () => {
  const lab = laboratorioDePruebas({ backConSuite: true, story: STORY({ modificar: ['src/A.cs'] }) });
  const r = testGate(lab, casa(), 't11');
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const art = artefacto(lab.back);
  assert.equal('companions' in art, false);
  assert.equal('all_green' in art, false);
  assert.ok(!fs.existsSync(path.join(lab.front, '.advisors', 'tests-result.json')), 'el hermano no se corrió');
});

// ── Vueltas de revisores ──────────────────────────────────────────────────────────────────────────────

test('smart-reloop: un arreglo en el hermano después de la foto entra al delta', CON_PAQUETE, () => {
  const lab = laboratorio();
  const home = casa(); const sid = 't12';
  const xtsx = path.join(lab.front, 'app', 'src', 'X.tsx');
  const acs = path.join(lab.back, 'src', 'A.cs');
  const foto = new Date(Date.now() - 60000).toISOString();
  const dir = path.join(home, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify({
    storyId: '9.26', storyPath: lab.story, repoPath: lab.back, sessionId: sid,
    filesTouched: [acs, xtsx],
    fileEvents: [{ path: acs, ts: new Date(Date.now() - 120000).toISOString() }, { path: xtsx, ts: new Date().toISOString() }],
    iterations: { 1: { ts: foto, filesSnapshot: [acs, xtsx] } },
  }));
  const t = (Date.now() - 120000) / 1000;
  fs.utimesSync(acs, t, t);   // el .cs es de antes de la foto: lo único nuevo es el arreglo del hermano
  const r = spawnSync(process.execPath, [PIPELINE, 'smart-reloop', '--iter', '2', '--repo', lab.back, '--story', lab.story,
    '--files', 'src/A.cs', '../Front/app/src/X.tsx'], { encoding: 'utf8', env: entorno(home, sid), cwd: lab.back });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.ok(out.delta_files.some((f) => fs.realpathSync(f) === xtsx), `delta: ${JSON.stringify(out.delta_files)}`);
  const cableado = out.rerun_reasons.find((x) => x.name === 'tycon-feature-wiring-checker');
  assert.ok(cableado && /X\.tsx/.test(cableado.reason), JSON.stringify(out.rerun_reasons));
});

/**
 * La vuelta 2 de una corrida en `A` (o en el repo de la historia, con `mismoRepo`) con la historia en `B`: después de la
 * foto se editan la historia y, si viene, `editado` (`<repo>/<ruta>`). `declara`: qué repo declara al otro como hermano.
 * `porGancho: false`: la edición sólo la ve git. `copia`: la edición cae en otro worktree de `B`, en otra rama.
 */
async function vueltaConLaHistoriaAparte({ editado = null, declara = null, porGancho = true, copia = false, mismoRepo = false }) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-vuelta-')));
  const codigo = { 'src/x.cs': 'class X {}\n', 'tests/x.test.js': 'test("x", () => {});\n' };
  const yaml = (quien, otro) => (declara === quien ? { '.tycon/advisors.yaml': `evidence:\n  companion_repos:\n    - ${otro}\n` } : {});
  const lab = {
    A: repoGit(path.join(raiz, 'A'), { ...codigo, ...yaml('A', 'B') }),
    B: repoGit(path.join(raiz, 'B'), { ...codigo, 'specs/s.md': STORY({ modificar: ['src/x.cs'] }), ...yaml('B', 'A') }),
  };
  if (copia) { lab.copia = path.join(raiz, 'B--otra'); git(lab.B, 'worktree', 'add', '-q', '-b', 'otra-rama', lab.copia); }
  const corrida = mismoRepo ? lab.B : lab.A;
  const story = path.join(lab.B, 'specs', 's.md');
  const deAntes = path.join(corrida, 'src', 'x.cs');
  const ahora = new Date().toISOString();
  fs.appendFileSync(deAntes, '// lo que vio la vuelta 1\n');
  const hace = (Date.now() - 600000) / 1000;
  fs.utimesSync(deAntes, hace, hace);
  fs.appendFileSync(story, 'un texto nuevo\n');
  const cambiados = [story];
  let abs = null;
  if (editado) {
    const [repo, ...rel] = editado.split('/');
    abs = path.join(copia ? lab.copia : lab[repo], ...rel);
    fs.appendFileSync(abs, '// el arreglo\n');
    if (porGancho) cambiados.push(abs);
  }
  const home = casa(); const sid = 'vuelta-aparte';
  const dir = path.join(home, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(dir, { recursive: true });
  // la foto ya conoce los archivos: lo que los trae al delta es la edición de después, no el nombre nuevo
  fs.writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify({
    storyId: '9.26', storyPath: story, repoPath: corrida, sessionId: sid,
    filesTouched: [deAntes, ...cambiados], fileEvents: cambiados.map((p) => ({ path: p, ts: ahora })),
    iterations: { 1: { ts: new Date(Date.now() - 60000).toISOString(), filesSnapshot: [deAntes, ...cambiados] } },
  }));
  // sin esperar bloqueado (y tira si sale distinto de 0): los casos corren de a varios
  const r = await promisify(execFile)(process.execPath, [PIPELINE, 'smart-reloop', '--iter', '2', '--repo', corrida, '--story', story, '--files', 'src/x.cs'],
    { encoding: 'utf8', env: entorno(home, sid), cwd: corrida });
  const out = JSON.parse(r.stdout);
  return { out, abs, cerroSola: out.no_code_delta === true };
}

// 🔴 Falla con: un delta que sólo mira el repo de la corrida, la carpeta de la historia y los hermanos declarados. El
//    código arreglado en el repo de la historia queda afuera, y la vuelta se cierra sola sin que nadie lo revise.
test('smart-reloop: la historia en otro repo que la corrida (T-2090)', { concurrency: 4 }, async (t) => {
  const casos = [];
  for (const [caso, opciones] of [
    ['el repo de la historia, sin hermanos declarados', { editado: 'B/src/x.cs' }],
    ['el repo de la historia, si la edición sólo la ve git', { editado: 'B/src/x.cs', porGancho: false }],
    ['otra copia del repo de la historia', { editado: 'B/src/x.cs', copia: true }],
    ['el repo de la historia, que declara al del código', { editado: 'B/src/x.cs', declara: 'B' }],
    ['el repo de la historia, declarado por el del código', { editado: 'B/src/x.cs', declara: 'A' }],
    ['el repo de la corrida', { editado: 'A/src/x.cs' }],
    ['un solo repo: el de la corrida y la historia', { editado: 'B/src/x.cs', mismoRepo: true }],
  ]) {
    casos.push(t.test(`un arreglo en ${caso} pide revisión`, async () => {
      const { out, abs, cerroSola } = await vueltaConLaHistoriaAparte(opciones);
      assert.equal(cerroSola, false, `la vuelta se cerró sola con código sin revisar — delta: ${JSON.stringify(out.delta_files)}`);
      assert.ok(out.rerun.length > 0, 'vuelve algún revisor');
      assert.equal(out.delta_files.filter((f) => fs.realpathSync(f) === abs).length, 1, `el arreglo está una sola vez en el delta: ${JSON.stringify(out.delta_files)}`);
    }));
  }
  for (const [caso, opciones] of [
    ['la historia', {}],
    ['una prueba del repo de la historia', { editado: 'B/tests/x.test.js' }],
    ['la historia, en el repo de la corrida', { mismoRepo: true }],
    ['una prueba, con todo en un solo repo', { editado: 'B/tests/x.test.js', mismoRepo: true }],
  ]) {
    casos.push(t.test(`si sólo cambió ${caso}, la vuelta se cierra sola`, async () => {
      const { out, cerroSola } = await vueltaConLaHistoriaAparte(opciones);
      assert.equal(cerroSola, true, `no se cerró — delta: ${JSON.stringify(out.delta_files)}, vuelven: ${out.rerun.join(', ')}`);
    }));
  }
  await Promise.all(casos);
});

test('runRepos: el repo de la corrida, el de la historia y los hermanos de los dos, cada uno una vez (T-2090)', () => {
  const { runRepos } = require(path.join(SCRIPTS, 'lib', 'companion-repos.js'));
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-lista-')));
  const declara = (...otros) => ({ '.tycon/advisors.yaml': `evidence:\n  companion_repos:\n${otros.map((o) => `    - ${o}\n`).join('')}` });
  const c = repoGit(path.join(raiz, 'C'), { x: 'x\n' });
  const a = repoGit(path.join(raiz, 'A'), { x: 'x\n', 'sub/x': 'x\n', 'specs/s.md': STORY({}), ...declara('B', 'C') });
  const b = repoGit(path.join(raiz, 'B'), { 'specs/s.md': STORY({}), ...declara('A', 'C', 'NoExiste') });
  const aparte = path.join(b, 'specs', 's.md');
  const propia = path.join(a, 'specs', 's.md');
  for (const opts of [{}, { asDeclared: true }]) {
    const faltan = [];
    assert.deepEqual(runRepos(a, aparte, { ...opts, onMissing: (m) => faltan.push(m) }), [a, b, c], JSON.stringify(opts));
    assert.deepEqual(faltan, ['NoExiste'], 'el declarado que no está se dice');
    assert.deepEqual(runRepos(a, propia, opts), [a, b, c], 'con la historia en el repo de la corrida, ese repo va una vez');
    assert.deepEqual(runRepos(c, null, opts), [c], 'sin historia ni hermanos, sólo el de la corrida');
  }
  // `--repo` en una subcarpeta: la historia vive en el mismo repo de git, así que no se suma la raíz entera
  assert.deepEqual(runRepos(path.join(a, 'sub'), propia), [path.join(a, 'sub'), b, c]);
  // y con la historia aparte, los hermanos que declara la raíz de ese repo también cuentan
  const d = repoGit(path.join(raiz, 'D'), { 'specs/s.md': STORY({}) });
  for (const opts of [{}, { asDeclared: true }]) {
    assert.deepEqual(runRepos(path.join(a, 'sub'), path.join(d, 'specs', 's.md'), opts), [path.join(a, 'sub'), d, b, c], JSON.stringify(opts));
  }
  // una ruta relativa se lee desde el repo de la corrida, no desde la carpeta donde corre el proceso
  for (const opts of [{}, { asDeclared: true }]) {
    assert.deepEqual(runRepos(d, 'specs/s.md', opts), [d], JSON.stringify(opts));
    assert.deepEqual(runRepos(d, path.join('..', 'A', 'specs', 's.md'), opts), [d, a, b, c], JSON.stringify(opts));
  }
  // la corrida en un worktree y la historia en el clon compartido del mismo repo: ese clon no se mira entero
  const copia = path.join(raiz, 'D--copia');
  git(d, 'worktree', 'add', '-q', '-b', 'la-copia', copia);
  assert.deepEqual(runRepos(copia, path.join(d, 'specs', 's.md')), [copia]);
});

// ── Pase adversarial ──────────────────────────────────────────────────────────────────────────

const LANZADO = '2026-09-18T01:00:00.000Z';
const DESPUES = '2026-09-18T02:00:00.000Z';

function corridaConPase(home, sid, lab) {
  const dir = path.join(home, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(dir, { recursive: true });
  const prueba = path.join(lab.front, 'app', 'tests', 'x.test.js');
  fs.writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify({
    storyId: '9.26', storyPath: lab.story, repoPath: lab.back, sessionId: sid,
    stepsCompleted: [0, 1, 2, 3, 4], stepsPending: [5], filesTouched: [prueba], iterations: {},
    adversarial: { launchedAtStep: 4, runId: 'wf_T', sessionId: 'otra', launchedAt: LANZADO },
    fileEvents: [{ path: prueba, ts: DESPUES }],
  }));
}
function propia(home, sid, ruta, cwd) {
  // El 5b se anota con `--result <archivo>`: el JSON del pase, medido, con su confirmado.
  const resultado = path.join(home, `resultado-${process.hrtime.bigint()}.json`);
  // la prueba de cada lente limpia, al lado del resultado
  const prueba = (l) => {
    const d = path.join(home, 'step-05b-probes', `caza-${l}`);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'COMO-SE-CORRIO.txt'), 'cd /tmp/lab && node --test probe.test.js\n✔ recorre las ramas anidadas (2 ms)\n✔ ningún caso queda afuera (1 ms)\n');
    return d;
  };
  fs.writeFileSync(resultado, JSON.stringify({ confirmed: [{ lens: 'l', summary: 'h' }],
    lentes: ['a', 'b', 'c', 'd', 'e', 'f'].map((l) => ({ lens: l, estado: 'medida', count: 0, probe_dir: prueba(l) })), lentes_sin_medir: [], detalle: [], medido: true }));
  return spawnSync(process.execPath, [MARKER, 'mark-adversarial-result', '1', '--type', '5b', '--result', resultado, '--tests', '0', '--own', '1', '--in', ruta],
    { encoding: 'utf8', env: entorno(home, sid), cwd });
}
function pasesAnotados(home) {
  const p = path.join(home, '.claude', '.tycon-pipeline', 'gates.log');
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.name === 'adversarial-pass');
}

test('mark-adversarial-result: (<repo>) <ruta> con el nombre, ../<repo> y la carpeta vecina', () => {
  const casos = [
    ['nombre de un hermano declarado', true, '(Front) app/tests/x.test.js'],
    ['ruta relativa al repo', false, '(../Front) app/tests/x.test.js'],
    ['carpeta vecina sin declarar', false, '(Front) app/tests/x.test.js'],
    ['ruta absoluta, como antes', false, null],
  ];
  for (const [i, [nombre, declarar, ruta]] of casos.entries()) {
    const lab = laboratorio({ declarar });
    escribir(lab.front, 'app/tests/x.test.js', PRUEBA_VERDE);
    const home = casa(); const sid = `t13-${i}`;
    corridaConPase(home, sid, lab);
    const r = propia(home, sid, ruta || path.join(lab.front, 'app', 'tests', 'x.test.js'), lab.back);
    assert.equal(r.status, 0, `${nombre}: ${r.stderr}`);
    assert.deepEqual(pasesAnotados(home)[0].en, ['(Front) app/tests/x.test.js'], nombre);
  }
});

test('mark-adversarial-result: (<repo>) que no es un repo git sale 2 y no anota', () => {
  const lab = laboratorio();
  const home = casa(); const sid = 't14';
  corridaConPase(home, sid, lab);
  const r = propia(home, sid, '(NoExiste) a.test.js', lab.back);
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stderr, /NoExiste/);
  assert.match(r.stderr, /no (es|encontré) un repo/);
  assert.deepEqual(pasesAnotados(home), []);
});

// ── No-regresión ──────────────────────────────────────────────────────────────────────────────────────

test('una story de un solo repo da el mismo set, contexto y delta que antes', () => {
  const lab = laboratorio({ declarar: false });
  const out = advisors(lab, casa(), 't15', ['src/A.cs']);
  const ctx = fs.readFileSync(out.context_file, 'utf8');
  assert.match(ctx, /## Diff unificado \(git diff contra [^\n]*\)\n\n```diff\ndiff --git a\/src\/A\.cs b\/src\/A\.cs/);
  assert.doesNotMatch(ctx, /repo hermano/);
  assert.match(ctx, /## Archivos del diff \(1\)\n\n- src\/A\.cs\n/);
  assert.deepEqual(out.all.filter((a) => /feature-wiring|react/.test(a)), [], 'un diff sólo .cs sin endpoints no trae ni cableado ni React');
});

// ── No poder mirar no es «no hay hermano» ────────────────

const COMPANION_LIB = path.join(SCRIPTS, 'lib', 'companion-repos.js');

test('companionRoots y la consulta de hermanos: una story ilegible falla y un hermano declarado que no existe se avisa', () => {
  const { companionTargets, declaredHere } = require(COMPANION_LIB);
  const lab = laboratorio();
  const fantasma = path.join(lab.raiz, 'no-existe.md');
  assert.throws(() => companionTargets(lab.back, fantasma), /no-existe\.md/);
  assert.throws(() => declaredHere(lab.back, fantasma), /no-existe\.md/);
  const cli = (args) => spawnSync(process.execPath, [COMPANION_LIB, ...args], { encoding: 'utf8', env: entorno(casa(), 't16') });
  const r = cli(['targets', lab.back, fantasma]);
  assert.notEqual(r.status, 0, 'una story ilegible no es «ningún hermano»');
  fs.writeFileSync(path.join(lab.back, '.tycon', 'advisors.yaml'), 'evidence:\n  companion_repos:\n    - Front\n    - Fantasma\n');
  const r2 = cli(['targets', lab.back, lab.story]);
  assert.equal(r2.status, 0, r2.stderr);
  assert.match(r2.stderr, /Fantasma/, 'el hermano declarado que no está en disco se avisa con su nombre');
});

// 🔴 Falla con: con un solo proyecto con pruebas no había alcance que deducir, y el portón del hermano corría en su raíz,
// donde no hay solución: frenaba con 4 («el alcance no es un proyecto») y no había dónde declararle la carpeta
test('F209 companionTargets_SolucionEnUnaSubcarpeta_ElAlcanceEsEsaCarpeta: el único proyecto del hermano un nivel abajo', () => {
  const { companionTargets } = require(COMPANION_LIB);
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-sln-')));
  const sln = (rel) => `Microsoft Visual Studio Solution File, Format Version 12.00\nProject("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "App", "${rel}", "{11111111-1111-1111-1111-111111111111}"\nEndProject\n`;
  const csproj = '<Project Sdk="Microsoft.NET.Sdk"></Project>\n';
  repoGit(path.join(raiz, 'Api'), { 'Web/App.sln': sln('App\\App.csproj'), 'Web/App/App.csproj': csproj, 'Web/App/X.cs': 'class X {}\n', 'README.md': 'api\n' });
  repoGit(path.join(raiz, 'Raiz'), { 'App.sln': sln('App\\App.csproj'), 'App/App.csproj': csproj, 'App/Y.cs': 'class Y {}\n' });
  const back = repoGit(path.join(raiz, 'Back'), {
    'specs/s.md': STORY({ modificar: ['Web/App/X.cs', 'App/Y.cs'] }),
    '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - Api\n    - Raiz\n',
  });
  const porNombre = Object.fromEntries(companionTargets(back, path.join(back, 'specs', 's.md')).map((t) => [path.basename(t.root), t]));
  assert.equal(porNombre.Api.scope, 'Web', 'la solución está en Web/: la corrida del hermano va ahí');
  // con la solución en la raíz, sin alcance: lo decide su propio portón, como siempre
  assert.equal(porNombre.Raiz.scope, '');
});

// La story tiene que seguir siendo un archivo (la puerta mira `-f`): se le niega la lectura con los permisos, y donde no
// frenan (root, o el administrador de Windows con el privilegio de respaldo) la prueba se saltea con ese motivo.
test('test-gate: si no se pudo averiguar qué hermanos toca la story, no sale verde', { skip: !NA.frenan() && NA.SIN_FRENO }, () => {
  const lab = laboratorioDePruebas({ backConSuite: true });
  const home = casa();
  const archivoMarker = markerFalso(home, 't17', lab.back, lab.story);
  NA.sinLecturaPorPermiso(lab.story);
  let r;
  try { r = testGate(lab, home, 't17'); } finally { NA.devolver(lab.story, 0o644); }
  assert.equal(r.status, 4, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /no pude averiguar los repos hermanos/);
  const m = JSON.parse(fs.readFileSync(archivoMarker, 'utf8'));
  assert.match(String(m.checks.tests), /^red/, `checks.tests=${m.checks.tests}`);
});

// ── Casos de regresión ────────────────────────────────────

test('ownerOf: un archivo borrado del repo es del repo aunque el repo cuelgue de un enlace', () => {
  const { groupByRepo } = require(COMPANION_LIB);
  const real = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-real-')));
  const back = repoGit(path.join(real, 'Back'), { 'src/A.cs': 'class A {}\n', 'src/Gone.cs': 'class G {}\n', 'specs/s.md': STORY() });
  fs.writeFileSync(path.join(back, 'src', 'A.cs'), 'class A { void M() {} }\n');
  fs.unlinkSync(path.join(back, 'src', 'Gone.cs'));
  const enlace = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-enlace-'))), 'por-enlace');
  fs.symlinkSync(real, enlace);
  const backPorEnlace = path.join(enlace, 'Back');
  const grupos = groupByRepo(['src/Gone.cs', 'src/A.cs'], backPorEnlace);
  assert.equal(grupos.length, 1, JSON.stringify(grupos));
  assert.equal(grupos[0].propio, true);
  assert.deepEqual(grupos[0].files.map((x) => x.rel), ['src/Gone.cs', 'src/A.cs']);
  const out = advisors({ back: backPorEnlace, story: path.join(backPorEnlace, 'specs', 's.md') }, casa(), 't18',
    ['src/Gone.cs', 'src/A.cs'], ['--allow-missing-files']);   // un borrado legítimo, como lo pide el propio comando
  const ctx = fs.readFileSync(out.context_file, 'utf8');
  assert.match(ctx, /diff --git a\/src\/A\.cs b\/src\/A\.cs/, 'el diff del repo se conserva');
  assert.doesNotMatch(ctx, /\.\.\/\.\.\//, 'sin rutas basura');
});

test('la story declara ../<hermano>/ruta: el gate corre el hermano y el repo no la cuenta como suya', () => {
  const lab = laboratorioDePruebas({ story: STORY({ crear: ['../Front/app/src/x.js'], modificar: ['src/A.cs'] }) });
  const cli = (args) => spawnSync(process.execPath, [COMPANION_LIB, ...args], { encoding: 'utf8', env: entorno(casa(), 't19') });
  const t = cli(['targets', lab.back, lab.story]);
  assert.equal(t.status, 0, t.stderr);
  const [root, , archivos] = t.stdout.trim().split('\x1f');
  assert.equal(root, lab.front);
  assert.equal(archivos, 'app/src/x.js');
  const d = cli(['declared-here', lab.back, lab.story]);
  assert.equal(d.status, 0, d.stderr);
  assert.equal(d.stdout.trim(), '', 'el repo no la cuenta como declarada propia');
});

test('test-gate: el artefacto del hermano no lista los archivos que la story crea en el repo de la story', () => {
  const lab = laboratorioDePruebas({
    backExtra: { 'src/B.cs': 'class B {}\n' }, xCommiteado: true,
    story: STORY({ crear: ['src/B.cs', 'app/src/x.js'], modificar: ['Front/app/tests/x.test.js'] }),
  });
  const r = testGate(lab, casa(), 't20');
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const delHermano = artefacto(lab.front);
  assert.ok(!(delHermano.coverage.declared_not_found || []).includes('src/B.cs'),
    `el hermano no lista lo que la story crea en el repo de la story: ${JSON.stringify(delHermano.coverage)}`);
  assert.equal(delHermano.coverage.new_files_source, 'story:files_to_create', 'el cruce sí usó lo que la story crea en el hermano');
});

test('advisors: un archivo JS/TS fuera de todo repo git se dice en el aviso de detección', () => {
  const lab = laboratorio();
  const suelta = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-sin-git-')));
  const ts = escribir(suelta, 'util.ts', 'export const u = 1;\n');
  const out = advisors(lab, casa(), 't21', ['src/A.cs', ts]);
  assert.match(String(out.detection.warning), /fuera de --repo y de todo repo git[^\n]*util\.ts[^\n]*package\.json no se buscó/,
    JSON.stringify(out.detection));
});

test('test-gate: con dos hermanos corren los dos aunque la suite del primero lea la entrada estándar', () => {
  const lab = laboratorioDePruebas({
    story: STORY({ crear: ['Front/app/src/x.js', 'Front2/app/src/y.js'], modificar: ['src/A.cs'] }),
  });
  // La suite de Front lee la entrada estándar antes de correr: con la lista de hermanos en esa entrada, se la tragaba.
  // La lee un node y no `cat`, y los dos van con `&&`: npm corre el guion con sh en Mac y Linux, y con cmd en Windows.
  fs.writeFileSync(path.join(lab.front, 'app', 'package.json'),
    JSON.stringify({ name: 'p', version: '1.0.0', scripts: { test: 'node -e "process.stdin.resume()" && node --test' } }) + '\n');
  const front2 = repoGit(path.join(lab.raiz, 'Front2'), { 'app/package.json': PKG_NODE_TEST, 'app/tests/y.test.js': PRUEBA_VERDE });
  escribir(front2, 'app/src/y.js', 'module.exports = 2;\n');
  fs.writeFileSync(path.join(lab.back, '.tycon', 'advisors.yaml'), 'evidence:\n  companion_repos:\n    - Front\n    - Front2\n');
  const r = testGate(lab, casa(), 't22');
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const art = artefacto(lab.back);
  assert.deepEqual(art.companions.map((c) => path.basename(c.root)).sort(), ['Front', 'Front2'], JSON.stringify(art.companions));
});

// ── el hermano desde un worktree, la corrida cruzada, su base y la salida «sin acotar» ───────────────

const { companionRoots } = require('../lib/companion-repos.js');
const SUITES_DOS = JSON.stringify({ diarias: [{ raiz: 'arnes', ruta: 'tests/lee.test.js' }, { raiz: 'arnes', ruta: 'tests/otra.test.js' }], semanales: [] });
const CON_SUITES = {
  'scripts/tests/suites.json': SUITES_DOS,
  'scripts/tests/lee.test.js': '// lee scripts/lib/acme.js\nprocess.exit(0);\n',
  'scripts/tests/otra.test.js': 'process.exit(0);\n',
  'scripts/lib/acme.js': 'module.exports = 1;\n',
};
function commitear(dir, msg) {
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.email=lab@lab', '-c', 'user.name=lab', 'commit', '-q', '-m', msg);
}
/** Back (la story) y Front (el código, con suites.json), cada uno con un worktree en `story/x` al lado. */
function laboratorioDeWorktrees({ frontEnRama = true, story } = {}) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-wt-')));
  const back = repoGit(path.join(raiz, 'Back'), {
    'specs/s.md': story || STORY({ modificar: ['Front/scripts/lib/acme.js'] }),
    '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - Front\n',
  });
  const front = repoGit(path.join(raiz, 'Front'), CON_SUITES);
  const backWt = path.join(raiz, 'Back-wt');
  git(back, 'worktree', 'add', '-q', '-b', 'story/x', backWt);
  const frontWt = path.join(raiz, 'Front-wt');
  git(front, 'worktree', 'add', '-q', '-b', frontEnRama ? 'story/x' : 'otra', frontWt);
  return { raiz, back, front, backWt: fs.realpathSync(backWt), frontWt: fs.realpathSync(frontWt), story: path.join(backWt, 'specs', 's.md') };
}

test('T2 8.55-companionRoots_DesdeUnWorktree_ElHermanoDeLaMismaRama @story-8.55 @ac-2 — desde un worktree, el hermano es su worktree en la misma rama', () => {
  // 🔴 mutación: `Front` declarado se lee tal cual: desde Back-wt el portón prueba el checkout de main, no el código de la story.
  const lab = laboratorioDeWorktrees();
  assert.deepEqual(companionRoots(lab.backWt, lab.story), [lab.frontWt]);
  // sin worktree del hermano en la rama: el declarado
  const sinRama = laboratorioDeWorktrees({ frontEnRama: false });
  assert.deepEqual(companionRoots(sinRama.backWt, sinRama.story), [fs.realpathSync(sinRama.front)]);
  // con la cabeza suelta en el repo de la story: el declarado
  git(lab.backWt, 'checkout', '-q', '--detach');
  assert.deepEqual(companionRoots(lab.backWt, lab.story), [fs.realpathSync(lab.front)]);
});

test('T3 8.55-TestGate_Hermano_BaseBifurcacion_SoloLoQueLeeLoTocado @story-8.55 @ac-3 @ac-4 — el hermano mide desde su bifurcación y corre sólo lo que lee lo tocado', () => {
  // 🔴 mutación: con el marcador de otro repo la base cae a HEAD, «no sé qué se tocó», y corren todas las suites del hermano.
  const lab = laboratorioDeWorktrees();
  fs.writeFileSync(path.join(lab.frontWt, 'scripts', 'lib', 'acme.js'), 'module.exports = 2;\n');
  commitear(lab.frontWt, 'el cambio de la story');
  const home = casa();
  markerFalso(home, 't855a', lab.backWt, lab.story);
  const r = spawnSync('bash', [TEST_GATE, lab.backWt, lab.story], { encoding: 'utf8', env: entorno(home, 't855a'), cwd: lab.backWt });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const art = artefacto(lab.backWt);
  assert.equal(art.companions.length, 1, JSON.stringify(art.companions));
  assert.equal(art.companions[0].root, lab.frontWt, 'el hermano es el worktree de la misma rama');
  const delHermano = artefacto(lab.frontWt);
  assert.equal(delHermano.coverage.touched_base.source, 'bifurcacion', JSON.stringify(delHermano.coverage.touched_base));
  assert.equal(delHermano.totals.suites, 1, `corre sólo la que lee lo tocado: ${JSON.stringify(delHermano.totals)}`);
  assert.match(r.stdout + r.stderr, /DIFERIDA otra\.test\.js — la corrida cruzada .* corre sólo las suites que leen lo tocado/);
});

test('T7 8.55-TestGate_HermanoSinAcotar_Sale7_RojoGana @story-8.55 @ac-5 @ac-7 — sin poder acotar sale 7 y el check queda sin-acotar; un rojo de otro hermano gana', () => {
  // 🔴 mutación: sin base el hermano corre la suite completa (o, sin corrida, sale 3 «sin pruebas» como si nada).
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-sinacotar-')));
  const back = repoGit(path.join(raiz, 'Back'), {
    'specs/s.md': STORY({ modificar: ['Front/scripts/lib/acme.js'] }),
    '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - Front\n',
  });
  const front = path.join(raiz, 'Front');
  fs.mkdirSync(front, { recursive: true });
  for (const [rel, texto] of Object.entries(CON_SUITES)) escribir(front, rel, texto);
  git(front, 'init', '-q', '-b', 'trabajo');   // sin origin ni main: no hay bifurcación que buscar
  commitear(front, 'base');
  fs.writeFileSync(path.join(front, 'scripts', 'lib', 'acme.js'), 'module.exports = 3;\n');
  const home = casa();
  const archivoMarker = markerFalso(home, 't855b', back, path.join(back, 'specs', 's.md'));
  const r = spawnSync('bash', [TEST_GATE, back, path.join(back, 'specs', 's.md')], { encoding: 'utf8', env: entorno(home, 't855b'), cwd: back });
  assert.equal(r.status, 7, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout + r.stderr, /sin acotar: la cubre la CI del pedido/);
  const m = JSON.parse(fs.readFileSync(archivoMarker, 'utf8'));
  assert.equal(m.checks.tests, 'sin-acotar', `checks.tests=${m.checks.tests}`);
  const art = artefacto(back);
  assert.equal(art.companions[0].exit, 7);
  assert.equal(art.all_green, false);
  const delHermano = artefacto(front);
  assert.equal(delHermano.unscoped, true);
  assert.equal(delHermano.suite_green, false);
  assert.equal(delHermano.totals.suites || 0, 0, 'no corrió nada');

  // con un segundo hermano en rojo, sale el código del rojo
  const front2 = repoGit(path.join(raiz, 'Front2'), { 'app/package.json': PKG_NODE_TEST, 'app/tests/y.test.js': PRUEBA_ROJA });
  escribir(front2, 'app/src/y.js', 'module.exports = 2;\n');
  fs.writeFileSync(path.join(back, '.tycon', 'advisors.yaml'), 'evidence:\n  companion_repos:\n    - Front\n    - Front2\n');
  fs.writeFileSync(path.join(back, 'specs', 's.md'), STORY({ modificar: ['Front/scripts/lib/acme.js'], crear: ['Front2/app/src/y.js'] }));
  const r2 = spawnSync('bash', [TEST_GATE, back, path.join(back, 'specs', 's.md')], { encoding: 'utf8', env: entorno(home, 't855b'), cwd: back });
  assert.notEqual(r2.status, 7, `un rojo gana sobre «sin acotar»\n${r2.stdout}\n${r2.stderr}`);
  assert.notEqual(r2.status, 0);
  assert.match(String(JSON.parse(fs.readFileSync(archivoMarker, 'utf8')).checks.tests), /^red/);
});

test('T14 8.55-TestGate_RepoConStoryDeOtroRepo_Acotada @story-8.55 @ac-3 @ac-4 — un repo con la ruta de una story de otro repo también se acota', () => {
  // 🔴 mutación: `test-gate.sh <público> <story del privado>`: el marcador es de otro repo, la base cae a
  //    HEAD, «no sé qué se tocó», y corren todas las suites del repo de código.
  const lab = laboratorioDeWorktrees();
  fs.writeFileSync(path.join(lab.frontWt, 'scripts', 'lib', 'acme.js'), 'module.exports = 4;\n');
  commitear(lab.frontWt, 'el cambio de la story');
  const home = casa();
  markerFalso(home, 't855c', lab.backWt, lab.story);
  const r = spawnSync('bash', [TEST_GATE, lab.frontWt, lab.story], { encoding: 'utf8', env: entorno(home, 't855c'), cwd: lab.frontWt });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const art = artefacto(lab.frontWt);
  assert.equal(art.coverage.touched_base.source, 'bifurcacion', JSON.stringify(art.coverage.touched_base));
  assert.equal(art.totals.suites, 1, `corre sólo la que lee lo tocado: ${JSON.stringify(art.totals)}`);
  assert.match(r.stdout + r.stderr, /DIFERIDA otra\.test\.js/);
});

/** Un repo de código con suites.json y sin bifurcación posible (sin origin ni main), con un cambio sin commitear. */
function frenteSinBase(raiz) {
  const front = path.join(raiz, 'Front');
  fs.mkdirSync(front, { recursive: true });
  for (const [rel, texto] of Object.entries(CON_SUITES)) escribir(front, rel, texto);
  git(front, 'init', '-q', '-b', 'trabajo');
  commitear(front, 'base');
  fs.writeFileSync(path.join(front, 'scripts', 'lib', 'acme.js'), 'module.exports = 5;\n');
  return front;
}

test('T16 8.55-TestGate_SinAcotarGanaAlVerde @story-8.55 @ac-7 — con el repo de la story en verde y el hermano sin acotar, el total es 7', () => {
  // 🔴 mutación: «sin acotar» se pierde detrás del verde del repo de la story y el total sale 0.
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-verde7-')));
  const back = repoGit(path.join(raiz, 'Back'), {
    'specs/s.md': STORY({ modificar: ['Front/scripts/lib/acme.js'] }),
    '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - Front\n',
    'package.json': PKG_NODE_TEST, 'test/b.test.js': PRUEBA_VERDE,
  });
  frenteSinBase(raiz);
  const home = casa();
  const archivoMarker = markerFalso(home, 't855d', back, path.join(back, 'specs', 's.md'));
  const r = spawnSync('bash', [TEST_GATE, back, path.join(back, 'specs', 's.md')], { encoding: 'utf8', env: entorno(home, 't855d'), cwd: back });
  assert.equal(r.status, 7, `${r.stdout}\n${r.stderr}`);
  assert.equal(artefacto(back).suite_green, true, 'el repo de la story sí está verde');
  // y «sin acotar» sube arriba: quien lee sólo el nivel de arriba no lo puede leer verde
  assert.equal(artefacto(back).unscoped, true, JSON.stringify(artefacto(back)));
  assert.equal(artefacto(back).merge_requires_ci, true);
  assert.match(artefacto(back).unscoped_reason, /Front/);
  assert.equal(JSON.parse(fs.readFileSync(archivoMarker, 'utf8')).checks.tests, 'sin-acotar');
});

test('T17 8.55-TestGate_RepoConStoryDeOtroRepo_SinAcotar @story-8.55 @ac-5 — un repo con la story de otro, sin forma de acotar, sale 7 sin correr nada', () => {
  // 🔴 mutación: la forma directa (sin pasar por el hermano) corre todas las suites del repo de código.
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'directo7-')));
  const back = repoGit(path.join(raiz, 'Back'), { 'specs/s.md': STORY({ modificar: ['Front/scripts/lib/acme.js'] }) });
  const front = frenteSinBase(raiz);
  const home = casa();
  const archivoMarker = markerFalso(home, 't855e', back, path.join(back, 'specs', 's.md'));
  const r = spawnSync('bash', [TEST_GATE, front, path.join(back, 'specs', 's.md')], { encoding: 'utf8', env: entorno(home, 't855e'), cwd: front });
  assert.equal(r.status, 7, `${r.stdout}\n${r.stderr}`);
  const art = artefacto(front);
  assert.equal(art.unscoped, true);
  assert.equal(art.merge_requires_ci, true);
  assert.equal(art.totals.suites || 0, 0);
  assert.equal(JSON.parse(fs.readFileSync(archivoMarker, 'utf8')).checks.tests, 'sin-acotar');
});

test('T18 8.55-TestGate_Salida7DeOtroCorredor_EsRojo @story-8.55 @ac-5 @ac-7 — un 7 sin la constancia de «sin acotar» es un rojo', () => {
  // 🔴 mutación: cualquier salida 7 (jest, vitest, npm test, dotnet o una suite) pasa a «sin-acotar» y no frena nada.
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'siete-rojo-')));
  // las pruebas en verde y después un 7; con `&&` y un node, el guion de npm se lee igual en sh y en cmd (Windows)
  const repo = repoGit(path.join(raiz, 'R'), {
    'package.json': JSON.stringify({ name: 'r', version: '1.0.0', scripts: { test: 'node --test && node -e "process.exit(7)"' } }) + '\n',
    'test/a.test.js': PRUEBA_VERDE,
  });
  const home = casa();
  const archivoMarker = markerFalso(home, 't855f', repo, path.join(repo, 'no-hay.md'));
  const r = spawnSync('bash', [TEST_GATE, repo, '9.26'], { encoding: 'utf8', env: entorno(home, 't855f'), cwd: repo });
  assert.equal(r.status, 1, `${r.stdout}\n${r.stderr}`);
  // la herramienta que sale 7 cuenta como falla apenas termina, antes de que nadie lo lea como «sin acotar»
  assert.match(r.stderr, /node-test salió 7: cuenta como falla \(1\)/);
  const m = JSON.parse(fs.readFileSync(archivoMarker, 'utf8'));
  assert.match(String(m.checks.tests), /^red/, `checks.tests=${m.checks.tests}`);
});

test('T19 TestGate_VitestSinPaqueteDeCobertura_NoEsRojo — sin @vitest/coverage-v8 las pruebas se corren sin cobertura y se dice qué instalar', () => {
  // 🔴 mutación: tomar la salida de vitest sin el paquete de la cobertura como el resultado de las pruebas deja el check
  //    en rojo con todas las pruebas en verde, y el cierre del modo autónomo lo cuenta como una vuelta que no converge.
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vitest-sin-cob-')));
  const repo = repoGit(path.join(raiz, 'R'), {
    'package.json': JSON.stringify({ name: 'r', version: '1.0.0', devDependencies: { vitest: '^2.0.0' } }) + '\n',
    'src/a.test.ts': "import { test } from 'vitest'; test('ok', () => {});\n",
  });
  // un npx de juguete: con --coverage falta el paquete, como en un repo nuevo; sin él, las pruebas pasan
  const bin = path.join(raiz, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npx'), [
    '#!/bin/sh',
    'case " $* " in *" --coverage "*) echo " MISSING DEPENDENCY  Cannot find dependency \'@vitest/coverage-v8\'" >&2; exit 1;; esac',
    'out=""; prev=""; for a in "$@"; do [ "$prev" = "--outputFile" ] && out="$a"; prev="$a"; done',
    'echo \'{"numTotalTests":3,"numPassedTests":3,"numFailedTests":0,"numPendingTests":0,"success":true,"testResults":[]}\' > "$out"',
    'exit 0', ''].join('\n'));
  fs.chmodSync(path.join(bin, 'npx'), 0o755);
  const home = casa();
  const archivoMarker = markerFalso(home, 'tcob', repo, path.join(repo, 'no-hay.md'));
  const r = spawnSync('bash', [TEST_GATE, repo, '9.27'], { encoding: 'utf8', env: entorno(home, 'tcob', { PATH: `${bin}${path.delimiter}${process.env.PATH}` }), cwd: repo });
  assert.match(r.stderr, /cobertura no medida: falta @vitest\/coverage-v8 \(instalalo en el repo: npm i -D @vitest\/coverage-v8\)/, `${r.stdout}\n${r.stderr}`);
  const m = JSON.parse(fs.readFileSync(archivoMarker, 'utf8'));
  assert.strictEqual(m.checks.tests, 'green', `checks.tests=${m.checks.tests}`);
  assert.strictEqual(artefacto(repo).totals.passed, 3);
  // quien lee sólo el informe (el revisor de cobertura) ve por qué no hay cobertura
  assert.match(JSON.stringify(artefacto(repo)), /cobertura no medida: falta @vitest\/coverage-v8/);
});

test('T22 8.55-HermanoEnWorktree_RutaConPuntosSigueResolviendo @story-8.55 @ac-2 — «../<hermano>/x» se asigna al worktree del hermano', () => {
  // 🔴 mutación: con el hermano en su worktree, la ruta «../Front/x» de la story cae en el
  //    checkout compartido y deja de ser del hermano: `targets` la pierde sin aviso y su suite puede no correr.
  const lab = laboratorioDeWorktrees({ story: STORY({ modificar: ['../Front/scripts/lib/acme.js'] }) });
  const r = spawnSync(process.execPath, [COMPANION_LIB, 'targets', lab.backWt, lab.story], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const [root, , archivos] = r.stdout.trim().split('\x1f');
  assert.equal(root, lab.frontWt, r.stdout);
  assert.equal(archivos, 'scripts/lib/acme.js');
});

test('T23 8.55-MismoRepoEnOtroWorktree_NoEsCruzada @story-8.55 @ac-3 — un worktree del mismo repo no es otro repo', () => {
  // 🔴 mutación: el checkout principal con la story en un worktree del mismo repo se toma como
  //    corrida cruzada (toplevels distintos): se acota o sale 7 «sin acotar» sin ser una story de otro repo.
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mismo-repo-')));
  const code = repoGit(path.join(raiz, 'Code'), { ...CON_SUITES, 'specs/s.md': STORY({ modificar: ['scripts/lib/acme.js'] }) });
  const wt = path.join(raiz, 'Code-wt');
  git(code, 'worktree', 'add', '-q', '-b', 'feat', wt);
  const home = casa();
  const r = spawnSync('bash', [TEST_GATE, code, path.join(wt, 'specs', 's.md')], { encoding: 'utf8', env: entorno(home, 't855g'), cwd: code });
  assert.doesNotMatch(r.stdout + r.stderr, /la story vive en otro repo/, `${r.stdout}\n${r.stderr}`);
});

test('T24 8.55-HermanoSubcarpeta_SigueSiendoLaSubcarpeta @story-8.55 @ac-2 — un hermano declarado como subcarpeta no pasa a ser el repo entero', () => {
  // 🔴 mutación: `Front/sub` declarado vuelve como `Front` (la raíz del checkout en la rama), y
  //    con worktree como `Front-wt` en vez de `Front-wt/sub`. El propio arnés declara un hermano así.
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-sub-')));
  const back = repoGit(path.join(raiz, 'Back'), { 'specs/s.md': STORY({}), '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - ../Front/sub\n' });
  const front = repoGit(path.join(raiz, 'Front'), { 'sub/a.js': '1\n' });
  assert.deepEqual(companionRoots(back, path.join(back, 'specs', 's.md')), [path.join(front, 'sub')], 'todo en main: la subcarpeta');
  const backWt = path.join(raiz, 'Back-wt'); git(back, 'worktree', 'add', '-q', '-b', 'story/y', backWt);
  const frontWt = path.join(raiz, 'Front-wt'); git(front, 'worktree', 'add', '-q', '-b', 'story/y', frontWt);
  assert.deepEqual(companionRoots(backWt, path.join(backWt, 'specs', 's.md')), [path.join(fs.realpathSync(frontWt), 'sub')], 'con worktree: su subcarpeta');
});

test('T25 8.55-MatrizLeeLaEvidenciaDelHermanoEnSuWorktree @story-8.55 @ac-2 — la matriz cuenta lo que el portón dejó en el worktree del hermano', () => {
  // 🔴 mutación: el portón escribe en Front-wt y la matriz mira sólo Front: «evidencia en repos
  //    NO declarados: Front-wt — NO cuenta».
  const lab = laboratorioDeWorktrees();
  fs.writeFileSync(path.join(lab.frontWt, 'scripts', 'lib', 'acme.js'), 'module.exports = 6;\n');
  commitear(lab.frontWt, 'el cambio de la story');
  const home = casa();
  markerFalso(home, 't855h', lab.backWt, lab.story);
  const g = spawnSync('bash', [TEST_GATE, lab.backWt, lab.story], { encoding: 'utf8', env: entorno(home, 't855h'), cwd: lab.backWt });
  assert.equal(g.status, 0, `${g.stdout}\n${g.stderr}`);
  const m = spawnSync(process.execPath, [path.join(SCRIPTS, 'runtime-matrix.js'), '--story', lab.story, '--json'], { encoding: 'utf8', env: entorno(home, 't855h'), cwd: lab.backWt });
  assert.doesNotMatch(m.stdout + m.stderr, /repos NO declarados[^\n]*Front-wt/, `${m.stdout}\n${m.stderr}`.slice(-2000));
});

test('T26 8.55-GitQueNoContesta_SeDice @story-8.55 @ac-2 @ac-3 — cuando git no puede contestar, se dice y nada se toma como cruzado', () => {
  // 🔴 mutación: un hermano declarado que no es un repo git cae al declarado
  //    sin aviso, y una story fuera de git se compara como «otro repo» (con bash 3.2, `cd ""` no falla).
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'git-mudo-')));
  const back = repoGit(path.join(raiz, 'Back'), { 'specs/s.md': STORY({}), '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - ../SinGit\n' });
  fs.mkdirSync(path.join(raiz, 'SinGit'));
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'lib', 'companion-repos.js'), 'targets', back, path.join(back, 'specs', 's.md')], { encoding: 'utf8' });
  assert.match(r.stderr, /no pude listar los worktrees de [^\n]*SinGit/, r.stderr);

  const suelta = path.join(raiz, 'suelta');
  fs.mkdirSync(suelta);
  fs.writeFileSync(path.join(suelta, 's.md'), STORY({}));
  const code = repoGit(path.join(raiz, 'Code'), CON_SUITES);
  // en Mac, el bash del sistema (3.2); en Windows node no encuentra `/bin/bash`: el bash del PATH
  const g = spawnSync(process.platform === 'win32' ? 'bash' : '/bin/bash', [TEST_GATE, code, path.join(suelta, 's.md')], { encoding: 'utf8', env: entorno(casa(), 't855i'), cwd: code });
  assert.match(g.stderr, /no pude averiguar el repo git de [^\n]*suelta/, g.stderr);
  assert.doesNotMatch(g.stdout + g.stderr, /\[test-gate\] la story vive en otro repo: corren sólo/);
});

// ── el worktree del hermano por el número de la story, cuando las ramas se llaman distinto ───────────────

/**
 * Back (la story `id`) en un worktree de la rama `backRama`; Front (el código, con suites.json) con un worktree por cada
 * rama de `frontRamas`. Las ramas de las specs y del código se llaman distinto y las dos nombran la story.
 */
function laboratorioPorNumero({ id = '1.4', backRama = 'docs/conciliacion-1-4-impl', frontRamas = ['feat/conciliacion-1-4-x'], story } = {}) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-num-')));
  const back = repoGit(path.join(raiz, 'Back'), {
    'specs/s.md': (story || STORY({ modificar: ['Front/scripts/lib/acme.js'] })).replace('story: "9.26"', `story: "${id}"`),
    '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - Front\n',
  });
  const front = repoGit(path.join(raiz, 'Front'), CON_SUITES);
  const backWt = path.join(raiz, 'Back-wt');
  git(back, 'worktree', 'add', '-q', '-b', backRama, backWt);
  const frontWts = frontRamas.map((rama, i) => {
    const wt = path.join(raiz, `Front-wt${i}`);
    git(front, 'worktree', 'add', '-q', '-b', rama, wt);
    return fs.realpathSync(wt);
  });
  return { raiz, back, front: fs.realpathSync(front), backWt: fs.realpathSync(backWt), frontWts, story: path.join(backWt, 'specs', 's.md') };
}
/** `companionRoots` en un proceso aparte, para leer también sus avisos por stderr. `env`: el entorno, si no el de la prueba. */
function hermanosConAvisos(repo, story, env) {
  const r = spawnSync(process.execPath, ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(COMPANION_LIB)}).companionRoots(process.argv[1], process.argv[2])))`, repo, story], { encoding: 'utf8', ...(env ? { env } : {}) });
  assert.equal(r.status, 0, r.stderr);
  return { roots: JSON.parse(r.stdout), avisos: r.stderr };
}

test('T1 HermanoMismoNombre_GanaSobreElNumero @story-7.34 @ac-1 — con una rama de mismo nombre, ésa', () => {
  const lab = laboratorioPorNumero({ backRama: 'story/1-4', frontRamas: ['feat/otra-1-4', 'story/1-4'] });
  const { roots, avisos } = hermanosConAvisos(lab.backWt, lab.story);
  assert.deepEqual(roots, [lab.frontWts[1]]);
  assert.doesNotMatch(avisos, /nombra la story|no elijo|checkout principal/, avisos);
});

test('T2 HermanoPorNumero_UnoSolo_LoEligeYLoDice @story-7.34 @ac-2 — ramas distintas que nombran la story: el worktree, dicho', () => {
  // 🔴 mutación: sin rama de mismo nombre el hermano es el checkout principal (otra rama): la guía no ve las pantallas.
  const lab = laboratorioPorNumero();
  const { roots, avisos } = hermanosConAvisos(lab.backWt, lab.story);
  assert.deepEqual(roots, [lab.frontWts[0]]);
  assert.match(avisos, new RegExp(`${lab.frontWts[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n]*feat/conciliacion-1-4-x`), avisos);
  // Mayúsculas y punto: un número con letras y otro con punto también se reconocen.
  const ca = laboratorioPorNumero({ id: 'CA-3', backRama: 'docs/CA-3-impl', frontRamas: ['feature/ca-3-validez'] });
  assert.deepEqual(hermanosConAvisos(ca.backWt, ca.story).roots, [ca.frontWts[0]]);
  const punto = laboratorioPorNumero({ id: '11.15', backRama: 'docs/x', frontRamas: ['feat/story-11.15-sso'] });
  assert.deepEqual(hermanosConAvisos(punto.backWt, punto.story).roots, [punto.frontWts[0]]);
});

test('T3 HermanoPorNumero_PalabraEntera @story-7.34 @ac-3 — 1.4 no es 11-4, 1-45 ni 21.4', () => {
  const { ramaNombraLaStory } = require(COMPANION_LIB);
  // Tampoco es parte de un número más largo: `1.4.2` y `2-1-4` son otras stories.
  for (const rama of ['feat/11-4-x', 'feat/1-45', 'feat/21.4', 'feat/x1-4', 'feat/1-4y', 'feat/1.4.2', 'feat/2-1-4-x']) {
    assert.equal(ramaNombraLaStory(rama, '1.4'), false, rama);
  }
  for (const rama of ['feat/conciliacion-1-4-x', 'feat/1_4', 'docs/story-1.4', '1-4']) assert.equal(ramaNombraLaStory(rama, '1.4'), true, rama);
  assert.equal(ramaNombraLaStory('feature/ca-3-x', 'CA-3'), true);
  assert.equal(ramaNombraLaStory('feature/aca-3-x', 'CA-3'), false);
  // Un id sin número (la story sin `story:` y con un nombre libre) no se busca en las ramas.
  assert.equal(ramaNombraLaStory('feat/rediseno', 'rediseno'), false);
  assert.equal(ramaNombraLaStory('feat/1-4', null), false);
  // Con el arranque y el final que trae git: nada de expresiones del id (seguridad).
  assert.equal(ramaNombraLaStory('feat/1x4', '1.4'), false);
});

// Renglón 4 de la fila del 21/11 (8.274 B): el portón eligió como público el único worktree cuya rama nombra la story, y era
// el de la tanda anterior, atrás de main: dio un rojo que main ya había arreglado. Por el número sólo se elige una copia que
// ya trae su main; una atrás no se elige, y se dice. La de la misma rama sigue ganando, como antes.
test('T1 HermanoPorNumero_AtrasDeMain_NoLoElige — una copia vieja de otra tanda no se elige por el número', () => {
  const lab = laboratorioPorNumero({ id: '8.268', backRama: 'story/8.268-c', frontRamas: ['story/8.268-b-medicion'] });
  const origen = path.join(lab.raiz, 'Front-origen.git');
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', origen]);
  git(lab.front, 'remote', 'add', 'origin', origen);
  git(lab.front, 'push', '-q', 'origin', 'main');
  // main sigue con un arreglo que la copia vieja no trae
  escribir(lab.front, 'scripts/lib/arreglo.js', 'module.exports = 1;\n');
  git(lab.front, 'add', '-A');
  git(lab.front, '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', 'commit', '-q', '-m', 'el arreglo en main');
  git(lab.front, 'push', '-q', 'origin', 'main');
  git(lab.front, 'fetch', '-q', 'origin');
  const atras = hermanosConAvisos(lab.backWt, lab.story);
  assert.deepEqual(atras.roots, [lab.front], 'ya entró y quedó atrás de main: el declarado');
  assert.match(atras.avisos, /ya entró a main y está atrás de origin\/main/, atras.avisos);
  // con trabajo propio, aunque esté atrás de main, es el código de la story: se elige como siempre. Sin commitear también
  // cuenta (lo encontró el pase adversarial)
  escribir(lab.frontWts[0], 'scripts/lib/tanda.js', 'module.exports = 2;\n');
  assert.deepEqual(hermanosConAvisos(lab.backWt, lab.story).roots, [lab.frontWts[0]], 'trabajo sin commitear');
  git(lab.frontWts[0], 'add', '-A');
  git(lab.frontWts[0], '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', 'commit', '-q', '-m', 'trabajo de la tanda');
  assert.deepEqual(hermanosConAvisos(lab.backWt, lab.story).roots, [lab.frontWts[0]], 'trabajo commiteado');
});

test('T4 HermanoPorNumero_DosCandidatos_NoElige @story-7.34 @ac-4 — dos worktrees con el número: el declarado y se dice', () => {
  const lab = laboratorioPorNumero({ frontRamas: ['feat/conciliacion-1-4-x', 'feature/1-4-lista-negra'] });
  const { roots, avisos } = hermanosConAvisos(lab.backWt, lab.story);
  assert.deepEqual(roots, [lab.front]);
  assert.match(avisos, /no elijo/, avisos);
  assert.match(avisos, /feat\/conciliacion-1-4-x/, avisos);
  assert.match(avisos, /feature\/1-4-lista-negra/, avisos);
});

test('T5 HermanoEnOtraRama_SeDice @story-7.34 @ac-5 — sin worktree, el checkout principal en otra rama se dice', () => {
  const lab = laboratorioPorNumero({ backRama: 'docs/z', frontRamas: ['feat/sin-numero'] });
  const { roots, avisos } = hermanosConAvisos(lab.backWt, lab.story);
  assert.deepEqual(roots, [lab.front]);
  assert.match(avisos, /checkout principal[^\n]*rama main/, avisos);
  // Con el principal en la misma rama que la story (todo en main), nada que decir.
  const enMain = laboratorioPorNumero({ frontRamas: [] });
  const r = hermanosConAvisos(enMain.back, path.join(enMain.back, 'specs', 's.md'));
  assert.deepEqual(r.roots, [enMain.front]);
  assert.equal(r.avisos, '', r.avisos);
});

// Fila 123 del 23/11: desde una copia en un commit suelto, el portón tomó como hermanas las copias de OTRA sesión sólo por
// el número de la historia, y pisó sus informes. Con la cabeza suelta no se adivina: vale la rama de la corrida que dejó
// quien armó el clon (lib/private-tree.js cloneWithDisk). Y el número no elige una copia donde trabaja otra sesión viva.
test('T7 HermanoPorNumero_CabezaSuelta_NoAdivina — en un commit suelto, el declarado y se dice', () => {
  // 🔴 mutación: con la cabeza suelta el número elige el worktree de otra sesión
  const lab = laboratorioPorNumero();
  git(lab.backWt, 'checkout', '-q', '--detach');
  const { roots, avisos } = hermanosConAvisos(lab.backWt, lab.story);
  assert.deepEqual(roots, [lab.front]);
  assert.match(avisos, /commit suelto[^\n]*no elijo[^\n]*feat\/conciliacion-1-4-x/, avisos);
  // Sin worktree que nombre la story, el declarado, y nada que decir.
  const sinNumero = laboratorioPorNumero({ frontRamas: ['feat/sin-numero'] });
  git(sinNumero.backWt, 'checkout', '-q', '--detach');
  const r = hermanosConAvisos(sinNumero.backWt, sinNumero.story);
  assert.deepEqual(r.roots, [sinNumero.front]);
  assert.equal(r.avisos, '', r.avisos);
});

test('T8 ArbolArmado_ClonEnCommitSuelto_EligePorLaRamaDeOrigen — el clon del árbol armado lleva la rama de la corrida', () => {
  // 🔴 mutación: sin la rama de origen, el clon en un commit suelto mide el checkout compartido (el caso del 26/10)
  const { cloneWithDisk } = require('../lib/private-tree.js');
  const lab = laboratorioPorNumero();
  const clon = path.join(lab.raiz, 'Back-clon');
  cloneWithDisk(lab.backWt, clon);
  const deLaStory = path.join(clon, 'specs', 's.md');
  const { roots, avisos } = hermanosConAvisos(fs.realpathSync(clon), deLaStory);
  assert.deepEqual(roots, [lab.frontWts[0]], avisos);
  assert.match(avisos, /nombra la story 1\.4/, avisos);
  // un clon a una versión fija (la del servidor o main) no es el código de la corrida: no lleva su rama
  const fijo = path.join(lab.raiz, 'Back-fijo');
  cloneWithDisk(lab.backWt, fijo, { at: execFileSync('git', ['-C', lab.backWt, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() });
  assert.deepEqual(hermanosConAvisos(fs.realpathSync(fijo), path.join(fijo, 'specs', 's.md')).roots, [lab.front]);
});

test('T9 HermanoPorNumero_OtraSesionViva_NoLoElige — dos sesiones sobre el mismo número: no elige la copia de la otra y lo dice', () => {
  // 🔴 mutación: el número elige la copia donde trabaja otra sesión, y el portón pisa sus informes
  const lab = laboratorioPorNumero();
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-casa-')));
  const transcripcion = (sid, cwd) => {
    const dir = path.join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${sid}.jsonl`), `${JSON.stringify({ type: 'user', cwd, message: { content: 'sigo con la 1.4' } })}\n`);
  };
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: 'yo' };
  delete env.TYCON_SESSION_ID; delete env.CODEX_SESSION_ID;
  transcripcion('yo', lab.backWt);
  transcripcion('otra', lab.frontWts[0]);
  const r = hermanosConAvisos(lab.backWt, lab.story, env);
  assert.deepEqual(r.roots, [lab.front]);
  assert.match(r.avisos, /nombra la story 1\.4[^\n]*otra sesión[^\n]*no lo elijo/, r.avisos);
  // la propia sesión trabajando en esa copia no la saca: se elige como siempre
  const sola = laboratorioPorNumero();
  transcripcion('yo', sola.frontWts[0]);
  assert.deepEqual(hermanosConAvisos(sola.backWt, sola.story, env).roots, [sola.frontWts[0]]);
});

test('T6 TestGate_CorreElHermanoElegidoPorNumero @story-7.34 @ac-8 — el portón corre la suite del worktree elegido', () => {
  const lab = laboratorioPorNumero();
  fs.writeFileSync(path.join(lab.frontWts[0], 'scripts', 'lib', 'acme.js'), 'module.exports = 2;\n');
  commitear(lab.frontWts[0], 'el cambio de la story');
  const home = casa();
  markerFalso(home, 't734a', lab.backWt, lab.story);
  const r = spawnSync('bash', [TEST_GATE, lab.backWt, lab.story], { encoding: 'utf8', env: entorno(home, 't734a'), cwd: lab.backWt });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const art = artefacto(lab.backWt);
  assert.deepEqual((art.companions || []).map((c) => c.root), [lab.frontWts[0]], JSON.stringify(art.companions));
});

test('T16 Matriz_EvidenciaDelHermanoElegidoPorNumero @story-7.34 @ac-7 — la matriz cuenta la evidencia del worktree elegido', () => {
  const lab = laboratorioPorNumero();
  fs.writeFileSync(path.join(lab.frontWts[0], 'scripts', 'lib', 'acme.js'), 'module.exports = 6;\n');
  commitear(lab.frontWts[0], 'el cambio de la story');
  const home = casa();
  markerFalso(home, 't734b', lab.backWt, lab.story);
  const g = spawnSync('bash', [TEST_GATE, lab.backWt, lab.story], { encoding: 'utf8', env: entorno(home, 't734b'), cwd: lab.backWt });
  assert.equal(g.status, 0, `${g.stdout}\n${g.stderr}`);
  const m = spawnSync(process.execPath, [path.join(SCRIPTS, 'runtime-matrix.js'), '--story', lab.story, '--json'], { encoding: 'utf8', env: entorno(home, 't734b'), cwd: lab.backWt });
  assert.doesNotMatch(m.stdout + m.stderr, /repos NO declarados[^\n]*Front-wt0/, `${m.stdout}\n${m.stderr}`.slice(-2000));
  // La evidencia se busca en el worktree elegido, no sólo «no se acusa»: su carpeta entra en las que lee la matriz.
  fs.mkdirSync(path.join(lab.frontWts[0], '.advisors', 'dod-runtime'), { recursive: true });
  const m2 = spawnSync(process.execPath, [path.join(SCRIPTS, 'runtime-matrix.js'), '--story', lab.story, '--json'], { encoding: 'utf8', env: entorno(home, 't734b'), cwd: lab.backWt });
  const json = JSON.parse(m2.stdout.slice(m2.stdout.indexOf('{'), m2.stdout.lastIndexOf('}') + 1));
  assert.ok((json.evidenceDirs || []).some((d) => d.startsWith(lab.frontWts[0])), JSON.stringify(json.evidenceDirs));
});

test('NumeroDeLaStory_SinCampoStory_SaleDelNombre @story-7.34 @ac-2 — sin `story:`, el número sale del nombre del archivo', () => {
  // 🔴 mutación: `story-1-4-y.md` sin `story:` da el nombre entero como número y nunca elige.
  const { numeroDeLaStory } = require(COMPANION_LIB);
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'numero-')));
  const sin = (nombre) => { const p = path.join(dir, nombre); fs.writeFileSync(p, '---\ntitle: x\n---\n# x\n'); return p; };
  assert.equal(numeroDeLaStory(sin('story-1-4-y.md')), '1.4');
  assert.equal(numeroDeLaStory(sin('story-1.4-y.md')), '1.4');
  assert.equal(numeroDeLaStory(sin('1-4-y.md')), '1.4');
  assert.equal(numeroDeLaStory(sin('rediseno-del-tablero.md')), null);
  const con = path.join(dir, 'story-9-9-z.md');
  fs.writeFileSync(con, '---\nstory: "CA-3"\n---\n');
  assert.equal(numeroDeLaStory(con), 'CA-3', 'el campo `story:` manda sobre el nombre');
});

test('T7.35 Sibling_NotAGitRepo_OneExactWarning @story-7.35 @ac-10 — un hermano que no es repo git se usa tal cual, con un aviso exacto y una vez', () => {
  // un hermano declarado sin git (la copia instalada del arnés, una ruta mal puesta): se avisa, porque callar esconde la
  // ruta mal declarada (T26 de este archivo), pero con el motivo exacto y sin el error crudo de git
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-sin-git-')));
  const back = repoGit(path.join(raiz, 'Back'), {
    'specs/s.md': STORY({ modificar: ['Front/scripts/lib/acme.js'] }).replace('story: "9.26"', 'story: "1.4"'),
    '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - Front\n',
  });
  const front = path.join(raiz, 'Front');
  fs.mkdirSync(path.join(front, 'scripts', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(front, 'scripts', 'lib', 'acme.js'), 'module.exports = 1;\n');
  const backWt = path.join(raiz, 'Back-wt');
  git(back, 'worktree', 'add', '-q', '-b', 'docs/x-1-4', backWt);
  const { roots, avisos } = hermanosConAvisos(fs.realpathSync(backWt), path.join(backWt, 'specs', 's.md'));
  assert.deepEqual(roots, [front]);
  const lineas = avisos.split('\n').filter(Boolean);
  assert.equal(lineas.length, 1, avisos);
  assert.match(lineas[0], /no es un repo git, uso la carpeta tal cual/);
  assert.doesNotMatch(avisos, /fatal:/, 'sin el error crudo de git');
});

// ── El hermano que no está al lado se busca en la raíz de repos ──────────────────────────────
// Desde una carpeta de `worktrees/`, `../tycon-harness` no existe aunque el hermano esté clonado en la raíz de repos.

const EVIDENCE_LIB = path.join(SCRIPTS, 'lib', 'evidence-config.js');

/** Un repo de historias en `<lab>/worktrees/hm-x` que declara `declarados`, y la raíz de repos `<lab>/repos`. */
function labRaiz(declarados) {
  const lab = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-raiz-')));
  const yaml = `evidence:\n  companion_repos:\n${declarados.map((d) => `    - ${d}\n`).join('')}`;
  const hm = repoGit(path.join(lab, 'worktrees', 'hm-x'), { 'specs/s.md': STORY(), '.tycon/advisors.yaml': yaml });
  const repos = path.join(lab, 'repos');
  fs.mkdirSync(repos, { recursive: true });
  return { lab, hm, repos };
}

/** Corre `fn` con `TYCON_REPOS_ROOT` apuntando a `raiz`, y deja el entorno como estaba. */
function conRaiz(raiz, fn) {
  const antes = process.env.TYCON_REPOS_ROOT;
  process.env.TYCON_REPOS_ROOT = raiz;
  try { return fn(); } finally { if (antes === undefined) delete process.env.TYCON_REPOS_ROOT; else process.env.TYCON_REPOS_ROOT = antes; }
}

test('T1 8.229-Companion_RelativeMissing_FoundInReposRoot @story-8.229 @ac-1 — la ruta relativa o el nombre que no está al lado sale de la raíz de repos', () => {
  const { parseEvidenceConfig } = require(EVIDENCE_LIB);
  for (const declarado of ['../tycon-harness', 'tycon-harness']) {
    const { hm, repos } = labRaiz([declarado]);
    const arnes = repoGit(path.join(repos, 'tycon-harness'), { 'README.md': 'x\n' });
    const cfg = conRaiz(repos, () => parseEvidenceConfig(hm));
    assert.deepEqual(cfg.roots, [arnes], declarado);
    assert.deepEqual(cfg.missing, [], declarado);
  }
});

test('T2 8.229-Companion_FoundInReposRoot_SaysSo @story-8.229 @ac-2 — el camino tomado se dice en modo normal, en modo freno y por companionRoots', () => {
  const { parseEvidenceConfig } = require(EVIDENCE_LIB);
  const { companionRoots } = require(COMPANION_LIB);
  const { hm, repos } = labRaiz(['../tycon-harness']);
  const arnes = repoGit(path.join(repos, 'tycon-harness'), { 'README.md': 'x\n' });
  const linea = (ws) => ws.filter((w) => w.includes('`../tycon-harness` no está al lado de') && w.includes(`lo leí de la raíz de repos (${arnes})`));
  conRaiz(repos, () => {
    assert.equal(linea(parseEvidenceConfig(hm).warnings).length, 1, 'modo normal');
    assert.equal(linea(parseEvidenceConfig(hm).warnings).length, 1, 'una segunda llamada lo vuelve a decir');
    const freno = parseEvidenceConfig(hm, { freno: true });
    assert.deepEqual(freno.roots, [arnes], 'modo freno, desde lo commiteado');
    assert.equal(linea(freno.warnings).length, 1, 'modo freno');
    const avisos = [];
    const roots = companionRoots(hm, path.join(hm, 'specs', 's.md'), { onWarning: (w) => avisos.push(w) });
    assert.deepEqual(roots, [arnes]);
    assert.equal(linea(avisos).length, 1, 'companionRoots por onWarning');
  });
});

test('T3 8.229-Companion_RelativeExists_NoFallback @story-8.229 @ac-3 — la ruta que existe al lado se usa como siempre, sin aviso', () => {
  const { parseEvidenceConfig } = require(EVIDENCE_LIB);
  const { lab, hm, repos } = labRaiz(['../tycon-harness']);
  const alLado = repoGit(path.join(lab, 'worktrees', 'tycon-harness'), { 'README.md': 'al lado\n' });
  repoGit(path.join(repos, 'tycon-harness'), { 'README.md': 'otro\n' });
  const cfg = conRaiz(repos, () => parseEvidenceConfig(hm));
  assert.deepEqual(cfg.roots, [alLado]);
  assert.deepEqual(cfg.warnings, []);
});

test('T4 8.229-Companion_NotInReposRoot_StaysMissing @story-8.229 @ac-4 — sin el repo, sin .git o repetido queda faltante; a dos niveles y único, lo encuentra', () => {
  const { parseEvidenceConfig } = require(EVIDENCE_LIB);
  // (a) no está en la raíz
  let l = labRaiz(['../tycon-harness']);
  let cfg = conRaiz(l.repos, () => parseEvidenceConfig(l.hm));
  assert.deepEqual(cfg.missing, ['../tycon-harness']);
  assert.ok(cfg.warnings.some((w) => w.includes(`tampoco está en la raíz de repos (${l.repos})`)), cfg.warnings.join('\n'));
  // (b) una carpeta con ese nombre que no es un repo principal
  l = labRaiz(['../tycon-harness']);
  fs.mkdirSync(path.join(l.repos, 'tycon-harness'));
  cfg = conRaiz(l.repos, () => parseEvidenceConfig(l.hm));
  assert.deepEqual(cfg.missing, ['../tycon-harness']);
  assert.deepEqual(cfg.roots, []);
  // (c) dos candidatos: no elige y los nombra
  l = labRaiz(['../tycon-harness']);
  const a = repoGit(path.join(l.repos, 'a', 'tycon-harness'), { 'README.md': 'a\n' });
  const b = repoGit(path.join(l.repos, 'b', 'tycon-harness'), { 'README.md': 'b\n' });
  cfg = conRaiz(l.repos, () => parseEvidenceConfig(l.hm));
  assert.deepEqual(cfg.missing, ['../tycon-harness']);
  assert.ok(cfg.warnings.some((w) => w.includes(a) && w.includes(b) && w.includes('no elijo')), cfg.warnings.join('\n'));
  // (d) a dos niveles y único
  l = labRaiz(['../tycon-harness']);
  const g = repoGit(path.join(l.repos, 'grupo', 'tycon-harness'), { 'README.md': 'g\n' });
  cfg = conRaiz(l.repos, () => parseEvidenceConfig(l.hm));
  assert.deepEqual(cfg.roots, [g]);
  assert.deepEqual(cfg.missing, []);
});

test('T5 8.229-Companion_ReposRootUnknown_StaysMissingAndSays @story-8.229 @ac-5 — sin raíz de repos, o con un lector que tira, queda faltante y se dice', () => {
  const { parseEvidenceConfig } = require(EVIDENCE_LIB);
  const { hm } = labRaiz(['../tycon-harness']);
  const sinRaiz = parseEvidenceConfig(hm, { resolveReposRoot: () => ({ root: null, roots: [], fuente: 'sin-raiz', motivo: 'sin rutas.repos' }) });
  assert.deepEqual(sinRaiz.missing, ['../tycon-harness']);
  // sin mirar no se sabe si falta o está en otro lado: no cuenta como ausente, y el pase lo frena (T-837)
  assert.deepEqual(sinRaiz.absent, []);
  assert.ok(sinRaiz.warnings.some((w) => w.includes('no pude mirar la raíz de repos (sin rutas.repos)')), sinRaiz.warnings.join('\n'));
  const tira = parseEvidenceConfig(hm, { resolveReposRoot: () => { throw new Error('tycon.json roto'); } });
  assert.deepEqual(tira.missing, ['../tycon-harness']);
  assert.deepEqual(tira.absent, []);
  assert.ok(tira.warnings.some((w) => w.includes('no pude mirar la raíz de repos (tycon.json roto)')), tira.warnings.join('\n'));
});

test('T6 8.229-Companion_AbsoluteOrHome_NoFallback @story-8.229 @ac-6 — una absoluta o con ~/ que no existe no se busca en la raíz', () => {
  const { parseEvidenceConfig } = require(EVIDENCE_LIB);
  const ausente = `no-existe-${process.pid}-${Date.now()}`;
  const abs = path.join(os.tmpdir(), ausente, 'tycon-harness');
  const casaRel = `~/${ausente}/tycon-harness`;
  const { hm, repos } = labRaiz([abs, casaRel]);
  repoGit(path.join(repos, 'tycon-harness'), { 'README.md': 'x\n' });
  const cfg = conRaiz(repos, () => parseEvidenceConfig(hm));
  assert.deepEqual(cfg.roots, []);
  assert.deepEqual(cfg.missing, [abs, casaRel]);
  assert.deepEqual(cfg.warnings, []);
});

// El checkout compartido en `main`, su `origin` y un worktree de la historia 9.1: lo que elige `enLaMismaRama` cuando la
// historia está en la rama `main`. Corre en otro proceso: los avisos se dicen una vez por proceso.
function laboratorioMain({ propio = true } = {}) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-main-')));
  const semilla = repoGit(path.join(raiz, 'semilla'), { 'a.js': '1\n' });
  const origen = path.join(raiz, 'origen.git');
  execFileSync('git', ['clone', '-q', '--bare', semilla, origen]);
  const pub = path.join(raiz, 'pub');
  execFileSync('git', ['clone', '-q', origen, pub]);
  const wt = path.join(raiz, 'pub-wt');
  git(pub, 'worktree', 'add', '-q', '-b', 'story/9.1-x', wt);
  // la rama de la story tiene trabajo propio: no es una copia vieja que ya entró a main (salvo que la prueba pida esa copia)
  if (propio) {
    escribir(wt, 'story.js', 'lo de la story\n');
    git(wt, 'add', '-A');
    git(wt, '-c', 'user.email=lab@lab', '-c', 'user.name=lab', 'commit', '-qm', 'lo de la story');
  }
  return { pub: fs.realpathSync(pub), wt: fs.realpathSync(wt) };
}
function elegir(declarado, rama, numero) {
  const r = spawnSync(process.execPath, ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(COMPANION_LIB)}).enLaMismaRama(...JSON.parse(process.argv[1]))))`,
    JSON.stringify([declarado, rama, numero])], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return { eleccion: JSON.parse(r.stdout), avisos: r.stderr };
}
const NO_LO_ELIJO = /no está al día con origin\/main o tiene cambios: no lo elijo por el nombre de la rama/;

// 🔴 Falla con: la historia lleva el prefijo de su producto (`BCRA-1.1`) y la rama del código del hermano nombra sólo el
// número (`feature/1-1-consulta`): no se la reconocía, y el hermano se leía del checkout compartido, atrasado.
test('CompanionRepos_NumeroConPrefijo_EligeElWorktreeQueNombraSoloElNumero', () => {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-prefijo-')));
  const pub = fs.realpathSync(repoGit(path.join(raiz, 'pub'), { 'a.js': '1\n' }));
  const wt = path.join(raiz, 'pub-wt');
  git(pub, 'worktree', 'add', '-q', '-b', 'feature/1-1-consulta', wt);
  const r = elegir(pub, 'docs/specs-del-producto', 'BCRA-1.1');
  assert.equal(r.eleccion, fs.realpathSync(wt), r.avisos);
  assert.match(r.avisos, /único cuya rama nombra la story 1\.1 \(sin el prefijo BCRA\)/, r.avisos);
  // una rama que nombra el número con el prefijo gana, como hoy
  const conPrefijo = path.join(raiz, 'pub-wt-bcra');
  git(pub, 'worktree', 'add', '-q', '-b', 'feature/bcra-1-1', conPrefijo);
  assert.equal(elegir(pub, 'docs/specs-del-producto', 'BCRA-1.1').eleccion, fs.realpathSync(conPrefijo));
  // sin la del prefijo y con dos que nombran sólo el número: no adivina
  git(pub, 'worktree', 'remove', '--force', conPrefijo);
  git(pub, 'worktree', 'add', '-q', '-b', 'fix/1-1-otra', path.join(raiz, 'pub-wt2'));
  const dos = elegir(pub, 'docs/specs-del-producto', 'BCRA-1.1');
  assert.equal(dos.eleccion, pub, dos.avisos);
  assert.match(dos.avisos, /2 worktrees nombran la story 1\.1/, dos.avisos);
});

// Adentro de un gancho de git, o de un guion que corre otro repo, llegan GIT_DIR y GIT_WORK_TREE de ese repo: con ellos
// `git -C <hermano>` preguntaba por el otro, y la búsqueda caía en el checkout compartido, que puede estar viejo.
test('CompanionRepos_ConElGitDeOtroRepo_EncuentraElWorktree', () => {
  const l = laboratorioMain();
  const otro = repoGit(path.join(path.dirname(l.pub), 'otro'), { 'b.js': '1\n' });
  git(otro, 'branch', 'story/9.1-x');
  const r = spawnSync(process.execPath, ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(COMPANION_LIB)}).enLaMismaRama(...JSON.parse(process.argv[1]))))`,
    JSON.stringify([l.pub, 'story/9.1-x', '9.1'])], { encoding: 'utf8', cwd: otro, env: { ...process.env, GIT_DIR: path.join(otro, '.git'), GIT_WORK_TREE: otro } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout), l.wt, r.stderr);
  assert.doesNotMatch(r.stderr, /no pude leer la raíz git|no pude listar/);
});

// Lo que se pregunta después sobre el hermano encontrado (su nombre, su HEAD, lo que tiene sin commitear) también va sin
// el GIT_DIR del otro repo: si no, se describe al hermano con los datos del repo de afuera.
test('CompanionRepos_ConElGitDeOtroRepo_NombraAlHermano', () => {
  const l = laboratorioMain();
  const otro = repoGit(path.join(path.dirname(l.pub), 'otro'), { 'b.js': '1\n' });
  const r = spawnSync(process.execPath, ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(COMPANION_LIB)}).nombreDelRepo(process.argv[1])))`,
    l.pub], { encoding: 'utf8', cwd: otro, env: { ...process.env, GIT_DIR: path.join(otro, '.git'), GIT_WORK_TREE: otro } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout), path.basename(l.pub), r.stderr);
});

test('CompanionRepos_RamaMain_NoTomaElCompartidoSinMirar @story-8.282 @ac-18', () => {
  const casos = {
    atras: (l) => {
      escribir(l.pub, 'a.js', '2\n');
      git(l.pub, '-c', 'user.email=lab@lab', '-c', 'user.name=lab', 'commit', '-qam', 'nuevo');
      git(l.pub, 'push', '-q', 'origin', 'main');
      git(l.pub, 'reset', '-q', '--hard', 'HEAD~1');
    },
    sucio: (l) => { escribir(l.pub, 'a.js', 'a medio hacer\n'); },
  };
  for (const [nombre, preparar] of Object.entries(casos)) {
    const l = laboratorioMain();
    preparar(l);
    const conNumero = elegir(l.pub, 'main', '9.1');
    assert.equal(conNumero.eleccion, l.wt, `${nombre}: elige por el número`);
    assert.match(conNumero.avisos, NO_LO_ELIJO, nombre);
    const sinNumero = elegir(l.pub, 'main', null);
    assert.equal(sinNumero.eleccion, l.pub, `${nombre}: sin número, el declarado`);
    assert.match(sinNumero.avisos, NO_LO_ELIJO, nombre);
  }
  // al día con su origin/main local y limpio: lo usa, sin aviso
  const l = laboratorioMain();
  const alDia = elegir(l.pub, 'main', '9.1');
  assert.equal(alDia.eleccion, l.pub);
  assert.doesNotMatch(alDia.avisos, NO_LO_ELIJO);
  // sin origin/main (un repo local, sin nada contra qué comparar): como antes, lo usa sin aviso, aunque esté sucio
  const local = laboratorioMain();
  git(local.pub, 'remote', 'remove', 'origin');
  escribir(local.pub, 'a.js', 'a medio hacer\n');
  const sinOrigin = elegir(local.pub, 'main', '9.1');
  assert.equal(sinOrigin.eleccion, local.pub);
  assert.doesNotMatch(sinOrigin.avisos, NO_LO_ELIJO);
  // dentro del gancho del commit, git hereda el índice de otro repo (GIT_INDEX_FILE): no cambia lo que se ve del hermano
  const otro = laboratorioMain();
  const indiceAjeno = path.join(otro.pub, '..', 'indice-ajeno');
  fs.copyFileSync(path.join(otro.pub, '.git', 'index'), indiceAjeno);
  escribir(otro.pub, 'b.js', 'otro contenido\n');
  git(otro.pub, 'add', 'b.js');
  fs.copyFileSync(path.join(otro.pub, '.git', 'index'), indiceAjeno);
  const conIndice = spawnSync(process.execPath, ['-e', `process.stdout.write(String(require(${JSON.stringify(COMPANION_LIB)}).mainAlDia(process.argv[1])))`, l.pub],
    { encoding: 'utf8', env: { ...process.env, GIT_INDEX_FILE: indiceAjeno } });
  assert.equal(conIndice.stdout, 'true', conIndice.stderr);
});

test('CompanionRepos_RamaDeHistoria_ComoHoy @story-8.282 @ac-19', () => {
  const l = laboratorioMain();
  escribir(l.pub, 'a.js', 'sucio: no importa con una rama de historia\n');
  const r = elegir(l.pub, 'story/9.1-x', '9.1');
  assert.equal(r.eleccion, l.wt);
  assert.equal(r.avisos, '');
});

// El checkout compartido avanza `n` commits en main y los empuja: el worktree de la historia queda atrás.
function avanzarMain(l, n) {
  for (let i = 0; i < n; i += 1) {
    escribir(l.pub, `main-${i}.js`, `${i}\n`);
    git(l.pub, 'add', '-A');
    git(l.pub, '-c', 'user.email=lab@lab', '-c', 'user.name=lab', 'commit', '-qm', `main ${i}`);
  }
  git(l.pub, 'push', '-q', 'origin', 'main');
}

test('Hermanos_RamaDeLaHistoriaAtrasada_EligeElAlDiaYAvisa (T8) @story-8.274 @ac-10', () => {
  // la rama de la historia ya entró entera a main y quedó 3 atrás: se usa el checkout en main, al día, y se dice
  for (const rama of ['wt/otro-nombre', 'story/9.1-x']) {
    const l = laboratorioMain({ propio: false });
    avanzarMain(l, 3);
    const r = elegir(l.pub, rama, '9.1');
    assert.equal(r.eleccion, l.pub, `${rama}: elige el clon al día`);
    assert.match(r.avisos, /la rama story\/9\.1-x ya entró a main y está atrás de origin\/main \(3 commits\)/, rama);
    assert.ok(r.avisos.includes(l.pub), `${rama}: nombra el clon que usa`);
  }
  // el ancla de la evidencia sigue la misma elección: queda sobre el clon que midió el portón, no sobre la rama vieja
  const a = laboratorioMain({ propio: false });
  avanzarMain(a, 3);
  const esp = repoGit(path.join(path.dirname(a.pub), 'esp'), { '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - ../pub\n' });
  git(esp, 'checkout', '-q', '-b', 'wt/otro-nombre');
  const ancla = spawnSync(process.execPath, ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(COMPANION_LIB)}).anclasDeLaEvidencia(process.argv[1], '9.1')))`, esp], { encoding: 'utf8' });
  assert.equal(ancla.status, 0, ancla.stderr);
  assert.deepEqual(JSON.parse(ancla.stdout), [{ repo: 'pub', commit: git(a.pub, 'rev-parse', 'HEAD').trim() }]);
  // con un commit propio sin mergear es el código de la historia: se usa igual, y se dice cuánto está atrás
  const p = laboratorioMain();
  escribir(p.wt, 'propio.js', 'de la historia\n');
  git(p.wt, 'add', '-A');
  git(p.wt, '-c', 'user.email=lab@lab', '-c', 'user.name=lab', 'commit', '-qm', 'propio');
  avanzarMain(p, 3);
  const propio = elegir(p.pub, 'wt/otro-nombre', '9.1');
  assert.equal(propio.eleccion, p.wt);
  assert.match(propio.avisos, /pub está 3 commits atrás de main \(rama story\/9\.1-x, en [^)]+\): un rojo puede ser algo ya arreglado/);
  // una rama recién creada con el trabajo sin commitear tampoco entró a main: se usa
  const sucia = laboratorioMain();
  escribir(sucia.wt, 'a.js', 'a medio hacer\n');
  avanzarMain(sucia, 3);
  const sinCommitear = elegir(sucia.pub, 'wt/otro-nombre', '9.1');
  assert.equal(sinCommitear.eleccion, sucia.wt);
  assert.match(sinCommitear.avisos, /pub está 3 commits atrás de main/);
  // al día, nada cambia ni se dice de más
  const alDia = laboratorioMain();
  assert.equal(elegir(alDia.pub, 'story/9.1-x', '9.1').avisos, '');
});

test('Hermanos_SoloElAtrasado_LoUsaYLoDice (T9) @story-8.274 @ac-11', () => {
  // el checkout en main tampoco está al día (atrás de su origin/main): no hay otro clon al día, se usa la rama vieja
  const l = laboratorioMain();
  avanzarMain(l, 2);
  git(l.pub, 'reset', '-q', '--hard', 'HEAD~1');
  const r = elegir(l.pub, 'wt/otro-nombre', '9.1');
  assert.equal(r.eleccion, l.wt);
  assert.match(r.avisos, /pub está 2 commits atrás de main \(rama story\/9\.1-x, en [^)]+\): un rojo puede ser algo ya arreglado/);
});

// ── Fila 215: los pasos miran los hermanos que la historia toca, no todos los declarados ─────────────────────────────

/**
 * La historia vive en `Back` y declara archivos sólo en `Front`. `Back` declara además a `Otro`, que la historia no toca
 * y trae una ruta muy larga (como el repo de Windows que frenó el congelado). Los tres en la misma carpeta.
 */
function laboratorioDeTres({ story } = {}) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hermano-tres-')));
  const largo = Array.from({ length: 8 }, (_, i) => `carpeta-con-un-nombre-bastante-largo-${i}`).join('/');
  const back = repoGit(path.join(raiz, 'Back'), {
    'src/A.cs': 'class A {}\n',
    'specs/s.md': story || STORY({ modificar: ['src/A.cs', 'app/src/X.tsx'], crear: ['Front/app/src/Nuevo.tsx'] }),
    '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - Front\n    - Otro\n',
  });
  const front = repoGit(path.join(raiz, 'Front'), {
    'app/package.json': JSON.stringify({ name: 'app', version: '1.0.0', dependencies: { react: '18.3.1' } }, null, 2) + '\n',
    'app/src/X.tsx': 'export const X = () => null;\n',
  });
  const otro = repoGit(path.join(raiz, 'Otro'), {
    'package.json': JSON.stringify({ name: 'otro', version: '1.0.0', dependencies: {} }, null, 2) + '\n',
    [`${largo}/archivo-de-un-repo-que-la-historia-no-toca.txt`]: 'x\n',
  });
  return { raiz, back, front, otro, story: path.join(back, 'specs', 's.md'), largo };
}
const cr = () => require(path.join(SCRIPTS, 'lib', 'companion-repos.js'));

test('Fila215 T1 TouchedRoots_OnlySiblingsWithDeclaredFiles — sólo los hermanos con archivos declarados; la lista entera no cambia', () => {
  // 🔴 rojo si: no hay forma de pedir sólo los hermanos que la historia toca (el congelado, dep-gate y los revisores
  //    trabajan sobre todos los declarados)
  const l = laboratorioDeTres();
  assert.deepStrictEqual(cr().touchedRoots(l.back, l.story), [l.front]);
  // la evidencia y el portón siguen con todos: la lista entera es la de siempre
  assert.deepStrictEqual(cr().companionRoots(l.back, l.story), [l.front, l.otro]);
  // un archivo que la historia va a crear y todavía no existe cuenta por el nombre del hermano
  const sinX = laboratorioDeTres({ story: STORY({ crear: ['Front/app/src/Nuevo.tsx'] }) });
  assert.deepStrictEqual(cr().touchedRoots(sinX.back, sinX.story), [sinX.front]);
  // sin historia no hay con qué elegir: todos
  assert.deepStrictEqual(cr().touchedRoots(l.back, null), [l.front, l.otro]);
});

test('Fila215 T2 ReposDelPase_SinElHermanoNoTocado — el congelado del pase y de los revisores no sella ni copia a Otro', () => {
  // 🔴 rojo si: reposDelPase toma todos los declarados: copia a Otro, con su ruta larga, aunque la historia no lo toca
  const l = laboratorioDeTres();
  const ft = require(path.join(SCRIPTS, 'lib', 'frozen-tree.js'));
  const r = ft.reposDelPase({ story: l.story, repo: l.back });
  assert.ok(!r.error, r.error);
  assert.deepStrictEqual(r.hermanos, [l.front]);
  assert.ok(!r.repos.includes(l.otro), r.repos.join(', '));
  // y la copia de un repo con una ruta larga sale entera
  const home = casa();
  const c = ft.freeze(l.otro, git(l.otro, 'rev-parse', 'HEAD^{tree}').trim(), path.join(home, 'copia'));
  assert.ok(!c.error, c.error);
  assert.ok(fs.existsSync(path.join(home, 'copia', l.largo, 'archivo-de-un-repo-que-la-historia-no-toca.txt')));
});

test('Fila215 T3 CopiaEnWindows_ConRutasLargas — en Windows el git de la copia lleva core.longpaths=true', () => {
  const ft = require(path.join(SCRIPTS, 'lib', 'frozen-tree.js'));
  assert.deepStrictEqual(ft.gitDeLaCopia('win32'), ['-c', 'core.longpaths=true']);
  assert.deepStrictEqual(ft.gitDeLaCopia('darwin'), []);
});

test('Fila215 T4 DepGate_HermanoCambiadoSinDeclarar — un paquete nuevo en Otro, que la historia no declara pero la corrida cambió, se ve igual', () => {
  // 🔴 rojo si: «tocado» es sólo lo declarado → la corrida cambia Otro sin nombrarlo y su dependencia nueva pasa sin pausa
  const l = laboratorioDeTres();
  fs.writeFileSync(path.join(l.otro, 'package.json'), JSON.stringify({ name: 'otro', version: '1.0.0', dependencies: { 'paquete-de-otro': '1.0.0' } }, null, 2) + '\n');
  fs.writeFileSync(path.join(l.front, 'app', 'package.json'), JSON.stringify({ name: 'app', version: '1.0.0', dependencies: { react: '18.3.1', 'paquete-de-front': '1.0.0' } }, null, 2) + '\n');
  const r = spawnSync(process.execPath, [PIPELINE, 'dep-gate', '--repo', l.back, '--story', l.story], { encoding: 'utf8', env: entorno(casa(), 'sid-fila215') });
  const salida = `${r.stdout}\n${r.stderr}`;
  assert.match(salida, /paquete-de-front/);
  assert.match(salida, /paquete-de-otro/);
  // y el congelado también lo sella: su código no queda sin revisar
  const ft = require(path.join(SCRIPTS, 'lib', 'frozen-tree.js'));
  assert.deepStrictEqual(ft.reposDelPase({ story: l.story, repo: l.back }).hermanos, [l.front, l.otro]);
  // con commits propios (que su main no tiene) cuenta igual
  const c = laboratorioDeTres();
  git(c.otro, 'switch', '-q', '-c', 'feat/otro');
  fs.writeFileSync(path.join(c.otro, 'nuevo.txt'), 'y\n');
  git(c.otro, 'add', '-A');
  git(c.otro, '-c', 'user.email=lab@lab', '-c', 'user.name=lab', 'commit', '-q', '-m', 'propio');
  assert.deepStrictEqual(cr().touchedRoots(c.back, c.story), [c.front, c.otro]);
});

test('Fila215 T6 TouchedRoots_FormasDeDeclarar — a borrar, (<repo>) con otras mayúsculas o con su ruta, y el nombre en minúsculas', () => {
  // 🔴 rojo si: el filtro mira sólo files_to_create/files_to_modify y compara el nombre del hermano tal cual
  const conStory = (s) => { const l = laboratorioDeTres({ story: s }); return { l, t: cr().touchedRoots(l.back, l.story) }; };
  let r = conStory(STORY({ modificar: ['src/A.cs'] }).replace('files_to_create: []', 'files_to_create: []\nfiles_to_delete:\n  - Otro/viejo.txt'));
  assert.deepStrictEqual(r.t, [r.l.otro], 'un archivo a borrar en Otro');
  r = conStory(STORY({ crear: ['(Otro) src/nuevo.js'] }));
  assert.deepStrictEqual(r.t, [r.l.otro], '(Otro) x');
  const conRuta = laboratorioDeTres();
  fs.writeFileSync(conRuta.story, STORY({ crear: [`(${conRuta.otro}) src/nuevo.js`] }));
  assert.deepStrictEqual(cr().touchedRoots(conRuta.back, conRuta.story), [conRuta.otro], '(<ruta de Otro>) x');
  if (process.platform === 'darwin' || process.platform === 'win32') {
    r = conStory(STORY({ crear: ['front/app/src/Nuevo.tsx', '(otro) src/x.js'] }));
    assert.deepStrictEqual(r.t, [r.l.front, r.l.otro], 'con otras mayúsculas, donde el disco no las distingue');
  }
});

test('Fila215 T7 ReposDelPase_HermanoSinGitNoTocado_NoFrena — uno declarado sin git y sin tocar no frena; si la historia lo toca, frena', () => {
  const l = laboratorioDeTres();
  const sinGit = path.join(l.raiz, 'SinGit');
  fs.mkdirSync(sinGit);
  fs.writeFileSync(path.join(sinGit, 'a.txt'), 'x\n');
  fs.writeFileSync(path.join(l.back, '.tycon', 'advisors.yaml'), 'evidence:\n  companion_repos:\n    - Front\n    - Otro\n    - SinGit\n');
  const ft = require(path.join(SCRIPTS, 'lib', 'frozen-tree.js'));
  const r = ft.reposDelPase({ story: l.story, repo: l.back });
  assert.ok(!r.error, r.error);
  assert.deepStrictEqual(r.hermanos, [l.front]);
  fs.writeFileSync(l.story, STORY({ modificar: ['src/A.cs', 'SinGit/a.txt'] }));
  const tocado = ft.reposDelPase({ story: l.story, repo: l.back });
  assert.match(tocado.error || '', /no es un repo git/);
});

test('Fila215 T5 AvisosDeHermanos_SoloLosTocados — el aviso del checkout principal sale para Front y no para Otro', () => {
  // 🔴 rojo si: con la historia en una rama, «se lee del checkout principal» sale por cada hermano declarado
  const l = laboratorioDeTres();
  git(l.back, 'switch', '-q', '-c', 'feat/9-26-historia');
  const codigo = `const c = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'companion-repos.js'))}); c.companionRoots(${JSON.stringify(l.back)}, ${JSON.stringify(l.story)});`;
  const r = spawnSync(process.execPath, ['-e', codigo], { encoding: 'utf8', env: entorno(casa(), 'sid-fila215-avisos') });
  assert.match(r.stderr, /Front se lee del checkout principal/);
  assert.doesNotMatch(r.stderr, /Otro se lee del checkout principal/);
});

// 🔴 Falla con: varias copias del hermano nombran la misma historia (una por tanda, cada una con su corrida) y el número no
// elige: el congelado del pase y la matriz leían el checkout compartido, aunque el marcador de la corrida sabía en qué
// copia editó (T-1807). Con el marcador de esta sesión, se elige esa copia; sin él, o con el de otra historia, como antes.
test('T-1807 CompanionRepos_VariasCopiasDeLaHistoria_EligeLaDondeEditoLaCorrida', () => {
  const l = laboratorioMain();
  const raiz = path.dirname(l.pub);
  const otra = path.join(raiz, 'pub-wt-b2');
  git(l.pub, 'worktree', 'add', '-q', '-b', 'story/9.1-tanda-b2', otra);
  const editado = escribir(l.wt, 'story.js', 'lo de esta corrida\n');
  const home = casa();
  const sid = 'sid-t1807-copia';
  // el repo de la historia, en la rama de la corrida (la copia propia de la sesión)
  const specs = fs.realpathSync(repoGit(path.join(raiz, 'specs-repo'), { 'specs/story-9.1-x.md': STORY().replace('story: "9.26"', 'story: "9.1"') }));
  git(specs, 'switch', '-q', '-c', 'wt/sesion-de-la-tanda');
  const historia = path.join(specs, 'specs', 'story-9.1-x.md');
  const anotar = (marcador) => escribir(require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(home), path.join('active', `${sid}.json`), JSON.stringify(marcador));
  const elegirEn = (rama = 'wt/sesion-de-la-tanda') => {
    const r = spawnSync(process.execPath, ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(COMPANION_LIB)}).enLaMismaRama(...JSON.parse(process.argv[1]))))`,
      JSON.stringify([l.pub, rama, '9.1'])], { encoding: 'utf8', windowsHide: true, env: entorno(home, sid) });
    assert.equal(r.status, 0, r.stderr);
    return { eleccion: JSON.parse(r.stdout), avisos: r.stderr };
  };
  // sin marcador: dos copias nombran la historia y no adivina
  const sinMarcador = elegirEn();
  assert.equal(sinMarcador.eleccion, l.pub, sinMarcador.avisos);
  assert.match(sinMarcador.avisos, /2 worktrees nombran la story 9\.1/);
  // con el marcador de esta historia y un archivo editado en una de las copias: ésa, y se dice
  const marcador = { storyId: '9.1', storyPath: historia, repoPath: specs, fileEvents: [{ path: editado }], filesTouched: [path.join(specs, 'specs', 'notas.md')] };
  anotar(marcador);
  const conMarcador = elegirEn();
  assert.equal(conMarcador.eleccion, l.wt, conMarcador.avisos);
  assert.match(conMarcador.avisos, /donde editó la corrida de esta sesión/);
  // la historia se reconoce también por su ruta, y una ruta tocada relativa se lee contra el repo de la corrida
  anotar({ ...marcador, storyId: 'otro-id', storyPath: 'specs/story-9.1-x.md', fileEvents: [], filesTouched: [path.relative(specs, editado)] });
  assert.equal(elegirEn().eleccion, l.wt);
  // se pregunta por la corrida de otra sesión de la misma historia (su repo, en otra rama): el marcador propio no elige
  assert.equal(elegirEn('wt/otra-sesion').eleccion, l.pub);
  // la copia de la corrida en una rama que no nombra la historia: se elige igual
  const sinNombre = path.join(raiz, 'pub-wt-sin-nombre');
  git(l.pub, 'worktree', 'add', '-q', '-b', 'wt/copia-de-la-sesion', sinNombre);
  anotar({ ...marcador, fileEvents: [{ path: escribir(sinNombre, 'b.js', 'x\n') }] });
  assert.equal(elegirEn().eleccion, fs.realpathSync(sinNombre));
  // una copia adentro de la carpeta de otra: cuenta la más honda
  const anidada = path.join(sinNombre, 'anidada');
  git(l.pub, 'worktree', 'add', '-q', '-b', 'wt/copia-anidada', anidada);
  anotar({ ...marcador, fileEvents: [{ path: escribir(anidada, 'c.js', 'x\n') }] });
  assert.equal(elegirEn().eleccion, fs.realpathSync(anidada));
  git(l.pub, 'worktree', 'remove', '--force', anidada);
  git(l.pub, 'worktree', 'remove', '--force', sinNombre);
  // una copia con la cabeza suelta no es la de una corrida: no se elige
  const suelta = path.join(raiz, 'pub-wt-suelta');
  git(l.pub, 'worktree', 'add', '-q', '--detach', suelta);
  anotar({ ...marcador, fileEvents: [{ path: escribir(suelta, 'd.js', 'x\n') }] });
  assert.equal(elegirEn().eleccion, l.pub);
  git(l.pub, 'worktree', 'remove', '--force', suelta);
  // con la historia en `main` (el clon compartido) el marcador no elige: dos sesiones la tienen en la misma rama
  // (el checkout compartido del hermano, con cambios: no se lo elige por el nombre de la rama y se llega a la elección)
  git(specs, 'switch', '-q', 'main');
  escribir(l.pub, 'a.js', 'a medio hacer\n');
  anotar(marcador);
  const enMain = elegirEn('main');
  assert.equal(enMain.eleccion, l.pub, enMain.avisos);
  assert.match(enMain.avisos, /2 worktrees nombran la story 9\.1/);
  git(l.pub, 'checkout', '-q', '--', 'a.js');
  git(specs, 'switch', '-q', 'wt/sesion-de-la-tanda');
  // lo editado en el checkout compartido no cuenta como otra copia
  anotar({ ...marcador, filesTouched: [path.join(l.pub, 'a.js')] });
  assert.equal(elegirEn().eleccion, l.wt);
  // editó en las dos copias: no adivina
  anotar({ ...marcador, filesTouched: [path.join(otra, 'a.js')] });
  assert.equal(elegirEn().eleccion, l.pub);
  // el marcador de otra historia no elige
  anotar({ ...marcador, storyId: '9.2', storyPath: path.join(raiz, 'specs-repo', 'specs', 'story-9.2-y.md') });
  assert.equal(elegirEn().eleccion, l.pub);
});
