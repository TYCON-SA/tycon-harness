'use strict';
// console-paths.js — las rutas de una carpeta de laboratorio escritas en un comando como las escribe un agente en el bash
// de Git para Windows: con `/` (`C:/Users/…`). Una prueba que arma el comando con `path.join` deja en Windows `C:\Users\…`
// sin comillas, y bash lee cada `\` como un escape: la ruta se deshace (`C:Users…`) y ni bash ni el freno ven la carpeta,
// así que el freno frena de más o con otra regla (T-1112). Fuera de Windows no cambia nada.

require('../../../../../scripts/tests/lib/loose-tmp.js'); // corrida suelta, la prueba borra su carpeta temporal al salir

/**
 * El comando con cada ruta que empieza en una de `raices` escrita con `/`. Lo demás del comando queda igual: un `\;` de
 * `find` o un `\n` de un `printf` no están debajo de una raíz.
 * @param {string} comando
 * @param {string[]} raices carpetas de laboratorio, tal como las devuelve `path.join` o `fs.realpathSync`
 * @param {string} [plataforma] la de esta máquina; se pasa para probar la forma de Windows en cualquier sistema
 */
function comoEnLaConsola(comando, raices, plataforma = process.platform) {
  if (plataforma !== 'win32') return comando;
  let out = String(comando);
  for (const raiz of raices.filter(Boolean)) {
    const escapada = String(raiz).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`${escapada}[^\\s'"\`;|&<>()]*`, 'gi'), (ruta) => ruta.split('\\').join('/'));
  }
  return out;
}

module.exports = { comoEnLaConsola };
