'use strict';
/**
 * adhoc-suspension-sensitive.test.js — con el modo suspendido, lo sensible de los controles lo abre, lo escribe y lo
 * guarda el carril que abrió la coordinadora por delegación, con una sola regla (adhoc-list.js
 * `sensibleFueraDeLaSuspension`), como el ok de guardar de una historia: suspendido, `save:sensible` lo firma ella
 * (delegated-signing.js). Lo sensible de otra regla (producción) sigue con una persona (T-1609).
 *
 * El caso: el 18/12 cuatro caminos cortos de los controles (la puerta de los pendientes, el pase adversarial, el
 * cuidador de pedidos) le llegaron al dueño como cuadro con la suspensión vigente. Sus listas nombraban un archivo
 * sensible, y abrir el carril los mandaba al dueño porque el freno de edición del carril delegado no lo dejaba escribir
 * (T-1414); el de guardar tampoco. Los tres usaban su propia copia de la excepción, sólo para el instalador.
 *
 * Todo en proceso: la suspensión del perfil se reemplaza por una vigente en todos lados (las reglas que cubre son las
 * reales); las rutas son las de este repo o las de un repo de juguete con el mismo nombre.
 */
require('./lib/without-team-profile.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const S = require(path.join(ROOT, 'scripts', 'lib', 'suspension.js'));
const SIN_SUSPENSION = { delPerfil: S.delPerfil, rigeEn: S.rigeEn };
const suspender = () => { S.delPerfil = () => ({ activa: true, hasta: '2026-12-22' }); S.rigeEn = () => true; };
const levantar = () => { S.delPerfil = () => ({ activa: false }); S.rigeEn = () => false; };
suspender();
const list = require(path.join(LIB, 'adhoc-list.js'));
const io = require(path.join(LIB, 'story-gate-io.js'));
const saveBrake = require(path.join(LIB, 'save-brake.js'));
const RISK = { regla: 'controles' };
const at = (rel) => path.join(ROOT, rel);

// las listas de los cuatro caminos cortos del 18/12 que le llegaron al dueño, en las rutas de este repo
const DEL_18_12 = [
  ['docs/pendientes-la-puerta.md', 'scripts/lib/pending/pending.js', 'scripts/lib/pending/site-connector.js', 'scripts/tools/pending.js'],
  ['skills/tycon-pipeline/scripts/hunter-lab.js', 'skills/tycon-pipeline/scripts/lib/adversarial-verdict.js', 'skills/tycon-pipeline/scripts/lib/marker-adversarial.js'],
  ['guides/coordination.md', 'guides/coordination.en.md', 'scripts/lib/pending/close-from-merge.js', 'scripts/tools/pr-keeper.js'],
];
// sensible y de producción: con la suspensión, sigue con revisores, pase y una persona (T-1281)
const DE_PRODUCCION = 'scripts/production/guard-libs-check.js';

// T1 ListaConLoSensibleDeLosControles_LaSuspensionLaCubre
// 🔴 Falla con: mandarle al dueño el camino corto de los controles que nombra un archivo sensible, con la suspensión
//    vigente (los cuatro cuadros del 18/12).
test('T1 ListaConLoSensibleDeLosControles_LaSuspensionLaCubre', () => {
  for (const files of DEL_18_12) {
    assert.ok(files.some((f) => require(path.join(LIB, 'save-ok.js')).esSensible(f)), `${files.join(', ')}: el caso nombra algo sensible`);
    assert.deepStrictEqual(list.suspensionCubreLaLista(files.map(at), RISK), { hasta: '2026-12-22' }, files.join(', '));
  }
});

// T2 LoSensibleDeProduccion_SigueConUnaPersona
// 🔴 Falla con: abrir por delegación, con la suspensión, un carril que nombra el freno de producción.
test('T2 LoSensibleDeProduccion_SigueConUnaPersona', () => {
  assert.strictEqual(list.sensibleFueraDeLaSuspension(DE_PRODUCCION, ROOT), true);
  assert.strictEqual(list.suspensionCubreLaLista([at('scripts/tools/pending.js'), at(DE_PRODUCCION)], RISK), null);
  // los guiones que despliegan o deciden la vuelta atrás son de producción aunque vivan entre los controles
  for (const rel of ['scripts/ci/deploy-plugin.sh', 'scripts/ci/rollback-guard.sh']) {
    assert.strictEqual(list.sensibleFueraDeLaSuspension(rel, ROOT), true, rel);
    assert.strictEqual(list.suspensionCubreLaLista([at(rel)], RISK), null, rel);
  }
  // lo que no es sensible no queda afuera, y lo sensible de los controles tampoco
  assert.strictEqual(list.sensibleFueraDeLaSuspension('docs/pendientes-la-puerta.md', ROOT), false);
  assert.strictEqual(list.sensibleFueraDeLaSuspension('scripts/lib/pending/pending.js', ROOT), false);
});

// T3 LoSensibleDelInstalador_LaSuspensionLoSigueCubriendo
// 🔴 Falla con: mandar al dueño lo sensible del instalador, que con la suspensión el carril delegado escribe y guarda.
test('T3 LoSensibleDelInstalador_LaSuspensionLoSigueCubriendo', () => {
  for (const rel of ['scripts/setup/hooks-list.json', 'scripts/setup/harness/managed.js']) {
    assert.strictEqual(list.sensibleFueraDeLaSuspension(rel, ROOT), false, rel);
    assert.deepStrictEqual(list.suspensionCubreLaLista([at(rel)], { regla: 'porton-instalador-migracion' }), { hasta: '2026-12-22' }, rel);
  }
});

const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));

/** Un repo de juguete con el nombre del arnés y un carril delegado de la sesión `sid` en una casa de prueba. */
function escenario(lista) {
  const raiz = tmp('susp-sens-');
  const repo = path.join(raiz, 'tycon-harness');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
  git(repo, 'add', '.');
  execFileSync('git', ['-C', repo, '-c', 'maintenance.auto=false', '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'base'], {
    stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_DATE: '2026-12-18T09:00:00Z', GIT_COMMITTER_DATE: '2026-12-18T09:00:00Z' },
  });
  const state = path.join(tmp('susp-sens-home-'), '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  // stable-data: el carril vence a las horas de firmado, y el freno lo mide contra el reloj de verdad
  const ts = new Date().toISOString();
  const carril = { reason: 'arreglo de prueba de la puerta de los pendientes', maxFiles: 5, files: [], declaredAt: ts, lastTouch: ts, firmadaEn: ts,
    via: 'delegacion', allowedFiles: lista.map((rel) => path.join(repo, rel)) };
  fs.writeFileSync(path.join(state, 'adhoc', 'del.json'), JSON.stringify(carril));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: 'del' })}\n`);
  return { repo, state, carril };
}

// T4 FrenoDeEdicion_ConLaSuspension_EscribeLoSensibleDeLosControles
// 🔴 Falla con: un carril abierto por delegación con la suspensión que después no deja escribir lo sensible de su lista.
test('T4 FrenoDeEdicion_ConLaSuspension_EscribeLoSensibleDeLosControles', () => {
  const { repo, state } = escenario(['scripts/lib/pending/pending.js', DE_PRODUCCION]);
  const ev = (rel) => io.evaluate({ filePath: path.join(repo, rel), sessionId: 'del', cwd: repo, via: 'Edit', stateDir: state, installedRoots: [] }).verdict;
  try {
    suspender();
    const v = ev('scripts/lib/pending/pending.js');
    assert.notStrictEqual(v.action, 'block', JSON.stringify(v));
    assert.strictEqual(ev(DE_PRODUCCION).action, 'block', 'producción sigue frenada con la suspensión');
    levantar();
    assert.strictEqual(ev('scripts/lib/pending/pending.js').action, 'block', 'sin la suspensión, lo sensible frena');
  } finally { suspender(); }
});

// T5 FrenoDeGuardar_ConLaSuspension_GuardaLoSensibleDeLosControles
// 🔴 Falla con: un carril abierto por delegación con la suspensión que después no deja guardar lo sensible de su lista.
test('T5 FrenoDeGuardar_ConLaSuspension_GuardaLoSensibleDeLosControles', () => {
  const lista = ['scripts/lib/pending/pending.js', 'scripts/tools/pending.js'];
  const { repo, state, carril } = escenario(lista);
  const medida = (rels) => ({ fallas: [], porRepo: { [repo]: { cambios: rels.map((ruta) => ({ ruta })), sinSeguir: [], anotados: [] } } });
  const home = path.dirname(path.dirname(state));
  const guardar = (rels) => saveBrake.frenoDeLaLista(carril, 'del', home, { registrar: false, medida: medida(rels) });
  try {
    suspender();
    assert.strictEqual(guardar(lista), null);
    const prod = guardar([...lista, DE_PRODUCCION]);
    assert.ok(prod && /algo sensible del arnés/.test(prod.texto) && prod.texto.includes(DE_PRODUCCION), JSON.stringify(prod));
    assert.ok(!prod.texto.includes('scripts/lib/pending/pending.js'), 'nombra sólo lo que sigue con una persona');
    levantar();
    const sin = guardar(lista);
    assert.ok(sin && /algo sensible del arnés/.test(sin.texto), JSON.stringify(sin));
    // el carril de «hecho y avisado» no lo abrió la coordinadora: con la suspensión, lo sensible tampoco lo guarda, como
    // el freno de edición tampoco lo deja escribir
    suspender();
    const avisado = saveBrake.frenoDeLaLista({ ...carril, via: 'avisado' }, 'del', home, { registrar: false, medida: medida(lista) });
    assert.ok(avisado && /algo sensible del arnés/.test(avisado.texto), JSON.stringify(avisado));
  } finally { suspender(); }
});

test.after(() => { S.delPerfil = SIN_SUSPENSION.delPerfil; S.rigeEn = SIN_SUSPENSION.rigeEn; });
