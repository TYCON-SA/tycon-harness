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
  // De cada tanda cuenta lo que lee la matriz: sus criterios, pruebas y tareas, sin mirar si están hechos o pendientes
  // (pasarlos de una lista a la otra es su avance), y si está bloqueada, cómo lo escribe y qué sigue pendiente: sus
  // criterios pendientes salen de la matriz.
  const unir = (x, y) => [...new Set([...x, ...y].map(String))].sort();
  const tandas = (texto) => parsePipelinesBlock(texto).map(({ status, statusRepeated, acs, acsPending, tasks, tasksPending, tests, testsPending, ...resto }) => {
    const bloqueada = /^blocked$/i.test(String(status || '')) ? status : false;
    return {
      ...resto, bloqueada, acs: unir(acs, acsPending), tasks: unir(tasks, tasksPending), tests: unir(tests, testsPending),
      pendientes: bloqueada ? [acsPending, tasksPending, testsPending] : [],
    };
  });
  const leer = (p) => {
    const texto = fs.readFileSync(p, 'utf8');
    return JSON.stringify([textoDeHuella(sinElBloqueDeTandas(texto)), tandas(texto)]);
  };
  try { return leer(a) === leer(b); } catch (_) { return false; }
}

/** El texto de la historia sin el bloque `pipelines:` de su encabezado: las tandas se comparan aparte. */
function sinElBloqueDeTandas(texto) {
  const lineas = String(texto).replace(/\r\n/g, '\n').split('\n');
  if (lineas[0] !== '---') return lineas.join('\n');
  const fin = lineas.indexOf('---', 1);
  const desde = lineas.findIndex((l, i) => i > 0 && i < fin && /^pipelines\s*:\s*$/.test(l));
  if (desde < 0) return lineas.join('\n');
  let hasta = desde + 1;
  while (hasta < fin && (lineas[hasta].trim() === '' || /^[ \t]/.test(lineas[hasta]) || /^-\s/.test(lineas[hasta]))) hasta++;
  return [...lineas.slice(0, desde), ...lineas.slice(hasta)].join('\n');
}

module.exports = { mismaHistoria };
