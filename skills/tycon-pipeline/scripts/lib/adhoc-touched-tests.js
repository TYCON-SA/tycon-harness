'use strict';
/**
 * adhoc-touched-tests.js — ¿las pruebas del camino corto pasan por lo que cambió el dev?
 *
 * Sólo en un camino corto abierto con un modo sin historia («Cambio chico», «Urgencia»): ahí `marker.js adhoc test`
 * corre el portón y deja en la corrida del carril lo tocado (`lane-test-gate.js`). Esta pieza sólo lee el carril:
 *   - «sin pruebas de lo tocado»: un archivo con líneas tocadas medibles y ninguna ejecutada;
 *   - «sin medir»: un archivo tocado sin datos de cobertura o que el portón no pudo leer, o una corrida sin cruce;
 *   - un archivo sin líneas tocadas medibles (sólo borró renglones o cambió comentarios) no cuenta por sí solo. Si no
 *     queda ninguna línea medible en todo el cambio, el portón lo informa como una corrida sin cruce, y eso es «sin medir»;
 *   - no se anota lo que no se exige (decisión 345, lo mira `lane-test-gate.js`): el código que una prueba simula, la
 *     pantalla que el repo no mide o que no tiene pruebas. Sin poder leer las pruebas, «no se sabe»: queda escrito con su
 *     motivo, sin archivos, y nunca frena.
 * Sin modo en el carril, null: el camino corto es el de hoy.
 *
 * Qué hace el freno de guardar con lo que encuentra se decide acá, en un solo lugar (`AL_FALTAR`): «anotar» lo deja en
 * gates.log y guarda; «frenar» no guarda. De entrada, anotar: lo decide el dueño.
 *
 * Capa de las decisiones: no carga nada de las capas de arriba.
 */

const ANOTAR = 'anotar';
const FRENAR = 'frenar';
const AL_FALTAR = ANOTAR;
const TOPE_DE_NOMBRES = 5;

const lista = (xs) => xs.slice(0, TOPE_DE_NOMBRES).join(', ') + (xs.length > TOPE_DE_NOMBRES ? ` y ${xs.length - TOPE_DE_NOMBRES} más` : '');

/**
 * Lo que dice la corrida `pruebas` de un carril con `modo`: null si no hay nada que decir (sin modo, sin corrida o todo
 * probado); si no, `{ estado: 'sin-pruebas' | 'sin-medir' | 'no-se-sabe', archivos, motivo, accion, texto }`. `accion`
 * es `AL_FALTAR` (o la que se pase, para las pruebas); en «no se sabe», siempre anotar. Nunca tira.
 */
function decidir({ modo, pruebas, repo = null, accion = AL_FALTAR } = {}) {
  if (!modo || !pruebas || typeof pruebas !== 'object') return null;
  const nombre = modo.nombre || modo.id || 'del carril';
  const enRepo = repo ? ` en ${repo}` : '';
  const t = pruebas.tocado;
  if (!t || typeof t !== 'object') {
    return { estado: 'sin-medir', archivos: [], motivo: 'la corrida no midió lo tocado', accion,
      texto: `pruebas de lo tocado sin medir${enRepo}: la corrida no midió lo tocado — en el modo ${nombre} las pruebas las corre \`adhoc test\` sin comando` };
  }
  const porArchivo = t.porArchivo && typeof t.porArchivo === 'object' ? t.porArchivo : {};
  // decisión 345: lo que una prueba simula y la pantalla que no se exige salen de lo anotado; sin poder leer las
  // pruebas, no se sabe y no se anota ningún archivo (una corrida sin cruce sigue sin medir)
  const fuera = new Set([t.simuladas, t.noExigidas].flatMap((x) => (Array.isArray(x) ? x.map(String) : [])));
  const seAnota = (f) => !t.sinSaber && !fuera.has(f);
  const sinPruebas = Object.keys(porArchivo).sort().filter((f) => (Number(porArchivo[f].medibles) || 0) > 0 && (Number(porArchivo[f].cubiertas) || 0) === 0).filter(seAnota);
  if (sinPruebas.length) {
    return { estado: 'sin-pruebas', archivos: sinPruebas, motivo: 'ninguna prueba pasa por las líneas que cambiaste', accion,
      texto: `sin pruebas de lo tocado${enRepo}: ${lista(sinPruebas)} — ninguna prueba pasa por las líneas que cambiaste. Sumá una prueba que pase por esas líneas, o cambiá a un modo con historia` };
  }
  const sinDatos = Array.isArray(t.sinDatos) ? [...t.sinDatos].map(String).sort().filter(seAnota) : [];
  if (sinDatos.length || t.sinCruce) {
    const motivo = sinDatos.length ? 'sin datos de cobertura' : String(t.sinCruce);
    return { estado: 'sin-medir', archivos: sinDatos, motivo, accion,
      texto: `pruebas de lo tocado sin medir${enRepo}: ${sinDatos.length ? `${lista(sinDatos)} (${motivo})` : motivo}` };
  }
  // sin poder leer las pruebas no se anota ningún archivo, pero queda escrito por qué: nunca frena
  if (t.sinSaber) {
    return { estado: 'no-se-sabe', archivos: [], motivo: String(t.sinSaber), accion: ANOTAR,
      texto: `pruebas de lo tocado: no se sabe qué simulan${enRepo} (${t.sinSaber}); no se anota ningún archivo` };
  }
  return null;
}

module.exports = { decidir, AL_FALTAR, ANOTAR, FRENAR };
