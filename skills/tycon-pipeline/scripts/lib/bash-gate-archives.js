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

// las únicas opciones con las que `-O` se cree: con cualquier otra (una que lleva un valor, que puede ser «-O»; una que
// corre un programa; una abreviada) la extracción se mira como siempre, listando lo que trae
const LETRAS_SIN_VALOR = new Set(['x', 'O', 'v', 'z', 'j', 'J', 'p']);
const LARGAS_SIN_VALOR = new Set(['--to-stdout', '--extract', '--get', '--verbose']);
// lo que el shell cambia antes de que tar lo vea (una variable, `$(…)`, un comodín, comillas) puede ser cualquier opción
const ILEGIBLE = /[$`*?[\]{}~\\'"]/;

/**
 * ¿`tar -xO` (`--to-stdout`)? Manda lo que extrae a la salida estándar y no escribe ningún archivo: lo que escribe es la
 * redirección, que el freno mira aparte. Sin esto, `tar -xOf copia.tar scripts/hooks/x.js > /tmp/lab/x.js` desde un repo
 * frenaba «trae una constancia» (T-1087): se leía que el archivo entero caía en el repo, y traía pruebas con
 * «control-changes» en el nombre. Se lee palabra por palabra: la `f` se lleva lo que sigue pegado o la palabra siguiente,
 * después de `--` todo es un nombre (aunque sea «-O»), y sin guion sólo el primer argumento es un grupo de letras (`xOf`).
 */
function aLaSalida(c, args) {
  if (c !== 'tar' && c !== 'bsdtar') return false;
  // el valor de la `f` se lee igual: si el shell lo borra (una variable vacía), la palabra que sigue pasa a ser el archivo
  const valorLegible = (v) => !!v && !ILEGIBLE.test(v) && (v === '-' || !v.startsWith('-'));
  let salida = false;
  let hayNombre = false;
  for (let k = 0; k < args.length; k++) {
    const w = args[k];
    if (!w || ILEGIBLE.test(w)) return false;
    if (w === '--') break;
    // para bsdtar, una palabra con guion después del primer nombre es otro nombre: con un `-O` ahí, tar escribe a disco
    if (hayNombre && w.startsWith('-')) return false;
    if (w.startsWith('--')) {
      if (w === '--file') { if (!valorLegible(args[k + 1])) return false; k++; continue; }
      if (/^--file=./.test(w)) continue;
      if (!LARGAS_SIN_VALOR.has(w)) return false;
      if (w === '--to-stdout') salida = true;
      continue;
    }
    const conGuion = w.startsWith('-') && w.length > 1;
    if (!conGuion && !(k === 0 && /^[A-Za-z]+$/.test(w))) { hayNombre = true; continue; }
    const grupo = conGuion ? w.slice(1) : w;
    const iF = grupo.indexOf('f');
    if (iF >= 0 && grupo.indexOf('f', iF + 1) >= 0) return false;
    const letras = iF < 0 ? grupo : conGuion ? grupo.slice(0, iF) : grupo.replace('f', '');
    if (![...letras].every((l) => LETRAS_SIN_VALOR.has(l))) return false;
    if (letras.includes('O')) salida = true;
    if (iF >= 0 && (!conGuion || iF === grupo.length - 1)) { if (!valorLegible(args[k + 1])) return false; k++; }
  }
  return salida;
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
// el lector encuentre en el texto del guion (sus comentarios citan `bash <(git show …)`). Vale igual para la entrada de
// node de ese guion, que corre su mismo programa (la forma con que la firma se pide en Windows). null si no es el caso.
const GUION_DE_CONTROL = 'run-base-controls.sh';
const ENTRADA_DE_CONTROL = 'run-base-controls-window.js';
function firmaConGuionDeCopia(archivo, cmd, instalados) {
  const nombre = path.basename(archivo);
  if (![GUION_DE_CONTROL, ENTRADA_DE_CONTROL].includes(nombre) || !/control-changes|gates\.log|exemptions\.jsonl/i.test(String(cmd))) return null;
  const raiz = (instalados || []).find((r) => r && fs.existsSync(path.join(r, 'scripts', 'ci', nombre)));
  const lanzador = nombre === ENTRADA_DE_CONTROL ? 'node' : 'bash';
  return raiz
    ? `${archivo} (es el guion de una copia, no el del arnés instalado: la firma va con ${lanzador} '${path.join(raiz, 'scripts', 'ci', nombre)}', el mismo comando con esa ruta)`
    : `${archivo} (es el guion de una copia y esta máquina no tiene el arnés instalado: la firma va con el guion de una instalación)`;
}

/**
 * La entrada de node del guion de las firmas de control que nombra `archivo`, fuera del árbol instalado del arnés, con
 * su nombre escrito como el del arnés; null si no es la entrada o si es la del instalado. El nombre se compara sin
 * mayúsculas y sin `.js`, como lo encuentran node y un disco que no distingue mayúsculas. La del instalado es la que
 * firma; la de una copia corre el programa de esa copia.
 */
function entradaDeControlDeCopia(archivo, instalados) {
  const nombre = path.basename(String(archivo)).toLowerCase();
  const sinJs = ENTRADA_DE_CONTROL.replace(/\.js$/, '');
  if (nombre !== ENTRADA_DE_CONTROL && nombre !== sinJs) return null;
  let real;
  try { real = fs.realpathSync.native(nombre === sinJs && !fs.existsSync(archivo) ? `${archivo}.js` : archivo); } catch (_) { return null; }
  if ((instalados || []).some((r) => r && (real === r || real.startsWith(`${String(r).replace(/[\\/]+$/, '')}${path.sep}`)))) return null;
  return path.join(path.dirname(real), ENTRADA_DE_CONTROL);
}

/**
 * La entrada de node del guion de las firmas de control que el comando corre desde una copia (`node <ruta> approve …`,
 * también anidado), mirada desde cada carpeta de `bases`: lo que frena, con la misma causa que el guion de bash de una
 * copia (`firmaConGuionDeCopia`). Vacío si el comando no la corre, si es la del instalado o si no nombra una constancia.
 * Los lectores del comando se cargan acá: los módulos que los traen no cargan éste.
 */
function entradasDeNodeDeCopia(cmd, bases, instalados) {
  if (!/run-base-controls-window/i.test(String(cmd))) return [];
  const { palabras } = require('./bash-gate-words.js');
  const { nombreDeComando, resolveTarget, sinPalabrasDelShell } = require('./bash-gate-expansions.js');
  const { tramos } = require('./bash-gate-targets.js');
  const { anidadosHasta } = require('./bash-gate-commands.js');
  const { expandirRuta } = require('./command-vars.js');
  const fuera = [];
  for (const tramo of [String(cmd), ...anidadosHasta(cmd).leidos].flatMap((t) => tramos(t))) {
    const words = palabras(sinPalabrasDelShell(String(tramo))).filter((w) => w !== '');
    if (!/^(?:node|nodejs)$/.test(nombreDeComando(words[0]))) continue;
    const entrada = words.slice(1).find((w) => !w.startsWith('-'));
    if (!entrada) continue;
    for (const b of new Set(bases)) {
      const archivo = resolveTarget(expandirRuta(cmd, entrada).valor, b, process.platform, { homeVariable: true });
      const deControl = entradaDeControlDeCopia(archivo, instalados);
      const deCopia = deControl ? firmaConGuionDeCopia(deControl, cmd, instalados) : null;
      if (deCopia) { fuera.push(deCopia); break; }
    }
  }
  return fuera;
}

/** ¿`g` es un guion que no se lee entero y nombra una constancia (o no se pudo leer nada de él)? */
function grandeQueNombraConstancia(g) {
  return g.grande && (!g.texto || /control-changes|exemptions|runtime-waivers|approvals\.jsonl|adversarial-skips/i.test(g.texto));
}

module.exports = { firmaConGuionDeCopia, entradasDeNodeDeCopia, grandeQueNombraConstancia, dejaConstancia, estaEnOtraCarpeta, carpetaDeMktemp, aLaSalida };
