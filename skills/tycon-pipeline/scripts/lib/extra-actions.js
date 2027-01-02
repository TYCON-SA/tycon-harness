#!/usr/bin/env node
'use strict';
/**
 * extra-actions.js — las acciones extra que un modo de trabajo corre antes o después de un paso.
 *
 * Una acción vive en un paquete revisado (`extraActions` de su `pack.json`): `{ id, name, run, timeoutSeconds? }`. El modo
 * la nombra en un paso, `steps.<paso>.actions: { before: [...], after: [...] }`, con renglones
 * `{ action: "<paquete>/<id>", stop_on_fail?: true|false }`. La forma la valida work-modes.js; las acciones salen de la
 * copia del modo que da run-mode.js (el registro aceptado de la rama), nunca de un archivo del repo ni de un argumento.
 * Este archivo es el único que lee `actions` de un modo.
 *
 * Cuándo corre (lo llaman los comandos de la corrida, ningún gancho):
 *   · antes del Arranque: pipeline-start.js, antes de escribir el marcador;
 *   · al cerrar un paso (marker-complete-step.js): las de antes de ese paso que no salieron bien, las de después, y,
 *     con el paso cerrado, las de antes del paso que sigue, una sola vez por corrida. Con «Aprobar el plan» van también
 *     las de «Revisar el plan», que vive adentro;
 *   · «Revisión a fondo»: al congelar lo que mira y al anotar su resultado (marker-adversarial.js). Salteada, no corren;
 *   · «Probar en vivo»: con lo anterior cerrado y al anotar que pasó (marker-checks.js); sin esa anotación, al cerrar
 *     «Preparar el pull request» con la prueba en verde;
 *   · `marker.js extra-actions retry`: las de momentos ya pasados que no salieron bien, sin cerrar ni abrir pasos;
 *   · en un arreglo sin historia, que no cierra pasos: `marker.js adhoc actions` y `adhoc clear` (`laneMoments`).
 *
 * Cómo corre: sin consola (la lista de palabras, sin shell), en la raíz del repo, `node` con el node de este proceso. En
 * las palabras se reemplazan TYCON_HARNESS_DIR, TYCON_REPO_DIR y TYCON_PACK_DIR; el entorno suma esas tres,
 * TYCON_ACTION_OUT (su carpeta) y TYCON_ACTION_CONTEXT (un JSON con el paso, el momento, el modo, el repo, la rama, la
 * tanda, la historia y la sesión). Falla si sale distinto de 0, si no termina en su tope, si no está disponible para el
 * repo, o si cambió archivos del repo (`git status` entero antes y después, sin la carpeta de salida de la acción).
 *
 * Lo que queda: `extra-actions.json` en la carpeta de la ejecución (el último resultado de cada acción por paso y
 * momento), la salida de cada una en `extra-actions/<paso>-<momento>-<paquete>.<id>.log`, y en `gates.log` un renglón
 * `extra-action-ok`, `extra-action-failed` o `extra-action-ignored`.
 *
 *   node extra-actions.js list --repo <repo> [--json]
 *   node extra-actions.js try --pack-dir <carpeta> --action <id> --step <paso> --moment before|after --repo <repo>
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { gitOut, isInside, runGit } = require('./path-resolver.js');

const RM = require('./run-mode.js');

const VERSION = 1;
const TOPE_S = 120;
const MOMENTS = Object.freeze(['before', 'after']);
const CAMPOS = Object.freeze(['id', 'name', 'run', 'timeoutSeconds']);
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ID_MAX = 40;
const NAME_MAX = 40;
const RAIZ_DEL_ARNES = path.resolve(__dirname, '..', '..', '..', '..');
const RESULTS = 'extra-actions.json';
const MOMENTO_TEXTO = { before: 'antes de', after: 'después de' };

const sinGit = () => require(path.join(RAIZ_DEL_ARNES, 'scripts', 'lib', 'clean-git-env.js')).sinGitDelPadre();
const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };
const primerRenglon = (e) => String((e && e.message) || e).split('\n')[0];
/** La carpeta de los paquetes del propio arnés (ninguna variable la cambia), o null si no se sabe. */
function carpetaDePaquetes() { try { return real(require('./packs.js').harnessPacksDir()); } catch (_) { return null; } }
/** ¿Salió bien con la carpeta de paquetes de ahora? Un «ok» con otra carpeta no cuenta. */
const okVigente = (p, carpeta) => !!p && p.resultado === 'ok' && !!carpeta && p.carpeta === carpeta;

/** El nombre de un paso para la persona («Programar», «Armar el plan»). */
function stepName(paso) { return RM.stepName(paso); }
/** «antes de Programar», «después de Armar el plan». */
const cuando = (paso, momento) => `${MOMENTO_TEXTO[momento] || momento} ${stepName(paso)}`;
/** Un resultado en un renglón: «✓ Avisar al canal (después de Implementar): salió bien». */
const renglonDe = (x, paso, momento) => `${x.resultado === 'ok' ? '✓' : '✗'} ${x.nombre} (${cuando(paso, momento)}): ${x.resultado === 'ok' ? 'salió bien' : x.motivo}`;
const APAGADO = 'ese paso no se hace en este modo: queda puesta y no corre';
const SIN_CARPETA = 'esta corrida no tiene carpeta de la ejecución: corré `pipeline.js start`, que se la pone';

/** El paso que sigue en la corrida: el primero pendiente, sin contar el Arranque ni los de bandera; null si no queda ninguno. */
function nextStep(marker) {
  const { byId } = require('./steps.js');
  return ((marker && marker.stepsPending) || []).map(String).find((id) => id !== 'start' && !(byId(id) && byId(id).flag)) || null;
}

/** Un paso, y antes la parte que un modo prende adentro de él («Revisar el plan», en «Aprobar el plan»): se cierran juntos. */
const withPart = (paso) => [(require('./steps.js').byId(paso) || {}).modePart, { id: paso }].filter(Boolean).map((p) => p.id);
/** Los pasos que empiezan con el cierre recién anotado: el que sigue, con su parte, y «Probar en vivo», que ningún comando empieza. */
function startingSteps(marker) {
  const sigue = nextStep(marker);
  const enVivo = sigue === 'prepare-commit' && marker.dodRuntimeChecked !== true;
  return [...(enVivo ? ['live-check'] : []), ...(sigue ? withPart(sigue) : [])];
}

// --- la acción, en su paquete ------------------------------------------------------------------------------------------

/** El motivo por el que `a` no es una acción, o null. */
function actionProblem(a) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return 'no es un objeto';
  const fuera = Object.keys(a).filter((k) => !CAMPOS.includes(k));
  if (fuera.length) return `trae ${fuera.map((k) => `«${k}»`).join(', ')}, fuera de ${CAMPOS.join(', ')}`;
  if (typeof a.id !== 'string' || !ID_RE.test(a.id) || a.id.length > ID_MAX) return `«id» tiene que ser minúsculas, números y guiones, hasta ${ID_MAX} letras`;
  if (typeof a.name !== 'string' || !a.name.trim() || [...a.name.normalize('NFC')].length > NAME_MAX) return `«name» tiene que ser un texto no vacío de hasta ${NAME_MAX} letras`;
  if (!Array.isArray(a.run) || !a.run.length || !a.run.every((x) => typeof x === 'string' && x)) return '«run» tiene que ser una lista de palabras no vacías';
  if (a.timeoutSeconds != null && !(Number.isInteger(a.timeoutSeconds) && a.timeoutSeconds >= 1 && a.timeoutSeconds <= 600)) return '«timeoutSeconds» tiene que ser un entero de 1 a 600';
  return null;
}

/** Una acción del paquete `paquete` (con su carpeta), como la usa este archivo. */
function describir(paquete, dir, crudo, motivoDelPaquete = null) {
  const problema = actionProblem(crudo);
  const id = crudo && typeof crudo.id === 'string' ? crudo.id : '?';
  const motivo = motivoDelPaquete || problema;
  return {
    paquete, id, ref: `${paquete}/${id}`, dir,
    nombre: crudo && typeof crudo.name === 'string' && crudo.name.trim() ? crudo.name : `${paquete}/${id}`,
    topeS: crudo && Number.isInteger(crudo.timeoutSeconds) ? crudo.timeoutSeconds : TOPE_S,
    argv: !problema ? crudo.run.slice() : null,
    disponible: !motivo, motivo: motivo || null, crudo,
  };
}

/**
 * Las acciones de los paquetes instalados, cada una con si está disponible en `repo`: lo está si su paquete es de los
 * activos del repo (`packs.default` y la lista `packs:` commiteada de `.tycon/advisors.yaml`, como los revisores) y está
 * bien escrita. Salen siempre de la carpeta del propio arnés: ni `TYCON_PACKS_DIR` ni `TYCON_PACKS_DEFAULT` cambian qué
 * código corre. `{ acciones }`, o `{ acciones: [], error }` si no se pueden leer los paquetes.
 */
function available(repo) {
  try {
    const packs = require('./packs.js');
    const dir = packs.harnessPacksDir();
    if (!fs.existsSync(dir)) return { acciones: [] };
    const instalados = packs.cargarPaquetes({ packsDir: dir, agentsDir: path.join(RAIZ_DEL_ARNES, 'agents'), banderas: packs.BANDERAS });
    const conAcciones = instalados.filter((p) => Array.isArray(p.acciones) && p.acciones.length);
    if (!conAcciones.length) return { acciones: [] };
    const env = { ...process.env, TYCON_PACKS_DEFAULT: '' };
    const org = packs.activosDeLaOrganizacion({ instalados, dir, env, arnes: RAIZ_DEL_ARNES }).map((p) => p.nombre);
    // la lista `packs:` del repo, de lo commiteado: un archivo sin commitear no cambia qué acciones corren
    const txt = repo ? require('./config-source.js').textoParaFreno(repo) : null;
    const declarados = txt ? packs.paquetesDeclarados(txt) : null;
    packs.exigirInstalados({ declarados, instalados: instalados.map((p) => p.nombre), dir, archivo: '.tycon/advisors.yaml' });
    const activos = declarados === null ? org : org.filter((n) => declarados.includes(n));
    const acciones = [];
    for (const p of conAcciones) {
      const fuera = activos.includes(p.nombre) ? null : `el paquete ${p.nombre} no está activo en este repo`;
      // un id repetido en el paquete: ninguna de las dos corre (cuál es cuál no se decide en silencio)
      const ids = p.acciones.map((a) => (a && typeof a.id === 'string' ? a.id : null));
      for (const [i, a] of p.acciones.entries()) {
        const repetido = ids[i] !== null && ids.indexOf(ids[i]) !== ids.lastIndexOf(ids[i]) ? `el id «${ids[i]}» está repetido en el paquete ${p.nombre}` : null;
        acciones.push(describir(p.nombre, p.dir, a, fuera || repetido));
      }
    }
    return { acciones };
  } catch (e) {
    const detalle = Array.isArray(e && e.errores) && e.errores.length ? e.errores.map((x) => x.motivo).join('; ') : primerRenglon(e);
    return { acciones: [], error: `no pude leer los paquetes (${detalle})` };
  }
}

// --- las acciones de un modo -------------------------------------------------------------------------------------------

/**
 * Las acciones de la copia de un modo, por paso y momento: `{ '<paso>.<momento>': [{ action, stop_on_fail }] }`, sólo
 * los momentos con alguna. Una copia sin `actions` en un paso (escrita antes de las acciones) vale como listas vacías. Las
 * de un paso apagado, o de una parte cuyo paso está apagado, no cuentan; `apagados: true` da sólo ésas.
 */
function momentsOf(copia, { apagados = false } = {}) {
  const out = {};
  const pasos = copia && copia.steps && typeof copia.steps === 'object' ? copia.steps : {};
  const apagado = (paso) => Boolean(pasos[paso]) && pasos[paso].on === false;
  for (const [paso, st] of Object.entries(pasos)) {
    const acciones = st && st.actions && typeof st.actions === 'object' ? st.actions : null;
    if (!acciones || Object.keys(pasos).some((p) => apagado(p) && withPart(p).includes(paso)) !== apagados) continue;
    for (const momento of MOMENTS) {
      const lista = Array.isArray(acciones[momento]) ? acciones[momento] : [];
      const filas = lista.filter((r) => r && typeof r.action === 'string').map((r) => ({ action: r.action, stop_on_fail: r.stop_on_fail === true }));
      if (filas.length) out[`${paso}.${momento}`] = filas;
    }
  }
  return out;
}

/** Las acciones del marcador para un paso y un momento (el resumen que guarda `workMode.acciones`). */
function listaDe(marker, paso, momento) {
  const ac = marker && marker.workMode && marker.workMode.acciones;
  const l = ac && Array.isArray(ac[`${paso}.${momento}`]) ? ac[`${paso}.${momento}`] : [];
  return l;
}

// --- los resultados ----------------------------------------------------------------------------------------------------

/**
 * Los resultados de la corrida. Sin archivo, vacíos. Ilegible (o con una forma que no es la suya), vacíos y con
 * `ilegible: true`: quien lo vaya a escribir guarda antes una copia y lo anota.
 */
function leerResultados(file) {
  let texto;
  try { texto = fs.readFileSync(file, 'utf8'); } catch (e) {
    return { version: VERSION, momentos: {}, ...(e.code === 'ENOENT' ? {} : { ilegible: true }) };
  }
  try {
    const j = JSON.parse(texto);
    const bien = j && typeof j === 'object' && j.momentos && typeof j.momentos === 'object' && !Array.isArray(j.momentos)
      && Object.values(j.momentos).every((m) => m && typeof m === 'object' && !Array.isArray(m));
    if (bien) return j;
  } catch (_) { /* ilegible */ }
  return { version: VERSION, momentos: {}, ilegible: true };
}
function escribirResultados(file, j) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(j, null, 2)}\n`);
  fs.renameSync(tmp, file);
}
/** Copia un archivo de resultados ilegible antes de pisarlo (`<archivo>.ilegible-<hora>`); null si no pudo. */
function guardarIlegible(file) {
  const copia = `${file}.ilegible-${Date.now()}`;
  try { fs.copyFileSync(file, copia); return copia; } catch (_) { return null; }
}

// --- cómo corre --------------------------------------------------------------------------------------------------------

/** El `git status --porcelain` entero del repo, renglón por renglón, sin lo que está debajo de `fuera`; null si git falla. */
function estadoDelRepo(repo, fuera) {
  const r = runGit(String(repo), ['status', '--porcelain=v1', '-z', '-uall'], { env: sinGit(), timeout: 'none', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) return null;
  const raiz = (() => {
    const t = gitOut(String(repo), ['rev-parse', '--show-toplevel'], { env: sinGit(), timeout: 'none' });
    return t !== null ? real(t) : real(repo);
  })();
  const excluidos = fuera.filter(Boolean).map((f) => real(f));
  const partes = r.raw.split('\0');
  const out = [];
  for (let i = 0; i < partes.length; i++) {
    const l = partes[i];
    if (!l) continue;
    const codigo = l.slice(0, 2);
    const ruta = l.slice(3);
    // un renombre, en el índice o en la copia de trabajo (` R` con `git add -N`), trae su ruta de origen en la parte siguiente
    if (/[RC]/.test(codigo)) i += 1;
    const abs = path.join(raiz, ruta);
    if (excluidos.some((x) => isInside(abs, x))) continue;
    out.push(l);
  }
  return out.sort();
}

const rutaDe = (l) => l.slice(3);

/** El commit de `HEAD` del repo, o null: una acción que guarda un commit deja el `git status` igual y mueve la rama. */
function cabezaDe(repo) {
  return gitOut(String(repo), ['rev-parse', '--verify', '-q', 'HEAD'], { env: sinGit(), timeout: 'none' });
}

// `TYCON_HARNESS_DIR`, `TYCON_REPO_DIR` y `TYCON_PACK_DIR` (con `$` o sin él) se reemplazan sólo como palabra entera o al
// principio de una ruta (`TYCON_PACK_DIR/actions/x.js`): dentro del código de un `node -e`, que lee el ambiente, quedan como
// están, y la acción las lee del ambiente
const CARPETA_RE = /^\$?TYCON_(HARNESS|REPO|PACK)_DIR(?=$|[\\/])/;

/** Una variable del entorno; en Windows sin distinguir mayúsculas (`Path`, `PATH`). */
function variable(env, nombre, windows) {
  if (!windows) return env[nombre];
  const k = Object.keys(env).find((x) => x.toLowerCase() === nombre.toLowerCase() && env[x]);
  return k === undefined ? undefined : env[k];
}

/**
 * El programa que lanza una acción: `{ programa }`, o `{ motivo }` si no se lanza. `node` es el node de este proceso. Un
 * nombre con carpeta queda como está: lo escribió el paquete. Un nombre sin carpeta (`git`, `python`) se busca sólo en
 * las carpetas absolutas del PATH, y se lanza con la ruta entera: lanzado por su nombre, en Windows Node lo busca
 * primero en la carpeta de trabajo (la raíz del repo), y un `git.exe` dejado en el repo correría en lugar del real; en
 * Mac y Linux, una entrada vacía o relativa del PATH (`::`, `.`) hace lo mismo. `ctx` (platform, env, existe) es para
 * las pruebas.
 */
function programaDe(cmd, ctx = {}) {
  const windows = (ctx.platform || process.platform) === 'win32';
  if (windows ? /^node(\.exe)?$/i.test(cmd) : cmd === 'node') return { programa: process.execPath };
  const env = ctx.env || process.env;
  // en Windows, `C:git.exe` también trae carpeta (la actual de la unidad): como `./git.exe`, lo eligió el paquete
  if (windows ? /[\\/:]/.test(cmd) : cmd.includes('/')) return { programa: cmd };
  // sin PATH en el entorno, Mac y Linux lanzan con el de fábrica, y así se busca acá; un PATH vacío no tiene carpetas
  const crudo = variable(env, 'PATH', windows);
  const lista = crudo === undefined && !windows ? '/usr/bin:/bin' : String(crudo || '');
  // en Windows, sólo con unidad (`C:\…`) o de red (`\\…`): `\tools` se resuelve contra la unidad de la carpeta de trabajo
  const absoluta = windows ? (d) => /^[a-zA-Z]:[\\/]/.test(d) || /^\\\\/.test(d) : (d) => path.posix.isAbsolute(d);
  const carpetas = lista.split(windows ? ';' : ':').map((d) => (windows ? d.trim().replace(/^"(.*)"$/, '$1') : d)).filter(absoluta);
  const noEsta = { motivo: `«${cmd}» no está en el PATH (un comando sin ruta no se busca en el repo)` };
  if (windows) {
    const pathext = variable(env, 'PATHEXT', true);
    // los alias de la Tienda (`WindowsApps\python.exe`) son puntos de reanálisis que `stat` a veces no abre: con `lstat` existen
    const exists = ctx.existe || ((p) => {
      try { return fs.statSync(p).isFile(); } catch (_) { try { return !fs.lstatSync(p).isDirectory(); } catch (__) { return false; } }
    });
    const buscar = (ext) => require('./portable-tools.js').windowsLookup(cmd, { env: { PATH: carpetas.join(';'), ...(ext ? { PATHEXT: ext } : {}) }, exists });
    const h = buscar(pathext);
    if (h.exe) return { programa: h.exe };
    // un `.bat` antes en el PATH no tapa al `.exe` de más atrás: Node, por su nombre, también lo saltea
    const soloExe = h.script ? buscar('.COM;.EXE') : h;
    if (soloExe.exe) return { programa: soloExe.exe };
    if (h.script) return { motivo: `«${cmd}» en el PATH es ${h.script}, que sin consola no se lanza: nombrá el programa que corre` };
    return noEsta;
  }
  const existe = ctx.existe || ((p) => { try { return fs.statSync(p).isFile() && (fs.accessSync(p, fs.constants.X_OK), true); } catch (_) { return false; } });
  const hallado = carpetas.map((d) => path.posix.join(d, cmd)).find(existe);
  return hallado ? { programa: hallado } : noEsta;
}

/** Corre una acción ya disponible. `{ resultado: 'ok'|'falla', motivo? }`. */
function correrUna({ accion, repo, out, logFile, contexto }) {
  fs.mkdirSync(out, { recursive: true });
  const ctxFile = path.join(out, 'context.json');
  fs.writeFileSync(ctxFile, `${JSON.stringify(contexto, null, 2)}\n`);
  const fuera = [out, logFile];
  const antes = estadoDelRepo(repo, fuera);
  if (antes === null) return { resultado: 'falla', motivo: 'no pude ver los archivos del repo (git status)' };
  const cabezaAntes = cabezaDe(repo);
  const reemplazar = (w) => w.replace(CARPETA_RE, (_m, k) => ({ HARNESS: RAIZ_DEL_ARNES, REPO: repo, PACK: accion.dir }[k]));
  const [cmd, ...args] = accion.argv.map(reemplazar);
  const { programa, motivo } = programaDe(cmd);
  if (!programa) {
    try { fs.writeFileSync(logFile, [`# ${accion.ref} — ${cuando(contexto.paso, contexto.momento)}`, `$ ${[cmd, ...args].join(' ')}`, `# no corrió: ${motivo}`].join('\n')); } catch (_) { /* el resultado igual queda */ }
    return { resultado: 'falla', motivo };
  }
  const r = spawnSync(programa, args, {
    cwd: repo, encoding: 'utf8', windowsHide: true, timeout: accion.topeS * 1000, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, TYCON_HARNESS_DIR: RAIZ_DEL_ARNES, TYCON_REPO_DIR: repo, TYCON_PACK_DIR: accion.dir, TYCON_ACTION_OUT: out, TYCON_ACTION_CONTEXT: ctxFile },
  });
  try {
    fs.writeFileSync(logFile, [`# ${accion.ref} — ${cuando(contexto.paso, contexto.momento)}`, `$ ${[cmd, ...args].join(' ')}`,
      String(r.stdout || ''), String(r.stderr || ''), `# salió ${r.status === null ? ([r.error && r.error.code, r.signal].filter(Boolean).join(' ') || 'sin código') : r.status}`].join('\n'));
  } catch (_) { /* sin la salida en disco, el resultado igual queda */ }
  const codigo = r.error && r.error.code;
  if (codigo === 'ETIMEDOUT') return { resultado: 'falla', motivo: `no terminó en ${accion.topeS} s` };
  if (codigo === 'ENOBUFS') return { resultado: 'falla', motivo: 'imprimió más de 16 MB: la salida se cortó' };
  if (r.status === null) {
    if (r.signal) return { resultado: 'falla', motivo: `la cortaron (${r.signal})` };
    return { resultado: 'falla', motivo: `no corrió (${codigo || primerRenglon(r.error)})` };
  }
  const despues = estadoDelRepo(repo, fuera);
  const cambiados = despues === null ? null : [
    ...despues.filter((l) => !antes.includes(l)), ...antes.filter((l) => !despues.includes(l)),
  ].map(rutaDe).filter((x, i, a) => a.indexOf(x) === i);
  if (r.status !== 0) return { resultado: 'falla', motivo: `salió ${r.status}` };
  if (cambiados === null) return { resultado: 'falla', motivo: 'no pude ver los archivos del repo después de correrla (git status)' };
  if (cambiados.length) return { resultado: 'falla', motivo: `cambió archivos del repo: ${cambiados.slice(0, 3).join(', ')}${cambiados.length > 3 ? ` y ${cambiados.length - 3} más` : ''}` };
  const cabezaDespues = cabezaDe(repo);
  if (cabezaDespues !== cabezaAntes) return { resultado: 'falla', motivo: `cambió archivos del repo: movió la rama (${String(cabezaAntes).slice(0, 7)} → ${String(cabezaDespues).slice(0, 7)})` };
  return { resultado: 'ok' };
}

/**
 * Corre las acciones `lista` de un paso y un momento, en su orden. Una «frena si falla» que falla corta las siguientes
 * («no corrió: frenó <nombre>», que cuenta como no corrida). `filtro`: 'todas' · 'no-ok' (las que no salieron bien) ·
 * 'pendientes' (las que no corrieron, o una «frena si falla» que no salió bien) · 'sin-correr' (las que nunca corrieron). Escribe `resultsFile`,
 * la salida de cada una en `dir` y su renglón en `log`. Devuelve `{ resultados, frenada }`: `frenada`, la primera «frena
 * si falla» que no salió bien en este momento (también una de antes que no se volvió a correr), o null. Con `sinPrevios`,
 * ningún resultado anterior cuenta.
 */
function runMoment({ repo, paso, momento, lista, dir, resultsFile, contexto = {}, log = RM.gatesLog, filtro = 'todas', soloPendientes = false, sinPrevios = false }) {
  const filas = Array.isArray(lista) ? lista : [];
  const clave = `${paso}.${momento}`;
  const base = { repo: repo ? real(repo) : null, rama: contexto.rama == null ? null : contexto.rama, tanda: contexto.tanda == null ? null : String(contexto.tanda), paso, momento };
  if (!filas.length) return { resultados: [], frenada: null };
  const efectivo = soloPendientes ? 'no-ok' : filtro;
  const todos = sinPrevios ? { version: VERSION, momentos: {} } : leerResultados(resultsFile);
  const previos = todos.momentos[clave] || {};
  const disp = available(repo);
  const porRef = new Map(disp.acciones.map((a) => [a.ref, a]));
  const carpeta = carpetaDePaquetes();
  const resultados = [];
  let frenada = null;
  for (const f of filas) {
    const stop = f.stop_on_fail === true;
    const previo = previos[f.action] || null;
    const accion = porRef.get(f.action) || null;
    const nombre = accion ? accion.nombre : (previo && previo.nombre) || f.action;
    // una que quedó cortada porque frenó otra no corrió: vuelve a tocarle
    const nuncaCorrio = !previo || previo.resultado === 'no-corrio';
    const bien = okVigente(previo, carpeta);
    const toca = efectivo === 'todas' ? true
      : efectivo === 'no-ok' ? !bien
        : efectivo === 'pendientes' ? nuncaCorrio || (stop && !bien)
          : nuncaCorrio;
    if (!toca) {
      if (stop && previo && !bien && !frenada) frenada = { ref: f.action, nombre, motivo: previo.motivo || 'no salió bien' };
      continue;
    }
    let res;
    const slug = `${paso}-${momento}-${f.action.replace('/', '.')}`;
    const out = path.join(dir, slug);
    const logFile = path.join(dir, `${slug}.log`);
    if (frenada) res = { resultado: 'no-corrio', motivo: `no corrió: frenó ${frenada.nombre}` };
    else if (disp.error) res = { resultado: 'falla', motivo: `no está disponible en este repo: ${disp.error}` };
    else if (!accion) res = { resultado: 'falla', motivo: `no está disponible en este repo: ${f.action} no está en los paquetes instalados` };
    else if (!accion.disponible) res = { resultado: 'falla', motivo: `no está disponible en este repo: ${accion.motivo}` };
    else {
      const ctx = { version: VERSION, paso, momento, modo: contexto.modo || null, repo: base.repo, rama: base.rama, tanda: base.tanda,
        historia: contexto.historia == null ? null : String(contexto.historia), sesion: contexto.sesion || null };
      try { res = correrUna({ accion, repo, out, logFile, contexto: ctx }); } catch (e) { res = { resultado: 'falla', motivo: `no corrió (${primerRenglon(e)})` }; }
    }
    // con la carpeta de paquetes con la que corrió: un «ok» vale sólo con esa misma carpeta (okVigente)
    const entrada = { resultado: res.resultado, nombre, stop_on_fail: stop, ...(res.motivo ? { motivo: res.motivo } : {}),
      ...(res.resultado !== 'no-corrio' && accion && accion.disponible && !disp.error ? { log: logFile } : {}), carpeta, en: new Date().toISOString() };
    previos[f.action] = entrada;
    resultados.push({ ref: f.action, ...entrada });
    if (res.resultado === 'ok') log({ name: 'extra-action-ok', status: 'ok', ...base, accion: f.action, nombre, carpeta });
    else if (res.resultado === 'falla') log({ name: 'extra-action-failed', status: stop ? 'blocked' : 'warning', ...base, accion: f.action, nombre, motivo: res.motivo, stop_on_fail: stop, carpeta });
    else log({ name: 'extra-action-not-run', status: 'warning', ...base, accion: f.action, nombre, motivo: res.motivo, stop_on_fail: stop, carpeta });
    if (stop && res.resultado === 'falla' && !frenada) frenada = { ref: f.action, nombre, motivo: res.motivo };
  }
  todos.momentos[clave] = previos;
  if (todos.ilegible) {
    // lo que no se pudo leer no se pisa sin dejar una copia
    log({ name: 'extra-action-results-unreadable', status: 'warning', ...base, copia: guardarIlegible(resultsFile) });
    delete todos.ilegible;
  }
  try { escribirResultados(resultsFile, todos); } catch (e) {
    log({ name: 'extra-action-results-not-written', status: 'warning', ...base, error: primerRenglon(e) });
  }
  return { resultados, frenada };
}

// --- en la corrida -----------------------------------------------------------------------------------------------------

/** La carpeta de las acciones y el archivo de resultados de una corrida. Sin carpeta de la ejecución, `sinPrevios`: es de todas las de la historia. */
function lugarDe(marker) {
  const runDir = marker && marker.runDir ? marker.runDir
    : path.join(require('./state-dir.js').stateDir(), 'extra-actions', 'sin-carpeta', String((marker && marker.storyId) || 'sin-historia'));
  return { dir: path.join(runDir, 'extra-actions'), resultsFile: path.join(runDir, RESULTS), sinPrevios: !(marker && marker.runDir) };
}

function ramaDe(repo) {
  if (!repo) return null;
  return gitOut(String(repo), ['rev-parse', '--abbrev-ref', 'HEAD'], { env: sinGit(), timeout: 'none' });
}

/** La sesión de la corrida, como la resuelve el pipeline (Claude Code o Codex); la del marcador, si no se sabe. */
function sesionDe(marker) {
  try {
    const s = require('./session-id.js').resolveSessionId();
    if (s && s !== '_nosession') return s;
  } catch (_) { /* sin la sesión del proceso, la del marcador */ }
  return marker.sessionId || null;
}

function contextoDe(marker) {
  const wm = marker.workMode || {};
  return { modo: { id: wm.id || null, nombre: wm.nombre || null }, rama: ramaDe(marker.repoPath), tanda: marker.batch == null ? null : String(marker.batch),
    historia: marker.storyId == null ? null : String(marker.storyId), sesion: sesionDe(marker) };
}

/** Las acciones de un paso y un momento de la corrida. Sin `workMode` (o sin acciones), nada: como hoy. */
function forMarker({ marker, paso, momento, filtro = 'todas', log = RM.gatesLog }) {
  if (!marker || !marker.workMode || !marker.repoPath) return { resultados: [], frenada: null };
  const lista = listaDe(marker, paso, momento);
  if (!lista.length) return { resultados: [], frenada: null };
  return runMoment({ repo: marker.repoPath, paso, momento, lista, ...lugarDe(marker), contexto: contextoDe(marker), log, filtro });
}

/**
 * La «frena si falla» de un paso y un momento que todavía no salió bien, o null: `{ ref, nombre, motivo }`. Lee el
 * resumen del marcador y `extra-actions.json` de la carpeta de la ejecución; no corre nada ni lee git (la usa el freno
 * de edición).
 */
function pendingStop({ marker, paso, momento }) {
  if (!marker || !marker.workMode) return null;
  const lista = listaDe(marker, paso, momento).filter((f) => f.stop_on_fail === true);
  if (!lista.length) return null;
  const lugar = lugarDe(marker);
  if (lugar.sinPrevios) return { ref: lista[0].action, nombre: lista[0].action, motivo: SIN_CARPETA };
  const previos = leerResultados(lugar.resultsFile).momentos[`${paso}.${momento}`] || {};
  const carpeta = carpetaDePaquetes();
  for (const f of lista) {
    const p = previos[f.action];
    if (okVigente(p, carpeta)) continue;
    const motivo = !p ? 'no corrió todavía'
      : p.resultado === 'ok' ? `salió bien con otra carpeta de paquetes (${p.carpeta || 'sin anotar'}); con la de ahora (${carpeta || 'no se sabe'}) no corrió`
        : (p.motivo || 'no salió bien');
    return { ref: f.action, nombre: (p && p.nombre) || f.action, motivo };
  }
  return null;
}

/** Las acciones de un paso y un momento de la corrida que todavía no salieron bien (sus renglones del modo). */
function notOk({ marker, paso, momento }) {
  const lugar = lugarDe(marker);
  const previos = (!lugar.sinPrevios && leerResultados(lugar.resultsFile).momentos[`${paso}.${momento}`]) || {};
  const carpeta = carpetaDePaquetes();
  return listaDe(marker, paso, momento).filter((f) => !okVigente(previos[f.action], carpeta));
}

/** El texto de una «frena si falla» que no salió bien al cerrar un paso. */
const textoDelFreno = (fr, paso, momento) => `la acción extra ${fr.nombre} (${cuando(paso, momento)}) falló: ${fr.motivo}; el paso sigue abierto`;

/** Las fallas de un momento en un renglón cada una, para avisar sin frenar. */
const avisos = (r, paso, momento) => r.resultados.filter((x) => x.resultado !== 'ok')
  .map((x) => `⚠️  acción extra ${x.nombre} (${cuando(paso, momento)}): ${x.motivo}`);

/**
 * `marker.js extra-actions retry`: vuelve a correr las acciones que no salieron bien, o que nunca corrieron, de los
 * momentos que ya pasaron: los que tienen resultados, los de un paso cerrado y los de antes del primer paso pendiente
 * (el que el freno de edición espera). No cierra ni abre pasos: con el Arranque abierto y sus acciones bien, dice cómo
 * cerrarlo. `{ lineas, frenadas }`.
 */
function retry({ marker, log = RM.gatesLog }) {
  const lineas = [];
  if (!marker || !marker.workMode) return { lineas: ['sin modo de trabajo en esta corrida: no hay acciones extra'], frenadas: 0 };
  const ac = marker.workMode.acciones || {};
  const lugar = lugarDe(marker);
  if (lugar.sinPrevios && Object.keys(ac).length) return { lineas: [SIN_CARPETA], frenadas: 1 };
  const todos = leerResultados(lugar.resultsFile).momentos;
  const cerrados = new Set(marker.stepsCompleted || []);
  const actual = nextStep(marker);
  const yaPaso = (paso, momento) => cerrados.has(paso) || (momento === 'before' && paso === actual);
  let frenadas = 0;
  let corridas = 0;
  for (const clave of Object.keys(ac)) {
    const [paso, momento] = clave.split('.');
    if (!todos[clave] && !yaPaso(paso, momento)) continue;
    const r = forMarker({ marker, paso, momento, filtro: 'no-ok', log });
    for (const x of r.resultados) {
      corridas += 1;
      lineas.push(renglonDe(x, paso, momento));
    }
    if (r.frenada) frenadas += 1;
  }
  if (!corridas) lineas.push('no hay acciones extra para volver a correr: las de los momentos que ya pasaron salieron bien');
  if (Object.keys(ac).length && (marker.stepsPending || []).map(String).includes('start') && !pendingStop({ marker, paso: 'start', momento: 'after' })) lineas.push('falta cerrar el Arranque: corré `pipeline.js start`');
  return { lineas, frenadas };
}

// --- en un arreglo sin historia ----------------------------------------------------------------------------------------

// dónde anota el arreglo (el carril de `marker.js adhoc`) que cada control quedó hecho: lo de después de él espera a eso
const LANE_DONE = {
  'run-tests': (c) => c.pruebas || c.pruebasPorRepo, reviewers: (c) => c.revisores,
  'adversarial-pass': (c) => c.pase && !c.pase.salteado, 'live-check': (c) => c.enVivo && c.enVivo.paso === true,
};

/**
 * Los momentos que le tocan ahora a un arreglo sin historia, en el orden de los pasos: `[[paso, momento]]`. Hasta antes de
 * «Implementar», siempre; los que siguen, con algo cambiado; los de después de un control, con ese control hecho (de una
 * revisión a fondo salteada, ninguno); el de después de «Preparar el pull request», sólo al `cerrar`. Con un modo que pide
 * plan, los de después de armarlo y el de antes de «Implementar» esperan a que una persona lo apruebe (`numero`, el del
 * carril, dice cuál es). Sin modo, sin acciones o en el arreglo de un rojo de la CI, ninguno, y no mide nada.
 */
function laneMoments(carril, { cerrar = false, medida = null, numero = null } = {}) {
  const claves = Object.keys((carril && !carril.ciRojo && carril.workMode && carril.workMode.acciones) || {}).map((k) => k.split('.'));
  if (!claves.length) return [];
  const { STEPS } = require('./steps.js');
  // «Revisar el plan» va adentro de «Aprobar el plan»: en su lugar, y antes que él
  const lugar = (paso) => { const i = STEPS.findIndex((s) => s.id === paso || (s.modePart && s.modePart.id === paso)); return i >= 0 && STEPS[i].id === paso ? i + 0.5 : i; };
  claves.sort((a, b) => lugar(a[0]) - lugar(b[0]) || MOMENTS.indexOf(a[1]) - MOMENTS.indexOf(b[1]));
  const base = require('./adhoc-base.js');
  const m = medida || base.medirLoPropio(carril);
  const rutas = Object.values(base.rutasDe(m, carril, { como: 'todo' })).flat();
  const cambio = m.fallas.length > 0 || rutas.length > 0;
  // con código cambiado el plan ya se aprobó: el freno de edición no deja tocarlo antes
  const SP = require('./storyless-plan.js');
  const conPlan = !SP.pidePlan(carril.workMode) || rutas.some((f) => require('./story-checks.js').isCodeFile(f))
    || Boolean(numero && SP.estadoDelPlan({ stateDir: require('./state-dir.js').stateDir(), numero, adhoc: carril }).vale);
  return claves.filter(([paso, momento]) => {
    if (cerrar || (paso === 'prepare-commit' && momento === 'after')) return cerrar && paso === 'prepare-commit' && momento === 'after';
    if (lugar(paso) < lugar('plan') || (lugar(paso) < lugar('implement') && momento === 'before')) return true;
    if (lugar(paso) < lugar('implement') || (paso === 'implement' && momento === 'before')) return conPlan;
    if (paso === 'adversarial-pass' && carril.pase && carril.pase.salteado) return false;
    return cambio && (momento === 'before' || !LANE_DONE[paso] || Boolean(LANE_DONE[paso](carril)));
  });
}

/** El arreglo con la forma de una corrida: sus acciones corren y se miran con las mismas funciones, una vez por arreglo. */
function laneMarker(carril) {
  const base = require('./adhoc-base.js');
  return { workMode: carril.workMode, repoPath: base.raizDe(carril.cwd) || carril.cwd,
    runDir: path.join(require('./state-dir.js').stateDir(), 'extra-actions', 'lane', String(base.idDelCarril(carril))) };
}

/** Corre las que le tocan ahora y no salieron bien; una «frena si falla» que falla corta. `{ lineas, frenada }`. */
function laneRun(carril, { cerrar = false, numero = null, log = RM.gatesLog } = {}) {
  const lineas = [];
  for (const [paso, momento] of laneMoments(carril, { cerrar, numero })) {
    const { resultados, frenada } = forMarker({ marker: laneMarker(carril), paso, momento, filtro: 'no-ok', log });
    lineas.push(...resultados.map((x) => renglonDe(x, paso, momento)));
    if (frenada) return { lineas, frenada };
  }
  return { lineas, frenada: null };
}

/** Las «frena si falla» que le faltan a un arreglo para guardar: `[{ nombre, motivo }]`. Sólo lee. */
function laneOwed(carril, medida) {
  return laneMoments(carril, { medida }).map(([paso, momento]) => {
    const p = pendingStop({ marker: laneMarker(carril), paso, momento });
    return p && { nombre: `${p.nombre} (${cuando(paso, momento)})`, motivo: p.motivo };
  }).filter(Boolean);
}

/**
 * Anota en `gates.log` cómo quedó algo que el modo pide en un arreglo: el pedido dice lo que faltó correr
 * (work-mode-choice.js `lineasDeAcciones`). Las horas van por acá: `laneHours(carril, null)` es que se abrieron.
 */
function laneNote(carril, { motivo, ...campos }) {
  const { repoPath } = laneMarker(carril);
  RM.gatesLog({ name: motivo ? 'extra-action-not-run' : 'extra-action-ok', status: motivo ? 'warning' : 'ok', repo: repoPath, rama: ramaDe(repoPath), tanda: null,
    stop_on_fail: false, ...campos, ...(motivo ? { motivo } : {}) });
}
const laneHours = (carril, motivo) => laneNote(carril, { paso: 'start', momento: 'after', accion: 'time_tracking', nombre: 'Abrir el registro de horas', motivo });

/**
 * Al abrir un arreglo: el pedido nombra lo que nadie corrió, hasta que corra. Las acciones del modo, menos las que quizá no
 * le toquen (la revisión a fondo y el cierre), y las horas, si el modo las prende y la organización eligió con qué (`tool`).
 */
function laneOpened(carril, { tool = false } = {}) {
  const wm = !carril.ciRojo && carril.workMode;
  if (!wm) return;
  for (const [clave, filas] of Object.entries(wm.acciones || {})) {
    const [paso, momento] = clave.split('.');
    if (paso === 'adversarial-pass' || clave === 'prepare-commit.after') continue;
    for (const f of filas) laneNote(carril, { paso, momento, accion: f.action, nombre: f.action, motivo: 'falta correr marker.js adhoc actions', stop_on_fail: f.stop_on_fail === true });
  }
  if (tool && RM.checkOn(carril, 'time_tracking')) laneHours(carril, 'no se abrió el registro de horas');
}

/**
 * ¿Se guardó algo en el arreglo? Un commit propio en la rama de alguno de sus repos desde que se abrió. `null` si git no
 * contestó en alguno y en los demás no hay nada: no se sabe. Un repo cuya carpeta ya no está no cuenta. Traer main no es
 * guardar: nadie guardó desde esta copia, y cada paso de la rama es un commit de la línea de main o una mezcla con uno.
 */
function laneSaved(carril) {
  const guardado = Object.entries(carril.bases || {}).filter(([repo]) => fs.existsSync(repo)).map(([repo, b]) => {
    const log = (...args) => gitOut(repo, ['log', '--format=%H', `--since=${carril.llevaDesde || carril.declaredAt}`, ...args], { env: sinGit(), timeout: 'none' });
    const apertura = b && /^[0-9a-f]{7,64}$/.test(b.sha) ? b.sha : null; // sólo un commit: otra cosa git la tomaría por una opción
    const fuera = apertura ? ['--not', apertura] : [];
    const ultimo = log('-1', '--no-merges', 'HEAD', ...fuera);
    const deAca = log('--walk-reflogs', '--grep-reflog=^commit', 'HEAD');
    if (!ultimo || deAca === null || deAca.split('\n').some((c) => c && c !== apertura)) return ultimo;
    const deMain = (log('--first-parent', `origin/${(b && b.rama) || 'main'}`, ...fuera) || '').split('\n').filter(Boolean);
    return (log('--first-parent', '--format=%H %P', 'HEAD', ...fuera) || '').split('\n').map((l) => l.split(' ')).every(([c, , trajo, otro]) => deMain.includes(c) || (!otro && deMain.includes(trajo))) ? '' : ultimo;
  });
  return guardado.some(Boolean) || (guardado.includes(null) ? null : false);
}

// --- antes del Arranque ------------------------------------------------------------------------------------------------

/** Dónde quedan las acciones de antes del Arranque, que corren sin marcador: `<estado>/extra-actions/start/<clave>/`. */
function carpetaDelArranque(clave) {
  return path.join(require('./state-dir.js').stateDir(), 'extra-actions', 'start', String(clave).replace(/[^\w.-]/g, '-'));
}

/** Las acciones de antes del Arranque (todas, cada vez). `{ resultados, frenada, carpeta }`. */
function beforeStart({ copia, repo, clave, contexto, log = RM.gatesLog }) {
  const lista = momentsOf(copia)['start.before'] || [];
  const carpeta = carpetaDelArranque(clave);
  if (!lista.length) return { resultados: [], frenada: null, carpeta: null };
  const r = runMoment({ repo, paso: 'start', momento: 'before', lista, dir: path.join(carpeta, 'extra-actions'), resultsFile: path.join(carpeta, RESULTS), contexto, log });
  return { ...r, carpeta };
}

/**
 * Lo que `pipeline.js start` hace con las acciones de antes del Arranque, con el modo vigente (`modeOf` de run-mode.js)
 * y antes de escribir el marcador. `{ carpeta, avisos, freno }`: `freno` es la pausa si una «frena si falla» falló
 * (`abierta`: la sesión ya tiene abierta la corrida de esta historia). Sin modo o sin acciones, `{ carpeta: null, avisos: [],
 * freno: null }`. Las acciones de un paso apagado de la copia no corren: se avisa, y queda un renglón de cada una.
 */
function startBefore({ vigente, repo, clave, rama, tanda, historia, sesion, abierta = false, log = RM.gatesLog }) {
  if (!vigente || !vigente.copia) return { carpeta: null, avisos: [], freno: null };
  const puestas = [];
  for (const [enUno, filas] of Object.entries(momentsOf(vigente.copia, { apagados: true }))) {
    const [paso, momento] = enUno.split('.');
    for (const f of filas) {
      log({ name: 'extra-action-ignored', status: 'warning', repo: repo ? real(repo) : null, rama: rama || null, tanda: tanda || null, paso, momento,
        accion: f.action, motivo: APAGADO });
      puestas.push(`ℹ️  acción extra ${f.action} (${cuando(paso, momento)}): ${APAGADO}`);
    }
  }
  const antes = beforeStart({ copia: vigente.copia, repo, clave,
    contexto: { modo: { id: vigente.modo || null, nombre: vigente.nombre || null }, rama: rama || null, tanda: tanda || null, historia, sesion } });
  return { carpeta: antes.carpeta, avisos: [...puestas, ...avisos(antes, 'start', 'before')], freno: startStopPause(antes, abierta) };
}

/** La pausa de `pipeline.js start` cuando una «frena si falla» de antes del Arranque falló; null si no frenó. */
function startStopPause(antes, abierta = false) {
  if (!antes || !antes.frenada) return null;
  const fr = antes.frenada;
  const como = abierta ? 'la corrida sigue abierta; el Arranque no se volvió a hacer' : 'la corrida no arrancó y no hay marcador';
  return { id: 'accion-extra-freno',
    detail: `la acción extra ${fr.nombre} (antes del Arranque) falló: ${fr.motivo}; ${como}. Su salida está en ${antes.carpeta}. Arreglá la acción y volvé a correr pipeline.js start, o pedí a quien mantiene los modos que la saque.` };
}

/**
 * La pausa de `pipeline.js start` cuando el cierre del Arranque falló: `accion-extra-freno-arranque` si salió con 5 por
 * una «frena si falla» de después del Arranque (la línea `accion-extra-freno:` de `complete-step`), y si no
 * `marker-set-failed` con el error.
 */
function closeStartPause(err) {
  const linea = String((err && err.stderr) || '').split('\n').find((l) => l.startsWith('accion-extra-freno: '));
  if (!err || err.status !== 5 || !linea) return { id: 'marker-set-failed', detail: String((err && err.message) || err) };
  return { id: 'accion-extra-freno-arranque',
    detail: `${linea.slice('accion-extra-freno: '.length)}. El marcador y la apertura quedaron puestos; arreglá la acción y volvé a correr pipeline.js start, o pedí a quien mantiene los modos que la saque.` };
}

/**
 * Cierra el Arranque (`marker.js complete-step <arranque>`). Si no cerró: `{ error }`, con `status`, `stderr` y
 * `message` como el error de execFileSync, para `closeStartPause`. Si cerró: `{ avisos }`, los renglones de las acciones
 * extra de después del Arranque que fallaron sin frenar, para que se vean al arrancar y no sólo en el registro.
 */
function closeStart(markerJs, paso) {
  const r = spawnSync(process.execPath, [markerJs, 'complete-step', paso], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error || r.status !== 0) {
    const e = new Error(r.error ? r.error.message : `marker.js complete-step ${paso} salió ${r.status}: ${String(r.stderr || '').trim().split('\n')[0]}`);
    return { error: Object.assign(e, { status: r.status, stderr: String(r.stderr || '') }) };
  }
  return { avisos: String(r.stderr || '').split('\n').filter((l) => /^⚠️\s+acción extra /.test(l)) };
}

/**
 * Con el marcador escrito, lo de antes del Arranque pasa a la carpeta de la ejecución. Nunca tira. Un archivo de resultados
 * ilegible ahí se copia y se anota; si no se puede copiar, no se pisa.
 */
function moveStart(carpeta, runDir, { log = RM.gatesLog } = {}) {
  if (!carpeta || !runDir || !fs.existsSync(carpeta)) return;
  try {
    const desde = leerResultados(path.join(carpeta, RESULTS));
    const destino = path.join(runDir, RESULTS);
    const hacia = leerResultados(destino);
    if (hacia.ilegible) {
      const copia = guardarIlegible(destino);
      log({ name: 'extra-action-results-unreadable', status: 'warning', paso: 'start', momento: 'before', copia });
      if (!copia) return;
      delete hacia.ilegible;
    }
    hacia.momentos = { ...hacia.momentos, ...desde.momentos };
    const dirDesde = path.join(carpeta, 'extra-actions');
    const dirHacia = path.join(runDir, 'extra-actions');
    if (fs.existsSync(dirDesde)) {
      fs.mkdirSync(dirHacia, { recursive: true });
      for (const n of fs.readdirSync(dirDesde)) {
        const a = path.join(dirDesde, n);
        const b = path.join(dirHacia, n);
        fs.rmSync(b, { recursive: true, force: true });
        try { fs.renameSync(a, b); } catch (_) { fs.cpSync(a, b, { recursive: true }); }
      }
    }
    for (const m of Object.values(hacia.momentos)) {
      for (const e of Object.values(m)) if (e && typeof e.log === 'string' && e.log.startsWith(dirDesde)) e.log = path.join(dirHacia, path.relative(dirDesde, e.log));
    }
    escribirResultados(destino, hacia);
    fs.rmSync(carpeta, { recursive: true, force: true });
  } catch (_) { /* lo de antes del Arranque queda en la carpeta del estado */ }
}

// --- la línea de comandos ----------------------------------------------------------------------------------------------

function opcion(argv, nombre) { const i = argv.indexOf(nombre); return i >= 0 ? argv[i + 1] : null; }

function cmdList(argv) {
  const repo = path.resolve(opcion(argv, '--repo') || process.cwd());
  const r = available(repo);
  if (r.error) { process.stderr.write(`extra-actions list: ${r.error}\n`); return 2; }
  const disponibles = r.acciones.filter((a) => a.disponible).map((a) => ({ paquete: a.paquete, id: a.id, nombre: a.nombre, topeS: a.topeS }));
  const noDisponibles = r.acciones.filter((a) => !a.disponible).map((a) => ({ paquete: a.paquete, id: a.id, motivo: a.motivo }));
  if (argv.includes('--json')) { process.stdout.write(`${JSON.stringify({ disponibles, noDisponibles }, null, 2)}\n`); return 0; }
  const l = [`Acciones extra para ${repo}:`];
  if (!disponibles.length) l.push('  (ninguna disponible)');
  for (const a of disponibles) l.push(`  ${a.paquete}/${a.id} — ${a.nombre} (tope ${a.topeS} s)`);
  if (noDisponibles.length) {
    l.push('No disponibles:');
    for (const a of noDisponibles) l.push(`  ${a.paquete}/${a.id}: ${a.motivo}`);
  }
  process.stdout.write(`${l.join('\n')}\n`);
  return 0;
}

function cmdTry(argv) {
  const packDir = opcion(argv, '--pack-dir');
  const id = opcion(argv, '--action');
  const paso = opcion(argv, '--step');
  const momento = opcion(argv, '--moment');
  const repo = path.resolve(opcion(argv, '--repo') || process.cwd());
  if (!packDir || !id || !paso || !MOMENTS.includes(momento)) {
    process.stderr.write('uso: extra-actions.js try --pack-dir <carpeta> --action <id> --step <paso> --moment before|after --repo <repo>\n');
    return 2;
  }
  let json;
  try { json = JSON.parse(fs.readFileSync(path.join(packDir, 'pack.json'), 'utf8')); } catch (e) {
    process.stderr.write(`extra-actions try: no pude leer ${path.join(packDir, 'pack.json')} (${primerRenglon(e)})\n`);
    return 2;
  }
  const conId = (Array.isArray(json.extraActions) ? json.extraActions : []).filter((a) => a && a.id === id);
  const crudo = conId[0];
  if (!crudo) { process.stderr.write(`extra-actions try: el paquete no tiene la acción ${id}\n`); return 2; }
  const nombreDelPaquete = String(json.name || path.basename(packDir));
  const accion = describir(nombreDelPaquete, path.resolve(packDir), crudo,
    conId.length > 1 ? `el id «${id}» está repetido en el paquete ${nombreDelPaquete}` : null);
  if (!accion.disponible) { process.stdout.write(`resultado: falla\nmotivo: ${accion.motivo}\n`); return 1; }
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-extra-action-try-'));
  const slug = `${paso}-${momento}-${accion.paquete}.${accion.id}`;
  const out = path.join(carpeta, slug);
  const logFile = path.join(carpeta, `${slug}.log`);
  const ctx = { version: VERSION, paso, momento, modo: { id: 'prueba', nombre: 'Prueba' }, repo, rama: ramaDe(repo), tanda: null, historia: null, sesion: null };
  const r = correrUna({ accion, repo, out, logFile, contexto: ctx });
  process.stdout.write([`resultado: ${r.resultado}`, ...(r.motivo ? [`motivo: ${r.motivo}`] : []), `salida: ${out}`, `registro: ${logFile}`].join('\n') + '\n');
  return r.resultado === 'ok' ? 0 : 1;
}

function main(argv) {
  const [cmd, ...resto] = argv;
  if (cmd === 'list') return cmdList(resto);
  if (cmd === 'try') return cmdTry(resto);
  process.stderr.write('uso: extra-actions.js list --repo <repo> [--json] | try --pack-dir <carpeta> --action <id> --step <paso> --moment before|after --repo <repo>\n');
  return 2;
}

module.exports = {
  VERSION, TOPE_S, MOMENTS, RESULTS, actionProblem, available, momentsOf, runMoment, forMarker, pendingStop, notOk, nextStep, withPart, startingSteps, retry,
  beforeStart, startBefore, moveStart, startStopPause, closeStart, closeStartPause, carpetaDelArranque, textoDelFreno, avisos, stepName, cuando, lugarDe,
  ramaDe, programaDe, laneMoments, laneRun, laneOwed, laneOpened, laneHours, laneSaved,
};

if (require.main === module) process.exitCode = main(process.argv.slice(2));
