#!/usr/bin/env node
'use strict';
// open-merge-base.test.js — el punto en común con una mezcla de main abierta (T-1847, historia 10.36).
//
// Con una mezcla sin cerrar (`MERGE_HEAD`), `HEAD` sigue siendo el de antes y lo que trae la mezcla ya está en la carpeta.
// Cada parte que compara contra la carpeta toma el punto en común de la mezcla: si no, lo que sólo trajo main cuenta
// como del cambio.
//
//   T1  la función común: con la mezcla, sin ella, con un MERGE_HEAD viejo y sin historia común
//   T2  coverage-base.js: la bifurcación
//   T3  stale-base.js: la base re-anclada (no se mueve con la mezcla abierta; commiteada, a la de la mezcla)
//   T4  inherited-reds.js: la base de los rojos heredados
//   T5  private-tree.js: lo tocado desde la bifurcación
//   T6  source-signals.js: las señales de un repo hermano
//   T7  work-mode-choice.js: el primer archivo de código del cambio
//   T8  runtime-matrix.js: la base común de la copia con el clon
//   T9  undeclared-changes.js: lo que entró por main después del arranque
//
// Correr: node --test skills/tycon-pipeline/scripts/tests/open-merge-base.test.js < /dev/null

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const LIB = path.join(SCRIPTS, 'lib');
const ROOT = path.join(SCRIPTS, '..', '..', '..');

const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));

const casas = [];
after(() => { for (const c of casas) c.limpiar(); });

const PROPIO = 'specs/notas.md';
const DATE = '2026-01-01T10:00:00';

/**
 * Un repo con una mezcla de main abierta, en una casa de prueba. `c0` el arranque; la rama `trabajo` cambia sólo
 * specs/notas.md, con una señal (no es código: el modo de trabajo no cuenta specs/); main agrega demain.js (código, con
 * la misma señal) en `m1`; la rama mezcla `m1` sin commitear; después main vuelve a cambiar demain.js en `m2` (main y
 * origin/main quedan en `m2`). El punto en común viejo es `c0`; el de la mezcla, `m1`.
 */
function repoConMezclaAbierta() {
  const casa = casaDePrueba('mezcla-abierta');
  casas.push(casa);
  const repo = path.join(casa.dir, 'repo');
  fs.mkdirSync(repo);
  const env = { ...casa.env, GIT_AUTHOR_DATE: DATE, GIT_COMMITTER_DATE: DATE };
  const g = (...a) => {
    const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'commit.gpgsign=false', ...a], { cwd: repo, encoding: 'utf8', env, windowsHide: true });
    assert.strictEqual(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  g('init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(repo, 'specs'));
  fs.writeFileSync(path.join(repo, PROPIO), 'uno\n');
  fs.writeFileSync(path.join(repo, 'lib.js'), 'module.exports = 1;\n');
  g('add', '-A');
  g('commit', '-qm', 'arranque');
  const c0 = g('rev-parse', 'HEAD');
  g('checkout', '-q', '-b', 'trabajo');
  fs.writeFileSync(path.join(repo, PROPIO), 'uno\nSENAL de la rama\n');
  g('commit', '-qam', 'lo de la rama');
  g('checkout', '-q', 'main');
  fs.writeFileSync(path.join(repo, 'demain.js'), '// SENAL de main\nmodule.exports = 2;\n');
  g('add', 'demain.js');
  g('commit', '-qm', 'lo de main');
  const m1 = g('rev-parse', 'HEAD');
  g('checkout', '-q', 'trabajo');
  g('merge', '-q', '--no-ff', '--no-commit', 'main');
  assert.ok(fs.existsSync(path.join(repo, '.git', 'MERGE_HEAD')), 'la mezcla queda abierta');
  // main sigue: vuelve a cambiar lo que trajo la mezcla (armado sin tocar la carpeta, que tiene la mezcla abierta)
  const m2 = (() => {
    const blob = spawnSync('git', ['hash-object', '-w', '--stdin'], { cwd: repo, encoding: 'utf8', env, input: '// SENAL de main\nmodule.exports = 3;\n' }).stdout.trim();
    const t = spawnSync('git', ['mktree'], { cwd: repo, encoding: 'utf8', env, input: `${g('ls-tree', m1).split('\n').map((l) => (l.endsWith('\tdemain.js') ? l.replace(/[0-9a-f]{40}/, blob) : l)).join('\n')}\n` }).stdout.trim();
    return g('commit-tree', t, '-p', m1, '-m', 'main sigue');
  })();
  g('update-ref', 'refs/heads/main', m2);
  g('update-ref', 'refs/remotes/origin/main', m2);
  const run = (a) => { const r = spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8', env, windowsHide: true }); return { ok: r.status === 0, out: String(r.stdout || '').trim(), err: r.stderr }; };
  return { repo, env, g, run, c0, m1, m2 };
}

// 🔴 Falla con: la función toma `merge-base HEAD <punta>` sin mirar MERGE_HEAD
test('T1 PuntoComun_MezclaAbierta_EsElDeLaMezcla @story-10.36 @T-1847 — con, sin, con un MERGE_HEAD viejo y sin historia común', () => {
  const { mergeBaseWithOpenMerge } = require(path.join(LIB, 'open-merge-base.js'));
  const { repo, g, run, c0, m1 } = repoConMezclaAbierta();
  assert.deepStrictEqual(mergeBaseWithOpenMerge('main', run), { sha: m1, enMezcla: true });
  // un MERGE_HEAD que no es más nuevo que el de HEAD no mueve nada
  const merge = path.join(repo, '.git', 'MERGE_HEAD');
  const guardado = fs.readFileSync(merge, 'utf8');
  fs.writeFileSync(merge, `${c0}\n`);
  assert.deepStrictEqual(mergeBaseWithOpenMerge('main', run), { sha: c0, enMezcla: false });
  fs.writeFileSync(merge, guardado);
  g('merge', '--abort');
  assert.deepStrictEqual(mergeBaseWithOpenMerge('main', run), { sha: c0, enMezcla: false }, 'sin la mezcla, el de HEAD');
  const huerfana = g('commit-tree', g('mktree'), '-m', 'sin historia');
  const r = mergeBaseWithOpenMerge(huerfana, run);
  assert.ok(r.error && !r.sha, JSON.stringify(r));
});

// 🔴 Falla con: la bifurcación de la cobertura toma el punto en común desde HEAD
test('T2 Cobertura_MezclaAbierta_LaBifurcacionEsLaDeLaMezcla @story-10.36 @T-1847', () => {
  const { repo, m1 } = repoConMezclaAbierta();
  assert.deepStrictEqual(require(path.join(LIB, 'coverage-base.js')).bifurcacion(repo), { sha: m1, rama: 'origin/main' });
});

// 🔴 Falla con: re-anclar con la mezcla abierta deja la base de antes de la mezcla, y lo que trae cuenta como tocado
test('T3 BaseVieja_MezclaAbierta_NoReanclaHastaCommitear @story-10.36 @T-1847', () => {
  const { repo, g, c0, m1 } = repoConMezclaAbierta();
  const sb = require(path.join(LIB, 'stale-base.js'));
  // la de la mezcla no es ancestro de HEAD: un `git merge --abort` la dejaría trabada, así que no se mueve
  const abierta = sb.reanclar(repo, c0);
  assert.ok(!abierta.base && /mezcla .*sin cerrar/.test(abierta.motivo || ''), JSON.stringify(abierta));
  g('commit', '-qm', 'la mezcla');
  assert.deepStrictEqual(sb.reanclar(repo, c0), { base: m1, desde: c0, rama: 'origin/main' }, 'commiteada, se re-ancla a la de la mezcla');
});

// 🔴 Falla con: la base de los rojos heredados es la de antes de la mezcla, y un rojo que trajo main se le cobra al cambio
test('T4 RojosHeredados_MezclaAbierta_LaBaseEsLaDeLaMezcla @story-10.36 @T-1847', () => {
  const { repo, m1 } = repoConMezclaAbierta();
  const ir = require(path.join(LIB, 'inherited-reds.js'));
  // tope 0: no corre ninguna suite, sólo calcula la base
  const r = ir.medirEnLaBase(repo, [{ ruta: 'x.test.js' }], [], { max: 0, timeout: 10, assembled: false });
  assert.strictEqual(r.base, m1);
});

// 🔴 Falla con: lo tocado desde la bifurcación cuenta lo que trajo la mezcla (demain.js)
test('T5 ArbolPrivado_MezclaAbierta_LoTocadoDesdeLaMezcla @story-10.36 @T-1847', () => {
  const { repo, c0, m1 } = repoConMezclaAbierta();
  const r = require(path.join(LIB, 'private-tree.js')).desdeLaBifurcacion(repo, null, 'sin saber', c0);
  assert.ok(r, 'se cuenta desde la bifurcación');
  assert.strictEqual(r.base.ref, m1);
  assert.ok(r.files.includes(PROPIO), JSON.stringify(r.files));
  assert.ok(!r.files.includes('demain.js'), `demain.js sólo lo trajo main: ${JSON.stringify(r.files)}`);
});

// 🔴 Falla con: el hermano se mide desde HEAD y la señal de demain.js (de main) sale como del cambio
test('T6 Senales_HermanoConMezclaAbierta_LoDeMainNoCuenta @story-10.36 @T-1847', () => {
  const { repo } = repoConMezclaAbierta();
  const senales = [{ id: 'senal-de-prueba', pattern: 'SENAL', strength: 'strong', says: 'una señal de prueba' }];
  const r = require(path.join(LIB, 'source-signals.js')).buscarEnCorrida({ repo: null, hermanos: [repo] }, senales);
  assert.deepStrictEqual(r.fallas, []);
  const archivos = [...new Set(r.hallazgos.filter((h) => h.id === 'senal-de-prueba').map((h) => h.file))];
  assert.deepStrictEqual(archivos, [PROPIO]);
});

// 🔴 Falla con: el estado contra HEAD muestra demain.js (lo trae la mezcla) como código del cambio
test('T7 ModoDeTrabajo_MezclaAbierta_SinCodigoPropio @story-10.36 @T-1847', () => {
  const { repo } = repoConMezclaAbierta();
  const wmc = require(path.join(ROOT, 'scripts', 'lib', 'work-mode-choice.js'));
  assert.strictEqual(wmc.primerCodigo(repo, 'main'), null, 'la rama sólo cambió specs/notas.md');
  fs.writeFileSync(path.join(repo, 'propio.js'), 'module.exports = 4;\n');
  assert.strictEqual(wmc.primerCodigo(repo, 'main'), 'propio.js', 'lo propio sin seguimiento sí es código');
  // desde una subcarpeta, lo sin seguimiento de todo el repo, con la ruta desde la raíz como el diff
  assert.strictEqual(wmc.primerCodigo(path.join(repo, 'specs'), 'main'), 'propio.js', 'desde specs/, propio.js de la raíz');
});

// 🔴 Falla con: la base común de la copia con el clon es la de antes de la mezcla
test('T8 Matriz_CopiaConMezclaAbierta_LaBaseComunEsLaDeLaMezcla @story-10.36 @T-1847', () => {
  const { repo, env, m1, m2 } = repoConMezclaAbierta();
  const gitDeLaCopia = (a) => { const r = spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8', env, windowsHide: true }); return r.status === 0 ? r.stdout : null; };
  assert.strictEqual(require(path.join(SCRIPTS, 'runtime-matrix.js')).baseComunConElClon(m2, gitDeLaCopia), m1);
});

// 🔴 Falla con: lo que trajo la mezcla y main volvió a cambiar sale como cambio sin declarar
test('T9 SinDeclarar_MezclaAbierta_LoTraidoPorMainNoSobra @story-10.36 @T-1847', () => {
  const { repo, c0 } = repoConMezclaAbierta();
  const r = require(path.join(LIB, 'undeclared-changes.js')).computeUndeclared({ repo, baseSha: c0, storyPath: null });
  assert.ok(r.medido !== false, JSON.stringify(r));
  assert.ok(!r.sobra.includes('demain.js'), `demain.js lo trajo main: ${JSON.stringify(r.sobra)}`);
  assert.ok(r.sobra.includes(PROPIO), JSON.stringify(r.sobra));
});
