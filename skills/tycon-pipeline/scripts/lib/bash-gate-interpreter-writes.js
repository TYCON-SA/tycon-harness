'use strict';
/**
 * bash-gate-interpreter-writes.js — una parte de on-bash-write-gate.js, el freno de escrituras por consola: lo que
 * escribe el programa de un intérprete cuando el freno no puede leer adónde (T-1894, historia 10.32).
 *
 * El freno ya lee las escrituras a la vista del programa de un intérprete (`open('x', 'w')`, `writeFileSync('x')`, una
 * ruta asignada a una variable y escrita después). Lo que no puede leer pasaba sin carril en el repo del arnés, aunque
 * escribiera un control grave: el programa que llama a un shell (`os.system`, `subprocess`, `child_process`,
 * `do shell script`), el que corre código armado (`exec`, `eval`), el que escribe con una forma que el lector de
 * destinos no sigue (`fileinput`, `openSync`, `shutil`, `file_put_contents`, `Deno.write…`), la ruta armada que no se
 * lee (`os.path.join(d, x)`, `glob`, `sys.argv`) y `ruby -i`. Cada uno es una escritura desconocida: sin camino rápido,
 * se juzga como escritura a lo grave que nombra el programa y a la carpeta donde corre. En el repo del arnés esa carpeta
 * tiene controles graves, y frena pidiendo el camino rápido. Ante la duda, frena.
 *
 * Lee el comando con el lector común (`leerComando` de scripts/lib/shell-parse.js): qué intérprete corre, en qué
 * carpeta, con qué palabras y qué heredoc recibe; y el código, que el lector separa como texto. Ningún patrón propio
 * sobre el shell. Sobre el texto del programa sí mira formas, como el resto del freno. No toca el lector: su copia en el
 * freno de producción es byte a byte la compartida, y cambiarlo pide reinstalar ese freno en cada máquina.
 */
const path = require('path');

// el nombre de un intérprete, tal como el lector deja el programa (sin la carpeta): el que corre código
const INTERPRETE = /^(?:python(?:\d+(?:\.\d+)*)?|pypy\d*|ipython\d*|py|node|nodejs|bun|deno|perl|ruby|irb|php|osascript|pwsh|powershell|tsx|ts-node|Rscript|rscript|lua|luajit|julia|raku|elixir|swift|groovy|jshell|expect|tclsh|awk|gawk|mawk|nawk)$/;
// el programa llama a un shell o corre código que el freno no lee (respaldo de la duda del lector, que la da por nombre)
const CORRE_CODIGO = new RegExp([
  String.raw`\b(?:os\.system|os\.popen|os\.exec\w*|os\.spawn\w*|subprocess|commands\.getoutput|pty\.spawn|execSync|execFileSync|spawnSync|child_process|Bun\.spawn|Deno\.(?:run|Command)|IO\.popen|Kernel\.(?:system|exec)|Open3|shell_exec|passthru|proc_open|popen)\b`,
  String.raw`(?<![\w$.])(?:eval|exec|execfile|compile|Function|system|spawn)\s*\(|\bnew\s+Function\b|\b(?:vm|runpy|importlib)\s*\.`,
  String.raw`\b(?:instance_eval|class_eval|module_eval)\b|\bdo\s+shell\s+script\b`,
].join('|'));
// formas de escribir un archivo que el lector de destinos del freno no sigue: la escritura es segura, el destino no
const OTRAS_FORMAS_DE_ESCRIBIR = new RegExp([
  String.raw`\b(?:openSync|fileinput|file_put_contents|fopen|fwrite|Bun\.write)\b`,
  String.raw`\b(?:fs|fsp|promises)\s*\.\s*open\s*\(`,
  String.raw`\bIO\s*\.\s*(?:write|binwrite)\b`,
  String.raw`\bDeno\s*\.\s*(?:write|create|rename|copyFile|remove|truncate|open|symlink|link)\w*`,
  String.raw`\bshutil\s*\.\s*(?:copy\w*|move|rmtree|chown|make_archive|unpack_archive)\s*\(`,
  String.raw`\bos\s*\.\s*(?:open|symlink|link|truncate|chmod|makedirs|mkdir|rename|renames|replace|remove|unlink|rmdir|removedirs|utime)\s*\(`,
  // AppleScript: `write … to file`, `open for access … with write permission`
  String.raw`\bwrite\b[^\n]*\bto\s+file\b|\bopen\s+for\s+access\b`,
].join('|'));
// sólo para cuando el lector común falla: el comando nombra un intérprete en algún lado (de más frena, de menos no)
const NOMBRA_UN_INTERPRETE = /\b(?:python[\d.]*|pypy\d*|node|nodejs|bun|deno|perl|ruby|php|osascript|pwsh|powershell|tsx|ts-node|Rscript|lua|julia|awk|gawk)\b/;
// lo que se cita en el programa sin blancos: una ruta posible (`'scripts/hooks/x.js'`, `"/abs/.githooks"`)
const CITADO = /(['"`])((?:\\.|(?!\1)[^\\\n\s]){1,4096})\1/g;

// los que corren un intérprete con sus palabras (`uv run python -`, `npx tsx -e …`, `poetry run python -c …`)
const LANZADOR = /^(?:uv|uvx|poetry|pipenv|pipx|pdm|rye|hatch|conda|mamba|micromamba|npx|bunx|pnpx|pnpm|yarn|mise|asdf|rtx)$/;
// las opciones de un intérprete que llevan su valor en la palabra siguiente
const OPCION_CON_VALOR = new Set(['-W', '-X', '-r', '-I', '--require', '--import', '--loader', '--experimental-loader', '--env-file']);

/** El intérprete del comando, directo o detrás de un lanzador: `{ nombre, i }` con `i` su lugar en las palabras, o null. */
function interpreteDe(k) {
  const w = k.palabras || [];
  const base = k.programa ? path.basename(String(k.programa)) : '';
  if (INTERPRETE.test(base)) return { nombre: base, i: 0 };
  if (!LANZADOR.test(base)) return null;
  for (let i = 1; i < Math.min(w.length, 12); i++) if (typeof w[i] === 'string' && INTERPRETE.test(path.basename(w[i]))) return { nombre: path.basename(w[i]), i };
  return null;
}

/**
 * Los argumentos que recibe el programa (`sys.argv[1:]`, `process.argv` desde el 2), detrás de su código o del `-` que lo
 * lee de la entrada; node con `-` lo deja en `process.argv[1]`. Hasta la primera palabra que el lector no sabe: desde ahí,
 * no se sabe y cuenta como ruta sin leer.
 */
function argumentosDelPrograma(w, desde, nombre, conGuion) {
  const resto = w.slice(desde + 1);
  // node, perl y ruby siguen leyendo opciones detrás del código (`node -e … --no-warnings x`, `perl -e … -l x`): con una,
  // no se sabe qué lugar ocupa cada argumento, y desde ahí cuenta como ruta sin leer. Python pasa todo al programa
  const opcion = /^python|^pypy/.test(nombre) ? -1 : resto.findIndex((a) => typeof a === 'string' && /^-./.test(a));
  const corte = [resto.indexOf(null), opcion].filter((x) => x >= 0).reduce((a, b) => Math.min(a, b), resto.length);
  const sabidos = resto.slice(0, corte);
  return conGuion && /^(?:node|nodejs|bun|deno|tsx|ts-node)$/.test(nombre) ? ['-', ...sabidos] : sabidos;
}

// los nombres de la entrada como archivo del programa
const LA_ENTRADA = new Set(['-', '/dev/stdin', '/dev/fd/0']);

/**
 * ¿El intérprete lee su programa de la entrada? Sin archivo ni módulo: ninguna palabra suelta, o la entrada como archivo
 * (`-`, `/dev/stdin`, `/dev/fd/0`). El `run` de bun y deno y el lenguaje de osascript (`-l JavaScript`) no son archivos.
 * Una palabra que el lector no sabe puede ser `-`: cuenta como que lee de la entrada.
 */
function leeDeLaEntrada(w, i, nombre) {
  for (let n = i + 1; n < w.length; n++) {
    const a = w[n];
    if (a === null) return true;
    if (a === '-m') return false;
    if (n === i + 1 && a === 'run' && /^(?:bun|deno)$/.test(nombre)) continue;
    if (OPCION_CON_VALOR.has(a) || (a === '-l' && nombre === 'osascript')) { n++; continue; }
    if (/^-./.test(a)) continue;
    return LA_ENTRADA.has(a);
  }
  return true;
}

/**
 * El código que corre cada intérprete del comando, de la lectura del lector común: `{ interprete, codigo, argv, carpeta,
 * correShell }`. Su código es una palabra suya o el heredoc que recibe, si el lector los separó como texto (lo que no
 * corre como comando). El que lee su programa de la entrada y no trae ninguno (`python3 <<< '…'`, `cat <<EOF | python3`)
 * se queda con todo texto que no es de otro, de más y no de menos; el que corre un archivo, no. Lo escrito y corrido
 * después por un intérprete (`cat > p.py <<EOF …; python3 p.py`) también es código.
 */
function codigosDeLaLectura(lectura) {
  const textos = new Set(lectura.textos || []);
  const dudas = lectura.dudas || [];
  const llamaAUnShell = (nombre) => dudas.includes(`el código de ${nombre} puede correr comandos de shell`);
  const out = [];
  const usados = new Set();
  const deLaEntrada = [];
  for (const k of lectura.comandos || []) {
    const it = interpreteDe(k);
    if (!it) continue;
    const w = k.palabras || [];
    const base = { interprete: it.nombre, carpeta: k.carpeta || null, correShell: llamaAUnShell(it.nombre) };
    let propio = false;
    for (let n = it.i + 1; n < w.length; n++) {
      if (typeof w[n] !== 'string' || !textos.has(w[n])) continue;
      propio = true;
      usados.add(w[n]);
      out.push({ ...base, codigo: w[n], argv: argumentosDelPrograma(w, n, it.nombre, false) });
    }
    if (typeof k.heredoc === 'string' && textos.has(k.heredoc)) {
      propio = true;
      usados.add(k.heredoc);
      const guion = w.findIndex((a, n) => n > it.i && LA_ENTRADA.has(a));
      out.push({ ...base, codigo: k.heredoc, argv: guion < 0 ? [] : argumentosDelPrograma(w, guion, it.nombre, true) });
    }
    if (!propio && leeDeLaEntrada(w, it.i, it.nombre)) deLaEntrada.push(base);
  }
  for (const base of deLaEntrada) for (const codigo of textos) if (!usados.has(codigo)) out.push({ ...base, codigo, argv: [] });
  for (const x of lectura.escritoYCorrido || []) {
    if (!x.corrido || x.corrido.porShell || !x.escritura || typeof x.escritura.texto !== 'string') continue;
    const nombre = x.corrido.interprete || 'un intérprete';
    out.push({ interprete: nombre, codigo: x.escritura.texto, argv: [], carpeta: null, correShell: llamaAUnShell(nombre) });
  }
  return out;
}

/**
 * Por qué la escritura del programa no se lee, o null si el freno ya la lee entera (o el programa no escribe nada).
 * `destinosArmados` es el lector de rutas armadas del freno (bash-gate-targets.js).
 */
function motivoDeDuda(c, { destinosArmados }) {
  const codigo = String(c.codigo || '');
  if ((c.correShell || CORRE_CODIGO.test(codigo)) && !(/^(?:node|python)/.test(c.interprete) && onlyLaunchesReaders(codigo))) return `el código de ${c.interprete} puede correr comandos o código que el freno no lee`;
  if (OTRAS_FORMAS_DE_ESCRIBIR.test(codigo)) return `el código de ${c.interprete} escribe con una forma cuyo destino el freno no lee`;
  const sinLeer = destinosArmados('', [{ script: codigo, argv: c.argv || [] }]).filter((a) => !a.literal && !(a.literales && a.literales.length));
  if (sinLeer.length) return `el código de ${c.interprete} escribe a una ruta que no se puede leer (${String(sinLeer[0].expr).slice(0, 60)})`;
  return null;
}

/** Lo que el programa cita y puede ser una ruta: con una barra, un punto de extensión o empezando con `~` o `.`. */
function rutasCitadas(codigo) {
  const out = new Set();
  for (const m of String(codigo || '').matchAll(CITADO)) {
    // sin escapes y tal cual: en una ruta de Windows (`'C:\Users\…'`) la barra invertida es separador, no escape
    for (const t of new Set([m[2].replace(/\\(.)/g, '$1'), m[2]])) if (/[\\/]|^[~.]|\.\w{1,8}$/.test(t)) out.add(t);
    if (out.size >= 2000) break;
  }
  return [...out];
}

// cada llamada que lanza un programa o corre un texto como código, con su primer argumento si está citado
const LAUNCHES = /(?:(?<![\w$.])(?:exec|execfile|eval|system)|\b(?:subprocess|os)\s*\.\s*(?:run|call|system|popen)|\b(?:execSync|execFileSync|execFile|spawnSync|spawn|Popen|check_output|check_call|getoutput))\s*\(\s*\[?\s*(?:(['"`])((?:\\.|(?!\1)[^\\])*)\1)?/g;
// los nombres de lo que lanza, sin su llamada (`const { spawnSync } = require('child_process')`)
const LAUNCHER_NAMES = /\b(?:child_process|subprocess|exec(?:File)?(?:Sync)?|spawn(?:Sync)?)\b(?!\s*\()/g;
// lo que cambia algo o corre otro guion, dicho en los textos del programa
const CHANGES = /(?:^|[\s;&|])(?:checkout|restore|apply|am|merge|reset|stash|rebase|cherry-pick|revert|clean|pull|switch|worktree|clone|commit|push|--ou\S*|node|python[\d.]*|bash|zsh|sh|perl|ruby|osascript)(?=\s|$)/;

/**
 * ¿Lo único que lanza el programa (de node o python) son lectores a la vista (`git show`, `grep`), y no trae ninguna forma de escribir? Ése no
 * escribe nada. De git se tiene que ver algún subcomando, y todo el que se ve tiene que leer. Un programa que no se ve cuál
 * es, otro guion, un texto que corre como código o una orden con más de un programa (`git ls-files | xargs rm`) siguen en duda.
 */
function onlyLaunchesReaders(codigo) {
  const { LECTORES_DE_XARGS, algunOpenEscribe } = require('./bash-gate-expansions.js');
  const { LA_RED_ESCRIBE, guionEscribe } = require('./bash-gate-net.js');
  const { GIT_QUE_LEE } = require('./bash-gate-script-values.js');
  const { spawnGit } = require('./path-resolver.js');
  const lanza = [...codigo.matchAll(LAUNCHES)].map((m) => (/[|;&<>\n]|\\n|\$\(/.test(m[2] || '') ? null : String(m[2] || '').trim().split(/\s+/)[0]));
  const textos = [...codigo.matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)].map((m) => m[2]);
  // los subcomandos: de la orden escrita entera (`git -C x show y`), o de una lista (`['git', 'show', y]`), los que conoce git
  const deGit = lanza.includes('git') ? String(spawnGit(null, ['--list-cmds=builtins,main'], { timeout: 5000 }).stdout || '').split(/\s+/).filter(Boolean) : null;
  const subs = textos.flatMap((t) => (/^\s*git\s+(?:-C\s+\S+\s+|--?[a-z-]+\s+)*(\S+)/.exec(t) || [])[1] || (deGit && deGit.includes(t.trim()) ? t.trim() : []));
  if (deGit && !(deGit.length && subs.length && subs.every((s) => s === 'grep' || GIT_QUE_LEE.test(s)))) return false;
  return lanza.length > 0 && lanza.every((p) => p === 'git' || LECTORES_DE_XARGS.has(p)) && ![CHANGES, LA_RED_ESCRIBE].some((re) => re.test(textos.join(' ')))
    && !CORRE_CODIGO.test(codigo.replace(LAUNCHES, ' ').replace(LAUNCHER_NAMES, ' '))
    && !guionEscribe(codigo) && !algunOpenEscribe(codigo) && !OTRAS_FORMAS_DE_ESCRIBIR.test(codigo) && !/writeFile|appendFile|createWriteStream/.test(codigo);
}

// las letras de opción de perl y ruby: las que traen el código (en la palabra siguiente, si van al final del grupo), las
// que se quedan con el resto del grupo como valor (y con la palabra siguiente, las de CON_VALOR_APARTE, si van al
// final), las que llevan a lo sumo dígitos pegados y siguen con el grupo (`-0pi`, `-W2`, `-lpi`, `-0777`), y `-K`,
// que lleva una letra
const CON_CODIGO = { perl: 'eE', ruby: 'e' };
const CON_VALOR = { perl: 'IMmxC', ruby: 'IrCEFx' };
const CON_VALOR_APARTE = { perl: 'I', ruby: 'IrCEF' };
const CON_DIGITOS = { perl: 'l0', ruby: 'WT0' };

/**
 * `ruby -i` y `perl -i`, por las palabras que dejó el lector: los archivos que editan en el lugar y si alguno no se
 * sabe. Las opciones valen antes y después del código (`ruby -pe '…' -i f`) hasta el primer archivo; en un grupo
 * (`-pi`, `-Mstrict`, `-rfileutils`), la letra con valor se queda con el resto. null si no edita en el lugar.
 */
function edicionEnSitio(k) {
  const nombre = path.basename(String(k.programa || ''));
  if (nombre !== 'ruby' && nombre !== 'perl') return null;
  const w = k.palabras || [];
  let enSitio = false;
  let codigo = false;
  const archivos = [];
  let sinSaber = false;
  for (let n = 1; n < w.length; n++) {
    const a = w[n];
    if (a === null) { if (codigo) sinSaber = true; else codigo = true; continue; }
    if (a === '--') { for (let m = n + 1 + (codigo ? 0 : 1); m < w.length; m++) { if (w[m] === null) sinSaber = true; else archivos.push(w[m]); } break; }
    if (archivos.length === 0 && /^-[^-]/.test(a)) {
      for (let c = 1; c < a.length; c++) {
        const l = a[c];
        if (l === 'i') { enSitio = true; break; }                   // lo que sigue es la extensión del respaldo
        if (CON_CODIGO[nombre].includes(l)) { codigo = true; if (c === a.length - 1) n++; break; }
        if (CON_VALOR[nombre].includes(l)) { if (c === a.length - 1 && CON_VALOR_APARTE[nombre].includes(l)) n++; break; }
        if (CON_DIGITOS[nombre].includes(l)) { while (c + 1 < a.length && /[0-9a-fA-Fx]/.test(a[c + 1]) && !(a[c + 1] === 'i' || CON_CODIGO[nombre].includes(a[c + 1]))) c++; continue; }
        if (nombre === 'ruby' && l === 'K') c++;
      }
      continue;
    }
    if (/^--/.test(a) && archivos.length === 0) continue;
    if (!codigo) { codigo = true; continue; }                       // la primera palabra suelta es el guion
    archivos.push(a);
  }
  return enSitio ? { archivos, sinSaber, como: `${nombre} -i` } : null;
}

/**
 * La primera ruta grave que puede escribir un intérprete sin que el freno sepa cuál, con su motivo: `{ grave, motivo }`,
 * o null. `primeraGrave(rutas)` da la primera ruta de riesgo alto del arnés (o null); `deLoGrave`, las carpetas donde
 * puede correr el comando. El lector, `resolveTarget` y `destinosArmados` son los del freno, salvo que se pasen. Si el
 * lector no contesta, o cualquier otra cosa falla, el comando que nombra un intérprete cuenta como escritura
 * desconocida en su carpeta: ante la duda, frena.
 */
function graveDeUnInterprete(opciones) {
  try {
    return leerYJuzgar({
      lector: require('./bash-gate-expansions.js').partidorComun().leerComando,
      resolveTarget: require('./bash-gate-expansions.js').resolveTarget,
      destinosArmados: require('./bash-gate-targets.js').destinosArmados,
      ...opciones,
    });
  } catch (e) {
    if (opciones.alFallar) opciones.alFallar(e);
    if (!NOMBRA_UN_INTERPRETE.test(String(opciones.cmd))) return null;
    const g = opciones.primeraGrave(opciones.deLoGrave);
    return g ? { grave: g, motivo: 'no pude leer lo que escribe un intérprete' } : null;
  }
}

function leerYJuzgar({ cmd, cwd, lector, primeraGrave, deLoGrave, resolveTarget, destinosArmados, alFallar = () => {} }) {
  const lectura = lector(cmd, { cwd });
  const resolver = (r, bases) => (path.isAbsolute(r) || /^~/.test(r) ? [resolveTarget(r, cwd, process.platform, { homeVariable: true })]
    : bases.map((b) => resolveTarget(r, b, process.platform, { homeVariable: true })));
  for (const c of codigosDeLaLectura(lectura)) {
    let motivo;
    try { motivo = motivoDeDuda(c, { destinosArmados }); } catch (e) { alFallar(e); motivo = `no pude leer lo que escribe el código de ${c.interprete}`; }
    if (!motivo) continue;
    const bases = c.carpeta ? [c.carpeta] : deLoGrave;
    const g = primeraGrave([...rutasCitadas(c.codigo).flatMap((r) => resolver(r, bases)), ...bases]);
    if (g) return { grave: g, motivo };
  }
  // `ruby -i` y `perl -i` editan sus archivos en el lugar: el que se sabe es un destino; si alguno no, toda su carpeta
  for (const k of lectura.comandos || []) {
    const e = edicionEnSitio(k);
    if (!e) continue;
    const bases = k.carpeta ? [k.carpeta] : deLoGrave;
    const g = primeraGrave([...e.archivos.flatMap((a) => resolver(a, bases)), ...(e.sinSaber || !e.archivos.length ? bases : [])]);
    if (g) return { grave: g, motivo: `${e.como} edita en el lugar ${e.archivos.length ? e.archivos.join(' ').slice(0, 80) : 'un archivo que no se sabe'}` };
  }
  return null;
}

// las funciones de node que escriben el archivo de su primer argumento
const ESCRIBE_EN_NODE = 'writeFileSync|writeFile|appendFileSync|appendFile|createWriteStream';

/**
 * Los destinos de un guion en línea que destinosArmados (bash-gate-targets.js) suma a los suyos, como expresiones: lo
 * que escribe pathlib (`p.write_text`, `p.write_bytes`, y `p.open` sólo con un modo que escribe a la vista, primero o
 * `mode=`; sobre una variable, `(Path('a') / 'b')` o `Path(p)`), las funciones de escribir de node con otro nombre
 * (`{ writeFileSync: w }`, `{ appendFile as w }`, `w = fs.writeFileSync`) y `File.write`/`IO.write` de ruby.
 * El `p.open` sin modo es una lectura o el `open` de otra cosa (`Image.open(f)`, `C.open({…})`): leerlo como escritura
 * frenaba lecturas; un modo armado de otra forma lo ve el `open(` del lector de destinos.
 */
function expresionesQueEscribe(script, { primerArgumento }) {
  const s = String(script || '');
  const out = [];
  // sólo letras de modo (`'w'`, `'rb+'`): `'x.png'` es un archivo
  const MODO = /^\s*(?:mode\s*=\s*)?(['"])[rbtU]*[wax+][rwxabtU+]*\1\s*$/;
  // el paréntesis que abre el que cierra en `k` (-1 si no está), y el primer carácter que no es espacio hacia atrás
  const abre = (k) => { for (let a = k, depth = 0; a >= 0; a--) { if (s[a] === ')') depth++; else if (s[a] === '(' && (depth -= 1) === 0) return a; } return -1; };
  const atras = (k) => { while (k >= 0 && /\s/.test(s[k])) k--; return k; };
  for (const m of s.matchAll(/\.\s*(write_text|write_bytes|open)\s*\(/g)) {
    let modo = null, pos = m.index + m[0].length;
    if (m[1] === 'open') {
      // el modo: el primer argumento sin nombre, o `mode=` en cualquier lugar, leídos de a uno
      for (let i = 0, a; i < 12; i++, pos = a.fin + 1) {
        a = primerArgumento(s, pos);
        if ((i === 0 && !/^\s*\w+\s*=/.test(a.arg)) || /^\s*mode\s*=/.test(a.arg)) modo = a.arg;
        if (s[a.fin] !== ',') break;
      }
      // sin modo, con uno de leer o con un objeto no escribe. Sobre una variable (abajo): con el modo a la vista, salvo si
      // se asignó sólo desde otra cosa (`z = zipfile.ZipFile(…)`, `window = {…}`: su `.open('a')` lee); con el modo en
      // una variable, sólo si se asignó desde `Path(…)` o `base / 'x'` (`Image.open(f)` no escribe)
      if (!modo || (/^\s*(?:mode\s*=\s*)?['"{[]/.test(modo) && !MODO.test(modo))) continue;
    }
    let k = atras(m.index - 1);
    // los métodos de pathlib que devuelven la misma ruta (`Path(p).resolve().write_text`): se mira lo de antes
    for (let vuelta = 0; vuelta < 8 && s[k] === ')'; vuelta++) {
      const a = abre(k);
      const metodo = a < 0 ? null : /\.\s*(?:resolve|absolute|expanduser)\s*$/.exec(s.slice(Math.max(0, a - 40), a));
      if (!metodo) break;
      k = atras(a - metodo[0].length - 1);
    }
    if (s[k] === ')') {
      // el paréntesis que abre: la expresión de adentro, o el argumento de `Path(…)`
      const a = abre(k); if (a < 0) continue;
      const nombre = /(?:^|[^\w.])((?:pathlib\.)?Path|[A-Za-z_][\w.]*)\s*$/.exec(s.slice(Math.max(0, a - 80), a));
      if (!nombre) out.push(s.slice(a + 1, k));
      else if (/Path$/.test(nombre[1])) out.push(primerArgumento(s, a + 1).arg);
      continue;
    }
    // una variable suelta, no el atributo de otro objeto (`os.open`, `self.p`) ni el fin de un `\n` escrito en un texto
    const v = /(?:^|[^\w.$\\])([A-Za-z_]\w*)$/.exec(s.slice(Math.max(0, k - 80), k + 1));
    const asignada = v ? [...s.matchAll(new RegExp(`(?<![\\w.])${v[1]}\\s*=(?!=)([^\\n;]*)|\\bwith\\s+([^\\n;]*?)\\s+as\\s+${v[1]}\\b|\\bfor\\s+${v[1]}\\s+in\\s+([^\\n;]*)`, 'g'))].map((a) => a[1] || a[2] || a[3]) : [], deRuta = MODO.test(modo || '') ? !asignada.length || asignada.some((a) => !/^[\s(]*(?:\{|(?:zipfile\.)?ZipFile\b|tarfile\.|shelve\.|dbm\.|Image\.|sqlite3\.|webbrowser\.)/.test(a)) : asignada.some((a) => /^[\s[(]*(?:[\w.]*Path\b|[\w.]+(?:\(\))?\s*\/|[\w.]+\.(?:joinpath|with_\w+|iterdir|r?glob|parent|resolve|absolute|expanduser)\b)/.test(a));
    if (v && !/^(?:os|io|codecs|gzip|bz2|lzma|tarfile|zipfile|shelve|dbm|webbrowser|window|fs|File|IO|Dir)$/.test(v[1]) && (m[1] !== 'open' || deRuta)) out.push(v[1]);
  }
  const otros = new Set();
  const ALIAS = new RegExp(`^\\s*(?:${ESCRIBE_EN_NODE})\\s*(?::|\\bas\\b)\\s*([A-Za-z_$][\\w$]*)\\s*$`);
  for (const m of s.matchAll(/\{([^{}]*)\}\s*(?:=\s*(?:require\s*\(\s*['"](?:node:)?fs(?:\/promises)?['"]\s*\)|[\w$]+)|from\s*['"](?:node:)?fs(?:\/promises)?['"])/g)) {
    for (const par of m[1].split(',')) { const x = ALIAS.exec(par); if (x) otros.add(x[1]); }
  }
  for (const m of s.matchAll(new RegExp(`(?<![\\w$.])([A-Za-z_$][\\w$]*)\\s*=\\s*(?:[\\w$]+\\s*\\.\\s*)+(?:${ESCRIBE_EN_NODE})\\b(?!\\s*\\()`, 'g'))) otros.add(m[1]);
  for (const nombre of otros) {
    for (const m of s.matchAll(new RegExp(`(?<![\\w$.])${nombre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(`, 'g'))) out.push(primerArgumento(s, m.index + m[0].length).arg);
  }
  // sin paréntesis, sólo al principio de una orden (no en un comentario: `// File.write no existe en node`)
  for (const m of s.matchAll(/\b(?:File|IO)\.(?:write|binwrite)(\s*\()|(?:^|[;{])[ \t]*(?:File|IO)\.(?:write|binwrite)[ \t]+(?=[\w'"$@:])/gm)) {
    const fin = m.index + m[0].length;
    out.push(m[1] ? primerArgumento(s, fin).arg : primerArgumento(`${s.slice(0, fin)}(${s.slice(fin)}`, fin + 1).arg);
  }
  return out.filter((x) => String(x || '').trim());
}

module.exports = { expresionesQueEscribe, graveDeUnInterprete, codigosDeLaLectura, interpreteDe, leeDeLaEntrada, motivoDeDuda, rutasCitadas, edicionEnSitio, CORRE_CODIGO, OTRAS_FORMAS_DE_ESCRIBIR };
