'use strict';
/**
 * same-story.js — ¿la historia de una copia dice lo mismo que la del clon? Lo usa la matriz para decidir si lee la
 * evidencia y el código de la copia donde se trabaja la historia (companion-repos.js copiaDeLaHistoria). Vive aparte
 * porque lee historias con story-checks.js, que arrastra muchas herramientas: companion-repos.js lo carga el sitio, y
 * su imagen no las lleva.
 */
const fs = require('fs');

/**
 * ¿Dos archivos de historia dicen lo mismo? Sin contar lo que la ejecución escribe mientras avanza: los estados, las
 * tildes, el registro del agente y el de cambios (textoDeHuella). Las tandas bloqueadas sí cuentan: con una bloqueada
 * de un solo lado, lo que a ese lado le falta crear no vence la evidencia.
 */
function mismaHistoria(a, b) {
  const { textoDeHuella } = require('./story-review-record.js');
  const { parsePipelinesBlock } = require('./story-checks.js');
  const leer = (p) => {
    const texto = fs.readFileSync(p, 'utf8');
    return JSON.stringify([textoDeHuella(texto), parsePipelinesBlock(texto).filter((t) => t.status === 'blocked').map((t) => t.name)]);
  };
  try { return leer(a) === leer(b); } catch (_) { return false; }
}

module.exports = { mismaHistoria };
