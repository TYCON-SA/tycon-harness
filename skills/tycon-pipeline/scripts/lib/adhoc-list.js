'use strict';
/**
 * adhoc-list.js — la lista de archivos de un camino corto.
 *
 * Todo camino corto nuevo se abre con la lista cerrada de los archivos que va a tocar (`allowedFiles` en `adhoc set`,
 * o `--file` repetida en la terminal de la persona). Este módulo la normaliza y la valida, cuenta sus archivos de código,
 * mira el motivo (que vaya en una línea) y dice si una ruta cae
 * fuera de la lista. Lo usan `marker.js adhoc set`, el portón de carril (`adhoc-out-of-list`), el freno de guardar y la
 * medida de una parte de una historia (`batch-scope.js`), con la misma comparación de rutas.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

// `*` y `?`: los corchetes y las llaves son nombres de verdad en las rutas dinámicas (`app/[id]/page.tsx`)
const COMODIN = /[*?]/;
// la evidencia del arnés: los registros de `.advisors/` y lo que el pase guarda de cada prueba (`*.txt`, COMO-SE-CORRIO),
// en la carpeta de la vuelta vigente y en la que el arnés aparta al lanzar la siguiente (`step-05b-probes-anteriores/<hora>/`,
// adversarial-verdict.js), que vale lo mismo que la vigente (T-2136)
const EVIDENCIA = /^\.advisors\/(.+\.(json|jsonl|md)|pipeline-runs\/[^/]+\/step-05b-probes(-anteriores\/[^/]+)?\/.+)$/i;
const MEMORIA = /^\.engram\/(manifest\.json|chunks\/[^/]+\.jsonl\.gz)$/;
// el registro del modo de trabajo de la rama: lo escribe sólo el arnés, y el segundo arreglo de la rama no tiene que
// nombrarlo. Es la misma regla con que lo mira el cierre de una historia
const esModoDeLaRama = (rel) => require('./save-ok.js').MODO_DE_LA_RAMA.test(rel);

// las barras dadas vuelta, sin normalizar: las rutas relativas de la lista y de las constancias se rechazan si traen `..` o
// tramos que la forma nativa colapsaría (`a/../b`). Para comparar rutas, la regla común (`R`)
const norm = (p) => String(p || '').replace(/\\/g, '/');
// la regla común de rutas (nativePath, samePath, isInside)
const R = require('./path-resolver.js');

// En Windows la letra de unidad no distingue mayúsculas: VS Code abre la carpeta como `d:\…` y el editor pasa `D:\…`, y
// `realpathSync` deja la letra como vino. La lista se guarda y se compara con la letra en mayúscula. Una ruta de Mac o
// Linux empieza con `/` y no cambia.
const unidadEnMayuscula = (p) => String(p).replace(/^([a-z]):(?=[\\/]|$)/, (_, l) => `${l.toUpperCase()}:`);

// La ruta real con las letras que tiene el disco. En Windows y en la Mac el disco no distingue mayúsculas, y
// `realpathSync` de JS devuelve las letras como vinieron: la lista pedida con `C:\Windows\TEMP\…` frenaba el mismo archivo
// que git daba como `C:\Windows\Temp\…` (T-1112). `realpathSync.native` las trae del disco; si falla por otra cosa que
// «no existe» (algún disco raro de Windows), queda la de JS, como antes.
function rutaReal(p) {
  if (typeof fs.realpathSync.native !== 'function') return fs.realpathSync(p);
  try { return fs.realpathSync.native(p); } catch (e) {
    if (e && e.code === 'ENOENT') throw e;
    return fs.realpathSync(p);
  }
}

/** La ruta con los enlaces resueltos, aunque el final todavía no exista. */
function sinEnlaces(p) {
  const abs = unidadEnMayuscula(path.resolve(String(p)));
  const resto = [];
  let cabeza = abs;
  for (;;) {
    try { return unidadEnMayuscula(path.join(rutaReal(cabeza), ...resto)); } catch (_) { /* no existe: se sube uno */ }
    const arriba = path.dirname(cabeza);
    if (arriba === cabeza) return abs;
    resto.unshift(path.basename(cabeza));
    cabeza = arriba;
  }
}

/** La ruta con sus carpetas reales y el último nombre tal cual (sin seguir el enlace del final). */
function escritoDe(p) {
  const r = path.resolve(String(p));
  const dir = sinEnlaces(path.dirname(r));
  return path.join(dir, nombreDelDisco(dir, path.basename(r)));
}

// El nombre con las letras que le da la carpeta, sin seguir un enlace: en un disco que no distingue mayúsculas `uno.js` es
// `Uno.js` (T-1112). Cambia sólo si la carpeta tiene un único nombre así y el disco dice que es el mismo archivo; en un
// disco que sí las distingue, la otra forma no existe y el nombre queda como vino.
function nombreDelDisco(dir, nombre) {
  try {
    const entradas = fs.readdirSync(dir);
    if (entradas.includes(nombre)) return nombre;
    const iguales = entradas.filter((x) => x.toLowerCase() === nombre.toLowerCase());
    if (iguales.length !== 1) return nombre;
    const a = fs.lstatSync(path.join(dir, nombre));
    const b = fs.lstatSync(path.join(dir, iguales[0]));
    return a.ino === b.ino && a.dev === b.dev ? iguales[0] : nombre;
  } catch (_) { return nombre; }
}

/** Las entradas de una lista pedida: `{ lista }` con las rutas absolutas reales, ordenadas y sin repetir, o `{ problema }`. */
function normalizar(entradas, { cwd = process.cwd() } = {}) {
  if (entradas === undefined || entradas === null) return { problema: 'falta la lista de archivos ("allowedFiles"): el camino corto se abre con los archivos que va a tocar, uno por uno' };
  if (!Array.isArray(entradas) || !entradas.length) return { problema: 'la lista de archivos ("allowedFiles") está vacía: nombrá los archivos que va a tocar, uno por uno' };
  const out = new Set();
  const sinRepo = [];
  const sinCarpeta = [];
  const hermanos = new Map();
  for (const e of entradas) {
    const s = typeof e === 'string' ? e.trim() : '';
    if (!s) return { problema: 'la lista de archivos tiene una entrada vacía' };
    if (COMODIN.test(s)) return { problema: `«${s}» tiene un comodín: la lista nombra los archivos uno por uno` };
    if (path.isAbsolute(s) || /^[A-Za-z]:[\\/]/.test(s)) return { problema: `«${s}» es una ruta absoluta: va relativa a la carpeta donde se pide` };
    if (/[\\/]$/.test(s)) return { problema: `«${s}» es una carpeta: la lista nombra archivos, uno por uno` };
    // `<Nombre>/<ruta>` de un repo hermano: se mira antes del «..», que sigue negado dentro de la ruta
    const h = deUnHermano(s, cwd, hermanos);
    if (h && h.problema) return { problema: h.problema };
    if (norm(s).split('/').includes('..')) return { problema: `«${s}» sube de carpeta con «..»: la lista nombra archivos de esta carpeta para abajo; la de un repo hermano va como <Nombre>/<ruta>` };
    const pedida = h ? path.join(h.raiz, h.resto) : path.resolve(cwd, s);
    const abs = sinEnlaces(pedida);
    // con los enlaces resueltos, la ruta de un hermano queda dentro de su raíz real
    if (h && !R.relativeInside(h.raiz, abs)) return { problema: `«${s}» sale de la raíz de ${h.nombre}` };
    // por un enlace de la carpeta propia (de una carpeta o del archivo), la ruta real puede caer en otro repo: vale el
    // propio o un hermano declarado, como con `<Nombre>/`
    // un enlace colgante del final no se resuelve: su destino se lee del enlace
    let destino = abs;
    try { if (fs.lstatSync(pedida).isSymbolicLink() && abs === unidadEnMayuscula(path.resolve(pedida))) destino = sinEnlaces(path.resolve(path.dirname(pedida), fs.readlinkSync(pedida))); } catch (_) { destino = abs; }
    if (!h && (destino !== path.join(sinEnlaces(cwd), s))) {
      const ajeno = repoAjenoPorEnlace(destino, cwd, hermanos);
      if (ajeno) return { problema: `«${s}» lleva, por un enlace, al ${ajeno}` };
    }
    let carpeta = false;
    try { carpeta = fs.statSync(abs).isDirectory(); } catch (_) { carpeta = false; }
    if (carpeta) return { problema: `«${s}» es una carpeta: la lista nombra archivos, uno por uno` };
    // pedida desde una carpeta que no es la del repo (la personal, por ejemplo), la lista nombra archivos que nadie va a
    // editar, y cada edición real frena como fuera de la lista: se avisa, con la ruta completa
    if (!raizDe(abs)) sinRepo.push(abs);
    // una entrada de varios tramos cuyo primer tramo no es una carpeta de `cwd`, de un archivo que no existe: una
    // carpeta nueva, o el nombre de otro repo que no está al lado de éste (`deOtroRepo` lo mira antes de la firma, T-1519)
    const tramos = norm(s).split('/').filter((t) => t && t !== '.');
    if (!h && tramos.length > 1 && !existe(pedida) && !existe(path.resolve(cwd, tramos[0]))) sinCarpeta.push({ entrada: s, carpeta: tramos[0] });
    // el nombre como se escribió (con sus carpetas reales): si es un enlace, la lista lo nombra a él, no a su destino
    out.add(escritoDe(pedida));
  }
  return { lista: [...out].sort(), sinRepo, hermanos, sinCarpeta };
}

// ¿hay algo en esa ruta? Un enlace colgante cuenta: está
const existe = (p) => { try { fs.lstatSync(p); return true; } catch (_) { return false; } };

/**
 * De las entradas de `sinCarpeta` (`normalizar`), las que nombran otro repo de la máquina: la carpeta del primer tramo
 * no existe en `cwd`, pero bajo la raíz de los repos (scripts/lib/repos-root.js) hay un repo con ese nombre, en ella o
 * un nivel más abajo. Un repo así no está al lado de éste, y la entrada se tomaba en silencio por una carpeta nueva de
 * `cwd`: la firma salía con rutas que nadie edita (T-1519). `[{ entrada, carpeta, repo }]`. Sin raíz, ninguna: una carpeta
 * nueva de verdad sigue como siempre. Si la raíz no se puede leer, tampoco, y el motivo queda en `avisos`.
 */
function deOtroRepo(sinCarpeta, { raiz, avisos = [] } = {}) {
  if (!Array.isArray(sinCarpeta) || !sinCarpeta.length) return [];
  let bases = raiz === undefined ? null : [raiz];
  if (!bases) {
    try {
      const r = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'repos-root.js')).resolveReposRoot();
      bases = Array.isArray(r.roots) && r.roots.length ? r.roots : [r.root];
    } catch (e) {
      avisos.push(`no pude leer la raíz de los repos (${String((e && e.message) || e).split('\n')[0]}): no miré si una entrada nombra otro repo`);
      bases = [];
    }
  }
  bases = bases.filter(Boolean);
  if (!bases.length) return [];
  const RG = require('./repo-group.js');
  const esRepo = (d) => { try { fs.statSync(path.join(d, '.git')); return true; } catch (_) { return false; } };
  // cada carpeta se lee una vez, aunque la lista traiga varios nombres; la que no se puede leer se dice
  const leidas = new Map();
  const carpetas = (d) => {
    if (!leidas.has(d)) {
      try { leidas.set(d, fs.readdirSync(d, { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => x.name)); } catch (e) {
        if (bases.includes(d)) avisos.push(`no pude leer la raíz de los repos ${d} (${(e && e.code) || e}): no miré si una entrada nombra otro repo`);
        leidas.set(d, []);
      }
    }
    return leidas.get(d);
  };
  const hallar = (nombre) => {
    for (const base of bases) {
      const primeras = carpetas(base);
      for (const n of primeras) if (RG.clave(n) === RG.clave(nombre) && esRepo(path.join(base, n))) return path.join(base, n);
      for (const n of primeras) {
        if (esRepo(path.join(base, n))) continue;
        const m = carpetas(path.join(base, n)).find((x) => RG.clave(x) === RG.clave(nombre) && esRepo(path.join(base, n, x)));
        if (m) return path.join(base, n, m);
      }
    }
    return null;
  };
  const vistos = new Map();
  const out = [];
  for (const x of sinCarpeta) {
    if (!vistos.has(x.carpeta)) vistos.set(x.carpeta, hallar(x.carpeta));
    if (vistos.get(x.carpeta)) out.push({ ...x, repo: vistos.get(x.carpeta) });
  }
  return out;
}

/** El rechazo de una lista con entradas de otro repo (`deOtroRepo`). Dice la salida. `cwd`: desde dónde se pidió. */
function textoDeOtroRepo(ajenas, { cwd = process.cwd() } = {}) {
  const cuales = ajenas.slice(0, 5).map((x) => `«${x.entrada}»`).join(', ');
  const repos = [...new Set(ajenas.map((x) => x.repo))].slice(0, 3).join(', ');
  return `${cuales}: ${ajenas.length === 1 ? 'no existe' : 'no existen'} en ${cwd}, y su primer tramo es el nombre de otro repo (${repos}) que no está al lado de éste. ` +
    'Un repo así no entra en esta lista, tampoco como <Nombre>/<ruta>: su arreglo se pide desde una sesión parada en ese repo. ' +
    'Si es una carpeta nueva de este repo que se llama igual, creala antes y repetí el pedido';
}

/**
 * Si la ruta real `abs` cae en un repo que no es el de `cwd` (otro checkout del mismo cuenta como el mismo) ni un hermano
 * declarado: el texto de cuál y por qué, o null. Un hermano que se alcanza así se suma a `hermanos`. Fuera de todo repo,
 * o pedida desde una carpeta que no es de un repo, null: eso lo avisa `sinRepo`.
 */
function repoAjenoPorEnlace(abs, cwd, hermanos) {
  const raiz = raizDe(abs);
  const propia = raizDe(sinEnlaces(cwd));
  if (!raiz || !propia || raiz === propia) return null;
  const RG = require('./repo-group.js');
  const principal = RG.checkoutPrincipal(raiz);
  if (principal && principal === RG.checkoutPrincipal(cwd)) return null;
  const nombre = path.basename(principal || raiz);
  const h = RG.hermanoDeEdicion(cwd, nombre);
  if (!h.problema && h.raiz === (principal || raiz)) { hermanos.set(h.raiz, h.nombre); return null; }
  return `repo ${nombre}, que no vale como hermano${h.problema ? `: ${h.problema}` : ''}`;
}

/**
 * Si `s` es `<Nombre>/<ruta>` de un repo hermano (repo-group.js): `{ raiz, nombre, resto }`, o `{ problema }` si nombra
 * una carpeta al lado del repo que no vale como hermano, o es ambigua con una carpeta de `cwd`. null: una ruta de `cwd`,
 * como siempre. `hermanos` (raíz real → nombre) junta los resueltos.
 */
function deUnHermano(s, cwd, hermanos) {
  const RG = require('./repo-group.js');
  const p = RG.prefijoDeHermano(s, cwd);
  if (!p) return null;
  const malNombre = RG.problemaDelNombre(p.nombre);
  if (malNombre) return { problema: malNombre };
  const h = RG.hermanoDeEdicion(cwd, p.nombre);
  // una carpeta propia con el nombre de un repo de al lado: si el repo es un hermano declarado, no se sabe cuál es
  if (p.local) return h.problema ? null : { problema: `«${s}» es ambigua: ${p.nombre} es una carpeta de ${cwd} y también el repo hermano ${h.nombre}; renombrá la carpeta o pedí la lista desde otra` };
  // una carpeta común de al lado (no es un repo) que no está en el grupo: la entrada es una ruta de `cwd`, como siempre
  if (h.problema && h.fueraDelGrupo && !p.esRepo) return null;
  if (h.problema) return { problema: `«${s}» nombra el repo ${p.nombre}, que no vale como hermano: ${h.problema}` };
  hermanos.set(h.raiz, h.nombre);
  return { raiz: h.raiz, nombre: h.nombre, resto: p.resto };
}

/**
 * La entrada de la lista como se escribe: `<Nombre>/<ruta>` para un hermano de `hermanos`, o relativa a `cwd`. Siempre con
 * `/`, también en Windows: así la pide una sesión, la lee quien firma y la nombra git.
 */
function relDeLaLista(abs, cwd, hermanos = new Map()) {
  for (const [raiz, nombre] of hermanos) {
    const rel = R.relativeInside(raiz, abs);
    if (rel) return `${nombre}/${rel}`;
  }
  // contra la carpeta real: la lista guarda rutas reales, y una carpeta pedida por un enlace daría `../…`
  // sólo la barra del sistema: en Mac y Linux una `\` es parte del nombre
  return path.relative(sinEnlaces(cwd), abs).split(path.sep).join('/') || abs;
}

/**
 * Si `repoRoot` es un repo al lado del checkout principal del repo de `cwd` que no vale como hermano: el texto de por
 * qué («el repo Z, que no está en repo_group de R…»), o null. Lo usa el portón de la lista al frenar.
 */
function repoVecinoFueraDelGrupo({ repoRoot, cwd }) {
  if (!repoRoot || !cwd) return null;
  try {
    const RG = require('./repo-group.js');
    const principal = RG.checkoutPrincipal(cwd);
    const raiz = sinEnlaces(repoRoot);
    if (!principal || raiz === principal || path.dirname(raiz) !== path.dirname(principal)) return null;
    // otra copia del mismo repo (un puesto, la carpeta de trabajo de la sesión) no es un repo de al lado: ampliar la
    // lista alcanza
    if (RG.checkoutPrincipal(raiz) === principal) return null;
    const h = RG.hermanoDeEdicion(cwd, path.basename(raiz));
    return h.problema ? `el repo ${path.basename(raiz)}, que no vale como hermano de ${path.basename(principal)} (${h.problema})` : null;
  } catch (_) { return null; }
}

/** Los repos de una lista ya normalizada (sus raíces reales), sin repetir. */
function reposDeLaLista(lista) { return [...new Set((lista || []).map(raizDe).filter(Boolean))]; }

/**
 * El repo `nombre` del carril `adhoc`, para `adhoc test --repo`: `{ raiz }` o `{ problema }`. Vale el repo de la sesión
 * (el nombre de su checkout principal) o un hermano declarado en los dos sentidos, y tiene que tener archivos en la lista.
 * Vale también la ruta o el nombre de carpeta de una copia que está en la lista: con dos copias del mismo repo en la
 * lista, el nombre del repo no dice cuál, y se pide la ruta.
 */
function repoDelCarril(adhoc, nombre, { cwd = process.cwd() } = {}) {
  const RG = require('./repo-group.js');
  const repos = reposDeLaLista(adhoc && adhoc.allowedFiles);
  const pedido = String(nombre || '');
  // una ruta: la de una copia de la lista (sus raíces ya pasaron las reglas de la lista al abrir el camino)
  if (/[\\/]/.test(pedido)) {
    const real = sinEnlaces(path.resolve(cwd, pedido));
    return repos.includes(real) ? { raiz: real } : { problema: `${pedido} no es la carpeta de un repo con archivos en la lista de este camino corto (${repos.join(', ')})` };
  }
  // el nombre de carpeta de una copia de la lista (`R--wt-x`); el del checkout principal sigue las reglas del nombre del
  // repo, que frenan si la lista trae más de una copia suya
  const porCarpeta = repos.filter((r) => path.basename(r) === pedido && path.basename(RG.checkoutPrincipal(r) || r) !== pedido);
  if (porCarpeta.length === 1) return { raiz: porCarpeta[0] };
  const mal = RG.problemaDelNombre(nombre);
  if (mal) return { problema: mal };
  const propio = RG.checkoutPrincipal(cwd);
  let raiz = null;
  if (propio && RG.clave(path.basename(propio)) === RG.clave(nombre)) {
    const suyas = repos.filter((r) => RG.checkoutPrincipal(r) === propio);
    if (suyas.length > 1) return { problema: `${nombre} tiene más de una copia en la lista de este camino corto (${suyas.join(', ')}): pasá la ruta de la copia en --repo` };
    raiz = suyas[0] || null;
  } else {
    const h = RG.hermanoDeEdicion(cwd, nombre);
    if (h.problema) return { problema: h.problema };
    // el hermano o una copia suya (`B--wt-x`, la rama de la historia): la que está en la lista, como con el propio
    const suyas = repos.filter((r) => r === h.raiz || RG.checkoutPrincipal(r) === h.raiz);
    if (suyas.length > 1) return { problema: `${nombre} tiene más de una copia en la lista de este camino corto (${suyas.join(', ')}): pasá la ruta de la copia en --repo` };
    raiz = suyas[0] || null;
  }
  if (!raiz) return { problema: `${nombre} no tiene archivos en la lista de este camino corto` };
  return { raiz };
}

/**
 * La carpeta de trabajo de la sesión `sesion`, para resolver la lista que otra sesión pide por ella (`--for-session`): el
 * `cwd` del último renglón que lo trae en su transcripción, `<casa>/.claude/projects/<carpeta>/<sesión>.jsonl`. Null si
 * no hay transcripción con ese id, si hay más de una, o si ninguna trae `cwd` (una sesión de Codex, por ejemplo). No se
 * toma de un texto que manda otra sesión ni de los registros por nombre, que vencen.
 */
function carpetaDeLaSesion({ casa = os.homedir(), sesion } = {}) {
  if (!/^[\w-]+$/.test(String(sesion || ''))) return null;
  const raiz = path.join(casa, '.claude', 'projects');
  let dirs;
  try { dirs = fs.readdirSync(raiz, { withFileTypes: true }); } catch (_) { return null; }
  const halladas = dirs.filter((d) => d.isDirectory()).map((d) => path.join(raiz, d.name, `${sesion}.jsonl`)).filter((f) => fs.existsSync(f));
  if (halladas.length !== 1) return null;
  // desde el final, por bloques: una transcripción larga pasa los cientos de MB y no entra en un texto (ni conviene
  // cargarla dentro del freno); la carpeta está en los últimos renglones
  let fd;
  try { fd = fs.openSync(halladas[0], 'r'); } catch (_) { return null; }
  try {
    let pos = fs.fstatSync(fd).size;
    let resto = Buffer.alloc(0);
    let leidos = 0;
    while (pos > 0 && leidos < LECTURA_MAXIMA) {
      const n = Math.min(BLOQUE, pos);
      pos -= n;
      const b = Buffer.alloc(n);
      fs.readSync(fd, b, 0, n, pos);
      leidos += n;
      resto = Buffer.concat([b, resto]);
      // el primer renglón puede estar cortado: queda para la vuelta siguiente, salvo al llegar al principio
      const corte = pos > 0 ? resto.indexOf(10) : -1;
      const enteros = corte >= 0 ? resto.subarray(corte + 1) : (pos > 0 ? Buffer.alloc(0) : resto);
      resto = corte >= 0 ? resto.subarray(0, corte) : (pos > 0 ? resto : Buffer.alloc(0));
      const cwd = ultimoCwd(enteros.toString('utf8'));
      if (cwd) return cwd;
    }
    return null;
  } catch (_) {
    return null;
  } finally {
    try { fs.closeSync(fd); } catch (_) { /* ya cerrado */ }
  }
}

/** El valor de una bandera de las palabras de un comando: null si no está, '' si está sin valor. */
function banderaDe(palabras, nombre) {
  const i = Array.isArray(palabras) ? palabras.indexOf(nombre) : -1;
  if (i < 0) return null;
  return typeof palabras[i + 1] === 'string' ? palabras[i + 1] : '';
}

/** Una ruta que no depende de la carpeta del proceso: en Windows, con unidad (`C:\x`) o de red (`\\srv\x`). */
function esRutaEntera(r, plataforma = process.platform) {
  return plataforma === 'win32' ? /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/.test(r) : path.posix.isAbsolute(r);
}
function esCarpetaQueSeAbre(c) {
  try { return fs.statSync(c).isDirectory(); } catch (_) { return false; }
}

/**
 * La ruta absoluta de un `--repo` como lo escribió la sesión, sin mirar si existe: `{ ruta }` o `{ problema }`. `~` y
 * `~/…` van contra la casa, como los expande la terminal antes de que corra el guion (el cuadro y la delegación leen las
 * palabras sin esa terminal). Las otras formas de `~` (`~usuario`, `~+`, `~\x`) también las expande la terminal, con datos
 * que el arnés no tiene: son un problema, nunca una carpeta relativa. Con la carpeta del pedido (`cwd`), siempre contra
 * ella; sin ella, sólo una ruta entera de esta máquina. La usan la lista, el cuadro de la firma, la lista de firmas y la
 * delegación: los cuatro resuelven el mismo `--repo` en la misma carpeta.
 */
function rutaDelRepo(dicha, { cwd = null, casa = os.homedir(), plataforma = process.platform } = {}) {
  const d = String(dicha);
  const corta = d.slice(0, 200);
  if (!d) return { problema: '--repo necesita la carpeta' };
  // en Windows, `C:otra` (unidad sin barra) se resuelve contra la carpeta que el proceso tiene en esa unidad, no
  // contra la del pedido: el cuadro y el guion darían dos listas
  if (plataforma === 'win32' && /^[A-Za-z]:(?![\\/])/.test(d)) return { problema: `--repo «${corta}» tiene unidad pero no barra: pasala entera (${d.slice(0, 2)}\\…)` };
  if (d === '~' || d.startsWith('~/')) return { ruta: path.join(casa, d.slice(1)) };
  if (d.startsWith('~')) return { problema: `--repo «${corta}»: esa forma de «~» la expande la terminal con datos que el arnés no tiene: pasala entera` };
  // con la carpeta del pedido, siempre contra ella (una absoluta queda igual): el cuadro y el guion corren en carpetas
  // distintas, y resolver contra la del proceso les daría dos listas
  const ruta = cwd ? path.resolve(cwd, d) : esRutaEntera(d, plataforma) ? path.resolve(d) : null;
  return ruta ? { ruta } : { problema: `--repo «${corta}» es relativa y no sé contra qué carpeta resolverla: pasala entera` };
}

/**
 * La carpeta contra la que se resuelve la lista de un `adhoc set`. La usan el cuadro de la firma (el sello), el guion
 * (el carril que abre) y el cupo delegado: los tres resuelven igual, y el dueño firma los archivos que después se abren.
 * El pedido llega como `palabras` del comando o con `repo` y `forSession` sueltos; `sesion` es la que corre el pedido y
 * `cwd` su carpeta.
 * - `--repo <carpeta>` manda: absoluta, o relativa a `cwd`. Sin `cwd` contra qué resolverla, o que no sea una carpeta,
 *   es un problema.
 * - `--for-session` de otra sesión: la carpeta de trabajo de ésa (su transcripción). Sin ubicarla, o si ya no es una
 *   carpeta, es un problema: nunca se cae a la carpeta del pedido, que es de otra sesión.
 * - Si no, o con `--for-session` de la propia sesión: `cwd`.
 * `{ carpeta }` o `{ problema, carpetaQueNoEs?, sinPedido? }`; `sinPedido`: no se sabe la carpeta del pedido (`cwd`).
 */
function carpetaDeLaLista({ palabras = null, repo, forSession, sesion = null, cwd = null, casa = os.homedir(), plataforma = process.platform } = {}) {
  const r = repo !== undefined ? repo : banderaDe(palabras, '--repo');
  const pedida = forSession !== undefined ? forSession : banderaDe(palabras, '--for-session');
  if (r !== null && r !== undefined) {
    const dicha = rutaDelRepo(r, { cwd, casa, plataforma });
    if (dicha.problema) return { problema: dicha.problema };
    if (!esCarpetaQueSeAbre(dicha.ruta)) return { problema: `--repo «${String(r).slice(0, 200)}» no es una carpeta`, carpetaQueNoEs: dicha.ruta };
    return { carpeta: dicha.ruta };
  }
  if (pedida && pedida !== sesion) {
    const c = carpetaDeLaSesion({ casa, sesion: pedida });
    if (!c) return { problema: `no sé la carpeta de la sesión ${pedida}` };
    if (!esCarpetaQueSeAbre(c)) {
      return { problema: `no sé la carpeta de la sesión ${pedida} (la última que usó, ${String(c).slice(0, 200)}, ya no es una carpeta que se pueda abrir)`, carpetaQueNoEs: c };
    }
    return { carpeta: c };
  }
  if (!cwd) return { problema: 'no sé la carpeta del pedido', sinPedido: true };
  return { carpeta: path.resolve(cwd) };
}

// lo que se lee por vuelta y el tope: el último renglón con `cwd` está cerca del final; más allá de esto, «no sé»
const BLOQUE = 64 * 1024;
const LECTURA_MAXIMA = 64 * 1024 * 1024;

/** El `cwd` absoluto del último renglón de `texto` que lo trae, o null. */
function ultimoCwd(texto) {
  const renglones = texto.split('\n');
  for (let i = renglones.length - 1; i >= 0; i--) {
    if (!renglones[i].includes('"cwd"')) continue;
    try {
      const r = JSON.parse(renglones[i]);
      if (r && typeof r.cwd === 'string' && path.isAbsolute(r.cwd)) return r.cwd;
    } catch (_) { /* renglón a medias */ }
  }
  return null;
}

/** Las entradas de la lista `anterior` que no están en la `nueva`, con la letra de unidad sin distinguir mayúsculas. */
function faltanEnLaNueva(anterior, nueva) {
  const nuevas = new Set((nueva || []).map(unidadEnMayuscula));
  return (anterior || []).filter((f) => !nuevas.has(unidadEnMayuscula(f)));
}

/** La raíz del repo de una ruta (aunque el archivo todavía no exista), o null. */
function raizDe(abs) {
  try {
    const u = require('./adhoc-base.js').ubicar(abs);
    return u && u.raiz ? sinEnlaces(u.raiz) : null;
  } catch (_) { return null; }
}

/** ¿Cuenta como código para el cupo? La misma regla que el tope: un archivo de implementación, sin pruebas ni guías. */
function esCodigo(abs) {
  const gate = require('./story-gate.js');
  const { isImplPath } = require('./atdd-order.js');
  if (!gate.isCodeFile(abs)) return false;
  const raiz = raizDe(abs);
  return isImplPath(raiz ? norm(path.relative(raiz, abs)) : norm(abs));
}

/**
 * ¿Cuenta como código una ruta relativa, sin leer el remoto? Para lo que decide antes de abrir (la firma, la ventana).
 * Con `cwd`, la de un repo hermano (`<Nombre>/<ruta>`) se mira sin el prefijo, como la cuenta `esCodigo` en su repo.
 */
function esCodigoRel(rel, { cwd = null } = {}) {
  const gate = require('./story-gate.js');
  const { isImplPath } = require('./atdd-order.js');
  // como la cuenta `normalizar`: sin los espacios de los bordes (un espacio al final no saca un archivo del tope)
  let s = norm(String(rel || '').trim());
  const p = cwd ? require('./repo-group.js').prefijoDeHermano(s, cwd) : null;
  // sólo un repo de al lado: una carpeta común con ese nombre no saca el prefijo
  if (p && !p.local && p.esRepo) s = p.resto;
  return gate.isCodeFile(s) && isImplPath(s);
}

/** `{ codigo, total }` de una lista ya normalizada. `esCod` se pasa en las pruebas y en lo que no lee el disco. */
function contar(lista, { esCod = esCodigo } = {}) {
  return { codigo: lista.filter((f) => esCod(f)).length, total: lista.length };
}

/**
 * Por qué una lista no entra en el cupo `cupo`, o null. Cuentan sólo los archivos de implementación: las pruebas, los
 * datos y las guías no, igual que al firmar (signatures.js `firmaDelPedidoAdhoc`) y al guardar (story-gate.js). Una sola
 * cuenta en los tres: lo que se firmó no se niega al usarlo (T-1946).
 */
function problemaDeTopes(lista, cupo, opciones) {
  const { codigo } = contar(lista, opciones);
  if (codigo > cupo) return `la lista nombra ${codigo} archivos de código y el cupo es ${cupo}: pedí un cupo mayor o achicá la lista`;
  return null;
}

/**
 * El motivo se muestra en un renglón: con un salto de línea, lo que no se ve no se aprueba. Los textos de este módulo
 * van en los dos perfiles (`harness`): en un producto hablan de vos y no nombran las piezas de mantenimiento.
 */
function problemaDelMotivo(reason, { harness = true } = {}) {
  if (!/[\r\n]/.test(String(reason || ''))) return null;
  return harness
    ? 'el motivo va en una línea: la ventana muestra un renglón, y ni una persona ni la coordinadora por delegación aprueban lo que no ven'
    : 'el motivo va en una línea: la ventana te muestra un renglón, y vos aprobás sólo lo que ves';
}

/** El rechazo de una lista inválida o fuera de los topes, con su uso. */
function rechazoDeLaLista(problema, { harness = true } = {}) {
  const uso = '  Uso: marker.js adhoc set \'{"reason":"<qué y por qué>","datos":"sin-cambio","allowedFiles":["<ruta>", …]}\' (en la terminal: --file <ruta> por cada archivo)';
  return harness
    ? `${problema}.\n${uso}`
    : `${problema}. La lista la escribís vos, archivo por archivo, y la aprobás con tu sí.\n${uso}`;
}

/** Ampliar sin una entrada que ya estaba aprobada: eso no se hace sin la persona. */
function textoDeAmpliar(faltan, { harness = true } = {}) {
  const cuales = faltan.join(', ');
  return harness
    ? `la lista nueva saca ${cuales}, que ya estaba firmada: por delegación la lista nueva contiene entera la firmada; sacar una entrada lo decide una persona`
    : `la lista nueva saca ${cuales}, que ya estaba aprobada: sacar una entrada lo decidís vos, en tu ventana`;
}

/** Un solo carril abierto sin la ventana por repo. */
function textoOtroCarril(sid, repo, { harness = true } = {}) {
  return harness
    ? `la sesión ${sid} ya tiene un camino corto delegado sobre ${repo}: uno por repo; otro lo abre una persona`
    : `la sesión ${sid} ya tiene un camino corto abierto sin tu ventana sobre ${repo}: uno así por repo; otro lo abrís vos, en tu ventana`;
}

/**
 * Las negativas del camino corto delegado: cada razón por la que lo abre una persona y no la coordinadora por delegación,
 * con lo que hace el modo suspendido del perfil (approvals.suspended_until). `coordinadora`: con la suspensión vigente en
 * el repo de la lista, lo firma la coordinadora (el dueño lo decidió el 15/12, T-1567). `persona`: sigue siendo del
 * dueño aunque rija la suspensión, por lo que dice `porque`. Toda negativa del camino delegado pasa por
 * `negativaDelegada`, en el freno (owner-window.js `pasaDelCupoDelegado`) y en el guion (marker-adhoc.js): la prueba de la
 * familia (adhoc-suspension-sensitive.test.js) falla si aparece una que decide sola o una clave sin declarar.
 * `enElArnes`: lo mismo para una lista que cae entera en los repos del arnés que nombra team-repos.json (`listaDelArnes`).
 * `coordinadora`: ahí la abre la coordinadora por delegación aunque toque lo sensible (decisión 98 del dueño, T-2195);
 * en un producto no cambia nada. `persona`: también en el arnés la abre una persona. Con `salvoProduccion`, la abre la
 * coordinadora sólo si la lista no toca producción ni datos (`tocaProduccionODatos`).
 */
const NEGATIVAS_DELEGADAS = Object.freeze({
  'riesgo-alto': { conLaSuspension: 'coordinadora', enElArnes: 'coordinadora', porque: 'los controles y el instalador; qué reglas cubre lo dice suspension.js; producción y lo sensible de otra regla quedan afuera (suspensionCubreLaLista)' },
  'de-fabrica': { conLaSuspension: 'coordinadora', enElArnes: 'coordinadora', porque: 'con el perfil sin nombrar adhoc-lane, la coordinadora abre sólo el de riesgo bajo; en el arnés, cualquiera (decisión 98)' },
  'ampliar-sacando': { conLaSuspension: 'coordinadora', enElArnes: 'coordinadora', salvoProduccion: true, porque: 'la lista nueva saca una entrada ya firmada' },
  'otro-carril': { conLaSuspension: 'coordinadora', enElArnes: 'persona', porque: 'ya hay otro camino corto delegado en el mismo repo' },
  // en el arnés, de 6 a 8 archivos de programa lo abre también la coordinadora (decisión 98); la tabla de quién firma lo fija
  // por tamaño (who-signs-table.test.js, T32)
  'tope-delegado': { conLaSuspension: 'persona', enElArnes: 'coordinadora', salvoProduccion: true, porque: 'el tamaño del carril delegado es el cupo de la organización (topes.delegado del perfil): en un producto se sube ahí, y el freno de guardar lo cuenta' },
  'sobre-cupo': { conLaSuspension: 'persona', enElArnes: 'persona', porque: 'pasar el tope lo aprueba el click de la persona; la coordinadora, sólo con las dos mitades: el perfil que la nombra y la lista en los repos del arnés (T-1946). La suspensión sola no lo da' },
  'no-pude-saber': { conLaSuspension: 'persona', enElArnes: 'persona', porque: 'lo que no se pudo medir lo abre una persona (T-852)' },
  'sin-aviso': { conLaSuspension: 'persona', enElArnes: 'persona', porque: 'por delegación la persona se entera antes de la constancia: sin entrega no hay arreglo; en los repos del arnés, sin el renglón de adhoc.log que reemplaza el aviso (T-2200)' },
});

/**
 * El texto de una negativa del camino delegado, o null si con la suspensión la firma la coordinadora. `clave`: una de
 * `NEGATIVAS_DELEGADAS`; una sin declarar no se levanta nunca (en duda, una persona). `texto`: el de la negativa, o null
 * si no aplica. `suspendida`: lo que midió la suspensión para esta lista (`suspensionRigeEnLaLista`, o
 * `suspensionCubreLaLista` para el riesgo alto), o null. `delArnes`: `true` sólo si la lista cae entera en los repos
 * del arnés, medida para esta misma `clave` (`listaDelArnes`); cualquier otro valor no levanta nada.
 */
function negativaDelegada(clave, texto, { suspendida = null, delArnes = false } = {}) {
  if (!texto) return null;
  const n = Object.prototype.hasOwnProperty.call(NEGATIVAS_DELEGADAS, clave) ? NEGATIVAS_DELEGADAS[clave] : null;
  if (!n) return texto;
  if (n.conLaSuspension === 'coordinadora' && suspendida) return null;
  return n.enElArnes === 'coordinadora' && delArnes === true ? null : texto;
}

// una migración, o la regla de quién ve qué en el sitio: los archivos de la señal `regla-de-quien-ve` (source-signals.js),
// escritos acá para no cargarla; la prueba de la lista única (adhoc-suspension-sensitive.test.js, T7c) los compara
const RE_DATOS = /\.sql$|(^|\/)drizzle\/|^scripts\/(lib\/people|site\/access)\.js$/i;

/**
 * ¿La lista toca producción o datos? Repo por repo: una regla de riesgo que no sea la de los controles ni la del
 * instalador (producción, permisos, pagos, secretos, lo que no se pudo medir), un archivo de producción que vive entre los
 * controles (suspension.js `sigueConPase`) o uno de datos (`RE_DATOS`). Una falla tira: quien llama la cuenta como producción.
 */
function tocaProduccionODatos(lista, modo) {
  const { riesgoDeArchivos } = require('./risk-paths.js');
  return reposDeLaLista(lista).some((repo) => {
    const rutas = lista.filter((f) => raizDe(f) === repo).map((f) => norm(path.relative(repo, f)));
    const r = riesgoDeArchivos(rutas, { repo });
    return !modo.cubreElRiesgo(r.value ? r.rule : 'controles', rutas) || rutas.some((f) => RE_DATOS.test(f));
  });
}

/**
 * ¿La lista ya normalizada cae entera en los repos del arnés que nombra team-repos.json, reconocidos por su origin
 * (who-signs.js `porQueNoSonDelArnes`, el mismo criterio que el renglón de adhoc.log)? Con `riesgo`, además, un riesgo
 * que no se pudo medir («no-pude-saber») nunca cuenta. Es la medida de `delArnes` para `negativaDelegada`, en el freno y
 * en el guion, con la `clave` de la negativa: una con `salvoProduccion` tampoco cuenta si la lista toca producción o
 * datos. Un archivo sin repo, un team-repos.json ilegible, una lista que mezcla un producto o cualquier falla:
 * false, y lo abre una persona como siempre. `arnes`: la raíz donde leer team-repos.json (las pruebas). Nunca tira.
 */
function listaDelArnes(lista, { arnes = null, riesgo = null, clave = null } = {}) {
  if (!Array.isArray(lista) || !lista.length) return false;
  if (riesgo && riesgo.regla === 'no-pude-saber') return false;
  try {
    const raices = lista.map(raizDe);
    if (raices.some((r) => !r)) return false;
    const WS = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'who-signs.js'));
    if (WS.delegacion.porQueNoSonDelArnes([...new Set(raices)], arnes ? { arnes } : {}) !== null) return false;
    return !(clave && NEGATIVAS_DELEGADAS[clave].salvoProduccion && tocaProduccionODatos(lista, WS.modo));
  } catch (_) { return false; }
}

/**
 * ¿El carril `carril` escribe y guarda `filePath` (en `repoRoot`), sensible o de riesgo alto, con la misma medida con la
 * que se abrió en los repos del arnés (`listaDelArnes`, decisión 98)? La usan el freno de escribir (story-gate-io.js) y el
 * de guardar (save-brake.js), y no mira la suspensión del perfil. Sólo el que abrió la coordinadora por delegación, y sólo
 * lo que su lista nombra tal como se guardó al abrir, que es lo que se midió: la prueba o el papeleo que pasa sin
 * nombrarse, o el destino de una entrada vuelta enlace después, si es sensible, sigue con una persona. El arreglo de un
 * rojo de CI no: guarda sin revisores. `real`: la ruta por los enlaces; `riesgo`: el de risk-paths.js si ya se
 * midió. Lo que no es sensible ni de riesgo alto, un riesgo sin medir o cualquier falla: false. Nunca tira.
 */
function delegadoEnElArnes({ carril, filePath, real = null, repoRoot, riesgo = null }) {
  if (!carril || carril.via !== 'delegacion' || carril.ciRojo || !repoRoot || !Array.isArray(carril.allowedFiles)) return false;
  try {
    const sensible = require('./save-ok.js').esSensible(norm(path.relative(repoRoot, filePath)));
    const r = riesgo || require('./risk-paths.js').riesgoDeRuta(filePath, { repo: repoRoot });
    if (!r || !(sensible || r.value)) return false;
    const entradas = new Set(carril.allowedFiles.map((x) => unidadEnMayuscula(String(x))));
    if (![sinEnlaces(real || filePath), escritoDe(filePath)].every((f) => entradas.has(unidadEnMayuscula(f)))) return false;
    const regla = r.value ? r.rule : null;
    // una vez por decisión: el freno de guardar pregunta por cada archivo sensible del cambio
    return require('./adhoc-base.js').deLaDecision(null, `del-arnes\0${regla}\0${carril.allowedFiles.join('\0')}`,
      () => listaDelArnes(carril.allowedFiles, { riesgo: regla ? { regla } : null }));
  } catch (_) { return false; }
}

/**
 * La primera ruta de riesgo alto que nombra una lista ya normalizada (la regla de `risk-paths.js`, repo por repo), o
 * null: `{ regla, archivo }`. Lo que no se pudo medir es riesgo alto («no-pude-saber»): en duda, lo abre una persona.
 */
function riesgoDeLaLista(lista) {
  const porRepo = new Map();
  for (const f of lista) {
    const r = raizDe(f);
    if (!r) continue;
    if (!porRepo.has(r)) porRepo.set(r, []);
    porRepo.get(r).push(f);
  }
  for (const [repo, archivos] of porRepo) {
    let r;
    try { r = require('./risk-by-content.js').riesgoConElModo(archivos, { repo }, { repos: [repo], origen: 'carril', rutas: archivos }); } catch (e) { return { regla: 'no-pude-saber', archivo: archivos[0] }; }
    if (r && r.value) return { regla: r.rule, archivo: r.file ? path.join(repo, r.file) : archivos[0] };
  }
  return null;
}

/**
 * La sombra del riesgo por contenido (risk-by-content.js): por cada repo de la lista, pide aparte el juicio del modelo
 * sobre lo preparado de sus archivos y vuelve en el acto. No cambia la decisión, que sigue siendo de la lista. Nunca tira.
 */
function sombraDelRiesgo(archivos) {
  try {
    const rbc = require('./risk-by-content.js');
    for (const repo of reposDeLaLista(archivos)) rbc.pedirJuicio({ repo, origen: 'carril', rutas: archivos.filter((f) => raizDe(f) === repo) });
  } catch (_) { /* sin sombra, la decisión no cambia */ }
}

/**
 * El riesgo alto de la lista más lo que la rama de cada repo de la lista ya cambió contra su base: lo mismo que mide el
 * freno de guardar (adhoc-base.js `medirLoPropio`, con la regla del camino corto). Sin esto, un carril que la lista hace
 * de riesgo bajo o común sale delegado y el freno de guardar después pide una persona por un archivo de un commit previo
 * de la rama (T-1279). `{ riesgo, lista, deLaRama }`: el riesgo (o null), la lista con lo de la rama sumado y lo que sumó
 * la rama. Sin poder medir la rama: riesgo alto («no-pude-saber»), como el freno, que con una falla no da verde.
 */
function riesgoConLaRama(lista, { medir = null, ciRojo = false } = {}) {
  const archivos = Array.isArray(lista) ? lista.filter((f) => typeof f === 'string' && f) : [];
  sombraDelRiesgo(archivos);
  const deLista = riesgoDeLaLista(archivos);
  // el arreglo de un rojo de CI: el freno de guardar no le pide revisores ni pase (lo sensible no entra en su lista), y lo
  // ya revisado del pedido no se le suma
  if (ciRojo) return { riesgo: deLista, lista: archivos, deLaRama: [] };
  const base = require('./adhoc-base.js');
  const repos = [...new Set(archivos.map(raizDe).filter(Boolean))];
  if (!repos.length) return { riesgo: deLista, lista: archivos, deLaRama: [] };
  const carril = { files: archivos };
  let m;
  try { m = (medir || base.medirLoPropio)(carril, { repos }); } catch (e) { m = { porRepo: {}, fallas: [String(e && e.message)] }; }
  const ya = new Set(archivos);
  const deLaRama = [];
  const rutas = m && m.porRepo ? base.rutasDe(m, carril, { como: 'todo' }) : {};
  for (const repo of Object.keys(rutas)) {
    for (const rel of rutas[repo]) {
      const abs = path.join(repo, rel);
      if (!ya.has(abs)) { ya.add(abs); deLaRama.push(abs); }
    }
  }
  const todo = [...archivos, ...deLaRama];
  if (deLista) return { riesgo: deLista, lista: todo, deLaRama };
  if (!m || (m.fallas && m.fallas.length)) return { riesgo: { regla: 'no-pude-saber', archivo: archivos[0] }, lista: todo, deLaRama };
  const { riesgoDeArchivos } = require('./risk-paths.js');
  // del riesgo, lo sin versionar que no está en la lista no cuenta: al abrir no hay comando que lo suba (adhoc-base.js
  // `rutasDe` «riesgo»)
  const delRiesgo = m.porRepo ? base.rutasDe(m, { allowedFiles: archivos, files: [] }, { como: 'riesgo' }) : {};
  for (const repo of Object.keys(rutas)) {
    const cuenta = new Set(delRiesgo[repo] || []);
    const propios = deLaRama.filter(R.insideOf(repo, { strict: true })).map((f) => path.relative(repo, f)).filter((rel) => cuenta.has(rel.replace(/\\/g, '/')));
    if (!propios.length) continue;
    let r;
    try { r = riesgoDeArchivos(propios, { repo, carril: 'corto' }); } catch (_) { return { riesgo: { regla: 'no-pude-saber', archivo: path.join(repo, propios[0]) }, lista: todo, deLaRama }; }
    if (r && r.value) return { riesgo: { regla: r.rule, archivo: r.file ? path.join(repo, r.file) : path.join(repo, propios[0]), deLaRama: true }, lista: todo, deLaRama };
  }
  return { riesgo: null, lista: todo, deLaRama };
}

/**
 * El riesgo alto de lo que la rama ya guardó y la lista no nombra (`faltan`, rutas enteras), o null: con la regla del
 * carril corto, la de `riesgoConLaRama`, y con la de la lista (`riesgoDeLaLista`, sin carril), la que los mide al
 * repedirlos ya nombrados. Lo usa el rechazo de `adhoc set` por la lista incompleta (T-1340), para que repedir no frene
 * después por un riesgo que no dijo (T-1279). Nunca tira: si no se puede medir, «no-pude-saber».
 */
function riesgoDeLoDeLaRama(faltan) {
  const { riesgoDeArchivos } = require('./risk-paths.js');
  const archivos = Array.isArray(faltan) ? faltan.filter((f) => typeof f === 'string' && f) : [];
  for (const repo of reposDeLaLista(archivos)) {
    const propios = archivos.filter(R.insideOf(repo, { strict: true })).map((f) => path.relative(repo, f));
    if (!propios.length) continue;
    for (const como of [{ carril: 'corto' }, {}]) {
      let r;
      try { r = riesgoDeArchivos(propios, { repo, ...como }); } catch (_) { r = { value: true, rule: 'no-pude-saber', file: propios[0] }; }
      if (r && r.value) return { regla: r.rule, archivo: path.join(repo, r.file || propios[0]), deLaRama: true };
    }
  }
  return null;
}

// Lo que las pruebas del arnés piden junto con un control nuevo: su clasificación en el inventario de controles y el
// archivo de los dueños del código, que se genera del inventario
const INVENTARIO_DE_CONTROLES = 'scripts/ci/controls-from-base.json';
const DUENOS_DEL_CODIGO = '.github/CODEOWNERS';
// un gancho nuevo todavía no está en ningún registro, y la regla de los controles no lo reconoce por su ruta
const GANCHO = /^(scripts\/hooks\/[^/]+\.(js|sh)|\.githooks\/[^/]+)$/;

/**
 * Lo que va a pedir un control nuevo de la lista y la lista no nombra (T-1459), o null: `{ controles, faltan }`, con
 * rutas enteras. Un control nuevo es un archivo que su repo todavía no conoce (`conoce`, de adhoc-base.js `repoConoce`),
 * que no es prueba ni guía, y que cae en la regla «controles» del riesgo o es un gancho. Sólo en un repo que tiene
 * inventario de controles. Lo que no se puede medir no avisa: el aviso ahorra una firma, no decide nada. Nunca tira.
 */
function loQuePideUnControlNuevo(lista, { conoce = null, riesgo = null } = {}) {
  const archivos = Array.isArray(lista) ? lista.filter((f) => typeof f === 'string' && f) : [];
  if (typeof conoce !== 'function') return null;
  const medir = riesgo || ((rels, repo) => require('./risk-paths.js').riesgoDeArchivos(rels, { repo }));
  const controles = [];
  const faltan = new Set();
  for (const repo of reposDeLaLista(archivos)) {
    let conInventario = false;
    try { conInventario = fs.statSync(path.join(repo, INVENTARIO_DE_CONTROLES)).isFile(); } catch (_) { conInventario = false; }
    if (!conInventario) continue;
    const delRepo = archivos.filter(R.insideOf(repo, { strict: true }));
    const nuevos = [];
    for (const abs of delRepo) {
      const rel = norm(path.relative(repo, abs));
      if (rel === INVENTARIO_DE_CONTROLES || rel === DUENOS_DEL_CODIGO || esPruebaODocumentacion(abs)) continue;
      let esNuevo = false;
      try { esNuevo = !conoce(repo, rel); } catch (_) { esNuevo = false; }
      if (!esNuevo) continue;
      let esControl = GANCHO.test(rel);
      if (!esControl) { try { const r = medir([rel], repo); esControl = !!(r && r.value && r.rule === 'controles'); } catch (_) { esControl = false; } }
      if (esControl) nuevos.push(abs);
    }
    if (!nuevos.length) continue;
    const pedidos = [INVENTARIO_DE_CONTROLES, DUENOS_DEL_CODIGO].map((rel) => path.join(repo, rel)).filter((abs) => !delRepo.includes(abs));
    if (!pedidos.length) continue;
    controles.push(...nuevos);
    for (const abs of pedidos) faltan.add(abs);
  }
  return controles.length ? { controles, faltan: [...faltan] } : null;
}

/**
 * ¿El modo suspendido del perfil (scripts/lib/suspension.js) cubre el riesgo alto `riesgo` de la lista? Rige en todos sus
 * repos, la regla es de las que suspende (los controles o el instalador) y la lista no nombra nada de producción.
 * `{ hasta }` o null: entonces el camino corto de riesgo alto lo abre la coordinadora designada por delegación. Nunca tira.
 */
function suspensionCubreLaLista(lista, riesgo) {
  if (!riesgo || !Array.isArray(lista) || !lista.length) return null;
  try {
    const S = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'who-signs.js')).modo;
    if (!S.cubreElRiesgo(riesgo.regla, lista)) return null;
  } catch (_) { return null; }
  // lo sensible que la suspensión no cubre (`sensibleFueraDeLaSuspension`) lo deja afuera `suspensionRigeEnLaLista`
  return suspensionRigeEnLaLista(lista);
}

/**
 * ¿El modo suspendido del perfil rige en todos los repos de la lista, sin un archivo sensible que no cubre
 * (`sensibleFueraDeLaSuspension`)? `{ hasta }` o null. Es la
 * medida de `suspensionCubreLaLista` sin el riesgo: la usan las negativas del camino delegado (`negativaDelegada`), que
 * miran el pedido aunque la lista no tenga una ruta de riesgo alto. Lo que no se pudo leer es null: en duda, una persona.
 */
function suspensionRigeEnLaLista(lista) {
  if (!Array.isArray(lista) || !lista.length) return null;
  try {
    const S = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'who-signs.js')).modo;
    const raices = [...new Set(lista.map(raizDe))];
    if (raices.some((r) => !r)) return null;
    // lo sensible que la suspensión no cubre va al dueño con su texto: la misma regla con la que los frenos del carril
    // delegado lo escriben y lo guardan (`sensibleFueraDeLaSuspension`), así no se abre un carril que después no escribe
    const sensible = (abs) => sensibleFueraDeLaSuspension(path.relative(raizDe(abs), abs), raizDe(abs));
    if (lista.some(sensible)) return null;
    const susp = S.suspension();
    return susp.activa && raices.every((r) => S.rigeEn(susp, r)) ? { hasta: susp.hasta } : null;
  } catch (_) { return null; }
}

/**
 * ¿`rel` (relativo a `repoRoot`) es sensible y sigue fuera del carril delegado aunque el modo suspendido rija en su repo?
 * Una sola regla para abrir el carril (`suspensionCubreLaLista`), escribir (story-gate-io.js) y guardar (save-brake.js):
 * lo sensible cuyo riesgo cubre la suspensión (los controles o el instalador, sin producción) lo abre, lo escribe y lo
 * guarda también el carril delegado, como el ok de guardar de una historia, que suspendido la coordinadora firma también
 * con lo sensible (delegated-signing.js, `save:sensible`). Sigue con una persona lo sensible de otra regla (producción,
 * rutas sensibles, la superficie compartida) o cuya regla no se pudo medir (T-1609). Quien llama ya sabe que la
 * suspensión rige en el repo. Sin la lista de lo sensible tira, como `esSensible`: quien llama dice que falta.
 */
function sensibleFueraDeLaSuspension(rel, repoRoot) {
  const r = R.slashPath(String(rel));
  if (!require('./save-ok.js').esSensible(r)) return false;
  try {
    const S = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'who-signs.js')).modo;
    const riesgo = require('./risk-paths.js').riesgoDeRuta(path.join(repoRoot, r), { repo: repoRoot });
    return !(riesgo && riesgo.value && S.cubreElRiesgo(riesgo.rule, [r]));
  } catch (_) { return true; }
}

// la documentación de un producto: un texto que lee una persona, nunca algo que se ejecuta, se despliega o dirige a un
// agente. Un `.txt` no entra: también son `requirements.txt`, `constraints.txt` o `CMakeLists.txt`
const RE_DOCUMENTACION = /\.(md|markdown|rst|adoc)$/i;
// las instrucciones de un agente (lo que lee la herramienta, no una persona): no son documentación aunque sean `.md`. Lo
// que vive en una carpeta oculta (la de una herramienta, un agente o la plataforma) tampoco
const RE_INSTRUCCIONES_DE_AGENTE = /(^|\/)(claude|agents|gemini|skill)\.md$|(^|\/)\.[^/]+\//i;
// del arnés, lo que decide qué abre el camino corto sin persona, y quién firma: tocarlo no es de riesgo bajo aunque la lista
// de lo sensible no lo nombre. Además, lo grave de los controles (producción, seguridad, firmas)
const RE_DECIDE_EL_CARRIL = /(^|\/)(adhoc-[^/]*|marker-adhoc|risk-paths|topics|review-rounds|atdd-order|harness-repo|story-gate[^/]*|code-files|pipeline-advisor-context|delegation-routing)\.js$/i;

/** ¿Un archivo de un producto es una prueba o documentación? Relativo a su repo; lo demás (infra, SQL, vistas, config) no. */
function esPruebaODocumentacion(abs) {
  const raiz = raizDe(abs);
  // relativa a su repo, con «/»; null si queda afuera
  const rel = raiz ? R.relativeInside(raiz, abs) : norm(abs);
  if (rel === null) return false;
  if (RE_INSTRUCCIONES_DE_AGENTE.test(rel)) return false;
  if (require('./risk-paths.js').esManifiesto(rel)) return false;
  if (RE_DOCUMENTACION.test(rel)) return true;
  return require('./atdd-order.js').isTestPath(rel);
}

/** Del arnés, ¿el archivo decide qué abre el camino corto o quién firma? Relativo a su repo. */
function decideElCarril(abs) {
  const raiz = raizDe(abs);
  const rel = raiz ? norm(path.relative(raiz, abs)) : norm(abs);
  return RE_DECIDE_EL_CARRIL.test(rel) || require('./risk-paths.js').esControlGraveODeSeguridad(rel);
}

/** ¿El archivo es del repo del arnés? Sólo dentro de un repo de git (no por el nombre de una carpeta suelta). */
function esDelRepoDelArnes(abs) {
  if (!raizDe(abs)) return false;
  try { return require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'harness-repo.js')).esRutaDelArnes(abs) === true; } catch (_) { return false; }
}

/**
 * La clasificación de un camino corto, que decide la máquina mirando los archivos (nunca la declara el agente) y queda
 * escrita en el carril para auditarla: `{ nivel, motivo, regla?, archivo? }`.
 *   - `alto`: una ruta de riesgo alto (`riesgoDeLaLista`: producción, seguridad, frenos, listas de excepciones, firmas,
 *     el portón o lo que no se pudo medir) o un cambio de datos (`datos` distinto de «sin-cambio»).
 *   - `bajo`: sin nada de lo anterior, y cada archivo es una prueba, documentación o un guion del arnés.
 *   - `comun`: lo demás (de un producto, todo lo que no es prueba ni documentación: código, infraestructura, SQL, vistas,
 *     configuración o dependencias).
 * La coordinadora abre de fábrica, por delegación, sólo el de riesgo bajo; el resto lo abre una persona, salvo que el
 * perfil nombre `adhoc-lane` en `approvals.delegated_signing`. `riesgo`, `esBajo` y `delArnes`, para las pruebas.
 */
function clasificarCarril({ lista, datos, cwd = null, riesgo = riesgoDeLaLista, esBajo = esPruebaODocumentacion, delArnes = null } = {}) {
  const archivos = Array.isArray(lista) ? lista.filter((f) => typeof f === 'string' && f) : [];
  if (!archivos.length) return { nivel: 'alto', regla: 'sin-lista', motivo: 'sin lista no se sabe qué toca' };
  const r = riesgo(archivos);
  if (r) return { nivel: 'alto', regla: r.regla, archivo: r.archivo, motivo: textoDelRiesgo(r, { cwd: cwd || process.cwd() }) };
  if (datos !== 'sin-cambio') return { nivel: 'alto', regla: 'datos', motivo: 'cambia de dónde salen los datos o quién los ve, o no lo dice' };
  // el criterio del repo del arnés, sin el aviso del portón cuando el arnés no está instalado: en duda, no es del arnés
  const esDelArnes = delArnes || esDelRepoDelArnes;
  const decide = archivos.find((f) => esDelArnes(f) && decideElCarril(f));
  if (decide) return { nivel: 'alto', regla: 'decide-el-carril', archivo: decide, motivo: `${relDeLaLista(decide, cwd || process.cwd())} decide qué abre el camino corto o quién firma` };
  const deProducto = archivos.find((f) => !esBajo(f) && !esDelArnes(f));
  if (deProducto) return { nivel: 'comun', archivo: deProducto, motivo: `${relDeLaLista(deProducto, cwd || process.cwd())} es de un producto y no es una prueba ni documentación` };
  return { nivel: 'bajo', motivo: 'sólo pruebas, documentación o guiones del arnés, sin riesgo alto ni cambio de datos' };
}

/**
 * La negativa del guion para un carril que la coordinadora abriría sólo de fábrica: por delegación, si el perfil no nombra
 * `adhoc-lane`, se abre sólo el de riesgo bajo. null si pasa. `deFabrica`: si la delegación es sólo de fábrica.
 */
function negativaDeFabrica({ via, clasificacion, deFabrica }) {
  if (via !== 'delegacion' || !deFabrica || (clasificacion && clasificacion.nivel === 'bajo')) return null;
  return `la coordinadora abre por su cuenta sólo un camino corto de riesgo bajo (pruebas, documentación o guiones del arnés, sin cambio de datos), y éste no lo es: ${(clasificacion && clasificacion.motivo) || 'no se pudo clasificar'}. Lo abre una persona`;
}

/** El renglón del riesgo alto para el resumen de la firma y los rechazos: la regla y el archivo. */
function textoDelRiesgo(riesgo, { cwd = process.cwd() } = {}) {
  if (!riesgo) return '';
  const rel = riesgo.archivo ? relDeLaLista(riesgo.archivo, cwd) : riesgo.archivo;
  return `riesgo alto (regla: ${riesgo.regla}, ${rel}${riesgo.deLaRama ? ', que la rama ya cambió' : ''})`;
}

/** ¿`rel` (relativa a su repo) es evidencia del pipeline, un trozo de memoria o el registro del modo? Pasan sin nombrarlos. */
function esPapeleo(rel) { return EVIDENCIA.test(rel) || MEMORIA.test(rel) || esModoDeLaRama(rel); }

// el papeleo de lo que está en la lista: la constancia del cambio de un control (la escribe sólo el guion firmado; el
// portón niega editarla a mano) y el renglón de suites.json de una prueba nueva
const CONSTANCIA = /^\.github\/control-changes\/[^/]+\.json$/;
const SUITES = 'scripts/tests/suites.json';
// dónde vive cada raíz de suites.json dentro del repo del arnés (su `__raices`)
const CARPETA_DE_LA_RAIZ = { arnes: 'scripts', 'agent-skills': 'skills' };
const esObjeto = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const relSegura = (r) => typeof r === 'string' && r !== '' && !path.isAbsolute(r) && !norm(r).split('/').includes('..');

/**
 * ¿La constancia firma lo que ya está guardado en la punta del repo? Las rutas de sus reglas que la lista no nombra
 * (`ajenas`: el pedido las guardó antes del carril, o en otro) pasan sólo si la constancia es entera (sus reglas dan su
 * hash, como la lee el juez de firmas, y se llama `<hash>.json`) y el blob de cada una es el de esa ruta en `HEAD`
 * (`borrado` si no está): así firma un cambio ya hecho, y no deja entrar uno nuevo. Lo que no se puede leer no pasa.
 */
function firmaLoGuardado(texto, ajenas, raiz, rel) {
  // entera y nombrada por su huella: la regla de control-change-prints.js, la misma del cierre de los cambios sin declarar
  if (!require('./control-change-prints.js').constanciaEntera(rel, texto)) return false;
  // git contesta un renglón por ruta: una ruta con un salto de línea correría las respuestas de las que siguen
  if (ajenas.some((x) => /[\r\n\0]/.test(x.path))) return false;
  // una ruta escrita de otra forma (`a/./b`, `a//b`, `a/b/`) no es la de git: su `missing` se leería como `borrado`
  if (ajenas.some((x) => { const r = norm(x.path); return path.posix.normalize(r) !== r || r.endsWith('/'); })) return false;
  const pedido = ajenas.map((x) => `HEAD:${norm(x.path)}`).join('\n') + '\n';
  const r = R.spawnGit(raiz, ['cat-file', '--batch-check'], { input: pedido, timeout: 10000, maxBuffer: 1024 * 1024 });
  if (r.error || r.status !== 0) return false;
  const renglones = String(r.stdout).split('\n');
  return ajenas.every((x, i) => {
    const m = /^([0-9a-f]+) blob \d+$/.exec(renglones[i] || '');
    const enLaPunta = m ? m[1] : (/ missing$/.test(renglones[i] || '') ? 'borrado' : null);
    return enLaPunta !== null && enLaPunta === x.blob;
  });
}

/**
 * ¿`abs` (relativa `rel` a su repo `raiz`) es papeleo de lo que nombra la lista? La constancia pasa si se lee y cada ruta
 * de sus `rules` está en la lista; suites.json, si contra su versión del último commit sólo suma renglones de pruebas de
 * la lista. Lo que no se puede leer, o sin git, no pasa.
 */
function esPapeleoDeLaLista(lista, abs, raiz, rel) {
  const set = new Set(lista.map(sinEnlaces));
  const esta = (r) => set.has(sinEnlaces(path.join(raiz, r)));
  if (CONSTANCIA.test(rel)) {
    let texto;
    let c;
    try { texto = fs.readFileSync(abs, 'utf8'); c = JSON.parse(texto); } catch (_) { return false; }
    const reglas = esObjeto(c) && Array.isArray(c.rules) ? c.rules : [];
    if (!reglas.length || !reglas.every((x) => esObjeto(x) && relSegura(x.path))) return false;
    const ajenas = reglas.filter((x) => !esta(norm(x.path)));
    return !ajenas.length || firmaLoGuardado(texto, ajenas, raiz, rel);
  }
  if (rel !== SUITES) return false;
  let ahora;
  try { ahora = JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (_) { return false; }
  const r = R.spawnGit(raiz, ['show', `HEAD:${SUITES}`], { timeout: 10000, maxBuffer: 1024 * 1024 });
  if (r.error || r.status !== 0) return false;
  let antes;
  try { antes = JSON.parse(r.stdout); } catch (_) { return false; }
  if (!esObjeto(ahora) || !esObjeto(antes)) return false;
  const deLaLista = (x) => esObjeto(x) && Object.prototype.hasOwnProperty.call(CARPETA_DE_LA_RAIZ, x.raiz) && relSegura(x.ruta) && esta(`${CARPETA_DE_LA_RAIZ[x.raiz]}/${norm(x.ruta)}`);
  for (const k of new Set([...Object.keys(antes), ...Object.keys(ahora)])) {
    if ((k === 'diarias' || k === 'semanales') && Array.isArray(antes[k]) && Array.isArray(ahora[k])) {
      // los renglones de antes siguen todos, tal cual; lo que sobra son renglones de pruebas de la lista
      const quedan = new Map();
      for (const x of ahora[k]) { const t = JSON.stringify(x); quedan.set(t, [...(quedan.get(t) || []), x]); }
      for (const x of antes[k]) {
        const t = JSON.stringify(x);
        const iguales = quedan.get(t);
        if (!iguales || !iguales.length) return false;
        iguales.pop();
      }
      if (![...quedan.values()].flat().every(deLaLista)) return false;
    } else if (JSON.stringify(antes[k]) !== JSON.stringify(ahora[k])) return false;
  }
  return true;
}

/**
 * ¿`abs` es la prueba de un archivo de la lista? En el mismo repo, en una carpeta de pruebas (o con nombre de prueba) y
 * con el nombre del archivo: `x.test.js`, `x.spec.ts`, `test_x.py`, `test-x.js` o `x_test.go` de un `x.<ext>` de la lista.
 */
function esPruebaDe(lista, abs, raiz) {
  if (!raiz) return false;
  const rel = R.relativeInside(raiz, abs);
  if (rel === null) return false;
  const { isTestPath } = require('./atdd-order.js');
  if (!isTestPath(rel)) return false;
  const base = path.basename(abs);
  // dentro de `__tests__/` la prueba de Jest lleva el mismo nombre que el archivo
  const enTests = rel.split('/').slice(0, -1).includes('__tests__');
  return lista.some((f) => {
    if (raizDe(f) !== raiz) return false;
    const stem = path.basename(f).replace(/\.[^.]+$/, '');
    if (!stem) return false;
    const s = escapar(stem);
    // x.test.js, x.spec.ts, test_x.py, test-x.js, x_test.go, y la de .NET: XTests.cs o XTest.cs
    const re = new RegExp(`^(?:${s}\\.(?:test|spec)\\.[^.]+|test[_-]${s}\\.[^.]+|${s}_test\\.[^.]+|${s}Tests?\\.[^.]+${enTests ? `|${s}\\.[^.]+` : ''})$`, 'i');
    return re.test(base);
  });
}
const escapar = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// la carpeta de un laboratorio de cazador dentro de una ruta (hunter-lab.js: `<temporal>/tycon-lab.XXXXXX/`): el primer
// tramo con ese nombre, que es el hijo de la raíz de laboratorios; un archivo `tycon-lab.cfg` adentro no la cambia
const CARPETA_DE_LABORATORIO = /^(.*?[\\/]tycon-lab\.[A-Za-z0-9_-]+)(?:[\\/]|$)/;

/**
 * ¿`abs` cae dentro de un laboratorio de cazador del pase? Sólo uno que armó `hunter-lab.js new`: en la carpeta temporal,
 * con su marca, `repo/` raíz de su propio git y sin remotos (`laboratorio()`, el mismo chequeo con el que la herramienta
 * opera). Su `repo/` es un git propio, así que sin esto la lista lo toma por un repo que no nombra y el cazador no puede
 * armar su sonda: la lente queda sin medir. Una carpeta con el nombre pero sin el resto no pasa.
 * Nunca pasa lo de adentro de un `.git` del laboratorio: un `commondir` o un enlace ahí lo injerta sobre un repo real, y
 * `hunter-lab.js commit` movería la rama de ése. Tampoco un repo puesto adentro del laboratorio que no es su `repo/` (una
 * copia enlazada del producto, otro clon): sólo el `repo/` del laboratorio y lo que no es de ningún repo (su casa).
 */
function esLaboratorioDeCazador(abs) {
  const ruta = String(abs || '');
  const m = CARPETA_DE_LABORATORIO.exec(ruta);
  if (!m || !esTemporal(ruta)) return false;
  if (norm(path.relative(m[1], ruta)).split('/').some((t) => t.toLowerCase() === '.git')) return false;
  let lab;
  try { lab = require('../hunter-lab.js').laboratorio(m[1]); } catch (_) { return false; }
  if (!lab || !lab.dir || lab.error) return false;
  const raiz = raizDe(ruta);
  return !raiz || unidadEnMayuscula(raiz) === unidadEnMayuscula(sinEnlaces(lab.repo));
}

// la carpeta de trabajo de una sesión de Claude Code es `jobs/<id>/tmp` en su carpeta, que vive en la carpeta personal
const CARPETA_DE_TRABAJO = /^[^/]+\/tmp(?:\/|$)/;
/** ¿`abs` cae en la carpeta de trabajo de una sesión: la de cualquiera, o la de ésta aunque la personal sea otra? */
function deUnTrabajo(abs, casa) {
  const propia = process.env.CLAUDE_JOB_DIR;
  if (propia && R.isInside(abs, sinEnlaces(path.join(propia, 'tmp')))) return true;
  return casa !== null && CARPETA_DE_TRABAJO.test(R.relativeInside(path.join(require('./state-dir.js').claudeDir(casa), 'jobs'), abs) || '');
}

/**
 * ¿`abs` cae en la carpeta temporal de la máquina, o en la de trabajo de una sesión? No mira si es de un repo. Una carpeta
 * temporal que es la personal (`HOME=/tmp` en un contenedor, `TMPDIR=$HOME`), o que la tiene adentro, no la vuelve temporal:
 * de la personal cuenta sólo una temporal que esté adentro, como en Windows.
 */
function esTemporal(abs, casa = null) {
  if (deUnTrabajo(abs, casa)) return true;
  const enCasa = casa !== null && R.isInside(abs, casa);
  return [os.tmpdir(), '/tmp', '/private/tmp'].map(sinEnlaces).some((c) => R.isInside(abs, c) && (!enCasa || Boolean(R.relativeInside(casa, c))));
}

// de la carpeta personal, lo que se reconoce como notas y no puede ser código ni configuración. En los documentos, por el tipo de
// archivo: ahí vive también lo que otro programa corre solo, como el perfil de PowerShell. Ninguno oculto ni en una carpeta
// oculta, ni un `.md` que puede ser de instrucciones para un agente, por cómo empieza su nombre
const NOTA_EN_DOCUMENTOS = /^(?:OneDrive[^/]*\/)?(?:Documents|Documentos)\/(?:[^./][^/]*\/)*(?!(?:claude|agents|gemini|copilot)[^/]*\.md$|skill\.md$)[^./][^/]*\.(?:md|txt|patch|diff|csv|pdf|png|jpe?g|gif|webp)$/i;
// la memoria de Claude Code y la papelera, por el lugar
const MEMORIA_O_PAPELERA = /^(?:\.claude\/projects\/[^/]+\/memory|\.Trash|\.local\/share\/Trash)(?:\/|$)(.*)$/;
const esNota = (enCasa) => {
  if (NOTA_EN_DOCUMENTOS.test(enCasa)) return true;
  const m = MEMORIA_O_PAPELERA.exec(enCasa);
  return Boolean(m) && !/(?:^|\/)(?:\.|(?:claude|agents|gemini|copilot|skill)(?:\.[^/]*)?\.md$)/i.test(m[1]);
};

/**
 * Las raíces reales de los repos que nombra la lista tal como se guardó: de cada entrada se sube por sus carpetas sin
 * seguir un enlace, hasta la primera con `.git`. Un enlace creado después de abrir no cambia el repo de la entrada.
 */
function reposEscritos(lista) {
  const raices = new Set();
  for (const x of lista) {
    let d = path.dirname(String(x));
    for (;;) {
      let enlace = false;
      try { enlace = fs.lstatSync(d).isSymbolicLink(); } catch (_) { enlace = false; }
      let conGit = false;
      try { fs.statSync(path.join(d, '.git')); conGit = true; } catch (_) { conGit = false; }
      if (!enlace && conGit) { raices.add(sinEnlaces(d)); break; }
      const arriba = path.dirname(d);
      if (arriba === d) break;
      d = arriba;
    }
  }
  return [...raices];
}

/**
 * ¿La ruta cae fuera de la lista? null (está, o está exenta) o `{ archivo, motivo }`. `filePath` y `real` (la ruta real,
 * por los enlaces) los da el borde, con la raíz real de su repo (`repoRoot`, null fuera de un repo). Fuera de un repo
 * frena salvo la carpeta temporal; la carpeta personal, salvo las notas, frena al carril delegado y no al de una persona.
 * `estricta` (el arreglo de un rojo de CI, que cuenta las pruebas en su tope): la prueba de un archivo de la lista no pasa
 * por su nombre.
 */
function fueraDeLaLista({ lista, filePath, real, repoRoot, home = os.homedir(), delegado = false, estricta = false, maqueta = null }) {
  if (!Array.isArray(lista)) return null;
  const abs = sinEnlaces(real || filePath);
  // las diferencias declaradas de la maqueta anotada (adhoc-screen.js): el freno de guardar las pide en ese archivo, y
  // pasan sin nombrarlo, como la evidencia. Sólo por su nombre de verdad: un enlace con ese nombre no es ese archivo
  if (esDiferenciasDeLaMaqueta(maqueta, abs, filePath)) return null;
  // la ruta escrita, con sus carpetas reales pero sin seguir el enlace del final: un enlace con otro nombre no es la entrada
  const escrito = escritoDe(filePath);
  // cada entrada vale por su nombre y por su destino: un enlace de la lista se edita por cualquiera de los dos
  const set = new Set(lista.flatMap((x) => [sinEnlaces(x), escritoDe(x)]));
  // un destino que la lista no nombraba al abrir, alcanzado por un enlace de ahora, vale sólo en un repo de la lista: un
  // enlace creado o reapuntado después no la agranda a otro repo
  const deLaLista = lista.some((x) => unidadEnMayuscula(String(x)) === abs) || reposEscritos(lista).some((r) => R.isInside(abs, r));
  if (set.has(abs) && set.has(escrito) && deLaLista) return null;
  // el laboratorio de un cazador del pase: un repo de prueba descartable, no uno del producto
  if (esLaboratorioDeCazador(abs)) return null;
  const raiz = repoRoot ? sinEnlaces(repoRoot) : raizDe(abs);
  if (!raiz) {
    const casa = home ? sinEnlaces(home) : null;
    // de la carpeta personal, al delegado lo frena todo menos lo temporal y las notas: la configuración, las claves, el estado
    // del arnés y los ganchos de git de un repo, también de uno sin copia de trabajo (`espejo.git/hooks`)
    const enCasa = casa ? R.relativeInside(casa, abs) : null;
    if (enCasa !== null) return delegado && (/\.git(?:\/|$)/i.test(enCasa) || R.nearestGitFolder(abs, { real: false }) || !(esTemporal(abs, casa) || esNota(enCasa))) ? { archivo: abs, motivo: 'carpeta personal' } : null;
    if (esTemporal(abs, casa)) return null;
    return { archivo: abs, motivo: 'fuera de un repo' };
  }
  const rel = norm(path.relative(raiz, abs));
  if (esPapeleo(rel)) return null;
  if (!estricta && esPruebaDe(lista, abs, raiz)) return null;
  if (esPapeleoDeLaLista(lista, abs, raiz, rel)) return null;
  if (esHistoriaDeOtroRepo(lista, abs, raiz)) return null;
  return { archivo: abs, motivo: 'no está en la lista' };
}

/**
 * ¿`abs` es el archivo de diferencias de la maqueta anotada en el carril (`<maqueta>-diferencias.md`, al lado de ella)?
 * `maqueta`: la ruta anotada (`adhoc.mockup.file`). La ruta escrita y la real tienen que ser ese archivo.
 */
function esDiferenciasDeLaMaqueta(maqueta, abs, filePath) {
  if (typeof maqueta !== 'string' || !path.isAbsolute(maqueta) || !/\.html?$/i.test(maqueta)) return false;
  // el mismo nombre que arma adhoc-screen.js (`archivoDeDiferencias`): la maqueta sin su extensión, más `-diferencias.md`
  const dif = sinEnlaces(`${maqueta.replace(/\.html?$/i, '')}-diferencias.md`);
  return unidadEnMayuscula(abs) === unidadEnMayuscula(dif) && unidadEnMayuscula(escritoDe(filePath)) === unidadEnMayuscula(dif);
}

// lo que se lee de un archivo para saber si es una historia: su identidad va en el encabezado
const TOPE_DE_HISTORIA = 256 * 1024;

/**
 * ¿`abs` es una historia que ya existe, en un repo que la lista no nombra? La lista cierra lo que el camino corto cambia
 * en sus repos; la historia del arreglo vive muchas veces en otro (el de las historias), que no siempre vale como hermano,
 * y corregirla no agranda el arreglo. Sólo un `.md` común (no un enlace) que ya declara su identidad de historia: uno
 * nuevo (su repo todavía no lo tiene en el último commit), otro texto o cualquier archivo de un repo de la lista siguen la
 * lista. Lo que no se puede leer no pasa.
 */
function esHistoriaDeOtroRepo(lista, abs, raiz) {
  if (!raiz || !/\.md$/i.test(abs)) return false;
  const propios = new Set([...reposEscritos(lista), ...lista.map(raizDe).filter(Boolean)].map(unidadEnMayuscula));
  // una lista que no cae en ningún repo no dice cuáles son los suyos: no exime nada
  if (!propios.size || propios.has(unidadEnMayuscula(raiz))) return false;
  // primero lo que no cuesta: el archivo, y que declare su identidad
  try {
    const st = fs.lstatSync(abs);
    if (!st.isFile() || st.size > TOPE_DE_HISTORIA) return false;
    if (require('./story-discovery.js').declaresStoryIdentity(fs.readFileSync(abs, 'utf8')) !== true) return false;
  } catch (_) { return false; }
  // «ya existe» es «su repo ya la tiene guardada»: un `.md` creado recién por otra vía, con un encabezado de historia,
  // no pasa al guardar por historia
  const rel = R.relativeInside(raiz, abs);
  if (!rel || /[\r\n\0]/.test(rel)) return false;
  const enLaPunta = R.spawnGit(raiz, ['--literal-pathspecs', 'cat-file', '-e', `HEAD:${rel}`], { timeout: 5000 });
  if (enLaPunta.error || enLaPunta.status !== 0) return false;
  // otra copia de un repo de la lista sigue siendo ese repo
  const RG = require('./repo-group.js');
  const principal = RG.checkoutPrincipal(raiz);
  if (!principal) return false;
  return ![...propios].some((r) => RG.checkoutPrincipal(r) === principal);
}

// Ampliar la lista firmada sin otra firma: sobre una lista que firmó una persona o la
// coordinadora por delegación, nunca sobre una abierta sin firma («hecho y avisado»), y hasta este total de archivos
const VIAS_FIRMADAS = new Set(['delegacion', 'terminal', 'ventana', 'click', 'mensaje']);
const TOPE_SIN_FIRMA = 5;
// un archivo que cambia lo que corre la CI o el despliegue no se suma sin firma, aunque el riesgo de la lista no lo cuente
const CI_O_DESPLIEGUE = /(^|[\\/])(\.github[\\/]workflows[\\/]|\.gitlab-ci\.ya?ml$|azure-pipelines[^\\/]*\.ya?ml$|pipelines[\\/])/i;

/**
 * ¿Se amplía la lista sin otra firma? `{ ok: true, agregados }` sólo si la pide la propia sesión (`otraSesion: false`)
 * sobre su lista con la firma vigente (`firmaVigente: true`: el portón todavía encuentra su renglón), la nueva contiene
 * entera a la firmada y suma algo,
 * tiene 5 archivos o menos, todos en los repos que ya nombraba, sin nada sensible ni de riesgo alto (lo que no se pudo
 * medir cuenta como riesgo), y el resto del carril no cambia (motivo, cupo, datos, maqueta, sobre cupo). Si no,
 * `{ ok: false, motivo }`, y la ampliación pide la firma de siempre. Al dueño le llega el aviso: eso lo hace quien llama.
 */
function ampliacionSinFirma({ actual, nueva, reason, maxFiles, datos, maqueta, sobreCupo, otraSesion, firmaVigente, riesgo = riesgoDeLaLista, clasificar = null }) {
  const no = (motivo) => ({ ok: false, motivo });
  // la lista de otra sesión (--for-session, la coordinadora) sólo se amplía con la firma de siempre
  if (otraSesion !== false) return no('la pide otra sesión');
  if (firmaVigente !== true) return no('la lista abierta no tiene su firma vigente');
  if (!actual || !Array.isArray(actual.allowedFiles) || !actual.allowedFiles.length) return no('no hay una lista firmada que ampliar');
  if (!VIAS_FIRMADAS.has(actual.via)) return no('la lista abierta no la firmó nadie');
  // el arreglo de un rojo de CI tiene su propio tope: no se agranda por este camino
  if (actual.ciRojo) return no('es el arreglo de un rojo de CI, que tiene su propio tope');
  if (!Array.isArray(nueva) || faltanEnLaNueva(actual.allowedFiles, nueva).length) return no('la lista nueva no contiene entera a la firmada');
  const firmada = new Set(actual.allowedFiles.map(unidadEnMayuscula));
  const agregados = nueva.filter((f) => !firmada.has(unidadEnMayuscula(f)));
  if (!agregados.length) return no('la lista nueva no suma nada');
  if (nueva.length > TOPE_SIN_FIRMA) return no(`la lista nueva tiene ${nueva.length} archivos, y sin firma llega hasta ${TOPE_SIN_FIRMA}`);
  if (reason !== actual.reason) return no('cambia el motivo del arreglo');
  if (maxFiles !== undefined && maxFiles !== actual.maxFiles) return no('cambia el cupo');
  if (datos !== undefined && datos !== actual.datos) return no('cambia la respuesta sobre los datos');
  if (maqueta) return no('anota una maqueta');
  if (sobreCupo || actual.sobreCupo) return no('el arreglo pasa el tope de la organización');
  const repos = new Set(actual.allowedFiles.map(raizDe));
  if (agregados.some((f) => { const r = raizDe(f); return !r || !repos.has(r); })) return no('suma un archivo de otro repo, o fuera de todo repo');
  if (agregados.some((f) => CI_O_DESPLIEGUE.test(path.relative(raizDe(f), f)))) return no('suma un archivo de la CI o del despliegue');
  let r;
  try { r = riesgo(nueva); } catch (_) { r = { regla: 'no-pude-saber', archivo: agregados[0] }; }
  if (r) return no(`la lista nombra una ruta de ${textoDelRiesgo(r)}`);
  // un carril de riesgo bajo abierto sin persona (la coordinadora de fábrica, o «hecho y avisado») no deja de serlo sin
  // firma: una lista que ya no es de riesgo bajo la ve una persona (T-1026). Sin poder clasificarla, tampoco
  if (actual.riesgo && actual.riesgo.nivel === 'bajo' && (actual.via === 'delegacion' || actual.via === 'avisado')) {
    let c;
    try { c = (clasificar || ((l) => clasificarCarril({ lista: l, datos: actual.datos })))(nueva); } catch (_) { c = null; }
    if (!c || c.nivel !== 'bajo') return no(`el carril se abrió sin persona por ser de riesgo bajo, y la lista nueva no lo es${c && c.motivo ? ` (${c.motivo})` : ''}`);
  }
  return { ok: true, agregados };
}

/**
 * ¿El pedido es el camino corto que ya está abierto, tal cual? Sólo sobre uno firmado (por una persona o por la
 * coordinadora) con la firma vigente, con la misma lista (en cualquier orden), el mismo motivo y, si los nombra, el mismo
 * cupo y la misma respuesta sobre los datos; sin maqueta ni rojo de CI. Repetirlo no pide otra firma: no cambia nada, y
 * pedirla anotaba otro renglón en la lista de la coordinadora, que lo firmaba de nuevo (T-1799). Lo preguntan el guion
 * (que dice «ya está abierto» y no escribe) y el freno de firmas (owner-window.js `adhocYaAbierto`).
 */
function pedidoYaAbierto({ actual, nueva, reason, maxFiles, datos, maqueta, ciRojo, firmaVigente }) {
  if (firmaVigente !== true || !actual || actual.ciRojo || (ciRojo !== undefined && ciRojo !== null && ciRojo !== false)) return false;
  if (!VIAS_FIRMADAS.has(actual.via) || maqueta) return false;
  if (!Array.isArray(actual.allowedFiles) || !Array.isArray(nueva) || !nueva.length) return false;
  const abierta = new Set(actual.allowedFiles.map(unidadEnMayuscula));
  const pedida = new Set(nueva.map(unidadEnMayuscula));
  if (abierta.size !== pedida.size || [...pedida].some((f) => !abierta.has(f))) return false;
  if (String(reason || '').trim() !== actual.reason) return false;
  if (maxFiles !== undefined && maxFiles !== actual.maxFiles) return false;
  return datos === undefined || datos === actual.datos;
}

/**
 * La hora de la firma de la declaración y sus ampliaciones. Ampliada sin firma conserva la de la lista firmada (el portón
 * busca su renglón en el registro con esa hora) y anota lo que sumó; con una firma nueva, la hora es la de ahora.
 */
function camposDeLaFirma({ existing, sinFirma, agregados = [], ahora }) {
  const previas = existing && Array.isArray(existing.ampliaciones) ? existing.ampliaciones : null;
  if (sinFirma && existing) return { firmadaEn: existing.firmadaEn, ampliaciones: [...(previas || []), { at: ahora, agregados }] };
  return { firmadaEn: ahora, ...(previas ? { ampliaciones: previas } : {}) };
}

/**
 * ¿La carpeta de la lista de otra sesión sigue siendo `antes`? El guion la resuelve una vez para armar la lista; si
 * después de la firma la misma pregunta da otra carpeta (la sesión se movió mientras el dueño miraba el cuadro), lo que
 * abriría no es lo que se firmó. `{ ok: true }`, o `{ problema }`. Con `--repo`, o para la propia sesión, la carpeta no
 * depende de otra sesión y no cambia (T-1629).
 */
function carpetaQueSigue({ antes, repo = null, forSession, sesion = null, cwd = null, casa = os.homedir() } = {}) {
  if ((repo !== null && repo !== undefined) || !forSession || forSession === sesion) return { ok: true };
  const ahora = carpetaDeLaLista({ repo, forSession, sesion, cwd, casa });
  if (ahora.carpeta && antes && path.resolve(ahora.carpeta) === path.resolve(antes)) return { ok: true };
  return { problema: `la carpeta de la sesión ${forSession} cambió entre la firma y la corrida (se firmó con ${antes}; ahora ${ahora.carpeta || ahora.problema})` };
}

module.exports = {
  ampliacionSinFirma, pedidoYaAbierto, camposDeLaFirma, carpetaQueSigue,
  sinEnlaces, unidadEnMayuscula, faltanEnLaNueva, normalizar, relDeLaLista, reposDeLaLista, repoDelCarril, repoVecinoFueraDelGrupo, carpetaDeLaSesion, carpetaDeLaLista, rutaDelRepo, raizDe, esCodigo, esCodigoRel, contar, problemaDeTopes, problemaDelMotivo,
  deOtroRepo, textoDeOtroRepo, esDiferenciasDeLaMaqueta, esHistoriaDeOtroRepo,
  esPapeleo, esPapeleoDeLaLista, esPruebaDe, esLaboratorioDeCazador, fueraDeLaLista, rechazoDeLaLista, textoDeAmpliar, textoOtroCarril, riesgoDeLaLista, riesgoConLaRama, riesgoDeLoDeLaRama, loQuePideUnControlNuevo, suspensionCubreLaLista, suspensionRigeEnLaLista, sensibleFueraDeLaSuspension, NEGATIVAS_DELEGADAS, negativaDelegada, listaDelArnes, delegadoEnElArnes, textoDelRiesgo, clasificarCarril, negativaDeFabrica, esPruebaODocumentacion,
};
