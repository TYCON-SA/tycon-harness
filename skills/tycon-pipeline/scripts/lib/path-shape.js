'use strict';
/**
 * path-shape.js — una ruta de Windows puede llegar escrita de tres formas; los portones miran UNA.
 *
 * EL PROBLEMA. En Windows la misma carpeta se escribe `C:\a\b` (la nativa), `C:/a/b` (la que escribe casi todo guion) y
 * `/c/a/b` (la de Git Bash, que es con lo que el asistente corre sus comandos). Con las dos primeras los portones dan el veredicto de siempre; con `/c/a/b`, cuatro
 * de ellos dejarían pasar lo que tienen que frenar. Para Node en Windows `/c/a/b` es `C:\c\a\b`: una carpeta que no
 * existe, fuera de cualquier repo — y un portón que no encuentra el repo no tiene nada que frenar.
 *
 * LA REGLA. Toda ruta que llega de afuera (el `file_path` y el `cwd` de un evento, el destino de una escritura por la
 * terminal) pasa por `nativePath()` ANTES de que la mire un portón. Una sola función: cada portón no vuelve a decidir
 * qué forma entiende. Lo guardado en disco también llega de afuera: pasa por `nativeRecord()`. Y para mirar una ruta con
 * una expresión regular, o mostrarla, `slashPath()`.
 *
 * Fuera de Windows no hace nada: `/c/a/b` ahí es una carpeta, no una unidad.
 *
 * Lo que resigna, a sabiendas: en Windows una carpeta de UNA letra en la raíz de la unidad actual (`\c\datos`) se lee
 * como la unidad `C:`. Es la lectura de Git Bash, y es la que usa quien escribe esa forma.
 */
const path = require('path');

/**
 * La ruta de Git Bash (ya normalizada) sin el `/proc/self/root` (o el de un proceso) del principio: es la raíz de Git
 * Bash. Sacar todos los prefijos de una pasada deja una ruta sin `.` ni `..`. La usan `nativePath` y `montajeDeGitBash`,
 * para que las dos lean igual `/proc/self/root/tmp/a` y `/tmp/a`.
 */
function sinRaizDeProc(s) {
  return s.replace(/^(?:\/proc\/(?:self|\d+)\/root)+(?=\/|$)/, '') || '/';
}

/**
 * La ruta en su forma nativa. Fuera de Windows, o si no es un texto con algo, la devuelve tal cual.
 * En Windows, además de `C:\…`, `C:/…` y `/c/…`, las otras formas que llegan a la misma unidad (medido con Git Bash):
 * el prefijo largo (`\\?\C:\…`, `\\.\C:\…`), el recurso administrativo de cualquier equipo (`\\localhost\c$\…`,
 * `//127.0.0.1/c$/…`) y la forma de Git Bash con `.`, `..` o barras repetidas (`/./c/…`, `///c/…`, `/tmp/../c/…`), que
 * bash colapsa antes de escribir.
 */
function nativePath(p, platform = process.platform) {
  if (platform !== 'win32' || typeof p !== 'string' || !p) return p;
  let s = p;
  // el prefijo largo: `\\?\C:\…`, `\\.\C:\…` y `\??\C:\…` son `C:\…`; `\\?\UNC\servidor\x` es `\\servidor\x`
  const largo = /^(?:[\\/]{2}[?.]|[\\/]\?\?)[\\/](?:([A-Za-z]:)([\s\S]*)|UNC[\\/]([\s\S]*))$/i.exec(s);
  if (largo) s = largo[1] ? `${largo[1]}${largo[2] || '\\'}` : `\\\\${largo[3]}`;
  // el recurso administrativo `\\equipo\c$\x` se lee como `C:\x`, también con barras repetidas, `.` y `..`: ninguna
  // lista de nombres alcanza para saber si `equipo` es esta máquina (su IP, `localhost.`, el nombre completo, 127.x)
  const red = /^[\\/]{2}([^\\/]+)((?:[\\/][\s\S]*)?)$/.exec(s);
  if (red) {
    const adm = /^\/([A-Za-z])\$(?:\/([\s\S]*))?$/.exec(require('path').posix.normalize(`/${red[2].split('\\').join('/')}`));
    if (adm) s = `${adm[1]}:\\${adm[2] || ''}`;
  }
  // la forma de Git Bash: una barra al principio (o tres o más: dos exactas son una ruta de red), con `.`, `..` y barras
  // repetidas colapsadas como las colapsa bash
  if (/^\//.test(s) && !/^\/\/[^/]/.test(s)) {
    s = require('path').posix.normalize(s.replace(/^\/+/, '/'));
    s = sinRaizDeProc(s);
  }
  // `/c/a/b`, `/cygdrive/c/a/b` y `/proc/cygdrive/c/a/b`: una barra, UNA letra, y otra barra o el final. `//servidor/x`
  // (red) no entra.
  const drive = /^[\\/](?:(?:proc[\\/])?cygdrive[\\/])?([A-Za-z])(?:[\\/]([\s\S]*))?$/.exec(s);
  const native = path.win32.normalize(drive ? `${drive[1]}:\\${drive[2] || ''}` : s);
  // la letra de la unidad, siempre en mayúscula: `c:/a/b` y `/c/a/b` son el mismo archivo y tienen que dar el mismo texto
  return native.replace(/^[a-z]:/, (unit) => unit.toUpperCase());
}

/**
 * El evento con sus rutas en forma nativa: la carpeta de trabajo y la ruta del archivo de la herramienta. No modifica
 * el evento que recibe; fuera de Windows (o sin nada que cambiar) devuelve el mismo objeto.
 */
function nativeEvent(event, platform = process.platform) {
  if (platform !== 'win32' || !event || typeof event !== 'object') return event;
  const out = Object.assign({}, event);
  if (typeof event.cwd === 'string') out.cwd = nativePath(event.cwd, platform);
  const input = event.tool_input;
  if (input && typeof input === 'object') {
    out.tool_input = Object.assign({}, input);
    for (const k of ['file_path', 'notebook_path']) if (typeof input[k] === 'string') out.tool_input[k] = nativePath(input[k], platform);
  }
  return out;
}

/**
 * La ruta nativa escrita con `/`, para mirarla con una expresión regular («¿es una prueba?», «¿está bajo `.advisors/`?»)
 * o mostrarla. Fuera de Windows cambia igual `\` por `/`: un registro puede traer una ruta escrita en una Windows. Sin
 * ruta, un texto vacío. Para comparar dos rutas están `samePath` e `isInside` (path-resolver.js).
 */
function slashPath(p, platform = process.platform) {
  return String(nativePath(p, platform) || '').split('\\').join('/');
}

/**
 * Una carpeta de Windows con unidad (`C:\…`) escrita con `/` (`C:/…`), para ponerla adentro de un comando que se vuelve a
 * leer como bash: sin comillas, bash toma cada `\` como escape y la ruta queda otra. Con `/` la leen igual bash, node y
 * los frenos. Cualquier otra (una de Mac o Linux, que empieza con `/`, o una relativa) queda como está, en cualquier
 * plataforma: no cambia la forma, sólo las barras de una que ya tiene su unidad.
 */
function driveSlashPath(p) {
  return typeof p === 'string' && /^[A-Za-z]:\\/.test(p) ? p.split('\\').join('/') : p;
}

// Las claves que guardan rutas en lo que el arnés escribe en disco: el marcador de una ejecución, la declaración del
// camino corto, las aperturas y cierres de `gates.log`, el registro de empujes y el de retrospectivas (`principal`).
const PATH_KEYS = new Set(['repoPath', 'storyPath', 'runDir', 'repo', 'cwd', 'allowedFiles', 'files', 'rutas', 'filesTouched', 'principal']);
// claves con un nombre común, que son una ruta sólo adentro de la suya: `{ fileEvents: [{ path }], mockup: { file } }`
const NESTED_PATH_KEYS = { fileEvents: 'path', mockup: 'file', capture: 'file', riesgoAlto: 'archivo' };
const ABSOLUTE = /^(?:[A-Za-z]:)?[\\/]/;

/**
 * Un registro guardado (`JSON.parse` de un archivo del estado) con sus rutas en forma nativa, en una copia. Sólo las
 * absolutas: una relativa es la ruta desde su repo y se compara como se guardó. Fuera de Windows devuelve el mismo objeto.
 */
function nativeRecord(record, platform = process.platform) {
  if (platform !== 'win32' || !record || typeof record !== 'object') return record;
  const one = (v) => (typeof v === 'string' && ABSOLUTE.test(v) ? nativePath(v, platform) : v);
  const walk = (v, inside) => {
    if (Array.isArray(v)) return v.map((x) => walk(x, inside));
    if (!v || typeof v !== 'object') return v;
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      const isPath = PATH_KEYS.has(k) || NESTED_PATH_KEYS[inside] === k;
      // las claves de `bases` son las raíces de los repos
      const key = inside === 'bases' ? one(k) : k;
      if (isPath && typeof x === 'string') out[key] = one(x);
      else if (isPath && Array.isArray(x)) out[key] = x.map((y) => (typeof y === 'string' ? one(y) : walk(y, k)));
      else out[key] = walk(x, k);
    }
    return out;
  };
  return walk(record, null);
}

/**
 * La consola del comando que se juzga: `Bash` (también la de Monitor y la de Codex) o `PowerShell`. En Windows las dos
 * leen distinto una ruta como `/tmp/a.js`: el bash de Git la abre en la carpeta temporal de la persona, y PowerShell en
 * `\\tmp\\a.js` de la unidad actual. La fija la entrada del freno de escrituras con la herramienta del evento.
 */
let consola = 'Bash';
function usarConsola(nombre) { consola = nombre === 'PowerShell' ? 'PowerShell' : 'Bash'; }

/**
 * La raíz de la instalación de Git for Windows (la carpeta de `bin\\bash.exe` o `usr\\bin\\bash.exe`), donde el bash de
 * Git monta su `/`. La busca `scripts/lib/git-bash.js` del arnés, sin lanzar ningún proceso; null si no está.
 */
// una por cada entorno que la busca (el bash de la variable, el PATH y las carpetas de instalación): las pruebas lo cambian
const raicesDeGit = new Map();
function raizDeGitBash() {
  const clave = ['CLAUDE_CODE_GIT_BASH_PATH', 'PATH', 'Path', 'ProgramW6432', 'ProgramFiles', 'LOCALAPPDATA'].map((n) => process.env[n] || '').join('\0');
  if (raicesDeGit.has(clave)) return raicesDeGit.get(clave);
  let raizDeGit = null;
  try {
    const { findGitBash } = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'git-bash.js'));
    const bash = findGitBash({ platform: 'win32' }).path;
    const m = bash && /^([\s\S]+?)[\\/](?:usr[\\/])?bin[\\/]bash(?:\.exe)?$/i.exec(bash);
    if (m) raizDeGit = m[1];
  } catch (_) { /* sin el buscador del arnés: los montajes de la instalación de Git no se leen */ }
  raicesDeGit.set(clave, raizDeGit);
  return raizDeGit;
}

/**
 * Dónde abre el bash de Git una ruta de su raíz que no es una unidad (`/tmp/a.js`, `/home/u/a.js`, `/usr/x`), o null.
 * `/tmp` es la carpeta temporal de la persona; lo demás cuelga de la instalación de Git, y `/bin` es `/usr/bin`. Los
 * montajes propios que una persona agrega a mano (`/etc/fstab` de Git) no se leen. Fuera de Windows, null.
 */
function montajeDeGitBash(p, platform = process.platform) {
  if (platform !== 'win32' || typeof p !== 'string' || !/^\/(?!\/)/.test(p)) return null;
  const s = sinRaizDeProc(path.posix.normalize(p));
  if (/^\/(?:[A-Za-z]|cygdrive|proc)(?:\/|$)/.test(s)) return null;   // una unidad: la lee nativePath
  const tmp = /^\/tmp(\/[\s\S]*)?$/i.exec(s);
  if (tmp) return path.win32.join(require('os').tmpdir(), tmp[1] || '');
  const raiz = raizDeGitBash();
  if (!raiz) return null;
  return path.win32.join(raiz, s.replace(/^\/bin(?=\/|$)/i, '/usr/bin'));
}

/**
 * Las rutas en que puede estar en el disco el guion `valor`, nombrado desde la carpeta `base`, en el orden en que las
 * abre la consola del comando: la de Git Bash y la de Windows pueden ser dos archivos distintos. Las dos se ofrecen, y
 * quien busca toma la primera que existe: un bash puede correr adentro de PowerShell, y al revés. `base` puede venir en
 * la forma de Git Bash sin unidad (`\\tmp` tras `cd /tmp`, `\\` tras `cd /`): la ruta se arma con barras, como bash.
 * Fuera de Windows, la ruta de siempre.
 */
function formasDelGuion(valor, base, platform = process.platform) {
  const v = String(valor);
  if (platform !== 'win32') return [path.isAbsolute(v) ? v : `${base}${path.sep}${v}`];
  if (/^[A-Za-z]:[\\/]/.test(v)) return [v];   // con la letra del disco, la misma desde cualquier carpeta
  const deBash = /^[\\/](?![\\/])/.test(String(base)) && !/^[\\/]/.test(v);
  const escrita = /^[\\/]/.test(v) ? v : deBash ? `${String(base).split('\\').join('/').replace(/\/$/, '')}/${v}` : null;
  if (escrita === null) return [path.win32.isAbsolute(v) ? v : `${base}${path.sep}${v}`];
  const unidad = nativePath(escrita, platform);
  // una ruta escrita con `\` no es de los montajes: bash se la pasa tal cual al programa, y Windows la lee en la unidad
  const montada = v.includes('\\') ? null : montajeDeGitBash(escrita.split('\\').join('/'), platform);
  const formas = montada ? (consola === 'PowerShell' ? [unidad, montada] : [montada, unidad]) : [unidad];
  return [...new Set(formas)];
}

/**
 * La ruta real del guion `valor`, nombrado desde la carpeta `base`: la primera de sus formas (`formasDelGuion`) que
 * `real` encuentra en el disco (`real` devuelve la ruta real o null), o null. `~/x` es la casa de la persona.
 */
function guionEnDisco(valor, base, real) {
  if (String(valor).startsWith('~/')) return real(require('os').homedir() + String(valor).slice(1));
  for (const forma of formasDelGuion(valor, base)) {
    const r = real(forma);
    if (r !== null) return r;
  }
  return null;
}

/**
 * Las lecturas de una ruta escrita en un comando, sin las comillas pegadas a la palabra (`wt-"a"` es `wt-a`). Fuera de
 * Windows, una: la de bash, donde `\` escapa (`wt\-a` es `wt-a`). En Windows `\` separa para PowerShell y escapa para
 * el bash de Git: las dos, primero la que separa. Quien frena por una ruta mira todas. En la segunda, `\$` y `` \` ``
 * quedan escritos: son un nombre, no una variable.
 */
function lecturasDeLaRuta(raw, platform = process.platform) {
  const sinComillas = String(raw).replace(/["']/g, '');
  if (platform !== 'win32') return [sinComillas.replace(/\\(.)/g, '$1')];
  const deBash = sinComillas.replace(/\\([^$`])/g, '$1');
  return deBash === sinComillas ? [sinComillas] : [sinComillas, deBash];
}

module.exports = { nativePath, nativeEvent, slashPath, driveSlashPath, nativeRecord,montajeDeGitBash, formasDelGuion, guionEnDisco, usarConsola, lecturasDeLaRuta };
