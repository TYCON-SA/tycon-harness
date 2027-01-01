/**
 * story-gate-io.js — la capa con I/O del portón de carril (ver `story-gate.js` para la lógica pura y
 * el porqué). La comparten el handler de Edit|Write (`on-story-gate.js`) y el guard de Bash
 * (`on-bash-write-gate.js`): UN solo cálculo para las dos puertas.
 *
 *   evaluate({ filePath, sessionId, cwd, via }) → { verdict, message|null, ctx }
 *
 * Fuentes de estado (todas bajo ~/.tycon/state/):
 *   active/<sid>.json   marker del pipeline (lo escribe marker.js)
 *   adhoc/<sid>.json    carril ad-hoc de la sesión: { reason, maxFiles, files[], declaredAt, lastTouch, via, by,
 *                       firmadaEn } (lo escribe `marker.js adhoc set` con la firma del dueño; el portón lo acepta sólo
 *                       con el renglón `adhoc-lane-signed` de esa hora en gates.log)
 *   gates.log           cada bloqueo queda registrado (status: blocked, kind)
 *
 * Señal "repo bajo el arnés": `<repo>/.tycon/` existe (barato, sin escaneo) — o, si no existe,
 * stories Mary+GOLD descubiertas en el repo (`story-discovery`, cache 1h). Kill-switch por repo
 * leído de lo COMMITEADO: `git show HEAD:.tycon/advisors.yaml` → `pipeline.story_gate: false`.
 * Sólo se consulta cuando el veredicto preliminar es bloquear (lazy): el camino feliz no paga git.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { stateDir: stateDirOf } = require('./state-dir.js');   // La carpeta del estado, de una sola pieza

const gate = require('./story-gate.js');
const installedTree = require('./installed-tree.js');   // el árbol instalado del arnés
const { isInside } = require('./atdd-preedit.js');
const { openRegularFile } = require('./jsonl-lines.js');

const DEFAULT_STATE_DIR = path.join(stateDirOf(os.homedir()));

// Las raíces del árbol instalado se guardan una vez encontradas (el despachador corre in-process). Una respuesta vacía
// no se guarda: si la instalación aparece después, la próxima escritura ya la ve.
let installedRootsMemo = null;

/**
 * El modo suspendido del perfil (scripts/lib/suspension.js) para lo que escribe un carril delegado en `abs`: `{ hasta,
 * instalador }` si rige en su repo y cubre su riesgo (los controles o el instalador, sin producción), o null. `instalador`
 * dice si el archivo es del instalador. Lo sensible que escribe el delegado lo decide adhoc-list.js
 * `sensibleFueraDeLaSuspension`, la misma regla con la que se abre el carril y se guarda (T-1609). Nunca tira.
 */
function suspensionDelCarrilDelegado(abs, repoRoot, riesgo) {
  if (!repoRoot) return null;
  try {
    const S = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'who-signs.js')).modo;
    const rel = path.relative(repoRoot, abs).split(path.sep).join('/');
    const regla = riesgo && riesgo.value ? riesgo.rule : 'porton-instalador-migracion';
    const instalador = require('./risk-paths.js').RE_PORTON.test(rel);
    if (!(riesgo && riesgo.value) && !instalador) return null;
    if (!S.cubreElRiesgo(regla, [rel])) return null;
    const susp = S.suspension();
    return susp.activa && S.rigeEn(susp, repoRoot) ? { hasta: susp.hasta, instalador } : null;
  } catch (_) { return null; }
}

function defaultInstalledRoots() {
  if (installedRootsMemo) return installedRootsMemo;
  const r = installedTree.roots({ home: os.homedir() });
  if (r.length) installedRootsMemo = r;
  return r;
}

/**
 * El commit que el instalador anotó para la copia `arbol` (su ruta real), o null: sin estado, con otra copia o en modo
 * desarrollador, donde la copia es de quien la edita. Es lo instalado en una máquina con el arnés en un clon.
 */
function installedCommit(arbol) {
  // una fuente cuya carpeta ya no está no es esta copia, y no corta la búsqueda de las que siguen
  const esEsta = (x) => { try { return fs.realpathSync.native(x.dir) === arbol; } catch { return false; } };
  try {
    const s = readJson(path.join(stateDirOf(os.homedir()), 'harness-state.json'));
    return (s.mode === 'managed' && s.sources.find(esEsta).commit) || null;
  } catch { return null; } // sin estado o sin esta copia: el freno sigue como sin instalación, que es frenar
}

const STALE_HOURS = 6; // mismo TTL que los markers ajenos en on-prompt.js
const DISCOVERY_BUDGET_MS = Number(process.env.TYCON_STORY_SCAN_BUDGET_MS) || 500;

function safeSid(sessionId) {
  return String(sessionId || '_nosession').replace(/[/\\]/g, '_');
}

// Un registro del estado (el marcador, el carril, la nota de la sesión) con sus rutas en forma nativa: en Windows la misma
// carpeta puede estar guardada como `C:\a`, `C:/a` o `/c/a`, y el freno la compara con la regla común. La regla se carga
// antes de leer: si falta, la falla sale en vez de pasar por «no hay registro».
function readJson(file, platform = process.platform) {
  const { nativeRecord } = require('./path-resolver.js');
  try { return nativeRecord(JSON.parse(fs.readFileSync(file, 'utf8')), platform); } catch { return null; }
}

function isStale(obj) {
  const t = obj && (obj.lastTouch || obj.declaredAt);
  if (!t) return false;
  return Date.now() - new Date(t).getTime() > STALE_HOURS * 3600 * 1000;
}

// Una espera anotada protege a su ejecución de las podas por vieja hasta esta edad: una olvidada no protege para siempre.
const WAIT_TURN_MAX_MS = 24 * 3600 * 1000;

/**
 * La espera de turno que anotó la sesión (`marker.js doing --waiting-for`): `{ waitingFor, since }`, o null sin nota, sin
 * espera o con la espera de más de 24 h. Una ejecución que espera su turno no está abandonada aunque no toque nada: la
 * respetan las tres podas (marker.js, on-prompt.js y `listOtherMarkers`).
 */
function waitingTurn(stateDir, sessionId, now = Date.now()) {
  const n = readJson(path.join(stateDir, 'doing', `${safeSid(sessionId)}.json`));
  const what = n && typeof n.waitingFor === 'string' ? n.waitingFor.trim() : '';
  if (!what) return null;
  const since = Number.isFinite(Number(n.waitingSince)) ? Number(n.waitingSince) : Date.parse(n.waitingSince);
  if (!Number.isFinite(since) || now - since > WAIT_TURN_MAX_MS) return null;
  return { waitingFor: what, since };
}

/**
 * Guarda el marcador de una ejecución que se poda en `<estado>/pruned/<sesión>.json`, para que `marker.js restore` la
 * rearme con sus pasos. true si quedó guardado: sin la copia, no se poda.
 */
function savePruned(stateDir, sessionId, marker) {
  try {
    const dir = path.join(stateDir, 'pruned');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, `${safeSid(sessionId)}.json`);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ ...marker, prunedAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
    return true;
  } catch { return false; }
}

/** La copia de una ejecución podada, o null. */
function readPruned(stateDir, sessionId) {
  const m = readJson(path.join(stateDir, 'pruned', `${safeSid(sessionId)}.json`));
  return m && m.storyId ? m : null;
}

// ── marker / ad-hoc ──────────────────────────────────────────────────────────────────────────────

function markerPath(stateDir, sessionId) {
  return path.join(stateDir, 'active', `${safeSid(sessionId)}.json`);
}

function readMarker(stateDir, sessionId, { platform = process.platform } = {}) {
  const m = readJson(markerPath(stateDir, sessionId), platform);
  return m && m.storyId ? m : null;
}

// ── el almacén del camino corto (@story-10.34 B4) ───────────────────────────────────────────────
//
// Cada carril tiene su número. El primero de una sesión tiene el de la sesión y vive en `adhoc/<sesión>.json`. Uno a
// la par, en otra copia, tiene el número `<sesión>~<copia>` (12 letras de la huella de la raíz de su copia) y vive en
// `adhoc/trabajos/<sesión>/<copia>.json`. Lo que va al lado del carril sale del número: la carpeta del pase
// (`adhoc/<número>-pase`), el estante de copias, el permiso del guardado ajeno y el candado de la toma. La firma, los
// registros y la cadena de retomadas son de la sesión (`sesionDelNumero`). Este archivo y adhoc-take.js son los únicos que arman la ruta de un carril o recorren `adhoc/`.

const SEPARADOR_DE_COPIA = '~';

function partesDelNumero(numero) {
  const s = safeSid(numero);
  const i = s.indexOf(SEPARADOR_DE_COPIA);
  return i < 0 ? { sesion: s, copia: null } : { sesion: s.slice(0, i), copia: s.slice(i + 1) };
}

/** La sesión que lleva el carril de `numero` (el mismo número, si es su primer carril). */
function sesionDelNumero(numero) {
  return partesDelNumero(numero).sesion;
}

/** El archivo del carril de `numero`: `adhoc/<sesión>.json` para el primero, `adhoc/trabajos/<sesión>/<copia>.json` para otro. */
function archivoDelCarril(stateDir, numero) {
  const { sesion, copia } = partesDelNumero(numero);
  return copia ? path.join(stateDir, 'adhoc', 'trabajos', sesion, `${copia}.json`) : path.join(stateDir, 'adhoc', `${sesion}.json`);
}
// el otro nombre de archivoDelCarril, para quien lo llama con un número de sesión
const adhocPath = archivoDelCarril;

/** La carpeta del pase del carril de `numero`, al lado de los carriles. */
function carpetaDelPase(stateDir, numero) {
  return path.join(stateDir, 'adhoc', `${safeSid(numero)}-pase`);
}

/** Las carpetas donde viven los carriles, para quien las vigila (la oficina): `adhoc`, `adhoc/trabajos` y cada sesión de adentro. */
function carpetasQueVigilar(stateDir) {
  const raiz = path.join(stateDir, 'adhoc');
  const trabajos = path.join(raiz, 'trabajos');
  const out = [raiz, trabajos];
  let nombres = [];
  try { nombres = fs.readdirSync(trabajos, { withFileTypes: true }); } catch (_) { /* sin segundos carriles */ }
  for (const e of nombres) if (e.isDirectory()) out.push(path.join(trabajos, e.name));
  return out;
}

/**
 * Borra el archivo del carril de `numero` (y la carpeta de su sesión en `trabajos/`, si queda vacía): true si lo borró,
 * false si no estaba. Otro error tira: quien llama decide.
 */
function borrarCarril(stateDir, numero) {
  const f = archivoDelCarril(stateDir, numero);
  try { fs.unlinkSync(f); } catch (e) {
    if (e && e.code === 'ENOENT') return false;
    throw e;
  }
  if (partesDelNumero(numero).copia) { try { fs.rmdirSync(path.dirname(f)); } catch (_) { /* quedan otros carriles de la sesión */ } }
  return true;
}

// En Windows, `/d/x` (la forma de Git Bash) es `D:\x`: la lee el lector común de las formas de una ruta
function rutaDeWindows(p) {
  return require('./path-shape.js').nativePath(String(p));
}

/** Una ruta real y su forma para comparar, la misma con que work-id.js compara rutas. */
function comoSeCompara(p) {
  const PR = require('./path-resolver.js');
  const real = PR.realPath(rutaDeWindows(p));
  return { real, clave: PR.pathKey(real) };
}

/**
 * La copia de una ruta, sin git: la raíz de su repo (subiendo por `.git`), con `repo: true`; o, para una carpeta fuera
 * de todo repo y si `sinRepo`, la carpeta misma. null si no hay ninguna.
 */
function copiaDeLaRuta(ruta, { sinRepo = false } = {}) {
  if (!ruta) return null;
  const raiz = require('./path-resolver.js').nearestGitFolder(rutaDeWindows(ruta));
  if (raiz) return { ...comoSeCompara(raiz), repo: true };
  return sinRepo ? { ...comoSeCompara(ruta), repo: false } : null;
}

/** Las 12 letras de la huella de una copia, para el número de un carril a la par. */
function huellaDeCopia(copia) {
  return require('crypto').createHash('sha256').update(String(copia && copia.clave)).digest('hex').slice(0, 12);
}

/**
 * Las copias de un carril: la de su carpeta de la lista (`cwd`; sin repo, la carpeta misma) y la raíz de cada archivo de
 * su lista. Sin `cwd` ni lista, ninguna. Una carpeta de la lista que ya no existe (un árbol de trabajo borrado) es una
 * copia perdida: queda con su ruta, y los archivos de la lista que caen adentro son de ella. Subir por `.git` desde ahí
 * llegaría al repo que la contenía (un árbol de trabajo dentro del repo), y el carril muerto pasaría a ser de ese repo.
 */
function copiasDelCarril(carril) {
  const out = [];
  const sumar = (c) => { if (c && !out.some((x) => x.clave === c.clave)) out.push(c); };
  const cwd = carril && carril.cwd;
  let perdida = null;
  if (cwd) {
    const deLaCarpeta = copiaDeLaRuta(cwd, { sinRepo: true });
    // sólo la que estaba dentro de otro repo: fuera de todo repo, la carpeta ya es su propia copia, exista o no
    try { if (deLaCarpeta && deLaCarpeta.repo && !fs.existsSync(rutaDeWindows(cwd))) perdida = { ...comoSeCompara(cwd), repo: true, perdida: true }; } catch (_) { perdida = null; }
    sumar(perdida || deLaCarpeta);
  }
  const PR = perdida ? require('./path-resolver.js') : null;
  for (const f of (carril && Array.isArray(carril.allowedFiles) ? carril.allowedFiles : [])) {
    if (perdida && PR.isInside(comoSeCompara(f).clave, perdida.clave)) continue;
    sumar(copiaDeLaRuta(f));
  }
  return out;
}

/** La copia que da el número de un carril a la par: la de su carpeta de la lista, o la del primer archivo de su lista. */
function copiaPrincipal(carril) {
  return copiasDelCarril(carril)[0] || null;
}

/**
 * ¿La ruta (un archivo o una carpeta) es del carril? La de un repo, si la raíz de su repo es una de sus copias; la de
 * fuera de todo repo, si cae dentro de una copia sin repo del carril (la carpeta de una lista sin repo).
 */
function carrilContiene(carril, ruta, copias = copiasDelCarril(carril)) {
  if (!ruta) return false;
  const { clave } = comoSeCompara(ruta);
  const PR = require('./path-resolver.js');
  // la copia que ya no está (un árbol de trabajo borrado dentro de otro repo) se compara por su carpeta: subiendo por
  // `.git` la ruta llegaría al repo que la contenía, y el carril no lo elegiría nadie para cerrarlo
  if (copias.some((c) => c.perdida && PR.isInside(clave, c.clave))) return true;
  const deRepo = copiaDeLaRuta(ruta);
  if (deRepo) return copias.some((c) => c.repo && c.clave === deRepo.clave);
  return copias.some((c) => !c.repo && PR.isInside(clave, c.clave));
}

/**
 * Los carriles (`[{ numero, carril, … }]`) que contienen la ruta. Si la ruta cae en la carpeta de un árbol de trabajo
 * borrado de uno de ellos, ése gana sobre el del repo que lo contenía: la ruta, subiendo por `.git`, llega también a
 * ese repo, y con el carril del repo primero el de la copia borrada no lo elegiría nadie (ni para cerrarlo).
 */
function losQueContienen(carriles, ruta) {
  const son = carriles.filter((c) => carrilContiene(c.carril, ruta));
  if (son.length < 2 || !ruta) return son;
  const { clave } = comoSeCompara(ruta);
  const PR = require('./path-resolver.js');
  const porPerdida = son.filter((c) => copiasDelCarril(c.carril).some((x) => x.perdida && PR.isInside(clave, x.clave)));
  return porPerdida.length ? porPerdida : son;
}

// El arreglo rápido vence a las STALE_HOURS sin tocarse, salvo que la sesión haya anotado que espera su turno: como a
// las ejecuciones, la espera lo protege hasta su tope (WAIT_TURN_MAX_MS). Si no, al llegar el turno pide otra firma.
function esVigente(stateDir, sesion, a) {
  if (!a || !a.reason) return false;
  return !(isStale(a) && !waitingTurn(stateDir, sesion));
}

/** El carril del número tal cual, si está vigente (con motivo y sin vencer), o null. No elige ni toma. */
function carrilVigente(stateDir, numero, { platform = process.platform } = {}) {
  const a = readJson(archivoDelCarril(stateDir, numero), platform);
  return esVigente(stateDir, sesionDelNumero(numero), a) ? a : null;
}

/**
 * Lee un archivo de carril: `{ carril }`, `{ falta: true }` si no está, o `{ ilegible: true }` si está y no se lee o no
 * es un objeto.
 */
function leerArchivoDeCarril(f, platform = process.platform) {
  const { nativeRecord } = require('./path-resolver.js');
  let txt;
  try { txt = fs.readFileSync(f, 'utf8'); } catch (e) { return e && e.code === 'ENOENT' ? { falta: true } : { ilegible: true }; }
  let c;
  // con sus rutas en forma nativa, como `readJson`
  try { c = nativeRecord(JSON.parse(txt), platform); } catch (_) { return { ilegible: true }; }
  return c && typeof c === 'object' && !Array.isArray(c) ? { carril: c } : { ilegible: true };
}

/**
 * Los carriles que lleva la sesión: `{ carriles: [{ numero, archivo, carril, vigente }], ilegibles }`, primero el de su
 * número y después los de `trabajos/<sesión>/`. Sin `todos`, sólo los vigentes. `ilegibles`: las rutas que no se pudieron
 * leer (un carril roto, o la carpeta de sus carriles), que no son «no lleva».
 */
function carrilesQueLleva(stateDir, sesion, { todos = false, platform = process.platform } = {}) {
  const s = sesionDelNumero(sesion);
  const carriles = [];
  const ilegibles = [];
  const sumar = (numero, archivo) => {
    const r = leerArchivoDeCarril(archivo, platform);
    if (r.falta) return;
    if (r.ilegible) { ilegibles.push(archivo); return; }
    const vigente = esVigente(stateDir, s, r.carril);
    if (todos || vigente) carriles.push({ numero, archivo, carril: r.carril, vigente });
  };
  sumar(s, archivoDelCarril(stateDir, s));
  const dir = path.join(stateDir, 'adhoc', 'trabajos', s);
  let nombres = [];
  try { nombres = fs.readdirSync(dir).sort(); } catch (e) { if (!e || (e.code !== 'ENOENT' && e.code !== 'ENOTDIR')) ilegibles.push(dir); }
  for (const n of nombres) if (n.endsWith('.json')) sumar(`${s}${SEPARADOR_DE_COPIA}${n.slice(0, -'.json'.length)}`, path.join(dir, n));
  return { carriles, ilegibles };
}

/**
 * Todos los carriles en disco, de todas las sesiones: `{ carriles: [{ sesion, numero, archivo, carril, vigente }],
 * ilegibles, problema }`, crudos (también los vencidos). `ilegibles`: los carriles rotos y las carpetas que no se
 * pudieron listar; `problema`, el texto de las carpetas que no se pudieron listar. Lo que no se lee no es «no hay».
 */
function todosLosCarriles(stateDir) {
  const raiz = path.join(stateDir, 'adhoc');
  const carriles = [];
  const ilegibles = [];
  const carpetas = [];
  const listar = (dir) => {
    try { return fs.readdirSync(dir).sort(); } catch (e) {
      if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return [];
      ilegibles.push(dir);
      carpetas.push(`${dir} (${(e && e.code) || (e && e.message) || e})`);
      return [];
    }
  };
  const sumar = (sesion, numero, archivo) => {
    const r = leerArchivoDeCarril(archivo);
    if (r.falta) return;
    if (r.ilegible) { ilegibles.push(archivo); return; }
    carriles.push({ sesion, numero, archivo, carril: r.carril, vigente: esVigente(stateDir, sesion, r.carril) });
  };
  for (const n of listar(raiz)) {
    if (!n.endsWith('.json')) continue;
    const s = n.slice(0, -'.json'.length);
    sumar(s, s, path.join(raiz, n));
  }
  const trabajos = path.join(raiz, 'trabajos');
  for (const s of listar(trabajos)) {
    const dir = path.join(trabajos, s);
    try { if (!fs.statSync(dir).isDirectory()) continue; } catch (e) {
      // la que no se puede mirar no es «no hay»: podría tener carriles
      if (e && e.code === 'ENOENT') continue;
      ilegibles.push(dir);
      carpetas.push(`${dir} (${(e && e.code) || (e && e.message) || e})`);
      continue;
    }
    for (const n of listar(dir)) if (n.endsWith('.json')) sumar(s, `${s}${SEPARADOR_DE_COPIA}${n.slice(0, -'.json'.length)}`, path.join(dir, n));
  }
  return { carriles, ilegibles, problema: carpetas.length ? `no pude leer la carpeta de los carriles: ${carpetas.join(', ')}` : null };
}

/**
 * El carril de la sesión que corresponde: `{ numero, archivo, carril }`, `{ problema }` o null (no lleva ninguno).
 * - un solo carril: ése, mire lo que mire (lo de siempre);
 * - dos o más, con `archivo` o `cwd`: el carril cuyas copias los contienen. De ninguno, o de dos, es un problema (si uno
 *   de los dos es el primero, gana el primero: el otro es un sobrante). Nunca cae a otro carril;
 * - dos o más, sin nada: un problema, salvo `paraMostrar` (sólo para mostrar, nunca para escribir): el más reciente.
 * Un carril que no se lee no es «no hay»: con `archivo` o `cwd` que ningún carril legible contiene, es un problema
 * (`{ problema, ilegibles }`) que nombra lo que no se leyó; la ruta podría ser de ése. Un carril legible sin carpeta ni
 * lista (el formato de antes) es de cualquier copia.
 */
function carrilDeLaSesion(stateDir, sesion, { archivo = null, cwd = null, paraMostrar = false, platform = process.platform } = {}) {
  const s = sesionDelNumero(sesion);
  const { carriles, ilegibles } = carrilesQueLleva(stateDir, s, { platform });
  const ruta = archivo || cwd;
  if (ilegibles.length && ruta && !paraMostrar
    && !carriles.some((c) => !copiasDelCarril(c.carril).length || carrilContiene(c.carril, ruta))) {
    return {
      problema: `no pude leer ${ilegibles.join(', ')}, un camino corto de esta sesión: ${ruta} podría ser de ése. Arreglá ese archivo, o cerralo con marker.js adhoc clear desde su copia (o con --repo <copia>)`,
      ilegibles,
    };
  }
  if (!carriles.length) return null;
  const elegido = ({ numero, archivo: f, carril }) => ({ numero, archivo: f, carril });
  if (carriles.length === 1) return elegido(carriles[0]);
  const n = carriles.length;
  if (ruta) {
    const son = losQueContienen(carriles, ruta);
    if (son.length === 1) return elegido(son[0]);
    const primero = son.find((c) => c.numero === s);
    if (primero) return elegido(primero);
    if (!paraMostrar) {
      return { problema: `esta sesión lleva ${n} caminos cortos y ${ruta} ${son.length ? 'es de más de uno' : 'no es de ninguno'}: corré el comando desde la copia del que querés, o con --repo` };
    }
  }
  if (paraMostrar) {
    const hora = (c) => Date.parse(c.carril.lastTouch || c.carril.declaredAt || '') || 0;
    return elegido([...carriles].sort((x, y) => hora(y) - hora(x))[0]);
  }
  return { problema: `llevás ${n} caminos cortos: decí cuál (corré el comando desde la copia del que querés, o con --repo)` };
}

/**
 * El carril de la sesión en la copia de `carpeta`, estricta: `{ numero, carril }` con el que lleva en esa copia, o el
 * número que tendría uno nuevo ahí (`carril: null`): el de la sesión si su primer lugar está libre, si no
 * `<sesión>~<copia>`. Nunca «el único que hay», salvo un carril con el formato de antes (sin carpeta ni lista): no dice
 * de qué copia es, y si es el único de la sesión es el de cualquier copia, como siempre (actualizar no lo deja huérfano).
 */
function carrilDeLaCopia(stateDir, sesion, carpeta) {
  const s = sesionDelNumero(sesion);
  const { carriles } = carrilesQueLleva(stateDir, s);
  if (carriles.length === 1 && !copiasDelCarril(carriles[0].carril).length) return { numero: carriles[0].numero, carril: carriles[0].carril };
  const son = losQueContienen(carriles, carpeta);
  const hit = son.find((c) => c.numero === s) || son[0];
  if (hit) return { numero: hit.numero, carril: hit.carril };
  if (!carriles.some((c) => c.numero === s)) return { numero: s, carril: null };
  return { numero: numeroLibre(stateDir, s, huellaDeCopia(copiaDeLaRuta(carpeta, { sinRepo: true })), carriles), carril: null };
}

/**
 * Un número `<sesión>~<copia>` para un carril nuevo de la sesión que no pisa uno vigente: `<sesión>~<copia>` si está
 * libre, si no `<sesión>~<copia>-2`, `-3`… El número de un carril se fija al abrirse y su carpeta puede cambiar después
 * (`adhoc set` desde otra de sus copias), así que el número de una copia puede ser ya el de un carril que hoy vive en otra.
 * `carriles`: los vigentes de la sesión, si ya están leídos.
 */
function numeroLibre(stateDir, sesion, copia, carriles = carrilesQueLleva(stateDir, sesion).carriles) {
  const s = sesionDelNumero(sesion);
  for (let n = 1; ; n++) {
    const numero = `${s}${SEPARADOR_DE_COPIA}${copia}${n > 1 ? `-${n}` : ''}`;
    if (!carriles.some((c) => c.numero === numero)) return numero;
  }
}

/**
 * El carril al que escribe quien eligió por `archivo` o `cwd`: un número de carril va tal cual; uno de sesión, el carril
 * que corresponde (carrilDeLaSesion). `{ numero, carril }`, `{ problema }` o null.
 */
function carrilParaEscribir(stateDir, numero, { archivo = null, cwd = null } = {}) {
  if (partesDelNumero(numero).copia) {
    const carril = carrilVigente(stateDir, numero);
    return carril ? { numero: safeSid(numero), carril } : null;
  }
  return carrilDeLaSesion(stateDir, numero, { archivo, cwd });
}

// Con `tomar`, la sesión del evento (el portón, el freno de guardar) toma antes por la cadena de retomadas los carriles
// de su trabajo (adhoc-take.js, @story-10.34): una sesión retomada con otro número sigue con su trabajo. Sólo lo pide
// quien lee el carril de su propia sesión; una lectura de otra sesión nunca toma.
function tomarAntesDeLeer(stateDir, numero) {
  const sesion = sesionDelNumero(numero);
  // el gancho no puede mostrar por qué no tomó: queda anotado (adhoc-take.js `anotarNegativa`) y `adhoc get` lo dice
  try {
    const toma = require('./adhoc-take.js');
    const r = toma.tomarPorLaCadena(stateDir, sesion);
    if (r && r.motivo) toma.anotarNegativa(stateDir, sesion, r.motivo);
  } catch (e) {
    appendLog(stateDir, 'adhoc.log', sesion, { kind: 'ADHOC_TAKE_REFUSED', motivo: `la toma falló: ${String((e && e.message) || e).slice(0, 300)}` });
  }
}

/**
 * El carril vigente del número, o null. Un número de carril se lee tal cual. Uno de sesión: con `archivo` o `cwd`, el
 * carril de la sesión que corresponde (carrilDeLaSesion); sin ellos, el primero de la sesión, salvo que lleve dos o más:
 * entonces null, porque no se adivina. Quien relee para reescribir toma el número de carrilDeLaSesion.
 */
function readAdhoc(stateDir, numero, { tomar = false, cwd = null, archivo = null } = {}) {
  if (tomar) tomarAntesDeLeer(stateDir, numero);
  const { sesion, copia } = partesDelNumero(numero);
  if (!copia) {
    if (archivo || cwd) {
      const el = carrilDeLaSesion(stateDir, sesion, { archivo, cwd });
      return el && el.numero ? el.carril : null;
    }
    if (carrilesQueLleva(stateDir, sesion).carriles.length > 1) return null;
  }
  return carrilVigente(stateDir, numero);
}

// La declaración del arreglo rápido abre el portón sólo con su firma: la `adhoc-lane-signed` que deja
// `marker.js adhoc set` en el registro común para esta sesión, de la hora que la declaración anota (`firmadaEn`). Un
// archivo escrito por otra vía no la trae. Vale la que cae en la cola de gates.log: una de las últimas horas está ahí.
const FIRMA_ADHOC_MARGEN_MS = 2 * 60 * 1000;
const GATES_COLA_BYTES = 4 * 1024 * 1024;

function adhocFirmado(stateDir, numero, adhoc) {
  return firmaDelAdhoc(stateDir, numero, adhoc).ok ? adhoc : null;
}

/**
 * `{ ok: true }`, o `{ ok: false, motivo }` con lo que le falta a la declaración para abrir el portón. La firma es de la
 * sesión: el renglón nombra a la sesión del número.
 */
function firmaDelAdhoc(stateDir, numero, adhoc) {
  if (!adhoc) return { ok: false, motivo: null };
  const hasta = Date.parse(adhoc.firmadaEn || '');
  if (Number.isNaN(hasta)) return { ok: false, motivo: 'no trae la hora de su firma (no la escribió `marker.js adhoc set`)' };
  let txt = '';
  let desde = 0;
  try {
    const file = path.join(stateDir, 'gates.log');
    const { fd, st } = openRegularFile(file);
    try {
      const size = st.size;
      const n = Math.min(size, GATES_COLA_BYTES);
      const buf = Buffer.alloc(n);
      fs.readSync(fd, buf, 0, n, size - n);
      txt = buf.toString('utf8');
      desde = size - n;
    } finally { fs.closeSync(fd); }
  } catch (e) { if (e.code !== 'ENOENT') return { ok: false, motivo: `no pude leer el registro de firmas (${e.code || e.message})` }; }
  // un carril tomado (adhoc-take.js, @story-10.34) conserva la firma que dio el dueño: su renglón nombra a la sesión que
  // lo pidió, y el carril dice de qué sesiones viene. Esos campos los escribe sólo la toma, por la cadena de retomadas o
  // por la clave del trabajo
  const sesiones = new Set([sesionDelNumero(numero), ...[adhoc.adoptedFrom, ...(Array.isArray(adhoc.sesionesAnteriores) ? adhoc.sesionesAnteriores : [])]
    .filter((s) => typeof s === 'string' && s).map((s) => s.replace(/[/\\]/g, '_'))]);
  const renglones = [];
  for (const linea of txt.split('\n')) {
    // el único que sigue en gates.log: la apertura sin firma del arreglo de un rojo de CI
    if (!linea.includes('adhoc-lane:ci-rojo-open')) continue;
    try { renglones.push(JSON.parse(linea)); } catch { /* uno a medio escribir no cuenta */ }
  }
  try {
    const { firmas } = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'signature-log.js')).firmas(stateDir);
    for (const f of firmas) if (f.gates_at >= desde) renglones.push(f.renglon);
  } catch (e) { return { ok: false, motivo: `no pude leer el registro común de firmas (${e.code || e.message})` }; }
  for (const o of renglones) {
    // el arreglo del rojo de CI: su firma (pedido para otra sesión) o el renglón de su apertura sin firma (T-949), sólo
    // para un carril que es de un rojo de CI
    const delRojo = adhoc.ciRojo && ['adhoc-lane:ci-rojo-signed', 'adhoc-lane:ci-rojo-open'].includes(o.name);
    if (!(['adhoc-lane-signed', 'adhoc-lane:sobre-cupo-signed'].includes(o.name) || delRojo) || o.status !== 'ok' || !sesiones.has(String(o.destino))) continue;
    const t = Date.parse(o.ts || '');
    if (!Number.isNaN(t) && t <= hasta && t >= hasta - FIRMA_ADHOC_MARGEN_MS) return { ok: true };
  }
  return { ok: false, motivo: 'no está el renglón de su firma (adhoc-lane-signed de esta sesión, a esa hora) en el registro' };
}

/**
 * Quién manda cuando la sesión tiene su corrida del pipeline abierta y un camino corto firmado (T-1785): la regla que
 * leen el freno de guardar, los revisores y el pase del carril y las líneas de rastro del commit. Manda el camino corto
 * si una persona lo firmó después de que empezó la corrida y es del mismo trabajo (uno de sus repos es el de la
 * corrida): la persona eligió ese modo después, y la corrida ya no va a cerrar sus pasos. Si no, manda la corrida. El
 * arreglo de un rojo de CI se abre sin la firma de una persona: no la reemplaza. Un carril sólo en el repo de la historia
 * tampoco: soltaría el freno del repo del código, que su lista no nombra.
 * `marker` es el de `readMarker`; `adhoc`, el carril ya firmado (`adhocFirmado`). → `{ manda: 'carril' | 'corrida' |
 * null, motivo }`: null sin ninguno de los dos; `motivo` dice por qué, para el registro y para quien queda frenado.
 */
function quienManda(marker, adhoc) {
  if (!marker) return { manda: adhoc ? 'carril' : null, motivo: adhoc ? 'sin ejecución abierta' : null };
  if (!adhoc) return { manda: 'corrida', motivo: 'sin camino corto firmado' };
  if (adhoc.ciRojo) return { manda: 'corrida', motivo: 'el camino corto es el arreglo de un rojo de CI, abierto sin la firma de una persona' };
  if (!FIRMAS_DE_UNA_PERSONA.has(adhoc.via)) return { manda: 'corrida', motivo: `el camino corto no lo firmó una persona (vía: ${adhoc.via || 'sin anotar'})` };
  const desde = adhoc.firmadaEn;
  const tCarril = Date.parse(desde || '');
  const tCorrida = Date.parse(marker.startedAt || '');
  if (!Number.isFinite(tCarril) || !Number.isFinite(tCorrida)) return { manda: 'corrida', motivo: 'no sé si el camino corto se firmó después de la ejecución' };
  if (tCarril <= tCorrida) return { manda: 'corrida', motivo: `el camino corto se firmó antes de la ejecución de ${marker.storyId}` };
  let repos;
  try { repos = require('./adhoc-base.js').reposDelCarril(adhoc); } catch (e) { return { manda: 'corrida', motivo: `no pude ubicar los repos del camino corto (${e.message})` }; }
  const R = require('./path-resolver.js');
  const nativo = (p) => (typeof p === 'string' && p ? R.nativePath(p) : null);
  const repoDeLaCorrida = nativo(marker.repoPath);
  const delTrabajo = !!repoDeLaCorrida && repos.some((r) => R.sameFile(r, repoDeLaCorrida));
  if (!delTrabajo) return { manda: 'corrida', motivo: repos.length ? `el camino corto es de otro repo (${repos.join(', ')}), no del de la ejecución de ${marker.storyId}` : 'el camino corto todavía no dice de qué repo es' };
  return { manda: 'carril', motivo: `camino corto firmado el ${desde}, después de la ejecución de ${marker.storyId} y en su mismo repo` };
}
// las vías de `marker.js adhoc set` en las que firma una persona; la delegación, el aviso de una pestaña sin permisos y
// la apertura propia del rojo de CI no reemplazan a una ejecución
const FIRMAS_DE_UNA_PERSONA = new Set(['terminal', 'ventana', 'click', 'mensaje']);

/** ¿`repo` (la raíz de git) es uno de los repos del carril? Lo que guarda en otro lo sigue juzgando la ejecución. */
function esRepoDelCarril(adhoc, repo) {
  if (!adhoc || !repo) return false;
  const R = require('./path-resolver.js');
  try { return require('./adhoc-base.js').reposDelCarril(adhoc).some((r) => R.sameFile(r, repo)); } catch (_) { return false; }
}

/** Escritura atómica del carril de `numero` (tmp + rename). Devuelve el objeto escrito. */
function writeAdhoc(stateDir, numero, obj) {
  const file = archivoDelCarril(stateDir, numero);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, file);
  return obj;
}

/**
 * Anota en el carril que se lanzó un pase sobre el cambio de `huella` (`paseLanzado: { huella, at }`) y devuelve lo
 * anotado, o null sin carril. Con dos carriles en la sesión, elige por `cwd` (por defecto, la carpeta del proceso).
 * Sobre la misma huella conserva la hora: pedir los args otra vez para repetir una lente no vence lo que midieron las
 * demás. Lo anotan los dos lanzadores (`marker.js freeze-adversarial --adhoc` y workflow-lite.js); `juntar`
 * (adversarial-verdict.js) compara contra esto, no contra la huella que trae un resultado.
 */
function anotarPaseLanzado(stateDir, numero, huella, ahora = new Date().toISOString(), { cwd = process.cwd() } = {}) {
  const el = carrilParaEscribir(stateDir, numero, { cwd });
  if (!el || !el.numero) return null;
  const a = el.carril;
  if (a.paseLanzado && a.paseLanzado.huella === huella) return a.paseLanzado;
  const paseLanzado = { huella, at: ahora };
  // lanzar el pase renueva el carril, como editar uno de sus archivos (T-1562)
  writeAdhoc(stateDir, el.numero, { ...a, paseLanzado, lastTouch: ahora });
  return paseLanzado;
}

/**
 * Registra un archivo editado en el cupo del carril que lo contiene (lo llama on-edit.js en PostToolUse). Con dos
 * carriles en la sesión y un archivo de ninguno, no suma al cupo de ninguno: anotarRutaDelCarril lo anota como ruta
 * ajena en cada uno.
 */
function recordAdhocFile(stateDir, numero, filePath) {
  const el = carrilParaEscribir(stateDir, numero, { archivo: String(filePath) });
  if (!el || !el.numero) return null;
  const a = el.carril;
  const files = Array.isArray(a.files) ? a.files : [];
  if (!files.some((f) => gate.sameFile(f, filePath))) files.push(String(filePath));
  return writeAdhoc(stateDir, el.numero, { ...a, files, lastTouch: new Date().toISOString() });
}

/**
 * La regla del camino corto para una ruta, cuando no hay camino rápido ni historia: en el repo del arnés, lo que da de
 * riesgo alto no se escribe sin camino rápido (lib/story-gate.js, `controlGrave`; T-1205). Lo barato primero: la raíz se
 * busca subiendo por cada `.git`, sin git, y la regla se mira con cada una (la ruta escrita y la real); sólo si da riesgo
 * alto se le pregunta a git si el repo es del arnés. La superficie compartida no entra: es de las historias de un
 * producto, y leerla carga pipeline.js en cada escritura. Devuelve la regla o null. Una falla, si es el arnés, frena.
 */
/**
 * Los archivos que hay adentro de `abs` si es una carpeta (relativos a ella, a cualquier hondura, sin `.git` ni
 * `node_modules`), o null si no lo es. El repo entero del arnés se recorre en unos 20 ms; más allá de un tope tira, y
 * quien llama lo toma como «no pude saber». Los enlaces simbólicos de adentro (a un archivo o a una carpeta) se suman
 * también a `enlaces`, si se pasa.
 */
function archivosDeLaCarpeta(abs, tope = 20000, enlaces = null) {
  try { if (!fs.statSync(abs).isDirectory()) return null; } catch (_) { return null; }
  const out = [];
  const pendientes = [''];
  while (pendientes.length) {
    const rel = pendientes.pop();
    for (const e of fs.readdirSync(path.join(abs, rel), { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'node_modules') continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) pendientes.push(r); else out.push(r);
      if (enlaces && e.isSymbolicLink()) enlaces.push(r);
      if (out.length + pendientes.length > tope) throw new Error(`la carpeta ${abs} tiene más de ${tope} archivos`);
    }
  }
  return out;
}

/**
 * Lo que cae en una carpeta por una copia del comando (`cp`, `mv`, `install`, `ln` y un `rsync` simple): por cada
 * destino tal como lo escribe el lector (sin comillas), los nombres que llegan adentro (`cp /tmp/x/nota.txt .` →
 * `nota.txt`), o null si no se sabe. Ante cualquier duda, el mapa vuelve vacío y cuenta la carpeta entera (T-1305):
 * - el comando tiene una variable, una sustitución, un comodín o llaves, o algo que no es una copia ni un programa que
 *   no escribe adentro de una carpeta (un `cd`, un intérprete, un envoltorio, `tar`, `git`, `xargs`, `find`…);
 * - una opción cambia los nombres o lo que cae: `--parents`, `-T`, `--no-target-directory`, el respaldo (`-b`,
 *   `--backup`, `-S`, `--suffix`), o cualquier opción de `rsync` fuera de unas pocas;
 * - un origen no es un nombre fijo (`x/`, `x/.`: copia lo de adentro);
 * - el destino aparece en el comando más veces que como destino de copias.
 * Un destino que no está en el mapa tampoco se sabe.
 */
// una sola copia por comando: otra (o un `ln`, un `mv`) puede cambiar antes lo que mira el disco (crear un enlace con el
// nombre que llega, cambiar un origen por una carpeta). Lo demás tiene que ser de los que no cambian archivos
const PROGRAMAS_DE_COPIA_CONOCIDOS = new Set(['cp', 'mv', 'install', 'ln', 'rsync']);
const PROGRAMAS_QUE_NO_CAMBIAN_ARCHIVOS = new Set(['echo', 'printf', 'true', 'false', 'ls', 'pwd', 'cat']);
const PREFIJOS_QUE_CORREN_LO_DE_AL_LADO = new Set(['sudo', 'env', 'command', 'time', 'nohup', 'then', 'do', 'else', 'if', 'while', 'until', '!', '{', '}', 'fi', 'done']);
function nombresQueLleganDelComando(cmd, cwd = process.cwd()) {
  const out = new Map();
  const texto = String(cmd || '');
  if (/[$`*?[\]{}\\#]|<</.test(texto)) return out;
  if (/(^|\s)(?:--parents|--no-target-directory|--backup\S*|--suffix\S*|-[A-Za-z]*[TbS][A-Za-z]*)(?=\s|=|$)/.test(texto)) return out;
  // sin comillas: `scrip""ts` es `scripts` para el shell
  const plano = texto.replace(/['"]/g, '');
  let copias = 0;
  for (const tramo of plano.split(/[;&|\n()]+/)) {
    const pal = tramo.trim().split(/\s+/).filter(Boolean);
    let i = 0;
    while (i < pal.length && (PREFIJOS_QUE_CORREN_LO_DE_AL_LADO.has(pal[i]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(pal[i]) || (i > 0 && pal[i - 1] === 'env' && /^-/.test(pal[i])))) i++;
    if (i >= pal.length) continue;
    if (PROGRAMAS_DE_COPIA_CONOCIDOS.has(pal[i])) copias++;
    else if (!PROGRAMAS_QUE_NO_CAMBIAN_ARCHIVOS.has(pal[i])) return out;
  }
  if (copias !== 1) return out;
  // un origen cuenta por su nombre sólo si es un archivo que existe: una carpeta trae lo de adentro (`cp -R x/lib scripts`
  // escribe scripts/lib/<lo de x/lib>), y uno que no existe o es de otra máquina (`host:x`) no se sabe qué es
  const fijo = (crudo, nombre) => {
    if (typeof nombre !== 'string' || /(^|\/)\.{0,2}$/.test(nombre)) return null;
    // sin seguir enlaces: un origen que es un enlace lo copia como enlace (`cp -R`, `-P`, `-a`) y lo que sigue escribe a través de él
    try { if (!fs.lstatSync(path.resolve(cwd, nombre.replace(/^~(?=\/|$)/, os.homedir()))).isFile()) return null; } catch (_) { return null; }
    return path.posix.basename(nombre);
  };
  const sumar = (destino, nombres) => {
    if (!destino) return;
    const antes = out.has(destino) ? out.get(destino) : [];
    // dos orígenes con el mismo nombre: el segundo escribe sobre lo que dejó el primero
    const todos = antes && nombres && nombres.every(Boolean) ? [...antes, ...nombres] : null;
    out.set(destino, todos && new Set(todos).size === todos.length ? todos : null);
  };
  const veces = new Map();
  const p = require('./bash-gate-expansions.js').partidorComun();
  const r = p.leerComando(texto, { cwd: null, home: os.homedir(), env: {}, seguirLoEscrito: false });
  for (const c of r.copias || []) {
    if (!c.hasta) continue;
    if (c.adentro || !['cp', 'mv', 'install', 'ln'].includes(c.como)) { sumar(c.hasta.nombre, [null]); continue; }
    sumar(c.hasta.nombre, (c.desde || []).map((d) => fijo(d.crudo, d.nombre)));
    veces.set(c.hasta.nombre, (veces.get(c.hasta.nombre) || 0) + 1);
  }
  // `rsync` con opciones que no cambian los nombres que llegan
  for (const tramo of plano.split(/[;&|\n()]+/)) {
    const pal = tramo.trim().split(/\s+/).filter(Boolean);
    const k = pal.indexOf('rsync');
    if (k < 0) continue;
    const sueltas = pal.slice(k + 1).filter((w) => !/^-[avrlptgoDzhPucqi]+$|^--(?:archive|verbose|recursive|progress|checksum|update|delete|dry-run|quiet)$/.test(w));
    if (sueltas.length < 2 || sueltas.some((w) => /^-|[<>]/.test(w))) return new Map();
    sumar(sueltas[sueltas.length - 1], sueltas.slice(0, -1).map((w) => fijo(w, w)));
    veces.set(sueltas[sueltas.length - 1], (veces.get(sueltas[sueltas.length - 1]) || 0) + 1);
  }
  // cada destino, tantas veces como palabra del comando (también con `./` delante o `/` detrás) como destino de copias
  const norma = (w) => String(w).replace(/^(?:\.\/)+/, '').replace(/\/+$/, '') || '.';
  const palabras = plano.split(/[\s;&|()<>]+/).filter(Boolean).map(norma);
  const vecesNorma = new Map();
  for (const [d, n] of veces) vecesNorma.set(norma(d), (vecesNorma.get(norma(d)) || 0) + n);
  for (const [destino] of out) if (palabras.filter((w) => w === norma(destino)).length !== (vecesNorma.get(norma(destino)) || 0)) out.set(destino, null);
  return out;
}

/**
 * Para el freno de consola: anota en `lleganA` (abs de la carpeta → nombres, o null) lo que cae en cada carpeta destino
 * de una copia, para que `primeraGraveSinCarril` cuente sólo eso y no todos sus archivos (T-1305). `destinos`: los del
 * lector (`{ raw, abs }`); `otros`, rutas que escribe otra cosa (no se sabe qué cae). Un mismo abs con un destino que
 * no se sabe queda en null. Una carpeta donde un destino relativo puede caer por un `cd` que no se sigue no se anota:
 * ahí cuenta la carpeta entera.
 */
function anotarLlegadas(lleganA, cmd, cwd, destinos, otros) {
  const llegan = nombresQueLleganDelComando(cmd, cwd);
  const anotar = (a, n) => { const v = lleganA.has(a) ? lleganA.get(a) : []; lleganA.set(a, v && n ? [...new Set([...v, ...n])] : null); };
  for (const d of destinos) anotar(d.abs, llegan.get(d.raw) || null);
  for (const a of otros) anotar(a, null);
}

/**
 * La ruta con las mayúsculas que guarda el disco: en macOS y Windows, `scripts/Hooks/x.js` es `scripts/hooks/x.js`, y
 * las reglas comparan el texto. La parte que existe la da el sistema; lo que falta se agrega tal cual. En un disco que
 * distingue mayúsculas, otra grafía no existe y la ruta queda como vino.
 */
function conMayusculasDelDisco(abs) {
  const faltan = [];
  for (let d = abs; ;) {
    try { const r = fs.realpathSync.native(d); return faltan.length ? path.join(r, ...faltan.reverse()) : r; } catch (_) { /* sube */ }
    const arriba = path.dirname(d);
    if (arriba === d) return abs;
    faltan.push(path.basename(d));
    d = arriba;
  }
}

function controlGraveSinCarril(abs) { return primeraGraveSinCarril([abs]); }

/**
 * Como `controlGraveSinCarril`, para varias rutas a la vez: la primera de riesgo alto del repo del arnés, con su regla,
 * o null. Las rutas de una misma raíz se juzgan en una sola cuenta del riesgo: con miles de destinos (cada uno en cada
 * carpeta donde puede caer), una cuenta por ruta pasaba el plazo del freno. Sólo si la cuenta de la raíz da riesgo se
 * busca cuál fue.
 */
function primeraGraveSinCarril(rutasEscritas, { llegan = null } = {}) {
  // en Windows, `/a` es `A:\` como lo lee bash, no `\a` en la unidad de la carpeta de node. Sin la pieza de rutas, se
  // miran como vienen escritas
  if (process.platform === 'win32') {
    try {
      [rutasEscritas, llegan] = [rutasEscritas.map(rutaDeWindows), llegan && new Map([...llegan].map(([k, v]) => [rutaDeWindows(k), v]))];
    } catch (e) { process.stderr.write(`tycon: no pude leer las rutas como las lee bash (${(e && e.message) || e}) — el portón las mira como vienen escritas\n`); }
  }
  // cada carpeta de arriba con un `.git`, no sólo la primera: un `.git` vacío dentro del repo (`mkdir scripts/lib/.git`)
  // no saca de la regla lo que está debajo. Las de arriba de la ruta escrita y las de arriba de su ruta real: por un
  // enlace que vive fuera de todo repo se llega igual al control. Una carpeta empieza por ella misma
  const raicesDe = (ruta, esCarpeta) => {
    const out = [];
    for (let d = esCarpeta ? ruta : path.dirname(ruta), i = 0; i < 64; i++) {
      if (fs.existsSync(path.join(d, '.git'))) out.push(d);
      const arriba = path.dirname(d);
      if (arriba === d) break;
      d = arriba;
    }
    return out;
  };
  // por raíz, lo que se le pregunta: `[{ abs, ruta, rutas }]`, con `ruta` la escrita o la real y `rutas` lo que cuenta
  const porRaiz = new Map();
  const sumar = (base, item) => { if (!porRaiz.has(base)) porRaiz.set(base, []); porRaiz.get(base).push(item); };
  // una ruta que no se pudo mirar frena si es del arnés (o si no se sabe), y si no, se saltea: no apaga la regla para
  // las otras rutas del mismo lote
  const esDelArnes = (a) => { try { return !!a && isHarnessRepo(a); } catch (_) { return true; } };
  const noPude = (abs, raiz, e) => ({ value: true, rule: 'no-pude-saber', reason: `no pude saber: no pude calcular el riesgo (${e.message})`, raiz, abs, file: path.relative(raiz, abs).split(path.sep).join('/') });
  // la lista crece con los enlaces de adentro de una carpeta escrita: lo que cae en `carpeta/enlace` escribe adonde
  // apunta (`cp /tmp/enlace docs/` con docs/enlace → .githooks/pre-commit), y cada uno se juzga por su ruta real
  const cola = [...rutasEscritas];
  const enCola = new Set();
  const realDe = (p) => { try { return fs.realpathSync(p); } catch (_) { return p; } };
  for (const p of cola) enCola.add(realDe(p));
  for (let k = 0; k < cola.length; k++) {
    const abs = cola[k];
    let real = null;
    try {
      real = installedTree.realPath(abs);
      // una carpeta (`cp x carpeta/`, `rsync -a a/ carpeta`): lo que cae adentro puede pisar cualquiera de sus
      // archivos, así que cuentan todos los de adentro. Si se sabe qué nombres llegan (`llegan`, de
      // `nombresQueLleganDelComando`), sólo carpeta/<nombre> y, si es una carpeta, lo de adentro (T-1305)
      const enlaces = [];
      const adentro = archivosDeLaCarpeta(abs, 20000, enlaces);
      // un enlace de adentro escribe adonde apunta: su ruta real va a la cola y se juzga aparte
      for (const rel of enlaces) {
        const e = path.join(abs, rel);
        const r = realDe(e);
        if (!enCola.has(r) && cola.length < 2000) { enCola.add(r); cola.push(e); }
      }
      // un nombre que ya es un enlace en la carpeta (simbólico, o duro: otro nombre del mismo archivo) lleva la copia a
      // otro archivo: entonces cuenta la carpeta entera
      const esEnlace = (n) => {
        try { const st = fs.lstatSync(path.join(abs, n)); return st.isSymbolicLink() || (!st.isDirectory() && st.nlink > 1); } catch (_) { return false; }
      };
      const dichos = adentro && llegan && Array.isArray(llegan.get(abs)) && llegan.get(abs).length ? llegan.get(abs) : null;
      const nombres = dichos && !dichos.some(esEnlace) ? dichos : null;
      // cada nombre con las mayúsculas del disco, si ya existe (`PROD-ACCESS-GUARD.JS` pisa `prod-access-guard.js` en macOS)
      const delDisco = (n) => { const b = path.basename(conMayusculasDelDisco(path.join(abs, n))); return b.toLowerCase() === n.toLowerCase() ? b : n; };
      const cuentan = nombres ? nombres.map(delDisco).flatMap((n) => [n, ...(archivosDeLaCarpeta(path.join(abs, n)) || []).map((rel) => path.join(n, rel))]) : adentro;
      const con = (ruta) => ({ abs, real, ruta, carpeta: !!adentro && !nombres, rutas: adentro ? [...(nombres ? [] : [ruta]), ...cuentan.map((rel) => path.join(ruta, rel))] : [ruta] });
      // en macOS y Windows, otra grafía de mayúsculas es el mismo archivo: cuenta también la que guarda el disco
      const conDisco = real ? conMayusculasDelDisco(real) : null;
      for (const cand of raicesDe(abs, !!adentro)) {
        sumar(cand, con(abs));
        let candReal = cand;
        try { candReal = fs.realpathSync(cand); } catch (_) { /* la escrita */ }
        if (real) sumar(candReal, con(real));
      }
      if (real && real !== abs) for (const cand of raicesDe(real, !!adentro)) sumar(cand, con(real));
      if (conDisco && conDisco !== real && conDisco !== abs) for (const cand of raicesDe(conDisco, !!adentro)) sumar(cand, con(conDisco));
    } catch (e) {
      const raices = raicesDe(abs, false);
      if (raices.length && (esDelArnes(abs) || esDelArnes(real))) return noPude(abs, raices[0], e);
    }
  }
  const rp = require('./risk-paths.js');
  const riesgo = (rutas, base) => rp.riesgoDeArchivos(rutas, { repo: base, carril: 'corto', superficie: () => null });
  for (const [base, items] of porRaiz) {
    try {
      if (!riesgo(items.flatMap((x) => x.rutas), base).value) continue;
      for (const it of items) {
        const r = riesgo(it.rutas, base);
        if (!r.value || !(esDelArnes(it.abs) || esDelArnes(it.real))) continue;
        // la raíz y la ruta relativa a ella, para el comando del cartel (`adhoc set` resuelve la lista desde `--repo`)
        // (hacia una carpeta, también la carpeta: el cartel pide cada archivo que cae en ella, no uno de al lado)
        const rel = path.relative(base, it.ruta).split(path.sep).join('/');
        // (la raíz del repo es la carpeta `.`: con la ruta vacía el cartel la perdía y pedía un control de adentro, T-1309)
        return { ...r, raiz: base, abs: it.abs, file: r.file || rel, ...(it.carpeta ? { carpeta: rel || '.' } : {}) };
      }
    } catch (e) {
      const it = items.find((x) => esDelArnes(x.abs) || esDelArnes(x.real));
      if (it) return noPude(it.abs, base, e);
    }
  }
  return null;
}

/**
 * Las rutas que existen donde puede caer un destino con comodines del shell (`*`, `?`, `[…]`, `**`) o con una variable
 * que el lector no resuelve (`$d/x.js`, `"$f"`, `${F[0]}`, `$(…)`). Sin esto la regla del camino corto juzgaba el texto
 * crudo, y `echo x >> .git*\/pre-commit` o `for d in scripts/lib; do sed -i … $d/signatures.js; done` pasaban. El comodín
 * se expande contra el disco, como el shell; una variable vale cualquier cosa, barras incluidas. Cuentan los archivos y
 * las carpetas que calzan (lo que cae en una carpeta puede pisar lo de adentro) y, si el destino no lleva variables en
 * sus carpetas, el archivo nuevo que el comodín sin coincidencias crea con su nombre literal en cada carpeta que calza.
 * Se recorre la raíz del repo donde cae; una que no se puede recorrer entera vuelve ella misma, y la regla la juzga como
 * «no pude saber». `carpetas`: donde cae un destino relativo. null si el destino no tiene comodines ni variables.
 */
function rutasDondePuedeCaer(destino, carpetas) {
  try {
    // las llaves primero, como el shell: `scripts/li{b,x}/sig*` es `scripts/lib/sig*` y `scripts/lix/sig*`
    const alternativas = [String(destino)];
    for (let k = 0; k < alternativas.length && alternativas.length < 64; k++) {
      const m = /\{([^{}]*,[^{}]*)\}/.exec(alternativas[k]);
      if (!m) continue;
      const [a] = alternativas.splice(k--, 1);
      for (const op of m[1].split(',')) alternativas.push(a.slice(0, m.index) + op + a.slice(m.index + m[0].length));
    }
    const listas = alternativas.map((a) => rutasDelPatron(a, carpetas));
    return listas.every((l) => l === null) ? null : [...new Set(listas.flatMap((l) => l || []))];
  } catch (_) {
    // un patrón que no se pudo leer puede caer en cualquier lado: cuenta la raíz del repo de cada carpeta (ante la duda,
    // frena; el freno falla abierto si esto tira)
    const out = new Set();
    for (const c of carpetas) { const r = raizConGit(c); if (r) out.add(r); }
    return [...out];
  }
}

function raizConGit(d) {
  for (let x = d, i = 0; i < 64; i++) {
    if (fs.existsSync(path.join(x, '.git'))) return x;
    const arriba = path.dirname(x);
    if (arriba === x) return null;
    x = arriba;
  }
  return null;
}

const escapar = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function rutasDelPatron(s, carpetas) {
  // en macOS y Windows el disco no distingue mayúsculas: `scripts/LIB/sig*` cae en `scripts/lib`
  const banderas = process.platform === 'darwin' || process.platform === 'win32' ? 'i' : '';
  let hayPatron = false;
  // por tramo (entre `/`): su expresión, su texto literal (una variable da `nuevo`), si lleva una variable o un comodín,
  // y si es sólo una variable (puede valer `.` o varias carpetas)
  let tramos = [{ re: '', lit: '', variable: false, comodin: false }];
  const t = () => tramos[tramos.length - 1];
  const poner = (r, lit, { variable = false, comodin = false } = {}) => {
    t().re += r; t().lit += lit;
    if (variable) t().variable = true;
    if (variable || comodin) { t().comodin = true; hayPatron = true; }
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'") continue;
    if (c === '\\' && i + 1 < s.length) { i++; poner(escapar(s[i]), s[i]); continue; }
    if (c === '/') { tramos.push({ re: '', lit: '', variable: false, comodin: false }); continue; }
    if (c === '$' || c === '`') {
      // hasta el cierre de lo que abre: `${…}`, `$(…)`, `` `…` ``, o un nombre o un carácter especial
      let j = i + 1;
      if (c === '`') { j = s.indexOf('`', j); j = j < 0 ? s.length : j + 1; } else if (s[j] === '{' || s[j] === '(') {
        const abre = s[j];
        const cierra = abre === '{' ? '}' : ')';
        for (let hondo = 0; j < s.length; j++) { if (s[j] === abre) hondo++; else if (s[j] === cierra && --hondo === 0) { j++; break; } }
      } else if (/[A-Za-z_]/.test(s[j] || '')) { while (j < s.length && /\w/.test(s[j])) j++; } else if (j < s.length) j++;
      poner('.*', 'nuevo', { variable: true });
      i = j - 1;
      continue;
    }
    // los patrones de extglob y de zsh (`@(a|b)`, `!(x)`, `+(…)`): cualquier nombre del tramo
    if (/[@!+*?]/.test(c) && s[i + 1] === '(') {
      let k = i + 2;
      for (let hondo = 1; k < s.length && hondo; k++) { if (s[k] === '(') hondo++; else if (s[k] === ')') hondo--; }
      k--;
      if (s[k] === ')' && !s.slice(i + 2, k).includes('/')) { poner('[^/]*', s.slice(i, k + 1), { comodin: true }); i = k; continue; }
    }
    if (c === '*') { if (s[i + 1] === '*') { poner('.*', '**', { variable: true }); i++; } else poner('[^/]*', '*', { comodin: true }); continue; }
    if (c === '?') { poner('[^/]', '?', { comodin: true }); continue; }
    if (c === '[') {
      // el cierre, salteando una clase con nombre (`[[:lower:]]`) y un `]` del principio
      let j = i + 1;
      if (s[j] === '!' || s[j] === '^') j++;
      if (s[j] === ']') j++;
      while (j < s.length && s[j] !== ']' && s[j] !== '/') {
        const fin = s[j] === '[' && s[j + 1] === ':' ? s.indexOf(':]', j + 2) : -1;
        j = fin > 0 ? fin + 2 : j + 1;
      }
      if (j < s.length && s[j] === ']') {
        const cuerpo = s.slice(i + 1, j);
        // una clase con nombre o que no se puede leer (`[z-a]`): cualquier carácter del tramo
        let clase = '[^/]';
        if (!cuerpo.includes('[:') && !/[$`]/.test(cuerpo)) {
          const js = `[${/^[!^]/.test(cuerpo) ? `^${cuerpo.slice(1)}` : cuerpo}]`;
          try { new RegExp(js, banderas); clase = js; } catch (_) { /* cualquier carácter */ }
        }
        poner(clase, s.slice(i, j + 1), { comodin: true });
        i = j;
        continue;
      }
    }
    poner(escapar(c), c);
  }
  if (!hayPatron) return null;
  // en Windows `/c/…` es la unidad C como la escribe el bash de Git: se busca en ella y también donde dice el texto
  const deBash = process.platform === 'win32' && tramos.length > 2 && tramos[0].lit === '' && !tramos[0].comodin
    && !tramos[1].comodin && /^[A-Za-z]$/.test(tramos[1].lit);
  const enLaUnidad = deBash ? [{ ...tramos[1], re: escapar(`${tramos[1].lit}:`), lit: `${tramos[1].lit}:` }, ...tramos.slice(2)] : null;
  return [...new Set([...tramosEnElDisco(tramos, carpetas, banderas), ...(enLaUnidad ? tramosEnElDisco(enLaUnidad, carpetas, banderas) : [])])];
}

/** Lo que existe en el disco donde caen los `tramos` de un patrón ya leído (`rutasDelPatron`), desde `carpetas`. */
function tramosEnElDisco(tramos, carpetas, banderas) {
  // la ruta normalizada, como la ve el disco: sin `.`, sin tramos vacíos (`//`, la barra del final) y con `..` aplicado
  // (después de una variable o un comodín, `..` deja la carpeta sin saber: cualquiera)
  if (tramos[0].lit === '~+' && !tramos[0].comodin) tramos[0] = { re: '', lit: '.', variable: false, comodin: false };
  const enCasa = tramos[0].lit === '~' && !tramos[0].comodin;
  // en Windows una ruta con unidad (`C:/…`) arranca en la raíz de esa unidad, como la lee el bash de Git
  const unidad = process.platform === 'win32' && tramos.length > 1 && !tramos[0].comodin && /^[A-Za-z]:$/.test(tramos[0].lit)
    ? `${tramos[0].lit.toUpperCase()}\\` : null;
  const absoluto = enCasa || !!unidad || (tramos.length > 1 && tramos[0].lit === '' && !tramos[0].comodin);
  const resto = absoluto ? tramos.slice(1) : tramos;
  const norm = [];
  let subir = 0;
  for (const tr of resto) {
    if (!tr.comodin && (tr.lit === '' || tr.lit === '.')) continue;
    if (!tr.comodin && tr.lit === '..') {
      const ant = norm[norm.length - 1];
      if (!ant) subir++;
      else if (ant.comodin) norm[norm.length - 1] = { re: '.*', lit: 'nuevo', variable: true, comodin: true };
      else norm.pop();
      continue;
    }
    norm.push(tr);
  }
  tramos = norm;
  if (!tramos.length) tramos = [{ re: '', lit: '', variable: false, comodin: false }];
  const conVariableAlPrincipio = !absoluto && tramos[0].variable && tramos[0].re.startsWith('.*');
  // las carpetas de partida: la raíz del disco, la casa o cada carpeta donde cae (con `..` del principio, la de arriba);
  // con una variable al principio, cualquiera (la expresión no se ancla)
  const partida = absoluto ? [enCasa ? os.homedir() : unidad || path.parse(process.cwd()).root] : carpetas;
  const bases = conVariableAlPrincipio ? [null] : partida.map((b) => { let x = path.resolve(b); for (let k = 0; k < subir; k++) x = path.dirname(x); return x; });
  // en Windows, `/` y una variable (`/$d/…`) puede ser cualquier unidad para el bash de Git (`/c/…`): también se busca
  // como una variable al principio, además de en la unidad de la carpeta actual
  if (process.platform === 'win32' && absoluto && !enCasa && !unidad && tramos[0].variable && tramos[0].re.startsWith('.*')) bases.push(null);
  // un tramo que es sólo una variable puede valer `.` o varias carpetas: entre barras, opcional
  const unir = (trs) => trs.map((tr, k) => (tr.variable && tr.re === '.*' ? (k ? '(?:/.*)?' : '.*') : `${k ? '/' : ''}${tr.re}`)).join('');
  const anclar = (trs) => bases.map((b) => new RegExp(`^${b === null ? '' : `${escapar(require('./path-resolver.js').slashPath(b).replace(/\/$/, ''))}/`}${unir(trs)}$`, banderas));
  const todo = anclar(tramos);
  // el archivo nuevo con el nombre literal, en cada carpeta que calza con el resto: sin variables en las carpetas (con
  // una, la carpeta puede ser cualquiera y un nombre nuevo no se juzga)
  const conNuevo = tramos.length > 1 && !tramos.slice(0, -1).some((tr) => tr.variable);
  const deCarpetas = conNuevo ? anclar(tramos.slice(0, -1)) : [];
  // las raíces a recorrer: las carpetas que existen donde caen los tramos de arriba hasta la primera variable, como las
  // expande el shell tramo a tramo (un comodín puede salir del repo: `../clo*/scripts/…`), y la raíz del repo de cada
  // una; con una variable al principio, la de cada carpeta
  const raices = new Set();
  const hastaVariable = [];
  for (const tr of tramos.slice(0, -1)) { if (tr.variable) break; hastaVariable.push(tr); }
  if (tramos.slice(0, -1).some((tr) => tr.variable)) for (const c of carpetas) { const r = raizConGit(c); if (r) raices.add(r); }
  for (const b of bases) {
    let dirs = b === null ? [...carpetas] : [b];
    for (const tr of b === null ? [] : hastaVariable) {
      const sig = [];
      const re = new RegExp(`^${tr.re}$`, banderas);
      for (const d of dirs) {
        if (!tr.comodin) { const p = path.join(d, tr.lit); if (fs.statSync(p, { throwIfNoEntry: false })?.isDirectory()) sig.push(p); continue; }
        let nombres = [];
        try { nombres = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { /* sin leer, nada */ }
        for (const e of nombres) if (re.test(e.name) && fs.statSync(path.join(d, e.name), { throwIfNoEntry: false })?.isDirectory()) sig.push(path.join(d, e.name));
      }
      dirs = sig.slice(0, 2000);
    }
    // fuera de todo repo no hay controles: no se recorre (`/tmp/x*.md`)
    for (const d of dirs) { const r = raizConGit(d); if (r) raices.add(r); }
  }
  const out = new Set();
  const calza = (lista, abs) => { const s = require('./path-resolver.js').slashPath(abs); return lista.some((r) => r.test(s)); };
  for (const raiz of raices) {
    // la raíz entera (`"$f"`): como carpeta ya cuenta todo lo de adentro
    if (calza(todo, raiz)) { out.add(raiz); continue; }
    let entradas;
    try { entradas = recorrerConCarpetas(raiz); } catch (_) { out.add(raiz); continue; }
    for (const { rel, carpeta } of [{ rel: '', carpeta: true }, ...entradas]) {
      const abs = rel ? path.join(raiz, rel) : raiz;
      if (rel && calza(todo, abs)) out.add(abs);
      if (carpeta && conNuevo && calza(deCarpetas, abs)) out.add(path.join(abs, tramos[tramos.length - 1].lit));
    }
  }
  return [...out];
}

// Los archivos y las carpetas de adentro de `raiz` (`{ rel, carpeta }`, sin `.git` ni `node_modules`), por raíz una vez
// por proceso: un comando con muchos destinos con comodín recorre el repo una sola vez. Más allá de un tope tira, y eso
// también se guarda: si no, un repo que lo pasa se recorre de nuevo por cada destino
const recorridos = new Map();
function recorrerConCarpetas(raiz, tope = 40000) {
  if (recorridos.has(raiz)) { const v = recorridos.get(raiz); if (v instanceof Error) throw v; return v; }
  const out = [];
  // cada carpeta pendiente con las carpetas reales de su camino: un enlace a una carpeta (`docs/ganchos` → .githooks) se
  // recorre por su nombre, salvo que vuelva a una de arriba (`ln -s . d/a`), que daría vueltas sin fin
  const pendientes = [{ rel: '', camino: [fs.realpathSync(raiz)] }];
  while (pendientes.length) {
    const { rel, camino } = pendientes.pop();
    for (const e of fs.readdirSync(path.join(raiz, rel), { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'node_modules') continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      let real = e.isDirectory() ? path.join(camino[camino.length - 1], e.name) : null;
      if (e.isSymbolicLink()) {
        try { if (fs.statSync(path.join(raiz, r)).isDirectory()) real = fs.realpathSync(path.join(raiz, r)); } catch (_) { /* colgado */ }
      }
      const carpeta = !!real && !camino.includes(real);
      out.push({ rel: r, carpeta });
      if (carpeta) pendientes.push({ rel: r, camino: [...camino, real] });
      if (out.length > tope) { const e = new Error(`la carpeta ${raiz} tiene más de ${tope} entradas`); recorridos.set(raiz, e); throw e; }
    }
  }
  recorridos.set(raiz, out);
  return out;
}

/**
 * El riesgo de una ruta y de su ruta real (detrás de un enlace, o con una carpeta enlazada como /tmp → /private/tmp),
 * cada una relativa a su raíz: la primera que da riesgo alto decide. Sin raíz: una ruta fuera de todo repo (la carpeta
 * temporal de la sesión) no es de riesgo alto (las reglas se prueban sobre la ruta del repo, no sobre las carpetas de
 * arriba); si la raíz no se pudo ubicar porque git no contestó, «no pude saber». `carril`: el de risk-paths.js (con
 * 'corto', de los controles cuenta sólo lo grave).
 */
function riesgoDeLaRutaYSuReal(abs, repo, { carril = null } = {}) {
  const rp = require('./risk-paths.js');
  if (!repo) {
    const u = require('./adhoc-base.js').ubicar(abs);
    if (u.raiz) repo = u.raiz;
    else if (u.fuera) return { value: false, rule: null, file: null, reason: 'fuera de un repo' };
    else return { value: true, rule: 'no-pude-saber', file: null, reason: `no pude saber: no pude ubicar el repo de ${abs} (${u.falla})` };
  }
  const real = installedTree.realPath(abs);
  let repoReal;
  try { repoReal = fs.realpathSync(repo); } catch (_) { repoReal = repo; }
  let ultimo = null;
  for (const [ruta, raiz] of [[abs, repo], [real, repoReal]]) {
    if (!ruta) continue;
    const r = rp.riesgoDeRuta(ruta, { repo: raiz, carril });
    if (r.value) return r;
    ultimo = r;
  }
  return ultimo || { value: false, rule: null, file: null, reason: 'ninguna' };
}

/**
 * Anota una ruta escrita por el carril de la sesión (lo llama on-edit.js en PostToolUse, en cualquier repo y sea código
 * o no): la suma a `rutas`, trae la base de su repo al primer toque (lib/adhoc-base.js) y, si la ruta es de riesgo alto
 * (lib/risk-paths.js), marca el carril con la regla y el archivo. El cupo (`files`) no cambia. Devuelve
 * `{ adhoc, avisos }`, o null sin carril. Lo que no se puede leer sigue y avisa. El carril es el que contiene la ruta;
 * con dos carriles en la sesión y una ruta de ninguno, queda anotada como ruta ajena en cada uno (sin base ni marca),
 * así el freno de guardar de cada uno ve lo que se escribió en otro repo.
 */
function anotarRutaDelCarril(stateDir, numero, filePath) {
  const abs = String(filePath);
  const el = carrilParaEscribir(stateDir, numero, { archivo: abs });
  if (!el) return null;
  const sumarRuta = (c) => {
    const rutas = Array.isArray(c.rutas) ? [...c.rutas] : [];
    if (!rutas.some((f) => gate.sameFile(f, abs))) rutas.push(abs);
    return rutas;
  };
  if (!el.numero) {
    let ultimo = null;
    // una sola hora para todos: si no, «el más reciente» que muestran la oficina y el tablero dependería del milisegundo
    const ahora = new Date().toISOString();
    for (const c of carrilesQueLleva(stateDir, numero).carriles) {
      ultimo = writeAdhoc(stateDir, c.numero, { ...c.carril, rutas: sumarRuta(c.carril), lastTouch: ahora });
    }
    return ultimo ? { adhoc: ultimo, avisos: [] } : null;
  }
  const a = el.carril;
  const sessionId = sesionDelNumero(el.numero);
  const base = require('./adhoc-base.js');
  const avisos = [];
  let nuevo = { ...a };
  nuevo.rutas = sumarRuta(a);
  const repo = base.raizDe(abs);
  // con lista, una edición en un repo que no es de la lista (la otra copia del mismo trabajo) queda anotada, y es la
  // prueba de que se escribió con el carril abierto, pero no suma su repo al carril ni lo marca: al guardar ahí, se
  // decide como un repo ajeno (save-brake.js `frenoDeLaListaEnOtroRepo` y el riesgo como sin carril, @story-10.34)
  const deLaLista = repo ? base.reposDeLaLista(nuevo) : null;
  if (deLaLista && deLaLista.repos.length && !deLaLista.repos.some((r) => base.mismoRepo(r, repo))) {
    nuevo.lastTouch = new Date().toISOString();
    writeAdhoc(stateDir, el.numero, nuevo);
    return { adhoc: nuevo, avisos };
  }
  if (repo) {
    const b = base.conBase(nuevo, repo);
    nuevo = b.adhoc;
    if (b.aviso) avisos.push(b.aviso);
  } else {
    avisos.push(`camino rápido: no pude ubicar el repo de ${abs} (git no contestó o está fuera de un repo): sin base, y el riesgo se mide sólo por la ruta`);
  }
  if (!nuevo.riesgoAlto) {
    // sin repo, las reglas que sólo miran la ruta igual valen (`.sql`, `auth/`, producción); «no pude saber» marca. La
    // marca pide revisores y pase: de los controles, sólo lo grave
    let r;
    try { r = riesgoDeLaRutaYSuReal(abs, repo, { carril: 'corto' }); } catch (e) { r = { value: true, rule: 'no-pude-saber', reason: `no pude saber: no pude calcular el riesgo (${e.message})` }; }
    if (r && r.value) nuevo.riesgoAlto = { regla: r.rule, archivo: abs, motivo: r.reason, ts: new Date().toISOString() };
  }
  nuevo.lastTouch = new Date().toISOString();
  writeAdhoc(stateDir, el.numero, nuevo);
  for (const aviso of avisos) appendLog(stateDir, 'gates.log', sessionId, { name: 'adhoc-base', status: 'warn', file: abs, reason: aviso });
  return { adhoc: nuevo, avisos };
}

/** Markers activos (no stale) de OTRAS sesiones cuyo repoPath contiene el archivo. */
function listOtherMarkers(stateDir, sessionId, filePath, problems) {
  const dir = path.join(stateDir, 'active');
  // `problems` (opcional): lo que no se pudo leer, que no es «no hay otra ejecución»
  const report = (t) => { if (Array.isArray(problems)) problems.push(t); };
  let files = [];
  try { files = fs.readdirSync(dir); } catch (e) {
    if (e.code !== 'ENOENT') report(`la carpeta de los marcadores (${e.code || e.message})`);
    return [];
  }
  const out = [];
  for (const f of files) {
    if (!f.endsWith('.json') || f === `${safeSid(sessionId)}.json`) continue;
    let m;
    try { m = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) {
      // se borró entre la lista y la lectura: no estaba
      if (e.code !== 'ENOENT') report(`el marcador ${f} (${e.code || 'no es JSON'})`);
      continue;
    }
    if (!m || !m.storyId || (isStale(m) && !waitingTurn(stateDir, m.sessionId || f.replace(/\.json$/, '')))) continue;
    if (Array.isArray(m.stepsPending) && m.stepsPending.length === 0) continue; // pipeline terminado
    if (m.repoPath && filePath && !isInside(m.repoPath, filePath)) continue;
    out.push({ sessionId: m.sessionId || f.replace(/\.json$/, ''), storyId: m.storyId, repoPath: m.repoPath || null });
  }
  return out;
}

// ── ¿repo del harness? lo dice el remoto, no la carpeta ─────────────────────────────────────────
// El criterio es UNO y vive en el arnés (~/.tycon/harness/scripts/lib/harness-repo.js,
// referencia-por-path como dispatch.js: TYCON_GUIDES_DIR · TCG · la carpeta ~/.tycon/harness). Sin ese
// lector estaría escrito tres veces —acá, en retro-pending.js y en unpushed-work-notice.js—, las tres por nombre de carpeta.
// Si la lib no está (arnés atrasado en esta máquina) o no carga, decide la carpeta, que es el comportamiento
// por defecto: nunca se rompe un Edit por esto. Pero lo dice por la salida de error, una vez por proceso.
let repoDelArnes; // undefined = sin intentar · null = no está · objeto = la lib
let criterioFallo = false; // ya se dijo que el criterio revienta (se dice una vez por proceso)
function isHarnessRepo(filePath) {
  if (repoDelArnes === undefined) {
    // Dónde está el arnés lo dice UN lector (harness-path.js): la variable o el enlace; sin ninguno, null.
    try {
      const r = require('./harness-path.js').rutaArnesHook();
      if (!r.dir) process.stderr.write(`${r.aviso} — el portón decide por nombre de carpeta mientras tanto\n`);   // un hook lo dice y sigue
      // El criterio se busca por su nombre actual y, con un arnés atrasado, por el nombre anterior (por pedazos:
      // el viejo no se escribe entero). Sin esa segunda búsqueda, una copia sin reemplazos caería al nombre de
      // carpeta sin decirlo.
      const lib = r.dir && ['harness-repo.js', `${['repo', 'del', 'arnes'].join('-')}.js`]
        .map((n) => path.join(r.dir, 'scripts', 'lib', n)).find((p) => fs.existsSync(p));
      // El arnés está y no trae el criterio con ninguno de sus dos nombres: decide la carpeta, y se dice.
      // Sin este aviso, el camino caería callado.
      if (r.dir && !lib) process.stderr.write(`tycon: el arnés de ${r.dir} no trae scripts/lib/harness-repo.js (ni con su nombre de antes) — el portón decide por nombre de carpeta mientras tanto\n`);
      repoDelArnes = lib ? require(lib) : null;
      // carga pero no trae la función: tampoco se cae callado
      if (repoDelArnes && typeof repoDelArnes.esRutaDelArnes !== 'function') {
        process.stderr.write(`tycon: el criterio del arnés (${lib}) no trae esRutaDelArnes — el portón decide por nombre de carpeta mientras tanto\n`);
        repoDelArnes = null;
      }
    } catch (e) {
      // el criterio está y no carga: tampoco se cae callado
      process.stderr.write(`tycon: no pude cargar el criterio del arnés (${(e && e.code) || (e && e.message) || e}) — el portón decide por nombre de carpeta mientras tanto\n`);
      repoDelArnes = null;
    }
  }
  if (repoDelArnes) {
    try { return !!repoDelArnes.esRutaDelArnes(filePath); } catch (e) {
      // el criterio revienta: cae al respaldo y lo dice, una vez por proceso
      if (!criterioFallo) {
        criterioFallo = true;
        process.stderr.write(`tycon: el criterio del arnés falló (${(e && e.message) || e}) — el portón decide por nombre de carpeta mientras tanto\n`);
      }
    }
  }
  return gate.isHarnessPath(filePath);
}

// ¿La ruta es de un repo de producto? Con el mismo criterio: su remoto se lee y no es del arnés. Sin remoto, con uno que
// no se lee o sin el criterio, no se sabe, y quien pregunta decide como en el arnés (decisión 110 del dueño). Se juzga la
// ruta real (un enlace escribe donde apunta), y una que no existe tampoco se sabe: puede ser una variable sin resolver, y
// subir hasta la carpeta que existe la juzgaría por otra.
function isProductRepo(filePath) {
  let real;
  try { real = fs.realpathSync(String(filePath)); } catch (_) { return false; }
  if (repoDelArnes === undefined) isHarnessRepo(real);   // carga el criterio, una vez por proceso
  if (!repoDelArnes || typeof repoDelArnes.juzgarRuta !== 'function') return false;
  try { const j = repoDelArnes.juzgarRuta(real); return j.por === 'remoto' && !j.arnes; } catch (_) { return false; }
}

// ── repo ─────────────────────────────────────────────────────────────────────────────────────────

// Un descubrimiento que tira deja el resultado de siempre (sin repo, sin stories) y su motivo en `fallo`: acá no se
// escribe (no hay stateDir ni sesión); lo anota `evaluate`. Los otros que llaman no leen el campo.
const motivoDe = (e) => String((e && e.message) || e).split('\n')[0].slice(0, 200);

function repoContext(filePath) {
  let repoRoot = null;
  try {
    const { findRepoRoot } = require('./story-discovery.js');
    repoRoot = findRepoRoot(path.dirname(String(filePath)));
  } catch (e) {
    return { repoRoot: null, repoHasTycon: false, repoHasStories: false, discoveryPartial: false, fallo: `no pude buscar la raíz del repo (${motivoDe(e)})` };
  }
  if (!repoRoot) return { repoRoot: null, repoHasTycon: false, repoHasStories: false, discoveryPartial: false };

  let repoHasTycon = false;
  try { repoHasTycon = fs.statSync(path.join(repoRoot, '.tycon')).isDirectory(); } catch { repoHasTycon = false; }

  // Sin `.tycon/` recién ahí se paga el descubrimiento (cacheado 1h por repo). Un repo con `.md`
  // que declaran `story:`/`status:` pero ids fuera del patrón (`excluded`) TRABAJA con stories.
  let repoHasStories = false;
  let discoveryPartial = false;
  let fallo = null;
  if (!repoHasTycon) {
    try {
      const { discoverStories } = require('./story-discovery.js');
      const r = discoverStories(repoRoot, { budgetMs: DISCOVERY_BUDGET_MS });
      repoHasStories = (r.stories && r.stories.length > 0) || (r.excluded && r.excluded.length > 0);
      discoveryPartial = !!r.partial;
    } catch (e) { repoHasStories = false; fallo = `no pude buscar las historias del repo (${motivoDe(e)})`; }
  }
  return { repoRoot, repoHasTycon, repoHasStories, discoveryPartial, ...(fallo ? { fallo } : {}) };
}

/**
 * Kill-switch por repo, leído de lo COMMITEADO (HEAD), nunca del working tree: si apagarlo fuera un
 * Write a un yaml, el agente lo apagaría en un turno. Formato:
 *   pipeline:
 *     story_gate: false
 * `key`: la misma lectura sirve para otros frenos del bloque `pipeline:` —
 * `story_skill_gate` (freno de story-a-mano). Default: el del portón de carril.
 */
function gateEnabledForRepo(repoRoot, key = 'story_gate') {
  if (!repoRoot) return true;
  let yaml = '';
  try {
    yaml = require('./path-resolver.js').gitOrThrow(repoRoot, ['show', 'HEAD:.tycon/advisors.yaml'], { timeout: 3000, maxBuffer: 1024 * 1024 });
  } catch { return true; }
  const block = yaml.match(/^pipeline:\s*\n((?:[ \t]+.*\n?)*)/m);
  if (!block) return true;
  return !new RegExp(`^[ \\t]+${key}:\\s*false\\b`, 'm').test(block[1]);
}

// ── log ──────────────────────────────────────────────────────────────────────────────────────────

function appendLog(stateDir, fileName, sessionId, obj) {
  try {
    if (fileName === 'bypass.log') {
      require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'signature-log.js'))
        .appendEscape(stateDir, { ts: new Date().toISOString(), sessionId, ...obj }, { aviso: 'story-gate' });
      return;
    }
    fs.mkdirSync(stateDir, { recursive: true });
    fs.appendFileSync(
      path.join(stateDir, fileName),
      JSON.stringify({ ts: new Date().toISOString(), sessionId, ...obj }) + '\n',
      'utf8',
    );
  } catch { /* logging nunca rompe el gate */ }
}

// ── el grupo de la historia ──────────────────────────────────────────────────────────────────────

/** La raíz del repo de git de una carpeta (`git rev-parse --show-toplevel`), o null. */
function raizDeGit(dir) {
  try {
    return require('./path-resolver.js').gitOrThrow(dir, ['rev-parse', '--show-toplevel'], { timeout: 3000 }).trim() || null;
  } catch { return null; }
}
const realOMisma = (p) => { try { return fs.realpathSync.native(p); } catch (_) { return p; } };

/**
 * Las constancias de un repo, en disco: los archivos de `.tycon/`, `.github/` y `tasks/` (y de sus carpetas de primer
 * nivel) y los de cada carpeta de ejecución (`.advisors/pipeline-runs/<id>/`, también en una subcarpeta de primer nivel),
 * que el freno reconoce como constancia.
 */
function constanciasDelRepo(raiz) {
  const lista = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return []; } };
  const out = [];
  for (const d of ['.tycon', '.github', 'tasks']) {
    for (const e of lista(path.join(raiz, d))) {
      const p = path.join(raiz, d, e.name);
      if (e.isFile()) out.push(p);
      else if (e.isDirectory()) for (const f of lista(p)) if (f.isFile()) out.push(path.join(p, f.name));
    }
  }
  const corridas = [path.join(raiz, '.advisors', 'pipeline-runs'), ...lista(raiz)
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map((e) => path.join(raiz, e.name, '.advisors', 'pipeline-runs'))];
  for (const b of corridas) for (const e of lista(b)) if (e.isDirectory()) for (const f of lista(path.join(b, e.name))) if (f.isFile()) out.push(path.join(b, e.name, f.name));
  return out.filter((p) => gate.signedRecordKind(p) !== null);
}

/**
 * La constancia que es el mismo archivo que `abs` por un enlace duro (mismo `dev` e `ino`), en el repo de `abs` o en los
 * de `carpetas`; null si no hay. Sólo se busca si `abs` existe y tiene más de un nombre: un sistema de archivos sin enlaces
 * duros (FAT, exFAT) da `nlink` 1, y la regla no aplica.
 */
function constanciaDelMismoArchivo(abs, carpetas = []) {
  let st;
  try { st = fs.statSync(abs); } catch (_) { return null; }
  if (!st.isFile() || st.nlink < 2) return null;
  const raices = [...new Set([path.dirname(abs), ...carpetas].filter(Boolean).map((d) => raizDeGit(d)).filter(Boolean))];
  for (const r of raices) {
    for (const c of constanciasDelRepo(r)) {
      try {
        const sc = fs.statSync(c);
        if (sc.dev === st.dev && sc.ino === st.ino) return c;
      } catch (_) { /* se borró mientras se miraba */ }
    }
  }
  return null;
}

/**
 * ¿El archivo (de código, fuera del repo de la corrida) está en el grupo de la historia abierta? `{ estado, repoDelArchivo,
 * motivo }`, con `estado` 'adentro' (el repo de la historia o un hermano declarado), 'fuera', 'no-pude-saber' o
 * 'no-aplica' (un repo del arnés, fuera de git o que no trabaja con el arnés). El grupo lo lee el lector de
 * `repo-group.js`, de la rama principal del remoto y en los dos sentidos, una vez por edición y sin caché en archivo: una
 * caché que el agente pudiera escribir abriría el freno. `deps` reemplaza las lecturas en las pruebas.
 */
function grupoDelArchivo({ abs, real, marker, deps = {} }) {
  const esDelArnes = deps.esDelArnes || isHarnessRepo;
  const contexto = deps.repoContext || repoContext;
  const raiz = deps.raizDeGit || raizDeGit;
  const noSe = (motivo, repoDelArchivo = null) => ({ estado: 'no-pude-saber', repoDelArchivo, motivo });
  if (esDelArnes(abs)) return { estado: 'no-aplica' };
  // el repo del archivo, por su ruta real y sin el envoltorio que descarta el fallo
  let ctx;
  try { ctx = contexto(real || abs); } catch (e) { return noSe(`no pude buscar el repo del archivo (${motivoDe(e)})`); }
  if (ctx.fallo) return noSe(ctx.fallo, ctx.repoRoot || null);
  if (ctx.discoveryPartial) return noSe('la búsqueda de historias del repo se cortó por tiempo: no sé si trabaja con el arnés', ctx.repoRoot || null);
  if (!ctx.repoRoot || (!ctx.repoHasTycon && !ctx.repoHasStories)) return { estado: 'no-aplica', repoDelArchivo: ctx.repoRoot || null };
  const mismoRepo = (a, b) => !!a && !!b && gate.sameFile(realOMisma(a), realOMisma(b));
  // el repo donde vive el archivo de la historia cuenta como adentro (con el plan pendiente frena por el plan), si es
  // justo el repo del archivo: uno que contiene a otros (una carpeta personal versionada) no los abre. Una carpeta que
  // todavía no existe se lee desde la primera de arriba que sí
  let historiaSinLeer = null;
  if (marker.storyPath) {
    const historia = path.isAbsolute(String(marker.storyPath)) ? String(marker.storyPath) : path.resolve(marker.repoPath, String(marker.storyPath));
    let dir = path.dirname(historia);
    while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
    const delaHistoria = raiz(dir);
    if (!delaHistoria) historiaSinLeer = `no pude leer el repo de la historia (${historia})`;
    else if (mismoRepo(delaHistoria, ctx.repoRoot)) return { estado: 'adentro', repoDelArchivo: ctx.repoRoot };
  }
  let lector;
  try { lector = deps.lector || require('./repo-group.js'); } catch (e) { return noSe(`no pude cargar el lector del grupo (${motivoDe(e)})`, ctx.repoRoot); }
  try {
    // el checkout principal del repo del archivo: un worktree de un hermano cuenta como el hermano, y otro checkout del
    // repo de la corrida, como el repo de la corrida
    const principal = lector.checkoutPrincipal(ctx.repoRoot);
    if (!principal) return noSe(`no encuentro el checkout principal de ${ctx.repoRoot}`, ctx.repoRoot);
    if (mismoRepo(lector.checkoutPrincipal(marker.repoPath), principal)) return { estado: 'adentro', repoDelArchivo: ctx.repoRoot };
    const h = lector.hermanoDeEdicion(marker.repoPath, path.basename(principal));
    if (h && !h.problema && mismoRepo(h.raiz, principal)) return { estado: 'adentro', repoDelArchivo: ctx.repoRoot };
    // si el repo de la historia no se leyó, puede ser éste: no se sabe
    if (historiaSinLeer) return noSe(historiaSinLeer, ctx.repoRoot);
    if (!h || h.problema) {
      const motivo = (h && h.problema) || 'el lector del grupo no contestó';
      // no estar en el grupo, o estar de un solo lado, es fuera; lo demás (sin rama, sin repo, sin tiempo), no se sabe
      const fuera = !!(h && (h.fueraDelGrupo || /no declara|no hay \.tycon\//.test(h.problema)));
      return fuera ? { estado: 'fuera', repoDelArchivo: ctx.repoRoot, motivo } : noSe(motivo, ctx.repoRoot);
    }
    return { estado: 'fuera', repoDelArchivo: ctx.repoRoot, motivo: `${path.basename(principal)} no es el hermano declarado (${h.nombre})` };
  } catch (e) { return noSe(`el lector del grupo falló (${motivoDe(e)})`, ctx.repoRoot); }
}

/** El renglón de una decisión de la regla del grupo (warn, blocked o unknown); si no se puede escribir, lo dice. */
function anotarFueraDelGrupo(stateDir, sessionId, renglon) {
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.appendFileSync(path.join(stateDir, 'gates.log'), JSON.stringify({ ts: new Date().toISOString(), sessionId, name: 'story-gate', kind: 'story-out-of-group', ...renglon }) + '\n', 'utf8');
  } catch (e) {
    process.stderr.write(`tycon: no pude anotar en gates.log la edición fuera del grupo de la historia (${e.code || e.message}); la edición sigue\n`);
  }
}

// ── evaluate ─────────────────────────────────────────────────────────────────────────────────────

/**
 * @param {object} p
 * @param {string} p.filePath   archivo (absoluto o relativo a cwd)
 * @param {string} p.sessionId
 * @param {string} [p.cwd]
 * @param {string} [p.via]      'Edit'|'Write'|'Bash: <cmd recortado>' — sólo para el mensaje/log
 * @param {string} [p.stateDir] override para tests
 * @returns {{ verdict: {action, kind?, reason}, message: string|null, ctx: object }}
 */
/**
 * Los topes del camino corto que rigen: `{ delegado, maximo, origen }`. Es la ÚNICA lectura, para que el freno, el
 * guion y los mensajes no discrepen. Salen del perfil del equipo del árbol del arnés (`short_path`, sólo del perfil: ni
 * la máquina ni una variable los cambian). Si el lector no carga o el perfil del árbol no se puede leer, rigen los de
 * fábrica (5 y 8) y queda un renglón en gates.log; un valor que el lector rechaza cae a fábrica en esa clave y también
 * se anota. Nunca tira. `arnes`: otra raíz del árbol, para las pruebas.
 */
function topesDelCaminoCorto({ home, arnes, stateDir, sessionId } = {}) {
  const fabrica = { delegado: gate.DELEGATED_ADHOC_MAX_FILES, maximo: gate.DEFAULT_ADHOC_MAX_FILES, origen: 'fabrica' };
  const anotar = (reason) => { if (stateDir) appendLog(stateDir, 'gates.log', sessionId || null, { name: 'short-path-caps', status: 'unknown', reason }); };
  const rigen = `rigen ${fabrica.delegado} y ${fabrica.maximo}, los de fábrica`;
  let TC;
  try { TC = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'tycon-config.js')); } catch (e) {
    anotar(`no cargué el lector de configuración (${e.message}): ${rigen}`);
    return fabrica;
  }
  try {
    const c = TC.cargar({ ...(home ? { home } : {}), ...(arnes ? { arnes } : {}) });
    // sólo cuenta el perfil del ÁRBOL: una variable que apunta a otro perfil no puede llevar los topes a los de fábrica
    const delArbol = TC.perfilDelArbol(arnes || TC.RAIZ_ARNES).ruta;
    const roto = c.errores.find((e) => e.clave === null && delArbol && e.archivo === delArbol);
    if (roto) { anotar(`el perfil del equipo no se puede leer (${roto.motivo}): ${rigen}`); return fabrica; }
    const malas = c.errores.filter((e) => String(e.clave || '').startsWith('short_path'));
    const t = TC.caminoCorto(c);
    if (malas.length) anotar(`los topes del perfil tienen un problema (${malas.map((e) => `${e.clave}: ${e.motivo}`).join('; ')}): rigen ${t.delegado} y ${t.max_files.value}`);
    const deFabrica = t.coordinator_max_files.origin === 'sin-valor' && t.max_files.origin === 'sin-valor';
    return { delegado: t.delegado, maximo: t.max_files.value, origen: deFabrica ? 'fabrica' : 'perfil' };
  } catch (e) {
    anotar(`no pude leer los topes (${e.message}): ${rigen}`);
    return fabrica;
  }
}

/**
 * El carril con la lista de archivos que suma para el tope al editar: de implementación, que existen y dentro de un repo.
 * Sólo se filtra cuando la lista cruda ya llegó al cupo: por debajo no puede frenar, y así una edición no suma llamadas a git.
 * Si git no contesta, el archivo cuenta.
 */
function carrilQueCuenta(adhoc) {
  const files = adhoc && Array.isArray(adhoc.files) ? adhoc.files : [];
  if (files.length < gate.cupoDelCarril(adhoc)) return adhoc;
  return { ...adhoc, files: archivosQueSuman(files, adhoc) };
}

/**
 * Los archivos que suman para el tope: de implementación, que existen y dentro de un repo, salvo los de un laboratorio
 * (un `git init` de prueba en una carpeta temporal: el juez es `juezDeLaboratorios` de adhoc-base.js, el mismo que usa el
 * freno de guardar). `adhoc`: el camino corto (su carpeta y sus repos anotados); sin él, todo suma. `temporales`: otra
 * lista, para las pruebas.
 */
function archivosQueSuman(files, adhoc = null, { temporales = null } = {}) {
  const { isImplPath } = require('./atdd-order.js');
  const { ubicar, juezDeLaboratorios } = require('./adhoc-base.js');
  const esLaboratorio = adhoc ? juezDeLaboratorios(adhoc, { temporales }) : () => false;
  return files.filter((f) => {
    if (!path.isAbsolute(String(f)) || !gate.isCodeFile(f) || !fs.existsSync(f)) return false;
    const u = ubicar(f);
    if (u.fuera) return false;
    if (u.raiz && esLaboratorio(u.raiz)) return false;
    // relativa al repo: un repo que vive debajo de una carpeta `tests` no hace pruebas de todos sus archivos
    return isImplPath(u.raiz ? path.relative(u.raiz, fs.realpathSync(f)).replace(/\\/g, '/') : f);
  });
}

/**
 * La lista de la parte con la que la coordinadora aprobó el plan: `{ parte, lista, repoRoot }`, `{ problema }` o null.
 * Sale de la constancia de la revisión del plan, verificada contra su renglón de gates.log y contra la aprobación del
 * marcador; nunca del marcador ni de la historia de ahora. Si la revisión fue sin parte y la parte se anotó después con
 * el plan igual, la lista es la que la historia le declaraba al anotarla: la del renglón `plan-kept` de esa aprobación
 * (`set-batch`). Sin plan delegado, o con una parte que la constancia anota como inválida, null. Con una parte anotada y
 * la constancia que no se puede leer, o que no la trae ni hay ese renglón, `problema`: en duda, la implementación no
 * sigue.
 */
/**
 * La lista que `set-batch` anotó en gates.log al conservar la aprobación de la revisión (el renglón `plan-kept` de esta
 * sesión, esta historia, esta parte y esta aprobación, con su huella), o null. El último renglón que coincide manda.
 */
function listaAlAnotarLaParte(stateDir, sessionId, marker) {
  let texto;
  try { texto = fs.readFileSync(path.join(stateDir, 'gates.log'), 'utf8'); } catch (_) { return null; }
  const huella = require('./batch-scope.js').huellaDeLaLista;
  let lista = null;
  for (const l of texto.split('\n')) {
    if (!l.includes('"plan-kept"')) continue;
    let j;
    try { j = JSON.parse(l); } catch (_) { continue; }
    if (j.name !== 'plan-kept' || j.status !== 'ok' || j.sessionId !== sessionId || String(j.story) !== String(marker.storyId)) continue;
    if (j.batch !== marker.batch || !j.aprobacion || j.aprobacion !== (marker.planApproval && marker.planApproval.at)) continue;
    if (!Array.isArray(j.files) || !j.files.length || j.huella !== huella(j.files)) continue;
    lista = j.files.map(String);
  }
  return lista;
}

function listaDelPlanDelegado(stateDir, sessionId, marker) {
  const ap = marker && marker.storyId && marker.planApproval;
  if (!ap || ap.mode !== 'revision') return null;
  const conParte = (motivo) => (marker.batch ? { problema: `no pude leer la lista de la parte con la que se aprobó el plan (${motivo})` } : null);
  const lanzo = ap.revision && ap.revision.lanzo;
  if (!lanzo) return conParte('la aprobación no dice qué sesión lanzó la revisión');
  let pr;
  try { pr = require('./plan-review.js'); } catch (e) { return conParte(e.message); }
  // la constancia de la aprobación: la de la sesión de ahora o, en una corrida adoptada (`adopt-session`), la de la
  // sesión anterior, para la que se lanzó la revisión
  const leidas = pr.sesionesDeLaCorrida(sessionId, marker).map((d) => ({ d, r: pr.leerConstancia({ estado: stateDir, lanza: lanzo, destino: d }) }));
  const elegida = leidas.find((x) => x.r.ok && (!ap.revision.id || x.r.constancia.id === ap.revision.id)) || leidas.find((x) => x.r.ok || !x.r.ausente) || leidas[0];
  const { d: deQuien, r } = elegida;
  if (!r.ok) return conParte(r.ausente ? 'no está la constancia de la revisión' : r.motivo);
  // un registro ilegible frena también sin parte: no se puede confirmar la revisión con que se aprobó el plan
  const sinRegistro = [];
  if (!pr.tieneRenglon(stateDir, lanzo, deQuien, r.texto, sinRegistro)) {
    if (sinRegistro.length) return { problema: `no pude confirmar la revisión con que se aprobó el plan (${sinRegistro[0]})` };
    return conParte('la constancia no tiene su renglón en gates.log');
  }
  const c = r.constancia;
  if (ap.revision.id && c.id !== ap.revision.id) return conParte('la constancia no es la de la aprobación');
  // una parte que no vale (una historia sin `files:` por parte, por ejemplo) la revisión la midió con la historia entera:
  // no ata ninguna lista. Sin la parte en la constancia, o una válida sin su lista, con una parte anotada en la corrida,
  // es un problema que se dice
  if (c.parte && c.parte.valida === false) return null;
  const raiz = marker.repoPath || null;
  // la revisión fue sin parte: la lista que quedó al anotar la parte con el plan igual, la de esta aprobación
  if (!c.parte && marker.batch) {
    const k = listaAlAnotarLaParte(stateDir, sessionId, marker);
    if (k) return { parte: String(marker.batch), lista: k.map((f) => path.resolve(raiz || process.cwd(), f)), repoRoot: raiz };
  }
  if (!c.parte || !c.parte.valida || !Array.isArray(c.parte.files)) return conParte('la constancia no trae la parte con su lista');
  return { parte: c.parte.nombre, lista: c.parte.files.map((f) => path.resolve(raiz || process.cwd(), f)), repoRoot: raiz };
}

function evaluate({ filePath, sessionId, cwd, via, stateDir = DEFAULT_STATE_DIR, installedRoots, grupoDeps, toolInput }) {
  const abs = path.isAbsolute(String(filePath)) ? String(filePath) : path.resolve(cwd || process.cwd(), String(filePath));
  // Una ejecución abierta a la que le falta una pieza frena antes que nada: ni el carril, ni un ad-hoc, ni
  // `story_gate: false` la apagan (lib/open-runs.js). No poder preguntar no es estar sana: frena con el motivo.
  {
    const or = require('./open-runs.js');
    let p;
    // desde el directorio de trabajo y desde el archivo: con el cwd en la carpeta de arriba, la copia está en el repo del archivo
    try { p = or.perdida({ sid: sessionId, cwd: [cwd || process.cwd(), path.dirname(abs)] }); } catch (e) {
      p = { caso: 'ilegible', falta: `no pude revisar las piezas de la ejecución (${e.message})`, sesion: String(sessionId) };
    }
    if (p) {
      const verdict = { action: 'block', kind: 'ejecucion-perdida', reason: `ejecución perdida (${p.caso}): ${p.falta}` };
      appendLog(stateDir, 'gates.log', sessionId, { name: 'story-gate', status: 'blocked', kind: verdict.kind, file: abs, via: via || null, story: p.story, reason: verdict.reason });
      return { verdict, message: or.cartel(p), ctx: { filePath: abs, perdida: p, via } };
    }
  }
  // el carril de la sesión: primero la toma por la cadena, una vez, y después el que contiene el archivo. Con dos
  // carriles y un archivo de ninguno, se evalúa contra cada uno y gana el más estricto: si la lista de cualquiera lo
  // frena, frena (@story-10.34 B4)
  tomarAntesDeLeer(stateDir, sessionId);
  const elegido = carrilDeLaSesion(stateDir, sessionId, { archivo: abs });
  const numeros = !elegido ? [] : elegido.problema ? carrilesQueLleva(stateDir, sessionId).carriles.map((c) => c.numero) : [elegido.numero];
  // un carril de la sesión que no se lee y podría ser el de este archivo: se decide con cada legible y sin carril, y lo
  // que frenaría frena nombrando el ilegible (sin leerlo no se sabe si lo abre: «fuera de la lista» de otro confunde)
  const conIlegible = Boolean(elegido && elegido.ilegibles);
  let res = null;
  for (const numero of [...numeros, ...(conIlegible || !numeros.length ? [null] : [])]) {
    res = evaluarConCarril({ abs, numero, sessionId, cwd, via, stateDir, installedRoots, grupoDeps, toolInput });
    if (res.verdict.action !== 'block') continue;
    return conIlegible ? conElIlegible(res, elegido, { abs, via, sessionId, stateDir }) : res;
  }
  return res;
}

// los tipos del freno que dependen del carril: con un ilegible, su cartel engaña («fuera de la lista» de otro, «sin
// carril» cuando quizás hay uno) y se reemplaza por el del ilegible
const FRENOS_DEL_CARRIL = new Set(['no-lane', 'no-lane-high-risk', 'adhoc-cap', 'adhoc-out-of-list', 'adhoc-high-risk', 'adhoc-sensitive']);

/**
 * El freno `res` con un carril de la sesión que no se lee: el tipo queda el mismo (quien lo mira decide igual que sin el
 * ilegible); el motivo y el cartel nombran el ilegible. Un freno del carril cambia su cartel por el del ilegible; otro
 * conserva el suyo y le suma el ilegible. Lo que no se leyó queda en gates.log como «no pude mirar», sin contar otro freno.
 */
function conElIlegible(res, elegido, { abs, via, sessionId, stateDir }) {
  const delCarril = FRENOS_DEL_CARRIL.has(res.verdict.kind);
  const verdict = { ...res.verdict, reason: delCarril ? elegido.problema : `${res.verdict.reason || ''}; además, ${elegido.problema}` };
  const message = delCarril ? `🔒 CAMINO CORTO: ${elegido.problema}.` : `${res.message || ''}\n  Además: ${elegido.problema}.`;
  appendLog(stateDir, 'gates.log', sessionId, { name: 'story-gate', status: 'unknown', kind: res.verdict.kind, file: abs, via: via || null, ilegibles: elegido.ilegibles, reason: elegido.problema });
  return { ...res, verdict, message, ctx: { ...(res.ctx || {}), ilegibles: elegido.ilegibles } };
}

/** El portón para el archivo `abs` con el carril de `numero` (o sin carril, con null). */
function evaluarConCarril({ abs, numero, sessionId, cwd, via, stateDir, installedRoots, grupoDeps, toolInput }) {
  // repoContext se llama hasta tres veces: lo que no pudo mirar queda en UN renglón de gates.log por llamada a evaluate
  const fallos = new Set();
  const contextoDelRepo = (p) => {
    const { fallo, ...r } = repoContext(p);
    if (fallo) fallos.add(fallo);
    return r;
  };
  const anotarFallos = () => {
    if (fallos.size) appendLog(stateDir, 'gates.log', sessionId, { name: 'story-gate', status: 'unknown', file: abs, via: via || null, reason: [...fallos].join('; ') });
  };
  const roots = Array.isArray(installedRoots) ? installedRoots : defaultInstalledRoots();
  // un enlace duro a una constancia del repo es la constancia: se mira como su ruta real
  const realFilePath = constanciaDelMismoArchivo(abs, [cwd || process.cwd()]) || installedTree.realPath(abs);
  const realStateDir = installedTree.realPath(stateDir);
  const marker = readMarker(stateDir, sessionId);
  const declarado = numero ? carrilVigente(stateDir, numero) : null;
  const firma = firmaDelAdhoc(stateDir, numero || sessionId, declarado);
  // un carril sin un número que se pueda leer se mide con el tope de la organización, no con el de fábrica: se lee sólo
  // en ese caso, así una edición común no paga la lectura
  const conCupo = firma.ok && declarado && gate.cupoDelCarril(declarado, null) === null
    ? { ...declarado, maxFiles: topesDelCaminoCorto({ stateDir, sessionId }).maximo } : declarado;
  const adhoc = firma.ok ? carrilQueCuenta(conCupo) : null;
  // una declaración sin firma reconocida no abre, y el bloqueo dice por qué (no es lo mismo que no haber declarado)
  const adhocSinFirma = declarado && !firma.ok ? firma.motivo : null;

  // Camino barato primero: state-dir / no-código / marker no necesitan mirar el repo. Se arranca
  // suponiendo que NO es un repo del harness: si así ya pasa, pasa y no se pagó ningún git. Sólo si
  // bloquearía (y no es el state-dir, que bloquea siempre) se lee el remoto — y `isHarness` viaja
  // SIEMPRE como booleano: si no, la lógica pura caería al respaldo por carpeta, que es el agujero.
  // Un carril delegado (o de una pestaña sin permisos) mira lo sensible y el riesgo alto con la raíz REAL del repo del
  // archivo: con la raíz supuesta de abajo ninguna ruta quedaba adentro y esos frenos no se disparaban.
  let adhocRepoRoot = null;
  let riesgoAlto = null;
  let suspendido = null;
  let delArnes = false;
  if (adhoc && (adhoc.via === 'delegacion' || adhoc.via === 'avisado')) {
    adhocRepoRoot = contextoDelRepo(abs).repoRoot;
    if (adhoc.via === 'delegacion') {
      // sin raíz, igual las reglas que miran la ruta (`.sql`, `auth/`); la ruta real también cuenta (un enlace)
      try { riesgoAlto = riesgoDeLaRutaYSuReal(abs, adhocRepoRoot); } catch (e) {
        riesgoAlto = { value: true, rule: 'no-pude-saber', reason: `no pude saber: no pude calcular el riesgo (${e.message})` };
      }
      // en los repos del arnés, lo sensible y lo de riesgo alto que nombra su lista lo escribe con la medida con la que se
      // abrió, rija o no la suspensión (adhoc-list.js `delegadoEnElArnes`, decisión 98)
      delArnes = require('./adhoc-list.js').delegadoEnElArnes({ carril: adhoc, filePath: abs, real: realFilePath, repoRoot: adhocRepoRoot, riesgo: riesgoAlto });
      // con el modo suspendido del perfil en el repo, el riesgo alto de los controles o del instalador lo escribe también
      // el carril delegado, y lo sensible que la suspensión cubre también (adhoc-list.js `sensibleFueraDeLaSuspension`)
      suspendido = suspensionDelCarrilDelegado(abs, adhocRepoRoot, riesgoAlto);
      if ((delArnes || suspendido) && riesgoAlto && riesgoAlto.value) riesgoAlto = null;
    }
  }
  // la lista del camino corto se compara con la raíz real del repo del archivo, y la del carril de una persona se apaga
  // con el portón del repo (la del delegado, no)
  let listGateEnabled = true;
  if (adhoc && Array.isArray(adhoc.allowedFiles)) {
    if (!adhocRepoRoot) adhocRepoRoot = contextoDelRepo(abs).repoRoot;
    listGateEnabled = gateEnabledForRepo(adhocRepoRoot);
  }
  // con el plan de una parte aprobado por delegación, la lista congelada al aprobar (de la constancia, no del marcador)
  const batchList = listaDelPlanDelegado(stateDir, sessionId, marker);
  // con una historia abierta, el grupo se mira sólo para el código que no está en el repo de la corrida: adentro no corre
  // ningún git de más. Sin el repo de la corrida en el marcador, la regla no aplica y queda anotado
  let grupo = null;
  const conHistoria = marker && marker.storyId && gate.isCodeFile(abs);
  if (conHistoria && !marker.repoPath) {
    anotarFueraDelGrupo(stateDir, sessionId, { status: 'unknown', story: marker.storyId, repoPath: null, file: abs, repoDelArchivo: null,
      modo: gate.MODO_FUERA_DEL_GRUPO, motivo: 'el marcador no dice el repo de la corrida' });
  } else if (conHistoria && !isInside(installedTree.realPath(marker.repoPath), realFilePath)) {
    // por la ruta real: un enlace dentro del repo de la corrida que lleva a otro repo no lo vuelve del repo de la corrida
    grupo = grupoDelArchivo({ abs, real: realFilePath, marker, deps: grupoDeps || {} });
  }
  // la acción extra «frena si falla» de antes de Programar que no salió bien (lib/extra-actions.js): del resumen del modo
  // en el marcador y de `extra-actions.json` de la carpeta de la ejecución, sin git. Sin modo, nada, como hoy
  let extraActionStop = null;
  if (conHistoria && marker.workMode && marker.workMode.acciones) {
    try {
      if (require('./run-facts.js').isPending(marker, 'implement')) extraActionStop = require('./extra-actions.js').pendingStop({ marker, paso: 'implement', momento: 'before' });
    } catch (e) { extraActionStop = { ref: null, nombre: '(no pude leerla)', motivo: `no pude leer las acciones extra (${String(e.message).split('\n')[0]})` }; }
  }
  // lo aprobado en «Aprobar el plan» contra el plan y la maqueta de ahora (plan-review.js), con lo que cambió en palabras.
  // No poder compararlo no es que esté igual: frena con el motivo
  let planNotice = null;
  if (conHistoria) {
    try {
      const PR = require('./plan-review.js');
      const change = PR.approvedPlanChange(marker);
      if (change) planNotice = PR.approvedPlanNotice(change);
      if (change && change.plan !== 'not-recorded') planNotice.push('Si el cambio sobra, o el archivo se perdió, volvé a lo aprobado antes de correr `next`: sin cambios, la aprobación vale.');
    } catch (e) { planNotice = [`No pude comparar el plan con el que se aprobó (${String((e && e.message) || e).split('\n')[0]}).`]; }
  }
  // sin camino rápido ni historia, la regla del camino corto para la ruta (sólo en el repo del arnés da algo)
  const controlGrave = !adhoc && !(marker && marker.storyId) ? controlGraveSinCarril(abs) : null;
  // el camino corto en un modo que trae plan: el código espera su aprobación (lib/storyless-plan.js). Sólo con código,
  // sin historia abierta y con un carril firmado; sin modo con plan, null y nada cambia
  const storylessPlan = adhoc && !(marker && marker.storyId) && gate.isCodeFile(abs)
    ? require('./storyless-plan.js').frenoDeEdicion({ stateDir, numero: numero || sessionId, adhoc, abs }) : null;
  const hipotetico = (isHarness) => gate.computeStoryGate({
    filePath: abs, stateDir, homeDir: os.homedir(), repoRoot: '/__unknown__', repoHasTycon: true, repoHasStories: true,
    marker, adhoc, isHarness, realFilePath, installedRoots: roots, realStateDir, adhocRepoRoot, riesgoAlto, listGateEnabled, batchList, grupo,
    extraActionStop, controlGrave, storylessPlan, planNotice, ...(delArnes ? { sensitiveCheck: () => false } : suspendido ? { sensitiveCheck: (rel) => require('./adhoc-list.js').sensibleFueraDeLaSuspension(rel, adhocRepoRoot) } : {}),
  });
  let pre = hipotetico(false);
  let esDelArnes = false;
  if (pre.action === 'block' && pre.kind !== 'state-dir' && pre.kind !== 'installed-tree' && pre.kind !== 'control-approvals' && pre.kind !== 'git-config' && isHarnessRepo(abs)) { esDelArnes = true; pre = hipotetico(true); }
  // Si con un repo "hipotéticamente bajo el arnés" ya pasa, pasa (no-código, harness, marker OK, ad-hoc OK).
  // Si bloquea por state-dir, installed-tree o plan, bloquea sin mirar el repo. Sólo no-lane, no-lane-high-risk y
  // adhoc-cap dependen del repo: el interruptor commiteado del repo (`story_gate: false`) los apaga, y el registro
  // queda con la raíz del repo
  let repo = { repoRoot: null, repoHasTycon: false, repoHasStories: false, discoveryPartial: false };
  let verdict = pre;
  if (pre.action === 'block' && (pre.kind === 'no-lane' || pre.kind === 'no-lane-high-risk' || pre.kind === 'adhoc-cap')) {
    repo = contextoDelRepo(abs);
    // el tope en un repo del arnés se reevalúa como tal: con `isHarness: false`, un clon sin `.tycon/` dejaría pasar.
    // La regla del camino corto viaja igual: sin ella, la segunda cuenta caería en la regla de código y pasaría
    verdict = gate.computeStoryGate({
      filePath: abs, stateDir, homeDir: os.homedir(), ...repo, marker, adhoc, isHarness: esDelArnes,
      realFilePath, installedRoots: roots, realStateDir, adhocRepoRoot, listGateEnabled, batchList, grupo, extraActionStop, controlGrave, storylessPlan,
      ...(delArnes ? { sensitiveCheck: () => false } : {}), gateEnabled: gateEnabledForRepo(repo.repoRoot),
    });
  }

  anotarFallos();
  const ctx = { filePath: abs, marker, adhoc, repo, via, numero };
  // el choque de un merge en las exenciones en vivo se cierra con la unión de los renglones firmados de las dos puntas,
  // y con nada más (T-508): lib/waiver-merge-union.js. `toolInput`: la entrada de la herramienta, para saber qué deja
  if (verdict.action === 'block' && verdict.kind === 'runtime-waivers' && toolInput && typeof toolInput === 'object') {
    let u;
    try { u = require('./waiver-merge-union.js').cierraElMergeConLaUnion({ abs, tool: via, entrada: toolInput }); } catch (e) { u = { ok: false, motivo: e.message }; }
    if (u.ok) {
      appendLog(stateDir, 'gates.log', sessionId, { repoPath: u.repo, name: 'story-gate', status: 'passed', kind: 'runtime-waivers-merge-union', file: abs, via: via || null,
        reason: 'cierra el choque de un merge con la unión de los renglones firmados de las dos puntas' });
      return { verdict: { action: 'pass', kind: 'runtime-waivers-merge-union', reason: 'la unión de las dos puntas de un merge' }, message: null, ctx };
    }
    // el porqué va en el mensaje sólo si había un choque que cerrar
    if (u.motivo && !/^no hay un merge en curso|^no es el archivo/.test(u.motivo)) verdict = { ...verdict, union: u.motivo };
  }
  // la regla del grupo deja su renglón en aviso y en freno: con eso se decide cuándo pasa a frenar
  const delGrupo = verdict.aviso || (verdict.kind === 'story-out-of-group' ? verdict : null);
  if (delGrupo) {
    anotarFueraDelGrupo(stateDir, sessionId, { status: verdict.action === 'block' ? 'blocked' : 'warn', story: marker.storyId, repoPath: marker.repoPath,
      file: abs, via: via || null, repoDelArchivo: delGrupo.repoDelArchivo || null, modo: verdict.action === 'block' ? 'freno' : 'aviso', motivo: delGrupo.motivo || null });
  }
  if (verdict.action !== 'block') {
    // Pasó porque el repo "no trabaja con el arnés" pero el escaneo fue PARCIAL (sin .tycon/, bajo carga):
    // que no sea silencioso — queda medido en gates.log como `unknown`.
    if (repo.discoveryPartial && !repo.repoHasTycon && !repo.repoHasStories) {
      appendLog(stateDir, 'gates.log', sessionId, { repoPath: repo.repoRoot || null, name: 'story-gate', status: 'unknown', file: abs, via: via || null, reason: 'escaneo de stories parcial (presupuesto agotado) — el repo podría trabajar con stories' });
    }
    return { verdict, message: null, ctx };
  }

  const noLeidos = [];
  const otherMarkers = verdict.kind === 'no-lane' ? listOtherMarkers(stateDir, sessionId, abs, noLeidos) : [];
  // repoPath: namespace por repo — misma key que marker.js. La regla del grupo ya dejó su renglón
  // (lo grave sin carril no pasa por contextoDelRepo: su raíz la trae el veredicto, T-1313)
  if (verdict.kind !== 'story-out-of-group') appendLog(stateDir, 'gates.log', sessionId, {
    repoPath: repo.repoRoot || (verdict.kind === 'no-lane-high-risk' ? verdict.repo : null) || null,
    name: 'story-gate', status: 'blocked', kind: verdict.kind, file: abs, via: via || null,
    story: marker ? marker.storyId : null, reason: verdict.reason, ...(adhocSinFirma ? { adhocSinFirma } : {}),
  });
  const delCaminoCorto = ['adhoc-high-risk', 'adhoc-cap', 'adhoc-out-of-list'].includes(verdict.kind);
  // con más de un carril en la sesión, el comando que amplía el carril nombra la copia del que frenó (@story-10.34 B4)
  const repoDelCarril = delCaminoCorto && numero && adhoc && carrilesQueLleva(stateDir, sessionId).carriles.length > 1
    ? (adhoc.cwd || (copiaPrincipal(adhoc) || {}).real || null) : null;
  let message = gate.blockMessage(verdict, { filePath: abs, repoRoot: repo.repoRoot, marker, otherMarkers, via, repoDelCarril,
    // los mensajes del camino corto con dos perfiles: en un producto hablan de vos y no nombran la delegación
    harness: delCaminoCorto ? isHarnessRepo(abs) : true,
    // el mensaje sin carril nombra el tope de la organización: se lee sólo cuando frena por eso
    ...(verdict.kind === 'no-lane' ? { topes: topesDelCaminoCorto({ stateDir, sessionId }) } : {}) });
  if (noLeidos.length) {
    message += `\n\n  ⚠️ No pude leer ${noLeidos.join(' · ')}: puede haber otra ejecución en este repo que no veo para retomar.`;
  }
  if (adhocSinFirma && (verdict.kind === 'no-lane' || verdict.kind === 'no-lane-high-risk')) {
    message += `\n\n  ⚠️ Hay una declaración del arreglo rápido para esta sesión, pero sin su firma: ${adhocSinFirma}. No abre el\n`
      + '     portón. Si la persona quiere el arreglo rápido, se vuelve a declarar con `marker.js adhoc set`, que ella aprueba en la ventana.';
  }
  return { verdict, message, ctx: { ...ctx, otherMarkers } };
}

module.exports = {
  DEFAULT_STATE_DIR, STALE_HOURS, WAIT_TURN_MAX_MS,
  waitingTurn, savePruned, readPruned, readMarker, readAdhoc, adhocFirmado, quienManda, esRepoDelCarril, writeAdhoc, anotarPaseLanzado, recordAdhocFile, anotarRutaDelCarril, archivosQueSuman, adhocPath, listOtherMarkers,
  repoContext, gateEnabledForRepo, appendLog, evaluate, grupoDelArchivo, isHarnessRepo, isProductRepo, defaultInstalledRoots, installedCommit, topesDelCaminoCorto,
  listaDelPlanDelegado, constanciaDelMismoArchivo, controlGraveSinCarril, primeraGraveSinCarril, rutasDondePuedeCaer, nombresQueLleganDelComando, anotarLlegadas, conMayusculasDelDisco,
  // el almacén del camino corto (@story-10.34 B4)
  sesionDelNumero, archivoDelCarril, carpetaDelPase, carpetasQueVigilar, borrarCarril, carrilVigente, carrilesQueLleva, todosLosCarriles,
  carrilDeLaSesion, carrilDeLaCopia, numeroLibre, copiasDelCarril, copiaPrincipal, carrilContiene, losQueContienen, huellaDeCopia, SEPARADOR_DE_COPIA,
  // sólo para las pruebas: lo que contesta la firma del camino corto cuando el registro no se lee (registry-folder.test.js)
  __test: { firmaDelAdhoc },
};
