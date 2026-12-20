'use strict';
// growth-ratio.js — cuántas veces más cuesta un largo que otro, medido de forma que la carga de la máquina no lo
// ponga en rojo. Para las pruebas de crecimiento por tiempo: las que comparan lo que tarda un caso chico con uno grande
// y fallan si la razón pasa un tope (lo lineal contra lo cuadrático).
//
// Por qué existe: cuando lo chico trabaja poco más que el arranque, restarle un arranque medido una o dos veces deja
// el divisor como la diferencia de dos medidas sueltas. Con la máquina cargada, un proceso corto puede caer entero en
// un núcleo lento o esperar turno y gastar el doble: un arranque así queda encima de lo chico medido en un momento
// libre, la resta da casi cero y un código sano mide más de mil veces.
//
// Cómo mide:
//  - en vueltas, y en cada vuelta lo chico, lo grande y el arranque van seguidos, en un orden que se invierte de una
//    vuelta a la otra: un rato cargado toca a los tres, no a uno solo;
//  - del arranque vale la menor medida de todas: la carga sólo agrega, así que la menor es la más cercana a la verdad,
//    y un arranque inflado ya no achica el divisor;
//  - de lo chico y de lo grande vale la mediana: un rato libre en una sola medida de lo chico no lo achica, y lo
//    grande, que dura más, no queda comparado contra la medida más suelta de lo chico;
//  - si la razón pasa el tope, se suman vueltas (de a dos, para que la mediana sea de una cantidad impar) antes de
//    darla por mala; una medida que no terminó a tiempo nunca da verde, y se deja de sumar si lo chico o lo grande no
//    terminó dos veces seguidas;
//  - un arranque que no se midió (0 o Infinity) no cuenta para la resta.
// Lo que no arregla: una máquina tan cargada en cada vuelta que lo grande siempre tarde de más y lo chico nunca. Las
// pruebas dejan entre lo lineal y el tope casi el doble de margen para eso.

/** La mediana de una lista de números (no vacía). */
function mediana(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * @param {object} o
 * @param {(tam: any) => number} o.medir una medida suelta, en ms (Infinity si no terminó)
 * @param {any} o.chico el tamaño chico, tal como lo entiende `medir`
 * @param {any} o.grande el tamaño grande
 * @param {any} [o.arranque] un tamaño cuyo costo se resta a los dos (lo que cuesta arrancar); sin él no se resta nada
 * @param {number} o.tope la razón que no puede pasar
 * @param {number} [o.vueltas=3] las vueltas de entrada
 * @param {number} [o.deMas=4] cuántas vueltas más, como mucho, si la razón pasa el tope
 * @param {number} [o.piso=1] el divisor más chico (ms): un reloj que da cero no dice nada
 * @param {{ arranque?: number[], chico?: number[], grande?: number[] }} [o.previas] medidas ya tomadas, que cuentan
 *   como la primera vuelta (así una prueba que ya midió para elegir el largo no repite esa medida)
 * @returns {{ veces: number, chico: number, grande: number, arranque: number, vueltas: number }} los ms ya sin el arranque
 */
function crecimientoEstable(o) {
  const { medir, tope } = o;
  const piso = o.piso === undefined ? 1 : o.piso;
  const conArranque = o.arranque !== undefined;
  const m = { arranque: [...((o.previas && o.previas.arranque) || [])], chico: [...((o.previas && o.previas.chico) || [])], grande: [...((o.previas && o.previas.grande) || [])] };
  let vueltas = 0;
  const vuelta = () => {
    const orden = conArranque ? ['arranque', 'chico', 'grande'] : ['chico', 'grande'];
    if (vueltas % 2) orden.reverse();
    for (const que of orden) m[que].push(medir(o[que]));
    vueltas += 1;
  };
  const cuenta = () => {
    // un arranque que no se midió (0: el reloj no anotó; Infinity: no terminó) no cuenta: un 0 dejaría todo sin restar
    const medidos = m.arranque.filter((x) => x > 0 && Number.isFinite(x));
    const base = conArranque && medidos.length ? Math.min(...medidos) : 0;
    const chico = Math.max(mediana(m.chico) - base, piso);
    const grande = Math.max(mediana(m.grande) - base, piso);
    // lo que no terminó a tiempo no está medido: nunca da verde, y pide otra vuelta como cualquier razón sobre el tope
    const veces = Number.isFinite(chico) && Number.isFinite(grande) ? grande / chico : Infinity;
    return { veces, chico, grande, arranque: base, vueltas: m.grande.length };
  };
  const deEntrada = Math.max(o.vueltas === undefined ? 3 : o.vueltas, 0);
  const deMas = o.deMas === undefined ? 4 : o.deMas;
  while (vueltas < deEntrada || !m.chico.length || !m.grande.length || (conArranque && !m.arranque.length)) vuelta();
  let r = cuenta();
  let extra = 0;
  // lo chico o lo grande que no terminó (Infinity) dos veces seguidas ya dice que no escala: más vueltas sólo esperarían
  // el reloj otra vez. Una sola vez puede ser un proceso colgado de la máquina, y se mide de nuevo
  const dosVencidas = (xs) => xs.length >= 2 && !Number.isFinite(xs[xs.length - 1]) && !Number.isFinite(xs[xs.length - 2]);
  const sinReloj = () => dosVencidas(m.grande) || dosVencidas(m.chico);
  while (r.veces > tope && extra < deMas && !sinReloj()) {
    vuelta();
    extra += 1;
    // de a dos: la mediana de una cantidad par promedia las dos del medio, y una sola vuelta más no la mueve
    if (m.grande.length % 2 === 0 && extra < deMas && !sinReloj()) { vuelta(); extra += 1; }
    r = cuenta();
  }
  return r;
}

module.exports = { crecimientoEstable, mediana };
