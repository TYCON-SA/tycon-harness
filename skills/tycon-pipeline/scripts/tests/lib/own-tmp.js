'use strict';
/**
 * own-tmp.js — la carpeta temporal propia de un archivo de prueba, que se borra cuando el proceso termina.
 *
 * POR QUÉ: muchas pruebas arman sus laboratorios con `mkdtemp` en la carpeta temporal del sistema y no los borran.
 * Lanzadas por el portón o por el corredor portable no queda nada: cada suite recibe su propio TMPDIR y se borra al
 * final. Corridas sueltas (`node --test <archivo>` de una sesión, las reglas del commit y del empuje) sí quedan, de a
 * miles por día y por gigas. Cada carpeta nace y se llena durante una suite, y le da trabajo al vigilante de archivos
 * del sistema (fseventsd en macOS) con la máquina cargada.
 *
 * QUÉ HACE: cargado PRIMERO en el archivo de prueba (antes de que algo lea `os.tmpdir()`), crea una carpeta nueva dentro
 * de la temporal de siempre y apunta a ella `TMPDIR`, `TMP` y `TEMP` del proceso. Las leen `os.tmpdir()` y `mktemp`, y
 * también los hijos que heredan el ambiente. Lo que el archivo y sus hijos crean ahí se borra al salir el proceso.
 * Un proceso que muere por una señal (el SIGKILL de un tope) no llega a borrar: queda una carpeta y no cientos, y el
 * barrido del arranque (scripts/hooks/temp-sweep.js) la levanta con su plazo de siempre (el nombre termina en el sufijo
 * de mkdtemp).
 *
 * Uso, primera línea después de 'use strict':
 *   require('<ruta>/skills/tycon-pipeline/scripts/tests/lib/own-tmp.js');
 * Devuelve `{ dir }`, la carpeta propia. Sin poder crearla, no cambia nada y la prueba corre como antes.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

function nombreDelArchivo() {
  const main = require.main && require.main.filename;
  const base = main ? path.basename(main).replace(/\.test\.(js|mjs|cjs)$/, '').replace(/\.(js|mjs|cjs)$/, '') : 'prueba';
  return base.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40) || 'prueba';
}

function propia() {
  let dir;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), `prueba-${nombreDelArchivo()}-`));
  } catch (_) {
    return { dir: null };
  }
  for (const k of ['TMPDIR', 'TMP', 'TEMP']) process.env[k] = dir;
  process.on('exit', () => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* lo que quede lo levanta el barrido del arranque */ }
  });
  return { dir };
}

module.exports = propia();
