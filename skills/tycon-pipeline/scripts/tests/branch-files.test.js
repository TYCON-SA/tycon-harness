#!/usr/bin/env node
'use strict';
/**
 * branch-files.test.js — lo que la rama ya traía de antes de la corrida llega a los revisores aunque nadie lo nombre.
 *
 * QUÉ CUIDA: con un modo de trabajo, la corrida mide desde `baseSha`, que puede ser anterior a su arranque. Una migración
 * guardada antes y no nombrada en `--files` tiene que llegar a los revisores. Lo que trajo main, y lo de otros en `dev`,
 * no. Sin modo, sin `--files` o con `--adhoc`, la lista queda como vino.
 *
 * Corre `pipeline.js` de verdad contra una carpeta personal temporal y repos de juguete con commits de fecha fija.
 *
 * stable-data: las horas del registro de revisores son las del momento, porque se mezclan con las que anota el programa;
 * ninguna prueba las compara con el reloj.
 *
 * Correr: TYCON_PORTABLE_ONLY=branch-files.test.js bash scripts/tests/portable-suites.test.sh
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { fakeHomeEnv } = require(path.join(__dirname, 'lib', 'fake-home.js'));

const SCRIPTS = path.join(__dirname, '..');
const PIPELINE = path.join(SCRIPTS, 'pipeline.js');
const SID = 'test-branch-files';
const MIGRACION = 'database/007_baja.sql';
const E2E = 'tests/e2e/alta.spec.ts';
const REVISOR_E2E = 'tycon-e2e-realness-checker';
const SUMA = /sumo \d+ archivo/;

const GIT_ENV = {
  GIT_AUTHOR_NAME: 'prueba', GIT_AUTHOR_EMAIL: 'prueba@noreply', GIT_COMMITTER_NAME: 'prueba',
  GIT_COMMITTER_EMAIL: 'prueba@noreply', GIT_AUTHOR_DATE: '2026-10-22T10:00:00Z', GIT_COMMITTER_DATE: '2026-10-22T10:00:00Z',
};
const git = (repo, ...args) => execFileSync('git', ['-C', repo, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args],
  { encoding: 'utf8', env: { ...process.env, ...GIT_ENV } }).trim();

function escribir(repo, rel, texto) {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), texto);
}
function guardar(repo, mensaje, archivos) {
  for (const [rel, texto] of Object.entries(archivos)) escribir(repo, rel, texto);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', mensaje);
  return git(repo, 'rev-parse', 'HEAD');
}

/** Un repo con main, y una rama de trabajo que ya tenía guardadas una migración y una prueba de punta a punta. */
function corral(t, { rama = 'feature/baja' } = {}) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'branch-files-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const repo = path.join(home, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  const base = guardar(repo, 'base', {
    'README.md': 'a\n',
    'src/a.js': 'module.exports = 1;\n',
    'specs/story-9.9.md': ['---', 'story: "9.9"', 'epic: "9"', 'status: in-progress', '---', '', '# Story 9.9', '',
      '## Acceptance Criteria', '- AC1: x', ''].join('\n'),
  });
  git(repo, 'update-ref', 'refs/remotes/origin/main', base);
  git(repo, 'checkout', '-q', '-b', rama);
  guardar(repo, 'lo de antes de la corrida', {
    [MIGRACION]: 'ALTER TABLE Pagos DROP COLUMN Monto;\n',
    [E2E]: "test('alta', async () => {});\n",
  });
  // lo de esta corrida, sin guardar
  escribir(repo, 'src/a.js', 'module.exports = 2;\n');
  return { home, repo, base, story: path.join(repo, 'specs', 'story-9.9.md') };
}

const estadoDe = (home) => path.join(home, '.claude', '.tycon-pipeline');
function marcador(c, extra = {}) {
  const dir = path.join(estadoDe(c.home), 'active');
  fs.mkdirSync(dir, { recursive: true });
  const real = path.join(c.repo, 'src', 'a.js');
  fs.writeFileSync(path.join(dir, `${SID}.json`), JSON.stringify({
    storyId: '9.9', sessionId: SID, stepScheme: 2, repoPath: c.repo, storyPath: c.story, baseSha: c.base,
    startedAt: '2026-10-22T11:00:00.000Z', lastTouch: '2026-10-22T11:00:00.000Z', stepsCompleted: [], stepsPending: [],
    filesTouched: [real], fileEvents: [], iterations: {},
    workMode: { id: 'prueba', nombre: 'Prueba', pasos: ['implement', 'reviewers', 'findings', 'prepare-commit'] },
    ...extra,
  }));
}
const sinModo = { workMode: undefined };

function correr(c, cmd, files, { extra = [], env = {} } = {}) {
  return spawnSync(process.execPath, [PIPELINE, cmd, '--repo', c.repo, '--story', c.story, ...(files ? ['--files', ...files] : []), ...extra], {
    cwd: c.repo, encoding: 'utf8', timeout: 120000,
    env: { ...process.env, ...fakeHomeEnv(c.home), CLAUDE_CODE_SESSION_ID: SID, TYCON_SESSION_ID: SID, TYCON_HOME: '', TYCON_PACKS_DEFAULT: 'none', ...env },
  });
}
function revisores(c, files, opts) {
  const r = correr(c, 'advisors', files, opts);
  assert.equal(r.status, 0, r.stderr);
  const set = JSON.parse(r.stdout);
  return { set, stderr: r.stderr, contexto: fs.readFileSync(set.context_file, 'utf8') };
}

/** Completa la lista llamando a la biblioteca, sin lanzar el comando: `{ files, avisos }`. */
function completar(c, files, { marker = {}, args = {} } = {}) {
  marcador(c, marker);
  const m = JSON.parse(fs.readFileSync(path.join(estadoDe(c.home), 'active', `${SID}.json`), 'utf8'));
  const a = { repo: c.repo, story: c.story, files: [...files], filesDeclarado: true, ...args };
  const avisos = [];
  require(path.join(SCRIPTS, 'lib', 'branch-files.js')).addBranchFiles(a, { cmd: 'advisors', marker: m, say: (x) => avisos.push(x) });
  return { files: a.files, avisos: avisos.join('\n') };
}

// ── llega ────────────────────────────────────────────────────────────────────

test('Migracion_DeAntesSinNombrar_LlegaALosRevisores', (t) => {
  const c = corral(t);
  marcador(c);
  const r = revisores(c, ['src/a.js']);
  assert.match(r.contexto, /DROP COLUMN Monto/, 'el cambio de la migración está en lo que leen los revisores');
  assert.ok(r.set.all.includes(REVISOR_E2E), `la prueba de antes trae a su revisor: ${r.set.all.join(', ')}`);
  assert.match(r.stderr, SUMA);
  assert.match(r.stderr, /007_baja\.sql/, 'dice qué sumó');
});

test('Migracion_Nombrada_NoSeDuplica', (t) => {
  const c = corral(t);
  for (const nombrada of [MIGRACION, `./${MIGRACION}`, path.join(c.repo, MIGRACION)]) {
    const r = completar(c, ['src/a.js', nombrada, E2E]);
    assert.deepEqual(r.files, ['src/a.js', nombrada, E2E], 'la lista queda como vino');
    assert.doesNotMatch(r.avisos, SUMA);
  }
});

test('TodosLosComandosDeLaLista_RecibenLaMisma', (t) => {
  const c = corral(t);
  // una prueba salteada, que `mech-check` señala si el archivo le llega
  guardar(c.repo, 'saltea una prueba', { [E2E]: "test.skip('alta', async () => {});\n" });
  marcador(c);
  for (const cmd of ['advisors', 'mech-check', 'check-count', 'deep-review-gate']) {
    const r = correr(c, cmd, ['src/a.js']);
    assert.match(r.stderr, /sumo 2 archivo/, `${cmd}: ${r.stderr}`);
  }
  // y la usan: contestan lo mismo que nombrando los archivos a mano, y no lo mismo que sin ellos
  for (const cmd of ['mech-check', 'deep-review-gate']) {
    const contesta = (files, extra) => { marcador(c, extra); return JSON.parse(correr(c, cmd, files).stdout); };
    const sola = contesta(['src/a.js'], {});
    assert.deepEqual(sola, contesta(['src/a.js', MIGRACION, E2E], {}), cmd);
    assert.notDeepEqual(sola, contesta(['src/a.js'], sinModo), cmd);
  }
});

// ── no pide de más ───────────────────────────────────────────────────────────

/** `rama` del remoto avanza con un commit hecho en otra copia. */
function otroEmpuja(c, rama, desde, archivos) {
  const otra = fs.mkdtempSync(path.join(c.home, 'otra-'));
  git(c.home, 'clone', '-q', c.repo, otra);
  git(otra, 'checkout', '-q', '-B', 'trabajo', desde);
  const sha = guardar(otra, `lo de otro en ${rama}`, archivos);
  git(c.repo, 'fetch', '-q', otra, 'HEAD');
  git(c.repo, 'update-ref', `refs/remotes/origin/${rama}`, sha);
  return sha;
}

test('MainTraido_LaMigracionAjena_NoSeSuma', (t) => {
  const c = corral(t);
  const sha = otroEmpuja(c, 'main', c.base, { 'database/008_ajena.sql': 'DROP TABLE Otra;\n' });
  git(c.repo, 'merge', '-q', '--no-edit', sha);
  const r = completar(c, ['src/a.js']);
  assert.deepEqual([...r.files].sort(), ['src/a.js', MIGRACION, E2E].sort());
  assert.doesNotMatch(r.files.join('\n'), /008_ajena/);
});

test('MainTraido_ElArchivoQueTambienCambioLaRama_SeSuma', (t) => {
  const c = corral(t);
  const sha = otroEmpuja(c, 'main', c.base, { 'README.md': 'a\nde main\n' });
  git(c.repo, 'merge', '-q', '--no-edit', sha);
  guardar(c.repo, 'lo propio encima', { 'README.md': 'a\nde main\npropio\n', 'src/a.js': 'module.exports = 2;\n' });
  assert.ok(completar(c, ['src/a.js']).files.includes('README.md'));
});

test('EnDev_LoDeOtrosYaEmpujado_NoSeSuma_YSeDice', (t) => {
  const c = corral(t, { rama: 'dev' });
  const propio = git(c.repo, 'rev-parse', 'HEAD');
  const sha = otroEmpuja(c, 'dev', propio, { 'database/009_de_otro.sql': 'DROP TABLE Ajena;\n' });
  git(c.repo, 'merge', '-q', '--ff-only', sha);
  const r = completar(c, ['src/a.js']);
  assert.deepEqual([...r.files].sort(), ['src/a.js', MIGRACION, E2E].sort(), 'lo propio ya empujado sigue contando');
  assert.match(r.avisos, /009_de_otro\.sql/, 'lo que queda afuera se nombra, por si era de la historia');
});

test('EnDev_LoPropioQueEntroAplastado_SeSuma_TambienDesdeOtraCopia', (t) => {
  const c = corral(t);
  const lista = ['src/a.js', MIGRACION, E2E].sort();
  // la migración entra a dev en un commit aparte, con el mismo contenido, y la rama trae dev
  const sha = otroEmpuja(c, 'dev', c.base, {
    [MIGRACION]: fs.readFileSync(path.join(c.repo, MIGRACION), 'utf8'), 'database/009_de_otro.sql': 'DROP TABLE Ajena;\n' });
  git(c.repo, 'merge', '-q', '--no-edit', sha);
  assert.deepEqual([...completar(c, ['src/a.js']).files].sort(), lista);
  // en otra copia no consta quién hizo el commit, pero sigue siendo de la rama
  const otra = path.join(c.home, 'copia');
  git(c.repo, 'worktree', 'add', '-q', '-b', 'feature/reabierta', otra, 'HEAD');
  const enOtra = completar({ ...c, repo: otra, story: path.join(otra, 'specs', 'story-9.9.md') }, ['src/a.js']);
  assert.deepEqual([...enOtra.files].sort(), lista);
  assert.match(enOtra.avisos, /no sumo 1 archivo.*009_de_otro\.sql/, 'lo de otros sigue afuera');
});

test('TroncalDeclarada_LoQueTrajo_NoSeSuma', (t) => {
  const c = corral(t);
  // se lee del commit de la base: declarada después, valdría desde la corrida siguiente
  const base = guardar(c.repo, 'la troncal del repo', { '.tycon/advisors.yaml': 'trunk_branch: staging\n' });
  const sha = otroEmpuja(c, 'staging', base, { 'database/010_de_staging.sql': 'DROP TABLE Otra;\n' });
  guardar(c.repo, 'lo propio', { 'database/011_propia.sql': 'DROP TABLE Mia;\n' });
  git(c.repo, 'merge', '-q', '--no-edit', sha);
  const { files } = completar(c, ['src/a.js'], { marker: { baseSha: base } });
  assert.ok(files.includes('database/011_propia.sql'), files.join());
  assert.ok(!files.includes('database/010_de_staging.sql'), files.join());
});

test('SinRegistroDeLaCopia_NoDescuentaNada_YLoDice', (t) => {
  const c = corral(t);
  const sha = otroEmpuja(c, 'main', c.base, { 'database/008_ajena.sql': 'DROP TABLE Otra;\n' });
  git(c.repo, 'merge', '-q', '--no-edit', sha);
  // los dos: sin el de HEAD, git contesta con el de la rama
  for (const f of ['HEAD', 'refs/heads/feature/baja']) fs.writeFileSync(path.join(c.repo, '.git', 'logs', f), '');
  const r = completar(c, ['src/a.js']);
  assert.ok(r.files.includes('database/008_ajena.sql'), 'de más, y no de menos');
  assert.match(r.avisos, /no descuento lo que trajeron origin\/main.*reflog/);
});

test('TroncalQueNoSePuedeUsar_NoDescuentaNada_YLoDiceLimpio', (t) => {
  const c = corral(t);
  const base = guardar(c.repo, 'una troncal mal escrita', { '.tycon/advisors.yaml': 'trunk_branch: mala\u001b[31m rama\n' });
  git(c.repo, 'merge', '-q', '--no-edit', otroEmpuja(c, 'main', base, { 'database/008_ajena.sql': 'DROP TABLE Otra;\n' }));
  const r = completar(c, ['src/a.js'], { marker: { baseSha: base } });
  assert.ok(r.files.includes('database/008_ajena.sql'), 'de más, y no de menos');
  assert.match(r.avisos, /no descuento lo que entró por la rama troncal: .*no es un nombre de rama/);
  assert.ok(!r.avisos.includes('\u001b'), 'sin códigos de la terminal');
});

test('MainSinHistoriaEnComun_NoDescuentaNada_YLoDice', (t) => {
  const c = corral(t);
  git(c.repo, 'update-ref', 'refs/remotes/origin/main', git(c.repo, 'commit-tree', '-m', 'suelto', git(c.repo, 'rev-parse', `${c.base}^{tree}`)));
  const r = completar(c, ['src/a.js']);
  assert.deepEqual([...r.files].sort(), ['src/a.js', MIGRACION, E2E].sort());
  assert.match(r.avisos, /no descuento lo que trajo origin\/main \(/);
});

// ── cómo se escribe lo que se suma ───────────────────────────────────────────

test('RepoNombradoPorUnaSubcarpeta_LasRutasSeAbrenDesdeAhi', (t) => {
  const c = corral(t);
  guardar(c.repo, 'otro de antes', { 'src/otro.js': '1;\n' });
  const src = path.join(c.repo, 'src');
  const { files } = completar(c, ['a.js'], { args: { repo: src } });
  // el nombrado no se repite, y los de afuera van con la ruta entera
  assert.deepEqual([...files].sort(), ['a.js', 'otro.js', path.join(c.repo, MIGRACION), path.join(c.repo, E2E)].sort());
  for (const f of files) assert.ok(fs.existsSync(path.resolve(src, f)), f);
});

test('UnNombreQueEmpiezaConGuion_NoSeLeeComoOpcion', (t) => {
  const c = corral(t);
  guardar(c.repo, 'nombres con forma de opción', { '--no-deep-review': '1;\n', '-x.js': '1;\n' });
  const { files } = completar(c, ['src/a.js']);
  assert.ok(files.includes('./--no-deep-review') && files.includes('./-x.js'), files.join());
  assert.ok(!files.some((f) => f.startsWith('-')), files.join());
  // ya nombrado así, no se repite
  assert.deepEqual(completar(c, files).files, files);
});

// ── no cambia nada ───────────────────────────────────────────────────────────

test('SinModo_LaListaQuedaComoVino', (t) => {
  const c = corral(t);
  const r = completar(c, ['src/a.js'], { marker: sinModo });
  assert.deepEqual(r, { files: ['src/a.js'], avisos: '' });
  marcador(c, sinModo);
  const punta = revisores(c, ['src/a.js']);
  assert.doesNotMatch(punta.contexto, /DROP COLUMN/);
  assert.doesNotMatch(punta.stderr, SUMA);
  assert.ok(!punta.set.all.includes(REVISOR_E2E));
});

test('SinFiles_YConAdhoc_LaListaQuedaComoVino', (t) => {
  const c = corral(t);
  assert.deepEqual(completar(c, [], { args: { filesDeclarado: false } }), { files: [], avisos: '' });
  assert.deepEqual(completar(c, []), { files: [], avisos: '' }, 'una lista vacía sigue frenando como siempre');
  assert.deepEqual(completar(c, ['src/a.js'], { args: { adhoc: true } }), { files: ['src/a.js'], avisos: '' });
  marcador(c);
  const vacia = correr(c, 'advisors', null);
  assert.equal(vacia.status, 2, vacia.stdout);
  assert.match(vacia.stderr, /--files llegó VACÍO/);
  const adhoc = correr(c, 'advisors', ['src/a.js'], { extra: ['--adhoc'] });
  assert.doesNotMatch(adhoc.stderr, SUMA);
});

test('OtraHistoria_UOtroRepo_LaListaQuedaComoVino', (t) => {
  const c = corral(t);
  assert.deepEqual(completar(c, ['src/a.js'], { marker: { storyId: '8.8' } }), { files: ['src/a.js'], avisos: '' });
  const otro = path.join(c.home, 'otro');
  fs.mkdirSync(otro);
  git(otro, 'init', '-q', '-b', 'main');
  const r = completar(c, ['src/a.js'], { marker: { repoPath: otro } });
  assert.deepEqual(r.files, ['src/a.js']);
  assert.match(r.avisos, /la base de la corrida es de otra carpeta/);
});

test('ListaMalPartida_SigueFrenando', (t) => {
  const c = corral(t);
  marcador(c);
  const r = correr(c, 'deep-review-gate', ['src/a.js README.md']);
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stderr, /UN SOLO argumento con espacios/);
  const conBorrados = correr(c, 'deep-review-gate', ['src/a.js README.md'], { extra: ['--allow-missing-files'] });
  assert.equal(conBorrados.status, 2, conBorrados.stdout);
  assert.match(conBorrados.stderr, /UN SOLO argumento con espacios/);
});

// ── lo que no se puede sumar se dice ─────────────────────────────────────────

test('GitNoContesta_SeDice_YNoFrena', (t) => {
  const c = corral(t);
  const r = completar(c, ['src/a.js'], { marker: { baseSha: 'f'.repeat(40) } });
  assert.deepEqual(r.files, ['src/a.js']);
  assert.match(r.avisos, /no pude listar lo que la rama ya traía/);
  marcador(c, { baseSha: 'f'.repeat(40) });
  assert.equal(correr(c, 'advisors', ['src/a.js']).status, 0, 'los revisores salen igual');
});

test('Borrado_NoSeSuma_YSeDice', (t) => {
  const c = corral(t);
  git(c.repo, 'rm', '-q', 'README.md');
  git(c.repo, 'commit', '-q', '-m', 'borra la portada', '--', 'README.md');
  marcador(c);
  const r = correr(c, 'advisors', ['src/a.js']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /borrado.*README\.md/s);
});

test('Gitignore_SoloLosRenglonesDelArranque_NoSeSuma_UnoPropioSi', (t) => {
  const c = corral(t);
  guardar(c.repo, 'los del arranque', { '.gitignore': '# del arranque\n.advisors/\n' });
  assert.ok(!completar(c, ['src/a.js']).files.includes('.gitignore'));
  guardar(c.repo, 'uno propio', { '.gitignore': '# del arranque\n.advisors/\n*.pem\n' });
  assert.ok(completar(c, ['src/a.js']).files.includes('.gitignore'));
});

test('NombresRaros_SeSumanEnteros_YElAvisoLosMuestraEnUnRenglon', (t) => {
  const c = corral(t);
  // Windows no crea un nombre con \n y le saca el espacio del final: ahí el que corta el renglón es U+2028, que sí acepta
  const enWindows = process.platform === 'win32';
  const raros = enWindows ? ['src/uno\u2028falso aviso.js', "src/dos  [ñandú] d'acá.js"] : ['src/uno\nfalso aviso.js', 'src/termina en espacio '];
  if (enWindows) t.diagnostic('NO MEDIDO en Windows: un nombre con \\n y uno que termina en espacio (el sistema no los crea)');
  guardar(c.repo, 'raros', Object.fromEntries(raros.map((f) => [f, '1;\n'])));
  const r = completar(c, ['src/a.js']);
  for (const f of raros) assert.ok(r.files.includes(f), JSON.stringify(r.files));
  assert.match(r.avisos, /src\/uno falso aviso\.js/, 'el aviso nombra al que corta el renglón');
  assert.equal(r.avisos.split(/[\n\u2028]/).length, 1, r.avisos);
});

test('CommitsFirmados_YGitQueMuestraLaFirma_LoPropioSeSuma', { skip: process.platform === 'win32' && 'el firmador de mentira es un guion de sh' }, (t) => {
  const c = corral(t);
  // un firmador de mentira: al firmar devuelve una firma, y al comprobarla escribe un renglón, como el de verdad
  const firmador = path.join(c.home, 'firmador.sh');
  fs.writeFileSync(firmador, ['#!/bin/sh', 'cat >/dev/null', 'case "$*" in',
    "  *--verify*) echo 'firma buena de prueba' >&2; echo '[GNUPG:] GOODSIG 0123456789ABCDEF prueba';;",
    "  *) echo '[GNUPG:] SIG_CREATED D' >&2; echo '-----BEGIN PGP SIGNATURE-----'; echo; echo prueba; echo '-----END PGP SIGNATURE-----';;",
    'esac', ''].join('\n'), { mode: 0o755 });
  git(c.repo, 'config', 'gpg.program', firmador);
  escribir(c.repo, 'database/012_firmada.sql', 'DROP TABLE Firmada;\n');
  git(c.repo, 'add', 'database/012_firmada.sql');
  git(c.repo, 'commit', '-q', '-S', '-m', 'firmado');
  // ya está en la troncal: sólo saber que es propio lo deja en la lista
  git(c.repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(c.repo, 'config', 'log.showSignature', 'true');
  assert.match(git(c.repo, 'log', '-1', '--format='), /firma buena/, 'este git muestra la firma');
  assert.ok(completar(c, ['src/a.js']).files.includes('database/012_firmada.sql'));
});

test('Enlaces_ElQueApuntaAUnoNombrado_SeSuma_YElQueNoTieneDestino_SeDice', { skip: process.platform === 'win32' && 'crear enlaces pide permiso en Windows' }, (t) => {
  const c = corral(t);
  fs.symlinkSync('a.js', path.join(c.repo, 'src', 'enlace.js'));
  fs.symlinkSync('no-existe', path.join(c.repo, 'src', 'roto.js'));
  guardar(c.repo, 'enlaces', {});
  const r = completar(c, ['src/a.js']);
  assert.ok(r.files.includes('src/enlace.js'), r.files.join());
  assert.match(r.avisos, /enlaces sin destino, que no sumo: src\/roto\.js/);
  // con el repo nombrado por un enlace, un borrado que ya se nombró no se vuelve a pedir
  git(c.repo, 'rm', '-q', 'README.md');
  git(c.repo, 'commit', '-q', '-m', 'borra', '--', 'README.md');
  const atajo = path.join(c.home, 'atajo');
  fs.symlinkSync(c.repo, atajo);
  assert.doesNotMatch(completar(c, ['README.md'], { args: { repo: atajo, allowMissingFiles: true } }).avisos, /README/);
});

test('SoloUnBorradoConEspacioNombrado_ElRestoSeSuma', (t) => {
  const c = corral(t);
  const base = guardar(c.repo, 'uno con espacio', { 'mi archivo.js': '1;\n' });
  git(c.repo, 'rm', '-q', 'mi archivo.js');
  guardar(c.repo, 'lo borra y suma otro', { 'src/otro.js': '1;\n' });
  const r = completar(c, ['mi archivo.js'], { marker: { baseSha: base }, args: { allowMissingFiles: true } });
  assert.ok(r.files.includes('src/otro.js'), r.files.join());
});

test('LaConstanciaDelModo_NoSeSuma', (t) => {
  const c = corral(t);
  // cualquier otra cosa puesta en esa carpeta sí
  const otro = '.tycon/work-mode-choices/historias/guion.sh';
  guardar(c.repo, 'la constancia', { '.tycon/work-mode-choices/historias/0123456789abcdef.json': '{}\n', [otro]: 'echo\n' });
  assert.deepEqual([...completar(c, ['src/a.js']).files].sort(), ['src/a.js', MIGRACION, E2E, otro].sort());
});

test('LaHistoriaYElPapeleo_NoSeSuman', (t) => {
  const c = corral(t);
  fs.appendFileSync(c.story, '\nun renglón\n');
  guardar(c.repo, 'papeleo', { '.engram/chunks/a.jsonl.gz': 'x', '.advisors/dod-runtime/9.9-tests-result.json': '{}\n' });
  assert.deepEqual([...completar(c, ['src/a.js']).files].sort(), ['src/a.js', MIGRACION, E2E].sort());
});

// ── las vueltas y el conteo ──────────────────────────────────────────────────

const lineas = (c, ls) => {
  const dir = path.join(estadoDe(c.home), 'advisor-runs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${SID}.jsonl`), ls.map((l) => JSON.stringify(l)).join('\n') + '\n');
};

/** La segunda vuelta con un arreglo en src/a.js, después de una primera que lanzó a todos los revisores del set. */
function segundaVuelta(c, files, { baseMovida = null, alLanzar = false } = {}) {
  marcador(c);
  const { set } = revisores(c, ['src/a.js', MIGRACION, E2E]);
  const t0 = Date.parse('2026-10-22T12:00:00.000Z');
  const ts = (s) => new Date(t0 + s * 1000).toISOString();
  const real = path.join(c.repo, 'src', 'a.js');
  for (const f of [MIGRACION, E2E]) fs.utimesSync(path.join(c.repo, f), t0 / 1000 - 100, t0 / 1000 - 100);
  escribir(c.repo, 'src/a.js', 'module.exports = 3;\n');
  marcador(c, { startedAt: ts(-60), fileEvents: [{ path: real, ts: ts(300) }], iterations: alLanzar ? {} : { 1: { ts: ts(60), filesSnapshot: [real] } },
    ...(alLanzar ? { fotosAlLanzar: { 1: { ts: ts(60), filesSnapshot: [real], story: '9.9' } } } : {}),
    ...(baseMovida === null ? {} : { workMode: { id: 'prueba', nombre: 'Prueba', pasos: ['implement', 'reviewers', 'findings', 'prepare-commit'], baseMovedAt: ts(baseMovida) } }) });
  lineas(c, [{ ts: ts(0), event: 'step5-start', iter: 1, expected: set.all, mode: 'advisors', story: '9.9' },
    ...set.all.map((advisor, i) => ({ ts: ts(5 + i), advisor, story: '9.9' })),
    { ts: ts(60), event: 'auto-snapshot', iter: 1, story: '9.9' }]);
  const r = correr(c, 'smart-reloop', files, { extra: ['--iter', '2'] });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('SegundaVuelta_LoYaVistoYSinCambios_NoVuelveAPedirRevisores', (t) => {
  const sola = segundaVuelta(corral(t), ['src/a.js']);
  assert.equal(sola.mode, 'smart-reloop');
  assert.ok(sola.all.includes(REVISOR_E2E), 'el set de la historia lo sigue nombrando');
  assert.ok(!sola.rerun.includes(REVISOR_E2E), `lo de antes no cambió: ${JSON.stringify(sola.rerun_reasons)}`);
  assert.ok(sola.rerun.length > 0, 'el arreglo sí vuelve a pedir a los suyos');
  const nombrada = segundaVuelta(corral(t), ['src/a.js', MIGRACION, E2E]);
  assert.deepEqual(sola.rerun, nombrada.rerun, 'la vuelta es la misma que nombrando los archivos a mano');
});

test('SegundaVuelta_ConLaBaseMovidaDespuesDeLaPrimera_PideATodos', (t) => {
  const despues = segundaVuelta(corral(t), ['src/a.js'], { baseMovida: 120 });
  assert.equal(despues.mode, 'force-full-reloop');
  assert.ok(despues.rerun.includes(REVISOR_E2E), 'nadie había visto lo que la rama ya traía');
  assert.equal(segundaVuelta(corral(t), ['src/a.js'], { baseMovida: 120, alLanzar: true }).mode, 'force-full-reloop', 'también con la foto del lanzamiento');
  const antes = segundaVuelta(corral(t), ['src/a.js'], { baseMovida: 0 });
  assert.equal(antes.mode, 'smart-reloop', 'la primera vuelta ya lo tuvo');
});

test('CheckCount_RevisoresYaContados_NoPideOtraVuelta', (t) => {
  const c = corral(t);
  marcador(c);
  // la vuelta que se pidió antes de este cambio: su set, anotado, no tiene al revisor de lo que ahora se suma
  const antes = ['tycon-plugin-tests-coverage', 'tycon-plugin-security-basics'];
  const ts = (s) => new Date(Date.now() - 60000 + s * 1000).toISOString();
  lineas(c, [{ ts: ts(0), event: 'step5-start', iter: 1, expected: antes, mode: 'advisors', story: '9.9' },
    ...antes.map((advisor, i) => ({ ts: ts(1 + i), advisor, story: '9.9' }))]);
  const r = correr(c, 'check-count', ['src/a.js']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /corrieron los 2 advisors esperados/);
});

test('CheckCount_SinElSetAnotado_LoRecalculaConLaListaSumada', (t) => {
  const c = corral(t);
  marcador(c, sinModo);
  const nombrados = revisores(c, ['src/a.js']).set.all;
  const ts = (s) => new Date(Date.now() - 60000 + s * 1000).toISOString();
  const corrieron = (cuales) => lineas(c, [{ ts: ts(0), event: 'step5-start', iter: 1, mode: 'advisors', story: '9.9' },
    ...cuales.map((advisor, i) => ({ ts: ts(1 + i), advisor, story: '9.9' }))]);
  // sin modo, los de lo nombrado alcanzan
  corrieron(nombrados);
  assert.equal(correr(c, 'check-count', ['src/a.js']).status, 0);
  // con modo, faltan los de lo que la rama ya traía: nadie lo miró
  marcador(c);
  const todos = revisores(c, ['src/a.js']).set.all;
  const faltan = todos.filter((a) => !nombrados.includes(a));
  assert.ok(faltan.includes(REVISOR_E2E), faltan.join(', '));
  corrieron(nombrados);
  const falta = correr(c, 'check-count', ['src/a.js']);
  assert.equal(falta.status, 2, falta.stdout);
  assert.match(falta.stderr, new RegExp(`faltan ${faltan.length} advisor`));
  for (const a of faltan) assert.match(falta.stderr, new RegExp(`- ${a}`));
  corrieron(todos);
  const entero = correr(c, 'check-count', ['src/a.js']);
  assert.equal(entero.status, 0, entero.stderr);
});

test('SalteoDelPase_AnotaLosArchivosQueMidioElPorton', (t) => {
  const c = corral(t);
  // una organización que saltea el pase en los cambios chicos, con los guiones de este árbol
  const arbol = path.join(c.home, 'arbol');
  fs.mkdirSync(arbol);
  fs.symlinkSync(path.join(SCRIPTS, '..', '..', '..', 'scripts'), path.join(arbol, 'scripts'));
  const acme = (r) => ({ platform: 'github', org: 'acme', repo: r });
  fs.writeFileSync(path.join(arbol, 'team-repos.json'), JSON.stringify({ version: 1, public: acme('harness'), profile: acme('team-profile'),
    operations: acme('team-operations'), deep_review: { small_routine_day: 'skip' } }));
  let dijo = '';
  const saltear = (extra, env = {}) => {
    marcador(c, { baseSha: git(c.repo, 'rev-parse', 'HEAD~1'), stepsCompleted: ['start', 'implement', 'run-tests'], stepScheme: 2, ...extra });
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'marker.js'), 'mark-adversarial-skipped', '--files', 'src/a.js'], {
      cwd: c.repo, encoding: 'utf8', timeout: 120000,
      env: { ...process.env, ...fakeHomeEnv(c.home), CLAUDE_CODE_SESSION_ID: SID, TYCON_SESSION_ID: SID, TYCON_HOME: '', TYCON_PACKS_DEFAULT: 'none',
        TYCON_PROFILE: '0', TYCON_LANE_LLM: '0', TYCON_GUIDES_DIR: arbol, ...env },
    });
    assert.equal(r.status, 0, r.stderr);
    dijo = r.stderr;
    return JSON.parse(r.stdout).archivos;
  };
  guardar(c.repo, 'otro de antes, chico', { 'src/b.js': 'module.exports = 1;\n', 'src/a.js': 'module.exports = 1;\n' });
  escribir(c.repo, 'src/a.js', 'module.exports = 2;\n');
  assert.equal(saltear({}), 2, 'el nombrado y el que ya venía');
  assert.equal(saltear({ stepsCompleted: ['start', 'implement'] }), 2, 'también si el portón no dejó su cuenta en el marcador');
  assert.equal(saltear({ baseSha: 'f'.repeat(40) }), 1);
  assert.equal(dijo.match(/no pude listar lo que la rama ya traía/g).length, 1, `si midió de menos, se ve al anotar el salteo, una vez: ${dijo}`);
  assert.equal(saltear(sinModo), 1, 'sin modo, el nombrado');
  // git le falla sólo a quien anota, después de que el portón midió bien: el número sale corto, y se dice
  const falla = path.join(c.home, 'git-falla.js');
  fs.writeFileSync(falla, ["const cp = require('child_process');", 'const deVerdad = cp.spawnSync;',
    "if (/marker\\.js$/.test(process.argv[1] || '')) cp.spawnSync = (p, a, ...o) => (Array.isArray(a) && a.includes('--is-ancestor') && a.includes('core.fsmonitor=false')",
    "  ? { status: 128, stdout: '', stderr: 'fatal: git no contestó' } : deVerdad(p, a, ...o));", ''].join('\n'));
  assert.equal(saltear({}, { NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${JSON.stringify(falla)}`.trim() }), 1);
  assert.match(dijo, /al contar los archivos del salteo, no pude listar lo que la rama ya traía \(fatal: git no contestó\)/);
});

// ── la misma regla que «Preparar el pull request» ────────────────────────────

/** Los archivos que cuentan para cada una, con todo guardado: la de acá y la del cierre (undeclared-changes.js). */
function lasDosReglas(c) {
  const { branchFiles } = require(path.join(SCRIPTS, 'lib', 'branch-files.js'));
  const { computeUndeclared } = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  assert.equal(git(c.repo, 'status', '--porcelain'), '', 'con algo sin guardar no miran lo mismo');
  const cierre = computeUndeclared({ repo: c.repo, baseSha: c.base, storyPath: c.story });
  assert.equal(cierre.medido, true, cierre.motivo);
  return { aca: [...branchFiles({ root: c.repo, base: c.base, story: c.story }).files].sort(), cierre: cierre.sobra };
}
const deAntes = [MIGRACION, E2E];

/** Cada caso arma el repo y devuelve lo que tiene que contar para las dos reglas. */
const CASOS_DE_MAIN = {
  'main trae una migración ajena': (c) => {
    git(c.repo, 'merge', '-q', '--no-edit', otroEmpuja(c, 'main', c.base, { 'database/008_ajena.sql': 'DROP TABLE Otra;\n' }));
    return deAntes;
  },
  'main avanza otra vez después de traerlo': (c) => {
    const sha = otroEmpuja(c, 'main', c.base, { 'database/008_ajena.sql': 'DROP TABLE Otra;\n' });
    git(c.repo, 'merge', '-q', '--no-edit', sha);
    otroEmpuja(c, 'main', sha, { 'database/008_ajena.sql': 'DROP TABLE Otra; -- v2\n' });
    return deAntes;
  },
  'un choque resuelto a mano': (c) => {
    guardar(c.repo, 'lo propio', { 'README.md': 'propio\n' });
    const sha = otroEmpuja(c, 'main', c.base, { 'README.md': 'de main\n' });
    assert.throws(() => git(c.repo, 'merge', '-q', '--no-edit', sha), 'tiene que chocar');
    guardar(c.repo, 'choque resuelto', { 'README.md': 'propio y de main\n' });
    return [...deAntes, 'README.md'];
  },
  'un choque resuelto con la versión de main': (c) => {
    guardar(c.repo, 'lo propio', { 'README.md': 'propio\n' });
    const sha = otroEmpuja(c, 'main', c.base, { 'README.md': 'de main\n' });
    assert.throws(() => git(c.repo, 'merge', '-q', '--no-edit', sha), 'tiene que chocar');
    guardar(c.repo, 'choque resuelto', { 'README.md': 'de main\n' });
    return [...deAntes, 'README.md'];
  },
  'un archivo que cambiaron main y la rama': (c) => {
    guardar(c.repo, 'lo propio', { 'src/a.js': 'module.exports = 1;\n\n\n\n// propio\n' });
    const sha = otroEmpuja(c, 'main', c.base, { 'src/a.js': '// de main\nmodule.exports = 1;\n' });
    try { git(c.repo, 'merge', '-q', '--no-edit', sha); } catch { guardar(c.repo, 'choque', { 'src/a.js': '// de main\nmodule.exports = 1;\n\n\n\n// propio\n' }); }
    return [...deAntes, 'src/a.js'];
  },
  'main borra un archivo': (c) => {
    const otra = fs.mkdtempSync(path.join(c.home, 'borra-'));
    git(c.home, 'clone', '-q', c.repo, otra);
    git(otra, 'checkout', '-q', '-B', 'trabajo', c.base);
    git(otra, 'rm', '-q', 'README.md');
    git(otra, 'commit', '-q', '-m', 'main borra');
    git(c.repo, 'fetch', '-q', otra, 'HEAD');
    git(c.repo, 'update-ref', 'refs/remotes/origin/main', 'FETCH_HEAD');
    git(c.repo, 'merge', '-q', '--no-edit', 'FETCH_HEAD');
    return deAntes;
  },
  'lo de la rama, hecho en otra copia, ya entró a main y la rama no lo trajo': (c) => {
    const deOtraCopia = otroEmpuja(c, 'main', c.base, { 'database/010_ya_en_main.sql': 'SELECT 1;\n' });
    // la rama tiene el mismo contenido en otro commit, como después de aplastar su pedido
    const otra = fs.mkdtempSync(path.join(c.home, 'rama-'));
    git(c.home, 'clone', '-q', c.repo, otra);
    const enLaRama = guardar(otra, 'la misma migración, en la rama', { 'database/010_ya_en_main.sql': 'SELECT 1;\n' });
    git(c.repo, 'fetch', '-q', otra, 'HEAD');
    git(c.repo, 'merge', '-q', '--ff-only', enLaRama);
    assert.notEqual(deOtraCopia, enLaRama);
    return deAntes;
  },
  'main no tiene historia en común con la rama': (c) => {
    const suelto = git(c.repo, 'commit-tree', '-m', 'suelto', git(c.repo, 'rev-parse', `${c.base}^{tree}`));
    git(c.repo, 'update-ref', 'refs/remotes/origin/main', suelto);
    return deAntes;
  },
};
for (const [caso, armar] of Object.entries(CASOS_DE_MAIN)) {
  test(`MismaReglaQueElCierre — ${caso}`, (t) => {
    const c = corral(t);
    git(c.repo, 'checkout', '-q', '--', 'src/a.js');
    const esperado = armar(c).sort();
    const { aca, cierre } = lasDosReglas(c);
    assert.deepEqual({ aca, cierre }, { aca: esperado, cierre: esperado });
  });
}

test('CheckCount_LosDeAntesSinRevisor_LosPide', (t) => {
  const c = corral(t);
  marcador(c);
  const pedida = revisores(c, ['src/a.js']).set.all;
  const ts = (s) => new Date(Date.now() + s * 1000).toISOString();
  const f = path.join(estadoDe(c.home), 'advisor-runs', `${SID}.jsonl`);
  for (const [i, advisor] of pedida.filter((a) => a !== REVISOR_E2E).entries()) {
    fs.appendFileSync(f, `${JSON.stringify({ ts: ts(1 + i), advisor, story: '9.9' })}\n`);
  }
  const r = correr(c, 'check-count', ['src/a.js']);
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stderr, new RegExp(REVISOR_E2E));
});
