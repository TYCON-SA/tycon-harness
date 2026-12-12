'use strict';
/**
 * scripts/lib/command-readers.js — reenvío. El lector de los comandos de una plataforma, pedido por el programa que lee
 * (`lectorDe(programa)`, `buscarLector(programa)`), vive en el lector común de comandos desde la unificación U1b. Este
 * nombre queda para no romper a quien lo carga: devuelve las mismas dos funciones que antes.
 */
module.exports = require('./shell-parse.js').lectoresDePlataforma;
