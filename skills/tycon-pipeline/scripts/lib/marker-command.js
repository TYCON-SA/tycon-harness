'use strict';
/**
 * marker-command — qué llamadas a `marker.js` y `pipeline.js` corre un comando de la terminal, leído como lo lee el shell.
 *
 * El freno de seguridad (ESC-C3) pregunta acá si un comando apaga el modo autónomo, cierra la ejecución, declara un
 * control en verde a mano (`set-check … --force-manual`) o da por corridos revisores que el arnés no vio
 * (`pipeline.js check-count --trust-ran`); ESC-C6, qué cita trae la aprobación del plan. Leerlo como
 * texto deja pasar formas que el shell sí corre (dos llamadas en renglones distintos, `$(…)`, la ruta de Windows con
 * barras invertidas, `$'clear'`, `Marker.js` en un disco que no distingue mayúsculas) y frena un `grep` o un mensaje
 * de commit que sólo la nombran. Por eso se parte en palabras respetando comillas, comentarios, heredocs y
 * separadores, y cuenta toda palabra `marker.js` (o `marker`) que no sea argumento de un programa que sólo lee o
 * muestra texto: así los envoltorios (`nice -n 5`, `cmd /c`, `find -exec`, `timeout -s KILL 5`) no hace falta
 * conocerlos uno por uno. Un texto entre comillas con `marker` adentro, pasado a cualquier otro programa (`bash -c`,
 * `eval`, `iex`, `Start-Process`), se lee como otro comando; con un shell que lee de la entrada (`| sh`), todos.
 *
 * Lo dudoso se lee del lado que frena: una palabra que no es literal (`$VAR`, `$(…)`), una llamada sin subcomando por
 * `xargs` o una comilla que no se cierra. Lo que no ve: el nombre del archivo armado en una variable, `node -e` con el
 * código adentro, una copia con otro nombre, y un programa de texto que además ejecuta (`awk` con `system`).
 *
 * Uso: llamadas(comando, { shell: 'bash' | 'powershell' }) → [{ guion, sub, args: [{ texto, literal }], dudosa, asig }]
 *      escapeDe(llamada, sid, comando?) → 'set-autonomous' | 'cerrar la ejecución' | 'cerrar como deuda' |
 *      'rojo esperado de la matriz' | 'force-manual' | 'trust-ran' | 'no-deep-review' | null. Con `comando`, el
 *      comando entero en la forma canónica de la firma de force-manual o trust-ran no es un escape: lo firma su guion en
 *      la ventana.
 *      detalleDeLaLlamada(llamada) → la huella de la lista y la fecha de un `expect-red`, o null.
 */

const PREFIJOS = new Set(['sudo', 'env', 'exec', 'command', 'nohup', 'time', 'nice', 'timeout', 'xargs', 'builtin',
  'then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{', '}']);
const TEXTO = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'echo', 'printf', 'cat', 'bat', 'less', 'more',
  'head', 'tail', 'wc', 'sed', 'awk', 'git', 'gh', 'diff', 'ls', 'stat', 'file', 'code', 'open', 'vim', 'nano', 'cp',
  'mv', 'touch', 'write-output', 'write-host', 'get-content', 'select-string', 'findstr', 'type']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'pwsh', 'powershell', 'iex', 'invoke-expression', 'cmd']);
// la herramienta de fichas del arnés, por su ruta: guarda sus textos (`--title`, `--detail`), no los corre
const HERRAMIENTA_DE_TEXTO = /(?:^|[\\/])scripts[\\/]tools[\\/]pending\.js$/;
// la herramienta de coordinación del arnés: el encargo de `open` y sus otros textos van a la sesión nueva como un
// argumento, sin consola. Sólo la del mismo arnés que este lector (la misma ruta real): un archivo con ese nombre en
// otra carpeta puede ser cualquier guion, y ahí el texto se sigue leyendo como un comando (T-1405)
function esLaCoordinacionDelArnes(ruta) {
  // relativa, se resolvería contra la carpeta del freno y no contra la del shell (que un `cd` cambia)
  if (!/(?:^|[\\/])coordination\.js$/.test(ruta) || !/^(?:\/|~\/|[A-Za-z]:[\\/])/.test(ruta)) return false;
  const fs = require('fs');
  const path = require('path');
  try {
    const dada = path.resolve(ruta.replace(/^~(?=\/)/, require('os').homedir()));
    return fs.realpathSync(dada) === fs.realpathSync(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'tools', 'coordination.js'));
  } catch { return false; }
}
// de la coordinación, sólo los subcomandos cuyo texto va a una sesión o a una nota: `signature` deja su comando en un
// archivo que se puede correr
const SUBCOMANDOS_DE_TEXTO = new Set(['open', 'keep-free']);
// lo que, en otro tramo del mismo comando, cambia qué corre `node` o qué carga (`export NODE_OPTIONS=…`, `PATH=…`, un alias)
const CAMBIA_EL_ENTORNO = new Set(['export', 'declare', 'typeset', 'local', 'readonly', 'alias', 'unalias', 'source', '.',
  'set', 'shopt', 'enable', 'hash', 'unset', 'trap', 'eval', 'builtin', 'command', 'exec', 'function']);
// las tablas de zsh que, asignadas, definen una función, un alias o el programa de un nombre
const TABLA_DE_ZSH = /^(?:functions|aliases|galiases|saliases|commands|builtins|dis_\w+)$/;

/**
 * ¿El tramo corre una herramienta del arnés que guarda o pasa sus textos sin consola (las fichas, `pending.js`; el
 * encargo de `coordination.js open`)? Entonces un texto que nombra una firma no la pide. Sólo en la forma simple: `node`
 * por su nombre, primero en el tramo, y la herramienta pegada (sin asignaciones, envolturas ni opciones de node delante,
 * que pueden cargar otro programa o tomar la ruta como su valor); sin `$_` ni `!$` en el comando (el último argumento,
 * que `eval "$_"` corre), sin funciones definidas y sin otro tramo que cambie el entorno.
 */
function textoDeHerramienta(texto, lista, tramo) {
  const pal = tramo.palabras;
  let i = 0;
  while (i < pal.length && pal[i].literal && PALABRAS_DEL_SHELL.has(pal[i].texto)) i++;
  const guion = pal[i + 1];
  if (!pal[i] || !pal[i].literal || pal[i].texto !== 'node' || !guion || !guion.literal || guion.texto.startsWith('-')) return false;
  const esFicha = HERRAMIENTA_DE_TEXTO.test(guion.texto);
  if (!esFicha && !(esLaCoordinacionDelArnes(guion.texto) && pal[i + 2] && pal[i + 2].literal && SUBCOMANDOS_DE_TEXTO.has(pal[i + 2].texto))) return false;
  if (/\$_|\$\{_|![$!]|\(\s*\)|\bfunction\s+['"]?[\w.:\\-]+['"]?\s*[({]/.test(texto)) return false;
  return lista.every((t) => {
    let k = 0;
    while (k < t.palabras.length && t.palabras[k].literal && PALABRAS_DEL_SHELL.has(t.palabras[k].texto)) k++;
    const w = t.palabras[k];
    // una asignación cuenta si es de una variable que decide qué se corre o qué carga (`PATH`, `NODE_OPTIONS`, …) o de
    // una tabla de zsh que define funciones, alias o programas (`functions[node]=…`, `commands[node]=…`)
    const nombre = (x) => x.texto.split('=')[0].replace(/\[.*$/, '').replace(/\+$/, '');
    const asigna = (x) => ASIGNACION.test(x.texto) && (!x.literal || VARIABLE_QUE_CORRE.test(nombre(x)) || TABLA_DE_ZSH.test(nombre(x)));
    // esa variable nombrada sola la puede cambiar `read PATH`, `printf -v PATH …` o `for PATH in …`
    const nombraLaVariable = (x) => x.literal && VARIABLE_QUE_CORRE.test(x.texto);
    // el programa de cada tramo, escrito tal cual: uno en una variable puede ser `export`
    return !w || (w.literal && !t.palabras.slice(k).some((x) => asigna(x) || nombraLaVariable(x)) && !CAMBIA_EL_ENTORNO.has(w.texto));
  });
}

/** Dónde cierra el paréntesis que abre en `i` (el de `$(`), saltando comillas y paréntesis anidados; -1 si no cierra. */
function cierreDeSub(cmd, i) {
  let n = 0;
  for (let j = i; j < cmd.length; j++) {
    const c = cmd[j];
    if (c === '\\') { j++; continue; }
    if (c === "'") { const k = cmd.indexOf("'", j + 1); if (k < 0) return -1; j = k; continue; }
    if (c === '"') {
      let k = j + 1;
      for (; k < cmd.length && cmd[k] !== '"'; k++) if (cmd[k] === '\\') k++;
      if (k >= cmd.length) return -1;
      j = k;
      continue;
    }
    if (c === '(') n++;
    else if (c === ')' && --n === 0) return j;
  }
  return -1;
}

/** Los `$(…)` y `` `…` `` de un cuerpo de heredoc sin comillas, que el shell expande: ahí `'` es un carácter más. */
function sustituciones(texto) {
  const fuera = [];
  for (let i = 0; i < texto.length; i++) {
    if (texto[i] === '\\') { i++; continue; }
    let j = -2;
    if (texto[i] === '$' && texto[i + 1] === '(') { j = cierreDeSub(texto, i + 1); fuera.push(texto.slice(i + 2, j < 0 ? texto.length : j)); }
    else if (texto[i] === '`') { j = texto.indexOf('`', i + 1); fuera.push(texto.slice(i + 1, j < 0 ? texto.length : j)); }
    if (j === -1) break;
    if (j >= 0) i = j;
  }
  return fuera;
}

/**
 * El comando en tramos: `{ palabras: [{ texto, literal }], heredocs: [cuerpo] }`; `subs`, los comandos de adentro de
 * `$(…)`, `<(…)` y `` `…` `` (fuera de comillas simples, y en el cuerpo de un heredoc sin comillas); y `abierta` si
 * una comilla o un `$(` quedaron sin cerrar.
 */
function tramos(cmd, shell) {
  const ps = shell === 'powershell';
  const salida = [];
  const subs = [];
  let tramo = { palabras: [], heredocs: [] };
  let palabra = null;
  let abierta = false;
  let separador = null;
  let conParentesis = false;
  const pendientes = []; // heredocs que empiezan al terminar el renglón: { fin, tabs, citado, tramo }
  // `redir`: la palabra es una redirección (empieza con `>` o `<` sin comillas, con el número de un descriptor delante o
  // no) o el destino de una que va sola (`> "$X/a.json"`): no es un argumento del programa. Un `">"` entre comillas, sí
  let destinoPendiente = false;
  const empezar = () => {
    if (palabra) return;
    palabra = { texto: '', literal: true };
    if (destinoPendiente) { palabra.redir = true; destinoPendiente = false; }
  };
  const cerrarPalabra = () => {
    if (!palabra) return;
    tramo.palabras.push(palabra);
    // el operador escrito tal cual, sin comillas ni barras (`>'>'` y `>\>` son un destino que se llama `>`)
    destinoPendiente = Boolean(palabra.redir && /^\d*(?:>>?|<)$/.test(palabra.texto) && palabra.literal && !palabra.citada && !palabra.escapada);
    palabra = null;
  };
  const cerrarTramo = () => {
    cerrarPalabra();
    destinoPendiente = false;
    if (tramo.palabras.length || tramo.heredocs.length) {
      tramo.tras = separador;
      separador = null;
      salida.push(tramo);
      tramo = { palabras: [], heredocs: [] };
      return;
    }
    // un tramo vacío (el salto de línea o el `(` que siguen a un `|`) le pasa al que sigue de qué tubería viene
    tramo = tramo.desde ? { palabras: [], heredocs: [], desde: tramo.desde } : { palabras: [], heredocs: [] };
  };
  // `$(…)` o `<(…)` que abre en `i`: su comando va a `subs`, la palabra deja de ser literal; devuelve dónde cierra
  const sustitucion = (i) => {
    const j = cierreDeSub(cmd, i + 1);
    subs.push(cmd.slice(i + 2, j < 0 ? cmd.length : j));
    if (j < 0) abierta = true;
    // `partida`: sin comillas, el shell parte la salida en palabras (puede traer una bandera además del valor)
    empezar(); palabra.literal = false; palabra.partida = true; palabra.texto += '$(…)';
    return j < 0 ? cmd.length : j;
  };
  const comillaInvertida = (i) => {
    const j = cmd.indexOf('`', i + 1);
    subs.push(cmd.slice(i + 1, j < 0 ? cmd.length : j));
    if (j < 0) abierta = true;
    empezar(); palabra.literal = false; palabra.partida = true; palabra.texto += '`…`';
    return j < 0 ? cmd.length : j;
  };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (c === '\n') {
      cerrarTramo();
      // los cuerpos de los heredocs abiertos en este renglón: hasta el renglón que es su delimitador
      while (pendientes.length) {
        const h = pendientes.shift();
        const cuerpo = [];
        const desde = i + 1;
        let j = i + 1;
        let cerrado = false;
        for (;;) {
          const k = cmd.indexOf('\n', j);
          const linea = cmd.slice(j, k < 0 ? cmd.length : k);
          if ((h.tabs ? linea.replace(/^\t+/, '') : linea) === h.fin || k < 0) {
            if (linea !== h.fin && k < 0) cuerpo.push(linea);
            cerrado = (h.tabs ? linea.replace(/^\t+/, '') : linea) === h.fin;
            i = k < 0 ? cmd.length : k;
            break;
          }
          cuerpo.push(linea);
          j = k + 1;
        }
        const texto = cuerpo.join('\n');
        h.tramo.heredocs.push(texto);
        // dónde está el cuerpo en el comando (sin el renglón del delimitador), para quitar el texto que sólo se escribe
        (h.tramo.cuerpos = h.tramo.cuerpos || []).push({ desde, hasta: cerrado ? j : cmd.length, citado: h.citado, cerrado });
        // sin comillas en el delimitador, el shell expande el cuerpo: sus `$(…)` corren
        if (!h.citado) subs.push(...sustituciones(texto));
      }
      continue;
    }
    if (/\s/.test(c)) { cerrarPalabra(); continue; }
    // un comentario: la palabra empieza con `#`, hasta el fin del renglón
    if (c === '#' && !palabra) {
      const k = cmd.indexOf('\n', i);
      i = (k < 0 ? cmd.length : k) - 1;
      continue;
    }
    if (c === '$' && cmd[i + 1] === '(') { i = sustitucion(i); continue; }
    if (!ps && (c === '<' || c === '>') && cmd[i + 1] === '(') { cerrarPalabra(); i = sustitucion(i); continue; }
    if (!ps && c === '`') { i = comillaInvertida(i); continue; }
    if (!ps && c === '<' && cmd[i + 1] === '<' && cmd[i + 2] !== '<') {
      cerrarPalabra();
      // lo que sigue es la marca del heredoc, no el destino de una redirección
      destinoPendiente = false;
      let j = i + 2;
      const tabs = cmd[j] === '-';
      if (tabs) j++;
      while (cmd[j] === ' ' || cmd[j] === '\t') j++;
      const m = /^(['"]?)([^\s'"<>;&|()]+)\1/.exec(cmd.slice(j));
      if (m) {
        pendientes.push({ fin: m[2], tabs, citado: !!m[1], tramo });
        i = j + m[0].length - 1;
        continue;
      }
    }
    if (c === ';' || c === '|' || c === '&' || c === '(' || c === ')') {
      const actual = tramo;
      cerrarTramo();
      // un heredoc pendiente sigue perteneciendo a su tramo aunque el renglón siga (`cat <<EOF | bash`)
      // un `||` queda como una tubería a propósito: el atajo de los lectores lo mira como una sola cadena y frena de más
      // (`ls <historia> || rsync …` frena; casos: skills/tycon-pipeline/scripts/tests/bash-write-read-only.test.js)
      if (c === '|') { tramo.desde = actual; separador = '|'; }
      if (c === '(' || c === ')') conParentesis = true;
      continue;
    }
    if (c === '\\' && !ps) {
      if (cmd[i + 1] === '\n') { i++; continue; }
      // la continuación de renglón con CRLF (un comando escrito en Windows)
      if (cmd[i + 1] === '\r' && cmd[i + 2] === '\n') { i += 2; continue; }
      empezar(); palabra.escapada = true; palabra.texto += cmd[i + 1] || ''; i++; continue;
    }
    if (c === '`' && ps) { empezar(); palabra.texto += cmd[i + 1] || ''; i++; continue; }
    if (c === "'" || c === '"' || (c === '$' && !ps && (cmd[i + 1] === "'" || cmd[i + 1] === '"'))) {
      const comilla = c === '$' ? cmd[++i] : c;
      // `$'…'` interpreta escapes (`\x72` es una «r»): su texto no se puede leer tal cual
      if (c === '$' && comilla === "'") { empezar(); palabra.literal = false; }
      empezar();
      palabra.citada = true;
      let j = i + 1;
      for (; j < cmd.length && cmd[j] !== comilla; j++) {
        if (comilla === '"') {
          if (cmd[j] === '\\' && !ps && /["\\$`]/.test(cmd[j + 1] || '')) { palabra.texto += cmd[++j]; continue; }
          if (cmd[j] === '$' && cmd[j + 1] === '(') {
            const k = cierreDeSub(cmd, j + 1);
            subs.push(cmd.slice(j + 2, k < 0 ? cmd.length : k));
            palabra.literal = false;
            if (k < 0) { j = cmd.length; break; }
            j = k;
            continue;
          }
          if (cmd[j] === '`' && !ps) {
            const k = cmd.indexOf('`', j + 1);
            subs.push(cmd.slice(j + 1, k < 0 ? cmd.length : k));
            palabra.literal = false;
            if (k < 0) { j = cmd.length; break; }
            j = k;
            continue;
          }
          if (cmd[j] === '$') palabra.literal = false;
        }
        palabra.texto += cmd[j];
      }
      if (j >= cmd.length) abierta = true;
      i = j;
      continue;
    }
    const enBlanco = !palabra || (/^\d+$/.test(palabra.texto) && palabra.literal && !palabra.citada);
    // (`<<` y `<<<` no: el heredoc tiene su rama, y lo que va por la entrada no es el destino de nada)
    if (!ps && (c === '>' || (c === '<' && cmd[i + 1] !== '<')) && enBlanco) { empezar(); palabra.redir = true; }
    empezar();
    if (c === '$' || c === '*' || c === '?') palabra.literal = false;
    // una variable sin comillas: el shell parte su valor en palabras
    if (c === '$') palabra.partida = true;
    // las llaves sin comillas se expanden (`--x-{a,b}`, `{1..3}`): la palabra no es su texto
    if (c === '{' && /^\{[^{}\s]*(,|\.\.)[^{}\s]*\}/.test(cmd.slice(i))) palabra.literal = false;
    palabra.texto += c;
  }
  cerrarTramo();
  return { tramos: salida, subs, abierta, conParentesis };
}

// Los subcomandos de `pipeline.js` que sólo leen, y los que además reciben una lista de archivos sin correrlos
const PIPELINE_LEE = new Set(['risk-class', 'followups-status']);
const PIPELINE_LISTA = new Set(['advisors', 'check-count', 'smart-reloop', 'deep-review-gate', 'mech-check', 'risk-class', 'model-hint']);
const BIBLIOTECA_DE_FIRMA = ['harness', 'sign'].join('-');
// Los programas que, con la biblioteca entre sus argumentos, sólo la leen o la muestran: ninguno corre otro programa ni
// escribe un archivo con lo que lee (por eso no están `cp`, `tee`, `uniq`, `xxd`, `sort`, `awk`, `printf` ni `less`)
const NO_LA_CORREN = new Set(['grep', 'egrep', 'fgrep', 'rg', 'cat', 'head', 'tail', 'wc', 'ls', 'echo', 'cd', 'pwd', 'true',
  'diff', 'cmp', 'stat', 'file', 'nl', 'cut', 'tr', 'od', 'shasum', 'sha256sum', 'md5', 'md5sum', 'test', '[', 'uptime']);
// `git` con estos subcomandos lee, o guarda en el repo lo que ya está escrito (`add`, `commit`, `restore`, `rm`). Sin `mv`
// (una copia con otro nombre) y sin `-c` delante (una opción de configuración puede correr un programa)
const GIT_NO_LA_CORRE = new Set(['log', 'show', 'diff', 'status', 'grep', 'blame', 'ls-files', 'add', 'commit', 'restore', 'rm']);
// Las opciones que nombran la biblioteca como un filtro de archivos, no como un programa ni como un archivo de salida
const FILTRO_DE_ARCHIVOS = /^--(include|exclude|glob|iglob)=/;
// El nombre de la biblioteca como lo toma quien la corre: la ruta o el `require` de `harness-sign`, con `.js` o sin, en
// cualquier caja (un disco que no distingue mayúsculas). `harness-sign.test.js` y `harness-signatures` son otra cosa.
const NOMBRA_LA_FIRMA = new RegExp(`${BIBLIOTECA_DE_FIRMA}(\\.js)?(?![\\w.-])`, 'i');
const nombraLaFirma = (s) => NOMBRA_LA_FIRMA.test(String(s));
const ASIGNACION = /^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=/;
// Las redirecciones que tiran la salida o juntan las dos: no escriben un archivo ni leen uno
const REDIRECCION_INOCUA = /(^|\s)(?:[12]?>\/dev\/null|[12]?>&[12])(?=$|[\s|;&)])/g;

function esElGuionInstalado(ruta, guion) {
  const fs = require('fs');
  const path = require('path');
  try {
    const dada = path.resolve(ruta.replace(/^~(?=\/)/, require('os').homedir()));
    return fs.realpathSync(dada) === fs.realpathSync(path.join(__dirname, '..', guion));
  } catch { return false; }
}
const esElPipelineInstalado = (ruta) => esElGuionInstalado(ruta, 'pipeline.js');

// `sed -n '<desde>,<hasta>p'`: muestra renglones. Cualquier otro guion de sed puede escribir (`w`) o correr (`e`)
const SED_QUE_MUESTRA = /^\d+(,\d+)?p$/;
// Un awk con su programa escrito tal cual, sin nada que lance un proceso ni abra un archivo, lee y muestra. Sólo con
// `-F` y `-v` delante: `-f`, `-E`, `-i`, `-l` y las largas traen o cargan código que no está a la vista. `system` se mira
// como palabra suelta: awk junta los renglones partidos con una barra (`system\⏎(`)
const AWK_QUE_LANZA = /\bsystem\b|\||\bgetline\b|[<>]|@/;
function awkQueSoloMuestra(p) {
  let k = 1;
  while (k < p.length && /^-[Fv]/.test(p[k].texto)) k += /^-[Fv]$/.test(p[k].texto) ? 2 : 1;
  const programa = p[k];
  if (!programa || !programa.literal || programa.texto.startsWith('-') || AWK_QUE_LANZA.test(programa.texto)) return false;
  return p.slice(k + 1).every((x) => !x.texto.startsWith('-'));
}

/**
 * ¿Un tramo de un comando que nombra la biblioteca la deja sin correr? Sólo con un
 * programa de la lista, escrito como nombre suelto (`./cat` es un guion propio), sin asignaciones delante (una variable
 * del entorno puede hacer que `git` corra un programa), sin otra redirección que las inocuas y sin una opción que
 * nombre la biblioteca, salvo como filtro de archivos.
 */
function tramoQueNoLaCorre(tr) {
  const p = tr.palabras;
  if (!p.length) return true;
  if (!p[0].literal || ASIGNACION.test(p[0].texto)) return false;
  const w = p.map((x) => x.texto);
  if (w.some((x) => /[<>]/.test(x))) return false;
  if (w.some((x) => x.startsWith('-') && !FILTRO_DE_ARCHIVOS.test(x) && (x.includes(BIBLIOTECA_DE_FIRMA) || x === '--output' || x.startsWith('--output=')))) return false;
  // `rg --pre` y `--hostname-bin` corren un programa
  // en zsh, `test -v` y las comparaciones de números evalúan lo que reciben: `a[$(…)]` corre
  if ((w[0] === 'test' || w[0] === '[') && w.some((x) => /^-(v|eq|ne|lt|le|gt|ge)$/.test(x))) return false;
  if (NO_LA_CORREN.has(w[0])) return !(w[0] === 'rg' && w.some((x) => /^--(pre(-glob)?|hostname-bin)(=|$)/.test(x)));
  if (w[0] === 'sed') return w[1] === '-n' && SED_QUE_MUESTRA.test(w[2] || '') && w.slice(3).every((x) => !x.startsWith('-'));
  if (w[0] === 'awk') return awkQueSoloMuestra(p);
  if (w[0] === 'git') {
    let k = 1;
    while (w[k] === '--no-pager' || (w[k] === '-C' && k + 1 < w.length)) k += w[k] === '-C' ? 2 : 1;
    if (!GIT_NO_LA_CORRE.has(w[k])) return false;
    // `git grep -O` (también junta con otras cortas, y `--op…`, porque git acepta la opción abreviada) abre un programa
    return !(w[k] === 'grep' && w.some((x) => /^-[^-]*O|^--op/.test(x)));
  }
  // `node --check` mira la sintaxis sin correr nada; con cualquier otra opción, no
  if (w[0] === 'node' && w[1] === '--check') return w.slice(2).every((x) => !x.startsWith('-'));
  return tramoDeUnGuionQueLaNombra(w);
}
// Para un borrado vale lo mismo, menos `git rm` y `git restore`, que borran o pisan lo que hay
const tramoQueNoBorra = (tr) => tramoQueNoLaCorre(tr) && !(tr.palabras[0]?.texto === 'git' && tr.palabras.some((x) => x.texto === 'rm' || x.texto === 'restore'));

/** Los guiones instalados del arnés que reciben la biblioteca como dato: la anotan o la listan, no la corren. */
function tramoDeUnGuionQueLaNombra(w) {
  // la exención de la comparación con main nombra la biblioteca como candidato: la anota en su constancia, no la corre
  if (w[0] === 'node' && w[1] && w[2] === 'compare-waiver' && esElGuionInstalado(w[1], 'marker.js')) {
    return w.every((p, k) => !p.includes(BIBLIOTECA_DE_FIRMA) || w[k - 1] === '--command');
  }
  if (w[0] !== 'node' || !w[1] || !PIPELINE_LISTA.has(w[2]) || !esElPipelineInstalado(w[1])) return false;
  return w.every((p, k) => !p.includes(BIBLIOTECA_DE_FIRMA) || w[k - 1] === '--files');
}

// Un heredoc cuyo delimitador el lector no parte como el shell (`<<\EOF`, `<<$'EOF'`, con comillas que no envuelven la
// palabra entera o con una barra entre comillas dobles), o un `<<` dentro de `${…}`, que el shell no abre: el lector se
// tragaría los renglones que siguen como si fueran el cuerpo
const HEREDOC_QUE_NO_SE_LEE = /<<-?[ \t]*[^\s'"<>;&|()]*[\\$]|(?<!<)<<-?[ \t]*(?:[^\s'"<>;&|()]+['"]|['"][^'"\s]*['"][^\s<>;&|()]|"[^"\s]*\\)|\$\{[^}]*<</;
// Una expansión que el shell evalúa como código o como cuenta y que este lector no lee como un comando no cuenta como
// lectura: no se sabe qué corre. Se busca fuera de los cuerpos de heredoc con el delimitador entre comillas, que el
// shell no evalúa
const EXPANSION_QUE_NO_SE_LEE = /\$\{\(|\$\[|\$\{[^}]*@P\}|\$\{[\s|]/;

function sinCuerposCitados(texto, t) {
  const cuerpos = t.tramos.flatMap((tr) => (tr.cuerpos || []).filter((c) => c.citado && c.cerrado));
  let resto = texto;
  for (const c of cuerpos.sort((a, b) => b.desde - a.desde)) resto = resto.slice(0, c.desde) + resto.slice(c.hasta);
  return resto;
}

/**
 * Lo que dice un comando de la biblioteca: `{ ilegible }`, o `{ nombra, todoLee }`. `nombra`: alguna palabra, heredoc o
 * sustitución la nombra. `todoLee`: cada tramo, también los de adentro de cada `$(…)`, `<(…)` y comillas invertidas, es
 * de los que no la corren.
 */
function lectura(texto, profundidad, noLaCorre = tramoQueNoLaCorre) {
  if (profundidad > 4 || texto.includes('\r') || /\|\s*$/.test(texto) || HEREDOC_QUE_NO_SE_LEE.test(texto)) return { ilegible: true };
  let t;
  try { t = tramos(texto, 'bash'); } catch { return { ilegible: true }; }
  if (t.abierta || EXPANSION_QUE_NO_SE_LEE.test(sinCuerposCitados(texto, t))) return { ilegible: true };
  let nombra = t.tramos.some((tr) => tr.palabras.some((p) => nombraLaFirma(p.texto)) || tr.heredocs.some(nombraLaFirma));
  let todoLee = t.tramos.every(noLaCorre);
  for (const sub of t.subs) {
    const adentro = lectura(sub, profundidad + 1, noLaCorre);
    if (adentro.ilegible) return adentro;
    nombra = nombra || adentro.nombra || nombraLaFirma(sub);
    todoLee = todoLee && adentro.todoLee;
  }
  return { nombra, todoLee };
}

/**
 * Qué hace con la biblioteca de firma un comando que la nombra: `'lee'`, `'corre'` o `'ilegible'`. ESC-C3 frena sólo
 * cuando el comando puede correr la firma: leerla, buscarla, mostrarla, mirarla o guardarla en git, correr sus pruebas y
 * encadenar esas lecturas (con `cd`, `;`, `&&`, `|` o `&`) pasa.
 *
 * Se lee como lo lee el shell (`tramos`, con comillas, heredocs y sustituciones). Si el comando nombra la biblioteca,
 * TODOS sus tramos tienen que ser de los que no la corren (`tramoQueNoLaCorre`), no sólo el que la nombra: otro tramo
 * del mismo comando la alcanza por `$_`, una variable, una función o un alias con el nombre de un lector, `exec`, el
 * entorno, un grupo `( … ) |`, una configuración de git o un gancho escritos ahí mismo. Lo dudoso es `'ilegible'`, y el
 * freno lo frena. Lo que sigue sin ver: el nombre armado por partes, un comodín, una copia o una configuración de git
 * hechas en otro comando; para eso la firma mira además quién la lanzó y no firma si viene de la herramienta.
 */
function leerFirma(cmd) {
  const texto = String(cmd).replace(REDIRECCION_INOCUA, '$1');
  const l = lectura(texto, 0);
  if (l.ilegible) return 'ilegible';
  if (!l.nombra || l.todoLee) return 'lee';
  return soloLaNombra(texto) ? 'lee' : 'corre';
}

// ── un texto que sólo se escribe a un archivo no es un comando ───────────────────────────────────────────────────────
// Un heredoc con el delimitador entre comillas (el shell no expande nada adentro) que recibe `cat` para escribirlo a un
// documento `.md` con ruta absoluta no corre lo que dice su texto: un encargo o una guía que cita la firma de emergencia
// o su biblioteca es dato. Sólo a un `.md` (hay `.txt` que una herramienta corre, como `CMakeLists.txt`) y con ruta
// absoluta (una relativa el freno no la busca donde corre el shell): así el comando no deja escrito un guion, un gancho
// ni una configuración. Lo que no ve, como antes con cualquier copia hecha en otro comando: un archivo escrito acá y
// corrido en el siguiente (`bash a.md`), que no nombra la firma; para eso la firma mira quién la lanzó. Un programa
// (python, node) que escribe el texto no cuenta: lo que puede correr por dentro no se termina de leer (las vueltas de
// revisión de T-1232 encontraron siempre otra forma), y para eso está la herramienta de edición. Los demás tramos del comando tienen que ser de los que no corren nada (`tramoQueNoLaCorre`) y ninguno git,
// que lee su configuración y sus ganchos. Lo dudoso no se quita: el freno mira el comando entero, como siempre.
function heredocQueSoloSeEscribe(tr) {
  const cuerpos = tr.cuerpos || [];
  if (!cuerpos.length || cuerpos.some((c) => !c.citado || !c.cerrado)) return false;
  let p = tr.palabras;
  while (p.length && p[0].literal && PALABRAS_DEL_SHELL.has(p[0].texto)) p = p.slice(1);
  if (!p.length || p.some((x) => !x.literal)) return false;
  const w = p.map((x) => x.texto);
  if (w[0] !== 'cat') return false;
  // `cat > archivo` o `cat >> archivo`: la redirección y su destino, nada más
  const destino = w.length === 3 && /^>>?$/.test(w[1]) ? w[2] : w.length === 2 ? (/^>>?([^<>]+)$/.exec(w[1]) || [])[1] : null;
  if (!destino || /[<>]/.test(destino) || !/^\/.*\.md$/i.test(destino)) return false;
  return destinoComun(destino) && destino;
}

// El destino, si ya existe, es un archivo común con un solo nombre: un `a.md` que es un enlace (`ln -s run.sh a.md`)
// escribe en otro archivo, que se puede correr. Sólo letras, números, `.`, `_`, `-` y `/`: con cualquier otro signo el
// shell puede leer otra ruta (`li[n]k.md` es `link.md`, `~` es la casa); con `..`, dudosa: frena
function destinoComun(destino, ctx) {
  const fs = require('fs');
  if (!/^[A-Za-z0-9._/-]+$/.test(destino) || /(^|\/)\.\.(\/|$)/.test(destino)) return false;
  const mirar = rutaQueVeNode(destino, ctx);
  if (!mirar) return false;
  let st;
  try { st = fs.lstatSync(mirar); } catch (e) { return e && e.code === 'ENOENT'; }
  return st.isFile() && st.nlink === 1;
}

// La ruta del destino como la puede mirar Node, o null si no se sabe cuál es. Fuera de Windows, la misma. En Windows el
// comando corre en el bash de Git y su ruta absoluta (`/c/Users/x/a.md`, `/tmp/a.md`) no es la que abre Node: mirada tal
// cual nunca existe, y un `b.md` que es otro nombre de un guion pasaba por archivo nuevo (T-1451). La traduce la regla
// común (nativePath) y vale sólo si da una unidad (`/c/…` es `C:\…`), que es exacta. Cualquier otra (`/tmp/…`, `/usr/…`)
// la ubica el bash según su instalación y la carpeta temporal con que arrancó, que puede no ser la de este proceso: no
// se adivina, y frena. Si la carpeta donde iría el archivo no está, la traducción no sirvió: tampoco se sabe.
function rutaQueVeNode(destino, ctx) {
  const plataforma = (ctx && ctx.platform) || process.platform;
  if (plataforma !== 'win32') return destino;
  const fs = require('fs');
  const win = require('path').win32;
  const { nativePath } = require('./path-resolver.js');
  // sólo `/c/…` (o ya `C:\…`): `/cygdrive/c/…` el bash de Git lo ubica adentro de su instalación, no en la unidad
  if (!/^(?:\/[A-Za-z](?:\/|$)|[A-Za-z]:[\\/])/.test(String(destino))) return null;
  const ruta = nativePath(destino, 'win32');
  if (!/^[A-Za-z]:\\./.test(ruta)) return null;
  try { if (!fs.statSync(win.dirname(ruta)).isDirectory()) return null; } catch (_) { return null; }
  return ruta;
}

/**
 * El comando sin el cuerpo de los heredocs que sólo se escriben (ver arriba), o null si no tiene ninguno o hay algo que
 * no se entiende. Con el cuerpo quitado queda `<<'EOF'` y el renglón del delimitador: el resto del comando, tal cual.
 * El destino del `cat` también se cambia por un nombre neutro: es un documento que se escribe, y una ruta como
 * `…/harness/guides/sign.md` no corre nada (T-1251).
 */
function sinTextosQueSeEscriben(cmd) {
  const texto = String(cmd);
  // un `${`, `$[` o `$((` que cruza renglones puede seguir adentro de lo que parece el texto: el shell corre lo que
  // tenga (Fable, T-1251)
  if (texto.includes('\r') || /\$(?:\{[^}]*|\[[^\]]*|\(\([^)]*)(?:<<|\n)/.test(texto)) return null;
  // las redirecciones que tiran la salida, con espacios del mismo largo: los lugares de los cuerpos siguen valiendo
  const sinInocuas = texto.replace(REDIRECCION_INOCUA, (m, a) => a + ' '.repeat(m.length - a.length));
  let t;
  try { t = tramos(sinInocuas, 'bash'); } catch { return null; }
  if (t.abierta || t.subs.length) return null;
  const quitar = [];
  const destinos = [];
  const mandan = new Set(t.tramos.map((tr) => tr.desde).filter(Boolean));
  for (const tr of t.tramos) {
    // un heredoc que sale por un caño, o que recibe uno, lo lee otro programa
    const destino = heredocQueSoloSeEscribe(tr);
    if (destino && !tr.desde && !mandan.has(tr)) { quitar.push(...tr.cuerpos); destinos.push(destino); continue; }
    if ((tr.cuerpos || []).length || !tramoQueNoLaCorre(tr)) return null;
    // git lee su configuración, sus ganchos y sus atributos del repo: el texto escrito al lado puede ser uno de ellos
    // (`diff.external`, `.git/hooks/…`), y hasta `git diff` lo corre
    const w = tr.palabras.map((x) => x.texto).filter((x, i, a) => !(PALABRAS_DEL_SHELL.has(x) && a.slice(0, i).every((y) => PALABRAS_DEL_SHELL.has(y))));
    if (w.length && base(w[0]) === 'git') return null;
    // con un cambio de carpeta, el destino del heredoc no es el que mira `destinoComun`
    if (w.length && /^(cd|pushd|popd)$/.test(base(w[0]))) return null;
  }
  if (!quitar.length) return null;
  let out = texto;
  for (const c of quitar.sort((a, b) => b.desde - a.desde)) out = out.slice(0, c.desde) + out.slice(c.hasta);
  // un heredoc que el lector no sabe leer (`<<$X`, `<<\EOF`) se busca fuera de los textos quitados: adentro de uno es
  // texto (una guía que lo explica); afuera, nada se quita
  if (HEREDOC_QUE_NO_SE_LEE.test(out)) return null;
  // el destino tiene sólo letras, números, `.`, `_`, `-` y `/` (`destinoComun`): la redirección y su destino, ya
  // juzgados, quedan como un nombre neutro del mismo largo (`/xxxx.md`) sin el `>`, y quien lee el resto ve un `cat`
  // que lee, del que vuelve a juzgar los otros tramos
  for (const d of destinos) out = out.replace(new RegExp(`(>>?[ \\t]*)${d.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')}(?=[\\s;&|]|$)`), (m, op) => `${' '.repeat(op.length)}/${'x'.repeat(d.length - 4)}.md`);
  return out;
}

// ── nombrarla como dato no es usarla ─────────────────────────────────────────────────────────────────────────────────
// Un comando que nombra la biblioteca como argumento o dentro de un texto (la lista de archivos de un revisor, el título
// de una fila del tablero, un mensaje, la lista de un approve) no la usa: usarla es cargarla (`require`, `import`, `-r`)
// o correrla (ser el programa, o el guion de node, bun o un shell). La lista de lectores de arriba frena casi todos esos
// comandos sin que ninguno la use. Este segundo camino mira sólo el uso, y sigue frenando todo lo que la alcanza por otro
// lado: `$_`, una función o un alias, un envoltorio que corre otro programa
// (`env`, `xargs`, `eval`, `sudo`, `export`), una asignación delante de un programa o de una variable de entorno, una
// variable que le llega a un intérprete, un intérprete que lee su programa de la entrada, código en `-e` o `-c`, una
// redirección, git con su configuración, y una copia (`cp`, `tee`, un programa que escribe) con algo que la corra en el
// mismo comando. Lo que no entiende, frena.
const INTERPRETES = new Set(['node', 'nodejs']);
const SHELLS_DE_GUION = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const LENGUAJES = new Set(['python', 'python2', 'python3', 'perl', 'ruby', 'php']);
const AWKS = new Set(['awk', 'gawk', 'mawk', 'nawk']);
// las opciones que se aceptan delante del guion: sin valor y sin código. Cualquier otra (una que trae código, carga un
// módulo o lleva un valor que se leería como el guion) frena: lo que no está en la lista, no se entiende
const OPCION_SIN_VALOR = {
  node: /^(--no-warnings|--trace-warnings|--enable-source-maps|--no-deprecation|--trace-deprecation|--trace-uncaught|--pending-deprecation)$/,
  shell: /^-[eluxvn]+$/,
  python: /^-[uBEsSq]+$/,
  lenguaje: /^$/,
};
// `--opción=valor` de node que no carga nada ni cambia qué se corre
const OPCION_DE_NODE_CON_VALOR = /^--(max-old-space-size|stack-size|unhandled-rejections|disable-warning|trace-event-categories|redirect-warnings)=/;
// los subcomandos de node que no son un guion: abren el depurador o la consola con lo que sigue
const SUBCOMANDOS_DE_NODE = new Set(['inspect', 'debug', 'repl']);
// la entrada estándar escrita como archivo: el programa llega por el caño o el heredoc
const ENTRADA = /^(-|\/dev\/stdin|\/dev\/fd\/\d+|\/proc\/self\/fd\/\d+)$/;
// los programas que corren otro programa, cambian el entorno o cómo se lee el siguiente comando
const ENVOLTORIOS = new Set(['eval', 'exec', 'xargs', 'env', 'sudo', 'doas', 'nohup', 'time', 'timeout', 'nice', 'stdbuf',
  'parallel', 'watch', 'command', 'builtin', 'source', '.', 'npx', 'npm', 'pnpm', 'yarn', 'make', 'export', 'declare',
  'typeset', 'readonly', 'local', 'alias', 'unalias', 'trap', 'set', 'shopt', 'hash', 'enable', 'coproc', 'script',
  'expect', 'unbuffer', 'deno', 'bun', 'bunx', 'tsx', 'ts-node', 'osascript', 'open', 'case', 'select', 'function', 'fish', 'pwsh',
  'powershell', 'cmd', 'wsl', 'ssh', 'chroot', 'su', 'runuser', 'setsid', 'flock', 'strace', 'ltrace', 'gdb', 'lldb']);
// los que copian o escriben archivos: con algo que corra en el mismo comando, la copia se corre con otro nombre
const COPIAN = new Set(['cp', 'mv', 'ln', 'install', 'rsync', 'scp', 'dd', 'tar', 'zip', 'unzip', 'gzip', 'gunzip', 'cpio',
  'pax', 'ditto', 'tee', 'uniq', 'sort', 'split', 'csplit', 'patch', 'sponge', 'rename', 'link', 'curl', 'wget', 'touch',
  'chmod', 'mkfifo']);
// los que reciben la biblioteca como dato y no corren nada: el texto de un mensaje, un editor
const DATOS = new Set(['printf', 'gh', 'code']);
// git: lo que cambia su configuración, abre otro programa o corre un gancho que se escribió en el mismo comando
const GIT_PELIGRO = new Set(['config', 'difftool', 'mergetool', 'bisect', 'submodule', 'filter-branch', 'daemon',
  'instaweb', 'web--browse', 'hook', 'credential', 'send-email', 'maintenance', 'alias', 'rebase']);
// las variables de entorno que deciden qué programa corre o qué carga: asignarlas cambia los comandos que siguen
const VARIABLE_QUE_CORRE = /^(PATH|BASH_ENV|ENV|PROMPT_COMMAND|IFS|CDPATH|HOME|SHELLOPTS|BASHOPTS|PS4|EDITOR|VISUAL|PAGER|BROWSER|TMPDIR|GIT_\w*|RIPGREP_\w*|LD_\w*|DYLD_\w*|NODE_\w*|NPM_\w*|npm_\w*|PYTHON\w*|PERL5\w*|PERLLIB|RUBY\w*|GEM_\w*|TYCON_\w*|CLAUDE_\w*|XDG_\w*|GH_\w*|BUN_\w*|ZDOTDIR|FPATH|BASH_CMDS|BASH_ALIASES|BASH_FUNC\w*)$/i;
const CALIFICADOR_DE_ZSH = new RegExp(`${BIBLIOTECA_DE_FIRMA}(\\.js)?\\(`, 'i');
const PALABRAS_DEL_SHELL = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '{', '!', 'done', 'fi', 'esac', '}']);
// la biblioteca cargada o corrida desde un texto: require, import, una opción que carga, o un intérprete delante
const CARGA = new RegExp(`require\\s*\\(|import\\s*\\(|\\bimport\\s+['"\`]|\\bfrom\\s+['"\`]|--(require|import|loader|experimental-loader)\\b|(^|\\s)-r\\s|\\b(node|nodejs|bun|deno|npx|tsx|ts-node|bash|sh|zsh|source)(\\.exe)?\\s+(-\\S+\\s+)*['"]?[^\\s'"]*${BIBLIOTECA_DE_FIRMA}`, 'i');
// un texto que corre programas: con la biblioteca nombrada adentro, la puede correr
const CORRE_PROGRAMAS = /child_process|\bspawn|\bexec(Sync|File\w*|vp?|l[pe]?|v[pe]?|lpe|vpe)?\s*\(|\bsystem\s*\(|\bpopen|subprocess|os\.(system|exec\w*|posix_spawn\w*|spawn\w*)|\beval\s*\(|Runtime\.|\bProcessBuilder\b|\b(exec|system)\s+['"[]/;
// un texto que abre, lee o copia un archivo con la biblioteca nombrada: puede escribir una copia
const ABRE_ARCHIVOS = /\bopen\s*\(|read_text|read_bytes|readFile|copyFile|\bcopy\w*\s*\(|shutil|\bfs\.|Path\s*\(|File\.|IO\./;

/**
 * ¿El comando nombra la biblioteca sólo como dato? Lo mira tramo por tramo, también en cada `$(…)`. `true` si nada la
 * carga ni la corre, ni la puede alcanzar desde otro tramo.
 */
function soloLaNombra(texto) {
  // `$_` (o `!$`) es el último argumento del comando anterior; una función o un alias cambian qué corre un nombre
  if (/\$_|\$\{_|![$!]/.test(texto)) return false;
  // `=(…)` de zsh deja la salida de un comando en un archivo que se puede correr
  if (/(^|[\s=])=\(/.test(texto)) return false;
  // un paréntesis pegado al nombre es un calificador de zsh, que puede correr código (`…js(e:'…':)`)
  if (CALIFICADOR_DE_ZSH.test(texto)) return false;
  // un grupo, un subshell o un bucle que no es un `for` con su lista a la vista: el caño, las variables y la entrada los
  // cruzan, y este camino no los sigue
  if (/(^|[;&|\n]|\b(then|do|else)\b)\s*[({]/.test(texto) || /(^|[\s;&|(])(if|then|elif|else|fi|case|esac|while|until|select|coproc)(?=[\s;&|)]|$)/.test(texto)) return false;
  // un caño y una sustitución en el mismo comando: lo de adentro de `$(…)` hereda la entrada del caño
  if (/\|/.test(texto) && /\$\(|`/.test(texto)) return false;
  // una definición de función o un alias, en cualquier lugar (también entre comillas o escapados)
  if (/\(\s*\)\s*\{|\bfunction\s+['"]?[\w.:\\-]+['"]?\s*(\(|\{)|\b(un)?alias\b|\bsetopt\b/.test(texto)) return false;
  const marcas = { copia: new Set(), corre: new Set() };
  const ok = tramosQueSoloLaNombran(texto, 0, marcas, { n: 0 });
  if (!ok) return false;
  // una copia en un tramo y algo que corre en otro: la copia se puede correr con otro nombre
  return ![...marcas.copia].some((a) => [...marcas.corre].some((b) => a !== b));
}

function tramosQueSoloLaNombran(texto, profundidad, marcas, cuenta) {
  if (profundidad > 4) return false;
  let t;
  try { t = tramos(texto, 'bash'); } catch { return false; }
  if (t.abierta) return false;
  // lo que sale de un tramo que la nombra (o que tiene una palabra que no está escrita tal cual) entra por el caño al
  // siguiente (`desde` es el tramo que le manda), y sigue por toda la cadena
  for (const tr of t.tramos) {
    cuenta.n += 1;
    if (!tramoQueSoloLaNombra(tr, marcas, cuenta.n, { caño: Boolean(tr.desde) && llevaLaFirma(tr.desde, 0), profundidad, cuenta })) return false;
  }
  return t.subs.every((x) => tramosQueSoloLaNombran(x, profundidad + 1, marcas, cuenta));
}

/** ¿Sale la biblioteca, o algo que no se lee tal cual, de este tramo o de los que le mandan por caño? */
function llevaLaFirma(tr, n) {
  if (!tr || n > 50) return Boolean(tr);
  // lo que sale de un bucle (`done | …`) es lo de todos sus tramos
  if (tr.palabras[0] && tr.palabras[0].texto === 'done') return true;
  // un heredoc con `$` puede llevarla en una variable que el shell expande
  if (tr.palabras.some((x) => nombraLaFirma(x.texto) || !x.literal) || tr.heredocs.some((h) => nombraLaFirma(h) || /\$/.test(h))) return true;
  return Boolean(tr.desde) && llevaLaFirma(tr.desde, n + 1);
}

function tramoQueSoloLaNombra(tr, marcas, id, ctx = { caño: false, profundidad: 0, cuenta: { n: 0 } }) {
  let p = tr.palabras;
  // las palabras del shell delante (`do`, `then`, `!`) no son el programa
  while (p.length && p[0].literal && PALABRAS_DEL_SHELL.has(p[0].texto)) p = p.slice(1);
  if (!p.length) return !tr.heredocs.some(nombraLaFirma);
  const w = p.map((x) => x.texto);
  const nombraTalCual = w.some(nombraLaFirma) || tr.heredocs.some(nombraLaFirma);
  // una palabra que no está escrita tal cual (una variable, una sustitución) o lo que llega por un caño puede ser ella
  const nombra = nombraTalCual || p.some((x) => !x.literal) || ctx.caño || tr.heredocs.some((h) => /[$`]/.test(h));
  // una redirección (que no tira la salida) escribe una copia o le da la biblioteca a un programa por la entrada
  if (w.some((x) => /[<>]/.test(x))) return false;
  // `for x in …`: la lista va a una variable, que se mira donde se usa. Sólo escrita tal cual y sin nombrarla, y con una
  // variable corta en minúsculas: `PATH` o el `path` de zsh cambian dónde busca el shell el programa que sigue
  if (p[0].literal && w[0] === 'for') return /^[a-z_][a-z0-9_]{0,2}$/.test(w[1] || '') && w[2] === 'in' && !ctx.caño && p.every((x) => x.literal) && !w.some(nombraLaFirma);
  let k = 0;
  while (k < p.length && ASIGNACION.test(w[k])) k += 1;
  if (k > 0) {
    // con subíndice puede cambiar qué corre un nombre (`commands[cat]=…` en zsh, `BASH_CMDS[cat]=…` en bash)
    if (w.slice(0, k).some((x) => /^[A-Za-z_]\w*\[/.test(x))) return false;
    // delante de un programa, una asignación le cambia el entorno; sola, cambia el de los que siguen si es una variable
    // que ya está exportada y decide qué se corre (PATH, NODE_OPTIONS, las de git…)
    if (k < p.length) return false;
    if (w.some(nombraLaFirma) || p.some((x) => !x.literal)) marcas.copia.add(id);
    return w.every((x) => !VARIABLE_QUE_CORRE.test(x.split('=')[0].replace(/\[.*$/, '').replace(/\+$/, '')));
  }
  if (!p[0].literal || nombraLaFirma(w[0])) return false;
  const prog = base(w[0]);
  // un programa con ruta (`./x`, `/bin/cat`) puede ser cualquier cosa
  if (/[\\/]/.test(w[0])) { marcas.corre.add(id); return !nombra; }
  if (ENVOLTORIOS.has(prog)) return false;
  // lo que recibe un caño desde un tramo que la lleva sólo puede ser un lector de la lista
  if (ctx.caño && !tramoQueNoLaCorre({ ...tr, palabras: p })) return false;
  // git corre ganchos con estos subcomandos: con una copia en otro tramo, la puede correr
  if (prog === 'git' && /^(commit|merge|rebase|checkout|switch|pull|am|cherry-pick|revert|stash|push|worktree|reset)$/.test(w.find((x, i) => i > 0 && !x.startsWith('-') && w[i - 1] !== '-C') || '')) marcas.corre.add(id);
  if (tramoQueNoLaCorre({ ...tr, palabras: p })) return true;
  // un lector de la lista que no pasó su examen (una opción que escribe, `rg --pre`, `sed -i`) no se mira de nuevo
  if (NO_LA_CORREN.has(prog) || prog === 'sed') return false;
  if (prog === 'git') {
    const noLiteral = p.some((x, i) => !x.literal && !(i > 0 && w[i - 1] === '-C'));
    return !nombraTalCual && !noLiteral && !ctx.caño && gitSinPeligro(w);
  }
  if (prog === 'find') { if (w.some((x) => /^-(exec|execdir|ok|okdir)$/.test(x))) return false; return !nombra; }
  if (INTERPRETES.has(prog)) return interpreteQueSoloLaNombra(p, tr, 'node', marcas, id, ctx);
  if (SHELLS_DE_GUION.has(prog)) return interpreteQueSoloLaNombra(p, tr, 'shell', marcas, id, ctx);
  if (LENGUAJES.has(prog)) return interpreteQueSoloLaNombra(p, tr, /^python/.test(prog) ? 'python' : 'lenguaje', marcas, id, ctx);
  if (AWKS.has(prog)) return awkQueSoloLaNombra(p, tr, marcas, id);
  if (COPIAN.has(prog)) { marcas.copia.add(id); return !nombra; }
  if (DATOS.has(prog)) {
    if (prog === 'printf' && w.includes('-v')) return false;
    // los alias y las extensiones de gh corren programas
    if (prog === 'gh' && ['alias', 'extension', 'ext'].includes(w[1])) return false;
    return w.every((x) => !nombraLaFirma(x) || !CARGA.test(x));
  }
  // cualquier otro programa puede correr lo que recibe: sin nombrarla, puede correr una copia
  marcas.corre.add(id);
  return !nombra;
}

/** git sin `-c`, sin un subcomando que cambie su configuración o abra otro programa, y sin una opción que corra algo. */
function gitSinPeligro(w) {
  let k = 1;
  while (w[k] === '--no-pager' || (w[k] === '-C' && k + 1 < w.length)) k += w[k] === '-C' ? 2 : 1;
  if (!w[k] || w[k].startsWith('-') || GIT_PELIGRO.has(w[k])) return false;
  return !w.slice(k).some((x) => /^(--exec|--upload-pack|--receive-pack|--open|-x$|-O|--ext-diff|--textconv)/.test(x));
}

/**
 * node, bun, un shell o un lenguaje: con un guion escrito tal cual que no es la biblioteca, sin código en las opciones y
 * con todas sus palabras escritas tal cual, lo que le sigue es dato. Sin guion (lee su programa de la entrada, o de un
 * heredoc), el programa es el texto del heredoc.
 */
function interpreteQueSoloLaNombra(p, tr, familia, marcas, id, ctx) {
  marcas.corre.add(id);
  if (p.some((x) => !x.literal)) return false;
  // un heredoc con `$`: sin comillas en el delimitador, el shell le pone el valor de una variable antes de pasárselo
  if (tr.heredocs.some((h) => /[$`]/.test(h))) return false;
  const w = p.map((x) => x.texto);
  let i = 1;
  while (i < w.length && /^[-+]/.test(w[i]) && w[i] !== '-') {
    if (w[i] === '--') { i += 1; break; }
    const conValor = familia === 'node' && OPCION_DE_NODE_CON_VALOR.test(w[i]);
    if (!conValor && !OPCION_SIN_VALOR[familia].test(w[i])) return false;
    i += 1;
  }
  const guion = w[i];
  if (familia === 'node' && SUBCOMANDOS_DE_NODE.has(guion)) return false;
  const nombraLosArgumentos = w.slice(i + 1).some(nombraLaFirma);
  if (guion === undefined || ENTRADA.test(guion)) {
    // el programa llega por la entrada: de un caño (cualquier cosa) o de un heredoc, que se mira entero; con la biblioteca
    // en los argumentos, el programa la recibe
    if (ctx.caño || nombraLosArgumentos || !tr.heredocs.length) return false;
    if (familia === 'shell') return tr.heredocs.every((h) => tramosQueSoloLaNombran(h, ctx.profundidad + 1, marcas, ctx.cuenta));
    return tr.heredocs.every((h) => programaQueSoloLaNombra(h, marcas, id));
  }
  if (nombraLaFirma(guion)) return false;
  for (let j = i + 1; j < w.length; j += 1) {
    if (!nombraLaFirma(w[j])) continue;
    // una salida que la nombra la reescribe
    if (/^(--output|-o|--out)$/.test(w[j - 1]) || /^--(output|out)=/.test(w[j]) || CARGA.test(w[j])) return false;
  }
  return tr.heredocs.every((h) => !nombraLaFirma(h) || !(CARGA.test(h) || CORRE_PROGRAMAS.test(h)));
}

/** awk: el primer argumento que no es opción es su programa, salvo con `-f`. */
function awkQueSoloLaNombra(p, tr, marcas, id) {
  marcas.corre.add(id);
  if (p.some((x) => !x.literal) || tr.heredocs.some((h) => /\$/.test(h))) return false;
  const w = p.map((x) => x.texto);
  if (w.some((x) => /^(-[efiE]|--)/.test(x))) return false;
  let i = 1;
  while (i < w.length && w[i].startsWith('-')) i += /^-[vF]$/.test(w[i]) ? 2 : 1;
  const programa = w[i] || '';
  // awk corre programas con system(), `|` o getline (lo que le llega por la entrada puede ser la ruta), y escribe con `>`
  if (/[|]|system\s*\(|getline/.test(programa)) return false;
  if (/>/.test(programa)) marcas.copia.add(id);
  return programaQueSoloLaNombra(programa, marcas, id) && w.slice(i + 1).every((x) => !nombraLaFirma(x) || !CARGA.test(x));
}

/** El texto de un programa (un heredoc, el de awk): si la nombra, no la carga ni corre programas; si la abre, copia. */
function programaQueSoloLaNombra(texto, marcas, id) {
  // un programa puede llegar a ella de mil formas (un alias de require, un exec importado con otro nombre): si la nombra,
  // frena; si escribe un archivo, es una copia
  if (nombraLaFirma(texto)) return false;
  if (ABRE_ARCHIVOS.test(texto) || /\bwrite\w*\s*\(|['"][wa]\+?['"]/.test(texto)) marcas.copia.add(id);
  return true;
}

const base = (t) => t.replace(/\{[^}]*\}/g, '').split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '');
// el guion que nombra la palabra: `marker` o `pipeline` (con o sin `.js`, con cualquier ruta), o null
const guionDe = (t) => { const m = /^(marker|pipeline)(\.js)?$/.exec(base(t)); return m ? m[1] : null; };
const NOMBRA_GUION = /marker|pipeline/i;
const CORRE_NODE = /(^|[\s;&|(]|\/)(node|nodejs|bun)(\.exe)?\s/i;
const NODES = new Set(['node', 'nodejs', 'bun']);
// el valor de una variable que no se ve, pero que el shell no parte (ver `llamadas`)
const SIN_PARTIR = Object.freeze({ sinPartir: true });
// las opciones de `node` que llevan su valor en la palabra siguiente: ese valor no es el guion
const NODE_CON_VALOR = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader', '-C', '--conditions']);
// las opciones de `node` cuyo valor es el código que corre: con ellas no hay guion, y lo que sigue son argumentos del
// código. Un `marker.js` o `pipeline.js` escrito entre ellos se lee igual, palabra por palabra. Lo que el código arme
// por su cuenta no se lee: apagar el pase pide la constancia firmada por el dueño, y esconder la bandera no lo apaga
const NODE_INLINE_CODE = new Set(['-e', '-p', '-pe', '--eval', '--print']);

/** El programa del tramo: saltea asignaciones, redirecciones y prefijos (`sudo`, `xargs`) con sus opciones. */
function programa(palabras) {
  let i = 0;
  let porXargs = false;
  while (i < palabras.length) {
    const t = palabras[i].texto;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t) || /^\d*[<>]/.test(t)) { i++; continue; }
    const b = base(t);
    if (PREFIJOS.has(b)) {
      if (b === 'xargs') porXargs = true;
      i++;
      while (i < palabras.length && palabras[i].texto.startsWith('-')) i++;
      continue;
    }
    break;
  }
  return { i, nombre: i < palabras.length ? base(palabras[i].texto) : '', porXargs };
}

/** Las llamadas a `marker.js` que ejecuta el comando. */
function llamadas(cmd, { shell = 'bash' } = {}, hondo = 0) {
  const fuera = [];
  // sin comillas ni barras invertidas, y con la barra invertida + salto de línea unida: `pipe''line.js` y `pipe\⏎line.js`
  // son `pipeline.js` para el shell. Un comando que corre `node` se lee siempre: el guion puede venir con el nombre
  // armado por el shell (`pipelin?.js`, `mar$'k'er.js`)
  const plano = String(cmd).replace(/\\\r?\n/g, '').replace(/["'\\`]/g, '');
  if (hondo > 4 || !(NOMBRA_GUION.test(plano) || CORRE_NODE.test(plano))) return fuera;
  const { tramos: lista, subs, abierta } = tramos(cmd, shell);
  for (const interno of subs) fuera.push(...llamadas(interno, { shell }, hondo + 1));
  // las variables asignadas con un valor literal en este comando (`F=--trust-ran; …`): escapeDe las lee por su valor.
  // Cuenta sólo una asignación de verdad: delante del programa o como argumento de `export`, `declare`, `local`,
  // `readonly` o `typeset` (`echo F=--ok` no asigna nada). Una variable que también toma valor de otra forma (`for F in`,
  // `read F`, `printf -v F`, `F+=`), asignada dos veces con valores distintos o con un valor que no se ve, no tiene
  // valor conocido (null)
  const asig = {};
  const anotar = (nombre, v) => { asig[nombre] = Object.prototype.hasOwnProperty.call(asig, nombre) && asig[nombre] !== v ? null : v; };
  const DECLARA = new Set(['export', 'declare', 'local', 'readonly', 'typeset']);
  // Un valor que no se ve pero que el shell no parte en palabras ni arma como un comodín (SIN_PARTIR): variables de la
  // sesión con texto fijo, sin espacios (`T=$CLAUDE_JOB_DIR/tmp`), o la carpeta de un `mktemp` (`T=$(mktemp -d)`). Con
  // eso `node $T/uno.js` corre un guion de nombre a la vista, como `node $CLAUDE_JOB_DIR/tmp/uno.js`. No vale si el
  // comando escribe un texto que nombra marker o pipeline (un heredoc, o un tramo que no corre node): el guion que
  // escribe puede ser la firma, y se sigue leyendo como cualquiera de los dos (T-1145)
  const s = String(cmd);
  const escribeGuion = lista.some((t) => (t.heredocs || []).some((h) => NOMBRA_GUION.test(h))
    || (!NODES.has(programa(t.palabras).nombre) && t.palabras.some((w) => NOMBRA_GUION.test(w.texto))));
  // cada asignación, también entre comillas (`export "T=…"`), es un `mktemp` de verdad (no una función con ese nombre)
  const deMktemp = (nombre) => {
    if (/(?:^|[\s;&|(){])(?:function\s+mktemp\b|mktemp\s*\(\s*\)|alias\s+mktemp=)/.test(s)) return false;
    const hallados = [...s.matchAll(new RegExp(`(?<![\\w$])${nombre}\\+?=`, 'g'))];
    return hallados.length > 0 && hallados.every((m) => /^"?\$\(\s*mktemp(?:\s+-[A-Za-z]+)*(?:\s+[\w./-]+)?\s*\)"?(?=[\s;&|)]|$)/.test(s.slice(m.index + m[0].length)));
  };
  const fija = (n) => !Object.prototype.hasOwnProperty.call(asig, n) || asig[n] === SIN_PARTIR
    || (typeof asig[n] === 'string' && !/[\s*?[]/.test(asig[n]));
  const sinPartir = (nombre, v) => {
    if (escribeGuion) return false;
    if (v === '$(…)') return deMktemp(nombre);
    if (/[\s*?[\]`]|\$\(/.test(v) || v.replace(/\$(?:[A-Za-z_]\w*|\{[A-Za-z_]\w*\})/g, '').includes('$')) return false;
    return [...v.matchAll(/\$\{?([A-Za-z_]\w*)/g)].every((x) => fija(x[1]));
  };
  for (const t of lista) {
    const p = programa(t.palabras);
    const pal = t.palabras;
    const comoAsignacion = (w) => {
      const m = /^([A-Za-z_][A-Za-z0-9_]*)(\+?)=([\s\S]*)$/.exec(w.texto);
      if (m) anotar(m[1], m[2] ? null : w.literal ? m[3] : sinPartir(m[1], m[3]) ? SIN_PARTIR : null);
    };
    pal.slice(0, p.i).forEach(comoAsignacion);
    if (DECLARA.has(p.nombre)) pal.slice(p.i + 1).forEach(comoAsignacion);
    // los nombres que toman valor sin `=`: quedan sin valor conocido
    if (['for', 'select'].includes(p.nombre) && pal[p.i + 1]) anotar(pal[p.i + 1].texto, null);
    if (['read', 'mapfile', 'readarray', 'getopts'].includes(p.nombre)) pal.slice(p.i + 1).forEach((w) => { if (/^[A-Za-z_]\w*$/.test(w.texto)) anotar(w.texto, null); });
    pal.forEach((w, k) => { if (w.texto === '-v' && pal[k + 1] && /^[A-Za-z_]\w*$/.test(pal[k + 1].texto)) anotar(pal[k + 1].texto, null); });
    // `F+=b` en cualquier lugar del tramo (el lector de programas no lo toma por asignación)
    pal.forEach((w) => { const m = /^([A-Za-z_][A-Za-z0-9_]*)\+=/.exec(w.texto); if (m) anotar(m[1], null); });
  }
  // una comilla sin cerrar: el resto del comando no se puede leer (puede ser un `marker.js clear`; un comando que sólo
  // nombra `pipeline` no cierra nada)
  if (abierta && /marker/i.test(plano)) fuera.push({ guion: 'marker', sub: null, args: [], dudosa: true });
  // un shell que lee de la entrada (`echo '…' | sh`) corre cualquier texto del comando
  const leeEntrada = lista.some((t) => {
    const p = programa(t.palabras);
    return SHELLS.has(p.nombre) && !t.palabras.slice(p.i + 1).some((w) => /^[-/](c|command|commandwithargs)$/i.test(w.texto));
  });
  for (const t of lista) {
    const p = programa(t.palabras);
    const pal = t.palabras;
    let deTexto = TEXTO.has(p.nombre);
    // el guion que corre `node`: la primera palabra después que no es una opción, ni el valor de una opción que lo
    // lleva aparte (`-r x`), ni el `run` de `bun run`
    let posGuion = -1;
    // con código en línea, la palabra del código: lo que sigue son sus argumentos
    let posCodigo = -1;
    if (NODES.has(p.nombre)) {
      for (let k = p.i + 1; k < pal.length; k++) {
        const x = pal[k].texto;
        if (NODE_INLINE_CODE.has(x)) { posCodigo = k + 1; break; }
        if (/^--(eval|print)=/.test(x)) { posCodigo = k; break; }
        if (NODE_CON_VALOR.has(x)) { k++; continue; }
        if (/^-/.test(x) || (p.nombre === 'bun' && x === 'run' && k === p.i + 1)) continue;
        posGuion = k;
        break;
      }
    }
    // las herramientas del arnés que guardan o pasan sus textos (`pending.js create --detail "…"`, el encargo de
    // `coordination.js open`, T-1405): un texto que nombra una firma no la pide, en la forma simple (textoDeHerramienta)
    if (posCodigo < 0 && hondo === 0 && textoDeHerramienta(s, lista, t)) deTexto = true;
    for (let m = 0; m < pal.length; m++) {
      const w = pal[m];
      // el guion con un nombre que el shell arma (una variable sola, `$'…'`, un comodín, llaves) y no se puede leer: puede
      // ser cualquiera de los dos, y se lee como los dos. Con la carpeta en variables simples y la última parte escrita
      // (`$S/a.js`, `"${D}/x.js"`) el nombre es fijo, salvo que el shell parta una de esas variables en palabras
      const ultimo = w.texto.split(/[\\/]/).pop();
      const sinVariables = w.texto.replace(/\$(?:[A-Za-z_][A-Za-z0-9_]*|\{[A-Za-z_][A-Za-z0-9_]*\})/g, '');
      const partible = [...w.texto.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)]
        .some((v) => asig[v[1]] === null || (typeof asig[v[1]] === 'string' && /\s/.test(asig[v[1]])));
      const nombreFijo = ultimo !== w.texto && /^[^$*?[{`'"]+$/.test(ultimo) && !/[$`*?[{]/.test(sinVariables)
        && !(w.partida && partible);
      const armado = !guionDe(w.texto) && !nombreFijo && (!w.literal || /[*?[{]/.test(w.texto));
      // un argumento del código en línea que el shell arma con el nombre a la vista (`pipelin?.js`, `$(echo marker.js)`):
      // se lee como un guion escondido, igual que sin el código. De una sustitución el lector guarda sólo `$(…)`: cuenta
      // si el comando nombra alguno de los dos guiones
      const armadoTrasCodigo = posCodigo >= 0 && m > posCodigo && armado
        && (NOMBRA_GUION.test(w.texto.replace(/["'\\`]/g, '')) || /[*?[][^/]*\.js$/i.test(w.texto)
          || (/\$\(…\)|`…`/.test(w.texto) && NOMBRA_GUION.test(plano)));
      const escondido = (m === posGuion && armado) || armadoTrasCodigo;
      const guiones = guionDe(w.texto) ? [guionDe(w.texto)] : escondido ? ['pipeline', 'marker'] : [];
      const guion = guiones[0];
      if (guion) {
        if (deTexto && m !== p.i) continue;
        let args = pal.slice(m + 1);
        // `marker.js{,} clear` se expande a dos `marker.js`: la segunda no es el subcomando
        while (args.length && guionDe(args[0].texto) === guion) { args = args.slice(1); m++; }
        // el subcomando en una variable asignada en el mismo comando (`S=start; pipeline.js $S`) se lee por su valor,
        // partido en palabras como lo parte el shell: vacía, el subcomando es la palabra siguiente (`S=; … $S start`);
        // con varias, la primera es el subcomando y las demás son argumentos
        const enVariable = args.length && !args[0].literal && /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/.exec(args[0].texto);
        if (enVariable && typeof asig[enVariable[1]] === 'string') {
          const partes = asig[enVariable[1]].split(/\s+/).filter(Boolean).map((texto) => ({ texto, literal: true }));
          args = [...partes, ...args.slice(1)];
        }
        const sub = args.length && args[0].literal ? args[0].texto : null;
        // `node --env-file=<archivo> pipeline.js …`: el archivo puede traer variables que el comando no muestra
        const envFile = pal.slice(0, m).some((x) => /^--env-file(-if-exists)?(=|$)/.test(x.texto));
        // `subPalabra`: el subcomando que no se ve, para saber si el shell lo parte y trae una bandera consigo
        const subPalabra = sub === null && args.length ? args[0] : undefined;
        for (const g of guiones) fuera.push({ guion: g, sub, args: args.slice(1), dudosa: sub === null && (p.porXargs || args.length > 0), asig, envFile, porXargs: p.porXargs, ...(subPalabra ? { subPalabra } : {}) });
        // lo que va después de `--` es otro comando que el guion corre (`marker.js run-check <x> -- marker.js …`)
        const corte = args.findIndex((a) => a.literal && a.texto === '--');
        if (corte >= 0 && corte + 1 < args.length) {
          fuera.push(...llamadas(args.slice(corte + 1).map((a) => (/\s/.test(a.texto) ? `'${a.texto.replace(/'/g, '')}'` : a.texto)).join(' '), { shell }, hondo + 1));
        }
        break;
      }
      // un texto con `marker` o `pipeline` adentro, pasado a un programa que no es de texto: puede ser un comando
      if (/\s/.test(w.texto) && NOMBRA_GUION.test(w.texto) && (!deTexto || leeEntrada)) {
        fuera.push(...llamadas(w.texto, { shell: /^(pwsh|powershell|iex|invoke-expression)$/.test(p.nombre) ? 'powershell' : shell }, hondo + 1));
      }
    }
    // el cuerpo de un heredoc es un comando si lo lee un shell (`bash <<EOF`, `cat <<EOF | bash`)
    const destino = t.heredocs.length ? lista[lista.indexOf(t) + 1] : null;
    const aShell = SHELLS.has(p.nombre) || (destino && destino.desde === t && SHELLS.has(programa(destino.palabras).nombre));
    for (const cuerpo of t.heredocs) if (aShell || leeEntrada) fuera.push(...llamadas(cuerpo, { shell }, hondo + 1));
  }
  return fuera;
}

/**
 * Lo que la llamada pide decidir a la persona: 'set-autonomous', 'cerrar la ejecución', 'force-manual', 'trust-ran',
 * 'no-deep-review' (un `--env-file` delante de los guiones del pase; la bandera sola es un pedido), la variable que un `--env-file` puede traer ('TYCON_MUTATION_CHECK', 'TYCON_STORY_REVIEW') o null. `sid` es la sesión del pedido (para `clear-session` de otra sesión, que no cierra esta ejecución).
 */
// Las opciones que llevan valor, por guion: lo que va después de una de ellas es su valor (`--repo $PWD`). Las de
// `pipeline.js` se leen de su propio lector de opciones (las que consumen `argv[++i]`), así una opción nueva no queda
// afuera; las de `marker.js`, que lee sus opciones por subcomando, van en una lista. Cada guion usa sólo las suyas: una
// opción del otro (`pipeline.js … --tests "$(…)"`) el guion la ignora y lee lo que sigue como bandera. Lo que sigue a
// cualquier otra opción, o a una que no se conoce, puede ser la bandera.
const CON_VALOR_MARKER = ['--files', '--reason', '--run', '--result', '--model', '--classes', '--tests', '--own', '--in',
  '--deferred', '--type', '--approved', '--approved-by', '--delegated-by', '--agent', '--relayed-by', '--quote', '--debt',
  '--rule', '--file', '--iter', '--story', '--repo', '--mockup-approved', '--evidence-dir', '--max-mutants', '--cost-tier',
  '--session-model', '--for-session', '-r'];
const conValorCache = {};
function opcionesConValor(guion) {
  if (guion !== 'pipeline') return conValorCache.marker || (conValorCache.marker = new Set(CON_VALOR_MARKER));
  if (conValorCache.pipeline) return conValorCache.pipeline;
  const set = new Set();
  try {
    // pipeline.js está partido en lib/pipeline-*.js: el lector de argumentos vive en una de sus partes
    const fs = require('fs');
    const path = require('path');
    const partes = fs.readdirSync(__dirname).filter((f) => /^pipeline-.+\.js$/.test(f)).sort().map((f) => path.join(__dirname, f));
    const src = [path.join(__dirname, '..', 'pipeline.js'), ...partes].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    const i = src.indexOf('function parseArgs');
    const cuerpo = i >= 0 ? src.slice(i, src.indexOf('\n}\n', i)) : '';
    for (const linea of cuerpo.split('\n')) {
      if (!/argv\[\+\+i\]|argv\[i \+ 1\]/.test(linea)) continue;
      for (const m of linea.matchAll(/t === '(-{1,2}[\w-]+)'/g)) set.add(m[1]);
    }
  } catch { /* sin el lector de pipeline.js ninguna opción lleva valor: todo se lee del lado que frena */ }
  conValorCache.pipeline = set;
  return set;
}

/**
 * `pide(bandera)`: si los argumentos de la llamada pueden llevar `bandera`, a la vista o escondida en un argumento que
 * no se ve. La usa escapeDe y la ventana de permiso (owner-window.js), con la misma lectura.
 */
function lectorDeBanderas(llamada) {
  const { sub, args } = llamada;
  const asig = llamada.asig || {};
  const lit = (a) => a && a.literal;
  // las palabras de un argumento: el literal, o las del valor de una variable sola asignada con un valor literal en el
  // mismo comando (`F=--trust-ran; … $F`). Sin comillas, el shell parte el valor en palabras (`OPTS="--story s
  // --no-deep-review"`): se miran todas. `undefined` si no se puede saber
  const valorDe = (a) => {
    if (lit(a)) return [a.texto];
    const m = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/.exec(a.texto);
    return m && typeof asig[m[1]] === 'string' ? asig[m[1]].split(/\s+/).filter(Boolean) : undefined;
  };
  // un archivo de `--files` escrito con variables: una o más variables y después texto fijo con una barra o un punto
  // (`$W/a.sh`, `${D}x.md`). Cualquier otra forma (una variable sola sin valor conocido, un `$(…)`, comillas que lo
  // esconden) puede ser la bandera
  const archivoConVariables = (a) => /^(\$\{?[A-Za-z_][A-Za-z0-9_]*\}?)+[^$`]*[/.][^$`]*$/.test(a.texto);
  const conValor = opcionesConValor(llamada.guion);
  // ¿el shell puede partir este argumento en varias palabras, una de ellas la bandera? Sin comillas, la salida de un
  // `$(…)` sí; una variable, sólo si tomó en este mismo comando un valor que no se ve (`read F`, `for F in`). Una
  // variable que viene del ambiente de la sesión (`$PWD`, `$S` sin asignar acá) no la escribe el comando
  const puedeTraerOtra = (a) => !!a.partida && (/\$\(…\)|`…`/.test(a.texto)
    || [...a.texto.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)].some((m) => asig[m[1]] === null
      || (typeof asig[m[1]] === 'string' && /\s/.test(asig[m[1]]))));
  // `--force-manual`, `--trust-ran` o `--no-deep-review` en un argumento que no se ve (`$F`) se lee del lado que frena,
  // salvo que sea el valor de la opción de antes que lleva valor (`--repo $PWD`, `-x "$V"`), un argumento de posición
  // (`set-check "$N" green`: el nombre y el estado) o un archivo de `--files` (lo que la sigue hasta la próxima opción,
  // si tiene la forma de `archivoConVariables`). Una variable asignada en el mismo comando se lee por su valor; en
  // `--files`, uno que empieza con «--» también cuenta. En `marker.js`, lo que va después de `--` es otro comando (el de
  // `run-check`); en `pipeline.js` no hay corte: su lector de opciones no se detiene en `--`.
  const posicionales = sub === 'set-check' ? 2 : 0;
  const pide = (bandera) => {
    // con los argumentos por `xargs`, vienen de un tubo y no se ven
    if (llamada.porXargs) return true;
    // el subcomando que no se ve y que el shell parte (`$(echo check-count --trust-ran)`, `read S; … $S`) trae lo que quiera
    if (sub === null && llamada.subPalabra && puedeTraerOtra(llamada.subPalabra)) return true;
    const fin = llamada.guion === 'marker' && sub === 'run-check' ? args.findIndex((a) => a.literal && a.texto === '--') : -1;
    // una redirección y su destino (`> "$X/a.json"`, `2>$E`) no son argumentos: no traen una bandera
    const propios = (fin >= 0 ? args.slice(0, fin) : args).filter((a) => !a.redir);
    let enFiles = false;
    // la palabra que una opción con valor se come; una opción comida como valor (`--story --repo "$F"`) no se come la
    // siguiente, y lo que sigue queda suelto
    let comida = -1;
    return propios.some((a, i) => {
      if (lit(a) && /^-/.test(a.texto) && i !== comida) {
        enFiles = a.texto === '--files';
        if (!enFiles && conValor.has(a.texto)) comida = i + 1;
        return a.texto === bandera;
      }
      const v = valorDe(a);
      if (enFiles) return v !== undefined ? v.some((w) => w === bandera || w.startsWith('--')) : !archivoConVariables(a) || puedeTraerOtra(a);
      if (v !== undefined) return v.includes(bandera);
      return i >= posicionales && !(i === comida && !puedeTraerOtra(a));
    });
  };
  return pide;
}

/** El id de la firma `guion` del comando entero en su forma canónica, o null (owner-window.js, que lee este archivo). */
function canonicaDe(comando) {
  let ow;
  try {
    ow = require(require('path').join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'owner-window.js'));
  } catch (e) {
    // sin la ventana, la forma canónica se trata como escape y el freno la niega; el motivo queda en el registro
    try {
      const path = require('path');
      const dir = require('./state-dir.js').stateDir();
      require('fs').mkdirSync(dir, { recursive: true });
      require('fs').appendFileSync(path.join(dir, 'hook-errors.log'),
        `[${new Date().toISOString()}] marker-command: no cargó owner-window.js (${e && e.message}); la forma canónica se lee como escape\n`);
    } catch (_) { /* el registro es ayuda: el freno sigue negando igual */ }
    return null;
  }
  const c = ow.canonicaDe(String(comando));
  return c ? c.id : null;
}

function escapeDe(llamada, sid, comando = null) {
  const { sub, args } = llamada;
  const lit = (a) => a && a.literal;
  const pide = lectorDeBanderas(llamada);
  // el comando entero en la forma canónica de la firma la pide su guion en la ventana: no es un escape del freno
  const porSuGuion = (esc) => comando != null && canonicaDe(comando) === `escape:${esc}`;
  // el control de `expect-red` es la matriz o un control común: el mismo criterio que owner-window.js esRojoDeUnControl
  const rojoDeUnControl = (texto) => { const c = String(texto == null ? '' : texto).trim(); return c !== '' && !c.startsWith('-') && c !== 'acmatrix'; };
  if (llamada.guion === 'pipeline') {
    // `check-count --trust-ran`: la lista de revisores la da el agente y el arnés no la vio correr
    if (sub === 'check-count') return pide('--trust-ran') && !porSuGuion('trust-ran') ? 'trust-ran' : null;
    // `--no-deep-review` es un pedido: el pase se saltea sólo con la firma `adversarial-skip`, y la bandera no pide otra.
    // Un `--env-file` delante del guion al arrancar la historia o al consultar el portón sí: puede traer una variable que
    // cambia la decisión del pase (el umbral de densidad) sin que el comando la muestre
    if (sub === 'start' || sub === 'deep-review-gate') return llamada.envFile ? 'no-deep-review' : null;
    // la revisión de la historia (`validators`, su nombre viejo y su portón): el archivo puede traer TYCON_STORY_REVIEW
    if (llamada.envFile && ['validators', 'validadores', 'story-review-gate', null].includes(sub)) return 'TYCON_STORY_REVIEW';
    // sin subcomando a la vista: puede ser `check-count`, o el portón del pase con un `--env-file`
    if (sub === null && llamada.dudosa) return pide('--trust-ran') ? 'trust-ran' : llamada.envFile ? 'no-deep-review' : null;
    return null;
  }
  // cerrar las pruebas (por su nombre, el del marcador viejo o en una variable): el archivo puede traer TYCON_MUTATION_CHECK.
  // El nombre se compara sin los espacios de los costados, como lo lee marker.js
  if (sub === 'complete-step' && llamada.envFile && (!args[0] || !lit(args[0]) || ['run-tests', 'implement', '4'].includes(args[0].texto.trim()))) return 'TYCON_MUTATION_CHECK';
  // `set-check <nombre> <estado> --force-manual`: un control declarado a mano, en cualquier estado
  if (sub === 'set-check') return pide('--force-manual') && !porSuGuion('force-manual') ? 'force-manual' : null;
  // `mark-adversarial-skipped`: el salteo lo decide el portón que llama, con la firma `adversarial-skip`; un `--env-file`
  // delante puede traerle una variable que cambia esa decisión
  if (sub === 'mark-adversarial-skipped') return llamada.envFile ? 'no-deep-review' : null;
  // sin subcomando a la vista (por `xargs`, en una variable, tras una comilla sin cerrar): puede ser `clear`, o el
  // salteo con un `--env-file`, que frena siempre, también con la ejecución en verde o sin ejecución
  if (sub === null) return !llamada.dudosa ? null : llamada.envFile ? 'no-deep-review' : 'cerrar la ejecución';
  if (sub === 'set-autonomous') {
    const v = args[0];
    return (lit(v) && ['true', '1', 'on'].includes(v.texto)) || porSuGuion('set-autonomous') ? null : 'set-autonomous';
  }
  if (sub === 'clear') return 'cerrar la ejecución';
  // cerrar la historia como deuda, o registrar un rojo como esperado: siempre lo decide la persona. El rojo de un control
  // va con la firma de cerrar como deuda; el de la matriz tiene la suya, que muestra los criterios y la fecha, y un
  // control que no se ve (`expect-red "$C"`) puede ser la matriz. En su forma canónica las pide su guion en la ventana
  if (sub === 'close-as-debt') return porSuGuion('cerrar-como-deuda') ? null : 'cerrar como deuda';
  if (sub === 'expect-red') {
    const deUnControl = !!args[0] && lit(args[0]) && rojoDeUnControl(args[0].texto);
    if (deUnControl) return porSuGuion('cerrar-como-deuda') ? null : 'cerrar como deuda';
    return porSuGuion('rojo-esperado-de-la-matriz') ? null : 'rojo esperado de la matriz';
  }
  // la propia o la de otra sesión: cerrar una ejecución abierta lo decide la persona, desde cualquier sesión. De quién es
  // la ejecución lo mira el freno (run-close.js): la de la sesión nombrada
  if (sub === 'clear-session') return 'cerrar la ejecución';
  // `update-story-status <historia> <estado>`: cuenta el estado; la ruta puede venir en una variable
  if (sub === 'update-story-status') {
    const v = args[1];
    if (!v) return null;
    return !lit(v) || ['review', 'done'].includes(v.texto.toLowerCase()) ? 'cerrar la ejecución' : null;
  }
  return null;
}

/**
 * La salida de una ejecución perdida (lib/open-runs.js): `marker.js clear-session <sesión> --lost` o `marker.js restore
 * <sesión>`. Pide la frase del dueño siempre, también sin marcador y para otra sesión. Un argumento que no se ve después
 * de la sesión puede ser `--lost`. Devuelve `{ sesion }` (null si la sesión no se ve) o null; `restore` suma `destino`, la
 * sesión de `--for-session` si se ve: es la que el restore escribe.
 */
function salidaPerdida(llamada) {
  if (!llamada || llamada.guion !== 'marker') return null;
  const a = llamada.args || [];
  const sesion = a[0] && a[0].literal ? a[0].texto : null;
  if (llamada.sub === 'restore') {
    const i = a.findIndex((x) => x.literal && x.texto === '--for-session');
    return { sesion, ...(i >= 0 && a[i + 1] && a[i + 1].literal ? { destino: a[i + 1].texto } : {}) };
  }
  if (llamada.sub === 'clear-session' && (llamada.porXargs || a.slice(1).some((x) => !x.literal || x.texto === '--lost'))) return { sesion };
  return null;
}

/**
 * La huella de un rojo esperado: el control, sus pruebas (ordenadas, sin repetir) y la fecha de vencimiento. La anota el
 * freno con la constancia de la firma y la compara `marker.js expect-red`: así la firma vale para la lista y la fecha que
 * mostró la ventana, no para otras.
 */
function detalleDelRojoEsperado(control, pruebas, fecha) {
  const lista = [...new Set((pruebas || []).map((t) => String(t).trim()).filter(Boolean))].sort();
  // la fecha se recorta acá, del lado del freno y del de marker.js: con espacios alrededor es la misma firma
  const dia = String(fecha == null ? '' : fecha).trim();
  return require('crypto').createHash('sha256').update(`${control}|${lista.join(',')}|${dia}`).digest('hex');
}

/**
 * La huella de una llamada `expect-red`, leída de sus argumentos (`<control> --tests <lista> --until <fecha>`), o null si
 * alguno no está escrito tal cual: sin la huella, `marker.js` no acepta la constancia.
 */
function detalleDeLaLlamada(llamada) {
  if (!llamada || llamada.sub !== 'expect-red') return null;
  const a = llamada.args || [];
  if (a.some((x) => !x.literal)) return null;
  const valor = (n) => { const i = a.findIndex((x) => x.texto === n); return i >= 0 && a[i + 1] ? a[i + 1].texto : null; };
  const control = a[0] ? a[0].texto : null;
  const pruebas = valor('--tests');
  const fecha = valor('--until');
  if (!control || !pruebas || !fecha) return null;
  return detalleDelRojoEsperado(control, pruebas.split(','), fecha);
}

module.exports = { llamadas, escapeDe, lectorDeBanderas, salidaPerdida, tramos, detalleDelRojoEsperado, detalleDeLaLlamada, leerFirma, sinTextosQueSeEscriben, destinoComun, PIPELINE_LEE, PIPELINE_LISTA };

// El freno de seguridad pregunta por acá, con el comando en la entrada. Sin respuesta clara, ese freno frena.
if (require.main === module && process.argv[2] === '--sign-gate') {
  let respuesta = '?';
  try { respuesta = { lee: '0', corre: '1', ilegible: '?' }[leerFirma(require('fs').readFileSync(0, 'utf8'))]; } catch { /* queda «no se sabe» */ }
  process.stdout.write(`firma=${respuesta}\n`);
}

// También pregunta si el comando entero sólo lee o guarda en git (`no-borra=1`): su texto puede nombrar un borrado sin
// hacerlo, como el patrón de un grep o el mensaje de un commit. Lo dudoso es `0`
if (require.main === module && process.argv[2] === '--fs-reads') {
  let l = { ilegible: true };
  try { l = lectura(String(require('fs').readFileSync(0, 'utf8')).replace(REDIRECCION_INOCUA, '$1'), 0, tramoQueNoBorra); } catch { /* queda «no se sabe» */ }
  process.stdout.write(`no-borra=${!l.ilegible && l.todoLee ? 1 : 0}\n`);
}

// El mismo freno pregunta qué queda del comando sin los textos que sólo se escriben: `sin-textos=1` y el resto, o
// `sin-textos=0` si no hay nada que quitar o no se entiende (y el freno mira el comando entero)
if (require.main === module && process.argv[2] === '--without-written-text') {
  let resto = null;
  try { resto = sinTextosQueSeEscriben(require('fs').readFileSync(0, 'utf8')); } catch { /* queda «no se sabe» */ }
  process.stdout.write(resto === null ? 'sin-textos=0\n' : `sin-textos=1\n${resto}`);
}
