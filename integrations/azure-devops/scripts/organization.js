'use strict';
/**
 * organization.js — el nombre de una organización de Azure DevOps como la escribe un comando, en un solo lugar.
 *
 * Azure acepta la misma organización escrita de varias formas: el nombre solo (`acme`), la dirección nueva
 * (`https://dev.azure.com/acme`) y la vieja (`https://acme.visualstudio.com`, también con `/DefaultCollection`),
 * con o sin barra al final y en cualquier caja. Todas son la misma: `orgName` las lleva al nombre, en minúsculas. Otra
 * forma (otra máquina, un usuario adentro, una ruta con proyecto, algo que arma la terminal) no se lee: null.
 *
 * Lo usan el lector de pedidos del conector (change-requests.js, al leer un pedido por la organización y el número) y
 * el lector de `az` (command-reader.js), con el que el freno de pedidos lee la organización de un comando. Caso que lo
 * motivó (T-1842): el freno juzgaba distinto el mismo pedido según la organización se escribiera con una u otra
 * dirección, y con la vieja no leía de qué rama ni de qué repo era.
 */

const NOMBRE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const NUEVA = /^https:\/\/dev\.azure\.com\/([A-Za-z0-9][A-Za-z0-9._-]*)$/i;
const VIEJA = /^https:\/\/([A-Za-z0-9][A-Za-z0-9-]*)\.visualstudio\.com(?:\/DefaultCollection)?$/i;

/** El nombre de la organización en minúsculas, o null si el texto no es una forma que se lea. */
function orgName(texto) {
  if (typeof texto !== 'string') return null;
  const t = texto.trim().replace(/\/+$/, '');
  const m = NOMBRE.exec(t) || NUEVA.exec(t) || VIEJA.exec(t);
  if (!m) return null;
  return (m[1] || m[0]).toLowerCase();
}

module.exports = { orgName };
