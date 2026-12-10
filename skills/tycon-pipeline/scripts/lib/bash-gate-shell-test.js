'use strict';
// La prueba de shell revisada (T-728, T-730): correr `bash scripts/tests/x.test.sh` con los mismos bytes que main no
// es escribir lo que sus renglones nombran. Vive aparte para que bash-gate-records.js quede debajo del tope de tamaño.
// Sus renglones no se miran como comandos porque escriben en la casa que la prueba arma (`HOME=$(mktemp -d)`) o
// nombran como texto lo que prueban. Vale sólo si el comando no hace otra cosa que correrla y leer su salida
// (`pruebasQueSoloCorre`). Los guiones que ella corre se siguen mirando. Límite conocido: lo que la prueba lee de otro
// archivo de la copia cambiado antes (un parche de ejemplo que aplica) no se compara con main. Una prueba cambiada se
// lee igual, y un guion de main que no es una prueba también: la firma de una copia (`run-base-controls.sh`) escribe
// una constancia y la escribe sólo el instalado.
const fs = require('fs');
const path = require('path');
const { igualAMainDelArbolPropio, palabras } = require('./bash-gate-words.js');
const { tuberiasDelRenglon } = require('./bash-gate-commands.js');

// una prueba de shell, por su nombre (`x.test.sh`): la que tiene los bytes de main no se lee renglón por renglón
const PRUEBA_DE_SHELL = /\.test\.sh$/i;
// lo que puede acompañar a la prueba en el mismo comando: leer su salida, nada que cambie archivos
const LEEN_LA_SALIDA = new Set(['echo', 'printf', 'tail', 'head', 'cat', 'wc', 'grep', 'true', ':']);

/**
 * Las pruebas de shell que corre un comando que sólo corre pruebas y lee su salida
 * (`bash scripts/tests/x.test.sh > /tmp/x.txt 2>&1; echo "rc=$?"; tail -3 /tmp/x.txt`): sus rutas reales. null si el
 * comando hace cualquier otra cosa: cambiar de carpeta (`cd`, un subshell), cambiar un archivo antes de correrla
 * (`sed -i`, `git switch`), una variable delante (`TEST_HOME=… bash`), opciones del shell, `source`, una sustitución,
 * un heredoc, una entrada, o escribir con `>` dentro de la copia de la prueba. Así los bytes que se comparan con main
 * son los que corren, desde la carpeta que el freno mira. Lo dudoso no cuenta: frena de más, nunca de menos.
 */
function pruebasQueSoloCorre(cmd, cwd, sesion = cwd) {
  const s = String(cmd || '');
  if (!s.trim() || /[\n\r`\\(){}<]|\$\(/.test(s)) return null;
  const partes = tuberiasDelRenglon(s).flat().map((t) => t.trim()).filter(Boolean);
  const pruebas = [];
  const destinos = [];
  for (const tramo of partes) {
    let resto = tramo;
    // el destino es la palabra entera hasta un blanco o un separador; con comillas (`'/'ruta`, `"/a"b`) el shell la
    // arma de otro modo que el que se lee acá: no se exime
    for (const m of tramo.matchAll(/(\d*)(&?>[>|]?)(&?)[ \t]*([^\s;&|<>]+)?/g)) {
      resto = resto.replace(m[0], ' ');
      if (m[3] && /^\d+$/.test(m[4] || '')) continue;
      const destino = String(m[4] || '');
      if (!destino || m[3] || /['"$*?~[\]]/.test(destino) || !path.isAbsolute(destino)) return null;
      destinos.push(destino);
    }
    const w = palabras(resto).filter((x) => x !== '');
    if (!w.length) return null;
    if (LEEN_LA_SALIDA.has(w[0])) continue;
    // el tramo que corre la prueba, sin comillas: `registro.test.sh""2` corre otro archivo que el que se compara
    if (/['"]/.test(resto)) return null;
    if (!['bash', 'sh'].includes(w[0]) || !w[1] || w[1].startsWith('-') || /[$*?~[\]]/.test(w[1])) return null;
    if (!PRUEBA_DE_SHELL.test(path.basename(w[1]))) return null;
    // desde la carpeta del comando y desde la de la sesión tiene que ser el mismo archivo
    let real;
    try { real = fs.realpathSync.native(path.resolve(cwd, w[1])); } catch (_) { return null; }
    try { if (fs.realpathSync.native(path.resolve(sesion || cwd, w[1])) !== real) return null; } catch (_) { return null; }
    pruebas.push(real);
  }
  // un `>` dentro de la copia de una prueba puede cambiarla, o cambiar lo que ella lee, antes de que corra. Se compara
  // por archivo (dispositivo e inodo), no por la ruta escrita: un enlace o otro nombre del mismo disco
  // (`/System/Volumes/Data/…` en Mac) llegan al mismo lugar. Un destino que es un enlace, o un archivo con más de un
  // nombre (un enlace duro puede ser la prueba misma), no se exime
  const mismo = (a, b) => Boolean(a && b && a.dev === b.dev && a.ino === b.ino);
  const st = (p) => { try { return fs.statSync(p); } catch (_) { return null; } };
  for (const destino of destinos) {
    if (destino === '/dev/null') continue;
    let l = null;
    try { l = fs.lstatSync(destino); } catch (_) { /* no existe: lo crea la redirección */ }
    if (l && (l.isSymbolicLink() || l.nlink > 1)) return null;
  }
  for (const prueba of pruebas) {
    let copia = null;
    for (let d = path.dirname(prueba); ; d = path.dirname(d)) {
      if (fs.existsSync(path.join(d, '.git'))) { copia = d; break; }
      if (path.dirname(d) === d) return null;
    }
    const deLaCopia = st(copia);
    if (!deLaCopia) return null;
    for (const destino of destinos) {
      if (destino === '/dev/null') continue;
      // la carpeta real del destino: un enlace del medio (`/tmp/sub` → `<copia>/scripts/tests`) no la esconde
      let carpeta;
      try { carpeta = fs.realpathSync.native(path.dirname(path.resolve(destino))); } catch (_) { return null; }
      for (let d = carpeta; ; d = path.dirname(d)) {
        if (mismo(st(d), deLaCopia)) return null;
        if (path.dirname(d) === d) break;
      }
    }
  }
  return pruebas.length ? new Set(pruebas) : null;
}

/**
 * Para un comando, la pregunta «¿este guion es una prueba revisada?»: una prueba de shell que el comando sólo corre
 * (`pruebasQueSoloCorre`) y con los bytes de main en la misma ruta (`igualAMainDelArbolPropio`).
 */
function pruebaRevisadaDe(cmd, cwd, sesion) {
  const memoMain = { porRuta: new Map() };
  const corridas = pruebasQueSoloCorre(cmd, cwd, sesion);
  return (archivo) => {
    if (!corridas || !PRUEBA_DE_SHELL.test(path.basename(archivo))) return false;
    let real;
    try { real = fs.realpathSync.native(archivo); } catch (_) { return false; }
    return corridas.has(real) && PRUEBA_DE_SHELL.test(path.basename(real)) && igualAMainDelArbolPropio(real, memoMain);
  };
}

module.exports = { PRUEBA_DE_SHELL, pruebasQueSoloCorre, pruebaRevisadaDe };
