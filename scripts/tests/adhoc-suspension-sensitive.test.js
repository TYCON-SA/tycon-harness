'use strict';
/**
 * adhoc-suspension-sensitive.test.js — con el modo suspendido, un camino corto cuya lista nombra un archivo sensible
 * (firmas y frenos) no lo abre la coordinadora por delegación: va al dueño con su texto (T-1414).
 *
 * El caso: la suspensión cubría el riesgo alto de los controles y el carril de un freno se abría por delegación; después
 * el freno de edición del carril delegado negaba escribir ese archivo («lo firma una persona»), y la firma del dueño
 * nunca llegaba a su lista. La suspensión sigue cubriendo los controles que no son sensibles.
 *
 * Con la suspensión, el motivo de varios temas o vago tampoco manda al dueño un camino corto delegado: lo firma la
 * coordinadora (T-1567). Sin la delegación sigue pidiendo un solo tema.
 *
 * Todo en proceso: la suspensión del perfil se reemplaza por una vigente en todos lados; las rutas son las de este repo.
 */
require('./lib/without-team-profile.js');
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SUSPENSION = require.resolve(path.join(ROOT, 'scripts', 'lib', 'suspension.js'));
require.cache[SUSPENSION] = {
  id: SUSPENSION, filename: SUSPENSION, loaded: true,
  exports: { cubreElRiesgo: () => true, delPerfil: () => ({ activa: true, hasta: '2026-12-22' }), rigeEn: () => true },
};
const list = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'adhoc-list.js'));
const RISK = { regla: 'controles' };
const at = (rel) => path.join(ROOT, rel);

// T1 ListaConUnArchivoSensible_LaSuspensionNoLaCubre
// 🔴 Falla con: abrir por delegación el carril de un freno que el freno de edición del carril delegado no deja escribir.
test('T1 ListaConUnArchivoSensible_LaSuspensionNoLaCubre', () => {
  for (const files of [
    ['skills/tycon-pipeline/scripts/lib/marker-command.js', 'scripts/tests/owner-window-text-args.test.js'],
    ['scripts/lib/owner-window.js'],
    ['skills/tycon-pipeline/scripts/lib/story-gate.js', 'skills/tycon-pipeline/scripts/lib/adhoc-list.js'],
  ]) assert.strictEqual(list.suspensionCubreLaLista(files.map(at), RISK), null, files.join(', '));
});

// T2 ListaSinSensibles_LaSuspensionLaSigueCubriendo
// 🔴 Falla con: sacar de la suspensión también los controles que el carril delegado sí puede escribir.
test('T2 ListaSinSensibles_LaSuspensionLaSigueCubriendo', () => {
  const files = ['skills/tycon-pipeline/scripts/lib/adhoc-list.js', 'scripts/tests/adhoc-suspension-sensitive.test.js'];
  assert.deepStrictEqual(list.suspensionCubreLaLista(files.map(at), RISK), { hasta: '2026-12-22' });
});

// T3 LoSensibleDelInstalador_LaSuspensionLoSigueCubriendo
// 🔴 Falla con: mandar al dueño lo sensible del instalador, que con la suspensión los frenos del carril delegado dejan
//    escribir y guardar (story-gate-io.js `sinElInstalador`).
test('T3 LoSensibleDelInstalador_LaSuspensionLoSigueCubriendo', () => {
  for (const rel of ['scripts/setup/hooks-list.json', 'scripts/setup/harness/managed.js', 'scripts/ci/tycon-ci-gate.js']) {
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

// T5 LaSuspensionRigeSinRiesgo_PeroNoCubreLoSensible
// 🔴 Falla con: que la regla del motivo pida una ruta de riesgo alto para mirar la suspensión, o que la suspensión
//    abra sin una persona una lista con un archivo de firmas o frenos.
test('T5 LaSuspensionRigeSinRiesgo_PeroNoCubreLoSensible', () => {
  assert.deepStrictEqual(list.suspensionRigeEnLaLista([at('scripts/tests/adhoc-suspension-sensitive.test.js')]), { hasta: '2026-12-22' });
  assert.strictEqual(list.suspensionRigeEnLaLista([at('scripts/lib/owner-window.js')]), null);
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
