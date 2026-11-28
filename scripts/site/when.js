'use strict';
/**
 * when.js — un momento para las páginas del sitio, en la hora de quien mira.
 *
 * El servidor no sabe en qué hora está quien mira: manda cada momento como una etiqueta <time> con el instante en UTC
 * (el atributo `datetime`) y la forma en que se dice (`data-forma`). Adentro va el texto en UTC con su marca, que es lo
 * que ve un navegador sin guiones. `static/site.js` lo pasa a la hora y al idioma de quien mira, con un solo formato
 * para todo el sitio (el mes en letras: el día y el mes nunca se confunden).
 */

/** Las formas de decir un momento: con día y hora, sólo el día, sólo la hora, o el día sin el año. */
const FORMAS = Object.freeze(['fechaHora', 'fecha', 'hora', 'diaMes']);

/** El instante de un valor (milisegundos, `Date` o texto ISO), o null si no se lee. */
function instante(valor) {
  if (valor instanceof Date) return Number.isFinite(valor.getTime()) ? valor.getTime() : null;
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  if (typeof valor === 'string' && valor.trim()) {
    const ms = Date.parse(valor);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

/** El texto en UTC de un instante, con su marca: el que queda si el navegador no corre guiones. */
function textoUtc(ms, forma) {
  const iso = new Date(ms).toISOString();
  const dia = iso.slice(0, 10);
  const hora = iso.slice(11, 16);
  if (forma === 'hora') return `${hora} UTC`;
  if (forma === 'fecha' || forma === 'diaMes') return `${dia} UTC`;
  return `${dia} ${hora} UTC`;
}

/**
 * La etiqueta <time> de un momento. Sin un instante que se lea, devuelve '' (quien llama decide qué decir en su
 * lugar). Una forma que no está en FORMAS es un error de quien llama.
 */
function momento(valor, { forma = 'fechaHora' } = {}) {
  if (!FORMAS.includes(forma)) throw new TypeError(`when.js: forma desconocida «${forma}»`);
  const ms = instante(valor);
  if (ms === null) return '';
  return `<time datetime="${new Date(ms).toISOString()}" data-forma="${forma}">${textoUtc(ms, forma)}</time>`;
}

module.exports = { momento, instante, textoUtc, FORMAS };
