'use strict';
/**
 * save-brake.js — el freno de guardar: dentro de una corrida o de un camino rápido (el carril firmado de `marker.js
 * adhoc set`), la persona aprueba lo que sale hacia el equipo, no cada commit. El commit y el empuje de la rama de
 * trabajo son del agente: no preguntan. El pedido (crearlo, mergearlo o pasar un borrador a listo) y el empuje a una
 * rama compartida (`main`, `master`, `dev`, `release/*`) preguntan en la ventana de permiso, y en una corrida, además,
 * frenan si el paso «Preparar el pull request» no cerró o si el código ya no es el de su foto, y la pregunta trae la
 * evidencia. El borrador es la excepción: antes de «Preparar» pregunta sin frenar, porque un borrador no se puede
 * mergear, y pasarlo a listo sí pide el paso. Lo llama
 * `on-pre-commit.js` en cada comando de consola; en una pestaña que no pide permisos (la ventana se aprobaría sola) guarda
 * sin preguntar y lo dice en pantalla, y los frenos frenan igual. No hay firma ni constancia del ok: la constancia es el
 * pedido, que lleva la firma del dueño sólo si cambia un archivo que el inventario marca con «sign_on_change»
 * (scripts/ci/controls-from-base.json) o si afloja un control.
 *
 *   · comandosQueGuardan  los `git commit`, `git push` y los pedidos que se crean o se mergean (los comandos con `pr`
 *                         que declaran los conectores de plataforma en `rawCommands`) de verdad del comando, con su repo;
 *                         el pedido que su conector reconoce como borrador (`draftOptions`) sale con `borrador`, y el
 *                         comando que pasa un borrador a listo (`readyCommands`) es un pedido más, con `listo`.
 *                         La lectura del borrador es estricta: al crear, es borrador sólo lo escrito claro (la opción
 *                         sola o un «sí», sin que pueda ser el valor de otra opción ni que algo después la pise); al
 *                         marcar listo, cualquier duda cuenta como listo. Los que no se pueden leer (una variable, una
 *                         carpeta que no se sabe, un programa que corre git por su cuenta) salen como `opaco`;
 *   · leerComando         lo mismo y las dudas: lo que no se lee con certeza, guarde o no (un comando en una variable,
 *                         un shell que lee de la entrada, una función o un alias que no está en la copia del shell de
 *                         la sesión, un subcomando que no es de git, más de cuatro niveles, una ruta que no se
 *                         entiende, una comilla o un heredoc sin cerrar, un programa con lo que el shell expande, un
 *                         programa que no se encuentra y dice commit, push o pr). Los alias y las funciones de la copia
 *                         del shell (`~/.claude/shell-snapshots`) se leen como lo que corren. Los comentarios y los
 *                         heredocs con comillas no corren: se sacan antes de leer. Las redirecciones de la salida no
 *                         son una duda. Durante una corrida, una duda pregunta;
 *   · decidir             null (pasa), `{ aviso }` (pasa y lo dice en pantalla), `{ pregunta }` (el texto de la ventana)
 *                         o `{ texto }` (no guarda: un pedido sin preparar o con el código cambiado, o un camino rápido
 *                         al que le faltan los revisores y el pase, o la maqueta y la captura de su pantalla). Sin una
 *                         corrida ni un camino rápido abierto, sólo el `git push` que se lee pregunta (`decidirFuera`):
 *                         el commit, el pedido y las dudas pasan, y un comando que no nombra `push` no se lee.
 *
 * Ninguna frase, opción ni variable saltea la ventana. El texto nombra la forma (`git push`, `… pr create`…) y el repo,
 * nunca el comando: un comando puede traer una credencial.
 *
 * Lo que no ve (lo dice guides/owner-signatures.md): un guion o un programa que guarda sin nombrar git en el comando
 * (un archivo de guion corrido por su nombre, un programa que lee el comando de un archivo), los alias propios del
 * programa de la plataforma, los comandos de pedido que no lo crean, ni lo mergean ni lo pasan a listo (la API,
 * también la que pasa un borrador a listo; cambiarlo), un borrador que pasa a listo por un camino que su conector no
 * declara, y los commits que hacen `merge`, `cherry-pick`, `revert`, `am` o `commit-tree`. Un conector que no declara
 * su borrador no tiene borrador para el freno: su pedido frena antes de «Preparar», como cualquier otro. Al marcar
 * listo o mergear, lo empujado se mide en la rama de seguimiento de la rama actual: un pedido de otra rama, o una rama
 * remota que cambió desde otra máquina sin traerla, no se ve.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const SO = () => require('./save-ok.js');

// ── el lector del shell ─────────────────────────────────────────────────────────────────────────────────────────────
//
// El comando lo lee el lector común (`leerComando` de scripts/lib/shell-parse.js): qué corre, con qué palabras y por
// dónde llega a correr (una sustitución, `bash -c`, `eval`, `xargs`, `find -exec`, lo que un shell lee por la entrada o de
// un heredoc, un guion escrito y corrido en el mismo comando), qué es texto (un heredoc a un archivo, lo que imprime un
// echo) y lo que no se pudo leer. Lo que el lector común no mira, y este freno sí, sigue acá: el disco (si la carpeta de
// un `cd` existe, y entonces el `cd` no falla), los alias y las funciones de la copia del shell de la sesión, los alias de
// git y las variables de git que el comando exporta.
let lectorComun = null;
const SP = () => lectorComun || (lectorComun = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'shell-parse.js')));

// una palabra que el lector común no supo armar (una variable que no se sabe, lo que imprime otro comando): el freno la
// trata como una palabra con una sustitución, que no se lee
const NO_SE_SABE = '$(…)';
// Las palabras de un texto de shell con las comillas sacadas (el valor de un alias o de una variable de la copia del
// shell, el de un alias de git, una asignación), como las parte el lector común.
function palabrasDelShell(texto) { return SP().tokens(String(texto)); }
// El nombre de un programa como lo busca el sistema: sin carpeta, en minúsculas y sin la extensión de Windows (ni el `=`
// con que zsh lo cambia por su ruta).
const normal = (w) => String(w).replace(/^=/, '').replace(/^.*[\\/]/, '').toLowerCase().replace(/\.(exe|cmd|bat|com)$/, '');
const conVariable = (w) => /[$`]/.test(w);
// el programa sale de una variable o de una sustitución: no se sabe qué corre (`$HOME/bin/x` sí: corre `x`)
const programaVariable = (w) => /\$\(|`/.test(w) || /\$/.test(String(w).replace(/^.*[\\/]/, ''));
// una ruta de Windows sin barras: el shell se las comió (`C:\Git\git.exe` sin comillas)
const rutaSinBarras = (w) => /^[A-Za-z]:[^\\/]/.test(w);
const ASIGNACION = /^[A-Za-z_]\w*=/;

const SHELLS = /^(?:ba|z|da|k|mk|a|fi|tc|c)?sh$/;
// los programas que muestran o buscan texto: nombrar git en sus argumentos no lo corre
const INOFENSIVOS = new Set(['echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'cat', 'head', 'tail', 'less', 'more', 'man',
  'which', 'type', 'whatis', 'apropos', 'tldr', 'test', '[', 'true', 'false', 'wc', 'sort', 'uniq', 'jq', 'git']);
// las variables del ambiente que cambian el repo de git, o lo que corre
const GIT_REPO = ['GIT_DIR', 'GIT_WORK_TREE'];
// (la casa y la configuración global cambian los alias)
const GIT_OPACAS = ['GIT_COMMON_DIR', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT', 'GIT_EXEC_PATH', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM',
  'GIT_CONFIG_NOSYSTEM', 'HOME', 'XDG_CONFIG_HOME'];
// las que hacen que hasta un git que sólo mira corra un programa o escriba un archivo: el paginador, el diff externo, el
// ssh, el editor, el que pide la clave, la traza a un archivo, otro índice u otros objetos. `GIT_PAGER=cat` no corre nada,
// y una traza a la salida de errores (`GIT_TRACE=1`) no escribe un archivo; `GIT_TERMINAL_PROMPT` y las demás no corren
const GIT_CORREN = /^(GIT_(EXTERNAL_DIFF|PAGER|SSH|SSH_COMMAND|ASKPASS|EDITOR|SEQUENCE_EDITOR|PROXY_COMMAND|TEMPLATE_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|TRACE\w*)|PAGER|SSH_ASKPASS|LESSOPEN|LESSCLOSE)$/;
const variableQueCorre = (nombre, valor) => GIT_CORREN.test(nombre)
  && !(/^(GIT_)?PAGER$/.test(nombre) && ['', 'cat'].includes(String(valor).trim()))
  && !(/^GIT_TRACE/.test(nombre) && /^(|[0-9]|true|false|yes|no)$/i.test(String(valor).trim()));

// las opciones largas de un shell que llevan valor aparte
const SHELL_CON_VALOR = new Set(['--rcfile', '--init-file']);
// El texto que corre un shell con `-c` (o `-lc`, `-ec`…): la primera palabra que no es opción. Null sin `-c`.
function scriptDelShell(ps) {
  let conC = false;
  for (let i = 1; i < ps.length; i++) {
    const x = ps[i];
    if (/^[-+][oO]$/.test(x) || SHELL_CON_VALOR.has(x)) { i += 1; continue; }
    if (/^-[a-zA-Z]+$/.test(x)) { if (x.includes('c')) conC = true; continue; }
    if (x.startsWith('--')) continue;
    return conC ? x : null;
  }
  return null;
}

// ¿Un shell sin `-c` lee su guion de la entrada (un tubo, `<<<`, un heredoc, `-s`)? Con un archivo de guion, no.
function leeDeLaEntrada(ps) {
  for (let i = 1; i < ps.length; i++) {
    const x = ps[i];
    if (/^\d*(<<?<?|>>?|&>)/.test(x)) { if (/^\d*(<<?<?|>>?|&>)$/.test(x)) i += 1; continue; }
    if (/^[-+][oO]$/.test(x) || SHELL_CON_VALOR.has(x)) { i += 1; continue; }
    if (/^-[a-zA-Z]+$/.test(x)) { if (x.includes('s')) return true; continue; }
    // `-` y `/dev/stdin` son la entrada
    if (x === '-' || x === '/dev/stdin') return true;
    if (x.startsWith('--')) continue;
    return false;
  }
  return true;
}

// El comando que recibe el guion que corre un shell, después de su `--` (`bash smoke-run.sh … -- bash -c '…'`), escrito
// de nuevo con sus comillas. Null sin guion o sin `--`, si una de sus palabras no se sabe, o si lo que el guion recibe
// antes de su `--` trae un `-c` o nombra un guardado (`bash retry.sh -c 'git push' -- 3`): no es de lo que va después y
// nadie lo leyó.
const CON_C = /^-[a-zA-Z]*c[a-zA-Z]*$/;
function comandoDelGuion(ps) {
  if (leeDeLaEntrada(ps)) return null;
  const corte = ps.indexOf('--', ps.findIndex((x, i) => i > 0 && !/^[-+]/.test(x)) + 1);
  if (corte < 0) return null;
  const [antes, cola] = [ps.slice(1, corte), ps.slice(corte + 1)];
  if (antes.some((x) => CON_C.test(x)) || nombraUnGuardado(antes)) return null;
  return cola.length && !cola.includes(NO_SE_SABE) ? cola.map(citar).join(' ') : null;
}

const casa = () => process.env.HOME || os.homedir();
// una ruta escrita, con la tilde de la casa resuelta; null si sale de una variable o de otra casa
// En Windows, la forma de Git Bash (`/c/a/b`, `/tmp/a`) pasa a la nativa: para Node `/c/a/b` es `C:\c\a\b`, una carpeta
// que no existe, y un `cd` a ella dejaba el empuje en la carpeta de la sesión y un `git -C` sin medir (T-1466)
function rutaEscrita(p, plataforma = process.platform) {
  if (conVariable(p)) return null;
  const nativa = (r) => {
    if (plataforma !== 'win32') return r;
    const forma = require('./path-shape.js');
    return forma.montajeDeGitBash(r, plataforma) || forma.nativePath(r, plataforma);
  };
  // la casa puede llegar con la forma del bash de Git (`HOME=/c/Users/x`)
  if (p === '~') return nativa(casa());
  if (p.startsWith('~/')) return path.join(nativa(casa()), p.slice(2));
  if (p.startsWith('~')) return null;
  return nativa(p);
}

const esCarpeta = (p) => { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } };
// `cd`/`pushd`: la carpeta nueva reemplaza a la de partida si existe; si no existe, el `cd` falla y quedan las dos
// posibles. La que no se puede leer deja opaco lo que sigue
function moverCarpeta(ctx, ps) {
  const destino = ps.slice(1).find((x) => !/^-[LPe@]+$/.test(x));
  const r = destino === undefined ? casa() : destino === '-' || /^[+-]\d+$/.test(destino) ? null : rutaEscrita(destino);
  if (r === null) { ctx.cdOpaco = true; return; }
  ctx.dirs = [...new Set(ctx.dirs.flatMap((d) => { const x = path.resolve(d, r); return esCarpeta(x) ? [x] : [d, x]; }))];
}

// Una variable de git en el ambiente del comando que sigue: exportada (`export`, `declare -x`, `set -a`), o una que el
// ambiente ya trae. La asignación suelta de una que no está en el ambiente queda en el shell y no le llega a git.
function anotarVariable(ctx, asignacion, exportada) {
  const i = asignacion.indexOf('=');
  const nombre = asignacion.slice(0, i);
  if (!GIT_REPO.includes(nombre) && !GIT_OPACAS.includes(nombre) && !GIT_CORREN.test(nombre)) return;
  const valor = asignacion.slice(i + 1);
  if (exportada || ctx.exportarTodo || nombre in ctx.vars || nombre in process.env) ctx.vars[nombre] = valor;
  else ctx.locales[nombre] = valor;
}
// `export NOMBRE`: la variable del shell pasa al ambiente
function exportar(ctx, nombre) {
  if (Object.prototype.hasOwnProperty.call(ctx.locales, nombre)) ctx.vars[nombre] = ctx.locales[nombre];
}

// los intérpretes que corren un programa recibido por la entrada (un heredoc)
const INTERPRETES = /^(python[\d.]*|pypy[\d.]*|node|nodejs|deno|bun|ruby|irb|perl|php|lua|tclsh|osascript|pwsh|powershell|rscript|swift|groovy|jshell|ts-node|tsx)$/;
// los nombres que el shell entiende sin buscarlos en el PATH
const DEL_SHELL = new Set(['cd', 'chdir', 'pushd', 'popd', 'dirs', 'echo', 'printf', 'print', 'read', 'set', 'unset', 'export', 'source', '.', 'type', 'test',
  '[', '[[', 'local', 'declare', 'typeset', 'readonly', 'return', 'exit', 'shift', 'trap', 'wait', 'kill', 'jobs', 'fg', 'bg', 'disown', 'pwd',
  'umask', 'ulimit', 'hash', 'rehash', 'history', 'fc', 'let', 'true', 'false', ':', 'getopts', 'break', 'continue', 'alias', 'unalias', 'setopt',
  'unsetopt', 'autoload', 'whence', 'where', 'which', 'emulate', 'zmodload', 'bindkey', 'compdef', 'eval', 'exec', 'command', 'builtin',
  'times', 'shopt', 'complete', 'compgen', 'enable', 'help', 'mapfile', 'readarray', 'caller', 'bind', 'functions', 'fi', 'done', 'esac',
  'case', 'for', 'select', 'function', 'coproc', 'vared', 'zstyle', 'zle', 'integer', 'float', 'repeat', 'zparseopts', 'zformat']);
// ¿Un nombre de programa que no se encuentra: ni del shell, ni en el PATH del hook ni en el que exporta la copia del
// shell de la sesión? Una ruta no se busca: se mira si existe.
const enElPath = new Map();
function estaEn(w, carpetas) {
  const clave = `${w}\0${carpetas.join(path.delimiter)}`;
  if (!enElPath.has(clave)) {
    const exts = process.platform === 'win32' ? ['', ...String(process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';')] : [''];
    enElPath.set(clave, carpetas.some((d) => exts.some((e) => { try { fs.accessSync(path.join(d, w + e), fs.constants.X_OK); return true; } catch (_) { return false; } })));
  }
  return enElPath.get(clave);
}
const enElPathDelHook = (w) => /[\\/]/.test(w) || DEL_SHELL.has(w) || estaEn(w, String(process.env.PATH || '').split(path.delimiter).filter(Boolean));
function noSeEncuentra(w, home, dir) {
  if (/[\\/]/.test(w)) return !fs.existsSync(path.resolve(dir || '.', w.replace(/^~(?=[\\/])/, home || casa())));
  return !enElPathDelHook(w) && !estaEn(w, copiaDelShell(home).rutas);
}

// Las copias del shell que deja Claude Code (`~/.claude/shell-snapshots`): los alias, las funciones y el PATH que la
// sesión trae al correr cada comando. No se sabe cuál es la de esta sesión, así que se leen todas: un nombre que dos
// copias definen distinto queda en null (no se sabe qué corre). `ilegible`: una copia que existe y no se pudo leer.
const copias = new Map();
function copiaDelShell(home) {
  const dir = path.join(home || casa(), '.claude', 'shell-snapshots');
  if (copias.has(dir)) return copias.get(dir);
  const out = { alias: new Map(), funciones: new Map(), rutas: [], ilegible: false };
  copias.set(dir, out);
  let archivos;
  try { archivos = fs.readdirSync(dir).filter((f) => /^snapshot-.*\.sh$/.test(f)).map((f) => path.join(dir, f)); } catch (e) {
    if (e.code !== 'ENOENT') out.ilegible = true;
    return out;
  }
  const anotar = (mapa, nombre, valor) => { if (!mapa.has(nombre)) mapa.set(nombre, valor); else if (mapa.get(nombre) !== valor) mapa.set(nombre, null); };
  // muchas copias tienen el mismo texto (105 copias, 32 textos distintos en la Mac mini, T-1212): uno ya leído anota lo
  // mismo otra vez, así que se lee una vez
  const vistos = new Set();
  for (const archivo of archivos) {
    let txt;
    try { txt = fs.readFileSync(archivo, 'utf8'); } catch (_) { out.ilegible = true; continue; }
    if (vistos.has(txt)) continue;
    vistos.add(txt);
    const lineas = txt.split('\n');
    for (let i = 0; i < lineas.length; i++) {
      const a = /^alias (?:-- )?([^=\s]+)=(.*)$/.exec(lineas[i]);
      if (a) { anotar(out.alias, a[1], palabrasDelShell(a[2]).join(' ')); continue; }
      const p = /^export PATH=(.*)$/.exec(lineas[i]);
      if (p) { out.rutas.push(...palabrasDelShell(p[1]).join('').split(':')); continue; }
      // `nombre () {` y el cuerpo hasta la llave sola que la cierra
      const f = /^([\w.:+@%-]+) \(\) (\{)?\s*$/.exec(lineas[i]);
      if (!f) continue;
      let j = i + 1;
      if (!f[2] && (lineas[j] || '').trim() === '{') j += 1;
      const cuerpo = [];
      for (; j < lineas.length && lineas[j] !== '}'; j++) cuerpo.push(lineas[j]);
      anotar(out.funciones, f[1], cuerpo.join('\n'));
      i = j;
    }
  }
  out.rutas = [...new Set(out.rutas.filter((r) => path.isAbsolute(r)))];
  return out;
}
// una palabra entre comillas simples, para volver a armar un texto de shell
const citar = (w) => `'${String(w).replace(/'/g, `'\\''`)}'`;
const citarAsignacion = (a) => { const i = a.indexOf('='); return `${a.slice(0, i)}=${citar(a.slice(i + 1))}`; };
// el cuerpo de una función con sus argumentos en lugar de `$@`, `$*` y `$1`…`$9`
function conArgumentos(cuerpo, nombre, args) {
  const a = args.map(citar);
  return cuerpo.replace(/"\$[@*]"|\$[@*]/g, a.join(' ')).replace(/"\$(\d)"|\$(\d)/g, (_, x, y) => {
    const n = Number(x === undefined ? y : x);
    return n === 0 ? citar(nombre) : (a[n - 1] === undefined ? "''" : a[n - 1]);
  });
}

// el contexto del shell en una carpeta: las carpetas posibles, las variables de git del ambiente y las del shell
// `pila`: las carpetas que `pushd` dejó para que `popd` vuelva. `movidas`: los cambios de carpeta que el lector siguió
// dentro de otro texto (`bash -c`, `eval`, un alias): se comparte entre las copias, como `dudas`
const nuevoCtx = (dirs, dudas, home) => ({ dirs, cdOpaco: false, vars: {}, locales: {}, exportarTodo: false, dudas, home, expandidos: [], pila: [], movidas: [] });
// lo que hereda un subshell, una sustitución u otro shell: sus cambios no vuelven (las dudas, sí)
const copiar = (ctx) => ({ ...ctx, dirs: [...ctx.dirs], vars: { ...ctx.vars }, locales: { ...ctx.locales }, pila: (ctx.pila || []).map((d) => [...d]) });
function volver(ctx, previo) {
  for (const k of ['dirs', 'cdOpaco', 'vars', 'locales', 'exportarTodo', 'pila']) ctx[k] = previo[k];
}

// `xargs` corre el comando que le sigue con palabras de la entrada: el freno mira el de adentro (el lector lo sigue), no a
// `xargs`. Los demás que lanzan otro comando (`watch`, `find -exec`, `su -c`, `trap`) los mira el freno como hoy (un
// programa que nombra un guardado es un comando que no se puede leer); lo que el lector sigue adentro de ellos el freno no
// lo lee, como hoy
const LANZAN = { xargs: 'xargs' };
// (tampoco lo que un shell lee de su entrada: es una duda)
const ADENTRO_DE_OTRO = new Set(['find -exec', 'watch', 'su -c', 'trap', 'entrada', 'heredoc',
  // un alias del shell o de git: el freno lee el comando como se escribió y los alias por su cuenta, como hoy
  'alias', 'git alias']);
// los programas que corren un texto como comando: un empuje escrito en ese texto es un empuje que no se lee (T-1906)
const CORREN_SU_TEXTO = new Set(['watch', 'find', 'su', 'trap']);
// el código de un programa (`node -e`, `python3 -c`, `perl -e`) que puede correr comandos: el freno lo mira por su cuenta
// (opaco si dice guardar), como hoy; la duda del lector no cuenta
const CORRE_COMANDOS_EN_SU_CODIGO = /^el código de \S+ puede correr comandos de shell$/;
// los envoltorios que corren el programa en otra carpeta (`env -C dir`, `sudo -D dir`, `chroot dir`): como hoy, la carpeta
// de lo que corre no es la del shell y el comando queda opaco
const CAMBIAN_LA_CARPETA = { env: ['-C', '--chdir'], sudo: ['-D', '--chdir'], doas: [], chroot: null };
const corrioEnOtraCarpeta = (c) => {
  const crudas = Array.isArray(c.crudas) ? c.crudas : [];
  const delante = crudas.slice(0, Math.max(0, crudas.length - (c.palabras || []).length)).map((w) => sinComillas(String(w)));
  let prog = null;
  for (const x of delante) {
    const nombre = normal(x);
    if (Object.prototype.hasOwnProperty.call(CAMBIAN_LA_CARPETA, nombre) && !x.startsWith('-')) {
      prog = nombre;
      if (CAMBIAN_LA_CARPETA[nombre] === null) return true;
      continue;
    }
    const opciones = prog ? CAMBIAN_LA_CARPETA[prog] || [] : [];
    if (opciones.some((o) => x === o || x.startsWith(`${o}=`) || (!o.startsWith('--') && (x.startsWith(o) || (/^-[A-Za-z]+$/.test(x) && x.includes(o.slice(1))))))) return true;
  }
  return false;
};
// las redirecciones que escriben (`>`, `>>`, `&>`, `2>`): las demás escrituras del lector son de un programa
const POR_REDIRECCION = /^[&\d]*[<>]/;
// la definición de una función (`f() {`, `function f`) al comienzo de un comando, fuera de comillas
const CAMBIA_UN_NOMBRE_ZSH = /(^|[;&|\n({\s]|\b(?:then|do|else))(?:functions|commands|aliases|galiases|saliases|builtins|dis_functions|dis_aliases|dis_builtins)\[/g;
const DEFINE_FUNCION = /(^|[;&|\n({]|\b(?:then|do|else))\s*(?:function\s+[^\s(){};&|]+|[\w.:-]+\s*\(\s*\))/g;
// un subshell o un grupo (`( … )`, `{ …; }`) que empieza cambiando de carpeta, fuera de comillas
const GRUPO_QUE_MUEVE = /(^|[;&|\n]|\b(?:then|do|else))\s*[({]\s*(?:cd|chdir|pushd|popd)(?:\s|$|\))/g;

/**
 * Las posiciones del texto que lee el shell de afuera: fuera de comillas, de sustituciones (`$( … )`, `` `…` ``) y de
 * comentarios. Sigue las comillas de adentro de una sustitución, aunque esté entre comillas dobles (`"$(grep "a|b")"`).
 */
function alNivelDeArriba(texto) {
  return recorrerNiveles(texto).arriba;
}

function recorrerNiveles(texto) {
  const s = String(texto);
  const arriba = new Array(s.length + 1).fill(false);
  const corre = new Array(s.length + 1).fill(false);
  const pila = [];
  let hondo = 0;
  const tope = () => pila[pila.length - 1];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const q = tope();
    if (q === "'") { if (c === "'") pila.pop(); continue; }
    // `$'…'`: la barra escapa, también una comilla (`$'a\'b'` es un solo texto)
    if (q === "$'") { if (c === '\\') i++; else if (c === "'") pila.pop(); continue; }
    if (q === '`') { if (c === '\\') i++; else if (c === '`') pila.pop(); continue; }
    if (q === '"') {
      if (c === '\\') i++;
      else if (c === '"') pila.pop();
      else if (c === '$' && s[i + 1] === '(') { pila.push('$('); i++; } else if (c === '`') pila.push('`');
      continue;
    }
    // arriba, o dentro de una sustitución o de un paréntesis suyo
    if (c === '\\') { i++; continue; }
    if (c === '#' && (i === 0 || /[\s;&|()]/.test(s[i - 1]))) { while (i < s.length && s[i] !== '\n') i++; i--; continue; }
    if (c === "'" || c === '"' || c === '`') { pila.push(c); continue; }
    if (c === '$' && s[i + 1] === "'") { pila.push("$'"); i++; continue; }
    if (c === '$' && s[i + 1] === '(') { pila.push('$('); i++; continue; }
    if (q && c === '(') { pila.push('('); continue; }
    if (q && c === ')') { pila.pop(); continue; }
    if (!q) arriba[i] = true;
    corre[i] = true;
    hondo = Math.max(hondo, pila.filter((x) => x === '$(' || x === '`').length);
  }
  return { arriba: (i) => arriba[i] === true, corre: (i) => corre[i] === true, abierto: pila.length > 0, hondo };
}

// ¿Define una función o cambia en zsh qué corre un nombre, en lo que corre (arriba o en una sustitución)?
const defineUnNombre = (texto) => fueraDeComillas(texto, DEFINE_FUNCION, 'corre') || fueraDeComillas(texto, CAMBIA_UN_NOMBRE_ZSH, 'corre');

// ¿Hay, en lo que lee el shell de afuera (sin comillas, sustituciones, comentarios ni cuerpos de heredoc), algo de la
// forma `re`?
function fueraDeComillas(texto0, re, nivel = 'arriba') {
  let texto;
  try { texto = SP().sinHeredocs(texto0); } catch (_) { texto = texto0; }
  const arriba = recorrerNiveles(texto)[nivel];
  re.lastIndex = 0;
  for (let m = re.exec(texto); m; m = re.exec(texto)) {
    const i = m.index + m[1].length;
    if (i === texto.length || arriba(i)) return true;
    if (m[0].length === 0) re.lastIndex += 1;
  }
  return false;
}

/**
 * Cada comando de verdad del texto, en orden y con lo que el shell sabe al correrlo: `cuerpo(ps, cmd, ctx)`, con
 * `ctx.dirs` (las carpetas posibles), `ctx.cdOpaco` (una carpeta que no se puede leer), `ctx.vars` (las variables de git
 * del ambiente), `ctx.xargs` (el comando lo corre `xargs`, con palabras que llegan por la entrada) y `ctx.archivos` (los
 * que escribe por una redirección). Qué comandos corren y dónde empieza y termina cada palabra lo dice el lector común
 * (scripts/lib/shell-parse.js, `leerComando`); cada palabra le llega al freno como se escribió, sin sus comillas (una
 * variable, `~` o una llave, como hoy). El freno agrega la carpeta mirando el disco (y la de cada subshell, que al
 * cerrarse vuelve a la de antes), las variables de git exportadas y los alias y las funciones de la copia del shell, que
 * se leen como lo que corren, hasta cuatro niveles. No lee lo que corre en otra máquina (`ssh`), el código de PowerShell,
 * un guion que el mismo comando escribe y corre, ni lo que corren `watch`, `find -exec`, `su -c`, `trap`, un shell por su
 * entrada o el cuerpo de un heredoc. Lo que no se puede leer con certeza (lo que el lector común no pudo leer, un
 * programa que sale de una variable, un shell que lee de su entrada, una función o un alias definidos en el comando, una
 * comilla o un heredoc sin cerrar, un heredoc sin comillas que corre algo, más de cuatro niveles, una ruta de Windows sin
 * barras) lo suma a `ctx.dudas`, guarde o no.
 */
function porComando(command, cuerpo, depth = 0, ctx = nuevoCtx([process.cwd()], [])) {
  const dudar = () => { if (ctx.dudas) ctx.dudas.push(depth); };
  const texto = String(command || '');
  const leido = sinCorrerCuerpos(texto);
  let r;
  try {
    r = SP().leerComando(leido, { cwd: ctx.dirs.length === 1 && !ctx.cdOpaco ? ctx.dirs[0] : null, home: ctx.home || casa(), env: {} });
  } catch (_) { dudar(); return; }
  // el programa cuya carpeta sale de una variable pero cuyo nombre se ve (`$HOME/bin/x`, `"$D/x.sh"`) corre `x`: no es
  // una duda. Lo que corre PowerShell (`pwsh -Command '…'`) no es de bash: se mira el `pwsh` que lo lanza
  // (y lo que sale sólo de leer un guion escrito y corrido, que el freno no lee)
  const conNombre = new Map();
  const noCuentan = new Set(r.dudasDeLoEscrito || []);
  const siCuentan = new Set();
  // lo que corre PowerShell no lo lee el freno: tampoco un texto suyo que no se sabe
  noCuentan.add('el texto que corre pwsh no se sabe');
  // un `<<` que puede no ser un heredoc: el lector lee las dos formas y da los comandos de las dos, así que no se pierde
  // ninguno; los heredocs que el freno no puede emparejar los dice él (abajo), como hoy
  noCuentan.add('un << que puede no ser un heredoc: el comando se leyó de las dos formas');
  // una etapa de tubería sin palabras ni sustituciones (`… | x=1`): no corre ningún programa que pueda guardar
  noCuentan.add('la etapa que recibe por la tubería no tiene programa');
  for (const c of r.comandos.slice(0, r.comandosDeArriba)) {
    const propias = comoSeEscribio(c, c.palabras.map((w) => (w === null ? NO_SE_SABE : w)));
    // el programa en una carpeta que sale de una variable (`$D/bin/git`): el lector pone un patrón en lugar de la
    // variable; el freno lo mira como se escribió, como hoy
    if (propias && c.palabras.length && typeof c.palabras[0] === 'string' && /[*?[{]/.test(c.palabras[0])) {
      const escrita = sinComillas(c.crudaDe[0]);
      if (escrita && !/[*?[{]/.test(escrita)) conNombre.set(c, escrita);
    }
    if (c.programa !== null || !propias || !c.crudas.length) continue;
    const cruda = c.crudaDe[0];
    const duda = `un programa que no se sabe (${cruda})`;
    if (c.via === 'pwsh') noCuentan.add(duda);
    else if (!programaVariable(propias[0])) { conNombre.set(c, propias[0]); noCuentan.add(duda); }
    else siCuentan.add(duda);
  }
  for (const d of siCuentan) noCuentan.delete(d);
  // las dudas del lector que quedan: las de un texto que corre `bash -c` o `eval` las saca el freno si lo lee como hoy
  const pendientes = r.dudas.filter((d) => !noCuentan.has(d) && !CORRE_COMANDOS_EN_SU_CODIGO.test(d));
  const quitarDuda = (d) => { const i = pendientes.indexOf(d); if (i < 0) return false; pendientes.splice(i, 1); return true; };
  // la definición de una función: lo que corre al llamarla no se lee (tampoco la de zsh que cambia qué corre un nombre:
  // `functions[g]=…`, `commands[git]=…`, `aliases[g]=…`). También adentro de una sustitución; la de un texto que corre
  // `bash -c` o `eval` se mira con su comando, abajo.
  if (defineUnNombre(texto)) dudar();
  // una comilla o una sustitución que no se cierra, o un heredoc sin comillas que corre algo (`$(…)`, `` `…` ``): como
  // hoy, no se lee con certeza
  let sinCuerpos = texto;
  try { sinCuerpos = SP().sinHeredocs(texto); } catch (_) { dudar(); }
  // (y, como hoy, más de cuatro sustituciones una dentro de otra)
  const niveles = recorrerNiveles(sinCuerpos);
  if (niveles.abierto || niveles.hondo > 4) dudar();
  try {
    const cuerpos = SP().heredocs(texto);
    if (cuerpos.some((h) => !h.comillas && /\$\(|`/.test(String(h.cuerpo)))) dudar();
    // un `<<` sin su cuerpo cerrado: no se sabe dónde termina lo que lee
    const arriba = alNivelDeArriba(sinCuerpos);
    let marcas = 0;
    for (let i = 0; i + 1 < sinCuerpos.length; i++) {
      if (sinCuerpos[i] === '<' && sinCuerpos[i + 1] === '<' && sinCuerpos[i + 2] !== '<' && sinCuerpos[i - 1] !== '<' && arriba(i)) marcas += 1;
    }
    if (marcas > cuerpos.length) dudar();
  } catch (_) { dudar(); }
  const siguio = new Set(r.comandos.map((c) => c.via));
  const pasos = r.comandos.map((c) => c.paso);
  const donde = ubicarEnSubshells(leido, r.comandos);
  // los subshells abiertos en el comando que se está leyendo: al salir de uno, el shell vuelve a lo de antes
  let abiertos = [];
  const guardados = [];
  // lo que corre en otro shell (una sustitución, `bash -c`, lo que un shell lee de la entrada): sus cambios de carpeta
  // valen para lo que sigue en ese mismo shell, no para el de afuera. Uno por tanda de comandos seguidos de otro shell
  let otro = null;
  // los comandos que el lector leyó de un texto de `bash -c` o `eval` que no sabe entero: ese texto lo lee el freno como
  // hoy (lo escrito, abajo), y no se lee dos veces
  const saltar = new Set();
  const saltarLoDeAdentro = (k) => {
    const h = r.comandos[k].hondo || 0;
    for (let j = k + 1; j < r.comandosDeArriba && (r.comandos[j].hondo || 0) > h; j++) saltar.add(j);
  };
  // la marca del lector para lo que no sabe de un texto que leyó igual (`env -S "git push $R"`)
  const conMarcaDeNoSe = (x) => typeof x === 'string' && x.includes(SP().DESCONOCIDO || '\u0001');
  for (let k = 0; k < r.comandos.length; k++) {
    const c = r.comandos[k];
    if (saltar.has(k)) continue;
    // lo que corre en otra máquina lo mira el que lo lanza (`ssh`); el código de PowerShell no es de bash; un guion que el
    // mismo comando escribe y corre (`cat > x.sh <<EOF … EOF; bash x.sh`) el freno no lo lee: leerlo cambiaría lo que decide
    if (c.via === 'ssh' || c.via === 'pwsh' || c.via === 'escrito' || ADENTRO_DE_OTRO.has(c.via) || k >= r.comandosDeArriba) continue;
    // más de cuatro niveles de textos uno dentro de otro: como hoy, una duda que el freno no lee
    if (depth + (c.hondo || 0) > 4) { dudar(); continue; }
    // un comando armado con lo que el lector no sabe de un texto (`env -S "git push $R"`): como hoy, no se lee
    if ((c.crudaDe || []).some(conMarcaDeNoSe) || (c.palabras || []).some(conMarcaDeNoSe)) { dudar(); continue; }
    // el shell de este comando: el de afuera (también `eval`, que corre en el mismo), con sus subshells, u otro
    let sh = ctx;
    if (c.via === 'directo' || c.via === 'eval') {
      otro = null;
      const camino = donde[k] || abiertos;
      let comun = 0;
      while (comun < abiertos.length && comun < camino.length && abiertos[comun] === camino[comun]) comun += 1;
      while (abiertos.length > comun) { volver(ctx, guardados.pop()); abiertos = abiertos.slice(0, -1); }
      while (abiertos.length < camino.length) { guardados.push(copiar(ctx)); abiertos = [...abiertos, camino[abiertos.length]]; }
    } else {
      if (!otro) otro = copiar(ctx);
      sh = otro;
    }
    // las palabras, sin la que `xargs` agrega por la entrada (la dice `ctx.xargs`)
    const todas = c.palabras.map((w) => (w === null ? NO_SE_SABE : w));
    if (conNombre.has(c)) todas[0] = conNombre.get(c);
    let ps = todas;
    // un envoltorio que parte un texto en el programa y sus palabras (`env -S '…'`, `sudo -s '…'`): como hoy, no se sabe
    // qué corre, y el freno no lo lee
    if (c.crudaDe === null) { dudar(); continue; }
    // el comando que empieza con una variable (`E="env A=1"; $E node x`): aunque el lector la abra, como hoy, el programa
    // sale de una variable
    if (c.via === 'directo' && Array.isArray(c.crudas) && c.crudas.length && programaVariable(sinComillas(c.crudas[0]))) dudar();
    // lo que `xargs` agrega de su entrada el freno no lo ve, como hoy (aunque el lector lo sepa): sólo lo escrito
    if (c.via === 'xargs') {
      ps = Array.isArray(c.crudaDe) && c.crudaDe.length === ps.length ? ps.filter((_, i) => c.crudaDe[i] !== null)
        : (c.palabras[c.palabras.length - 1] === null ? ps.slice(0, -1) : ps);
    }
    // lo que el shell cambia al correr, y lo que reemplaza `xargs -I{}`, el freno lo lee como se escribió, como hoy
    ps = comoSeEscribio(c, ps, false) || ps;
    if (!ps.length) continue;
    const cmd = normal(ps[0]);
    // una función definida en el texto que corre `bash -c` o `eval`: como arriba
    const corrido = cmd === 'eval' ? ps.slice(1).join(' ') : SHELLS.test(cmd) ? scriptDelShell(ps) : null;
    if (typeof corrido === 'string' && corrido !== NO_SE_SABE && defineUnNombre(corrido)) dudar();
    // los archivos que este comando escribe por una redirección: las escrituras del lector entre su paso y el siguiente
    const hasta = k + 1 < pasos.length ? pasos[k + 1] : Infinity;
    const archivos = r.escrituras.filter((e) => e.paso > c.paso && e.paso < hasta && POR_REDIRECCION.test(e.como) && e.nombre).map((e) => (e.cruda !== undefined ? sinComillas(e.cruda) : e.nombre));
    const asign = (c.asignaciones || []).map((a) => `${a.nombre}=${palabrasDelShell(a.valor).join('')}`);
    // un cd en otro shell, o en un texto que el freno lee él mismo (bash -c, eval): no asegura la carpeta
    if ((c.via !== 'directo' || depth > 0) && MUEVEN.has(cmd) && ctx.movidas) ctx.movidas.push(depth + 1);
    if (cmd === 'pushd') { sh.pila = [...(sh.pila || []), [...sh.dirs]]; moverCarpeta(sh, ps); continue; }
    // `chdir` es el `cd` de zsh
    if (cmd === 'cd' || cmd === 'chdir') { moverCarpeta(sh, ps); continue; }
    // `popd` vuelve a la carpeta que dejó su `pushd`
    if (cmd === 'popd') { if (sh.pila && sh.pila.length) { sh.dirs = sh.pila[sh.pila.length - 1]; sh.pila = sh.pila.slice(0, -1); } continue; }
    // las asignaciones que quedan en el shell (`export`, `declare -x`, `set -a`): las del lector, con sus comillas sacadas
    const sueltas = (c.crudas || []).slice(1).map((w) => palabrasDelShell(w).join(''));
    if (cmd === 'export' || ((cmd === 'declare' || cmd === 'typeset') && sueltas.some((x) => /^-\w*x/.test(x)))) {
      for (const a of sueltas) { if (ASIGNACION.test(a)) anotarVariable(sh, a, true); else if (/^\w+$/.test(a)) exportar(sh, a); }
      continue;
    }
    if (['declare', 'typeset', 'local', 'readonly'].includes(cmd)) { for (const a of sueltas) if (ASIGNACION.test(a)) anotarVariable(sh, a, false); continue; }
    if (cmd === 'set' && ps.slice(1).some((x) => /^-\w*a/.test(x) || x === 'allexport')) { sh.exportarTodo = true; continue; }
    if (cmd === 'alias') { dudar(); continue; }
    // lo que corren `eval` y un shell lo lee el lector común como comandos propios
    // uno cuyo texto el lector no sabe (`xargs -I{} sh -c '… {}'`, `eval "$x"`) el freno lo lee como lo escribieron, como
    // hoy: lo que sale de una variable es una duda al leerlo
    if (cmd === 'eval') {
      // (aunque el lector no lo diga como duda: un texto que sale de `$(cat x)` lo lee él, el freno no)
      if (todas.slice(1).includes(NO_SE_SABE)) {
        quitarDuda('el texto que corre eval no se sabe');
        saltarLoDeAdentro(k);
        const escritas = comoSeEscribio(c, todas);
        if (escritas && depth < 4) porComando(escritas.slice(1).join(' '), cuerpo, depth + 1, sh); else dudar();
      }
      continue;
    }
    if (SHELLS.test(cmd) && scriptDelShell(todas) === NO_SE_SABE) {
      quitarDuda('el texto que corre bash -c no se sabe');
      saltarLoDeAdentro(k);
      const escritas = comoSeEscribio(c, todas);
      const script = escritas && scriptDelShell(escritas);
      if (script && depth < 4) porComando(script, cuerpo, depth + 1, copiar(sh)); else dudar();
      continue;
    }
    if (SHELLS.test(cmd)) {
      // un shell que lee lo que no se sabe: el lector lo dice como duda; uno sin `-c` y sin nada leído por la entrada
      // (`bash` solo, `bash -s`) corre lo que le escriban: tampoco se sabe
      const conC = ps.slice(1).some((x) => CON_C.test(x));
      if (scriptDelShell(ps) === null && (conC || leeDeLaEntrada(ps))) {
        // el `-c` de lo que va después del `--` de un guion no es de este shell: ese comando se lee como si estuviera
        // solo, y si guarda o no se lee, queda la duda. Con `xargs` le llegan palabras que no están escritas
        const recibido = c.via === 'xargs' || depth >= 4 ? null : comandoDelGuion(todas);
        const leido = recibido && leerComando(recibido, sh.dirs[0], depth + 1, [], ctx.home);
        if (leido && !leido.cs.length && !leido.dudas.length) porComando(recibido, cuerpo, depth + 1, copiar(sh)); else dudar();
      }
      continue;
    }
    if (LANZAN[cmd] && siguio.has(LANZAN[cmd])) continue;
    // un intérprete que recibe su programa por un heredoc: si el heredoc nombra un guardado, no se lee qué hace
    if (INTERPRETES.test(cmd) && typeof c.heredoc === 'string' && nombraUnGuardado([c.heredoc])) dudar();
    // un alias o una función de la copia del shell: se lee lo que corre (un alias no se expande dentro de sí mismo). Las
    // copias se leen sólo si el nombre no es un programa del PATH o si el comando dice algo de guardar: `ls`, `npm test`
    // o `git status` no las tocan
    const consultar = !enElPathDelHook(ps[0]) || ps.some(diceGuardar(PARECE_GUARDAR));
    if (consultar && /^[\w.:+@%-]+$/.test(ps[0]) && !ctx.expandidos.includes(ps[0])) {
      const copia = copiaDelShell(ctx.home);
      const alias = copia.alias.get(ps[0]);
      const funcion = alias === undefined ? copia.funciones.get(ps[0]) : undefined;
      // dos copias lo definen distinto, o una copia no se leyó y el nombre no es un programa: no se sabe qué corre
      if (alias === null || funcion === null || (alias === undefined && funcion === undefined && copia.ilegible && noSeEncuentra(ps[0], ctx.home))) {
        dudar();
        continue;
      }
      if (alias !== undefined || funcion !== undefined) {
        if (depth >= 4) { dudar(); continue; }
        const resto = ps.slice(1).map(citar);
        const delante = asign.map(citarAsignacion).join(' ');
        const previos = sh.expandidos;
        sh.expandidos = [...previos, ps[0]];
        if (alias !== undefined) porComando(`${delante} ${alias} ${resto.join(' ')}`, cuerpo, depth + 1, sh);
        else {
          // de una función se lee lo que guarda: lo demás que no se lee de su cuerpo no frena, salvo que el cuerpo nombre
          // un guardado o que la llamen con palabras de guardar (`g commit`, si `g` envuelve otro programa)
          const llamada = `${delante} ${conArgumentos(funcion, ps[0], ps.slice(1))}`;
          const propio = { ...sh, dudas: [] };
          porComando(llamada, cuerpo, depth + 1, propio);
          volver(sh, propio);
          if (propio.dudas.length && (nombraUnGuardado([llamada]) || ps.slice(1).some(diceGuardar(PARECE_GUARDAR)))) dudar();
        }
        sh.expandidos = previos;
        continue;
      }
    }
    // el programa que sale de una variable, de una ruta que el shell rompió, de un texto con espacios o de lo que el shell
    // expande (`g?t`, `gi[t]`)
    const nombre = String(ps[0]).replace(/^.*[\\/]/, '');
    if (programaVariable(ps[0]) || rutaSinBarras(ps[0]) || /\s/.test(nombre) || (!['[', '[['].includes(ps[0]) && /[*?[{]/.test(ps[0]))) dudar();
    const del = copiar(sh);
    for (const a of asign) anotarVariable(del, a, true);
    cuerpo(ps, cmd, { dirs: sh.dirs, cdOpaco: sh.cdOpaco || corrioEnOtraCarpeta(c), vars: del.vars, xargs: c.via === 'xargs', archivos, dudar, home: ctx.home });
  }
  if (pendientes.length) dudar();
}

// Una palabra tal como se escribió, sin sus comillas y con las sustituciones enteras: `"$(git x)"/a` queda `$(git x)/a`.
function sinComillas(cruda) {
  const s = String(cruda);
  let out = '';
  let hondo = 0;
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (hondo) {
      out += c;
      if (c === '\\' && i + 1 < s.length) { out += s[++i]; continue; }
      if (c === '(') hondo += 1;
      else if (c === ')') hondo -= 1;
      continue;
    }
    if (q === "'") { if (c === "'") q = null; else out += c; continue; }
    // entre comillas dobles la barra sólo escapa `$`, `` ` ``, `"`, `\` y el fin de renglón: `"C:\Git"` la conserva
    if (c === '\\' && i + 1 < s.length) { if (q === '"' && !'$`"\\\n'.includes(s[i + 1])) { out += c; continue; } out += s[++i]; continue; }
    if (c === '$' && s[i + 1] === '(') { out += '$('; hondo = 1; i++; continue; }
    if (c === '"') { q = q === '"' ? null : '"'; continue; }
    if (c === "'" && !q) { q = "'"; continue; }
    out += c;
  }
  return out;
}

// Las palabras de un comando como las lee el freno: qué palabras son lo dice el lector común; cada una va como se escribió,
// sin sus comillas, como hoy: `G=git; $G commit` sigue siendo un programa que sale de una variable, y `~/x` o `{a,b}`, lo
// que el shell cambia al correr. Con `soloNulas`, sólo las que el lector no sabe (null) van como se escribieron.
// Null si el lector no dejó lo escrito palabra por palabra.
function comoSeEscribio(c, ps, soloNulas = true) {
  const crudas = c.crudaDe;
  if (!Array.isArray(crudas) || crudas.length !== c.palabras.length) return null;
  // una llave que el lector abrió en varias palabras (`{a,b}`) vuelve a ser una, como se escribió
  const out = [];
  for (let i = 0; i < ps.length; i++) {
    if (i > 0 && crudas[i] !== null && crudas[i] === crudas[i - 1] && /[{]/.test(crudas[i])) continue;
    out.push(i);
  }
  return out.map((i) => {
    const w = ps[i];
    if (crudas[i] === null) return w;
    if (c.palabras[i] === null) return sinComillas(crudas[i]);
    // `$'…'` lo decodifica el lector como el shell; lo demás, como se escribió (el lector pone un patrón donde no sabe:
    // `HEAD~1` es `HEAD~1`)
    if (!soloNulas && !/\$'/.test(crudas[i])) return sinComillas(crudas[i]);
    return w;
  });
}

// El texto con los heredocs sin comillas que corren algo (`$(…)`, `` `…` ``) pasados a heredocs con comillas: lo que
// corren sus cuerpos el freno no lo lee, como hoy (es una duda).
function sinCorrerCuerpos(texto) {
  let hs;
  try { hs = SP().heredocs(texto); } catch (_) { return texto; }
  let out = texto;
  for (const h of [...hs].reverse()) {
    if (h.comillas || !/\$\(|`/.test(String(h.cuerpo))) continue;
    const m = /^<<(-?)([ \t]*)([^\s;&|<>()'"\\]+)/.exec(out.slice(h.indice));
    if (!m) continue;
    out = `${out.slice(0, h.indice)}<<${m[1]}${m[2]}'${m[3]}'${out.slice(h.indice + m[0].length)}`;
  }
  return out;
}

/**
 * En qué subshells (`( … )`) corre cada comando del texto que lee el shell de afuera: por cada comando del lector, la
 * lista de los subshells que lo encierran (cada uno por su posición), o null si no se ubicó. El lector común no deja la
 * marca de un grupo; el freno lo busca en el texto sin los cuerpos de heredoc, fuera de comillas: cada comando, por la
 * primera palabra que tiene escrita, después del anterior.
 */
function ubicarEnSubshells(texto0, comandos) {
  let texto;
  try { texto = SP().sinHeredocs(texto0); } catch (_) { texto = texto0; }
  const fuera = alNivelDeArriba(texto);
  // los paréntesis fuera de comillas: un subshell abre al comienzo de un comando; los demás (`$(`, `<(`, `>(`, `((`, el
  // `()` de una función) sólo se cuentan para cerrar parejas. Un `)` sin pareja (el patrón de un `case`) no cierra nada
  const abre = [];
  const spans = [];
  for (let i = 0; i < texto.length; i++) {
    if (!fuera(i)) continue;
    if (texto[i] === '(') {
      const antes = texto.slice(0, i).replace(/[ \t]+$/, '');
      const subshell = !/[$<>(=]$/.test(antes) && texto[i + 1] !== '(' && texto[i + 1] !== ')'
        && (antes === '' || /[;&|\n(!{]$/.test(antes) || /\b(?:then|do|else|time)$/.test(antes));
      abre.push(subshell ? i : -1);
    } else if (texto[i] === ')' && abre.length) {
      const desde = abre.pop();
      if (desde >= 0) spans.push([desde, i]);
    }
  }
  for (const desde of abre) if (desde >= 0) spans.push([desde, texto.length]);
  const out = [];
  let cursor = 0;
  for (const c of comandos) {
    if (c.via !== 'directo' || !c.crudas || !c.crudas.length) { out.push(null); continue; }
    const palabra = c.crudas[0];
    let pos = -1;
    for (let j = texto.indexOf(palabra, cursor); j >= 0; j = texto.indexOf(palabra, j + 1)) {
      if (fuera(j) && (j === 0 || /[\s;&|(){}!]/.test(texto[j - 1]))) { pos = j; break; }
    }
    if (pos < 0) { out.push(null); continue; }
    cursor = pos + palabra.length;
    out.push(spans.filter(([a, b]) => a < pos && pos < b).sort((x, y) => x[0] - y[0]).map(([a]) => a));
  }
  return out;
}

// los subcomandos propios de git: sin alias que buscar
const GIT_PROPIOS = new Set(['add', 'am', 'apply', 'archive', 'bisect', 'blame', 'branch', 'bundle', 'cat-file', 'check-ignore', 'checkout',
  'cherry', 'cherry-pick', 'clean', 'clone', 'commit', 'commit-graph', 'commit-tree', 'config', 'count-objects', 'describe', 'diff',
  'diff-files', 'diff-index', 'diff-tree', 'fetch', 'for-each-ref', 'format-patch', 'fsck', 'gc', 'grep', 'hash-object', 'help', 'init',
  'log', 'ls-files', 'ls-remote', 'ls-tree', 'merge', 'merge-base', 'mv', 'name-rev', 'notes', 'pull', 'push', 'range-diff', 'rebase',
  'reflog', 'remote', 'repack', 'replace', 'reset', 'restore', 'rev-list', 'rev-parse', 'revert', 'rm', 'shortlog', 'show', 'show-ref',
  'sparse-checkout', 'stash', 'status', 'submodule', 'switch', 'symbolic-ref', 'tag', 'update-index', 'update-ref', 'var', 'version',
  'worktree', 'write-tree', 'maintenance', 'lfs', 'show-branch', 'check-attr', 'whatchanged', 'difftool', 'mergetool', 'rerere', 'prune',
  'interpret-trailers', 'check-ref-format', 'check-mailmap', 'read-tree', 'verify-commit', 'verify-tag', 'verify-pack', 'credential',
  'annotate', 'column', 'bugreport', 'diagnose', 'hook', 'request-pull', 'mktag', 'mktree', 'merge-file', 'merge-tree', 'index-pack',
  'pack-objects', 'unpack-objects', 'prune-packed', 'pack-refs', 'patch-id', 'checkout-index', 'stripspace', 'get-tar-commit-id',
  'fmt-merge-msg', 'mailinfo', 'mailsplit', 'multi-pack-index', 'show-index', 'update-server-info', 'for-each-repo', 'replay', 'refs',
  'sparse-checkout', 'fast-export', 'fast-import', 'filter-branch', 'gui', 'citool', 'instaweb', 'send-email', 'imap-send']);
// los de la versión de git instalada (`git --list-cmds`), una vez por proceso; si no contesta, sólo la lista de arriba
let deLaVersion = null;
function esDeGit(sub) {
  if (GIT_PROPIOS.has(sub)) return true;
  if (deLaVersion === null) {
    const r = require('./path-resolver.js').spawnGit(null, ['--list-cmds=builtins,main'], { env: ambienteGit(), timeout: 5000 });
    deLaVersion = new Set(r.status === 0 ? String(r.stdout).split('\n').map((s) => s.trim()).filter(Boolean) : []);
  }
  return deLaVersion.has(sub);
}
// los subcomandos de git que cambian la rama o a dónde empuja el push que sigue
const CAMBIAN_LA_RAMA = new Set(['checkout', 'switch', 'branch', 'config', 'remote', 'worktree', 'symbolic-ref', 'update-ref']);
// las formas de esos subcomandos que sólo miran: `git branch --show-current`, `git config --get …`, `git remote -v`
function soloMira(sub, resto) {
  const args = resto.filter((a) => !a.startsWith('-'));
  if (sub === 'branch') return !resto.some((a) => /^(-m|-M|--move|-u|--set-upstream-to|--unset-upstream)(=|$)/.test(a));
  if (sub === 'symbolic-ref') return args.length <= 1 && !resto.some((a) => a === '-d' || a === '--delete');
  if (sub === 'config') {
    if (resto.some((a) => /^(-e|--edit|--unset|--unset-all|--add|--replace-all|--rename-section|--remove-section)$/.test(a))) return false;
    return resto.some((a) => /^(--get|--get-all|--get-regexp|-l|--list)$/.test(a)) || args.length <= 1;
  }
  if (sub === 'remote') return !args.length || ['show', 'get-url'].includes(args[0]);
  if (sub === 'worktree') return args[0] === 'list';
  return false;
}
// los que cambian archivos del árbol
const ESCRIBEN_EN_GIT = new Set(['apply', 'restore', 'checkout', 'switch', 'stash', 'merge', 'pull', 'cherry-pick', 'rebase', 'reset', 'am',
  'revert', 'mv', 'rm', 'clean', 'checkout-index', 'read-tree', 'submodule', 'sparse-checkout']);

/**
 * La lectura de un `git …`: el subcomando, su índice, los repos posibles, si algo no se puede leer, los alias de `-c`, si
 * un `-c` cambia a dónde empuja (`remote.*`, `push.*`, `branch.*`, `url.*`) y `corre`: el comando le da a git con qué
 * correr un programa o escribir un archivo (un `-c`, `--config-env`, `--exec-path` o una variable de `GIT_CORREN`).
 */
function leerGit(ps, ctx) {
  const C = [];
  let workTree = null;
  let gitDir = null;
  let opaco = false;
  let cambiaDestino = false;
  let corre = false;
  const alias = {};
  let i = 1;
  for (; i < ps.length && ps[i].startsWith('-'); i++) {
    const p = ps[i];
    const igual = /^(--git-dir|--work-tree|--namespace|--config-env|--exec-path|--super-prefix|--attr-source)=(.*)$/.exec(p);
    let opcion = p;
    let valor;
    if (igual) { opcion = igual[1]; valor = igual[2]; } else if (['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source'].includes(p)) {
      i += 1; valor = ps[i] === undefined ? '' : ps[i];
    } else continue;
    if (['-c', '--config-env', '--exec-path'].includes(opcion)) corre = true;
    if (conVariable(valor)) opaco = true;
    if (opcion === '-C') C.push(valor);
    else if (opcion === '--git-dir') gitDir = valor;
    else if (opcion === '--work-tree') workTree = valor;
    else if (opcion === '--config-env' || opcion === '--exec-path') opaco = true;
    else if (opcion === '-c') {
      const a = /^alias\.([^=]+)=(.*)$/i.exec(valor);
      if (a) alias[a[1].toLowerCase()] = a[2];
      if (/^(remote|push|branch|url)\./i.test(valor)) cambiaDestino = true;
    }
  }
  const vars = ctx.vars || {};
  if (GIT_OPACAS.some((v) => v in vars)) opaco = true;
  if (Object.keys(vars).some((v) => variableQueCorre(v, vars[v]))) corre = true;
  if (gitDir === null && 'GIT_DIR' in vars) gitDir = vars.GIT_DIR;
  if (workTree === null && 'GIT_WORK_TREE' in vars) workTree = vars.GIT_WORK_TREE;
  const escritas = [...C, gitDir, workTree].filter((x) => x !== null).map(rutaEscrita);
  if (escritas.includes(null)) opaco = true;
  // el repo lo dice la carpeta de git; sin ella, git lo busca desde la carpeta de partida, y el árbol de `--work-tree`
  // también cuenta
  const dirs = opaco ? [] : [...new Set(ctx.dirs.flatMap((base) => {
    let b = base;
    for (const c of C) b = path.resolve(b, rutaEscrita(c));
    if (gitDir !== null) return [arbolDeLaCarpetaDeGit(path.resolve(b, rutaEscrita(gitDir)))];
    if (workTree !== null) return [b, path.resolve(b, rutaEscrita(workTree))];
    return [b];
  }))];
  return { sub: ps[i], i, dirs, opaco, alias, cambiaDestino, corre };
}
// La carpeta donde se mide un repo dado por su carpeta de git (`--git-dir`, `GIT_DIR`): la de arriba de un `.git`; la del
// árbol de trabajo que anota la carpeta de git de un árbol (`.git/worktrees/<x>/gitdir`), si git lee desde ella esa
// misma carpeta de git; si no (un repo desnudo, una carpeta de git aparte), la carpeta de git misma, que `riesgoQueSale`
// mide como repo.
function arbolDeLaCarpetaDeGit(g) {
  if (path.basename(g) === '.git') return path.dirname(g);
  let anotado;
  try { anotado = fs.readFileSync(path.join(g, 'gitdir'), 'utf8').trim(); } catch (_) { return g; }
  if (!anotado) return g;
  const arbol = path.dirname(path.resolve(g, anotado));
  const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return p; } };
  const desdeElArbol = gitEn(arbol, ['rev-parse', '--absolute-git-dir']);
  return desdeElArbol && real(desdeElArbol) === real(g) ? arbol : g;
}

// el alias de git `nombre` en el repo de `dir`, o null si no hay (git sale 1); cualquier otra salida tira
function aliasDelRepo(dir, nombre) {
  const r = askGit(dir, ['config', '--get', `alias.${nombre}`], 5000);
  if (r.status === 0) return String(r.stdout).trim();
  if (r.status === 1) return null;
  throw new Error('no pude buscar el alias');
}

// Las palabras de cada `git commit` de verdad del comando (lo que sigue a `commit`), leídas como las arma el shell.
function commitsDelShell(command) {
  const out = [];
  porComando(command, (ps, cmd, ctx) => {
    if (cmd !== 'git') return;
    const g = leerGit(ps, { ...ctx, dirs: ctx.dirs });
    if (g.sub === 'commit') out.push(ps.slice(g.i + 1));
  });
  return out;
}

// Cada programa del comando, leído como lo lee el freno. Un `git`: sus palabras, el índice y el nombre del subcomando, lo
// que lo sigue, sus carpetas y `cdOpaco` (un `cd` anterior que no se pudo leer: sus carpetas no son seguras); otro programa: `{ otro }` con su nombre (el guardado ajeno los mira para negar, nunca para
// dejar pasar)
function gitsDelShell(command, cwd, home) {
  const out = [];
  porComando(command, (ps, cmd, ctx) => {
    if (cmd !== 'git') { out.push({ otro: cmd || String(ps[0] || ''), ps, dirs: ctx.dirs, cdOpaco: Boolean(ctx.cdOpaco) }); return; }
    const g = leerGit(ps, { ...ctx, dirs: ctx.dirs });
    out.push({ ps, i: g.i, sub: g.sub, resto: ps.slice(g.i + 1), dirs: g.dirs, cdOpaco: Boolean(ctx.cdOpaco) });
  }, 0, nuevoCtx([cwd || process.cwd()], [], home));
  return out;
}

// las palabras que, después de un comando escondido en una variable, dicen que puede guardar
const PALABRAS_QUE_GUARDAN = new Set(['commit', 'push', 'pr', 'repos']);

// Las palabras de un pedido de la plataforma entre el programa y el verbo (en `<programa> <grupo> create`, el grupo),
// de los comandos de pedido que declaran los conectores: dicen guardar igual que las de las listas fijas. Sin la lista
// de los conectores, sólo las fijas.
function palabrasDePedido() {
  const p = deLaPlataforma();
  return new Set(p ? [...p.pedidos, ...p.listos.map((l) => l.words)].flatMap((w) => w.slice(1, -1)) : []);
}
// ¿Esta palabra dice guardar, por la lista fija o por un pedido de la plataforma?
const diceGuardar = (fija) => { const deLosPedidos = palabrasDePedido(); return (w) => fija.has(w) || deLosPedidos.has(w); };

// ¿Las palabras de un programa que no es git nombran un git o un pedido que guarda (`watch git commit`, `find -exec git
// push`, un `git push` adentro de un `node -e`)? Se parten también los textos entre comillas. Sin la lista de los
// conectores, cualquier `pr` puede ser un pedido.
function nombraUnGuardado(ps) {
  const ws = ps.flatMap((w) => w.split(/[\s'"`();|&=,{}[\]<>]+/)).filter(Boolean).map(normal);
  const plataforma = deLaPlataforma();
  if (!plataforma && ws.includes('pr')) return true;
  const guardan = plataforma ? [...plataforma.pedidos, ...plataforma.listos.map((l) => l.words)] : [];
  for (let i = 0; i < ws.length; i++) {
    const resto = ws.slice(i + 1);
    if (ws[i] === 'git' && resto.some((w) => w === 'commit' || w === 'push')) return true;
    if (guardan.some((p) => p[0] === ws[i] && p.slice(1).every((w) => resto.includes(w)))) return true;
    if (plataforma && plataforma.apis.some((a) => { const [prog, sub] = a.command.split(/\s+/); return prog === ws[i] && resto.includes(sub); })) return true;
  }
  return false;
}

// Los comandos de la plataforma, de lo que declaran sus conectores (`rawCommands`): `{ programas, pedidos, borradores,
// listos }`, los programas que nombran y, como listas de palabras, los pedidos que guardan: los que el conector declara
// que crean o juntan un pedido (`changeRequestCommands`), y además los que dicen `pr` y crean o mergean (también con el
// alias `new`), para un conector que no los declara. `borradores`: por la forma de un pedido, las opciones que lo hacen
// borrador (`draftOptions`); `listos`: los comandos que pasan un borrador a listo (`readyCommands`), con lo que tiene
// que aparecer o lo que lo descarta. null si alguna integración no se puede leer.
function deLaPlataforma() {
  let dichos;
  try {
    dichos = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'platform', 'platform.js')).rawCommands();
  } catch (_) { return null; }
  const ws = dichos.map((c) => ({ words: c.words.map(normal), changeRequest: c.changeRequest === true, draft: c.draft || null, ready: c.ready || null }));
  const crudos = ws.filter((c) => !c.ready);
  // la API de pedidos y los cambios que prenden el auto-completar (fila 189b): sin poder leerlos, como sin la lista
  let specs;
  try {
    specs = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'platform', 'platform.js')).changeRequestSpecs();
  } catch (_) { return null; }
  const apis = specs.map((x) => x.api).filter(Boolean);
  const autos = specs.flatMap((x) => x.autoComplete || []);
  return {
    programas: new Set([...ws.map((c) => c.words[0]), ...apis.map((a) => a.command.split(/\s+/)[0]), ...autos.map((a) => a.command.split(/\s+/)[0])]),
    apis,
    autos,
    pedidos: crudos.filter((c) => c.changeRequest || (c.words.length > 2 && c.words.includes('pr') && /^(create|new|merge)$/.test(c.words[c.words.length - 1])))
      .map((c) => c.words),
    borradores: new Map(crudos.filter((c) => c.draft).map((c) => [c.words.join(' '), c.draft])),
    listos: ws.filter((c) => c.ready).map((c) => ({ words: c.words, ...c.ready })),
  };
}

// ── el borrador y el «listo» ────────────────────────────────────────────────────────────────────────────────────────

// Un «sí» o un «no» escrito, sin importar mayúsculas. Lo demás (una variable, un valor que no se entiende) es una duda.
const SI = new Set(['true', 'yes', '1']);
const NO = new Set(['false', 'no', '0']);
const valorDeOpcion = (v) => {
  if (conVariable(v)) return 'duda';
  const x = String(v).toLowerCase();
  return SI.has(x) ? 'si' : NO.has(x) ? 'no' : 'duda';
};
const pareceOpcion = (w) => /^-./.test(String(w)) && w !== '--';

/**
 * Las opciones que declara un conector (`[{ name, separateValue }]`) en las palabras de un comando:
 * `{ apariciones, inyectables }`. Cada aparición, en orden, es `{ i, valor, suelta }`: la opción sola vale «sí»; su
 * valor va junto (`--draft=false`) o, si el conector dice que la opción lo toma separado, en la palabra siguiente que no
 * es una opción; pegada a la corta (`-dX`) es una duda. Con `abreviaturas`, una opción larga acortada (`--dr`) es la
 * misma. `suelta`: la palabra de antes es otra opción sin su valor, y ésta puede ser ese valor y no una opción.
 * `inyectables`: las palabras con una variable o una sustitución que no pueden ser el valor de una opción: el shell
 * las puede partir en opciones que no se ven. Después de `--` ya no hay opciones.
 */
function leerOpciones(args, opciones, abreviaturas) {
  const apariciones = [];
  const inyectables = [];
  const larga = (n) => n.startsWith('--');
  let previaSinValor = false;
  for (let i = 0; i < args.length; i++) {
    const w = String(args[i]);
    if (w === '--') break;
    const puedeSerValor = previaSinValor;
    const igual = w.indexOf('=');
    const nombre = igual > 1 ? w.slice(0, igual) : w;
    const o = pareceOpcion(w) ? opciones.find((x) => x.name === nombre
      || (abreviaturas && larga(x.name) && larga(nombre) && nombre.length > 2 && x.name.startsWith(nombre))
      || (!larga(x.name) && !larga(w) && w.startsWith(x.name) && w.length > 2)) : undefined;
    if (o) {
      let valor;
      // `crudo`: el valor escrito, para la opción que declara los suyos (`values`); null si va sola
      let crudo = null;
      if (nombre !== w) { crudo = w.slice(igual + 1); valor = valorDeOpcion(crudo); }
      else if (w !== o.name && !larga(o.name)) valor = 'duda';
      else if (o.separateValue && i + 1 < args.length && !pareceOpcion(args[i + 1]) && args[i + 1] !== '--') { crudo = String(args[i + 1]); valor = valorDeOpcion(crudo); i += 1; }
      else valor = 'si';
      apariciones.push({ i, valor, crudo, opcion: o, suelta: puedeSerValor });
      previaSinValor = false;
      continue;
    }
    if (conVariable(w) && (!puedeSerValor || (pareceOpcion(w) && conVariable(nombre)))) inyectables.push(i);
    previaSinValor = pareceOpcion(w) && igual < 0 && !conVariable(w);
  }
  return { apariciones, inyectables };
}

// ¿El pedido sale como borrador? Sólo si la última aparición es la opción sola o un «sí» claro, no puede ser el valor
// de otra opción y nada después puede meter otra: en la duda no es borrador. `masPalabras`: el programa recibe además
// palabras que no se ven (las que agrega `xargs`).
// Una palabra que no se ve entera antes de que el programa la lea: la que trae una variable o una sustitución (el
// shell la puede partir, o traer otra opción entera: `--draft=false`), o la que el programa cambia por lo que dice un
// archivo antes de leer sus opciones (`argumentFiles`, la letra que declara el conector).
const palabraOpaca = (w, argumentFiles) => conVariable(w) || (!!argumentFiles && String(w).startsWith(argumentFiles));

function esBorrador(args, draft, masPalabras) {
  if (masPalabras || args.some((w) => palabraOpaca(w, draft.argumentFiles))) return false;
  const { apariciones } = leerOpciones(args, draft.options, draft.abbreviations);
  const u = apariciones[apariciones.length - 1];
  return !!u && u.valor === 'si' && !u.suelta;
}

// ¿Por qué una opción del borrador escrita con un «sí» no lo hace borrador? `posicion` (detrás de otra opción que puede
// tomarla como su valor), `opaca` (el comando trae una palabra que no se ve entera) o null. Sólo para decir cómo
// escribirlo.
function borradorDudoso(args, draft) {
  const { apariciones } = leerOpciones(args, draft.options, draft.abbreviations);
  const u = apariciones[apariciones.length - 1];
  if (!u || u.valor !== 'si') return null;
  if (args.some((w) => palabraOpaca(w, draft.argumentFiles))) return 'opaca';
  return u.suelta ? 'posicion' : null;
}

// ¿El comando pasa el borrador a listo, o lo completa? Cuenta cualquier aparición que pueda serlo, aunque otra la pise.
// Con `when`, la opción que aparece con algo que no es un «sí» claro, o, si declara sus valores (`values`), con uno de
// ellos (`--status completed`); con `unless`, el comando lo marca salvo que la opción que lo descarta aparezca y todas
// sus apariciones sean un «sí» claro; sin ninguna de las dos, siempre. Lo que no se ve (una variable que el shell puede
// partir, las palabras de `xargs`) puede ser la opción: cuenta.
function marcaListo(args, ready, masPalabras) {
  const lista = ready.when || ready.unless;
  if (!lista) return true;
  if (masPalabras || args.some((w) => palabraOpaca(w, ready.argumentFiles))) return true;
  const { apariciones, inyectables } = leerOpciones(args, lista, ready.abbreviations);
  const cuenta = (a) => {
    if (a.suelta) return true;
    if (!Array.isArray(a.opcion.values)) return a.valor !== 'si';
    // sin su valor el programa la rechaza; con uno que no es de la lista, hace otra cosa
    return a.crudo !== null && a.opcion.values.some((v) => String(v).toLowerCase() === a.crudo.toLowerCase());
  };
  if (inyectables.length || apariciones.some(cuenta)) return true;
  return ready.unless ? !apariciones.length : false;
}

// El pedido de la lista que dicen las palabras, con las opciones antes de cada palabra (y su valor, si lo traen:
// `-R acme/x pr merge`): `{ forma }`, `{ opaco: true }` si una variable ocupa el lugar de una palabra, o null.
function pedidoDe(ps, cmd, pedidos) {
  for (const p of pedidos) {
    if (p[0] !== cmd) continue;
    let j = 1;
    let ok = true;
    for (const w of p.slice(1)) {
      while (j < ps.length && ps[j] !== w && ps[j].startsWith('-')) {
        j++;
        if (j < ps.length && ps[j] !== w && !ps[j].startsWith('-')) j++;
      }
      if (j < ps.length && conVariable(ps[j])) return { opaco: true };
      if (j < ps.length && ps[j] === w) j++;
      else { ok = false; break; }
    }
    if (ok) return { forma: p.join(' ') };
  }
  return null;
}

// Las opciones de `<programa> api` que llevan valor (la palabra que sigue no es la ruta), y las que mandan campos: con
// campos y sin método, la llamada es un POST
const API_CON_VALOR = new Set(['-X', '--method', '-H', '--header', '-f', '--raw-field', '-F', '--field', '--input', '-q', '--jq',
  '-t', '--template', '--hostname', '-p', '--preview', '--cache', '-R', '--repo']);
const API_CAMPOS = new Set(['-f', '--raw-field', '-F', '--field', '--input']);

// Un pedido creado o juntado por la API de la plataforma (un POST a la ruta de los pedidos, una mutación de graphql), de
// las rutas que declaran los conectores (`changeRequestApi`): `{ forma }`, `{ opaco: true }` si el método, la ruta o la
// consulta de graphql no se pueden leer (una variable, un archivo), o null.
function pedidoPorLaApi(ps, cmd, apis) {
  for (const api of apis) {
    const [prog, sub] = api.command.split(/\s+/);
    if (prog !== cmd) continue;
    let i = 1;
    while (i < ps.length && ps[i].startsWith('-')) i += API_CON_VALOR.has(ps[i]) ? 2 : 1;
    if (i >= ps.length) continue;
    if (conVariable(ps[i])) return { opaco: true };
    if (ps[i] !== sub) continue;
    let metodo = null;
    let opaco = false;
    let campos = false;
    let ruta = null;
    let desdeArchivo = false;
    const valores = [];
    for (let j = i + 1; j < ps.length; j++) {
      const w = ps[j];
      const igual = /^(--[a-z-]+)=([\s\S]*)$/.exec(w);
      // una opción corta con el valor pegado, con o sin `=`: `-XPOST`, `-X=POST`, `-ftitle=t`, `-fquery=…`
      const pegado = !igual && /^-[A-Za-z][\s\S]+$/.exec(w) && API_CON_VALOR.has(w.slice(0, 2)) ? w.slice(0, 2) : null;
      const op = igual ? igual[1] : pegado || w;
      let valor;
      if (igual) valor = igual[2];
      else if (pegado) valor = w.slice(2).replace(/^=/, '');
      else if (API_CON_VALOR.has(w)) { j++; valor = ps[j]; }
      if (op === '-X' || op === '--method') {
        if (valor === undefined || conVariable(valor)) opaco = true;
        else metodo = String(valor).toUpperCase();
        continue;
      }
      if (API_CAMPOS.has(op)) {
        campos = true;
        // el cuerpo entero desde un archivo (o la entrada): una consulta de graphql que no se lee
        if (op === '--input') desdeArchivo = true;
        else if (valor !== undefined) valores.push(String(valor));
        continue;
      }
      if (API_CON_VALOR.has(op) || w.startsWith('-')) continue;
      if (ruta === null) { ruta = w; if (conVariable(w)) opaco = true; }
    }
    if (opaco) return { opaco: true };
    // con un método que escribe o con campos y sin la ruta (que llega por `xargs`, por ejemplo): no se sabe adónde va
    if (ruta === null) { if (campos || (metodo && metodo !== 'GET')) return { opaco: true }; continue; }
    // sin el servidor, la barra, la consulta ni el prefijo de una instalación propia (`api/v3/`, `api/v4/`), en minúsculas
    const camino = ruta.replace(/^https?:\/\/[^/]+\//, '').replace(/^\/+/, '').replace(/[?#][\s\S]*$/, '').replace(/\/+$/, '')
      .replace(/^api\/v\d+\//i, '').toLowerCase();
    if (camino === 'graphql') {
      const mutaciones = api.graphql || [];
      if (!mutaciones.length) continue;
      // la consulta que viene de un archivo o de una variable no se lee
      if (desdeArchivo || valores.some((v) => /^([A-Za-z_]+=)?@/.test(v) || conVariable(v))) return { opaco: true };
      const texto = valores.join('\n');
      // una mutación: el nombre en una consulta que dice `mutation` (un campo de una consulta de lectura no cuenta)
      if (/\bmutation\b/.test(texto) && mutaciones.some((n) => new RegExp(`\\b${n}\\b`).test(texto))) return { forma: `${api.command} graphql` };
      continue;
    }
    const verbo = metodo || (campos ? 'POST' : 'GET');
    const tramos = camino.split('/');
    for (const r of api.routes || []) {
      const patron = r.path.split('/');
      if (r.method === verbo && patron.length === tramos.length && patron.every((t, k) => t === '*' || t.toLowerCase() === tramos[k])) {
        return { forma: `${api.command} ${verbo} ${r.path}` };
      }
    }
  }
  return null;
}

// Un cambio de un pedido que prende el auto-completar (la opción del conector, sin un valor apagado), de lo que declaran
// los conectores (`changeRequestAutoComplete`): `{ forma }`, `{ opaco: true }` si el valor es una variable, o null
// (también con el valor apagado: `false`, `0`, `no`, `off`).
function autoCompletarDe(ps, cmd, autos) {
  for (const a of autos) {
    const palabras = a.command.split(/\s+/);
    if (palabras[0] !== cmd) continue;
    const p = pedidoDe(ps, cmd, [palabras]);
    if (!p) continue;
    if (p.opaco) return p;
    for (let j = 1; j < ps.length; j++) {
      const w = ps[j];
      if (w !== a.option && !w.startsWith(`${a.option}=`)) continue;
      const siguiente = ps[j + 1];
      const v = w.includes('=') ? w.slice(w.indexOf('=') + 1) : (siguiente !== undefined && !siguiente.startsWith('-') ? siguiente : 'true');
      if (conVariable(v)) return { opaco: true };
      if (!/^(false|f|0|n|no|off)$/i.test(v)) return { forma: `${a.command} ${a.option}` };
    }
  }
  return null;
}

// la rama actual dicha por otro comando (`$(git branch --show-current)`, el `git_current_branch` de oh-my-zsh)
const RAMA_ACTUAL = /^(?:\$\(|`)\s*(?:git_current_branch|git branch --show-current|git rev-parse --abbrev-ref HEAD|git symbolic-ref (?:-q )?--short(?: -q)? HEAD)\s*(?:\)|`)$/;
// el destino de cada refspec de un push: la rama, sin `+` ni `refs/heads/` ni `heads/`, que git completa igual
// (`@` y la rama actual son `HEAD`)
const ramaDe = (refspec) => {
  const destino = refspec.includes(':') ? refspec.slice(refspec.indexOf(':') + 1) : refspec;
  const rama = destino.replace(/^\+/, '').replace(/^refs\/heads\//, '').replace(/^heads\//, '') || null;
  return rama === '@' || RAMA_ACTUAL.test(rama || '') ? 'HEAD' : rama;
};
// lo que empuja un refspec (sin `+`): la izquierda de `:`, o el refspec entero si no tiene; un borrado no empuja nada
const origenDe = (refspec) => {
  const o = refspec.includes(':') ? refspec.slice(0, refspec.indexOf(':')) : refspec;
  if (!o) return null;
  return o === '@' || RAMA_ACTUAL.test(o) ? 'HEAD' : o;
};
// una opción larga escrita entera o acortada sin ambigüedad (git pide al menos dos letras después de `--`)
const acorta = (w, opcion) => w.startsWith('--') && !w.includes('=') && w.length >= 4 && opcion.startsWith(w);
const VALOR_SUBMODULOS = /^(check|on-demand|only|no)$/;

const OPACO = 'un comando que no se puede leer';

/**
 * Los comandos que guardan: `[{ tipo: 'commit'|'push'|'pr'|'opaco', forma, dir, remoto, rama, opaco, incierto, borrado,
 * escritos }]`. `borrado`: el push borra la rama (`:rama`, `--delete`, `-d`). `forma` es la forma (`git push`), sin el texto del comando. `remoto` y `rama` del push, si se escribieron
 * (sin ellos los completa `destinoDelPush`); un push con varias ramas da uno por rama, y `--all`/`--mirror` uno que no es
 * la rama del ok. `incierto`: el comando cambia antes a dónde empuja (la rama, la configuración, la refspec `:`, lo que
 * agrega `xargs`). `escritos`: los archivos o carpetas que el comando cambia antes de guardar.
 */
function comandosQueGuardan(command, cwd, home) {
  return leerComando(command, cwd, 0, [], home).cs;
}

// las palabras de un programa que no se encuentra que dicen que puede guardar
const PARECE_GUARDAR = new Set(['commit', 'push', 'pr', 'merge', 'repos']);
// los programas que cambian archivos: con `-i` (sed, perl), con su salida escrita (curl), o siempre
const ESCRIBEN = new Set(['tee', 'touch', 'cp', 'mv', 'rm', 'ln', 'install', 'truncate', 'chmod', 'rsync']);
const ESCRIBEN_EN_LA_CARPETA = new Set(['patch', 'wget', 'tar']);
// el que abre un zip: dónde escribe lo dice `dondeAbreElZip`
const ABREN_ZIP = new Set(['unzip']);
// dónde escribe un `unzip`. Ante cualquier duda, la carpeta del shell, como cualquier programa que escribe ahí: sólo
// afloja lo que se lee seguro.
//   · listar o probar (`-l`, `-t`, `-v`, `-z`, `-Z`) y mandar a la salida (`-p`, `-c`) no escriben, pero sólo cuentan
//     antes del nombre del zip: después van los nombres de adentro, `-x` con su lista y `-d` como palabra propia.
//   · las banderas se leen letra por letra; lo que sigue a `d`, `P`, `O` o `I` (estas dos llevan valor en el unzip de
//     Debian y Fedora) en el mismo grupo es su valor, y si no hay nada pegado lo es la palabra siguiente: «-dout»
//     extrae en «out» aunque traiga una t, y la clave de «-P -l» no es una bandera.
//   · un guion dentro de un grupo (la negación: «--l», «-o-l», «-t--q»), una palabra «--», `-:` (deja que los de
//     adentro salgan de la carpeta de `-d`), una `x` antes del zip y las variables UNZIP / UNZIPOPT (sus opciones van
//     primero) nombradas en el comando no se leen: la carpeta. Puestas desde antes en el entorno no se ven.
//   · extraer escribe en la carpeta de `-d` sólo si hay uno solo, no viene después de `-x` y no trae una variable, un
//     comodín, llaves ni `~` (el shell los cambia); si no, la carpeta del shell.
// Casos: tests/save-brake-archive.test.js
const UNZIP_NO_ESCRIBE = 'ltvzZpc';
const UNZIP_CON_VALOR = 'dPOI';
function dondeAbreElZip(args, dirs) {
  let k = 0;
  let noEscribe = false;
  const destinos = [];
  // las opciones, hasta el nombre del zip
  for (; k < args.length && args[k].startsWith('-'); k++) {
    const w = args[k];
    if (w.length < 2) return dirs;
    for (let j = 1; j < w.length; j++) {
      const c = w[j];
      // la negación («--l», «-o-l»), lo que no es una bandera de unzip, `-:` (deja salir de la carpeta de `-d`) y una `x`
      // antes del zip (en el unzip de FreeBSD lleva valor) no se leen
      if (!/[A-Za-z0-9$^]/.test(c) || c === 'x') return dirs;
      if (UNZIP_CON_VALOR.includes(c)) {
        const v = j + 1 < w.length ? w.slice(j + 1) : args[++k];
        if (v === undefined) return dirs;
        if (c === 'd') destinos.push(v);
        break;
      }
      if (UNZIP_NO_ESCRIBE.includes(c)) noEscribe = true;
    }
  }
  if (noEscribe) return [];
  // después del nombre del zip: los de adentro, `-x` con su lista y `-d <carpeta>`
  let conExcluidos = false;
  for (k += 1; k < args.length; k++) {
    const w = args[k];
    if (w === '-x') conExcluidos = true;
    else if (w === '-d' && !conExcluidos && args[k + 1] !== undefined) destinos.push(args[++k]);
    else if (w.startsWith('-')) return dirs;
  }
  if (destinos.length !== 1) return dirs;
  const destino = destinos[0];
  if (conVariable(destino) || /[*?[\]{}~]/.test(destino) || destino === '') return dirs;
  return dirs.map((d) => path.resolve(d, destino));
}

// un archivo nombrado que existe, o cuya carpeta existe (el que se crea): `s/a/b/` de un sed no lo es
function rutasEscritas(args, dirs) {
  const out = [];
  for (const a of args) {
    if (!a || a.startsWith('-') || conVariable(a)) continue;
    const r = rutaEscrita(a);
    if (r === null) continue;
    for (const d of dirs) { const p = path.resolve(d, r); if (fs.existsSync(p) || esCarpeta(path.dirname(p))) out.push(p); }
  }
  return out;
}

// los comandos que mueven la carpeta del shell (`chdir`, el `cd` de zsh)
const MUEVEN = new Set(['cd', 'chdir', 'pushd', 'popd']);
const MUEVE_ADENTRO = /(\$\(|`|<\(|>\(|\(|\{)\s*(cd|chdir|pushd|popd)(\s|$|\))/;
/**
 * ¿El lector asegura la carpeta donde corre cada guardado? Sólo si cada `cd`, `pushd` o `popd` está en la cadena inicial
 * del comando, unida por `&&` o `;` y no seguida de `|` o `&`, y cada `popd` tiene su `pushd`. Un `cd` después de otro
 * comando es condicional (`false && cd F`), y uno dentro de un `if`, un bucle, un grupo o una sustitución puede no
 * ocurrir: el lector no intenta saber si ocurre, y quien mide mide también la carpeta de la sesión.
 */
function carpetaSegura(command) {
  const texto = String(command || '');
  let tramos;
  try { tramos = SP().lex(SP().sinHeredocs(texto), { keepSubst: true }); } catch (_) { return false; }
  // el partidor común no deja la marca de un grupo: un grupo que empieza cambiando de carpeta no la asegura (uno que
  // la cambia más adelante ya cortó la cadena del comienzo)
  if (fueraDeComillas(texto, GRUPO_QUE_MUEVE)) return false;
  let enCadena = true;
  let pushds = 0;
  for (let i = 0; i < tramos.length; i++) {
    const t = tramos[i];
    const ws = palabrasDelShell(t.texto);
    const mueve = ws.some((w) => MUEVEN.has(w)) || MUEVE_ADENTRO.test(t.texto);
    const unido = i === 0 || ['&&', ';', '\n'].includes(tramos[i - 1].sep);
    // un `cd` con opciones (`--`, `-P`, `-q`) el lector puede leerlo mal: no asegura la carpeta
    const conOpciones = ws.slice(1).some((w) => w.startsWith('-'));
    if (enCadena && MUEVEN.has(ws[0]) && unido && !conOpciones && !['|', '&', '||'].includes(t.sep) && ws.filter((w) => MUEVEN.has(w)).length === 1 && !MUEVE_ADENTRO.test(t.texto)) {
      if (ws[0] === 'pushd') pushds += 1;
      if (ws[0] === 'popd') { if (!pushds) return false; pushds -= 1; }
      continue;
    }
    enCadena = false;
    if (mueve) return false;
  }
  return true;
}

/**
 * `{ cs, dudas, segura }`: los comandos que guardan (`comandosQueGuardan`) y si algo del comando no se pudo leer con certeza,
 * guarde o no (un alias de git encadenado o que no es de git, un programa que no se encuentra y dice guardar, además de
 * lo que anota `porComando`).
 */
function leerComando(command, cwd, depth = 0, dudas = [], home) {
  const out = [];
  // `puedeEmpujar`: un git (o un programa en una variable) que puede ser un empuje: fuera de una ejecución, pregunta (T-1906)
  const opaco = (dir, puedeEmpujar = false) => out.push({ tipo: 'opaco', forma: OPACO, dir, opaco: true, ...(puedeEmpujar ? { puedeEmpujar: true } : {}) });
  // lo que el comando hizo antes, en orden: los archivos que cambió y si cambió la rama
  const escritos = [];
  let cambioLaRama = false;
  const guardar = (c) => out.push({ ...c, escritos: [...escritos] });
  const ctx0 = nuevoCtx([cwd], dudas, home);
  porComando(command, (ps, cmd, ctx) => {
    leer(ps, cmd, ctx);
    escritos.push(...rutasEscritas(ctx.archivos, ctx.dirs));
  }, 0, ctx0);
  // un `cd` que el lector siguió dentro de otro texto no está en la cadena inicial: no asegura la carpeta
  return { cs: out, dudas, segura: depth > 0 || (carpetaSegura(command) && !ctx0.movidas.length) };

  function leer(ps, cmd, ctx) {
    // el comando desde una variable: no se sabe qué corre
    if (programaVariable(ps[0])) {
      if (ps.slice(1).some(diceGuardar(PALABRAS_QUE_GUARDAN))) opaco(ctx.dirs[0], ps.slice(1).includes('push'));
      return;
    }
    // la forma con guion (`git-commit`, `…/git-core/git-push`) es el mismo subcomando
    const conGuion = /^git-(.+)$/.exec(cmd);
    if (conGuion && esDeGit(conGuion[1])) { ps = ['git', conGuion[1], ...ps.slice(1)]; cmd = 'git'; }
    if (cmd === 'git') return leerUnGit(ps, ctx);
    // los programas de la plataforma: guarda el pedido que se crea o se mergea (`borrador` si el conector dice que sale
    // así) y el comando que pasa un borrador a listo; sin la lista de los conectores, uno que dice `pr` no se lee
    const plataforma = deLaPlataforma();
    if (!plataforma && !INOFENSIVOS.has(cmd) && ps.slice(1).includes('pr')) { ctx.dudar(); return; }
    if (plataforma && plataforma.programas.has(cmd)) {
      const args = ps.slice(1);
      const p = pedidoDe(ps, cmd, plataforma.pedidos);
      if (p && p.opaco) { opaco(ctx.dirs[0]); return; }
      if (p) {
        const draft = plataforma.borradores.get(p.forma);
        const claro = !!draft && esBorrador(args, draft, ctx.xargs);
        const dudoso = draft && !claro ? borradorDudoso(args, draft) : null;
        // al crear: el auto-completar que el conector declara para esa forma (con el valor en una variable, cuenta como
        // puesto) y la opción del borrador, para decir cómo se escribe (`frenoDelPrivado`)
        const crea = !/(^|\s)merge$/.test(p.forma);
        const auto = crea ? autoCompletarDe(ps, cmd, plataforma.autos.filter((x) => x.command === p.forma)) : null;
        const opcionBorrador = draft && draft.options && draft.options[0] ? draft.options[0].name : null;
        // con la duda «opaca», la letra de los archivos de argumentos, para nombrar la palabra en la pista (`pistaDelBorrador`)
        const letra = dudoso === 'opaca' && draft.argumentFiles ? { letraDeArchivo: draft.argumentFiles } : {};
        guardar({ tipo: 'pr', forma: p.forma, dir: ctx.dirs[0], palabras: args, ...(claro ? { borrador: true } : {}), ...(dudoso ? { borradorDudoso: dudoso, ...letra } : {}),
          ...(crea ? { crea: true } : {}), ...(auto ? { autoCompletar: true } : {}), ...(opcionBorrador ? { opcionBorrador } : {}) });
        return;
      }
      // el pedido por la API de la plataforma, o el auto-completar prendido con un cambio del pedido (fila 189b)
      const a = pedidoPorLaApi(ps, cmd, plataforma.apis) || autoCompletarDe(ps, cmd, plataforma.autos);
      if (a && a.opaco) { opaco(ctx.dirs[0]); return; }
      if (a) { guardar({ tipo: 'pr', forma: a.forma, dir: ctx.dirs[0], palabras: args }); return; }
      const l = pedidoDe(ps, cmd, plataforma.listos.map((x) => x.words));
      if (l && l.opaco) opaco(ctx.dirs[0]);
      else if (l && marcaListo(args, plataforma.listos.find((x) => x.words.join(' ') === l.forma), ctx.xargs)) {
        guardar({ tipo: 'pr', forma: l.forma, dir: ctx.dirs[0], palabras: args, listo: true });
      }
      return;
    }
    // un programa que corre git por su cuenta. Si además cambia de carpeta por su cuenta (`process.chdir`, `os.chdir`,
    // `Dir.chdir`), el lector no sabe dónde guarda: lo dice con una duda
    if (!INOFENSIVOS.has(cmd) && nombraUnGuardado(ps.slice(1))) {
      if (ps.slice(1).some((w) => /\bchdir\s*\(/.test(w))) ctx.dudar();
      // `git` y `push` como palabras sueltas (`find -exec git push`, `watch git push`), o dentro del texto de un programa
      // que corre su texto (`watch 'git push'`, `su -c`, `trap`, `find -exec sh -c`): el programa corre un empuje. El
      // empuje nombrado dentro del texto de otro programa (el detalle de una ficha, un mensaje) no (T-1906)
      const corre = CORREN_SU_TEXTO.has(cmd);
      const ws = ps.slice(1).flatMap((w) => (corre ? w.split(/[\s'"`();|&]+/) : [w])).filter(Boolean).map(normal);
      opaco(ctx.dirs[0], ws.includes('git') && ws.slice(ws.indexOf('git') + 1).includes('push'));
      return;
    }
    // un programa que no se encuentra (ni del shell, ni en el PATH, ni alias o función de la sesión) y dice guardar
    if (noSeEncuentra(ps[0], ctx.home, ctx.dirs[0]) && ps.slice(1).some(diceGuardar(PARECE_GUARDAR))) { ctx.dudar(); return; }
    // los que cambian archivos antes de un commit o un push
    const args = ps.slice(1);
    if (ESCRIBEN.has(cmd) || (cmd === 'sed' && args.some((a) => /^(-i|--in-place)/.test(a))) || (cmd === 'perl' && args.some((a) => /^-\w*i/.test(a)))) {
      escritos.push(...rutasEscritas(args, ctx.dirs));
    } else if (cmd === 'curl') {
      for (let k = 0; k < args.length; k++) if (/^(-o|--output)$/.test(args[k])) escritos.push(...rutasEscritas([args[k + 1]], ctx.dirs));
    } else if (cmd === 'dd') {
      escritos.push(...rutasEscritas(args.filter((a) => a.startsWith('of=')).map((a) => a.slice(3)), ctx.dirs));
    } else if (ABREN_ZIP.has(cmd)) {
      // las opciones de las variables UNZIP / UNZIPOPT van antes que las de la línea (un «--» ahí niega el `-l`): si el
      // comando las nombra, la carpeta del shell
      escritos.push(...(/UNZIP/.test(command) ? ctx.dirs : dondeAbreElZip(args, ctx.dirs)));
    } else if (ESCRIBEN_EN_LA_CARPETA.has(cmd)) escritos.push(...ctx.dirs);
  }

  function leerUnGit(ps, ctx) {
    const g = leerGit(ps, ctx);
    let sub = g.sub;
    let resto = ps.slice(g.i + 1);
    // las palabras que `xargs` agrega por la entrada pueden ser el subcomando
    if (sub === undefined) { if (ctx.xargs) ctx.dudar(); return; }
    if (conVariable(sub)) { opaco(ctx.dirs[0], true); return; }
    const dudoso = g.opaco || ctx.cdOpaco;
    // un subcomando que no es de git: un alias (hasta cuatro, encadenados), o algo que no se lee (la corrección
    // automática de git, otro programa `git-<nombre>`)
    for (let vuelta = 0; !esDeGit(sub); vuelta++) {
      if (dudoso) { opaco(ctx.dirs[0], true); return; }
      if (vuelta === 4) { ctx.dudar(); return; }
      const clave = sub.toLowerCase();
      let exp;
      try { exp = Object.prototype.hasOwnProperty.call(g.alias, clave) ? g.alias[clave] : aliasDelRepo(g.dirs[0], sub); } catch (_) { opaco(ctx.dirs[0], true); return; }
      if (exp === null) { ctx.dudar(); return; }
      if (exp.startsWith('!')) {
        if (depth < 4) for (const d of g.dirs) out.push(...leerComando(`${exp.slice(1)} ${resto.join(' ')}`, d, depth + 1, dudas, ctx.home).cs);
        else ctx.dudar();
        return;
      }
      const e = palabrasDelShell(exp);
      if (!e.length) return;
      sub = e[0];
      resto = [...e.slice(1), ...resto];
      if (conVariable(sub)) { opaco(ctx.dirs[0], true); return; }
    }
    if (ESCRIBEN_EN_GIT.has(sub)) escritos.push(...g.dirs);
    if (CAMBIAN_LA_RAMA.has(sub) && !soloMira(sub, resto)) cambioLaRama = true;
    if (sub !== 'commit' && sub !== 'push') return;
    // un empuje de prueba (`--dry-run`, `-n`) no manda nada, se lea o no su carpeta
    if (dudoso) { opaco(ctx.dirs[0], sub === 'push' && !resto.some((w) => acorta(w, '--dry-run') || /^-[A-Za-z]*n[A-Za-z]*$/.test(w))); return; }
    for (const dir of g.dirs) {
      if (sub === 'commit') { guardar({ tipo: 'commit', forma: 'git commit', dir }); continue; }
      // `-o`/`--push-option` y `--repo` llevan valor aparte: su valor no es el remoto. `--recurse-submodules` también,
      // cuando lo que sigue es uno de sus valores
      const conValor = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);
      const limpios = [];
      let todas = false;
      // `--tags` manda todas las etiquetas, además de las ramas escritas (sin ninguna, sólo las etiquetas)
      let etiquetas = false;
      let borraTodo = false;
      // un empuje de prueba (`--dry-run`, `-n`) no manda nada: fuera de una ejecución no pregunta
      let simulado = false;
      for (let k = 0; k < resto.length; k++) {
        const w = resto[k];
        if (conValor.has(w) || (w === '--recurse-submodules' && VALOR_SUBMODULOS.test(resto[k + 1] || ''))) { k += 1; continue; }
        if (acorta(w, '--dry-run') || /^-[A-Za-z]*n[A-Za-z]*$/.test(w)) simulado = true;
        // git acepta una opción larga acortada mientras no sea ambigua (`--al`, `--del`), y las cortas juntas
        // (`-fd`): un borrado o «todas las ramas» escritos así son lo mismo
        if (['--all', '--mirror', '--branches'].some((o) => acorta(w, o))) todas = true;
        if (acorta(w, '--tags')) etiquetas = true;
        if (acorta(w, '--delete') || /^-[A-Za-z]*d[A-Za-z]*$/.test(w)) borraTodo = true;
        if (!w.startsWith('-')) limpios.push(w);
      }
      const [remoto, ...refspecs] = limpios;
      // un patrón (`refs/heads/*:refs/heads/*`, `*:*`, `ma*`): git lo abre en todas las ramas que coinciden, main incluida
      if (refspecs.some((r) => r.includes('*'))) todas = true;
      // sin una rama escrita, o con `HEAD`, el destino sale del estado de antes del comando: si el comando cambió la
      // rama, ya no es ése
      const sinRamaEscrita = !refspecs.length || refspecs.some((r) => ramaDe(r) === 'HEAD');
      // una rama que sale de otro comando o de una variable que no se conoce: no se sabe cuál es
      const ramaArmada = refspecs.some((r) => /[$`]/.test(ramaDe(r) || ''));
      const incierto = g.cambiaDestino || !!ctx.xargs || refspecs.includes(':') || ramaArmada || (cambioLaRama && sinRamaEscrita);
      // un borrado (`:rama`, `+:rama`, `--delete`, `-d`) no es un empuje común a esa rama: cambia la rama del equipo.
      // `origen`: lo que se empuja (la rama o el commit de la izquierda del refspec; sin refspec, la rama actual)
      const push = (rama, borra, origen) => guardar({ tipo: 'push', forma: 'git push', dir, remoto: remoto || null, rama,
        origen: borra ? null : origen, ...(incierto ? { incierto: true } : {}), ...(borra ? { borrado: true } : {}),
        ...(simulado ? { simulado: true } : {}) });
      if (todas) push(TODAS_LAS_RAMAS, borraTodo, null);
      else if (!refspecs.length) { if (!etiquetas) push(null, borraTodo, 'HEAD'); } else {
        for (const r of refspecs) {
          const sinMas = r.replace(/^\+/, '');
          push(r === ':' ? null : ramaDe(r), borraTodo || (sinMas.startsWith(':') && sinMas !== ':'), origenDe(sinMas));
        }
      }
      if (etiquetas && !todas) push(LAS_ETIQUETAS, borraTodo, null);
    }
  }
}

// los repos de la corrida. Una ruta de la corrida (el repo o la story) que no está en ningún repo de git no tiene nada
// que guardar: sale de la cuenta, y sin ninguna de las dos la corrida no guarda en ningún repo
function reposDe(marker) {
  const s = SO();
  const enGit = (p) => p && s.raizDe(p) !== null;
  const m = { ...marker, repoPath: enGit(marker.repoPath) ? marker.repoPath : undefined, storyPath: enGit(marker.storyPath) ? marker.storyPath : undefined };
  if (!m.repoPath && !m.storyPath) return [];
  const hermanos = m.repoPath ? require('./companion-repos.js').companionRoots(path.resolve(m.repoPath), m.storyPath || undefined) : [];
  return s.reposDeLaCorrida({ marker: m, hermanos });
}

// ── la decisión ─────────────────────────────────────────────────────────────────────────────────────────────────────

const COMO_SE_AUTORIZA = 'Antes de guardar, el arnés le pregunta a la persona en la ventana de permiso; con el sí, guarda.';
// lo que no se lee con certeza, durante una corrida y antes de «Preparar el pull request»: no se sabe qué guardaría ni a dónde, y se
// pregunta igual
function preguntaNoLeo(story) {
  return `¿GUARDO? no pude leer este comando; si guarda, es de la corrida de ${story}. ${COMO_SE_AUTORIZA}`;
}

// ── a dónde va un empuje ────────────────────────────────────────────────────────────────────────────────────────────

// Las ramas que comparte el equipo: lo que se empuja ahí sale hacia el equipo igual que un pedido, aunque no haya
// pedido (hay productos que commitean en `dev` y lo empujan). Las mismas que cuida GIT-C1 en el freno de la sesión
// (scripts/hooks/safety-guard-pre.sh). Otra rama es de trabajo.
const RAMAS_COMPARTIDAS = Object.freeze(['main', 'master', 'dev']);
const esCompartida = (rama) => RAMAS_COMPARTIDAS.includes(rama) || /^release\//.test(rama);
const TODAS_LAS_RAMAS = 'todas las ramas (--all o --mirror)';
const LAS_ETIQUETAS = 'todas las etiquetas (--tags)';
// Todo git del freno lee los objetos de verdad, sin reemplazos ni injertos (T-1775): el empuje manda los commits de verdad,
// y la lista de lo que sale armada con un `git replace` de la punta escondía una ruta de riesgo alto. El ayudante es el de
// scripts/lib/clean-git-env.js; con las skills en un clon aparte, sin él, al menos sin los reemplazos.
function ambienteGit() {
  try { return require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js')).objetosDeVerdad(); } catch (_) {
    return { ...process.env, GIT_NO_REPLACE_OBJECTS: '1' };
  }
}
// Sin carpeta (`dir` undefined) git falla, como con una que no existe: nunca contesta por la carpeta de este proceso.
function askGit(dir, args, timeout = 'none') {
  return require('./path-resolver.js').spawnGit(String(dir), args, { env: ambienteGit(), timeout, maxBuffer: 1024 * 1024 });
}
function gitEn(dir, args) {
  const r = askGit(dir, args);
  return r.status === 0 ? String(r.stdout || '').trim() : null;
}
// Una clave de la configuración de git: su valor, null si no está (salida 1) o undefined si git no pudo decirlo.
function configDe(dir, args) {
  const r = askGit(dir, ['config', ...args]);
  if (r.status === 0) return String(r.stdout || '').trim();
  return r.status === 1 ? null : undefined;
}
/**
 * La rama de destino de un push: `{ rama, compartida, pista }`. La escrita en el comando; `HEAD` (`HEAD`, `@` o la rama
 * actual dicha por otro comando) es la rama actual de antes del comando; sin destino escrito, la rama de empuje de la
 * actual (`@{push}`), que puede no ser la actual (`push.default upstream` lleva `dev` a `main`). Lo que no se lee con
 * certeza (un borrado, todas las ramas, un destino `incierto`, HEAD suelto o un `@{push}` que no se resuelve) se juzga
 * compartido: lo que no se leyó no sale sin la foto. `pista`: el destino no se leyó y escribirlo lo resuelve.
 */
function destinoDelEmpuje(c) {
  const compartida = (pista) => ({ rama: null, compartida: true, pista });
  if (c.borrado || c.rama === TODAS_LAS_RAMAS || c.rama === LAS_ETIQUETAS) return compartida(false);
  if (c.incierto) return compartida(true);
  let rama = c.rama;
  if (rama === 'HEAD' || rama === null) {
    const actual = c.dir ? gitEn(c.dir, ['symbolic-ref', '--short', '-q', 'HEAD']) : null;
    if (!actual) return compartida(true);
    if (rama === 'HEAD') rama = actual;
    else {
      // sin destino escrito, la configuración del repo puede llevar el empuje a varias ramas (main incluida), y `@{push}`
      // nombra una sola: `push.default matching`, un `remote.<r>.push` o un `remote.<r>.mirror`. Una configuración que no
      // se pudo leer puede ser cualquiera de esas
      const porDefecto = configDe(c.dir, ['--get', 'push.default']);
      const remotos = configDe(c.dir, ['--get-regexp', '^remote\\..*\\.(push|mirror)$']);
      if (porDefecto === undefined || remotos === undefined || porDefecto === 'matching') return compartida(true);
      if (remotos && remotos.split('\n').some((l) => /\.push\s/.test(l) || /\.mirror\s+true$/i.test(l.trim()))) return compartida(true);
      const empuje = gitEn(c.dir, ['rev-parse', '--abbrev-ref', '@{push}']);
      const remoto = gitEn(c.dir, ['for-each-ref', '--format=%(push:remotename)', `refs/heads/${actual}`]);
      if (!empuje || !remoto || !empuje.startsWith(`${remoto}/`)) return compartida(true);
      rama = empuje.slice(remoto.length + 1);
    }
  }
  return { rama, compartida: esCompartida(rama), pista: false };
}

// ── el pedido preparado ─────────────────────────────────────────────────────────────────────────────────────────────

// El paso «Preparar el pull request»: al cerrarlo, `marker.js` toma la foto del árbol de cada repo de la corrida
// (`prepareCommitHuellas`) después de las verificaciones del cierre. Lo que sale hacia el equipo tiene que ser lo de esa
// foto: así las verificaciones valen para lo que sale, sin repetirlas acá.
const PASO_PREPARAR = 'prepare-commit';
const cerrarPaso11 = () => `node ${require('./story-gate.js').MARKER_JS} complete-step prepare-commit`;
const textoSinPreparar = () => `🔒 el pull request sale después de preparar: cerrá «Preparar el pull request» (${cerrarPaso11()}).`;
// la salida del pedido que no es de la historia (el arreglo que destraba su cierre): el freno no se afloja, la coordinadora
// cierra la ejecución y se reabre después (decisión 4 de la 8.151: un pedido durante la corrida es de la corrida)
const textoSalidaDelPedido = (story, sid) => `   Si este pedido no es de la historia ${story}, la coordinadora cierra la ejecución con node ${require('./story-gate.js').MARKER_JS} clear-session ${sid} y se reabre cuando entre.`;
const textoCambio = (repo) => `🔒 el código cambió después de preparar el pull request (${repo}): volvé a correr los revisores de lo que cambió y ${cerrarPaso11()}.`;
const textoEmpujado = (repo) => `🔒 lo empujado a la rama no es lo preparado (${repo}): empujá la rama de trabajo (\`git push\`) antes de marcar listo o mergear el pull request.`;
const textoSinSeguir = (repo, rutas) => `🔒 lo empujado a la rama no es lo preparado (${repo}): lo preparado tiene archivos sin seguir que la rama no tiene: ${rutas.slice(0, 5).join(', ')}${rutas.length > 5 ? ` y ${rutas.length - 5} más` : ''}. Si van en el pull request, commitealos y empujalos; si no, sacalos de la copia (o agregalos a \`.git/info/exclude\`) y repetí «Preparar el pull request» (${cerrarPaso11()}).`;
const textoSinRemota = (repo) => `🔒 no pude leer lo empujado a la rama (${repo}): sin su rama de seguimiento no sé qué sale. Empujala con \`git push -u origin <rama>\` antes de marcar listo o mergear el pull request.`;
const textoSinPunta = (repo, motivo) => `🔒 no pude comprobar lo empujado a la rama (${repo}: ${motivo}): sin leer su punta en el remoto no sé qué sale en el pull request. Revisá la conexión con el remoto y volvé a intentarlo.`;
const textoNoComprobado = (motivo) => `🔒 no pude comprobar que el código es el que se preparó (${motivo}): repetí «Preparar el pull request».`;
const textoFueraDeLaFoto = (repo) => `🔒 ${repo} cambió después de preparar y no está en la foto: repetí «Preparar el pull request».`;
const TEXTO_MARCADOR = '🔒 no pude leer el marcador de la corrida: no sé si el pull request está preparado.';

// `approvals.local_commit` del perfil del equipo: con `coordinator`, el commit de una corrida lleva antes el ok de guardar
// de la coordinadora (`marker.js approve-save`, la firma `save`); con `agent` o sin valor, lo hace el agente solo.
const COMMIT_POR_LA_COORDINADORA = 'coordinator';
const TEXTO_COMMIT_COORDINADORA = '🔒 tu organización pide que la coordinadora firme cada commit: `marker.js approve-save`';
/**
 * Quién firma el commit de una corrida según el perfil del equipo del árbol: `{ valor }` (`agent` o `coordinator`), o
 * `{ noSe }` con el motivo si el perfil o la clave no se leen. Cuenta sólo el perfil del árbol: ni la variable que
 * señala otro perfil ni el archivo de la máquina, que el agente puede escribir y con eso se sacaría la firma. `arnes`:
 * otra raíz del árbol, para las pruebas. Nunca tira.
 */
function commitLocalDelPerfil({ home, arnes } = {}) {
  let TC;
  try { TC = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'tycon-config.js')); } catch (e) {
    return { noSe: `no cargué el lector de configuración (${e.message})` };
  }
  try {
    const raiz = arnes || TC.RAIZ_ARNES;
    const delArbol = TC.perfilDelArbol(raiz).ruta;
    const c = TC.cargar({ env: {}, ...(home ? { home } : {}), arnes: raiz });
    const delPerfil = c.errores.filter((e) => e.archivo === delArbol);
    const roto = delPerfil.find((e) => e.clave === null);
    if (roto) return { noSe: `el perfil del equipo no se puede leer (${roto.motivo})` };
    const mala = delPerfil.find((e) => e.clave === 'approvals' || e.clave === 'approvals.local_commit');
    if (mala) return { noSe: `${mala.clave} del perfil del equipo no se entiende (${mala.motivo})` };
    const v = c.valores && c.valores.approvals ? c.valores.approvals.local_commit : undefined;
    return { valor: v === COMMIT_POR_LA_COORDINADORA ? v : 'agent' };
  } catch (e) {
    return { noSe: `no pude leer el perfil del equipo (${e.message})` };
  }
}
/** La ventana del commit cuando el perfil no dice con certeza quién lo firma: ni pasa callado ni frena. */
function preguntaCommitNoSe(forma, storyId, motivo) {
  return `¿GUARDO? «${forma}»${storyId ? `, de la corrida de ${storyId}` : ''}: ${motivo}, y no sé si tu organización pide que la coordinadora firme cada commit. ${COMO_SE_AUTORIZA}`;
}
/** Por qué el ok de guardar de la corrida no cubre un commit en `dirs`, o null si lo cubre. */
function okDeGuardarQueNoCubre(m, dirs) {
  const ok = m.saveOk;
  if (ok && (ok.storyId !== m.storyId || ok.startedAt !== (m.startedAt || null))) return 'el ok de guardar es de otra corrida: hay que pedir otro';
  for (const dir of dirs.length ? dirs : [null]) {
    let r;
    try { r = SO().vigente({ saveOk: ok, repoActual: dir }); } catch (e) { return `no pude comprobar el ok de guardar (${e.message})`; }
    if (!r.ok) return r.motivo;
  }
  return null;
}
const PISTA_DESTINO = ' Si el empuje va a tu rama de trabajo, escribí el destino: `git push -u origin <rama>`.';
const PISTA_BORRADOR = {
  posicion: '   Si es un borrador, escribí su opción justo después del comando, antes de las otras: detrás de otra opción puede ser su valor y no se lee como borrador.',
  opaca: '   Si es un borrador, escribí el comando entero, sin variables, sustituciones ni archivos de argumentos: lo que traen puede ser otra opción que lo publica.',
};
// La pista del pedido `c` cuya opción del borrador no se leyó con certeza: con la duda «opaca», nombra la primera palabra
// que no se ve entera y por qué, en un renglón, y cómo escribirlo. La palabra va cortada y sin saltos de línea.
function pistaDelBorrador(c) {
  if (c.borradorDudoso !== 'opaca') return PISTA_BORRADOR[c.borradorDudoso] || PISTA_BORRADOR.posicion;
  const palabra = (c.palabras || []).find((w) => palabraOpaca(w, c.letraDeArchivo));
  if (!palabra) return PISTA_BORRADOR.opaca;
  const corta = String(palabra).replace(/\s+/g, ' ');
  const vista = corta.length > 40 ? `${corta.slice(0, 39)}…` : corta;
  const porArchivo = !!c.letraDeArchivo && String(palabra).startsWith(c.letraDeArchivo);
  const porQue = porArchivo ? `el programa la cambia por lo que trae ese archivo antes de leer sus opciones: escribí el texto a la vista, sin ${c.letraDeArchivo}`
    : 'trae $ o comillas invertidas, que el shell puede convertir en otra opción: sacalos del texto (entre comillas simples también cuentan)';
  return `${PISTA_BORRADOR.opaca} No lo leí como borrador por «${vista}»: ${porQue}.`;
}
const textoEscribe = (que) => `🔒 este comando cambia el código antes de que salga (${que}): corré el cambio aparte y, si cambió el código, volvé a preparar el pull request.`;
// el paso cerrado, por su nombre (también en un marcador sin el número de esquema) o, en el esquema viejo, por su
// número de entonces (el 8)
const pasoPreparado = (m) => (Array.isArray(m.stepsCompleted) && m.stepsCompleted.map(String).includes(PASO_PREPARAR))
  || require('./run-facts.js').isDone(m, PASO_PREPARAR);

/**
 * ¿Lo que sale es lo que se preparó? `{ ok, repos }` o `{ texto }`. «Preparar el pull request» cerrado, su foto presente y medible, cada
 * repo de la foto en su rama y con su árbol (sin commitear, o commiteado igual: la misma comparación que `vigente` de
 * save-ok.js), y ningún repo de la corrida con cambios fuera de la foto. Lo que no se mide no pasa.
 * `salientes`: lo que manda cada comando (`{ dir, origen }`): el commit de `origen` tiene que ser el de la foto (lo de
 * antes de preparar, sin commitear todavía) o tener su mismo árbol (lo preparado, commiteado). Otra rama, o un commit
 * que el disco ya no muestra, no es lo preparado aunque el disco lo sea.
 */
function preparado(m, salientes = [], home) {
  const suspendido = preparadoPorLaSuspension(m, home);
  if (suspendido) return suspendido;
  if (!pasoPreparado(m)) return { texto: textoSinPreparar() };
  const pase = paseSinResultado(m) || paseConHallazgosDespuesDePreparar(m);
  if (pase) return { texto: pase };
  const fotos = m.prepareCommitHuellas;
  // una foto vacía es la de una toma que falló al cerrar el paso: falta, no «no hay nada»
  if (!Array.isArray(fotos) || !fotos.length) return { texto: textoNoComprobado('falta la foto de «Preparar el pull request»') };
  const so = SO();
  for (const f of fotos) {
    if (!f || !f.repo || !f.arbol) return { texto: textoNoComprobado(`${(f && f.repo) || 'un repo'}: la foto no lo midió${f && f.error ? `, ${f.error}` : ''}`) };
    const ahora = so.huella(f.repo, so.comoLaFoto(f));
    if (ahora.error) return { texto: textoNoComprobado(`${f.repo}: ${ahora.error}`) };
    if (ahora.rama !== f.rama || ahora.arbol !== f.arbol) return { texto: textoCambio(f.repo) };
  }
  let repos;
  try { repos = reposDe(m); } catch (e) { return { texto: textoNoComprobado(`los repos de la corrida: ${e.message}`) }; }
  // la foto y la corrida pueden nombrar el mismo repo escrito de otra forma (en Windows, `D:/a/…` y `D:\a\…`): se
  // comparan como las compara el sistema
  const { pathKey, samePath } = require('./path-resolver.js');
  const enLaFoto = new Set(fotos.map((f) => pathKey(f.repo)));
  for (const r of repos) if (!enLaFoto.has(pathKey(r)) && so.tieneCambios(r)) return { texto: textoFueraDeLaFoto(r) };
  for (const s of salientes) {
    if (!s || (!s.origen && !s.remoto)) continue;
    let raiz = null;
    try { raiz = s.dir ? so.raizDe(s.dir) : null; } catch (_) { raiz = null; }
    // un pull request sale del repo donde se abre; sin ubicarlo, de cualquiera de la foto
    const deLaFoto = fotos.filter((f) => !raiz || samePath(f.repo, raiz));
    // la rama remota que se lee es la del repo de la foto: un pedido que se abre desde otro repo no sale de esa rama
    if (s.remoto && raiz && !deLaFoto.length) continue;
    for (const f of deLaFoto.length ? deLaFoto : fotos) {
      // una foto sin el campo `cabeza` es de antes de este control: se mide sólo el disco, como cuando se tomó. Con el
      // campo en null (la rama no tenía commits), lo que se empuja se compara por el árbol
      if (!Object.prototype.hasOwnProperty.call(f, 'cabeza')) continue;
      // la rama de un pedido, leída en el remoto: lo que sale es su punta allá, no la copia local, que puede estar
      // vieja. Sin ella no se sabe qué sale, y con otro árbol sale lo de antes. Al crear, una rama que todavía no está
      // en el remoto la empuja el mismo comando (o el comando falla): se mide lo local, abajo
      if (s.remoto) {
        const c = so.puntaRemota(f.repo, undefined, so.comoLaFoto(f));
        if (c.falta && s.crear) continue;
        if (c.falta) return { texto: textoSinRemota(f.repo) };
        if (c.error) return { texto: textoSinPunta(f.repo, c.error) };
        // por el árbol, sin el atajo de la cabeza: con la foto tomada sin commitear, el remoto en el commit de antes
        // de preparar es justo lo que no tiene que salir
        if (c.arbol !== f.arbol) {
          // la diferencia puede ser sólo lo sin seguir que entró en la foto: empujar no la arregla, así que se nombra
          const s2 = so.sinSeguirQueSeparan(f.repo, f.arbol, c.arbol);
          if (s2.rutas && s2.rutas.length) return { texto: textoSinSeguir(f.repo, s2.rutas) };
          return { texto: textoEmpujado(f.repo) };
        }
        continue;
      }
      const c = so.arbolDelCommit(f.repo, s.origen, so.comoLaFoto(f));
      // lo que no existe en el repo no sale (git rechaza el empuje); lo que no se pudo medir, no pasa. El texto no
      // repite lo escrito en el comando
      if (c.falta) continue;
      if (c.error) return { texto: textoNoComprobado(`${f.repo}: no pude medir lo que se empuja`) };
      if (!(f.cabeza && c.commit === f.cabeza) && c.arbol !== f.arbol) return { texto: textoCambio(f.repo) };
    }
  }
  return { ok: true, repos: fotos.map((f) => f.repo) };
}

/**
 * El pase adversarial lanzado y sin resultado anotado: «Preparar» lo deja seguir para no trabar la sesión mientras el pase
 * corre, y lo que sale (el pedido, el empuje después de preparar) lo espera acá (T-1297). El texto del freno, o null si
 * el modo de trabajo no tiene el pase, si pasó o si nunca se atendió (eso lo frena «Preparar»). Lo que no se lee frena.
 */
function paseSinResultado(m) {
  try {
    if (!require('./run-facts.js').has(m, 'adversarial-pass')) return null;
    const v = require('./adversarial-verdict.js').veredictoPaseAdversarial(m);
    // todo lo que no pasó frena, también lo que el pase anotó después de «Preparar» (un resultado no medido, un registro
    // ilegible). Menos el pase nunca lanzado ni salteado: lo frena siempre «Preparar», y la pregunta del pedido lo
    // muestra como «Pase: no medido»
    if (v.veredicto === 'paso' || v.motivo === 'no-atendido') return null;
    const como = v.motivo === 'sin-resultado' || v.motivo === 'resultado-de-otro-lanzamiento'
      ? 'anotá su resultado con marker.js mark-adversarial-result cuando termine' : 'atendelo como lo pide «Preparar el pull request» y volvé a prepararlo';
    return `🔒 el pase adversarial no tiene resultado (${v.motivo}${v.runId ? `, ${v.runId}` : ''}): el pedido y el empuje lo esperan; ${como}.`;
  } catch (e) {
    return `🔒 no pude leer el resultado del pase adversarial (${String(e && e.message || e).split('\n')[0]}): el pedido y el empuje lo esperan.`;
  }
}

/**
 * El pase adversarial que anotó hallazgos confirmados después del último cierre de «Preparar» (T-1327). Con el pase
 * abierto, «Preparar» sigue (T-1297), y su freno de críticos abiertos o diferidos no vio esos hallazgos. Si todos se
 * difieren, el código no cambia y la foto sigue igual: el pedido salía sin ese freno. Lo que sale espera a que se vuelva a
 * preparar, con los hallazgos escritos en `findings.json` (lo único que lee ese freno; el resultado del pase no los
 * escribe): el archivo tiene que ser de después del resultado. El texto del freno, o null. Sin la hora del cierre de
 * «Preparar», o sin poder mirar `findings.json`, no se sabe qué vio: frena.
 */
function paseConHallazgosDespuesDePreparar(m) {
  try {
    if (!require('./run-facts.js').has(m, 'adversarial-pass')) return null;
    const pases = (Array.isArray(m.adversarialPasses) ? m.adversarialPasses : []).filter((p) => p && p.tipo === '5b');
    const ultimo = pases[pases.length - 1];
    if (!ultimo || !(Number(ultimo.confirmados) > 0)) return null;
    const tiempos = m.stepTimings || {};
    const cierre = Date.parse((tiempos[PASO_PREPARAR] || tiempos['8'] || {}).completedAt);
    const anotado = Date.parse(ultimo.ts);
    const pedir = 'Escribí sus hallazgos con pipeline.js write-findings y volvé a prepararlo (marker.js complete-step prepare-commit) antes de abrir el pedido o empujar.';
    if (Number.isFinite(cierre) && Number.isFinite(anotado) && anotado <= cierre) {
      // un modo de trabajo sin «Hallazgos» no tiene findings.json ni ese freno: alcanza con haber vuelto a preparar
      if (!require('./run-facts.js').has(m, 'findings')) return null;
      // la carpeta de la corrida, como la elige «Preparar» (la del marcador, con la historia desde la carpeta del repo)
      const repo = path.resolve(m.repoPath || process.cwd());
      const story = m.storyPath ? path.resolve(repo, String(m.storyPath)) : undefined;
      const rd = require('./run-dir.js').resolveRunDir(repo, String(m.storyId), false, story, { marker: m });
      let escrito = NaN;
      try { escrito = fs.statSync(path.join(rd, 'findings.json')).mtimeMs; } catch (_) { /* sin carpeta o sin archivo: no se sabe */ }
      if (Number.isFinite(escrito) && escrito >= anotado) return null;
      return `🔒 el pase adversarial anotó ${ultimo.confirmados} hallazgo(s) confirmado(s) y ${Number.isFinite(escrito) ? 'findings.json es de antes de ese resultado' : 'no encuentro el findings.json de la corrida'}: el freno de críticos abiertos o diferidos no los vio. ${pedir}`;
    }
    const diferidos = Number(ultimo.diferidos) > 0 ? `, ${ultimo.diferidos} diferido(s)` : '';
    const cuando = Number.isFinite(cierre) ? 'después del último cierre de «Preparar el pull request»' : 'y no sé a qué hora se cerró «Preparar el pull request»';
    return `🔒 el pase adversarial anotó ${ultimo.confirmados} hallazgo(s) confirmado(s)${diferidos} ${cuando}: el freno de críticos abiertos o diferidos no los vio. ${pedir}`;
  } catch (e) {
    return `🔒 no pude ver si el pase adversarial anotó hallazgos después de «Preparar el pull request» (${String(e && e.message || e).split('\n')[0]}): el pedido y el empuje lo esperan.`;
  }
}

/**
 * El modo suspendido del perfil (scripts/lib/suspension.js, T-1295): si rige en todos los repos de la corrida, lo que
 * sale no pide «Preparar el pull request» ni su matriz de cierre; queda la CI del pedido. `{ ok, repos, suspendido }`, o
 * null si no rige (un repo fuera de la lista, o sin poder ubicar los repos): entonces se mide como siempre. Lo dice en una
 * línea y lo anota para la medición del dueño.
 */
function preparadoPorLaSuspension(m, home) {
  let repos;
  try { repos = reposDe(m); } catch (_) { return null; }
  const susp = suspensionDelCarril(repos);
  if (!susp) return null;
  process.stderr.write(`save-brake: modo suspendido hasta el ${susp.hasta}: sale sin «Preparar el pull request» ni su matriz; la CI del pedido es el portón (approvals.suspended_until del perfil del equipo)\n`);
  try {
    const S = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'who-signs.js')).modo;
    for (const r of repos) S.anotarSalteado({ freno: 'preparar', cwd: r, home, detalle: m.storyId });
  } catch (_) { /* no poder anotar no frena */ }
  return { ok: true, repos, suspendido: susp.hasta };
}

// Lo que el mismo comando cambia antes de guardar (`escritos` del lector), sin el papeleo: un archivo de la historia, del
// sprint, de la evidencia o de la memoria no es código. Null si no cambia nada.
function escribeCodigo(c) {
  const so = SO();
  for (const p of (c && c.escritos) || []) {
    let raiz;
    // si git no contesta no se sabe de qué repo es: cuenta como código
    try { raiz = so.raizDe(fs.existsSync(p) && fs.statSync(p).isDirectory() ? p : path.dirname(p)); } catch (_) { return path.basename(p); }
    // fuera de todo repo (el mensaje del commit en una carpeta temporal, el registro de una compilación) no es código
    if (!raiz) continue;
    // la raíz es la ruta real: la del archivo también, para que una carpeta que llega por un enlace se compare igual
    const rel = require('./path-resolver.js').relativeInside(raiz, rutaReal(p));
    if (rel && so.esPapeleoDeLaHuella(rel, '100644')) continue;
    return rel || path.basename(p);
  }
  return null;
}

/** La ruta real de `p` aunque todavía no exista: la de su carpeta existente más cercana, con lo que falta debajo. */
function rutaReal(p) {
  let base = path.resolve(String(p));
  const resto = [];
  for (;;) {
    try { return path.join(fs.realpathSync(base), ...resto); } catch (_) { /* subo */ }
    const arriba = path.dirname(base);
    if (arriba === base) return path.resolve(String(p));
    resto.unshift(path.basename(base));
    base = arriba;
  }
}

// Los hallazgos de la corrida (`findings.json` de su carpeta), o null si no se ubica o no se lee: la evidencia dice
// «no medido».
function findingsDe(m) {
  try {
    const story = m.storyPath ? path.resolve(m.storyPath) : undefined;
    const rd = require('./run-dir.js').resolveRunDir(path.resolve(m.repoPath || process.cwd()), String(m.storyId), false, story);
    return rd ? JSON.parse(fs.readFileSync(path.join(rd, 'findings.json'), 'utf8')) : null;
  } catch (_) { return null; }
}

// una palabra de un pedido que nombra a qué repo o desde qué rama va, en las formas de los programas de las plataformas
// (el repo, la rama de origen, la organización o el proyecto), pegada a su valor o no
const PEDIDO_CON_DESTINO = /^(-R|-H|--repo|--head|--repository|--source-branch|--org|--organization|--project|-p)(=|$)|^-[RH]./;
const COMO_SALE_EL_PEDIDO ='Antes de que salga, el arnés le pregunta a la persona en la ventana de permiso; con el sí, sale.';
/** La ventana del pedido: qué sale, de qué historia y con qué evidencia; nunca el comando. Hasta 1000 caracteres. */
function preguntaDelPedido({ forma, m, repos, noLeo = false }) {
  const nombres = (repos || []).map((r) => path.basename(r)).join(', ');
  const que = noLeo
    ? `no pude leer este comando; si abre un pull request o empuja a una rama compartida, es de la historia ${m.storyId}`
    : `«${forma}», de la historia ${m.storyId}${nombres ? ` (${nombres})` : ''}`;
  const t = `¿ABRO EL PULL REQUEST? ${que}. ${SO().evidenciaDelPedido({ marker: m, findings: findingsDe(m) })}. ${COMO_SALE_EL_PEDIDO}`;
  return t.length > 1000 ? `${t.slice(0, 999)}…` : t;
}

// El repo PRIVADO del arnés (el de mantenimiento): un repo del arnés por su remoto que no es el público que declara el
// clon. Sin poder juzgarlo no es privado: la regla es del arnés, y un repo de producto no la hereda por una duda.
function esPrivadoDelArnes(dir) {
  try {
    const raiz = SO().raizDe(dir);
    if (!raiz) return false;
    const hr = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'harness-repo.js'));
    const j = hr.juzgarRepo(raiz);
    return j.arnes === true && j.por === 'remoto' && !!j.id && !hr.esPublicoDeclarado(j.id);
  } catch (_) { return false; }
}
// Un pull request del repo privado nace en borrador y sin auto-completar: entra sólo con el «sí» del dueño, y lo
// publica la coordinadora cuando su par público ya entró (guides/coordination.md, «El orden de los pedidos»). Caso del
// 5/12 (T-504): una corrida en una pestaña que no pide permisos abrió uno publicado y con auto-completar, y la
// pregunta de la ventana se aprobó sola. Frena en cualquier pestaña, antes y después de «Preparar»; el borrador sin
// auto-completar sigue con la pregunta de siempre. `{ texto }` o null.
function frenoDelPrivado(cs) {
  const c = cs.find((x) => x.tipo === 'pr' && x.crea && (!x.borrador || x.autoCompletar) && esPrivadoDelArnes(x.dir));
  if (!c) return null;
  const opcion = c.opcionBorrador ? `\`${c.opcionBorrador}\`` : 'la opción de borrador de su programa';
  return { texto: `🔒 GUARDAR: «${c.forma}» abre un pull request del repo privado del arnés: nace en borrador y sin auto-completar. `
    + 'Entra sólo con el «sí» de una persona, y lo publica la coordinadora cuando su par público ya entró. '
    + `Abrilo con ${opcion} y sin auto-completar.${c.borradorDudoso && !c.borrador ? `\n${pistaDelBorrador(c)}` : ''}` };
}

/**
 * Null (pasa), `{ aviso }` (pasa y lo dice en pantalla), `{ pregunta }` (el texto de la ventana de permiso) o `{ texto }`
 * (no guarda). Dentro de una corrida (el marcador de la sesión): el commit no pregunta y queda en el registro del freno;
 * el empuje de la rama de trabajo pasa antes de «Preparar el pull request», y después sólo con el código de su foto; el pedido y el empuje
 * a una rama compartida frenan sin «Preparar el pull request» o con el código cambiado, y si no, preguntan con la evidencia; el
 * borrador, antes de «Preparar el pull request», pregunta sin frenar (pasarlo a listo es un pedido como los otros). Lo que no
 * se lee con certeza pregunta como siempre antes de «Preparar el pull request», y después se juzga como un pedido. Con un
 * camino corto firmado después de la corrida y en su repo (`quienManda`), y la corrida sin nada que sólo el dueño puede
 * dejar atrás (la tanda ágil, `sinNadaDelDueno`), decide el carril. Un marcador que existe
 * y no se lee deja pasar el commit con un aviso y frena lo que sale hacia el equipo. Sin corrida, decide el camino
 * rápido abierto (`decidirCarril`); sin ninguno de los dos, nada pregunta.
 * Si el perfil del equipo pide que la coordinadora firme cada commit (`approvals.local_commit: coordinator`), el commit
 * de la corrida no guarda sin su ok de guardar vigente; si el perfil no dice con certeza quién lo firma, pregunta.
 * `arnes`: otra raíz del árbol, para las pruebas. `soloCorrida`: juzga sólo por la corrida (la mitad de la corrida de
 * los dos frenos, cuando el carril la reemplazaría pero queda algo del dueño).
 */
function decidir({ command, cwd, sid, home, arnes, soloCorrida = false }) {
  const markerPath = require('./open-runs.js').markerPath(sid, home);
  let crudo = null;
  try { crudo = fs.readFileSync(markerPath, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return decidirCarril({ command, cwd, sid, home, arnes });
  }
  const { cs, dudas } = leerComando(command, cwd || process.cwd(), 0, [], home);
  if (!cs.length && !dudas.length) return null;
  const c0 = cs[0] || { forma: OPACO };
  let m = null;
  // el marcador con sus rutas en la forma nativa: en Windows puede traerlas escritas `/c/…` o `C:/…`
  try { m = crudo === null ? null : require('./path-resolver.js').nativeRecord(JSON.parse(crudo)); } catch (_) { m = null; }
  if (!m || typeof m !== 'object' || Array.isArray(m) || !m.storyId) {
    const haciaElEquipo = dudas.length || cs.some((c) => c.opaco || c.tipo === 'pr' || (c.tipo === 'push' && destinoDelEmpuje(c).compartida));
    if (haciaElEquipo) return { texto: TEXTO_MARCADOR };
    // el ok de la coordinadora vive en el marcador: sin leerlo no se sabe si lo hay
    const quien = cs.some((c) => c.tipo === 'commit') ? commitLocalDelPerfil({ home, arnes }) : null;
    if (quien && quien.valor === COMMIT_POR_LA_COORDINADORA) {
      return { texto: `${TEXTO_COMMIT_COORDINADORA} (no pude leer el marcador de la corrida, que es donde queda su ok)` };
    }
    if (quien && quien.noSe) return { pregunta: preguntaCommitNoSe(cs.find((c) => c.tipo === 'commit').forma, null, quien.noSe) };
    return { aviso: `el marcador de la corrida no se puede leer o no dice de qué historia es: «${c0.forma}» guarda sin preguntar; un pull request no sale hasta arreglarlo.` };
  }
  const privado = frenoDelPrivado(cs);
  if (privado) return privado;
  // con un camino corto firmado después de la corrida y del mismo trabajo, guardar se juzga por el carril (sus frenos:
  // tope, lista, revisores, pase, riesgo), no por los pasos que la corrida ya no va a cerrar (story-gate-io.js
  // `quienManda`, T-1785). Un registro del carril ilegible no lo reemplaza: manda la corrida
  // La tanda ágil (T-1871) es este caso, con una condición más: lo que sólo el dueño puede dejar atrás en la corrida
  // (un control en rojo, pruebas sin turno, el pase sin cerrar, la corrida detenida) o el ok de la coordinadora para
  // cada commit sigue frenando por la corrida (`sinNadaDelDueno`): el carril no lo saltea. Ahí valen los dos frenos y
  // sale el más estricto: la corrida no frena el commit, y el tope y la lista del carril no se pierden.
  const regla = soloCorrida ? null : carrilQueReemplaza({ m, cs, dudas, cwd: cwd || process.cwd(), sid, home });
  if (regla && sinNadaDelDueno({ m, cs, home, arnes })) {
    process.stderr.write(`save-brake: ${regla.motivo}: guardar se juzga por el carril\n`);
    try { require('./story-gate-io.js').appendLog(path.dirname(path.dirname(markerPath)), 'gates.log', sid, { name: 'save-brake', status: 'ok', reason: `${regla.motivo}: guardar se juzga por el carril` }); } catch (_) { /* no poder anotar no frena */ }
    return decidirCarril({ command, cwd, sid, home, arnes });
  }
  if (regla) {
    const porCorrida = decidir({ command, cwd, sid, home, arnes, soloCorrida: true });
    // si la corrida ya no guarda, el carril no se consulta: podría gastar un click que no lleva a ningún guardado
    if (gravedad(porCorrida) === 3) return porCorrida;
    return masEstricto(decidirCarril({ command, cwd, sid, home, arnes }), porCorrida);
  }
  const pasoCerrado = pasoPreparado(m);
  // lo que manda cada comando que sale: el pull request, la rama actual; el empuje, su origen
  // lo que sale en un pull request es lo que ya está en la rama remota, leída en vivo, y también tiene que ser lo
  // preparado: al marcar listo o mergear, siempre; al crear, si la rama ya está en el remoto
  const sinEmpujar = (c) => c.tipo === 'pr' && (c.listo || /(^|\s)merge$/.test(String(c.forma)));
  // Si el mismo comando empuja y abre el pedido, lo que sale es ese empuje, que se mide por su origen: el
  // remoto todavía tiene lo de antes cuando el freno mira
  const empuja = cs.some((c) => c.tipo === 'push' && c.origen);
  const salientes = cs.filter((c) => c.tipo === 'pr' || (c.tipo === 'push' && c.origen)).flatMap((c) => [
    { dir: c.dir, origen: c.tipo === 'pr' ? 'HEAD' : c.origen },
    ...(c.tipo === 'pr' && !empuja ? [{ dir: c.dir, remoto: true, ...(sinEmpujar(c) ? {} : { crear: true }) }] : []),
  ]);
  let prep = null;
  const prepDe = () => { prep = prep || preparado(m, salientes, home); return prep; };
  if (dudas.length || cs.some((c) => c.opaco)) {
    if (!pasoCerrado) return { pregunta: preguntaNoLeo(m.storyId) };
    const p = prepDe();
    return p.texto ? { texto: p.texto } : { pregunta: preguntaDelPedido({ m, repos: p.repos, noLeo: true }) };
  }
  let repos = null;
  try { repos = reposDe(m); } catch (_) { repos = null; }
  // sin poder ubicar el repo de un comando, o los de la corrida, se juzga como de la corrida; una carpeta que no es un
  // repo no guarda nada
  const deLaCorrida = (c) => {
    if (!repos) return true;
    try { const r = SO().raizDe(c.dir); return !!r && repos.includes(r); } catch (_) { return true; }
  };
  // una corrida estacionada (su marca en parked/ o `paused_until:` en la historia) no ata a la sesión: un pedido de un
  // repo que no es de la corrida no se juzga contra ella. Una marca ilegible no afloja nada
  let estacionada;
  const esEstacionada = () => {
    if (estacionada === undefined) {
      const k = require('./open-runs.js').marcaDeEstacionada(sid, m, { home });
      estacionada = !!k && k.kind !== 'ilegible';
    }
    return estacionada;
  };
  let haciaElEquipo = null;
  // el borrador antes de «Preparar el pull request»: no se puede mergear, así que abrirlo no saca nada sin preparar.
  // Pregunta en vez de frenar; pasarlo a listo es otro pedido, y ése sí pide el paso
  let borrador = null;
  let pista = false;
  const commits = [];
  // con el paso cerrado, la foto se compara con el árbol de antes del comando: un comando que cambia el código y en la
  // misma línea empuja o abre el pull request mandaría lo que nadie preparó
  if (pasoCerrado) {
    for (const c of cs) {
      if (c.tipo !== 'pr' && c.tipo !== 'push') continue;
      const escrito = escribeCodigo(c);
      if (escrito) return { texto: textoEscribe(escrito) };
    }
  }
  for (const c of cs) {
    // un pedido se juzga contra toda la corrida; con la corrida estacionada, sólo el de uno de sus repos (o el de un repo
    // que no se puede ubicar)
    if (c.tipo === 'pr') {
      if (!deLaCorrida(c) && esEstacionada()) continue;
      if (c.borrador && !pasoCerrado) borrador = borrador || c;
      else haciaElEquipo = haciaElEquipo || c;
      continue;
    }
    if (!deLaCorrida(c)) continue;
    if (c.tipo === 'commit') { commits.push(c); continue; }
    if (c.tipo !== 'push') continue;
    const d = destinoDelEmpuje(c);
    if (d.compartida) { haciaElEquipo = haciaElEquipo || c; pista = pista || d.pista; continue; }
    // la rama de trabajo: antes de «Preparar el pull request» pasa; después, sólo con el código de la foto
    if (pasoCerrado) { const p = prepDe(); if (p.texto) return { texto: p.texto }; }
  }
  // con el perfil que pide a la coordinadora, el commit sin su ok vigente no guarda, aunque el mismo comando abra un pull
  // request
  const quien = commits.length ? commitLocalDelPerfil({ home, arnes }) : null;
  if (quien && quien.valor === COMMIT_POR_LA_COORDINADORA) {
    // el ok se mide con el árbol de antes del comando: lo que el mismo comando escribe antes de commitear no lo cubre
    for (const c of commits) {
      const escrito = escribeCodigo(c);
      if (escrito) return { texto: `${TEXTO_COMMIT_COORDINADORA} (este comando cambia el código antes de commitearlo: ${escrito}; corré el cambio aparte y pedí otro ok)` };
    }
    const motivo = okDeGuardarQueNoCubre(m, commits.map((c) => c.dir).filter(Boolean));
    if (motivo) return { texto: `${TEXTO_COMMIT_COORDINADORA} (${motivo})` };
  }
  if (haciaElEquipo) {
    const p = prepDe();
    const salida = cs.some((c) => c.tipo === 'pr') && !pasoCerrado ? `\n${textoSalidaDelPedido(m.storyId, sid)}` : '';
    // la opción del borrador está, pero no se lee con certeza (puede ser el valor de otra opción): cómo escribirla
    const conDuda = !pasoCerrado ? cs.find((c) => c.tipo === 'pr' && c.borradorDudoso) : null;
    const dudoso = conDuda ? `\n${pistaDelBorrador(conDuda)}` : '';
    if (p.texto) return { texto: `${p.texto}${pista ? PISTA_DESTINO : ''}${dudoso}${salida}` };
    return { pregunta: preguntaDelPedido({ forma: haciaElEquipo.forma, m, repos: p.repos }) };
  }
  if (borrador) {
    // la pregunta de un pedido, con el repo donde se abre; sin ubicarlo, los de la corrida
    let raiz = null;
    try { raiz = SO().raizDe(borrador.dir); } catch (_) { raiz = null; }
    return { pregunta: preguntaDelPedido({ forma: borrador.forma, m, repos: raiz ? [raiz] : (repos || []) }) };
  }
  if (quien) {
    // un perfil que no se lee no dice si la organización quiere la segunda mirada: ni pasa callado ni frena
    if (quien.noSe) return { pregunta: preguntaCommitNoSe(commits[0].forma, m.storyId, quien.noSe) };
    const dir = path.dirname(path.dirname(markerPath));
    const reason = quien.valor === COMMIT_POR_LA_COORDINADORA ? `commit local con el ok de guardar de la coordinadora (historia ${m.storyId})` : `commit local, sin pregunta (historia ${m.storyId})`;
    require('./story-gate-io.js').appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'ok', reason });
  }
  return null;
}

/** Cuánto frena una decisión del freno: no guarda (3), pregunta (2), avisa (1), pasa (0). */
function gravedad(r) {
  if (!r) return 0;
  if (r.texto) return 3;
  if (r.pregunta) return 2;
  return r.aviso ? 1 : 0;
}

/**
 * La más estricta de dos decisiones del freno. Con la misma gravedad y mensajes distintos van los dos, la de la corrida
 * primero: una pregunta o un aviso del carril no se tapa con el de la corrida, tampoco el aviso que acompaña a una
 * pregunta o a un freno.
 */
function masEstricto(porCarril, porCorrida) {
  const g = gravedad(porCarril);
  if (g !== gravedad(porCorrida)) return g > gravedad(porCorrida) ? porCarril : porCorrida;
  if (g === 0) return porCorrida || porCarril;
  const junta = { ...porCarril, ...porCorrida };
  for (const k of ['texto', 'pregunta', 'aviso']) {
    const a = porCorrida[k];
    const b = porCarril[k];
    if (typeof a === 'string' && typeof b === 'string' && a !== b) junta[k] = `${a}\n\n${b}`;
  }
  return junta;
}

/**
 * ¿La corrida no tiene nada que sólo el dueño puede dejar atrás (T-1871)? Ni un control en rojo, ni pruebas sin turno,
 * ni el pase adversarial sin cerrar, ni la corrida detenida (lib/run-close.js `estado`); y si el comando commitea, el
 * perfil no pide el ok de la coordinadora para cada commit (eso vive en el marcador de la corrida, y el carril no lo
 * mira). Lo que no se lee con certeza cuenta como no. Los pasos sin correr no cuentan a propósito: son lo que deja
 * abierta a la corrida vieja, el caso mismo del camino corto que la reemplaza.
 */
function sinNadaDelDueno({ m, cs, home, arnes }) {
  let e;
  try { e = require('./run-close.js').estado(m); } catch (_) { return false; }
  if (!e || (e.rojos || []).length || (e.sinTurno || []).length || e.paseSinCerrar || e.detenida) return false;
  if (cs.some((c) => c.tipo === 'commit')) {
    const quien = commitLocalDelPerfil({ home, arnes });
    if (quien && (quien.noSe || quien.valor === COMMIT_POR_LA_COORDINADORA)) return false;
  }
  return true;
}

/**
 * El motivo de la regla común (story-gate-io.js `quienManda`, T-1785) si el camino corto de la sesión reemplaza a su
 * corrida para este comando, o null. Sólo con el comando leído entero, cada guardado en la copia de un mismo carril
 * firmado (la elección de carril por copia) y en un repo de ese carril: lo que guarda en otro repo de la corrida (el de la
 * historia, un hermano), o lo que no se lee, lo sigue juzgando la corrida.
 */
function carrilQueReemplaza({ m, cs, dudas, cwd, sid, home }) {
  if (dudas.length || !cs.length) return null;
  const io = require('./story-gate-io.js');
  const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
  let elegido = null;
  for (const c of cs) {
    if (c.opaco) return null;
    let el;
    let raiz;
    try { el = io.carrilDeLaSesion(dir, sid, { cwd: c.dir || cwd }); raiz = SO().raizDe(c.dir || cwd); } catch (_) { return null; }
    if (!el || !el.numero || el.problema || !raiz) return null;
    if (elegido && elegido.numero !== el.numero) return null;
    const a = elegido ? elegido.a : io.adhocFirmado(dir, el.numero, el.carril);
    if (!a || !io.esRepoDelCarril(a, raiz)) return null;
    elegido = { numero: el.numero, a };
  }
  const regla = io.quienManda(m, elegido.a);
  return regla.manda === 'carril' ? regla : null;
}

/**
 * Los carriles de camino rápido de la sesión: `{ carriles: [{ numero, carril, firmado }], ilegible }`. Cada uno vigente
 * (declarado con `marker.js adhoc set` y sin vencer), con `firmado` si tiene su firma: lo mismo que pide el portón para
 * dejar editar código. `ilegible`: el error del primer archivo de carril (o carpeta de carriles) que existe y no se lee
 * como JSON, que no es «no hay carril». Con un solo carril, el de siempre (@story-10.34 B4).
 */
function carrilesAbiertos(sid, home) {
  const io = require('./story-gate-io.js');
  const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
  // la sesión que guarda: si es la retomada de la que lo llevaba, toma antes sus carriles (@story-10.34)
  io.readAdhoc(dir, sid, { tomar: true });
  const { carriles, ilegibles } = io.carrilesQueLleva(dir, sid);
  // sin archivo no hay carril; uno que existe y no se lee como carril (no es JSON, o es JSON pero no un objeto), o una
  // carpeta de carriles que no se lista, es otra cosa, y se dice
  const ilegible = ilegibles.length ? new Error(`no se lee como carril: ${ilegibles[0]}`) : null;
  return { carriles: carriles.map((c) => ({ numero: c.numero, carril: c.carril, firmado: !!io.adhocFirmado(dir, c.numero, c.carril) })), ilegible };
}

/**
 * Sin corrida, con un camino rápido abierto: sus cuatro frenos (tope, pantalla, datos, riesgo) miran todo lo que guarda.
 * El pedido, el empuje a una rama compartida y lo que no se lee con certeza preguntan; el commit y el empuje de la rama
 * de trabajo no (con lo que la pregunta mostraba como `{ aviso }`). No hay «Preparar el pull request» ni foto: el riesgo del carril ya mide
 * lo que se guarda. Su repo es el de los archivos que el carril anotó; si todavía no anotó ninguno, cualquier repo. Sin
 * carril, nada pregunta, como siempre fuera de una corrida.
 */
// una decisión del carril recuerda lo que vence desde cada sello (adhoc-base.js `conMemoria`, T-1115)
function decidirCarril(args) {
  return require('./adhoc-base.js').conMemoria(() => decidirCarrilUnaVez(args));
}
// la decisión más estricta de varias: frena > pregunta > aviso > nada; entre iguales, la primera
function decisionMasEstricta(decisiones) {
  const peso = (r) => (!r ? 0 : r.texto ? 3 : r.pregunta ? 2 : r.aviso ? 1 : 0);
  return decisiones.reduce((gana, r) => (peso(r) > peso(gana) ? r : gana), null);
}

/**
 * El carril se elige una vez (@story-10.34 B4). Con uno, es ése, como siempre. Con dos, se lee el comando primero y se
 * elige por la carpeta de cada guardado: todos en un carril → ése; en dos → frena y pide guardar cada uno por separado;
 * en ninguno → decide cada carril y gana el más estricto (así el freno de la lista en otro repo de cada uno sigue
 * frenando, T-1234). Lo que el freno escribe después va al carril elegido, por su número.
 */
function decidirCarrilUnaVez(args) {
  const { command, cwd, sid, home } = args;
  let abiertos;
  try { abiertos = carrilesAbiertos(sid, home); } catch (e) { abiertos = { carriles: [], ilegible: e }; }
  const { carriles, ilegible } = abiertos;
  const conIlegible = (r) => (ilegible ? decisionMasEstricta([r, decidirCarrilIlegible(args, ilegible)]) : r);
  const conCarril = (c) => decidirConCarril({ ...args, a: c && c.firmado ? c.carril : null, numero: c ? c.numero : sid });
  if (carriles.length <= 1) {
    if (!carriles.length && ilegible) return decidirCarrilIlegible(args, ilegible);
    return conIlegible(conCarril(carriles[0]));
  }
  const io = require('./story-gate-io.js');
  const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
  const donde = cwd || process.cwd();
  const { cs, dudas } = leerComando(command, donde, 0, [], home);
  if (!cs.length && !dudas.length) return conIlegible(null);
  const tocados = [];
  // un guardado de ningún carril (o uno que no se lee) pegado a otro de un carril: lo decide cada carril, no sólo el tocado
  let deNinguno = dudas.length > 0;
  for (const c of cs) {
    const el = io.carrilDeLaSesion(dir, sid, { cwd: c.dir || donde });
    if (!el || !el.numero) { deNinguno = true; continue; }
    if (!tocados.includes(el.numero)) tocados.push(el.numero);
  }
  if (tocados.length > 1) {
    io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `un comando que guarda en ${tocados.length} caminos cortos de la sesión: ${tocados.join(', ')}` });
    const copias = tocados.map((n) => {
      const c = carriles.find((x) => x.numero === n);
      const p = c && io.copiaPrincipal(c.carril);
      return (p && p.real) || (c && c.carril.cwd) || n;
    });
    return { texto: `🔒 GUARDAR: este comando guarda en ${tocados.length} caminos cortos de esta sesión (${copias.join(' y ')}). Guardá cada uno por separado, con un comando desde su copia: cada uno pasa sus propios frenos.` };
  }
  if (tocados.length === 1 && !deNinguno) return conIlegible(conCarril(carriles.find((x) => x.numero === tocados[0])));
  // en ninguno, o en uno y además en un repo de ninguno: decide cada carril y gana el más estricto. Los que no tienen
  // firma deciden como sin carril, una sola vez. El guardado ajeno de cada uno decide sin efectos: si gana un freno, sólo
  // ése anota su pedido y ningún click se gasta; si nadie frena, cada carril que pasa con su click lo gasta ahora
  const sinFirma = carriles.find((c) => !c.firmado);
  const diferido = (c) => decidirConCarril({ ...args, a: c && c.firmado ? c.carril : null, numero: c ? c.numero : sid, diferirAjeno: true });
  const decisiones = [...carriles.filter((c) => c.firmado).map(diferido), ...(sinFirma ? [diferido(sinFirma)] : [])];
  const sinAplicar = (r) => {
    if (!r || !r.aplicarAjeno) return r;
    const resto = { ...r };
    delete resto.aplicarAjeno;
    return resto;
  };
  const gana = decisionMasEstricta(decisiones);
  if (gana && gana.texto) return conIlegible(gana.aplicarAjeno ? { ...sinAplicar(gana), ...(gana.aplicarAjeno() || {}) } : gana);
  for (const r of decisiones) {
    if (!r || !r.aplicarAjeno) continue;
    // el click se gastó entre la mirada y el reclamo: frena con el pedido de ese carril
    const real = r.aplicarAjeno();
    if (real && real.texto) return conIlegible({ ...sinAplicar(r), ...real });
  }
  return conIlegible(sinAplicar(gana));
}

/**
 * Un registro del carril que no se puede leer no es «no hay carril»: lo que sale hacia el equipo pregunta, el commit y el
 * empuje de la rama de trabajo pasan con un aviso, y todo se anota.
 */
function decidirCarrilIlegible({ command, cwd, sid, home }, ilegible) {
  const { cs, dudas } = leerComando(command, cwd || process.cwd(), 0, [], home);
  if (!cs.length && !dudas.length) return null;
  try {
    const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
    require('./story-gate-io.js').appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'unknown', reason: `registro del camino rápido ilegible: ${ilegible.message}` });
  } catch (_) { /* el aviso de abajo igual sale */ }
  const haciaElEquipo = dudas.length || cs.some((c) => c.opaco || c.tipo === 'pr' || (c.tipo === 'push' && destinoDelEmpuje(c).compartida));
  if (!haciaElEquipo) return { aviso: `no pude leer el registro del camino rápido de esta sesión (${ilegible.message}): «${cs[0].forma}» guarda sin preguntar.` };
  return { pregunta: `¿GUARDO? no pude leer el registro del camino rápido de esta sesión (${ilegible.message}): no sé si le faltan los revisores. ${COMO_SE_AUTORIZA}` };
}

/**
 * La decisión con un carril ya elegido: `a` (null sin carril firmado) y `numero`, el de su archivo, al que va todo lo que
 * el freno escribe en el carril. Los registros siguen siendo de la sesión (`sid`). `diferirAjeno`: el guardado ajeno
 * decide sin efectos y los deja en `aplicarAjeno` de la decisión (guardadoAjeno).
 */
function decidirConCarril({ command, cwd, sid, home, arnes, a, numero = sid, diferirAjeno = false }) {
  if (!a) {
    // sin carril vigente, lo de riesgo alto no sale (T-1102); lo demás, como siempre afuera
    const riesgo = frenoDelRiesgoSinCarril({ command, cwd, home, sid });
    if (riesgo && riesgo.texto) return riesgo;
    const fuera = decidirFuera({ command, cwd, home, comoAntesEnUnProducto: true });
    return riesgo && riesgo.aviso ? { ...(fuera || {}), aviso: riesgo.aviso } : fuera;
  }
  const donde = cwd || process.cwd();
  const { cs, dudas, segura } = leerComando(command, donde, 0, [], home);
  if (!cs.length && !dudas.length) return null;
  const privado = frenoDelPrivado(cs);
  if (privado) return privado;
  // un comando que sólo empuja mezclas con main a una rama ya empujada no es trabajo del carril (T-1303): sale como sin él
  if (!dudas.length && cs.every((c) => c.tipo === 'push' && !c.opaco) && esSoloEmpujar(command, cs, home, donde) && cs.every(empujaSoloMezclaConMain)) {
    for (const c of cs) anotarMezclaConMain(sid, home, c);
    return null;
  }
  const base = require('./adhoc-base.js');
  const raiz = (p) => SO().raizDe(p);
  // los repos se eligen en un solo lugar: el tope, la pantalla y los datos leen `delCarril`; el riesgo, también `delComando`
  const { delCarril, delComando, anotados: repos, fallas: sinUbicar } = base.reposQueSeMiden({ adhoc: a, cs, dudas, cwd: donde, segura, raiz });
  if (sinUbicar.length) {
    const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
    require('./story-gate-io.js').appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `carril sin medir: ${sinUbicar[0]}` });
    return { texto: `🔒 GUARDAR: no pude medir este camino corto (${sinUbicar[0]}). Sin medir no guarda: arreglá eso y repetí el comando.` };
  }
  const conRaiz = cs.filter((c) => { try { return !!raiz(c.dir); } catch (_) { return false; } }).length;
  // el trabajo de otro repo no es de este carril: no le pide su tope, su maqueta ni sus datos. El pull request también,
  // pero sólo si no nombra a dónde va: un pedido lleva la rama que dice `--head`/`--source-branch`, en el repo que dice
  // `-R`/`--repo`/`--repository`, no los archivos de la carpeta donde corre. Si nombra alguno, es del carril (ante la duda)
  // `GH_REPO` en el comando cambia el repo sin que lo diga el pedido; sin palabras leídas, tampoco se sabe
  const nombraDestino = (c) => c.tipo === 'pr' && (!Array.isArray(c.palabras) || /(^|[^A-Za-z0-9_])GH_(REPO|HOST)=/.test(command)
    || c.palabras.some((w) => PEDIDO_CON_DESTINO.test(w)));
  // otro repo cuyo commit movería la rama de un repo del carril (las referencias enlazadas, un árbol de trabajo forzado
  // sobre la misma rama) es el carril (T-985). Lo que no se puede comparar, también
  const esDelCarril = !repos.length || dudas.length || conRaiz < cs.length || cs.some((c) => c.opaco || nombraDestino(c)) || delComando.some((r) => repos.includes(r))
    || delComando.some((r) => repos.some((l) => mismaRamaQueElCarril(r, l)));
  // con lista, un repo del comando que no es de la lista ni mueve la rama del carril es ajeno (la otra copia del mismo
  // trabajo, @story-10.34): no entra a la medida ni al riesgo del carril, y su riesgo alto se decide como sin carril. Un
  // comando que no se lee entero mide todos sus repos, como siempre
  const lista = base.reposDeLaLista(a);
  const ajenos = lista && lista.repos.length ? delComando.filter((r) => !repos.some((l) => l === r || base.mismoRepo(l, r)) && !repos.some((l) => mismaRamaQueElCarril(r, l))) : [];
  const leido = !dudas.length && !cs.some((c) => c.opaco);
  const medidos = leido ? delComando.filter((r) => !ajenos.includes(r)) : delComando;
  // lo que git todavía no sigue puede subir en un solo comando que empuja después de hacer otra cosa, y este freno corre antes:
  // no hay un guardado siguiente que lo cuente. Sin empujar, el siguiente sí lo cuenta. No se busca el `git add` en el texto:
  // tiene sinónimos y atajos, y la palabra puede estar en un mensaje
  const subeLoSinSeguir = dudas.length > 0 || cs.some((c) => c.opaco) || (cs.some((c) => c.tipo === 'push' || c.tipo === 'pr') && !esSoloEmpujar(command, cs, home, donde));
  // una medida por vuelta, y los cuatro frenos la leen, en este orden: el tope, la pantalla (antes que el riesgo: la maqueta y
  // la captura pueden ser archivos del repo, y los revisores tienen que medir lo que se guarda con ellas), los datos y el riesgo
  const vuelta = (carril, registrar, alDia, medida) => {
    const m = medida || base.medirLoPropio(carril, { repos: [...new Set([...delCarril, ...medidos])] });
    const tope = esDelCarril ? frenoDelTope(carril, sid, home, delCarril, subeLoSinSeguir, registrar, m) : null;
    if (registrar && tope) return { freno: tope };
    const lista = esDelCarril ? frenoDeLaLista(carril, sid, home, { registrar, medida: m, sinSeguir: subeLoSinSeguir }) : null;
    if (registrar && lista) return { freno: lista };
    // las pruebas y la rama: las reglas del carril con lista (uno viejo, sin ella, sigue como antes)
    const rama = esDelCarril ? frenoDeLaRama(carril, sid, home, cs, { registrar }) : null;
    if (registrar && rama) return { freno: rama };
    const pruebas = esDelCarril ? frenoDeLasPruebas(carril, sid, home, { registrar, medida: m, arnes }) : null;
    if (registrar && pruebas) return { freno: pruebas };
    // el arreglo de un rojo de CI: el control que falló, otra vez, en local
    const ciRojo = esDelCarril && carril.ciRojo ? require('./ci-red-lane.js').frenoAlGuardar(carril) : null;
    if (registrar && ciRojo) return { freno: ciRojo };
    const pantalla = esDelCarril ? frenoDePantalla(carril, sid, home, delCarril, { registrar, medida: m }) : null;
    if (registrar && pantalla && pantalla.texto) return { freno: pantalla };
    const datos = esDelCarril ? frenoDeDatos(carril, sid, home, delCarril, { sinSeguir: subeLoSinSeguir, registrar, medida: m, numero }) : null;
    if (registrar && datos && datos.texto) return { freno: { texto: datos.texto } };
    const riesgo = frenoDelRiesgo(carril, sid, home, medidos, { registrar, medida: m, alDia, numero, sinSeguir: subeLoSinSeguir });
    if (registrar && riesgo) return { freno: riesgo };
    // lo que trae el modo de trabajo del carril, después de lo de riesgo alto, que no cambia con ningún modo
    const modo = esDelCarril && carril.workMode != null ? frenoDelModo(carril, sid, home, { registrar, medida: m }) : null;
    if (registrar && modo && modo.texto) return { freno: modo };
    return { m, frenaria: !!(tope || lista || rama || pruebas || ciRojo || (pantalla && pantalla.texto) || (datos && datos.texto) || riesgo || (modo && modo.texto)), pantalla, datos, modo };
  };
  let v = vuelta(a, false, []);
  if (v.frenaria) {
    // antes de frenar, con `main` traído otra vez, una sola vez para los cuatro: lo que frena pudo venir de otro pedido, por
    // una rama que ya lo tenía. Se registra sólo lo que frena después
    const b = basesAlDia(a, sid, home);
    a = b.adhoc;
    v = vuelta(a, true, b.alDia);
  } else v = vuelta(a, true, [], v.m);
  // lo de riesgo alto de un repo ajeno no sale sin su carril, como sin camino corto (T-1102), aunque el comando también
  // guarde en el carril. Frena antes del click del guardado ajeno: ese click es para lo que sólo espera los revisores del
  // carril. Su aviso del commit no corta: se suma a lo que se decida después
  const riesgoAjeno = ajenos.length ? frenoDelRiesgoSinCarril({ command, cwd: donde, home, sid, repos: ajenos }) : null;
  if (riesgoAjeno && riesgoAjeno.texto) return riesgoAjeno;
  const conAvisoAjeno = (r) => (riesgoAjeno && riesgoAjeno.aviso ? { ...(r || {}), aviso: [r && r.aviso, riesgoAjeno.aviso].filter(Boolean).join(' ') } : r);
  // un guardado ajeno al carril que sólo frena porque el carril espera sus revisores: con lo que guarda a la vista, se
  // ofrece el click de la persona (una vez, para eso que se vio); lo que no se puede ver entero frena como siempre
  if (v.freno && !esDelCarril && v.freno.faltanRevisores) return conAvisoAjeno(guardadoAjeno({ freno: v.freno, a, sid, numero, home, command, cwd: donde, cs, dudas, raiz, diferir: diferirAjeno }));
  if (v.freno) return v.freno;
  // lo ajeno que el carril deja pasar se decide como fuera del carril: el empuje pregunta (T-985). El commit pasa como
  // pasaba con el carril abierto, sin la regla en sombra de los commits fuera de una ejecución. El pedido pregunta como
  // siempre con el carril abierto (abajo)
  // un commit en un repo que el carril no mide, con archivos fuera de la lista (escritos por un guion: el portón de edición
  // no los vio), tampoco pasa (T-1234)
  // lo que git no sigue no cuenta sólo si, en ese repo, el comando no hace más que commits (un `commit` no sube lo sin
  // seguir); cualquier otra cosa lo puede subir (un `add` en cualquiera de sus formas, `stage`, un alias, un guion), y
  // un comando que no se lee entero, también
  const gitsDelComando = leido ? gitsDelShell(command, donde, home) : null;
  const subeSinSeguir = (r) => {
    if (!gitsDelComando) return true;
    if (gitsDelComando.some((g) => g.otro)) return true;
    return gitsDelRepo(gitsDelComando, r).some((g) => g.sub !== 'commit');
  };
  const enOtro = repos.length ? frenoDeLaListaEnOtroRepo(a, sid, home, cs.filter((c) => c.tipo === 'commit'), repos, raiz, subeSinSeguir) : null;
  if (enOtro) return enOtro;
  if (!esDelCarril && !cs.some((c) => c.tipo === 'pr')) { const f = decidirFuera({ command, cwd: donde, home }); return conAvisoAjeno(f && f.pregunta ? { pregunta: f.pregunta } : null); }
  const { pantalla, datos, modo } = v;
  const de = `del camino rápido «${String(a.reason).slice(0, 160)}»`;
  const como = [pantalla && pantalla.mostrar, datos && datos.mostrar, modo && modo.mostrar, COMO_SE_AUTORIZA].filter(Boolean).join(' ');
  if (dudas.length || cs.some((c) => c.opaco)) return conAvisoAjeno({ pregunta: `¿GUARDO? no pude leer este comando; si guarda, es ${de}. ${como}` });
  // el pedido y el empuje a una rama compartida preguntan; el commit y el empuje de la rama de trabajo no, y lo que la
  // pregunta mostraba (la maqueta, el aviso de los datos) sale en pantalla
  let guarda = false;
  const commitean = new Set();
  for (const c of cs) {
    if (c.tipo === 'pr') return conAvisoAjeno({ pregunta: `¿GUARDO? «${c.forma}», ${de}. ${como}` });
    let r = null;
    try { r = raiz(c.dir); } catch (_) { return conAvisoAjeno({ pregunta: `¿GUARDO? «${c.forma}», ${de}. ${como}` }); }
    if (!repos.length || (r && repos.includes(r))) {
      if (c.tipo === 'push' && destinoDelEmpuje(c).compartida) return conAvisoAjeno({ pregunta: `¿GUARDO? «${c.forma}»${r ? ` sobre ${r}` : ''}, ${de}. ${como}` });
      guarda = true;
      if (c.tipo === 'commit' && r) commitean.add(r);
    }
  }
  // el commit que pasa los frenos del carril deja su constancia: el próximo arreglo de la rama se mide desde ahí. Que no se
  // pueda anotar no frena el guardado: sale en pantalla y queda en el registro
  const sinAnotar = [];
  if (esDelCarril) {
    const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
    for (const r of commitean) {
      const g = base.anotarGuardadoDelCarril({ adhoc: a, medida: v.m, repo: r, dir, sinSeguir: subeLoSinSeguir });
      if (!g.aviso) continue;
      sinAnotar.push(g.aviso);
      require('./story-gate-io.js').appendLog(dir, 'gates.log', sid, { name: 'carril-guardado', status: 'warn', reason: g.aviso });
    }
  }
  if (esDelCarril) sombraAlGuardar(a, commitean);
  const mostrar = [...(guarda ? [pantalla && pantalla.mostrar, datos && datos.mostrar, modo && modo.mostrar].filter(Boolean) : []), ...sinAnotar];
  return conAvisoAjeno(mostrar.length ? { aviso: mostrar.join(' ') } : null);
}

/**
 * La sombra del riesgo por contenido (risk-by-content.js) también al guardar: por cada repo del carril que commitea, el
 * juicio del modelo sobre lo ya editado de los archivos de la lista (origen `guardado`). Al abrir el carril lo preparado
 * suele estar vacío, y la sombra juntaba pocos datos del camino corto. Se lanza aparte y vuelve en el acto: no cambia lo
 * que se decide acá. Un carril sin lista juzga todo lo editado del repo. Nunca tira.
 */
function sombraAlGuardar(a, repos) {
  try {
    if (!repos.size) return;
    const rbc = require('./risk-by-content.js');
    const lista = Array.isArray(a.allowedFiles) ? a.allowedFiles.filter((f) => typeof f === 'string' && path.isAbsolute(f)) : [];
    for (const repo of repos) rbc.pedirJuicio({ repo, origen: 'guardado', rutas: lista });
  } catch (_) { /* sin sombra, el guardado no cambia */ }
}

/**
 * ¿Un commit en `otro` movería la rama actual de `carril`? Compara dónde vive de verdad la referencia de la rama de cada
 * uno (la ruta real de su carpeta y su nombre): una carpeta con su propio .git y las referencias enlazadas a las del
 * carril, o un árbol de trabajo forzado sobre la misma rama, es el carril (T-985). La rama de ahora se lee resuelta
 * (`symbolic-ref` sigue las referencias simbólicas): otra rama que apunta a la del carril también lo es. Uno en otra
 * rama, o sin rama, no. Si git no contesta, se toma por el carril (cerrar en falla).
 */
function mismaRamaQueElCarril(otro, carril) {
  const dondeVive = (repo) => {
    const { spawnGit } = require('./path-resolver.js');
    const h = spawnGit(String(repo), ['symbolic-ref', '-q', 'HEAD'], { timeout: 10000 });
    if (h.status === 1) return null;
    if (h.status !== 0 || !h.stdout.trim()) throw new Error(`git symbolic-ref no contestó en ${repo}`);
    const r = spawnGit(String(repo), ['rev-parse', '--path-format=absolute', '--git-path', h.stdout.trim()], { timeout: 10000 });
    if (r.status !== 0 || !r.stdout.trim()) throw new Error(`git rev-parse no contestó en ${repo}`);
    return lugarEnElDisco(r.stdout.trim());
  };
  try {
    const a = dondeVive(otro);
    const b = dondeVive(carril);
    return a !== null && b !== null && mismoLugarEnElDisco(a, b);
  } catch (_) { return true; }
}

/**
 * Dónde vive una ruta en el disco: el antepasado más cercano que existe (su ruta real y su identidad, dispositivo e
 * inodo) y lo que falta debajo. Una rama con barra empaquetada no tiene su carpeta suelta. `{ base, ino, resto }`.
 */
function lugarEnElDisco(ruta) {
  let base = ruta;
  const resto = [];
  for (;;) {
    try {
      const real = fs.realpathSync(base);
      const st = fs.statSync(real);
      return { base: real, ino: `${st.dev}:${st.ino}`, resto: resto.reverse() };
    } catch (_) { /* sube */ }
    const arriba = path.dirname(base);
    if (arriba === base) return { base, ino: null, resto: resto.reverse() };
    resto.push(path.basename(base));
    base = arriba;
  }
}

/**
 * ¿El disco no distingue mayúsculas en la carpeta `dir`? Su nombre con otras mayúsculas lleva a la misma carpeta. Una
 * carpeta sin letras (`2024/`) lo pregunta a la de más arriba que las tenga; sin ninguna, decide la plataforma.
 */
function discoSinMayusculas(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    const nombre = path.basename(d);
    const otro = nombre === nombre.toUpperCase() ? nombre.toLowerCase() : nombre.toUpperCase();
    if (otro !== nombre) {
      try {
        const a = fs.statSync(d);
        const b = fs.statSync(path.join(path.dirname(d), otro));
        return a.dev === b.dev && a.ino === b.ino;
      } catch (_) { return false; }
    }
    if (path.dirname(d) === d) return ['darwin', 'win32'].includes(process.platform);
  }
}

/**
 * ¿Dos lugares de `lugarEnElDisco` son el mismo archivo? Si los dos existen, el mismo dispositivo e inodo: así se ven igual
 * que el disco otras mayúsculas, la ſ larga o una letra compuesta de otra forma (T-1006). Si falta algo, se suben los dos
 * al mismo nivel: la misma carpeta, y lo que falta igual; sin mayúsculas sólo donde el disco no las distingue (en uno que
 * sí, `WT/X` y `wt/x` son dos ramas), y sin la forma de las letras compuestas en Mac.
 */
function mismoLugarEnElDisco(a, b, { insensible = discoSinMayusculas } = {}) {
  if (!a.resto.length && !b.resto.length) return a.ino !== null ? a.ino === b.ino : a.base === b.base;
  const subir = (x, n) => {
    let { base } = x;
    const resto = [...x.resto];
    for (let k = 0; k < n; k++) { resto.unshift(path.basename(base)); base = path.dirname(base); }
    let ino = x.ino;
    if (n) { try { const st = fs.statSync(base); ino = `${st.dev}:${st.ino}`; } catch (_) { ino = null; } }
    return { base, ino, resto };
  };
  const largo = Math.max(a.resto.length, b.resto.length);
  const x = subir(a, largo - a.resto.length);
  const y = subir(b, largo - b.resto.length);
  const mismaCarpeta = x.ino !== null ? x.ino === y.ino : x.base === y.base;
  if (!mismaCarpeta) return false;
  const sin = insensible(x.base);
  const forma = (t) => {
    const n = sin || process.platform === 'darwin' ? t.normalize('NFC') : t;
    return sin ? n.toUpperCase().toLowerCase() : n;
  };
  return x.resto.every((t, k) => forma(t) === forma(y.resto[k]));
}

/**
 * Fuera de una ejecución y de un camino rápido, sólo el empuje pregunta: lo que sale de la máquina no sale sin el sí de la
 * persona, y es lo más caro de deshacer (docs/censo-reglas-sin-control.md). El commit local, el pedido
 * y lo que no se lee con certeza pasan como siempre afuera; un empuje de prueba (`--dry-run`, `-n`) no manda nada y
 * también pasa. Dentro de una ejecución o de un camino rápido decide `decidir` o `decidirCarril`: la rama de trabajo la
 * empuja el agente solo. El texto nombra el repo y la rama, nunca el comando.
 */
function decidirFuera({ command, cwd, home, comoAntesEnUnProducto = false }) {
  if (!/push|commit/i.test(String(command || ''))) return null;
  const { cs } = leerComando(command, cwd || process.cwd(), 0, [], home);
  // `git commit` fuera de una ejecución: la regla `commit-fuera`. Si pregunta o queda en sombra lo decide el freno del
  // commit (on-pre-commit.js) con el modo sombra del perfil del equipo (scripts/lib/shadow-mode.js)
  const commit = cs.find((c) => c.tipo === 'commit');
  const sombra = commit ? { sombra: { regla: 'commit-fuera', forma: commit.forma } } : {};
  const empujes = cs.filter((c) => c.tipo === 'push' && !c.simulado);
  // un git que puede empujar y no se lee (`git -C "$X" push`, un subcomando en una variable, `find -exec git push`): no
  // se sabe a dónde va, y lo que no se lee se pregunta (T-1906). Un programa que sólo nombra `git push` en un texto no
  // cuenta. Cada comando arranca en un shell nuevo: una variable que vale `push` se escribe en el mismo comando, y sin
  // la palabra en el texto (`g(){ git "$@"; }; g commit`) no hay empuje
  // sin camino corto y en un producto, como antes del 14/12 (orden del dueño, 23/12): esta pregunta es de los repos del
  // arnés. El repo, el de la carpeta donde corre lo que no se lee, o el de la sesión si no se sabe
  const opacos = cs.filter((c) => c.opaco && c.puedeEmpujar);
  const enUnProducto = comoAntesEnUnProducto && opacos.length > 0
    && opacos.every((c) => { const r = RAIZ(c.dir || cwd || process.cwd()); return !!r && !esDelArnesParaElFreno(r); });
  if (!empujes.length && /push/i.test(String(command)) && opacos.length && !enUnProducto) {
    return { pregunta: '¿EMPUJO? este comando puede empujar y no sé leer a dónde (una carpeta o un subcomando escritos con una variable, o un programa que corre git por su cuenta), fuera de una ejecución: lo que sale de la máquina sale con el sí de la persona. Con el sí, empuja.', ...sombra };
  }
  if (!empujes.length) return commit ? sombra : null;
  const donde = [...new Set(empujes.map((c) => {
    let r = null;
    try { r = c.dir ? SO().raizDe(c.dir) : null; } catch (_) { r = null; }
    const repo = r ? path.basename(r) : 'un repo';
    let rama = null;
    try { rama = destinoDelEmpuje(c).rama; } catch (_) { rama = null; }
    return rama && !c.borrado ? `${repo}, rama ${rama}` : repo;
  }))];
  return { pregunta: `¿EMPUJO? «git push» (${donde.join('; ')}), fuera de una ejecución: lo que sale de la máquina sale con el sí de la persona. Con el sí, empuja.`, ...sombra };
}

/**
 * Sin un camino corto vigente (ninguno, o vencido), lo que lleva una ruta de riesgo alto no sale de la máquina (T-1102,
 * opción D del dueño): el empuje y el pedido frenan en cualquier modo de la pestaña, porque en una que no pide permisos
 * la ventana se aprobaría sola y la pestaña contaría como el sí de una persona. El commit guarda, con un aviso: el
 * trabajo queda a salvo en la máquina. Del empuje se miden los commits que su remoto no tiene (T-1466), en el repo donde
 * corre (después de `cd`, `pushd` y `git -C`), más lo que el mismo comando guarda antes en ese repo. Del pedido, todo lo
 * que la rama le trae a la rama principal del remoto (`base...origen`): lo ya empujado cuenta igual, es lo que el pedido
 * le lleva a main. Sin esa rama, los commits que ningún remoto tiene. Lo que no se puede medir no sale. Devuelve `{ texto }`, `{ aviso }` o null. No ve lo mismo que
 * no ve el freno de guardar (arriba): un comando que no se lee, o un pedido de otra rama, se mide por la rama actual.
 * Con `repos`, la sesión tiene un camino corto abierto y esos repos del comando no son suyos: se mide sólo lo que guarda
 * en ellos, y el texto lo dice así (@story-10.34).
 */
function frenoDelRiesgoSinCarril({ command, cwd, home, sid, repos = null }) {
  if (!/push|commit|pr|repos/i.test(String(command || ''))) return null;
  const donde = cwd || process.cwd();
  const { cs, dudas } = leerComando(command, donde, 0, [], home);
  const gits = gitsDelShell(command, donde, home);
  // sin camino corto, este freno es de los repos del arnés (orden del dueño, 23/12): en un producto, el empuje y el pedido
  // son los de antes del 14/12 (la ventana de siempre, y salen donde no se piden permisos), sin el aviso del commit. Con un
  // carril abierto (`repos`) no cambia nada. Lo que no se sabe de qué repo es, o un comando que también toca el arnés, frena
  if (!repos && soloProductos(cs, gits, dudas, donde)) return null;
  const guardaAntes = loQueGuardaAntes(gits);
  // el atajo de la mezcla con main sólo vale para un comando que no hace otra cosa que empujar (un `am`, un `revert` o un
  // `pull` antes del empuje sumarían commits que el atajo no midió)
  const soloEmpuja = !guardaAntes.preparado && !guardaAntes.cambiado && !guardaAntes.sinSeguir && !guardaAntes.rutas.length
    && !guardaAntes.refs.length && esSoloEmpujar(command, cs, home, donde);
  // con un carril abierto, sólo lo de los repos ajenos; lo que no se sabe en qué repo corre, también
  const enLosAjenos = (dir) => { if (!repos) return true; const r = RAIZ(dir); return !r || repos.includes(r); };
  for (const c of cs.filter((x) => (x.tipo === 'pr' || (x.tipo === 'push' && !x.simulado && !x.borrado)) && enLosAjenos(x.dir))) {
    // traer main a una rama ya empujada no pide carril (T-1303): lo de riesgo alto ya salió con el suyo, la CI prueba
    if (soloEmpuja && empujaSoloMezclaConMain(c)) { anotarMezclaConMain(sid, home, c); continue; }
    let r;
    // lo que el comando guarda antes cuenta en el repo donde lo guarda: el `add` de otro repo no suma nada a éste (T-1466)
    try { r = riesgoQueSale(c, loQueGuardaAntes(gitsDelRepo(gits, RAIZ(c.dir))), { soloEmpuja: soloEmpuja && !gits.some(otroGitQueElEmpuje) }); } catch (e) { r = { archivo: null, motivo: `no pude medir lo que sale (${e.message})` }; }
    if (!r) continue;
    // el modo suspendido del perfil en el repo de lo que sale (T-1257): lo de los controles y del instalador sale sin
    // carril, y queda anotado. Producción y lo demás de riesgo alto, y lo que no se pudo medir (sin repo), no salen igual
    const susp = r.repo && r.archivo && cubreLaSuspension(r.regla, r.archivos) && vaAOrigin(c, r.repo) ? suspensionDelCarril([r.repo]) : null;
    if (susp) {
      try {
        const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
        require('./story-gate-io.js').appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'ok', reason: `riesgo alto sin carril: ${r.archivo} sale por el modo suspendido hasta el ${susp.hasta} (approvals.suspended_until del perfil del equipo)` });
      } catch (_) { /* sale igual: el registro no decide */ }
      continue;
    }
    try {
      const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
      require('./story-gate-io.js').appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `riesgo alto sin carril: ${r.archivo || r.motivo}` });
    } catch (_) { /* el freno frena igual */ }
    return { texto: textoNoSale(c, r, { ajeno: !!repos, cwd }) };
  }
  for (const g of gits) {
    if (g.otro || g.sub !== 'commit' || !enLosAjenos(g.dirs && g.dirs[0])) continue;
    let r = null;
    try { r = riesgoDelCommit(g); } catch (_) { r = null; }
    const sin = repos ? 'en un repo que no es del camino corto abierto' : 'sin un camino corto vigente';
    if (r) return { aviso: `«git commit» guarda ${r.archivo}, de riesgo alto (${r.motivo}), ${sin}: el commit queda en la máquina, y el empuje y el pedido no salen hasta abrir el carril con el click de la persona (marker.js adhoc set '<json>', con el archivo en su lista).` };
  }
  return null;
}
const RAIZ = (dir) => { const r = dir ? SO().raizDe(dir) : null; return r || null; };
/**
 * ¿Todo lo que el comando toca es de un producto? Sólo si se leyó entero (sin dudas ni un `cd` que no se lee), cada
 * carpeta donde corre es conocida, y cada repo de esas carpetas se sabe que no es del arnés. Una carpeta de git escrita
 * (`--git-dir`) no se juzga: cuenta como del arnés. Ningún repo a la vista, tampoco: el freno decide como siempre.
 */
function soloProductos(cs, gits, dudas, donde) {
  if ((dudas && dudas.length) || gits.some((g) => g.cdOpaco)) return false;
  const dirs = [...cs.map((c) => c.dir), ...gits.flatMap((g) => g.dirs || [])];
  if (!dirs.length) dirs.push(donde);
  const raices = new Set();
  for (const d of dirs) {
    if (!d) return false;
    // una carpeta que git no sabe leer (un repo desnudo, sin árbol): no se sabe, y cuenta como del arnés
    let r;
    try { r = RAIZ(d); } catch (_) { return false; }
    if (r) { raices.add(r); continue; }
    if (gitEn(d, ['rev-parse', '--is-inside-git-dir']) === 'true') return false;
  }
  return raices.size > 0 && [...raices].every((r) => !esDelArnesParaElFreno(r));
}
/**
 * ¿El repo es del arnés, para el freno de lo que sale? Con la función de siempre (harness-repo.js `juzgarRepo`), y además
 * contra lo que declara el clon mismo sin la variable de identidades: la variable la puede poner cualquiera, y con ella el
 * arnés pasaría por producto. Un remoto que no se lee, un tope de saltos o un error: no se sabe, y cuenta como del arnés.
 */
function esDelArnesParaElFreno(raiz) {
  try {
    const HR = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'harness-repo.js'));
    const j = HR.juzgarRepo(raiz);
    if (j.arnes || j.por === 'remoto-ilegible' || j.por === 'tope-de-saltos') return true;
    const propia = HR.resolverRemoto(require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'tycon-config.js')).RAIZ_ARNES).id;
    const fijas = [propia, ...((HR.declaradas() || {}).ids || [])].filter(Boolean);
    return fijas.length > 0 && HR.juzgarRepo(raiz, { identidades: fijas }).arnes === true;
  } catch (_) { return true; }
}
/** La primera ruta de riesgo alto de lo que manda un empuje o un pedido: `{ repo, archivo, motivo }`, o null. */
// los subcomandos que, antes del empuje del mismo comando, traen a la rama lo de otra rama o de otro commit
const TRAEN_OTRA_RAMA = new Set(['merge', 'cherry-pick', 'switch', 'checkout', 'rebase', 'reset']);
// Los `git` del comando que corren en el repo `raiz`. El que no se sabe dónde corre (un `cd` que no se pudo leer, una
// carpeta que no existe o que sale de una variable) cuenta en todos: nunca se descarta lo que no se pudo ubicar.
function gitsDelRepo(gits, raiz) {
  if (!raiz) return gits;
  return gits.filter((g) => {
    if (g.otro) return false;
    if (g.cdOpaco || !Array.isArray(g.dirs) || !g.dirs.length) return true;
    return g.dirs.some((d) => { const r = esCarpeta(d) ? RAIZ(d) : null; return !r || r === raiz || mismoLugarEnElDisco(lugarEnElDisco(r), lugarEnElDisco(raiz)); });
  });
}
/**
 * Lo que el mismo comando guarda antes de que salga, porque el empuje se mide con el estado de antes: con un `commit` o un
 * `add`, lo preparado; con `commit -a` o `add -A`/`-u`/`.`, lo cambiado; con `add -A`/`.`, lo que git no sigue; las rutas
 * que nombra un `add`; y las ramas o commits que nombran un `merge`, un `cherry-pick` o un cambio de rama (`refs`).
 */
function loQueGuardaAntes(gits) {
  const g0 = { preparado: false, cambiado: false, sinSeguir: false, rutas: [], refs: [] };
  for (const g of gits) {
    if (g.otro) continue;
    const resto = (g.resto || []).map(String);
    if (g.sub === 'commit') { g0.preparado = true; if (sumaTodo(resto)) g0.cambiado = true; continue; }
    if (g.sub === 'add') {
      g0.preparado = true;
      let opciones = true;
      for (const w of resto) {
        if (opciones && w === '--') { opciones = false; continue; }
        if (opciones && /^(-A|--all|--no-ignore-removal)$/.test(w)) { g0.cambiado = true; g0.sinSeguir = true; continue; }
        if (opciones && /^(-u|--update)$/.test(w)) { g0.cambiado = true; continue; }
        if (opciones && w.startsWith('-')) continue;
        // lo que el shell abre después de decidir (`*`, `$X`) puede ser cualquier cosa: cuenta todo
        if (w === '.' || w === ':/' || w === './' || /[*?[$`]/.test(w)) { g0.cambiado = true; g0.sinSeguir = true; continue; }
        g0.rutas.push(path.resolve((g.dirs && g.dirs[0]) || process.cwd(), w));
      }
      continue;
    }
    if (TRAEN_OTRA_RAMA.has(g.sub)) {
      for (const w of resto) { if (w === '--') break; if (!w.startsWith('-')) g0.refs.push(w); }
    }
  }
  return g0;
}
// ¿el comando corre otro git además del empuje? Hasta uno que sólo mira puede mover lo que sale después de medirlo (un
// fetch, o un `-c` que ejecuta un programa): cuenta cualquiera, sin leer sus opciones. Los otros programas (el del pedido)
// los decide `esSoloEmpujar`
function otroGitQueElEmpuje(g) {
  return !g.otro && g.sub !== 'push';
}
function riesgoQueSale(c, guardaAntes = {}, { soloEmpuja = false } = {}) {
  // una carpeta de git escrita (`--git-dir`, `GIT_DIR`) de un repo desnudo o aparte no tiene árbol, pero es un repo: git
  // lee sus commits desde ahí
  const raiz = RAIZ(c.dir) || (c.dir && gitEn(c.dir, ['rev-parse', '--is-inside-git-dir']) === 'true' ? gitEn(c.dir, ['rev-parse', '--absolute-git-dir']) : null);
  // una carpeta que no es un repo no manda nada; la que no se sabe, no se mide
  if (!raiz) { if (c.dir) return null; return { archivo: null, motivo: 'no sé en qué repo corre' }; }
  if (c.origen && /[$`]/.test(c.origen)) return { repo: raiz, archivo: null, motivo: 'la rama que sale está escrita con una variable, y no sé qué commits manda: escribila con su nombre' };
  const rango = rangoQueSale(raiz, c);
  const salen = archivosQueSalen(raiz, c, rango);
  if (!salen) return { repo: raiz, archivo: null, motivo: 'git no dijo qué archivos salen' };
  const ver = ['-c', 'core.quotepath=false'];
  const listas = [salen];
  // una ruta del `add` puede ser una carpeta: git dice qué hay bajo ella, cambiado o sin seguir
  const rutas = guardaAntes.rutas || [];
  if (rutas.length) {
    listas.push(nombres(gitEn(raiz, [...ver, 'diff', 'HEAD', '--name-only', '--no-renames', '-z', '--', ...rutas])));
    listas.push(nombres(gitEn(raiz, [...ver, 'ls-files', '--others', '--exclude-standard', '-z', '--', ...rutas])));
  }
  if (guardaAntes.preparado) listas.push(nombres(gitEn(raiz, [...ver, 'diff', '--cached', '--name-only', '--no-renames', '-z'])));
  if (guardaAntes.cambiado) listas.push(nombres(gitEn(raiz, [...ver, 'diff', 'HEAD', '--name-only', '--no-renames', '-z'])));
  if (guardaAntes.sinSeguir) listas.push(nombres(gitEn(raiz, [...ver, 'ls-files', '--others', '--exclude-standard', '-z'])));
  // una rama o un commit que se trae antes de empujar: lo que le trae a main. Lo que no es un commit (la ruta de un
  // `checkout -- archivo`) no trae nada; lo que el shell expande no se sabe, y no sale
  for (const ref of guardaAntes.refs || []) {
    if (/[$`]/.test(ref)) { listas.push(null); continue; }
    if (!gitEn(raiz, ['rev-parse', '--verify', '-q', `${ref}^{commit}`])) continue;
    listas.push(archivosQueSalen(raiz, { tipo: 'push', origen: ref, remoto: c.remoto }));
  }
  if (listas.some((l) => !l)) return { repo: raiz, archivo: null, motivo: 'git no dijo qué guarda el comando antes de que salga' };
  const archivos = listas.flat();
  if (!archivos.length) return null;
  // la copia exacta de una plantilla oficial se mide en los commits que ya existen, y sólo si el comando no hace otra cosa
  // que empujar o pedir: lo que hace antes (un commit, un `add`, una rama que trae, cualquier otro programa) puede cambiar
  // lo que sale después de medirlo
  const guarda = guardaAntes.preparado || guardaAntes.cambiado || guardaAntes.sinSeguir || rutas.length || (guardaAntes.refs || []).length;
  const salida = soloEmpuja && !guarda ? commitsQueSalen(rango) : null;
  const r = require('./risk-paths.js').riesgoDeArchivos(archivos, { repo: raiz, carril: 'corto', salida });
  return r.value ? { repo: raiz, archivo: r.file, motivo: r.reason, regla: r.rule, archivos } : null;
}
/**
 * Lo que el remoto ya tiene de un empuje, como lo excluye `git log`: su rama de destino y la principal, o todas sus
 * ramas si la de destino es nueva. null si no se puede saber (se mide como antes): el remoto es una dirección o no se
 * lee, el destino no se sabe, o del remoto no se conoce ninguna rama.
 */
function rangoDelEmpuje(raiz, c) {
  const conNombre = (r) => typeof r === 'string' && /^[\w.-]+$/.test(r);
  // un remoto escrito que no es un nombre (una dirección, una ruta) no es el de la rama: no se adivina otro
  if (c.remoto && !conNombre(c.remoto)) return null;
  const actual = c.remoto ? null : gitEn(raiz, ['symbolic-ref', '--short', '-q', 'HEAD']);
  const remoto = c.remoto || (actual ? gitEn(raiz, ['for-each-ref', '--format=%(push:remotename)', `refs/heads/${actual}`]) : null) || 'origin';
  if (!conNombre(remoto) || !gitEn(raiz, ['for-each-ref', '--count=1', '--format=%(refname)', `refs/remotes/${remoto}/`])) return null;
  let destino;
  try { destino = destinoDelEmpuje(c); } catch (_) { return null; }
  if (!destino || !destino.rama || destino.pista) return null;
  const rama = String(destino.rama).replace(/^(refs\/)?heads\//, '');
  const existe = (ref) => gitEn(raiz, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]) !== null;
  if (!existe(`refs/remotes/${remoto}/${rama}`)) return [`--remotes=${remoto}`];
  const principal = [`refs/remotes/${remoto}/HEAD`, `refs/remotes/${remoto}/main`, `refs/remotes/${remoto}/master`].find(existe);
  return [`refs/remotes/${remoto}/${rama}`, ...(principal ? [principal] : [])];
}
// los nombres de una salida de git con `-z`, o null si git no la dio
const nombres = (out) => (out === null ? null : out.split(/[\0\n]/).filter(Boolean));
/**
 * Los commits que manda un empuje o un pedido, como se miden sus archivos: `{ origen, medido, base }` (`medido`: lo que el
 * remoto ya tiene, `rangoDelEmpuje`; `base`: la punta de la rama principal del remoto), o null si el origen no se lee.
 */
function rangoQueSale(raiz, c) {
  const origen = c.tipo === 'pr' ? 'HEAD' : c.origen;
  // una rama escrita con una variable o con lo que imprime otro comando no se sabe cuál es: medir HEAD en su lugar dejaría
  // salir los commits de otra rama (la rama actual dicha por otro comando ya llega como `HEAD`, de `origenDe`)
  if (origen && (/[$`]/.test(origen) || origen.startsWith('-'))) return null;
  const medido = c.tipo === 'push' && origen && !c.incierto ? rangoDelEmpuje(raiz, c) : null;
  if (medido) return { origen, medido, base: null };
  const remoto = c.remoto && /^[\w.-]+$/.test(c.remoto) ? c.remoto : 'origin';
  let base = null;
  for (const ref of [`refs/remotes/${remoto}/HEAD`, `refs/remotes/${remoto}/main`, `refs/remotes/${remoto}/master`]) {
    base = gitEn(raiz, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]);
    if (base) break;
  }
  return { origen, medido: null, base };
}
/** Los commits que salen en la forma de `git rev-list` (`{ incluye, excluye }`), o null si no se sabe cuáles. */
function commitsQueSalen(rango) {
  if (!rango || !rango.origen) return null;
  if (rango.medido) return { incluye: [rango.origen], excluye: rango.medido };
  return { incluye: [rango.origen], excluye: rango.base ? [rango.base] : ['--remotes'] };
}
function archivosQueSalen(raiz, c, rango = rangoQueSale(raiz, c)) {
  if (!rango) return null;
  const { origen, medido, base } = rango;
  const ver = ['-c', 'core.quotepath=false'];
  // Un empuje manda los commits que su rama de destino en el remoto no tiene: se miden sus archivos, no todo lo que la
  // rama le lleva a main (T-1466: una rama `dev` de larga vida arrastraba un archivo empujado meses antes). Lo que ya
  // está en la rama principal del remoto tampoco cuenta: traer main no es mandarlo. A una rama que el remoto no conoce,
  // lo que el remoto no tiene en ninguna. De una mezcla cuenta lo propio: lo que difiere de la mezcla que git haría solo
  // (un choque resuelto, un cambio sumado a mano, lo de un padre descartado con `-s ours`); con un git que no sabe
  // rehacerla, lo que difiere de cualquiera de sus padres. Se mide como antes (todo lo que le lleva a main) el pedido, el
  // empuje a una dirección o a un remoto que no se lee, el de destino incierto y el de un remoto del que no se conoce
  // ninguna rama.
  if (medido) {
    const log = ['--name-only', '--no-renames', '-z', '--format=', origen, '--not', ...medido, '--'];
    const propio = gitEn(raiz, [...ver, 'log', '--remerge-diff', ...log]);
    return nombres(propio !== null ? propio : gitEn(raiz, [...ver, 'log', '-m', ...log]));
  }
  if (base && origen) return nombres(gitEn(raiz, [...ver, 'diff', '--name-only', '--no-renames', '-z', `${base}...${origen}`, '--']));
  // sin origen: las etiquetas de `--tags`; las ramas y las etiquetas de `--all`/`--mirror` (`--mirror` manda también las
  // etiquetas, y las dos se leen igual); las ramas del `:` de las que coinciden
  const sinOrigen = c.rama === LAS_ETIQUETAS ? ['--tags'] : c.rama === TODAS_LAS_RAMAS ? ['--branches', '--tags'] : ['--branches'];
  return nombres(gitEn(raiz, [...ver, 'log', '--name-only', '--no-renames', '-z', '--format=', ...(origen ? [origen] : sinOrigen), '--not', '--remotes', '--']));
}
/**
 * ¿El empuje sólo trae main a una rama ya empujada? (T-1303). Lo nuevo para el remoto (lo que no tienen ni su rama ni
 * main) son sólo commits de mezcla con un padre en main, y lo propio de cada mezcla (los archivos que difieren de todos
 * sus padres: el choque resuelto) son archivos que la rama ya le llevaba a main. Lo de riesgo alto de la rama ya salió
 * con su carril; el resto lo prueba la CI del pedido. Un commit común, una mezcla con otra rama, un archivo nuevo en la
 * resolución, un empuje que no avanza la rama (forzado), una rama compartida o sin empujar, o lo que git no contesta: false.
 */
function empujaSoloMezclaConMain(c) {
  try {
    if (c.tipo !== 'push' || c.simulado || c.borrado || c.incierto) return false;
    const raiz = RAIZ(c.dir);
    const destino = destinoDelEmpuje(c);
    if (!raiz || !destino.rama || destino.compartida || !c.origen || /[$`]/.test(c.origen) || c.origen.startsWith('-')) return false;
    // el remoto, por su nombre: sin escribirlo, el de empuje de la rama. Una dirección o una ruta no tiene rama de
    // seguimiento que diga qué ya tiene: no vale
    const actual = gitEn(raiz, ['symbolic-ref', '--short', '-q', 'HEAD']);
    const remoto = c.remoto || (actual ? gitEn(raiz, ['for-each-ref', '--format=%(push:remotename)', `refs/heads/${actual}`]) : null);
    if (!remoto || !/^[\w.-]+$/.test(remoto) || !gitEn(raiz, ['remote', 'get-url', remoto])) return false;
    const sha = (ref) => gitEn(raiz, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]);
    const punta = sha(c.origen);
    const antes = sha(`refs/remotes/${remoto}/${destino.rama}`);
    const main = [`refs/remotes/${remoto}/HEAD`, `refs/remotes/${remoto}/main`, `refs/remotes/${remoto}/master`].map(sha).find(Boolean);
    if (!punta || !antes || !main || punta === antes) return false;
    const ancestro = (a, b) => askGit(raiz, ['merge-base', '--is-ancestor', a, b]).status === 0;
    if (!ancestro(antes, punta)) return false;
    const nuevos = (gitEn(raiz, ['rev-list', '--parents', punta, '--not', antes, main]) || '').split('\n').filter(Boolean);
    if (!nuevos.length) return false;
    const ver = ['-c', 'core.quotepath=false'];
    const yaLlevaba = nombres(gitEn(raiz, [...ver, 'diff', '--name-only', '--no-renames', '-z', `${main}...${antes}`, '--']));
    if (!yaLlevaba) return false;
    const delPedido = new Set(yaLlevaba);
    // lo que la rama le lleva a main después tiene que ser lo que ya le llevaba: una mezcla que descarta lo de main
    // (`-s ours`, `checkout --ours`, un `rm`) o que suma un archivo nuevo no es traer main
    const despues = nombres(gitEn(raiz, [...ver, 'diff', '--name-only', '--no-renames', '-z', `${main}...${punta}`, '--']));
    if (!despues || !despues.every((f) => delPedido.has(f))) return false;
    return nuevos.every((linea) => {
      const [m, ...padres] = linea.split(' ');
      if (padres.length < 2 || !padres.some((p) => ancestro(p, main))) return false;
      const porPadre = padres.map((p) => nombres(gitEn(raiz, [...ver, 'diff', '--name-only', '--no-renames', '-z', p, m, '--'])));
      if (porPadre.some((l) => !l)) return false;
      const propios = porPadre[0].filter((f) => porPadre.every((l) => l.includes(f)));
      return propios.every((f) => delPedido.has(f));
    });
  } catch (_) { return false; }
}
function anotarMezclaConMain(sid, home, c) {
  try {
    const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
    require('./story-gate-io.js').appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'ok', reason: `empuje de una mezcla con main (${c.forma}): sólo trae main y resuelve choques en archivos que la rama ya llevaba; sale sin carril, la CI del pedido lo prueba (T-1303)` });
  } catch (_) { /* sale igual: el registro no decide */ }
}
// ¿el commit suma lo cambiado sin preparar (`-a`, `--all`, o la `a` en un grupo de letras antes de una que lleva valor)?
const CON_VALOR = new Set(['m', 'F', 'c', 'C', 't']);
function sumaTodo(resto) {
  for (let i = 0; i < resto.length; i++) {
    const w = String(resto[i]);
    if (w === '--') return false;
    if (w === '--all' || (w.length >= 4 && '--all'.startsWith(w) && w.startsWith('--a'))) return true;
    if (w.startsWith('--')) continue;
    const m = /^-([A-Za-z]+)$/.exec(w);
    if (!m) continue;
    for (const ch of m[1]) {
      if (ch === 'a') return true;
      if (CON_VALOR.has(ch)) { if (ch === m[1][m[1].length - 1]) i++; break; }
    }
  }
  return false;
}
/** La primera ruta de riesgo alto que guarda un commit (lo preparado, y con `-a` lo cambiado): `{ archivo, motivo }`. */
function riesgoDelCommit(g) {
  const raiz = RAIZ(g.dirs && g.dirs[0]);
  if (!raiz) return null;
  const ver = ['-c', 'core.quotepath=false'];
  const archivos = [...(nombres(gitEn(raiz, [...ver, 'diff', '--cached', '--name-only', '--no-renames', '-z'])) || []),
    ...(sumaTodo(g.resto) ? nombres(gitEn(raiz, [...ver, 'diff', '--name-only', '--no-renames', '-z'])) || [] : [])];
  if (!archivos.length) return null;
  const r = require('./risk-paths.js').riesgoDeArchivos(archivos, { repo: raiz, carril: 'corto' });
  return r.value && r.rule !== 'no-pude-saber' ? { archivo: r.file, motivo: r.reason } : null;
}
/**
 * El texto del empuje frenado por riesgo alto sin carril. `cwd`: la carpeta de la sesión. Si lo que sale es de otra
 * carpeta (un clon aparte, otro repo), el carril de la carpeta de la sesión no lo cubre: el texto dice que se pide con
 * `--repo` a esa carpeta y la lista relativa a ella, sin `cd` delante (la forma de la firma no lo acepta).
 */
function textoNoSale(c, r, { ajeno = false, cwd = null } = {}) {
  let rama = null;
  try { rama = c.tipo === 'push' ? destinoDelEmpuje(c).rama : null; } catch (_) { rama = null; }
  const donde = r.repo ? `${path.basename(r.repo)}${rama ? `, rama ${rama}` : ''}` : 'un repo';
  const que = r.archivo ? `lleva ${r.archivo}, de riesgo alto (${r.motivo})` : `puede llevar algo de riesgo alto: ${r.motivo}`;
  const sin = ajeno ? 'ese repo no es del camino corto abierto de esta sesión' : 'esta sesión no tiene un camino corto vigente';
  const propia = cwd ? RAIZ(cwd) : null;
  const otraCarpeta = !!(r.repo && propia && !require('./path-resolver.js').samePath(propia, r.repo));
  const pedir = otraCarpeta
    ? `pedí el carril para esa carpeta, que no es la de esta sesión: marker.js adhoc set '<json>' --repo ${citar(r.repo)}, con la lista relativa a ${citar(r.repo)} y sin \`cd\` delante (la firma no acepta esa forma). Abrirlo ahí reemplaza el carril que esta sesión tenga en otra carpeta; si no, pedilo desde una sesión parada en ese repo`
    : "pedí el carril (marker.js adhoc set '<json>', con el archivo en su lista)";
  return `🔒 NO SALE: «${c.forma}» (${donde}) ${que}, y ${sin}. Lo de riesgo alto sale de la máquina con el click de la persona. Lo commiteado queda guardado en la máquina.\nCómo seguir: ${pedir}; con sus revisores y su pase, sale.`;
}


/**
 * El guardado ajeno frenado por el riesgo del carril: null (pasa, con el permiso de un click, que se gasta), el freno con
 * el pedido anotado, o el freno de siempre si no se ofrece (adhoc-foreign-save.js).
 *
 * `diferir` (con varios carriles, @story-10.34 B4): decide sin efectos. Devuelve la misma decisión (el freno, o un objeto
 * sin texto si el click está vigente) con `aplicarAjeno()`, que hace lo de este carril (gastar el click, anotar el pedido
 * y los registros) y devuelve la decisión real. Quien elige entre carriles la aplica sólo si gana, o si pasan todos.
 */
function guardadoAjeno({ freno, a, sid, numero = sid, home, command, cwd, cs, dudas, raiz, diferir = false }) {
  const io = require('./story-gate-io.js');
  const fa = require('./adhoc-foreign-save.js');
  const base = require('./adhoc-base.js');
  const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
  const no = (motivo) => {
    const hacer = () => {
      io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `guardado ajeno sin click: ${motivo}` });
      return freno;
    };
    return diferir ? { ...freno, aplicarAjeno: hacer } : hacer();
  };
  let pedido;
  try {
    const repos = [...new Set(cs.map((c) => raiz(c.dir)).filter(Boolean))];
    const gits = gitsDelShell(command, cwd, home);
    const motivo = fa.motivoParaNoOfrecer({ command, cs, dudas, gits, repos, rutaPropia: freno.rutaPropia, urls: fa.urlsDelCarril(base.reposDelCarril(a)), raiz });
    if (motivo) return no(motivo);
    const r = fa.armarPedido({ command, cwd, repo: repos[0], gits, escritos: cs.some((c) => c.escritos && c.escritos.length), home });
    if (r.motivo) return no(r.motivo);
    pedido = r.pedido;
  } catch (e) { return no(`no pude leer lo que guarda (${e.message})`); }
  // el permiso y el pedido son del carril elegido (su número); los registros, de la sesión (@story-10.34 B4)
  const pasar = (permiso) => {
    io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'ok', reason: `guardado ajeno con el click de una persona (${permiso.via}, ${pedido.huella})` });
    io.appendLog(dir, 'adhoc.log', sid, { kind: 'ADHOC_FOREIGN_SAVE_USED', huella: pedido.huella, comando: pedido.comando, repo: pedido.repo, via: permiso.via, by: permiso.by });
    return null;
  };
  // con más de un carril en la sesión, el comando del click nombra la copia de éste: desde el repo del guardado, que no
  // es de ninguno, ni `allow-foreign-save` ni el cuadro de la firma sabrían de cuál es el pedido
  const copia = copiaDelCarrilParaElComando(io, dir, sid, a);
  const harness = (() => { try { return io.isHarnessRepo(freno.faltanRevisores.archivo); } catch (_) { return true; } })();
  const texto = () => fa.textoDelPedido({ harness, motivoDelCarril: a.reason, archivo: freno.faltanRevisores.archivo, regla: freno.faltanRevisores.regla, pedido,
    marker: require('./story-gate.js').MARKER_JS, repo: copia });
  const frenar = () => {
    const actual = io.carrilVigente(dir, numero) || a;
    io.writeAdhoc(dir, numero, { ...actual, guardadoAjeno: pedido });
    io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `guardado ajeno: pide el click (${pedido.huella})`, huella: pedido.huella });
    return { texto: texto() };
  };
  // el click se gasta al pasar; si otro lo gastó entre la mirada y el reclamo, frena con el pedido, como sin click
  const reclamarOFrenar = () => {
    const permiso = fa.reclamarPermiso(dir, numero, pedido);
    return permiso ? pasar(permiso) : frenar();
  };
  if (!diferir) return reclamarOFrenar();
  if (fa.permisoVigente(dir, numero, pedido)) return { aplicarAjeno: reclamarOFrenar };
  return { texto: texto(), aplicarAjeno: frenar };
}

// ── el tope del camino corto ────────────────────────────────────────────────────────────────────────────────────────

// los subcomandos de git que sólo miran: no agregan nada a lo que se empuja
const GIT_QUE_MIRA = new Set(['status', 'fetch', 'log', 'diff', 'show', 'rev-parse']);
// una opción escrita entera, acortada o con su valor después de `=`
const esOpcion = (w, opcion) => { const n = String(w).split('=')[0]; return n === opcion || acorta(n, opcion); };
// ¿Un git que sólo mira, con sus opciones? `--output` escribe un archivo (log, diff, show); un fetch con `--upload-pack`
// corre un programa, y con un refspec de destino (`main:otra`, también el de `--refmap=`) mueve una rama de la máquina, que
// el empuje que sigue manda. La primera palabra de un fetch es el remoto (una dirección `git@host:org/repo` lleva `:`);
// con `--all` o `--multiple`, todas son remotos. Después de `--`, un fetch sigue con su remoto y sus refspecs
function miraSinEscribir(sub, resto) {
  if (!GIT_QUE_MIRA.has(sub)) return false;
  const soloRemotos = sub === 'fetch' && resto.some((w) => esOpcion(w, '--all') || esOpcion(w, '--multiple'));
  let remoto = true;
  let opciones = true;
  for (let k = 0; k < resto.length; k++) {
    const w = resto[k];
    if (opciones && w === '--') { if (sub !== 'fetch') break; opciones = false; continue; }
    if (opciones && w.startsWith('-')) {
      if (esOpcion(w, '--output')) return false;
      if (sub !== 'fetch') continue;
      if (esOpcion(w, '--upload-pack')) return false;
      // el refspec de `--refmap`, pegado con `=` o aparte
      if (esOpcion(w, '--refmap')) { const v = w.includes('=') ? w : resto[++k] || ''; if (v.includes(':')) return false; }
      continue;
    }
    if (sub !== 'fetch') continue;
    if (remoto || soloRemotos) { remoto = false; continue; }
    if (w.includes(':')) return false;
  }
  return true;
}
// los programas que sólo muestran texto: no corren otro programa ni escriben un archivo con sus opciones. Más corta que
// INOFENSIVOS a propósito: `rg --pre`, `sort -o` o `uniq A B` corren o escriben, y con ellos lo sin seguir sumaría
const SOLO_MUESTRAN = new Set(['echo', 'printf', 'cat', 'head', 'tail', 'wc', 'true', 'false', 'test', '[', 'grep']);
/**
 * ¿El comando sólo empuja o abre el pedido? Se recorre lo que el lector resolvió (las variables y los prefijos delante,
 * la ruta del programa, los alias y las funciones de la copia del shell, los grupos): cada comando es un guardado que
 * empuja o abre el pedido, un `git` que sólo mira, o un programa que sólo muestra texto sin escribir por una redirección.
 * Un shell con `-c`, un `eval`, otro paso o lo que no se lee pueden agregar archivos: no es sólo empujar. `git push | tee x`
 * o `git push | sort` frenan: no son de los que sólo muestran.
 */
function esSoloEmpujar(command, guardados, home, cwd = process.cwd()) {
  if (!guardados.length || !guardados.every((c) => c.tipo === 'push' || c.tipo === 'pr')) return false;
  // un shell o un `eval` (también los que el lector común siguió adentro de otro comando) pueden agregar archivos
  let r;
  try { r = SP().leerComando(String(command || ''), { cwd, home: home || casa(), env: {} }); } catch (_) { return false; }
  if (r.comandos.some((c) => c.programa !== null && (normal(c.programa) === 'eval' || SHELLS.test(normal(c.programa))))) return false;
  const dudas = [];
  let solo = true;
  const plataforma = deLaPlataforma();
  porComando(command, (ps, cmd, ctx) => {
    if (!solo) return;
    if (cmd === 'git') {
      // también un git que escribe por una redirección (`git show HEAD:a > x`), como cualquier otro programa
      const g = leerGit(ps, ctx);
      if (g.opaco || g.corre || (ctx.archivos && ctx.archivos.length) || (g.sub !== 'push' && !miraSinEscribir(g.sub, ps.slice(g.i + 1)))) solo = false;
      return;
    }
    if (plataforma && plataforma.programas.has(cmd)) {
      const p = pedidoDe(ps, cmd, plataforma.pedidos);
      if (!p || p.opaco) solo = false;
      return;
    }
    if (!SOLO_MUESTRAN.has(cmd) || (ctx.archivos && ctx.archivos.length)) solo = false;
  }, 0, nuevoCtx([cwd], dudas, home));
  return solo && !dudas.length;
}

/**
 * Un carril que cambió más archivos de implementación que su cupo no guarda: `{ texto }`, con los archivos contados. Mide
 * lo que el arreglo cambió de verdad, así que ve lo que el conteo al editar no vio, y cerrar y reabrir el carril en la misma
 * rama no empieza de cero. Dentro del cupo, null. Si git no contesta tampoco guarda: sin medir no hay verde.
 * `registrar`: el freno y sus avisos quedan en el registro una vez, en la vuelta que decide, no en la que el reintento
 * corrige. `medida`: la de esta vuelta.
 */
function frenoDelTope(a, sid, home, repos, sinSeguir = false, registrar = true, medida) {
  const io = require('./story-gate-io.js');
  const gate = require('./story-gate.js');
  const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
  let c;
  try { c = require('./adhoc-base.js').cuentaDelCarril(a, { repos, sinSeguir, medida }); } catch (e) { c = { archivos: [], avisos: [], fallas: [e.message] }; }
  if (c.fallas.length) {
    if (registrar) io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `tope del carril sin medir: ${c.fallas[0]}` });
    return { texto: `🔒 GUARDAR: no pude medir cuántos archivos cambió este camino corto (${c.fallas[0]}). Sin medir no guarda: arreglá eso y repetí el comando.` };
  }
  if (registrar) {
    for (const m of c.avisos) {
      process.stderr.write(`⚠️  ${m}\n`);
      io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'unknown', reason: m });
    }
  }
  // el suyo; sin uno que se pueda leer, el tope de la organización (la misma lectura que el portón y la ventana)
  const cupo = gate.cupoDelCarril(a, null) ?? io.topesDelCaminoCorto({ home, ...(registrar ? { stateDir: dir, sessionId: sid } : {}) }).maximo;
  if (c.archivos.length <= cupo) return null;
  if (registrar) io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `camino corto: ${c.archivos.length} archivos de implementación con cupo ${cupo}`, archivos: c.archivos.slice(0, gate.TOPE_DE_NOMBRES) });
  const harness = (() => { try { return io.isHarnessRepo(c.archivos[0]); } catch (_) { return true; } })();
  return { texto: `🔒 GUARDAR: no guarda.\n${gate.textoDelTope({ harness, tocados: c.archivos.length, cupo, archivos: c.archivos, repoDelCarril: copiaDelCarrilParaElComando(io, dir, sid, a) })}` };
}

// ── la lista del camino corto ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Un carril con lista no guarda lo que cae fuera de ella: lo que cambió desde su base, lo preparado y lo que git no sigue,
 * con la misma comparación que el portón (la evidencia, la memoria y la prueba de un archivo de la lista pasan). Cubre lo
 * que la puerta no vio: un archivo movido por la consola, o una entrada que la persona sacó de la lista con cambios. El
 * carril delegado, además, no guarda nada de lo sensible del arnés. Lo que git no sigue cuenta sólo si el comando lo puede
 * subir (`sinSeguir`, como el tope): un borrador suelto en el repo no frena un commit que no lo suma ni un push, que no
 * sube lo que no está guardado. `{ texto }` o null; sin lista, null.
 */
/** Lo sensible de save-ok.js, o null si no carga: sin la lista, el delegado no guarda nada (lo firma una persona), y se dice. */
function cargarEsSensible() {
  try { return require('./save-ok.js').esSensible || null; } catch (e) {
    process.stderr.write(`⚠️  no pude cargar la lista de lo sensible (save-ok.js: ${String((e && e.message) || e).split('\n')[0]}): lo que guarde un delegado lo firma una persona.\n`);
    return null;
  }
}

function frenoDeLaLista(a, sid, home, { registrar = true, medida, sinSeguir = true } = {}) {
  if (!a || !Array.isArray(a.allowedFiles)) return null;
  const io = require('./story-gate-io.js');
  const gate = require('./story-gate.js');
  const LISTA = require('./adhoc-list.js');
  const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
  const delegado = a.via === 'delegacion' || a.via === 'avisado';
  const m = medida || require('./adhoc-base.js').medirLoPropio(a);
  if (m.fallas && m.fallas.length) {
    if (registrar) io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `lista del carril sin medir: ${m.fallas[0]}` });
    return { texto: `🔒 GUARDAR: no pude medir qué cambió este camino corto (${m.fallas[0]}). Sin medir no guarda: arreglá eso y repetí el comando.` };
  }
  const esSensible = cargarEsSensible();
  // sin poder medirlo, lo sensible sigue con una persona
  const fueraDeLaSuspension = (rel, repo) => { try { return LISTA.sensibleFueraDeLaSuspension(rel, repo); } catch (_) { return true; } };
  const fuera = [];
  const sensibles = [];
  for (const [repo, r] of Object.entries(m.porRepo || {})) {
    // un renombre cambia las dos rutas: la vieja se borra, y también tiene que estar en la lista (y no ser sensible)
    const rels = new Set([...(r.cambios || []).flatMap((c) => [c.ruta, c.vieja]), ...(sinSeguir ? (r.sinSeguir || []) : []), ...(r.anotados || [])].filter(Boolean));
    // con el modo suspendido en el repo, lo sensible que la suspensión cubre lo guarda también el delegado: la misma regla
    // con la que se abre el carril y se escribe (adhoc-list.js `sensibleFueraDeLaSuspension`, T-1609)
    // sólo el que abrió la coordinadora, como el freno de edición: el de «hecho y avisado» no escribe lo sensible
    // en los repos del arnés, además, lo sensible que nombra su lista, rija o no la suspensión: la medida con la que se
    // abrió (adhoc-list.js `delegadoEnElArnes`, decisión 98)
    const suspendido = a.via === 'delegacion' && esSensible && suspensionDelCarril([repo]);
    for (const rel of rels) {
      const abs = path.join(repo, rel);
      // sin la lista de lo sensible, el delegado no guarda nada: lo firma una persona
      if (delegado && (!esSensible || ((suspendido ? fueraDeLaSuspension(rel, repo) : esSensible(rel)) && !LISTA.delegadoEnElArnes({ carril: a, filePath: abs, repoRoot: repo })))) sensibles.push(abs);
      if (LISTA.fueraDeLaLista({ lista: a.allowedFiles, filePath: abs, real: abs, repoRoot: repo, home, delegado, estricta: Boolean(a.ciRojo), maqueta: a.mockup && a.mockup.file })) fuera.push(abs);
    }
  }
  const nombres = (fs_) => fs_.slice(0, gate.TOPE_DE_NOMBRES).map((f) => `   · ${f}`).join('\n');
  if (sensibles.length) {
    if (registrar) io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: 'camino corto delegado: guarda algo sensible', archivos: sensibles.slice(0, gate.TOPE_DE_NOMBRES) });
    return { texto: `🔒 GUARDAR: no guarda. Este camino corto lo abrió la coordinadora por delegación, y el cambio trae algo sensible del arnés:\n${nombres(sensibles)}\n  Lo sensible lo firma una persona: sacalo del cambio, o que la persona abra el camino corto en su ventana.` };
  }
  if (!fuera.length) return null;
  if (registrar) io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `camino corto: ${fuera.length} archivo(s) fuera de la lista`, archivos: fuera.slice(0, gate.TOPE_DE_NOMBRES) });
  const harness = (() => { try { return io.isHarnessRepo(fuera[0]) !== false; } catch (_) { return true; } })();
  return { texto: textoFueraDeLaLista({ harness, archivos: fuera, copia: a.cwd }) };
}

/**
 * Un carril con lista tampoco commitea en un repo que no mide (T-1234, decisión del dueño del 15/12): el portón de edición
 * frena escribir ahí, pero no ve lo que escribe un guion o un intérprete. Lo preparado y lo cambiado con seguimiento de
 * ese repo pasa por la misma comparación que una edición (el laboratorio de un cazador pasa, como al editar). Lo que
 * git no contesta no pasa. `{ texto }` o null; sin lista, null.
 * Cuenta sólo lo escrito con el carril abierto (@story-10.34): los borradores de antes, en la otra copia del mismo
 * trabajo, no son del carril. Ver `escritoConElCarril`.
 */
function frenoDeLaListaEnOtroRepo(a, sid, home, commits, repos, raiz, subeSinSeguir = () => true) {
  if (!a || !Array.isArray(a.allowedFiles) || !commits.length) return null;
  const LISTA = require('./adhoc-list.js');
  const io = require('./story-gate-io.js');
  const gate = require('./story-gate.js');
  const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
  const delegado = a.via === 'delegacion' || a.via === 'avisado';
  const fuera = [];
  const vistos = new Set();
  for (const c of commits) {
    let r = null;
    try { r = raiz(c.dir); } catch (_) { r = null; }
    if (!r || repos.includes(r) || vistos.has(r)) continue;
    vistos.add(r);
    const preparados = gitEn(r, ['-c', 'core.quotepath=false', 'diff', '--cached', '--name-only', '--no-renames', '-z']);
    const cambiados = gitEn(r, ['-c', 'core.quotepath=false', 'diff', '--name-only', '--no-renames', '-z']);
    // lo que git no sigue: un `add -A && commit` lo sube en el mismo comando
    const sinSeguir = gitEn(r, ['-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard', '-z']);
    // las bajas preparadas (`rm --cached`): lo preparado no es lo que hay en el disco, aunque el archivo esté ignorado
    const bajas = gitEn(r, ['-c', 'core.quotepath=false', 'diff', '--cached', '--name-only', '--no-renames', '--diff-filter=D', '-z']);
    if (preparados === null || cambiados === null || sinSeguir === null || bajas === null) {
      io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `camino corto: no pude medir el commit en otro repo (${r})` });
      return { texto: `🔒 GUARDAR: no pude medir qué guarda este commit en ${r}, un repo que el camino corto no mide. Sin medir no guarda: arreglá eso y repetí el comando.` };
    }
    const partes = (x) => x.split('\0').filter(Boolean);
    const escrito = escritoConElCarril(a, { preparados: new Set(partes(preparados)), cambiados: new Set(partes(cambiados)), sinSeguir: new Set(partes(sinSeguir)), bajas: new Set(partes(bajas)) });
    const loSinSeguirQueSube = subeSinSeguir(r) ? partes(sinSeguir) : [];
    for (const rel of new Set([...partes(preparados), ...partes(cambiados), ...loSinSeguirQueSube])) {
      const abs = path.join(r, rel);
      if (!escrito(rel, abs)) continue;
      if (LISTA.fueraDeLaLista({ lista: a.allowedFiles, filePath: abs, real: abs, repoRoot: r, home, delegado, estricta: Boolean(a.ciRojo), maqueta: a.mockup && a.mockup.file })) fuera.push(abs);
    }
  }
  if (!fuera.length) return null;
  io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `camino corto: ${fuera.length} archivo(s) fuera de la lista en otro repo`, archivos: fuera.slice(0, gate.TOPE_DE_NOMBRES) });
  const harness = (() => { try { return io.isHarnessRepo(fuera[0]) !== false; } catch (_) { return true; } })();
  return { texto: textoFueraDeLaLista({ harness, archivos: fuera, copia: a.cwd }) };
}

// el margen de la fecha: un disco que guarda las fechas de a 2 s (FAT) redondea hacia abajo menos que eso
const MARGEN_DE_LA_FECHA_MS = 2000;
/**
 * ¿Lo que guarda un commit en un repo ajeno se escribió con el carril abierto (`(rel, abs) => boolean`)? Sí, si una
 * edición del carril lo anotó (`rutas`); si lo preparado no es lo que hay en el disco (git lo preparó sin tocar el
 * archivo: `apply --cached`, `rm --cached`), porque el archivo no fecha lo preparado; si no se puede fechar (borrado o
 * ilegible); o si la fecha más nueva del propio archivo (sin seguir un enlace), entre la de modificación y la de cambio
 * de estado, es de la apertura del carril (`declaredAt`) o después. La de cambio de estado la mueven también `mv`,
 * `cp -p` y `touch` con otra fecha. Sin `declaredAt` legible, todo cuenta, como antes.
 */
function escritoConElCarril(a, { preparados, cambiados, sinSeguir, bajas = new Set() }) {
  const gate = require('./story-gate.js');
  const desde = Date.parse(a.declaredAt);
  const rutas = (Array.isArray(a.rutas) ? a.rutas : []).filter((f) => typeof f === 'string');
  return (rel, abs) => {
    if (!Number.isFinite(desde)) return true;
    if (rutas.some((f) => gate.sameFile(f, abs))) return true;
    if (preparados.has(rel) && (cambiados.has(rel) || sinSeguir.has(rel) || bajas.has(rel))) return true;
    let st;
    try { st = fs.lstatSync(abs); } catch (_) { return true; }
    return Math.max(st.mtimeMs, st.ctimeMs) >= desde - MARGEN_DE_LA_FECHA_MS;
  };
}

// ── las pruebas y la rama del camino corto ──────────────────────────────────────────────────────────────────────────

/**
 * Un carril con lista que cambió código no guarda sin una corrida de pruebas en verde con la huella de hoy
 * (`marker.js adhoc test`): cambiar código después la vence. Sin código (sólo guías o datos), no la pide. `{ texto }` o null.
 */
function frenoDeLasPruebas(a, sid, home, { registrar = true, medida, arnes } = {}) {
  if (!a || !Array.isArray(a.allowedFiles)) return null;
  const base = require('./adhoc-base.js');
  const m = medida || base.medirLoPropio(a);
  // lo que no se pudo medir lo frena el tope, con su motivo
  if (m.fallas && m.fallas.length) return null;
  const todos = base.cuentaDelCarril(a, { medida: m }).archivos;
  // el código del repo del arnés no pide corrida local si el perfil deja las pruebas a la CI del pedido
  const ci = todos.length ? pruebasDelArnesEnLaCI({ home, arnes }) : null;
  const esDelArnes = ci ? esDelArnesVersionado(arnes, a.bases) : () => false;
  const archivos = todos.filter((f) => !esDelArnes(f));
  if (registrar && archivos.length < todos.length) {
    const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
    // no es el veredicto del guardado: sólo dice que esta regla no pidió la corrida; los otros frenos deciden aparte
    require('./story-gate-io.js').appendLog(dir, 'gates.log', sid, { name: 'pruebas-del-arnes-en-la-ci', status: 'ok', reason: 'camino corto: al código del arnés no se le pide corrida local; las pruebas las corre la CI del pedido (short_path.harness_tests)' });
  }
  if (!archivos.length) return null;
  const frenar = (porque, enRepo, comando, nombre, cero = false) => {
    if (registrar) {
      const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
      require('./story-gate-io.js').appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `camino corto: faltan las pruebas${nombre ? ` de ${nombre}` : ''} (${porque})` });
    }
    // en el repo del arnés el comando es uno: las pruebas de lo tocado (`test-changed.js --lane`)
    const harness = (() => { try { return require('./story-gate-io.js').isHarnessRepo(enRepo[0]) === true; } catch (_) { return false; } })();
    return { texto: textoFaltanLasPruebas({ porque, archivos: enRepo, comando, repo: nombre, harness, cero }) };
  };
  // una corrida que salió 0 sin correr ninguna prueba no es verde (@story-9.3); si no se sabe cuántas, sigue como antes
  const { cuantasPruebas } = require('./zero-tests.js');
  // la cuenta que `adhoc test` hizo sobre la salida entera; una corrida anotada antes de que la guardara, sobre lo guardado
  const sinPruebas = (p) => !!p && p.codigo === 0 && (Object.prototype.hasOwnProperty.call(p, 'cuantas') ? p.cuantas : cuantasPruebas(p.salida, p.comando)) === 0;
  const verde = (p, huella) => !!p && p.codigo === 0 && !sinPruebas(p) && p.huella === huella && base.huellaCompleta(huella);
  // con un modo sin historia, la corrida del portón dice si las pruebas pasan por lo tocado (adhoc-touched-tests.js): lo
  // anota en gates.log, o frena, según la decisión de esa pieza. Lee sólo el carril. El repo del arnés sigue su regla, con
  // su identidad versionada: una corrida sin el portón en un producto cuenta como lo tocado sin medir
  // un modo que no se entiende no afloja: cuenta como un modo, sin nombre
  const wm = a.workMode == null ? null : typeof a.workMode === 'object' ? a.workMode : { id: 'ilegible', nombre: 'ilegible' };
  // el arreglo de un rojo de CI no mira el modo; la identidad del arnés se calcula sólo si hay un modo que mirar
  const miraElModo = Boolean(wm) && !a.ciRojo;
  const arnesVersionado = miraElModo ? esDelArnesVersionado(arnes, a.bases) : null;
  // `delRegistro`: el repo que se anota aunque el texto no lo nombre (un carril de un solo repo), para contar por repo
  const loTocado = (p, nombre, enRepo, delRegistro = nombre) => {
    const conModo = miraElModo && !enRepo.some(arnesVersionado);
    const d = require('./adhoc-touched-tests.js').decidir({ modo: conModo ? wm : null, pruebas: p, repo: nombre });
    if (!d) return null;
    const frena = d.accion === require('./adhoc-touched-tests.js').FRENAR;
    if (registrar) {
      const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
      require('./story-gate-io.js').appendLog(dir, 'gates.log', sid, { name: 'touched-tests', status: frena ? 'blocked' : 'noted', estado: d.estado, reason: `camino corto: ${d.texto}`,
        archivos: d.archivos.slice(0, 10), motivo: d.motivo, modo: wm.id, ...(delRegistro ? { repo: delRegistro } : {}) });
    }
    return frena ? { texto: `🛑 ${d.texto}.` } : null;
  };
  const porqueDe = (p) => (!p ? 'no hay una corrida de pruebas' : p.codigo !== 0 ? `la última corrida salió con ${p.codigo}`
    : sinPruebas(p) ? 'la última ejecución no corrió ninguna prueba (sin pruebas no es verde): no hay pruebas' : 'el código cambió después de la última corrida');
  // un carril de varios repos (la misma cuenta que `adhoc test --repo`: todos los repos del carril) pide una corrida en
  // verde por cada repo con código, con `--repo`: la general no cuenta, porque corre en la carpeta de la sesión
  const delCarril = base.reposDelCarril(a);
  const adentro = (r) => require('./path-resolver.js').insideOf(r, { strict: true });
  const conCodigo = delCarril.filter((r) => archivos.some(adentro(r)));
  if (delCarril.length > 1) {
    const corridas = a.pruebasPorRepo || {};
    for (const repo of conCodigo.sort()) {
      const huella = base.huellaDelCarril(a, m, { repo });
      const clave = Object.keys(corridas).find((k) => base.mismoRepo(k, repo));
      const p = clave ? corridas[clave] : null;
      if (verde(p, huella)) {
        const t = loTocado(p, path.basename(repo), archivos.filter(adentro(repo)));
        if (t) return t;
        continue;
      }
      // con dos copias del mismo repo en el carril, el nombre no dice cuál: va la ruta de la copia
      const RG = require('./repo-group.js');
      const principal = RG.checkoutPrincipal(repo) || repo;
      const gemelas = delCarril.filter((r) => (RG.checkoutPrincipal(r) || r) === principal).length > 1;
      const nombre = gemelas ? (/\s/.test(repo) ? `"${repo}"` : repo) : path.basename(principal);
      return frenar(porqueDe(p), archivos.filter(adentro(repo)), p && p.comando, nombre, sinPruebas(p));
    }
    return null;
  }
  const huella = base.huellaDelCarril(a, m);
  const p = a.pruebas;
  if (verde(p, huella)) {
    const unico = delCarril[0] || a.cwd;
    return loTocado(p, null, archivos, unico ? path.basename(require('./repo-group.js').checkoutPrincipal(unico) || unico) : null);
  }
  return frenar(porqueDe(p), archivos, p && p.comando, null, sinPruebas(p));
}

/**
 * «Faltan las pruebas»: lo mismo en los dos perfiles (habla de vos y no nombra las piezas de mantenimiento). Con `repo`,
 * las de ese repo de un carril de varios. En el repo del arnés (`harness`) el comando es las pruebas de lo tocado
 * (`test-changed.js --lane`): el resto de las pruebas lo corre la CI del pedido, y repetir otro comando de la sesión (el
 * `test-changed` sin `--lane`, que deja suites para la CI) no guardaría nunca.
 */
const PRUEBAS_DEL_ARNES = 'node scripts/tools/test-changed.js --lane';

/**
 * ¿El perfil del equipo deja las pruebas del repo del arnés a la CI del pedido? `short_path.harness_tests`: `ci` o sin
 * valor, true; `local`, false. Cuenta sólo el perfil del árbol, como `commitLocalDelPerfil`. Un perfil que no se lee o un
 * valor que no se entiende pide la corrida local (false): lo que no se sabe no afloja un freno. `arnes`: otra raíz del
 * árbol, para las pruebas. Nunca tira.
 */
/**
 * Quién es el repo del arnés para no pedirle la corrida: un archivo cuyo repo tiene, siguiendo su `origin`, la identidad
 * del árbol del perfil o una de las que el árbol declara en sus archivos versionados. No cuentan lo que dice la máquina
 * (`paths.maintainers`), la variable de identidades ni el nombre de la carpeta: el agente los puede poner, y con eso un
 * producto guardaría sin pruebas. Sin identidad legible, nadie es el arnés. El origen que el carril anotó al firmarse
 * (`bases[repo].origen`) también tiene que ser una dirección del arnés: un `origin` cambiado después de la firma no
 * exime, y un origen anotado que es una carpeta tampoco, porque esa carpeta se puede reapuntar. Devuelve
 * `(archivo) => boolean`; nunca tira.
 */
function esDelArnesVersionado(arnes, bases) {
  let ids = [];
  let HR = null;
  try {
    HR = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'harness-repo.js'));
    const raiz = arnes || require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'tycon-config.js')).RAIZ_ARNES;
    const propia = HR.resolverRemoto(raiz).id;
    ids = [propia, ...((HR.declaradas() || {}).ids || [])].filter(Boolean);
  } catch (_) { ids = []; }
  if (!HR || !ids.length) return () => false;
  // el origen anotado al firmar vale sólo como dirección: una carpeta (un origen local) se podría reapuntar después
  const esIdDelArnes = (url) => { const id = HR.identidadRemoto(url); return !!id && ids.some((x) => HR.mismaIdentidad(x, id)); };
  // a dónde empuja de verdad (`pushurl`, `pushInsteadOf`): una dirección de empuje que no es del arnés no exime
  const empujaAlArnes = (f) => {
    const dir = path.dirname(String(f));
    const { gitOrThrow } = require('./path-resolver.js');
    const raiz = gitOrThrow(dir, ['rev-parse', '--show-toplevel'], { env: ambienteGit(), timeout: 'none' }).trim();
    const urls = gitOrThrow(raiz, ['remote', 'get-url', '--push', '--all', 'origin'], { env: ambienteGit(), timeout: 'none' }).split('\n').map((s) => s.trim()).filter(Boolean);
    return urls.length > 0 && urls.every(esIdDelArnes);
  };
  const anotadoEsDelArnes = (f) => {
    // la base del repo más adentro: un producto metido en la carpeta del arnés no hereda la base del arnés
    const { insideOf } = require('./path-resolver.js');
    const clave = Object.keys(bases || {}).filter((k) => insideOf(k, { strict: true })(String(f))).sort((x, y) => y.length - x.length)[0];
    const origen = clave && bases[clave] ? bases[clave].origen : null;
    if (typeof origen !== 'string' || !origen) return false;
    const id = HR.identidadRemoto(origen);
    return !!id && ids.some((x) => HR.mismaIdentidad(x, id));
  };
  return (f) => {
    try {
      const j = HR.juzgarRuta(f, { identidades: ids });
      return j.arnes === true && j.por === 'remoto' && anotadoEsDelArnes(f) && empujaAlArnes(f);
    } catch (_) { return false; }
  };
}

function pruebasDelArnesEnLaCI({ home, arnes } = {}) {
  try {
    const TC = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'tycon-config.js'));
    const raiz = arnes || TC.RAIZ_ARNES;
    const delArbol = TC.perfilDelArbol(raiz).ruta;
    const c = TC.cargar({ env: {}, ...(home ? { home } : {}), arnes: raiz });
    // la ruta se compara resuelta (un enlace no la disfraza); la clave mal escrita cuenta venga de donde venga
    const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(String(p || '')); } };
    const malo = c.errores.some((e) => e.clave === 'short_path' || e.clave === 'short_path.harness_tests'
      || (e.clave === null && real(e.archivo) === real(delArbol)));
    if (malo) return false;
    const v = c.valores && c.valores.short_path ? c.valores.short_path.harness_tests : undefined;
    return v === undefined || v === null || v === 'ci';
  } catch (_) {
    return false;
  }
}
function textoFaltanLasPruebas({ porque = 'no hay una corrida de pruebas', archivos = [], comando = null, repo = null, harness = false, cero = false } = {}) {
  const marker = require('./story-gate.js').MARKER_JS;
  const tope = require('./story-gate.js').TOPE_DE_NOMBRES;
  // una corrida que no corrió ninguna prueba da lo mismo si se repite: en un producto, la salida es el comando del dev
  const otraCorrida = cero && !harness;
  return [
    `🔒 GUARDAR: faltan las pruebas${repo ? ` de ${repo}` : ''}. Este camino corto cambió código${repo ? ` en ${repo}` : ''} y ${porque} en verde sobre lo que se guarda:`,
    ...archivos.slice(0, tope).map((f) => `   · ${f}`),
    otraCorrida
      ? '  Repetir esa corrida da lo mismo. Sumá una prueba que pase por lo que cambiaste, o corré todas las pruebas del proyecto con su comando, que guarda (con un modo de trabajo, queda anotado «sin medir»):'
      : '  Corré vos las pruebas con el arnés, que anota el resultado, y guardá de nuevo:',
    `   node ${marker} adhoc test${repo ? ` --repo ${repo}` : ''} -- ${harness ? PRUEBAS_DEL_ARNES
      : otraCorrida ? '<el comando de todas las pruebas del proyecto, por ejemplo dotnet test o npm test>' : (comando || '<el comando de las pruebas>')}`,
    ...(harness ? ['  Son las pruebas de lo tocado (las suites que nombran lo que cambiaste); el resto de las pruebas lo corre la CI del pedido.'] : []),
    '  Si cambiás código después, la corrida se vence y hay que repetirla.',
  ].join('\n');
}

/**
 * La rama principal de un repo: la que el remoto dice por defecto; sin poder leerla, `main` y `master`, con aviso.
 * `{ ramas, aviso }`.
 */
function ramasPrincipales(dir) {
  // la misma lectura de la rama del remoto que el camino corto (adhoc-base.js `ramaPrincipal`): su `remota`
  let remota = null;
  try { remota = require('./adhoc-base.js').ramaPrincipal(dir).remota; } catch (_) { remota = null; }
  if (remota) return { ramas: [remota], aviso: null };
  return { ramas: ['main', 'master'], aviso: `no pude leer la rama principal del remoto en ${dir}: cuento como principales main y master` };
}

/**
 * Un carril con lista que pasó el tope (la marca `sobreCupo`) no guarda en la rama principal de un repo: «creá una rama».
 * En otra rama guarda con sus pruebas, como todo. Sin la marca, esta regla no mira la rama. `{ texto }` o null.
 */
/**
 * A dónde empuja un `git push` sin rama escrita, según la configuración de git: `{ rama }` (la de arriba con
 * `push.default=upstream`), `{ todas: '<por qué>' }` cuando puede empujar más de una rama (`matching`, `remote.<n>.mirror`,
 * `remote.<n>.push`), o null (la rama de ahora). Lo que no se puede leer cuenta como todas: sin saber, no guarda.
 */
function destinoPorConfiguracion(dir, remotoEscrito, actual) {
  const leer = (clave) => {
    const r = askGit(dir, ['config', '--get', clave]);
    if (r.status === 0) return r.stdout.trim();
    if (r.status === 1) return null;
    throw new Error(`git config --get ${clave} salió con ${r.status}`);
  };
  try {
    const remoto = remotoEscrito || leer(`branch.${actual}.pushRemote`) || leer('remote.pushDefault') || leer(`branch.${actual}.remote`) || 'origin';
    if (/^(true|yes|on|1)$/i.test(leer(`remote.${remoto}.mirror`) || '')) return { todas: `remote.${remoto}.mirror` };
    if (leer(`remote.${remoto}.push`)) return { todas: `remote.${remoto}.push` };
    const modo = (leer('push.default') || 'simple').toLowerCase();
    if (modo === 'matching') return { todas: 'push.default=matching' };
    if (modo === 'upstream' || modo === 'tracking') {
      const arriba = leer(`branch.${actual}.merge`);
      return arriba ? { rama: arriba.replace(/^refs\/heads\//, '') } : null;
    }
    return null;
  } catch (e) {
    return { todas: `no pude leer la configuración de git (${e.message})` };
  }
}

function frenoDeLaRama(a, sid, home, cs, { registrar = true } = {}) {
  if (!a || !a.sobreCupo || !Array.isArray(a.allowedFiles)) return null;
  for (let c of cs) {
    if (c.tipo !== 'commit' && c.tipo !== 'push') continue;
    let actual = null;
    let falla = null;
    try { actual = require('./path-resolver.js').gitOrThrow(String(c.dir), ['rev-parse', '--abbrev-ref', 'HEAD'], { env: ambienteGit(), timeout: 'none' }).trim(); } catch (e) { falla = e; }
    // `git push origin HEAD:main` empuja a main; `git push origin HEAD`, a la de ahora; sin rama escrita, a la que elige la
    // configuración de git (que puede ser main, o todas)
    const pedida = c.tipo === 'push' && c.rama ? String(c.rama).replace(/^.*:/, '').replace(/^refs\/heads\//, '') : null;
    const porConfig = c.tipo === 'push' && !c.rama && actual ? destinoPorConfiguracion(c.dir, c.remoto, actual) : null;
    if (porConfig && porConfig.todas) c = { ...c, rama: `todas las ramas (${porConfig.todas})` };
    const destino = pedida && pedida !== 'HEAD' ? pedida : (porConfig && porConfig.rama) || actual;
    // sin saber la rama no se sabe si es la principal: sin medir no guarda. Una escrita con una variable tampoco se sabe
    if (destino && /[$`]/.test(destino)) {
      const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
      if (registrar) require('./story-gate-io.js').appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `rama del camino corto escrita con una variable en ${c.dir}` });
      return { texto: `🔒 GUARDAR: no sé en qué rama guarda este camino corto: «${destino}» está escrita con una variable. Escribí la rama con su nombre y repetí el comando.` };
    }
    if (!destino && falla) {
      const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
      if (registrar) require('./story-gate-io.js').appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `rama del camino corto sin medir en ${c.dir}` });
      return { texto: `🔒 GUARDAR: no pude saber en qué rama guarda este camino corto (${c.dir}): git no contestó. Sin medir no guarda: arreglá eso y repetí el comando.` };
    }
    if (!destino) continue;
    const { ramas, aviso } = ramasPrincipales(c.dir);
    // `--all`, `--mirror` o `--branches` empujan todas las ramas, también la principal
    const todas = /^todas las ramas/.test(String(c.rama || ''));
    if (!todas && !ramas.includes(destino)) continue;
    const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
    if (aviso && registrar) {
      process.stderr.write(`⚠️  ${aviso}\n`);
      require('./story-gate-io.js').appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'unknown', reason: aviso });
    }
    const principal = todas ? (ramas[0] || 'main') : destino;
    if (registrar) require('./story-gate-io.js').appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `camino corto sobre cupo en la rama principal (${todas ? 'todas las ramas' : destino})` });
    return { texto: textoCreaUnaRama({ rama: principal, repo: c.dir }) };
  }
  return null;
}

/** «Creá una rama»: lo mismo en los dos perfiles. */
function textoCreaUnaRama({ rama = 'main', repo = '' } = {}) {
  return [
    `🔒 GUARDAR: creá una rama. Este camino corto pasó el tope de archivos, y su código no se guarda en la rama principal (${rama})${repo ? ` de ${repo}` : ''}.`,
    '  Creá vos una rama y guardá ahí, con las pruebas en verde:',
    '   git switch -c <nombre>',
    '  Si esta carpeta es la copia compartida del repo (de ella cuelgan worktrees de trabajo), la rama va en un worktree',
    '  propio, no ahí: los pasos para llevar lo que está sin commitear, en guides/git-worktrees.md §«La copia compartida».',
    '  Cómo seguir: creá la rama y volvé a guardar ahí.',
  ].join('\n');
}

/** El freno de la lista al guardar, en los dos perfiles: en un producto aprueba el dev, y no nombra la delegación. */
function textoFueraDeLaLista({ harness = true, archivos = [], copia = null } = {}) {
  // lo de otra carpeta que la de la sesión: ahí `git restore` sin firma no pasa (borraría lo que otra sesión no guardó),
  // y decirlo como salida mandaba a un comando que frena (T-1519)
  const deOtraCopia = (() => {
    if (!copia) return [];
    try {
      const LISTA = require('./adhoc-list.js');
      const propia = LISTA.raizDe(LISTA.sinEnlaces(copia));
      return propia ? [...new Set(archivos.map((f) => LISTA.raizDe(f)).filter((r) => r && r !== propia))] : [];
    } catch (_) { return []; }
  })();
  const ajenos = deOtraCopia.length
    ? `\n  Los de ${deOtraCopia.slice(0, 3).join(', ')} están en otra carpeta que la de esta sesión: ahí el \`git restore\` sin firma no vale.\n` +
      '  Si son de otro repo, su arreglo se pide desde una sesión parada en ese repo (o en la lista como <Nombre>/<ruta>, si es un\n' +
      '  repo hermano); si no son de este arreglo, los devuelve quien los cambió, desde su carpeta.'
    : '';
  const tope = require('./story-gate.js').TOPE_DE_NOMBRES;
  const nombres = archivos.slice(0, tope).map((f) => `   · ${f}`).join('\n');
  const salida = harness
    ? '  Sacalos del cambio, o ampliá la lista con «marker.js adhoc set»: vuelve a pedir el sí de una persona, y por delegación la lista nueva contiene entera la firmada.'
    : '  Sacalos del cambio, o pedile al dev que amplíe la lista: con su sí, corré «marker.js adhoc set» con la lista nueva, solo; lo aprueba él en la ventana o el cuadro, como al abrir.';
  // sacarlos del cambio no pide firma: devolver a la base lo que una prueba regrabó pasa el carril aunque no esté en la
  // lista (T-1294), y sin decirlo la sesión cerraba el carril y pedía otro (T-1342)
  const sacar = '  Para sacar del cambio lo que no es tuyo (lo que regrabó una prueba, por ejemplo): `git restore -- <ruta o carpeta>`,\n' +
    '  corrido solo, sin otros comandos en la línea. El camino corto deja volver al último commit aunque no esté en la lista,\n' +
    '  sin otra firma. Si lo preparaste con `git add`, `git restore --staged --worktree -- <ruta>`. Un archivo nuevo (sin\n' +
    '  seguir por git, o preparado sin estar en el último commit) no tiene a dónde volver: se borra o se mueve fuera de la copia.';
  return `🔒 GUARDAR: no guarda. Estos archivos cambiaron y no están en la lista del camino corto:\n${nombres}\n${salida}\n${sacar}${ajenos}\n  Cómo seguir: sacá esos archivos del cambio, o ampliá la lista como dice arriba.`;
}

// ── la pantalla del camino rápido ───────────────────────────────────────────────────────────────────────────────────

/**
 * Un carril que toca una pantalla no guarda sin su maqueta aprobada y una captura posterior al último cambio: `{ texto }`.
 * Con las tres, `{ mostrar }`: las dos rutas para la ventana. Sin pantalla, null. Sin medir no hay verde: tampoco guarda.
 * `registrar`: lo que frena o pasa queda en el registro sólo en la vuelta que decide. `medida`: la de esta vuelta.
 */
function frenoDePantalla(a, sid, home, repos, { registrar = true, medida } = {}) {
  const io = require('./story-gate-io.js');
  const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
  let r;
  try { r = require('./adhoc-screen.js').revisar(a, repos, medida); } catch (e) { r = { sinMedir: e.message }; }
  if (r.sinMedir) {
    if (registrar) io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `pantalla del carril sin medir: ${r.sinMedir}` });
    if (r.deLaMaqueta) return { texto: `🔒 GUARDAR: no pude comparar la pantalla con su maqueta (${r.sinMedir}). Sin medir no guarda.` };
    return { texto: `🔒 GUARDAR: no pude medir si este camino rápido toca una pantalla (${r.sinMedir}). Sin medir no guarda: arreglá eso y repetí el comando.` };
  }
  // los avisos de lo que se midió con menos ya los dio el freno del tope, que mide lo mismo
  if (!r.pantallas.length) return null;
  if (!r.faltan.length) {
    if (registrar) for (const reason of r.registro || []) io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'ok', reason });
    return { mostrar: r.mostrar };
  }
  if (registrar && r.textosQueFaltan) io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `faltan ${r.textosQueFaltan.total} textos de la maqueta` });
  return { texto: textoDeLaMaqueta(r) };
}

/**
 * El texto del freno de pantalla cuando falta algo de la maqueta: los textos que no aparecen (`textosQueFaltan`) o la
 * maqueta, su ok y la captura. Aprobar la maqueta es una firma: se imprime con la ruta absoluta (signatureCommand).
 */
function textoDeLaMaqueta(r) {
  const gate = require('./story-gate.js');
  const { homePath, signatureCommand } = require('./home-command.js');
  const marker = gate.MARKER_JS;
  const aprobar = `${signatureCommand(gate.MARKER_REL)} adhoc set '{"reason":"<el motivo>","mockup":"<ruta>","mockupApproved":"<quién la aprobó y por qué vía>"}'`;
  if (r.textosQueFaltan) {
    return [
      `🔒 GUARDAR: este camino corto toca una pantalla (${r.pantallas[0]}) y le faltan ${r.textosQueFaltan.total} texto(s) de su maqueta aprobada:`,
      ...r.faltan.map((f) => `  · ${f}`),
      '  Se completa de una de estas tres formas:',
      '   1. Corregí la pantalla, para que diga ese texto.',
      `   2. Si lo que cambió es la maqueta: mostrásela a la persona y, con su aprobación, corré esto solo (la ventana o el cuadro le piden el sí), con quién la aprobó y por qué vía: ${aprobar}`,
      `   3. Declará la diferencia en ${r.textosQueFaltan.diferencias}, con un renglón \`- «<texto>» — differs: <por qué>\`. Si no se puede comparar: \`mockup-compare: no — <motivo>\`.`,
      '  Se comparan los textos, no el dibujo: un texto que ya existe en otra pantalla del repo pasa.',
    ].join('\n');
  }
  const mockup = homePath(gate.MARKER_REL.replace(/marker\.js$/, 'mockup.js'));
  return [
    `🔒 GUARDAR: este camino rápido toca una pantalla (${r.pantallas[0]}) y le falta:`,
    ...r.faltan.map((f) => `  · ${f}`),
    '  Cómo se completa, en este orden:',
    `   1. La maqueta: node ${mockup} render --data <modelo.json> --out <ruta> (la forma del modelo: node ${mockup} schema).`,
    `   2. Mostrásela a la persona y, con su ok: ${aprobar}`,
    `   3. Con la pantalla ya construida, la captura: node ${marker} adhoc capture <ruta de la imagen>`,
    '  Un cambio de código después de la captura la vence.',
  ].join('\n');
}

// ── de dónde salen los datos y quién los ve ─────────────────────────────────────────────────────────────────────────

/**
 * Un carril cuyo cambio trae una señal fuerte (una llamada a un proceso, un chequeo de rol, la autorización de un
 * endpoint: las declara el paquete del stack) no guarda: `{ texto, huella }`. Lo levanta sólo el click del dueño sobre esa
 * huella (`datosPermitido`, de `marker.js adhoc allow-data-change`). Con sólo señales débiles, `{ mostrar }`: una línea
 * para la ventana. Sin señales, null. Sin medir no guarda. El freno queda anotado en el carril (`frenoDatos`, con los repos
 * que midió): de ahí lo leen el comando que pide el click y su cuadro. `opciones.cargar` y `opciones.medir` se pasan en las pruebas.
 * `registrar`: el freno, sus avisos y `frenoDatos` quedan escritos sólo en la vuelta que decide. `medida`: la de esta vuelta.
 */
function frenoDeDatos(a, sid, home, repos, { sinSeguir = false, cargar, medir, registrar = true, medida, numero = sid } = {}) {
  const io = require('./story-gate-io.js');
  const ss = require('./source-signals.js');
  const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
  const avisar = (m) => { if (registrar) avisarSinMedir(m, sid, home); };
  let r;
  try {
    // la vuelta que registra vuelve a mirar la misma medida: la búsqueda (cinco git por repo) y los avisos de cargar las
    // señales se recuerdan con ella (T-1212); los avisos salen igual, en la vuelta que registra
    const buscar = () => {
      const avisosDeCargar = [];
      const guardar = (m) => avisosDeCargar.push(m);
      const deCargar = new Map();
      const senalesRecordadas = (repo) => {
        if (!deCargar.has(repo)) {
          const c = (cargar || ss.cargar)({ repo });
          for (const m of c.avisos) guardar(m);
          deCargar.set(repo, c.senales);
        }
        return deCargar.get(repo);
      };
      return { r: (medir || ss.buscar)(a, senalesRecordadas, { repos, sinSeguir, medida }), avisosDeCargar };
    };
    const clave = JSON.stringify(['datos', repos, sinSeguir, a.allowedFiles || null, a.files || null, a.rutas || null, a.bases || null]);
    const hecho = medida && !cargar && !medir ? require('./adhoc-base.js').deLaDecision(medida, clave, buscar) : buscar();
    for (const m of hecho.avisosDeCargar) avisar(m);
    r = hecho.r;
  } catch (e) { r = { hallazgos: [], avisos: [], fallas: [e.message] }; }
  if (r.fallas.length) {
    if (registrar) io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `datos del carril sin medir: ${r.fallas[0]}` });
    return { texto: `🔒 GUARDAR: no pude medir si este camino corto cambia de dónde sale un dato o quién lo ve (${r.fallas[0]}). Sin medir no guarda: arreglá eso y repetí el comando.` };
  }
  for (const m of r.avisos) avisar(m);
  // las señales primero y después «sin detector», de todos los repos: el mensaje nombra la señal si hay una
  const fuertes = [...r.hallazgos.filter((h) => h.strength === 'strong' && h.id !== ss.SIN_DETECTOR), ...r.hallazgos.filter((h) => h.strength === 'strong' && h.id === ss.SIN_DETECTOR)];
  const debiles = r.hallazgos.filter((h) => h.strength !== 'strong');
  const mostrar = debiles.length ? `Aviso: el nombre de ${[...new Set(debiles.map((h) => h.file))].slice(0, 3).join(', ')} habla de roles o permisos; mirá que el cambio no toque quién ve qué.` : null;
  if (!fuertes.length) return mostrar ? { mostrar } : null;
  const huella = ss.huella(fuertes);
  if (a.datosPermitido && a.datosPermitido.huella === huella) {
    if (registrar) io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'ok', reason: `datos del carril: los dejó pasar una persona (${huella})` });
    return mostrar ? { mostrar } : null;
  }
  if (!registrar) return { huella, texto: 'frenaría' };
  io.writeAdhoc(dir, numero, { ...a, frenoDatos: { huella, hallazgos: fuertes.slice(0, 20), repos, at: new Date().toISOString() } });
  io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `camino corto que cambia de dónde sale un dato o quién lo ve: ${ss.descripcion(fuertes[0])}`, huella });
  // es el comando de una firma: con la ruta entera, como la maqueta, porque la forma de la firma exige un literal (con
  // `$HOME` el freno de la consola la niega después)
  const marker = require('./home-command.js').signatureCommand(require('./story-gate.js').MARKER_REL);
  const mas = fuertes.length > 1 ? `; y ${fuertes.length - 1} más` : '';
  // con más de un carril, el comando nombra la copia del carril donde quedó el freno (desde otra carpeta no lo encuentra)
  const copia = copiaDelCarrilParaElComando(io, dir, sid, a);
  const pedir = `   ${marker} adhoc allow-data-change${copia ? ` --repo ${citar(copia)}` : ''} --changed "<qué cambió, en una frase>" --recommends <pasar|historia|descartar> --why "<por qué>"`;
  // sin detector para esa tecnología (@story-9.3): no se sabe si toca datos, y sin medir decide una persona
  if (fuertes[0].id === ss.SIN_DETECTOR) {
    return { huella, texto: [
      `🔴 No guardo: no tengo cómo medir si esto cambia de dónde sale un dato o quién lo ve (${ss.descripcion(fuertes[0])}${mas}).`,
      '   Ningún paquete activo trae un detector para esa tecnología: no medido no es limpio. Si toca quién ve qué dato, va por historia.',
      '   Si no lo toca, lo decide una persona con un click: pedíselo a la coordinadora con',
      pedir,
    ].join('\n') };
  }
  return { huella, texto: [
    `🔴 No guardo: esto cambia de dónde sale un dato o quién lo ve (${ss.descripcion(fuertes[0])}${mas}).`,
    `   Eso no es camino corto: va por historia, aunque sea corta. Ante la duda, historia.${a.datos === 'sin-cambio' ? ` Abriste el carril y declaraste que no («datos: sin-cambio»), y el cambio trae ${fuertes[0].says}.` : ''}`,
    '   Si creés que es un falso positivo, lo decide una persona con un click: pedíselo a la coordinadora con',
    pedir,
  ].join('\n') };
}

/**
 * La copia del carril `a` para nombrar en un comando que destraba un freno (`--repo <copia>`), sólo si la sesión lleva
 * más de un carril: con uno, el comando lo encuentra desde cualquier carpeta, como siempre. Si no, null.
 */
function copiaDelCarrilParaElComando(io, dir, sid, a) {
  if (!a || io.carrilesQueLleva(dir, sid).carriles.length < 2) return null;
  return a.cwd || (io.copiaPrincipal(a) || {}).real || null;
}

// ── el camino rápido de riesgo alto ─────────────────────────────────────────────────────────────────────────────────

/**
 * El nombre de la regla que pide los revisores y el pase, el mismo que ve la corrida: «Secretos», «Base de datos». Sale
 * de lo que anotó `adhoc test` en el carril (`reglas.nombres`, de rule-check.js), del renglón de ese archivo; así el
 * freno no carga las reglas. Sin nombre, el id del riesgo de hoy: el freno frena igual.
 */
/** Los nombres de las reglas que dejó la última prueba del carril; los de una prueba anterior pueden ser de otro código. */
function nombresVigentes(a) {
  const reglas = a && a.reglas;
  return reglas && Array.isArray(reglas.nombres) && reglas.huella && a.pruebas && reglas.huella === a.pruebas.huella ? reglas.nombres : [];
}

function nombreDeLaRegla(regla, archivo, nombresDelCarril = []) {
  const { samePath } = require('./path-resolver.js');
  const nombres = [...new Set((Array.isArray(nombresDelCarril) ? nombresDelCarril : [])
    .filter((n) => n && n.nombre && n.archivo && n.repo && samePath(path.resolve(n.repo, n.archivo), archivo))
    // el nombre de una regla de la organización es texto libre: en un renglón y recortado
    .map((n) => { const t = String(n.nombre).replace(/\s+/g, ' ').trim(); const letras = Array.from(t); return letras.length > 80 ? `${letras.slice(0, 79).join('')}…` : t; }))];
  return nombres.length ? nombres.map((n) => `«${n}»`).join(' y ') : `«${regla}»`;
}

/**
 * El texto del freno cuando faltan los revisores y el pase, en los dos perfiles: en un producto lo lee el dev («vos») y
 * no nombra las piezas de la capa de mantenimiento; en el arnés dice «constancia», que es lo que se escribe.
 */
function textoFaltanRevisoresYPase({ harness, regla, archivo, motivo = null, choques = null, porque = [], nombres = [] }) {
  const gate = require('./story-gate.js');
  const marker = gate.MARKER_JS;
  const pipeline = require('./home-command.js').homePath(gate.MARKER_REL.replace(/marker\.js$/, 'pipeline.js'));
  // lo que no se pudo medir no es una regla: se dice como tal, con su motivo
  const que = regla === 'no-pude-saber'
    ? `lo que no se pudo medir${motivo ? ` (${String(motivo).replace(/^no pude saber:\s*/, '')})` : ''}`
    : `la regla ${nombreDeLaRegla(regla, archivo, nombres)}, por ${archivo}`;
  // lo único que vence las constancias es un choque con main resuelto a mano: se revisa sólo lo resuelto (T-883)
  if (choques && choques.length) {
    const lista = require('./adhoc-base.js').choquesEnTexto(choques);
    return [
      `🔒 GUARDAR: falta revisar el choque con main resuelto a mano. Este camino rápido toca lo que pide ${que}.`,
      `  Lo revisado sigue valiendo; lo único que nadie vio es lo resuelto: ${lista}.`,
      `   node ${pipeline} advisors --adhoc --conflict   → lanzá los revisores que devuelve, mirando esos renglones; después: node ${pipeline} check-count --adhoc`,
      harness ? '  Esa vuelta renueva las constancias de los revisores y del pase. No hace falta volver a correr el pase.'
        : '  El arnés anota esa vuelta como la revisión de lo que cambió. No hace falta volver a correr el pase.',
    ].join('\n');
  }
  // las constancias que hay y por qué no valen (T-2136), y el orden de un arreglo del pase, que nadie decía
  const noValen = porque.map((p) => `  Hay constancia de ${p.quien === 'pase' ? 'el pase' : 'los revisores'} y no la reconozco: ${p.motivo}.`);
  const orden = harness
    ? '  Si el pase encontró algo: arreglalo, sumá su prueba y recién después anotá el resultado; anotar antes de arreglar vence la constancia y pide el pase otra vez.'
    : '  Si el pase encontró algo: arreglalo, sumá su prueba y recién después anotá el resultado; si anotás antes, el arreglo te hace repetir el pase.';
  return (harness ? [
    `🔒 GUARDAR: faltan los revisores y el pase. Los pide ${que}.`,
    ...noValen,
    '  Antes de guardar corren los revisores y el pase adversarial sobre el diff del camino rápido contra su base, y quedan',
    '  sus dos constancias en el registro del carril (sin ok firmado: con las dos, guardar sigue como siempre).',
    '   0. Primero la revisión de Fable (el agente tycon-single-review con el modelo Fable), y lo que pida se arregla ahora:',
    '      un arreglo hecho después de las constancias las vence.',
    `   1. node ${pipeline} advisors --adhoc     → lanzá los revisores que devuelve; después: node ${pipeline} check-count --adhoc`,
    `   2. node ${pipeline} deep-review-gate --adhoc → si corre, el pase; después: node ${marker} mark-adversarial-result <N> --adhoc --result <archivo>`,
    orden,
    '  Un cambio de código después de las constancias las vence. Si no lo abrió una persona, este camino rápido no se',
    '  delega: pedíselo a una persona, o escribí la historia que lo lleva.',
  ] : [
    `🔒 GUARDAR: faltan los revisores y el pase. Los pide ${que}.`,
    ...noValen,
    '  Antes de guardar, corré vos los revisores y el pase adversarial sobre lo que cambió; el arnés anota que corrieron',
    '  y después guardás como siempre, con tu sí.',
    `   1. node ${pipeline} advisors --adhoc     → lanzá los revisores que devuelve; después: node ${pipeline} check-count --adhoc`,
    `   2. node ${pipeline} deep-review-gate --adhoc → si corre, el pase; después: node ${marker} mark-adversarial-result <N> --adhoc --result <archivo>`,
    orden,
    '  Si cambiás código después, vas a tener que correrlos de nuevo.',
  ]).join('\n');
}

// Lo que no se pudo medir: se dice en pantalla y queda en el registro.
function avisarSinMedir(texto, sid, home) {
  process.stderr.write(`⚠️  ${texto}\n`);
  const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
  require('./story-gate-io.js').appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'unknown', reason: texto });
}

// El carril con `main` traído otra vez, avisando los repos donde no se pudo.
function basesAlDia(a, sid, home) {
  const r = require('./adhoc-base.js').conBasesAlDia(a);
  for (const aviso of r.avisos) avisarSinMedir(aviso, sid, home);
  return r;
}

/**
 * Un carril de riesgo alto no guarda sin las dos constancias vigentes: `{ texto }` o null. Marca el carril si lo que se
 * guarda trae una ruta de riesgo alto que la herramienta no vio: la marca no entra a `rutas` (la puso el freno, no una
 * edición) y su repo queda con su base, así la huella y los revisores lo miden. Vigente = la huella de los archivos de
 * código del carril es la de cada constancia. Antes de frenar, quien lo llama trae `main` una vez y vuelve a medir: la
 * marca que ya no tiene de qué agarrarse se levanta (y su ruta sale de `rutas` si una edición no la anotó), y traer `main`
 * a la rama no vence las constancias si lo propio no cambió. Sin medir no hay verde.
 *
 * `opciones`: `medida` (la de esta vuelta, con los repos del carril y los del comando), `alDia` (los repos con `main` recién
 * traído en esta vuelta), `registrar` (en false sólo dice si frenaría, sin escribir nada). Llamado suelto, sin medida,
 * mide, trae `main` y vuelve a medir por su cuenta.
 */
function frenoDelRiesgo(a, sid, home, reposDelComando = [], { medida, alDia = [], registrar = true, numero = sid, sinSeguir = true } = {}) {
  // el arreglo de un rojo de CI no pide revisores ni pase: lo sensible no entra en su lista (lib/ci-red-lane.js), y lo
  // frena el control que había fallado
  if (a && a.ciRojo) return null;
  const base = require('./adhoc-base.js');
  if (!medida) {
    const medir = (carril) => base.medirLoPropio(carril, { repos: reposDelComando });
    if (!decidirRiesgo(a, sid, home, { medida: medir(a), alDia: [], registrar: false, numero, sinSeguir })) return null;
    const b = basesAlDia(a, sid, home);
    return decidirRiesgo(b.adhoc, sid, home, { medida: medir(b.adhoc), alDia: b.alDia, registrar: true, numero, sinSeguir });
  }
  return decidirRiesgo(a, sid, home, { medida, alDia, registrar, numero, sinSeguir });
}
/**
 * Lo que pide el modo de trabajo del carril (mode-owed.js): `{ texto }` si falta algo, `{ mostrar }` si sólo hay que decir
 * qué trae el modo que sin historia no corre, o null. No mira la suspensión del perfil. Sin medir no hay verde.
 */
function frenoDelModo(a, sid, home, { medida, registrar }) {
  const anotar = (o) => {
    if (registrar) require('./story-gate-io.js').appendLog(path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home))), 'gates.log', sid, { name: 'save-brake', status: 'blocked', ...o });
  };
  try {
    const M = require('./mode-owed.js');
    // lo que suma una regla propia queda anotado con su regla, como en una historia: de ahí lo dice el pedido
    const d = M.debe(a, medida);
    for (const r of (d && d.reglas) || []) {
      anotar({ name: 'rule-added', status: 'ok', repo: r.repo, rama: gitEn(r.repo, ['rev-parse', '--abbrev-ref', 'HEAD']), tanda: null, step: 'guardar', paso: r.paso, regla: r.regla,
        archivo: r.archivo, renglon: r.texto });
    }
    const f = M.freno(a, medida, d);
    if (f) {
      anotar({ reason: `falta lo que pide el modo de trabajo: ${f.faltan.map((x) => x.nombre).join(', ')}`, modo: f.id });
      return { texto: f.texto };
    }
    const mostrar = M.aviso(a, d);
    return mostrar ? { mostrar } : null;
  } catch (e) {
    anotar({ reason: `lo que pide el modo de trabajo, sin medir: ${e.message}` });
    return { texto: `🔒 GUARDAR: no pude medir si está hecho lo que pide el modo de trabajo de este camino corto (${e.message}). Sin medir no guarda: arreglá eso y repetí el comando.` };
  }
}
/**
 * La suspensión del perfil del equipo (scripts/lib/suspension.js, T-1257), si rige en todos los `repos` medidos del
 * carril: `{ hasta }`, o null. Un repo fuera de su lista, sin repos, o sin poder leer el perfil o la biblioteca: no rige,
 * y el riesgo alto pide sus revisores y su pase como siempre. Se lee una vez por decisión.
 */
function suspensionDelCarril(repos) {
  if (!Array.isArray(repos) || !repos.length) return null;
  const base = require('./adhoc-base.js');
  let S;
  try { S = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'who-signs.js')).modo; } catch (_) { return null; }
  const susp = base.deLaDecision(null, 'suspension', () => S.suspension());
  if (!susp || !susp.activa) return null;
  const rige = (repo) => base.deLaDecision(null, `suspension\0${repo}`, () => S.rigeEn(susp, repo));
  return repos.every(rige) ? { hasta: susp.hasta } : null;
}
/**
 * ¿La suspensión cubre el riesgo de regla `regla` sobre `archivos` (suspension.js, `cubreElRiesgo`)? Sin poder cargar la
 * biblioteca, no: el riesgo alto pide sus revisores y su pase como siempre.
 */
function cubreLaSuspension(regla, archivos) {
  try { return require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'who-signs.js')).modo.cubreElRiesgo(regla, archivos || []); } catch (_) { return false; }
}
/**
 * ¿Lo que sale va al `origin` del repo, el que nombra la suspensión? El pedido, sí; el empuje, si nombra `origin`, o si
 * sin nombrarlo su destino (`@{push}`) es de `origin`. Otro remoto, una dirección o lo que git no contesta: no.
 */
function vaAOrigin(c, repo) {
  if (c.tipo === 'pr') return true;
  if (c.remoto) return c.remoto === 'origin';
  const destino = gitEn(repo, ['rev-parse', '--abbrev-ref', '@{push}']);
  return typeof destino === 'string' && destino.trim().startsWith('origin/');
}
function decidirRiesgo(a, sid, home, { medida: m, alDia, registrar, numero = sid, sinSeguir = true }) {
  const io = require('./story-gate-io.js');
  const base = require('./adhoc-base.js');
  const dir = path.dirname(path.dirname(require('./open-runs.js').markerPath(sid, home)));
  let marca = a.riesgoAlto || null;
  // si la ruta de riesgo alto que frena es del propio comando (un repo que el carril no mide): ese guardado no se ofrece
  // al click del guardado ajeno
  let rutaPropia = false;
  // los archivos del choque, cuando es lo único que vence las constancias (lo mide `soloChoques` antes de frenar)
  let choques;
  // por qué no vale cada constancia que hay: `[{ quien, motivo }]`
  let porque = [];
  try {
    const vigentes = (carril) => {
      const huella = base.huellaDelCarril(carril, m);
      // una huella medida con git caído no confirma nada: las constancias no valen contra ella. Con otra huella, la
      // constancia con sello sigue valiendo si lo cambiado no la vence: main traído sin choque, comentarios, pruebas
      // (adhoc-base.js `constanciaVigente`)
      const vigente = (c) => base.constanciaVigente(c, carril, m, { huella });
      return vigente(carril.revisores) && vigente(carril.pase);
    };
    // las dos constancias valen salvo por un choque con main resuelto a mano: el texto pide la vuelta de choque, no la
    // entera (T-883). Los archivos del choque, o null si alguna la vence otra cosa o falta
    const soloChoques = (carril) => {
      const huella = base.huellaDelCarril(carril, m);
      const e = [carril.revisores, carril.pase].map((c) => base.estadoDeLaConstancia(c, carril, m, { huella }));
      // un pase salteado que vence no se renueva con la vuelta de choque: su firma es de lo que vio
      if (!e.every((x) => x.vigente || x.choques) || (!e[1].vigente && carril.pase.salteado)) return null;
      const todos = e.flatMap((x) => x.choques || []);
      return todos.length ? todos.filter((c, i) => todos.findIndex((x) => x.repo === c.repo && x.f === c.f) === i) : null;
    };
    // una rama apilada medida desde la punta revisada de su base queda anotada: la rama, el pedido y la punta (T-1357)
    if (registrar) {
      for (const repo of Object.keys(m.porRepo || {})) {
        const ap = m.porRepo[repo].base && m.porRepo[repo].base.apilada;
        if (ap) io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'ok', reason: `rama apilada: en ${repo} se mide desde la punta ${String(ap.punta).slice(0, 12)} de ${ap.rama} (pedido #${ap.pedido}), con revisores y pase en esta máquina`, repo, rama: ap.rama, pedido: ap.pedido, punta: ap.punta });
      }
    }
    // lo que mide el riesgo: las dos rutas de cada cambio, lo anotado y lo que git no sigue que es del carril o que el
    // comando puede subir, en cada repo medido
    const porRepo = base.rutasDe(m, a, { como: 'riesgo', sinSeguir });
    // con lista, un repo medido que no es de ella (un comando que no se lee entero lo trae) es ajeno: su riesgo alto no
    // marca el carril ni lo suma a sus bases, y frena con su texto, sin el click del guardado ajeno (@story-10.34)
    const lista = base.reposDeLaLista(a);
    // un repo que mueve la rama del carril (T-985) es del carril, como lo cuenta quien decide los repos del guardado
    const esAjeno = lista && lista.repos.length
      ? (repo) => !lista.repos.some((r) => r === repo || base.mismoRepo(r, repo)) && !lista.repos.some((r) => mismaRamaQueElCarril(repo, r))
      : () => false;
    let nueva = null;
    let ajeno = null;
    for (const repo of Object.keys(porRepo)) {
      // en el camino corto, de los controles pide revisores y pase sólo lo grave (producción, seguridad, firmas)
      const r = require('./risk-paths.js').riesgoDeArchivos(porRepo[repo], { repo, carril: 'corto' });
      if (!r.value) continue;
      const hallado = { regla: r.rule, archivo: r.file ? path.join(repo, r.file) : repo, motivo: r.reason, ts: new Date().toISOString() };
      if (esAjeno(repo)) { if (!ajeno) ajeno = { repo, ...hallado }; continue; }
      if (!nueva) nueva = { repo, marca: hallado };
    }
    if (ajeno) {
      if (!registrar) return { frenaria: true };
      io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `riesgo alto en un repo ajeno al carril: ${ajeno.archivo}` });
      return { texto: textoRiesgoAjeno(ajeno), rutaPropia: true };
    }
    // una ruta de riesgo alto en un repo del comando que el carril no mide: la huella de las constancias no lo ve, y con
    // una marca ya vigente pasaría sin revisores. Su repo entra al carril con su base, y la huella cambia. En seco ya se
    // sabe que frena: no trae la base (un `git fetch` y un `FETCH_HEAD` en ese repo) ni mira las constancias
    rutaPropia = false;
    if (marca) {
      const delCarril = base.reposDelCarril(a);
      for (const repo of Object.keys(porRepo)) {
        if (delCarril.includes(repo) || !require('./risk-paths.js').riesgoDeArchivos(porRepo[repo], { repo, carril: 'corto' }).value) continue;
        if (!registrar) return { frenaria: true };
        rutaPropia = true;
        a = base.conBase(a, repo).adhoc;
      }
    }
    if (nueva && !base.reposDelCarril(a).includes(nueva.repo)) rutaPropia = true;
    // lo que se escribe va al carril elegido, por su número; los registros siguen siendo de la sesión (@story-10.34 B4)
    if (!marca && !nueva && !m.fallas.length) {
      if (registrar) io.writeAdhoc(dir, numero, a);
      return null;
    }
    if (marca && vigentes(a)) {
      if (registrar) io.writeAdhoc(dir, numero, a);
      return null;
    }
    // el modo suspendido del perfil (T-1257): en sus repos, el riesgo alto de los controles (firmas, frenos, perfil) y
    // del instalador (el portón, los ganchos que instala y sus migraciones) guarda sin revisores ni pase. Producción
    // (también el freno de producción, entre los controles), rutas sensibles y lo demás siguen pidiéndolos: lo quiere
    // controlado el dueño. Cada repo se mide entero (la primera regla que da es la más fuerte: `controles` va última)
    const soloControles = (!marca || cubreLaSuspension(marca.regla, [marca.archivo])) && Object.keys(porRepo).every((repo) => {
      const r = require('./risk-paths.js').riesgoDeArchivos(porRepo[repo], { repo, carril: 'corto' });
      return !r.value || cubreLaSuspension(r.rule, porRepo[repo]);
    });
    const susp = (marca || nueva) && !m.fallas.length && soloControles ? suspensionDelCarril(Object.keys(porRepo)) : null;
    if (susp) {
      if (registrar) {
        io.writeAdhoc(dir, numero, a);
        io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'ok', reason: `riesgo alto sin revisores ni pase: modo suspendido hasta el ${susp.hasta} (approvals.suspended_until del perfil del equipo)` });
      }
      return null;
    }
    if (!registrar) return { frenaria: true };
    for (const f of m.fallas) avisarSinMedir(f, sid, home);
    if (!marca && !nueva) {
      io.writeAdhoc(dir, numero, a);
      return { texto: `🔒 GUARDAR: no pude medir si este camino corto toca una ruta de riesgo alto (${m.fallas[0]}). Sin medir no guarda: arreglá eso y repetí el comando.` };
    }
    if (marca && base.marcaSinSustento(marca, m, alDia, a.bases, a, (texto) => avisarSinMedir(texto, sid, home), { sinSeguir })) {
      io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'ok', reason: `marca levantada: ${marca.archivo} (regla: ${marca.regla}) ya no es de este camino rápido` });
      const { riesgoAlto: _, ...sinMarca } = a;
      // la ruta que un carril viejo anotó con la marca sale con ella, si ninguna edición la anotó
      const files = Array.isArray(a.files) ? a.files : [];
      if (Array.isArray(a.rutas)) sinMarca.rutas = a.rutas.filter((f) => f !== marca.archivo || files.includes(f));
      a = sinMarca;
      marca = null;
    }
    if (!marca && nueva) {
      marca = nueva.marca;
      // el repo de la marca queda en el carril con su base: los revisores y el pase lo miden después
      a = base.conBase({ ...a, riesgoAlto: marca }, nueva.repo).adhoc;
    }
    io.writeAdhoc(dir, numero, a);
    if (!marca || vigentes(a)) return null;
    choques = soloChoques(a);
    // por qué no reconoce lo revisado, de cada constancia que hay (T-2136): si vuelve a pedir repetir, se sabe en el momento
    if (!choques) {
      const huella = base.huellaDelCarril(a, m);
      porque = [['revisores', a.revisores], ['pase', a.pase]].filter(([, c]) => c)
        .map(([quien, c]) => ({ quien, motivo: base.estadoDeLaConstancia(c, a, m, { huella }).motivo })).filter((x) => x.motivo);
    }
  } catch (e) {
    // sin medir no hay verde, como en el tope y los datos
    if (!registrar) return { frenaria: true };
    io.appendLog(dir, 'gates.log', sid, { name: 'save-brake', status: 'blocked', reason: `riesgo del carril sin medir: ${e.message}` });
    return { texto: `🔒 GUARDAR: no pude medir si este camino corto toca una ruta de riesgo alto (${e.message}). Sin medir no guarda: arreglá eso y repetí el comando.` };
  }
  const harness = (() => { try { return io.isHarnessRepo(marca.archivo); } catch (_) { return true; } })();
  const nombres = nombresVigentes(a);
  return { texto: textoFaltanRevisoresYPase({ harness, regla: marca.regla, archivo: marca.archivo, motivo: marca.motivo, choques, porque, nombres }), faltanRevisores: { regla: marca.regla, archivo: marca.archivo }, rutaPropia };
}

/** El riesgo alto de un repo que no es del carril, en un comando que no se lee entero. */
function textoRiesgoAjeno(r) {
  return `🔒 GUARDAR: este comando no se lee entero, y en ${r.repo}, un repo que no es del camino corto abierto, hay ${r.archivo}, de riesgo alto (${r.motivo}). Lo de riesgo alto de ese repo sale de la máquina sólo con su propio carril.\nCómo seguir: separá el comando por repo, sin variables, y repetilo; lo de ese repo se decide como sin camino corto (el commit guarda con un aviso; el empuje y el pedido, con su carril).`;
}

// ── la configuración global de git (regla GIT-C9) ────────────────────────────────────────────────────────────────────

// `--global` y sus abreviaturas que git acepta (`--gl`, `--glo`…): `--g` choca con `--get`
const ES_GLOBAL = /^--gl(?:o(?:b(?:a(?:l)?)?)?)?$/;
// las opciones de `git config` que escriben, y las que sólo leen
const CONFIG_ESCRIBE = /^(-e|--edit|--unset|--unset-all|--add|--replace-all|--rename-section|--remove-section)$/;
const CONFIG_LEE = /^(-l|--list|--get(-[a-z]+)?)$/;
// los subcomandos de la forma nueva (`git config set …`, git 2.46): los que leen
const CONFIG_SUB_LEE = new Set(['get', 'list']);
const CONFIG_SUB_ESCRIBE = new Set(['set', 'unset', 'rename-section', 'remove-section', 'edit']);
/** ¿Las palabras que siguen a `config` escriben? Leer es `--get…`, `--list`, `get`, `list`, o nombrar sólo la clave. */
function escribeLaConfig(resto) {
  const args = resto.filter((a) => !String(a).startsWith('-'));
  if (CONFIG_SUB_ESCRIBE.has(args[0])) return true;
  if (CONFIG_SUB_LEE.has(args[0])) return false;
  if (resto.some((a) => CONFIG_ESCRIBE.test(a))) return true;
  if (resto.some((a) => CONFIG_LEE.test(a))) return false;
  return args.length > 1;
}
// una palabra a la vista: sin nada que la terminal interprete, o entre comillas sin variables ni sustituciones
const PALABRA_A_LA_VISTA = '(?:[A-Za-z0-9@%+=:,./~_-]+|"[^"$\\x60\\\\!]*"|\'[^\']*\')';
const CONFIG_A_LA_VISTA = new RegExp(String.raw`^git[ 	]+config((?:[ 	]+${PALABRA_A_LA_VISTA})+)[ 	]*$`);

/**
 * Lo que un comando hace con la configuración global de git: null si no la escribe (leerla, o escribir la del repo, no
 * cuenta); `{ firma: true, cambio }` si el comando entero es un `git config --global …` que escribe, solo y a la vista
 * (sin variables, sustituciones ni otro comando al lado): es la forma que pide la firma `escape:global-git-config` y que
 * muestra el cuadro; `{ escondido: true }` si la escribe de otra forma. Lee el comando con el mismo lector de este freno;
 * lo que no se lee como un `git config` (una variable con el programa, un guion) no lo ve. Lo usan el freno de mano
 * (regla GIT-C9) y el cuadro de la firma.
 */
function configGlobal(comando) {
  const texto = String(comando == null ? '' : comando).trim();
  if (!/config/.test(texto) || !/--gl/.test(texto)) return null;
  const gits = gitsDelShell(texto);
  const escribe = gits.some((g) => g.sub === 'config' && Array.isArray(g.resto) && g.resto.some((a) => ES_GLOBAL.test(a)) && escribeLaConfig(g.resto));
  if (!escribe) return null;
  const m = CONFIG_A_LA_VISTA.exec(texto);
  if (!m || gits.length !== 1) return { escondido: true };
  return { firma: true, cambio: `git config${m[1].replace(/[ \t]+/g, ' ')}` };
}

module.exports = { frenoDeLaLista, esSoloEmpujar, rutaEscrita, mismaRamaQueElCarril, mismoLugarEnElDisco, discoSinMayusculas, configGlobal, cargarEsSensible, palabrasDelShell, commitsDelShell, gitsDelShell, comandosQueGuardan, leerComando, decidir, decidirFuera, destinoDelEmpuje, preparado, RAMAS_COMPARTIDAS, textoFaltanRevisoresYPase, nombresVigentes, textoDeLaMaqueta, textoFueraDeLaLista, textoFaltanLasPruebas, textoCreaUnaRama, frenoDelRiesgo, frenoDeDatos, masEstricto };
