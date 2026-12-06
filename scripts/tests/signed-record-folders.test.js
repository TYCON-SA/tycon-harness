'use strict';
// Las exenciones de una historia y las exenciones en vivo se firman en un archivo por firma (T-515): dos ramas que firman
// a la vez se unen sin choque, y el portón del commit, la CI, la matriz y los frenos ven las firmas de la carpeta igual
// que las del archivo viejo.
// stable-data: los commits de los repos de prueba llevan la hora real; ninguna verificación lee fechas ni el orden de
// los commits, sólo qué archivos y qué renglones quedan en cada punta.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const carpeta = require(path.join(LIB, 'signed-record-folder.js'));

const ENV = { ...process.env };
for (const k of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_COMMON_DIR']) delete ENV[k];
const git = (cwd, ...args) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab',
  '-c', 'commit.gpgsign=false', ...args], { cwd, env: ENV, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

function repo(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'srf-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, 'init', '-q', '-b', 'main', '.');
  fs.writeFileSync(path.join(dir, 'LEEME.md'), 'base\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

const anotarExencion = (dir, story, campo = 'dod_runtime_exempt') => require(path.join(LIB, 'exemptions.js')).anotar(dir, {
  story, campo, archivo: `specs/stories/${story}.md`, via: 'prueba', sesion: 's', ts: '2026-12-05T00:00:00.000Z', avisar: () => {},
});

// una firma puesta directo en la carpeta, sin pasar por el escritor: para probar a los lectores por su cuenta
const firmaEnCarpeta = (dir, story, campo = 'dod_runtime_exempt') => carpeta.escribir(dir, '.tycon/exemptions.jsonl',
  { story, campo, archivo: `specs/stories/${story}.md`, via: 'prueba', sesion: 's', ts: '2026-12-05T00:00:00.000Z' });

test('T1 · ExencionNueva_VaASuPropioArchivo_SinTocarElRegistroViejo', (t) => {
  const dir = repo(t);
  anotarExencion(dir, '1.1');
  assert.equal(fs.existsSync(path.join(dir, '.tycon', 'exemptions.jsonl')), false, 'el archivo viejo no se toca');
  const firmas = fs.readdirSync(path.join(dir, '.tycon', 'exemptions')).filter((n) => n.endsWith('.json'));
  assert.equal(firmas.length, 1);
  assert.match(fs.readFileSync(path.join(dir, '.tycon', 'exemptions', firmas[0]), 'utf8'), /"story":"1\.1"/);
});

test('T2 · DosRamasQueFirmanALaVez_SeUnenSinChoque', (t) => {
  const dir = repo(t);
  fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.tycon', 'exemptions.jsonl'), '{"story":"0.1","campo":"dod_runtime_exempt","archivo":"specs/stories/0.1.md"}\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'firma vieja');
  git(dir, 'checkout', '-q', '-b', 'rama');
  anotarExencion(dir, '2.1');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'firma de la rama');
  git(dir, 'checkout', '-q', 'main');
  anotarExencion(dir, '3.1');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'firma de main');
  git(dir, 'merge', '-q', '--no-edit', 'rama'); // lanza si choca
  const texto = carpeta.leerEnGit((a) => git(dir, ...a), 'HEAD', '.tycon/exemptions.jsonl');
  for (const s of ['0.1', '2.1', '3.1']) assert.match(texto, new RegExp(`"story":"${s.replace('.', '\\.')}"`), `falta la firma de ${s}`);
});

test('T3 · PortonDelCommit_VeLaConstanciaDeLaCarpetaEnElIndice', (t) => {
  const dir = repo(t);
  const ex = require(path.join(LIB, 'exemptions.js'));
  firmaEnCarpeta(dir, '1.1');
  git(dir, 'add', '-A');
  const nuevo = '---\nstory: "1.1"\nstatus: in-progress\ndod_runtime_exempt: true\n---\n';
  const faltan = ex.faltan({ viejo: '', nuevo, archivo: 'specs/stories/1.1.md',
    leer: () => carpeta.leerEnGit((a) => git(dir, ...a), '', ex.RUTA) });
  assert.deepEqual(faltan, []);
});

test('T4 · ExencionEnVivo_VaASuPropioArchivo_YLaMatrizLaCuenta', (t) => {
  const dir = repo(t);
  const rw = require(path.join(LIB, 'runtime-waiver.js'));
  const decl = rw.declHashFor('no se puede correr', 'test-x');
  rw.appendWaiver({ story: '1.1', acs: [2], matrixHash: 'm', approvedBy: 'lab', nowIso: '2026-12-05T00:00:00.000Z',
    declHashByAc: { 2: decl }, repoRoot: dir });
  assert.equal(fs.existsSync(path.join(dir, '.tycon', 'runtime-waivers.jsonl')), false, 'el archivo viejo no se toca');
  assert.equal(fs.readdirSync(path.join(dir, '.tycon', 'runtime-waivers')).filter((n) => n.endsWith('.json')).length, 1);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'srf-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const antes = process.env.TYCON_WAIVER_LOG;
  process.env.TYCON_WAIVER_LOG = path.join(home, 'runtime-waivers.jsonl');
  try {
    assert.deepEqual([...rw.waivedAcs('1.1', { repoRoot: dir, declHashByAc: { 2: decl } })], [2]);
  } finally { if (antes === undefined) delete process.env.TYCON_WAIVER_LOG; else process.env.TYCON_WAIVER_LOG = antes; }
});

test('T5 · Frenos_CuentanLasCarpetasComoConstancias', () => {
  const sg = require(path.join(LIB, 'story-gate.js'));
  assert.equal(sg.signedRecordKind('/r/.tycon/exemptions/ab12.json'), 'exemptions');
  assert.equal(sg.signedRecordKind('/r/.tycon/runtime-waivers/ab12.json'), 'runtime-waivers');
  assert.equal(sg.isRecordsDir('/r/.tycon/exemptions'), true);
  assert.equal(sg.isRecordsDir('/r/.tycon/runtime-waivers/'), true);
});

test('T6 · ElCuadroDelDueno_SePideEnCadaArchivoDeLaCarpeta', () => {
  const SRA = require(path.join(ROOT, 'scripts', 'lib', 'signed-record-approval.js'));
  for (const [ruta, nombre] of [['.tycon/exemptions/ab.json', 'exemptions'], ['.tycon/runtime-waivers/ab.json', 'runtime-waivers']]) {
    const e = SRA.entradaDe(ruta);
    assert.ok(e, `${ruta} no está en el catálogo`);
    assert.equal(e.nombre, nombre);
    assert.equal(e.entero, true);
  }
});

test('T7 · PortonDeCI_AceptaLaConstanciaDeLaCarpeta', (t) => {
  const dir = repo(t);
  const base = git(dir, 'rev-parse', 'HEAD').trim();
  fs.mkdirSync(path.join(dir, 'specs', 'stories'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'specs', 'stories', '1.1.md'), '---\nstory: "1.1"\nepic: "1"\nstatus: in-progress\ndod_runtime_exempt: true\ndod_runtime_exempt_reason: prueba\n---\n# 1.1\n');
  firmaEnCarpeta(dir, '1.1');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'exenta con su constancia');
  const SRA = require(path.join(ROOT, 'scripts', 'lib', 'signed-record-approval.js'));
  const modo = SRA.MODO;
  SRA.MODO = 'aviso';
  try {
    const { revisar } = require(path.join(ROOT, 'scripts', 'ci', 'tycon-ci-gate.js'));
    const r = revisar({ hoy: '2026-11-01', repo: dir, base });
    assert.deepEqual(r.hallazgos.filter((h) => h.regla === 'exencion-sin-constancia'), []);
  } finally { SRA.MODO = modo; }
});

// Con `--staged` (el `.githooks/pre-commit`) la carpeta se lee del árbol del índice: si no, el commit con la constancia
// en la carpeta frena por «exención sin constancia» y la CI del mismo commit lo acepta.
test('T8 · PortonDeCI_ConStaged_LeeLaCarpetaDelIndice', (t) => {
  const dir = repo(t);
  fs.mkdirSync(path.join(dir, 'specs', 'stories'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'specs', 'stories', '1.1.md'), '---\nstory: "1.1"\nepic: "1"\nstatus: in-progress\ndod_runtime_exempt: true\ndod_runtime_exempt_reason: prueba\n---\n# 1.1\n');
  firmaEnCarpeta(dir, '1.1');
  git(dir, 'add', '-A');
  const SRA = require(path.join(ROOT, 'scripts', 'lib', 'signed-record-approval.js'));
  const modo = SRA.MODO;
  SRA.MODO = 'aviso';
  try {
    const { revisar } = require(path.join(ROOT, 'scripts', 'ci', 'tycon-ci-gate.js'));
    const r = revisar({ hoy: '2026-11-01', repo: dir, base: 'HEAD', staged: true });
    assert.deepEqual(r.hallazgos.filter((h) => h.regla === 'exencion-sin-constancia'), []);
  } finally { SRA.MODO = modo; }
});

test('T9 · PortonDeCI_ConStaged_SinConstancia_SigueFrenando', (t) => {
  const dir = repo(t);
  fs.mkdirSync(path.join(dir, 'specs', 'stories'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'specs', 'stories', '1.1.md'), '---\nstory: "1.1"\nepic: "1"\nstatus: in-progress\ndod_runtime_exempt: true\ndod_runtime_exempt_reason: prueba\n---\n# 1.1\n');
  git(dir, 'add', '-A');
  const { revisar } = require(path.join(ROOT, 'scripts', 'ci', 'tycon-ci-gate.js'));
  const r = revisar({ hoy: '2026-11-01', repo: dir, base: 'HEAD', staged: true });
  assert.equal(r.hallazgos.filter((h) => h.regla === 'exencion-sin-constancia').length, 1);
});
