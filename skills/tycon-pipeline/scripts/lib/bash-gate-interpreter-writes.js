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

/**
 * El código que corre cada intérprete del comando, de la lectura del lector común: `{ interprete, codigo, carpeta,
 * correShell }`. Su código es una palabra suya o el heredoc que recibe, si el lector los separó como texto (lo que no
 * corre como comando). El intérprete que no trae ninguno lo lee de la entrada (`python3 <<< '…'`, `cat <<EOF | python3`):
 * cuenta como suyo todo texto que no es de otro, de más y no de menos. Lo escrito y corrido después por un intérprete
 * (`cat > p.py <<EOF …; python3 p.py`) también es código.
 */
function codigosDeLaLectura(lectura) {
  const textos = new Set(lectura.textos || []);
  const dudas = lectura.dudas || [];
  const llamaAUnShell = (nombre) => dudas.includes(`el código de ${nombre} puede correr comandos de shell`);
  const out = [];
  const usados = new Set();
  const sinCodigo = [];
  for (const k of lectura.comandos || []) {
    const nombre = k.programa ? path.basename(String(k.programa)) : '';
    if (!INTERPRETE.test(nombre)) continue;
    const suyos = [...(k.palabras || []).slice(1), k.heredoc].filter((t) => typeof t === 'string' && textos.has(t));
    if (!suyos.length) { sinCodigo.push({ k, nombre }); continue; }
    for (const codigo of suyos) { usados.add(codigo); out.push({ interprete: nombre, codigo, carpeta: k.carpeta || null, correShell: llamaAUnShell(nombre), comando: k }); }
  }
  for (const { k, nombre } of sinCodigo) {
    for (const codigo of textos) if (!usados.has(codigo)) out.push({ interprete: nombre, codigo, carpeta: k.carpeta || null, correShell: llamaAUnShell(nombre), comando: k });
  }
  for (const x of lectura.escritoYCorrido || []) {
    if (!x.corrido || x.corrido.porShell || !x.escritura || typeof x.escritura.texto !== 'string') continue;
    const nombre = x.corrido.interprete || 'un intérprete';
    out.push({ interprete: nombre, codigo: x.escritura.texto, carpeta: null, correShell: llamaAUnShell(nombre) });
  }
  return out;
}

/**
 * Por qué la escritura del programa no se lee, o null si el freno ya la lee entera (o el programa no escribe nada).
 * `destinosArmados` es el lector de rutas armadas del freno (bash-gate-targets.js).
 */
function motivoDeDuda(c, { destinosArmados }) {
  const codigo = String(c.codigo || '');
  if (c.correShell || CORRE_CODIGO.test(codigo)) return `el código de ${c.interprete} puede correr comandos o código que el freno no lee`;
  if (OTRAS_FORMAS_DE_ESCRIBIR.test(codigo)) return `el código de ${c.interprete} escribe con una forma cuyo destino el freno no lee`;
  const sinLeer = destinosArmados('', [{ script: codigo, argv: [] }]).filter((a) => !a.literal && !(a.literales && a.literales.length));
  if (sinLeer.length) return `el código de ${c.interprete} escribe a una ruta que no se puede leer (${String(sinLeer[0].expr).slice(0, 60)})`;
  return null;
}

/** Lo que el programa cita y puede ser una ruta: con una barra, un punto de extensión o empezando con `~` o `.`. */
function rutasCitadas(codigo) {
  const out = new Set();
  for (const m of String(codigo || '').matchAll(CITADO)) {
    const t = m[2].replace(/\\(.)/g, '$1');
    if (/[\\/]|^[~.]|\.\w{1,8}$/.test(t)) out.add(t);
    if (out.size >= 2000) break;
  }
  return [...out];
}

/**
 * `ruby -i` y `perl -i`, por las palabras que dejó el lector: los archivos que editan en el lugar (las palabras sueltas
 * detrás del código) y si alguno no se sabe (una palabra que el lector dejó en null). null si no edita en el lugar.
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
    if (!codigo && /^-[A-Za-z0-9]*i/.test(a)) enSitio = true;
    if (!codigo && /^-[A-Za-z0-9]*[eE]$/.test(a)) { codigo = true; n++; continue; }
    if (/^-/.test(a)) continue;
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

module.exports = { graveDeUnInterprete, codigosDeLaLectura, motivoDeDuda, rutasCitadas, edicionEnSitio, CORRE_CODIGO, OTRAS_FORMAS_DE_ESCRIBIR };
