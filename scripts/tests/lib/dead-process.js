'use strict';
/**
 * dead-process.js — el número de un proceso que no existe, para las pruebas que arman una sesión, un turno o un candado
 * «muerto».
 *
 * El número de un proceso que acaba de terminar no sirve: el sistema lo reusa enseguida (Windows sobre todo, y también
 * una Mac cargada), y la prueba que lo daba por muerto lo encuentra vivo. Este número es más grande que cualquiera que
 * den Linux, macOS o Windows, y es el que ya usaban otras pruebas que corren en Windows todas las noches. El arnés
 * acepta números de proceso hasta 2147483647. Si alguna vez no contesta «no existe», la función frena: una prueba no
 * sigue con un «muerto» que vive.
 */
const DEAD_PID = 2147483646;

function deadPid() {
  try {
    process.kill(DEAD_PID, 0);
  } catch (e) {
    if (e.code === 'ESRCH') return DEAD_PID;
    throw new Error(`dead-process: el número ${DEAD_PID} no contesta «no existe» (${e.code})`);
  }
  throw new Error(`dead-process: el número ${DEAD_PID} contesta como un proceso vivo`);
}

module.exports = { DEAD_PID, deadPid };
