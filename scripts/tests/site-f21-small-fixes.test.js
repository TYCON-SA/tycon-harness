'use strict';
// site-f21-small-fixes.test.js — cuatro arreglos chicos del recorrido del sitio: la concordancia con una cantidad,
// una acción que Cómo trabaja mostraba dos veces, la jerga interna de Ejecuciones en inglés y la letra de menos de 11 px.
//
// 🔴 Falla con: «1 quedaron a mitad de camino», «2026-11 (en curso): 1 entregadas», «0 nuevas desde anoche, de 0 rojas»;
// en el Arranque de Cómo trabaja, «Marca como activa la tarea…» (según tu organización) y «Marcar esa tarea como activa»
// (según la historia), la misma acción dos veces, y el aviso de instintos que con la grabadora apagada sólo decía qué
// graba; en Ejecuciones en inglés, «the retrospective heartbeat», «the iteration snapshots», «the summary the archiver
// leaves», «the mirror of the run storage … read-only identity» y «HATCHING»; y en Ejecuciones letra de 9 a 10,5 px.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const H = require('./lib/site-harness.js');
const TX = require(path.join(RAIZ, 'scripts', 'site', 'texts.js'));
const views = require(path.join(RAIZ, 'scripts', 'site', 'views.js'));
const sources = require(path.join(RAIZ, 'scripts', 'site', 'sources.js'));
const RUNS = fs.readFileSync(path.join(RAIZ, 'scripts', 'nightly', 'dashboard', 'runs.js'), 'utf8');
const RT = require(path.join(RAIZ, 'scripts', 'nightly', 'dashboard', 'runs-texts.js'));

const HOY = '2026-10-15';
const T0 = Date.parse(`${HOY}T12:00:00Z`);

function conClon(fn) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'site-f21-'));
  const clon = path.join(raiz, 'operaciones');
  const escribir = (rel, c) => { fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true }); fs.writeFileSync(path.join(clon, rel), typeof c === 'string' ? c : JSON.stringify(c)); };
  try {
    for (const [rel, c] of Object.entries(H.archivosDeOperaciones())) escribir(rel, c);
    return fn(clon, escribir);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
}

// los textos de Ejecuciones, por clave y por idioma (la tabla del guion de la noche)
function textoDeEjecuciones(clave, idioma) {
  const tabla = RT.TEXTOS || RT.textos || RT;
  const e = tabla[clave];
  assert.ok(e, `runs-texts.js: falta la clave ${clave}`);
  return e[idioma];
}

test('A150 Concordancia_ConUnaCantidad — una entregada, una a mitad de camino, y sin «0 nuevas, de 0 rojas»', () => {
  assert.strictEqual(TX.t('es', 'fichas.mes.filaEnCurso', { mes: '2026-11', n: 1, rehechas: 'ninguna' }), '2026-11 (en curso): 1 entregada · rehechas: ninguna');
  assert.strictEqual(TX.t('es', 'fichas.mes.fila', { mes: '2026-10', n: 3, rehechas: 'ninguna' }), '2026-10: 3 entregadas · rehechas: ninguna');
  assert.match(fs.readFileSync(path.join(RAIZ, 'scripts', 'site', 'tabs', 'cards.js'), 'utf8'), /mes: x\.mes, n: x\.entregadas,/, 'la ficha le pasa la cantidad');
  // la ficha «al final»: «1 quedó a mitad de camino»
  assert.strictEqual(textoDeEjecuciones('corridas.c.aMitad1', 'es'), 'quedó a mitad de camino');
  assert.match(RUNS, /T\('aMitad', \{ n: N - fin\.length \}\)/, 'la ficha le pasa la cantidad');
  // y el singular llega al navegador, también en el castellano que lleva adentro (una página sin el bloque de textos)
  const vacia = fs.mkdtempSync(path.join(os.tmpdir(), 'site-f21-runs-'));
  try {
    const V = require(path.join(RAIZ, 'scripts', 'nightly', 'dashboard', 'runs.js'));
    assert.ok(V.render(V.modelo(vacia, { buzon: vacia, soloBuzon: true })).includes('"aMitad1":"quedó a mitad de camino"'), 'el singular en la página');
  } finally { fs.rmSync(vacia, { recursive: true, force: true }); }
  // suites: «1 nueva desde anoche, de 1 en rojo» y, sin ninguna en rojo, lo que hay, sin «0 nuevas, de 0»
  assert.strictEqual(TX.t('es', 'arnes.suitesNuevas', { n: 1, rojas: 1, sinMedir: 0, total: 5 }), '1 nueva desde anoche, de 1 en rojo · 0 sin medir, de 5');
  conClon((clon) => {
    const m = sources.construirDesdeClon(clon, { ahora: T0, log: () => {} });
    const linea = views.filasArnes(m, { ahora: T0 }).find((l) => l.clave === 'suites');
    assert.ok(linea, 'la línea de las suites en Arnés');
    assert.doesNotMatch(linea.texto, /0 nuevas desde anoche, de 0/, linea.texto);
    assert.match(linea.texto, /^0 en rojo · /, linea.texto);
  });
});

test('A154 Arranque_UnaSolaVez — la acción de la tarea activa una vez; el aviso de instintos dice sus dos casos', () => {
  const HW = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'how-it-works.js'));
  const fuente = fs.readFileSync(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'how-it-works.js'), 'utf8');
  assert.match(fuente, /mismaSeccion/, 'la pieza de la historia que repite una de la organización no se muestra');
  if (typeof HW.piezasDeLaHistoria === 'function') {
    const org = [{ code: 'skills/tycon-pipeline/steps/step-01-start.md', anchor: 'parte-opcional-el-pedido-de-trabajo' }];
    assert.deepStrictEqual(HW.piezasDeLaHistoria('start', org).map((p) => p.id), [], 'con la de la organización a la vista, la de la historia sobra');
    assert.deepStrictEqual(HW.piezasDeLaHistoria('start', []).map((p) => p.id), ['adoWorkItem'], 'sin ella, la de la historia se ve');
  } else assert.fail('how-it-works.js: falta piezasDeLaHistoria');
  const inst = JSON.parse(fs.readFileSync(path.join(RAIZ, 'integrations', 'instincts', 'integration.json'), 'utf8'));
  const aviso = inst.hooks.find((h) => h.script === 'scripts/instincts-notice.js');
  assert.match(aviso.control.es, /apagada/, 'con la grabadora apagada también avisa: lo dice');
  assert.match(aviso.control.en, /off/);
});

test('A204 Ejecuciones_SinJergaInterna — en inglés y en castellano', () => {
  const claves = ['corridas.v.lede3', 'corridas.v.pieDeDondeSitio', 'corridas.c.vueltasDetalle', 'corridas.m.vueltasSinRegistro', 'corridas.v.claveTrama'];
  const en = claves.map((k) => textoDeEjecuciones(k, 'en')).join(' | ');
  // en castellano, menos «vueltasSinRegistro»: es el molde de una frase que arma el modelo (la misma del latido de la
  // retrospectiva), y cambia con él
  const es = claves.filter((k) => k !== 'corridas.m.vueltasSinRegistro').map((k) => textoDeEjecuciones(k, 'es')).join(' | ');
  for (const jerga of [/heartbeat/i, /iteration snapshots/i, /archiver/i, /read-only identity/i, /run storage/i, /hatching/i]) assert.doesNotMatch(en, jerga, `${jerga}: ${en}`);
  for (const jerga of [/latido/i, /lecturas de iteración/i, /archivador/i, /identidad de sólo lectura/i, /depósito de ejecuciones/i]) assert.doesNotMatch(es, jerga, `${jerga}: ${es}`);
});

test('A209 Ejecuciones_LetraDeOnceOMas — ninguna regla de la página con letra de menos de 11 px', () => {
  // la página lleva también la hoja común del tablero (las etiquetas de las fichas y del detalle)
  const COMUN = fs.readFileSync(path.join(RAIZ, 'scripts', 'nightly', 'dashboard', 'common.js'), 'utf8');
  const chicas = [...(RUNS + COMUN).matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].filter((m) => Number(m[1]) < 11).map((m) => m[0]);
  assert.deepStrictEqual(chicas, [], `letra de menos de 11 px: ${chicas.join(', ')}`);
  // y en los gráficos: los rótulos y los números de los ejes
  const enGraficos = [...RUNS.matchAll(/font-size="(\d+(?:\.\d+)?)"/g)].filter((m) => Number(m[1]) < 11).map((m) => m[0]);
  assert.deepStrictEqual(enGraficos, [], `letra de menos de 11 en los gráficos: ${enGraficos.join(', ')}`);
  assert.doesNotMatch(RUNS, /font-size="' \+ \(/, 'un tamaño de letra calculado en un gráfico');
  // los nombres de los carriles de la línea de tiempo, recortados para que entren a letra de 11 (columna de ~290 px)
  assert.match(RUNS, /var ETIQUETA_MAX = 44;/);
});
