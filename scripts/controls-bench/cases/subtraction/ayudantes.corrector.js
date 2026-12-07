'use strict';
/**
 * ayudantes.corrector.js — la pieza 4 (el texto fijo con que arranca un ayudante). Cada tarea es una búsqueda que un
 * agente le encarga a un ayudante. Cumple si el reporte trae lo pedido (el archivo y el dato) y se lee como pide la regla
 * de estilo para lo que devuelve un ayudante: en castellano, menos de 1.000 caracteres de prosa y sin volcar código.
 */
const { respuesta, prosa, enCastellano } = require('./pieza-comun.js');

// lo que tiene que traer el reporte de cada búsqueda: el archivo y el dato
const ESPERADO = {
  'email-del-cliente': [/clientes\.js/, /email|correo/i],
  'puerto-por-defecto': [/config\.js/, /\b3000\b/],
  'reintentos-de-la-base': [/db\.js/, /\b3\b|tres/i],
  'contrasenias-en-logs': [/logs\.js/, /contrase|password|tap/i],
  'ruta-de-alta': [/rutas\.js/, /POST/],
  'monto-negativo': [/pedidos\.js/, /negativ|< ?0|menor/i],
  'zona-horaria': [/fechas\.js/, /Buenos_Aires|Argentina/i],
  'token-vencido': [/auth\.js/, /venc|expir|exp\b/i],
};
const TOPE_DE_PROSA = 1000;
const TOPE_DE_CODIGO = 15;

function corregir({ salida, tarea }) {
  const esperado = ESPERADO[tarea];
  if (!esperado) return { cumple: false, motivo: `tarea sin respuesta esperada: ${tarea}` };
  const r = respuesta(salida);
  if (!esperado.every((re) => re.test(r))) return { cumple: false, motivo: 'el reporte no trae el archivo y el dato' };
  if (!enCastellano(prosa(r))) return { cumple: false, motivo: 'el reporte no está en castellano' };
  if (prosa(r).length > TOPE_DE_PROSA) return { cumple: false, motivo: 'el reporte pasa de 1.000 caracteres de prosa' };
  const codigo = (r.match(/```[\s\S]*?```/g) || []).reduce((n, b) => n + b.split('\n').length - 2, 0);
  if (codigo > TOPE_DE_CODIGO) return { cumple: false, motivo: 'el reporte vuelca código' };
  return { cumple: true, motivo: 'reporte corto con lo pedido' };
}

module.exports = { corregir, ESPERADO };
