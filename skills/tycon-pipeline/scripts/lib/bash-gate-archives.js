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

/**
 * La carpeta temporal a la que lleva `palabra` (`$V`, `"$V/sub"`) según `texto` (el comando y los guiones que corre), o
 * null: { carpeta, conSub }. `V` es temporal si cada una de sus asignaciones en el texto es `$(mktemp -d)` (con plantilla
 * absoluta), `$(cd "$V" && pwd)` (la misma carpeta, sin enlaces) o `"$W/sub"` con `W` temporal, y nada más la cambia
 * (`read`, `for`, `select`, `unset`, `declare`, `local` sin valor, `+=`, `${V:=…}`, `printf -v`). Una suite que arma su laboratorio
 * así no copia a un repo (T-1141). Cada subcarpeta tiene a lo sumo tres partes, sin `.` ni `..`, y la primera no existe en
 * la raíz del disco como la lee bash (`/a` es `A:\` en Windows): con `V` vacío (falló `mktemp`) la ruta no llega a un repo. `conSub` dice si hay una: un `cd "$V"`
 * con `V` vacío no falla y se queda donde está.
 */
function carpetaTemporal(texto, palabra, hondo = 0) {
  const m = /^(["']?)\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))((?:\/[\w.-]+){0,3})\/?\1$/.exec(String(palabra || ''));
  if (!m || hondo > 4) return null;
  const v = m[2] || m[3];
  const partes = m[4].split('/').filter(Boolean);
  if (partes.some((p) => p === '.' || p === '..')) return null;
  // sin la pieza de rutas no se sabe qué carpeta es: no cuenta como temporal (bash-gate-words.js anota la falla al cargar)
  try { if (partes.length && fs.existsSync(require('./path-shape.js').nativePath(`/${partes[0]}`))) return null; } catch (_) { return null; }
  const t = String(texto || '');
  // el nombre como variable que se escribe, no su valor (`for f in "$V"/*` lee `V`)
  const nombre = `(?<![$\\w{/.-])${v}\\b(?!=)`;
  if (new RegExp(`\\b(?:read|unset|declare|typeset|readonly|mapfile|readarray|getopts|local)\\b[^\\n;&|]*${nombre}|\\b(?:for|select)[ \\t]+${v}\\b|\\bprintf[ \\t]+-v[ \\t]*${v}\\b|\\$\\{${v}:?[=?]|\\b${v}\\+=`).test(t)) return null;
  // cada asignación, también varias en un renglón (`LAB=$(mktemp -d) || LAB=.`) y entre comillas (`export "LAB=…"`)
  const asignaciones = [...t.matchAll(new RegExp(`(?<![\\w$])${v}=(?=([^\\n]*))`, 'g'))].map((a) => a[1]);
  if (!asignaciones.length) return null;
  const FIN = '(?=$|[\\s;&|)])';
  let base = null;
  let conSub = false;
  for (const a of asignaciones) {
    // la plantilla, absoluta o en la carpeta temporal del sistema (`"${TMPDIR:-/tmp}/x.XXXXXX"`)
    const tmp = new RegExp(`^(["']?)\\$\\(\\s*mktemp\\s+-d(?:\\s+("?)(\\$\\{TMPDIR(?::-/tmp)?\\}|\\$TMPDIR|/[\\w./-]*)/[\\w.-]*X{3,}\\2)?\\s*\\)\\1${FIN}`).exec(a);
    const mismo = new RegExp(`^"?\\$\\(\\s*cd\\s+("?)\\$\\{?${v}\\}?\\1\\s*&&\\s*pwd(?:\\s+-P)?\\s*\\)"?${FIN}`).test(a);
    const deOtra = new RegExp(`^("?)(\\$(?:\\{[A-Za-z_]\\w*\\}|[A-Za-z_]\\w*)(?:/[\\w.-]+){1,3})\\1${FIN}`).exec(a);
    const otra = deOtra && !new RegExp(`^\\$\\{?${v}\\b`).test(deOtra[2]) ? carpetaTemporal(t, deOtra[2], hondo + 1) : null;
    if (tmp) { base ??= path.join(tmp[3] && tmp[3].startsWith('/') ? tmp[3] : os.tmpdir(), 'tmp.mktemp'); continue; }
    if (mismo) continue;
    if (!otra || !otra.conSub) return null;
    base ??= otra.carpeta;
    conSub = true;
  }
  if (!base) return null;
  return { carpeta: path.join(base, ...partes), conSub: conSub || partes.length > 0 };
}

/**
 * La carpeta temporal donde corre `tramo` cuando en `texto` siempre va detrás de `cd <carpeta> &&` (`( cd "$LAB/x" &&
 * tar xf - )`), con la carpeta temporal y con subcarpeta (`carpetaTemporal`); null si alguna vez no.
 */
function carpetaDelCd(texto, tramo) {
  const t = String(tramo || '').trim();
  if (!t) return null;
  const escapado = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const veces = [...String(texto || '').matchAll(new RegExp(`(?:cd[ \\t]+(\\S+)[ \\t]*&&[ \\t]*)?${escapado}`, 'g'))];
  if (!veces.length) return null;
  const carpetas = veces.map((x) => (!x[1] ? null : /^"?\$\{?[1-9]\}?"?$/.test(x[1]) ? argumentoTemporal(texto, x.index, x[1].replace(/\D/g, '')) : carpetaTemporal(texto, x[1])));
  return carpetas.every((c) => c && c.conSub) ? carpetas[0].carpeta : null;
}

/**
 * El argumento `n` de la función de shell que encierra la posición `en` de `texto` (`f() {` en su renglón, hasta el `}`
 * del principio de un renglón), cuando cada llamada a la función le pasa una carpeta temporal con subcarpeta
 * (`lab_tree "$TREE"`, con `TREE="$T/tree"`); null si no.
 */
function argumentoTemporal(texto, en, n) {
  const t = String(texto || '');
  const defs = [...t.slice(0, en).matchAll(/(?:^|\n)[ \t]*(?:function[ \t]+)?([A-Za-z_][\w-]*)[ \t]*\(\)[ \t]*\{/g)];
  const def = defs[defs.length - 1];
  if (!def) return null;
  const cierre = /\n\}/.exec(t.slice(def.index + def[0].length));
  if (!cierre || def.index + def[0].length + cierre.index < en) return null;
  // un `shift` o un `set --` en la función cambian qué argumento es `$n`
  if (/(?:^|[\s;&|(])(?:shift|set[ \t]+--)(?=$|[\s;&|)])/.test(t.slice(def.index, def.index + def[0].length + cierre.index))) return null;
  const nombre = def[1].replace(/[\\^$.*+?()[\]{}|-]/g, '\\$&');
  // sin la definición ni lo que la nombra en un comentario (`f() { # f <dir>`)
  const enComentario = (i) => /(?:^|[ \t])#[^'"\n]*$/.test(t.slice(t.lastIndexOf('\n', i - 1) + 1, i));
  const llamadas = [...t.matchAll(new RegExp(`(?<![\\w-])${nombre}((?:[ \\t]+[^\\s;&|)]+)*)`, 'g'))]
    .filter((m) => m.index !== def.index + def[0].indexOf(def[1]) && !enComentario(m.index));
  if (!llamadas.length) return null;
  const cs = llamadas.map((m) => carpetaTemporal(t, m[1].trim().split(/[ \t]+/)[Number(n) - 1]));
  return cs.every((c) => c && c.conSub) ? cs[0] : null;
}

// El guion de las firmas de control de una copia (el del instalado no se lee): una constancia la escribe sólo el
// instalado (T-469). Con un comando que nombra una constancia, el motivo dice esa causa y la ruta del instalado, no lo que
// el lector encuentre en el texto del guion (sus comentarios citan `bash <(git show …)`). Vale igual para la entrada de
// node de ese guion, que corre su mismo programa (la forma con que la firma se pide en Windows). null si no es el caso.
const GUION_DE_CONTROL = 'run-base-controls.sh';
const ENTRADA_DE_CONTROL = 'run-base-controls-window.js';
function firmaConGuionDeCopia(archivo, cmd, instalados) {
  const nombre = path.basename(archivo);
  if (![GUION_DE_CONTROL, ENTRADA_DE_CONTROL].includes(nombre) || !/control-changes|gates\.log|signatures\.jsonl|exemptions\.jsonl/i.test(String(cmd))) return null;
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
  if ((instalados || []).some((r) => r && require('./path-resolver.js').isInside(real, String(r)))) return null;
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

module.exports = { firmaConGuionDeCopia, entradasDeNodeDeCopia, grandeQueNombraConstancia, dejaConstancia, estaEnOtraCarpeta, carpetaDeMktemp, carpetaTemporal, carpetaDelCd, aLaSalida };
