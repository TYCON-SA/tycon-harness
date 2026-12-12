'use strict';
/**
 * scripts/lib/command-tokens.js — reenvío. Las fichas de un comando de terminal de una plataforma (las banderas, los
 * valores, el escape, los segmentos que parten en `&&`) viven en el lector común de comandos desde la unificación U1b.
 * Este nombre queda para no romper a quien lo carga: devuelve el mismo objeto, con los mismos nombres, que antes.
 */
module.exports = require('./shell-parse.js').fichasDePlataforma;
