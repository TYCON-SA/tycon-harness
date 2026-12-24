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
 * Con la suspensión, el motivo de varios temas o vago tampoco manda al dueño un camino corto delegado: lo firma la
 * coordinadora (T-1567). Sin la delegación sigue pidiendo un solo tema.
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
// el texto del freno nombra cada archivo con su ruta entera: en Windows, con `\`; se compara en la forma con `/`
const { slashText } = require('./lib/path-forms.js');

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

// T4 MotivoDeVariosTemas_ConLaSuspension_NoVaAUnaPersona
// 🔴 Falla con: mandarle al dueño, como cuadro, un camino corto delegado cuyo motivo nombra varias fichas o lleva «;»,
//    con el modo suspendido vigente en el repo (T-1567).
test('T4 MotivoDeVariosTemas_ConLaSuspension_NoVaAUnaPersona', () => {
  for (const reason of ['arreglo de T-1567; T-1568', 'a, b y c', 'arreglos varios']) {
    const texto = list.sinUnaPersona({ reason });
    assert.match(String(texto), /lo abre una persona/, reason);
    assert.strictEqual(list.negativaDelegada('motivo', texto), texto, `${reason}: sin la suspensión, una persona`);
    assert.strictEqual(list.negativaDelegada('motivo', texto, { suspendida: { hasta: '2026-12-22' } }), null, reason);
  }
});

// T5 LaSuspensionRigeSinRiesgo_PeroNoCubreLoSensibleDeProduccion
// 🔴 Falla con: que la regla del motivo pida una ruta de riesgo alto para mirar la suspensión, o que la suspensión
//    abra sin una persona una lista con un archivo sensible de producción.
test('T5 LaSuspensionRigeSinRiesgo_PeroNoCubreLoSensibleDeProduccion', () => {
  assert.deepStrictEqual(list.suspensionRigeEnLaLista([at('scripts/tests/adhoc-suspension-sensitive.test.js')]), { hasta: '2026-12-22' });
  assert.deepStrictEqual(list.suspensionRigeEnLaLista([at('scripts/lib/owner-window.js')]), { hasta: '2026-12-22' });
  assert.strictEqual(list.suspensionRigeEnLaLista([at(DE_PRODUCCION)]), null);
  assert.strictEqual(list.suspensionRigeEnLaLista([]), null);
});

// T6 ElFrenoDelegaElMotivoDeVariosTemas_SoloPorDelegacion
// 🔴 Falla con: que el freno y owner-next (owner-window.js pasaDelCupoDelegado) sigan mandando al dueño lo que el
//    guion ya abre por delegación, o que lo de una pestaña sin permisos («hecho y avisado») deje de pedir un solo tema.
test('T6 ElFrenoDelegaElMotivoDeVariosTemas_SoloPorDelegacion', (t) => {
  // lo que ya cambió la rama de esta copia no entra: la medida es la de un pedido sobre una rama sin otros cambios
  const BASE = require.resolve(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'adhoc-base.js'));
  const previa = require.cache[BASE];
  const real = require(BASE);
  require.cache[BASE] = { id: BASE, filename: BASE, loaded: true, exports: { ...real, medirLoPropio: () => ({ porRepo: {}, fallas: [] }), rutasDe: () => ({}) } };
  t.after(() => { if (previa) require.cache[BASE] = previa; else delete require.cache[BASE]; });
  const ow = require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'));
  const pedido = JSON.stringify({ reason: 'cierra T-1567; T-1568', datos: 'sin-cambio', allowedFiles: ['scripts/tests/adhoc-suspension-sensitive.test.js'] });
  const palabras = ['marker.js', 'adhoc', 'set', pedido];
  assert.strictEqual(ow.pasaDelCupoDelegado(palabras, 5, ROOT, { porDelegacion: true }), null);
  assert.match(String(ow.pasaDelCupoDelegado(palabras, 5, ROOT, { porDelegacion: false })), /varios temas/);
});

// T7 LaListaUnica_DiceQueLevantaLaSuspensionYQueSigueDelDueno
// 🔴 Falla con: que la suspensión levante una negativa que es del dueño (pasar el tope, el tope delegado, lo que no se
//    midió, el aviso), que deje de levantar una de la coordinadora, o que una clave sin declarar se levante.
test('T7 LaListaUnica_DiceQueLevantaLaSuspensionYQueSigueDelDueno', () => {
  const susp = { suspendida: { hasta: '2026-12-22' } };
  const delDueno = Object.entries(list.NEGATIVAS_DELEGADAS).filter(([, n]) => n.conLaSuspension === 'persona').map(([k]) => k).sort();
  assert.deepStrictEqual(delDueno, ['no-pude-saber', 'sin-aviso', 'sobre-cupo', 'tope-delegado']);
  for (const [clave, n] of Object.entries(list.NEGATIVAS_DELEGADAS)) {
    assert.ok(['coordinadora', 'persona'].includes(n.conLaSuspension), clave);
    assert.ok(String(n.porque || '').length > 10, `${clave}: dice por qué`);
    assert.strictEqual(list.negativaDelegada(clave, 'x'), 'x', `${clave}: sin la suspensión, la negativa sigue`);
    assert.strictEqual(list.negativaDelegada(clave, 'x', susp), n.conLaSuspension === 'persona' ? 'x' : null, clave);
    assert.strictEqual(list.negativaDelegada(clave, null, susp), null, `${clave}: sin negativa, nada`);
  }
  assert.strictEqual(list.negativaDelegada('clave-sin-declarar', 'x', susp), 'x', 'en duda, una persona');
});

// T7d — 🔴 mutación: el guion que levanta el riesgo alto del arnés para toda vía sin persona. `consumirPedido` le pasa
// «delegacion» también a «hecho y avisado» y al trámite: sólo el registro de la delegación lo levanta, como en el freno.
test('T7d ElGuion_LevantaElArnesSoloConElRegistroDeLaDelegacion — decisión 98', () => {
  const guion = require('fs').readFileSync(at('skills/tycon-pipeline/scripts/lib/marker-adhoc.js'), 'utf8');
  const def = guion.split('\n').filter((r) => /^\s*const delArnes = /.test(r));
  assert.strictEqual(def.length, 1, 'una sola medida del arnés en el guion');
  assert.match(def[0], /viaPedida === 'delegacion' && Boolean\(registro\) && registro\.via === 'delegacion' && LISTA\.listaDelArnes\(/);
});

// T7b LaListaUnica_DiceQueLevantaElArnes — decisión 98, T-2195
// 🔴 Falla con: que una lista de los repos del arnés levante otra negativa que el riesgo alto y la regla de fábrica (el
//    motivo, otro carril, el tope delegado, pasar el tope sin el perfil, lo que no se midió, el aviso), que deje de
//    levantar esas dos, o que algo que no es exactamente `true` cuente como del arnés.
test('T7b LaListaUnica_DiceQueLevantaElArnes — decisión 98', () => {
  const delArnes = Object.entries(list.NEGATIVAS_DELEGADAS).filter(([, n]) => n.enElArnes === 'coordinadora').map(([k]) => k).sort();
  assert.deepStrictEqual(delArnes, ['de-fabrica', 'riesgo-alto']);
  for (const [clave, n] of Object.entries(list.NEGATIVAS_DELEGADAS)) {
    assert.ok(['coordinadora', 'persona'].includes(n.enElArnes), `${clave}: declara qué pasa en el arnés`);
    assert.strictEqual(list.negativaDelegada(clave, 'x', { delArnes: true }), n.enElArnes === 'persona' ? 'x' : null, clave);
    for (const casi of [false, 'true', 1, {}, null]) assert.strictEqual(list.negativaDelegada(clave, 'x', { delArnes: casi }), 'x', `${clave}: ${JSON.stringify(casi)}`);
  }
  assert.strictEqual(list.negativaDelegada('clave-sin-declarar', 'x', { delArnes: true }), 'x', 'en duda, una persona');
});

// T7c ListaDelArnes_SoloConTodosLosReposDelArnes — decisión 98, T-2195
// 🔴 Falla con: contar como del arnés una lista con un producto, un repo con el origin en una copia local, un
//    team-repos.json que no se lee, un archivo sin repo, o un riesgo que no se pudo medir.
test('T7c ListaDelArnes_SoloConTodosLosReposDelArnes — decisión 98', (t) => {
  const padre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lista-arnes-')));
  t.after(() => fs.rmSync(padre, { recursive: true, force: true }));
  const repo = (nombre, origin) => {
    const d = path.join(padre, nombre);
    execFileSync('git', ['init', '-q', d], { windowsHide: true });
    execFileSync('git', ['-C', d, 'remote', 'add', 'origin', origin], { windowsHide: true });
    return d;
  };
  const ref = (r) => ({ platform: 'github', org: 'acme', repo: r });
  const arnes = path.join(padre, 'arbol');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'team-repos.json'), JSON.stringify({ version: 1, public: ref('tycon-harness'), profile: ref('harness-team-profile'),
    operations: ref('harness-team-operations'), maintainers: ref('harness-maintainers') }));
  const publico = repo('tycon-harness', 'https://github.com/acme/tycon-harness.git');
  const perfil = repo('harness-team-profile', 'https://github.com/acme/harness-team-profile.git');
  const producto = repo('juguete-producto', 'https://github.com/acme/juguete-producto.git');
  const local = repo('copia-local', publico);
  const en = (d, f) => path.join(d, f);
  assert.strictEqual(list.listaDelArnes([en(publico, 'scripts/production/x.sh')], { arnes }), true);
  assert.strictEqual(list.listaDelArnes([en(publico, 'a.js'), en(perfil, 'team-profile.json')], { arnes }), true);
  assert.strictEqual(list.listaDelArnes([en(publico, 'a.js'), en(producto, 'b.js')], { arnes }), false, 'mezcla un producto');
  assert.strictEqual(list.listaDelArnes([en(producto, 'b.js')], { arnes }), false, 'un producto');
  assert.strictEqual(list.listaDelArnes([en(local, 'a.js')], { arnes }), false, 'el origin en una copia local');
  assert.strictEqual(list.listaDelArnes([en(publico, 'a.js'), path.join(padre, 'suelto.js')], { arnes }), false, 'un archivo sin repo');
  assert.strictEqual(list.listaDelArnes([en(publico, 'a.js')], { arnes: path.join(padre, 'sin-team-repos') }), false, 'sin team-repos.json');
  assert.strictEqual(list.listaDelArnes([en(publico, 'a.js')], { arnes, riesgo: { regla: 'no-pude-saber' } }), false, 'un riesgo sin medir');
  assert.strictEqual(list.listaDelArnes([], { arnes }), false);
  assert.strictEqual(list.listaDelArnes(null, { arnes }), false);
});

// T8 TodaNegativaDelCaminoDelegado_PasaPorLaListaUnica
// 🔴 Falla con: sumar al freno (owner-window.js pasaDelCupoDelegado) o al guion (marker-adhoc.js, el control antes de
//    firmar por delegación) una negativa que decide sola, sin mirar la suspensión ni declarar que es del dueño; o usar
//    una clave que la lista no declara. Es lo que pasó con el motivo de varios temas (T-1567).
test('T8 TodaNegativaDelCaminoDelegado_PasaPorLaListaUnica', () => {
  const fs = require('fs');
  const leer = (rel) => fs.readFileSync(at(rel), 'utf8');
  const cuerpo = (texto, inicio, fin) => {
    const i = texto.indexOf(inicio);
    assert.ok(i >= 0, `no encontré ${inicio}`);
    const j = texto.indexOf(fin, i);
    assert.ok(j > i, `no encontré el final de ${inicio}`);
    return texto.slice(i, j);
  };
  const freno = cuerpo(leer('scripts/lib/owner-window.js'), 'function pasaDelCupoDelegado(', '\n}\n');
  const guion = cuerpo(leer('skills/tycon-pipeline/scripts/lib/marker-adhoc.js'), 'const antes = (viaPedida, registro) => {', '\n    };\n');
  const usadas = new Set();
  for (const [nombre, texto, permitidas] of [
    ['el freno', freno, [/falta la lista de archivos/]],
    ['el guion', guion, [/^return null;?$/]],
  ]) {
    const deLaLista = new Set([...texto.matchAll(/const (\w+) = (?:L|LISTA)\.negativaDelegada\(/g)].map((m) => m[1]));
    for (const m of texto.matchAll(/negativaDelegada\('([\w-]+)'/g)) usadas.add(m[1]);
    const renglones = texto.split('\n').map((r) => r.trim()).filter((r) => r && !r.startsWith('//'));
    for (const r of renglones) {
      for (const m of r.matchAll(/return ([^;]*);?/g)) {
        const dicho = m[1].trim();
        if (dicho === 'null' || /negativaDelegada\(|sinMedir\(/.test(dicho)) continue;
        if (deLaLista.has(dicho)) continue;
        const motivos = [...dicho.matchAll(/motivo: (\w+) \}/g)].map((x) => x[1]);
        if (motivos.length && motivos.every((x) => deLaLista.has(x))) continue;
        if (permitidas.some((re) => re.test(dicho) || re.test(`return ${dicho};`))) continue;
        assert.fail(`${nombre}: «return ${dicho.slice(0, 120)}» decide sin la lista única (adhoc-list.js negativaDelegada)`);
      }
    }
  }
  const declaradas = Object.keys(list.NEGATIVAS_DELEGADAS).sort();
  assert.deepStrictEqual([...usadas].filter((k) => !declaradas.includes(k)), [], 'claves usadas sin declarar');
  assert.deepStrictEqual(declaradas.filter((k) => !usadas.has(k)), [], 'claves declaradas que nadie usa');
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

// T9 FrenoDeEdicion_ConLaSuspension_EscribeLoSensibleDeLosControles
// 🔴 Falla con: un carril abierto por delegación con la suspensión que después no deja escribir lo sensible de su lista.
test('T9 FrenoDeEdicion_ConLaSuspension_EscribeLoSensibleDeLosControles', () => {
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

// T10 FrenoDeGuardar_ConLaSuspension_GuardaLoSensibleDeLosControles
// 🔴 Falla con: un carril abierto por delegación con la suspensión que después no deja guardar lo sensible de su lista.
test('T10 FrenoDeGuardar_ConLaSuspension_GuardaLoSensibleDeLosControles', () => {
  const lista = ['scripts/lib/pending/pending.js', 'scripts/tools/pending.js'];
  const { repo, state, carril } = escenario(lista);
  const medida = (rels) => ({ fallas: [], porRepo: { [repo]: { cambios: rels.map((ruta) => ({ ruta })), sinSeguir: [], anotados: [] } } });
  const home = path.dirname(path.dirname(state));
  const guardar = (rels) => saveBrake.frenoDeLaLista(carril, 'del', home, { registrar: false, medida: medida(rels) });
  try {
    suspender();
    assert.strictEqual(guardar(lista), null);
    const prod = guardar([...lista, DE_PRODUCCION]);
    assert.ok(prod && /algo sensible del arnés/.test(prod.texto) && slashText(prod.texto).includes(DE_PRODUCCION), JSON.stringify(prod));
    assert.ok(!slashText(prod.texto).includes('scripts/lib/pending/pending.js'), 'nombra sólo lo que sigue con una persona');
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
