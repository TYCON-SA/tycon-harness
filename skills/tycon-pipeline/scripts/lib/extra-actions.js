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
 *     con el paso cerrado, las de antes del paso que sigue, una sola vez por corrida;
 *   · `marker.js extra-actions retry`: las de momentos ya pasados que no salieron bien, sin cerrar ni abrir pasos.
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

const RM = require('./run-mode.js');
const S = () => require('./steps.js');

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

// Lo que no se pudo leer, en dos partes: un texto fijo, que va al registro y al pedido, y el detalle (con sus rutas),
// que va sólo a la salida de error de esta máquina.
function errorDeLectura(fijo, detalle) {
  const e = new Error(`${fijo} (${detalle})`);
  e.motivoFijo = fijo;
  return e;
}
function motivoSinRutas(e, porDefecto) {
  process.stderr.write(`[acciones extra] ${porDefecto}: ${primerRenglon(e)}\n`);
  return (e && e.motivoFijo) || porDefecto;
}
/** La carpeta de los paquetes de este proceso (`TYCON_PACKS_DIR` o la del arnés), o null si no se sabe. */
function carpetaDePaquetes() { try { return real(require('./packs.js').dirPaquetes()); } catch (_) { return null; } }
/** ¿Salió bien con la carpeta de paquetes de ahora? Un «ok» con otra carpeta (otra variable) no cuenta. */
const okVigente = (p, carpeta) => !!p && p.resultado === 'ok' && !!carpeta && p.carpeta === carpeta;

/** El nombre de un paso para la persona («Programar», «Armar el plan»). */
function stepName(paso) { return RM.stepName(paso); }
/** «antes de Programar», «después de Armar el plan». */
const cuando = (paso, momento) => `${MOMENTO_TEXTO[momento] || momento} ${stepName(paso)}`;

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

// --- las acciones del arnés --------------------------------------------------------------------------------------------

/**
 * Las acciones extra del arnés: las integraciones de hoy, nombradas `harness/<id>` en un modo. No lanzan un programa:
 * deciden si la parte de hoy corre, y la parte corre donde corre hoy. work-modes.js las define con su único momento (las
 * da run-mode.js); acá suman la parte que gobiernan y cuándo están disponibles.
 */
const PARTE = Object.freeze({ 'time-tracking-start': 'time-tracking', 'work-item-activate': 'ado', 'notify-run-closed': 'notify' });
const CONDICION = Object.freeze({
  'time-tracking-start': 'la organización eligió herramienta de horas (integrations.timeTracking)',
  'work-item-activate': 'hay plataforma elegida para las tarjetas (integrations.platform)',
  'notify-run-closed': 'la organización no apagó los canales de aviso (integrations.notify.channels no vacío, o sin lista)',
});
const HARNESS = RM.harnessActions().pack;
const HARNESS_ACTIONS = Object.freeze(RM.harnessActions().acciones.map((a) => Object.freeze({
  id: a.id, ref: `${HARNESS}/${a.id}`, name: a.name, moment: a.moment, part: PARTE[a.id], condicion: CONDICION[a.id],
})));
const delArnes = (ref) => String(ref || '').startsWith(`${HARNESS}/`);
const accionDelArnes = (id) => HARNESS_ACTIONS.find((a) => a.id === id) || null;
const PARTE_A_ACCION = Object.freeze({ 'time-tracking': 'time-tracking-start', ado: 'work-item-activate', notify: 'notify-run-closed' });
const TC = () => require(path.join(RAIZ_DEL_ARNES, 'scripts', 'lib', 'tycon-config.js'));
// las variables de la máquina que eligen o apagan la herramienta de horas: las nombra tycon-config.js
const variablesDeHoras = () => TC().VARIABLES_DE_HORAS;
const casaDe = (env, home) => home || (env && env.HOME) || os.homedir();
const sinVariablesDeHoras = (env) => { const e = { ...env }; for (const k of variablesDeHoras()) delete e[k]; return e; };
const textoDe = (v) => (v === undefined || v === null ? '' : String(v).trim());

/**
 * Lo que eligió la organización, sin lo que apaga la máquina: `{ horas, plataforma, canales }` (`horas` en minúsculas o
 * 'none'; `canales` null si no trae lista). Sale del perfil del equipo; sin la clave en el perfil, del archivo de la
 * máquina sin sus variables (una máquina sin perfil es su propia organización).
 */
function eleccionDeLaOrganizacion({ env = process.env, home } = {}) {
  const T = TC();
  const casa = casaDe(env, home);
  const p = T.sinAnotar(() => T.leerPerfil({ env, home: casa }));
  if (p.estado === 'roto') throw errorDeLectura('el perfil del equipo no se puede leer', p.errores.map((e) => e.motivo).join('; '));
  const de = (ruta) => { const e = (p.entradas || []).find((x) => x.ruta === ruta); return e ? e : null; };
  let maquina;
  // un archivo de la máquina que no se lee no es «la organización no eligió»: se dice por qué
  const deLaMaquina = () => {
    if (maquina === undefined) {
      const c = T.sinAnotar(() => T.cargar({ env: sinVariablesDeHoras(env), home: casa }));
      if (c.errores && c.errores.length) {
        throw errorDeLectura('la configuración de esta máquina no se puede leer', c.errores.map((e) => e.motivo || e).join('; '));
      }
      maquina = c;
    }
    return maquina;
  };
  let horas = T.timeTrackingOfProfile(p.entradas);
  if (horas === null) { const c = deLaMaquina(); horas = c ? T.sinAnotar(() => T.timeTracking(c)).value : 'none'; }
  const pl = de('integraciones.platform');
  const plataforma = pl ? (pl.valor || null) : ((deLaMaquina() && deLaMaquina().valores.integraciones.platform) || null);
  const nt = de('integraciones.notify');
  const notify = nt ? nt.valor : (deLaMaquina() && deLaMaquina().valores.integraciones.notify);
  const canales = notify && Array.isArray(notify.channels) ? notify.channels : null;
  return { horas, plataforma, canales };
}

/** Cuáles de las acciones del arnés están disponibles: `{ <id>: { disponible, motivo } }`. Nunca tira. */
function harnessAvailability({ env = process.env, home } = {}) {
  let o;
  try { o = eleccionDeLaOrganizacion({ env, home }); } catch (e) {
    const motivo = `no pude leer lo que eligió la organización: ${motivoSinRutas(e, 'no se pudo leer la configuración')}`;
    return Object.fromEntries(HARNESS_ACTIONS.map((a) => [a.id, { disponible: false, motivo }]));
  }
  const si = { disponible: true, motivo: null };
  const no = (motivo) => ({ disponible: false, motivo });
  return {
    'time-tracking-start': o.horas && o.horas !== 'none' ? si : no('la organización no eligió herramienta de horas (integrations.timeTracking)'),
    'work-item-activate': o.plataforma ? si : no('no hay plataforma elegida para las tarjetas (integrations.platform)'),
    'notify-run-closed': Array.isArray(o.canales) && !o.canales.length ? no('la organización apagó los canales de aviso (integrations.notify.channels vacío)') : si,
  };
}

/** Las acciones del arnés como las lista `available`, con su disponibilidad. */
function delArnesDisponibles({ env, home } = {}) {
  const d = harnessAvailability({ env, home });
  return HARNESS_ACTIONS.map((a) => ({
    paquete: HARNESS, id: a.id, ref: a.ref, dir: null, nombre: a.name, topeS: null, argv: null, origen: 'arnes', momento: a.moment,
    disponible: d[a.id].disponible, motivo: d[a.id].motivo, crudo: null,
  }));
}

/**
 * Las acciones de los paquetes instalados y las del arnés, cada una con si está disponible en `repo`. Una de un paquete
 * lo está si su paquete es de los activos del repo (`packs.default` y la lista `packs:` commiteada de
 * `.tycon/advisors.yaml`, como los revisores) y está bien escrita; un paquete que se llama `harness` no tapa las del
 * arnés. `{ acciones }`, o `{ acciones, error }` si no se pueden leer los paquetes (las del arnés van igual).
 */
function available(repo, { env = process.env, home } = {}) {
  const arnes = delArnesDisponibles({ env, home });
  const r = availableDePaquetes(repo);
  return { ...r, acciones: [...arnes, ...r.acciones] };
}

function availableDePaquetes(repo) {
  try {
    const packs = require('./packs.js');
    const instalados = packs.cargarPaquetes({ banderas: packs.BANDERAS });
    const conAcciones = instalados.filter((p) => Array.isArray(p.acciones) && p.acciones.length);
    if (!conAcciones.length) return { acciones: [] };
    const org = packs.activosDeLaOrganizacion({ instalados, dir: packs.dirPaquetes() }).map((p) => p.nombre);
    // la lista `packs:` del repo, de lo commiteado: un archivo sin commitear no cambia qué acciones corren
    const txt = repo ? require('./config-source.js').textoParaFreno(repo) : null;
    const declarados = txt ? packs.paquetesDeclarados(txt) : null;
    const activos = declarados === null ? org : org.filter((n) => declarados.map((d) => packs.nombreActual(d)).includes(n));
    const acciones = [];
    for (const p of conAcciones) {
      const fuera = p.nombre === HARNESS ? `el nombre ${HARNESS} es del arnés: las acciones de un paquete con ese nombre no corren`
        : activos.includes(p.nombre) ? null : `el paquete ${p.nombre} no está activo en este repo`;
      // un id repetido en el paquete: ninguna de las dos corre (cuál es cuál no se decide en silencio)
      const ids = p.acciones.map((a) => (a && typeof a.id === 'string' ? a.id : null));
      for (const [i, a] of p.acciones.entries()) {
        const repetido = ids[i] !== null && ids.indexOf(ids[i]) !== ids.lastIndexOf(ids[i]) ? `el id «${ids[i]}» está repetido en el paquete ${p.nombre}` : null;
        acciones.push({ ...describir(p.nombre, p.dir, a, fuera || repetido), origen: 'paquete' });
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
 * los momentos con alguna. Una copia sin `actions` en un paso (escrita antes de las acciones) vale como listas vacías.
 */
function momentsOf(copia) {
  const out = {};
  const pasos = copia && copia.steps && typeof copia.steps === 'object' ? copia.steps : {};
  for (const [paso, st] of Object.entries(pasos)) {
    const acciones = st && st.actions && typeof st.actions === 'object' ? st.actions : null;
    if (!acciones) continue;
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

// --- cómo corre --------------------------------------------------------------------------------------------------------

/** El `git status --porcelain` entero del repo, renglón por renglón, sin lo que está debajo de `fuera`; null si git falla. */
function estadoDelRepo(repo, fuera) {
  const r = spawnSync('git', ['-C', repo, 'status', '--porcelain=v1', '-z', '-uall'], { encoding: 'utf8', windowsHide: true, env: sinGit(), maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) return null;
  const raiz = (() => {
    const t = spawnSync('git', ['-C', repo, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true, env: sinGit() });
    return t.status === 0 ? real(t.stdout.trim()) : real(repo);
  })();
  const excluidos = fuera.filter(Boolean).map((f) => real(f));
  const partes = r.stdout.split('\0');
  const out = [];
  for (let i = 0; i < partes.length; i++) {
    const l = partes[i];
    if (!l) continue;
    const codigo = l.slice(0, 2);
    const ruta = l.slice(3);
    // un renombre, en el índice o en la copia de trabajo (` R` con `git add -N`), trae su ruta de origen en la parte siguiente
    if (/[RC]/.test(codigo)) i += 1;
    const abs = path.join(raiz, ruta);
    if (excluidos.some((x) => abs === x || abs.startsWith(x + path.sep))) continue;
    out.push(l);
  }
  return out.sort();
}

const rutaDe = (l) => l.slice(3);

/** El commit de `HEAD` del repo, o null: una acción que guarda un commit deja el `git status` igual y mueve la rama. */
function cabezaDe(repo) {
  const r = spawnSync('git', ['-C', repo, 'rev-parse', '--verify', '-q', 'HEAD'], { encoding: 'utf8', windowsHide: true, env: sinGit() });
  return r.status === 0 ? r.stdout.trim() : null;
}

// `TYCON_HARNESS_DIR`, `TYCON_REPO_DIR` y `TYCON_PACK_DIR` (con `$` o sin él) se reemplazan sólo como palabra entera o al
// principio de una ruta (`TYCON_PACK_DIR/actions/x.js`): dentro del código de un `node -e`, que lee el ambiente, quedan como
// están, y la acción las lee del ambiente
const CARPETA_RE = /^\$?TYCON_(HARNESS|REPO|PACK)_DIR(?=$|[\\/])/;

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
  const r = spawnSync(cmd === 'node' ? process.execPath : cmd, args, {
    cwd: repo, encoding: 'utf8', windowsHide: true, timeout: accion.topeS * 1000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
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
 * si falla» que no salió bien en este momento (también una de antes que no se volvió a correr), o null.
 */
function runMoment({ repo, paso, momento, lista, dir, resultsFile, contexto = {}, log = RM.gatesLog, filtro = 'todas', soloPendientes = false }) {
  // las del arnés no se corren acá: su parte corre donde corre hoy (y no dejan renglón)
  const filas = (Array.isArray(lista) ? lista : []).filter((f) => !(f && delArnes(f.action)));
  const clave = `${paso}.${momento}`;
  const base = { repo: repo ? real(repo) : null, rama: contexto.rama == null ? null : contexto.rama, tanda: contexto.tanda == null ? null : String(contexto.tanda), paso, momento };
  if (!filas.length) return { resultados: [], frenada: null };
  if (RM.controlSteps().includes(paso)) {
    for (const f of filas) log({ name: 'extra-action-ignored', status: 'warning', ...base, accion: f.action, motivo: 'es un paso de control: no lleva acciones extra' });
    return { resultados: [], frenada: null };
  }
  const efectivo = soloPendientes ? 'no-ok' : filtro;
  const todos = leerResultados(resultsFile);
  const previos = todos.momentos[clave] || {};
  const disp = availableDePaquetes(repo);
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
    let copia = null;
    try { copia = `${resultsFile}.ilegible-${Date.now()}`; fs.copyFileSync(resultsFile, copia); } catch (_) { copia = null; }
    log({ name: 'extra-action-results-unreadable', status: 'warning', ...base, copia });
    delete todos.ilegible;
  }
  try { escribirResultados(resultsFile, todos); } catch (e) {
    log({ name: 'extra-action-results-not-written', status: 'warning', ...base, error: primerRenglon(e) });
  }
  return { resultados, frenada };
}

// --- en la corrida -----------------------------------------------------------------------------------------------------

/** La carpeta de las acciones y el archivo de resultados de una corrida. */
function lugarDe(marker) {
  const runDir = marker && marker.runDir ? marker.runDir
    : path.join(require('./state-dir.js').stateDir(), 'extra-actions', 'sin-carpeta', String((marker && marker.storyId) || 'sin-historia'));
  return { dir: path.join(runDir, 'extra-actions'), resultsFile: path.join(runDir, RESULTS) };
}

function ramaDe(repo) {
  if (!repo) return null;
  const r = spawnSync('git', ['-C', repo, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', windowsHide: true, env: sinGit() });
  return r.status === 0 ? r.stdout.trim() : null;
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
  const r = runMoment({ repo: marker.repoPath, paso, momento, lista, ...lugarDe(marker), contexto: contextoDe(marker), log, filtro });
  // al cerrar el Arranque, una parte del arnés con «frena si falla» que todavía no salió bien lo deja abierto
  if (!r.frenada && paso === 'start' && momento === 'after') {
    const fr = harnessStartStop({ marker, log });
    if (fr) return { ...r, frenada: fr };
  }
  return r;
}

// --- las del arnés en la corrida ---------------------------------------------------------------------------------------

/** El renglón del modo para una acción del arnés, o null. */
function filaDelArnes(marker, id) {
  const a = accionDelArnes(id);
  if (!a) return null;
  return listaDe(marker, a.moment.step, a.moment.when).find((f) => f && f.action === a.ref) || null;
}

/**
 * Lo que el modo de la corrida pide de una acción del arnés: null sin registro (como hoy), o `{ corre, frena, nombre,
 * ref }`. `corre`: el modo la trae; `frena`: con «frena si falla».
 */
function harnessWants({ marker, id }) {
  if (!marker || !marker.workMode) return null;
  const a = accionDelArnes(id);
  if (!a) return null;
  const f = filaDelArnes(marker, id);
  return { corre: Boolean(f), frena: Boolean(f && f.stop_on_fail === true), nombre: a.name, ref: a.ref, paso: a.moment.step, momento: a.moment.when };
}

const NOMBRE_RENGLON = { ok: 'extra-action-ok', falla: 'extra-action-failed', 'machine-off': 'extra-action-machine-off', skipped: 'extra-action-skipped' };
const RESULTADO_GUARDADO = { ok: 'ok', falla: 'falla', 'machine-off': 'maquina', skipped: 'no-aplica' };

/**
 * Anota lo que pasó con una parte del arnés en `extra-actions.json` de la corrida y, si cambió, su renglón en
 * `gates.log`: `ok`, `falla`, `machine-off` (la máquina la dejó sin hacer) o `skipped` (no aplica, o no está disponible
 * sin «frena si falla»). Con «frena si falla», lo que la máquina apaga es una falla. Nunca tira.
 */
function harnessOutcome({ marker, id, part = null, resultado, motivo = null, log = RM.gatesLog, clave = null, nombre = null, frena = null }) {
  // quien llama desde afuera nombra la parte (`time-tracking`, `ado`, `notify`): los ids de las acciones viven acá
  if (!id && part) id = PARTE_A_ACCION[part];
  try {
    const w = clave ? { ref: clave, nombre, frena: Boolean(frena), paso: 'start', momento: 'after', corre: true } : harnessWants({ marker, id });
    if (!w || !w.corre) return;
    const efectivo = resultado === 'machine-off' && w.frena ? 'falla' : resultado;
    const { resultsFile } = lugarDe(marker);
    const todos = leerResultados(resultsFile);
    const k = `${w.paso}.${w.momento}`;
    const previos = todos.momentos[k] || {};
    const antes = previos[w.ref];
    const guardado = RESULTADO_GUARDADO[efectivo];
    if (antes && antes.resultado === guardado && (antes.motivo || null) === (motivo || null)) return;
    previos[w.ref] = { resultado: guardado, nombre: w.nombre, stop_on_fail: w.frena, ...(motivo ? { motivo } : {}), delArnes: true, en: new Date().toISOString() };
    todos.momentos[k] = previos;
    delete todos.ilegible;
    try { escribirResultados(resultsFile, todos); } catch (_) { /* sin el archivo, el renglón igual queda */ }
    const ctx = contextoDe(marker);
    log({ name: NOMBRE_RENGLON[efectivo], status: efectivo === 'falla' ? (w.frena ? 'blocked' : 'warning') : efectivo === 'ok' ? 'ok' : 'warning',
      repo: marker.repoPath ? real(marker.repoPath) : null, rama: ctx.rama, tanda: ctx.tanda, paso: w.paso, momento: w.momento,
      accion: w.ref, nombre: w.nombre, ...(motivo ? { motivo } : {}), stop_on_fail: w.frena, story: marker.storyId == null ? null : String(marker.storyId) });
  } catch (_) { /* anotar nunca frena la parte */ }
}

/** ¿La historia de la corrida trae id de tarjeta? Si no se puede leer, sí (la parte se intenta y su falla se ve). */
function tieneTarjeta(marker) {
  try {
    const texto = fs.readFileSync(marker.storyPath, 'utf8');
    return Boolean(require(path.join(RAIZ_DEL_ARNES, 'scripts', 'lib', 'platform', 'work-item-field.js')).idOf(texto));
  } catch (_) { return true; }
}
const MOTIVO_SIN_TARJETA = 'la historia no trae id de tarjeta (work_item:): no aplica';

/**
 * La parte del Arranque con «frena si falla» que todavía no salió bien (su bandera sin poner), o null:
 * `{ ref, nombre, motivo }`. La tarjeta sin id en la historia no aplica: no frena (con `log`, deja su renglón).
 */
function harnessStartStop({ marker, log = null }) {
  if (!marker || !marker.workMode) return null;
  for (const a of HARNESS_ACTIONS) {
    if (a.moment.step !== 'start' || a.moment.when !== 'after') continue;
    const w = harnessWants({ marker, id: a.id });
    if (!w || !w.corre || !w.frena) continue;
    const parte = S().START_PARTS[a.part];
    if (parte && parte.flags.some((f) => marker[f] === true)) continue;
    if (a.part === 'ado' && !tieneTarjeta(marker)) {
      if (log) harnessOutcome({ marker, id: a.id, resultado: 'skipped', motivo: MOTIVO_SIN_TARJETA, log });
      continue;
    }
    return { ref: a.ref, nombre: a.name, motivo: `la parte «${parte ? parte.name : a.part}» no salió bien todavía: hacela (pipeline.js next la lista) y volvé a correr pipeline.js start` };
  }
  return null;
}

/**
 * ¿Corre la parte del Arranque `part` ('time-tracking' o 'ado')? `hoy`: lo que decide hoy sin registro. Sin registro,
 * `hoy`. Sin la acción en el modo, no. Con la acción y sin «frena si falla», `hoy`, y si hoy no corre queda por qué: la
 * máquina la apaga, no está disponible o no aplica. Con «frena si falla», corre (las horas con la herramienta del perfil:
 * `timeToolFor`), salvo la tarjeta sin id en la historia, que no aplica.
 */
function startPartApplies({ marker, part, hoy, env = process.env, home, log = RM.gatesLog }) {
  const id = PARTE_A_ACCION[part];
  const w = id ? harnessWants({ marker, id }) : null;
  if (!w) return Boolean(hoy);
  if (!w.corre) return false;
  if (part === 'ado') {
    if (!hoy) harnessOutcome({ marker, id, resultado: 'skipped', motivo: MOTIVO_SIN_TARJETA, log });
    return Boolean(hoy);
  }
  if (w.frena || hoy) return true;
  const d = harnessAvailability({ env, home })[id];
  if (!d.disponible) { harnessOutcome({ marker, id, resultado: 'skipped', motivo: d.motivo, log }); return false; }
  harnessOutcome({ marker, id, resultado: 'machine-off', motivo: apagadoDeHoras({ env, home }) || 'esta máquina no tiene una herramienta de horas', log });
  return false;
}

/** Lo que apaga las horas en esta máquina (la variable o la clave del archivo de la máquina), o null si no las apaga. */
function apagadoDeHoras({ env = process.env, home } = {}) {
  // el motivo sale al pedido: de la variable, el valor sólo si es uno de los que apagan; si no, su nombre
  const conocido = (v) => (/^(none|0|false|off|no)$/i.test(v) ? v : null);
  for (const k of variablesDeHoras()) if (textoDe(env[k])) {
    try {
      const T = TC();
      const c = T.sinAnotar(() => T.cargar({ env, home: casaDe(env, home) }));
      if (T.sinAnotar(() => T.timeTracking(c)).value !== 'none') return null;
    } catch (_) { /* sin leerla, la variable es lo que hay */ }
    const v = conocido(textoDe(env[k]));
    return v ? `${k}=${v}` : `la variable ${k} de esta máquina`;
  }
  try {
    const T = TC();
    const c = T.sinAnotar(() => T.cargar({ env, home: casaDe(env, home) }));
    // un archivo de la máquina que no se lee: no se sabe si la apaga, y se dice (el detalle, con su ruta, a stderr)
    const delArchivo = (c.errores || []).filter((e) => e && e.archivo);
    if (delArchivo.length) {
      motivoSinRutas(new Error(delArchivo.map((e) => `${e.archivo}: ${e.motivo}`).join('; ')), 'la configuración de esta máquina no se puede leer');
      return 'la configuración de esta máquina no se puede leer';
    }
    return T.sinAnotar(() => T.timeTrackingOffByMachineFile(c));
  } catch (e) { return motivoSinRutas(e, 'la configuración de esta máquina no se puede leer'); }
}

/**
 * Con «Abrir el registro de horas» marcada «frena si falla», la herramienta que eligió la organización, sin lo que
 * apaga la máquina: `{ herramienta, texto }` (`texto`: lo que se ignoró), o `{ herramienta: null, falla }` si no está
 * disponible. Sin registro o sin «frena si falla», null: como hoy.
 */
function timeToolFor({ marker, env = process.env, home } = {}) {
  const w = harnessWants({ marker, id: 'time-tracking-start' });
  if (!w || !w.corre || !w.frena) return null;
  let o;
  try { o = eleccionDeLaOrganizacion({ env, home }); } catch (e) {
    return { herramienta: null, falla: `la acción extra ${w.nombre} está marcada «frena si falla» y no pude leer lo que eligió la organización: ${motivoSinRutas(e, 'no se pudo leer la configuración')}` };
  }
  if (!o.horas || o.horas === 'none') {
    return { herramienta: null, falla: `la acción extra ${w.nombre} está marcada «frena si falla» y no está disponible: la organización no eligió herramienta de horas (integrations.timeTracking)` };
  }
  const apagado = apagadoDeHoras({ env, home });
  return { herramienta: o.horas, texto: apagado ? `el modo exige ${w.nombre}: ${apagado} no lo apaga` : null };
}

/**
 * ¿El resultado de `ado-mark-active` dice que la plataforma no está configurada en esta máquina? Lo dice el conector
 * con `sin_credencial` y la organización que falta; una sesión que la plataforma rechazó (`az login`, permisos) es una
 * falla, no la máquina que la apaga. También vale el texto de tycon-config.js (`comoSePrende('ado')`), sin copiarlo.
 */
function adoOffOnMachine({ reason = null, line = '' } = {}) {
  const texto = String(line || '');
  if (reason === 'sin_credencial' && /falta la organización de Azure DevOps/.test(texto)) return true;
  try {
    const apagado = String(TC().comoSePrende('ado')).split(':')[0];
    return Boolean(apagado) && texto.includes(apagado);
  } catch (_) { return false; }
}

/** `marker.js start-warning <parte>`: el texto con que se niega si la parte es de una acción con «frena si falla». */
function refuseStartWarning({ marker, part }) {
  const w = PARTE_A_ACCION[part] ? harnessWants({ marker, id: PARTE_A_ACCION[part] }) : null;
  if (!w || !w.corre || !w.frena) return null;
  return `la acción extra ${w.nombre} está marcada «frena si falla»: el Arranque no se cierra hasta que salga bien, o quien mantiene la saque del modo`;
}

/** El aviso del cierre: null sin registro (como hoy), o `{ manda, frena }` según el modo. */
function noticeFor({ marker }) {
  const w = harnessWants({ marker, id: 'notify-run-closed' });
  if (!w) return null;
  return { manda: w.corre, frena: w.corre && w.frena };
}

/** La casilla del comentario vivo de la copia de un modo: la suya, o `true` con historia y `false` sin historia. */
function statusCommentOfCopy(copia) {
  if (copia && typeof copia.status_comment === 'boolean') return copia.status_comment;
  return Boolean(copia && copia.story !== 'none');
}

/** La casilla del comentario vivo de la corrida: null sin registro (como hoy), o la del modo. */
function statusCommentOf(marker) {
  if (!marker || !marker.workMode || typeof marker.workMode.statusComment !== 'boolean') return null;
  return marker.workMode.statusComment;
}

/** El comentario vivo que la máquina apaga con la casilla del modo prendida: queda su renglón (una vez por motivo). */
function statusCommentMachineOff({ marker, motivo, log = RM.gatesLog }) {
  if (statusCommentOf(marker) !== true) return;
  harnessOutcome({ marker, clave: 'status_comment', nombre: 'El comentario vivo', frena: false, resultado: 'machine-off', motivo, log });
}

/**
 * «Cerrar la historia»: ¿se cierran las horas? Mira la constancia del modo de cada tanda (o de la historia sola). No
 * las cierra sólo si todas existen, se leen y ninguna traía «Abrir el registro de horas». Sin ninguna constancia (sin
 * registro), como hoy y sin decir nada; si falta o no se lee alguna, como hoy y lo dice. `{ cerrarHoras, lineas }`.
 */
function harnessForStory({ storyPath }) {
  const leidas = RM.leerTandasDe(storyPath);
  if (!leidas.ok) return { cerrarHoras: true, lineas: [`no pude leer las tandas de la historia (${leidas.motivo || 'sin motivo'}): cierro las horas como siempre`] };
  const tandas = leidas.tandas.length ? leidas.tandas : [null];
  const constancias = tandas.map((t) => ({ t, s: RM.stampedSteps({ storyPath, tanda: t }) }));
  if (constancias.every((x) => !x.s.ok && x.s.falta)) return { cerrarHoras: true, lineas: [] };
  const malas = constancias.filter((x) => !x.s.ok);
  if (malas.length) {
    return { cerrarHoras: true, lineas: malas.map((x) => `${x.s.falta ? 'sin constancia' : `la constancia no se lee (${x.s.motivo})`} del modo de ${x.t == null ? 'la historia' : `la tanda ${x.t}`}: cierro las horas como siempre`) };
  }
  const tt = accionDelArnes('time-tracking-start');
  const abrio = constancias.some((x) => (momentsOf(x.s.copia)[`${tt.moment.step}.${tt.moment.when}`] || []).some((f) => f.action === tt.ref));
  if (abrio) return { cerrarHoras: true, lineas: [] };
  const nombres = [...new Set(constancias.map((x) => x.s.nombre))];
  return { cerrarHoras: false, lineas: [`el modo ${nombres.join(', ')} no abrió el registro de horas: no hay nada que cerrar`] };
}

/**
 * La «frena si falla» de un paso y un momento que todavía no salió bien, o null: `{ ref, nombre, motivo }`. Lee el
 * resumen del marcador y `extra-actions.json` de la carpeta de la ejecución; no corre nada ni lee git (la usa el freno
 * de edición).
 */
function pendingStop({ marker, paso, momento }) {
  if (!marker || !marker.workMode) return null;
  if (RM.controlSteps().includes(paso)) return null;
  // las del arnés, por la bandera de su parte (no corren acá: no tienen resultado de corrida)
  if (paso === 'start' && momento === 'after') { const fr = harnessStartStop({ marker }); if (fr) return fr; }
  const lista = listaDe(marker, paso, momento).filter((f) => f.stop_on_fail === true && !delArnes(f.action));
  if (!lista.length) return null;
  const previos = leerResultados(lugarDe(marker).resultsFile).momentos[`${paso}.${momento}`] || {};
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

/** El texto de una «frena si falla» que no salió bien al cerrar un paso. */
const textoDelFreno = (fr, paso, momento) => `la acción extra ${fr.nombre} (${cuando(paso, momento)}) falló: ${fr.motivo}; el paso sigue abierto`;

/** Las fallas de un momento en un renglón cada una, para avisar sin frenar. */
const avisos = (r, paso, momento) => r.resultados.filter((x) => x.resultado !== 'ok')
  .map((x) => `⚠️  acción extra ${x.nombre} (${cuando(paso, momento)}): ${x.motivo}`);

/**
 * `marker.js extra-actions retry`: vuelve a correr las acciones que no salieron bien, o que nunca corrieron, de los
 * momentos que ya pasaron: los que tienen resultados, los de un paso cerrado y los de antes del primer paso pendiente
 * (el que el freno de edición espera). No cierra ni abre pasos. `{ lineas, frenadas }`.
 */
function retry({ marker, log = RM.gatesLog }) {
  const lineas = [];
  if (!marker || !marker.workMode) return { lineas: ['sin modo de trabajo en esta corrida: no hay acciones extra'], frenadas: 0 };
  const todos = leerResultados(lugarDe(marker).resultsFile).momentos;
  const ac = marker.workMode.acciones || {};
  const cerrados = new Set(marker.stepsCompleted || []);
  const actual = (marker.stepsPending || [])[0] || null;
  const yaPaso = (paso, momento) => cerrados.has(paso) || (momento === 'before' && paso === actual);
  let frenadas = 0;
  let corridas = 0;
  for (const clave of Object.keys(ac)) {
    const [paso, momento] = clave.split('.');
    if (!todos[clave] && !yaPaso(paso, momento)) continue;
    const r = forMarker({ marker, paso, momento, filtro: 'no-ok', log });
    for (const x of r.resultados) {
      corridas += 1;
      lineas.push(`${x.resultado === 'ok' ? '✓' : '✗'} ${x.nombre} (${cuando(paso, momento)}): ${x.resultado === 'ok' ? 'salió bien' : x.motivo}`);
    }
    if (r.frenada) frenadas += 1;
  }
  if (!corridas) lineas.push('no hay acciones extra para volver a correr: las de los momentos que ya pasaron salieron bien');
  return { lineas, frenadas };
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
 * y antes de escribir el marcador. `{ carpeta, avisos, freno }`: `freno` es la pausa si una «frena si falla» falló.
 * Sin modo o sin acciones, `{ carpeta: null, avisos: [], freno: null }`.
 */
function startBefore({ vigente, repo, clave, rama, tanda, historia, sesion }) {
  if (!vigente || !vigente.copia) return { carpeta: null, avisos: [], freno: null };
  const antes = beforeStart({ copia: vigente.copia, repo, clave,
    contexto: { modo: { id: vigente.modo || null, nombre: vigente.nombre || null }, rama: rama || null, tanda: tanda || null, historia, sesion } });
  return { carpeta: antes.carpeta, avisos: avisos(antes, 'start', 'before'), freno: startStopPause(antes) };
}

/** La pausa de `pipeline.js start` cuando una «frena si falla» de antes del Arranque falló; null si no frenó. */
function startStopPause(antes) {
  if (!antes || !antes.frenada) return null;
  const fr = antes.frenada;
  return { id: 'accion-extra-freno',
    detail: `la acción extra ${fr.nombre} (antes del Arranque) falló: ${fr.motivo}; la corrida no arrancó y no hay marcador. Su salida está en ${antes.carpeta}. Arreglá la acción y volvé a correr pipeline.js start, o pedí a quien mantiene los modos que la saque.` };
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

/** Con el marcador escrito, lo de antes del Arranque pasa a la carpeta de la ejecución. Nunca tira. */
function moveStart(carpeta, runDir) {
  if (!carpeta || !runDir || !fs.existsSync(carpeta)) return;
  try {
    const desde = leerResultados(path.join(carpeta, RESULTS));
    const destino = path.join(runDir, RESULTS);
    const hacia = leerResultados(destino);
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
  // las del arnés primero (su momento es único); después cada paquete
  const forma = (a) => (a.origen === 'arnes'
    ? { paquete: a.paquete, id: a.id, nombre: a.nombre, origen: 'arnes', momento: a.momento }
    : { paquete: a.paquete, id: a.id, nombre: a.nombre, topeS: a.topeS, origen: 'paquete' });
  const disponibles = r.acciones.filter((a) => a.disponible).map(forma);
  const noDisponibles = r.acciones.filter((a) => !a.disponible).map((a) => ({ paquete: a.paquete, id: a.id, motivo: a.motivo, origen: a.origen }));
  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify({ disponibles, noDisponibles, ...(r.error ? { error: r.error } : {}) }, null, 2)}\n`);
    return r.error ? 2 : 0;
  }
  const l = [`Acciones extra para ${repo}:`, 'Del arnés:'];
  for (const a of r.acciones.filter((x) => x.origen === 'arnes')) {
    l.push(`  ${a.ref} — ${a.nombre} (${cuando(a.momento.step, a.momento.when)})${a.disponible ? '' : `: no disponible, ${a.motivo}`}`);
  }
  const deUnPaquete = disponibles.filter((a) => a.origen === 'paquete');
  const paquetes = [...new Set(deUnPaquete.map((a) => a.paquete))];
  if (!paquetes.length) l.push('De los paquetes: (ninguna disponible)');
  for (const p of paquetes) {
    l.push(`Del paquete ${p}:`);
    for (const a of deUnPaquete.filter((x) => x.paquete === p)) l.push(`  ${a.paquete}/${a.id} — ${a.nombre} (tope ${a.topeS} s)`);
  }
  const noDePaquete = noDisponibles.filter((a) => a.origen !== 'arnes');
  if (noDePaquete.length) {
    l.push('No disponibles:');
    for (const a of noDePaquete) l.push(`  ${a.paquete}/${a.id}: ${a.motivo}`);
  }
  process.stdout.write(`${l.join('\n')}\n`);
  if (r.error) { process.stderr.write(`extra-actions list: ${r.error}\n`); return 2; }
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
  VERSION, TOPE_S, MOMENTS, RESULTS, actionProblem, available, momentsOf, runMoment, forMarker, pendingStop, retry,
  beforeStart, startBefore, moveStart, startStopPause, closeStartPause, carpetaDelArranque, textoDelFreno, avisos, stepName, cuando, lugarDe,
  ramaDe,
  // las acciones del arnés
  HARNESS, HARNESS_ACTIONS, harnessAvailability, harnessWants, harnessOutcome, harnessStartStop, startPartApplies, timeToolFor,
  refuseStartWarning, adoOffOnMachine, apagadoDeHoras, noticeFor, statusCommentOf, statusCommentOfCopy, statusCommentMachineOff, harnessForStory,
};

if (require.main === module) process.exitCode = main(process.argv.slice(2));
