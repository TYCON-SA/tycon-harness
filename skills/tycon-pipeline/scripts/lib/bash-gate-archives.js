'use strict';
/**
 * bash-gate-archives.js — lo que se descomprime y la firma con el guion de una copia, en el freno de las constancias
 * (parte de bash-gate-records.js).
 *
 * Una constancia de cambio de control sólo la escribe el guion de la firma. Lo que trae un archivo comprimido se lista
 * antes de abrirlo, y frena lo que deja una constancia donde la lee un repo. Una que cae fuera de todo repo (una copia
 * de laboratorio en /tmp) no la lee nadie: pasa (A491, 3/12), salvo que el mismo comando copie o mueva algo después,
 * que la puede llevar adentro sin que se vea.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const NOMBRA_CONSTANCIA = /control-changes|exemptions\.jsonl/i;
// lo que puede llevar adentro, en el mismo comando, lo que se descomprimió afuera: donde empieza un comando, también
// dentro de un `if`/`for` o detrás de `sudo`, `command`, `xargs` (la segunda vuelta de Fable)
const COPIA_DESPUES = /(?:^|[;&|({]|\b(?:then|do|else|sudo|command|exec|xargs|env|nohup|time))\s*(?:\S*\/)?(?:cp|mv|rsync|ditto|install|ln|tar|bsdtar|cpio|pax|unzip)\s/;

/**
 * ¿Lo listado deja una constancia donde la lee un repo? Cada archivo cae donde dice su ruta (`repoX/<carpeta de constancias>/…`
 * descomprimido en la carpeta de arriba del repo cae en el repo): se mira ESE lugar, no sólo la carpeta de destino.
 * @param {string[]} lista lo que trae el archivo
 * @param {string[]} destinos las carpetas donde se descomprime, absolutas
 * @param {(p: string) => boolean} esRuta ¿esa ruta es una constancia?
 * @param {string[]} registros los registros del arnés (rutas absolutas)
 * @param {(p: string) => boolean} dentroDeUnRepo
 * @param {string[]} despues los tramos del comando que vienen después
 */
function dejaConstancia({ lista, destinos, esRuta, registros, dentroDeUnRepo, despues }) {
  const pares = lista.flatMap((e) => destinos.map((d) => path.resolve(d, e)));
  const constancias = pares.filter((p, i) => NOMBRA_CONSTANCIA.test(lista[Math.floor(i / destinos.length)]) || esRuta(p));
  if (constancias.some((p) => dentroDeUnRepo(path.dirname(p)) || registros.includes(p))) return true;
  return constancias.length > 0 && despues.some((t) => COPIA_DESPUES.test(String(t)));
}

/**
 * El tramo se mira en cada carpeta donde puede correr (la de partida y la de un `cd` antes). Un archivo nombrado que no
 * está en ésta pero sí en otra de ellas: acá tar no abre nada, y allá se lista (`cd /tmp/lab && tar -xf src.tar -C src2`
 * desde una sesión parada en un repo). Si no está en ninguna (lo baja el mismo comando, o llega por la entrada), false.
 */
function estaEnOtraCarpeta(nombrado, carpetas, aca) {
  if (!nombrado || nombrado === '-' || path.isAbsolute(nombrado)) return false;
  return carpetas.some((b) => b !== aca && fs.existsSync(path.resolve(b, nombrado)));
}

/**
 * La carpeta que nombra `palabra` cuando es una variable que el comando llena una sola vez con `$(mktemp -d …)`: una
 * carpeta nueva y vacía, en la carpeta temporal del sistema o en la de la plantilla absoluta (`mktemp -d
 * /tmp/x.XXXXXX`). null si no es esa forma: otra asignación de la misma variable, una plantilla relativa, `-p` u otra
 * opción, o algo más dentro del `$(…)`. Lo que se extrae ahí cae en esa carpeta, que no es un repo.
 */
function carpetaDeMktemp(cmd, palabra) {
  const v = /^(["']?)\$\{?([A-Za-z_]\w*)\}?\1$/.exec(String(palabra || ''));
  if (!v) return null;
  const nombre = v[2];
  const texto = String(cmd || '');
  const asignaciones = [...texto.matchAll(new RegExp(`(?:^|[\\s;&|(])(?:export\\s+|local\\s+)?${nombre}=`, 'g'))];
  if (asignaciones.length !== 1) return null;
  if (new RegExp(`\\bread\\b[^\\n;&|]*\\b${nombre}\\b|\\bfor\\s+${nombre}\\b`).test(texto)) return null;
  const m = new RegExp(`(?:^|[\\s;&|(])(?:export\\s+|local\\s+)?${nombre}=(["']?)\\$\\(\\s*mktemp\\s+-d(?:\\s+(/[\\w./-]*X{3,}))?\\s*\\)\\1(?=$|[\\s;&|)])`).exec(texto);
  if (!m) return null;
  const plantilla = m[2];
  const carpeta = plantilla ? path.dirname(plantilla) : os.tmpdir();
  return path.join(carpeta, `${plantilla ? path.basename(plantilla).replace(/X+$/, '') : 'tmp.'}mktemp`);
}

// El guion de las firmas de control de una copia (el del instalado no se lee): una constancia la escribe sólo el
// instalado (T-469). Con un comando que nombra una constancia, el motivo dice esa causa y la ruta del instalado, no lo que
// el lector encuentre en el texto del guion (sus comentarios citan `bash <(git show …)`). null si no es el caso.
function firmaConGuionDeCopia(archivo, cmd, instalados) {
  if (path.basename(archivo) !== 'run-base-controls.sh' || !/control-changes|gates\.log|exemptions\.jsonl/i.test(String(cmd))) return null;
  const raiz = (instalados || []).find((r) => r && fs.existsSync(path.join(r, 'scripts', 'ci', 'run-base-controls.sh')));
  return raiz
    ? `${archivo} (es el guion de una copia, no el del arnés instalado: la firma va con bash '${path.join(raiz, 'scripts', 'ci', 'run-base-controls.sh')}', el mismo comando con esa ruta)`
    : `${archivo} (es el guion de una copia y esta máquina no tiene el arnés instalado: la firma va con el guion de una instalación)`;
}

module.exports = { firmaConGuionDeCopia, dejaConstancia, estaEnOtraCarpeta, carpetaDeMktemp };
