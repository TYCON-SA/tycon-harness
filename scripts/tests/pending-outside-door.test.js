'use strict';
/*
 * pending-outside-door.test.js — los pendientes escritos fuera de la puerta (T-596): el detector
 * (scripts/lib/pending/outside-door.js) y el control del commit (scripts/ci/check-frozen-pending.js).
 * Cada caso arma su repo temporal, con fechas de commit fijas.
 *
 * stable-data: las fechas de los commits son fijas.
 *
 * T1 FueraDeLaPuerta_DeudaNueva_SeVe                 T2 FueraDeLaPuerta_ReescribirCerrarMover_NoCuenta
 * T3 FueraDeLaPuerta_PropuestaNueva_SeVe_ElEstadoNo  T4 FueraDeLaPuerta_FinesDeRenglonDeWindows
 * T6 FueraDeLaPuerta_SinGit_NoMedido
 * T7 FueraDeLaPuerta_PreCommit_FrenaAbrirEnElCongelado     T8 FueraDeLaPuerta_SoloLosCongelados_YElDiaEntero
 * T9 FueraDeLaPuerta_PreCommit_MergeEnCurso          T10 FueraDeLaPuerta_PreCommit_CubreLoDelControlDeAprobaciones
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const OD = require(path.join(ROOT, 'scripts', 'lib', 'pending', 'outside-door.js'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };

function env(extra = {}) {
  const e = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(GIT_|TYCON_)/.test(k)) e[k] = v;
  return { ...e, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(os.tmpdir(), 'pending-outside-no-global'),
    GIT_AUTHOR_NAME: 'Lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'Lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid', ...extra };
}
function git(dir, args, extra = {}) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'core.autocrlf=false', '-C', dir, ...args], { env: env(extra), encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout.trim();
}
/** Un repo con un commit por paso: `{ date, files: { ruta: texto } }`. Devuelve `{ dir, shas }`. */
function repo(pasos) {
  const dir = tmp('fuera-de-la-puerta-');
  git(dir, ['init', '--quiet', '-b', 'main']);
  const shas = [];
  for (const p of pasos) {
    for (const [f, t] of Object.entries(p.files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); }
    git(dir, ['add', '-A']);
    git(dir, ['commit', '--quiet', '-m', p.msg || 'paso'], { GIT_AUTHOR_DATE: p.date, GIT_COMMITTER_DATE: p.date });
    shas.push(git(dir, ['rev-parse', 'HEAD']));
  }
  return { dir, shas };
}
const TODO = 'tasks/todo.md';
const PROP = 'guides/guide-update-proposals.md';
const base = '# TODO\n<!-- congelado: T-596 -->\n\n## Pendientes\n\n- [ ] [DEF-1.1-vieja] una deuda de antes\n  - [ ] un paso de la vieja\n- [x] [DEF-1.0-cerrada] cerrada\n';

test('T1 FueraDeLaPuerta_DeudaNueva_SeVe @T-596: un renglón abierto con una clave nueva, o uno sin clave, es una deuda escrita fuera de la puerta', () => {
  const r = repo([
    { date: '2026-12-01T10:00:00Z', files: { [TODO]: base } },
    { date: '2026-12-08T10:00:00Z', files: { [TODO]: `${base}- [ ] [DEF-2.1-nueva] otra deuda\n* [ ] sin clave, a mano\n` } },
    { date: '2026-12-08T11:00:00Z', files: { [TODO]: `${base}- [ ] [DEF-2.1-nueva] otra deuda\n* [ ] sin clave, a mano\n- [ ] [DEF-1.0-cerrada] vuelve a abrirse\n` } },
  ]);
  const d = OD.detect(r.dir, { since: '2026-12-07' });
  assert.strictEqual(d.ok, true, d.motivo);
  assert.deepStrictEqual(d.hits.map((h) => [h.sha, h.kind, h.key]).sort(), [
    [r.shas[1], 'deuda', 'DEF-2.1-nueva'],
    [r.shas[1], 'deuda', 'texto:sin clave, a mano'],
    [r.shas[2], 'deuda', 'DEF-1.0-cerrada'],
  ].sort(), 'la nueva, la sin clave y la que se reabre; lo de antes de la fecha no');
});

test('T2 FueraDeLaPuerta_ReescribirCerrarMover_NoCuenta @T-596: cambiar el texto, cerrar, mover o anotar un paso de un pendiente que ya estaba no es abrir uno', () => {
  const movida = '# TODO\n<!-- congelado: T-596 -->\n\n## Otra sección\n\n- [ ] [DEF-1.1-vieja] una deuda de antes, con el texto reescrito\n  - [ ] un paso nuevo de la vieja\n\n## Pendientes\n\n- [x] [DEF-1.0-cerrada] cerrada\n';
  const r = repo([
    { date: '2026-12-01T10:00:00Z', files: { [TODO]: base } },
    { date: '2026-12-08T10:00:00Z', files: { [TODO]: movida } },
    { date: '2026-12-08T11:00:00Z', files: { [TODO]: movida.replace('- [ ] [DEF-1.1-vieja]', '- [x] [DEF-1.1-vieja]') } },
  ]);
  const d = OD.detect(r.dir, { since: '2026-12-07' });
  assert.strictEqual(d.ok, true, d.motivo);
  assert.strictEqual(d.commits, 2);
  assert.deepStrictEqual(d.hits, []);
});

test('T3 FueraDeLaPuerta_PropuestaNueva_SeVe_ElEstadoNo @T-596: una sección pendiente nueva en la lista de propuestas se ve; cambiarle el estado a una que estaba no', () => {
  const lista = '# Propuestas\n<!-- congelado: T-596 -->\n\n## REGLA-1 — una regla vieja — ⏳ PENDIENTE\n\ntexto\n';
  const r = repo([
    { date: '2026-12-01T10:00:00Z', files: { [PROP]: lista } },
    { date: '2026-12-08T10:00:00Z', files: { [PROP]: lista.replace('⏳ PENDIENTE', '✅ IMPLEMENTADO') } },
    { date: '2026-12-08T11:00:00Z', files: { [PROP]: `${lista.replace('⏳ PENDIENTE', '✅ IMPLEMENTADO')}\n## Revisión semanal 2026-12-08 — un patrón — ⏳ PENDIENTE\n\n## Revisión semanal 2026-12-08 — otro patrón — ⏳ PENDIENTE\n\n## NOTA — una sección que no es propuesta\n` } },
  ]);
  const d = OD.detect(r.dir, { since: '2026-12-07' });
  assert.strictEqual(d.ok, true, d.motivo);
  assert.deepStrictEqual(d.hits.map((h) => [h.sha, h.kind, h.key]), [
    [r.shas[2], 'propuesta-guia', 'Revisión semanal 2026-12-08 — un patrón'],
    [r.shas[2], 'propuesta-guia', 'Revisión semanal 2026-12-08 — otro patrón'],
  ], 'las dos del mismo día por separado; el cambio de estado y una sección sin estado pendiente no');
});

test('T4 FueraDeLaPuerta_FinesDeRenglonDeWindows @T-596: un todo.md con \\r\\n (un clon de Windows) se lee igual: pasar el archivo a \\r\\n no abre nada, y una deuda nueva se ve sin el \\r en la clave', () => {
  const crlf = (t) => t.replace(/\n/g, '\r\n');
  const r = repo([
    { date: '2026-12-01T10:00:00Z', files: { [TODO]: base } },
    { date: '2026-12-08T10:00:00Z', files: { [TODO]: crlf(base) } },
    { date: '2026-12-08T11:00:00Z', files: { [TODO]: crlf(`${base}- [ ] sin clave en Windows\n- [ ] [DEF-3.1-win] una deuda escrita en Windows\n`) } },
  ]);
  const d = OD.detect(r.dir, { since: '2026-12-07' });
  assert.strictEqual(d.ok, true, d.motivo);
  assert.deepStrictEqual(d.hits.map((h) => [h.sha, h.key]).sort(), [[r.shas[2], 'DEF-3.1-win'], [r.shas[2], 'texto:sin clave en Windows']].sort());
});

test('T6 FueraDeLaPuerta_SinGit_NoMedido @T-596: una carpeta que no es un repo es «no medido» en el detector', () => {
  const d = tmp('sin-git-');
  const r = OD.detect(d, { since: '2026-12-07' });
  assert.strictEqual(r.ok, false);
  assert.match(r.motivo, /no pude leer la historia/);
});

test('T7 FueraDeLaPuerta_PreCommit_FrenaAbrirEnElCongelado @T-596: check-frozen-pending.js mira el índice contra el último commit: abrir una deuda sale 1 y dice cuál; cerrar una o pasar el archivo a \\r\\n sale 0', () => {
  const CHECK = path.join(ROOT, 'scripts', 'ci', 'check-frozen-pending.js');
  const r = repo([{ date: '2026-12-01T10:00:00Z', files: { [TODO]: base } }]);
  const mirar = () => spawnSync(process.execPath, [CHECK, '--repo', r.dir], { env: env(), encoding: 'utf8' });
  const escribir = (t) => { fs.writeFileSync(path.join(r.dir, TODO), t); git(r.dir, ['add', TODO]); };
  escribir(`${base}- [ ] [DEF-4.4-a-mano] una deuda nueva\n`);
  const abre = mirar();
  assert.strictEqual(abre.status, 1, abre.stderr);
  assert.match(abre.stderr, /tasks\/todo\.md está congelado \(T-596\): este commit abre la deuda «DEF-4\.4-a-mano»/);
  assert.match(abre.stderr, /pending\.js" create --kind deuda/);
  escribir(base.replace('- [ ] [DEF-1.1-vieja]', '- [x] [DEF-1.1-vieja]'));
  assert.strictEqual(mirar().status, 0, 'cerrar sigue pudiendo hacerse');
  escribir(base.replace(/\n/g, '\r\n'));
  assert.strictEqual(mirar().status, 0, 'el mismo archivo con fines de renglón de Windows no abre nada');
  assert.strictEqual(spawnSync(process.execPath, [CHECK, '--unknown'], { encoding: 'utf8' }).status, 2);
});

test('T8 FueraDeLaPuerta_SoloLosCongelados_YElDiaEntero @T-596: un todo.md sin la marca (el plan de una sesión en un producto) no se mira; una fecha sola cuenta desde el principio del día; un padre ilegible es no medido', () => {
  const plan = '# Plan\n\n- [ ] paso uno\n';
  const r = repo([
    { date: '2026-12-01T10:00:00Z', files: { [TODO]: plan } },
    { date: '2026-12-08T00:30:00', files: { [TODO]: `${plan}- [ ] [DEF-5.5-x] parece una deuda\n` } },
  ]);
  const d = OD.detect(r.dir, { since: '2026-12-07' });
  assert.deepStrictEqual([d.ok, d.hits], [true, []], 'sin la marca no es un archivo congelado');
  const c = repo([
    { date: '2026-12-01T10:00:00Z', files: { [TODO]: base } },
    { date: '2026-12-08T00:30:00', files: { [TODO]: `${base}- [ ] [DEF-5.6-temprano] a la madrugada\n` } },
  ]);
  assert.deepStrictEqual(OD.detect(c.dir, { since: '2026-12-08' }).hits.map((h) => h.key), ['DEF-5.6-temprano'], 'la fecha cuenta desde las 00:00, no desde la hora de ahora');
  // un clon superficial: el padre no se puede leer, y eso no es «todo nuevo»
  const s = tmp('superficial-');
  const rr = spawnSync('git', ['clone', '-q', '--depth', '1', `file://${c.dir}`, s], { env: env(), encoding: 'utf8' });
  assert.strictEqual(rr.status, 0, rr.stderr);
  const ds = OD.detect(s, { since: '2026-12-01' });
  assert.strictEqual(ds.ok, false, JSON.stringify(ds));
  assert.match(ds.motivo, /clon superficial/);
});

test('T9 FueraDeLaPuerta_PreCommit_MergeEnCurso @T-596: en un merge en curso, lo que ya traía el otro padre no lo abre este commit; una deuda que suma el merge sí', () => {
  const CHECK = path.join(ROOT, 'scripts', 'ci', 'check-frozen-pending.js');
  const dated = { GIT_AUTHOR_DATE: '2026-12-01T10:00:00Z', GIT_COMMITTER_DATE: '2026-12-01T10:00:00Z' };
  const unfrozen = '# TODO\n\n- [ ] [DEF-1.1-vieja] una deuda de antes\n';
  const r = repo([{ date: dated.GIT_AUTHOR_DATE, files: { [TODO]: unfrozen } }]);
  const commit = (rel, text, msg) => { fs.writeFileSync(path.join(r.dir, rel), text); git(r.dir, ['add', rel]); git(r.dir, ['commit', '--quiet', '-m', msg], dated); };
  // la rama sale antes de la nota de congelado y no toca la lista
  git(r.dir, ['checkout', '--quiet', '-b', 'rama']);
  commit('otra.txt', 'uno\n', 'la rama');
  // main abre una deuda y después congela el archivo
  git(r.dir, ['checkout', '--quiet', 'main']);
  const fromMain = `${unfrozen}- [ ] [DEF-2.2-de-main] la abrió main antes de congelar\n`;
  commit(TODO, fromMain, 'main abre una deuda');
  const frozen = fromMain.replace('# TODO\n', `# TODO\n${OD.MARCA}\n`);
  commit(TODO, frozen, 'main congela');
  git(r.dir, ['checkout', '--quiet', 'rama']);
  git(r.dir, ['merge', '--quiet', '--no-commit', '--no-ff', 'main'], dated);
  const look = () => spawnSync(process.execPath, [CHECK, '--repo', r.dir], { env: env(), encoding: 'utf8', windowsHide: true });
  const merged = look();
  assert.strictEqual(merged.status, 0, `lo que trajo main no es de este commit\n${merged.stderr}`);
  fs.writeFileSync(path.join(r.dir, TODO), `${frozen}- [ ] [DEF-3.3-en-el-merge] la suma el merge\n`);
  git(r.dir, ['add', TODO]);
  const added = look();
  assert.strictEqual(added.status, 1, added.stderr);
  assert.match(added.stderr, /este commit abre la deuda «DEF-3\.3-en-el-merge»/);
  assert.doesNotMatch(added.stderr, /DEF-2\.2-de-main/);
});

test('FueraDeLaPuerta_PreCommit_MergeSinMirar_NoMedido: si git no dice dónde está su carpeta no se sabe si hay un merge en curso: sale 3, no lo mide como un commit común', (t) => {
  // 🔴 mutación: leer esa falla como «ningún otro padre»
  if (process.platform === 'win32') { t.skip('NO MEDIDO en Windows: el git de juguete es un guion de sh'); return; }
  const r = repo([{ date: '2026-12-01T10:00:00Z', files: { [TODO]: `# TODO\n${OD.MARCA}\n` } }]);
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  const bin = tmp('git-sin-carpeta-');
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = --absolute-git-dir ] && { echo "fatal: simulado" >&2; exit 128; }; done\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const look = (extra) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'ci', 'check-frozen-pending.js'), '--repo', r.dir], { env: env(extra), encoding: 'utf8', windowsHide: true });
  assert.strictEqual(look().status, 0);
  const blind = look({ PATH: `${bin}${path.delimiter}${process.env.PATH}` });
  assert.strictEqual(blind.status, 3, blind.stderr);
  assert.match(blind.stderr, /⛔ no pude mirar si hay un merge en curso \(fatal: simulado\): no medido\./);
});

// 🔴 mutación: leer la casilla abierta con un solo espacio (el control de las aprobaciones, retirado en T-639, la leía
// con varios espacios o un tabulador: ese renglón entraría sin freno), o dejar que un commit saque la marca de congelado
// (el siguiente abriría lo que quisiera).
test('T10 FueraDeLaPuerta_PreCommit_CubreLoDelControlDeAprobaciones @T-639: todo renglón abierto nuevo que frenaba el control de las aprobaciones lo frena el de los congelados, y la marca no se saca', () => {
  const CHECK = path.join(ROOT, 'scripts', 'ci', 'check-frozen-pending.js');
  const r = repo([{ date: '2026-12-01T10:00:00Z', files: { [TODO]: base } }]);
  const mirar = () => spawnSync(process.execPath, [CHECK, '--repo', r.dir], { env: env(), encoding: 'utf8' });
  const escribir = (t) => { fs.writeFileSync(path.join(r.dir, TODO), t); git(r.dir, ['add', TODO]); };
  const formas = {
    'con su clave': '- [ ] [DEF-9.1-nueva] una deuda nueva',
    'sin clave': '- [ ] una deuda sin clave',
    'con asterisco': '* [ ] [DEF-9.2-asterisco] otra viñeta',
    'con signo más': '+ [ ] [DEF-9.3-mas] otra viñeta',
    'con un espacio adelante': ' - [ ] [DEF-9.4-corrida] corrida un espacio',
    'con dos espacios después de la viñeta': '-  [ ] [DEF-9.5-dos] dos espacios',
    'con un tabulador después de la viñeta': '-\t[ ] [DEF-9.6-tab] un tabulador',
    'con dos espacios después de la casilla': '- [ ]  [DEF-9.7-casilla] dos espacios después',
    'con un tabulador después de la casilla': '- [ ]\t[DEF-9.8-casilla-tab] un tabulador después',
  };
  for (const [nombre, renglon] of Object.entries(formas)) {
    escribir(`${base}${renglon}\n`);
    const m = mirar();
    assert.strictEqual(m.status, 1, `${nombre}: ${JSON.stringify(renglon)} tiene que frenar\n${m.stderr}`);
    assert.match(m.stderr, /está congelado \(T-596\): este commit abre la deuda/, nombre);
  }
  escribir(base.replace('- [x] [DEF-1.0-cerrada]', '- [ ] [DEF-1.0-cerrada]'));
  assert.strictEqual(mirar().status, 1, 'reabrir una cerrada es abrir un pendiente');
  // un código, un pendiente: un segundo renglón abierto con la clave de uno que ya estaba es un pendiente nuevo
  escribir(`${base}- [ ] [DEF-1.1-vieja] otra deuda con la clave de la vieja\n`);
  const repetida = mirar();
  assert.strictEqual(repetida.status, 1, `repetir la clave de uno abierto tiene que frenar\n${repetida.stderr}`);
  assert.match(repetida.stderr, /abre la deuda «DEF-1\.1-vieja»/);
  // mover de lugar el que estaba no es abrir otro
  escribir(base.replace('- [ ] [DEF-1.1-vieja] una deuda de antes\n  - [ ] un paso de la vieja\n', '') + '- [ ] [DEF-1.1-vieja] una deuda de antes\n');
  assert.strictEqual(mirar().status, 0, 'mover un pendiente que estaba no abre nada');
  // un paso de otro pendiente (dos espacios o más adelante) no es un pendiente: tampoco lo era para el control retirado
  escribir(base.replace('  - [ ] un paso de la vieja\n', '  - [ ] un paso de la vieja\n  - [ ] otro paso\n'));
  assert.strictEqual(mirar().status, 0, 'un paso nuevo de un pendiente que estaba no abre nada');
  // la marca no se saca: sin ella el archivo deja de mirarse, y el commit siguiente abriría lo que quisiera
  escribir(base.replace('<!-- congelado: T-596 -->\n', ''));
  const sinMarca = mirar();
  assert.strictEqual(sinMarca.status, 1, sinMarca.stderr);
  assert.match(sinMarca.stderr, /tasks\/todo\.md está congelado \(T-596\): este commit le saca la marca/);
  // borrar el archivo entero no abre nada
  git(r.dir, ['rm', '--quiet', '-f', TODO]);
  assert.strictEqual(mirar().status, 0, 'borrar el archivo congelado no abre un pendiente');
});
