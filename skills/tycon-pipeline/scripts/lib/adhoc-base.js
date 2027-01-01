'use strict';
/**
 * adhoc-base.js — la base del camino rápido: contra qué se mide lo que cambió, y qué archivos son suyos. Una sola medida
 * para todos los que preguntan (el tope, la pantalla, los datos, el riesgo, la huella, los revisores y «descartar»).
 *
 *   ramaPrincipal(repo)       la rama contra la que se mide el repo: `main` si el remoto la tiene, si no la que nombra
 *                             `origin/HEAD` (un repo con `master`), y sin saberla `main` con aviso. `{ rama, sabida, aviso, remota }`.
 *   traerBase(repo)           trae esa rama del remoto y devuelve su commit: `{ sha, traida: true, ts, origen, rama }`; sin red (o
 *                             sin remoto) `{ sha: null, traida: false, motivo, ts, origen, rama }`. `origen` es el `origin` de ese
 *                             momento, leído aparte del `fetch` (null: no tenía). Nunca lee el `origin/<rama>` local, que puede
 *                             estar movido o atrasado: lee lo que trajo (FETCH_HEAD).
 *   conBase(adhoc, repo)      el carril con la base de ese repo anotada, si todavía no la tenía (el primer toque).
 *   loQueLaRamaYaGuardo(repo) los archivos de los commits de la rama desde su base: el pedido del carril los nombra.
 *   conBasesAlDia(adhoc)      el carril con `main` traído otra vez en cada repo cuyo `origin` es el de su base: lo que el freno
 *                             hace antes de frenar.
 *   mismoOrigen(a, b)         ¿dos formas de escribir la misma remota?
 *   repoConoce(repo, rel)     ¿el repo conoció esta ruta (en el índice o en la historia de sus ramas)?
 *   medirLoPropio(adhoc)      `{ porRepo: { <repo>: { base, cambios, sinSeguir, anotados } }, avisos, fallas, sinMedir }`: lo
 *                             que git sabe del carril en cada repo, sin decidir qué le importa a cada uno.
 *   rutasDe(medida, adhoc, …) lo que lee cada uno de la medida: `{ <repo>: [rel…] }`.
 *   reposQueSeMiden(…)        los repos de un guardado: `{ delCarril, delComando }`.
 *   cuentaDelCarril(adhoc)    `{ archivos, avisos, fallas }`: de lo propio, lo que suma para el tope.
 *   marcaSinSustento(…)       ¿la marca de riesgo alto nombra un archivo que ya no es del carril?
 *   huellaDelCarril(adhoc)    el sha256 del contenido de sus archivos de código, en cada repo: un cambio después de una
 *                             constancia la cambia.
 *   constanciaDelCarril(…)    `{ huella, sello }` para una constancia de revisores o del pase; `constanciaVigente` dice si
 *                             sigue valiendo: traer main sin choque, un comentario o una prueba no la vencen.
 *   anotarGuardadoDelCarril(…) la constancia de un guardado del carril que el freno dejó pasar.
 *   ramasDelCarril(…)         las ramas en que el carril guardó en un repo, según esas constancias.
 *   conMemoria(fn)            corre una decisión del freno de guardar recordando lo que vence desde cada sello: con la
 *                             misma medida, lo revisado se compara con lo de ahora una vez por sello.
 *   puntaConConstancia(repo, M) el commit más nuevo de la rama con constancia (un guardado de otro carril o la foto de
 *                             una corrida cerrada completa): lo propio se mide desde ahí, no desde M. Con main traído
 *                             después de esa punta, desde la punta juntada con main (`puntaJuntadaConMain`).
 *
 * Lo que no se puede leer (git que no contesta) no da verde: queda en `fallas`, y quien mide no guarda.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
// las preguntas de ruta, repo y copia (la misma ruta, adentro de una raíz, la carpeta con `.git` más cercana)
const R = require('./path-resolver.js');
const { slashPath, nativeRecord } = require('./path-resolver.js');

const RAMA = 'main';
const RAMA_DE_TRABAJO = 'dev';
const TOPE_MS = Number(process.env.TYCON_ADHOC_BASE_TIMEOUT_MS) || 8000;
const TOPE_CONOCE_MS = 3000;
// se lee al preguntar, y un 0 vale: las pruebas agotan el tiempo con él
const topeDeConoce = () => { const v = process.env.TYCON_ADHOC_KNOWN_TIMEOUT_MS; return v !== undefined && Number.isFinite(Number(v)) ? Number(v) : TOPE_CONOCE_MS; };

// git en inglés: `ubicar` reconoce «fuera de un repo» por el texto del error, que se traduce. Se arma una vez, al
// primer git: un script que carga este módulo sin llegar a git no carga la biblioteca.
let gitEnv = null;
// Con los objetos de verdad (sin reemplazos ni injertos, T-1889): un `git replace` de la base vaciaba lo medido.
const entornoDeGit = () => gitEnv || (gitEnv = ((g) => g.objetosDeVerdad(g.idiomaFijo()))(require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js'))));
// el tope de salida por defecto es de 1 MB: en un repo grande, la lista de archivos lo pasa y parece que git no contestó
const SALIDA_MAX = 64 * 1024 * 1024;
function git(repo, args, timeout = 5000) {
  return R.gitOrThrow(repo, args, { timeout, env: entornoDeGit(), maxBuffer: SALIDA_MAX }).trim();
}
const primeraLinea = (e) => String((e && (e.stderr || e.message)) || e).split('\n').find((l) => l.trim()) || 'git no contestó';

// Las rutas que se le pasan a git en una sola llamada (T-2368): con miles, git compara cada una contra cada archivo (el
// tiempo crece al cuadrado) y, pasado el tope de la línea de comandos (unos 32 mil caracteres en Windows), ni arranca. Van
// por tandas a los comandos que contestan ruta por ruta: juntar las tandas da lo mismo que una sola llamada.
const TANDA_MAX_LETRAS = 24000;
function porTandas(rutas) {
  const tandas = [];
  let tanda = [];
  let letras = 0;
  for (const r of rutas) {
    const n = String(r).length + 1;
    if (tanda.length && letras + n > TANDA_MAX_LETRAS) { tandas.push(tanda); tanda = []; letras = 0; }
    tanda.push(r);
    letras += n;
  }
  if (tanda.length) tandas.push(tanda);
  return tandas;
}
/** `git <args> -- <rutas>` por tandas, con la salida de cada una unida por `sep`. Sin rutas no llama a git. */
const gitPorTandas = (repo, args, rutas, sep) => porTandas(rutas).map((t) => git(repo, [...args, '--', ...t])).join(sep);

// La respuesta de cada carpeta, para todo el proceso: el freno del commit pregunta por las mismas carpetas cientos de
// veces, desde llamadas que no comparten `ubicados` (684 llamadas a git en un camino corto grande, 17 s de sus 20). Se
// reusa mientras la carpeta `.git` más cercana siga siendo la misma, que se mira en el disco sin llamar a git: un
// `git init`, un repo anidado nuevo o uno borrado en la misma corrida vuelven a preguntar. Se busca desde la ruta real,
// como git: una carpeta que es un enlace y pasa a apuntar a otro repo también vuelve a preguntar
const RECORDADAS = new Map();
function gitMasCercano(d) {
  return R.nearestGitFolder(d);
}

// La raíz de la carpeta temporal (la de los laboratorios de los cazadores, hunter-lab.js `raizDeLaboratorios`, y la del
// sistema) nunca es el repo de una ruta de adentro. Un repo copiado en esa raíz, con su `.git`, haría que git ubique ahí
// cada laboratorio y cada carpeta temporal, o que conteste «dubious ownership» (la raíz es de otro usuario) y el carril
// de toda sesión de la máquina quede sin medir. Con GIT_CEILING_DIRECTORIES git no sube hasta esa raíz; un repo de
// verdad en una subcarpeta de la temporal se ubica igual.
let techos = null;
function techosDeLaTemporal() {
  if (techos !== null) return techos;
  const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return null; } };
  // sin la herramienta del laboratorio, su misma regla: /tmp fuera de Windows (en macOS la temporal del sistema es otra)
  let laboratorios = null;
  try { laboratorios = require('../hunter-lab.js').raizDeLaboratorios(); } catch (_) { laboratorios = process.platform === 'win32' ? null : '/tmp'; }
  const tmp = require('os').tmpdir();
  techos = [...new Set([laboratorios, laboratorios && real(laboratorios), tmp, real(tmp)].filter(Boolean))].join(path.delimiter);
  return techos;
}
function gitSinSubirALaTemporal(d, args) {
  const techo = techosDeLaTemporal();
  if (!techo) return git(d, args);
  return R.gitOrThrow(d, args, { timeout: 5000, env: { ...entornoDeGit(), GIT_CEILING_DIRECTORIES: techo }, maxBuffer: SALIDA_MAX }).trim();
}

const esTecho = (d) => techosDeLaTemporal().split(path.delimiter).some((t) => t && R.samePath(t, d));

// Lo que hace que git trate a una carpeta distinto que a la de arriba al buscar su repo: su propia entrada `.git`, o que
// ella misma pueda ser la carpeta de un repo (git la reconoce por HEAD, objects y refs; un worktree, por commondir y gitdir).
const DE_UN_REPO = ['.git', 'HEAD', 'objects', 'refs', 'commondir', 'gitdir'];
const hay = (p) => { try { fs.lstatSync(p); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } };

/**
 * La respuesta de la carpeta de arriba, si git va a dar la misma para `d`, o null (T-2368). Git busca el repo subiendo
 * de carpeta en carpeta: desde una carpeta sin nada de un repo (`DE_UN_REPO`) sigue igual que desde la de arriba, salvo
 * que la de arriba sea un techo, que esté en otro disco o que el entorno le diga a git dónde está el repo. Se sube por la
 * ruta real, como git. Un repo cuya raíz no contiene a `d` (un `core.worktree` de otro lado) también pregunta. Sin esto,
 * una carpeta de datos sin ignorar, con miles de subcarpetas, lanzaba un git por cada una: 2.000 carpetas, 48 s.
 */
function deLaMadre(d) {
  const e = entornoDeGit();
  if (e.GIT_DIR || e.GIT_WORK_TREE || e.GIT_COMMON_DIR || (!techosDeLaTemporal() && e.GIT_CEILING_DIRECTORIES)) return null;
  try {
    const real = fs.realpathSync(d);
    const madre = path.dirname(real);
    if (madre === real || esTecho(madre) || DE_UN_REPO.some((n) => hay(path.join(real, n)))) return null;
    if (fs.statSync(real).dev !== fs.statSync(madre).dev) return null;
    const u = ubicar(madre);
    // un git que no contestó arriba no contesta abajo: es la misma búsqueda. Tampoco se guarda, y la próxima vuelve a preguntar
    if (u.fuera || u.falla) return u;
    return u.raiz && R.isInside(real, u.raiz) ? u : null;
  } catch (_) { return null; }
}

/**
 * `{ raiz }` con la raíz real del repo de una ruta; `{ fuera: true }` si la ruta no está en un repo (la carpeta temporal
 * de la sesión, por ejemplo); `{ falla }` si git no contestó. La respuesta de cada carpeta que existe se guarda y se
 * reusa: las rutas de una misma carpeta preguntan una sola vez (un git que no contestó no se guarda). Con `ubicados` (un
 * `Map` carpeta → resultado), además, lo ya ubicado se comparte entre llamadas sin volver a mirar el disco.
 */
function ubicar(p, ubicados) {
  let d = String(p);
  try { if (!fs.statSync(d).isDirectory()) d = path.dirname(d); } catch (_) { d = path.dirname(d); }
  while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
  if (ubicados && ubicados.has(d)) return ubicados.get(d);
  const marca = gitMasCercano(d);
  const recordada = RECORDADAS.get(d);
  if (recordada && recordada.marca === marca) {
    if (ubicados) ubicados.set(d, recordada.u);
    return recordada.u;
  }
  // git mira igual la carpeta de la que arranca aunque sea un techo: la raíz de la temporal misma (un archivo suelto ahí, o
  // un laboratorio ya borrado, sube hasta ella) no es de ningún repo, sin preguntarle
  let u = esTecho(d) ? { fuera: true } : deLaMadre(d);
  if (!u) {
    try { u = { raiz: fs.realpathSync(gitSinSubirALaTemporal(d, ['rev-parse', '--show-toplevel'])) }; } catch (e) {
      const err = String((e && (e.stderr || e.message)) || e);
      // adentro de `.git` o de un repo pelado no hay árbol de trabajo: tampoco hay nada que medir
      u = /not a git repository|must be run in a work tree/i.test(err) ? { fuera: true } : { falla: primeraLinea(e) };
    }
  }
  // un git que no contestó puede contestar en la próxima ruta: sólo se guarda lo que no cambia en la corrida
  if (!u.falla) {
    RECORDADAS.set(d, { u, marca });
    if (ubicados) ubicados.set(d, u);
  }
  return u;
}
/** La raíz del repo de una ruta, o null (fuera de un repo, o git que no contesta). */
function raizDe(p) { return ubicar(p).raiz || null; }

/** El `origin` del repo, o null si no tiene. Git que no contesta, sube. */
function origenDe(repo) {
  try { return deLaDecision(null, `origen\0${repo}`, () => git(repo, ['remote', 'get-url', 'origin'])); } catch (e) {
    if (/no such remote/i.test(String(e.stderr || e.message))) return null;
    throw e;
  }
}

/**
 * La rama contra la que se mide el camino corto en un repo, y la principal que dice su remoto: la lectura de save-ok.js
 * (`ramaPrincipal`, la única), con la memoria de la decisión. `{ rama, sabida, aviso, remota }`.
 */
function ramaPrincipal(repo) {
  return deLaDecision(null, `principal\0${repo}`, () => require('./save-ok.js').ramaPrincipal(repo));
}
/** Las ramas de integración de un repo: la principal del remoto y `dev`. */
const ramasDeIntegracion = (repo) => [...new Set([ramaPrincipal(repo).rama, RAMA_DE_TRABAJO])];

function traerBase(repo) {
  // traer la rama principal mueve su `origin/<rama>`: el punto con ella y lo que se comparó con ella ya no valen
  olvidarLoComparado();
  const ts = new Date().toISOString();
  let origen = null;
  try { origen = origenDe(repo); } catch (_) { /* git que no contesta: el fetch lo dice */ }
  const principal = ramaPrincipal(repo);
  const sinSaber = principal.sabida ? {} : { aviso: principal.aviso };
  try {
    git(repo, ['fetch', '--quiet', '--no-tags', 'origin', principal.rama], TOPE_MS);
    return { sha: git(repo, ['rev-parse', 'FETCH_HEAD^{commit}']), traida: true, ts, origen, rama: principal.rama, ...sinSaber };
  } catch (e) {
    return { sha: null, traida: false, motivo: `no pude traer ${principal.rama} de origin: ${primeraLinea(e).trim()}${principal.sabida ? '' : ` (${principal.aviso})`}`, ts, origen, rama: principal.rama, ...sinSaber };
  }
}

/** El carril con la base del repo anotada si no la tenía: `{ adhoc, aviso }` (aviso sólo si la base no se trajo). */
function conBase(adhoc, repo) {
  const bases = { ...((adhoc && adhoc.bases) || {}) };
  if (bases[repo]) return { adhoc, aviso: null };
  const b = traerBase(repo);
  bases[repo] = b;
  return { adhoc: { ...adhoc, bases }, aviso: b.traida ? null : `camino rápido: la base de ${repo} queda sin traer (${b.motivo}); al guardar se mide con lo anotado y el commit, sin la rama` };
}

/**
 * Las formas de una remota reducidas a `servidor/ruta`: sin usuario ni clave, sin `.git` ni barra final, el servidor en
 * minúsculas; https, ssh y `git@srv:ruta` son lo mismo, y `file:///x` es `/x`. Azure DevOps: sus tres formas dan
 * `dev.azure.com/<org>/<proyecto>/<repo>`. Lo que no entra en esas formas queda como texto.
 */
function formaDeLaRemota(url) {
  let u = String(url || '').trim();
  if (!u) return '';
  if (/^file:\/\//i.test(u)) u = u.replace(/^file:\/\//i, '');
  let servidor = null;
  let ruta = null;
  const conEsquema = /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.*)$/i.exec(u);
  const scp = /^(?:[^@/]+@)?([^/:]+):(?!\/)(.*)$/.exec(u);
  if (conEsquema) [servidor, ruta] = [conEsquema[1], conEsquema[2]];
  else if (scp && !/^[A-Za-z]$/.test(scp[1])) [servidor, ruta] = [scp[1], scp[2]];
  if (servidor === null) return slashPath(u).replace(/\/+$/, '').replace(/\.git$/i, '');
  servidor = servidor.toLowerCase();
  ruta = ruta.replace(/\/+$/, '').replace(/\.git$/i, '');
  const vs = /^([^.]+)\.visualstudio\.com$/.exec(servidor);
  if (vs) return `dev.azure.com/${vs[1]}/${ruta.replace('/_git/', '/')}`.toLowerCase();
  if (servidor === 'ssh.dev.azure.com') return `dev.azure.com/${ruta.replace(/^v3\//, '')}`.toLowerCase();
  if (servidor === 'dev.azure.com') return `dev.azure.com/${ruta.replace('/_git/', '/')}`.toLowerCase();
  return `${servidor}/${ruta}`;
}
/** ¿Dos formas de la misma remota? No es una barrera de seguridad: un error da un falso freno, con salida. */
function mismoOrigen(a, b) {
  const x = formaDeLaRemota(a);
  return !!x && x === formaDeLaRemota(b);
}
/** ¿El `origin` de hoy es el de la base anotada? Una base sin `origen` (de un carril viejo) no lo sabe: no. */
function deEseOrigen(anotada, hoy) {
  if (!anotada || !Object.prototype.hasOwnProperty.call(anotada, 'origen')) return false;
  if (anotada.origen === null || hoy === null) return anotada.origen === hoy;
  return mismoOrigen(anotada.origen, hoy);
}

/**
 * El carril con `main` traído otra vez en los repos que ya tienen base: `{ adhoc, alDia, avisos }`, con los repos cuya base
 * quedó recién traída y lo que no se pudo. Se compara el `origin` antes del `fetch`: uno que no es el de la base anotada (o
 * una base sin `origen`) no se trae, porque su `main` podría ser esta misma rama y el `fetch` movería `origin/main`.
 */
function conBasesAlDia(adhoc) {
  const bases = { ...((adhoc && adhoc.bases) || {}) };
  const alDia = [];
  const avisos = [];
  for (const repo of Object.keys(bases)) {
    let hoy;
    try { hoy = origenDe(repo); } catch (e) { avisos.push(`camino rápido: ${repo} sigue con la base anotada (${primeraLinea(e)})`); continue; }
    if (!deEseOrigen(bases[repo], hoy)) { avisos.push(`camino rápido: ${repo} sigue con la base anotada: su origin ya no es el de esa base`); continue; }
    const b = traerBase(repo);
    if (!b.traida) { avisos.push(`camino rápido: ${repo} sigue con la base anotada (${b.motivo})`); continue; }
    bases[repo] = b;
    alDia.push(repo);
  }
  return { adhoc: { ...adhoc, bases }, alDia, avisos };
}

// La etiqueta de `git ls-files -v` de un archivo con una bandera del índice (`--skip-worktree`, `--assume-unchanged`): el
// diff no ve lo que el archivo tiene.
const CON_BANDERA = /^(S|[a-z])/;
const ES_SHA = /^[0-9a-f]{7,64}$/i;

/**
 * Donde la rama se separó de la base: lo que `main` agregó después no es de la rama. Sin historia común, la base: mide de
 * más. Con git caído, también; el diff que sigue lo dice como una falla.
 */
function puntoDeSalida(repo, sha) {
  try { return git(repo, ['merge-base', sha, 'HEAD']) || sha; } catch (_) { return sha; }
}

/** La ruta real (por los enlaces de carpeta, como /tmp → /private/tmp); la de su carpeta si el archivo ya no está. */
function rutaReal(f) {
  try { return fs.realpathSync(f); } catch (_) {
    try { return path.join(fs.realpathSync(path.dirname(f)), path.basename(f)); } catch (__) { return String(f); }
  }
}
/** La ruta con la carpeta existente más cercana resuelta: un enlace en el camino (como /tmp en mac) no cambia la ruta. */
function rutaResuelta(f) {
  let cerca = path.resolve(String(f));
  const resto = [];
  for (;;) {
    try { return path.join(fs.realpathSync(cerca), ...resto); } catch (_) {
      const arriba = path.dirname(cerca);
      if (arriba === cerca) return path.resolve(String(f));
      resto.unshift(path.basename(cerca));
      cerca = arriba;
    }
  }
}
// la ruta de `abs` desde la raíz `repo`, con `/`; null si está afuera o es la raíz misma
const relDe = (repo, abs) => R.relativeInside(repo, abs) || null;

/**
 * ¿El repo conoció esta ruta? Está en el índice, o un commit de alguna rama la tocó. Una ruta que ya no está en el disco es
 * del repo sólo así: una sonda borrada que git nunca siguió, la ruta de un worktree borrado vista desde el repo de afuera o
 * una variable sin expandir (`$L/p.js`) no traen a su repo; una pantalla borrada y commiteada, sí. Si se agota el tiempo,
 * cuenta como conocida (del lado seguro) y lo dice en `avisos`.
 */
// lo que ya se le preguntó a git en este proceso: la misma ruta del mismo repo no se vuelve a preguntar
const CONOCE = new Map();
function repoConoce(repo, rel, avisos = []) {
  const clave = `${repo}\0${rel}`;
  if (CONOCE.has(clave)) return CONOCE.get(clave);
  const tope = topeDeConoce();
  // a destiempo no se recuerda: la próxima vez se pregunta de nuevo
  const agotado = () => { avisos.push(`camino corto: no pude saber a tiempo si ${repo} conoce ${rel}: cuenta como suya`); return true; };
  if (tope <= 0) return agotado();
  let conoce;
  try {
    conoce = Boolean(git(repo, ['--literal-pathspecs', 'ls-files', '--', rel], tope))
      || !!git(repo, ['--literal-pathspecs', 'log', '-1', '--format=%H', '--branches', '--', rel], tope);
  } catch (e) {
    if (e && (e.code === 'ETIMEDOUT' || e.signal === 'SIGTERM')) return agotado();
    // sin commits, `log` no tiene qué recorrer: no la conoce. Otro error: ante la duda, se mide
    conoce = !/does not have any commits|bad default revision/i.test(String(e.stderr || e.message));
  }
  CONOCE.set(clave, conoce);
  return conoce;
}

/**
 * Lo anotado por las ediciones del carril, con su ruta real. Para el tope (`sinMarca`), la ruta de la marca de riesgo sola
 * no cuenta como anotada: en un carril viejo la puso el freno, no una edición. Para el riesgo, la huella y los revisores
 * sí cuenta: puede ser la de una edición, y un archivo ignorado sólo se ve por lo anotado.
 */
function anotadasDe(adhoc, { sinMarca = false } = {}) {
  const files = (adhoc && Array.isArray(adhoc.files) ? adhoc.files : []);
  const marca = adhoc && adhoc.riesgoAlto && adhoc.riesgoAlto.archivo;
  const rutas = (adhoc && Array.isArray(adhoc.rutas) ? adhoc.rutas : []).filter((f) => !sinMarca || f !== marca || files.includes(f));
  return [...new Set([...rutas, ...files].filter((f) => typeof f === 'string' && path.isAbsolute(f)).map(rutaResuelta))];
}

/**
 * Los repos del carril (los de su base y los de las rutas que anotó) y las rutas cuyo repo no se pudo ubicar. Una ruta que
 * ya no está en el disco trae a su repo sólo si el repo la conoce (`repoConoce`). `ubicados`: lo ya ubicado, compartido
 * entre llamadas (ver `ubicar`).
 */
function reposYHuerfanas(adhoc, avisos = [], { ubicados } = {}) {
  // con lista, los repos del carril son los de la lista: una edición en otro repo (la otra copia del mismo trabajo) se
  // anota, pero ese repo no es del carril (@story-10.34)
  const deLaLista = reposDeLaLista(adhoc, { ubicados });
  const repos = new Set(deLaLista ? deLaLista.repos : Object.keys((adhoc && adhoc.bases) || {}));
  const huerfanas = deLaLista ? [...deLaLista.huerfanas] : [];
  for (const f of [...((adhoc && adhoc.rutas) || []), ...((adhoc && adhoc.files) || [])]) {
    if (typeof f !== 'string') continue;
    const u = ubicar(f, ubicados);
    if (u.falla) { huerfanas.push(String(f)); continue; }
    if (!u.raiz || repos.has(u.raiz) || deLaLista) continue;
    if (fs.existsSync(f)) { repos.add(u.raiz); continue; }
    const rel = relDe(u.raiz, rutaResuelta(f));
    if (rel && repoConoce(u.raiz, rel, avisos)) repos.add(u.raiz);
  }
  return { repos: [...repos], huerfanas };
}
function reposDelCarril(adhoc, opts = {}) { return reposYHuerfanas(adhoc, [], opts).repos; }

/**
 * Los repos de la lista del carril (`allowedFiles`): `{ repos, huerfanas }`, cada repo escrito como la clave
 * de `bases` si es el mismo, así la medida encuentra su base. Un carril sin lista (el formato viejo) da null, y uno cuya
 * lista no cae en ningún repo (un arreglo en la carpeta personal) también: los dos cuentan sus repos como antes, por las
 * bases y las rutas anotadas. Una entrada cuyo repo no se ubica (git que no contesta) es una huérfana.
 */
function reposDeLaLista(adhoc, { ubicados } = {}) {
  if (!adhoc || !Array.isArray(adhoc.allowedFiles)) return null;
  const claves = Object.keys(adhoc.bases || {});
  const repos = [];
  const huerfanas = [];
  // la maqueta no suma su repo: puede vivir en otra copia, y esa copia entera no es del carril (el freno de la pantalla
  // la mide por su archivo)
  for (const f of adhoc.allowedFiles) {
    if (typeof f !== 'string' || !path.isAbsolute(f)) continue;
    const u = ubicar(f, ubicados);
    if (u.falla) { huerfanas.push(f); continue; }
    // una copia retirada (ya no está en disco) sigue siendo del carril por su base anotada: quien la mide dice que no está
    const r = u.raiz ? (claves.find((k) => k === u.raiz) || claves.find((k) => mismoRepo(k, u.raiz)) || u.raiz) : claves.find((k) => adentro(k, f));
    if (!r) continue;
    if (!repos.includes(r)) repos.push(r);
  }
  return repos.length || huerfanas.length ? { repos, huerfanas } : null;
}
/** ¿`f` está adentro de la carpeta `raiz`? Por la ruta escrita y por la real: la carpeta puede no estar en disco. */
function adentro(raiz, f) {
  // adentro sin ser la carpeta misma: `relativeInside` da '' para la misma y null para una de afuera
  return [[raiz, f], [rutaResuelta(raiz), rutaResuelta(f)]].some(([r, x]) => Boolean(R.relativeInside(r, x)));
}

// Las rutas que lista git, separadas por NUL (`-z`): sin comillas ni escapes en los nombres con acentos o espacios.
// `-z` va antes de todo lo demás: después de un `--` git lo leería como una ruta.
const rutasDeGit = (repo, [sub, ...resto]) => git(repo, ['-c', 'core.quotepath=false', sub, '-z', ...resto]).split('\0').filter(Boolean);
/** Los cambios de un diff, con la ruta vieja de un movimiento: `[{ ruta, vieja }]`. */
function cambiosDeGit(repo, args) {
  const campos = git(repo, ['-c', 'core.quotepath=false', 'diff', '-z', '--name-status', '--find-renames', ...args]).split('\0').filter(Boolean);
  const out = [];
  for (let i = 0; i < campos.length;) {
    const estado = campos[i++];
    if (/^[RC]/.test(estado)) out.push({ ruta: campos[i + 1], vieja: campos[i] }), i += 2;
    else out.push({ ruta: campos[i++], vieja: null });
  }
  return out;
}

/**
 * ¿Sigue siendo un repo la carpeta anotada? Una que ya no está (un worktree borrado), sin `.git`, o con un `.git` que apunta
 * a un repo que ya no está (los restos de un worktree), no tiene nada que medir. Un repo roto sí: su `.git` está, y que git
 * no conteste es «no pude medir». Otro error sube.
 */
function sigueElRepo(repo) {
  try {
    fs.statSync(repo);
    const punto = path.join(repo, '.git');
    if (fs.statSync(punto).isDirectory()) return true;
    const destino = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(punto, 'utf8'));
    return !destino || fs.existsSync(path.resolve(repo, destino[1]));
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return false;
    throw e;
  }
}

// git que no contesta sube: no es «el commit no está», y el texto mandaría a reabrir el carril sin motivo
const existeElCommit = (repo, sha) => {
  try { git(repo, ['cat-file', '-e', `${sha}^{commit}`]); return true; } catch (e) {
    if (e && e.status === 128 && /not a valid object|bad object|Not a valid object name|could not get object info/i.test(String(e.stderr || e.message))) return false;
    if (e && e.status === 1) return false;
    throw e;
  }
};
const corto = (sha) => String(sha).slice(0, 12);

/**
 * Desde dónde se mide lo propio de un repo, en un solo lugar: `{ sha, de, aviso? }` (de: 'integracion' | 'constancia' |
 * 'constancia-con-main' | 'anotada' | 'sin-base'), o `{ falla }` con la salida escrita. Con la rama de integración, si la
 * rama ya tiene una punta con constancia después de la bifurcación (`puntaConConstancia`), desde esa punta; si main se
 * trajo después de esa punta, desde la punta juntada con main, cuando junta limpio (`puntaJuntadaConMain`). Se compara el `origin` de hoy con el anotado antes de mirar ninguna
 * rama remota:
 *  - el mismo `origin` (o sin base anotada): la bifurcación con la rama de integración más cercana (`main` o `dev`). Una
 *    sola: «igual a la otra rama» no quiere decir «entró de ahí», y un revert masivo no sumaría. En `dev` con `main` traído
 *    y sin empujar, lo ya integrado suma hasta que se empuja: es un límite escrito, con salida en el click. Sin ninguna, el
 *    punto de salida de la base anotada; sin `sha`, lo anotado y el commit, con el aviso; con un `sha` que el repo no
 *    tiene, no se mide.
 *  - otro `origin`, o una base sin `origen` (de un carril viejo): no se le cree a sus ramas, que podrían traer esta misma
 *    rama como `main`. Se mide desde el punto de salida de la base anotada, con aviso; sin ella, no se mide.
 */
function laBase(repo, adhoc, nacido, { pedidoAbierto, estado } = {}) {
  // el arreglo de un rojo de CI (lib/ci-red-lane.js) se mide desde la punta del pedido que dio rojo: lo ya revisado del
  // pedido no suma al tope ni pide revisores
  const delPedido = adhoc && adhoc.ciRojo && adhoc.ciRojo.puntas && adhoc.ciRojo.puntas[repo];
  if (delPedido && ES_SHA.test(delPedido) && existeElCommit(repo, delPedido)) return { sha: delPedido, de: 'pedido' };
  const anotada = adhoc && adhoc.bases && adhoc.bases[repo];
  const hoy = origenDe(repo);
  const cabeza = () => (nacido ? git(repo, ['rev-parse', '--verify', '-q', 'HEAD']) : null);
  const sinBase = (motivo) => ({ sha: cabeza(), de: 'sin-base', aviso: `camino corto: ${repo} no tiene su base traída (${motivo}): la rama no se midió, sólo lo anotado y el commit` });
  const shaAnotado = anotada && anotada.sha && ES_SHA.test(anotada.sha) ? anotada.sha : null;
  const otro = anotada && !deEseOrigen(anotada, hoy);
  if (otro) {
    if (shaAnotado && existeElCommit(repo, shaAnotado)) return { sha: nacido ? puntoDeSalida(repo, shaAnotado) : null, de: 'anotada', aviso: `camino corto: el origin de ${repo} no es el de su base anotada: se mide desde esa base` };
    const por = Object.prototype.hasOwnProperty.call(anotada, 'origen') ? 'el origin cambió desde que se abrió el carril' : 'el carril se abrió antes de que la base anotara su origin';
    return { falla: `camino corto: en ${repo} ${por}, y su base anotada ${shaAnotado ? `(${corto(shaAnotado)}) no está en el repo` : 'no tiene commit'}: cerrá y reabrí el carril (marker.js adhoc clear y adhoc set)` };
  }
  if (nacido) {
    const candidatas = [];
    for (const rama of ramasDeIntegracion(repo)) {
      try {
        const sha = git(repo, ['merge-base', 'HEAD', `origin/${rama}`]);
        candidatas.push({ sha, adelante: Number(git(repo, ['rev-list', '--count', `${sha}..HEAD`])) });
      } catch (e) {
        // exit 1: historias sin relación. La rama que falta lo dice el texto
        if (e.status !== 1 && !/not a valid object name/i.test(String(e.stderr || e.message))) throw e;
      }
    }
    if (candidatas.length) {
      const M = candidatas.sort((a, b) => a.adelante - b.adelante)[0].sha;
      // lo que la rama ya guardó con su constancia no se vuelve a medir: se mide desde esa punta
      const conEstado = estado ? { dir: estado } : {};
      const p = puntaConConstancia(repo, M, { adhoc, ...conEstado });
      if (p.sha) return { sha: p.sha, de: 'constancia', ...(p.aviso ? { aviso: p.aviso } : {}) };
      // con main traído después de la punta, la punta juntada con main (fila 262)
      const j = p.aviso ? { sha: null } : puntaJuntadaConMain(repo, M, { adhoc, ...conEstado });
      if (j.sha) return { sha: j.sha, de: 'constancia-con-main', ...(j.aviso ? { aviso: j.aviso } : {}) };
      // una rama apilada sobre otra con pedido abierto y revisada en esta máquina se mide desde su punta (T-1357)
      const ap = p.aviso || j.aviso ? { sha: null } : puntaApilada(repo, M, { adhoc, ...conEstado, ...(pedidoAbierto ? { pedidoAbierto } : {}) });
      if (ap.sha) return { sha: ap.sha, de: 'apilada', apilada: { pedido: ap.pedido, rama: ap.rama, punta: ap.sha } };
      const aviso = p.aviso || j.aviso || ap.aviso;
      return { sha: M, de: 'integracion', ...(aviso ? { aviso } : {}) };
    }
  }
  if (!shaAnotado) return sinBase((anotada && anotada.motivo) || `sin origin/${ramaPrincipal(repo).rama}`);
  if (!existeElCommit(repo, shaAnotado)) {
    return { falla: `camino corto: la base anotada de ${repo} (${corto(shaAnotado)}) no está en el repo: con red, repetí el comando (trae ${ramaPrincipal(repo).rama} de nuevo); sin red, cerrá y reabrí el carril (marker.js adhoc clear y adhoc set)` };
  }
  return { sha: nacido ? puntoDeSalida(repo, shaAnotado) : null, de: 'anotada' };
}

/**
 * Lo que la rama ya guardó contra su base (la misma de `laBase`, sin carril): los archivos de los commits desde ahí hasta
 * HEAD, con la ruta vieja de un movimiento, sin lo de la copia de trabajo. Es lo que el freno cuenta al empujar: el pedido
 * del carril lo pide en la lista y en el cupo antes de la firma, o el empuje pide otra sobre cupo y otra por la lista
 * (T-1340). `{ rutas: [abs…] }`; `{ rutas: [], falla }` si git no contesta o la base no se puede medir.
 */
function loQueLaRamaYaGuardo(repo) {
  try {
    if (!sigueElRepo(repo)) return { rutas: [] };
    try { git(repo, ['rev-parse', '--verify', '-q', 'HEAD']); } catch (e) { if (e.status === 1) return { rutas: [] }; throw e; }
    const base = laBase(repo, null, true);
    if (base.falla) return { rutas: [], falla: base.falla };
    if (!base.sha || base.de === 'sin-base') return { rutas: [] };
    const rels = cambiosDeGit(repo, [base.sha, 'HEAD', '--']).flatMap((c) => [c.ruta, c.vieja]).filter(Boolean);
    return { rutas: [...new Set(rels)].map((rel) => path.join(repo, rel)) };
  } catch (e) {
    return { rutas: [], falla: `git no contestó en ${repo} (${primeraLinea(e)})` };
  }
}

// ── la punta con constancia ─────────────────────────────────────────────────────────────────────────────────────────

// Las constancias viven en la carpeta de estado del arnés, la de `gates.log`, que el portón de edición no deja escribir a
// una sesión: los guardados del carril que el freno dejó pasar, y los cierres archivados de las corridas.
const GUARDADOS = 'carril-guardados.jsonl';
const CIERRES = 'timing-history';
// cuánto se mira hacia atrás: los commits de la rama, sus cierres de corrida, sus guardados, las puntas encadenadas y, por
// cierre, los commits desde su foto. Los registros son de toda la máquina: primero se elige lo de la rama y después se
// corta. Al revés, lo de las otras sesiones empuja afuera lo ya revisado de ésta, y se pide todo otra vez
const COMMITS_MAX = 50;
const CIERRES_MAX = 50;
const GUARDADOS_MAX = 200;
const ENCADENADAS_MAX = 3;
const DESDE_LA_FOTO_MAX = 5;
const estadoDelArnes = () => require('./state-dir.js').stateDir(os.homedir());
const noPudeLeer = (que, e) => `camino corto: no pude leer las constancias de las puntas (${que}: ${(e && e.code) || primeraLinea(e)}): se mide desde main`;
const ramaDe = (repo) => { const r = deLaDecision(null, `rama\0${repo}`, () => git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])); return r === 'HEAD' ? null : r; };

/**
 * Quién es el carril: sus guardados no le sirven de punta a él mismo (si no, partir el trabajo en varios commits esquivaría
 * su tope), sólo al arreglo que viene después. Sale de cuándo se declaró, se firmó y con qué motivo. Ampliar o achicar la
 * lista firma de nuevo y puede cambiar el motivo, pero el trabajo es el mismo: `marker.js adhoc set` anota entonces la
 * identidad de antes en `identidad`, y es la que vale. Cerrar el carril y abrir otro no la pasa: el trabajo nuevo es otro.
 */
const ES_IDENTIDAD = /^[0-9a-f]{16}$/;
function idDelCarril(adhoc) {
  if (!adhoc) return null;
  if (typeof adhoc.identidad === 'string' && ES_IDENTIDAD.test(adhoc.identidad)) return adhoc.identidad;
  const partes = [adhoc.declaredAt, adhoc.firmadaEn, adhoc.reason].map((x) => (x == null ? '' : String(x)));
  return partes.every((x) => !x) ? null : crypto.createHash('sha256').update(partes.join('\0')).digest('hex').slice(0, 16);
}

/**
 * El contenido de cada ruta en el índice y en el disco: `{ rel: { indice, disco } }` (null: no está). `sinSeguir`: las que
 * la medida vio sin seguimiento, que no están en el índice y no se le preguntan (T-2368).
 */
function contenidosDe(repo, rels, sinSeguir = []) {
  const indice = new Map();
  const noSeguidas = new Set(sinSeguir);
  const enElIndice = rels.filter((r) => !noSeguidas.has(r));
  for (const l of gitPorTandas(repo, ['-c', 'core.quotepath=false', '--literal-pathspecs', 'ls-files', '-s', '-z'], enElIndice, '\0').split('\0')) {
    const m = /^\d+ ([0-9a-f]+) 0\t(.*)$/s.exec(l);
    if (m) indice.set(m[2], m[1]);
  }
  const enDisco = rels.filter((r) => {
    try { return fs.statSync(path.join(repo, r)).isFile(); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return false; throw e; }
  });
  const hashes = enDisco.length ? gitPorTandas(repo, ['hash-object'], enDisco, '\n').split('\n') : [];
  if (hashes.length !== enDisco.length) throw new Error('git hash-object no devolvió un contenido por archivo');
  const disco = new Map(enDisco.map((r, i) => [r, hashes[i]]));
  return Object.fromEntries(rels.map((r) => [r, { indice: indice.get(r) || null, disco: disco.get(r) || null }]));
}

/**
 * Anota el guardado de un carril que el freno dejó pasar: `{ ts, repo, rama, base, carril, marca, archivos }`, con cada
 * archivo de lo propio del repo como está en el índice y en el disco. El freno corre antes del comando: un `git commit` solo
 * guarda el índice; con `-a` o un `git add` en el mismo comando, el disco. Al buscar la punta vale cualquiera de los dos,
 * salvo con marca de riesgo alto: ahí sólo el disco, que es lo que vieron los revisores. Sin medida, con fallas o sin nada
 * propio no anota. `{ anotado }`, o `{ anotado: false, aviso }` si algo impidió anotarlo: nunca tira, y quien guarda
 * sigue igual.
 */
function anotarGuardadoDelCarril({ adhoc, medida, repo, dir = estadoDelArnes(), ahora = new Date().toISOString(), sinSeguir = true } = {}) {
  const no = (por) => ({ anotado: false, aviso: `camino corto: no anoté la constancia del guardado en ${repo} (${por}): el próximo arreglo de la rama se mide desde main` });
  try {
    if (!medida || (medida.fallas || []).length) return { anotado: false };
    const e = medida.porRepo && (medida.porRepo[repo] || medida.porRepo[rutaReal(repo)]);
    if (!e) return no('el repo no está en la medida del carril');
    if (!e.base || !e.base.sha) return no('la medida no tiene base');
    // lo que git todavía no sigue, sólo lo que contó el riesgo (`rutasDe` «riesgo»): un archivo sin anotar que el commit
    // suba deja la punta sin reconocer, y el carril siguiente mide desde main
    const k = Object.keys(medida.porRepo).find((r) => medida.porRepo[r] === e);
    const rels = rutasDe(medida, adhoc, { como: 'riesgo', repos: [k], sinSeguir })[k] || [];
    if (!rels.length) return { anotado: false };
    const rama = ramaDe(repo);
    if (!rama) return no('HEAD suelto, sin rama');
    // con los revisores y el pase vigentes para lo que guarda (un pase salteado no cuenta): sólo un guardado así le sirve de
    // base a una rama apilada encima (`puntaApilada`, T-1357)
    const revisado = !!(adhoc && adhoc.revisores && adhoc.pase && !adhoc.pase.salteado) && (() => {
      const huella = module.exports.huellaDelCarril(adhoc, medida);
      return constanciaVigente(adhoc.revisores, adhoc, medida, { huella }) && constanciaVigente(adhoc.pase, adhoc, medida, { huella });
    })();
    const renglon = { ts: ahora, repo: rutaReal(repo), rama, base: e.base.sha, carril: idDelCarril(adhoc), marca: !!(adhoc && adhoc.riesgoAlto), revisado, archivos: contenidosDe(repo, rels, e.sinSeguir || []) };
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, GUARDADOS), `${JSON.stringify(renglon)}\n`);
    return { anotado: true };
  } catch (err) {
    return no((err && err.code) || primeraLinea(err));
  }
}

// el archivo leído una vez por proceso mientras no cambie: /wip y la oficina preguntan por cada camino corto. Se lee entero:
// un carril viejo (el que se adjudicaba el pedido ajeno) guardó hace días
let ramasLeidas = null;

/**
 * Lo que el carril guardó en ese repo, según las constancias de sus guardados (las escribe el freno de la sesión dueña):
 * `{ ramas, ultimo }`, las ramas que tenía la carpeta al guardar y la hora del último guardado (ms, null sin guardados).
 * La rama es la de ANTES del comando: un `git switch -c x && git commit` deja anotada la de antes. Lo usa el aviso de
 * terminados para no adjudicarle a un carril viejo el pedido de la rama de otra sesión (un puesto reusado).
 */
function ramasDelCarril({ adhoc, repo, dir = estadoDelArnes() } = {}) {
  const vacio = { ramas: new Set(), ultimo: null };
  const id = idDelCarril(adhoc);
  if (!id) return vacio;
  const archivo = path.join(dir, GUARDADOS);
  let st = null;
  try { st = fs.statSync(archivo); } catch (_) { return vacio; }
  if (!ramasLeidas || ramasLeidas.archivo !== archivo || ramasLeidas.mtimeMs !== st.mtimeMs || ramasLeidas.size !== st.size) {
    const porCarril = new Map();
    let texto = '';
    try { texto = fs.readFileSync(archivo, 'utf8'); } catch (_) { return vacio; }
    for (const l of texto.split('\n').filter((x) => x.trim())) {
      let g;
      try { g = JSON.parse(l); } catch (_) { continue; }
      if (!g || typeof g.carril !== 'string' || typeof g.repo !== 'string' || typeof g.rama !== 'string' || !g.rama) continue;
      const clave = `${g.carril}\0${g.repo}`;
      const e = porCarril.get(clave) || { ramas: new Set(), ultimo: null };
      e.ramas.add(g.rama);
      const t = Date.parse(g.ts);
      if (Number.isFinite(t) && (e.ultimo === null || t > e.ultimo)) e.ultimo = t;
      porCarril.set(clave, e);
    }
    ramasLeidas = { archivo, mtimeMs: st.mtimeMs, size: st.size, porCarril };
  }
  return ramasLeidas.porCarril.get(`${id}\0${rutaReal(repo)}`) || vacio;
}

const esContenido = (x) => x === null || (typeof x === 'string' && ES_SHA.test(x));
/**
 * Los guardados anotados de ese repo y esa rama, del más nuevo al más viejo, hasta GUARDADOS_MAX. Recordar más no da por
 * bueno nada que cambió: la punta se reconoce por el contenido de cada archivo (`puntaConConstancia`). De los últimos
 * renglones del registro se leen todos, y uno que no se lee lo dice el aviso; más atrás, sólo los que nombran la rama: el
 * archivo crece, y se lee en cada medida. Uno viejo que no se lee no avisa para siempre: sin él se revisa de más.
 */
function guardadosDe(dir, repo, rama, { delRepo = (r) => r === repo } = {}) {
  let texto;
  try { texto = fs.readFileSync(path.join(dir, GUARDADOS), 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { lista: [] };
    return { lista: [], aviso: noPudeLeer(GUARDADOS, e) };
  }
  const lista = [];
  let rotos = 0;
  const deLaRama = `"rama":${JSON.stringify(rama)}`;
  for (const [i, l] of texto.split('\n').filter((x) => x.trim()).reverse().entries()) {
    if (lista.length >= GUARDADOS_MAX) break;
    const reciente = i < GUARDADOS_MAX;
    if (!reciente && !l.includes(deLaRama)) continue;
    let g;
    try { g = JSON.parse(l); } catch (_) { rotos += reciente ? 1 : 0; continue; }
    const forma = g && ES_SHA.test(String(g.base)) && g.archivos && typeof g.archivos === 'object'
      && Object.values(g.archivos).every((c) => c && esContenido(c.indice) && esContenido(c.disco));
    if (!forma) { rotos += reciente ? 1 : 0; continue; }
    if (g.rama === rama && delRepo(g.repo)) lista.push(g);
  }
  return { lista, ...(rotos ? { aviso: noPudeLeer(GUARDADOS, { code: `${rotos} renglón(es) que no se leen` }) } : {}) };
}

/**
 * Las fotos de «Preparar el pull request» de las corridas cerradas completas de ese repo y esa rama: `[{ arbol, cabeza }]`
 * (el árbol sin el papeleo y el commit desde el que se tomó). Sólo los cierres posteriores a `desde` (segundos): uno
 * anterior a la bifurcación no puede tener una punta suya. Un cierre que no se lee lo dice el aviso.
 */
function fotosDe(dir, repo, rama, desde) {
  const carpeta = path.join(dir, CIERRES);
  let nombres;
  try { nombres = fs.readdirSync(carpeta).filter((n) => n.endsWith('.json')); } catch (e) {
    if (e.code === 'ENOENT') return { fotos: [] };
    return { fotos: [], aviso: noPudeLeer(CIERRES, e) };
  }
  const recientes = [];
  for (const n of nombres) {
    // uno que se borró mientras se listaba no estaba
    try { const t = fs.statSync(path.join(carpeta, n)).mtimeMs; if (t >= desde * 1000) recientes.push({ n, t }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  const fotos = [];
  let rotos = 0;
  // como los guardados: de los últimos se leen todos, y más atrás sólo los que nombran la rama
  for (const [i, { n }] of recientes.sort((a, b) => b.t - a.t).entries()) {
    if (fotos.length >= CIERRES_MAX) break;
    const reciente = i < CIERRES_MAX;
    let m;
    try {
      const texto = fs.readFileSync(path.join(carpeta, n), 'utf8');
      if (!reciente && !texto.includes(JSON.stringify(rama))) continue;
      m = JSON.parse(texto).marker;
    } catch (_) { rotos += reciente ? 1 : 0; continue; }
    if (!m || !m.cierre || m.cierre.estado !== 'completa' || !Array.isArray(m.prepareCommitHuellas)) continue;
    for (const h of m.prepareCommitHuellas) {
      if (h && rutaReal(String(h.repo)) === repo && h.rama === rama && ES_SHA.test(String(h.arbol))) fotos.push({ arbol: h.arbol, cabeza: ES_SHA.test(String(h.cabeza)) ? h.cabeza : null, ...(Array.isArray(h.sinLaHistoria) ? { sinLaHistoria: h.sinLaHistoria } : {}) });
    }
  }
  return { fotos, ...(rotos ? { aviso: noPudeLeer(CIERRES, { code: `${rotos} cierre(s) que no se leen` }) } : {}) };
}

/**
 * Los sellos que revisó la última vuelta CERRADA de revisores de cada corrida abierta, en el repo `real`: un arreglo rápido
 * sobre la rama de una historia todavía abierta mide desde ahí, no desde main. Una vuelta sin cerrar no cuenta
 * (frozen-tree.js `vueltaCerradaDeLosRevisores`). `{ arboles, aviso? }`.
 */
function arbolesRevisados(dir, real) {
  let nombres;
  try { nombres = fs.readdirSync(path.join(dir, 'active')).filter((n) => n.endsWith('.json')); } catch (e) {
    if (e.code === 'ENOENT') return { arboles: [] };
    return { arboles: [], aviso: noPudeLeer('active', e) };
  }
  const ft = require('./frozen-tree.js');
  const { reviewersClose } = require('./run-facts.js');
  const arboles = [];
  let rotos = 0;
  for (const n of nombres) {
    let m;
    try { m = nativeRecord(JSON.parse(fs.readFileSync(path.join(dir, 'active', n), 'utf8'))); } catch (_) { rotos += 1; continue; }
    const v = ft.vueltaCerradaDeLosRevisores(m, reviewersClose(m), { stateDir: dir });
    for (const r of (v && v.repos) || []) if (r && ES_SHA.test(String(r.tree)) && rutaReal(String(r.repo)) === real) arboles.push(r.tree);
  }
  return { arboles, ...(rotos ? { aviso: noPudeLeer('active', { code: `${rotos} marcador(es) que no se leen` }) } : {}) };
}

/**
 * La punta con constancia de la rama: el commit P más nuevo entre M (el punto en común con la rama de integración, sin
 * incluirlo) y HEAD que desciende de M y tiene su constancia —el árbol que vio la última vuelta cerrada de revisores de
 * una corrida abierta (igual salvo el papeleo), el árbol de la foto de una corrida cerrada completa, o el guardado de
 * OTRO carril: cada archivo con el contenido anotado y todo lo cambiado desde su base dentro de la lista, con la
 * base en M u otra punta válida—. Un merge de `main` después de P lo deja fuera: P ya no desciende del M de hoy. `adhoc`:
 * el carril que mide, cuyos guardados no cuentan. `{ sha }` (null: no hay) y `aviso` si una constancia no se pudo leer.
 */
function puntaConConstancia(repo, M, { adhoc = null, dir = estadoDelArnes(), hasta = 'HEAD', rama: deOtraRama = null, soloRevisados = false } = {}) {
  try {
    const real = rutaReal(repo);
    const rama = deOtraRama || ramaDe(repo);
    if (!rama) return { sha: null };
    const commits = git(repo, ['rev-list', '--ancestry-path', `--max-count=${COMMITS_MAX}`, `${M}..${hasta}`]).split('\n').filter(Boolean);
    if (!commits.length) return { sha: null };
    const propio = idDelCarril(adhoc);
    // la rama base de una apilada se guardó casi siempre en otra copia del mismo repo (otro worktree): cuenta igual
    const g = guardadosDe(dir, real, rama, soloRevisados ? { delRepo: (r) => r === real || mismoDepositoDeGit(r, real) } : {});
    // `soloRevisados`: sólo los guardados con revisores y pase vigentes; las fotos y las vueltas de revisores no dicen
    // si corrió el pase
    const guardados = g.lista.filter((x) => (!propio || x.carril !== propio) && (!soloRevisados || x.revisado === true));
    const f = soloRevisados ? { fotos: [] } : fotosDe(dir, real, rama, Number(git(repo, ['log', '-1', '--format=%ct', M])) || 0);
    const rv = soloRevisados ? { arboles: [] } : arbolesRevisados(dir, real);
    const aviso = g.aviso || f.aviso || rv.aviso;
    if (!guardados.length && !f.fotos.length && !rv.arboles.length) return { sha: null, ...(aviso ? { aviso } : {}) };
    const enLaRama = new Set(commits);
    // lo que revisó la vuelta: un commit de la rama igual a ese sello, sin contar el papeleo (la historia, la evidencia)
    const deLaVuelta = new Set();
    if (rv.arboles.length) {
      const ft = require('./frozen-tree.js');
      for (const sha of commits) {
        const arbol = git(repo, ['rev-parse', `${sha}^{tree}`]);
        if (rv.arboles.some((t) => { const c = ft.changed(repo, t, arbol); return !c.error && c.files.length === 0; })) { deLaVuelta.add(sha); break; }
      }
    }
    // la foto se toma antes del commit: su punta es su cabeza o uno de los commits que le siguen, no cualquiera de la rama
    const deLaFoto = new Set();
    for (const foto of f.fotos) {
      if (!foto.cabeza || !(foto.cabeza === M || enLaRama.has(foto.cabeza))) continue;
      const despues = git(repo, ['rev-list', '--ancestry-path', '--reverse', `${foto.cabeza}..${hasta}`]).split('\n').filter(Boolean).slice(0, DESDE_LA_FOTO_MAX);
      for (const sha of [foto.cabeza, ...despues]) {
        if (sha === M || deLaFoto.has(sha)) continue;
        const so = require('./save-ok.js');
        const a = so.arbolDelCommit(repo, sha, so.comoLaFoto({ ...foto, repo }));
        if (a.error) throw new Error(a.error);
        if (a.arbol === foto.arbol) deLaFoto.add(sha);
      }
    }
    const blobs = new Map();
    const blobsDe = (sha) => {
      if (!blobs.has(sha)) {
        const rels = [...new Set(guardados.flatMap((x) => Object.keys(x.archivos)))];
        blobs.set(sha, new Map(gitPorTandas(repo, ['-c', 'core.quotepath=false', '--literal-pathspecs', 'ls-tree', '-r', '-z', sha], rels, '\0')
          .split('\0').map((l) => /^\d+ blob ([0-9a-f]+)\t(.*)$/s.exec(l)).filter(Boolean).map((m) => [m[2], m[1]])));
      }
      return blobs.get(sha);
    };
    const validas = new Map();
    // si una ruta cuenta para la huella, una vez por ruta: se pregunta por cada guardado y cada commit de la rama
    const cuentan = new Map();
    const valida = (sha, vuelta) => {
      if (deLaFoto.has(sha) || deLaVuelta.has(sha)) return true;
      if (validas.has(sha)) return validas.get(sha);
      const ok = guardados.some((x) => {
        // lo barato primero: una base que no es M ni de la rama no puede encadenar
        if (x.base !== M && !(vuelta < ENCADENADAS_MAX && enLaRama.has(x.base))) return false;
        const ahi = blobsDe(sha);
        const coincide = Object.entries(x.archivos).every(([r, c]) => {
          const b = ahi.get(r) || null;
          // en una rama apilada vale sólo el disco: es lo que vieron los revisores y el pase
          if (b === c.disco || (!x.marca && !soloRevisados && b === c.indice)) return true;
          // lo que no cuenta para la huella no decide la punta: el papeleo que el pase deja en la carpeta y nunca se
          // commitea (T-1421). Con riesgo alto se exigía en el commit, y el arreglo que venía después medía la rama entera
          if (!cuentan.has(r)) cuentan.set(r, cuentaParaLaHuella(repo, r));
          return !cuentan.get(r);
        });
        if (!coincide) return false;
        const cambiados = git(repo, ['-c', 'core.quotepath=false', 'diff', '-z', '--name-only', '--no-renames', x.base, sha, '--']).split('\0').filter(Boolean);
        if (cambiados.some((r) => !Object.prototype.hasOwnProperty.call(x.archivos, r))) return false;
        return x.base === M || valida(x.base, vuelta + 1);
      });
      validas.set(sha, ok);
      return ok;
    };
    const P = commits.find((sha) => valida(sha, 0)) || null;
    return { sha: P, ...(aviso ? { aviso } : {}) };
  } catch (e) {
    return { sha: null, aviso: noPudeLeer(repo, e) };
  }
}

/**
 * El árbol de juntar P con M, contra el que se mide lo propio de la rama. Si juntan limpio, el que arma git. Si chocan, el
 * mismo con cada archivo que chocó, y cada uno que cambió de los dos lados, como está en M: esos se miden contra main, y se
 * revisa cómo quedaron; los demás ya pasaron por su constancia y no se cuentan otra vez. Un error de git, o un choque que
 * no se puede ubicar, sube: se mide la rama entera.
 */
function arbolJuntado(repo, M, P) {
  const opciones = { timeout: 20000, env: entornoDeGit(), maxBuffer: SALIDA_MAX };
  const r = R.runGit(repo, ['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', M, P], opciones);
  const [arbol, ...chocaron] = r.raw.split('\0').filter(Boolean);
  // 0 es que juntan limpio y 1 que chocaron, con el árbol primero en la salida; cualquier otra cosa es que git no pudo
  if (!(r.ok || r.status === 1) || !ES_SHA.test(arbol)) throw new Error(`git merge-tree: ${r.err || 'sin respuesta'}`);
  if (r.ok) return arbol;
  const comun = git(repo, ['merge-base', M, P]);
  const cambiadas = (punta) => R.gitOrThrow(repo, ['diff', '-z', '--name-only', '--no-renames', comun, punta, '--'], opciones).split('\0').filter(Boolean);
  const deMain = new Set(cambiadas(M));
  const rutas = [...new Set([...chocaron, ...cambiadas(P).filter((f) => deMain.has(f))])];
  const enElArbol = (sha) => gitPorTandas(repo, ['--literal-pathspecs', 'ls-tree', '-r', '-z', sha], rutas, '\0').split('\0').filter(Boolean);
  const enMain = enElArbol(M);
  // una carpeta de un lado contra un archivo del otro: git nombra el choque con una ruta que inventa, y no se sabe qué reponer
  const conocidas = new Set([...enMain, ...enElArbol(P), ...enElArbol(comun)].map((l) => l.slice(l.indexOf('\t') + 1)));
  if (chocaron.some((f) => !conocidas.has(f))) throw new Error('al juntar main choca una carpeta contra un archivo, o un archivo movido');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adhoc-base-'));
  try {
    const env = { ...opciones.env, GIT_INDEX_FILE: path.join(dir, 'index') };
    const conIndice = (args, input) => R.gitOrThrow(repo, args, { ...opciones, env, input });
    conIndice(['read-tree', arbol]);
    // un modo 0 saca la ruta: primero salen todas y después entran las que main tiene
    const sacar = rutas.map((f) => `0 ${'0'.repeat(M.length)}\t${f}`);
    conIndice(['update-index', '-z', '--index-info'], [...sacar, ...enMain].map((l) => `${l}\0`).join(''));
    return conIndice(['write-tree']).trim();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/**
 * La punta con constancia de antes de traer main, juntada con main (fila 262; decisión del dueño del 25/11 23:10, que
 * cambia el AC 15 de la 8.276). Con main traído después de la punta P, P ya no desciende del M de hoy y se medía el pedido
 * entero contra main. Acá se busca P en lo que la rama tenía antes de cada merge de main (por la primera línea de padres,
 * los últimos ENCADENADAS_MAX), y la base es el árbol de juntar P con M (`arbolJuntado`), en un commit suelto con M y P de
 * padres: lo de main y lo de P quedan fuera, y cuenta sólo lo que cambió la sesión. Si juntarlos choca, cuentan también los
 * archivos que chocaron y los que cambiaron de los dos lados. `{ sha }` (null: no hay) y `aviso` si una constancia no se
 * pudo leer.
 */
function puntaJuntadaConMain(repo, M, { adhoc = null, dir = estadoDelArnes() } = {}) {
  try {
    const linea = git(repo, ['rev-list', '--first-parent', '--merges', `--max-count=${COMMITS_MAX}`, `${M}..HEAD`]).split('\n').filter(Boolean);
    let probados = 0;
    for (const X of linea) {
      if (probados >= ENCADENADAS_MAX) break;
      const padres = git(repo, ['rev-list', '--parents', '-n', '1', X]).split(' ').slice(1);
      if (padres.length !== 2) continue;
      // sólo un merge que trajo lo que ya está en main
      try { git(repo, ['merge-base', '--is-ancestor', padres[1], M]); } catch (e) { if (e.status === 1) continue; throw e; }
      probados += 1;
      const antes = padres[0];
      const M0 = git(repo, ['merge-base', antes, M]);
      const p = puntaConConstancia(repo, M0, { adhoc, dir, hasta: antes });
      if (p.aviso) return { sha: null, aviso: p.aviso };
      if (!p.sha) continue;
      const arbol = arbolJuntado(repo, M, p.sha);
      const sha = git(repo, ['-c', 'user.name=camino corto', '-c', 'user.email=camino-corto@ejemplo.invalid', 'commit-tree', arbol, '-p', M, '-p', p.sha, '-m', 'la punta con constancia juntada con main'], 20000);
      return { sha };
    }
    return { sha: null };
  } catch (e) {
    return { sha: null, aviso: noPudeLeer(repo, e) };
  }
}

/**
 * ¿Las dos carpetas son copias del mismo depósito de git (un worktree y su checkout, o dos worktrees)? Una carpeta que ya
 * no existe o que git no contesta: no.
 */
function mismoDepositoDeGit(a, b) {
  const comun = (d) => deLaDecision(null, `comun\0${d}`, () => {
    try { return rutaReal(path.resolve(d, git(d, ['rev-parse', '--git-common-dir']))); } catch (_) { return null; }
  });
  const x = comun(a);
  return !!x && x === comun(b);
}

/**
 * La punta de la rama base de una rama apilada (T-1357, diseño aprobado por el dueño el 16/12): el commit T más nuevo de la
 * rama (entre M y HEAD) al que apunta otra rama de `origin` (ni main, ni dev, ni la propia). Sirve de base sólo si T es la
 * punta EXACTA de un pedido abierto de esa rama (la plataforma lo dice) y T es una punta con constancia de esa rama con
 * guardados que tenían revisores y pase vigentes en ESTA máquina. Si no, `{ sha: null }`: se mide desde M, como antes.
 * Nunca afloja: sin las dos constancias de la base, la base sin revisar cuenta entera. `{ sha, pedido, rama }`.
 */
function puntaApilada(repo, M, { adhoc = null, dir = estadoDelArnes(), pedidoAbierto = consultarPedido } = {}) {
  try {
    const commits = git(repo, ['rev-list', '--ancestry-path', `--max-count=${COMMITS_MAX}`, `${M}..HEAD`]).split('\n').filter(Boolean);
    if (!commits.length) return { sha: null };
    const propias = new Set();
    try { propias.add(git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']).trim()); } catch (_e) { /* HEAD suelto */ }
    try { propias.add(git(repo, ['rev-parse', '--abbrev-ref', '@{upstream}']).trim().replace(/^origin\//, '')); } catch (_e) { /* sin rama seguida */ }
    // las ramas de `origin` leídas una vez, por el commit al que apuntan. La principal, antes del bucle: adentro, son dos
    // procesos de git por rama, y un repo con 1.600 ramas no termina a tiempo
    const principal = ramaPrincipal(repo).rama;
    const porCommit = new Map();
    for (const l of git(repo, ['for-each-ref', '--format=%(objectname) %(refname:lstrip=3)', 'refs/remotes/origin']).split('\n')) {
      const [sha, r] = l.trim().split(' ');
      if (!sha || !r || r === 'HEAD' || r === RAMA || r === RAMA_DE_TRABAJO || r === principal || propias.has(r)) continue;
      if (!porCommit.has(sha)) porCommit.set(sha, []);
      porCommit.get(sha).push(r);
    }
    if (!porCommit.size) return { sha: null };
    for (const T of commits) {
      const ramas = porCommit.get(T) || [];
      if (!ramas.length) continue;
      // la base es la punta más nueva de otra rama: con ésa se decide, sin buscar otra más vieja
      const r = deLaDecision(null, `pedido\0${repo}\0${T}`, () => pedidoAbierto({ sha: T, ramas, cwd: repo }));
      if (!r || !r.pedido) return { sha: null };
      const rama = r.rama && ramas.includes(r.rama) ? r.rama : ramas[0];
      const p = puntaConConstancia(repo, M, { adhoc, dir, hasta: T, rama, soloRevisados: true });
      if (p.aviso) return { sha: null, aviso: p.aviso };
      return p.sha === T ? { sha: T, pedido: r.pedido, rama } : { sha: null };
    }
    return { sha: null };
  } catch (e) {
    return { sha: null, aviso: noPudeLeer(repo, e) };
  }
}

/**
 * ¿Hay un merge en curso de lo que ya está en una rama de integración? Sólo eso es «traído». Una rama cualquiera, o varias a
 * la vez, es trabajo propio: si no, armarlo aparte y mergearlo sin commitear lo sacaría de la cuenta.
 */
function traeDeIntegracion(repo) {
  let puntas;
  try { puntas = fs.readFileSync(path.resolve(repo, deLaDecision(null, `merge\0${repo}`, () => git(repo, ['rev-parse', '--git-path', 'MERGE_HEAD']))), 'utf8').split('\n').filter(Boolean); } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
  if (puntas.length !== 1) return false;
  return ramasDeIntegracion(repo).some((rama) => {
    try { git(repo, ['merge-base', '--is-ancestor', puntas[0], `origin/${rama}`]); return true; } catch (e) {
      if (e.status === 1 || /not a valid object name/i.test(String(e.stderr || e.message))) return false;
      throw e;
    }
  });
}

// cuántos merges de la rama se miran buscando una rama con pedido abierto traída (los más nuevos)
const INTEGRACIONES_MAX = 10;

/** Si `sha` ya está en `main` o en `dev` del remoto: eso ya es integración por la regla de siempre. */
function enRamaDeIntegracion(repo, sha) {
  return ramasDeIntegracion(repo).some((rama) => {
    try { git(repo, ['merge-base', '--is-ancestor', sha, `origin/${rama}`]); return true; } catch (e) {
      if (e.status === 1 || /not a valid object name/i.test(String(e.stderr || e.message))) return false;
      throw e;
    }
  });
}

/** La plataforma del repo, por defecto: ¿`sha` es la punta exacta de un pedido abierto de alguna de esas ramas? */
const consultarPedido = (q) => require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'pr-open-tip.js')).puntaDePedidoAbierto(q);

/**
 * Las ramas con pedido abierto en el mismo repo que la rama del carril trajo (T-1285, decisión del dueño del 15/12): el
 * merge en curso y los merges de la rama desde la base, cuya rama traída no está en `main` ni en `dev` y es la punta
 * EXACTA de un pedido abierto (la plataforma lo dice; `pedidoAbierto` lo reemplaza en las pruebas). `[{ sha, pedido, rama }]`.
 * Lo que la plataforma no contesta no es un pedido abierto: los archivos cuentan como propios, como antes.
 */
function integracionesConPedido(repo, baseSha, { pedidoAbierto = consultarPedido } = {}) {
  const candidatos = [];
  let merge = null;
  try { merge = fs.readFileSync(path.resolve(repo, git(repo, ['rev-parse', '--git-path', 'MERGE_HEAD'])), 'utf8').split('\n').filter(Boolean); } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  if (merge && merge.length === 1) candidatos.push(merge[0].trim());
  if (baseSha) {
    const lineas = git(repo, ['rev-list', '--merges', '--parents', `--max-count=${INTEGRACIONES_MAX}`, `${baseSha}..HEAD`]).split('\n').filter(Boolean);
    for (const l of lineas) { const padres = l.split(' ').slice(1); if (padres.length === 2) candidatos.push(padres[1]); }
  }
  // la rama del carril y la que sigue no son «otro pedido»: traer la propia del remoto no saca nada de la cuenta
  const propias = new Set();
  try { propias.add(git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']).trim()); } catch (_e) { /* HEAD suelto */ }
  try { propias.add(git(repo, ['rev-parse', '--abbrev-ref', '@{upstream}']).trim().replace(/^origin\//, '')); } catch (_e) { /* sin rama seguida */ }
  const out = [];
  for (const sha of [...new Set(candidatos)].filter((x) => ES_SHA.test(x))) {
    if (enRamaDeIntegracion(repo, sha)) continue;
    const principal = ramaPrincipal(repo).rama;
    const ramas = git(repo, ['for-each-ref', '--points-at', sha, '--format=%(refname:lstrip=3)', 'refs/remotes/origin']).split('\n')
      .map((r) => r.trim()).filter((r) => r && r !== 'HEAD' && r !== RAMA && r !== RAMA_DE_TRABAJO && r !== principal && !propias.has(r));
    if (!ramas.length) continue;
    const r = deLaDecision(null, `pedido\0${repo}\0${sha}`, () => pedidoAbierto({ sha, ramas, cwd: repo }));
    if (r && r.pedido) out.push({ sha, pedido: r.pedido, rama: r.rama });
  }
  return out;
}

/**
 * Saca de `cambios` lo que trajo una rama con pedido abierto: lo que esa rama cambió desde donde se separó de la base y
 * en la carpeta quedó igual que en su punta. Lo que la sesión cambió encima de lo traído sigue siendo propio.
 */
function sinLoIntegrado(repo, baseSha, cambios, integraciones) {
  for (const { sha } of integraciones) {
    const desde = git(repo, ['merge-base', baseSha || 'HEAD', sha]);
    const traidos = new Set(cambiosDeGit(repo, [desde, sha]).flatMap((c) => [c.ruta, c.vieja]).filter(Boolean));
    // distinto de la punta en la carpeta, en lo preparado o (con el merge ya commiteado) en lo commiteado: cualquiera de
    // los tres es propio. Con el merge en curso, HEAD todavía no tiene la rama: lo commiteado no se compara
    let commiteado = true;
    try { git(repo, ['merge-base', '--is-ancestor', sha, 'HEAD']); } catch (e) { if (e.status !== 1) throw e; commiteado = false; }
    const comparaciones = [[sha, '--'], ['--cached', sha, '--'], ...(commiteado ? [[sha, 'HEAD', '--']] : [])];
    const distintos = new Set(comparaciones.flatMap((args) => cambiosDeGit(repo, args)).flatMap((c) => [c.ruta, c.vieja]).filter(Boolean));
    for (const [ruta, c] of [...cambios]) {
      const deLaRama = traidos.has(ruta) && !distintos.has(ruta) && !(c.vieja && (distintos.has(c.vieja) || !traidos.has(c.vieja)));
      if (deLaRama) cambios.delete(ruta);
    }
  }
}

/**
 * La medida de lo propio del carril: lo que git sabe, sin decidir qué le importa a cada uno.
 * `{ porRepo: { <repo>: { base: { sha, de }, cambios: [{ ruta, vieja }], sinSeguir: [rel], anotados: [rel] } }, avisos,
 * fallas, sinMedir: [repo] }`:
 *  - `cambios`: el diff contra la base y lo preparado; `vieja` sólo en un movimiento. En un repo sin commits, también lo
 *    que está en `git add -N`. Con un merge en curso de una rama de integración, lo que queda igual a esa rama es lo que el
 *    merge trae, y no está. Lo mismo con una rama con pedido abierto en el mismo repo, traída en curso o ya commiteada
 *    (`integracionesConPedido`): lo suyo que quedó igual a su punta no está, y la medida lo dice en `integradas`.
 *  - `sinSeguir`: lo que git no sigue en el repo, sea de quien sea.
 *  - `anotados`: lo anotado que git no puede comparar: ignorado, con bandera del índice, o en un repo sin base. Lo anotado
 *    que git sigue y es igual a la base no está (una edición restaurada, o que ya entró de `main`).
 * `repos`: los repos a medir además de los del carril. `fallas`: lo que no se pudo medir; con una, nadie da verde.
 */
function medirLoPropio(adhoc, opciones = {}) {
  // un error fuera de lo que mide cada repo tampoco da verde: la medida entera queda como falla. El carril va en forma
  // nativa, como en `huellaDelCarril`: en Windows un repo escrito `/c/a` no se encontraba, se daba por «ya no es un repo»
  // sin falla, y la medida salía vacía
  try { return medirCadaRepo(nativeRecord(adhoc), opciones); } catch (e) {
    const f = `camino corto: no pude medir lo propio del carril (${primeraLinea(e)})`;
    return { porRepo: {}, avisos: [f], fallas: [f], sinMedir: [] };
  }
}
function medirCadaRepo(adhoc, { repos: extra = [], pedidoAbierto, estado } = {}) {
  const porRepo = {};
  const avisos = [];
  const fallas = [];
  const sinMedir = [];
  const anotadas = anotadasDe(adhoc);
  // con la lista: los repos que se miden son los mismos que cuenta `reposDelCarril`
  const { repos, huerfanas } = reposYHuerfanas({ bases: adhoc && adhoc.bases, rutas: anotadas, allowedFiles: adhoc && adhoc.allowedFiles, mockup: adhoc && adhoc.mockup }, avisos);
  // una ruta anotada cuyo repo no se ubica (git que no contesta) es una medición incompleta, no «nada que medir»
  for (const f of huerfanas) fallas.push(`camino corto: no pude ubicar el repo de ${f}: queda sin medir`);
  const casa = rutaReal(os.homedir());
  for (const repo of [...new Set([...repos, ...extra.filter(Boolean)])]) {
    try {
      if (!sigueElRepo(repo)) { avisos.push(`camino corto: ${repo} ya no es un repo: no hay nada que medir ahí`); continue; }
      // la carpeta de la persona como repo de dotfiles no es del arreglo: el portón de edición tampoco la cuenta, y se dice
      if (repo === casa) { avisos.push(`camino corto: ${repo} es tu carpeta personal: no se cuenta en el arreglo`); continue; }
      let nacido = true;
      try { deLaDecision(null, `nacido\0${repo}`, () => git(repo, ['rev-parse', '--verify', '-q', 'HEAD'])); } catch (e) { if (e.status === 1) nacido = false; else throw e; }
      const base = laBase(repo, adhoc, nacido, { pedidoAbierto, estado });
      if (base.falla) { fallas.push(base.falla); sinMedir.push(repo); continue; }
      if (base.aviso) avisos.push(base.aviso);
      const cambios = new Map();
      // un archivo movido en la rama y editado después llega dos veces: preparado, sin su ruta vieja; contra la base, con
      // ella. La ruta vieja no se pierde
      const sumar = (c) => {
        const ya = cambios.get(c.ruta);
        if (!ya) cambios.set(c.ruta, c);
        else if (!ya.vieja && c.vieja) cambios.set(c.ruta, { ...ya, vieja: c.vieja });
      };
      cambiosDeGit(repo, ['--cached']).forEach(sumar);
      if (base.sha) cambiosDeGit(repo, [base.sha, '--']).forEach(sumar);
      // sin commits no hay contra qué comparar: lo que está en `git add -N` sólo lo muestra el diff del árbol
      else if (!nacido) cambiosDeGit(repo, ['--']).forEach(sumar);
      if (nacido && traeDeIntegracion(repo)) {
        const distintos = new Set(cambiosDeGit(repo, ['MERGE_HEAD', '--']).flatMap((c) => [c.ruta, c.vieja]).filter(Boolean));
        for (const [ruta, c] of [...cambios]) if (!distintos.has(ruta) && !(c.vieja && distintos.has(c.vieja))) cambios.delete(ruta);
      }
      // una rama con pedido abierto traída a la rama del carril es integración, no trabajo propio (T-1285)
      const integradas = nacido ? integracionesConPedido(repo, base.sha, pedidoAbierto ? { pedidoAbierto } : {}) : [];
      if (integradas.length) sinLoIntegrado(repo, base.sha, cambios, integradas);
      const sinSeguir = rutasDeGit(repo, ['ls-files', '--others', '--exclude-standard']);
      const yaVistas = new Set([...cambios.keys(), ...[...cambios.values()].map((c) => c.vieja).filter(Boolean), ...sinSeguir]);
      const propias = anotadas.map((f) => relDe(repo, f)).filter((rel) => rel && !yaVistas.has(rel));
      const anotados = [];
      if (propias.length) {
        const etiquetas = new Map(git(repo, ['--literal-pathspecs', 'ls-files', '-v', '-z', '--', ...propias])
          .split('\0').filter(Boolean).map((l) => [l.slice(2), l]));
        for (const rel of propias) {
          // una carpeta anotada no es un archivo del carril: no hay nada que comparar
          let enDisco = false;
          try { enDisco = fs.statSync(path.join(repo, rel)).isFile(); } catch (e) {
            // que no esté es «nada que medir»; no poder mirarlo (permisos, un enlace en bucle) es una medición incompleta
            if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e;
          }
          if (etiquetas.has(rel)) { if (CON_BANDERA.test(etiquetas.get(rel)) || (base.de === 'sin-base' && enDisco)) anotados.push(rel); } else if (enDisco) anotados.push(rel);
        }
      }
      porRepo[repo] = { base: { sha: base.sha, de: base.de, ...(base.apilada ? { apilada: base.apilada } : {}) }, cambios: [...cambios.values()], sinSeguir, anotados,
        ...(integradas.length ? { integradas } : {}) };
    } catch (e) {
      fallas.push(`camino corto: git no contestó en ${repo} (${primeraLinea(e)})`);
      sinMedir.push(repo);
    }
  }
  return { porRepo, avisos: [...avisos, ...fallas], fallas, sinMedir };
}

const sumaAlTope = (rel) => require('./atdd-order.js').isImplPath(rel) && require('./story-gate.js').isCodeFile(rel);

/**
 * Lo que cada uno lee de la medida, `{ <repo>: [rel…] }`:
 *  - `como: 'todo'` (el riesgo, la huella, la marca, los revisores y la pantalla): las dos rutas de cada cambio, lo
 *    anotado y todo lo sin seguir: un `git add -A` lo puede subir.
 *  - `como: 'propio'` (el tope, los datos y «descartar»): cada cambio una vez, con su ruta nueva si ésa suma (`suma`) o si
 *    la vieja tampoco; lo anotado; y de lo sin seguir, sólo lo anotado, o todo con `sinSeguir`.
 *  - `como: 'riesgo'` (el riesgo, la marca y el guardado anotado): como `todo`, pero con lista, de lo sin seguir sólo lo
 *    de la lista, lo que la sesión tocó (sin la marca que no editó) o todo con `sinSeguir` (el comando lo puede subir). Un
 *    archivo sin versionar que no es del cambio (el catálogo local de producción) no hace de riesgo alto lo que no lo es.
 *    Si después se sube, es un cambio de la rama, y lo mide el guardado siguiente.
 * `repos`: sólo esos (null: todos los medidos).
 */
function rutasDe(medida, adhoc, { como = 'todo', repos = null, sinSeguir = false, suma = () => true } = {}) {
  const anotadas = new Set(anotadasDe(adhoc, { sinMarca: como !== 'todo' }));
  const lista = como === 'riesgo' && adhoc && Array.isArray(adhoc.allowedFiles) ? new Set(adhoc.allowedFiles.filter((f) => typeof f === 'string' && path.isAbsolute(f)).map(rutaResuelta)) : null;
  const cuentaSinSeguir = (abs) => como === 'todo' || sinSeguir || anotadas.has(abs) || (como === 'riesgo' && (!lista || lista.has(abs)));
  const out = {};
  for (const repo of Object.keys(medida.porRepo)) {
    if (repos && !repos.includes(repo)) continue;
    const e = medida.porRepo[repo];
    const set = new Set();
    const noSeguidos = new Set(e.sinSeguir || []);
    for (const c of e.cambios) {
      if (como === 'todo' || como === 'riesgo') { set.add(c.ruta); if (c.vieja) set.add(c.vieja); } else set.add(!c.vieja || suma(c.ruta, repo) || !suma(c.vieja, repo) ? c.ruta : c.vieja);
    }
    for (const r of e.anotados) {
      if (como === 'riesgo' ? (!noSeguidos.has(r) || cuentaSinSeguir(path.join(repo, r))) : (como === 'todo' || anotadas.has(path.join(repo, r)))) set.add(r);
    }
    for (const r of e.sinSeguir) if (cuentaSinSeguir(path.join(repo, r))) set.add(r);
    out[repo] = [...set].sort();
  }
  return out;
}

/**
 * Los repos que mide un guardado, elegidos en un solo lugar: `{ delCarril, delComando }`.
 *  - `delComando`: la raíz de cada carpeta posible de cada guardado.
 *  - `delCarril`: los repos anotados; sin ninguno, los del comando, y además la carpeta de la sesión si el lector no
 *    asegura la carpeta (`segura`), si hay dudas o un comando que no se lee, o si hay un pedido abierto desde fuera de un
 *    repo. El tope y la pantalla leen `delCarril`; el riesgo, los dos.
 */
function reposQueSeMiden({ adhoc, cs = [], dudas = [], cwd, segura = true, raiz = raizDe, ubicarRuta = ubicar }) {
  const delComando = [];
  // la carpeta de un guardado que git no pudo ubicar no es «fuera de un repo»: quien mide no da verde
  const fallas = [];
  let pedidoSinRepo = false;
  let carpetaSinRaiz = false;
  for (const c of cs) {
    let r = null;
    try { r = raiz(c.dir); } catch (_) { r = null; }
    if (r) { if (!delComando.includes(r)) delComando.push(r); continue; }
    const u = ubicarRuta(c.dir);
    if (u.falla) { fallas.push(`camino corto: no pude ubicar el repo de ${c.dir} (${u.falla})`); continue; }
    if (c.tipo === 'pr') pedidoSinRepo = true;
    // una carpeta adentro de `.git` no tiene raíz: el lector no sabe dónde corre
    if (/(^|[\\/])\.git([\\/]|$)/.test(String(c.dir || ''))) carpetaSinRaiz = true;
  }
  const anotados = reposDelCarril(adhoc).filter((r) => fs.existsSync(r));
  if (anotados.length) return { delCarril: anotados, delComando, anotados, fallas };
  const delCarril = [...delComando];
  if (!segura || carpetaSinRaiz || dudas.length || cs.some((c) => c.opaco) || pedidoSinRepo) {
    let r = null;
    try { r = raiz(cwd); } catch (_) { r = null; }
    if (r && !delCarril.includes(r)) delCarril.push(r);
    // como la de un guardado: git que no contestó sobre la carpeta de la sesión no es «fuera de un repo»
    if (!r) {
      const u = ubicarRuta(cwd);
      if (u.falla) fallas.push(`camino corto: no pude ubicar el repo de ${cwd} (${u.falla})`);
    }
  }
  return { delCarril, delComando, anotados, fallas };
}

/**
 * ¿La marca nombra un archivo que ya no es del carril? Sólo con la medición completa y `main` recién traído en su repo.
 * Tampoco si un commit de otra rama local lo tocó después de la marca: pasarse de rama no la levanta. Ni si su carpeta ya
 * no está y el repo no conoce la ruta (un worktree borrado: su rama puede seguir viva y desde afuera no se ve). La duda
 * deja la marca; si la duda es un git que no contestó, `avisar` lo dice.
 */
function marcaSinSustento(marca, medida, alDia, bases, adhoc, avisar = () => {}, { sinSeguir = true } = {}) {
  if (medida.fallas.length || !marca || !marca.archivo) return false;
  for (const r of Object.keys(bases || {})) {
    if (!relDe(r, path.resolve(marca.archivo)) && r !== marca.archivo) continue;
    try { if (!sigueElRepo(r)) return false; } catch (_) { return false; }
  }
  // un enlace: medir su destino no dice si el enlace cambió
  try { if (fs.lstatSync(marca.archivo).isSymbolicLink()) return false; } catch (e) {
    // ya no está: se mide por su ruta. No poder mirarlo deja la marca
    if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') return false;
  }
  const abs = rutaResuelta(marca.archivo);
  const repo = raizDe(abs);
  if (!repo || !alDia.includes(repo) || !medida.porRepo[repo]) return false;
  const rel = relDe(repo, abs);
  if (!rel || (rutasDe(medida, adhoc, { como: 'riesgo', repos: [repo], sinSeguir })[repo] || []).includes(rel)) return false;
  const avisos = [];
  if (!fs.existsSync(path.dirname(abs)) && !repoConoce(repo, rel, avisos)) return false;
  if (avisos.length) return false;
  const t = Date.parse(marca.ts);
  const desde = Number.isNaN(t) ? [] : [`--since=${new Date(t).toISOString().slice(0, 19)}Z`];
  try {
    if (CON_BANDERA.test(git(repo, ['--literal-pathspecs', 'ls-files', '-v', '--', rel]))) return false;
    const sha = medida.porRepo[repo].base.sha;
    return !git(repo, ['--literal-pathspecs', 'log', '-1', '--format=%H', '--branches', ...desde, ...(sha ? ['--not', sha] : []), '--', rel]);
  } catch (e) {
    avisar(`camino rápido: la marca de ${rel} queda: no pude mirar las otras ramas (${String(e.message || e).split('\n')[0]})`);
    return false;
  }
}

/**
 * Lo que suma para el tope: los archivos de implementación que el carril cambió, con su ruta entera. `{ archivos, avisos,
 * fallas }`. La maqueta y la captura anotadas no suman, aunque vivan en el repo. Un archivo suma una vez: un worktree dentro
 * de otro repo del carril lo muestra en los dos, y Mac guarda un nombre con acento en una forma de Unicode y git lo lista en otra.
 * `repos`: los del guardado, además de los del carril; `medida`: la de esta vuelta (sin ella, mide).
 */
// Las carpetas temporales del sistema, por su ruta real (en macOS /tmp es /private/tmp, y la de cada usuario vive en
// /private/var/folders). Ahí corren los laboratorios y las pruebas.
function temporalesDelSistema() {
  const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return null; } };
  return [...new Set([real(require('os').tmpdir()), real('/tmp'), real('/private/tmp'), real('/private/var/folders')].filter(Boolean))];
}
const dentroDe = (dir, p) => R.isInside(p, dir);

/**
 * El juez de los laboratorios del camino corto: `(raiz) → bool`, si un repo es un laboratorio que no suma al tope. Lo es
 * un `git init` de prueba en una carpeta temporal del sistema: sin ningún remoto y con su propia carpeta `.git` (un clon,
 * con el remoto que sea, y un worktree, que tiene un archivo `.git`, suman), cuando la carpeta del camino corto (`cwd`)
 * vive fuera de los temporales. Los repos anotados del carril no cuentan para decidirlo: el freno de edición anota ahí el
 * repo de cada archivo tocado, laboratorios incluidos. Si el camino corto vive en un temporal, o no se sabe dónde vive,
 * nada es laboratorio. Un git que no contesta: suma. `temporales`: otra lista, para las pruebas.
 */
function juezDeLaboratorios(adhoc, { temporales = null } = {}) {
  const tmps = temporales || temporalesDelSistema();
  const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return null; } };
  const carril = adhoc && adhoc.cwd ? real(adhoc.cwd) : null;
  if (!carril || tmps.some((t) => dentroDe(t, carril))) return () => false;
  const juzgados = new Map();
  return (raiz) => {
    const r = real(raiz);
    if (!r || R.samePath(r, carril) || !tmps.some((t) => dentroDe(t, r))) return false;
    if (!juzgados.has(r)) {
      let lab = false;
      try { lab = fs.statSync(path.join(r, '.git')).isDirectory() && git(r, ['remote']).trim() === ''; } catch (_) { lab = false; }
      juzgados.set(r, lab);
    }
    return juzgados.get(r);
  };
}

function cuentaDelCarril(adhoc, { repos = [], sinSeguir = false, medida, temporales = null } = {}) {
  const { isImplPath } = require('./atdd-order.js');
  const { isCodeFile } = require('./story-gate.js');
  const m = medida || module.exports.medirLoPropio(adhoc, { repos });
  const leer = [...new Set([...reposDelCarril(adhoc), ...repos])];
  const porRepo = rutasDe(m, adhoc, { como: 'propio', repos: leer, sinSeguir, suma: sumaAlTope });
  const anotadas = new Set([adhoc && adhoc.mockup, adhoc && adhoc.capture].filter((x) => x && typeof x.file === 'string').map((x) => rutaReal(x.file)));
  const archivos = new Map();
  const esLaboratorio = juezDeLaboratorios(adhoc, { temporales });
  for (const repo of Object.keys(porRepo)) {
    if (esLaboratorio(repo)) continue;
    for (const rel of porRepo[repo]) {
      const abs = path.join(repo, rel);
      if (isImplPath(rel) && isCodeFile(rel) && !anotadas.has(rutaReal(abs))) {
        // Mac y Windows tampoco distinguen mayúsculas: es el mismo archivo con otra grafía
        const clave = R.pathKey(abs);
        if (!archivos.has(clave)) archivos.set(clave, abs);
      }
    }
  }
  return { archivos: [...archivos.values()].sort(), avisos: m.avisos, fallas: m.fallas };
}

/**
 * La huella del carril: el sha256 del contenido de sus archivos de código y de sus archivos de riesgo alto (una
 * migración, `.tycon/production.json`, un pipeline), en cada repo del carril. Con git caído empieza con `incompleta:` y
 * no vale como constancia: se midió con menos archivos. `medida`: la de esta vuelta (sin ella, mide). `repo`: sólo la
 * de ese repo del carril (las pruebas de un repo, `adhoc test --repo`).
 */
function huellaDelCarril(adhoc, medida, { repo = null } = {}) {
  // el carril con sus rutas en forma nativa, como lo lee el freno: en Windows la misma ruta escrita `/c/a`, `C:/a` o
  // `C:\a` da la misma huella, y git y el disco reciben una ruta que entienden
  adhoc = nativeRecord(adhoc);
  const { isCodeFile } = require('./story-gate.js');
  const riskPaths = require('./risk-paths.js');
  const m = medida || module.exports.medirLoPropio(adhoc);
  const delCarril = reposDelCarril(adhoc).filter((r) => !repo || mismoRepo(r, repo));
  const porRepo = rutasDe(m, adhoc, { como: 'todo', repos: delCarril });
  const h = crypto.createHash('sha256');
  for (const repo of Object.keys(porRepo).sort()) {
    for (const rel of porRepo[repo]) {
      let cuenta = isCodeFile(rel);
      if (!cuenta) { try { cuenta = riskPaths.riesgoDeArchivos([rel], { repo }).value; } catch (_) { cuenta = true; } }
      if (!cuenta) continue;
      let contenido;
      try { contenido = crypto.createHash('sha256').update(fs.readFileSync(path.join(repo, rel))).digest('hex'); } catch (_) { contenido = 'ausente'; }
      h.update(`${repo}\t${rel}\t${contenido}\n`);
    }
  }
  return `${m.fallas.length ? 'incompleta:' : ''}${h.digest('hex')}`;
}

/** ¿La ruta cuenta para la huella? Un archivo de código, o uno de riesgo alto; ante un error, cuenta. */
function cuentaParaLaHuella(repo, rel) {
  if (require('./story-gate.js').isCodeFile(rel)) return true;
  try { return !!require('./risk-paths.js').riesgoDeArchivos([rel], { repo }).value; } catch (_) { return true; }
}

/**
 * ¿Es una prueba que no se publica ni toca nada sensible? Una prueba que se agrega o cambia después de los revisores
 * no los vence, ni al pase (T-871). La regla es la de la corrida de historias (reviewed-diff.js `sinCodigoParaLaVuelta`):
 * una prueba no corre en producción, y lo que cambia es lo que la red atrapa. La corrida de pruebas del carril
 * (`adhoc test`) sí se vence con cualquier cambio de una prueba, así que la prueba nueva corre en verde antes de guardar.
 * Tiene que tener nombre de prueba (`.test.`, `.spec.`, `__tests__/`, un proyecto `*.Tests/`, `_test.go`, `test_*.py`),
 * esté donde esté: una carpeta `test/` sola no alcanza, y un ayudante de las pruebas cuenta. Una ruta que la app sirve
 * tal cual, una ruta sensible o de riesgo alto no son «una prueba», y cuentan.
 */
// Los nombres de prueba de Go y de Python, además de los de reviewed-diff.js (`.test.`, `.spec.`, `__tests__/`, `*.Tests/`)
const NOMBRE_DE_PRUEBA_DE_OTROS = /(_test\.go$)|((^|\/)test_[^/]+\.py$)|(_test\.py$)/i;
function pruebaQueNoVence(repo, rel) {
  const { QUE_SE_SIRVE, NOMBRE_DE_PRUEBA } = require('./reviewed-diff.js');
  if (!require('./atdd-order.js').isTestPath(rel) || QUE_SE_SIRVE.test(rel)) return false;
  // con nombre de prueba siempre, no sólo donde la app compila: un proyecto sin `src/` tiene sus controladores en la
  // raíz, y `Controllers/Test/Admin.cs` o `server/routes/test/x.js` son código de producción
  if (!NOMBRE_DE_PRUEBA.test(rel) && !NOMBRE_DE_PRUEBA_DE_OTROS.test(rel)) return false;
  try {
    if (require('./save-ok.js').esSensible(rel)) return false;
    return !require('./risk-paths.js').riesgoDeArchivos([rel], { repo }).value;
  } catch (_) { return false; }
}

/**
 * El sello de lo que hay en cada repo del carril, para una constancia (T-872): `{ <repo>: { tree, main } }`, con el árbol
 * de lo que hay (frozen-tree.js `seal`, lo mismo que sella la corrida de historias) y el punto en común con main de ese
 * momento. null si un repo no se pudo sellar: la constancia vale entonces sólo por su huella, como antes.
 */
function selloDelCarril(adhoc) {
  const ft = require('./frozen-tree.js');
  const sello = {};
  try {
    for (const repo of reposDelCarril(adhoc)) {
      if (!sigueElRepo(repo)) continue;
      const s = ft.seal(repo);
      if (s.error) return null;
      const pm = ft.puntoComunConMain(repo);
      sello[repo] = { tree: s.tree, main: pm.sha || null };
    }
  } catch (_) { return null; }
  return Object.keys(sello).length ? sello : null;
}

/** La constancia de lo revisado: `{ huella, sello? }` (ver `selloDelCarril`). */
function constanciaDelCarril(adhoc, medida) {
  const huella = module.exports.huellaDelCarril(adhoc, medida);
  const sello = huellaCompleta(huella) ? module.exports.selloDelCarril(adhoc) : null;
  return { huella, ...(sello ? { sello } : {}) };
}

/**
 * Lo que cambió desde el sello de una constancia y la vence: `{ distintos: [{ repo, f }], choques: [{ repo, f, renglones }] }`,
 * o `{ error }` si no se pudo comparar (cuenta como vencida). `choques`: los archivos que son lo revisado más main con un
 * choque resuelto a mano y nada más (frozen-tree.js `choqueResuelto`), con los renglones de lo resuelto. También vencen,
 * pero no piden la vuelta entera: basta que alguien mire esos renglones (`pipeline.js advisors --adhoc --conflict`, T-883). Se compara lo sellado con lo de ahora con la regla de la corrida de historias
 * (frozen-tree.js `changed`), y no vence:
 *   · lo que trajo main en un archivo que el carril no cambia (T19), y un archivo del carril que main también cambió,
 *     si lo de ahora es exactamente lo revisado juntado con main sin choque (`fusionLimpia`, T-872). Lo escrito a mano
 *     al resolver un choque no da lo mismo: vence;
 *   · un cambio sólo de comentarios, como el «stable-data:» que pide el control del commit (T-822). Un comentario que
 *     puede ser una directiva de una herramienta (lib/change-kind.js) es código: vence;
 *   · una prueba (`pruebaQueNoVence`, T-871);
 *   · lo que no cuenta para la huella (ni código ni riesgo alto) y el papeleo de la evidencia.
 * Cualquier otro cambio propio después de la constancia la vence, como siempre, también volver a lo de main un archivo
 * que lo revisado cambiaba. Lo que el sello no ve tampoco se perdona: un archivo anotado que git no compara (ignorado),
 * un archivo del carril con una bandera del índice, lo de adentro de un repo anidado, un repo del carril sin sello o un
 * repo sellado que hoy no se mide, una medida con fallas.
 */
// La memoria de una decisión del freno de guardar (T-1115). El freno del riesgo pregunta por las dos constancias, y lo
// hace en la mirada de prueba, en la que registra y en la de los choques: en el commit de una unión con main eran cuatro
// comparaciones iguales, cada una con su sello de la carpeta, su punto con main y su mezcla de a un archivo, y con la
// máquina cargada el freno pasaba su tope de 20 s. Dentro de `conMemoria`, lo que vence desde un sello se recuerda por
// medida (la misma medida es la misma carpeta, vista en la misma vuelta) y por sello; traer main lo olvida, y fuera de
// una decisión no se recuerda nada. Un error no se recuerda.
let memoria = null;
function conMemoria(fn) {
  if (memoria) return fn();
  memoria = { porMedida: new WeakMap(), sueltas: new Map(), deMedida: new WeakMap() };
  try { return fn(); } finally { memoria = null; }
}
function olvidarLoComparado() { if (memoria) memoria.porMedida = new WeakMap(); }
/**
 * Lo que no cambia en una decisión del freno de guardar, contestado una vez (T-1212): el freno mide dos veces lo mismo (la
 * vuelta de prueba y la que registra, o la de después de traer main) y cada git cuesta décimas con la máquina cargada.
 * Con `medida` (un objeto), se recuerda con esa medida: otra medida pregunta de nuevo. Sin ella, para toda la decisión:
 * sólo lo que traer main no mueve (el origen, la rama, si HEAD existe, dónde vive MERGE_HEAD). Fuera de `conMemoria` no
 * se recuerda nada, y un error tampoco.
 */
function deLaDecision(medida, clave, fn) {
  if (!memoria) return fn();
  let m = memoria.sueltas;
  if (medida && typeof medida === 'object') {
    m = memoria.deMedida.get(medida);
    if (!m) { m = new Map(); memoria.deMedida.set(medida, m); }
  }
  if (m.has(clave)) return m.get(clave);
  const r = fn();
  m.set(clave, r);
  return r;
}

function loQueVenceDesdeElSello(sello, adhoc, medida) {
  const m = medida || module.exports.medirLoPropio(adhoc);
  if (!memoria || !m || typeof m !== 'object') return compararConElSello(sello, adhoc, m);
  // los repos del carril eligen qué rutas se comparan: entran en la llave junto con el sello
  const clave = JSON.stringify([sello || null, reposDelCarril(adhoc)]);
  let deLaMedida = memoria.porMedida.get(m);
  if (!deLaMedida) { deLaMedida = new Map(); memoria.porMedida.set(m, deLaMedida); }
  if (deLaMedida.has(clave)) return deLaMedida.get(clave);
  const r = compararConElSello(sello, adhoc, m);
  if (!r.error) deLaMedida.set(clave, r);
  return r;
}
function compararConElSello(sello, adhoc, m) {
  const ft = require('./frozen-tree.js');
  if (m.fallas.length) return { error: m.fallas[0] };
  const porRepo = rutasDe(m, adhoc, { como: 'todo', repos: reposDelCarril(adhoc) });
  // cada repo sellado tiene que estar medido hoy: una copia que se fue no da verde sin comparar
  const medidos = Object.keys(porRepo);
  if (!medidos.length) return { error: 'no hay ningún repo del carril medido' };
  const sinMedir = Object.keys(sello || {}).find((r) => !medidos.some((x) => mismoRepo(r, x)));
  if (sinMedir) return { error: `${sinMedir} está en el sello y hoy no se mide` };
  // cada árbol se lee una vez, no un proceso de git por archivo (T-1016)
  const entrada = (repo, arbol, rel) => {
    const l = ft.entradasDelArbol(repo, arbol);
    if (l.error) throw new Error(l.error);
    return l.entradas.get(rel) || '';
  };
  const distintos = [];
  const choques = [];
  for (const repo of medidos) {
    const s = Object.keys(sello || {}).find((r) => mismoRepo(r, repo));
    if (!s || !sello[s] || !ES_SHA.test(String(sello[s].tree || ''))) return { error: `${repo} no tiene sello en la constancia` };
    const anotado = (m.porRepo[repo].anotados || []).find((rel) => cuentaParaLaHuella(repo, rel));
    if (anotado) return { error: `${anotado}: git no lo compara (ignorado o con bandera del índice)` };
    // el sello copia el índice: un archivo del carril con una bandera del índice esconde lo que tiene en el disco
    // lo sin seguimiento no está en el índice: no tiene bandera, y no se le pregunta (T-2368)
    const noSeguidas = new Set(m.porRepo[repo].sinSeguir || []);
    const rutas = porRepo[repo].filter((r) => !noSeguidas.has(r));
    if (rutas.length) {
      let etiquetas;
      try { etiquetas = gitPorTandas(repo, ['--literal-pathspecs', 'ls-files', '-v', '-z'], rutas, '\0').split('\0').filter(Boolean); } catch (e) { return { error: primeraLinea(e) }; }
      const conBandera = etiquetas.find((l) => CON_BANDERA.test(l));
      if (conBandera) return { error: `${conBandera.slice(2)}: tiene una bandera del índice, el sello no ve lo que hay en el disco` };
    }
    const ahora = ft.seal(repo);
    if (ahora.error) return { error: ahora.error };
    const anidados = ft.anidadosConCambios(repo, ahora.tree);
    if (anidados.error) return { error: anidados.error };
    if (anidados.files.length) return { error: `${anidados.files[0]}: está adentro de un repo anidado` };
    const pm = ft.puntoComunConMain(repo);
    const c = ft.changed(repo, sello[s].tree, ahora.tree, { mainAntes: sello[s].main || null, mainAhora: pm.sha || null, comentarios: true });
    if (c.error) return { error: c.error };
    const resueltos = new Map((c.choqueResuelto || []).map((x) => [x.f, x.renglones]));
    for (const f of c.files) {
      if ((c.mezclaLimpia || []).includes(f) || !cuentaParaLaHuella(repo, f) || pruebaQueNoVence(repo, f)) continue;
      if (resueltos.has(f)) choques.push({ repo, f, renglones: resueltos.get(f) });
      else distintos.push({ repo, f });
    }
    // «igual a main» se perdona sólo si lo revisado tampoco lo cambiaba: si el carril lo había cambiado, volverlo a lo
    // de main (un choque resuelto con lo de main, `merge -X theirs`, deshacer o borrar lo revisado) es un cambio propio
    for (const f of c.deMain || []) {
      if (!cuentaParaLaHuella(repo, f) || pruebaQueNoVence(repo, f)) continue;
      let revisado;
      let deMain;
      try {
        revisado = entrada(repo, sello[s].tree, f);
        deMain = sello[s].main ? entrada(repo, sello[s].main, f) : null;
      } catch (e) { return { error: primeraLinea(e) }; }
      if (deMain === null || revisado !== deMain) distintos.push({ repo, f });
    }
  }
  return { distintos, choques };
}

/**
 * ¿La constancia de revisores o del pase sigue valiendo para el carril? Con la huella de ahora igual a la suya, sí; si
 * no, y la constancia trae su sello, sí cuando lo que cambió no la vence (`loQueVenceDesdeElSello`). Una huella
 * incompleta (git caído) no confirma nada. `huella`: la de esta vuelta, si ya se midió.
 */
function constanciaVigente(c, adhoc, medida, { huella } = {}) {
  return estadoDeLaConstancia(c, adhoc, medida, { huella }).vigente;
}

/**
 * Lo mismo que `constanciaVigente`, con el motivo cuando vence sólo por choques resueltos a mano: `{ vigente, choques }`.
 * `choques` trae los archivos (`[{ repo, f, renglones }]`) sólo si son lo único que la vence; con cualquier otro motivo
 * (un cambio propio, un error al comparar, sin constancia o sin sello) es null.
 */
function estadoDeLaConstancia(c, adhoc, medida, { huella } = {}) {
  // `motivo`: por qué no vale, en una frase para el texto del freno (T-2136); null si vale o si no hay constancia
  const no = (motivo = null) => ({ vigente: false, choques: null, motivo });
  if (!c || typeof c !== 'object') return no();
  const m = medida || module.exports.medirLoPropio(adhoc);
  const h = huella !== undefined ? huella : module.exports.huellaDelCarril(adhoc, m);
  if (!huellaCompleta(h)) return no(`no pude medir entero lo de ahora (${(m && m.fallas && m.fallas[0]) || 'git no contestó'}), y sin medir no reconozco nada`);
  if (c.huella === h) return { vigente: true, choques: null, motivo: null };
  if (!c.sello || typeof c.sello !== 'object') return no('lo de ahora no es lo revisado, y la constancia no trae el sello para ver qué cambió');
  const r = module.exports.loQueVenceDesdeElSello(c.sello, adhoc, m);
  if (r.error) return no(`no pude comparar lo de ahora con lo revisado (${r.error})`);
  if (r.distintos.length) return no(`cambió desde lo revisado: ${distintosEnTexto(r.distintos)}`);
  return r.choques.length ? { vigente: false, choques: r.choques, motivo: null } : { vigente: true, choques: null, motivo: null };
}

/** Los archivos que vencen una constancia, en una línea: hasta tres, con si cuentan como código, y cuántos más. */
function distintosEnTexto(distintos) {
  const { isCodeFile } = require('./story-gate.js');
  const uno = (x) => `${path.join(x.repo, x.f)} (${isCodeFile(x.f) ? 'código' : 'cuenta como riesgo alto'})`;
  const mas = distintos.length - 3;
  return `${distintos.slice(0, 3).map(uno).join('; ')}${mas > 0 ? ` y ${mas} más` : ''}`;
}

/** Los choques de una constancia en una línea: `<repo>/<archivo> (renglones 3-5, 9, borrado)`, separados por «; ». */
function choquesEnTexto(choques) {
  const tramo = (x) => (x.hasta >= x.desde ? `${x.desde}-${x.hasta}` : `${x.desde}, borrado`);
  return (choques || []).map((c) => `${path.join(c.repo, c.f)}${Array.isArray(c.renglones) && c.renglones.length ? ` (renglones ${c.renglones.map(tramo).join(', ')})` : ''}`).join('; ');
}

/** ¿Dos raíces son la misma copia? Por su ruta real (el nombre viene de antes: un worktree es otra copia del repo). */
function mismoRepo(a, b) {
  return R.sameFile(a, b);
}

/**
 * Las copias del carril anterior de la sesión que un carril nuevo reemplaza, o null si lo conserva: sin carril anterior,
 * con alguno de sus repos en la lista nueva, o si de alguna de las dos listas no se sabe la copia. Una copia es la raíz
 * de git de cada archivo (un worktree es otra copia del mismo repo). Lo medido en una copia no pasa a la otra: el
 * carril nuevo empieza sin los archivos tocados ni las constancias del anterior.
 */
function copiasQueSeReemplazan(existing, allowedFiles) {
  if (!existing) return null;
  const nuevos = [...new Set((allowedFiles || []).map(raizDe).filter(Boolean))];
  const viejos = [...new Set([...(existing.allowedFiles || []), ...(existing.files || []), ...(existing.rutas || [])]
    .map(raizDe).filter(Boolean).concat(Object.keys(existing.bases || {})))];
  if (!nuevos.length || !viejos.length) return null;
  return viejos.some((v) => nuevos.some((n) => mismoRepo(v, n))) ? null : viejos;
}

// Lo que se guarda del carril que se reemplaza por otra copia (T-1284): lo que vale por su huella o su sello, y lo tocado,
// que suma al tope. El pase en vuelo no: era de aquel momento
const GUARDADO_AL_CAMBIAR = ['files', 'rutas', 'riesgoAlto', 'revisoresEsperados', 'revisores', 'pase', 'pruebas', 'pruebasPorRepo'];
const ESTANTE_MAX = 4;
const estanteDe = (stateDir, sid) => path.join(stateDir, 'adhoc-shelf', `${String(sid || '_nosession').replace(/[^\w.-]/g, '_')}.json`);
const leerEstante = (f) => { try { const o = JSON.parse(fs.readFileSync(f, 'utf8')); return Array.isArray(o) ? o.filter((x) => x && Array.isArray(x.repos)) : []; } catch (_) { return []; } };
const mismosRepos = (a, b) => a.length === b.length && a.every((x) => b.some((y) => mismoRepo(x, y)));

/**
 * Al abrir el carril en otra copia, guarda las constancias del que se reemplaza, por sus repos (T-1284): volver a esa
 * copia no repite la revisión ni el pase. `viejos`: los repos del carril reemplazado (`copiasQueSeReemplazan`). Guarda
 * hasta cuatro copias por sesión; la misma copia reemplaza lo guardado antes. Nunca tira: sin guardar, se pierde como antes.
 */
function guardarAlCambiarDeCopia(stateDir, sid, existing, viejos) {
  if (!existing || !Array.isArray(viejos) || !viejos.length) return false;
  const guardado = Object.fromEntries(GUARDADO_AL_CAMBIAR.filter((k) => existing[k] !== undefined).map((k) => [k, existing[k]]));
  if (!Object.keys(guardado).length) return false;
  try {
    const f = estanteDe(stateDir, sid);
    const otros = leerEstante(f).filter((x) => !mismosRepos(x.repos, viejos));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify([...otros, { repos: viejos, guardado, at: new Date().toISOString() }].slice(-ESTANTE_MAX), null, 2) + '\n');
    return true;
  } catch (_) { return false; }
}

/**
 * Lo guardado de la copia a la que vuelve la sesión: los mismos repos que la lista nueva. `{}` si no hay. No lo saca del
 * estante: eso lo hace `olvidarDeLaCopia` cuando el carril nuevo ya quedó escrito (si abrir falla, lo guardado sigue).
 * Las constancias siguen valiendo sólo si su huella o su sello son los de lo que se guarda: devolverlas no da por
 * revisado nada que cambió.
 */
function recuperarDeLaCopia(stateDir, sid, allowedFiles) {
  const nuevos = [...new Set((allowedFiles || []).map(raizDe).filter(Boolean))];
  if (!nuevos.length) return {};
  const e = leerEstante(estanteDe(stateDir, sid)).find((x) => mismosRepos(x.repos, nuevos));
  const guardado = e && e.guardado;
  if (!guardado || typeof guardado !== 'object') return {};
  return Object.fromEntries(GUARDADO_AL_CAMBIAR.filter((k) => guardado[k] !== undefined).map((k) => [k, guardado[k]]));
}

/** Saca del estante lo guardado de la copia de `allowedFiles`, ya devuelto al carril. Nunca tira. */
function olvidarDeLaCopia(stateDir, sid, allowedFiles) {
  const nuevos = [...new Set((allowedFiles || []).map(raizDe).filter(Boolean))];
  if (!nuevos.length) return;
  try {
    const f = estanteDe(stateDir, sid);
    const todos = leerEstante(f);
    const quedan = todos.filter((x) => !mismosRepos(x.repos, nuevos));
    if (quedan.length !== todos.length) fs.writeFileSync(f, JSON.stringify(quedan, null, 2) + '\n');
  } catch (_) { /* sin sacarlo, al volver a esa copia devuelve lo mismo, que vale sólo por su huella */ }
}

/** ¿La huella sirve para una constancia? Una incompleta, no. */
const huellaCompleta = (h) => typeof h === 'string' && !h.startsWith('incompleta:');

// ── T-2136 §2 A: lo que mide el camino corto al abrir ───────────────────────────────────────────────────────────────────
/**
 * Lo que el control de datos encuentra al abrir un camino corto (T-2136 §2 A): la misma búsqueda que `frenoDeDatos`,
 * contra las bases que el carril va a anotar, sobre los archivos de la lista que ya cambiaron. `{ huella, hallazgos }`
 * con las fuertes (la huella es la misma que va a calcular el freno al guardar si nada cambió); `{ huella: null }` sin
 * ninguna; `{ problema }` si no pudo medir: entonces el click de los datos queda para guardar, como hoy.
 */
function datosAlAbrir(a, repos, { cargar, medir } = {}) {
  const ss = require('./source-signals.js');
  let r;
  try {
    const deCargar = new Map();
    const senales = (repo) => { if (!deCargar.has(repo)) deCargar.set(repo, (cargar || ss.cargar)({ repo }).senales); return deCargar.get(repo); };
    r = (medir || ss.buscar)(a, senales, { repos, sinSeguir: true });
  } catch (e) { return { problema: e.message }; }
  if (r.fallas.length) return { problema: r.fallas[0] };
  const fuertes = [...r.hallazgos.filter((h) => h.strength === 'strong' && h.id !== ss.SIN_DETECTOR), ...r.hallazgos.filter((h) => h.strength === 'strong' && h.id === ss.SIN_DETECTOR)];
  return fuertes.length ? { huella: ss.huella(fuertes), hallazgos: fuertes } : { huella: null, hallazgos: [] };
}

module.exports = { datosAlAbrir, porTandas, traerBase, conBase, loQueLaRamaYaGuardo, conBasesAlDia, mismoOrigen, formaDeLaRemota, repoConoce, medirLoPropio, rutasDe, reposQueSeMiden, marcaSinSustento,
  anotarGuardadoDelCarril, ramasDelCarril, idDelCarril, puntaConConstancia, reposDelCarril, reposDeLaLista, cuentaDelCarril, juezDeLaboratorios, sigueElRepo, huellaDelCarril, huellaCompleta, mismoRepo, raizDe, ubicar, sumaAlTope, RAMA, ramaPrincipal, copiasQueSeReemplazan,
  guardarAlCambiarDeCopia, recuperarDeLaCopia, olvidarDeLaCopia, estanteDe,
  selloDelCarril, constanciaDelCarril, constanciaVigente, estadoDeLaConstancia, choquesEnTexto, loQueVenceDesdeElSello, pruebaQueNoVence, conMemoria, deLaDecision };
