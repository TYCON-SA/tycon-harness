#!/usr/bin/env node
'use strict';
/**
 * canonical-path.js — ¿el arnés está donde el resto del arnés cree que está? Y el enlace que lo dice.
 *
 * ── EL PROBLEMA ───────────────────────────────────────────────────────────────────────────────
 * Con los proyectos fuera de la carpeta canónica, la ruta del clon puede estar ESCRITA en muchos lugares —la línea de
 * arranque, los procedimientos de revisores que leen las guías de ahí, la ruta por defecto del pipeline, la lista de
 * lo que los revisores pueden leer bajo el banco—. Si el clon vive en otro lado NADA falla: los hooks se resuelven
 * solos desde donde está el script (por eso todo "anda"), pero los revisores no encuentran las guías
 * que su procedimiento les manda leer. Degrada en silencio, que es el modo de falla que este arnés
 * existe para cazar.
 *
 * ── EL ENLACE ─────────────────────────────────────────────────────────────────────────────────
 * Un prompt no puede leer una variable, pero sí una ruta estable. La forma de nombrar al
 * arnés en prosa es un enlace en la carpeta de Claude Code (el lugar, `placePath` de tycon-home.js; el mismo recurso que sus `agents`,
 * que es un enlace a agent-skills), y el clon puede vivir en cualquier carpeta. Este archivo lo cuida:
 *   · `asegurarEnlace()` lo crea si falta y lo repara si está colgado (o si apunta a algo que no es un
 *     clon del arnés). Si apunta a OTRO clon válido —existe y tiene `scripts/install-tycon-hooks.sh`—
 *     NO lo mueve: lo dice y nombra `--link <ruta>`, la única forma de re-apuntarlo. Razón: el equipo
 *     trabaja desde clones descartables; un enlace robado por un instalador corrido desde el scratchpad
 *     queda colgado al borrarlo, y este aviso dejaría de sonar justo ahí. Una carpeta real en ese lugar
 *     no se pisa nunca. Los dos instaladores lo llaman (`--ensure-link`, respeta `--check`).
 *   · `aviso()` compara el clon donde vive este archivo con el destino REAL del enlace y, si no
 *     coinciden —o el enlace falta, está colgado o es una carpeta—, lo DICE por stdout (el instalador
 *     lo llama en cada arranque). Nunca frena y sale 0 siempre: es un aviso, y un aviso que rompe el
 *     arranque se apaga. Callado si coinciden · hay `TYCON_GUIDES_DIR` (la salida explícita; cubre
 *     pipeline y scripts, NO a los revisores, que leen por el enlace) · `TYCON_NO_CANONICAL_PATH=1`.
 *
 * Windows: se crea un JUNCTION (`fs.symlinkSync(…, 'junction')`): un symlink de directorio pide modo
 * desarrollador o admin y el junction no. `install-tycon-hooks.ps1` lo llama igual que el `.sh`. En el
 * Mac del autor no hay `pwsh` ni Windows: ese camino está verificado sólo por lectura — probarlo en
 * una máquina Windows es una deuda declarada.
 *
 * ── EL LUGAR Y EL NOMBRE VIEJO ──────────────────────────────────────────────────────────────────────────────
 * El LUGAR del arnés es `placePath` de tycon-home.js (con el nombre del repo público; la constante vive en
 * scripts/setup/harness/place.js) y el nombre viejo (el del repo interno, `LEGACY_PLACE_NAME`) se retira.
 * `--ensure-link` aplica la REGLA DE NACIMIENTO (`ensurePlace`), bajo un candado propio (`place.lock` de la
 * carpeta del estado) y siempre en el mismo orden, primero el lugar y después el retiro del viejo:
 *   · una carpeta real que es un clon, en cualquiera de los dos nombres, nunca se re-apunta ni se borra;
 *   · el destino de nacimiento es, en orden: a donde resuelve el nombre viejo (si es un clon); el `tree` del estado del
 *     mecanismo (o `--prefer <dir>`); recién entonces el clon que corre. Un clon descartable que corre primero no se
 *     queda con el nombre mientras el viejo o el estado digan otra cosa;
 *   · el nombre viejo ya no se crea, no se repara ni se re-apunta. Si es un ENLACE que lleva al lugar (o al mismo clon) y
 *     lo registrado con él en la máquina son sólo permisos de settings.json, se retira: los permisos pasan al lugar (con
 *     respaldo) y el enlace se saca con un `unlink`, nunca un borrado recursivo; queda anotado en
 *     legacy-place-retired.json de la carpeta del estado (lo dice doctor). Cualquier otro viejo queda y lo dice doctor.
 * La matriz entera (siete estados por nombre) está en `ensurePlace`. `--link <ruta>`
 * re-apunta el lugar creando antes el enlace nuevo con un nombre temporal y cambiándolo recién después.
 * Después del lugar, `--ensure-link` retira con la misma regla los otros dos lugares viejos de una máquina mudada (la
 * carpeta del estado de siempre y la configuración vieja): ver «LOS OTROS DOS LUGARES VIEJOS» más abajo. `--check`
 * dice lo que haría y `--keep-legacy` (la mudanza) no retira nada.
 *
 * Uso: node scripts/lib/canonical-path.js [--clone <ruta>] [--canonical <ruta>] [--home <ruta>]   → el aviso (o nada)
 *      node scripts/lib/canonical-path.js --ensure-link [--clone <dir>] [--check] [--link <ruta>] [--prefer <dir>] [--home <ruta>] [--keep-legacy]
 *        (sale 0 siempre, salvo un --link que no se puede cumplir —no es un clon, o el lugar es una carpeta real—: 2)
 *      node scripts/lib/canonical-path.js --ensure-repo-links --clone <dir> [--home <dir>] [--check] [--only agent-skills|entries]
 *        (los enlaces del repo único: ver «LOS ENLACES DEL REPO ÚNICO» más abajo; sale 0 siempre, 2 sólo por uso)
 *      node scripts/lib/canonical-path.js --place-pieces [--home <dir>]
 *        («link<TAB>ruta<TAB>id» por cada nombre del lugar que es un enlace; sale 0 siempre)
 *      node scripts/lib/canonical-path.js --separate-skills-clone [--clone <dir>] [--home <dir>]
 *        (la ruta del clon aparte de agent-skills si la máquina está en la transición, o nada; sale 0 siempre)
 *      node scripts/lib/canonical-path.js --selftest
 */
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const os = require('os');
const path = require('path');
// La carpeta del estado la sabe scripts/setup/harness/tycon-home.js. Se carga SI ESTÁ, por su ruta: este
// archivo viaja suelto (al banco, a laboratorios de pruebas); ahí vale la ruta de siempre, que es la misma (T5 de
// scripts/tests/tycon-home.test.js). Si está y no carga, tira.
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();
const { readEnv, aliasArgv } = require('./legacy-names.js');

// El nombre del lugar del arnés vive en scripts/setup/harness/place.js. Se carga la primera vez que se usa:
// muchas pruebas y guiones copian scripts/lib/ suelta a un árbol de juguete y sólo preguntan `isSingleRepo()` (lo hace
// skills-dir.js, la vecina): esa pregunta no necesita el nombre y no tiene por qué romperse sin scripts/setup/.
let placeModule = null;
const PLACE = () => placeModule || (placeModule = require('../setup/harness/place.js'));
// las rutas de la máquina las sabe scripts/setup/harness/tycon-home.js, que también se pide cuando hace falta
const tyconHome = () => require('../setup/harness/tycon-home.js');

const RAIZ = path.resolve(__dirname, '..', '..');

function real(p) { try { return fs.realpathSync(p); } catch (_) { return null; } }
/**
 * La regla de rutas de la skill del pipeline (path-resolver.js: en Windows y en Mac sin mayúsculas, los acentos en una
 * sola forma, en Windows las tres formas de la misma ruta). Se carga al preguntar. En un árbol sin la skill (un clon de
 * antes del corte, o las pruebas que copian este archivo suelto) queda la regla de main. Sólo la pieza que falta lleva a
 * eso: un módulo que falta adentro de ella, u otra falla, sigue saliendo.
 */
let resolvedor;
function reglaDeRutas() {
  if (resolvedor === undefined) {
    try { resolvedor = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'path-resolver.js')); } catch (e) {
      if (!e || e.code !== 'MODULE_NOT_FOUND' || !String(e.message).split('\n')[0].includes('path-resolver.js')) throw e;
      resolvedor = null;
    }
  }
  return resolvedor;
}
const sinMayusculasDeMain = () => process.platform === 'win32' || process.platform === 'darwin';
/** Dos rutas son la misma. Sin la regla: en Windows y en Mac, sin mayúsculas. */
function samePath(a, b) {
  const r = reglaDeRutas();
  if (r) return r.samePath(a, b);
  return !!a && !!b && (a === b || (sinMayusculasDeMain() && a.toLowerCase() === b.toLowerCase()));
}
/**
 * `p` está adentro de `root`, o es `root` (con `estricto`, la raíz misma no cuenta). Sin la regla, la comparación de
 * main: letra por letra, salvo donde main ya no distinguía mayúsculas en Windows y en Mac (`sinMayusculas`).
 */
function adentro(p, root, { estricto = false, sinMayusculas = false } = {}) {
  if (!p || !root) return false;
  const r = reglaDeRutas();
  if (r) return r.isInside(p, root) && !(estricto && r.samePath(p, root));
  const [x, y] = sinMayusculas && sinMayusculasDeMain() ? [p.toLowerCase(), root.toLowerCase()] : [p, root];
  return (!estricto && x === y) || x.startsWith(y + path.sep);
}
function rutaEnlace(home) { return PLACE().placePath(home); }
/** «Clon válido del arnés» = existe y tiene el instalador. */
function esClonDelArnes(dir) { return !!dir && fs.existsSync(path.join(dir, 'scripts', 'install-tycon-hooks.sh')); }

/** @returns {{ruta:string, estado:'falta'|'colgado'|'enlace'|'carpeta'|'archivo', destino:string|null, destinoReal:string|null}} */
function estadoEnlace({ home, enlace } = {}) {
  const ruta = enlace || rutaEnlace(home);
  let st;
  try { st = fs.lstatSync(ruta); } catch (_) { return { ruta, estado: 'falta', destino: null, destinoReal: null }; }
  if (!st.isSymbolicLink()) return { ruta, estado: st.isDirectory() ? 'carpeta' : 'archivo', destino: null, destinoReal: null };
  let destino = null;
  try { destino = fs.readlinkSync(ruta); } catch (_) { destino = null; }
  const destinoReal = real(ruta);
  return { ruta, estado: destinoReal ? 'enlace' : 'colgado', destino, destinoReal };
}

function borrarEnlace(ruta) {
  try { fs.unlinkSync(ruta); return; } catch (_) { /* en Windows un junction se borra como carpeta */ }
  fs.rmdirSync(ruta);
}
function crearEnlace(destino, ruta) {
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  fs.symlinkSync(destino, ruta, process.platform === 'win32' ? 'junction' : 'dir');
}

/**
 * Crea / repara / respeta el enlace. Nunca tira por el estado del disco: devuelve qué hizo (o qué haría,
 * con `check`) y un mensaje para la persona.
 * @returns {{accion:'created'|'repaired'|'unchanged'|'other-clone'|'real-folder'|'repointed'|'invalid'|'error', mensaje:string, ruta:string, destino:string|null, escribio:boolean}}
 * (los valores de `accion` no salen del proceso: el instalador lee sólo el mensaje y el código de salida)
 */
function asegurarEnlace(opts = {}) {
  // el lugar del arnés (sin `enlace` ni `destino`): la regla de nacimiento. Los enlaces del repo único
  // siguen por `asegurarEnlaceInterno`, con su criterio de siempre
  if (!opts.enlace && !opts.destino) return ensurePlace(opts);
  try { return asegurarEnlaceInterno(opts); }
  catch (e) {
    // Un enlace que no se pudo crear/borrar (permisos, una carpeta de Claude Code que es archivo, disco de sólo lectura) se DICE y
    // el instalador sigue registrando hooks: un aviso que rompe el arranque se apaga.
    const ruta = (opts.enlace || rutaEnlace(opts.home));
    return { accion: 'error', mensaje: `⚠️ tycon: no pude crear/reparar el enlace ${ruta} (${e && e.message}). Los revisores nombran al arnés por ese enlace: arreglalo a mano o volvé a correr el instalador`, ruta, destino: null, escribio: false };
  }
}
// `destino` y `esValido` son para los enlaces del repo único, que apuntan ADENTRO del clon y tienen
// cada uno su criterio de «válido»; sin ellos vale lo de siempre: el destino es el clon y válido es «clon del arnés».
function asegurarEnlaceInterno({ clon, home, enlace, check = false, forzar = null, destino = null, esValido = esClonDelArnes } = {}) {
  const c = destino ? (real(destino) || path.resolve(destino)) : (real(clon || RAIZ) || path.resolve(clon || RAIZ));
  const e = estadoEnlace({ home, enlace });
  const pref = check ? '(--check) ' : '';
  const res = (accion, mensaje, destino, escribio) => ({ accion, mensaje: `${pref}${mensaje}`, ruta: e.ruta, destino, escribio: !!escribio });

  if (forzar) {
    const f = real(forzar);
    if (!esClonDelArnes(f)) {
      return res('invalid', `✗ --link ${forzar}: no es un clon del arnés (no tiene scripts/install-tycon-hooks.sh); el enlace no se tocó`, e.destinoReal, false);
    }
    if (e.estado === 'carpeta' || e.estado === 'archivo') {
      return res('real-folder', `⚠️ tycon: en ${e.ruta} hay una carpeta real, no un enlace: no la piso (movela y volvé a correr el instalador)`, null, false);
    }
    if (e.estado === 'enlace' && e.destinoReal === f) return res('unchanged', `✓ tycon: el enlace ${e.ruta} ya apunta a ${f}`, f, false);
    if (!check) { if (e.estado !== 'falta') borrarEnlace(e.ruta); crearEnlace(f, e.ruta); }
    return res('repointed', `✓ tycon: enlace ${e.ruta} re-apuntado a ${f} (--link)${e.destinoReal ? ` — antes apuntaba a ${e.destinoReal}` : ''}`, f, !check);
  }

  switch (e.estado) {
    case 'falta':
      if (!check) crearEnlace(c, e.ruta);
      return res('created', `✓ tycon: enlace ${e.ruta} → ${c} (creado: los revisores y el pipeline nombran al arnés por ahí)`, c, !check);
    case 'colgado':
      if (!check) { borrarEnlace(e.ruta); crearEnlace(c, e.ruta); }
      return res('repaired', `✓ tycon: el enlace ${e.ruta} estaba colgado (→ ${e.destino}); reparado → ${c}`, c, !check);
    case 'carpeta':
    case 'archivo':
      return res('real-folder', `⚠️ tycon: en ${e.ruta} hay una carpeta real, no un enlace: no la piso. Los revisores nombran al arnés por ese enlace: movela y volvé a correr el instalador`, null, false);
    case 'enlace':
      if (e.destinoReal === c) return res('unchanged', `✓ tycon: enlace ${e.ruta} → ${c}`, c, false);
      if (esValido(e.destinoReal)) {
        return res('other-clone', `⚠️ tycon: el enlace ${e.ruta} apunta a OTRO clon del arnés (${e.destinoReal}) y este instalador corre desde ${c}. No lo muevo solo (un clon descartable se lo llevaría y quedaría colgado). Para re-apuntarlo acá: install-tycon-hooks.sh --link ${c}`, e.destinoReal, false);
      }
      if (!check) { borrarEnlace(e.ruta); crearEnlace(c, e.ruta); }
      return res('repaired', `✓ tycon: el enlace ${e.ruta} apuntaba a ${e.destinoReal}, que no es un clon del arnés; reparado → ${c}`, c, !check);
    default:
      return res('unchanged', `tycon: estado del enlace desconocido (${e.estado})`, null, false);
  }
}

// ── EL LUGAR Y LA REGLA DE NACIMIENTO ─────────────────────────────────────────────────────────
// Los siete estados de cada nombre: F falta · E enlace a un clon válido · C colgado (también un ciclo) · N enlace a algo
// que no es un clon · R carpeta real que es un clon · X carpeta real que no es un clon · A archivo. La matriz (filas: el
// lugar; columnas: el viejo); cada rama de abajo cita su celda.
// Los textos nombran el lugar, no el viejo, así que una máquina nueva queda con un solo nombre (las celdas V→L* son «—»).
// El viejo no se mantiene en ninguna máquina: nunca se crea, se repara ni se re-apunta.
// Un viejo que es un ENLACE que lleva al lugar se retira (`retireLegacy`, abajo); cualquier otro queda y lo dice doctor.
const LEGACY_FOR_NEW_MACHINES = false;
const PLACE_LOCK_STALE_MS = 2 * 60 * 1000;
const PLACE_LOCK_WAIT_MS = 5000;

/** El estado de un nombre (lugar o viejo). `direct`: el destino escrito, resuelto contra la carpeta del enlace. */
function nameState(ruta, isValid = esClonDelArnes) {
  let st;
  try { st = fs.lstatSync(ruta); } catch (_) { return { ruta, kind: 'F', direct: null, real: null }; }
  if (st.isSymbolicLink()) {
    let direct = null;
    // (una unión de Windows se lee con el prefijo `\\?\`: sin sacarlo, no se compara con la ruta que se le dio)
    try { direct = path.resolve(path.dirname(ruta), fs.readlinkSync(ruta).replace(/^\\\\\?\\/, '')); } catch (_) { direct = null; }
    const r = real(ruta);
    if (!r) return { ruta, kind: 'C', direct, real: null };
    return { ruta, kind: isValid(r) ? 'E' : 'N', direct, real: r };
  }
  if (st.isDirectory()) { const r = real(ruta) || ruta; return { ruta, kind: isValid(r) ? 'R' : 'X', direct: null, real: r }; }
  return { ruta, kind: 'A', direct: null, real: null };
}

/** La ruta tal cual si su último nombre es un enlace; si no, null. */
function stableName(p) {
  if (!p) return null;
  try { return fs.lstatSync(p).isSymbolicLink() ? path.resolve(p) : null; } catch (_) { return null; }
}

/** El `tree` del estado del mecanismo, si lo hay (sin validar el resto del estado). */
function stateTree(home) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(stateDirOf(home || os.homedir()), 'harness-state.json'), 'utf8'));
    return s && typeof s.tree === 'string' ? s.tree : null;
  } catch (_) { return null; }
}

/** Borra un NOMBRE (un enlace o un junction), nunca su contenido: `unlink` y, si no, `rmdir`. Jamás un borrado recursivo. */
function removeName(ruta) {
  let first = null;
  try { fs.unlinkSync(ruta); return; } catch (e) { first = e; /* en Windows un junction se borra como carpeta */ }
  try { fs.rmdirSync(ruta); } catch (e) { throw (e && e.code === 'ENOTDIR' && first) ? first : e; }
}
function makeLink(target, ruta) {
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  fs.symlinkSync(target, ruta, process.platform === 'win32' ? 'junction' : 'dir');
}
/**
 * Pone `ruta` apuntando a `target`. Si `ruta` ya existe (un enlace), crea antes el nuevo con un nombre temporal y lo cambia
 * recién después: si crear el temporal falla no se borró nada; si el cambio final falla, `ruta` se recrea hacia
 * `previous` y se dice. En Windows renombrar sobre un junction existente no anda: se borra y se renombra.
 */
function pointName(target, ruta, previous = null) {
  let exists = true;
  try { fs.lstatSync(ruta); } catch (_) { exists = false; }
  if (!exists) { makeLink(target, ruta); return { swapped: false }; }
  const tmp = `${ruta}.tycon-new-${process.pid}`;
  try { removeName(tmp); } catch (_) { /* no había un temporal viejo */ }
  makeLink(target, tmp);   // si falla, tira acá: nada se borró
  try { fs.renameSync(tmp, ruta); return { swapped: true }; } catch (_) { /* Windows: rename sobre un junction */ }
  try { removeName(ruta); fs.renameSync(tmp, ruta); return { swapped: true }; } catch (e) {
    let restored = false;
    try { fs.lstatSync(ruta); } catch (_) { if (previous) { try { makeLink(previous, ruta); restored = true; } catch (_) { restored = false; } } }
    try { removeName(tmp); } catch (_) { /* nada */ }
    const err = new Error(`no pude cambiar ${ruta} por el enlace nuevo (${e && (e.code || e.message)})${restored ? `; quedó apuntando al destino anterior (${previous})` : ''}`);
    err.restored = restored;
    throw err;
  }
}

/** El candado del lugar, por `mkdir`: espera hasta 5 s; uno de más de 2 minutos se considera abandonado. */
function sleepMs(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
function takePlaceLock(home, { waitMs = PLACE_LOCK_WAIT_MS, staleMs = PLACE_LOCK_STALE_MS } = {}) {
  const dir = path.join(stateDirOf(home || os.homedir()), 'place.lock');
  try { fs.mkdirSync(path.dirname(dir), { recursive: true }); } catch (e) { return { ok: false, error: true, reason: e.message }; }
  const until = Date.now() + waitMs;
  for (;;) {
    try { fs.mkdirSync(dir); return { ok: true, dir }; } catch (e) {
      if (e.code !== 'EEXIST') return { ok: false, error: true, reason: e.message };
      let age = 0;
      try { age = Date.now() - fs.statSync(dir).mtimeMs; } catch (_) { continue; }
      if (age > staleMs) { try { fs.rmdirSync(dir); } catch (_) { /* otro lo tomó */ } continue; }
      if (Date.now() >= until) return { ok: false, reason: 'otro proceso está creando el lugar (place.lock tomado)' };
      sleepMs(100);
    }
  }
}
function releasePlaceLock(l) { if (l && l.ok) { try { fs.rmdirSync(l.dir); } catch (_) { /* nada */ } } }

const KIND_WORD = { X: 'una carpeta real que no es un clon del arnés', A: 'un archivo', R: 'una carpeta real (un clon)' };

/**
 * Decide qué hace la regla de nacimiento (sin escribir). Devuelve el plan: `place` (destino nuevo del lugar o null),
 * `retireLegacy` (true: el viejo es un enlace que lleva al lugar y se retira si lo registrado con él lo permite), los
 * mensajes y la acción para quien llama.
 */
function placePlan({ clon, home, forzar = null, prefer = null, isValid = esClonDelArnes } = {}) {
  const c = real(clon || RAIZ) || path.resolve(clon || RAIZ);
  const P = nameState(PLACE().placePath(home), isValid);
  const V = nameState(PLACE().legacyPlacePath(home), isValid);
  const same = (a, b) => PLACE().samePath(a, b);
  const legacyAtPlace = V.direct && same(V.direct, P.ruta);
  const plan = { P, V, c, place: null, previous: P.kind === 'E' || P.kind === 'N' ? P.real : null, retireLegacy: false, accion: 'unchanged', lines: [], conflict: false };
  const say = (l) => plan.lines.push(l);
  // el viejo ya no se mantiene: un enlace que lleva al lugar (o al mismo clon que el lugar) se retira; uno colgado, a
  // algo que no es un clon o a otro clon queda como está (lo dice doctor); una carpeta ajena o un archivo, un dato
  const legacyFollows = () => {
    if (V.kind === 'E') {
      const target = plan.place ? (real(plan.place) || plan.place) : P.real;
      plan.retireLegacy = Boolean(legacyAtPlace || (target && same(V.real, target)));
      return;
    }
    if (V.kind === 'X' || V.kind === 'A') say(`ℹ tycon: en ${V.ruta} (el nombre viejo) hay ${KIND_WORD[V.kind]}: no lo toco`);
  };

  if (forzar) {
    const f = real(forzar);
    if (!isValid(f)) { plan.accion = 'invalid'; say(`✗ --link ${forzar}: no es un clon del arnés (no tiene scripts/install-tycon-hooks.sh); el lugar no se tocó`); return plan; }
    if (P.kind === 'R') { plan.accion = 'refused'; say(`✗ tycon: el lugar ${P.ruta} es una carpeta real (tu clon): no lo re-apunto; cloná en otra carpeta para usar el modo desarrollador`); return plan; }
    if (P.kind === 'X' || P.kind === 'A') { plan.accion = 'refused'; say(`✗ tycon: en ${P.ruta} hay ${KIND_WORD[P.kind]}, no un enlace: no lo piso (movelo y volvé a correrlo)`); return plan; }
    // la forma con enlaces: si lo que se pide es un ENLACE (`~/.tycon/harness`, una unión en Windows), el lugar
    // apunta a ese nombre, nunca a la carpeta numerada a la que lleva: con la ruta real, la versión siguiente lo dejaría
    // apuntando a la vieja
    // (pedido por el nombre viejo, el lugar va a lo que ese nombre lleva: nunca a través de él, que se retira)
    const stable = (() => {
      const x = stableName(forzar);
      if (!x || !same(x, V.ruta)) return x;
      // el nombre estable de lo que el viejo lleva, salvo que sea el propio lugar (o el viejo): ahí, la ruta real
      const d = V.direct && stableName(V.direct);
      return d && !same(d, P.ruta) && !same(d, V.ruta) ? d : null;
    })();
    if (!(P.kind === 'E' && same(P.real, f) && (!stable || (P.direct && same(P.direct, stable))))) { plan.place = stable || f; plan.accion = 'repointed'; }
    if (V.kind === 'R' && !same(V.real, f)) say(`ℹ tycon: el nombre viejo ${V.ruta} es una carpeta real (otro clon, ${V.real}): no lo toco`);
    else legacyFollows();
    return plan;
  }

  if (P.kind === 'X' || P.kind === 'A') {   // aviso-lugar: nada se toca, se avisa en cada arranque
    plan.accion = 'real-folder';
    say(`⚠️ tycon: en ${P.ruta} hay ${KIND_WORD[P.kind]}, no un enlace: no lo piso. Los revisores nombran al arnés por ese lugar: movelo y volvé a correr el instalador`);
    return plan;
  }
  if (P.kind === 'F' || P.kind === 'C' || P.kind === 'N') {
    if (V.kind === 'R') { plan.place = V.real; plan.accion = 'created'; return plan; }                     // L→R
    // (forma con enlaces: si el viejo apunta a un ENLACE —`~/.tycon/harness`—, el lugar apunta a ese nombre, no a la
    // carpeta numerada a la que lleva)
    if (V.kind === 'E') { plan.place = (V.direct && stableName(V.direct)) || V.real; plan.accion = 'created'; legacyFollows(); return plan; }   // L→K · V→L
    // L→D: el viejo no da un clon; el estado (o --prefer) antes que el clon que corre
    const pref = real(prefer || stateTree(home));
    plan.place = pref && isValid(pref) ? (stableName(prefer || stateTree(home)) || pref) : c;
    plan.accion = P.kind === 'F' ? 'created' : 'repaired';
    legacyFollows();
    return plan;
  }
  // el lugar ya resuelve a un clon: P.kind es E (→ P.real) o R (la carpeta misma)
  const here = P.real;
  // un lugar que llega a su clon PASANDO por el viejo se re-apunta a lo que el viejo lleva: así el viejo se puede retirar
  // sin dejarlo colgado (el retiro se decide después de escribir el lugar)
  if (P.kind === 'E' && V.kind === 'E' && same(V.real, here) && throughName(P.ruta, V.ruta)) {
    plan.place = (V.direct && !underName(V.direct, V.ruta) && stableName(V.direct)) || V.real;
    plan.accion = 'repaired';
    plan.retireLegacy = true;
    plan.unthread = true;
    return plan;
  }
  if (V.kind === 'E' && !legacyAtPlace && !same(V.real, here)) plan.conflict = true;
  else if (V.kind === 'R' && (P.kind === 'R' || !same(V.real, here))) plan.conflict = true;
  if (plan.conflict) {
    plan.accion = 'conflict';
    say(`⚠️ tycon: el lugar ${P.ruta} (→ ${here}) y el nombre viejo ${V.ruta} (→ ${V.real}) son clones distintos: no muevo ninguno. El nombre viejo ya no se mantiene: si ése es el clon que querés, install-tycon-hooks.sh --link ${V.real}; si no, sacá el enlace ${V.ruta} (sólo el enlace, no la carpeta a la que lleva) cuando nada registrado lo use (doctor lo dice)`);
    return plan;
  }
  if (V.kind !== 'R') legacyFollows();
  if (!same(here, c)) {
    plan.accion = 'other-clone';
    say(P.kind === 'R'
      ? `ℹ tycon: el lugar ${P.ruta} es tu clon y este instalador corre desde ${c}: no lo toco`
      : `⚠️ tycon: el lugar ${P.ruta} apunta a OTRO clon del arnés (${here}) y este instalador corre desde ${c}. No lo muevo solo (un clon descartable se lo llevaría y quedaría colgado). Para re-apuntarlo acá: install-tycon-hooks.sh --link ${c}`);
  }
  return plan;
}

/** Los nombres del lugar que son enlaces (las piezas `link` que anotan los aplicadores): ids PLACE_NAME y LEGACY_PLACE_NAME. */
function placePieces({ home } = {}) {
  const out = [];
  for (const [where, id] of [[PLACE().placePath(home), PLACE().PLACE_NAME], [PLACE().legacyPlacePath(home), PLACE().LEGACY_PLACE_NAME]]) {
    try { if (fs.lstatSync(where).isSymbolicLink()) out.push({ where, id }); } catch (_) { /* no está */ }
  }
  return out;
}

/**
 * La regla de nacimiento del lugar y del nombre viejo. Nunca tira por el estado del disco: devuelve qué hizo (o qué
 * haría, con `check`), las líneas para la persona y el orden en que escribió.
 * @returns {{accion:string, mensaje:string, ruta:string, destino:string|null, escribio:boolean, writes:string[]}}
 */
function ensurePlace({ clon, home, check = false, forzar = null, prefer = null, keepLegacy = false, isValid = esClonDelArnes } = {}) {
  const pref = check ? '(--check) ' : '';
  const placeRuta = PLACE().placePath(home);
  const legacyRuta = PLACE().legacyPlacePath(home);
  // no se retira el nombre por el que corre quien llama (el instalador lanzado por la ruta del nombre viejo perdería su
  // propia carpeta a mitad de camino): se retira en la corrida siguiente. Tampoco con `keepLegacy` (la mudanza, que lo
  // deja para el arranque siguiente y así su deshacer no tiene que reponerlo), ni mientras haya una mudanza a medias (su
  // diario existe: el aplicador que corre la mudanza, o un programa anterior que no pasa `keepLegacy`)
  const viaLegacy = [clon, forzar].some((x) => x && underName(path.resolve(String(x)), legacyRuta));
  const mayRetire = () => !keepLegacy && !viaLegacy && !moveInProgress(home) && !throughName(placeRuta, legacyRuta);
  let current = null;   // el plan con el que se contesta: de él sale lo que le pasa al nombre viejo (el plan del instalador)
  let retired = false;
  let retireProblem = null;   // por qué el viejo quedó, si se intentó retirar y no se pudo
  const legacyOf = () => {
    if (!current || !current.V) return null;
    const V = current.V;
    const action = retired || retiring(current) ? 'remove' : (['E', 'C', 'N'].includes(V.kind) ? 'keep' : null);
    return { ruta: V.ruta, action };
  };
  const out = (accion, lines, destino, writes = []) => ({ accion, mensaje: lines.map((l) => `${pref}${l}`).join('\n'), ruta: placeRuta, destino, escribio: writes.length > 0, writes, legacy: legacyOf() });
  // el plan, con lo que la máquina tiene registrado con el viejo si es un enlace al lugar (sólo lee)
  const planOf = () => {
    const p = placePlan({ clon, home, forzar, prefer, isValid });
    if (p.retireLegacy && !mayRetire()) p.retireLegacy = false;
    if (p.retireLegacy) p.uses = legacyUses({ home, from: p.V.ruta, tree: p.place ? (real(p.place) || p.place) : p.P.real });
    return p;
  };
  let plan;
  try { plan = current = planOf(); }
  catch (e) { return out('error', [`⚠️ tycon: no pude mirar el lugar ${placeRuta} (${e && e.message}); el nombre viejo sigue como estaba`], null); }
  // lo que no escribe (nada que hacer, conflicto, --check) se contesta sin el candado
  const quiet = (p) => p.accion === 'invalid' || p.accion === 'refused' || p.accion === 'conflict' || p.accion === 'real-folder' || (!p.place && !retiring(p));
  if (!quiet(plan) && !check) {
    // El plan se vuelve a calcular CON el candado tomado: mientras éste esperaba, otro instalador
    // pudo crear el lugar; con el plan de antes, un clon descartable que esperaba el turno se quedaría con el nombre.
    const lock = takePlaceLock(home);
    if (!lock.ok && lock.error) return out('error', [`⚠️ tycon: no pude crear/reparar el lugar ${placeRuta} (${lock.reason}). El nombre viejo quedó como estaba; los revisores nombran al arnés por el lugar: arreglalo a mano o volvé a correr el instalador`], plan.previous);
    if (!lock.ok) return out('busy', [`⚠️ tycon: no escribo el lugar ahora: ${lock.reason}`], plan.P.real);
    try {
      try { plan = current = planOf(); }
      catch (e) { current = null; return out('error', [`⚠️ tycon: no pude mirar el lugar ${placeRuta} (${e && e.message}); el nombre viejo sigue como estaba`], null); }
      if (quiet(plan)) return finish(plan);
      return write(plan);
    } finally { releasePlaceLock(lock); }
  }
  return finish(plan);

  function describe(p, written) {
    const L = [];
    const did = (x) => written === null || written.includes(x);
    if (p.place && did(placeRuta)) {
      if (p.accion === 'repointed') L.push(`✓ tycon: lugar ${placeRuta} re-apuntado a ${p.place} (--link)${p.previous ? ` — antes apuntaba a ${p.previous}` : ''}`);
      else if (p.P.kind === 'F') L.push(`✓ tycon: lugar ${placeRuta} → ${p.place} (creado: los revisores y el pipeline nombran al arnés por ahí)`);
      else if (p.unthread) L.push(`✓ tycon: el lugar ${placeRuta} pasaba por el nombre viejo ${p.V.ruta}; re-apuntado → ${p.place}`);
      else L.push(`✓ tycon: el lugar ${placeRuta} estaba ${p.P.kind === 'C' ? `colgado (→ ${p.P.direct})` : `apuntando a algo que no es un clon (${p.P.real})`}; reparado → ${p.place}`);
    }
    if (written === null && p.unthread) L.push(`tycon: después retiraría el nombre viejo ${p.V.ruta}, si lo registrado con él son sólo permisos`);
    if (written === null && retiring(p)) L.push(`tycon: retiraría el nombre viejo ${p.V.ruta}: es un enlace al lugar${p.uses.permissions ? ` (y ${p.uses.permissions} permiso(s) de settings.json que lo nombran pasarían al lugar)` : ''}`);
    return L;
  }
  /** La respuesta sin escribir: lo que no se toca, lo que ya está, o lo que haría (--check). */
  function finish(p) {
    const lines = [...p.lines];
    const target = p.place || (p.P.real || null);
    if (p.accion === 'invalid' || p.accion === 'refused' || p.accion === 'conflict' || p.accion === 'real-folder') return out(p.accion, lines, p.P.real);
    if (!p.place && !retiring(p)) {
      if (!lines.length) lines.push(`✓ tycon: lugar ${placeRuta} → ${target}`);
      return out(p.accion, lines, target);
    }
    return out(p.accion, [...describe(p, null), ...lines], target);
  }
  /** Escribe el plan (con el candado tomado): primero el lugar, después el retiro del viejo. */
  function write(p) {
    const lines = [...p.lines];
    const target = p.place || (p.P.real || null);
    const writes = [];
    if (p.place) {
      try { pointName(p.place, placeRuta, p.previous); writes.push(placeRuta); }
      catch (e) { return out('error', [`⚠️ tycon: no pude crear/reparar el lugar ${placeRuta} (${e && e.message}). El nombre viejo quedó como estaba; los revisores nombran al arnés por el lugar: arreglalo a mano o volvé a correr el instalador`], p.previous, writes); }
    }
    const done = retireLegacy(p);
    if (done) { writes.push(done.ruta); lines.push(done.line); } else if (retireProblem) lines.push(retireProblem);
    const all = [...describe(p, writes), ...lines];
    if (!all.length) all.push(`✓ tycon: lugar ${placeRuta} → ${target}`);
    return out(p.accion, all, p.place || target, writes);
  }
  /**
   * El retiro del nombre viejo, con el lugar ya escrito: se vuelve a mirar el disco (un viejo
   * colgado que el lugar recién escrito hizo resolver también cuenta) y sólo si es un ENLACE que lleva al lugar y lo
   * registrado con él son sólo permisos: primero los permisos (con su respaldo), después un `unlink` del enlace —nunca un
   * borrado recursivo—. Lo que no se puede, queda como estaba: lo dice `doctor`.
   */
  function retireLegacy(p) {
    if (!mayRetire()) return null;
    const V = nameState(legacyRuta, isValid);
    const P = nameState(placeRuta, isValid);
    if (V.kind !== 'E' || !P.real) return null;
    if (!((V.direct && PLACE().samePath(V.direct, P.ruta)) || PLACE().samePath(V.real, P.real))) return null;
    const uses = p.retireLegacy && p.uses ? p.uses : legacyUses({ home, from: V.ruta, tree: P.real });
    if (!uses.ok) return null;
    let moved = 0;
    if (uses.permissions) {
      let r;
      try { r = retirePermissions({ from: V.ruta, to: placeRuta, home }); }
      catch (e) { r = { notes: [e && e.message ? e.message : String(e)] }; }
      if (r.notes.length) { retireProblem = `⚠️ tycon: el nombre viejo ${V.ruta} queda: no pude sacar los permisos que lo nombran (${r.notes.join('; ')})`; return null; }
      moved = r.removed + r.replaced;
    }
    try {
      if (!fs.lstatSync(V.ruta).isSymbolicLink()) return null;
      removeName(V.ruta);
    } catch (e) { retireProblem = `⚠️ tycon: no pude retirar el nombre viejo ${V.ruta} (${e && (e.code || e.message)}): queda como estaba`; return null; }
    retired = true;
    noteLegacyRetired(home, V.ruta, moved);
    return { ruta: V.ruta, line: `✓ tycon: retiré el nombre viejo ${V.ruta}: era un enlace al lugar${moved ? `; ${moved} permiso(s) de settings.json que lo nombraban quedaron con el lugar` : ''}` };
  }
}

/**
 * ¿`p` es el nombre `name` o algo adentro de él? Por la ruta escrita y por identidad: cada tramo de `p`, sin seguir su
 * último enlace, se compara con el `lstat` de `name` (mismo disco y mismo nodo). Así se reconoce aunque esté escrito con
 * otras mayúsculas (Mac, Windows), por otro alias de la casa o por una carpeta madre enlazada.
 */
function underName(p, name) {
  const a = path.resolve(p); const b = path.resolve(name);
  if (PLACE().samePath(a, b) || samePath(a, b)) return true;
  if (adentro(a, b, { sinMayusculas: true })) return true;
  let id;
  try { const st = fs.lstatSync(b); id = `${st.dev}:${st.ino}`; } catch (_) { return false; }
  if (id === '0:0') return false;   // un sistema que no da nodos: sólo la ruta escrita
  for (let at = a, i = 0; i < 64; i++) {
    try { const st = fs.lstatSync(at); if (`${st.dev}:${st.ino}` === id) return true; } catch (_) { /* un tramo que no existe */ }
    const up = path.dirname(at);
    if (up === at) break;
    at = up;
  }
  return false;
}
/** ¿Hay una mudanza a la casa propia a medias? (su diario, `migrate.json` de la casa propia, existe) */
function moveInProgress(home) {
  const h = home || os.homedir();
  const roots = [path.join(h, '.tycon')];
  try { roots.unshift(tyconHome().ownRootOf(h)); } catch (_) { /* sin tycon-home.js: la casa de siempre */ }
  return roots.some((r) => { try { return fs.existsSync(path.join(r, 'migrate.json')); } catch (_) { return false; } });
}
/** ¿El enlace `from` llega a su destino pasando por `name`? Sigue la cadena de enlaces escrita, hasta 16 saltos. */
function throughName(from, name) {
  let at = from;
  for (let i = 0; i < 16; i++) {
    let next;
    try { if (!fs.lstatSync(at).isSymbolicLink()) return false; next = path.resolve(path.dirname(at), fs.readlinkSync(at).replace(/^\\\\\?\\/, '')); } catch (_) { return false; }
    if (underName(next, name)) return true;
    at = next;
  }
  return false;
}

/**
 * Los permisos de los settings de Claude Code que nombran el nombre viejo dejan de nombrarlo, en cualquier lugar bajo
 * `permissions` (allow, ask, deny, additionalDirectories, …). En una lista, si la forma con el lugar ya está, la vieja se
 * va; si no, la vieja pasa a ser la del lugar (el permiso sigue valiendo). Con el mismo reconocimiento de rutas que
 * `countRegistered` (legacy-names.js). Cada archivo se respalda (`<archivo>.bak-retire-<sello>`) y se escribe de una vez
 * sobre su destino real (un settings.json que es un enlace sigue siendo un enlace). Si un archivo falla, los ya escritos
 * vuelven a su respaldo y todo va a `notes`: quien llama no retira con notas.
 * @returns {{removed:number, replaced:number, notes:string[]}}
 */
function retirePermissions({ from, to, home }) {
  const LN = require('./legacy-names.js');
  const h = home || os.homedir();
  const rule = { from, to, home: h, platform: process.platform };
  const res = { removed: 0, replaced: 0, notes: [] };
  const why = (e) => (e && e.code) || (e && e.message) || e;
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '');
  const plans = [];
  for (const entry of LN.rerootFiles({ home: h, env: process.env }).filter((x) => x.type === 'claude')) {
    let text;
    try { text = fs.readFileSync(entry.file, 'utf8'); } catch (e) {
      if (!['ENOENT', 'ENOTDIR'].includes(e && e.code)) res.notes.push(`${entry.label}: no se pudo leer (${why(e)})`);
      continue;
    }
    let data;
    try { data = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { res.notes.push(`${entry.label}: no parsea`); continue; }
    if (!data || typeof data !== 'object' || !data.permissions || typeof data.permissions !== 'object') continue;
    let removed = 0; let replaced = 0;
    const walk = (x) => {
      if (typeof x === 'string') { const r = LN.rerootText(x, rule); if (r.n) replaced++; return r.text; }
      if (Array.isArray(x)) {
        const keep = new Set(x.filter((y) => typeof y === 'string' && LN.rerootText(y, rule).n === 0));
        const out = [];
        for (const y of x) {
          if (typeof y !== 'string') { out.push(walk(y)); continue; }
          const r = LN.rerootText(y, rule);
          if (!r.n) { out.push(y); continue; }
          if (keep.has(r.text)) { removed++; continue; }
          keep.add(r.text); out.push(r.text); replaced++;
        }
        return out;
      }
      if (x && typeof x === 'object') { for (const k of Object.keys(x)) x[k] = walk(x[k]); return x; }
      return x;
    };
    data.permissions = walk(data.permissions);
    if (removed || replaced) plans.push({ entry, text: `${JSON.stringify(data, null, 2)}\n`, removed, replaced });
  }
  if (res.notes.length) return res;
  const done = [];
  const made = [];   // los respaldos creados, para sacar el del archivo que falló
  for (const pl of plans) {
    const target = real(pl.entry.file) || pl.entry.file;
    // un nombre que no existe (dos retiros en el mismo segundo no se pisan el respaldo)
    let bak = null;
    for (let i = 0; i < 100 && !bak; i++) {
      const cand = `${pl.entry.file}.bak-retire-${stamp}${i ? `-${i}` : ''}`;
      try { fs.copyFileSync(target, cand, fs.constants.COPYFILE_EXCL); bak = cand; made.push(cand); } catch (e) { if (!(e && e.code === 'EEXIST')) { res.notes.push(`${pl.entry.label}: no pude respaldarlo (${why(e)})`); break; } }
    }
    if (!bak) { if (!res.notes.length) res.notes.push(`${pl.entry.label}: no pude respaldarlo (sin nombre libre)`); break; }
    const tmp = `${target}.tmp-retire-${process.pid}`;
    try {
      fs.writeFileSync(tmp, pl.text);
      try { fs.chmodSync(tmp, fs.statSync(target).mode & 0o777); } catch (_) { /* nada */ }
      fs.renameSync(tmp, target);
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch (_) { /* no llegó a crearse */ }
      res.notes.push(`${pl.entry.label}: no pude reescribirlo (${why(e)})`); break;
    }
    done.push({ target, bak });
    res.removed += pl.removed; res.replaced += pl.replaced;
  }
  if (res.notes.length) {
    for (const d of done) {
      try { fs.copyFileSync(d.bak, d.target); fs.unlinkSync(d.bak); } catch (e) { res.notes.push(`no pude volver ${d.target} a su respaldo ${d.bak} (${why(e)})`); }
    }
    // el respaldo del archivo que falló ya no sirve: el archivo quedó como estaba
    for (const bak of made) { if (!done.some((d) => d.bak === bak)) { try { fs.unlinkSync(bak); } catch (_) { /* ya no está */ } } }
    res.removed = 0; res.replaced = 0;
  }
  return res;
}

/** ¿El plan retira el viejo? Es un enlace que lleva al lugar y lo registrado con él son sólo permisos. */
function retiring(p) { return Boolean(p && p.retireLegacy && p.uses && p.uses.ok); }

// las rutas que legacy-names.js toma de variables: una que apunta fuera de la casa que se mira no deja retirar
const RETIRE_PATH_VARS = ['TYCON_SETTINGS_PATH', 'CLAUDE_MD_PATH', 'CODEX_HOME', 'TYCON_GIT_HOOKS_DIR', 'TYCON_LAUNCHAGENTS_DIR'];
function insideHome(home, p) {
  const forms = (x) => [path.resolve(x), real(x) || path.resolve(x)];
  return forms(home).some((h) => forms(p).some((q) => q === h || q.startsWith(h.endsWith(path.sep) ? h : h + path.sep)));
}
/**
 * Lo que esta máquina tiene registrado con el nombre viejo (un permiso no es un uso; lo demás sí): lo que cuenta `doctor`
 * (`countRegistered` de legacy-names.js) más las líneas `@…` de CLAUDE.md que lo nombran. `ok` sólo si todo son permisos
 * de settings.json o renglones de los archivos de `rewritable` (los que el retiro reescribe al lugar nuevo, en `rewrite`);
 * un archivo que no se pudo leer, o una variable de ruta que apunta fuera de esta casa, no dejan retirar: lo que no se
 * mira no cuenta como limpio. Sólo lee.
 * @returns {{ok:boolean, permissions?:number, rewrite?:number, reason?:string}}
 */
function legacyUses({ home, from, tree, rewritable = [] }) {
  const h = home || os.homedir();
  const env = process.env;
  for (const k of RETIRE_PATH_VARS) {
    const v = env[k];
    if (v && String(v).trim() && !insideHome(h, String(v))) return { ok: false, reason: `${k} apunta fuera de ${h}` };
  }
  let c;
  try { c = require('./legacy-names.js').countRegistered({ from, home: h, env, tree: tree || null }); }
  catch (e) { return { ok: false, reason: `no pude contar lo registrado con él (${e && e.message})` }; }
  if (c.notes && c.notes.length) return { ok: false, reason: c.notes.join('; ') };
  let md = '';
  try { md = fs.readFileSync(env.CLAUDE_MD_PATH || path.join(tyconHome().claudeDir(h), 'CLAUDE.md'), 'utf8'); }
  catch (e) { if (!['ENOENT', 'ENOTDIR'].includes(e && e.code)) return { ok: false, reason: `CLAUDE.md no se pudo leer (${e && e.code})` }; }
  const name = path.basename(from).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const imports = md.split('\n').filter((l) => new RegExp(`(?:^|\\s)@\\S*[\\\\/]${name}(?:[\\\\/]|\\s|$)`).test(l)).length;
  const used = (c.files || []).filter((f) => f.count !== f.permissions);
  const others = used.filter((f) => !rewritable.includes(f.file)).map((f) => `${f.file} ${f.count - f.permissions}`);
  const rewrite = used.filter((f) => rewritable.includes(f.file)).reduce((n, f) => n + f.count - f.permissions, 0);
  if (imports) others.push(`CLAUDE.md ${imports}`);
  if (others.length) return { ok: false, reason: `lo usa ${others.join(' · ')}` };
  return { ok: true, permissions: (c.total || 0) - rewrite, rewrite };
}

/** Anota en la carpeta del estado que el viejo se retiró (lo dice `doctor`, en una línea). Anotar nunca frena. */
function noteLegacyRetired(home, legacyRuta, permissions) {
  try {
    const dir = stateDirOf(home || os.homedir());
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'legacy-place-retired.json'), JSON.stringify({ path: legacyRuta, at: new Date().toISOString(), permissions }, null, 2) + '\n');
  } catch (_) { /* la anotación nunca frena el arranque */ }
}

// ── LOS OTROS DOS LUGARES VIEJOS ────────────────────────────────────────────────────────────────────────────
// En una máquina que vive en la casa propia (`livesInOwnHome` de tycon-home.js), la carpeta del estado de siempre
// (`legacyStateDir`) y la configuración vieja (`legacyConfigFile`) quedaron como ENLACES a los nuevos. Se retiran con la
// misma regla que el nombre viejo del lugar: sólo un enlace que lleva a su lugar nuevo, sólo si lo registrado con él son
// permisos de settings.json (que pasan al lugar nuevo, con respaldo), con un `unlink`, nunca un borrado recursivo. Cada
// uno suma su condición: la carpeta del estado, que la línea de arranque ya no la nombre (la reescribe el arranque antes
// de llegar acá); la configuración, que el freno de producción instalado (si hay) lea la nueva. Lo que no cumple queda
// y lo dice `doctor` (`oldPlacesPlan`). Una máquina que no vive en la casa propia no tiene lugares viejos: ahí son el
// estado y la configuración de verdad.
const OLD_PLACES_NOTE = 'old-places-retired.json';

/** ¿Hay algo en `p`? Un error que no es «no existe» (sin permiso para mirar) cuenta como que sí: lo que no se mira no está libre. */
function present(p) { try { fs.lstatSync(p); return true; } catch (e) { return !['ENOENT', 'ENOTDIR'].includes(e && e.code); } }
/**
 * ¿Otra sesión retiró `ruta` mientras ésta la retiraba? Varias sesiones que arrancan a la vez retiran el mismo lugar, y
 * la que pierde la carrera ve a medio escribir lo de la otra (un permiso que todavía nombra el lugar viejo, un enlace que
 * se fue entre dos miradas): avisaría un «queda» que no es cierto. Antes de avisar, unas miradas cortas; si el lugar ya
 * no está, no hay nada que decir. Sólo corre cuando un aviso está por salir.
 */
function retiredMeanwhile(ruta) {
  for (let i = 0; i < 5; i++) { if (!present(ruta)) return true; sleepMs(40); }
  return !present(ruta);
}
/**
 * La carpeta del freno de producción instalado. `TYCON_PROD_ROOT` (la raíz falsa de las pruebas) vale sólo donde no hay
 * freno en la raíz del sistema, con la misma regla que el propio freno (prod-access-guard.js, node-shim.sh): si no, una
 * sesión con esa variable puesta daría «sin freno» en una máquina que lo tiene. `systemRoot`: la raíz del sistema, para
 * las pruebas que no pueden tocar la de verdad.
 */
function guardDir(env = process.env, systemRoot = '/') {
  const opt = path.join(systemRoot, 'opt', 'tycon');
  if (present(opt) || !env.TYCON_PROD_ROOT) return opt;
  return path.join(env.TYCON_PROD_ROOT, 'opt', 'tycon');
}

/**
 * ¿El freno de producción instalado lee sólo la configuración nueva? Sin freno, sí. Con freno, sólo si
 * `/opt/tycon/places.json` trae `config_file` (lo anota su instalador, install-guard.sh), fuera de la carpeta de Claude
 * Code y la misma configuración que ve esta sesión: el instalador la calcula sin `TYCON_HOME`, y con esa variable
 * puesta pueden no coincidir. Ilegible o distinta: es un freno que todavía lee la vieja (falla cerrado). Sólo lee.
 * @returns {{ok:boolean, guard:boolean, reason?:string}}
 */
function guardReadsNewConfig({ home, env = process.env, systemRoot = '/' } = {}) {
  const h = home || os.homedir();
  const opt = guardDir(env, systemRoot);
  const lugares = path.join(opt, 'places.json');
  if (!present(path.join(opt, 'hooks', 'prod-access-guard.js')) && !present(lugares)) return { ok: true, guard: false };
  let p;
  try { p = JSON.parse(fs.readFileSync(lugares, 'utf8')); } catch (e) {
    return { ok: false, guard: true, reason: e && e.code === 'ENOENT' ? `el freno instalado (${opt}) no anota qué configuración lee` : `${lugares} no se lee (${(e && e.code) || 'no parsea'})` };
  }
  const cf = p && typeof p.config_file === 'string' && p.config_file.trim() ? p.config_file : null;
  if (!cf) return { ok: false, guard: true, reason: `el freno instalado (${opt}) no anota qué configuración lee` };
  const TH = tyconHome();
  if (underName(cf, TH.claudeDir(h))) return { ok: false, guard: true, reason: `el freno instalado lee ${cf}` };
  const mine = TH.configFile(h);
  const same = samePath(path.resolve(cf), path.resolve(mine)) || Boolean(real(cf) && real(mine) && samePath(real(cf), real(mine)));
  if (!same) return { ok: false, guard: true, reason: `el freno instalado lee ${cf} y esta máquina usa ${mine}` };
  return { ok: true, guard: true };
}

/**
 * ¿La línea de arranque de settings.json todavía llama a la copia fija por la carpeta del estado de siempre (o es una
 * forma de antes de la copia fija)? Con las mismas preguntas que `startupLineFact` de upload-runs.js. Un settings.json
 * que no está no tiene línea; uno ilegible no deja retirar (lo que no se mira no cuenta como limpio). Sólo lee.
 */
/**
 * ¿La carpeta trae sólo `harness/startup.log` (un archivo), y nada más? También cuentan los restos de un retiro que quedó
 * a medias: sólo `harness/` vacía, o la carpeta vacía si un retiro anterior dejó su marca (`LEFTOVER_MARK`; una carpeta
 * vacía sin esa marca es de la persona). Así el arranque siguiente lo termina. Lo que no se puede mirar cuenta como «algo
 * más».
 */
const LEFTOVER_MARK = 'old-places-leftover.json';
function onlyInstallLog(dir, { emptyIsLeftover = false } = {}) {
  try {
    const top = fs.readdirSync(dir);
    if (!top.length) return emptyIsLeftover;
    if (top.length !== 1 || top[0] !== 'harness' || !fs.lstatSync(path.join(dir, 'harness')).isDirectory()) return false;
    const inner = fs.readdirSync(path.join(dir, 'harness'));
    if (!inner.length) return true;
    return inner.length === 1 && inner[0] === 'startup.log' && fs.lstatSync(path.join(dir, 'harness', 'startup.log')).isFile();
  } catch (_) { return false; }
}

function startupLineKeepsOldState({ home, env = process.env, platform = process.platform } = {}) {
  const h = home || os.homedir();
  let SL;
  try { SL = require('../setup/harness/startup-line.js'); } catch (e) { return { ok: false, reason: `no pude cargar startup-line.js (${e && e.message})` }; }
  // el de TYCON_SETTINGS_PATH y el de la carpeta de Claude Code: si la variable apunta a otro archivo, no se sabe cuál
  // lee Claude Code, y los dos tienen que estar sin la línea vieja
  const files = [...new Set([env.TYCON_SETTINGS_PATH, path.join(tyconHome().claudeDir(h), 'settings.json')].filter(Boolean).map((f) => path.resolve(f)))];
  for (const file of files) {
    let s;
    try { s = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (e) {
      if (['ENOENT', 'ENOTDIR'].includes(e && e.code)) continue;
      return { ok: false, reason: `${path.basename(file)} no se lee (${(e && e.code) || 'no parsea'}): no sé qué línea de arranque tiene` };
    }
    const cmds = ((s && s.hooks && Array.isArray(s.hooks.SessionStart)) ? s.hooks.SessionStart : [])
      .flatMap((e) => (e && Array.isArray(e.hooks) ? e.hooks : [])).map((x) => (x && typeof x.command === 'string' ? x.command : '')).filter(Boolean);
    if (cmds.some((c) => SL.isStale(c, h, platform) || SL.classify(c))) return { ok: false, line: true, reason: 'la línea de arranque todavía la nombra' };
  }
  return { ok: true };
}

/**
 * Qué le pasa a cada uno de los dos lugares viejos en esta máquina, sin escribir: `retire` (se retira, con `permissions`
 * a mudar) o `keep` con su motivo (`dangling`, `folder`, `file`, `elsewhere`, `line`, `guard`, `use`), y `reason`. Un
 * lugar que no está trae `kind: null` y, si lo retiró el arnés, `retired` (su nota). En una máquina que no vive en la
 * casa propia, `own: false` y nada que decir.
 */
function oldPlacesPlan({ home, env = process.env, platform = process.platform, systemRoot = '/' } = {}) {
  const h = home || os.homedir();
  const TH = tyconHome();
  const own = TH.livesInOwnHome(h);
  const notes = readOldPlacesNote(h);
  const tree = real(PLACE().placePath(h));
  const out = [];
  for (const [id, ruta, now] of [['.tycon-pipeline', TH.legacyStateDir(h), TH.ownStateDir(h)], ['tycon.json', TH.legacyConfigFile(h), TH.configFile(h)]]) {
    const it = { id, ruta, now, own, kind: null, retire: false, keep: null, reason: null, permissions: 0, retired: notes[id] || null };
    // un error al mirar que no es «no está» (sin permiso, un disco que falla, un ciclo de enlaces) no es «no está» ni
    // «colgado»: queda, con el motivo
    const missing = (e) => ['ENOENT', 'ENOTDIR'].includes(e && e.code);
    let st = null;
    try { st = fs.lstatSync(ruta); } catch (e) { if (!missing(e)) { it.kind = 'unknown'; it.keep = 'unknown'; it.reason = `no lo pude mirar (${(e && e.code) || 'error'})`; out.push(it); continue; } }
    if (st && st.isSymbolicLink()) {
      try { it.target = fs.realpathSync(ruta); it.kind = 'link'; } catch (e) {
        if (missing(e)) it.kind = 'dangling';
        else { it.kind = 'unknown'; it.keep = 'unknown'; it.reason = `no pude ver a dónde lleva (${(e && e.code) || 'error'})`; out.push(it); continue; }
      }
    } else if (st) it.kind = st.isDirectory() ? 'folder' : 'file';
    if (!st || !own) { out.push(it); continue; }
    // la carpeta de siempre que sólo trae el registro de la instalación (una instalación que pasó a la casa propia el
    // mismo día): no es de la persona ni la usa nada, se retira a la papelera del arnés. Con cualquier otra cosa adentro,
    // o con la línea de arranque nombrándola, queda como estaba
    if (id === '.tycon-pipeline' && it.kind === 'folder' && onlyInstallLog(ruta, { emptyIsLeftover: fs.existsSync(path.join(stateDirOf(h), LEFTOVER_MARK)) }) && startupLineKeepsOldState({ home: h, env, platform }).ok) {
      it.retire = true; it.leftover = true; out.push(it); continue;
    }
    if (it.kind !== 'link') { it.keep = it.kind; out.push(it); continue; }
    if (!samePath(it.target, real(now))) { it.keep = 'elsewhere'; out.push(it); continue; }
    if (id === '.tycon-pipeline') {
      const l = startupLineKeepsOldState({ home: h, env, platform });
      if (!l.ok) { it.keep = 'line'; it.reason = l.reason; out.push(it); continue; }
    } else {
      const g = guardReadsNewConfig({ home: h, env, systemRoot });
      if (!g.ok) { it.keep = 'guard'; it.reason = g.reason; out.push(it); continue; }
    }
    const u = legacyUses({ home: h, from: ruta, tree, rewritable: id === '.tycon-pipeline' ? REWRITABLE : [] });
    if (!u.ok) { it.keep = 'use'; it.reason = u.reason; out.push(it); continue; }
    // lo que la reescritura no puede pasar al estado nuevo (la carpeta entera, o una forma sin equivalente allá: el estado
    // fuera de la casa con un renglón por `~/`) deja el enlace, con su motivo: se mide sin escribir
    if (u.rewrite) {
      const w = rewriteOldStateMentions({ home: h, check: true, env, platform });
      if (w.notes.length || w.rewritten < u.rewrite) {
        it.keep = 'use';
        it.reason = w.notes.length ? `no pude medir lo que lo nombra (${w.notes.join('; ')})` : `lo nombran ${u.rewrite - w.rewritten} renglón(es) de la configuración de Claude Code o de Codex que el retiro no reescribe (la carpeta entera, o una forma sin equivalente en ${now})`;
        out.push(it); continue;
      }
    }
    // lo que la nombra fuera de lo que el retiro reescribe (un gancho de git, un comando o un CLAUDE.md propios) con una
    // forma que la cuenta no ve: queda, con su motivo (así doctor y --check lo dicen, y el arranque no avisa cada vez)
    if (id === '.tycon-pipeline') {
      const raw = rawOldStateMentions({ home: h, env }).filter((x) => !REWRITABLE.includes(x));
      if (raw.length) { it.keep = 'use'; it.reason = `lo nombra ${raw.join(', ')} con una forma que no sé reescribir; corregilo a mano`; out.push(it); continue; }
    }
    it.retire = true;
    it.permissions = u.permissions || 0;
    it.rewrite = u.rewrite || 0;
    out.push(it);
  }
  return out;
}

/**
 * Los archivos donde el retiro reescribe lo que nombra la carpeta del estado de siempre (los ganchos, los permisos y lo
 * demás): los de Claude Code y los de Codex. Lo que la nombra en otro archivo (un gancho de git, un comando propio,
 * CLAUDE.md) no se toca y deja el enlace.
 */
const REWRITABLE = ['settings.json', 'settings.local.json', 'codex/hooks.json', 'codex/config.toml'];

/**
 * En una máquina que vive en la casa propia y cuya carpeta del estado de siempre ya es un ENLACE al estado en uso, lo que
 * la nombra en los archivos de `REWRITABLE` pasa a nombrar el estado en uso, con la reescritura de `--reroot`
 * (`rerootMachine` de legacy-names.js: cada forma en la suya, respaldo `<archivo>.bak-reroot-<sello>` al lado, y los
 * permisos nuevos al lado de los viejos, que saca el retiro). Una carpeta real (una máquina sin mudar), un enlace a otro
 * lado o sin la casa propia: no se toca nada, y lo escrito sigue valiendo. Con `check`, sólo cuenta. Nunca tira.
 * @returns {{rewritten:number, files:string[], notes:string[], skipped?:string}}
 */
function rewriteOldStateMentions({ home, check = false, env = process.env, platform = process.platform } = {}) {
  const h = home || os.homedir();
  const res = { rewritten: 0, permissions: 0, files: [], dropped: [], codex: false, notes: [] };
  try {
    const TH = tyconHome();
    if (!TH.livesInOwnHome(h)) { res.skipped = 'own'; return res; }
    const from = TH.legacyStateDir(h); const to = TH.ownStateDir(h);
    let st = null;
    try { st = fs.lstatSync(from); } catch (_) { st = null; }
    if (!st || !st.isSymbolicLink()) { res.skipped = st ? 'folder' : 'missing'; return res; }
    if (!samePath(real(from) || '', real(to) || to)) { res.skipped = 'elsewhere'; return res; }
    // lo que nombra la carpeta entera (un `rm -rf` propio, un `find`) no se reescribe: deja el enlace (`keepBare`)
    const r = require('./legacy-names.js').rerootMachine({ home: h, env, platform, from, to, only: REWRITABLE, check, keepBare: true });
    // los permisos se cuentan aparte: la reescritura deja la forma nueva al lado de la vieja, y la vieja la saca el retiro
    res.rewritten = (r.files || []).reduce((n, f) => n + (f.rerooted || 0) - (f.permissions_added || 0), 0);
    res.permissions = (r.files || []).reduce((n, f) => n + (f.permissions_added || 0), 0);
    res.files = (r.files || []).map((f) => f.label);
    res.dropped = r.dropped || [];
    res.codex = res.files.includes('codex/hooks.json');
    res.notes = r.notes || [];
  } catch (e) { res.notes.push(`no pude reescribir lo que nombra la carpeta del estado de siempre (${(e && e.message) || e})`); }
  return res;
}

/** La carpeta vieja del estado (dentro de la carpeta de Claude Code) nombrada en un texto, con cualquier barra. */
function oldStateDirRe(home) {
  const TH = tyconHome();
  const esc = (x) => path.basename(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`${esc(TH.claudeDir(home || os.homedir()))}[\\\\/]+${esc(TH.legacyStateDir(home || os.homedir()))}(?![\\w.-])`, process.platform === 'win32' ? 'i' : '');
}

/**
 * Los archivos que nombran todavía la carpeta del estado de siempre en cualquier forma (la carpeta de Claude Code y el
 * nombre, con cualquier separador, sin importar mayúsculas en Windows): la red de texto de antes de sacar el enlace, como
 * la del aplicador de ganchos. Mira todo lo que mira `--reroot` (la configuración de Claude Code y de Codex, los ganchos
 * de git propios, los LaunchAgents, los comandos propios) y CLAUDE.md: un guion propio que la nombra con una forma que la
 * cuenta no ve (la casa entre comillas y la ruta afuera, o una ruta relativa) se rompería al sacar el enlace. Las copias que gestiona el arnés
 * no cuentan. Un archivo que no se lee cuenta como que lo nombra. Sólo lee.
 */
function rawOldStateMentions({ home, env = process.env } = {}) {
  const out = [];
  let entries = [];
  const h = home || os.homedir();
  try { entries = require('./legacy-names.js').rerootFiles({ home: h, env, tree: real(PLACE().placePath(h)) }); } catch (_) { return ['la lista de archivos (no la pude armar)']; }
  // de CLAUDE.md cuentan sólo las líneas con `@` (lo que Claude puede cargar): una nota que la nombra no la usa
  entries.push({ file: env.CLAUDE_MD_PATH || path.join(tyconHome().claudeDir(h), 'CLAUDE.md'), label: 'CLAUDE.md', imports: true });
  const re = oldStateDirRe(h);
  for (const e of entries) {
    // una carpeta que no se pudo listar: lo que tiene adentro no se miró, y cuenta como que la nombra
    if (e.unreadable) { out.push(`${e.label} (no se lee)`); continue; }
    let text;
    try { text = fs.readFileSync(e.file, 'utf8'); } catch (err) { if (!['ENOENT', 'ENOTDIR'].includes(err && err.code)) out.push(`${e.label} (no se lee)`); continue; }
    if (e.imports) text = text.split('\n').filter((l) => l.includes('@')).join('\n');
    if (re.test(text)) out.push(e.label);
  }
  return out;
}

/**
 * Retira los lugares viejos que `oldPlacesPlan` da por retirables: primero sus permisos (con respaldo), después un
 * `unlink` del enlace, vuelto a mirar justo antes. Con `check`, sólo dice lo que haría. No corre durante una mudanza
 * (su diario existe, o `keepLegacy`): la deja con sus enlaces, que la línea vieja necesita si se corta, y el arranque
 * siguiente los retira. Devuelve las líneas para la persona y lo que retiró (o retiraría).
 * @returns {{lines:string[], retired:string[], planned:{where:string,id:string,action:string}[]}}
 */
function retireOldPlaces({ home, check = false, keepLegacy = false, env = process.env, platform = process.platform, systemRoot = '/', meanwhile = retiredMeanwhile } = {}) {
  const h = home || os.homedir();
  const res = { lines: [], retired: [], planned: [] };
  if (keepLegacy || moveInProgress(h)) return res;
  // un «queda» que sale de mirar otra vez durante el retiro, sólo si el lugar sigue ahí (ver `retiredMeanwhile`)
  // Si se calla y algo lo sigue nombrando (dos sesiones que escriben settings.json a la vez), eso sí se dice.
  // un aviso que salió igual en el arranque anterior no es una carrera con otra sesión (que no se repite de un arranque a
  // otro): sale sin las miradas de `retiredMeanwhile`, así un aviso que queda no cuesta hasta 200 ms en cada arranque.
  // `meanwhile`: esa mirada, para las pruebas que cuentan cuántas veces se espera
  const avisos = check ? null : avisosDelRetiro(h);
  const warn = (it, text) => {
    if (avisos && avisos.antes.has(text)) { res.lines.push(text); avisos.ahora.push(text); return; }
    if (!meanwhile(it.ruta)) { res.lines.push(text); if (avisos) avisos.ahora.push(text); return; }
    const raw = it.id === '.tycon-pipeline' ? rawOldStateMentions({ home: h, env }) : [];
    if (raw.length) res.lines.push(`⚠️ tycon: otra sesión retiró ${it.ruta}, pero lo sigue nombrando ${raw.join(', ')}; corregilo a mano`);
  };
  let plan;
  try { plan = oldPlacesPlan({ home: h, env, platform, systemRoot }); } catch (e) { res.lines.push(`⚠️ tycon: no pude mirar los lugares viejos (${e && e.message}); quedan como estaban`); return res; }
  for (let it of plan.filter((x) => x.retire)) {
    res.planned.push({ where: it.ruta, id: it.id, action: 'remove' });
    // la carpeta que sólo trae el registro de la instalación, mirada otra vez justo antes; nada que reescribir ni
    // permisos que mudar. El registro se COPIA a `trash/` de la casa propia (la misma regla que decide que la máquina
    // vive ahí: ownRootOf) y la carpeta se saca sin recursión: anda aunque la casa propia esté en otro disco, y si otra
    // sesión escribió algo adentro en el medio, el rmdir falla y lo de la persona queda donde estaba
    if (it.leftover) {
      if (check) { res.lines.push(`(--check) tycon: retiraría ${it.ruta}: sólo trae el registro de la instalación (harness/startup.log); el registro iría a ${path.join(tyconHome().ownRootOf(h), 'trash')}`); continue; }
      let again = null;
      try { again = oldPlacesPlan({ home: h, env, platform, systemRoot }).find((x) => x.id === it.id); } catch (_) { again = null; }
      if (!again || !again.kind) continue;
      if (!again.leftover) { warn(it, `⚠️ tycon: ${it.ruta} queda: cambió mientras lo miraba (${again.keep || 'otra cosa adentro'})`); continue; }
      // un retiro anterior que quedó a medias pudo haber sacado ya el registro (o también `harness/`): se sigue desde ahí
      let dest = null;
      const log = path.join(it.ruta, 'harness', 'startup.log');
      const sub = path.join(it.ruta, 'harness');
      if (fs.existsSync(log)) {
        try {
          dest = path.join(tyconHome().ownRootOf(h), 'trash', `.tycon-pipeline-${new Date().toISOString().replace(/[-:.]/g, '')}`);
          fs.mkdirSync(path.join(dest, 'harness'), { recursive: true });
          fs.copyFileSync(log, path.join(dest, 'harness', 'startup.log'));
        } catch (e) {
          if (e && e.code === 'ENOENT' && !fs.existsSync(it.ruta)) continue;   // otra sesión lo retiró recién
          warn(it, `⚠️ tycon: no pude retirar ${it.ruta} (${e && (e.code || e.message)}): queda como estaba`);
          continue;
        }
      }
      // la marca, antes de empezar a sacar: si el retiro queda a medias con la carpeta vacía, el arranque siguiente la
      // reconoce como resto y no como una carpeta vacía de la persona
      const mark = path.join(stateDirOf(h), LEFTOVER_MARK);
      try { fs.writeFileSync(mark, JSON.stringify({ at: new Date().toISOString(), ruta: it.ruta }) + '\n'); } catch (_) { /* sin marca, un corte con la carpeta vacía deja el aviso de siempre */ }
      try {
        if (dest) fs.unlinkSync(log);
        if (fs.existsSync(sub)) fs.rmdirSync(sub);
        fs.rmdirSync(it.ruta);
        try { fs.rmSync(mark, { force: true }); } catch (_) { /* queda: no cambia nada sin la carpeta */ }
      } catch (e) {
        if (e && e.code === 'ENOENT' && !fs.existsSync(it.ruta)) continue;
        warn(it, `⚠️ tycon: ${it.ruta} queda: apareció algo adentro mientras la retiraba, o no se dejó sacar (${e && (e.code || e.message)})${dest ? `; el registro de la instalación quedó copiado en ${dest}` : ''}; el próximo arranque lo vuelve a intentar`);
        continue;
      }
      const noted = noteOldPlaceRetired(h, it.id, 0);
      res.retired.push(it.id);
      res.lines.push(`✓ tycon: retiré ${it.ruta}: ${dest ? `sólo traía el registro de la instalación; el registro quedó en ${dest}` : 'era el resto vacío de un retiro anterior'}${noted ? '' : ` — ⚠️ no pude anotarlo en ${OLD_PLACES_NOTE}`}`);
      continue;
    }
    if (check) { res.lines.push(`(--check) tycon: retiraría ${it.ruta}: es un enlace a ${it.now}${it.rewrite ? ` (antes, ${it.rewrite} renglón(es) de la configuración de Claude Code o de Codex que lo nombran pasarían a ${it.now})` : ''}${it.permissions ? ` (y ${it.permissions} permiso(s) de settings.json que lo nombran pasarían a ${it.now})` : ''}`); continue; }
    // lo que lo nombra en la configuración de Claude Code y de Codex (ganchos y lo demás) pasa primero al lugar nuevo, con
    // respaldo; si algo no se pudo, el enlace queda y lo escrito sigue valiendo por él
    let rewritten = 0;
    let extra = [];
    if (it.rewrite) {
      const w = rewriteOldStateMentions({ home: h, env, platform });
      if (w.notes.length) { res.lines.push(`⚠️ tycon: ${it.ruta} queda: no pude reescribir todo lo que lo nombra (${w.notes.join('; ')})${w.rewritten ? `; ${w.rewritten} renglón(es) ya pasaron a ${it.now} (con respaldo)` : ''}`); continue; }
      rewritten = w.rewritten;
      extra = [
        ...(w.dropped.length ? [`${w.dropped.length} gancho(s) salieron por repetidos (ya estaban por ${it.now}): ${w.dropped.map((d) => `${d.label} ${d.event}`).join(', ')}`] : []),
        ...(w.codex ? ['Codex va a pedir aprobar otra vez los ganchos cambiados'] : []),
      ];
      let again = null;
      try { again = oldPlacesPlan({ home: h, env, platform, systemRoot }).find((x) => x.id === it.id); } catch (_) { again = null; }
      if (again && !again.kind) continue;   // otra sesión lo retiró recién
      if (!again || !again.retire || again.rewrite) {
        warn(it, `⚠️ tycon: ${it.ruta} queda: ${!again ? 'no lo pude volver a mirar' : (again.retire ? `${again.rewrite} renglón(es) lo siguen nombrando` : (again.reason || `cambió (${again.keep})`))}${rewritten ? `; ${rewritten} renglón(es) ya pasaron a ${it.now} (con respaldo)` : ''}`);
        continue;
      }
      it = again;
    }
    let moved = 0;
    if (it.permissions) {
      let r;
      try { r = retirePermissions({ from: it.ruta, to: it.now, home: h }); } catch (e) { r = { notes: [e && e.message ? e.message : String(e)] }; }
      if (r.notes.length) { res.lines.push(`⚠️ tycon: ${it.ruta} queda: no pude sacar los permisos que lo nombran (${r.notes.join('; ')})${rewritten ? `; ${rewritten} renglón(es) ya pasaron a ${it.now} (con respaldo)` : ''}`); continue; }
      moved = r.removed + r.replaced;
      // un permiso que no se pudo reescribir (el lugar nuevo fuera de la casa: `~/` no llega) seguiría nombrando un lugar
      // que ya no existe: se vuelve a contar y, si queda alguno, el enlace queda
    }
    // justo antes de sacarlo, la revisión entera otra vez (a dónde lleva, la línea de arranque, el freno y lo que lo
    // usa): entre el plan y el borrado pudo cambiar (una vuelta atrás en otra terminal, otro arranque); y un permiso que
    // no se pudo reescribir (el lugar nuevo fuera de la casa: `~/` no llega) seguiría nombrando un lugar que ya no existe
    let fresh = null;
    try { fresh = oldPlacesPlan({ home: h, env, platform, systemRoot }).find((x) => x.id === it.id); } catch (_) { fresh = null; }
    if (fresh && !fresh.kind) continue;   // otra sesión lo retiró recién
    if (!fresh || !fresh.retire || fresh.permissions || fresh.rewrite) {
      warn(it, `⚠️ tycon: ${it.ruta} queda: ${!fresh ? 'no lo pude volver a mirar' : (fresh.retire ? `${fresh.permissions} permiso(s) y ${fresh.rewrite || 0} renglón(es) lo siguen nombrando y no los puedo pasar a ${it.now}` : (fresh.reason || `cambió (${fresh.keep})`))}`);
      continue;
    }
    // la última red, antes de sacarlo: lo que nombre la carpeta vieja en esos archivos con una forma que la cuenta no ve
    // (`"$HOME"/…`, separadores mezclados) quedaría nombrando una carpeta que ya no existe
    if (it.id === '.tycon-pipeline') {
      const raw = rawOldStateMentions({ home: h, env });
      if (raw.length) { warn(it, `⚠️ tycon: ${it.ruta} queda: lo sigue nombrando ${raw.join(', ')} con una forma que no sé reescribir; corregilo a mano`); continue; }
    }
    try {
      if (!fs.lstatSync(it.ruta).isSymbolicLink()) { warn(it, `⚠️ tycon: ${it.ruta} queda: dejó de ser un enlace mientras lo retiraba${moved ? `; los ${moved} permiso(s) ya pasaron a ${it.now} (con respaldo de settings.json)` : ''}`); continue; }
      removeName(it.ruta);
    } catch (e) {
      if (e && e.code === 'ENOENT') continue;   // otra sesión lo retiró recién
      warn(it, `⚠️ tycon: no pude retirar ${it.ruta} (${e && (e.code || e.message)}): queda como estaba`);
      continue;
    }
    const noted = noteOldPlaceRetired(h, it.id, moved, rewritten);
    res.retired.push(it.id);
    // de CLAUDE.md frenan el retiro sólo las líneas con `@`; una de texto que la nombra (un comando que Claude tiene que
    // correr) deja de andar sin el enlace: no frena, pero se dice
    if (it.id === '.tycon-pipeline' && claudeMdTextMentions({ home: h, env })) {
      res.lines.push(`⚠️ tycon: CLAUDE.md todavía nombra ${it.ruta} en un renglón de texto: si es un comando, ya no anda; cambiá esa ruta por ${it.now}`);
    }
    res.lines.push(`✓ tycon: retiré ${it.ruta}: era un enlace a ${it.now}${rewritten ? `; ${rewritten} renglón(es) de la configuración de Claude Code o de Codex que lo nombraban quedaron con ${it.now} (con respaldo al lado)` : ''}${extra.length ? `; ${extra.join('; ')}` : ''}${moved ? `; ${moved} permiso(s) de settings.json que lo nombraban quedaron con ${it.now}` : ''}${noted ? '' : ` — ⚠️ no pude anotarlo en ${OLD_PLACES_NOTE}: doctor no lo va a decir, y una vuelta atrás lo repone si lo restaurado lo usa`}`);
  }
  if (avisos) avisos.guardar();
  return res;
}

// Los avisos «queda» del arranque anterior, para no repetir la espera de `retiredMeanwhile`: `{ antes, ahora, guardar }`.
// Si no se lee o no se escribe, la espera se hace igual: no saber cuesta tiempo, no un aviso
const RETIRE_NOTICES = 'old-places-notices.json';
function avisosDelRetiro(home) {
  const file = path.join(stateDirOf(home || os.homedir()), RETIRE_NOTICES);
  let antes = [];
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (Array.isArray(j)) antes = j.filter((x) => typeof x === 'string'); } catch (_) { antes = []; }
  const ahora = [];
  const guardar = () => {
    try {
      if (!ahora.length && !antes.length) return;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(ahora));
    } catch (_) { /* sin anotar, el próximo arranque vuelve a mirar: sólo cuesta la espera */ }
  };
  return { antes: new Set(antes), ahora, guardar };
}

/** ¿Un renglón de texto de CLAUDE.md (sin `@`, que no lo carga Claude) nombra la carpeta vieja del estado? */
function claudeMdTextMentions({ home, env = process.env } = {}) {
  const h = home || os.homedir();
  const TH = tyconHome();
  let text;
  try { text = fs.readFileSync(env.CLAUDE_MD_PATH || path.join(TH.claudeDir(h), 'CLAUDE.md'), 'utf8'); } catch (_) { return false; }
  const re = oldStateDirRe(h);
  return text.split('\n').some((l) => !l.includes('@') && re.test(l));
}

/**
 * Después de una vuelta atrás: un lugar viejo que retiró el arnés (su nota) y que lo restaurado vuelve a usar (la línea
 * de arranque vieja, un hook, la línea de CLAUDE.md: lo que no es un permiso) se repone como enlace a su lugar nuevo,
 * como lo dejaban las versiones de antes del retiro. Sin la nota (lo borró la persona), con algo en ese nombre o fuera
 * de la casa propia, no se toca. El arranque siguiente lo vuelve a retirar cuando ya nada lo use. Con `siempre` (lo restaurado
 * es un árbol de antes del retiro, que usa la carpeta vieja por caminos que esta cuenta no ve), se repone sin mirar si
 * algo lo usa. Devuelve las líneas.
 */
function restoreOldPlaces({ home, env = process.env, platform = process.platform, siempre = false } = {}) {
  const h = home || os.homedir();
  const TH = tyconHome();
  const out = [];
  if (!TH.livesInOwnHome(h)) return out;
  const ns = oldPlacesNoteState(h);
  const notes = ns.ok ? ns.places : { '.tycon-pipeline': true, 'tycon.json': true };
  for (const [id, ruta, now, dir] of [['.tycon-pipeline', TH.legacyStateDir(h), TH.ownStateDir(h), true], ['tycon.json', TH.legacyConfigFile(h), TH.configFile(h), false]]) {
    if (!notes[id]) continue;
    try { fs.lstatSync(ruta); continue; } catch (_) { /* no está: se mira si hace falta */ }
    const line = siempre ? { ok: false, reason: 'lo restaurado es de antes del retiro' } : (id === '.tycon-pipeline' ? startupLineKeepsOldState({ home: h, env, platform }) : { ok: true });
    const uses = line.ok ? legacyUses({ home: h, from: ruta, tree: real(PLACE().placePath(h)) }) : { ok: false };
    if (line.ok && uses.ok) continue;
    if (!fs.existsSync(now)) { out.push(`lo restaurado nombra ${ruta} y no lo repuse: ${now} no está`); continue; }
    try {
      fs.mkdirSync(path.dirname(ruta), { recursive: true });
      fs.symlinkSync(now, ruta, dir ? (platform === 'win32' ? 'junction' : 'dir') : 'file');
    } catch (e) { out.push(`lo restaurado nombra ${ruta} y no pude reponerlo (${e && (e.code || e.message)})`); continue; }
    noteOldPlaceRetired(h, id, null);
    out.push(`repuse ${ruta} → ${now}: lo restaurado lo usa (${line.ok ? uses.reason : line.reason}); el arranque siguiente lo vuelve a retirar cuando nada lo use`);
  }
  return out;
}

/**
 * La nota de los lugares viejos retirados: `{ ok, places }`. Sin nota, `ok` y `{}`; una nota que no se lee o no parsea,
 * `ok: false` (quien la usa para reponer falla cerrado: la toma como si los dos se hubieran retirado).
 */
function oldPlacesNoteState(home) {
  const file = path.join(stateDirOf(home || os.homedir()), OLD_PLACES_NOTE);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return ['ENOENT', 'ENOTDIR'].includes(e && e.code) ? { ok: true, places: {} } : { ok: false, places: {}, file }; }
  try {
    const n = JSON.parse(text);
    if (n && typeof n === 'object' && n.places && typeof n.places === 'object') return { ok: true, places: n.places };
  } catch (_) { /* no parsea */ }
  return { ok: false, places: {}, file };
}
/** Lo anotado de los lugares viejos retirados (`{ <id>: { at, permissions } }`), o `{}`. */
function readOldPlacesNote(home) { return oldPlacesNoteState(home).places; }
/** Anota en la carpeta del estado que un lugar viejo se retiró (lo dice `doctor`); `null` borra su renglón. Nunca frena. */
function noteOldPlaceRetired(home, id, permissions, rewritten = 0) {
  try {
    const dir = stateDirOf(home || os.homedir());
    const now = oldPlacesNoteState(home);
    // una nota que no se lee queda al lado, con un sello: así no se pierde el renglón del otro lugar sin que se vea
    if (!now.ok && now.file) fs.renameSync(now.file, `${now.file}.ilegible-${Date.now()}`);
    const places = now.places;
    if (permissions === null) delete places[id]; else places[id] = { at: new Date().toISOString(), permissions, ...(rewritten ? { rewritten } : {}) };
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, OLD_PLACES_NOTE), JSON.stringify({ places }, null, 2) + '\n');
    return true;
  } catch (_) { return false; /* la anotación nunca frena el arranque: quien llama lo dice */ }
}

/**
 * Lo que la `accion` de un enlace es en el plan del instalador: crearlo es `add`, repararlo o
 * re-apuntarlo es `update`, dejarlo como está (también el que apunta a otro clon y no se mueve) es `keep`. Una carpeta
 * real o un `--link` inválido no son del arnés: no van al plan (null).
 */
function planAction(accion) {
  return { created: 'add', repaired: 'update', repointed: 'update', unchanged: 'keep', 'other-clone': 'keep' }[accion] || null;
}
/** Anota las piezas del plan en el temporal del instalador (`TYCON_PLAN_PIECES`), con la forma de su reporte. */
function appendPlan(file, entries) {
  if (!file || !entries.length) return;
  try { fs.appendFileSync(file, entries.map((p) => `link\t${p.where}\t${p.id}\t${p.action}\n`).join('')); }
  catch (e) { process.stderr.write(`⚠ tycon: no pude anotar los enlaces en el plan del instalador (${e && e.message})\n`); }
}

// ── LOS ENLACES DEL REPO ÚNICO ─────────────────────────────────────────────────────────────────────
// En el repo público el clon trae el arnés Y agent-skills juntos (skills/ y agents/ en su raíz). Todo lo que busca a
// agent-skills —los lectores de TYCON_SKILLS_DIR, rutas fijas del código y los prompts, que nombran las skills instaladas—
// tiene que encontrarlo sin ninguna variable puesta: tres enlaces más, con las reglas de `asegurarEnlace()`.
//   · las skills instaladas → el clon · agents de Claude Code → <clon>/agents · skills de Claude Code → <clon>/skills.
//   · «Válido» es por enlace: si ya apunta a otro lado que sirve, NO se mueve y se dice —así un clon de
//     repo único corrido en una máquina del equipo no le roba sus enlaces—.
//   · Si ~/.claude/skills o ~/.claude/agents ya son carpetas reales (quien usa Claude Code con algo propio) —o un enlace
//     a una carpeta propia, que es lo mismo visto desde Claude— no se pisan ni se mueven:
//     adentro va un enlace por entrada del clon. Una entrada ajena con el mismo nombre no se toca y se nombra; en cada
//     corrida se agregan las nuevas y se sacan los enlaces SUYOS que quedaron colgados (su destino escrito cae bajo
//     <clon>/skills/ o <clon>/agents/ y ya no existe), y los enlaces duros que anotó cuya entrada ya no está en el clon
//     Un colgado ajeno no se toca, ni un archivo propio con el nombre de uno de esos duros.
//   · El clon del equipo (sin skills/ en la raíz) no aplica: no se imprime ni se toca nada.
// Windows: el enlace a una carpeta es un junction; el enlace por entrada a un ARCHIVO (cada revisor es un `.md`) prueba
// primero el enlace de archivo, que pide modo desarrollador; si Windows lo niega, un enlace duro; si tampoco, se dice y no
// se escribe (ver linkOne más abajo). Se mide con un creador de enlaces inyectado; en un Windows de verdad lo mide el
// paso `scenarios` del pipeline de Windows.
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } };
const isRealDir = (p) => { try { return fs.lstatSync(p).isDirectory(); } catch (_) { return false; } };   // un enlace no cuenta
// ¿`d` es la carpeta `sub` (agents o skills) de OTRO árbol del arnés? Lo es si se llama así y al lado tiene
// skills/tycon-pipeline como carpeta REAL. Un enlace no cuenta: la carpeta propia de alguien, una vez que este instalador
// le dejó adentro su enlace por entrada `tycon-pipeline`, no pasa a ser «otro clon».
const isOtherTree = (sub) => (d) => path.basename(d) === sub && isRealDir(path.join(path.dirname(d), 'skills', 'tycon-pipeline'));
const REPO_LINKS = [
  { id: 'agent-skills', sub: '', entries: false, valid: (d) => fs.existsSync(path.join(d, 'skills', 'tycon-pipeline')) },
  { id: 'agents', sub: 'agents', entries: true, valid: isOtherTree('agents') },
  { id: 'skills', sub: 'skills', entries: true, valid: isOtherTree('skills') },
];
/** ¿El clon es el repo único? (trae skills/tycon-pipeline y agents/ en su raíz) */
function isSingleRepo(dir) {
  return !!dir && fs.existsSync(path.join(dir, 'skills', 'tycon-pipeline')) && isDir(path.join(dir, 'agents'));
}

// ── LA MÁQUINA DEL EQUIPO EN LA TRANSICIÓN ─────────────────────────────────────────────────────────────────────────
// Cuando los dos repos internos se unen en uno, el clon del arnés de CADA máquina del equipo trae
// skills/ y agents/ en su raíz —o sea, `isSingleRepo()` da sí—, pero la máquina sigue como estaba: su clon viejo de
// agent-skills es una carpeta real en las skills instaladas, y las skills y los agents de Claude Code son enlaces a su
// interior. Con las reglas de arriba el instalador diría tres líneas en CADA arranque
// de CADA máquina, también con --check —«hay una carpeta real, no un enlace: no la piso» y dos «apunta a otro lado que
// sirve… no lo muevo»—. No hay nada que arreglar ahí: es el estado esperado hasta que la llave `update.skills_source`
// re-apunte ese clon. Un aviso que suena siempre y no pide nada es ruido, y el ruido tapa al aviso que sí importa.
//
// `separateSkillsClone()` reconoce ESE estado, y nada más: este clon es unido, y las skills instaladas son OTRO clon de
// git que sirve como agent-skills (trae skills/tycon-pipeline y agents/). Vale la carpeta real (la máquina del equipo) y
// el enlace a un clon viejo que vive en otra carpeta; NO vale un enlace a otro árbol entero del arnés (un clon
// descartable corrido en esta máquina: eso se sigue diciendo), ni una carpeta que no es un clon de git, ni una que no
// trae las skills. Callar vale sólo para el estado conocido.
// En ese estado `ensureRepoLinks()` no aplica: no imprime, no mueve y no anota piezas. Y
// NUNCA apunta nada a este clon, ni siquiera un enlace que falta: si `main` volviera a un commit de antes de la unión,
// ese enlace quedaría colgado. Quién lo dice: `harness.js doctor`, una vez, como dato.
// `isSingleRepo()` es el criterio que también usan el exportador y la CI.
/**
 * @returns {string|null} la ruta real del clon aparte de agent-skills del que esta máquina lee las skills, o null si
 *   este clon no es unido o la máquina no está en ese estado
 */
function separateSkillsClone({ clone, home } = {}) {
  const given = path.resolve(clone || RAIZ);
  const c = real(given) || given;
  if (!isSingleRepo(c)) return null;
  const e = estadoEnlace({ enlace: tyconHome().installedSkillsDir(home || os.homedir()) });
  let dir = null;
  if (e.estado === 'carpeta') dir = real(e.ruta);
  else if (e.estado === 'enlace' && !esClonDelArnes(e.destinoReal)) dir = e.destinoReal;
  if (!dir || dir === c) return null;
  if (!isSingleRepo(dir)) return null;                        // no trae skills/tycon-pipeline y agents/: no es un agent-skills
  if (!fs.existsSync(path.join(dir, '.git'))) return null;    // una carpeta suelta, no un clon
  return dir;
}

// ── LAS SKILLS DE LA CUENTA EN EL CLON VIEJO ──────────────────────────────────────────────────────────────────────────
// Claude Code baja las skills de la cuenta a ~/.claude/skills/synced/. En la transición, ~/.claude/skills es un enlace
// al interior del clon viejo de agent-skills, y ese repo no ignora `skills/synced/` (el unido sí, en su .gitignore):
// quedan cientos de archivos sueltos adentro del clon viejo, que un `git add -A` stagearía. Ese repo no se toca; lo que se escribe es su `.git/info/exclude`, que es LOCAL de esa máquina y no se
// versiona: una línea que sólo agrega «ignorar», no borra ni mueve nada.
//   · si `skills/synced/` ya está ignorado —por esa línea, por un .gitignore del repo o por el global— no se toca nada;
//   · con --check dice qué haría y no escribe;
//   · si git no contesta (no está, la carpeta no es un repo de verdad, se colgó) CALLA y no escribe: no es un freno,
//     es una comodidad. Lo peor que pasa es que los archivos quedan sueltos, y el freno del `git add -A` en
//     ese árbol (GIT-C4 del safety-guard) sigue frenando.
const SYNCED_SKILLS = 'skills/synced/';
/**
 * @returns {{action:'already'|'would-add'|'added'|'unknown', file?:string, why?:string}}
 */
function ignoreSyncedSkills({ dir, check = false, git = 'git' } = {}) {
  const { spawnSync } = require('child_process');
  const run = (args) => spawnSync(git, ['-C', dir, ...args], { windowsHide: true, encoding: 'utf8', timeout: 10000 });
  // la raíz del repo tiene que ser ESA carpeta: si no es un repo de verdad (un `.git` vacío), git sigue subiendo y
  // contestaría por el repo de una carpeta madre, y el exclude se escribiría en otro lado
  const top = run(['rev-parse', '--show-toplevel']);
  if (top.status !== 0 || real(top.stdout.trim()) !== real(dir)) return { action: 'unknown', why: 'no es la raíz de un repo de git' };
  // `--no-index`: la pregunta es por el patrón, aunque algo de ahí estuviera en el índice. 0 = ignorado · 1 = no · otro = no sé
  const asked = run(['check-ignore', '-q', '--no-index', `${SYNCED_SKILLS}x`]);
  if (asked.status === 0) return { action: 'already' };
  if (asked.status !== 1) return { action: 'unknown', why: (asked.error && asked.error.code) || `check-ignore salió ${asked.status}` };
  // dónde vive el exclude de ESE repo (si es un worktree, `.git` es un archivo y el exclude está en el repo común)
  const where = run(['rev-parse', '--git-path', 'info/exclude']);
  if (where.status !== 0 || !where.stdout.trim()) return { action: 'unknown', why: 'rev-parse --git-path no contestó' };
  const file = path.resolve(dir, where.stdout.trim());
  let body = '';
  try { body = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') return { action: 'unknown', why: e.code || e.message }; }
  if (body.split(/\r?\n/).some((l) => l.trim() === SYNCED_SKILLS)) return { action: 'already', file };
  if (check) return { action: 'would-add', file };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const sep = body && !body.endsWith('\n') ? '\n' : '';
    fs.appendFileSync(file, `${sep}# tycon: las skills de la cuenta de Claude (Claude Code las baja a ~/.claude/skills/synced/)\n${SYNCED_SKILLS}\n`);
  } catch (e) { return { action: 'unknown', why: e.code || e.message }; }
  return { action: 'added', file };
}

// ── EL ENLACE DE UN ARCHIVO ─────────────────────────────────────────────────────────────────────────────────────────
// Una carpeta se enlaza con un junction en Windows (no pide permisos). Un ARCHIVO (cada revisor es un `.md`) no admite
// junction: se prueba primero el enlace de archivo, que en Windows pide el «modo desarrollador»; si lo niega, un enlace
// duro (mismo archivo en el mismo disco, no pide permisos); si tampoco, se dice («no pude enlazar») y no se escribe nada.
// El enlace duro se reconoce en la corrida siguiente por ser el mismo archivo (dispositivo e inodo), no por su nombre.
// Si git reemplaza el archivo del clon (un pull que lo cambia), el duro queda con el contenido viejo y deja de ser el mismo
// archivo: como está anotado (ver «LOS ENLACES DUROS QUE CREÓ EL ARNÉS»), la corrida siguiente lo rehace, no lo nombra
// como entrada que choca.
// `links` se inyecta en las pruebas (canonical-path.test.sh): en Linux y Mac el enlace de archivo no falla nunca.
// `TYCON_TEST_DENY_FILE_LINK=1` (sólo pruebas) hace fallar el enlace de archivo con EPERM, como en un Windows sin modo
// desarrollador: la prueba de la mudanza y el ensayo de Windows corren en máquinas que sí lo crean, y sin esto el camino
// del enlace duro no se ejercita fuera de las pruebas de esta biblioteca.
const denyFileLink = () => process.env.TYCON_TEST_DENY_FILE_LINK === '1';
const DEFAULT_LINKS = {
  symlink: (t, w, type) => {
    if (type === 'file' && denyFileLink()) { const e = new Error(`EPERM: enlace de archivo negado (TYCON_TEST_DENY_FILE_LINK) '${w}'`); e.code = 'EPERM'; throw e; }
    fs.symlinkSync(t, w, type);
  },
  link: (t, w) => fs.linkSync(t, w),
  platform: process.platform,
};
// `{ bigint: true }`: en Windows el ID de archivo de NTFS pasa de 2^53 y como Number pierde los bits bajos: dos archivos
// distintos darían el mismo `ino`. Igual que apply-hooks.js.
const sameFile = (a, b) => {
  try {
    const x = fs.lstatSync(a, { bigint: true }); const y = fs.statSync(b, { bigint: true });
    return !x.isSymbolicLink() && x.isFile() && x.ino === y.ino && x.dev === y.dev;
  } catch (_) { return false; }
};

// ── LOS ENLACES DUROS QUE CREÓ EL ARNÉS ─────────────────────────────────────────────────────────────────────────────
// Un enlace duro es un archivo común: cuando el revisor se borra del clon no queda «colgado», así que sin un registro ni la
// limpieza de linkEntries ni el desinstalador lo reconocerían como del arnés, y la copia quedaría en los agents de Claude Code para
// siempre, sin aviso. Por eso se anota cada duro que se crea en hard-links.json de la carpeta del estado: la ruta, el archivo del
// clon al que se enlazó y su identidad (dispositivo, inodo, fecha de modificación y tamaño, en bigint). Una entrada
// anotada es del arnés MIENTRAS el archivo siga siendo ése: si la persona lo reemplazó por uno suyo con el mismo nombre,
// la identidad no coincide y no se toca. La fecha de modificación cuida el inodo reusado (el sistema puede darle el mismo
// número a un archivo nuevo una vez borrados los dos nombres del viejo).
// Límite declarado: si alguien edita el revisor EN EL LUGAR (mismo archivo, otra fecha) y además lo borra del clon antes de
// la corrida siguiente, la identidad ya no coincide y el duro queda: se prefiere dejar un archivo de más a borrar uno ajeno.
// Si el registro está ilegible no se escribe ni se limpia por él (se dice en una línea).
const hardLinksFile = (home) => path.join(stateDirOf(home || os.homedir()), 'hard-links.json');
const fileId = (p) => {
  try {
    const s = fs.lstatSync(p, { bigint: true });
    if (s.isSymbolicLink() || !s.isFile()) return null;
    return { dev: String(s.dev), ino: String(s.ino), mtime: String(s.mtimeNs), size: String(s.size) };
  } catch (_) { return null; }
};
const sameId = (a, b) => !!a && !!b && a.dev === b.dev && a.ino === b.ino && a.mtime === b.mtime && a.size === b.size;
// la ruta comparable: la carpeta resuelta (/var y /private/var son la misma) y el nombre tal cual
const linkKey = (p) => { const d = path.dirname(path.resolve(p)); return path.join(real(d) || d, path.basename(p)); };
const under = (p, roots) => roots.some((r) => adentro(p, r));
/** @returns {{links:{where:string,target:string,id:object}[], broken:string|null}} */
function readHardLinks(home) {
  let raw;
  try { raw = fs.readFileSync(hardLinksFile(home), 'utf8'); }
  catch (e) { return e && e.code === 'ENOENT' ? { links: [], broken: null } : { links: [], broken: (e && (e.code || e.message)) || 'error' }; }
  try {
    const d = JSON.parse(raw);
    if (d && Array.isArray(d.links)) return { links: d.links.filter((x) => x && typeof x.where === 'string' && typeof x.target === 'string' && x.id), broken: null };
  } catch (_) { /* cae abajo */ }
  return { links: [], broken: 'ilegible' };
}
function writeHardLinks(home, links) {
  const file = hardLinksFile(home);
  if (!links.length) { try { fs.unlinkSync(file); } catch (e) { if (!(e && e.code === 'ENOENT')) throw e; } return; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify({ schema: 1, links }, null, 2) + '\n');
  fs.renameSync(tmp, file);
}
/**
 * ¿`where` es un enlace duro que creó el arnés y sigue siendo ése? Con `tree`, además, sólo si se enlazó a un archivo de
 * ese árbol. Lo usa el desinstalador: un archivo real con ese nombre que no está anotado (o que ya no es el anotado) es
 * de la persona.
 */
function ownHardLink({ where, home, tree = null } = {}) {
  if (!where) return false;
  const rec = readHardLinks(home).links.find((x) => x.where === linkKey(where));
  if (!rec || !sameId(rec.id, fileId(where))) return false;
  if (tree && !under(rec.target, [path.resolve(tree), real(tree)].filter(Boolean))) return false;
  return true;
}
/** Lo saca del registro (el desinstalador, después de borrarlo). @returns {boolean} false si el registro está ilegible */
function forgetHardLink({ where, home } = {}) {
  const reg = readHardLinks(home);
  if (reg.broken) return false;
  const left = reg.links.filter((x) => x.where !== linkKey(where));
  if (left.length !== reg.links.length) writeHardLinks(home, left);
  return true;
}
/** @returns {{kind:'symlink'|'junction'|'dir'|'hard'}} o tira con `fileWhy`/`hardWhy` si un archivo no se pudo enlazar */
function linkOne(target, where, links) {
  const L = Object.assign({}, DEFAULT_LINKS, links || {});
  if (isDir(target)) {
    const type = L.platform === 'win32' ? 'junction' : 'dir';
    L.symlink(target, where, type);
    return { kind: type };
  }
  let fileWhy;
  try { L.symlink(target, where, 'file'); return { kind: 'symlink' }; } catch (e) { fileWhy = (e && (e.code || e.message)) || 'error'; }
  try { L.link(target, where); return { kind: 'hard' }; } catch (e) {
    const err = new Error('no pude enlazar');
    err.unlinked = true; err.fileWhy = fileWhy; err.hardWhy = (e && (e.code || e.message)) || 'error';
    throw err;
  }
}

/** Un enlace por entrada de `src` dentro de la carpeta real `dir`. Nunca pisa lo que no es suyo. */
function linkEntries({ dir, src, written, id, check, links, home, extra = [], retire = [], retireNames = [], protect = [] }) {
  // `toAdd`/`toRemove`: los nombres que agregaría o sacaría (el plan del instalador)
  // `hard`: los que quedaron como enlace duro · `unlinked`: archivos que no se pudieron enlazar de ninguna forma
  // `registry`: por qué no se pudo leer el registro de enlaces duros (null si se leyó)
  // `extra`: las entradas de los paquetes activos ({ name, src }); `retire`: las carpetas de los paquetes que la organización
  // no activa — un enlace suyo que apunta ahí se saca (`retired`: los nombres que salieron por eso)
  const out = { added: 0, removed: 0, clashes: [], failed: [], inPlace: [], toAdd: [], toRemove: [], hard: [], unlinked: [], registry: null, retired: [] };
  // los enlaces duros que creó el arnés (ver «LOS ENLACES DUROS QUE CREÓ EL ARNÉS»)
  const reg = readHardLinks(home); let dirty = false;
  out.registry = reg.broken;
  const recOf = (where) => reg.links.find((x) => x.where === linkKey(where));
  const ours = (where) => { const r = recOf(where); return !!r && sameId(r.id, fileId(where)); };
  const drop = (where) => { const k = linkKey(where); const n = reg.links.length; reg.links = reg.links.filter((x) => x.where !== k); if (reg.links.length !== n) dirty = true; };
  const record = (where, target) => {
    const idNow = fileId(where); const r = recOf(where);
    if (!idNow || (r && sameId(r.id, idNow))) return;
    drop(where); reg.links.push({ where: linkKey(where), target: real(target) || path.resolve(target), id: idNow }); dirty = true;
  };
  let names = [];
  try { names = fs.readdirSync(src).filter((n) => !n.startsWith('.')).sort(); } catch (_) { names = []; }
  // primero lo del núcleo y después lo de cada paquete activo; un nombre de paquete que el núcleo ya trae no se enlaza y se nombra
  const targets = new Map(names.map((n) => [n, path.join(src, n)]));
  for (const x of extra) {
    // (los choques con el núcleo o entre paquetes ya los separa y los dice pack-pieces.js: acá no llegan)
    if (targets.has(x.name)) { out.clashes.push(`${id}/${x.name} (del paquete ${x.pack}: ya hay una entrada con ese nombre)`); continue; }
    targets.set(x.name, x.src);
  }
  const underRetire = (abs) => retire.some((r) => adentro(abs, r));
  // una entrada que el árbol ya no trae en su lugar de antes y sí dentro de un paquete inactivo (se mudó a un paquete que la
  // organización no activa): su enlace viejo sale por colgado, y cuenta como pieza de ese paquete
  const movedToInactive = (name) => retireNames.includes(name) && !targets.has(name);
  // lo que apunta a una carpeta protegida (la de paquetes, con la configuración ilegible) no se saca en esta corrida
  const isProtected = (abs) => !!abs && protect.some((r) => adentro(abs, r));
  for (const [name, target] of targets) {
    const where = path.join(dir, name);
    // una entrada del clon que es ella misma un enlace colgado no se enlaza: el enlace nacería colgado, el barrido de
    // abajo lo sacaría en esta misma corrida y la línea «1 agregado y 1 sacado» saldría en todas
    if (!fs.existsSync(target)) continue;
    const e = estadoEnlace({ enlace: where });
    if (e.estado === 'enlace' && e.destinoReal === real(target)) { out.inPlace.push(name); continue; }
    if (e.estado === 'archivo' && sameFile(where, target)) {   // su enlace duro: se anota (o se re-anota, si cambió)
      if (!check) record(where, target);
      out.inPlace.push(name); continue;
    }
    // su enlace duro, pero git reemplazó el archivo del clon (un pull): ya no es el mismo archivo, y se rehace
    const stale = e.estado === 'archivo' && ours(where);
    if (e.estado !== 'falta' && e.estado !== 'colgado' && !stale) { out.clashes.push(`${id}/${name}`); continue; }   // una entrada ajena: no se toca
    if (check) { out.added++; out.toAdd.push(name); continue; }
    try {
      if (e.estado === 'colgado') borrarEnlace(where);
      if (stale) { fs.unlinkSync(where); drop(where); }
      const made = linkOne(target, where, links);
      if (made.kind === 'hard') { out.hard.push(name); record(where, target); }
      out.added++; out.inPlace.push(name);
    } catch (err) {
      if (err && err.unlinked) out.unlinked.push({ name: `${id}/${name}`, why: `enlace de archivo: ${err.fileWhy}; enlace duro: ${err.hardWhy}` });
      else out.failed.push({ name: `${id}/${name}`, why: (err && (err.code || err.message)) || 'error' });
    }
  }
  // lo suyo por enlace duro cuya entrada ya no está en el clon: se saca sólo si sigue siendo el archivo anotado y se
  // enlazó a ESTE clon (`written`); si la persona lo reemplazó por uno suyo, se olvida y no se toca
  const dirKey = linkKey(path.join(dir, '_'));
  for (const rec of reg.links.slice()) {
    if (path.dirname(rec.where) !== path.dirname(dirKey)) continue;
    const name = path.basename(rec.where);
    if (targets.has(name) && fs.existsSync(targets.get(name))) continue;   // sigue en el clon: lo vio el bucle de arriba
    if (!under(rec.target, written.map((w) => real(w) || path.resolve(w)))) continue;   // de otro clon
    if (isProtected(rec.target)) continue;
    const where = path.join(dir, name);
    if (!sameId(rec.id, fileId(where))) { if (!check) drop(where); continue; }
    const isPack = underRetire(rec.target) || movedToInactive(name);
    if (check) { out.removed++; out.toRemove.push(name); if (isPack) out.retired.push(name); continue; }
    try { fs.unlinkSync(where); drop(where); out.removed++; if (isPack) out.retired.push(name); } catch (err) { out.failed.push({ name: `${id}/${name}`, why: (err && (err.code || err.message)) || 'error' }); }
  }
  if (dirty && !check && !reg.broken) {
    try { writeHardLinks(home, reg.links); }
    catch (err) { out.registry = `no pude escribirlo (${(err && (err.code || err.message)) || 'error'})`; }
  }
  // lo suyo colgado: un enlace cuyo destino escrito cae bajo la carpeta del clon y ya no existe (la entrada se borró)
  let mine = [];
  try { mine = fs.readdirSync(dir); } catch (_) { mine = []; }
  for (const name of mine) {
    const where = path.join(dir, name);
    const e = estadoEnlace({ enlace: where });
    // un enlace suyo a un paquete que la organización ya no activa: se saca el NOMBRE (el paquete sigue en el árbol)
    if (e.estado === 'enlace' && e.destino && !targets.has(name) && (underRetire(path.resolve(dir, e.destino)) || (e.destinoReal && underRetire(e.destinoReal)))) {
      if (check) { out.removed++; out.toRemove.push(name); out.retired.push(name); continue; }
      try { borrarEnlace(where); out.removed++; out.retired.push(name); } catch (err) { out.failed.push({ name: `${id}/${name}`, why: (err && (err.code || err.message)) || 'error' }); }
      continue;
    }
    if (e.estado !== 'colgado' || !e.destino) continue;
    const abs = path.resolve(dir, e.destino);
    if (!written.some((w) => adentro(abs, w, { estricto: true }))) continue;
    if (isProtected(abs)) continue;
    if (check) { out.removed++; out.toRemove.push(name); if (movedToInactive(name)) out.retired.push(name); continue; }
    try { borrarEnlace(where); out.removed++; if (movedToInactive(name)) out.retired.push(name); } catch (err) { out.failed.push({ name: `${id}/${name}`, why: (err && (err.code || err.message)) || 'error' }); }
  }
  return out;
}

// ── LAS CARPETAS DE SKILLS Y AGENTES, SIEMPRE REALES ─────────────────────────────────────────────────────────────
// Un enlace a la carpeta ENTERA del árbol en `~/.claude/skills` (o `agents`) haría que lo que Claude Code
// sincroniza ahí (`skills/synced`, cada ~10 minutos) y lo que el dev crea (una skill o un agente propio) cayera adentro del
// arnés, y la actualización lo perdería. Por eso son siempre carpetas del dev con un enlace por entrada del arnés, y una
// máquina con la forma vieja (el enlace entero) se convierte sola la próxima vez que corre el aplicador (en cada arranque): lo que no es del
// arnés se MUEVE a la carpeta real. Nada se borra a través del enlace: se quita el enlace mismo.

const CONVERT_TMP_MARK = '.tycon-new-';
const CONVERT_ASIDE_MARK = '.tycon-aparte';

/**
 * Los nombres que el ARNÉS pone en `<árbol>/<lado>` (`skills` o `agents`): los que nombra el manifiesto de una versión
 * bajada (`.tycon-release.json`) o, en un clon, los que git rastrea; más lo de terceros (`third-party-skills.json`) y la
 * capa del equipo (`.tycon-team.json`). `null` si no se puede saber: entonces no se mueve nada.
 */
function ownedNames(tree, side) {
  const names = new Set();
  const addPath = (p) => {
    const parts = String(p || '').split(/[\\/]+/).filter(Boolean);
    // la PRIMERA aparición: una skill del arnés puede traer su propia subcarpeta `skills/` adentro
    const i = parts.indexOf(side);
    if (i >= 0 && i + 1 < parts.length) names.add(parts[i + 1]);
  };
  const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
  let known = false;
  const manifest = readJson(path.join(tree, '.tycon-release.json'));
  if (manifest && Array.isArray(manifest.files)) { known = true; for (const f of manifest.files) if (f && typeof f.path === 'string' && f.path.startsWith(`${side}/`)) addPath(f.path); }
  else if (fs.existsSync(path.join(tree, '.git'))) {
    const r = require('child_process').spawnSync('git', ['-C', tree, 'ls-files', '-z', '--', side], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    if (r.status === 0) { known = true; for (const f of String(r.stdout || '').split('\0').filter(Boolean)) addPath(f); }
  }
  if (!known) return null;
  const third = readJson(path.join(tree, 'scripts', 'publishing', 'third-party-skills.json'));
  const list = third && (Array.isArray(third.third_party) ? third.third_party : (Array.isArray(third.thirdParty) ? third.thirdParty : []));
  for (const t of list || []) for (const c of [t && t.target, ...((t && Array.isArray(t.links)) ? t.links : [])]) if (typeof c === 'string') addPath(c);
  const team = readJson(path.join(tree, '.tycon-team.json'));
  if (team && Array.isArray(team.files)) for (const f of team.files) if (f && typeof f.path === 'string') addPath(f.path);
  return names;
}

/** Mueve `from` a `to`: renombre; en otro disco, copia y borra. Tomado (Windows) → tira, sin dejar nada a medias. */
function moveEntry(from, to) {
  try { fs.renameSync(from, to); return; } catch (e) { if (!e || e.code !== 'EXDEV') throw e; }
  fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false });
  fs.rmSync(from, { recursive: true, force: true });
}

/**
 * Junta `from` adentro de `to` sin pisar nada: lo que falta se mueve, dos carpetas se juntan adentro, dos archivos
 * iguales quedan en uno. Lo que choca (mismo nombre, otro contenido) queda en `from` y va a `out.same`; lo que no se
 * pudo mover (tomado), a `out.failed`.
 */
function mergeInto(from, to, out) {
  const why = (e) => (e && (e.code || e.message)) || 'error';
  let a, b = null;
  try { a = fs.lstatSync(from); } catch (_) { return; }
  try { b = fs.lstatSync(to); } catch (_) { b = null; }
  if (!b) { try { moveEntry(from, to); } catch (e) { out.failed.push(`${from} (${why(e)})`); } return; }
  if (a.isDirectory() && b.isDirectory() && !a.isSymbolicLink() && !b.isSymbolicLink()) {
    let names;
    try { names = fs.readdirSync(from); } catch (e) { out.failed.push(`${from} (${why(e)})`); return; }
    for (const n of names) mergeInto(path.join(from, n), path.join(to, n), out);
    try { if (!fs.readdirSync(from).length) fs.rmdirSync(from); } catch (e) { out.failed.push(`${from} (${why(e)})`); }
    return;
  }
  if (a.isFile() && b.isFile() && a.size === b.size) {
    try { if (fs.readFileSync(from).equals(fs.readFileSync(to))) { fs.unlinkSync(from); return; } } catch (e) { out.failed.push(`${from} (${why(e)})`); return; }
  }
  out.same.push(from);
}

/** Las carpetas temporales que dejó una conversión cortada al lado de `where`. */
function convertTmps(where) {
  const dir = path.dirname(where), base = `${path.basename(where)}${CONVERT_TMP_MARK}`;
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { return []; }
  return names.filter((n) => n.startsWith(base)).map((n) => path.join(dir, n)).filter((p) => { try { const s = fs.lstatSync(p); return s.isDirectory() && !s.isSymbolicLink(); } catch (_) { return false; } });
}

/**
 * Convierte `where` (un enlace a la carpeta entera `src` del árbol, o ya una carpeta real con temporales de un corte) en
 * una carpeta real con lo que no es del arnés adentro. `{ status, moved, held, line }`: `converted` · `merged` (había una
 * temporal de un corte) · `held` (algo propio no se pudo mover: todo vuelve a su lugar, el enlace queda) · `unknown`
 * (no se sabe qué es del arnés: no se toca) · `foreign` (hay una temporal, pero `where` no es la forma vieja: un enlace
 * propio del dev o un archivo; no se toca nada) · `plan` (con `check`). Con `converted`/`merged`, si algo quedó en una
 * temporal (tomado) la línea empieza con ⚠️; lo que estaba dos veces con distinto contenido no traba nada: una versión
 * queda en `<where>.tycon-aparte/` y la línea lo dice una vez.
 */
function convertWholeLink({ where, src, side, tree, check = false }) {
  const st = estadoEnlace({ enlace: where });
  // sólo la forma vieja (un enlace a la carpeta entera de ESTE árbol) se quita; un enlace propio del dev, nunca. Uno
  // colgado no lleva a nada: se trata como si faltara
  const isWhole = st.estado === 'enlace' && samePath(st.destinoReal, real(src));
  const tmps = convertTmps(where);
  if (!isWhole && st.estado !== 'carpeta' && st.estado !== 'falta' && st.estado !== 'colgado') {
    const what = st.estado === 'enlace' ? `es un enlace tuyo a ${st.destino}` : `es un ${st.estado}`;
    return { status: 'foreign', moved: [], held: [], line: `⚠️ tycon: quedó ${tmps.join(', ')} de una conversión cortada, y ${where} no es la carpeta entera del arnés (${what}): no toco ninguno de los dos. Lo de la temporal es tuyo: movelo a donde lo quieras` };
  }
  const owned = isWhole ? ownedNames(tree, side) : new Set();
  if (owned === null) return { status: 'unknown', moved: [], held: [], line: `⚠️ tycon: ${where} es un enlace a la carpeta entera del arnés y no sé qué es del arnés en ${src} (sin manifiesto ni git): no la convierto` };
  // De dónde sale lo propio: la carpeta del árbol activo y, en una versión bajada, la de la versión ANTERIOR. La primera
  // conversión de una máquina instalada corre en la actualización que la trae, DESPUÉS del cambio de versión: lo que el
  // dev escribió a través del enlace entero quedó en la versión que acaba de pasar a `previous`
  const sources = [{ dir: src, owned }];
  // (sólo entre dos versiones BAJADAS, con su manifiesto: un clon que se llame `harness` no tiene «versión anterior»)
  const isRelease = (t) => fs.existsSync(path.join(t, '.tycon-release.json'));
  if (isWhole && path.basename(tree) === 'harness' && isRelease(tree)) {
    const prevTree = path.join(path.dirname(tree), 'previous');
    const prevOwned = real(prevTree) && !samePath(real(prevTree), real(tree)) && isRelease(prevTree) ? ownedNames(prevTree, side) : null;
    if (prevOwned) sources.push({ dir: path.join(prevTree, side), owned: prevOwned });
  }
  const entries = [];
  if (isWhole) {
    for (const s of sources) {
      let names = [];
      try { names = fs.readdirSync(s.dir); } catch (_) { names = []; }
      for (const n of names) if (!s.owned.has(n) && n !== '.DS_Store') entries.push({ n, from: s.dir });
    }
  }
  if (check) return { status: 'plan', moved: entries.map((e) => e.n), held: [], line: `(--check) ✓ tycon: ${where} pasaría a carpeta tuya (${entries.length} cosa(s) tuya(s) que hoy están adentro del arnés)` };
  if (st.estado === 'colgado') borrarEnlace(where);
  // la temporal: la de un corte (se retoma) o una nueva
  const tmp = tmps[0] || `${where}${CONVERT_TMP_MARK}${process.pid}`;
  const why = (e) => (e && (e.code || e.message)) || 'error';
  // lo que choca (mismo nombre, otro contenido) y lo que no se pudo mover (tomado) se dicen por separado: el primero lo
  // resuelve el dev, el segundo se arregla solo cuando el programa lo suelta
  const tell = (out) => out.failed.length ? `no pude mover ${out.failed.join(', ')} (lo más común: algún programa lo tiene abierto; se reintenta en el próximo arranque)` : '';
  // Lo que está dos veces con contenido distinto (un corte y Claude Code que lo volvió a bajar, o el dev que lo editó)
  // no traba la conversión ni se avisa en cada arranque: una de las versiones queda en `<where>.tycon-aparte/`, que
  // Claude Code no lee, y se dice una vez. No se pierde ninguna
  const aside = `${where}${CONVERT_ASIDE_MARK}`;
  const setAside = (out, roots) => {
    const kept = [];
    // si alguien puso ahí un enlace o un archivo, no se escribe a través de él: queda como «no se pudo mover»
    const a = estadoEnlace({ enlace: aside }).estado;
    if (a !== 'carpeta' && a !== 'falta') { out.failed.push(...out.same.map((p) => `${p} (${aside} no es una carpeta)`)); out.same = []; return kept; }
    for (const p of out.same) {
      const root = roots.find((r) => adentro(p, r)) || path.dirname(p);
      let dst = path.join(aside, path.relative(root, p));
      for (let i = 2; fs.existsSync(dst); i++) dst = `${path.join(aside, path.relative(root, p))}-${i}`;
      try { fs.mkdirSync(path.dirname(dst), { recursive: true }); moveEntry(p, dst); kept.push(path.relative(aside, dst)); } catch (e) { out.failed.push(`${p} (${why(e)})`); continue; }
      // las carpetas que quedaron vacías al sacarlo (hasta la raíz, sin ella): si no, el nombre seguiría en el árbol
      for (let d = path.dirname(p); adentro(d, root, { estricto: true }); d = path.dirname(d)) {
        try { if (fs.readdirSync(d).length) break; fs.rmdirSync(d); } catch (_) { break; }
      }
    }
    out.same = [];
    return kept;
  };
  const apart = [];
  const moved = [];
  if (isWhole) {
    fs.mkdirSync(tmp, { recursive: true });
    const out = { same: [], failed: [] };
    const origin = new Map();
    for (const { n, from } of entries) {
      const dst = path.join(tmp, n), fresh = !fs.existsSync(dst), was = out.same.length + out.failed.length;
      mergeInto(path.join(from, n), dst, out);
      if (fresh && out.same.length + out.failed.length === was) { moved.push(n); origin.set(n, from); }
    }
    // la versión del árbol que choca con la de la temporal sale del árbol: a la carpeta de lo apartado
    if (out.same.length) apart.push(...setAside(out, sources.map((s) => s.dir)));
    if (out.failed.length) {
      // algo propio no se movió: TODO lo de la temporal (lo de esta corrida y lo de un corte anterior) vuelve a su lugar y
      // el enlace queda como estaba; el arranque siguiente reintenta. Lo que no puede volver queda en la temporal y se dice
      const back = { same: [], failed: [] };
      let names = [];
      try { names = fs.readdirSync(tmp); } catch (_) { names = []; }
      for (const n of names) mergeInto(path.join(tmp, n), path.join(origin.get(n) || src, n), back);
      try { if (!fs.readdirSync(tmp).length) fs.rmdirSync(tmp); } catch (_) { /* queda: el próximo arranque la retoma */ }
      const stuck = [...back.failed, ...back.same];
      const stay = stuck.length ? `; y no pude devolver ${stuck.join(', ')}: quedó en ${tmp}, el próximo arranque lo termina` : '';
      const put = apart.length ? `; ${apart.length} cosa(s) que estaba(n) dos veces con distinto contenido quedaron en ${aside}` : '';
      return { status: 'held', moved: [], held: out.failed, line: `⚠️ tycon: ${where} todavía es un enlace a la carpeta entera del arnés: ${tell(out)}. No se perdió nada${stay}${put}` };
    }
    // el enlace se QUITA (nunca un borrado recursivo: a través de la unión se borraría el arnés)
    borrarEnlace(where);
  }
  // Claude Code pudo recrear la carpeta entre quitar el enlace y renombrar (o un corte dejó la real y la temporal):
  // se junta lo de la temporal adentro, sin pisar nada
  const out = { same: [], failed: [] };
  const merge = (t) => {
    let names = [];
    try { names = fs.readdirSync(t); } catch (e) { out.failed.push(`${t} (${why(e)})`); return; }
    for (const n of names) {
      const fresh = !fs.existsSync(path.join(where, n)), was = out.same.length + out.failed.length;
      mergeInto(path.join(t, n), path.join(where, n), out);
      if (fresh && out.same.length + out.failed.length === was && !moved.includes(n)) moved.push(n);
    }
    try { if (!fs.readdirSync(t).length) fs.rmdirSync(t); } catch (_) { /* queda con lo que no entró: ya se dice */ }
  };
  const merged = tmps.length ? tmps : [tmp];
  if (fs.existsSync(where)) { for (const t of merged) merge(t); }
  else {
    for (const n of fs.readdirSync(tmp)) if (!moved.includes(n)) moved.push(n);
    fs.renameSync(tmp, where);
    for (const t of tmps.slice(1)) merge(t);
  }
  // lo de la temporal que choca con lo que ya está en la carpeta real: a lo apartado, y la temporal se saca
  if (out.same.length) {
    apart.push(...setAside(out, merged));
    for (const t of merged) { try { if (fs.existsSync(t) && !fs.readdirSync(t).length) fs.rmdirSync(t); } catch (_) { /* queda: se dice */ } }
  }
  const status = isWhole ? 'converted' : 'merged';
  const put = apart.length ? `. Ojo: ${apart.join(', ')} estaba(n) dos veces con distinto contenido; la otra versión quedó en ${aside} (revisala y borrá la que sobre)` : '';
  const left = convertTmps(where);
  if (out.failed.length || left.length) {
    return { status, moved, held: out.failed, line: `⚠️ tycon: ${where} ya es carpeta tuya y las del arnés quedan enlazadas una por una, pero algo tuyo quedó en ${left.join(', ') || tmp}: ${tell(out) || 'la temporal no se pudo sacar'}. No se perdió nada${put}` };
  }
  return {
    status, moved, held: [],
    line: `${apart.length ? '⚠️' : '✓'} tycon: ${where} pasó a carpeta tuya${moved.length ? ` (${moved.length} cosa(s) tuya(s) que estaban adentro del arnés: ${moved.slice(0, 5).join(', ')}${moved.length > 5 ? ', …' : ''})` : ''}; las del arnés, enlazadas una por una. Lo que pongas ahí —y las skills que baja Claude Code— ya no se pierde con una actualización${put}`,
  };
}

/**
 * Crea / repara / respeta los enlaces del repo único. Nunca tira: lo que no se pudo se dice en una línea.
 * `only`: 'agent-skills' (ése solo: el instalador lo necesita ANTES de verificar agent-skills) · 'entries' (agents y
 * skills: DESPUÉS del paso de terceros, para que las skills bajadas tengan su entrada en la primera corrida) · sin él, los tres.
 * @returns {{applies:boolean, lines:string[], pieces:{where:string,id:string}[], separate:string|null}} `lines`: una por
 *   enlace creado, reparado, no movido o carpeta real (nada si no cambió); `pieces`: los enlaces en su lugar que apuntan
 *   al clon, con la ruta de la HOME sin resolver (lo que el instalador anota como pieza `link`); `separate`: el clon
 *   aparte de agent-skills si la máquina está en la transición (ahí no aplica: ver `separateSkillsClone`).
 */
function ensureRepoLinks({ clone, home, check = false, only = null, links = null } = {}) {
  const given = path.resolve(clone || RAIZ);
  // la forma con enlaces: si el árbol se nombra por un enlace (`~/.tycon/harness`), los enlaces del arnés
  // apuntan adentro de ESE nombre, no de la carpeta numerada: con la ruta real, la versión siguiente los dejaría en la vieja
  const c = stableName(given) || real(given) || given;
  // `plan`: con `check`, cada enlace con lo que le haría el instalador (add · update · remove · keep)
  const out = { applies: isSingleRepo(c), lines: [], pieces: [], separate: null, plan: [] };
  if (!out.applies) return out;
  // la máquina del equipo en la transición: dos clones, y las skills salen del viejo. Nada que decir ni que mover
  out.separate = separateSkillsClone({ clone: c, home });
  if (out.separate) {
    out.applies = false;
    // lo único que se hace en la transición: que el clon viejo ignore las skills de la cuenta (ver ignoreSyncedSkills).
    // Una vez por corrida del instalador: va con la llamada de agent-skills (o la de los tres), no con la de las entradas
    if (only !== 'entries') {
      const r = ignoreSyncedSkills({ dir: out.separate, check });
      if (r.action === 'added') out.lines.push(`✓ tycon: el clon viejo de agent-skills (${out.separate}) no ignoraba ${SYNCED_SKILLS}, donde Claude Code baja las skills de la cuenta: agregado a ${r.file} (local de esta máquina, no se versiona)`);
      else if (r.action === 'would-add') out.lines.push(`(--check) ✓ tycon: agregaría ${SYNCED_SKILLS} a ${r.file}: el clon viejo de agent-skills (${out.separate}) no ignora las skills de la cuenta`);
    }
    return out;
  }
  const pref = check ? '(--check) ' : '';
  const say = (l) => out.lines.push(`${pref}${l}`);
  const clashes = [];
  const packs = packEntries({ tree: c, given, home });
  for (const l of packs.lines) say(l);
  const retired = [];
  for (const L of REPO_LINKS) {
    if (only === 'agent-skills' && L.id !== 'agent-skills') continue;
    if (only === 'entries' && !L.entries) continue;
    const where = path.join(tyconHome().claudeDir(home || os.homedir()), L.id);
    const dest = path.join(c, L.sub);
    try {
      // skills y agents son SIEMPRE carpetas reales: ausente → se crea real; un enlace a la carpeta entera
      // de ESTE árbol (la forma vieja) o una temporal de un corte → se convierte, moviendo lo que no es del arnés
      let born = false;   // la carpeta la creó esta corrida: su línea dice «creada», no «no la piso»
      let dangling = null;   // el destino del enlace colgado que la carpeta real reemplazó
      if (L.entries) {
        const was = estadoEnlace({ enlace: where });
        const whole = was.estado === 'enlace' && samePath(was.destinoReal, real(dest));
        if (whole || convertTmps(where).length) {
          const r = convertWholeLink({ where, src: dest, side: L.sub, tree: c, check });
          say(r.line.replace(/^\(--check\) /, ''));
          // con --check, el plan del instalador tiene que ver que hay algo que escribir (si no, dice «sin cambios»)
          if (r.status === 'plan') out.plan.push({ where, id: L.id, action: 'update' });
          if (r.status !== 'converted' && r.status !== 'merged') continue;
        } else if (was.estado === 'falta' || was.estado === 'colgado') {
          // un enlace colgado (a un clon borrado, a una versión ya limpiada) no lleva a nada: en su lugar, la carpeta real.
          // Se quita el NOMBRE, nunca un contenido
          born = true; dangling = was.estado === 'colgado' ? was.destino : null;
          if (!check) { if (dangling) borrarEnlace(where); fs.mkdirSync(where, { recursive: true }); }
        }
      }
      const before = estadoEnlace({ enlace: where });
      // Un enlace a una carpeta PROPIA (ni este clon ni otro árbol del arnés: los archivos de configuración de la
      // persona, por ejemplo) se trata como una carpeta real: no se mueve, y adentro va un enlace por entrada. Moverlo
      // dejaría sus skills fuera de la vista de Claude.
      const own = L.entries && before.estado === 'enlace' && !samePath(before.destinoReal, real(dest))
        && isDir(before.destinoReal) && !L.valid(before.destinoReal);
      // (con --check y la carpeta ausente o colgada, el plan es el de la carpeta real que se crearía: un enlace por entrada)
      if ((before.estado === 'carpeta' || own || (check && born)) && L.entries) {
        const r = linkEntries({ dir: where, src: dest, written: [dest, path.join(given, L.sub), ...packs.written[L.sub]], id: L.id, check, links, home, extra: packs.extra[L.sub], retire: packs.retire[L.sub], retireNames: packs.retireNames[L.sub], protect: [...packs.protect, ...packs.protect.map((d) => real(d)).filter(Boolean)] });
        for (const n of r.retired) retired.push(`${L.id}/${n}`);
        if (r.added || r.removed) {
          const what = born ? `creada como carpeta tuya${dangling ? ` en lugar del enlace colgado (→ ${dangling})` : ''} (lo que pongas ahí no se pierde con una actualización)` : own ? `es un enlace a una carpeta propia (${before.destinoReal}), no lo muevo` : 'es una carpeta real, no la piso';
          const hard = r.hard.length ? `; ${r.hard.length} como enlace(s) duro(s) (${r.hard.join(', ')}): Windows no dejó crear el enlace de archivo, que pide el modo desarrollador` : '';
          say(check
            ? `✓ tycon: ${where} ${what}: agregaría ${r.added} enlace(s) por entrada y sacaría ${r.removed} (→ ${dest})`
            : `✓ tycon: ${where} ${what}: ${r.added} enlace(s) por entrada agregado(s) y ${r.removed} sacado(s) (→ ${dest})${hard}`);
        }
        if (r.unlinked.length) say(`⚠️ tycon: no pude enlazar ${r.unlinked.length} archivo(s) en ${where} (${r.unlinked[0].why}): ${r.unlinked.map((f) => f.name).join(', ')} — no escribí nada en su lugar; en Windows el enlace de archivo pide el modo desarrollador y el enlace duro, que el archivo esté en el mismo disco`);
        if (r.failed.length) say(`⚠️ tycon: no pude crear o sacar ${r.failed.length} enlace(s) por entrada en ${where} (${r.failed[0].why}): ${r.failed.map((f) => f.name).join(', ')}`);
        if (r.registry && (r.hard.length || r.removed || r.inPlace.length)) say(`⚠️ tycon: el registro de enlaces duros ${hardLinksFile(home)} ${r.registry === 'ilegible' ? 'está ilegible' : `no se pudo usar: ${r.registry}`}: los enlaces duros de ${where} que el arnés crea no se anotan ni se limpian solos`);
        clashes.push(...r.clashes);
        for (const name of r.inPlace) out.pieces.push({ where: path.join(where, name), id: `${L.id}/${name}` });
        for (const [names, action] of [[r.inPlace, 'keep'], [r.toAdd, 'add'], [r.toRemove, 'remove']]) {
          for (const name of names) out.plan.push({ where: path.join(where, name), id: `${L.id}/${name}`, action });
        }
        continue;
      }
      const r = asegurarEnlaceInterno({ enlace: where, destino: dest, esValido: L.valid, check });
      const action = planAction(r.accion);
      if (action) out.plan.push({ where, id: L.id, action });
      if (r.accion === 'created') say(`✓ tycon: enlace ${where} → ${dest} (creado: en el repo único las skills y los revisores salen de este clon)`);
      else if (r.accion === 'repaired') say(before.estado === 'colgado'
        ? `✓ tycon: el enlace ${where} estaba colgado (→ ${before.destino}); reparado → ${dest}`
        : `✓ tycon: el enlace ${where} apuntaba a ${before.destinoReal}, que no sirve como ${L.id}; reparado → ${dest}`);
      else if (r.accion === 'other-clone') say(`⚠️ tycon: el enlace ${where} apunta a otro lado que sirve (${before.destinoReal}) y este instalador corre desde ${c}: no lo muevo. Para que apunte acá, borralo y volvé a correr el instalador`);
      else if (r.accion === 'real-folder') say(`⚠️ tycon: en ${where} hay ${before.estado === 'archivo' ? 'un archivo' : 'una carpeta real'}, no un enlace: no ${before.estado === 'archivo' ? 'lo' : 'la'} piso (las skills y los revisores de este clon no se ven desde ahí)`);
      if (real(where) === real(dest) && estadoEnlace({ enlace: where }).estado === 'enlace') out.pieces.push({ where, id: L.id });
    } catch (e) {
      say(`⚠️ tycon: no pude crear/reparar el enlace ${where} (${e && e.message}): arreglalo a mano o volvé a correr el instalador`);
    }
  }
  if (clashes.length) say(`⚠️ tycon: ya existen en ${tyconHome().claudeDir(home || os.homedir())} y no son de este clon, no las piso: ${clashes.join(', ')} (las del clon con ese nombre no se ven)`);
  if (retired.length) {
    const PP = require('./pack-pieces.js');
    const from = [...new Set(retired.map((r) => packs.owner[r]).filter(Boolean))];
    say(`✓ tycon: ${PP.retiredLine({ check, count: retired.length, packs: from.length ? from : packs.inactive, pieces: retired, value: packs.value, origin: packs.origin })}`);
  }
  return out;
}

/**
 * Las entradas de los paquetes del árbol para los enlaces por entrada: `extra[skills|agents]` (las de los
 * paquetes que activa la organización), `retire[...]` (las carpetas de los que no activa: un enlace del arnés que apunta
 * ahí se saca), `written[...]` (las carpetas de todos: un enlace suyo colgado ahí se limpia) y las líneas para decir. Si
 * no se puede saber qué activa la organización, no se agrega ni se saca nada de ningún paquete (y se dice).
 */
function packEntries({ tree, given, home }) {
  const out = packOnlyEntries({ tree, given, home });
  integrationSkillEntries({ tree, given, home, out });
  return out;
}

/**
 * Las skills de las integraciones (`skills` de su manifiesto en integrations/): las de la integración de horas elegida se
 * enlazan como las de un paquete activo; las de las demás se retiran. Con la configuración ilegible, no se toca ninguna.
 */
function integrationSkillEntries({ tree, given, home, out }) {
  let INT;
  const dir = path.join(tree, 'integrations');
  try { INT = require('./integrations.js'); } catch (e) {
    // la biblioteca está y no carga: no se sabe qué skills trae cada integración, así que no se saca nada ahí
    if (fs.existsSync(path.join(__dirname, 'integrations.js'))) {
      out.lines.push(`⚠️ tycon: no pude cargar integrations.js (${e.code || e.message}): las skills de las integraciones quedan como están`);
      out.protect.push(dir);
    }
    return;
  }
  const listing = INT.listManifests({ dir });
  // un manifiesto roto: no se sabe qué skills trae, así que en integrations/ no se saca nada esta vez, y se dice
  if (listing.problems.length) {
    for (const b of listing.problems) out.lines.push(`⚠️ tycon: la integración «${b.name}» tiene el manifiesto roto (${b.reasons.join('; ')}): sus skills quedan como están`);
    out.protect.push(dir);
  }
  const manifests = listing.manifests.filter((m) => m.skills.length);
  if (!manifests.length) return;
  out.written.skills.push(dir, path.join(given, 'integrations'));
  let chosen = null;
  try {
    const TC = require('./tycon-config.js');
    chosen = TC.timeTracking(TC.leer({ home: home || os.homedir(), arnes: tree })).value;
  } catch (e) {
    out.lines.push(`⚠️ tycon: no pude leer qué integración de horas está elegida (${(e && e.message ? e.message.split('\n')[0] : 'error')}): no agrego ni saco sus skills`);
    out.protect.push(dir);
    return;
  }
  for (const m of manifests) {
    for (const rel of m.skills) {
      const src = path.join(m.dir, rel);
      const name = path.basename(rel);
      if (m.name === chosen) { if (fs.existsSync(path.join(src, 'SKILL.md'))) out.extra.skills.push({ name, src }); continue; }
      out.retire.skills.push(src, path.join(given, path.relative(tree, src)));
      out.retireNames.skills.push(name);
      out.owner[`skills/${name}`] = m.name;
    }
  }
}

function packOnlyEntries({ tree, given, home }) {
  const PP = require('./pack-pieces.js');
  // `owner`: de qué paquete inactivo es cada entrada (`skills/<n>` → paquete), para nombrar en la línea sólo los que perdieron algo
  // `protect`: carpetas en las que esta corrida no saca nada (la configuración no se pudo leer)
  const out = { extra: { skills: [], agents: [] }, retire: { skills: [], agents: [] }, retireNames: { skills: [], agents: [] }, owner: {}, written: { skills: [], agents: [] }, protect: [], inactive: [], lines: [], value: null, origin: null };
  // la carpeta de paquetes entera es del arnés: un enlace suyo que quedó colgando ahí (un paquete que se borró del árbol,
  // o todos) se limpia como uno del núcleo
  const roots = [PP.packsDirOf(tree), PP.packsDirOf(given)].filter((d, i, a) => a.indexOf(d) === i);
  out.written.skills.push(...roots); out.written.agents.push(...roots);
  const { packs, errores } = PP.listPacks(PP.packsDirOf(tree));
  if (!packs.length && !errores.length) return out;
  const dirs = (p, campo) => [p[campo], p[campo] && path.join(given, path.relative(tree, p[campo]))].filter(Boolean);
  for (const e of errores) out.lines.push(`⚠️ tycon: el paquete ${e.archivo} está roto (${e.motivo}): sus skills y agentes no se enlazan`);
  const org = PP.orgActive({ tree, home: home || os.homedir() });
  if (org.error) {
    out.lines.push(`⚠️ tycon: ${org.error} — no agrego ni saco skills ni agentes de ningún paquete hasta que se arregle`);
    out.protect.push(...roots);
    return out;
  }
  out.value = org.value; out.origin = org.origin;
  const pieces = PP.piecesOf({ packsDir: PP.packsDirOf(tree), agentsDir: path.join(tree, 'agents'), coreSkillsDir: path.join(tree, 'skills'), names: org.names });
  for (const e of pieces.errores) if (!errores.some((x) => x.archivo === e.archivo && x.motivo === e.motivo)) out.lines.push(`⚠️ tycon: ${e.archivo}: ${e.motivo}`);
  out.extra.skills = pieces.skills; out.extra.agents = pieces.agents;
  for (const p of packs.filter((x) => !org.names.includes(x.name))) {
    out.inactive.push(p.name);
    out.retire.skills.push(...dirs(p, 'skillsDir')); out.retire.agents.push(...dirs(p, 'agentsDir'));
    const names = (d) => { try { return fs.readdirSync(d).filter((n) => !n.startsWith('.')); } catch (_) { return []; } };
    for (const [side, d] of [['skills', p.skillsDir], ['agents', p.agentsDir]]) {
      if (!d) continue;
      for (const n of names(d)) { out.retireNames[side].push(n); out.owner[`${side}/${n}`] = p.name; }
    }
  }
  return out;
}

/** @returns {string|null} el aviso, o null si no hay nada que decir */
function aviso({ clon, canonica, home, env = process.env } = {}) {
  if (readEnv('TYCON_NO_CANONICAL_PATH', { env, where: 'scripts/lib/canonical-path.js' }) === '1') return null;
  if (env.TYCON_GUIDES_DIR && String(env.TYCON_GUIDES_DIR).trim()) return null;
  const c = clon || RAIZ;
  const rc = real(c);
  const pie = [
    '   Los hooks se resuelven solos y por eso todo parece andar, pero los revisores y el pipeline nombran',
    '   al arnés por ese enlace: leerían otro clon, o nada, sin error. Corré scripts/install-tycon-hooks.sh',
    '   (crea o repara el enlace; --link <ruta> lo re-apunta). Si no podés, definí TYCON_GUIDES_DIR=<ruta>',
    '   — cubre pipeline y scripts, NO a los revisores. Off: TYCON_NO_CANONICAL_PATH=1.',
  ];
  if (canonica) {   // comparación directa contra una ruta (pruebas y usos viejos): sin enlace en el medio
    const rk = real(canonica);
    if (rc && rk && rc === rk) return null;
    return [`⚠️ tycon: el arnés corre desde ${c}, no desde la ruta canónica ${canonica}${rk ? '' : ' (que no existe)'}.`, ...pie].join('\n');
  }
  const e = estadoEnlace({ home });
  if (e.estado === 'enlace' && rc && e.destinoReal === rc) return null;
  // con sólo el nombre viejo (el lugar falta o está colgado) y apuntando a este clon, callado: lo usan sin decir nada;
  // el instalador crea el lugar en la próxima corrida
  if ((e.estado === 'falta' || e.estado === 'colgado') && rc && PLACE().samePath(real(PLACE().legacyPlacePath(home)), rc)) return null;
  const cabeza = {
    falta: `⚠️ tycon: el arnés corre desde ${c} y el enlace ${e.ruta} FALTA.`,
    colgado: `⚠️ tycon: el arnés corre desde ${c} y el enlace ${e.ruta} está COLGADO (→ ${e.destino}).`,
    enlace: `⚠️ tycon: el arnés corre desde ${c}, pero el enlace ${e.ruta} apunta a OTRO clon: ${e.destinoReal}.`,
    carpeta: `⚠️ tycon: el arnés corre desde ${c}, y en ${e.ruta} hay una carpeta real en vez del enlace.`,
    archivo: `⚠️ tycon: el arnés corre desde ${c}, y en ${e.ruta} hay un archivo en vez del enlace.`,
  }[e.estado];
  return [cabeza, ...pie].join('\n');
}

function selftest() {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'ruta-canonica-'));
  const mk = (...p) => { const d = path.join(t, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
  const clonValido = (...p) => { const d = mk(...p); fs.mkdirSync(path.join(d, 'scripts'), { recursive: true }); fs.writeFileSync(path.join(d, 'scripts', 'install-tycon-hooks.sh'), '#!/usr/bin/env bash\n'); return real(d); };
  const casa = (nombre) => { const h = mk('casas', nombre); fs.mkdirSync(tyconHome().claudeDir(h), { recursive: true }); return h; };
  const a = clonValido('Proyectos', 'tycon-claude-guides');
  const b = clonValido('otra-carpeta', 'tycon-claude-guides');
  const noClon = real(mk('no-clon'));
  const casos = [];

  // ── el aviso mira el enlace ──────────────────────────────────────────────────────────
  const h1 = casa('h1'); fs.symlinkSync(a, rutaEnlace(h1));
  casos.push(['T14 el arnés corre desde el clon del enlace: calla', aviso({ clon: a, home: h1, env: {} }) === null]);
  casos.push(['T14 …y un symlink al clon del enlace también calla (se compara la ruta real)',
    (() => { const s = path.join(t, 'symlink-a'); fs.symlinkSync(a, s); return aviso({ clon: s, home: h1, env: {} }) === null; })()]);
  casos.push(['T14 desde OTRO clon: avisa y nombra los dos',
    (() => { const m = aviso({ clon: b, home: h1, env: {} }); return !!m && m.includes(b) && m.includes(a) && /OTRO clon/.test(m); })()]);
  const h2 = casa('h2'); fs.symlinkSync(path.join(t, 'no-existe'), rutaEnlace(h2));
  casos.push(['T14 con el enlace roto: avisa y dice «colgado»', /COLGADO/.test(aviso({ clon: a, home: h2, env: {} }) || '')]);
  const h3 = casa('h3');
  casos.push(['T14 sin enlace: avisa y dice «falta»', /FALTA/.test(aviso({ clon: a, home: h3, env: {} }) || '')]);
  const h4 = casa('h4'); fs.mkdirSync(rutaEnlace(h4));
  casos.push(['T14 con una carpeta real en el lugar del enlace: avisa', /carpeta real/.test(aviso({ clon: a, home: h4, env: {} }) || '')]);
  casos.push(['TYCON_GUIDES_DIR definida: la salida explícita calla', aviso({ clon: b, home: h1, env: { TYCON_GUIDES_DIR: b } }) === null]);
  casos.push(['TYCON_GUIDES_DIR vacía NO es una salida', aviso({ clon: b, home: h1, env: { TYCON_GUIDES_DIR: '  ' } }) !== null]);
  casos.push(['TYCON_NO_CANONICAL_PATH=1: apagado', aviso({ clon: b, home: h1, env: { TYCON_NO_CANONICAL_PATH: '1' } }) === null]);
  casos.push(['el aviso dice que la variable NO cubre a los revisores', (aviso({ clon: b, home: h1, env: {} }) || '').includes('NO a los revisores')]);
  casos.push(['--canonical <ruta> (comparación directa, sin enlace): igual calla, distinta avisa',
    aviso({ clon: a, canonica: a, env: {} }) === null && /ruta canónica/.test(aviso({ clon: b, canonica: a, env: {} }) || '')]);

  // ── Prueba unitaria: el instalador delega acá ───────────────────────────────────────────────
  const h5 = casa('h5');
  let r = asegurarEnlace({ clon: a, home: h5 });
  casos.push(['T4 sin enlace: lo crea apuntando al clon', r.accion === 'created' && r.escribio && real(rutaEnlace(h5)) === a]);
  r = asegurarEnlace({ clon: a, home: h5 });
  casos.push(['T4 ya apunta acá: intacto, sin escribir', r.accion === 'unchanged' && !r.escribio]);
  const h6 = casa('h6'); fs.symlinkSync(path.join(t, 'borrado'), rutaEnlace(h6));
  r = asegurarEnlace({ clon: a, home: h6 });
  casos.push(['T4 colgado: lo repara', r.accion === 'repaired' && real(rutaEnlace(h6)) === a]);
  const h7 = casa('h7'); fs.symlinkSync(b, rutaEnlace(h7));
  r = asegurarEnlace({ clon: a, home: h7 });
  casos.push(['T4 apunta a OTRO clon válido: avisa, NO lo mueve y nombra --link (sólo nace el nombre viejo, hacia el lugar: 8.19)', r.accion === 'other-clone' && !r.writes.includes(rutaEnlace(h7)) && real(rutaEnlace(h7)) === b && /--link/.test(r.mensaje)]);
  r = asegurarEnlace({ clon: a, home: h7, forzar: a });
  casos.push(['T4 …y con --link <ruta> lo re-apunta', r.accion === 'repointed' && real(rutaEnlace(h7)) === a]);
  const h8 = casa('h8'); fs.mkdirSync(rutaEnlace(h8)); fs.writeFileSync(path.join(rutaEnlace(h8), 'mio.txt'), 'x');
  r = asegurarEnlace({ clon: a, home: h8 });
  casos.push(['T4 carpeta real: no la toca y lo dice', r.accion === 'real-folder' && fs.existsSync(path.join(rutaEnlace(h8), 'mio.txt')) && /carpeta real/.test(r.mensaje)]);
  r = asegurarEnlace({ clon: a, home: h8, forzar: b });
  casos.push(['T4 carpeta real ni con --link (8.19: se niega y la línea de comandos sale 2)', r.accion === 'refused' && fs.lstatSync(rutaEnlace(h8)).isDirectory()]);
  const h9 = casa('h9');
  r = asegurarEnlace({ clon: a, home: h9, check: true });
  casos.push(['T4 --check: dice qué haría y NO escribe', r.accion === 'created' && !r.escribio && !fs.existsSync(rutaEnlace(h9)) && /--check/.test(r.mensaje)]);
  r = asegurarEnlace({ clon: a, home: h9, forzar: noClon });
  casos.push(['T4 --link a algo que no es un clon: inválido, con el motivo, sin escribir', r.accion === 'invalid' && /no es un clon/.test(r.mensaje) && !fs.existsSync(rutaEnlace(h9))]);
  const h10 = casa('h10'); fs.symlinkSync(noClon, rutaEnlace(h10));
  r = asegurarEnlace({ clon: a, home: h10 });
  casos.push(['T4 apunta a algo que existe pero no es un clon: se repara como colgado', r.accion === 'repaired' && real(rutaEnlace(h10)) === a]);
  const h11 = mk('casas', 'h11'); fs.writeFileSync(tyconHome().claudeDir(h11), 'un archivo donde iría la carpeta');
  r = asegurarEnlace({ clon: a, home: h11 });
  casos.push(['T4 el enlace no se puede escribir (la carpeta de Claude Code es un archivo): dice «no pude», no tira y no escribió (pase adversarial, vuelta 1)',
    r.accion === 'error' && !r.escribio && /no pude/.test(r.mensaje)]);

  // ── Prueba unitaria: los enlaces del repo único ────────────────────────────────────────
  const W = (f, txt) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, txt); return f; };
  const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch (_) { return false; } };
  const isRealDir = (p) => { try { const s = fs.lstatSync(p); return s.isDirectory() && !s.isSymbolicLink(); } catch (_) { return false; } };
  const lexists = (p) => { try { fs.lstatSync(p); return true; } catch (_) { return false; } };
  const singleRepoClone = (...p) => {
    const d = clonValido(...p);
    mk(...p, 'skills', 'tycon-pipeline'); mk(...p, 'skills', 'extra');
    W(path.join(d, 'agents', 'rev-a.md'), '# a\n'); W(path.join(d, 'agents', 'rev-b.md'), '# b\n');
    return d;
  };
  const u = singleRepoClone('publico', 'harness');
  const at = (h, ...p) => path.join(tyconHome().claudeDir(h), ...p);
  const ids = (res) => res.pieces.map((x) => x.id).sort().join(',');
  casos.push(['AC18 isSingleRepo: con skills/tycon-pipeline y agents/ en la raíz sí; el clon del equipo (sin skills/) no',
    isSingleRepo(u) === true && isSingleRepo(a) === false]);

  const k1 = casa('k1');
  let q = ensureRepoLinks({ clone: u, home: k1 });
  // (skills y agents son carpetas REALES con un enlace por entrada, nunca un enlace a la carpeta entera)
  const ENTRY_IDS = 'agents/rev-a.md,agents/rev-b.md,skills/extra,skills/tycon-pipeline';
  casos.push(['AC18 HOME limpia: agent-skills → el clon; agents y skills, carpetas reales con un enlace por entrada; una línea por cada una',
    q.applies === true && real(at(k1, 'agent-skills')) === u && isRealDir(at(k1, 'agents')) && isRealDir(at(k1, 'skills'))
    && real(at(k1, 'skills', 'tycon-pipeline')) === path.join(u, 'skills', 'tycon-pipeline') && real(at(k1, 'agents', 'rev-a.md')) === path.join(u, 'agents', 'rev-a.md')
    && q.lines.length === 3 && q.lines.every((l) => /cread[oa]/.test(l)) && ids(q) === `agent-skills,${ENTRY_IDS}`]);
  casos.push(['AC18 …las piezas llevan la ruta SIN resolver (la de la HOME), como las anota el instalador',
    q.pieces.every((x) => x.where === at(k1, x.id))]);
  q = ensureRepoLinks({ clone: u, home: k1 });
  casos.push(['AC18 segunda ejecución sin cambios: ninguna línea, y los enlaces siguen contando como piezas en su lugar',
    q.lines.length === 0 && ids(q) === `agent-skills,${ENTRY_IDS}`]);

  const k2 = casa('k2');
  q = ensureRepoLinks({ clone: u, home: k2, only: 'agent-skills' });
  casos.push(['AC18 --only agent-skills: sólo ése (va antes de la verificación de agent-skills del instalador)',
    real(at(k2, 'agent-skills')) === u && !lexists(at(k2, 'skills')) && !lexists(at(k2, 'agents')) && ids(q) === 'agent-skills']);
  q = ensureRepoLinks({ clone: u, home: k2, only: 'entries' });
  casos.push(['AC18 --only entries: agents y skills, carpetas reales con un enlace por entrada (va después del paso de terceros)',
    isRealDir(at(k2, 'skills')) && isRealDir(at(k2, 'agents')) && real(at(k2, 'skills', 'extra')) === path.join(u, 'skills', 'extra') && ids(q) === ENTRY_IDS]);

  const k3 = casa('k3');
  q = ensureRepoLinks({ clone: a, home: k3 });
  casos.push(['AC18 el equipo (clon sin skills/ en la raíz): no aplica, no dice nada y no toca nada',
    q.applies === false && q.lines.length === 0 && q.pieces.length === 0 && fs.readdirSync(at(k3)).length === 0]);

  // «válido» por enlace — agent-skills si tiene skills/tycon-pipeline; skills y agents si son esa carpeta de OTRO
  // árbol del arnés (al lado hay skills/tycon-pipeline como carpeta real)
  const otherSkills = real(mk('equipo', 'agent-skills')); mk('equipo', 'agent-skills', 'skills', 'tycon-pipeline'); mk('equipo', 'agent-skills', 'agents');
  const k4 = casa('k4');
  fs.symlinkSync(otherSkills, at(k4, 'agent-skills')); fs.symlinkSync(path.join(otherSkills, 'skills'), at(k4, 'skills')); fs.symlinkSync(path.join(otherSkills, 'agents'), at(k4, 'agents'));
  q = ensureRepoLinks({ clone: u, home: k4 });
  // (la máquina del equipo DE VERDAD —su agent-skills es un clon de git— calla, ver más abajo)
  casos.push(['AC18/C12 los tres apuntan a OTRO agent-skills válido que no es un clon de git: no se mueven, se dice, y no son piezas',
    real(at(k4, 'agent-skills')) === otherSkills && real(at(k4, 'skills')) === path.join(otherSkills, 'skills') && real(at(k4, 'agents')) === path.join(otherSkills, 'agents')
    && q.lines.length === 3 && q.lines.every((l) => /no lo muevo/.test(l)) && q.pieces.length === 0]);
  const k5 = casa('k5');
  fs.symlinkSync(noClon, at(k5, 'agent-skills')); fs.symlinkSync(noClon, at(k5, 'skills')); fs.symlinkSync(noClon, at(k5, 'agents'));
  q = ensureRepoLinks({ clone: u, home: k5 });
  casos.push(['AC18/C12 agent-skills apuntando a una carpeta que no sirve (sin skills/tycon-pipeline): se repara',
    real(at(k5, 'agent-skills')) === u && q.lines.filter((l) => /reparado/.test(l)).length === 1]);
  // skills y agents enlazados a una carpeta PROPIA (los archivos de configuración de la persona): se tratan como una
  // carpeta real —el enlace no se mueve, adentro va un enlace por entrada—
  casos.push(['AC18 skills y agents enlazados a una carpeta propia: el enlace NO se mueve y adentro va un enlace por entrada',
    real(at(k5, 'skills')) === noClon && real(at(k5, 'agents')) === noClon
    && real(path.join(noClon, 'tycon-pipeline')) === path.join(u, 'skills', 'tycon-pipeline') && real(path.join(noClon, 'rev-a.md')) === path.join(u, 'agents', 'rev-a.md')
    && q.lines.filter((l) => /carpeta propia/.test(l) && /no lo muevo/.test(l)).length === 2 && q.lines.length === 3
    && ids(q).includes('skills/tycon-pipeline') && ids(q).includes('agents/rev-a.md') && !q.pieces.some((x) => x.id === 'skills' || x.id === 'agents')]);
  q = ensureRepoLinks({ clone: u, home: k5 });
  casos.push(['AC18 …y la segunda ejecución no la confunde con «otro clon» (ya tiene tycon-pipeline adentro, como enlace): ninguna línea, las mismas piezas',
    q.lines.length === 0 && real(at(k5, 'skills')) === noClon && ids(q).includes('skills/tycon-pipeline') && ids(q).includes('agents/rev-b.md')]);
  const k6 = casa('k6');
  for (const n of ['agent-skills', 'skills', 'agents']) fs.symlinkSync(path.join(t, 'borrado', n), at(k6, n));
  q = ensureRepoLinks({ clone: u, home: k6 });
  // agent-skills se repara como enlace; skills y agents colgados pasan a carpetas reales (nunca la forma vieja)
  casos.push(['AC18 colgados: agent-skills se repara; skills y agents quedan carpetas reales con un enlace por entrada',
    real(at(k6, 'agent-skills')) === u && isRealDir(at(k6, 'skills')) && isRealDir(at(k6, 'agents'))
    && real(at(k6, 'skills', 'tycon-pipeline')) === path.join(u, 'skills', 'tycon-pipeline') && real(at(k6, 'agents', 'rev-a.md')) === path.join(u, 'agents', 'rev-a.md')
    && q.lines.length === 3 && q.lines.every((l) => /colgado/.test(l))]);
  const k7 = casa('k7'); W(path.join(at(k7, 'agent-skills'), 'mio.txt'), 'x');
  q = ensureRepoLinks({ clone: u, home: k7, only: 'agent-skills' });
  casos.push(['AC18 una carpeta real en las skills instaladas: no se pisa y se dice',
    isRealDir(at(k7, 'agent-skills')) && lexists(path.join(at(k7, 'agent-skills'), 'mio.txt')) && q.lines.length === 1 && /carpeta real/.test(q.lines[0]) && q.pieces.length === 0]);

  // modo por entrada: ~/.claude/skills y ~/.claude/agents ya son carpetas reales de la persona
  const k8 = casa('k8');
  W(at(k8, 'skills', 'mine', 'SKILL.md'), '# mía\n'); W(at(k8, 'skills', 'extra', 'SKILL.md'), '# la mía se llama igual que una del clon\n');
  W(at(k8, 'agents', 'mine.md'), '# mío\n');
  q = ensureRepoLinks({ clone: u, home: k8 });
  casos.push(['AC18 carpetas reales: un enlace por entrada del clon (a una carpeta y a un archivo); la carpeta y lo propio, intactos',
    isRealDir(at(k8, 'skills')) && isRealDir(at(k8, 'agents')) && lexists(at(k8, 'skills', 'mine', 'SKILL.md')) && lexists(at(k8, 'agents', 'mine.md'))
    && real(at(k8, 'skills', 'tycon-pipeline')) === path.join(u, 'skills', 'tycon-pipeline')
    && real(at(k8, 'agents', 'rev-a.md')) === path.join(u, 'agents', 'rev-a.md') && real(at(k8, 'agents', 'rev-b.md')) === path.join(u, 'agents', 'rev-b.md')]);
  casos.push(['AC18 …la entrada que choca (una skill propia con el nombre de una del clon) no se pisa y se nombra en UNA línea',
    isRealDir(at(k8, 'skills', 'extra')) && lexists(at(k8, 'skills', 'extra', 'SKILL.md'))
    && q.lines.filter((l) => /no las piso/.test(l)).length === 1 && /skills\/extra/.test(q.lines.find((l) => /no las piso/.test(l)) || '')]);
  casos.push(['AC18 …una línea por carpeta con cuántos agregó, y las piezas son las entradas (no la carpeta, no la que choca)',
    q.lines.filter((l) => /agregad/.test(l)).length === 2 && ids(q) === 'agent-skills,agents/rev-a.md,agents/rev-b.md,skills/tycon-pipeline']);
  // segunda corrida: una skill nueva en el clon, un revisor borrado, y un colgado AJENO que no se toca (espejo)
  mk('publico', 'harness', 'skills', 'new-one'); fs.rmSync(path.join(u, 'agents', 'rev-b.md'));
  fs.symlinkSync(path.join(t, 'de-la-persona', 'ya-no-esta'), at(k8, 'skills', 'theirs'));
  q = ensureRepoLinks({ clone: u, home: k8 });
  casos.push(['AC18 segunda ejecución: agrega la entrada nueva y saca el enlace SUYO que quedó colgado; el colgado ajeno queda (espejo)',
    real(at(k8, 'skills', 'new-one')) === path.join(u, 'skills', 'new-one') && !lexists(at(k8, 'agents', 'rev-b.md')) && isLink(at(k8, 'skills', 'theirs'))
    && lexists(at(k8, 'agents', 'mine.md')) && ids(q) === 'agent-skills,agents/rev-a.md,skills/new-one,skills/tycon-pipeline']);
  casos.push(['AC18 …y lo dice: en skills «1 … agregad», en agents «1 sacad»',
    q.lines.some((l) => /skills/.test(l) && /1 enlace\(s\) por entrada agregad/.test(l)) && q.lines.some((l) => /agents/.test(l) && /1 sacad/.test(l))]);
  q = ensureRepoLinks({ clone: u, home: k8 });
  casos.push(['AC18 tercera ejecución sin cambios: sólo la línea del choque', q.lines.length === 1 && /no las piso/.test(q.lines[0])]);
  // en una entrada del clon: un colgado se repara; un enlace vivo a OTRO lado choca y no se toca
  const k9 = casa('k9'); fs.mkdirSync(at(k9, 'skills')); fs.mkdirSync(at(k9, 'agents'));
  const theirs = W(path.join(t, 'de-la-persona', 'rev-a.md'), '# el de la persona\n');
  fs.symlinkSync(path.join(t, 'clon-viejo', 'skills', 'tycon-pipeline'), at(k9, 'skills', 'tycon-pipeline')); fs.symlinkSync(theirs, at(k9, 'agents', 'rev-a.md'));
  q = ensureRepoLinks({ clone: u, home: k9, only: 'entries' });
  casos.push(['AC18 por entrada: un colgado con el nombre de una entrada se repara; un enlace vivo a otro lado choca y queda',
    real(at(k9, 'skills', 'tycon-pipeline')) === path.join(u, 'skills', 'tycon-pipeline') && real(at(k9, 'agents', 'rev-a.md')) === real(theirs)
    && /agents\/rev-a\.md/.test(q.lines.find((l) => /no las piso/.test(l)) || '') && !q.pieces.some((x) => x.id === 'agents/rev-a.md')]);

  // una entrada del CLON que es ella misma un enlace colgado no se enlaza (si no, se agregaría
  // y se sacaría en la misma corrida, todas las corridas, y se anotaría como pieza un enlace que ya no existe)
  const u2 = singleRepoClone('publico-colgado', 'harness'); fs.symlinkSync(path.join(t, 'no-existe', 'zzz'), path.join(u2, 'skills', 'dangling'));
  const k18 = casa('k18'); fs.mkdirSync(at(k18, 'skills')); fs.mkdirSync(at(k18, 'agents'));
  q = ensureRepoLinks({ clone: u2, home: k18, only: 'entries' });
  const firstRun = { dangling: lexists(at(k18, 'skills', 'dangling')), piece: q.pieces.some((x) => x.id === 'skills/dangling'), linked: real(at(k18, 'skills', 'tycon-pipeline')) === path.join(u2, 'skills', 'tycon-pipeline') };
  q = ensureRepoLinks({ clone: u2, home: k18, only: 'entries' });
  casos.push(['AC18 por entrada: una entrada del clon que es un enlace colgado no se enlaza ni es pieza; las sanas sí, y la segunda ejecución no dice nada',
    !firstRun.dangling && !firstRun.piece && firstRun.linked && q.lines.length === 0 && !q.pieces.some((x) => x.id === 'skills/dangling')]);
  // una entrada que no se puede escribir (la carpeta real no deja crear nada adentro): se dice, no tira, y no es pieza
  if (typeof process.getuid === 'function' && process.getuid() !== 0) {
    const k19 = casa('k19'); fs.mkdirSync(at(k19, 'skills')); fs.mkdirSync(at(k19, 'agents')); fs.chmodSync(at(k19, 'skills'), 0o555);
    let threwEntry = false; try { q = ensureRepoLinks({ clone: u, home: k19, only: 'entries' }); } catch (_) { threwEntry = true; }
    fs.chmodSync(at(k19, 'skills'), 0o755);
    casos.push(['AC18 por entrada: una entrada que no se puede escribir se dice («no pude crear o sacar»), no tira y no es pieza; la otra carpeta sí se enlaza',
      !threwEntry && q.lines.some((l) => /no pude crear o sacar \d+ enlace\(s\) por entrada/.test(l) && /skills\/tycon-pipeline/.test(l))
      && !q.pieces.some((x) => /^skills\//.test(x.id)) && real(at(k19, 'agents', 'rev-a.md')) === path.join(u, 'agents', 'rev-a.md')]);
  } else {
    // root escribe igual en una carpeta sin permiso: el caso no puede fallar ahí, y se dice en vez de perderlo callado
    console.log('⏭ ruta-canonica: NO MEDIDO — «una entrada que no se puede escribir» (corre como root, o sin uid: no hay permiso que negar)');
  }

  // --check: dice qué haría y no escribe
  const k10 = casa('k10');
  q = ensureRepoLinks({ clone: u, home: k10, check: true });
  casos.push(['AC18 --check en una HOME limpia: tres líneas con lo que haría, nada escrito, ninguna pieza',
    q.lines.length === 3 && q.lines.every((l) => /^\(--check\) /.test(l)) && fs.readdirSync(at(k10)).length === 0 && q.pieces.length === 0]);
  const k11 = casa('k11'); W(at(k11, 'skills', 'mine', 'SKILL.md'), '# mía\n');
  q = ensureRepoLinks({ clone: u, home: k11, only: 'entries', check: true });
  casos.push(['AC18 --check por entrada: dice cuántos agregaría y no escribe ninguno',
    fs.readdirSync(at(k11, 'skills')).join(',') === 'mine' && !lexists(at(k11, 'agents')) && q.lines.some((l) => /^\(--check\) /.test(l) && /skills/.test(l) && /agregar/.test(l))]);

  // nunca tira: la carpeta de Claude Code es un archivo
  const k12 = mk('casas', 'k12'); fs.writeFileSync(at(k12), 'un archivo donde iría la carpeta');
  let threw = false; try { q = ensureRepoLinks({ clone: u, home: k12 }); } catch (_) { threw = true; }
  casos.push(['AC18 un enlace que no se puede escribir: dice «no pude», no tira y no es pieza', !threw &&q.lines.length > 0 && q.lines.every((l) => /no pude/.test(l)) && q.pieces.length === 0]);

  // por la línea de comandos: el reporte de piezas (TYCON_REPORT_PIECES), --check que no lo escribe, y el uso
  const { spawnSync } = require('child_process');
  const cli = (args, env = {}) => spawnSync(process.execPath, [__filename, ...args], { windowsHide: true, encoding: 'utf8', env: Object.assign({}, process.env, { TYCON_REPORT_PIECES: '' }, env) });
  const k13 = casa('k13'); const rep = path.join(t, 'pieces-k13.tsv');
  let c1 = cli(['--ensure-repo-links', '--clone', u, '--home', k13, '--check'], { TYCON_REPORT_PIECES: rep });
  casos.push(['AC18 CLI --check: sale 0, dice qué haría, no escribe enlaces ni el reporte de piezas',
    c1.status === 0 && /\(--check\)/.test(c1.stdout) && fs.readdirSync(at(k13)).length === 0 && !fs.existsSync(rep)]);
  c1 = cli(['--ensure-repo-links', '--clone', u, '--home', k13], { TYCON_REPORT_PIECES: rep });
  const recorded = fs.existsSync(rep) ? fs.readFileSync(rep, 'utf8') : '';
  casos.push(['AC18 CLI con TYCON_REPORT_PIECES: anota «link<TAB>ruta<TAB>id» por cada enlace en su lugar',
    // (casos de arriba le suman entradas al clon de juguete: se mira la forma de cada línea y que estén las conocidas)
    c1.status === 0 && (() => {
      const lines = recorded.split('\n').filter(Boolean);
      return lines[0] === `link\t${at(k13, 'agent-skills')}\tagent-skills`
        && lines.every((l) => { const [k, w, id] = l.split('\t'); return k === 'link' && w === at(k13, ...id.split('/')); })
        && ['skills/tycon-pipeline', 'agents/rev-a.md'].every((id) => lines.some((l) => l.endsWith(`\t${id}`)));
    })()]);
  c1 = cli(['--ensure-repo-links', '--clone', a, '--home', casa('k14')], { TYCON_REPORT_PIECES: path.join(t, 'pieces-k14.tsv') });
  casos.push(['AC18 CLI en el clon del equipo: sale 0, no imprime nada y no anota nada',
    c1.status === 0 && c1.stdout === '' && !fs.existsSync(path.join(t, 'pieces-k14.tsv'))]);
  c1 = cli(['--ensure-repo-links', '--clone', u, '--home', casa('k15'), '--only', 'otra-cosa']);
  casos.push(['AC18 CLI --only con un valor que no existe: sale 2 (uso) y no escribe', c1.status === 2 && fs.readdirSync(at(path.join(t, 'casas', 'k15'))).length === 0]);
  const k16 = casa('k16');
  c1 = cli(['--ensure-link', '--clone', u, '--home', k16]);
  casos.push(['AC18 --ensure-link: en el repo único crea SÓLO el nombre del arnés (el lugar; desde la tanda C de la 8.19, una máquina nueva no recibe el viejo)',
    c1.status === 0 && real(rutaEnlace(k16)) === u && fs.readdirSync(at(k16)).filter((n) => !n.startsWith('.')).sort().join(',') === (LEGACY_FOR_NEW_MACHINES ? [PLACE().LEGACY_PLACE_NAME, PLACE().PLACE_NAME] : [PLACE().PLACE_NAME]).sort().join(',')]);

  // ── Prueba unitaria: la máquina del equipo en la TRANSICIÓN ───────────────────────────────────
  // El clon del arnés ya trae skills/ y agents/ (`u`), y la máquina sigue con su clon viejo de agent-skills: una carpeta
  // REAL en las skills instaladas, con skills y agents enlazados a su interior. Cero líneas, ninguna pieza, nada movido.
  // 🔴 Sin esta regla el instalador diría tres líneas por corrida —«hay una carpeta real… no la piso» y dos
  //    «apunta a otro lado que sirve… no lo muevo»—, también con --check.
  const separate = typeof separateSkillsClone === 'function' ? separateSkillsClone : () => undefined;
  const teamHome = (name, { git = true, links = true } = {}) => {
    const h = casa(name); const d = at(h, 'agent-skills');
    for (const s of [['skills', 'tycon-pipeline'], ['agents']]) fs.mkdirSync(path.join(d, ...s), { recursive: true });
    if (git) fs.mkdirSync(path.join(d, '.git'), { recursive: true });   // alcanza con la carpeta: «es un clon» se decide por ella
    W(path.join(d, 'untracked.txt'), 'lo del dev\n');
    if (links) { fs.symlinkSync(path.join(d, 'skills'), at(h, 'skills')); fs.symlinkSync(path.join(d, 'agents'), at(h, 'agents')); }
    return h;
  };
  const shape = (h) => ['agent-skills', 'skills', 'agents'].map((n) => { const e = estadoEnlace({ enlace: at(h, n) }); return `${n}:${e.estado}:${e.destino || ''}`; }).join('|');
  const m1 = teamHome('m1');
  const shapeBefore = shape(m1);
  casos.push(['T29 separateSkillsClone: en la máquina del equipo devuelve el clon viejo; con un clon del arnés sin skills/, null',
    separate({ clone: u, home: m1 }) === real(at(m1, 'agent-skills')) && separate({ clone: a, home: m1 }) === null]);
  const runs = [0, 1, 2].map(() => ensureRepoLinks({ clone: u, home: m1 }));
  casos.push(['T29 la máquina del equipo, tres ejecuciones seguidas: cero líneas, ninguna pieza, y no aplica (como antes de traer skills/)',
    runs.every((r) => r.lines.length === 0 && r.pieces.length === 0 && r.applies === false)]);
  q = ensureRepoLinks({ clone: u, home: m1, check: true });
  casos.push(['T29 …con --check: cero líneas', q.lines.length === 0 && q.pieces.length === 0]);
  casos.push(['T29 …por partes, como las llama el instalador (--only agent-skills, --only entries): cero líneas',
    ensureRepoLinks({ clone: u, home: m1, only: 'agent-skills' }).lines.length === 0 && ensureRepoLinks({ clone: u, home: m1, only: 'entries' }).lines.length === 0]);
  casos.push(['T29 …y nada se movió: la carpeta sigue real, con lo del dev, y los dos enlaces apuntan a donde apuntaban',
    shape(m1) === shapeBefore && isRealDir(at(m1, 'agent-skills')) && lexists(path.join(at(m1, 'agent-skills'), 'untracked.txt'))]);
  const repPieces = path.join(t, 'pieces-m1.tsv');
  c1 = cli(['--ensure-repo-links', '--clone', u, '--home', m1], { TYCON_REPORT_PIECES: repPieces });
  casos.push(['T29 CLI en la máquina del equipo: sale 0, no imprime nada y no anota ninguna pieza',
    c1.status === 0 && c1.stdout === '' && c1.stderr === '' && !fs.existsSync(repPieces)]);
  c1 = cli(['--separate-skills-clone', '--clone', u, '--home', m1]);
  const c2 = cli(['--separate-skills-clone', '--clone', a, '--home', m1]);
  casos.push(['T29 CLI --separate-skills-clone: en la transición imprime el clon viejo; si el clon no trae skills/, nada; sale 0 en los dos',
    c1.status === 0 && c1.stdout === `${real(at(m1, 'agent-skills'))}\n` && c2.status === 0 && c2.stdout === '']);
  // el clon viejo en otra carpeta, con las skills instaladas como ENLACE a él: son dos clones igual
  const m2 = casa('m2'); const elsewhere = real(mk('equipo-git', 'agent-skills'));
  mk('equipo-git', 'agent-skills', 'skills', 'tycon-pipeline'); mk('equipo-git', 'agent-skills', 'agents'); mk('equipo-git', 'agent-skills', '.git');
  fs.symlinkSync(elsewhere, at(m2, 'agent-skills')); fs.symlinkSync(path.join(elsewhere, 'skills'), at(m2, 'skills')); fs.symlinkSync(path.join(elsewhere, 'agents'), at(m2, 'agents'));
  q = ensureRepoLinks({ clone: u, home: m2 });
  casos.push(['T29 las skills instaladas ENLAZADAS a un clon viejo que vive en otra carpeta: también es la transición, calla y no mueve',
    separate({ clone: u, home: m2 }) === elsewhere && q.lines.length === 0 && real(at(m2, 'agent-skills')) === elsewhere && real(at(m2, 'skills')) === path.join(elsewhere, 'skills')]);
  // en la transición NUNCA se apunta nada a este clon: una entrada que falta no se crea (quedaría colgada si `main`
  // volviera a antes de la unión) y tampoco suma un aviso nuevo en cada arranque; lo dice `doctor`
  const m3 = teamHome('m3', { links: false });
  q = ensureRepoLinks({ clone: u, home: m3 });
  casos.push(['T29 en la transición, skills y agents que faltan no se crean hacia este clon, y no se dice nada',
    q.lines.length === 0 && q.pieces.length === 0 && !lexists(at(m3, 'skills')) && !lexists(at(m3, 'agents'))]);
  // (error) callar vale SÓLO para el estado conocido
  const m4 = teamHome('m4', { git: false });
  q = ensureRepoLinks({ clone: u, home: m4 });
  casos.push(['T29 (error) una carpeta real con skills/ pero que NO es un clon (sin .git): avisa como siempre («carpeta real», y los dos «no lo muevo»)',
    separate({ clone: u, home: m4 }) === null && q.lines.filter((l) => /carpeta real/.test(l)).length === 1 && q.lines.filter((l) => /no lo muevo/.test(l)).length === 2
    && isRealDir(at(m4, 'agent-skills'))]);
  const m5 = casa('m5'); W(path.join(at(m5, 'agent-skills'), 'mio.txt'), 'x'); fs.mkdirSync(path.join(at(m5, 'agent-skills'), '.git'), { recursive: true });
  q = ensureRepoLinks({ clone: u, home: m5, only: 'agent-skills' });
  casos.push(['T29 (error) un clon de OTRA cosa (con .git, sin skills/tycon-pipeline ni agents/): avisa «carpeta real» y no lo pisa',
    separate({ clone: u, home: m5 }) === null && q.lines.length === 1 && /carpeta real/.test(q.lines[0]) && lexists(path.join(at(m5, 'agent-skills'), 'mio.txt'))]);
  const u3 = singleRepoClone('publico-otro', 'harness'); mk('publico-otro', 'harness', '.git');
  const m6 = casa('m6');
  fs.symlinkSync(u3, at(m6, 'agent-skills')); fs.symlinkSync(path.join(u3, 'skills'), at(m6, 'skills')); fs.symlinkSync(path.join(u3, 'agents'), at(m6, 'agents'));
  q = ensureRepoLinks({ clone: u, home: m6 });
  casos.push(['T29 (error) los enlaces apuntan a OTRO clon del arnés entero (un clon descartable corrido acá): se sigue diciendo «no lo muevo», tres veces',
    separate({ clone: u, home: m6 }) === null && q.lines.length === 3 && q.lines.every((l) => /no lo muevo/.test(l)) && real(at(m6, 'agent-skills')) === u3]);
  const m7 = casa('m7'); fs.symlinkSync(u, at(m7, 'agent-skills'));
  casos.push(['T29 (espejo) el árbol único —las skills instaladas ya son este clon— no es la transición: los enlaces se crean como siempre',
    separate({ clone: u, home: m7 }) === null && ensureRepoLinks({ clone: u, home: m7 }).lines.filter((l) => /cread[oa]/.test(l)).length === 2]);
  casos.push(['T29 (contrato C4) isSingleRepo no cambió: el clon unido sí, el del equipo sin skills/ no, y el clon viejo de skills también da sí',
    isSingleRepo(u) === true && isSingleRepo(a) === false && isSingleRepo(real(at(m1, 'agent-skills'))) === true && isSingleRepo.length === 1]);

  // ── el clon viejo ignora las skills de la cuenta ─────────────────────────────────────────────────
  // 🔴 Sin la exclusión local, en la transición el instalador no hace nada y los archivos de skills/synced/ quedan sueltos
  //    adentro del clon viejo. Repos de git DE VERDAD: la pregunta la contesta git.
  const { spawnSync: sp } = require('child_process');
  const gitOk = sp('git', ['--version'], { windowsHide: true, encoding: 'utf8' }).status === 0;
  if (gitOk) {
    const gitHome = (name) => {
      const h = teamHome(name, { git: false });
      sp('git', ['init', '-q', at(h, 'agent-skills')], { windowsHide: true, encoding: 'utf8' });
      return h;
    };
    const exclude = (h) => path.join(at(h, 'agent-skills'), '.git', 'info', 'exclude');
    const ignored = (h) => sp('git', ['-C', at(h, 'agent-skills'), 'check-ignore', '-q', '--no-index', 'skills/synced/x'], { windowsHide: true }).status === 0;
    const readOr = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return null; } };
    const g1 = gitHome('g1');
    const before1 = readOr(exclude(g1));
    q = ensureRepoLinks({ clone: u, home: g1, check: true, only: 'agent-skills' });
    casos.push(['T30 --check en el clon viejo que no ignora skills/synced/: una línea «agregaría» y no escribe',
      !ignored(g1) && q.lines.length === 1 && /^\(--check\) .*agregaría skills\/synced\//.test(q.lines[0]) && readOr(exclude(g1)) === before1]);
    q = ensureRepoLinks({ clone: u, home: g1, only: 'entries' });
    casos.push(['T30 la llamada de las entradas no lo hace (una vez por ejecución, con la de agent-skills)',
      q.lines.length === 0 && readOr(exclude(g1)) === before1]);
    q = ensureRepoLinks({ clone: u, home: g1, only: 'agent-skills' });
    casos.push(['T30 la llamada de agent-skills lo agrega al exclude local: una línea, y git ya lo ignora',
      q.lines.length === 1 && /no ignoraba skills\/synced\//.test(q.lines[0]) && ignored(g1)
      && readOr(exclude(g1)).startsWith(before1 || '') && readOr(exclude(g1)).split('\n').filter((l) => l === 'skills/synced/').length === 1]);
    const after1 = readOr(exclude(g1));
    const runs30 = [0, 1].map(() => ensureRepoLinks({ clone: u, home: g1 }));
    casos.push(['T30 con la línea ya puesta: dos ejecuciones más, cero líneas, el archivo igual byte a byte',
      runs30.every((r) => r.lines.length === 0) && readOr(exclude(g1)) === after1]);
    const g2 = gitHome('g2');
    W(path.join(at(g2, 'agent-skills'), '.gitignore'), 'skills/synced/\n');
    const before2 = readOr(exclude(g2));
    q = ensureRepoLinks({ clone: u, home: g2, only: 'agent-skills' });
    casos.push(['T30 si el repo ya lo ignora por su .gitignore: no toca el exclude ni dice nada',
      q.lines.length === 0 && readOr(exclude(g2)) === before2]);
    const g3 = gitHome('g3');
    W(exclude(g3), '# lo del dev\n*.bak');
    ensureRepoLinks({ clone: u, home: g3, only: 'agent-skills' });
    casos.push(['T30 un exclude que no termina en salto de línea: lo del dev queda intacto y la línea va en su propio renglón',
      readOr(exclude(g3)).startsWith('# lo del dev\n*.bak\n') && ignored(g3)
      && sp('git', ['-C', at(g3, 'agent-skills'), 'check-ignore', '-q', '--no-index', 'a.bak'], { windowsHide: true }).status === 0]);
    // (error) un `.git` vacío adentro de un repo de verdad: git contestaría por el repo de afuera. No se escribe en ninguno
    const outer = real(mk('afuera')); sp('git', ['init', '-q', outer], { windowsHide: true });
    const g4 = casa('g4'); const inner = path.join(outer, 'agent-skills');
    fs.mkdirSync(path.join(inner, 'skills', 'tycon-pipeline'), { recursive: true }); fs.mkdirSync(path.join(inner, 'agents'));
    fs.mkdirSync(path.join(inner, '.git'));
    fs.symlinkSync(inner, at(g4, 'agent-skills'));
    const outerBefore = readOr(path.join(outer, '.git', 'info', 'exclude'));
    q = ensureRepoLinks({ clone: u, home: g4, only: 'agent-skills' });
    casos.push(['T30 (error) un .git vacío adentro de otro repo: calla y no escribe en el exclude del repo de afuera',
      separateSkillsClone({ clone: u, home: g4 }) === real(inner) && q.lines.length === 0
      && readOr(path.join(outer, '.git', 'info', 'exclude')) === outerBefore]);
    casos.push(['T30 (error) git que no se puede correr: «no sé», no escribe',
      ignoreSyncedSkills({ dir: at(gitHome('g5'), 'agent-skills'), git: path.join(t, 'no-hay-git') }).action === 'unknown']);
  } else {
    casos.push(['T30 NO MEDIDO: no hay git en esta máquina', false]);
  }

  fs.rmSync(t, { recursive: true, force: true });
  let malos = 0;
  for (const [n, ok] of casos) { if (!ok) malos++; console.log(`${ok ? '✅' : '❌'} ${n}`); }
  console.log(malos ? `❌ ruta-canonica selftest: ${malos}/${casos.length} mal` : `✅ ruta-canonica selftest: ${casos.length}/${casos.length}`);
  return malos ? 1 : 0;
}

/**
 * La línea de comandos, como función: sale con `process.exit`, como siempre. La llama el arranque de este
 * archivo como programa y la tanda del aplicador (scripts/setup/applier-batch.js), que atrapa esa salida en su mismo
 * proceso. Los nombres viejos de las opciones los traduce el arranque, antes de llamarla.
 */
function cli(argv) {
  if (argv.includes('--selftest')) process.exit(selftest());
  const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  if (argv.includes('--ensure-link')) {
    const check = argv.includes('--check');
    const r = asegurarEnlace({ clon: arg('--clone'), home: arg('--home'), check, forzar: arg('--link'), prefer: arg('--prefer'), keepLegacy: argv.includes('--keep-legacy') });
    process.stdout.write(r.mensaje + '\n');
    // los otros dos lugares viejos, con la misma regla: después del lugar, y nunca durante una mudanza
    const o = retireOldPlaces({ home: arg('--home'), check, keepLegacy: argv.includes('--keep-legacy') });
    for (const l of o.lines) process.stdout.write(l + '\n');
    // el plan del instalador: sólo con --check, en el temporal que deja `--plan-json`. Trae
    // los dos nombres del lugar, cada uno con lo que le pasaría, y los lugares viejos que se retirarían
    const action = planAction(r.accion);
    const planned = action ? [{ where: r.ruta, id: PLACE().PLACE_NAME, action }] : [];
    if (r.legacy && r.legacy.action) planned.push({ where: r.legacy.ruta, id: PLACE().LEGACY_PLACE_NAME, action: r.legacy.action });
    planned.push(...o.planned);
    if (check) appendPlan(process.env.TYCON_PLAN_PIECES, planned);
    process.exit(r.accion === 'invalid' || r.accion === 'refused' ? 2 : 0);
  }
  if (argv.includes('--ensure-repo-links')) {
    const only = argv.includes('--only') ? String(arg('--only') || '') : null;
    if (only !== null && !['agent-skills', 'entries'].includes(only)) {
      process.stderr.write(`canonical-path.js: --only «${only}»: tiene que ser agent-skills o entries\n`);
      process.exit(2);
    }
    const check = argv.includes('--check');
    const r = ensureRepoLinks({ clone: arg('--clone'), home: arg('--home'), check, only });
    for (const l of r.lines) process.stdout.write(l + '\n');
    // el reporte de piezas del instalador: el mismo temporal y la misma forma que anotan él y el sync
    const pieces = process.env.TYCON_REPORT_PIECES;
    if (pieces && !check && r.pieces.length) {
      try { fs.appendFileSync(pieces, r.pieces.map((p) => `link\t${p.where}\t${p.id}\n`).join('')); }
      catch (e) { process.stderr.write(`⚠ tycon: no pude anotar los enlaces del repo único en el reporte de piezas (${e && e.message})\n`); }
    }
    if (check) appendPlan(process.env.TYCON_PLAN_PIECES, r.plan);
    process.exit(0);   // sale 0 siempre (2 sólo por uso): un enlace que no se pudo escribir avisa, no frena el arranque
  }
  if (argv.includes('--place-pieces')) {
    // una pieza `link` por cada nombre del lugar que ES un enlace (un junction en Windows), con la
    // ruta sin resolver. Lo pregunta Node porque en el bash de Git para Windows `-L` no reconoce un junction. Sale 0
    for (const p of placePieces({ home: arg('--home') })) process.stdout.write(`link\t${p.where}\t${p.id}\n`);
    process.exit(0);
  }
  if (argv.includes('--separate-skills-clone')) {
    // la pregunta de la transición, para quien no puede cargar este archivo (harness.js corre desde su copia fija;
    // un guion de shell): imprime la ruta del clon aparte, o nada. Sale 0 siempre
    const dir = separateSkillsClone({ clone: arg('--clone'), home: arg('--home') });
    if (dir) process.stdout.write(dir + '\n');
    process.exit(0);
  }
  const m = aviso({ clon: arg('--clone'), canonica: arg('--canonical'), home: arg('--home') });
  if (m) console.log(m);
  process.exit(0);
}

if (require.main === module) {
  aliasArgv('scripts/lib/canonical-path.js', { exitCode: 2 });   // los nombres viejos siguen andando
  cli(process.argv.slice(2));
}
module.exports = { samePath, avisosDelRetiro, aviso, asegurarEnlace, estadoEnlace, rutaEnlace, esClonDelArnes, ensurePlace, placePieces, placePlan, nameState, pointName, removeName, takePlaceLock, LEGACY_FOR_NEW_MACHINES, ensureRepoLinks, isSingleRepo, REPO_LINKS, separateSkillsClone, ignoreSyncedSkills, ownHardLink, forgetHardLink, hardLinksFile, packEntries, oldPlacesPlan, retireOldPlaces, restoreOldPlaces, rewriteOldStateMentions, REWRITABLE, guardReadsNewConfig, readOldPlacesNote, noteOldPlaceRetired, OLD_PLACES_NOTE, cli };
// el nombre del lugar, que sale de place.js, cargada al pedirlo
Object.defineProperty(module.exports, 'NOMBRE_ENLACE', { enumerable: true, get: () => PLACE().PLACE_NAME });
