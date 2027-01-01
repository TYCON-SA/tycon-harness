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

// git corre sin la configuración global ni la del sistema de quien prueba: un `core.hooksPath` global correría sus ganchos
// en cada commit de juguete, y un `insteadOf` haría que ningún `origin` cuente como del arnés. Un archivo vacío anda
// también en Windows, donde git no abre el nulo del sistema como configuración
const EMPTY_GIT_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'git-config-vacia-'));
process.on('exit', () => { try { fs.rmSync(EMPTY_GIT_CONFIG_DIR, { recursive: true, force: true }); } catch (_) { /* la limpia el sistema */ } });
fs.writeFileSync(path.join(EMPTY_GIT_CONFIG_DIR, 'gitconfig'), '');
Object.assign(process.env, { GIT_CONFIG_GLOBAL: path.join(EMPTY_GIT_CONFIG_DIR, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' });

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

// T5 LaSuspensionRigeSinRiesgo_PeroNoCubreLoSensibleDeProduccion
// 🔴 Falla con: que la regla del motivo pida una ruta de riesgo alto para mirar la suspensión, o que la suspensión
//    abra sin una persona una lista con un archivo sensible de producción.
test('T5 LaSuspensionRigeSinRiesgo_PeroNoCubreLoSensibleDeProduccion', () => {
  assert.deepStrictEqual(list.suspensionRigeEnLaLista([at('scripts/tests/adhoc-suspension-sensitive.test.js')]), { hasta: '2026-12-22' });
  assert.deepStrictEqual(list.suspensionRigeEnLaLista([at('scripts/lib/owner-window.js')]), { hasta: '2026-12-22' });
  assert.strictEqual(list.suspensionRigeEnLaLista([at(DE_PRODUCCION)]), null);
  assert.strictEqual(list.suspensionRigeEnLaLista([]), null);
});

/** Lo que ya cambió la rama no entra, ni se trae su `main` por la red: la medida es la de un pedido sobre una rama sin otros cambios. */
function sinLoDeLaRama(t) {
  const BASE = require.resolve(path.join(LIB, 'adhoc-base.js'));
  const previa = require.cache[BASE];
  const real = require(BASE);
  require.cache[BASE] = { id: BASE, filename: BASE, loaded: true, exports: { ...real, medirLoPropio: () => ({ porRepo: {}, fallas: [] }), rutasDe: () => ({}) } };
  t.after(() => { if (previa) require.cache[BASE] = previa; else delete require.cache[BASE]; });
}

// T6 ElMotivoDeVariosTemas_NoLoNiegaNingunaVia — T-1971, T-2115
// 🔴 Falla con: que el freno y owner-next (owner-window.js pasaDelCupoDelegado) vuelvan a mandarle al dueño un camino
//    corto por el motivo (varios temas o vago), por delegación o desde una pestaña sin permisos: el motivo lo juzga
//    quien firma, no una cuenta de palabras.
test('T6 ElMotivoDeVariosTemas_NoLoNiegaNingunaVia', (t) => {
  sinLoDeLaRama(t);
  const ow = require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'));
  const pedido = JSON.stringify({ reason: 'cierra T-1567; T-1568', datos: 'sin-cambio', allowedFiles: ['scripts/tests/adhoc-suspension-sensitive.test.js'] });
  const palabras = ['marker.js', 'adhoc', 'set', pedido];
  assert.strictEqual(ow.pasaDelCupoDelegado(palabras, 5, ROOT, { porDelegacion: true }), null);
  assert.strictEqual(ow.pasaDelCupoDelegado(palabras, 5, ROOT, { porDelegacion: false }), null);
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
  assert.match(def[0], /viaPedida === 'delegacion' && Boolean\(registro\) && registro\.via === 'delegacion' && LISTA\.listaDelArnes\(.*clave \}\)/);
});

// T7e CadaNegativa_MideElArnesConSuClave — decisión 98
// 🔴 Falla con: levantar el tamaño o sacar una entrada con la medida de otra negativa (la del riesgo alto no mira si la
//    lista toca producción o datos), o sin nombrar cuál: la coordinadora daría con 6 a 8 archivos lo de producción.
test('T7e CadaNegativa_MideElArnesConSuClave — decisión 98', () => {
  const textos = ['skills/tycon-pipeline/scripts/lib/marker-adhoc.js', 'scripts/lib/owner-window.js'].map((rel) => fs.readFileSync(at(rel), 'utf8'));
  const medidas = new Set();
  for (const texto of textos) {
    for (const r of texto.split(/\r?\n/).filter((l) => /negativaDelegada\('[\w-]+'.*delArnes: /.test(l))) {
      const clave = /negativaDelegada\('([\w-]+)'/.exec(r)[1];
      const medida = /delArnes: (.*)$/.exec(r)[1];
      // el tamaño, en el guion, se mide un renglón antes, porque también fija el cupo
      const nombrada = /delArnes\('([\w-]+)'/.exec(medida) || (/^mayorDelArnes \}/.test(medida) && /const mayorDelArnes = .*delArnes\('([\w-]+)'\);/.exec(texto));
      assert.ok(nombrada, `${clave}: no dice con qué clave mide el arnés: ${medida.slice(0, 80)}`);
      assert.strictEqual(nombrada[1], clave);
      medidas.add(clave);
    }
  }
  const levantadas = Object.entries(list.NEGATIVAS_DELEGADAS).filter(([, n]) => n.enElArnes === 'coordinadora').map(([k]) => k).sort();
  assert.deepStrictEqual([...medidas].sort(), levantadas, 'las que se levantan en el arnés, todas medidas');
  assert.match(textos[1], /L\.listaDelArnes\(.*\{ arnes, riesgo, clave \}\)/, 'el freno le pasa la clave');
});

// T7b LaListaUnica_DiceQueLevantaElArnes — decisión 98, T-2195
// 🔴 Falla con: que una lista de los repos del arnés levante otra negativa que el riesgo alto, la regla de fábrica, el
//    tamaño y sacar una entrada (el motivo, otro carril, pasar el tope sin el perfil, lo que no se midió, el aviso), que
//    deje de levantar esas cuatro, que el tamaño o sacar una entrada dejen de mirar producción y datos, o que algo que no
//    es exactamente `true` cuente como del arnés.
test('T7b LaListaUnica_DiceQueLevantaElArnes — decisión 98', () => {
  const delArnes = Object.entries(list.NEGATIVAS_DELEGADAS).filter(([, n]) => n.enElArnes === 'coordinadora').map(([k]) => k).sort();
  assert.deepStrictEqual(delArnes, ['ampliar-sacando', 'de-fabrica', 'riesgo-alto', 'tope-delegado']);
  assert.deepStrictEqual(Object.entries(list.NEGATIVAS_DELEGADAS).filter(([, n]) => n.salvoProduccion === true).map(([k]) => k).sort(), ['ampliar-sacando', 'tope-delegado']);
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
  // con la clave del tamaño o la de sacar una entrada, la misma lista no cuenta si toca producción o datos, en cualquiera
  // de sus repos; con la del riesgo alto, sí, como siempre
  const de = (clave, ...archivos) => list.listaDelArnes(archivos, { arnes, clave });
  const quienVe = require(path.join(LIB, 'source-signals.js')).DEL_ARNES.find((s) => s.id === 'regla-de-quien-ve').files;
  assert.ok(quienVe.length >= 2, 'la señal nombra sus archivos');
  const deUnaPersona = ['scripts/production/x.sh', 'scripts/hooks/prod-access-guard.js', 'scripts/ci/deploy-plugin.sh', 'db/001.sql', 'drizzle/meta/_journal.json',
    'src/auth/login.js', 'team-repos.json', ...quienVe].map((f) => en(publico, f));
  for (const clave of ['tope-delegado', 'ampliar-sacando']) {
    assert.strictEqual(de(clave, en(publico, 'a.js'), en(perfil, 'b.js')), true, clave);
    assert.strictEqual(de(clave, en(publico, 'a.js'), en(publico, 'scripts/lib/signatures.js'), en(publico, 'scripts/setup/x.js')), true, `${clave}: los controles y el instalador`);
    for (const f of deUnaPersona) {
      assert.strictEqual(de(clave, en(publico, 'a.js'), f), false, `${clave}: ${f}`);
      assert.strictEqual(de('riesgo-alto', en(publico, 'a.js'), f), true, `riesgo-alto: ${f}`);
    }
    // el de otro repo de la lista, aunque el primero sea de los controles
    assert.strictEqual(de(clave, en(publico, 'scripts/lib/signatures.js'), en(perfil, 'scripts/production/x.sh')), false, `${clave}: el segundo repo`);
    assert.strictEqual(de(clave, en(publico, 'a.js'), en(producto, 'b.js')), false, `${clave}: mezcla un producto`);
    assert.strictEqual(list.listaDelArnes([en(publico, 'a.js')], { arnes: path.join(padre, 'sin-team-repos'), clave }), false, `${clave}: no se sabe qué repo es`);
  }
  // un riesgo que no se puede medir no levanta el tamaño
  const medir = RP.riesgoDeArchivos;
  RP.riesgoDeArchivos = () => { throw new Error('sin medir'); };
  try { assert.strictEqual(de('tope-delegado', en(publico, 'a.js')), false, 'el riesgo no contesta'); } finally { RP.riesgoDeArchivos = medir; }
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

// ── los repos del arnés: escribir y guardar con la medida de abrir (decisión 98) ────────────────────────────────────

const TC = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
const OW = require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'));
const RP = require(path.join(LIB, 'risk-paths.js'));
const DE_LOS_CONTROLES = 'scripts/lib/pending/pending.js';

/**
 * Un carril de `via` sobre un repo de juguete cuyo `origin` es de `de` («arnes» o «producto»), con su team-repos.json.
 * `mezcla` suma a la lista un archivo de otro repo, de un producto. `noAbre` (el motivo, o null), `escribe` y `guarda`
 * corren el control de verdad de cada paso sobre `rel`.
 */
function carrilEn(t, { de = 'arnes', via = 'delegacion', rel, mezcla = false, extra = {} }) {
  const { repo, state, carril } = escenario([rel]);
  const padre = path.dirname(repo);
  git(repo, 'remote', 'add', 'origin', `https://github.com/acme/${de === 'arnes' ? 'tycon-harness' : 'juguete-producto'}.git`);
  if (mezcla) {
    const otro = path.join(padre, 'juguete-producto');
    execFileSync('git', ['init', '-q', '-b', 'main', otro], { windowsHide: true });
    git(otro, 'remote', 'add', 'origin', 'https://github.com/acme/juguete-producto.git');
    carril.allowedFiles.push(path.join(otro, 'b.js'));
  }
  Object.assign(carril, { via }, extra);
  fs.writeFileSync(path.join(state, 'adhoc', 'del.json'), JSON.stringify(carril));
  const ref = (r) => ({ platform: 'github', org: 'acme', repo: r });
  const arnes = path.join(padre, 'arbol');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'team-repos.json'), JSON.stringify({ version: 1, public: ref('tycon-harness'), profile: ref('juguete-perfil'),
    operations: ref('juguete-operaciones'), maintainers: ref('juguete-mantenedores') }));
  const raizReal = TC.RAIZ_ARNES;
  TC.RAIZ_ARNES = arnes;
  sinLoDeLaRama(t);
  t.after(() => { TC.RAIZ_ARNES = raizReal; });
  const home = path.dirname(path.dirname(state));
  const pedido = ['marker.js', 'adhoc', 'set', JSON.stringify({ reason: 'arreglo de prueba', datos: 'sin-cambio', allowedFiles: [rel] })];
  const escritura = (f = rel) => io.evaluate({ filePath: path.join(repo, f), sessionId: 'del', cwd: repo, via: 'Edit', stateDir: state, installedRoots: [] }).verdict;
  const guardado = (f = rel) => saveBrake.frenoDeLaLista(carril, 'del', home, { registrar: false,
    medida: { fallas: [], porRepo: { [repo]: { cambios: [{ ruta: f }], sinSeguir: [], anotados: [] } } } });
  return {
    repo, arnes, escritura, guardado,
    noAbre: () => OW.pasaDelCupoDelegado(pedido, 5, repo, { porDelegacion: true, soloRiesgoBajo: true, arnes }),
    escribe: () => escritura().action !== 'block',
    guarda: () => guardado() === null,
  };
}

// T11 CarrilDelegadoDelArnes_LoQueAbreLoEscribeYLoGuarda — decisión 98
// 🔴 Falla con: un camino corto que la coordinadora abre por delegación en un repo del arnés y que después no escribe o no
//    guarda lo sensible de su lista, porque esos dos frenos miran sólo la suspensión: lo que ella no cubre, o cualquier
//    cosa sensible cuando venció.
for (const [caso, preparar] of [['con la suspensión', suspender], ['con la suspensión vencida', levantar]]) {
  // el último es de riesgo alto y no sensible: lo frena la otra mitad del freno de escribir
  for (const rel of [DE_PRODUCCION, DE_LOS_CONTROLES, 'scripts/lib/signatures.js', 'scripts/x.sql']) {
    test(`T11 CarrilDelegadoDelArnes_LoQueAbreLoEscribeYLoGuarda — ${caso}, ${rel}`, (t) => {
      const c = carrilEn(t, { rel });
      t.after(suspender);
      preparar();
      assert.strictEqual(c.noAbre(), null);
      assert.deepStrictEqual({ escribe: c.escribe(), guarda: c.guarda() }, { escribe: true, guarda: true });
    });
  }
}

// T12 LoQueSigueConUnaPersona — decisión 98
// 🔴 Falla con: levantar los dos frenos para otra vía que la delegación, un producto, una lista que mezcla repos, el
//    arreglo de un rojo de CI (va sin revisores), un team-repos.json que no se lee o un riesgo que no se pudo medir.
const conElRiesgo = (medir) => (t) => { const r = RP.riesgoDeRuta; RP.riesgoDeRuta = medir; t.after(() => { RP.riesgoDeRuta = r; }); };
for (const [caso, opciones, romper] of [
  ['un producto', { de: 'producto' }],
  ['una lista que mezcla un producto', { mezcla: true }],
  ['«hecho y avisado»', { via: 'avisado' }],
  ['el arreglo de un rojo de CI', { extra: { ciRojo: { pedido: 1, control: 'x' } } }],
  ['un team-repos.json ilegible', {}, (t, c) => fs.writeFileSync(path.join(c.arnes, 'team-repos.json'), '{')],
  ['un riesgo que no contesta', {}, conElRiesgo(() => { throw new Error('sin medir'); })],
  ['un riesgo sin medir', {}, conElRiesgo(() => ({ value: true, rule: 'no-pude-saber', reason: 'x' }))],
]) {
  // una prueba por ruta: lo que cada una reemplaza se devuelve antes de la siguiente
  for (const rel of [DE_PRODUCCION, DE_LOS_CONTROLES]) {
    test(`T12 LoQueSigueConUnaPersona — ${caso}, ${rel}`, (t) => {
      t.after(suspender);
      levantar();
      const c = carrilEn(t, { rel, ...opciones });
      if (romper) romper(t, c);
      assert.deepStrictEqual({ escribe: c.escribe(), guarda: c.guarda() }, { escribe: false, guarda: false });
    });
  }
}

// T13 LoSensibleFueraDeLaLista_SigueFrenado — decisión 98
// 🔴 Falla con: que el carril delegado del arnés escriba o guarde algo sensible que su lista no nombra. Es el freno de lo
//    sensible el que lo para, y no sólo el de la lista, que una ejecución abierta apaga.
test('T13 LoSensibleFueraDeLaLista_SigueFrenado', (t) => {
  const c = carrilEn(t, { rel: DE_LOS_CONTROLES });
  t.after(suspender);
  levantar();
  assert.strictEqual(c.escritura(DE_PRODUCCION).kind, 'adhoc-sensitive');
  assert.match(c.guardado(DE_PRODUCCION).texto, /algo sensible del arnés/);
});

// T14 UnaEntradaVueltaEnlace_NoAbreSuDestinoSensible — decisión 98
// 🔴 Falla con: que una entrada común de la lista, vuelta un enlace a algo sensible después de abrir, deje escribirlo o
//    guardarlo, por el enlace o por su destino: al abrir se midió la entrada, no ese destino.
test('T14 UnaEntradaVueltaEnlace_NoAbreSuDestinoSensible', { skip: process.platform === 'win32' && 'crear un enlace pide permisos en Windows' }, (t) => {
  const c = carrilEn(t, { rel: 'scripts/tools/comun.js' });
  t.after(suspender);
  levantar();
  const destino = path.join(c.repo, DE_PRODUCCION);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, '// x\n');
  fs.mkdirSync(path.join(c.repo, 'scripts', 'tools'), { recursive: true });
  fs.symlinkSync(destino, path.join(c.repo, 'scripts', 'tools', 'comun.js'));
  assert.strictEqual(c.escritura().kind, 'adhoc-sensitive', 'por el enlace');
  assert.strictEqual(c.escritura(DE_PRODUCCION).kind, 'adhoc-sensitive', 'por su destino');
  assert.match(c.guardado(DE_PRODUCCION).texto, /algo sensible del arnés/);
});

// T15 UnEnlaceSinNombrar_NoEscribeLoSensibleDeLaLista — decisión 98
// 🔴 Falla con: que un enlace que la lista no nombra escriba el archivo sensible de la lista al que apunta: lo frena lo
//    sensible, y no sólo el freno de la lista, que una ejecución abierta apaga.
test('T15 UnEnlaceSinNombrar_NoEscribeLoSensibleDeLaLista', { skip: process.platform === 'win32' && 'crear un enlace pide permisos en Windows' }, (t) => {
  const c = carrilEn(t, { rel: DE_LOS_CONTROLES });
  t.after(suspender);
  levantar();
  const destino = path.join(c.repo, DE_LOS_CONTROLES);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, '// x\n');
  fs.symlinkSync(destino, path.join(c.repo, 'otro.js'));
  assert.strictEqual(c.escribe(), true, 'por su nombre');
  assert.strictEqual(c.escritura('otro.js').kind, 'adhoc-sensitive', 'por el enlace');
});

test.after(() => { S.delPerfil = SIN_SUSPENSION.delPerfil; S.rigeEn = SIN_SUSPENSION.rigeEn; });
