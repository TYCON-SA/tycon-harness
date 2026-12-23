#!/usr/bin/env node
'use strict';
/**
 * on-bash-write-after.js — un archivo que no hace nada, en el lugar de un freno que el arnés ya no registra.
 *
 * El freno de escrituras de después (miraba lo que un comando escribió en las historias y las constancias) salió del
 * arnés. Queda el de antes, on-bash-write-gate.js. La lista de ganchos lo declara reemplazado, así que cada máquina saca
 * sus registros la primera vez que aplica los ganchos de esta versión.
 *
 * Este archivo cubre dos momentos en que un registro viejo todavía lo nombra:
 *   · mientras una máquina se actualiza: los archivos ya cambiaron y los registros todavía no se reescribieron;
 *   · una sesión abierta desde antes de la actualización, que sigue con los registros que leyó al abrir.
 * Si en esos momentos el archivo no estuviera, en Windows el lanzador de los frenos negaría toda edición: así trata a un
 * freno que falta. En Mac y Linux sólo avisaría.
 *
 * Lee el evento, no lo mira y sale con 0: deja pasar y no escribe nada. No carga ningún otro archivo del arnés, para
 * que funcione igual con el árbol a medio cambiar.
 *
 * Se borra en la versión siguiente, cuando ninguna máquina del equipo tenga una versión anterior a ésta y ya no quede
 * una sesión abierta desde entonces. La entrada de la lista que lo declara reemplazado se queda.
 */
const salir = () => process.exit(0);
process.stdin.on('data', () => {});
process.stdin.on('end', salir);
process.stdin.on('error', salir);
setTimeout(salir, 5000);
