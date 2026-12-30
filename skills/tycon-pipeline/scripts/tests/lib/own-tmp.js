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
 * Un proceso que muere por una señal (el corte de un tope) no llega a borrar: queda una carpeta y no cientos, y la borra
 * la próxima prueba que cargue este archivo. La señal no se atrapa a propósito: Node no atiende a quien la atrapa
 * mientras espera a un hijo sincrónico, y la prueba cortada seguiría viva hasta que el hijo termine.
 * Sólo borra la que creó este archivo, en este equipo y con este usuario (el nombre lleva el equipo y el número de
 * proceso), si ese proceso ya no existe. Ante la duda (el número lo usa otro, no hay permiso para preguntar) queda, y la
 * levanta el barrido del arranque (scripts/hooks/temp-sweep.js; el nombre termina en el sufijo de mkdtemp).
 * Si algo no se deja borrar, lo dice por la salida de errores y el resultado de la prueba no cambia.
 *
 * Uso, primera línea después de 'use strict':
 *   require('<ruta>/skills/tycon-pipeline/scripts/tests/lib/own-tmp.js');
 * Devuelve `{ dir }`, la carpeta propia. Sin poder crearla, no cambia nada y la prueba corre como antes.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

function nombreDelArchivo() {
  const main = require.main && require.main.filename;
  const base = main ? path.basename(main).replace(/\.test\.(js|mjs|cjs)$/, '').replace(/\.(js|mjs|cjs)$/, '') : 'prueba';
  return base.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40) || 'prueba';
}

// el número de proceso vale en un solo equipo, y en Linux en un solo espacio de procesos: dos contenedores pueden
// compartir la carpeta temporal y hasta el nombre del equipo
const espacio = () => { try { return fs.readlinkSync('/proc/self/ns/pid'); } catch (_) { return ''; } };
const EQUIPO = crypto.createHash('sha256').update(os.hostname() + espacio()).digest('hex').slice(0, 6);
const DE_ESTE_ARCHIVO = new RegExp(`^prueba-[A-Za-z0-9-]+-${EQUIPO}p(\\d+)-[A-Za-z0-9]{6}$`);

function borrar(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch (e) {
    try { fs.writeSync(2, `own-tmp: no pude borrar ${dir} (${e.code || e.message}); el resultado de la prueba no cambia\n`); } catch (_) { /* sin salida de errores */ }
  }
}

function borrarLasDeCorridasMuertas(raiz) {
  for (const nombre of fs.readdirSync(raiz)) {
    const m = DE_ESTE_ARCHIVO.exec(nombre);
    if (!m) continue;
    try { process.kill(Number(m[1]), 0); continue; } catch (e) { if (e.code !== 'ESRCH') continue; }
    const dir = path.join(raiz, nombre);
    const st = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (st && st.isDirectory() && (!process.getuid || st.uid === process.getuid())) borrar(dir);
  }
}

function propia() {
  const raiz = os.tmpdir();
  let dir;
  try {
    dir = fs.mkdtempSync(path.join(raiz, `prueba-${nombreDelArchivo()}-${EQUIPO}p${process.pid}-`));
  } catch (_) {
    return { dir: null };
  }
  for (const k of ['TMPDIR', 'TMP', 'TEMP']) process.env[k] = dir;
  process.on('exit', () => borrar(dir));
  try { borrarLasDeCorridasMuertas(raiz); } catch (_) { /* la carpeta temporal no se deja listar: queda lo viejo */ }
  return { dir };
}

module.exports = propia();
