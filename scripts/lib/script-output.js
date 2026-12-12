'use strict';
/**
 * script-output.js — la salida de un guion llega entera aunque el guion salga en el acto.
 *
 * Un guion que escribe y llama a `process.exit()` en el acto pierde lo que no salió todavía: en macOS el caño es
 * asíncrono para Node, y quien lee recibe lo que entró en el caño, 64 KB (medido en la Mac: 1 MB escrito y
 * `process.exit(0)`, con el lector ocupado 400 ms, llegan 65.536 bytes). En Linux y en Windows la salida por un caño ya
 * es bloqueante.
 *
 * `salidaEntera()` deja la salida y los errores bloqueantes también en la Mac: cada escritura vuelve cuando el sistema la
 * tomó, y salir en el acto no pierde nada. Se llama una vez, al arrancar el guion, antes de escribir. Un guion que se
 * carga como biblioteca la llama en su camino de consola, no al cargarse.
 *
 * Si quien lee cierra el caño antes (`| head`), ya tiene lo que quería: el guion sigue su trabajo sin traza y termina
 * con su código; lo que escriba después se pierde. No sale en el acto: un guion que escribe y después cambia algo
 * (`--apply | head`) lo dejaría a medias y con salida 0. En Windows ese cierre puede llegar como EOF y no como EPIPE.
 * Cualquier otra falla al escribir no se tapa: sale 1 y lo dice.
 *
 * Con la salida bloqueante, un guion cuyo lector no lee se queda esperando en la escritura que no entra en el caño (más
 * de 64 KB), también sus temporizadores: es como ya corren en Linux.
 *
 * El pipeline (skills/tycon-pipeline) tiene su propia forma, `salidaGrande` en pipeline-shared.js (T-835, T-959): sus
 * comandos devuelven en lugar de salir, y la skill puede vivir en un clon aparte de scripts/.
 */

const canoCerrado = (e) => !!e && (e.code === 'EPIPE' || (process.platform === 'win32' && e.code === 'EOF'));

let lista = false;

function salidaEntera() {
  if (lista) return;
  lista = true;
  for (const s of [process.stdout, process.stderr]) {
    try {
      if (s && s._handle && typeof s._handle.setBlocking === 'function') s._handle.setBlocking(true);
    } catch { /* sin cómo bloquear, queda como estaba */ }
  }
  process.stdout.on('error', (e) => {
    if (canoCerrado(e)) return;
    try { process.stderr.write(`no pude escribir la salida (${(e && (e.code || e.message)) || e}): lo que se ve no está completo\n`); } catch { /* sin dónde decirlo */ }
    process.exit(1);
  });
}

module.exports = { salidaEntera, canoCerrado };
